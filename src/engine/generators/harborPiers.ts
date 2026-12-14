import * as THREE from 'three';
import {
  CollisionBox,
  HarborWalkableZone,
  HotelFloorSlab,
  HotelStairFlight,
  LightAnchor,
} from '../../types/world';
import { hashCoords } from '../../utils/prng';
import {
  StaticShadowCaster,
  createClosedPrismOccluderTemplate,
} from '../shadowVolumes';
import {
  CityBuilderContext,
  applyBoxWorldUVs,
  localBoxToWorldAABB,
  pushLightAnchor,
} from './shared';
import { StreetPropsGenerator } from './streetProps';
import { WATER_LEVEL_Y } from './titanic';

export const HARBOR_PIER_START_Z = 35.0; // Local Z matching world SEAWALL_Z (105.0)
export const HARBOR_PIER_DECK_Y = 0.24;

export interface HarborPierLayout {
  pierCenterX: number;
  pierWidth: number;
  pierMinX: number;
  pierMaxX: number;
  pierStartZ: number;
  pierEndZ: number;
  pierLength: number;
  rowboatCount: 0 | 1 | 2;
  hasCargoShip: boolean;
  shipSide: -1 | 1;
  shipSizeT: number;
  shipLen: number;
  shipBeam: number;
  bowDir: -1 | 1;
}

export function getHarborPierLayout(seed: number, bx: number): HarborPierLayout {
  const h = hashCoords(seed, bx, 1, 881);
  const h2 = hashCoords(seed, bx, 1, 1453);

  // Showcase variety right beside Pier 54 (bx = -2, -1, +1, +2, +3); ~1/3 cargo ships across the infinite harbor
  let hasCargoShip: boolean;
  if (bx === 1 || bx === -2 || bx === 3) {
    hasCargoShip = true;
  } else if (bx === -1 || bx === 2) {
    hasCargoShip = false;
  } else {
    hasCargoShip = h % 3 === 0;
  }

  let rowboatCount: 0 | 1 | 2;
  if (bx === -1) rowboatCount = 2;
  else if (bx === 1) rowboatCount = 1;
  else if (bx === 2) rowboatCount = 0;
  else if (bx === -2) rowboatCount = 2;
  else rowboatCount = (((h >>> 3) % 3) as 0 | 1 | 2);

  // Keep cargo ships comfortably away from Titanic (west of bx=0) and Pier 54 (east of bx=0)
  const shipSide: -1 | 1 =
    bx === -1 ? -1 : bx === 1 ? 1 : ((h >>> 6) & 1) === 0 ? 1 : -1;

  // Ship size varies continuously from small coastal freighter (56m x 12m) to heavy ocean freighter (94m x 17.2m)
  let shipSizeT: number;
  if (bx === 1) shipSizeT = 0.48; // Medium Atlantic freighter right beside Pier 54
  else if (bx === -2) shipSizeT = 0.92; // Large heavy ocean freighter
  else if (bx === 3) shipSizeT = 0.08; // Compact coastal tramp steamer
  else shipSizeT = ((h2 % 1000) / 1000);

  const shipLen = THREE.MathUtils.lerp(56.0, 94.0, shipSizeT);
  const shipBeam = THREE.MathUtils.lerp(12.0, 17.2, shipSizeT);
  const bowDir: -1 | 1 = ((h2 >>> 5) & 1) === 0 ? 1 : -1;

  const pierWidth = hasCargoShip
    ? THREE.MathUtils.lerp(11.6, 13.0, shipSizeT)
    : 10.6 + ((h >>> 8) % 5) * 0.65;

  // Bias pier opposite the docked cargo ship so the combined pier+ship footprint stays well inside [-35, +35]
  let pierCenterX: number;
  if (hasCargoShip) {
    pierCenterX = -shipSide * 9.2;
  } else {
    const offsets = [-10.0, -4.5, 4.5, 9.5];
    pierCenterX = offsets[(h >>> 10) % offsets.length];
    if (bx === -1) pierCenterX = -9.0;
  }

  // Varying pier length: 38m..94m for regular piers; scales with ship length (74m..122m) for cargo-ship piers
  let pierLength: number;
  if (hasCargoShip) {
    pierLength = Math.round(shipLen + 18.0 + ((h2 >>> 8) % 12));
  } else {
    if (bx === -1) pierLength = 64.0;
    else if (bx === 2) pierLength = 42.0;
    else pierLength = 38.0 + ((h >>> 12) % 57);
  }

  return {
    pierCenterX,
    pierWidth,
    pierMinX: pierCenterX - pierWidth * 0.5,
    pierMaxX: pierCenterX + pierWidth * 0.5,
    pierStartZ: HARBOR_PIER_START_Z,
    pierEndZ: HARBOR_PIER_START_Z + pierLength,
    pierLength,
    rowboatCount,
    hasCargoShip,
    shipSide,
    shipSizeT,
    shipLen,
    shipBeam,
    bowDir,
  };
}

export interface HarborPiersGenerator {
  buildHarborPierAndVessels: (params: {
    bx: number;
    cx: number;
    cz: number;
    layout: HarborPierLayout;
    rng: () => number;
    surfaceGroup: THREE.Group;
    extGroup: THREE.Group;
    extTmpGeos: THREE.BufferGeometry[];
    colliders: CollisionBox[];
    skyObstacles: CollisionBox[];
    lightAnchors: LightAnchor[];
    staticCasters: StaticShadowCaster[];
  }) => HarborWalkableZone;
}

export function createHarborPiersGenerator(
  ctx: CityBuilderContext,
  streetProps: StreetPropsGenerator
): HarborPiersGenerator {
  const {
    seed,
    mats,
    redSigMat,
    greenSigMat,
    lampPoleOccluder,
    pushStaticBoxCaster,
    pushStaticPrismCaster,
  } = ctx;
  const { buildStreetlamp, lampGlobeGeo } = streetProps;

  const pierPilingOccluder = createClosedPrismOccluderTemplate(0.24, 0.28, 3.0, 6);
  const pierBollardOccluder = createClosedPrismOccluderTemplate(0.2, 0.24, 0.65, 8);
  const shipMastOccluder = createClosedPrismOccluderTemplate(0.24, 0.34, 15.0, 8);
  const shipFunnelOccluder = createClosedPrismOccluderTemplate(1.45, 1.55, 8.0, 10);

  function buildHarborPierAndVessels(params: {
    bx: number;
    cx: number;
    cz: number;
    layout: HarborPierLayout;
    rng: () => number;
    surfaceGroup: THREE.Group;
    extGroup: THREE.Group;
    extTmpGeos: THREE.BufferGeometry[];
    colliders: CollisionBox[];
    skyObstacles: CollisionBox[];
    lightAnchors: LightAnchor[];
    staticCasters: StaticShadowCaster[];
  }): HarborWalkableZone {
    const {
      bx,
      cx,
      cz,
      layout,
      rng,
      surfaceGroup,
      extGroup,
      extTmpGeos,
      colliders,
      skyObstacles,
      lightAnchors,
      staticCasters,
    } = params;

    const {
      pierCenterX,
      pierWidth,
      pierMinX,
      pierMaxX,
      pierStartZ,
      pierEndZ,
      pierLength,
      rowboatCount,
      hasCargoShip,
      shipSide,
      shipSizeT,
      shipLen,
      shipBeam,
      bowDir,
    } = layout;

    const floors: HotelFloorSlab[] = [];
    const stairs: HotelStairFlight[] = [];
    let zoneMinX = pierMinX - 2.0;
    let zoneMaxX = pierMaxX + 2.0;
    let zoneMinZ = pierStartZ - 1.0;
    let zoneMaxZ = pierEndZ + 2.0;

    const addBox = (
      w: number,
      h: number,
      d: number,
      x: number,
      y: number,
      z: number,
      mat: THREE.Material,
      uvRef = 0,
      rotX = 0,
      rotY = 0,
      rotZ = 0
    ) => {
      const geo =
        uvRef > 0
          ? applyBoxWorldUVs(new THREE.BoxGeometry(w, h, d), w, h, d, uvRef)
          : new THREE.BoxGeometry(w, h, d);
      extTmpGeos.push(geo);
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      if (rotX !== 0 || rotY !== 0 || rotZ !== 0) {
        m.rotation.set(rotX, rotY, rotZ);
      }
      extGroup.add(m);
    };

    const addCyl = (
      rt: number,
      rb: number,
      h: number,
      segs: number,
      x: number,
      y: number,
      z: number,
      mat: THREE.Material,
      rotX = 0,
      rotY = 0,
      rotZ = 0
    ) => {
      const geo = new THREE.CylinderGeometry(rt, rb, h, segs);
      extTmpGeos.push(geo);
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      if (rotX !== 0 || rotY !== 0 || rotZ !== 0) {
        m.rotation.set(rotX, rotY, rotZ);
      }
      extGroup.add(m);
    };

    const pushCol = (
      x0: number,
      x1: number,
      z0: number,
      z1: number,
      minY: number,
      maxY: number
    ) => {
      const a0 = Math.min(x0, x1);
      const a1 = Math.max(x0, x1);
      const b0 = Math.min(z0, z1);
      const b1 = Math.max(z0, z1);
      if (a1 - a0 < 0.02 || b1 - b0 < 0.02) return;
      colliders.push({
        minX: cx + a0,
        maxX: cx + a1,
        minZ: cz + b0,
        maxZ: cz + b1,
        minY,
        maxY,
      });
    };

    // Build stepped exterior companionway staircase & register walkable HotelStairFlight
    const buildWalkableStair = (
      flight: HotelStairFlight,
      stepCount: number,
      stepMat: THREE.Material,
      railMat: THREE.Material,
      addLeftRail = true,
      addRightRail = true
    ) => {
      stairs.push(flight);
      const isZ = flight.axis === 'z';
      const w = flight.maxX - flight.minX;
      const d = flight.maxZ - flight.minZ;
      const run = isZ ? d : w;
      const rise = flight.yHigh - flight.yLow;
      const stepRun = run / stepCount;
      const stepThick = Math.max(0.14, (rise / stepCount) * 1.15);

      for (let i = 0; i < stepCount; i++) {
        const t = (i + 0.5) / stepCount;
        const u = flight.dir === 1 ? t : 1 - t;
        const topY = THREE.MathUtils.lerp(flight.yLow, flight.yHigh, t);
        if (isZ) {
          const sz = THREE.MathUtils.lerp(flight.minZ, flight.maxZ, u);
          addBox(w - 0.14, stepThick, stepRun + 0.04, (flight.minX + flight.maxX) * 0.5, topY - stepThick * 0.5, sz, stepMat, 4);
        } else {
          const sx = THREE.MathUtils.lerp(flight.minX, flight.maxX, u);
          addBox(stepRun + 0.04, stepThick, d - 0.14, sx, topY - stepThick * 0.5, (flight.minZ + flight.maxZ) * 0.5, stepMat, 4);
        }
      }

      // Sloped steel stringers & handrails along both sides of the staircase
      const slopeLen = Math.hypot(run, rise);
      const pitch = Math.atan2(rise, run);
      const midX = (flight.minX + flight.maxX) * 0.5;
      const midZ = (flight.minZ + flight.maxZ) * 0.5;
      const midY = (flight.yLow + flight.yHigh) * 0.5;

      const sides: Array<{ enabled: boolean; sign: -1 | 1 }> = [
        { enabled: addLeftRail, sign: -1 },
        { enabled: addRightRail, sign: 1 },
      ];
      for (const sd of sides) {
        if (!sd.enabled) continue;
        if (isZ) {
          const rx = midX + sd.sign * (w * 0.5 - 0.05);
          const rotX = flight.dir === 1 ? -pitch : pitch;
          addBox(0.08, 0.22, slopeLen, rx, midY - 0.04, midZ, railMat, 0, rotX, 0, 0);
          addBox(0.07, 0.07, slopeLen, rx, midY + 0.96, midZ, railMat, 0, rotX, 0, 0);
          for (const endT of [0.06, 0.5, 0.94]) {
            const u = flight.dir === 1 ? endT : 1 - endT;
            const py = THREE.MathUtils.lerp(flight.yLow, flight.yHigh, endT);
            const pz = THREE.MathUtils.lerp(flight.minZ, flight.maxZ, u);
            addBox(0.07, 1.0, 0.07, rx, py + 0.48, pz, railMat);
          }
          pushCol(rx - 0.12, rx + 0.12, flight.minZ, flight.maxZ, flight.yLow - 0.2, flight.yHigh + 1.15);
        } else {
          const rz = midZ + sd.sign * (d * 0.5 - 0.05);
          const rotZ = flight.dir === 1 ? pitch : -pitch;
          addBox(slopeLen, 0.22, 0.08, midX, midY - 0.04, rz, railMat, 0, 0, 0, rotZ);
          addBox(slopeLen, 0.07, 0.07, midX, midY + 0.96, rz, railMat, 0, 0, 0, rotZ);
          for (const endT of [0.06, 0.5, 0.94]) {
            const u = flight.dir === 1 ? endT : 1 - endT;
            const py = THREE.MathUtils.lerp(flight.yLow, flight.yHigh, endT);
            const px = THREE.MathUtils.lerp(flight.minX, flight.maxX, u);
            addBox(0.07, 1.0, 0.07, px, py + 0.48, rz, railMat);
          }
          pushCol(flight.minX, flight.maxX, rz - 0.12, rz + 0.12, flight.yLow - 0.2, flight.yHigh + 1.15);
        }
      }
    };

    // =========================================================================
    // 1. WALKABLE TIMBER HARBOR PIER (varying length, pilings, bollards & lamps)
    // =========================================================================
    // Smooth entry ramp from quay promenade (y=0.14 at z=34.9) to pier deck (y=0.24 at z=37.4)
    addBox(pierWidth, 0.22, 2.5, pierCenterX, 0.08, pierStartZ + 1.25, mats.weatheredWood, 8, -0.04, 0, 0);
    stairs.push({
      minX: pierMinX + 0.2,
      maxX: pierMaxX - 0.2,
      minZ: pierStartZ - 0.1,
      maxZ: pierStartZ + 2.5,
      axis: 'z',
      dir: 1,
      yLow: 0.14,
      yHigh: HARBOR_PIER_DECK_Y,
    });

    // Main heavy planked pier deck slab (top flush at HARBOR_PIER_DECK_Y = 0.24)
    const mainDeckLen = pierLength - 2.4;
    const mainDeckMidZ = pierStartZ + 2.4 + mainDeckLen * 0.5;
    addBox(
      pierWidth,
      0.34,
      mainDeckLen,
      pierCenterX,
      HARBOR_PIER_DECK_Y - 0.17,
      mainDeckMidZ,
      mats.weatheredWood,
      10
    );
    floors.push({
      minX: pierMinX + 0.2,
      maxX: pierMaxX - 0.2,
      minZ: pierStartZ + 2.4,
      maxZ: pierEndZ - 0.2,
      y: HARBOR_PIER_DECK_Y,
    });

    // Heavy timber edge stringer curbs (mahoganyWood, sitting cleanly on deck y = 0.24..0.50)
    const curbH = 0.26;
    const curbY = HARBOR_PIER_DECK_Y + curbH * 0.5;
    addBox(0.32, curbH, pierLength - 0.4, pierMinX + 0.16, curbY, pierStartZ + pierLength * 0.5, mats.mahoganyWood, 6);
    addBox(0.32, curbH, pierLength - 0.4, pierMaxX - 0.16, curbY, pierStartZ + pierLength * 0.5, mats.mahoganyWood, 6);
    addBox(pierWidth - 0.66, curbH, 0.32, pierCenterX, curbY, pierEndZ - 0.16, mats.mahoganyWood, 6);

    // Creosote timber piling bents descending into water + horizontal cross-beams
    const pilingCols = [pierMinX + 0.55, pierCenterX - pierWidth * 0.18, pierCenterX + pierWidth * 0.18, pierMaxX - 0.55];
    for (let pz = pierStartZ + 3.0; pz <= pierEndZ - 0.8; pz += 6.5) {
      addBox(pierWidth - 0.4, 0.28, 0.28, pierCenterX, -0.22, pz, mats.mahoganyWood, 6);
      for (const px of pilingCols) {
        addCyl(0.24, 0.28, 5.1, 8, px, -2.65, pz, mats.mahoganyWood);
      }
      // Outer fender pilings sticking proudly above deck edge
      for (const fx of [pierMinX - 0.18, pierMaxX + 0.18]) {
        addCyl(0.21, 0.24, 5.6, 8, fx, -2.1, pz, mats.mahoganyWood);
        pushStaticPrismCaster(staticCasters, pierPilingOccluder, cx, cz, 0, fx, -0.8, pz);
      }
    }

    // Pierhead safety rail at seaward tip + side safety posts/chains (solid colliders prevent walking into water!)
    const addPierEdgeRail = (
      x0: number,
      z0: number,
      x1: number,
      z1: number,
      gapRanges: Array<[number, number]> = []
    ) => {
      const alongX = Math.abs(x1 - x0) >= Math.abs(z1 - z0);
      const start = alongX ? Math.min(x0, x1) : Math.min(z0, z1);
      const end = alongX ? Math.max(x0, x1) : Math.max(z0, z1);
      const fixed = alongX ? z0 : x0;
      const sortedGaps = [...gapRanges].sort((a, b) => a[0] - b[0]);
      const segs: Array<[number, number]> = [];
      let cur = start;
      for (const [g0, g1] of sortedGaps) {
        if (g1 <= cur || g0 >= end) continue;
        if (g0 > cur + 0.4) segs.push([cur, g0]);
        cur = Math.max(cur, g1);
      }
      if (end > cur + 0.4) segs.push([cur, end]);

      for (const [s0, s1] of segs) {
        const len = s1 - s0;
        const mid = (s0 + s1) * 0.5;
        const posts = Math.max(2, Math.round(len / 4.2) + 1);
        for (let p = 0; p < posts; p++) {
          const coord = s0 + (p / (posts - 1)) * len;
          const px = alongX ? coord : fixed;
          const pz = alongX ? fixed : coord;
          addBox(0.14, 0.86, 0.14, px, HARBOR_PIER_DECK_Y + 0.66, pz, mats.mahoganyWood);
        }
        if (alongX) {
          addBox(len, 0.08, 0.1, mid, HARBOR_PIER_DECK_Y + 1.06, fixed, mats.rustedIron);
          addBox(len, 0.06, 0.08, mid, HARBOR_PIER_DECK_Y + 0.68, fixed, mats.rustedIron);
          pushCol(s0 - 0.1, s1 + 0.1, fixed - 0.2, fixed + 0.2, HARBOR_PIER_DECK_Y - 0.2, HARBOR_PIER_DECK_Y + 1.8);
        } else {
          addBox(0.1, 0.08, len, fixed, HARBOR_PIER_DECK_Y + 1.06, mid, mats.rustedIron);
          addBox(0.08, 0.06, len, fixed, HARBOR_PIER_DECK_Y + 0.68, mid, mats.rustedIron);
          pushCol(fixed - 0.2, fixed + 0.2, s0 - 0.1, s1 + 0.1, HARBOR_PIER_DECK_Y - 0.2, HARBOR_PIER_DECK_Y + 1.8);
        }
      }
    };

    // Determine cargo ship gangway position ahead of time so pier rails leave a clean gap if needed
    const shipHalfLen = shipLen * 0.5;
    const shipHalfBeam = shipBeam * 0.5;
    const shipCenterX =
      shipSide > 0
        ? pierMaxX + 1.45 + shipHalfBeam
        : pierMinX - 1.45 - shipHalfBeam;
    const shipCenterZ = hasCargoShip
      ? Math.min(pierEndZ - shipHalfLen - 3.5, pierStartZ + 11.0 + shipHalfLen)
      : pierStartZ + pierLength * 0.5;

    const superHalfLen = shipLen * 0.132;
    // Boarding gangway meets the ship's open waist deck cleanly forward of Stair #1
    const gangShipS = superHalfLen + 3.25;
    const gangZ = shipCenterZ + bowDir * gangShipS;

    // Pier edge guardrails (leave clean open gap along ship-side boarding ramp when cargo ship is moored!)
    const shipRampGap: Array<[number, number]> = hasCargoShip
      ? [[gangZ - 11.8, gangZ + 1.8]]
      : [];
    addPierEdgeRail(
      pierMinX + 0.22,
      pierStartZ + 0.8,
      pierMinX + 0.22,
      pierEndZ - 0.22,
      shipSide < 0 ? shipRampGap : []
    );
    addPierEdgeRail(
      pierMaxX - 0.22,
      pierStartZ + 0.8,
      pierMaxX - 0.22,
      pierEndZ - 0.22,
      shipSide > 0 ? shipRampGap : []
    );
    addPierEdgeRail(pierMinX + 0.22, pierEndZ - 0.22, pierMaxX - 0.22, pierEndZ - 0.22);

    // Cast-iron mooring bollards along both pier sides (with cylindrical shadow casters!)
    for (let bzPos = pierStartZ + 8.0; bzPos <= pierEndZ - 4.0; bzPos += 14.0) {
      for (const side of [-1, 1] as const) {
        const bxPos = side < 0 ? pierMinX + 0.82 : pierMaxX - 0.82;
        // Skip bollard if it falls inside cargo ship boarding ramp footprint
        if (
          hasCargoShip &&
          side === shipSide &&
          bzPos >= gangZ - 12.2 &&
          bzPos <= gangZ + 2.4
        ) {
          continue;
        }
        addCyl(0.2, 0.24, 0.56, 8, bxPos, HARBOR_PIER_DECK_Y + 0.28, bzPos, mats.rustedIron);
        addCyl(0.26, 0.24, 0.1, 8, bxPos, HARBOR_PIER_DECK_Y + 0.58, bzPos, mats.rustedIron);
        pushStaticPrismCaster(staticCasters, pierBollardOccluder, cx, cz, 0, bxPos, HARBOR_PIER_DECK_Y + 0.32, bzPos);
      }
    }

    // Maritime Pier Lamps lighting the length of the pier + Pierhead Navigation Beacon
    const lampSide = hasCargoShip ? -shipSide : (bx % 2 === 0 ? 1 : -1);
    const lampX = lampSide < 0 ? pierMinX + 1.05 : pierMaxX - 1.05;
    for (let lz = pierStartZ + 14.0; lz <= pierEndZ - 8.0; lz += 26.0) {
      const lamp = buildStreetlamp(mats);
      lamp.position.set(lampX, HARBOR_PIER_DECK_Y, lz);
      surfaceGroup.add(lamp);
      pushStaticPrismCaster(staticCasters, lampPoleOccluder, cx, cz, 0, lampX, HARBOR_PIER_DECK_Y + 2.8, lz);
      pushLightAnchor(
        lightAnchors,
        cx,
        cz,
        0,
        lampX,
        HARBOR_PIER_DECK_Y + 5.5,
        lz,
        0xffc874,
        20,
        28,
        1.55,
        rng() * Math.PI * 2,
        false
      );
    }

    // Pierhead red/green navigation beacon post at seaward end
    const beaconX = pierCenterX;
    const beaconZ = pierEndZ - 1.0;
    addCyl(0.14, 0.18, 3.6, 8, beaconX, HARBOR_PIER_DECK_Y + 1.8, beaconZ, mats.rustedIron);
    addBox(0.54, 0.54, 0.54, beaconX, HARBOR_PIER_DECK_Y + 3.7, beaconZ, mats.agedBrass);
    const beaconGlobe = new THREE.Mesh(lampGlobeGeo, bx % 2 === 0 ? greenSigMat : redSigMat);
    beaconGlobe.position.set(beaconX, HARBOR_PIER_DECK_Y + 4.15, beaconZ);
    surfaceGroup.add(beaconGlobe);
    pushStaticPrismCaster(staticCasters, lampPoleOccluder, cx, cz, 0, beaconX, HARBOR_PIER_DECK_Y + 2.0, beaconZ);
    pushLightAnchor(
      lightAnchors,
      cx,
      cz,
      0,
      beaconX,
      HARBOR_PIER_DECK_Y + 4.2,
      beaconZ,
      bx % 2 === 0 ? 0x52d68a : 0xff5440,
      14,
      20,
      1.6,
      rng() * Math.PI * 2,
      false
    );

    // Small dockside cargo stack near the landward third of the pier (kept clear of center walkway & boarding ramp)
    const propSide = -lampSide;
    const propX = propSide < 0 ? pierMinX + 1.65 : pierMaxX - 1.65;
    const propZ = pierStartZ + 9.5;
    if (!hasCargoShip || propSide !== shipSide || Math.abs(propZ - (gangZ - 5.0)) > 9.5) {
      addBox(1.25, 1.05, 1.15, propX, HARBOR_PIER_DECK_Y + 0.525, propZ, mats.crateWood, 0, 0, 0.14, 0);
      addBox(0.86, 0.78, 0.86, propX + propSide * -0.1, HARBOR_PIER_DECK_Y + 1.445, propZ + 0.05, mats.crateWood, 0, 0, -0.22, 0);
      pushStaticBoxCaster(staticCasters, cx, cz, 0, propX, HARBOR_PIER_DECK_Y + 0.8, propZ, 1.25, 1.6, 1.15, 0, 0.14, 0);
      pushCol(propX - 0.72, propX + 0.72, propZ - 0.68, propZ + 0.68, HARBOR_PIER_DECK_Y, HARBOR_PIER_DECK_Y + 1.9);
    }

    // =========================================================================
    // 2. SMALL DOCKED WOODEN ROWBOATS (0 to 2 per pier, floating at water level)
    // =========================================================================
    const buildDockedRowboat = (
      side: -1 | 1,
      zPos: number,
      boatIdx: number
    ) => {
      const boatLen = 4.4 + (boatIdx % 2) * 0.45;
      const boatBeam = 1.56;
      const edgeX = side < 0 ? pierMinX : pierMaxX;
      const bxPos = edgeX + side * (boatBeam * 0.5 + 0.95);
      const yaw = (rng() - 0.5) * 0.24 + (boatIdx % 2 === 0 ? 0.05 : -0.06);
      const hullY = WATER_LEVEL_Y;

      const hullMats = [
        mats.silkIvory,
        mats.weatheredWood,
        ...(mats.truckPaints.length > 0 ? [mats.truckPaints[0], mats.truckPaints[1], mats.truckPaints[2]] : []),
      ];
      const hullMat = hullMats[hashCoords(seed, bx, boatIdx, 613) % hullMats.length];

      const boatGroup = new THREE.Group();
      boatGroup.position.set(bxPos, hullY, zPos);
      boatGroup.rotation.y = yaw;

      const addBoatPart = (
        w: number,
        h: number,
        d: number,
        px: number,
        py: number,
        pz: number,
        mat: THREE.Material,
        rx = 0,
        ry = 0,
        rz = 0
      ) => {
        const g = new THREE.BoxGeometry(w, h, d);
        extTmpGeos.push(g);
        const m = new THREE.Mesh(g, mat);
        m.position.set(px, py, pz);
        if (rx !== 0 || ry !== 0 || rz !== 0) m.rotation.set(rx, ry, rz);
        boatGroup.add(m);
      };

      // Flat plank keel & hull bottom resting in water
      addBoatPart(boatBeam * 0.66, 0.14, boatLen * 0.72, 0, -0.12, -0.1, mats.weatheredWood);
      // Angled port & starboard clinker hull sides (open hollow interior!)
      for (const hs of [-1, 1] as const) {
        // Midship hull side planks
        addBoatPart(0.09, 0.58, boatLen * 0.56, hs * (boatBeam * 0.43), 0.16, -0.15, hullMat, 0, 0, -hs * 0.24);
        // Tapered bow sheer planking converging to stem
        addBoatPart(0.09, 0.6, boatLen * 0.34, hs * (boatBeam * 0.24), 0.2, boatLen * 0.27, hullMat, 0, -hs * 0.42, -hs * 0.22);
        // Gunwale wooden rub-rail
        addBoatPart(0.11, 0.08, boatLen * 0.58, hs * (boatBeam * 0.49), 0.46, -0.15, mats.mahoganyWood);
      }
      // Pointed bow stem post & small foredeck triangle
      addBoatPart(0.24, 0.68, 0.26, 0, 0.22, boatLen * 0.46, mats.mahoganyWood, 0.22, 0, 0);
      addBoatPart(boatBeam * 0.48, 0.08, 0.75, 0, 0.38, boatLen * 0.26, mats.weatheredWood);
      // Squared wooden transom stern
      addBoatPart(boatBeam * 0.78, 0.58, 0.12, 0, 0.16, -boatLen * 0.44, hullMat, -0.14, 0, 0);

      // 3 wooden cross-thwart benches inside the open cockpit
      for (const tz of [-boatLen * 0.32, -0.05, boatLen * 0.18]) {
        const bw = tz > 0 ? boatBeam * 0.72 : boatBeam * 0.84;
        addBoatPart(bw, 0.06, 0.34, 0, 0.22, tz, mats.weatheredWood);
      }

      // Pair of wooden oars resting diagonally inside the rowboat
      for (const os of [-1, 1] as const) {
        addBoatPart(0.06, 0.06, 2.35, os * 0.26, 0.3, -0.18, mats.mahoganyWood, 0.05, os * 0.12, 0);
        addBoatPart(0.16, 0.03, 0.55, os * 0.38, 0.35, -1.22, mats.weatheredWood, 0.05, os * 0.12, 0);
      }

      extGroup.add(boatGroup);
      pushStaticBoxCaster(staticCasters, cx, cz, 0, bxPos, hullY + 0.22, zPos, boatBeam, 0.65, boatLen, 0, yaw, 0);

      // Taut mooring rope connecting rowboat bow up to pier edge bollard
      const bowWorldX = bxPos + Math.sin(yaw) * (boatLen * 0.45);
      const bowWorldZ = zPos + Math.cos(yaw) * (boatLen * 0.45);
      const tieX = edgeX - side * 0.35;
      const tieZ = zPos + 1.8;
      const tieY = HARBOR_PIER_DECK_Y + 0.35;
      const bowY = hullY + 0.46;
      const rdx = tieX - bowWorldX;
      const rdy = tieY - bowY;
      const rdz = tieZ - bowWorldZ;
      const ropeLen = Math.hypot(rdx, rdy, rdz);
      const ropeGeo = new THREE.CylinderGeometry(0.025, 0.025, ropeLen, 6);
      extTmpGeos.push(ropeGeo);
      const ropeMesh = new THREE.Mesh(ropeGeo, mats.weatheredWood);
      ropeMesh.position.set(
        (bowWorldX + tieX) * 0.5,
        (bowY + tieY) * 0.5,
        (bowWorldZ + tieZ) * 0.5
      );
      ropeMesh.quaternion.setFromUnitVectors(
        new THREE.Vector3(0, 1, 0),
        new THREE.Vector3(rdx / ropeLen, rdy / ropeLen, rdz / ropeLen)
      );
      extGroup.add(ropeMesh);

      // Vertical wooden dock ladder descending the pier side beside the moored rowboat
      const ladX = edgeX + side * 0.06;
      for (const lzOff of [-0.32, 0.32]) {
        addBox(0.08, 2.7, 0.08, ladX, -1.0, zPos + lzOff, mats.mahoganyWood);
      }
      for (let ry = -2.0; ry <= 0.1; ry += 0.38) {
        addBox(0.06, 0.06, 0.64, ladX + side * 0.03, ry, zPos, mats.weatheredWood);
      }
    };

    for (let r = 0; r < rowboatCount; r++) {
      // Dock rowboats opposite the cargo ship (or on alternating sides if no cargo ship)
      const rSide: -1 | 1 = hasCargoShip ? ((-shipSide) as -1 | 1) : r % 2 === 0 ? -1 : 1;
      const zFrac = rowboatCount === 1 ? 0.38 : r === 0 ? 0.28 : 0.66;
      const rZ = THREE.MathUtils.clamp(
        pierStartZ + pierLength * zFrac + (rng() - 0.5) * 4.5,
        pierStartZ + 9.0,
        pierEndZ - 7.0
      );
      buildDockedRowboat(rSide, rZ, r);
    }

    // =========================================================================
    // 3. LARGE WALKABLE 1920s/1930s CARGO SHIP (on ~1/3 of piers, varying size)
    //    Includes walkable boarding ramp & gangway, main weather deck, cargo
    //    hatches, masts & booms, forecastle & poop deck, smokestack funnel,
    //    lifeboats, exterior companionway stairs, and walkable bridge & wheelhouse!
    // =========================================================================
    if (hasCargoShip) {
      const mainDeckY = THREE.MathUtils.lerp(2.65, 3.45, shipSizeT);
      const forecastleY = mainDeckY + 1.55;
      const poopDeckY = mainDeckY + 1.35;
      const boatDeckY = mainDeckY + 2.85;
      const bridgeDeckY = boatDeckY + 2.75;
      const wheelhouseRoofY = bridgeDeckY + 2.65;

      const shipHash = hashCoords(seed, bx, 77, 2903);
      const hullPaint =
        mats.truckPaints.length > 0
          ? mats.truckPaints[shipHash % mats.truckPaints.length]
          : mats.carSedanDark;
      const funnelLiveries = [
        mats.taxiYellow,
        mats.velvetCrimson,
        mats.truckPaints[0] ?? mats.carSedanDark,
        mats.truckPaints[1] ?? mats.carSedanMaroon,
        mats.verdigrisCopper,
      ];
      const funnelMat = funnelLiveries[(shipHash >>> 4) % funnelLiveries.length];

      // Ship-local coordinate helpers: +s = toward Bow, -s = toward Stern
      const toZ = (s: number) => shipCenterZ + bowDir * s;
      const addShipBox = (
        w: number,
        h: number,
        d: number,
        sx: number,
        y: number,
        s: number,
        mat: THREE.Material,
        uvRef = 0,
        rotX = 0,
        rotY = 0,
        rotZ = 0
      ) => {
        addBox(w, h, d, shipCenterX + sx, y, toZ(s), mat, uvRef, rotX * bowDir, rotY, rotZ);
      };
      const addShipFloor = (sx0: number, sx1: number, s0: number, s1: number, y: number) => {
        const z0 = toZ(s0);
        const z1 = toZ(s1);
        floors.push({
          minX: shipCenterX + Math.min(sx0, sx1),
          maxX: shipCenterX + Math.max(sx0, sx1),
          minZ: Math.min(z0, z1),
          maxZ: Math.max(z0, z1),
          y,
        });
      };
      const pushShipCol = (
        sx0: number,
        sx1: number,
        s0: number,
        s1: number,
        minY: number,
        maxY: number
      ) => {
        pushCol(shipCenterX + sx0, shipCenterX + sx1, toZ(s0), toZ(s1), minY, maxY);
      };
      const pushShipCaster = (
        sx: number,
        y: number,
        s: number,
        w: number,
        h: number,
        d: number
      ) => {
        pushStaticBoxCaster(staticCasters, cx, cz, 0, shipCenterX + sx, y, toZ(s), w, h, d);
      };

      // Longitudinal zones along ship centerline s in [-shipHalfLen, +shipHalfLen]
      const foreWellEnd = shipHalfLen * 0.7; // Forecastle begins here -> bow at +shipHalfLen
      const aftWellEnd = shipHalfLen * 0.68; // Poop deck begins at -aftWellEnd -> stern at -shipHalfLen
      const houseHalfW = Math.max(4.0, shipHalfBeam - 2.15);

      // Expand walkable bounding zone to cover the full cargo ship
      zoneMinX = Math.min(zoneMinX, shipCenterX - shipHalfBeam - 1.5);
      zoneMaxX = Math.max(zoneMaxX, shipCenterX + shipHalfBeam + 1.5);
      zoneMinZ = Math.min(zoneMinZ, shipCenterZ - shipHalfLen - 1.5);
      zoneMaxZ = Math.max(zoneMaxZ, shipCenterZ + shipHalfLen + 1.5);

      // --- A. STEEL HULL, BOOT-TOPPING, TAPERED BOW & COUNTER STERN ---
      const midHullLen = foreWellEnd + aftWellEnd;
      const midHullCenterS = (foreWellEnd - aftWellEnd) * 0.5;
      const bootH = 1.25;
      const upperHullH = mainDeckY - -1.35;

      // Parallel midships hull (red antifouling waterline + painted steel topsides + weathered planked weather deck)
      addShipBox(shipBeam, bootH, midHullLen, 0, -1.975, midHullCenterS, mats.carSedanMaroon, 16);
      addShipBox(shipBeam, upperHullH, midHullLen, 0, -1.35 + upperHullH * 0.5, midHullCenterS, hullPaint, 18);
      addShipBox(shipBeam - 0.5, 0.16, midHullLen - 0.2, 0, mainDeckY - 0.08, midHullCenterS, mats.weatheredWood, 10);
      addShipFloor(-shipHalfBeam + 0.3, shipHalfBeam - 0.3, -aftWellEnd, foreWellEnd, mainDeckY);
      pushShipCaster(0, (mainDeckY - 2.2) * 0.5, midHullCenterS, shipBeam, mainDeckY + 2.2, midHullLen);

      // Tapered 4-segment stepped Bow & Raised Forecastle Deck (s: foreWellEnd .. +shipHalfLen)
      const bowLen = shipHalfLen - foreWellEnd;
      const bowSegs = 4;
      const fcTotalH = forecastleY - -1.35;
      for (let i = 0; i < bowSegs; i++) {
        const t0 = i / bowSegs;
        const t1 = (i + 1) / bowSegs;
        const segLen = (t1 - t0) * bowLen;
        const segMidS = foreWellEnd + ((t0 + t1) * 0.5) * bowLen;
        const widthFactor = Math.max(0.18, 1.0 - Math.pow((t0 + t1) * 0.5, 1.35) * 0.86);
        const segW = shipBeam * widthFactor;
        addShipBox(segW, bootH, segLen + 0.06, 0, -1.975, segMidS, mats.carSedanMaroon, 12);
        addShipBox(segW, fcTotalH, segLen + 0.06, 0, -1.35 + fcTotalH * 0.5, segMidS, hullPaint, 14);
        if (i < 3) {
          addShipBox(segW - 0.36, 0.14, segLen, 0, forecastleY - 0.07, segMidS, mats.weatheredWood, 8);
          addShipFloor(-segW * 0.5 + 0.25, segW * 0.5 - 0.25, foreWellEnd + t0 * bowLen, foreWellEnd + t1 * bowLen, forecastleY);
          // Forecastle perimeter rails
          for (const bs of [-1, 1] as const) {
            addShipBox(0.18, 1.0, segLen, bs * (segW * 0.5 - 0.1), forecastleY + 0.5, segMidS, hullPaint);
            pushShipCol(bs * (segW * 0.5 - 0.25), bs * (segW * 0.5 + 0.1), foreWellEnd + t0 * bowLen, foreWellEnd + t1 * bowLen, forecastleY - 0.2, forecastleY + 1.8);
          }
        }
      }
      // Bow apex cap & anchor windlass on Forecastle Deck
      const bowTipS = foreWellEnd + bowLen * 0.75;
      addShipBox(shipBeam * 0.42, 1.02, 0.22, 0, forecastleY + 0.51, bowTipS, hullPaint);
      pushShipCol(-shipBeam * 0.25, shipBeam * 0.25, bowTipS - 0.2, bowTipS + 0.25, forecastleY - 0.2, forecastleY + 1.8);
      addShipBox(1.8, 0.95, 1.2, 0, forecastleY + 0.475, foreWellEnd + bowLen * 0.36, mats.rustedIron);
      pushShipCol(-1.0, 1.0, foreWellEnd + bowLen * 0.36 - 0.7, foreWellEnd + bowLen * 0.36 + 0.7, forecastleY, forecastleY + 1.4);
      pushShipCaster(0, (forecastleY - 2.0) * 0.5, foreWellEnd + bowLen * 0.45, shipBeam * 0.72, forecastleY + 2.0, bowLen * 0.9);

      // Tapered 3-segment Counter Stern & Raised Poop Deck (s: -shipHalfLen .. -aftWellEnd)
      const sternLen = shipHalfLen - aftWellEnd;
      const sternSegs = 3;
      const poopTotalH = poopDeckY - -1.35;
      for (let i = 0; i < sternSegs; i++) {
        const t0 = i / sternSegs;
        const t1 = (i + 1) / sternSegs;
        const segLen = (t1 - t0) * sternLen;
        const segMidS = -(aftWellEnd + ((t0 + t1) * 0.5) * sternLen);
        const widthFactor = 1.0 - Math.pow((t0 + t1) * 0.5, 1.5) * 0.34;
        const segW = shipBeam * widthFactor;
        addShipBox(segW, bootH, segLen + 0.06, 0, -1.975, segMidS, mats.carSedanMaroon, 12);
        addShipBox(segW, poopTotalH, segLen + 0.06, 0, -1.35 + poopTotalH * 0.5, segMidS, hullPaint, 14);
        addShipBox(segW - 0.36, 0.14, segLen, 0, poopDeckY - 0.07, segMidS, mats.weatheredWood, 8);
        addShipFloor(-segW * 0.5 + 0.25, segW * 0.5 - 0.25, -(aftWellEnd + t1 * sternLen), -(aftWellEnd + t0 * sternLen), poopDeckY);
        for (const ss of [-1, 1] as const) {
          addShipBox(0.18, 1.0, segLen, ss * (segW * 0.5 - 0.1), poopDeckY + 0.5, segMidS, hullPaint);
          pushShipCol(ss * (segW * 0.5 - 0.25), ss * (segW * 0.5 + 0.1), -(aftWellEnd + t1 * sternLen), -(aftWellEnd + t0 * sternLen), poopDeckY - 0.2, poopDeckY + 1.8);
        }
      }
      // Stern transom railing & aft flagstaff lantern
      addShipBox(shipBeam * 0.68, 1.02, 0.22, 0, poopDeckY + 0.51, -shipHalfLen + 0.15, hullPaint);
      pushShipCol(-shipHalfBeam, shipHalfBeam, -shipHalfLen - 0.1, -shipHalfLen + 0.35, poopDeckY - 0.2, poopDeckY + 1.8);
      addCyl(0.06, 0.09, 3.8, 6, shipCenterX, poopDeckY + 1.9, toZ(-shipHalfLen + 0.8), mats.mahoganyWood);
      pushShipCaster(0, (poopDeckY - 2.0) * 0.5, -(aftWellEnd + sternLen * 0.5), shipBeam * 0.86, poopDeckY + 2.0, sternLen);

      // Forecastle & Poop Deck access stairs + bulkhead step walls (leaving openings for stairs!)
      const fcStairX0 = 1.6;
      const fcStairX1 = 3.2;
      const fcStairMinS = foreWellEnd - 3.2;
      const fcStairZ0 = Math.min(toZ(fcStairMinS), toZ(foreWellEnd));
      const fcStairZ1 = Math.max(toZ(fcStairMinS), toZ(foreWellEnd));
      buildWalkableStair(
        {
          minX: shipCenterX + fcStairX0,
          maxX: shipCenterX + fcStairX1,
          minZ: fcStairZ0,
          maxZ: fcStairZ1,
          axis: 'z',
          dir: bowDir,
          yLow: mainDeckY,
          yHigh: forecastleY,
        },
        8,
        mats.rustedIron,
        mats.rustedIron
      );
      // Forecastle aft edge guardrails (split cleanly around stair opening x = 1.6..3.2)
      addShipBox(shipHalfBeam + fcStairX0 - 0.3, 1.0, 0.14, (-shipHalfBeam + fcStairX0) * 0.5 + 0.1, forecastleY + 0.5, foreWellEnd + 0.12, mats.rustedIron);
      pushShipCol(-shipHalfBeam, fcStairX0, foreWellEnd - 0.1, foreWellEnd + 0.28, forecastleY - 0.2, forecastleY + 1.8);
      if (shipHalfBeam - fcStairX1 > 0.4) {
        addShipBox(shipHalfBeam - fcStairX1 - 0.2, 1.0, 0.14, (fcStairX1 + shipHalfBeam) * 0.5 - 0.1, forecastleY + 0.5, foreWellEnd + 0.12, mats.rustedIron);
        pushShipCol(fcStairX1, shipHalfBeam, foreWellEnd - 0.1, foreWellEnd + 0.28, forecastleY - 0.2, forecastleY + 1.8);
      }

      const poopStairX0 = -3.2;
      const poopStairX1 = -1.6;
      const poopStairMaxS = -aftWellEnd + 3.0;
      const poopStairZ0 = Math.min(toZ(-aftWellEnd), toZ(poopStairMaxS));
      const poopStairZ1 = Math.max(toZ(-aftWellEnd), toZ(poopStairMaxS));
      buildWalkableStair(
        {
          minX: shipCenterX + poopStairX0,
          maxX: shipCenterX + poopStairX1,
          minZ: poopStairZ0,
          maxZ: poopStairZ1,
          axis: 'z',
          dir: bowDir === 1 ? -1 : 1,
          yLow: mainDeckY,
          yHigh: poopDeckY,
        },
        7,
        mats.rustedIron,
        mats.rustedIron
      );
      // Poop deck forward edge guardrails (split around stair opening x = -3.2..-1.6)
      addShipBox(shipHalfBeam - poopStairX1 - 0.3, 1.0, 0.14, (poopStairX1 + shipHalfBeam) * 0.5 - 0.1, poopDeckY + 0.5, -aftWellEnd - 0.12, mats.rustedIron);
      pushShipCol(poopStairX1, shipHalfBeam, -aftWellEnd - 0.28, -aftWellEnd + 0.1, poopDeckY - 0.2, poopDeckY + 1.8);
      if (poopStairX0 + shipHalfBeam > 0.4) {
        addShipBox(poopStairX0 + shipHalfBeam - 0.2, 1.0, 0.14, (-shipHalfBeam + poopStairX0) * 0.5 + 0.1, poopDeckY + 0.5, -aftWellEnd - 0.12, mats.rustedIron);
        pushShipCol(-shipHalfBeam, poopStairX0, -aftWellEnd - 0.28, -aftWellEnd + 0.1, poopDeckY - 0.2, poopDeckY + 1.8);
      }

      // Main Deck Perimeter Steel Bulwarks (with 3.2m open boarding gate on pier-facing side at gangShipS)
      const pierFacingSign = -shipSide as -1 | 1;
      for (const side of [-1, 1] as const) {
        const bxEdge = side * (shipHalfBeam - 0.14);
        const spans: Array<[number, number]> =
          side === pierFacingSign
            ? [
                [-aftWellEnd, gangShipS - 1.55],
                [gangShipS + 1.55, foreWellEnd],
              ]
            : [[-aftWellEnd, foreWellEnd]];
        for (const [s0, s1] of spans) {
          const slen = s1 - s0;
          if (slen < 0.3) continue;
          const smid = (s0 + s1) * 0.5;
          addShipBox(0.24, 1.08, slen, bxEdge, mainDeckY + 0.54, smid, hullPaint, 10);
          addShipBox(0.32, 0.1, slen, bxEdge, mainDeckY + 1.12, smid, mats.mahoganyWood);
          pushShipCol(bxEdge - 0.2, bxEdge + 0.2, s0, s1, mainDeckY - 0.2, mainDeckY + 1.9);
        }
      }

      // --- B. WALKABLE PIER BOARDING RAMP + HORIZONTAL GANGWAY BRIDGE ---
      const pierEdgeX = shipSide > 0 ? pierMaxX : pierMinX;
      const rampX0 = shipSide > 0 ? pierEdgeX - 2.35 : pierEdgeX + 0.15;
      const rampX1 = shipSide > 0 ? pierEdgeX - 0.15 : pierEdgeX + 2.35;
      const rampStartZ = gangZ - 11.4;
      const rampEndZ = gangZ - 1.5;

      // Pier-side ascending boarding ramp (y = 0.24 -> mainDeckY over 9.9m)
      buildWalkableStair(
        {
          minX: rampX0,
          maxX: rampX1,
          minZ: rampStartZ,
          maxZ: rampEndZ,
          axis: 'z',
          dir: 1,
          yLow: HARBOR_PIER_DECK_Y,
          yHigh: mainDeckY,
        },
        16,
        mats.weatheredWood,
        mats.rustedIron,
        true,
        true
      );
      // Timber trestle legs supporting the boarding ramp & upper landing
      for (const tz of [rampStartZ + 3.5, rampStartZ + 7.2, rampEndZ + 0.2, gangZ + 1.35]) {
        const t = THREE.MathUtils.clamp((tz - rampStartZ) / (rampEndZ - rampStartZ), 0, 1);
        const legTop = THREE.MathUtils.lerp(HARBOR_PIER_DECK_Y, mainDeckY, t) - 0.14;
        const legH = legTop - HARBOR_PIER_DECK_Y;
        if (legH > 0.25) {
          addBox(0.18, legH, 0.18, rampX0 + 0.14, HARBOR_PIER_DECK_Y + legH * 0.5, tz, mats.mahoganyWood);
          addBox(0.18, legH, 0.18, rampX1 - 0.14, HARBOR_PIER_DECK_Y + legH * 0.5, tz, mats.mahoganyWood);
        }
      }

      // Upper boarding landing platform on pier edge (z: gangZ - 1.5 .. gangZ + 1.5, y = mainDeckY)
      const landMidX = (rampX0 + rampX1) * 0.5;
      addBox(2.25, 0.2, 3.0, landMidX, mainDeckY - 0.1, gangZ, mats.weatheredWood, 6);
      floors.push({ minX: rampX0, maxX: rampX1, minZ: gangZ - 1.5, maxZ: gangZ + 1.5, y: mainDeckY });
      // Back & outer guardrails on upper landing (leaving north entry from ramp and ship-side gangway open!)
      addBox(2.25, 1.02, 0.12, landMidX, mainDeckY + 0.51, gangZ + 1.44, mats.rustedIron);
      pushCol(rampX0, rampX1, gangZ + 1.32, gangZ + 1.56, mainDeckY - 0.2, mainDeckY + 1.8);
      const outerLandX = shipSide > 0 ? rampX0 + 0.06 : rampX1 - 0.06;
      addBox(0.12, 1.02, 3.0, outerLandX, mainDeckY + 0.51, gangZ, mats.rustedIron);
      pushCol(outerLandX - 0.14, outerLandX + 0.14, gangZ - 1.5, gangZ + 1.5, mainDeckY - 0.2, mainDeckY + 1.8);

      // Horizontal Gangway Bridge crossing the water gap cleanly onto the cargo ship's main deck!
      const gangX0 = Math.min(pierEdgeX - shipSide * 0.2, shipCenterX + pierFacingSign * (shipHalfBeam - 0.45));
      const gangX1 = Math.max(pierEdgeX - shipSide * 0.2, shipCenterX + pierFacingSign * (shipHalfBeam - 0.45));
      const gangW = gangX1 - gangX0;
      const gangMidX = (gangX0 + gangX1) * 0.5;
      addBox(gangW, 0.18, 2.75, gangMidX, mainDeckY - 0.09, gangZ, mats.weatheredWood, 6);
      floors.push({ minX: gangX0 - 0.15, maxX: gangX1 + 0.15, minZ: gangZ - 1.35, maxZ: gangZ + 1.35, y: mainDeckY });
      for (const gs of [-1, 1] as const) {
        addBox(gangW, 1.04, 0.1, gangMidX, mainDeckY + 0.52, gangZ + gs * 1.34, mats.rustedIron);
        addBox(gangW, 0.08, 0.14, gangMidX, mainDeckY + 1.06, gangZ + gs * 1.34, mats.mahoganyWood);
        pushCol(gangX0, gangX1, gangZ + gs * 1.24, gangZ + gs * 1.48, mainDeckY - 0.2, mainDeckY + 1.9);
      }

      // --- C. CARGO HATCHES, DECK CARGO, TALL MASTS & BOOM DERRICKS ---
      const hatchHalfW = Math.min(shipHalfBeam - 2.6, shipHalfBeam * 0.48);
      const buildCargoHatch = (sCenter: number, hLen: number) => {
        const hw = hatchHalfW * 2;
        addShipBox(hw, 1.05, hLen, 0, mainDeckY + 0.525, sCenter, mats.rustedIron, 8);
        addShipBox(hw - 0.24, 0.16, hLen - 0.24, 0, mainDeckY + 1.12, sCenter, mats.tarPaperRoof, 6);
        // Battening bars across tarpaulin hatch cover
        for (let b = -1; b <= 1; b++) {
          addShipBox(hw - 0.3, 0.06, 0.12, 0, mainDeckY + 1.22, sCenter + b * (hLen * 0.28), mats.mahoganyWood);
        }
        pushShipCol(-hatchHalfW - 0.12, hatchHalfW + 0.12, sCenter - hLen * 0.5 - 0.12, sCenter + hLen * 0.5 + 0.12, mainDeckY - 0.1, mainDeckY + 1.7);
        pushShipCaster(0, mainDeckY + 0.6, sCenter, hw, 1.2, hLen);

        // Lashed wooden crates sitting on the hatch coaming
        if (rng() > 0.3) {
          addShipBox(1.35, 1.05, 1.25, -hatchHalfW * 0.42, mainDeckY + 1.73, sCenter - hLen * 0.15, mats.crateWood, 0, 0, 0.16, 0);
          addShipBox(1.05, 0.9, 1.05, hatchHalfW * 0.38, mainDeckY + 1.66, sCenter + hLen * 0.18, mats.crateWood, 0, 0, -0.24, 0);
        }
      };

      // Forward cargo well hatches (keep clear of gangShipS & forecastle stair!)
      const foreHatchStart = gangShipS + 2.2;
      const foreHatchEnd = foreWellEnd - 3.6;
      const foreAvail = foreHatchEnd - foreHatchStart;
      if (foreAvail >= 11.5) {
        buildCargoHatch(foreHatchStart + foreAvail * 0.27, Math.min(6.4, foreAvail * 0.36));
        buildCargoHatch(foreHatchStart + foreAvail * 0.74, Math.min(6.4, foreAvail * 0.36));
      } else if (foreAvail >= 3.2) {
        buildCargoHatch((foreHatchStart + foreHatchEnd) * 0.5, Math.min(6.0, foreAvail * 0.72));
      }

      // Aft cargo well hatch (between midships deckhouse and poop deck)
      const aftHatchStart = -aftWellEnd + 4.2;
      const aftHatchEnd = -superHalfLen - 2.6;
      const aftAvail = aftHatchEnd - aftHatchStart;
      if (aftAvail >= 5.0) {
        buildCargoHatch((aftHatchStart + aftHatchEnd) * 0.5, Math.min(6.8, aftAvail * 0.62));
      }

      // Fore & Aft Tall Cargo Masts + Angled Boom Derricks + Masthead Navigation Lights
      const mastHeight = THREE.MathUtils.lerp(13.5, 18.5, shipSizeT);
      const mastSpots = [
        { s: Math.min(foreWellEnd - 1.5, foreHatchStart + foreAvail * 0.5), boomDir: -1 },
        { s: Math.max(-aftWellEnd + 1.8, -superHalfLen - 1.4), boomDir: 1 },
      ];
      for (const ms of mastSpots) {
        const mz = toZ(ms.s);
        addCyl(0.24, 0.36, mastHeight, 8, shipCenterX, mainDeckY + mastHeight * 0.5, mz, mats.rustedIron);
        // Cross-tree yardarm
        addBox(5.2, 0.18, 0.18, shipCenterX, mainDeckY + mastHeight * 0.68, mz, mats.rustedIron);
        // Twin angled cargo boom derricks
        for (const bs of [-1, 1] as const) {
          const boomLen = 9.5;
          addCyl(
            0.1,
            0.13,
            boomLen,
            6,
            shipCenterX + bs * 1.15,
            mainDeckY + 5.8,
            mz + bowDir * ms.boomDir * 3.1,
            mats.weatheredWood,
            bowDir * ms.boomDir * 0.72,
            0,
            -bs * 0.16
          );
        }
        // Glowing masthead lamp
        const mastLamp = new THREE.Mesh(lampGlobeGeo, mats.windowWarmLit);
        mastLamp.scale.setScalar(0.85);
        mastLamp.position.set(shipCenterX, mainDeckY + mastHeight + 0.3, mz);
        surfaceGroup.add(mastLamp);
        pushStaticPrismCaster(staticCasters, shipMastOccluder, cx, cz, 0, shipCenterX, mainDeckY + mastHeight * 0.5, mz, 1, mastHeight / 15.0, 1);
        pushShipCol(-0.45, 0.45, ms.s - 0.45, ms.s + 0.45, mainDeckY, mainDeckY + 3.0);
        skyObstacles.push(localBoxToWorldAABB(cx, cz, 0, shipCenterX, mz, 2.8, 2.8, mainDeckY + mastHeight + 2.0));
      }

      // --- D. MIDSHIPS DECKHOUSE, EXTERIOR STAIRS, BOAT DECK, FUNNEL & LIFEBOATS ---
      const houseW = houseHalfW * 2;
      const houseD = superHalfLen * 2;
      const houseH = boatDeckY - mainDeckY;
      addShipBox(houseW, houseH, houseD, 0, mainDeckY + houseH * 0.5, 0, mats.limestone, 14);
      // Warm lit brass portholes along port & starboard deckhouse walls
      for (const ps of [-1, 1] as const) {
        for (let k = -2; k <= 2; k++) {
          const portholeS = k * (superHalfLen * 0.36);
          addCyl(0.32, 0.32, 0.1, 10, shipCenterX + ps * (houseHalfW + 0.04), mainDeckY + 1.55, toZ(portholeS), mats.agedBrass, 0, 0, Math.PI * 0.5);
          addCyl(0.24, 0.24, 0.14, 10, shipCenterX + ps * (houseHalfW + 0.06), mainDeckY + 1.55, toZ(portholeS), mats.windowWarmLit, 0, 0, Math.PI * 0.5);
        }
      }
      pushShipCol(-houseHalfW - 0.12, houseHalfW + 0.12, -superHalfLen - 0.12, superHalfLen + 0.12, mainDeckY - 0.1, boatDeckY - 0.15);
      pushShipCaster(0, mainDeckY + houseH * 0.5, 0, houseW, houseH, houseD);

      // Walkable Boat Deck (roof of midships deckhouse)
      addShipBox(houseW + 0.24, 0.16, houseD + 0.24, 0, boatDeckY - 0.08, 0, mats.weatheredWood, 10);
      addShipFloor(-houseHalfW, houseHalfW, -superHalfLen, superHalfLen, boatDeckY);

      // Exterior Companionway Stair #1: Main Deck -> Boat Deck (right along forward face of deckhouse!)
      const st1MinX = -2.4;
      const st1MaxX = 2.4;
      const st1S0 = superHalfLen + 0.08;
      const st1S1 = superHalfLen + 1.62;
      buildWalkableStair(
        {
          minX: shipCenterX + st1MinX,
          maxX: shipCenterX + st1MaxX,
          minZ: Math.min(toZ(st1S0), toZ(st1S1)),
          maxZ: Math.max(toZ(st1S0), toZ(st1S1)),
          axis: 'x',
          dir: 1, // climbs from -2.4 up to +2.4
          yLow: mainDeckY,
          yHigh: boatDeckY,
        },
        13,
        mats.rustedIron,
        mats.rustedIron,
        bowDir === -1, // outer rail on forward side; inner side hugs deckhouse wall
        bowDir === 1
      );
      // Upper arrival landing ledge for Stair #1 (connects sx = +2.4..+3.8 cleanly onto Boat Deck!)
      addShipBox(1.5, 0.16, 1.54, st1MaxX + 0.72, boatDeckY - 0.08, (st1S0 + st1S1) * 0.5, mats.weatheredWood, 4);
      addShipFloor(st1MaxX - 0.1, st1MaxX + 1.5, st1S0 - 0.2, st1S1, boatDeckY);
      // Guardrails on Stair #1 arrival landing (outer & east sides, open to Boat Deck on aft side)
      addShipBox(1.5, 1.0, 0.1, st1MaxX + 0.72, boatDeckY + 0.5, st1S1 - 0.05, mats.rustedIron);
      addShipBox(0.1, 1.0, 1.54, st1MaxX + 1.44, boatDeckY + 0.5, (st1S0 + st1S1) * 0.5, mats.rustedIron);
      pushShipCol(st1MaxX, st1MaxX + 1.55, st1S1 - 0.16, st1S1 + 0.12, boatDeckY - 0.2, boatDeckY + 1.8);
      pushShipCol(st1MaxX + 1.32, st1MaxX + 1.58, st1S0, st1S1, boatDeckY - 0.2, boatDeckY + 1.8);

      // Boat Deck Perimeter Guardrails (leaving clean opening at sx = st1MaxX..st1MaxX+1.4 on forward edge!)
      // Port & Starboard rails
      for (const bs of [-1, 1] as const) {
        addShipBox(0.12, 1.02, houseD, bs * (houseHalfW - 0.08), boatDeckY + 0.51, 0, mats.limestone);
        addShipBox(0.16, 0.08, houseD, bs * (houseHalfW - 0.08), boatDeckY + 1.04, 0, mats.mahoganyWood);
        pushShipCol(bs * (houseHalfW - 0.2), bs * (houseHalfW + 0.12), -superHalfLen, superHalfLen, boatDeckY - 0.2, boatDeckY + 1.8);
      }
      // Aft rail
      addShipBox(houseW, 1.02, 0.12, 0, boatDeckY + 0.51, -superHalfLen + 0.08, mats.limestone);
      pushShipCol(-houseHalfW, houseHalfW, -superHalfLen - 0.12, -superHalfLen + 0.22, boatDeckY - 0.2, boatDeckY + 1.8);
      // Forward rail (split around Stair #1 entry at st1MaxX .. st1MaxX + 1.45)
      const fwdLeftLen = st1MaxX + houseHalfW;
      if (fwdLeftLen > 0.3) {
        addShipBox(fwdLeftLen, 1.02, 0.12, (-houseHalfW + st1MaxX) * 0.5, boatDeckY + 0.51, superHalfLen - 0.08, mats.limestone);
        pushShipCol(-houseHalfW, st1MaxX, superHalfLen - 0.2, superHalfLen + 0.12, boatDeckY - 0.2, boatDeckY + 1.8);
      }
      const fwdRightStart = Math.min(houseHalfW, st1MaxX + 1.45);
      if (houseHalfW - fwdRightStart > 0.3) {
        addShipBox(houseHalfW - fwdRightStart, 1.02, 0.12, (fwdRightStart + houseHalfW) * 0.5, boatDeckY + 0.51, superHalfLen - 0.08, mats.limestone);
        pushShipCol(fwdRightStart, houseHalfW, superHalfLen - 0.2, superHalfLen + 0.12, boatDeckY - 0.2, boatDeckY + 1.8);
      }

      // Tall Raked Smokestack Funnel (aft half of Boat Deck)
      const funnelR = THREE.MathUtils.lerp(1.25, 1.7, shipSizeT);
      const funnelH = THREE.MathUtils.lerp(7.2, 9.8, shipSizeT);
      const funnelS = -superHalfLen * 0.54;
      const funnelZ = toZ(funnelS);
      addShipBox(funnelR * 2.2, 1.4, funnelR * 2.4, 0, boatDeckY + 0.7, funnelS, mats.limestone, 6);
      addCyl(funnelR * 0.94, funnelR, funnelH * 0.74, 14, shipCenterX, boatDeckY + 1.3 + funnelH * 0.37, funnelZ, funnelMat, -bowDir * 0.07, 0, 0);
      addCyl(funnelR * 0.91, funnelR * 0.94, funnelH * 0.26, 14, shipCenterX, boatDeckY + 1.3 + funnelH * 0.87, funnelZ - bowDir * 0.32, mats.carSedanDark, -bowDir * 0.07, 0, 0);
      // Vertical brass steam whistle pipe along forward side of funnel
      addCyl(0.11, 0.12, funnelH * 0.82, 8, shipCenterX, boatDeckY + 1.3 + funnelH * 0.42, funnelZ + bowDir * (funnelR + 0.14), mats.agedBrass, -bowDir * 0.07, 0, 0);
      pushShipCol(-funnelR * 1.15, funnelR * 1.15, funnelS - funnelR * 1.25, funnelS + funnelR * 1.25, boatDeckY, boatDeckY + funnelH + 1.5);
      pushStaticPrismCaster(staticCasters, shipFunnelOccluder, cx, cz, 0, shipCenterX, boatDeckY + 1.3 + funnelH * 0.5, funnelZ, funnelR / 1.5, funnelH / 8.0, funnelR / 1.5);
      skyObstacles.push(localBoxToWorldAABB(cx, cz, 0, shipCenterX, funnelZ, funnelR + 1.6, funnelR + 1.6, boatDeckY + funnelH + 2.5));

      // Pair of White Wooden Lifeboats suspended on davits along port & starboard Boat Deck edges
      for (const ls of [-1, 1] as const) {
        const lbX = ls * (houseHalfW - 0.15);
        addShipBox(1.35, 0.82, 4.6, lbX, boatDeckY + 1.45, funnelS, mats.silkIvory);
        addShipBox(1.42, 0.18, 4.7, lbX, boatDeckY + 1.9, funnelS, mats.tarPaperRoof);
        for (const ds of [-1.85, 1.85]) {
          addShipBox(0.14, 1.95, 0.14, lbX - ls * 0.35, boatDeckY + 1.0, funnelS + ds, mats.rustedIron);
        }
      }

      // --- E. BRIDGE SUPPORT HOUSE, STAIR #2 & WALKABLE NAVIGATING BRIDGE + WALK-IN WHEELHOUSE ---
      const bridgeMinS = superHalfLen * 0.06;
      const bridgeMaxS = superHalfLen * 0.82;
      const bridgeMidS = (bridgeMinS + bridgeMaxS) * 0.5;
      const bridgeD = bridgeMaxS - bridgeMinS;
      const bHouseHalfW = Math.max(2.6, houseHalfW - 1.5);
      const bHouseH = bridgeDeckY - boatDeckY;

      // Bridge Support Cabin on Boat Deck (with wide 1.5m walkway around port, starboard & aft!)
      addShipBox(bHouseHalfW * 2, bHouseH, bridgeD, 0, boatDeckY + bHouseH * 0.5, bridgeMidS, mats.limestone, 10);
      for (const ws of [-1, 1] as const) {
        addShipBox(0.1, 0.9, 1.1, ws * (bHouseHalfW + 0.03), boatDeckY + 1.6, bridgeMidS, mats.windowWarmLit);
      }
      pushShipCol(-bHouseHalfW - 0.1, bHouseHalfW + 0.1, bridgeMinS - 0.1, bridgeMaxS + 0.1, boatDeckY - 0.1, bridgeDeckY - 0.15);
      pushShipCaster(0, boatDeckY + bHouseH * 0.5, bridgeMidS, bHouseHalfW * 2, bHouseH, bridgeD);

      // Exterior Companionway Stair #2: Boat Deck -> Navigating Bridge Deck (along aft face of bridge house!)
      const st2MinX = -2.2;
      const st2MaxX = 2.2;
      const st2S1 = bridgeMinS - 0.08;
      const st2S0 = bridgeMinS - 1.55;
      buildWalkableStair(
        {
          minX: shipCenterX + st2MinX,
          maxX: shipCenterX + st2MaxX,
          minZ: Math.min(toZ(st2S0), toZ(st2S1)),
          maxZ: Math.max(toZ(st2S0), toZ(st2S1)),
          axis: 'x',
          dir: -1, // climbs from +2.2 up to -2.2 (landing directly onto Port Bridge Wing!)
          yLow: boatDeckY,
          yHigh: bridgeDeckY,
        },
        13,
        mats.rustedIron,
        mats.rustedIron,
        bowDir === 1,
        bowDir === -1
      );
      // Arrival landing for Stair #2 onto Bridge Deck (sx = -3.6..-2.2)
      addShipBox(1.45, 0.16, 1.48, st2MinX - 0.7, bridgeDeckY - 0.08, (st2S0 + st2S1) * 0.5, mats.weatheredWood, 4);
      addShipFloor(st2MinX - 1.45, st2MinX + 0.1, st2S0, st2S1 + 0.25, bridgeDeckY);
      addShipBox(1.45, 1.0, 0.1, st2MinX - 0.7, bridgeDeckY + 0.5, st2S0 + 0.05, mats.rustedIron);
      addShipBox(0.1, 1.0, 1.48, st2MinX - 1.4, bridgeDeckY + 0.5, (st2S0 + st2S1) * 0.5, mats.rustedIron);
      pushShipCol(st2MinX - 1.5, st2MinX, st2S0 - 0.12, st2S0 + 0.16, bridgeDeckY - 0.2, bridgeDeckY + 1.8);
      pushShipCol(st2MinX - 1.54, st2MinX - 1.28, st2S0, st2S1, bridgeDeckY - 0.2, bridgeDeckY + 1.8);

      // Full-Beam Walkable Navigating Bridge Deck & Open Bridge Wings!
      const bridgeWingHalfW = shipHalfBeam + 0.35;
      addShipBox(bridgeWingHalfW * 2, 0.18, bridgeD + 0.2, 0, bridgeDeckY - 0.09, bridgeMidS, mats.weatheredWood, 8);
      addShipFloor(-bridgeWingHalfW + 0.2, bridgeWingHalfW - 0.2, bridgeMinS, bridgeMaxS, bridgeDeckY);
      pushShipCaster(0, bridgeDeckY - 0.09, bridgeMidS, bridgeWingHalfW * 2, 0.22, bridgeD + 0.2);

      // Angled steel support struts beneath port & starboard cantilevered bridge wings
      for (const ws of [-1, 1] as const) {
        addShipBox(
          0.16,
          2.6,
          0.16,
          ws * (bHouseHalfW + (bridgeWingHalfW - bHouseHalfW) * 0.5),
          bridgeDeckY - 1.15,
          bridgeMidS,
          mats.rustedIron,
          0,
          0,
          0,
          -ws * 0.72
        );
      }

      // Bridge Deck Perimeter Dodger Walls & Teak Railings (with open gap on aft port for Stair #2!)
      // Forward bridge dodger screen across full beam
      addShipBox(bridgeWingHalfW * 2, 1.08, 0.16, 0, bridgeDeckY + 0.54, bridgeMaxS, mats.limestone, 8);
      addShipBox(bridgeWingHalfW * 2 + 0.08, 0.08, 0.24, 0, bridgeDeckY + 1.1, bridgeMaxS, mats.mahoganyWood);
      pushShipCol(-bridgeWingHalfW, bridgeWingHalfW, bridgeMaxS - 0.18, bridgeMaxS + 0.18, bridgeDeckY - 0.2, bridgeDeckY + 1.9);

      // Port & Starboard wing-end dodgers + red (port) & green (starboard) navigation sidelights + wing telegraphs
      for (const ws of [-1, 1] as const) {
        const wx = ws * (bridgeWingHalfW - 0.08);
        addShipBox(0.16, 1.08, bridgeD, wx, bridgeDeckY + 0.54, bridgeMidS, mats.limestone, 6);
        addShipBox(0.24, 0.08, bridgeD, wx, bridgeDeckY + 1.1, bridgeMidS, mats.mahoganyWood);
        pushShipCol(wx - 0.18, wx + 0.18, bridgeMinS, bridgeMaxS, bridgeDeckY - 0.2, bridgeDeckY + 1.9);

        // Navigation sidelight lamp box (port = red, starboard = green)
        const navMat = ws * bowDir < 0 ? redSigMat : greenSigMat;
        addShipBox(0.32, 0.42, 0.36, wx, bridgeDeckY + 1.32, bridgeMaxS - 0.25, mats.rustedIron);
        const navLamp = new THREE.Mesh(lampGlobeGeo, navMat);
        navLamp.scale.setScalar(0.55);
        navLamp.position.set(shipCenterX + wx, bridgeDeckY + 1.34, toZ(bridgeMaxS - 0.02));
        surfaceGroup.add(navLamp);

        // Brass wing engine-order telegraph stand
        addCyl(0.08, 0.12, 1.05, 8, shipCenterX + ws * (bridgeWingHalfW - 0.9), bridgeDeckY + 0.525, toZ(bridgeMaxS - 0.85), mats.agedBrass);
        addCyl(0.16, 0.16, 0.1, 10, shipCenterX + ws * (bridgeWingHalfW - 0.9), bridgeDeckY + 1.12, toZ(bridgeMaxS - 0.85), mats.agedBrass, Math.PI * 0.5, 0, 0);
      }

      // Aft Bridge Deck guardrail (split cleanly around Stair #2 opening at sx = st2MinX - 1.4 .. st2MinX!)
      const aftGap0 = st2MinX - 1.4;
      const aftGap1 = st2MinX;
      if (aftGap0 + bridgeWingHalfW > 0.3) {
        addShipBox(aftGap0 + bridgeWingHalfW, 1.02, 0.14, (-bridgeWingHalfW + aftGap0) * 0.5, bridgeDeckY + 0.51, bridgeMinS + 0.06, mats.limestone);
        pushShipCol(-bridgeWingHalfW, aftGap0, bridgeMinS - 0.14, bridgeMinS + 0.18, bridgeDeckY - 0.2, bridgeDeckY + 1.8);
      }
      if (bridgeWingHalfW - aftGap1 > 0.3) {
        addShipBox(bridgeWingHalfW - aftGap1, 1.02, 0.14, (aftGap1 + bridgeWingHalfW) * 0.5, bridgeDeckY + 0.51, bridgeMinS + 0.06, mats.limestone);
        pushShipCol(aftGap1, bridgeWingHalfW, bridgeMinS - 0.14, bridgeMinS + 0.18, bridgeDeckY - 0.2, bridgeDeckY + 1.8);
      }

      // --- F. WALK-IN PILOTHOUSE / WHEELHOUSE (centered on Bridge Deck with open port/starboard doors!) ---
      const whHalfW = Math.min(3.4, Math.max(2.3, bHouseHalfW * 0.84));
      const whMinS = bridgeMinS + 0.55;
      const whMaxS = bridgeMaxS - 0.45;
      const whMidS = (whMinS + whMaxS) * 0.5;
      const whD = whMaxS - whMinS;
      const whH = wheelhouseRoofY - bridgeDeckY;

      // Solid aft wheelhouse wall + low forward sill wall + panoramic window mullions + roof
      addShipBox(whHalfW * 2, whH, 0.18, 0, bridgeDeckY + whH * 0.5, whMinS, mats.limestone, 8);
      pushShipCol(-whHalfW, whHalfW, whMinS - 0.16, whMinS + 0.16, bridgeDeckY - 0.1, wheelhouseRoofY);

      addShipBox(whHalfW * 2, 1.05, 0.18, 0, bridgeDeckY + 0.525, whMaxS, mats.limestone, 8);
      addShipBox(whHalfW * 2, 0.38, 0.2, 0, wheelhouseRoofY - 0.19, whMaxS, mats.limestone, 8);
      pushShipCol(-whHalfW, whHalfW, whMaxS - 0.16, whMaxS + 0.16, bridgeDeckY - 0.1, wheelhouseRoofY);
      // Forward window mullions (panoramic open view over the bow & harbor!)
      for (const mx of [-whHalfW + 0.1, -whHalfW * 0.36, whHalfW * 0.36, whHalfW - 0.1]) {
        addShipBox(0.14, whH - 1.35, 0.16, mx, bridgeDeckY + 1.05 + (whH - 1.35) * 0.5, whMaxS, mats.mahoganyWood);
      }

      // Port & Starboard Wheelhouse side walls with wide open 1.55m walk-in doorways!
      const doorHalf = 0.78;
      for (const ws of [-1, 1] as const) {
        const sxWall = ws * whHalfW;
        const foreSeg = whMaxS - (whMidS + doorHalf);
        const aftSeg = whMidS - doorHalf - whMinS;
        if (foreSeg > 0.2) {
          addShipBox(0.18, whH, foreSeg, sxWall, bridgeDeckY + whH * 0.5, whMidS + doorHalf + foreSeg * 0.5, mats.limestone, 6);
          pushShipCol(sxWall - 0.14, sxWall + 0.14, whMidS + doorHalf, whMaxS, bridgeDeckY - 0.1, wheelhouseRoofY);
        }
        if (aftSeg > 0.2) {
          addShipBox(0.18, whH, aftSeg, sxWall, bridgeDeckY + whH * 0.5, whMinS + aftSeg * 0.5, mats.limestone, 6);
          pushShipCol(sxWall - 0.14, sxWall + 0.14, whMinS, whMidS - doorHalf, bridgeDeckY - 0.1, wheelhouseRoofY);
        }
        // Doorway transom header above walk-in entrance
        addShipBox(0.2, 0.42, doorHalf * 2 + 0.1, sxWall, wheelhouseRoofY - 0.21, whMidS, mats.mahoganyWood);
      }

      // Wheelhouse overhanging roof + signal mast + brass searchlight housing
      addShipBox(whHalfW * 2 + 0.8, 0.2, whD + 0.9, 0, wheelhouseRoofY + 0.1, whMidS, mats.tarPaperRoof, 6);
      pushShipCaster(0, bridgeDeckY + whH * 0.5, whMidS, whHalfW * 2 + 0.6, whH + 0.2, whD + 0.6);
      addCyl(0.06, 0.1, 4.6, 8, shipCenterX, wheelhouseRoofY + 2.4, toZ(whMidS), mats.rustedIron);
      addBox(2.4, 0.08, 0.08, shipCenterX, wheelhouseRoofY + 3.6, toZ(whMidS), mats.rustedIron);

      // Walk-In Wheelhouse Interior Details: Ship's Helm Wheel, Compass Binnacle, Engine Telegraph & Chart Table!
      // 1. Helm steering column & mahogany/brass spoked ship's wheel facing the bow
      const helmS = whMaxS - 0.85;
      addShipBox(0.32, 1.05, 0.34, 0, bridgeDeckY + 0.525, helmS, mats.mahoganyWood);
      const wheelRingGeo = new THREE.TorusGeometry(0.46, 0.045, 8, 16);
      extTmpGeos.push(wheelRingGeo);
      const wheelRing = new THREE.Mesh(wheelRingGeo, mats.mahoganyWood);
      wheelRing.position.set(shipCenterX, bridgeDeckY + 1.18, toZ(helmS - 0.22));
      extGroup.add(wheelRing);
      for (let sp = 0; sp < 4; sp++) {
        addShipBox(1.1, 0.04, 0.04, 0, bridgeDeckY + 1.18, helmS - 0.22, mats.agedBrass, 0, 0, 0, (sp * Math.PI) / 4);
      }
      // 2. Brass compass binnacle right forward of helm
      addCyl(0.18, 0.24, 1.15, 10, shipCenterX, bridgeDeckY + 0.575, toZ(whMaxS - 0.42), mats.agedBrass);
      // 3. Brass Engine-Order Telegraph beside the helm
      addCyl(0.08, 0.14, 1.1, 8, shipCenterX + 0.82, bridgeDeckY + 0.55, toZ(helmS), mats.agedBrass);
      addCyl(0.2, 0.2, 0.12, 12, shipCenterX + 0.82, bridgeDeckY + 1.18, toZ(helmS), mats.windowWarmLit, Math.PI * 0.5, 0, 0);
      // 4. Wooden Chart Table along aft wheelhouse wall with glowing chart lamp
      addShipBox(1.85, 0.92, 0.72, -whHalfW * 0.35, bridgeDeckY + 0.46, whMinS + 0.48, mats.mahoganyWood);
      addShipBox(1.2, 0.02, 0.52, -whHalfW * 0.35, bridgeDeckY + 0.94, whMinS + 0.48, mats.letterParchment);
      const bridgeLamp = new THREE.Mesh(lampGlobeGeo, mats.windowWarmLit);
      bridgeLamp.scale.setScalar(0.5);
      bridgeLamp.position.set(shipCenterX, wheelhouseRoofY - 0.22, toZ(whMidS));
      surfaceGroup.add(bridgeLamp);

      // Warm interior wheelhouse light + main deck working light
      pushLightAnchor(
        lightAnchors,
        cx,
        cz,
        0,
        shipCenterX,
        wheelhouseRoofY - 0.45,
        toZ(whMidS),
        0xffd288,
        16,
        18,
        1.5,
        rng() * Math.PI * 2,
        false
      );
      pushLightAnchor(
        lightAnchors,
        cx,
        cz,
        0,
        shipCenterX,
        mainDeckY + 4.4,
        gangZ,
        0xffca7a,
        18,
        24,
        1.5,
        rng() * Math.PI * 2,
        false
      );
    }

    return {
      worldX: cx,
      worldZ: cz,
      minX: zoneMinX,
      maxX: zoneMaxX,
      minZ: zoneMinZ,
      maxZ: zoneMaxZ,
      floors,
      stairs,
    };
  }

  return {
    buildHarborPierAndVessels,
  };
}
