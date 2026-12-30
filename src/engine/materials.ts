import * as THREE from 'three';
import { WaterShaderMode } from '../types/world';
import { mulberry32 } from '../utils/prng';
import { CountryTextureSet, createCountryTextures } from './countryTextures';
import { PORCELAIN_SKIN_HEX, createMannequinFaceTextures } from './generators/peopleFace';

export const CITY_FADE_START = 118;
export const CITY_FADE_END = 206;
export const CITY_LOD_EXTRA_BLOCKS = 4;
export const CITY_LOD_FADE_END = CITY_FADE_END + CITY_LOD_EXTRA_BLOCKS * 70; // 486m (+4 blocks beyond 206m fog cutoff)
export const CITY_LOD_DISSOLVE_START = CITY_LOD_FADE_END - 50; // 436m
export const FLIGHT_LOD_RADIUS_BLOCKS = 30;
export const FLIGHT_LOD_FADE_END = FLIGHT_LOD_RADIUS_BLOCKS * 70; // 2100m (30-block aerial LOD radius)
export const FLIGHT_LOD_DISSOLVE_START = FLIGHT_LOD_FADE_END - 220; // 1880m

export interface MaterialLibrary {
  limestone: THREE.MeshStandardMaterial;
  terracotta: THREE.MeshStandardMaterial;
  darkBrick: THREE.MeshStandardMaterial;
  tarPaperRoof: THREE.MeshStandardMaterial;
  sootConcrete: THREE.MeshStandardMaterial;
  asphalt: THREE.MeshStandardMaterial;
  sidewalk: THREE.MeshStandardMaterial;
  lobbyMarble: THREE.MeshStandardMaterial;
  mahoganyWood: THREE.MeshStandardMaterial;
  agedBrass: THREE.MeshStandardMaterial;
  verdigrisCopper: THREE.MeshStandardMaterial;
  velvetCrimson: THREE.MeshStandardMaterial;
  windowDark: THREE.MeshStandardMaterial;
  windowWarmLit: THREE.MeshStandardMaterial;
  windowBoarded: THREE.MeshStandardMaterial;
  rubbleStone: THREE.MeshStandardMaterial;
  rustedIron: THREE.MeshStandardMaterial;
  taxiYellow: THREE.MeshPhysicalMaterial;
  carSedanDark: THREE.MeshPhysicalMaterial;
  carSedanMaroon: THREE.MeshPhysicalMaterial;
  carSedanNavy: THREE.MeshPhysicalMaterial;
  carSedanForest: THREE.MeshPhysicalMaterial;
  chromeTrim: THREE.MeshPhysicalMaterial;
  carTire: THREE.MeshStandardMaterial;
  carGlass: THREE.MeshStandardMaterial;
  vehicleWindowGlass: THREE.MeshStandardMaterial;
  carInteriorLeather: THREE.MeshStandardMaterial;
  carInteriorCarpet: THREE.MeshStandardMaterial;
  carDashGlow: THREE.MeshStandardMaterial;
  taxiSignLit: THREE.MeshStandardMaterial;
  zeppelinHull: THREE.MeshStandardMaterial;
  zeppelinFin: THREE.MeshStandardMaterial;
  airshipWindowLit: THREE.MeshStandardMaterial;
  searchlightBeam: THREE.ShaderMaterial;
  trainHeadlightBeam: THREE.ShaderMaterial;
  carHeadlightBeam: THREE.ShaderMaterial;
  relicGlow: THREE.MeshStandardMaterial;
  subwayTileWall: THREE.MeshStandardMaterial;
  subwayFloor: THREE.MeshStandardMaterial;
  subwaySafetyYellow: THREE.MeshStandardMaterial;
  subwayTrainBody: THREE.MeshLambertMaterial;
  subwayTrainBodyRed: THREE.MeshLambertMaterial;
  subwayTrainBodyBlue: THREE.MeshLambertMaterial;
  subwayTrainBodyYellow: THREE.MeshLambertMaterial;
  monorailSteel: THREE.MeshStandardMaterial;
  subwayWindowLit: THREE.MeshStandardMaterial;
  gravelBallast: THREE.MeshStandardMaterial;
  hitInvisible: THREE.MeshBasicMaterial;
  gownEmerald: THREE.MeshPhysicalMaterial;
  gownGold: THREE.MeshPhysicalMaterial;
  gownSapphire: THREE.MeshPhysicalMaterial;
  tuxedoWool: THREE.MeshStandardMaterial;
  tuxedoSatin: THREE.MeshPhysicalMaterial;
  silkIvory: THREE.MeshPhysicalMaterial;
  furStole: THREE.MeshStandardMaterial;
  porcelainSkin: THREE.MeshStandardMaterial;
  porcelainFaceFem: THREE.MeshStandardMaterial;
  porcelainFaceMasc: THREE.MeshStandardMaterial;
  mannequinLip: THREE.MeshStandardMaterial;
  mannequinBrow: THREE.MeshStandardMaterial;
  mannequinBlush: THREE.MeshStandardMaterial;
  hairBlonde: THREE.MeshStandardMaterial;
  hairChestnut: THREE.MeshStandardMaterial;
  hairDark: THREE.MeshStandardMaterial;
  midtownTweed: THREE.MeshStandardMaterial;
  midtownNavy: THREE.MeshStandardMaterial;
  midtownCamel: THREE.MeshStandardMaterial;
  midtownClaret: THREE.MeshStandardMaterial;
  midtownSage: THREE.MeshStandardMaterial;
  countryDenim: THREE.MeshStandardMaterial;
  countryFlannel: THREE.MeshStandardMaterial;
  countryChambray: THREE.MeshStandardMaterial;
  countryCalico: THREE.MeshStandardMaterial;
  countryApron: THREE.MeshStandardMaterial;
  countryStraw: THREE.MeshStandardMaterial;
  industrialCoverall: THREE.MeshStandardMaterial;
  industrialOlive: THREE.MeshStandardMaterial;
  industrialCharcoal: THREE.MeshStandardMaterial;
  industrialHelmetSteel: THREE.MeshStandardMaterial;
  industrialHelmetAmber: THREE.MeshStandardMaterial;
  industrialSafetyRed: THREE.MeshStandardMaterial;
  leatherBrown: THREE.MeshStandardMaterial;
  leatherBlack: THREE.MeshStandardMaterial;
  letterParchment: THREE.MeshStandardMaterial;
  waxSealCrimson: THREE.MeshStandardMaterial;
  hotelCarpet: THREE.MeshStandardMaterial;
  hotelPlasterGilt: THREE.MeshStandardMaterial;
  chandelierCrystal: THREE.MeshStandardMaterial;
  hotelMirror: THREE.MeshPhysicalMaterial;
  hotelDoorFrostedGlass: THREE.MeshPhysicalMaterial;
  fountainWater: THREE.MeshLambertMaterial;
  oceanWater: THREE.MeshLambertMaterial;
  oceanWaterSpecular: THREE.MeshPhysicalMaterial;
  oceanWaterFlat: THREE.MeshLambertMaterial;
  beachSurf: THREE.ShaderMaterial;
  romanTravertine: THREE.MeshStandardMaterial;
  gardenGrass: THREE.MeshStandardMaterial;
  cypressFoliage: THREE.MeshStandardMaterial;
  weatheredWood: THREE.MeshStandardMaterial;
  crateWood: THREE.MeshStandardMaterial;
  yardDirt: THREE.MeshStandardMaterial;
  truckPaints: THREE.MeshPhysicalMaterial[];
  vanBodyLambert: THREE.MeshLambertMaterial;
  vanGlassLambert: THREE.MeshLambertMaterial;
  vanLampBasic: THREE.MeshBasicMaterial;
  taxiSignLambert: THREE.MeshLambertMaterial;
  shipSteelWhite: THREE.MeshStandardMaterial;
  shipHullRed: THREE.MeshStandardMaterial;
  shipHullPaints: THREE.MeshStandardMaterial[];
  shipSteelDeck: THREE.MeshStandardMaterial;
  unionLimestone: THREE.MeshStandardMaterial;
  unionClockFace: THREE.MeshLambertMaterial;
  unionDepartureBoard: THREE.MeshLambertMaterial;
  tardisBlueWood: THREE.MeshStandardMaterial;
  tardisWindowGlass: THREE.MeshStandardMaterial;
  tardisSignTop: THREE.MeshStandardMaterial;
  tardisDoorNotice: THREE.MeshStandardMaterial;
  tardisStJohnBadge: THREE.MeshStandardMaterial;
  tardisRoofBeacon: THREE.MeshStandardMaterial;
  streetcarPurple: THREE.MeshLambertMaterial;
  streetcarWhite: THREE.MeshLambertMaterial;
  streetcarRailSteel: THREE.MeshStandardMaterial;
  streetcarRailGroove: THREE.MeshStandardMaterial;
  streetcarWire: THREE.MeshLambertMaterial;
  streetcarPoleIron: THREE.MeshStandardMaterial;
  brownstone: THREE.MeshStandardMaterial;
  brownstoneDark: THREE.MeshStandardMaterial;
  storefrontCharcoal: THREE.MeshStandardMaterial;
  storefrontWoodDark: THREE.MeshStandardMaterial;
  storefrontGlassDark: THREE.MeshStandardMaterial;
  storefrontGlassDimLit: THREE.MeshStandardMaterial;
  awningStripedBurgundy: THREE.MeshStandardMaterial;
  awningStripedForest: THREE.MeshStandardMaterial;
  setWaterShaderMode: (mode: WaterShaderMode) => void;
  setHighlightsEnabled: (enabled: boolean) => void;
  setWireframeEnabled: (enabled: boolean) => void;
  isWireframeEnabled: () => boolean;
  setFlightLodActive: (active: boolean) => void;
  isFlightLodActive: () => boolean;
  applyWireframeToObject: (root: THREE.Object3D, enabled?: boolean) => void;
  updateFountainWater: (elapsed: number) => void;
  updateOceanWater: (elapsed: number) => void;
  setAtmosphereSun: (sunAmount: number) => void;
  updateDistanceFade: (camX: number, camZ: number) => void;
  applyDistanceFade: <T extends THREE.Material>(mat: T) => T;
  applyLodDistanceFade: <T extends THREE.Material>(mat: T) => T;
  createMarqueeMaterial: (hotelName: string) => THREE.MeshStandardMaterial;
  createEvacuationWallSignMaterial: (code: string) => THREE.MeshStandardMaterial;
  createSubwaySignMaterial: (stationName: string) => THREE.MeshStandardMaterial;
  createRedLineSignMaterial: (label: string, subtitle?: string) => THREE.MeshStandardMaterial;
  createBlueLineSignMaterial: (label: string, subtitle?: string) => THREE.MeshStandardMaterial;
  createYellowLineSignMaterial: (label: string) => THREE.MeshStandardMaterial;
  createUnionSignMaterial: (title: string, subtitle?: string) => THREE.MeshStandardMaterial;
  createGreenTransferSignMaterial: (
    redText: string,
    yellowText: string,
    header?: string
  ) => THREE.MeshStandardMaterial;
  createStreetcarStopSignMaterial: (routeLabel: string) => THREE.MeshStandardMaterial;
  createStreetcarDestSignMaterial: (label: string) => THREE.MeshLambertMaterial;
  createSubwayPosterMaterial: (variant: number) => THREE.MeshStandardMaterial;
  createStorefrontSignMaterial: (shopName: string, subtitle: string) => THREE.MeshStandardMaterial;
  countryTextures: CountryTextureSet;
  dispose: () => void;
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

function configureColorTexture(
  canvas: HTMLCanvasElement,
  maxAniso: number,
  repeatX = 1,
  repeatY = 1
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}

function configureDataTexture(
  canvas: HTMLCanvasElement,
  maxAniso: number,
  repeatX = 1,
  repeatY = 1
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = maxAniso;
  tex.needsUpdate = true;
  return tex;
}

interface MasonrySpec {
  baseRgb: [number, number, number];
  mortarHex: string;
  sootStrength: number;
  rows: number;
  cols: number;
  style: 'ashlar' | 'terracotta' | 'brick';
  seed: number;
  repeatX: number;
  repeatY: number;
}

function buildRefinedMasonryTextures(
  spec: MasonrySpec,
  maxAniso: number
): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const size = 1024;
  const [cCanvas, cCtx] = makeCanvas(size, size);
  const [bCanvas, bCtx] = makeCanvas(size, size);
  const [rCanvas, rCtx] = makeCanvas(size, size);

  // Deeply recessed mortar / joint base
  cCtx.fillStyle = spec.mortarHex;
  cCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#000000';
  bCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#f5f5f5'; // dry sandy mortar
  rCtx.fillRect(0, 0, size, size);

  const cellW = size / spec.cols;
  const cellH = size / spec.rows;

  let s = spec.seed;
  const rand = () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };

  const [br, bg, bb] = spec.baseRgb;
  const joint = spec.style === 'brick' ? 8 : 7;
  const bevel = spec.style === 'brick' ? 10 : 12;

  for (let r = 0; r < spec.rows; r++) {
    const offset =
      spec.style === 'terracotta' ? 0 : (r % 2) * (cellW * 0.5);
    for (let c = -1; c <= spec.cols; c++) {
      const x = c * cellW + offset;
      const y = r * cellH;
      const bw = cellW - joint;
      const bh = cellH - joint;
      const bx = x + joint * 0.5;
      const by = y + joint * 0.5;

      // Per-block warm/cool mineral variation
      const shift = (rand() - 0.5) * (spec.style === 'brick' ? 38 : 24);
      const warmTilt = (rand() - 0.5) * 14;
      const cr = Math.max(12, Math.min(245, Math.round(br + shift + warmTilt)));
      const cg = Math.max(12, Math.min(245, Math.round(bg + shift)));
      const cb = Math.max(12, Math.min(245, Math.round(bb + shift - warmTilt * 0.6)));

      cCtx.fillStyle = `rgb(${cr},${cg},${cb})`;
      cCtx.fillRect(bx, by, bw, bh);

      // Bold beveled top highlight & deep mortar shadow edge on each block (AO + 3D relief)
      cCtx.fillStyle = 'rgba(255, 245, 232, 0.16)';
      cCtx.fillRect(bx, by, bw, 4);
      cCtx.fillStyle = 'rgba(6, 8, 12, 0.42)';
      cCtx.fillRect(bx, by + bh - 5, bw, 5);
      cCtx.fillRect(bx + bw - 4, by, 4, bh);

      // Continuous 3D stone/brick curvature in bump map (deep chamfer + proud per-block height variation)
      const baseHeight =
        spec.style === 'brick'
          ? Math.floor(140 + rand() * 105)
          : Math.floor(155 + rand() * 75);
      const edgeRim = Math.floor(baseHeight * 0.24);
      bCtx.fillStyle = `rgb(${edgeRim},${edgeRim},${edgeRim})`;
      bCtx.fillRect(bx, by, bw, bh);

      const cxCenter = bx + bw * (0.35 + rand() * 0.3);
      const cyCenter = by + bh * (0.35 + rand() * 0.3);
      const rad = Math.max(bw, bh) * 0.65;
      const dome = bCtx.createRadialGradient(
        cxCenter,
        cyCenter,
        Math.min(bw, bh) * 0.1,
        cxCenter,
        cyCenter,
        rad
      );
      dome.addColorStop(
        0,
        `rgb(${Math.min(255, baseHeight + 42)},${Math.min(255, baseHeight + 42)},${Math.min(255, baseHeight + 42)})`
      );
      dome.addColorStop(0.55, `rgb(${baseHeight},${baseHeight},${baseHeight})`);
      dome.addColorStop(
        1,
        `rgb(${Math.max(36, edgeRim + 14)},${Math.max(36, edgeRim + 14)},${Math.max(36, edgeRim + 14)})`
      );
      bCtx.fillStyle = dome;
      bCtx.fillRect(
        bx + bevel * 0.3,
        by + bevel * 0.3,
        bw - bevel * 0.6,
        bh - bevel * 0.6
      );

      // Matte calibrated roughness per stone (bricks catch faint kiln edge highlights, ashlar matte)
      const rVal =
        spec.style === 'terracotta'
          ? Math.floor(182 + rand() * 48)
          : spec.style === 'brick'
          ? Math.floor(195 + rand() * 45)
          : Math.floor(216 + rand() * 36);
      rCtx.fillStyle = `rgb(${rVal},${rVal},${rVal})`;
      rCtx.fillRect(bx, by, bw, bh);

      // Style-specific curved & chiseled surface relief
      if (spec.style === 'terracotta') {
        // Art Deco curved vertical fluting ribs inside terracotta panels
        const ribs = 4;
        const rw = bw / ribs;
        for (let k = 0; k < ribs; k++) {
          const rx = bx + k * rw;
          const colGrad = cCtx.createLinearGradient(rx, 0, rx + rw, 0);
          colGrad.addColorStop(0, 'rgba(14, 10, 8, 0.28)');
          colGrad.addColorStop(0.28, 'rgba(255, 232, 204, 0.10)');
          colGrad.addColorStop(0.55, 'rgba(255, 238, 212, 0.14)');
          colGrad.addColorStop(1, 'rgba(14, 10, 8, 0.28)');
          cCtx.fillStyle = colGrad;
          cCtx.fillRect(rx, by + 5, rw, bh - 10);

          const flute = bCtx.createLinearGradient(rx, 0, rx + rw, 0);
          flute.addColorStop(0, 'rgb(24,24,24)');
          flute.addColorStop(0.2, 'rgb(168,168,168)');
          flute.addColorStop(0.5, 'rgb(252,252,252)');
          flute.addColorStop(0.8, 'rgb(168,168,168)');
          flute.addColorStop(1, 'rgb(24,24,24)');
          bCtx.fillStyle = flute;
          bCtx.fillRect(rx + 1, by + 5, rw - 2, bh - 10);
        }
      } else if (spec.style === 'ashlar') {
        // Broad chiseled quarry ripples & pitted stone hollows (survives mipmapping)
        for (let g = 0; g < 10; g++) {
          const gx = bx + rand() * bw;
          const gy = by + rand() * bh;
          const gr = 8 + rand() * 18;
          const high = rand() > 0.45;
          const pGrad = bCtx.createRadialGradient(gx, gy, 1, gx, gy, gr);
          pGrad.addColorStop(
            0,
            high ? 'rgba(248,248,248,0.52)' : 'rgba(20,20,20,0.58)'
          );
          pGrad.addColorStop(1, 'rgba(128,128,128,0)');
          bCtx.save();
          bCtx.beginPath();
          bCtx.rect(bx + 2, by + 2, bw - 4, bh - 4);
          bCtx.clip();
          bCtx.fillStyle = pGrad;
          bCtx.fillRect(gx - gr, gy - gr, gr * 2, gr * 2);
          bCtx.restore();
        }
        for (let g = 0; g < 16; g++) {
          const gx = bx + 3 + rand() * (bw - 8);
          const gy = by + 3 + rand() * (bh - 6);
          const gw = 3 + rand() * 8;
          cCtx.fillStyle =
            rand() > 0.5 ? 'rgba(255,248,235,0.09)' : 'rgba(20,18,16,0.14)';
          cCtx.fillRect(gx, gy, gw, 3);
          bCtx.fillStyle = rand() > 0.5 ? 'rgba(245,245,245,0.58)' : 'rgba(40,40,40,0.58)';
          bCtx.fillRect(gx, gy, gw, 3);
        }
      } else {
        // Kiln-warped brick face: bold surface bumps, pockmarks & chipped corners
        for (let g = 0; g < 6; g++) {
          const gx = bx + rand() * bw;
          const gy = by + rand() * bh;
          const gr = 8 + rand() * 16;
          const high = rand() > 0.45;
          const pGrad = bCtx.createRadialGradient(gx, gy, 1, gx, gy, gr);
          pGrad.addColorStop(
            0,
            high ? 'rgba(255,255,255,0.62)' : 'rgba(18,18,18,0.68)'
          );
          pGrad.addColorStop(1, 'rgba(128,128,128,0)');
          bCtx.save();
          bCtx.beginPath();
          bCtx.rect(bx + 2, by + 2, bw - 4, bh - 4);
          bCtx.clip();
          bCtx.fillStyle = pGrad;
          bCtx.fillRect(gx - gr, gy - gr, gr * 2, gr * 2);
          bCtx.restore();
        }
        for (let g = 0; g < 10; g++) {
          const gx = bx + 3 + rand() * (bw - 8);
          const gy = by + 3 + rand() * (bh - 6);
          const gw = 4 + rand() * 9;
          const gh = 3 + rand() * 6;
          cCtx.fillStyle =
            rand() > 0.4 ? 'rgba(14, 10, 10, 0.28)' : 'rgba(215, 165, 130, 0.11)';
          cCtx.fillRect(gx, gy, gw, gh);
          bCtx.fillStyle = rand() > 0.5 ? 'rgba(250,250,250,0.62)' : 'rgba(24,24,24,0.68)';
          bCtx.fillRect(gx, gy, gw, gh);
        }
      }

      // Deep weathered cracks & chipped stone edges
      if (rand() > 0.66) {
        cCtx.strokeStyle = 'rgba(16, 15, 18, 0.65)';
        cCtx.lineWidth = 2.2;
        cCtx.beginPath();
        const cx0 = bx + bw * (0.15 + rand() * 0.6);
        const mx = cx0 + (rand() - 0.5) * 24;
        const ex = cx0 + (rand() - 0.5) * 32;
        cCtx.moveTo(cx0, by + 2);
        cCtx.lineTo(mx, by + bh * 0.48);
        cCtx.lineTo(ex, by + bh - 2);
        cCtx.stroke();

        bCtx.strokeStyle = '#080808';
        bCtx.lineWidth = 4;
        bCtx.beginPath();
        bCtx.moveTo(cx0, by + 2);
        bCtx.lineTo(mx, by + bh * 0.48);
        bCtx.lineTo(ex, by + bh - 2);
        bCtx.stroke();
      }
    }
  }

  // Horizontal Art Deco frieze / belt course with beveled 3D molding profile
  if (spec.style === 'ashlar' || spec.style === 'terracotta') {
    const bandY = Math.floor(size * 0.48);
    cCtx.fillStyle = 'rgba(18, 16, 15, 0.28)';
    cCtx.fillRect(0, bandY, size, 14);
    cCtx.fillStyle = 'rgba(225, 210, 185, 0.14)';
    cCtx.fillRect(0, bandY + 14, size, 5);

    const trimGrad = bCtx.createLinearGradient(0, bandY - 4, 0, bandY + 20);
    trimGrad.addColorStop(0, '#282828');
    trimGrad.addColorStop(0.35, '#fafafa');
    trimGrad.addColorStop(0.7, '#d8d8d8');
    trimGrad.addColorStop(1, '#282828');
    bCtx.fillStyle = trimGrad;
    bCtx.fillRect(0, bandY - 4, size, 24);
  }

  // Multi-pass atmospheric soot, rain-drip & rust weathering streaks
  for (let i = 0; i < 64; i++) {
    const sx = rand() * size;
    const sw = 10 + rand() * 52;
    const sh = size * (0.25 + rand() * 0.75);
    const sy = rand() * (size - sh * 0.4);
    const grad = cCtx.createLinearGradient(sx, sy, sx, sy + sh);
    const alpha = spec.sootStrength * (0.16 + rand() * 0.34);
    const isRust = rand() > 0.82;
    grad.addColorStop(
      0,
      isRust ? `rgba(62, 32, 20, ${alpha * 0.9})` : `rgba(12, 13, 17, ${alpha})`
    );
    grad.addColorStop(1, 'rgba(12, 13, 17, 0)');
    cCtx.fillStyle = grad;
    cCtx.fillRect(sx, sy, sw, sh);

    const rGrad = rCtx.createLinearGradient(sx, sy, sx, sy + sh);
    rGrad.addColorStop(0, 'rgba(250, 250, 250, 0.45)');
    rGrad.addColorStop(1, 'rgba(250, 250, 250, 0)');
    rCtx.fillStyle = rGrad;
    rCtx.fillRect(sx, sy, sw, sh);
  }

  return {
    map: configureColorTexture(cCanvas, maxAniso, spec.repeatX, spec.repeatY),
    bumpMap: configureDataTexture(bCanvas, maxAniso, spec.repeatX, spec.repeatY),
    roughnessMap: configureDataTexture(rCanvas, maxAniso, spec.repeatX, spec.repeatY),
  };
}

function buildTarPaperRoofTextures(maxAniso: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const size = 1024;
  const [cCanvas, cCtx] = makeCanvas(size, size);
  const [bCanvas, bCtx] = makeCanvas(size, size);
  const [rCanvas, rCtx] = makeCanvas(size, size);

  // Dark weathered bitumen & slate-granule base
  cCtx.fillStyle = '#1b1c1f';
  cCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#787878';
  bCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#e8e8e8';
  rCtx.fillRect(0, 0, size, size);

  let s = 7919;
  const rand = () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };

  // Overlapping rolled tar-paper courses (8 strips across tile)
  const strips = 8;
  const stripH = size / strips;
  for (let i = 0; i < strips; i++) {
    const sy = i * stripH;
    const toneShift = Math.floor((rand() - 0.5) * 10);
    const warmShift = Math.floor((rand() - 0.5) * 4);
    const cr = 27 + toneShift + warmShift;
    const cg = 28 + toneShift;
    const cb = 31 + toneShift - warmShift;
    cCtx.fillStyle = `rgb(${cr},${cg},${cb})`;
    cCtx.fillRect(0, sy, size, stripH);

    // Subtle felt roll gradient (overlapping upper edge thicker/higher than lower tuck)
    const bGrad = bCtx.createLinearGradient(0, sy, 0, sy + stripH);
    bGrad.addColorStop(0, '#444444');
    bGrad.addColorStop(0.06, '#b4b4b4');
    bGrad.addColorStop(0.55, '#8c8c8c');
    bGrad.addColorStop(0.94, '#d8d8d8');
    bGrad.addColorStop(1, '#262626');
    bCtx.fillStyle = bGrad;
    bCtx.fillRect(0, sy, size, stripH);

    // Matte mineral-granule roughness per strip
    const rv = Math.floor(218 + rand() * 26);
    rCtx.fillStyle = `rgb(${rv},${rv},${rv})`;
    rCtx.fillRect(0, sy, size, stripH);

    // Longitudinal asphalt fiber streaks along roll
    for (let k = 0; k < 22; k++) {
      const fy = sy + 6 + rand() * (stripH - 12);
      const fw = 120 + rand() * 420;
      const fx = rand() * size;
      cCtx.fillStyle =
        rand() > 0.5 ? 'rgba(48, 49, 52, 0.14)' : 'rgba(10, 11, 13, 0.18)';
      cCtx.fillRect(fx, fy, fw, 2 + rand() * 3);
      if (fx + fw > size) {
        cCtx.fillRect(fx - size, fy, fw, 2 + rand() * 3);
      }
    }

    // Staggered vertical butt-lap joints inside each roll course
    const jointCount = 2;
    const jOff = ((i * 0.37) % 1) * (size / jointCount);
    for (let j = 0; j < jointCount; j++) {
      const jx = (j * (size / jointCount) + jOff) % size;
      cCtx.fillStyle = 'rgba(8, 9, 11, 0.78)';
      cCtx.fillRect(jx - 5, sy, 10, stripH);
      bCtx.fillStyle = '#d4d4d4';
      bCtx.fillRect(jx - 3, sy, 5, stripH);
      bCtx.fillStyle = '#222222';
      bCtx.fillRect(jx + 2, sy, 4, stripH);
      rCtx.fillStyle = 'rgb(112,112,112)';
      rCtx.fillRect(jx - 6, sy, 12, stripH);
    }

    // Mopped black bitumen lap seam bead along course edge
    cCtx.fillStyle = 'rgba(7, 8, 10, 0.86)';
    cCtx.fillRect(0, sy + stripH - 7, size, 9);
    if (i === 0) {
      cCtx.fillRect(0, 0, size, 3);
    }
    bCtx.fillStyle = '#eaeaea';
    bCtx.fillRect(0, sy + stripH - 5, size, 4);
    bCtx.fillStyle = '#181818';
    bCtx.fillRect(0, sy + stripH - 1, size, 2);

    // Slightly tackier bitumen sheen along tarred seams
    rCtx.fillStyle = 'rgb(104,104,104)';
    rCtx.fillRect(0, sy + stripH - 8, size, 10);
    for (let b = 0; b < 32; b++) {
      const bx = rand() * size;
      const bw = 12 + rand() * 36;
      const bh = 4 + rand() * 8;
      cCtx.fillStyle = 'rgba(6, 7, 9, 0.52)';
      cCtx.fillRect(bx, sy + stripH - bh * 0.5, bw, bh);
      rCtx.fillStyle = 'rgba(92, 92, 92, 0.65)';
      rCtx.fillRect(bx, sy + stripH - bh * 0.5, bw, bh);
    }
  }

  // Embedded crushed slate / mineral granules across the roofing membrane
  for (let i = 0; i < 4800; i++) {
    const gx = rand() * size;
    const gy = rand() * size;
    const gs = 2 + rand() * 3.5;
    const gv = 18 + Math.floor(rand() * 34);
    cCtx.fillStyle = `rgb(${gv},${gv + 1},${gv + 3})`;
    cCtx.fillRect(gx, gy, gs, gs);

    const bv = 64 + Math.floor(rand() * 145);
    bCtx.fillStyle = `rgb(${bv},${bv},${bv})`;
    bCtx.fillRect(gx, gy, gs, gs);
  }

  // Mopped tar repair patches & weathered rooftop puddles/stains
  for (let p = 0; p < 6; p++) {
    const px = rand() * (size - 160);
    const py = rand() * (size - 120);
    const pw = 64 + rand() * 110;
    const ph = 42 + rand() * 82;
    cCtx.fillStyle = 'rgba(10, 11, 13, 0.52)';
    cCtx.fillRect(px, py, pw, ph);
    cCtx.strokeStyle = 'rgba(5, 6, 8, 0.72)';
    cCtx.lineWidth = 4;
    cCtx.strokeRect(px, py, pw, ph);

    bCtx.fillStyle = 'rgba(195, 195, 195, 0.35)';
    bCtx.fillRect(px, py, pw, ph);
    rCtx.fillStyle = 'rgba(108, 108, 108, 0.65)';
    rCtx.fillRect(px, py, pw, ph);
  }

  for (let w = 0; w < 12; w++) {
    const wx = rand() * size;
    const wy = rand() * size;
    const wr = 36 + rand() * 78;
    const wg = cCtx.createRadialGradient(wx, wy, 4, wx, wy, wr);
    wg.addColorStop(0, 'rgba(42, 40, 38, 0.24)');
    wg.addColorStop(0.75, 'rgba(14, 15, 18, 0.22)');
    wg.addColorStop(1, 'rgba(20, 21, 24, 0)');
    cCtx.fillStyle = wg;
    cCtx.fillRect(wx - wr, wy - wr, wr * 2, wr * 2);
  }

  return {
    map: configureColorTexture(cCanvas, maxAniso, 1, 1),
    bumpMap: configureDataTexture(bCanvas, maxAniso, 1, 1),
    roughnessMap: configureDataTexture(rCanvas, maxAniso, 1, 1),
  };
}

function buildWindowTextures(maxAniso: number): {
  darkMap: THREE.CanvasTexture;
  litMap: THREE.CanvasTexture;
  litEmissive: THREE.CanvasTexture;
  sashBump: THREE.CanvasTexture;
  boardedMap: THREE.CanvasTexture;
  boardedBump: THREE.CanvasTexture;
} {
  const size = 512;

  // Shared sash frame bump map (recessed glass panes vs raised mullions/frames)
  const [sbCanvas, sbCtx] = makeCanvas(size, size);
  sbCtx.fillStyle = '#383838';
  sbCtx.fillRect(0, 0, size, size);

  // 1. Dark / Cracked 1930s Sash Window
  const [dCanvas, dCtx] = makeCanvas(size, size);
  dCtx.fillStyle = '#0e131b';
  dCtx.fillRect(0, 0, size, size);

  // Diagonal sky reflection gradient across glass panes
  const refl = dCtx.createLinearGradient(0, 0, size, size);
  refl.addColorStop(0, 'rgba(72, 92, 120, 0.28)');
  refl.addColorStop(0.45, 'rgba(28, 36, 48, 0.08)');
  refl.addColorStop(1, 'rgba(8, 10, 14, 0.45)');
  dCtx.fillStyle = refl;
  dCtx.fillRect(0, 0, size, size);

  // Grime vignette inside panes
  const vig = dCtx.createRadialGradient(size / 2, size / 2, size * 0.18, size / 2, size / 2, size * 0.65);
  vig.addColorStop(0, 'rgba(0,0,0,0)');
  vig.addColorStop(1, 'rgba(8,9,12,0.55)');
  dCtx.fillStyle = vig;
  dCtx.fillRect(0, 0, size, size);

  // Heavy outer frame + 6-pane Art Deco sash mullions
  const drawMullions = (ctx: CanvasRenderingContext2D, frameColor: string) => {
    ctx.fillStyle = frameColor;
    ctx.fillRect(0, 0, size, 26);
    ctx.fillRect(0, size - 28, size, 28);
    ctx.fillRect(0, 0, 24, size);
    ctx.fillRect(size - 24, 0, 24, size);
    // Horizontal meeting rail + upper/lower sash bars
    ctx.fillRect(0, size * 0.48, size, 18);
    ctx.fillRect(0, size * 0.24, size, 10);
    ctx.fillRect(0, size * 0.74, size, 10);
    // Vertical center mullion
    ctx.fillRect(size * 0.5 - 6, 0, 12, size);
  };
  drawMullions(dCtx, '#242322');
  drawMullions(sbCtx, '#ebebeb');

  // Hairline glass crack in lower pane
  dCtx.strokeStyle = 'rgba(180, 195, 215, 0.35)';
  dCtx.lineWidth = 1.5;
  dCtx.beginPath();
  dCtx.moveTo(75, 390);
  dCtx.lineTo(145, 330);
  dCtx.lineTo(190, 355);
  dCtx.stroke();

  sbCtx.strokeStyle = '#181818';
  sbCtx.lineWidth = 2;
  sbCtx.beginPath();
  sbCtx.moveTo(75, 390);
  sbCtx.lineTo(145, 330);
  sbCtx.lineTo(190, 355);
  sbCtx.stroke();

  // 2. Warm Amber Lit Hotel Window (with venetian blinds & curtain silhouettes)
  const [lCanvas, lCtx] = makeCanvas(size, size);
  const warmGrad = lCtx.createRadialGradient(size * 0.5, size * 0.48, 25, size * 0.5, size * 0.5, size * 0.62);
  warmGrad.addColorStop(0, '#ffd691');
  warmGrad.addColorStop(0.65, '#c97c32');
  warmGrad.addColorStop(1, '#5e3214');
  lCtx.fillStyle = warmGrad;
  lCtx.fillRect(0, 0, size, size);

  // Venetian blind slats in upper half
  lCtx.fillStyle = 'rgba(42, 22, 10, 0.38)';
  for (let y = 32; y < size * 0.48; y += 16) {
    lCtx.fillRect(24, y, size - 48, 6);
  }
  // Draped side curtains
  lCtx.fillStyle = 'rgba(34, 16, 12, 0.58)';
  lCtx.fillRect(24, 24, 52, size - 52);
  lCtx.fillRect(size - 76, 24, 52, size - 52);
  drawMullions(lCtx, '#1d1917');

  // 3. Boarded-up Timber Planks Window
  const [bCanvas, bCtx] = makeCanvas(size, size);
  const [bbCanvas, bbCtx] = makeCanvas(size, size);
  bCtx.drawImage(dCanvas, 0, 0);
  bbCtx.drawImage(sbCanvas, 0, 0);

  const planks = [
    { x: 20, y: 90, w: 472, h: 66, angle: -0.07, col: '#5c4632' },
    { x: 16, y: 205, w: 480, h: 72, angle: 0.11, col: '#4e3b2a' },
    { x: 24, y: 340, w: 468, h: 68, angle: -0.04, col: '#634c37' },
    { x: 110, y: 40, w: 62, h: 430, angle: 0.24, col: '#473627' },
  ];
  planks.forEach((p) => {
    bCtx.save();
    bCtx.translate(p.x + p.w / 2, p.y + p.h / 2);
    bCtx.rotate(p.angle);
    bCtx.fillStyle = p.col;
    bCtx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
    bCtx.strokeStyle = 'rgba(18,14,10,0.75)';
    bCtx.lineWidth = 3;
    bCtx.strokeRect(-p.w / 2, -p.h / 2, p.w, p.h);
    // Wood grain lines
    bCtx.strokeStyle = 'rgba(28, 20, 14, 0.35)';
    bCtx.lineWidth = 1.5;
    for (let g = -p.h / 2 + 10; g < p.h / 2 - 8; g += 11) {
      bCtx.beginPath();
      bCtx.moveTo(-p.w / 2 + 6, g);
      bCtx.lineTo(p.w / 2 - 6, g + 2);
      bCtx.stroke();
    }
    bCtx.restore();

    bbCtx.save();
    bbCtx.translate(p.x + p.w / 2, p.y + p.h / 2);
    bbCtx.rotate(p.angle);
    bbCtx.fillStyle = '#e0e0e0';
    bbCtx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
    bbCtx.strokeStyle = '#6e6e6e';
    bbCtx.lineWidth = 2;
    for (let g = -p.h / 2 + 10; g < p.h / 2 - 8; g += 11) {
      bbCtx.beginPath();
      bbCtx.moveTo(-p.w / 2 + 6, g);
      bbCtx.lineTo(p.w / 2 - 6, g + 2);
      bbCtx.stroke();
    }
    bbCtx.restore();
  });

  return {
    darkMap: configureColorTexture(dCanvas, maxAniso, 1, 1),
    litMap: configureColorTexture(lCanvas, maxAniso, 1, 1),
    litEmissive: configureColorTexture(lCanvas, maxAniso, 1, 1),
    sashBump: configureDataTexture(sbCanvas, maxAniso, 1, 1),
    boardedMap: configureColorTexture(bCanvas, maxAniso, 1, 1),
    boardedBump: configureDataTexture(bbCanvas, maxAniso, 1, 1),
  };
}

function buildAsphaltTextures(maxAniso: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const size = 1024;
  const [cCanvas, cCtx] = makeCanvas(size, size);
  const [bCanvas, bCtx] = makeCanvas(size, size);
  const [rCanvas, rCtx] = makeCanvas(size, size);

  cCtx.fillStyle = '#1c1f24';
  cCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#7e7e7e';
  bCtx.fillRect(0, 0, size, size);
  // Matte dry tar aggregate (high roughness so streets don't look like plastic)
  rCtx.fillStyle = '#ececec';
  rCtx.fillRect(0, 0, size, size);

  let s = 4201;
  const rand = () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };

  // Macro roadbed undulations & worn patches (preserves bump curvature over distance)
  for (let i = 0; i < 65; i++) {
    const ux = rand() * size;
    const uy = rand() * size;
    const ur = 36 + rand() * 88;
    const high = rand() > 0.5;
    const bg = bCtx.createRadialGradient(ux, uy, 4, ux, uy, ur);
    bg.addColorStop(0, high ? 'rgba(218,218,218,0.48)' : 'rgba(32,32,32,0.52)');
    bg.addColorStop(1, 'rgba(128,128,128,0)');
    bCtx.fillStyle = bg;
    bCtx.fillRect(ux - ur, uy - ur, ur * 2, ur * 2);

    const cg = cCtx.createRadialGradient(ux, uy, 4, ux, uy, ur);
    cg.addColorStop(0, high ? 'rgba(54,58,64,0.22)' : 'rgba(12,14,18,0.28)');
    cg.addColorStop(1, 'rgba(28,31,36,0)');
    cCtx.fillStyle = cg;
    cCtx.fillRect(ux - ur, uy - ur, ur * 2, ur * 2);
  }

  // Coarse & medium aggregate gravel stones
  for (let i = 0; i < 4200; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const sz = 3 + rand() * 5;
    const v = 22 + Math.floor(rand() * 38);
    cCtx.fillStyle = `rgb(${v},${v + 2},${v + 4})`;
    cCtx.fillRect(x, y, sz, sz);

    const bv = 70 + Math.floor(rand() * 145);
    bCtx.fillStyle = `rgb(${bv},${bv},${bv})`;
    bCtx.fillRect(x, y, sz, sz);
  }

  // Deep beveled road cracks
  for (let i = 0; i < 24; i++) {
    let cx = rand() * size;
    let cy = rand() * size;
    cCtx.strokeStyle = 'rgba(10, 12, 16, 0.88)';
    cCtx.lineWidth = 2.6;
    bCtx.strokeStyle = '#141414';
    bCtx.lineWidth = 5;
    cCtx.beginPath();
    bCtx.beginPath();
    cCtx.moveTo(cx, cy);
    bCtx.moveTo(cx, cy);
    for (let step = 0; step < 7; step++) {
      cx += (rand() - 0.5) * 84;
      cy += (rand() - 0.5) * 84;
      cCtx.lineTo(cx, cy);
      bCtx.lineTo(cx, cy);
    }
    cCtx.stroke();
    bCtx.stroke();
  }

  // Localized damp puddles with bumpy ripple rings (never flat mirror circles)
  for (let i = 0; i < 6; i++) {
    const px = rand() * size;
    const py = rand() * size;
    const pr = 28 + rand() * 44;
    const g = cCtx.createRadialGradient(px, py, 6, px, py, pr);
    g.addColorStop(0, 'rgba(8, 10, 14, 0.58)');
    g.addColorStop(1, 'rgba(8, 10, 14, 0)');
    cCtx.fillStyle = g;
    cCtx.fillRect(px - pr, py - pr, pr * 2, pr * 2);

    const rg = rCtx.createRadialGradient(px, py, 4, px, py, pr);
    rg.addColorStop(0, 'rgba(72, 72, 72, 0.9)');
    rg.addColorStop(0.6, 'rgba(135, 135, 135, 0.55)');
    rg.addColorStop(1, 'rgba(235, 235, 235, 0)');
    rCtx.fillStyle = rg;
    rCtx.fillRect(px - pr, py - pr, pr * 2, pr * 2);

    // Subtle puddle depression rim & grit breaking up reflection
    const bg = bCtx.createRadialGradient(px, py, pr * 0.35, px, py, pr);
    bg.addColorStop(0, 'rgba(92,92,92,0.35)');
    bg.addColorStop(0.8, 'rgba(170,170,170,0.35)');
    bg.addColorStop(1, 'rgba(128,128,128,0)');
    bCtx.fillStyle = bg;
    bCtx.fillRect(px - pr, py - pr, pr * 2, pr * 2);
  }

  return {
    map: configureColorTexture(cCanvas, maxAniso, 14, 14),
    bumpMap: configureDataTexture(bCanvas, maxAniso, 14, 14),
    roughnessMap: configureDataTexture(rCanvas, maxAniso, 14, 14),
  };
}

function buildMarbleTexture(maxAniso: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const size = 512;
  const [canvas, ctx] = makeCanvas(size, size);
  const [bCanvas, bCtx] = makeCanvas(size, size);
  const [rCanvas, rCtx] = makeCanvas(size, size);
  const tiles = 4;
  const tSize = size / tiles;

  bCtx.fillStyle = '#000000';
  bCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#f2f2f2'; // matte grout seams
  rCtx.fillRect(0, 0, size, size);

  let s = 9001;
  const rand = () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };

  for (let y = 0; y < tiles; y++) {
    for (let x = 0; x < tiles; x++) {
      const light = (x + y) % 2 === 0;
      const tx = x * tSize;
      const ty = y * tSize;
      ctx.fillStyle = light ? '#b8afa0' : '#262930';
      ctx.fillRect(tx, ty, tSize, tSize);

      // Bold beveled marble tile cushion + per-slab height variation
      const slabCenter = Math.floor(205 + rand() * 48);
      const slabRim = Math.floor(slabCenter * 0.25);
      bCtx.fillStyle = `rgb(${slabRim},${slabRim},${slabRim})`;
      bCtx.fillRect(tx + 4, ty + 4, tSize - 8, tSize - 8);
      const tilt = bCtx.createRadialGradient(
        tx + tSize * (0.4 + rand() * 0.2),
        ty + tSize * (0.4 + rand() * 0.2),
        tSize * 0.1,
        tx + tSize * 0.5,
        ty + tSize * 0.5,
        tSize * 0.62
      );
      tilt.addColorStop(0, `rgb(${slabCenter},${slabCenter},${slabCenter})`);
      tilt.addColorStop(0.7, `rgb(${slabCenter - 36},${slabCenter - 36},${slabCenter - 36})`);
      tilt.addColorStop(1, `rgb(${slabRim},${slabRim},${slabRim})`);
      bCtx.fillStyle = tilt;
      bCtx.fillRect(tx + 8, ty + 8, tSize - 16, tSize - 16);

      // Honed satin-matte marble roughness (not a flat mirror sheet)
      const rv = light ? Math.floor(138 + rand() * 32) : Math.floor(118 + rand() * 34);
      rCtx.fillStyle = `rgb(${rv},${rv},${rv})`;
      rCtx.fillRect(tx + 4, ty + 4, tSize - 8, tSize - 8);

      ctx.strokeStyle = light ? 'rgba(90,82,74,0.32)' : 'rgba(180,170,155,0.2)';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      const vy0 = ty + rand() * tSize;
      const vy1 = ty + rand() * tSize;
      const vy2 = ty + rand() * tSize;
      const vy3 = ty + rand() * tSize;
      ctx.moveTo(tx, vy0);
      ctx.bezierCurveTo(
        tx + tSize * 0.3,
        vy1,
        tx + tSize * 0.7,
        vy2,
        tx + tSize,
        vy3
      );
      ctx.stroke();

      // Deep carved stone vein fissure in bump + rougher crack line
      bCtx.strokeStyle = '#1a1a1a';
      bCtx.lineWidth = 4;
      bCtx.beginPath();
      bCtx.moveTo(tx, vy0);
      bCtx.bezierCurveTo(
        tx + tSize * 0.3,
        vy1,
        tx + tSize * 0.7,
        vy2,
        tx + tSize,
        vy3
      );
      bCtx.stroke();

      rCtx.strokeStyle = '#dcdcdc';
      rCtx.lineWidth = 3;
      rCtx.beginPath();
      rCtx.moveTo(tx, vy0);
      rCtx.bezierCurveTo(
        tx + tSize * 0.3,
        vy1,
        tx + tSize * 0.7,
        vy2,
        tx + tSize,
        vy3
      );
      rCtx.stroke();

      ctx.strokeStyle = 'rgba(14, 14, 16, 0.78)';
      ctx.lineWidth = 5;
      ctx.strokeRect(tx, ty, tSize, tSize);

      bCtx.strokeStyle = '#000000';
      bCtx.lineWidth = 8;
      bCtx.strokeRect(tx, ty, tSize, tSize);
    }
  }

  for (let i = 0; i < 36; i++) {
    const px = rand() * size;
    const py = rand() * size;
    const r = 14 + rand() * 32;
    const g = ctx.createRadialGradient(px, py, 2, px, py, r);
    g.addColorStop(0, 'rgba(62, 58, 52, 0.28)');
    g.addColorStop(1, 'rgba(62, 58, 52, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(px - r, py - r, r * 2, r * 2);

    const bg = bCtx.createRadialGradient(px, py, 2, px, py, r);
    bg.addColorStop(0, 'rgba(60, 60, 60, 0.35)');
    bg.addColorStop(1, 'rgba(128, 128, 128, 0)');
    bCtx.fillStyle = bg;
    bCtx.fillRect(px - r, py - r, r * 2, r * 2);

    const rg = rCtx.createRadialGradient(px, py, 2, px, py, r);
    rg.addColorStop(0, 'rgba(220, 220, 220, 0.6)');
    rg.addColorStop(1, 'rgba(220, 220, 220, 0)');
    rCtx.fillStyle = rg;
    rCtx.fillRect(px - r, py - r, r * 2, r * 2);
  }

  return {
    map: configureColorTexture(canvas, maxAniso, 6, 6),
    bumpMap: configureDataTexture(bCanvas, maxAniso, 6, 6),
    roughnessMap: configureDataTexture(rCanvas, maxAniso, 6, 6),
  };
}

function buildZeppelinHullTexture(maxAniso: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  emissiveMap: THREE.CanvasTexture;
} {
  const size = 512;
  const [cCanvas, cCtx] = makeCanvas(size, size);
  const [bCanvas, bCtx] = makeCanvas(size, size);
  const [eCanvas, eCtx] = makeCanvas(size, size);

  cCtx.fillStyle = '#8d9399';
  cCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#686868';
  bCtx.fillRect(0, 0, size, size);

  eCtx.fillStyle = '#14171c';
  eCtx.fillRect(0, 0, size, size);
  const flood = eCtx.createRadialGradient(
    size * 0.5,
    size * 0.56,
    24,
    size * 0.5,
    size * 0.56,
    size * 0.52
  );
  flood.addColorStop(0, '#ffd494');
  flood.addColorStop(0.55, '#8c693e');
  flood.addColorStop(1, '#262930');
  eCtx.fillStyle = flood;
  eCtx.fillRect(0, 0, size, size);

  const rings = 16;
  const longers = 18;
  const ringH = size / rings;
  const longW = size / longers;

  // Billowing doped-canvas panels bowed gently between aluminum girders & ribs
  for (let j = 0; j < longers; j++) {
    const x = j * longW;
    const lg = bCtx.createLinearGradient(x, 0, x + longW, 0);
    lg.addColorStop(0, '#c8c8c8');
    lg.addColorStop(0.18, '#666666');
    lg.addColorStop(0.5, '#969696');
    lg.addColorStop(0.82, '#666666');
    lg.addColorStop(1, '#c8c8c8');
    bCtx.fillStyle = lg;
    bCtx.fillRect(x, 0, longW, size);
  }

  for (let i = 0; i < rings; i++) {
    const y = i * ringH;
    const rg = bCtx.createLinearGradient(0, y, 0, y + ringH);
    rg.addColorStop(0, 'rgba(248,248,248,0.85)');
    rg.addColorStop(0.15, 'rgba(70,70,70,0.45)');
    rg.addColorStop(0.5, 'rgba(180,180,180,0.28)');
    rg.addColorStop(0.85, 'rgba(70,70,70,0.45)');
    rg.addColorStop(1, 'rgba(248,248,248,0.85)');
    bCtx.fillStyle = rg;
    bCtx.fillRect(0, y, size, ringH);

    cCtx.fillStyle = 'rgba(28, 32, 38, 0.36)';
    cCtx.fillRect(0, y, size, 3);
    eCtx.fillStyle = 'rgba(10, 12, 16, 0.45)';
    eCtx.fillRect(0, y, size, 3);
  }
  for (let j = 0; j < longers; j++) {
    const x = j * longW;
    cCtx.fillStyle = 'rgba(22, 26, 32, 0.28)';
    cCtx.fillRect(x, 0, 2, size);
  }

  cCtx.fillStyle = 'rgba(156, 56, 44, 0.85)';
  cCtx.fillRect(0, size * 0.45, size, size * 0.06);
  cCtx.fillStyle = 'rgba(214, 168, 92, 0.82)';
  cCtx.fillRect(0, size * 0.435, size, size * 0.012);
  cCtx.fillRect(0, size * 0.515, size, size * 0.012);

  return {
    map: configureColorTexture(cCanvas, maxAniso, 1, 1),
    bumpMap: configureDataTexture(bCanvas, maxAniso, 1, 1),
    emissiveMap: configureColorTexture(eCanvas, maxAniso, 1, 1),
  };
}

function buildSidewalkTexture(maxAniso: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const size = 1024;
  const [cCanvas, cCtx] = makeCanvas(size, size);
  const [bCanvas, bCtx] = makeCanvas(size, size);
  const [rCanvas, rCtx] = makeCanvas(size, size);

  cCtx.fillStyle = '#3d3b37';
  cCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#121212';
  bCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#f4f4f4';
  rCtx.fillRect(0, 0, size, size);

  const grid = 6;
  const step = size / grid;
  let s = 707;
  const rand = () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };

  for (let y = 0; y < grid; y++) {
    for (let x = 0; x < grid; x++) {
      const sx = x * step + 5;
      const sy = y * step + 5;
      const sw = step - 10;
      const sh = step - 10;

      const shade = 68 + Math.floor(rand() * 24);
      cCtx.fillStyle = `rgb(${shade}, ${shade - 2}, ${shade - 6})`;
      cCtx.fillRect(sx, sy, sw, sh);

      // Slab outer chamfer + gently tilted/cambered stone crown
      const bv = 175 + Math.floor(rand() * 38);
      const rim = Math.floor(bv * 0.45);
      bCtx.fillStyle = `rgb(${rim},${rim},${rim})`;
      bCtx.fillRect(sx, sy, sw, sh);

      const cx = sx + sw * (0.3 + rand() * 0.4);
      const cy = sy + sh * (0.3 + rand() * 0.4);
      const slabGrad = bCtx.createRadialGradient(cx, cy, 10, cx, cy, sw * 0.72);
      slabGrad.addColorStop(0, `rgb(${Math.min(244, bv + 28)},${Math.min(244, bv + 28)},${Math.min(244, bv + 28)})`);
      slabGrad.addColorStop(0.75, `rgb(${bv},${bv},${bv})`);
      slabGrad.addColorStop(1, `rgb(${rim + 12},${rim + 12},${rim + 12})`);
      bCtx.fillStyle = slabGrad;
      bCtx.fillRect(sx + 6, sy + 6, sw - 12, sh - 12);

      // Matte mineral concrete roughness
      const rv = Math.floor(214 + rand() * 34);
      rCtx.fillStyle = `rgb(${rv},${rv},${rv})`;
      rCtx.fillRect(sx, sy, sw, sh);

      // Pitted concrete erosion hollows & coarse aggregate flecks
      for (let g = 0; g < 16; g++) {
        const fx = sx + 8 + rand() * (sw - 16);
        const fy = sy + 8 + rand() * (sh - 16);
        const fr = 6 + rand() * 14;
        const pGrad = bCtx.createRadialGradient(fx, fy, 1, fx, fy, fr);
        pGrad.addColorStop(0, rand() > 0.45 ? 'rgba(38,38,38,0.55)' : 'rgba(235,235,235,0.4)');
        pGrad.addColorStop(1, 'rgba(128,128,128,0)');
        bCtx.fillStyle = pGrad;
        bCtx.fillRect(fx - fr, fy - fr, fr * 2, fr * 2);
      }

      for (let g = 0; g < 26; g++) {
        const fx = sx + 6 + rand() * (sw - 14);
        const fy = sy + 6 + rand() * (sh - 14);
        cCtx.fillStyle = rand() > 0.5 ? 'rgba(255,250,240,0.09)' : 'rgba(12,12,14,0.16)';
        cCtx.fillRect(fx, fy, 4, 4);
      }

      if (rand() > 0.52) {
        const y0 = y * step + rand() * step;
        const y1 = y * step + rand() * step;
        cCtx.strokeStyle = 'rgba(18, 18, 20, 0.58)';
        cCtx.lineWidth = 2.4;
        cCtx.beginPath();
        cCtx.moveTo(x * step + 6, y0);
        cCtx.lineTo(x * step + step - 6, y1);
        cCtx.stroke();

        bCtx.strokeStyle = '#141414';
        bCtx.lineWidth = 4;
        bCtx.beginPath();
        bCtx.moveTo(x * step + 6, y0);
        bCtx.lineTo(x * step + step - 6, y1);
        bCtx.stroke();
      }
    }
  }
  return {
    map: configureColorTexture(cCanvas, maxAniso, 8, 8),
    bumpMap: configureDataTexture(bCanvas, maxAniso, 8, 8),
    roughnessMap: configureDataTexture(rCanvas, maxAniso, 8, 8),
  };
}

function buildSubwayTileTextures(maxAniso: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const size = 1024;
  const [cCanvas, cCtx] = makeCanvas(size, size);
  const [bCanvas, bCtx] = makeCanvas(size, size);
  const [rCanvas, rCtx] = makeCanvas(size, size);

  // Dark grout base
  cCtx.fillStyle = '#252826';
  cCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#000000';
  bCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#ededed';
  rCtx.fillRect(0, 0, size, size);

  const cols = 8;
  const rows = 16;
  const cw = size / cols;
  const ch = size / rows;

  let s = 31337;
  const rand = () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };

  const drawPillowedTileBump = (
    x: number,
    y: number,
    w: number,
    h: number,
    peak: number
  ) => {
    const rim = Math.floor(peak * 0.12);
    bCtx.fillStyle = `rgb(${rim},${rim},${rim})`;
    bCtx.fillRect(x, y, w, h);

    // Dual-axis convex cushion pillow so both horizontal & vertical tile seams catch dramatic light
    const gx = bCtx.createLinearGradient(x, 0, x + w, 0);
    gx.addColorStop(0, `rgb(${rim},${rim},${rim})`);
    gx.addColorStop(0.14, `rgb(${Math.floor(peak * 0.78)},${Math.floor(peak * 0.78)},${Math.floor(peak * 0.78)})`);
    gx.addColorStop(0.5, `rgb(${peak},${peak},${peak})`);
    gx.addColorStop(0.86, `rgb(${Math.floor(peak * 0.78)},${Math.floor(peak * 0.78)},${Math.floor(peak * 0.78)})`);
    gx.addColorStop(1, `rgb(${rim},${rim},${rim})`);
    bCtx.fillStyle = gx;
    bCtx.fillRect(x + 2, y + 2, w - 4, h - 4);

    const gy = bCtx.createLinearGradient(0, y, 0, y + h);
    gy.addColorStop(0, 'rgba(18,18,18,0.78)');
    gy.addColorStop(0.18, 'rgba(255,255,255,0.22)');
    gy.addColorStop(0.5, 'rgba(255,255,255,0.34)');
    gy.addColorStop(0.82, 'rgba(255,255,255,0.22)');
    gy.addColorStop(1, 'rgba(18,18,18,0.78)');
    bCtx.fillStyle = gy;
    bCtx.fillRect(x + 2, y + 2, w - 4, h - 4);
  };

  for (let r = 0; r < rows; r++) {
    const isBandRow = r === 2 || r === 3;
    const isAccentRow = r === 1 || r === 4;
    const stagger = (r % 2) * (cw * 0.5);

    for (let c = -1; c <= cols; c++) {
      const tx = c * cw + stagger + 4;
      const ty = r * ch + 4;
      const tw = cw - 8;
      const th = ch - 8;

      if (isBandRow) {
        // Emerald green & gold mosaic border band
        const subCols = 4;
        const sw = tw / subCols;
        for (let k = 0; k < subCols; k++) {
          const isGold = (r + k) % 3 === 0 && (c + k) % 2 === 0;
          cCtx.fillStyle = isGold ? '#9d7c3e' : rand() > 0.3 ? '#265c47' : '#1b4736';
          cCtx.fillRect(tx + k * sw + 1, ty + 1, sw - 2, th - 2);
          drawPillowedTileBump(tx + k * sw + 1, ty + 1, sw - 2, th - 2, Math.floor(215 + rand() * 38));
        }
      } else if (isAccentRow) {
        cCtx.fillStyle = '#234a3a';
        cCtx.fillRect(tx, ty, tw, th);
        drawPillowedTileBump(tx, ty, tw, th, Math.floor(225 + rand() * 28));
      } else {
        // Glazed cream/ivory ceramic NYC subway tile
        const v = 188 + Math.floor(rand() * 24);
        cCtx.fillStyle = `rgb(${v}, ${v - 4}, ${v - 12})`;
        cCtx.fillRect(tx, ty, tw, th);

        cCtx.fillStyle = 'rgba(255, 252, 244, 0.32)';
        cCtx.fillRect(tx, ty, tw, 4);
        cCtx.fillStyle = 'rgba(20, 22, 20, 0.25)';
        cCtx.fillRect(tx, ty + th - 4, tw, 4);

        drawPillowedTileBump(tx, ty, tw, th, Math.floor(215 + rand() * 40));
      }

      // Aged ceramic glaze roughness (satin sheen, not pure chrome mirror)
      const rv = Math.floor(92 + rand() * 44);
      rCtx.fillStyle = `rgb(${rv}, ${rv}, ${rv})`;
      rCtx.fillRect(tx, ty, tw, th);
    }
  }

  // Subterranean mineral streaks & grime near base
  for (let i = 0; i < 48; i++) {
    const sx = rand() * size;
    const sw = 14 + rand() * 38;
    const grad = cCtx.createLinearGradient(sx, 0, sx, size);
    const a = 0.08 + rand() * 0.2;
    grad.addColorStop(0, `rgba(28, 30, 26, ${a})`);
    grad.addColorStop(0.6, `rgba(28, 30, 26, ${a * 0.35})`);
    grad.addColorStop(1, `rgba(18, 18, 16, ${a * 1.15})`);
    cCtx.fillStyle = grad;
    cCtx.fillRect(sx, 0, sw, size);

    const rg = rCtx.createLinearGradient(sx, 0, sx, size);
    rg.addColorStop(0, 'rgba(210, 210, 210, 0.22)');
    rg.addColorStop(1, 'rgba(225, 225, 225, 0.45)');
    rCtx.fillStyle = rg;
    rCtx.fillRect(sx, 0, sw, size);
  }

  return {
    map: configureColorTexture(cCanvas, maxAniso, 4, 1),
    bumpMap: configureDataTexture(bCanvas, maxAniso, 4, 1),
    roughnessMap: configureDataTexture(rCanvas, maxAniso, 4, 1),
  };
}

function buildSubwayFloorTexture(maxAniso: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const size = 512;
  const [cCanvas, cCtx] = makeCanvas(size, size);
  const [bCanvas, bCtx] = makeCanvas(size, size);
  const [rCanvas, rCtx] = makeCanvas(size, size);

  cCtx.fillStyle = '#333538';
  cCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#8e8e8e';
  bCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#dcdcdc';
  rCtx.fillRect(0, 0, size, size);

  let s = 8821;
  const rand = () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };

  // Broad concrete undulations + worn patches
  for (let i = 0; i < 42; i++) {
    const ux = rand() * size;
    const uy = rand() * size;
    const ur = 18 + rand() * 44;
    const bg = bCtx.createRadialGradient(ux, uy, 2, ux, uy, ur);
    bg.addColorStop(0, rand() > 0.5 ? 'rgba(215,215,215,0.45)' : 'rgba(35,35,35,0.5)');
    bg.addColorStop(1, 'rgba(128,128,128,0)');
    bCtx.fillStyle = bg;
    bCtx.fillRect(ux - ur, uy - ur, ur * 2, ur * 2);
  }

  for (let i = 0; i < 2400; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const sz = 2 + rand() * 4;
    const v = 38 + Math.floor(rand() * 44);
    cCtx.fillStyle = `rgb(${v},${v + 1},${v + 3})`;
    cCtx.fillRect(x, y, sz, sz);

    const bv = 80 + Math.floor(rand() * 145);
    bCtx.fillStyle = `rgb(${bv},${bv},${bv})`;
    bCtx.fillRect(x, y, sz, sz);
  }

  const grid = 4;
  const step = size / grid;
  cCtx.strokeStyle = 'rgba(10, 11, 14, 0.72)';
  cCtx.lineWidth = 4;
  bCtx.strokeStyle = '#000000';
  bCtx.lineWidth = 8;
  for (let i = 0; i <= grid; i++) {
    cCtx.beginPath();
    cCtx.moveTo(i * step, 0);
    cCtx.lineTo(i * step, size);
    cCtx.stroke();
    cCtx.beginPath();
    cCtx.moveTo(0, i * step);
    cCtx.lineTo(size, i * step);
    cCtx.stroke();

    bCtx.beginPath();
    bCtx.moveTo(i * step, 0);
    bCtx.lineTo(i * step, size);
    bCtx.stroke();
    bCtx.beginPath();
    bCtx.moveTo(0, i * step);
    bCtx.lineTo(size, i * step);
    bCtx.stroke();
  }

  // Subtle damp scuffed patches (textured, not mirror glass)
  for (let i = 0; i < 5; i++) {
    const px = rand() * size;
    const py = rand() * size;
    const pr = 28 + rand() * 46;
    const rg = rCtx.createRadialGradient(px, py, 4, px, py, pr);
    rg.addColorStop(0, 'rgba(95,95,95,0.85)');
    rg.addColorStop(1, 'rgba(215,215,215,0)');
    rCtx.fillStyle = rg;
    rCtx.fillRect(px - pr, py - pr, pr * 2, pr * 2);
  }

  return {
    map: configureColorTexture(cCanvas, maxAniso, 10, 4),
    bumpMap: configureDataTexture(bCanvas, maxAniso, 10, 4),
    roughnessMap: configureDataTexture(rCanvas, maxAniso, 10, 4),
  };
}

function buildSafetyYellowTexture(maxAniso: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const size = 256;
  const [cCanvas, cCtx] = makeCanvas(size, size);
  const [bCanvas, bCtx] = makeCanvas(size, size);

  cCtx.fillStyle = '#c4912a';
  cCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#484848';
  bCtx.fillRect(0, 0, size, size);

  // Tactile truncated-dome relief + weathered dark edge streaks
  for (let y = 16; y < size; y += 32) {
    for (let x = 16; x < size; x += 32) {
      cCtx.fillStyle = '#dfb148';
      cCtx.beginPath();
      cCtx.arc(x, y, 8, 0, Math.PI * 2);
      cCtx.fill();

      const dg = bCtx.createRadialGradient(x, y, 1, x, y, 9);
      dg.addColorStop(0, '#f5f5f5');
      dg.addColorStop(0.6, '#d0d0d0');
      dg.addColorStop(1, '#484848');
      bCtx.fillStyle = dg;
      bCtx.beginPath();
      bCtx.arc(x, y, 9, 0, Math.PI * 2);
      bCtx.fill();
    }
  }
  cCtx.fillStyle = 'rgba(18, 16, 12, 0.32)';
  cCtx.fillRect(0, 0, size, 16);
  cCtx.fillRect(0, size - 16, size, 16);

  return {
    map: configureColorTexture(cCanvas, maxAniso, 28, 1),
    bumpMap: configureDataTexture(bCanvas, maxAniso, 28, 1),
  };
}

function buildTrainBodyTexture(
  maxAniso: number,
  palette: {
    upper: string;
    lower: string;
    gold: string;
    cream: string;
  } = {
    upper: '#2d4034',
    lower: '#1b261f',
    gold: '#c89b54',
    cream: '#dcd2bc',
  }
): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const size = 512;
  const [cCanvas, cCtx] = makeCanvas(size, size);
  const [bCanvas, bCtx] = makeCanvas(size, size);

  // 1930s IRT painted steel siding (green for E-W, crimson-red for 45° diagonal express)
  cCtx.fillStyle = palette.upper;
  cCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#707070';
  bCtx.fillRect(0, 0, size, size);

  // Curved steel body panel seams with subtle sheet-metal bow
  for (let x = 0; x < size; x += 64) {
    const pg = bCtx.createLinearGradient(x, 0, x + 64, 0);
    pg.addColorStop(0, '#2c2c2c');
    pg.addColorStop(0.14, '#a2a2a2');
    pg.addColorStop(0.5, '#c8c8c8');
    pg.addColorStop(0.86, '#a2a2a2');
    pg.addColorStop(1, '#2c2c2c');
    bCtx.fillStyle = pg;
    bCtx.fillRect(x, 0, 64, size);

    cCtx.fillStyle = 'rgba(10, 14, 12, 0.45)';
    cCtx.fillRect(x, 0, 4, size);
    for (let y = 16; y < size; y += 28) {
      bCtx.fillStyle = '#f4f4f4';
      bCtx.beginPath();
      bCtx.arc(x + 9, y, 3, 0, Math.PI * 2);
      bCtx.arc(x + 55, y, 3, 0, Math.PI * 2);
      bCtx.fill();
    }
  }

  // Cream & gold Art Deco beltline trim molding
  cCtx.fillStyle = palette.gold;
  cCtx.fillRect(0, size * 0.44, size, 14);
  cCtx.fillStyle = palette.cream;
  cCtx.fillRect(0, size * 0.48, size, 20);
  cCtx.fillStyle = palette.lower;
  cCtx.fillRect(0, size * 0.56, size, size * 0.44);

  const beltGrad = bCtx.createLinearGradient(0, size * 0.44, 0, size * 0.54);
  beltGrad.addColorStop(0, '#2e2e2e');
  beltGrad.addColorStop(0.4, '#efefef');
  beltGrad.addColorStop(0.7, '#d4d4d4');
  beltGrad.addColorStop(1, '#2e2e2e');
  bCtx.fillStyle = beltGrad;
  bCtx.fillRect(0, size * 0.44, size, 36);

  return {
    map: configureColorTexture(cCanvas, maxAniso, 2, 1),
    bumpMap: configureDataTexture(bCanvas, maxAniso, 2, 1),
  };
}

function buildStreamlinerTrainTexture(maxAniso: number): THREE.CanvasTexture {
  const size = 512;
  const [cCanvas, cCtx] = makeCanvas(size, size);

  // 1930s Streamline Moderne baked golden-canary aluminum lacquer upper hull
  const upperGrad = cCtx.createLinearGradient(0, 0, 0, size * 0.56);
  upperGrad.addColorStop(0, '#e2b130');
  upperGrad.addColorStop(0.55, '#d19b22');
  upperGrad.addColorStop(1, '#ba8216');
  cCtx.fillStyle = upperGrad;
  cCtx.fillRect(0, 0, size, size * 0.56);

  // Subtle flush sheet-metal panel hairline seams (no chunky rustic rivets)
  cCtx.fillStyle = 'rgba(30, 22, 12, 0.24)';
  for (let x = 0; x < size; x += 64) {
    cCtx.fillRect(x, 0, 1.5, size);
  }

  // Deep streamline charcoal-navy lower boat-tail skirt
  const lowerGrad = cCtx.createLinearGradient(0, size * 0.56, 0, size);
  lowerGrad.addColorStop(0, '#2a303a');
  lowerGrad.addColorStop(1, '#1c2028');
  cCtx.fillStyle = lowerGrad;
  cCtx.fillRect(0, size * 0.56, size, size * 0.44);

  // Art Deco horizontal triple brushed-chrome beltline speed-stripes
  cCtx.fillStyle = '#eef4fa';
  cCtx.fillRect(0, size * 0.435, size, 8);
  cCtx.fillStyle = '#8b97a6';
  cCtx.fillRect(0, size * 0.453, size, 6);
  cCtx.fillStyle = '#f4f8fc';
  cCtx.fillRect(0, size * 0.47, size, 12);
  cCtx.fillStyle = '#202630';
  cCtx.fillRect(0, size * 0.494, size, 3);
  cCtx.fillStyle = '#b8c4d0';
  cCtx.fillRect(0, size * 0.506, size, 8);
  cCtx.fillStyle = '#6c7785';
  cCtx.fillRect(0, size * 0.525, size, 5);

  // Subtle Art Deco horizontal stainless steel fluting ribs along lower valance skirt
  for (const ry of [0.62, 0.70, 0.78, 0.86]) {
    cCtx.fillStyle = 'rgba(206, 218, 232, 0.36)';
    cCtx.fillRect(0, size * ry, size, 3);
    cCtx.fillStyle = 'rgba(14, 18, 24, 0.45)';
    cCtx.fillRect(0, size * ry + 3, size, 2);
  }
  cCtx.fillStyle = '#d4a336';
  cCtx.fillRect(0, size * 0.935, size, 5);

  return configureColorTexture(cCanvas, maxAniso, 2, 1);
}

function buildUnionClockFaceTexture(maxAniso: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const size = 512;
  const cx = size / 2;
  const cy = size / 2;
  const [cCanvas, cCtx] = makeCanvas(size, size);
  const [bCanvas, bCtx] = makeCanvas(size, size);

  // Backlit opal-glass radial luminance
  const dialGrad = cCtx.createRadialGradient(cx, cy, 24, cx, cy, 246);
  dialGrad.addColorStop(0, '#fff7e0');
  dialGrad.addColorStop(0.62, '#f5e4bc');
  dialGrad.addColorStop(0.92, '#dec188');
  dialGrad.addColorStop(1, '#9e7c44');
  cCtx.fillStyle = dialGrad;
  cCtx.fillRect(0, 0, size, size);

  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);

  // Outer brass chapter rings
  cCtx.strokeStyle = '#3d2914';
  cCtx.lineWidth = 10;
  cCtx.beginPath();
  cCtx.arc(cx, cy, 238, 0, Math.PI * 2);
  cCtx.stroke();

  cCtx.strokeStyle = '#6c4b22';
  cCtx.lineWidth = 4;
  cCtx.beginPath();
  cCtx.arc(cx, cy, 218, 0, Math.PI * 2);
  cCtx.stroke();

  cCtx.beginPath();
  cCtx.arc(cx, cy, 134, 0, Math.PI * 2);
  cCtx.stroke();

  bCtx.strokeStyle = '#ececec';
  bCtx.lineWidth = 10;
  bCtx.beginPath();
  bCtx.arc(cx, cy, 238, 0, Math.PI * 2);
  bCtx.stroke();

  // Art Deco inner sunburst spokes
  cCtx.strokeStyle = 'rgba(130, 92, 42, 0.34)';
  cCtx.lineWidth = 2;
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    cCtx.beginPath();
    cCtx.moveTo(cx + Math.cos(a) * 32, cy + Math.sin(a) * 32);
    cCtx.lineTo(cx + Math.cos(a) * 130, cy + Math.sin(a) * 130);
    cCtx.stroke();
  }

  // 60 minute ticks
  for (let m = 0; m < 60; m++) {
    const a = (m / 60) * Math.PI * 2 - Math.PI / 2;
    const isHour = m % 5 === 0;
    const r0 = isHour ? 202 : 208;
    const r1 = 218;
    cCtx.strokeStyle = isHour ? '#23160a' : '#4a3219';
    cCtx.lineWidth = isHour ? 5 : 2;
    cCtx.beginPath();
    cCtx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
    cCtx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
    cCtx.stroke();
  }

  // Roman numerals I .. XII
  const numerals = ['XII', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI'];
  cCtx.fillStyle = '#1f1409';
  bCtx.fillStyle = '#d8d8d8';
  cCtx.font = 'bold 34px "Playfair Display", Georgia, serif';
  bCtx.font = 'bold 34px "Playfair Display", Georgia, serif';
  cCtx.textAlign = 'center';
  cCtx.textBaseline = 'middle';
  bCtx.textAlign = 'center';
  bCtx.textBaseline = 'middle';

  for (let h = 0; h < 12; h++) {
    const a = (h / 12) * Math.PI * 2 - Math.PI / 2;
    const tx = cx + Math.cos(a) * 168;
    const ty = cy + Math.sin(a) * 168;
    cCtx.save();
    cCtx.translate(tx, ty);
    cCtx.rotate(a + Math.PI / 2);
    cCtx.fillText(numerals[h], 0, 0);
    cCtx.restore();

    bCtx.save();
    bCtx.translate(tx, ty);
    bCtx.rotate(a + Math.PI / 2);
    bCtx.fillText(numerals[h], 0, 0);
    bCtx.restore();
  }

  // Center bronze rosette
  cCtx.fillStyle = '#473014';
  cCtx.beginPath();
  cCtx.arc(cx, cy, 18, 0, Math.PI * 2);
  cCtx.fill();

  return {
    map: configureColorTexture(cCanvas, maxAniso, 1, 1),
    bumpMap: configureDataTexture(bCanvas, maxAniso, 1, 1),
  };
}

function buildUnionDepartureBoardTexture(maxAniso: number): THREE.CanvasTexture {
  const w = 1024;
  const h = 512;
  const [canvas, ctx] = makeCanvas(w, h);
  ctx.fillStyle = '#101114';
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = '#c89b54';
  ctx.lineWidth = 10;
  ctx.strokeRect(10, 10, w - 20, h - 20);
  ctx.strokeStyle = '#6b5025';
  ctx.lineWidth = 3;
  ctx.strokeRect(22, 22, w - 44, h - 44);

  ctx.fillStyle = '#1b1d22';
  ctx.fillRect(28, 28, w - 56, 74);
  ctx.fillStyle = '#f2c878';
  ctx.font = 'bold 34px "Playfair Display", Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('UNION STATION · TRAIN DEPARTURES', w / 2, 65);

  const rows = [
    { line: 'YELLOW M', badge: '#b88618', route: '1930s HANGING MONORAIL · NE EXPRESS', track: 'UPPER GAL.', status: 'BOARDING' },
    { line: 'RED 45°', badge: '#99202a', route: 'HARBOR TERMINUS · 14TH ST · 42ND ST', track: 'LOWER PL.', status: 'ON TIME' },
    { line: 'RED 45°', badge: '#99202a', route: 'UNION STA. LOOP · NW EXPRESS', track: 'LOWER PL.', status: 'BOARDING' },
    { line: 'GREEN E', badge: '#1b4f3a', route: 'LEXINGTON · CANAL ST · BATTERY', track: 'UPPER 1', status: 'ON TIME' },
    { line: 'GREEN W', badge: '#1b4f3a', route: 'TIMES SQ · PENN TERMINAL · 59TH', track: 'UPPER 2', status: '2 MIN' },
    { line: 'N-S IRT', badge: '#264452', route: 'BELVEDERE CONCOURSE · TITANIC PIER', track: 'TRANSF.', status: 'OPEN' },
  ];

  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const ry = 114 + i * 62;
    ctx.fillStyle = i % 2 === 0 ? '#181a1e' : '#14161a';
    ctx.fillRect(36, ry, w - 72, 52);
    ctx.fillStyle = r.badge;
    ctx.fillRect(46, ry + 8, 128, 36);

    ctx.fillStyle = '#f7efe0';
    ctx.font = 'bold 21px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(r.line, 110, ry + 27);

    ctx.textAlign = 'left';
    ctx.fillStyle = '#e7dec9';
    ctx.font = 'bold 21px monospace';
    ctx.fillText(r.route, 194, ry + 27);

    ctx.fillStyle = '#c89b54';
    ctx.fillText(r.track, 690, ry + 27);

    ctx.textAlign = 'right';
    ctx.fillStyle = r.status === 'BOARDING' ? '#ff9d5c' : '#9fe0b0';
    ctx.fillText(r.status, w - 54, ry + 27);
  }

  return configureColorTexture(canvas, maxAniso, 1, 1);
}

function buildBallastTexture(maxAniso: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const size = 512;
  const [cCanvas, cCtx] = makeCanvas(size, size);
  const [bCanvas, bCtx] = makeCanvas(size, size);
  cCtx.fillStyle = '#191a1d';
  cCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#181818';
  bCtx.fillRect(0, 0, size, size);

  let s = 4409;
  const rand = () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
  for (let i = 0; i < 4800; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const w = 4 + rand() * 7;
    const h = 4 + rand() * 7;
    const v = 18 + Math.floor(rand() * 38);
    cCtx.fillStyle = `rgb(${v},${v + 1},${v + 2})`;
    cCtx.fillRect(x, y, w, h);

    const bv = 90 + Math.floor(rand() * 160);
    const rg = bCtx.createRadialGradient(x + w * 0.5, y + h * 0.5, 1, x + w * 0.5, y + h * 0.5, Math.max(w, h) * 0.65);
    rg.addColorStop(0, `rgb(${bv},${bv},${bv})`);
    rg.addColorStop(1, 'rgb(30,30,30)');
    bCtx.fillStyle = rg;
    bCtx.fillRect(x, y, w, h);
  }
  return {
    map: configureColorTexture(cCanvas, maxAniso, 16, 4),
    bumpMap: configureDataTexture(bCanvas, maxAniso, 16, 4),
  };
}

function buildSubwayWindowTexture(maxAniso: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const size = 256;
  const [canvas, ctx] = makeCanvas(size, size);
  const [bCanvas, bCtx] = makeCanvas(size, size);

  // Steel sash border
  ctx.fillStyle = '#18221c';
  ctx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#dedede';
  bCtx.fillRect(0, 0, size, size);

  // Warm tungsten-lit passenger car interior gradient
  const g = ctx.createLinearGradient(0, 16, 0, size - 16);
  g.addColorStop(0, '#fff0c4');
  g.addColorStop(0.35, '#f2b863');
  g.addColorStop(0.78, '#b86c28');
  g.addColorStop(1, '#4c2812');
  ctx.fillStyle = g;
  ctx.fillRect(14, 14, size - 28, size - 28);

  bCtx.fillStyle = '#3c3c3c';
  bCtx.fillRect(14, 14, size - 28, size - 28);

  // Upper transoms / frosted glass ventilator strip
  ctx.fillStyle = 'rgba(26, 32, 28, 0.72)';
  ctx.fillRect(14, 58, size - 28, 10);
  bCtx.fillStyle = '#cccccc';
  bCtx.fillRect(14, 58, size - 28, 10);

  // Hanging strap loops & vertical brass stanchion pole silhouettes
  ctx.fillStyle = 'rgba(32, 22, 16, 0.62)';
  ctx.fillRect(size * 0.48, 16, 8, size - 32);
  for (const sx of [68, 186]) {
    ctx.fillRect(sx - 2, 18, 4, 48);
    ctx.beginPath();
    ctx.arc(sx, 74, 10, 0, Math.PI * 2);
    ctx.lineWidth = 4;
    ctx.strokeStyle = 'rgba(32, 22, 16, 0.65)';
    ctx.stroke();
  }

  // Lower rattan bench silhouette
  ctx.fillStyle = 'rgba(28, 18, 12, 0.68)';
  ctx.fillRect(14, size - 54, size - 28, 40);

  // Riveted corner bezel
  ctx.strokeStyle = '#334238';
  ctx.lineWidth = 8;
  ctx.strokeRect(10, 10, size - 20, size - 20);
  bCtx.strokeStyle = '#f2f2f2';
  bCtx.lineWidth = 8;
  bCtx.strokeRect(10, 10, size - 20, size - 20);

  return {
    map: configureColorTexture(canvas, maxAniso, 1, 1),
    bumpMap: configureDataTexture(bCanvas, maxAniso, 1, 1),
  };
}

function buildAirshipWindowTexture(maxAniso: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const [canvas, ctx] = makeCanvas(512, 256);
  const [bCanvas, bCtx] = makeCanvas(512, 256);

  // Duralumin & brass window surround
  ctx.fillStyle = '#282c32';
  ctx.fillRect(0, 0, 512, 256);
  bCtx.fillStyle = '#dfdfdf';
  bCtx.fillRect(0, 0, 512, 256);

  const g = ctx.createLinearGradient(0, 16, 0, 240);
  g.addColorStop(0, '#ffe8b5');
  g.addColorStop(0.45, '#e89f48');
  g.addColorStop(1, '#5e3214');
  ctx.fillStyle = g;
  ctx.fillRect(18, 22, 476, 212);
  bCtx.fillStyle = '#3a3a3a';
  bCtx.fillRect(18, 22, 476, 212);

  // Diagonal aluminum observation-deck structural mullions & lounge silhouettes
  ctx.fillStyle = 'rgba(22, 20, 22, 0.58)';
  ctx.fillRect(18, 178, 476, 56);
  for (let i = 1; i < 4; i++) {
    const mx = i * 128;
    ctx.fillStyle = '#252930';
    ctx.fillRect(mx - 8, 14, 16, 228);
    ctx.fillStyle = 'rgba(195, 152, 82, 0.5)';
    ctx.fillRect(mx - 2, 18, 4, 220);

    bCtx.fillStyle = '#f0f0f0';
    bCtx.fillRect(mx - 8, 14, 16, 228);
  }
  // Upper brass transom bar
  ctx.fillStyle = '#252930';
  ctx.fillRect(14, 72, 484, 10);
  bCtx.fillStyle = '#ededed';
  bCtx.fillRect(14, 72, 484, 10);

  return {
    map: configureColorTexture(canvas, maxAniso, 1, 1),
    bumpMap: configureDataTexture(bCanvas, maxAniso, 1, 1),
  };
}

function buildTaxiCrestTexture(maxAniso: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const [canvas, ctx] = makeCanvas(256, 64);
  const [bCanvas, bCtx] = makeCanvas(256, 64);
  ctx.fillStyle = '#f2b84b';
  ctx.fillRect(0, 0, 256, 64);
  ctx.strokeStyle = '#1b1712';
  ctx.lineWidth = 6;
  ctx.strokeRect(4, 4, 248, 56);
  ctx.fillStyle = '#181410';
  ctx.font = 'bold 34px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('TAXI', 128, 34);

  bCtx.fillStyle = '#606060';
  bCtx.fillRect(0, 0, 256, 64);
  bCtx.strokeStyle = '#ececec';
  bCtx.lineWidth = 6;
  bCtx.strokeRect(4, 4, 248, 56);
  bCtx.fillStyle = '#dadada';
  bCtx.font = 'bold 34px Georgia, serif';
  bCtx.textAlign = 'center';
  bCtx.textBaseline = 'middle';
  bCtx.fillText('TAXI', 128, 34);

  return {
    map: configureColorTexture(canvas, maxAniso, 1, 1),
    bumpMap: configureDataTexture(bCanvas, maxAniso, 1, 1),
  };
}

type SurfaceReliefKind =
  | 'concrete'
  | 'wood'
  | 'metal'
  | 'velvet'
  | 'rubble'
  | 'iron'
  | 'copper'
  | 'tire'
  | 'fabric'
  | 'fur';

function buildLetterParchmentTextures(maxAniso: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const size = 256;
  const [cCanvas, cCtx] = makeCanvas(size, size);
  const [bCanvas, bCtx] = makeCanvas(size, size);
  const [rCanvas, rCtx] = makeCanvas(size, size);

  // Cream cotton deckle-edge stationery
  cCtx.fillStyle = '#e7ddc6';
  cCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#929292';
  bCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#d4d4d4';
  rCtx.fillRect(0, 0, size, size);

  let s = 4421;
  const rand = () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };

  // Laid cotton paper horizontal fibers & slight rain/handling creases
  for (let y = 0; y < size; y += 3) {
    const v = 136 + Math.floor(rand() * 24);
    bCtx.fillStyle = `rgb(${v},${v},${v})`;
    bCtx.fillRect(0, y, size, 1.5);
  }
  // Fold crease lines
  bCtx.strokeStyle = '#363636';
  bCtx.lineWidth = 4;
  bCtx.beginPath();
  bCtx.moveTo(0, size * 0.5);
  bCtx.lineTo(size, size * 0.5);
  bCtx.stroke();

  cCtx.strokeStyle = 'rgba(130, 114, 88, 0.25)';
  cCtx.lineWidth = 3;
  cCtx.strokeRect(10, 10, size - 20, size - 20);

  // Delicate hotel crest / monogram top-center
  cCtx.fillStyle = '#9f7535';
  cCtx.beginPath();
  cCtx.arc(size * 0.5, 34, 9, 0, Math.PI * 2);
  cCtx.fill();

  // Cursive sepia-black ink correspondence lines
  cCtx.strokeStyle = 'rgba(38, 32, 28, 0.82)';
  cCtx.lineWidth = 2.2;
  for (let row = 0; row < 9; row++) {
    const ry = 66 + row * 18;
    const endX = row === 8 ? 148 : 220 - rand() * 34;
    cCtx.beginPath();
    cCtx.moveTo(28, ry);
    let x = 28;
    while (x < endX) {
      x += 8 + rand() * 8;
      const yOff = (rand() - 0.5) * 4.5;
      cCtx.lineTo(Math.min(x, endX), ry + yOff);
    }
    cCtx.stroke();
  }

  // Subtle rain ring smudge on edge
  const stain = cCtx.createRadialGradient(195, 205, 4, 195, 205, 36);
  stain.addColorStop(0, 'rgba(122, 102, 74, 0.16)');
  stain.addColorStop(1, 'rgba(122, 102, 74, 0)');
  cCtx.fillStyle = stain;
  cCtx.fillRect(150, 160, 90, 90);

  return {
    map: configureColorTexture(cCanvas, maxAniso, 1, 1),
    bumpMap: configureDataTexture(bCanvas, maxAniso, 1, 1),
    roughnessMap: configureDataTexture(rCanvas, maxAniso, 1, 1),
  };
}

function buildHotelCarpetTextures(maxAniso: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const size = 512;
  const [cCanvas, cCtx] = makeCanvas(size, size);
  const [bCanvas, bCtx] = makeCanvas(size, size);
  const [rCanvas, rCtx] = makeCanvas(size, size);

  cCtx.fillStyle = '#4c1419';
  cCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#707070';
  bCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#e0e0e0';
  rCtx.fillRect(0, 0, size, size);

  let s = 7711;
  const rand = () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };

  // Plush woven pile micro-tufting
  for (let i = 0; i < 4200; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const v = 90 + Math.floor(rand() * 115);
    bCtx.fillStyle = `rgb(${v},${v},${v})`;
    bCtx.fillRect(x, y, 3, 3);
    if (rand() > 0.65) {
      cCtx.fillStyle = rand() > 0.5 ? 'rgba(95,24,30,0.35)' : 'rgba(42,10,14,0.35)';
      cCtx.fillRect(x, y, 3, 3);
    }
  }

  // Ornate Art Deco sunburst & diamond motif in gold and dark espresso
  const cell = 128;
  for (let gy = 0; gy < 4; gy++) {
    for (let gx = 0; gx < 4; gx++) {
      const cx = gx * cell + cell * 0.5;
      const cy = gy * cell + cell * 0.5;

      cCtx.strokeStyle = '#b48a46';
      cCtx.lineWidth = 4;
      cCtx.beginPath();
      cCtx.moveTo(cx, cy - 46);
      cCtx.lineTo(cx + 46, cy);
      cCtx.lineTo(cx, cy + 46);
      cCtx.lineTo(cx - 46, cy);
      cCtx.closePath();
      cCtx.stroke();

      cCtx.strokeStyle = '#2b0b0e';
      cCtx.lineWidth = 5;
      cCtx.beginPath();
      cCtx.moveTo(cx, cy - 30);
      cCtx.lineTo(cx + 30, cy);
      cCtx.lineTo(cx, cy + 30);
      cCtx.lineTo(cx - 30, cy);
      cCtx.closePath();
      cCtx.stroke();

      cCtx.fillStyle = '#c89b54';
      cCtx.beginPath();
      cCtx.arc(cx, cy, 8, 0, Math.PI * 2);
      cCtx.fill();

      // Raised woven braid relief in bump
      bCtx.strokeStyle = '#e8e8e8';
      bCtx.lineWidth = 5;
      bCtx.beginPath();
      bCtx.moveTo(cx, cy - 46);
      bCtx.lineTo(cx + 46, cy);
      bCtx.lineTo(cx, cy + 46);
      bCtx.lineTo(cx - 46, cy);
      bCtx.closePath();
      bCtx.stroke();

      rCtx.strokeStyle = '#a8a8a8';
      rCtx.lineWidth = 4;
      rCtx.beginPath();
      rCtx.moveTo(cx, cy - 46);
      rCtx.lineTo(cx + 46, cy);
      rCtx.lineTo(cx, cy + 46);
      rCtx.lineTo(cx - 46, cy);
      rCtx.closePath();
      rCtx.stroke();
    }
  }

  return {
    map: configureColorTexture(cCanvas, maxAniso, 2, 2),
    bumpMap: configureDataTexture(bCanvas, maxAniso, 2, 2),
    roughnessMap: configureDataTexture(rCanvas, maxAniso, 2, 2),
  };
}

function buildHotelCofferedPlasterTextures(maxAniso: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const size = 512;
  const [cCanvas, cCtx] = makeCanvas(size, size);
  const [bCanvas, bCtx] = makeCanvas(size, size);

  cCtx.fillStyle = '#bfb39c';
  cCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#e5e5e5';
  bCtx.fillRect(0, 0, size, size);

  const cells = 2;
  const step = size / cells;
  for (let y = 0; y < cells; y++) {
    for (let x = 0; x < cells; x++) {
      const px = x * step;
      const py = y * step;

      // Outer gilded molding frame
      cCtx.strokeStyle = '#b48a46';
      cCtx.lineWidth = 10;
      cCtx.strokeRect(px + 14, py + 14, step - 28, step - 28);

      // Stepped coffer recess
      cCtx.fillStyle = '#978a73';
      cCtx.fillRect(px + 34, py + 34, step - 68, step - 68);
      cCtx.fillStyle = '#756854';
      cCtx.fillRect(px + 54, py + 54, step - 108, step - 108);

      // Center gilded rosette
      cCtx.fillStyle = '#c89b54';
      cCtx.beginPath();
      cCtx.arc(px + step * 0.5, py + step * 0.5, 22, 0, Math.PI * 2);
      cCtx.fill();

      // Deep stepped coffer bump profile
      bCtx.fillStyle = '#686868';
      bCtx.fillRect(px + 34, py + 34, step - 68, step - 68);
      bCtx.fillStyle = '#202020';
      bCtx.fillRect(px + 54, py + 54, step - 108, step - 108);
      bCtx.strokeStyle = '#ffffff';
      bCtx.lineWidth = 12;
      bCtx.strokeRect(px + 14, py + 14, step - 28, step - 28);
      bCtx.fillStyle = '#ffffff';
      bCtx.beginPath();
      bCtx.arc(px + step * 0.5, py + step * 0.5, 22, 0, Math.PI * 2);
      bCtx.fill();
    }
  }

  return {
    map: configureColorTexture(cCanvas, maxAniso, 2, 2),
    bumpMap: configureDataTexture(bCanvas, maxAniso, 2, 2),
  };
}

function buildSurfaceReliefBump(
  kind: SurfaceReliefKind,
  maxAniso: number,
  repeatX = 2,
  repeatY = 2
): THREE.CanvasTexture {
  const size = 512;
  const [canvas, ctx] = makeCanvas(size, size);
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, size, size);

  let s = kind.charCodeAt(0) * 997 + kind.charCodeAt(1) * 131;
  const rand = () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };

  if (kind === 'wood') {
    for (let p = 0; p < 4; p++) {
      const py = p * (size / 4);
      const pg = ctx.createLinearGradient(0, py, 0, py + size / 4);
      pg.addColorStop(0, '#222222');
      pg.addColorStop(0.12, '#a6a6a6');
      pg.addColorStop(0.5, '#cccccc');
      pg.addColorStop(0.88, '#a6a6a6');
      pg.addColorStop(1, '#222222');
      ctx.fillStyle = pg;
      ctx.fillRect(0, py, size, size / 4);
    }
    for (let y = 0; y < size; y += 5) {
      const a = 0.22 + 0.18 * Math.sin(y * 0.08);
      ctx.fillStyle = rand() > 0.5 ? `rgba(240,240,240,${a})` : `rgba(36,36,36,${a})`;
      ctx.fillRect(0, y, size, 3);
    }
    for (let x = 0; x < size; x += 128) {
      ctx.fillStyle = '#181818';
      ctx.fillRect(x, 0, 5, size);
    }
  } else if (kind === 'velvet') {
    const step = 32;
    for (let y = 0; y < size; y += step) {
      for (let x = 0; x < size; x += step) {
        const g = ctx.createRadialGradient(
          x + step * 0.5,
          y + step * 0.5,
          2,
          x + step * 0.5,
          y + step * 0.5,
          step * 0.6
        );
        g.addColorStop(0, '#e8e8e8');
        g.addColorStop(0.7, '#9c9c9c');
        g.addColorStop(1, '#2c2c2c');
        ctx.fillStyle = g;
        ctx.fillRect(x, y, step, step);
      }
    }
  } else if (kind === 'tire') {
    for (let y = 0; y < size; y += 24) {
      const tg = ctx.createLinearGradient(0, y, 0, y + 24);
      tg.addColorStop(0, '#1e1e1e');
      tg.addColorStop(0.25, '#dcdcdc');
      tg.addColorStop(0.6, '#d0d0d0');
      tg.addColorStop(1, '#1e1e1e');
      ctx.fillStyle = tg;
      ctx.fillRect(0, y, size, 24);
    }
    for (let x = 0; x < size; x += 48) {
      ctx.fillStyle = '#161616';
      ctx.fillRect(x, 0, 8, size);
    }
  } else if (kind === 'metal') {
    for (let y = 0; y < size; y += 4) {
      const v = 108 + Math.floor(rand() * 44);
      ctx.fillStyle = `rgb(${v},${v},${v})`;
      ctx.fillRect(0, y, size, 3);
    }
  } else if (kind === 'copper') {
    for (let i = 0; i < 380; i++) {
      const cx = rand() * size;
      const cy = rand() * size;
      const cr = 8 + rand() * 20;
      const g = ctx.createRadialGradient(cx, cy, 1, cx, cy, cr);
      g.addColorStop(0, rand() > 0.45 ? 'rgba(225,225,225,0.5)' : 'rgba(42,42,42,0.55)');
      g.addColorStop(1, 'rgba(128,128,128,0)');
      ctx.fillStyle = g;
      ctx.fillRect(cx - cr, cy - cr, cr * 2, cr * 2);
    }
    for (let x = 0; x < size; x += 128) {
      ctx.fillStyle = '#242424';
      ctx.fillRect(x, 0, 5, size);
    }
  } else if (kind === 'fabric') {
    // Diagonal silk / fine wool twill weave
    for (let i = -size; i < size * 2; i += 6) {
      ctx.strokeStyle = i % 12 === 0 ? 'rgba(225,225,225,0.45)' : 'rgba(42,42,42,0.45)';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i + size, size);
      ctx.stroke();
    }
    for (let i = 0; i < 650; i++) {
      const v = 90 + Math.floor(rand() * 80);
      ctx.fillStyle = `rgb(${v},${v},${v})`;
      ctx.fillRect(rand() * size, rand() * size, 3, 3);
    }
  } else if (kind === 'fur') {
    for (let i = 0; i < 2400; i++) {
      const fx = rand() * size;
      const fy = rand() * size;
      const len = 8 + rand() * 14;
      const v = 45 + Math.floor(rand() * 195);
      ctx.strokeStyle = `rgb(${v},${v},${v})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(fx, fy);
      ctx.lineTo(fx + (rand() - 0.5) * 6, fy + len);
      ctx.stroke();
    }
  } else {
    // concrete / rubble / iron: broad organic relief waves + coarse pitting
    const waveCount = kind === 'rubble' ? 85 : 55;
    for (let i = 0; i < waveCount; i++) {
      const cx = rand() * size;
      const cy = rand() * size;
      const cr = (kind === 'rubble' ? 22 : 18) + rand() * 44;
      const g = ctx.createRadialGradient(cx, cy, 2, cx, cy, cr);
      g.addColorStop(0, rand() > 0.5 ? 'rgba(235,235,235,0.55)' : 'rgba(28,28,28,0.6)');
      g.addColorStop(1, 'rgba(128,128,128,0)');
      ctx.fillStyle = g;
      ctx.fillRect(cx - cr, cy - cr, cr * 2, cr * 2);
    }
    const count = kind === 'rubble' ? 1200 : 1800;
    const patch = kind === 'rubble' ? 10 : 5;
    for (let i = 0; i < count; i++) {
      const v = 50 + Math.floor(rand() * 175);
      ctx.fillStyle = `rgb(${v},${v},${v})`;
      ctx.fillRect(rand() * size, rand() * size, 3 + rand() * patch, 3 + rand() * patch);
    }
    if (kind === 'concrete') {
      for (let y = 0; y < size; y += 128) {
        ctx.fillStyle = '#242424';
        ctx.fillRect(0, y, size, 5);
      }
      for (let x = 0; x < size; x += 256) {
        ctx.fillStyle = '#242424';
        ctx.fillRect(x, 0, 5, size);
      }
    }
  }

  return configureDataTexture(canvas, maxAniso, repeatX, repeatY);
}

function buildHotelDoorGlassTextures(maxAniso: number): {
  map: THREE.CanvasTexture;
  emissiveMap: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const size = 512;
  const [cCanvas, cCtx] = makeCanvas(size, size);
  const [eCanvas, eCtx] = makeCanvas(size, size);
  const [bCanvas, bCtx] = makeCanvas(size, size);

  // Warm backlit frosted amber glass core fading softly toward mahogany frame edges
  const grad = cCtx.createRadialGradient(size * 0.5, size * 0.45, 24, size * 0.5, size * 0.5, size * 0.68);
  grad.addColorStop(0, '#f2be6b');
  grad.addColorStop(0.55, '#b87634');
  grad.addColorStop(1, '#583318');
  cCtx.fillStyle = grad;
  cCtx.fillRect(0, 0, size, size);

  const eGrad = eCtx.createRadialGradient(size * 0.5, size * 0.45, 18, size * 0.5, size * 0.5, size * 0.64);
  eGrad.addColorStop(0, '#ffd485');
  eGrad.addColorStop(0.55, '#8c531e');
  eGrad.addColorStop(1, '#261408');
  eCtx.fillStyle = eGrad;
  eCtx.fillRect(0, 0, size, size);

  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);

  // Vertical reeded architectural glass flutes
  for (let x = 0; x < size; x += 16) {
    const fg = cCtx.createLinearGradient(x, 0, x + 16, 0);
    fg.addColorStop(0, 'rgba(30, 16, 8, 0.24)');
    fg.addColorStop(0.45, 'rgba(255, 224, 166, 0.22)');
    fg.addColorStop(1, 'rgba(30, 16, 8, 0.24)');
    cCtx.fillStyle = fg;
    cCtx.fillRect(x, 0, 16, size);

    const bg = bCtx.createLinearGradient(x, 0, x + 16, 0);
    bg.addColorStop(0, '#444444');
    bg.addColorStop(0.5, '#d2d2d2');
    bg.addColorStop(1, '#444444');
    bCtx.fillStyle = bg;
    bCtx.fillRect(x, 0, 16, size);
  }

  // Etched Art Deco stepped border & central diamond crest
  const drawDecoPattern = (ctx: CanvasRenderingContext2D, strokeCol: string, lw: number) => {
    ctx.strokeStyle = strokeCol;
    ctx.lineWidth = lw;
    ctx.strokeRect(24, 24, size - 48, size - 48);
    ctx.strokeRect(40, 40, size - 80, size - 80);

    // Corner stepped chevron accents
    const corners: Array<[number, number, number, number]> = [
      [40, 40, 1, 1],
      [size - 40, 40, -1, 1],
      [40, size - 40, 1, -1],
      [size - 40, size - 40, -1, -1],
    ];
    for (const [cx, cy, sx, sy] of corners) {
      ctx.beginPath();
      ctx.moveTo(cx, cy + sy * 46);
      ctx.lineTo(cx + sx * 46, cy);
      ctx.moveTo(cx, cy + sy * 72);
      ctx.lineTo(cx + sx * 72, cy);
      ctx.stroke();
    }

    // Center tall Art Deco diamond & sunburst lines
    ctx.beginPath();
    ctx.moveTo(size * 0.5, 92);
    ctx.lineTo(size - 96, size * 0.5);
    ctx.lineTo(size * 0.5, size - 92);
    ctx.lineTo(96, size * 0.5);
    ctx.closePath();
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(size * 0.5, 134);
    ctx.lineTo(size - 138, size * 0.5);
    ctx.lineTo(size * 0.5, size - 134);
    ctx.lineTo(138, size * 0.5);
    ctx.closePath();
    ctx.stroke();
  };

  drawDecoPattern(cCtx, 'rgba(255, 232, 185, 0.72)', 4);
  drawDecoPattern(eCtx, 'rgba(255, 215, 140, 0.78)', 4);
  drawDecoPattern(bCtx, '#ececec', 5);

  return {
    map: configureColorTexture(cCanvas, maxAniso, 1, 1),
    emissiveMap: configureColorTexture(eCanvas, maxAniso, 1, 1),
    bumpMap: configureDataTexture(bCanvas, maxAniso, 1, 1),
  };
}

export function createMaterialLibrary(renderer: THREE.WebGLRenderer): MaterialLibrary {
  const maxAniso = renderer.capabilities.getMaxAnisotropy();
  const textures: THREE.Texture[] = [];
  const materials: THREE.Material[] = [];
  const countryTextures = createCountryTextures(maxAniso);

  const cityFadeUniform = {
    value: new THREE.Vector4(0, -32, CITY_FADE_START, CITY_FADE_END),
  };
  // uLodFade = vec4(dissolveStart, fadeEnd, innerCutoutEnabled, aerialFogMode)
  // On ground: (436, 486, 1.0, 1.0). When flying: (1880, 2100, 0.0, 0.0).
  const lodFadeUniform = {
    value: new THREE.Vector4(CITY_LOD_DISSOLVE_START, CITY_LOD_FADE_END, 1.0, 1.0),
  };

  const patchCityFadeShader = (shader: THREE.WebGLProgramParametersWithUniforms) => {
    shader.uniforms.uCityFade = cityFadeUniform;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec2 vFadeWorldXZ;`
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        vec4 fadeWorldPos = vec4( transformed, 1.0 );
        #ifdef USE_INSTANCING
          fadeWorldPos = instanceMatrix * fadeWorldPos;
        #endif
        fadeWorldPos = modelMatrix * fadeWorldPos;
        vFadeWorldXZ = fadeWorldPos.xz;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec4 uCityFade;
        varying vec2 vFadeWorldXZ;`
      )
      .replace(
        '#include <fog_fragment>',
        `#include <fog_fragment>
        float cityFadeDist = length( vFadeWorldXZ - uCityFade.xy );
        if ( cityFadeDist > uCityFade.z ) {
          float hazeT = smoothstep( uCityFade.z, uCityFade.w, cityFadeDist ) * 0.25;
          #ifdef USE_FOG
            gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, hazeT );
          #endif
          float dissStart = mix( uCityFade.z, uCityFade.w, 0.58 );
          float dissT = smoothstep( dissStart, uCityFade.w, cityFadeDist );
          if ( dissT > 0.0 ) {
            float ign = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
            if ( dissT >= ign ) discard;
          }
        }`
      );
  };

  const applyDistanceFade = <T extends THREE.Material>(mat: T): T => {
    const prevCompile = mat.onBeforeCompile;
    const prevCacheKey = mat.customProgramCacheKey?.bind(mat);
    mat.onBeforeCompile = (shader, rendererArg) => {
      if (prevCompile) prevCompile.call(mat, shader, rendererArg);
      patchCityFadeShader(shader);
    };
    mat.customProgramCacheKey = () => {
      const base = prevCacheKey ? prevCacheKey() : '';
      return base ? `${base}|cityFade` : 'cityFade';
    };
    return mat;
  };

  const patchLodFadeShader = (shader: THREE.WebGLProgramParametersWithUniforms) => {
    shader.uniforms.uCityFade = cityFadeUniform;
    shader.uniforms.uLodFade = lodFadeUniform;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec2 vFadeWorldXZ;`
      )
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        vec4 fadeWorldPos = vec4( transformed, 1.0 );
        #ifdef USE_INSTANCING
          fadeWorldPos = instanceMatrix * fadeWorldPos;
        #endif
        fadeWorldPos = modelMatrix * fadeWorldPos;
        vFadeWorldXZ = fadeWorldPos.xz;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec4 uCityFade;
        uniform vec4 uLodFade;
        varying vec2 vFadeWorldXZ;`
      )
      .replace(
        '#include <fog_fragment>',
        `#ifdef USE_FOG
          #ifdef FOG_EXP2
            if ( uLodFade.w < 0.5 ) {
              float aerialDepth = min( vFogDepth * 0.068, 130.0 );
              float lodFogFactor = min( 1.0 - exp( - fogDensity * fogDensity * aerialDepth * aerialDepth ), 0.72 );
              gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, lodFogFactor );
            } else {
              float lodDepth = vFogDepth;
              if ( lodDepth > 165.0 ) {
                lodDepth = 165.0 + 36.0 * ( 1.0 - exp( -( lodDepth - 165.0 ) / 36.0 ) );
              }
              float lodFogFactor = 1.0 - exp( - fogDensity * fogDensity * lodDepth * lodDepth );
              gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, lodFogFactor );
            }
          #else
            float lodFogFactor = smoothstep( fogNear, fogFar, vFogDepth );
            gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, lodFogFactor );
          #endif
        #endif
        float cityFadeDist = length( vFadeWorldXZ - uCityFade.xy );
        if ( uCityFade.w < 1e8 ) {
          float ign = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
          if ( uLodFade.z > 0.5 ) {
            float dissStart = mix( uCityFade.z, uCityFade.w, 0.58 );
            if ( cityFadeDist <= dissStart ) discard;
            if ( cityFadeDist < uCityFade.w ) {
              float inDissT = smoothstep( dissStart, uCityFade.w, cityFadeDist );
              if ( inDissT < ign ) discard;
            }
            float farHazeT = smoothstep( uCityFade.z, uLodFade.y - 16.0, cityFadeDist );
            #ifdef USE_FOG
              gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, farHazeT );
            #endif
          } else {
            float farHazeT = smoothstep( uLodFade.y * 0.42, uLodFade.y - 36.0, cityFadeDist ) * 0.86;
            #ifdef USE_FOG
              gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, farHazeT );
            #endif
          }
          if ( cityFadeDist > uLodFade.x ) {
            float farDissT = smoothstep( uLodFade.x, uLodFade.y, cityFadeDist );
            if ( farDissT >= ign ) discard;
          }
        }`
      );
  };

  const applyLodDistanceFade = <T extends THREE.Material>(mat: T): T => {
    const prevCompile = mat.onBeforeCompile;
    const prevCacheKey = mat.customProgramCacheKey?.bind(mat);
    mat.onBeforeCompile = (shader, rendererArg) => {
      if (prevCompile) prevCompile.call(mat, shader, rendererArg);
      patchLodFadeShader(shader);
    };
    mat.customProgramCacheKey = () => {
      const base = prevCacheKey ? prevCacheKey() : '';
      return base ? `${base}|cityLodFadeV2` : 'cityLodFadeV2';
    };
    return mat;
  };

  const updateDistanceFade = (camX: number, camZ: number): void => {
    cityFadeUniform.value.x = camX;
    cityFadeUniform.value.y = camZ;
  };

  const regTex = <T extends THREE.Texture>(t: T): T => {
    textures.push(t);
    return t;
  };
  interface MaterialHighlightBaseline {
    roughness: number;
    metalness: number;
    envMapIntensity: number;
    roughnessMap: THREE.Texture | null;
    clearcoat?: number;
    clearcoatRoughness?: number;
    sheen?: number;
    sheenRoughness?: number;
    specularIntensity?: number;
  }
  const highlightBaselines = new Map<THREE.Material, MaterialHighlightBaseline>();
  let highlightsEnabled = true;

  const applyHighlightStateToMaterial = (m: THREE.Material, enabled: boolean): void => {
    const base = highlightBaselines.get(m);
    if (!base || !(m instanceof THREE.MeshStandardMaterial)) return;

    const prevHasRough = m.roughnessMap !== null;
    let prevClearcoat = 0;
    let prevSheen = 0;
    if (m instanceof THREE.MeshPhysicalMaterial) {
      prevClearcoat = m.clearcoat;
      prevSheen = m.sheen;
    }

    if (enabled) {
      m.roughness = base.roughness;
      m.metalness = base.metalness;
      m.envMapIntensity = base.envMapIntensity;
      m.roughnessMap = base.roughnessMap;
      if (m instanceof THREE.MeshPhysicalMaterial) {
        m.clearcoat = base.clearcoat ?? 0;
        m.clearcoatRoughness = base.clearcoatRoughness ?? 0;
        m.sheen = base.sheen ?? 0;
        m.sheenRoughness = base.sheenRoughness ?? 1;
        m.specularIntensity = base.specularIntensity ?? 1;
      }
    } else {
      m.roughness = 1.0;
      m.metalness = 0.0;
      m.envMapIntensity = 0.0;
      m.roughnessMap = null;
      if (m instanceof THREE.MeshPhysicalMaterial) {
        m.clearcoat = 0;
        m.sheen = 0;
        m.specularIntensity = 0;
      }
    }

    const nextHasRough = m.roughnessMap !== null;
    const clearcoatChanged =
      m instanceof THREE.MeshPhysicalMaterial &&
      (prevClearcoat > 0) !== (m.clearcoat > 0);
    const sheenChanged =
      m instanceof THREE.MeshPhysicalMaterial &&
      (prevSheen > 0) !== (m.sheen > 0);
    if (prevHasRough !== nextHasRough || clearcoatChanged || sheenChanged) {
      m.needsUpdate = true;
    }
  };

  interface WireframeMaterialBaseline {
    wireframe: boolean;
    color?: THREE.Color;
    emissive?: THREE.Color;
    emissiveIntensity?: number;
    emissiveMap?: THREE.Texture | null;
    opacity?: number;
  }

  let wireframeEnabled = false;
  const wireframeBaselines = new WeakMap<THREE.Material, WireframeMaterialBaseline>();
  const trackedWireframeMats = new Set<THREE.Material>();
  const WIREFRAME_MIN_LUM = 0.3;
  const WIREFRAME_MIN_OPACITY = 0.55;
  const _wireFallbackColor = new THREE.Color(0x8ea4bd);
  const _wireTint = new THREE.Color();

  const getLinearLuminance = (c: THREE.Color): number =>
    0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;

  const computeWireframeFloorColor = (
    source: THREE.Color | undefined,
    out: THREE.Color
  ): THREE.Color => {
    if (source && getLinearLuminance(source) > 0.015) {
      out.copy(source);
    } else {
      out.copy(_wireFallbackColor);
    }
    // Keep a neutral floor before scaling so very dark tinted colors don't oversaturate
    out.r = Math.max(out.r, 0.04);
    out.g = Math.max(out.g, 0.04);
    out.b = Math.max(out.b, 0.04);
    const lum = getLinearLuminance(out);
    if (lum < WIREFRAME_MIN_LUM) {
      out.multiplyScalar(WIREFRAME_MIN_LUM / Math.max(lum, 0.001));
    }
    return out;
  };

  const applyWireframeToMaterial = (m: THREE.Material, enabled: boolean): void => {
    if (!('wireframe' in m)) return;
    const wm = m as THREE.MeshStandardMaterial;
    if (typeof wm.wireframe !== 'boolean') return;

    if (enabled) {
      if (trackedWireframeMats.has(m)) return;

      const base: WireframeMaterialBaseline = { wireframe: wm.wireframe };
      if ('color' in m && m.color instanceof THREE.Color) {
        base.color = m.color.clone();
      }
      if ('emissive' in m && m.emissive instanceof THREE.Color) {
        base.emissive = m.emissive.clone();
        base.emissiveIntensity =
          typeof wm.emissiveIntensity === 'number' ? wm.emissiveIntensity : 1;
        if ('emissiveMap' in m) {
          base.emissiveMap = wm.emissiveMap ?? null;
        }
      }
      if (m.transparent && typeof m.opacity === 'number') {
        base.opacity = m.opacity;
      }

      wireframeBaselines.set(m, base);
      trackedWireframeMats.add(m);
      wm.wireframe = true;

      if (base.emissive) {
        if (base.emissiveMap) {
          wm.emissiveMap = null;
          wm.needsUpdate = true;
        }
        const origIntensity = base.emissiveIntensity ?? 1;
        const curLum = base.emissiveMap
          ? 0
          : getLinearLuminance(base.emissive) * origIntensity;
        if (curLum < WIREFRAME_MIN_LUM) {
          const tintSource =
            !base.emissiveMap && getLinearLuminance(base.emissive) > 0.015
              ? base.emissive
              : base.color;
          computeWireframeFloorColor(tintSource, _wireTint);
          const targetIntensity = origIntensity >= 0.1 ? origIntensity : 1.0;
          wm.emissive.copy(_wireTint).multiplyScalar(1 / targetIntensity);
          wm.emissiveIntensity = targetIntensity;
        }
      } else if (base.color && 'color' in m && m.color instanceof THREE.Color) {
        if (getLinearLuminance(base.color) < WIREFRAME_MIN_LUM) {
          computeWireframeFloorColor(base.color, _wireTint);
          m.color.copy(_wireTint);
        }
      }

      if (base.opacity !== undefined && base.opacity > 0.01 && base.opacity < WIREFRAME_MIN_OPACITY) {
        m.opacity = WIREFRAME_MIN_OPACITY;
      }
    } else {
      const base = wireframeBaselines.get(m);
      if (!base) return;
      wm.wireframe = base.wireframe;
      if (base.color && 'color' in m && m.color instanceof THREE.Color) {
        m.color.copy(base.color);
      }
      if (base.emissive && 'emissive' in m && m.emissive instanceof THREE.Color) {
        wm.emissive.copy(base.emissive);
        if (base.emissiveIntensity !== undefined) {
          wm.emissiveIntensity = base.emissiveIntensity;
        }
        if ('emissiveMap' in m && base.emissiveMap !== undefined) {
          if (wm.emissiveMap !== base.emissiveMap) {
            wm.emissiveMap = base.emissiveMap;
            wm.needsUpdate = true;
          }
        }
      }
      if (base.opacity !== undefined) {
        m.opacity = base.opacity;
      }
      wireframeBaselines.delete(m);
      trackedWireframeMats.delete(m);
    }
  };

  let flightLodActive = false;

  const syncLodFadeUniform = (): void => {
    if (wireframeEnabled) {
      lodFadeUniform.value.set(1e9, 1e9, flightLodActive ? 0.0 : 1.0, 1.0);
    } else if (flightLodActive) {
      lodFadeUniform.value.set(FLIGHT_LOD_DISSOLVE_START, FLIGHT_LOD_FADE_END, 0.0, 0.0);
    } else {
      lodFadeUniform.value.set(CITY_LOD_DISSOLVE_START, CITY_LOD_FADE_END, 1.0, 1.0);
    }
  };

  const setFlightLodActive = (active: boolean): void => {
    if (flightLodActive === active) return;
    flightLodActive = active;
    syncLodFadeUniform();
  };

  const isFlightLodActive = (): boolean => flightLodActive;

  const setWireframeEnabled = (enabled: boolean): void => {
    wireframeEnabled = enabled;
    cityFadeUniform.value.z = enabled ? 1e9 : CITY_FADE_START;
    cityFadeUniform.value.w = enabled ? 1e9 : CITY_FADE_END;
    syncLodFadeUniform();
    if (enabled) {
      for (let i = 0; i < materials.length; i++) {
        applyWireframeToMaterial(materials[i], true);
      }
    } else {
      const matsToRestore = Array.from(trackedWireframeMats);
      for (let i = 0; i < matsToRestore.length; i++) {
        applyWireframeToMaterial(matsToRestore[i], false);
      }
      trackedWireframeMats.clear();
    }
  };

  const isWireframeEnabled = (): boolean => wireframeEnabled;

  const applyWireframeToObject = (
    root: THREE.Object3D,
    enabled: boolean = wireframeEnabled
  ): void => {
    root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh || !mesh.material) return;
      if (Array.isArray(mesh.material)) {
        for (let i = 0; i < mesh.material.length; i++) {
          applyWireframeToMaterial(mesh.material[i], enabled);
        }
      } else {
        applyWireframeToMaterial(mesh.material, enabled);
      }
    });
  };

  const regMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    if (m instanceof THREE.MeshStandardMaterial) {
      const base: MaterialHighlightBaseline = {
        roughness: m.roughness,
        metalness: m.metalness,
        envMapIntensity: m.envMapIntensity,
        roughnessMap: m.roughnessMap,
      };
      if (m instanceof THREE.MeshPhysicalMaterial) {
        base.clearcoat = m.clearcoat;
        base.clearcoatRoughness = m.clearcoatRoughness;
        base.sheen = m.sheen;
        base.sheenRoughness = m.sheenRoughness;
        base.specularIntensity = m.specularIntensity;
      }
      highlightBaselines.set(m, base);
      if (!highlightsEnabled) {
        applyHighlightStateToMaterial(m, false);
      }
    }
    if (wireframeEnabled) {
      applyWireframeToMaterial(m, true);
    }
    return m;
  };

  const limeTex = buildRefinedMasonryTextures(
    {
      baseRgb: [152, 140, 122],
      mortarHex: '#35322e',
      sootStrength: 0.55,
      rows: 10,
      cols: 6,
      style: 'ashlar',
      seed: 1337,
      repeatX: 2,
      repeatY: 4,
    },
    maxAniso
  );
  regTex(limeTex.map);
  regTex(limeTex.bumpMap);
  regTex(limeTex.roughnessMap);

  const terraTex = buildRefinedMasonryTextures(
    {
      baseRgb: [130, 86, 68],
      mortarHex: '#2b211d',
      sootStrength: 0.65,
      rows: 8,
      cols: 6,
      style: 'terracotta',
      seed: 2801,
      repeatX: 2,
      repeatY: 4,
    },
    maxAniso
  );
  regTex(terraTex.map);
  regTex(terraTex.bumpMap);
  regTex(terraTex.roughnessMap);

  const brickTex = buildRefinedMasonryTextures(
    {
      baseRgb: [86, 54, 46],
      mortarHex: '#261f1c',
      sootStrength: 0.72,
      rows: 12,
      cols: 6,
      style: 'brick',
      seed: 5119,
      repeatX: 2,
      repeatY: 3,
    },
    maxAniso
  );
  regTex(brickTex.map);
  regTex(brickTex.bumpMap);
  regTex(brickTex.roughnessMap);

  const winTex = buildWindowTextures(maxAniso);
  regTex(winTex.darkMap);
  regTex(winTex.litMap);
  regTex(winTex.litEmissive);
  regTex(winTex.sashBump);
  regTex(winTex.boardedMap);
  regTex(winTex.boardedBump);

  const asphaltTex = buildAsphaltTextures(maxAniso);
  regTex(asphaltTex.map);
  regTex(asphaltTex.bumpMap);
  regTex(asphaltTex.roughnessMap);

  const marbleTex = buildMarbleTexture(maxAniso);
  regTex(marbleTex.map);
  regTex(marbleTex.bumpMap);
  regTex(marbleTex.roughnessMap);

  const sidewalkTex = buildSidewalkTexture(maxAniso);
  regTex(sidewalkTex.map);
  regTex(sidewalkTex.bumpMap);
  regTex(sidewalkTex.roughnessMap);

  const zeppTex = buildZeppelinHullTexture(maxAniso);
  regTex(zeppTex.map);
  regTex(zeppTex.bumpMap);
  regTex(zeppTex.emissiveMap);

  const subTileTex = buildSubwayTileTextures(maxAniso);
  regTex(subTileTex.map);
  regTex(subTileTex.bumpMap);
  regTex(subTileTex.roughnessMap);

  const subFloorTex = buildSubwayFloorTexture(maxAniso);
  regTex(subFloorTex.map);
  regTex(subFloorTex.bumpMap);
  regTex(subFloorTex.roughnessMap);

  const subYellowTex = buildSafetyYellowTexture(maxAniso);
  regTex(subYellowTex.map);
  regTex(subYellowTex.bumpMap);

  const trainBodyTex = buildTrainBodyTexture(maxAniso);
  regTex(trainBodyTex.map);
  regTex(trainBodyTex.bumpMap);

  const trainBodyRedTex = buildTrainBodyTexture(maxAniso, {
    upper: '#881f28',
    lower: '#511117',
    gold: '#d8a656',
    cream: '#f2e6cf',
  });
  regTex(trainBodyRedTex.map);
  regTex(trainBodyRedTex.bumpMap);

  const trainBodyBlueTex = buildTrainBodyTexture(maxAniso, {
    upper: '#1b4d91',
    lower: '#0e2854',
    gold: '#d8b062',
    cream: '#edf3fa',
  });
  regTex(trainBodyBlueTex.map);
  regTex(trainBodyBlueTex.bumpMap);

  const trainBodyYellowTex = regTex(buildStreamlinerTrainTexture(maxAniso));

  const unionClockTex = buildUnionClockFaceTexture(maxAniso);
  regTex(unionClockTex.map);
  regTex(unionClockTex.bumpMap);

  const unionBoardTex = regTex(buildUnionDepartureBoardTexture(maxAniso));

  const ballastTex = buildBallastTexture(maxAniso);
  regTex(ballastTex.map);
  regTex(ballastTex.bumpMap);

  const subWinTex = buildSubwayWindowTexture(maxAniso);
  regTex(subWinTex.map);
  regTex(subWinTex.bumpMap);

  const airshipWinTex = buildAirshipWindowTexture(maxAniso);
  regTex(airshipWinTex.map);
  regTex(airshipWinTex.bumpMap);

  const taxiCrestTex = buildTaxiCrestTexture(maxAniso);
  regTex(taxiCrestTex.map);
  regTex(taxiCrestTex.bumpMap);

  const hotelCarpetTex = buildHotelCarpetTextures(maxAniso);
  regTex(hotelCarpetTex.map);
  regTex(hotelCarpetTex.bumpMap);
  regTex(hotelCarpetTex.roughnessMap);

  const hotelPlasterTex = buildHotelCofferedPlasterTextures(maxAniso);
  regTex(hotelPlasterTex.map);
  regTex(hotelPlasterTex.bumpMap);

  const hotelDoorGlassTex = buildHotelDoorGlassTextures(maxAniso);
  regTex(hotelDoorGlassTex.map);
  regTex(hotelDoorGlassTex.emissiveMap);
  regTex(hotelDoorGlassTex.bumpMap);

  const concreteBump = regTex(buildSurfaceReliefBump('concrete', maxAniso, 3, 3));
  const woodBump = regTex(buildSurfaceReliefBump('wood', maxAniso, 2, 2));
  const metalBump = regTex(buildSurfaceReliefBump('metal', maxAniso, 2, 2));
  const velvetBump = regTex(buildSurfaceReliefBump('velvet', maxAniso, 3, 3));
  const rubbleBump = regTex(buildSurfaceReliefBump('rubble', maxAniso, 2, 2));
  const ironBump = regTex(buildSurfaceReliefBump('iron', maxAniso, 2, 2));
  const copperBump = regTex(buildSurfaceReliefBump('copper', maxAniso, 2, 2));
  const tireBump = regTex(buildSurfaceReliefBump('tire', maxAniso, 4, 1));
  const fabricBump = regTex(buildSurfaceReliefBump('fabric', maxAniso, 4, 4));
  const furBump = regTex(buildSurfaceReliefBump('fur', maxAniso, 3, 3));
  const letterTex = buildLetterParchmentTextures(maxAniso);
  regTex(letterTex.map);
  regTex(letterTex.bumpMap);
  regTex(letterTex.roughnessMap);

  const tarRoofTex = buildTarPaperRoofTextures(maxAniso);
  regTex(tarRoofTex.map);
  regTex(tarRoofTex.bumpMap);
  regTex(tarRoofTex.roughnessMap);

  const limestone = regMat(
    new THREE.MeshStandardMaterial({
      map: limeTex.map,
      bumpMap: limeTex.bumpMap,
      bumpScale: 4.5,
      roughnessMap: limeTex.roughnessMap,
      roughness: 1.0,
      metalness: 0.03,
    })
  );

  const unionLimeTex = buildRefinedMasonryTextures(
    {
      baseRgb: [164, 152, 134],
      mortarHex: '#3c3730',
      sootStrength: 0.36,
      rows: 6,
      cols: 3,
      style: 'ashlar',
      seed: 1934,
      repeatX: 1,
      repeatY: 1,
    },
    maxAniso
  );
  regTex(unionLimeTex.map);
  regTex(unionLimeTex.bumpMap);
  regTex(unionLimeTex.roughnessMap);

  const unionLimestone = regMat(
    new THREE.MeshStandardMaterial({
      map: unionLimeTex.map,
      bumpMap: unionLimeTex.bumpMap,
      bumpScale: 5.2,
      roughnessMap: unionLimeTex.roughnessMap,
      roughness: 1.0,
      metalness: 0.03,
    })
  );

  const terracotta = regMat(
    new THREE.MeshStandardMaterial({
      map: terraTex.map,
      bumpMap: terraTex.bumpMap,
      bumpScale: 4.8,
      roughnessMap: terraTex.roughnessMap,
      roughness: 1.0,
      metalness: 0.05,
    })
  );

  const darkBrick = regMat(
    new THREE.MeshStandardMaterial({
      map: brickTex.map,
      bumpMap: brickTex.bumpMap,
      bumpScale: 7.5,
      roughnessMap: brickTex.roughnessMap,
      roughness: 1.0,
      metalness: 0.02,
    })
  );

  const tarPaperRoof = regMat(
    new THREE.MeshStandardMaterial({
      map: tarRoofTex.map,
      bumpMap: tarRoofTex.bumpMap,
      bumpScale: 3.4,
      roughnessMap: tarRoofTex.roughnessMap,
      roughness: 1.0,
      metalness: 0.04,
    })
  );

  const sootConcrete = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x3b3d42,
      bumpMap: concreteBump,
      bumpScale: 2.6,
      roughness: 0.95,
      metalness: 0.03,
    })
  );

  const asphalt = regMat(
    new THREE.MeshStandardMaterial({
      map: asphaltTex.map,
      bumpMap: asphaltTex.bumpMap,
      bumpScale: 3.0,
      roughnessMap: asphaltTex.roughnessMap,
      roughness: 1.0,
      metalness: 0.05,
    })
  );

  const sidewalk = regMat(
    new THREE.MeshStandardMaterial({
      map: sidewalkTex.map,
      bumpMap: sidewalkTex.bumpMap,
      bumpScale: 3.6,
      roughnessMap: sidewalkTex.roughnessMap,
      roughness: 1.0,
      metalness: 0.02,
    })
  );

  const lobbyMarble = regMat(
    new THREE.MeshStandardMaterial({
      map: marbleTex.map,
      bumpMap: marbleTex.bumpMap,
      bumpScale: 4.2,
      roughnessMap: marbleTex.roughnessMap,
      roughness: 1.0,
      metalness: 0.08,
    })
  );

  const mahoganyWood = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x3d2419,
      bumpMap: woodBump,
      bumpScale: 2.0,
      roughness: 0.64,
      metalness: 0.04,
    })
  );

  const agedBrass = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xb78b46,
      roughness: 0.36,
      metalness: 0.85,
    })
  );

  const verdigrisCopper = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x456b60,
      bumpMap: copperBump,
      bumpScale: 2.2,
      roughness: 0.78,
      metalness: 0.36,
    })
  );

  const velvetCrimson = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x622227,
      bumpMap: velvetBump,
      bumpScale: 1.8,
      roughness: 0.96,
      metalness: 0.02,
    })
  );

  const windowDark = regMat(
    new THREE.MeshStandardMaterial({
      map: winTex.darkMap,
      bumpMap: winTex.sashBump,
      bumpScale: 2.0,
      roughness: 0.22,
      metalness: 0.56,
    })
  );

  const windowWarmLit = regMat(
    new THREE.MeshStandardMaterial({
      map: winTex.litMap,
      bumpMap: winTex.sashBump,
      bumpScale: 1.8,
      emissiveMap: winTex.litEmissive,
      emissive: 0xe8943c,
      emissiveIntensity: 1.35,
      roughness: 0.32,
      metalness: 0.1,
    })
  );

  const windowBoarded = regMat(
    new THREE.MeshStandardMaterial({
      map: winTex.boardedMap,
      bumpMap: winTex.boardedBump,
      bumpScale: 3.2,
      roughness: 0.9,
      metalness: 0.04,
    })
  );

  const rubbleStone = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x5c5750,
      bumpMap: rubbleBump,
      bumpScale: 4.2,
      roughness: 0.96,
      metalness: 0.02,
    })
  );

  const rustedIron = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x2b2524,
      bumpMap: ironBump,
      bumpScale: 2.6,
      roughness: 0.84,
      metalness: 0.62,
    })
  );

  const taxiYellow = regMat(
    new THREE.MeshPhysicalMaterial({
      color: 0xba882c,
      roughness: 0.34,
      metalness: 0.25,
      clearcoat: 0.88,
      clearcoatRoughness: 0.14,
    })
  );

  const carSedanDark = regMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x1a1e26,
      roughness: 0.28,
      metalness: 0.35,
      clearcoat: 0.92,
      clearcoatRoughness: 0.12,
    })
  );

  const carSedanMaroon = regMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x421c20,
      roughness: 0.3,
      metalness: 0.3,
      clearcoat: 0.9,
      clearcoatRoughness: 0.13,
    })
  );

  const carSedanNavy = regMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x162438,
      roughness: 0.29,
      metalness: 0.34,
      clearcoat: 0.91,
      clearcoatRoughness: 0.12,
    })
  );

  const carSedanForest = regMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x183127,
      roughness: 0.31,
      metalness: 0.3,
      clearcoat: 0.89,
      clearcoatRoughness: 0.13,
    })
  );

  const chromeTrim = regMat(
    new THREE.MeshPhysicalMaterial({
      color: 0xd0d6de,
      bumpMap: metalBump,
      bumpScale: 0.35,
      roughness: 0.16,
      metalness: 0.95,
      clearcoat: 0.35,
    })
  );

  const carTire = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x16171a,
      bumpMap: tireBump,
      bumpScale: 2.4,
      roughness: 0.94,
      metalness: 0.04,
    })
  );

  const carGlass = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x0b1018,
      roughness: 0.08,
      metalness: 0.78,
    })
  );

  const vehicleWindowGlass = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x9ec4dc,
      roughness: 0.08,
      metalness: 0.22,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  );

  const carInteriorLeather = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x4b2a1c,
      roughness: 0.72,
      metalness: 0.06,
    })
  );

  const carInteriorCarpet = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x26211e,
      roughness: 0.94,
      metalness: 0.02,
    })
  );

  const carDashGlow = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xffe4a8,
      emissive: 0xffba52,
      emissiveIntensity: 0.95,
      roughness: 0.3,
      metalness: 0.1,
    })
  );

  const taxiSignLit = regMat(
    new THREE.MeshStandardMaterial({
      map: taxiCrestTex.map,
      bumpMap: taxiCrestTex.bumpMap,
      bumpScale: 1.2,
      emissiveMap: taxiCrestTex.map,
      emissive: 0xffb84d,
      emissiveIntensity: 1.65,
      roughness: 0.28,
      metalness: 0.1,
    })
  );

  const taxiSignLambert = regMat(
    new THREE.MeshLambertMaterial({
      map: taxiCrestTex.map,
      emissiveMap: taxiCrestTex.map,
      emissive: 0xffb84d,
      emissiveIntensity: 1.45,
    })
  );

  const zeppelinHull = regMat(
    new THREE.MeshStandardMaterial({
      map: zeppTex.map,
      bumpMap: zeppTex.bumpMap,
      bumpScale: 3.2,
      emissiveMap: zeppTex.emissiveMap,
      emissive: 0xffd296,
      emissiveIntensity: 0.58,
      roughness: 0.64,
      metalness: 0.28,
      fog: false,
    })
  );

  const zeppelinFin = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x6e3a34,
      bumpMap: zeppTex.bumpMap,
      bumpScale: 2.4,
      emissive: 0x2a1814,
      emissiveIntensity: 0.45,
      roughness: 0.68,
      metalness: 0.22,
      fog: false,
    })
  );

  const airshipWindowLit = regMat(
    new THREE.MeshStandardMaterial({
      map: airshipWinTex.map,
      bumpMap: airshipWinTex.bumpMap,
      bumpScale: 1.8,
      emissiveMap: airshipWinTex.map,
      emissive: 0xffbc66,
      emissiveIntensity: 3.1,
      roughness: 0.24,
      metalness: 0.15,
      fog: false,
    })
  );

  const createAttenuatedConeMaterial = (opts: {
    color: number;
    opacity: number;
    axialPower: number;
    edgePower: number;
    coreFloor: number;
    sourceSoftStart: number;
    nearFadeMin: number;
    nearFadeMax: number;
    distFadeFactor: number;
  }): THREE.ShaderMaterial =>
    regMat(
      new THREE.ShaderMaterial({
        uniforms: {
          uColor: { value: new THREE.Color(opts.color) },
          uOpacity: { value: opts.opacity },
          uAxialPower: { value: opts.axialPower },
          uEdgePower: { value: opts.edgePower },
          uCoreFloor: { value: opts.coreFloor },
          uSourceSoftStart: { value: opts.sourceSoftStart },
          uFadeParams: {
            value: new THREE.Vector3(opts.nearFadeMin, opts.nearFadeMax, opts.distFadeFactor),
          },
        },
        vertexShader: /* glsl */ `
          varying vec2 vBeamUv;
          varying vec3 vNormalView;
          varying vec3 vViewPos;

          void main() {
            vBeamUv = uv;
            vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
            vViewPos = -mvPosition.xyz;
            vNormalView = normalize(normalMatrix * normal);
            gl_Position = projectionMatrix * mvPosition;
          }
        `,
        fragmentShader: /* glsl */ `
          uniform vec3 uColor;
          uniform float uOpacity;
          uniform float uAxialPower;
          uniform float uEdgePower;
          uniform float uCoreFloor;
          uniform float uSourceSoftStart;
          uniform vec3 uFadeParams;

          varying vec2 vBeamUv;
          varying vec3 vNormalView;
          varying vec3 vViewPos;

          void main() {
            float t = clamp(vBeamUv.y, 0.0, 1.0);
            float tipSoft = smoothstep(1.0, uSourceSoftStart, t);
            float endSoft = smoothstep(0.0, 0.92, t);
            float axial = tipSoft * endSoft * mix(uCoreFloor, 1.0, pow(t, uAxialPower));

            float viewLen = length(vViewPos);
            vec3 viewDir = viewLen > 0.0001 ? (vViewPos / viewLen) : vec3(0.0, 0.0, 1.0);
            vec3 normDir = normalize(vNormalView);
            float ndotv = abs(dot(normDir, viewDir));
            float edge = pow(clamp(ndotv, 0.0, 1.0), uEdgePower);

            float nearFade = smoothstep(uFadeParams.x, uFadeParams.y, viewLen);
            float farFade = exp(-uFadeParams.z * viewLen * viewLen);

            float alpha = uOpacity * axial * edge * nearFade * farFade;
            if (alpha <= 0.0008) discard;

            gl_FragColor = vec4(uColor, alpha);
            #include <tonemapping_fragment>
            #include <colorspace_fragment>
          }
        `,
        transparent: true,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        fog: false,
      })
    );

  const searchlightBeam = createAttenuatedConeMaterial({
    color: 0xffe4b0,
    opacity: 0.14,
    axialPower: 0.9,
    edgePower: 1.65,
    coreFloor: 0.22,
    sourceSoftStart: 0.96,
    nearFadeMin: 0.6,
    nearFadeMax: 4.5,
    distFadeFactor: 0.000008,
  });

  const trainHeadlightBeam = createAttenuatedConeMaterial({
    color: 0xffe4b0,
    opacity: 0.135,
    axialPower: 1.2,
    edgePower: 1.85,
    coreFloor: 0.08,
    sourceSoftStart: 0.945,
    nearFadeMin: 0.3,
    nearFadeMax: 2.2,
    distFadeFactor: 0.00011,
  });

  const carHeadlightBeam = createAttenuatedConeMaterial({
    color: 0xffe4ad,
    opacity: 0.085,
    axialPower: 1.45,
    edgePower: 2.0,
    coreFloor: 0.0,
    sourceSoftStart: 0.92,
    nearFadeMin: 0.2,
    nearFadeMax: 1.35,
    distFadeFactor: 0.00012,
  });

  const relicGlow = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xdfb164,
      bumpMap: metalBump,
      bumpScale: 0.7,
      emissive: 0xb8762a,
      emissiveIntensity: 0.75,
      roughness: 0.3,
      metalness: 0.85,
    })
  );

  const subwayTileWall = regMat(
    new THREE.MeshStandardMaterial({
      map: subTileTex.map,
      bumpMap: subTileTex.bumpMap,
      bumpScale: 5.8,
      roughnessMap: subTileTex.roughnessMap,
      roughness: 1.0,
      metalness: 0.04,
    })
  );

  const subwayFloor = regMat(
    new THREE.MeshStandardMaterial({
      map: subFloorTex.map,
      bumpMap: subFloorTex.bumpMap,
      bumpScale: 4.5,
      roughnessMap: subFloorTex.roughnessMap,
      roughness: 1.0,
      metalness: 0.04,
    })
  );

  const subwaySafetyYellow = regMat(
    new THREE.MeshStandardMaterial({
      map: subYellowTex.map,
      bumpMap: subYellowTex.bumpMap,
      bumpScale: 2.2,
      roughness: 0.78,
      metalness: 0.04,
    })
  );

  const subwayTrainBody = regMat(
    new THREE.MeshLambertMaterial({
      map: trainBodyTex.map,
    })
  );

  const subwayTrainBodyRed = regMat(
    new THREE.MeshLambertMaterial({
      map: trainBodyRedTex.map,
    })
  );

  const subwayTrainBodyBlue = regMat(
    new THREE.MeshLambertMaterial({
      map: trainBodyBlueTex.map,
    })
  );

  const subwayTrainBodyYellow = regMat(
    new THREE.MeshLambertMaterial({
      map: trainBodyYellowTex,
    })
  );

  const unionClockFace = regMat(
    new THREE.MeshLambertMaterial({
      map: unionClockTex.map,
      emissiveMap: unionClockTex.map,
      emissive: new THREE.Color(0xffdf9e),
      emissiveIntensity: 0.92,
    })
  );

  const unionDepartureBoard = regMat(
    new THREE.MeshLambertMaterial({
      map: unionBoardTex,
      emissiveMap: unionBoardTex,
      emissive: new THREE.Color(0xf0c980),
      emissiveIntensity: 0.72,
    })
  );

  const subwayWindowLit = regMat(
    new THREE.MeshStandardMaterial({
      map: subWinTex.map,
      bumpMap: subWinTex.bumpMap,
      bumpScale: 1.8,
      emissiveMap: subWinTex.map,
      emissive: 0xffad4a,
      emissiveIntensity: 2.4,
      roughness: 0.22,
      metalness: 0.15,
    })
  );

  const gravelBallast = regMat(
    new THREE.MeshStandardMaterial({
      map: ballastTex.map,
      bumpMap: ballastTex.bumpMap,
      bumpScale: 4.8,
      roughness: 0.96,
      metalness: 0.03,
    })
  );

  const hitInvisible = regMat(
    new THREE.MeshBasicMaterial({
      visible: false,
    })
  );

  const gownEmerald = regMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x154d3c,
      bumpMap: fabricBump,
      bumpScale: 1.35,
      roughness: 0.34,
      metalness: 0.14,
      sheen: 0.85,
      sheenRoughness: 0.35,
      sheenColor: new THREE.Color(0x3a9475),
    })
  );

  const gownGold = regMat(
    new THREE.MeshPhysicalMaterial({
      color: 0xb98d46,
      bumpMap: fabricBump,
      bumpScale: 1.5,
      roughness: 0.28,
      metalness: 0.44,
      sheen: 0.9,
      sheenRoughness: 0.28,
      sheenColor: new THREE.Color(0xf5d696),
    })
  );

  const gownSapphire = regMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x1b3056,
      bumpMap: fabricBump,
      bumpScale: 1.35,
      roughness: 0.34,
      metalness: 0.16,
      sheen: 0.85,
      sheenRoughness: 0.35,
      sheenColor: new THREE.Color(0x4b74b8),
    })
  );

  const tuxedoWool = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x16181e,
      bumpMap: fabricBump,
      bumpScale: 1.65,
      roughness: 0.76,
      metalness: 0.04,
    })
  );

  const tuxedoSatin = regMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x1b1e28,
      roughness: 0.24,
      metalness: 0.08,
      sheen: 0.92,
      sheenRoughness: 0.28,
      sheenColor: new THREE.Color(0x5e6c8c),
    })
  );

  const silkIvory = regMat(
    new THREE.MeshPhysicalMaterial({
      color: 0xded6c5,
      bumpMap: fabricBump,
      bumpScale: 0.9,
      roughness: 0.42,
      metalness: 0.06,
      sheen: 0.7,
      sheenRoughness: 0.4,
      sheenColor: new THREE.Color(0xf7f2e8),
    })
  );

  const furStole = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x4b3f39,
      bumpMap: furBump,
      bumpScale: 2.8,
      roughness: 0.94,
      metalness: 0.02,
    })
  );

  const porcelainSkin = regMat(
    new THREE.MeshStandardMaterial({
      color: PORCELAIN_SKIN_HEX,
      roughness: 0.45,
      metalness: 0.03,
    })
  );

  const femFaceTex = createMannequinFaceTextures(true);
  if (femFaceTex.map) regTex(femFaceTex.map);
  if (femFaceTex.bumpMap) regTex(femFaceTex.bumpMap);
  if (femFaceTex.roughnessMap) regTex(femFaceTex.roughnessMap);
  const porcelainFaceFem = regMat(
    new THREE.MeshStandardMaterial({
      color: femFaceTex.map ? 0xffffff : PORCELAIN_SKIN_HEX,
      map: femFaceTex.map ?? undefined,
      bumpMap: femFaceTex.bumpMap ?? undefined,
      bumpScale: 0.0022,
      roughnessMap: femFaceTex.roughnessMap ?? undefined,
      roughness: femFaceTex.roughnessMap ? 1.0 : 0.45,
      metalness: 0.03,
    })
  );

  const mascFaceTex = createMannequinFaceTextures(false);
  if (mascFaceTex.map) regTex(mascFaceTex.map);
  if (mascFaceTex.bumpMap) regTex(mascFaceTex.bumpMap);
  if (mascFaceTex.roughnessMap) regTex(mascFaceTex.roughnessMap);
  const porcelainFaceMasc = regMat(
    new THREE.MeshStandardMaterial({
      color: mascFaceTex.map ? 0xffffff : PORCELAIN_SKIN_HEX,
      map: mascFaceTex.map ?? undefined,
      bumpMap: mascFaceTex.bumpMap ?? undefined,
      bumpScale: 0.0024,
      roughnessMap: mascFaceTex.roughnessMap ?? undefined,
      roughness: mascFaceTex.roughnessMap ? 1.0 : 0.45,
      metalness: 0.03,
    })
  );

  const mannequinLip = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x994c4f,
      roughness: 0.34,
      metalness: 0.04,
    })
  );

  const mannequinBrow = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x221b18,
      roughness: 0.46,
      metalness: 0.02,
    })
  );

  const mannequinBlush = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xc89a87,
      roughness: 0.50,
      metalness: 0.02,
    })
  );

  const hairBlonde = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xb18e54,
      roughness: 0.46,
      metalness: 0.06,
    })
  );

  const hairChestnut = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x522e1d,
      roughness: 0.50,
      metalness: 0.04,
    })
  );

  const hairDark = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x1d1816,
      roughness: 0.42,
      metalness: 0.05,
    })
  );

  const midtownTweed = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x5c5347,
      bumpMap: fabricBump,
      bumpScale: 1.75,
      roughness: 0.86,
      metalness: 0.02,
    })
  );

  const midtownNavy = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x253347,
      bumpMap: fabricBump,
      bumpScale: 1.55,
      roughness: 0.80,
      metalness: 0.03,
    })
  );

  const midtownCamel = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x9b7e57,
      bumpMap: fabricBump,
      bumpScale: 1.5,
      roughness: 0.80,
      metalness: 0.02,
    })
  );

  const midtownClaret = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x6c2d34,
      bumpMap: fabricBump,
      bumpScale: 1.4,
      roughness: 0.72,
      metalness: 0.04,
    })
  );

  const midtownSage = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x476459,
      bumpMap: fabricBump,
      bumpScale: 1.45,
      roughness: 0.76,
      metalness: 0.03,
    })
  );

  const countryDenim = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x354964,
      bumpMap: fabricBump,
      bumpScale: 1.85,
      roughness: 0.88,
      metalness: 0.02,
    })
  );

  const countryFlannel = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x8e4c34,
      bumpMap: fabricBump,
      bumpScale: 1.7,
      roughness: 0.86,
      metalness: 0.02,
    })
  );

  const countryChambray = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x6a7d8d,
      bumpMap: fabricBump,
      bumpScale: 1.55,
      roughness: 0.84,
      metalness: 0.02,
    })
  );

  const countryCalico = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xa68964,
      bumpMap: fabricBump,
      bumpScale: 1.5,
      roughness: 0.82,
      metalness: 0.02,
    })
  );

  const countryApron = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xdbd5c7,
      bumpMap: fabricBump,
      bumpScale: 1.2,
      roughness: 0.82,
      metalness: 0.02,
    })
  );

  const countryStraw = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xc2a467,
      bumpMap: fabricBump,
      bumpScale: 2.1,
      roughness: 0.88,
      metalness: 0.02,
    })
  );

  const industrialCoverall = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x2a394b,
      bumpMap: fabricBump,
      bumpScale: 1.9,
      roughness: 0.86,
      metalness: 0.03,
    })
  );

  const industrialOlive = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x4c543c,
      bumpMap: fabricBump,
      bumpScale: 1.85,
      roughness: 0.88,
      metalness: 0.02,
    })
  );

  const industrialCharcoal = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x2d3036,
      bumpMap: fabricBump,
      bumpScale: 1.95,
      roughness: 0.89,
      metalness: 0.04,
    })
  );

  const industrialHelmetSteel = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x626972,
      roughness: 0.42,
      metalness: 0.64,
    })
  );

  const industrialHelmetAmber = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xbc882b,
      roughness: 0.4,
      metalness: 0.14,
    })
  );

  const industrialSafetyRed = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x912b26,
      bumpMap: fabricBump,
      bumpScale: 1.2,
      roughness: 0.58,
      metalness: 0.1,
    })
  );

  const leatherBrown = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x4f321e,
      roughness: 0.54,
      metalness: 0.06,
    })
  );

  const leatherBlack = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x18191d,
      roughness: 0.38,
      metalness: 0.08,
    })
  );

  const letterParchment = regMat(
    new THREE.MeshStandardMaterial({
      map: letterTex.map,
      bumpMap: letterTex.bumpMap,
      bumpScale: 1.6,
      roughnessMap: letterTex.roughnessMap,
      roughness: 0.88,
      metalness: 0.02,
      emissive: 0x453621,
      emissiveIntensity: 0.32,
    })
  );

  const waxSealCrimson = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x941e23,
      roughness: 0.36,
      metalness: 0.08,
      emissive: 0x3b080a,
      emissiveIntensity: 0.28,
    })
  );

  const hotelCarpet = regMat(
    new THREE.MeshStandardMaterial({
      map: hotelCarpetTex.map,
      bumpMap: hotelCarpetTex.bumpMap,
      bumpScale: 2.8,
      roughnessMap: hotelCarpetTex.roughnessMap,
      roughness: 1.0,
      metalness: 0.06,
    })
  );

  const hotelPlasterGilt = regMat(
    new THREE.MeshStandardMaterial({
      map: hotelPlasterTex.map,
      bumpMap: hotelPlasterTex.bumpMap,
      bumpScale: 4.4,
      roughness: 0.62,
      metalness: 0.16,
    })
  );

  const chandelierCrystal = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xfff0d1,
      emissive: 0xffc670,
      emissiveIntensity: 2.25,
      roughness: 0.15,
      metalness: 0.25,
    })
  );

  const hotelMirror = regMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x262d38,
      roughness: 0.05,
      metalness: 0.96,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
    })
  );

  const hotelDoorFrostedGlass = regMat(
    new THREE.MeshPhysicalMaterial({
      map: hotelDoorGlassTex.map,
      emissiveMap: hotelDoorGlassTex.emissiveMap,
      emissive: new THREE.Color(0xd9923b),
      emissiveIntensity: 0.65,
      bumpMap: hotelDoorGlassTex.bumpMap,
      bumpScale: 1.6,
      roughness: 0.24,
      metalness: 0.14,
      clearcoat: 0.85,
      clearcoatRoughness: 0.12,
    })
  );

  // Procedural shimmering water pool bump & frothy jet streak textures
  const waterBumpData = new Uint8Array(256 * 256 * 4);
  for (let y = 0; y < 256; y++) {
    for (let x = 0; x < 256; x++) {
      const u = (x / 256) * Math.PI * 2;
      const v = (y / 256) * Math.PI * 2;
      const wave =
        Math.sin(u * 4 + Math.cos(v * 3) * 0.9) * 0.32 +
        Math.cos(v * 5 - Math.sin(u * 2) * 0.8) * 0.28 +
        Math.sin((u + v) * 7) * 0.18 +
        Math.cos((u - v) * 9) * 0.12;
      const val = Math.max(0, Math.min(255, Math.round(128 + wave * 96)));
      const idx = (y * 256 + x) * 4;
      waterBumpData[idx] = val;
      waterBumpData[idx + 1] = val;
      waterBumpData[idx + 2] = val;
      waterBumpData[idx + 3] = 255;
    }
  }
  const fountainWaterBump = new THREE.DataTexture(waterBumpData, 256, 256, THREE.RGBAFormat);
  fountainWaterBump.wrapS = THREE.RepeatWrapping;
  fountainWaterBump.wrapT = THREE.RepeatWrapping;
  fountainWaterBump.repeat.set(3.5, 3.5);
  fountainWaterBump.anisotropy = maxAniso;
  fountainWaterBump.needsUpdate = true;
  regTex(fountainWaterBump);

  const fountainTimeUniform = { value: 0 };
  const waterFxEnabledUniform = { value: 1.0 };
  const fountainWater = regMat(
    new THREE.MeshLambertMaterial({
      color: 0x15444d,
      bumpMap: fountainWaterBump,
      bumpScale: 1.45,
      reflectivity: 0,
      emissive: 0x0c2e38,
      emissiveIntensity: 0.55,
    })
  );
  fountainWater.customProgramCacheKey = () => 'fountainWaterDiffuse';
  fountainWater.onBeforeCompile = (shader) => {
    shader.uniforms.uFountainTime = fountainTimeUniform;
    shader.uniforms.uWaterFxEnabled = waterFxEnabledUniform;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec2 vPoolUv;`
      )
      .replace(
        '#include <uv_vertex>',
        `#include <uv_vertex>
        vPoolUv = uv;`
      )
      .replace('#include <envmap_vertex>', '');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uFountainTime;
        uniform float uWaterFxEnabled;
        varying vec2 vPoolUv;`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        if (uWaterFxEnabled > 0.5) {
          float poolR = length(vPoolUv - vec2(0.5)) * 2.0;
          float rippleA = sin(poolR * 38.0 - uFountainTime * 5.2);
          float rippleB = sin(poolR * 62.0 - uFountainTime * 7.6 + 1.4);
          float crest = smoothstep(0.45, 0.98, rippleA * 0.55 + rippleB * 0.45);
          float splashRing = exp(-pow((poolR - 0.42) * 8.0, 2.0)) * 0.65 + exp(-pow((poolR - 0.68) * 7.0, 2.0)) * 0.55;
          totalEmissiveRadiance += vec3(0.14, 0.34, 0.38) * (crest * 0.55 + splashRing * (0.45 + 0.35 * crest));
        }`
      )
      .replace('#include <envmap_fragment>', '');
  };

  // Animated Atlantic Ocean surface (diffuse-only MeshLambertMaterial + vertex swell & seawall foam, no specular)
  const oceanBumpSize = 256;
  const oceanBumpData = new Uint8Array(oceanBumpSize * oceanBumpSize * 4);
  for (let y = 0; y < oceanBumpSize; y++) {
    for (let x = 0; x < oceanBumpSize; x++) {
      const u = (x / oceanBumpSize) * Math.PI * 2;
      const v = (y / oceanBumpSize) * Math.PI * 2;
      const w =
        Math.sin(u * 3 + v * 2 + Math.cos(u * 2 - v * 3) * 0.7) * 0.30 +
        Math.cos(u * 5 - v * 4) * 0.24 +
        Math.sin(u * 8 + v * 7) * 0.16 +
        Math.cos(v * 11 - u * 6) * 0.10;
      const val = Math.max(0, Math.min(255, Math.round(128 + w * 98)));
      const idx = (y * oceanBumpSize + x) * 4;
      oceanBumpData[idx] = val;
      oceanBumpData[idx + 1] = val;
      oceanBumpData[idx + 2] = val;
      oceanBumpData[idx + 3] = 255;
    }
  }
  const oceanBumpTex = new THREE.DataTexture(
    oceanBumpData,
    oceanBumpSize,
    oceanBumpSize,
    THREE.RGBAFormat
  );
  oceanBumpTex.wrapS = THREE.RepeatWrapping;
  oceanBumpTex.wrapT = THREE.RepeatWrapping;
  oceanBumpTex.repeat.set(38, 28);
  oceanBumpTex.anisotropy = maxAniso;
  oceanBumpTex.needsUpdate = true;
  regTex(oceanBumpTex);

  const oceanTimeUniform = { value: 0 };
  const oceanSunUniform = { value: 0 };
  const oceanWater = regMat(
    new THREE.MeshLambertMaterial({
      color: 0x071a28,
      bumpMap: oceanBumpTex,
      bumpScale: 2.1,
      reflectivity: 0,
      emissive: 0x051420,
      emissiveIntensity: 0.52,
    })
  );
  oceanWater.customProgramCacheKey = () => 'atlanticOceanWaterDiffuse_v2';
  oceanWater.onBeforeCompile = (shader) => {
    shader.uniforms.uOceanTime = oceanTimeUniform;
    shader.uniforms.uOceanSun = oceanSunUniform;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uOceanTime;
        varying vec3 vOceanWorldPos;
        varying float vOceanCrest;`
      )
      .replace(
        '#include <beginnormal_vertex>',
        `#include <beginnormal_vertex>
        vec3 wp0 = (modelMatrix * vec4(position, 1.0)).xyz;
        #ifdef USE_BUMPMAP
          vBumpMapUv = ( bumpMapTransform * vec3( wp0.x / 1750.0, -wp0.z / 960.0, 1.0 ) ).xy;
        #endif
        float wallCalmN = smoothstep(104.5, 114.0, wp0.z);
        float p1 = wp0.x * 0.14 + wp0.z * 0.21 - uOceanTime * 0.92;
        float p2 = -wp0.x * 0.23 + wp0.z * 0.18 - uOceanTime * 1.18;
        float p3 = wp0.x * 0.37 + wp0.z * 0.34 - uOceanTime * 1.55;
        float dHx = wallCalmN * (0.095 * 0.14 * cos(p1) - 0.065 * 0.23 * cos(p2) + 0.032 * 0.37 * cos(p3));
        float dHz = wallCalmN * (0.095 * 0.21 * cos(p1) + 0.065 * 0.18 * cos(p2) + 0.032 * 0.34 * cos(p3));
        objectNormal = normalize(vec3(-dHx * 1.6, 1.0, -dHz * 1.6));`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec3 wpV = (modelMatrix * vec4(position, 1.0)).xyz;
        float wallCalmV = smoothstep(104.5, 114.0, wpV.z);
        float w1 = sin(wpV.x * 0.14 + wpV.z * 0.21 - uOceanTime * 0.92) * 0.095;
        float w2 = sin(-wpV.x * 0.23 + wpV.z * 0.18 - uOceanTime * 1.18) * 0.065;
        float w3 = sin(wpV.x * 0.37 + wpV.z * 0.34 - uOceanTime * 1.55) * 0.032;
        float swell = (w1 + w2 + w3) * wallCalmV;
        transformed.y += swell;
        vOceanCrest = clamp((swell / 0.18) * 0.5 + 0.5, 0.0, 1.0);
        vOceanWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
      )
      .replace('#include <envmap_vertex>', '');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uOceanTime;
        uniform float uOceanSun;
        varying vec3 vOceanWorldPos;
        varying float vOceanCrest;`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        // Soft seafoam wash right along downtown/midtown seawall edge (z ~ 105), masked off in country beaches & open river canal mouth
        float hasSeawall = (1.0 - smoothstep(2768.0, 2774.0, abs(vOceanWorldPos.x))) * smoothstep(48.0, 54.0, abs(vOceanWorldPos.x + 525.0));
        float seawallBand = exp(-pow((vOceanWorldPos.z - 105.6) * 0.85, 2.0)) * hasSeawall;
        float foamPulse = 0.65 + 0.35 * sin(vOceanWorldPos.x * 0.32 - uOceanTime * 1.9);
        float foam = seawallBand * foamPulse * 0.28;
        vec3 crestTint = mix(vec3(0.18, 0.26, 0.34), vec3(0.46, 0.36, 0.28), uOceanSun);
        vec3 foamTint = mix(vec3(0.24, 0.32, 0.38), vec3(0.48, 0.44, 0.40), uOceanSun);
        totalEmissiveRadiance += crestTint * (vOceanCrest * (0.08 + 0.04 * uOceanSun)) + foamTint * foam;`
      )
      .replace('#include <envmap_fragment>', '');
  };

  // Full moonlit/sunlit specular Atlantic Ocean surface (MeshPhysicalMaterial + clearcoat + celestial glint)
  const oceanWaterSpecular = regMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x071a28,
      bumpMap: oceanBumpTex,
      bumpScale: 2.1,
      roughness: 0.13,
      metalness: 0.14,
      clearcoat: 1.0,
      clearcoatRoughness: 0.08,
      envMapIntensity: 1.75,
      emissive: 0x051420,
      emissiveIntensity: 0.52,
    })
  );
  oceanWaterSpecular.customProgramCacheKey = () => 'atlanticOceanWaterSpecular_v2';
  oceanWaterSpecular.onBeforeCompile = (shader) => {
    shader.uniforms.uOceanTime = oceanTimeUniform;
    shader.uniforms.uOceanSun = oceanSunUniform;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uOceanTime;
        varying vec3 vOceanWorldPos;
        varying float vOceanCrest;`
      )
      .replace(
        '#include <beginnormal_vertex>',
        `#include <beginnormal_vertex>
        vec3 wp0 = (modelMatrix * vec4(position, 1.0)).xyz;
        #ifdef USE_BUMPMAP
          vBumpMapUv = ( bumpMapTransform * vec3( wp0.x / 1750.0, -wp0.z / 960.0, 1.0 ) ).xy;
        #endif
        float wallCalmN = smoothstep(104.5, 114.0, wp0.z);
        float p1 = wp0.x * 0.14 + wp0.z * 0.21 - uOceanTime * 0.92;
        float p2 = -wp0.x * 0.23 + wp0.z * 0.18 - uOceanTime * 1.18;
        float p3 = wp0.x * 0.37 + wp0.z * 0.34 - uOceanTime * 1.55;
        float dHx = wallCalmN * (0.095 * 0.14 * cos(p1) - 0.065 * 0.23 * cos(p2) + 0.032 * 0.37 * cos(p3));
        float dHz = wallCalmN * (0.095 * 0.21 * cos(p1) + 0.065 * 0.18 * cos(p2) + 0.032 * 0.34 * cos(p3));
        objectNormal = normalize(vec3(-dHx * 1.6, 1.0, -dHz * 1.6));`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec3 wpV = (modelMatrix * vec4(position, 1.0)).xyz;
        float wallCalmV = smoothstep(104.5, 114.0, wpV.z);
        float w1 = sin(wpV.x * 0.14 + wpV.z * 0.21 - uOceanTime * 0.92) * 0.095;
        float w2 = sin(-wpV.x * 0.23 + wpV.z * 0.18 - uOceanTime * 1.18) * 0.065;
        float w3 = sin(wpV.x * 0.37 + wpV.z * 0.34 - uOceanTime * 1.55) * 0.032;
        float swell = (w1 + w2 + w3) * wallCalmV;
        transformed.y += swell;
        vOceanCrest = clamp((swell / 0.18) * 0.5 + 0.5, 0.0, 1.0);
        vOceanWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uOceanTime;
        uniform float uOceanSun;
        varying vec3 vOceanWorldPos;
        varying float vOceanCrest;`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        float chopA = sin(vOceanWorldPos.x * 0.85 + vOceanWorldPos.z * 1.15 - uOceanTime * 1.8);
        float chopB = cos(vOceanWorldPos.x * 1.45 - vOceanWorldPos.z * 0.92 + uOceanTime * 1.35);
        float facet = clamp(chopA * 0.5 + chopB * 0.5, -1.0, 1.0);
        vec3 viewDirW = normalize(cameraPosition - vOceanWorldPos);
        vec3 moonDirW = normalize(mix(vec3(-0.36, 0.84, 0.41), vec3(0.486, 0.562, -0.670), uOceanSun));
        vec3 microN = normalize(vec3(chopA * 0.075, 1.0, chopB * 0.075));
        vec3 halfV = normalize(moonDirW + viewDirW);
        float moonGlint = pow(max(dot(microN, halfV), 0.0), mix(42.0, 28.0, uOceanSun)) * mix(0.42, 0.72, uOceanSun);
        float glintSparkle = smoothstep(0.62, 0.98, facet) * pow(max(dot(vec3(0.0, 1.0, 0.0), halfV), 0.0), 10.0) * mix(0.24, 0.42, uOceanSun);
        float hasSeawall = (1.0 - smoothstep(2768.0, 2774.0, abs(vOceanWorldPos.x))) * smoothstep(48.0, 54.0, abs(vOceanWorldPos.x + 525.0));
        float seawallBand = exp(-pow((vOceanWorldPos.z - 105.6) * 0.85, 2.0)) * hasSeawall;
        float foamPulse = 0.65 + 0.35 * sin(vOceanWorldPos.x * 0.32 - uOceanTime * 1.9);
        float foam = seawallBand * foamPulse * 0.28;
        vec3 glintTint = mix(vec3(0.18, 0.26, 0.34), vec3(0.76, 0.54, 0.32), uOceanSun);
        vec3 foamTint = mix(vec3(0.24, 0.32, 0.38), vec3(0.48, 0.44, 0.40), uOceanSun);
        totalEmissiveRadiance += glintTint * (moonGlint + glintSparkle + vOceanCrest * 0.06) + foamTint * foam;`
      );
  };

  // Ultra-lightweight flat ocean fallback (no waves, no bumpMap, no specular/envMap shader)
  const oceanWaterFlat = regMat(
    new THREE.MeshLambertMaterial({
      color: 0x071a28,
      reflectivity: 0,
      emissive: 0x051420,
      emissiveIntensity: 0.48,
    })
  );
  oceanWaterFlat.customProgramCacheKey = () => 'atlanticOceanWaterFlat';
  oceanWaterFlat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <envmap_vertex>', '');
    shader.fragmentShader = shader.fragmentShader.replace('#include <envmap_fragment>', '');
  };

  let waterShaderMode: WaterShaderMode = 'waves';
  const oceanSpecularUniform = { value: 0.0 };

  const beachSurf = regMat(
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: true,
      uniforms: THREE.UniformsUtils.merge([
        THREE.UniformsLib.fog,
        {
          uOceanTime: { value: 0 },
          uWaterFxEnabled: { value: 1.0 },
          uOceanSpecular: { value: 0.0 },
          uOceanSun: { value: 0.0 },
        },
      ]),
      vertexShader: `
        #include <common>
        #include <fog_pars_vertex>
        uniform float uOceanTime;
        uniform float uWaterFxEnabled;
        varying vec2 vSurfUv;
        varying vec3 vSurfWorldPos;
        void main() {
          vSurfUv = uv;
          vec3 pos = position;
          vec4 wp = modelMatrix * vec4(pos, 1.0);
          // Match oceanWater vertex swell exactly so surf never dips under beachWaterMesh or disagrees with oceanMesh
          float wallCalmV = smoothstep(104.5, 114.0, wp.z);
          float w1 = sin(wp.x * 0.14 + wp.z * 0.21 - uOceanTime * 0.92) * 0.095;
          float w2 = sin(-wp.x * 0.23 + wp.z * 0.18 - uOceanTime * 1.18) * 0.065;
          float w3 = sin(wp.x * 0.37 + wp.z * 0.34 - uOceanTime * 1.55) * 0.032;
          pos.y += (w1 + w2 + w3) * wallCalmV * uWaterFxEnabled;
          vec4 wp2 = modelMatrix * vec4(pos, 1.0);
          vSurfWorldPos = wp2.xyz;
          vec4 mvPosition = viewMatrix * wp2;
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }
      `,
      fragmentShader: `
        #include <common>
        #include <fog_pars_fragment>
        uniform float uOceanTime;
        uniform float uWaterFxEnabled;
        uniform float uOceanSpecular;
        uniform float uOceanSun;
        varying vec2 vSurfUv;
        varying vec3 vSurfWorldPos;

        float surfHash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
        }

        float surfNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          float a = surfHash(i);
          float b = surfHash(i + vec2(1.0, 0.0));
          float c = surfHash(i + vec2(0.0, 1.0));
          float d = surfHash(i + vec2(1.0, 1.0));
          return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
        }

        void main() {
          float wx = vSurfUv.x;
          float t = vSurfUv.y; // 0 = upper swash reach, 0.5 = waterline, 1.0 = outer surf fade

          // Rhythmic lapping swash rolling diagonally up & down the wiggling sandy beach
          float phaseA = uOceanTime * 1.35 + wx * 0.065 + sin(wx * 0.16) * 0.9;
          float surgeA = 0.5 + 0.5 * sin(phaseA);
          float incomingA = 0.5 + 0.5 * cos(phaseA);

          float phaseB = uOceanTime * 0.95 - wx * 0.045 + 2.3;
          float surgeB = 0.5 + 0.5 * sin(phaseB);

          // Wave leading edge washes well up the wet sand (t ~ 0.08) and recedes smoothly (t ~ 0.52)
          float lace = (surfNoise(vec2(wx * 0.45, uOceanTime * 0.42)) - 0.5) * 0.07;
          float waveFront = 0.50 - surgeA * 0.36 - surgeB * 0.07 + lace;

          // Translucent water sheet behind the advancing wave front
          float waterMask = smoothstep(waveFront - 0.03, waveFront + 0.04, t);
          float deepDepth = smoothstep(0.42, 0.94, t);

          // Crisp lacy sea-foam crest along the leading lapping edge
          float fineFoam = surfNoise(vec2(wx * 1.6, t * 14.0 - uOceanTime * 1.1));
          float foamBand = exp(-pow((t - (waveFront + 0.025)) / 0.062, 2.0));
          float foamLace = foamBand * smoothstep(0.18, 0.72, fineFoam + incomingA * 0.35);

          // Secondary rolling wave crest trailing behind the primary swash
          float wave2Pos = waveFront + 0.24 + 0.045 * sin(wx * 0.22 - uOceanTime * 1.65);
          float ripple2 = exp(-pow((t - wave2Pos) / 0.042, 2.0)) *
            smoothstep(0.32, 0.80, surfNoise(vec2(wx * 1.25, t * 11.0 + uOceanTime * 0.75))) * 0.68;

          // Shallow-to-deep coastal teal water matching oceanWater tone + mode-matched glint
          vec3 shallowCol = mix(vec3(0.11, 0.25, 0.34), vec3(0.24, 0.42, 0.48), uOceanSun);
          vec3 deepCol = mix(vec3(0.035, 0.10, 0.16), vec3(0.095, 0.23, 0.33), uOceanSun);
          vec3 waterCol = mix(shallowCol, deepCol, deepDepth);

          float glint = pow(max(0.0, sin(wx * 0.85 + vSurfWorldPos.z * 1.15 - uOceanTime * 2.0)), 5.0) *
            0.22 * waterMask * uWaterFxEnabled * (0.25 + 0.75 * uOceanSpecular);
          vec3 glintCol = mix(vec3(0.85, 0.92, 1.0), vec3(1.0, 0.82, 0.56), uOceanSun);
          vec3 foamCol = mix(vec3(0.84, 0.92, 0.98), vec3(0.98, 0.94, 0.88), uOceanSun);

          float totalFoam = clamp(foamLace * (0.68 + 0.32 * incomingA) + ripple2, 0.0, 0.96);
          vec3 col = mix(waterCol + glintCol * glint, foamCol, totalFoam);

          // Fade smoothly to 0 at seaward edge so swash blends seamlessly onto the real oceanWater plane
          float seaFade = 1.0 - smoothstep(0.58, 1.0, t);
          float swashWaterAlpha = waterMask * (1.0 - smoothstep(0.46, 0.72, t)) * 0.52;
          float alpha = max(swashWaterAlpha, totalFoam * 0.92) * seaFade;

          if (alpha < 0.01) discard;
          gl_FragColor = vec4(col, alpha);
          #include <fog_fragment>
        }
      `,
    })
  );
  // Share live uniform wrappers directly (UniformsUtils.merge deep-clones uniform objects!)
  beachSurf.uniforms.uOceanTime = oceanTimeUniform;
  beachSurf.uniforms.uWaterFxEnabled = waterFxEnabledUniform;
  beachSurf.uniforms.uOceanSpecular = oceanSpecularUniform;
  beachSurf.uniforms.uOceanSun = oceanSunUniform;

  const syncOceanSpecularUniform = (): void => {
    oceanSpecularUniform.value =
      waterShaderMode === 'specular' && highlightsEnabled ? 1.0 : 0.0;
  };

  const setWaterShaderMode = (mode: WaterShaderMode): void => {
    waterShaderMode = mode;
    const animated = mode !== 'flat';
    waterFxEnabledUniform.value = animated ? 1.0 : 0.0;
    fountainWater.bumpScale = animated ? 1.45 : 0;
    syncOceanSpecularUniform();
  };

  const setHighlightsEnabled = (enabled: boolean): void => {
    if (highlightsEnabled === enabled) return;
    highlightsEnabled = enabled;
    for (let i = 0; i < materials.length; i++) {
      applyHighlightStateToMaterial(materials[i], enabled);
    }
    syncOceanSpecularUniform();
  };

  const updateFountainWater = (elapsed: number): void => {
    if (waterShaderMode === 'flat') return;
    fountainTimeUniform.value = elapsed;
    fountainWaterBump.offset.set(
      Math.sin(elapsed * 0.28) * 0.08,
      (elapsed * 0.045) % 1
    );
  };

  const updateOceanWater = (elapsed: number): void => {
    if (waterShaderMode === 'flat') return;
    oceanTimeUniform.value = elapsed;
    oceanBumpTex.offset.set(
      (elapsed * 0.012) % 1,
      (elapsed * 0.018) % 1
    );
  };

  const _oceanNightColor = new THREE.Color(0x071a28);
  const _oceanDawnColor = new THREE.Color(0x164462);
  const _oceanNightEmissive = new THREE.Color(0x051420);
  const _oceanDawnEmissive = new THREE.Color(0x173146);
  const SEARCHLIGHT_BEAM_BASE_OPACITY = 0.14;
  const CAR_HEADLIGHT_BEAM_BASE_OPACITY = 0.085;
  let lastAtmosphereSun = -1;
  const setAtmosphereSun = (sunAmount: number): void => {
    const clamped = THREE.MathUtils.clamp(sunAmount, 0, 1);
    if (Math.abs(clamped - lastAtmosphereSun) < 0.0005) return;
    lastAtmosphereSun = clamped;
    oceanSunUniform.value = clamped;
    oceanWater.color.copy(_oceanNightColor).lerp(_oceanDawnColor, clamped);
    oceanWater.emissive.copy(_oceanNightEmissive).lerp(_oceanDawnEmissive, clamped);
    oceanWaterSpecular.color.copy(oceanWater.color);
    oceanWaterSpecular.emissive.copy(oceanWater.emissive);
    oceanWaterFlat.color.copy(oceanWater.color);
    oceanWaterFlat.emissive.copy(oceanWater.emissive);
    // Disable above-ground volumetric searchlight & car/truck/jeep headlight cones in Dawn/daytime
    // (trainHeadlightBeam stays active so underground subway trains keep their beams)
    const surfaceNightFactor = THREE.MathUtils.clamp(1.0 - clamped * 2.2, 0, 1);
    searchlightBeam.uniforms.uOpacity.value = SEARCHLIGHT_BEAM_BASE_OPACITY * surfaceNightFactor;
    carHeadlightBeam.uniforms.uOpacity.value = CAR_HEADLIGHT_BEAM_BASE_OPACITY * surfaceNightFactor;
  };

  const marqueeCache = new Map<string, THREE.MeshStandardMaterial>();
  const signCache = new Map<string, THREE.MeshStandardMaterial>();
  const subwaySignCache = new Map<string, THREE.MeshStandardMaterial>();
  const redLineSignCache = new Map<string, THREE.MeshStandardMaterial>();
  const blueLineSignCache = new Map<string, THREE.MeshStandardMaterial>();
  const yellowLineSignCache = new Map<string, THREE.MeshStandardMaterial>();
  const unionSignCache = new Map<string, THREE.MeshStandardMaterial>();
  const greenTransferSignCache = new Map<string, THREE.MeshStandardMaterial>();
  const streetcarStopSignCache = new Map<string, THREE.MeshStandardMaterial>();
  const streetcarDestSignCache = new Map<string, THREE.MeshLambertMaterial>();
  const posterCache = new Map<number, THREE.MeshStandardMaterial>();
  const storefrontSignCache = new Map<string, THREE.MeshStandardMaterial>();

  const createMarqueeMaterial = (hotelName: string): THREE.MeshStandardMaterial => {
    if (marqueeCache.has(hotelName)) return marqueeCache.get(hotelName)!;
    const [canvas, ctx] = makeCanvas(512, 128);
    const [bCanvas, bCtx] = makeCanvas(512, 128);
    ctx.fillStyle = '#171513';
    ctx.fillRect(0, 0, 512, 128);
    bCtx.fillStyle = '#555555';
    bCtx.fillRect(0, 0, 512, 128);

    ctx.strokeStyle = '#c89b54';
    ctx.lineWidth = 6;
    ctx.strokeRect(8, 8, 496, 112);
    ctx.lineWidth = 2;
    ctx.strokeRect(16, 16, 480, 96);

    bCtx.strokeStyle = '#ebebeb';
    bCtx.lineWidth = 7;
    bCtx.strokeRect(8, 8, 496, 112);

    for (let x = 28; x < 490; x += 22) {
      ctx.fillStyle = x % 44 === 0 ? '#f4c77b' : '#4a3c28';
      ctx.beginPath();
      ctx.arc(x, 22, 3, 0, Math.PI * 2);
      ctx.arc(x, 106, 3, 0, Math.PI * 2);
      ctx.fill();

      bCtx.fillStyle = '#ffffff';
      bCtx.beginPath();
      bCtx.arc(x, 22, 3.5, 0, Math.PI * 2);
      bCtx.arc(x, 106, 3.5, 0, Math.PI * 2);
      bCtx.fill();
    }

    ctx.fillStyle = '#eadbc4';
    ctx.font = 'bold 34px "Playfair Display", Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(hotelName.toUpperCase(), 256, 65, 440);

    bCtx.fillStyle = '#d4d4d4';
    bCtx.font = 'bold 34px "Playfair Display", Georgia, serif';
    bCtx.textAlign = 'center';
    bCtx.textBaseline = 'middle';
    bCtx.fillText(hotelName.toUpperCase(), 256, 65, 440);

    ctx.fillStyle = 'rgba(10, 10, 12, 0.35)';
    ctx.fillRect(0, 0, 70, 128);
    ctx.fillRect(420, 40, 92, 88);

    const tex = regTex(configureColorTexture(canvas, maxAniso, 1, 1));
    const bump = regTex(configureDataTexture(bCanvas, maxAniso, 1, 1));
    const mat = regMat(
      applyDistanceFade(
        new THREE.MeshStandardMaterial({
          map: tex,
          bumpMap: bump,
          bumpScale: 1.5,
          emissiveMap: tex,
          emissive: new THREE.Color(0x6b4b22),
          emissiveIntensity: 0.65,
          roughness: 0.54,
          metalness: 0.4,
        })
      )
    );
    marqueeCache.set(hotelName, mat);
    return mat;
  };

  const createEvacuationWallSignMaterial = (code: string): THREE.MeshStandardMaterial => {
    if (signCache.has(code)) return signCache.get(code)!;
    const [canvas, ctx] = makeCanvas(256, 128);
    const [bCanvas, bCtx] = makeCanvas(256, 128);
    ctx.fillStyle = '#332e2a';
    ctx.fillRect(0, 0, 256, 128);
    ctx.strokeStyle = 'rgba(220, 210, 192, 0.72)';
    ctx.lineWidth = 3;
    ctx.strokeRect(10, 10, 236, 108);
    ctx.fillStyle = 'rgba(224, 214, 194, 0.85)';
    ctx.font = 'bold 20px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.fillText('SECTOR EVACUATED', 128, 48);
    ctx.font = '18px monospace';
    ctx.fillText(code, 128, 82);

    bCtx.fillStyle = '#505050';
    bCtx.fillRect(0, 0, 256, 128);
    bCtx.strokeStyle = '#ececec';
    bCtx.lineWidth = 5;
    bCtx.strokeRect(10, 10, 236, 108);
    bCtx.fillStyle = '#d8d8d8';
    bCtx.font = 'bold 20px Georgia, serif';
    bCtx.textAlign = 'center';
    bCtx.fillText('SECTOR EVACUATED', 128, 48);
    bCtx.font = '18px monospace';
    bCtx.fillText(code, 128, 82);

    const tex = regTex(configureColorTexture(canvas, maxAniso, 1, 1));
    const bump = regTex(configureDataTexture(bCanvas, maxAniso, 1, 1));
    const mat = regMat(
      applyDistanceFade(
        new THREE.MeshStandardMaterial({
          map: tex,
          bumpMap: bump,
          bumpScale: 1.4,
          roughness: 0.92,
          metalness: 0.04,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1,
        })
      )
    );
    signCache.set(code, mat);
    return mat;
  };

  const createSubwaySignMaterial = (stationName: string): THREE.MeshStandardMaterial => {
    if (subwaySignCache.has(stationName)) return subwaySignCache.get(stationName)!;
    const [canvas, ctx] = makeCanvas(512, 128);
    const [bCanvas, bCtx] = makeCanvas(512, 128);

    // Classic 1930s NYC IRT emerald & black enamel plaque
    ctx.fillStyle = '#112a21';
    ctx.fillRect(0, 0, 512, 128);
    bCtx.fillStyle = '#484848';
    bCtx.fillRect(0, 0, 512, 128);

    ctx.strokeStyle = '#c89b54';
    ctx.lineWidth = 5;
    ctx.strokeRect(8, 8, 496, 112);

    ctx.strokeStyle = '#e5dcc8';
    ctx.lineWidth = 2;
    ctx.strokeRect(16, 16, 480, 96);

    bCtx.strokeStyle = '#f2f2f2';
    bCtx.lineWidth = 7;
    bCtx.strokeRect(8, 8, 496, 112);

    // Corner green/gold mosaic medallions
    ctx.fillStyle = '#255c47';
    ctx.fillRect(22, 22, 46, 84);
    ctx.fillRect(444, 22, 46, 84);
    bCtx.fillStyle = '#bcbcbc';
    bCtx.fillRect(22, 22, 46, 84);
    bCtx.fillRect(444, 22, 46, 84);

    ctx.fillStyle = '#c89b54';
    ctx.font = 'bold 14px monospace';
    ctx.textAlign = 'center';
    ctx.fillText('IRT · SUBWAY', 256, 36);

    ctx.fillStyle = '#f3ece0';
    ctx.font = 'bold 30px "Playfair Display", Georgia, serif';
    ctx.textBaseline = 'middle';
    ctx.fillText(stationName.toUpperCase(), 256, 76, 360);

    bCtx.fillStyle = '#e2e2e2';
    bCtx.font = 'bold 30px "Playfair Display", Georgia, serif';
    bCtx.textAlign = 'center';
    bCtx.textBaseline = 'middle';
    bCtx.fillText(stationName.toUpperCase(), 256, 76, 360);

    const tex = regTex(configureColorTexture(canvas, maxAniso, 1, 1));
    const bump = regTex(configureDataTexture(bCanvas, maxAniso, 1, 1));
    const mat = regMat(
      applyDistanceFade(
        new THREE.MeshStandardMaterial({
          map: tex,
          bumpMap: bump,
          bumpScale: 1.5,
          emissiveMap: tex,
          emissive: new THREE.Color(0x527d65),
          emissiveIntensity: 0.52,
          roughness: 0.42,
          metalness: 0.25,
        })
      )
    );
    subwaySignCache.set(stationName, mat);
    return mat;
  };

  const createRedLineSignMaterial = (
    label: string,
    subtitle?: string
  ): THREE.MeshStandardMaterial => {
    const cacheKey = `${label}||${subtitle ?? ''}`;
    if (redLineSignCache.has(cacheKey)) return redLineSignCache.get(cacheKey)!;
    const [canvas, ctx] = makeCanvas(512, 128);
    const [bCanvas, bCtx] = makeCanvas(512, 128);

    // Crimson & gold 45° Diagonal Red Line enamel mosaic plaque
    ctx.fillStyle = '#360d12';
    ctx.fillRect(0, 0, 512, 128);
    bCtx.fillStyle = '#484848';
    bCtx.fillRect(0, 0, 512, 128);

    ctx.strokeStyle = '#d8a656';
    ctx.lineWidth = 5;
    ctx.strokeRect(8, 8, 496, 112);

    ctx.strokeStyle = '#f2e4cc';
    ctx.lineWidth = 2;
    ctx.strokeRect(16, 16, 480, 96);

    bCtx.strokeStyle = '#f2f2f2';
    bCtx.lineWidth = 7;
    bCtx.strokeRect(8, 8, 496, 112);

    ctx.fillStyle = '#8c1d28';
    ctx.fillRect(22, 22, 46, 84);
    ctx.fillRect(444, 22, 46, 84);
    bCtx.fillStyle = '#bcbcbc';
    bCtx.fillRect(22, 22, 46, 84);
    bCtx.fillRect(444, 22, 46, 84);

    if (subtitle) {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#f8f0e2';
      ctx.font = 'bold 23px "Playfair Display", Georgia, serif';
      ctx.fillText(label.toUpperCase(), 256, 46, 368);
      ctx.fillStyle = '#f0c67a';
      ctx.font = 'bold 18px monospace';
      ctx.fillText(subtitle.toUpperCase(), 256, 88, 368);

      bCtx.textAlign = 'center';
      bCtx.textBaseline = 'middle';
      bCtx.fillStyle = '#e2e2e2';
      bCtx.font = 'bold 23px "Playfair Display", Georgia, serif';
      bCtx.fillText(label.toUpperCase(), 256, 46, 368);
      bCtx.font = 'bold 18px monospace';
      bCtx.fillText(subtitle.toUpperCase(), 256, 88, 368);
    } else {
      ctx.fillStyle = '#f0c67a';
      ctx.font = 'bold 14px monospace';
      ctx.textAlign = 'center';
      ctx.fillText('IRT · 45° RED LINE', 256, 36);

      ctx.fillStyle = '#f8f0e2';
      ctx.font = 'bold 28px "Playfair Display", Georgia, serif';
      ctx.textBaseline = 'middle';
      ctx.fillText(label.toUpperCase(), 256, 76, 360);

      bCtx.fillStyle = '#e2e2e2';
      bCtx.font = 'bold 28px "Playfair Display", Georgia, serif';
      bCtx.textAlign = 'center';
      bCtx.textBaseline = 'middle';
      bCtx.fillText(label.toUpperCase(), 256, 76, 360);
    }

    const tex = regTex(configureColorTexture(canvas, maxAniso, 1, 1));
    const bump = regTex(configureDataTexture(bCanvas, maxAniso, 1, 1));
    const mat = regMat(
      applyDistanceFade(
        new THREE.MeshStandardMaterial({
          map: tex,
          bumpMap: bump,
          bumpScale: 1.5,
          emissiveMap: tex,
          emissive: new THREE.Color(0x9a3d38),
          emissiveIntensity: 0.65,
          roughness: 0.4,
          metalness: 0.25,
        })
      )
    );
    redLineSignCache.set(cacheKey, mat);
    return mat;
  };

  const createBlueLineSignMaterial = (
    label: string,
    subtitle?: string
  ): THREE.MeshStandardMaterial => {
    const cacheKey = `${label}||${subtitle ?? ''}`;
    if (blueLineSignCache.has(cacheKey)) return blueLineSignCache.get(cacheKey)!;
    const [canvas, ctx] = makeCanvas(512, 128);
    const [bCanvas, bCtx] = makeCanvas(512, 128);

    // Royal lapis-blue, turquoise faience & gold Egyptian Revival Blue Line Loop vitreous enamel mosaic plaque
    ctx.fillStyle = '#0c2142';
    ctx.fillRect(0, 0, 512, 128);
    bCtx.fillStyle = '#484848';
    bCtx.fillRect(0, 0, 512, 128);

    // Outer stepped gold & turquoise Egyptian mosaic border
    ctx.strokeStyle = '#dca94c';
    ctx.lineWidth = 6;
    ctx.strokeRect(7, 7, 498, 114);

    // Alternating turquoise & lapis Egyptian block border along top & bottom rails
    for (let bx = 18; bx < 494; bx += 20) {
      ctx.fillStyle = (bx / 20) % 2 === 0 ? '#1d8a88' : '#184b96';
      ctx.fillRect(bx, 12, 14, 5);
      ctx.fillRect(bx, 111, 14, 5);
    }

    ctx.strokeStyle = '#e8c474';
    ctx.lineWidth = 2;
    ctx.strokeRect(16, 19, 480, 90);

    bCtx.strokeStyle = '#f2f2f2';
    bCtx.lineWidth = 7;
    bCtx.strokeRect(7, 7, 498, 114);

    // Left & right lapis-and-gold Egyptian Lotus blossom cartouche end panels
    for (const px of [22, 444]) {
      ctx.fillStyle = '#15448c';
      ctx.fillRect(px, 24, 46, 80);
      ctx.strokeStyle = '#d8a64c';
      ctx.lineWidth = 2;
      ctx.strokeRect(px + 2, 26, 42, 76);
      bCtx.fillStyle = '#bcbcbc';
      bCtx.fillRect(px, 24, 46, 80);

      // Stylized gold & turquoise lotus blossom icon
      const cxL = px + 23;
      const cyL = 68;
      ctx.fillStyle = '#e2b65a';
      ctx.fillRect(cxL - 3, cyL + 10, 6, 18); // stem
      ctx.fillStyle = '#259e98';
      ctx.beginPath();
      ctx.moveTo(cxL, cyL - 22);
      ctx.lineTo(cxL - 15, cyL + 8);
      ctx.lineTo(cxL + 15, cyL + 8);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#ecc268';
      ctx.beginPath();
      ctx.moveTo(cxL, cyL - 24);
      ctx.lineTo(cxL - 8, cyL + 8);
      ctx.lineTo(cxL + 8, cyL + 8);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#f5d88e';
      ctx.beginPath();
      ctx.arc(cxL, cyL - 28, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Subtle miniature gold winged-sun emblem at top center
    ctx.fillStyle = '#e5b85c';
    ctx.beginPath();
    ctx.arc(256, 26, 4.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#d8aa50';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(222, 26);
    ctx.lineTo(250, 26);
    ctx.moveTo(262, 26);
    ctx.lineTo(290, 26);
    ctx.moveTo(230, 29);
    ctx.lineTo(250, 28);
    ctx.moveTo(262, 28);
    ctx.lineTo(282, 29);
    ctx.stroke();

    if (subtitle) {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#f5f0e2';
      ctx.font = 'bold 23px "Playfair Display", Georgia, serif';
      ctx.fillText(label.toUpperCase(), 256, 54, 360);
      ctx.fillStyle = '#f0cc84';
      ctx.font = 'bold 17px monospace';
      ctx.fillText(subtitle.toUpperCase(), 256, 89, 360);

      bCtx.textAlign = 'center';
      bCtx.textBaseline = 'middle';
      bCtx.fillStyle = '#e2e2e2';
      bCtx.font = 'bold 23px "Playfair Display", Georgia, serif';
      bCtx.fillText(label.toUpperCase(), 256, 54, 360);
      bCtx.font = 'bold 17px monospace';
      bCtx.fillText(subtitle.toUpperCase(), 256, 89, 360);
    } else {
      ctx.fillStyle = '#f0cc84';
      ctx.font = 'bold 13px monospace';
      ctx.textAlign = 'center';
      ctx.fillText('IRT · BLUE LINE LOOP', 256, 45);

      ctx.fillStyle = '#f5f0e2';
      ctx.font = 'bold 27px "Playfair Display", Georgia, serif';
      ctx.textBaseline = 'middle';
      ctx.fillText(label.toUpperCase(), 256, 79, 356);

      bCtx.fillStyle = '#e2e2e2';
      bCtx.font = 'bold 27px "Playfair Display", Georgia, serif';
      bCtx.textAlign = 'center';
      bCtx.textBaseline = 'middle';
      bCtx.fillText(label.toUpperCase(), 256, 79, 356);
    }

    const tex = regTex(configureColorTexture(canvas, maxAniso, 1, 1));
    const bump = regTex(configureDataTexture(bCanvas, maxAniso, 1, 1));
    const mat = regMat(
      applyDistanceFade(
        new THREE.MeshStandardMaterial({
          map: tex,
          bumpMap: bump,
          bumpScale: 1.5,
          emissiveMap: tex,
          emissive: new THREE.Color(0x3a6eb8),
          emissiveIntensity: 0.68,
          roughness: 0.4,
          metalness: 0.25,
        })
      )
    );
    blueLineSignCache.set(cacheKey, mat);
    return mat;
  };

  const createYellowLineSignMaterial = (label: string): THREE.MeshStandardMaterial => {
    if (yellowLineSignCache.has(label)) return yellowLineSignCache.get(label)!;
    const [canvas, ctx] = makeCanvas(512, 128);
    const [bCanvas, bCtx] = makeCanvas(512, 128);

    // 1930s Art Deco Streamliner charcoal-navy, ochre-gold & brushed-chrome enamel plaque
    ctx.fillStyle = '#141922';
    ctx.fillRect(0, 0, 512, 128);
    bCtx.fillStyle = '#484848';
    bCtx.fillRect(0, 0, 512, 128);

    ctx.strokeStyle = '#e0b34c';
    ctx.lineWidth = 5;
    ctx.strokeRect(8, 8, 496, 112);

    ctx.strokeStyle = '#c8d4e2';
    ctx.lineWidth = 2;
    ctx.strokeRect(16, 16, 480, 96);

    // Art Deco stepped chrome corner accents
    ctx.fillStyle = '#b9c6d4';
    for (const sx of [16, 482]) {
      for (const sy of [16, 98]) {
        ctx.fillRect(sx, sy, 14, 14);
      }
    }

    bCtx.strokeStyle = '#f2f2f2';
    bCtx.lineWidth = 7;
    bCtx.strokeRect(8, 8, 496, 112);

    // Left & right circular yellow 'M' medallions with Art Deco triple chrome speed-wings
    for (const cxBadge of [48, 464]) {
      const dir = cxBadge < 256 ? 1 : -1;
      for (let b = 0; b < 3; b++) {
        const wy = 24 + b * 6;
        const wLen = 46 - b * 10;
        ctx.fillStyle = b === 1 ? '#eef4fa' : '#96a5b6';
        ctx.fillRect(cxBadge + (dir > 0 ? 28 : -28 - wLen), wy, wLen, 3);
      }

      ctx.fillStyle = '#d9a520';
      ctx.beginPath();
      ctx.arc(cxBadge, 64, 22, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#eef4fa';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = '#18140c';
      ctx.font = 'bold 26px Georgia, serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('M', cxBadge, 65);

      bCtx.fillStyle = '#e8e8e8';
      bCtx.beginPath();
      bCtx.arc(cxBadge, 64, 22, 0, Math.PI * 2);
      bCtx.fill();
    }

    ctx.fillStyle = '#e8bd55';
    ctx.font = 'bold 14px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText('YELLOW LINE · HANGING MONORAIL', 256, 36);

    ctx.fillStyle = '#fbf2d8';
    ctx.font = 'bold 26px "Playfair Display", Georgia, serif';
    ctx.textBaseline = 'middle';
    ctx.fillText(label.toUpperCase(), 256, 76, 344);

    bCtx.fillStyle = '#e2e2e2';
    bCtx.font = 'bold 26px "Playfair Display", Georgia, serif';
    bCtx.textAlign = 'center';
    bCtx.textBaseline = 'middle';
    bCtx.fillText(label.toUpperCase(), 256, 76, 344);

    const tex = regTex(configureColorTexture(canvas, maxAniso, 1, 1));
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    const bump = regTex(configureDataTexture(bCanvas, maxAniso, 1, 1));
    bump.wrapS = THREE.ClampToEdgeWrapping;
    bump.wrapT = THREE.ClampToEdgeWrapping;
    const mat = regMat(
      applyDistanceFade(
        new THREE.MeshStandardMaterial({
          map: tex,
          bumpMap: bump,
          bumpScale: 1.5,
          emissiveMap: tex,
          emissive: new THREE.Color(0x9a7b34),
          emissiveIntensity: 0.85,
          roughness: 0.4,
          metalness: 0.25,
        })
      )
    );
    yellowLineSignCache.set(label, mat);
    return mat;
  };

  const createUnionSignMaterial = (
    title: string,
    subtitle = 'GRAND CENTRAL CONCOURSE'
  ): THREE.MeshStandardMaterial => {
    const cacheKey = `${title}||${subtitle}`;
    if (unionSignCache.has(cacheKey)) return unionSignCache.get(cacheKey)!;
    const [canvas, ctx] = makeCanvas(512, 128);
    const [bCanvas, bCtx] = makeCanvas(512, 128);

    ctx.fillStyle = '#141210';
    ctx.fillRect(0, 0, 512, 128);
    bCtx.fillStyle = '#4c4c4c';
    bCtx.fillRect(0, 0, 512, 128);

    ctx.strokeStyle = '#d4a254';
    ctx.lineWidth = 6;
    ctx.strokeRect(8, 8, 496, 112);
    ctx.strokeStyle = '#f2dec0';
    ctx.lineWidth = 2;
    ctx.strokeRect(16, 16, 480, 96);

    bCtx.strokeStyle = '#f2f2f2';
    bCtx.lineWidth = 7;
    bCtx.strokeRect(8, 8, 496, 112);

    ctx.fillStyle = '#735325';
    ctx.fillRect(22, 22, 34, 84);
    ctx.fillRect(456, 22, 34, 84);

    ctx.fillStyle = '#d4a254';
    ctx.font = 'bold 14px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(subtitle.toUpperCase(), 256, 36, 390);

    ctx.fillStyle = '#f7ebd4';
    ctx.font = 'bold 31px "Playfair Display", Georgia, serif';
    ctx.textBaseline = 'middle';
    ctx.fillText(title.toUpperCase(), 256, 78, 390);

    bCtx.fillStyle = '#e0e0e0';
    bCtx.font = 'bold 31px "Playfair Display", Georgia, serif';
    bCtx.textAlign = 'center';
    bCtx.textBaseline = 'middle';
    bCtx.fillText(title.toUpperCase(), 256, 78, 390);

    const tex = regTex(configureColorTexture(canvas, maxAniso, 1, 1));
    const bump = regTex(configureDataTexture(bCanvas, maxAniso, 1, 1));
    const mat = regMat(
      applyDistanceFade(
        new THREE.MeshStandardMaterial({
          map: tex,
          bumpMap: bump,
          bumpScale: 1.5,
          emissiveMap: tex,
          emissive: new THREE.Color(0x9c7232),
          emissiveIntensity: 0.72,
          roughness: 0.44,
          metalness: 0.35,
        })
      )
    );
    unionSignCache.set(cacheKey, mat);
    return mat;
  };

  const createGreenTransferSignMaterial = (
    redText: string,
    yellowText: string,
    header = 'GREEN LINE · CONNECTIONS'
  ): THREE.MeshStandardMaterial => {
    const cacheKey = `${header}||${redText}||${yellowText}`;
    if (greenTransferSignCache.has(cacheKey)) {
      return greenTransferSignCache.get(cacheKey)!;
    }
    const [canvas, ctx] = makeCanvas(512, 160);
    const [bCanvas, bCtx] = makeCanvas(512, 160);

    // Classic 1930s IRT emerald-green enamel directory plaque with gold brass border
    ctx.fillStyle = '#10281f';
    ctx.fillRect(0, 0, 512, 160);
    bCtx.fillStyle = '#484848';
    bCtx.fillRect(0, 0, 512, 160);

    ctx.strokeStyle = '#c89b54';
    ctx.lineWidth = 5;
    ctx.strokeRect(8, 8, 496, 144);
    ctx.strokeStyle = '#e5dcc8';
    ctx.lineWidth = 2;
    ctx.strokeRect(16, 16, 480, 128);

    bCtx.strokeStyle = '#f2f2f2';
    bCtx.lineWidth = 7;
    bCtx.strokeRect(8, 8, 496, 144);

    // Top Header
    ctx.fillStyle = '#d4a656';
    ctx.font = 'bold 14px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(header.toUpperCase(), 256, 31, 456);

    // Thin divider rule
    ctx.fillStyle = 'rgba(200, 155, 84, 0.55)';
    ctx.fillRect(28, 45, 456, 2);

    // Row 1: Red Line connection badge + platform side instructions
    ctx.fillStyle = '#a81e2b';
    ctx.beginPath();
    ctx.arc(44, 72, 16, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#f2e4cc';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = '#fbf4e6';
    ctx.font = 'bold 19px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('R', 44, 73);

    bCtx.fillStyle = '#e2e2e2';
    bCtx.beginPath();
    bCtx.arc(44, 72, 16, 0, Math.PI * 2);
    bCtx.fill();

    ctx.textAlign = 'left';
    ctx.fillStyle = '#ff9a9e';
    ctx.font = 'bold 16px monospace';
    ctx.fillText('RED:', 70, 72);
    ctx.fillStyle = '#f6efe2';
    ctx.font = 'bold 17px monospace';
    ctx.fillText(redText.toUpperCase(), 120, 72, 366);

    bCtx.textAlign = 'left';
    bCtx.fillStyle = '#dedede';
    bCtx.font = 'bold 17px monospace';
    bCtx.fillText(`RED: ${redText.toUpperCase()}`, 70, 72, 416);

    // Row 2: Yellow Line connection badge + platform side instructions
    ctx.fillStyle = '#d9a520';
    ctx.beginPath();
    ctx.arc(44, 118, 16, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#eef4fa';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = '#18140c';
    ctx.font = 'bold 19px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Y', 44, 119);

    bCtx.fillStyle = '#e2e2e2';
    bCtx.beginPath();
    bCtx.arc(44, 118, 16, 0, Math.PI * 2);
    bCtx.fill();

    ctx.textAlign = 'left';
    ctx.fillStyle = '#f2cc6b';
    ctx.font = 'bold 16px monospace';
    ctx.fillText('YEL:', 70, 118);
    ctx.fillStyle = '#f6efe2';
    ctx.font = 'bold 17px monospace';
    ctx.fillText(yellowText.toUpperCase(), 120, 118, 366);

    bCtx.textAlign = 'left';
    bCtx.fillStyle = '#dedede';
    bCtx.font = 'bold 17px monospace';
    bCtx.fillText(`YEL: ${yellowText.toUpperCase()}`, 70, 118, 416);

    const tex = regTex(configureColorTexture(canvas, maxAniso, 1, 1));
    const bump = regTex(configureDataTexture(bCanvas, maxAniso, 1, 1));
    const mat = regMat(
      applyDistanceFade(
        new THREE.MeshStandardMaterial({
          map: tex,
          bumpMap: bump,
          bumpScale: 1.5,
          emissiveMap: tex,
          emissive: new THREE.Color(0x88a48e),
          emissiveIntensity: 0.65,
          roughness: 0.40,
          metalness: 0.25,
        })
      )
    );
    greenTransferSignCache.set(cacheKey, mat);
    return mat;
  };

  const createStreetcarStopSignMaterial = (
    routeLabel: string
  ): THREE.MeshStandardMaterial => {
    if (streetcarStopSignCache.has(routeLabel)) {
      return streetcarStopSignCache.get(routeLabel)!;
    }
    const [canvas, ctx] = makeCanvas(256, 128);
    const [bCanvas, bCtx] = makeCanvas(256, 128);

    // 1930s Art Deco royal purple & cream streetcar stop enamel blade (2:1)
    ctx.fillStyle = '#3a1858';
    ctx.fillRect(0, 0, 256, 128);
    bCtx.fillStyle = '#4c4c4c';
    bCtx.fillRect(0, 0, 256, 128);

    ctx.fillStyle = '#f3efe6';
    ctx.fillRect(6, 6, 244, 116);
    ctx.fillStyle = '#3a1858';
    ctx.fillRect(12, 12, 232, 104);

    // Cream header band for bold dark purple lettering
    ctx.fillStyle = '#f3efe6';
    ctx.fillRect(18, 18, 220, 38);
    ctx.fillStyle = '#2d1146';
    ctx.font = 'bold 21px "Trebuchet MS", Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('STREETCAR STOP', 128, 38, 210);

    // Route & direction line on deep purple lower field
    ctx.fillStyle = '#fbf7ee';
    ctx.font = 'bold 20px "Playfair Display", Georgia, serif';
    ctx.fillText(routeLabel.toUpperCase(), 128, 86, 214);

    bCtx.strokeStyle = '#efefef';
    bCtx.lineWidth = 6;
    bCtx.strokeRect(8, 8, 240, 112);
    bCtx.fillStyle = '#dcdcdc';
    bCtx.font = 'bold 21px "Trebuchet MS", Arial, sans-serif';
    bCtx.textAlign = 'center';
    bCtx.textBaseline = 'middle';
    bCtx.fillText('STREETCAR STOP', 128, 38, 210);
    bCtx.font = 'bold 20px Georgia, serif';
    bCtx.fillText(routeLabel.toUpperCase(), 128, 86, 214);

    const tex = regTex(configureColorTexture(canvas, maxAniso, 1, 1));
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    const bump = regTex(configureDataTexture(bCanvas, maxAniso, 1, 1));
    bump.wrapS = THREE.ClampToEdgeWrapping;
    bump.wrapT = THREE.ClampToEdgeWrapping;

    const mat = regMat(
      applyDistanceFade(
        new THREE.MeshStandardMaterial({
          map: tex,
          bumpMap: bump,
          bumpScale: 1.4,
          emissiveMap: tex,
          emissive: new THREE.Color(0xcab6e8),
          emissiveIntensity: 0.78,
          roughness: 0.38,
          metalness: 0.22,
        })
      )
    );
    streetcarStopSignCache.set(routeLabel, mat);
    return mat;
  };

  const createStreetcarDestSignMaterial = (label: string): THREE.MeshLambertMaterial => {
    if (streetcarDestSignCache.has(label)) {
      return streetcarDestSignCache.get(label)!;
    }
    const [canvas, ctx] = makeCanvas(256, 64);
    ctx.fillStyle = '#0f0c14';
    ctx.fillRect(0, 0, 256, 64);
    ctx.strokeStyle = '#d7c2f0';
    ctx.lineWidth = 3;
    ctx.strokeRect(4, 4, 248, 56);
    ctx.fillStyle = '#fff9eb';
    ctx.font = 'bold 22px "Trebuchet MS", Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label.toUpperCase(), 128, 33, 232);

    const tex = regTex(configureColorTexture(canvas, maxAniso, 1, 1));
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    const mat = regMat(
      new THREE.MeshLambertMaterial({
        map: tex,
        emissiveMap: tex,
        emissive: new THREE.Color(0xfff4d6),
        emissiveIntensity: 0.95,
      })
    );
    streetcarDestSignCache.set(label, mat);
    return mat;
  };

  const createSubwayPosterMaterial = (variant: number): THREE.MeshStandardMaterial => {
    const key = variant % 3;
    if (posterCache.has(key)) return posterCache.get(key)!;
    const [canvas, ctx] = makeCanvas(256, 384);
    const [bCanvas, bCtx] = makeCanvas(256, 384);

    if (key === 0) {
      ctx.fillStyle = '#1c2432';
      ctx.fillRect(0, 0, 256, 384);
      ctx.strokeStyle = '#c89b54';
      ctx.lineWidth = 8;
      ctx.strokeRect(12, 12, 232, 360);
      ctx.fillStyle = '#c89b54';
      ctx.font = 'bold 24px Georgia, serif';
      ctx.textAlign = 'center';
      ctx.fillText('TRANS-ATLANTIC', 128, 72);
      ctx.fillText('ZEPPELIN LINE', 128, 106);
      // Stylized airship silhouette
      ctx.fillStyle = '#d8d0c0';
      ctx.beginPath();
      ctx.ellipse(128, 200, 82, 24, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#e5dcc8';
      ctx.font = '16px monospace';
      ctx.fillText('MOORING MAST DIRECT', 128, 300);
      ctx.fillText('FARE $140 · DECK A', 128, 330);
    } else if (key === 1) {
      ctx.fillStyle = '#381e1a';
      ctx.fillRect(0, 0, 256, 384);
      ctx.strokeStyle = '#e5dcc8';
      ctx.lineWidth = 6;
      ctx.strokeRect(14, 14, 228, 356);
      ctx.fillStyle = '#f3ece0';
      ctx.font = 'bold 26px Georgia, serif';
      ctx.textAlign = 'center';
      ctx.fillText('CIVIC NOTICE', 128, 78);
      ctx.fillStyle = '#c89b54';
      ctx.fillRect(42, 112, 172, 4);
      ctx.fillStyle = '#e5dcc8';
      ctx.font = '18px monospace';
      ctx.fillText('SUBWAY SHELTER', 128, 170);
      ctx.fillText('REMAINS OPEN', 128, 202);
      ctx.fillText('ALL NIGHT EXPRESS', 128, 256);
      ctx.fillText('5 CENTS · EXACT', 128, 315);
    } else {
      ctx.fillStyle = '#1b2e26';
      ctx.fillRect(0, 0, 256, 384);
      ctx.strokeStyle = '#c89b54';
      ctx.lineWidth = 7;
      ctx.strokeRect(12, 12, 232, 360);
      ctx.fillStyle = '#f3ece0';
      ctx.font = 'bold 24px Georgia, serif';
      ctx.textAlign = 'center';
      ctx.fillText('HOTEL BELVEDERE', 128, 84);
      ctx.font = '17px Georgia, serif';
      ctx.fillStyle = '#c89b54';
      ctx.fillText('ROOFTOP BALLROOM', 128, 130);
      ctx.fillStyle = '#e5dcc8';
      ctx.font = '16px monospace';
      ctx.fillText('NIGHTLY ORCHESTRA', 128, 220);
      ctx.fillText('EXIT AT HERALD SQ', 128, 290);
    }

    bCtx.fillStyle = '#707070';
    bCtx.fillRect(0, 0, 256, 384);
    bCtx.strokeStyle = '#f0f0f0';
    bCtx.lineWidth = 10;
    bCtx.strokeRect(12, 12, 232, 360);
    for (let y = 0; y < 384; y += 8) {
      bCtx.fillStyle = y % 16 === 0 ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.12)';
      bCtx.fillRect(18, y, 220, 4);
    }

    const tex = regTex(configureColorTexture(canvas, maxAniso, 1, 1));
    const bump = regTex(configureDataTexture(bCanvas, maxAniso, 1, 1));
    const mat = regMat(
      new THREE.MeshStandardMaterial({
        map: tex,
        bumpMap: bump,
        bumpScale: 1.4,
        emissiveMap: tex,
        emissive: new THREE.Color(0x524634),
        emissiveIntensity: 0.42,
        roughness: 0.56,
        metalness: 0.08,
      })
    );
    posterCache.set(key, mat);
    return mat;
  };

  const createStorefrontSignMaterial = (
    shopName: string,
    subtitle: string
  ): THREE.MeshStandardMaterial => {
    const cacheKey = `${shopName}|${subtitle}`;
    if (storefrontSignCache.has(cacheKey)) {
      return storefrontSignCache.get(cacheKey)!;
    }
    const [canvas, ctx] = makeCanvas(512, 96);
    const [bCanvas, bCtx] = makeCanvas(512, 96);

    // Deep charcoal-slate 1930s commercial enamel signboard with double antique gold-leaf border
    ctx.fillStyle = '#15181c';
    ctx.fillRect(0, 0, 512, 96);
    bCtx.fillStyle = '#4c4c4c';
    bCtx.fillRect(0, 0, 512, 96);

    ctx.strokeStyle = '#c8a65a';
    ctx.lineWidth = 4;
    ctx.strokeRect(6, 6, 500, 84);
    ctx.strokeStyle = '#8b6f36';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(12, 12, 488, 72);

    bCtx.strokeStyle = '#e6e6e6';
    bCtx.lineWidth = 5;
    bCtx.strokeRect(6, 6, 500, 84);

    // Subtle corner Art Deco brackets
    ctx.fillStyle = '#c8a65a';
    for (const sx of [16, 488]) {
      for (const sy of [16, 72]) {
        ctx.fillRect(sx, sy, 8, 8);
      }
    }

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#e8cf92';
    ctx.font = 'bold 31px "Playfair Display", Georgia, serif';
    ctx.fillText(shopName.toUpperCase(), 256, 39, 456);

    ctx.fillStyle = '#b99d62';
    ctx.font = 'bold 14px "Trebuchet MS", Arial, sans-serif';
    ctx.fillText(subtitle.toUpperCase(), 256, 70, 444);

    bCtx.textAlign = 'center';
    bCtx.textBaseline = 'middle';
    bCtx.fillStyle = '#dedede';
    bCtx.font = 'bold 31px "Playfair Display", Georgia, serif';
    bCtx.fillText(shopName.toUpperCase(), 256, 39, 456);
    bCtx.font = 'bold 14px "Trebuchet MS", Arial, sans-serif';
    bCtx.fillText(subtitle.toUpperCase(), 256, 70, 444);

    const tex = regTex(configureColorTexture(canvas, maxAniso, 1, 1));
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    const bump = regTex(configureDataTexture(bCanvas, maxAniso, 1, 1));
    bump.wrapS = THREE.ClampToEdgeWrapping;
    bump.wrapT = THREE.ClampToEdgeWrapping;

    const mat = regMat(
      applyDistanceFade(
        new THREE.MeshStandardMaterial({
          map: tex,
          bumpMap: bump,
          bumpScale: 1.3,
          emissiveMap: tex,
          emissive: new THREE.Color(0xd9b366),
          emissiveIntensity: 0.18,
          roughness: 0.42,
          metalness: 0.35,
        })
      )
    );
    storefrontSignCache.set(cacheKey, mat);
    return mat;
  };

  // Procedural Roman Travertine Ashlar Stone (warm cream/ochre blocks with porous veining & mortar joints)
  const [travCanvas, travCtx] = makeCanvas(512, 512);
  travCtx.fillStyle = '#c8bca2';
  travCtx.fillRect(0, 0, 512, 512);
  const travRows = 8;
  const travRowH = 512 / travRows;
  for (let r = 0; r < travRows; r++) {
    const y0 = r * travRowH;
    const cols = 4;
    const colW = 512 / cols;
    const xOff = (r % 2) * (colW * 0.5);
    for (let c = -1; c <= cols; c++) {
      const x0 = c * colW + xOff;
      const hash = Math.sin((r * 73 + c * 37) * 12.9898) * 43758.5453;
      const frac = hash - Math.floor(hash);
      const tone = 186 + Math.floor(frac * 26);
      travCtx.fillStyle = `rgb(${tone}, ${tone - 12}, ${tone - 32})`;
      travCtx.fillRect(x0 + 2, y0 + 2, colW - 4, travRowH - 4);
      // Subtle horizontal travertine pores/veining
      for (let v = 0; v < 9; v++) {
        const vh = Math.sin((r * 19 + c * 41 + v * 13) * 78.233) * 43758.5453;
        const vf = vh - Math.floor(vh);
        travCtx.fillStyle = vf > 0.5 ? 'rgba(92,80,62,0.16)' : 'rgba(245,236,216,0.16)';
        travCtx.fillRect(
          x0 + 4 + ((v * 23) % (colW - 22)),
          y0 + 6 + ((v * 11) % (travRowH - 12)),
          14 + Math.floor(vf * 26),
          2
        );
      }
    }
    // Mortar joint
    travCtx.fillStyle = 'rgba(72,62,48,0.45)';
    travCtx.fillRect(0, y0, 512, 3);
  }
  const travMap = regTex(configureColorTexture(travCanvas, maxAniso, 2, 2));
  const romanTravertine = regMat(
    new THREE.MeshStandardMaterial({
      map: travMap,
      bumpMap: rubbleBump,
      bumpScale: 1.8,
      roughness: 0.84,
      metalness: 0.04,
    })
  );

  // Procedural Moonlit Roman Garden Turf / Mossy Lawn
  const [grassCanvas, grassCtx] = makeCanvas(256, 256);
  grassCtx.fillStyle = '#253b26';
  grassCtx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 2800; i++) {
    const gx = ((i * 73) % 256) + ((i * 19) % 5) - 2;
    const gy = ((i * 137) % 256) + ((i * 11) % 5) - 2;
    const shade = (i * 29) % 3;
    grassCtx.fillStyle =
      shade === 0
        ? 'rgba(54, 88, 48, 0.55)'
        : shade === 1
        ? 'rgba(26, 48, 28, 0.6)'
        : 'rgba(74, 104, 58, 0.35)';
    grassCtx.fillRect(gx, gy, 2, 6);
  }
  const grassMap = regTex(configureColorTexture(grassCanvas, maxAniso, 4, 4));
  const gardenGrass = regMat(
    new THREE.MeshStandardMaterial({
      map: grassMap,
      bumpMap: velvetBump,
      bumpScale: 2.2,
      roughness: 0.94,
      metalness: 0.02,
    })
  );

  // Procedural Tuscan Cypress & Boxwood Evergreen Foliage
  const [cypCanvas, cypCtx] = makeCanvas(256, 256);
  cypCtx.fillStyle = '#182b1d';
  cypCtx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 2400; i++) {
    const cxp = (i * 89) % 256;
    const cyp = (i * 151) % 256;
    const s = (i * 17) % 3;
    cypCtx.fillStyle =
      s === 0
        ? 'rgba(34, 62, 38, 0.62)'
        : s === 1
        ? 'rgba(14, 28, 18, 0.72)'
        : 'rgba(52, 82, 48, 0.42)';
    cypCtx.fillRect(cxp, cyp, 3, 7);
  }
  const cypMap = regTex(configureColorTexture(cypCanvas, maxAniso, 2, 2));
  const cypressFoliage = regMat(
    new THREE.MeshStandardMaterial({
      map: cypMap,
      bumpMap: rubbleBump,
      bumpScale: 2.8,
      roughness: 0.9,
      metalness: 0.02,
    })
  );

  // Procedural Weathered Shabby Harbor Timber (sun-bleached gray-brown planks, knots, grain & nails)
  const [woodCanvas, woodCtx] = makeCanvas(512, 512);
  const [woodBumpCanvas, woodBumpCtx] = makeCanvas(512, 512);
  woodCtx.fillStyle = '#4e4236';
  woodCtx.fillRect(0, 0, 512, 512);
  woodBumpCtx.fillStyle = '#7c7c7c';
  woodBumpCtx.fillRect(0, 0, 512, 512);
  const plankCount = 8;
  const plankW = 512 / plankCount;
  for (let p = 0; p < plankCount; p++) {
    const px = p * plankW;
    const h = Math.sin((p + 1) * 91.7) * 43758.5453;
    const f = h - Math.floor(h);
    const r = Math.round(76 + f * 36);
    const g = Math.round(64 + f * 28);
    const b = Math.round(51 + f * 22);
    woodCtx.fillStyle = `rgb(${r},${g},${b})`;
    woodCtx.fillRect(px + 2, 0, plankW - 4, 512);

    // Subtle rain-rot gradient near bottom of plank
    const rotGrad = woodCtx.createLinearGradient(0, 340, 0, 512);
    rotGrad.addColorStop(0, 'rgba(22, 18, 14, 0)');
    rotGrad.addColorStop(1, 'rgba(22, 18, 14, 0.42)');
    woodCtx.fillStyle = rotGrad;
    woodCtx.fillRect(px + 2, 340, plankW - 4, 172);

    // Longitudinal wood grain & dry splits
    for (let s = 0; s < 28; s++) {
      const sh = Math.sin((p * 37 + s * 19) * 12.9898) * 43758.5453;
      const sf = sh - Math.floor(sh);
      const gx = px + 4 + sf * (plankW - 10);
      woodCtx.fillStyle = s % 3 === 0 ? 'rgba(28, 22, 17, 0.34)' : 'rgba(138, 122, 102, 0.16)';
      woodCtx.fillRect(gx, 0, 1.6 + (s % 2), 512);
      woodBumpCtx.fillStyle = s % 3 === 0 ? 'rgba(42, 42, 42, 0.55)' : 'rgba(186, 186, 186, 0.42)';
      woodBumpCtx.fillRect(gx, 0, 2, 512);
    }

    // Occasional dark knot
    const ky = 64 + ((p * 139) % 360);
    const kx = px + plankW * (0.3 + f * 0.4);
    woodCtx.fillStyle = 'rgba(30, 22, 16, 0.58)';
    woodCtx.beginPath();
    woodCtx.ellipse(kx, ky, 5, 11, 0.15, 0, Math.PI * 2);
    woodCtx.fill();
    woodBumpCtx.fillStyle = '#242424';
    woodBumpCtx.beginPath();
    woodBumpCtx.ellipse(kx, ky, 5, 11, 0.15, 0, Math.PI * 2);
    woodBumpCtx.fill();

    // Deep recessed vertical plank gap
    woodCtx.fillStyle = 'rgba(14, 11, 8, 0.85)';
    woodCtx.fillRect(px, 0, 3, 512);
    woodBumpCtx.fillStyle = '#0e0e0e';
    woodBumpCtx.fillRect(px, 0, 4, 512);
  }
  const weatheredWoodMap = regTex(configureColorTexture(woodCanvas, maxAniso, 1, 1));
  const weatheredWoodBump = regTex(configureDataTexture(woodBumpCanvas, maxAniso, 1, 1));
  const weatheredWood = regMat(
    new THREE.MeshStandardMaterial({
      map: weatheredWoodMap,
      bumpMap: weatheredWoodBump,
      bumpScale: 2.6,
      roughness: 0.93,
      metalness: 0.02,
    })
  );

  // Procedural Harbor Shipping Crate Wood (pine slats, perimeter battens, diagonal brace & cargo stencil)
  const [crateCanvas, crateCtx] = makeCanvas(512, 512);
  const [crateBumpCanvas, crateBumpCtx] = makeCanvas(512, 512);
  crateCtx.fillStyle = '#8b6842';
  crateCtx.fillRect(0, 0, 512, 512);
  crateBumpCtx.fillStyle = '#606060';
  crateBumpCtx.fillRect(0, 0, 512, 512);

  // Horizontal interior pine slats
  const slatRows = 7;
  const slatH = 512 / slatRows;
  for (let r = 0; r < slatRows; r++) {
    const sy = r * slatH;
    const sh = Math.sin((r + 3) * 57.3) * 43758.5453;
    const sf = sh - Math.floor(sh);
    const cr = Math.round(126 + sf * 32);
    const cg = Math.round(94 + sf * 24);
    const cb = Math.round(58 + sf * 18);
    crateCtx.fillStyle = `rgb(${cr},${cg},${cb})`;
    crateCtx.fillRect(0, sy + 2, 512, slatH - 4);
    crateCtx.fillStyle = 'rgba(26, 18, 10, 0.72)';
    crateCtx.fillRect(0, sy, 512, 3);
    crateBumpCtx.fillStyle = '#141414';
    crateBumpCtx.fillRect(0, sy, 512, 4);
    for (let g = 0; g < 16; g++) {
      crateCtx.fillStyle = g % 2 === 0 ? 'rgba(54, 36, 18, 0.16)' : 'rgba(182, 148, 102, 0.14)';
      crateCtx.fillRect(0, sy + 5 + ((g * 13) % (slatH - 10)), 512, 2);
    }
  }

  // Proud diagonal cross-brace batten
  crateCtx.save();
  crateCtx.translate(256, 256);
  crateCtx.rotate(-Math.PI * 0.25);
  crateCtx.fillStyle = '#7e5d3a';
  crateCtx.fillRect(-310, -28, 620, 56);
  crateCtx.strokeStyle = 'rgba(24, 16, 8, 0.75)';
  crateCtx.lineWidth = 4;
  crateCtx.strokeRect(-310, -28, 620, 56);
  crateCtx.restore();

  crateBumpCtx.save();
  crateBumpCtx.translate(256, 256);
  crateBumpCtx.rotate(-Math.PI * 0.25);
  crateBumpCtx.fillStyle = '#c8c8c8';
  crateBumpCtx.fillRect(-310, -26, 620, 52);
  crateBumpCtx.restore();

  // Outer raised wooden frame battens + rusted corner nail dots
  const frameW = 48;
  crateCtx.fillStyle = '#775634';
  crateCtx.fillRect(0, 0, 512, frameW);
  crateCtx.fillRect(0, 512 - frameW, 512, frameW);
  crateCtx.fillRect(0, frameW, frameW, 512 - frameW * 2);
  crateCtx.fillRect(512 - frameW, frameW, frameW, 512 - frameW * 2);
  crateCtx.strokeStyle = 'rgba(22, 15, 9, 0.72)';
  crateCtx.lineWidth = 4;
  crateCtx.strokeRect(frameW, frameW, 512 - frameW * 2, 512 - frameW * 2);

  crateBumpCtx.fillStyle = '#ececec';
  crateBumpCtx.fillRect(0, 0, 512, frameW);
  crateBumpCtx.fillRect(0, 512 - frameW, 512, frameW);
  crateBumpCtx.fillRect(0, frameW, frameW, 512 - frameW * 2);
  crateBumpCtx.fillRect(512 - frameW, frameW, frameW, 512 - frameW * 2);
  crateBumpCtx.strokeStyle = '#181818';
  crateBumpCtx.lineWidth = 5;
  crateBumpCtx.strokeRect(frameW, frameW, 512 - frameW * 2, 512 - frameW * 2);

  // Stenciled freight markings & corner nails
  crateCtx.fillStyle = 'rgba(26, 22, 18, 0.62)';
  crateCtx.font = 'bold 30px monospace';
  crateCtx.textAlign = 'center';
  crateCtx.fillText('PIER FREIGHT', 256, 138);
  crateCtx.font = 'bold 24px monospace';
  crateCtx.fillText('METROPOLIS HARBOR', 256, 392);
  for (const nx of [22, 490]) {
    for (const ny of [22, 490]) {
      crateCtx.fillStyle = '#25211e';
      crateCtx.beginPath();
      crateCtx.arc(nx, ny, 5, 0, Math.PI * 2);
      crateCtx.fill();
    }
  }
  const crateWoodMap = regTex(configureColorTexture(crateCanvas, maxAniso, 1, 1));
  const crateWoodBump = regTex(configureDataTexture(crateBumpCanvas, maxAniso, 1, 1));
  const crateWood = regMat(
    new THREE.MeshStandardMaterial({
      map: crateWoodMap,
      bumpMap: crateWoodBump,
      bumpScale: 2.8,
      roughness: 0.89,
      metalness: 0.03,
    })
  );

  // Procedural Harbor Packed Dirt & Cinder Yard Earth (damp soil, wheel ruts, pebbles & grime)
  const [dirtCanvas, dirtCtx] = makeCanvas(512, 512);
  const [dirtBumpCanvas, dirtBumpCtx] = makeCanvas(512, 512);
  dirtCtx.fillStyle = '#473c31';
  dirtCtx.fillRect(0, 0, 512, 512);
  dirtBumpCtx.fillStyle = '#787878';
  dirtBumpCtx.fillRect(0, 0, 512, 512);

  // Soft blotchy damp earth & dry dust variation
  for (let i = 0; i < 64; i++) {
    const dx = ((i * 89) % 512);
    const dy = ((i * 173) % 512);
    const rad = 36 + ((i * 31) % 72);
    const grad = dirtCtx.createRadialGradient(dx, dy, 4, dx, dy, rad);
    const tone = i % 3 === 0 ? 'rgba(34, 28, 22, 0.42)' : i % 3 === 1 ? 'rgba(92, 78, 62, 0.28)' : 'rgba(56, 48, 38, 0.34)';
    grad.addColorStop(0, tone);
    grad.addColorStop(1, 'rgba(56, 48, 38, 0)');
    dirtCtx.fillStyle = grad;
    dirtCtx.fillRect(dx - rad, dy - rad, rad * 2, rad * 2);

    const bGrad = dirtBumpCtx.createRadialGradient(dx, dy, 4, dx, dy, rad);
    bGrad.addColorStop(0, i % 2 === 0 ? 'rgba(175,175,175,0.35)' : 'rgba(48,48,48,0.35)');
    bGrad.addColorStop(1, 'rgba(120,120,120,0)');
    dirtBumpCtx.fillStyle = bGrad;
    dirtBumpCtx.fillRect(dx - rad, dy - rad, rad * 2, rad * 2);
  }

  // Scattered harbor gravel pebbles, soot cinders & occasional dry grass wisps
  for (let i = 0; i < 3200; i++) {
    const px = (i * 131 + (i % 7) * 19) % 512;
    const py = (i * 257 + (i % 11) * 13) % 512;
    const sz = 1.5 + (i % 4);
    const m = i % 7;
    dirtCtx.fillStyle =
      m === 0
        ? 'rgba(116, 102, 86, 0.55)'
        : m === 1
        ? 'rgba(26, 22, 19, 0.62)'
        : m === 2
        ? 'rgba(72, 66, 42, 0.42)'
        : 'rgba(84, 70, 56, 0.45)';
    dirtCtx.fillRect(px, py, sz, sz);
    dirtBumpCtx.fillStyle = m % 2 === 0 ? 'rgba(218,218,218,0.55)' : 'rgba(34,34,34,0.55)';
    dirtBumpCtx.fillRect(px, py, sz, sz);
  }
  const yardDirtMap = regTex(configureColorTexture(dirtCanvas, maxAniso, 3, 3));
  const yardDirtBump = regTex(configureDataTexture(dirtBumpCanvas, maxAniso, 3, 3));
  const yardDirt = regMat(
    new THREE.MeshStandardMaterial({
      map: yardDirtMap,
      bumpMap: yardDirtBump,
      bumpScale: 2.4,
      roughness: 0.96,
      metalness: 0.01,
    })
  );

  // 1920s Harbor Commercial Truck Enamel Paint Palette (weathered working-truck colors)
  const truckPaintSpecs: Array<{ color: number; roughness: number; clearcoat: number }> = [
    { color: 0x2c4e5c, roughness: 0.44, clearcoat: 0.42 }, // Harbor Slate Teal
    { color: 0x762922, roughness: 0.46, clearcoat: 0.38 }, // Barn Red / Freight Crimson
    { color: 0x3e4c30, roughness: 0.52, clearcoat: 0.28 }, // Olive Drab / Surplus Green
    { color: 0xa4772c, roughness: 0.45, clearcoat: 0.4 }, // Ochre Mustard / Delivery Gold
    { color: 0xa19175, roughness: 0.5, clearcoat: 0.32 }, // Dusty Cream / Milk-Wagon Tan
    { color: 0x22304a, roughness: 0.42, clearcoat: 0.46 }, // Prussian Dockside Navy
    { color: 0x25272b, roughness: 0.48, clearcoat: 0.34 }, // Weathered Charcoal Black
    { color: 0x7f4124, roughness: 0.58, clearcoat: 0.18 }, // Sun-Bleached Rust Terracotta
  ];
  const truckPaints = truckPaintSpecs.map((spec) =>
    regMat(
      new THREE.MeshPhysicalMaterial({
        color: spec.color,
        bumpMap: metalBump,
        bumpScale: 0.45,
        roughness: spec.roughness,
        metalness: 0.26,
        clearcoat: spec.clearcoat,
        clearcoatRoughness: 0.32,
      })
    )
  );

  // Simplified lightweight shaders for 1930s streamliner cargo vans (no PBR/clearcoat/sheen/bump/IBL)
  const vanBodyLambert = regMat(
    new THREE.MeshLambertMaterial({
      vertexColors: true,
    })
  );
  const vanGlassLambert = regMat(
    new THREE.MeshLambertMaterial({
      color: 0x9ec4dc,
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  );
  const vanLampBasic = regMat(
    new THREE.MeshBasicMaterial({
      vertexColors: true,
    })
  );

  // Procedural Riveted Marine Steel Plating for Cargo Ships (hull strakes, painted steel superstructure, non-skid steel deck)
  const buildRivetedSteelPlateSet = (
    baseRgb: [number, number, number],
    opts: {
      rows: number;
      cols: number;
      rustDrips: number;
      roughBase: number;
      seedOffset: number;
      brightenSeam: number;
    }
  ): {
    map: THREE.CanvasTexture;
    bumpMap: THREE.CanvasTexture;
    roughnessMap: THREE.CanvasTexture;
  } => {
    const size = 512;
    const [cCanvas, cCtx] = makeCanvas(size, size);
    const [bCanvas, bCtx] = makeCanvas(size, size);
    const [rCanvas, rCtx] = makeCanvas(size, size);

    const [br, bg, bb] = baseRgb;
    cCtx.fillStyle = `rgb(${br},${bg},${bb})`;
    cCtx.fillRect(0, 0, size, size);
    bCtx.fillStyle = '#808080';
    bCtx.fillRect(0, 0, size, size);
    const rInit = Math.round(opts.roughBase * 255);
    rCtx.fillStyle = `rgb(${rInit},${rInit},${rInit})`;
    rCtx.fillRect(0, 0, size, size);

    const rowH = size / opts.rows;
    const plateW = size / opts.cols;
    const hashP = (a: number, b: number, salt: number) => {
      const v = Math.sin((a * 127.1 + b * 311.7 + (salt + opts.seedOffset) * 74.7) * 12.9898) * 43758.5453;
      return v - Math.floor(v);
    };

    for (let row = 0; row < opts.rows; row++) {
      const y = row * rowH;
      const offset = (row % 2) * (plateW * 0.5);

      for (let p = -1; p <= opts.cols + 1; p++) {
        const px = p * plateW + offset;
        const shade = (hashP(p + 13, row, 1) - 0.5) * 16;
        const cr = Math.max(8, Math.min(248, Math.round(br + shade)));
        const cg = Math.max(8, Math.min(248, Math.round(bg + shade)));
        const cb = Math.max(8, Math.min(248, Math.round(bb + shade * 0.92)));
        cCtx.fillStyle = `rgb(${cr},${cg},${cb})`;
        cCtx.fillRect(px, y, plateW, rowH);

        const rv = Math.max(60, Math.min(245, Math.round(rInit + (hashP(p + 29, row, 2) - 0.5) * 34)));
        rCtx.fillStyle = `rgb(${rv},${rv},${rv})`;
        rCtx.fillRect(px, y, plateW, rowH);

        const bv = Math.round(128 + (hashP(p + 41, row, 3) - 0.5) * 14);
        bCtx.fillStyle = `rgb(${bv},${bv},${bv})`;
        bCtx.fillRect(px, y, plateW, rowH);
      }

      // Rolled horizontal steel grain streaks
      for (let sy = 4; sy < rowH - 4; sy += 3) {
        const hv = hashP(row, sy, 4);
        const alpha = 0.025 + hv * 0.04;
        cCtx.fillStyle = hv > 0.5 ? `rgba(255,255,250,${alpha})` : `rgba(12,16,22,${alpha * 1.1})`;
        cCtx.fillRect(0, y + sy, size, 1.2);
        bCtx.fillStyle = hv > 0.5 ? 'rgba(148,148,148,0.4)' : 'rgba(110,110,110,0.4)';
        bCtx.fillRect(0, y + sy, size, 1.2);
      }

      // Horizontal lap seam shadow, upper highlight lip & salt/rust drip
      const dripH = Math.min(rowH * 0.45, 24);
      const dripGrad = cCtx.createLinearGradient(0, y + 2, 0, y + dripH);
      dripGrad.addColorStop(0, `rgba(42, 34, 28, ${opts.rustDrips})`);
      dripGrad.addColorStop(1, 'rgba(42, 34, 28, 0)');
      cCtx.fillStyle = dripGrad;
      cCtx.fillRect(0, y + 2, size, dripH);

      cCtx.fillStyle = 'rgba(10, 14, 18, 0.52)';
      cCtx.fillRect(0, y, size, 3);
      cCtx.fillStyle = `rgba(255, 252, 246, ${opts.brightenSeam})`;
      cCtx.fillRect(0, y + 3, size, 2);

      bCtx.fillStyle = '#323232';
      bCtx.fillRect(0, y, size, 3);
      bCtx.fillStyle = '#bababa';
      bCtx.fillRect(0, y + 3, size, 2);

      rCtx.fillStyle = '#c8c8c8';
      rCtx.fillRect(0, y, size, 4);

      // Vertical butt straps & flanking rivet columns
      for (let x = offset; x < size + plateW; x += plateW) {
        const vx = ((x % size) + size) % size;
        cCtx.fillStyle = 'rgba(10, 14, 18, 0.44)';
        cCtx.fillRect(vx, y, 3, rowH);
        cCtx.fillStyle = `rgba(255, 252, 246, ${opts.brightenSeam * 0.8})`;
        cCtx.fillRect(vx + 3, y, 2, rowH);

        bCtx.fillStyle = '#3c3c3c';
        bCtx.fillRect(vx, y, 3, rowH);
        bCtx.fillStyle = '#a8a8a8';
        bCtx.fillRect(vx + 3, y, 2, rowH);

        for (let ry = y + 9; ry < y + rowH - 6; ry += 14) {
          for (const dx of [-7, 9]) {
            const rx = ((vx + dx) % size + size) % size;
            cCtx.fillStyle = 'rgba(10, 14, 18, 0.45)';
            cCtx.beginPath();
            cCtx.arc(rx, ry + 1, 2.2, 0, Math.PI * 2);
            cCtx.fill();
            cCtx.fillStyle = `rgba(245, 242, 236, ${Math.min(0.65, opts.brightenSeam + 0.14)})`;
            cCtx.beginPath();
            cCtx.arc(rx, ry, 1.8, 0, Math.PI * 2);
            cCtx.fill();

            bCtx.fillStyle = '#e6e6e6';
            bCtx.beginPath();
            bCtx.arc(rx, ry, 2.1, 0, Math.PI * 2);
            bCtx.fill();
          }
        }
      }

      // Horizontal rivet rows near top & bottom of each strake
      for (let rx = 10; rx < size; rx += 16) {
        for (const dy of [8, rowH - 8]) {
          const ry = y + dy;
          cCtx.fillStyle = 'rgba(10, 14, 18, 0.38)';
          cCtx.beginPath();
          cCtx.arc(rx, ry + 1, 2.0, 0, Math.PI * 2);
          cCtx.fill();
          bCtx.fillStyle = '#e0e0e0';
          bCtx.beginPath();
          bCtx.arc(rx, ry, 2.0, 0, Math.PI * 2);
          bCtx.fill();
        }
      }
    }

    // Subtle vertical rust & salt weathering streaks
    for (let s = 0; s < 18; s++) {
      const sx = hashP(s, 7, 9) * size;
      const sy = hashP(s, 11, 9) * size * 0.7;
      const sw = 4 + hashP(s, 17, 9) * 14;
      const sh = 42 + hashP(s, 23, 9) * 130;
      const g = cCtx.createLinearGradient(sx, sy, sx, sy + sh);
      const isRust = s % 3 === 0;
      g.addColorStop(
        0,
        isRust
          ? `rgba(88, 42, 22, ${opts.rustDrips * 0.85})`
          : `rgba(18, 22, 28, ${opts.rustDrips * 0.65})`
      );
      g.addColorStop(1, 'rgba(18, 22, 28, 0)');
      cCtx.fillStyle = g;
      cCtx.fillRect(sx, sy, sw, sh);
    }

    return {
      map: regTex(configureColorTexture(cCanvas, maxAniso, 1, 1)),
      bumpMap: regTex(configureDataTexture(bCanvas, maxAniso, 1, 1)),
      roughnessMap: regTex(configureDataTexture(rCanvas, maxAniso, 1, 1)),
    };
  };

  // 1. Weathered Off-White / Cream Painted Marine Steel Superstructure (replaces masonry on deckhouses/bridge/wheelhouse)
  const shipSuperTex = buildRivetedSteelPlateSet([208, 204, 194], {
    rows: 4,
    cols: 2,
    rustDrips: 0.16,
    roughBase: 0.56,
    seedOffset: 11,
    brightenSeam: 0.42,
  });
  const shipSteelWhite = regMat(
    new THREE.MeshStandardMaterial({
      map: shipSuperTex.map,
      bumpMap: shipSuperTex.bumpMap,
      bumpScale: 1.5,
      roughnessMap: shipSuperTex.roughnessMap,
      roughness: 0.88,
      metalness: 0.34,
    })
  );

  // 2. Iron-Oxide Antifouling Riveted Steel Boot-Topping
  const shipRedTex = buildRivetedSteelPlateSet([104, 34, 28], {
    rows: 5,
    cols: 3,
    rustDrips: 0.24,
    roughBase: 0.66,
    seedOffset: 23,
    brightenSeam: 0.16,
  });
  const shipHullRed = regMat(
    new THREE.MeshStandardMaterial({
      map: shipRedTex.map,
      bumpMap: shipRedTex.bumpMap,
      bumpScale: 1.9,
      roughnessMap: shipRedTex.roughnessMap,
      roughness: 0.92,
      metalness: 0.36,
    })
  );

  // 3. Riveted Painted Steel Freighter Hull Palette (shared bump & roughness maps + tinted riveted plate maps)
  const hullPlateSpecs: Array<[number, number, number]> = [
    [34, 39, 46], // Weathered Charcoal Iron Black
    [36, 52, 68], // North Atlantic Slate Navy
    [60, 68, 76], // Merchant Hull Steel Grey
    [34, 54, 46], // Deep Freighter Harbor Green
    [48, 62, 74], // Weathered Maritime Blue-Grey
  ];
  const shipHullPaints = hullPlateSpecs.map((rgb, idx) => {
    const tex = buildRivetedSteelPlateSet(rgb, {
      rows: 6,
      cols: 3,
      rustDrips: 0.28,
      roughBase: 0.62,
      seedOffset: 37 + idx * 17,
      brightenSeam: 0.18,
    });
    return regMat(
      new THREE.MeshStandardMaterial({
        map: tex.map,
        bumpMap: tex.bumpMap,
        bumpScale: 2.0,
        roughnessMap: tex.roughnessMap,
        roughness: 0.9,
        metalness: 0.44,
      })
    );
  });

  // 4. Painted Dark Steel Non-Skid Diamond-Plate Deck & Companionway Stair Tread Material
  const [deckPlateCanvas, deckPlateCtx] = makeCanvas(512, 512);
  const [deckPlateBumpCanvas, deckPlateBumpCtx] = makeCanvas(512, 512);
  deckPlateCtx.fillStyle = '#363c44';
  deckPlateCtx.fillRect(0, 0, 512, 512);
  deckPlateBumpCtx.fillStyle = '#686868';
  deckPlateBumpCtx.fillRect(0, 0, 512, 512);
  // Welded steel deck plates (4x4 grid)
  for (let py = 0; py < 4; py++) {
    for (let px = 0; px < 4; px++) {
      const tone = 50 + (((px * 7 + py * 13) % 5) - 2) * 4;
      deckPlateCtx.fillStyle = `rgb(${tone}, ${tone + 4}, ${tone + 9})`;
      deckPlateCtx.fillRect(px * 128 + 2, py * 128 + 2, 124, 124);
      deckPlateCtx.strokeStyle = 'rgba(14, 17, 22, 0.72)';
      deckPlateCtx.lineWidth = 3;
      deckPlateCtx.strokeRect(px * 128 + 1.5, py * 128 + 1.5, 125, 125);
      deckPlateBumpCtx.strokeStyle = '#242424';
      deckPlateBumpCtx.lineWidth = 4;
      deckPlateBumpCtx.strokeRect(px * 128 + 2, py * 128 + 2, 124, 124);
    }
  }
  // Raised diamond tread lugs
  for (let ty = 12; ty < 512; ty += 16) {
    for (let tx = 12; tx < 512; tx += 16) {
      const odd = ((tx + ty) / 16) % 2 === 0;
      deckPlateCtx.save();
      deckPlateCtx.translate(tx, ty);
      deckPlateCtx.rotate(odd ? Math.PI * 0.25 : -Math.PI * 0.25);
      deckPlateCtx.fillStyle = 'rgba(128, 138, 150, 0.22)';
      deckPlateCtx.fillRect(-4, -1.5, 8, 3);
      deckPlateCtx.restore();

      deckPlateBumpCtx.save();
      deckPlateBumpCtx.translate(tx, ty);
      deckPlateBumpCtx.rotate(odd ? Math.PI * 0.25 : -Math.PI * 0.25);
      deckPlateBumpCtx.fillStyle = '#dcdcdc';
      deckPlateBumpCtx.fillRect(-4, -1.6, 8, 3.2);
      deckPlateBumpCtx.restore();
    }
  }
  const shipSteelDeckMap = regTex(configureColorTexture(deckPlateCanvas, maxAniso, 2, 2));
  const shipSteelDeckBump = regTex(configureDataTexture(deckPlateBumpCanvas, maxAniso, 2, 2));
  const shipSteelDeck = regMat(
    new THREE.MeshStandardMaterial({
      map: shipSteelDeckMap,
      bumpMap: shipSteelDeckBump,
      bumpScale: 2.2,
      roughness: 0.64,
      metalness: 0.58,
    })
  );

  // 5. 1930s Riveted Slate-Iron Steel Trusswork for the Yellow Line Hanging Monorail
  const monoSteelTex = buildRivetedSteelPlateSet([50, 56, 64], {
    rows: 5,
    cols: 3,
    rustDrips: 0.22,
    roughBase: 0.62,
    seedOffset: 71,
    brightenSeam: 0.22,
  });
  const monorailSteel = regMat(
    new THREE.MeshStandardMaterial({
      map: monoSteelTex.map,
      bumpMap: monoSteelTex.bumpMap,
      bumpScale: 1.8,
      roughnessMap: monoSteelTex.roughnessMap,
      roughness: 0.85,
      metalness: 0.52,
    })
  );

  // 6. TARDIS (British Police Box) Painted Wood, Illuminated Signs, Frosted Windows & Roof Lantern
  const [tardisWoodC, tardisWoodCtx] = makeCanvas(256, 256);
  const [tardisWoodBC, tardisWoodBCtx] = makeCanvas(256, 256);
  tardisWoodCtx.fillStyle = '#0e2c5c';
  tardisWoodCtx.fillRect(0, 0, 256, 256);
  tardisWoodBCtx.fillStyle = '#808080';
  tardisWoodBCtx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 256; i++) {
    const grain = Math.sin(i * 0.42) * 7 + Math.sin(i * 1.37) * 4;
    const r = Math.max(8, Math.min(34, Math.round(14 + grain * 0.45)));
    const g = Math.max(28, Math.min(72, Math.round(45 + grain * 0.85)));
    const b = Math.max(66, Math.min(122, Math.round(94 + grain * 1.25)));
    tardisWoodCtx.fillStyle = `rgb(${r},${g},${b})`;
    tardisWoodCtx.fillRect(i, 0, 1, 256);
    const bv = Math.max(80, Math.min(185, Math.round(128 + grain * 3.2)));
    tardisWoodBCtx.fillStyle = `rgb(${bv},${bv},${bv})`;
    tardisWoodBCtx.fillRect(i, 0, 1, 256);
  }
  // Subtle weathered paint speckles & vertical timber plank seams
  const tardisRng = mulberry32(19631123);
  for (let s = 0; s < 320; s++) {
    const sx = tardisRng() * 256;
    const sy = tardisRng() * 256;
    const sw = 1 + tardisRng() * 2;
    const sh = 6 + tardisRng() * 28;
    tardisWoodCtx.fillStyle = tardisRng() > 0.5 ? 'rgba(28,68,128,0.16)' : 'rgba(6,16,38,0.18)';
    tardisWoodCtx.fillRect(sx, sy, sw, sh);
  }
  const tardisWoodMap = regTex(configureColorTexture(tardisWoodC, maxAniso, 1, 1));
  const tardisWoodBump = regTex(configureDataTexture(tardisWoodBC, maxAniso, 1, 1));
  const tardisBlueWood = regMat(
    new THREE.MeshStandardMaterial({
      map: tardisWoodMap,
      bumpMap: tardisWoodBump,
      bumpScale: 1.15,
      roughness: 0.54,
      metalness: 0.08,
    })
  );

  // Frosted pebbled Police Box window glass with gentle warm-white interior glow
  const [tardisWinC, tardisWinCtx] = makeCanvas(128, 128);
  const [tardisWinBC, tardisWinBCtx] = makeCanvas(128, 128);
  tardisWinCtx.fillStyle = '#dde6f0';
  tardisWinCtx.fillRect(0, 0, 128, 128);
  tardisWinBCtx.fillStyle = '#808080';
  tardisWinBCtx.fillRect(0, 0, 128, 128);
  for (let y = 0; y < 128; y += 8) {
    for (let x = 0; x < 128; x += 8) {
      const n = (tardisRng() - 0.5) * 26;
      const v = Math.max(185, Math.min(246, Math.round(220 + n)));
      tardisWinCtx.fillStyle = `rgb(${v},${Math.min(250, v + 4)},${Math.min(255, v + 10)})`;
      tardisWinCtx.fillRect(x, y, 8, 8);
      const bv = Math.max(60, Math.min(210, Math.round(128 + n * 2.4)));
      tardisWinBCtx.fillStyle = `rgb(${bv},${bv},${bv})`;
      tardisWinBCtx.fillRect(x, y, 8, 8);
    }
  }
  const tardisWinMap = regTex(configureColorTexture(tardisWinC, maxAniso, 1, 1));
  const tardisWinBump = regTex(configureDataTexture(tardisWinBC, maxAniso, 1, 1));
  const tardisWindowGlass = regMat(
    new THREE.MeshStandardMaterial({
      map: tardisWinMap,
      bumpMap: tardisWinBump,
      bumpScale: 0.85,
      emissive: 0xdbe7f5,
      emissiveMap: tardisWinMap,
      emissiveIntensity: 0.42,
      roughness: 0.28,
      metalness: 0.06,
    })
  );

  // Illuminated Top Sign: "POLICE  PUBLIC CALL  BOX" (white backlit letters on dark glass)
  const [tSignC, tSignCtx] = makeCanvas(512, 84);
  tSignCtx.fillStyle = '#070a10';
  tSignCtx.fillRect(0, 0, 512, 84);
  tSignCtx.strokeStyle = 'rgba(180, 200, 225, 0.25)';
  tSignCtx.lineWidth = 3;
  tSignCtx.strokeRect(4, 4, 504, 76);
  tSignCtx.fillStyle = '#f8fbff';
  tSignCtx.textAlign = 'center';
  tSignCtx.textBaseline = 'middle';
  tSignCtx.font = 'bold 42px "Trebuchet MS", Arial, sans-serif';
  tSignCtx.fillText('POLICE', 108, 43);
  tSignCtx.fillText('BOX', 426, 43);
  tSignCtx.font = 'bold 20px "Trebuchet MS", Arial, sans-serif';
  tSignCtx.fillText('PUBLIC', 274, 28);
  tSignCtx.fillText('CALL', 274, 56);
  const tSignMap = regTex(configureColorTexture(tSignC, maxAniso, 1, 1));
  const tardisSignTop = regMat(
    new THREE.MeshStandardMaterial({
      map: tSignMap,
      emissive: 0xf4f9ff,
      emissiveMap: tSignMap,
      emissiveIntensity: 1.05,
      roughness: 0.3,
      metalness: 0.08,
    })
  );

  // Illuminated Front Door Notice Plaque ("POLICE TELEPHONE / FREE FOR USE OF PUBLIC / PULL TO OPEN")
  const [tNoticeC, tNoticeCtx] = makeCanvas(256, 320);
  tNoticeCtx.fillStyle = '#f2f0e6';
  tNoticeCtx.fillRect(0, 0, 256, 320);
  tNoticeCtx.strokeStyle = '#141820';
  tNoticeCtx.lineWidth = 10;
  tNoticeCtx.strokeRect(10, 10, 236, 300);
  tNoticeCtx.lineWidth = 2;
  tNoticeCtx.strokeRect(20, 20, 216, 280);
  tNoticeCtx.fillStyle = '#11161f';
  tNoticeCtx.textAlign = 'center';
  tNoticeCtx.textBaseline = 'middle';
  tNoticeCtx.font = 'bold 21px "Trebuchet MS", Arial, sans-serif';
  tNoticeCtx.fillText('POLICE TELEPHONE', 128, 46, 200);
  tNoticeCtx.fillRect(36, 62, 184, 3);
  tNoticeCtx.font = 'bold 34px "Trebuchet MS", Arial, sans-serif';
  tNoticeCtx.fillText('FREE', 128, 92);
  tNoticeCtx.font = 'bold 14px "Trebuchet MS", Arial, sans-serif';
  tNoticeCtx.fillText('FOR USE OF', 128, 118);
  tNoticeCtx.font = 'bold 30px "Trebuchet MS", Arial, sans-serif';
  tNoticeCtx.fillText('PUBLIC', 128, 145);
  tNoticeCtx.fillRect(36, 166, 184, 2);
  tNoticeCtx.font = 'bold 12px "Trebuchet MS", Arial, sans-serif';
  tNoticeCtx.fillText('ADVICE & ASSISTANCE', 128, 184, 204);
  tNoticeCtx.fillText('OBTAINABLE IMMEDIATELY', 128, 202, 204);
  tNoticeCtx.fillText('OFFICERS & CARS', 128, 224, 204);
  tNoticeCtx.fillText('RESPOND TO ALL CALLS', 128, 242, 204);
  tNoticeCtx.fillRect(36, 257, 184, 3);
  tNoticeCtx.font = 'bold 22px "Trebuchet MS", Arial, sans-serif';
  tNoticeCtx.fillText('PULL TO OPEN', 128, 282, 200);
  const tNoticeMap = regTex(configureColorTexture(tNoticeC, maxAniso, 1, 1));
  const tardisDoorNotice = regMat(
    new THREE.MeshStandardMaterial({
      map: tNoticeMap,
      emissive: 0xfff9ec,
      emissiveMap: tNoticeMap,
      emissiveIntensity: 0.78,
      roughness: 0.34,
      metalness: 0.04,
    })
  );

  // Classic circular St. John Ambulance door emblem
  const [tBadgeC, tBadgeCtx] = makeCanvas(128, 128);
  tBadgeCtx.fillStyle = '#0e2c5c';
  tBadgeCtx.fillRect(0, 0, 128, 128);
  tBadgeCtx.fillStyle = '#f2f2ee';
  tBadgeCtx.beginPath();
  tBadgeCtx.arc(64, 64, 58, 0, Math.PI * 2);
  tBadgeCtx.fill();
  tBadgeCtx.fillStyle = '#12151a';
  tBadgeCtx.beginPath();
  tBadgeCtx.arc(64, 64, 50, 0, Math.PI * 2);
  tBadgeCtx.fill();
  tBadgeCtx.strokeStyle = '#f2f2ee';
  tBadgeCtx.lineWidth = 3;
  tBadgeCtx.beginPath();
  tBadgeCtx.arc(64, 64, 41, 0, Math.PI * 2);
  tBadgeCtx.stroke();
  // Maltese cross emblem in center
  tBadgeCtx.fillStyle = '#f2f2ee';
  for (let a = 0; a < 4; a++) {
    tBadgeCtx.save();
    tBadgeCtx.translate(64, 64);
    tBadgeCtx.rotate((a * Math.PI) / 2);
    tBadgeCtx.beginPath();
    tBadgeCtx.moveTo(0, -3);
    tBadgeCtx.lineTo(-10, -28);
    tBadgeCtx.lineTo(0, -22);
    tBadgeCtx.lineTo(10, -28);
    tBadgeCtx.closePath();
    tBadgeCtx.fill();
    tBadgeCtx.restore();
  }
  const tBadgeMap = regTex(configureColorTexture(tBadgeC, maxAniso, 1, 1));
  const tardisStJohnBadge = regMat(
    new THREE.MeshStandardMaterial({
      map: tBadgeMap,
      roughness: 0.42,
      metalness: 0.14,
    })
  );

  // Fresnel white roof lantern glass (emissiveIntensity smoothly pulsed per frame in cityGenerator)
  const [tBeaconC, tBeaconCtx] = makeCanvas(64, 64);
  tBeaconCtx.fillStyle = '#eef4fc';
  tBeaconCtx.fillRect(0, 0, 64, 64);
  for (let y = 0; y < 64; y += 8) {
    tBeaconCtx.fillStyle = 'rgba(180, 196, 218, 0.35)';
    tBeaconCtx.fillRect(0, y, 64, 2);
    tBeaconCtx.fillStyle = 'rgba(255, 255, 255, 0.55)';
    tBeaconCtx.fillRect(0, y + 3, 64, 2);
  }
  const tBeaconMap = regTex(configureColorTexture(tBeaconC, maxAniso, 1, 1));
  const tardisRoofBeacon = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: tBeaconMap,
      emissive: 0xf4f8ff,
      emissiveMap: tBeaconMap,
      emissiveIntensity: 0.35,
      roughness: 0.18,
      metalness: 0.04,
    })
  );

  // 7. 1930s Purple & White PCC Streetcar Body, Rails, Overhead Trolley Wires & Cast-Iron Poles
  const streetcarPurple = regMat(
    new THREE.MeshLambertMaterial({
      color: 0x4b1f6f,
    })
  );
  const streetcarWhite = regMat(
    new THREE.MeshLambertMaterial({
      color: 0xf3efe6,
    })
  );
  const streetcarRailSteel = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x626b78,
      roughness: 0.46,
      metalness: 0.72,
    })
  );
  const streetcarRailGroove = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x181c22,
      roughness: 0.88,
      metalness: 0.18,
    })
  );
  const streetcarWire = regMat(
    new THREE.MeshLambertMaterial({
      color: 0x3b332c,
      emissive: 0x12100d,
      emissiveIntensity: 0.25,
    })
  );
  const streetcarPoleIron = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x262b33,
      roughness: 0.56,
      metalness: 0.58,
    })
  );

  // 8. 1930s Carved Brownstone Rowhouses & Dark Commercial Storefront Materials
  const brownstoneTex = buildRefinedMasonryTextures(
    {
      baseRgb: [108, 72, 58],
      mortarHex: '#2b1c17',
      sootStrength: 0.58,
      rows: 10,
      cols: 6,
      style: 'ashlar',
      seed: 6101,
      repeatX: 2,
      repeatY: 4,
    },
    maxAniso
  );
  regTex(brownstoneTex.map);
  regTex(brownstoneTex.bumpMap);
  regTex(brownstoneTex.roughnessMap);
  const brownstone = regMat(
    new THREE.MeshStandardMaterial({
      map: brownstoneTex.map,
      bumpMap: brownstoneTex.bumpMap,
      bumpScale: 4.5,
      roughnessMap: brownstoneTex.roughnessMap,
      roughness: 1.0,
      metalness: 0.04,
    })
  );

  const brownstoneDarkTex = buildRefinedMasonryTextures(
    {
      baseRgb: [82, 54, 44],
      mortarHex: '#211512',
      sootStrength: 0.66,
      rows: 10,
      cols: 6,
      style: 'ashlar',
      seed: 6133,
      repeatX: 2,
      repeatY: 4,
    },
    maxAniso
  );
  regTex(brownstoneDarkTex.map);
  regTex(brownstoneDarkTex.bumpMap);
  regTex(brownstoneDarkTex.roughnessMap);
  const brownstoneDark = regMat(
    new THREE.MeshStandardMaterial({
      map: brownstoneDarkTex.map,
      bumpMap: brownstoneDarkTex.bumpMap,
      bumpScale: 4.8,
      roughnessMap: brownstoneDarkTex.roughnessMap,
      roughness: 1.0,
      metalness: 0.04,
    })
  );

  const storefrontCharcoalTex = buildRefinedMasonryTextures(
    {
      baseRgb: [46, 48, 52],
      mortarHex: '#17191c',
      sootStrength: 0.72,
      rows: 12,
      cols: 8,
      style: 'brick',
      seed: 6179,
      repeatX: 2,
      repeatY: 4,
    },
    maxAniso
  );
  regTex(storefrontCharcoalTex.map);
  regTex(storefrontCharcoalTex.bumpMap);
  regTex(storefrontCharcoalTex.roughnessMap);
  const storefrontCharcoal = regMat(
    new THREE.MeshStandardMaterial({
      map: storefrontCharcoalTex.map,
      bumpMap: storefrontCharcoalTex.bumpMap,
      bumpScale: 5.5,
      roughnessMap: storefrontCharcoalTex.roughnessMap,
      roughness: 1.0,
      metalness: 0.08,
    })
  );

  const [sfWoodC, sfWoodCtx] = makeCanvas(128, 128);
  const [sfWoodBC, sfWoodBCtx] = makeCanvas(128, 128);
  sfWoodCtx.fillStyle = '#201815';
  sfWoodCtx.fillRect(0, 0, 128, 128);
  sfWoodBCtx.fillStyle = '#787878';
  sfWoodBCtx.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 128; i += 4) {
    const shade = (i % 16 === 0) ? 20 : 28 + ((i * 7) % 10);
    sfWoodCtx.fillStyle = `rgb(${shade + 8}, ${shade + 2}, ${shade})`;
    sfWoodCtx.fillRect(0, i, 128, 3);
    const bShade = (i % 16 === 0) ? 92 : 138;
    sfWoodBCtx.fillStyle = `rgb(${bShade}, ${bShade}, ${bShade})`;
    sfWoodBCtx.fillRect(0, i, 128, 3);
  }
  sfWoodCtx.strokeStyle = '#120d0b';
  sfWoodCtx.lineWidth = 3;
  sfWoodCtx.strokeRect(4, 4, 120, 120);
  const sfWoodMap = regTex(configureColorTexture(sfWoodC, maxAniso, 1, 1));
  const sfWoodBump = regTex(configureDataTexture(sfWoodBC, maxAniso, 1, 1));
  const storefrontWoodDark = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x2a201c,
      map: sfWoodMap,
      bumpMap: sfWoodBump,
      bumpScale: 1.6,
      roughness: 0.62,
      metalness: 0.12,
    })
  );

  const storefrontGlassDark = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x10161d,
      emissive: 0x090e14,
      emissiveIntensity: 0.35,
      roughness: 0.14,
      metalness: 0.68,
    })
  );

  const [sfLitC, sfLitCtx] = makeCanvas(256, 256);
  sfLitCtx.fillStyle = '#241b12';
  sfLitCtx.fillRect(0, 0, 256, 256);
  // Dusty warm ambient gradient & interior shop shelf silhouettes
  const sfGrad = sfLitCtx.createLinearGradient(0, 0, 0, 256);
  sfGrad.addColorStop(0, '#4f3518');
  sfGrad.addColorStop(0.55, '#68441e');
  sfGrad.addColorStop(1, '#261a10');
  sfLitCtx.fillStyle = sfGrad;
  sfLitCtx.fillRect(0, 0, 256, 256);
  sfLitCtx.fillStyle = 'rgba(18, 12, 8, 0.55)';
  for (let sy = 36; sy < 230; sy += 46) {
    sfLitCtx.fillRect(14, sy, 228, 9);
  }
  for (let sx = 28; sx < 228; sx += 34) {
    sfLitCtx.fillRect(sx, 72, 16, 42);
    sfLitCtx.fillRect(sx + 8, 154, 14, 38);
  }
  sfLitCtx.strokeStyle = 'rgba(20, 14, 10, 0.72)';
  sfLitCtx.lineWidth = 6;
  sfLitCtx.strokeRect(3, 3, 250, 250);
  const sfLitMap = regTex(configureColorTexture(sfLitC, maxAniso, 1, 1));
  const storefrontGlassDimLit = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x221d16,
      map: sfLitMap,
      emissive: 0x8a5b28,
      emissiveMap: sfLitMap,
      emissiveIntensity: 0.48,
      roughness: 0.18,
      metalness: 0.45,
    })
  );

  const makeAwningMaterial = (stripeColor: string, creamColor: string): THREE.MeshStandardMaterial => {
    const [awC, awCtx] = makeCanvas(256, 256);
    const [awBC, awBCtx] = makeCanvas(256, 256);
    awCtx.fillStyle = creamColor;
    awCtx.fillRect(0, 0, 256, 256);
    awBCtx.fillStyle = '#828282';
    awBCtx.fillRect(0, 0, 256, 256);
    const stripeCount = 8;
    const bandW = 256 / (stripeCount * 2);
    for (let s = 0; s < stripeCount; s++) {
      awCtx.fillStyle = stripeColor;
      awCtx.fillRect(s * bandW * 2, 0, bandW, 256);
      awBCtx.fillStyle = '#a0a0a0';
      awBCtx.fillRect(s * bandW * 2, 0, bandW, 256);
    }
    for (let y = 0; y < 256; y += 4) {
      awCtx.fillStyle = y % 8 === 0 ? 'rgba(18, 15, 12, 0.12)' : 'rgba(255, 245, 225, 0.05)';
      awCtx.fillRect(0, y, 256, 2);
      awBCtx.fillStyle = y % 8 === 0 ? 'rgba(40,40,40,0.35)' : 'rgba(180,180,180,0.25)';
      awBCtx.fillRect(0, y, 256, 2);
    }
    const awMap = regTex(configureColorTexture(awC, maxAniso, 1, 1));
    const awBump = regTex(configureDataTexture(awBC, maxAniso, 1, 1));
    return regMat(
      new THREE.MeshStandardMaterial({
        map: awMap,
        bumpMap: awBump,
        bumpScale: 1.5,
        roughness: 0.92,
        metalness: 0.02,
      })
    );
  };
  const awningStripedBurgundy = makeAwningMaterial('#4a151b', '#8e7e68');
  const awningStripedForest = makeAwningMaterial('#143227', '#887c68');

  // Apply smooth horizon haze & dissolve fade to all surface buildings, plazas, streets, and props
  const noDistanceFade = new Set<THREE.Material>([
    searchlightBeam,
    trainHeadlightBeam,
    carHeadlightBeam,
    hitInvisible,
    zeppelinHull,
    zeppelinFin,
    airshipWindowLit,
    subwayTileWall,
    subwayFloor,
    subwaySafetyYellow,
    subwayTrainBody,
    subwayTrainBodyRed,
    subwayTrainBodyBlue,
    subwayTrainBodyYellow,
    streetcarPurple,
    streetcarWhite,
    subwayWindowLit,
    gravelBallast,
    oceanWater,
    oceanWaterSpecular,
    oceanWaterFlat,
    beachSurf,
    vehicleWindowGlass,
    vanBodyLambert,
    vanGlassLambert,
    vanLampBasic,
    taxiSignLambert,
  ]);
  for (let i = 0; i < materials.length; i++) {
    const m = materials[i];
    if (!noDistanceFade.has(m)) {
      applyDistanceFade(m);
    }
  }

  return {
    limestone,
    terracotta,
    darkBrick,
    tarPaperRoof,
    sootConcrete,
    asphalt,
    sidewalk,
    lobbyMarble,
    mahoganyWood,
    agedBrass,
    verdigrisCopper,
    velvetCrimson,
    windowDark,
    windowWarmLit,
    windowBoarded,
    rubbleStone,
    rustedIron,
    taxiYellow,
    carSedanDark,
    carSedanMaroon,
    carSedanNavy,
    carSedanForest,
    chromeTrim,
    carTire,
    carGlass,
    vehicleWindowGlass,
    carInteriorLeather,
    carInteriorCarpet,
    carDashGlow,
    taxiSignLit,
    zeppelinHull,
    zeppelinFin,
    airshipWindowLit,
    searchlightBeam,
    trainHeadlightBeam,
    carHeadlightBeam,
    relicGlow,
    subwayTileWall,
    subwayFloor,
    subwaySafetyYellow,
    subwayTrainBody,
    subwayTrainBodyRed,
    subwayTrainBodyBlue,
    subwayTrainBodyYellow,
    monorailSteel,
    subwayWindowLit,
    gravelBallast,
    hitInvisible,
    gownEmerald,
    gownGold,
    gownSapphire,
    tuxedoWool,
    tuxedoSatin,
    silkIvory,
    furStole,
    porcelainSkin,
    porcelainFaceFem,
    porcelainFaceMasc,
    mannequinLip,
    mannequinBrow,
    mannequinBlush,
    hairBlonde,
    hairChestnut,
    hairDark,
    midtownTweed,
    midtownNavy,
    midtownCamel,
    midtownClaret,
    midtownSage,
    countryDenim,
    countryFlannel,
    countryChambray,
    countryCalico,
    countryApron,
    countryStraw,
    industrialCoverall,
    industrialOlive,
    industrialCharcoal,
    industrialHelmetSteel,
    industrialHelmetAmber,
    industrialSafetyRed,
    leatherBrown,
    leatherBlack,
    letterParchment,
    waxSealCrimson,
    hotelCarpet,
    hotelPlasterGilt,
    chandelierCrystal,
    hotelMirror,
    hotelDoorFrostedGlass,
    fountainWater,
    oceanWater,
    oceanWaterSpecular,
    oceanWaterFlat,
    beachSurf,
    romanTravertine,
    gardenGrass,
    cypressFoliage,
    weatheredWood,
    crateWood,
    yardDirt,
    truckPaints,
    vanBodyLambert,
    vanGlassLambert,
    vanLampBasic,
    taxiSignLambert,
    shipSteelWhite,
    shipHullRed,
    shipHullPaints,
    shipSteelDeck,
    unionLimestone,
    unionClockFace,
    unionDepartureBoard,
    tardisBlueWood,
    tardisWindowGlass,
    tardisSignTop,
    tardisDoorNotice,
    tardisStJohnBadge,
    tardisRoofBeacon,
    streetcarPurple,
    streetcarWhite,
    streetcarRailSteel,
    streetcarRailGroove,
    streetcarWire,
    streetcarPoleIron,
    brownstone,
    brownstoneDark,
    storefrontCharcoal,
    storefrontWoodDark,
    storefrontGlassDark,
    storefrontGlassDimLit,
    awningStripedBurgundy,
    awningStripedForest,
    setWaterShaderMode,
    setHighlightsEnabled,
    setWireframeEnabled,
    isWireframeEnabled,
    setFlightLodActive,
    isFlightLodActive,
    applyWireframeToObject,
    updateFountainWater,
    updateOceanWater,
    setAtmosphereSun,
    updateDistanceFade,
    applyDistanceFade,
    applyLodDistanceFade,
    createMarqueeMaterial,
    createEvacuationWallSignMaterial,
    createSubwaySignMaterial,
    createRedLineSignMaterial,
    createBlueLineSignMaterial,
    createYellowLineSignMaterial,
    createUnionSignMaterial,
    createGreenTransferSignMaterial,
    createStreetcarStopSignMaterial,
    createStreetcarDestSignMaterial,
    createSubwayPosterMaterial,
    createStorefrontSignMaterial,
    countryTextures,
    dispose: () => {
      countryTextures.dispose();
      textures.forEach((t) => t.dispose());
      materials.forEach((m) => m.dispose());
    },
  };
}
