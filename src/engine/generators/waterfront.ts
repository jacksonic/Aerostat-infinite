import * as THREE from 'three';
import {
  CityBlockRecord,
  CollisionBox,
  LightAnchor,
  WorldArtifact,
} from '../../types/world';
import { StaticShadowCaster, buildStaticOccluderRecord } from '../shadowVolumes';
import {
  BLOCK_SIZE,
  CityBuilderContext,
  GRID_STEP,
  WindowBatch,
  addWindowsGrid,
  appendBuildingExteriorDetails,
  applyBoxWorldUVs,
  bakeGroupToParts,
  localBoxToWorldAABB,
  pushLightAnchor,
} from './shared';
import { StreetPropsGenerator } from './streetProps';
import { SubwayStationGenerator } from './subwayStation';
import { PIER_MAX_X, PIER_MIN_X } from './titanic';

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

export function createWaterfrontGenerator(
  ctx: CityBuilderContext,
  streetProps: StreetPropsGenerator,
  subway: SubwayStationGenerator
): WaterfrontGenerator {
  const {
    mats,
    isSoftwareGl,
    streetPlaneGeo,
    sidewalkGeo,
    lampPoleOccluder,
    pushStaticBoxCaster,
    pushStaticPrismCaster,
    finalizeBlockShadowMesh,
    flushWindowBatch,
  } = ctx;
  const {
    lampGlobeGeo,
    buildStreetlamp,
    placeStreetCrowdAndLetters,
  } = streetProps;
  const { addGroundWithSubwayCutout } = subway;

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

    // Seawall Balustrades (leave Pier 54 entrance open at bx===0, x in [PIER_MIN_X, PIER_MAX_X])
    const balustradeSegments: Array<[number, number]> =
      bx === 0
        ? [
            [-GRID_STEP / 2, PIER_MIN_X],
            [PIER_MAX_X, GRID_STEP / 2],
          ]
        : [[-GRID_STEP / 2, GRID_STEP / 2]];

    for (const [x0, x1] of balustradeSegments) {
      const span = x1 - x0;
      if (span <= 0.4) continue;
      const midX = (x0 + x1) * 0.5;
      const railWall = new THREE.Mesh(new THREE.BoxGeometry(span, 0.86, 0.24), mats.rustedIron);
      railWall.position.set(midX, 0.57, 34.62);
      const railCap = new THREE.Mesh(new THREE.BoxGeometry(span, 0.16, 0.36), mats.limestone);
      railCap.position.set(midX, 1.06, 34.62);
      surfaceGroup.add(railWall, railCap);

      // Periodic stone piers along balustrade
      for (let px = x0 + 2; px <= x1 - 1; px += 12) {
        const pier = new THREE.Mesh(new THREE.BoxGeometry(0.65, 1.26, 0.56), mats.limestone);
        pier.position.set(px, 0.77, 34.62);
        surfaceGroup.add(pier);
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

    // Coastal Bollards & Maritime Quay Lamps along Promenade
    for (const lx of [-28, -4, 26]) {
      if (bx === 0 && lx > PIER_MIN_X - 1 && lx < PIER_MAX_X + 1) continue;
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
      const bollard = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.26, 0.65, 8), mats.rustedIron);
      bollard.position.set(lx + 2.2, 0.46, 33.9);
      surfaceGroup.add(bollard);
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

      const approachLamp = buildStreetlamp(mats);
      approachLamp.position.set(3.2, 0.14, 24.0);
      surfaceGroup.add(approachLamp);
      pushLightAnchor(
        lightAnchors,
        cx,
        cz,
        0,
        3.2,
        5.64,
        24.0,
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
      // Neighboring Transatlantic Shipping Headhouses & Customs Sheds
      const shedSpecs = [
        { x: -15.0, z: 6.5, w: 23.0, d: 24.0, h: 12.0 + Math.floor(rng() * 5) },
        { x: 14.0, z: 7.5, w: 21.0, d: 22.0, h: 10.0 + Math.floor(rng() * 4) },
      ];
      shedSpecs.forEach((b, idx) => {
        const wallMat = idx === 0 ? mats.darkBrick : mats.terracotta;
        const bodyGeo = applyBoxWorldUVs(new THREE.BoxGeometry(b.w, b.h, b.d), b.w, b.h, b.d, 20);
        extTmpGeos.push(bodyGeo);
        const body = new THREE.Mesh(bodyGeo, wallMat);
        body.position.set(b.x, b.h * 0.5 + 0.14, b.z);
        extGroup.add(body);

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

        addWindowsGrid(windowBatch, b.w, b.h, b.d, 0.14, rng, false, b.x, b.z);
        colliders.push(
          localBoxToWorldAABB(cx, cz, 0, b.x, b.z, b.w * 0.5 + 0.15, b.d * 0.5 + 0.15, b.h + 2)
        );
        skyObstacles.push(
          localBoxToWorldAABB(cx, cz, 0, b.x, b.z, b.w * 0.5 + 0.5, b.d * 0.5 + 0.5, b.h + 3)
        );
        pushStaticBoxCaster(staticCasters, cx, cz, 0, b.x, b.h * 0.5 + 0.14, b.z, b.w, b.h, b.d);
      });

      // Decorative neighboring short stub pier jetty jutting into harbor (visual Chelsea Piers horizon silhouette!)
      const stubDeck = new THREE.Mesh(new THREE.BoxGeometry(14.0, 0.38, 18.0), mats.mahoganyWood);
      stubDeck.position.set(-14.0, -0.05, 44.0);
      const stubShed = new THREE.Mesh(new THREE.BoxGeometry(10.5, 5.8, 13.0), mats.darkBrick);
      stubShed.position.set(-14.0, 2.95, 43.0);
      const stubCap = new THREE.Mesh(new THREE.BoxGeometry(11.0, 1.6, 13.4), mats.verdigrisCopper);
      stubCap.position.set(-14.0, 6.45, 43.0);
      const stubBeacon = new THREE.Mesh(lampGlobeGeo, mats.windowWarmLit);
      stubBeacon.position.set(-14.0, 7.6, 49.0);
      surfaceGroup.add(stubDeck, stubShed, stubCap, stubBeacon);
      pushStaticBoxCaster(staticCasters, cx, cz, 0, -14.0, 3.6, 43.0, 10.5, 7.2, 13.0);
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
      { x: -16.0, z: 31.8, y: 0.14, rotY: 0.15, withLetter: bx === 0 },
      { x: 25.0, z: 31.2, y: 0.14, rotY: -0.45, withLetter: false },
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

    const staticShadow = finalizeBlockShadowMesh(staticCasters);
    const surfaceOccluders = staticCasters.map(buildStaticOccluderRecord);

    const boundingBox = new THREE.Box3(
      new THREE.Vector3(cx - 40, -6, cz - 40),
      new THREE.Vector3(cx + 40, 32, cz + 56)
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
      shadowVolumeMesh: staticShadow.mesh,
      shadowVolumeBounds: staticShadow.bounds,
      surfaceOccluders,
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
