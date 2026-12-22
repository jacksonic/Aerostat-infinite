import * as THREE from 'three';
import {
  CityBlockRecord,
  CollisionBox,
  LightAnchor,
  StaticOccluderRecord,
  SubwayStationZone,
  TrafficVehicleObstacle,
  WorldArtifact,
} from '../../types/world';
import { hashCoords } from '../../utils/prng';
import {
  StaticShadowCaster,
  buildStaticOccluderRecord,
  createClosedPrismOccluderTemplate,
} from '../shadowVolumes';
import {
  BLOCK_SIZE,
  CityBuilderContext,
  GRID_STEP,
  WindowBatch,
  applyBoxWorldUVs,
  bakeGroupToParts,
  buildInstancedMeshFromMatrices,
  getLowriseRotSteps,
  isYellowMonorailBlock,
  isYellowMonorailNorthLoop,
  localBoxToWorldAABB,
  localDirToWorld,
  localToWorldXZ,
  pushLightAnchor,
} from './shared';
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
  } = streetProps;
  const {
    addGroundWithSubwayCutout,
    buildSubwayStation,
    pushSubwaySurfaceCasters,
    pushSouthSubwaySurfaceCasters,
  } = subway;

  // Shared cached textured materials (created ONCE for all midtown & country blocks)
  const ct = mats.countryTextures;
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
      color: 0xd4d1c8,
      map: ct.fieldStone.map,
      bumpMap: ct.fieldStone.bumpMap,
      bumpScale: 0.06,
      roughness: 0.94,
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

  // Shared unit geometries for instanced crops, trees, flowers, and fences
  const unitBoxGeo = regGeo(new THREE.BoxGeometry(1, 1, 1));
  const unitCylGeo = regGeo(new THREE.CylinderGeometry(0.5, 0.5, 1, 7));
  const foliageBlobGeo = regGeo(new THREE.DodecahedronGeometry(1.0, 0));
  const countryGroundPlaneGeo = regGeo(new THREE.PlaneGeometry(GRID_STEP, GRID_STEP));
  countryGroundPlaneGeo.rotateX(-Math.PI / 2);
  // Scale perimeter road UVs to match addBox(..., 14) so dirt/gravel tiles seamlessly at ~4.67m scale
  const groundUv = countryGroundPlaneGeo.attributes.uv;
  const groundUvScale = GRID_STEP / 14;
  for (let i = 0; i < groundUv.count; i++) {
    groundUv.setXY(i, groundUv.getX(i) * groundUvScale, groundUv.getY(i) * groundUvScale);
  }
  groundUv.needsUpdate = true;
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
      rng: () => number;
    }
  ) {
    const { width, depth, stories, sidingMat, roofMat, shutterMat, addDormer, addFence, addPorchLight, rng } = opts;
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
      const g = applyBoxWorldUVs(new THREE.BoxGeometry(bw, bh, bd), bw, bh, bd, uvRef);
      tmpGeos.push(g);
      const m = new THREE.Mesh(g, mat);
      m.position.set(px, py, pz);
      m.rotation.set(rx, ry, rz);
      hGroup.add(m);
      return m;
    };

    const foundH = 0.65;
    const wallH = stories === 2 ? 5.6 : 3.35;
    const roofH = stories === 2 ? 2.65 : 2.35;
    const roofBaseY = foundH + wallH;

    // 1. Stone foundation plinth + water-table ledge
    addPart(width + 0.24, foundH, depth + 0.24, 0, foundH * 0.5, 0, stoneWallMat, 0, 0, 0, 4);
    addPart(width + 0.34, 0.12, depth + 0.34, 0, foundH + 0.04, 0, mats.limestone);

    // 2. Main house body + corner pilasters & eaves fascia (uvRef=4 matches createGablePrismGeometry clapboard scale!)
    addPart(width, wallH, depth, 0, foundH + wallH * 0.5, 0, sidingMat, 0, 0, 0, 4);
    for (const sx of [-1, 1] as const) {
      for (const sz of [-1, 1] as const) {
        // Inset pilaster height by 0.04 so top/bottom never coplanar with main wall inside cornice/ledge
        addPart(0.24, wallH - 0.04, 0.24, sx * (width * 0.5 - 0.04), foundH + wallH * 0.5, sz * (depth * 0.5 - 0.04), whiteTrimMat);
      }
    }
    if (stories === 2) {
      // Mid-story belt course trim (projects cleanly proud of corner pilasters at +0.08 -> zero coplanar!)
      addPart(width + 0.22, 0.14, depth + 0.22, 0, foundH + 2.85, 0, whiteTrimMat);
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

    // 5. Brick chimney with corbeled cap & terracotta flue pots
    const chimX = (rng() > 0.5 ? 1 : -1) * (width * 0.32);
    const chimZ = -depth * 0.15;
    const chimTopY = roofBaseY + roofH + 1.05;
    const chimBaseY = foundH + 0.15;
    const chimH = chimTopY - chimBaseY;
    addPart(0.92, chimH, 0.92, chimX, chimBaseY + chimH * 0.5, chimZ, brickChimneyMat);
    addPart(1.12, 0.2, 1.12, chimX, chimTopY + 0.08, chimZ, mats.limestone);
    addPart(0.28, 0.38, 0.28, chimX - 0.18, chimTopY + 0.32, chimZ, mats.terracotta);
    addPart(0.28, 0.38, 0.28, chimX + 0.18, chimTopY + 0.32, chimZ, mats.terracotta);

    // 6. Covered Front Porch (+Z side) with steps, columns, railings, sloped roof & front door
    const porchW = Math.min(width - 0.8, 5.4);
    const porchD = 2.02;
    const porchStartZ = depth * 0.5 + 0.14; // strictly outside stone foundation (depth*0.5 + 0.12) -> zero coplanar overlap!
    const porchZ = porchStartZ + porchD * 0.5;
    const porchFrontZ = porchStartZ + porchD;
    // Porch deck & base skirt
    addPart(porchW, foundH, porchD, 0, foundH * 0.5, porchZ, mats.weatheredWood);
    addPart(porchW + 0.16, 0.1, porchD + 0.10, 0, foundH + 0.04, porchZ + 0.02, whiteTrimMat);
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

    // Paneled front door + trim + warm transom + glowing porch lamp (strictly stacked Z depths!)
    addPart(1.28, 2.24, 0.08, 0, foundH + 1.13, depth * 0.5 + 0.045, whiteTrimMat);
    addPart(1.04, 2.08, 0.06, 0, foundH + 1.09, depth * 0.5 + 0.09, mats.mahoganyWood);
    addPart(0.96, 0.32, 0.06, 0, foundH + 2.38, depth * 0.5 + 0.09, mats.windowWarmLit);
    // Brass porch lantern
    addPart(0.16, 0.26, 0.16, 0.88, foundH + 1.95, depth * 0.5 + 0.16, mats.windowWarmLit);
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

    // Collision box & shadow caster (rotated into block space)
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

    const colliders: CollisionBox[] = [];
    const skyObstacles: CollisionBox[] = [];
    const artifacts: WorldArtifact[] = [];
    const lightAnchors: LightAnchor[] = [];
    const windowBatch: WindowBatch = { dark: [], lit: [], boarded: [] };
    const staticCasters: StaticShadowCaster[] = [];
    const parkedCars: TrafficVehicleObstacle[] = [];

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
      mat: THREE.Material
    ) => {
      const g = applyBoxWorldUVs(new THREE.BoxGeometry(bw, bh, bd), bw, bh, bd, 16);
      tmpGeos.push(g);
      const m = new THREE.Mesh(g, mat);
      m.position.set(px, py, pz);
      bakeGroup.add(m);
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

    if (trunkMats.length > 0)
      localRotGroup.add(buildInstancedMeshFromMatrices(unitCylGeo, barkMat, trunkMats));
    if (leafPrimary.length > 0)
      localRotGroup.add(buildInstancedMeshFromMatrices(foliageBlobGeo, foliageOakMat, leafPrimary));
    if (leafAccent.length > 0)
      localRotGroup.add(buildInstancedMeshFromMatrices(foliageBlobGeo, foliageLightMat, leafAccent));

    flushWindowBatch(localRotGroup, windowBatch);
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
      kind: 'small_house',
      name: 'Midtown Bungalow Terrace',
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
      parkedCars: parkedCars.length > 0 ? parkedCars : undefined,
      lightAnchors,
    };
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
      }
      // Corner stone entrance piers with warm globe lamps
      for (const cornerX of [-24.5, 24.5]) {
        if ((hasSubway || hasSouthSubwayEntry) && cornerX > 0 && sgn < 0) continue;
        addBox(0.85, 1.35, 0.85, cornerX, 0.82, sgn * 24.5, mats.limestone);
        addBox(0.98, 0.14, 0.98, cornerX, 1.54, sgn * 24.5, mats.romanTravertine);
        addCyl(0.22, 0.22, 0.32, 8, cornerX, 1.78, sgn * 24.5, mats.windowWarmLit);
        colliders.push(localBoxToWorldAABB(cx, cz, rotSteps, cornerX, sgn * 24.5, 0.48, 0.48, 1.9, 0.1));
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
        // Balustrade segments (skip south entry i === 1)
        if (i !== 1) {
          const angNext = ((i + 1) / 8) * Math.PI * 2 + Math.PI / 8;
          const mx = (px + Math.cos(angNext) * 3.85) * 0.5;
          const mz = (pz + Math.sin(angNext) * 3.85) * 0.5;
          const ry = Math.atan2(px - Math.cos(angNext) * 3.85, pz - Math.sin(angNext) * 3.85);
          addBox(0.12, 0.78, 2.85, mx, 1.32, mz, whiteTrimMat, ry);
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
      pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, 0, 3.2, 0, 7.6, 5.2, 7.6);
    } else {
      // Intimate low stone neighborhood fountain basin (no towering grand monument)
      addCyl(3.9, 4.1, 0.74, 14, 0, 0.56, 0, mats.limestone);
      addCyl(3.45, 3.45, 0.12, 14, 0, 0.78, 0, mats.fountainWater);
      addCyl(0.52, 0.74, 1.55, 10, 0, 1.35, 0, mats.romanTravertine);
      addCyl(1.45, 0.55, 0.28, 12, 0, 2.15, 0, mats.romanTravertine);
      addCyl(0.28, 0.38, 0.75, 10, 0, 2.6, 0, mats.verdigrisCopper);
      colliders.push(localBoxToWorldAABB(cx, cz, rotSteps, 0, 0, 3.9, 3.9, 2.8, 0.1));
    }

    // Slatted wood & iron park benches around the central court and paths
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
      colliders.push(localBoxToWorldAABB(cx, cz, rotSteps, bxp, bzp, 0.9, 0.45, 1.0, 0.1));
    };

    addBench(0, 8.8, Math.PI);
    addBench(0, -8.8, 0);
    addBench(8.8, 0, -Math.PI / 2);
    addBench(-8.8, 0, Math.PI / 2);
    addBench(-15.5, 2.6, Math.PI);
    addBench(15.5, 2.6, Math.PI);

    // Wooden picnic tables in quiet lawn quadrants
    for (const [px, pz] of [
      [-14.5, 13.5],
      [14.5, 13.5],
      [-14.5, -13.5],
    ] as const) {
      addBox(2.2, 0.1, 1.05, px, 0.92, pz, mats.crateWood);
      addBox(2.2, 0.08, 0.36, px, 0.58, pz + 0.82, mats.crateWood);
      addBox(2.2, 0.08, 0.36, px, 0.58, pz - 0.82, mats.crateWood);
      addBox(0.14, 0.72, 1.7, px - 0.75, 0.52, pz, mats.weatheredWood);
      addBox(0.14, 0.72, 1.7, px + 0.75, 0.52, pz, mats.weatheredWood);
      colliders.push(localBoxToWorldAABB(cx, cz, rotSteps, px, pz, 1.15, 1.0, 1.0, 0.1));
    }

    // Blooming stone-edged flowerbeds
    const flowerBeds: Array<[number, number, THREE.Material]> = [
      [-6.5, 6.5, flowerRedMat],
      [6.5, 6.5, flowerGoldMat],
      [-6.5, -6.5, flowerLavMat],
      [6.5, -6.5, flowerRedMat],
    ];
    for (const [fx, fz, fMat] of flowerBeds) {
      addBox(3.4, 0.28, 1.8, fx, 0.32, fz, mats.limestone);
      addBox(3.0, 0.24, 1.4, fx, 0.46, fz, hedgeMat);
      for (let b = -1; b <= 1; b++) {
        addBox(0.42, 0.18, 0.42, fx + b * 0.85, 0.62, fz + (b % 2) * 0.2, fMat);
      }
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
    const staticCasters: StaticShadowCaster[] = [];

    // Country gravel perimeter road base strictly inside [-35, +35] at y = 0.000:
    // keeps streetcar grooves (0.014) & steel rails (0.028) 100% visible, with ZERO inter-block
    // or 4-way corner coplanar overlap!
    const roadBase = new THREE.Mesh(countryGroundPlaneGeo, gravelPathMat);
    roadBase.receiveShadow = true;
    surfaceGroup.add(roadBase);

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

    // Soft interior meadow turf strictly inside [-29, +29] (top at y = 0.045, clears streetcar turnaround curves!)
    addBox(BLOCK_SIZE, 0.06, BLOCK_SIZE, 0, 0.015, 0, meadowMat);

    // Non-overlapping interior village cross-lane arms meeting the central circular green (zero coplanar edges!)
    // Bottom at y = 0.046 (strictly above meadow 0.045), inset 0.02m from ±29.0 meadow edge, top at 0.070; circle top 0.078
    addBox(22.36, 0.024, 4.6, -17.80, 0.058, 0, gravelPathMat);
    addBox(22.36, 0.024, 4.6, 17.80, 0.058, 0, gravelPathMat);
    addBox(4.6, 0.024, 22.36, 0, 0.058, -17.80, gravelPathMat);
    addBox(4.6, 0.024, 22.36, 0, 0.058, 17.80, gravelPathMat);
    addCyl(7.2, 7.2, 0.032, 18, 0, 0.062, 0, gravelPathMat);

    // Village Centerpiece (Chapel, General Store, or Stone Wishing Well Green)
    const centerVariant = hashCoords(seed, bx, bz, 743) % 3;
    if (centerVariant === 0) {
      // White Clapboard Country Chapel with belfry & copper steeple at (-14, -14)
      const cxp = -14.5;
      const czp = -14.5;
      addBox(8.2, 0.6, 12.6, cxp, 0.34, czp, stoneWallMat);
      addBox(7.8, 4.4, 12.0, cxp, 2.84, czp, whiteTrimMat);
      const chapGable = createGablePrismGeometry(8.2, 3.0, 12.6);
      tmpGeos.push(chapGable);
      const cgMesh = new THREE.Mesh(chapGable, roofShingles[0]);
      cgMesh.position.set(cxp, 5.04, czp);
      bakeGroup.add(cgMesh);
      // Square bell tower & slender spire at front (+Z)
      addBox(2.5, 4.8, 2.5, cxp, 8.24, czp + 4.0, whiteTrimMat);
      addBox(1.8, 1.4, 1.8, cxp, 11.24, czp + 4.0, mats.agedBrass);
      const spireGeo = new THREE.ConeGeometry(1.55, 5.2, 4);
      tmpGeos.push(spireGeo);
      const spire = new THREE.Mesh(spireGeo, mats.verdigrisCopper);
      spire.rotation.y = Math.PI / 4;
      spire.position.set(cxp, 14.44, czp + 4.0);
      bakeGroup.add(spire);
      // Red double church doors + glowing stained glass windows
      addBox(1.9, 2.5, 0.16, cxp, 1.89, czp + 6.04, barnRedMat);
      for (const wz of [-3.4, 0, 3.4]) {
        addBox(0.14, 2.2, 1.05, cxp - 3.92, 2.94, czp + wz, mats.windowWarmLit);
        addBox(0.14, 2.2, 1.05, cxp + 3.92, 2.94, czp + wz, mats.windowWarmLit);
      }
      pushLightAnchor(lightAnchors, cx, cz, 0, cxp, 3.84, czp + 6.8, 0xffd284, 12, 22, 1.6, rng() * 6.28, false);
      colliders.push(localBoxToWorldAABB(cx, cz, 0, cxp, czp, 4.2, 6.4, 16.0, 0));
      pushStaticBoxCaster(staticCasters, cx, cz, 0, cxp, 3.24, czp, 8.0, 6.4, 12.2);
      pushStaticBoxCaster(staticCasters, cx, cz, 0, cxp, 9.6, czp + 4.0, 2.5, 7.6, 2.5);
      pushStaticPrismCaster(staticCasters, haystackOccluder, cx, cz, 0, cxp, 14.44, czp + 4.0, 1.25, 5.2, 1.25);
    } else if (centerVariant === 1) {
      // 1930s Country General Store & Post Office with false front & striped awning at (-14, -14)
      const sxp = -14.5;
      const szp = -14.5;
      addBox(10.8, 4.4, 8.4, sxp, 2.24, szp, mats.weatheredWood);
      // False-front parapet facade
      addBox(11.0, 1.7, 0.42, sxp, 5.19, szp + 4.1, houseSidings[0]);
      addBox(11.3, 0.24, 0.62, sxp, 6.12, szp + 4.1, mats.mahoganyWood);
      // Wooden front porch, awning & warm display windows (start strictly at z = szp + 4.22 -> zero coplanar side faces!)
      addBox(10.86, 0.45, 2.28, sxp, 0.26, szp + 5.36, mats.crateWood);
      addBox(10.92, 0.18, 2.48, sxp, 3.39, szp + 5.46, mats.awningStripedBurgundy);
      for (const px of [-4.8, -1.6, 1.6, 4.8]) {
        addBox(0.16, 2.9, 0.16, sxp + px, 1.94, szp + 6.35, whiteTrimMat);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, sxp + px, 1.94, szp + 6.35, 0.16, 2.9, 0.16);
      }
      addBox(2.6, 1.75, 0.16, sxp - 3.0, 1.94, szp + 4.24, mats.windowWarmLit);
      addBox(2.6, 1.75, 0.16, sxp + 3.0, 1.94, szp + 4.24, mats.windowWarmLit);
      addBox(1.4, 2.25, 0.16, sxp, 1.64, szp + 4.24, mats.mahoganyWood);
      // Wooden crates on porch + parked vintage delivery truck nearby
      addBox(0.75, 0.72, 0.75, sxp - 4.0, 0.85, szp + 5.3, mats.crateWood);
      addBox(0.68, 0.65, 0.68, sxp + 4.1, 0.81, szp + 5.4, mats.crateWood);
      pushStaticBoxCaster(staticCasters, cx, cz, 0, sxp, 2.24, szp, 10.8, 4.4, 8.4);
      pushStaticBoxCaster(staticCasters, cx, cz, 0, sxp, 5.19, szp + 4.1, 11.0, 1.8, 0.45);
      pushStaticBoxCaster(staticCasters, cx, cz, 0, sxp, 3.39, szp + 5.46, 10.92, 0.2, 2.48);
      const truck = build1920sTruck(mats, { variantIdx: Math.abs(bx + bz), withCargo: true });
      truck.position.set(sxp + 7.4, 0.045, szp + 6.4);
      truck.rotation.y = 0.25;
      surfaceGroup.add(truck);
      push1920sTruckCasters(staticCasters, cx, cz, 0, sxp + 7.4, szp + 6.4, 0.25);
      colliders.push(localBoxToWorldAABB(cx, cz, 0, sxp + 7.4, szp + 6.4, 1.5, 3.4, 2.6, 0));
      colliders.push(localBoxToWorldAABB(cx, cz, 0, sxp, szp + 0.8, 5.6, 5.4, 6.2, 0));
      pushLightAnchor(lightAnchors, cx, cz, 0, sxp, 3.14, szp + 5.6, 0xffc670, 13, 24, 1.6, rng() * 6.28, false);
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

    // 4-5 Detailed Country Cottages facing the central village lanes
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
          width: 7.4 + rng() * 2.0,
          depth: 6.6 + rng() * 1.4,
          stories: rng() > 0.65 ? 2 : 1,
          sidingMat: houseSidings[Math.floor(rng() * houseSidings.length)],
          roofMat: roofShingles[Math.floor(rng() * roofShingles.length)],
          shutterMat: shutterMats[Math.floor(rng() * shutterMats.length)],
          addDormer: rng() > 0.35,
          addFence: true,
          addPorchLight: true,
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

    const bakedParts = bakeGroupToParts(bakeGroup, (g) => g);
    for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();
    for (let i = 0; i < bakedParts.length; i++) {
      const mesh = new THREE.Mesh(bakedParts[i].geo, bakedParts[i].mat);
      mesh.castShadow = !isSoftwareGl;
      mesh.receiveShadow = true;
      surfaceGroup.add(mesh);
    }

    if (trunkMats.length > 0)
      surfaceGroup.add(buildInstancedMeshFromMatrices(unitCylGeo, barkMat, trunkMats));
    if (leafPrimary.length > 0)
      surfaceGroup.add(buildInstancedMeshFromMatrices(foliageBlobGeo, foliageOakMat, leafPrimary));
    if (leafAccent.length > 0)
      surfaceGroup.add(buildInstancedMeshFromMatrices(foliageBlobGeo, foliageAutumnMat, leafAccent));

    const { mesh: shadowVolumeMesh, bounds: shadowVolumeBounds } =
      finalizeBlockShadowMesh(staticCasters);
    const surfaceOccluders = staticCasters.map(buildStaticOccluderRecord);

    const boundingBox = new THREE.Box3(
      new THREE.Vector3(cx - 38, -1, cz - 38),
      new THREE.Vector3(cx + 38, 22, cz + 38)
    );

    return {
      key,
      bx,
      bz,
      kind: 'village',
      name: 'Countryside Village',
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

    const colliders: CollisionBox[] = [];
    const skyObstacles: CollisionBox[] = [];
    const artifacts: WorldArtifact[] = [];
    const lightAnchors: LightAnchor[] = [];
    const staticCasters: StaticShadowCaster[] = [];

    const isMonoLoopBlock = isYellowMonorailNorthLoop(bx, bz);
    const farmType = isMonoLoopBlock ? 3 : hashCoords(seed, bx, bz, 331) % 4;

    // Country dirt perimeter road base strictly inside [-35, +35] at y = 0.000:
    // keeps streetcar grooves (0.014) & steel rails (0.028) 100% visible, with ZERO inter-block
    // or 4-way corner coplanar overlap!
    const roadBase = new THREE.Mesh(countryGroundPlaneGeo, dirtRoadMat);
    roadBase.receiveShadow = true;
    surfaceGroup.add(roadBase);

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

    // Soft interior meadow turf strictly inside [-29, +29] (top at y = 0.045, clears streetcar turnaround curves!)
    addBox(BLOCK_SIZE, 0.06, BLOCK_SIZE, 0, 0.015, 0, meadowMat);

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

    if (farmType === 0) {
      // ARCHETYPE 0: Golden Wheat Field, Classic Red Gambrel Barn, Silo & Windmill Homestead
      blockLabel = 'Golden Wheat Homestead';
      // Classic red timber gambrel-roof barn at (-16, -15)
      const bxp = -16.0;
      const bzp = -15.5;
      addBox(12.4, 0.55, 16.4, bxp, 0.31, bzp, stoneWallMat, 0, 0, 0, 4);
      addBox(12.0, 5.2, 16.0, bxp, 3.18, bzp, barnRedMat, 0, 0, 0, 4);
      // Lower & upper gambrel roof tiers
      const lowerSlopeW = 3.6;
      const upperSlopeW = 4.2;
      for (const sgn of [-1, 1] as const) {
        addBox(lowerSlopeW, 0.2, 16.76, bxp + sgn * 4.85, 7.13, bzp, roofShingles[0], 0, 0, -sgn * 0.95, 4);
        addBox(
          upperSlopeW,
          0.2,
          sgn > 0 ? 16.86 : 16.82,
          bxp + sgn * 2.0,
          9.28,
          bzp,
          roofShingles[0],
          0,
          0,
          -sgn * 0.36,
          4
        );
      }
      const barnGable = createGablePrismGeometry(11.8, 4.2, 15.8);
      tmpGeos.push(barnGable);
      const bgm = new THREE.Mesh(barnGable, barnRedMat);
      bgm.position.set(bxp, 5.73, bzp);
      bakeGroup.add(bgm);
      // White X-braced sliding barn doors (stepped Z depths & heights -> zero coplanar trim faces!)
      addBox(3.8, 3.54, 0.10, bxp, 2.38, bzp + 8.055, barnRedMat, 0, 0, 0, 4);
      addBox(4.0, 0.16, 0.16, bxp, 4.22, bzp + 8.10, whiteTrimMat);
      addBox(0.16, 3.58, 0.12, bxp - 1.92, 2.38, bzp + 8.08, whiteTrimMat);
      addBox(0.16, 3.58, 0.12, bxp + 1.92, 2.38, bzp + 8.08, whiteTrimMat);
      addBox(0.14, 3.56, 0.12, bxp, 2.38, bzp + 8.085, whiteTrimMat);
      addBox(4.4, 0.14, 0.08, bxp, 2.38, bzp + 8.145, whiteTrimMat, 0, 0, 0.72);
      addBox(4.4, 0.14, 0.08, bxp, 2.38, bzp + 8.165, whiteTrimMat, 0, 0, -0.72);
      // Hayloft door & projecting hoist beam
      addBox(2.0, 2.1, 0.16, bxp, 6.93, bzp + 8.02, whiteTrimMat);
      addBox(0.22, 0.22, 2.4, bxp, 9.43, bzp + 8.8, mats.weatheredWood);
      // Roof ventilation cupola
      addBox(1.8, 1.5, 1.8, bxp, 10.63, bzp, whiteTrimMat);
      const cupRoof = new THREE.ConeGeometry(1.5, 1.15, 4);
      tmpGeos.push(cupRoof);
      const crm = new THREE.Mesh(cupRoof, roofShingles[0]);
      crm.rotation.y = Math.PI / 4;
      crm.position.set(bxp, 11.93, bzp);
      bakeGroup.add(crm);
      colliders.push(localBoxToWorldAABB(cx, cz, 0, bxp, bzp, 6.2, 8.2, 11.0, 0));
      pushStaticBoxCaster(staticCasters, cx, cz, 0, bxp, 4.5, bzp, 12.0, 9.0, 16.0);
      pushStaticBoxCaster(staticCasters, cx, cz, 0, bxp, 10.8, bzp, 1.8, 2.0, 1.8);
      pushLightAnchor(lightAnchors, cx, cz, 0, bxp, 4.8, bzp + 8.8, 0xffbe68, 13, 24, 1.55, rng() * 6.28, false);

      // Tall cylindrical grain silo with metal dome cap beside barn
      const silX = bxp + 8.4;
      const silZ = bzp - 2.4;
      addCyl(2.45, 2.55, 12.6, 14, silX, 6.32, silZ, mats.limestone);
      const domeGeo = new THREE.SphereGeometry(2.48, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.5);
      tmpGeos.push(domeGeo);
      const dome = new THREE.Mesh(domeGeo, galvMetalMat);
      dome.position.set(silX, 12.57, silZ);
      bakeGroup.add(dome);
      addBox(0.95, 11.4, 0.85, silX - 2.35, 5.72, silZ, galvMetalMat);
      pushStaticPrismCaster(staticCasters, unitCylinderOccluder, cx, cz, 0, silX, 6.9, silZ, 2.5, 13.8, 2.5);
      colliders.push(localBoxToWorldAABB(cx, cz, 0, silX, silZ, 2.6, 2.6, 15.0, 0));

      // Tall steel farm windmill water tower
      const wmX = -4.5;
      const wmZ = -21.0;
      for (const [sx, sz] of [
        [-1, -1],
        [1, -1],
        [-1, 1],
        [1, 1],
      ] as const) {
        addBox(0.14, 11.4, 0.14, wmX + sx * 0.72, 5.72, wmZ + sz * 0.72, galvMetalMat, 0, sz * 0.08, -sx * 0.08);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, wmX + sx * 0.72, 5.72, wmZ + sz * 0.72, 0.16, 11.4, 0.16);
      }
      addCyl(1.9, 1.9, 0.18, 12, wmX, 11.52, wmZ + 0.4, galvMetalMat);
      addBox(0.12, 0.8, 2.2, wmX, 11.52, wmZ - 1.2, barnRedMat);
      pushStaticBoxCaster(staticCasters, cx, cz, 0, wmX, 11.52, wmZ + 0.4, 3.6, 0.25, 3.6);
      pushStaticBoxCaster(staticCasters, cx, cz, 0, wmX, 11.52, wmZ - 1.2, 0.14, 0.8, 2.2);
      colliders.push(localBoxToWorldAABB(cx, cz, 0, wmX, wmZ, 1.4, 1.4, 12.0, 0));

      // Dense golden wheat field covering East & South-East half of block (top at 0.080 > meadow 0.045)
      addBox(30.0, 0.032, 48.0, 12.0, 0.064, 1.0, plowedSoilMat);
      for (let gx = -2.0; gx <= 26.0; gx += 2.35) {
        for (let gz = -22.0; gz <= 24.0; gz += 2.35) {
          const jx = gx + (rng() - 0.5) * 0.45;
          const jz = gz + (rng() - 0.5) * 0.45;
          const h = 1.05 + rng() * 0.35;
          pushMatrix(wheatMats, jx, h * 0.5 + 0.06, jz, 1.85, h, 1.85, 0, rng() * 0.4, 0);
        }
        // Per-row wheat crop stand shadow caster (crisp furrow & field-edge shadows)
        pushStaticBoxCaster(staticCasters, cx, cz, 0, gx, 0.66, 1.0, 1.85, 1.18, 46.8);
      }
      // Stacked golden hay bales near barn yard
      for (const [hx, hz, ry] of [
        [-18.0, 6.5, 0.1],
        [-15.8, 6.8, -0.2],
        [-16.9, 6.6, 0.05],
        [-12.5, 14.0, 0.35],
        [-10.2, 14.4, -0.15],
      ] as const) {
        const hy = hx === -16.9 ? 1.58 : 0.58;
        pushMatrix(hayMats, hx, hy, hz, 1.85, 1.05, 1.15, 0, ry, 0);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, hx, hy, hz, 1.85, 1.05, 1.15, 0, ry, 0);
      }
      // Dirt farm track from south meadow edge (+28.98) to barn yard (strictly above meadow 0.045 -> zero edge coplanar!)
      addBox(5.2, 0.024, 27.96, -14.0, 0.058, 15.0, dirtRoadMat);
    } else if (farmType === 1) {
      // ARCHETYPE 1: Tilled Row-Crop Corn & Vegetable Farm + Tool Shed + Farm Truck
      blockLabel = 'Row-Crop Corn & Vegetable Farm';
      addBox(48.0, 0.032, 48.0, 0, 0.064, 0, plowedSoilMat);
      // North-West & North-East tall green cornstalk rows
      for (let rx = -24.0; rx <= 24.0; rx += 2.2) {
        addBox(0.95, 0.12, 26.0, rx, 0.142, -11.5, plowedSoilMat);
        for (let rz = -23.5; rz <= 0.5; rz += 2.1) {
          const ch = 1.75 + rng() * 0.55;
          pushMatrix(cornMats, rx + (rng() - 0.5) * 0.2, ch * 0.5 + 0.14, rz, 0.85, ch, 0.85, 0, rng() * 1.5, 0);
        }
        // Tall corn row shadow caster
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

      // South-East timber packing shed, elevated water tank, harvest crates & vintage flatbed truck
      const shX = 16.5;
      const shZ = 14.5;
      addBox(8.6, 3.4, 6.2, shX, 1.74, shZ, mats.weatheredWood);
      const shedRoof = createGablePrismGeometry(9.0, 2.0, 6.6);
      tmpGeos.push(shedRoof);
      const srm = new THREE.Mesh(shedRoof, roofShingles[1]);
      srm.position.set(shX, 3.44, shZ);
      bakeGroup.add(srm);
      addBox(2.2, 2.4, 0.16, shX - 1.5, 1.26, shZ + 3.12, mats.mahoganyWood);
      addBox(1.2, 1.0, 0.16, shX + 2.0, 1.92, shZ + 3.12, mats.windowWarmLit);
      pushStaticBoxCaster(staticCasters, cx, cz, 0, shX, 2.25, shZ, 8.6, 4.4, 6.2);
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
      // Harvest crates
      for (let c = 0; c < 4; c++) {
        addBox(0.85, 0.72, 0.85, shX - 3.0 + c * 0.95, 0.42, shZ + 4.1, mats.crateWood);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, shX - 3.0 + c * 0.95, 0.42, shZ + 4.1, 0.85, 0.72, 0.85);
      }
      // Vintage farm flatbed truck parked on plowed yard
      const fTruck = build1920sTruck(mats, { variantIdx: Math.abs(bx * 5 + bz), withCargo: true });
      fTruck.position.set(4.5, 0.08, 17.5);
      fTruck.rotation.y = 0.12;
      surfaceGroup.add(fTruck);
      push1920sTruckCasters(staticCasters, cx, cz, 0, 4.5, 17.5, 0.12);
      colliders.push(localBoxToWorldAABB(cx, cz, 0, 4.5, 17.5, 1.5, 3.4, 2.6, 0));
      colliders.push(localBoxToWorldAABB(cx, cz, 0, shX, shZ, 4.5, 3.3, 5.5, 0));
      pushLightAnchor(lightAnchors, cx, cz, 0, shX, 3.1, shZ + 3.8, 0xffc66e, 12, 22, 1.55, rng() * 6.28, false);
    } else if (farmType === 2) {
      // ARCHETYPE 2: Geometric Apple / Fruit Orchard & Stone Cider Press Barn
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
      // Ordered grid of fruiting apple trees with red apple speckles & wooden crates
      const orchCols = [-22.0, -14.5, -7.0, 7.0, 14.5, 22.0];
      const orchRows = [-22.0, -13.5, -5.0, 3.5, 12.0, 20.5];
      for (const ox of orchCols) {
        for (const oz of orchRows) {
          if (ox > 5 && oz < -8) continue; // Space for stone cider barn
          if (isPointInWestRailClearance(cx + ox, cz + oz, 3.6)) continue;
          pushDetailedTree(trunkMats, leafPrimary, leafAccent, ox, oz, 0.045, 0.86 + rng() * 0.16, rng, 'orchard', {
            casters: staticCasters,
            cx,
            cz,
            rotSteps: 0,
          });
          // Speckled red apples in crown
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
      // Stone & Timber Cider Press Barn at NE corner (16, -16)
      const cbx = 16.5;
      const cbz = -16.5;
      addBox(11.4, 3.8, 9.2, cbx, 1.94, cbz, stoneWallMat);
      const ciderRoof = createGablePrismGeometry(12.0, 2.8, 9.8);
      tmpGeos.push(ciderRoof);
      const crMesh = new THREE.Mesh(ciderRoof, roofShingles[1]);
      crMesh.position.set(cbx, 3.84, cbz);
      bakeGroup.add(crMesh);
      addBox(2.6, 2.8, 0.18, cbx, 1.44, cbz + 4.64, mats.mahoganyWood);
      addBox(1.2, 1.1, 0.18, cbx - 3.4, 2.02, cbz + 4.64, mats.windowWarmLit);
      addBox(1.2, 1.1, 0.18, cbx + 3.4, 2.02, cbz + 4.64, mats.windowWarmLit);
      // Stacked apple crates & cider barrels outside barn
      for (let i = 0; i < 3; i++) {
        addCyl(0.38, 0.42, 0.95, 10, cbx - 4.2 + i * 0.95, 0.52, cbz + 5.5, mats.mahoganyWood);
        pushStaticPrismCaster(staticCasters, unitCylinderOccluder, cx, cz, 0, cbx - 4.2 + i * 0.95, 0.52, cbz + 5.5, 0.4, 0.95, 0.4);
      }
      colliders.push(localBoxToWorldAABB(cx, cz, 0, cbx, cbz, 5.9, 4.8, 6.8, 0));
      pushStaticBoxCaster(staticCasters, cx, cz, 0, cbx, 2.8, cbz, 11.4, 5.6, 9.2);
      pushLightAnchor(lightAnchors, cx, cz, 0, cbx, 3.4, cbz + 5.4, 0xffc670, 13, 24, 1.55, rng() * 6.28, false);
    } else {
      // ARCHETYPE 3: Rolling Meadow Pasture, Dry-Stone Paddocks, Haystacks & Stable
      // (Also used on Monorail North Loop block (29,-29) with central meadow clear for A-frame bents!)
      blockLabel = isMonoLoopBlock ? 'Monorail Terminus Meadow' : 'Country Meadow Pasture';
      if (!isMonoLoopBlock) {
        // Interior dry-stone cross paddock wall
        addBox(0.65, 0.9, 46.0, 0, 0.48, -2.0, stoneWallMat);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, 0, 0.48, -2.0, 0.65, 0.9, 46.0);
        // Timber horse stable & hay shelter at (-17, -17)
        const stx = -17.5;
        const stz = -17.5;
        addBox(11.6, 3.5, 7.8, stx, 1.78, stz, mats.weatheredWood);
        const stabRoof = createGablePrismGeometry(12.2, 2.4, 8.4);
        tmpGeos.push(stabRoof);
        const sbm = new THREE.Mesh(stabRoof, roofShingles[2]);
        sbm.position.set(stx, 3.53, stz);
        bakeGroup.add(sbm);
        // 3 open dark stall bays with proud Dutch half-doors (2.26 > 2.20 -> zero side-face coplanars!)
        for (const ox of [-3.4, 0, 3.4]) {
          addBox(2.20, 2.6, 0.08, stx + ox, 1.42, stz + 3.94, mats.windowDark);
          addBox(2.26, 1.25, 0.10, stx + ox, 0.70, stz + 4.02, barnRedMat);
        }
        // Wooden watering trough (water sits cleanly proud of trough!)
        addBox(3.4, 0.62, 1.0, stx + 8.5, 0.34, stz + 2.5, mats.weatheredWood);
        addBox(3.1, 0.08, 0.78, stx + 8.5, 0.66, stz + 2.5, mats.fountainWater);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, stx, 2.4, stz, 11.6, 4.8, 7.8);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, stx + 8.5, 0.34, stz + 2.5, 3.4, 0.62, 1.0);
        colliders.push(localBoxToWorldAABB(cx, cz, 0, stx, stz, 6.0, 4.1, 6.2, 0));
        pushLightAnchor(lightAnchors, cx, cz, 0, stx, 3.4, stz + 4.8, 0xffc66e, 12, 22, 1.55, rng() * 6.28, false);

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

    const bakedParts = bakeGroupToParts(bakeGroup, (g) => g);
    for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();
    for (let i = 0; i < bakedParts.length; i++) {
      const mesh = new THREE.Mesh(bakedParts[i].geo, bakedParts[i].mat);
      mesh.castShadow = !isSoftwareGl;
      mesh.receiveShadow = true;
      surfaceGroup.add(mesh);
    }

    if (woodFenceMats.length > 0)
      surfaceGroup.add(buildInstancedMeshFromMatrices(unitBoxGeo, mats.weatheredWood, woodFenceMats));
    if (wheatMats.length > 0)
      surfaceGroup.add(buildInstancedMeshFromMatrices(unitBoxGeo, wheatGoldMat, wheatMats));
    if (cornMats.length > 0)
      surfaceGroup.add(buildInstancedMeshFromMatrices(unitBoxGeo, cornGreenMat, cornMats));
    if (appleMats.length > 0)
      surfaceGroup.add(buildInstancedMeshFromMatrices(foliageBlobGeo, appleRedMat, appleMats));
    if (pumpkinMats.length > 0)
      surfaceGroup.add(buildInstancedMeshFromMatrices(foliageBlobGeo, pumpkinMat, pumpkinMats));
    if (hayMats.length > 0)
      surfaceGroup.add(buildInstancedMeshFromMatrices(unitBoxGeo, hayBaleMat, hayMats));
    if (trunkMats.length > 0)
      surfaceGroup.add(buildInstancedMeshFromMatrices(unitCylGeo, barkMat, trunkMats));
    if (leafPrimary.length > 0)
      surfaceGroup.add(buildInstancedMeshFromMatrices(foliageBlobGeo, foliageOakMat, leafPrimary));
    if (leafAccent.length > 0)
      surfaceGroup.add(buildInstancedMeshFromMatrices(foliageBlobGeo, foliageLightMat, leafAccent));

    const { mesh: shadowVolumeMesh, bounds: shadowVolumeBounds } =
      finalizeBlockShadowMesh(staticCasters);
    const surfaceOccluders = staticCasters.map(buildStaticOccluderRecord);

    const boundingBox = new THREE.Box3(
      new THREE.Vector3(cx - 38, -1, cz - 38),
      new THREE.Vector3(cx + 38, 20, cz + 38)
    );

    return {
      key,
      bx,
      bz,
      kind: 'farm',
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

  return {
    buildSmallHouseBlock,
    buildParkBlock,
    buildVillageBlock,
    buildFarmBlock,
  };
}
