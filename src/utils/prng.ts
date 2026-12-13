export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashCoords(seed: number, bx: number, bz: number, salt = 0): number {
  let h = (seed * 374761393) ^ (bx * 668265263) ^ (bz * 2147483647) ^ (salt * 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

const AVENUES = [
  'Broadway',
  'Fifth Avenue',
  'Madison Avenue',
  'Lexington Avenue',
  'Park Avenue',
  'Vanderbilt Avenue',
  'West End Avenue',
  'Riverside Drive',
  'Eighth Avenue',
  'Hudson Street',
];

const HOTEL_PREFIXES = [
  'Hotel',
  'The Grand',
  'The',
  'Palace',
  'The New',
];

const HOTEL_NAMES = [
  'Belvedere',
  'Commodore',
  'Astoria',
  'Metropole',
  'Knickerbocker',
  'St. Regis',
  'Biltmore',
  'Roosevelt',
  'Lexington',
  'Algonquin',
  'Savoy-Plaza',
  'Vanderbilt',
  'Gotham',
  'Edison',
  'McAlpin',
  'Lincoln',
];

const HOTEL_SUFFIXES = [
  '',
  'Annex',
  'Arms',
  'Towers',
  'House',
  'Court',
];

const PLAZA_NAMES = [
  'Herald Square Basin',
  'Bryant Mooring Plaza',
  'Columbus Circle Ruins',
  'Bowling Green Concourse',
  'Madison Aerostat Commons',
  'Times Exchange Yard',
];

const DISTRICT_NAMES = [
  'Midtown East',
  'Garment Quarter',
  'Murray Hill',
  'Theater District',
  'Financial Spire',
  'Hell’s Kitchen',
  'Chelsea Wharf',
  'Upper Herald',
];

export function formatStreetAddress(bx: number, bz: number): {
  intersection: string;
  district: string;
} {
  const aveIdx = ((bx % AVENUES.length) + AVENUES.length) % AVENUES.length;
  if (bz === 1) {
    return {
      intersection: `${AVENUES[aveIdx]} & Harbor Blvd`,
      district: 'Chelsea Liner Piers',
    };
  }
  if (bz >= 2) {
    return {
      intersection: `${AVENUES[aveIdx]} Slip · Pier 54`,
      district: 'North River Harbor',
    };
  }
  const streetNum = 34 + bz * 2;
  const dir = bx >= 0 ? 'E.' : 'W.';
  const absSt = Math.abs(streetNum);
  const ordSuffix =
    absSt % 100 >= 11 && absSt % 100 <= 13
      ? 'th'
      : absSt % 10 === 1
      ? 'st'
      : absSt % 10 === 2
      ? 'nd'
      : absSt % 10 === 3
      ? 'rd'
      : 'th';

  const distIdx =
    ((Math.floor(bx / 2) + Math.floor(bz / 2) * 3) % DISTRICT_NAMES.length + DISTRICT_NAMES.length) %
    DISTRICT_NAMES.length;

  return {
    intersection: `${AVENUES[aveIdx]} & ${dir} ${absSt}${ordSuffix} St`,
    district: DISTRICT_NAMES[distIdx],
  };
}

export function generateHotelName(rng: () => number): string {
  const prefix = HOTEL_PREFIXES[Math.floor(rng() * HOTEL_PREFIXES.length)];
  const core = HOTEL_NAMES[Math.floor(rng() * HOTEL_NAMES.length)];
  const suffix = rng() > 0.62 ? ` ${HOTEL_SUFFIXES[1 + Math.floor(rng() * (HOTEL_SUFFIXES.length - 1))]}` : '';
  return `${prefix} ${core}${suffix}`.trim();
}

export function generatePlazaName(rng: () => number): string {
  return PLAZA_NAMES[Math.floor(rng() * PLAZA_NAMES.length)];
}

const GARDEN_NAMES = [
  'Sunken Villa Borghese',
  'Palatine Terraces',
  'Tiberius Cloister Gardens',
  'Aurelian Peristyle Basin',
  'Hadrian Sunken Nymphaeum',
  'Via Appia Cypress Court',
  'Capitoline Sunken Gardens',
  'Villa d’Este Arcade',
];

export function generateGardenName(rng: () => number): string {
  return GARDEN_NAMES[Math.floor(rng() * GARDEN_NAMES.length)];
}

export function getCompassBearing(yawRad: number): string {
  // Three.js camera looks down -Z when yaw = 0 -> North
  const deg = (((-yawRad * 180) / Math.PI) % 360 + 360) % 360;
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const idx = Math.round(deg / 45) % 8;
  return `${dirs[idx]} ${Math.round(deg).toString().padStart(3, '0')}°`;
}
