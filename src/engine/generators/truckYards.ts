import {
  GRID_STEP,
  WATERFRONT_BZ,
  classifyBlockKind,
  getLowriseRotSteps,
  isInsideOppositeUnionPlatform,
  isYellowMonorailBlock,
  isYellowMonorailStation,
  localDirToWorld,
  localRotatedToWorldXZ,
  localToWorldXZ,
} from './shared';
import { isEWStreetOpen, isNSStreetOpen } from './streetcarNetwork';
import { generateHotelName, hashCoords, mulberry32 } from '../../utils/prng';

export type TruckYardKind = 'store_yard' | 'dock_yard';
export type HarborBackYardKind = 'shabby_fence' | 'truck' | 'crates' | 'empty_dirt';

/** Right-hand driving lane center offset from street centerline (meters). */
export const TRUCK_LANE_OFFSET = 1.55;
export const STORE_YARD_TOP_Y = 0.166;
export const DOCK_YARD_TOP_Y = 0.168;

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
  return isNSStreetOpen(seed, sx, bz);
}

export function isTruckEWRoadOpen(seed: number, bx: number, sz: number): boolean {
  if (sz > WATERFRONT_BZ) return false;
  return isEWStreetOpen(seed, bx, sz);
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
  if (!isYellowMonorailBlock(bx, bz)) return [];
  const kind = classifyBlockKind(seed, bx, bz);
  if (kind === 'union' || kind === 'ocean' || kind === 'garden') return [];
  let bentUs: number[];
  if (kind === 'plaza') {
    bentUs = isYellowMonorailStation(bx, bz) ? [-42.0, 42.0] : [-42.0, -28.0, 28.0, 42.0];
  } else if (kind === 'storefront' || kind === 'brownstone') {
    bentUs = [-42.0, 0.0, 42.0];
  } else {
    bentUs = [-42.0, -14.0, 14.0, 42.0];
  }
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
 * Excludes fenced yards and South subway stair cutouts while keeping clear of monorail A-frame legs.
 */
export function getDockYardBay(
  seed: number,
  bx: number,
  bz: number
): TruckYardBay | null {
  if (bz !== WATERFRONT_BZ) return null;

  const cx = bx * GRID_STEP;
  const cz = bz * GRID_STEP;
  const hasSouthSubwayEntry = bx % 2 === 0;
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
      return {
        id: `dock:${bx},${bz}:${c.slotIdx}`,
        kind: 'dock_yard',
        bx,
        bz,
        rotSteps: 0,
        yardSlotIdx: c.slotIdx,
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
  }

  return null;
}

export function getYardBayForBlock(
  seed: number,
  bx: number,
  bz: number
): TruckYardBay | null {
  if (bz === WATERFRONT_BZ) return getDockYardBay(seed, bx, bz);
  return getStorefrontYardBay(seed, bx, bz);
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
  hotelName: string;
  bx: number;
  bz: number;
  rotSteps: number;
  /** World coordinates where the car parks curbside outside the hotel entrance */
  parkX: number;
  parkY: number;
  parkZ: number;
  /** World forward unit vector of the parked car (aligned with right-hand hotel-side lane!) */
  parkFwdX: number;
  parkFwdZ: number;
  /** Direction index (0:+X, 1:-X, 2:+Z, 3:-Z) along the fronting street */
  travelDirIdx: number;
  streetAxis: 'NS' | 'EW';
  streetIndex: number;
  /** Entry point in the hotel-side lane before pulling over to the curb */
  approachX: number;
  approachZ: number;
  /** Re-entry point in the hotel-side lane after merging out from the curb */
  departX: number;
  departZ: number;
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
  const hotelName = generateHotelName(rng);
  const rolledRotSteps = bx === 0 && bz === -1 ? 0 : Math.floor(rng() * 4);
  const rotSteps = isYellowMonorailBlock(bx, bz) ? 0 : rolledRotSteps;

  let streetAxis: 'NS' | 'EW';
  let streetIndex: number;
  let travelDirIdx: number;
  let streetOpen = false;
  if (rotSteps === 0) {
    streetAxis = 'EW';
    streetIndex = bz + 1;
    travelDirIdx = 1; // -X
    streetOpen = isTruckEWRoadOpen(seed, bx, streetIndex);
  } else if (rotSteps === 1) {
    streetAxis = 'NS';
    streetIndex = bx + 1;
    travelDirIdx = 2; // +Z
    streetOpen = isTruckNSRoadOpen(seed, streetIndex, bz);
  } else if (rotSteps === 2) {
    streetAxis = 'EW';
    streetIndex = bz;
    travelDirIdx = 0; // +X
    streetOpen = isTruckEWRoadOpen(seed, bx, streetIndex);
  } else {
    streetAxis = 'NS';
    streetIndex = bx;
    travelDirIdx = 3; // -Z
    streetOpen = isTruckNSRoadOpen(seed, streetIndex, bz);
  }
  if (!streetOpen) return null;

  const cx = bx * GRID_STEP;
  const cz = bz * GRID_STEP;
  const laneLocalZ = 35.0 - TRUCK_LANE_OFFSET;
  const [parkX, parkZ] = localToWorldXZ(6.0, 30.8, cx, cz, rotSteps);
  const [approachX, approachZ] = localToWorldXZ(19.5, laneLocalZ, cx, cz, rotSteps);
  const [departX, departZ] = localToWorldXZ(-4.2, laneLocalZ, cx, cz, rotSteps);

  // Skip bays blocked by the Opposite Union streetcar platform or overlapping streetcar tracks at the curb
  if (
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

/**
 * Returns monorail steel A-frame footing obstacles along a street segment when that street
 * is not already widened off the roadway for streetcar tracks.
 */
export function getMonorailStreetFootingObstacles(
  seed: number,
  axis: 'NS' | 'EW',
  streetIdx: number,
  blockIdx: number,
  isNearStreetcarTrack?: (wx: number, wz: number, pad: number) => boolean
): Array<{ along: number; lat: number; radius: number }> {
  const out: Array<{ along: number; lat: number; radius: number }> = [];
  const checkBlock = (mbx: number, mbz: number) => {
    const feet = getMonorailFootLocalXZForBlock(seed, mbx, mbz);
    if (feet.length === 0) return;
    const cx = mbx * GRID_STEP;
    const cz = mbz * GRID_STEP;
    const scx = (streetIdx - 0.5) * GRID_STEP;
    for (let i = 0; i < feet.length; i++) {
      const wx = cx + feet[i][0];
      const wz = cz + feet[i][1];
      if (isNearStreetcarTrack && isNearStreetcarTrack(wx, wz, 3.05)) {
        continue;
      }
      if (axis === 'NS') {
        const lat = wx - scx;
        const along = wz - blockIdx * GRID_STEP;
        if (Math.abs(lat) < 3.6 && Math.abs(along) <= 34.0) {
          out.push({ along, lat, radius: 1.05 });
        }
      } else {
        const lat = wz - scx;
        const along = wx - blockIdx * GRID_STEP;
        if (Math.abs(lat) < 3.6 && Math.abs(along) <= 34.0) {
          out.push({ along, lat, radius: 1.05 });
        }
      }
    }
  };

  if (axis === 'NS') {
    checkBlock(streetIdx - 1, blockIdx);
    checkBlock(streetIdx, blockIdx);
  } else {
    checkBlock(blockIdx, streetIdx - 1);
    checkBlock(blockIdx, streetIdx);
  }
  return out;
}
