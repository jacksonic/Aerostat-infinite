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
  MonorailStationZone,
  RainSpoutPoint,
  RotatedFloorSlab,
  StaticOccluderRecord,
  WorldArtifact,
} from '../../types/world';
import { hashCoords } from '../../utils/prng';
import {
  StaticShadowCaster,
  buildStaticOccluderRecord,
  buildStaticPerspectiveShadowVolumeGeometry,
} from '../shadowVolumes';
import {
  BakedStaticPart,
  BLOCK_SIZE,
  CityBuilderContext,
  GRID_STEP,
  MONO_FLOOR_Y,
  MONO_HALF_SPAN_U,
  MONO_PLAT_HALF_U,
  MONO_PLAT_INNER_V,
  MONO_PLAT_OUTER_V,
  MONO_ROT_Y,
  MONO_TRUSS_TOP_Y,
  MONO_TUNNEL_MAX_Y,
  MONO_TUNNEL_MIN_Y,
  applyBoxWorldUVs,
  bakeGroupToParts,
  localBoxToWorldAABB,
  localDirToWorld,
  localRotatedBoxToWorldOBB,
  localToWorldXZ,
  pushLightAnchor,
  pushRainSpout,
  pushRectCornerSpouts,
} from './shared';
import { StreetPropsGenerator } from './streetProps';
import { SubwayStationGenerator } from './subwayStation';
import { BlueLineBuilder } from './blueLineBuilder';
import { attachUnionTransitWallMap } from './transitWallMap';
import {
  UNION_NE_STAIR,
  UNION_NW_STAIR,
  UNION_SW_STAIR,
  createUnionSubwayVaultGenerator,
} from './unionSubwayVault';
import {
  appendBoxWithMonorailTunnel,
  buildVerticalPrismGeometry,
  createYellowMonorailGenerator,
  isPointInMonorailTunnel,
} from './yellowMonorail';

export interface UnionStationGenerator {
  buildUnionStationBlock: (
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    rng: () => number,
    key: string
  ) => CityBlockRecord;
}

export function createUnionStationGenerator(
  ctx: CityBuilderContext,
  streetProps: StreetPropsGenerator,
  _subway?: SubwayStationGenerator,
  blueLineBuilder?: BlueLineBuilder
): UnionStationGenerator {
  const {
    seed,
    mats,
    isSoftwareGl,
    regGeo,
    redSigMat,
    lampPoleOccluder,
    pedestalOccluder,
    pushStaticBoxCaster,
    pushStaticPrismCaster,
    finalizeBlockShadowMesh,
    isPointInStreetcarClearance,
  } = ctx;
  const { buildStreetlamp, buildArtifactProp, placeStreetCrowdAndLetters } = streetProps;
  const { buildUnionVaultSubway } = createUnionSubwayVaultGenerator(ctx, streetProps, blueLineBuilder);
  const { addSharedMonorailGuideway } = createYellowMonorailGenerator(ctx);

  // Shared decorative geometries for Union Station central clock & chandeliers
  const chandRingLargeGeo = regGeo(new THREE.TorusGeometry(2.6, 0.1, 8, 24));
  chandRingLargeGeo.rotateX(Math.PI / 2);
  const chandRingSmallGeo = regGeo(new THREE.TorusGeometry(1.4, 0.08, 8, 18));
  chandRingSmallGeo.rotateX(Math.PI / 2);
  const chandBulbGeo = regGeo(new THREE.SphereGeometry(0.14, 8, 6));
  const chandStemGeo = regGeo(new THREE.CylinderGeometry(0.06, 0.08, 7.2, 8));
  const bankerShadeGeo = regGeo(new THREE.BoxGeometry(0.32, 0.16, 0.2));
  const bankerPostGeo = regGeo(new THREE.CylinderGeometry(0.03, 0.045, 0.34, 8));

  function buildUnionStationBlock(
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
    const undergroundGroup = new THREE.Group();
    const hotelInteriorGroup = new THREE.Group();
    hotelInteriorGroup.visible = true;
    undergroundGroup.visible = false;
    blockGroup.add(surfaceGroup, hotelInteriorGroup, undergroundGroup);

    const colliders: CollisionBox[] = [];
    const skyObstacles: CollisionBox[] = [
      {
        minX: cx - 27,
        maxX: cx + 27,
        minZ: cz - 27,
        maxZ: cz + 27,
        maxY: 36,
      },
    ];
    const artifacts: WorldArtifact[] = [];
    const lightAnchors: LightAnchor[] = [];
    const rainSpouts: RainSpoutPoint[] = [];
    const surfaceCasters: StaticShadowCaster[] = [];
    const interiorCasters: StaticShadowCaster[] = [];
    const undergroundOccluders: StaticOccluderRecord[] = [];

    // 1. Non-overlapping Street Asphalt (35m frame outside 26.5m building walls) & Sidewalk Collar (29m outside 24.5m gallery)
    const addAsphaltStrip = (x0: number, x1: number, z0: number, z1: number) => {
      const w = x1 - x0;
      const d = z1 - z0;
      if (w <= 0 || d <= 0) return;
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
      if (w <= 0 || d <= 0) return;
      const mesh = new THREE.Mesh(
        applyBoxWorldUVs(new THREE.BoxGeometry(w, 0.14, d), w, 0.14, d, BLOCK_SIZE),
        mats.sidewalk
      );
      mesh.position.set((x0 + x1) * 0.5, 0.07, (z0 + z1) * 0.5);
      mesh.receiveShadow = true;
      surfaceGroup.add(mesh);
    };

    const sHalf = GRID_STEP / 2; // 35
    const bHalf = BLOCK_SIZE / 2; // 29
    const wallOut = 26.5;
    addAsphaltStrip(-sHalf, -bHalf, -sHalf, sHalf);
    addAsphaltStrip(bHalf, sHalf, -sHalf, sHalf);
    addAsphaltStrip(-bHalf, bHalf, -sHalf, -bHalf);
    addAsphaltStrip(-bHalf, bHalf, bHalf, sHalf);

    addSidewalkStrip(-bHalf, -wallOut, -bHalf, -16.0);
    addSidewalkStrip(-bHalf, -wallOut, 16.0, bHalf);
    addSidewalkStrip(wallOut, bHalf, -bHalf, -16.0);
    addSidewalkStrip(wallOut, bHalf, 16.0, bHalf);
    addSidewalkStrip(-wallOut, wallOut, -bHalf, -wallOut);
    addSidewalkStrip(-wallOut, wallOut, wallOut, bHalf);

    // 2. Monumental Beaux-Arts / Art Deco Exterior Shell (x, z in [-26.5, +26.5], 4 wide open 9.2m portals)
    const wallH = 20.0;
    const portalHalf = 4.6;
    const portalH = 8.2;
    const lintelH = wallH - portalH; // 11.8
    const wallSpanOut = wallOut - portalHalf; // 21.9
    const wallThick = 2.0; // inner wall face = ±24.5, outer = ±26.5

    const addExteriorBox = (
      x: number,
      y: number,
      z: number,
      w: number,
      h: number,
      d: number,
      mat: THREE.Material,
      addSurfaceCaster = true
    ) => {
      const mesh = new THREE.Mesh(applyBoxWorldUVs(new THREE.BoxGeometry(w, h, d), w, h, d, 12), mat);
      mesh.position.set(x, y, z);
      mesh.castShadow = !isSoftwareGl;
      mesh.receiveShadow = true;
      surfaceGroup.add(mesh);
      if (addSurfaceCaster) {
        pushStaticBoxCaster(surfaceCasters, cx, cz, 0, x, y, z, w, h, d);
      }
      return mesh;
    };

    // Shared geometries for monumental exterior door pillars & cornice dentils
    const doorColPedGeo = new THREE.BoxGeometry(1.12, 1.32, 1.12);
    const doorColPlinthGeo = new THREE.CylinderGeometry(0.56, 0.62, 0.24, 14);
    const doorColShaftGeo = new THREE.CylinderGeometry(0.42, 0.50, 6.26, 16);
    const doorColCapGeo = new THREE.BoxGeometry(1.14, 0.36, 1.14);
    const doorColNeckGeo = new THREE.CylinderGeometry(0.52, 0.44, 0.24, 14);
    const dentilGeo = new THREE.BoxGeometry(0.42, 0.46, 0.42);
    const rosetteGeo = new THREE.CylinderGeometry(0.48, 0.48, 0.14, 12);

    const addEntrancePillar = (px: number, pz: number) => {
      const ped = new THREE.Mesh(doorColPedGeo, mats.unionLimestone);
      ped.position.set(px, 0.14 + 0.66, pz);
      const plinthRing = new THREE.Mesh(doorColPlinthGeo, mats.agedBrass);
      plinthRing.position.set(px, 1.58, pz);
      const shaft = new THREE.Mesh(doorColShaftGeo, mats.unionLimestone);
      shaft.position.set(px, 4.83, pz);
      const neckRing = new THREE.Mesh(doorColNeckGeo, mats.agedBrass);
      neckRing.position.set(px, 8.02, pz);
      const cap = new THREE.Mesh(doorColCapGeo, mats.agedBrass);
      cap.position.set(px, 8.26, pz);
      ped.receiveShadow = true;
      shaft.receiveShadow = true;
      surfaceGroup.add(ped, plinthRing, shaft, neckRing, cap);
      colliders.push(localBoxToWorldAABB(cx, cz, 0, px, pz, 0.58, 0.58, 8.5, -0.5));
      pushStaticBoxCaster(surfaceCasters, cx, cz, 0, px, 4.3, pz, 1.04, 8.3, 1.04);
    };

    const addFacadeWallSet = () => {
      const wingCenter = portalHalf + wallSpanOut * 0.5; // 15.55
      const sidePanelLen = 24.5 - portalHalf; // 19.9 (between ±24.5 corners on E/W)
      const sideCenter = portalHalf + sidePanelLen * 0.5; // 14.55
      const pilasterOut = portalHalf + 0.9; // 5.50 (outer edge of bronze portal pilasters)
      const nsPlinthSpan = wallOut + 0.33 - pilasterOut; // 21.33 (wraps cleanly to ±26.83)
      const nsPlinthCenter = (pilasterOut + wallOut + 0.33) * 0.5; // 16.165
      const nsWaterSpan = wallOut + 0.44 - pilasterOut; // 21.44 (wraps cleanly to ±26.94)
      const nsWaterCenter = (pilasterOut + wallOut + 0.44) * 0.5; // 16.22
      const nsStringSpan = wallOut + 0.40 - pilasterOut; // 21.40 (wraps cleanly to ±26.90)
      const nsStringCenter = (pilasterOut + wallOut + 0.40) * 0.5; // 16.20
      const nsBrassSpan = wallOut + 0.38 - pilasterOut; // 21.38 (wraps cleanly to ±26.88)
      const nsBrassCenter = (pilasterOut + wallOut + 0.38) * 0.5; // 16.19
      const ewTrimSpan = wallOut - pilasterOut; // 21.00 (butts cleanly at ±26.50)
      const ewTrimCenter = (pilasterOut + wallOut) * 0.5; // 16.00
      const ewBrassSpan = wallOut + 0.08 - pilasterOut; // 21.08 (butts cleanly at ±26.58)
      const ewBrassCenter = (pilasterOut + wallOut + 0.08) * 0.5; // 16.04

      const portalCarveGroup = new THREE.Group();
      const portalTmpGeos: THREE.BufferGeometry[] = [];

      // North (z = -25.5) & South (z = +25.5) full-corner wings + portal lintels
      for (const zSign of [-1, 1]) {
        const wz = zSign * 25.5;
        const outerZ = zSign * 26.5;
        for (const xSign of [-1, 1]) {
          const isMonoCorner = xSign * zSign < 0; // NE (+1, -1) and SW (-1, +1) corners pierced by Yellow Line
          if (isMonoCorner) {
            appendBoxWithMonorailTunnel(
              portalCarveGroup,
              portalTmpGeos,
              xSign * wingCenter,
              wz,
              wallSpanOut,
              wallThick,
              0,
              wallH,
              mats.unionLimestone,
              12
            );
            // Lower wall collider + upper lintel collider leave 10.75..17.75 corner portal clear
            colliders.push(
              localBoxToWorldAABB(cx, cz, 0, xSign * wingCenter, wz, wallSpanOut * 0.5, wallThick * 0.5, MONO_TUNNEL_MIN_Y, -0.5),
              localBoxToWorldAABB(cx, cz, 0, xSign * wingCenter, wz, wallSpanOut * 0.5, wallThick * 0.5, wallH, MONO_TUNNEL_MAX_Y)
            );
            pushStaticBoxCaster(surfaceCasters, cx, cz, 0, xSign * wingCenter, MONO_TUNNEL_MIN_Y * 0.5, wz, wallSpanOut, MONO_TUNNEL_MIN_Y, wallThick);
            pushStaticBoxCaster(
              surfaceCasters,
              cx,
              cz,
              0,
              xSign * wingCenter,
              (MONO_TUNNEL_MAX_Y + wallH) * 0.5,
              wz,
              wallSpanOut,
              wallH - MONO_TUNNEL_MAX_Y,
              wallThick
            );
          } else {
            addExteriorBox(xSign * wingCenter, wallH * 0.5, wz, wallSpanOut, wallH, wallThick, mats.unionLimestone);
            colliders.push(
              localBoxToWorldAABB(cx, cz, 0, xSign * wingCenter, wz, wallSpanOut * 0.5, wallThick * 0.5, wallH, -0.5)
            );
          }
          // Rusticated base plinth & carved water-table molding along wing (terminating cleanly at bronze portal pilasters)
          addExteriorBox(xSign * nsPlinthCenter, 1.02, outerZ + zSign * 0.165, nsPlinthSpan, 1.76, 0.33, mats.romanTravertine, false);
          addExteriorBox(xSign * nsWaterCenter, 2.02, outerZ + zSign * 0.22, nsWaterSpan, 0.24, 0.44, mats.unionLimestone, false);
          // Mid-wall string course & brass inlay strip (clipped around NE/SW monorail portal!)
          if (isMonoCorner) {
            appendBoxWithMonorailTunnel(portalCarveGroup, portalTmpGeos, xSign * nsStringCenter, outerZ + zSign * 0.20, nsStringSpan, 0.40, 15.66, 0.38, mats.unionLimestone, 12);
            appendBoxWithMonorailTunnel(portalCarveGroup, portalTmpGeos, xSign * nsBrassCenter, outerZ + zSign * 0.23, nsBrassSpan, 0.30, 16.06, 0.12, mats.agedBrass, 12);
          } else {
            addExteriorBox(xSign * nsStringCenter, 15.85, outerZ + zSign * 0.20, nsStringSpan, 0.38, 0.40, mats.unionLimestone, false);
            addExteriorBox(xSign * nsBrassCenter, 16.12, outerZ + zSign * 0.23, nsBrassSpan, 0.12, 0.30, mats.agedBrass, false);
          }
        }
        addExteriorBox(0, portalH + lintelH * 0.5, wz, portalHalf * 2, lintelH, wallThick, mats.unionLimestone);
        // Portal entablature cornice & brass frieze above doorway
        addExteriorBox(0, 15.85, outerZ + zSign * 0.22, portalHalf * 2 + 1.8, 0.42, 0.46, mats.unionLimestone, false);
        addExteriorBox(0, 16.14, outerZ + zSign * 0.26, portalHalf * 2 + 1.8, 0.14, 0.32, mats.agedBrass, false);
        // Sculpted decorative keystone & pediment panel above each N/S entrance
        addExteriorBox(0, 13.0, outerZ + zSign * 0.20, 6.4, 2.6, 0.38, mats.romanTravertine, false);
        addExteriorBox(0, 14.55, outerZ + zSign * 0.28, 7.2, 0.42, 0.52, mats.unionLimestone, false);
        const portalRosette = new THREE.Mesh(rosetteGeo, mats.agedBrass);
        portalRosette.rotation.x = Math.PI / 2;
        portalRosette.position.set(0, 13.0, outerZ + zSign * 0.42);
        surfaceGroup.add(portalRosette);

        // Tall arched cathedral clerestory windows + stepped limestone pediments & corbel sills
        for (const wx of [-18.5, -11.5, 11.5, 18.5]) {
          if (isPointInMonorailTunnel(wx, 12.0, wz, 2.2, 1.5)) continue;
          const pane = new THREE.Mesh(new THREE.BoxGeometry(3.6, 12.2, 2.08), mats.windowWarmLit);
          pane.position.set(wx, 8.8, wz);
          const sash = new THREE.Mesh(new THREE.BoxGeometry(3.9, 0.35, 2.2), mats.agedBrass);
          sash.position.set(wx, 2.7, wz);
          const sillTop = new THREE.Mesh(new THREE.BoxGeometry(3.9, 0.45, 2.2), mats.agedBrass);
          sillTop.position.set(wx, 14.95, wz);
          const mullion = new THREE.Mesh(new THREE.BoxGeometry(0.18, 12.2, 2.16), mats.rustedIron);
          mullion.position.set(wx, 8.8, wz);
          // Stepped exterior limestone window hood pediment, keystone & sill corbels
          const hood = new THREE.Mesh(new THREE.BoxGeometry(4.5, 0.42, 0.48), mats.unionLimestone);
          hood.position.set(wx, 15.35, outerZ + zSign * 0.22);
          const keystone = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.86, 0.54), mats.romanTravertine);
          keystone.position.set(wx, 15.22, outerZ + zSign * 0.26);
          const sillStone = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.32, 0.44), mats.unionLimestone);
          sillStone.position.set(wx, 2.42, outerZ + zSign * 0.20);
          surfaceGroup.add(pane, sash, sillTop, mullion, hood, keystone, sillStone);
        }

        // Engaged classical limestone wall pilasters dividing window bays along N/S facades
        for (const px of [-22.4, -15.0, -7.8, 7.8, 15.0, 22.4]) {
          if (isPointInMonorailTunnel(px, 14.0, outerZ, 1.1, 0.5)) {
            addExteriorBox(px, (2.3 + MONO_TUNNEL_MIN_Y) * 0.5, outerZ + zSign * 0.18, 1.15, MONO_TUNNEL_MIN_Y - 2.3, 0.38, mats.unionLimestone, false);
            addExteriorBox(px, (MONO_TUNNEL_MAX_Y + 18.9) * 0.5, outerZ + zSign * 0.18, 1.15, 18.9 - MONO_TUNNEL_MAX_Y, 0.38, mats.unionLimestone, false);
          } else {
            addExteriorBox(px, 10.6, outerZ + zSign * 0.18, 1.15, 16.6, 0.38, mats.unionLimestone, false);
          }
          addExteriorBox(px, 2.42, outerZ + zSign * 0.24, 1.38, 0.56, 0.50, mats.romanTravertine, false);
          addExteriorBox(px, 19.12, outerZ + zSign * 0.26, 1.44, 0.52, 0.54, mats.agedBrass, false);
        }

        // Cornice dentil / modillion brackets beneath the heavy y = 20.6 cornice
        for (let dx = -25.0; dx <= 25.0; dx += 2.0) {
          const dMesh = new THREE.Mesh(dentilGeo, mats.romanTravertine);
          dMesh.position.set(dx, 19.72, outerZ + zSign * 0.28);
          surfaceGroup.add(dMesh);
        }

        // Grand Bronze Portal Pilasters, 4 Monumental Entrance Pillars, Canopy Marquee & Illuminated Signs
        for (const xSign of [-1, 1]) {
          addExteriorBox(xSign * (portalHalf + 0.45), 4.27, outerZ + zSign * 0.18, 0.9, 8.26, 0.36, mats.agedBrass, false);
          // Paired classical entrance pillars flanking each N/S doorway (inner ±4.35, outer ±6.15)
          addEntrancePillar(xSign * 4.35, zSign * 27.95);
          addEntrancePillar(xSign * 6.15, zSign * 27.95);
        }
        addExteriorBox(0, portalH + 0.35, zSign * 27.55, 13.8, 0.52, 2.5, mats.verdigrisCopper);
        for (const xSign of [-1, 1] as const) {
          pushRainSpout(
            rainSpouts,
            cx,
            cz,
            0,
            xSign * 6.86,
            portalH + 0.12,
            zSign * 28.78,
            0.14,
            xSign * 0.5,
            zSign,
            'overhang'
          );
        }
        const extSign = new THREE.Mesh(
          new THREE.BoxGeometry(8.6, 1.32, 0.32),
          mats.createUnionSignMaterial('UNION STATION', '1934 · GRAND TERMINAL')
        );
        extSign.position.set(0, portalH + 1.38, zSign * 26.82);
        surfaceGroup.add(extSign);
        pushLightAnchor(lightAnchors, cx, cz, 0, 0, portalH - 0.3, zSign * 27.4, 0xffd28a, 24, 24, 1.45, rng() * Math.PI * 2, false);
      }

      // East (x = +25.5) & West (x = -25.5) walls between ±24.5 corners
      for (const xSign of [-1, 1]) {
        const wx = xSign * 25.5;
        const outerX = xSign * 26.5;
        for (const zSign of [-1, 1]) {
          const isMonoCorner = xSign * zSign < 0;
          if (isMonoCorner) {
            appendBoxWithMonorailTunnel(
              portalCarveGroup,
              portalTmpGeos,
              wx,
              zSign * sideCenter,
              wallThick,
              sidePanelLen,
              0,
              wallH,
              mats.unionLimestone,
              12
            );
            colliders.push(
              localBoxToWorldAABB(cx, cz, 0, wx, zSign * sideCenter, wallThick * 0.5, sidePanelLen * 0.5, MONO_TUNNEL_MIN_Y, -0.5),
              localBoxToWorldAABB(cx, cz, 0, wx, zSign * sideCenter, wallThick * 0.5, sidePanelLen * 0.5, wallH, MONO_TUNNEL_MAX_Y)
            );
            pushStaticBoxCaster(surfaceCasters, cx, cz, 0, wx, MONO_TUNNEL_MIN_Y * 0.5, zSign * sideCenter, wallThick, MONO_TUNNEL_MIN_Y, sidePanelLen);
            pushStaticBoxCaster(
              surfaceCasters,
              cx,
              cz,
              0,
              wx,
              (MONO_TUNNEL_MAX_Y + wallH) * 0.5,
              zSign * sideCenter,
              wallThick,
              wallH - MONO_TUNNEL_MAX_Y,
              sidePanelLen
            );
          } else {
            addExteriorBox(wx, wallH * 0.5, zSign * sideCenter, wallThick, wallH, sidePanelLen, mats.unionLimestone);
            colliders.push(
              localBoxToWorldAABB(cx, cz, 0, wx, zSign * sideCenter, wallThick * 0.5, sidePanelLen * 0.5, wallH, -0.5)
            );
          }
          // Rusticated base plinth & water-table molding along E/W wing (terminating cleanly at bronze portal pilasters)
          addExteriorBox(outerX + xSign * 0.165, 1.02, zSign * ewTrimCenter, 0.33, 1.76, ewTrimSpan, mats.romanTravertine, false);
          addExteriorBox(outerX + xSign * 0.22, 2.02, zSign * ewTrimCenter, 0.44, 0.24, ewTrimSpan, mats.unionLimestone, false);
          // Mid-wall string course & brass inlay strip
          if (isMonoCorner) {
            appendBoxWithMonorailTunnel(portalCarveGroup, portalTmpGeos, outerX + xSign * 0.20, zSign * ewTrimCenter, 0.40, ewTrimSpan, 15.66, 0.38, mats.unionLimestone, 12);
            appendBoxWithMonorailTunnel(portalCarveGroup, portalTmpGeos, outerX + xSign * 0.23, zSign * ewBrassCenter, 0.30, ewBrassSpan, 16.06, 0.12, mats.agedBrass, 12);
          } else {
            addExteriorBox(outerX + xSign * 0.20, 15.85, zSign * ewTrimCenter, 0.40, 0.38, ewTrimSpan, mats.unionLimestone, false);
            addExteriorBox(outerX + xSign * 0.23, 16.12, zSign * ewBrassCenter, 0.30, 0.12, ewBrassSpan, mats.agedBrass, false);
          }
        }
        addExteriorBox(wx, portalH + lintelH * 0.5, 0, wallThick, lintelH, portalHalf * 2, mats.unionLimestone);
        addExteriorBox(outerX + xSign * 0.22, 15.85, 0, 0.46, 0.42, portalHalf * 2 + 1.8, mats.unionLimestone, false);
        addExteriorBox(outerX + xSign * 0.26, 16.14, 0, 0.32, 0.14, portalHalf * 2 + 1.8, mats.agedBrass, false);
        addExteriorBox(outerX + xSign * 0.20, 13.0, 0, 0.38, 2.6, 6.4, mats.romanTravertine, false);
        addExteriorBox(outerX + xSign * 0.28, 14.55, 0, 0.52, 0.42, 7.2, mats.unionLimestone, false);
        const sideRosette = new THREE.Mesh(rosetteGeo, mats.agedBrass);
        sideRosette.rotation.z = Math.PI / 2;
        sideRosette.position.set(outerX + xSign * 0.42, 13.0, 0);
        surfaceGroup.add(sideRosette);

        for (const wz of [-18.0, -11.2, 11.2, 18.0]) {
          if (isPointInMonorailTunnel(wx, 12.0, wz, 2.2, 1.5)) continue;
          const pane = new THREE.Mesh(new THREE.BoxGeometry(2.08, 12.2, 3.6), mats.windowWarmLit);
          pane.position.set(wx, 8.8, wz);
          const sillB = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.35, 3.9), mats.agedBrass);
          sillB.position.set(wx, 2.7, wz);
          const sillT = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.45, 3.9), mats.agedBrass);
          sillT.position.set(wx, 14.95, wz);
          const mullion = new THREE.Mesh(new THREE.BoxGeometry(2.16, 12.2, 0.18), mats.rustedIron);
          mullion.position.set(wx, 8.8, wz);
          // Stepped exterior limestone window hood pediment, keystone & sill stone
          const hood = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.42, 4.5), mats.unionLimestone);
          hood.position.set(outerX + xSign * 0.22, 15.35, wz);
          const keystone = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.86, 0.72), mats.romanTravertine);
          keystone.position.set(outerX + xSign * 0.26, 15.22, wz);
          const sillStone = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.32, 4.4), mats.unionLimestone);
          sillStone.position.set(outerX + xSign * 0.20, 2.42, wz);
          surfaceGroup.add(pane, sillB, sillT, mullion, hood, keystone, sillStone);
        }

        // Engaged classical limestone wall pilasters along E/W facades
        for (const pz of [-21.8, -14.6, -7.8, 7.8, 14.6, 21.8]) {
          if (isPointInMonorailTunnel(outerX, 14.0, pz, 1.1, 0.5)) {
            addExteriorBox(outerX + xSign * 0.18, (2.3 + MONO_TUNNEL_MIN_Y) * 0.5, pz, 0.38, MONO_TUNNEL_MIN_Y - 2.3, 1.15, mats.unionLimestone, false);
            addExteriorBox(outerX + xSign * 0.18, (MONO_TUNNEL_MAX_Y + 18.9) * 0.5, pz, 0.38, 18.9 - MONO_TUNNEL_MAX_Y, 1.15, mats.unionLimestone, false);
          } else {
            addExteriorBox(outerX + xSign * 0.18, 10.6, pz, 0.38, 16.6, 1.15, mats.unionLimestone, false);
          }
          addExteriorBox(outerX + xSign * 0.24, 2.42, pz, 0.50, 0.56, 1.38, mats.romanTravertine, false);
          addExteriorBox(outerX + xSign * 0.26, 19.12, pz, 0.54, 0.52, 1.44, mats.agedBrass, false);
        }

        // Cornice dentils along E/W facades
        for (let dz = -25.0; dz <= 25.0; dz += 2.0) {
          const dMesh = new THREE.Mesh(dentilGeo, mats.romanTravertine);
          dMesh.position.set(outerX + xSign * 0.28, 19.72, dz);
          surfaceGroup.add(dMesh);
        }

        for (const zSign of [-1, 1]) {
          addExteriorBox(outerX + xSign * 0.18, 4.27, zSign * (portalHalf + 0.45), 0.36, 8.26, 0.9, mats.agedBrass, false);
          // Paired classical entrance pillars flanking each E/W doorway (inner ±4.35, outer ±6.15)
          addEntrancePillar(xSign * 27.95, zSign * 4.35);
          addEntrancePillar(xSign * 27.95, zSign * 6.15);
        }
        addExteriorBox(xSign * 27.55, portalH + 0.35, 0, 2.5, 0.52, 13.8, mats.verdigrisCopper);
        for (const zSign of [-1, 1] as const) {
          pushRainSpout(
            rainSpouts,
            cx,
            cz,
            0,
            xSign * 28.78,
            portalH + 0.12,
            zSign * 6.86,
            0.14,
            xSign,
            zSign * 0.5,
            'overhang'
          );
        }
        const extSign = new THREE.Mesh(
          new THREE.BoxGeometry(0.32, 1.32, 8.6),
          mats.createUnionSignMaterial('UNION STATION', '1934 · GRAND TERMINAL')
        );
        extSign.position.set(xSign * 26.82, portalH + 1.38, 0);
        surfaceGroup.add(extSign);
        pushLightAnchor(lightAnchors, cx, cz, 0, xSign * 27.4, portalH - 0.3, 0, 0xffd28a, 24, 24, 1.45, rng() * Math.PI * 2, false);
      }

      pushRectCornerSpouts(rainSpouts, cx, cz, 0, 0, 0, 26.75, 26.75, 21.8, 0.14, 'building');

      // Alternating Rusticated Corner Quoin Blocks climbing all 4 exterior building corners (±26.5, ±26.5)
      for (const xSign of [-1, 1]) {
        for (const zSign of [-1, 1]) {
          const isMonoCorner = xSign * zSign < 0;
          for (let qIdx = 0; qIdx < 12; qIdx++) {
            const qy = 2.8 + qIdx * 1.45;
            if (isMonoCorner && qy >= MONO_TUNNEL_MIN_Y - 0.55 && qy <= MONO_TUNNEL_MAX_Y + 0.55) {
              continue;
            }
            const longX = qIdx % 2 === 0;
            const qw = longX ? 2.1 : 1.35;
            const qd = longX ? 1.35 : 2.1;
            const qx = xSign * (26.68 - qw * 0.5 + 0.14);
            const qz = zSign * (26.68 - qd * 0.5 + 0.14);
            addExteriorBox(qx, qy, qz, qw, 1.24, qd, mats.romanTravertine, false);
          }
          // Corner crown brass finial block below cornice
          addExteriorBox(xSign * 26.25, 19.35, zSign * 26.25, 1.45, 0.72, 1.45, mats.agedBrass, false);
        }
      }

      // Riveted 1903 Steel Corner Portal Frames & Yellow Line Monorail Plaques at NE (+32.8) & SW (-32.8)
      const portalRotGroup = new THREE.Group();
      portalRotGroup.rotation.y = MONO_ROT_Y;
      portalCarveGroup.add(portalRotGroup);
      const yellowExtSignMat = mats.createYellowLineSignMaterial('YELLOW LINE MONORAIL');
      for (const pu of [-32.8, 32.8]) {
        for (const sgn of [-1, 1]) {
          const post = new THREE.Mesh(
            applyBoxWorldUVs(new THREE.BoxGeometry(0.76, 7.1, 0.68), 0.76, 7.1, 0.68, 8),
            mats.monorailSteel
          );
          post.position.set(pu, 14.25, sgn * 4.75);
          portalTmpGeos.push(post.geometry);
          portalRotGroup.add(post);
        }
        const archBeam = new THREE.Mesh(
          applyBoxWorldUVs(new THREE.BoxGeometry(0.84, 0.72, 10.6), 0.84, 0.72, 10.6, 8),
          mats.monorailSteel
        );
        archBeam.position.set(pu, MONO_TUNNEL_MAX_Y + 0.16, 0);
        const plaqueCase = new THREE.Mesh(
          applyBoxWorldUVs(new THREE.BoxGeometry(0.86, 1.18, 4.52), 0.86, 1.18, 4.52, 8),
          mats.monorailSteel
        );
        plaqueCase.position.set(pu, MONO_TUNNEL_MAX_Y + 1.08, 0);
        portalTmpGeos.push(archBeam.geometry, plaqueCase.geometry);
        portalRotGroup.add(archBeam, plaqueCase);
        for (const side of [-1, 1] as const) {
          const faceGeo = new THREE.PlaneGeometry(4.4, 1.1);
          portalTmpGeos.push(faceGeo);
          const face = new THREE.Mesh(faceGeo, yellowExtSignMat);
          face.position.set(pu + side * 0.444, MONO_TUNNEL_MAX_Y + 1.08, 0);
          face.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
          portalRotGroup.add(face);
        }
      }

      const carveBaked = bakeGroupToParts(portalCarveGroup, (g) => g);
      for (let i = 0; i < portalTmpGeos.length; i++) portalTmpGeos[i].dispose();
      for (let i = 0; i < carveBaked.length; i++) {
        const part = carveBaked[i];
        const m = new THREE.Mesh(part.geo, part.mat);
        m.castShadow = !isSoftwareGl;
        m.receiveShadow = true;
        surfaceGroup.add(m);
      }
    };
    addFacadeWallSet();

    // 3. Stepped Upper Clerestory Drum, Corner Turrets, Barrel-Curved Verdigris Copper Roof & Exterior Facade Clocks
    addExteriorBox(0, 20.6, 0, 54.0, 1.2, 54.0, mats.agedBrass); // Heavy Beaux-Arts cornice belt
    addExteriorBox(0, 22.8, 0, 48.0, 3.4, 48.0, mats.unionLimestone); // Upper limestone attic frieze
    addExteriorBox(0, 24.65, 0, 49.0, 0.42, 49.0, mats.agedBrass, false); // Upper attic coping

    // Monumental Barrel-Curved Green Weathered Copper Roof spanning the Grand Gallery Nave (z in [-23.2, +23.2])
    const extBarrelGeo = new THREE.CylinderGeometry(12.8, 12.8, 46.4, 24, 1, true, -Math.PI / 2, Math.PI);
    extBarrelGeo.rotateX(-Math.PI / 2);
    const extBarrelRoof = new THREE.Mesh(extBarrelGeo, mats.verdigrisCopper);
    extBarrelRoof.scale.set(1, 0.64, 1); // rises 8.19m from y = 24.2 to crown y = 32.39
    extBarrelRoof.position.set(0, 24.2, 0);
    extBarrelRoof.castShadow = !isSoftwareGl;
    extBarrelRoof.receiveShadow = true;
    surfaceGroup.add(extBarrelRoof);
    pushStaticBoxCaster(surfaceCasters, cx, cz, 0, 0, 27.6, 0, 24.0, 6.8, 46.0);

    // Arched Copper & Limestone Gable End Tympanums closing North & South ends of the barrel roof
    const extGableGeo = new THREE.CircleGeometry(12.8, 24, 0, Math.PI);
    for (const zSign of [-1, 1]) {
      const gable = new THREE.Mesh(extGableGeo, mats.verdigrisCopper);
      gable.scale.set(1, 0.64, 1);
      gable.position.set(0, 24.2, zSign * 23.2);
      if (zSign < 0) gable.rotation.y = Math.PI;
      surfaceGroup.add(gable);
    }

    // Standing-Seam Exterior Arch Ribs hugging the curved copper roof
    const extRibGeo = new THREE.TorusGeometry(12.88, 0.20, 6, 24, Math.PI);
    for (const rz of [-21, -15, -9, -3, 3, 9, 15, 21]) {
      const eRib = new THREE.Mesh(extRibGeo, mats.agedBrass);
      eRib.scale.set(1, 0.64, 1);
      eRib.position.set(0, 24.2, rz);
      surfaceGroup.add(eRib);
    }

    // Crown Ridge Skylight Monitor & Brass Cresting perched atop the barrel vault
    addExteriorBox(0, 32.55, 0, 5.2, 1.35, 38.5, mats.verdigrisCopper);
    addExteriorBox(0, 33.35, 0, 5.8, 0.28, 39.2, mats.agedBrass, false);
    const ridgeGlow = new THREE.Mesh(new THREE.BoxGeometry(5.36, 0.72, 36.8), mats.windowWarmLit);
    ridgeGlow.position.set(0, 32.55, 0);
    surfaceGroup.add(ridgeGlow);

    // Attic frieze pilasters & brass medallions along all 4 upper sides
    for (const sgn of [-1, 1]) {
      for (const off of [-16, -8, 0, 8, 16]) {
        addExteriorBox(off, 22.8, sgn * 24.18, 1.1, 3.2, 0.38, mats.romanTravertine, false);
        addExteriorBox(sgn * 24.18, 22.8, off, 0.38, 3.2, 1.1, mats.romanTravertine, false);
      }
    }

    // Side wing copper roofs closing y = 20..24.5 completely
    for (const xSign of [-1, 1]) {
      addExteriorBox(xSign * 17.5, 25.0, 0, 11.5, 1.2, 46.0, mats.verdigrisCopper);
      for (const zSign of [-1, 1]) {
        // 4 Monumental Corner Pavilions / Turrets with corner pilasters & gilded spire finials
        addExteriorBox(xSign * 23.0, 23.5, zSign * 23.0, 7.6, 7.0, 7.6, mats.unionLimestone);
        addExteriorBox(xSign * 23.0, 27.1, zSign * 23.0, 8.2, 0.42, 8.2, mats.agedBrass, false);
        addExteriorBox(xSign * 23.0, 27.9, zSign * 23.0, 6.2, 1.8, 6.2, mats.verdigrisCopper);
        const finial = new THREE.Mesh(new THREE.ConeGeometry(1.1, 3.4, 8), mats.agedBrass);
        finial.position.set(xSign * 23.0, 30.5, zSign * 23.0);
        surfaceGroup.add(finial);
      }
    }

    // North & South Rooftop Ornamental Exterior Clocks overlooking the avenue & harbor
    const unionClockHands: Array<{ hourPivot: THREE.Object3D; minutePivot: THREE.Object3D }> = [];
    const buildClockFaceAssembly = (
      parent: THREE.Object3D,
      px: number,
      py: number,
      pz: number,
      rotY: number,
      radius: number
    ) => {
      const mount = new THREE.Group();
      mount.position.set(px, py, pz);
      mount.rotation.y = rotY;
      parent.add(mount);

      const dial = new THREE.Mesh(new THREE.CircleGeometry(radius, 32), mats.unionClockFace);
      const bezel = new THREE.Mesh(
        new THREE.TorusGeometry(radius + 0.06, 0.1, 10, 32),
        mats.agedBrass
      );
      bezel.position.z = 0.03;
      mount.add(dial, bezel);

      const hourPivot = new THREE.Group();
      hourPivot.position.z = 0.06;
      const hourHand = new THREE.Mesh(
        new THREE.BoxGeometry(0.11 * (radius / 1.45), radius * 0.54, 0.04),
        mats.rustedIron
      );
      hourHand.position.y = radius * 0.22;
      hourPivot.add(hourHand);

      const minutePivot = new THREE.Group();
      minutePivot.position.z = 0.095;
      const minuteHand = new THREE.Mesh(
        new THREE.BoxGeometry(0.075 * (radius / 1.45), radius * 0.78, 0.04),
        mats.rustedIron
      );
      minuteHand.position.y = radius * 0.34;
      minutePivot.add(minuteHand);

      const cap = new THREE.Mesh(new THREE.SphereGeometry(0.11, 10, 8), mats.agedBrass);
      cap.position.z = 0.12;
      mount.add(hourPivot, minutePivot, cap);
      unionClockHands.push({ hourPivot, minutePivot });
    };

    for (const zSign of [-1, 1]) {
      addExteriorBox(0, 26.8, zSign * 24.4, 8.8, 5.2, 2.2, mats.unionLimestone);
      addExteriorBox(0, 29.8, zSign * 24.4, 9.4, 0.9, 2.6, mats.agedBrass);
      buildClockFaceAssembly(
        surfaceGroup,
        0,
        26.8,
        zSign * 25.55,
        zSign > 0 ? 0 : Math.PI,
        1.65
      );
    }

    // Corner & Portal Streetlamps
    for (const lx of [-27.6, -7.2, 7.2, 27.6]) {
      for (const lz of [-27.6, 27.6]) {
        if (Math.abs(lx) < 10 && Math.abs(lz) < 27) continue;
        const lampPhase = rng() * Math.PI * 2;
        if (isPointInStreetcarClearance(cx + lx, cz + lz, 0.65)) continue;
        const lamp = buildStreetlamp(mats);
        lamp.position.set(lx, 0.14, lz);
        surfaceGroup.add(lamp);
        pushStaticPrismCaster(surfaceCasters, lampPoleOccluder, cx, cz, 0, lx, 2.94, lz);
        pushLightAnchor(lightAnchors, cx, cz, 0, lx, 5.7, lz, 0xffd188, 17, 22, 1.5, lampPhase, false);
      }
    }
    for (const lz of [-19.2, 19.2]) {
      for (const lx of [-27.6, 27.6]) {
        const lampPhase = rng() * Math.PI * 2;
        if (isPointInStreetcarClearance(cx + lx, cz + lz, 0.65)) continue;
        const lamp = buildStreetlamp(mats);
        lamp.position.set(lx, 0.14, lz);
        surfaceGroup.add(lamp);
        pushStaticPrismCaster(surfaceCasters, lampPoleOccluder, cx, cz, 0, lx, 2.94, lz);
        pushLightAnchor(lightAnchors, cx, cz, 0, lx, 5.7, lz, 0xffd188, 17, 22, 1.5, lampPhase, false);
      }
    }

    placeStreetCrowdAndLetters(
      surfaceGroup,
      [
        { x: -8.2, z: -26.8, y: 0.14, rotY: 2.95, withLetter: true },
        { x: 8.2, z: -26.8, y: 0.14, rotY: 3.35, withLetter: false },
        { x: -27.4, z: 9.2, y: 0.28, rotY: 1.45, withLetter: rng() > 0.5 },
      ],
      bx,
      bz,
      cx,
      cz,
      0,
      key,
      'Union Station Plaza',
      rng,
      artifacts,
      lightAnchors,
      surfaceCasters
    );

    // 4. Grand Interior Gallery (hotelInteriorGroup + HotelInteriorZone)
    const GALLERY_Y = 0.18;
    const BALCONY_Y = 6.2;
    const floors: HotelFloorSlab[] = [];
    const stairs: HotelStairFlight[] = [];

    // 3b. Beaux-Arts Covered Streetcar Boarding Platforms alongside East & West Union Station Curbside Tracks
    {
      const platGroup = new THREE.Group();
      const platTmpGeos = new Set<THREE.BufferGeometry>();
      const addPlatPart = (
        geo: THREE.BufferGeometry,
        mat: THREE.Material,
        px: number,
        py: number,
        pz: number,
        sx = 1,
        sy = 1,
        sz = 1,
        ry = 0,
        rz = 0
      ) => {
        platTmpGeos.add(geo);
        const m = new THREE.Mesh(geo, mat);
        m.position.set(px, py, pz);
        m.scale.set(sx, sy, sz);
        if (ry !== 0) m.rotation.y = ry;
        if (rz !== 0) m.rotation.z = rz;
        platGroup.add(m);
        return m;
      };

      const platColPlinthGeo = new THREE.BoxGeometry(0.32, 0.40, 0.32);
      const platColShaftGeo = new THREE.CylinderGeometry(0.085, 0.115, 3.196, 10);
      const platColCapGeo = new THREE.CylinderGeometry(0.155, 0.105, 0.176, 10);
      const platColCollarGeo = new THREE.CylinderGeometry(0.125, 0.125, 0.08, 10);
      const platColBraceGeo = new THREE.BoxGeometry(1.46, 0.085, 0.084);
      const platDoorCantBeamGeo = new THREE.BoxGeometry(1.74, 0.14, 0.12);
      const platDoorBraceGeo = new THREE.BoxGeometry(1.44, 0.085, 0.084);
      const platWindbreakPostGeo = new THREE.BoxGeometry(0.09, 2.66, 0.12);
      const platOuterFasciaGeo = applyBoxWorldUVs(new THREE.BoxGeometry(0.14, 0.26, 31.0), 0.14, 0.26, 31.0, 12);
      const platBayInnerFasciaGeo = applyBoxWorldUVs(new THREE.BoxGeometry(0.14, 0.26, 8.44), 0.14, 0.26, 8.44, 10);
      const platCenterInnerFasciaGeo = applyBoxWorldUVs(new THREE.BoxGeometry(0.14, 0.26, 14.0), 0.14, 0.26, 14.0, 10);
      const platBaySoffitGeo = applyBoxWorldUVs(new THREE.BoxGeometry(2.84, 0.04, 8.38), 2.84, 0.04, 8.38, 10);
      const platCenterSoffitGeo = applyBoxWorldUVs(new THREE.BoxGeometry(1.20, 0.04, 13.94), 1.20, 0.04, 13.94, 10);
      const platBayTieGeo = new THREE.BoxGeometry(2.84, 0.14, 0.12);
      const platBayVaultGeo = new THREE.CylinderGeometry(1.0, 1.0, 8.42, 14, 1, false, -Math.PI * 0.5, Math.PI);
      platBayVaultGeo.rotateX(-Math.PI * 0.5);
      const platCenterVaultGeo = new THREE.CylinderGeometry(1.0, 1.0, 13.98, 14, 1, false, -Math.PI * 0.5, Math.PI);
      platCenterVaultGeo.rotateX(-Math.PI * 0.5);
      const platRibGeo = new THREE.CylinderGeometry(1.0, 1.0, 0.12, 14, 1, false, -Math.PI * 0.5, Math.PI);
      platRibGeo.rotateX(-Math.PI * 0.5);
      const platLampStemGeo = new THREE.CylinderGeometry(0.025, 0.025, 0.38, 6);
      const platLampCapGeo = new THREE.CylinderGeometry(0.07, 0.15, 0.09, 8);
      const platLampGlobeGeo = new THREE.SphereGeometry(0.13, 10, 8);

      for (const xSign of [-1, 1] as const) {
        // Walkable platform deck (extends to ±30.28 for seamless boarding/alighting onto streetcar step at relLat <= 1.85)
        floors.push({
          minX: xSign < 0 ? -30.28 : 26.5,
          maxX: xSign < 0 ? -26.5 : 30.28,
          minZ: -15.2,
          maxZ: 15.2,
          y: 0.28,
        });
        for (const zSign of [-1, 1] as const) {
          stairs.push({
            minX: xSign < 0 ? -30.18 : 26.5,
            maxX: xSign < 0 ? -26.5 : 30.18,
            minZ: zSign < 0 ? -16.0 : 15.2,
            maxZ: zSign < 0 ? -15.2 : 16.0,
            yLow: 0.14,
            yHigh: 0.28,
            axis: 'z',
            dir: zSign < 0 ? 1 : -1,
          });
        }

        // Main limestone platform slab (|x| in [26.52, 29.84], y in [-0.04, 0.28], z in [-15.2, +15.2])
        addPlatPart(
          applyBoxWorldUVs(new THREE.BoxGeometry(3.32, 0.32, 30.4), 3.32, 0.32, 30.4, 12),
          mats.limestone,
          xSign * 28.18,
          0.12,
          0
        );
        // Brass doorway threshold step sill bridging Union Station portal (0.18 -> 0.28)
        addPlatPart(
          new THREE.BoxGeometry(0.14, 0.06, 9.0),
          mats.agedBrass,
          xSign * 26.54,
          0.20,
          0
        );
        // Travertine bullnose curb (|x| in [29.85, 30.15], y in [-0.04, 0.26]) & proud aged-brass safety warning strip (y in [0.262, 0.292])
        addPlatPart(
          applyBoxWorldUVs(new THREE.BoxGeometry(0.30, 0.30, 30.36), 0.30, 0.30, 30.36, 12),
          mats.romanTravertine,
          xSign * 30.00,
          0.11,
          0
        );
        addPlatPart(
          applyBoxWorldUVs(new THREE.BoxGeometry(0.30, 0.03, 30.34), 0.30, 0.03, 30.34, 8),
          mats.agedBrass,
          xSign * 29.995,
          0.277,
          0
        );

        // Two-step North & South platform access ramps (bridging 0.28 deck smoothly to 0.14 sidewalk)
        for (const zSign of [-1, 1] as const) {
          addPlatPart(
            applyBoxWorldUVs(new THREE.BoxGeometry(3.62, 0.255, 0.38), 3.62, 0.255, 0.38, 8),
            mats.limestone,
            xSign * 28.33,
            0.0875,
            zSign * 15.40
          );
          addPlatPart(
            applyBoxWorldUVs(new THREE.BoxGeometry(3.62, 0.192, 0.38), 3.62, 0.192, 0.38, 8),
            mats.limestone,
            xSign * 28.33,
            0.056,
            zSign * 15.80
          );
        }

        // Fluted cast-iron & brass rear canopy columns + cantilevered wrought-iron knee braces (unobstructed street-facing boarding apron)
        const innerColZ = [-14.8, -10.8, -7.2, 7.2, 10.8, 14.8];
        for (const pz of innerColZ) {
          const px = xSign * 27.15;
          addPlatPart(platColPlinthGeo, mats.streetcarPoleIron, px, 0.482, pz);
          addPlatPart(platColShaftGeo, mats.streetcarPoleIron, px, 2.282, pz);
          addPlatPart(platColCollarGeo, mats.agedBrass, px, 3.12, pz);
          addPlatPart(platColCapGeo, mats.agedBrass, px, 3.970, pz);
          colliders.push(localBoxToWorldAABB(cx, cz, 0, px, pz, 0.16, 0.16, 4.15, 0.2));
          pushStaticBoxCaster(surfaceCasters, cx, cz, 0, px, 2.18, pz, 0.22, 3.8, 0.22);
          addPlatPart(platBayTieGeo, mats.streetcarPoleIron, xSign * 28.58, 4.18, pz);
          addPlatPart(platColBraceGeo, mats.streetcarPoleIron, xSign * 27.77, 3.60, pz, 1, 1, 1, 0, xSign * 0.72);
          addPlatPart(platRibGeo, mats.agedBrass, xSign * 28.58, 4.338, pz, 1.65, 0.727, 1.0);
        }
        // Central portal canopy cantilevers anchored directly from the 4 limestone entrance pillars (±4.35, ±6.15)
        for (const pz of [-6.15, -4.35, 4.35, 6.15]) {
          addPlatPart(platDoorCantBeamGeo, mats.streetcarPoleIron, xSign * 29.13, 4.18, pz);
          addPlatPart(platDoorBraceGeo, mats.streetcarPoleIron, xSign * 28.78, 3.62, pz, 1, 1, 1, 0, xSign * 0.72);
          addPlatPart(platRibGeo, mats.agedBrass, xSign * 29.40, 4.338, pz, 0.794, 0.481, 1.0);
        }

        // Eave fascia beams, underside travertine soffits & vaulted verdigris-copper roofs (<= 5.04m, well under 5.85m wires)
        addPlatPart(platOuterFasciaGeo, mats.agedBrass, xSign * 30.08, 4.20, 0);
        addPlatPart(platBayInnerFasciaGeo, mats.agedBrass, xSign * 27.08, 4.20, -11.28);
        addPlatPart(platBayInnerFasciaGeo, mats.agedBrass, xSign * 27.08, 4.20, 11.28);
        addPlatPart(platCenterInnerFasciaGeo, mats.agedBrass, xSign * 28.72, 4.20, 0);

        addPlatPart(platBaySoffitGeo, mats.romanTravertine, xSign * 28.58, 4.31, -11.28);
        addPlatPart(platBaySoffitGeo, mats.romanTravertine, xSign * 28.58, 4.31, 11.28);
        addPlatPart(platCenterSoffitGeo, mats.romanTravertine, xSign * 29.40, 4.31, 0);

        addPlatPart(platBayVaultGeo, mats.verdigrisCopper, xSign * 28.58, 4.335, -11.28, 1.59, 0.70, 1.0);
        addPlatPart(platBayVaultGeo, mats.verdigrisCopper, xSign * 28.58, 4.335, 11.28, 1.59, 0.70, 1.0);
        addPlatPart(platCenterVaultGeo, mats.verdigrisCopper, xSign * 29.40, 4.335, 0, 0.76, 0.46, 1.0);

        pushStaticBoxCaster(surfaceCasters, cx, cz, 0, xSign * 28.58, 4.58, -11.28, 3.16, 0.48, 8.42);
        pushStaticBoxCaster(surfaceCasters, cx, cz, 0, xSign * 28.58, 4.58, 11.28, 3.16, 0.48, 8.42);
        pushStaticBoxCaster(surfaceCasters, cx, cz, 0, xSign * 29.40, 4.52, 0, 1.50, 0.36, 13.98);

        // Partial glazed wrought-iron end windbreak screens (leaving outer boarding lane & steps open)
        for (const zSign of [-1, 1] as const) {
          const wz = zSign * 14.8;
          const wx = xSign * 27.915;
          addPlatPart(new THREE.BoxGeometry(1.17, 0.88, 0.10), mats.streetcarPoleIron, wx, 0.725, wz);
          addPlatPart(new THREE.BoxGeometry(1.19, 0.06, 0.13), mats.agedBrass, wx, 1.205, wz);
          addPlatPart(new THREE.BoxGeometry(1.15, 1.60, 0.05), mats.carGlass, wx, 2.04, wz);
          addPlatPart(new THREE.BoxGeometry(1.19, 0.08, 0.13), mats.agedBrass, wx, 2.89, wz);
          addPlatPart(platWindbreakPostGeo, mats.streetcarPoleIron, xSign * 28.56, 1.605, wz);
          colliders.push(localBoxToWorldAABB(cx, cz, 0, wx, wz, 0.62, 0.12, 3.0, 0.2));
        }

        // Carved mahogany & brass waiting benches tucked against Union facade in North & South bays
        for (const bzPos of [-12.8, -9.0, 9.0, 12.8]) {
          addPlatPart(new THREE.BoxGeometry(0.68, 0.10, 2.30), mats.mahoganyWood, xSign * 27.72, 0.72, bzPos);
          addPlatPart(new THREE.BoxGeometry(0.10, 0.478, 2.30), mats.mahoganyWood, xSign * 27.435, 1.011, bzPos);
          addPlatPart(new THREE.BoxGeometry(0.56, 0.385, 0.14), mats.agedBrass, xSign * 27.72, 0.4745, bzPos - 0.92);
          addPlatPart(new THREE.BoxGeometry(0.56, 0.385, 0.14), mats.agedBrass, xSign * 27.72, 0.4745, bzPos + 0.92);
          colliders.push(localBoxToWorldAABB(cx, cz, 0, xSign * 27.72, bzPos, 0.36, 1.18, 1.35, 0.2));
          pushStaticBoxCaster(surfaceCasters, cx, cz, 0, xSign * 27.72, 0.65, bzPos, 0.68, 0.70, 2.30);
        }

        // Illuminated track-facing Beaux-Arts fascia name sign
        const platSignMat = mats.createUnionSignMaterial(
          xSign < 0 ? 'UNION STATION · WEST PLATFORM' : 'UNION STATION · EAST PLATFORM',
          xSign < 0 ? 'LINE A STREETCAR · UPTOWN' : 'LINE A STREETCAR · WATERFRONT'
        );
        addPlatPart(new THREE.BoxGeometry(0.08, 0.60, 4.80), mats.agedBrass, xSign * 30.22, 4.20, 0);
        addPlatPart(
          new THREE.PlaneGeometry(4.60, 0.54),
          platSignMat,
          xSign * 30.268,
          4.20,
          0,
          1,
          1,
          1,
          xSign > 0 ? Math.PI / 2 : -Math.PI / 2
        );

        // Suspended purple-and-cream enamel STREETCAR STOP blade sign aligned above front boarding door
        const frontStopZ = xSign * 5.5;
        const stopBladeMat = mats.createStreetcarStopSignMaterial(
          xSign < 0 ? 'Line A · Uptown' : 'Line A · Waterfront'
        );
        addPlatPart(platLampStemGeo, mats.agedBrass, xSign * 29.40, 4.04, frontStopZ, 1, 1.4, 1);
        addPlatPart(new THREE.BoxGeometry(0.96, 0.48, 0.18), mats.streetcarPoleIron, xSign * 29.40, 3.55, frontStopZ);
        addPlatPart(new THREE.PlaneGeometry(0.92, 0.44), stopBladeMat, xSign * 29.40, 3.55, frontStopZ + 0.098, 1, 1, 1, 0);
        addPlatPart(new THREE.PlaneGeometry(0.92, 0.44), stopBladeMat, xSign * 29.40, 3.55, frontStopZ - 0.098, 1, 1, 1, Math.PI);

        // Warm canopy pendant lanterns & platform lighting anchors
        for (const lzPos of [-12.8, -5.2, 5.2, 12.8]) {
          const lxPos = xSign * 29.38;
          addPlatPart(platLampStemGeo, mats.agedBrass, lxPos, 4.115, lzPos);
          addPlatPart(platLampCapGeo, mats.agedBrass, lxPos, 3.92, lzPos);
          addPlatPart(platLampGlobeGeo, mats.windowWarmLit, lxPos, 3.78, lzPos);
        }
        for (const az of [-9.8, 9.8]) {
          pushLightAnchor(lightAnchors, cx, cz, 0, xSign * 29.0, 3.68, az, 0xffd99c, 15, 20, 1.25, rng() * Math.PI * 2, false);
        }
      }

      const platBaked = bakeGroupToParts(platGroup, (g) => g);
      platTmpGeos.forEach((g) => g.dispose());
      for (let i = 0; i < platBaked.length; i++) {
        const p = platBaked[i];
        const m = new THREE.Mesh(p.geo, p.mat);
        m.castShadow = !isSoftwareGl;
        m.receiveShadow = true;
        surfaceGroup.add(m);
      }
    }

    // Helper for non-overlapping Gallery Marble Floor slabs at y = 0.18 (top 0.18, bottom 0.00)
    const addGalleryFloorRect = (x0: number, x1: number, z0: number, z1: number, yTop = GALLERY_Y, thickness = 0.18) => {
      const w = x1 - x0;
      const d = z1 - z0;
      const mesh = new THREE.Mesh(
        applyBoxWorldUVs(new THREE.BoxGeometry(w, thickness, d), w, thickness, d, 12),
        mats.limestone
      );
      mesh.position.set((x0 + x1) * 0.5, yTop - thickness * 0.5, (z0 + z1) * 0.5);
      mesh.receiveShadow = true;
      hotelInteriorGroup.add(mesh);
      floors.push({ minX: x0, maxX: x1, minZ: z0, maxZ: z1, y: yTop });
    };

    // Main Gallery Marble Floor cut cleanly around NW, NE, and SW Grand Vault Stairwell pits
    addGalleryFloorRect(-24.5, 24.5, -24.5, UNION_NW_STAIR.minZ);
    addGalleryFloorRect(-24.5, UNION_NW_STAIR.minX, UNION_NW_STAIR.minZ, UNION_NW_STAIR.maxZ);
    addGalleryFloorRect(UNION_NW_STAIR.maxX, UNION_NE_STAIR.minX, UNION_NW_STAIR.minZ, UNION_NW_STAIR.maxZ);
    addGalleryFloorRect(UNION_NE_STAIR.maxX, 24.5, UNION_NE_STAIR.minZ, UNION_NE_STAIR.maxZ);
    addGalleryFloorRect(-24.5, 24.5, UNION_NW_STAIR.maxZ, UNION_SW_STAIR.minZ);
    addGalleryFloorRect(-24.5, UNION_SW_STAIR.minX, UNION_SW_STAIR.minZ, UNION_SW_STAIR.maxZ);
    addGalleryFloorRect(UNION_SW_STAIR.maxX, 24.5, UNION_SW_STAIR.minZ, UNION_SW_STAIR.maxZ);
    addGalleryFloorRect(-24.5, 24.5, UNION_SW_STAIR.maxZ, 24.5);

    // 4 Entrance Portal Threshold Marble Slabs (spanning wall depth 24.5 .. 26.5, flush between portal jambs)
    addGalleryFloorRect(-portalHalf, portalHalf, -26.5, -24.5);
    addGalleryFloorRect(-portalHalf, portalHalf, 24.5, 26.5);
    addGalleryFloorRect(-26.5, -24.5, -portalHalf, portalHalf);
    addGalleryFloorRect(24.5, 26.5, -portalHalf, portalHalf);

    // Subtle 4cm brass nosing strips bridging Gallery Floor 0.18 cleanly to each Grand Stair top step
    for (const [nosX, nosMidZ, nosD] of [
      [UNION_NW_STAIR.maxX, (UNION_NW_STAIR.minZ + UNION_NW_STAIR.maxZ) * 0.5, UNION_NW_STAIR.maxZ - UNION_NW_STAIR.minZ],
      [UNION_NE_STAIR.minX, (UNION_NE_STAIR.minZ + UNION_NE_STAIR.maxZ) * 0.5, UNION_NE_STAIR.maxZ - UNION_NE_STAIR.minZ],
      [UNION_SW_STAIR.maxX, (UNION_SW_STAIR.minZ + UNION_SW_STAIR.maxZ) * 0.5, UNION_SW_STAIR.maxZ - UNION_SW_STAIR.minZ],
    ]) {
      const subNosing = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.04, nosD), mats.agedBrass);
      subNosing.position.set(nosX, GALLERY_Y - 0.02, nosMidZ);
      hotelInteriorGroup.add(subNosing);
    }

    // Rotunda Brass Compass-Rose Floor Inlays around Central Clock
    for (const [rIn, rOut] of [
      [4.5, 4.95],
      [7.8, 8.05],
      [11.4, 11.65],
    ]) {
      const ringGeo = new THREE.RingGeometry(rIn, rOut, 40);
      ringGeo.rotateX(-Math.PI / 2);
      const ring = new THREE.Mesh(ringGeo, mats.agedBrass);
      ring.position.set(0, GALLERY_Y + 0.008, 0);
      hotelInteriorGroup.add(ring);
    }

    // 5. Large Central 4-Faced Clock & Circular Information Pavilion at (0, 0)
    const clockGroup = new THREE.Group();
    hotelInteriorGroup.add(clockGroup);

    const plinth = new THREE.Mesh(new THREE.CylinderGeometry(3.85, 4.05, 0.16, 32), mats.limestone);
    plinth.position.set(0, GALLERY_Y + 0.08, 0);
    plinth.receiveShadow = true;
    const deskBase = new THREE.Mesh(new THREE.CylinderGeometry(3.55, 3.6, 0.96, 32), mats.mahoganyWood);
    deskBase.position.set(0, GALLERY_Y + 0.64, 0);
    const deskTop = new THREE.Mesh(new THREE.CylinderGeometry(3.72, 3.68, 0.12, 32), mats.agedBrass);
    deskTop.position.set(0, GALLERY_Y + 1.18, 0);
    const grilleRing = new THREE.Mesh(new THREE.TorusGeometry(3.45, 0.055, 8, 32), mats.agedBrass);
    grilleRing.rotation.x = Math.PI / 2;
    grilleRing.position.set(0, GALLERY_Y + 1.62, 0);
    const pavilionCore = new THREE.Mesh(new THREE.CylinderGeometry(1.38, 1.48, 2.3, 20), mats.limestone);
    pavilionCore.position.set(0, GALLERY_Y + 1.25, 0);
    clockGroup.add(plinth, deskBase, deskTop, grilleRing, pavilionCore);

    // 8 Art Deco banker's lamps & brass stanchions around Information Desk
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
      const lr = 3.22;
      const lx = Math.cos(a) * lr;
      const lz = Math.sin(a) * lr;
      const post = new THREE.Mesh(bankerPostGeo, mats.agedBrass);
      post.position.set(lx, GALLERY_Y + 1.4, lz);
      const shade = new THREE.Mesh(bankerShadeGeo, mats.verdigrisCopper);
      shade.position.set(lx, GALLERY_Y + 1.62, lz);
      shade.rotation.y = -a + Math.PI / 2;
      const bulb = new THREE.Mesh(chandBulbGeo, mats.windowWarmLit);
      bulb.scale.setScalar(0.55);
      bulb.position.set(lx, GALLERY_Y + 1.54, lz);
      clockGroup.add(post, shade, bulb);
    }

    // Monumental Central Pedestal Column + 4-Faced Giant Clock (center y = 7.45, face diameter 2.9m)
    const clockPed = new THREE.Mesh(new THREE.CylinderGeometry(0.88, 1.05, 3.05, 16), mats.agedBrass);
    clockPed.position.set(0, 3.92, 0);
    const clockBaseBox = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.55, 2.8), mats.agedBrass);
    clockBaseBox.position.set(0, 5.42, 0);
    const clockCase = new THREE.Mesh(new THREE.BoxGeometry(3.46, 3.56, 3.46), mats.agedBrass);
    clockCase.position.set(0, 7.45, 0);
    const clockCapBox = new THREE.Mesh(new THREE.BoxGeometry(3.84, 0.45, 3.84), mats.agedBrass);
    clockCapBox.position.set(0, 9.42, 0);
    const clockDome = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 1.72, 1.05, 16), mats.agedBrass);
    clockDome.position.set(0, 10.12, 0);
    const clockOrb = new THREE.Mesh(new THREE.SphereGeometry(0.28, 14, 10), mats.windowWarmLit);
    clockOrb.position.set(0, 10.78, 0);
    const clockSpire = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.36, 10), mats.agedBrass);
    clockSpire.position.set(0, 10.98, 0);
    clockGroup.add(clockPed, clockBaseBox, clockCase, clockCapBox, clockDome, clockOrb, clockSpire);

    // 4 Giant Illuminated Opal-Glass Clock Faces (N / S / E / W)
    buildClockFaceAssembly(clockGroup, 0, 7.45, -1.75, Math.PI, 1.46);
    buildClockFaceAssembly(clockGroup, 0, 7.45, 1.75, 0, 1.46);
    buildClockFaceAssembly(clockGroup, 1.75, 7.45, 0, Math.PI / 2, 1.46);
    buildClockFaceAssembly(clockGroup, -1.75, 7.45, 0, -Math.PI / 2, 1.46);

    pushLightAnchor(lightAnchors, cx, cz, 0, 0, 10.95, 0, 0xffe2a2, 28, 28, 1.35, 0.2, false, key);
    colliders.push(
      localBoxToWorldAABB(cx, cz, 0, 0, 0, 3.72, 3.72, 2.8, -0.5),
      localBoxToWorldAABB(cx, cz, 0, 0, 0, 1.92, 1.92, 11.25, -0.5)
    );
    pushStaticBoxCaster(interiorCasters, cx, cz, 0, 0, 0.72, 0, 7.3, 1.12, 7.3);
    const clockTowerCasterIdx = interiorCasters.length;
    pushStaticBoxCaster(interiorCasters, cx, cz, 0, 0, 5.2, 0, 2.2, 8.8, 2.2);

    // 6. Grand Walkable East & West Mezzanine Balconies (y = 6.2), North Cross-Bridge & Monorail Platform Stairs (6.2 -> 11.6)
    const railingProtoGroup = new THREE.Group();
    const monoRailingGroup = new THREE.Group();
    monoRailingGroup.rotation.y = MONO_ROT_Y;
    railingProtoGroup.add(monoRailingGroup);
    const railingTmpGeos: THREE.BufferGeometry[] = [];
    const regRailTmp = <T extends THREE.BufferGeometry>(g: T): T => {
      railingTmpGeos.push(g);
      return g;
    };

    const addOpenRailing = (
      x0: number,
      z0: number,
      x1: number,
      z1: number,
      yBase: number,
      opts?: { parent?: THREE.Object3D; withCurb?: boolean; height?: number }
    ) => {
      const len = Math.hypot(x1 - x0, z1 - z0);
      if (len < 0.05) return;
      const parent = opts?.parent ?? railingProtoGroup;
      const withCurb = opts?.withCurb ?? true;
      const height = opts?.height ?? 1.04;
      const mx = (x0 + x1) * 0.5;
      const mz = (z0 + z1) * 0.5;
      const ang = Math.atan2(x1 - x0, z1 - z0);

      const g = new THREE.Group();
      g.position.set(mx, yBase, mz);
      g.rotation.y = ang;

      if (withCurb) {
        const curb = new THREE.Mesh(
          regRailTmp(applyBoxWorldUVs(new THREE.BoxGeometry(0.16, 0.10, len + 0.02), 0.16, 0.10, len + 0.02, 8)),
          mats.limestone
        );
        curb.position.set(0, 0.05, 0);
        g.add(curb);
      }

      const botRail = new THREE.Mesh(regRailTmp(new THREE.BoxGeometry(0.06, 0.055, len)), mats.rustedIron);
      botRail.position.set(0, 0.16, 0);
      const midRail = new THREE.Mesh(regRailTmp(new THREE.BoxGeometry(0.06, 0.055, len)), mats.rustedIron);
      midRail.position.set(0, 0.56, 0);
      const topSub = new THREE.Mesh(regRailTmp(new THREE.BoxGeometry(0.07, 0.05, len)), mats.rustedIron);
      topSub.position.set(0, height - 0.08, 0);
      const cap = new THREE.Mesh(regRailTmp(new THREE.BoxGeometry(0.15, 0.08, len + 0.06)), mats.agedBrass);
      cap.position.set(0, height, 0);
      g.add(botRail, midRail, topSub, cap);

      const balH = Math.max(0.24, height - 0.24);
      const balCount = Math.max(2, Math.floor(len / 0.48) + 1);
      const balGeo = regRailTmp(new THREE.BoxGeometry(0.045, balH, 0.045));
      for (let i = 0; i < balCount; i++) {
        const t = (i + 0.5) / balCount - 0.5;
        const bal = new THREE.Mesh(balGeo, mats.rustedIron);
        bal.position.set(0, 0.16 + balH * 0.5, t * Math.max(0.05, len - 0.22));
        g.add(bal);
      }

      const newelCount = Math.max(2, Math.round(len / 3.6) + 1);
      const newelGeo = regRailTmp(new THREE.BoxGeometry(0.14, height + 0.02, 0.14));
      const finialGeo = regRailTmp(new THREE.BoxGeometry(0.17, 0.05, 0.17));
      for (let i = 0; i < newelCount; i++) {
        const pz = -len * 0.5 + (len * i) / (newelCount - 1);
        const post = new THREE.Mesh(newelGeo, mats.agedBrass);
        post.position.set(0, (height + 0.02) * 0.5, pz);
        const fin = new THREE.Mesh(finialGeo, mats.agedBrass);
        fin.position.set(0, height + 0.045, pz);
        g.add(post, fin);
      }

      parent.add(g);
    };

    const addSlopedStairRailing = (
      x0: number,
      y0: number,
      z0: number,
      x1: number,
      y1: number,
      z1: number,
      opts?: { parent?: THREE.Object3D; stringerMat?: THREE.Material; includeStringer?: boolean }
    ) => {
      const dx = x1 - x0;
      const dy = y1 - y0;
      const dz = z1 - z0;
      const horizLen = Math.hypot(dx, dz);
      if (horizLen < 0.05) return;
      const slopeLen = Math.hypot(horizLen, dy);
      const parent = opts?.parent ?? railingProtoGroup;
      const includeStringer = opts?.includeStringer ?? true;
      const stringerMat = opts?.stringerMat ?? mats.rustedIron;

      const g = new THREE.Group();
      g.position.set((x0 + x1) * 0.5, (y0 + y1) * 0.5, (z0 + z1) * 0.5);
      g.rotation.y = Math.atan2(dx, dz);
      const pitch = -Math.atan2(dy, horizLen);

      if (includeStringer) {
        const str = new THREE.Mesh(
          regRailTmp(applyBoxWorldUVs(new THREE.BoxGeometry(0.20, 0.36, slopeLen + 0.18), 0.20, 0.36, slopeLen + 0.18, 12)),
          stringerMat
        );
        str.position.set(0, -0.18, 0);
        str.rotation.x = pitch;
        g.add(str);
      }

      const addSlopedBar = (w: number, h: number, yOff: number, mat: THREE.Material, extraLen = 0.10) => {
        const bar = new THREE.Mesh(regRailTmp(new THREE.BoxGeometry(w, h, slopeLen + extraLen)), mat);
        bar.position.set(0, yOff, 0);
        bar.rotation.x = pitch;
        g.add(bar);
      };
      addSlopedBar(0.06, 0.055, 0.16, mats.rustedIron);
      addSlopedBar(0.06, 0.055, 0.56, mats.rustedIron);
      addSlopedBar(0.07, 0.05, 0.94, mats.rustedIron);
      addSlopedBar(0.15, 0.08, 1.02, mats.agedBrass, 0.18);

      const balGeo = regRailTmp(new THREE.BoxGeometry(0.045, 0.86, 0.045));
      const balCount = Math.max(2, Math.floor(horizLen / 0.48));
      for (let i = 0; i < balCount; i++) {
        const t = (i + 0.5) / balCount - 0.5;
        const yAtT = dy * t;
        const bal = new THREE.Mesh(balGeo, mats.rustedIron);
        bal.position.set(0, yAtT + 0.57, horizLen * t);
        g.add(bal);
      }

      const newelGeo = regRailTmp(new THREE.BoxGeometry(0.15, 1.10, 0.15));
      const finGeo = regRailTmp(new THREE.BoxGeometry(0.18, 0.05, 0.18));
      const newelTs = horizLen > 6.0 ? [-0.5, 0, 0.5] : [-0.5, 0.5];
      for (const nt of newelTs) {
        const yAtT = dy * nt;
        const post = new THREE.Mesh(newelGeo, mats.agedBrass);
        post.position.set(0, yAtT + 0.54, horizLen * nt);
        const fin = new THREE.Mesh(finGeo, mats.agedBrass);
        fin.position.set(0, yAtT + 1.11, horizLen * nt);
        g.add(post, fin);
      }

      parent.add(g);
    };

    const addBalconySlab = (x0: number, x1: number, z0: number, z1: number, yTop = BALCONY_Y) => {
      const w = x1 - x0;
      const d = z1 - z0;
      const mesh = new THREE.Mesh(
        applyBoxWorldUVs(new THREE.BoxGeometry(w, 0.36, d), w, 0.36, d, 12),
        mats.limestone
      );
      mesh.position.set((x0 + x1) * 0.5, yTop - 0.18, (z0 + z1) * 0.5);
      mesh.receiveShadow = true;
      hotelInteriorGroup.add(mesh);
      floors.push({ minX: x0, maxX: x1, minZ: z0, maxZ: z1, y: yTop });
      pushStaticBoxCaster(interiorCasters, cx, cz, 0, (x0 + x1) * 0.5, yTop - 0.18, (z0 + z1) * 0.5, w, 0.36, d);
    };

    // West & East Balconies (x in [-24.5, -18.5] & [18.5, 24.5], z in [-22.5, +22.5])
    addBalconySlab(-24.5, -18.5, -22.5, 22.5);
    addBalconySlab(18.5, 24.5, -22.5, 22.5);
    // North Cross-Balcony Bridge at y = 6.2 (connects West & East balconies cleanly beneath the hanging monorail!)
    addBalconySlab(-18.5, 18.5, -21.5, -18.5);
    for (const bzEdge of [-21.42, -18.58]) {
      addOpenRailing(-18.58, bzEdge, 18.58, bzEdge, BALCONY_Y);
      colliders.push(
        localBoxToWorldAABB(cx, cz, 0, 0, bzEdge, 18.6, 0.18, BALCONY_Y + 1.6, BALCONY_Y - 0.15)
      );
    }
    // Stair top landings flush with balconies at z in [19.0, 22.5]
    addBalconySlab(-18.5, -15.5, 19.0, 22.5);
    addBalconySlab(15.5, 18.5, 19.0, 22.5);

    // Balcony supporting marble arcade piers (along x = ±19.1, z = -19, -9, +9, +19)
    for (const xSign of [-1, 1]) {
      for (const pz of [-19.0, -9.0, 9.0, 19.0]) {
        const pier = new THREE.Mesh(
          applyBoxWorldUVs(new THREE.BoxGeometry(0.68, BALCONY_Y - GALLERY_Y, 0.68), 0.68, 6.0, 0.68, 8),
          mats.limestone
        );
        pier.position.set(xSign * 19.0, (GALLERY_Y + BALCONY_Y) * 0.5, pz);
        hotelInteriorGroup.add(pier);
        colliders.push(localBoxToWorldAABB(cx, cz, 0, xSign * 19.0, pz, 0.38, 0.38, BALCONY_Y, -0.5));
        pushStaticBoxCaster(interiorCasters, cx, cz, 0, xSign * 19.0, (GALLERY_Y + BALCONY_Y) * 0.5, pz, 0.68, 6.0, 0.68);
      }

      // Balcony railings along inner rim x = ±18.58 (open along z in [-21.5, -18.5] for Cross-Bridge and [19.0, 22.5] for stair landings)
      for (const [rz0, rz1] of [
        [-22.5, -21.5],
        [-18.5, 19.0],
      ]) {
        const rLen = rz1 - rz0;
        const rMid = (rz0 + rz1) * 0.5;
        addOpenRailing(xSign * 18.58, rz0, xSign * 18.58, rz1, BALCONY_Y);
        colliders.push(
          localBoxToWorldAABB(cx, cz, 0, xSign * 18.58, rMid, 0.18, rLen * 0.5 + 0.08, BALCONY_Y + 1.6, BALCONY_Y - 0.15)
        );
      }
      // End balcony rails at z = -22.42 and z = +22.42
      addOpenRailing(xSign * 18.5, -22.42, xSign * 24.5, -22.42, BALCONY_Y);
      addOpenRailing(xSign * 15.5, 22.42, xSign * 24.5, 22.42, BALCONY_Y);
      // Inner landing guard railing at x = ±15.42 across z in [19.0, 22.42] (seals top of Balcony Stairs)
      addOpenRailing(xSign * 15.42, 19.0, xSign * 15.42, 22.42, BALCONY_Y);
      // Exterior doorway overlook railing at x = ±24.42 across z in [-4.65, 4.65] (prevents falling through tall E/W entrance portals)
      addOpenRailing(xSign * 24.42, -4.65, xSign * 24.42, 4.65, BALCONY_Y);

      colliders.push(
        localBoxToWorldAABB(cx, cz, 0, xSign * 21.5, -22.42, 3.08, 0.18, BALCONY_Y + 1.6, BALCONY_Y - 0.15),
        localBoxToWorldAABB(cx, cz, 0, xSign * 20.0, 22.42, 4.58, 0.18, BALCONY_Y + 1.6, BALCONY_Y - 0.15),
        localBoxToWorldAABB(cx, cz, 0, xSign * 15.42, 20.71, 0.18, 1.85, BALCONY_Y + 1.6, BALCONY_Y - 0.15),
        localBoxToWorldAABB(cx, cz, 0, xSign * 24.42, 0, 0.22, 4.85, BALCONY_Y + 1.6, BALCONY_Y - 0.15)
      );

      pushLightAnchor(lightAnchors, cx, cz, 0, xSign * 21.2, BALCONY_Y + 3.4, -11.0, 0xffcc82, 16, 18, 1.5, rng() * Math.PI * 2, false, key);
      pushLightAnchor(lightAnchors, cx, cz, 0, xSign * 21.2, BALCONY_Y + 3.4, 11.0, 0xffcc82, 16, 18, 1.5, rng() * Math.PI * 2, false, key);
    }

    // Twin Grand Balcony Marble Staircases (x = ±[15.5..18.5], z = +9.0 -> +19.0, y = 0.18 -> 6.20)
    const bStairSteps = 20;
    const bStairRun = 10.0;
    const bStepD = bStairRun / bStairSteps;
    for (const xSign of [-1, 1]) {
      const scx = xSign * 17.0;
      const minX = xSign < 0 ? -18.5 : 15.5;
      const maxX = xSign < 0 ? -15.5 : 18.5;
      stairs.push({
        minX,
        maxX,
        minZ: 9.0,
        maxZ: 19.0,
        axis: 'z',
        dir: 1,
        yLow: GALLERY_Y,
        yHigh: BALCONY_Y,
      });

      for (let i = 0; i < bStairSteps; i++) {
        const t = (i + 0.5) / bStairSteps;
        const sz = THREE.MathUtils.lerp(9.0, 19.0, t);
        const syTop = THREE.MathUtils.lerp(GALLERY_Y, BALCONY_Y, t);
        const h = syTop - GALLERY_Y;
        const step = new THREE.Mesh(new THREE.BoxGeometry(2.96, h, bStepD + 0.01), mats.limestone);
        step.position.set(scx, GALLERY_Y + h * 0.5, sz);
        step.receiveShadow = true;
        const tread = new THREE.Mesh(new THREE.BoxGeometry(2.9, 0.04, 0.08), mats.agedBrass);
        tread.position.set(scx, syTop + 0.012, sz - bStepD * 0.36);
        hotelInteriorGroup.add(step, tread);
      }

      // Open sloped limestone stringer + wrought-iron balusters & aged-brass handrails on both sides of balcony staircases
      const innerEdgeX = xSign * 15.42;
      const outerEdgeX = xSign * 18.58;
      addSlopedStairRailing(innerEdgeX, GALLERY_Y, 9.0, innerEdgeX, BALCONY_Y, 19.0, {
        stringerMat: mats.limestone,
      });
      addSlopedStairRailing(outerEdgeX, GALLERY_Y, 9.0, outerEdgeX, BALCONY_Y, 19.0, {
        stringerMat: mats.limestone,
      });

      // Colliders keep ground-floor & stair walkers cleanly inside stair balustrades without blocking balcony entrance
      colliders.push(
        localBoxToWorldAABB(cx, cz, 0, innerEdgeX, 14.0, 0.18, 5.1, BALCONY_Y + 1.6, -0.5),
        localBoxToWorldAABB(cx, cz, 0, outerEdgeX, 14.0, 0.18, 5.1, BALCONY_Y + 1.6, -0.5),
        localBoxToWorldAABB(cx, cz, 0, scx, 18.8, 1.5, 0.3, BALCONY_Y - 1.2, -0.5)
      );
      pushStaticBoxCaster(interiorCasters, cx, cz, 0, scx, 3.1, 15.8, 3.2, 5.6, 6.8);
    }

    // 6b. Balcony-to-Monorail Platform Staircases & Landings (West & East Balconies y = 6.2 -> y = 11.6)
    const monoStairSignMat = mats.createYellowLineSignMaterial('MONORAIL PLATFORM ↑');
    for (const sgn of [-1, 1] as const) {
      // West (sgn = -1): z in [7.2, 15.8], climbs -Z -> y=11.6 landing z in [4.6, 7.2]
      // East (sgn = +1): z in [-15.8, -7.2], climbs +Z -> y=11.6 landing z in [-7.2, -4.6]
      const xMin = sgn < 0 ? -24.2 : 21.0;
      const xMax = sgn < 0 ? -21.0 : 24.2;
      const stairMidX = (xMin + xMax) * 0.5;
      const innerStrX = sgn < 0 ? -20.92 : 20.92;
      const outerRailX = sgn < 0 ? -24.34 : 24.34;
      const outerGuardX = sgn < 0 ? -24.42 : 24.42;
      const zLow = sgn < 0 ? 15.8 : -15.8;
      const zHigh = sgn < 0 ? 7.2 : -7.2;
      const zMin = Math.min(zLow, zHigh);
      const zMax = Math.max(zLow, zHigh);

      stairs.push({
        minX: xMin,
        maxX: xMax,
        minZ: zMin,
        maxZ: zMax,
        axis: 'z',
        dir: sgn < 0 ? -1 : 1,
        yLow: BALCONY_Y,
        yHigh: MONO_FLOOR_Y,
      });

      const mSteps = 18;
      const mStepD = 8.6 / mSteps;
      for (let i = 0; i < mSteps; i++) {
        const t = (i + 0.5) / mSteps;
        const sz = THREE.MathUtils.lerp(zLow, zHigh, t);
        const sy = THREE.MathUtils.lerp(BALCONY_Y, MONO_FLOOR_Y, t);
        const step = new THREE.Mesh(new THREE.BoxGeometry(3.16, 0.36, mStepD + 0.04), mats.limestone);
        step.position.set(stairMidX, sy - 0.18, sz);
        step.receiveShadow = true;
        const tread = new THREE.Mesh(new THREE.BoxGeometry(3.1, 0.04, 0.08), mats.agedBrass);
        tread.position.set(stairMidX, sy + 0.015, sz - Math.sign(zHigh - zLow) * mStepD * 0.35);
        hotelInteriorGroup.add(step, tread);
      }

      // Open sloped steel stringers, wrought-iron balusters & brass handrails on both inner and outer stair sides
      addSlopedStairRailing(innerStrX, BALCONY_Y, zLow, innerStrX, MONO_FLOOR_Y, zHigh, {
        stringerMat: mats.rustedIron,
      });
      addSlopedStairRailing(outerRailX, BALCONY_Y, zLow, outerRailX, MONO_FLOOR_Y, zHigh, {
        stringerMat: mats.rustedIron,
      });
      colliders.push(
        localBoxToWorldAABB(cx, cz, 0, innerStrX, (zMin + zMax) * 0.5, 0.18, 4.4, MONO_FLOOR_Y + 1.4, BALCONY_Y - 0.2),
        localBoxToWorldAABB(cx, cz, 0, outerGuardX, sgn < 0 ? 10.2 : -10.2, 0.18, 5.7, MONO_FLOOR_Y + 2.0, BALCONY_Y - 0.2)
      );

      // Illuminated brass sign gantry at stair foot on balcony
      for (const px of [xMin + 0.12, xMax - 0.12]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.24, 3.4, 0.24), mats.agedBrass);
        post.position.set(px, BALCONY_Y + 1.7, zLow);
        hotelInteriorGroup.add(post);
      }
      const gantryMats: THREE.Material[] = [
        mats.agedBrass,
        mats.agedBrass,
        mats.agedBrass,
        mats.agedBrass,
        monoStairSignMat,
        monoStairSignMat,
      ];
      const gantry = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.8, 0.24), gantryMats);
      gantry.position.set(stairMidX, BALCONY_Y + 3.4, zLow);
      hotelInteriorGroup.add(gantry);

      // Open balcony-level guard railing + slim riveted cast-iron support columns under y = 11.6 landing (replaces solid 4.8m wall)
      addOpenRailing(xMin - 0.1, zHigh, xMax + 0.1, zHigh, BALCONY_Y);
      const colH = MONO_FLOOR_Y - 0.36 - BALCONY_Y;
      for (const [colX, colZ] of [
        [sgn < 0 ? -21.05 : 21.05, zHigh],
        [sgn < 0 ? -24.25 : 24.25, zHigh],
        [sgn < 0 ? -18.62 : 18.62, sgn < 0 ? 4.75 : -4.75],
      ] as Array<[number, number]>) {
        const sCol = new THREE.Mesh(new THREE.BoxGeometry(0.22, colH, 0.22), mats.monorailSteel);
        sCol.position.set(colX, BALCONY_Y + colH * 0.5, colZ);
        const sBase = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.18, 0.32), mats.agedBrass);
        sBase.position.set(colX, BALCONY_Y + 0.09, colZ);
        const sCap = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.16, 0.32), mats.agedBrass);
        sCap.position.set(colX, MONO_FLOOR_Y - 0.44, colZ);
        hotelInteriorGroup.add(sCol, sBase, sCap);
      }
      colliders.push(
        localBoxToWorldAABB(cx, cz, 0, sgn < 0 ? -22.65 : 22.65, zHigh, 1.75, 0.22, MONO_FLOOR_Y - 1.2, BALCONY_Y - 0.2),
        localBoxToWorldAABB(cx, cz, 0, sgn < 0 ? -18.62 : 18.62, sgn < 0 ? 4.75 : -4.75, 0.20, 0.20, MONO_FLOOR_Y - 0.36, BALCONY_Y - 0.15)
      );

      // Upper Landing Deck at y = 11.6 + seamless triangular prism apron connecting flush to rotated Open Monorail Platform (v = ±7.50)
      const landZMin = sgn < 0 ? 4.6 : -7.2;
      const landZMax = sgn < 0 ? 7.2 : -4.6;
      const landXMin = sgn < 0 ? -24.4 : 17.68;
      const landXMax = sgn < 0 ? -17.68 : 24.4;
      const lw = landXMax - landXMin;
      const ld = landZMax - landZMin;
      const landRect = new THREE.Mesh(
        applyBoxWorldUVs(new THREE.BoxGeometry(lw, 0.36, ld), lw, 0.36, ld, 12),
        mats.limestone
      );
      landRect.position.set((landXMin + landXMax) * 0.5, MONO_FLOOR_Y - 0.18, (landZMin + landZMax) * 0.5);
      landRect.receiveShadow = true;
      hotelInteriorGroup.add(landRect);

      const wedgePts: Array<[number, number]> =
        sgn < 0
          ? [
              [-17.68, 7.07],
              [-15.2, 4.6],
              [-17.68, 4.6],
            ]
          : [
              [17.68, -7.07],
              [15.2, -4.6],
              [17.68, -4.6],
            ];
      const wedgeMesh = new THREE.Mesh(
        buildVerticalPrismGeometry(wedgePts, MONO_FLOOR_Y - 0.36, MONO_FLOOR_Y, 12),
        mats.limestone
      );
      wedgeMesh.receiveShadow = true;
      hotelInteriorGroup.add(wedgeMesh);

      floors.push({
        minX: sgn < 0 ? -24.4 : 15.2,
        maxX: sgn < 0 ? -15.2 : 24.4,
        minZ: landZMin,
        maxZ: landZMax,
        y: MONO_FLOOR_Y,
      });

      // Top landing open guard balustrades sealing all exposed perimeter edges except stair & platform throat
      const railConfigs: Array<[number, number, number, number]> =
        sgn < 0
          ? [
              [-24.4, -15.2, 4.64, 4.64],
              [-21.0, -17.68, 7.12, 7.12],
            ]
          : [
              [15.2, 24.4, -4.64, -4.64],
              [17.68, 21.0, -7.12, -7.12],
            ];
      for (const [rx0, rx1, rz0, rz1] of railConfigs) {
        const span = Math.abs(rx1 - rx0);
        const mx = (rx0 + rx1) * 0.5;
        const mz = (rz0 + rz1) * 0.5;
        addOpenRailing(rx0, rz0, rx1, rz1, MONO_FLOOR_Y);
        colliders.push(
          localBoxToWorldAABB(cx, cz, 0, mx, mz, span * 0.5 + 0.08, 0.18, MONO_FLOOR_Y + 1.6, MONO_FLOOR_Y - 0.15)
        );
      }
    }

    // 7. Three Grand Gallery Interior Subway Concourse Stairwell Archways & Brass Balustrades (NW, NE, SW)
    const concourseSignMat = mats.createUnionSignMaterial(
      'SUBWAY CONCOURSE',
      'GREEN E-W & RED 45° LINES'
    );
    const concourseRedSignMat = mats.createRedLineSignMaterial('RED LINE (45°) & GREEN LINE');
    const concourseRedGlobeGeo = new THREE.SphereGeometry(0.18, 10, 8);
    const galleryStairWells = [
      { ...UNION_NW_STAIR, topX: UNION_NW_STAIR.maxX, endX: UNION_NW_STAIR.minX, dirToNave: 1 },
      { ...UNION_NE_STAIR, topX: UNION_NE_STAIR.minX, endX: UNION_NE_STAIR.maxX, dirToNave: -1 },
      { ...UNION_SW_STAIR, topX: UNION_SW_STAIR.maxX, endX: UNION_SW_STAIR.minX, dirToNave: 1 },
    ];
    for (const sw of galleryStairWells) {
      const pitW = sw.maxX - sw.minX;
      const pitMidX = (sw.minX + sw.maxX) * 0.5;
      const pitMidZ = (sw.minZ + sw.maxZ) * 0.5;
      const pitD = sw.maxZ - sw.minZ;
      for (const rz of [sw.minZ - 0.12, sw.maxZ + 0.12]) {
        addOpenRailing(sw.minX - 0.12, rz, sw.maxX + 0.12, rz, GALLERY_Y);
        colliders.push(
          localBoxToWorldAABB(cx, cz, 0, pitMidX, rz, pitW * 0.5 + 0.2, 0.22, 2.2, -0.5)
        );
        pushStaticBoxCaster(
          interiorCasters,
          cx,
          cz,
          0,
          pitMidX,
          GALLERY_Y + 0.65,
          rz,
          pitW + 0.2,
          1.3,
          0.24
        );
      }
      const endEdgeX = sw.endX + (sw.endX < sw.topX ? -0.12 : 0.12);
      addOpenRailing(endEdgeX, sw.minZ - 0.12, endEdgeX, sw.maxZ + 0.12, GALLERY_Y);
      colliders.push(
        localBoxToWorldAABB(cx, cz, 0, endEdgeX, pitMidZ, 0.22, pitD * 0.5 + 0.24, 2.2, -0.5)
      );

      // Gilded Subway Entrance Archway at stair throat (topX), facing inward toward Center Clock Nave
      const archX = sw.topX + sw.dirToNave * 0.1;
      for (const pz of [sw.minZ - 0.18, sw.maxZ + 0.18]) {
        const pylon = new THREE.Mesh(new THREE.BoxGeometry(0.54, 4.4, 0.46), mats.agedBrass);
        pylon.position.set(archX, GALLERY_Y + 2.2, pz);
        const rGlobe = new THREE.Mesh(concourseRedGlobeGeo, redSigMat);
        rGlobe.position.set(archX, GALLERY_Y + 4.95, pz);
        hotelInteriorGroup.add(pylon, rGlobe);
        pushStaticBoxCaster(interiorCasters, cx, cz, 0, archX, GALLERY_Y + 2.2, pz, 0.54, 4.4, 0.46);
      }
      const archHeader = new THREE.Mesh(
        new THREE.BoxGeometry(0.58, 0.55, pitD + 0.8),
        mats.agedBrass
      );
      archHeader.position.set(archX, GALLERY_Y + 4.45, pitMidZ);
      const archSign = new THREE.Mesh(
        new THREE.BoxGeometry(0.28, 1.05, pitD + 0.4),
        concourseSignMat
      );
      archSign.position.set(archX, GALLERY_Y + 3.68, pitMidZ);
      const archRedSign = new THREE.Mesh(
        new THREE.BoxGeometry(0.24, 0.54, pitD + 0.2),
        concourseRedSignMat
      );
      archRedSign.position.set(archX, GALLERY_Y + 5.02, pitMidZ);
      const archGlobe = new THREE.Mesh(chandBulbGeo, mats.windowWarmLit);
      archGlobe.scale.setScalar(1.5);
      archGlobe.position.set(archX - sw.dirToNave * 0.35, GALLERY_Y + 4.02, pitMidZ);
      hotelInteriorGroup.add(archHeader, archSign, archRedSign, archGlobe);
      pushLightAnchor(
        lightAnchors,
        cx,
        cz,
        0,
        archX + sw.dirToNave * 0.7,
        3.6,
        pitMidZ,
        0xffd28a,
        2.0,
        18,
        1.45,
        0.6,
        false,
        key
      );
    }

    // 8. Colossal Interior Nave Columns, Barrel-Vault Coffered Ceiling & Hanging Brass Chandeliers
    const NAVE_CEIL_Y = 18.6;
    const addNaveCol = (kx: number, kz: number) => {
      const base = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.85, 1.05), mats.agedBrass);
      base.position.set(kx, GALLERY_Y + 0.425, kz);
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.52, NAVE_CEIL_Y - 1.5, 16), mats.limestone);
      shaft.position.set(kx, GALLERY_Y + 0.85 + (NAVE_CEIL_Y - 1.5) * 0.5, kz);
      const cap = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.65, 1.18), mats.agedBrass);
      cap.position.set(kx, NAVE_CEIL_Y - 0.325, kz);
      hotelInteriorGroup.add(base, shaft, cap);
      colliders.push(localBoxToWorldAABB(cx, cz, 0, kx, kz, 0.58, 0.58, NAVE_CEIL_Y, GALLERY_Y - 0.15));
      pushStaticBoxCaster(interiorCasters, cx, cz, 0, kx, NAVE_CEIL_Y * 0.5, kz, 0.96, NAVE_CEIL_Y, 0.96);
    };
    // Shift corner columns clear of the NW/SE open monorail platforms & portals (u = ∓19.59, v = ±5.16) and the z = ±[19.2..23.4] vault stairwells
    for (const [kx, kz] of [
      [-10.2, -17.5],
      [-10.2, -9.5],
      [-10.2, 17.5],
      [10.2, -17.5],
      [10.2, 9.5],
      [10.2, 17.5],
    ]) {
      addNaveCol(kx, kz);
    }

    // 4 Riveted Steel & Limestone Monorail Gallery Support Piers flanking the open platforms
    const monoRotPlinthGroup = new THREE.Group();
    monoRotPlinthGroup.rotation.y = MONO_ROT_Y;
    hotelInteriorGroup.add(monoRotPlinthGroup);
    for (const pu of [-13.5, 13.5]) {
      for (const sgn of [-1, 1]) {
        const pv = sgn * 8.1;
        const pBase = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.85, 1.05), mats.agedBrass);
        pBase.position.set(pu, GALLERY_Y + 0.425, pv);
        const pShaft = new THREE.Mesh(
          applyBoxWorldUVs(new THREE.BoxGeometry(0.84, NAVE_CEIL_Y - 1.2, 0.84), 0.84, NAVE_CEIL_Y - 1.2, 0.84, 8),
          mats.monorailSteel
        );
        pShaft.position.set(pu, GALLERY_Y + 0.85 + (NAVE_CEIL_Y - 1.5) * 0.5, pv);
        const pCap = new THREE.Mesh(new THREE.BoxGeometry(1.16, 0.55, 1.16), mats.agedBrass);
        pCap.position.set(pu, NAVE_CEIL_Y - 0.275, pv);
        monoRotPlinthGroup.add(pBase, pShaft, pCap);
        colliders.push(
          localRotatedBoxToWorldOBB(cx, cz, MONO_ROT_Y, pu, pv, 0.56, 0.56, NAVE_CEIL_Y, -0.5)
        );
        const [wxCol, wzCol] = [(pu + pv) * Math.SQRT1_2, (-pu + pv) * Math.SQRT1_2];
        pushStaticBoxCaster(interiorCasters, cx, cz, 0, wxCol, NAVE_CEIL_Y * 0.5, wzCol, 0.92, NAVE_CEIL_Y, 0.92, 0, MONO_ROT_Y, 0);
      }
    }

    // Side wing coffered ceiling decks (x in ±[10.2..24.5], y = 18.6)
    const sideCeilGeo = applyBoxWorldUVs(new THREE.BoxGeometry(14.5, 0.6, 49.0), 14.5, 0.6, 49.0, 12);
    for (const xSign of [-1, 1]) {
      const sc = new THREE.Mesh(sideCeilGeo, mats.hotelPlasterGilt);
      sc.position.set(xSign * 17.25, NAVE_CEIL_Y + 0.3, 0);
      hotelInteriorGroup.add(sc);
      // Longitudinal brass entablature beam crowning the nave colonnade at x = ±10.2
      const entab = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.72, 49.0), mats.agedBrass);
      entab.position.set(xSign * 10.2, NAVE_CEIL_Y + 0.25, 0);
      hotelInteriorGroup.add(entab);
    }

    // Grand Barrel-Curved Green Weathered Copper Gallery Vault (x in [-10.4, +10.4], y = 18.6 .. 25.1, z in [-24.5, +24.5])
    const buildBarrelArcShell = (
      rx: number,
      ry: number,
      lenZ: number,
      yBase: number,
      segs: number,
      inward: boolean,
      thetaStart = -Math.PI / 2,
      thetaEnd = Math.PI / 2
    ): THREE.BufferGeometry => {
      const pos: number[] = [];
      const uv: number[] = [];
      const z0 = -lenZ * 0.5;
      const z1 = lenZ * 0.5;
      const pushTri = (
        ax: number, ay: number, az: number, au: number, av: number,
        bx: number, by: number, bz: number, bu: number, bv: number,
        cx: number, cy: number, cz: number, cu: number, cv: number
      ) => {
        pos.push(ax, ay, az, bx, by, bz, cx, cy, cz);
        uv.push(au, av, bu, bv, cu, cv);
      };
      const arcPerRad = (rx + ry) * 0.5;
      for (let i = 0; i < segs; i++) {
        const a0 = THREE.MathUtils.lerp(thetaStart, thetaEnd, i / segs);
        const a1 = THREE.MathUtils.lerp(thetaStart, thetaEnd, (i + 1) / segs);
        const x0 = Math.sin(a0) * rx;
        const y0 = yBase + Math.cos(a0) * ry;
        const x1 = Math.sin(a1) * rx;
        const y1 = yBase + Math.cos(a1) * ry;
        const v0 = (a0 * arcPerRad) / 10;
        const v1 = (a1 * arcPerRad) / 10;
        const u0 = z0 / 10;
        const u1 = z1 / 10;
        if (inward) {
          pushTri(x0, y0, z0, u0, v0, x1, y1, z0, u0, v1, x1, y1, z1, u1, v1);
          pushTri(x0, y0, z0, u0, v0, x1, y1, z1, u1, v1, x0, y0, z1, u1, v0);
        } else {
          pushTri(x0, y0, z0, u0, v0, x1, y1, z1, u1, v1, x1, y1, z0, u0, v1);
          pushTri(x0, y0, z0, u0, v0, x0, y0, z1, u1, v0, x1, y1, z1, u1, v1);
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      geo.computeVertexNormals();
      return geo;
    };

    const innerCopperVault = new THREE.Mesh(
      buildBarrelArcShell(10.4, 6.45, 49.0, NAVE_CEIL_Y, 24, true),
      mats.verdigrisCopper
    );
    hotelInteriorGroup.add(innerCopperVault);

    // Curved Crown Skylight Strip & Longitudinal Brass Purlins hugging the copper vault apex
    const innerSkylight = new THREE.Mesh(
      buildBarrelArcShell(10.22, 6.28, 42.0, NAVE_CEIL_Y, 8, true, -0.34, 0.34),
      mats.windowWarmLit
    );
    hotelInteriorGroup.add(innerSkylight);
    for (const pAng of [-0.95, -0.35, 0.35, 0.95]) {
      const purlin = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.28, 48.6), mats.agedBrass);
      purlin.position.set(Math.sin(pAng) * 10.22, NAVE_CEIL_Y + Math.cos(pAng) * 6.28, 0);
      purlin.rotation.z = -pAng;
      hotelInteriorGroup.add(purlin);
    }

    // 7 Curved Transverse Brass Arch Ribs spanning the copper barrel vault
    const archRibGeo = new THREE.TorusGeometry(10.2, 0.26, 8, 24, Math.PI);
    for (const rz of [-18, -12, -6, 0, 6, 12, 18]) {
      const rib = new THREE.Mesh(archRibGeo, mats.agedBrass);
      rib.scale.set(1, 6.26 / 10.2, 1);
      rib.position.set(0, NAVE_CEIL_Y, rz);
      hotelInteriorGroup.add(rib);
    }

    // Arched North & South Interior Lunette End Walls closing the barrel vault at z = ±24.42
    const lunetteGeo = new THREE.CircleGeometry(10.45, 24, 0, Math.PI);
    for (const zSign of [-1, 1]) {
      const lunette = new THREE.Mesh(lunetteGeo, mats.limestone);
      lunette.scale.set(1, 6.5 / 10.45, 1);
      lunette.position.set(0, NAVE_CEIL_Y, zSign * 24.42);
      if (zSign > 0) lunette.rotation.y = Math.PI;
      hotelInteriorGroup.add(lunette);
    }

    // 4 Side Wing Chandeliers + 2 High Rotunda Barrel-Vault Chandeliers (all clear of monorail corridor)
    const chandSpots: Array<[number, number]> = [
      [-9.5, -14.0],
      [-14.2, -5.0],
      [14.2, 5.0],
      [9.5, 14.0],
    ];
    for (let i = 0; i < chandSpots.length; i++) {
      const [chX, chZ] = chandSpots[i];
      const stem = new THREE.Mesh(chandStemGeo, mats.agedBrass);
      stem.position.set(chX, 18.6, chZ);
      const rLarge = new THREE.Mesh(chandRingLargeGeo, mats.agedBrass);
      rLarge.position.set(chX, 15.0, chZ);
      const rSmall = new THREE.Mesh(chandRingSmallGeo, mats.agedBrass);
      rSmall.position.set(chX, 14.3, chZ);
      hotelInteriorGroup.add(stem, rLarge, rSmall);

      for (let b = 0; b < 8; b++) {
        const a = (b / 8) * Math.PI * 2;
        const bulb = new THREE.Mesh(chandBulbGeo, mats.windowWarmLit);
        bulb.position.set(chX + Math.cos(a) * 2.6, 14.78, chZ + Math.sin(a) * 2.6);
        hotelInteriorGroup.add(bulb);
      }
      pushLightAnchor(lightAnchors, cx, cz, 0, chX, 14.4, chZ, 0xffd592, 26, 26, 1.38, rng() * Math.PI * 2, false, key);
    }
    const highRotundaStemGeo = new THREE.CylinderGeometry(0.06, 0.08, 4.4, 8);
    for (const chZ of [-14.5, 14.5]) {
      const stem = new THREE.Mesh(highRotundaStemGeo, mats.agedBrass);
      stem.position.set(0, 22.8, chZ);
      const rLarge = new THREE.Mesh(chandRingLargeGeo, mats.agedBrass);
      rLarge.position.set(0, 20.6, chZ);
      const rSmall = new THREE.Mesh(chandRingSmallGeo, mats.agedBrass);
      rSmall.position.set(0, 19.9, chZ);
      hotelInteriorGroup.add(stem, rLarge, rSmall);
      for (let b = 0; b < 8; b++) {
        const a = (b / 8) * Math.PI * 2;
        const bulb = new THREE.Mesh(chandBulbGeo, mats.windowWarmLit);
        bulb.position.set(Math.cos(a) * 2.6, 20.38, chZ + Math.sin(a) * 2.6);
        hotelInteriorGroup.add(bulb);
      }
      pushLightAnchor(lightAnchors, cx, cz, 0, 0, 19.8, chZ, 0xffd592, 28, 28, 1.35, rng() * Math.PI * 2, false, key);
    }

    // 8b. Union Station Upper Gallery Open Yellow Line Monorail Platform (y = 11.6) & Continuous Steel Guideway
    const guidewayCasterStart = surfaceCasters.length;
    addSharedMonorailGuideway(
      surfaceGroup,
      surfaceCasters,
      cx,
      cz,
      -MONO_HALF_SPAN_U + 0.01,
      MONO_HALF_SPAN_U - 0.01
    );
    for (let ci = guidewayCasterStart; ci < surfaceCasters.length; ci++) {
      interiorCasters.push(surfaceCasters[ci]);
    }

    const monoPlatGroup = new THREE.Group();
    monoPlatGroup.rotation.y = MONO_ROT_Y;
    hotelInteriorGroup.add(monoPlatGroup);

    const platFloors: RotatedFloorSlab[] = [];
    const platLen = MONO_PLAT_HALF_U * 2; // 35.0m
    const platW = MONO_PLAT_OUTER_V - MONO_PLAT_INNER_V; // 3.48m
    const platMidV = (MONO_PLAT_INNER_V + MONO_PLAT_OUTER_V) * 0.5;
    const yellowExpressSignMat = mats.createYellowLineSignMaterial('YELLOW LINE · NE EXPRESS');
    const yellowArriveSignMat = mats.createYellowLineSignMaterial('UNION STA · ARRIVALS');

    for (const sgn of [-1, 1] as const) {
      const vMin = sgn < 0 ? -MONO_PLAT_OUTER_V : MONO_PLAT_INNER_V;
      const vMax = sgn < 0 ? -MONO_PLAT_INNER_V : MONO_PLAT_OUTER_V;
      const cv = sgn * platMidV;
      const deckW = platW - 0.52;

      const deckSlab = new THREE.Mesh(
        applyBoxWorldUVs(new THREE.BoxGeometry(platLen, 0.36, deckW), platLen, 0.36, deckW, 12),
        mats.limestone
      );
      deckSlab.position.set(0, MONO_FLOOR_Y - 0.18, sgn * (MONO_PLAT_INNER_V + 0.5 + deckW * 0.5));
      deckSlab.receiveShadow = true;

      const curbSlab = new THREE.Mesh(
        applyBoxWorldUVs(new THREE.BoxGeometry(platLen, 0.36, 0.50), platLen, 0.36, 0.50, 4),
        mats.subwaySafetyYellow
      );
      curbSlab.position.set(0, MONO_FLOOR_Y - 0.18, sgn * (MONO_PLAT_INNER_V + 0.25));
      curbSlab.receiveShadow = true;

      const outerGirder = new THREE.Mesh(
        applyBoxWorldUVs(new THREE.BoxGeometry(platLen, 0.42, 0.26), platLen, 0.42, 0.26, 8),
        mats.monorailSteel
      );
      outerGirder.position.set(0, MONO_FLOOR_Y - 0.22, sgn * (MONO_PLAT_OUTER_V + 0.08));
      monoPlatGroup.add(deckSlab, curbSlab, outerGirder);

      platFloors.push({ minU: -MONO_PLAT_HALF_U, maxU: MONO_PLAT_HALF_U, minV: vMin, maxV: vMax, y: MONO_FLOOR_Y });
      const [wxDeck, wzDeck] = [cv * Math.SQRT1_2, cv * Math.SQRT1_2];
      pushStaticBoxCaster(interiorCasters, cx, cz, 0, wxDeck, MONO_FLOOR_Y - 0.18, wzDeck, platLen, 0.36, platW, 0, MONO_ROT_Y, 0);

      // Open wrought-iron & aged-brass gallery balustrades overlooking the central clock rotunda
      const addGalleryPlatRail = (u0: number, u1: number, rv0: number, rv1: number) => {
        const alongU = Math.abs(u1 - u0) >= Math.abs(rv1 - rv0);
        const len = Math.hypot(u1 - u0, rv1 - rv0);
        const mu = (u0 + u1) * 0.5;
        const mv = (rv0 + rv1) * 0.5;
        addOpenRailing(u0, rv0, u1, rv1, MONO_FLOOR_Y, { parent: monoRailingGroup });
        colliders.push(
          localRotatedBoxToWorldOBB(
            cx,
            cz,
            MONO_ROT_Y,
            mu,
            mv,
            Math.max(0.18, alongU ? len * 0.5 + 0.08 : 0.18),
            Math.max(0.18, alongU ? 0.18 : len * 0.5 + 0.08),
            MONO_FLOOR_Y + 1.6,
            MONO_FLOOR_Y - 0.15
          )
        );
      };

      addGalleryPlatRail(-MONO_PLAT_HALF_U, -MONO_PLAT_HALF_U, vMin, vMax);
      addGalleryPlatRail(MONO_PLAT_HALF_U, MONO_PLAT_HALF_U, vMin, vMax);
      if (sgn < 0) {
        // Leave u in [-17.5, -14.0] wide open onto West Top Landing
        addGalleryPlatRail(-14.0, MONO_PLAT_HALF_U, -MONO_PLAT_OUTER_V, -MONO_PLAT_OUTER_V);
      } else {
        // Leave u in [+14.0, +17.5] wide open onto East Top Landing
        addGalleryPlatRail(-MONO_PLAT_HALF_U, 14.0, MONO_PLAT_OUTER_V, MONO_PLAT_OUTER_V);
      }

      // Platform benches tucked along the outer railing (clear of landing openings!)
      for (const bu of [-6.5, 6.5]) {
        const seat = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.12, 0.72), mats.mahoganyWood);
        seat.position.set(bu, MONO_FLOOR_Y + 0.48, sgn * (MONO_PLAT_OUTER_V - 0.65));
        const bBack = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.52, 0.12), mats.mahoganyWood);
        bBack.position.set(bu, MONO_FLOOR_Y + 0.74, sgn * (MONO_PLAT_OUTER_V - 0.96));
        monoPlatGroup.add(seat, bBack);
        colliders.push(
          localRotatedBoxToWorldOBB(cx, cz, MONO_ROT_Y, bu, sgn * (MONO_PLAT_OUTER_V - 0.75), 1.65, 0.42, MONO_FLOOR_Y + 1.2, MONO_FLOOR_Y - 0.15)
        );
      }

      // Warm hanging platform lanterns & overhead Yellow Line signs
      for (const lu of [-8, 0, 8]) {
        const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1.35, 6), mats.agedBrass);
        stem.position.set(lu, MONO_FLOOR_Y + 4.95, cv);
        const globe = new THREE.Mesh(chandBulbGeo, mats.windowWarmLit);
        globe.scale.setScalar(1.3);
        globe.position.set(lu, MONO_FLOOR_Y + 4.25, cv);
        monoPlatGroup.add(stem, globe);
        const [wxL, wzL] = [(lu + cv) * Math.SQRT1_2, (-lu + cv) * Math.SQRT1_2];
        pushLightAnchor(lightAnchors, cx, cz, 0, wxL, MONO_FLOOR_Y + 3.9, wzL, 0xffd584, 6.12, 20, 1.45, rng() * Math.PI * 2, false, key).isMonorailLight = true;
      }
      const pSignFaceMat = sgn < 0 ? yellowExpressSignMat : yellowArriveSignMat;
      const pSignMats: THREE.Material[] = [
        mats.agedBrass,
        mats.agedBrass,
        mats.agedBrass,
        mats.agedBrass,
        pSignFaceMat,
        pSignFaceMat,
      ];
      const pSign = new THREE.Mesh(new THREE.BoxGeometry(4.4, 1.1, 0.16), pSignMats);
      pSign.position.set(0, MONO_FLOOR_Y + 3.6, sgn * (MONO_PLAT_OUTER_V - 0.35));
      monoPlatGroup.add(pSign);
    }

    // 5 Ornate 1903 Riveted Steel Arch Frames suspending the platforms from the overhead truss guideway
    for (const pu of [-16, -8, 0, 8, 16]) {
      const topTie = new THREE.Mesh(
        applyBoxWorldUVs(new THREE.BoxGeometry(0.36, 0.34, MONO_PLAT_OUTER_V * 2 + 0.8), 0.36, 0.34, MONO_PLAT_OUTER_V * 2 + 0.8, 8),
        mats.monorailSteel
      );
      topTie.position.set(pu, MONO_TRUSS_TOP_Y - 0.12, 0);
      monoPlatGroup.add(topTie);
      pushStaticBoxCaster(
        interiorCasters,
        cx,
        cz,
        0,
        pu * Math.SQRT1_2,
        MONO_TRUSS_TOP_Y - 0.12,
        -pu * Math.SQRT1_2,
        0.36,
        0.34,
        MONO_PLAT_OUTER_V * 2 + 0.8,
        0,
        MONO_ROT_Y,
        0
      );

      for (const sgn of [-1, 1] as const) {
        const deckBeam = new THREE.Mesh(
          applyBoxWorldUVs(new THREE.BoxGeometry(0.30, 0.38, platW + 0.5), 0.30, 0.38, platW + 0.5, 8),
          mats.monorailSteel
        );
        deckBeam.position.set(pu, MONO_FLOOR_Y - 0.40, sgn * platMidV);
        const outerPost = new THREE.Mesh(
          applyBoxWorldUVs(new THREE.BoxGeometry(0.32, 6.2, 0.32), 0.32, 6.2, 0.32, 8),
          mats.monorailSteel
        );
        outerPost.position.set(pu, MONO_FLOOR_Y + 2.65, sgn * (MONO_PLAT_OUTER_V + 0.08));
        monoPlatGroup.add(deckBeam, outerPost);
        const vBeam = sgn * platMidV;
        pushStaticBoxCaster(
          interiorCasters,
          cx,
          cz,
          0,
          (pu + vBeam) * Math.SQRT1_2,
          MONO_FLOOR_Y - 0.40,
          (-pu + vBeam) * Math.SQRT1_2,
          0.30,
          0.38,
          platW + 0.5,
          0,
          MONO_ROT_Y,
          0
        );
        const vPost = sgn * (MONO_PLAT_OUTER_V + 0.08);
        pushStaticBoxCaster(
          interiorCasters,
          cx,
          cz,
          0,
          (pu + vPost) * Math.SQRT1_2,
          MONO_FLOOR_Y + 2.65,
          (-pu + vPost) * Math.SQRT1_2,
          0.32,
          6.2,
          0.32,
          0,
          MONO_ROT_Y,
          0
        );
      }
    }

    const monorailStation: MonorailStationZone = {
      worldX: cx,
      worldZ: cz,
      stationName: 'Union Station',
      stationIdx: 0,
      rotY: MONO_ROT_Y,
      platMinU: -MONO_PLAT_HALF_U,
      platMaxU: MONO_PLAT_HALF_U,
      nwPlatMinV: -MONO_PLAT_OUTER_V,
      nwPlatMaxV: -MONO_PLAT_INNER_V,
      sePlatMinV: MONO_PLAT_INNER_V,
      sePlatMaxV: MONO_PLAT_OUTER_V,
      floorY: MONO_FLOOR_Y,
      floors: platFloors,
      stairs: [],
    };

    // 9. Departure Boards, Brass Ticket Windows, Waiting Benches & Archival Artifact
    for (const zSign of [-1, 1]) {
      const boardFrame = new THREE.Mesh(new THREE.BoxGeometry(6.8, 3.5, 0.22), mats.agedBrass);
      boardFrame.position.set(0, 11.4, zSign * 24.36);
      const boardFace = new THREE.Mesh(new THREE.PlaneGeometry(6.4, 3.2), mats.unionDepartureBoard);
      boardFace.position.set(0, 11.4, zSign * 24.22);
      if (zSign > 0) boardFace.rotation.y = Math.PI;
      hotelInteriorGroup.add(boardFrame, boardFace);
    }

    // Ticket Windows recessed along West wall (z in [-16..-9]) and East wall (z in [+9..+16])
    const ticketSignMat = mats.createUnionSignMaterial('TICKET WINDOWS', 'TRANS-CONTINENTAL & IRT');
    for (const [tx, tz, facingSign] of [
      [-24.2, -12.5, 1],
      [24.2, 12.5, -1],
    ] as Array<[number, number, number]>) {
      const counter = new THREE.Mesh(new THREE.BoxGeometry(0.95, 1.15, 7.2), mats.mahoganyWood);
      counter.position.set(tx, GALLERY_Y + 0.575, tz);
      const hood = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.45, 7.2), mats.agedBrass);
      hood.position.set(tx, GALLERY_Y + 3.25, tz);
      const sign = new THREE.Mesh(new THREE.PlaneGeometry(4.2, 0.72), ticketSignMat);
      sign.position.set(tx + facingSign * 0.42, GALLERY_Y + 3.25, tz);
      sign.rotation.y = facingSign > 0 ? Math.PI / 2 : -Math.PI / 2;
      hotelInteriorGroup.add(counter, hood, sign);
      for (const gz of [-2.4, -0.8, 0.8, 2.4]) {
        const mull = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.9, 0.14), mats.agedBrass);
        mull.position.set(tx + facingSign * 0.25, GALLERY_Y + 2.1, tz + gz);
        hotelInteriorGroup.add(mull);
      }
      colliders.push(localBoxToWorldAABB(cx, cz, 0, tx, tz, 0.55, 3.65, 3.5, -0.5));
      pushStaticBoxCaster(interiorCasters, cx, cz, 0, tx, GALLERY_Y + 1.1, tz, 0.95, 2.2, 7.2);
    }

    // Illuminated Beaux-Arts System Transit Wall Map on the unobstructed South Wall SE Bay (x = +7.10, z = +24.50)
    attachUnionTransitWallMap(
      ctx,
      hotelInteriorGroup,
      colliders,
      interiorCasters,
      lightAnchors,
      cx,
      cz,
      GALLERY_Y,
      key
    );

    // Carved Oak & Brass Waiting Benches (clear of portals, clock & subway stairs)
    for (const [bxPos, bzPos] of [
      [-9.5, -14.0],
      [-9.5, 14.0],
      [9.5, 14.0],
    ]) {
      const seat = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.14, 1.3), mats.mahoganyWood);
      seat.position.set(bxPos, GALLERY_Y + 0.52, bzPos);
      const back = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.62, 0.14), mats.mahoganyWood);
      back.position.set(bxPos, GALLERY_Y + 0.85, bzPos);
      const legL = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.5, 1.1), mats.agedBrass);
      legL.position.set(bxPos - 1.55, GALLERY_Y + 0.25, bzPos);
      const legR = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.5, 1.1), mats.agedBrass);
      legR.position.set(bxPos + 1.55, GALLERY_Y + 0.25, bzPos);
      hotelInteriorGroup.add(seat, back, legL, legR);
      colliders.push(localBoxToWorldAABB(cx, cz, 0, bxPos, bzPos, 1.95, 0.68, 1.4, -0.5));
      pushStaticBoxCaster(interiorCasters, cx, cz, 0, bxPos, GALLERY_Y + 0.55, bzPos, 3.8, 0.8, 1.3);
    }

    // Gallery Archival Story Artifact near the Central Clock Pavilion
    const artIdx = hashCoords(seed, bx, bz, 888) % HISTORICAL_ARTIFACTS.length;
    const builtGalleryArt = buildArtifactProp(
      HISTORICAL_ARTIFACTS[artIdx],
      `${key}_union_art`,
      key,
      'Union Station · Grand Clock Gallery',
      new THREE.Vector3(cx + 5.2, GALLERY_Y, cz + 0.0),
      true,
      false,
      lightAnchors,
      key
    );
    builtGalleryArt.group.position.set(5.2, GALLERY_Y, 0.0);
    hotelInteriorGroup.add(builtGalleryArt.group);
    artifacts.push(builtGalleryArt.artifact);
    colliders.push(localBoxToWorldAABB(cx, cz, 0, 5.2, 0.0, 0.45, 0.45, 1.5, -0.5));
    pushStaticPrismCaster(interiorCasters, pedestalOccluder, cx, cz, 0, 5.2, GALLERY_Y + 0.43, 0.0);

    // Bake open Beaux-Arts gallery, balcony, stair, and monorail platform railings cleanly
    const bakedRailParts: BakedStaticPart[] = bakeGroupToParts(railingProtoGroup, regGeo);
    for (let i = 0; i < bakedRailParts.length; i++) {
      const p = bakedRailParts[i];
      const m = new THREE.Mesh(p.geo, p.mat);
      m.renderOrder = p.renderOrder;
      m.receiveShadow = p.receiveShadow;
      hotelInteriorGroup.add(m);
    }
    for (let i = 0; i < railingTmpGeos.length; i++) railingTmpGeos[i].dispose();

    // Build interior occluders, chandelier spotlights, and baked directional shadow meshes
    const interiorOccs = interiorCasters.map(buildStaticOccluderRecord);
    const bakeGalleryCone = (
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
      includeDynamicMonorail = false,
      excludeCasterIdx = -1
    ): ConeLightData => {
      const [wx, wz] = localToWorldXZ(lx, lz, cx, cz, 0);
      const cone: ConeLightData = {
        id: `${key}_${suffix}`,
        origin: new THREE.Vector3(wx, ly, wz),
        direction: localDirToWorld(dlx, dly, dlz, 0),
        cosInner: Math.cos(innerAng),
        cosOuter: Math.cos(outerAng),
        sinOuter: Math.sin(outerAng),
        range,
        color,
        intensity,
        isUnderground: false,
      };
      if (includeDynamicMonorail) {
        cone.includeDynamicMonorail = true;
      }
      cone.staticShadowGeometry = buildStaticPerspectiveShadowVolumeGeometry(
        interiorOccs,
        cone,
        range + 8,
        excludeCasterIdx,
        excludeCasterIdx,
        0.03
      );
      return cone;
    };

    const interiorLights: ConeLightData[] = [
      bakeGalleryCone(
        'union_clock_spot',
        0,
        10.95,
        0,
        0,
        -1,
        0,
        0.52,
        1.24,
        22,
        0xffe2a2,
        1.45,
        false,
        clockTowerCasterIdx
      ),
      bakeGalleryCone('union_n_rotunda_chand', 0, 19.8, -14.5, 0, -1, 0, 0.48, 1.16, 26, 0xffd592, 1.35, true),
      bakeGalleryCone('union_s_rotunda_chand', 0, 19.8, 14.5, 0, -1, 0, 0.48, 1.16, 26, 0xffd592, 1.35, true),
      bakeGalleryCone('union_nw_chand', -9.5, 14.3, -14.0, 0, -1, 0, 0.52, 1.2, 22, 0xffcf88, 0.85, true),
      bakeGalleryCone('union_wn_chand', -14.2, 14.3, -5.0, 0, -1, 0, 0.52, 1.2, 22, 0xffcf88, 0.85, true),
      bakeGalleryCone('union_es_chand', 14.2, 14.3, 5.0, 0, -1, 0, 0.52, 1.2, 22, 0xffcf88, 0.85, true),
      bakeGalleryCone('union_se_chand', 9.5, 14.3, 14.0, 0, -1, 0, 0.52, 1.2, 22, 0xffcf88, 0.85, true),
    ];

    const hotelInterior: HotelInteriorZone = {
      worldX: cx,
      worldZ: cz,
      rotSteps: 0,
      floors,
      stairs,
      isVisible: true,
      doorOpenAmount: 1,
      interiorOccluders: interiorOccs,
      interiorLights,
    };

    const staticShadow = finalizeBlockShadowMesh(surfaceCasters);
    const surfaceOccluders = surfaceCasters.map(buildStaticOccluderRecord);
    const interiorShadow = finalizeBlockShadowMesh(interiorCasters, 48);

    // 10. Grand Vaulted Beaux-Arts Subway Hall directly below Union Station (Elevated Green E-W + Lower 45° Red Line)
    const subwayStation = buildUnionVaultSubway(
      bx,
      bz,
      cx,
      cz,
      undergroundGroup,
      rng,
      key,
      colliders,
      artifacts,
      lightAnchors,
      undergroundOccluders
    );

    const boundingBox = new THREE.Box3(
      new THREE.Vector3(cx - 44, -20, cz - 44),
      new THREE.Vector3(cx + 44, 42, cz + 44)
    );

    return {
      key,
      bx,
      bz,
      kind: 'union',
      name: 'Union Station',
      group: blockGroup,
      surfaceGroup,
      undergroundGroup,
      hotelInteriorGroup,
      boundingBox,
      colliders,
      skyObstacles,
      artifacts,
      subwayStation,
      hotelInterior,
      monorailStation,
      hasMonorail: true,
      unionClockHands,
      hasDiagonalTunnel: true,
      shadowVolumeMesh: staticShadow.mesh,
      shadowVolumeBounds: staticShadow.bounds,
      hotelInteriorShadowMesh: interiorShadow.mesh,
      surfaceOccluders,
      undergroundOccluders,
      rainSpouts,
      rainShelters: [
        // Grand vaulted main concourse (walls at ±26.5m, arched copper barrel roof & skylight monitor to ~31m)
        {
          minX: cx - 26.7,
          maxX: cx + 26.7,
          minY: -1.5,
          maxY: 31.8,
          minZ: cz - 26.7,
          maxZ: cz + 26.7,
        },
        // North & South grand entrance canopy porticos
        {
          minX: cx - 7.0,
          maxX: cx + 7.0,
          minY: -0.5,
          maxY: 9.0,
          minZ: cz - 28.9,
          maxZ: cz - 26.2,
        },
        {
          minX: cx - 7.0,
          maxX: cx + 7.0,
          minY: -0.5,
          maxY: 9.0,
          minZ: cz + 26.2,
          maxZ: cz + 28.9,
        },
        // East & West grand entrance canopy porticos
        {
          minX: cx - 28.9,
          maxX: cx - 26.2,
          minY: -0.5,
          maxY: 9.0,
          minZ: cz - 7.0,
          maxZ: cz + 7.0,
        },
        {
          minX: cx + 26.2,
          maxX: cx + 28.9,
          minY: -0.5,
          maxY: 9.0,
          minZ: cz - 7.0,
          maxZ: cz + 7.0,
        },
      ],
      lightAnchors,
    };
  }

  return {
    buildUnionStationBlock,
  };
}
