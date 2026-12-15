import * as THREE from 'three';
import { HISTORICAL_ARTIFACTS, STREET_LETTERS } from '../../data/historicalArchive';
import {
  CityBlockRecord,
  CollisionBox,
  ConeLightData,
  HotelFloorSlab,
  HotelInteriorZone,
  HotelStairFlight,
  LightAnchor,
  StaticCarHeadlightRig,
  TrafficVehicleObstacle,
  WorldArtifact,
} from '../../types/world';
import { generateHotelName, hashCoords } from '../../utils/prng';
import {
  StaticShadowCaster,
  buildStaticOccluderRecord,
  buildStaticPerspectiveShadowVolumeGeometry,
  createClosedPrismOccluderTemplate,
} from '../shadowVolumes';
import {
  CityBuilderContext,
  MONO_ROT_Y,
  MONO_TUNNEL_HALF_V,
  MONO_TUNNEL_MAX_Y,
  MONO_TUNNEL_MIN_Y,
  WindowBatch,
  addWindowsGrid,
  appendBuildingExteriorDetails,
  applyBoxWorldUVs,
  bakeGroupToParts,
  buildInstancedMeshFromMatrices,
  isInsideOppositeUnionPlatform,
  isYellowMonorailBlock,
  localBoxToWorldAABB,
  localDirToWorld,
  localRotatedBoxToWorldOBB,
  localToWorldXZ,
  pushLightAnchor,
} from './shared';
import {
  appendBoxWithMonorailTunnel,
  appendBuildingTunnelLining,
  computeTunnelSpanInBox,
  doesBoxIntersectMonorailTunnel,
  isPointInMonorailTunnel,
} from './yellowMonorail';
import { StreetPropsGenerator } from './streetProps';
import { SubwayStationGenerator } from './subwayStation';

const _instDummy = new THREE.Object3D();

export interface HotelGenerator {
  buildHotelBlock: (
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    rng: () => number,
    key: string,
    hasSouthSubwayEntry?: boolean
  ) => CityBlockRecord;
}

export function createHotelGenerator(
  ctx: CityBuilderContext,
  streetProps: StreetPropsGenerator,
  subway: SubwayStationGenerator
): HotelGenerator {
  const {
    seed,
    mats,
    isSoftwareGl,
    regGeo,
    streetPlaneGeo,
    sidewalkGeo,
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
    buildArmchair,
    buildLuggageStack,
    buildArtifactProp,
    placeStreetCrowdAndLetters,
    pushLuggageCasters,
    pushArmchairCasters,
    pushVintageCarCasters,
  } = streetProps;
  const { addGroundWithSubwayCutout, pushSouthSubwaySurfaceCasters } = subway;

  const urnOccluder = createClosedPrismOccluderTemplate(0.3, 0.2, 0.78, 8);
  const rubbleOccluder = createClosedPrismOccluderTemplate(0.45, 0.62, 0.92, 6);
  const hotelSpireOccluder = createClosedPrismOccluderTemplate(1.8, 3.2, 4.5, 8);
  const hotelAtriumColOccluder = createClosedPrismOccluderTemplate(0.42, 0.46, 21.8, 10);
  const hotelColCollarOccluder = createClosedPrismOccluderTemplate(0.56, 0.56, 0.34, 10);
  const balusterOccluder = createClosedPrismOccluderTemplate(0.036, 0.05, 0.96, 6);
  const sconceShadeOccluder = createClosedPrismOccluderTemplate(0.05, 0.12, 0.26, 6);

  const rubbleBlockGeo = regGeo(new THREE.DodecahedronGeometry(0.75, 0));

  // Ornate Multi-Floor Hotel Interior Shared Geometries (instanced across floors)
  const hotelUnitBoxGeo = regGeo(new THREE.BoxGeometry(1, 1, 1));
  const hotelBalusterGeo = regGeo(new THREE.CylinderGeometry(0.032, 0.048, 0.96, 8));
  const hotelSconceBracketGeo = regGeo(new THREE.BoxGeometry(0.14, 0.24, 0.12));
  const hotelSconceShadeGeo = regGeo(new THREE.ConeGeometry(0.12, 0.26, 8, 1, true));
  hotelSconceShadeGeo.rotateX(Math.PI);
  const hotelDoorPanelGeo = regGeo(new THREE.BoxGeometry(1.45, 2.7, 0.1));
  const hotelDoorFrameGeo = regGeo(new THREE.BoxGeometry(1.74, 2.86, 0.14));
  const hotelDoorTransomGeo = regGeo(new THREE.PlaneGeometry(1.4, 0.42));
  const hotelElevGrilleGeo = regGeo(new THREE.BoxGeometry(2.1, 3.2, 0.14));
  const hotelElevDialGeo = regGeo(
    new THREE.CylinderGeometry(0.55, 0.55, 0.1, 12, 1, false, 0, Math.PI)
  );
  hotelElevDialGeo.rotateX(Math.PI / 2);
  hotelElevDialGeo.rotateZ(-Math.PI / 2);
  const hotelColShaftGeo = regGeo(new THREE.CylinderGeometry(0.42, 0.46, 21.8, 14));
  const hotelColCollarGeo = regGeo(new THREE.CylinderGeometry(0.56, 0.56, 0.34, 14));
  const hotelChandRingLargeGeo = regGeo(new THREE.TorusGeometry(3.1, 0.11, 8, 28));
  const hotelChandRingMidGeo = regGeo(new THREE.TorusGeometry(2.05, 0.095, 8, 24));
  const hotelChandRingSmallGeo = regGeo(new THREE.TorusGeometry(1.05, 0.08, 8, 18));
  const hotelChandBulbGeo = regGeo(new THREE.SphereGeometry(0.13, 8, 6));
  const hotelChandStemGeo = regGeo(new THREE.CylinderGeometry(0.06, 0.08, 9.6, 8));
  const hotelUrnGeo = regGeo(new THREE.CylinderGeometry(0.32, 0.18, 0.78, 10));

  // Ornate Art Deco Swinging Hotel Entrance Door Shared Geometries
  const hotelEntSillGeo = regGeo(new THREE.BoxGeometry(6.1, 0.1, 1.55));
  const hotelEntTransomFrameGeo = regGeo(new THREE.BoxGeometry(6.05, 1.88, 0.34));
  const hotelEntTransomGlassGeo = regGeo(new THREE.BoxGeometry(5.76, 1.56, 0.38));
  const hotelEntTransomBarVGeo = regGeo(new THREE.BoxGeometry(0.09, 1.62, 0.42));
  const hotelEntTransomBarHGeo = regGeo(new THREE.BoxGeometry(5.82, 0.09, 0.42));
  const hotelEntLeafBrassEdgeGeo = regGeo(new THREE.BoxGeometry(2.9, 3.36, 0.12));
  const hotelEntLeafMahogFrameGeo = regGeo(new THREE.BoxGeometry(2.74, 3.22, 0.15));
  const hotelEntLeafGlassGeo = regGeo(new THREE.BoxGeometry(2.14, 2.18, 0.18));
  const hotelEntLeafKickPlateGeo = regGeo(new THREE.BoxGeometry(2.58, 0.7, 0.19));
  const hotelEntLeafRailGeo = regGeo(new THREE.BoxGeometry(2.68, 0.12, 0.2));
  const hotelEntGrilleVGeo = regGeo(new THREE.BoxGeometry(0.075, 2.18, 0.21));
  const hotelEntGrilleHGeo = regGeo(new THREE.BoxGeometry(2.14, 0.065, 0.21));
  const hotelEntGrilleDiagGeo = regGeo(new THREE.BoxGeometry(0.065, 1.12, 0.21));
  const hotelEntAstragalGeo = regGeo(new THREE.BoxGeometry(0.08, 3.36, 0.17));
  const hotelEntHandlePlateGeo = regGeo(new THREE.BoxGeometry(0.15, 1.64, 0.22));
  const hotelEntHandleBarGeo = regGeo(new THREE.CylinderGeometry(0.04, 0.04, 1.46, 10));
  const hotelEntHandleBracketGeo = regGeo(new THREE.CylinderGeometry(0.03, 0.03, 0.36, 8));
  hotelEntHandleBracketGeo.rotateX(Math.PI / 2);

  function buildHotelInterior(
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    rotSteps: number,
    hotelName: string,
    key: string,
    localInteriorGroup: THREE.Group,
    rng: () => number,
    colliders: CollisionBox[],
    artifacts: WorldArtifact[],
    lightAnchors: LightAnchor[],
    interiorCasters: StaticShadowCaster[]
  ): HotelInteriorZone {
    const F1 = 0.18;
    const MID = 2.78;
    const F2 = 5.38;
    const F3 = 10.58;
    const F4 = 15.78;
    const CEIL = 21.8;
    const hasMonorailTunnel = isYellowMonorailBlock(bx, bz);

    const floors: HotelFloorSlab[] = [
      // Ground Lobby
      { minX: -11.8, maxX: 11.8, minZ: -12.2, maxZ: 17.6, y: F1 },
      // Imperial Stair Mid Landing
      { minX: -4.2, maxX: 4.2, minZ: -9.6, maxZ: -4.6, y: MID },
      // Floor 2 Mezzanine Gallery (leaving stairwells X:[-9,-6.2] & [6.2,9], Z:[-8.4,-5.2] open)
      { minX: -11.8, maxX: -6.2, minZ: -12.2, maxZ: -8.4, y: F2 },
      { minX: -11.8, maxX: -9.0, minZ: -8.4, maxZ: -5.2, y: F2 },
      { minX: -11.8, maxX: -6.2, minZ: -5.2, maxZ: 15.6, y: F2 },
      { minX: 6.2, maxX: 11.8, minZ: -12.2, maxZ: -8.4, y: F2 },
      { minX: 9.0, maxX: 11.8, minZ: -8.4, maxZ: -5.2, y: F2 },
      { minX: 6.2, maxX: 11.8, minZ: -5.2, maxZ: 15.6, y: F2 },
      { minX: -6.2, maxX: 6.2, minZ: -12.2, maxZ: -9.6, y: F2 },
      { minX: -6.2, maxX: 6.2, minZ: 11.2, maxZ: 15.6, y: F2 },
      // Floor 3 Ballroom Promenade (leaving wing stairwells & monorail corridor clear)
      ...(hasMonorailTunnel
        ? [
            { minX: -11.8, maxX: -6.2, minZ: -12.2, maxZ: -2.0, y: F3 },
            { minX: -8.4, maxX: -6.2, minZ: -2.0, maxZ: -0.6, y: F3 },
            { minX: -6.2, maxX: -0.2, minZ: -12.2, maxZ: -7.2, y: F3 },
            { minX: -0.2, maxX: 1.6, minZ: -12.2, maxZ: -8.4, y: F3 },
            { minX: 6.2, maxX: 8.4, minZ: 0.6, maxZ: 8.8, y: F3 },
            { minX: 6.2, maxX: 11.8, minZ: 8.8, maxZ: 15.6, y: F3 },
            { minX: -4.2, maxX: 6.2, minZ: 11.2, maxZ: 15.6, y: F3 },
          ]
        : [
            { minX: -11.8, maxX: -6.2, minZ: -12.2, maxZ: -2.0, y: F3 },
            { minX: -8.4, maxX: -6.2, minZ: -2.0, maxZ: 8.8, y: F3 },
            { minX: -11.8, maxX: -6.2, minZ: 8.8, maxZ: 15.6, y: F3 },
            { minX: 6.2, maxX: 11.8, minZ: -12.2, maxZ: -2.0, y: F3 },
            { minX: 6.2, maxX: 8.4, minZ: -2.0, maxZ: 8.8, y: F3 },
            { minX: 6.2, maxX: 11.8, minZ: 8.8, maxZ: 15.6, y: F3 },
            { minX: -6.2, maxX: 6.2, minZ: -12.2, maxZ: -7.2, y: F3 },
            { minX: -6.2, maxX: 6.2, minZ: 11.2, maxZ: 15.6, y: F3 },
          ]),
      // Floor 4 Penthouse Gallery (leaving Rear Stair 3 & monorail corridor clear)
      ...(hasMonorailTunnel
        ? [
            { minX: -11.8, maxX: -5.4, minZ: -12.2, maxZ: -8.0, y: F4 },
            { minX: -11.8, maxX: -6.2, minZ: -8.0, maxZ: -0.6, y: F4 },
            { minX: 6.2, maxX: 11.8, minZ: 0.6, maxZ: 15.6, y: F4 },
            { minX: -4.4, maxX: 6.2, minZ: 11.2, maxZ: 15.6, y: F4 },
          ]
        : [
            { minX: -11.8, maxX: -5.4, minZ: -12.2, maxZ: -8.0, y: F4 },
            { minX: -11.8, maxX: -6.2, minZ: -8.0, maxZ: 15.6, y: F4 },
            { minX: 6.2, maxX: 11.8, minZ: -8.0, maxZ: 15.6, y: F4 },
            { minX: -6.2, maxX: 6.2, minZ: 11.2, maxZ: 15.6, y: F4 },
          ]),
    ];

    const stairs: HotelStairFlight[] = [
      // 1A: Grand Imperial Center Flight (F1 -> MID)
      { minX: -2.6, maxX: 2.6, minZ: -4.6, maxZ: 1.6, axis: 'z', dir: -1, yLow: F1, yHigh: MID },
      // 1L & 1R: Twin Upper Imperial Flights (MID -> F2)
      { minX: -9.0, maxX: -4.2, minZ: -8.4, maxZ: -5.2, axis: 'x', dir: -1, yLow: MID, yHigh: F2 },
      { minX: 4.2, maxX: 9.0, minZ: -8.4, maxZ: -5.2, axis: 'x', dir: 1, yLow: MID, yHigh: F2 },
      // 2L & 2R: Grand Gallery Wing Flights (F2 -> F3)
      {
        minX: -11.6,
        maxX: -8.4,
        minZ: -2.0,
        maxZ: 8.8,
        axis: 'z',
        dir: hasMonorailTunnel ? -1 : 1,
        yLow: F2,
        yHigh: F3,
      },
      { minX: 8.4, maxX: 11.6, minZ: -2.0, maxZ: 8.8, axis: 'z', dir: 1, yLow: F2, yHigh: F3 },
      // 3: Grand Rear Penthouse Flight (F3 -> F4)
      {
        minX: -5.4,
        maxX: hasMonorailTunnel ? 1.6 : 5.4,
        minZ: -11.6,
        maxZ: -8.4,
        axis: 'x',
        dir: -1,
        yLow: F3,
        yHigh: F4,
      },
    ];

    const marbleBoxes: THREE.Matrix4[] = [];
    const carpetBoxes: THREE.Matrix4[] = [];
    const giltBoxes: THREE.Matrix4[] = [];
    const brassBoxes: THREE.Matrix4[] = [];
    const mahoganyBoxes: THREE.Matrix4[] = [];
    const balusterMats: THREE.Matrix4[] = [];
    const sconceBrkMats: THREE.Matrix4[] = [];
    const sconceShdMats: THREE.Matrix4[] = [];
    const doorPanelMats: THREE.Matrix4[] = [];
    const doorFrameMats: THREE.Matrix4[] = [];
    const doorTransomMats: THREE.Matrix4[] = [];
    const elevGrilleMats: THREE.Matrix4[] = [];
    const elevDialMats: THREE.Matrix4[] = [];
    const bulbMats: THREE.Matrix4[] = [];

    const pushBox = (
      arr: THREE.Matrix4[],
      px: number,
      py: number,
      pz: number,
      sx: number,
      sy: number,
      sz: number,
      ry = 0
    ) => {
      _instDummy.position.set(px, py, pz);
      _instDummy.rotation.set(0, ry, 0);
      _instDummy.scale.set(sx, sy, sz);
      _instDummy.updateMatrix();
      arr.push(_instDummy.matrix.clone());
    };

    // 1. Walkable upper floor slabs (marble top + coffered gilt soffit underside + velvet runner)
    for (let i = 1; i < floors.length; i++) {
      const fl = floors[i];
      const w = fl.maxX - fl.minX;
      const d = fl.maxZ - fl.minZ;
      const fx = (fl.minX + fl.maxX) * 0.5;
      const fz = (fl.minZ + fl.maxZ) * 0.5;
      // Marble walking deck (top exactly at fl.y)
      pushBox(marbleBoxes, fx, fl.y - 0.11, fz, w, 0.22, d);
      // Gilded coffered plaster ceiling soffit underneath
      pushBox(giltBoxes, fx, fl.y - 0.31, fz, w, 0.18, d);
      // Ornate crimson-gold Art Deco runner along broad galleries
      if (w >= 4.0 && d >= 4.0) {
        pushBox(carpetBoxes, fx, fl.y + 0.012, fz, Math.max(1.8, w - 1.6), 0.024, Math.max(1.8, d - 1.6));
      }
    }

    // Lobby Grand Carpet Runner from brass entrance doors to foot of Imperial Staircase
    pushBox(carpetBoxes, 0, F1 + 0.012, 9.2, 3.6, 0.024, 15.2);
    // Solid marble plinth wall beneath Imperial Stair & Mid Landing
    pushBox(marbleBoxes, 0, (F1 + MID) * 0.5 - 0.2, -7.1, 8.3, MID - F1 - 0.2, 4.9);
    colliders.push(localBoxToWorldAABB(cx, cz, rotSteps, 0, -7.1, 4.15, 2.45, MID, F1));

    // 2. Sculpted Grand Stair Flights (marble treads + crimson carpet runner + brass stair rods + rails)
    const addStairFlight = (st: HotelStairFlight, stepCount: number) => {
      const wX = st.maxX - st.minX;
      const dZ = st.maxZ - st.minZ;
      const span = st.axis === 'z' ? dZ : wX;
      const treadRun = span / stepCount;
      const risePerStep = (st.yHigh - st.yLow) / stepCount;

      for (let s = 0; s < stepCount; s++) {
        const t = (s + 0.5) / stepCount;
        const stepTop = st.yLow + (s + 1) * risePerStep;
        const stepH = risePerStep + 0.18;
        const cy = stepTop - stepH * 0.5;
        const offsetAlong = (st.dir === 1 ? t : 1 - t) * span;

        if (st.axis === 'z') {
          const sz = st.minZ + offsetAlong;
          const cxStep = (st.minX + st.maxX) * 0.5;
          pushBox(marbleBoxes, cxStep, cy, sz, wX, stepH, treadRun + 0.06);
          pushBox(carpetBoxes, cxStep, stepTop + 0.012, sz, wX * 0.64, 0.024, treadRun + 0.04);
          pushBox(brassBoxes, cxStep, stepTop + 0.02, sz + (st.dir === 1 ? -treadRun * 0.45 : treadRun * 0.45), wX * 0.68, 0.024, 0.028);
          pushStaticBoxCaster(
            interiorCasters,
            cx,
            cz,
            rotSteps,
            cxStep,
            cy,
            sz,
            wX,
            stepH,
            treadRun + 0.06
          );
        } else {
          const sx = st.minX + offsetAlong;
          const czStep = (st.minZ + st.maxZ) * 0.5;
          pushBox(marbleBoxes, sx, cy, czStep, treadRun + 0.06, stepH, dZ);
          pushBox(carpetBoxes, sx, stepTop + 0.012, czStep, treadRun + 0.04, 0.024, dZ * 0.64);
          pushBox(brassBoxes, sx + (st.dir === 1 ? -treadRun * 0.45 : treadRun * 0.45), stepTop + 0.02, czStep, 0.028, 0.024, dZ * 0.68);
          pushStaticBoxCaster(
            interiorCasters,
            cx,
            cz,
            rotSteps,
            sx,
            cy,
            czStep,
            treadRun + 0.06,
            stepH,
            dZ
          );
        }
      }

      // Swept side balustrades & sloped mahogany handrails along stair edges
      const railSpan = Math.hypot(span, st.yHigh - st.yLow);
      const slopeAngle = Math.atan2(st.yHigh - st.yLow, span);
      const midY = (st.yLow + st.yHigh) * 0.5 + 0.98;
      const postCount = Math.max(4, Math.floor(stepCount * 0.25));

      for (const side of [-1, 1] as const) {
        if (st.axis === 'z') {
          const rx = side < 0 ? st.minX + 0.08 : st.maxX - 0.08;
          const czMid = (st.minZ + st.maxZ) * 0.5;
          const railRotX = st.dir === 1 ? -slopeAngle : slopeAngle;
          _instDummy.position.set(rx, midY, czMid);
          _instDummy.rotation.set(railRotX, 0, 0);
          _instDummy.scale.set(0.11, 0.08, railSpan);
          _instDummy.updateMatrix();
          mahoganyBoxes.push(_instDummy.matrix.clone());
          pushStaticBoxCaster(
            interiorCasters,
            cx,
            cz,
            rotSteps,
            rx,
            midY,
            czMid,
            0.11,
            0.08,
            railSpan,
            railRotX,
            0,
            0
          );

          for (let p = 0; p <= postCount; p++) {
            const pt = p / postCount;
            const pz = st.minZ + (st.dir === 1 ? pt : 1 - pt) * dZ;
            const py = THREE.MathUtils.lerp(st.yLow, st.yHigh, pt);
            _instDummy.position.set(rx, py + 0.48, pz);
            _instDummy.rotation.set(0, 0, 0);
            _instDummy.scale.set(1, 1, 1);
            _instDummy.updateMatrix();
            balusterMats.push(_instDummy.matrix.clone());
            pushStaticPrismCaster(
              interiorCasters,
              balusterOccluder,
              cx,
              cz,
              rotSteps,
              rx,
              py + 0.48,
              pz
            );
          }
        } else {
          const rz = side < 0 ? st.minZ + 0.08 : st.maxZ - 0.08;
          const cxMid = (st.minX + st.maxX) * 0.5;
          const railRotZ = st.dir === 1 ? slopeAngle : -slopeAngle;
          _instDummy.position.set(cxMid, midY, rz);
          _instDummy.rotation.set(0, 0, railRotZ);
          _instDummy.scale.set(railSpan, 0.08, 0.11);
          _instDummy.updateMatrix();
          mahoganyBoxes.push(_instDummy.matrix.clone());
          pushStaticBoxCaster(
            interiorCasters,
            cx,
            cz,
            rotSteps,
            cxMid,
            midY,
            rz,
            railSpan,
            0.08,
            0.11,
            0,
            0,
            railRotZ
          );

          for (let p = 0; p <= postCount; p++) {
            const pt = p / postCount;
            const px = st.minX + (st.dir === 1 ? pt : 1 - pt) * wX;
            const py = THREE.MathUtils.lerp(st.yLow, st.yHigh, pt);
            _instDummy.position.set(px, py + 0.48, rz);
            _instDummy.rotation.set(0, 0, 0);
            _instDummy.scale.set(1, 1, 1);
            _instDummy.updateMatrix();
            balusterMats.push(_instDummy.matrix.clone());
            pushStaticPrismCaster(
              interiorCasters,
              balusterOccluder,
              cx,
              cz,
              rotSteps,
              px,
              py + 0.48,
              rz
            );
          }
        }
      }
    };

    addStairFlight(stairs[0], 14);
    addStairFlight(stairs[1], 13);
    addStairFlight(stairs[2], 13);
    addStairFlight(stairs[3], 22);
    addStairFlight(stairs[4], 22);
    addStairFlight(stairs[5], 22);

    // Stair side-wall colliders so player stays cleanly inside stair flights
    colliders.push(localBoxToWorldAABB(cx, cz, rotSteps, -2.72, -1.5, 0.14, 3.1, MID + 1.2, F1));
    colliders.push(localBoxToWorldAABB(cx, cz, rotSteps, 2.72, -1.5, 0.14, 3.1, MID + 1.2, F1));
    colliders.push(localBoxToWorldAABB(cx, cz, rotSteps, -6.6, -8.52, 2.4, 0.14, F2 + 1.2, MID));
    colliders.push(localBoxToWorldAABB(cx, cz, rotSteps, -6.6, -5.08, 2.4, 0.14, F2 + 1.2, MID));
    colliders.push(localBoxToWorldAABB(cx, cz, rotSteps, 6.6, -8.52, 2.4, 0.14, F2 + 1.2, MID));
    colliders.push(localBoxToWorldAABB(cx, cz, rotSteps, 6.6, -5.08, 2.4, 0.14, F2 + 1.2, MID));
    colliders.push(localBoxToWorldAABB(cx, cz, rotSteps, -8.28, 3.4, 0.14, 5.4, F3 + 1.2, F2));
    colliders.push(localBoxToWorldAABB(cx, cz, rotSteps, 8.28, 3.4, 0.14, 5.4, F3 + 1.2, F2));
    colliders.push(
      localBoxToWorldAABB(
        cx,
        cz,
        rotSteps,
        hasMonorailTunnel ? -1.9 : 0,
        -8.28,
        hasMonorailTunnel ? 3.5 : 5.4,
        0.14,
        F4 + 1.2,
        F3
      )
    );

    // 3. Balustrades & Safety Colliders around every Atrium Balcony & Stairwell Edge
    const addBalustrade = (x0: number, z0: number, x1: number, z1: number, floorY: number) => {
      const len = Math.hypot(x1 - x0, z1 - z0);
      const midX = (x0 + x1) * 0.5;
      const midZ = (z0 + z1) * 0.5;
      const alongX = Math.abs(x1 - x0) >= Math.abs(z1 - z0);
      const sx = alongX ? len : 0.14;
      const sz = alongX ? 0.14 : len;

      // Marble base plinth + mahogany rail cap
      pushBox(marbleBoxes, midX, floorY + 0.08, midZ, sx, 0.16, sz);
      pushBox(mahoganyBoxes, midX, floorY + 1.04, midZ, alongX ? len + 0.08 : 0.18, 0.09, alongX ? 0.18 : len + 0.08);
      pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, midX, floorY + 0.08, midZ, sx, 0.16, sz);
      pushStaticBoxCaster(
        interiorCasters,
        cx,
        cz,
        rotSteps,
        midX,
        floorY + 1.04,
        midZ,
        alongX ? len + 0.08 : 0.18,
        0.09,
        alongX ? 0.18 : len + 0.08
      );

      const count = Math.max(2, Math.floor(len / 1.2));
      for (let b = 0; b <= count; b++) {
        const t = b / count;
        const bxPos = THREE.MathUtils.lerp(x0, x1, t);
        const byPos = floorY + 0.56;
        const bzPos = THREE.MathUtils.lerp(z0, z1, t);
        _instDummy.position.set(bxPos, byPos, bzPos);
        _instDummy.rotation.set(0, 0, 0);
        _instDummy.scale.set(1, 1, 1);
        _instDummy.updateMatrix();
        balusterMats.push(_instDummy.matrix.clone());
        pushStaticPrismCaster(
          interiorCasters,
          balusterOccluder,
          cx,
          cz,
          rotSteps,
          bxPos,
          byPos,
          bzPos
        );
      }

      colliders.push(
        localBoxToWorldAABB(
          cx,
          cz,
          rotSteps,
          midX,
          midZ,
          Math.max(0.14, sx * 0.5),
          Math.max(0.14, sz * 0.5),
          floorY + 1.25,
          floorY
        )
      );
    };

    // Mid Landing balustrades
    addBalustrade(-4.2, -4.65, -2.6, -4.65, MID);
    addBalustrade(2.6, -4.65, 4.2, -4.65, MID);
    addBalustrade(-4.2, -9.55, 4.2, -9.55, MID);

    // Floor 2 Mezzanine balustrades
    addBalustrade(-6.2, -12.1, -6.2, -8.4, F2);
    addBalustrade(-6.2, -5.2, -6.2, 11.2, F2);
    addBalustrade(6.2, -12.1, 6.2, -8.4, F2);
    addBalustrade(6.2, -5.2, 6.2, 11.2, F2);
    addBalustrade(-6.2, -9.6, 6.2, -9.6, F2);
    addBalustrade(-6.2, 11.2, 6.2, 11.2, F2);
    // Floor 2 stairwell well-edge guards around Flight 1L/1R
    addBalustrade(-9.0, -8.4, -6.2, -8.4, F2);
    addBalustrade(-9.0, -5.2, -6.2, -5.2, F2);
    addBalustrade(6.2, -8.4, 9.0, -8.4, F2);
    addBalustrade(6.2, -5.2, 9.0, -5.2, F2);

    // Floor 3 Ballroom balustrades
    if (hasMonorailTunnel) {
      addBalustrade(-6.2, -7.2, -6.2, -0.6, F3);
      addBalustrade(-8.4, -0.6, -6.2, -0.6, F3);
      addBalustrade(-6.2, -7.2, -0.2, -7.2, F3);
      addBalustrade(6.2, 0.6, 6.2, 11.2, F3);
      addBalustrade(6.2, 0.6, 8.4, 0.6, F3);
      addBalustrade(-4.2, 11.2, 6.2, 11.2, F3);
      addBalustrade(-4.2, 11.2, -4.2, 15.5, F3);
      // Floor 3 stairwell well-edge guards around Flight 2L/2R
      addBalustrade(-8.4, -2.0, -8.4, -0.6, F3);
      addBalustrade(8.4, 0.6, 8.4, 8.8, F3);
    } else {
      addBalustrade(-6.2, -7.2, -6.2, 11.2, F3);
      addBalustrade(6.2, -7.2, 6.2, 11.2, F3);
      addBalustrade(-6.2, -7.2, 6.2, -7.2, F3);
      addBalustrade(-6.2, 11.2, 6.2, 11.2, F3);
      // Floor 3 stairwell well-edge guards around Flight 2L/2R
      addBalustrade(-8.4, -2.0, -8.4, 8.8, F3);
      addBalustrade(8.4, -2.0, 8.4, 8.8, F3);
      addBalustrade(-11.7, -2.0, -8.4, -2.0, F3);
      addBalustrade(8.4, -2.0, 11.7, -2.0, F3);
    }

    // Floor 4 Penthouse balustrades
    if (hasMonorailTunnel) {
      addBalustrade(-6.2, -8.0, -6.2, -0.6, F4);
      addBalustrade(-11.7, -0.6, -6.2, -0.6, F4);
      addBalustrade(6.2, 0.6, 6.2, 11.2, F4);
      addBalustrade(6.2, 0.6, 11.7, 0.6, F4);
      addBalustrade(-4.4, 11.2, 6.2, 11.2, F4);
      addBalustrade(-4.4, 11.2, -4.4, 15.5, F4);
    } else {
      addBalustrade(-6.2, -8.0, -6.2, 11.2, F4);
      addBalustrade(6.2, -8.0, 6.2, 11.2, F4);
      addBalustrade(-6.2, 11.2, 6.2, 11.2, F4);
    }
    //addBalustrade(-5.4, -8.0, 6.2, -8.0, F4);
    //addBalustrade(-5.4, -12.1, -5.4, -8.0, F4);

    // 4. Towering 4-Story Atrium Columns & Gilded Art Deco Rings
    const trimColHeight = MONO_TUNNEL_MIN_Y - 0.12;
    for (const colX of [-6.2, 6.2]) {
      for (const colZ of [-7.4, 1.0, 11.2]) {
        const colHitsTunnel =
          hasMonorailTunnel && Math.abs((colX + colZ) * Math.SQRT1_2) <= MONO_TUNNEL_HALF_V + 0.95;
        const shaft = new THREE.Mesh(hotelColShaftGeo, mats.limestone);
        if (colHitsTunnel) {
          shaft.scale.y = trimColHeight / CEIL;
          shaft.position.set(colX, trimColHeight * 0.5, colZ);
        } else {
          shaft.position.set(colX, CEIL * 0.5, colZ);
        }
        localInteriorGroup.add(shaft);
        colliders.push(
          localBoxToWorldAABB(
            cx,
            cz,
            rotSteps,
            colX,
            colZ,
            0.56,
            0.56,
            colHitsTunnel ? trimColHeight : CEIL,
            F1
          )
        );
        const rings = colHitsTunnel ? [0.38, F2, trimColHeight - 0.18] : [0.38, F2, F3, F4, CEIL - 0.35];
        for (const ringY of rings) {
          const collar = new THREE.Mesh(hotelColCollarGeo, mats.agedBrass);
          collar.position.set(colX, ringY, colZ);
          localInteriorGroup.add(collar);
        }
      }
    }

    // 5. Ornate Wall Paneling, Suite Doors, Brass Elevator Bays & Glowing Sconces across all 4 floors
    const floorYs = [F1, F2, F3, F4];
    for (let fi = 0; fi < floorYs.length; fi++) {
      const fy = floorYs[fi];
      // Side walls: pilasters, wall sconces & arched suite doors
      for (const side of [-1, 1] as const) {
        const wallX = side * 11.72;
        const faceSign = -side;
        const rotY = side < 0 ? Math.PI / 2 : -Math.PI / 2;

        // Mahogany wainscot band & protruding brass cap rail along wall
        if (hasMonorailTunnel && fy >= F3 - 0.1) {
          if (side < 0) {
            pushBox(mahoganyBoxes, wallX, fy + 0.65, -3.5, 0.14, 1.3, 17.0);
            pushBox(brassBoxes, wallX, fy + 1.34, -3.5, 0.16, 0.08, 17.0);
            pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, wallX, fy + 0.65, -3.5, 0.14, 1.3, 17.0);
            pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, wallX, fy + 1.34, -3.5, 0.18, 0.08, 17.0);
          } else {
            pushBox(mahoganyBoxes, wallX, fy + 0.65, 5.1, 0.14, 1.3, 20.2);
            pushBox(brassBoxes, wallX, fy + 1.34, 5.1, 0.16, 0.08, 20.2);
            pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, wallX, fy + 0.65, 5.1, 0.14, 1.3, 20.2);
            pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, wallX, fy + 1.34, 5.1, 0.18, 0.08, 20.2);
          }
        } else {
          pushBox(mahoganyBoxes, wallX, fy + 0.65, 1.6, 0.14, 1.3, 27.2);
          pushBox(brassBoxes, wallX, fy + 1.34, 1.6, 0.16, 0.08, 27.2);
          pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, wallX, fy + 0.65, 1.6, 0.14, 1.3, 27.2);
          pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, wallX, fy + 1.34, 1.6, 0.18, 0.08, 27.2);
        }

        for (const dz of [-9.8, -4.0, 2.0, 8.0, 13.4]) {
          const skipFixture =
            hasMonorailTunnel &&
            fy >= F3 - 0.1 &&
            (isPointInMonorailTunnel(wallX, fy + 1.6, dz, 1.25, 0.8) ||
              isPointInMonorailTunnel(wallX, fy + 1.6, dz - 1.75, 1.1, 0.8));
          if (skipFixture) continue;

          // Vertical gilded pilaster & glowing Art Deco sconce
          pushBox(giltBoxes, wallX, fy + 2.55, dz - 1.75, 0.18, 4.9, 0.38);
          pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, wallX, fy + 2.55, dz - 1.75, 0.18, 4.9, 0.38);

          _instDummy.position.set(wallX + faceSign * 0.12, fy + 2.5, dz - 1.75);
          _instDummy.rotation.set(0, rotY, 0);
          _instDummy.scale.set(1, 1, 1);
          _instDummy.updateMatrix();
          sconceBrkMats.push(_instDummy.matrix.clone());
          pushStaticBoxCaster(
            interiorCasters,
            cx,
            cz,
            rotSteps,
            wallX + faceSign * 0.12,
            fy + 2.5,
            dz - 1.75,
            0.14,
            0.24,
            0.12,
            0,
            rotY,
            0
          );

          _instDummy.position.set(wallX + faceSign * 0.22, fy + 2.66, dz - 1.75);
          _instDummy.rotation.set(Math.PI, rotY, 0);
          _instDummy.scale.set(1, 1, 1);
          _instDummy.updateMatrix();
          sconceShdMats.push(_instDummy.matrix.clone());
          pushStaticPrismCaster(
            interiorCasters,
            sconceShadeOccluder,
            cx,
            cz,
            rotSteps,
            wallX + faceSign * 0.22,
            fy + 2.66,
            dz - 1.75,
            1,
            1,
            1,
            rotY
          );

          // East wall z=2 & z=8 are Gilded Art Deco Elevator Banks; others are Suite Doors
          if (side === 1 && (dz === 2.0 || dz === 8.0)) {
            _instDummy.position.set(wallX + faceSign * 0.06, fy + 1.65, dz);
            _instDummy.rotation.set(0, rotY, 0);
            _instDummy.scale.set(1, 1, 1);
            _instDummy.updateMatrix();
            elevGrilleMats.push(_instDummy.matrix.clone());
            pushStaticBoxCaster(
              interiorCasters,
              cx,
              cz,
              rotSteps,
              wallX + faceSign * 0.06,
              fy + 1.65,
              dz,
              2.1,
              3.2,
              0.14,
              0,
              rotY,
              0
            );

            _instDummy.position.set(wallX + faceSign * 0.1, fy + 3.5, dz);
            _instDummy.rotation.set(0, rotY, 0);
            _instDummy.scale.set(1, 1, 1);
            _instDummy.updateMatrix();
            elevDialMats.push(_instDummy.matrix.clone());
          } else {
            _instDummy.position.set(wallX + faceSign * 0.05, fy + 1.44, dz);
            _instDummy.rotation.set(0, rotY, 0);
            _instDummy.scale.set(1, 1, 1);
            _instDummy.updateMatrix();
            doorFrameMats.push(_instDummy.matrix.clone());
            pushStaticBoxCaster(
              interiorCasters,
              cx,
              cz,
              rotSteps,
              wallX + faceSign * 0.05,
              fy + 1.44,
              dz,
              1.74,
              2.86,
              0.14,
              0,
              rotY,
              0
            );

            _instDummy.position.set(wallX + faceSign * 0.08, fy + 1.38, dz);
            _instDummy.rotation.set(0, rotY, 0);
            _instDummy.scale.set(1, 1, 1);
            _instDummy.updateMatrix();
            doorPanelMats.push(_instDummy.matrix.clone());

            _instDummy.position.set(wallX + faceSign * 0.15, fy + 3.12, dz);
            _instDummy.rotation.set(0, rotY, 0);
            _instDummy.scale.set(1, 1, 1);
            _instDummy.updateMatrix();
            doorTransomMats.push(_instDummy.matrix.clone());
          }
        }
      }

      // Rear wall pilasters & sconces
      for (const rx of [-8.8, -3.4, 3.4, 8.8]) {
        if (
          hasMonorailTunnel &&
          fy >= F3 - 0.1 &&
          isPointInMonorailTunnel(rx, fy + 1.6, -12.12, 1.1, 0.8)
        ) {
          continue;
        }
        pushBox(giltBoxes, rx, fy + 2.55, -12.12, 0.42, 4.9, 0.18);
        pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, rx, fy + 2.55, -12.12, 0.42, 4.9, 0.18);
        _instDummy.position.set(rx, fy + 2.5, -12.0);
        _instDummy.rotation.set(0, 0, 0);
        _instDummy.scale.set(1, 1, 1);
        _instDummy.updateMatrix();
        sconceBrkMats.push(_instDummy.matrix.clone());
        pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, rx, fy + 2.5, -12.0, 0.14, 0.24, 0.12);

        _instDummy.position.set(rx, fy + 2.66, -11.9);
        _instDummy.rotation.set(Math.PI, 0, 0);
        _instDummy.scale.set(1, 1, 1);
        _instDummy.updateMatrix();
        sconceShdMats.push(_instDummy.matrix.clone());
        pushStaticPrismCaster(
          interiorCasters,
          sconceShadeOccluder,
          cx,
          cz,
          rotSteps,
          rx,
          fy + 2.66,
          -11.9
        );
      }
    }

    // Grand Arched Silvered Mirror & Twin Brass Urns at the Imperial Stair Central Landing
    const mirrorFrame = new THREE.Mesh(new THREE.BoxGeometry(3.8, 4.6, 0.16), mats.agedBrass);
    mirrorFrame.position.set(0, MID + 2.55, -12.1);
    const mirrorGlass = new THREE.Mesh(new THREE.BoxGeometry(3.3, 4.1, 0.19), mats.hotelMirror);
    mirrorGlass.position.set(0, MID + 2.55, -12.08);
    localInteriorGroup.add(mirrorFrame, mirrorGlass);

    for (const ux of [-3.4, 3.4]) {
      const urn = new THREE.Mesh(hotelUrnGeo, mats.agedBrass);
      urn.position.set(ux, MID + 0.39, -9.0);
      localInteriorGroup.add(urn);
    }

    // 6. Towering 3-Tier Crystal & Brass Central Atrium Chandelier + Foyer Chandeliers
    const mainChandStem = new THREE.Mesh(hotelChandStemGeo, mats.agedBrass);
    if (hasMonorailTunnel) {
      mainChandStem.scale.y = 3.6 / 9.6;
      mainChandStem.position.set(0, CEIL - 1.8, 1.5);
    } else {
      mainChandStem.position.set(0, CEIL - 4.8, 1.5);
    }
    localInteriorGroup.add(mainChandStem);

    const tiers: Array<{ y: number; r: number; geo: THREE.TorusGeometry; bulbs: number }> = hasMonorailTunnel
      ? [
          { y: CEIL - 1.2, r: 3.1, geo: hotelChandRingLargeGeo, bulbs: 16 },
          { y: CEIL - 2.2, r: 2.05, geo: hotelChandRingMidGeo, bulbs: 12 },
          { y: CEIL - 3.2, r: 1.05, geo: hotelChandRingSmallGeo, bulbs: 8 },
        ]
      : [
          { y: CEIL - 4.2, r: 3.1, geo: hotelChandRingLargeGeo, bulbs: 16 },
          { y: CEIL - 6.8, r: 2.05, geo: hotelChandRingMidGeo, bulbs: 12 },
          { y: CEIL - 9.2, r: 1.05, geo: hotelChandRingSmallGeo, bulbs: 8 },
        ];
    for (const tier of tiers) {
      const rMesh = new THREE.Mesh(tier.geo, mats.agedBrass);
      rMesh.rotation.x = Math.PI / 2;
      rMesh.position.set(0, tier.y, 1.5);
      localInteriorGroup.add(rMesh);
      for (let b = 0; b < tier.bulbs; b++) {
        const ang = (b / tier.bulbs) * Math.PI * 2;
        _instDummy.position.set(
          Math.cos(ang) * tier.r,
          tier.y - 0.16,
          1.5 + Math.sin(ang) * tier.r
        );
        _instDummy.rotation.set(0, 0, 0);
        _instDummy.scale.set(1, 1, 1);
        _instDummy.updateMatrix();
        bulbMats.push(_instDummy.matrix.clone());
      }
    }

    // Foyer & Mezzanine Accent Chandeliers
    for (const [cxCh, cyCh, czCh] of [
      [0, F2 - 0.75, 8.2],
      [-9.0, F3 - 0.85, 11.8],
      [9.0, F3 - 0.85, 11.8],
    ] as const) {
      const ring = new THREE.Mesh(hotelChandRingSmallGeo, mats.agedBrass);
      ring.rotation.x = Math.PI / 2;
      ring.position.set(cxCh, cyCh, czCh);
      localInteriorGroup.add(ring);
      for (let b = 0; b < 6; b++) {
        const ang = (b / 6) * Math.PI * 2;
        _instDummy.position.set(
          cxCh + Math.cos(ang) * 1.05,
          cyCh - 0.14,
          czCh + Math.sin(ang) * 1.05
        );
        _instDummy.rotation.set(0, 0, 0);
        _instDummy.scale.set(1, 1, 1);
        _instDummy.updateMatrix();
        bulbMats.push(_instDummy.matrix.clone());
      }
    }

    // 7. Coffered Atrium Ceiling & Illuminated Stained-Glass Skylight Dome at y = CEIL
    pushBox(giltBoxes, -8.8, CEIL + 0.15, 1.7, 6.0, 0.35, 28.0);
    pushBox(giltBoxes, 8.8, CEIL + 0.15, 1.7, 6.0, 0.35, 28.0);
    pushBox(giltBoxes, 0, CEIL + 0.15, -9.6, 12.0, 0.35, 5.2);
    pushBox(giltBoxes, 0, CEIL + 0.15, 13.0, 12.0, 0.35, 5.2);

    const skylight = new THREE.Mesh(new THREE.PlaneGeometry(11.6, 17.6), mats.windowWarmLit);
    skylight.rotation.x = Math.PI / 2;
    skylight.position.set(0, CEIL + 0.25, 1.7);
    localInteriorGroup.add(skylight);

    for (let mx = -4; mx <= 4; mx += 4) {
      pushBox(brassBoxes, mx, CEIL + 0.18, 1.7, 0.24, 0.2, 17.8);
    }
    for (let mz = -5; mz <= 8; mz += 4.3) {
      pushBox(brassBoxes, 0, CEIL + 0.18, mz, 11.8, 0.2, 0.24);
    }

    // Flush batched ornate interior InstancedMeshes
    if (marbleBoxes.length > 0)
      localInteriorGroup.add(buildInstancedMeshFromMatrices(hotelUnitBoxGeo, mats.lobbyMarble, marbleBoxes));
    if (carpetBoxes.length > 0)
      localInteriorGroup.add(buildInstancedMeshFromMatrices(hotelUnitBoxGeo, mats.hotelCarpet, carpetBoxes));
    if (giltBoxes.length > 0)
      localInteriorGroup.add(buildInstancedMeshFromMatrices(hotelUnitBoxGeo, mats.hotelPlasterGilt, giltBoxes));
    if (brassBoxes.length > 0)
      localInteriorGroup.add(buildInstancedMeshFromMatrices(hotelUnitBoxGeo, mats.agedBrass, brassBoxes));
    if (mahoganyBoxes.length > 0)
      localInteriorGroup.add(buildInstancedMeshFromMatrices(hotelUnitBoxGeo, mats.mahoganyWood, mahoganyBoxes));
    if (balusterMats.length > 0)
      localInteriorGroup.add(buildInstancedMeshFromMatrices(hotelBalusterGeo, mats.agedBrass, balusterMats));
    if (sconceBrkMats.length > 0)
      localInteriorGroup.add(buildInstancedMeshFromMatrices(hotelSconceBracketGeo, mats.agedBrass, sconceBrkMats));
    if (sconceShdMats.length > 0)
      localInteriorGroup.add(buildInstancedMeshFromMatrices(hotelSconceShadeGeo, mats.chandelierCrystal, sconceShdMats));
    if (doorPanelMats.length > 0)
      localInteriorGroup.add(buildInstancedMeshFromMatrices(hotelDoorPanelGeo, mats.mahoganyWood, doorPanelMats));
    if (doorFrameMats.length > 0)
      localInteriorGroup.add(buildInstancedMeshFromMatrices(hotelDoorFrameGeo, mats.agedBrass, doorFrameMats));
    if (doorTransomMats.length > 0)
      localInteriorGroup.add(buildInstancedMeshFromMatrices(hotelDoorTransomGeo, mats.windowWarmLit, doorTransomMats));
    if (elevGrilleMats.length > 0)
      localInteriorGroup.add(buildInstancedMeshFromMatrices(hotelElevGrilleGeo, mats.agedBrass, elevGrilleMats));
    if (elevDialMats.length > 0)
      localInteriorGroup.add(buildInstancedMeshFromMatrices(hotelElevDialGeo, mats.relicGlow, elevDialMats));
    if (bulbMats.length > 0)
      localInteriorGroup.add(buildInstancedMeshFromMatrices(hotelChandBulbGeo, mats.chandelierCrystal, bulbMats));

    // 8. Upper-Floor Parlor Lounge Furniture & Penthouse Artifact / Letter
    const f2Chair = buildArmchair(mats);
    f2Chair.position.set(-9.5, F2, 13.0);
    f2Chair.rotation.y = 0.6;
    const f3Chair = buildArmchair(mats);
    f3Chair.position.set(9.2, F3, hasMonorailTunnel ? 12.8 : -5.0);
    f3Chair.rotation.y = -2.2;
    const f4Luggage = buildLuggageStack(mats);
    f4Luggage.position.set(-8.8, F4, hasMonorailTunnel ? -5.0 : 12.6);
    f4Luggage.rotation.y = 0.4;
    localInteriorGroup.add(f2Chair, f3Chair, f4Luggage);

    // Penthouse Floor 4 Exclusive Discovery
    const upperArtPool = (bx + bz) % 2 === 0 ? HISTORICAL_ARTIFACTS : STREET_LETTERS;
    const upperTpl = upperArtPool[hashCoords(seed, bx, bz, 505) % upperArtPool.length];
    const [uwax, uwaz] = localToWorldXZ(0, 13.4, cx, cz, rotSteps);
    const upperBuilt = buildArtifactProp(
      upperTpl,
      `${key}_penthouse`,
      key,
      `${hotelName} · Penthouse`,
      new THREE.Vector3(uwax, F4, uwaz),
      upperTpl.propType !== 'letter',
      false,
      lightAnchors,
      key
    );
    upperBuilt.group.position.set(0, F4, 13.4);
    localInteriorGroup.add(upperBuilt.group);
    artifacts.push(upperBuilt.artifact);

    // Hotel Atrium Interior Lighting Anchors (only active while inside this hotel!)
    pushLightAnchor(lightAnchors, cx, cz, rotSteps, 0, MID + 2.0, -5.0, 0xffbe6b, 10, 26, 1.5, 0.4, false, key);
    pushLightAnchor(lightAnchors, cx, cz, rotSteps, 0, F2 + 2.8, 1.5, 0xffbe6b, 12, 30, 1.4, 1.2, false, key);
    pushLightAnchor(lightAnchors, cx, cz, rotSteps, 0, F3 + 3.0, 1.5, 0xffc87a, 12, 30, 1.4, 2.1, false, key);
    pushLightAnchor(lightAnchors, cx, cz, rotSteps, 0, F4 + 3.2, 1.5, 0xffcf88, 11, 28, 1.4, 3.0, false, key);

    for (let i = 1; i < floors.length; i++) {
      const fl = floors[i];
      const w = fl.maxX - fl.minX;
      const d = fl.maxZ - fl.minZ;
      const fx = (fl.minX + fl.maxX) * 0.5;
      const fz = (fl.minZ + fl.maxZ) * 0.5;
      pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, fx, fl.y - 0.19, fz, w, 0.36, d);
    }
    pushStaticBoxCaster(
      interiorCasters,
      cx,
      cz,
      rotSteps,
      0,
      (F1 + MID) * 0.5 - 0.2,
      -7.1,
      8.3,
      MID - F1 - 0.2,
      4.9
    );
    // Atrium Columns + Protruding Gilded Brass Collars
    for (const colX of [-6.2, 6.2]) {
      for (const colZ of [-7.4, 1.0, 11.2]) {
        const colHitsTunnel =
          hasMonorailTunnel && Math.abs((colX + colZ) * Math.SQRT1_2) <= MONO_TUNNEL_HALF_V + 0.95;
        if (colHitsTunnel) {
          pushStaticBoxCaster(
            interiorCasters,
            cx,
            cz,
            rotSteps,
            colX,
            trimColHeight * 0.5,
            colZ,
            0.88,
            trimColHeight,
            0.88
          );
        } else {
          pushStaticPrismCaster(
            interiorCasters,
            hotelAtriumColOccluder,
            cx,
            cz,
            rotSteps,
            colX,
            CEIL * 0.5,
            colZ
          );
        }
        const rings = colHitsTunnel ? [0.38, F2, trimColHeight - 0.18] : [0.38, F2, F3, F4, CEIL - 0.35];
        for (const ringY of rings) {
          pushStaticPrismCaster(
            interiorCasters,
            hotelColCollarOccluder,
            cx,
            cz,
            rotSteps,
            colX,
            ringY,
            colZ
          );
        }
      }
    }
    // Molded Grand Arched Mirror Frame, Twin Urns, Skylight Coffer Beams & Ornate Chandeliers
    pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, 0, MID + 2.55, -12.1, 3.8, 4.6, 0.16);
    pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, -1.78, MID + 2.55, -12.04, 0.26, 4.6, 0.22);
    pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, 1.78, MID + 2.55, -12.04, 0.26, 4.6, 0.22);
    pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, 0, MID + 4.72, -12.04, 3.84, 0.26, 0.24);
    pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, 0, MID + 0.38, -12.04, 3.84, 0.26, 0.24);
    for (const ux of [-3.4, 3.4]) {
      pushStaticPrismCaster(interiorCasters, urnOccluder, cx, cz, rotSteps, ux, MID + 0.39, -9.0);
    }
    // Coffered ceiling perimeter soffit slabs around skylight
    pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, -8.8, CEIL + 0.15, 1.7, 6.0, 0.35, 28.0);
    pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, 8.8, CEIL + 0.15, 1.7, 6.0, 0.35, 28.0);
    pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, 0, CEIL + 0.15, -9.6, 12.0, 0.35, 5.2);
    pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, 0, CEIL + 0.15, 13.0, 12.0, 0.35, 5.2);
    for (let mx = -4; mx <= 4; mx += 4) {
      pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, mx, CEIL + 0.18, 1.7, 0.24, 0.2, 17.8);
    }
    for (let mz = -5; mz <= 8; mz += 4.3) {
      pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, 0, CEIL + 0.18, mz, 11.8, 0.2, 0.24);
    }
    // Upper-Floor Lounge Furniture & Penthouse Pedestal
    pushArmchairCasters(interiorCasters, cx, cz, rotSteps, -9.5, F2, 13.0, 0.6);
    pushArmchairCasters(
      interiorCasters,
      cx,
      cz,
      rotSteps,
      9.2,
      F3,
      hasMonorailTunnel ? 12.8 : -5.0,
      -2.2
    );
    pushLuggageCasters(
      interiorCasters,
      cx,
      cz,
      rotSteps,
      -8.8,
      F4,
      hasMonorailTunnel ? -5.0 : 12.6,
      0.4
    );
    if (upperTpl.propType !== 'letter') {
      pushStaticPrismCaster(interiorCasters, pedestalOccluder, cx, cz, rotSteps, 0, F4 + 0.43, 13.4);
    }

    return {
      worldX: cx,
      worldZ: cz,
      rotSteps,
      floors,
      stairs,
      isVisible: false,
      doorOpenAmount: 0,
      interiorOccluders: [],
    };
  }

  function buildHotelEntranceDoors(localRotGroup: THREE.Group): {
    leftDoorPivot: THREE.Group;
    rightDoorPivot: THREE.Group;
  } {
    const sill = new THREE.Mesh(hotelEntSillGeo, mats.agedBrass);
    sill.position.set(0, 0.19, 17.3);
    localRotGroup.add(sill);

    // Ornate Art Deco Transom Window sealing the arch above the swinging doors (y = 3.50..5.38)
    const transomFrame = new THREE.Mesh(hotelEntTransomFrameGeo, mats.agedBrass);
    transomFrame.position.set(0, 4.44, 17.3);
    const transomGlass = new THREE.Mesh(hotelEntTransomGlassGeo, mats.hotelDoorFrostedGlass);
    transomGlass.position.set(0, 4.44, 17.3);
    const transomH = new THREE.Mesh(hotelEntTransomBarHGeo, mats.agedBrass);
    transomH.position.set(0, 4.44, 17.3);
    localRotGroup.add(transomFrame, transomGlass, transomH);

    for (const bx of [-1.92, -0.96, 0, 0.96, 1.92]) {
      const barV = new THREE.Mesh(hotelEntTransomBarVGeo, mats.agedBrass);
      barV.position.set(bx, 4.44, 17.3);
      localRotGroup.add(barV);
    }

    const buildLeaf = (dir: 1 | -1): THREE.Group => {
      const pivot = new THREE.Group();
      pivot.position.set(-dir * 2.88, 0, 17.3);

      const leafCenter = dir * 1.45;

      const brassEdge = new THREE.Mesh(hotelEntLeafBrassEdgeGeo, mats.agedBrass);
      brassEdge.position.set(leafCenter, 1.86, 0);
      brassEdge.castShadow = !isSoftwareGl;

      const mahogFrame = new THREE.Mesh(hotelEntLeafMahogFrameGeo, mats.mahoganyWood);
      mahogFrame.position.set(leafCenter, 1.86, 0);

      const frostedGlass = new THREE.Mesh(hotelEntLeafGlassGeo, mats.hotelDoorFrostedGlass);
      frostedGlass.position.set(leafCenter, 2.18, 0);

      const kickPlate = new THREE.Mesh(hotelEntLeafKickPlateGeo, mats.agedBrass);
      kickPlate.position.set(leafCenter, 0.59, 0);

      const midRail = new THREE.Mesh(hotelEntLeafRailGeo, mats.agedBrass);
      midRail.position.set(leafCenter, 1.0, 0);

      const grilleV = new THREE.Mesh(hotelEntGrilleVGeo, mats.agedBrass);
      grilleV.position.set(leafCenter, 2.18, 0);

      const grilleH1 = new THREE.Mesh(hotelEntGrilleHGeo, mats.agedBrass);
      grilleH1.position.set(leafCenter, 1.66, 0);
      const grilleH2 = new THREE.Mesh(hotelEntGrilleHGeo, mats.agedBrass);
      grilleH2.position.set(leafCenter, 2.7, 0);

      const diagA = new THREE.Mesh(hotelEntGrilleDiagGeo, mats.agedBrass);
      diagA.position.set(leafCenter, 2.18, 0);
      diagA.rotation.z = Math.PI / 4;

      const diagB = new THREE.Mesh(hotelEntGrilleDiagGeo, mats.agedBrass);
      diagB.position.set(leafCenter, 2.18, 0);
      diagB.rotation.z = -Math.PI / 4;

      // Vertical brushed-brass pull handles on both street & lobby faces
      const handleX = dir * 2.46;
      const handlePlate = new THREE.Mesh(hotelEntHandlePlateGeo, mats.agedBrass);
      handlePlate.position.set(handleX, 1.56, 0);
      const bracketTop = new THREE.Mesh(hotelEntHandleBracketGeo, mats.agedBrass);
      bracketTop.position.set(handleX, 2.16, 0);
      const bracketBot = new THREE.Mesh(hotelEntHandleBracketGeo, mats.agedBrass);
      bracketBot.position.set(handleX, 0.96, 0);
      const handleFront = new THREE.Mesh(hotelEntHandleBarGeo, mats.agedBrass);
      handleFront.position.set(handleX, 1.56, 0.18);
      const handleBack = new THREE.Mesh(hotelEntHandleBarGeo, mats.agedBrass);
      handleBack.position.set(handleX, 1.56, -0.18);

      pivot.add(
        brassEdge,
        mahogFrame,
        frostedGlass,
        kickPlate,
        midRail,
        grilleV,
        grilleH1,
        grilleH2,
        diagA,
        diagB,
        handlePlate,
        bracketTop,
        bracketBot,
        handleFront,
        handleBack
      );

      if (dir === 1) {
        // Center overlapping brass astragal strip sealing the meeting seam when closed
        const astragal = new THREE.Mesh(hotelEntAstragalGeo, mats.agedBrass);
        astragal.position.set(2.9, 1.86, 0);
        pivot.add(astragal);
      }

      localRotGroup.add(pivot);
      return pivot;
    };

    return {
      leftDoorPivot: buildLeaf(1),
      rightDoorPivot: buildLeaf(-1),
    };
  }

  function buildHotelBlock(
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    rng: () => number,
    key: string,
    hasSouthSubwayEntry = false
  ): CityBlockRecord {
    const blockGroup = new THREE.Group();
    blockGroup.position.set(cx, 0, cz);

    const surfaceGroup = new THREE.Group();
    blockGroup.add(surfaceGroup);

    const hotelInteriorGroup = new THREE.Group();
    hotelInteriorGroup.visible = false;
    blockGroup.add(hotelInteriorGroup);

    const hotelName = generateHotelName(rng);
    const colliders: CollisionBox[] = [];
    const artifacts: WorldArtifact[] = [];
    const lightAnchors: LightAnchor[] = [];
    const windowBatch: WindowBatch = { dark: [], lit: [], boarded: [] };

    const hasMonorailTunnel = isYellowMonorailBlock(bx, bz);
    const rolledRotSteps = bx === 0 && bz === -1 ? 0 : Math.floor(rng() * 4);
    const rotSteps = hasMonorailTunnel ? 0 : rolledRotSteps;
    const localRotGroup = new THREE.Group();
    localRotGroup.rotation.y = rotSteps * (Math.PI / 2);
    surfaceGroup.add(localRotGroup);

    const localInteriorRotGroup = new THREE.Group();
    localInteriorRotGroup.rotation.y = rotSteps * (Math.PI / 2);
    hotelInteriorGroup.add(localInteriorRotGroup);

    if (hasSouthSubwayEntry) {
      addGroundWithSubwayCutout(surfaceGroup, 7.6, 18.6, -24.6, -20.2);
    } else {
      const street = new THREE.Mesh(streetPlaneGeo, mats.asphalt);
      street.receiveShadow = true;
      surfaceGroup.add(street);

      const sidewalkMesh = new THREE.Mesh(sidewalkGeo, mats.sidewalk);
      sidewalkMesh.position.y = 0.07;
      sidewalkMesh.receiveShadow = true;
      surfaceGroup.add(sidewalkMesh);
    }

    const facadeMat =
      rng() > 0.5 ? mats.limestone : rng() > 0.35 ? mats.terracotta : mats.darkBrick;

    const groundH = 7.6;

    const lobbyFloor = new THREE.Mesh(
      applyBoxWorldUVs(new THREE.BoxGeometry(24, 0.06, 29.8), 24, 0.06, 29.8, 24),
      mats.lobbyMarble
    );
    lobbyFloor.position.set(0, 0.18, 2.7);
    lobbyFloor.receiveShadow = true;
    localRotGroup.add(lobbyFloor);

    const hotelExtGroup = new THREE.Group();
    const hotelExtTmpGeos: THREE.BufferGeometry[] = [];
    const addExtBox = (
      bw: number,
      bh: number,
      bd: number,
      px: number,
      py: number,
      pz: number,
      mat: THREE.Material
    ) => {
      const geo = applyBoxWorldUVs(new THREE.BoxGeometry(bw, bh, bd), bw, bh, bd, 20);
      hotelExtTmpGeos.push(geo);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(px, py, pz);
      hotelExtGroup.add(mesh);
    };
    const pushWallCollider = (
      px: number,
      pz: number,
      hx: number,
      hz: number,
      maxY = 26,
      minY = -1
    ) => {
      if (
        hasMonorailTunnel &&
        doesBoxIntersectMonorailTunnel(px, pz, hx * 2, hz * 2, Math.max(0, minY), maxY - Math.max(0, minY))
      ) {
        if (minY < MONO_TUNNEL_MIN_Y) {
          colliders.push(
            localBoxToWorldAABB(cx, cz, rotSteps, px, pz, hx, hz, MONO_TUNNEL_MIN_Y, minY)
          );
        }
        if (maxY > MONO_TUNNEL_MAX_Y) {
          colliders.push(
            localBoxToWorldAABB(cx, cz, rotSteps, px, pz, hx, hz, maxY, MONO_TUNNEL_MAX_Y)
          );
        }
      } else {
        colliders.push(localBoxToWorldAABB(cx, cz, rotSteps, px, pz, hx, hz, maxY, minY));
      }
    };

    addExtBox(7.2, groundH, 36, -15.4, groundH / 2, 0, facadeMat);
    pushWallCollider(-15.4, 0, 3.6, 18, 26);

    addExtBox(7.2, groundH, 36, 15.4, groundH / 2, 0, facadeMat);
    pushWallCollider(15.4, 0, 3.6, 18, 26);

    addExtBox(24, groundH, 5.8, 0, groundH / 2, -15.1, facadeMat);
    pushWallCollider(0, -15.1, 12, 2.9, 26);

    addExtBox(8.8, groundH, 1.4, -7.6, groundH / 2, 17.3, facadeMat);
    pushWallCollider(-7.6, 17.3, 4.4, 0.75, 26);

    addExtBox(8.8, groundH, 1.4, 7.6, groundH / 2, 17.3, facadeMat);
    pushWallCollider(7.6, 17.3, 4.4, 0.75, 26);

    // Upper facade seal across front atrium wall above Floor 1 lintel (for Floors 2-4)
    pushWallCollider(0, 16.0, 12.0, 0.85, 26, 5.0);

    addExtBox(6.6, 2.2, 1.5, 0, 6.4, 17.3, facadeMat);

    appendBuildingExteriorDetails(hotelExtGroup, hotelExtTmpGeos, {
      x: 0,
      z: 0,
      yBase: 0.14,
      h: groundH - 0.14,
      w: 38,
      d: 36,
      wallMat: facadeMat,
      mats,
      includeCorners: true,
      includeBasePlinth: true,
      includeQuoins: true,
      includeCornice: true,
      solidCornice: false,
      includeRoof: false,
    });

    const jambL = new THREE.Mesh(new THREE.BoxGeometry(0.45, 5.4, 1.7), mats.agedBrass);
    jambL.position.set(-3.1, 2.7, 17.3);
    const jambR = jambL.clone();
    jambR.position.x = 3.1;
    localRotGroup.add(jambL, jambR);

    const canopy = new THREE.Mesh(
      new THREE.BoxGeometry(11.6, 0.55, 4.8),
      mats.verdigrisCopper
    );
    canopy.position.set(0, 5.25, 20.1);
    canopy.rotation.x = 0.04;
    canopy.castShadow = !isSoftwareGl;
    localRotGroup.add(canopy);

    const marqueeMat = mats.createMarqueeMaterial(hotelName);
    const marqueeBoard = new THREE.Mesh(new THREE.BoxGeometry(9.6, 1.55, 0.4), marqueeMat);
    marqueeBoard.position.set(0, 6.1, 22.3);
    localRotGroup.add(marqueeBoard);

    // 4 Classical Beaux-Arts Portico Columns flanking the front entrance & supporting the marquee canopy
    const entColSpecs: Array<[number, number, number]> = [
      [-4.1, 18.75, 5.04],
      [4.1, 18.75, 5.04],
      [-5.1, 21.85, 4.92],
      [5.1, 21.85, 4.92],
    ];
    for (const [colX, colZ, topY] of entColSpecs) {
      const plinth = new THREE.Mesh(new THREE.BoxGeometry(0.94, 0.52, 0.94), mats.limestone);
      plinth.position.set(colX, 0.40, colZ);
      plinth.receiveShadow = true;
      const baseRing = new THREE.Mesh(new THREE.CylinderGeometry(0.39, 0.44, 0.16, 12), mats.agedBrass);
      baseRing.position.set(colX, 0.74, colZ);
      const shaftBot = 0.82;
      const shaftTop = topY - 0.36;
      const shaftH = shaftTop - shaftBot;
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.31, 0.36, shaftH, 12), mats.romanTravertine);
      shaft.position.set(colX, shaftBot + shaftH * 0.5, colZ);
      shaft.castShadow = !isSoftwareGl;
      shaft.receiveShadow = true;
      const neckRing = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.33, 0.14, 12), mats.agedBrass);
      neckRing.position.set(colX, shaftTop + 0.07, colZ);
      const abacus = new THREE.Mesh(new THREE.BoxGeometry(0.90, 0.24, 0.90), mats.limestone);
      abacus.position.set(colX, topY - 0.10, colZ);
      localRotGroup.add(plinth, baseRing, shaft, neckRing, abacus);
      colliders.push(localBoxToWorldAABB(cx, cz, rotSteps, colX, colZ, 0.48, 0.48, 5.2, 0.0));
    }

    pushLightAnchor(
      lightAnchors,
      cx,
      cz,
      rotSteps,
      0,
      5.8,
      12,
      0xffb45c,
      11,
      24,
      1.5,
      rng() * Math.PI * 2,
      false,
      key
    );

    // Concierge desk positioned along the West lobby arcade so the central aisle opens onto the Grand Stairs
    const deskBase = new THREE.Mesh(new THREE.BoxGeometry(1.3, 1.15, 6.6), mats.mahoganyWood);
    deskBase.position.set(-8.8, 0.72, 6.2);
    const deskTop = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.14, 6.9), mats.agedBrass);
    deskTop.position.set(-8.8, 1.34, 6.2);
    localRotGroup.add(deskBase, deskTop);
    colliders.push(localBoxToWorldAABB(cx, cz, rotSteps, -8.8, 6.2, 0.8, 3.45, 1.5));

    const lobbyLuggage = buildLuggageStack(mats);
    lobbyLuggage.position.set(4.8, 0.21, 14.6);
    lobbyLuggage.rotation.y = -0.45;
    localRotGroup.add(lobbyLuggage);

    const lobbyRubbleInfos: Array<{
      x: number;
      z: number;
      sx: number;
      sy: number;
      sz: number;
      ry: number;
    }> = [];
    for (let r = 0; r < 2; r++) {
      const sx = 0.55 + rng() * 0.5;
      const sy = 0.3 + rng() * 0.25;
      const sz = 0.55 + rng() * 0.45;
      const rx = 8.6 + rng() * 2.0;
      const rz = 12.0 + rng() * 2.5;
      const rotX = rng();
      const ry = rng();
      const rotZ = rng();
      const rub = new THREE.Mesh(rubbleBlockGeo, mats.rubbleStone);
      rub.scale.set(sx, sy, sz);
      rub.position.set(rx, 0.3, rz);
      rub.rotation.set(rotX, ry, rotZ);
      localRotGroup.add(rub);
      lobbyRubbleInfos.push({ x: rx, z: rz, sx, sy, sz, ry });
    }

    const tier1H = Math.max(16, 18 + Math.floor(rng() * 9));
    // Hollow 4-wall exterior shell for tier1 so the 4-story Grand Atrium inside is completely open!
    const addTier1Wall = (
      bw: number,
      bh: number,
      bd: number,
      px: number,
      py: number,
      pz: number
    ) => {
      if (hasMonorailTunnel) {
        appendBoxWithMonorailTunnel(
          hotelExtGroup,
          hotelExtTmpGeos,
          px,
          pz,
          bw,
          bd,
          py - bh * 0.5,
          bh,
          facadeMat,
          20
        );
      } else {
        addExtBox(bw, bh, bd, px, py, pz, facadeMat);
      }
    };
    addTier1Wall(6.2, tier1H + 0.8, 34, -14.9, groundH + tier1H / 2, 0);
    addTier1Wall(6.2, tier1H + 0.8, 34, 14.9, groundH + tier1H / 2, 0);
    addTier1Wall(23.6, tier1H + 0.8, 4.8, 0, groundH + tier1H / 2, -14.6);
    addTier1Wall(23.6, tier1H + 0.8, 1.4, 0, groundH + tier1H / 2, 16.3);
    addExtBox(36, 1.0, 34, 0, groundH + tier1H + 0.1, 0, facadeMat);

    if (hasMonorailTunnel) {
      const hotelSpan = computeTunnelSpanInBox(0, 0, 36, 34);
      if (hotelSpan) {
        appendBuildingTunnelLining(
          hotelExtGroup,
          hotelExtTmpGeos,
          hotelSpan.uMin,
          hotelSpan.uMax,
          mats,
          lightAnchors,
          cx,
          cz,
          { enclosedWalls: true, addPortals: true }
        );
        colliders.push(
          localRotatedBoxToWorldOBB(
            cx,
            cz,
            MONO_ROT_Y,
            (hotelSpan.uMin + hotelSpan.uMax) * 0.5,
            0,
            (hotelSpan.uMax - hotelSpan.uMin) * 0.5,
            MONO_TUNNEL_HALF_V,
            MONO_TUNNEL_MAX_Y,
            MONO_TUNNEL_MIN_Y
          )
        );
      }
    }

    appendBuildingExteriorDetails(hotelExtGroup, hotelExtTmpGeos, {
      x: 0,
      z: 0,
      yBase: groundH + 0.18,
      h: tier1H + 0.22,
      w: 36,
      d: 34,
      wallMat: facadeMat,
      mats,
      includeCorners: true,
      includeBasePlinth: false,
      includeQuoins: false,
      includeCornice: true,
      solidCornice: true,
      includeRoof: true,
      skipYRange: hasMonorailTunnel
        ? {
            minY: MONO_TUNNEL_MIN_Y - 0.15,
            maxY: MONO_TUNNEL_MAX_Y + 0.15,
            testXZ: (lx, lz) =>
              isPointInMonorailTunnel(lx, MONO_TUNNEL_MIN_Y + 2, lz, 0.7, 0.5),
          }
        : undefined,
    });
    addWindowsGrid(
      windowBatch,
      36,
      tier1H,
      34,
      groundH + 0.4,
      rng,
      false,
      0,
      0,
      hasMonorailTunnel
        ? (lx, ly, lz) => isPointInMonorailTunnel(lx, ly, lz, 0.7, 0.45)
        : undefined
    );

    const tier2H = 14 + Math.floor(rng() * 8);
    addExtBox(26, tier2H, 24, 0, groundH + tier1H + tier2H / 2 + 0.4, -2, facadeMat);
    appendBuildingExteriorDetails(hotelExtGroup, hotelExtTmpGeos, {
      x: 0,
      z: -2,
      yBase: groundH + tier1H + 0.4,
      h: tier2H,
      w: 26,
      d: 24,
      wallMat: facadeMat,
      mats,
      includeCorners: true,
      includeBasePlinth: false,
      includeQuoins: false,
      includeCornice: true,
      solidCornice: true,
      includeRoof: true,
    });
    addWindowsGrid(
      windowBatch,
      26,
      tier2H,
      24,
      groundH + tier1H + 0.4,
      rng,
      false,
      0,
      -2
    );

    const crownH = 8 + Math.floor(rng() * 5);
    const crownX = rng() > 0.5 ? -1.5 : 1.5;
    addExtBox(15, crownH, 15, crownX, groundH + tier1H + tier2H + crownH / 2 + 0.4, -2, facadeMat);
    appendBuildingExteriorDetails(hotelExtGroup, hotelExtTmpGeos, {
      x: crownX,
      z: -2,
      yBase: groundH + tier1H + tier2H + 0.4,
      h: crownH,
      w: 15,
      d: 15,
      wallMat: facadeMat,
      mats,
      includeCorners: true,
      includeBasePlinth: false,
      includeQuoins: true,
      includeCornice: true,
      solidCornice: true,
      includeRoof: true,
    });

    const hotelExtParts = bakeGroupToParts(hotelExtGroup, (g) => g);
    for (let i = 0; i < hotelExtTmpGeos.length; i++) {
      hotelExtTmpGeos[i].dispose();
    }
    for (let i = 0; i < hotelExtParts.length; i++) {
      const part = hotelExtParts[i];
      const extMesh = new THREE.Mesh(part.geo, part.mat);
      extMesh.castShadow = !isSoftwareGl;
      extMesh.receiveShadow = true;
      localRotGroup.add(extMesh);
    }

    const spireBase = new THREE.Mesh(
      new THREE.CylinderGeometry(1.8, 3.2, 4.5, 8),
      mats.verdigrisCopper
    );
    spireBase.position.set(crownX, groundH + tier1H + tier2H + crownH + 3.0, -2);
    const mastPole = new THREE.Mesh(
      new THREE.CylinderGeometry(0.16, 0.44, 7.5, 8),
      mats.agedBrass
    );
    mastPole.position.set(crownX, groundH + tier1H + tier2H + crownH + 8.4, -2);
    localRotGroup.add(spireBase, mastPole);

    const skyObstacles: CollisionBox[] = [
      localBoxToWorldAABB(cx, cz, rotSteps, 0, 0, 19.2, 18.2, groundH + tier1H + 0.8),
      localBoxToWorldAABB(
        cx,
        cz,
        rotSteps,
        0,
        -2,
        13.6,
        12.6,
        groundH + tier1H + tier2H + 0.8
      ),
      localBoxToWorldAABB(
        cx,
        cz,
        rotSteps,
        crownX,
        -2,
        8.0,
        8.0,
        groundH + tier1H + tier2H + crownH + 12.8
      ),
    ];

    addWindowsGrid(windowBatch, 38, groundH, 36, 0, rng, true);
    flushWindowBatch(localRotGroup, windowBatch);

    const pickHotelLampPos = (lx: number, lz: number): [number, number] | null => {
      const [wx0, wz0] = localToWorldXZ(lx, lz, cx, cz, rotSteps);
      if (!isPointInStreetcarClearance(wx0, wz0, 0.65) && !isInsideOppositeUnionPlatform(wx0, wz0, 0.35)) return [lx, lz];
      const [wx1, wz1] = localToWorldXZ(lx, 25.0, cx, cz, rotSteps);
      if (!isPointInStreetcarClearance(wx1, wz1, 0.65) && !isInsideOppositeUnionPlatform(wx1, wz1, 0.35)) return [lx, 25.0];
      return null;
    };

    const lamp1Pos = pickHotelLampPos(-13.5, 27.2);
    const lamp1Dist = 16 + rng() * 10;
    const lamp1Phase = rng() * Math.PI * 2;
    if (lamp1Pos) {
      const lamp1 = buildStreetlamp(mats);
      lamp1.position.set(lamp1Pos[0], 0.14, lamp1Pos[1]);
      localRotGroup.add(lamp1);
      pushLightAnchor(
        lightAnchors,
        cx,
        cz,
        rotSteps,
        lamp1Pos[0],
        5.64,
        lamp1Pos[1],
        0xffb866,
        lamp1Dist,
        24,
        1.8,
        lamp1Phase,
        false
      );
    }

    const lamp2Pos = pickHotelLampPos(14.5, 27.2);
    if (lamp2Pos) {
      const lamp2 = buildStreetlamp(mats);
      lamp2.position.set(lamp2Pos[0], 0.14, lamp2Pos[1]);
      lamp2.rotation.z = 0.08;
      localRotGroup.add(lamp2);
    }

    let parkedCarInfo: { x: number; z: number; rotY: number } | null = null;
    if (rng() > 0.3) {
      const isTaxi = rng() > 0.4;
      const carX = -11.4 + rng() * 2.4;
      const carZ = 30.8;
      const carRotY = Math.PI / 2 + (rng() - 0.5) * 0.2;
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
        return !isPointInStreetcarClearance(wx, wz, 0.75) && !isInsideOppositeUnionPlatform(wx, wz, 0.45);
      });
      if (carClear) {
        const car = buildVintageCar(mats, isTaxi, Math.abs(bx + bz));
        car.position.set(carX, 0, carZ);
        car.rotation.y = carRotY;
        localRotGroup.add(car);
        colliders.push(
          localBoxToWorldAABB(cx, cz, rotSteps, carX, carZ, 2.2, 1.2, 1.8)
        );
        parkedCarInfo = { x: carX, z: carZ, rotY: carRotY };
      }
    }

    const signMat = mats.createEvacuationWallSignMaterial(
      `SEC-${Math.abs(bx) + 1}${String.fromCharCode(65 + (Math.abs(bz) % 6))}`
    );
    const wallSign = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 1.2), signMat);
    wallSign.position.set(-7.6, 2.5, 18.08);
    localRotGroup.add(wallSign);

    const artIndex = hashCoords(seed, bx, bz, 77) % HISTORICAL_ARTIFACTS.length;
    const template = HISTORICAL_ARTIFACTS[artIndex];
    const onDesk = rng() > 0.4;
    const localArtPos = onDesk
      ? new THREE.Vector3(-8.8, 1.41, 6.2)
      : new THREE.Vector3(2.8, 0.18, 11.2);

    const [wax, waz] = localToWorldXZ(localArtPos.x, localArtPos.z, cx, cz, rotSteps);
    const worldArtPos = new THREE.Vector3(wax, localArtPos.y, waz);

    const builtArt = buildArtifactProp(
      template,
      `${key}_art0`,
      key,
      hotelName,
      worldArtPos,
      !onDesk,
      false,
      lightAnchors
    );
    builtArt.group.position.copy(localArtPos);
    localRotGroup.add(builtArt.group);
    artifacts.push(builtArt.artifact);

    const doors = buildHotelEntranceDoors(localRotGroup);
    const doorCollider = localBoxToWorldAABB(cx, cz, rotSteps, 0, 17.3, 3.05, 0.38, 5.0, 0.0);
    colliders.push(doorCollider);

    const interiorCasters: StaticShadowCaster[] = [];
    const hotelInterior = buildHotelInterior(
      bx,
      bz,
      cx,
      cz,
      rotSteps,
      hotelName,
      key,
      localInteriorRotGroup,
      rng,
      colliders,
      artifacts,
      lightAnchors,
      interiorCasters
    );
    hotelInterior.leftDoorPivot = doors.leftDoorPivot;
    hotelInterior.rightDoorPivot = doors.rightDoorPivot;
    hotelInterior.doorCollider = doorCollider;

    // Lobby interior furniture, 2-part desk, luggage, rubble, artifact pedestal & entrance jamb framing
    pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, -8.8, 0.72, 6.2, 1.3, 1.15, 6.6);
    pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, -8.8, 1.34, 6.2, 1.55, 0.14, 6.9);
    pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, -7.6, groundH / 2, 17.3, 8.8, groundH, 1.4);
    pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, 7.6, groundH / 2, 17.3, 8.8, groundH, 1.4);
    pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, -3.1, 2.7, 17.3, 0.45, 5.4, 1.7);
    pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, 3.1, 2.7, 17.3, 0.45, 5.4, 1.7);
    pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, 0, 4.44, 17.3, 6.05, 1.88, 0.34);
    pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, 0, 6.4, 17.3, 6.6, 2.2, 1.5);
    pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, 0, 0.19, 17.3, 6.1, 0.1, 1.55);
    pushLuggageCasters(interiorCasters, cx, cz, rotSteps, 4.8, 0.21, 14.6, -0.45);
    for (let r = 0; r < lobbyRubbleInfos.length; r++) {
      const rb = lobbyRubbleInfos[r];
      pushStaticPrismCaster(
        interiorCasters,
        rubbleOccluder,
        cx,
        cz,
        rotSteps,
        rb.x,
        0.34,
        rb.z,
        rb.sx,
        rb.sy,
        rb.sz,
        rb.ry
      );
    }
    if (!onDesk) {
      pushStaticPrismCaster(interiorCasters, pedestalOccluder, cx, cz, rotSteps, 2.8, 0.18 + 0.43, 11.2);
    }
    const interiorOccs = interiorCasters.map(buildStaticOccluderRecord);
    hotelInterior.interiorOccluders = interiorOccs;

    // Pre-bake shadow-casting hotel interior light sources (skylight/atrium, foyer chandelier, Imperial landing)
    const bakeInteriorLight = (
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
      intensity: number,
      includeDynamicDoors = false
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
        isUnderground: false,
        includeDynamicDoors,
      };
      cone.staticShadowGeometry = buildStaticPerspectiveShadowVolumeGeometry(
        interiorOccs,
        cone,
        range + 8,
        -1,
        -1,
        0.025
      );
      return cone;
    };

    hotelInterior.interiorLights = [
      bakeInteriorLight(
        'int_atrium',
        0,
        21.4,
        2.2,
        0,
        -0.996,
        -0.087,
        0.52,
        1.18,
        34,
        0xffcf88,
        1.05
      ),
      bakeInteriorLight(
        'int_foyer',
        0,
        4.93,
        8.2,
        0,
        -0.97,
        0.24,
        0.58,
        1.24,
        20,
        0xffbe6b,
        0.55,
        true
      ),
      bakeInteriorLight(
        'int_stair',
        0,
        4.93,
        -5.2,
        0,
        -0.92,
        -0.39,
        0.55,
        1.22,
        19,
        0xffbe6b,
        0.425
      ),
    ];

    const interiorShadow = finalizeBlockShadowMesh(interiorCasters, 44);
    interiorShadow.mesh.visible = false;

    const staticCasters: StaticShadowCaster[] = [];
    for (const [colX, colZ, topY] of entColSpecs) {
      pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, colX, topY * 0.5, colZ, 0.72, topY - 0.14, 0.72);
    }

    const hotelCrowd = [
      { x: 6.3, z: 21.8, y: 0.18, rotY: 0.45 + rng() * 0.6, withLetter: true },
      {
        x: hasSouthSubwayEntry && rotSteps === 2 ? -20.5 : -9.8,
        z: hasSouthSubwayEntry && rotSteps === 2 ? 19.6 : 22.4,
        y: 0.18,
        rotY: -1.1 + rng() * 0.5,
        withLetter: false,
      },
      { x: 2.2, z: 26.2, y: 0.14, rotY: 2.2 + rng() * 0.5, withLetter: rng() > 0.35 },
      { x: -21.8, z: 11.5, y: 0.18, rotY: 1.4 + rng() * 0.6, withLetter: rng() > 0.45 },
    ];
    placeStreetCrowdAndLetters(
      localRotGroup,
      hotelCrowd,
      bx,
      bz,
      cx,
      cz,
      rotSteps,
      key,
      hotelName,
      rng,
      artifacts,
      lightAnchors,
      staticCasters
    );

    // Ground-floor wings, piers, entrance jambs & transom (doorway gap left open for dynamic door shadow volumes)
    pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, -15.4, groundH / 2, 0, 7.2, groundH, 36);
    pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, 15.4, groundH / 2, 0, 7.2, groundH, 36);
    pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, 0, groundH / 2, -15.1, 24, groundH, 5.8);
    pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, -7.6, groundH / 2, 17.3, 8.8, groundH, 1.4);
    pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, 7.6, groundH / 2, 17.3, 8.8, groundH, 1.4);
    pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, -3.1, 2.7, 17.3, 0.45, 5.4, 1.7);
    pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, 3.1, 2.7, 17.3, 0.45, 5.4, 1.7);
    pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, 0, 4.44, 17.3, 6.05, 1.88, 0.34);
    pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, 0, 0.19, 17.3, 6.1, 0.1, 1.55);
    pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, 0, 6.4, 17.3, 6.6, 2.2, 1.5);
    pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, 0, 5.25, 20.1, 11.6, 0.55, 4.8, 0.04);
    pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, 0, 6.1, 22.3, 9.6, 1.55, 0.4);
    // Tier 1 shell & roof
    const pushTier1WallCaster = (
      px: number,
      pz: number,
      w: number,
      d: number
    ) => {
      const yBase = groundH - 0.4;
      const h = tier1H + 0.8;
      if (hasMonorailTunnel && doesBoxIntersectMonorailTunnel(px, pz, w, d, yBase, h)) {
        const lowH = MONO_TUNNEL_MIN_Y - yBase;
        if (lowH > 0.05) {
          pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, px, yBase + lowH * 0.5, pz, w, lowH, d);
        }
        const highH = yBase + h - MONO_TUNNEL_MAX_Y;
        if (highH > 0.05) {
          pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, px, MONO_TUNNEL_MAX_Y + highH * 0.5, pz, w, highH, d);
        }
      } else {
        pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, px, groundH + tier1H / 2, pz, w, h, d);
      }
    };
    pushTier1WallCaster(-14.9, 0, 6.2, 34);
    pushTier1WallCaster(14.9, 0, 6.2, 34);
    pushTier1WallCaster(0, -14.6, 23.6, 4.8);
    pushTier1WallCaster(0, 16.3, 23.6, 1.4);
    pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, 0, groundH + tier1H + 0.1, 0, 36, 1.0, 34);
    // Tier 2, Crown & Spire
    pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, 0, groundH + tier1H + tier2H / 2 + 0.4, -2, 26, tier2H, 24);
    pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, crownX, groundH + tier1H + tier2H + crownH / 2 + 0.4, -2, 15, crownH, 15);
    pushStaticPrismCaster(staticCasters, hotelSpireOccluder, cx, cz, rotSteps, crownX, groundH + tier1H + tier2H + crownH + 3.0, -2);
    // Streetlamps
    if (lamp1Pos) {
      pushStaticPrismCaster(staticCasters, lampPoleOccluder, cx, cz, rotSteps, lamp1Pos[0], 2.94, lamp1Pos[1]);
    }
    if (lamp2Pos) {
      pushStaticPrismCaster(staticCasters, lampPoleOccluder, cx, cz, rotSteps, lamp2Pos[0], 2.94, lamp2Pos[1]);
    }
    if (hasSouthSubwayEntry) {
      pushSouthSubwaySurfaceCasters(staticCasters, cx, cz);
    }

    let carCasterStart = -1;
    let carCasterEnd = -1;
    if (parkedCarInfo) {
      carCasterStart = staticCasters.length;
      pushVintageCarCasters(
        staticCasters,
        cx,
        cz,
        rotSteps,
        parkedCarInfo.x,
        parkedCarInfo.z,
        parkedCarInfo.rotY
      );
      carCasterEnd = staticCasters.length - 1;
    }

    const staticShadow = finalizeBlockShadowMesh(staticCasters);
    const surfaceOccluders = staticCasters.map(buildStaticOccluderRecord);

    // Pre-bake parked car headlight perspective shadow volume ONCE at block load
    const carHeadlights: StaticCarHeadlightRig[] = [];
    if (parkedCarInfo) {
      const pitchDown = 0.055;
      const totalYaw = rotSteps * (Math.PI / 2) + parkedCarInfo.rotY;
      const horiz = Math.cos(pitchDown);
      const dirVec = new THREE.Vector3(
        Math.sin(totalYaw) * horiz,
        -Math.sin(pitchDown),
        Math.cos(totalYaw) * horiz
      ).normalize();
      const localHeadX = parkedCarInfo.x + Math.sin(parkedCarInfo.rotY) * 2.18;
      const localHeadZ = parkedCarInfo.z + Math.cos(parkedCarInfo.rotY) * 2.18;
      const [worldOx, worldOz] = localToWorldXZ(localHeadX, localHeadZ, cx, cz, rotSteps);
      const originVec = new THREE.Vector3(worldOx, 0.87, worldOz);

      const outerAng = 0.29;
      const innerAng = 0.13;
      const range = 28;
      const coneData: ConeLightData = {
        id: `${key}_car_hl`,
        origin: originVec,
        direction: dirVec,
        cosInner: Math.cos(innerAng),
        cosOuter: Math.cos(outerAng),
        sinOuter: Math.sin(outerAng),
        range,
        color: 0xffe4ad,
        intensity: 2.8,
        isUnderground: false,
        includeDynamicVehicles: true,
      };
      const selfEnd = carCasterEnd;
      coneData.staticShadowGeometry = buildStaticPerspectiveShadowVolumeGeometry(
        surfaceOccluders,
        coneData,
        range + 10,
        carCasterStart,
        selfEnd
      );
      const boundsCenter = originVec.clone().addScaledVector(dirVec, range * 0.5);
      carHeadlights.push({
        light: coneData,
        boundsCenter,
        boundsRadius: range * 0.58,
        selfOccluderStart: carCasterStart,
        selfOccluderEnd: selfEnd,
      });
    }

    const boundingBox = new THREE.Box3(
      new THREE.Vector3(cx - 38, -1, cz - 38),
      new THREE.Vector3(cx + 38, 78, cz + 38)
    );

    let parkedCar: TrafficVehicleObstacle | undefined;
    if (parkedCarInfo) {
      const [carWx, carWz] = localToWorldXZ(parkedCarInfo.x, parkedCarInfo.z, cx, cz, rotSteps);
      const carFwd = localDirToWorld(
        Math.sin(parkedCarInfo.rotY),
        0,
        Math.cos(parkedCarInfo.rotY),
        rotSteps
      );
      parkedCar = {
        id: `${key}_parked_car`,
        kind: 'car',
        x: carWx,
        z: carWz,
        fwdX: carFwd.x,
        fwdZ: carFwd.z,
        halfLen: 2.25,
        halfWidth: 1.0,
        speedMps: 0,
        priority: 0,
      };
    }

    return {
      key,
      bx,
      bz,
      kind: 'hotel',
      name: hotelName,
      group: blockGroup,
      surfaceGroup,
      hotelInteriorGroup,
      boundingBox,
      colliders,
      skyObstacles,
      artifacts,
      hotelInterior,
      shadowVolumeMesh: staticShadow.mesh,
      shadowVolumeBounds: staticShadow.bounds,
      hotelInteriorShadowMesh: interiorShadow.mesh,
      surfaceOccluders,
      carHeadlights,
      parkedCar,
      lightAnchors,
    };
  }

  return {
    buildHotelBlock,
  };
}
