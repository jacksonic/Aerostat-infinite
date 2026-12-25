import * as THREE from 'three';
import { HISTORICAL_ARTIFACTS } from '../../data/historicalArchive';
import {
  CityBlockRecord,
  CollisionBox,
  ConeLightData,
  HotelFloorSlab,
  HotelStairFlight,
  LightAnchor,
  RainShelterBox,
  RomanGardenZone,
  SubwayStationZone,
  WorldArtifact,
} from '../../types/world';
import { generateGardenName, hashCoords } from '../../utils/prng';
import {
  StaticShadowCaster,
  buildStaticOccluderRecord,
  buildStaticPerspectiveShadowVolumeGeometry,
  createClosedPrismOccluderTemplate,
} from '../shadowVolumes';
import {
  BLOCK_SIZE,
  CityBuilderContext,
  GRID_STEP,
  applyBoxWorldUVs,
  bakeGroupToParts,
  getGreenLineConnectionInfo,
  isInsideOppositeUnionPlatform,
  isYellowMonorailBlock,
  localBoxToWorldAABB,
  localToWorldXZ,
  pushLightAnchor,
  pushRainShelterBox,
} from './shared';
import { StreetPropsGenerator } from './streetProps';
import { createTardisGenerator } from './tardis';
import {
  getWestRailClearanceXBounds,
  isPointInWestRailClearance,
  isWestRailRomanStatueDisplaced,
  isWestRailSidingBz,
  isWestRailViaductAtBz,
} from './westRailNetwork';

export const GARDEN_BASIN_HALF = 24.5;
export const GARDEN_FLOOR_Y = -6.0;
const RIM_Y = 0.14;
const BLOCK_HALF = GRID_STEP * 0.5; // 35.0
const SIDEWALK_HALF = BLOCK_SIZE * 0.5; // 29.0

export interface RomanGardenNeighbors {
  north: boolean;
  south: boolean;
  east: boolean;
  west: boolean;
  nw: boolean;
  ne: boolean;
  sw: boolean;
  se: boolean;
}

export const NO_GARDEN_NEIGHBORS: RomanGardenNeighbors = {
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
 * Returns true if local (lx, lz) lies inside the open-air sunken basin of a Roman Garden block,
 * accounting for seamlessly merged adjacent garden blocks across omitted roads.
 */
export function isLocalInRomanGardenBasin(
  rg: RomanGardenZone,
  lx: number,
  lz: number,
  pad = 0
): boolean {
  const b = GARDEN_BASIN_HALF;
  const inCenterX = lx >= -b - pad && lx <= b + pad;
  const inCenterZ = lz >= -b - pad && lz <= b + pad;
  if (inCenterX && inCenterZ) return true;
  if (rg.mergeNorth && inCenterX && lz < -b && lz >= -BLOCK_HALF - pad) return true;
  if (rg.mergeSouth && inCenterX && lz > b && lz <= BLOCK_HALF + pad) return true;
  if (rg.mergeWest && inCenterZ && lx < -b && lx >= -BLOCK_HALF - pad) return true;
  if (rg.mergeEast && inCenterZ && lx > b && lx <= BLOCK_HALF + pad) return true;
  if (rg.mergeNW && lx < -b && lz < -b && lx >= -BLOCK_HALF - pad && lz >= -BLOCK_HALF - pad) {
    return true;
  }
  if (rg.mergeNE && lx > b && lz < -b && lx <= BLOCK_HALF + pad && lz >= -BLOCK_HALF - pad) {
    return true;
  }
  if (rg.mergeSW && lx < -b && lz > b && lx >= -BLOCK_HALF - pad && lz <= BLOCK_HALF + pad) {
    return true;
  }
  if (rg.mergeSE && lx > b && lz > b && lx <= BLOCK_HALF + pad && lz <= BLOCK_HALF + pad) {
    return true;
  }
  return false;
}

/**
 * Returns surface elevation (0.14 sidewalk vs 0.0 asphalt) for a non-sunken point on a Roman Garden block.
 */
export function getRomanGardenSurfaceY(rg: RomanGardenZone, lx: number, lz: number): number {
  const ax = Math.abs(lx);
  const az = Math.abs(lz);
  const b = GARDEN_BASIN_HALF;
  const s = SIDEWALK_HALF;

  if (ax <= b) {
    return az <= s ? RIM_Y : 0.0;
  }
  if (az <= b) {
    return ax <= s ? RIM_Y : 0.0;
  }

  // Corner cell
  const adjX = lx < 0 ? rg.mergeWest : rg.mergeEast;
  const adjZ = lz < 0 ? rg.mergeNorth : rg.mergeSouth;
  if (adjX && !adjZ) {
    return az <= s ? RIM_Y : 0.0;
  }
  if (!adjX && adjZ) {
    return ax <= s ? RIM_Y : 0.0;
  }
  if (adjX && adjZ) {
    // Inner L-corner: sidewalk wraps both inner strips, outer corner square is asphalt
    return ax <= s || az <= s ? RIM_Y : 0.0;
  }
  return ax <= s && az <= s ? RIM_Y : 0.0;
}

export interface RomanGardenGenerator {
  buildRomanGardenBlock: (
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    rng: () => number,
    key: string,
    hasSubwayTracks: boolean,
    hasNSTunnel: boolean,
    hasNorthPedTunnel: boolean,
    neighbors?: RomanGardenNeighbors,
    isSubwayStation?: boolean
  ) => CityBlockRecord;
}

/**
 * Creates a flat extruded Roman stone spandrel wall with a semicircular arch cutout.
 * Oriented in the XY plane (width along X, height along Y, extruded thickness along Z centered at 0).
 */
function createRomanSpandrelGeo(
  totalW: number,
  wallBotY: number,
  wallTopY: number,
  archRadius: number,
  springY: number,
  thickness: number
): THREE.ExtrudeGeometry {
  const hw = totalW * 0.5;
  const shape = new THREE.Shape();
  shape.moveTo(-hw, wallBotY);
  shape.lineTo(-archRadius, wallBotY);
  shape.lineTo(-archRadius, springY);
  shape.absarc(0, springY, archRadius, Math.PI, 0, true);
  shape.lineTo(archRadius, wallBotY);
  shape.lineTo(hw, wallBotY);
  shape.lineTo(hw, wallTopY);
  shape.lineTo(-hw, wallTopY);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: false,
    curveSegments: 16,
  });
  geo.translate(0, 0, -thickness * 0.5);
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) / 14, uv.getY(i) / 14);
  }
  uv.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

/**
 * Creates a protruding carved Roman archivolt ring wrapping a semicircular arch opening.
 */
function createArchivoltRingGeo(
  innerR: number,
  outerR: number,
  depth: number
): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  shape.absarc(0, 0, outerR, 0, Math.PI, false);
  shape.lineTo(-innerR, 0);
  shape.absarc(0, 0, innerR, Math.PI, 0, true);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.04,
    bevelSize: 0.04,
    bevelSegments: 2,
    curveSegments: 16,
  });
  geo.translate(0, 0, -depth * 0.5);
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) / 8, uv.getY(i) / 8);
  }
  uv.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

export function createRomanGardenGenerator(
  ctx: CityBuilderContext,
  streetProps: StreetPropsGenerator
): RomanGardenGenerator {
  const {
    seed,
    mats,
    isSoftwareGl,
    regGeo,
    lampPoleOccluder,
    pedestalOccluder,
    pushStaticBoxCaster,
    pushStaticPrismCaster,
    finalizeBlockShadowMesh,
    fountainParticles,
    isPointInStreetcarClearance,
  } = ctx;
  const { buildStreetlamp, buildArtifactProp, placeStreetCrowdAndLetters } = streetProps;
  const tardisGen = createTardisGenerator(ctx);

  // Shared reusable Roman garden geometries (never disposed per block)
  const balusterGeo = regGeo(new THREE.CylinderGeometry(0.065, 0.085, 0.78, 8));
  const columnShaftGeo = regGeo(new THREE.CylinderGeometry(0.24, 0.28, 3.5, 12));
  const columnBaseGeo = regGeo(new THREE.BoxGeometry(0.76, 0.34, 0.76));
  const columnCapGeo = regGeo(new THREE.BoxGeometry(0.78, 0.28, 0.78));
  const brazierStemGeo = regGeo(new THREE.CylinderGeometry(0.11, 0.22, 1.15, 8));
  const brazierBowlGeo = regGeo(new THREE.CylinderGeometry(0.36, 0.16, 0.26, 10));
  const brazierFlameGeo = regGeo(new THREE.SphereGeometry(0.19, 8, 8));
  const cypressTrunkGeo = regGeo(new THREE.CylinderGeometry(0.14, 0.22, 1.4, 7));
  const cypressLowGeo = regGeo(new THREE.ConeGeometry(1.02, 2.8, 10));
  const cypressMidGeo = regGeo(new THREE.ConeGeometry(0.84, 3.0, 10));
  const cypressTopGeo = regGeo(new THREE.ConeGeometry(0.56, 2.6, 10));
  const urnBaseGeo = regGeo(new THREE.CylinderGeometry(0.24, 0.32, 0.45, 10));
  const urnBodyGeo = regGeo(new THREE.CylinderGeometry(0.42, 0.2, 0.68, 10));
  const fountainPedGeo = regGeo(new THREE.CylinderGeometry(0.45, 0.65, 1.35, 12));
  const fountainBowlGeo = regGeo(new THREE.CylinderGeometry(1.65, 0.65, 0.42, 16));
  const fountainUpperBowlGeo = regGeo(new THREE.CylinderGeometry(0.95, 0.36, 0.32, 14));
  const colFountainDrumGeo = regGeo(new THREE.CylinderGeometry(2.74, 2.86, 0.88, 24));
  const colFountainLowerBowlGeo = regGeo(new THREE.CylinderGeometry(3.02, 2.52, 0.34, 24));
  const colFountainLowerRimGeo = regGeo(new THREE.TorusGeometry(2.96, 0.13, 10, 24));
  colFountainLowerRimGeo.rotateX(Math.PI / 2);
  const colFountainLowerWaterGeo = regGeo(new THREE.CircleGeometry(2.92, 24));
  colFountainLowerWaterGeo.rotateX(-Math.PI / 2);
  const colFountainLowerSpoutGeo = regGeo(new THREE.CylinderGeometry(0.06, 0.085, 0.3, 8));
  colFountainLowerSpoutGeo.rotateZ(Math.PI / 2);
  const colFountainUpperCorbelGeo = regGeo(new THREE.CylinderGeometry(1.42, 0.88, 0.42, 20));
  const colFountainUpperBowlGeo = regGeo(new THREE.CylinderGeometry(1.98, 1.32, 0.34, 24));
  const colFountainUpperRimGeo = regGeo(new THREE.TorusGeometry(1.94, 0.095, 10, 24));
  colFountainUpperRimGeo.rotateX(Math.PI / 2);
  const colFountainUpperWaterGeo = regGeo(new THREE.CircleGeometry(1.9, 24));
  colFountainUpperWaterGeo.rotateX(-Math.PI / 2);
  const colFountainShaftCollarGeo = regGeo(new THREE.TorusGeometry(0.84, 0.075, 8, 20));
  colFountainShaftCollarGeo.rotateX(Math.PI / 2);
  const colFountainSpoutBandGeo = regGeo(new THREE.TorusGeometry(0.8, 0.07, 8, 20));
  colFountainSpoutBandGeo.rotateX(Math.PI / 2);
  const colFountainUpperSpoutGeo = regGeo(new THREE.CylinderGeometry(0.05, 0.07, 0.28, 8));
  colFountainUpperSpoutGeo.rotateZ(Math.PI / 2);
  const subTieGeo = regGeo(new THREE.BoxGeometry(0.32, 0.12, 2.35));
  const subMidColGeo = regGeo(new THREE.BoxGeometry(0.32, 6.15, 0.32));
  const subRailSegGeo = regGeo(new THREE.BoxGeometry(70.0, 0.14, 0.12));
  const wallLampBulbGeo = regGeo(new THREE.SphereGeometry(0.14, 8, 8));
  const wallLampShadeGeo = regGeo(new THREE.BoxGeometry(0.32, 0.16, 0.22));
  const pedBulbGeo = regGeo(new THREE.SphereGeometry(0.18, 8, 8));

  // Shared Monumental Classical Roman Statue Geometries
  const statueRobePoints = [
    new THREE.Vector2(1.06, 0.0),
    new THREE.Vector2(0.92, 0.55),
    new THREE.Vector2(0.76, 1.25),
    new THREE.Vector2(0.64, 2.0),
    new THREE.Vector2(0.52, 2.6),
    new THREE.Vector2(0.62, 3.15),
    new THREE.Vector2(0.42, 3.45),
  ];
  const statueRobeGeo = regGeo(new THREE.LatheGeometry(statueRobePoints, 16));
  const statueTorsoGeo = regGeo(new THREE.CylinderGeometry(0.68, 0.48, 1.48, 12));
  statueTorsoGeo.scale(1.16, 1, 0.74);
  const statueTunicGeo = regGeo(new THREE.CylinderGeometry(0.56, 0.88, 1.55, 14));
  const statueLegGeo = regGeo(new THREE.CylinderGeometry(0.24, 0.18, 1.85, 10));
  const statueNeckGeo = regGeo(new THREE.CylinderGeometry(0.18, 0.22, 0.34, 10));
  const statueHeadGeo = regGeo(new THREE.SphereGeometry(0.38, 14, 12));
  statueHeadGeo.scale(0.88, 1.08, 0.96);
  const statueLaurelGeo = regGeo(new THREE.TorusGeometry(0.37, 0.055, 8, 18));
  statueLaurelGeo.rotateX(Math.PI / 2);
  const statueArmGeo = regGeo(new THREE.CylinderGeometry(0.16, 0.12, 1.55, 10));
  const statueShoulderGeo = regGeo(new THREE.SphereGeometry(0.24, 10, 8));
  const statueWingBladeGeo = regGeo(new THREE.BoxGeometry(0.14, 2.1, 0.58));
  const statueStaffGeo = regGeo(new THREE.CylinderGeometry(0.055, 0.055, 5.4, 8));
  const statueTorchCupGeo = regGeo(new THREE.CylinderGeometry(0.32, 0.12, 0.55, 10));
  const statueTorchFlameGeo = regGeo(new THREE.OctahedronGeometry(0.34, 1));
  const statueWreathGeo = regGeo(new THREE.TorusGeometry(0.36, 0.06, 8, 16));
  const statueArmillaryRingGeo = regGeo(new THREE.TorusGeometry(1.58, 0.085, 10, 28));
  const statueArmillaryCoreGeo = regGeo(new THREE.SphereGeometry(0.46, 14, 12));
  const statueEagleBodyGeo = regGeo(new THREE.ConeGeometry(0.22, 0.55, 8));
  const statueEagleWingGeo = regGeo(new THREE.BoxGeometry(0.95, 0.18, 0.14));

  // Shared Roman garden occluder templates for crisp moonlight/flashlight/headlight shadows
  const romanColOccluder = createClosedPrismOccluderTemplate(0.26, 0.3, 4.1, 8);
  const cypressOccluder = createClosedPrismOccluderTemplate(0.18, 0.96, 6.2, 8);
  const brazierOccluder = createClosedPrismOccluderTemplate(0.22, 0.28, 1.35, 6);
  const fountainOccluder = createClosedPrismOccluderTemplate(0.85, 1.55, 2.4, 10);
  const colFountainOccluder = createClosedPrismOccluderTemplate(2.85, 2.05, 2.5, 12);
  const statueBodyOccluder = createClosedPrismOccluderTemplate(0.62, 0.96, 4.9, 10);
  const statueSphereOccluder = createClosedPrismOccluderTemplate(1.35, 1.35, 2.6, 10);

  // Pre-baked Roman stone arch geometries (reused across all Roman Garden blocks)
  // Top of retaining spandrels ends cleanly at y = -0.004 (below sidewalk bottom y = 0.0) to prevent sidewalk z-fighting.
  // 1. Subway single-track arch spandrel (width 5.4m per bay, opening radius 2.0m, springline y=-3.0 -> crown y=-1.0)
  const subwayArchSpandrelGeo = regGeo(
    createRomanSpandrelGeo(5.4, -7.39, -0.004, 2.0, -3.0, 0.72)
  );
  const subwayArchivoltGeo = regGeo(createArchivoltRingGeo(1.98, 2.34, 0.22));

  // 2. Pedestrian tunnel arch spandrel (width 6.0m, opening radius 1.95m, springline y=-3.95 -> crown y=-2.0)
  const pedArchSpandrelGeo = regGeo(
    createRomanSpandrelGeo(6.0, -6.15, -0.004, 1.95, -3.95, 0.72)
  );
  const pedArchivoltGeo = regGeo(createArchivoltRingGeo(1.93, 2.28, 0.22));

  // 3. Footbridge arch spandrel spanning each subway track (width 4.6m per bay, top -2.28 cleanly below deck soffit -2.27)
  const bridgeArchSpandrelGeo = regGeo(
    createRomanSpandrelGeo(4.6, -7.39, -2.28, 1.95, -4.4, 5.5)
  );
  const bridgeArchivoltGeo = regGeo(createArchivoltRingGeo(1.93, 2.22, 0.14));

  function buildRomanGardenBlock(
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    rng: () => number,
    key: string,
    hasSubwayTracks: boolean,
    hasNSTunnel: boolean,
    hasNorthPedTunnel: boolean,
    neighbors: RomanGardenNeighbors = NO_GARDEN_NEIGHBORS,
    isSubwayStation = false
  ): CityBlockRecord {
    const blockGroup = new THREE.Group();
    blockGroup.position.set(cx, 0, cz);

    const surfaceGroup = new THREE.Group();
    blockGroup.add(surfaceGroup);

    const gardenName = generateGardenName(rng);
    const colliders: CollisionBox[] = [];
    const artifacts: WorldArtifact[] = [];
    const lightAnchors: LightAnchor[] = [];
    const rainShelters: RainShelterBox[] = [];
    const staticCasters: StaticShadowCaster[] = [];
    const floors: HotelFloorSlab[] = [];
    const stairs: HotelStairFlight[] = [];

    const stoneBakeGroup = new THREE.Group();
    const tmpGeos: THREE.BufferGeometry[] = [];
    const regTmp = <T extends THREE.BufferGeometry>(g: T): T => {
      tmpGeos.push(g);
      return g;
    };

    const addBox = (
      bw: number,
      bh: number,
      bd: number,
      px: number,
      py: number,
      pz: number,
      mat: THREE.Material,
      refU = 14,
      receiveShadow = true
    ) => {
      const geo = regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(bw, bh, bd), bw, bh, bd, refU));
      const m = new THREE.Mesh(geo, mat);
      m.position.set(px, py, pz);
      m.receiveShadow = receiveShadow;
      stoneBakeGroup.add(m);
      return m;
    };

    // =========================================================================
    // 0. 3x3 CELL SURFACE STREET & SIDEWALK BUILDER (omits road on shared garden edges!)
    // =========================================================================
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
      mesh.position.set((x0 + x1) * 0.5, 0, (z0 + z1) * 0.5);
      mesh.receiveShadow = true;
      surfaceGroup.add(mesh);
    };

    const addSidewalkStrip = (x0: number, x1: number, z0: number, z1: number) => {
      const w = x1 - x0;
      const d = z1 - z0;
      if (w <= 0.01 || d <= 0.01) return;
      const geo = applyBoxWorldUVs(new THREE.BoxGeometry(w, 0.14, d), w, 0.14, d, BLOCK_SIZE);
      const mesh = new THREE.Mesh(geo, mats.sidewalk);
      mesh.position.set((x0 + x1) * 0.5, 0.07, (z0 + z1) * 0.5);
      mesh.receiveShadow = true;
      surfaceGroup.add(mesh);
    };

    const B = GARDEN_BASIN_HALF; // 24.5
    const S = SIDEWALK_HALF; // 29.0
    const H = BLOCK_HALF; // 35.0

    // Side surface cells (only built when that edge borders a road, NOT another garden)
    if (!neighbors.north) {
      addAsphaltStrip(-B, B, -H, -S);
      addSidewalkStrip(-B, B, -S, -B);
    }
    if (!neighbors.south) {
      addSidewalkStrip(-B, B, B, S);
      addAsphaltStrip(-B, B, S, H);
    }
    if (!neighbors.west) {
      addAsphaltStrip(-H, -S, -B, B);
      addSidewalkStrip(-S, -B, -B, B);
    }
    if (!neighbors.east) {
      addSidewalkStrip(B, S, -B, B);
      addAsphaltStrip(S, H, -B, B);
    }

    // Corner surface cells (built unless all 3 neighbors around that corner form a 2x2 sunken quad)
    const buildCornerSurface = (
      sx: -1 | 1,
      sz: -1 | 1,
      adjX: boolean,
      adjZ: boolean,
      sunkenCorner: boolean
    ) => {
      if (sunkenCorner) return;
      const xIn0 = sx < 0 ? -S : B;
      const xIn1 = sx < 0 ? -B : S;
      const xOut0 = sx < 0 ? -H : S;
      const xOut1 = sx < 0 ? -S : H;
      const xAll0 = sx < 0 ? -H : B;
      const xAll1 = sx < 0 ? -B : H;

      const zIn0 = sz < 0 ? -S : B;
      const zIn1 = sz < 0 ? -B : S;
      const zOut0 = sz < 0 ? -H : S;
      const zOut1 = sz < 0 ? -S : H;
      const zAll0 = sz < 0 ? -H : B;
      const zAll1 = sz < 0 ? -B : H;

      if (adjX && !adjZ) {
        // Road omitted on X side -> sidewalk & cross-street continue uninterrupted across X
        addSidewalkStrip(xAll0, xAll1, zIn0, zIn1);
        addAsphaltStrip(xAll0, xAll1, zOut0, zOut1);
      } else if (!adjX && adjZ) {
        // Road omitted on Z side -> sidewalk & cross-street continue uninterrupted across Z
        addSidewalkStrip(xIn0, xIn1, zAll0, zAll1);
        addAsphaltStrip(xOut0, xOut1, zAll0, zAll1);
      } else if (adjX && adjZ) {
        // Inner L-corner -> sidewalk wraps both inner bands, outer square joins diagonal intersection
        addSidewalkStrip(xIn0, xIn1, zAll0, zAll1);
        addSidewalkStrip(xOut0, xOut1, zIn0, zIn1);
        addAsphaltStrip(xOut0, xOut1, zOut0, zOut1);
      } else {
        // Standard street corner
        addSidewalkStrip(xIn0, xIn1, zIn0, zIn1);
        addAsphaltStrip(xOut0, xOut1, zAll0, zAll1);
        addAsphaltStrip(xIn0, xIn1, zOut0, zOut1);
      }
    };

    buildCornerSurface(-1, -1, neighbors.west, neighbors.north, neighbors.nw);
    buildCornerSurface(1, -1, neighbors.east, neighbors.north, neighbors.ne);
    buildCornerSurface(-1, 1, neighbors.west, neighbors.south, neighbors.sw);
    buildCornerSurface(1, 1, neighbors.east, neighbors.south, neighbors.se);

    const addBrazier = (lx: number, ly: number, lz: number, withLight = true) => {
      const g = new THREE.Group();
      const stem = new THREE.Mesh(brazierStemGeo, mats.agedBrass);
      stem.position.y = 0.575;
      const bowl = new THREE.Mesh(brazierBowlGeo, mats.verdigrisCopper);
      bowl.position.y = 1.18;
      const flame = new THREE.Mesh(brazierFlameGeo, mats.windowWarmLit);
      flame.position.y = 1.38;
      g.add(stem, bowl, flame);
      g.position.set(lx, ly, lz);
      surfaceGroup.add(g);
      pushStaticPrismCaster(staticCasters, brazierOccluder, cx, cz, 0, lx, ly + 0.675, lz);
      if (withLight) {
        pushLightAnchor(
          lightAnchors,
          cx,
          cz,
          0,
          lx,
          ly + 1.55,
          lz,
          0xffb662,
          14,
          19,
          1.55,
          rng() * Math.PI * 2,
          false
        );
      }
    };

    const addCypress = (lx: number, ly: number, lz: number, scale = 1.0) => {
      const g = new THREE.Group();
      const trunk = new THREE.Mesh(cypressTrunkGeo, mats.mahoganyWood);
      trunk.position.y = 0.7;
      const low = new THREE.Mesh(cypressLowGeo, mats.cypressFoliage);
      low.position.y = 2.3;
      const mid = new THREE.Mesh(cypressMidGeo, mats.cypressFoliage);
      mid.position.y = 4.05;
      const top = new THREE.Mesh(cypressTopGeo, mats.cypressFoliage);
      top.position.y = 5.65;
      g.add(trunk, low, mid, top);
      g.position.set(lx, ly, lz);
      g.scale.setScalar(scale);
      surfaceGroup.add(g);
      pushStaticPrismCaster(
        staticCasters,
        cypressOccluder,
        cx,
        cz,
        0,
        lx,
        ly + 3.2 * scale,
        lz,
        scale,
        scale,
        scale
      );
      colliders.push(
        localBoxToWorldAABB(cx, cz, 0, lx, lz, 0.45 * scale, 0.45 * scale, ly + 6.5 * scale, ly - 0.5)
      );
    };

    const addRomanUrn = (lx: number, ly: number, lz: number) => {
      const g = new THREE.Group();
      const base = new THREE.Mesh(urnBaseGeo, mats.romanTravertine);
      base.position.y = 0.225;
      const body = new THREE.Mesh(urnBodyGeo, mats.terracotta);
      body.position.y = 0.76;
      g.add(base, body);
      g.position.set(lx, ly, lz);
      surfaceGroup.add(g);
    };

    const addRomanBench = (lx: number, ly: number, lz: number, rotY = 0) => {
      const seatW = rotY === 0 ? 2.8 : 0.72;
      const seatD = rotY === 0 ? 0.72 : 2.8;
      addBox(seatW, 0.14, seatD, lx, ly + 0.5, lz, mats.romanTravertine, 8);
      if (rotY === 0) {
        addBox(0.28, 0.44, 0.62, lx - 1.05, ly + 0.22, lz, mats.romanTravertine, 8);
        addBox(0.28, 0.44, 0.62, lx + 1.05, ly + 0.22, lz, mats.romanTravertine, 8);
      } else {
        addBox(0.62, 0.44, 0.28, lx, ly + 0.22, lz - 1.05, mats.romanTravertine, 8);
        addBox(0.62, 0.44, 0.28, lx, ly + 0.22, lz + 1.05, mats.romanTravertine, 8);
      }
      colliders.push(
        localBoxToWorldAABB(cx, cz, 0, lx, lz, seatW * 0.5, seatD * 0.5, ly + 0.65, ly - 0.2)
      );
      pushStaticBoxCaster(staticCasters, cx, cz, 0, lx, ly + 0.3, lz, seatW, 0.58, seatD);
    };

    // Deduplicate stone piers when two balustrade runs meet at a 90-degree corner
    const placedPiers = new Set<string>();

    const addBalustradeRun = (
      x0: number,
      z0: number,
      x1: number,
      z1: number,
      baseY: number,
      addCollider = true,
      addShadow = true,
      colMinY?: number,
      colMaxY?: number,
      skipStartPier = false,
      skipEndPier = false
    ) => {
      const dx = x1 - x0;
      const dz = z1 - z0;
      const len = Math.hypot(dx, dz);
      if (len < 0.2) return;
      const mx = (x0 + x1) * 0.5;
      const mz = (z0 + z1) * 0.5;
      const alongX = Math.abs(dx) >= Math.abs(dz);
      const bw = alongX ? len : 0.34;
      const bd = alongX ? 0.34 : len;

      const pierSpacing = 5.0;
      const balSpacing = 0.62;
      const steps = Math.max(1, Math.floor(len / balSpacing));
      const pierAnchors: Array<{ t: number; hasPier: boolean }> = [];
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const distFromStart = t * len;
        const isStart = i === 0;
        const isEnd = i === steps;
        const isMidPier =
          !isStart &&
          !isEnd &&
          len > 5.5 &&
          Math.abs(distFromStart % pierSpacing) < balSpacing * 0.45 &&
          len - distFromStart > 1.8;

        if (isStart || isEnd || isMidPier) {
          const skipThis = (isStart && skipStartPier) || (isEnd && skipEndPier);
          pierAnchors.push({ t, hasPier: !skipThis });
          if (!skipThis) {
            const bxPos = x0 + dx * t;
            const bzPos = z0 + dz * t;
            const pKey = `${Math.round(bxPos * 4)}_${Math.round(baseY * 4)}_${Math.round(bzPos * 4)}`;
            if (!placedPiers.has(pKey)) {
              placedPiers.add(pKey);
              addBox(0.54, 1.135, 0.54, bxPos, baseY + 0.5725, bzPos, mats.romanTravertine, 8);
              addBox(0.62, 0.1, 0.62, bxPos, baseY + 1.19, bzPos, mats.limestone, 8);
            }
          }
        } else {
          const bxPos = x0 + dx * t;
          const bzPos = z0 + dz * t;
          const bal = new THREE.Mesh(balusterGeo, mats.romanTravertine);
          bal.position.set(bxPos, baseY + 0.575, bzPos);
          stoneBakeGroup.add(bal);
        }
      }

      const pierHalf = 0.272;
      for (let p = 0; p < pierAnchors.length - 1; p++) {
        const a0 = pierAnchors[p];
        const a1 = pierAnchors[p + 1];
        const d0 = a0.t * len + (a0.hasPier ? pierHalf : 0);
        const d1 = a1.t * len - (a1.hasPier ? pierHalf : 0);
        const segLen = d1 - d0;
        if (segLen <= 0.04) continue;
        const segMidT = ((d0 + d1) * 0.5) / len;
        const sx = x0 + dx * segMidT;
        const sz = z0 + dz * segMidT;
        addBox(
          alongX ? segLen : 0.34,
          0.195,
          alongX ? 0.34 : segLen,
          sx,
          baseY + 0.1025,
          sz,
          mats.romanTravertine,
          10
        );
        addBox(
          alongX ? segLen : 0.44,
          0.16,
          alongX ? 0.44 : segLen,
          sx,
          baseY + 1.02,
          sz,
          mats.romanTravertine,
          10
        );
      }

      if (addCollider) {
        colliders.push(
          localBoxToWorldAABB(
            cx,
            cz,
            0,
            mx,
            mz,
            bw * 0.5 + 0.08,
            bd * 0.5 + 0.08,
            colMaxY ?? baseY + 1.45,
            colMinY ?? baseY - 0.1
          )
        );
      }
      if (addShadow) {
        pushStaticBoxCaster(staticCasters, cx, cz, 0, mx, baseY + 0.55, mz, bw, 1.1, bd);
      }
    };

    // =========================================================================
    // 1. SUNKEN BASIN TRAVERTINE FLOOR & SUBWAY RAIL CUTTING (y = -6.0)
    // =========================================================================
    const addSunkenFloorRect = (x0: number, x1: number, z0: number, z1: number) => {
      const w = x1 - x0;
      const d = z1 - z0;
      if (w <= 0.01 || d <= 0.01) return;
      addBox(w, 0.24, d, (x0 + x1) * 0.5, GARDEN_FLOOR_Y - 0.12, (z0 + z1) * 0.5, mats.romanTravertine, 14);
      floors.push({ minX: x0, maxX: x1, minZ: z0, maxZ: z1, y: GARDEN_FLOOR_Y });
    };

    if (hasSubwayTracks) {
      if (isSubwayStation) {
        // Outdoor Garden Subway Station: flush travertine North & South boarding platforms with non-overlapping yellow safety curbs & brass bullnoses
        addSunkenFloorRect(-B, B, -B, 4.69);
        addSunkenFloorRect(-B, B, 14.11, B);
        // Yellow Safety Curb Slabs (z = 4.69..4.95 & 13.85..14.11, top flush at -6.00)
        addBox(B * 2 - 0.04, 0.24, 0.26, 0, GARDEN_FLOOR_Y - 0.12, 4.82, mats.subwaySafetyYellow, 8);
        addBox(B * 2 - 0.04, 0.24, 0.26, 0, GARDEN_FLOOR_Y - 0.12, 13.98, mats.subwaySafetyYellow, 8);
        // External Aged Brass Bullnose Coping along track drop edges
        addBox(B * 2 - 0.06, 0.08, 0.12, 0, GARDEN_FLOOR_Y - 0.04, 5.01, mats.agedBrass, 8);
        addBox(B * 2 - 0.06, 0.08, 0.12, 0, GARDEN_FLOOR_Y - 0.04, 13.79, mats.agedBrass, 8);
        // Travertine track-pit retaining walls cleanly below floor/curb underside (-6.24 .. -7.38)
        addBox(B * 2 - 0.04, 1.14, 0.42, 0, -6.81, 4.90, mats.romanTravertine, 12);
        addBox(B * 2 - 0.04, 1.14, 0.42, 0, -6.81, 13.90, mats.romanTravertine, 12);
      } else {
        // North garden floor slab (z: -24.5 .. 4.72) & South garden floor slab (z: 14.08 .. 24.5)
        addSunkenFloorRect(-B, B, -B, 4.72);
        addSunkenFloorRect(-B, B, 14.08, B);
        // Open-air sunken track pit retaining aprons (split cleanly around central bridge x = -2.86..+2.86, top flush at -6.005)
        const apronSegs: Array<[number, number]> = [
          [-24.48, -2.86],
          [2.86, 24.48],
        ];
        for (const [ax0, ax1] of apronSegs) {
          const aw = ax1 - ax0;
          const amx = (ax0 + ax1) * 0.5;
          addBox(aw, 1.38, 0.44, amx, -6.695, 4.94, mats.romanTravertine, 12);
          addBox(aw, 1.38, 0.44, amx, -6.695, 13.86, mats.romanTravertine, 12);
        }
      }

      // Continuous gravel ballast, wooden ties & 4 brass rails across entire 70m block (-35..+35)
      addBox(70.0, 0.3, 10.65, 0, -7.4, 9.4, mats.gravelBallast, 36);
      const railZs = [6.0, 7.4, 11.4, 12.8];
      for (let i = 0; i < railZs.length; i++) {
        const rail = new THREE.Mesh(subRailSegGeo, mats.agedBrass);
        rail.position.set(0, -7.12, railZs[i]);
        stoneBakeGroup.add(rail);
      }
      for (let i = 0; i < 50; i++) {
        const tx = -34.3 + i * 1.4;
        const tieN = new THREE.Mesh(subTieGeo, mats.mahoganyWood);
        tieN.position.set(tx, -7.2, 6.7);
        const tieS = new THREE.Mesh(subTieGeo, mats.mahoganyWood);
        tieS.position.set(tx, -7.2, 12.1);
        stoneBakeGroup.add(tieN, tieS);
      }

      if (!isSubwayStation) {
        // Track-side Roman stone safety balustrades on non-station pass-through gardens
        addBalustradeRun(-24.0, 4.5, -3.28, 4.5, GARDEN_FLOOR_Y, true, true, -7.5, -4.2);
        addBalustradeRun(3.28, 4.5, 24.0, 4.5, GARDEN_FLOOR_Y, true, true, -7.5, -4.2);
        addBalustradeRun(-24.0, 14.3, -3.28, 14.3, GARDEN_FLOOR_Y, true, true, -7.5, -4.2);
        addBalustradeRun(3.28, 14.3, 24.0, 14.3, GARDEN_FLOOR_Y, true, true, -7.5, -4.2);
      }
    } else {
      // Full continuous sunken Roman flagstone courtyard
      addSunkenFloorRect(-B, B, -B, B);
    }

    // Extend sunken travertine floor cleanly across all omitted-road bands & diagonal 2x2 quad corners!
    if (neighbors.north) addSunkenFloorRect(-B, B, -H, -B);
    if (neighbors.south) addSunkenFloorRect(-B, B, B, H);
    if (neighbors.west) {
      if (hasSubwayTracks) {
        addSunkenFloorRect(-H, -B, -B, 4.72);
        addSunkenFloorRect(-H, -B, 14.08, B);
        addBox(H - B, 1.38, 0.44, -(H + B) * 0.5, -6.695, 4.94, mats.romanTravertine, 12);
        addBox(H - B, 1.38, 0.44, -(H + B) * 0.5, -6.695, 13.86, mats.romanTravertine, 12);
        addBalustradeRun(-H + 0.35, 4.5, -B - 0.35, 4.5, GARDEN_FLOOR_Y, true, true, -7.5, -4.2);
        addBalustradeRun(-H + 0.35, 14.3, -B - 0.35, 14.3, GARDEN_FLOOR_Y, true, true, -7.5, -4.2);
      } else {
        addSunkenFloorRect(-H, -B, -B, B);
      }
    }
    if (neighbors.east) {
      if (hasSubwayTracks) {
        addSunkenFloorRect(B, H, -B, 4.72);
        addSunkenFloorRect(B, H, 14.08, B);
        addBox(H - B, 1.38, 0.44, (H + B) * 0.5, -6.695, 4.94, mats.romanTravertine, 12);
        addBox(H - B, 1.38, 0.44, (H + B) * 0.5, -6.695, 13.86, mats.romanTravertine, 12);
        addBalustradeRun(B + 0.35, 4.5, H - 0.35, 4.5, GARDEN_FLOOR_Y, true, true, -7.5, -4.2);
        addBalustradeRun(B + 0.35, 14.3, H - 0.35, 14.3, GARDEN_FLOOR_Y, true, true, -7.5, -4.2);
      } else {
        addSunkenFloorRect(B, H, -B, B);
      }
    }
    if (neighbors.nw) addSunkenFloorRect(-H, -B, -H, -B);
    if (neighbors.ne) addSunkenFloorRect(B, H, -H, -B);
    if (neighbors.sw) addSunkenFloorRect(-H, -B, B, H);
    if (neighbors.se) addSunkenFloorRect(B, H, B, H);

    // =========================================================================
    // 2. SUNKEN PERIMETER RETAINING WALLS + MONUMENTAL ROMAN STONE TUNNEL ARCHES
    // =========================================================================
    const wallBotY = -6.2;
    const WALL_TOP_Y = -0.004;
    const wallH = WALL_TOP_Y - wallBotY; // 6.196m
    const wallMidY = (wallBotY + WALL_TOP_Y) * 0.5;
    const WALL_CENTER = B + 0.36; // 24.86 (inner face flush at 24.50, outer face at 25.22)

    const buildRetainingWallSpans = (
      axis: 'x' | 'z',
      fixedCoord: number,
      inwardSign: 1 | -1,
      activeSpans: Array<[number, number]>,
      gaps: Array<[number, number]>,
      noMoldingRanges: Array<[number, number]> = []
    ) => {
      if (activeSpans.length === 0) return;

      // Merge contiguous active spans first
      const sortedActive = [...activeSpans].sort((a, b) => a[0] - b[0]);
      const mergedActive: Array<[number, number]> = [];
      for (const [a0, a1] of sortedActive) {
        if (mergedActive.length > 0 && a0 <= mergedActive[mergedActive.length - 1][1] + 0.05) {
          mergedActive[mergedActive.length - 1][1] = Math.max(
            mergedActive[mergedActive.length - 1][1],
            a1
          );
        } else {
          mergedActive.push([a0, a1]);
        }
      }

      // Subtract tunnel arch gaps from each active span
      const segs: Array<[number, number]> = [];
      const sortedGaps = [...gaps].sort((a, b) => a[0] - b[0]);
      for (const [a0, a1] of mergedActive) {
        let cur = a0;
        for (const [g0, g1] of sortedGaps) {
          if (g1 <= cur || g0 >= a1) continue;
          if (g0 > cur + 0.05) segs.push([cur, g0]);
          cur = Math.max(cur, g1);
        }
        if (a1 > cur + 0.05) segs.push([cur, a1]);
      }

      const pilH = WALL_TOP_Y - 0.32 - (GARDEN_FLOOR_Y + 0.54);
      const pilMidY = (GARDEN_FLOOR_Y + 0.54 + (WALL_TOP_Y - 0.32)) * 0.5;

      for (const [s0, s1] of segs) {
        const len = s1 - s0;
        const mid = (s0 + s1) * 0.5;

        if (axis === 'x') {
          addBox(len, wallH, 0.72, mid, wallMidY, fixedCoord, mats.romanTravertine, 14);
          colliders.push(
            localBoxToWorldAABB(cx, cz, 0, mid, fixedCoord, len * 0.5, 0.42, 0.02, -7.5)
          );
          pushStaticBoxCaster(staticCasters, cx, cz, 0, mid, wallMidY, fixedCoord, len, wallH, 0.72);
        } else {
          addBox(0.72, wallH, len, fixedCoord, wallMidY, mid, mats.romanTravertine, 14);
          colliders.push(
            localBoxToWorldAABB(cx, cz, 0, fixedCoord, mid, 0.42, len * 0.5, 0.02, -7.5)
          );
          pushStaticBoxCaster(staticCasters, cx, cz, 0, fixedCoord, wallMidY, mid, 0.72, wallH, len);
        }

        // Sub-divide interior decorative moldings cleanly inside each span (trimming corners & stairs)
        const clampStart = s0 <= -H + 0.05 ? s0 + 0.04 : s0 + 0.28;
        const clampEnd = s1 >= H - 0.05 ? s1 - 0.04 : s1 - 0.28;
        const mSpans: Array<[number, number]> = [];
        let mCur = clampStart;
        const sortedNoMold = [...noMoldingRanges].sort((a, b) => a[0] - b[0]);
        for (const [n0, n1] of sortedNoMold) {
          if (n0 > mCur + 0.25 && n0 < clampEnd) {
            mSpans.push([mCur, Math.min(n0, clampEnd)]);
          }
          mCur = Math.max(mCur, n1);
        }
        if (clampEnd > mCur + 0.25) {
          mSpans.push([mCur, clampEnd]);
        }

        for (const [m0, m1] of mSpans) {
          const mLen = m1 - m0;
          const mMid = (m0 + m1) * 0.5;
          if (axis === 'x') {
            addBox(mLen, 0.53, 0.22, mMid, GARDEN_FLOOR_Y + 0.275, fixedCoord + inwardSign * 0.47, mats.limestone, 12);
            addBox(mLen, 0.32, 0.28, mMid, WALL_TOP_Y - 0.16, fixedCoord + inwardSign * 0.5, mats.limestone, 12);
          } else {
            addBox(0.22, 0.53, mLen, fixedCoord + inwardSign * 0.47, GARDEN_FLOOR_Y + 0.275, mMid, mats.limestone, 12);
            addBox(0.28, 0.32, mLen, fixedCoord + inwardSign * 0.5, WALL_TOP_Y - 0.16, mMid, mats.limestone, 12);
          }
          const pilCount = Math.floor(mLen / 6.0);
          for (let p = 1; p < pilCount; p++) {
            const pc = m0 + (p / pilCount) * mLen;
            if (axis === 'x') {
              addBox(0.6, pilH, 0.2, pc, pilMidY, fixedCoord + inwardSign * 0.46, mats.limestone, 10);
            } else {
              addBox(0.2, pilH, 0.6, fixedCoord + inwardSign * 0.46, pilMidY, pc, mats.limestone, 10);
            }
          }
        }
      }
    };

    // Determine exact retaining-wall segments from the 3x3 cell mask (zero corner overlap!)
    const northWallSpans: Array<[number, number]> = [];
    if (neighbors.west && !neighbors.nw) northWallSpans.push([-H, -B]);
    if (!neighbors.north) northWallSpans.push([-B, B]);
    if (neighbors.east && !neighbors.ne) northWallSpans.push([B, H]);

    const southWallSpans: Array<[number, number]> = [];
    if (neighbors.west && !neighbors.sw) southWallSpans.push([-H, -B]);
    if (!neighbors.south) southWallSpans.push([-B, B]);
    if (neighbors.east && !neighbors.se) southWallSpans.push([B, H]);

    // West & East walls extend by 0.72 across exterior 90-degree corners (where neither neighbor merges) so corners seal cleanly without overlapping N/S walls;
    // on straight walls continuing across an omitted N/S road (!west/!east), they join seamlessly at ±B, while inner L-corners butt cleanly at ±(B + 0.72).
    const westWallSpans: Array<[number, number]> = [];
    if (neighbors.north && !neighbors.nw) {
      westWallSpans.push([-H, neighbors.west ? -(B + 0.72) : -B]);
    }
    if (!neighbors.west) {
      westWallSpans.push([
        neighbors.north ? -B : -(B + 0.72),
        neighbors.south ? B : B + 0.72,
      ]);
    }
    if (neighbors.south && !neighbors.sw) {
      westWallSpans.push([neighbors.west ? B + 0.72 : B, H]);
    }

    const eastWallSpans: Array<[number, number]> = [];
    if (neighbors.north && !neighbors.ne) {
      eastWallSpans.push([-H, neighbors.east ? -(B + 0.72) : -B]);
    }
    if (!neighbors.east) {
      eastWallSpans.push([
        neighbors.north ? -B : -(B + 0.72),
        neighbors.south ? B : B + 0.72,
      ]);
    }
    if (neighbors.south && !neighbors.se) {
      eastWallSpans.push([neighbors.east ? B + 0.72 : B, H]);
    }

    const northGaps: Array<[number, number]> = [];
    const southGaps: Array<[number, number]> = [];
    const westGaps: Array<[number, number]> = [];
    const eastGaps: Array<[number, number]> = [];

    const hasNorthNSTunnel = hasNSTunnel || isSubwayStation;
    const hasSouthNSTunnel = hasNSTunnel || (isSubwayStation && bz < 0);
    const hasSouthPedTunnel = isSubwayStation;
    const blockWestStair = hasNSTunnel || isSubwayStation;

    if (hasSubwayTracks) {
      if (!neighbors.west) westGaps.push([4.0, 14.8]);
      if (!neighbors.east) eastGaps.push([4.0, 14.8]);
    }
    if (hasNorthNSTunnel && !neighbors.north) {
      northGaps.push([-24.0, -18.0]);
    }
    if (hasSouthNSTunnel && !neighbors.south) {
      southGaps.push([-24.0, -18.0]);
    }
    if (hasNorthPedTunnel && !neighbors.north) {
      northGaps.push([2.4, 8.4]);
    }
    if (hasSouthPedTunnel && !neighbors.south) {
      southGaps.push([2.4, 8.4]);
    }

    buildRetainingWallSpans('x', -WALL_CENTER, 1, northWallSpans, northGaps, !neighbors.north ? [[-15.7, 0.1]] : []);
    buildRetainingWallSpans(
      'x',
      WALL_CENTER,
      -1,
      southWallSpans,
      southGaps,
      !neighbors.south ? (isSubwayStation ? [[-15.7, 0.1]] : [[3.2, 19.0]]) : []
    );
    buildRetainingWallSpans('z', -WALL_CENTER, 1, westWallSpans, westGaps, !neighbors.west && !blockWestStair ? [[-21.7, -5.9]] : []);
    buildRetainingWallSpans(
      'z',
      WALL_CENTER,
      -1,
      eastWallSpans,
      eastGaps,
      !neighbors.east ? (hasNSTunnel ? [[-21.7, -5.9], [5.9, 21.7]] : [[-21.7, -5.9]]) : []
    );

    // Build Twin Roman Stone Subway Tunnel Arches + Under-Street Tunnel Stubs (only on non-merged West/East walls!)
    if (hasSubwayTracks) {
      for (const side of [-1, 1] as const) {
        if ((side < 0 && neighbors.west) || (side > 0 && neighbors.east)) continue;
        const wallX = side * WALL_CENTER;
        const inward = -side;

        for (const trackZ of [6.7, 12.1]) {
          const spandrel = new THREE.Mesh(subwayArchSpandrelGeo, mats.romanTravertine);
          spandrel.rotation.y = Math.PI / 2;
          spandrel.position.set(wallX, 0, trackZ);
          spandrel.receiveShadow = true;
          stoneBakeGroup.add(spandrel);

          const archivolt = new THREE.Mesh(subwayArchivoltGeo, mats.limestone);
          archivolt.rotation.y = Math.PI / 2;
          archivolt.position.set(wallX + inward * 0.47, -3.0, trackZ);
          stoneBakeGroup.add(archivolt);

          addBox(0.28, 0.64, 0.56, wallX + inward * 0.54, -0.82, trackZ, mats.limestone, 6);
        }

        for (const pz of [4.15, 9.4, 14.65]) {
          const pw = pz === 9.4 ? 1.38 : 0.86;
          addBox(0.28, 4.24, pw, wallX + inward * 0.5, -5.26, pz, mats.romanTravertine, 10);
          addBox(0.36, 0.28, pw + 0.16, wallX + inward * 0.54, -3.0, pz, mats.limestone, 8);
        }
        addBox(0.34, 0.42, 11.1, wallX + inward * 0.53, WALL_TOP_Y - 0.21, 9.4, mats.limestone, 12);

        pushStaticBoxCaster(staticCasters, cx, cz, 0, wallX, -5.1, 4.15, 1.16, 4.6, 0.86);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, wallX, -5.1, 9.4, 1.16, 4.6, 1.38);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, wallX, -5.1, 14.65, 1.16, 4.6, 0.86);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, wallX, -0.5, 9.4, 1.16, 1.25, 11.4);

        const stubStart = B + 0.74;
        const stubLen = H - stubStart;
        const stubCenterX = side * (stubStart + stubLen * 0.5);
        addBox(stubLen, 0.45, 12.8, stubCenterX, -0.875, 9.4, mats.sootConcrete, 12);
        addBox(stubLen, 6.25, 0.45, stubCenterX, -4.225, 3.85, mats.sootConcrete, 12);
        addBox(stubLen, 6.25, 0.45, stubCenterX, -4.225, 14.95, mats.sootConcrete, 12);
        for (const colOff of [27.5, 32.5]) {
          const midCol = new THREE.Mesh(subMidColGeo, mats.rustedIron);
          midCol.position.set(side * colOff, -4.175, 9.4);
          stoneBakeGroup.add(midCol);
        }
        for (const wz of [4.16, 14.64]) {
          const shade = new THREE.Mesh(wallLampShadeGeo, mats.agedBrass);
          shade.position.set(side * 29.5, -2.72, wz);
          const bulb = new THREE.Mesh(wallLampBulbGeo, mats.windowWarmLit);
          bulb.position.set(side * 29.5, -2.86, wz);
          stoneBakeGroup.add(shade, bulb);
        }
        pushLightAnchor(
          lightAnchors,
          cx,
          cz,
          0,
          side * 29.0,
          -2.85,
          9.4,
          0xffb866,
          12,
          20,
          1.45,
          rng() * Math.PI * 2,
          true
        );
      }

      // =========================================================================
      // 2b. ROMAN FOOTBRIDGE OVER SUBWAY TRACKS (+ OUTDOOR GARDEN STATION CANOPIES)
      // =========================================================================
      const BRIDGE_DECK_Y = -1.85;
      const BRIDGE_SOFFIT_Y = BRIDGE_DECK_Y - 0.42; // -2.27
      if (isSubwayStation) {
        // Open-span Roman Station Overpass clearing BOTH full-length North & South boarding platforms (z=1.9..4.95 & 13.85..16.9)
        const pierH = BRIDGE_SOFFIT_Y - 0.01 - -7.38;
        const pierMidY = (-7.38 + (BRIDGE_SOFFIT_Y - 0.01)) * 0.5;
        // Center pier strictly between Track 0 & Track 1 at z = 9.4
        addBox(4.3, pierH, 0.78, 0, pierMidY, 9.4, mats.romanTravertine, 10);
        addBox(4.5, 0.28, 0.96, 0, -4.38, 9.4, mats.limestone, 8);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, 0, pierMidY, 9.4, 4.3, pierH, 0.78);

        // Twin back-of-platform limestone bridge piers (z = 1.65 & 17.15) leaving full 3.1m open boarding promenades beneath deck!
        for (const colX of [-1.85, 1.85]) {
          for (const colZ of [1.65, 17.15]) {
            const base = new THREE.Mesh(columnBaseGeo, mats.romanTravertine);
            base.position.set(colX, GARDEN_FLOOR_Y + 0.175, colZ);
            const shaft = new THREE.Mesh(columnShaftGeo, mats.limestone);
            shaft.position.set(colX, GARDEN_FLOOR_Y + 2.04, colZ);
            const cap = new THREE.Mesh(columnCapGeo, mats.romanTravertine);
            cap.position.set(colX, BRIDGE_SOFFIT_Y - 0.14, colZ);
            stoneBakeGroup.add(base, shaft, cap);
            colliders.push(
              localBoxToWorldAABB(cx, cz, 0, colX, colZ, 0.42, 0.42, BRIDGE_SOFFIT_Y, GARDEN_FLOOR_Y - 0.2)
            );
            pushStaticPrismCaster(staticCasters, romanColOccluder, cx, cz, 0, colX, GARDEN_FLOOR_Y + 1.9, colZ);
          }
        }

        // Elevated Overpass Deck spanning z = 1.4 .. 17.4 (3.73m clear headroom over platforms, 0.59m above train roofs)
        addBox(4.5, 0.42, 16.0, 0, BRIDGE_DECK_Y - 0.21, 9.4, mats.romanTravertine, 12);
        addBox(0.08, 0.14, 16.08, -2.29, BRIDGE_DECK_Y - 0.08, 9.4, mats.agedBrass, 10);
        addBox(0.08, 0.14, 16.08, 2.29, BRIDGE_DECK_Y - 0.08, 9.4, mats.agedBrass, 10);
        floors.push({ minX: -2.2, maxX: 2.2, minZ: 1.4, maxZ: 17.4, y: BRIDGE_DECK_Y });
        pushStaticBoxCaster(staticCasters, cx, cz, 0, 0, BRIDGE_DECK_Y - 0.21, 9.4, 4.5, 0.42, 16.0);
        pushRainShelterBox(
          rainShelters,
          cx,
          cz,
          0,
          0,
          9.4,
          2.25,
          8.0,
          GARDEN_FLOOR_Y - 0.5,
          BRIDGE_DECK_Y - 0.05
        );

        addBalustradeRun(-2.05, 1.65, -2.05, 17.15, BRIDGE_DECK_Y, true, true, -2.4, -0.3);
        addBalustradeRun(2.05, 1.65, 2.05, 17.15, BRIDGE_DECK_Y, true, true, -2.4, -0.3);

        // Station Overpass Stair Ramps set cleanly behind the platforms into the North & South gardens
        const stationBridgeRamps: Array<{ zLow: number; zHigh: number; dir: 1 | -1 }> = [
          { zLow: -4.2, zHigh: 1.4, dir: 1 },
          { zLow: 17.4, zHigh: 22.0, dir: -1 },
        ];
        for (const ramp of stationBridgeRamps) {
          const span = ramp.zHigh - ramp.zLow;
          const stepCount = 16;
          const stepD = span / stepCount;
          for (let s = 0; s < stepCount; s++) {
            const t = (s + 0.5) / stepCount;
            const elev = ramp.dir === 1 ? t : 1 - t;
            const sy = THREE.MathUtils.lerp(GARDEN_FLOOR_Y, BRIDGE_DECK_Y, elev);
            const sz = ramp.zLow + t * span;
            const stepH = Math.max(0.18, sy - (GARDEN_FLOOR_Y + 0.005));
            addBox(3.84, stepH, stepD - 0.002, 0, GARDEN_FLOOR_Y + 0.005 + stepH * 0.5, sz, mats.romanTravertine, 10);
          }
          const cheekZ0 = ramp.dir === 1 ? ramp.zLow : ramp.zLow + 0.02;
          const cheekZ1 = ramp.dir === 1 ? ramp.zHigh - 0.02 : ramp.zHigh;
          const cheekSpan = cheekZ1 - cheekZ0;
          const rampMidZ = (cheekZ0 + cheekZ1) * 0.5;
          const cheekH = 3.2;
          for (const sx of [-2.12, 2.12]) {
            addBox(0.34, cheekH, cheekSpan, sx, GARDEN_FLOOR_Y + 0.005 + cheekH * 0.5, rampMidZ, mats.romanTravertine, 10);
            colliders.push(
              localBoxToWorldAABB(cx, cz, 0, sx, rampMidZ, 0.22, cheekSpan * 0.5, BRIDGE_DECK_Y + 1.2, GARDEN_FLOOR_Y - 0.2)
            );
            pushStaticBoxCaster(staticCasters, cx, cz, 0, sx, GARDEN_FLOOR_Y + cheekH * 0.5, rampMidZ, 0.34, cheekH, cheekSpan);
          }
          stairs.push({
            minX: -2.0,
            maxX: 2.0,
            minZ: ramp.zLow,
            maxZ: ramp.zHigh,
            axis: 'z',
            dir: ramp.dir,
            yLow: GARDEN_FLOOR_Y,
            yHigh: BRIDGE_DECK_Y,
          });
        }

        for (const bxPos of [-2.05, 2.05]) {
          for (const bzPos of [1.65, 17.15]) {
            addBrazier(bxPos, BRIDGE_DECK_Y + 1.24, bzPos, bzPos === 1.65);
          }
        }

        // Illuminated IRT Garden Station Nameplates on Overpass Deck Sides & Platform Canopy Friezes
        const stationSignMat = mats.createSubwaySignMaterial(`${gardenName.toUpperCase()} · GARDEN`);
        const overpassSignGeo = new THREE.PlaneGeometry(5.2, 0.72);
        for (const sideX of [-1, 1] as const) {
          const ovSign = new THREE.Mesh(overpassSignGeo, stationSignMat);
          ovSign.position.set(sideX * 2.36, BRIDGE_DECK_Y - 0.22, 9.4);
          ovSign.rotation.y = sideX > 0 ? Math.PI / 2 : -Math.PI / 2;
          surfaceGroup.add(ovSign);
        }

        // Open-Air Classical Roman Colonnade Platform Shelters (North & South Platforms, West & East Wings)
        const canopySignGeo = new THREE.PlaneGeometry(4.4, 0.68);
        const canopyGlobeGeo = new THREE.SphereGeometry(0.18, 8, 8);
        const canopyStemGeo = new THREE.CylinderGeometry(0.035, 0.035, 0.42, 6);
        const platformConfigs = [
          { colZ: 1.45, canopyZ: 2.50, frontZ: 4.22, backZ: 0.78, benchZ: 1.05, slopeRot: -0.07, signZ: 4.30, signRot: 0, lampZ: 2.65 },
          { colZ: 17.35, canopyZ: 16.30, frontZ: 14.58, backZ: 18.02, benchZ: 17.75, slopeRot: 0.07, signZ: 14.50, signRot: Math.PI, lampZ: 16.15 },
        ];
        const wingRanges: Array<[number, number]> = [
          [-20.5, -4.5],
          [4.5, 20.5],
        ];
        for (const pf of platformConfigs) {
          for (const [wx0, wx1] of wingRanges) {
            const wLen = wx1 - wx0;
            const wMid = (wx0 + wx1) * 0.5;
            const colXs = [wx0 + 1.0, wMid, wx1 - 1.0];
            for (const colX of colXs) {
              const base = new THREE.Mesh(columnBaseGeo, mats.romanTravertine);
              base.position.set(colX, GARDEN_FLOOR_Y + 0.175, pf.colZ);
              const shaft = new THREE.Mesh(columnShaftGeo, mats.limestone);
              shaft.position.set(colX, GARDEN_FLOOR_Y + 2.095, pf.colZ);
              const cap = new THREE.Mesh(columnCapGeo, mats.romanTravertine);
              cap.position.set(colX, GARDEN_FLOOR_Y + 3.985, pf.colZ);
              stoneBakeGroup.add(base, shaft, cap);
              colliders.push(
                localBoxToWorldAABB(cx, cz, 0, colX, pf.colZ, 0.40, 0.40, GARDEN_FLOOR_Y + 4.3, GARDEN_FLOOR_Y - 0.2)
              );
              pushStaticPrismCaster(staticCasters, romanColOccluder, cx, cz, 0, colX, GARDEN_FLOOR_Y + 2.1, pf.colZ);
            }

            // Architrave beam over colonnade + sloped verdigris copper canopy roof + brass eaves
            addBox(wLen + 0.4, 0.34, 0.62, wMid, GARDEN_FLOOR_Y + 4.28, pf.colZ, mats.romanTravertine, 12);
            const roofMesh = new THREE.Mesh(
              regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(wLen + 0.6, 0.16, 3.36), wLen + 0.6, 0.16, 3.36, 10)),
              mats.verdigrisCopper
            );
            roofMesh.position.set(wMid, GARDEN_FLOOR_Y + 4.52, pf.canopyZ);
            roofMesh.rotation.x = pf.slopeRot;
            roofMesh.receiveShadow = true;
            stoneBakeGroup.add(roofMesh);
            addBox(wLen + 0.72, 0.16, 0.10, wMid, GARDEN_FLOOR_Y + 4.62, pf.frontZ, mats.agedBrass, 8);
            addBox(wLen + 0.72, 0.16, 0.10, wMid, GARDEN_FLOOR_Y + 4.38, pf.backZ, mats.agedBrass, 8);
            pushStaticBoxCaster(staticCasters, cx, cz, 0, wMid, GARDEN_FLOOR_Y + 4.50, pf.canopyZ, wLen + 0.6, 0.26, 3.36);
            pushRainShelterBox(
              rainShelters,
              cx,
              cz,
              0,
              wMid,
              pf.canopyZ,
              (wLen + 0.6) * 0.5,
              1.68,
              GARDEN_FLOOR_Y - 0.5,
              GARDEN_FLOOR_Y + 4.55
            );

            // Track-facing illuminated IRT station sign mounted cleanly under front brass fascia
            const pSign = new THREE.Mesh(canopySignGeo, stationSignMat);
            pSign.position.set(wMid, GARDEN_FLOOR_Y + 4.02, pf.signZ);
            pSign.rotation.y = pf.signRot;
            surfaceGroup.add(pSign);

            // Warm hanging brass platform globe lanterns + commuter benches tucked behind columns
            for (const lx of [wMid - 3.5, wMid + 3.5]) {
              const stem = new THREE.Mesh(canopyStemGeo, mats.agedBrass);
              stem.position.set(lx, GARDEN_FLOOR_Y + 4.22, pf.lampZ);
              const globe = new THREE.Mesh(canopyGlobeGeo, mats.windowWarmLit);
              globe.position.set(lx, GARDEN_FLOOR_Y + 3.92, pf.lampZ);
              stoneBakeGroup.add(stem, globe);
              addRomanBench(lx, GARDEN_FLOOR_Y, pf.benchZ, 0);
            }
            // Suspended under-canopy Red/Yellow connection directory plaque & platform direction sign
            const gardenConn = getGreenLineConnectionInfo(bx, bz);
            const isNorthPlat = pf.colZ < 9.4;
            const underSignZ = isNorthPlat ? 3.45 : 15.35;
            const connMat = mats.createGreenTransferSignMaterial(
              gardenConn.redText,
              gardenConn.yellowText
            );
            const dirMat = mats.createSubwaySignMaterial(
              isNorthPlat ? gardenConn.northDirLabel : gardenConn.southDirLabel
            );
            const connSignX = wMid < 0 ? -8.5 : 8.5;
            const dirSignX = wMid < 0 ? -16.5 : 16.5;
            const connBox = new THREE.Mesh(
              new THREE.BoxGeometry(4.4, 1.16, 0.16),
              connMat
            );
            connBox.position.set(connSignX, GARDEN_FLOOR_Y + 3.22, underSignZ);
            const dirBox = new THREE.Mesh(
              new THREE.BoxGeometry(3.8, 0.58, 0.14),
              dirMat
            );
            dirBox.position.set(dirSignX, GARDEN_FLOOR_Y + 3.45, underSignZ);
            surfaceGroup.add(connBox, dirBox);
            const rodGeoConn = new THREE.CylinderGeometry(0.03, 0.03, 0.84, 6);
            const rodGeoDir = new THREE.CylinderGeometry(0.03, 0.03, 0.92, 6);
            for (const rxOff of [-1.75, 1.75]) {
              const cRod = new THREE.Mesh(rodGeoConn, mats.agedBrass);
              cRod.position.set(connSignX + rxOff, GARDEN_FLOOR_Y + 4.18, underSignZ);
              surfaceGroup.add(cRod);
            }
            for (const rxOff of [-1.45, 1.45]) {
              const dRod = new THREE.Mesh(rodGeoDir, mats.agedBrass);
              dRod.position.set(dirSignX + rxOff, GARDEN_FLOOR_Y + 4.16, underSignZ);
              surfaceGroup.add(dRod);
            }
            pushLightAnchor(
              lightAnchors,
              cx,
              cz,
              0,
              wMid,
              GARDEN_FLOOR_Y + 3.65,
              pf.lampZ,
              0xffcb7e,
              5.0,
              22,
              1.45,
              rng() * Math.PI * 2,
              true,
              undefined,
              true
            );
          }
        }
        regTmp(canopyGlobeGeo);
        regTmp(canopyStemGeo);
      } else {
        // Non-station pass-through Roman arched footbridge
        for (const trackZ of [6.7, 12.1]) {
          const bSpandrel = new THREE.Mesh(bridgeArchSpandrelGeo, mats.romanTravertine);
          bSpandrel.rotation.y = Math.PI / 2;
          bSpandrel.position.set(0, 0, trackZ);
          bSpandrel.receiveShadow = true;
          stoneBakeGroup.add(bSpandrel);

          for (const sideX of [-1, 1] as const) {
            const bArchivolt = new THREE.Mesh(bridgeArchivoltGeo, mats.limestone);
            bArchivolt.rotation.y = Math.PI / 2;
            bArchivolt.position.set(sideX * 2.82, -4.4, trackZ);
            stoneBakeGroup.add(bArchivolt);
          }
        }
        const pierH = BRIDGE_SOFFIT_Y - 0.01 - -7.38;
        const pierMidY = (-7.38 + (BRIDGE_SOFFIT_Y - 0.01)) * 0.5;
        addBox(5.68, pierH, 0.8, 0, pierMidY, 9.4, mats.romanTravertine, 10);
        addBox(5.86, 0.28, 1.0, 0, -4.38, 9.4, mats.limestone, 8);
        addBox(5.68, pierH, 0.38, 0, pierMidY, 4.21, mats.romanTravertine, 10);
        addBox(5.68, pierH, 0.38, 0, pierMidY, 14.59, mats.romanTravertine, 10);

        addBox(5.84, 0.42, 10.6, 0, BRIDGE_DECK_Y - 0.21, 9.4, mats.romanTravertine, 12);
        floors.push({ minX: -2.8, maxX: 2.8, minZ: 4.1, maxZ: 14.7, y: BRIDGE_DECK_Y });

        pushStaticBoxCaster(staticCasters, cx, cz, 0, 0, pierMidY, 9.4, 5.68, pierH, 0.8);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, 0, BRIDGE_DECK_Y - 0.21, 9.4, 5.84, 0.42, 10.6);

        addBalustradeRun(-2.65, 4.4, -2.65, 14.4, BRIDGE_DECK_Y, true, true, -2.4, -0.3);
        addBalustradeRun(2.65, 4.4, 2.65, 14.4, BRIDGE_DECK_Y, true, true, -2.4, -0.3);

        const bridgeRamps: Array<{ zLow: number; zHigh: number; dir: 1 | -1 }> = [
          { zLow: -1.8, zHigh: 4.1, dir: 1 },
          { zLow: 14.7, zHigh: 19.2, dir: -1 },
        ];
        for (const ramp of bridgeRamps) {
          const span = ramp.zHigh - ramp.zLow;
          const stepCount = 16;
          const stepD = span / stepCount;
          for (let s = 0; s < stepCount; s++) {
            const t = (s + 0.5) / stepCount;
            const elev = ramp.dir === 1 ? t : 1 - t;
            const sy = THREE.MathUtils.lerp(GARDEN_FLOOR_Y, BRIDGE_DECK_Y, elev);
            const sz = ramp.zLow + t * span;
            const stepH = Math.max(0.18, sy - (GARDEN_FLOOR_Y + 0.005));
            addBox(5.04, stepH, stepD - 0.002, 0, GARDEN_FLOOR_Y + 0.005 + stepH * 0.5, sz, mats.romanTravertine, 10);
          }
          const cheekZ0 = ramp.dir === 1 ? ramp.zLow : ramp.zLow + 0.02;
          const cheekZ1 = ramp.dir === 1 ? ramp.zHigh - 0.02 : ramp.zHigh;
          const cheekSpan = cheekZ1 - cheekZ0;
          const rampMidZ = (cheekZ0 + cheekZ1) * 0.5;
          const cheekH = 3.2;
          for (const sx of [-2.72, 2.72]) {
            addBox(0.36, cheekH, cheekSpan, sx, GARDEN_FLOOR_Y + 0.005 + cheekH * 0.5, rampMidZ, mats.romanTravertine, 10);
            colliders.push(
              localBoxToWorldAABB(cx, cz, 0, sx, rampMidZ, 0.24, cheekSpan * 0.5, BRIDGE_DECK_Y + 1.2, GARDEN_FLOOR_Y - 0.2)
            );
            pushStaticBoxCaster(staticCasters, cx, cz, 0, sx, GARDEN_FLOOR_Y + cheekH * 0.5, rampMidZ, 0.36, cheekH, cheekSpan);
          }
          stairs.push({
            minX: -2.6,
            maxX: 2.6,
            minZ: ramp.zLow,
            maxZ: ramp.zHigh,
            axis: 'z',
            dir: ramp.dir,
            yLow: GARDEN_FLOOR_Y,
            yHigh: BRIDGE_DECK_Y,
          });
        }

        for (const bxPos of [-2.65, 2.65]) {
          for (const bzPos of [4.4, 14.4]) {
            addBrazier(bxPos, BRIDGE_DECK_Y + 1.24, bzPos, bzPos === 4.4);
          }
        }
      }
    }

    // Helper: builds a carved Roman Stone Pedestrian Tunnel Arch + enclosed tiled under-street stub
    const buildPedestrianTunnelPortal = (
      portalX: number,
      wallSide: -1 | 1,
      corridorWidth: number
    ) => {
      const wallZ = wallSide * WALL_CENTER;
      const inward = -wallSide;

      const spandrel = new THREE.Mesh(pedArchSpandrelGeo, mats.romanTravertine);
      spandrel.position.set(portalX, 0, wallZ);
      spandrel.receiveShadow = true;
      stoneBakeGroup.add(spandrel);

      const archivolt = new THREE.Mesh(pedArchivoltGeo, mats.limestone);
      archivolt.position.set(portalX, -3.95, wallZ + inward * 0.47);
      stoneBakeGroup.add(archivolt);

      addBox(0.52, 0.62, 0.28, portalX, -1.82, wallZ + inward * 0.54, mats.limestone, 6);
      for (const pxOff of [-2.35, 2.35]) {
        addBox(0.84, 2.02, 0.28, portalX + pxOff, -4.98, wallZ + inward * 0.5, mats.romanTravertine, 10);
        addBox(0.96, 0.26, 0.36, portalX + pxOff, -3.95, wallZ + inward * 0.54, mats.limestone, 8);
        colliders.push(
          localBoxToWorldAABB(cx, cz, 0, portalX + pxOff, wallZ, 0.45, 0.58, 0.02, -7.5)
        );
        pushStaticBoxCaster(staticCasters, cx, cz, 0, portalX + pxOff, -3.95, wallZ, 0.84, 4.4, 1.14);
      }
      addBox(5.96, 0.42, 0.34, portalX, WALL_TOP_Y - 0.21, wallZ + inward * 0.53, mats.limestone, 12);
      pushStaticBoxCaster(staticCasters, cx, cz, 0, portalX, -1.0, wallZ, 6.0, 2.1, 1.1);

      const stubEdge = B + 0.74;
      const stubZ0 = wallSide < 0 ? -H : stubEdge;
      const stubZ1 = wallSide < 0 ? -stubEdge : H;
      const stubLen = stubZ1 - stubZ0;
      const stubMidZ = (stubZ0 + stubZ1) * 0.5;
      const halfW = corridorWidth * 0.5;

      addBox(corridorWidth + 0.2, 0.24, stubLen, portalX, GARDEN_FLOOR_Y - 0.12, stubMidZ, mats.subwayFloor, 14);
      addBox(0.36, 4.1, stubLen, portalX - halfW - 0.16, -3.95, stubMidZ, mats.subwayTileWall, 14);
      addBox(0.36, 4.1, stubLen, portalX + halfW + 0.16, -3.95, stubMidZ, mats.subwayTileWall, 14);
      addBox(corridorWidth + 0.6, 0.45, stubLen, portalX, -1.775, stubMidZ, mats.sootConcrete, 12);

      const bulb = new THREE.Mesh(pedBulbGeo, mats.windowWarmLit);
      bulb.position.set(portalX, -2.14, stubMidZ);
      stoneBakeGroup.add(bulb);
      pushLightAnchor(
        lightAnchors,
        cx,
        cz,
        0,
        portalX,
        -2.25,
        stubMidZ,
        0xffc978,
        14,
        18,
        1.5,
        rng() * Math.PI * 2,
        true
      );
      addBrazier(portalX + (portalX < 0 ? 2.55 : -2.55), GARDEN_FLOOR_Y, wallZ + inward * 1.15, true);

      colliders.push(
        localBoxToWorldAABB(cx, cz, 0, portalX - halfW - 0.18, stubMidZ, 0.25, stubLen * 0.5, -1.5, -7.5),
        localBoxToWorldAABB(cx, cz, 0, portalX + halfW + 0.18, stubMidZ, 0.25, stubLen * 0.5, -1.5, -7.5)
      );
    };

    if (hasNorthNSTunnel && !neighbors.north) {
      buildPedestrianTunnelPortal(-21.0, -1, 4.0);
    }
    if (hasSouthNSTunnel && !neighbors.south) {
      buildPedestrianTunnelPortal(-21.0, 1, 4.0);
    }
    if (hasNorthPedTunnel && !neighbors.north) {
      buildPedestrianTunnelPortal(5.4, -1, 4.4);
    }
    if (hasSouthPedTunnel && !neighbors.south) {
      buildPedestrianTunnelPortal(5.4, 1, 4.4);
    }

    // =========================================================================
    // 3. PERIMETER GRAND STONE STAIRS (built only on street-bordered edges!)
    // =========================================================================
    type PerimeterStairSpec = {
      wall: 'north' | 'south' | 'east' | 'west';
      landMinX: number;
      landMaxX: number;
      landMinZ: number;
      landMaxZ: number;
      flight: HotelStairFlight;
    };

    const stairSpecs: PerimeterStairSpec[] = [];
    if (!neighbors.north) {
      stairSpecs.push({
        wall: 'north',
        landMinX: -15.5,
        landMaxX: -12.1,
        landMinZ: -B,
        landMaxZ: -21.1,
        flight: {
          minX: -12.1,
          maxX: -0.1,
          minZ: -B,
          maxZ: -21.1,
          axis: 'x',
          dir: -1,
          yLow: GARDEN_FLOOR_Y,
          yHigh: RIM_Y,
        },
      });
    }
    if (!neighbors.south) {
      if (isSubwayStation) {
        // Placed east of the South East pedestrian tunnel (x = 5.4) so it stays clear of both the tunnel portal and central overpass stair
        stairSpecs.push({
          wall: 'south',
          landMinX: 19.6,
          landMaxX: 23.0,
          landMinZ: 21.1,
          landMaxZ: B,
          flight: {
            minX: 9.4,
            maxX: 19.6,
            minZ: 21.1,
            maxZ: B,
            axis: 'x',
            dir: 1,
            yLow: GARDEN_FLOOR_Y,
            yHigh: RIM_Y,
          },
        });
      } else {
        stairSpecs.push({
          wall: 'south',
          landMinX: 15.4,
          landMaxX: 18.8,
          landMinZ: 21.1,
          landMaxZ: B,
          flight: {
            minX: 3.4,
            maxX: 15.4,
            minZ: 21.1,
            maxZ: B,
            axis: 'x',
            dir: 1,
            yLow: GARDEN_FLOOR_Y,
            yHigh: RIM_Y,
          },
        });
      }
    }
    if (!neighbors.east) {
      stairSpecs.push({
        wall: 'east',
        landMinX: 21.1,
        landMaxX: B,
        landMinZ: -21.5,
        landMaxZ: -18.1,
        flight: {
          minX: 21.1,
          maxX: B,
          minZ: -18.1,
          maxZ: -6.1,
          axis: 'z',
          dir: -1,
          yLow: GARDEN_FLOOR_Y,
          yHigh: RIM_Y,
        },
      });
      if (hasNSTunnel) {
        stairSpecs.push({
          wall: 'east',
          landMinX: 21.1,
          landMaxX: B,
          landMinZ: 18.1,
          landMaxZ: 21.5,
          flight: {
            minX: 21.1,
            maxX: B,
            minZ: 6.1,
            maxZ: 18.1,
            axis: 'z',
            dir: 1,
            yLow: GARDEN_FLOOR_Y,
            yHigh: RIM_Y,
          },
        });
      }
    }
    if (!neighbors.west && !blockWestStair) {
      stairSpecs.push({
        wall: 'west',
        landMinX: -B,
        landMaxX: -21.1,
        landMinZ: -21.5,
        landMaxZ: -18.1,
        flight: {
          minX: -B,
          maxX: -21.1,
          minZ: -18.1,
          maxZ: -6.1,
          axis: 'z',
          dir: -1,
          yLow: GARDEN_FLOOR_Y,
          yHigh: RIM_Y,
        },
      });
    }

    const rimOpenings: Record<'north' | 'south' | 'east' | 'west', Array<[number, number]>> = {
      north: [],
      south: [],
      east: [],
      west: [],
    };
    const RIM_BAL_COORD = B + 0.27; // 24.77 — sits squarely on the sidewalk rim (24.50..29.00)

    for (const sp of stairSpecs) {
      const fl = sp.flight;
      const lw = sp.landMaxX - sp.landMinX;
      const ld = sp.landMaxZ - sp.landMinZ;
      const lcx = (sp.landMinX + sp.landMaxX) * 0.5;
      const lcz = (sp.landMinZ + sp.landMaxZ) * 0.5;

      const pierW = sp.wall === 'east' || sp.wall === 'west' ? lw - 0.02 : lw;
      const pierD = sp.wall === 'north' || sp.wall === 'south' ? ld - 0.02 : ld;
      const pierCx = sp.wall === 'east' ? lcx - 0.01 : sp.wall === 'west' ? lcx + 0.01 : lcx;
      const pierCz = sp.wall === 'south' ? lcz - 0.01 : sp.wall === 'north' ? lcz + 0.01 : lcz;
      // Lower pier stops at y = 0.0 (recessed 2cm from retaining wall to prevent coplanar z-fighting);
      // flush full-width top slab (y = 0.0 .. RIM_Y) meets the sidewalk edge at ±B with zero visual gap.
      const lowerPierH = 0.0 - (GARDEN_FLOOR_Y + 0.005);
      addBox(pierW, lowerPierH, pierD, pierCx, GARDEN_FLOOR_Y + 0.005 + lowerPierH * 0.5, pierCz, mats.romanTravertine, 12);
      addBox(lw, RIM_Y, ld, lcx, RIM_Y * 0.5, lcz, mats.romanTravertine, 12);
      floors.push({
        minX: sp.landMinX,
        maxX: sp.landMaxX,
        minZ: sp.landMinZ,
        maxZ: sp.landMaxZ,
        y: RIM_Y,
      });
      pushStaticBoxCaster(staticCasters, cx, cz, 0, lcx, (RIM_Y + GARDEN_FLOOR_Y) * 0.5, lcz, lw, RIM_Y - GARDEN_FLOOR_Y, ld);
      colliders.push(localBoxToWorldAABB(cx, cz, 0, lcx, lcz, lw * 0.5, ld * 0.5, -0.35, -6.5));

      const stepCount = 24;
      const span = fl.axis === 'x' ? fl.maxX - fl.minX : fl.maxZ - fl.minZ;
      const stepRun = span / stepCount;
      for (let i = 0; i < stepCount; i++) {
        const t = (i + 0.5) / stepCount;
        const elev = fl.dir === 1 ? t : 1 - t;
        const topY = THREE.MathUtils.lerp(fl.yLow, fl.yHigh, elev);
        const h = Math.max(0.24, topY - (GARDEN_FLOOR_Y + 0.005));
        const py = GARDEN_FLOOR_Y + 0.005 + h * 0.5;
        if (fl.axis === 'x') {
          const sx = fl.minX + t * span;
          const czStep = (fl.minZ + fl.maxZ) * 0.5 + (sp.wall === 'north' ? -0.06 : 0.06);
          addBox(stepRun - 0.002, h, fl.maxZ - fl.minZ - 0.2, sx, py, czStep, mats.romanTravertine, 10);
        } else {
          const sz = fl.minZ + t * span;
          const cxStep = (fl.minX + fl.maxX) * 0.5 + (sp.wall === 'west' ? -0.06 : 0.06);
          addBox(fl.maxX - fl.minX - 0.2, h, stepRun - 0.002, cxStep, py, sz, mats.romanTravertine, 10);
        }
      }
      stairs.push(fl);

      const cheekH = 3.8;
      const cheekMidY = GARDEN_FLOOR_Y + 0.005 + cheekH * 0.5;
      if (sp.wall === 'north') {
        rimOpenings.north.push([sp.landMinX, sp.landMaxX]);
        addBalustradeRun(sp.landMinX, -21.1, sp.landMaxX, -21.1, RIM_Y, true, true, -6.2, RIM_Y + 1.3);
        addBalustradeRun(sp.landMinX, -RIM_BAL_COORD, sp.landMinX, -21.1, RIM_Y, true, true, -6.2, RIM_Y + 1.3);
        const cheekMidX = (fl.minX + fl.maxX) * 0.5 + 0.14;
        addBox(span - 0.28, cheekH, 0.34, cheekMidX, cheekMidY, -21.04, mats.romanTravertine, 10);
        colliders.push(localBoxToWorldAABB(cx, cz, 0, cheekMidX, -21.04, span * 0.5, 0.24, RIM_Y + 0.8, -6.4));
        pushStaticBoxCaster(staticCasters, cx, cz, 0, cheekMidX, cheekMidY, -21.04, span, cheekH, 0.34);
        addBrazier(fl.maxX + 0.45, GARDEN_FLOOR_Y, -21.04, true);
      } else if (sp.wall === 'south') {
        rimOpenings.south.push([sp.landMinX, sp.landMaxX]);
        addBalustradeRun(sp.landMinX, 21.1, sp.landMaxX, 21.1, RIM_Y, true, true, -6.2, RIM_Y + 1.3);
        const backX = fl.dir === 1 ? sp.landMaxX : sp.landMinX;
        addBalustradeRun(backX, 21.1, backX, RIM_BAL_COORD, RIM_Y, true, true, -6.2, RIM_Y + 1.3);
        const cheekMidX = (fl.minX + fl.maxX) * 0.5 + (fl.dir === 1 ? -0.14 : 0.14);
        addBox(span - 0.28, cheekH, 0.34, cheekMidX, cheekMidY, 21.04, mats.romanTravertine, 10);
        colliders.push(localBoxToWorldAABB(cx, cz, 0, cheekMidX, 21.04, span * 0.5, 0.24, RIM_Y + 0.8, -6.4));
        pushStaticBoxCaster(staticCasters, cx, cz, 0, cheekMidX, cheekMidY, 21.04, span, cheekH, 0.34);
        addBrazier(fl.dir === 1 ? fl.minX - 0.45 : fl.maxX + 0.45, GARDEN_FLOOR_Y, 21.04, true);
      } else if (sp.wall === 'east') {
        rimOpenings.east.push([sp.landMinZ, sp.landMaxZ]);
        addBalustradeRun(21.1, sp.landMinZ, 21.1, sp.landMaxZ, RIM_Y, true, true, -6.2, RIM_Y + 1.3);
        const backZ = fl.dir === -1 ? sp.landMinZ : sp.landMaxZ;
        addBalustradeRun(21.1, backZ, RIM_BAL_COORD, backZ, RIM_Y, true, true, -6.2, RIM_Y + 1.3);
        const cheekMidZ = (fl.minZ + fl.maxZ) * 0.5 + (fl.dir === -1 ? 0.14 : -0.14);
        addBox(0.34, cheekH, span - 0.28, 21.04, cheekMidY, cheekMidZ, mats.romanTravertine, 10);
        colliders.push(localBoxToWorldAABB(cx, cz, 0, 21.04, cheekMidZ, 0.24, span * 0.5, RIM_Y + 0.8, -6.4));
        pushStaticBoxCaster(staticCasters, cx, cz, 0, 21.04, cheekMidY, cheekMidZ, 0.34, cheekH, span);
        const footZ = fl.dir === -1 ? fl.maxZ + 0.45 : fl.minZ - 0.45;
        addBrazier(21.04, GARDEN_FLOOR_Y, footZ, false);
      } else {
        rimOpenings.west.push([sp.landMinZ, sp.landMaxZ]);
        addBalustradeRun(-21.1, sp.landMinZ, -21.1, sp.landMaxZ, RIM_Y, true, true, -6.2, RIM_Y + 1.3);
        addBalustradeRun(-RIM_BAL_COORD, sp.landMinZ, -21.1, sp.landMinZ, RIM_Y, true, true, -6.2, RIM_Y + 1.3);
        const cheekMidZ = (fl.minZ + fl.maxZ) * 0.5 + 0.14;
        addBox(0.34, cheekH, span - 0.28, -21.04, cheekMidY, cheekMidZ, mats.romanTravertine, 10);
        colliders.push(localBoxToWorldAABB(cx, cz, 0, -21.04, cheekMidZ, 0.24, span * 0.5, RIM_Y + 0.8, -6.4));
        pushStaticBoxCaster(staticCasters, cx, cz, 0, -21.04, cheekMidY, cheekMidZ, 0.34, cheekH, span);
        addBrazier(-21.04, GARDEN_FLOOR_Y, fl.maxZ + 0.45, false);
      }
    }

    // Upper Perimeter Balustrade following exact 3x3 cell mask (extends seamlessly to ±35 across omitted roads!)
    const buildRimBalustradeSpans = (
      axis: 'x' | 'z',
      fixedCoord: number,
      activeSpans: Array<[number, number]>,
      openings: Array<[number, number]>
    ) => {
      if (activeSpans.length === 0) return;
      const sortedActive = [...activeSpans].sort((a, b) => a[0] - b[0]);
      const mergedActive: Array<[number, number]> = [];
      for (const [a0, a1] of sortedActive) {
        if (mergedActive.length > 0 && a0 <= mergedActive[mergedActive.length - 1][1] + 0.05) {
          mergedActive[mergedActive.length - 1][1] = Math.max(
            mergedActive[mergedActive.length - 1][1],
            a1
          );
        } else {
          mergedActive.push([a0, a1]);
        }
      }
      const sortedOpen = [...openings].sort((a, b) => a[0] - b[0]);
      for (const [a0, a1] of mergedActive) {
        let cur = a0;
        for (const [o0, o1] of sortedOpen) {
          if (o1 <= cur || o0 >= a1) continue;
          if (o0 > cur + 0.2) {
            const skipStart = cur <= -H + 0.05;
            if (axis === 'x') {
              addBalustradeRun(cur, fixedCoord, o0, fixedCoord, RIM_Y, true, true, 0.05, 1.5, skipStart, false);
            } else {
              addBalustradeRun(fixedCoord, cur, fixedCoord, o0, RIM_Y, true, true, 0.05, 1.5, skipStart, false);
            }
          }
          cur = Math.max(cur, o1);
        }
        if (a1 > cur + 0.2) {
          const skipStart = cur <= -H + 0.05;
          const skipEnd = a1 >= H - 0.05;
          if (axis === 'x') {
            addBalustradeRun(cur, fixedCoord, a1, fixedCoord, RIM_Y, true, true, 0.05, 1.5, skipStart, skipEnd);
          } else {
            addBalustradeRun(fixedCoord, cur, fixedCoord, a1, RIM_Y, true, true, 0.05, 1.5, skipStart, skipEnd);
          }
        }
      }
    };

    const northBalSpans: Array<[number, number]> = [];
    if (neighbors.west && !neighbors.nw) northBalSpans.push([-H, -RIM_BAL_COORD]);
    if (!neighbors.north) northBalSpans.push([-RIM_BAL_COORD, RIM_BAL_COORD]);
    if (neighbors.east && !neighbors.ne) northBalSpans.push([RIM_BAL_COORD, H]);

    const southBalSpans: Array<[number, number]> = [];
    if (neighbors.west && !neighbors.sw) southBalSpans.push([-H, -RIM_BAL_COORD]);
    if (!neighbors.south) southBalSpans.push([-RIM_BAL_COORD, RIM_BAL_COORD]);
    if (neighbors.east && !neighbors.se) southBalSpans.push([RIM_BAL_COORD, H]);

    const westBalSpans: Array<[number, number]> = [];
    if (neighbors.north && !neighbors.nw) westBalSpans.push([-H, -RIM_BAL_COORD]);
    if (!neighbors.west) westBalSpans.push([-RIM_BAL_COORD, RIM_BAL_COORD]);
    if (neighbors.south && !neighbors.sw) westBalSpans.push([RIM_BAL_COORD, H]);

    const eastBalSpans: Array<[number, number]> = [];
    if (neighbors.north && !neighbors.ne) eastBalSpans.push([-H, -RIM_BAL_COORD]);
    if (!neighbors.east) eastBalSpans.push([-RIM_BAL_COORD, RIM_BAL_COORD]);
    if (neighbors.south && !neighbors.se) eastBalSpans.push([RIM_BAL_COORD, H]);

    // Ensure rim balustrades (stone fences) NEVER cross West Rail tracks, Track 2 turnout, or siding decks!
    const wrNorth = getWestRailClearanceXBounds(cz - RIM_BAL_COORD, 0.35);
    if (wrNorth) {
      rimOpenings.north.push([wrNorth.minX - cx, wrNorth.maxX - cx]);
    }
    const wrSouth = getWestRailClearanceXBounds(cz + RIM_BAL_COORD, 0.35);
    if (wrSouth) {
      rimOpenings.south.push([wrSouth.minX - cx, wrSouth.maxX - cx]);
    }

    buildRimBalustradeSpans('x', -RIM_BAL_COORD, northBalSpans, rimOpenings.north);
    buildRimBalustradeSpans('x', RIM_BAL_COORD, southBalSpans, rimOpenings.south);
    buildRimBalustradeSpans('z', -RIM_BAL_COORD, westBalSpans, rimOpenings.west);
    buildRimBalustradeSpans('z', RIM_BAL_COORD, eastBalSpans, rimOpenings.east);

    // =========================================================================
    // 4. CLASSICAL ROMAN GARDEN LANDSCAPING + EXPANDED MERGED-ROAD GARDENS & STATUES
    // =========================================================================
    const addParterreBed = (
      bxMin: number,
      bxMax: number,
      bzMin: number,
      bzMax: number,
      withCypresses = true
    ) => {
      const w = bxMax - bxMin;
      const d = bzMax - bzMin;
      if (w < 2.2 || d < 2.2) return;
      const mx = (bxMin + bxMax) * 0.5;
      const mz = (bzMin + bzMax) * 0.5;
      addBox(w, 0.24, 0.34, mx, GARDEN_FLOOR_Y + 0.125, bzMin + 0.17, mats.romanTravertine, 8);
      addBox(w, 0.24, 0.34, mx, GARDEN_FLOOR_Y + 0.125, bzMax - 0.17, mats.romanTravertine, 8);
      addBox(0.34, 0.24, d - 0.684, bxMin + 0.17, GARDEN_FLOOR_Y + 0.125, mz, mats.romanTravertine, 8);
      addBox(0.34, 0.24, d - 0.684, bxMax - 0.17, GARDEN_FLOOR_Y + 0.125, mz, mats.romanTravertine, 8);
      addBox(w - 0.7, 0.16, d - 0.7, mx, GARDEN_FLOOR_Y + 0.085, mz, mats.gardenGrass, 8);
      if (w >= 4.0 && d >= 3.2) {
        addBox(w - 1.5, 0.68, 0.52, mx, GARDEN_FLOOR_Y + 0.425, bzMin + 0.95, mats.cypressFoliage, 6);
        addBox(w - 1.5, 0.68, 0.52, mx, GARDEN_FLOOR_Y + 0.425, bzMax - 0.95, mats.cypressFoliage, 6);
        addBox(0.52, 0.68, d - 2.44, bxMin + 0.95, GARDEN_FLOOR_Y + 0.425, mz, mats.cypressFoliage, 6);
        addBox(0.52, 0.68, d - 2.44, bxMax - 0.95, GARDEN_FLOOR_Y + 0.425, mz, mats.cypressFoliage, 6);
      }
      if (withCypresses) {
        if (w >= 5.5 && d >= 5.5) {
          addCypress(bxMin + 1.45, GARDEN_FLOOR_Y + 0.12, bzMin + 1.45, 0.96);
          addCypress(bxMax - 1.45, GARDEN_FLOOR_Y + 0.12, bzMax - 1.45, 1.05);
          addCypress(bxMin + 1.45, GARDEN_FLOOR_Y + 0.12, bzMax - 1.45, 0.88);
          addCypress(bxMax - 1.45, GARDEN_FLOOR_Y + 0.12, bzMin + 1.45, 0.92);
        } else {
          addCypress(mx - w * 0.28, GARDEN_FLOOR_Y + 0.12, mz, 0.95);
          addCypress(mx + w * 0.28, GARDEN_FLOOR_Y + 0.12, mz, 0.88);
        }
      }
      addRomanUrn(bxMin + 0.25, GARDEN_FLOOR_Y + 0.24, bzMin + 0.25);
      addRomanUrn(bxMax - 0.25, GARDEN_FLOOR_Y + 0.24, bzMax - 0.25);
    };

    const addReflectingPool = (
      pxMin: number,
      pxMax: number,
      pzMin: number,
      pzMax: number,
      withCenterFountain: boolean,
      integrateMonorailColumn = false
    ) => {
      const w = pxMax - pxMin;
      const d = pzMax - pzMin;
      const mx = (pxMin + pxMax) * 0.5;
      const mz = (pzMin + pzMax) * 0.5;
      addBox(w, 0.66, 0.56, mx, GARDEN_FLOOR_Y + 0.335, pzMin + 0.28, mats.romanTravertine, 10);
      addBox(w, 0.66, 0.56, mx, GARDEN_FLOOR_Y + 0.335, pzMax - 0.28, mats.romanTravertine, 10);
      addBox(0.56, 0.66, d - 1.124, pxMin + 0.28, GARDEN_FLOOR_Y + 0.335, mz, mats.romanTravertine, 10);
      addBox(0.56, 0.66, d - 1.124, pxMax - 0.28, GARDEN_FLOOR_Y + 0.335, mz, mats.romanTravertine, 10);
      addBox(w - 1.14, 0.1, d - 1.14, mx, GARDEN_FLOOR_Y + 0.085, mz, mats.sootConcrete, 10);

      const waterGeo = new THREE.PlaneGeometry(w - 1.06, d - 1.06);
      waterGeo.rotateX(-Math.PI / 2);
      const waterMesh = new THREE.Mesh(waterGeo, mats.fountainWater);
      waterMesh.position.set(mx, GARDEN_FLOOR_Y + 0.52, mz);
      surfaceGroup.add(waterMesh);

      colliders.push(
        localBoxToWorldAABB(cx, cz, 0, mx, mz, w * 0.5, d * 0.5, GARDEN_FLOOR_Y + 0.85, GARDEN_FLOOR_Y - 0.2)
      );

      if (withCenterFountain && integrateMonorailColumn) {
        // Wide 3-tier integrated classical fountain wrapping the central monorail marble plinth & fluted shaft
        const drum = new THREE.Mesh(colFountainDrumGeo, mats.romanTravertine);
        drum.position.set(mx, GARDEN_FLOOR_Y + 0.52, mz);
        const lowerBowl = new THREE.Mesh(colFountainLowerBowlGeo, mats.limestone);
        lowerBowl.position.set(mx, GARDEN_FLOOR_Y + 1.11, mz);
        const lowerRim = new THREE.Mesh(colFountainLowerRimGeo, mats.romanTravertine);
        lowerRim.position.set(mx, GARDEN_FLOOR_Y + 1.32, mz);
        const lowerWater = new THREE.Mesh(colFountainLowerWaterGeo, mats.fountainWater);
        lowerWater.position.set(mx, GARDEN_FLOOR_Y + 1.33, mz);
        surfaceGroup.add(lowerWater);

        const corbel = new THREE.Mesh(colFountainUpperCorbelGeo, mats.romanTravertine);
        corbel.position.set(mx, GARDEN_FLOOR_Y + 2.28, mz);
        const upperBowl = new THREE.Mesh(colFountainUpperBowlGeo, mats.limestone);
        upperBowl.position.set(mx, GARDEN_FLOOR_Y + 2.54, mz);
        const upperRim = new THREE.Mesh(colFountainUpperRimGeo, mats.romanTravertine);
        upperRim.position.set(mx, GARDEN_FLOOR_Y + 2.72, mz);
        const upperWater = new THREE.Mesh(colFountainUpperWaterGeo, mats.fountainWater);
        upperWater.position.set(mx, GARDEN_FLOOR_Y + 2.73, mz);
        surfaceGroup.add(upperWater);

        const shaftCollar = new THREE.Mesh(colFountainShaftCollarGeo, mats.agedBrass);
        shaftCollar.position.set(mx, GARDEN_FLOOR_Y + 2.74, mz);
        const spoutBand = new THREE.Mesh(colFountainSpoutBandGeo, mats.agedBrass);
        spoutBand.position.set(mx, GARDEN_FLOOR_Y + 3.25, mz);

        stoneBakeGroup.add(
          drum,
          lowerBowl,
          lowerRim,
          corbel,
          upperBowl,
          upperRim,
          shaftCollar,
          spoutBand
        );

        for (let k = 0; k < 8; k++) {
          const ang = (k / 8) * Math.PI * 2;
          const lowerSpout = new THREE.Mesh(colFountainLowerSpoutGeo, mats.agedBrass);
          lowerSpout.position.set(mx + Math.cos(ang) * 3.04, GARDEN_FLOOR_Y + 1.32, mz + Math.sin(ang) * 3.04);
          lowerSpout.rotation.y = -ang;
          const upperSpout = new THREE.Mesh(colFountainUpperSpoutGeo, mats.agedBrass);
          upperSpout.position.set(mx + Math.cos(ang) * 0.9, GARDEN_FLOOR_Y + 3.25, mz + Math.sin(ang) * 0.9);
          upperSpout.rotation.y = -ang;
          stoneBakeGroup.add(lowerSpout, upperSpout);
        }

        const spray = fountainParticles.createFountainPoints('garden_column');
        spray.position.set(mx, GARDEN_FLOOR_Y, mz);
        surfaceGroup.add(spray);

        pushStaticPrismCaster(staticCasters, colFountainOccluder, cx, cz, 0, mx, GARDEN_FLOOR_Y + 1.35, mz);
        pushLightAnchor(
          lightAnchors,
          cx,
          cz,
          0,
          mx - 1.65,
          GARDEN_FLOOR_Y + 2.95,
          mz + 1.65,
          0x9fd2ff,
          14,
          20,
          1.55,
          rng() * Math.PI * 2,
          false
        );
      } else if (withCenterFountain) {
        const ped = new THREE.Mesh(fountainPedGeo, mats.romanTravertine);
        ped.position.set(mx, GARDEN_FLOOR_Y + 0.72, mz);
        const bowl1 = new THREE.Mesh(fountainBowlGeo, mats.limestone);
        bowl1.position.set(mx, GARDEN_FLOOR_Y + 1.48, mz);
        const ped2 = new THREE.Mesh(brazierStemGeo, mats.romanTravertine);
        ped2.position.set(mx, GARDEN_FLOOR_Y + 2.05, mz);
        const bowl2 = new THREE.Mesh(fountainUpperBowlGeo, mats.limestone);
        bowl2.position.set(mx, GARDEN_FLOOR_Y + 2.66, mz);
        stoneBakeGroup.add(ped, bowl1, ped2, bowl2);

        const spray = fountainParticles.createFountainPoints('garden');
        spray.position.set(mx, GARDEN_FLOOR_Y, mz);
        surfaceGroup.add(spray);

        pushStaticPrismCaster(staticCasters, fountainOccluder, cx, cz, 0, mx, GARDEN_FLOOR_Y + 1.35, mz);
        pushLightAnchor(
          lightAnchors,
          cx,
          cz,
          0,
          mx,
          GARDEN_FLOOR_Y + 2.9,
          mz,
          0x9fd2ff,
          14,
          20,
          1.55,
          rng() * Math.PI * 2,
          false
        );
      }
    };

    const addRomanPergola = (
      axis: 'x' | 'z',
      x0: number,
      z0: number,
      x1: number,
      z1: number,
      colCount: number
    ) => {
      const dx = x1 - x0;
      const dz = z1 - z0;
      const len = Math.hypot(dx, dz);
      const mx = (x0 + x1) * 0.5;
      const mz = (z0 + z1) * 0.5;
      for (let i = 0; i < colCount; i++) {
        const t = colCount > 1 ? i / (colCount - 1) : 0.5;
        const px = x0 + dx * t;
        const pz = z0 + dz * t;
        const base = new THREE.Mesh(columnBaseGeo, mats.romanTravertine);
        base.position.set(px, GARDEN_FLOOR_Y + 0.175, pz);
        const shaft = new THREE.Mesh(columnShaftGeo, mats.limestone);
        shaft.position.set(px, GARDEN_FLOOR_Y + 2.095, pz);
        const cap = new THREE.Mesh(columnCapGeo, mats.romanTravertine);
        cap.position.set(px, GARDEN_FLOOR_Y + 3.985, pz);
        stoneBakeGroup.add(base, shaft, cap);

        colliders.push(
          localBoxToWorldAABB(cx, cz, 0, px, pz, 0.4, 0.4, GARDEN_FLOOR_Y + 4.3, GARDEN_FLOOR_Y - 0.2)
        );
        pushStaticPrismCaster(staticCasters, romanColOccluder, cx, cz, 0, px, GARDEN_FLOOR_Y + 2.1, pz);
      }
      const bw = axis === 'x' ? len + 0.8 : 0.72;
      const bd = axis === 'x' ? 0.72 : len + 0.8;
      addBox(bw, 0.44, bd, mx, GARDEN_FLOOR_Y + 4.345, mz, mats.romanTravertine, 12);
      pushStaticBoxCaster(staticCasters, cx, cz, 0, mx, GARDEN_FLOOR_Y + 4.345, mz, bw, 0.44, bd);
    };

    /**
     * Builds a colossal (~9.8m tall) classical Roman statue on a stepped travertine pedestal
     * right at the midpoint of an omitted road between two merged Roman gardens.
     */
    const addMonumentalRomanStatue = (
      sx: number,
      sz: number,
      variant: number,
      rotY: number
    ) => {
      // 1. Stepped Monumental Travertine & Marble Pedestal (y = -6.0 .. -2.47)
      addBox(5.8, 0.32, 5.8, sx, GARDEN_FLOOR_Y + 0.165, sz, mats.romanTravertine, 10);
      addBox(4.9, 0.32, 4.9, sx, GARDEN_FLOOR_Y + 0.485, sz, mats.romanTravertine, 10);
      addBox(4.0, 0.28, 4.0, sx, GARDEN_FLOOR_Y + 0.785, sz, mats.limestone, 8);
      addBox(3.2, 1.88, 3.2, sx, GARDEN_FLOOR_Y + 1.865, sz, mats.romanTravertine, 10);

      // 4 Corner engaged pilasters + 4 bronze inscription plaques on pedestal faces
      for (const px of [-1.52, 1.52]) {
        for (const pz of [-1.52, 1.52]) {
          addBox(0.42, 1.84, 0.42, sx + px, GARDEN_FLOOR_Y + 1.865, sz + pz, mats.limestone, 6);
        }
      }
      addBox(1.84, 0.96, 0.08, sx, GARDEN_FLOOR_Y + 1.9, sz + 1.64, mats.verdigrisCopper, 6);
      addBox(1.84, 0.96, 0.08, sx, GARDEN_FLOOR_Y + 1.9, sz - 1.64, mats.verdigrisCopper, 6);
      addBox(0.08, 0.96, 1.84, sx + 1.64, GARDEN_FLOOR_Y + 1.9, sz, mats.verdigrisCopper, 6);
      addBox(0.08, 0.96, 1.84, sx - 1.64, GARDEN_FLOOR_Y + 1.9, sz, mats.verdigrisCopper, 6);

      // Molded cornice necking, cap & statue plinth
      addBox(3.6, 0.18, 3.6, sx, GARDEN_FLOOR_Y + 2.895, sz, mats.limestone, 8);
      addBox(4.12, 0.26, 4.12, sx, GARDEN_FLOOR_Y + 3.115, sz, mats.romanTravertine, 8);
      addBox(2.36, 0.28, 2.36, sx, GARDEN_FLOOR_Y + 3.385, sz, mats.limestone, 8);

      // 4 Glowing bronze tripod braziers uplighting the statue from the stepped plinth corners
      addBrazier(sx - 2.42, GARDEN_FLOOR_Y + 0.325, sz - 2.42, true);
      addBrazier(sx + 2.42, GARDEN_FLOOR_Y + 0.325, sz + 2.42, true);
      addBrazier(sx - 2.42, GARDEN_FLOOR_Y + 0.325, sz + 2.42, false);
      addBrazier(sx + 2.42, GARDEN_FLOOR_Y + 0.325, sz - 2.42, false);

      // Pedestal collider & shadow casters
      colliders.push(
        localBoxToWorldAABB(cx, cz, 0, sx, sz, 2.92, 2.92, GARDEN_FLOOR_Y + 10.5, GARDEN_FLOOR_Y - 0.5)
      );
      pushStaticBoxCaster(staticCasters, cx, cz, 0, sx, GARDEN_FLOOR_Y + 0.48, sz, 5.4, 0.96, 5.4);
      pushStaticBoxCaster(staticCasters, cx, cz, 0, sx, GARDEN_FLOOR_Y + 2.1, sz, 3.4, 2.6, 3.4);

      // 2. Colossal Sculpted Marble & Bronze Roman Statue atop pedestal (base y = -2.47)
      const statueBaseY = GARDEN_FLOOR_Y + 3.53;
      const sg = new THREE.Group();
      sg.position.set(sx, statueBaseY, sz);
      sg.rotation.y = rotY;
      const marbleMat = mats.silkIvory;
      const bronzeMat = mats.verdigrisCopper;
      const goldMat = mats.agedBrass;

      const style = variant % 3;
      if (style === 0) {
        // Variant 0: WINGED VICTORY (NIKE OF THE AEROSTATS) — soaring feathered wings & raised eternal torch
        const robe = new THREE.Mesh(statueRobeGeo, marbleMat);
        const torso = new THREE.Mesh(statueTorsoGeo, marbleMat);
        torso.position.y = 3.25;
        const sash = new THREE.Mesh(statueLaurelGeo, goldMat);
        sash.position.set(0, 3.2, 0.08);
        sash.scale.set(1.85, 1.85, 1.85);
        sash.rotation.set(0.85, 0, 0.55);
        const neck = new THREE.Mesh(statueNeckGeo, marbleMat);
        neck.position.y = 4.08;
        const head = new THREE.Mesh(statueHeadGeo, marbleMat);
        head.position.y = 4.46;
        const crown = new THREE.Mesh(statueLaurelGeo, goldMat);
        crown.position.set(0, 4.62, 0);
        crown.rotation.z = -0.1;
        sg.add(robe, torso, sash, neck, head, crown);

        // Sweeping layered classical marble & gilded wings fanning out behind her shoulders
        for (const side of [-1, 1] as const) {
          const wingGroup = new THREE.Group();
          wingGroup.position.set(side * 0.48, 3.55, -0.35);
          wingGroup.rotation.y = side * -0.38;
          for (let f = 0; f < 5; f++) {
            const blade = new THREE.Mesh(statueWingBladeGeo, f === 0 ? goldMat : marbleMat);
            const fanAngle = side * (0.34 + f * 0.16);
            const scaleLen = 1.32 - f * 0.14;
            blade.scale.set(1, scaleLen, 1 - f * 0.08);
            blade.position.set(
              side * (0.65 + f * 0.34),
              0.78 - f * 0.28,
              -0.28 - f * 0.12
            );
            blade.rotation.z = -fanAngle;
            blade.rotation.x = -0.18;
            wingGroup.add(blade);
          }
          sg.add(wingGroup);
        }

        // Raised right arm holding eternal gilded torch + left arm holding laurel wreath
        const rShoulder = new THREE.Mesh(statueShoulderGeo, marbleMat);
        rShoulder.position.set(-0.76, 3.72, 0);
        const rArm = new THREE.Mesh(statueArmGeo, marbleMat);
        rArm.position.set(-1.02, 4.38, 0.24);
        rArm.rotation.set(0.32, 0, 0.28);
        const torchCup = new THREE.Mesh(statueTorchCupGeo, goldMat);
        torchCup.position.set(-1.26, 5.26, 0.48);
        const torchFlame = new THREE.Mesh(statueTorchFlameGeo, mats.windowWarmLit);
        torchFlame.position.set(-1.26, 5.72, 0.48);

        const lShoulder = new THREE.Mesh(statueShoulderGeo, marbleMat);
        lShoulder.position.set(0.76, 3.72, 0);
        const lArm = new THREE.Mesh(statueArmGeo, marbleMat);
        lArm.position.set(1.06, 3.45, 0.32);
        lArm.rotation.set(-0.42, 0, -0.44);
        const wreath = new THREE.Mesh(statueWreathGeo, goldMat);
        wreath.position.set(1.32, 3.08, 0.68);
        wreath.rotation.y = 0.4;
        sg.add(rShoulder, rArm, torchCup, torchFlame, lShoulder, lArm, wreath);

        // Uplight beacon from Winged Victory's eternal torch
        const cosR = Math.cos(rotY);
        const sinR = Math.sin(rotY);
        const fx = sx + (-1.26 * cosR + 0.48 * sinR);
        const fz = sz + (-1.26 * -sinR + 0.48 * cosR);
        pushLightAnchor(
          lightAnchors,
          cx,
          cz,
          0,
          fx,
          statueBaseY + 5.9,
          fz,
          0xffd188,
          16,
          24,
          1.45,
          rng() * Math.PI * 2,
          false
        );
        pushStaticPrismCaster(staticCasters, statueBodyOccluder, cx, cz, 0, sx, statueBaseY + 2.45, sz);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, sx, statueBaseY + 3.9, sz, 3.8, 2.2, 0.8, 0, rotY, 0);
      } else if (style === 1) {
        // Variant 1: IMPERATOR AUGUSTUS — heroic marble emperor with bronze cuirass & soaring Imperial Eagle standard
        for (const side of [-1, 1] as const) {
          const leg = new THREE.Mesh(statueLegGeo, marbleMat);
          leg.position.set(side * 0.34, 0.92, side > 0 ? 0.14 : -0.1);
          leg.rotation.x = side > 0 ? -0.08 : 0.08;
          sg.add(leg);
        }
        const tunic = new THREE.Mesh(statueTunicGeo, marbleMat);
        tunic.position.y = 2.08;
        const cuirass = new THREE.Mesh(statueTorsoGeo, bronzeMat);
        cuirass.position.y = 3.22;
        const cape = new THREE.Mesh(statueRobeGeo, marbleMat);
        cape.scale.set(0.84, 0.96, 0.6);
        cape.position.set(0.12, 0.25, -0.34);
        const neck = new THREE.Mesh(statueNeckGeo, marbleMat);
        neck.position.y = 4.06;
        const head = new THREE.Mesh(statueHeadGeo, marbleMat);
        head.position.y = 4.44;
        const laurel = new THREE.Mesh(statueLaurelGeo, goldMat);
        laurel.position.set(0, 4.62, 0);
        sg.add(tunic, cuirass, cape, neck, head, laurel);

        // Right arm raised in classical adlocutio gesture
        const rShoulder = new THREE.Mesh(statueShoulderGeo, bronzeMat);
        rShoulder.position.set(-0.78, 3.7, 0);
        const rArm = new THREE.Mesh(statueArmGeo, marbleMat);
        rArm.position.set(-1.12, 4.18, 0.42);
        rArm.rotation.set(-0.62, 0, 0.42);
        // Left arm holding soaring Imperial Aquila eagle standard
        const lShoulder = new THREE.Mesh(statueShoulderGeo, bronzeMat);
        lShoulder.position.set(0.78, 3.7, 0);
        const lArm = new THREE.Mesh(statueArmGeo, marbleMat);
        lArm.position.set(0.95, 3.28, 0.22);
        lArm.rotation.set(-0.35, 0, -0.24);
        const staff = new THREE.Mesh(statueStaffGeo, goldMat);
        staff.position.set(1.18, 3.05, 0.44);
        const eagleBody = new THREE.Mesh(statueEagleBodyGeo, goldMat);
        eagleBody.position.set(1.18, 5.95, 0.44);
        const eagleWings = new THREE.Mesh(statueEagleWingGeo, goldMat);
        eagleWings.position.set(1.18, 6.02, 0.44);
        const eagleWreath = new THREE.Mesh(statueWreathGeo, goldMat);
        eagleWreath.position.set(1.18, 5.45, 0.44);
        sg.add(rShoulder, rArm, lShoulder, lArm, staff, eagleBody, eagleWings, eagleWreath);

        pushStaticPrismCaster(staticCasters, statueBodyOccluder, cx, cz, 0, sx, statueBaseY + 2.45, sz);
      } else {
        // Variant 2: COLOSSUS OF ATLAS — muscular marble figure hoisting a giant gilded Celestial Armillary Sphere
        for (const side of [-1, 1] as const) {
          const leg = new THREE.Mesh(statueLegGeo, marbleMat);
          leg.position.set(side * 0.42, 0.9, side > 0 ? 0.22 : -0.18);
          leg.rotation.x = side > 0 ? -0.18 : 0.18;
          sg.add(leg);
        }
        const mantle = new THREE.Mesh(statueTunicGeo, marbleMat);
        mantle.position.y = 1.98;
        const torso = new THREE.Mesh(statueTorsoGeo, marbleMat);
        torso.position.set(0, 3.05, 0.08);
        torso.rotation.x = 0.14;
        const neck = new THREE.Mesh(statueNeckGeo, marbleMat);
        neck.position.set(0, 3.84, 0.2);
        const head = new THREE.Mesh(statueHeadGeo, marbleMat);
        head.position.set(0, 4.18, 0.28);
        head.rotation.x = 0.28;
        sg.add(mantle, torso, neck, head);

        for (const side of [-1, 1] as const) {
          const shoulder = new THREE.Mesh(statueShoulderGeo, marbleMat);
          shoulder.position.set(side * 0.78, 3.55, 0.08);
          const arm = new THREE.Mesh(statueArmGeo, marbleMat);
          arm.position.set(side * 1.04, 4.35, 0.04);
          arm.rotation.z = side * -0.28;
          sg.add(shoulder, arm);
        }

        // Giant Celestial Armillary Sphere hoisted overhead
        const sphereGroup = new THREE.Group();
        sphereGroup.position.set(0, 5.25, -0.06);
        const r1 = new THREE.Mesh(statueArmillaryRingGeo, goldMat);
        const r2 = new THREE.Mesh(statueArmillaryRingGeo, goldMat);
        r2.rotation.y = Math.PI / 2;
        const r3 = new THREE.Mesh(statueArmillaryRingGeo, bronzeMat);
        r3.rotation.x = Math.PI / 2;
        const r4 = new THREE.Mesh(statueArmillaryRingGeo, goldMat);
        r4.rotation.set(Math.PI / 4, Math.PI / 4, 0);
        const core = new THREE.Mesh(statueArmillaryCoreGeo, mats.windowWarmLit);
        sphereGroup.add(r1, r2, r3, r4, core);
        sg.add(sphereGroup);

        pushLightAnchor(
          lightAnchors,
          cx,
          cz,
          0,
          sx,
          statueBaseY + 5.25,
          sz,
          0xffd592,
          14,
          24,
          1.45,
          rng() * Math.PI * 2,
          false
        );
        pushStaticPrismCaster(staticCasters, statueBodyOccluder, cx, cz, 0, sx, statueBaseY + 2.2, sz);
        pushStaticPrismCaster(staticCasters, statueSphereOccluder, cx, cz, 0, sx, statueBaseY + 5.25, sz);
      }

      surfaceGroup.add(sg);
    };

    // Core block landscaping
    const isMonorailGarden = isYellowMonorailBlock(bx, bz);
    if (hasSubwayTracks) {
      const monoColX = 14.42 * Math.SQRT1_2;
      const monoColZ = -monoColX;
      addReflectingPool(-15.5, -5.8, -14.8, -6.2, true, false);
      if (isMonorailGarden) {
        addReflectingPool(
          monoColX - 5.2,
          monoColX + 5.2,
          monoColZ - 4.8,
          monoColZ + 4.8,
          true,
          true
        );
      } else {
        addReflectingPool(5.8, 15.5, -14.8, -6.2, true, false);
      }
      if (isSubwayStation) {
        // Keep North parterres north of the platform colonnade (colZ = 1.45, benchZ = 1.05) and overpass stair (x = ±2.1)
        addParterreBed(-17.8, -5.2, -5.2, -1.0, true);
        addParterreBed(5.2, 17.8, isMonorailGarden ? -4.5 : -5.2, -1.0, true);
        // Compact South-West garden parterre tucked cleanly behind the South platform colonnade & clear of N-S tunnel (-21) and overpass stair (±2.1)
        addParterreBed(-16.2, -5.0, 19.6, 22.8, true);
      } else {
        addParterreBed(-17.8, -5.8, -4.6, 2.2, true);
        addParterreBed(5.8, 17.8, -4.6, 2.2, true);
        addParterreBed(-17.5, -5.8, 15.6, 19.6, true);
        addParterreBed(5.8, 17.5, 15.6, 19.6, true);
        addRomanBench(-10.5, GARDEN_FLOOR_Y, 15.1, 0);
        addRomanBench(10.5, GARDEN_FLOOR_Y, 15.1, 0);
      }
      // Leave central north avenue open when merged with a North garden so vista leads straight to the giant statue!
      if (neighbors.north) {
        addRomanPergola('x', -16.5, -17.6, -6.2, -17.6, 3);
        addRomanPergola('x', 6.2, -17.6, 16.5, -17.6, 3);
      } else {
        addRomanPergola('x', -14.5, -17.6, 14.5, -17.6, 7);
      }
      addRomanBench(-10.5, GARDEN_FLOOR_Y, -16.0, 0);
      addRomanBench(
        isMonorailGarden ? monoColX : 10.5,
        GARDEN_FLOOR_Y,
        isMonorailGarden ? -16.2 : -16.0,
        0
      );
    } else {
      if (isMonorailGarden) {
        addReflectingPool(-6.8, 6.8, -6.8, 6.8, true, true);
      } else {
        addReflectingPool(-6.2, 6.2, -6.2, 6.2, true, false);
      }
      const westXMin = hasNSTunnel ? -16.8 : -17.4;
      addParterreBed(westXMin, -8.8, -17.2, -8.8, true);
      addParterreBed(8.8, 17.4, -17.2, -8.8, true);
      addParterreBed(westXMin, -8.8, 8.8, 17.2, true);
      addParterreBed(8.8, 17.4, 8.8, 17.2, true);

      // Open the East or West colonnade when merged with an adjacent garden so the central promenade flows straight to the statue!
      if (!neighbors.west) {
        addRomanPergola('z', -17.6, -7.2, -17.6, 7.2, 5);
      }
      if (!neighbors.east) {
        addRomanPergola('z', 17.6, -7.2, 17.6, 7.2, 5);
      }

      const benchOff = isMonorailGarden ? 8.15 : 7.8;
      addRomanBench(0, GARDEN_FLOOR_Y, -benchOff, 0);
      addRomanBench(0, GARDEN_FLOOR_Y, benchOff, 0);
      addRomanBench(-benchOff, GARDEN_FLOOR_Y, 0, Math.PI / 2);
      addRomanBench(benchOff, GARDEN_FLOOR_Y, 0, Math.PI / 2);

      const brazierOff = isMonorailGarden ? 7.85 : 7.4;
      addBrazier(-brazierOff, GARDEN_FLOOR_Y, -brazierOff, true);
      addBrazier(brazierOff, GARDEN_FLOOR_Y, brazierOff, true);
      addBrazier(-brazierOff, GARDEN_FLOOR_Y, brazierOff, false);
      addBrazier(brazierOff, GARDEN_FLOOR_Y, -brazierOff, false);
    }

    // Expanded sunken garden features filling each omitted-road strip + Monumental Statues on East & South seams!
    const seamSouthBedZMin = hasSubwayTracks ? 15.6 : 11.6;
    const seamSouthBedZMax = hasSubwayTracks ? 22.0 : 21.2;
    const seamSouthBenchZ = hasSubwayTracks ? 14.9 : 9.8;
    const seamEastStatueZ = hasSubwayTracks ? -2.8 : 0;
    const isWrViaduct = isWestRailViaductAtBz(seed, bz);
    const isWrSiding = isWestRailSidingBz(bz);
    if (neighbors.east) {
      const wrEast = isWrViaduct && bx === -2;
      const eastBedMinX = wrEast ? (isWrSiding ? 19.6 : 23.2) : 25.2;
      const eastBedMaxX = wrEast ? (isWrSiding ? 24.4 : 29.5) : 34.2;
      const eastBenchX = wrEast ? (isWrSiding ? 22.2 : 26.4) : 29.8;
      addParterreBed(eastBedMinX, eastBedMaxX, -21.2, -11.6, true);
      addParterreBed(eastBedMinX, eastBedMaxX, seamSouthBedZMin, seamSouthBedZMax, true);
      addRomanBench(eastBenchX, GARDEN_FLOOR_Y, -9.8, 0);
      if (!isSubwayStation) {
        addRomanBench(eastBenchX, GARDEN_FLOOR_Y, seamSouthBenchZ, 0);
      }
      // West block owns the colossal statue right on the omitted East road midpoint (shifted sideways west of West Rail viaduct)
      const statVar = hashCoords(seed, bx, bz, 401);
      const seamEastStatueX = isWestRailRomanStatueDisplaced(seed, bx, bz)
        ? H - (isWrSiding ? 13.5 : 10.2)
        : H;
      addMonumentalRomanStatue(seamEastStatueX, seamEastStatueZ, statVar, Math.PI / 2);
    }
    if (neighbors.west) {
      const wrWest = isWrViaduct && bx === -1;
      const westBedMinX = wrWest ? (isWrSiding ? -24.4 : -29.5) : -34.2;
      const westBedMaxX = wrWest ? (isWrSiding ? -19.6 : -23.2) : -25.2;
      const westBenchX = wrWest ? (isWrSiding ? -22.2 : -26.4) : -29.8;
      addParterreBed(westBedMinX, westBedMaxX, -21.2, -11.6, true);
      addParterreBed(westBedMinX, westBedMaxX, seamSouthBedZMin, seamSouthBedZMax, true);
      addRomanBench(westBenchX, GARDEN_FLOOR_Y, -9.8, 0);
      if (!isSubwayStation) {
        addRomanBench(westBenchX, GARDEN_FLOOR_Y, seamSouthBenchZ, 0);
      }
    }
    if (neighbors.south) {
      addParterreBed(-21.2, -11.6, 25.2, 34.2, true);
      addParterreBed(11.6, 21.2, 25.2, 34.2, true);
      addRomanBench(-9.8, GARDEN_FLOOR_Y, 29.8, Math.PI / 2);
      addRomanBench(9.8, GARDEN_FLOOR_Y, 29.8, Math.PI / 2);
      // North block owns the colossal statue right on the omitted South road midpoint (x = 0.0, z = +35.0)
      const statVar = hashCoords(seed, bx, bz, 509);
      addMonumentalRomanStatue(0, H, statVar, 0);
    }
    if (neighbors.north) {
      addParterreBed(-21.2, -11.6, -34.2, -25.2, true);
      addParterreBed(11.6, 21.2, -34.2, -25.2, true);
      addRomanBench(-9.8, GARDEN_FLOOR_Y, -29.8, Math.PI / 2);
      addRomanBench(9.8, GARDEN_FLOOR_Y, -29.8, Math.PI / 2);
    }
    // 2x2 quad sunken corner groves (shifted sideways clear of West Rail viaduct on bx = -2 east / bx = -1 west!)
    const wrQuadWestShift = bx === -1 && bz <= 0;
    const wrQuadEastShift = bx === -2 && bz <= 0;
    if (neighbors.nw) {
      const x0 = wrQuadWestShift ? (isWrSiding ? -24.4 : -29.2) : -33.5;
      const x1 = wrQuadWestShift ? x0 + 5.4 : -26.0;
      addParterreBed(x0, x1, -33.5, -26.0, true);
    }
    if (neighbors.ne) {
      const x1 = wrQuadEastShift ? (isWrSiding ? 24.4 : 29.2) : 33.5;
      const x0 = wrQuadEastShift ? x1 - 5.4 : 26.0;
      addParterreBed(x0, x1, -33.5, -26.0, true);
    }
    if (neighbors.sw) {
      const x0 = wrQuadWestShift ? (isWrSiding ? -24.4 : -29.2) : -33.5;
      const x1 = wrQuadWestShift ? x0 + 5.4 : -26.0;
      addParterreBed(x0, x1, 26.0, 33.5, true);
    }
    if (neighbors.se) {
      const x1 = wrQuadEastShift ? (isWrSiding ? 24.4 : 29.2) : 33.5;
      const x0 = wrQuadEastShift ? x1 - 5.4 : 26.0;
      addParterreBed(x0, x1, 26.0, 33.5, true);
    }

    // Bake all static travertine walls, stairs, arches, pools, curbs, pedestals & colonnades into minimal draw calls
    const bakedParts = bakeGroupToParts(stoneBakeGroup, (g) => g);
    for (let i = 0; i < tmpGeos.length; i++) {
      tmpGeos[i].dispose();
    }
    for (let i = 0; i < bakedParts.length; i++) {
      const part = bakedParts[i];
      const mesh = new THREE.Mesh(part.geo, part.mat);
      mesh.receiveShadow = part.receiveShadow;
      mesh.castShadow = !isSoftwareGl;
      surfaceGroup.add(mesh);
    }

    // =========================================================================
    // 5. UPPER RIM STREETLAMPS (skipped on sunken 2x2 corners!), 1934 VISITORS & ARTIFACT
    // =========================================================================
    const cornerLamps: Array<{ lx: number; lz: number; sunken: boolean }> = [
      { lx: -26.8, lz: -26.8, sunken: neighbors.nw },
      { lx: 26.8, lz: -26.8, sunken: neighbors.ne },
      { lx: -26.8, lz: 26.8, sunken: neighbors.sw },
      { lx: 26.8, lz: 26.8, sunken: neighbors.se },
    ];
    cornerLamps.forEach((cl, idx) => {
      if (cl.sunken) return;
      let lx = cl.lx;
      let lz = cl.lz;
      const lampPhase = idx % 2 === 0 ? rng() * Math.PI * 2 : 0;
      const isLampBlocked = (tx: number, tz: number) =>
        isPointInStreetcarClearance(cx + tx, cz + tz, 0.65) ||
        isPointInWestRailClearance(cx + tx, cz + tz, 0.85) ||
        isInsideOppositeUnionPlatform(cx + tx, cz + tz, 0.35);
      if (isLampBlocked(lx, lz)) {
        const inX = Math.sign(lx) * 23.8;
        const inZ = Math.sign(lz) * 25.6;
        if (isLampBlocked(inX, inZ)) return;
        lx = inX;
        lz = inZ;
      }
      const lamp = buildStreetlamp(mats);
      lamp.position.set(lx, RIM_Y, lz);
      surfaceGroup.add(lamp);
      pushStaticPrismCaster(staticCasters, lampPoleOccluder, cx, cz, 0, lx, 2.94, lz);
      if (idx % 2 === 0) {
        pushLightAnchor(
          lightAnchors,
          cx,
          cz,
          0,
          lx,
          5.9,
          lz,
          0xffc978,
          16,
          24,
          1.55,
          lampPhase,
          false
        );
      }
    });

    // Discoverable 1934 Artifact resting on a pedestal inside the sunken garden
    const artX = 0;
    const artZ = hasSubwayTracks ? -10.5 : -12.5;
    const [wax, waz] = localToWorldXZ(artX, artZ, cx, cz, 0);
    const tpl = HISTORICAL_ARTIFACTS[hashCoords(seed, bx, bz, 99) % HISTORICAL_ARTIFACTS.length];
    const built = buildArtifactProp(
      tpl,
      `${key}_garden_art`,
      key,
      `${gardenName} · Sunken Cloister`,
      new THREE.Vector3(wax, GARDEN_FLOOR_Y, waz),
      true,
      false,
      lightAnchors
    );
    built.group.position.set(artX, GARDEN_FLOOR_Y, artZ);
    surfaceGroup.add(built.group);
    artifacts.push(built.artifact);
    pushStaticPrismCaster(staticCasters, pedestalOccluder, cx, cz, 0, artX, GARDEN_FLOOR_Y + 0.43, artZ);

    // 1934 Evening Strollers & Commuters admiring the sunken Roman gardens / waiting on outdoor platforms
    const crowdSpots = isSubwayStation
      ? [
          { x: -9.5, z: 3.1, y: GARDEN_FLOOR_Y, rotY: 0.15, withLetter: true },
          { x: 11.2, z: 2.9, y: GARDEN_FLOOR_Y, rotY: -0.25, withLetter: false },
          { x: -10.8, z: 15.6, y: GARDEN_FLOOR_Y, rotY: Math.PI - 0.2, withLetter: false },
          { x: 9.8, z: 15.8, y: GARDEN_FLOOR_Y, rotY: Math.PI + 0.15, withLetter: false },
        ]
      : hasSubwayTracks
      ? [
          { x: -3.6, z: -7.5, y: GARDEN_FLOOR_Y, rotY: 0.5, withLetter: true },
          { x: 4.2, z: -9.8, y: GARDEN_FLOOR_Y, rotY: -0.7, withLetter: false },
          { x: -12.0, z: 16.5, y: GARDEN_FLOOR_Y, rotY: 0.1, withLetter: false },
        ]
      : [
          { x: -8.2, z: -4.4, y: GARDEN_FLOOR_Y, rotY: 1.1, withLetter: true },
          { x: 8.4, z: 3.8, y: GARDEN_FLOOR_Y, rotY: -1.6, withLetter: false },
          { x: -3.2, z: 11.4, y: GARDEN_FLOOR_Y, rotY: 2.9, withLetter: false },
        ];
    placeStreetCrowdAndLetters(
      surfaceGroup,
      crowdSpots,
      bx,
      bz,
      cx,
      cz,
      0,
      key,
      gardenName,
      rng,
      artifacts,
      lightAnchors,
      staticCasters
    );

    // Doctor Who's TARDIS (blue British Police Box) tucked beside the west stone stairs in the Roman Garden 1 block east of Union Station / player start
    let tardisBeacon: CityBlockRecord['tardisBeacon'];
    if (bx === 1 && bz === 0) {
      const builtTardis = tardisGen.buildTardis(
        cx,
        cz,
        -17.6,
        GARDEN_FLOOR_Y,
        -21.2,
        0.28,
        colliders,
        lightAnchors,
        staticCasters
      );
      surfaceGroup.add(builtTardis.group);
      tardisBeacon = builtTardis.beacon;
    }

    const staticShadow = finalizeBlockShadowMesh(staticCasters);
    const surfaceOccluders = staticCasters.map(buildStaticOccluderRecord);

    const romanGarden: RomanGardenZone = {
      worldX: cx,
      worldZ: cz,
      basinMinX: neighbors.west ? -H : -B,
      basinMaxX: neighbors.east ? H : B,
      basinMinZ: neighbors.north ? -H : -B,
      basinMaxZ: neighbors.south ? H : B,
      floorY: GARDEN_FLOOR_Y,
      hasSubwayTracks,
      isSubwayStation,
      hasNSTunnel: hasNorthNSTunnel,
      hasSouthNSTunnel,
      hasNorthPedTunnel,
      hasSouthPedTunnel,
      mergeNorth: neighbors.north,
      mergeSouth: neighbors.south,
      mergeEast: neighbors.east,
      mergeWest: neighbors.west,
      mergeNW: neighbors.nw,
      mergeNE: neighbors.ne,
      mergeSW: neighbors.sw,
      mergeSE: neighbors.se,
      floors,
      stairs,
    };

    let gardenStationLights: ConeLightData[] | undefined;
    if (isSubwayStation) {
      gardenStationLights = [];
      const cosInnerG = Math.cos(0.55);
      const cosOuterG = Math.cos(1.24);
      const sinOuterG = Math.sin(1.24);
      const canopyLampCoords: Array<[string, number, number]> = [
        ['nw', -12.5, 2.65],
        ['ne', 12.5, 2.65],
        ['sw', -12.5, 16.15],
        ['se', 12.5, 16.15],
      ];
      for (const [tag, lx, lz] of canopyLampCoords) {
        const cone: ConeLightData = {
          id: `${key}_gplat_${tag}`,
          origin: new THREE.Vector3(cx + lx, GARDEN_FLOOR_Y + 3.78, cz + lz),
          direction: new THREE.Vector3(0, -1, 0),
          cosInner: cosInnerG,
          cosOuter: cosOuterG,
          sinOuter: sinOuterG,
          range: 15.0,
          color: 0xffcb7e,
          intensity: 0.16,
          isUnderground: true,
        };
        cone.staticShadowGeometry = buildStaticPerspectiveShadowVolumeGeometry(
          surfaceOccluders,
          cone,
          19.0,
          -1,
          -1,
          0.035
        );
        gardenStationLights.push(cone);
      }
    }

    const subwayStation: SubwayStationZone | undefined = isSubwayStation
      ? {
          worldX: cx,
          worldZ: cz,
          rotSteps: 0,
          stationName: `${gardenName} · Garden Station`,
          stairMinX: -15.5,
          stairMaxX: -12.1,
          stairTopZ: -B,
          stairBotZ: -21.1,
          platMinX: -B,
          platMaxX: B,
          platMinZ: -B,
          platMaxZ: 4.95,
          southPlatMinZ: 13.85,
          southPlatMaxZ: B,
          trackWorldCenter: new THREE.Vector3(cx, -5.0, cz + 9.4),
          stairWorldEntrance: new THREE.Vector3(cx - 13.8, RIM_Y, cz - B),
          southStairWorldEntrance: new THREE.Vector3(cx + 21.3, RIM_Y, cz + B),
          runsAlongX: true,
          isUndergroundVisible: false,
          hasDiagonalLowerLevel: false,
          undergroundLights: gardenStationLights,
        }
      : undefined;

    // Expand bounding box slightly past East/South seams when this block owns a monumental statue on ±35
    const boundingBox = new THREE.Box3(
      new THREE.Vector3(cx - H - 3, -10, cz - H - 3),
      new THREE.Vector3(
        cx + H + (neighbors.east ? 6 : 3),
        14,
        cz + H + (neighbors.south ? 6 : 3)
      )
    );

    return {
      key,
      bx,
      bz,
      kind: 'garden',
      name: gardenName,
      group: blockGroup,
      surfaceGroup,
      boundingBox,
      colliders,
      skyObstacles: [],
      artifacts,
      subwayStation,
      romanGarden,
      tardisBeacon,
      shadowVolumeMesh: staticShadow.mesh,
      shadowVolumeBounds: staticShadow.bounds,
      surfaceOccluders,
      lightAnchors,
      rainShelters: rainShelters.length > 0 ? rainShelters : undefined,
    };
  }

  return {
    buildRomanGardenBlock,
  };
}
