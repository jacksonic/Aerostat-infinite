import * as THREE from 'three';
import { HISTORICAL_ARTIFACTS } from '../../data/historicalArchive';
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
} from '../../types/world';
import { formatStreetAddress, hashCoords } from '../../utils/prng';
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
  WATERFRONT_BZ,
  WindowBatch,
  applyBoxWorldUVs,
  bakeGroupToParts,
  getCityZone,
  getLowriseRotSteps,
  isGreenLineSubwayBlock,
  isGreenLineTerminusLoop,
  isInsideOppositeUnionPlatform,
  isYellowMonorailBlock,
  localBoxToWorldAABB,
  localDirToWorld,
  localToWorldXZ,
  pushBakedBox,
  pushLightAnchor,
  pushRainShelterBox,
  pushRainSpout,
} from './shared';
import { StreetPropsGenerator } from './streetProps';
import { isPointInWestRailClearance } from './westRailNetwork';
import { isNearMonorailColumnFoot } from './monorailPath';
import { isTruckEWRoadOpen, isTruckNSRoadOpen } from './truckYards';
import {
  MAIN_STAIR_BOT_Z,
  MAIN_STAIR_MAX_X,
  MAIN_STAIR_MIN_X,
  MAIN_STAIR_TOP_Z,
  SubwayStationGenerator,
} from './subwayStation';
import {
  BS_ARCH_HALF_W,
  BS_ARCH_TOP_Y,
  BS_ARCH_V_CENTER,
  BS_BASEMENT_CEIL_Y,
  BS_BASEMENT_FLOOR_Y,
  BS_BASEMENT_SLAB_BOT,
  BS_F1_CEIL_Y,
  BS_F1_FLOOR_Y,
  BS_F1_SLAB_TOP,
  BS_F2_CEIL_2F,
  BS_F2_CEIL_3F,
  BS_F2_SLAB_TOP,
  BS_F3_CEIL_Y,
  BS_F3_SLAB_TOP,
  BS_HOUSE_D,
  BS_HOUSE_W,
  BS_TUNNEL_CEIL_Y,
  BS_TUNNEL_FLOOR_Y,
  BS_WALL_T,
  BrownstoneInteriorBuilderCtx,
  BrownstoneLightSpec,
  Rect2D,
  buildBrownstoneStructuralSlabs,
  buildCrossBlockBasementConnector,
  buildSingleBrownstoneInterior,
  createBrownstoneInteriorMaterials,
  subtractRects2D,
} from './brownstoneInterior';

export interface BrownstoneGenerator {
  buildBrownstoneBlock: (
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    rng: () => number,
    key: string,
    hasSubway: boolean,
    hasSouthSubwayEntry?: boolean
  ) => CityBlockRecord;
}

interface WallOpening {
  a0: number;
  a1: number;
  y0: number;
  y1: number;
  isDoor?: boolean;
}

export function createBrownstoneGenerator(
  ctx: CityBuilderContext,
  streetProps: StreetPropsGenerator,
  subway: SubwayStationGenerator
): BrownstoneGenerator {
  const {
    seed,
    mats,
    isSoftwareGl,
    regGeo,
    regMat,
    lampPoleOccluder,
    pedestalOccluder,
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
    buildArtifactProp,
    placeStreetCrowdAndLetters,
  } = streetProps;
  const {
    buildSubwayStation,
    pushSubwaySurfaceCasters,
    pushSouthSubwaySurfaceCasters,
  } = subway;

  const imats = createBrownstoneInteriorMaterials(mats, regMat);
  const hydrantOccluder = createClosedPrismOccluderTemplate(0.2, 0.22, 0.96, 8);
  const yardTreeOccluder = createClosedPrismOccluderTemplate(0.55, 0.72, 3.2, 8);
  const hydrantBodyGeo = regGeo(new THREE.CylinderGeometry(0.18, 0.22, 0.85, 8));
  const hydrantCapGeo = regGeo(new THREE.SphereGeometry(0.2, 8, 8));

  function buildBrownstoneBlock(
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
    const bsFloors: HotelFloorSlab[] = [];
    const bsStairs: HotelStairFlight[] = [];
    const interiorLightSpecs: BrownstoneLightSpec[] = [];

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

    const houseW = BS_HOUSE_W;
    const houseD = BS_HOUSE_D;
    const wallT = BS_WALL_T;
    const rowSpecs: ReadonlyArray<{ zCenter: number; outZ: -1 | 1 }> = [
      { zCenter: -12.4, outZ: -1 },
      { zCenter: 12.4, outZ: 1 },
    ];
    const houseXs = [-18.0, -10.8, -3.6, 3.6, 10.8, 18.0];
    const YARD_TOP_Y = 0.168;

    // Cross-block basement connector mode (strictly clear of Green Line stations, E-W tunnels & terminus loops!)
    const isEWTrackBlock = bx % 2 !== 0 && bz % 2 === 0 && isGreenLineSubwayBlock(bx, bz);
    const useWestGallery = hasSubway || isGreenLineTerminusLoop(bx, bz);
    const useBackyardBulkhead = !useWestGallery && isEWTrackBlock && rotSteps === 0;
    const tunnelX = !useWestGallery && isEWTrackBlock && rotSteps === 1 ? 10.8 : -10.8;
    const connectorMode: 'underground_tunnel' | 'backyard_bulkhead' | 'west_gallery' = useWestGallery
      ? 'west_gallery'
      : useBackyardBulkhead
        ? 'backyard_bulkhead'
        : 'underground_tunnel';

    // Collect ground/sidewalk cutouts so asphalt & sidewalk never slice through basements or stairs
    const groundHoles: Rect2D[] = [];
    const row0MaxX = hasSubway ? -0.17 : 21.43;
    groundHoles.push(
      { x0: -21.43, x1: row0MaxX, z0: -18.86, z1: -5.94 },
      { x0: -21.43, x1: 21.43, z0: 5.94, z1: 18.86 }
    );
    // Sunken rear basement garden step areaways (cut from asphalt, sidewalk, and backyard grass pads)
    const rearAreawayHoles: Rect2D[] = [];
    for (let rowIdx = 0; rowIdx < rowSpecs.length; rowIdx++) {
      const row = rowSpecs[rowIdx];
      const outZ = row.outZ;
      const inZ = -outZ as -1 | 1;
      const rearWallZ = row.zCenter + inZ * (houseD * 0.5);
      for (let houseIdx = 0; houseIdx < houseXs.length; houseIdx++) {
        const hx = houseXs[houseIdx];
        if (hasSubway && outZ < 0 && hx > 0) continue;
        const doorSide = houseIdx % 2 === 0 ? 1 : -1;
        const stoopX = hx + doorSide * 1.78;
        const az0 = rearWallZ - inZ * 0.16;
        const az1 = rearWallZ + inZ * 1.24;
        const hole: Rect2D = {
          x0: stoopX - 0.72,
          x1: stoopX + 0.72,
          z0: Math.min(az0, az1),
          z1: Math.max(az0, az1),
        };
        groundHoles.push(hole);
        rearAreawayHoles.push(hole);
      }
    }
    if (hasSubway) {
      groundHoles.push({
        x0: MAIN_STAIR_MIN_X,
        x1: MAIN_STAIR_MAX_X,
        z0: MAIN_STAIR_TOP_Z,
        z1: MAIN_STAIR_BOT_Z,
      });
    } else if (hasSouthSubwayEntry) {
      // getLowriseRotSteps guarantees rotSteps === 0 whenever hasSouthSubwayEntry is true
      groundHoles.push({ x0: 7.6, x1: 18.6, z0: -24.6, z1: -20.2 });
    }
    if (useWestGallery) {
      groundHoles.push({ x0: -21.43, x1: -19.57, z0: -5.96, z1: 5.96 });
    } else if (useBackyardBulkhead) {
      groundHoles.push({ x0: tunnelX - 0.92, x1: tunnelX + 0.92, z0: 1.55, z1: 5.96 });
    }

    const extGroup = new THREE.Group();
    const tmpGeos: THREE.BufferGeometry[] = [];
    const intGroup = new THREE.Group();
    const tmpIntGeos: THREE.BufferGeometry[] = [];
    const winDummy = new THREE.Object3D();

    // Build cut asphalt & sidewalk strips inside extGroup (merged into 1 draw call per material!)
    const sHalf = GRID_STEP * 0.5;
    const asphaltRects = subtractRects2D([{ x0: -sHalf, x1: sHalf, z0: -sHalf, z1: sHalf }], groundHoles);
    for (let i = 0; i < asphaltRects.length; i++) {
      const r = asphaltRects[i];
      const w = r.x1 - r.x0;
      const d = r.z1 - r.z0;
      if (w <= 0.01 || d <= 0.01) continue;
      const geo = new THREE.PlaneGeometry(w, d);
      geo.rotateX(-Math.PI / 2);
      const uv = geo.attributes.uv;
      for (let vi = 0; vi < uv.count; vi++) {
        uv.setXY(vi, uv.getX(vi) * (w / GRID_STEP), uv.getY(vi) * (d / GRID_STEP));
      }
      tmpGeos.push(geo);
      const m = new THREE.Mesh(geo, mats.asphalt);
      m.position.set((r.x0 + r.x1) * 0.5, 0, (r.z0 + r.z1) * 0.5);
      m.receiveShadow = true;
      extGroup.add(m);
    }

    const bHalf = BLOCK_SIZE * 0.5;
    const sidewalkRects = subtractRects2D([{ x0: -bHalf, x1: bHalf, z0: -bHalf, z1: bHalf }], groundHoles);
    for (let i = 0; i < sidewalkRects.length; i++) {
      const r = sidewalkRects[i];
      const w = r.x1 - r.x0;
      const d = r.z1 - r.z0;
      if (w <= 0.01 || d <= 0.01) continue;
      const geo = applyBoxWorldUVs(new THREE.BoxGeometry(w, 0.14, d), w, 0.14, d, BLOCK_SIZE);
      tmpGeos.push(geo);
      const m = new THREE.Mesh(geo, mats.sidewalk);
      m.position.set((r.x0 + r.x1) * 0.5, 0.07, (r.z0 + r.z1) * 0.5);
      m.receiveShadow = true;
      extGroup.add(m);
    }

    if (hasSubway) {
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
    }

    const { district } = formatStreetAddress(bx, bz);
    const isMonorail = isYellowMonorailBlock(bx, bz);

    const pushBox = (
      bw: number,
      bh: number,
      bd: number,
      px: number,
      py: number,
      pz: number,
      mat: THREE.Material,
      refU = 8,
      rotX = 0,
      rotY = 0,
      rotZ = 0
    ) => {
      pushBakedBox(extGroup, bw, bh, bd, px, py, pz, mat, refU, rotX, rotY, rotZ);
    };

    const pushCylinder = (
      rTop: number,
      rBot: number,
      bh: number,
      segs: number,
      px: number,
      py: number,
      pz: number,
      mat: THREE.Material,
      rotX = 0,
      rotY = 0,
      rotZ = 0
    ) => {
      const geo = new THREE.CylinderGeometry(rTop, rBot, bh, segs);
      tmpGeos.push(geo);
      const m = new THREE.Mesh(geo, mat);
      m.position.set(px, py, pz);
      if (rotX !== 0 || rotY !== 0 || rotZ !== 0) m.rotation.set(rotX, rotY, rotZ);
      extGroup.add(m);
    };

    const pushCone = (
      radius: number,
      bh: number,
      segs: number,
      px: number,
      py: number,
      pz: number,
      mat: THREE.Material
    ) => {
      const geo = new THREE.ConeGeometry(radius, bh, segs);
      tmpGeos.push(geo);
      const m = new THREE.Mesh(geo, mat);
      m.position.set(px, py, pz);
      extGroup.add(m);
    };

    const pushWin = (
      px: number,
      py: number,
      pz: number,
      rotY: number,
      scaleX = 1.0,
      scaleY = 1.0,
      forceDark = false
    ) => {
      winDummy.position.set(px, py, pz);
      winDummy.rotation.set(0, rotY, 0);
      winDummy.scale.set(scaleX, scaleY, 1);
      winDummy.updateMatrix();
      const mat4 = winDummy.matrix.clone();
      const r = rng();
      if (!forceDark && r < 0.14) windowBatch.lit.push(mat4);
      else if (!forceDark && r < 0.28) windowBatch.boarded.push(mat4);
      else windowBatch.dark.push(mat4);
    };

    /** Builds a watertight pierced masonry wall along X (constant Z) with zero overlapping pieces. */
    const pushPiercedWallAlongX = (
      zMid: number,
      thickness: number,
      x0: number,
      x1: number,
      y0: number,
      y1: number,
      rawOpenings: WallOpening[],
      mat: THREE.Material,
      refU: number,
      addColliders: boolean
    ) => {
      const sorted = rawOpenings
        .map((o) => ({
          a0: Math.max(x0, Math.min(o.a0, o.a1)),
          a1: Math.min(x1, Math.max(o.a0, o.a1)),
          y0: Math.max(y0, o.y0),
          y1: Math.min(y1, o.y1),
          isDoor: o.isDoor,
        }))
        .filter((o) => o.a1 - o.a0 > 0.02 && o.y1 - o.y0 > 0.02)
        .sort((a, b) => a.a0 - b.a0);

      const emitSeg = (sx0: number, sx1: number, sy0: number, sy1: number, collide: boolean) => {
        const bw = sx1 - sx0;
        const bh = sy1 - sy0;
        if (bw < 0.015 || bh < 0.015) return;
        const mx = (sx0 + sx1) * 0.5;
        const my = (sy0 + sy1) * 0.5;
        pushBox(bw, bh, thickness, mx, my, zMid, mat, refU);
        pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, mx, my, zMid, bw, bh, thickness);
        if (collide) {
          colliders.push(
            localBoxToWorldAABB(cx, cz, rotSteps, mx, zMid, bw * 0.5, thickness * 0.5 + 0.02, sy1, sy0 - 0.04)
          );
        }
      };

      let cursor = x0;
      for (let i = 0; i < sorted.length; i++) {
        const op = sorted[i];
        if (op.a0 > cursor + 0.015) {
          emitSeg(cursor, op.a0, y0, y1, addColliders);
        }
        // Spandrel below opening & header above opening
        emitSeg(op.a0, op.a1, y0, op.y0, false);
        emitSeg(op.a0, op.a1, op.y1, y1, false);
        // Window opening blocks walking through, whereas door opening stays completely open!
        if (addColliders && !op.isDoor) {
          colliders.push(
            localBoxToWorldAABB(
              cx,
              cz,
              rotSteps,
              (op.a0 + op.a1) * 0.5,
              zMid,
              (op.a1 - op.a0) * 0.5,
              thickness * 0.5 + 0.02,
              y1,
              y0 - 0.04
            )
          );
        }
        cursor = Math.max(cursor, op.a1);
      }
      if (x1 > cursor + 0.015) {
        emitSeg(cursor, x1, y0, y1, addColliders);
      }
    };

    /** Builds a watertight pierced party wall along Z (constant X) with zero overlapping pieces. */
    const pushPiercedWallAlongZ = (
      xMid: number,
      thickness: number,
      z0: number,
      z1: number,
      y0: number,
      y1: number,
      rawOpenings: WallOpening[],
      mat: THREE.Material,
      refU: number,
      addColliders: boolean
    ) => {
      const sorted = rawOpenings
        .map((o) => ({
          a0: Math.max(z0, Math.min(o.a0, o.a1)),
          a1: Math.min(z1, Math.max(o.a0, o.a1)),
          y0: Math.max(y0, o.y0),
          y1: Math.min(y1, o.y1),
          isDoor: o.isDoor,
        }))
        .filter((o) => o.a1 - o.a0 > 0.02 && o.y1 - o.y0 > 0.02)
        .sort((a, b) => a.a0 - b.a0);

      const emitSeg = (sz0: number, sz1: number, sy0: number, sy1: number, collide: boolean) => {
        const bd = sz1 - sz0;
        const bh = sy1 - sy0;
        if (bd < 0.015 || bh < 0.015) return;
        const mz = (sz0 + sz1) * 0.5;
        const my = (sy0 + sy1) * 0.5;
        pushBox(thickness, bh, bd, xMid, my, mz, mat, refU);
        pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, xMid, my, mz, thickness, bh, bd);
        if (collide) {
          colliders.push(
            localBoxToWorldAABB(cx, cz, rotSteps, xMid, mz, thickness * 0.5 + 0.02, bd * 0.5, sy1, sy0 - 0.04)
          );
        }
      };

      let cursor = z0;
      for (let i = 0; i < sorted.length; i++) {
        const op = sorted[i];
        if (op.a0 > cursor + 0.015) {
          emitSeg(cursor, op.a0, y0, y1, addColliders);
        }
        emitSeg(op.a0, op.a1, y0, op.y0, false);
        emitSeg(op.a0, op.a1, op.y1, y1, false);
        if (addColliders && !op.isDoor) {
          colliders.push(
            localBoxToWorldAABB(
              cx,
              cz,
              rotSteps,
              xMid,
              (op.a0 + op.a1) * 0.5,
              thickness * 0.5 + 0.02,
              (op.a1 - op.a0) * 0.5,
              y1,
              y0 - 0.04
            )
          );
        }
        cursor = Math.max(cursor, op.a1);
      }
      if (z1 > cursor + 0.015) {
        emitSeg(cursor, z1, y0, y1, addColliders);
      }
    };

    const addPiercedSashWindow = (
      wx: number,
      wy0: number,
      wy1: number,
      winW: number,
      wzMid: number,
      wzOut: number,
      normSign: -1 | 1,
      accentMat: THREE.Material
    ) => {
      const winH = wy1 - wy0;
      const winMidY = (wy0 + wy1) * 0.5;
      // Carved stone exterior sill & lintel
      pushBox(winW + 0.24, 0.11, 0.18, wx, wy0 - 0.055, wzOut + normSign * 0.06, accentMat, 4);
      pushBox(winW + 0.32, 0.16, 0.20, wx, wy1 + 0.08, wzOut + normSign * 0.07, accentMat, 4);
      // Dark wood sash jambs framing opening
      for (const jSgn of [-1, 1] as const) {
        pushBox(0.06, winH, wallT + 0.03, wx + jSgn * (winW * 0.5 - 0.03), winMidY, wzMid, mats.storefrontWoodDark, 3);
      }
      // Stepped cross-mullions casting crisp moonlight window-grid shadows onto interior floors & furniture!
      pushBox(0.05, winH - 0.04, 0.07, wx, winMidY, wzMid, mats.storefrontWoodDark, 2);
      pushBox(winW - 0.06, 0.06, 0.046, wx, winMidY, wzMid, mats.storefrontWoodDark, 2);
      pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, wx, winMidY, wzMid, 0.05, winH - 0.04, 0.07);
      pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, wx, winMidY, wzMid, winW - 0.06, 0.06, 0.046);
      // Transparent window glass pane
      pushBox(winW - 0.06, winH - 0.04, 0.02, wx, winMidY, wzMid, imats.glass, 3);
    };

    const bctx: BrownstoneInteriorBuilderCtx = {
      cx,
      cz,
      rotSteps,
      mats,
      imats,
      extGroup,
      tmpExtGeos: tmpGeos,
      intGroup,
      tmpIntGeos,
      colliders,
      staticCasters,
      interiorCasters,
      floors: bsFloors,
      stairs: bsStairs,
      lightSpecs: interiorLightSpecs,
      pushStaticBoxCaster,
    };

    const deferredInteriorSteps: Array<() => void> = [];

    let stoopLanternLights = 0;

    for (let rowIdx = 0; rowIdx < rowSpecs.length; rowIdx++) {
      const row = rowSpecs[rowIdx];
      const outZ = row.outZ;
      const inZ = -outZ as -1 | 1;
      const frontWallZ = row.zCenter + outZ * (houseD * 0.5); // ±19.0
      const rearWallZ = row.zCenter + inZ * (houseD * 0.5); // ±5.8
      const frontWallMidZ = frontWallZ + inZ * (wallT * 0.5);
      const rearWallMidZ = rearWallZ - inZ * (wallT * 0.5);
      const streetWinRotY = outZ > 0 ? 0 : Math.PI;
      const activeHouses = hasSubway && outZ < 0 ? [0, 1, 2] : [0, 1, 2, 3, 4, 5];
      const activeSet = new Set(activeHouses);

      for (let houseIdx = 0; houseIdx < houseXs.length; houseIdx++) {
        if (!activeSet.has(houseIdx)) continue;
        const hx = houseXs[houseIdx];

        // Strict <= 10.10m on monorail blocks so cornice/parapet/chimneys remain <= 10.55m (well below cars at 11.2m)
        const isTallBrownstone = !isMonorail && rng() < 0.45;
        const numFloors: 2 | 3 = isTallBrownstone ? 3 : 2;
        const bodyTopY = isMonorail
          ? 9.52 + rng() * 0.52
          : isTallBrownstone
            ? 11.15 + rng() * 0.85
            : 9.65 + rng() * 0.65;

        const useDark = (houseIdx + rowIdx + (bx & 1)) % 2 === 1;
        const wallMat = useDark ? mats.brownstoneDark : mats.brownstone;
        const accentMat = useDark ? mats.brownstone : mats.brownstoneDark;
        const houseHash = hashCoords(seed, bx * 19 + houseIdx, bz * 23 + rowIdx, 619);

        const pushFrontBox = (
          bw: number,
          bh: number,
          px: number,
          py: number,
          frontOut: number,
          backEmbed: number,
          mat: THREE.Material,
          refU = 8,
          rotX = 0
        ) => {
          const bd = frontOut + backEmbed;
          const pz = frontWallZ + outZ * (frontOut - bd * 0.5);
          pushBox(bw, bh, bd, px, py, pz, mat, refU, rotX);
        };

        // Alternate paired entrance stoop vs bay sides (classic brownstone street rhythm)
        const doorSide: -1 | 1 = houseIdx % 2 === 0 ? 1 : -1;
        const uToX = (u: number) => hx + doorSide * u;
        const vToZ = (v: number) => row.zCenter + inZ * v;
        const stoopX = uToX(1.78);
        const bayX = uToX(-1.44);
        const hasBay = rng() < 0.72;

        const mainTopY = bodyTopY - 0.18;
        const f2CeilY = numFloors === 3 ? BS_F2_CEIL_3F : BS_F2_CEIL_2F;
        const topCeilY = numFloors === 3 ? BS_F3_CEIL_Y : BS_F2_CEIL_2F;
        const bayBaseY = BS_F1_SLAB_TOP;
        const bayTopY = numFloors === 3 ? BS_F3_CEIL_Y - 0.04 : BS_F2_CEIL_2F + 0.12;
        const bayProj = 0.76;

        const overlapsSouthSubway =
          hasSouthSubwayEntry &&
          outZ < 0 &&
          stoopX + 1.38 >= 7.1 &&
          stoopX - 1.38 <= 19.1;
        const fenceOverlapsSouthSubway =
          hasSouthSubwayEntry &&
          outZ < 0 &&
          bayX + 1.48 >= 7.1 &&
          bayX - 1.48 <= 19.1;

        const hasLeftNeighbor = activeSet.has(houseIdx - 1);
        const hasRightNeighbor = activeSet.has(houseIdx + 1);
        const isTunnelCol = !useWestGallery && Math.abs(hx - tunnelX) < 0.1;
        const hasInteriorTunnelPit = isTunnelCol && (rowIdx === 0 || !useBackyardBulkhead);
        const hasBulkheadEntry = useBackyardBulkhead && rowIdx === 1 && isTunnelCol;
        const hasWestGalleryEntry = useWestGallery && houseIdx === 0;

        // 1. Hollow Pierced Brownstone Masonry Shell (Basement + 2 or 3 Floors + Attic/Roof Cap)
        const innerX0 = hx - houseW * 0.5 + wallT;
        const innerX1 = hx + houseW * 0.5 - wallT;

        // 1A. Party Walls (Left & Right): Pierced in basement for continuous block-wide cellar archways!
        const archZ0 = vToZ(BS_ARCH_V_CENTER - BS_ARCH_HALF_W);
        const archZ1 = vToZ(BS_ARCH_V_CENTER + BS_ARCH_HALF_W);
        const archOpening: WallOpening = {
          a0: Math.min(archZ0, archZ1),
          a1: Math.max(archZ0, archZ1),
          y0: BS_BASEMENT_FLOOR_Y,
          y1: BS_ARCH_TOP_Y,
          isDoor: true,
        };
        for (const side of [-1, 1] as const) {
          const pX = hx + side * (houseW * 0.5 - wallT * 0.5);
          const hasNeighbor = side === -1 ? hasLeftNeighbor : hasRightNeighbor;
          // Basement party wall (-0.62 .. 1.66)
          pushPiercedWallAlongZ(
            pX,
            wallT,
            row.zCenter - houseD * 0.5,
            row.zCenter + houseD * 0.5,
            BS_BASEMENT_SLAB_BOT,
            BS_BASEMENT_CEIL_Y,
            hasNeighbor ? [archOpening] : [],
            mats.darkBrick,
            10,
            true
          );
          // Upper-story party wall (1.66 .. topCeilY)
          pushPiercedWallAlongZ(
            pX,
            wallT,
            row.zCenter - houseD * 0.5,
            row.zCenter + houseD * 0.5,
            BS_BASEMENT_CEIL_Y,
            topCeilY,
            [],
            wallMat,
            12,
            true
          );
        }

        // Bridge the 0.06m gap between adjacent houses around the basement archway so no hairline sky crack shows!
        if (hasRightNeighbor) {
          const gapX = hx + houseW * 0.5 + 0.03;
          const azMin = Math.min(archZ0, archZ1);
          const azMax = Math.max(archZ0, archZ1);
          const azMid = (azMin + azMax) * 0.5;
          const aSpan = azMax - azMin;
          // Threshold floor sill, overhead brick lintel & twin jamb seals
          pushBox(0.12, BS_BASEMENT_FLOOR_Y - BS_BASEMENT_SLAB_BOT, aSpan + 0.24, gapX, (BS_BASEMENT_SLAB_BOT + BS_BASEMENT_FLOOR_Y) * 0.5, azMid, imats.basementFloor, 4);
          pushBox(0.12, BS_BASEMENT_CEIL_Y - BS_ARCH_TOP_Y, aSpan + 0.24, gapX, (BS_ARCH_TOP_Y + BS_BASEMENT_CEIL_Y) * 0.5, azMid, mats.darkBrick, 4);
          pushBox(0.12, BS_BASEMENT_CEIL_Y - BS_BASEMENT_SLAB_BOT, 0.16, gapX, (BS_BASEMENT_SLAB_BOT + BS_BASEMENT_CEIL_Y) * 0.5, azMin - 0.08, mats.darkBrick, 4);
          pushBox(0.12, BS_BASEMENT_CEIL_Y - BS_BASEMENT_SLAB_BOT, 0.16, gapX, (BS_BASEMENT_SLAB_BOT + BS_BASEMENT_CEIL_Y) * 0.5, azMax + 0.08, mats.darkBrick, 4);
          // Walkable threshold slab seamlessly connecting neighboring house basements!
          bsFloors.push({
            minX: gapX - 0.36,
            maxX: gapX + 0.36,
            minZ: azMin + 0.02,
            maxZ: azMax - 0.02,
            y: BS_BASEMENT_FLOOR_Y,
          });
        }

        // 1B. Front Street Wall (pierced for barred basement window, parlor entry door, bay alcove & upper sash windows!)
        // Basement front wall (-0.62 .. 1.66) with pierced barred garden-level window under bayX
        pushPiercedWallAlongX(
          frontWallMidZ,
          wallT,
          innerX0,
          innerX1,
          BS_BASEMENT_SLAB_BOT,
          BS_BASEMENT_CEIL_Y,
          [{ a0: bayX - 0.68, a1: bayX + 0.68, y0: 0.46, y1: 1.48 }],
          mats.brownstoneDark,
          8,
          true
        );
        // Barred garden-level basement window glass, sill & wrought-iron security bars (casting shadows!)
        pushBox(1.32, 0.98, 0.02, bayX, 0.97, frontWallMidZ, imats.glass, 2);
        pushFrontBox(1.52, 0.10, bayX, 0.42, 0.155, -0.020, accentMat, 4);
        for (const barOff of [-0.44, 0.0, 0.44]) {
          pushBox(0.045, 0.98, 0.045, bayX + barOff, 0.97, frontWallZ + outZ * 0.08, mats.rustedIron, 2);
          pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, bayX + barOff, 0.97, frontWallZ + outZ * 0.08, 0.045, 0.98, 0.045);
        }

        // Parlor Front Wall (1.66 .. 4.66): Bay alcove/window + Open Parlor Entry Door (or window if overlapsSouthSubway)
        const f1FrontOpenings: WallOpening[] = [];
        if (hasBay) {
          // Wide alcove opening into the hollow projecting bay!
          f1FrontOpenings.push({ a0: bayX - 1.12, a1: bayX + 1.12, y0: BS_F1_FLOOR_Y, y1: 4.54, isDoor: true });
        } else {
          f1FrontOpenings.push({ a0: bayX - 0.76, a1: bayX + 0.76, y0: 2.26, y1: 4.44 });
        }
        if (!overlapsSouthSubway) {
          f1FrontOpenings.push({ a0: stoopX - 0.77, a1: stoopX + 0.77, y0: BS_F1_SLAB_TOP, y1: 4.18, isDoor: true });
        } else {
          f1FrontOpenings.push({ a0: stoopX - 0.64, a1: stoopX + 0.64, y0: 2.26, y1: 4.44 });
        }
        pushPiercedWallAlongX(frontWallMidZ, wallT, innerX0, innerX1, BS_BASEMENT_CEIL_Y, BS_F1_CEIL_Y, f1FrontOpenings, wallMat, 10, true);
        if (!hasBay) {
          addPiercedSashWindow(bayX, 2.26, 4.44, 1.52, frontWallMidZ, frontWallZ, outZ, accentMat);
        }
        if (overlapsSouthSubway) {
          addPiercedSashWindow(stoopX, 2.26, 4.44, 1.28, frontWallMidZ, frontWallZ, outZ, accentMat);
        }

        // Floor 2 Front Wall (4.66 .. f2CeilY)
        const f2FrontOpenings: WallOpening[] = [
          hasBay
            ? { a0: bayX - 1.12, a1: bayX + 1.12, y0: BS_F2_SLAB_TOP, y1: f2CeilY - 0.14, isDoor: true }
            : { a0: bayX - 0.70, a1: bayX + 0.70, y0: 5.30, y1: 6.94 },
          { a0: stoopX - 0.66, a1: stoopX + 0.66, y0: 5.30, y1: 6.94 },
        ];
        pushPiercedWallAlongX(frontWallMidZ, wallT, innerX0, innerX1, BS_F1_CEIL_Y, f2CeilY, f2FrontOpenings, wallMat, 10, true);
        if (!hasBay) {
          addPiercedSashWindow(bayX, 5.30, 6.94, 1.40, frontWallMidZ, frontWallZ, outZ, accentMat);
        }
        addPiercedSashWindow(stoopX, 5.30, 6.94, 1.32, frontWallMidZ, frontWallZ, outZ, accentMat);

        // Floor 3 Front Wall (only on 3-floor tall brownstones: 7.46 .. 10.22)
        if (numFloors === 3) {
          const f3FrontOpenings: WallOpening[] = [
            hasBay
              ? { a0: bayX - 1.12, a1: bayX + 1.12, y0: BS_F3_SLAB_TOP, y1: BS_F3_CEIL_Y - 0.14, isDoor: true }
              : { a0: bayX - 0.70, a1: bayX + 0.70, y0: 8.10, y1: 9.64 },
            { a0: stoopX - 0.66, a1: stoopX + 0.66, y0: 8.10, y1: 9.64 },
          ];
          pushPiercedWallAlongX(frontWallMidZ, wallT, innerX0, innerX1, BS_F2_CEIL_3F, BS_F3_CEIL_Y, f3FrontOpenings, wallMat, 10, true);
          if (!hasBay) {
            addPiercedSashWindow(bayX, 8.10, 9.64, 1.40, frontWallMidZ, frontWallZ, outZ, accentMat);
          }
          addPiercedSashWindow(stoopX, 8.10, 9.64, 1.32, frontWallMidZ, frontWallZ, outZ, accentMat);
        }

        // 1C. Hollow Projecting Carved Brownstone Bay Window (when hasBay)
        if (hasBay) {
          const bayOuterZ = frontWallZ + outZ * bayProj;
          const bayFaceMidZ = bayOuterZ - outZ * (wallT * 0.5);
          const bayW = 2.82;
          const bayHalfW = bayW * 0.5; // 1.41
          const bayCheekZMid = frontWallZ + outZ * (bayProj * 0.5);
          const bayTotalH = bayTopY - bayBaseY;

          // Left & right bay cheeks + colliders + bottom/top caps + inter-floor bay deck slabs
          for (const side of [-1, 1] as const) {
            const cheekX = bayX + side * (bayHalfW - wallT * 0.5);
            pushBox(wallT, bayTotalH, bayProj, cheekX, bayBaseY + bayTotalH * 0.5, bayCheekZMid, wallMat, 8);
            pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, cheekX, bayBaseY + bayTotalH * 0.5, bayCheekZMid, wallT, bayTotalH, bayProj);
            colliders.push(
              localBoxToWorldAABB(cx, cz, rotSteps, cheekX, bayCheekZMid, wallT * 0.5 + 0.02, bayProj * 0.5, bayTopY, bayBaseY)
            );
          }
          pushBox(bayW, 0.18, bayProj + 0.08, bayX, bayBaseY - 0.07, bayCheekZMid, accentMat, 8);
          pushBox(bayW + 0.22, 0.22, bayProj + 0.14, bayX, bayTopY + 0.08, bayCheekZMid, accentMat, 8);
          pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, bayX, bayTopY + 0.08, bayCheekZMid, bayW + 0.22, 0.22, bayProj + 0.14);
          // Inter-floor bay floor decks + walkable floor slabs inside bay alcoves
          const bayInZ = frontWallZ + inZ * 0.30;
          const bayWalkOutZ = bayOuterZ - outZ * 0.18;
          const bayAlcMinZ = Math.min(bayInZ, bayWalkOutZ);
          const bayAlcMaxZ = Math.max(bayInZ, bayWalkOutZ);
          bsFloors.push(
            { minX: bayX - 1.12, maxX: bayX + 1.12, minZ: bayAlcMinZ, maxZ: bayAlcMaxZ, y: BS_F1_FLOOR_Y },
            { minX: bayX - 1.12, maxX: bayX + 1.12, minZ: bayAlcMinZ, maxZ: bayAlcMaxZ, y: BS_F2_SLAB_TOP + 0.02 }
          );
          pushBox(bayW - wallT * 2, 0.16, bayProj, bayX, (BS_F1_CEIL_Y + BS_F2_SLAB_TOP) * 0.5, bayCheekZMid, wallMat, 6);
          pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, bayX, (BS_F1_CEIL_Y + BS_F2_SLAB_TOP) * 0.5, bayCheekZMid, bayW - wallT * 2, 0.16, bayProj);
          if (numFloors === 3) {
            pushBox(bayW - wallT * 2, 0.16, bayProj, bayX, (BS_F2_CEIL_3F + BS_F3_SLAB_TOP) * 0.5, bayCheekZMid, wallMat, 6);
            pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, bayX, (BS_F2_CEIL_3F + BS_F3_SLAB_TOP) * 0.5, bayCheekZMid, bayW - wallT * 2, 0.16, bayProj);
            bsFloors.push({
              minX: bayX - 1.12,
              maxX: bayX + 1.12,
              minZ: bayAlcMinZ,
              maxZ: bayAlcMaxZ,
              y: BS_F3_SLAB_TOP + 0.02,
            });
          }

          // Pierced front bay wall (Floor 1, Floor 2, and Floor 3 if tall)
          pushPiercedWallAlongX(bayFaceMidZ, wallT, bayX - bayHalfW + wallT, bayX + bayHalfW - wallT, bayBaseY, BS_F1_CEIL_Y, [
            { a0: bayX - 0.78, a1: bayX + 0.78, y0: 2.26, y1: 4.44 },
          ], wallMat, 8, true);
          addPiercedSashWindow(bayX, 2.26, 4.44, 1.56, bayFaceMidZ, bayOuterZ, outZ, accentMat);

          pushPiercedWallAlongX(bayFaceMidZ, wallT, bayX - bayHalfW + wallT, bayX + bayHalfW - wallT, BS_F1_CEIL_Y, f2CeilY, [
            { a0: bayX - 0.70, a1: bayX + 0.70, y0: 5.30, y1: 6.94 },
          ], wallMat, 8, true);
          addPiercedSashWindow(bayX, 5.30, 6.94, 1.40, bayFaceMidZ, bayOuterZ, outZ, accentMat);

          if (numFloors === 3) {
            pushPiercedWallAlongX(bayFaceMidZ, wallT, bayX - bayHalfW + wallT, bayX + bayHalfW - wallT, BS_F2_CEIL_3F, BS_F3_CEIL_Y, [
              { a0: bayX - 0.70, a1: bayX + 0.70, y0: 8.10, y1: 9.64 },
            ], wallMat, 8, true);
            addPiercedSashWindow(bayX, 8.10, 9.64, 1.40, bayFaceMidZ, bayOuterZ, outZ, accentMat);
          }
          // Collider across bay front opening so player never steps through glass
          colliders.push(
            localBoxToWorldAABB(cx, cz, rotSteps, bayX, bayFaceMidZ, bayHalfW, wallT * 0.5 + 0.08, bayTopY, bayBaseY)
          );
        }

        // 1D. Rear Alley Wall (pierced for rear garden basement door, cross-block connector & upper sash windows!)
        const rearBaseOpenings: WallOpening[] = [
          // Open rear garden basement door aligned to stoopX
          { a0: stoopX - 0.68, a1: stoopX + 0.68, y0: BS_BASEMENT_FLOOR_Y, y1: 1.56, isDoor: true },
        ];
        if (hasBulkheadEntry) {
          // Bulkhead enters Row 1 House #1 at basement level (-0.56 .. 1.56)
          rearBaseOpenings.push({ a0: tunnelX - 0.88, a1: tunnelX + 0.88, y0: BS_BASEMENT_FLOOR_Y, y1: 1.56, isDoor: true });
        }
        if (hasWestGalleryEntry) {
          // West brick cellar gallery enters House #0 at x in [-21.33, -19.69]
          rearBaseOpenings.push({ a0: -21.33, a1: -19.69, y0: BS_BASEMENT_FLOOR_Y, y1: 1.56, isDoor: true });
        }
        // If subterranean cross-block tunnel descends right through this house's rear wall, pierce its lower foundation too!
        if (hasInteriorTunnelPit) {
          pushPiercedWallAlongX(
            rearWallMidZ,
            wallT,
            innerX0,
            innerX1,
            BS_TUNNEL_FLOOR_Y - 0.08,
            BS_BASEMENT_SLAB_BOT,
            [{ a0: tunnelX - 0.88, a1: tunnelX + 0.88, y0: BS_TUNNEL_FLOOR_Y, y1: BS_TUNNEL_CEIL_Y, isDoor: true }],
            mats.darkBrick,
            8,
            true
          );
          // Keep basement-level opening above stair descent (-0.62 .. -0.14), and seal header (-0.14 .. 1.66) against backyard entry!
          rearBaseOpenings.push({ a0: tunnelX - 0.88, a1: tunnelX + 0.88, y0: BS_BASEMENT_SLAB_BOT, y1: BS_TUNNEL_CEIL_Y, isDoor: true });
          colliders.push(
            localBoxToWorldAABB(
              cx,
              cz,
              rotSteps,
              tunnelX,
              rearWallMidZ,
              0.88,
              wallT * 0.5 + 0.02,
              BS_BASEMENT_CEIL_Y,
              BS_TUNNEL_CEIL_Y
            )
          );
        }
        pushPiercedWallAlongX(rearWallMidZ, wallT, innerX0, innerX1, BS_BASEMENT_SLAB_BOT, BS_BASEMENT_CEIL_Y, rearBaseOpenings, mats.darkBrick, 8, true);

        // Rear garden basement doorway wood trim frame
        for (const jSgn of [-1, 1] as const) {
          pushBox(0.08, 2.12, wallT + 0.04, stoopX + jSgn * 0.66, BS_BASEMENT_FLOOR_Y + 1.06, rearWallMidZ, mats.storefrontWoodDark, 3);
        }
        pushBox(1.44, 0.10, wallT + 0.06, stoopX, 1.58, rearWallMidZ, mats.storefrontWoodDark, 3);

        // Rear Parlor Wall (1.66 .. 4.66)
        pushPiercedWallAlongX(
          rearWallMidZ,
          wallT,
          innerX0,
          innerX1,
          BS_BASEMENT_CEIL_Y,
          BS_F1_CEIL_Y,
          [
            { a0: bayX - 0.72, a1: bayX + 0.72, y0: 2.36, y1: 4.30 },
            { a0: stoopX - 0.66, a1: stoopX + 0.66, y0: 2.36, y1: 4.30 },
          ],
          wallMat,
          10,
          true
        );
        addPiercedSashWindow(bayX, 2.36, 4.30, 1.44, rearWallMidZ, rearWallZ, inZ, accentMat);
        addPiercedSashWindow(stoopX, 2.36, 4.30, 1.32, rearWallMidZ, rearWallZ, inZ, accentMat);

        // Rear Floor 2 Wall (4.66 .. f2CeilY)
        pushPiercedWallAlongX(
          rearWallMidZ,
          wallT,
          innerX0,
          innerX1,
          BS_F1_CEIL_Y,
          f2CeilY,
          [
            { a0: bayX - 0.68, a1: bayX + 0.68, y0: 5.30, y1: 6.94 },
            { a0: stoopX - 0.64, a1: stoopX + 0.64, y0: 5.30, y1: 6.94 },
          ],
          wallMat,
          10,
          true
        );
        addPiercedSashWindow(bayX, 5.30, 6.94, 1.36, rearWallMidZ, rearWallZ, inZ, accentMat);
        addPiercedSashWindow(stoopX, 5.30, 6.94, 1.28, rearWallMidZ, rearWallZ, inZ, accentMat);

        // Rear Floor 3 Wall (only on 3-floor tall brownstones)
        if (numFloors === 3) {
          pushPiercedWallAlongX(
            rearWallMidZ,
            wallT,
            innerX0,
            innerX1,
            BS_F2_CEIL_3F,
            BS_F3_CEIL_Y,
            [
              { a0: bayX - 0.68, a1: bayX + 0.68, y0: 8.10, y1: 9.64 },
              { a0: stoopX - 0.64, a1: stoopX + 0.64, y0: 8.10, y1: 9.64 },
            ],
            wallMat,
            10,
            true
          );
          addPiercedSashWindow(bayX, 8.10, 9.64, 1.36, rearWallMidZ, rearWallZ, inZ, accentMat);
          addPiercedSashWindow(stoopX, 8.10, 9.64, 1.28, rearWallMidZ, rearWallZ, inZ, accentMat);
        }

        // 1E. Solid Attic / Roof Cap Masonry above top interior ceiling (topCeilY .. mainTopY)
        const atticCapH = Math.max(0.28, mainTopY - topCeilY);
        pushBox(houseW, atticCapH, houseD, hx, topCeilY + atticCapH * 0.5, row.zCenter, wallMat, 14);
        pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, hx, topCeilY + atticCapH * 0.5, row.zCenter, houseW, atticCapH, houseD);
        // Classic small attic eyebrow windows on 2-floor brownstones (purely decorative on the solid attic frieze)
        if (numFloors === 2 && mainTopY - topCeilY >= 1.45) {
          const attWinY = topCeilY + 0.92;
          pushWin(bayX, attWinY, frontWallZ + outZ * 0.05, streetWinRotY, 0.72, 0.40, true);
          pushWin(stoopX, attWinY, frontWallZ + outZ * 0.05, streetWinRotY, 0.72, 0.40, true);
        }

        // 2. Rusticated Water-Table Belt Course (y = 1.78 .. 1.94, cleanly split clear of open Parlor Front Door!)
        if (!overlapsSouthSubway) {
          const beltMinX = hx - (houseW - 0.10) * 0.5;
          const beltMaxX = hx + (houseW - 0.10) * 0.5;
          const doorGapMin = stoopX - 0.90;
          const doorGapMax = stoopX + 0.90;
          if (doorGapMin - beltMinX > 0.08) {
            pushFrontBox(doorGapMin - beltMinX, 0.16, (beltMinX + doorGapMin) * 0.5, 1.86, 0.13, 0.115, accentMat, 8);
          }
          if (beltMaxX - doorGapMax > 0.08) {
            pushFrontBox(beltMaxX - doorGapMax, 0.16, (doorGapMax + beltMaxX) * 0.5, 1.86, 0.13, 0.115, accentMat, 8);
          }
        } else {
          pushFrontBox(houseW - 0.10, 0.16, hx, 1.86, 0.13, 0.115, accentMat, 8);
        }

        // 3. Walkable Exterior 6-Step Carved Brownstone Front Stoop & Forecourt (strictly skipped over south subway stairs)
        if (!overlapsSouthSubway) {
          const landingTopY = BS_F1_SLAB_TOP;
          // Upper stoop landing platform (flush with Parlor floor!)
          pushFrontBox(
            1.84,
            landingTopY - 0.09,
            stoopX,
            0.09 + (landingTopY - 0.09) * 0.5,
            0.94,
            0.075,
            wallMat,
            6
          );
          // 6 carved ascending brownstone stair treads stepping inward
          for (let step = 0; step < 6; step++) {
            const stepTopY = 0.36 + step * 0.24;
            const stepMinY = 0.07 + step * 0.12;
            const treadFrontOff = 2.46 - step * 0.25;
            const treadDepth = 0.34;
            const treadW = step % 2 === 0 ? 1.87 : 1.90;
            pushBox(
              treadW,
              stepTopY - stepMinY,
              treadDepth,
              stoopX,
              (stepMinY + stepTopY) * 0.5,
              frontWallZ + outZ * (treadFrontOff - treadDepth * 0.5),
              step % 2 === 0 ? mats.brownstoneDark : mats.brownstone,
              4
            );
          }

          // Flanking carved cheek walls, ramped stringers, and front newel posts (clear 1.76m chute!)
          for (const cheekSide of [-1, 1]) {
            const cxOff = stoopX + cheekSide * 1.02;
            pushFrontBox(0.25, 1.94, cxOff, 0.05 + 0.97, 1.11, 0.030, mats.brownstoneDark, 6);
            pushBox(
              0.22,
              1.18,
              1.38,
              cxOff,
              0.86,
              frontWallZ + outZ * 1.62,
              mats.brownstoneDark,
              6,
              outZ * 0.58
            );
            pushBox(0.31, 1.02, 0.36, cxOff, 0.04 + 0.51, frontWallZ + outZ * 2.40, mats.brownstoneDark, 4);
            pushBox(0.36, 0.12, 0.42, cxOff, 1.11, frontWallZ + outZ * 2.40, accentMat, 4);
            pushBox(0.14, 0.14, 0.14, cxOff, 1.22, frontWallZ + outZ * 2.40, mats.agedBrass, 2);
            pushBox(0.07, 0.06, 1.68, cxOff, 1.82, frontWallZ + outZ * 1.66, mats.rustedIron, 4, outZ * 0.64);
            pushBox(0.05, 0.44, 0.05, cxOff, 2.16, frontWallZ + outZ * 0.96, mats.rustedIron, 2);
            pushBox(0.05, 0.38, 0.05, cxOff, 1.36, frontWallZ + outZ * 2.34, mats.rustedIron, 2);

            // Slim cheek-wall collider leaving the entire 1.76m center stoop staircase walkable!
            colliders.push(
              localBoxToWorldAABB(
                cx,
                cz,
                rotSteps,
                cxOff,
                frontWallZ + outZ * 1.24,
                0.14,
                1.30,
                2.55,
                0.0
              )
            );
          }

          // Walkable stoop stair flight (sidewalk 0.14 -> stoop landing 1.84) & upper landing slab into parlor
          const stoopBotZ = frontWallZ + outZ * 2.50;
          const stoopTopZ = frontWallZ + outZ * 0.94;
          bsStairs.push({
            minX: stoopX - 0.86,
            maxX: stoopX + 0.86,
            minZ: Math.min(stoopBotZ, stoopTopZ),
            maxZ: Math.max(stoopBotZ, stoopTopZ),
            axis: 'z',
            dir: stoopTopZ > stoopBotZ ? 1 : -1,
            yLow: 0.14,
            yHigh: BS_F1_FLOOR_Y,
          });
          const landInZ = frontWallZ + inZ * 0.42;
          bsFloors.push({
            minX: stoopX - 0.86,
            maxX: stoopX + 0.86,
            minZ: Math.min(stoopTopZ, landInZ),
            maxZ: Math.max(stoopTopZ, landInZ),
            y: BS_F1_FLOOR_Y,
          });

          // Parlor Entrance Door Surround Jambs (stopped cleanly between landing & header), Brass Threshold & Transom
          const jambBotY = BS_F1_SLAB_TOP + 0.004;
          const jambTopY = 4.12;
          pushFrontBox(0.14, jambTopY - jambBotY, stoopX - 0.82, (jambBotY + jambTopY) * 0.5, 0.16, 0.045, accentMat, 4);
          pushFrontBox(0.14, jambTopY - jambBotY, stoopX + 0.82, (jambBotY + jambTopY) * 0.5, 0.16, 0.045, accentMat, 4);
          pushFrontBox(1.78, 0.12, stoopX, 4.18, 0.16, 0.045, accentMat, 4);
          // Beveled brass sill plate (+3mm above slab/stoop, +7mm proud of hardwood -> zero floor-door coplanar!)
          pushBox(1.53, 0.024, wallT + 0.014, stoopX, BS_F1_SLAB_TOP + 0.015, frontWallMidZ, mats.agedBrass, 2);
          // Warm leaded parlor transom & carved stone pediment cap
          pushFrontBox(1.36, 0.32, stoopX, 4.40, 0.16, 0.02, imats.transomGlass, 4);
          pushFrontBox(2.12, 0.24, stoopX, 4.75, 0.30, 0.060, mats.brownstoneDark, 6);

          // Brass parlor coach lantern beside doorway
          const lanternX = stoopX - doorSide * 1.02;
          pushFrontBox(0.10, 0.10, lanternX, 3.45, 0.215, 0.015, mats.agedBrass, 2);
          pushBox(0.16, 0.26, 0.16, lanternX, 3.60, frontWallZ + outZ * 0.17, mats.windowWarmLit, 2);
          pushBox(0.20, 0.08, 0.20, lanternX, 3.76, frontWallZ + outZ * 0.17, mats.agedBrass, 2);

          if (stoopLanternLights < 2 && rng() < 0.38) {
            stoopLanternLights++;
            pushLightAnchor(
              lightAnchors,
              cx,
              cz,
              rotSteps,
              lanternX,
              3.55,
              frontWallZ + outZ * 0.72,
              0xffbc68,
              4.2,
              10.5,
              2.0,
              (houseIdx + rowIdx * 6) * 0.73,
              false
            );
          }

          pushStaticBoxCaster(
            staticCasters,
            cx,
            cz,
            rotSteps,
            stoopX,
            0.96,
            frontWallZ + outZ * 1.15,
            2.12,
            1.65,
            2.25
          );
        } else {
          // Decorative flush garden-level alternate door when facing south subway stairwell
          pushFrontBox(1.52, 2.46, stoopX, 0.09 + 1.23, 0.16, 0.045, mats.mahoganyWood, 4);
          pushFrontBox(1.78, 0.20, stoopX, 2.60, 0.23, 0.060, accentMat, 4);
        }

        // Low wrought-iron front areaway fence protecting the garden-level forecourt next to the stoop
        if (!fenceOverlapsSouthSubway) {
          pushBox(2.88, 0.18, 0.24, bayX, 0.075 + 0.09, frontWallZ + outZ * 2.34, mats.brownstoneDark, 4);
          pushBox(2.82, 0.06, 0.07, bayX, 1.14, frontWallZ + outZ * 2.34, mats.rustedIron, 2);
          pushBox(2.82, 0.05, 0.07, bayX, 0.34, frontWallZ + outZ * 2.34, mats.rustedIron, 2);
          for (let p = -1.26; p <= 1.27; p += 0.28) {
            pushBox(0.045, 0.88, 0.045, bayX + p, 0.68, frontWallZ + outZ * 2.34, mats.rustedIron, 2);
          }
        }

        // 4. Walkable Sunken Rear Garden Steps (Backyard 0.168 -> Basement -0.56)
        const rearStepBotZ = rearWallZ + inZ * 0.02;
        const rearStepTopZ = rearWallZ + inZ * 1.22;
        for (let si = 0; si < 4; si++) {
          const t = (si + 0.5) / 4;
          const sz = THREE.MathUtils.lerp(rearStepBotZ, rearStepTopZ, t);
          const sy = THREE.MathUtils.lerp(BS_BASEMENT_FLOOR_Y, YARD_TOP_Y, t);
          pushBox(1.40, 0.16, 0.34, stoopX, sy - 0.08, sz, mats.brownstone, 3);
        }
        // Concrete bottom well floor & flanking low stone areaway cheek curbs
        pushBox(1.48, 0.08, 1.32, stoopX, BS_BASEMENT_FLOOR_Y - 0.04, rearWallZ + inZ * 0.62, imats.basementFloor, 4);
        for (const side of [-1, 1] as const) {
          const curbX = stoopX + side * 0.78;
          pushBox(0.16, 0.96, 1.26, curbX, BS_BASEMENT_FLOOR_Y + 0.48, rearWallZ + inZ * 0.62, mats.brownstoneDark, 4);
          colliders.push(
            localBoxToWorldAABB(
              cx,
              cz,
              rotSteps,
              curbX,
              rearWallZ + inZ * 0.62,
              0.08,
              0.63,
              0.55,
              BS_BASEMENT_SLAB_BOT
            )
          );
        }
        bsStairs.push({
          minX: stoopX - 0.68,
          maxX: stoopX + 0.68,
          minZ: Math.min(rearStepBotZ, rearStepTopZ),
          maxZ: Math.max(rearStepBotZ, rearStepTopZ),
          axis: 'z',
          dir: rearStepTopZ > rearStepBotZ ? 1 : -1,
          yLow: BS_BASEMENT_FLOOR_Y,
          yHigh: YARD_TOP_Y,
        });
        // Walkable rear doorway threshold into the basement
        bsFloors.push({
          minX: stoopX - 0.68,
          maxX: stoopX + 0.68,
          minZ: Math.min(rearWallZ - inZ * 0.40, rearStepBotZ),
          maxZ: Math.max(rearWallZ - inZ * 0.40, rearStepBotZ),
          y: BS_BASEMENT_FLOOR_Y,
        });

        // 5. Emit structural inter-floor slabs immediately & defer furnished interior baking until player approaches
        const houseInteriorParams = {
          hx,
          zCenter: row.zCenter,
          outZ,
          inZ,
          doorSide,
          numFloors,
          hasBay,
          bayProj,
          bayTopY,
          overlapsSouthSubway,
          houseHash,
          isTunnelHouse: hasInteriorTunnelPit,
          hasWestGalleryEntry,
          hasBasementLamp: (houseIdx + rowIdx) % 2 === 0,
        };
        buildBrownstoneStructuralSlabs(bctx, houseInteriorParams);
        deferredInteriorSteps.push(() => {
          const houseIntGroup = new THREE.Group();
          const houseTmpGeos: THREE.BufferGeometry[] = [];
          bctx.intGroup = houseIntGroup;
          bctx.tmpIntGeos = houseTmpGeos;
          buildSingleBrownstoneInterior(bctx, houseInteriorParams, true);
          const bakedHouseParts = bakeGroupToParts(houseIntGroup, (g) => g);
          for (let gi = 0; gi < houseTmpGeos.length; gi++) houseTmpGeos[gi].dispose();
          for (let pi = 0; pi < bakedHouseParts.length; pi++) {
            const part = bakedHouseParts[pi];
            const m = new THREE.Mesh(part.geo, part.mat);
            m.castShadow = !isSoftwareGl;
            m.receiveShadow = true;
            localIntRotGroup.add(m);
          }
        });

        // Rain shelter enclosing the entire house + basement
        pushRainShelterBox(
          rainShelters,
          cx,
          cz,
          rotSteps,
          hx,
          row.zCenter,
          houseW * 0.5,
          houseD * 0.5,
          -2.6,
          bodyTopY + 0.2
        );

        // 6. Bracketed Brownstone Roof Cornice, Inset Tar-Paper Roof & Chimneys
        const corniceCenterY = bodyTopY - 0.12;
        pushBox(houseW + 0.04, 0.34, houseD + 0.28, hx, corniceCenterY, row.zCenter, mats.brownstoneDark, 10);
        pushBox(houseW + 0.02, 0.20, 0.54, hx, bodyTopY + 0.12, frontWallZ + outZ * 0.20, mats.brownstoneDark, 8);
        if (houseIdx === 0 || houseIdx === 4 || houseIdx % 2 === 0) {
          const cSide = houseIdx === 0 ? -1 : 1;
          pushRainSpout(
            rainSpouts,
            cx,
            cz,
            rotSteps,
            hx + cSide * (houseW * 0.49),
            bodyTopY + 0.04,
            frontWallZ + outZ * 0.45,
            0.14,
            cSide * 0.55,
            outZ,
            'overhang'
          );
        }
        pushRainSpout(
          rainSpouts,
          cx,
          cz,
          rotSteps,
          stoopX + doorSide * 1.04,
          4.64,
          frontWallZ + outZ * 0.32,
          0.14,
          doorSide * 0.6,
          outZ,
          'porch'
        );
        for (const brX of [-2.8, -1.0, 1.0, 2.8]) {
          pushBox(0.22, 0.34, 0.40, hx + brX, bodyTopY - 0.14, frontWallZ + outZ * 0.16, mats.brownstoneDark, 4);
        }

        const roofTopY = bodyTopY + 0.14;
        pushBox(houseW - 0.44, 0.16, houseD - 0.44, hx, roofTopY - 0.08, row.zCenter, mats.tarPaperRoof, 8);
        const curbTopY = bodyTopY + 0.28;
        const curbH = 0.24;
        const curbW = 0.22;
        pushBox(houseW - 0.06, curbH, curbW, hx, curbTopY - curbH * 0.5, row.zCenter - houseD * 0.5 + curbW * 0.5 + 0.03, wallMat, 6);
        pushBox(houseW - 0.06, curbH, curbW, hx, curbTopY - curbH * 0.5, row.zCenter + houseD * 0.5 - curbW * 0.5 - 0.03, wallMat, 6);
        pushBox(curbW, curbH, houseD - curbW * 2 - 0.14, hx - houseW * 0.5 + curbW * 0.5 + 0.03, curbTopY - curbH * 0.5, row.zCenter, wallMat, 6);
        pushBox(curbW, curbH, houseD - curbW * 2 - 0.14, hx + houseW * 0.5 - curbW * 0.5 - 0.03, curbTopY - curbH * 0.5, row.zCenter, wallMat, 6);

        // Rooftop chimney stack (strictly <= 10.52m on monorail blocks)
        let chimTopY = roofTopY;
        const chimX = hx + (houseIdx % 2 === 0 ? -2.2 : 2.2);
        const chimZ = row.zCenter + inZ * 3.1;
        const maxAllowChimH = isMonorail ? Math.max(0.26, 10.50 - roofTopY) : 0.92;
        const chimH = Math.min(0.88, maxAllowChimH);
        chimTopY = roofTopY + chimH;
        pushBox(0.88, chimH + 0.08, 0.88, chimX, roofTopY + chimH * 0.5 - 0.04, chimZ, mats.darkBrick, 6);
        pushBox(1.02, 0.08, 1.02, chimX, chimTopY + 0.02, chimZ, mats.sootConcrete, 6);

        // 7. Compact Rear Wrought-Iron Fire Escape Balconies (kept clear of |x| < 6.8 for central u=0 monorail bent)
        if (Math.abs(hx) >= 7.2) {
          if (rng() < 0.72) {
            const feCenterZ = rearWallZ + inZ * 0.30;
            for (const balY of [4.85, 7.15]) {
              if (balY > bodyTopY - 1.2) continue;
              pushBox(2.4, 0.08, 0.66, bayX, balY, feCenterZ, mats.rustedIron, 4);
              pushBox(2.44, 0.06, 0.07, bayX, balY + 0.74, rearWallZ + inZ * 0.56, mats.rustedIron, 2);
              for (const pOff of [-1.14, -0.38, 0.38, 1.14]) {
                pushBox(0.045, 0.70, 0.04, bayX + pOff, balY + 0.38, rearWallZ + inZ * 0.56, mats.rustedIron, 2);
              }
            }
            pushBox(0.42, 2.45, 0.06, bayX + 0.45, 6.02, rearWallZ + inZ * 0.36, mats.rustedIron, 2, inZ * 0.24);
          }
        }

        skyObstacles.push(
          localBoxToWorldAABB(cx, cz, rotSteps, hx, row.zCenter, houseW * 0.5 + 0.4, houseD * 0.5 + 0.4, chimTopY + 0.6)
        );
        pushStaticBoxCaster(
          staticCasters,
          cx,
          cz,
          rotSteps,
          chimX,
          (roofTopY + chimTopY) * 0.5,
          chimZ,
          0.92,
          chimTopY - roofTopY,
          0.92
        );
      }
    }

    // Build Block-Wide Cross-Row Basement Connector (connects Row 0 <-> Row 1 across the block!)
    buildCrossBlockBasementConnector(bctx, {
      mode: connectorMode,
      tunnelX,
      extGroup,
      tmpExtGeos: tmpGeos,
      staticCasters,
    });
    if (useWestGallery) {
      pushRainShelterBox(rainShelters, cx, cz, rotSteps, -20.51, 0, 1.06, 5.9, -1.0, BS_F1_SLAB_TOP + 0.2);
    } else if (useBackyardBulkhead) {
      pushRainShelterBox(rainShelters, cx, cz, rotSteps, tunnelX, 3.7, 1.12, 2.2, -2.6, BS_F1_SLAB_TOP + 0.2);
    }

    // End-wall upper windows on outer row ends & subway recess end
    for (const row of rowSpecs) {
      const eastEnd = hasSubway && row.outZ < 0 ? -0.03 : 21.57;
      for (const endX of [-21.57, eastEnd]) {
        const endNormSign = endX < 0 ? -1 : 1;
        const rotY = endNormSign > 0 ? Math.PI / 2 : -Math.PI / 2;
        for (const wzOffset of [-2.8, 2.8]) {
          for (const wy of [5.95, 8.15]) {
            pushWin(endX + endNormSign * 0.05, wy, row.zCenter + wzOffset, rotY, 0.88, 0.82, true);
          }
        }
      }
    }

    // 8. Private Fenced Backyards (Wood & Brick Fences, Mews Walkway & Walkable Gates)
    const MEWS_HALF_W = 1.35;
    const isNearMonoLeg = (px: number, pz: number, padX = 1.75, padZ = 1.75): boolean => {
      if (!isMonorail) return false;
      return (
        (Math.abs(px + 4.42) < padX && Math.abs(pz + 4.42) < padZ) ||
        (Math.abs(px - 4.42) < padX && Math.abs(pz - 4.42) < padZ)
      );
    };

    type FenceNodeKind = 'wood' | 'brick' | 'wall';
    const pushWoodPost = (px: number, pz: number) => {
      pushBox(0.14, 1.94, 0.14, px, 0.12 + 0.97, pz, mats.storefrontWoodDark, 4);
      pushBox(0.18, 0.05, 0.18, px, 2.05 + 0.025, pz, mats.mahoganyWood, 4);
    };
    const pushBrickPier = (px: number, pz: number, stoneMat: THREE.Material) => {
      pushBox(0.38, 1.9, 0.38, px, 0.15 + 0.95, pz, mats.darkBrick, 6);
      pushBox(0.46, 0.1, 0.46, px, 2.04 + 0.05, pz, stoneMat, 6);
    };

    const buildWoodFenceSpan = (
      x0: number,
      z0: number,
      x1: number,
      z1: number,
      startNode: FenceNodeKind,
      endNode: FenceNodeKind,
      normSign: -1 | 1,
      addCollider = true
    ) => {
      const alongX = Math.abs(z1 - z0) < 1e-4;
      const len = alongX ? Math.abs(x1 - x0) : Math.abs(z1 - z0);
      if (len < 0.25) return;
      const dir = alongX ? (x1 >= x0 ? 1 : -1) : z1 >= z0 ? 1 : -1;
      const nSub = len > 2.35 ? Math.max(2, Math.round(len / 2.15)) : 1;
      const subPts: Array<{ x: number; z: number; kind: FenceNodeKind }> = [];
      for (let i = 0; i <= nSub; i++) {
        const t = i / nSub;
        const kind: FenceNodeKind = i === 0 ? startNode : i === nSub ? endNode : 'wood';
        subPts.push({
          x: THREE.MathUtils.lerp(x0, x1, t),
          z: THREE.MathUtils.lerp(z0, z1, t),
          kind,
        });
        if (i > 0 && i < nSub) {
          pushWoodPost(subPts[i].x, subPts[i].z);
        }
      }

      for (let i = 0; i < nSub; i++) {
        const a = subPts[i];
        const b = subPts[i + 1];
        const bayLen = alongX ? Math.abs(b.x - a.x) : Math.abs(b.z - a.z);
        const railInA = a.kind === 'brick' ? 0.155 : a.kind === 'wall' ? 0.04 : 0.05;
        const railInB = b.kind === 'brick' ? 0.155 : b.kind === 'wall' ? 0.04 : 0.05;
        const railLen = bayLen - railInA - railInB;
        if (railLen > 0.08) {
          const midS =
            (alongX ? (a.x + b.x) * 0.5 : (a.z + b.z) * 0.5) +
            dir * ((railInA - railInB) * 0.5);
          const railNormOff = normSign * 0.012;
          const rx = alongX ? midS : a.x + railNormOff;
          const rz = alongX ? a.z + railNormOff : midS;
          const trimX = alongX ? midS : a.x;
          const trimZ = alongX ? a.z : midS;
          for (const railY of [YARD_TOP_Y + 0.44, YARD_TOP_Y + 1.44]) {
            pushBox(
              alongX ? railLen : 0.044,
              0.09,
              alongX ? 0.044 : railLen,
              rx,
              railY,
              rz,
              mats.storefrontWoodDark,
              4
            );
          }
          pushBox(
            alongX ? railLen : 0.095,
            0.045,
            alongX ? 0.095 : railLen,
            trimX,
            YARD_TOP_Y + 1.835,
            trimZ,
            mats.mahoganyWood,
            4
          );
        }

        const pickInA = a.kind === 'brick' ? 0.215 : a.kind === 'wall' ? 0.045 : 0.092;
        const pickInB = b.kind === 'brick' ? 0.215 : b.kind === 'wall' ? 0.045 : 0.092;
        const clearLen = bayLen - pickInA - pickInB;
        if (clearLen >= 0.18) {
          const pw = Math.min(0.2, clearLen * 0.92);
          const nPickets = Math.max(1, Math.floor((clearLen + 0.025) / 0.23));
          const p0S = (alongX ? a.x : a.z) + dir * (pickInA + pw * 0.5);
          const p1S = (alongX ? b.x : b.z) - dir * (pickInB + pw * 0.5);
          const picNormOff = -normSign * 0.036;
          for (let k = 0; k < nPickets; k++) {
            const pS = nPickets === 1 ? (p0S + p1S) * 0.5 : THREE.MathUtils.lerp(p0S, p1S, k / (nPickets - 1));
            const pH = 1.66 + (k % 4) * 0.028;
            const px = alongX ? pS : a.x + picNormOff;
            const pz = alongX ? a.z + picNormOff : pS;
            pushBox(
              alongX ? pw : 0.032,
              pH,
              alongX ? 0.032 : pw,
              px,
              YARD_TOP_Y + 0.02 + pH * 0.5,
              pz,
              mats.weatheredWood,
              4
            );
          }
        }
      }

      const midX = (x0 + x1) * 0.5;
      const midZ = (z0 + z1) * 0.5;
      const casterW = alongX ? len : 0.16;
      const casterD = alongX ? 0.16 : len;
      pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, midX, YARD_TOP_Y + 0.94, midZ, casterW, 1.88, casterD);
      if (addCollider) {
        colliders.push(
          localBoxToWorldAABB(
            cx,
            cz,
            rotSteps,
            midX,
            midZ,
            alongX ? len * 0.5 + 0.08 : 0.18,
            alongX ? 0.18 : len * 0.5 + 0.08,
            YARD_TOP_Y + 2.05,
            0.0
          )
        );
      }
    };

    const buildBrickFenceSpan = (
      x0: number,
      z0: number,
      x1: number,
      z1: number,
      startNode: FenceNodeKind,
      endNode: FenceNodeKind,
      stoneMat: THREE.Material,
      addCollider = true
    ) => {
      const alongX = Math.abs(z1 - z0) < 1e-4;
      const len = alongX ? Math.abs(x1 - x0) : Math.abs(z1 - z0);
      if (len < 0.35) return;
      const dir = alongX ? (x1 >= x0 ? 1 : -1) : z1 >= z0 ? 1 : -1;
      const nSub = len > 3.6 ? 2 : 1;
      const subPts: Array<{ x: number; z: number; kind: FenceNodeKind }> = [];
      for (let i = 0; i <= nSub; i++) {
        const t = i / nSub;
        const kind: FenceNodeKind = i === 0 ? startNode : i === nSub ? endNode : 'brick';
        subPts.push({
          x: THREE.MathUtils.lerp(x0, x1, t),
          z: THREE.MathUtils.lerp(z0, z1, t),
          kind,
        });
        if (i > 0 && i < nSub) {
          pushBrickPier(subPts[i].x, subPts[i].z, stoneMat);
        }
      }

      for (let i = 0; i < nSub; i++) {
        const a = subPts[i];
        const b = subPts[i + 1];
        const bayLen = alongX ? Math.abs(b.x - a.x) : Math.abs(b.z - a.z);
        const inA = a.kind === 'brick' ? 0.155 : a.kind === 'wall' ? 0.04 : 0.055;
        const inB = b.kind === 'brick' ? 0.155 : b.kind === 'wall' ? 0.04 : 0.055;
        const wallLen = bayLen - inA - inB;
        if (wallLen > 0.12) {
          const midS = (alongX ? (a.x + b.x) * 0.5 : (a.z + b.z) * 0.5) + dir * ((inA - inB) * 0.5);
          const wx = alongX ? midS : a.x;
          const wz = alongX ? a.z : midS;
          pushBox(alongX ? wallLen : 0.22, 1.69, alongX ? 0.22 : wallLen, wx, 0.13 + 0.845, wz, mats.darkBrick, 8);
        }

        const copInA = a.kind === 'brick' ? 0.175 : a.kind === 'wall' ? 0.055 : 0.068;
        const copInB = b.kind === 'brick' ? 0.175 : b.kind === 'wall' ? 0.055 : 0.068;
        const copLen = bayLen - copInA - copInB;
        if (copLen > 0.12) {
          const midS = (alongX ? (a.x + b.x) * 0.5 : (a.z + b.z) * 0.5) + dir * ((copInA - copInB) * 0.5);
          const wx = alongX ? midS : a.x;
          const wz = alongX ? a.z : midS;
          pushBox(alongX ? copLen : 0.28, 0.1, alongX ? 0.28 : copLen, wx, 1.8 + 0.05, wz, stoneMat, 6);
        }
      }

      const midX = (x0 + x1) * 0.5;
      const midZ = (z0 + z1) * 0.5;
      const casterW = alongX ? len : 0.28;
      const casterD = alongX ? 0.28 : len;
      pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, midX, 0.14 + 0.9, midZ, casterW, 1.8, casterD);
      if (addCollider) {
        colliders.push(
          localBoxToWorldAABB(
            cx,
            cz,
            rotSteps,
            midX,
            midZ,
            alongX ? len * 0.5 + 0.1 : 0.22,
            alongX ? 0.22 : len * 0.5 + 0.1,
            2.15,
            0.0
          )
        );
      }
    };

    for (let rowIdx = 0; rowIdx < rowSpecs.length; rowIdx++) {
      const row = rowSpecs[rowIdx];
      const outZ = row.outZ;
      const inZ = -outZ as -1 | 1;
      const rearWallZ = row.zCenter + inZ * (houseD * 0.5);
      const mewsZ = -inZ * MEWS_HALF_W;
      const activeHouses = hasSubway && outZ < 0 ? [0, 1, 2] : [0, 1, 2, 3, 4, 5];
      const activeSet = new Set(activeHouses);

      const rowFenceMode = hashCoords(seed, bx, bz, 811 + rowIdx * 31) % 3;
      const lotFenceKind = (hIdx: number): 'wood' | 'brick' =>
        rowFenceMode === 0
          ? 'wood'
          : rowFenceMode === 1
            ? 'brick'
            : (hIdx + rowIdx) % 2 === 0
              ? 'wood'
              : 'brick';
      const stoneTrimMat = (bx + rowIdx) % 2 === 0 ? mats.limestone : mats.brownstoneDark;

      const boundaryKinds: FenceNodeKind[] = new Array(7).fill('wood');
      for (let bIdx = 0; bIdx <= 6; bIdx++) {
        if (useWestGallery && bIdx === 0) {
          boundaryKinds[0] = 'wall';
          continue;
        }
        const leftActive = bIdx > 0 && activeSet.has(bIdx - 1);
        const rightActive = bIdx < 6 && activeSet.has(bIdx);
        if (!leftActive && !rightActive) continue;
        const bxPos = -21.6 + bIdx * 7.2;
        const leftK = leftActive ? lotFenceKind(bIdx - 1) : null;
        const rightK = rightActive ? lotFenceKind(bIdx) : null;
        const bKind: 'wood' | 'brick' = leftK === 'brick' || rightK === 'brick' ? 'brick' : 'wood';
        boundaryKinds[bIdx] = bKind;
        if (bKind === 'brick') {
          pushBrickPier(bxPos, mewsZ, stoneTrimMat);
          buildBrickFenceSpan(bxPos, rearWallZ, bxPos, mewsZ, 'wall', bKind, stoneTrimMat, true);
        } else {
          pushWoodPost(bxPos, mewsZ);
          buildWoodFenceSpan(bxPos, rearWallZ, bxPos, mewsZ, 'wall', bKind, bIdx % 2 === 0 ? 1 : -1, true);
        }
      }

      for (const hIdx of activeHouses) {
        const hx = houseXs[hIdx];
        const doorSide = hIdx % 2 === 0 ? 1 : -1;
        const stoopX = hx + doorSide * 1.78;
        const lotKind = lotFenceKind(hIdx);
        const leftX = useWestGallery && hIdx === 0 ? -19.45 : hx - 3.6;
        const rightX = hx + 3.6;
        const leftCorner = boundaryKinds[hIdx];
        const rightCorner = boundaryKinds[hIdx + 1];

        // Grass / soil backyard ground pad (cut cleanly around rear basement areaway steps, gallery & bulkhead!)
        const yardMat = (hashCoords(seed, bx, bz, 841 + rowIdx * 17 + hIdx) % 4) === 0 ? mats.yardDirt : mats.gardenGrass;
        const yz0 = Math.min(rearWallZ, mewsZ) + 0.14;
        const yz1 = Math.max(rearWallZ, mewsZ) - 0.14;
        const yardHoles: Rect2D[] = [...rearAreawayHoles];
        if (useWestGallery) {
          yardHoles.push({ x0: -21.6, x1: -19.42, z0: -6.0, z1: 6.0 });
        }
        if (useBackyardBulkhead) {
          yardHoles.push({ x0: tunnelX - 1.16, x1: tunnelX + 1.16, z0: 1.50, z1: 6.0 });
        }
        const yardRects = subtractRects2D([{ x0: leftX + 0.24, x1: rightX - 0.24, z0: yz0, z1: yz1 }], yardHoles);
        for (let yi = 0; yi < yardRects.length; yi++) {
          const yr = yardRects[yi];
          const yw = yr.x1 - yr.x0;
          const yd = yr.z1 - yr.z0;
          if (yw <= 0.04 || yd <= 0.04) continue;
          pushBox(yw, 0.044, yd, (yr.x0 + yr.x1) * 0.5, YARD_TOP_Y - 0.022, (yr.z0 + yr.z1) * 0.5, yardMat, 6);
        }

        // Rear stone patio apron just past the sunken basement steps (trimmed clear of backyard bulkhead masonry!)
        const patioZ = rearWallZ + inZ * 1.85;
        let patioX0 = stoopX - 1.10;
        let patioX1 = stoopX + 1.10;
        if (useBackyardBulkhead && rowIdx === 1 && Math.abs(hx - tunnelX) < 0.1) {
          patioX1 = Math.min(patioX1, tunnelX - 1.14);
        }
        const patioW = patioX1 - patioX0;
        const patioMidX = (patioX0 + patioX1) * 0.5;
        if (patioW > 0.2 && !isNearMonoLeg(patioMidX, patioZ, 2.25, 1.95)) {
          pushBox(patioW, 0.044, 1.10, patioMidX, YARD_TOP_Y + 0.004, patioZ, stoneTrimMat, 4);
        }

        // Mews back fence with centered rear gate aligned to stoopX
        const gateHalfW = 0.88;
        const gL = stoopX - gateHalfW;
        const gR = stoopX + gateHalfW;
        if (lotKind === 'brick') {
          pushBrickPier(gL, mewsZ, stoneTrimMat);
          pushBrickPier(gR, mewsZ, stoneTrimMat);
          buildBrickFenceSpan(leftX, mewsZ, gL, mewsZ, leftCorner, 'brick', stoneTrimMat, true);
          buildBrickFenceSpan(gR, mewsZ, rightX, mewsZ, 'brick', rightCorner, stoneTrimMat, true);
        } else {
          pushWoodPost(gL, mewsZ);
          pushWoodPost(gR, mewsZ);
          buildWoodFenceSpan(leftX, mewsZ, gL, mewsZ, leftCorner, 'wood', inZ, true);
          buildWoodFenceSpan(gR, mewsZ, rightX, mewsZ, 'wood', rightCorner, inZ, true);
        }

        const gateRoll = hashCoords(seed, bx, bz, 887 + rowIdx * 23 + hIdx * 7) % 100;
        const isGateOpen = (hIdx === 0 && rowIdx === 0) || (hIdx === 1 && rowIdx === 1) || gateRoll < 60;
        const clearGateW = lotKind === 'brick' ? 1.32 : 1.56;
        const leafW = Math.min(1.24, clearGateW - 0.08);
        const yardInDir = -inZ;
        if (isGateOpen) {
          const gateYaw = -yardInDir * 1.02;
          const ux = Math.cos(gateYaw);
          const uz = -Math.sin(gateYaw);
          const hingeX = gL + (lotKind === 'brick' ? 0.23 : 0.1);
          const lx = hingeX + ux * (leafW * 0.5);
          const lz = mewsZ + uz * (leafW * 0.5);
          if (!isNearMonoLeg(lx, lz, 1.5, 1.5)) {
            if (lotKind === 'brick') {
              pushBox(leafW, 0.06, 0.056, lx, YARD_TOP_Y + 0.28, lz, mats.rustedIron, 2, 0, gateYaw);
              pushBox(leafW, 0.06, 0.056, lx, YARD_TOP_Y + 1.32, lz, mats.rustedIron, 2, 0, gateYaw);
              for (let bp = -2; bp <= 2; bp++) {
                const dist = leafW * (0.5 + bp * 0.18);
                pushBox(0.028, 1.24, 0.028, hingeX + ux * dist, YARD_TOP_Y + 0.8, mewsZ + uz * dist, mats.rustedIron, 2, 0, gateYaw);
              }
            } else {
              pushBox(leafW, 1.44, 0.04, lx, YARD_TOP_Y + 0.78, lz, mats.weatheredWood, 4, 0, gateYaw);
              pushBox(leafW - 0.04, 0.08, 0.065, lx, YARD_TOP_Y + 0.36, lz, mats.mahoganyWood, 2, 0, gateYaw);
            }
            pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, lx, YARD_TOP_Y + 0.75, lz, leafW, 1.44, 0.12, 0, gateYaw, 0);
          }
        } else {
          if (lotKind === 'brick') {
            pushBox(leafW, 0.06, 0.056, stoopX, YARD_TOP_Y + 0.28, mewsZ, mats.rustedIron, 2);
            pushBox(leafW, 0.06, 0.056, stoopX, YARD_TOP_Y + 1.32, mewsZ, mats.rustedIron, 2);
            for (let bp = -3; bp <= 3; bp++) {
              pushBox(0.028, 1.28, 0.028, stoopX + bp * 0.18, YARD_TOP_Y + 0.8, mewsZ, mats.rustedIron, 2);
            }
          } else {
            pushBox(leafW, 1.46, 0.04, stoopX, YARD_TOP_Y + 0.79, mewsZ, mats.weatheredWood, 4);
            pushBox(leafW - 0.06, 0.08, 0.068, stoopX, YARD_TOP_Y + 0.36, mewsZ, mats.mahoganyWood, 2);
            pushBox(leafW - 0.06, 0.08, 0.068, stoopX, YARD_TOP_Y + 1.22, mewsZ, mats.mahoganyWood, 2);
          }
          colliders.push(
            localBoxToWorldAABB(cx, cz, rotSteps, stoopX, mewsZ, leafW * 0.5 + 0.06, 0.16, YARD_TOP_Y + 1.75, 0.0)
          );
          pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, stoopX, YARD_TOP_Y + 0.75, mewsZ, leafW, 1.44, 0.12);
        }

        // Backyard interior feature opposite patio (strictly clear of monorail legs, west gallery & bulkhead!)
        const propX = hx - doorSide * 1.55;
        const propZ = rearWallZ + inZ * 2.45;
        const hitsGallery = useWestGallery && propX < -18.5;
        const hitsBulkhead = useBackyardBulkhead && rowIdx === 1 && Math.abs(propX - tunnelX) < 2.2;
        if (!isNearMonoLeg(propX, propZ, 1.95, 1.95) && !hitsGallery && !hitsBulkhead) {
          const propStyle = hashCoords(seed, bx, bz, 911 + rowIdx * 29 + hIdx * 13) % 4;
          if (propStyle === 0) {
            pushCylinder(0.14, 0.19, 1.45, 8, propX, YARD_TOP_Y + 0.715, propZ, mats.mahoganyWood);
            pushCone(0.84, 1.95, 8, propX, YARD_TOP_Y + 2.08, propZ, mats.cypressFoliage);
            pushCone(0.58, 1.45, 8, propX, YARD_TOP_Y + 3.05, propZ, mats.cypressFoliage);
            pushStaticPrismCaster(staticCasters, yardTreeOccluder, cx, cz, rotSteps, propX, YARD_TOP_Y + 1.6, propZ);
            colliders.push(localBoxToWorldAABB(cx, cz, rotSteps, propX, propZ, 0.34, 0.34, YARD_TOP_Y + 2.4, 0.0));
          } else if (propStyle === 1) {
            pushBox(0.14, 0.42, 0.42, propX - 0.56, YARD_TOP_Y + 0.2, propZ, stoneTrimMat, 2);
            pushBox(0.14, 0.42, 0.42, propX + 0.56, YARD_TOP_Y + 0.2, propZ, stoneTrimMat, 2);
            pushBox(1.42, 0.07, 0.48, propX, YARD_TOP_Y + 0.44, propZ, mats.mahoganyWood, 4);
            pushBox(1.36, 0.34, 0.06, propX, YARD_TOP_Y + 0.68, propZ - inZ * 0.2, mats.mahoganyWood, 4, inZ * 0.14);
            pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, propX, YARD_TOP_Y + 0.44, propZ, 1.42, 0.88, 0.54);
            colliders.push(localBoxToWorldAABB(cx, cz, rotSteps, propX, propZ, 0.76, 0.32, YARD_TOP_Y + 1.1, 0.0));
          } else if (propStyle === 2) {
            pushBox(2.04, 0.44, 1.12, propX, YARD_TOP_Y + 0.21, propZ, mats.darkBrick, 6);
            pushBox(1.76, 0.1, 0.86, propX, YARD_TOP_Y + 0.42, propZ, mats.yardDirt, 4);
            pushCone(0.42, 0.78, 7, propX - 0.48, YARD_TOP_Y + 0.82, propZ, mats.cypressFoliage);
            pushCone(0.36, 0.68, 7, propX + 0.46, YARD_TOP_Y + 0.77, propZ + 0.06, mats.cypressFoliage);
            pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, propX, YARD_TOP_Y + 0.24, propZ, 2.04, 0.48, 1.12);
            colliders.push(localBoxToWorldAABB(cx, cz, rotSteps, propX, propZ, 1.06, 0.6, YARD_TOP_Y + 1.1, 0.0));
          } else {
            pushBox(1.22, 0.78, 0.68, propX - 0.35, YARD_TOP_Y + 0.38, propZ, mats.weatheredWood, 4);
            pushBox(1.32, 0.06, 0.76, propX - 0.35, YARD_TOP_Y + 0.82, propZ, mats.mahoganyWood, 4, -inZ * 0.1);
            pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, propX - 0.35, YARD_TOP_Y + 0.42, propZ, 1.26, 0.86, 0.72);
            colliders.push(localBoxToWorldAABB(cx, cz, rotSteps, propX - 0.35, propZ, 0.68, 0.42, YARD_TOP_Y + 1.1, 0.0));
            pushBox(0.11, 2.28, 0.11, propX + 0.78, YARD_TOP_Y + 1.13, propZ, mats.storefrontWoodDark, 4);
            pushBox(0.92, 0.09, 0.14, propX + 0.78, YARD_TOP_Y + 2.29, propZ, mats.mahoganyWood, 4);
            pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, propX + 0.78, YARD_TOP_Y + 1.14, propZ, 0.14, 2.28, 0.14);
          }
        }
      }
    }

    const bakedParts = bakeGroupToParts(extGroup, (g) => g);
    for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();
    for (let i = 0; i < bakedParts.length; i++) {
      const part = bakedParts[i];
      const m = new THREE.Mesh(part.geo, part.mat);
      m.castShadow = !isSoftwareGl;
      m.receiveShadow = true;
      localRotGroup.add(m);
    }

    const bakedIntParts = bakeGroupToParts(intGroup, (g) => g);
    for (let i = 0; i < tmpIntGeos.length; i++) tmpIntGeos[i].dispose();
    for (let i = 0; i < bakedIntParts.length; i++) {
      const part = bakedIntParts[i];
      const m = new THREE.Mesh(part.geo, part.mat);
      m.castShadow = !isSoftwareGl;
      m.receiveShadow = true;
      localIntRotGroup.add(m);
    }

    flushWindowBatch(localRotGroup, windowBatch);

    const pickClearLocal = (x0: number, z0: number, xAlt: number, zAlt: number): [number, number] | null => {
      const [wx0, wz0] = localToWorldXZ(x0, z0, cx, cz, rotSteps);
      if (
        !isPointInStreetcarClearance(wx0, wz0, 0.65) &&
        !isPointInWestRailClearance(wx0, wz0, 0.85) &&
        !isInsideOppositeUnionPlatform(wx0, wz0, 0.35)
      ) {
        return [x0, z0];
      }
      const [wx1, wz1] = localToWorldXZ(xAlt, zAlt, cx, cz, rotSteps);
      if (
        !isPointInStreetcarClearance(wx1, wz1, 0.65) &&
        !isPointInWestRailClearance(wx1, wz1, 0.85) &&
        !isInsideOppositeUnionPlatform(wx1, wz1, 0.35)
      ) {
        return [xAlt, zAlt];
      }
      return null;
    };

    const lampSpots: Array<[number, number, number, number]> = [
      [-26.8, -26.8, -24.2, -24.2],
      [26.8, 26.8, 24.2, 24.2],
    ];
    for (let li = 0; li < lampSpots.length; li++) {
      const [x0, z0, xAlt, zAlt] = lampSpots[li];
      const lampPos = pickClearLocal(x0, z0, xAlt, zAlt);
      const hasLampLight = rng() > 0.25;
      if (lampPos) {
        const lamp = buildStreetlamp(mats);
        lamp.position.set(lampPos[0], 0.14, lampPos[1]);
        localRotGroup.add(lamp);
        pushStaticPrismCaster(staticCasters, lampPoleOccluder, cx, cz, rotSteps, lampPos[0], 2.94, lampPos[1]);
        if (hasLampLight) {
          pushLightAnchor(
            lightAnchors,
            cx,
            cz,
            rotSteps,
            lampPos[0],
            5.64,
            lampPos[1],
            0xffb866,
            16 + rng() * 10,
            24,
            1.8,
            rng() * Math.PI * 2,
            false
          );
        }
      } else if (hasLampLight) {
        rng();
        rng();
      }
    }

    const hydrantPos = pickClearLocal(26.8, 19.6, 24.4, 19.6);
    if (hydrantPos) {
      const hydrant = new THREE.Group();
      hydrant.position.set(hydrantPos[0], 0.14, hydrantPos[1]);
      const hb = new THREE.Mesh(hydrantBodyGeo, mats.velvetCrimson);
      hb.position.y = 0.425;
      const hc = new THREE.Mesh(hydrantCapGeo, mats.agedBrass);
      hc.position.y = 0.85;
      hydrant.add(hb, hc);
      localRotGroup.add(hydrant);
      pushStaticPrismCaster(staticCasters, hydrantOccluder, cx, cz, rotSteps, hydrantPos[0], 0.14 + 0.48, hydrantPos[1]);
    }

    // Optional alley artifact far from u=0 monorail bent (±4.42, ±4.42)
    if (rng() > 0.48) {
      const artifactPosX = -15.5;
      const artIndex = hashCoords(seed, bx, bz, 67) % HISTORICAL_ARTIFACTS.length;
      const template = HISTORICAL_ARTIFACTS[artIndex];
      const [wax, waz] = localToWorldXZ(artifactPosX, 0, cx, cz, rotSteps);
      const builtArt = buildArtifactProp(
        template,
        `${key}_art0`,
        key,
        `${district} Brownstones`,
        new THREE.Vector3(wax, 0.14, waz),
        true,
        false,
        lightAnchors
      );
      builtArt.group.position.set(artifactPosX, 0.14, 0);
      localRotGroup.add(builtArt.group);
      artifacts.push(builtArt.artifact);
      pushStaticPrismCaster(staticCasters, pedestalOccluder, cx, cz, rotSteps, artifactPosX, 0.14 + 0.43, 0);
    }

    // Evening strollers on outer sidewalks (3 in Downtown, 1 Midtown person per block in Midtown)
    const isMidtownBlock = getCityZone(bx, bz) === 'midtown';
    const rawCrowd = [
      { x: -12.0, z: 22.7, y: 0.14, rotY: 0.4 + rng() * 0.8, withLetter: !isMidtownBlock },
      { x: 11.5, z: 22.6, y: 0.14, rotY: -2.1 + rng() * 0.6, withLetter: false },
      { x: -14.0, z: -22.7, y: 0.14, rotY: 1.8 + rng() * 0.6, withLetter: !isMidtownBlock && rng() > 0.45 },
    ];
    const filteredCrowd = hasSouthSubwayEntry
      ? rawCrowd.filter((spot) => {
          const [wlx, wlz] = localToWorldXZ(spot.x, spot.z, 0, 0, rotSteps);
          return !(wlx >= 6.8 && wlx <= 19.6 && wlz >= -25.4 && wlz <= -19.4);
        })
      : rawCrowd;
    const orderedCrowd = isMidtownBlock && filteredCrowd.length > 1
      ? (() => {
          const start = Math.abs(hashCoords(seed, bx, bz, 821)) % filteredCrowd.length;
          return [...filteredCrowd.slice(start), ...filteredCrowd.slice(0, start)];
        })()
      : filteredCrowd;
    placeStreetCrowdAndLetters(
      localRotGroup,
      orderedCrowd,
      bx,
      bz,
      cx,
      cz,
      rotSteps,
      key,
      district,
      rng,
      artifacts,
      lightAnchors,
      staticCasters,
      isMidtownBlock ? { zone: 'midtown', maxCount: 1, colliders } : undefined
    );

    const parkedCars: TrafficVehicleObstacle[] = [];
    if (bz < WATERFRONT_BZ) {
      for (let rowIdx = 0; rowIdx < rowSpecs.length; rowIdx++) {
        const outZ = rowSpecs[rowIdx].outZ;
        const effRot = outZ > 0 ? rotSteps : (rotSteps + 2) % 4;
        let streetOpen = false;
        if (effRot === 0) {
          streetOpen = isTruckEWRoadOpen(seed, bx, bz + 1);
        } else if (effRot === 1) {
          streetOpen = isTruckNSRoadOpen(seed, bx + 1, bz);
        } else if (effRot === 2) {
          streetOpen = isTruckEWRoadOpen(seed, bx, bz);
        } else {
          streetOpen = isTruckNSRoadOpen(seed, bx, bz);
        }
        if (!streetOpen) continue;

        const ch = hashCoords(seed, bx, bz, 1733 + rowIdx * 53);
        if ((ch % 100) >= 65) continue;

        const xJitter = (((ch >>> 10) & 0xff) / 255) * 4.0;
        const carX = outZ > 0 ? -15.4 + xJitter : 11.4 + xJitter;
        const carZ = outZ * 27.0;
        const rotJitter = ((((ch >>> 18) & 0xff) / 255) - 0.5) * 0.14;
        const carRotY = (outZ > 0 ? -Math.PI / 2 : Math.PI / 2) + rotJitter;

        const sinR = Math.sin(carRotY);
        const cosR = Math.cos(carRotY);
        const carPts: Array<[number, number]> = [[carX, carZ]];
        for (const along of [-2.3, 2.3]) {
          for (const lat of [-1.05, 1.05]) {
            carPts.push([carX + sinR * along + cosR * lat, carZ + cosR * along - sinR * lat]);
          }
        }
        const carClear = carPts.every(([lx, lz]) => {
          const [wx, wz] = localToWorldXZ(lx, lz, cx, cz, rotSteps);
          return (
            !isPointInStreetcarClearance(wx, wz, 0.55) &&
            !isPointInWestRailClearance(wx, wz, 0.85) &&
            !isInsideOppositeUnionPlatform(wx, wz, 0.45) &&
            !isNearMonorailColumnFoot(seed, wx, wz, 1.35)
          );
        });
        if (!carClear) continue;

        const isTaxi = ((ch >>> 7) % 100) < 20;
        const colorSeed = (ch >>> 20) & 0xff;
        const car = buildVintageCar(mats, isTaxi, colorSeed, false);
        car.position.set(carX, 0.14, carZ);
        car.rotation.y = carRotY;
        localRotGroup.add(car);
        colliders.push(
          localBoxToWorldAABB(cx, cz, rotSteps, carX, carZ, 2.25, 1.02, 1.94, 0.14)
        );
        pushVintageCarCasters(staticCasters, cx, cz, rotSteps, carX, carZ, carRotY, 0.14);

        const [carWx, carWz] = localToWorldXZ(carX, carZ, cx, cz, rotSteps);
        const carFwd = localDirToWorld(sinR, 0, cosR, rotSteps);
        parkedCars.push({
          id: `${key}_bs_car_${rowIdx}`,
          kind: 'car',
          x: carWx,
          z: carWz,
          fwdX: carFwd.x,
          fwdZ: carFwd.z,
          halfLen: 2.25,
          halfWidth: 1.0,
          speedMps: 0,
          priority: 0,
        });
      }
    }

    if (hasSubway) {
      pushSubwaySurfaceCasters(staticCasters, cx, cz, rotSteps);
    } else if (hasSouthSubwayEntry) {
      pushSouthSubwaySurfaceCasters(staticCasters, cx, cz);
    }
    const staticShadow = finalizeBlockShadowMesh(staticCasters);
    const surfaceOccluders = staticCasters.map(buildStaticOccluderRecord);

    const bsInteriorLights: ConeLightData[] = [];
    const bsInterior: HotelInteriorZone = {
      worldX: cx,
      worldZ: cz,
      rotSteps,
      minX: -22.0,
      maxX: 22.0,
      minZ: -21.8,
      maxZ: 21.8,
      ceilY: 12.2,
      floors: bsFloors,
      stairs: bsStairs,
      isVisible: false,
      doorOpenAmount: 1,
      interiorOccluders: [],
      interiorLights: bsInteriorLights,
    };

    const extX = hasSubway ? 72 : 38;
    const extZ = hasSubway ? 40 : 38;
    const minY = hasSubway ? -12 : -3.5;
    const maxY = isMonorail ? 32 : 26;
    const boundingBox = new THREE.Box3(
      new THREE.Vector3(cx - extX, minY, cz - extZ),
      new THREE.Vector3(cx + extX, maxY, cz + extZ)
    );

    const record: CityBlockRecord = {
      key,
      bx,
      bz,
      kind: 'brownstone',
      name: `${district} Brownstones`,
      group: blockGroup,
      surfaceGroup,
      undergroundGroup,
      hotelInteriorGroup,
      boundingBox,
      colliders,
      skyObstacles,
      artifacts,
      subwayStation,
      hotelInterior: bsInterior,
      shadowVolumeMesh: staticShadow.mesh,
      shadowVolumeBounds: staticShadow.bounds,
      surfaceOccluders,
      undergroundOccluders,
      parkedCars: parkedCars.length > 0 ? parkedCars : undefined,
      rainSpouts,
      rainShelters,
      lightAnchors,
      deferredInteriorSteps,
    };

    // After all per-house interiors are built, bake the interior moonlight shadow volume & queue batched cone-light bakes.
    deferredInteriorSteps.push(() => {
      const interiorShadow = finalizeBlockShadowMesh(interiorCasters, 22);
      interiorShadow.mesh.visible = bsInterior.isVisible;
      record.hotelInteriorShadowMesh = interiorShadow.mesh;
      const interiorOccs = interiorCasters.map(buildStaticOccluderRecord);
      bsInterior.interiorOccluders = interiorOccs;
      const lightOccPool: StaticOccluderRecord[] = [...surfaceOccluders, ...interiorOccs];

      const LIGHTS_PER_STEP = 2;
      for (let start = 0; start < interiorLightSpecs.length; start += LIGHTS_PER_STEP) {
        const end = Math.min(interiorLightSpecs.length, start + LIGHTS_PER_STEP);
        deferredInteriorSteps.push(() => {
          for (let li = start; li < end; li++) {
            const ls = interiorLightSpecs[li];
            const [ox, oz] = localToWorldXZ(ls.x, ls.z, cx, cz, rotSteps);
            const oy = ls.y;
            const dir = localDirToWorld(ls.dx, ls.dy, ls.dz, rotSteps).normalize();
            const outerRad = THREE.MathUtils.degToRad(ls.outerDeg);
            const cone: ConeLightData = {
              id: `${key}_bs_int_${li}`,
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
            const maxRange = ls.range + 2.5;
            const filteredPool = lightOccPool.filter((occ) => {
              const r = occ.sphereRadius;
              if (occ.sphereCenter.y + r < ls.floorMinY - 0.5 || occ.sphereCenter.y - r > ls.floorMaxY + 0.5) {
                return false;
              }
              const dx = occ.sphereCenter.x - ox;
              const dy = occ.sphereCenter.y - oy;
              const dz = occ.sphereCenter.z - oz;
              const dSq = dx * dx + dy * dy + dz * dz;
              const lim = maxRange + r;
              if (dSq > lim * lim) return false;
              if (r < 1.6 && dSq < 0.35 * 0.35) return false;
              return true;
            });
            cone.staticShadowGeometry = buildStaticPerspectiveShadowVolumeGeometry(
              filteredPool,
              cone,
              ls.range + 2.5,
              -1,
              -1,
              0.03
            );
            bsInteriorLights.push(cone);
          }
        });
      }
    });

    return record;
  }

  return {
    buildBrownstoneBlock,
  };
}
