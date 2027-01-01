import * as THREE from 'three';
import { HISTORICAL_ARTIFACTS, STREET_LETTERS } from '../../data/historicalArchive';
import {
  CityBlockRecord,
  CollisionBox,
  ConeLightData,
  HotelElevatorZone,
  HotelFloorSlab,
  HotelInteriorZone,
  HotelStairFlight,
  LightAnchor,
  RainShelterBox,
  RainSpoutPoint,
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
  WindowBatch,
  addWindowsGrid,
  appendBuildingExteriorDetails,
  applyBoxWorldUVs,
  bakeGroupToParts,
  buildInstancedMeshFromMatrices,
  isInsideOppositeUnionPlatform,
  localBoxToWorldAABB,
  localDirToWorld,
  localToWorldXZ,
  pushLightAnchor,
  pushRainShelterBox,
  pushRainSpout,
  pushRectCornerSpouts,
} from './shared';
import { StreetPropsGenerator } from './streetProps';
import { isPointInWestRailClearance } from './westRailNetwork';
import { SubwayStationGenerator } from './subwayStation';

const _instDummy = new THREE.Object3D();

// Shared hotel vertical & floorplan constants
export const HOTEL_LOBBY_Y = 0.18;
export const HOTEL_LOBBY_H = 5.20; // Matches existing grand brass entrance doors & transom (F2 = 5.38m)
export const HOTEL_FLOOR_H = 4.10; // Crisp Art Deco guest-floor story height (4..16 floors -> 18.2m..67.4m!)
export const HOTEL_ATRIUM_HALF_X = 4.6; // Shrunk from 6.2m -> 4.6m to make room for real guest suites on both sides!
export const HOTEL_CORRIDOR_OUTER_X = 7.4; // 2.8m-wide galleries flanking the atrium (rooms occupy |x| ∈ [7.4, 16.8])
export const HOTEL_INNER_HALF_X = 16.8; // Full interior width inside the 36m exterior shell (9.4m deep side rooms!)
export const HOTEL_INNER_HALF_Z = 15.6; // Full interior depth inside the 34m exterior shell
export const HOTEL_ELEV_MIN_X = -1.65;
export const HOTEL_ELEV_MAX_X = 1.65;
export const HOTEL_ELEV_MIN_Z = -11.0;
export const HOTEL_ELEV_MAX_Z = -7.8;

export interface HotelElevatorEval {
  y: number;
  doorOpen: number;
  stoppedFloor: number;
  direction: 1 | -1 | 0;
  cabShudderX: number;
  cabShudderRoll: number;
  doorShudderZ: number;
}

const ELEV_LOBBY_DWELL = 4.2;
const ELEV_FLOOR_DWELL = 2.8;
const ELEV_DOOR_OPEN_DELAY = 0.18; // Brief mechanical brake-settle beat before lattice gates unlatch
const ELEV_DOOR_CLOSE_LEAD = 0.22; // Brief safety-interlock latch beat before motor engages
const ELEV_DOOR_ANIM = 0.62;
const ELEV_UP_SPEED = 4.6; // Express climb speed (m/s)
const ELEV_DOWN_STEP_DUR = 1.65; // Smooth floor-to-floor descent time (s)

interface DoorAnimEval {
  open: number;
  shudderZ: number;
}

function evalElevatorDoorAnim(tLocal: number, dwellDur: number): DoorAnimEval {
  const openStart = ELEV_DOOR_OPEN_DELAY;
  const openEnd = openStart + ELEV_DOOR_ANIM;
  const closeEnd = dwellDur - ELEV_DOOR_CLOSE_LEAD;
  const closeStart = closeEnd - ELEV_DOOR_ANIM;

  if (tLocal <= openStart) {
    return { open: 0, shudderZ: 0 };
  }

  // Opening travel with subtle scissor-lattice track rattle
  if (tLocal < openEnd) {
    const dt = tLocal - openStart;
    const u = dt / ELEV_DOOR_ANIM;
    const base = u * u * (3 - 2 * u);
    const travelEnv = Math.sin(Math.PI * u);
    const openRipple = 0.015 * travelEnv * Math.sin(46 * dt);
    const shudderZ = 0.0085 * travelEnv * Math.sin(54 * dt);
    return {
      open: Math.max(0, Math.min(1, base + openRipple)),
      shudderZ,
    };
  }

  // Open jamb bumper recoil shudder right after leaves fold into jambs
  if (tLocal < closeStart) {
    const dt = tLocal - openEnd;
    if (dt < 0.34) {
      const decay = Math.exp(-11.5 * dt);
      const recoil = -0.042 * decay * Math.sin(36 * dt);
      const shudderZ = 0.010 * decay * Math.sin(48 * dt);
      return {
        open: Math.max(0, Math.min(1, 1 + recoil)),
        shudderZ,
      };
    }
    return { open: 1, shudderZ: 0 };
  }

  // Closing travel with subtle scissor-lattice track rattle
  if (tLocal < closeEnd) {
    const dt = tLocal - closeStart;
    const u = (closeEnd - tLocal) / ELEV_DOOR_ANIM;
    const base = u * u * (3 - 2 * u);
    const travelEnv = Math.sin(Math.PI * u);
    const closeRipple = 0.016 * travelEnv * Math.sin(48 * dt);
    const shudderZ = 0.009 * travelEnv * Math.sin(56 * dt);
    return {
      open: Math.max(0, Math.min(1, base + closeRipple)),
      shudderZ,
    };
  }

  // Center latch clunk & damped shudder as the two folding metal gates meet
  const dt = tLocal - closeEnd;
  if (dt < 0.28) {
    const decay = Math.exp(-13.5 * dt);
    const latchBounce = 0.026 * decay * Math.abs(Math.sin(40 * dt));
    const shudderZ = 0.012 * decay * Math.sin(52 * dt);
    return {
      open: Math.max(0, Math.min(1, latchBounce)),
      shudderZ,
    };
  }
  return { open: 0, shudderZ: 0 };
}

function evalCabStartShudder(
  dt: number,
  moveDir: 1 | -1
): { dy: number; dx: number; roll: number } {
  if (dt <= 0 || dt >= 0.48) return { dy: 0, dx: 0, roll: 0 };
  const decay = Math.exp(-8.5 * dt);
  return {
    dy: -moveDir * 0.022 * decay * Math.sin(34 * dt),
    dx: 0.0075 * decay * Math.sin(44 * dt),
    roll: 0.0042 * decay * Math.sin(38 * dt),
  };
}

function evalCabStopShudder(
  dt: number,
  arrivingDir: 1 | -1,
  minDy = -0.05
): { dy: number; dx: number; roll: number } {
  if (dt <= 0 || dt >= 0.62) return { dy: 0, dx: 0, roll: 0 };
  const decay = Math.exp(-6.6 * dt);
  const rawDy = arrivingDir * 0.030 * decay * Math.sin(24 * dt);
  return {
    dy: Math.max(minDy, rawDy),
    dx: 0.0095 * decay * Math.sin(40 * dt),
    roll: 0.0058 * decay * Math.sin(34 * dt),
  };
}

function smoothStep(u: number): number {
  const c = u < 0 ? 0 : u > 1 ? 1 : u;
  return c * c * (3 - 2 * c);
}

/**
 * Evaluates the deterministic central open-elevator trajectory for any hotel:
 * 1. Lobby dwell (floor 0, metal lattice doors open)
 * 2. Express non-stop ascent straight from Lobby (0) to Top Floor (N - 1)
 * 3. Top Floor dwell (floor N - 1, metal lattice doors open)
 * 4. Stops at EVERY intermediate floor (N - 2 down to 1) on the way back down to Lobby (0)!
 */
export function evalHotelElevatorState(
  floorYs: number[],
  elapsed: number,
  phaseOffset: number
): HotelElevatorEval {
  const n = floorYs.length;
  if (n <= 1) {
    return {
      y: floorYs[0] ?? HOTEL_LOBBY_Y,
      doorOpen: 1,
      stoppedFloor: 0,
      direction: 0,
      cabShudderX: 0,
      cabShudderRoll: 0,
      doorShudderZ: 0,
    };
  }
  const f0 = floorYs[0];
  const fTop = floorYs[n - 1];
  let maxGap = 0;
  for (let i = 1; i < n; i++) {
    const g = Math.abs(floorYs[i] - floorYs[i - 1]);
    if (g > maxGap) maxGap = g;
  }
  const isExpressSkip = maxGap > 6.5;
  const upSpeed = isExpressSkip ? 8.2 : ELEV_UP_SPEED;
  const downSpeed = 7.4;
  const floorDwell = isExpressSkip ? 3.8 : ELEV_FLOOR_DWELL;
  const upDur = Math.max(2.2, (fTop - f0) / upSpeed + 0.9);
  const getDownSegDur = (hi: number, lo: number): number => {
    const dist = Math.abs(floorYs[hi] - floorYs[lo]);
    if (dist <= 6.5) return ELEV_DOWN_STEP_DUR;
    return Math.max(ELEV_DOWN_STEP_DUR, dist / downSpeed + 0.9);
  };
  const intermediateStops = Math.max(0, n - 2);
  let totalDownTravel = 0;
  for (let hi = n - 1; hi >= 1; hi--) {
    totalDownTravel += getDownSegDur(hi, hi - 1);
  }
  const cycleDur =
    ELEV_LOBBY_DWELL +
    upDur +
    floorDwell +
    totalDownTravel +
    intermediateStops * floorDwell;

  const rawT = (elapsed + phaseOffset) % cycleDur;
  let t = rawT < 0 ? rawT + cycleDur : rawT;

  const evalTrapezoidFrac = (localT: number, dur: number): number => {
    const accelT = Math.min(0.85, dur * 0.25);
    if (dur <= 2 * accelT) {
      return smoothStep(localT / dur);
    }
    const cruiseT = dur - 2 * accelT;
    const effTotal = accelT + cruiseT;
    if (localT < accelT) {
      return (0.5 * (localT * localT) / accelT) / effTotal;
    }
    if (localT <= accelT + cruiseT) {
      return (0.5 * accelT + (localT - accelT)) / effTotal;
    }
    const rem = dur - localT;
    return 1 - (0.5 * (rem * rem) / accelT) / effTotal;
  };

  // 1. Lobby stop (floor 0 — arriving from floor 1 downward; clamp minDy to stay strictly above dark shaft bottom plate)
  if (t < ELEV_LOBBY_DWELL) {
    const stop = evalCabStopShudder(t, -1, -0.006);
    const door = evalElevatorDoorAnim(t, ELEV_LOBBY_DWELL);
    return {
      y: f0 + stop.dy,
      doorOpen: door.open,
      stoppedFloor: 0,
      direction: 0,
      cabShudderX: stop.dx,
      cabShudderRoll: stop.roll,
      doorShudderZ: door.shudderZ,
    };
  }
  t -= ELEV_LOBBY_DWELL;

  // 2. Express ascent straight from Lobby (0) to Top Floor (n - 1)
  if (t < upDur) {
    const frac = evalTrapezoidFrac(t, upDur);
    const start = evalCabStartShudder(t, 1);
    const baseY = f0 + (fTop - f0) * frac;
    return {
      y: Math.max(f0 - 0.006, baseY + start.dy),
      doorOpen: 0,
      stoppedFloor: -1,
      direction: 1,
      cabShudderX: start.dx,
      cabShudderRoll: start.roll,
      doorShudderZ: 0,
    };
  }
  t -= upDur;

  // 3. Top Floor stop (floor n - 1 — arriving from express ascent upward)
  if (t < floorDwell) {
    const stop = evalCabStopShudder(t, 1);
    const door = evalElevatorDoorAnim(t, floorDwell);
    return {
      y: fTop + stop.dy,
      doorOpen: door.open,
      stoppedFloor: n - 1,
      direction: 0,
      cabShudderX: stop.dx,
      cabShudderRoll: stop.roll,
      doorShudderZ: door.shudderZ,
    };
  }
  t -= floorDwell;

  // 4. Descent stopping at each served stop (n - 2 down to 1), then returning to Lobby (0)
  for (let hi = n - 1; hi >= 1; hi--) {
    const lo = hi - 1;
    const segDur = getDownSegDur(hi, lo);
    if (t < segDur) {
      const frac = isExpressSkip ? evalTrapezoidFrac(t, segDur) : smoothStep(t / segDur);
      const start = evalCabStartShudder(t, -1);
      const baseY = floorYs[hi] + (floorYs[lo] - floorYs[hi]) * frac;
      return {
        y: Math.max(f0 - 0.006, baseY + start.dy),
        doorOpen: 0,
        stoppedFloor: -1,
        direction: -1,
        cabShudderX: start.dx,
        cabShudderRoll: start.roll,
        doorShudderZ: 0,
      };
    }
    t -= segDur;

    if (lo > 0) {
      if (t < floorDwell) {
        const stop = evalCabStopShudder(t, -1);
        const door = evalElevatorDoorAnim(t, floorDwell);
        return {
          y: floorYs[lo] + stop.dy,
          doorOpen: door.open,
          stoppedFloor: lo,
          direction: 0,
          cabShudderX: stop.dx,
          cabShudderRoll: stop.roll,
          doorShudderZ: door.shudderZ,
        };
      }
      t -= floorDwell;
    }
  }

  return {
    y: f0,
    doorOpen: 0,
    stoppedFloor: 0,
    direction: 0,
    cabShudderX: 0,
    cabShudderRoll: 0,
    doorShudderZ: 0,
  };
}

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

  const rubbleOccluder = createClosedPrismOccluderTemplate(0.45, 0.62, 0.92, 6);
  const hotelSpireOccluder = createClosedPrismOccluderTemplate(1.8, 3.2, 4.5, 8);
  const hotelColCollarOccluder = createClosedPrismOccluderTemplate(0.54, 0.54, 0.32, 10);
  const hotelColShaftOccluder = createClosedPrismOccluderTemplate(0.38, 0.42, 1.0, 8);

  const rubbleBlockGeo = regGeo(new THREE.DodecahedronGeometry(0.75, 0));

  // Dedicated crisp ivory hotel bed linen & wrought-iron cage materials
  const linenMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xf4efe4,
      roughness: 0.86,
      metalness: 0.0,
    })
  );
  const darkIronMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x26292e,
      roughness: 0.42,
      metalness: 0.72,
    })
  );
  const elevPitMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x101216,
      roughness: 0.78,
      metalness: 0.38,
    })
  );

  // Ornate Multi-Floor Hotel Interior Shared Geometries (instanced across up to 16 floors & 120 rooms!)
  const hotelUnitBoxGeo = regGeo(new THREE.BoxGeometry(1, 1, 1));
  const hotelBalusterGeo = regGeo(new THREE.CylinderGeometry(0.032, 0.048, 0.96, 8));
  const hotelSconceBracketGeo = regGeo(new THREE.BoxGeometry(0.14, 0.24, 0.12));
  const hotelSconceShadeGeo = regGeo(new THREE.ConeGeometry(0.12, 0.26, 8, 1, true));
  hotelSconceShadeGeo.rotateX(Math.PI);
  const hotelElevDialGeo = regGeo(
    new THREE.CylinderGeometry(0.55, 0.55, 0.1, 12, 1, false, 0, Math.PI)
  );
  hotelElevDialGeo.rotateX(Math.PI / 2);
  hotelElevDialGeo.rotateZ(-Math.PI / 2);
  const hotelColCollarGeo = regGeo(new THREE.CylinderGeometry(0.54, 0.54, 0.32, 14));
  const hotelChandRingLargeGeo = regGeo(new THREE.TorusGeometry(2.5, 0.10, 8, 24));
  const hotelChandRingMidGeo = regGeo(new THREE.TorusGeometry(1.65, 0.085, 8, 20));
  const hotelChandRingSmallGeo = regGeo(new THREE.TorusGeometry(0.95, 0.075, 8, 16));
  const hotelChandBulbGeo = regGeo(new THREE.SphereGeometry(0.12, 8, 6));

  // Helper: Builds a bold, clearly visible 1930s open folding metal scissor-lattice elevator gate leaf
  // (no glass or solid wood panels), pivoted at its outer jamb x = 0 and extending along `dirSign`
  // (+1 for left leaf, -1 for right leaf) over width 1.30m (two leaves meet flush at x = 0).
  const buildElevatorDoorLeafParts = (
    dirSign: 1 | -1,
    isCabinDoor: boolean
  ) => {
    const tmp = new THREE.Group();
    const parts: THREE.BufferGeometry[] = [];
    const w = 1.30;
    const h = isCabinDoor ? 2.66 : 2.78;
    const addPart = (
      bw: number,
      bh: number,
      bd: number,
      px: number,
      py: number,
      pz: number,
      mat: THREE.Material,
      rz = 0
    ) => {
      const g = new THREE.BoxGeometry(bw, bh, bd);
      parts.push(g);
      const m = new THREE.Mesh(g, mat);
      m.position.set(dirSign * px, py, pz);
      m.rotation.z = dirSign * rz;
      tmp.add(m);
    };

    const accentMat = mats.agedBrass;
    const picketMat = isCabinDoor ? mats.agedBrass : darkIronMat;
    const scissorMat = isCabinDoor ? darkIronMat : mats.agedBrass;

    // 1. Top & Bottom Folding Gate Guide Channels + Outer Jamb & Center Meeting Stiles
    addPart(0.085, h, 0.078, 0.0425, h * 0.5, 0, accentMat); // Outer jamb stile
    addPart(0.095, h, 0.088, w - 0.0475, h * 0.5, 0, accentMat); // Center meeting stile
    addPart(w, 0.085, 0.082, w * 0.5, 0.0425, 0, accentMat); // Bottom guide channel
    addPart(w, 0.09, 0.082, w * 0.5, h - 0.045, 0, accentMat); // Top hanging track bar

    // 2. Full-Height Vertical Folding Metal Pickets & Repeating Scissor-Lattice Diamond X-Bars
    const innerMinX = 0.09;
    const innerMaxX = w - 0.10;
    const innerSpan = innerMaxX - innerMinX;
    const innerBot = 0.08;
    const innerTop = h - 0.09;
    const innerH = innerTop - innerBot;
    const innerMidY = (innerBot + innerTop) * 0.5;

    const bays = 4;
    for (let i = 1; i < bays; i++) {
      const px = innerMinX + (i / bays) * innerSpan;
      addPart(0.046, innerH, 0.052, px, innerMidY, 0, picketMat);
    }

    const tiers = 4;
    const cellW = innerSpan / bays;
    const tierH = innerH / tiers;
    const diagLen = Math.hypot(cellW, tierH * 0.90);
    const diagAng = Math.atan2(tierH * 0.90, cellW);
    for (let ty = 0; ty < tiers; ty++) {
      const cyBar = innerBot + (ty + 0.5) * tierH;
      for (let tx = 0; tx < bays; tx++) {
        const cxBar = innerMinX + (tx + 0.5) * cellW;
        addPart(diagLen, 0.042, 0.028, cxBar, cyBar, 0.022, scissorMat, diagAng);
        addPart(diagLen, 0.042, 0.028, cxBar, cyBar, -0.022, scissorMat, -diagAng);
      }
    }

    // Horizontal mid-height scissor tie-bar for extra silhouette readability in dim atrium light
    addPart(innerSpan, 0.055, 0.064, (innerMinX + innerMaxX) * 0.5, innerMidY, 0, accentMat);

    // 3. Prominent Dual-Sided Brass Gate Pull Handles near the center meeting stile
    addPart(0.052, 0.50, 0.052, w - 0.15, 1.32, 0.08, accentMat);
    addPart(0.052, 0.50, 0.052, w - 0.15, 1.32, -0.08, accentMat);
    addPart(0.042, 0.048, 0.17, w - 0.15, 1.53, 0, accentMat);
    addPart(0.042, 0.048, 0.17, w - 0.15, 1.11, 0, accentMat);

    const baked = bakeGroupToParts(tmp, regGeo);
    for (let i = 0; i < parts.length; i++) parts[i].dispose();
    return baked;
  };

  const floorDoorLeftParts = buildElevatorDoorLeafParts(1, false);
  const floorDoorRightParts = buildElevatorDoorLeafParts(-1, false);
  const cabDoorLeftParts = buildElevatorDoorLeafParts(1, true);
  const cabDoorRightParts = buildElevatorDoorLeafParts(-1, true);

  const createBiPartingElevatorDoorGroup = (isCabinDoor: boolean): THREE.Group => {
    const grp = new THREE.Group();
    const leftLeaf = new THREE.Group();
    leftLeaf.position.set(-1.30, 0, 0);
    const leftParts = isCabinDoor ? cabDoorLeftParts : floorDoorLeftParts;
    for (let i = 0; i < leftParts.length; i++) {
      leftLeaf.add(new THREE.Mesh(leftParts[i].geo, leftParts[i].mat));
    }

    const rightLeaf = new THREE.Group();
    rightLeaf.position.set(1.30, 0, 0);
    const rightParts = isCabinDoor ? cabDoorRightParts : floorDoorRightParts;
    for (let i = 0; i < rightParts.length; i++) {
      rightLeaf.add(new THREE.Mesh(rightParts[i].geo, rightParts[i].mat));
    }

    grp.add(leftLeaf, rightLeaf);
    return grp;
  };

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
    numFloors: number,
    floorYs: number[],
    ceilY: number,
    localInteriorGroup: THREE.Group,
    rng: () => number,
    colliders: CollisionBox[],
    artifacts: WorldArtifact[],
    lightAnchors: LightAnchor[],
    interiorCasters: StaticShadowCaster[]
  ): HotelInteriorZone {
    const F0 = floorYs[0];
    const FTop = floorYs[numFloors - 1];

    // Layout constants
    const AX = HOTEL_ATRIUM_HALF_X; // 4.6m (shrunken open atrium half-width)
    const CX_WALL = HOTEL_CORRIDOR_OUTER_X; // 7.4m (corridor / guest-room wall)
    const RX_MAX = HOTEL_INNER_HALF_X; // 16.8m (outer wall inner face -> 9.4m deep actual guest suites!)
    const RZ_MIN = -HOTEL_INNER_HALF_Z; // -15.6m
    const RZ_MAX = HOTEL_INNER_HALF_Z; // +15.6m
    const ATR_MIN_Z = -4.8;
    const ATR_MAX_Z = 11.6;
    const ELEV_FRONT_Z = HOTEL_ELEV_MAX_Z; // -7.8m
    const ELEV_BACK_Z = HOTEL_ELEV_MIN_Z; // -11.0m
    const STAIR_TOP_Z = -14.2; // 6.4m stair run from z = -7.8 north to z = -14.2

    // 4 guest room bays along Z per side (each 7.8m wide × 9.4m deep!)
    const ROOM_Z_SPLITS = [-15.6, -7.8, 0.0, 7.8, 15.6] as const;
    const ROOM_DOOR_ZS = [-11.7, -3.9, 3.9, 11.7] as const;
    const DOOR_HALF_W = 0.92; // 1.84m wide inviting open doorways

    const floors: HotelFloorSlab[] = [];
    const stairs: HotelStairFlight[] = [];

    // Ground Lobby Floor (Floor 1, covers entire footprint + front vestibule up to entrance doors!)
    floors.push({ minX: -RX_MAX, maxX: RX_MAX, minZ: RZ_MIN, maxZ: 17.6, y: F0 });

    // Build Upper Floor Slabs (Floors 2 .. numFloors) & Alternating Left/Right Floor-to-Floor Staircases
    for (let k = 0; k < numFloors; k++) {
      const fy = floorYs[k];

      // Alternating smaller staircase leading from floor k -> floor k + 1:
      // Even k (Floor 1->2, 3->4, 5->6...) on LEFT of elevator (x ∈ [-4.6, -2.1])
      // Odd  k (Floor 2->3, 4->5, 6->7...) on RIGHT of elevator (x ∈ [+2.1, +4.6])
      if (k < numFloors - 1) {
        const isLeft = k % 2 === 0;
        const stMinX = isLeft ? -AX : 2.1;
        const stMaxX = isLeft ? -2.1 : AX;
        stairs.push({
          minX: stMinX,
          maxX: stMaxX,
          minZ: STAIR_TOP_Z,
          maxZ: ELEV_FRONT_Z,
          axis: 'z',
          dir: -1, // ascends North (-Z) from z = -7.8 up to z = -14.2!
          yLow: fy,
          yHigh: floorYs[k + 1],
        });
      }

      if (k === 0) continue; // Lobby floor already added

      // West & East Side Wing Slabs (actual guest rooms + side corridors, full depth [-15.6, +15.6]!)
      floors.push({ minX: -RX_MAX, maxX: -AX, minZ: RZ_MIN, maxZ: RZ_MAX, y: fy });
      floors.push({ minX: AX, maxX: RX_MAX, minZ: RZ_MIN, maxZ: RZ_MAX, y: fy });

      // Front Balcony Gallery across atrium front (z ∈ [+11.6, +15.6])
      floors.push({ minX: -AX, maxX: AX, minZ: ATR_MAX_Z, maxZ: RZ_MAX, y: fy });

      // Central Elevator Lobby Balcony directly in front of the open elevator (z ∈ [-7.8, -4.8])
      floors.push({ minX: -AX, maxX: AX, minZ: ELEV_FRONT_Z, maxZ: ATR_MIN_Z, y: fy });

      // Rear Stair Landing Gallery connecting Left & Right stairwells behind the elevator (z ∈ [-15.6, -14.2])
      floors.push({ minX: -AX, maxX: AX, minZ: RZ_MIN, maxZ: STAIR_TOP_Z, y: fy });

      // Rear landing pad behind elevator shaft (x ∈ [-2.1, +2.1], z ∈ [-14.2, -11.0])
      floors.push({ minX: -2.1, maxX: 2.1, minZ: STAIR_TOP_Z, maxZ: ELEV_BACK_Z, y: fy });

      // Opposite stair bay slab (the stair arriving from floor k-1 leaves its own bay OPEN for headroom,
      // while the opposite side bay has a solid slab ready to launch the next stair up!)
      const arrivingWasLeft = (k - 1) % 2 === 0;
      if (arrivingWasLeft) {
        // Left bay [-4.6, -2.1] is OPEN for arriving stair; Right bay [+2.1, +4.6] is SOLID!
        floors.push({ minX: 2.1, maxX: AX, minZ: STAIR_TOP_Z, maxZ: ELEV_FRONT_Z, y: fy });
      } else {
        // Right bay [+2.1, +4.6] is OPEN for arriving stair; Left bay [-4.6, -2.1] is SOLID!
        floors.push({ minX: -AX, maxX: -2.1, minZ: STAIR_TOP_Z, maxZ: ELEV_FRONT_Z, y: fy });
      }
    }

    // Batched InstancedMesh matrix pools (single draw call per material even on 16-story hotels!)
    const marbleBoxes: THREE.Matrix4[] = [];
    const carpetBoxes: THREE.Matrix4[] = [];
    const giltBoxes: THREE.Matrix4[] = [];
    const brassBoxes: THREE.Matrix4[] = [];
    const mahoganyBoxes: THREE.Matrix4[] = [];
    const linenBoxes: THREE.Matrix4[] = [];
    const darkIronBoxes: THREE.Matrix4[] = [];
    const litBoxes: THREE.Matrix4[] = [];
    const balusterMats: THREE.Matrix4[] = [];
    const sconceBrkMats: THREE.Matrix4[] = [];
    const sconceShdMats: THREE.Matrix4[] = [];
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
      ry = 0,
      rx = 0,
      rz = 0
    ) => {
      _instDummy.position.set(px, py, pz);
      _instDummy.rotation.set(rx, ry, rz);
      _instDummy.scale.set(sx, sy, sz);
      _instDummy.updateMatrix();
      arr.push(_instDummy.matrix.clone());
    };

    // =========================================================================
    // 1. WALKABLE FLOOR SLABS, CORRIDOR RUNNERS & LOBBY CARPETING
    // =========================================================================
    for (let i = 1; i < floors.length; i++) {
      const fl = floors[i];
      const w = fl.maxX - fl.minX;
      const d = fl.maxZ - fl.minZ;
      const fx = (fl.minX + fl.maxX) * 0.5;
      const fz = (fl.minZ + fl.maxZ) * 0.5;
      // Marble floor deck (top exactly at fl.y) + gilded plaster ceiling soffit underside
      pushBox(marbleBoxes, fx, fl.y - 0.10, fz, w, 0.20, d);
      pushBox(giltBoxes, fx, fl.y - 0.28, fz, w, 0.16, d);

      // Cast shadows for every floor/balcony/corridor/room slab so chandelier light & flashlight never bleed vertically!
      pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, fx, fl.y - 0.18, fz, w, 0.34, d);
    }

    // Lobby Grand Crimson-Gold Carpet Runner from brass entrance doors straight to the Central Open Elevator!
    pushBox(carpetBoxes, 0, F0 + 0.012, 4.4, 3.2, 0.024, 24.4);
    // Lobby Reception & Salon side area rugs
    pushBox(carpetBoxes, -12.0, F0 + 0.012, 0.0, 7.6, 0.024, 26.0);
    pushBox(carpetBoxes, 12.0, F0 + 0.012, 0.0, 7.6, 0.024, 26.0);

    // =========================================================================
    // 2. SMALLER ALTERNATING LEFT & RIGHT STAIRCASES (Floor-to-Floor flanking the Elevator)
    // =========================================================================
    const addStairFlight = (st: HotelStairFlight, stepCount: number) => {
      const wX = st.maxX - st.minX;
      const dZ = st.maxZ - st.minZ;
      const treadRun = dZ / stepCount;
      const risePerStep = (st.yHigh - st.yLow) / stepCount;
      const cxStep = (st.minX + st.maxX) * 0.5;

      for (let s = 0; s < stepCount; s++) {
        const t = (s + 0.5) / stepCount;
        const stepTop = st.yLow + (s + 1) * risePerStep;
        const stepH = risePerStep + 0.16;
        const cy = stepTop - stepH * 0.5;
        const sz = st.minZ + (st.dir === 1 ? t : 1 - t) * dZ;
        pushBox(marbleBoxes, cxStep, cy, sz, wX - 0.06, stepH, treadRun + 0.05);
        pushBox(carpetBoxes, cxStep, stepTop + 0.012, sz, wX * 0.62, 0.024, treadRun + 0.03);
        pushBox(
          brassBoxes,
          cxStep,
          stepTop + 0.02,
          sz + (st.dir === 1 ? -treadRun * 0.45 : treadRun * 0.45),
          wX * 0.66,
          0.022,
          0.026
        );
      }

      // Sloped mahogany handrails & brass balusters along both sides of the staircase
      const railSpan = Math.hypot(dZ, st.yHigh - st.yLow);
      const slopeAngle = Math.atan2(st.yHigh - st.yLow, dZ);
      const midY = (st.yLow + st.yHigh) * 0.5 + 0.96;
      const czMid = (st.minZ + st.maxZ) * 0.5;
      const railRotX = st.dir === 1 ? -slopeAngle : slopeAngle;
      const postCount = 6;

      // Stepped solid stair carriage shadow casters (axis-aligned in local space so all rotSteps align cleanly)
      const casterSteps = 4;
      const casterStepD = dZ / casterSteps + 0.08;
      const casterStepH = (st.yHigh - st.yLow) / casterSteps + 0.24;
      for (let cs = 0; cs < casterSteps; cs++) {
        const ct = (cs + 0.5) / casterSteps;
        const csZ = st.dir === 1 ? st.minZ + ct * dZ : st.maxZ - ct * dZ;
        const csY = st.yLow + ct * (st.yHigh - st.yLow) - 0.16;
        pushStaticBoxCaster(
          interiorCasters,
          cx,
          cz,
          rotSteps,
          cxStep,
          csY,
          csZ,
          wX - 0.08,
          casterStepH,
          casterStepD
        );
      }

      for (const side of [-1, 1] as const) {
        const rx = side < 0 ? st.minX + 0.08 : st.maxX - 0.08;
        pushBox(mahoganyBoxes, rx, midY, czMid, 0.10, 0.08, railSpan, 0, railRotX, 0);
        for (let p = 0; p <= postCount; p++) {
          const pt = p / postCount;
          const pz = st.minZ + (st.dir === 1 ? pt : 1 - pt) * dZ;
          const py = THREE.MathUtils.lerp(st.yLow, st.yHigh, pt);
          _instDummy.position.set(rx, py + 0.48, pz);
          _instDummy.rotation.set(0, 0, 0);
          _instDummy.scale.set(1, 1, 1);
          _instDummy.updateMatrix();
          balusterMats.push(_instDummy.matrix.clone());
        }
      }

      // Side containment colliders along outer & inner edges of stair flight so player stays cleanly on steps
      const colMinY = st.yLow + 0.15;
      const colMaxY = st.yHigh + 1.1;
      colliders.push(
        localBoxToWorldAABB(cx, cz, rotSteps, st.minX - 0.06, czMid, 0.10, dZ * 0.5, colMaxY, colMinY)
      );
      colliders.push(
        localBoxToWorldAABB(cx, cz, rotSteps, st.maxX + 0.06, czMid, 0.10, dZ * 0.5, colMaxY, colMinY)
      );
    };

    for (let i = 0; i < stairs.length; i++) {
      addStairFlight(stairs[i], i === 0 ? 18 : 15);
    }

    // =========================================================================
    // 3. BALUSTRADES & SAFETY GUARDRAILS AROUND SHRUNKEN ATRIUM & OPEN STAIRWELLS
    // =========================================================================
    const addBalustrade = (x0: number, z0: number, x1: number, z1: number, floorY: number) => {
      const len = Math.hypot(x1 - x0, z1 - z0);
      if (len < 0.2) return;
      const midX = (x0 + x1) * 0.5;
      const midZ = (z0 + z1) * 0.5;
      const alongX = Math.abs(x1 - x0) >= Math.abs(z1 - z0);
      const sx = alongX ? len : 0.14;
      const sz = alongX ? 0.14 : len;

      pushBox(marbleBoxes, midX, floorY + 0.08, midZ, sx, 0.16, sz);
      pushBox(
        mahoganyBoxes,
        midX,
        floorY + 1.04,
        midZ,
        alongX ? len + 0.06 : 0.18,
        0.09,
        alongX ? 0.18 : len + 0.06
      );
      // Cast crisp atrium balustrade handrail shadows onto balconies & lobby floor below
      pushStaticBoxCaster(
        interiorCasters,
        cx,
        cz,
        rotSteps,
        midX,
        floorY + 1.04,
        midZ,
        alongX ? len + 0.04 : 0.18,
        0.10,
        alongX ? 0.18 : len + 0.04
      );

      const count = Math.max(2, Math.floor(len / 1.15));
      for (let b = 0; b <= count; b++) {
        const t = b / count;
        _instDummy.position.set(
          THREE.MathUtils.lerp(x0, x1, t),
          floorY + 0.56,
          THREE.MathUtils.lerp(z0, z1, t)
        );
        _instDummy.rotation.set(0, 0, 0);
        _instDummy.scale.set(1, 1, 1);
        _instDummy.updateMatrix();
        balusterMats.push(_instDummy.matrix.clone());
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

    for (let k = 1; k < numFloors; k++) {
      const fy = floorYs[k];
      // Atrium Lightwell perimeter balustrades (x = ±4.6, z = -4.8, z = +11.6)
      addBalustrade(-AX, ATR_MIN_Z, -AX, ATR_MAX_Z, fy);
      addBalustrade(AX, ATR_MIN_Z, AX, ATR_MAX_Z, fy);
      addBalustrade(-AX, ATR_MIN_Z, AX, ATR_MIN_Z, fy);
      addBalustrade(-AX, ATR_MAX_Z, AX, ATR_MAX_Z, fy);

      // Guardrail sealing the open stairwell edge where the stair from floor k-1 arrives!
      const arrivingWasLeft = (k - 1) % 2 === 0;
      if (arrivingWasLeft) {
        // Left stair bay [-4.6, -2.1] is open on floor k: guard its front (z=-7.8) and West side (x=-4.6)
        addBalustrade(-AX, ELEV_FRONT_Z, -2.1, ELEV_FRONT_Z, fy);
        addBalustrade(-AX, STAIR_TOP_Z, -AX, ELEV_FRONT_Z, fy);
      } else {
        // Right stair bay [+2.1, +4.6] is open on floor k: guard its front (z=-7.8) and East side (x=+4.6)
        addBalustrade(2.1, ELEV_FRONT_Z, AX, ELEV_FRONT_Z, fy);
        addBalustrade(AX, STAIR_TOP_Z, AX, ELEV_FRONT_Z, fy);
      }
    }

    // =========================================================================
    // 4. CENTRAL OPEN BIRDCAGE ELEVATOR WITH VISIBLE BI-PARTING ART DECO DOORS
    // =========================================================================
    const elevH = ceilY - F0;
    const elevCenterZ = (ELEV_MIN_Z_CONST() + ELEV_FRONT_Z) * 0.5; // -9.4
    function ELEV_MIN_Z_CONST() {
      return ELEV_BACK_Z;
    }

    // 4A. Open Wrought-Iron Skeletal Guide Shaft Tower rising F0 .. ceilY
    // Dark cast-iron shaft bottom plate sitting cleanly above lobbyFloor top (0.210) and strictly below cabFloor bottom (0.2455)
    const shaftPitOuter = new THREE.Mesh(new THREE.BoxGeometry(3.30, 0.018, 3.20), darkIronMat);
    shaftPitOuter.position.set(0, F0 + 0.041, elevCenterZ); // spans [0.212, 0.230]
    shaftPitOuter.receiveShadow = true;
    const shaftPitInner = new THREE.Mesh(new THREE.BoxGeometry(2.96, 0.008, 2.86), elevPitMat);
    shaftPitInner.position.set(0, F0 + 0.051, elevCenterZ); // spans [0.227, 0.235]
    shaftPitInner.receiveShadow = true;
    localInteriorGroup.add(shaftPitOuter, shaftPitInner);

    for (const sx of [HOTEL_ELEV_MIN_X, HOTEL_ELEV_MAX_X]) {
      for (const sz of [ELEV_BACK_Z, ELEV_FRONT_Z]) {
        pushBox(darkIronBoxes, sx, F0 + elevH * 0.5, sz, 0.16, elevH, 0.16);
        pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, sx, F0 + elevH * 0.5, sz, 0.16, elevH, 0.16);
      }
      // Vertical steel guide T-rails on left & right interior shaft walls
      pushBox(brassBoxes, sx * 0.94, F0 + elevH * 0.5, elevCenterZ, 0.08, elevH, 0.12);
    }

    // Open horizontal shaft tie-rings & vertical lattice cage safety bars along Left, Right, and Back of shaft
    for (let k = 0; k < numFloors; k++) {
      const fy = floorYs[k];
      const storyH = k === 0 ? HOTEL_LOBBY_H : HOTEL_FLOOR_H;
      // Horizontal shaft framing collar at each floor
      pushBox(darkIronBoxes, 0, fy + 2.86, ELEV_FRONT_Z, 3.42, 0.14, 0.16);
      pushBox(darkIronBoxes, 0, fy + 2.86, ELEV_BACK_Z, 3.42, 0.14, 0.16);
      pushBox(darkIronBoxes, HOTEL_ELEV_MIN_X, fy + 2.86, elevCenterZ, 0.16, 0.14, 3.24);
      pushBox(darkIronBoxes, HOTEL_ELEV_MAX_X, fy + 2.86, elevCenterZ, 0.16, 0.14, 3.24);
      pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, 0, fy + 2.86, ELEV_FRONT_Z, 3.42, 0.18, 0.18);

      // Open metal lattice safety grille bars enclosing Left, Right, and Back shaft walls at every story
      for (const sideX of [HOTEL_ELEV_MIN_X, HOTEL_ELEV_MAX_X]) {
        for (let bzBar = ELEV_BACK_Z + 0.55; bzBar <= ELEV_FRONT_Z - 0.5; bzBar += 0.55) {
          pushBox(darkIronBoxes, sideX, fy + storyH * 0.5, bzBar, 0.035, storyH - 0.12, 0.035);
        }
        pushBox(brassBoxes, sideX, fy + 1.05, elevCenterZ, 0.05, 0.06, 3.12);
      }
      for (let bxBar = HOTEL_ELEV_MIN_X + 0.55; bxBar <= HOTEL_ELEV_MAX_X - 0.5; bxBar += 0.55) {
        pushBox(darkIronBoxes, bxBar, fy + storyH * 0.5, ELEV_BACK_Z, 0.035, storyH - 0.12, 0.035);
      }
      pushBox(brassBoxes, 0, fy + 1.05, ELEV_BACK_Z, 3.22, 0.06, 0.05);

      // Ornate Art Deco Brass Elevator Archway & Glowing Semicircular Floor Dial above front shaft door
      pushBox(brassBoxes, -1.42, fy + 1.46, ELEV_FRONT_Z + 0.06, 0.24, 2.92, 0.14);
      pushBox(brassBoxes, 1.42, fy + 1.46, ELEV_FRONT_Z + 0.06, 0.24, 2.92, 0.14);
      pushBox(brassBoxes, 0, fy + 2.92, ELEV_FRONT_Z + 0.06, 3.10, 0.20, 0.16);
      pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, -1.42, fy + 1.46, ELEV_FRONT_Z + 0.06, 0.24, 2.92, 0.14);
      pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, 1.42, fy + 1.46, ELEV_FRONT_Z + 0.06, 0.24, 2.92, 0.14);
      _instDummy.position.set(0, fy + 3.28, ELEV_FRONT_Z + 0.08);
      _instDummy.rotation.set(0, 0, 0);
      _instDummy.scale.set(1, 1, 1);
      _instDummy.updateMatrix();
      elevDialMats.push(_instDummy.matrix.clone());
    }

    // Overhead Elevator Crown Sheave Wheel & Steel Hoist Frame at top of shaft (y = ceilY - 0.5)
    const sheaveMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.95, 0.95, 0.24, 16),
      mats.agedBrass
    );
    sheaveMesh.rotation.z = Math.PI / 2;
    sheaveMesh.position.set(0, ceilY - 0.75, elevCenterZ);
    localInteriorGroup.add(sheaveMesh);
    pushBox(darkIronBoxes, 0, ceilY - 0.22, elevCenterZ, 3.5, 0.24, 3.4);
    pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, 0, ceilY - 0.22, elevCenterZ, 3.5, 0.24, 3.4);

    // Permanent 3-sided shaft wall colliders (Left, Right, Back) spanning full height F0..ceilY
    colliders.push(
      localBoxToWorldAABB(cx, cz, rotSteps, HOTEL_ELEV_MIN_X - 0.06, elevCenterZ, 0.14, 1.65, ceilY, F0)
    );
    colliders.push(
      localBoxToWorldAABB(cx, cz, rotSteps, HOTEL_ELEV_MAX_X + 0.06, elevCenterZ, 0.14, 1.65, ceilY, F0)
    );
    colliders.push(
      localBoxToWorldAABB(cx, cz, rotSteps, 0, ELEV_BACK_Z - 0.06, 1.72, 0.14, ceilY, F0)
    );

    // 4B. Visible Bi-Parting Floor Landing Folding Metal Lattice Elevator Gates & Dynamic Safety Gate Colliders
    const floorDoorGroups: THREE.Group[] = [];
    const floorGateColliders: CollisionBox[] = [];
    for (let k = 0; k < numFloors; k++) {
      const fy = floorYs[k];
      const doorGrp = createBiPartingElevatorDoorGroup(false);
      // Centered in the grand brass elevator archway at z = ELEV_FRONT_Z + 0.04
      doorGrp.position.set(0, fy + 0.04, ELEV_FRONT_Z + 0.04);
      localInteriorGroup.add(doorGrp);
      floorDoorGroups.push(doorGrp);

      // Dynamic gate collider (drops maxY to -10 ONLY when elevator stops at floor k and opens its door!)
      const gateCol = localBoxToWorldAABB(
        cx,
        cz,
        rotSteps,
        0,
        ELEV_FRONT_Z + 0.04,
        1.48,
        0.14,
        fy + 2.85,
        fy
      );
      colliders.push(gateCol);
      floorGateColliders.push(gateCol);
    }

    // 4C. Animated Open Birdcage Elevator Cab (with folding metal lattice cabin door, lamp, & elevated floor clear of pit plate)
    const cabGroup = new THREE.Group();
    cabGroup.position.set(0, F0, elevCenterZ);

    // Polished mahogany & brass cab floor deck (at F0=0.18, spans [0.2455, 0.3105] — 10.5mm clear above dark shaft bottom plate 0.235!)
    const cabFloor = new THREE.Mesh(new THREE.BoxGeometry(3.04, 0.065, 2.98), mats.mahoganyWood);
    cabFloor.position.set(0, 0.098, 0);
    cabFloor.receiveShadow = true;
    const cabRug = new THREE.Mesh(new THREE.BoxGeometry(2.44, 0.018, 2.36), mats.hotelCarpet);
    cabRug.position.set(0, 0.140, 0);
    cabRug.receiveShadow = true;
    // Open birdcage cab canopy roof & glowing Art Deco frosted dome lamp
    const cabRoof = new THREE.Mesh(new THREE.BoxGeometry(3.08, 0.16, 3.02), darkIronMat);
    cabRoof.position.set(0, 2.98, 0);
    const cabRoofTrim = new THREE.Mesh(new THREE.BoxGeometry(3.16, 0.08, 3.10), mats.agedBrass);
    cabRoofTrim.position.set(0, 2.90, 0);
    const cabDomeLamp = new THREE.Mesh(
      new THREE.CylinderGeometry(0.42, 0.56, 0.24, 12),
      mats.chandelierCrystal
    );
    cabDomeLamp.position.set(0, 2.78, 0);
    cabGroup.add(cabFloor, cabRug, cabRoof, cabRoofTrim, cabDomeLamp);

    // Open birdcage wrought-iron + brass wainscoting & open vertical grille bars on West, East, and Rear of cab
    const cabW = 3.0;
    const cabD = 2.94;
    const cabBuildTmp = new THREE.Group();
    const cabTmpGeos: THREE.BufferGeometry[] = [];
    const addCabBox = (
      bw: number,
      bh: number,
      bd: number,
      px: number,
      py: number,
      pz: number,
      mat: THREE.Material
    ) => {
      const g = new THREE.BoxGeometry(bw, bh, bd);
      cabTmpGeos.push(g);
      const m = new THREE.Mesh(g, mat);
      m.position.set(px, py, pz);
      cabBuildTmp.add(m);
    };
    // 4 ornate corner posts (resting cleanly on cab floor top y=0.13 up to canopy y=2.98)
    for (const cxP of [-cabW * 0.48, cabW * 0.48]) {
      for (const czP of [-cabD * 0.48, cabD * 0.48]) {
        addCabBox(0.11, 2.85, 0.11, cxP, 1.555, czP, mats.agedBrass);
      }
    }
    // Overhead brass sliding door track rail & side jamb pockets across cab front
    addCabBox(cabW - 0.10, 0.10, 0.12, 0, 2.84, cabD * 0.48, mats.agedBrass);
    addCabBox(0.14, 2.72, 0.12, -1.36, 1.49, cabD * 0.48, mats.agedBrass);
    addCabBox(0.14, 2.72, 0.12, 1.36, 1.49, cabD * 0.48, mats.agedBrass);
    // Lower waist-high mahogany paneling + brass handrail around Left, Right, and Back of cab
    addCabBox(0.08, 0.92, cabD - 0.12, -cabW * 0.48, 0.59, 0, mats.mahoganyWood);
    addCabBox(0.08, 0.92, cabD - 0.12, cabW * 0.48, 0.59, 0, mats.mahoganyWood);
    addCabBox(cabW - 0.12, 0.92, 0.08, 0, 0.59, -cabD * 0.48, mats.mahoganyWood);
    addCabBox(0.12, 0.07, cabD - 0.08, -cabW * 0.46, 1.07, 0, mats.agedBrass);
    addCabBox(0.12, 0.07, cabD - 0.08, cabW * 0.46, 1.07, 0, mats.agedBrass);
    addCabBox(cabW - 0.08, 0.07, 0.12, 0, 1.07, -cabD * 0.46, mats.agedBrass);
    // Open upper metal lattice bars (y = 1.10..2.88) so rider sees straight out through the cage!
    for (let zBar = -1.1; zBar <= 1.15; zBar += 0.36) {
      addCabBox(0.032, 1.78, 0.032, -cabW * 0.48, 1.99, zBar, darkIronMat);
      addCabBox(0.032, 1.78, 0.032, cabW * 0.48, 1.99, zBar, darkIronMat);
    }
    for (let xBar = -1.1; xBar <= 1.15; xBar += 0.36) {
      addCabBox(0.032, 1.78, 0.032, xBar, 1.99, -cabD * 0.48, darkIronMat);
    }
    // Brass operator control box & throttle lever on front-left interior corner
    addCabBox(0.18, 0.48, 0.24, -1.26, 1.28, 1.05, mats.agedBrass);

    const bakedCab = bakeGroupToParts(cabBuildTmp, (g) => g);
    for (let i = 0; i < cabTmpGeos.length; i++) cabTmpGeos[i].dispose();
    for (let i = 0; i < bakedCab.length; i++) {
      const m = new THREE.Mesh(bakedCab[i].geo, bakedCab[i].mat);
      m.receiveShadow = true;
      cabGroup.add(m);
    }

    // Cab's own open folding metal lattice door resting cleanly on cabFloor (y = 0.131, height = 2.66)
    const cabDoorGroup = createBiPartingElevatorDoorGroup(true);
    cabDoorGroup.position.set(0, 0.131, cabD * 0.48);
    cabGroup.add(cabDoorGroup);
    localInteriorGroup.add(cabGroup);

    // Dynamic Steel Hoist Cables & Moving Iron Counterweight
    const cableGeo = new THREE.CylinderGeometry(0.032, 0.032, 1.0, 6);
    const cableMesh = new THREE.Mesh(cableGeo, darkIronMat);
    cableMesh.position.set(0, ceilY * 0.5, elevCenterZ);
    const counterweightMesh = new THREE.Mesh(
      new THREE.BoxGeometry(1.4, 2.2, 0.22),
      darkIronMat
    );
    counterweightMesh.position.set(0, ceilY - 3.5, ELEV_BACK_Z + 0.16);
    localInteriorGroup.add(cableMesh, counterweightMesh);

    // Dynamic front cab gate collider (active whenever elevator cab door is closed so player stays safely inside!)
    const cabFrontCollider = localBoxToWorldAABB(
      cx,
      cz,
      rotSteps,
      0,
      ELEV_FRONT_Z - 0.14,
      1.48,
      0.14,
      F0 + 2.85,
      F0
    );
    colliders.push(cabFrontCollider);

    // =========================================================================
    // 5. TOWERING ATRIUM COLUMNS, CORRIDORS, & ACTUAL FURNISHED SIDE GUEST ROOMS
    // =========================================================================
    const colH = ceilY - F0;
    const hotelColShaftGeo = new THREE.CylinderGeometry(0.38, 0.42, colH, 12);
    for (const colX of [-AX, AX]) {
      for (const colZ of [ATR_MIN_Z, 3.4, ATR_MAX_Z]) {
        const shaft = new THREE.Mesh(hotelColShaftGeo, mats.limestone);
        shaft.position.set(colX, F0 + colH * 0.5, colZ);
        localInteriorGroup.add(shaft);
        pushStaticPrismCaster(
          interiorCasters,
          hotelColShaftOccluder,
          cx,
          cz,
          rotSteps,
          colX,
          F0 + colH * 0.5,
          colZ,
          1,
          colH,
          1
        );
        colliders.push(
          localBoxToWorldAABB(cx, cz, rotSteps, colX, colZ, 0.48, 0.48, ceilY, F0)
        );
        for (let k = 0; k < numFloors; k++) {
          const collar = new THREE.Mesh(hotelColCollarGeo, mats.agedBrass);
          collar.position.set(colX, floorYs[k] + (k === 0 ? 0.22 : 0.0), colZ);
          localInteriorGroup.add(collar);
          if (k % 2 === 0) {
            pushStaticPrismCaster(
              interiorCasters,
              hotelColCollarOccluder,
              cx,
              cz,
              rotSteps,
              colX,
              floorYs[k],
              colZ
            );
          }
        }
      }
    }

    // Continuous Vertical Room-Partition & Corridor Wall Colliders + Shadow Casters covering ALL Upper Floors (F1 .. ceilY)
    // Only 16 colliders & 16 shadow casters total for ALL 8*(N-1) rooms across up to 16 floors!
    const upperWallMinY = floorYs[1];
    const upperWallSpanH = ceilY - upperWallMinY;
    const upperWallMidY = (upperWallMinY + ceilY) * 0.5;
    for (const side of [-1, 1] as const) {
      const cwX = side * CX_WALL;
      // Corridor wall segments between the 4 open room doorways (1.84m wide doorways left completely clear!)
      const segs: Array<[number, number]> = [
        [RZ_MIN, ROOM_DOOR_ZS[0] - DOOR_HALF_W],
        [ROOM_DOOR_ZS[0] + DOOR_HALF_W, ROOM_DOOR_ZS[1] - DOOR_HALF_W],
        [ROOM_DOOR_ZS[1] + DOOR_HALF_W, ROOM_DOOR_ZS[2] - DOOR_HALF_W],
        [ROOM_DOOR_ZS[2] + DOOR_HALF_W, ROOM_DOOR_ZS[3] - DOOR_HALF_W],
        [ROOM_DOOR_ZS[3] + DOOR_HALF_W, RZ_MAX],
      ];
      for (const [z0, z1] of segs) {
        const segMidZ = (z0 + z1) * 0.5;
        const segLen = z1 - z0;
        colliders.push(
          localBoxToWorldAABB(
            cx,
            cz,
            rotSteps,
            cwX,
            segMidZ,
            0.14,
            segLen * 0.5,
            ceilY,
            upperWallMinY
          )
        );
        pushStaticBoxCaster(
          interiorCasters,
          cx,
          cz,
          rotSteps,
          cwX,
          upperWallMidY,
          segMidZ,
          0.24,
          upperWallSpanH,
          segLen
        );
      }
      // 3 room-to-room cross-partition walls per side (z = -7.8, 0.0, +7.8, spanning |x| ∈ [7.4, 16.8])
      const midRoomX = side * ((CX_WALL + RX_MAX) * 0.5);
      const halfRoomDepth = (RX_MAX - CX_WALL) * 0.5;
      for (const divZ of [-7.8, 0.0, 7.8]) {
        colliders.push(
          localBoxToWorldAABB(
            cx,
            cz,
            rotSteps,
            midRoomX,
            divZ,
            halfRoomDepth,
            0.14,
            ceilY,
            upperWallMinY
          )
        );
        pushStaticBoxCaster(
          interiorCasters,
          cx,
          cz,
          rotSteps,
          midRoomX,
          upperWallMidY,
          divZ,
          RX_MAX - CX_WALL - 0.16,
          upperWallSpanH,
          0.24
        );
      }
    }

    // Build visual corridor paneling, sconces, open-door guest room walls & luxury suite furnishings per floor!
    for (let k = 0; k < numFloors; k++) {
      const fy = floorYs[k];
      const storyH = k === 0 ? HOTEL_LOBBY_H : HOTEL_FLOOR_H;
      const wallH = storyH - 0.36;
      const wallMidY = fy + wallH * 0.5;

      // Upper floor corridor crimson-gold runners
      if (k > 0) {
        pushBox(carpetBoxes, -6.0, fy + 0.012, 0.0, 1.85, 0.024, 29.6);
        pushBox(carpetBoxes, 6.0, fy + 0.012, 0.0, 1.85, 0.024, 29.6);
        pushBox(carpetBoxes, 0.0, fy + 0.012, 13.6, 8.8, 0.024, 2.2);
        pushBox(carpetBoxes, 0.0, fy + 0.012, -6.3, 8.8, 0.024, 1.9);
      }

      for (const side of [-1, 1] as const) {
        const cwX = side * CX_WALL;
        const faceSign = -side; // points inward toward atrium corridor
        const rotY = side < 0 ? Math.PI / 2 : -Math.PI / 2;

        if (k === 0) {
          // Lobby Level: Grand open colonnade piers separating lobby atrium from West Reception & East Salon!
          for (const pz of [-11.5, -3.9, 3.9, 11.5]) {
            pushBox(marbleBoxes, cwX, fy + storyH * 0.5, pz, 0.56, storyH - 0.1, 0.56);
            pushBox(brassBoxes, cwX, fy + 0.32, pz, 0.64, 0.22, 0.64);
            pushBox(brassBoxes, cwX, fy + storyH - 0.28, pz, 0.64, 0.22, 0.64);
            pushStaticBoxCaster(
              interiorCasters,
              cx,
              cz,
              rotSteps,
              cwX,
              fy + storyH * 0.5,
              pz,
              0.58,
              storyH - 0.1,
              0.58
            );
          }
          // Warm Lobby parlor wainscoting along outer West & East walls (x = ±16.7)
          pushBox(mahoganyBoxes, side * (RX_MAX - 0.08), fy + 0.72, 0, 0.14, 1.44, 30.8);
          pushBox(brassBoxes, side * (RX_MAX - 0.10), fy + 1.46, 0, 0.18, 0.08, 30.8);
          continue;
        }

        // Upper Floors (k = 1 .. numFloors - 1):
        // Corridor wall segments between the 4 open room doorways + transom headers above doorways
        const segs: Array<[number, number]> = [
          [RZ_MIN, ROOM_DOOR_ZS[0] - DOOR_HALF_W],
          [ROOM_DOOR_ZS[0] + DOOR_HALF_W, ROOM_DOOR_ZS[1] - DOOR_HALF_W],
          [ROOM_DOOR_ZS[1] + DOOR_HALF_W, ROOM_DOOR_ZS[2] - DOOR_HALF_W],
          [ROOM_DOOR_ZS[2] + DOOR_HALF_W, ROOM_DOOR_ZS[3] - DOOR_HALF_W],
          [ROOM_DOOR_ZS[3] + DOOR_HALF_W, RZ_MAX],
        ];
        for (const [z0, z1] of segs) {
          const slen = z1 - z0;
          const smz = (z0 + z1) * 0.5;
          pushBox(giltBoxes, cwX, wallMidY, smz, 0.22, wallH, slen);
          pushBox(mahoganyBoxes, cwX + faceSign * 0.12, fy + 0.58, smz, 0.06, 1.16, slen - 0.04);
          pushBox(brassBoxes, cwX + faceSign * 0.14, fy + 1.18, smz, 0.08, 0.06, slen - 0.04);
        }

        // Room divider walls between the 4 guest suites on this side (z = -7.8, 0.0, +7.8)
        const midRoomX = side * ((CX_WALL + RX_MAX) * 0.5);
        const roomDepth = RX_MAX - CX_WALL; // 9.4m
        for (const divZ of [-7.8, 0.0, 7.8]) {
          pushBox(giltBoxes, midRoomX, wallMidY, divZ, roomDepth - 0.18, wallH, 0.22);
        }

        // Populate all 4 actual furnished guest rooms on this side of floor k!
        for (let ri = 0; ri < 4; ri++) {
          const zMinR = ROOM_Z_SPLITS[ri];
          const zMaxR = ROOM_Z_SPLITS[ri + 1];
          const rCz = (zMinR + zMaxR) * 0.5;
          const doorZ = ROOM_DOOR_ZS[ri];

          // Corridor doorway header, brass frame jambs, warm illuminated transom, & sconce
          const headerH = wallH - 2.74;
          if (headerH > 0.15) {
            pushBox(giltBoxes, cwX, fy + 2.74 + headerH * 0.5, doorZ, 0.22, headerH, DOOR_HALF_W * 2);
            pushStaticBoxCaster(
              interiorCasters,
              cx,
              cz,
              rotSteps,
              cwX,
              fy + 2.74 + headerH * 0.5,
              doorZ,
              0.24,
              headerH,
              DOOR_HALF_W * 2
            );
          }
          pushBox(brassBoxes, cwX, fy + 1.38, doorZ - DOOR_HALF_W + 0.06, 0.26, 2.76, 0.10);
          pushBox(brassBoxes, cwX, fy + 1.38, doorZ + DOOR_HALF_W - 0.06, 0.26, 2.76, 0.10);
          pushBox(brassBoxes, cwX, fy + 2.78, doorZ, 0.28, 0.10, DOOR_HALF_W * 2 + 0.06);
          pushBox(litBoxes, cwX + faceSign * 0.13, fy + 3.06, doorZ, 0.04, 0.34, 1.52);

          // Corridor wall sconce beside room doorway
          const scZ = doorZ - 1.55;
          _instDummy.position.set(cwX + faceSign * 0.16, fy + 2.25, scZ);
          _instDummy.rotation.set(0, rotY, 0);
          _instDummy.scale.set(1, 1, 1);
          _instDummy.updateMatrix();
          sconceBrkMats.push(_instDummy.matrix.clone());
          _instDummy.position.set(cwX + faceSign * 0.26, fy + 2.40, scZ);
          _instDummy.rotation.set(Math.PI, rotY, 0);
          _instDummy.scale.set(1, 1, 1);
          _instDummy.updateMatrix();
          sconceShdMats.push(_instDummy.matrix.clone());

          // Mahogany Guest Room Door swung invitingly ajar inward into the room (100% walkable!)
          const ajarAngle = side < 0 ? 1.28 : -1.28; // swings cleanly inward toward partition wall
          const doorW = 1.62;
          const hingeZ = doorZ - DOOR_HALF_W + 0.10;
          const doorCx = cwX + side * (Math.sin(Math.abs(ajarAngle)) * doorW * 0.5 + 0.12);
          const doorCz = hingeZ + Math.cos(ajarAngle) * doorW * 0.5;
          pushBox(mahoganyBoxes, doorCx, fy + 1.34, doorCz, 0.08, 2.66, doorW, side < 0 ? -ajarAngle : ajarAngle);

          // ---- ACTUAL FURNISHED GUEST SUITE INTERIOR (x ∈ [7.6, 16.6], z ∈ [zMinR, zMaxR]) ----
          // Patterned plush bedroom area rug
          pushBox(carpetBoxes, side * 12.1, fy + 0.012, rCz, 6.8, 0.024, 5.4);

          // 1930s Grand Double Bed placed cleanly against the inner Z partition wall (leaves walkway open!)
          const bedSideZ = ri % 2 === 0 ? zMaxR - 1.75 : zMinR + 1.75;
          const bedHeadZ = ri % 2 === 0 ? zMaxR - 0.28 : zMinR + 0.28;
          const bedX = side * 12.6;
          // Mahogany bed frame & tall Art Deco headboard
          pushBox(mahoganyBoxes, bedX, fy + 0.22, bedSideZ, 2.15, 0.36, 2.55);
          pushBox(mahoganyBoxes, bedX, fy + 0.88, bedHeadZ, 2.25, 1.48, 0.16);
          pushBox(brassBoxes, bedX, fy + 1.64, bedHeadZ, 2.28, 0.06, 0.18);
          // Crisp ivory mattress & crimson-gold Art Deco throw blanket
          pushBox(linenBoxes, bedX, fy + 0.52, bedSideZ, 2.02, 0.26, 2.42);
          pushBox(
            carpetBoxes,
            bedX,
            fy + 0.66,
            bedSideZ + (ri % 2 === 0 ? -0.45 : 0.45),
            2.06,
            0.05,
            1.42
          );
          // Twin ivory pillows
          const pilZ = bedHeadZ + (ri % 2 === 0 ? -0.42 : 0.42);
          pushBox(linenBoxes, bedX - 0.50, fy + 0.72, pilZ, 0.76, 0.14, 0.48);
          pushBox(linenBoxes, bedX + 0.50, fy + 0.72, pilZ, 0.76, 0.14, 0.48);
          pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, bedX, fy + 0.36, bedSideZ, 2.12, 0.64, 2.50);
          pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, bedX, fy + 0.88, bedHeadZ, 2.24, 1.48, 0.16);

          // Nightstand + glowing Art Deco brass table lamp flanking the bed
          const nsX = bedX - side * 1.52;
          const nsZ = bedHeadZ + (ri % 2 === 0 ? -0.42 : 0.42);
          pushBox(mahoganyBoxes, nsX, fy + 0.34, nsZ, 0.58, 0.66, 0.54);
          pushBox(brassBoxes, nsX, fy + 0.84, nsZ, 0.08, 0.32, 0.08);
          pushBox(litBoxes, nsX, fy + 1.06, nsZ, 0.30, 0.24, 0.30);

          // Mahogany Writing Desk & Chair beside the tall sunlit exterior hotel window (x = ±15.9)
          const deskX = side * 15.8;
          const deskZ = ri % 2 === 0 ? zMinR + 2.2 : zMaxR - 2.2;
          pushBox(mahoganyBoxes, deskX, fy + 0.74, deskZ, 0.84, 0.08, 1.95);
          pushBox(mahoganyBoxes, deskX, fy + 0.36, deskZ - 0.78, 0.76, 0.70, 0.26);
          pushBox(mahoganyBoxes, deskX, fy + 0.36, deskZ + 0.78, 0.76, 0.70, 0.26);
          pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, deskX, fy + 0.39, deskZ, 0.84, 0.78, 1.95);
          // Writing chair tucked in front of desk
          pushBox(mahoganyBoxes, deskX - side * 0.72, fy + 0.44, deskZ, 0.52, 0.08, 0.52);
          pushBox(mahoganyBoxes, deskX - side * 0.94, fy + 0.72, deskZ, 0.08, 0.62, 0.52);
          pushBox(carpetBoxes, deskX - side * 0.72, fy + 0.50, deskZ, 0.46, 0.06, 0.46);

          // Tall luminous interior window panel on outer wall (x = ±16.66) + brass sill
          pushBox(litBoxes, side * (RX_MAX - 0.10), fy + 2.02, rCz, 0.06, 2.25, 2.45);
          pushBox(brassBoxes, side * (RX_MAX - 0.16), fy + 0.86, rCz, 0.22, 0.08, 2.65);

          // Warm glowing ceiling pendant globe in center of room
          pushBox(brassBoxes, side * 12.1, fy + wallH - 0.22, rCz, 0.06, 0.38, 0.06);
          pushBox(litBoxes, side * 12.1, fy + wallH - 0.48, rCz, 0.38, 0.26, 0.38);
        }
      }

      // Rear Wall Pilasters & Sconces behind stair landings (z = -15.5)
      for (const rx of [-6.0, -1.8, 1.8, 6.0]) {
        pushBox(giltBoxes, rx, wallMidY, RZ_MIN + 0.08, 0.38, wallH, 0.16);
        _instDummy.position.set(rx, fy + 2.25, RZ_MIN + 0.18);
        _instDummy.rotation.set(0, 0, 0);
        _instDummy.scale.set(1, 1, 1);
        _instDummy.updateMatrix();
        sconceBrkMats.push(_instDummy.matrix.clone());
        _instDummy.position.set(rx, fy + 2.40, RZ_MIN + 0.28);
        _instDummy.rotation.set(Math.PI, 0, 0);
        _instDummy.scale.set(1, 1, 1);
        _instDummy.updateMatrix();
        sconceShdMats.push(_instDummy.matrix.clone());
      }
    }

    // =========================================================================
    // 6. MULTI-TIER ATRIUM CHANDELIERS & STAINED-GLASS SKYLIGHT AT y = ceilY
    // =========================================================================
    // Suspend a grand chandelier every 3 floors (12.3m) down the open atrium lightwell (x = 0, z = 3.4),
    // with the topmost chandelier hanging at ceilY - 0.9 (= FTop + 3.9m) so its light illuminates the top floor & top elevator door!
    const chandSpacing = 12.3;
    const chandTopY = ceilY - 0.9;
    const chandYs: number[] = [];
    for (let cy = chandTopY; cy >= F0 + 6.8; cy -= chandSpacing) {
      chandYs.push(cy);
    }
    const lowestRingY = chandYs.length > 0 ? chandYs[chandYs.length - 1] - 3.5 : ceilY - 4.4;
    const chandStemLen = Math.max(4.4, ceilY - lowestRingY);
    const mainStem = new THREE.Mesh(
      new THREE.CylinderGeometry(0.055, 0.07, chandStemLen, 8),
      mats.agedBrass
    );
    mainStem.position.set(0, ceilY - chandStemLen * 0.5, 3.4);
    localInteriorGroup.add(mainStem);

    for (let ci = 0; ci < chandYs.length; ci++) {
      const cy = chandYs[ci];
      const tiers: Array<{ y: number; r: number; geo: THREE.TorusGeometry; bulbs: number }> = [
        { y: cy, r: 2.5, geo: hotelChandRingLargeGeo, bulbs: 12 },
        { y: cy - 1.9, r: 1.65, geo: hotelChandRingMidGeo, bulbs: 8 },
        { y: cy - 3.5, r: 0.95, geo: hotelChandRingSmallGeo, bulbs: 6 },
      ];
      for (const tier of tiers) {
        const rMesh = new THREE.Mesh(tier.geo, mats.agedBrass);
        rMesh.rotation.x = Math.PI / 2;
        rMesh.position.set(0, tier.y, 3.4);
        localInteriorGroup.add(rMesh);
        for (let b = 0; b < tier.bulbs; b++) {
          const ang = (b / tier.bulbs) * Math.PI * 2;
          _instDummy.position.set(
            Math.cos(ang) * tier.r,
            tier.y - 0.14,
            3.4 + Math.sin(ang) * tier.r
          );
          _instDummy.rotation.set(0, 0, 0);
          _instDummy.scale.set(1, 1, 1);
          _instDummy.updateMatrix();
          bulbMats.push(_instDummy.matrix.clone());
        }
      }
      // Chandelier lower brass ring perimeter shadow casters (3.15m below light origin y = cy - 0.35)
      const lowRingY = cy - 3.5;
      const lowR = 0.95;
      const barLen = lowR * 1.72;
      pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, 0, lowRingY, 3.4 - lowR, barLen, 0.14, 0.14);
      pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, 0, lowRingY, 3.4 + lowR, barLen, 0.14, 0.14);
      pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, -lowR, lowRingY, 3.4, 0.14, 0.14, barLen);
      pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, lowR, lowRingY, 3.4, 0.14, 0.14, barLen);
    }

    // Coffered Atrium Ceiling & Illuminated Stained-Glass Skylight at y = ceilY
    pushBox(giltBoxes, -(AX + RX_MAX) * 0.5, ceilY + 0.15, 0, RX_MAX - AX, 0.34, 31.6);
    pushBox(giltBoxes, (AX + RX_MAX) * 0.5, ceilY + 0.15, 0, RX_MAX - AX, 0.34, 31.6);
    pushBox(giltBoxes, 0, ceilY + 0.15, (RZ_MIN + ATR_MIN_Z) * 0.5, AX * 2, 0.34, ATR_MIN_Z - RZ_MIN);
    pushBox(giltBoxes, 0, ceilY + 0.15, (ATR_MAX_Z + RZ_MAX) * 0.5, AX * 2, 0.34, RZ_MAX - ATR_MAX_Z);

    const skyW = AX * 2 - 0.2;
    const skyD = ATR_MAX_Z - ATR_MIN_Z - 0.2;
    const skyCz = (ATR_MIN_Z + ATR_MAX_Z) * 0.5;
    const skylight = new THREE.Mesh(new THREE.PlaneGeometry(skyW, skyD), mats.windowWarmLit);
    skylight.rotation.x = Math.PI / 2;
    skylight.position.set(0, ceilY + 0.24, skyCz);
    localInteriorGroup.add(skylight);

    for (let mx = -2.2; mx <= 2.2; mx += 2.2) {
      pushBox(brassBoxes, mx, ceilY + 0.18, skyCz, 0.20, 0.18, skyD);
    }
    for (let mz = ATR_MIN_Z + 3.2; mz <= ATR_MAX_Z - 2.0; mz += 3.2) {
      pushBox(brassBoxes, 0, ceilY + 0.18, mz, skyW, 0.18, 0.20);
    }

    // Flush all batched interior InstancedMeshes!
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
    if (linenBoxes.length > 0)
      localInteriorGroup.add(buildInstancedMeshFromMatrices(hotelUnitBoxGeo, linenMat, linenBoxes));
    if (darkIronBoxes.length > 0)
      localInteriorGroup.add(buildInstancedMeshFromMatrices(hotelUnitBoxGeo, darkIronMat, darkIronBoxes));
    if (litBoxes.length > 0)
      localInteriorGroup.add(buildInstancedMeshFromMatrices(hotelUnitBoxGeo, mats.windowWarmLit, litBoxes));
    if (balusterMats.length > 0)
      localInteriorGroup.add(buildInstancedMeshFromMatrices(hotelBalusterGeo, mats.agedBrass, balusterMats));
    if (sconceBrkMats.length > 0)
      localInteriorGroup.add(buildInstancedMeshFromMatrices(hotelSconceBracketGeo, mats.agedBrass, sconceBrkMats));
    if (sconceShdMats.length > 0)
      localInteriorGroup.add(buildInstancedMeshFromMatrices(hotelSconceShadeGeo, mats.chandelierCrystal, sconceShdMats));
    if (elevDialMats.length > 0)
      localInteriorGroup.add(buildInstancedMeshFromMatrices(hotelElevDialGeo, mats.relicGlow, elevDialMats));
    if (bulbMats.length > 0)
      localInteriorGroup.add(buildInstancedMeshFromMatrices(hotelChandBulbGeo, mats.chandelierCrystal, bulbMats));

    // =========================================================================
    // 7. LOBBY PARLOR SEATING & TOP-FLOOR PENTHOUSE ARTIFACT / LETTER
    // =========================================================================
    const lobbyChairL = buildArmchair(mats);
    lobbyChairL.position.set(-11.8, F0, -4.5);
    lobbyChairL.rotation.y = 0.75;
    const lobbyChairR = buildArmchair(mats);
    lobbyChairR.position.set(11.6, F0, 3.2);
    lobbyChairR.rotation.y = -2.25;
    const topLuggage = buildLuggageStack(mats);
    topLuggage.position.set(-5.8, FTop, 13.4);
    topLuggage.rotation.y = 0.4;
    localInteriorGroup.add(lobbyChairL, lobbyChairR, topLuggage);
    pushArmchairCasters(interiorCasters, cx, cz, rotSteps, -11.8, F0, -4.5, 0.75);
    pushArmchairCasters(interiorCasters, cx, cz, rotSteps, 11.6, F0, 3.2, -2.25);
    pushLuggageCasters(interiorCasters, cx, cz, rotSteps, -5.8, FTop, 13.4, 0.4);

    // Top-Floor Penthouse Exclusive Discovery (at Floor numFloors!)
    const upperArtPool = (bx + bz) % 2 === 0 ? HISTORICAL_ARTIFACTS : STREET_LETTERS;
    const upperTpl = upperArtPool[hashCoords(seed, bx, bz, 505) % upperArtPool.length];
    const [uwax, uwaz] = localToWorldXZ(0, 13.6, cx, cz, rotSteps);
    const upperBuilt = buildArtifactProp(
      upperTpl,
      `${key}_penthouse`,
      key,
      `${hotelName} · Floor ${numFloors} Penthouse`,
      new THREE.Vector3(uwax, FTop, uwaz),
      upperTpl.propType !== 'letter',
      false,
      lightAnchors,
      key
    );
    upperBuilt.group.position.set(0, FTop, 13.6);
    localInteriorGroup.add(upperBuilt.group);
    artifacts.push(upperBuilt.artifact);
    if (upperTpl.propType !== 'letter') {
      pushStaticPrismCaster(interiorCasters, pedestalOccluder, cx, cz, rotSteps, 0, FTop + 0.43, 13.6);
    }

    // One dim warm light anchor per chandelier (subtle unshadowed fill aligned with chandelier cone origin)
    for (let i = 0; i < chandYs.length; i++) {
      pushLightAnchor(
        lightAnchors,
        cx,
        cz,
        rotSteps,
        0,
        chandYs[i] - 0.45,
        3.4,
        0xffc87a,
        2.2,
        28,
        1.4,
        i * 0.7,
        false,
        key,
        true
      );
    }

    const phaseOffset = (hashCoords(seed, bx, bz, 919) % 1000) * 0.045;
    const elevator: HotelElevatorZone = {
      minX: HOTEL_ELEV_MIN_X,
      maxX: HOTEL_ELEV_MAX_X,
      minZ: ELEV_BACK_Z,
      maxZ: ELEV_FRONT_Z,
      floorYs,
      phaseOffset,
      currentY: F0,
      doorOpen: 1,
      stoppedFloor: 0,
      cabGroup,
      cabDoorGroup,
      floorDoorGroups,
      floorGateColliders,
      cabFrontCollider,
      cableMesh,
      counterweightMesh,
      ceilY,
    };

    return {
      worldX: cx,
      worldZ: cz,
      rotSteps,
      hotelName,
      numFloors,
      floorYs,
      ceilY,
      minX: -RX_MAX,
      maxX: RX_MAX,
      minZ: RZ_MIN,
      maxZ: RZ_MAX + 1.8,
      floors,
      stairs,
      elevator,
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

    const hotelShellGroup = new THREE.Group();
    blockGroup.add(hotelShellGroup);

    const hotelInteriorGroup = new THREE.Group();
    hotelInteriorGroup.visible = false;
    blockGroup.add(hotelInteriorGroup);

    // Keep generateHotelName + rolledRotSteps RNG order identical to shared.ts:getHotelRotSteps!
    const hotelName = generateHotelName(rng);
    const colliders: CollisionBox[] = [];
    const artifacts: WorldArtifact[] = [];
    const lightAnchors: LightAnchor[] = [];
    const rainSpouts: RainSpoutPoint[] = [];
    const windowBatch: WindowBatch = { dark: [], lit: [], boarded: [] };

    const rolledRotSteps = bx === 0 && bz === -1 ? 0 : Math.floor(rng() * 4);
    const rotSteps = rolledRotSteps;
    const localRotGroup = new THREE.Group();
    localRotGroup.rotation.y = rotSteps * (Math.PI / 2);
    surfaceGroup.add(localRotGroup);

    const localShellRotGroup = new THREE.Group();
    localShellRotGroup.rotation.y = rotSteps * (Math.PI / 2);
    hotelShellGroup.add(localShellRotGroup);

    const localInteriorRotGroup = new THREE.Group();
    localInteriorRotGroup.rotation.y = rotSteps * (Math.PI / 2);
    hotelInteriorGroup.add(localInteriorRotGroup);

    // Deterministic variable hotel height: 4 up to 16 floors (hero hotel across from Union Station = 10 floors!)
    const numFloors =
      bx === 0 && bz === -1 ? 10 : 4 + (hashCoords(seed, bx, bz, 409) % 13);
    const floorYs: number[] = [];
    for (let k = 0; k < numFloors; k++) {
      floorYs.push(
        k === 0 ? HOTEL_LOBBY_Y : HOTEL_LOBBY_Y + HOTEL_LOBBY_H + (k - 1) * HOTEL_FLOOR_H
      );
    }
    const ceilY = floorYs[numFloors - 1] + 4.8;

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

    const groundH = 6.2;

    // Full-width ground lobby floor covering both the shrunken atrium AND the wide side parlors (33.6m × 32.8m)
    const lobbyFloor = new THREE.Mesh(
      applyBoxWorldUVs(new THREE.BoxGeometry(33.8, 0.06, 33.4), 33.8, 0.06, 33.4, 24),
      mats.lobbyMarble
    );
    lobbyFloor.position.set(0, 0.18, 0.9);
    lobbyFloor.receiveShadow = true;
    localInteriorRotGroup.add(lobbyFloor);

    const hotelShellTempGroup = new THREE.Group();
    const hotelShellTmpGeos: THREE.BufferGeometry[] = [];
    const addShellBox = (
      bw: number,
      bh: number,
      bd: number,
      px: number,
      py: number,
      pz: number,
      mat: THREE.Material
    ) => {
      const geo = applyBoxWorldUVs(new THREE.BoxGeometry(bw, bh, bd), bw, bh, bd, 20);
      hotelShellTmpGeos.push(geo);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(px, py, pz);
      hotelShellTempGroup.add(mesh);
    };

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
      maxY = ceilY + 2.0,
      minY = -1
    ) => {
      colliders.push(localBoxToWorldAABB(cx, cz, rotSteps, px, pz, hx, hz, maxY, minY));
    };

    // Ground floor hollow outer perimeter walls (inner cavity: x ∈ [-16.8, +16.8], z ∈ [-15.8, +16.6]!)
    addShellBox(2.2, groundH, 36, -17.9, groundH / 2, 0, facadeMat);
    pushWallCollider(-17.9, 0, 1.1, 18, ceilY + 2);

    addShellBox(2.2, groundH, 36, 17.9, groundH / 2, 0, facadeMat);
    pushWallCollider(17.9, 0, 1.1, 18, ceilY + 2);

    addShellBox(33.6, groundH, 2.2, 0, groundH / 2, -16.9, facadeMat);
    pushWallCollider(0, -16.9, 16.8, 1.1, ceilY + 2);

    // Front ground facade flanking the 6.0m brass entrance doors
    addShellBox(13.8, groundH, 1.4, -10.0, groundH / 2, 17.3, facadeMat);
    pushWallCollider(-10.0, 17.3, 6.9, 0.75, ceilY + 2);

    addShellBox(13.8, groundH, 1.4, 10.0, groundH / 2, 17.3, facadeMat);
    pushWallCollider(10.0, 17.3, 6.9, 0.75, ceilY + 2);

    // Upper facade seal across front wall above ground entrance lintel (Floors 2 .. numFloors)
    pushWallCollider(0, 16.4, 16.8, 0.75, ceilY + 2, 5.2);

    addShellBox(6.6, 1.2, 1.5, 0, 5.8, 17.3, facadeMat);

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
    localShellRotGroup.add(jambL, jambR);

    const canopy = new THREE.Mesh(
      new THREE.BoxGeometry(11.6, 0.55, 4.8),
      mats.verdigrisCopper
    );
    canopy.position.set(0, 5.25, 20.1);
    canopy.rotation.x = 0.04;
    canopy.castShadow = !isSoftwareGl;
    localRotGroup.add(canopy);
    for (const side of [-1, 1] as const) {
      pushRainSpout(
        rainSpouts,
        cx,
        cz,
        rotSteps,
        side * 5.76,
        5.04,
        22.46,
        0.14,
        side * 0.55,
        1,
        'overhang'
      );
    }
    pushRectCornerSpouts(
      rainSpouts,
      cx,
      cz,
      rotSteps,
      0,
      0.9,
      17.15,
      16.95,
      ceilY + 0.4,
      0.14,
      'building'
    );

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

    // Consume RNG draw previously used for foyer interior light phase to preserve deterministic placement
    rng();

    // Concierge desk nestled cleanly inside the West Lobby Reception Parlor (x = -11.2, clear of corridor!)
    const deskBase = new THREE.Mesh(new THREE.BoxGeometry(1.3, 1.15, 6.6), mats.mahoganyWood);
    deskBase.position.set(-11.2, 0.72, 5.2);
    const deskTop = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.14, 6.9), mats.agedBrass);
    deskTop.position.set(-11.2, 1.34, 5.2);
    localInteriorRotGroup.add(deskBase, deskTop);
    colliders.push(localBoxToWorldAABB(cx, cz, rotSteps, -11.2, 5.2, 0.8, 3.45, 1.5));

    const lobbyLuggage = buildLuggageStack(mats);
    lobbyLuggage.position.set(5.4, 0.21, 13.8);
    lobbyLuggage.rotation.y = -0.45;
    localInteriorRotGroup.add(lobbyLuggage);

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
      const rx = 10.2 + rng() * 2.4;
      const rz = 10.6 + rng() * 2.5;
      const rotX = rng();
      const ry = rng();
      const rotZ = rng();
      const rub = new THREE.Mesh(rubbleBlockGeo, mats.rubbleStone);
      rub.scale.set(sx, sy, sz);
      rub.position.set(rx, 0.3, rz);
      rub.rotation.set(rotX, ry, rotZ);
      localInteriorRotGroup.add(rub);
      lobbyRubbleInfos.push({ x: rx, z: rz, sx, sy, sz, ry });
    }

    // Hollow main hotel tower matching the EXACT height of ALL numFloors (4..16 stories)!
    const towerH = Math.max(12.2, ceilY + 0.6 - groundH);
    const addTowerWall = (
      bw: number,
      bh: number,
      bd: number,
      px: number,
      py: number,
      pz: number
    ) => {
      addShellBox(bw, bh, bd, px, py, pz, facadeMat);
    };
    // 1.2m-thick hollow perimeter shell enclosing interior cavity x ∈ [-16.8,+16.8], z ∈ [-15.8,+15.8]
    addTowerWall(1.2, towerH + 0.6, 34, -17.4, groundH + towerH / 2, 0);
    addTowerWall(1.2, towerH + 0.6, 34, 17.4, groundH + towerH / 2, 0);
    addTowerWall(33.6, towerH + 0.6, 1.2, 0, groundH + towerH / 2, -16.4);
    addTowerWall(33.6, towerH + 0.6, 1.2, 0, groundH + towerH / 2, 16.4);
    // Solid roof slab strictly ABOVE ceilY (y = ceilY + 0.7)
    addShellBox(36, 1.0, 34, 0, groundH + towerH + 0.3, 0, facadeMat);

    appendBuildingExteriorDetails(hotelExtGroup, hotelExtTmpGeos, {
      x: 0,
      z: 0,
      yBase: groundH + 0.12,
      h: towerH + 0.2,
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
    });
    addWindowsGrid(
      windowBatch,
      36,
      towerH,
      34,
      groundH + 0.2,
      rng,
      false,
      0,
      0
    );

    // Sculpted Art Deco Rooftop Crown & Spire sitting ABOVE the usable top-floor ceiling!
    const towerTopY = groundH + towerH + 0.8;
    const crownH = numFloors >= 10 ? 7.5 + Math.floor(rng() * 4) : 4.5 + Math.floor(rng() * 3);
    const crownW = numFloors >= 10 ? 18 : 14;
    const crownX = rng() > 0.5 ? -1.0 : 1.0;
    addExtBox(crownW, crownH, crownW, crownX, towerTopY + crownH / 2, -2, facadeMat);
    appendBuildingExteriorDetails(hotelExtGroup, hotelExtTmpGeos, {
      x: crownX,
      z: -2,
      yBase: towerTopY,
      h: crownH,
      w: crownW,
      d: crownW,
      wallMat: facadeMat,
      mats,
      includeCorners: true,
      includeBasePlinth: false,
      includeQuoins: true,
      includeCornice: true,
      solidCornice: true,
      includeRoof: true,
    });

    const hotelShellParts = bakeGroupToParts(hotelShellTempGroup, (g) => g);
    for (let i = 0; i < hotelShellTmpGeos.length; i++) {
      hotelShellTmpGeos[i].dispose();
    }
    for (let i = 0; i < hotelShellParts.length; i++) {
      const part = hotelShellParts[i];
      const shellMesh = new THREE.Mesh(part.geo, part.mat);
      shellMesh.castShadow = !isSoftwareGl;
      shellMesh.receiveShadow = true;
      localShellRotGroup.add(shellMesh);
    }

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
    spireBase.position.set(crownX, towerTopY + crownH + 2.4, -2);
    const mastPole = new THREE.Mesh(
      new THREE.CylinderGeometry(0.16, 0.44, 7.5, 8),
      mats.agedBrass
    );
    mastPole.position.set(crownX, towerTopY + crownH + 7.8, -2);
    localRotGroup.add(spireBase, mastPole);

    const totalSpireTopY = towerTopY + crownH + 12.2;
    const skyObstacles: CollisionBox[] = [
      localBoxToWorldAABB(cx, cz, rotSteps, 0, 0, 19.2, 18.2, towerTopY + 0.6),
      localBoxToWorldAABB(
        cx,
        cz,
        rotSteps,
        crownX,
        -2,
        crownW * 0.5 + 0.6,
        crownW * 0.5 + 0.6,
        totalSpireTopY
      ),
    ];

    addWindowsGrid(windowBatch, 38, groundH, 36, 0, rng, true);
    flushWindowBatch(localRotGroup, windowBatch);

    const pickHotelLampPos = (lx: number, lz: number): [number, number] | null => {
      const [wx0, wz0] = localToWorldXZ(lx, lz, cx, cz, rotSteps);
      if (
        !isPointInStreetcarClearance(wx0, wz0, 0.65) &&
        !isPointInWestRailClearance(wx0, wz0, 0.85) &&
        !isInsideOppositeUnionPlatform(wx0, wz0, 0.35)
      ) {
        return [lx, lz];
      }
      const [wx1, wz1] = localToWorldXZ(lx, 25.0, cx, cz, rotSteps);
      if (
        !isPointInStreetcarClearance(wx1, wz1, 0.65) &&
        !isPointInWestRailClearance(wx1, wz1, 0.85) &&
        !isInsideOppositeUnionPlatform(wx1, wz1, 0.35)
      ) {
        return [lx, 25.0];
      }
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
        return (
          !isPointInStreetcarClearance(wx, wz, 0.75) &&
          !isPointInWestRailClearance(wx, wz, 0.85) &&
          !isInsideOppositeUnionPlatform(wx, wz, 0.45)
        );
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
      ? new THREE.Vector3(-11.2, 1.41, 5.2)
      : new THREE.Vector3(2.8, 0.18, 10.6);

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
      lightAnchors,
      key
    );
    builtArt.group.position.copy(localArtPos);
    localInteriorRotGroup.add(builtArt.group);
    artifacts.push(builtArt.artifact);

    const doors = buildHotelEntranceDoors(localShellRotGroup);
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
      numFloors,
      floorYs,
      ceilY,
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

    // Lobby interior furniture, desk, luggage, rubble, entrance jamb & outer shell wall shadow casters
    pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, -11.2, 0.72, 5.2, 1.3, 1.15, 6.6);
    pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, -11.2, 1.34, 5.2, 1.55, 0.14, 6.9);
    pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, -10.0, groundH / 2, 17.3, 13.8, groundH, 1.4);
    pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, 10.0, groundH / 2, 17.3, 13.8, groundH, 1.4);
    pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, -3.1, 2.7, 17.3, 0.45, 5.4, 1.7);
    pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, 3.1, 2.7, 17.3, 0.45, 5.4, 1.7);
    pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, 0, 4.44, 17.3, 6.05, 1.88, 0.34);
    pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, 0, 5.8, 17.3, 6.6, 1.2, 1.5);
    pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, 0, 0.19, 17.3, 6.1, 0.1, 1.55);
    pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, -17.4, ceilY * 0.5, 0, 1.2, ceilY, 34);
    pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, 17.4, ceilY * 0.5, 0, 1.2, ceilY, 34);
    pushStaticBoxCaster(interiorCasters, cx, cz, rotSteps, 0, ceilY * 0.5, -16.4, 34.4, ceilY, 1.2);
    pushLuggageCasters(interiorCasters, cx, cz, rotSteps, 5.4, 0.21, 13.8, -0.45);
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
      pushStaticPrismCaster(interiorCasters, pedestalOccluder, cx, cz, rotSteps, 2.8, 0.18 + 0.43, 10.6);
    }
    const interiorOccs = interiorCasters.map(buildStaticOccluderRecord);
    hotelInterior.interiorOccluders = interiorOccs;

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

    const blockChandSpacing = 12.3;
    const blockChandYs: number[] = [];
    for (let cy = ceilY - 0.9; cy >= floorYs[0] + 6.8; cy -= blockChandSpacing) {
      blockChandYs.push(cy);
    }
    const hotelLights: ConeLightData[] = [];
    hotelInterior.interiorLights = hotelLights;

    // Dim warm moving light inside the open birdcage elevator cab casting cage-bar & lattice-door shadows around it
    if (hotelInterior.elevator) {
      const elevCenterZ = (HOTEL_ELEV_MIN_Z + HOTEL_ELEV_MAX_Z) * 0.5;
      const [elevWx, elevWz] = localToWorldXZ(0, elevCenterZ + 0.10, cx, cz, rotSteps);
      const cabInnerAng = 0.65;
      const cabOuterAng = 2.20;
      const cabLight: ConeLightData = {
        id: `${key}_elev_cab`,
        origin: new THREE.Vector3(elevWx, floorYs[0] + 2.46, elevWz),
        direction: localDirToWorld(0, -0.76, 0.65, rotSteps),
        cosInner: Math.cos(cabInnerAng),
        cosOuter: Math.cos(cabOuterAng),
        sinOuter: Math.sin(cabOuterAng),
        range: 15.0,
        color: 0xffca78,
        intensity: 0.11,
        isUnderground: false,
        includeDynamicDoors: true,
      };
      hotelInterior.elevator.cabLight = cabLight;
      hotelLights.push(cabLight);
    }

    const deferredInteriorSteps: Array<() => void> = [];
    for (let ci = 0; ci < blockChandYs.length; ci += 2) {
      const endCi = Math.min(blockChandYs.length, ci + 2);
      deferredInteriorSteps.push(() => {
        for (let idx = ci; idx < endCi; idx++) {
          const cy = blockChandYs[idx];
          hotelLights.push(
            bakeInteriorLight(
              `int_chand_${idx}`,
              0,
              cy - 0.35,
              3.4,
              0,
              -0.985,
              -0.174,
              0.62,
              1.48,
              Math.max(28, blockChandSpacing + 16),
              0xffcf88,
              0.68,
              true
            )
          );
        }
      });
    }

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

    // Ground-floor hollow perimeter shadow casters
    pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, -17.9, groundH / 2, 0, 2.2, groundH, 36);
    pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, 17.9, groundH / 2, 0, 2.2, groundH, 36);
    pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, 0, groundH / 2, -16.9, 33.6, groundH, 2.2);
    pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, -10.0, groundH / 2, 17.3, 13.8, groundH, 1.4);
    pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, 10.0, groundH / 2, 17.3, 13.8, groundH, 1.4);
    pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, -3.1, 2.7, 17.3, 0.45, 5.4, 1.7);
    pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, 3.1, 2.7, 17.3, 0.45, 5.4, 1.7);
    pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, 0, 4.44, 17.3, 6.05, 1.88, 0.34);
    pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, 0, 0.19, 17.3, 6.1, 0.1, 1.55);
    pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, 0, 5.8, 17.3, 6.6, 1.2, 1.5);
    pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, 0, 5.25, 20.1, 11.6, 0.55, 4.8, 0.04);
    pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, 0, 6.1, 22.3, 9.6, 1.55, 0.4);
    // Hollow tower shell & roof casters
    pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, -17.4, groundH + towerH / 2, 0, 1.2, towerH + 0.6, 34);
    pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, 17.4, groundH + towerH / 2, 0, 1.2, towerH + 0.6, 34);
    pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, 0, groundH + towerH / 2, -16.4, 33.6, towerH + 0.6, 1.2);
    pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, 0, groundH + towerH / 2, 16.4, 33.6, towerH + 0.6, 1.2);
    pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, 0, groundH + towerH + 0.3, 0, 36, 1.0, 34);
    // Rooftop Crown & Spire
    pushStaticBoxCaster(staticCasters, cx, cz, rotSteps, crownX, towerTopY + crownH / 2, -2, crownW, crownH, crownW);
    pushStaticPrismCaster(staticCasters, hotelSpireOccluder, cx, cz, rotSteps, crownX, towerTopY + crownH + 2.4, -2);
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
      new THREE.Vector3(cx + 38, Math.max(78, totalSpireTopY + 4), cz + 38)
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

    const rainShelters: RainShelterBox[] = [];
    // Hotel interior shell (all floors up to roof ceiling)
    pushRainShelterBox(rainShelters, cx, cz, rotSteps, 0, 0.85, 17.0, 16.65, -1.5, ceilY + 1.2);
    // Front entrance marquee portico canopy
    pushRainShelterBox(rainShelters, cx, cz, rotSteps, 0, 20.0, 5.85, 2.55, -0.5, 5.7);

    const record: CityBlockRecord = {
      key,
      bx,
      bz,
      kind: 'hotel',
      name: hotelName,
      group: blockGroup,
      surfaceGroup,
      hotelShellGroup,
      hotelInteriorGroup,
      boundingBox,
      colliders,
      skyObstacles,
      artifacts,
      hotelInterior,
      shadowVolumeMesh: staticShadow.mesh,
      shadowVolumeBounds: staticShadow.bounds,
      surfaceOccluders,
      carHeadlights,
      parkedCar,
      rainSpouts,
      rainShelters,
      lightAnchors,
      deferredInteriorSteps,
    };

    deferredInteriorSteps.push(() => {
      const interiorShadow = finalizeBlockShadowMesh(interiorCasters, Math.max(44, ceilY + 12));
      interiorShadow.mesh.visible = hotelInterior.isVisible;
      record.hotelInteriorShadowMesh = interiorShadow.mesh;
    });

    return record;
  }

  return {
    buildHotelBlock,
  };
}
