import * as THREE from 'three';
import { HISTORICAL_ARTIFACTS } from '../../data/historicalArchive';
import {
  CityBlockRecord,
  CollisionBox,
  LightAnchor,
  RainSpoutPoint,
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
  MONO_TUNNEL_MAX_Y,
  MONO_TUNNEL_MIN_Y,
  WindowBatch,
  addWindowsGrid,
  appendBuildingExteriorDetails,
  applyBoxWorldUVs,
  bakeGroupToParts,
  isInsideOppositeUnionPlatform,
  isYellowMonorailBlock,
  localBoxToWorldAABB,
  localToWorldXZ,
  pushLightAnchor,
  pushRectCornerSpouts,
} from './shared';
import {
  appendBoxWithMonorailTunnel,
  appendBuildingTunnelLining,
  computeTunnelSpanInBox,
  doesBoxIntersectMonorailTunnel,
  isPointInMonorailTunnel,
} from './yellowMonorail';
import { StreetPropsGenerator } from './streetProps';
import { isPointInWestRailClearance } from './westRailNetwork';
import {
  MAIN_STAIR_BOT_Z,
  MAIN_STAIR_MAX_X,
  MAIN_STAIR_MIN_X,
  MAIN_STAIR_TOP_Z,
  SubwayStationGenerator,
} from './subwayStation';

export interface DistrictGenerator {
  buildDistrictBlock: (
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

export function createDistrictGenerator(
  ctx: CityBuilderContext,
  streetProps: StreetPropsGenerator,
  subway: SubwayStationGenerator
): DistrictGenerator {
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
  const waterTankLegOccluder = createClosedPrismOccluderTemplate(1.5, 1.8, 1.8, 4);
  const waterTankOccluder = createClosedPrismOccluderTemplate(2.1, 2.1, 3.6, 10);
  const waterTankConeOccluder = createClosedPrismOccluderTemplate(0.0, 2.3, 1.5, 10);

  const hydrantBodyGeo = regGeo(new THREE.CylinderGeometry(0.18, 0.22, 0.85, 8));
  const hydrantCapGeo = regGeo(new THREE.SphereGeometry(0.2, 8, 8));

  function buildDistrictBlock(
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
    const rainSpouts: RainSpoutPoint[] = [];
    const windowBatch: WindowBatch = { dark: [], lit: [], boarded: [] };

    // Keep subway stations consistently aligned East-West so tunnels join seamlessly across blocks
    const rotSteps = 0;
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
    const hasMonorailTunnel = isYellowMonorailBlock(bx, bz);

    const subOffsets: Array<{ x: number; z: number; w: number; d: number; h: number }> = [
      { x: -11, z: -10, w: 18, d: 18, h: 24 + Math.floor(rng() * 26) },
      ...(hasSubway
        ? []
        : [{ x: 11, z: -10, w: 17, d: 19, h: 18 + Math.floor(rng() * 22) }]),
      { x: -10, z: 11, w: 19, d: 16, h: 20 + Math.floor(rng() * 18) },
      { x: 11, z: 11, w: 17, d: 17, h: 16 + Math.floor(rng() * 28) },
    ];

    const distExtGroup = new THREE.Group();
    const distExtTmpGeos: THREE.BufferGeometry[] = [];

    subOffsets.forEach((b, idx) => {
      const mat =
        idx % 3 === 0 ? mats.darkBrick : idx % 3 === 1 ? mats.terracotta : mats.limestone;
      const carvesMonorail =
        hasMonorailTunnel && doesBoxIntersectMonorailTunnel(b.x, b.z, b.w, b.d, 0.14, b.h);
      if (carvesMonorail) {
        b.h = Math.max(b.h, Math.ceil(MONO_TUNNEL_MAX_Y + 3.0));
      }

      if (carvesMonorail) {
        appendBoxWithMonorailTunnel(
          distExtGroup,
          distExtTmpGeos,
          b.x,
          b.z,
          b.w,
          b.d,
          0.14,
          b.h,
          mat,
          20
        );
        const midV = (b.x + b.z) * Math.SQRT1_2;
        const halfSpanV = (b.w + b.d) * 0.5 * Math.SQRT1_2;
        if (midV - halfSpanV <= -4.4 && midV + halfSpanV >= 4.4) {
          const span = computeTunnelSpanInBox(b.x, b.z, b.w, b.d);
          if (span) {
            appendBuildingTunnelLining(
              distExtGroup,
              distExtTmpGeos,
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
        distExtTmpGeos.push(bodyGeo);
        const mesh = new THREE.Mesh(bodyGeo, mat);
        mesh.position.set(b.x, b.h / 2 + 0.14, b.z);
        distExtGroup.add(mesh);
      }

      appendBuildingExteriorDetails(distExtGroup, distExtTmpGeos, {
        x: b.x,
        z: b.z,
        yBase: 0.14,
        h: b.h,
        w: b.w,
        d: b.d,
        wallMat: mat,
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

      if (idx === 0) {
        const tank = new THREE.Mesh(
          new THREE.CylinderGeometry(2.1, 2.1, 3.6, 12),
          mats.mahoganyWood
        );
        tank.position.set(b.x, b.h + 3.80, b.z);
        const roof = new THREE.Mesh(
          new THREE.ConeGeometry(2.3, 1.5, 12),
          mats.verdigrisCopper
        );
        roof.position.set(b.x, b.h + 6.35, b.z);
        const leg = new THREE.Mesh(
          new THREE.CylinderGeometry(1.5, 1.8, 1.8, 4),
          mats.rustedIron
        );
        leg.position.set(b.x, b.h + 1.40, b.z);
        localRotGroup.add(leg, tank, roof);
      }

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
            rotSteps,
            b.x,
            b.z,
            b.w / 2 + 0.14,
            b.d / 2 + 0.14,
            MONO_TUNNEL_MIN_Y,
            -1
          ),
          localBoxToWorldAABB(
            cx,
            cz,
            rotSteps,
            b.x,
            b.z,
            b.w / 2 + 0.14,
            b.d / 2 + 0.14,
            b.h,
            MONO_TUNNEL_MAX_Y
          )
        );
      } else {
        colliders.push(
          localBoxToWorldAABB(cx, cz, rotSteps, b.x, b.z, b.w / 2 + 0.14, b.d / 2 + 0.14, b.h)
        );
      }
      skyObstacles.push(
        localBoxToWorldAABB(
          cx,
          cz,
          rotSteps,
          b.x,
          b.z,
          b.w / 2 + 0.45,
          b.d / 2 + 0.45,
          b.h + (idx === 0 ? 7.2 : 0.7)
        )
      );
      pushRectCornerSpouts(
        rainSpouts,
        cx,
        cz,
        rotSteps,
        b.x,
        b.z,
        b.w * 0.5 + 0.28,
        b.d * 0.5 + 0.28,
        b.h + 0.14,
        0.14,
        'building'
      );
    });

    const distExtParts = bakeGroupToParts(distExtGroup, (g) => g);
    for (let i = 0; i < distExtTmpGeos.length; i++) {
      distExtTmpGeos[i].dispose();
    }
    for (let i = 0; i < distExtParts.length; i++) {
      const part = distExtParts[i];
      const extMesh = new THREE.Mesh(part.geo, part.mat);
      extMesh.castShadow = !isSoftwareGl;
      extMesh.receiveShadow = true;
      localRotGroup.add(extMesh);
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

    const hydrantPos = pickClearLocal(27.2, 18.5, 24.8, 18.5);
    if (hydrantPos) {
      const hydrant = new THREE.Group();
      hydrant.position.set(hydrantPos[0], 0.14, hydrantPos[1]);
      const hb = new THREE.Mesh(hydrantBodyGeo, mats.velvetCrimson);
      hb.position.y = 0.425;
      const hc = new THREE.Mesh(hydrantCapGeo, mats.agedBrass);
      hc.position.y = 0.85;
      hydrant.add(hb, hc);
      localRotGroup.add(hydrant);
    }

    const distLampPos = pickClearLocal(-27.0, 27.0, -24.5, 24.5);
    const hasLampLight = rng() > 0.35;
    if (distLampPos) {
      const lamp = buildStreetlamp(mats);
      lamp.position.set(distLampPos[0], 0.14, distLampPos[1]);
      localRotGroup.add(lamp);
      if (hasLampLight) {
        pushLightAnchor(
          lightAnchors,
          cx,
          cz,
          rotSteps,
          distLampPos[0],
          5.64,
          distLampPos[1],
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

    let hasDistrictArtifact = false;
    if (rng() > 0.45) {
      hasDistrictArtifact = true;
      const artIndex = hashCoords(seed, bx, bz, 51) % HISTORICAL_ARTIFACTS.length;
      const template = HISTORICAL_ARTIFACTS[artIndex];
      const [wax, waz] = localToWorldXZ(0, 0, cx, cz, rotSteps);
      const worldArtPos = new THREE.Vector3(wax, 0.14, waz);
      const builtArt = buildArtifactProp(
        template,
        `${key}_art0`,
        key,
        `${district} Alley`,
        worldArtPos,
        true,
        false,
        lightAnchors
      );
      builtArt.group.position.set(0, 0.14, 0);
      localRotGroup.add(builtArt.group);
      artifacts.push(builtArt.artifact);
    }

    const staticCasters: StaticShadowCaster[] = [];
    const districtCrowd = [
      { x: -12.4, z: 22.6, y: 0.14, rotY: 0.35 + rng() * 0.8, withLetter: true },
      { x: 22.4, z: 7.5, y: 0.14, rotY: -1.5 + rng() * 0.6, withLetter: false },
      { x: -22.4, z: -8.5, y: 0.14, rotY: 1.9 + rng() * 0.6, withLetter: rng() > 0.45 },
      { x: 6.5, z: -26.4, y: 0.14, rotY: -2.6 + rng() * 0.7, withLetter: rng() > 0.4 },
    ];
    const filteredDistrictCrowd = hasSouthSubwayEntry
      ? districtCrowd.filter((spot) => {
          const [wlx, wlz] = localToWorldXZ(spot.x, spot.z, 0, 0, rotSteps);
          return !(wlx >= 6.8 && wlx <= 19.6 && wlz >= -25.4 && wlz <= -19.4);
        })
      : districtCrowd;
    placeStreetCrowdAndLetters(
      localRotGroup,
      filteredDistrictCrowd,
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

    subOffsets.forEach((b, idx) => {
      if (hasMonorailTunnel && doesBoxIntersectMonorailTunnel(b.x, b.z, b.w, b.d, 0.14, b.h)) {
        const lowH = MONO_TUNNEL_MIN_Y - 0.14;
        pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, b.x, 0.14 + lowH * 0.5, b.z, b.w, lowH, b.d);
        const highH = b.h + 0.14 - MONO_TUNNEL_MAX_Y;
        if (highH > 0.05) {
          pushStaticBoxCaster(
            staticCasters,
            cx,
            cz,
            rotSteps,
            b.x,
            MONO_TUNNEL_MAX_Y + highH * 0.5,
            b.z,
            b.w,
            highH,
            b.d
          );
        }
      } else {
        pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, b.x, b.h / 2 + 0.14, b.z, b.w, b.h, b.d);
      }
      if (idx === 0) {
        pushStaticPrismCaster(staticCasters, waterTankLegOccluder, cx, cz, rotSteps, b.x, b.h + 1.40, b.z);
        pushStaticPrismCaster(staticCasters, waterTankOccluder, cx, cz, rotSteps, b.x, b.h + 3.80, b.z);
        pushStaticPrismCaster(staticCasters, waterTankConeOccluder, cx, cz, rotSteps, b.x, b.h + 6.35, b.z);
      }
    });
    if (distLampPos) {
      pushStaticPrismCaster(staticCasters, lampPoleOccluder, cx, cz, rotSteps, distLampPos[0], 2.94, distLampPos[1]);
    }
    if (hydrantPos) {
      pushStaticPrismCaster(staticCasters, hydrantOccluder, cx, cz, rotSteps, hydrantPos[0], 0.14 + 0.48, hydrantPos[1]);
    }
    if (hasDistrictArtifact) {
      pushStaticPrismCaster(staticCasters, pedestalOccluder, cx, cz, rotSteps, 0, 0.14 + 0.43, 0);
    }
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
    const boundingBox = new THREE.Box3(
      new THREE.Vector3(cx - extX, minY, cz - extZ),
      new THREE.Vector3(cx + extX, 68, cz + extZ)
    );

    return {
      key,
      bx,
      bz,
      kind: 'district',
      name: district,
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
      rainSpouts,
      lightAnchors,
    };
  }

  return {
    buildDistrictBlock,
  };
}
