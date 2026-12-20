import * as THREE from 'three';
import {
  CityBlockRecord,
  CollisionBox,
  ConeLightData,
  LightAnchor,
  StaticOccluderRecord,
} from '../../types/world';
import {
  StaticShadowCaster,
  buildStaticOccluderRecord,
  buildStaticPerspectiveShadowVolumeGeometry,
} from '../shadowVolumes';
import {
  CityBuilderContext,
  GRID_STEP,
  RIVER_CENTER_X,
  RIVER_EAST_BX,
  RIVER_WATER_MAX_X,
  RIVER_WATER_MIN_X,
  RIVER_WEST_BX,
  WATERFRONT_BZ,
  applyBoxWorldUVs,
  bakeGroupToParts,
  getCityZone,
  localBoxToWorldAABB,
  pushLightAnchor,
} from './shared';
import { StreetPropsGenerator } from './streetProps';
import { SEAWALL_Z, WATER_LEVEL_Y } from './titanic';

export const RIVER_BRIDGE_HALF_SPAN = 66.0;
export const RIVER_BRIDGE_ARCH_RISE = 3.2;

export interface RiverBridgeSample {
  y: number;
  slopeX: number;
  isSidewalk: boolean;
  sz: number;
}

/**
 * Evaluates the smooth cosine-arched deck height and longitudinal slope along any E-W
 * bridge crossing the two-block river (bx = -5, -4; center wx = -315.0).
 * Zero slope at abutments (dx = ±66) and midspan crown (dx = 0).
 */
export function evalRiverBridgeY(
  wx: number,
  wz: number,
  sidewalkPad = 0
): RiverBridgeSample | null {
  const dx = wx - RIVER_CENTER_X;
  const adx = Math.abs(dx);
  if (adx > RIVER_BRIDGE_HALF_SPAN) return null;

  const sz = Math.round(wz / GRID_STEP + 0.5);
  if (sz > WATERFRONT_BZ) return null;

  const sZ = (sz - 0.5) * GRID_STEP;
  const az = Math.abs(wz - sZ);
  if (az > 8.2 + sidewalkPad) return null;

  const t = THREE.MathUtils.clamp((RIVER_BRIDGE_HALF_SPAN - adx) / RIVER_BRIDGE_HALF_SPAN, 0, 1);
  const baseY = RIVER_BRIDGE_ARCH_RISE * 0.5 * (1 - Math.cos(Math.PI * t));
  const slopeX =
    adx < 1e-4
      ? 0
      : -Math.sign(dx) *
        ((RIVER_BRIDGE_ARCH_RISE * Math.PI) / (2 * RIVER_BRIDGE_HALF_SPAN)) *
        Math.sin(Math.PI * t);
  const isSidewalk = az > 6.0;
  return {
    y: isSidewalk ? baseY + 0.18 : baseY,
    slopeX,
    isSidewalk,
    sz,
  };
}

export function isPointInRiverWater(wx: number, wz: number): boolean {
  return wz <= SEAWALL_Z && wx > RIVER_WATER_MIN_X && wx < RIVER_WATER_MAX_X;
}

function evalBridgeBaseYAtDx(dx: number): number {
  const adx = Math.abs(dx);
  if (adx >= RIVER_BRIDGE_HALF_SPAN) return 0;
  const t = THREE.MathUtils.clamp((RIVER_BRIDGE_HALF_SPAN - adx) / RIVER_BRIDGE_HALF_SPAN, 0, 1);
  return RIVER_BRIDGE_ARCH_RISE * 0.5 * (1 - Math.cos(Math.PI * t));
}

export interface RiverGenerator {
  buildRiverBlock: (
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    rng: () => number,
    key: string
  ) => CityBlockRecord;
  attachRiverGreenLineSubwayTunnel: (rec: CityBlockRecord, rng: () => number) => void;
}

export function createRiverGenerator(
  ctx: CityBuilderContext,
  streetProps: StreetPropsGenerator
): RiverGenerator {
  const {
    mats,
    regGeo,
    regMat,
    pushStaticBoxCaster,
    finalizeBlockShadowMesh,
  } = ctx;
  const { buildStreetlamp } = streetProps;

  // Shared lightweight river materials
  const grassBankMat = regMat(new THREE.MeshStandardMaterial({ color: 0x3f6e38, roughness: 0.94 }));
  const earthBankMat = regMat(new THREE.MeshStandardMaterial({ color: 0x5c4a32, roughness: 0.96 }));
  const riverRockMat = regMat(new THREE.MeshStandardMaterial({ color: 0x5d6163, roughness: 0.93 }));
  const bridgeSteelMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0x2f3c42, roughness: 0.52, metalness: 0.55 })
  );
  const castIronMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0x25282c, roughness: 0.55, metalness: 0.62 })
  );
  const timberFenceMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0x6b4f34, roughness: 0.9 })
  );
  const barkMat = regMat(new THREE.MeshStandardMaterial({ color: 0x5c422c, roughness: 0.92 }));
  const leafMat = regMat(new THREE.MeshStandardMaterial({ color: 0x2c6334, roughness: 0.84 }));
  const amberGlobeMat = regMat(
    new THREE.MeshBasicMaterial({ color: 0xffd584 })
  );
  const portBeaconMat = regMat(new THREE.MeshBasicMaterial({ color: 0xff4433 }));
  const starboardBeaconMat = regMat(new THREE.MeshBasicMaterial({ color: 0x33dd77 }));
  const bedMat = regMat(new THREE.MeshStandardMaterial({ color: 0x0b161b, roughness: 1.0 }));

  const waterGeo = regGeo(new THREE.PlaneGeometry(62.0, GRID_STEP, 6, 6));
  waterGeo.rotateX(-Math.PI / 2);

  const subTieGeo = regGeo(new THREE.BoxGeometry(0.24, 0.14, 2.2));
  const subRailGeo = regGeo(new THREE.BoxGeometry(70.0, 0.16, 0.10));
  const subMidColGeo = regGeo(new THREE.BoxGeometry(0.32, 4.75, 0.32));
  const subWallLampShadeGeo = regGeo(new THREE.BoxGeometry(0.26, 0.18, 0.22));
  const subWallLampBulbGeo = regGeo(new THREE.SphereGeometry(0.085, 6, 5));
  const subWallLampBulbMat = regMat(new THREE.MeshBasicMaterial({ color: 0xffd78a }));
  const subSigGeo = regGeo(new THREE.SphereGeometry(0.18, 8, 6));

  function addBeamBetween(
    target: THREE.Group,
    x0: number,
    y0: number,
    z0: number,
    x1: number,
    y1: number,
    z1: number,
    width: number,
    depth: number,
    mat: THREE.Material
  ): void {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const dz = z1 - z0;
    const len = Math.hypot(dx, dy, dz);
    if (len < 0.01) return;
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(len, width, depth), mat);
    mesh.position.set((x0 + x1) * 0.5, (y0 + y1) * 0.5, (z0 + z1) * 0.5);
    if (Math.abs(dz) < 1e-4) {
      mesh.rotation.z = Math.atan2(dy, dx);
    } else {
      const horiz = Math.hypot(dx, dz);
      mesh.rotation.order = 'YXZ';
      mesh.rotation.y = Math.atan2(-dz, dx);
      mesh.rotation.z = Math.atan2(dy, horiz);
    }
    target.add(mesh);
  }

  function addBakedParts(target: THREE.Group, proto: THREE.Group): void {
    const parts = bakeGroupToParts(proto, regGeo);
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      const mesh = new THREE.Mesh(p.geo, p.mat);
      mesh.receiveShadow = p.receiveShadow;
      target.add(mesh);
    }
  }

  function buildRiverBlock(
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
    const lightAnchors: LightAnchor[] = [];
    const staticCasters: StaticShadowCaster[] = [];

    const isWest = bx === RIVER_WEST_BX;
    const bankSign = isWest ? -1 : 1; // west bank at lx < 0, east bank at lx > 0
    const zone = getCityZone(bx, bz);
    const toLocalX = (dxFromRiverCenter: number) => RIVER_CENTER_X + dxFromRiverCenter - cx;

    // 1. Water surface & submerged riverbed
    const riverWaterMesh = new THREE.Mesh(waterGeo, mats.oceanWater);
    riverWaterMesh.position.set(isWest ? 4.25 : -4.25, WATER_LEVEL_Y, 0);
    riverWaterMesh.receiveShadow = false;
    surfaceGroup.add(riverWaterMesh);

    const staticProto = new THREE.Group();

    const riverBed = new THREE.Mesh(new THREE.PlaneGeometry(62.0, GRID_STEP), bedMat);
    riverBed.rotation.x = -Math.PI / 2;
    riverBed.position.set(isWest ? 4.25 : -4.25, -5.2, 0);
    staticProto.add(riverBed);

    // 2. Bank & embankment along outer edge (|lx| in [26.5, 35.0])
    const promStartZ = -26.5;
    const promEndZ = bz === WATERFRONT_BZ ? 35.0 : 26.5;
    const promLen = promEndZ - promStartZ;
    const promMidZ = (promStartZ + promEndZ) * 0.5;

    // Outer half-avenue asphalt strip (sx = -5 on west bank, sx = -3 on east bank)
    const roadStrip = new THREE.Mesh(
      applyBoxWorldUVs(new THREE.BoxGeometry(6.0, 0.24, GRID_STEP), 6.0, 0.24, GRID_STEP, 24),
      mats.asphalt
    );
    roadStrip.position.set(bankSign * 32.0, -0.12, 0);
    roadStrip.receiveShadow = true;
    staticProto.add(roadStrip);

    // Riverside promenade sidewalk (stops cleanly at bridge parapets)
    const promSidewalk = new THREE.Mesh(
      applyBoxWorldUVs(new THREE.BoxGeometry(2.5, 0.28, promLen), 2.5, 0.28, promLen, 18),
      zone === 'country' ? earthBankMat : mats.sidewalk
    );
    promSidewalk.position.set(bankSign * 27.75, 0.0, promMidZ);
    promSidewalk.receiveShadow = true;
    staticProto.add(promSidewalk);

    // Guard wall & embankment below promenade down into water
    if (zone === 'downtown') {
      const quayWall = new THREE.Mesh(
        applyBoxWorldUVs(new THREE.BoxGeometry(1.1, 4.44, promLen), 1.1, 4.44, promLen, 18),
        mats.limestone
      );
      quayWall.position.set(bankSign * 26.5, -1.98, promMidZ);
      staticProto.add(quayWall);

      // Balustrade rail & limestone piers every ~13m
      const rail = new THREE.Mesh(
        new THREE.BoxGeometry(0.28, 0.16, promLen),
        mats.limestone
      );
      rail.position.set(bankSign * 26.62, 1.10, promMidZ);
      staticProto.add(rail);
      const lowCurb = new THREE.Mesh(
        new THREE.BoxGeometry(0.42, 0.28, promLen),
        mats.limestone
      );
      lowCurb.position.set(bankSign * 26.62, 0.28, promMidZ);
      staticProto.add(lowCurb);
      for (let pz = promStartZ + 1.0; pz <= promEndZ - 0.5; pz += 13.0) {
        const pier = new THREE.Mesh(new THREE.BoxGeometry(0.56, 1.18, 0.56), mats.limestone);
        pier.position.set(bankSign * 26.62, 0.72, pz);
        staticProto.add(pier);
      }
      for (let bzPos = promStartZ + 2.5; bzPos < promEndZ - 1.5; bzPos += 2.6) {
        const bal = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.68, 0.14), castIronMat);
        bal.position.set(bankSign * 26.62, 0.72, bzPos);
        staticProto.add(bal);
      }

      // Two warm streetlamps along the riverside walk
      for (const lzLamp of [-13.5, 13.5]) {
        const lamp = buildStreetlamp(mats);
        lamp.position.set(bankSign * 28.4, 0.14, lzLamp);
        surfaceGroup.add(lamp);
        pushLightAnchor(
          lightAnchors,
          cx,
          cz,
          0,
          bankSign * 28.4,
          5.5,
          lzLamp,
          0xffd796,
          14,
          24,
          1.0,
          rng() * Math.PI * 2,
          false
        );
      }
    } else if (zone === 'midtown') {
      const bankWall = new THREE.Mesh(
        applyBoxWorldUVs(new THREE.BoxGeometry(1.0, 4.34, promLen), 1.0, 4.34, promLen, 18),
        mats.sootConcrete
      );
      bankWall.position.set(bankSign * 26.5, -2.03, promMidZ);
      staticProto.add(bankWall);

      const verge = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.12, promLen), grassBankMat);
      verge.position.set(bankSign * 27.3, 0.15, promMidZ);
      staticProto.add(verge);

      const ironRail = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.94, promLen), castIronMat);
      ironRail.position.set(bankSign * 26.62, 0.61, promMidZ);
      staticProto.add(ironRail);

      for (const tz of [-16, 0, 16]) {
        if (tz < promStartZ + 2 || tz > promEndZ - 2) continue;
        const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.28, 2.8, 7), barkMat);
        trunk.position.set(bankSign * 27.8, 1.54, tz);
        const crown = new THREE.Mesh(new THREE.DodecahedronGeometry(1.85, 0), leafMat);
        crown.position.set(bankSign * 27.8, 4.0, tz);
        staticProto.add(trunk, crown);
      }

      const lamp = buildStreetlamp(mats);
      lamp.position.set(bankSign * 28.4, 0.14, 0);
      surfaceGroup.add(lamp);
      pushLightAnchor(
        lightAnchors,
        cx,
        cz,
        0,
        bankSign * 28.4,
        5.5,
        0,
        0xffd796,
        14,
        24,
        1.0,
        rng() * Math.PI * 2,
        false
      );
    } else {
      // Country natural sloped grassy bank + coastal boulders + timber post-and-rail fence
      const slope = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.6, promLen), grassBankMat);
      slope.position.set(bankSign * 25.4, -1.05, promMidZ);
      slope.rotation.z = bankSign * 0.56;
      staticProto.add(slope);

      for (let ri = 0; ri < 10; ri++) {
        const rz = promStartZ + 2.0 + rng() * (promLen - 4.0);
        const rx = bankSign * (24.4 + rng() * 2.2);
        const rr = 0.65 + rng() * 1.1;
        const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(rr, 0), riverRockMat);
        rock.position.set(rx, -1.9 + rr * 0.3, rz);
        rock.scale.set(1.2, 0.65, 1.0);
        staticProto.add(rock);
      }

      for (let pz = promStartZ + 1.0; pz <= promEndZ - 0.5; pz += 5.0) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.05, 0.18), timberFenceMat);
        post.position.set(bankSign * 26.8, 0.65, pz);
        staticProto.add(post);
      }
      const railTop = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.12, promLen), timberFenceMat);
      railTop.position.set(bankSign * 26.8, 1.0, promMidZ);
      const railMid = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.12, promLen), timberFenceMat);
      railMid.position.set(bankSign * 26.8, 0.62, promMidZ);
      staticProto.add(railTop, railMid);
    }

    // Solid bank guard collider so walking players never step into the river
    colliders.push(
      localBoxToWorldAABB(cx, cz, 0, bankSign * 26.65, promMidZ, 0.38, promLen * 0.5, 2.2, -3.0)
    );

    // Harbor-mouth Art Deco beacon pylon at bz = WATERFRONT_BZ
    if (bz === WATERFRONT_BZ) {
      const pylonX = bankSign * 27.6;
      const pylonZ = 33.0;
      const base = new THREE.Mesh(new THREE.BoxGeometry(2.6, 2.2, 2.6), mats.limestone);
      base.position.set(pylonX, 0.2, pylonZ);
      const shaft = new THREE.Mesh(new THREE.BoxGeometry(1.5, 8.6, 1.5), mats.limestone);
      shaft.position.set(pylonX, 5.4, pylonZ);
      const crown = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.7, 1.9), mats.agedBrass);
      crown.position.set(pylonX, 10.0, pylonZ);
      const lantern = new THREE.Mesh(
        new THREE.SphereGeometry(0.65, 10, 8),
        isWest ? portBeaconMat : starboardBeaconMat
      );
      lantern.position.set(pylonX, 10.95, pylonZ);
      staticProto.add(base, shaft, crown, lantern);
      const beaconColor = isWest ? 0xff4433 : 0x33dd77;
      pushLightAnchor(
        lightAnchors,
        cx,
        cz,
        0,
        pylonX,
        10.95,
        pylonZ,
        beaconColor,
        24,
        42,
        1.0,
        rng() * Math.PI * 2,
        false
      );
      colliders.push(localBoxToWorldAABB(cx, cz, 0, pylonX, pylonZ, 1.35, 1.35, 11.5, -1.0));
      skyObstacles.push(localBoxToWorldAABB(cx, cz, 0, pylonX, pylonZ, 1.35, 1.35, 12.0, -1.0));
    }

    // 3. Fancy E-W Road Bridge centered on north edge (sz = bz, lz = -35.0)
    const bridgeZ = -35.0;
    const dxMin = isWest ? -RIVER_BRIDGE_HALF_SPAN : 0;
    const dxMax = isWest ? 0 : RIVER_BRIDGE_HALF_SPAN;
    const segCount = 12;
    const stepDx = (dxMax - dxMin) / segCount;

    for (let i = 0; i < segCount; i++) {
      const dx0 = dxMin + i * stepDx;
      const dx1 = dx0 + stepDx;
      const y0 = evalBridgeBaseYAtDx(dx0);
      const y1 = evalBridgeBaseYAtDx(dx1);
      const dxM = (dx0 + dx1) * 0.5;
      const yM = (y0 + y1) * 0.5;
      const lxM = toLocalX(dxM);
      const segLen = Math.hypot(dx1 - dx0, y1 - y0);
      const rotZ = Math.atan2(y1 - y0, dx1 - dx0);

      const deck = new THREE.Mesh(
        applyBoxWorldUVs(new THREE.BoxGeometry(segLen + 0.08, 0.36, 12.0), segLen + 0.08, 0.36, 12.0, 12),
        mats.asphalt
      );
      deck.position.set(lxM, yM - 0.18, bridgeZ);
      deck.rotation.z = rotZ;
      deck.receiveShadow = true;
      staticProto.add(deck);

      const girder = new THREE.Mesh(
        new THREE.BoxGeometry(segLen + 0.08, 0.95, 15.6),
        bridgeSteelMat
      );
      girder.position.set(lxM, yM - 0.78, bridgeZ);
      girder.rotation.z = rotZ;
      staticProto.add(girder);

      for (const side of [-1, 1] as const) {
        const sw = new THREE.Mesh(
          applyBoxWorldUVs(new THREE.BoxGeometry(segLen + 0.08, 0.48, 2.25), segLen + 0.08, 0.48, 2.25, 12),
          mats.sidewalk
        );
        sw.position.set(lxM, yM - 0.06, bridgeZ + side * 7.125);
        sw.rotation.z = rotZ;
        sw.receiveShadow = true;
        staticProto.add(sw);

        const parapet = new THREE.Mesh(
          new THREE.BoxGeometry(segLen + 0.06, 1.05, 0.46),
          zone === 'country' ? bridgeSteelMat : mats.limestone
        );
        parapet.position.set(lxM, yM + 0.68, bridgeZ + side * 8.45);
        parapet.rotation.z = rotZ;
        staticProto.add(parapet);
      }
    }

    // Bridge parapet colliders keeping players safely on the sidewalks
    const brMidX = toLocalX((dxMin + dxMax) * 0.5);
    const brHalfX = (dxMax - dxMin) * 0.5;
    for (const side of [-1, 1] as const) {
      colliders.push(
        localBoxToWorldAABB(cx, cz, 0, brMidX, bridgeZ + side * 8.45, brHalfX, 0.30, 5.5, -1.0)
      );
    }

    // Alternating fancy bridge superstructure styles
    const style = zone === 'country' ? 3 : Math.abs(bz) % 3;

    if (style === 0) {
      // Style 0: Grand Art Deco Twin-Tower Suspension Bridge
      const towerDx = bankSign * 33.0;
      const towerLx = toLocalX(towerDx);
      const cutwater = new THREE.Mesh(new THREE.BoxGeometry(5.6, 5.8, 21.0), mats.limestone);
      cutwater.position.set(towerLx, -2.6, bridgeZ);
      staticProto.add(cutwater);
      for (const side of [-1, 1] as const) {
        const legZ = bridgeZ + side * 8.5;
        const legLow = new THREE.Mesh(new THREE.BoxGeometry(3.2, 16.5, 2.4), mats.limestone);
        legLow.position.set(towerLx, 7.6, legZ);
        const legTop = new THREE.Mesh(new THREE.BoxGeometry(2.4, 9.2, 1.8), mats.limestone);
        legTop.position.set(towerLx, 20.0, legZ);
        const finial = new THREE.Mesh(new THREE.BoxGeometry(1.1, 2.4, 1.1), mats.agedBrass);
        finial.position.set(towerLx, 25.5, legZ);
        const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.45, 8, 6), amberGlobeMat);
        beacon.position.set(towerLx, 27.0, legZ);
        staticProto.add(legLow, legTop, finial, beacon);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, towerLx, 12.0, legZ, 3.2, 24.0, 2.4);
        pushLightAnchor(
          lightAnchors,
          cx,
          cz,
          0,
          towerLx,
          27.0,
          legZ,
          0xffd584,
          18,
          36,
          1.0,
          rng() * Math.PI * 2,
          false
        );
      }
      const crossLow = new THREE.Mesh(new THREE.BoxGeometry(2.0, 2.2, 17.4), mats.limestone);
      crossLow.position.set(towerLx, 14.5, bridgeZ);
      const crossHigh = new THREE.Mesh(new THREE.BoxGeometry(2.2, 2.4, 17.4), mats.limestone);
      crossHigh.position.set(towerLx, 21.5, bridgeZ);
      staticProto.add(crossLow, crossHigh);
      skyObstacles.push(localBoxToWorldAABB(cx, cz, 0, towerLx, bridgeZ, 2.0, 10.0, 27.5, -1.0));

      // Parabolic main suspension cables + vertical suspender rods
      const evalCableY = (dx: number): number => {
        const adx = Math.abs(dx);
        if (adx <= 33.0) {
          const u = adx / 33.0;
          return 5.2 + (23.0 - 5.2) * u * u;
        }
        const u = (66.0 - adx) / 33.0;
        return 1.6 + (23.0 - 1.6) * u * u;
      };
      const cableSegs = 10;
      for (let i = 0; i < cableSegs; i++) {
        const d0 = dxMin + (i / cableSegs) * (dxMax - dxMin);
        const d1 = dxMin + ((i + 1) / cableSegs) * (dxMax - dxMin);
        const y0 = evalCableY(d0);
        const y1 = evalCableY(d1);
        for (const side of [-1, 1] as const) {
          addBeamBetween(
            staticProto,
            toLocalX(d0),
            y0,
            bridgeZ + side * 8.45,
            toLocalX(d1),
            y1,
            bridgeZ + side * 8.45,
            0.46,
            0.46,
            castIronMat
          );
        }
      }
      for (let dAbs = 6.6; dAbs < 66.0; dAbs += 6.6) {
        if (Math.abs(dAbs - 33.0) < 2.2) continue;
        const d = bankSign * dAbs;
        const cy = evalCableY(d);
        const dy = evalBridgeBaseYAtDx(d);
        const rodLen = Math.max(0.4, cy - dy);
        for (const side of [-1, 1] as const) {
          const rod = new THREE.Mesh(new THREE.BoxGeometry(0.14, rodLen, 0.14), bridgeSteelMat);
          rod.position.set(toLocalX(d), dy + rodLen * 0.5, bridgeZ + side * 8.45);
          staticProto.add(rod);
        }
      }
      for (const lDx of [16.0, 50.0]) {
        const lx = toLocalX(bankSign * lDx);
        const ly = evalBridgeBaseYAtDx(bankSign * lDx) + 0.18;
        const lamp = buildStreetlamp(mats);
        lamp.position.set(lx, ly, bridgeZ + 7.5);
        surfaceGroup.add(lamp);
        pushLightAnchor(
          lightAnchors,
          cx,
          cz,
          0,
          lx,
          ly + 5.2,
          bridgeZ + 7.5,
          0xffd796,
          14,
          24,
          1.0,
          rng() * Math.PI * 2,
          false
        );
      }
    } else if (style === 1) {
      // Style 1: Monumental Riveted Steel Through-Arch Bridge
      const pylonLx = toLocalX(bankSign * 60.0);
      for (const side of [-1, 1] as const) {
        const pz = bridgeZ + side * 8.6;
        const pylon = new THREE.Mesh(new THREE.BoxGeometry(3.8, 10.6, 2.8), mats.limestone);
        pylon.position.set(pylonLx, 4.9, pz);
        const cap = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.8, 3.2), mats.agedBrass);
        cap.position.set(pylonLx, 10.4, pz);
        const globe = new THREE.Mesh(new THREE.SphereGeometry(0.55, 8, 6), amberGlobeMat);
        globe.position.set(pylonLx, 11.3, pz);
        staticProto.add(pylon, cap, globe);
        pushLightAnchor(
          lightAnchors,
          cx,
          cz,
          0,
          pylonLx,
          11.3,
          pz,
          0xffd584,
          18,
          30,
          1.0,
          rng() * Math.PI * 2,
          false
        );
      }
      const evalArchY = (dx: number): number => {
        const adx = Math.min(60.0, Math.abs(dx));
        const u = adx / 60.0;
        return 0.2 + 19.3 * (1 - u * u);
      };
      const archStart = isWest ? -60.0 : 0.0;
      const archEnd = isWest ? 0.0 : 60.0;
      const archSegs = 10;
      for (let i = 0; i < archSegs; i++) {
        const d0 = archStart + (i / archSegs) * (archEnd - archStart);
        const d1 = archStart + ((i + 1) / archSegs) * (archEnd - archStart);
        const y0 = evalArchY(d0);
        const y1 = evalArchY(d1);
        for (const side of [-1, 1] as const) {
          addBeamBetween(
            staticProto,
            toLocalX(d0),
            y0,
            bridgeZ + side * 8.4,
            toLocalX(d1),
            y1,
            bridgeZ + side * 8.4,
            1.15,
            0.85,
            bridgeSteelMat
          );
        }
        const dm = (d0 + d1) * 0.5;
        const ym = evalArchY(dm);
        if (ym > 7.5) {
          const strut = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.65, 16.8), bridgeSteelMat);
          strut.position.set(toLocalX(dm), ym, bridgeZ);
          staticProto.add(strut);
        }
      }
      for (let dAbs = 6.0; dAbs < 58.0; dAbs += 6.0) {
        const d = bankSign * dAbs;
        const ay = evalArchY(d);
        const dy = evalBridgeBaseYAtDx(d);
        if (ay > dy + 0.6) {
          const h = ay - dy;
          for (const side of [-1, 1] as const) {
            const hanger = new THREE.Mesh(new THREE.BoxGeometry(0.22, h, 0.22), castIronMat);
            hanger.position.set(toLocalX(d), dy + h * 0.5, bridgeZ + side * 8.4);
            staticProto.add(hanger);
          }
        }
      }
      const lampLx = toLocalX(bankSign * 30.0);
      const lampLy = evalBridgeBaseYAtDx(bankSign * 30.0) + 0.18;
      const lamp = buildStreetlamp(mats);
      lamp.position.set(lampLx, lampLy, bridgeZ - 7.5);
      surfaceGroup.add(lamp);
      pushLightAnchor(
        lightAnchors,
        cx,
        cz,
        0,
        lampLx,
        lampLy + 5.2,
        bridgeZ - 7.5,
        0xffd796,
        14,
        24,
        1.0,
        rng() * Math.PI * 2,
        false
      );
    } else if (style === 2) {
      // Style 2: Beaux-Arts Triple-Span Stone & Cast-Iron Arch Viaduct
      const pierLx = toLocalX(bankSign * 22.0);
      const pierBase = new THREE.Mesh(new THREE.BoxGeometry(4.8, 8.6, 19.6), mats.limestone);
      pierBase.position.set(pierLx, -1.5, bridgeZ);
      staticProto.add(pierBase);
      for (const side of [-1, 1] as const) {
        const oz = bridgeZ + side * 8.6;
        const obelisk = new THREE.Mesh(new THREE.BoxGeometry(1.3, 6.2, 1.3), mats.limestone);
        obelisk.position.set(pierLx, 5.6, oz);
        const globe = new THREE.Mesh(new THREE.SphereGeometry(0.48, 8, 6), amberGlobeMat);
        globe.position.set(pierLx, 9.1, oz);
        staticProto.add(obelisk, globe);
        pushLightAnchor(
          lightAnchors,
          cx,
          cz,
          0,
          pierLx,
          9.1,
          oz,
          0xffd584,
          16,
          28,
          1.0,
          rng() * Math.PI * 2,
          false
        );
      }
      // Underside arch ribs spanning abutment->pier and pier->midspan
      const addUnderArch = (dA: number, dB: number, crownY: number, springY: number) => {
        const mid = (dA + dB) * 0.5;
        const half = Math.abs(dB - dA) * 0.5;
        const segs = 6;
        for (let i = 0; i < segs; i++) {
          const x0 = dA + (i / segs) * (dB - dA);
          const x1 = dA + ((i + 1) / segs) * (dB - dA);
          const u0 = (x0 - mid) / half;
          const u1 = (x1 - mid) / half;
          const y0 = springY + (crownY - springY) * (1 - u0 * u0);
          const y1 = springY + (crownY - springY) * (1 - u1 * u1);
          for (const side of [-1, 1] as const) {
            addBeamBetween(
              staticProto,
              toLocalX(x0),
              y0,
              bridgeZ + side * 7.6,
              toLocalX(x1),
              y1,
              bridgeZ + side * 7.6,
              0.72,
              0.75,
              mats.limestone
            );
          }
        }
      };
      if (isWest) {
        addUnderArch(-62, -22, 0.25, -2.1);
        addUnderArch(-22, 22, 1.85, -2.1);
      } else {
        addUnderArch(22, 62, 0.25, -2.1);
      }
    } else {
      // Style 3 (Country): Classic Riveted Steel Warren Truss Bridge
      const pierLx = toLocalX(bankSign * 22.0);
      const pierBase = new THREE.Mesh(new THREE.BoxGeometry(3.8, 7.6, 17.8), mats.sootConcrete);
      pierBase.position.set(pierLx, -2.1, bridgeZ);
      staticProto.add(pierBase);

      const panels = 6;
      for (let i = 0; i < panels; i++) {
        const d0 = dxMin + (i / panels) * (dxMax - dxMin);
        const d1 = dxMin + ((i + 1) / panels) * (dxMax - dxMin);
        const y0 = evalBridgeBaseYAtDx(d0);
        const y1 = evalBridgeBaseYAtDx(d1);
        const top0 = y0 + 5.6;
        const top1 = y1 + 5.6;
        for (const side of [-1, 1] as const) {
          const sz = bridgeZ + side * 8.4;
          // Top chord
          addBeamBetween(
            staticProto,
            toLocalX(d0),
            top0,
            sz,
            toLocalX(d1),
            top1,
            sz,
            0.48,
            0.48,
            bridgeSteelMat
          );
          // Warren diagonal
          if (i % 2 === 0) {
            addBeamBetween(
              staticProto,
              toLocalX(d0),
              y0,
              sz,
              toLocalX(d1),
              top1,
              sz,
              0.34,
              0.34,
              bridgeSteelMat
            );
          } else {
            addBeamBetween(
              staticProto,
              toLocalX(d0),
              top0,
              sz,
              toLocalX(d1),
              y1,
              sz,
              0.34,
              0.34,
              bridgeSteelMat
            );
          }
        }
        // Overhead portal strut
        const strut = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.42, 16.8), bridgeSteelMat);
        strut.position.set(toLocalX(d0), top0, bridgeZ);
        staticProto.add(strut);
      }
    }

    addBakedParts(surfaceGroup, staticProto);

    const staticShadow = finalizeBlockShadowMesh(staticCasters);
    const boundingBox = new THREE.Box3(
      new THREE.Vector3(cx - 42, -6, cz - 46),
      new THREE.Vector3(cx + 42, 30, cz + 42)
    );

    return {
      key,
      bx,
      bz,
      kind: 'river',
      name:
        zone === 'country'
          ? 'North River Valley'
          : zone === 'midtown'
          ? 'Midtown River Crossing'
          : 'North River Channel',
      group: blockGroup,
      surfaceGroup,
      riverWaterMesh,
      boundingBox,
      colliders,
      skyObstacles,
      artifacts: [],
      shadowVolumeMesh: staticShadow.mesh,
      shadowVolumeBounds: staticShadow.bounds,
      lightAnchors,
    };
  }

  /**
   * Attaches a watertight subaqueous cast-iron & concrete Green Line double-track tunnel
   * beneath the riverbed. Top of roof sits at y = -2.35 (0.15m below WATER_LEVEL_Y = -2.2),
   * bottom at y = -2.61 (cleanly clearing subway train roofs at y ≈ -2.97).
   */
  function attachRiverGreenLineSubwayTunnel(
    rec: CityBlockRecord,
    rng: () => number
  ): void {
    const cx = rec.bx * GRID_STEP;
    const cz = rec.bz * GRID_STEP;
    if (!rec.undergroundGroup) {
      const ug = new THREE.Group();
      rec.group.add(ug);
      rec.undergroundGroup = ug;
    }

    const proto = new THREE.Group();
    const ballast = new THREE.Mesh(
      applyBoxWorldUVs(new THREE.BoxGeometry(70, 0.3, 10.65), 70, 0.3, 10.65, 48, 10.65),
      mats.gravelBallast
    );
    ballast.position.set(0, -7.4, 9.4);
    proto.add(ballast);

    const railZs = [6.0, 7.4, 11.4, 12.8];
    for (let i = 0; i < railZs.length; i++) {
      const rail = new THREE.Mesh(subRailGeo, mats.agedBrass);
      rail.position.set(0, -7.12, railZs[i]);
      proto.add(rail);
    }

    const tieGeoProto = subTieGeo;
    for (let i = 0; i < 50; i++) {
      const tx = -34.3 + i * 1.4;
      const tN = new THREE.Mesh(tieGeoProto, mats.mahoganyWood);
      tN.position.set(tx, -7.2, 6.7);
      const tS = new THREE.Mesh(tieGeoProto, mats.mahoganyWood);
      tS.position.set(tx, -7.2, 12.1);
      proto.add(tN, tS);
    }

    // Center support columns & riveted cast-iron tunnel rib rings every 5m
    const ugCasters: StaticShadowCaster[] = [];
    for (let lx = -32.5; lx <= 32.5; lx += 5.0) {
      const col = new THREE.Mesh(subMidColGeo, mats.rustedIron);
      col.position.set(lx, -4.925, 9.4);
      proto.add(col);
      const ribN = new THREE.Mesh(new THREE.BoxGeometry(0.36, 4.95, 0.28), castIronMat);
      ribN.position.set(lx, -4.925, 4.18);
      const ribS = new THREE.Mesh(new THREE.BoxGeometry(0.36, 4.95, 0.28), castIronMat);
      ribS.position.set(lx, -4.925, 14.62);
      const ribTop = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.16, 10.65), castIronMat);
      ribTop.position.set(lx, -2.68, 9.4);
      proto.add(ribN, ribS, ribTop);
      pushStaticBoxCaster(ugCasters, cx, cz, 0, lx, -4.925, 9.4, 0.34, 4.75, 0.34);
    }

    // Submerged watertight concrete roof: center -2.48, height 0.26 -> top -2.35 < WATER_LEVEL_Y (-2.2)
    const roof = new THREE.Mesh(
      applyBoxWorldUVs(new THREE.BoxGeometry(70.0, 0.26, 12.2), 70.0, 0.26, 12.2, 12),
      mats.sootConcrete
    );
    roof.position.set(0, -2.48, 9.4);
    const sideN = new THREE.Mesh(
      applyBoxWorldUVs(new THREE.BoxGeometry(70.0, 5.0, 0.45), 70.0, 5.0, 0.45, 12),
      mats.sootConcrete
    );
    sideN.position.set(0, -4.95, 3.85);
    const sideS = new THREE.Mesh(
      applyBoxWorldUVs(new THREE.BoxGeometry(70.0, 5.0, 0.45), 70.0, 5.0, 0.45, 12),
      mats.sootConcrete
    );
    sideS.position.set(0, -4.95, 14.95);
    proto.add(roof, sideN, sideS);

    const sigR = new THREE.Mesh(subSigGeo, ctx.redSigMat);
    sigR.position.set(16, -3.55, 9.4);
    const sigG = new THREE.Mesh(subSigGeo, ctx.greenSigMat);
    sigG.position.set(-16, -3.55, 9.4);
    proto.add(sigR, sigG);

    const sconceXs = [-22, 0, 22];
    for (let i = 0; i < sconceXs.length; i++) {
      const lx = sconceXs[i];
      for (const wz of [4.24, 14.56]) {
        const shade = new THREE.Mesh(subWallLampShadeGeo, mats.agedBrass);
        shade.position.set(lx, -3.05, wz);
        const bulb = new THREE.Mesh(subWallLampBulbGeo, subWallLampBulbMat);
        bulb.position.set(lx, -3.16, wz);
        proto.add(shade, bulb);
      }
    }

    addBakedParts(rec.undergroundGroup, proto);

    // Colliders keeping underground players inside tunnel walls
    rec.colliders.push(
      localBoxToWorldAABB(cx, cz, 0, 0, 3.85, 35.0, 0.3, -2.35, -7.6),
      localBoxToWorldAABB(cx, cz, 0, 0, 14.95, 35.0, 0.3, -2.35, -7.6)
    );

    pushStaticBoxCaster(ugCasters, cx, cz, 0, 0, -4.95, 3.85, 70.0, 5.0, 0.45);
    pushStaticBoxCaster(ugCasters, cx, cz, 0, 0, -4.95, 14.95, 70.0, 5.0, 0.45);
    if (!rec.undergroundOccluders) {
      rec.undergroundOccluders = [];
    }
    const ewOccs: StaticOccluderRecord[] = [];
    for (let i = 0; i < ugCasters.length; i++) {
      const occ = buildStaticOccluderRecord(ugCasters[i]);
      ewOccs.push(occ);
      rec.undergroundOccluders.push(occ);
    }
    if (!rec.tunnelLights) {
      rec.tunnelLights = [];
    }
    const cosInnerEw = Math.cos(0.45);
    const cosOuterEw = Math.cos(1.22);
    const sinOuterEw = Math.sin(1.22);
    for (let tIdx = 0; tIdx < sconceXs.length; tIdx++) {
      const lx = sconceXs[tIdx];
      for (const wz of [4.24, 14.56]) {
        pushLightAnchor(
          rec.lightAnchors,
          cx,
          cz,
          0,
          lx,
          -3.16,
          wz,
          0xffb866,
          9.5,
          22,
          1.45,
          rng() * Math.PI * 2,
          true,
          undefined,
          true
        );
        const isNorth = wz < 9.4;
        const cone: ConeLightData = {
          id: `${rec.key}_river_ew_sconce_${isNorth ? 'n' : 's'}_${tIdx}`,
          origin: new THREE.Vector3(cx + lx, -3.16, cz + wz),
          direction: new THREE.Vector3(0, -0.46, isNorth ? 0.888 : -0.888).normalize(),
          cosInner: cosInnerEw,
          cosOuter: cosOuterEw,
          sinOuter: sinOuterEw,
          range: 19.5,
          color: 0xffb866,
          intensity: 0.48,
          isUnderground: true,
        };
        cone.staticShadowGeometry = buildStaticPerspectiveShadowVolumeGeometry(
          ewOccs,
          cone,
          23.5,
          -1,
          -1,
          0.035
        );
        rec.tunnelLights.push(cone);
      }
    }

    rec.boundingBox.min.y = Math.min(rec.boundingBox.min.y, -12);
    rec.boundingBox.min.x = Math.min(rec.boundingBox.min.x, cx - 38);
    rec.boundingBox.max.x = Math.max(rec.boundingBox.max.x, cx + 38);
  }

  return {
    buildRiverBlock,
    attachRiverGreenLineSubwayTunnel,
  };
}
