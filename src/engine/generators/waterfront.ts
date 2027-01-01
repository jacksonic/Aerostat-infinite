import * as THREE from 'three';
import {
  CityBlockRecord,
  CollisionBox,
  ConeLightData,
  HarborWalkableZone,
  HotelFloorSlab,
  HotelInteriorZone,
  HotelStairFlight,
  LightAnchor,
  RainShelterBox,
  StaticCarHeadlightRig,
  StaticOccluderRecord,
  WorldArtifact,
} from '../../types/world';
import { hashCoords } from '../../utils/prng';
import {
  StaticShadowCaster,
  buildStaticOccluderRecord,
  buildStaticPerspectiveShadowVolumeGeometry,
  createClosedPrismOccluderTemplate,
} from '../shadowVolumes';
import {
  BLOCK_SIZE,
  COUNTRY_WILDERNESS_BLOCKS,
  CityBuilderContext,
  GRID_STEP,
  INDUSTRIAL_PIER_BX,
  INDUSTRIAL_PIER_HALF_W,
  MONO_TUNNEL_MAX_Y,
  MONO_TUNNEL_MIN_Y,
  WATERFRONT_BZ,
  WindowBatch,
  addWindowsGrid,
  appendBuildingExteriorDetails,
  applyBoxWorldUVs,
  bakeGroupToParts,
  buildInstancedMeshFromMatrices,
  getCityZone,
  isDiagonalRedLineTerminusStub,
  isGreenLineSubwayBlock,
  isIndustrialWaterfrontBlock,
  isYellowMonorailBlock,
  localBoxToWorldAABB,
  localToWorldXZ,
  pushBakedBox,
  pushLightAnchor,
  pushRainShelterBox,
} from './shared';
import { isGreenYardBlock } from './greenYardPath';
import { pushRedLoopSurfaceCasters } from './redLineLoop';
import {
  appendBoxWithMonorailTunnel,
  appendBuildingTunnelLining,
  computeTunnelSpanInBox,
  doesBoxIntersectMonorailTunnel,
  isPointInMonorailTunnel,
} from './yellowMonorail';
import {
  HarborPierLayout,
  SPRUCE_GOOSE_PIER_BX,
  createHarborPiersGenerator,
  getHarborPierLayout,
} from './harborPiers';
import { StreetPropsGenerator } from './streetProps';
import { VAN_HEADLIGHT_Y, VAN_HEADLIGHT_Z } from './streamlinerVan';
import { SubwayStationGenerator } from './subwayStation';
import { PIER_MAX_X, PIER_MIN_X } from './titanic';
import {
  HarborBackYardKind,
  TruckYardBay,
  getDockYardBay,
  pickHarborBackYardKind,
} from './truckYards';
import {
  MidtownHouseInteriorCtx,
  MidtownHouseLightSpec,
  bakeMidtownHouseInteriorLightRange,
  buildWalkableMidtownHouse,
  createMidtownHouseInteriorMaterials,
} from './midtownHouseInterior';

interface BackYardSpec {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  buildingBackZ: number;
  kind: HarborBackYardKind;
  variantIdx: number;
  activeBay: TruckYardBay | null;
}

interface ParkedTruckHeadlightInfo {
  idSuffix: string;
  x: number;
  z: number;
  baseY: number;
  rotY: number;
  headY: number;
  headZ: number;
  casterStart: number;
  casterEnd: number;
}

export interface WaterfrontGenerator {
  buildWaterfrontTerminalBlock: (
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    rng: () => number,
    key: string,
    hasSouthSubwayEntry: boolean
  ) => CityBlockRecord;
  buildOceanBlock: (
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    key: string
  ) => CityBlockRecord;
}

const COUNTRY_BEACH_WATER_Y = -2.2;
const COUNTRY_BEACH_WET_Y = -1.35;
const COUNTRY_BEACH_SEA_Y = -2.68;

/** Continuous world-X shoreline wiggle (±6.5m with visible coves & scallops) seamless across adjacent beach blocks. */
export function getCountryBeachShoreWiggle(wx: number): number {
  return (
    Math.sin(wx * 0.085) * 3.1 +
    Math.sin(wx * 0.24 + 1.4) * 2.2 +
    Math.cos(wx * 0.52 - 0.8) * 1.1
  );
}

function getCountryBeachProfile(
  wx: number,
  bx: number,
  bz: number
): { zBluff: number; zWet: number; zWaterline: number; zSea: number } {
  const lx = wx - bx * GRID_STEP;
  const westIsMidtown = getCityZone(bx - 1, bz) === 'midtown';
  const eastIsMidtown = getCityZone(bx + 1, bz) === 'midtown';
  let taper = 1.0;
  if (westIsMidtown) {
    taper = Math.min(taper, THREE.MathUtils.clamp((lx - -28.0) / 8.0, 0, 1));
  }
  if (eastIsMidtown) {
    taper = Math.min(taper, THREE.MathUtils.clamp((28.0 - lx) / 8.0, 0, 1));
  }
  const w = getCountryBeachShoreWiggle(wx) * taper;
  return {
    zBluff: -12.0 + w * 0.72,
    zWet: 10.5 + w * 0.92,
    zWaterline: 23.5 + w,
    zSea: 37.0,
  };
}

function evalCountryBeachY(wx: number, lz: number, bx: number, bz: number): number {
  const { zBluff, zWet, zWaterline, zSea } = getCountryBeachProfile(wx, bx, bz);
  if (lz <= zBluff) return 0.0;
  if (lz <= zWet) {
    return THREE.MathUtils.lerp(0.0, COUNTRY_BEACH_WET_Y, (lz - zBluff) / Math.max(1, zWet - zBluff));
  }
  if (lz <= zWaterline) {
    return THREE.MathUtils.lerp(
      COUNTRY_BEACH_WET_Y,
      COUNTRY_BEACH_WATER_Y,
      (lz - zWet) / Math.max(1, zWaterline - zWet)
    );
  }
  const tSea = THREE.MathUtils.clamp((lz - zWaterline) / Math.max(1, zSea - zWaterline), 0, 1);
  return THREE.MathUtils.lerp(COUNTRY_BEACH_WATER_Y, COUNTRY_BEACH_SEA_Y, tSea);
}

export function getCountryBeachGroundHeightAt(
  x: number,
  z: number,
  currentFootY = 0
): number | null {
  const bx = Math.round(x / GRID_STEP);
  const bz = Math.round(z / GRID_STEP);
  if (bz !== WATERFRONT_BZ) return null;
  if (getCityZone(bx, bz) !== 'country') return null;
  const lx = x - bx * GRID_STEP;
  const lz = z - bz * GRID_STEP;
  const hasSubwayEntry =
    bx % 2 === 0 && !isGreenYardBlock(bx, bz - 1) && isGreenLineSubwayBlock(bx, bz - 1);
  if (hasSubwayEntry) {
    // Keep the subway entrance stairwell & underground connecting passage walkable without beach-height clamping
    if (lx >= 7.2 && lx <= 19.0 && lz >= -25.2 && lz <= -19.8) return null;
    if (currentFootY < -0.25 && lz < -14.0) return null;
  }
  const westIsMidtown = getCityZone(bx - 1, bz) === 'midtown';
  const eastIsMidtown = getCityZone(bx + 1, bz) === 'midtown';
  if ((westIsMidtown && lx <= -28.0) || (eastIsMidtown && lx >= 28.0)) {
    return lz >= 27.8 ? 0.14 : 0.0;
  }
  return evalCountryBeachY(x, lz, bx, bz);
}

export function createWaterfrontGenerator(
  ctx: CityBuilderContext,
  streetProps: StreetPropsGenerator,
  subway: SubwayStationGenerator
): WaterfrontGenerator {
  const {
    seed,
    mats,
    isSoftwareGl,
    regGeo,
    regMat,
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
    build1920sTruck,
    push1920sTruckCasters,
    build1930sCargoVan,
    push1930sCargoVanCasters,
    placeStreetCrowdAndLetters,
  } = streetProps;
  const { addGroundWithSubwayCutout, pushSouthSubwaySurfaceCasters } = subway;
  const harborPiers = createHarborPiersGenerator(ctx, streetProps);

  const yardBollardOccluder = createClosedPrismOccluderTemplate(0.14, 0.16, 0.95, 8);
  const quayBollardOccluder = createClosedPrismOccluderTemplate(0.22, 0.26, 0.65, 8);
  const oilDrumOccluder = createClosedPrismOccluderTemplate(0.32, 0.32, 0.92, 8);
  const coastTreeTrunkOccluder = createClosedPrismOccluderTemplate(0.26, 0.36, 1.0, 6);
  const coastTreeCanopyOccluder = createClosedPrismOccluderTemplate(0.75, 0.95, 1.0, 7);
  const coastRockOccluder = createClosedPrismOccluderTemplate(0.76, 0.96, 1.45, 7);
  const coastPebbleOccluder = createClosedPrismOccluderTemplate(0.36, 0.44, 0.62, 6);
  const coastTuftOccluder = createClosedPrismOccluderTemplate(0.06, 0.45, 0.86, 5);

  // Shared cached materials & geometries for Midtown coastal parkland/houses & Country rocky beach
  const ct = mats.countryTextures;
  const coastImats = createMidtownHouseInteriorMaterials(mats, regMat);
  const coastLawnMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x5c8b4a,
      map: ct.grassTurf.map,
      bumpMap: ct.grassTurf.bumpMap,
      bumpScale: 0.045,
      roughness: 0.94,
    })
  );
  const coastBluffGrassMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x6f924f,
      map: ct.grassTurf.map,
      bumpMap: ct.grassTurf.bumpMap,
      bumpScale: 0.05,
      roughness: 0.95,
    })
  );
  const coastBeachSandMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      map: ct.beachSand.map,
      bumpMap: ct.beachSand.bumpMap,
      bumpScale: 0.065,
      roughness: 0.88,
      metalness: 0.04,
    })
  );
  const coastGraniteMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x80868b,
      map: ct.coastalRock.map,
      bumpMap: ct.coastalRock.bumpMap,
      bumpScale: 0.11,
      roughness: 0.92,
    })
  );
  const coastSlateRockMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x5c626a,
      map: ct.coastalRock.map,
      bumpMap: ct.coastalRock.bumpMap,
      bumpScale: 0.12,
      roughness: 0.93,
    })
  );
  const coastDriftwoodMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xb9aa96,
      map: ct.treeBark.map,
      bumpMap: ct.treeBark.bumpMap,
      bumpScale: 0.06,
      roughness: 0.95,
    })
  );
  const coastDuneGrassMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xdce6cc,
      map: ct.dunePlant.map,
      bumpMap: ct.dunePlant.bumpMap,
      bumpScale: 0.075,
      roughness: 0.90,
    })
  );
  const coastHouseSidings = [
    regMat(
      new THREE.MeshStandardMaterial({
        color: 0xede5d4,
        map: ct.houseSiding.map,
        bumpMap: ct.houseSiding.bumpMap,
        bumpScale: 0.045,
        roughness: 0.85,
      })
    ),
    regMat(
      new THREE.MeshStandardMaterial({
        color: 0xd0dbe2,
        map: ct.houseSiding.map,
        bumpMap: ct.houseSiding.bumpMap,
        bumpScale: 0.045,
        roughness: 0.85,
      })
    ),
    regMat(
      new THREE.MeshStandardMaterial({
        color: 0xe3d7bc,
        map: ct.houseSiding.map,
        bumpMap: ct.houseSiding.bumpMap,
        bumpScale: 0.045,
        roughness: 0.85,
      })
    ),
  ];
  const coastRoofMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x4b5662,
      map: ct.roofShingle.map,
      bumpMap: ct.roofShingle.bumpMap,
      bumpScale: 0.045,
      roughness: 0.86,
    })
  );
  const coastWhiteTrimMat = regMat(new THREE.MeshStandardMaterial({ color: 0xf0ece0, roughness: 0.8 }));
  const coastShutterMat = regMat(new THREE.MeshStandardMaterial({ color: 0x2a4a42, roughness: 0.8 }));
  const coastBarkMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: ct.treeBark.map,
      bumpMap: ct.treeBark.bumpMap,
      bumpScale: 0.075,
      roughness: 0.94,
    })
  );
  const coastLeafMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x428249,
      map: ct.treeFoliage.map,
      bumpMap: ct.treeFoliage.bumpMap,
      bumpScale: 0.065,
      roughness: 0.88,
    })
  );
  const coastLeafAltMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x609b52,
      map: ct.treeFoliage.map,
      bumpMap: ct.treeFoliage.bumpMap,
      bumpScale: 0.065,
      roughness: 0.88,
    })
  );
  const coastFlowerMat = regMat(new THREE.MeshStandardMaterial({ color: 0xc94a4f, roughness: 0.82 }));
  const coastIronMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0x282d32, roughness: 0.55, metalness: 0.62 })
  );
  const coastRockGeo = regGeo(new THREE.DodecahedronGeometry(1.0, 0));
  const coastPebbleGeo = regGeo(new THREE.DodecahedronGeometry(0.45, 0));
  const coastTuftGeo = regGeo(new THREE.ConeGeometry(0.48, 0.88, 5));
  const coastTrunkGeo = regGeo(new THREE.CylinderGeometry(0.24, 0.34, 1.0, 7));
  const _coastDummy = new THREE.Object3D();

  function buildWaterfrontTerminalBlock(
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    rng: () => number,
    key: string,
    hasSouthSubwayEntry: boolean
  ): CityBlockRecord {
    const blockGroup = new THREE.Group();
    blockGroup.position.set(cx, 0, cz);
    const surfaceGroup = new THREE.Group();
    blockGroup.add(surfaceGroup);

    const colliders: CollisionBox[] = [];
    const skyObstacles: CollisionBox[] = [];
    const artifacts: WorldArtifact[] = [];
    const lightAnchors: LightAnchor[] = [];
    const windowBatch: WindowBatch = { dark: [], lit: [], boarded: [] };
    const staticCasters: StaticShadowCaster[] = [];

    const zone = getCityZone(bx, bz);
    if (isIndustrialWaterfrontBlock(bx, bz)) {
      // WEST MIDTOWN INDUSTRIAL WHARF & ORE TERMINAL QUAY (bx ∈ [-34, -25], bz = 1)
      const isPierRoot = bx === INDUSTRIAL_PIER_BX;
      if (hasSouthSubwayEntry) {
        addGroundWithSubwayCutout(surfaceGroup, 7.6, 18.6, -24.6, -20.2);
        pushSouthSubwaySurfaceCasters(staticCasters, cx, cz);
      } else {
        const street = new THREE.Mesh(streetPlaneGeo, mats.asphalt);
        street.receiveShadow = true;
        surfaceGroup.add(street);

        const quayPad = new THREE.Mesh(sidewalkGeo, mats.sootConcrete);
        quayPad.position.y = 0.07;
        quayPad.receiveShadow = true;
        surfaceGroup.add(quayPad);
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
        uvRef = 16
      ) => {
        const g = applyBoxWorldUVs(new THREE.BoxGeometry(bw, bh, bd), bw, bh, bd, uvRef);
        tmpGeos.push(g);
        const m = new THREE.Mesh(g, mat);
        m.position.set(px, py, pz);
        m.receiveShadow = true;
        bakeGroup.add(m);
      };

      // Continuous Heavy Concrete Wharf Apron & Seawall (matches SEAWALL_Z = 105.0 at local z = +35.0)
      addBox(GRID_STEP, 0.16, 7.2, 0, 0.08, 31.4, mats.sootConcrete, 18);
      addBox(GRID_STEP, 5.4, 1.45, 0, -2.55, 34.4, mats.sootConcrete, 16);
      addBox(GRID_STEP, 0.24, 0.85, 0, 0.28, 34.55, mats.limestone, 16);

      // Seawall Safety Railing & Heavy Mooring Bollards — cleanly OPEN across Pier 84 root (x ∈ [-12, +12])!
      const railSpans: ReadonlyArray<[number, number]> = isPierRoot
        ? [
            [-GRID_STEP * 0.5, -INDUSTRIAL_PIER_HALF_W],
            [INDUSTRIAL_PIER_HALF_W, GRID_STEP * 0.5],
          ]
        : [[-GRID_STEP * 0.5, GRID_STEP * 0.5]];

      for (const [rx0, rx1] of railSpans) {
        const rw = rx1 - rx0;
        const rmx = (rx0 + rx1) * 0.5;
        if (rw <= 0.5) continue;
        addBox(rw, 0.1, 0.14, rmx, 1.04, 34.6, coastIronMat, 8);
        addBox(rw, 0.07, 0.1, rmx, 0.56, 34.6, coastIronMat, 8);
        for (let px = rx0 + 1.5; px <= rx1 - 1.0; px += 3.2) {
          addBox(0.11, 0.86, 0.11, px, 0.66, 34.6, coastIronMat, 4);
        }
        colliders.push(localBoxToWorldAABB(cx, cz, 0, rmx, 34.65, rw * 0.5, 0.45, 1.4, 0.0));
      }

      // Heavy Wharf Bollards along seawall coping
      for (const bxBol of [-26.0, -14.5, 14.5, 26.0]) {
        addBox(0.95, 0.22, 0.95, bxBol, 0.46, 33.8, coastIronMat, 4);
        addBox(0.45, 0.65, 0.45, bxBol, 0.82, 33.8, coastIronMat, 4);
      }

      // Dockside Industrial Transit Sheds / Crate Stacks / Wharf Cranes (strictly north of streetcar quay z <= 18.0!)
      if (isPierRoot) {
        // Keep central Elevated Freight Rail Viaduct & Pier 84 entrance corridor (x ∈ [-13, +12]) wide open!
        // East wharf harbormaster & scale cabin (x ∈ [+16, +26], z ∈ [-10, +8])
        addBox(9.5, 5.2, 16.0, 21.0, 0.14 + 2.6, -1.0, mats.darkBrick, 12);
        addBox(10.0, 0.35, 16.5, 21.0, 0.14 + 5.35, -1.0, mats.tarPaperRoof, 10);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, 21.0, 0.14 + 2.6, -1.0, 9.5, 5.2, 16.0);
        colliders.push(localBoxToWorldAABB(cx, cz, 0, 21.0, -1.0, 4.8, 8.0, 5.5, 0.14));
        // West crate staging stack
        addBox(9.0, 3.2, 12.0, -21.5, 0.14 + 1.6, 2.0, mats.crateWood, 6);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, -21.5, 0.14 + 1.6, 2.0, 9.0, 3.2, 12.0);
        colliders.push(localBoxToWorldAABB(cx, cz, 0, -21.5, 2.0, 4.5, 6.0, 3.4, 0.14));
      } else {
        // Walkable brick & steel dockside transit shed strictly clear of south subway stairs (NE) and streetcar tracks (z > 20)!
        const shedX = hasSouthSubwayEntry ? -12.0 : -11.0;
        const shedZ = 2.5;
        const shedW = 24.0;
        const shedD = 18.0;
        const shedH = 8.4 + (Math.abs(bx) % 2) * 2.2;
        const thick = 0.52;
        const addShedSeg = (bw: number, bh: number, bd: number, wx: number, y0: number, wz: number) => {
          const ym = y0 + bh * 0.5;
          addBox(bw, bh, bd, wx, ym, wz, mats.darkBrick, 12);
          pushStaticBoxCaster(staticCasters, cx, cz, 0, wx, ym, wz, bw, bh, bd);
          colliders.push(localBoxToWorldAABB(cx, cz, 0, wx, wz, bw * 0.5, bd * 0.5, y0 + bh, y0));
        };
        // Concrete interior floor slab cleanly nested inside structural walls (ZERO wall/sidewalk coplanar!)
        addBox(shedW - thick * 1.4, 0.06, shedD - thick * 1.4, shedX, 0.17, shedZ, mats.sootConcrete, 12);
        // North & West solid walls
        addShedSeg(shedW, shedH, thick, shedX, 0.14, shedZ - shedD * 0.5 + thick * 0.5);
        addShedSeg(thick, shedH, shedD - thick * 2, shedX - shedW * 0.5 + thick * 0.5, 0.14, shedZ);
        // South wharf-facing wall with wide 4.8m × 4.0m central doorway, steel jambs, proud roller track & slid-open bay door
        addShedSeg(9.6, shedH, thick, shedX - 7.2, 0.14, shedZ + shedD * 0.5 - thick * 0.5);
        addShedSeg(9.6, shedH, thick, shedX + 7.2, 0.14, shedZ + shedD * 0.5 - thick * 0.5);
        addShedSeg(4.8, shedH - 4.0, thick, shedX, 4.14, shedZ + shedD * 0.5 - thick * 0.5);
        addBox(5.2, 0.32, thick + 0.16, shedX, 4.26, shedZ + shedD * 0.5 - thick * 0.5, coastIronMat, 6);
        addBox(0.14, 3.94, thick + 0.08, shedX - 2.34, 2.17, shedZ + shedD * 0.5 - thick * 0.5, coastIronMat, 4);
        addBox(0.14, 3.94, thick + 0.08, shedX + 2.34, 2.17, shedZ + shedD * 0.5 - thick * 0.5, coastIronMat, 4);
        addBox(9.4, 0.16, 0.14, shedX + 2.3, 4.34, shedZ + shedD * 0.5 + 0.2, coastIronMat, 6); // Overhead roller track
        addBox(4.3, 3.85, 0.14, shedX + 4.75, 2.12, shedZ + shedD * 0.5 + 0.18, coastIronMat, 6); // Slid-open bay door
        // East wall with 4.4m × 4.0m doorway, steel jambs, proud roller track & slid-open bay door
        addShedSeg(thick, shedH, 6.28, shedX + shedW * 0.5 - thick * 0.5, 0.14, shedZ - 5.34);
        addShedSeg(thick, shedH, 6.28, shedX + shedW * 0.5 - thick * 0.5, 0.14, shedZ + 5.34);
        addShedSeg(thick, shedH - 4.0, 4.4, shedX + shedW * 0.5 - thick * 0.5, 4.14, shedZ);
        addBox(thick + 0.16, 0.32, 4.8, shedX + shedW * 0.5 - thick * 0.5, 4.26, shedZ, coastIronMat, 6);
        addBox(thick + 0.08, 3.94, 0.14, shedX + shedW * 0.5 - thick * 0.5, 2.17, shedZ - 2.14, coastIronMat, 4);
        addBox(thick + 0.08, 3.94, 0.14, shedX + shedW * 0.5 - thick * 0.5, 2.17, shedZ + 2.14, coastIronMat, 4);
        addBox(0.14, 0.16, 8.6, shedX + shedW * 0.5 + 0.2, 4.34, shedZ + 2.1, coastIronMat, 6);
        addBox(0.14, 3.85, 4.0, shedX + shedW * 0.5 + 0.18, 2.12, shedZ + 4.35, coastIronMat, 6);
        // Roof slab + exposed overhead steel roof trusses
        addBox(shedW + 0.6, 0.4, shedD + 0.6, shedX, 0.14 + shedH + 0.2, shedZ, mats.tarPaperRoof, 12);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, shedX, 0.14 + shedH + 0.2, shedZ, shedW + 0.4, 0.45, shedD + 0.4);
        for (const tx of [shedX - 6.0, shedX, shedX + 6.0]) {
          addBox(0.32, 0.38, shedD - 1.2, tx, 0.14 + shedH - 0.6, shedZ, coastIronMat, 8);
        }
        skyObstacles.push(localBoxToWorldAABB(cx, cz, 0, shedX, shedZ, shedW * 0.5 + 0.4, shedD * 0.5 + 0.4, 0.14 + shedH + 0.6, 0.14));
        addWindowsGrid(windowBatch, shedW, shedH, shedD, 0.14, rng, false, shedX, shedZ, (_px, py) => py < 4.9);
        // Interior cargo crates, tally desk, oil drums, safety aisle stripes & dim overhead industrial pendant light
        addBox(6.4, 2.4, 3.2, shedX - 6.8, 0.2 + 1.2, shedZ - 4.5, mats.crateWood, 6);
        colliders.push(localBoxToWorldAABB(cx, cz, 0, shedX - 6.8, shedZ - 4.5, 3.2, 1.6, 2.6, 0.2));
        addBox(4.8, 2.1, 3.4, shedX - 7.2, 0.2 + 1.05, shedZ + 3.5, mats.weatheredWood, 6);
        colliders.push(localBoxToWorldAABB(cx, cz, 0, shedX - 7.2, shedZ + 3.5, 2.4, 1.7, 2.3, 0.2));
        addBox(5.2, 2.2, 2.8, shedX + 4.8, 0.2 + 1.1, shedZ - 5.2, mats.crateWood, 6);
        colliders.push(localBoxToWorldAABB(cx, cz, 0, shedX + 4.8, shedZ - 5.2, 2.6, 1.4, 2.4, 0.2));
        // Shipping tally desk & oil drum cluster inside transit shed
        addBox(2.2, 0.9, 1.1, shedX + 5.8, 0.2 + 0.45, shedZ + 5.8, mats.weatheredWood, 4);
        addBox(14.0, 0.02, 0.14, shedX, 0.215, shedZ - 1.6, mats.subwaySafetyYellow, 6);
        addBox(14.0, 0.02, 0.14, shedX, 0.215, shedZ + 1.6, mats.subwaySafetyYellow, 6);
        pushLightAnchor(lightAnchors, cx, cz, 0, shedX, 5.8, shedZ, 0xdfb272, 0.34, 16, 1.95, bx * 7, false);

        // Freight crate stacks & dockside gantry on east side (z ∈ [-2, +14], safely south of subway stairs!)
        addBox(12.0, 3.2, 10.0, 14.0, 0.14 + 1.6, 5.5, mats.crateWood, 6);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, 14.0, 0.14 + 1.6, 5.5, 12.0, 3.2, 10.0);
        colliders.push(localBoxToWorldAABB(cx, cz, 0, 14.0, 5.5, 6.0, 5.0, 3.4, 0.14));
      }

      // Tall Industrial Wharf Floodlight Poles (clear of streetcar clearance)
      for (const lx of [-24.0, 24.0]) {
        if (isPointInStreetcarClearance(cx + lx, cz + 21.0, 1.4)) continue;
        addBox(0.32, 10.5, 0.32, lx, 0.14 + 5.25, 21.0, coastIronMat, 4);
        addBox(1.8, 0.28, 0.35, lx, 10.6, 21.0, coastIronMat, 4);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, lx, 0.14 + 5.25, 21.0, 0.35, 10.5, 0.35);
        pushLightAnchor(lightAnchors, cx, cz, 0, lx, 10.2, 21.0, 0xd9a868, 0.42, 22, 1.85, bx * 5 + lx, false, undefined, false, true);
      }

      const bakedParts = bakeGroupToParts(bakeGroup, (g) => g);
      for (let i = 0; i < bakedParts.length; i++) {
        const part = bakedParts[i];
        const m = new THREE.Mesh(part.geo, part.mat);
        m.renderOrder = part.renderOrder;
        m.receiveShadow = part.receiveShadow;
        surfaceGroup.add(m);
      }
      for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();
      flushWindowBatch(surfaceGroup, windowBatch);

      // Industrial Wharf Dockworkers & Foremen along the concrete quay apron (clear of Pier 84 rail corridor & seawall)
      const rawIndWharfSpots = isPierRoot
        ? [
            { x: -19.5, z: 29.6, y: 0.16, rotY: 0.25 + rng() * 0.6, withLetter: false },
            { x: 19.5, z: 29.6, y: 0.16, rotY: -0.4 + rng() * 0.6, withLetter: false },
            { x: -24.5, z: 14.5, y: 0.14, rotY: 1.1 + rng() * 0.6, withLetter: false },
            { x: 15.0, z: 12.0, y: 0.14, rotY: -1.3 + rng() * 0.6, withLetter: false },
          ]
        : [
            { x: -11.5, z: 29.6, y: 0.16, rotY: 0.2 + rng() * 0.6, withLetter: false },
            { x: 11.5, z: 29.6, y: 0.16, rotY: -0.35 + rng() * 0.6, withLetter: false },
            { x: -21.0, z: 29.6, y: 0.16, rotY: 0.45 + rng() * 0.6, withLetter: false },
            { x: 21.0, z: 29.6, y: 0.16, rotY: -0.5 + rng() * 0.6, withLetter: false },
          ];
      const indWharfStart = Math.abs(hashCoords(seed, bx, bz, 953)) % rawIndWharfSpots.length;
      const orderedIndWharfSpots = [
        ...rawIndWharfSpots.slice(indWharfStart),
        ...rawIndWharfSpots.slice(0, indWharfStart),
      ];
      placeStreetCrowdAndLetters(
        surfaceGroup,
        orderedIndWharfSpots,
        bx,
        bz,
        cx,
        cz,
        0,
        key,
        isPierRoot ? 'Pier 84 · Metropolis Ore Terminal Approach' : 'Metropolis Industrial Wharf',
        rng,
        artifacts,
        lightAnchors,
        staticCasters,
        { zone: 'industrial', maxCount: 1, colliders, colliderPad: 0.85 }
      );

      const { mesh: shadowVolumeMesh, bounds: shadowVolumeBounds } = finalizeBlockShadowMesh(staticCasters);
      const surfaceOccluders = staticCasters.map(buildStaticOccluderRecord);
      const boundingBox = new THREE.Box3(
        new THREE.Vector3(cx - 38, -6, cz - 38),
        new THREE.Vector3(cx + 38, 18, cz + 38)
      );
      return {
        key,
        bx,
        bz,
        kind: 'waterfront',
        name: isPierRoot ? 'Pier 84 · Metropolis Ore Terminal Approach' : 'Metropolis Industrial Wharf',
        group: blockGroup,
        surfaceGroup,
        boundingBox,
        colliders,
        skyObstacles,
        artifacts,
        lightAnchors,
        shadowVolumeMesh,
        shadowVolumeBounds,
        surfaceOccluders,
      };
    }

    if (zone === 'midtown') {
      // MIDTOWN SHORELINE: Green coastal parkland + detailed seaside houses + esplanade railing (NO warehouses, NO piers!)
      if (hasSouthSubwayEntry) {
        // Cut out only the asphalt street plane for the south subway stairwell (no full-block sidewalk under the park grass!)
        const hMinX = 7.6;
        const hMaxX = 18.6;
        const hMinZ = -24.6;
        const hMaxZ = -20.2;
        const sHalf = GRID_STEP / 2;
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
          const mesh = new THREE.Mesh(geo, mats.asphalt);
          mesh.position.set((x0 + x1) / 2, 0, (z0 + z1) / 2);
          mesh.receiveShadow = true;
          surfaceGroup.add(mesh);
        };
        addAsphaltStrip(-sHalf, hMinX, -sHalf, sHalf);
        addAsphaltStrip(hMaxX, sHalf, -sHalf, sHalf);
        addAsphaltStrip(hMinX, hMaxX, -sHalf, hMinZ);
        addAsphaltStrip(hMinX, hMaxX, hMaxZ, sHalf);
        pushSouthSubwaySurfaceCasters(staticCasters, cx, cz);
      } else {
        const street = new THREE.Mesh(streetPlaneGeo, mats.asphalt);
        street.receiveShadow = true;
        surfaceGroup.add(street);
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
        rx = 0,
        ry = 0,
        rz = 0,
        uvRef = 16
      ) => {
        pushBakedBox(bakeGroup, bw, bh, bd, px, py, pz, mat, uvRef, rx, ry, rz);
      };

      // North sidewalk bordering street (z in [-29, -24]) + sweeping coastal park lawn strictly inside BLOCK_SIZE (keeps N-S streetcar roads clear!)
      if (!hasSouthSubwayEntry) {
        addBox(BLOCK_SIZE, 0.14, 5.0, 0, 0.07, -26.5, mats.sidewalk);
        addBox(BLOCK_SIZE, 0.14, 52.0, 0, 0.07, 2.0, coastLawnMat);
      } else {
        // Sidewalk only along the north sidewalk & subway stairwell apron — strictly disjoint from the park grass!
        const addSidewalkRect = (x0: number, x1: number, z0: number, z1: number) => {
          addBox(x1 - x0, 0.14, z1 - z0, (x0 + x1) * 0.5, 0.07, (z0 + z1) * 0.5, mats.sidewalk, 0, 0, 0, BLOCK_SIZE);
        };
        addSidewalkRect(-29.0, -5.0, -29.0, -24.0);
        addSidewalkRect(-5.0, 7.6, -29.0, -14.0);
        addSidewalkRect(18.6, 29.0, -29.0, -14.0);
        addSidewalkRect(7.6, 18.6, -29.0, -24.6);
        addSidewalkRect(7.6, 18.6, -20.2, -14.0);

        addBox(24.0, 0.14, 52.0, -17.0, 0.07, 2.0, coastLawnMat);
        addBox(34.0, 0.14, 42.0, 12.0, 0.07, 7.0, coastLawnMat);
      }

      // Continuous Oceanside Esplanade Promenade, Limestone Seawall & Wrought-Iron Coastal Railing
      addBox(GRID_STEP, 0.16, 7.2, 0, 0.08, 31.4, mats.sidewalk);
      addBox(GRID_STEP, 5.4, 1.35, 0, -2.55, 34.45, mats.limestone);
      addBox(GRID_STEP, 0.24, 0.72, 0, 0.28, 34.6, mats.romanTravertine);
      addBox(GRID_STEP, 0.09, 0.14, 0, 1.04, 34.6, coastIronMat);
      addBox(GRID_STEP, 0.07, 0.1, 0, 0.56, 34.6, coastIronMat);
      for (let px = -33.0; px <= 33.0; px += 3.0) {
        addBox(0.11, 0.84, 0.11, px, 0.66, 34.6, coastIronMat);
      }
      // Stone shoreline piers every 17.5m along railing
      for (const spx of [-33.5, -16.5, 0, 16.5, 33.5]) {
        addBox(0.68, 1.25, 0.68, spx, 0.72, 34.6, mats.limestone);
        addBox(0.8, 0.14, 0.8, spx, 1.38, 34.6, mats.romanTravertine);
      }
      colliders.push(localBoxToWorldAABB(cx, cz, 0, 0, 34.65, GRID_STEP * 0.5, 0.45, 1.4, 0.0));

      // Park gravel winding walk (strictly inside BLOCK_SIZE) & coastal viewing benches set well clear of streetcar tracks
      addBox(BLOCK_SIZE, 0.05, 2.8, 0, 0.16, 17.5, mats.gravelBallast);
      const benchZ = 22.4;
      for (const bxp of [-20.0, -7.0, 7.0, 20.0]) {
        if (isPointInStreetcarClearance(cx + bxp, cz + benchZ, 2.8)) continue;
        addBox(2.0, 0.08, 0.52, bxp, 0.6, benchZ, mats.weatheredWood);
        addBox(2.0, 0.42, 0.07, bxp, 0.9, benchZ - 0.26, mats.weatheredWood, 0.18, 0, 0);
        addBox(0.08, 0.48, 0.52, bxp - 0.84, 0.38, benchZ, coastIronMat);
        addBox(0.08, 0.48, 0.52, bxp + 0.84, 0.38, benchZ, coastIronMat);
        colliders.push(localBoxToWorldAABB(cx, cz, 0, bxp, benchZ, 1.0, 0.4, 1.1, 0.1));
        pushStaticBoxCaster(staticCasters, cx, cz, 0, bxp, 0.62, benchZ, 2.0, 0.9, 0.58);
      }

      const hotelInteriorGroup = new THREE.Group();
      hotelInteriorGroup.visible = false;
      blockGroup.add(hotelInteriorGroup);
      const intGroup = new THREE.Group();
      const tmpIntGeos: THREE.BufferGeometry[] = [];
      const interiorCasters: StaticShadowCaster[] = [];
      const mhFloors: HotelFloorSlab[] = [];
      const mhStairs: HotelStairFlight[] = [];
      const interiorLightSpecs: MidtownHouseLightSpec[] = [];
      const rainShelters: RainShelterBox[] = [];
      const deferredInteriorSteps: Array<() => void> = [];
      const coastBctx: MidtownHouseInteriorCtx = {
        cx,
        cz,
        rotSteps: 0,
        mats,
        imats: coastImats,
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
        deferredInteriorSteps,
        deferredIntParent: hotelInteriorGroup,
      };

      // Detailed 1930s Coastal Clapboard Cottages facing the Ocean (walkable 2-story interiors!)
      for (let hi = 0; hi < 3; hi++) {
        const lx = -19.5 + hi * 19.5;
        if (hasSouthSubwayEntry && lx > 0) continue;
        const siding = coastHouseSidings[(Math.abs(bx) + hi) % coastHouseSidings.length];
        const hw = 10.2;
        const hd = 8.2;
        const hh = 5.2;
        const hz = -9.5;
        const baseY = 0.14;
        const foundH = 0.64;
        const porchW = hw - 0.8;
        const porchD = 2.4;
        const porchStartZ = hd * 0.5 + 0.14; // strictly outside limestone foundation (hd*0.5 + 0.12) -> zero coplanar!
        const porchZ = porchStartZ + porchD * 0.5;
        const porchFrontZ = porchStartZ + porchD;
        const houseHash = hashCoords(seed, bx * 29 + hi, bz * 17, 733);

        // Foundation plinth (strictly below floor slab top 0.78)
        addBox(hw + 0.24, foundH, hd + 0.24, lx, baseY + foundH * 0.5, hz, mats.limestone);

        // Pierced exterior clapboard walls, transparent windows, wide open front/back doors & full 2-story interior!
        const shellRes = buildWalkableMidtownHouse(coastBctx, {
          lx,
          lz: hz,
          yaw: 0,
          baseY,
          width: hw,
          depth: hd,
          foundH,
          wallH: hh,
          stories: 2,
          sidingMat: siding,
          whiteTrimMat: coastWhiteTrimMat,
          shutterMat: coastShutterMat,
          brickMat: mats.darkBrick,
          porchW,
          porchD,
          porchStartZ,
          houseHash,
          hasBackDoor: true,
        });

        // Corner trim pilasters (strictly clear of pierced inner wall face half - 0.16) & roof cornice fascia
        for (const sx of [-1, 1] as const) {
          for (const sz of [-1, 1] as const) {
            addBox(0.20, hh - 0.04, 0.20, lx + sx * (hw * 0.5 - 0.01), baseY + foundH + hh * 0.5, hz + sz * (hd * 0.5 - 0.01), coastWhiteTrimMat);
          }
        }
        const roofBaseY = baseY + foundH + hh;
        addBox(hw + 0.52, 0.16, hd + 0.52, lx, roofBaseY + 0.05, hz, coastWhiteTrimMat);

        // Pitched dual-slope coastal roof + aligned exterior brick chimney + front dormer
        const rH = 2.6;
        const slopeLen = Math.hypot(hw * 0.5 + 0.45, rH + 0.2);
        const slopeAng = Math.atan2(rH + 0.2, hw * 0.5 + 0.45);
        addBox(slopeLen, 0.18, hd + 0.7, lx - (hw * 0.25 + 0.14), roofBaseY + rH * 0.5 + 0.06, hz, coastRoofMat, 0, 0, slopeAng, 4);
        addBox(slopeLen, 0.18, hd + 0.7, lx + (hw * 0.25 + 0.14), roofBaseY + rH * 0.5 + 0.06, hz, coastRoofMat, 0, 0, -slopeAng, 4);
        const chimTopY = roofBaseY + rH + 1.05;
        const chimBaseY = baseY + foundH + 0.15;
        const chimH = chimTopY - chimBaseY;
        addBox(0.9, chimH, 0.9, lx + shellRes.chimX, chimBaseY + chimH * 0.5, hz + shellRes.chimZ, mats.darkBrick);
        addBox(1.8, 1.3, 1.8, lx, roofBaseY + 0.95, hz + 2.2, siding, 0, 0, 0, 4);
        addBox(2.05, 0.14, 2.0, lx, roofBaseY + 1.65, hz + 2.2, coastRoofMat, 0, 0, 0, 4);
        addBox(0.95, 0.78, 0.12, lx, roofBaseY + 0.95, hz + 3.12, mats.windowWarmLit);

        // Ocean-facing covered front veranda (+Z side) with steps, columns & railings (threshold built in midtownHouseInterior!)
        addBox(porchW, foundH, porchD, lx, baseY + foundH * 0.5, hz + porchZ, mats.weatheredWood);
        for (let st = 0; st < 3; st++) {
          const stepH = (foundH / 3) * (3 - st);
          addBox(
            1.90 - st * 0.02,
            stepH,
            0.35,
            lx,
            baseY + stepH * 0.5 + 0.002 * st,
            hz + porchFrontZ + 0.19 + st * 0.36,
            mats.limestone
          );
        }
        addBox(hw - 0.3, 0.16, 2.8, lx, 3.62, hz + porchZ + 0.12, coastRoofMat, 0.16, 0, 0, 4);
        for (const pOff of [-4.2, -1.2, 1.2, 4.2]) {
          addBox(0.16, 2.65, 0.16, lx + pOff, 2.1, hz + porchFrontZ - 0.15, coastWhiteTrimMat);
        }
        addBox(2.8, 0.09, 0.12, lx - 2.7, 1.62, hz + porchFrontZ - 0.15, coastWhiteTrimMat);
        addBox(2.8, 0.09, 0.12, lx + 2.7, 1.62, hz + porchFrontZ - 0.15, coastWhiteTrimMat);

        // Garden walkway starting cleanly past the bottom veranda step + flanking front flowerbeds
        addBox(1.5, 0.06, 10.76, lx, 0.16, hz + porchFrontZ + 1.12 + 5.38, mats.sidewalk);
        addBox(2.4, 0.32, 0.65, lx - 3.2, 0.3, hz + porchFrontZ + 0.45, coastFlowerMat);
        addBox(2.4, 0.32, 0.65, lx + 3.2, 0.3, hz + porchFrontZ + 0.45, coastFlowerMat);

        // Rain shelters covering cottage interior & veranda
        pushRainShelterBox(rainShelters, cx, cz, 0, lx, hz, hw * 0.5 + 0.25, hd * 0.5 + 0.25, baseY - 0.5, roofBaseY + rH);
        pushRainShelterBox(rainShelters, cx, cz, 0, lx, hz + porchZ, porchW * 0.5 + 0.25, porchD * 0.5 + 0.25, baseY - 0.5, 3.85);

        // Watertight attic ceiling, foundation plinth, chimney, veranda & planter shadow casters
        pushStaticBoxCaster(staticCasters, cx, cz, 0, lx, roofBaseY + 0.14, hz, hw + 0.45, 0.24, hd + 0.45);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, lx, baseY + foundH * 0.5, hz, hw + 0.24, foundH, hd + 0.24);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, lx + shellRes.chimX, chimBaseY + chimH * 0.5, hz + shellRes.chimZ, 0.9, chimH, 0.9);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, lx, baseY + foundH * 0.5, hz + porchZ, porchW, foundH, porchD);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, lx, 3.62, hz + porchZ + 0.12, hw - 0.3, 0.18, 2.8, 0.16, 0, 0);
        for (const pOff of [-4.2, -1.2, 1.2, 4.2]) {
          pushStaticBoxCaster(staticCasters, cx, cz, 0, lx + pOff, 2.1, hz + porchFrontZ - 0.15, 0.16, 2.65, 0.16);
        }
        pushStaticBoxCaster(staticCasters, cx, cz, 0, lx - 3.2, 0.3, hz + porchFrontZ + 0.45, 2.4, 0.32, 0.65);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, lx + 3.2, 0.3, hz + porchFrontZ + 0.45, 2.4, 0.32, 0.65);
        if (hi === 1) {
          pushLightAnchor(lightAnchors, cx, cz, 0, lx, 3.2, hz + hd * 0.5 + 1.8, 0xffcc7e, 11, 20, 1.6, rng() * 6.28, false);
        }
      }

      // Multi-canopy coastal park shade trees along the seaward lawn (strictly clear of streetcar tracks & quay curves!)
      const trunkMats: THREE.Matrix4[] = [];
      const leafMatsA: THREE.Matrix4[] = [];
      const leafMatsB: THREE.Matrix4[] = [];
      for (const [tx, tz] of [
        [-22.0, 9.5],
        [-11.0, 11.5],
        [8.5, 10.0],
        [21.5, 10.5],
        [-15.0, 14.0],
        [1.5, 13.5],
        [15.5, 14.0],
      ] as const) {
        if (isPointInStreetcarClearance(cx + tx, cz + tz, 2.8)) continue;
        const th = 2.8 + rng() * 0.8;
        _coastDummy.position.set(tx, 0.14 + th * 0.5, tz);
        _coastDummy.rotation.set(0, 0, 0);
        _coastDummy.scale.set(1, th, 1);
        _coastDummy.updateMatrix();
        trunkMats.push(_coastDummy.matrix.clone());

        const cr = 2.0 + rng() * 0.55;
        const cy = 0.14 + th + cr * 0.55;
        _coastDummy.position.set(tx, cy, tz);
        _coastDummy.rotation.set(0, rng() * 3.1, 0);
        _coastDummy.scale.set(cr * 1.1, cr * 0.8, cr);
        _coastDummy.updateMatrix();
        leafMatsA.push(_coastDummy.matrix.clone());

        _coastDummy.position.set(tx + 0.7, 0.14 + th + cr * 0.4, tz + 0.5);
        _coastDummy.rotation.set(0, rng() * 3.1, 0);
        _coastDummy.scale.set(cr * 0.72, cr * 0.65, cr * 0.72);
        _coastDummy.updateMatrix();
        leafMatsB.push(_coastDummy.matrix.clone());

        // Trunk + canopy stencil shadow casters
        pushStaticPrismCaster(staticCasters, coastTreeTrunkOccluder, cx, cz, 0, tx, 0.14 + th * 0.5, tz, 1, th, 1);
        pushStaticPrismCaster(staticCasters, coastTreeCanopyOccluder, cx, cz, 0, tx, cy, tz, cr, cr * 1.45, cr);
      }

      // Coastal promenade lamps (skip streetcar quay clearance)
      for (const lx of [-18.0, 18.0]) {
        const [wx, wz] = localToWorldXZ(lx, 31.8, cx, cz, 0);
        if (isPointInStreetcarClearance(wx, wz, 0.75)) continue;
        const lamp = buildStreetlamp(mats);
        lamp.position.set(lx, 0.14, 31.8);
        surfaceGroup.add(lamp);
        pushStaticPrismCaster(staticCasters, lampPoleOccluder, cx, cz, 0, lx, 2.94, 31.8);
        pushLightAnchor(lightAnchors, cx, cz, 0, lx, 5.64, 31.8, 0xffd796, 15, 26, 1.5, rng() * 6.28, false);
      }

      const bakedParts = bakeGroupToParts(bakeGroup, (g) => g);
      for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();
      for (let i = 0; i < bakedParts.length; i++) {
        const mesh = new THREE.Mesh(bakedParts[i].geo, bakedParts[i].mat);
        mesh.castShadow = !isSoftwareGl;
        mesh.receiveShadow = true;
        surfaceGroup.add(mesh);
      }
      const bakedIntParts = bakeGroupToParts(intGroup, (g) => g);
      for (let i = 0; i < tmpIntGeos.length; i++) tmpIntGeos[i].dispose();
      for (let i = 0; i < bakedIntParts.length; i++) {
        const mesh = new THREE.Mesh(bakedIntParts[i].geo, bakedIntParts[i].mat);
        mesh.castShadow = false;
        mesh.receiveShadow = true;
        hotelInteriorGroup.add(mesh);
      }
      if (trunkMats.length > 0)
        surfaceGroup.add(buildInstancedMeshFromMatrices(coastTrunkGeo, coastBarkMat, trunkMats));
      if (leafMatsA.length > 0)
        surfaceGroup.add(buildInstancedMeshFromMatrices(coastRockGeo, coastLeafMat, leafMatsA));
      if (leafMatsB.length > 0)
        surfaceGroup.add(buildInstancedMeshFromMatrices(coastRockGeo, coastLeafAltMat, leafMatsB));

      // 1 Midtown stroller along coastal esplanade promenade or park gravel walk
      const rawMidCoastSpots = [
        { x: -11.0, z: 30.2, y: 0.16, rotY: 0.25 + rng() * 0.7, withLetter: false },
        { x: 11.0, z: 30.2, y: 0.16, rotY: -0.45 + rng() * 0.7, withLetter: false },
        { x: -13.5, z: 17.5, y: 0.185, rotY: 0.65 + rng() * 0.9, withLetter: false },
        { x: 13.5, z: 17.5, y: 0.185, rotY: -0.9 + rng() * 0.9, withLetter: false },
        { x: 0.0, z: 30.2, y: 0.16, rotY: (rng() - 0.5) * 0.8, withLetter: false },
      ];
      const midCoastStart = Math.abs(hashCoords(seed, bx, bz, 863)) % rawMidCoastSpots.length;
      const orderedMidCoastSpots = [
        ...rawMidCoastSpots.slice(midCoastStart),
        ...rawMidCoastSpots.slice(0, midCoastStart),
      ];
      placeStreetCrowdAndLetters(
        surfaceGroup,
        orderedMidCoastSpots,
        bx,
        bz,
        cx,
        cz,
        0,
        key,
        'Midtown Coastal Park & Cottages',
        rng,
        artifacts,
        lightAnchors,
        staticCasters,
        { zone: 'midtown', maxCount: 1, colliders, colliderPad: 0.75 }
      );

      const { mesh: shadowVolumeMesh, bounds: shadowVolumeBounds } =
        finalizeBlockShadowMesh(staticCasters);
      const surfaceOccluders = staticCasters.map(buildStaticOccluderRecord);
      const coastInteriorLights: ConeLightData[] = [];
      const coastInterior: HotelInteriorZone = {
        worldX: cx,
        worldZ: cz,
        rotSteps: 0,
        minX: -26.0,
        maxX: 26.0,
        minZ: -17.0,
        maxZ: 1.0,
        ceilY: 9.5,
        floors: mhFloors,
        stairs: mhStairs,
        isVisible: false,
        doorOpenAmount: 1,
        interiorOccluders: [],
        interiorLights: coastInteriorLights,
      };
      const boundingBox = new THREE.Box3(
        new THREE.Vector3(cx - 38, -6, cz - 38),
        new THREE.Vector3(cx + 38, 16, cz + 38)
      );
      const record: CityBlockRecord = {
        key,
        bx,
        bz,
        kind: 'waterfront',
        name: 'Midtown Coastal Park & Cottages',
        group: blockGroup,
        surfaceGroup,
        hotelInteriorGroup,
        boundingBox,
        colliders,
        skyObstacles,
        artifacts,
        hotelInterior: coastInterior,
        lightAnchors,
        rainShelters,
        shadowVolumeMesh,
        shadowVolumeBounds,
        surfaceOccluders,
        deferredInteriorSteps,
      };
      deferredInteriorSteps.push(() => {
        const interiorShadow = finalizeBlockShadowMesh(interiorCasters, 22);
        interiorShadow.mesh.visible = coastInterior.isVisible;
        record.hotelInteriorShadowMesh = interiorShadow.mesh;
        const interiorOccs = interiorCasters.map(buildStaticOccluderRecord);
        coastInterior.interiorOccluders = interiorOccs;
        const lightOccPool: StaticOccluderRecord[] = [...surfaceOccluders, ...interiorOccs];
        const LIGHTS_PER_STEP = 4;
        for (let start = 0; start < interiorLightSpecs.length; start += LIGHTS_PER_STEP) {
          const end = Math.min(interiorLightSpecs.length, start + LIGHTS_PER_STEP);
          deferredInteriorSteps.push(() => {
            bakeMidtownHouseInteriorLightRange(
              key,
              cx,
              cz,
              0,
              interiorLightSpecs,
              lightOccPool,
              start,
              end,
              coastInteriorLights
            );
          });
        }
      });
      return record;
    }

    if (zone === 'country') {
      // COUNTRY SHORELINE: Detailed natural rock & sloping sandy beach ONLY (zero houses, zero piers, zero seawalls)
      const bakeGroup = new THREE.Group();
      const tmpGeos: THREE.BufferGeometry[] = [];
      const addPart = (
        geo: THREE.BufferGeometry,
        px: number,
        py: number,
        pz: number,
        mat: THREE.Material,
        rx = 0,
        ry = 0,
        rz = 0
      ) => {
        tmpGeos.push(geo);
        const m = new THREE.Mesh(geo, mat);
        m.position.set(px, py, pz);
        m.rotation.set(rx, ry, rz);
        bakeGroup.add(m);
      };

      const westIsMidtown = getCityZone(bx - 1, bz) === 'midtown';
      const eastIsMidtown = getCityZone(bx + 1, bz) === 'midtown';
      const roadSide: -1 | 0 | 1 = westIsMidtown ? -1 : eastIsMidtown ? 1 : 0;
      const beachW = roadSide !== 0 ? GRID_STEP - 7.0 : GRID_STEP; // 63.0m when 7.0m road allowance + retaining shoulder kept at road level
      const beachCenterX = roadSide !== 0 ? -roadSide * 3.5 : 0;
      const beachMinX = roadSide < 0 ? -26.2 : -32.0;
      const beachMaxX = roadSide > 0 ? 26.2 : 32.0;

      if (roadSide !== 0) {
        // Keep the shared midtown-to-country road allowance (|x| ∈ [29, 35]) at road level (y = 0)
        // with oceanside esplanade, south seawall, and a wrap-around retaining seawall enclosing the road area
        // so streetcars can still run along the boundary street seamlessly!
        addPart(
          applyBoxWorldUVs(new THREE.BoxGeometry(6.0, 0.30, 62.8), 6.0, 0.30, 62.8, 16),
          roadSide * 32.0,
          -0.15,
          -3.6,
          mats.asphalt
        );
        addPart(
          applyBoxWorldUVs(new THREE.BoxGeometry(1.0, 0.28, 62.8), 1.0, 0.28, 62.8, 16),
          roadSide * 28.5,
          0.0,
          -3.6,
          mats.sidewalk
        );
        addPart(
          applyBoxWorldUVs(new THREE.BoxGeometry(7.0, 0.32, 7.2), 7.0, 0.32, 7.2, 16),
          roadSide * 31.5,
          0.0,
          31.4,
          mats.sidewalk
        );

        // South seawall & coastal railing along the 7m road allowance (matches midtown seawall profile!)
        addPart(
          applyBoxWorldUVs(new THREE.BoxGeometry(7.0, 5.4, 1.35), 7.0, 5.4, 1.35, 16),
          roadSide * 31.5,
          -2.55,
          34.45,
          mats.limestone
        );
        addPart(
          applyBoxWorldUVs(new THREE.BoxGeometry(7.0, 0.24, 0.72), 7.0, 0.24, 0.72, 16),
          roadSide * 31.5,
          0.28,
          34.6,
          mats.romanTravertine
        );
        addPart(new THREE.BoxGeometry(7.0, 0.09, 0.14), roadSide * 31.5, 1.04, 34.6, coastIronMat);
        addPart(new THREE.BoxGeometry(7.0, 0.07, 0.10), roadSide * 31.5, 0.56, 34.6, coastIronMat);
        for (const pxOff of [30.2, 33.2]) {
          addPart(new THREE.BoxGeometry(0.11, 0.84, 0.11), roadSide * pxOff, 0.66, 34.6, coastIronMat);
        }
        colliders.push(localBoxToWorldAABB(cx, cz, 0, roadSide * 31.5, 34.65, 3.5, 0.45, 1.4, 0.0));

        // Wrap-around retaining seawall & coastal railing along the beach-facing edge (x = roadSide * 28.35, z ∈ [-12, +34.6])
        const wrapLen = 46.6;
        const wrapMidZ = 11.3;
        const wallX = roadSide * 28.35;
        addPart(
          applyBoxWorldUVs(new THREE.BoxGeometry(1.35, 5.4, wrapLen), 1.35, 5.4, wrapLen, 16),
          wallX,
          -2.55,
          wrapMidZ,
          mats.limestone
        );
        addPart(
          applyBoxWorldUVs(new THREE.BoxGeometry(0.72, 0.24, wrapLen), 0.72, 0.24, wrapLen, 16),
          wallX,
          0.28,
          wrapMidZ,
          mats.romanTravertine
        );
        addPart(new THREE.BoxGeometry(0.14, 0.09, wrapLen), wallX, 1.04, wrapMidZ, coastIronMat);
        addPart(new THREE.BoxGeometry(0.10, 0.07, wrapLen), wallX, 0.56, wrapMidZ, coastIronMat);
        for (let pz = -10.5; pz <= 33.0; pz += 3.0) {
          addPart(new THREE.BoxGeometry(0.11, 0.84, 0.11), wallX, 0.66, pz, coastIronMat);
        }
        for (const spz of [-12.0, 3.5, 19.0, 34.6]) {
          addPart(new THREE.BoxGeometry(0.68, 1.25, 0.68), wallX, 0.72, spz, mats.limestone);
          addPart(new THREE.BoxGeometry(0.80, 0.14, 0.80), wallX, 1.38, spz, mats.romanTravertine);
        }
        colliders.push(localBoxToWorldAABB(cx, cz, 0, wallX, wrapMidZ, 0.45, wrapLen * 0.5, 1.4, -2.5));
        pushStaticBoxCaster(staticCasters, cx, cz, 0, wallX, -0.6, wrapMidZ, 1.1, 3.0, wrapLen);
      }

      // Sculpted Wiggling Country Shoreline (bluff grass, golden dry sand, wet tidal sand & animated lapping-wave surf!)
      const beachStartX = beachCenterX - beachW * 0.5;
      const beachEndX = beachCenterX + beachW * 0.5;
      const beachSegs = Math.max(24, Math.round(beachW / 1.5));

      const buildBeachStripGeo = (
        zNearFn: (wx: number) => number,
        zFarFn: (wx: number) => number,
        zMidFn?: (wx: number) => number,
        x0 = beachStartX,
        x1 = beachEndX
      ): THREE.BufferGeometry => {
        const positions: number[] = [];
        const uvs: number[] = [];
        const indices: number[] = [];
        const rows = zMidFn ? 3 : 2;
        const segs = Math.max(4, Math.round(((x1 - x0) / Math.max(1, beachW)) * beachSegs));
        for (let i = 0; i <= segs; i++) {
          const lx = THREE.MathUtils.lerp(x0, x1, i / segs);
          const wx = cx + lx;
          const zs = zMidFn ? [zNearFn(wx), zMidFn(wx), zFarFn(wx)] : [zNearFn(wx), zFarFn(wx)];
          for (let r = 0; r < rows; r++) {
            const lz = zs[r];
            const y = evalCountryBeachY(wx, lz, bx, bz);
            positions.push(lx, y, lz);
            uvs.push(wx / 10.0, (cz + lz) / 10.0);
          }
        }
        for (let i = 0; i < segs; i++) {
          for (let r = 0; r < rows - 1; r++) {
            const a = i * rows + r;
            const b = i * rows + r + 1;
            const c = (i + 1) * rows + r + 1;
            const d = (i + 1) * rows + r;
            indices.push(a, b, c, a, c, d);
          }
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
        geo.setIndex(indices);
        geo.computeVertexNormals();
        return geo;
      };

      if (hasSouthSubwayEntry) {
        // Cut out the south subway entrance stairwell (x ∈ [7.6, 18.6], z ∈ [-24.6, -20.2]) cleanly from the bluff grass
        const hMinX = 7.6;
        const hMaxX = 18.6;
        const hMinZ = -24.6;
        const hMaxZ = -20.2;
        const addBluffPiece = (
          x0: number,
          x1: number,
          zNear: (wx: number) => number,
          zFar: (wx: number) => number
        ) => {
          if (x1 - x0 <= 0.05) return;
          const g = buildBeachStripGeo(zNear, zFar, undefined, x0, x1);
          tmpGeos.push(g);
          bakeGroup.add(new THREE.Mesh(g, coastBluffGrassMat));
        };
        addBluffPiece(beachStartX, hMinX, () => -35.0, (wx) => getCountryBeachProfile(wx, bx, bz).zBluff);
        addBluffPiece(hMaxX, beachEndX, () => -35.0, (wx) => getCountryBeachProfile(wx, bx, bz).zBluff);
        addBluffPiece(hMinX, hMaxX, () => -35.0, () => hMinZ);
        addBluffPiece(hMinX, hMaxX, () => hMaxZ, (wx) => getCountryBeachProfile(wx, bx, bz).zBluff);
        pushSouthSubwaySurfaceCasters(staticCasters, cx, cz);
      } else {
        const bluffGeo = buildBeachStripGeo(
          () => -35.0,
          (wx) => getCountryBeachProfile(wx, bx, bz).zBluff
        );
        tmpGeos.push(bluffGeo);
        bakeGroup.add(new THREE.Mesh(bluffGeo, coastBluffGrassMat));
      }

      // Continuous Textured Beach Sand (smoothly blends dry golden sand -> damp shore -> wet tidal sand -> dark seabed into water!)
      const sandPositions: number[] = [];
      const sandUvs: number[] = [];
      const sandColors: number[] = [];
      const sandIndices: number[] = [];
      const sandRowColors = [
        new THREE.Color(0xd6c398), // 0: zBluff (dry golden upper beach sand)
        new THREE.Color(0xd0bc90), // 1: mid dry sand
        new THREE.Color(0xc2ac80), // 2: onset of damp transition
        new THREE.Color(0xa6916b), // 3: zWet (soft mid-damp sand)
        new THREE.Color(0x837153), // 4: rich saturated wet tidal sand
        new THREE.Color(0x5c5545), // 5: zWaterline (wet waterline meeting ocean)
        new THREE.Color(0x2d3b40), // 6: shallow submerged seabed
        new THREE.Color(0x13222c), // 7: zSea (deep seabed blending into ocean water)
      ];
      const sandRows = sandRowColors.length;
      const tmpSandCol = new THREE.Color();
      for (let i = 0; i <= beachSegs; i++) {
        const lx = THREE.MathUtils.lerp(beachStartX, beachEndX, i / beachSegs);
        const wx = cx + lx;
        const prof = getCountryBeachProfile(wx, bx, bz);
        // Subtle organic along-shore modulation so the damp sand edge wanders naturally
        const dampWobble = Math.sin(wx * 0.19 + 0.7) * 0.9 + Math.cos(wx * 0.43) * 0.45;
        const zWetSoft = prof.zWet + dampWobble;
        const zs = [
          prof.zBluff,
          THREE.MathUtils.lerp(prof.zBluff, zWetSoft, 0.52),
          Math.max(prof.zBluff + 1.5, zWetSoft - 4.2),
          zWetSoft,
          THREE.MathUtils.lerp(zWetSoft, prof.zWaterline, 0.54),
          prof.zWaterline,
          THREE.MathUtils.lerp(prof.zWaterline, prof.zSea, 0.46),
          prof.zSea,
        ];
        const toneVar = 1.0 + Math.sin(wx * 0.13) * 0.035;
        for (let r = 0; r < sandRows; r++) {
          const lz = zs[r];
          const y = evalCountryBeachY(wx, lz, bx, bz);
          sandPositions.push(lx, y, lz);
          sandUvs.push(wx / 10.0, (cz + lz) / 10.0);
          tmpSandCol.copy(sandRowColors[r]).multiplyScalar(toneVar);
          sandColors.push(tmpSandCol.r, tmpSandCol.g, tmpSandCol.b);
        }
      }
      for (let i = 0; i < beachSegs; i++) {
        for (let r = 0; r < sandRows - 1; r++) {
          const a = i * sandRows + r;
          const b = i * sandRows + r + 1;
          const c = (i + 1) * sandRows + r + 1;
          const d = (i + 1) * sandRows + r;
          sandIndices.push(a, b, c, a, c, d);
        }
      }
      const beachSandGeo = new THREE.BufferGeometry();
      beachSandGeo.setAttribute('position', new THREE.Float32BufferAttribute(sandPositions, 3));
      beachSandGeo.setAttribute('uv', new THREE.Float32BufferAttribute(sandUvs, 2));
      beachSandGeo.setAttribute('color', new THREE.Float32BufferAttribute(sandColors, 3));
      beachSandGeo.setIndex(sandIndices);
      beachSandGeo.computeVertexNormals();
      const beachSandMesh = new THREE.Mesh(beachSandGeo, coastBeachSandMat);
      beachSandMesh.castShadow = false;
      beachSandMesh.receiveShadow = true;
      surfaceGroup.add(beachSandMesh);

      // Continuous Inshore Ocean Water Surface (extends real oceanWater north into the sloping beach sand
      // so the waterline physically intersects through every wiggling cove and curve at y = -2.2!)
      const zWaterNorth = 10.0;
      const zWaterSouth = 33.0;
      const waterSegsX = Math.max(8, Math.round(beachW / 8.0));
      const waterSegsZ = 4;
      const waterPositions: number[] = [];
      const waterNormals: number[] = [];
      const waterUvs: number[] = [];
      const waterIndices: number[] = [];
      for (let iz = 0; iz <= waterSegsZ; iz++) {
        const lz = THREE.MathUtils.lerp(zWaterNorth, zWaterSouth, iz / waterSegsZ);
        const wz = cz + lz;
        for (let ix = 0; ix <= waterSegsX; ix++) {
          const lx = THREE.MathUtils.lerp(beachStartX, beachEndX, ix / waterSegsX);
          const wx = cx + lx;
          waterPositions.push(lx, COUNTRY_BEACH_WATER_Y, lz);
          waterNormals.push(0, 1, 0);
          // Match oceanMesh PlaneGeometry(1750, 960) world UV scale for seamless oceanBumpTex continuity
          waterUvs.push(wx / 1750.0, -wz / 960.0);
        }
      }
      const waterCols = waterSegsX + 1;
      for (let iz = 0; iz < waterSegsZ; iz++) {
        for (let ix = 0; ix < waterSegsX; ix++) {
          const a = iz * waterCols + ix;
          const b = (iz + 1) * waterCols + ix;
          const c = (iz + 1) * waterCols + (ix + 1);
          const d = iz * waterCols + (ix + 1);
          waterIndices.push(a, b, c, a, c, d);
        }
      }
      const beachWaterGeo = new THREE.BufferGeometry();
      beachWaterGeo.setAttribute('position', new THREE.Float32BufferAttribute(waterPositions, 3));
      beachWaterGeo.setAttribute('normal', new THREE.Float32BufferAttribute(waterNormals, 3));
      beachWaterGeo.setAttribute('uv', new THREE.Float32BufferAttribute(waterUvs, 2));
      beachWaterGeo.setIndex(waterIndices);
      const beachWaterMesh = new THREE.Mesh(beachWaterGeo, mats.oceanWater);
      beachWaterMesh.castShadow = false;
      beachWaterMesh.receiveShadow = false;
      surfaceGroup.add(beachWaterMesh);

      // Animated Lapping-Wave Swash Ribbon (translucent swash + frothy surf washing up & down the curved waterline!)
      const surfPositions: number[] = [];
      const surfUvs: number[] = [];
      const surfIndices: number[] = [];
      const surfRows = 6;
      for (let i = 0; i <= beachSegs; i++) {
        const lx = THREE.MathUtils.lerp(beachStartX, beachEndX, i / beachSegs);
        const wx = cx + lx;
        const prof = getCountryBeachProfile(wx, bx, bz);
        const zTopSwash = prof.zWaterline - 5.5;
        const zWater = prof.zWaterline;
        const zSurfOuter = prof.zWaterline + 5.5;
        for (let r = 0; r < surfRows; r++) {
          const v = r / (surfRows - 1); // 0 = upper swash reach, 0.5 = waterline, 1.0 = outer surf fade
          const lz =
            v <= 0.5
              ? THREE.MathUtils.lerp(zTopSwash, zWater, v * 2.0)
              : THREE.MathUtils.lerp(zWater, zSurfOuter, (v - 0.5) * 2.0);
          const sandY = evalCountryBeachY(wx, lz, bx, bz);
          const y = Math.max(COUNTRY_BEACH_WATER_Y + 0.035, sandY + 0.045);
          surfPositions.push(lx, y, lz);
          surfUvs.push(wx, v);
        }
      }
      for (let i = 0; i < beachSegs; i++) {
        for (let r = 0; r < surfRows - 1; r++) {
          const a = i * surfRows + r;
          const b = i * surfRows + r + 1;
          const c = (i + 1) * surfRows + r + 1;
          const d = (i + 1) * surfRows + r;
          surfIndices.push(a, b, c, a, c, d);
        }
      }
      const surfGeo = new THREE.BufferGeometry();
      surfGeo.setAttribute('position', new THREE.Float32BufferAttribute(surfPositions, 3));
      surfGeo.setAttribute('uv', new THREE.Float32BufferAttribute(surfUvs, 2));
      surfGeo.setIndex(surfIndices);
      surfGeo.computeVertexNormals();
      const surfMesh = new THREE.Mesh(surfGeo, mats.beachSurf);
      surfMesh.castShadow = false;
      surfMesh.receiveShadow = false;
      surfMesh.renderOrder = 2;
      surfaceGroup.add(surfMesh);

      // Natural stratified granite rock outcrops, boulder clusters, tide-pool cobbles, driftwood & dune grass
      const graniteMats: THREE.Matrix4[] = [];
      const slateMats: THREE.Matrix4[] = [];
      const pebbleMats: THREE.Matrix4[] = [];
      const tuftMats: THREE.Matrix4[] = [];

      const beachYAt = (lx: number, lz: number): number => evalCountryBeachY(cx + lx, lz, bx, bz);

      // 3-4 rugged coastal rock headland clusters with layered granite/slate shelves
      const clusterCount = 3 + (hashCoords(seed, bx, bz, 521) % 2);
      const clusterSpanX = beachMaxX - beachMinX - 8.0;
      for (let ci = 0; ci < clusterCount; ci++) {
        const clX = THREE.MathUtils.clamp(
          beachMinX + 4.0 + ((ci + 0.5) / clusterCount) * clusterSpanX + (rng() - 0.5) * 6.0,
          beachMinX + 2.0,
          beachMaxX - 2.0
        );
        const clProf = getCountryBeachProfile(cx + clX, bx, bz);
        const clZ = clProf.zBluff + 4.0 + rng() * Math.max(8.0, clProf.zWaterline - clProf.zBluff - 8.0);
        const clY = beachYAt(clX, clZ);
        const mainR = 1.8 + rng() * 1.8;

        const clYaw = rng() * Math.PI * 2;
        _coastDummy.position.set(clX, clY + mainR * 0.35, clZ);
        _coastDummy.rotation.set((rng() - 0.5) * 0.18, clYaw, (rng() - 0.5) * 0.16);
        _coastDummy.scale.set(mainR * 1.35, mainR * 0.72, mainR * 1.05);
        _coastDummy.updateMatrix();
        (ci % 2 === 0 ? graniteMats : slateMats).push(_coastDummy.matrix.clone());
        pushStaticPrismCaster(
          staticCasters,
          coastRockOccluder,
          cx,
          cz,
          0,
          clX,
          clY + mainR * 0.35,
          clZ,
          mainR * 1.28,
          mainR * 0.96,
          mainR * 1.0,
          clYaw
        );
        colliders.push(
          localBoxToWorldAABB(cx, cz, 0, clX, clZ, mainR * 1.05, mainR * 0.9, clY + mainR * 0.9, clY - 0.5)
        );

        // Satellite stacked boulders & ledges around each headland rock
        for (let sb = 0; sb < 4; sb++) {
          const ang = (sb / 4) * Math.PI * 2 + rng() * 0.8;
          const dist = mainR * (0.65 + rng() * 0.7);
          const rx = THREE.MathUtils.clamp(clX + Math.cos(ang) * dist, beachMinX, beachMaxX);
          const rz = THREE.MathUtils.clamp(clZ + Math.sin(ang) * dist, -10, 30);
          const ry = beachYAt(rx, rz);
          const rr = 0.75 + rng() * 1.05;
          const rYaw = rng() * 6.28;
          _coastDummy.position.set(rx, ry + rr * 0.28, rz);
          _coastDummy.rotation.set((rng() - 0.5) * 0.2, rYaw, (rng() - 0.5) * 0.2);
          _coastDummy.scale.set(rr * 1.25, rr * 0.62, rr * 0.95);
          _coastDummy.updateMatrix();
          (sb % 2 === 0 ? slateMats : graniteMats).push(_coastDummy.matrix.clone());
          pushStaticPrismCaster(
            staticCasters,
            coastRockOccluder,
            cx,
            cz,
            0,
            rx,
            ry + rr * 0.28,
            rz,
            rr * 1.2,
            rr * 0.84,
            rr * 0.92,
            rYaw
          );
        }
      }

      // Scattered smooth tide-pool cobbles & pebbles along the wiggling waterline
      for (let pi = 0; pi < 28; pi++) {
        const px = beachMinX + rng() * (beachMaxX - beachMinX);
        const pProf = getCountryBeachProfile(cx + px, bx, bz);
        const pz = pProf.zWet - 4.0 + rng() * (pProf.zWaterline - pProf.zWet + 5.0);
        const py = beachYAt(px, pz);
        const s = 0.45 + rng() * 0.85;
        const pYaw = rng() * 6.28;
        _coastDummy.position.set(px, py + 0.08 * s, pz);
        _coastDummy.rotation.set((rng() - 0.5) * 0.24, pYaw, (rng() - 0.5) * 0.24);
        _coastDummy.scale.set(s * 1.2, s * 0.52, s);
        _coastDummy.updateMatrix();
        pebbleMats.push(_coastDummy.matrix.clone());
        pushStaticPrismCaster(
          staticCasters,
          coastPebbleOccluder,
          cx,
          cz,
          0,
          px,
          py + 0.08 * s,
          pz,
          s * 1.15,
          s * 0.72,
          s * 0.95,
          pYaw
        );
      }

      // 2-3 sun-bleached driftwood logs resting flat along the wiggling high-tide wrack line
      for (let di = 0; di < 3; di++) {
        const dx = THREE.MathUtils.clamp(
          beachMinX + 6.0 + di * 20.0 + (rng() - 0.5) * 6.0,
          beachMinX + 2.5,
          beachMaxX - 2.5
        );
        const dProf = getCountryBeachProfile(cx + dx, bx, bz);
        const dz = dProf.zWet - 2.0 + (rng() - 0.5) * 4.0;
        const dy = beachYAt(dx, dz) + 0.16;
        const dLen = 2.8 + rng() * 2.4;
        const dYaw = (rng() - 0.5) * 0.7;
        const logGeo = new THREE.CylinderGeometry(0.14, 0.2, dLen, 7);
        logGeo.rotateZ(Math.PI / 2); // Orient log horizontally along X so pure Y-yaw matches shadow caster exactly
        addPart(
          logGeo,
          dx,
          dy,
          dz,
          coastDriftwoodMat,
          0,
          dYaw,
          0
        );
        pushStaticBoxCaster(staticCasters, cx, cz, 0, dx, dy, dz, dLen, 0.34, 0.34, 0, dYaw, 0);
      }

      // Clumps of marram dune grass & wild coastal scrub crowning the north bluff & upper dunes
      for (let gi = 0; gi < 34; gi++) {
        const gx = beachMinX + rng() * (beachMaxX - beachMinX);
        const gProf = getCountryBeachProfile(cx + gx, bx, bz);
        const gz = -31.0 + rng() * Math.max(12.0, gProf.zBluff + 35.0);
        const gy = beachYAt(gx, gz);
        const gs = 0.75 + rng() * 0.9;
        const rotX = (rng() - 0.5) * 0.14;
        const rotY = rng() * 6.28;
        const rotZ = (rng() - 0.5) * 0.14;
        if (hasSouthSubwayEntry && gx >= 5.5 && gx <= 21.0 && gz >= -27.5 && gz <= -18.0) continue;
        _coastDummy.position.set(gx, gy + 0.35 * gs, gz);
        _coastDummy.rotation.set(rotX, rotY, rotZ);
        _coastDummy.scale.set(gs * 1.15, gs, gs * 1.15);
        _coastDummy.updateMatrix();
        tuftMats.push(_coastDummy.matrix.clone());
        pushStaticPrismCaster(
          staticCasters,
          coastTuftOccluder,
          cx,
          cz,
          0,
          gx,
          gy + 0.35 * gs,
          gz,
          gs * 1.12,
          gs,
          gs * 1.12,
          rotY
        );
      }

      const bakedParts = bakeGroupToParts(bakeGroup, (g) => g);
      for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();
      for (let i = 0; i < bakedParts.length; i++) {
        const mesh = new THREE.Mesh(bakedParts[i].geo, bakedParts[i].mat);
        mesh.castShadow = !isSoftwareGl;
        mesh.receiveShadow = true;
        surfaceGroup.add(mesh);
      }
      if (graniteMats.length > 0)
        surfaceGroup.add(buildInstancedMeshFromMatrices(coastRockGeo, coastGraniteMat, graniteMats));
      if (slateMats.length > 0)
        surfaceGroup.add(buildInstancedMeshFromMatrices(coastRockGeo, coastSlateRockMat, slateMats));
      if (pebbleMats.length > 0)
        surfaceGroup.add(buildInstancedMeshFromMatrices(coastPebbleGeo, coastGraniteMat, pebbleMats));
      if (tuftMats.length > 0)
        surfaceGroup.add(buildInstancedMeshFromMatrices(coastTuftGeo, coastDuneGrassMat, tuftMats));

      // 1 Country resident strolling along dry upper bluff/beach (Scrub coastline r >= COUNTRY_WILDERNESS_BLOCKS has no people)
      if (Math.hypot(bx, bz) < COUNTRY_WILDERNESS_BLOCKS) {
        const rawCountryCoastSpots: Array<{ x: number; z: number; y: number; rotY: number; withLetter: boolean }> = [];
        for (const lx of [-16.0, -6.0, 6.0, 16.0, 0.0]) {
          if (lx < beachStartX + 3.0 || lx > beachEndX - 3.0) continue;
          const prof = getCountryBeachProfile(cx + lx, bx, bz);
          const lz = prof.zBluff + 2.4;
          if (hasSouthSubwayEntry && lx >= 6.8 && lx <= 19.6 && lz >= -25.4 && lz <= -19.4) continue;
          const py = evalCountryBeachY(cx + lx, lz, bx, bz);
          if (py < 0.25) continue;
          rawCountryCoastSpots.push({
            x: lx,
            z: lz,
            y: py,
            rotY: (rng() - 0.5) * 1.1,
            withLetter: false,
          });
        }
        if (rawCountryCoastSpots.length > 0) {
          const coastStart = Math.abs(hashCoords(seed, bx, bz, 881)) % rawCountryCoastSpots.length;
          const orderedCoastSpots = [
            ...rawCountryCoastSpots.slice(coastStart),
            ...rawCountryCoastSpots.slice(0, coastStart),
          ];
          placeStreetCrowdAndLetters(
            surfaceGroup,
            orderedCoastSpots,
            bx,
            bz,
            cx,
            cz,
            0,
            key,
            'Natural Rocky Coastline & Beach',
            rng,
            artifacts,
            lightAnchors,
            staticCasters,
            { zone: 'country', maxCount: 1, colliders, colliderPad: 0.8 }
          );
        }
      }

      const { mesh: shadowVolumeMesh, bounds: shadowVolumeBounds } =
        finalizeBlockShadowMesh(staticCasters);
      const surfaceOccluders = staticCasters.map(buildStaticOccluderRecord);
      const boundingBox = new THREE.Box3(
        new THREE.Vector3(cx - 38, -5, cz - 38),
        new THREE.Vector3(cx + 38, 10, cz + 38)
      );
      return {
        key,
        bx,
        bz,
        kind: 'waterfront',
        name: 'Natural Rocky Coastline & Beach',
        group: blockGroup,
        surfaceGroup,
        boundingBox,
        colliders,
        skyObstacles,
        artifacts,
        lightAnchors,
        beachWaterMesh,
        shadowVolumeMesh,
        shadowVolumeBounds,
        surfaceOccluders,
      };
    }

    if (hasSouthSubwayEntry) {
      addGroundWithSubwayCutout(surfaceGroup, 7.6, 18.6, -24.6, -20.2);
    } else if (isDiagonalRedLineTerminusStub(bx, bz)) {
      addGroundWithSubwayCutout(surfaceGroup, -2.3, 2.3, -2.3, 2.3);
    } else {
      const street = new THREE.Mesh(streetPlaneGeo, mats.asphalt);
      street.receiveShadow = true;
      surfaceGroup.add(street);

      const sidewalkMesh = new THREE.Mesh(sidewalkGeo, mats.sidewalk);
      sidewalkMesh.position.y = 0.07;
      sidewalkMesh.receiveShadow = true;
      surfaceGroup.add(sidewalkMesh);
    }

    // Continuous Harbor Quay Esplanade (z_local = +29 .. +35) & Vertical Seawall Bulkhead down to seabed
    const quayDeck = new THREE.Mesh(
      applyBoxWorldUVs(new THREE.BoxGeometry(GRID_STEP, 0.14, 6.0), GRID_STEP, 0.14, 6.0, BLOCK_SIZE),
      mats.sidewalk
    );
    quayDeck.position.set(0, 0.07, 32.0);
    quayDeck.receiveShadow = true;
    surfaceGroup.add(quayDeck);

    const seawallFace = new THREE.Mesh(
      applyBoxWorldUVs(new THREE.BoxGeometry(GRID_STEP, 5.2, 1.25), GRID_STEP, 5.2, 1.25, 24),
      mats.sootConcrete
    );
    seawallFace.position.set(0, -2.55, 34.42);
    const coping = new THREE.Mesh(
      applyBoxWorldUVs(new THREE.BoxGeometry(GRID_STEP, 0.22, 0.68), GRID_STEP, 0.22, 0.68, 20),
      mats.limestone
    );
    coping.position.set(0, 0.16, 34.72);
    surfaceGroup.add(seawallFace, coping);

    const pierLayout: HarborPierLayout | null =
      bx !== 0 ? getHarborPierLayout(seed, bx) : null;

    // Seawall Balustrades (leave Pier 54 open at bx===0, and leave each harbor pier entrance open on bx!==0!)
    const openMinX = bx === 0 ? PIER_MIN_X : pierLayout!.pierMinX + 0.35;
    const openMaxX = bx === 0 ? PIER_MAX_X : pierLayout!.pierMaxX - 0.35;
    const balustradeSegments: Array<[number, number]> = [
      [-GRID_STEP / 2, openMinX],
      [openMaxX, GRID_STEP / 2],
    ];

    for (const [x0, x1] of balustradeSegments) {
      const span = x1 - x0;
      if (span <= 0.4) continue;
      const midX = (x0 + x1) * 0.5;
      const railWall = new THREE.Mesh(new THREE.BoxGeometry(span, 0.86, 0.24), mats.rustedIron);
      railWall.position.set(midX, 0.57, 34.62);
      const railCap = new THREE.Mesh(new THREE.BoxGeometry(span, 0.16, 0.36), mats.limestone);
      railCap.position.set(midX, 1.06, 34.62);
      surfaceGroup.add(railWall, railCap);
      pushStaticBoxCaster(staticCasters, cx, cz, 0, midX, 0.64, 34.62, span, 1.0, 0.3);

      // Periodic stone piers along balustrade
      for (let px = x0 + 2; px <= x1 - 1; px += 12) {
        const pier = new THREE.Mesh(new THREE.BoxGeometry(0.65, 1.26, 0.56), mats.limestone);
        pier.position.set(px, 0.77, 34.62);
        surfaceGroup.add(pier);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, px, 0.77, 34.62, 0.65, 1.26, 0.56);
      }

      colliders.push({
        minX: cx + x0 - 0.15,
        maxX: cx + x1 + 0.15,
        minZ: cz + 34.25,
        maxZ: cz + 35.15,
        minY: -0.5,
        maxY: 2.4,
      });
    }

    // Coastal Bollards & Maritime Quay Lamps along Promenade (skip pier gateway & streetcar track clearance!)
    for (const lx of [-28, -4, 26]) {
      if (lx > openMinX - 1.2 && lx < openMaxX + 1.2) continue;
      if (!isPointInStreetcarClearance(cx + lx, cz + 33.4, 0.55)) {
        const lamp = buildStreetlamp(mats);
        lamp.position.set(lx, 0.14, 33.4);
        surfaceGroup.add(lamp);
        pushStaticPrismCaster(staticCasters, lampPoleOccluder, cx, cz, 0, lx, 2.94, 33.4);
        const isNearTitanicShore = bx === 0 || (bx === -1 && lx === 26);
        pushLightAnchor(
          lightAnchors,
          cx,
          cz,
          0,
          lx,
          5.64,
          33.4,
          0xffc670,
          22,
          28,
          1.5,
          rng() * Math.PI * 2,
          false,
          undefined,
          isNearTitanicShore,
          isNearTitanicShore
        );
      }
      const bollX = lx + 2.2;
      if (
        (bollX <= openMinX - 0.8 || bollX >= openMaxX + 0.8) &&
        !isPointInStreetcarClearance(cx + bollX, cz + 33.9, 0.55)
      ) {
        const bollard = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.26, 0.65, 8), mats.rustedIron);
        bollard.position.set(bollX, 0.46, 33.9);
        surfaceGroup.add(bollard);
        pushStaticPrismCaster(staticCasters, quayBollardOccluder, cx, cz, 0, bollX, 0.46, 33.9);
      }
    }

    const extGroup = new THREE.Group();
    const extTmpGeos: THREE.BufferGeometry[] = [];
    const terminalNames = [
      'Cunard Line · Pier 56',
      'French Line · Pier 52',
      'Red Star Line · Pier 50',
      'Atlantic Transport · Pier 58',
      'Holland-America · Pier 60',
      'White Star · Pier 48',
    ];
    const pierLabel =
      bx === 0
        ? 'Pier 54 · White Star Terminal'
        : bx === SPRUCE_GOOSE_PIER_BX
          ? 'Pier 58 · Hughes Flying Boat Terminal'
          : terminalNames[Math.abs(bx) % terminalNames.length];

    if (bx === 0) {
      // Landmark Pier 54 Grand Headhouse (x: -27..+4, z: -8..+16 -> preserves North plaza + East Pier Approach + South Quay!)
      const hx = -11.5;
      const hz = 4.0;
      const hw = 31.0;
      const hd = 24.0;

      const lowerBody = new THREE.Mesh(
        applyBoxWorldUVs(new THREE.BoxGeometry(hw, 7.2, hd), hw, 7.2, hd, 20),
        mats.limestone
      );
      lowerBody.position.set(hx, 3.74, hz);
      const upperBody = new THREE.Mesh(
        applyBoxWorldUVs(new THREE.BoxGeometry(hw - 0.8, 6.4, hd - 0.8), hw - 0.8, 6.4, hd - 0.8, 20),
        mats.darkBrick
      );
      upperBody.position.set(hx, 10.54, hz);
      extGroup.add(lowerBody, upperBody);

      appendBuildingExteriorDetails(extGroup, extTmpGeos, {
        x: hx,
        z: hz,
        yBase: 7.34,
        h: 6.4,
        w: hw - 0.8,
        d: hd - 0.8,
        wallMat: mats.darkBrick,
        mats,
        includeCorners: true,
        includeBasePlinth: true,
        includeQuoins: true,
        includeCornice: true,
        solidCornice: true,
        includeRoof: true,
      });

      // Vaulted Copper-Patina Beaux-Arts Barrel Roof over Terminal Concourse
      const barrelGeo = new THREE.CylinderGeometry(9.6, 9.6, 28.0, 16, 1, false, 0, Math.PI);
      const barrelVault = new THREE.Mesh(barrelGeo, mats.verdigrisCopper);
      barrelVault.rotation.z = Math.PI * 0.5;
      barrelVault.scale.set(0.42, 1, 1);
      barrelVault.position.set(hx, 14.1, hz);
      surfaceGroup.add(barrelVault);

      // Twin Corner Clock Cupolas rising to 23.5m
      for (const tx of [-24.5, 1.5]) {
        const tower = new THREE.Mesh(
          applyBoxWorldUVs(new THREE.BoxGeometry(4.6, 6.4, 4.6), 4.6, 6.4, 4.6, 14),
          mats.limestone
        );
        tower.position.set(tx, 17.0, 13.4);
        const cupola = new THREE.Mesh(new THREE.ConeGeometry(2.7, 3.4, 8), mats.verdigrisCopper);
        cupola.position.set(tx, 21.8, 13.4);
        const clockFace = new THREE.Mesh(new THREE.CircleGeometry(1.1, 14), mats.windowWarmLit);
        clockFace.position.set(tx, 18.2, 15.74);
        surfaceGroup.add(tower, cupola, clockFace);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, tx, 18.2, 13.4, 4.6, 8.8, 4.6);
      }

      // Arched Embarkation Portals facing East (Pier 54 Approach) & South (Titanic Bow Quay)
      for (const az of [-2.5, 4.0, 10.5]) {
        const portal = new THREE.Mesh(new THREE.BoxGeometry(0.32, 4.6, 4.0), mats.windowWarmLit);
        portal.position.set(hx + hw * 0.5 + 0.04, 2.45, az);
        surfaceGroup.add(portal);
      }
      for (const ax of [-21, -11.5, -2]) {
        const portal = new THREE.Mesh(new THREE.BoxGeometry(4.4, 4.6, 0.32), mats.windowWarmLit);
        portal.position.set(ax, 2.45, hz + hd * 0.5 + 0.04);
        surfaceGroup.add(portal);
      }

      const marqueeMat = mats.createMarqueeMaterial('PIER 54 · WHITE STAR');
      const eastMarquee = new THREE.Mesh(new THREE.BoxGeometry(0.45, 1.45, 12.5), marqueeMat);
      eastMarquee.position.set(hx + hw * 0.5 + 0.35, 6.45, hz);
      const southMarquee = new THREE.Mesh(new THREE.BoxGeometry(13.5, 1.45, 0.45), marqueeMat);
      southMarquee.position.set(hx, 6.45, hz + hd * 0.5 + 0.35);
      surfaceGroup.add(eastMarquee, southMarquee);

      addWindowsGrid(windowBatch, hw - 0.8, 6.4, hd - 0.8, 7.34, rng, false, hx, hz);
      colliders.push(
        localBoxToWorldAABB(cx, cz, 0, hx, hz, hw * 0.5 + 0.2, hd * 0.5 + 0.2, 24)
      );
      skyObstacles.push(
        localBoxToWorldAABB(cx, cz, 0, hx, hz, hw * 0.5 + 1.0, hd * 0.5 + 1.0, 25.0)
      );
      pushStaticBoxCaster(staticCasters, cx, cz, 0, hx, 7.1, hz, hw, 13.8, hd);

      // Luggage steamer trunks & Pier 54 entrance lamps
      const trunkSpot = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.9, 1.1), mats.mahoganyWood);
      trunkSpot.position.set(6.5, 0.59, 12.5);
      surfaceGroup.add(trunkSpot);
      colliders.push(localBoxToWorldAABB(cx, cz, 0, 6.5, 12.5, 0.85, 0.6, 1.5));
      pushStaticBoxCaster(staticCasters, cx, cz, 0, 6.5, 0.59, 12.5, 1.6, 0.9, 1.1);

      const approachLamp = buildStreetlamp(mats);
      approachLamp.position.set(3.2, 0.14, 19.5);
      surfaceGroup.add(approachLamp);
      pushStaticPrismCaster(staticCasters, lampPoleOccluder, cx, cz, 0, 3.2, 2.94, 19.5);
      pushLightAnchor(
        lightAnchors,
        cx,
        cz,
        0,
        3.2,
        5.64,
        19.5,
        0xffc670,
        22,
        26,
        1.5,
        0.9,
        false,
        undefined,
        true,
        true
      );
    } else {
      const hasMonorailTunnel = isYellowMonorailBlock(bx, bz);
      // Neighboring Transatlantic Shipping Headhouses & Customs Sheds
      const shedSpecs = [
        { x: -15.0, z: 6.5, w: 23.0, d: 24.0, h: 12.0 + Math.floor(rng() * 5) },
        { x: 14.0, z: 7.5, w: 21.0, d: 22.0, h: 10.0 + Math.floor(rng() * 4) },
      ];
      shedSpecs.forEach((b, idx) => {
        const wallMat = idx === 0 ? mats.darkBrick : mats.terracotta;
        const carvesMonorail =
          hasMonorailTunnel && doesBoxIntersectMonorailTunnel(b.x, b.z, b.w, b.d, 0.14, b.h);
        if (carvesMonorail) {
          b.h = Math.max(b.h, Math.ceil(MONO_TUNNEL_MAX_Y + 3.0));
        }

        if (carvesMonorail) {
          appendBoxWithMonorailTunnel(
            extGroup,
            extTmpGeos,
            b.x,
            b.z,
            b.w,
            b.d,
            0.14,
            b.h,
            wallMat,
            20
          );
          const midV = (b.x + b.z) * Math.SQRT1_2;
          const halfSpanV = (b.w + b.d) * 0.5 * Math.SQRT1_2;
          if (midV - halfSpanV <= -4.4 && midV + halfSpanV >= 4.4) {
            const span = computeTunnelSpanInBox(b.x, b.z, b.w, b.d);
            if (span) {
              appendBuildingTunnelLining(
                extGroup,
                extTmpGeos,
                span.uMin,
                span.uMax,
                mats,
                lightAnchors,
                cx,
                cz,
                { enclosedWalls: false, addPortals: true }
              );
            }
          }
        } else {
          const bodyGeo = applyBoxWorldUVs(new THREE.BoxGeometry(b.w, b.h, b.d), b.w, b.h, b.d, 20);
          extTmpGeos.push(bodyGeo);
          const body = new THREE.Mesh(bodyGeo, wallMat);
          body.position.set(b.x, b.h * 0.5 + 0.14, b.z);
          extGroup.add(body);
        }

        appendBuildingExteriorDetails(extGroup, extTmpGeos, {
          x: b.x,
          z: b.z,
          yBase: 0.14,
          h: b.h,
          w: b.w,
          d: b.d,
          wallMat,
          mats,
          includeCorners: true,
          includeBasePlinth: true,
          includeQuoins: true,
          includeCornice: true,
          solidCornice: true,
          includeRoof: true,
          skipYRange: carvesMonorail
            ? {
                minY: MONO_TUNNEL_MIN_Y - 0.15,
                maxY: MONO_TUNNEL_MAX_Y + 0.15,
                testXZ: (lx, lz) =>
                  isPointInMonorailTunnel(lx, MONO_TUNNEL_MIN_Y + 2, lz, 0.7, 0.5),
              }
            : undefined,
        });

        const gable = new THREE.Mesh(
          new THREE.BoxGeometry(b.w * 0.55, 2.2, b.d * 0.88),
          mats.verdigrisCopper
        );
        gable.position.set(b.x, b.h + 1.4, b.z);
        surfaceGroup.add(gable);

        if (idx === 0) {
          const mMat = mats.createMarqueeMaterial(pierLabel.toUpperCase());
          const mSign = new THREE.Mesh(new THREE.BoxGeometry(11.0, 1.25, 0.35), mMat);
          mSign.position.set(b.x, 5.8, b.z + b.d * 0.5 + 0.25);
          surfaceGroup.add(mSign);
        }

        // Warm lit ground cargo doors
        const cargoDoor = new THREE.Mesh(new THREE.BoxGeometry(4.2, 4.2, 0.28), mats.windowWarmLit);
        cargoDoor.position.set(b.x, 2.24, b.z + b.d * 0.5 + 0.04);
        surfaceGroup.add(cargoDoor);

        addWindowsGrid(
          windowBatch,
          b.w,
          b.h,
          b.d,
          0.14,
          rng,
          false,
          b.x,
          b.z,
          carvesMonorail
            ? (lx, ly, lz) => isPointInMonorailTunnel(lx, ly, lz, 0.65, 0.45)
            : undefined
        );

        if (carvesMonorail) {
          colliders.push(
            localBoxToWorldAABB(
              cx,
              cz,
              0,
              b.x,
              b.z,
              b.w * 0.5 + 0.15,
              b.d * 0.5 + 0.15,
              MONO_TUNNEL_MIN_Y,
              -1
            ),
            localBoxToWorldAABB(
              cx,
              cz,
              0,
              b.x,
              b.z,
              b.w * 0.5 + 0.15,
              b.d * 0.5 + 0.15,
              b.h + 2,
              MONO_TUNNEL_MAX_Y
            )
          );
          const lowH = MONO_TUNNEL_MIN_Y - 0.14;
          pushStaticBoxCaster(
            staticCasters,
            cx,
            cz,
            0,
            b.x,
            0.14 + lowH * 0.5,
            b.z,
            b.w,
            lowH,
            b.d
          );
          const highH = b.h + 0.14 - MONO_TUNNEL_MAX_Y;
          if (highH > 0.05) {
            pushStaticBoxCaster(
              staticCasters,
              cx,
              cz,
              0,
              b.x,
              MONO_TUNNEL_MAX_Y + highH * 0.5,
              b.z,
              b.w,
              highH,
              b.d
            );
          }
        } else {
          colliders.push(
            localBoxToWorldAABB(cx, cz, 0, b.x, b.z, b.w * 0.5 + 0.15, b.d * 0.5 + 0.15, b.h + 2)
          );
          pushStaticBoxCaster(staticCasters, cx, cz, 0, b.x, b.h * 0.5 + 0.14, b.z, b.w, b.h, b.d);
        }
        skyObstacles.push(
          localBoxToWorldAABB(cx, cz, 0, b.x, b.z, b.w * 0.5 + 0.5, b.d * 0.5 + 0.5, b.h + 3)
        );
      });
    }

    let harborWalkable: HarborWalkableZone | undefined;
    let cargoShipGroup: THREE.Group | undefined;
    let cargoShipShadowMesh: THREE.Mesh | undefined;
    let cargoShipShadowBounds: THREE.Box3 | undefined;
    let cargoShipOccluders: ReturnType<typeof buildStaticOccluderRecord>[] | undefined;
    if (pierLayout) {
      const cargoExtGroup = pierLayout.hasCargoShip ? new THREE.Group() : undefined;
      const cargoTmpGeos: THREE.BufferGeometry[] | undefined = pierLayout.hasCargoShip
        ? []
        : undefined;
      const cargoCasters: StaticShadowCaster[] | undefined = pierLayout.hasCargoShip
        ? []
        : undefined;
      harborWalkable = harborPiers.buildHarborPierAndVessels({
        bx,
        cx,
        cz,
        layout: pierLayout,
        rng,
        extGroup,
        extTmpGeos,
        cargoExtGroup,
        cargoTmpGeos,
        colliders,
        skyObstacles,
        lightAnchors,
        staticCasters,
        cargoStaticCasters: cargoCasters,
      });

      if (cargoExtGroup && cargoTmpGeos && cargoCasters) {
        cargoShipGroup = new THREE.Group();
        const bakedShipParts = bakeGroupToParts(cargoExtGroup, (g) => g);
        for (let i = 0; i < cargoTmpGeos.length; i++) {
          cargoTmpGeos[i].dispose();
        }
        for (let i = 0; i < bakedShipParts.length; i++) {
          const part = bakedShipParts[i];
          const m = new THREE.Mesh(part.geo, part.mat);
          m.castShadow = !isSoftwareGl;
          m.receiveShadow = true;
          cargoShipGroup.add(m);
        }
        surfaceGroup.add(cargoShipGroup);

        const shipShadow = finalizeBlockShadowMesh(cargoCasters);
        cargoShipShadowMesh = shipShadow.mesh;
        cargoShipShadowBounds = shipShadow.bounds;
        cargoShipOccluders = cargoCasters.map(buildStaticOccluderRecord);
      }
    }

    // =========================================================================
    // HARBOR BUILDING BACK YARDS (North side behind each terminal / customs shed)
    // Variety: shabby wood-fenced empty yard, 1920s freight truck w/ headlights,
    // haphazard stacks of shipping crates, and empty dirt yard.
    // =========================================================================
    // 28mm proud above sidewalk (0.140) so large dirt slabs never z-fight at distance
    const YARD_TOP_Y = 0.168;
    const parkedTruckInfos: ParkedTruckHeadlightInfo[] = [];

    const addExtBox = (
      w: number,
      h: number,
      d: number,
      x: number,
      y: number,
      z: number,
      mat: THREE.Material,
      uvRef = 0,
      rotX = 0,
      rotY = 0,
      rotZ = 0
    ) => {
      const geo =
        uvRef > 0
          ? applyBoxWorldUVs(new THREE.BoxGeometry(w, h, d), w, h, d, uvRef)
          : new THREE.BoxGeometry(w, h, d);
      extTmpGeos.push(geo);
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      if (rotX !== 0 || rotY !== 0 || rotZ !== 0) {
        m.rotation.set(rotX, rotY, rotZ);
      }
      extGroup.add(m);
    };

    const addExtCylinder = (
      rt: number,
      rb: number,
      h: number,
      segs: number,
      x: number,
      y: number,
      z: number,
      mat: THREE.Material,
      rotX = 0,
      rotZ = 0
    ) => {
      const geo = new THREE.CylinderGeometry(rt, rb, h, segs);
      extTmpGeos.push(geo);
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      if (rotX !== 0 || rotZ !== 0) {
        m.rotation.set(rotX, 0, rotZ);
      }
      extGroup.add(m);
    };

    let fallenPlankCounter = 0;

    const buildShabbyWoodFenceRun = (
      x0: number,
      z0: number,
      x1: number,
      z1: number,
      withGateGap: boolean
    ) => {
      const dx = x1 - x0;
      const dz = z1 - z0;
      const totalLen = Math.hypot(dx, dz);
      if (totalLen < 0.8) return;
      const alongX = Math.abs(dx) >= Math.abs(dz);
      const ux = dx / totalLen;
      const uz = dz / totalLen;
      const nx = -uz;
      const nz = ux;

      // Optional open gate gap near center of street-facing fence so player can walk inside
      const gateCenter = totalLen * (0.44 + rng() * 0.14);
      const gateHalfW = withGateGap && totalLen > 7.5 ? 1.65 : 0;
      const gStart = gateCenter - gateHalfW;
      const gEnd = gateCenter + gateHalfW;

      const subSpans: Array<[number, number]> =
        gateHalfW > 0
          ? [
              [0, gStart],
              [gEnd, totalLen],
            ]
          : [[0, totalLen]];

      for (const [s0, s1] of subSpans) {
        const spanLen = s1 - s0;
        if (spanLen < 0.35) continue;
        const midS = (s0 + s1) * 0.5;
        const mx = x0 + ux * midS;
        const mz = z0 + uz * midS;

        // Horizontal weathered stringer rails (middle layer at +0.035n -> clear of boards & posts)
        for (const railY of [0.64, 1.48]) {
          const rJitter = (rng() - 0.5) * 0.05;
          const rTilt = (rng() - 0.5) * 0.015;
          if (alongX) {
            addExtBox(
              spanLen,
              0.1,
              0.055,
              mx,
              YARD_TOP_Y + railY + rJitter,
              mz + nz * 0.035,
              mats.weatheredWood,
              4,
              0,
              0,
              rTilt
            );
          } else {
            addExtBox(
              0.055,
              0.1,
              spanLen,
              mx + nx * 0.035,
              YARD_TOP_Y + railY + rJitter,
              mz,
              mats.weatheredWood,
              4,
              rTilt,
              0,
              0
            );
          }
        }

        // Crooked fence posts every ~2.35m (inner layer at +0.105n -> clear of rails & boards)
        const postCount = Math.max(2, Math.round(spanLen / 2.35) + 1);
        for (let p = 0; p < postCount; p++) {
          const ps = s0 + (p / (postCount - 1)) * spanLen;
          const px = x0 + ux * ps;
          const pz = z0 + uz * ps;
          const postH = 1.88 + rng() * 0.32;
          addExtBox(
            0.13,
            postH,
            0.13,
            px + nx * 0.105,
            YARD_TOP_Y + postH * 0.5 - 0.02,
            pz + nz * 0.105,
            mats.weatheredWood,
            3,
            (rng() - 0.5) * 0.06,
            (rng() - 0.5) * 0.07,
            (rng() - 0.5) * 0.06
          );
        }

        // Individual rough, uneven shabby wooden fence boards (outer layer at -0.028n -> zero overlap)
        let cur = s0 + 0.14;
        while (cur < s1 - 0.08) {
          const boardW = 0.21 + rng() * 0.07;
          const gapRoll = rng();
          if (gapRoll < 0.11 && cur > s0 + 0.5 && cur < s1 - 0.5) {
            // Missing plank gap — occasionally drop a fallen plank in the dirt inside the yard
            if (rng() < 0.35) {
              const fx = x0 + ux * cur + nx * (0.65 + rng() * 0.85);
              const fz = z0 + uz * cur + nz * (0.65 + rng() * 0.85);
              const plankLift = (fallenPlankCounter++ % 3) * 0.006;
              addExtBox(
                0.24,
                0.04,
                1.55,
                fx,
                YARD_TOP_Y + 0.024 + plankLift,
                fz,
                mats.weatheredWood,
                3,
                0,
                rng() * Math.PI,
                0
              );
            }
            cur += boardW + 0.04;
            continue;
          }
          const isSnapped = gapRoll < 0.22;
          const boardH = isSnapped ? 0.78 + rng() * 0.52 : 1.62 + rng() * 0.54;
          const bxPos = x0 + ux * cur - nx * (0.028 + (rng() - 0.5) * 0.008);
          const bzPos = z0 + uz * cur - nz * (0.028 + (rng() - 0.5) * 0.008);
          const leanSide = (rng() - 0.5) * (isSnapped ? 0.14 : 0.065);
          const leanOut = (rng() - 0.5) * 0.05;
          if (alongX) {
            addExtBox(
              boardW,
              boardH,
              0.042,
              bxPos,
              YARD_TOP_Y + boardH * 0.5 - 0.01,
              bzPos,
              mats.weatheredWood,
              3,
              leanOut,
              (rng() - 0.5) * 0.04,
              leanSide
            );
          } else {
            addExtBox(
              0.042,
              boardH,
              boardW,
              bxPos,
              YARD_TOP_Y + boardH * 0.5 - 0.01,
              bzPos,
              mats.weatheredWood,
              3,
              leanSide,
              (rng() - 0.5) * 0.04,
              leanOut
            );
          }
          cur += boardW + 0.02 + rng() * 0.026;
        }

        // Solid collider & shadow caster for this fence span
        if (alongX) {
          colliders.push(
            localBoxToWorldAABB(cx, cz, 0, mx, mz, spanLen * 0.5 + 0.06, 0.22, YARD_TOP_Y + 2.1)
          );
          pushStaticBoxCaster(
            staticCasters,
            cx,
            cz,
            0,
            mx,
            YARD_TOP_Y + 0.92,
            mz,
            spanLen,
            1.84,
            0.14
          );
        } else {
          colliders.push(
            localBoxToWorldAABB(cx, cz, 0, mx, mz, 0.22, spanLen * 0.5 + 0.06, YARD_TOP_Y + 2.1)
          );
          pushStaticBoxCaster(
            staticCasters,
            cx,
            cz,
            0,
            mx,
            YARD_TOP_Y + 0.92,
            mz,
            0.14,
            1.84,
            spanLen
          );
        }
      }

      // Sagging half-ajar wooden gate leaf swinging inward into the yard (+ shadow caster)
      if (gateHalfW > 0 && alongX) {
        const hingeX = x0 + ux * gStart;
        const hingeZ = z0 + uz * gStart;
        const leafLen = 1.68;
        const leafYaw = -0.62;
        const leafMidX = hingeX + Math.cos(leafYaw) * (leafLen * 0.5);
        const leafMidZ = hingeZ - Math.sin(leafYaw) * (leafLen * 0.5);
        addExtBox(
          leafLen,
          1.56,
          0.07,
          leafMidX,
          YARD_TOP_Y + 0.82,
          leafMidZ,
          mats.weatheredWood,
          3,
          0.04,
          leafYaw,
          -0.055
        );
        // Diagonal gate cross-brace (proud by 1cm on both sides -> zero z-fighting)
        addExtBox(
          1.78,
          0.11,
          0.09,
          leafMidX,
          YARD_TOP_Y + 0.82,
          leafMidZ,
          mats.mahoganyWood,
          3,
          0.04,
          leafYaw,
          0.52
        );
        pushStaticBoxCaster(
          staticCasters,
          cx,
          cz,
          0,
          leafMidX,
          YARD_TOP_Y + 0.82,
          leafMidZ,
          leafLen,
          1.56,
          0.1,
          0.04,
          leafYaw,
          -0.055
        );
      }
    };

    const buildHarborBackYard = (spec: BackYardSpec) => {
      const { minX, maxX, minZ, maxZ, buildingBackZ, kind, variantIdx, activeBay } = spec;
      const yw = maxX - minX;
      const yd = maxZ - minZ;
      const ycx = (minX + maxX) * 0.5;
      const ycz = (minZ + maxZ) * 0.5;
      const overlapsBay = (lx: number, lz: number, padX = 0, padZ = 0): boolean => {
        if (!activeBay) return false;
        return (
          lx + padX > activeBay.localClearMinX &&
          lx - padX < activeBay.localClearMaxX &&
          lz + padZ > activeBay.localClearMinZ &&
          lz - padZ < activeBay.localClearMaxZ
        );
      };

      // Rear freight bay door on north back wall (step, frame, shutter & canopy strictly stacked -> zero coplanar overlap)
      addExtBox(4.2, 0.22, 0.74, ycx, 0.27, buildingBackZ - 0.39, mats.sootConcrete, 4);
      addExtBox(3.8, 3.64, 0.28, ycx, 2.2, buildingBackZ - 0.16, mats.weatheredWood, 4);
      addExtBox(3.2, 3.36, 0.08, ycx, 2.06, buildingBackZ - 0.32, mats.rustedIron, 4);
      addExtBox(4.4, 0.14, 1.05, ycx, 4.1, buildingBackZ - 0.56, mats.rustedIron, 4, 0.14, 0, 0);
      pushStaticBoxCaster(staticCasters, cx, cz, 0, ycx, 2.15, buildingBackZ - 0.2, 3.8, 3.7, 0.34);
      pushStaticBoxCaster(staticCasters, cx, cz, 0, ycx, 4.1, buildingBackZ - 0.56, 4.4, 0.16, 1.05, 0.14, 0, 0);

      // Single unbroken packed dirt yard slab (36mm thick, bottom buried at 0.132 inside sidewalk, top cleanly at 0.168)
      const padW = yw - 0.24;
      const padD = yd - 0.24;
      addExtBox(padW, 0.036, padD, ycx, YARD_TOP_Y - 0.018, ycz, mats.yardDirt, 10);
      if (activeBay) {
        // Curb-cut driveway apron bridging north street curb to dirt yard edge (top 0.156 -> zero coplanars)
        addExtBox(
          activeBay.localApronW,
          0.026,
          activeBay.localApronD,
          activeBay.localApronX,
          0.143,
          activeBay.localApronZ,
          mats.sootConcrete,
          8
        );
      }

      if (kind === 'shabby_fence') {
        // 1. EMPTY YARD WITH SHABBY WOOD FENCE (West & East stop cleanly before North corner posts)
        buildShabbyWoodFenceRun(minX + 0.12, maxZ, minX + 0.12, minZ + 0.32, false);
        buildShabbyWoodFenceRun(minX + 0.12, minZ + 0.12, maxX - 0.12, minZ + 0.12, true);
        buildShabbyWoodFenceRun(maxX - 0.12, minZ + 0.32, maxX - 0.12, maxZ, false);

        // Sparse desolate touches inside the empty fenced yard (loose stones)
        for (let s = 0; s < 3; s++) {
          const sx = minX + 2.0 + rng() * Math.max(1.0, yw - 4.0);
          const sz = minZ + 2.0 + rng() * Math.max(1.0, yd - 4.0);
          const rw = 0.28 + rng() * 0.32;
          const rh = 0.12 + rng() * 0.14;
          addExtBox(rw, rh, rw * 0.85, sx, YARD_TOP_Y + rh * 0.5, sz, mats.rubbleStone, 2, 0, rng() * Math.PI, 0);
        }
      } else if (kind === 'truck') {
        // 2. 1920s HARBOR FREIGHT TRUCKS (varied angles, positions, colors & dead trucks up on blocks)
        const DEAD_WHEEL_MASKS: Array<[boolean, boolean, boolean, boolean]> = [
          [false, false, false, false], // all 4 stripped, propped up on blocks
          [false, false, false, true], // 3 wheels missing
          [true, true, false, false], // rear axle up on blocks
          [false, false, true, true], // front axle up on blocks
          [false, true, true, false], // diagonal 2 missing
        ];

        const placedTruckCoords: Array<[number, number]> = [];

        const placeYardTruck = (
          desiredX: number,
          desiredZ: number,
          rotY: number,
          colorIdx: number,
          isDead: boolean,
          wheelMask: [boolean, boolean, boolean, boolean],
          withCargo: boolean,
          idSuffix: string,
          isVan = false
        ) => {
          // Clamp rotated truck footprint strictly inside yard bounds regardless of orientation
          const absCos = Math.abs(Math.cos(rotY));
          const absSin = Math.abs(Math.sin(rotY));
          const halfSpanX = absSin * 3.35 + absCos * 1.56;
          const halfSpanZ = absCos * 3.35 + absSin * 1.56;
          let tx = THREE.MathUtils.clamp(
            desiredX,
            minX + halfSpanX + 0.35,
            maxX - halfSpanX - 0.35
          );
          const tz = THREE.MathUtils.clamp(
            desiredZ,
            minZ + halfSpanZ + 0.35,
            maxZ - halfSpanZ - 0.35
          );
          if (activeBay && overlapsBay(tx, tz, halfSpanX + 0.55, halfSpanZ + 0.45)) {
            const bayMidX = (activeBay.localClearMinX + activeBay.localClearMaxX) * 0.5;
            tx =
              bayMidX < ycx
                ? Math.max(activeBay.localClearMaxX + halfSpanX + 0.7, maxX - halfSpanX - 0.55)
                : Math.min(activeBay.localClearMinX - halfSpanX - 0.7, minX + halfSpanX + 0.55);
            tx = THREE.MathUtils.clamp(tx, minX + halfSpanX + 0.35, maxX - halfSpanX - 0.35);
          }

          const vehicleOpts = {
            variantIdx: colorIdx,
            withCargo,
            isDead,
            wheelMask,
          };
          const truck = isVan
            ? build1930sCargoVan(mats, vehicleOpts)
            : build1920sTruck(mats, vehicleOpts);
          truck.position.set(tx, YARD_TOP_Y, tz);
          truck.rotation.y = rotY;
          surfaceGroup.add(truck);
          placedTruckCoords.push([tx, tz]);

          const casterStart = staticCasters.length;
          if (isVan) {
            push1930sCargoVanCasters(staticCasters, cx, cz, 0, tx, tz, rotY, YARD_TOP_Y);
          } else {
            push1920sTruckCasters(staticCasters, cx, cz, 0, tx, tz, rotY, YARD_TOP_Y);
          }
          const casterEnd = staticCasters.length;

          const fwdX = Math.sin(rotY);
          const fwdZ = Math.cos(rotY);

          if (!isDead) {
            parkedTruckInfos.push({
              idSuffix,
              x: tx,
              z: tz,
              baseY: YARD_TOP_Y,
              rotY,
              headY: isVan ? VAN_HEADLIGHT_Y : 1.3,
              headZ: isVan ? VAN_HEADLIGHT_Z : 3.06,
              casterStart,
              casterEnd,
            });

            // Warm localized bounce glow ahead of the brass headlamps
            pushLightAnchor(
              lightAnchors,
              cx,
              cz,
              0,
              tx + fwdX * 4.8,
              1.5,
              tz + fwdZ * 4.8,
              0xffe1a6,
              11,
              14,
              1.7,
              rng() * Math.PI * 2,
              false
            );

            // Twin non-overlapping dirt wheel-track ruts starting cleanly 0.5m ahead of front bumper (18mm proud)
            const rutDist = 5.3;
            const rutLen = 3.1;
            const rutHalfX = absSin * (rutLen * 0.5) + absCos * 1.3;
            const rutHalfZ = absCos * (rutLen * 0.5) + absSin * 1.3;
            const rcx = tx + fwdX * rutDist;
            const rcz = tz + fwdZ * rutDist;
            if (
              rcx - rutHalfX > minX + 0.35 &&
              rcx + rutHalfX < maxX - 0.35 &&
              rcz - rutHalfZ > minZ + 0.35 &&
              rcz + rutHalfZ < maxZ - 0.35
            ) {
              for (const trackSide of [-1.05, 1.05]) {
                const rx = rcx + Math.cos(rotY) * trackSide;
                const rz = rcz - Math.sin(rotY) * trackSide;
                addExtBox(
                  0.46,
                  0.02,
                  rutLen,
                  rx,
                  YARD_TOP_Y + 0.008,
                  rz,
                  mats.sootConcrete,
                  6,
                  0,
                  rotY,
                  0
                );
              }
            }
          } else {
            // Spare loose cinder block & cribbing timber lying in the dirt near the abandoned truck (+ shadow caster)
            const sideX = tx + Math.cos(rotY) * 2.0 + fwdX * 0.65;
            const sideZ = tz - Math.sin(rotY) * 2.0 + fwdZ * 0.65;
            if (
              sideX > minX + 0.8 &&
              sideX < maxX - 0.8 &&
              sideZ > minZ + 0.8 &&
              sideZ < maxZ - 0.8
            ) {
              addExtBox(0.38, 0.2, 0.24, sideX, YARD_TOP_Y + 0.1, sideZ, mats.sootConcrete, 2, 0, rotY + 0.55, 0);
              pushStaticBoxCaster(staticCasters, cx, cz, 0, sideX, YARD_TOP_Y + 0.1, sideZ, 0.38, 0.2, 0.24, 0, rotY + 0.55, 0);
              addExtBox(0.68, 0.08, 0.2, sideX + 0.52, YARD_TOP_Y + 0.04, sideZ - 0.34, mats.weatheredWood, 3, 0, rotY - 0.4, 0);
            }
          }

          // 3 tight AABBs along the truck's angled centerline so player collides accurately around it
          for (const offset of [-2.05, 0.0, 2.05]) {
            colliders.push(
              localBoxToWorldAABB(
                cx,
                cz,
                0,
                tx + fwdX * offset,
                tz + fwdZ * offset,
                1.32,
                1.32,
                YARD_TOP_Y + 2.88
              )
            );
          }
        };

        if (bx === 0) {
          // Pier 54 wide yard showcases BOTH a live streamliner cargo van w/ headlights AND a dead barn-red truck up on blocks
          placeYardTruck(
            ycx + 6.8,
            ycz - 0.8,
            Math.PI + 0.54,
            0, // Harbor Slate Teal
            false,
            [true, true, true, true],
            true,
            'p54_live',
            true
          );
          placeYardTruck(
            minX + 5.8,
            maxZ - 4.4,
            Math.PI * 0.5 + 0.34,
            1, // Barn Red / Freight Crimson
            true,
            [false, false, false, true],
            false,
            'p54_dead',
            false
          );
        } else {
          const th = hashCoords(seed, bx, bz, 919 + variantIdx * 37);
          const colorIdx = th % 8;
          const poseIdx = (th >>> 3) % 5;

          // Guarantee dead-on-blocks showcase near central harbor (bx === -2) + ~38% dead trucks elsewhere
          const isDead =
            bx === -2
              ? true
              : bx === 2
              ? false
              : ((th >>> 6) % 100) < 38;
          const wheelMask: [boolean, boolean, boolean, boolean] = isDead
            ? DEAD_WHEEL_MASKS[(th >>> 9) % DEAD_WHEEL_MASKS.length]
            : [true, true, true, true];

          let desiredX = ycx;
          let desiredZ = ycz;
          let truckRotY = Math.PI;
          const signFlip = ((th >>> 12) & 1) === 0 ? 1 : -1;

          if (poseIdx === 0) {
            // Backed toward the rear loading bay, angled out NW or NE toward the street
            desiredX = ycx + signFlip * (1.2 + rng() * Math.min(3.5, yw * 0.2));
            desiredZ = maxZ - 4.3 - rng() * 1.4;
            truckRotY = Math.PI + signFlip * (0.28 + rng() * 0.52);
          } else if (poseIdx === 1) {
            // Pulled in nose-first from the street, headlights illuminating the harbor building's brick back wall
            desiredX = ycx + signFlip * (1.4 + rng() * Math.min(3.8, yw * 0.22));
            desiredZ = minZ + 4.4 + rng() * 1.8;
            truckRotY = -signFlip * (0.22 + rng() * 0.56);
          } else if (poseIdx === 2) {
            // Parked crossways on the west side facing East-Northeast / East-Southeast
            desiredX = minX + 5.2 + rng() * 2.2;
            desiredZ = ycz + (rng() - 0.5) * Math.min(5.2, yd * 0.34);
            truckRotY = Math.PI * 0.5 + (rng() - 0.5) * 0.78;
          } else if (poseIdx === 3) {
            // Parked crossways on the east side facing West-Northwest / West-Southwest
            desiredX = maxX - 5.2 - rng() * 2.2;
            desiredZ = ycz + (rng() - 0.5) * Math.min(5.2, yd * 0.34);
            truckRotY = -Math.PI * 0.5 + (rng() - 0.5) * 0.78;
          } else {
            // Tucked diagonally into a far corner of the yard
            desiredX = signFlip > 0 ? maxX - 4.8 - rng() * 1.6 : minX + 4.8 + rng() * 1.6;
            desiredZ = ((th >>> 13) & 1) === 0 ? maxZ - 4.2 - rng() * 1.2 : minZ + 4.4 + rng() * 1.2;
            truckRotY = rng() * Math.PI * 2;
          }

          placeYardTruck(
            desiredX,
            desiredZ,
            truckRotY,
            colorIdx,
            isDead,
            wheelMask,
            !isDead && rng() > 0.22,
            `trk_${variantIdx}`,
            ((th >>> 14) % 3) === 0
          );
        }

        // Weathered timber wheel-stop bollards along yard edges (each with cylindrical shadow caster & collider!)
        for (const sideX of [minX + 0.55, maxX - 0.55]) {
          for (const bzPos of [minZ + 1.2, ycz]) {
            addExtCylinder(0.14, 0.16, 0.95, 8, sideX, YARD_TOP_Y + 0.475, bzPos, mats.weatheredWood);
            pushStaticPrismCaster(staticCasters, yardBollardOccluder, cx, cz, 0, sideX, YARD_TOP_Y + 0.475, bzPos);
            colliders.push(
              localBoxToWorldAABB(cx, cz, 0, sideX, bzPos, 0.2, 0.2, YARD_TOP_Y + 1.1)
            );
          }
        }
        const drumX = minX + 2.2;
        const drumZ = maxZ - 1.4;
        const clearOfTrucks =
          !overlapsBay(drumX + 0.8, drumZ, 1.6, 1.0) &&
          placedTruckCoords.every(
            ([tx, tz]) => Math.hypot(drumX - tx, drumZ - tz) > 4.2
          );
        if (clearOfTrucks) {
          addExtCylinder(0.32, 0.32, 0.92, 10, drumX, YARD_TOP_Y + 0.46, drumZ, mats.rustedIron);
          pushStaticPrismCaster(staticCasters, oilDrumOccluder, cx, cz, 0, drumX, YARD_TOP_Y + 0.46, drumZ);
          addExtCylinder(0.32, 0.32, 0.92, 10, drumX + 0.72, YARD_TOP_Y + 0.46, drumZ + 0.2, mats.verdigrisCopper);
          pushStaticPrismCaster(staticCasters, oilDrumOccluder, cx, cz, 0, drumX + 0.72, YARD_TOP_Y + 0.46, drumZ + 0.2);
          addExtBox(1.05, 0.95, 1.05, drumX + 1.75, YARD_TOP_Y + 0.475, drumZ - 0.15, mats.crateWood, 0, 0, 0.22, 0);
          pushStaticBoxCaster(staticCasters, cx, cz, 0, drumX + 1.75, YARD_TOP_Y + 0.475, drumZ - 0.15, 1.05, 0.95, 1.05, 0, 0.22, 0);
          colliders.push(
            localBoxToWorldAABB(cx, cz, 0, drumX + 0.8, drumZ, 1.5, 0.9, YARD_TOP_Y + 1.2)
          );
        }
      } else if (kind === 'crates') {
        // 3. HAPHAZARD STACKS OF SHIPPING CRATES (+ pallets & dockside drums, all casting shadows)
        const clusterSpots: Array<[number, number]> = [
          [minX + yw * 0.24, minZ + yd * 0.32],
          [minX + yw * 0.73, minZ + yd * 0.3],
          [minX + yw * 0.32, minZ + yd * 0.74],
          [minX + yw * 0.74, minZ + yd * 0.72],
        ];
        const clusterCount = yd < 16.5 ? 3 : 4;

        for (let c = 0; c < clusterCount; c++) {
          const [baseCx, baseCz] = clusterSpots[c];
          let jx = baseCx + (rng() - 0.5) * 1.2;
          const jz = baseCz + (rng() - 0.5) * 0.95;
          if (activeBay && overlapsBay(jx, jz, 2.1, 1.9)) {
            const bayMidX = (activeBay.localClearMinX + activeBay.localClearMaxX) * 0.5;
            jx =
              bayMidX < ycx
                ? Math.min(maxX - 2.4, activeBay.localClearMaxX + 2.3)
                : Math.max(minX + 2.4, activeBay.localClearMinX - 2.3);
            if (overlapsBay(jx, jz, 1.6, 1.6)) continue;
          }

          // Optional weathered wooden pallet underneath stack
          let stackBaseY = YARD_TOP_Y + 0.002;
          if (rng() > 0.35) {
            const pYaw = (rng() - 0.5) * 0.4;
            addExtBox(2.4, 0.12, 2.0, jx, YARD_TOP_Y + 0.062, jz, mats.weatheredWood, 3, 0, pYaw, 0);
            pushStaticBoxCaster(staticCasters, cx, cz, 0, jx, YARD_TOP_Y + 0.062, jz, 2.4, 0.12, 2.0, 0, pYaw, 0);
            stackBaseY = YARD_TOP_Y + 0.126;
          }

          // Base tier: 2-3 varied shipping crates cleanly separated so adjacent crates never share coplanar faces
          const baseCrates: Array<{ x: number; z: number; w: number; h: number; d: number; topY: number }> = [];
          const baseCount = 2 + Math.floor(rng() * 2);
          const offsets: Array<[number, number]> = [
            [-0.96, -0.54],
            [0.96, -0.34],
            [0.0, 0.98],
          ];
          for (let b = 0; b < baseCount; b++) {
            const [ox, oz] = offsets[b];
            const cw = 0.88 + rng() * 0.46;
            const ch = 0.78 + b * 0.16 + rng() * 0.24;
            const cd = 0.86 + rng() * 0.44;
            const crx = THREE.MathUtils.clamp(jx + ox + (rng() - 0.5) * 0.18, minX + cw * 0.65 + 0.3, maxX - cw * 0.65 - 0.3);
            const crz = THREE.MathUtils.clamp(jz + oz + (rng() - 0.5) * 0.18, minZ + cd * 0.65 + 0.3, maxZ - cd * 0.65 - 0.3);
            if (overlapsBay(crx, crz, cw * 0.6 + 0.25, cd * 0.6 + 0.25)) continue;
            const cYaw = (rng() - 0.5) * 0.68;
            const matPick = rng() < 0.72 ? mats.crateWood : rng() < 0.88 ? mats.mahoganyWood : mats.weatheredWood;
            addExtBox(cw, ch, cd, crx, stackBaseY + ch * 0.5, crz, matPick, 0, 0, cYaw, 0);
            pushStaticBoxCaster(staticCasters, cx, cz, 0, crx, stackBaseY + ch * 0.5, crz, cw, ch, cd, 0, cYaw, 0);
            colliders.push(
              localBoxToWorldAABB(
                cx,
                cz,
                0,
                crx,
                crz,
                Math.max(cw, cd) * 0.5 + 0.06,
                Math.max(cw, cd) * 0.5 + 0.06,
                stackBaseY + ch + 0.1
              )
            );
            baseCrates.push({ x: crx, z: crz, w: cw, h: ch, d: cd, topY: stackBaseY + ch });
          }

          // Second tier: 1-2 haphazard skewed crates perched atop the base crates
          const tier2Count = 1 + (rng() > 0.38 ? 1 : 0);
          for (let t = 0; t < Math.min(tier2Count, baseCrates.length); t++) {
            const sup = baseCrates[t];
            const cw = Math.max(0.68, sup.w * (0.68 + rng() * 0.24));
            const ch = 0.65 + rng() * 0.44;
            const cd = Math.max(0.68, sup.d * (0.68 + rng() * 0.24));
            const tx = sup.x + (rng() - 0.5) * 0.22;
            const tz = sup.z + (rng() - 0.5) * 0.22;
            const tYaw = (rng() - 0.5) * 1.1;
            const tBase = sup.topY + 0.004;
            const matPick = rng() < 0.8 ? mats.crateWood : mats.weatheredWood;
            addExtBox(cw, ch, cd, tx, tBase + ch * 0.5, tz, matPick, 0, 0, tYaw, 0);
            pushStaticBoxCaster(staticCasters, cx, cz, 0, tx, tBase + ch * 0.5, tz, cw, ch, cd, 0, tYaw, 0);

            // Occasional precarious 3rd-tier small crate on top
            if (t === 0 && rng() > 0.42) {
              const s3w = 0.58 + rng() * 0.24;
              const s3h = 0.52 + rng() * 0.26;
              const s3d = 0.56 + rng() * 0.24;
              const s3Base = tBase + ch + 0.004;
              const s3Yaw = (rng() - 0.5) * 1.4;
              const s3x = tx + (rng() - 0.5) * 0.14;
              const s3z = tz + (rng() - 0.5) * 0.14;
              addExtBox(s3w, s3h, s3d, s3x, s3Base + s3h * 0.5, s3z, mats.crateWood, 0, 0, s3Yaw, 0);
              pushStaticBoxCaster(
                staticCasters,
                cx,
                cz,
                0,
                s3x,
                s3Base + s3h * 0.5,
                s3z,
                s3w,
                s3h,
                s3d,
                0,
                s3Yaw,
                0
              );
            }
          }

          // Tilted crate leaning diagonally against the stack or rusted harbor drum beside it (+ shadow caster)
          if (baseCrates.length > 0 && rng() > 0.35) {
            const ref = baseCrates[0];
            const leanX = THREE.MathUtils.clamp(ref.x - ref.w * 0.72 - 0.42, minX + 0.65, maxX - 0.65);
            const leanZ = THREE.MathUtils.clamp(ref.z + 0.25, minZ + 0.65, maxZ - 0.65);
            if (!overlapsBay(leanX, leanZ, 0.85, 0.85)) {
              if (rng() > 0.45) {
                addExtBox(
                  0.78,
                  0.72,
                  0.76,
                  leanX,
                  YARD_TOP_Y + 0.44,
                  leanZ,
                  mats.crateWood,
                  0,
                  0.12,
                  0.35,
                  -0.36
                );
                pushStaticBoxCaster(
                  staticCasters,
                  cx,
                  cz,
                  0,
                  leanX,
                  YARD_TOP_Y + 0.44,
                  leanZ,
                  0.78,
                  0.72,
                  0.76,
                  0.12,
                  0.35,
                  -0.36
                );
              } else {
                addExtCylinder(0.32, 0.32, 0.92, 10, leanX, YARD_TOP_Y + 0.46, leanZ, mats.rustedIron);
                pushStaticPrismCaster(staticCasters, oilDrumOccluder, cx, cz, 0, leanX, YARD_TOP_Y + 0.46, leanZ);
              }
            }
          }
        }
      } else {
        // 4. EMPTY DIRT YARD (stark vacant harbor lot — strictly disjoint non-overlapping earth patches)
        const patchCells: Array<[number, number, number, number]> = [
          [minX + 0.8, ycx - 0.6, minZ + 0.8, ycz - 0.6],
          [ycx + 0.6, maxX - 0.8, minZ + 0.8, ycz - 0.6],
          [minX + 0.8, ycx - 0.6, ycz + 0.6, maxZ - 0.8],
        ];
        for (let p = 0; p < patchCells.length; p++) {
          const [cx0, cx1, cz0, cz1] = patchCells[p];
          const availW = cx1 - cx0;
          const availD = cz1 - cz0;
          if (availW < 2.2 || availD < 2.2) continue;
          const pw = Math.min(availW - 0.6, 2.4 + rng() * 2.4);
          const pd = Math.min(availD - 0.6, 2.0 + rng() * 2.0);
          const px = cx0 + (availW - pw) * (0.2 + rng() * 0.6) + pw * 0.5;
          const pz = cz0 + (availD - pd) * (0.2 + rng() * 0.6) + pd * 0.5;
          // 16mm proud above YARD_TOP_Y (bottom embedded 2mm inside dirt), strictly disjoint per quadrant
          addExtBox(
            pw,
            0.018,
            pd,
            px,
            YARD_TOP_Y + 0.007,
            pz,
            p % 2 === 0 ? mats.rubbleStone : mats.sootConcrete,
            8
          );
        }

        // Low weathered timber wheel-curb along west edge (+ shadow caster) & scattered loose stones
        const curbLen = Math.min(6.5, yd * 0.45);
        if (!overlapsBay(minX + 0.35, ycz, 0.6, curbLen * 0.5 + 0.4)) {
          addExtBox(0.24, 0.18, curbLen, minX + 0.35, YARD_TOP_Y + 0.09, ycz, mats.weatheredWood, 4);
          pushStaticBoxCaster(staticCasters, cx, cz, 0, minX + 0.35, YARD_TOP_Y + 0.09, ycz, 0.24, 0.18, curbLen);
        }
        for (let s = 0; s < 5; s++) {
          const sx = minX + 1.4 + rng() * Math.max(1.0, yw - 2.8);
          const sz = minZ + 1.4 + rng() * Math.max(1.0, yd - 2.8);
          const rw = 0.22 + rng() * 0.38;
          const rh = 0.1 + rng() * 0.14;
          if (!overlapsBay(sx, sz, rw + 0.2, rw + 0.2)) {
            addExtBox(rw, rh, rw * (0.7 + rng() * 0.5), sx, YARD_TOP_Y + 0.016 + rh * 0.5, sz, mats.rubbleStone, 2, 0, rng() * Math.PI, 0);
          }
        }
        // Single forgotten wooden pallet lying flat in SE corner (outside disjoint patches)
        if (!overlapsBay(maxX - 1.9, maxZ - 1.5, 1.0, 0.9)) {
          addExtBox(
            1.45,
            0.11,
            1.15,
            maxX - 1.9,
            YARD_TOP_Y + 0.056,
            maxZ - 1.5,
            mats.weatheredWood,
            3,
            0,
            0.28,
            0
          );
          pushStaticBoxCaster(staticCasters, cx, cz, 0, maxX - 1.9, YARD_TOP_Y + 0.056, maxZ - 1.5, 1.45, 0.11, 1.15, 0, 0.28, 0);
        }
      }
    };

    const dockBay = getDockYardBay(seed, bx, bz);

    if (bx === 0) {
      // Behind Pier 54 Grand Headhouse (x: -27..+4, z: -8..+16 -> yard north of z=-8, clear of east subway kiosk at x: 7.3..20)
      buildHarborBackYard({
        minX: -26.6,
        maxX: 3.6,
        minZ: -27.0,
        maxZ: -8.2,
        buildingBackZ: -8.0,
        kind: pickHarborBackYardKind(seed, bx, bz, 0),
        variantIdx: 0,
        activeBay: dockBay && dockBay.yardSlotIdx === 0 ? dockBay : null,
      });
    } else {
      // Behind West shipping shed (x: -26.5..-3.5, z: -5.5..+18.5)
      buildHarborBackYard({
        minX: -26.2,
        maxX: -3.8,
        minZ: -27.0,
        maxZ: -5.7,
        buildingBackZ: -5.5,
        kind: pickHarborBackYardKind(seed, bx, bz, 0),
        variantIdx: Math.abs(bx) * 2,
        activeBay: dockBay && dockBay.yardSlotIdx === 0 ? dockBay : null,
      });
      // Behind East customs shed (x: +3.5..+24.5, z: -3.5..+18.5; stay south of subway entrance z=-20.1 when hasSouthSubwayEntry)
      buildHarborBackYard({
        minX: 3.8,
        maxX: 24.2,
        minZ: hasSouthSubwayEntry ? -18.5 : -27.0,
        maxZ: -3.7,
        buildingBackZ: -3.5,
        kind: pickHarborBackYardKind(seed, bx, bz, 1),
        variantIdx: Math.abs(bx) * 2 + 1,
        activeBay: dockBay && dockBay.yardSlotIdx === 1 ? dockBay : null,
      });
    }

    const bakedParts = bakeGroupToParts(extGroup, (g) => g);
    for (let i = 0; i < extTmpGeos.length; i++) {
      extTmpGeos[i].dispose();
    }
    for (let i = 0; i < bakedParts.length; i++) {
      const part = bakedParts[i];
      const m = new THREE.Mesh(part.geo, part.mat);
      m.castShadow = !isSoftwareGl;
      m.receiveShadow = true;
      surfaceGroup.add(m);
    }

    flushWindowBatch(surfaceGroup, windowBatch);

    const wfCrowd = [
      { x: -14.0, z: 33.3, y: 0.14, rotY: 0.15, withLetter: bx === 0 },
      bx === 0
        ? { x: -2.0, z: 19.6, y: 0.14, rotY: -0.35, withLetter: false }
        : { x: 10.5, z: 20.2, y: 0.14, rotY: -0.45, withLetter: false },
    ];
    placeStreetCrowdAndLetters(
      surfaceGroup,
      wfCrowd,
      bx,
      bz,
      cx,
      cz,
      0,
      key,
      pierLabel,
      rng,
      artifacts,
      lightAnchors,
      staticCasters
    );

    if (hasSouthSubwayEntry) {
      pushSouthSubwaySurfaceCasters(staticCasters, cx, cz);
    } else if (isDiagonalRedLineTerminusStub(bx, bz)) {
      pushRedLoopSurfaceCasters(staticCasters, cx, cz);
    }

    const staticShadow = finalizeBlockShadowMesh(staticCasters);
    const surfaceOccluders = staticCasters.map(buildStaticOccluderRecord);

    // Pre-bake 1920s harbor truck headlight perspective shadow volumes (re-baked with cross-block occluders in cityGenerator)
    const carHeadlights: StaticCarHeadlightRig[] = [];
    for (let i = 0; i < parkedTruckInfos.length; i++) {
      const info = parkedTruckInfos[i];
      const pitchDown = 0.065;
      const horiz = Math.cos(pitchDown);
      const dirVec = new THREE.Vector3(
        Math.sin(info.rotY) * horiz,
        -Math.sin(pitchDown),
        Math.cos(info.rotY) * horiz
      ).normalize();
      const localHeadX = info.x + Math.sin(info.rotY) * info.headZ;
      const localHeadZ = info.z + Math.cos(info.rotY) * info.headZ;
      const [worldOx, worldOz] = localToWorldXZ(localHeadX, localHeadZ, cx, cz, 0);
      const originVec = new THREE.Vector3(worldOx, info.baseY + info.headY, worldOz);

      const outerAng = 0.31;
      const innerAng = 0.14;
      const range = 28;
      const selfEnd = info.casterEnd - 1;
      const coneData: ConeLightData = {
        id: `${key}_${info.idSuffix}_hl`,
        origin: originVec,
        direction: dirVec,
        cosInner: Math.cos(innerAng),
        cosOuter: Math.cos(outerAng),
        sinOuter: Math.sin(outerAng),
        range,
        color: 0xffe4ad,
        intensity: 3.0,
        isUnderground: false,
        includeDynamicVehicles: true,
      };
      coneData.staticShadowGeometry = buildStaticPerspectiveShadowVolumeGeometry(
        surfaceOccluders,
        coneData,
        range + 10,
        info.casterStart,
        selfEnd
      );
      const boundsCenter = originVec.clone().addScaledVector(dirVec, range * 0.5);
      carHeadlights.push({
        light: coneData,
        boundsCenter,
        boundsRadius: range * 0.58,
        selfOccluderStart: info.casterStart,
        selfOccluderEnd: selfEnd,
      });
    }

    const maxPierZ = Math.max(
      pierLayout ? pierLayout.pierEndZ + 12 : 56,
      harborWalkable ? harborWalkable.maxZ + 8 : 56
    );
    const boundingBox = new THREE.Box3(
      new THREE.Vector3(cx - 40, -6, cz - 40),
      new THREE.Vector3(cx + 40, 38, cz + Math.max(56, maxPierZ))
    );

    return {
      key,
      bx,
      bz,
      kind: 'district',
      name: pierLabel,
      group: blockGroup,
      surfaceGroup,
      boundingBox,
      colliders,
      skyObstacles,
      artifacts,
      harborWalkable,
      cargoShipGroup,
      cargoShipShadowMesh,
      cargoShipShadowBounds,
      cargoShipOccluders,
      shadowVolumeMesh: staticShadow.mesh,
      shadowVolumeBounds: staticShadow.bounds,
      surfaceOccluders,
      carHeadlights,
      lightAnchors,
    };
  }

  function buildOceanBlock(
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    key: string
  ): CityBlockRecord {
    const blockGroup = new THREE.Group();
    blockGroup.position.set(cx, 0, cz);
    const surfaceGroup = new THREE.Group();
    blockGroup.add(surfaceGroup);
    return {
      key,
      bx,
      bz,
      kind: 'district',
      name: 'North River Harbor',
      group: blockGroup,
      surfaceGroup,
      boundingBox: new THREE.Box3(
        new THREE.Vector3(cx - 35, -4, cz - 35),
        new THREE.Vector3(cx + 35, 4, cz + 35)
      ),
      colliders: [],
      skyObstacles: [],
      artifacts: [],
      lightAnchors: [],
    };
  }

  return {
    buildWaterfrontTerminalBlock,
    buildOceanBlock,
  };
}
