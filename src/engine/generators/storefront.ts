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
  StaticCarHeadlightRig,
  StaticOccluderRecord,
  SubwayStationZone,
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
  CityBuilderContext,
  WindowBatch,
  applyBoxWorldUVs,
  bakeGroupToParts,
  getCityZone,
  getLowriseRotSteps,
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
import {
  MAIN_STAIR_BOT_Z,
  MAIN_STAIR_MAX_X,
  MAIN_STAIR_MIN_X,
  MAIN_STAIR_TOP_Z,
  SubwayStationGenerator,
} from './subwayStation';
import { getStorefrontYardBay } from './truckYards';
import { VAN_HEADLIGHT_Y, VAN_HEADLIGHT_Z } from './streamlinerVan';
import {
  HouseholdPropPlacer,
  addAlarmClock,
  addBreadBoard,
  addCandlestick,
  addCeramicVase,
  addCopperKettle,
  addFruitBowl,
  addOpenBook,
  addPlaceSetting,
  addPottedPlant,
  addSculptedPillow,
  addTableLamp,
  addTeaService,
  createHouseholdPropMaterials,
} from './householdProps';
import {
  createStorefrontGoodsMaterials,
  populateUniqueStorefrontInterior,
} from './storefrontGoods';

const STOREFRONT_SHOPS: ReadonlyArray<{ name: string; subtitle: string }> = [
  { name: 'H. Vance & Sons', subtitle: 'Clothiers · Tailors' },
  { name: 'Blackwood Pawn', subtitle: 'Loans · Watches · Jewelry' },
  { name: 'Midnight Press', subtitle: 'Books · Periodicals' },
  { name: 'A. Korman', subtitle: 'Apothecary · Tonics' },
  { name: 'Crescent Optics', subtitle: 'Cameras · Lenses' },
  { name: 'Mercer Hardware', subtitle: 'Tools · Ironmongery' },
  { name: 'B. Aldrich', subtitle: 'Tobacconist · Pipes' },
  { name: 'Delmonico Bakery', subtitle: 'Bread · Pastry' },
  { name: 'G. Ferrari', subtitle: 'Cobbler · Leather' },
  { name: 'Harbour Chandlery', subtitle: 'Rope · Brass · Lamps' },
  { name: 'Bellamy Records', subtitle: 'Phonographs · Jazz' },
  { name: 'S. Weiss & Co.', subtitle: 'Millinery · Hats' },
  { name: 'Linden Cafe', subtitle: 'Coffee · Chop House' },
  { name: 'Kestrel Locksmith', subtitle: 'Safes · Keys' },
  { name: 'Old Town Barber', subtitle: 'Shaves · Tonics' },
  { name: 'V. Moretti', subtitle: 'Antiques · Curios' },
];

export interface StorefrontGenerator {
  buildStorefrontBlock: (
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

export function createStorefrontGenerator(
  ctx: CityBuilderContext,
  streetProps: StreetPropsGenerator,
  subway: SubwayStationGenerator
): StorefrontGenerator {
  const {
    seed,
    mats,
    isSoftwareGl,
    regGeo,
    regMat,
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
    build1920sTruck,
    push1920sTruckCasters,
    build1930sCargoVan,
    push1930sCargoVanCasters,
    buildArtifactProp,
    placeStreetCrowdAndLetters,
  } = streetProps;
  const {
    addGroundWithSubwayCutout,
    buildSubwayStation,
    pushSubwaySurfaceCasters,
    pushSouthSubwaySurfaceCasters,
  } = subway;

  const hydrantOccluder = createClosedPrismOccluderTemplate(0.2, 0.22, 0.96, 8);
  const oilDrumOccluder = createClosedPrismOccluderTemplate(0.31, 0.31, 0.92, 10);
  const bollardOccluder = createClosedPrismOccluderTemplate(0.14, 0.16, 0.95, 8);
  const hydrantBodyGeo = regGeo(new THREE.CylinderGeometry(0.18, 0.22, 0.85, 8));
  const hydrantCapGeo = regGeo(new THREE.SphereGeometry(0.2, 8, 8));
  const signFaceGeo = regGeo(new THREE.PlaneGeometry(7.6, 0.72));

  // Shared lightweight materials for walkable 1930s storefront & upstairs apartment interiors (registered once!)
  const shopGlassMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x9eb8c8,
      roughness: 0.16,
      metalness: 0.14,
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  );
  const shopFloorMat = regMat(
    new THREE.MeshLambertMaterial({
      color: 0xb99e7e,
      map: mats.countryTextures.churchWoodFloor.map,
    })
  );
  const shopPlasterMat = regMat(
    new THREE.MeshLambertMaterial({
      color: 0xd8cdb8,
      map: mats.countryTextures.churchPlaster.map,
    })
  );
  const aptPlasterMat = regMat(
    new THREE.MeshLambertMaterial({
      color: 0xc9beaa,
      map: mats.countryTextures.churchPlaster.map,
    })
  );
  const aptRugBurgundyMat = regMat(new THREE.MeshLambertMaterial({ color: 0x6b2f2a }));
  const aptRugOliveMat = regMat(new THREE.MeshLambertMaterial({ color: 0x3b4d3e }));
  const aptEnamelMat = regMat(new THREE.MeshLambertMaterial({ color: 0xbfc5c2 }));
  const shopShelfWoodMat = regMat(new THREE.MeshLambertMaterial({ color: 0x5c3c28 }));
  const shopGoodsBlueMat = regMat(new THREE.MeshLambertMaterial({ color: 0x3c5a6a }));
  const shopBulbMat = regMat(new THREE.MeshBasicMaterial({ color: 0xffcf88 }));
  const propMats = createHouseholdPropMaterials(regMat);
  const goodsMats = createStorefrontGoodsMaterials(regMat);

  function buildStorefrontBlock(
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
    const shopFloors: HotelFloorSlab[] = [];
    const shopStairs: HotelStairFlight[] = [];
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
    }> = [];
    const alleyClearZones: Array<{ x: number; z: number; padX: number; padZ: number }> = [];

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
    } else if (hasSouthSubwayEntry) {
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

    const { district } = formatStreetAddress(bx, bz);
    const isMonorail = isYellowMonorailBlock(bx, bz);
    const isNearMonoLeg = (px: number, pz: number, padX = 1.75, padZ = 1.75): boolean => {
      if (!isMonorail) return false;
      return (
        (Math.abs(px + 4.42) < padX && Math.abs(pz + 4.42) < padZ) ||
        (Math.abs(px - 4.42) < padX && Math.abs(pz - 4.42) < padZ)
      );
    };

    const extGroup = new THREE.Group();
    const tmpGeos: THREE.BufferGeometry[] = [];
    let intGroup = new THREE.Group();
    let intTmpGeos: THREE.BufferGeometry[] = [];
    const deferredInteriorSteps: Array<() => void> = [];
    const bakeDeferredIntStep = (buildFn: () => void) => {
      deferredInteriorSteps.push(() => {
        const stepGroup = new THREE.Group();
        const stepTmpGeos: THREE.BufferGeometry[] = [];
        intGroup = stepGroup;
        intTmpGeos = stepTmpGeos;
        buildFn();
        const bakedStep = bakeGroupToParts(stepGroup, (g) => g);
        for (let gi = 0; gi < stepTmpGeos.length; gi++) stepTmpGeos[gi].dispose();
        for (let pi = 0; pi < bakedStep.length; pi++) {
          const m = new THREE.Mesh(bakedStep[pi].geo, bakedStep[pi].mat);
          m.castShadow = false;
          m.receiveShadow = true;
          localIntRotGroup.add(m);
        }
      });
    };
    const winDummy = new THREE.Object3D();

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

    const pushIntBox = (
      bw: number,
      bh: number,
      bd: number,
      px: number,
      py: number,
      pz: number,
      mat: THREE.Material,
      refU = 6,
      rotX = 0,
      rotY = 0,
      rotZ = 0,
      castLightShadow = false
    ) => {
      pushBakedBox(intGroup, bw, bh, bd, px, py, pz, mat, refU, rotX, rotY, rotZ);
      if (castLightShadow) {
        pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, px, py, pz, bw, bh, bd, rotX, rotY, rotZ);
      }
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
      if (!forceDark && r < 0.14) batchPush('lit', mat4);
      else if (!forceDark && r < 0.30) batchPush('boarded', mat4);
      else batchPush('dark', mat4);
    };

    const batchPush = (kind: keyof WindowBatch, m: THREE.Matrix4) => {
      windowBatch[kind].push(m);
    };

    const shopW = 10.74;
    const shopD = 13.2;
    const rowSpecs: ReadonlyArray<{ zCenter: number; outZ: -1 | 1 }> = [
      { zCenter: -12.4, outZ: -1 },
      { zCenter: 12.4, outZ: 1 },
    ];
    const bayXs = [-16.2, -5.4, 5.4, 16.2];
    const alleyY = 0.06; // Embedded deeply inside 0.14 sidewalk slab
    const ALLEY_TOP_Y = 0.166;
    let dimLitShopLights = 0;

    for (let rowIdx = 0; rowIdx < rowSpecs.length; rowIdx++) {
      const row = rowSpecs[rowIdx];
      const outZ = row.outZ;
      const inZ = -outZ as -1 | 1;
      const frontWallZ = row.zCenter + outZ * (shopD * 0.5); // ±19.0
      const rearWallZ = row.zCenter + inZ * (shopD * 0.5); // ±5.8

      for (let bayIdx = 0; bayIdx < bayXs.length; bayIdx++) {
        const sx = bayXs[bayIdx];
        if (hasSubway && outZ < 0 && sx > 0) {
          continue;
        }

        const isTwoStory = rng() > 0.34;
        // Strict height limit <= 9.65m so parapet/chimneys stay <= 10.35m (clears monorail y=11.2m)
        const bodyTopY = isTwoStory ? 8.5 + rng() * 1.15 : 7.45 + rng() * 0.65;
        const wallChoice = hashCoords(seed, bx * 7 + bayIdx, bz * 11 + rowIdx, 409) % 5;
        const wallMat =
          wallChoice <= 1
            ? mats.storefrontCharcoal
            : wallChoice <= 3
              ? mats.darkBrick
              : mats.brownstoneDark;
        const trimMat =
          wallMat === mats.storefrontCharcoal ? mats.sootConcrete : mats.storefrontWoodDark;

        // 1. Hollow Ground Floor (y = 0.06 .. 3.70) + Hollow 2nd-Story Apartment (y = 3.92 .. 6.96) + Attic Cap
        const mainTopY = bodyTopY - 0.18;
        const gfTopY = 3.70;
        const aptSlabTopY = 3.92;
        const aptFloorY = 3.95; // Oak hardwood floor +3cm above structural slab (zero coplanar!)
        const aptCeilY = 6.96;
        const wallT = 0.36;
        const shopFloorY = 0.155;
        const gfH = gfTopY - alleyY;
        const aptH = aptCeilY - aptSlabTopY; // 3.04m
        const innerW = shopW - wallT * 2; // 10.02 (sx ± 5.01)
        const innerD = shopD - wallT * 2; // 12.48
        const frontWallMidZ = frontWallZ - outZ * (wallT * 0.5);
        const rearWallMidZ = rearWallZ - inZ * (wallT * 0.5);
        // Fire escape direction keeps bays 1 & 2 strictly clear of central (±4.42, ±4.42) monorail pier legs!
        const feDir: -1 | 1 = bayIdx === 0 || bayIdx === 2 ? 1 : -1;
        const feDoorX = sx + feDir * 0.55;
        const winBotY = aptFloorY + 0.85; // 4.80
        const winTopY = aptFloorY + 2.45; // 6.40
        const winH = winTopY - winBotY; // 1.60
        const winMidY = (winBotY + winTopY) * 0.5; // 5.60
        const aptDoorTopY = aptFloorY + 2.25; // 6.20

        // Structural floor slab separating Ground Floor & Upstairs Apartment (y = 3.70 .. 3.92) + Attic/Roof Cap (y = 6.96 .. mainTopY)
        pushBox(shopW, aptSlabTopY - gfTopY, shopD, sx, (gfTopY + aptSlabTopY) * 0.5, row.zCenter, wallMat, 12);
        pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, sx, (gfTopY + aptSlabTopY) * 0.5, row.zCenter, shopW, aptSlabTopY - gfTopY, shopD);
        const atticCapH = Math.max(0.24, mainTopY - aptCeilY);
        pushBox(shopW, atticCapH, shopD, sx, aptCeilY + atticCapH * 0.5, row.zCenter, wallMat, 12);
        pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, sx, aptCeilY + atticCapH * 0.5, row.zCenter, shopW, atticCapH, shopD);

        // Full-height left & right party walls (ground floor + apartment, zero overlap with adjacent shops!)
        for (const sgn of [-1, 1] as const) {
          const sideX = sx + sgn * (shopW * 0.5 - wallT * 0.5);
          pushBox(wallT, gfH, shopD, sideX, alleyY + gfH * 0.5, row.zCenter, wallMat, 12);
          pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, sideX, alleyY + gfH * 0.5, row.zCenter, wallT, gfH, shopD);
          pushBox(wallT, aptH, shopD, sideX, aptSlabTopY + aptH * 0.5, row.zCenter, wallMat, 12);
          pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, sideX, aptSlabTopY + aptH * 0.5, row.zCenter, wallT, aptH, shopD);
          colliders.push(
            localBoxToWorldAABB(cx, cz, rotSteps, sideX, row.zCenter, wallT * 0.5 + 0.04, shopD * 0.5, bodyTopY + 0.3, 0)
          );
        }

        // Ground-floor pierced rear alley wall (1.60m x 2.46m open back service doorway connecting shop interior <-> back alley!)
        const rearDoorHalf = 0.80;
        const rearDoorTopY = 2.62;
        const rearPierW = innerW * 0.5 - rearDoorHalf; // 4.21
        pushBox(rearDoorHalf * 2, gfTopY - rearDoorTopY, wallT, sx, rearDoorTopY + (gfTopY - rearDoorTopY) * 0.5, rearWallMidZ, wallMat, 8);
        pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, sx, rearDoorTopY + (gfTopY - rearDoorTopY) * 0.5, rearWallMidZ, rearDoorHalf * 2, gfTopY - rearDoorTopY, wallT);
        for (const side of [-1, 1] as const) {
          const rpX = sx + side * (rearDoorHalf + rearPierW * 0.5);
          pushBox(rearPierW, gfH, wallT, rpX, alleyY + gfH * 0.5, rearWallMidZ, wallMat, 10);
          pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, rpX, alleyY + gfH * 0.5, rearWallMidZ, rearPierW, gfH, wallT);
          // Flush with rearWallZ (halfZ = wallT * 0.5) so rear wall never overhangs into the fire escape stairs!
          colliders.push(
            localBoxToWorldAABB(cx, cz, rotSteps, rpX, rearWallMidZ, rearPierW * 0.5, wallT * 0.5, gfTopY, 0)
          );
        }

        // Ground-floor pierced front wall (strictly between side walls, leaving 1.80m x 2.58m walk-in entryway + twin transparent display bays!)
        pushBox(1.80, gfTopY - 2.74, wallT, sx, 2.74 + (gfTopY - 2.74) * 0.5, frontWallMidZ, wallMat, 8);
        pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, sx, 2.74 + (gfTopY - 2.74) * 0.5, frontWallMidZ, 1.80, gfTopY - 2.74, wallT);
        for (const side of [-1, 1] as const) {
          const inPierX = sx + side * 1.18;
          pushBox(0.56, gfH, wallT, inPierX, alleyY + gfH * 0.5, frontWallMidZ, wallMat, 8);
          pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, inPierX, alleyY + gfH * 0.5, frontWallMidZ, 0.56, gfH, wallT);
          const outPierX = sx + side * 4.775;
          pushBox(0.47, gfH, wallT, outPierX, alleyY + gfH * 0.5, frontWallMidZ, wallMat, 8);
          pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, outPierX, alleyY + gfH * 0.5, frontWallMidZ, 0.47, gfH, wallT);
          const dispX = sx + side * 3.00;
          pushBox(3.08, 0.90, wallT, dispX, alleyY + 0.45, frontWallMidZ, wallMat, 8);
          pushBox(3.08, gfTopY - 3.44, wallT, dispX, 3.44 + (gfTopY - 3.44) * 0.5, frontWallMidZ, wallMat, 8);
          pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, dispX, alleyY + 0.45, frontWallMidZ, 3.08, 0.90, wallT);
          pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, dispX, 3.44 + (gfTopY - 3.44) * 0.5, frontWallMidZ, 3.08, gfTopY - 3.44, wallT);
          colliders.push(
            localBoxToWorldAABB(cx, cz, rotSteps, sx + side * 3.135, frontWallMidZ, 2.235, wallT * 0.5 + 0.08, gfTopY, 0)
          );
        }

        // Upstairs Apartment pierced Front Street Wall (3 transparent sash windows at sx + [-3.2, 0, +3.2])
        const spandrelH = winBotY - aptSlabTopY; // 0.88
        const headerH = aptCeilY - winTopY; // 0.56
        pushBox(innerW, spandrelH, wallT, sx, aptSlabTopY + spandrelH * 0.5, frontWallMidZ, wallMat, 10);
        pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, sx, aptSlabTopY + spandrelH * 0.5, frontWallMidZ, innerW, spandrelH, wallT);
        pushBox(innerW, headerH, wallT, sx, winTopY + headerH * 0.5, frontWallMidZ, wallMat, 10);
        pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, sx, winTopY + headerH * 0.5, frontWallMidZ, innerW, headerH, wallT);
        for (const [pxOff, pw] of [
          [-4.465, 1.09],
          [-1.60, 1.76],
          [1.60, 1.76],
          [4.465, 1.09],
        ] as const) {
          pushBox(pw, winH, wallT, sx + pxOff, winMidY, frontWallMidZ, wallMat, 8);
          pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, sx + pxOff, winMidY, frontWallMidZ, pw, winH, wallT);
        }
        colliders.push(
          localBoxToWorldAABB(cx, cz, rotSteps, sx, frontWallMidZ, innerW * 0.5 + 0.2, wallT * 0.5 + 0.08, bodyTopY + 0.3, aptSlabTopY - 0.1)
        );

        // Upstairs Apartment pierced Rear Alley Wall (2 sash windows at sx - feDir*3.20 & sx + feDir*3.44 + open 1.56m fire escape door at feDoorX!)
        // Exact non-overlapping partition of [-5.01, +5.01] in feDir-signed coordinates:
        for (const [fOff, pw] of [
          [-4.465, 1.09], // outer non-FE pier [-5.01, -3.92]
          [-1.355, 2.25], // mid pier between Win1 & FE door [-2.48, -0.23]
          [2.025, 1.39],  // mid pier between FE door & Win2 [+1.33, +2.72]
          [4.585, 0.85],  // outer FE pier [+4.16, +5.01]
        ] as const) {
          const px = sx + feDir * fOff;
          pushBox(pw, aptH, wallT, px, aptSlabTopY + aptH * 0.5, rearWallMidZ, wallMat, 8);
          pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, px, aptSlabTopY + aptH * 0.5, rearWallMidZ, pw, aptH, wallT);
        }
        // Rear window spandrels & headers at feDir-offsets -3.20 & +3.44 (width 1.44 each)
        for (const rwOff of [-3.20, 3.44] as const) {
          const rwx = sx + feDir * rwOff;
          pushBox(1.44, spandrelH, wallT, rwx, aptSlabTopY + spandrelH * 0.5, rearWallMidZ, wallMat, 8);
          pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, rwx, aptSlabTopY + spandrelH * 0.5, rearWallMidZ, 1.44, spandrelH, wallT);
          pushBox(1.44, headerH, wallT, rwx, winTopY + headerH * 0.5, rearWallMidZ, wallMat, 8);
          pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, rwx, winTopY + headerH * 0.5, rearWallMidZ, 1.44, headerH, wallT);
        }
        // Fire escape doorway header above y = aptDoorTopY ([-0.23, +1.33], w = 1.56)
        const feDoorHeaderH = aptCeilY - aptDoorTopY;
        pushBox(1.56, feDoorHeaderH, wallT, feDoorX, aptDoorTopY + feDoorHeaderH * 0.5, rearWallMidZ, wallMat, 8);
        pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, feDoorX, aptDoorTopY + feDoorHeaderH * 0.5, rearWallMidZ, 1.56, feDoorHeaderH, wallT);
        // Upper rear wall colliders flush with doorway jambs & rearWallZ ([-5.01, -0.23] and [+1.33, +5.01] -> 1.56m wide open doorway!)
        colliders.push(
          localBoxToWorldAABB(cx, cz, rotSteps, sx - feDir * 2.62, rearWallMidZ, 2.39, wallT * 0.5, bodyTopY + 0.3, aptSlabTopY - 0.1),
          localBoxToWorldAABB(cx, cz, rotSteps, sx + feDir * 3.17, rearWallMidZ, 1.84, wallT * 0.5, bodyTopY + 0.3, aptSlabTopY - 0.1)
        );

        // 2. Crown Cornice & Parapet Cap (overlaps main body slightly, distinct outer/inner dims -> zero coplanars)
        const corniceH = 0.36;
        const corniceCenterY = bodyTopY - 0.14;
        pushBox(
          shopW + 0.04,
          corniceH,
          shopD + 0.36,
          sx,
          corniceCenterY,
          row.zCenter,
          mats.storefrontWoodDark,
          10
        );
        // Upper dark cast-iron bracketed trim bar on street side
        pushBox(
          shopW - 0.24,
          0.16,
          0.42,
          sx,
          bodyTopY - 0.38,
          frontWallZ + outZ * 0.14,
          mats.rustedIron,
          8
        );

        // Inset built-up tar-paper roof slab & discrete perimeter parapet curbs (strictly non-coplanar)
        const roofTopY = bodyTopY + 0.12;
        pushBox(
          shopW - 0.44,
          0.16,
          shopD - 0.44,
          sx,
          roofTopY - 0.08,
          row.zCenter,
          mats.tarPaperRoof,
          8
        );
        // Stepped perimeter parapet curbs (front/back full width-inset, left/right strictly between them)
        const curbTopY = bodyTopY + 0.28;
        const curbH = 0.28;
        const curbW = 0.22;
        pushBox(
          shopW - 0.06,
          curbH,
          curbW,
          sx,
          curbTopY - curbH * 0.5,
          row.zCenter - shopD * 0.5 + curbW * 0.5 + 0.03,
          wallMat,
          8
        );
        pushBox(
          shopW - 0.06,
          curbH,
          curbW,
          sx,
          curbTopY - curbH * 0.5,
          row.zCenter + shopD * 0.5 - curbW * 0.5 - 0.03,
          wallMat,
          8
        );
        pushBox(
          curbW,
          curbH,
          shopD - curbW * 2 - 0.14,
          sx - shopW * 0.5 + curbW * 0.5 + 0.03,
          curbTopY - curbH * 0.5,
          row.zCenter,
          wallMat,
          8
        );
        pushBox(
          curbW,
          curbH,
          shopD - curbW * 2 - 0.14,
          sx + shopW * 0.5 - curbW * 0.5 - 0.03,
          curbTopY - curbH * 0.5,
          row.zCenter,
          wallMat,
          8
        );

        // Low rooftop chimney / turbine vent (strictly <= 10.32m even on max height)
        const hasChimney = rng() > 0.35;
        let chimX = 0;
        let chimZ = 0;
        let chimTopY = roofTopY;
        if (hasChimney) {
          chimX = sx + (bayIdx % 2 === 0 ? -3.1 : 3.1);
          chimZ = row.zCenter + inZ * 3.4;
          const chimH = Math.min(0.62, Math.max(0.32, 10.30 - roofTopY));
          chimTopY = roofTopY + chimH;
          pushBox(0.92, chimH + 0.08, 0.92, chimX, roofTopY + chimH * 0.5 - 0.04, chimZ, mats.darkBrick, 6);
          pushBox(1.06, 0.08, 1.06, chimX, chimTopY + 0.02, chimZ, mats.sootConcrete, 6);
        }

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

        // 3. Ground-Floor 1930s Walkable Storefront Facade (open entryway + swung-open door + transparent display bays!)
        // Outer cast-iron shopfront frame pilasters (y = 0.07..4.62)
        for (const pxOff of [-4.95, 4.95]) {
          pushFrontBox(0.52, 4.55, sx + pxOff, 0.07 + 4.55 * 0.5, 0.17, 0.105, mats.rustedIron, 8);
        }
        // Horizontal transom cornice molding above signboard (y = 4.46 .. 4.66)
        pushFrontBox(shopW - 0.28, 0.20, sx, 4.56, 0.21, 0.090, trimMat, 8);

        // Open doorway wood trim jambs + header + brass threshold sill + swung-open mahogany door leaf inward!
        pushFrontBox(0.16, 2.74, sx - 0.94, 0.08 + 1.37, 0.11, 0.06, mats.storefrontWoodDark, 6);
        pushFrontBox(0.16, 2.74, sx + 0.94, 0.08 + 1.37, 0.11, 0.06, mats.storefrontWoodDark, 6);
        pushFrontBox(2.04, 0.16, sx, 2.82, 0.12, 0.06, mats.storefrontWoodDark, 6);
        pushBox(1.80, 0.03, wallT, sx, shopFloorY - 0.015, frontWallMidZ, mats.agedBrass, 2);
        // Swung-open mahogany shop door tucked cleanly along the left jamb inside the entryway!
        pushBox(0.08, 2.52, 1.18, sx - 0.80, shopFloorY + 1.26, frontWallMidZ + inZ * 0.72, mats.mahoganyWood, 4, 0, -outZ * 0.20, 0);

        const isDimLit = rng() < 0.36;
        // Transom glass above open entryway
        pushFrontBox(1.68, 0.42, sx, 3.18, 0.10, 0.015, shopGlassMat, 4);

        // Twin flanking transparent plate-glass display bays (left: sx - 3.00, right: sx + 3.00)
        for (const side of [-1, 1]) {
          const dispX = sx + side * 3.00;
          pushFrontBox(3.16, 0.84, dispX, 0.09 + 0.42, 0.145, 0.060, mats.storefrontWoodDark, 6);
          pushFrontBox(3.22, 0.09, dispX, 0.96, 0.190, 0.120, mats.agedBrass, 4);
          // Transparent plate-glass pane seated cleanly in the window opening so stocked interiors show through!
          pushBox(3.04, 2.44, 0.024, dispX, 2.20, frontWallMidZ, shopGlassMat, 4);
          for (const mOff of [-1.50, 0.0, 1.50]) {
            pushFrontBox(
              0.09,
              2.52,
              dispX + mOff,
              2.22,
              0.105,
              0.04,
              mOff === 0 ? mats.agedBrass : mats.storefrontWoodDark,
              4
            );
            if (mOff === 0) {
              pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, dispX, 2.22, frontWallMidZ, 0.09, 2.52, 0.14);
            }
          }
          pushFrontBox(3.18, 0.14, dispX, 3.50, 0.155, 0.045, mats.storefrontWoodDark, 4);
        }

        // Subtle warm ambient fill light for select dimly-lit shopfronts (kept very dim so shadowed cones dominate!)
        if (isDimLit && dimLitShopLights < 3) {
          dimLitShopLights++;
          pushLightAnchor(
            lightAnchors,
            cx,
            cz,
            rotSteps,
            sx,
            2.92,
            row.zCenter + outZ * 1.0,
            0xffb45a,
            2.2,
            8.5,
            1.8,
            (bayIdx + rowIdx * 4) * 0.85,
            false
          );
        }

        // Dark gold-leaf enamel fascia signboard (backing bezel front +0.150 / back -0.070, face Plane at +0.165)
        const shopHash = hashCoords(seed, bx * 17 + bayIdx, bz * 19 + rowIdx, 733);
        const shopMeta = STOREFRONT_SHOPS[shopHash % STOREFRONT_SHOPS.length];
        const signMat = mats.createStorefrontSignMaterial(shopMeta.name, shopMeta.subtitle);
        pushFrontBox(7.82, 0.84, sx, 4.04, 0.150, 0.070, mats.storefrontWoodDark, 6);
        const signMesh = new THREE.Mesh(signFaceGeo, signMat);
        signMesh.position.set(sx, 4.04, frontWallZ + outZ * 0.165);
        signMesh.rotation.y = outZ > 0 ? 0 : Math.PI;
        extGroup.add(signMesh);

        // 3B. Proximity-Culled Walkable 1930s Shop Interior (deferred until player approaches!)
        bakeDeferredIntStep(() => {
          // Oak plank floor strictly inside walls (top y = 0.155 -> +15mm above 0.14 sidewalk, zero coplanar!)
          pushIntBox(innerW, 0.03, innerD, sx, shopFloorY - 0.015, row.zCenter, shopFloorMat, 5);
          // Plaster ceiling soffit + 3 exposed dark wood ceiling joists
          pushIntBox(innerW, 0.04, innerD, sx, gfTopY - 0.02, row.zCenter, shopPlasterMat, 6);
          for (const bzOff of [-3.6, 0.0, 3.6]) {
            pushIntBox(innerW - 0.04, 0.16, 0.16, sx, gfTopY - 0.12, row.zCenter + bzOff, shopShelfWoodMat, 4);
          }
          // Thin cream plaster interior wall liners inset cleanly off masonry faces (split around open rear alley door!)
          const gfLinerH = gfTopY - shopFloorY - 0.08;
          const rearLinerZ = rearWallZ - inZ * (wallT + 0.025);
          for (const side of [-1, 1] as const) {
            pushIntBox(rearPierW - 0.06, gfLinerH, 0.04, sx + side * (rearDoorHalf + rearPierW * 0.5), (shopFloorY + gfTopY) * 0.5, rearLinerZ, shopPlasterMat, 6);
          }
          pushIntBox(rearDoorHalf * 2 + 0.04, gfTopY - rearDoorTopY - 0.04, 0.04, sx, rearDoorTopY + (gfTopY - rearDoorTopY) * 0.5 - 0.02, rearLinerZ, shopPlasterMat, 4);
          for (const sgn of [-1, 1] as const) {
            pushIntBox(0.04, gfLinerH, innerD - 0.08, sx + sgn * (shopW * 0.5 - wallT - 0.025), (shopFloorY + gfTopY) * 0.5, row.zCenter, shopPlasterMat, 6);
          }

          // Store-specific sculpted window displays, brass cash register, counter showcase & open-bay stocked shelving!
          const shopIdx = shopHash % STOREFRONT_SHOPS.length;
          const shopPlacer: HouseholdPropPlacer = {
            addMesh: (geo, x, y, z, mat, rotX = 0, rotY = 0, rotZ = 0) => {
              intTmpGeos.push(geo);
              const m = new THREE.Mesh(geo, mat);
              m.position.set(x, y, z);
              if (rotX !== 0 || rotY !== 0 || rotZ !== 0) m.rotation.set(rotX, rotY, rotZ);
              intGroup.add(m);
            },
          };
          populateUniqueStorefrontInterior({
            shopIdx,
            sx,
            zCenter: row.zCenter,
            frontWallZ,
            rearWallZ,
            wallT,
            shopW,
            shopFloorY,
            outZ,
            inZ,
            mats,
            propMats,
            goodsMats,
            woodMat: shopShelfWoodMat,
            floorMat: shopFloorMat,
            glassMat: shopGlassMat,
            placer: shopPlacer,
            pushIntBox,
          });

          // Preserve exact walkability colliders for front display pedestals, sales counter, rear & side shelving!
          for (const side of [-1, 1] as const) {
            const dispX = sx + side * 3.00;
            const pedZ = frontWallZ + inZ * 0.96;
            colliders.push(
              localBoxToWorldAABB(cx, cz, rotSteps, dispX, pedZ, 1.32, 0.48, shopFloorY + 1.2, 0)
            );
          }
          const counterZ = row.zCenter + inZ * 2.35;
          colliders.push(
            localBoxToWorldAABB(cx, cz, rotSteps, sx, counterZ, 2.50, 0.52, shopFloorY + 1.35, 0)
          );
          const rearShelfZ = rearWallZ - inZ * (wallT + 0.32);
          for (const side of [-1, 1] as const) {
            const rsX = sx + side * 2.95;
            colliders.push(
              localBoxToWorldAABB(cx, cz, rotSteps, rsX, rearShelfZ, 1.70, 0.30, shopFloorY + 2.45, 0)
            );
          }
          for (const sgn of [-1, 1] as const) {
            const sideShelfX = sx + sgn * (shopW * 0.5 - wallT - 0.32);
            colliders.push(
              localBoxToWorldAABB(cx, cz, rotSteps, sideShelfX, row.zCenter + outZ * 0.6, 0.30, 3.16, shopFloorY + 2.3, 0)
            );
          }

          // Hanging warm globe ceiling pendant fixture at shop center + dim atmospheric shadow-casting interior cone light!
          const gfLampZ = row.zCenter + outZ * 0.6;
          pushIntBox(0.04, 0.52, 0.04, sx, gfTopY - 0.28, gfLampZ, mats.agedBrass, 2);
          pushIntBox(0.26, 0.20, 0.26, sx, gfTopY - 0.58, gfLampZ, shopBulbMat, 2);
          // Swung-open rusted iron rear service door tucked cleanly inside left jamb (leaves full walk-through!)
          pushIntBox(0.07, 2.38, 1.12, sx - 0.72, shopFloorY + 1.19, rearWallMidZ - inZ * 0.64, mats.rustedIron, 4, 0, inZ * 0.22, 0, true);
          interiorLightSpecs.push({
            x: sx,
            y: gfTopY - 0.64,
            z: gfLampZ,
            dx: 0,
            dy: -0.94,
            dz: outZ * 0.34,
            innerDeg: 34,
            outerDeg: 74,
            range: 14.0,
            color: 0xffb45c,
            intensity: 0.30,
          });
        });

        // Ground-floor walkable slab extending across both front and rear doorway thresholds seamlessly!
        shopFloors.push({
          minX: sx - shopW * 0.5 + 0.16,
          maxX: sx + shopW * 0.5 - 0.16,
          minZ: row.zCenter - shopD * 0.5 - 0.12,
          maxZ: row.zCenter + shopD * 0.5 + 0.12,
          y: shopFloorY,
        });
        pushRainShelterBox(rainShelters, cx, cz, rotSteps, sx, row.zCenter, shopW * 0.5, shopD * 0.5, -0.5, bodyTopY + 0.2);

        // Striped 1930s canvas awning (~75% of shops), strictly clear of south subway stairs
        const overlapsSouthSubway =
          hasSouthSubwayEntry &&
          outZ < 0 &&
          sx + 4.4 >= 7.2 &&
          sx - 4.4 <= 19.0;
        if (!overlapsSouthSubway && rng() < 0.78) {
          const awMat =
            (bayIdx + rowIdx + shopHash) % 2 === 0
              ? mats.awningStripedBurgundy
              : mats.awningStripedForest;
          const awTilt = outZ * 0.34;
          pushBox(8.2, 0.09, 1.52, sx, 3.30, frontWallZ + outZ * 0.69, awMat, 2.2, awTilt);
          pushBox(8.22, 0.22, 0.06, sx, 2.96, frontWallZ + outZ * 1.46, awMat, 2.2);
          for (const armOff of [-3.75, 3.75]) {
            pushBox(
              0.08,
              0.08,
              1.18,
              sx + armOff,
              2.92,
              frontWallZ + outZ * 0.60,
              mats.rustedIron,
              4,
              -outZ * 0.38
            );
          }
          for (const side of [-1, 1] as const) {
            pushRainSpout(
              rainSpouts,
              cx,
              cz,
              rotSteps,
              sx + side * 4.08,
              2.86,
              frontWallZ + outZ * 1.48,
              0.14,
              side * 0.45,
              outZ,
              'overhang'
            );
          }
          pushRainShelterBox(
            rainShelters,
            cx,
            cz,
            rotSteps,
            sx,
            frontWallZ + outZ * 0.74,
            4.12,
            0.78,
            -0.5,
            3.5
          );
        }

        // 4. Pierced Transparent Upper-Story Sash Windows (3 street windows + 2 rear alley windows with shadow-casting mullions!)
        const addAptSashWindow = (wx: number, wzMid: number, wzOut: number, normSign: -1 | 1) => {
          // Proud exterior concrete sill & lintel
          pushBox(1.66, 0.12, 0.18, wx, winBotY - 0.06, wzOut + normSign * 0.05, mats.sootConcrete, 4);
          pushBox(1.72, 0.16, 0.20, wx, winTopY + 0.08, wzOut + normSign * 0.06, mats.sootConcrete, 4);
          // Dark wood window jambs framing opening
          for (const jSgn of [-1, 1] as const) {
            pushBox(0.06, winH, wallT + 0.04, wx + jSgn * 0.70, winMidY, wzMid, mats.storefrontWoodDark, 3);
          }
          // Stepped cross-mullions (0.075 vs 0.05 -> zero Z-fighting) casting crisp window-grid shadows!
          pushBox(0.055, winH - 0.04, 0.075, wx, winMidY, wzMid, mats.storefrontWoodDark, 2);
          pushBox(1.38, 0.065, 0.050, wx, winMidY, wzMid, mats.storefrontWoodDark, 2);
          pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, wx, winMidY, wzMid, 0.055, winH - 0.04, 0.075);
          pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, wx, winMidY, wzMid, 1.38, 0.065, 0.050);
          // Transparent window pane
          pushBox(1.38, winH - 0.04, 0.020, wx, winMidY, wzMid, shopGlassMat, 3);
        };
        for (const colOff of [-3.2, 0.0, 3.2] as const) {
          addAptSashWindow(sx + colOff, frontWallMidZ, frontWallZ, outZ);
        }
        for (const rwOff of [-3.20, 3.44] as const) {
          addAptSashWindow(sx + feDir * rwOff, rearWallMidZ, rearWallZ, inZ);
        }

        // Upstairs apartment open 1.56m rear doorway exterior frame
        pushBox(0.08, aptDoorTopY - aptFloorY, wallT + 0.06, feDoorX - feDir * 0.76, (aptFloorY + aptDoorTopY) * 0.5, rearWallMidZ, mats.storefrontWoodDark, 3);
        pushBox(0.08, aptDoorTopY - aptFloorY, wallT + 0.06, feDoorX + feDir * 0.76, (aptFloorY + aptDoorTopY) * 0.5, rearWallMidZ, mats.storefrontWoodDark, 3);
        pushBox(1.62, 0.10, wallT + 0.06, feDoorX, aptDoorTopY + 0.03, rearWallMidZ, mats.storefrontWoodDark, 3);
        pushBox(1.56, 0.03, wallT + 0.04, feDoorX, aptFloorY - 0.015, rearWallMidZ, mats.rustedIron, 2);

        // 4B. Proximity-Culled Walkable 1930s Upstairs Apartment Interior (deferred until player approaches!)
        bakeDeferredIntStep(() => {
          // Oak plank floor (y = 3.92..3.95, top = aptFloorY) + plaster ceiling soffit + plaster party-wall liners
          pushIntBox(innerW, 0.03, innerD, sx, aptFloorY - 0.015, row.zCenter, shopFloorMat, 5);
          pushIntBox(innerW, 0.04, innerD, sx, aptCeilY - 0.02, row.zCenter, aptPlasterMat, 6);
          const aptLinerH = aptCeilY - aptFloorY - 0.06;
          for (const sgn of [-1, 1] as const) {
            pushIntBox(0.04, aptLinerH, innerD - 0.08, sx + sgn * (shopW * 0.5 - wallT - 0.025), (aptFloorY + aptCeilY) * 0.5, row.zCenter, aptPlasterMat, 6);
          }
          // Swung-open wood door leaf tucked along -feDir jamb
          pushIntBox(0.06, 2.16, 1.04, feDoorX - feDir * 0.68, aptFloorY + 1.08, rearWallMidZ - inZ * 0.60, mats.mahoganyWood, 3, 0, feDir * inZ * 0.22, 0, true);

          // Living Area (Street-facing half of apartment, near the 3 street windows)
          const rugMat = (shopHash & 1) === 0 ? aptRugBurgundyMat : aptRugOliveMat;
          const persianRugMat = (shopHash & 1) === 0 ? propMats.rugPersianCrimson : propMats.rugPersianEmerald;
          const aptThrowA = (shopHash & 1) === 0 ? propMats.pillowDamaskBurgundy : propMats.pillowDamaskForest;
          const aptThrowB = propMats.pillowTartanOchre;
          const aptPlacer: HouseholdPropPlacer = {
            addMesh: (geo, x, y, z, mat, rotX = 0, rotY = 0, rotZ = 0) => {
              intTmpGeos.push(geo);
              const m = new THREE.Mesh(geo, mat);
              m.position.set(x, y, z);
              if (rotX !== 0 || rotY !== 0 || rotZ !== 0) m.rotation.set(rotX, rotY, rotZ);
              intGroup.add(m);
            },
          };
          const livingZ = row.zCenter + outZ * 2.95;
          // Woven Persian Area Rug (+2mm clear of floor, exact [0..1] medallion UVs -> zero bottom coplanar!)
          aptPlacer.addMesh(new THREE.BoxGeometry(4.6, 0.016, 3.1), sx, aptFloorY + 0.010, livingZ, persianRugMat);
          // 1930s upholstered sofa facing the front street windows with sculpted woven throw pillows + coffee table
          const sofaX = sx - feDir * 0.35;
          const sofaZ = row.zCenter + outZ * 1.95;
          pushIntBox(2.25, 0.44, 0.86, sofaX, aptFloorY + 0.22, sofaZ, rugMat, 3, 0, 0, 0, true);
          pushIntBox(2.25, 0.52, 0.22, sofaX, aptFloorY + 0.66, sofaZ - outZ * 0.32, rugMat, 3, 0, 0, 0, true);
          for (const aSgn of [-1, 1] as const) {
            pushIntBox(0.20, 0.34, 0.86, sofaX + aSgn * 1.02, aptFloorY + 0.56, sofaZ, rugMat, 2);
          }
          addSculptedPillow(aptPlacer, sofaX - 0.64, aptFloorY + 0.44, sofaZ - outZ * 0.10, 0.34, 0.28, 0.22, aptThrowA, -outZ * 0.24, 0.20, 0.12);
          addSculptedPillow(aptPlacer, sofaX, aptFloorY + 0.44, sofaZ - outZ * 0.12, 0.32, 0.25, 0.20, propMats.pillowLinen, -outZ * 0.26, 0, 0);
          addSculptedPillow(aptPlacer, sofaX + 0.64, aptFloorY + 0.44, sofaZ - outZ * 0.10, 0.34, 0.28, 0.22, aptThrowB, -outZ * 0.24, -0.20, -0.12);
          colliders.push(
            localBoxToWorldAABB(cx, cz, rotSteps, sofaX, sofaZ, 1.18, 0.48, aptFloorY + 1.1, aptFloorY - 0.1)
          );
          const coffeeZ = row.zCenter + outZ * 3.35;
          pushIntBox(1.36, 0.07, 0.68, sofaX, aptFloorY + 0.44, coffeeZ, shopShelfWoodMat, 3, 0, 0, 0, true);
          for (const lx of [-0.58, 0.58] as const) {
            for (const lz of [-0.26, 0.26] as const) {
              pushIntBox(0.06, 0.42, 0.06, sofaX + lx, aptFloorY + 0.21, coffeeZ + lz, shopShelfWoodMat, 2);
            }
          }
          addOpenBook(aptPlacer, propMats, sofaX - 0.32, aptFloorY + 0.475, coffeeZ, shopGoodsBlueMat, 0.18);
          addTeaService(aptPlacer, propMats, sofaX + 0.14, aptFloorY + 0.475, coffeeZ + 0.04, false);
          addCandlestick(aptPlacer, propMats, sofaX + 0.44, aptFloorY + 0.475, coffeeZ - 0.10, { candleH: 0.12, scale: 0.85 });
          addCeramicVase(aptPlacer, propMats, sofaX + 0.42, aptFloorY + 0.475, coffeeZ + 0.14, { mat: propMats.ceramicCobalt, scale: 0.78 });
          colliders.push(
            localBoxToWorldAABB(cx, cz, rotSteps, sofaX, coffeeZ, 0.72, 0.38, aptFloorY + 0.7, aptFloorY - 0.1)
          );
          // Bookshelf against the -feDir party wall (stocked with gold-stamped multi-spine vintage books + fern on top!)
          const bookWallX = sx - feDir * (innerW * 0.5 - 0.28);
          pushIntBox(0.42, 2.04, 2.35, bookWallX, aptFloorY + 1.02, livingZ, shopShelfWoodMat, 4, 0, 0, 0, true);
          for (let r = 0; r < 4; r++) {
            pushIntBox(0.24, 0.25, 2.05, bookWallX + feDir * 0.11, aptFloorY + 0.38 + r * 0.44, livingZ, (r + shopHash) % 2 === 0 ? propMats.bookSpinesA : propMats.bookSpinesB, 1.2);
          }
          addPottedPlant(aptPlacer, propMats, bookWallX, aptFloorY + 2.04, livingZ - 0.55, 0.58, false);
          addCeramicVase(aptPlacer, propMats, bookWallX, aptFloorY + 2.04, livingZ + 0.55, { mat: propMats.porcelainFloral, scale: 0.86 });
          colliders.push(
            localBoxToWorldAABB(cx, cz, rotSteps, bookWallX, livingZ, 0.28, 1.24, aptFloorY + 2.1, aptFloorY - 0.1)
          );

          // Bedroom Nook (-feDir back corner, near rear window #1, clear of fire escape door!)
          const bedX = sx - feDir * 3.35;
          const bedZ = row.zCenter + inZ * 3.55;
          pushIntBox(1.56, 0.34, 2.14, bedX, aptFloorY + 0.17, bedZ, shopShelfWoodMat, 3, 0, 0, 0, true);
          pushIntBox(1.48, 0.22, 2.04, bedX, aptFloorY + 0.45, bedZ, propMats.pillowLinen, 3);
          pushIntBox(1.48, 0.08, 1.32, bedX, aptFloorY + 0.59, bedZ - inZ * 0.32, propMats.quiltPatchwork, 2);
          addSculptedPillow(aptPlacer, bedX - 0.34, aptFloorY + 0.56, bedZ + inZ * 0.72, 0.54, 0.17, 0.36, propMats.pillowLinen, inZ * 0.16, 0.04, 0);
          addSculptedPillow(aptPlacer, bedX + 0.34, aptFloorY + 0.56, bedZ + inZ * 0.72, 0.54, 0.17, 0.36, propMats.pillowLinen, inZ * 0.16, -0.04, 0);
          addSculptedPillow(aptPlacer, bedX, aptFloorY + 0.57, bedZ + inZ * 0.46, 0.34, 0.21, 0.24, aptThrowA, inZ * 0.28, 0.06, 0);
          pushIntBox(1.60, 1.06, 0.10, bedX, aptFloorY + 0.53, bedZ + inZ * 1.04, shopShelfWoodMat, 3, 0, 0, 0, true);
          colliders.push(
            localBoxToWorldAABB(cx, cz, rotSteps, bedX, bedZ, 0.84, 1.14, aptFloorY + 1.2, aptFloorY - 0.1)
          );
          // Bedside nightstand with pleated silk table lamp & brass twin-bell alarm clock
          const standX = sx - feDir * 2.05;
          const standZ = bedZ + inZ * 0.72;
          pushIntBox(0.50, 0.56, 0.46, standX, aptFloorY + 0.28, standZ, shopShelfWoodMat, 2, 0, 0, 0, true);
          addTableLamp(aptPlacer, propMats, standX - feDir * 0.04, aptFloorY + 0.56, standZ + inZ * 0.05, { ceramicBase: (shopHash & 1) === 0, scale: 0.90 });
          addAlarmClock(aptPlacer, propMats, standX + feDir * 0.13, aptFloorY + 0.56, standZ - inZ * 0.11, inZ > 0 ? '-v' : '+v');
          colliders.push(
            localBoxToWorldAABB(cx, cz, rotSteps, standX, standZ, 0.30, 0.28, aptFloorY + 1.0, aptFloorY - 0.1)
          );

          // Kitchenette Counter & Enamel Stove along +feDir party wall with copper kettle, ceramic canisters & breadboard!
          const kitchX = sx + feDir * (innerW * 0.5 - 0.38);
          const kitchZ = row.zCenter + outZ * 0.25;
          pushIntBox(0.64, 0.86, 3.30, kitchX, aptFloorY + 0.43, kitchZ, shopShelfWoodMat, 4, 0, 0, 0, true);
          pushIntBox(0.68, 0.06, 3.36, kitchX, aptFloorY + 0.89, kitchZ, aptEnamelMat, 3);
          pushIntBox(0.66, 0.92, 0.86, kitchX, aptFloorY + 0.46, kitchZ + outZ * 2.15, aptEnamelMat, 3, 0, 0, 0, true);
          pushIntBox(0.38, 0.68, 2.60, kitchX + feDir * 0.13, aptFloorY + 1.88, kitchZ, shopShelfWoodMat, 3, 0, 0, 0, true);
          addCopperKettle(aptPlacer, propMats, kitchX, aptFloorY + 0.92, kitchZ + outZ * 2.12);
          addBreadBoard(aptPlacer, propMats, kitchX - feDir * 0.04, aptFloorY + 0.92, kitchZ - outZ * 0.65, shopShelfWoodMat);
          aptPlacer.addMesh(new THREE.CylinderGeometry(0.052, 0.052, 0.15, 8), kitchX + feDir * 0.10, aptFloorY + 0.996, kitchZ + outZ * 0.85, propMats.ceramicCobalt);
          aptPlacer.addMesh(new THREE.CylinderGeometry(0.044, 0.044, 0.12, 8), kitchX + feDir * 0.10, aptFloorY + 0.981, kitchZ + outZ * 0.68, propMats.porcelainFloral);
          colliders.push(
            localBoxToWorldAABB(cx, cz, rotSteps, kitchX, kitchZ + outZ * 0.45, 0.40, 2.25, aptFloorY + 2.2, aptFloorY - 0.1)
          );
          // Dining table + 2 chairs with embroidered lace runner, lit candle, fruit bowl & porcelain place settings!
          const dinX = sx + feDir * 1.45;
          const dinZ = row.zCenter + inZ * 0.95;
          pushIntBox(1.30, 0.07, 0.88, dinX, aptFloorY + 0.74, dinZ, shopShelfWoodMat, 3, 0, 0, 0, true);
          aptPlacer.addMesh(new THREE.BoxGeometry(1.06, 0.008, 0.36), dinX, aptFloorY + 0.781, dinZ, propMats.laceDoily);
          addCandlestick(aptPlacer, propMats, dinX - 0.24, aptFloorY + 0.785, dinZ, { redWax: true, candleH: 0.14 });
          addFruitBowl(aptPlacer, propMats, dinX + 0.26, aptFloorY + 0.785, dinZ, 0.88);
          addPlaceSetting(aptPlacer, propMats, dinX, aptFloorY + 0.777, dinZ - 0.28);
          addPlaceSetting(aptPlacer, propMats, dinX, aptFloorY + 0.777, dinZ + 0.28);
          for (const lx of [-0.55, 0.55] as const) {
            for (const lz of [-0.34, 0.34] as const) {
              pushIntBox(0.06, 0.72, 0.06, dinX + lx, aptFloorY + 0.36, dinZ + lz, shopShelfWoodMat, 2);
            }
          }
          for (const cSgn of [-1, 1] as const) {
            const czC = dinZ + cSgn * 0.64;
            pushIntBox(0.44, 0.06, 0.44, dinX, aptFloorY + 0.44, czC, shopShelfWoodMat, 2, 0, 0, 0, true);
            pushIntBox(0.44, 0.46, 0.06, dinX, aptFloorY + 0.70, czC + cSgn * 0.19, shopShelfWoodMat, 2, 0, 0, 0, true);
          }
          colliders.push(
            localBoxToWorldAABB(cx, cz, rotSteps, dinX, dinZ, 0.72, 0.92, aptFloorY + 1.0, aptFloorY - 0.1)
          );

          // Hanging warm ceiling pendant in upstairs apartment + dim atmospheric shadow-casting interior cone light!
          const aptLampZ = row.zCenter + outZ * 0.20;
          pushIntBox(0.035, 0.48, 0.035, sx, aptCeilY - 0.26, aptLampZ, mats.agedBrass, 2);
          pushIntBox(0.24, 0.18, 0.24, sx, aptCeilY - 0.54, aptLampZ, shopBulbMat, 2);
          interiorLightSpecs.push({
            x: sx,
            y: aptCeilY - 0.58,
            z: aptLampZ,
            dx: -feDir * 0.12,
            dy: -0.95,
            dz: outZ * 0.28,
            innerDeg: 34,
            outerDeg: 74,
            range: 13.0,
            color: 0xffa64d,
            intensity: 0.26,
          });
        });

        // Walkable upstairs apartment floor slab
        shopFloors.push({
          minX: sx - shopW * 0.5 + 0.16,
          maxX: sx + shopW * 0.5 - 0.16,
          minZ: row.zCenter - shopD * 0.5 + 0.16,
          maxZ: row.zCenter + shopD * 0.5 - 0.16,
          y: aptFloorY,
        });

        // 5. Open Rear Service Alley Door + Flush Threshold + Angled Rain Awning
        pushBox(0.10, rearDoorTopY - shopFloorY, wallT + 0.08, sx - rearDoorHalf - 0.04, (shopFloorY + rearDoorTopY) * 0.5, rearWallMidZ, mats.rustedIron, 3);
        pushBox(0.10, rearDoorTopY - shopFloorY, wallT + 0.08, sx + rearDoorHalf + 0.04, (shopFloorY + rearDoorTopY) * 0.5, rearWallMidZ, mats.rustedIron, 3);
        pushBox(rearDoorHalf * 2 + 0.18, 0.10, wallT + 0.08, sx, rearDoorTopY + 0.03, rearWallMidZ, mats.rustedIron, 3);
        pushBox(rearDoorHalf * 2, 0.03, wallT + 0.06, sx, shopFloorY - 0.015, rearWallMidZ, mats.sootConcrete, 2);
        const stepZ = rearWallZ + inZ * 0.30;
        if (!isNearMonoLeg(sx, stepZ, 2.0, 1.8)) {
          pushBox(1.52, 0.04, 0.56, sx, ALLEY_TOP_Y - 0.01, stepZ, mats.sootConcrete, 4);
        }
        pushBox(1.64, 0.06, 0.68, sx, 2.68, rearWallZ + inZ * 0.36, mats.rustedIron, 4, inZ * 0.26);
        for (const side of [-1, 1] as const) {
          pushRainSpout(
            rainSpouts,
            cx,
            cz,
            rotSteps,
            sx + side * 0.80,
            2.58,
            rearWallZ + inZ * 0.68,
            0.14,
            side * 0.4,
            inZ,
            'overhang'
          );
        }

        // 5B. Walkable Back-Alley Wrought-Iron Fire Escape Balcony & Stairs (ALLEY_TOP_Y -> aptFloorY = 3.95!)
        // 1.52m projection gives 1.46m clear collider-to-collider chute width (player diameter = 1.10m -> zero snagging!)
        const feDepth = 1.52;
        const feOuterZ = rearWallZ + inZ * feDepth;
        const feMidZ = rearWallZ + inZ * (feDepth * 0.5);
        const balX0 = sx - feDir * 0.45;
        const balX1 = sx + feDir * 1.55;
        const balW = 2.00;
        const balMidX = feDoorX; // (balX0 + balX1) * 0.5 = sx + feDir * 0.55

        // 2nd-floor iron balcony deck + diagonal steel wall brackets + wrought-iron safety railings
        pushBox(balW, 0.08, feDepth, balMidX, aptFloorY - 0.04, feMidZ, mats.rustedIron, 4);
        pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, balMidX, aptFloorY - 0.04, feMidZ, balW, 0.08, feDepth);
        for (const bOff of [-0.78, 0.78] as const) {
          pushBox(0.07, 0.07, 1.56, balMidX + bOff, aptFloorY - 0.58, feMidZ - inZ * 0.06, mats.rustedIron, 3, -inZ * 0.74);
        }
        // Outer alley-facing balcony rail & balusters + closed -feDir end rail (open +feDir end meets top of stairs!)
        const balRailZ = feOuterZ - inZ * 0.03;
        pushBox(balW + 0.04, 0.06, 0.06, balMidX, aptFloorY + 0.96, balRailZ, mats.rustedIron, 3);
        pushBox(balW + 0.04, 0.045, 0.045, balMidX, aptFloorY + 0.48, balRailZ, mats.rustedIron, 3);
        for (let bi = 0; bi <= 5; bi++) {
          const bxP = THREE.MathUtils.lerp(balX0 + feDir * 0.04, balX1 - feDir * 0.04, bi / 5);
          pushBox(0.045, 0.96, 0.045, bxP, aptFloorY + 0.48, balRailZ, mats.rustedIron, 2);
        }
        const balEndX = balX0 + feDir * 0.03;
        pushBox(0.06, 0.06, feDepth, balEndX, aptFloorY + 0.96, feMidZ, mats.rustedIron, 3);
        pushBox(0.045, 0.045, feDepth, balEndX, aptFloorY + 0.48, feMidZ, mats.rustedIron, 3);
        pushBox(0.045, 0.96, 0.045, balEndX, aptFloorY + 0.48, feMidZ, mats.rustedIron, 2);
        colliders.push(
          localBoxToWorldAABB(cx, cz, rotSteps, balMidX, balRailZ, balW * 0.5 + 0.02, 0.03, aptFloorY + 1.35, aptFloorY - 0.1),
          localBoxToWorldAABB(cx, cz, rotSteps, balEndX, feMidZ, 0.03, feDepth * 0.5, aptFloorY + 1.35, aptFloorY - 0.1)
        );
        shopFloors.push({
          minX: Math.min(balX0, balX1) - 0.06,
          maxX: Math.max(balX0, balX1) + 0.06,
          minZ: Math.min(rearWallZ - inZ * 0.44, feOuterZ),
          maxZ: Math.max(rearWallZ - inZ * 0.44, feOuterZ),
          y: aptFloorY,
        });

        // Walkable inclined wrought-iron fire escape stair flight (xBot = sx + feDir*4.95 -> xTop = balX1 = sx + feDir*1.55)
        const feTopX = balX1;
        const feBotX = sx + feDir * 4.95;
        const feRun = Math.abs(feBotX - feTopX); // 3.40m
        const feRise = aptFloorY - ALLEY_TOP_Y; // 3.784m
        const feLen = Math.hypot(feRun, feRise);
        const feAng = Math.atan2(feRise, feRun);
        const feRotZ = -feDir * feAng;
        const feMidX = (feBotX + feTopX) * 0.5;
        const feMidY = (ALLEY_TOP_Y + aptFloorY) * 0.5;

        // Twin inclined steel channel stringers (inner wall-side & outer alley-side) + shadow casters
        for (const szOff of [0.08, feDepth - 0.05] as const) {
          const sz = rearWallZ + inZ * szOff;
          pushBox(feLen, 0.16, 0.06, feMidX, feMidY - 0.08, sz, mats.rustedIron, 4, 0, 0, feRotZ);
          pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, feMidX, feMidY - 0.08, sz, feLen, 0.16, 0.06, 0, 0, feRotZ);
        }
        // 14 open-riser horizontal iron stair treads
        const feSteps = 14;
        for (let si = 0; si < feSteps; si++) {
          const st = (si + 0.5) / feSteps;
          const tx = THREE.MathUtils.lerp(feBotX, feTopX, st);
          const ty = THREE.MathUtils.lerp(ALLEY_TOP_Y, aptFloorY, st);
          pushBox(0.26, 0.045, feDepth - 0.12, tx, ty - 0.022, feMidZ, mats.rustedIron, 2);
        }
        // Sloped outer iron handrail + 5 balusters + 2 grounded vertical support stanchions
        pushBox(feLen, 0.055, 0.055, feMidX, feMidY + 0.94, balRailZ, mats.rustedIron, 4, 0, 0, feRotZ);
        pushBox(feLen, 0.04, 0.04, feMidX, feMidY + 0.48, balRailZ, mats.rustedIron, 4, 0, 0, feRotZ);
        for (let pi = 0; pi <= 4; pi++) {
          const pt = pi / 4;
          const pxS = THREE.MathUtils.lerp(feBotX - feDir * 0.08, feTopX + feDir * 0.06, pt);
          const pyS = THREE.MathUtils.lerp(ALLEY_TOP_Y, aptFloorY, pt);
          pushBox(0.045, 0.94, 0.045, pxS, pyS + 0.46, balRailZ, mats.rustedIron, 2);
          if (pi === 2 || pi === 4) {
            const legH = Math.max(0.2, pyS - 0.12 - ALLEY_TOP_Y);
            pushBox(0.075, legH, 0.075, pxS, ALLEY_TOP_Y + legH * 0.5, balRailZ, mats.rustedIron, 3);
            pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, pxS, ALLEY_TOP_Y + legH * 0.5, balRailZ, 0.075, legH, 0.075);
          }
        }
        // Slim outer stair handrail collider along upper 66% of flight (leaving bottom 1.15m entry completely open from end & alley side!)
        const colBotX = feBotX - feDir * 1.15;
        colliders.push(
          localBoxToWorldAABB(
            cx,
            cz,
            rotSteps,
            (colBotX + feTopX) * 0.5,
            balRailZ,
            Math.abs(colBotX - feTopX) * 0.5,
            0.03,
            aptFloorY + 1.35,
            ALLEY_TOP_Y - 0.1
          )
        );
        shopStairs.push({
          minX: Math.min(feBotX, feTopX),
          maxX: Math.max(feBotX, feTopX),
          minZ: Math.min(rearWallZ, feOuterZ),
          maxZ: Math.max(rearWallZ, feOuterZ),
          axis: 'x',
          dir: feDir === 1 ? -1 : 1,
          yLow: ALLEY_TOP_Y,
          yHigh: aptFloorY,
        });
        // Register alley clearance zones so crates & oil drums never block back doors or fire escape stair feet!
        alleyClearZones.push(
          { x: sx, z: rearWallZ + inZ * 1.10, padX: 1.55, padZ: 1.85 },
          { x: feMidX, z: rearWallZ + inZ * 1.10, padX: feRun * 0.5 + 1.25, padZ: 1.85 }
        );

        // Outer corners of end-of-row storefront buildings
        if (bayIdx === 0 || bayIdx === bayXs.length - 1) {
          const endSide = bayIdx === 0 ? -1 : 1;
          pushRainSpout(
            rainSpouts,
            cx,
            cz,
            rotSteps,
            sx + endSide * (shopW * 0.5 + 0.04),
            bodyTopY - 0.12,
            frontWallZ + outZ * 0.18,
            0.14,
            endSide,
            outZ,
            'building'
          );
          pushRainSpout(
            rainSpouts,
            cx,
            cz,
            rotSteps,
            sx + endSide * (shopW * 0.5 + 0.04),
            bodyTopY - 0.12,
            rearWallZ + inZ * 0.18,
            0.14,
            endSide,
            inZ,
            'building'
          );
        }

        skyObstacles.push(
          localBoxToWorldAABB(cx, cz, rotSteps, sx, row.zCenter, shopW * 0.5 + 0.4, shopD * 0.5 + 0.4, bodyTopY + 0.9)
        );
        if (hasChimney) {
          pushStaticBoxCaster(
            staticCasters,
            cx,
            cz,
            rotSteps,
            chimX,
            (roofTopY + chimTopY) * 0.5,
            chimZ,
            0.96,
            chimTopY - roofTopY,
            0.96
          );
        }
      }
    }

    // End-wall upper windows for architectural completeness (outer block ends & subway recess end)
    for (const row of rowSpecs) {
      const xMinEnd = hasSubway && row.outZ < 0 ? -0.03 : 21.57;
      for (const endX of [-21.57, xMinEnd]) {
        const endNormSign = endX < 0 ? -1 : 1;
        const rotY = endNormSign > 0 ? Math.PI / 2 : -Math.PI / 2;
        for (const wzOffset of [-2.8, 2.8]) {
          pushWin(endX + endNormSign * 0.05, 5.9, row.zCenter + wzOffset, rotY, 0.92, 0.72, true);
        }
      }
    }

    // 6. Storefront Back Alley Roadway, Active Delivery Truck Bay, 1920s Freight Trucks, Dockyard Crates, Oil Drums & Bollards
    const hasAlleyArtifact = rng() > 0.48;
    const drivingBay = getStorefrontYardBay(seed, bx, bz);
    const alleyArtX = hasAlleyArtifact && drivingBay && drivingBay.mouthSign < 0 ? 15.5 : -15.5;
    const overlapsDrivingBay = (lx: number, lz: number, padX = 0, padZ = 0): boolean => {
      if (!drivingBay) return false;
      return (
        lx + padX > drivingBay.localClearMinX &&
        lx - padX < drivingBay.localClearMaxX &&
        lz + padZ > drivingBay.localClearMinZ &&
        lz - padZ < drivingBay.localClearMaxZ
      );
    };
    const overlapsAlleyClearZone = (lx: number, lz: number, padX = 0, padZ = 0): boolean =>
      alleyClearZones.some(
        (z) => Math.abs(lx - z.x) < z.padX + padX && Math.abs(lz - z.z) < z.padZ + padZ
      );

    pushBox(42.6, 0.036, 10.6, 0, ALLEY_TOP_Y - 0.018, 0, mats.asphalt, 12);
    if (drivingBay) {
      // Curb-cut apron bridging street mouth to alley slab (top 0.156, bottom 0.130 -> zero coplanars)
      pushBox(
        drivingBay.localApronW,
        0.026,
        drivingBay.localApronD,
        drivingBay.localApronX,
        0.143,
        drivingBay.localApronZ,
        mats.asphalt,
        10
      );
    }

    const DEAD_WHEEL_MASKS: Array<[boolean, boolean, boolean, boolean]> = [
      [false, false, false, false],
      [false, false, false, true],
      [true, true, false, false],
      [false, false, true, true],
      [false, true, true, false],
    ];

    interface PlannedAlleyTruck {
      tx: number;
      tz: number;
      rotY: number;
      halfSpanX: number;
      halfSpanZ: number;
      colorIdx: number;
      isDead: boolean;
      isVan: boolean;
      wheelMask: [boolean, boolean, boolean, boolean];
      withCargo: boolean;
      idSuffix: string;
    }

    const plannedTrucks: PlannedAlleyTruck[] = [];
    const tryPlanTruck = (
      desiredX: number,
      desiredZ: number,
      rotY: number,
      slotIdx: number
    ): boolean => {
      const absCos = Math.abs(Math.cos(rotY));
      const absSin = Math.abs(Math.sin(rotY));
      const halfSpanX = absSin * 3.35 + absCos * 1.56;
      const halfSpanZ = absCos * 3.35 + absSin * 1.56;
      const tx = THREE.MathUtils.clamp(desiredX, -20.8 + halfSpanX, 20.8 - halfSpanX);
      // Keep parked alley trucks strictly inside |z| <= 3.95 so widened 1.52m fire escape stairs & back doors stay clear!
      const tz = THREE.MathUtils.clamp(desiredZ, -3.95 + halfSpanZ, 3.95 - halfSpanZ);

      if (overlapsDrivingBay(tx, tz, halfSpanX + 0.55, halfSpanZ + 0.45)) return false;
      if (isNearMonoLeg(tx, tz, halfSpanX + 1.65, halfSpanZ + 1.65)) return false;
      if (hasAlleyArtifact && Math.hypot(tx - alleyArtX, tz) < halfSpanX + 2.2) return false;
      for (let i = 0; i < plannedTrucks.length; i++) {
        const pt = plannedTrucks[i];
        if (
          Math.abs(tx - pt.tx) < halfSpanX + pt.halfSpanX + 2.0 &&
          Math.abs(tz - pt.tz) < halfSpanZ + pt.halfSpanZ + 1.15
        ) {
          return false;
        }
      }

      const th = hashCoords(seed, bx, bz, 937 + slotIdx * 41);
      const colorIdx = th % 8;
      const isDead = ((th >>> 3) % 100) < 30;
      const wheelMask: [boolean, boolean, boolean, boolean] = isDead
        ? DEAD_WHEEL_MASKS[(th >>> 10) % DEAD_WHEEL_MASKS.length]
        : [true, true, true, true];
      const withCargo = !isDead && ((th >>> 13) % 100) < 86;
      const isVan = ((th >>> 15) % 3) === 0;

      plannedTrucks.push({
        tx,
        tz,
        rotY,
        halfSpanX,
        halfSpanZ,
        colorIdx,
        isDead,
        isVan,
        wheelMask,
        withCargo,
        idSuffix: `alley_trk_${slotIdx}`,
      });

      if (isDead) {
        const fwdX = Math.sin(rotY);
        const fwdZ = Math.cos(rotY);
        const sideX = tx + Math.cos(rotY) * 1.98 + fwdX * 0.65;
        const sideZ = tz - Math.sin(rotY) * 1.98 + fwdZ * 0.65;
        if (
          Math.abs(sideX) <= 20.0 &&
          Math.abs(sideZ) <= 4.3 &&
          !overlapsDrivingBay(sideX, sideZ, 0.9, 0.9) &&
          !overlapsAlleyClearZone(sideX, sideZ, 0.6, 0.6) &&
          !isNearMonoLeg(sideX, sideZ, 1.8, 1.8) &&
          (!hasAlleyArtifact || Math.hypot(sideX - alleyArtX, sideZ) > 2.2)
        ) {
          pushBox(0.38, 0.2, 0.24, sideX, ALLEY_TOP_Y + 0.106, sideZ, mats.sootConcrete, 2, 0, rotY + 0.55);
          pushStaticBoxCaster(
            staticCasters,
            cx,
            cz,
            rotSteps,
            sideX,
            ALLEY_TOP_Y + 0.106,
            sideZ,
            0.38,
            0.2,
            0.24,
            0,
            rotY + 0.55,
            0
          );
          pushBox(0.68, 0.08, 0.2, sideX + 0.58, ALLEY_TOP_Y + 0.046, sideZ - 0.34, mats.weatheredWood, 3, 0, rotY - 0.4);
        }
      }
      return true;
    };

    const truckHash = hashCoords(seed, bx, bz, 977);
    const eastFlankSide: -1 | 1 = (truckHash & 1) === 0 ? -1 : 1;
    const eastFacingSign: -1 | 1 = ((truckHash >>> 1) & 1) === 0 ? 1 : -1;
    const yawJitter = (((truckHash >>> 8) % 21) - 10) * 0.014;
    if (drivingBay) {
      const nonBayDir = -drivingBay.mouthSign;
      const primaryX = hasAlleyArtifact
        ? nonBayDir * 9.8
        : nonBayDir * (10.6 + ((truckHash >>> 2) % 45) * 0.1);
      // Point toward the alley interior (opposite nonBayDir) so live headlamps always illuminate alley crates & walls
      const inwardFacingSign = -nonBayDir;
      const primaryRotY = inwardFacingSign * Math.PI * 0.5 + yawJitter;
      tryPlanTruck(primaryX, eastFlankSide * 2.65, primaryRotY, 0);
      if (((truckHash >>> 13) % 100) < 62) {
        const westSide: -1 | 1 = (-eastFlankSide) as -1 | 1;
        const westRotY =
          inwardFacingSign * Math.PI * 0.5 + (((truckHash >>> 16) % 21) - 10) * 0.015;
        if (!tryPlanTruck(nonBayDir * (10.2 + ((truckHash >>> 21) % 16) * 0.1), westSide * 2.65, westRotY, 1)) {
          tryPlanTruck(nonBayDir * 1.4, westSide * 2.75, westRotY, 1);
        }
      }
    } else {
      const eastX = 10.6 + ((truckHash >>> 2) % 50) * 0.1;
      const eastRotY = eastFacingSign * Math.PI * 0.5 + yawJitter;
      tryPlanTruck(eastX, eastFlankSide * 2.25, eastRotY, 0);

      // Optional 2nd alley truck on west/center flank (opposite Z side)
      if (((truckHash >>> 13) % 100) < 62) {
        const westSide: -1 | 1 = (-eastFlankSide) as -1 | 1;
        const westFacing: -1 | 1 = ((truckHash >>> 14) & 1) === 0 ? 1 : -1;
        const westRotY = westFacing * Math.PI * 0.5 + (((truckHash >>> 16) % 21) - 10) * 0.015;
        if (!hasAlleyArtifact) {
          const westX = -15.6 + ((truckHash >>> 21) % 36) * 0.12;
          tryPlanTruck(westX, westSide * 2.25, westRotY, 1);
        } else {
          const midWestX = -10.2 + ((truckHash >>> 21) % 14) * 0.08;
          tryPlanTruck(midWestX, westSide * 2.3, westRotY, 1);
        }
      }
    }

    if (plannedTrucks.length === 0) {
      const nonBayDir = drivingBay ? -drivingBay.mouthSign : 1;
      if (!tryPlanTruck(nonBayDir * 10.2, 2.7, -Math.PI * 0.5, 0)) {
        tryPlanTruck(nonBayDir * 12.5, -2.7, Math.PI * 0.5, 0);
      }
    }

    // Haphazard Dockyard-Style Shipping Crate Stacks, Wooden Pallets, Oil Drums & Bollards
    const crateCandidateSpots: Array<[number, number]> = [];
    for (const cxSpot of [-18.8, -10.8, -2.4, 2.4, 10.8, 18.8]) {
      for (const czSpot of [-3.95, 3.95]) {
        crateCandidateSpots.push([cxSpot, czSpot]);
      }
    }
    const spotOffset = hashCoords(seed, bx, bz, 757) % crateCandidateSpots.length;
    const placedClusters: Array<[number, number]> = [];
    const targetClusters = 4 + (hashCoords(seed, bx, bz, 769) % 2); // 4-5 clusters desired

    for (let si = 0; si < crateCandidateSpots.length && placedClusters.length < targetClusters; si++) {
      const [baseCx, baseCz] = crateCandidateSpots[(si + spotOffset) % crateCandidateSpots.length];
      const wallDir: -1 | 1 = baseCz > 0 ? 1 : -1;
      const jx = THREE.MathUtils.clamp(baseCx + (rng() - 0.5) * 0.75, -19.4, 19.4);
      const jz = wallDir * (3.85 + (rng() - 0.5) * 0.16);

      if (hasSubway && jx > -1.0 && jz < 0) continue;
      if (isNearMonoLeg(jx, jz, 2.75, 2.55)) continue;
      if (overlapsAlleyClearZone(jx, jz, 0.95, 0.75)) continue;
      if (hasAlleyArtifact && Math.hypot(jx - alleyArtX, jz) < 3.2) continue;

      const clearOfTrucks = plannedTrucks.every(
        (t) =>
          Math.abs(jx - t.tx) >= t.halfSpanX + 1.85 ||
          Math.abs(jz - t.tz) >= t.halfSpanZ + 1.75
      );
      if (!clearOfTrucks) continue;
      if (placedClusters.some(([px, pz]) => Math.hypot(jx - px, jz - pz) < 4.2)) continue;

      placedClusters.push([jx, jz]);

      // Optional weathered wooden pallet underneath stack
      let stackBaseY = ALLEY_TOP_Y + 0.006;
      if (rng() > 0.32) {
        const pYaw = (rng() - 0.5) * 0.34;
        pushBox(2.2, 0.12, 1.6, jx, ALLEY_TOP_Y + 0.064, jz + wallDir * 0.08, mats.weatheredWood, 3, 0, pYaw);
        pushStaticBoxCaster(
          staticCasters,
          cx,
          cz,
          rotSteps,
          jx,
          ALLEY_TOP_Y + 0.064,
          jz + wallDir * 0.08,
          2.2,
          0.12,
          1.6,
          0,
          pYaw,
          0
        );
        stackBaseY = ALLEY_TOP_Y + 0.13;
      }

      // Base tier: 2-3 strictly separated shipping crates leaning toward the rear wall
      const baseCrates: Array<{ x: number; z: number; w: number; h: number; d: number; topY: number; yaw: number }> = [];
      const baseCount = 2 + Math.floor(rng() * 2);
      const baseOffsets: Array<[number, number]> = [
        [-0.94, -wallDir * 0.24],
        [0.94, wallDir * 0.12],
        [0.02, wallDir * 0.72],
      ];
      for (let b = 0; b < baseCount; b++) {
        const [ox, oz] = baseOffsets[b];
        const cw = 0.72 + rng() * 0.2;
        const ch = 0.68 + b * 0.17 + rng() * 0.08;
        const cd = 0.68 + rng() * 0.2;
        const crx = THREE.MathUtils.clamp(jx + ox + (rng() - 0.5) * 0.1, -20.2, 20.2);
        const crz = THREE.MathUtils.clamp(jz + oz + (rng() - 0.5) * 0.08, -4.55, 4.55);
        if (Math.abs(crz) < 2.65) continue;
        if (overlapsAlleyClearZone(crx, crz, 0.55, 0.55)) continue;
        if (baseCrates.some((prev) => Math.hypot(crx - prev.x, crz - prev.z) < 1.34)) continue;

        const cYaw = (rng() - 0.5) * 0.58;
        const matPick = rng() < 0.72 ? mats.crateWood : rng() < 0.88 ? mats.mahoganyWood : mats.weatheredWood;
        pushBox(cw, ch, cd, crx, stackBaseY + ch * 0.5, crz, matPick, 2, 0, cYaw);
        pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, crx, stackBaseY + ch * 0.5, crz, cw, ch, cd, 0, cYaw, 0);
        const absC = Math.abs(Math.cos(cYaw));
        const absS = Math.abs(Math.sin(cYaw));
        colliders.push(
          localBoxToWorldAABB(
            cx,
            cz,
            rotSteps,
            crx,
            crz,
            absC * cw * 0.5 + absS * cd * 0.5 + 0.06,
            absS * cw * 0.5 + absC * cd * 0.5 + 0.06,
            stackBaseY + ch + 0.4
          )
        );
        baseCrates.push({ x: crx, z: crz, w: cw, h: ch, d: cd, topY: stackBaseY + ch, yaw: cYaw });
      }

      // 2nd tier: 1-2 smaller skewed crates stacked safely on top
      const tier2Crates: Array<{ x: number; z: number; w: number; d: number; topY: number; yaw: number }> = [];
      const tier2Count = Math.min(baseCrates.length, 1 + Math.floor(rng() * 2));
      for (let t2 = 0; t2 < tier2Count; t2++) {
        const base = baseCrates[t2];
        const cw2 = base.w * (0.58 + rng() * 0.14);
        const ch2 = 0.48 + rng() * 0.18;
        const cd2 = base.d * (0.58 + rng() * 0.14);
        const y2 = base.topY + 0.008;
        const yaw2 = base.yaw + (t2 % 2 === 0 ? 1 : -1) * (0.32 + rng() * 0.4);
        const mat2 = rng() < 0.7 ? mats.crateWood : mats.mahoganyWood;
        pushBox(cw2, ch2, cd2, base.x, y2 + ch2 * 0.5, base.z, mat2, 2, 0, yaw2);
        pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, base.x, y2 + ch2 * 0.5, base.z, cw2, ch2, cd2, 0, yaw2, 0);
        tier2Crates.push({ x: base.x, z: base.z, w: cw2, d: cd2, topY: y2 + ch2, yaw: yaw2 });
      }

      // Optional 3rd-tier crown crate
      if (tier2Crates.length > 0 && rng() > 0.5) {
        const sup = tier2Crates[0];
        const cw3 = Math.max(0.36, sup.w * 0.62);
        const ch3 = 0.36 + rng() * 0.12;
        const cd3 = Math.max(0.36, sup.d * 0.62);
        const y3 = sup.topY + 0.008;
        const yaw3 = sup.yaw + 0.52;
        pushBox(cw3, ch3, cd3, sup.x, y3 + ch3 * 0.5, sup.z, mats.crateWood, 2, 0, yaw3);
        pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, sup.x, y3 + ch3 * 0.5, sup.z, cw3, ch3, cd3, 0, yaw3, 0);
      }

      // Dockyard oil drums beside ~55% of clusters (strictly outside crates & clear of trucks, doors & fire escapes!)
      if (rng() < 0.55) {
        const drumDir = jx > 0 ? -1 : 1;
        const isDrumSpotClear = (dx: number, dz: number): boolean =>
          Math.abs(dx) <= 19.8 &&
          Math.abs(dz) <= 4.5 &&
          !overlapsDrivingBay(dx, dz, 0.85, 0.85) &&
          !overlapsAlleyClearZone(dx, dz, 0.55, 0.55) &&
          !isNearMonoLeg(dx, dz, 2.0, 2.0) &&
          (!hasAlleyArtifact || Math.hypot(dx - alleyArtX, dz) > 2.4) &&
          baseCrates.every((c) => Math.hypot(dx - c.x, dz - c.z) >= 1.1) &&
          plannedTrucks.every(
            (t) => Math.abs(dx - t.tx) >= t.halfSpanX + 1.1 || Math.abs(dz - t.tz) >= t.halfSpanZ + 1.1
          );
        const drumX = jx + drumDir * 1.96;
        const drumZ = jz + wallDir * 0.25;
        if (isDrumSpotClear(drumX, drumZ)) {
          pushCylinder(0.31, 0.31, 0.86, 10, drumX, ALLEY_TOP_Y - 0.01 + 0.43, drumZ, mats.rustedIron);
          pushStaticPrismCaster(staticCasters, oilDrumOccluder, cx, cz, rotSteps, drumX, ALLEY_TOP_Y + 0.42, drumZ);
          colliders.push(localBoxToWorldAABB(cx, cz, rotSteps, drumX, drumZ, 0.36, 0.36, ALLEY_TOP_Y + 1.0));

          const drum2X = drumX + drumDir * 0.74;
          const drum2Z = drumZ - wallDir * 0.14;
          if (isDrumSpotClear(drum2X, drum2Z)) {
            pushCylinder(0.3, 0.3, 0.94, 10, drum2X, ALLEY_TOP_Y - 0.01 + 0.47, drum2Z, mats.verdigrisCopper);
            pushStaticPrismCaster(staticCasters, oilDrumOccluder, cx, cz, rotSteps, drum2X, ALLEY_TOP_Y + 0.46, drum2Z);
            colliders.push(localBoxToWorldAABB(cx, cz, rotSteps, drum2X, drum2Z, 0.35, 0.35, ALLEY_TOP_Y + 1.0));
          }
        }
      }
    }

    // Weathered timber bollards framing alley ends
    for (const [bxB, bzB] of [
      [-20.5, -4.85],
      [-20.5, 4.85],
      [20.5, -4.85],
      [20.5, 4.85],
    ] as const) {
      if (hasSubway && bxB > -1 && bzB < 0) continue;
      if (overlapsDrivingBay(bxB, bzB, 0.45, 0.45)) continue;
      if (isNearMonoLeg(bxB, bzB, 1.8, 1.8)) continue;
      if (
        plannedTrucks.some(
          (t) => Math.abs(bxB - t.tx) < t.halfSpanX + 0.9 && Math.abs(bzB - t.tz) < t.halfSpanZ + 0.9
        )
      ) {
        continue;
      }
      pushCylinder(0.14, 0.16, 0.95, 8, bxB, ALLEY_TOP_Y - 0.01 + 0.475, bzB, mats.weatheredWood);
      pushStaticPrismCaster(staticCasters, bollardOccluder, cx, cz, rotSteps, bxB, ALLEY_TOP_Y + 0.465, bzB);
      colliders.push(localBoxToWorldAABB(cx, cz, rotSteps, bxB, bzB, 0.22, 0.22, ALLEY_TOP_Y + 1.05));
    }

    const bakedParts = bakeGroupToParts(extGroup, (g) => g);
    for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();
    for (let i = 0; i < bakedParts.length; i++) {
      const part = bakedParts[i];
      const isTransparent = !Array.isArray(part.mat) && Boolean(part.mat.transparent);
      const m = new THREE.Mesh(part.geo, part.mat);
      m.castShadow = !isSoftwareGl && !isTransparent;
      m.receiveShadow = !isTransparent;
      localRotGroup.add(m);
    }

    const bakedIntParts = bakeGroupToParts(intGroup, (g) => g);
    for (let i = 0; i < intTmpGeos.length; i++) intTmpGeos[i].dispose();
    for (let i = 0; i < bakedIntParts.length; i++) {
      const m = new THREE.Mesh(bakedIntParts[i].geo, bakedIntParts[i].mat);
      m.castShadow = false;
      m.receiveShadow = true;
      localIntRotGroup.add(m);
    }

    flushWindowBatch(localRotGroup, windowBatch);

    // Place 1920s freight trucks directly in localRotGroup (preserving shared geometries & casters)
    const parkedTruckInfos: Array<{
      idSuffix: string;
      x: number;
      z: number;
      baseY: number;
      rotY: number;
      headY: number;
      headZ: number;
      casterStart: number;
      casterEnd: number;
    }> = [];
    for (let ti = 0; ti < plannedTrucks.length; ti++) {
      const pt = plannedTrucks[ti];
      const vehicleOpts = {
        variantIdx: pt.colorIdx,
        withCargo: pt.withCargo,
        isDead: pt.isDead,
        wheelMask: pt.wheelMask,
      };
      const truck = pt.isVan
        ? build1930sCargoVan(mats, vehicleOpts)
        : build1920sTruck(mats, vehicleOpts);
      truck.position.set(pt.tx, ALLEY_TOP_Y, pt.tz);
      truck.rotation.y = pt.rotY;
      localRotGroup.add(truck);

      const casterStart = staticCasters.length;
      if (pt.isVan) {
        push1930sCargoVanCasters(staticCasters, cx, cz, rotSteps, pt.tx, pt.tz, pt.rotY, ALLEY_TOP_Y);
      } else {
        push1920sTruckCasters(staticCasters, cx, cz, rotSteps, pt.tx, pt.tz, pt.rotY, ALLEY_TOP_Y);
      }
      const casterEnd = staticCasters.length;

      const fwdX = Math.sin(pt.rotY);
      const fwdZ = Math.cos(pt.rotY);
      for (const offset of [-2.05, 0.0, 2.05]) {
        colliders.push(
          localBoxToWorldAABB(
            cx,
            cz,
            rotSteps,
            pt.tx + fwdX * offset,
            pt.tz + fwdZ * offset,
            1.32,
            1.32,
            ALLEY_TOP_Y + 2.88
          )
        );
      }

      if (!pt.isDead) {
        parkedTruckInfos.push({
          idSuffix: pt.idSuffix,
          x: pt.tx,
          z: pt.tz,
          baseY: ALLEY_TOP_Y,
          rotY: pt.rotY,
          headY: pt.isVan ? VAN_HEADLIGHT_Y : 1.3,
          headZ: pt.isVan ? VAN_HEADLIGHT_Z : 3.06,
          casterStart,
          casterEnd,
        });
        pushLightAnchor(
          lightAnchors,
          cx,
          cz,
          rotSteps,
          pt.tx + fwdX * 4.8,
          1.5,
          pt.tz + fwdZ * 4.8,
          0xffe1a6,
          9,
          13,
          1.7,
          rng() * Math.PI * 2,
          false
        );
      }
    }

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

    // Place optional alley artifact far from central u=0 monorail bent (seated cleanly on alley roadway slab)
    if (hasAlleyArtifact) {
      const artifactPosX = alleyArtX;
      const artIndex = hashCoords(seed, bx, bz, 61) % HISTORICAL_ARTIFACTS.length;
      const template = HISTORICAL_ARTIFACTS[artIndex];
      const [wax, waz] = localToWorldXZ(artifactPosX, 0, cx, cz, rotSteps);
      const builtArt = buildArtifactProp(
        template,
        `${key}_art0`,
        key,
        `${district} Storefronts`,
        new THREE.Vector3(wax, ALLEY_TOP_Y, waz),
        true,
        false,
        lightAnchors
      );
      builtArt.group.position.set(artifactPosX, ALLEY_TOP_Y, 0);
      localRotGroup.add(builtArt.group);
      artifacts.push(builtArt.artifact);
      pushStaticPrismCaster(staticCasters, pedestalOccluder, cx, cz, rotSteps, artifactPosX, ALLEY_TOP_Y + 0.43, 0);
    }

    // Evening pedestrians along sidewalks (3 in Downtown, 1 Midtown person per block in Midtown)
    const isMidtownBlock = getCityZone(bx, bz) === 'midtown';
    const rawCrowd = [
      { x: -11.5, z: 22.3, y: 0.14, rotY: 0.35 + rng() * 0.8, withLetter: !isMidtownBlock },
      { x: 10.5, z: 22.4, y: 0.14, rotY: -2.4 + rng() * 0.6, withLetter: false },
      { x: -12.8, z: -22.3, y: 0.14, rotY: 1.7 + rng() * 0.7, withLetter: !isMidtownBlock && rng() > 0.45 },
    ];
    const filteredCrowd = hasSouthSubwayEntry
      ? rawCrowd.filter((spot) => {
          const [wlx, wlz] = localToWorldXZ(spot.x, spot.z, 0, 0, rotSteps);
          return !(wlx >= 6.8 && wlx <= 19.6 && wlz >= -25.4 && wlz <= -19.4);
        })
      : rawCrowd;
    const orderedCrowd = isMidtownBlock && filteredCrowd.length > 1
      ? (() => {
          const start = Math.abs(hashCoords(seed, bx, bz, 823)) % filteredCrowd.length;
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

    if (hasSubway) {
      pushSubwaySurfaceCasters(staticCasters, cx, cz, rotSteps);
    } else if (hasSouthSubwayEntry) {
      pushSouthSubwaySurfaceCasters(staticCasters, cx, cz);
    }
    const staticShadow = finalizeBlockShadowMesh(staticCasters);
    const surfaceOccluders = staticCasters.map(buildStaticOccluderRecord);

    const carHeadlights: StaticCarHeadlightRig[] = [];
    for (let i = 0; i < parkedTruckInfos.length; i++) {
      const info = parkedTruckInfos[i];
      const pitchDown = 0.065;
      const horiz = Math.cos(pitchDown);
      const dirVec = localDirToWorld(
        Math.sin(info.rotY) * horiz,
        -Math.sin(pitchDown),
        Math.cos(info.rotY) * horiz,
        rotSteps
      );
      const localHeadX = info.x + Math.sin(info.rotY) * info.headZ;
      const localHeadZ = info.z + Math.cos(info.rotY) * info.headZ;
      const [worldOx, worldOz] = localToWorldXZ(localHeadX, localHeadZ, cx, cz, rotSteps);
      const originVec = new THREE.Vector3(worldOx, info.baseY + info.headY, worldOz);

      const outerAng = 0.31;
      const innerAng = 0.14;
      const range = 24;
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
        intensity: 2.6,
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

    const extX = hasSubway ? 72 : 38;
    const extZ = hasSubway ? 40 : 38;
    const minY = hasSubway ? -12 : -1;
    const maxY = isMonorail ? 32 : 24;
    const boundingBox = new THREE.Box3(
      new THREE.Vector3(cx - extX, minY, cz - extZ),
      new THREE.Vector3(cx + extX, maxY, cz + extZ)
    );

    const shopInteriorLights: ConeLightData[] = [];
    const shopInterior: HotelInteriorZone = {
      worldX: cx,
      worldZ: cz,
      rotSteps,
      minX: -22.0,
      maxX: 22.0,
      minZ: -19.5,
      maxZ: 19.5,
      ceilY: 10.5,
      floors: shopFloors,
      stairs: shopStairs,
      isVisible: false,
      doorOpenAmount: 1,
      interiorOccluders: [],
      interiorLights: shopInteriorLights,
    };

    // After all per-bay shop & apartment interiors are built, finalize interior occluders & batch-bake cone lights.
    deferredInteriorSteps.push(() => {
      const interiorOccs = interiorCasters.map(buildStaticOccluderRecord);
      shopInterior.interiorOccluders = interiorOccs;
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
              id: `${key}_shop_int_${li}`,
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
            const maxDistSq = (ls.range + 4.5) * (ls.range + 4.5);
            const filteredPool = lightOccPool.filter((occ) => {
              const dx = occ.sphereCenter.x - ox;
              const dy = occ.sphereCenter.y - oy;
              const dz = occ.sphereCenter.z - oz;
              const dSq = dx * dx + dy * dy + dz * dz;
              if (dSq > maxDistSq + occ.sphereRadius * occ.sphereRadius) return false;
              if (occ.sphereRadius < 2.2 && dSq < 0.45 * 0.45) return false;
              return true;
            });
            cone.staticShadowGeometry = buildStaticPerspectiveShadowVolumeGeometry(
              filteredPool,
              cone,
              ls.range + 3.0,
              -1,
              -1,
              0.035
            );
            shopInteriorLights.push(cone);
          }
        });
      }
    });

    return {
      key,
      bx,
      bz,
      kind: 'storefront',
      name: `${district} Storefronts`,
      group: blockGroup,
      surfaceGroup,
      undergroundGroup,
      hotelInteriorGroup,
      boundingBox,
      colliders,
      skyObstacles,
      artifacts,
      subwayStation,
      hotelInterior: shopInterior,
      shadowVolumeMesh: staticShadow.mesh,
      shadowVolumeBounds: staticShadow.bounds,
      surfaceOccluders,
      undergroundOccluders,
      carHeadlights,
      rainSpouts,
      rainShelters,
      lightAnchors,
      deferredInteriorSteps,
    };
  }

  return {
    buildStorefrontBlock,
  };
}
