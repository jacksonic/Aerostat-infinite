import {
  GRID_STEP,
  WATERFRONT_BZ,
  classifyBlockKind,
  getCityZone,
  getHotelRotSteps,
  getLowriseRotSteps,
  isBotanicalBlock,
  isInsideOppositeUnionPlatform,
  isYellowMonorailNorthLoop,
  localDirToWorld,
  localRotatedToWorldXZ,
  localToWorldXZ,
} from './shared';
import { isGreenYardBlock } from './greenYardPath';
import { getStraightMonorailBentUs, isNearMonorailColumnFoot } from './monorailPath';
import { evalRiverBridgeDeckAt, evalRiverFieldAt, isRiverBlock } from './riverNetwork';
import { isEWStreetOpen, isNSStreetOpen } from './streetcarNetwork';
import { isPointInWestRailClearance } from './westRailNetwork';
import { formatStreetAddress, generateHotelName, hashCoords, mulberry32 } from '../../utils/prng';

export type TruckYardKind = 'store_yard' | 'dock_yard' | 'farm_yard';
export type HarborBackYardKind = 'shabby_fence' | 'truck' | 'crates' | 'empty_dirt';

/** Right-hand driving lane center offset from street centerline (meters). */
export const TRUCK_LANE_OFFSET = 1.55;
export const STORE_YARD_TOP_Y = 0.166;
export const DOCK_YARD_TOP_Y = 0.168;
export const FARM_YARD_TOP_Y = 0.072;

export interface TruckYardBay {
  id: string;
  kind: TruckYardKind;
  bx: number;
  bz: number;
  rotSteps: number;
  yardSlotIdx: number;
  mouthSign: -1 | 1;
  parkX: number;
  parkY: number;
  parkZ: number;
  parkFwdX: number;
  parkFwdZ: number;
  mouthX: number;
  mouthZ: number;
  streetAxis: 'NS' | 'EW';
  streetIndex: number;
  entrySide: -1 | 1;
  localClearMinX: number;
  localClearMaxX: number;
  localClearMinZ: number;
  localClearMaxZ: number;
  localApronX: number;
  localApronZ: number;
  localApronW: number;
  localApronD: number;
}

const ALL_YARD_KINDS: readonly HarborBackYardKind[] = [
  'shabby_fence',
  'truck',
  'crates',
  'empty_dirt',
];

export function pickHarborBackYardKind(
  seed: number,
  bx: number,
  bz: number,
  buildingIdx: number
): HarborBackYardKind {
  if (bx === 0) return 'truck';
  if (bx === 1) return buildingIdx === 0 ? 'crates' : 'shabby_fence';
  if (bx === -1) return buildingIdx === 0 ? 'shabby_fence' : 'empty_dirt';
  if (bx === 2) return buildingIdx === 0 ? 'empty_dirt' : 'truck';
  if (bx === -2) return buildingIdx === 0 ? 'truck' : 'crates';

  const h = hashCoords(seed, bx, bz, 709);
  const first = h % ALL_YARD_KINDS.length;
  if (buildingIdx === 0) return ALL_YARD_KINDS[first];
  const step = 1 + ((h >>> 2) % (ALL_YARD_KINDS.length - 1));
  return ALL_YARD_KINDS[(first + step) % ALL_YARD_KINDS.length];
}

/**
 * Trucks drive on paved city streets up to waterfront avenue (sz = WATERFRONT_BZ = 1)
 * and never enter the pedestrian waterfront quay or ocean blocks.
 */
export function isTruckNSRoadOpen(seed: number, sx: number, bz: number): boolean {
  if (bz > 0) return false;
  if (isBotanicalBlock(sx - 1, bz) && isBotanicalBlock(sx, bz)) return false;
  return isNSStreetOpen(seed, sx, bz);
}

export function isTruckEWRoadOpen(seed: number, bx: number, sz: number): boolean {
  if (sz > WATERFRONT_BZ) return false;
  return isEWStreetOpen(seed, bx, sz);
}

const ZERO_BRIDGE_BASE_Y = () => 0;

function isPointInRiverOrBridge(wx: number, wz: number): boolean {
  const rf = evalRiverFieldAt(wx, wz);
  if (rf.inInfluence && rf.distFromCenter <= rf.halfWidth + rf.bankWidth) {
    return true;
  }
  return evalRiverBridgeDeckAt(wx, wz, ZERO_BRIDGE_BASE_Y, 1.5).onBridge;
}

/**
 * Returns true if a truck bay's parking spot, alley/gate mouth, or ±9m street turning envelope
 * falls over the river channel, carved riverbanks, or a river bridge span/ramp.
 */
function isTruckBayBlockedByRiver(
  parkX: number,
  parkZ: number,
  mouthX: number,
  mouthZ: number,
  streetAxis: 'NS' | 'EW',
  streetIndex: number
): boolean {
  if (isPointInRiverOrBridge(parkX, parkZ) || isPointInRiverOrBridge(mouthX, mouthZ)) {
    return true;
  }
  const streetX = streetAxis === 'NS' ? (streetIndex - 0.5) * GRID_STEP : mouthX;
  const streetZ = streetAxis === 'EW' ? (streetIndex - 0.5) * GRID_STEP : mouthZ;
  if (isPointInRiverOrBridge(streetX, streetZ)) return true;
  if (streetAxis === 'EW') {
    return (
      isPointInRiverOrBridge(streetX - 9.0, streetZ) ||
      isPointInRiverOrBridge(streetX + 9.0, streetZ)
    );
  }
  return (
    isPointInRiverOrBridge(streetX, streetZ - 9.0) ||
    isPointInRiverOrBridge(streetX, streetZ + 9.0)
  );
}

function isCarBayBlockedByRiver(
  parkX: number,
  parkZ: number,
  approachX: number,
  approachZ: number,
  departX: number,
  departZ: number
): boolean {
  return (
    isPointInRiverOrBridge(parkX, parkZ) ||
    isPointInRiverOrBridge(approachX, approachZ) ||
    isPointInRiverOrBridge(departX, departZ)
  );
}

/**
 * Deterministic delivery truck bay inside eligible storefront back alleys.
 * Returns null if neither alley mouth connects cleanly to an open street.
 */
export function getStorefrontYardBay(
  seed: number,
  bx: number,
  bz: number
): TruckYardBay | null {
  if (bz >= WATERFRONT_BZ) return null;
  if (classifyBlockKind(seed, bx, bz) !== 'storefront') return null;

  const rotSteps = getLowriseRotSteps(seed, bx, bz);
  const cx = bx * GRID_STEP;
  const cz = bz * GRID_STEP;

  for (const mouthSign of [1, -1] as const) {
    const [mouthX, mouthZ] = localToWorldXZ(mouthSign * 29.0, 0, cx, cz, rotSteps);
    if (isInsideOppositeUnionPlatform(mouthX, mouthZ, 2.8)) continue;

    let streetAxis: 'NS' | 'EW';
    let streetIndex: number;
    let entrySide: -1 | 1;
    let open = false;

    if (rotSteps === 0) {
      streetAxis = 'NS';
      streetIndex = mouthSign > 0 ? bx + 1 : bx;
      entrySide = mouthSign > 0 ? -1 : 1;
      open = isTruckNSRoadOpen(seed, streetIndex, bz);
    } else {
      streetAxis = 'EW';
      streetIndex = mouthSign > 0 ? bz : bz + 1;
      entrySide = mouthSign > 0 ? 1 : -1;
      open = isTruckEWRoadOpen(seed, bx, streetIndex);
    }
    if (!open) continue;

    const [parkX, parkZ] = localToWorldXZ(mouthSign * 13.0, 0, cx, cz, rotSteps);
    if (isTruckBayBlockedByRiver(parkX, parkZ, mouthX, mouthZ, streetAxis, streetIndex)) {
      continue;
    }
    const fwdVec = localDirToWorld(-mouthSign, 0, 0, rotSteps);

    return {
      id: `store:${bx},${bz}`,
      kind: 'store_yard',
      bx,
      bz,
      rotSteps,
      yardSlotIdx: 0,
      mouthSign,
      parkX,
      parkY: STORE_YARD_TOP_Y,
      parkZ,
      parkFwdX: fwdVec.x,
      parkFwdZ: fwdVec.z,
      mouthX,
      mouthZ,
      streetAxis,
      streetIndex,
      entrySide,
      localClearMinX: mouthSign > 0 ? 5.5 : -29.5,
      localClearMaxX: mouthSign > 0 ? 29.5 : -5.5,
      localClearMinZ: -2.35,
      localClearMaxZ: 2.35,
      localApronX: mouthSign * 25.15,
      localApronZ: 0,
      localApronW: 7.64,
      localApronD: 4.9,
    };
  }

  return null;
}

function getMonorailFootLocalXZForBlock(
  seed: number,
  bx: number,
  bz: number
): Array<[number, number]> {
  const kind = classifyBlockKind(seed, bx, bz);
  const bentUs = getStraightMonorailBentUs(kind, bx, bz);
  if (bentUs.length === 0) return [];
  const out: Array<[number, number]> = [];
  const MONO_ROT = Math.PI / 4;
  for (let i = 0; i < bentUs.length; i++) {
    const bu = bentUs[i];
    for (const v of [-6.25, 6.25]) {
      const [lx, lz] = localRotatedToWorldXZ(bu, v, 0, 0, MONO_ROT);
      out.push([lx, lz]);
    }
  }
  return out;
}

/**
 * Deterministic delivery truck bay inside eligible waterfront dock yards (`bz === WATERFRONT_BZ`).
 * Excludes river mouth blocks, fenced yards, and South subway stair cutouts while keeping clear of monorail A-frame legs.
 */
export function getDockYardBay(
  seed: number,
  bx: number,
  bz: number
): TruckYardBay | null {
  if (bz !== WATERFRONT_BZ) return null;
  if (isRiverBlock(bx, bz)) return null;
  if (classifyBlockKind(seed, bx, bz) !== 'waterfront') return null;
  if (getCityZone(bx, bz) !== 'downtown') return null;

  const cx = bx * GRID_STEP;
  const cz = bz * GRID_STEP;
  const hasSouthSubwayEntry = bx % 2 === 0 && !isGreenYardBlock(bx, bz - 1);
  const monoFeet = getMonorailFootLocalXZForBlock(seed, bx, bz);

  const isBayXClearOfMono = (candX: number): boolean => {
    for (let i = 0; i < monoFeet.length; i++) {
      const [fx, fz] = monoFeet[i];
      if (fz < -30.5 || fz > -10.0) continue;
      if (Math.abs(candX - fx) < 3.4) return false;
    }
    return true;
  };

  if (bx === 0) {
    const bayX = -12.4;
    if (!isBayXClearOfMono(bayX)) return null;
    return {
      id: `dock:0,${bz}:0`,
      kind: 'dock_yard',
      bx,
      bz,
      rotSteps: 0,
      yardSlotIdx: 0,
      mouthSign: -1,
      parkX: cx + bayX,
      parkY: DOCK_YARD_TOP_Y,
      parkZ: cz - 17.5,
      parkFwdX: 0,
      parkFwdZ: 1,
      mouthX: cx + bayX,
      mouthZ: cz - 29.0,
      streetAxis: 'EW',
      streetIndex: WATERFRONT_BZ,
      entrySide: 1,
      localClearMinX: bayX - 2.75,
      localClearMaxX: bayX + 2.75,
      localClearMinZ: -29.5,
      localClearMaxZ: -12.6,
      localApronX: bayX,
      localApronZ: -27.94,
      localApronW: 5.0,
      localApronD: 2.0,
    };
  }

  interface DockCandidate {
    slotIdx: number;
    minX: number;
    maxX: number;
    kind: HarborBackYardKind;
  }
  const candidates: DockCandidate[] = [
    {
      slotIdx: 0,
      minX: -26.2,
      maxX: -3.8,
      kind: pickHarborBackYardKind(seed, bx, bz, 0),
    },
  ];
  if (!hasSouthSubwayEntry) {
    candidates.push({
      slotIdx: 1,
      minX: 3.8,
      maxX: 24.2,
      kind: pickHarborBackYardKind(seed, bx, bz, 1),
    });
  }

  const usable = candidates.filter((c) => c.kind !== 'shabby_fence');
  if (usable.length === 0) return null;

  const rankOf = (k: HarborBackYardKind): number =>
    k === 'truck' ? 0 : k === 'empty_dirt' ? 1 : 2;
  usable.sort((a, b) => rankOf(a.kind) - rankOf(b.kind));

  for (let i = 0; i < usable.length; i++) {
    const c = usable[i];
    const center = (c.minX + c.maxX) * 0.5;
    const xTries = [
      c.slotIdx === 0 ? c.minX + 6.4 : c.maxX - 6.0,
      center,
      c.slotIdx === 0 ? c.maxX - 5.2 : c.minX + 5.2,
    ];
    for (let xi = 0; xi < xTries.length; xi++) {
      const bayX = xTries[xi];
      if (bayX - 2.75 < c.minX + 0.55 || bayX + 2.75 > c.maxX - 0.55) continue;
      if (!isBayXClearOfMono(bayX)) continue;
      const parkX = cx + bayX;
      const parkZ = cz - 17.5;
      const mouthX = cx + bayX;
      const mouthZ = cz - 29.0;
      if (isTruckBayBlockedByRiver(parkX, parkZ, mouthX, mouthZ, 'EW', WATERFRONT_BZ)) continue;
      return {
        id: `dock:${bx},${bz}:${c.slotIdx}`,
        kind: 'dock_yard',
        bx,
        bz,
        rotSteps: 0,
        yardSlotIdx: c.slotIdx,
        mouthSign: -1,
        parkX,
        parkY: DOCK_YARD_TOP_Y,
        parkZ,
        parkFwdX: 0,
        parkFwdZ: 1,
        mouthX,
        mouthZ,
        streetAxis: 'EW',
        streetIndex: WATERFRONT_BZ,
        entrySide: 1,
        localClearMinX: bayX - 2.75,
        localClearMaxX: bayX + 2.75,
        localClearMinZ: -29.5,
        localClearMaxZ: -12.6,
        localApronX: bayX,
        localApronZ: -27.94,
        localApronW: 5.0,
        localApronD: 2.0,
      };
    }
  }

  return null;
}

/**
 * Deterministic delivery truck bay inside country farm blocks (`kind === 'farm'`),
 * entering through the 9m-wide south farm gate onto the dirt loading apron.
 */
export function getFarmYardBay(
  seed: number,
  bx: number,
  bz: number
): TruckYardBay | null {
  if (bz >= WATERFRONT_BZ) return null;
  if (classifyBlockKind(seed, bx, bz) !== 'farm') return null;
  if (isYellowMonorailNorthLoop(bx, bz)) return null;

  const streetIndex = bz + 1;
  if (!isTruckEWRoadOpen(seed, bx, streetIndex)) return null;

  const cx = bx * GRID_STEP;
  const cz = bz * GRID_STEP;
  const parkX = cx;
  const parkZ = cz + 17.5;
  const mouthX = cx;
  const mouthZ = cz + 29.0;

  if (
    isTruckBayBlockedByRiver(parkX, parkZ, mouthX, mouthZ, 'EW', streetIndex) ||
    isInsideOppositeUnionPlatform(mouthX, mouthZ, 2.8) ||
    isPointInWestRailClearance(parkX, parkZ, 2.8) ||
    isPointInWestRailClearance(mouthX, mouthZ, 2.8) ||
    isNearMonorailColumnFoot(seed, parkX, parkZ, 2.2) ||
    isNearMonorailColumnFoot(seed, mouthX, mouthZ, 2.2)
  ) {
    return null;
  }

  return {
    id: `farm:${bx},${bz}`,
    kind: 'farm_yard',
    bx,
    bz,
    rotSteps: 0,
    yardSlotIdx: 0,
    mouthSign: 1,
    parkX,
    parkY: FARM_YARD_TOP_Y,
    parkZ,
    parkFwdX: 0,
    parkFwdZ: -1,
    mouthX,
    mouthZ,
    streetAxis: 'EW',
    streetIndex,
    entrySide: -1,
    localClearMinX: -3.2,
    localClearMaxX: 3.2,
    localClearMinZ: 12.2,
    localClearMaxZ: 29.5,
    localApronX: 0,
    localApronZ: 20.75,
    localApronW: 5.4,
    localApronD: 16.5,
  };
}

/**
 * Deterministic delivery truck bay for country village General Store & Post Office blocks
 * (`kind === 'village'` and `centerVariant === 1`), entering along the open north gravel lane.
 */
export function getVillageStoreYardBay(
  seed: number,
  bx: number,
  bz: number
): TruckYardBay | null {
  if (bz >= WATERFRONT_BZ) return null;
  if (classifyBlockKind(seed, bx, bz) !== 'village') return null;
  const centerVariant = hashCoords(seed, bx, bz, 743) % 3;
  if (centerVariant !== 1) return null;

  const streetIndex = bz;
  if (!isTruckEWRoadOpen(seed, bx, streetIndex)) return null;

  const cx = bx * GRID_STEP;
  const cz = bz * GRID_STEP;
  const parkX = cx;
  const parkZ = cz - 17.5;
  const mouthX = cx;
  const mouthZ = cz - 29.0;

  if (
    isTruckBayBlockedByRiver(parkX, parkZ, mouthX, mouthZ, 'EW', streetIndex) ||
    isInsideOppositeUnionPlatform(mouthX, mouthZ, 2.8) ||
    isPointInWestRailClearance(parkX, parkZ, 2.8) ||
    isPointInWestRailClearance(mouthX, mouthZ, 2.8) ||
    isNearMonorailColumnFoot(seed, parkX, parkZ, 2.2) ||
    isNearMonorailColumnFoot(seed, mouthX, mouthZ, 2.2)
  ) {
    return null;
  }

  return {
    id: `vstore:${bx},${bz}`,
    kind: 'store_yard',
    bx,
    bz,
    rotSteps: 0,
    yardSlotIdx: 0,
    mouthSign: -1,
    parkX,
    parkY: FARM_YARD_TOP_Y,
    parkZ,
    parkFwdX: 0,
    parkFwdZ: 1,
    mouthX,
    mouthZ,
    streetAxis: 'EW',
    streetIndex,
    entrySide: 1,
    localClearMinX: -2.8,
    localClearMaxX: 2.8,
    localClearMinZ: -29.5,
    localClearMaxZ: -12.0,
    localApronX: 0,
    localApronZ: -20.75,
    localApronW: 4.6,
    localApronD: 16.5,
  };
}

export function getYardBayForBlock(
  seed: number,
  bx: number,
  bz: number
): TruckYardBay | null {
  if (isRiverBlock(bx, bz)) return null;
  if (bz === WATERFRONT_BZ) return getDockYardBay(seed, bx, bz);
  const kind = classifyBlockKind(seed, bx, bz);
  if (kind === 'storefront') return getStorefrontYardBay(seed, bx, bz);
  if (kind === 'farm') return getFarmYardBay(seed, bx, bz);
  if (kind === 'village') return getVillageStoreYardBay(seed, bx, bz);
  return null;
}

export function getYardBaysInRange(
  seed: number,
  minBx: number,
  maxBx: number,
  minBz: number,
  maxBz: number
): TruckYardBay[] {
  const out: TruckYardBay[] = [];
  const clampedMaxBz = Math.min(maxBz, WATERFRONT_BZ);
  for (let bx = minBx; bx <= maxBx; bx++) {
    for (let bz = minBz; bz <= clampedMaxBz; bz++) {
      const bay = getYardBayForBlock(seed, bx, bz);
      if (bay) out.push(bay);
    }
  }
  return out;
}

export interface HotelCarBay {
  id: string;
  bayKind: 'hotel' | 'brownstone' | 'country_house';
  hotelName: string;
  bx: number;
  bz: number;
  rotSteps: number;
  /** World coordinates where the car parks curbside outside the hotel or brownstone curb */
  parkX: number;
  parkY: number;
  parkZ: number;
  /** World forward unit vector of the parked car (aligned with right-hand curbside lane!) */
  parkFwdX: number;
  parkFwdZ: number;
  /** Direction index (0:+X, 1:-X, 2:+Z, 3:-Z) along the fronting street */
  travelDirIdx: number;
  streetAxis: 'NS' | 'EW';
  streetIndex: number;
  /** Entry point in the curbside lane before pulling over to the curb */
  approachX: number;
  approachZ: number;
  /** Re-entry point in the curbside lane after merging out from the curb */
  departX: number;
  departZ: number;
}

export type CarParkingBay = HotelCarBay;

function resolveCurbsideStreet(
  seed: number,
  bx: number,
  bz: number,
  rotSteps: number
): {
  streetAxis: 'NS' | 'EW';
  streetIndex: number;
  travelDirIdx: number;
  streetOpen: boolean;
} {
  if (rotSteps === 0) {
    const streetIndex = bz + 1;
    return {
      streetAxis: 'EW',
      streetIndex,
      travelDirIdx: 1, // -X
      streetOpen: isTruckEWRoadOpen(seed, bx, streetIndex),
    };
  }
  if (rotSteps === 1) {
    const streetIndex = bx + 1;
    return {
      streetAxis: 'NS',
      streetIndex,
      travelDirIdx: 2, // +Z
      streetOpen: isTruckNSRoadOpen(seed, streetIndex, bz),
    };
  }
  if (rotSteps === 2) {
    const streetIndex = bz;
    return {
      streetAxis: 'EW',
      streetIndex,
      travelDirIdx: 0, // +X
      streetOpen: isTruckEWRoadOpen(seed, bx, streetIndex),
    };
  }
  const streetIndex = bx;
  return {
    streetAxis: 'NS',
    streetIndex,
    travelDirIdx: 3, // -Z
    streetOpen: isTruckNSRoadOpen(seed, streetIndex, bz),
  };
}

/**
 * Deterministic curbside pickup/dropoff bay outside eligible hotel front entrances.
 * Cars approach in the right-hand lane adjacent to the hotel curb (local -X at z = 35 - TRUCK_LANE_OFFSET),
 * pull smoothly to the hotel curb at local (x = +6.0, z = 30.8), dwell, and merge back into local -X
 * cleanly before reaching any static parked car on the west side of the hotel entrance.
 */
export function getHotelCarBay(
  seed: number,
  bx: number,
  bz: number,
  isNearStreetcarTrack?: (wx: number, wz: number, pad: number) => boolean
): HotelCarBay | null {
  if (bz >= WATERFRONT_BZ) return null;
  if (classifyBlockKind(seed, bx, bz) !== 'hotel') return null;

  const rng = mulberry32(hashCoords(seed, bx, bz));
  const isFixedBlock =
    (bx === 0 && bz === -1) ||
    (bx === 0 && bz === 0) ||
    (bx === 1 && bz === 0) ||
    (bx === 1 && bz === -1) ||
    (bx === 2 && bz === -1) ||
    (bx === 2 && bz === 0);
  if (!isFixedBlock) {
    rng();
  }
  const hotelName = generateHotelName(rng);
  const rotSteps = getHotelRotSteps(seed, bx, bz);

  const { streetAxis, streetIndex, travelDirIdx, streetOpen } = resolveCurbsideStreet(
    seed,
    bx,
    bz,
    rotSteps
  );
  if (!streetOpen) return null;

  const cx = bx * GRID_STEP;
  const cz = bz * GRID_STEP;
  const laneLocalZ = 35.0 - TRUCK_LANE_OFFSET;
  const [parkX, parkZ] = localToWorldXZ(6.0, 30.8, cx, cz, rotSteps);
  const [approachX, approachZ] = localToWorldXZ(19.5, laneLocalZ, cx, cz, rotSteps);
  const [departX, departZ] = localToWorldXZ(-4.2, laneLocalZ, cx, cz, rotSteps);

  // Skip bays blocked by the Opposite Union streetcar platform, river/bridges, or overlapping streetcar tracks at the curb
  if (
    isCarBayBlockedByRiver(parkX, parkZ, approachX, approachZ, departX, departZ) ||
    isInsideOppositeUnionPlatform(parkX, parkZ, 2.8) ||
    isInsideOppositeUnionPlatform(approachX, approachZ, 2.2) ||
    isInsideOppositeUnionPlatform(departX, departZ, 2.2)
  ) {
    return null;
  }
  if (isNearStreetcarTrack && isNearStreetcarTrack(parkX, parkZ, 1.35)) {
    return null;
  }

  const fwd = localDirToWorld(-1, 0, 0, rotSteps);
  return {
    id: `hotel:${bx},${bz}`,
    bayKind: 'hotel',
    hotelName,
    bx,
    bz,
    rotSteps,
    parkX,
    parkY: 0.0,
    parkZ,
    parkFwdX: fwd.x,
    parkFwdZ: fwd.z,
    travelDirIdx,
    streetAxis,
    streetIndex,
    approachX,
    approachZ,
    departX,
    departZ,
  };
}

/**
 * Deterministic sidewalk parking bays along open streets bordering brownstone residential blocks.
 * Each brownstone block has front stoops facing +Z (side 0) and -Z (side 1) in block-local space.
 * Cars climb the curb onto the sidewalk (|z| = 27.0, y = 0.14) to keep adjacent streetcar tracks clear.
 */
export function getBrownstoneCarBays(
  seed: number,
  bx: number,
  bz: number,
  isNearStreetcarTrack?: (wx: number, wz: number, pad: number) => boolean
): CarParkingBay[] {
  if (bz >= WATERFRONT_BZ) return [];
  if (classifyBlockKind(seed, bx, bz) !== 'brownstone') return [];

  const rotSteps = getLowriseRotSteps(seed, bx, bz);
  const { intersection } = formatStreetAddress(bx, bz);
  const cx = bx * GRID_STEP;
  const cz = bz * GRID_STEP;
  const laneLocalZ = 35.0 - TRUCK_LANE_OFFSET;
  const out: CarParkingBay[] = [];

  for (let side = 0; side < 2; side++) {
    const effRot = (rotSteps + side * 2) % 4;
    const { streetAxis, streetIndex, travelDirIdx, streetOpen } = resolveCurbsideStreet(
      seed,
      bx,
      bz,
      effRot
    );
    if (!streetOpen) continue;

    // Park fully on the brownstone sidewalk (|z| = 27.0, y = 0.14), well inside the 29.0m curb
    // and clear of front stoops (|z| <= 21.64), strollers (|z| <= 22.7), and south subway cutout (|z| <= 24.6).
    const [parkX, parkZ] = localToWorldXZ(6.0, 27.0, cx, cz, effRot);
    const [approachX, approachZ] = localToWorldXZ(21.5, laneLocalZ, cx, cz, effRot);
    const [departX, departZ] = localToWorldXZ(-7.5, laneLocalZ, cx, cz, effRot);
    const [entryCurbX, entryCurbZ] = localToWorldXZ(13.5, 29.0, cx, cz, effRot);
    const [exitCurbX, exitCurbZ] = localToWorldXZ(-0.5, 29.0, cx, cz, effRot);

    if (
      isCarBayBlockedByRiver(parkX, parkZ, approachX, approachZ, departX, departZ) ||
      isInsideOppositeUnionPlatform(parkX, parkZ, 2.8) ||
      isInsideOppositeUnionPlatform(approachX, approachZ, 2.2) ||
      isInsideOppositeUnionPlatform(departX, departZ, 2.2)
    ) {
      continue;
    }

    const fwd = localDirToWorld(-1, 0, 0, effRot);
    if (
      isNearMonorailColumnFoot(seed, parkX, parkZ, 1.35) ||
      isNearMonorailColumnFoot(seed, parkX + fwd.x * 2.2, parkZ + fwd.z * 2.2, 1.35) ||
      isNearMonorailColumnFoot(seed, parkX - fwd.x * 2.2, parkZ - fwd.z * 2.2, 1.35) ||
      isNearMonorailColumnFoot(seed, entryCurbX, entryCurbZ, 1.35) ||
      isNearMonorailColumnFoot(seed, exitCurbX, exitCurbZ, 1.35)
    ) {
      continue;
    }

    if (
      isNearStreetcarTrack &&
      (isNearStreetcarTrack(parkX, parkZ, 1.1) ||
        isNearStreetcarTrack(parkX + fwd.x * 2.2, parkZ + fwd.z * 2.2, 1.1) ||
        isNearStreetcarTrack(parkX - fwd.x * 2.2, parkZ - fwd.z * 2.2, 1.1))
    ) {
      continue;
    }

    out.push({
      id: `brownstone:${bx},${bz}:${side}`,
      bayKind: 'brownstone',
      hotelName: `${intersection} Brownstones`,
      bx,
      bz,
      rotSteps: effRot,
      parkX,
      parkY: 0.14,
      parkZ,
      parkFwdX: fwd.x,
      parkFwdZ: fwd.z,
      travelDirIdx,
      streetAxis,
      streetIndex,
      approachX,
      approachZ,
      departX,
      departZ,
    });
  }

  return out;
}

/**
 * Deterministic residential parking bays for country village cottages, midtown small-house blocks,
 * and country farm homesteads (roadside gravel shoulders or front sidewalks, clear of fences & tracks).
 */
export function getCountryHouseCarBays(
  seed: number,
  bx: number,
  bz: number,
  isNearStreetcarTrack?: (wx: number, wz: number, pad: number) => boolean
): CarParkingBay[] {
  if (bz >= WATERFRONT_BZ) return [];
  const kind = classifyBlockKind(seed, bx, bz);
  if (kind !== 'village' && kind !== 'small_house' && kind !== 'farm') return [];

  const { intersection } = formatStreetAddress(bx, bz);
  const cx = bx * GRID_STEP;
  const cz = bz * GRID_STEP;
  const laneLocalZ = 35.0 - TRUCK_LANE_OFFSET;
  const out: CarParkingBay[] = [];

  // Configure per-block-kind candidate curb sides & offsets:
  // - small_house: both front sidewalks (|z| = 27.0, y = 0.16), clear of streetlamps at x = ±18.0
  // - village: south & north gravel shoulders (|z| = 30.8, y = 0.02) right outside the cottages at x = ±15.5
  // - farm: north gravel shoulder (effRot = 2, z = -30.8, y = 0.02) clear of the south farm truck gate
  const specs: Array<{
    sideIdx: number;
    effRot: number;
    parkLocalX: number;
    parkLocalZ: number;
    parkY: number;
    approachLocalX: number;
    departLocalX: number;
    label: string;
  }> = [];

  if (kind === 'small_house') {
    const rotSteps = getLowriseRotSteps(seed, bx, bz);
    for (let side = 0; side < 2; side++) {
      specs.push({
        sideIdx: side,
        effRot: (rotSteps + side * 2) % 4,
        parkLocalX: 6.0,
        parkLocalZ: 27.0,
        parkY: 0.16,
        approachLocalX: 21.5,
        departLocalX: -7.5,
        label: `${intersection} Houses`,
      });
    }
  } else if (kind === 'village') {
    for (let side = 0; side < 2; side++) {
      specs.push({
        sideIdx: side,
        effRot: side === 0 ? 0 : 2,
        parkLocalX: 15.5,
        parkLocalZ: 30.8,
        parkY: 0.02,
        approachLocalX: 26.5,
        departLocalX: 4.5,
        label: `${intersection} Country Village`,
      });
    }
  } else {
    // Farm homestead: north gravel roadside shoulder only (keeps south farm truck gate completely open)
    specs.push({
      sideIdx: 0,
      effRot: 2,
      parkLocalX: 14.5,
      parkLocalZ: 30.8,
      parkY: 0.02,
      approachLocalX: 25.5,
      departLocalX: 3.5,
      label: `${intersection} Homestead`,
    });
  }

  for (let si = 0; si < specs.length; si++) {
    const sp = specs[si];
    const { streetAxis, streetIndex, travelDirIdx, streetOpen } = resolveCurbsideStreet(
      seed,
      bx,
      bz,
      sp.effRot
    );
    if (!streetOpen) continue;

    const [parkX, parkZ] = localToWorldXZ(sp.parkLocalX, sp.parkLocalZ, cx, cz, sp.effRot);
    const [approachX, approachZ] = localToWorldXZ(sp.approachLocalX, laneLocalZ, cx, cz, sp.effRot);
    const [departX, departZ] = localToWorldXZ(sp.departLocalX, laneLocalZ, cx, cz, sp.effRot);

    if (
      isCarBayBlockedByRiver(parkX, parkZ, approachX, approachZ, departX, departZ) ||
      isInsideOppositeUnionPlatform(parkX, parkZ, 2.8) ||
      isInsideOppositeUnionPlatform(approachX, approachZ, 2.2) ||
      isInsideOppositeUnionPlatform(departX, departZ, 2.2)
    ) {
      continue;
    }

    const fwd = localDirToWorld(-1, 0, 0, sp.effRot);
    if (
      isPointInWestRailClearance(parkX, parkZ, 2.2) ||
      isPointInWestRailClearance(parkX + fwd.x * 2.2, parkZ + fwd.z * 2.2, 2.0) ||
      isPointInWestRailClearance(parkX - fwd.x * 2.2, parkZ - fwd.z * 2.2, 2.0) ||
      isNearMonorailColumnFoot(seed, parkX, parkZ, 1.5) ||
      isNearMonorailColumnFoot(seed, parkX + fwd.x * 2.2, parkZ + fwd.z * 2.2, 1.5) ||
      isNearMonorailColumnFoot(seed, parkX - fwd.x * 2.2, parkZ - fwd.z * 2.2, 1.5)
    ) {
      continue;
    }

    if (
      isNearStreetcarTrack &&
      (isNearStreetcarTrack(parkX, parkZ, 1.25) ||
        isNearStreetcarTrack(parkX + fwd.x * 2.2, parkZ + fwd.z * 2.2, 1.25) ||
        isNearStreetcarTrack(parkX - fwd.x * 2.2, parkZ - fwd.z * 2.2, 1.25))
    ) {
      continue;
    }

    out.push({
      id: `chouse:${bx},${bz}:${sp.sideIdx}`,
      bayKind: 'country_house',
      hotelName: sp.label,
      bx,
      bz,
      rotSteps: sp.effRot,
      parkX,
      parkY: sp.parkY,
      parkZ,
      parkFwdX: fwd.x,
      parkFwdZ: fwd.z,
      travelDirIdx,
      streetAxis,
      streetIndex,
      approachX,
      approachZ,
      departX,
      departZ,
    });
  }

  return out;
}

export function getHotelCarBaysInRange(
  seed: number,
  minBx: number,
  maxBx: number,
  minBz: number,
  maxBz: number,
  isNearStreetcarTrack?: (wx: number, wz: number, pad: number) => boolean
): HotelCarBay[] {
  const out: HotelCarBay[] = [];
  const clampedMaxBz = Math.min(maxBz, WATERFRONT_BZ - 1);
  for (let bx = minBx; bx <= maxBx; bx++) {
    for (let bz = minBz; bz <= clampedMaxBz; bz++) {
      const bay = getHotelCarBay(seed, bx, bz, isNearStreetcarTrack);
      if (bay) out.push(bay);
    }
  }
  return out;
}

export function getCarParkingBaysInRange(
  seed: number,
  minBx: number,
  maxBx: number,
  minBz: number,
  maxBz: number,
  isNearStreetcarTrack?: (wx: number, wz: number, pad: number) => boolean
): CarParkingBay[] {
  const out: CarParkingBay[] = [];
  const clampedMaxBz = Math.min(maxBz, WATERFRONT_BZ - 1);
  for (let bx = minBx; bx <= maxBx; bx++) {
    for (let bz = minBz; bz <= clampedMaxBz; bz++) {
      const hotelBay = getHotelCarBay(seed, bx, bz, isNearStreetcarTrack);
      if (hotelBay) out.push(hotelBay);
      const brownstoneBays = getBrownstoneCarBays(seed, bx, bz, isNearStreetcarTrack);
      for (let i = 0; i < brownstoneBays.length; i++) {
        out.push(brownstoneBays[i]);
      }
      const countryBays = getCountryHouseCarBays(seed, bx, bz, isNearStreetcarTrack);
      for (let i = 0; i < countryBays.length; i++) {
        out.push(countryBays[i]);
      }
    }
  }
  return out;
}

/**
 * Returns monorail steel A-frame footing obstacles along a street segment.
 * All monorail support columns now sit on sidewalks outside open roadways.
 */
export function getMonorailStreetFootingObstacles(
  _seed: number,
  _axis: 'NS' | 'EW',
  _streetIdx: number,
  _blockIdx: number,
  _isNearStreetcarTrack?: (wx: number, wz: number, pad: number) => boolean
): Array<{ along: number; lat: number; radius: number }> {
  return [];
}
