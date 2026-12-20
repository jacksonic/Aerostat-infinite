import * as THREE from 'three';
import {
  CityBlockRecord,
  CollisionBox,
  LightAnchor,
  StaticOccluderRecord,
  SubwayStationZone,
} from '../../types/world';
import { StaticShadowCaster } from '../shadowVolumes';
import {
  CityBuilderContext,
  applyBoxWorldUVs,
  bakeGroupToParts,
  localBoxToWorldAABB,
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

/**
 * Midtown & Country Zone block generators:
 *   - small_house: Midtown suburban clapboard/brick bungalow developments
 *   - park:        Midtown less-grand neighborhood park blocks (replacing plazas)
 *   - village:     Country small house village with cottages & chapel/general store
 *   - farm:        Country farm fields (wheat, corn/row crops, apple orchard, red barn pasture)
 */
export function createZoneBlocksGenerator(
  ctx: CityBuilderContext,
  streetProps: StreetPropsGenerator,
  subway: SubwayStationGenerator
) {
  const {
    mats,
    isSoftwareGl,
    regMat,
    streetPlaneGeo,
    sidewalkGeo,
    pushStaticBoxCaster,
    finalizeBlockShadowMesh,
  } = ctx;
  const { buildStreetlamp } = streetProps;
  const { addGroundWithSubwayCutout, buildSubwayStation } = subway;

  const lawnMat = regMat(new THREE.MeshStandardMaterial({ color: 0x3f6e38, roughness: 0.94 }));
  const meadowMat = regMat(new THREE.MeshStandardMaterial({ color: 0x567a3d, roughness: 0.95 }));
  const gravelMat = regMat(new THREE.MeshStandardMaterial({ color: 0xa69d8b, roughness: 0.96 }));
  const dirtMat = regMat(new THREE.MeshStandardMaterial({ color: 0x59422f, roughness: 0.98 }));
  const wheatMat = regMat(new THREE.MeshStandardMaterial({ color: 0xc9a349, roughness: 0.92 }));
  const hayMat = regMat(new THREE.MeshStandardMaterial({ color: 0xb89648, roughness: 0.94 }));
  const cropGreenMat = regMat(new THREE.MeshStandardMaterial({ color: 0x31662c, roughness: 0.9 }));
  const pondMat = regMat(new THREE.MeshStandardMaterial({ color: 0x2d6e78, roughness: 0.22, metalness: 0.14 }));
  const barnRedMat = regMat(new THREE.MeshStandardMaterial({ color: 0x872924, roughness: 0.84 }));
  const siloMat = regMat(new THREE.MeshStandardMaterial({ color: 0xa6a9ad, roughness: 0.45, metalness: 0.55 }));
  const roofDarkMat = regMat(new THREE.MeshStandardMaterial({ color: 0x383a3e, roughness: 0.86 }));
  const whiteTrimMat = regMat(new THREE.MeshStandardMaterial({ color: 0xe6dfd2, roughness: 0.82 }));
  const barkMat = regMat(new THREE.MeshStandardMaterial({ color: 0x5c422c, roughness: 0.92 }));
  const treeMat = regMat(new THREE.MeshStandardMaterial({ color: 0x2c6334, roughness: 0.82 }));
  const treeLightMat = regMat(new THREE.MeshStandardMaterial({ color: 0x458038, roughness: 0.80 }));
  const appleMat = regMat(new THREE.MeshStandardMaterial({ color: 0xc4292b, roughness: 0.55 }));
  const flowerMat = regMat(new THREE.MeshStandardMaterial({ color: 0xd96682, roughness: 0.7 }));
  const housePalette = [
    regMat(new THREE.MeshStandardMaterial({ color: 0xdfd8c6, roughness: 0.85 })),
    regMat(new THREE.MeshStandardMaterial({ color: 0xa7b8a8, roughness: 0.85 })),
    regMat(new THREE.MeshStandardMaterial({ color: 0x9eb0bd, roughness: 0.85 })),
    regMat(new THREE.MeshStandardMaterial({ color: 0xd1be9a, roughness: 0.85 })),
  ];

  function prepareBlockBase(
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    rng: () => number,
    key: string,
    isSubwayGrid: boolean,
    hasSouthSubwayEntry: boolean,
    allowPavedSidewalk: boolean
  ) {
    const blockGroup = new THREE.Group();
    blockGroup.position.set(cx, 0, cz);
    const surfaceGroup = new THREE.Group();
    blockGroup.add(surfaceGroup);

    const colliders: CollisionBox[] = [];
    const skyObstacles: CollisionBox[] = [];
    const staticCasters: StaticShadowCaster[] = [];
    const lightAnchors: LightAnchor[] = [];
    const undergroundOccluders: StaticOccluderRecord[] = [];
    let undergroundGroup: THREE.Group | undefined;
    let subwayStation: SubwayStationZone | undefined;

    if (isSubwayGrid) {
      addGroundWithSubwayCutout(
        surfaceGroup,
        MAIN_STAIR_MIN_X,
        MAIN_STAIR_MAX_X,
        MAIN_STAIR_TOP_Z,
        MAIN_STAIR_BOT_Z
      );
      undergroundGroup = new THREE.Group();
      blockGroup.add(undergroundGroup);
      subwayStation = buildSubwayStation(
        bx,
        bz,
        cx,
        cz,
        0,
        surfaceGroup,
        undergroundGroup,
        rng,
        key,
        colliders,
        [],
        lightAnchors,
        undergroundOccluders
      );
    } else if (hasSouthSubwayEntry) {
      addGroundWithSubwayCutout(surfaceGroup, 7.6, 18.6, -24.6, -20.2);
    } else {
      const street = new THREE.Mesh(streetPlaneGeo, allowPavedSidewalk ? mats.asphalt : dirtMat);
      street.receiveShadow = true;
      surfaceGroup.add(street);

      if (allowPavedSidewalk) {
        const sidewalkMesh = new THREE.Mesh(sidewalkGeo, mats.sidewalk);
        sidewalkMesh.position.y = 0.07;
        sidewalkMesh.receiveShadow = true;
        surfaceGroup.add(sidewalkMesh);
      }
    }

    const bakeGroup = new THREE.Group();
    const tmpGeos: THREE.BufferGeometry[] = [];
    const regTmp = <T extends THREE.BufferGeometry>(g: T): T => {
      tmpGeos.push(g);
      return g;
    };

    const addBox = (
      w: number,
      h: number,
      d: number,
      lx: number,
      ly: number,
      lz: number,
      mat: THREE.Material,
      uvScale = 10,
      castShadow = false,
      solid = false,
      rotY = 0
    ) => {
      const geo = regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(w, h, d), w, h, d, uvScale));
      const m = new THREE.Mesh(geo, mat);
      m.position.set(lx, ly, lz);
      if (rotY !== 0) m.rotation.y = rotY;
      m.receiveShadow = true;
      bakeGroup.add(m);
      if (castShadow) {
        pushStaticBoxCaster(staticCasters, cx, cz, 0, lx, ly, lz, w, h, d, 0, rotY, 0);
      }
      if (solid) {
        colliders.push(
          localBoxToWorldAABB(cx, cz, 0, lx, lz, w * 0.5, d * 0.5, ly + h * 0.5, ly - h * 0.5)
        );
      }
      return m;
    };

    const addTree = (lx: number, lz: number, scale = 1.0, hasApples = false) => {
      const trunkH = 2.6 * scale;
      const trunk = new THREE.Mesh(regTmp(new THREE.CylinderGeometry(0.18 * scale, 0.28 * scale, trunkH, 7)), barkMat);
      trunk.position.set(lx, 0.16 + trunkH * 0.5, lz);
      const crown = new THREE.Mesh(
        regTmp(new THREE.DodecahedronGeometry(1.9 * scale, 0)),
        rng() < 0.5 ? treeMat : treeLightMat
      );
      crown.position.set(lx, 0.16 + trunkH + 1.1 * scale, lz);
      crown.scale.set(1.05, 0.85, 1.05);
      bakeGroup.add(trunk, crown);
      if (hasApples) {
        for (let ai = 0; ai < 3; ai++) {
          const ang = ai * 2.1 + rng();
          const a = new THREE.Mesh(regTmp(new THREE.SphereGeometry(0.16, 5, 4)), appleMat);
          a.position.set(
            lx + Math.cos(ang) * 1.45 * scale,
            0.16 + trunkH + 0.9 * scale + (ai % 2) * 0.4,
            lz + Math.sin(ang) * 1.45 * scale
          );
          bakeGroup.add(a);
        }
      }
      colliders.push(localBoxToWorldAABB(cx, cz, 0, lx, lz, 0.32 * scale, 0.32 * scale, 3.0, 0.1));
    };

    const addHouse = (lx: number, lz: number, w: number, d: number, h: number, facingZ: 1 | -1) => {
      const bodyMat = housePalette[Math.floor(rng() * housePalette.length)];
      addBox(w, h, d, lx, 0.16 + h * 0.5, lz, bodyMat, 8, true, true);
      // Pitched gable roof prism
      const roofH = 2.4;
      const roofGeo = regTmp(new THREE.ConeGeometry(Math.hypot(w, d) * 0.56, roofH, 4));
      roofGeo.rotateY(Math.PI / 4);
      const roof = new THREE.Mesh(roofGeo, roofDarkMat);
      roof.position.set(lx, 0.16 + h + roofH * 0.48, lz);
      roof.scale.set((w + 0.9) / Math.hypot(w, d), 1, (d + 0.9) / Math.hypot(w, d));
      bakeGroup.add(roof);
      // Brick chimney
      addBox(0.62, 1.5, 0.62, lx + w * 0.25, 0.16 + h + roofH * 0.72, lz - facingZ * d * 0.15, mats.darkBrick, 4, false, false);
      // Front porch deck, posts & awning
      const porchZ = lz + facingZ * (d * 0.5 + 1.0);
      addBox(w * 0.65, 0.24, 2.0, lx, 0.28, porchZ, whiteTrimMat, 6, false, false);
      addBox(w * 0.68, 0.16, 2.1, lx, 2.95, porchZ, roofDarkMat, 6, false, false);
      for (const px of [-w * 0.28, w * 0.28]) {
        addBox(0.14, 2.6, 0.14, lx + px, 1.65, porchZ + facingZ * 0.85, whiteTrimMat, 4, false, false);
      }
      // Warm front windows & door
      const winZ = lz + facingZ * (d * 0.5 + 0.04);
      addBox(1.0, 2.05, 0.08, lx, 1.38, winZ, mats.mahoganyWood, 4, false, false);
      for (const wx of [-w * 0.28, w * 0.28]) {
        addBox(1.05, 1.25, 0.08, lx + wx, 1.85, winZ, rng() < 0.65 ? mats.windowWarmLit : mats.windowDark, 4, false, false);
      }
    };

    const finalize = (kind: CityBlockRecord['kind'], name: string, maxY: number) => {
      const bakedParts = bakeGroupToParts(bakeGroup, (g) => g);
      for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();
      for (let i = 0; i < bakedParts.length; i++) {
        const part = bakedParts[i];
        const mesh = new THREE.Mesh(part.geo, part.mat);
        mesh.receiveShadow = part.receiveShadow;
        mesh.castShadow = !isSoftwareGl;
        surfaceGroup.add(mesh);
      }
      const { mesh: shadowVolumeMesh, bounds: shadowVolumeBounds } =
        finalizeBlockShadowMesh(staticCasters);
      const boundingBox = new THREE.Box3(
        new THREE.Vector3(cx - 38, -12, cz - 38),
        new THREE.Vector3(cx + 38, maxY, cz + 38)
      );
      return {
        key,
        bx,
        bz,
        kind,
        name,
        group: blockGroup,
        surfaceGroup,
        undergroundGroup,
        subwayStation,
        boundingBox,
        colliders,
        skyObstacles,
        artifacts: [],
        lightAnchors,
        shadowVolumeMesh,
        shadowVolumeBounds,
        undergroundOccluders,
      };
    };

    return {
      surfaceGroup,
      colliders,
      lightAnchors,
      addBox,
      addTree,
      addHouse,
      finalize,
    };
  }

  function buildSmallHouseBlock(
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    rng: () => number,
    key: string,
    isSubwayGrid: boolean,
    hasSouthSubwayEntry: boolean
  ): CityBlockRecord {
    const b = prepareBlockBase(bx, bz, cx, cz, rng, key, isSubwayGrid, hasSouthSubwayEntry, true);
    // Suburban green lawns (leaving stair cutout open if subway block)
    if (!isSubwayGrid && !hasSouthSubwayEntry) {
      b.addBox(54.0, 0.05, 54.0, 0, 0.165, 0, lawnMat, 16, false, false);
    } else {
      b.addBox(54.0, 0.05, 22.0, 0, 0.165, 16.0, lawnMat, 16, false, false);
      b.addBox(26.0, 0.05, 24.0, -14.0, 0.165, -13.0, lawnMat, 16, false, false);
    }
    // Two neat rows of small 1930s suburban bungalows
    for (const rowZ of [-14.0, 14.0]) {
      const facingZ: 1 | -1 = rowZ < 0 ? -1 : 1;
      for (const lx of [-17.5, 0, 17.5]) {
        // Keep clear of subway stair cutouts on NE/north quadrant
        if ((isSubwayGrid || hasSouthSubwayEntry) && rowZ < 0 && lx > 4) continue;
        b.addHouse(lx, rowZ, 8.4 + rng() * 1.6, 7.6 + rng() * 1.2, 4.2 + rng() * 1.4, facingZ);
        // White picket front fence
        b.addBox(11.5, 0.85, 0.12, lx, 0.56, rowZ + facingZ * 10.2, whiteTrimMat, 6, false, false);
        // Gravel driveway strip
        b.addBox(2.4, 0.04, 7.5, lx + 5.6, 0.18, rowZ + facingZ * 6.0, gravelMat, 8, false, false);
        b.addTree(lx - 5.8, rowZ + facingZ * 4.5, 0.9 + rng() * 0.35);
      }
    }
    for (const [lx, lz] of [[-26, -26], [26, 26]] as const) {
      const lamp = buildStreetlamp(mats);
      lamp.position.set(lx, 0.14, lz);
      b.surfaceGroup.add(lamp);
      pushLightAnchor(b.lightAnchors, cx, cz, 0, lx, 5.5, lz, 0xffd796, 14, 24, 1.0, rng() * Math.PI * 2, false);
    }
    return b.finalize('small_house', 'Midtown Bungalow Courts', 12);
  }

  function buildParkBlock(
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    rng: () => number,
    key: string,
    isSubwayGrid: boolean,
    hasSouthSubwayEntry: boolean
  ): CityBlockRecord {
    const b = prepareBlockBase(bx, bz, cx, cz, rng, key, isSubwayGrid, hasSouthSubwayEntry, true);
    if (!isSubwayGrid && !hasSouthSubwayEntry) {
      b.addBox(54.0, 0.05, 54.0, 0, 0.165, 0, lawnMat, 16, false, false);
    } else {
      b.addBox(54.0, 0.05, 22.0, 0, 0.165, 16.0, lawnMat, 16, false, false);
      b.addBox(26.0, 0.05, 24.0, -14.0, 0.165, -13.0, lawnMat, 16, false, false);
    }
    // Criss-crossing gravel walking paths
    b.addBox(54.0, 0.04, 3.6, 0, 0.185, 0, gravelMat, 12, false, false);
    b.addBox(3.6, 0.04, 54.0, 0, 0.185, 0, gravelMat, 12, false, false);

    // Modest central park duck pond (if no monorail station or subway stair in center)
    if (!isSubwayGrid) {
      b.addBox(12.8, 0.28, 9.8, 0, 0.26, 0, mats.limestone, 10, false, false);
      b.addBox(11.4, 0.12, 8.4, 0, 0.36, 0, pondMat, 8, false, false);
    }

    // Perimeter shade trees & flower beds
    for (const [tx, tz] of [
      [-18, -18], [-12, -8], [-20, 12], [-10, 18], [14, 18], [20, 10], [20, -14],
    ] as const) {
      if ((isSubwayGrid || hasSouthSubwayEntry) && tx > 4 && tz < -4) continue;
      b.addTree(tx, tz, 1.05 + rng() * 0.45);
      b.addBox(2.2, 0.32, 2.2, tx + 2.8, 0.32, tz, flowerMat, 4, false, false);
    }

    // Park benches & vintage park lamps
    for (const [bxL, bzL] of [[-8, 3.0], [8, 3.0], [-8, -3.0], [8, -3.0]] as const) {
      b.addBox(2.0, 0.48, 0.56, bxL, 0.42, bzL, mats.weatheredWood, 4, false, false);
    }
    for (const [lx, lz] of [[-24, -24], [24, 24], [-4, -18], [4, 18]] as const) {
      const lamp = buildStreetlamp(mats);
      lamp.position.set(lx, 0.14, lz);
      b.surfaceGroup.add(lamp);
      pushLightAnchor(b.lightAnchors, cx, cz, 0, lx, 5.5, lz, 0xffd796, 14, 22, 1.0, rng() * Math.PI * 2, false);
    }
    return b.finalize('park', 'Neighborhood Park', 14);
  }

  function buildVillageBlock(
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    rng: () => number,
    key: string
  ): CityBlockRecord {
    const b = prepareBlockBase(bx, bz, cx, cz, rng, key, false, false, false);
    b.addBox(58.0, 0.05, 58.0, 0, 0.05, 0, meadowMat, 18, false, false);
    // Country gravel lanes meeting at the village green
    b.addBox(58.0, 0.04, 5.2, 0, 0.08, 0, gravelMat, 14, false, false);
    b.addBox(5.2, 0.04, 58.0, 0, 0.08, 0, gravelMat, 14, false, false);

    // 4 cozy country cottages + whitewashed village chapel/store in NE quadrant
    b.addHouse(-15.5, -15.5, 8.2, 7.2, 4.0, 1);
    b.addHouse(-15.5, 15.5, 8.0, 7.4, 3.8, -1);
    b.addHouse(15.5, 15.5, 8.4, 7.2, 4.0, -1);
    // White country chapel with simple steeple in NE quadrant
    b.addBox(9.2, 5.4, 11.4, 15.5, 2.75, -15.5, whiteTrimMat, 10, true, true);
    b.addBox(2.8, 4.8, 2.8, 15.5, 7.6, -11.8, whiteTrimMat, 6, true, false);
    const steeple = new THREE.Mesh(new THREE.ConeGeometry(2.1, 4.8, 4), roofDarkMat);
    steeple.rotation.y = Math.PI / 4;
    steeple.position.set(15.5, 12.2, -11.8);
    b.surfaceGroup.add(steeple);

    // Village green stone well & shade oaks
    b.addBox(1.8, 1.0, 1.8, 6.2, 0.5, 6.2, mats.limestone, 6, false, true);
    for (const [tx, tz] of [[-24, -8], [24, 6], [-8, 24], [6, -24]] as const) {
      b.addTree(tx, tz, 1.15 + rng() * 0.4);
    }
    pushLightAnchor(b.lightAnchors, cx, cz, 0, 0, 5.5, 0, 0xffd796, 16, 26, 1.0, rng() * Math.PI * 2, false);
    return b.finalize('village', 'Country Village', 16);
  }

  function buildFarmBlock(
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    rng: () => number,
    key: string
  ): CityBlockRecord {
    const b = prepareBlockBase(bx, bz, cx, cz, rng, key, false, false, false);
    const variant = Math.floor(rng() * 4);
    b.addBox(58.0, 0.05, 58.0, 0, 0.05, 0, variant === 3 ? lawnMat : meadowMat, 18, false, false);

    // Split-rail perimeter fencing along block edges (leaving slight corners open)
    for (const sgn of [-1, 1] as const) {
      b.addBox(50.0, 0.14, 0.16, 0, 0.9, sgn * 28.0, mats.weatheredWood, 12, false, false);
      b.addBox(50.0, 0.14, 0.16, 0, 0.5, sgn * 28.0, mats.weatheredWood, 12, false, false);
      b.addBox(0.16, 0.14, 50.0, sgn * 28.0, 0.9, 0, mats.weatheredWood, 12, false, false);
      b.addBox(0.16, 0.14, 50.0, sgn * 28.0, 0.5, 0, mats.weatheredWood, 12, false, false);
    }

    if (variant === 0) {
      // Golden Wheat Field + hay bales + timber barn
      for (let z = -22; z <= 12; z += 5.5) {
        b.addBox(48.0, 0.55, 4.2, 0, 0.34, z, wheatMat, 14, false, false);
      }
      for (const [hx, hz] of [[-12, 20], [-8, 21], [-10, 18]] as const) {
        b.addBox(1.8, 1.4, 1.8, hx, 0.78, hz, hayMat, 4, false, true);
      }
      b.addBox(11.0, 6.2, 8.2, 16.0, 3.15, 20.0, mats.weatheredWood, 10, true, true);
    } else if (variant === 1) {
      // Green Corn / Row Crops + windmill tower
      for (let z = -24; z <= 24; z += 4.0) {
        b.addBox(48.0, 0.22, 1.6, 0, 0.16, z, dirtMat, 12, false, false);
        b.addBox(48.0, 0.95, 1.3, 0, 0.55, z + 1.8, cropGreenMat, 12, false, false);
      }
      b.addBox(2.2, 11.5, 2.2, -20.0, 5.75, -20.0, siloMat, 6, true, true);
    } else if (variant === 2) {
      // Apple Orchard with crimson-dotted trees + cider barn
      for (let ix = -20; ix <= 12; ix += 10) {
        for (let iz = -20; iz <= 20; iz += 10) {
          b.addTree(ix, iz, 0.95 + rng() * 0.25, true);
        }
      }
      b.addBox(9.2, 4.8, 7.6, 20.0, 2.45, -18.0, barnRedMat, 8, true, true);
    } else {
      // Pasture & Classic Red Barnstead + Tall Silo
      b.addBox(14.5, 7.2, 10.5, -14.0, 3.65, -14.0, barnRedMat, 10, true, true);
      b.addBox(15.2, 0.28, 11.2, -14.0, 7.35, -14.0, roofDarkMat, 10, false, false);
      b.addBox(14.6, 0.25, 0.25, -14.0, 2.2, -8.65, whiteTrimMat, 6, false, false);
      const silo = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 2.6, 13.5, 12), siloMat);
      silo.position.set(-3.0, 6.8, -14.0);
      b.surfaceGroup.add(silo);
      for (const [hx, hz] of [[12, 10], [16, 12], [14, 15]] as const) {
        b.addBox(2.0, 1.5, 2.0, hx, 0.82, hz, hayMat, 4, false, true);
      }
      b.addTree(18.0, -16.0, 1.25);
      b.addTree(-18.0, 18.0, 1.15);
    }

    const name =
      variant === 0
        ? 'Golden Wheat Farm'
        : variant === 1
          ? 'Cornfield & Windmill'
          : variant === 2
            ? 'Apple Orchard'
            : 'Red Barn Pasture';
    return b.finalize('farm', name, 18);
  }

  return {
    buildSmallHouseBlock,
    buildParkBlock,
    buildVillageBlock,
    buildFarmBlock,
  };
}
