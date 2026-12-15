import * as THREE from 'three';
import { HISTORICAL_ARTIFACTS } from '../../data/historicalArchive';
import {
  CityBlockRecord,
  CollisionBox,
  LightAnchor,
  StaticOccluderRecord,
  SubwayStationZone,
  WorldArtifact,
} from '../../types/world';
import { formatStreetAddress, hashCoords } from '../../utils/prng';
import {
  StaticShadowCaster,
  buildStaticOccluderRecord,
  createClosedPrismOccluderTemplate,
} from '../shadowVolumes';
import {
  CityBuilderContext,
  WindowBatch,
  applyBoxWorldUVs,
  bakeGroupToParts,
  getLowriseRotSteps,
  isInsideOppositeUnionPlatform,
  isYellowMonorailBlock,
  localBoxToWorldAABB,
  localToWorldXZ,
  pushLightAnchor,
} from './shared';
import { StreetPropsGenerator } from './streetProps';
import {
  MAIN_STAIR_BOT_Z,
  MAIN_STAIR_MAX_X,
  MAIN_STAIR_MIN_X,
  MAIN_STAIR_TOP_Z,
  SubwayStationGenerator,
} from './subwayStation';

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
  const hydrantBodyGeo = regGeo(new THREE.CylinderGeometry(0.18, 0.22, 0.85, 8));
  const hydrantCapGeo = regGeo(new THREE.SphereGeometry(0.2, 8, 8));
  const signFaceGeo = regGeo(new THREE.PlaneGeometry(7.6, 0.72));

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

    const colliders: CollisionBox[] = [];
    const skyObstacles: CollisionBox[] = [];
    const artifacts: WorldArtifact[] = [];
    const lightAnchors: LightAnchor[] = [];
    const windowBatch: WindowBatch = { dark: [], lit: [], boarded: [] };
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

    const extGroup = new THREE.Group();
    const tmpGeos: THREE.BufferGeometry[] = [];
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
      rotX = 0
    ) => {
      const geo = applyBoxWorldUVs(new THREE.BoxGeometry(bw, bh, bd), bw, bh, bd, refU);
      tmpGeos.push(geo);
      const m = new THREE.Mesh(geo, mat);
      m.position.set(px, py, pz);
      if (rotX !== 0) m.rotation.x = rotX;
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
    let dimLitShopLights = 0;

    for (let rowIdx = 0; rowIdx < rowSpecs.length; rowIdx++) {
      const row = rowSpecs[rowIdx];
      const outZ = row.outZ;
      const inZ = -outZ as -1 | 1;
      const frontWallZ = row.zCenter + outZ * (shopD * 0.5); // ±19.0
      const rearWallZ = row.zCenter + inZ * (shopD * 0.5); // ±5.8
      const streetWinRotY = outZ > 0 ? 0 : Math.PI;
      const rearWinRotY = inZ > 0 ? 0 : Math.PI;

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

        // 1. Main Masonry Body (y = 0.06 .. bodyTopY - 0.18)
        const mainTopY = bodyTopY - 0.18;
        const mainH = mainTopY - alleyY;
        pushBox(shopW, mainH, shopD, sx, alleyY + mainH * 0.5, row.zCenter, wallMat, 14);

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

        // 3. Ground-Floor 1930s Dark Storefront Composition (distinct frontOut & backEmbed per feature >= 0.015m apart)
        // Outer cast-iron shopfront frame pilasters (y = 0.07..4.62)
        for (const pxOff of [-4.95, 4.95]) {
          pushFrontBox(0.52, 4.55, sx + pxOff, 0.07 + 4.55 * 0.5, 0.17, 0.105, mats.rustedIron, 8);
        }
        // Horizontal transom cornice molding above signboard (y = 4.46 .. 4.66)
        pushFrontBox(shopW - 0.28, 0.20, sx, 4.56, 0.21, 0.090, trimMat, 8);

        // Centered recessed entryway dark surround & door (at x = sx)
        pushFrontBox(2.24, 3.48, sx, 0.08 + 1.74, 0.10, 0.075, mats.storefrontWoodDark, 6);
        pushFrontBox(1.46, 2.68, sx, 0.10 + 1.34, 0.135, 0.045, mats.mahoganyWood, 4);
        pushFrontBox(1.34, 0.24, sx, 0.24, 0.165, -0.115, mats.agedBrass, 2);

        const isDimLit = rng() < 0.36;
        const glassMat = isDimLit ? mats.storefrontGlassDimLit : mats.storefrontGlassDark;
        pushFrontBox(1.06, 1.26, sx, 2.02, 0.155, -0.120, glassMat, 4);
        pushFrontBox(1.68, 0.42, sx, 3.18, 0.125, 0.015, glassMat, 4);

        // Twin flanking plate-glass display bays (left: sx - 3.02, right: sx + 3.02)
        for (const side of [-1, 1]) {
          const dispX = sx + side * 3.02;
          pushFrontBox(3.28, 0.84, dispX, 0.09 + 0.42, 0.145, 0.060, mats.storefrontWoodDark, 6);
          pushFrontBox(3.30, 0.09, dispX, 0.96, 0.190, 0.120, mats.agedBrass, 4);
          pushFrontBox(3.12, 2.44, dispX, 2.22, 0.080, 0.030, glassMat, 4);
          for (const mOff of [-1.52, 0.0, 1.52]) {
            pushFrontBox(
              0.10,
              2.56,
              dispX + mOff,
              2.24,
              0.120,
              0.015,
              mOff === 0 ? mats.agedBrass : mats.storefrontWoodDark,
              4
            );
          }
          pushFrontBox(3.24, 0.14, dispX, 3.50, 0.155, 0.045, mats.storefrontWoodDark, 4);
        }

        // Low-intensity amber spill light for select dimly-lit shopfronts (max 2 per block)
        if (isDimLit && dimLitShopLights < 2) {
          dimLitShopLights++;
          pushLightAnchor(
            lightAnchors,
            cx,
            cz,
            rotSteps,
            sx,
            2.65,
            frontWallZ + outZ * 1.15,
            0xffb45c,
            4.5,
            10.5,
            2.0,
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
        }

        // 4. Upper Story Street & Alley Sash Windows (with proud sills & lintels, zero coplanars)
        const upperWinY = isTwoStory ? 6.45 : 5.82;
        const upperWinScaleY = isTwoStory ? 0.96 : 0.64;
        const halfWinH = 1.15 * upperWinScaleY;
        const colOffsets = [-3.2, 0.0, 3.2];
        for (let ci = 0; ci < colOffsets.length; ci++) {
          const wx = sx + colOffsets[ci];
          pushWin(wx, upperWinY, frontWallZ + outZ * 0.05, streetWinRotY, 0.95, upperWinScaleY);
          pushFrontBox(1.68, 0.12, wx, upperWinY - halfWinH - 0.08, 0.13, 0.035, mats.sootConcrete, 4);
          pushFrontBox(1.76, 0.18, wx, upperWinY + halfWinH + 0.11, 0.15, 0.055, mats.sootConcrete, 4);

          if (ci !== 1) {
            pushWin(wx, upperWinY, rearWallZ + inZ * 0.05, rearWinRotY, 0.92, upperWinScaleY);
            pushBox(
              1.60,
              0.12,
              0.18,
              wx,
              upperWinY - halfWinH - 0.08,
              rearWallZ + inZ * 0.04,
              mats.sootConcrete,
              4
            );
          }
        }

        // 5. Rear Service Alley Door + Tucked Crates/Barrels (strictly |x| >= 7.2 & |z| >= 5.15 so central alley & u=0 bent stay clear!)
        pushBox(
          1.24,
          2.38,
          0.14,
          sx,
          0.09 + 1.19,
          rearWallZ + inZ * 0.03,
          mats.rustedIron,
          4
        );
        if (Math.abs(sx) >= 8.0 && rng() > 0.32) {
          const crateX = sx + (sx > 0 ? 1.85 : -1.85);
          const crateZ = rearWallZ + inZ * 0.34;
          pushBox(0.84, 0.72, 0.64, crateX, 0.13 + 0.36, crateZ, mats.crateWood, 2);
          if (rng() > 0.45) {
            pushBox(
              0.56,
              0.52,
              0.52,
              crateX + (sx > 0 ? -0.92 : 0.92),
              0.13 + 0.26,
              rearWallZ + inZ * 0.29,
              mats.weatheredWood,
              2
            );
          }
        }

        // Colliders, skyObstacles, and static shadow casters
        colliders.push(
          localBoxToWorldAABB(cx, cz, rotSteps, sx, row.zCenter, shopW * 0.5 + 0.16, shopD * 0.5 + 0.16, bodyTopY + 0.3)
        );
        skyObstacles.push(
          localBoxToWorldAABB(cx, cz, rotSteps, sx, row.zCenter, shopW * 0.5 + 0.4, shopD * 0.5 + 0.4, bodyTopY + 0.9)
        );
        pushStaticBoxCaster(
          staticCasters,
          cx,
          cz,
          rotSteps,
          sx,
          0.14 + (bodyTopY - 0.14) * 0.5,
          row.zCenter,
          shopW,
          bodyTopY - 0.14,
          shopD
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

    const bakedParts = bakeGroupToParts(extGroup, (g) => g);
    for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();
    for (let i = 0; i < bakedParts.length; i++) {
      const part = bakedParts[i];
      const m = new THREE.Mesh(part.geo, part.mat);
      m.castShadow = !isSoftwareGl;
      m.receiveShadow = true;
      localRotGroup.add(m);
    }

    flushWindowBatch(localRotGroup, windowBatch);

    const pickClearLocal = (x0: number, z0: number, xAlt: number, zAlt: number): [number, number] | null => {
      const [wx0, wz0] = localToWorldXZ(x0, z0, cx, cz, rotSteps);
      if (!isPointInStreetcarClearance(wx0, wz0, 0.65) && !isInsideOppositeUnionPlatform(wx0, wz0, 0.35)) return [x0, z0];
      const [wx1, wz1] = localToWorldXZ(xAlt, zAlt, cx, cz, rotSteps);
      if (!isPointInStreetcarClearance(wx1, wz1, 0.65) && !isInsideOppositeUnionPlatform(wx1, wz1, 0.35)) return [xAlt, zAlt];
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

    // Place optional alley artifact far from central u=0 monorail bent (which lands near ±4.42, ±4.42)
    let artifactPosX: number | null = null;
    if (rng() > 0.48) {
      artifactPosX = -15.5;
      const artIndex = hashCoords(seed, bx, bz, 61) % HISTORICAL_ARTIFACTS.length;
      const template = HISTORICAL_ARTIFACTS[artIndex];
      const [wax, waz] = localToWorldXZ(artifactPosX, 0, cx, cz, rotSteps);
      const builtArt = buildArtifactProp(
        template,
        `${key}_art0`,
        key,
        `${district} Storefronts`,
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

    // 3 evening pedestrians along sidewalks (never crossing south subway cutout or alley monorail bent)
    const rawCrowd = [
      { x: -11.5, z: 22.3, y: 0.14, rotY: 0.35 + rng() * 0.8, withLetter: true },
      { x: 10.5, z: 22.4, y: 0.14, rotY: -2.4 + rng() * 0.6, withLetter: false },
      { x: -12.8, z: -22.3, y: 0.14, rotY: 1.7 + rng() * 0.7, withLetter: rng() > 0.45 },
    ];
    const filteredCrowd = hasSouthSubwayEntry
      ? rawCrowd.filter((spot) => {
          const [wlx, wlz] = localToWorldXZ(spot.x, spot.z, 0, 0, rotSteps);
          return !(wlx >= 6.8 && wlx <= 19.6 && wlz >= -25.4 && wlz <= -19.4);
        })
      : rawCrowd;
    placeStreetCrowdAndLetters(
      localRotGroup,
      filteredCrowd,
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
      staticCasters
    );

    if (hasSubway) {
      pushSubwaySurfaceCasters(staticCasters, cx, cz, rotSteps);
    } else if (hasSouthSubwayEntry) {
      pushSouthSubwaySurfaceCasters(staticCasters, cx, cz);
    }
    const staticShadow = finalizeBlockShadowMesh(staticCasters);
    const surfaceOccluders = staticCasters.map(buildStaticOccluderRecord);

    const extX = hasSubway ? 72 : 38;
    const extZ = hasSubway ? 40 : 38;
    const minY = hasSubway ? -12 : -1;
    const maxY = isMonorail ? 32 : 24;
    const boundingBox = new THREE.Box3(
      new THREE.Vector3(cx - extX, minY, cz - extZ),
      new THREE.Vector3(cx + extX, maxY, cz + extZ)
    );

    return {
      key,
      bx,
      bz,
      kind: 'storefront',
      name: `${district} Storefronts`,
      group: blockGroup,
      surfaceGroup,
      undergroundGroup,
      boundingBox,
      colliders,
      skyObstacles,
      artifacts,
      subwayStation,
      shadowVolumeMesh: staticShadow.mesh,
      shadowVolumeBounds: staticShadow.bounds,
      surfaceOccluders,
      undergroundOccluders,
      lightAnchors,
    };
  }

  return {
    buildStorefrontBlock,
  };
}
