import * as THREE from 'three';
import {
  CityBlockRecord,
  CollisionBox,
  ConeLightData,
  HotelElevatorZone,
  HotelFloorSlab,
  HotelInteriorZone,
  HotelSpiralStair,
  HotelStairFlight,
  LightAnchor,
  RainShelterBox,
  RainSpoutPoint,
  StaticOccluderRecord,
  WorldArtifact,
} from '../../types/world';
import { formatStreetAddress, hashCoords, mulberry32 } from '../../utils/prng';
import {
  StaticShadowCaster,
  buildStaticOccluderRecord,
  buildStaticPerspectiveShadowVolumeGeometry,
  createClosedPrismOccluderTemplate,
} from '../shadowVolumes';
import {
  CHATSWORTH_CENTER_X,
  CHATSWORTH_CENTER_Z,
  CHATSWORTH_COMPLEX_HOTEL_KEY,
  ChatsworthRole,
  CityBuilderContext,
  GRID_STEP,
  WindowBatch,
  addWindowsGrid,
  applyBoxWorldUVs,
  bakeGroupToParts,
  getChatsworthRole,
  localBoxToWorldAABB,
  localRotatedBoxToWorldOBB,
  pushLightAnchor,
  pushRectCornerSpouts,
} from './shared';
import { HOTEL_ELEV_MAX_X, HOTEL_ELEV_MIN_X } from './hotel';
import { StreetPropsGenerator } from './streetProps';
import { SubwayStationGenerator } from './subwayStation';
import { isPointInWestRailClearance } from './westRailNetwork';

// Shared vertical elevation table across all 5 buildings in the Chatsworth Complex
// so the Floor 6 elevated Art Deco skybridges align cleanly at y = 23.18 m.
export const CHATSWORTH_LOBBY_Y = 0.18;
export const CHATSWORTH_LOBBY_H = 5.4;
export const CHATSWORTH_FLOOR_H = 4.4;
export const CHATSWORTH_SKYBRIDGE_FLOOR_IDX = 5; // Floor 6 (y = 23.18 m)
export const CHATSWORTH_CENTER_FLOORS = 36; // Floors 1..35 enclosed offices + Floor 36 Crown Observation Platform
export const CHATSWORTH_ANNEX_FLOORS = 19; // Floors 1..19 enclosed offices
export const CHATSWORTH_UPPER_SKYBRIDGE_FLOOR_IDX = CHATSWORTH_ANNEX_FLOORS - 1; // Floor 19 (index 18, y = 80.38 m)
export const CHATSWORTH_OBS_FLOOR_IDX = CHATSWORTH_CENTER_FLOORS - 1; // Floor 36 (index 35)

export function getChatsworthFloorY(floorIdx: number): number {
  if (floorIdx <= 0) return CHATSWORTH_LOBBY_Y;
  return CHATSWORTH_LOBBY_Y + CHATSWORTH_LOBBY_H + (floorIdx - 1) * CHATSWORTH_FLOOR_H;
}

export const CHATSWORTH_SKYBRIDGE_Y = getChatsworthFloorY(CHATSWORTH_SKYBRIDGE_FLOOR_IDX); // 23.18 m
export const CHATSWORTH_UPPER_SKYBRIDGE_Y = getChatsworthFloorY(CHATSWORTH_UPPER_SKYBRIDGE_FLOOR_IDX); // 80.38 m
export const CHATSWORTH_OBS_FLOOR_Y = getChatsworthFloorY(CHATSWORTH_OBS_FLOOR_IDX); // 155.18 m
export const CHATSWORTH_OBS_OPEN_AIR_Y = CHATSWORTH_OBS_FLOOR_Y - 0.35; // 154.83 m (render outside world above this Y)

// Central core coordinates (identical in all 5 towers; matches shadowVolumes.ts elevator occluder dims)
const CORE_ELEV_BACK_Z = -5.0;
const CORE_ELEV_FRONT_Z = -1.8;
const CORE_ELEV_CENTER_Z = (CORE_ELEV_BACK_Z + CORE_ELEV_FRONT_Z) * 0.5; // -3.4
const CORE_STAIR_MIN_Z = -5.05;
const CORE_STAIR_MAX_Z = 2.25;
const CORE_LEFT_STAIR_MIN_X = -4.35;
const CORE_LEFT_STAIR_MAX_X = -2.05;
const CORE_RIGHT_STAIR_MIN_X = 2.05;
const CORE_RIGHT_STAIR_MAX_X = 4.35;

// Skybridge dimensions
const BRIDGE_HALF_INNER_W = 2.2;
const BRIDGE_HALF_OUTER_W = 2.65;
const BRIDGE_FLOOR_THICK = 0.24;
const BRIDGE_CEIL_CLEAR_H = 4.16;

// Sky obstacles for circling airships & shuttle:
// 1. Central Chatsworth Spire envelope (up to 236m, obR = 28.3m) — protects upper shaft, crown & 230m needle spire
// 2. Unified 5-tower + 8-walkway complex envelope (up to 114m, obR = 90.5m > max outer tower corner 85.2m) —
//    ensures low/mid airships glide cleanly around all five towers and Floor 6/19 skywalks with zero trapping gaps
export const CHATSWORTH_SKY_OBSTACLES: readonly CollisionBox[] = [
  {
    minX: CHATSWORTH_CENTER_X - 20,
    maxX: CHATSWORTH_CENTER_X + 20,
    minZ: CHATSWORTH_CENTER_Z - 20,
    maxZ: CHATSWORTH_CENTER_Z + 20,
    maxY: 236,
  },
  {
    minX: CHATSWORTH_CENTER_X - 64,
    maxX: CHATSWORTH_CENTER_X + 64,
    minZ: CHATSWORTH_CENTER_Z - 64,
    maxZ: CHATSWORTH_CENTER_Z + 64,
    maxY: 114,
  },
];

type CardinalDir = 'north' | 'east' | 'south' | 'west';

export interface ChatsworthComplexGenerator {
  buildChatsworthBlock: (
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    rng: () => number,
    key: string,
    hasSouthSubwayEntry?: boolean
  ) => CityBlockRecord;
}

const ROLE_DISPLAY_NAME: Record<ChatsworthRole, string> = {
  center: 'Chatsworth Spire',
  north: 'Chatsworth North Annex',
  east: 'Chatsworth East Annex',
  south: 'Chatsworth South Annex',
  west: 'Chatsworth West Annex',
};

const ROLE_MARQUEE_TITLE: Record<ChatsworthRole, string> = {
  center: 'THE CHATSWORTH SPIRE',
  north: 'CHATSWORTH NORTH TOWER',
  east: 'CHATSWORTH EAST TOWER',
  south: 'CHATSWORTH SOUTH TOWER',
  west: 'CHATSWORTH WEST TOWER',
};

const ROLE_CROWN_EXTRA_H: Record<ChatsworthRole, number> = {
  center: 0,
  north: 2.0,
  east: 0.0,
  south: 3.6,
  west: 1.2,
};

function getBridgeDirsForRole(role: ChatsworthRole): CardinalDir[] {
  switch (role) {
    case 'center':
      return ['north', 'east', 'south', 'west'];
    case 'north':
      return ['south'];
    case 'south':
      return ['north'];
    case 'east':
      return ['west'];
    case 'west':
      return ['east'];
  }
}

function buildVerticalGraniteTextures(
  regTex: <T extends THREE.Texture>(t: T) => T
): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const size = 512;
  const rng = mulberry32(193007);

  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cCtx = colorCanvas.getContext('2d')!;

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d')!;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext('2d')!;

  // Base speckled grey-charcoal Art Deco granite tone
  cCtx.fillStyle = '#73777e';
  cCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#929292';
  bCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#848484';
  rCtx.fillRect(0, 0, size, size);

  // Vertically coursed / fluted Art Deco granite ashlar panels (tall narrow vertical strips)
  const cols = 12;
  const colW = size / cols;
  for (let col = 0; col < cols; col++) {
    const x0 = Math.round(col * colW);
    const x1 = Math.round((col + 1) * colW);
    const w = x1 - x0;
    const toneShift = (rng() - 0.5) * 18;
    const baseR = Math.round(112 + toneShift);
    const baseG = Math.round(115 + toneShift);
    const baseB = Math.round(121 + toneShift);

    // Subtle vertical flute shading across each vertical granite slab (bright rib center, shaded edges)
    const grad = cCtx.createLinearGradient(x0, 0, x1, 0);
    grad.addColorStop(0.0, `rgb(${baseR - 22},${baseG - 22},${baseB - 20})`);
    grad.addColorStop(0.14, `rgb(${baseR + 8},${baseG + 8},${baseB + 10})`);
    grad.addColorStop(0.5, `rgb(${baseR + 4},${baseG + 5},${baseB + 7})`);
    grad.addColorStop(0.86, `rgb(${baseR - 4},${baseG - 4},${baseB - 2})`);
    grad.addColorStop(1.0, `rgb(${baseR - 26},${baseG - 26},${baseB - 24})`);
    cCtx.fillStyle = grad;
    cCtx.fillRect(x0, 0, w, size);

    // Matching vertical flute relief in bump map
    const bGrad = bCtx.createLinearGradient(x0, 0, x1, 0);
    bGrad.addColorStop(0.0, '#2e2e2e');
    bGrad.addColorStop(0.12, '#c8c8c8');
    bGrad.addColorStop(0.5, '#b6b6b6');
    bGrad.addColorStop(0.88, '#c2c2c2');
    bGrad.addColorStop(1.0, '#242424');
    bCtx.fillStyle = bGrad;
    bCtx.fillRect(x0, 0, w, size);

    // Semi-polished granite slab face, matte recessed vertical seam
    const rGrad = rCtx.createLinearGradient(x0, 0, x1, 0);
    rGrad.addColorStop(0.0, '#e6e6e6');
    rGrad.addColorStop(0.1, '#787878');
    rGrad.addColorStop(0.9, '#828282');
    rGrad.addColorStop(1.0, '#eaeaea');
    rCtx.fillStyle = rGrad;
    rCtx.fillRect(x0, 0, w, size);

    // Subtle staggered horizontal bed joints between tall vertical granite slabs (2 slabs per tile)
    const numRows = 2;
    const rowOffset = (col % 2) * Math.round(size / (numRows * 2));
    for (let row = 0; row < numRows; row++) {
      const yJoint = (Math.round((row * size) / numRows) + rowOffset) % size;
      cCtx.fillStyle = 'rgba(32, 35, 40, 0.55)';
      cCtx.fillRect(x0, yJoint, w, 2);
      bCtx.fillStyle = '#383838';
      bCtx.fillRect(x0, yJoint, w, 2);
      rCtx.fillStyle = '#dadada';
      rCtx.fillRect(x0, yJoint, w, 2);
    }

    // Crisp recessed vertical joint line between every vertical granite course
    cCtx.fillStyle = 'rgba(22, 25, 30, 0.72)';
    cCtx.fillRect(x0, 0, 2, size);
    bCtx.fillStyle = '#181818';
    bCtx.fillRect(x0, 0, 2, size);
  }

  // Fine vertical mineral streaks & subtle granite rain-wash striations
  for (let i = 0; i < 420; i++) {
    const sx = Math.floor(rng() * size);
    const sy = Math.floor(rng() * size);
    const sw = 1 + Math.floor(rng() * 2);
    const sh = 24 + Math.floor(rng() * 96);
    const dark = rng() < 0.55;
    cCtx.fillStyle = dark ? 'rgba(26, 29, 34, 0.14)' : 'rgba(218, 222, 228, 0.11)';
    cCtx.fillRect(sx, sy, sw, sh);
    bCtx.fillStyle = dark ? 'rgba(70, 70, 70, 0.18)' : 'rgba(210, 210, 210, 0.16)';
    bCtx.fillRect(sx, sy, sw, sh);
  }

  // Crystalline granite mineral speckles (feldspar, quartz & dark biotite mica grain)
  for (let i = 0; i < 18000; i++) {
    const px = Math.floor(rng() * size);
    const py = Math.floor(rng() * size);
    const kind = rng();
    const s = rng() < 0.75 ? 1 : 2;
    if (kind < 0.36) {
      // Dark biotite mica fleck
      cCtx.fillStyle = 'rgba(24, 27, 32, 0.52)';
      bCtx.fillStyle = 'rgba(55, 55, 55, 0.35)';
      rCtx.fillStyle = 'rgba(175, 175, 175, 0.25)';
    } else if (kind < 0.68) {
      // Pale quartz crystal grain
      cCtx.fillStyle = 'rgba(214, 218, 224, 0.44)';
      bCtx.fillStyle = 'rgba(225, 225, 225, 0.32)';
      rCtx.fillStyle = 'rgba(85, 85, 85, 0.25)';
    } else {
      // Warm grey-pink granite feldspar crystal
      cCtx.fillStyle = 'rgba(154, 149, 146, 0.42)';
      bCtx.fillStyle = 'rgba(175, 175, 175, 0.26)';
      rCtx.fillStyle = 'rgba(118, 118, 118, 0.22)';
    }
    cCtx.fillRect(px, py, s, s);
    bCtx.fillRect(px, py, s, s);
    rCtx.fillRect(px, py, s, s);
  }

  const configureTex = (canvas: HTMLCanvasElement, isColor: boolean): THREE.CanvasTexture => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = 4;
    if (isColor) {
      tex.colorSpace = THREE.SRGBColorSpace;
    }
    return regTex(tex);
  };

  return {
    map: configureTex(colorCanvas, true),
    bumpMap: configureTex(bumpCanvas, false),
    roughnessMap: configureTex(roughCanvas, false),
  };
}

function buildReginaldChatsworthPortraitTexture(
  regTex: <T extends THREE.Texture>(t: T) => T
): THREE.CanvasTexture {
  const w = 512;
  const h = 640;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    // Rich oil-painting dark crimson & midnight-navy vignette backdrop
    const bgGrad = ctx.createRadialGradient(w * 0.5, h * 0.36, 30, w * 0.5, h * 0.46, w * 0.85);
    bgGrad.addColorStop(0, '#4a2128');
    bgGrad.addColorStop(0.55, '#251520');
    bgGrad.addColorStop(1, '#100c14');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, w, h);

    // Subtle Art Deco golden sunburst halo radiating behind Reginald Chatsworth
    ctx.save();
    ctx.translate(w * 0.5, h * 0.37);
    for (let i = 0; i < 24; i++) {
      const ang = (i / 24) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, 290, ang - 0.045, ang + 0.045);
      ctx.closePath();
      ctx.fillStyle = i % 2 === 0 ? 'rgba(218, 178, 92, 0.11)' : 'rgba(180, 130, 58, 0.04)';
      ctx.fill();
    }
    // Concentric gilded Deco rings
    ctx.strokeStyle = 'rgba(222, 184, 98, 0.28)';
    ctx.lineWidth = 2.5;
    for (const r of [140, 178, 214]) {
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();

    // Stylized silhouette of The Chatsworth Spire rising in background left
    ctx.fillStyle = 'rgba(206, 170, 92, 0.16)';
    ctx.fillRect(58, 240, 52, 230);
    ctx.fillRect(66, 195, 36, 48);
    ctx.beginPath();
    ctx.moveTo(68, 195);
    ctx.quadraticCurveTo(84, 140, 84, 108);
    ctx.quadraticCurveTo(84, 140, 100, 195);
    ctx.closePath();
    ctx.fill();
    ctx.fillRect(82.5, 68, 3, 46);

    // Broad-shouldered tailored 1930s black tuxedo torso
    const coatGrad = ctx.createLinearGradient(w * 0.18, h * 0.58, w * 0.82, h * 0.96);
    coatGrad.addColorStop(0, '#23262e');
    coatGrad.addColorStop(0.5, '#13161c');
    coatGrad.addColorStop(1, '#090a0e');
    ctx.fillStyle = coatGrad;
    ctx.beginPath();
    ctx.moveTo(w * 0.11, h * 0.94);
    ctx.quadraticCurveTo(w * 0.14, h * 0.62, w * 0.34, h * 0.57);
    ctx.lineTo(w * 0.66, h * 0.57);
    ctx.quadraticCurveTo(w * 0.86, h * 0.62, w * 0.89, h * 0.94);
    ctx.closePath();
    ctx.fill();

    // Crisp starched white tuxedo dress shirt V-front & waistcoat
    ctx.fillStyle = '#ede5d2';
    ctx.beginPath();
    ctx.moveTo(w * 0.42, h * 0.56);
    ctx.lineTo(w * 0.58, h * 0.56);
    ctx.lineTo(w * 0.50, h * 0.77);
    ctx.closePath();
    ctx.fill();

    // Satin peak lapels with subtle sheen
    ctx.fillStyle = '#2e3340';
    ctx.beginPath();
    ctx.moveTo(w * 0.42, h * 0.56);
    ctx.lineTo(w * 0.33, h * 0.63);
    ctx.lineTo(w * 0.37, h * 0.68);
    ctx.lineTo(w * 0.50, h * 0.78);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(w * 0.58, h * 0.56);
    ctx.lineTo(w * 0.67, h * 0.63);
    ctx.lineTo(w * 0.63, h * 0.68);
    ctx.lineTo(w * 0.50, h * 0.78);
    ctx.closePath();
    ctx.fill();

    // White pocket square & crimson carnation boutonniere
    ctx.fillStyle = '#f2ead8';
    ctx.beginPath();
    ctx.moveTo(w * 0.64, h * 0.73);
    ctx.lineTo(w * 0.72, h * 0.71);
    ctx.lineTo(w * 0.71, h * 0.76);
    ctx.lineTo(w * 0.64, h * 0.76);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#a8222a';
    ctx.beginPath();
    ctx.arc(w * 0.61, h * 0.645, 9, 0, Math.PI * 2);
    ctx.fill();

    // Draped gold pocket-watch chain across waistcoat
    ctx.strokeStyle = '#dfb556';
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.moveTo(w * 0.37, h * 0.81);
    ctx.quadraticCurveTo(w * 0.49, h * 0.88, w * 0.62, h * 0.82);
    ctx.stroke();
    ctx.fillStyle = '#f0cc6e';
    ctx.beginPath();
    ctx.arc(w * 0.495, h * 0.865, 5.5, 0, Math.PI * 2);
    ctx.fill();

    // Wing collar & black silk bow tie
    ctx.fillStyle = '#f5efe0';
    ctx.beginPath();
    ctx.moveTo(w * 0.43, h * 0.54);
    ctx.lineTo(w * 0.50, h * 0.585);
    ctx.lineTo(w * 0.57, h * 0.54);
    ctx.lineTo(w * 0.54, h * 0.595);
    ctx.lineTo(w * 0.46, h * 0.595);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#101218';
    ctx.beginPath();
    ctx.moveTo(w * 0.50, h * 0.585);
    ctx.lineTo(w * 0.445, h * 0.562);
    ctx.lineTo(w * 0.445, h * 0.608);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(w * 0.50, h * 0.585);
    ctx.lineTo(w * 0.555, h * 0.562);
    ctx.lineTo(w * 0.555, h * 0.608);
    ctx.closePath();
    ctx.fill();
    ctx.fillRect(w * 0.49, h * 0.574, w * 0.02, 14);

    // Neck & warm oil-painted sculpted head
    const skinGrad = ctx.createRadialGradient(w * 0.48, h * 0.36, 12, w * 0.50, h * 0.40, 105);
    skinGrad.addColorStop(0, '#ebc29a');
    skinGrad.addColorStop(0.55, '#cf9970');
    skinGrad.addColorStop(1, '#8d5b3e');
    ctx.fillStyle = '#b9835e';
    ctx.fillRect(w * 0.445, h * 0.48, w * 0.11, h * 0.085);

    // Ears
    ctx.fillStyle = '#bf8964';
    ctx.beginPath();
    ctx.ellipse(w * 0.355, h * 0.39, 12, 24, -0.1, 0, Math.PI * 2);
    ctx.ellipse(w * 0.645, h * 0.39, 12, 24, 0.1, 0, Math.PI * 2);
    ctx.fill();

    // Face oval with chiseled jawline
    ctx.fillStyle = skinGrad;
    ctx.beginPath();
    ctx.moveTo(w * 0.36, h * 0.34);
    ctx.quadraticCurveTo(w * 0.36, h * 0.47, w * 0.44, h * 0.52);
    ctx.quadraticCurveTo(w * 0.50, h * 0.545, w * 0.56, h * 0.52);
    ctx.quadraticCurveTo(w * 0.64, h * 0.47, w * 0.64, h * 0.34);
    ctx.quadraticCurveTo(w * 0.64, h * 0.22, w * 0.50, h * 0.215);
    ctx.quadraticCurveTo(w * 0.36, h * 0.22, w * 0.36, h * 0.34);
    ctx.closePath();
    ctx.fill();

    // Cheekbone & brow highlight shading
    ctx.fillStyle = 'rgba(255, 224, 192, 0.24)';
    ctx.beginPath();
    ctx.ellipse(w * 0.45, h * 0.32, 34, 18, -0.15, 0, Math.PI * 2);
    ctx.fill();

    // Distinguished silver-streaked slicked-back 1930s hair
    const hairGrad = ctx.createLinearGradient(w * 0.34, h * 0.19, w * 0.66, h * 0.35);
    hairGrad.addColorStop(0, '#5a524c');
    hairGrad.addColorStop(0.35, '#8c867e');
    hairGrad.addColorStop(0.6, '#3c3632');
    hairGrad.addColorStop(1, '#7a756f');
    ctx.fillStyle = hairGrad;
    ctx.beginPath();
    ctx.moveTo(w * 0.348, h * 0.37);
    ctx.quadraticCurveTo(w * 0.335, h * 0.23, w * 0.44, h * 0.195);
    ctx.quadraticCurveTo(w * 0.52, h * 0.18, w * 0.60, h * 0.21);
    ctx.quadraticCurveTo(w * 0.665, h * 0.245, w * 0.652, h * 0.37);
    ctx.quadraticCurveTo(w * 0.625, h * 0.285, w * 0.57, h * 0.265);
    ctx.quadraticCurveTo(w * 0.48, h * 0.248, w * 0.40, h * 0.28);
    ctx.quadraticCurveTo(w * 0.37, h * 0.30, w * 0.348, h * 0.37);
    ctx.closePath();
    ctx.fill();
    // Silver temple streaks
    ctx.strokeStyle = 'rgba(222, 222, 226, 0.55)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(w * 0.36, h * 0.31);
    ctx.quadraticCurveTo(w * 0.42, h * 0.22, w * 0.54, h * 0.22);
    ctx.stroke();

    // Expressive eyebrows, eyes, nose bridge & confident mouth
    ctx.strokeStyle = '#38302a';
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(w * 0.405, h * 0.348);
    ctx.quadraticCurveTo(w * 0.44, h * 0.334, w * 0.475, h * 0.348);
    ctx.moveTo(w * 0.525, h * 0.348);
    ctx.quadraticCurveTo(w * 0.56, h * 0.330, w * 0.595, h * 0.345);
    ctx.stroke();

    // Eyes
    for (const ex of [w * 0.442, w * 0.558]) {
      ctx.fillStyle = '#f3ece0';
      ctx.beginPath();
      ctx.ellipse(ex, h * 0.375, 13, 6.5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#293545';
      ctx.beginPath();
      ctx.arc(ex, h * 0.375, 5.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#0d1016';
      ctx.beginPath();
      ctx.arc(ex, h * 0.375, 2.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(ex - 2, h * 0.372, 1.6, 0, Math.PI * 2);
      ctx.fill();
    }

    // Gold-rimmed monocle over Reginald's right eye (viewer's right) + delicate chain
    ctx.strokeStyle = '#eac264';
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.arc(w * 0.558, h * 0.375, 21, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = 'rgba(235, 245, 255, 0.14)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(234, 194, 100, 0.78)';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(w * 0.599, h * 0.382);
    ctx.quadraticCurveTo(w * 0.635, h * 0.49, w * 0.60, h * 0.585);
    ctx.stroke();

    // Sculpted nose
    ctx.strokeStyle = '#8b593c';
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.moveTo(w * 0.50, h * 0.355);
    ctx.lineTo(w * 0.492, h * 0.432);
    ctx.quadraticCurveTo(w * 0.505, h * 0.442, w * 0.522, h * 0.432);
    ctx.stroke();

    // Distinguished silver-brown Art Deco handlebar mustache!
    const stacheGrad = ctx.createLinearGradient(w * 0.42, h * 0.455, w * 0.58, h * 0.455);
    stacheGrad.addColorStop(0, '#7c7670');
    stacheGrad.addColorStop(0.5, '#463d37');
    stacheGrad.addColorStop(1, '#7c7670');
    ctx.fillStyle = stacheGrad;
    ctx.beginPath();
    ctx.moveTo(w * 0.50, h * 0.452);
    ctx.quadraticCurveTo(w * 0.45, h * 0.442, w * 0.415, h * 0.468);
    ctx.quadraticCurveTo(w * 0.455, h * 0.476, w * 0.50, h * 0.465);
    ctx.quadraticCurveTo(w * 0.545, h * 0.476, w * 0.585, h * 0.468);
    ctx.quadraticCurveTo(w * 0.55, h * 0.442, w * 0.50, h * 0.452);
    ctx.closePath();
    ctx.fill();

    // Confident slight smile below mustache
    ctx.strokeStyle = '#7b4136';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(w * 0.468, h * 0.483);
    ctx.quadraticCurveTo(w * 0.50, h * 0.494, w * 0.532, h * 0.483);
    ctx.stroke();

    // Gold Art Deco double-line inner canvas border & stepped corner ornaments
    ctx.strokeStyle = '#d4aa52';
    ctx.lineWidth = 4;
    ctx.strokeRect(18, 18, w - 36, h - 36);
    ctx.strokeStyle = 'rgba(212, 170, 82, 0.55)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(27, 27, w - 54, h - 54);

    // Bottom gilded portrait inscription band
    ctx.fillStyle = 'rgba(14, 10, 14, 0.84)';
    ctx.fillRect(28, h - 88, w - 56, 60);
    ctx.strokeStyle = '#d4aa52';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(28, h - 88);
    ctx.lineTo(w - 28, h - 88);
    ctx.stroke();

    ctx.fillStyle = '#edd086';
    ctx.font = 'bold 26px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('REGINALD CHATSWORTH', w * 0.5, h - 66);
    ctx.fillStyle = '#bfa05b';
    ctx.font = '14px Georgia, serif';
    ctx.fillText('FOUNDER  ·  THE CHATSWORTH SPIRE  ·  1929', w * 0.5, h - 41);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return regTex(tex);
}

function buildReginaldPlaqueTexture(
  regTex: <T extends THREE.Texture>(t: T) => T
): THREE.CanvasTexture {
  const w = 512;
  const h = 128;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const g = ctx.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, '#8d6d2e');
    g.addColorStop(0.5, '#c8a24f');
    g.addColorStop(1, '#7c5d24');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = '#2a1d0c';
    ctx.lineWidth = 6;
    ctx.strokeRect(8, 8, w - 16, h - 16);
    ctx.strokeStyle = '#f2d98d';
    ctx.lineWidth = 2;
    ctx.strokeRect(15, 15, w - 30, h - 30);

    ctx.fillStyle = '#1b1207';
    ctx.font = 'bold 28px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('REGINALD CHATSWORTH', w * 0.5, h * 0.42);
    ctx.font = 'bold 14px Georgia, serif';
    ctx.fillText('VISIONARY  ·  METROPOLIS  ·  EST. 1929', w * 0.5, h * 0.72);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return regTex(tex);
}

function buildDecoLobbyMuralTexture(
  regTex: <T extends THREE.Texture>(t: T) => T
): THREE.CanvasTexture {
  const w = 512;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    // Deep obsidian-emerald Art Deco lacquer field
    const bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#0d181a');
    bg.addColorStop(0.5, '#132225');
    bg.addColorStop(1, '#0b1114');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Radiating golden Art Deco sunburst fan from bottom center
    ctx.save();
    ctx.translate(w * 0.5, h * 0.88);
    for (let i = -8; i <= 8; i++) {
      const a0 = -Math.PI * 0.5 + i * 0.105;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, 480, a0 - 0.032, a0 + 0.032);
      ctx.closePath();
      ctx.fillStyle = i % 2 === 0 ? 'rgba(222, 182, 88, 0.34)' : 'rgba(195, 152, 68, 0.14)';
      ctx.fill();
    }
    ctx.restore();

    // Stepped Art Deco skyscraper ziggurat relief silhouette in brushed gold & silver
    const spireGrad = ctx.createLinearGradient(w * 0.3, 40, w * 0.7, h);
    spireGrad.addColorStop(0, '#f2d98e');
    spireGrad.addColorStop(0.5, '#c69943');
    spireGrad.addColorStop(1, '#7e5d22');
    ctx.fillStyle = spireGrad;
    ctx.fillRect(w * 0.36, h * 0.42, w * 0.28, h * 0.50);
    ctx.fillRect(w * 0.41, h * 0.28, w * 0.18, h * 0.16);
    ctx.fillRect(w * 0.45, h * 0.18, w * 0.10, h * 0.12);
    ctx.beginPath();
    ctx.moveTo(w * 0.46, h * 0.18);
    ctx.lineTo(w * 0.50, h * 0.05);
    ctx.lineTo(w * 0.54, h * 0.18);
    ctx.closePath();
    ctx.fill();

    // Dark stepped interior fluting cutouts inside the gilded spire
    ctx.fillStyle = '#0e191c';
    for (const fx of [w * 0.40, w * 0.45, w * 0.50, w * 0.55, w * 0.60]) {
      ctx.fillRect(fx - 4, h * 0.46, 8, h * 0.44);
    }

    // Flanking geometric Art Deco chevrons & concentric diamond arches
    ctx.strokeStyle = '#dfb85c';
    ctx.lineWidth = 4;
    for (let cy = 96; cy < h - 70; cy += 64) {
      ctx.beginPath();
      ctx.moveTo(40, cy + 28);
      ctx.lineTo(w * 0.24, cy);
      ctx.lineTo(w * 0.32, cy + 20);
      ctx.moveTo(w - 40, cy + 28);
      ctx.lineTo(w * 0.76, cy);
      ctx.lineTo(w * 0.68, cy + 20);
      ctx.stroke();
    }

    // Double stepped gilded border frame
    ctx.strokeStyle = '#e5c168';
    ctx.lineWidth = 6;
    ctx.strokeRect(16, 16, w - 32, h - 32);
    ctx.strokeStyle = 'rgba(229, 193, 104, 0.55)';
    ctx.lineWidth = 2;
    ctx.strokeRect(28, 28, w - 56, h - 56);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return regTex(tex);
}

export function createChatsworthComplexGenerator(
  ctx: CityBuilderContext,
  streetProps: StreetPropsGenerator,
  subway: SubwayStationGenerator
): ChatsworthComplexGenerator {
  const {
    seed,
    mats,
    isSoftwareGl,
    regGeo,
    regMat,
    regTex,
    streetPlaneGeo,
    sidewalkGeo,
    lampPoleOccluder,
    pushStaticBoxCaster,
    pushStaticPrismCaster,
    finalizeBlockShadowMesh,
    flushWindowBatch,
    isPointInStreetcarClearance,
  } = ctx;
  const { buildStreetlamp, placeStreetCrowdAndLetters } = streetProps;
  const { addGroundWithSubwayCutout, pushSouthSubwaySurfaceCasters } = subway;

  // =========================================================================
  // SHARED ART DECO MATERIALS (never mutate shared mats.* instances)
  // =========================================================================
  const reginaldPortraitTex = buildReginaldChatsworthPortraitTexture(regTex);
  const reginaldPlaqueTex = buildReginaldPlaqueTexture(regTex);
  const decoMuralTex = buildDecoLobbyMuralTexture(regTex);

  const shinyColumnChromeMat = regMat(
    mats.applyDistanceFade(
      new THREE.MeshStandardMaterial({
        color: 0xe6eaf2,
        metalness: 0.94,
        roughness: 0.10,
      })
    )
  );
  const shinyColumnBrassMat = regMat(
    mats.applyDistanceFade(
      new THREE.MeshStandardMaterial({
        color: 0xe6be63,
        metalness: 0.92,
        roughness: 0.14,
      })
    )
  );
  const lobbyOnyxMat = regMat(
    mats.applyDistanceFade(
      new THREE.MeshStandardMaterial({
        color: 0x151d1c,
        metalness: 0.28,
        roughness: 0.16,
      })
    )
  );
  const reginaldPortraitMat = regMat(
    mats.applyDistanceFade(
      new THREE.MeshStandardMaterial({
        map: reginaldPortraitTex,
        emissiveMap: reginaldPortraitTex,
        emissive: new THREE.Color(0xfff0d4),
        emissiveIntensity: 0.26,
        roughness: 0.42,
        metalness: 0.08,
      })
    )
  );
  const reginaldPlaqueMat = regMat(
    mats.applyDistanceFade(
      new THREE.MeshStandardMaterial({
        map: reginaldPlaqueTex,
        emissiveMap: reginaldPlaqueTex,
        emissive: new THREE.Color(0xffe4a8),
        emissiveIntensity: 0.18,
        metalness: 0.72,
        roughness: 0.28,
      })
    )
  );
  const decoMuralMat = regMat(
    mats.applyDistanceFade(
      new THREE.MeshStandardMaterial({
        map: decoMuralTex,
        emissiveMap: decoMuralTex,
        emissive: new THREE.Color(0xffe09c),
        emissiveIntensity: 0.16,
        metalness: 0.56,
        roughness: 0.26,
      })
    )
  );
  const stainlessMat = regMat(
    mats.applyDistanceFade(
      new THREE.MeshStandardMaterial({
        color: 0xcbd4de,
        metalness: 0.78,
        roughness: 0.26,
      })
    )
  );
  const brushedSteelMat = regMat(
    mats.applyDistanceFade(
      new THREE.MeshStandardMaterial({
        color: 0x8d97a2,
        metalness: 0.68,
        roughness: 0.36,
      })
    )
  );
  const darkIronMat = regMat(
    mats.applyDistanceFade(
      new THREE.MeshStandardMaterial({
        color: 0x22262c,
        roughness: 0.44,
        metalness: 0.76,
      })
    )
  );
  const darkGraniteMat = regMat(
    mats.applyDistanceFade(
      new THREE.MeshStandardMaterial({
        color: 0x1b1f26,
        roughness: 0.36,
        metalness: 0.24,
      })
    )
  );
  const verticalGraniteTex = buildVerticalGraniteTextures(regTex);
  const verticalGraniteMat = regMat(
    mats.applyDistanceFade(
      new THREE.MeshStandardMaterial({
        map: verticalGraniteTex.map,
        bumpMap: verticalGraniteTex.bumpMap,
        bumpScale: 4.8,
        roughnessMap: verticalGraniteTex.roughnessMap,
        roughness: 0.95,
        metalness: 0.14,
      })
    )
  );
  const creamStoneMat = regMat(
    mats.applyDistanceFade(
      new THREE.MeshStandardMaterial({
        color: 0xc2b9a7,
        roughness: 0.76,
        metalness: 0.08,
      })
    )
  );
  const spandrelSlateMat = regMat(
    mats.applyDistanceFade(
      new THREE.MeshStandardMaterial({
        color: 0x2c323b,
        roughness: 0.48,
        metalness: 0.42,
      })
    )
  );
  const crownGlowMat = regMat(
    mats.applyDistanceFade(
      new THREE.MeshStandardMaterial({
        color: 0xffe8b8,
        emissive: 0xffc864,
        emissiveIntensity: 0.82,
        roughness: 0.24,
        metalness: 0.12,
      })
    )
  );
  const officeFloorMat = regMat(
    mats.applyDistanceFade(
      new THREE.MeshStandardMaterial({
        color: 0x7a6856,
        roughness: 0.62,
        metalness: 0.10,
      })
    )
  );
  const deskOakMat = regMat(
    mats.applyDistanceFade(
      new THREE.MeshStandardMaterial({
        color: 0x5c3920,
        roughness: 0.56,
        metalness: 0.12,
      })
    )
  );
  const chairLeatherMat = regMat(
    mats.applyDistanceFade(
      new THREE.MeshStandardMaterial({
        color: 0x3b261b,
        roughness: 0.62,
        metalness: 0.08,
      })
    )
  );
  const fileCabinetMat = regMat(
    mats.applyDistanceFade(
      new THREE.MeshStandardMaterial({
        color: 0x2f4338,
        roughness: 0.46,
        metalness: 0.38,
      })
    )
  );
  const typewriterBodyMat = regMat(
    mats.applyDistanceFade(
      new THREE.MeshStandardMaterial({
        color: 0x171a1f,
        roughness: 0.32,
        metalness: 0.48,
      })
    )
  );
  const typewriterKeysMat = regMat(
    mats.applyDistanceFade(
      new THREE.MeshStandardMaterial({
        color: 0xd8d2c3,
        roughness: 0.45,
        metalness: 0.25,
      })
    )
  );
  const paperCreamMat = regMat(
    mats.applyDistanceFade(
      new THREE.MeshStandardMaterial({
        color: 0xebe3ce,
        roughness: 0.86,
        metalness: 0.0,
      })
    )
  );
  const manilaFolderMat = regMat(
    mats.applyDistanceFade(
      new THREE.MeshStandardMaterial({
        color: 0xd6b97c,
        roughness: 0.82,
        metalness: 0.0,
      })
    )
  );
  const ceramicCupMat = regMat(
    mats.applyDistanceFade(
      new THREE.MeshStandardMaterial({
        color: 0xf1ece1,
        roughness: 0.28,
        metalness: 0.05,
      })
    )
  );
  const coffeeDarkMat = regMat(
    mats.applyDistanceFade(
      new THREE.MeshStandardMaterial({
        color: 0x26150b,
        roughness: 0.18,
        metalness: 0.1,
      })
    )
  );
  const bankerLampGreenMat = regMat(
    mats.applyDistanceFade(
      new THREE.MeshStandardMaterial({
        color: 0x1d7a46,
        emissive: 0x20884a,
        emissiveIntensity: 0.45,
        roughness: 0.25,
        metalness: 0.1,
      })
    )
  );
  const elevPitMat = regMat(
    mats.applyDistanceFade(
      new THREE.MeshStandardMaterial({
        color: 0x111216,
        roughness: 0.92,
        metalness: 0.2,
      })
    )
  );

  // Decorative floor-to-floor pipe materials (copper, brass, cast iron, steam steel)
  const pipeMaterials = [
    regMat(
      mats.applyDistanceFade(
        new THREE.MeshStandardMaterial({ color: 0xa45d36, metalness: 0.76, roughness: 0.32 })
      )
    ),
    regMat(
      mats.applyDistanceFade(
        new THREE.MeshStandardMaterial({ color: 0xbd9845, metalness: 0.80, roughness: 0.28 })
      )
    ),
    regMat(
      mats.applyDistanceFade(
        new THREE.MeshStandardMaterial({ color: 0x3b424c, metalness: 0.64, roughness: 0.46 })
      )
    ),
    regMat(
      mats.applyDistanceFade(
        new THREE.MeshStandardMaterial({ color: 0x64726c, metalness: 0.48, roughness: 0.48 })
      )
    ),
  ];

  // =========================================================================
  // SHARED GEOMETRIES (ENTRANCE DOORS, ELEVATOR LATTICE, FURNITURE, OCCLUDERS)
  // =========================================================================
  const colOccluder = createClosedPrismOccluderTemplate(0.36, 0.38, 1.0, 8);
  const spireOccluder = createClosedPrismOccluderTemplate(0.08, 1.85, 24.8, 8);
  const annexFinialOccluder = createClosedPrismOccluderTemplate(0.06, 0.95, 8.0, 6);
  const crownTierSpecs = [
    { rBot: 12.6, rTop: 10.7, h: 6.2, numTri: 7 },
    { rBot: 10.6, rTop: 8.8, h: 6.4, numTri: 7 },
    { rBot: 8.7, rTop: 7.0, h: 6.6, numTri: 5 },
    { rBot: 6.9, rTop: 5.3, h: 6.8, numTri: 5 },
    { rBot: 5.2, rTop: 3.7, h: 6.6, numTri: 3 },
    { rBot: 3.6, rTop: 2.3, h: 6.4, numTri: 3 },
    { rBot: 2.25, rTop: 1.35, h: 4.9, numTri: 1 },
  ] as const;
  const crownTierOccluders = crownTierSpecs.map((tier) =>
    createClosedPrismOccluderTemplate(tier.rTop, tier.rBot, tier.h, 12)
  );

  // Shared bridge portal double-door geos (4.4m wide × 4.16m tall opening, seals interior until approached)
  const brDoorTransomFrameGeo = regGeo(new THREE.BoxGeometry(4.46, 0.88, 0.20));
  const brDoorTransomGlassGeo = regGeo(new THREE.BoxGeometry(4.18, 0.62, 0.08));
  const brDoorLeafBrassGeo = regGeo(new THREE.BoxGeometry(2.20, 3.24, 0.11));
  const brDoorLeafFrameGeo = regGeo(new THREE.BoxGeometry(2.06, 3.10, 0.13));
  const brDoorLeafGlassGeo = regGeo(new THREE.BoxGeometry(1.54, 2.08, 0.15));
  const brDoorLeafKickGeo = regGeo(new THREE.BoxGeometry(2.02, 0.78, 0.15));
  const brDoorHandleGeo = regGeo(new THREE.CylinderGeometry(0.035, 0.035, 0.92, 6));

  // Entrance door shared geos (exact dimensions matching shadowVolumes.ts hotelDoors occluder!)
  const entSillGeo = regGeo(new THREE.BoxGeometry(6.0, 0.04, 0.7));
  const entTransomFrameGeo = regGeo(new THREE.BoxGeometry(5.84, 1.88, 0.22));
  const entTransomGlassGeo = regGeo(new THREE.BoxGeometry(5.48, 1.56, 0.08));
  const entTransomBarHGeo = regGeo(new THREE.BoxGeometry(5.6, 0.08, 0.26));
  const entTransomBarVGeo = regGeo(new THREE.BoxGeometry(0.08, 1.72, 0.26));
  const entLeafBrassEdgeGeo = regGeo(new THREE.BoxGeometry(2.9, 3.32, 0.12));
  const entLeafFrameGeo = regGeo(new THREE.BoxGeometry(2.74, 3.18, 0.145));
  const entLeafGlassGeo = regGeo(new THREE.BoxGeometry(2.04, 2.16, 0.165));
  const entLeafKickGeo = regGeo(new THREE.BoxGeometry(2.68, 0.82, 0.165));
  const entLeafRailGeo = regGeo(new THREE.BoxGeometry(2.68, 0.14, 0.175));
  const entGrilleVGeo = regGeo(new THREE.BoxGeometry(0.06, 2.12, 0.185));
  const entGrilleHGeo = regGeo(new THREE.BoxGeometry(2.02, 0.06, 0.185));
  const entGrilleDiagGeo = regGeo(new THREE.BoxGeometry(0.055, 1.64, 0.185));
  const entHandlePlateGeo = regGeo(new THREE.BoxGeometry(0.18, 1.48, 0.185));
  const entHandleBracketGeo = regGeo(new THREE.BoxGeometry(0.09, 0.09, 0.36));
  const entHandleBarGeo = regGeo(new THREE.CylinderGeometry(0.04, 0.04, 1.24, 8));
  const entAstragalGeo = regGeo(new THREE.BoxGeometry(0.11, 3.34, 0.185));

  // Shared elevator bi-parting folding metal lattice door builder (matching hotel.ts & shadowVolumes.ts)
  const buildElevatorDoorLeafParts = (
    dir: 1 | -1,
    isCabinDoor: boolean
  ): Array<{ geo: THREE.BufferGeometry; mat: THREE.Material }> => {
    const tmp = new THREE.Group();
    const tmpGeos: THREE.BufferGeometry[] = [];
    const h = isCabinDoor ? 2.66 : 2.78;
    const leafW = 1.24;
    const thick = 0.052;
    const addBox = (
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
      tmpGeos.push(g);
      const m = new THREE.Mesh(g, mat);
      m.position.set(px, py, pz);
      m.rotation.z = rz;
      tmp.add(m);
    };
    const picketMat = isCabinDoor ? mats.agedBrass : darkIronMat;
    const scissorMat = isCabinDoor ? darkIronMat : mats.agedBrass;

    const numPickets = 6;
    for (let i = 0; i < numPickets; i++) {
      const lx = dir * (0.04 + (i / (numPickets - 1)) * (leafW - 0.08));
      addBox(0.048, h, thick, lx, h * 0.5, 0, picketMat);
    }
    addBox(leafW, 0.075, thick * 1.15, dir * leafW * 0.5, h - 0.038, 0, mats.agedBrass);
    addBox(leafW, 0.065, thick * 1.15, dir * leafW * 0.5, 0.033, 0, mats.agedBrass);

    const bayW = (leafW - 0.08) / (numPickets - 1);
    const diagLen = Math.hypot(bayW, 0.44);
    const diagAng = Math.atan2(0.44, bayW);
    for (const bandY of [0.46, 1.38, 2.26]) {
      for (let i = 0; i < numPickets - 1; i++) {
        const cxBay = dir * (0.04 + (i + 0.5) * bayW);
        addBox(diagLen, 0.030, 0.022, cxBay, bandY, 0.016, scissorMat, diagAng);
        addBox(diagLen, 0.030, 0.022, cxBay, bandY, -0.016, scissorMat, -diagAng);
      }
    }
    addBox(0.075, h, thick * 1.25, dir * (leafW - 0.02), h * 0.5, 0, mats.agedBrass);
    addBox(0.055, 0.34, 0.11, dir * (leafW - 0.12), 1.24, 0, mats.agedBrass);

    const baked = bakeGroupToParts(tmp, (g) => regGeo(g));
    for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();
    return baked;
  };

  const floorDoorLeftParts = buildElevatorDoorLeafParts(1, false);
  const floorDoorRightParts = buildElevatorDoorLeafParts(-1, false);
  const cabDoorLeftParts = buildElevatorDoorLeafParts(1, true);
  const cabDoorRightParts = buildElevatorDoorLeafParts(-1, true);

  const createBiPartingElevatorDoorGroup = (isCabinDoor: boolean): THREE.Group => {
    const grp = new THREE.Group();
    const leftPivot = new THREE.Group();
    leftPivot.position.set(-1.24, 0, 0);
    const leftParts = isCabinDoor ? cabDoorLeftParts : floorDoorLeftParts;
    for (let i = 0; i < leftParts.length; i++) {
      leftPivot.add(new THREE.Mesh(leftParts[i].geo, leftParts[i].mat));
    }
    const rightPivot = new THREE.Group();
    rightPivot.position.set(1.24, 0, 0);
    const rightParts = isCabinDoor ? cabDoorRightParts : floorDoorRightParts;
    for (let i = 0; i < rightParts.length; i++) {
      rightPivot.add(new THREE.Mesh(rightParts[i].geo, rightParts[i].mat));
    }
    grp.add(leftPivot, rightPivot);
    return grp;
  };

  // Pre-baked Office Desk + Chair + Filing Cabinet + Typewriter shared part sets (for InstancedMesh!)
  const bakeMultiMatTemplate = (
    populate: (
      addBox: (
        bw: number,
        bh: number,
        bd: number,
        px: number,
        py: number,
        pz: number,
        mat: THREE.Material,
        rx?: number,
        ry?: number,
        rz?: number
      ) => void,
      addCyl: (
        rt: number,
        rb: number,
        h: number,
        seg: number,
        px: number,
        py: number,
        pz: number,
        mat: THREE.Material,
        rx?: number,
        ry?: number,
        rz?: number
      ) => void
    ) => void
  ): Array<{ geo: THREE.BufferGeometry; mat: THREE.Material }> => {
    const tmp = new THREE.Group();
    const tmpGeos: THREE.BufferGeometry[] = [];
    const addBox = (
      bw: number,
      bh: number,
      bd: number,
      px: number,
      py: number,
      pz: number,
      mat: THREE.Material,
      rx = 0,
      ry = 0,
      rz = 0
    ) => {
      const g = new THREE.BoxGeometry(bw, bh, bd);
      tmpGeos.push(g);
      const m = new THREE.Mesh(g, mat);
      m.position.set(px, py, pz);
      m.rotation.set(rx, ry, rz);
      tmp.add(m);
    };
    const addCyl = (
      rt: number,
      rb: number,
      h: number,
      seg: number,
      px: number,
      py: number,
      pz: number,
      mat: THREE.Material,
      rx = 0,
      ry = 0,
      rz = 0
    ) => {
      const g = new THREE.CylinderGeometry(rt, rb, h, seg);
      tmpGeos.push(g);
      const m = new THREE.Mesh(g, mat);
      m.position.set(px, py, pz);
      m.rotation.set(rx, ry, rz);
      tmp.add(m);
    };
    populate(addBox, addCyl);
    const baked = bakeGroupToParts(tmp, (g) => regGeo(g));
    for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();
    return baked;
  };

  // 1930s Art Deco Executive/Clerk Office Desk + Swivel Chair (centered at origin, desk top at y = 0.78)
  const deskUnitParts = bakeMultiMatTemplate((addBox, addCyl) => {
    // Desk top (1.66 x 0.06 x 0.86)
    addBox(1.66, 0.06, 0.86, 0, 0.75, 0, deskOakMat);
    // Leather blotter pad slightly proud on top
    addBox(0.76, 0.012, 0.48, 0, 0.786, 0.06, chairLeatherMat);
    // Twin side drawer pedestals + modesty back panel
    addBox(0.42, 0.72, 0.78, -0.58, 0.36, 0, deskOakMat);
    addBox(0.42, 0.72, 0.78, 0.58, 0.36, 0, deskOakMat);
    addBox(0.76, 0.58, 0.06, 0, 0.43, -0.34, deskOakMat);
    // Brass drawer pulls (3 drawers each side)
    for (const sx of [-0.58, 0.58]) {
      for (const dy of [0.18, 0.40, 0.60]) {
        addBox(0.14, 0.03, 0.04, sx, dy, 0.40, mats.agedBrass);
      }
    }
    // Tucked wooden/leather swivel chair at z = +0.58
    addBox(0.50, 0.06, 0.48, 0, 0.47, 0.58, chairLeatherMat);
    addBox(0.48, 0.44, 0.06, 0, 0.72, 0.80, chairLeatherMat);
    addBox(0.06, 0.24, 0.42, -0.24, 0.60, 0.60, deskOakMat);
    addBox(0.06, 0.24, 0.42, 0.24, 0.60, 0.60, deskOakMat);
    addCyl(0.04, 0.05, 0.38, 6, 0, 0.26, 0.58, darkIronMat);
    addBox(0.56, 0.04, 0.06, 0, 0.07, 0.58, darkIronMat);
    addBox(0.06, 0.04, 0.56, 0, 0.07, 0.58, darkIronMat);
  });

  // 1930s Vintage Mechanical Typewriter (rests on desk top y = 0.78!)
  const typewriterParts = bakeMultiMatTemplate((addBox, addCyl) => {
    // Stepped black enamel cast-iron body
    addBox(0.36, 0.11, 0.26, 0, 0.055, -0.02, typewriterBodyMat);
    addBox(0.34, 0.09, 0.14, 0, 0.135, -0.08, typewriterBodyMat);
    // Ribbon spool caps
    addCyl(0.042, 0.042, 0.03, 8, -0.11, 0.185, -0.06, mats.agedBrass);
    addCyl(0.042, 0.042, 0.03, 8, 0.11, 0.185, -0.06, mats.agedBrass);
    // Rubber roller platen + carriage knobs + stainless return lever
    addCyl(0.034, 0.034, 0.44, 8, 0, 0.19, -0.14, typewriterBodyMat, 0, 0, Math.PI / 2);
    addCyl(0.042, 0.042, 0.03, 8, -0.24, 0.19, -0.14, stainlessMat, 0, 0, Math.PI / 2);
    addCyl(0.042, 0.042, 0.03, 8, 0.24, 0.19, -0.14, stainlessMat, 0, 0, Math.PI / 2);
    addBox(0.12, 0.016, 0.02, -0.19, 0.23, -0.10, stainlessMat, 0, 0.35, 0);
    // Sloped tiered keyboard rows
    addBox(0.30, 0.026, 0.04, 0, 0.095, 0.07, typewriterKeysMat, 0.24, 0, 0);
    addBox(0.31, 0.026, 0.04, 0, 0.068, 0.115, typewriterKeysMat, 0.24, 0, 0);
    addBox(0.28, 0.022, 0.035, 0, 0.044, 0.155, typewriterKeysMat, 0.24, 0, 0);
    // Space bar
    addBox(0.18, 0.018, 0.024, 0, 0.026, 0.185, typewriterBodyMat);
    // Crisp sheet of cream paper rising out of the roller!
    addBox(0.21, 0.22, 0.008, 0, 0.30, -0.16, paperCreamMat, -0.18, 0, 0);
  });

  // Green Banker's Desk Lamp (rests on desk top y = 0.78!)
  const bankerLampParts = bakeMultiMatTemplate((addBox, addCyl) => {
    addCyl(0.07, 0.085, 0.03, 8, 0, 0.015, 0, mats.agedBrass);
    addCyl(0.014, 0.016, 0.28, 6, 0, 0.16, 0, mats.agedBrass);
    addBox(0.24, 0.075, 0.11, 0, 0.31, 0.02, bankerLampGreenMat, 0.15, 0, 0);
  });

  // 4-Drawer Steel Filing Cabinet (0.52 x 1.38 x 0.64)
  const filingCabinetParts = bakeMultiMatTemplate((addBox) => {
    addBox(0.52, 1.38, 0.64, 0, 0.69, 0, fileCabinetMat);
    for (let d = 0; d < 4; d++) {
      const dy = 0.20 + d * 0.33;
      addBox(0.46, 0.28, 0.02, 0, dy, 0.325, fileCabinetMat);
      addBox(0.11, 0.04, 0.035, 0, dy + 0.05, 0.34, mats.agedBrass);
      addBox(0.14, 0.025, 0.04, 0, dy - 0.04, 0.345, stainlessMat);
    }
  });

  // 4-Drawer Steel Filing Cabinet — Drawer 3 pulled partway open with manila folders & papers peeking out!
  const openFilingCabinetParts = bakeMultiMatTemplate((addBox) => {
    addBox(0.52, 1.38, 0.64, 0, 0.69, 0, fileCabinetMat);
    for (let d = 0; d < 4; d++) {
      const dy = 0.20 + d * 0.33;
      const pull = d === 2 ? 0.24 : 0;
      if (pull > 0) {
        // Pulled drawer sides, floor, and packed manila/cream folders
        addBox(0.44, 0.22, pull + 0.06, 0, dy - 0.02, 0.32 + pull * 0.5 - 0.03, darkIronMat);
        for (let f = 0; f < 5; f++) {
          const fz = 0.33 + f * 0.042;
          const fMat = f % 2 === 0 ? manilaFolderMat : paperCreamMat;
          addBox(0.38, 0.24, 0.016, (f - 2) * 0.008, dy + 0.03 + (f % 2) * 0.015, fz, fMat, 0.08, 0, (f - 2) * 0.02);
        }
      }
      addBox(0.46, 0.28, 0.02, 0, dy, 0.325 + pull, fileCabinetMat);
      addBox(0.11, 0.04, 0.035, 0, dy + 0.05, 0.34 + pull, mats.agedBrass);
      addBox(0.14, 0.025, 0.04, 0, dy - 0.04, 0.345 + pull, stainlessMat);
    }
    // Stacked folder pile resting on top of the filing cabinet
    addBox(0.30, 0.032, 0.24, -0.04, 1.398, 0.02, manilaFolderMat, 0, 0.14, 0);
    addBox(0.24, 0.018, 0.30, 0.03, 1.424, -0.02, paperCreamMat, 0, -0.22, 0);
  });

  // 1930s Art Deco Office Coffee Station (1.50 x 1.45 x 0.62 credenza + stainless urn + mugs + wastebasket)
  const coffeeStationParts = bakeMultiMatTemplate((addBox, addCyl) => {
    // Mahogany credenza body + dark granite counter top + brass rail trim
    addBox(1.44, 0.80, 0.58, 0, 0.40, 0, mats.mahoganyWood);
    addBox(1.52, 0.06, 0.64, 0, 0.83, 0, darkGraniteMat);
    addBox(1.54, 0.03, 0.03, 0, 0.85, 0.325, mats.agedBrass);
    // Cabinet doors & brass pulls
    for (const dx of [-0.34, 0.34]) {
      addBox(0.62, 0.64, 0.02, dx, 0.42, 0.295, deskOakMat);
      addBox(0.03, 0.14, 0.04, dx > 0 ? 0.09 : -0.09, 0.46, 0.315, mats.agedBrass);
    }
    // Tall polished stainless-steel 1930s Art Deco coffee urn / percolator on left side
    addCyl(0.15, 0.17, 0.06, 10, -0.44, 0.89, -0.02, darkIronMat);
    addCyl(0.14, 0.14, 0.44, 12, -0.44, 1.14, -0.02, stainlessMat);
    addCyl(0.07, 0.14, 0.09, 12, -0.44, 1.40, -0.02, stainlessMat);
    addCyl(0.032, 0.032, 0.05, 8, -0.44, 1.47, -0.02, darkIronMat);
    // Brass spigot + side handles on coffee urn
    addBox(0.035, 0.035, 0.10, -0.44, 0.99, 0.14, mats.agedBrass);
    addBox(0.05, 0.02, 0.02, -0.44, 1.02, 0.17, darkIronMat);
    addBox(0.04, 0.14, 0.03, -0.60, 1.16, -0.02, darkIronMat);
    addBox(0.04, 0.14, 0.03, -0.28, 1.16, -0.02, darkIronMat);
    // Second smaller hot-water / decaf carafe beside urn
    addCyl(0.075, 0.095, 0.24, 10, -0.08, 0.98, -0.05, brushedSteelMat);
    addCyl(0.085, 0.085, 0.025, 10, -0.08, 1.11, -0.05, darkIronMat);
    // Brass serving tray + ceramic coffee mugs + sugar & creamer pots on right side
    addBox(0.62, 0.02, 0.40, 0.36, 0.87, 0.02, mats.agedBrass);
    const mugCoords: Array<[number, number]> = [
      [0.16, 0.10],
      [0.30, 0.12],
      [0.44, 0.08],
      [0.56, 0.11],
      [0.22, -0.06],
    ];
    for (let mi = 0; mi < mugCoords.length; mi++) {
      const [mx, mz] = mugCoords[mi];
      addCyl(0.042, 0.038, 0.095, 8, mx, 0.928, mz, ceramicCupMat);
      addCyl(0.034, 0.034, 0.008, 8, mx, 0.972, mz, coffeeDarkMat);
    }
    // Sugar canister & creamer pitcher
    addCyl(0.055, 0.055, 0.11, 8, 0.42, 0.935, -0.08, ceramicCupMat);
    addCyl(0.045, 0.052, 0.13, 8, 0.56, 0.945, -0.07, stainlessMat);
    // Tucked dark-iron wastebasket with crumpled paper peeking out on right flank
    addCyl(0.15, 0.12, 0.38, 8, 0.94, 0.19, 0.04, darkIronMat);
    addBox(0.14, 0.10, 0.12, 0.93, 0.36, 0.03, paperCreamMat, 0.25, 0.4, -0.2);
  });

  // Desk Inbox Tray + Crooked Stacks of Papers & Manila Folders (rests on desk top y = 0.78)
  const paperStackParts = bakeMultiMatTemplate((addBox) => {
    // Oak inbox tray
    addBox(0.30, 0.018, 0.36, 0, 0.009, 0, deskOakMat);
    addBox(0.02, 0.075, 0.36, -0.14, 0.042, 0, deskOakMat);
    addBox(0.02, 0.075, 0.36, 0.14, 0.042, 0, deskOakMat);
    addBox(0.30, 0.075, 0.02, 0, 0.042, -0.17, deskOakMat);
    // Stacked cream & manila paper reams inside tray
    addBox(0.24, 0.028, 0.30, 0.005, 0.032, 0.01, manilaFolderMat, 0, 0.06, 0);
    addBox(0.22, 0.022, 0.28, -0.008, 0.057, 0.015, paperCreamMat, 0, -0.11, 0);
    addBox(0.21, 0.014, 0.27, 0.01, 0.076, 0.02, paperCreamMat, 0, 0.19, 0);
    // Loose spillover sheet beside tray
    addBox(0.22, 0.008, 0.28, 0.28, 0.006, 0.06, paperCreamMat, 0, -0.34, 0);
    addBox(0.23, 0.010, 0.29, 0.29, 0.015, 0.04, manilaFolderMat, 0, 0.22, 0);
  });

  // Scattered Loose Floor/Desk Papers Cluster (raised cleanly 0.008..0.015 m above surface — zero Z-fighting!)
  const scatteredPapersParts = bakeMultiMatTemplate((addBox) => {
    addBox(0.22, 0.006, 0.29, -0.18, 0.009, -0.10, paperCreamMat, 0, 0.42, 0);
    addBox(0.23, 0.007, 0.30, 0.14, 0.010, 0.12, manilaFolderMat, 0, -0.68, 0);
    addBox(0.21, 0.006, 0.28, 0.02, 0.013, -0.04, paperCreamMat, 0, 1.18, 0);
    addBox(0.21, 0.006, 0.27, -0.08, 0.015, 0.22, paperCreamMat, 0, -0.18, 0);
  });

  // Vintage Coin-Operated Observation Telescope (for Observation Platform)
  const telescopeParts = bakeMultiMatTemplate((addBox, addCyl) => {
    addCyl(0.16, 0.24, 0.10, 8, 0, 0.05, 0, darkIronMat);
    addCyl(0.06, 0.08, 1.24, 8, 0, 0.72, 0, brushedSteelMat);
    addBox(0.12, 0.14, 0.14, 0, 1.36, 0, mats.agedBrass);
    addCyl(0.055, 0.085, 0.62, 10, 0, 1.46, -0.06, stainlessMat, Math.PI * 0.46, 0, 0);
    addCyl(0.038, 0.045, 0.12, 8, 0, 1.43, 0.28, darkIronMat, Math.PI * 0.46, 0, 0);
  });

  const buildInstancedParts = (
    parent: THREE.Group,
    parts: Array<{ geo: THREE.BufferGeometry; mat: THREE.Material }>,
    matrices: THREE.Matrix4[]
  ) => {
    if (matrices.length === 0) return;
    for (let p = 0; p < parts.length; p++) {
      const im = new THREE.InstancedMesh(parts[p].geo, parts[p].mat, matrices.length);
      for (let i = 0; i < matrices.length; i++) {
        im.setMatrixAt(i, matrices[i]);
      }
      im.instanceMatrix.needsUpdate = true;
      im.receiveShadow = true;
      parent.add(im);
    }
  };

  // Entrance Doors Builder (exact match for hotel.ts + shadowVolumes.ts)
  function buildChatsworthEntranceDoors(
    localShellGroup: THREE.Group,
    doorZ: number
  ): { leftDoorPivot: THREE.Group; rightDoorPivot: THREE.Group } {
    const sill = new THREE.Mesh(entSillGeo, mats.agedBrass);
    sill.position.set(0, 0.19, doorZ);
    localShellGroup.add(sill);

    const transomFrame = new THREE.Mesh(entTransomFrameGeo, mats.agedBrass);
    transomFrame.position.set(0, 4.44, doorZ);
    const transomGlass = new THREE.Mesh(entTransomGlassGeo, mats.hotelDoorFrostedGlass);
    transomGlass.position.set(0, 4.44, doorZ);
    const transomH = new THREE.Mesh(entTransomBarHGeo, mats.agedBrass);
    transomH.position.set(0, 4.44, doorZ);
    localShellGroup.add(transomFrame, transomGlass, transomH);

    for (const bx of [-1.92, -0.96, 0, 0.96, 1.92]) {
      const barV = new THREE.Mesh(entTransomBarVGeo, mats.agedBrass);
      barV.position.set(bx, 4.44, doorZ);
      localShellGroup.add(barV);
    }

    const buildLeaf = (dir: 1 | -1): THREE.Group => {
      const pivot = new THREE.Group();
      pivot.position.set(-dir * 2.88, 0, doorZ);
      const leafCenter = dir * 1.45;

      const brassEdge = new THREE.Mesh(entLeafBrassEdgeGeo, mats.agedBrass);
      brassEdge.position.set(leafCenter, 1.86, 0);
      brassEdge.castShadow = !isSoftwareGl;

      const frame = new THREE.Mesh(entLeafFrameGeo, darkIronMat);
      frame.position.set(leafCenter, 1.86, 0);

      const frostedGlass = new THREE.Mesh(entLeafGlassGeo, mats.hotelDoorFrostedGlass);
      frostedGlass.position.set(leafCenter, 2.18, 0);

      const kickPlate = new THREE.Mesh(entLeafKickGeo, stainlessMat);
      kickPlate.position.set(leafCenter, 0.59, 0);

      const midRail = new THREE.Mesh(entLeafRailGeo, mats.agedBrass);
      midRail.position.set(leafCenter, 1.0, 0);

      const grilleV = new THREE.Mesh(entGrilleVGeo, mats.agedBrass);
      grilleV.position.set(leafCenter, 2.18, 0);

      const grilleH1 = new THREE.Mesh(entGrilleHGeo, mats.agedBrass);
      grilleH1.position.set(leafCenter, 1.66, 0);
      const grilleH2 = new THREE.Mesh(entGrilleHGeo, mats.agedBrass);
      grilleH2.position.set(leafCenter, 2.7, 0);

      const diagA = new THREE.Mesh(entGrilleDiagGeo, mats.agedBrass);
      diagA.position.set(leafCenter, 2.18, 0);
      diagA.rotation.z = Math.PI / 4;

      const diagB = new THREE.Mesh(entGrilleDiagGeo, mats.agedBrass);
      diagB.position.set(leafCenter, 2.18, 0);
      diagB.rotation.z = -Math.PI / 4;

      const handleX = dir * 2.46;
      const handlePlate = new THREE.Mesh(entHandlePlateGeo, mats.agedBrass);
      handlePlate.position.set(handleX, 1.56, 0);
      const bracketTop = new THREE.Mesh(entHandleBracketGeo, mats.agedBrass);
      bracketTop.position.set(handleX, 2.16, 0);
      const bracketBot = new THREE.Mesh(entHandleBracketGeo, mats.agedBrass);
      bracketBot.position.set(handleX, 0.96, 0);
      const handleFront = new THREE.Mesh(entHandleBarGeo, mats.agedBrass);
      handleFront.position.set(handleX, 1.56, 0.18);
      const handleBack = new THREE.Mesh(entHandleBarGeo, mats.agedBrass);
      handleBack.position.set(handleX, 1.56, -0.18);

      pivot.add(
        brassEdge,
        frame,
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
        const astragal = new THREE.Mesh(entAstragalGeo, mats.agedBrass);
        astragal.position.set(2.9, 1.86, 0);
        pivot.add(astragal);
      }

      localShellGroup.add(pivot);
      return pivot;
    };

    return {
      leftDoorPivot: buildLeaf(1),
      rightDoorPivot: buildLeaf(-1),
    };
  }

  // Automatic Art Deco frosted-glass & brass double portal doors at Floor 6 & Floor 19 open-air walkway entries.
  // Oriented with local +Z facing outward onto the open walkway so positive/negative Y rotation swings leaves cleanly inward.
  function buildBridgePortalDoors(
    localShellGroup: THREE.Group,
    localX: number,
    floorY: number,
    localZ: number,
    rotY: number
  ): { leftPivot: THREE.Group; rightPivot: THREE.Group } {
    const frameGroup = new THREE.Group();
    frameGroup.position.set(localX, floorY, localZ);
    frameGroup.rotation.y = rotY;

    const transomFrame = new THREE.Mesh(brDoorTransomFrameGeo, mats.agedBrass);
    transomFrame.position.set(0, 3.72, 0);
    const transomGlass = new THREE.Mesh(brDoorTransomGlassGeo, mats.hotelDoorFrostedGlass);
    transomGlass.position.set(0, 3.72, 0);
    frameGroup.add(transomFrame, transomGlass);

    const makeLeaf = (dir: 1 | -1): THREE.Group => {
      const pivot = new THREE.Group();
      pivot.position.set(-dir * 2.2, 0, 0);
      const cxLeaf = dir * 1.1;

      const brass = new THREE.Mesh(brDoorLeafBrassGeo, mats.agedBrass);
      brass.position.set(cxLeaf, 1.64, 0);
      const frame = new THREE.Mesh(brDoorLeafFrameGeo, darkIronMat);
      frame.position.set(cxLeaf, 1.64, 0);
      const glass = new THREE.Mesh(brDoorLeafGlassGeo, mats.hotelDoorFrostedGlass);
      glass.position.set(cxLeaf, 1.98, 0);
      const kick = new THREE.Mesh(brDoorLeafKickGeo, stainlessMat);
      kick.position.set(cxLeaf, 0.44, 0);
      const handleF = new THREE.Mesh(brDoorHandleGeo, mats.agedBrass);
      handleF.position.set(dir * 1.88, 1.38, 0.14);
      const handleB = new THREE.Mesh(brDoorHandleGeo, mats.agedBrass);
      handleB.position.set(dir * 1.88, 1.38, -0.14);

      pivot.add(brass, frame, glass, kick, handleF, handleB);
      frameGroup.add(pivot);
      return pivot;
    };

    const leftPivot = makeLeaf(1);
    const rightPivot = makeLeaf(-1);
    localShellGroup.add(frameGroup);
    return { leftPivot, rightPivot };
  }

  // Helper: adds a random decorative pipe network weaving vertically from floor to floor
  function buildFloorToFloorPipes(
    pipeGroup: THREE.Group,
    pipeGeos: THREE.BufferGeometry[],
    interiorCasters: StaticShadowCaster[],
    colliders: CollisionBox[],
    cx: number,
    cz: number,
    floorYs: number[],
    enclosedTopY: number,
    getHalfExtentForFloor: (k: number) => number,
    pipeRng: () => number,
    minStartFloor = 0
  ) {
    const pushCyl = (
      r: number,
      len: number,
      px: number,
      py: number,
      pz: number,
      mat: THREE.Material,
      rx = 0,
      rz = 0
    ) => {
      const g = new THREE.CylinderGeometry(r, r, len, 8);
      pipeGeos.push(g);
      const m = new THREE.Mesh(g, mat);
      m.position.set(px, py, pz);
      m.rotation.set(rx, 0, rz);
      pipeGroup.add(m);
    };
    const pushFlange = (r: number, px: number, py: number, pz: number, rx = 0, rz = 0) => {
      const g = new THREE.CylinderGeometry(r * 1.55, r * 1.55, 0.08, 8);
      pipeGeos.push(g);
      const m = new THREE.Mesh(g, mats.agedBrass);
      m.position.set(px, py, pz);
      m.rotation.set(rx, 0, rz);
      pipeGroup.add(m);
    };
    const pushElbow = (r: number, px: number, py: number, pz: number, mat: THREE.Material) => {
      const g = new THREE.SphereGeometry(r * 1.18, 8, 6);
      pipeGeos.push(g);
      const m = new THREE.Mesh(g, mat);
      m.position.set(px, py, pz);
      pipeGroup.add(m);
    };
    const pushValve = (px: number, py: number, pz: number, dirX: number, dirZ: number) => {
      const stemG = new THREE.CylinderGeometry(0.025, 0.025, 0.22, 6);
      pipeGeos.push(stemG);
      const stem = new THREE.Mesh(stemG, mats.agedBrass);
      stem.position.set(px + dirX * 0.14, py, pz + dirZ * 0.14);
      if (Math.abs(dirX) > 0.5) stem.rotation.z = Math.PI / 2;
      else stem.rotation.x = Math.PI / 2;
      pipeGroup.add(stem);

      const wheelG = new THREE.TorusGeometry(0.14, 0.022, 6, 12);
      pipeGeos.push(wheelG);
      const wheel = new THREE.Mesh(wheelG, darkIronMat);
      wheel.position.set(px + dirX * 0.24, py, pz + dirZ * 0.24);
      if (Math.abs(dirX) > 0.5) wheel.rotation.y = Math.PI / 2;
      pipeGroup.add(wheel);
    };

    const enclosedFloors = floorYs.length - (enclosedTopY < floorYs[floorYs.length - 1] + 0.5 ? 1 : 0);
    const maxPipeFloor = Math.max(2, enclosedFloors);
    const upperHalf = getHalfExtentForFloor(maxPipeFloor - 1);

    // Safe riser anchor slots hugging perimeter corners, bays, and core corners (strictly clear of stairs,
    // elevator doors, South ground entrance x ∈ [-3.2,+3.2], and Floor 6/19 skywalk portals ±2.8).
    const baseSlots: Array<{ x: number; z: number; freeStanding?: boolean }> = [
      { x: -(upperHalf - 0.65), z: -(upperHalf - 0.65) },
      { x: upperHalf - 0.65, z: -(upperHalf - 0.65) },
      { x: -(upperHalf - 0.65), z: upperHalf - 0.65 },
      { x: upperHalf - 0.65, z: upperHalf - 0.65 },
      { x: -(upperHalf - 0.55), z: -5.2 },
      { x: -(upperHalf - 0.55), z: 5.2 },
      { x: upperHalf - 0.55, z: -5.2 },
      { x: upperHalf - 0.55, z: 5.2 },
      { x: -5.6, z: -(upperHalf - 0.55) },
      { x: 5.6, z: -(upperHalf - 0.55) },
      { x: -5.8, z: upperHalf - 0.55 },
      { x: 5.8, z: upperHalf - 0.55 },
      // Dramatic vertical risers hugging the 4 outer corners of the central elevator/stair core (clear of landings)
      { x: -5.35, z: -5.75, freeStanding: true },
      { x: 5.35, z: -5.75, freeStanding: true },
      { x: -5.35, z: 3.15, freeStanding: true },
      { x: 5.35, z: 3.15, freeStanding: true },
    ];

    const numRuns = Math.min(baseSlots.length, 11 + Math.floor(pipeRng() * 5));
    // Deterministic Fisher-Yates shuffle of slots
    const shuffled = baseSlots.slice();
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(pipeRng() * (i + 1));
      const tmp = shuffled[i];
      shuffled[i] = shuffled[j];
      shuffled[j] = tmp;
    }

    for (let runIdx = 0; runIdx < numRuns; runIdx++) {
      const startSlot = shuffled[runIdx];
      const mat = pipeMaterials[Math.floor(pipeRng() * pipeMaterials.length)];
      const radius = 0.085 + pipeRng() * 0.11;
      const startFloor = Math.max(
        minStartFloor,
        pipeRng() < 0.65 ? minStartFloor : minStartFloor + 1 + Math.floor(pipeRng() * 2)
      );
      const endFloor =
        pipeRng() < 0.72
          ? maxPipeFloor
          : Math.min(maxPipeFloor, startFloor + 3 + Math.floor(pipeRng() * Math.max(1, maxPipeFloor - startFloor)));

      let curX = startSlot.x + (pipeRng() - 0.5) * 0.25;
      let curZ = startSlot.z + (pipeRng() - 0.5) * 0.25;

      for (let k = startFloor; k < endFloor; k++) {
        const yBot = floorYs[k];
        const yTop = k + 1 < floorYs.length ? floorYs[k + 1] : enclosedTopY;
        const ceilRunY = yTop - 0.42 - (runIdx % 3) * 0.14;
        const segH = Math.max(0.4, ceilRunY - yBot);

        // Vertical riser from floor k up to ceiling run height
        pushCyl(radius, segH, curX, yBot + segH * 0.5, curZ, mat);
        pushFlange(radius, curX, yBot + 0.06, curZ);

        // Mid-floor decorative valve wheel on ~25% of risers
        if (pipeRng() < 0.24) {
          const toCenterX = curX > 0 ? -1 : 1;
          pushValve(curX, yBot + 1.48, curZ, toCenterX, 0);
        }

        // Collider & interior shadow occluder on prominent risers
        if (startSlot.freeStanding || radius >= 0.14) {
          const pad = radius + 0.08;
          colliders.push(
            localBoxToWorldAABB(cx, cz, 0, curX, curZ, pad, pad, yTop, yBot)
          );
        }
        if (radius >= 0.125 && k % 2 === 0) {
          pushStaticBoxCaster(
            interiorCasters,
            cx,
            cz,
            0,
            curX,
            yBot + segH * 0.5,
            curZ,
            radius * 2,
            segH,
            radius * 2
          );
        }

        // Decide whether to jog horizontally along the ceiling before piercing the next floor!
        const shouldJog = k + 1 < endFloor && pipeRng() < 0.46;
        if (shouldJog) {
          const floorLim = getHalfExtentForFloor(k + 1) - 0.85;
          let nextX = curX;
          let nextZ = curZ;
          const alongX = pipeRng() < 0.5;
          const delta = (pipeRng() < 0.5 ? -1 : 1) * (1.8 + pipeRng() * 3.4);
          if (alongX) {
            nextX = THREE.MathUtils.clamp(curX + delta, -floorLim, floorLim);
          } else {
            nextZ = THREE.MathUtils.clamp(curZ + delta, -floorLim, floorLim);
          }
          // Keep destination and jog segment strictly outside central core + North/South stair landings
          const segMinX = Math.min(curX, nextX);
          const segMaxX = Math.max(curX, nextX);
          const segMinZ = Math.min(curZ, nextZ);
          const segMaxZ = Math.max(curZ, nextZ);
          const entersCore =
            segMaxX > -5.25 && segMinX < 5.25 && segMaxZ > -6.85 && segMinZ < 4.25;
          // Avoid blocking Floor 6/19 skywalk portals or South ground entrance
          const blocksPortal =
            (Math.abs(nextX) < 2.95 && Math.abs(nextZ) > floorLim - 1.2) ||
            (Math.abs(nextZ) < 2.95 && Math.abs(nextX) > floorLim - 1.2);

          if (!entersCore && !blocksPortal && Math.hypot(nextX - curX, nextZ - curZ) > 0.6) {
            pushElbow(radius, curX, ceilRunY, curZ, mat);
            if (Math.abs(nextX - curX) > 0.05) {
              const lenX = Math.abs(nextX - curX);
              pushCyl(radius, lenX, (curX + nextX) * 0.5, ceilRunY, curZ, mat, 0, Math.PI / 2);
            } else {
              const lenZ = Math.abs(nextZ - curZ);
              pushCyl(radius, lenZ, curX, ceilRunY, (curZ + nextZ) * 0.5, mat, Math.PI / 2, 0);
            }
            pushElbow(radius, nextX, ceilRunY, nextZ, mat);
            const stubTopY = k === maxPipeFloor - 1 ? yTop - 0.24 : yTop;
            const stubH = stubTopY - ceilRunY;
            if (stubH > 0.04) {
              pushCyl(radius, stubH, nextX, ceilRunY + stubH * 0.5, nextZ, mat);
              pushFlange(radius, nextX, stubTopY - 0.04, nextZ);
            }
            curX = nextX;
            curZ = nextZ;
            continue;
          }
        }

        // Straight penetration through ceiling into next floor (capped below roof/observation deck on top floor)
        const stubTopY = k === maxPipeFloor - 1 ? yTop - 0.24 : yTop;
        const stubH = stubTopY - ceilRunY;
        if (stubH > 0.04) {
          pushCyl(radius, stubH, curX, ceilRunY + stubH * 0.5, curZ, mat);
          pushFlange(radius, curX, stubTopY - 0.04, curZ);
        }
      }
    }
  }

  // =========================================================================
  // MAIN BLOCK BUILDER (CENTER CHATSWORTH SPIRE + 4 NESW ART DECO ANNEX TOWERS)
  // =========================================================================
  function buildChatsworthBlock(
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    rng: () => number,
    key: string,
    hasSouthSubwayEntry = false
  ): CityBlockRecord {
    const role: ChatsworthRole = getChatsworthRole(bx, bz) ?? 'center';
    const isCenter = role === 'center';
    const bridgeDirs = getBridgeDirsForRole(role);

    const blockGroup = new THREE.Group();
    blockGroup.position.set(cx, 0, cz);

    const surfaceGroup = new THREE.Group();
    blockGroup.add(surfaceGroup);

    const hotelShellGroup = new THREE.Group();
    blockGroup.add(hotelShellGroup);

    const hotelInteriorGroup = new THREE.Group();
    hotelInteriorGroup.visible = false;
    blockGroup.add(hotelInteriorGroup);

    const colliders: CollisionBox[] = [];
    const artifacts: WorldArtifact[] = [];
    const lightAnchors: LightAnchor[] = [];
    const rainSpouts: RainSpoutPoint[] = [];
    const rainShelters: RainShelterBox[] = [];
    const windowBatch: WindowBatch = { dark: [], lit: [], boarded: [] };
    const staticCasters: StaticShadowCaster[] = [];
    const interiorCasters: StaticShadowCaster[] = [];
    const interiorOccluders: StaticOccluderRecord[] = [];
    const interiorLights: ConeLightData[] = [];

    const numFloors = isCenter ? CHATSWORTH_CENTER_FLOORS : CHATSWORTH_ANNEX_FLOORS;
    const floorYs: number[] = [];
    for (let k = 0; k < numFloors; k++) {
      floorYs.push(getChatsworthFloorY(k));
    }
    const enclosedFloors = isCenter ? CHATSWORTH_CENTER_FLOORS - 1 : CHATSWORTH_ANNEX_FLOORS;
    const enclosedTopY = isCenter
      ? CHATSWORTH_OBS_FLOOR_Y // 155.18 m (Floor 35 ceiling = Floor 36 Observation Platform deck)
      : floorYs[numFloors - 1] + 4.8; // 85.18 m
    const elevCeilY = isCenter ? CHATSWORTH_OBS_FLOOR_Y + 6.1 : enclosedTopY; // Center elevator penthouse reaches 161.28 m!

    // Footprint extents by floor index
    const wallThick = 0.56;
    const podiumHalf = isCenter ? 17.0 : 14.0;
    const midHalf = isCenter ? 15.0 : 12.4;
    const upperHalf = isCenter ? 14.0 : 12.4;

    const getExtHalfForFloor = (k: number): number => {
      if (k <= 4) return podiumHalf;
      if (isCenter && k >= 18) return upperHalf;
      return midHalf;
    };
    const getIntHalfForFloor = (k: number): number => getExtHalfForFloor(k) - wallThick;

    const doorLocalZ = podiumHalf;

    // -----------------------------------------------------------------------
    // 1. STREET, SIDEWALK & SUBWAY ENTRY CUTOUT (on East/West Annex blocks)
    // -----------------------------------------------------------------------
    if (hasSouthSubwayEntry) {
      addGroundWithSubwayCutout(surfaceGroup, 7.6, 18.6, -24.6, -20.2);
      pushSouthSubwaySurfaceCasters(staticCasters, cx, cz);
    } else {
      const street = new THREE.Mesh(streetPlaneGeo, mats.asphalt);
      street.receiveShadow = true;
      surfaceGroup.add(street);

      const sidewalkMesh = new THREE.Mesh(sidewalkGeo, mats.sidewalk);
      sidewalkMesh.position.y = 0.07;
      sidewalkMesh.receiveShadow = true;
      surfaceGroup.add(sidewalkMesh);
    }

    // -----------------------------------------------------------------------
    // 2. ENCLOSED STRUCTURAL SHELL (hotelShellGroup) & EXTERIOR ART DECO (surfaceGroup)
    // -----------------------------------------------------------------------
    const shellTmp = new THREE.Group();
    const shellTmpGeos: THREE.BufferGeometry[] = [];
    const addShellBox = (
      bw: number,
      bh: number,
      bd: number,
      px: number,
      py: number,
      pz: number,
      mat: THREE.Material,
      uvScale = 20
    ) => {
      const g = applyBoxWorldUVs(new THREE.BoxGeometry(bw, bh, bd), bw, bh, bd, uvScale);
      shellTmpGeos.push(g);
      const m = new THREE.Mesh(g, mat);
      m.position.set(px, py, pz);
      shellTmp.add(m);
    };

    const extTmp = new THREE.Group();
    const extTmpGeos: THREE.BufferGeometry[] = [];
    const addExtBox = (
      bw: number,
      bh: number,
      bd: number,
      px: number,
      py: number,
      pz: number,
      mat: THREE.Material,
      uvScale = 20,
      rx = 0,
      ry = 0,
      rz = 0
    ) => {
      const g = applyBoxWorldUVs(new THREE.BoxGeometry(bw, bh, bd), bw, bh, bd, uvScale);
      extTmpGeos.push(g);
      const m = new THREE.Mesh(g, mat);
      m.position.set(px, py, pz);
      m.rotation.set(rx, ry, rz);
      extTmp.add(m);
    };
    const addExtCyl = (
      rt: number,
      rb: number,
      h: number,
      seg: number,
      px: number,
      py: number,
      pz: number,
      mat: THREE.Material
    ) => {
      const g = new THREE.CylinderGeometry(rt, rb, h, seg);
      extTmpGeos.push(g);
      const m = new THREE.Mesh(g, mat);
      m.position.set(px, py, pz);
      extTmp.add(m);
    };

    const pushWallCollider = (
      px: number,
      pz: number,
      hx: number,
      hz: number,
      minY: number,
      maxY: number
    ) => {
      colliders.push(localBoxToWorldAABB(cx, cz, 0, px, pz, hx, hz, maxY, minY));
    };

    // Helper: builds a perimeter wall band between yBot and yTop with optional doorway/bridge cutouts
    const buildPerimeterBand = (
      half: number,
      yBot: number,
      yTop: number,
      wallMat: THREE.Material,
      openSouthDoor: boolean,
      bridgeOpenings: CardinalDir[]
    ) => {
      const h = yTop - yBot;
      const midY = yBot + h * 0.5;
      const span = half * 2;
      const wallCenter = half - wallThick * 0.5;

      const buildFace = (dir: CardinalDir) => {
        const hasDoor = dir === 'south' && openSouthDoor;
        const hasBridge = bridgeOpenings.includes(dir);
        const openHalf = hasDoor ? 2.88 : hasBridge ? BRIDGE_HALF_INNER_W : 0;
        const openTopY = hasDoor ? 5.38 : hasBridge ? yBot + BRIDGE_CEIL_CLEAR_H : yBot;

        const isNS = dir === 'north' || dir === 'south';
        const sign = dir === 'south' || dir === 'east' ? 1 : -1;

        if (openHalf <= 0) {
          if (isNS) {
            addShellBox(span, h, wallThick, 0, midY, sign * wallCenter, wallMat);
            pushWallCollider(0, sign * wallCenter, half, wallThick * 0.6, yBot, yTop);
          } else {
            addShellBox(wallThick, h, span - wallThick * 2, sign * wallCenter, midY, 0, wallMat);
            pushWallCollider(sign * wallCenter, 0, wallThick * 0.6, half, yBot, yTop);
          }
          return;
        }

        // Left & Right wall segments flanking opening (E/W trimmed inside N/S corners to prevent overlap)
        if (isNS) {
          const sideLen = Math.max(0.2, half - openHalf);
          const sideCenter = openHalf + sideLen * 0.5;
          addShellBox(sideLen, h, wallThick, -sideCenter, midY, sign * wallCenter, wallMat);
          addShellBox(sideLen, h, wallThick, sideCenter, midY, sign * wallCenter, wallMat);
          pushWallCollider(-sideCenter, sign * wallCenter, sideLen * 0.5, wallThick * 0.6, yBot, yTop);
          pushWallCollider(sideCenter, sign * wallCenter, sideLen * 0.5, wallThick * 0.6, yBot, yTop);
          if (yTop > openTopY + 0.05) {
            const lintelH = yTop - openTopY;
            addShellBox(openHalf * 2, lintelH, wallThick, 0, openTopY + lintelH * 0.5, sign * wallCenter, wallMat);
          }
        } else {
          const ewSideLen = Math.max(0.2, half - wallThick - openHalf);
          const ewSideCenter = openHalf + ewSideLen * 0.5;
          addShellBox(wallThick, h, ewSideLen, sign * wallCenter, midY, -ewSideCenter, wallMat);
          addShellBox(wallThick, h, ewSideLen, sign * wallCenter, midY, ewSideCenter, wallMat);
          pushWallCollider(sign * wallCenter, -ewSideCenter, wallThick * 0.6, ewSideLen * 0.5, yBot, yTop);
          pushWallCollider(sign * wallCenter, ewSideCenter, wallThick * 0.6, ewSideLen * 0.5, yBot, yTop);
          if (yTop > openTopY + 0.05) {
            const lintelH = yTop - openTopY;
            addShellBox(wallThick, lintelH, openHalf * 2, sign * wallCenter, openTopY + lintelH * 0.5, 0, wallMat);
          }
        }
      };

      buildFace('north');
      buildFace('south');
      buildFace('east');
      buildFace('west');
    };

    // Helper: non-overlapping 4-sided setback roof ring strictly between innerHalf and outerHalf,
    // notched cleanly around any open-air walkway crossing that face
    const addSetbackLedgeRing = (
      outerHalf: number,
      innerHalf: number,
      yTop: number,
      cutBridgeDirs: CardinalDir[]
    ) => {
      const ringW = outerHalf - innerHalf;
      if (ringW <= 0.05) return;
      const thick = 0.32;
      const midY = yTop - 0.02 - thick * 0.5;
      const midPos = innerHalf + ringW * 0.5;
      const bridgeCutHalf = BRIDGE_HALF_OUTER_W + 0.02;

      const emitFace = (dir: CardinalDir) => {
        const isNS = dir === 'north' || dir === 'south';
        const sign = dir === 'south' || dir === 'east' ? 1 : -1;
        const spanHalf = isNS ? outerHalf : innerHalf;
        if (cutBridgeDirs.includes(dir)) {
          const sideLen = spanHalf - bridgeCutHalf;
          if (sideLen > 0.05) {
            const sideCenter = bridgeCutHalf + sideLen * 0.5;
            if (isNS) {
              addShellBox(sideLen, thick, ringW, -sideCenter, midY, sign * midPos, verticalGraniteMat);
              addShellBox(sideLen, thick, ringW, sideCenter, midY, sign * midPos, verticalGraniteMat);
            } else {
              addShellBox(ringW, thick, sideLen, sign * midPos, midY, -sideCenter, verticalGraniteMat);
              addShellBox(ringW, thick, sideLen, sign * midPos, midY, sideCenter, verticalGraniteMat);
            }
          }
        } else if (isNS) {
          addShellBox(spanHalf * 2, thick, ringW, 0, midY, sign * midPos, verticalGraniteMat);
        } else {
          addShellBox(ringW, thick, spanHalf * 2, sign * midPos, midY, 0, verticalGraniteMat);
        }
      };

      emitFace('north');
      emitFace('south');
      emitFace('east');
      emitFace('west');
    };

    // Tier 1: Podium (Floors 1..5, y = 0..23.18 m) — vertical Art Deco granite cladding
    const podiumTopY = floorYs[5]; // 23.18 m
    // Ground floor vertical granite facade band (y = 0..5.58 m) with South swinging door opening
    buildPerimeterBand(podiumHalf, 0.0, floorYs[1], verticalGraniteMat, true, []);
    // Flush South doorway marble threshold connecting interior lobby floor to exterior sidewalk
    addShellBox(5.76, 0.08, wallThick, 0, floorYs[0] - 0.04, podiumHalf - wallThick * 0.5, mats.lobbyMarble, 16);
    // Floors 2..5 vertical granite podium walls (y = 5.58..23.18 m)
    buildPerimeterBand(podiumHalf, floorYs[1], podiumTopY, verticalGraniteMat, false, []);
    // Setback ledge roof capping podium outer ring (strictly between midHalf and podiumHalf, trimmed at bridges)
    addSetbackLedgeRing(podiumHalf, midHalf, podiumTopY, bridgeDirs);

    // Tier 2: Floor 6 (Lower Skywalk level, y = 23.18..27.58 m) with open brass portals to bridges!
    buildPerimeterBand(midHalf, floorYs[5], floorYs[6], verticalGraniteMat, false, bridgeDirs);

    // Tier 3: Floors 7..18 (y = 27.58..80.38 m) on both Center & Annexes
    const tier2TopY = floorYs[CHATSWORTH_UPPER_SKYBRIDGE_FLOOR_IDX]; // 80.38 m
    buildPerimeterBand(midHalf, floorYs[6], tier2TopY, verticalGraniteMat, false, []);

    if (isCenter) {
      // Setback ledge roof between midHalf (15) and upperHalf (14) at Floor 19 (y = 80.38 m)
      addSetbackLedgeRing(midHalf, upperHalf, tier2TopY, bridgeDirs);

      // Floor 19 (Upper Open-Air Skywalk level, y = 80.38..84.78 m) with portals to all 4 outer towers' top floors!
      buildPerimeterBand(upperHalf, floorYs[18], floorYs[19], verticalGraniteMat, false, bridgeDirs);

      // Tier 4: Upper Shaft Floors 20..35 (y = 84.78..155.18 m)
      buildPerimeterBand(upperHalf, floorYs[19], enclosedTopY, verticalGraniteMat, false, []);

      // Ceiling slab capping Floor 35 (strictly inside walls & flush under Observation Platform deck at y = 155.12)
      const obsDeckHalf = upperHalf - wallThick; // 13.44 m
      const obsUnderY = enclosedTopY - 0.18; // y ∈ [154.88, 155.12]
      addShellBox(obsDeckHalf * 2, 0.24, obsDeckHalf - 5.05, 0, obsUnderY, -(obsDeckHalf + 5.05) * 0.5, verticalGraniteMat);
      addShellBox(obsDeckHalf * 2, 0.24, obsDeckHalf - 2.25, 0, obsUnderY, (obsDeckHalf + 2.25) * 0.5, verticalGraniteMat);
      addShellBox(obsDeckHalf - 4.45, 0.24, 7.3, -(obsDeckHalf + 4.45) * 0.5, obsUnderY, -1.4, verticalGraniteMat);
      addShellBox(obsDeckHalf - 4.45, 0.24, 7.3, (obsDeckHalf + 4.45) * 0.5, obsUnderY, -1.4, verticalGraniteMat);
      addShellBox(3.9, 0.24, 4.05, 0, obsUnderY, 0.225, verticalGraniteMat);
      // Cap unused right stairwell bay on Floor 35 ceiling (Flight 34 arrives in left bay only)
      addShellBox(2.5, 0.24, 7.3, 3.2, obsUnderY, -1.4, verticalGraniteMat);
    } else {
      // Annex Floor 19 (Top Floor Open-Air Walkway level, y = 80.38..84.82 m) with portal to upper skywalk!
      buildPerimeterBand(midHalf, tier2TopY, enclosedTopY - 0.36, verticalGraniteMat, false, bridgeDirs);
      // Solid roof slab capping Annex top floor strictly above perimeter walls (y = 84.82..85.18 m)
      addShellBox(midHalf * 2, 0.36, midHalf * 2, 0, enclosedTopY - 0.18, 0, verticalGraniteMat);
    }

    // Rain shelter covering the enclosed building body
    rainShelters.push({
      minX: cx - podiumHalf - 0.2,
      maxX: cx + podiumHalf + 0.2,
      minY: -0.5,
      maxY: podiumTopY + 0.2,
      minZ: cz - podiumHalf - 0.2,
      maxZ: cz + podiumHalf + 0.2,
    });
    rainShelters.push({
      minX: cx - midHalf - 0.2,
      maxX: cx + midHalf + 0.2,
      minY: podiumTopY - 0.5,
      maxY: enclosedTopY + 0.2,
      minZ: cz - midHalf - 0.2,
      maxZ: cz + midHalf + 0.2,
    });

    // Watertight exterior shadow occluders for the main tower massing
    pushStaticBoxCaster(staticCasters, cx, cz, 0, 0, podiumTopY * 0.5, 0, podiumHalf * 2, podiumTopY, podiumHalf * 2);
    const midCasterTopY = isCenter ? tier2TopY : enclosedTopY;
    pushStaticBoxCaster(
      staticCasters,
      cx,
      cz,
      0,
      0,
      podiumTopY + (midCasterTopY - podiumTopY) * 0.5,
      0,
      midHalf * 2,
      midCasterTopY - podiumTopY,
      midHalf * 2
    );
    if (isCenter) {
      pushStaticBoxCaster(
        staticCasters,
        cx,
        cz,
        0,
        0,
        tier2TopY + (enclosedTopY - tier2TopY) * 0.5,
        0,
        upperHalf * 2,
        enclosedTopY - tier2TopY,
        upperHalf * 2
      );
    }

    // Helper: hollow 4-sided exterior perimeter rim strictly outside `half` (zero interior overlap),
    // optionally notched cleanly around open-air walkways crossing `cutBridgeDirs`
    const addExteriorPerimeterRim = (
      half: number,
      yBot: number,
      yTop: number,
      protrusion: number,
      mat: THREE.Material,
      cutBridgeDirs: CardinalDir[]
    ) => {
      const rh = yTop - yBot;
      if (rh <= 0.01) return;
      const midY = yBot + rh * 0.5;
      const pos = half + protrusion * 0.5;
      const nsSpanHalf = half + protrusion;
      const ewSpanHalf = half;
      const cutHalf = BRIDGE_HALF_OUTER_W + 0.25;

      const emitFace = (dir: CardinalDir) => {
        const isNS = dir === 'north' || dir === 'south';
        const sign = dir === 'south' || dir === 'east' ? 1 : -1;
        const spanHalf = isNS ? nsSpanHalf : ewSpanHalf;
        if (cutBridgeDirs.includes(dir)) {
          const sideLen = spanHalf - cutHalf;
          if (sideLen > 0.05) {
            const sideCenter = cutHalf + sideLen * 0.5;
            if (isNS) {
              addExtBox(sideLen, rh, protrusion, -sideCenter, midY, sign * pos, mat);
              addExtBox(sideLen, rh, protrusion, sideCenter, midY, sign * pos, mat);
            } else {
              addExtBox(protrusion, rh, sideLen, sign * pos, midY, -sideCenter, mat);
              addExtBox(protrusion, rh, sideLen, sign * pos, midY, sideCenter, mat);
            }
          }
        } else if (isNS) {
          addExtBox(spanHalf * 2, rh, protrusion, 0, midY, sign * pos, mat);
        } else {
          addExtBox(protrusion, rh, spanHalf * 2, sign * pos, midY, 0, mat);
        }
      };

      emitFace('north');
      emitFace('south');
      emitFace('east');
      emitFace('west');
    };

    // Exterior vertical Art Deco fluted granite piers, dark spandrel ribs, chevron friezes & brass trim
    const addArtDecoFacadeTrim = (
      half: number,
      yBot: number,
      yTop: number,
      skipSouthGround: boolean,
      cutTopRimAtBridges: boolean
    ) => {
      const pierStep = isCenter ? 5.0 : 4.2;
      const maxOff = half - 0.9;
      const pierSegs = Math.max(4, Math.round((maxOff * 2) / pierStep));
      const allDirs: CardinalDir[] = ['north', 'south', 'east', 'west'];

      // Emit a vertical pier segment split cleanly around any excluded Y-cutout intervals
      const emitPier = (
        dir: CardinalDir,
        off: number,
        pw: number,
        pd: number,
        cutouts: Array<[number, number]>
      ) => {
        const isNS = dir === 'north' || dir === 'south';
        const sign = dir === 'south' || dir === 'east' ? 1 : -1;
        let intervals: Array<[number, number]> = [[yBot, yTop]];
        for (let ci = 0; ci < cutouts.length; ci++) {
          const [cMin, cMax] = cutouts[ci];
          const next: Array<[number, number]> = [];
          for (let ii = 0; ii < intervals.length; ii++) {
            const [a, b] = intervals[ii];
            if (b <= cMin || a >= cMax) {
              next.push([a, b]);
            } else {
              if (a < cMin) next.push([a, cMin]);
              if (b > cMax) next.push([cMax, b]);
            }
          }
          intervals = next;
        }
        for (let ii = 0; ii < intervals.length; ii++) {
          const [a, b] = intervals[ii];
          const segH = b - a;
          if (segH < 0.15) continue;
          const midY = a + segH * 0.5;
          if (isNS) {
            addExtBox(pw, segH, pd, off, midY, sign * (half + pd * 0.5), verticalGraniteMat);
          } else {
            addExtBox(pd, segH, pw, sign * (half + pd * 0.5), midY, off, verticalGraniteMat);
          }
        }
      };

      for (let pi = 0; pi <= pierSegs; pi++) {
        const off = -maxOff + (pi / pierSegs) * (maxOff * 2);
        const isCorner = pi === 0 || pi === pierSegs;
        const pw = isCorner ? 1.35 : 0.72;
        const pd = isCorner ? 0.58 : 0.36;

        for (let di = 0; di < allDirs.length; di++) {
          const dir = allDirs[di];
          const cutouts: Array<[number, number]> = [];
          // Trim above ground entrance marquee on South facade
          if (skipSouthGround && dir === 'south' && Math.abs(off) < 3.45 + pw * 0.5) {
            cutouts.push([0, 6.4]);
          }
          // Trim around Floor 6 & Floor 19 open-air walkway portals so piers never cross doorway openings
          if (bridgeDirs.includes(dir) && Math.abs(off) < BRIDGE_HALF_OUTER_W + pw * 0.5 + 0.15) {
            cutouts.push([CHATSWORTH_SKYBRIDGE_Y - 0.5, CHATSWORTH_SKYBRIDGE_Y + BRIDGE_CEIL_CLEAR_H + 0.35]);
            cutouts.push([
              CHATSWORTH_UPPER_SKYBRIDGE_Y - 0.5,
              CHATSWORTH_UPPER_SKYBRIDGE_Y + BRIDGE_CEIL_CLEAR_H + 0.35,
            ]);
          }
          emitPier(dir, off, pw, pd, cutouts);
        }
      }

      // Hollow exterior-only slate spandrel & brushed-brass metal edge belt courses (never cut through interior!)
      const rimBridgeCuts = cutTopRimAtBridges ? bridgeDirs : [];
      addExteriorPerimeterRim(half, yTop - 0.72, yTop - 0.20, 0.26, spandrelSlateMat, rimBridgeCuts);
      addExteriorPerimeterRim(half, yTop - 0.20, yTop - 0.02, 0.34, mats.agedBrass, rimBridgeCuts);
    };

    addArtDecoFacadeTrim(podiumHalf, 0.0, podiumTopY, true, true);
    addArtDecoFacadeTrim(midHalf, podiumTopY, midCasterTopY, false, isCenter);
    if (isCenter) {
      addArtDecoFacadeTrim(upperHalf, tier2TopY, enclosedTopY, false, false);
    }

    // Art Deco setback corner spirelets seated cleanly on Floor 5 roof ledge (outside upper tier wall)
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const px = sx * (podiumHalf - 0.8);
        const pz = sz * (podiumHalf - 0.8);
        addExtBox(1.5, 2.8, 1.5, px, podiumTopY + 1.4, pz, verticalGraniteMat);
        addExtBox(0.95, 1.8, 0.95, px, podiumTopY + 3.4, pz, stainlessMat);
        addExtCyl(0.05, 0.26, 2.2, 6, px, podiumTopY + 5.2, pz, stainlessMat);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, px, podiumTopY + 2.1, pz, 1.5, 4.2, 1.5);
      }
    }

    // Exterior window grids strictly on the outer facade face (half * 2 -> ±(half + 0.05), never inside interior!)
    const addTierWindows = (half: number, yBot: number, yTop: number, skipBridgeRows: boolean) => {
      const h = yTop - yBot;
      addWindowsGrid(
        windowBatch,
        half * 2,
        h,
        half * 2,
        yBot,
        rng,
        false,
        0,
        0,
        skipBridgeRows
          ? (_px, py, _pz) =>
              (py >= CHATSWORTH_SKYBRIDGE_Y - 0.6 && py <= CHATSWORTH_SKYBRIDGE_Y + BRIDGE_CEIL_CLEAR_H + 0.6) ||
              (py >= CHATSWORTH_UPPER_SKYBRIDGE_Y - 0.6 &&
                py <= CHATSWORTH_UPPER_SKYBRIDGE_Y + BRIDGE_CEIL_CLEAR_H + 0.6)
          : undefined
      );
    };
    addTierWindows(podiumHalf, floorYs[1] + 0.2, podiumTopY - 0.8, false);
    addTierWindows(midHalf, podiumTopY + 0.2, midCasterTopY - 0.8, true);
    if (isCenter) {
      addTierWindows(upperHalf, tier2TopY + 0.2, enclosedTopY - 0.8, true);
    }

    // Grand Art Deco South Entrance Portal, Brass Sunburst Canopy & Illuminated Marquee (strictly outside doorLocalZ)
    const marqueeZ = doorLocalZ + 1.98;
    addExtBox(8.6, 0.95, 3.6, 0, 5.75, marqueeZ, darkGraniteMat);
    addExtBox(8.9, 0.22, 3.9, 0, 6.26, marqueeZ, mats.agedBrass);
    addExtBox(8.7, 0.16, 3.7, 0, 5.24, marqueeZ, stainlessMat);
    // Flanking black-granite & brass fluted entrance pilasters (clear of ±2.88 doorway & strictly outside wall face)
    for (const sx of [-3.48, 3.48]) {
      addExtBox(1.1, 5.6, 0.9, sx, 2.8, doorLocalZ + 0.45, darkGraniteMat);
      addExtBox(0.28, 5.6, 0.98, sx, 2.8, doorLocalZ + 0.49, mats.agedBrass);
    }
    pushStaticBoxCaster(staticCasters, cx, cz, 0, 0, 5.75, marqueeZ, 8.8, 1.05, 3.8);

    const marqueeMat = regMat(mats.createMarqueeMaterial(ROLE_MARQUEE_TITLE[role]));
    const marqueeSign = new THREE.Mesh(new THREE.PlaneGeometry(7.8, 0.72), marqueeMat);
    marqueeSign.position.set(0, 5.76, marqueeZ + 1.82);
    surfaceGroup.add(marqueeSign);
    pushLightAnchor(lightAnchors, cx, cz, 0, 0, 4.9, marqueeZ + 0.8, 0xffd28c, 2.2, 18, 1.6, bx + bz, false);

    // -----------------------------------------------------------------------
    // 3. CROWN OBSERVATION PLATFORM (FLOOR 36) + ICONIC CHATSWORTH CROWN & SPIRE
    //    OR COMPLEMENTARY ART DECO ANNEX STEPPED CROWN
    // -----------------------------------------------------------------------
    if (isCenter) {
      const obsY = CHATSWORTH_OBS_FLOOR_Y; // 155.18 m
      const obsDeckHalf = upperHalf - wallThick; // 13.44 m (strictly inside outer granite wall)
      const obsHalf = upperHalf; // 14.0 m outer parapet/pier face flush with shaft below

      // 4 Iconic Winged Stainless-Steel Art Deco Eagle Gargoyles projecting at corners just below Observation Deck!
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const diagAng = Math.atan2(sx, sz);
          const gx = sx * (upperHalf + 1.25);
          const gz = sz * (upperHalf + 1.25);
          addExtBox(1.3, 1.2, 3.8, gx, obsY - 1.35, gz, stainlessMat, 12, 0, diagAng, 0);
          addExtBox(2.4, 0.35, 1.6, gx, obsY - 1.05, gz, stainlessMat, 12, 0, diagAng, 0);
          addExtBox(0.55, 0.65, 1.8, sx * (upperHalf + 2.8), obsY - 1.25, sz * (upperHalf + 2.8), stainlessMat, 12, 0, diagAng, 0);
          pushStaticBoxCaster(staticCasters, cx, cz, 0, gx, obsY - 1.35, gz, 2.4, 1.2, 2.4);
        }
      }

      // Open-Air Panoramic Observation Platform Deck Tiles (non-overlapping around core, flush inside perimeter wall)
      const deckThick = 0.06;
      const deckMidY = obsY - deckThick * 0.5;
      addExtBox(obsDeckHalf * 2, deckThick, obsDeckHalf - 5.05, 0, deckMidY, -(obsDeckHalf + 5.05) * 0.5, mats.lobbyMarble, 18);
      addExtBox(obsDeckHalf * 2, deckThick, obsDeckHalf - 2.25, 0, deckMidY, (obsDeckHalf + 2.25) * 0.5, mats.lobbyMarble, 18);
      addExtBox(obsDeckHalf - 4.45, deckThick, 7.3, -(obsDeckHalf + 4.45) * 0.5, deckMidY, -1.4, mats.lobbyMarble, 18);
      addExtBox(obsDeckHalf - 4.45, deckThick, 7.3, (obsDeckHalf + 4.45) * 0.5, deckMidY, -1.4, mats.lobbyMarble, 18);
      addExtBox(3.9, deckThick, 4.05, 0, deckMidY, 0.225, mats.lobbyMarble, 18);

      // 4 Monumental Corner Art Deco Piers supporting the Crown Ring Beam (flush with outer facade, zero overlap)
      const obsArchTopY = obsY + 6.4; // 161.58 m
      const ringBeamH = 1.1;
      const pierH = obsArchTopY - ringBeamH - obsY; // 5.30 m (ring beam rests cleanly on top!)
      const pierSize = 2.4;
      const pierInnerEdge = obsHalf - pierSize; // 11.60 m
      const paraSpan = pierInnerEdge * 2; // 23.20 m (trimmed cleanly between corner piers)

      // Waist-High Art Deco Stainless-Steel & Vertical Granite Observation Parapet Balustrade (h = 1.22 m)
      const paraH = 1.22;
      const paraMidY = obsY + paraH * 0.5;
      const paraPos = obsHalf - wallThick * 0.5; // 13.72 m (sits directly atop Tier 4 perimeter wall)
      addExtBox(paraSpan, paraH, wallThick, 0, paraMidY, -paraPos, verticalGraniteMat);
      addExtBox(paraSpan, paraH, wallThick, 0, paraMidY, paraPos, verticalGraniteMat);
      addExtBox(wallThick, paraH, paraSpan, -paraPos, paraMidY, 0, verticalGraniteMat);
      addExtBox(wallThick, paraH, paraSpan, paraPos, paraMidY, 0, verticalGraniteMat);
      // Gleaming stainless-steel handrail cap along parapet top (trimmed cleanly between corner piers)
      addExtBox(paraSpan, 0.12, wallThick + 0.10, 0, obsY + paraH + 0.06, -paraPos, stainlessMat);
      addExtBox(paraSpan, 0.12, wallThick + 0.10, 0, obsY + paraH + 0.06, paraPos, stainlessMat);
      addExtBox(wallThick + 0.10, 0.12, paraSpan, -paraPos, obsY + paraH + 0.06, 0, stainlessMat);
      addExtBox(wallThick + 0.10, 0.12, paraSpan, paraPos, obsY + paraH + 0.06, 0, stainlessMat);

      // Parapet safety colliders so player enjoys the 360° skyline safely without falling off!
      pushWallCollider(0, -paraPos, obsHalf, 0.35, obsY, obsY + 4.5);
      pushWallCollider(0, paraPos, obsHalf, 0.35, obsY, obsY + 4.5);
      pushWallCollider(-paraPos, 0, 0.35, obsHalf, obsY, obsY + 4.5);
      pushWallCollider(paraPos, 0, 0.35, obsHalf, obsY, obsY + 4.5);

      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const px = sx * (obsHalf - pierSize * 0.5);
          const pz = sz * (obsHalf - pierSize * 0.5);
          addExtBox(pierSize, pierH, pierSize, px, obsY + pierH * 0.5, pz, verticalGraniteMat);
          // Non-overlapping stainless corner trim strictly on the exterior faces of the corner piers
          addExtBox(pierSize + 0.24, pierH, 0.24, px + sx * 0.12, obsY + pierH * 0.5, sz * (obsHalf + 0.12), stainlessMat);
          addExtBox(0.24, pierH, pierSize, sx * (obsHalf + 0.12), obsY + pierH * 0.5, pz, stainlessMat);
          pushWallCollider(px, pz, 1.3, 1.3, obsY, obsArchTopY);
          pushStaticBoxCaster(staticCasters, cx, cz, 0, px, obsY + pierH * 0.5, pz, pierSize, pierH, pierSize);
        }
      }
      // Crown Base Spandrel Ring Beam resting cleanly atop the 4 corner piers overhead (y = 160.48..161.58 m)
      const ringMidY = obsArchTopY - ringBeamH * 0.5;
      addExtBox(obsHalf * 2, ringBeamH, 1.6, 0, ringMidY, -(obsHalf - 0.8), stainlessMat);
      addExtBox(obsHalf * 2, ringBeamH, 1.6, 0, ringMidY, obsHalf - 0.8, stainlessMat);
      addExtBox(1.6, ringBeamH, obsHalf * 2 - 3.2, -(obsHalf - 0.8), ringMidY, 0, stainlessMat);
      addExtBox(1.6, ringBeamH, obsHalf * 2 - 3.2, obsHalf - 0.8, ringMidY, 0, stainlessMat);

      // Full-span sealed Observation Roof / Crown Base Ceiling Deck closing all 4 corners between the
      // square spandrel ring beam (±12.4 m) and circular sunburst crown dome (r = 13.55 m) — zero sky leaks!
      const roofDeckThick = 0.42;
      const roofDeckMidY = obsArchTopY - 0.25; // y = 161.12..161.54 m (cleanly below ring beam top 161.58 m)
      addExtBox(obsHalf * 2 - 3.16, roofDeckThick, obsHalf * 2 - 3.16, 0, roofDeckMidY, 0, brushedSteelMat);
      pushStaticBoxCaster(staticCasters, cx, cz, 0, 0, roofDeckMidY, 0, obsHalf * 2 - 0.1, roofDeckThick, obsHalf * 2 - 0.1);

      // Central Elevator & Stair Penthouse Pavilion on Observation Platform (open portals N, S, E, W)
      const pentSoffitBotY = roofDeckMidY - roofDeckThick * 0.5 - 0.26; // 160.86 m
      const pentH = pentSoffitBotY - obsY; // 5.68 m (posts meet penthouse soffit cleanly with zero overlap)
      const pentMidY = obsY + pentH * 0.5;
      // 4 Corner posts of penthouse strictly outside stairwell outer rails (±4.46) & landings (-5.05/+2.25)
      for (const sx of [-5.05, 5.05]) {
        for (const sz of [-5.65, 2.85]) {
          addExtBox(0.7, pentH, 0.7, sx, pentMidY, sz, darkGraniteMat);
          addExtBox(0.8, 0.25, 0.8, sx, pentSoffitBotY - 0.16, sz, mats.agedBrass);
          pushWallCollider(sx, sz, 0.36, 0.36, obsY, obsY + pentH);
        }
      }
      // Coffered stainless-steel penthouse ceiling drop cleanly beneath the full-span roof deck (y = 160.86..161.12 m)
      addExtBox(10.9, 0.26, 9.3, 0, pentSoffitBotY + 0.13, -1.40, stainlessMat);

      // 4 Vintage Brass Observation Telescopes along the N, E, S, W parapets
      const scopeMats: THREE.Matrix4[] = [];
      const dummy = new THREE.Object3D();
      const scopePlacements: Array<[number, number, number]> = [
        [0, -(obsDeckHalf - 0.95), 0],
        [0, obsDeckHalf - 0.95, Math.PI],
        [obsDeckHalf - 0.95, 0, -Math.PI / 2],
        [-(obsDeckHalf - 0.95), 0, Math.PI / 2],
      ];
      for (let i = 0; i < scopePlacements.length; i++) {
        const [tx, tz, ry] = scopePlacements[i];
        dummy.position.set(tx, obsY, tz);
        dummy.rotation.set(0, ry, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        scopeMats.push(dummy.matrix.clone());
      }
      buildInstancedParts(surfaceGroup, telescopeParts, scopeMats);

      // Observation deck ambient warm lights under the 4 corner piers
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          pushLightAnchor(
            lightAnchors,
            cx,
            cz,
            0,
            sx * (obsHalf - 3.0),
            obsY + 4.8,
            sz * (obsHalf - 3.0),
            0xffd996,
            1.65,
            24,
            1.5,
            sx + sz * 2,
            false
          );
        }
      }

      // =====================================================================
      // ROUNDED, DETAILED 7-TIER CHATSWORTH SUNBURST STAINLESS-STEEL CROWN + SPIRE
      // =====================================================================
      const crownBaseY = obsArchTopY; // 161.58 m
      let curCrownY = crownBaseY;
      const pushCrownCyl = (
        rt: number,
        rb: number,
        h: number,
        seg: number,
        py: number,
        mat: THREE.Material,
        rotY = 0
      ) => {
        const g = new THREE.CylinderGeometry(rt, rb, h, seg);
        extTmpGeos.push(g);
        const m = new THREE.Mesh(g, mat);
        m.position.set(0, py, 0);
        m.rotation.y = rotY;
        extTmp.add(m);
      };

      // Rounded base transition collar seating the circular sunburst dome cleanly onto the observation piers
      pushCrownCyl(12.95, 13.55, 1.35, 24, crownBaseY + 0.45, brushedSteelMat);
      pushCrownCyl(13.15, 13.15, 0.28, 24, crownBaseY + 1.15, mats.agedBrass);

      for (let t = 0; t < crownTierSpecs.length; t++) {
        const tier = crownTierSpecs[t];
        const rBot = tier.rBot;
        const rTop = tier.rTop;
        const h = tier.h;
        const midY = curCrownY + h * 0.5;

        // Smoothly rounded curved dome tier shell (3 parabolic-curved 24-sided stainless-steel sub-rings!)
        const subRings = 3;
        for (let sr = 0; sr < subRings; sr++) {
          const u0 = sr / subRings;
          const u1 = (sr + 1) / subRings;
          // Parabolic outward dome bulge so every tier curves gracefully inward with zero boxy corners
          const r0 = rBot + (rTop - rBot) * Math.pow(u0, 1.45);
          const r1 = rBot + (rTop - rBot) * Math.pow(u1, 1.45);
          const sh = h / subRings + 0.04;
          const sy = curCrownY + (u0 + u1) * 0.5 * h;
          pushCrownCyl(r1, r0, sh, 24, sy, stainlessMat);
        }

        // Scalloped stainless-steel base & upper terraced arch collar beading
        pushCrownCyl(rBot + 0.24, rBot + 0.34, 0.34, 24, curCrownY + 0.17, brushedSteelMat);
        pushCrownCyl(rBot + 0.36, rBot + 0.36, 0.14, 24, curCrownY + 0.36, stainlessMat);
        const rMid = rBot + (rTop - rBot) * 0.62;
        pushCrownCyl(rMid + 0.16, rMid + 0.22, 0.22, 24, curCrownY + h * 0.68, brushedSteelMat);

        // 4 Diagonal stepped Art Deco corner spine ribs tapering smoothly along the rounded dome (45°, 135°, 225°, 315°)
        for (let c = 0; c < 4; c++) {
          const ang = Math.PI * 0.25 + c * (Math.PI * 0.5);
          const rSpine = (rBot + rTop) * 0.5 + 0.12;
          const sx = Math.sin(ang) * rSpine;
          const sz = Math.cos(ang) * rSpine;
          const slopePitch = Math.atan2(rBot - rTop, h);
          const ribLen = Math.hypot(rBot - rTop, h);
          const gRib = new THREE.BoxGeometry(0.42, ribLen * 0.96, 0.52);
          extTmpGeos.push(gRib);
          const mRib = new THREE.Mesh(gRib, brushedSteelMat);
          mRib.position.set(sx, midY, sz);
          mRib.rotation.order = 'YXZ';
          mRib.rotation.y = ang;
          mRib.rotation.x = -slopePitch;
          extTmp.add(mRib);
        }

        // Sweeping curved sunburst arches, radiating triangular Art Deco windows & stainless rays on all 4 quadrants!
        const nTri = tier.numTri;
        const triH = Math.min(2.5, h * 0.44);
        const arcSpan = 0.34 * Math.PI; // ~61° sweeping sunburst arc per quadrant
        const triW = Math.min(1.65, ((rBot * arcSpan) / Math.max(1, nTri)) * 0.72);
        const slopePitch = Math.atan2(rBot - rTop, h);

        for (let q = 0; q < 4; q++) {
          const qCenterAng = q * (Math.PI * 0.5);

          // Curved scalloped stainless-steel sunburst arch rim framing each quadrant's window arc
          const archSegs = 7;
          for (let a = 0; a < archSegs; a++) {
            const frac = (a / (archSegs - 1)) * 2 - 1;
            const ang = qCenterAng + frac * (arcSpan * 0.56);
            const archYFrac = 0.24 + (1 - frac * frac) * 0.58;
            const rAtY = rBot + (rTop - rBot) * Math.pow(archYFrac, 1.45) + 0.24;
            const px = Math.sin(ang) * rAtY;
            const pz = Math.cos(ang) * rAtY;
            const py = curCrownY + archYFrac * h;
            const archTilt = -frac * 0.52;

            const segW = (rAtY * arcSpan * 1.18) / archSegs;
            const gArch = new THREE.BoxGeometry(segW + 0.14, 0.28, 0.36);
            extTmpGeos.push(gArch);
            const mArch = new THREE.Mesh(gArch, stainlessMat);
            mArch.position.set(px, py, pz);
            mArch.rotation.order = 'YXZ';
            mArch.rotation.y = ang;
            mArch.rotation.x = -slopePitch;
            mArch.rotation.z = archTilt;
            extTmp.add(mArch);
          }

          // Radiating triangular Art Deco illuminated windows + recessed iron frames + stainless chevron hoods + sunburst rays
          for (let i = 0; i < nTri; i++) {
            const frac = nTri === 1 ? 0 : (i / (nTri - 1)) * 2 - 1;
            const ang = qCenterAng + frac * (arcSpan * 0.44);
            const yFrac = 0.28 + (1 - frac * frac) * 0.28;
            const rSurf = rBot + (rTop - rBot) * Math.pow(yFrac, 1.45);
            const winY = curCrownY + yFrac * h;
            const tilt = -frac * 0.34;

            const placeOnCurve = (
              bw: number,
              bh: number,
              bd: number,
              rExtra: number,
              dy: number,
              zRoll: number,
              mat: THREE.Material
            ) => {
              const r = rSurf + rExtra;
              const g = new THREE.BoxGeometry(bw, bh, bd);
              extTmpGeos.push(g);
              const m = new THREE.Mesh(g, mat);
              m.position.set(Math.sin(ang) * r, winY + dy, Math.cos(ang) * r);
              m.rotation.order = 'YXZ';
              m.rotation.y = ang;
              m.rotation.x = -slopePitch;
              m.rotation.z = zRoll;
              extTmp.add(m);
            };

            // Recessed dark-iron triangular frame
            placeOnCurve(triW * 0.86, triH * 0.86, 0.20, 0.06, 0, tilt + Math.PI * 0.25, darkIronMat);
            // Warm glowing Art Deco sunburst glass pane
            placeOnCurve(triW * 0.64, triH * 0.64, 0.22, 0.11, 0, tilt + Math.PI * 0.25, crownGlowMat);
            // Dark iron horizontal sill trim across triangle base
            placeOnCurve(triW * 0.96, 0.16, 0.28, 0.14, -triH * 0.34, tilt, darkIronMat);
            // Gleaming stainless-steel chevron hood eyebrow above apex
            placeOnCurve(triW * 0.56, 0.14, 0.26, 0.18, triH * 0.34, tilt + 0.55, stainlessMat);
            placeOnCurve(triW * 0.56, 0.14, 0.26, 0.18, triH * 0.34, tilt - 0.55, stainlessMat);

            // Radiating sunburst stainless steel ray fin between windows
            if (i < nTri - 1) {
              const midFrac = ((i + 0.5) / (nTri - 1)) * 2 - 1;
              const rayAng = qCenterAng + midFrac * (arcSpan * 0.44);
              const rRay = (rBot + rTop) * 0.5 + 0.14;
              const gRay = new THREE.BoxGeometry(0.14, h * 0.72, 0.26);
              extTmpGeos.push(gRay);
              const mRay = new THREE.Mesh(gRay, brushedSteelMat);
              mRay.position.set(Math.sin(rayAng) * rRay, midY, Math.cos(rayAng) * rRay);
              mRay.rotation.order = 'YXZ';
              mRay.rotation.y = rayAng;
              mRay.rotation.x = -slopePitch;
              mRay.rotation.z = -midFrac * 0.22;
              extTmp.add(mRay);
            }
          }
        }

        // Watertight 12-sided rounded crown tier shadow occluder
        pushStaticPrismCaster(staticCasters, crownTierOccluders[t], cx, cz, 0, 0, midY, 0);
        curCrownY += h;
      }

      // Detailed Multi-Stage Art Deco Fluted Lantern + 4-Fin Needle Spire (curCrownY ~205.5 -> ~230.3 m!)
      const spireH = 24.8;
      // Fluted Art Deco lantern drum at apex with glowing vertical light slits
      pushCrownCyl(1.48, 1.85, 3.6, 16, curCrownY + 1.8, brushedSteelMat);
      for (let s = 0; s < 8; s++) {
        const ang = (s / 8) * Math.PI * 2;
        const gSlit = new THREE.BoxGeometry(0.18, 2.5, 0.22);
        extTmpGeos.push(gSlit);
        const mSlit = new THREE.Mesh(gSlit, crownGlowMat);
        mSlit.position.set(Math.sin(ang) * 1.66, curCrownY + 1.85, Math.cos(ang) * 1.66);
        mSlit.rotation.y = ang;
        extTmp.add(mSlit);
      }
      // Tapering 12-sided polished stainless-steel needle spire
      pushCrownCyl(0.06, 1.48, spireH - 3.2, 12, curCrownY + 3.2 + (spireH - 3.2) * 0.5, stainlessMat);
      // 4 Sweeping Art Deco vertical speed-line fins gripping the lower spire
      for (let f = 0; f < 4; f++) {
        const ang = f * (Math.PI * 0.5);
        const gFin = new THREE.BoxGeometry(0.24, 9.6, 1.45);
        extTmpGeos.push(gFin);
        const mFin = new THREE.Mesh(gFin, stainlessMat);
        mFin.position.set(Math.sin(ang) * 1.15, curCrownY + 7.2, Math.cos(ang) * 1.15);
        mFin.rotation.y = ang;
        extTmp.add(mFin);
      }
      // Stepped brass & glowing Art Deco spire collar rings
      pushCrownCyl(1.42, 1.58, 0.45, 16, curCrownY + 3.7, mats.agedBrass);
      pushCrownCyl(1.05, 1.18, 0.42, 16, curCrownY + 9.2, mats.agedBrass);
      pushCrownCyl(0.68, 0.80, 0.38, 12, curCrownY + 14.4, brushedSteelMat);
      pushCrownCyl(0.36, 0.46, 0.42, 12, curCrownY + 19.2, crownGlowMat);
      pushStaticPrismCaster(
        staticCasters,
        spireOccluder,
        cx,
        cz,
        0,
        0,
        curCrownY + spireH * 0.5,
        0
      );
    } else {
      // Complementary Art Deco Stepped Crown + Slender Metallic Finial on the 4 smaller NESW Skyscrapers
      const crownBaseY = enclosedTopY; // 85.18 m
      const extraH = ROLE_CROWN_EXTRA_H[role];
      const annexTiers = [
        { half: 10.2, h: 4.2 + extraH * 0.35 },
        { half: 7.4, h: 4.0 + extraH * 0.35 },
        { half: 4.6, h: 3.8 + extraH * 0.30 },
      ];
      let curY = crownBaseY;
      for (let t = 0; t < annexTiers.length; t++) {
        const tier = annexTiers[t];
        const w = tier.half * 2;
        const mat = t === 0 ? creamStoneMat : stainlessMat;
        addExtBox(w, tier.h, w, 0, curY + tier.h * 0.5, 0, mat);
        addExtBox(w + 0.36, 0.24, w + 0.36, 0, curY + tier.h - 0.14, 0, mats.agedBrass);
        // Illuminated Art Deco triangular crown accents on all 4 sides
        for (const s of [-1, 1]) {
          addExtBox(1.2, 1.2, 0.16, 0, curY + tier.h * 0.5, s * (tier.half + 0.08), crownGlowMat, 8, 0, 0, Math.PI * 0.25);
          addExtBox(0.16, 1.2, 1.2, s * (tier.half + 0.08), curY + tier.h * 0.5, 0, crownGlowMat, 8, Math.PI * 0.25, 0, 0);
        }
        pushStaticBoxCaster(staticCasters, cx, cz, 0, 0, curY + tier.h * 0.5, 0, w, tier.h, w);
        curY += tier.h;
      }
      const finH = 8.0;
      addExtCyl(0.06, 0.95, finH, 6, 0, curY + finH * 0.5, 0, stainlessMat);
      pushStaticPrismCaster(staticCasters, annexFinialOccluder, cx, cz, 0, 0, curY + finH * 0.5, 0);
    }

    // -----------------------------------------------------------------------
    // 4. OPEN-AIR ART DECO WALKWAYS AT FLOOR 6 (23.18 m) & TOP FLOOR 19 (80.38 m)
    //    (100% open to the outside sky/views, with automatic frosted-glass portal doors!)
    // -----------------------------------------------------------------------
    const floors: HotelFloorSlab[] = [];
    const stairs: HotelStairFlight[] = [];
    const spiralStairs: HotelSpiralStair[] = [];
    const bridgeZones: Array<{
      minX: number;
      maxX: number;
      minZ: number;
      maxZ: number;
      minY: number;
      maxY: number;
    }> = [];
    const extraDoors: NonNullable<HotelInteriorZone['extraDoors']> = [];

    const interiorTmp = new THREE.Group();
    const interiorTmpGeos: THREE.BufferGeometry[] = [];
    const addIntBox = (
      bw: number,
      bh: number,
      bd: number,
      px: number,
      py: number,
      pz: number,
      mat: THREE.Material,
      uvScale = 18
    ) => {
      const g = applyBoxWorldUVs(new THREE.BoxGeometry(bw, bh, bd), bw, bh, bd, uvScale);
      interiorTmpGeos.push(g);
      const m = new THREE.Mesh(g, mat);
      m.position.set(px, py, pz);
      interiorTmp.add(m);
    };

    const walkwayLevels: Array<{ floorIdx: number; floorY: number; startWall: number; isUpper: boolean }> = [
      {
        floorIdx: CHATSWORTH_SKYBRIDGE_FLOOR_IDX,
        floorY: CHATSWORTH_SKYBRIDGE_Y,
        startWall: midHalf,
        isUpper: false,
      },
      {
        floorIdx: CHATSWORTH_UPPER_SKYBRIDGE_FLOOR_IDX,
        floorY: CHATSWORTH_UPPER_SKYBRIDGE_Y,
        startWall: isCenter ? upperHalf : midHalf,
        isUpper: true,
      },
    ];

    for (let lvl = 0; lvl < walkwayLevels.length; lvl++) {
      const wSpec = walkwayLevels[lvl];
      const bridgeFloorY = wSpec.floorY;
      const bridgeStartWall = wSpec.startWall;
      const railH = 1.18;
      const archTopY = bridgeFloorY + BRIDGE_CEIL_CLEAR_H;

      for (let d = 0; d < bridgeDirs.length; d++) {
        const dir = bridgeDirs[d];
        const isNS = dir === 'north' || dir === 'south';
        const sign = dir === 'south' || dir === 'east' ? 1 : -1;
        const innerStart = bridgeStartWall - wallThick; // connects flush to interior floor slab
        const outerEnd = 35.0; // exact block boundary seam!
        const totalLen = outerEnd - innerStart;
        const midAlong = sign * (innerStart + totalLen * 0.5);
        const extSpanLen = outerEnd - bridgeStartWall;
        const extMidAlong = sign * (bridgeStartWall + extSpanLen * 0.5);
        const threshMidAlong = sign * (bridgeStartWall - wallThick * 0.5);
        const railOff = BRIDGE_HALF_INNER_W + 0.10; // 2.30 m
        const doorRotY =
          dir === 'south' ? 0 : dir === 'north' ? Math.PI : dir === 'east' ? Math.PI / 2 : -Math.PI / 2;

        // Automatic opening/closing frosted-glass & brass double portal doors in hotelShellGroup
        const portalLocalX = isNS ? 0 : sign * bridgeStartWall;
        const portalLocalZ = isNS ? sign * bridgeStartWall : 0;
        const portalPivots = buildBridgePortalDoors(
          hotelShellGroup,
          portalLocalX,
          bridgeFloorY,
          portalLocalZ,
          doorRotY
        );
        const portalCollider = localBoxToWorldAABB(
          cx,
          cz,
          0,
          portalLocalX,
          portalLocalZ,
          isNS ? BRIDGE_HALF_INNER_W + 0.1 : 0.35,
          isNS ? 0.35 : BRIDGE_HALF_INNER_W + 0.1,
          bridgeFloorY + 4.2,
          bridgeFloorY
        );
        colliders.push(portalCollider);
        extraDoors.push({
          localX: portalLocalX,
          localZ: portalLocalZ,
          floorY: bridgeFloorY,
          rotY: doorRotY,
          leftPivot: portalPivots.leftPivot,
          rightPivot: portalPivots.rightPivot,
          openAmount: 0,
          collider: portalCollider,
        });

        // Open-air walkway geometry in surfaceGroup (open sky & panoramic city views!)
        const archCount = Math.max(3, Math.floor(extSpanLen / 6.2));
        const balusterCount = Math.max(8, Math.floor(extSpanLen / 1.45));

        if (isNS) {
          // Flush doorway threshold inside perimeter wall opening (hotelShellGroup, exact inner doorway width)
          addShellBox(BRIDGE_HALF_INNER_W * 2, BRIDGE_FLOOR_THICK, wallThick, 0, bridgeFloorY - BRIDGE_FLOOR_THICK * 0.5, threshMidAlong, mats.lobbyMarble, 16);
          // Stone terrazzo walkway deck strictly outside bridgeStartWall + stainless fascia seated cleanly underneath
          addExtBox(BRIDGE_HALF_OUTER_W * 2, BRIDGE_FLOOR_THICK, extSpanLen, 0, bridgeFloorY - BRIDGE_FLOOR_THICK * 0.5, extMidAlong, mats.lobbyMarble, 16);
          addExtBox(BRIDGE_HALF_OUTER_W * 2 + 0.45, 0.40, extSpanLen, 0, bridgeFloorY - 0.44, extMidAlong, stainlessMat);
          // Deep riveted Art Deco under-truss girders & cantilevered launch knee-braces
          addExtBox(0.42, 2.0, extSpanLen, -2.1, bridgeFloorY - 1.38, extMidAlong, spandrelSlateMat);
          addExtBox(0.42, 2.0, extSpanLen, 2.1, bridgeFloorY - 1.38, extMidAlong, spandrelSlateMat);
          addExtBox(4.8, 0.36, 4.4, 0, bridgeFloorY - 2.38, sign * (bridgeStartWall + 2.2), stainlessMat);
          // Under-deck copper utility pipes slung beneath the open walkway
          const pG = new THREE.CylinderGeometry(0.11, 0.11, extSpanLen, 8);
          extTmpGeos.push(pG);
          for (const pxOff of [-0.95, 0.95]) {
            const pm = new THREE.Mesh(pG, pipeMaterials[pxOff > 0 ? 0 : 1]);
            pm.position.set(pxOff, bridgeFloorY - 0.85, extMidAlong);
            pm.rotation.x = Math.PI / 2;
            extTmp.add(pm);
          }

          // Waist-high open Art Deco stainless-steel & brass balustrades (completely open above y = +1.18 m!)
          for (const sideSign of [-1, 1]) {
            const rx = sideSign * railOff;
            addExtBox(0.16, 0.24, extSpanLen, rx, bridgeFloorY + 0.12, extMidAlong, verticalGraniteMat);
            addExtBox(0.12, 0.09, extSpanLen, rx, bridgeFloorY + railH, extMidAlong, stainlessMat);
            addExtBox(0.07, 0.06, extSpanLen, rx, bridgeFloorY + railH * 0.56, extMidAlong, mats.agedBrass);
            for (let bi = 0; bi <= balusterCount; bi++) {
              const bzPos = sign * (bridgeStartWall + 0.4 + (bi / balusterCount) * (extSpanLen - 0.6));
              addExtBox(0.055, railH - 0.22, 0.055, rx, bridgeFloorY + 0.22 + (railH - 0.22) * 0.5, bzPos, darkIronMat);
            }
          }

          // Open overhead Art Deco steel & brass portal arches + warm globe lanterns (open sky between arches!)
          for (let ai = 0; ai < archCount; ai++) {
            const az = sign * (bridgeStartWall + 2.6 + (ai / Math.max(1, archCount - 1)) * (extSpanLen - 5.0));
            addExtBox(0.24, BRIDGE_CEIL_CLEAR_H, 0.26, -railOff, bridgeFloorY + BRIDGE_CEIL_CLEAR_H * 0.5, az, stainlessMat);
            addExtBox(0.24, BRIDGE_CEIL_CLEAR_H, 0.26, railOff, bridgeFloorY + BRIDGE_CEIL_CLEAR_H * 0.5, az, stainlessMat);
            addExtBox(railOff * 2 + 0.4, 0.28, 0.30, 0, archTopY, az, stainlessMat);
            addExtBox(railOff * 2 + 0.2, 0.14, 0.22, 0, archTopY + 0.20, az, mats.agedBrass);
            addExtCyl(0.22, 0.18, 0.32, 8, 0, archTopY - 0.28, az, crownGlowMat);
          }

          // Cantilevered Art Deco balcony shoulder accents at Floor 19 launch terrace (strictly outside wall)
          if (wSpec.isUpper) {
            const flareZ = sign * (bridgeStartWall + 1.62);
            addExtBox(BRIDGE_HALF_OUTER_W * 2 + 2.6, 0.44, 3.0, 0, bridgeFloorY - 0.48, flareZ, verticalGraniteMat);
            addExtBox(BRIDGE_HALF_OUTER_W * 2 + 2.8, 0.14, 3.2, 0, bridgeFloorY - 0.19, flareZ, mats.agedBrass);
          }

          // Watertight moonlight shadow occluder for the walkway deck & under-truss
          pushStaticBoxCaster(
            staticCasters,
            cx,
            cz,
            0,
            0,
            bridgeFloorY - 0.9,
            extMidAlong,
            BRIDGE_HALF_OUTER_W * 2 + 0.3,
            2.1,
            extSpanLen
          );

          const zMin = Math.min(sign * innerStart, sign * outerEnd);
          const zMax = Math.max(sign * innerStart, sign * outerEnd);
          floors.push({ minX: -BRIDGE_HALF_INNER_W, maxX: BRIDGE_HALF_INNER_W, minZ: zMin, maxZ: zMax, y: bridgeFloorY });
          pushWallCollider(-railOff, midAlong, 0.18, totalLen * 0.5, bridgeFloorY, bridgeFloorY + 4.2);
          pushWallCollider(railOff, midAlong, 0.18, totalLen * 0.5, bridgeFloorY, bridgeFloorY + 4.2);
          bridgeZones.push({
            minX: -(BRIDGE_HALF_OUTER_W + 0.2),
            maxX: BRIDGE_HALF_OUTER_W + 0.2,
            minZ: zMin - 0.2,
            maxZ: zMax + 0.2,
            minY: bridgeFloorY - 0.5,
            maxY: archTopY + 0.6,
          });
          // Open-air exterior walkway light (no hotelKey so it stays active outdoors!)
          const lightZ = sign * (bridgeStartWall + extSpanLen * 0.5);
          pushLightAnchor(
            lightAnchors,
            cx,
            cz,
            0,
            0,
            archTopY - 0.35,
            lightZ,
            0xffd48f,
            1.65,
            22,
            1.5,
            d * 1.1 + lvl * 2.3,
            false
          );
        } else {
          // East / West open-air skywalk
          addShellBox(wallThick, BRIDGE_FLOOR_THICK, BRIDGE_HALF_INNER_W * 2, threshMidAlong, bridgeFloorY - BRIDGE_FLOOR_THICK * 0.5, 0, mats.lobbyMarble, 16);
          addExtBox(extSpanLen, BRIDGE_FLOOR_THICK, BRIDGE_HALF_OUTER_W * 2, extMidAlong, bridgeFloorY - BRIDGE_FLOOR_THICK * 0.5, 0, mats.lobbyMarble, 16);
          addExtBox(extSpanLen, 0.40, BRIDGE_HALF_OUTER_W * 2 + 0.45, extMidAlong, bridgeFloorY - 0.44, 0, stainlessMat);
          addExtBox(extSpanLen, 2.0, 0.42, extMidAlong, bridgeFloorY - 1.38, -2.1, spandrelSlateMat);
          addExtBox(extSpanLen, 2.0, 0.42, extMidAlong, bridgeFloorY - 1.38, 2.1, spandrelSlateMat);
          addExtBox(4.4, 0.36, 4.8, sign * (bridgeStartWall + 2.2), bridgeFloorY - 2.38, 0, stainlessMat);
          const pG = new THREE.CylinderGeometry(0.11, 0.11, extSpanLen, 8);
          extTmpGeos.push(pG);
          for (const pzOff of [-0.95, 0.95]) {
            const pm = new THREE.Mesh(pG, pipeMaterials[pzOff > 0 ? 0 : 1]);
            pm.position.set(extMidAlong, bridgeFloorY - 0.85, pzOff);
            pm.rotation.z = Math.PI / 2;
            extTmp.add(pm);
          }

          for (const sideSign of [-1, 1]) {
            const rz = sideSign * railOff;
            addExtBox(extSpanLen, 0.24, 0.16, extMidAlong, bridgeFloorY + 0.12, rz, verticalGraniteMat);
            addExtBox(extSpanLen, 0.09, 0.12, extMidAlong, bridgeFloorY + railH, rz, stainlessMat);
            addExtBox(extSpanLen, 0.06, 0.07, extMidAlong, bridgeFloorY + railH * 0.56, rz, mats.agedBrass);
            for (let bi = 0; bi <= balusterCount; bi++) {
              const bxPos = sign * (bridgeStartWall + 0.4 + (bi / balusterCount) * (extSpanLen - 0.6));
              addExtBox(0.055, railH - 0.22, 0.055, bxPos, bridgeFloorY + 0.22 + (railH - 0.22) * 0.5, rz, darkIronMat);
            }
          }

          for (let ai = 0; ai < archCount; ai++) {
            const ax = sign * (bridgeStartWall + 2.6 + (ai / Math.max(1, archCount - 1)) * (extSpanLen - 5.0));
            addExtBox(0.26, BRIDGE_CEIL_CLEAR_H, 0.24, ax, bridgeFloorY + BRIDGE_CEIL_CLEAR_H * 0.5, -railOff, stainlessMat);
            addExtBox(0.26, BRIDGE_CEIL_CLEAR_H, 0.24, ax, bridgeFloorY + BRIDGE_CEIL_CLEAR_H * 0.5, railOff, stainlessMat);
            addExtBox(0.30, 0.28, railOff * 2 + 0.4, ax, archTopY, 0, stainlessMat);
            addExtBox(0.22, 0.14, railOff * 2 + 0.2, ax, archTopY + 0.20, 0, mats.agedBrass);
            addExtCyl(0.22, 0.18, 0.32, 8, ax, archTopY - 0.28, 0, crownGlowMat);
          }

          if (wSpec.isUpper) {
            const flareX = sign * (bridgeStartWall + 1.62);
            addExtBox(3.0, 0.44, BRIDGE_HALF_OUTER_W * 2 + 2.6, flareX, bridgeFloorY - 0.48, 0, verticalGraniteMat);
            addExtBox(3.2, 0.14, BRIDGE_HALF_OUTER_W * 2 + 2.8, flareX, bridgeFloorY - 0.19, 0, mats.agedBrass);
          }

          pushStaticBoxCaster(
            staticCasters,
            cx,
            cz,
            0,
            extMidAlong,
            bridgeFloorY - 0.9,
            0,
            extSpanLen,
            2.1,
            BRIDGE_HALF_OUTER_W * 2 + 0.3
          );

          const xMin = Math.min(sign * innerStart, sign * outerEnd);
          const xMax = Math.max(sign * innerStart, sign * outerEnd);
          floors.push({ minX: xMin, maxX: xMax, minZ: -BRIDGE_HALF_INNER_W, maxZ: BRIDGE_HALF_INNER_W, y: bridgeFloorY });
          pushWallCollider(midAlong, -railOff, totalLen * 0.5, 0.18, bridgeFloorY, bridgeFloorY + 4.2);
          pushWallCollider(midAlong, railOff, totalLen * 0.5, 0.18, bridgeFloorY, bridgeFloorY + 4.2);
          bridgeZones.push({
            minX: xMin - 0.2,
            maxX: xMax + 0.2,
            minZ: -(BRIDGE_HALF_OUTER_W + 0.2),
            maxZ: BRIDGE_HALF_OUTER_W + 0.2,
            minY: bridgeFloorY - 0.5,
            maxY: archTopY + 0.6,
          });
          const lightX = sign * (bridgeStartWall + extSpanLen * 0.5);
          pushLightAnchor(
            lightAnchors,
            cx,
            cz,
            0,
            lightX,
            archTopY - 0.35,
            0,
            0xffd48f,
            1.65,
            22,
            1.5,
            d * 1.1 + lvl * 2.3,
            false
          );
        }
      }
    }

    // -----------------------------------------------------------------------
    // 5. FULL WALKABLE INTERIOR: 4-STORY GRAND LOBBY (CENTER), FLOORS, ELEVATOR, STAIRS, OFFICES
    // -----------------------------------------------------------------------
    const F0 = floorYs[0]; // 0.18 m
    const lobbyHalf = getIntHalfForFloor(0);
    const firstOfficeFloorIdx = isCenter ? 4 : 1; // Main Chatsworth Spire Grand Lobby spans Floors 1–4 (0.18..18.78 m)!
    const grandLobbyCeilY = floorYs[firstOfficeFloorIdx];

    // Grand Art Deco Marble Lobby Floor (strictly inside perimeter walls, non-overlapping with street/sidewalk)
    const lobbyFloor = new THREE.Mesh(
      applyBoxWorldUVs(new THREE.BoxGeometry(lobbyHalf * 2, 0.08, lobbyHalf * 2), lobbyHalf * 2, 0.08, lobbyHalf * 2, 20),
      mats.lobbyMarble
    );
    lobbyFloor.position.set(0, F0 - 0.04, 0);
    lobbyFloor.receiveShadow = true;
    hotelInteriorGroup.add(lobbyFloor);
    floors.push({ minX: -lobbyHalf, maxX: lobbyHalf, minZ: -lobbyHalf, maxZ: lobbyHalf + 0.7, y: F0 });

    // Lobby Art Deco Concierge Desk & Brass Building Directory (tucked outside the shiny colonnade on Center)
    const deskLobbyX = isCenter ? -12.0 : -7.6;
    const deskLobbyZ = isCenter ? 6.4 : 7.4;
    addIntBox(3.8, 1.08, 1.3, deskLobbyX, F0 + 0.54, deskLobbyZ, lobbyOnyxMat);
    addIntBox(3.92, 0.10, 1.42, deskLobbyX, F0 + 1.12, deskLobbyZ, shinyColumnBrassMat);
    colliders.push(localBoxToWorldAABB(cx, cz, 0, deskLobbyX, deskLobbyZ, 2.0, 0.75, F0 + 1.5, F0));
    // Illuminated brass lobby directory plaque on East side of lobby
    const dirSignX = isCenter ? 12.0 : 7.6;
    addIntBox(0.32, 2.4, 2.6, dirSignX, F0 + 1.2, deskLobbyZ, lobbyOnyxMat);
    addIntBox(0.36, 1.8, 2.2, dirSignX, F0 + 1.4, deskLobbyZ, shinyColumnBrassMat);
    colliders.push(localBoxToWorldAABB(cx, cz, 0, dirSignX, deskLobbyZ, 0.35, 1.4, F0 + 2.6, F0));

    // Disjoint upper floor slabs (Floors 2..enclosedFloors) + Observation Platform walkable floor records
    for (let k = 1; k < numFloors; k++) {
      // On the main Chatsworth Spire, Floors 2–4 (k = 1..3) are completely open 4-story Grand Lobby atrium;
      // the sweeping Art Deco spiral staircase around the elevator shaft connects Ground Floor directly to Floor 5!
      if (isCenter && k < firstOfficeFloorIdx) continue;

      const fy = floorYs[k];
      const half = getIntHalfForFloor(k);
      const isObsDeck = isCenter && k === CHATSWORTH_OBS_FLOOR_IDX;
      const isSpiralTopFloor = isCenter && k === firstOfficeFloorIdx;
      const slabMat =
        k === CHATSWORTH_SKYBRIDGE_FLOOR_IDX || k === CHATSWORTH_UPPER_SKYBRIDGE_FLOOR_IDX
          ? mats.lobbyMarble
          : officeFloorMat;

      if (isSpiralTopFloor) {
        // Floor 5 (y = 18.78 m) above the 4-story Grand Lobby:
        // Disjoint 7-quad slab leaving open:
        //   - Elevator shaft [-1.85, +1.85] × [-5.00, -1.80]
        //   - Left Flight 4 bay [-4.45, -1.95] × [-5.05, +2.25] (climbs up to Floor 6)
        //   - Spiral L-well: NE bay [0.0, +4.55] × [-7.95, -5.05] ∪ East bay [+1.85, +4.55] × [-5.05, +0.20]
        //   - Top spiral arrival steps cleanly West across x = 0 (z ∈ [-7.88, -5.98]) onto solid Floor 5 NW landing!
        const spWellMinZ = -7.95;
        const spWellMaxX = 4.55;
        const spWellMaxZ = 0.20;

        floors.push(
          { minX: -half, maxX: half, minZ: -half, maxZ: spWellMinZ, y: fy },
          { minX: -half, maxX: 0.0, minZ: spWellMinZ, maxZ: -5.05, y: fy },
          { minX: -half, maxX: half, minZ: 2.25, maxZ: half, y: fy },
          { minX: -half, maxX: -4.45, minZ: -5.05, maxZ: 2.25, y: fy },
          { minX: spWellMaxX, maxX: half, minZ: spWellMinZ, maxZ: 2.25, y: fy },
          { minX: -1.95, maxX: 1.85, minZ: -1.8, maxZ: 2.25, y: fy },
          { minX: 1.85, maxX: spWellMaxX, minZ: spWellMaxZ, maxZ: 2.25, y: fy }
        );

        const thick = 0.24;
        const smY = fy - thick * 0.5;
        addIntBox(half * 2, thick, half + spWellMinZ, 0, smY, (-half + spWellMinZ) * 0.5, slabMat);
        addIntBox(half, thick, -5.05 - spWellMinZ, -half * 0.5, smY, (spWellMinZ - 5.05) * 0.5, slabMat);
        addIntBox(half * 2, thick, half - 2.25, 0, smY, (2.25 + half) * 0.5, slabMat);
        addIntBox(half - 4.45, thick, 7.3, -(half + 4.45) * 0.5, smY, -1.4, slabMat);
        addIntBox(half - spWellMaxX, thick, 2.25 - spWellMinZ, (spWellMaxX + half) * 0.5, smY, (spWellMinZ + 2.25) * 0.5, slabMat);
        addIntBox(3.8, thick, 4.05, -0.05, smY, 0.225, slabMat);
        addIntBox(spWellMaxX - 1.85, thick, 2.25 - spWellMaxZ, (1.85 + spWellMaxX) * 0.5, smY, (spWellMaxZ + 2.25) * 0.5, slabMat);

        // Gleaming Art Deco brass fascia trim framing the Floor 5 spiral atrium opening
        const fasciaY = fy - 0.12;
        addIntBox(spWellMaxX + 0.12, 0.20, 0.10, spWellMaxX * 0.5, fasciaY, spWellMinZ - 0.03, shinyColumnBrassMat);
        addIntBox(0.10, 0.20, spWellMaxZ - spWellMinZ + 0.12, spWellMaxX + 0.03, fasciaY, (spWellMinZ + spWellMaxZ) * 0.5, shinyColumnBrassMat);
        addIntBox(spWellMaxX - 1.85 + 0.12, 0.20, 0.10, (1.85 + spWellMaxX) * 0.5, fasciaY, spWellMaxZ + 0.03, shinyColumnBrassMat);
        addIntBox(0.10, 0.20, spWellMaxZ + 1.80 + 0.08, 1.82, fasciaY, (-1.80 + spWellMaxZ) * 0.5, shinyColumnBrassMat);
        addIntBox(0.10, 0.20, -5.05 - spWellMinZ, -0.03, fasciaY, (spWellMinZ - 5.05) * 0.5, shinyColumnBrassMat);

        // Art Deco brass & dark-iron safety balustrades + colliders enclosing all 5 closed sides of Spiral L-well
        // (West throat x = 0, z ∈ [-7.95, -5.98] remains wide open for smooth top spiral arrival!)
        const spRailY = fy + 0.54;
        const spRailTopY = fy + 1.06;
        // 1) North well rail (z = -7.95, x ∈ [0, 4.55])
        addIntBox(spWellMaxX + 0.08, 0.08, 0.08, spWellMaxX * 0.5, spRailTopY, spWellMinZ, shinyColumnBrassMat);
        for (const px of [0.02, 1.52, 3.04, spWellMaxX]) {
          addIntBox(0.05, 0.96, 0.05, px, spRailY, spWellMinZ, darkIronMat);
        }
        colliders.push(localBoxToWorldAABB(cx, cz, 0, spWellMaxX * 0.5, spWellMinZ, spWellMaxX * 0.5 + 0.04, 0.06, fy + 1.25, fy));

        // 2) East well rail (x = +4.55, z ∈ [-7.95, +0.20])
        const eastRailLen = spWellMaxZ - spWellMinZ;
        const eastRailMidZ = (spWellMinZ + spWellMaxZ) * 0.5;
        addIntBox(0.08, 0.08, eastRailLen + 0.08, spWellMaxX, spRailTopY, eastRailMidZ, shinyColumnBrassMat);
        for (let pi = 0; pi <= 5; pi++) {
          const pz = THREE.MathUtils.lerp(spWellMinZ, spWellMaxZ, pi / 5);
          addIntBox(0.05, 0.96, 0.05, spWellMaxX, spRailY, pz, darkIronMat);
        }
        colliders.push(localBoxToWorldAABB(cx, cz, 0, spWellMaxX, eastRailMidZ, 0.06, eastRailLen * 0.5 + 0.04, fy + 1.25, fy));

        // 3) South well rail (z = +0.20, x ∈ [+1.85, +4.55])
        const southRailLen = spWellMaxX - 1.85;
        const southRailMidX = (1.85 + spWellMaxX) * 0.5;
        addIntBox(southRailLen + 0.08, 0.08, 0.08, southRailMidX, spRailTopY, spWellMaxZ, shinyColumnBrassMat);
        for (const px of [1.85, 3.20, spWellMaxX]) {
          addIntBox(0.05, 0.96, 0.05, px, spRailY, spWellMaxZ, darkIronMat);
        }
        colliders.push(localBoxToWorldAABB(cx, cz, 0, southRailMidX, spWellMaxZ, southRailLen * 0.5 + 0.04, 0.06, fy + 1.25, fy));

        // 4) Inner-SW well rail along elevator front threshold (x = +1.85, z ∈ [-1.80, +0.20])
        const swRailLen = spWellMaxZ - CORE_ELEV_FRONT_Z;
        const swRailMidZ = (CORE_ELEV_FRONT_Z + spWellMaxZ) * 0.5;
        addIntBox(0.08, 0.08, swRailLen + 0.08, 1.85, spRailTopY, swRailMidZ, shinyColumnBrassMat);
        addIntBox(0.05, 0.96, 0.05, 1.85, spRailY, CORE_ELEV_FRONT_Z + 0.04, darkIronMat);
        addIntBox(0.05, 0.96, 0.05, 1.85, spRailY, swRailMidZ, darkIronMat);
        colliders.push(localBoxToWorldAABB(cx, cz, 0, 1.85, swRailMidZ, 0.06, swRailLen * 0.5 + 0.04, fy + 1.25, fy));

        // 5) Short NW inner return rail sealing gap between spiral inner curve (z = -5.98) and elevator back (z = -5.05)
        const nwStubLen = -5.05 - -5.98;
        const nwStubMidZ = (-5.98 + -5.05) * 0.5;
        addIntBox(0.08, 0.08, nwStubLen + 0.06, 0.0, spRailTopY, nwStubMidZ, shinyColumnBrassMat);
        addIntBox(0.05, 0.96, 0.05, 0.0, spRailY, -5.98, darkIronMat);
        addIntBox(0.05, 0.96, 0.05, 0.0, spRailY, -5.05, darkIronMat);
        colliders.push(localBoxToWorldAABB(cx, cz, 0, 0.0, nwStubMidZ, 0.06, nwStubLen * 0.5 + 0.04, fy + 1.25, fy));
      } else {
        // Register walkable floor slabs (4 perimeter quads around core + elevator front threshold)
        floors.push({ minX: -half, maxX: half, minZ: -half, maxZ: -5.05, y: fy });
        floors.push({ minX: -half, maxX: half, minZ: 2.25, maxZ: half, y: fy });
        floors.push({ minX: -half, maxX: -4.45, minZ: -5.05, maxZ: 2.25, y: fy });
        floors.push({ minX: 4.45, maxX: half, minZ: -5.05, maxZ: 2.25, y: fy });
        floors.push({ minX: -1.95, maxX: 1.95, minZ: -1.8, maxZ: 2.25, y: fy });

        // Cap the unused stairwell bay on the very top floor
        if (k === numFloors - 1) {
          const unusedIsLeft = (k - 1) % 2 === 1;
          if (unusedIsLeft) {
            floors.push({ minX: -4.45, maxX: -1.95, minZ: -5.05, maxZ: 2.25, y: fy });
          } else {
            floors.push({ minX: 1.95, maxX: 4.45, minZ: -5.05, maxZ: 2.25, y: fy });
          }
        }

        if (!isObsDeck) {
          const thick = 0.24;
          const smY = fy - thick * 0.5;
          addIntBox(half * 2, thick, half - 5.05, 0, smY, -(half + 5.05) * 0.5, slabMat);
          addIntBox(half * 2, thick, half - 2.25, 0, smY, (half + 2.25) * 0.5, slabMat);
          addIntBox(half - 4.45, thick, 7.3, -(half + 4.45) * 0.5, smY, -1.4, slabMat);
          addIntBox(half - 4.45, thick, 7.3, (half + 4.45) * 0.5, smY, -1.4, slabMat);
          addIntBox(3.9, thick, 4.05, 0, smY, 0.225, slabMat);
          if (k === numFloors - 1) {
            const unusedIsLeft = (k - 1) % 2 === 1;
            addIntBox(2.5, thick, 7.3, unusedIsLeft ? -3.2 : 3.2, smY, -1.4, slabMat);
          }
        } else {
          // Cap unused stairwell bay on Observation Platform too
          const unusedIsLeft = (k - 1) % 2 === 1;
          addExtBox(2.5, 0.06, 7.3, unusedIsLeft ? -3.2 : 3.2, fy - 0.03, -1.4, mats.lobbyMarble);
        }
      }

      // Stairwell safety railings on outer/inner flanks and closed well ends (zero snagging at openings!)
      const isTopFloor = k === numFloors - 1;
      const topUnusedIsLeft = (k - 1) % 2 === 1;
      const railY = fy + 0.54;
      const railTopY = fy + 1.06;
      const wellLen = CORE_STAIR_MAX_Z - CORE_STAIR_MIN_Z; // 7.3 m
      const wellMidZ = (CORE_STAIR_MIN_Z + CORE_STAIR_MAX_Z) * 0.5; // -1.4 m
      const innerLen = CORE_STAIR_MAX_Z - CORE_ELEV_FRONT_Z; // 4.05 m
      const innerMidZ = (CORE_ELEV_FRONT_Z + CORE_STAIR_MAX_Z) * 0.5; // +0.225 m

      // Outer stairwell visual balustrades (skip capped unused bay on top floor & skip Right bay on Floor 5 spiral top)
      for (const rx of [-4.46, 4.46]) {
        if (isSpiralTopFloor && rx > 0) continue;
        if (isTopFloor && (rx < 0) === topUnusedIsLeft) continue;
        addIntBox(0.08, 0.08, wellLen, rx, railTopY, wellMidZ, mats.agedBrass);
        addIntBox(0.05, 0.96, 0.05, rx, railY, CORE_STAIR_MIN_Z, darkIronMat);
        addIntBox(0.05, 0.96, 0.05, rx, railY, wellMidZ, darkIronMat);
        addIntBox(0.05, 0.96, 0.05, rx, railY, CORE_STAIR_MAX_Z, darkIronMat);
      }
      // Inner stairwell visual balustrades along elevator front lobby
      for (const rx of [-1.91, 1.91]) {
        if (isSpiralTopFloor && rx > 0) continue;
        if (isTopFloor && (rx < 0) === topUnusedIsLeft) continue;
        addIntBox(0.08, 0.08, innerLen, rx, railTopY, innerMidZ, mats.agedBrass);
        addIntBox(0.05, 0.96, 0.05, rx, railY, CORE_ELEV_FRONT_Z + 0.06, darkIronMat);
        addIntBox(0.05, 0.96, 0.05, rx, railY, innerMidZ, darkIronMat);
        addIntBox(0.05, 0.96, 0.05, rx, railY, CORE_STAIR_MAX_Z, darkIronMat);
      }
      // Guardrails across the closed non-entry ends of left & right stairwell openings (strictly outside opening Z)
      const closedEndZ = k % 2 === 1 ? CORE_STAIR_MAX_Z + 0.06 : CORE_STAIR_MIN_Z - 0.06;
      const guardBays: number[] = isSpiralTopFloor
        ? [-3.2]
        : isTopFloor
          ? [(k - 1) % 2 === 0 ? -3.2 : 3.2]
          : [-3.2, 3.2];
      for (let gi = 0; gi < guardBays.length; gi++) {
        const bxPos = guardBays[gi];
        addIntBox(2.36, 0.08, 0.08, bxPos, railTopY, closedEndZ, mats.agedBrass);
        addIntBox(0.05, 0.96, 0.05, bxPos - 0.7, railY, closedEndZ, darkIronMat);
        addIntBox(0.05, 0.96, 0.05, bxPos + 0.7, railY, closedEndZ, darkIronMat);
        colliders.push(localBoxToWorldAABB(cx, cz, 0, bxPos, closedEndZ, 1.18, 0.06, fy + 1.25, fy));
      }
    }

    // Ground-floor straight-stair balustrades (Annexes only) + continuous vertical stairwell containment colliders
    {
      const wellLen = CORE_STAIR_MAX_Z - CORE_STAIR_MIN_Z;
      const wellMidZ = (CORE_STAIR_MIN_Z + CORE_STAIR_MAX_Z) * 0.5;
      const innerLen = CORE_STAIR_MAX_Z - CORE_ELEV_FRONT_Z;
      const innerMidZ = (CORE_ELEV_FRONT_Z + CORE_STAIR_MAX_Z) * 0.5;

      if (!isCenter) {
        const railY0 = F0 + 0.54;
        const railTopY0 = F0 + 1.06;
        addIntBox(0.08, 0.08, wellLen, -4.46, railTopY0, wellMidZ, mats.agedBrass);
        addIntBox(0.05, 0.96, 0.05, -4.46, railY0, CORE_STAIR_MIN_Z, darkIronMat);
        addIntBox(0.05, 0.96, 0.05, -4.46, railY0, wellMidZ, darkIronMat);
        addIntBox(0.05, 0.96, 0.05, -4.46, railY0, CORE_STAIR_MAX_Z, darkIronMat);
        addIntBox(0.08, 0.08, innerLen, -1.91, railTopY0, innerMidZ, mats.agedBrass);
        addIntBox(0.05, 0.96, 0.05, -1.91, railY0, CORE_ELEV_FRONT_Z + 0.06, darkIronMat);
        addIntBox(0.05, 0.96, 0.05, -1.91, railY0, innerMidZ, darkIronMat);
        addIntBox(0.05, 0.96, 0.05, -1.91, railY0, CORE_STAIR_MAX_Z, darkIronMat);
        // Guardrail closing North underside of Flight 0 at Ground Floor
        const northCloseZ = CORE_STAIR_MIN_Z - 0.06;
        addIntBox(2.36, 0.08, 0.08, -3.2, railTopY0, northCloseZ, mats.agedBrass);
        addIntBox(0.05, 0.96, 0.05, -3.9, railY0, northCloseZ, darkIronMat);
        addIntBox(0.05, 0.96, 0.05, -2.5, railY0, northCloseZ, darkIronMat);
        colliders.push(localBoxToWorldAABB(cx, cz, 0, -3.2, northCloseZ, 1.18, 0.06, F0 + 1.25, F0));
      }

      // Continuous vertical stairwell containment colliders for upper straight flights:
      // - Outer rails at x = ±4.46 (inner face ±4.41) eliminate mid-flight snap-in gaps between floors
      // - Inner rails at x = ±1.80 (outer face ±1.85) sit flush with elevator shaft sides (±1.85) so zero corner lip at z = -1.75
      // - On Center Spire, start at Floor 5 (Left bay) & Floor 6 (Right bay) above the 4-story spiral Grand Lobby!
      const leftBotY = isCenter ? floorYs[firstOfficeFloorIdx] : F0;
      const rightBotY = isCenter ? floorYs[firstOfficeFloorIdx + 1] : floorYs[1];
      const topFloorY = floorYs[numFloors - 1];
      const topBayUnusedIsLeft = (numFloors - 2) % 2 === 1;
      const leftTopY = topBayUnusedIsLeft ? topFloorY - 0.10 : topFloorY + 1.25;
      const rightTopY = topBayUnusedIsLeft ? topFloorY + 1.25 : topFloorY - 0.10;
      colliders.push(
        localBoxToWorldAABB(cx, cz, 0, -4.46, wellMidZ, 0.05, wellLen * 0.5, leftTopY, leftBotY),
        localBoxToWorldAABB(cx, cz, 0, 4.46, wellMidZ, 0.05, wellLen * 0.5, rightTopY, rightBotY),
        localBoxToWorldAABB(cx, cz, 0, -1.80, innerMidZ, 0.05, innerLen * 0.5, leftTopY, leftBotY),
        localBoxToWorldAABB(cx, cz, 0, 1.80, innerMidZ, 0.05, innerLen * 0.5, rightTopY, rightBotY)
      );
    }

    // Monumental 4-Story Art Deco Helical Spiral Staircase wrapping around the open birdcage elevator shaft (Center Spire)
    if (isCenter) {
      const spiralCenterX = 0;
      const spiralCenterZ = CORE_ELEV_CENTER_Z; // -3.40 m
      const spiralInnerR = 2.58; // cleanly clears all 4 elevator shaft corner columns (r = 2.53 m)
      const spiralOuterR = 4.48; // 1.90 m wide grand marble staircase
      const spiralStartAngle = Math.PI / 4; // +45° SE off South Foyer (clear of South elevator doorway!)
      const spiralTurns = 2.375; // 855° CCW sweep -> arrives due North (-90°, x = 0, z ∈ [-7.88, -5.98]) on Floor 5!
      const spiralTotalAngle = -spiralTurns * Math.PI * 2;
      const spiralDir = -1;

      spiralStairs.push({
        centerX: spiralCenterX,
        centerZ: spiralCenterZ,
        innerR: spiralInnerR,
        outerR: spiralOuterR,
        startAngle: spiralStartAngle,
        totalAngle: spiralTotalAngle,
        yLow: F0,
        yHigh: grandLobbyCeilY,
      });

      const spiralTmp = new THREE.Group();
      const spiralTmpGeos: THREE.BufferGeometry[] = [];
      const addSpiralBox = (
        bw: number,
        bh: number,
        bd: number,
        px: number,
        py: number,
        pz: number,
        mat: THREE.Material,
        ry = 0
      ) => {
        const g = new THREE.BoxGeometry(bw, bh, bd);
        spiralTmpGeos.push(g);
        const m = new THREE.Mesh(g, mat);
        m.position.set(px, py, pz);
        m.rotation.y = ry;
        spiralTmp.add(m);
      };
      const addSpiralSlopedSeg = (
        w: number,
        h: number,
        p0x: number,
        p0y: number,
        p0z: number,
        p1x: number,
        p1y: number,
        p1z: number,
        mat: THREE.Material,
        pad = 0.04
      ) => {
        const len = Math.hypot(p1x - p0x, p1y - p0y, p1z - p0z);
        const g = new THREE.BoxGeometry(w, h, len + pad);
        spiralTmpGeos.push(g);
        const m = new THREE.Mesh(g, mat);
        m.position.set((p0x + p1x) * 0.5, (p0y + p1y) * 0.5, (p0z + p1z) * 0.5);
        m.lookAt(p1x, p1y, p1z);
        spiralTmp.add(m);
      };

      const treadCount = 95; // 40 steps per full turn (9° per tread, 0.194 m riser)
      const absTotalAng = Math.abs(spiralTotalAngle);
      const stepAng = absTotalAng / treadCount;
      const treadLen = spiralOuterR - spiralInnerR; // 1.90 m
      const treadMidR = (spiralInnerR + spiralOuterR) * 0.5; // 3.53 m
      const treadThick = 0.16;
      const outerRailR = spiralOuterR - 0.06;
      const innerRailR = spiralInnerR + 0.06;
      const spandrelCutSteps = 11; // Lower ~99° grounded with Art Deco onyx/brass spandrel (clears head above 2.15 m!)

      for (let i = 0; i < treadCount; i++) {
        const th0 = spiralStartAngle + i * stepAng * spiralDir;
        const th1 = spiralStartAngle + (i + 1) * stepAng * spiralDir;
        const thMid = (th0 + th1) * 0.5;
        // Step tops span strictly between F0 and grandLobbyCeilY (zero coplanar overlap with Ground Floor or Floor 5!)
        const yPrev = THREE.MathUtils.lerp(F0, grandLobbyCeilY, i / (treadCount + 1));
        const yTop = THREE.MathUtils.lerp(F0, grandLobbyCeilY, (i + 1) / (treadCount + 1));
        const yNext = THREE.MathUtils.lerp(F0, grandLobbyCeilY, (i + 2) / (treadCount + 1));
        const chordW = spiralOuterR * stepAng * 1.16;

        // Carved Art Deco marble tread
        const tx = spiralCenterX + Math.cos(thMid) * treadMidR;
        const tz = spiralCenterZ + Math.sin(thMid) * treadMidR;
        addSpiralBox(treadLen, treadThick, chordW, tx, yTop - treadThick * 0.5, tz, mats.lobbyMarble, -thMid);

        // Gleaming polished brass leading-edge tread nosing strip
        const noseTh = th0 + 0.08 * stepAng * spiralDir;
        addSpiralBox(
          treadLen - 0.04,
          0.018,
          0.075,
          spiralCenterX + Math.cos(noseTh) * treadMidR,
          yTop + 0.009,
          spiralCenterZ + Math.sin(noseTh) * treadMidR,
          shinyColumnBrassMat,
          -noseTh
        );

        // Sculpted black-onyx & brass base spandrel grounding the lower ~100° steps solidly to the lobby floor
        if (i < spandrelCutSteps) {
          const spH = Math.max(0.08, yTop - treadThick - F0);
          if (spH > 0.09) {
            addSpiralBox(
              treadLen - 0.10,
              spH,
              chordW * 0.96,
              tx,
              F0 + spH * 0.5,
              tz,
              lobbyOnyxMat,
              -thMid
            );
            // Gleaming brass architectural accent band on outer spandrel fascia
            addSpiralBox(
              0.08,
              0.10,
              chordW * 0.98,
              spiralCenterX + Math.cos(thMid) * (spiralOuterR - 0.04),
              F0 + Math.min(spH * 0.5, 0.22),
              spiralCenterZ + Math.sin(thMid) * (spiralOuterR - 0.04),
              shinyColumnBrassMat,
              -thMid
            );
          }
        }

        // Continuous sweeping helical outer & inner stringer beams, balusters, chrome mid-rails & brass handrails
        const o0x = spiralCenterX + Math.cos(th0) * outerRailR;
        const o0z = spiralCenterZ + Math.sin(th0) * outerRailR;
        const o1x = spiralCenterX + Math.cos(th1) * outerRailR;
        const o1z = spiralCenterZ + Math.sin(th1) * outerRailR;
        const i0x = spiralCenterX + Math.cos(th0) * innerRailR;
        const i0z = spiralCenterZ + Math.sin(th0) * innerRailR;
        const i1x = spiralCenterX + Math.cos(th1) * innerRailR;
        const i1z = spiralCenterZ + Math.sin(th1) * innerRailR;

        // Outer & inner helical onyx stringer beams + brass lower fascia trim
        const oStr0x = spiralCenterX + Math.cos(th0) * (spiralOuterR + 0.02);
        const oStr0z = spiralCenterZ + Math.sin(th0) * (spiralOuterR + 0.02);
        const oStr1x = spiralCenterX + Math.cos(th1) * (spiralOuterR + 0.02);
        const oStr1z = spiralCenterZ + Math.sin(th1) * (spiralOuterR + 0.02);
        addSpiralSlopedSeg(0.11, 0.34, oStr0x, yPrev - 0.06, oStr0z, oStr1x, yTop - 0.06, oStr1z, lobbyOnyxMat, 0.06);
        addSpiralSlopedSeg(0.14, 0.08, oStr0x, yPrev - 0.23, oStr0z, oStr1x, yTop - 0.23, oStr1z, shinyColumnBrassMat, 0.06);

        const iStr0x = spiralCenterX + Math.cos(th0) * (spiralInnerR - 0.02);
        const iStr0z = spiralCenterZ + Math.sin(th0) * (spiralInnerR - 0.02);
        const iStr1x = spiralCenterX + Math.cos(th1) * (spiralInnerR - 0.02);
        const iStr1z = spiralCenterZ + Math.sin(th1) * (spiralInnerR - 0.02);
        addSpiralSlopedSeg(0.10, 0.30, iStr0x, yPrev - 0.06, iStr0z, iStr1x, yTop - 0.06, iStr1z, lobbyOnyxMat, 0.06);
        addSpiralSlopedSeg(0.13, 0.07, iStr0x, yPrev - 0.21, iStr0z, iStr1x, yTop - 0.21, iStr1z, shinyColumnBrassMat, 0.06);

        // Alternating chrome & dark-iron Art Deco vertical balusters
        const postMat = i % 3 === 0 ? shinyColumnChromeMat : darkIronMat;
        const postW = i % 3 === 0 ? 0.055 : 0.042;
        addSpiralBox(
          postW,
          1.02,
          postW,
          spiralCenterX + Math.cos(thMid) * outerRailR,
          yTop + 0.51,
          spiralCenterZ + Math.sin(thMid) * outerRailR,
          postMat,
          -thMid
        );
        if (i % 2 === 0) {
          addSpiralBox(
            postW,
            1.02,
            postW,
            spiralCenterX + Math.cos(thMid) * innerRailR,
            yTop + 0.51,
            spiralCenterZ + Math.sin(thMid) * innerRailR,
            postMat,
            -thMid
          );
        }

        // Continuous sweeping polished brass handrails + Art Deco chrome speed-line mid-rails
        addSpiralSlopedSeg(0.085, 0.075, o0x, yTop + 1.02, o0z, o1x, yNext + 1.02, o1z, shinyColumnBrassMat, 0.05);
        addSpiralSlopedSeg(0.045, 0.045, o0x, yTop + 0.54, o0z, o1x, yNext + 0.54, o1z, shinyColumnChromeMat, 0.05);
        addSpiralSlopedSeg(0.075, 0.07, i0x, yTop + 1.02, i0z, i1x, yNext + 1.02, i1z, shinyColumnBrassMat, 0.05);
        addSpiralSlopedSeg(0.04, 0.04, i0x, yTop + 0.54, i0z, i1x, yNext + 0.54, i1z, shinyColumnChromeMat, 0.05);
      }

      // Twin Grand Art Deco Onyx, Brass & Glowing Crystal Newel Pedestals flanking the SE Ground Floor spiral entry
      for (const [nr, nw] of [
        [spiralOuterR, 0.34],
        [spiralInnerR, 0.26],
      ] as Array<[number, number]>) {
        const nx = spiralCenterX + Math.cos(spiralStartAngle) * nr;
        const nz = spiralCenterZ + Math.sin(spiralStartAngle) * nr;
        addSpiralBox(nw, 1.18, nw, nx, F0 + 0.59, nz, lobbyOnyxMat, -spiralStartAngle);
        addSpiralBox(nw + 0.08, 0.10, nw + 0.08, nx, F0 + 1.22, nz, shinyColumnBrassMat, -spiralStartAngle);
        addSpiralBox(nw * 0.56, 0.32, nw * 0.56, nx, F0 + 1.43, nz, mats.chandelierCrystal, -spiralStartAngle);
        addSpiralBox(nw * 0.64, 0.06, nw * 0.64, nx, F0 + 1.62, nz, shinyColumnBrassMat, -spiralStartAngle);
      }

      // Smooth tangential OBB guardrail colliders along outer & inner spiral rails (57 segments @ 15° each)
      const colSegCount = 57;
      const colSegAng = absTotalAng / colSegCount;
      const spandrelEndAng = spandrelCutSteps * stepAng;
      for (let si = 0; si < colSegCount; si++) {
        const s0 = si * colSegAng;
        const s1 = (si + 1) * colSegAng;
        const thMid = spiralStartAngle + (s0 + s1) * 0.5 * spiralDir;
        const y0 = THREE.MathUtils.lerp(F0, grandLobbyCeilY, s0 / absTotalAng);
        const y1 = THREE.MathUtils.lerp(F0, grandLobbyCeilY, s1 / absTotalAng);
        const isSpandrel = s0 < spandrelEndAng;

        const outColR = spiralOuterR + 0.04;
        const outChordHalf = outColR * colSegAng * 0.5 + 0.04;
        colliders.push(
          localRotatedBoxToWorldOBB(
            cx + spiralCenterX + Math.cos(thMid) * outColR,
            cz + spiralCenterZ + Math.sin(thMid) * outColR,
            -thMid,
            0,
            0,
            0.07,
            outChordHalf,
            y1 + 1.35,
            isSpandrel ? F0 : y0 - 0.16
          )
        );

        const inColR = spiralInnerR - 0.04;
        const inChordHalf = inColR * colSegAng * 0.5 + 0.04;
        colliders.push(
          localRotatedBoxToWorldOBB(
            cx + spiralCenterX + Math.cos(thMid) * inColR,
            cz + spiralCenterZ + Math.sin(thMid) * inColR,
            -thMid,
            0,
            0,
            0.07,
            inChordHalf,
            y1 + 1.35,
            isSpandrel ? F0 : y0 - 0.16
          )
        );
      }
      // Radial spandrel end-cap OBB closing the low-headroom under-stair pocket at s = ~99°
      {
        const endTh = spiralStartAngle + spandrelEndAng * spiralDir;
        const endY = THREE.MathUtils.lerp(F0, grandLobbyCeilY, spandrelEndAng / absTotalAng);
        colliders.push(
          localRotatedBoxToWorldOBB(
            cx + spiralCenterX + Math.cos(endTh) * treadMidR,
            cz + spiralCenterZ + Math.sin(endTh) * treadMidR,
            -endTh,
            0,
            0,
            treadLen * 0.5,
            0.12,
            endY - 0.12,
            F0
          )
        );
      }

      // Watertight rotated shadow casters along the helical spiral ribbon (24 coarse chords for crisp chandelier shadows)
      const shadowSegCount = 24;
      const shadowSegAng = absTotalAng / shadowSegCount;
      for (let si = 0; si < shadowSegCount; si++) {
        const sMid = (si + 0.5) * shadowSegAng;
        const thMid = spiralStartAngle + sMid * spiralDir;
        const sy = THREE.MathUtils.lerp(F0, grandLobbyCeilY, sMid / absTotalAng);
        const isSpandrel = sMid < spandrelEndAng;
        const casterH = isSpandrel ? Math.max(0.26, sy - F0) : 0.24;
        const casterMidY = isSpandrel ? F0 + casterH * 0.5 : sy - 0.12;
        pushStaticBoxCaster(
          interiorCasters,
          cx,
          cz,
          0,
          spiralCenterX + Math.cos(thMid) * treadMidR,
          casterMidY,
          spiralCenterZ + Math.sin(thMid) * treadMidR,
          treadLen,
          casterH,
          treadMidR * shadowSegAng * 1.12,
          0,
          -thMid,
          0
        );
      }

      const bakedSpiral = bakeGroupToParts(spiralTmp, (g) => g);
      for (let i = 0; i < spiralTmpGeos.length; i++) spiralTmpGeos[i].dispose();
      for (let i = 0; i < bakedSpiral.length; i++) {
        const sm = new THREE.Mesh(bakedSpiral[i].geo, bakedSpiral[i].mat);
        sm.receiveShadow = true;
        hotelInteriorGroup.add(sm);
      }
    }

    // Alternating Open Art Deco Staircases connecting every office floor (Floors 5..36 on Center, Floors 1..19 on Annexes)
    const firstStraightStairIdx = isCenter ? firstOfficeFloorIdx : 0;
    for (let k = firstStraightStairIdx; k < numFloors - 1; k++) {
      const yLow = floorYs[k];
      const yHigh = floorYs[k + 1];
      const isLeft = k % 2 === 0;
      const sxMin = isLeft ? CORE_LEFT_STAIR_MIN_X : CORE_RIGHT_STAIR_MIN_X;
      const sxMax = isLeft ? CORE_LEFT_STAIR_MAX_X : CORE_RIGHT_STAIR_MAX_X;
      const sxMid = (sxMin + sxMax) * 0.5;
      const stairW = sxMax - sxMin; // 2.30 m
      const dir: 1 | -1 = isLeft ? -1 : 1; // Left climbs South(+2.2) -> North(-4.6); Right climbs North(-4.6) -> South(+2.2)

      stairs.push({
        minX: sxMin,
        maxX: sxMax,
        minZ: CORE_STAIR_MIN_Z,
        maxZ: CORE_STAIR_MAX_Z,
        axis: 'z',
        dir,
        yLow,
        yHigh,
      });

      const numSteps = k === 0 ? 22 : 18;
      const runLen = CORE_STAIR_MAX_Z - CORE_STAIR_MIN_Z;
      const stepD = runLen / numSteps;
      const stepH = (yHigh - yLow) / numSteps;
      for (let s = 0; s < numSteps; s++) {
        const frac = (s + 0.5) / numSteps;
        const sz = dir === -1 ? CORE_STAIR_MAX_Z - frac * runLen : CORE_STAIR_MIN_Z + frac * runLen;
        const sy = yLow + (s + 0.5) * stepH;
        addIntBox(stairW, stepH * 0.95, stepD + 0.04, sxMid, sy, sz, mats.lobbyMarble, 12);
      }
    }

    // -----------------------------------------------------------------------
    // 6. CENTRAL ART DECO OPEN BIRDCAGE ELEVATOR (EXACT SHADOW & PHYSICS MATCH)
    // -----------------------------------------------------------------------
    const elevH = elevCeilY - F0;
    const shaftPitOuter = new THREE.Mesh(new THREE.BoxGeometry(3.26, 0.018, 3.20), darkIronMat);
    shaftPitOuter.position.set(0, F0 + 0.041, CORE_ELEV_CENTER_Z);
    const shaftPitInner = new THREE.Mesh(new THREE.BoxGeometry(2.96, 0.008, 2.86), elevPitMat);
    shaftPitInner.position.set(0, F0 + 0.051, CORE_ELEV_CENTER_Z);
    hotelInteriorGroup.add(shaftPitOuter, shaftPitInner);

    // 4 Corner steel elevator shaft columns & brass guide rails
    for (const sx of [HOTEL_ELEV_MIN_X, HOTEL_ELEV_MAX_X]) {
      for (const sz of [CORE_ELEV_BACK_Z, CORE_ELEV_FRONT_Z]) {
        addIntBox(0.16, elevH, 0.16, sx, F0 + elevH * 0.5, sz, darkIronMat);
        pushStaticBoxCaster(interiorCasters, cx, cz, 0, sx, F0 + elevH * 0.5, sz, 0.16, elevH, 0.16);
      }
      addIntBox(0.08, elevH, 0.12, sx * 0.94, F0 + elevH * 0.5, CORE_ELEV_CENTER_Z, mats.agedBrass);
    }
    // Shaft floor ring headers & open side guardrails
    for (let k = 0; k < numFloors; k++) {
      const fy = floorYs[k];
      addIntBox(3.40, 0.22, 0.18, 0, fy + 2.94, CORE_ELEV_FRONT_Z, mats.agedBrass);
      addIntBox(3.40, 0.16, 0.16, 0, fy + 2.90, CORE_ELEV_BACK_Z, darkIronMat);
      addIntBox(0.16, 0.14, 3.24, HOTEL_ELEV_MIN_X, fy + 2.86, CORE_ELEV_CENTER_Z, darkIronMat);
      addIntBox(0.16, 0.14, 3.24, HOTEL_ELEV_MAX_X, fy + 2.86, CORE_ELEV_CENTER_Z, darkIronMat);
      for (const sideX of [HOTEL_ELEV_MIN_X, HOTEL_ELEV_MAX_X]) {
        addIntBox(0.05, 0.06, 3.12, sideX, fy + 1.05, CORE_ELEV_CENTER_Z, mats.agedBrass);
      }
      addIntBox(3.18, 0.06, 0.05, 0, fy + 1.05, CORE_ELEV_BACK_Z, mats.agedBrass);
    }
    // Top sheave machinery beam
    const sheaveMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.68, 0.24, 14), darkIronMat);
    sheaveMesh.rotation.z = Math.PI / 2;
    sheaveMesh.position.set(0, elevCeilY - 0.75, CORE_ELEV_CENTER_Z);
    hotelInteriorGroup.add(sheaveMesh);
    addIntBox(3.5, 0.24, 3.4, 0, elevCeilY - 0.22, CORE_ELEV_CENTER_Z, darkIronMat);
    pushStaticBoxCaster(interiorCasters, cx, cz, 0, 0, elevCeilY - 0.22, CORE_ELEV_CENTER_Z, 3.5, 0.24, 3.4);

    // Shaft perimeter colliders (West, East, Back — open on South front via dynamic gates)
    colliders.push(
      localBoxToWorldAABB(cx, cz, 0, HOTEL_ELEV_MIN_X - 0.06, CORE_ELEV_CENTER_Z, 0.14, 1.65, elevCeilY, F0),
      localBoxToWorldAABB(cx, cz, 0, HOTEL_ELEV_MAX_X + 0.06, CORE_ELEV_CENTER_Z, 0.14, 1.65, elevCeilY, F0),
      localBoxToWorldAABB(cx, cz, 0, 0, CORE_ELEV_BACK_Z - 0.06, 1.72, 0.14, elevCeilY, F0)
    );

    // Express elevator stops ONLY at Lobby (Floor 1), Lower Bridge (Floor 6), Upper Bridge (Floor 19),
    // and Top Floor (Floor 36 Observation Deck on Center; Floor 19 is already Top Floor on Annexes).
    const elevStopIndices: number[] = isCenter
      ? [0, CHATSWORTH_SKYBRIDGE_FLOOR_IDX, CHATSWORTH_UPPER_SKYBRIDGE_FLOOR_IDX, CHATSWORTH_OBS_FLOOR_IDX]
      : [0, CHATSWORTH_SKYBRIDGE_FLOOR_IDX, CHATSWORTH_UPPER_SKYBRIDGE_FLOOR_IDX];
    const elevStopSet = new Set<number>(elevStopIndices);
    const elevStopYs: number[] = elevStopIndices.map((idx) => floorYs[idx]);

    // Bi-parting folding metal lattice floor doors & dynamic gate colliders on served express stops
    // (permanent closed lattice gates & static safety colliders on non-stop intermediate office floors!)
    const floorDoorGroups: THREE.Group[] = [];
    const floorGateColliders: CollisionBox[] = [];
    for (let k = 0; k < numFloors; k++) {
      const fy = floorYs[k];
      const gateCol = localBoxToWorldAABB(
        cx,
        cz,
        0,
        0,
        CORE_ELEV_FRONT_Z + 0.04,
        1.48,
        0.14,
        fy + 2.85,
        fy
      );
      colliders.push(gateCol);

      // Inside the 4-story spiral Grand Lobby (k = 1..3 on Center Spire), keep the South shaft face open
      // with sleek Art Deco brass birdcage cross-bars instead of floating closed floor doors!
      if (isCenter && k >= 1 && k < firstOfficeFloorIdx) {
        addIntBox(3.18, 0.06, 0.05, 0, fy + 1.05, CORE_ELEV_FRONT_Z, shinyColumnBrassMat);
        addIntBox(3.18, 0.06, 0.05, 0, fy + 2.00, CORE_ELEV_FRONT_Z, shinyColumnBrassMat);
        continue;
      }

      const doorGrp = createBiPartingElevatorDoorGroup(false);
      doorGrp.position.set(0, fy + 0.04, CORE_ELEV_FRONT_Z + 0.04);
      hotelInteriorGroup.add(doorGrp);

      if (elevStopSet.has(k)) {
        floorDoorGroups.push(doorGrp);
        floorGateColliders.push(gateCol);
      }
    }

    // Animated Open Art Deco Birdcage Elevator Cab
    const cabGroup = new THREE.Group();
    cabGroup.position.set(0, F0, CORE_ELEV_CENTER_Z);
    const cabFloor = new THREE.Mesh(new THREE.BoxGeometry(3.04, 0.065, 2.98), mats.mahoganyWood);
    cabFloor.position.set(0, 0.098, 0);
    cabFloor.receiveShadow = true;
    const cabRug = new THREE.Mesh(new THREE.BoxGeometry(2.44, 0.018, 2.36), mats.hotelCarpet);
    cabRug.position.set(0, 0.140, 0);
    cabRug.receiveShadow = true;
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

    const cabW = 3.0;
    const cabD = 2.94;
    const cabTmp = new THREE.Group();
    const cabTmpGeos: THREE.BufferGeometry[] = [];
    const addCabBox = (bw: number, bh: number, bd: number, px: number, py: number, pz: number, mat: THREE.Material) => {
      const g = new THREE.BoxGeometry(bw, bh, bd);
      cabTmpGeos.push(g);
      const m = new THREE.Mesh(g, mat);
      m.position.set(px, py, pz);
      cabTmp.add(m);
    };
    for (const cxP of [-cabW * 0.48, cabW * 0.48]) {
      for (const czP of [-cabD * 0.48, cabD * 0.48]) {
        addCabBox(0.11, 2.85, 0.11, cxP, 1.555, czP, mats.agedBrass);
      }
    }
    addCabBox(cabW - 0.10, 0.10, 0.12, 0, 2.84, cabD * 0.48, mats.agedBrass);
    addCabBox(0.14, 2.72, 0.12, -1.36, 1.49, cabD * 0.48, mats.agedBrass);
    addCabBox(0.14, 2.72, 0.12, 1.36, 1.49, cabD * 0.48, mats.agedBrass);
    addCabBox(0.08, 0.92, cabD - 0.12, -cabW * 0.48, 0.59, 0, mats.mahoganyWood);
    addCabBox(0.08, 0.92, cabD - 0.12, cabW * 0.48, 0.59, 0, mats.mahoganyWood);
    addCabBox(cabW - 0.12, 0.92, 0.08, 0, 0.59, -cabD * 0.48, mats.mahoganyWood);
    addCabBox(0.12, 0.07, cabD - 0.08, -cabW * 0.46, 1.07, 0, stainlessMat);
    addCabBox(0.12, 0.07, cabD - 0.08, cabW * 0.46, 1.07, 0, stainlessMat);
    addCabBox(cabW - 0.08, 0.07, 0.12, 0, 1.07, -cabD * 0.46, stainlessMat);
    for (let zBar = -1.1; zBar <= 1.15; zBar += 0.36) {
      addCabBox(0.032, 1.78, 0.032, -cabW * 0.48, 1.99, zBar, darkIronMat);
      addCabBox(0.032, 1.78, 0.032, cabW * 0.48, 1.99, zBar, darkIronMat);
    }
    for (let xBar = -1.1; xBar <= 1.15; xBar += 0.36) {
      addCabBox(0.032, 1.78, 0.032, xBar, 1.99, -cabD * 0.48, darkIronMat);
    }
    addCabBox(0.18, 0.48, 0.24, -1.26, 1.28, 1.05, mats.agedBrass);

    const bakedCab = bakeGroupToParts(cabTmp, (g) => g);
    for (let i = 0; i < cabTmpGeos.length; i++) cabTmpGeos[i].dispose();
    for (let i = 0; i < bakedCab.length; i++) {
      const m = new THREE.Mesh(bakedCab[i].geo, bakedCab[i].mat);
      m.receiveShadow = true;
      cabGroup.add(m);
    }

    const cabDoorGroup = createBiPartingElevatorDoorGroup(true);
    cabDoorGroup.position.set(0, 0.131, cabD * 0.48);
    cabGroup.add(cabDoorGroup);
    hotelInteriorGroup.add(cabGroup);

    const cableMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 1.0, 6), darkIronMat);
    cableMesh.position.set(0, elevCeilY * 0.5, CORE_ELEV_CENTER_Z);
    const counterweightMesh = new THREE.Mesh(new THREE.BoxGeometry(1.4, 2.2, 0.22), darkIronMat);
    counterweightMesh.position.set(0, elevCeilY - 3.5, CORE_ELEV_BACK_Z + 0.16);
    hotelInteriorGroup.add(cableMesh, counterweightMesh);

    const cabFrontCollider = localBoxToWorldAABB(
      cx,
      cz,
      0,
      0,
      CORE_ELEV_FRONT_Z - 0.14,
      1.48,
      0.14,
      F0 + 2.85,
      F0
    );
    colliders.push(cabFrontCollider);

    // -----------------------------------------------------------------------
    // 7. SHINY 4-STORY GRAND LOBBY COLUMNS, ART DECO ART, REGINALD CHATSWORTH PORTRAIT & OFFICES
    // -----------------------------------------------------------------------
    const colRing = isCenter ? 8.6 : 7.4;
    const colPositions: Array<[number, number]> = [
      [-colRing, -colRing],
      [colRing, -colRing],
      [-colRing, colRing],
      [colRing, colRing],
      [-colRing, -1.4],
      [colRing, -1.4],
    ];
    const colTopY = enclosedTopY - 0.26;
    const officeColBotY = isCenter ? grandLobbyCeilY : F0;
    const colTotalH = colTopY - officeColBotY;
    const colCylGeo = new THREE.CylinderGeometry(0.36, 0.40, colTotalH, 10);
    const colBaseGeo = new THREE.BoxGeometry(0.96, 0.42, 0.96);
    for (let ci = 0; ci < colPositions.length; ci++) {
      const [px, pz] = colPositions[ci];
      const shaft = new THREE.Mesh(colCylGeo, creamStoneMat);
      shaft.position.set(px, officeColBotY + colTotalH * 0.5, pz);
      shaft.receiveShadow = true;
      hotelInteriorGroup.add(shaft);
      if (!isCenter) {
        const base = new THREE.Mesh(colBaseGeo, darkGraniteMat);
        base.position.set(px, F0 + 0.21, pz);
        hotelInteriorGroup.add(base);
      }

      colliders.push(localBoxToWorldAABB(cx, cz, 0, px, pz, 0.46, 0.46, colTopY, officeColBotY));
      pushStaticPrismCaster(
        interiorCasters,
        colOccluder,
        cx,
        cz,
        0,
        px,
        officeColBotY + colTotalH * 0.5,
        pz,
        1.0,
        colTotalH
      );
    }

    if (isCenter) {
      // =====================================================================
      // GRAND 4-STORY ART DECO LOBBY (FLOORS 1–4, y = 0.18..18.78 m)
      // Shiny fluted chrome & brass colonnade, coffered ceiling, multi-tier
      // chandeliers, gilded Art Deco wall reliefs & murals, floor starburst
      // medallion, and monumental portrait of Reginald Chatsworth behind elevator!
      // =====================================================================
      const lobbyDecoTmp = new THREE.Group();
      const lobbyDecoGeos: THREE.BufferGeometry[] = [];
      const addLobbyBox = (
        bw: number,
        bh: number,
        bd: number,
        px: number,
        py: number,
        pz: number,
        mat: THREE.Material,
        rx = 0,
        ry = 0,
        rz = 0
      ) => {
        const g = new THREE.BoxGeometry(bw, bh, bd);
        lobbyDecoGeos.push(g);
        const m = new THREE.Mesh(g, mat);
        m.position.set(px, py, pz);
        m.rotation.set(rx, ry, rz);
        lobbyDecoTmp.add(m);
      };
      const addLobbyCyl = (
        rt: number,
        rb: number,
        h: number,
        seg: number,
        px: number,
        py: number,
        pz: number,
        mat: THREE.Material,
        rx = 0,
        ry = 0,
        rz = 0
      ) => {
        const g = new THREE.CylinderGeometry(rt, rb, h, seg);
        lobbyDecoGeos.push(g);
        const m = new THREE.Mesh(g, mat);
        m.position.set(px, py, pz);
        m.rotation.set(rx, ry, rz);
        lobbyDecoTmp.add(m);
      };

      const lobbyCeilUnderY = grandLobbyCeilY - 0.24; // 18.54 m (underside of Floor 5 slab)

      // 1. 10 Monumental Shiny Fluted Chrome & Polished Brass 4-Story Columns
      const lobbyColCoords: Array<[number, number]> = [
        [-8.6, -12.4],
        [8.6, -12.4],
        [-8.6, -8.6],
        [8.6, -8.6],
        [-8.6, -1.4],
        [8.6, -1.4],
        [-8.6, 8.6],
        [8.6, 8.6],
        [-8.6, 12.4],
        [8.6, 12.4],
      ];
      const lobbyShaftBotY = F0 + 1.68;
      const lobbyShaftTopY = lobbyCeilUnderY - 1.18;
      const lobbyShaftH = lobbyShaftTopY - lobbyShaftBotY;
      const lobbyShaftMidY = lobbyShaftBotY + lobbyShaftH * 0.5;

      for (let ci = 0; ci < lobbyColCoords.length; ci++) {
        const [px, pz] = lobbyColCoords[ci];
        // Stepped black-onyx & gleaming brass Art Deco plinth base
        addLobbyBox(1.38, 0.85, 1.38, px, F0 + 0.425, pz, lobbyOnyxMat);
        addLobbyBox(1.18, 0.70, 1.18, px, F0 + 1.20, pz, lobbyOnyxMat);
        addLobbyBox(1.26, 0.14, 1.26, px, F0 + 1.62, pz, shinyColumnBrassMat);
        // Mirror-shiny chrome 16-sided fluted shaft rising 4 full stories
        addLobbyCyl(0.45, 0.48, lobbyShaftH, 16, px, lobbyShaftMidY, pz, shinyColumnChromeMat);
        // 8 Vertical gleaming brass Art Deco fluting ribs
        for (let fi = 0; fi < 8; fi++) {
          const ang = (fi / 8) * Math.PI * 2;
          addLobbyBox(
            0.075,
            lobbyShaftH,
            0.075,
            px + Math.sin(ang) * 0.46,
            lobbyShaftMidY,
            pz + Math.cos(ang) * 0.46,
            shinyColumnBrassMat,
            0,
            ang,
            0
          );
        }
        // 3 Gleaming brass decorative collar bands dividing the 4-story shaft
        for (const ringY of [6.1, 11.2, 15.6]) {
          addLobbyCyl(0.55, 0.55, 0.20, 16, px, ringY, pz, shinyColumnBrassMat);
          addLobbyCyl(0.51, 0.51, 0.34, 16, px, ringY, pz, lobbyOnyxMat);
        }
        // Flared stepped Art Deco gilded brass lotus capital meeting the coffered ceiling
        addLobbyBox(1.16, 0.36, 1.16, px, lobbyShaftTopY + 0.18, pz, shinyColumnBrassMat);
        addLobbyBox(1.44, 0.42, 1.44, px, lobbyShaftTopY + 0.57, pz, lobbyOnyxMat);
        addLobbyBox(1.68, 0.40, 1.68, px, lobbyShaftTopY + 0.98, pz, shinyColumnBrassMat);

        colliders.push(localBoxToWorldAABB(cx, cz, 0, px, pz, 0.66, 0.66, grandLobbyCeilY, F0));
        pushStaticPrismCaster(
          interiorCasters,
          colOccluder,
          cx,
          cz,
          0,
          px,
          F0 + (grandLobbyCeilY - F0) * 0.5,
          pz,
          1.25,
          grandLobbyCeilY - F0
        );
      }

      // 2. Inlaid Art Deco Starburst Compass Medallion on South Foyer Marble Floor
      const medZ = 10.2;
      addLobbyCyl(3.32, 3.32, 0.007, 24, 0, F0 + 0.0035, medZ, shinyColumnBrassMat);
      addLobbyCyl(3.12, 3.12, 0.010, 16, 0, F0 + 0.005, medZ, lobbyOnyxMat);
      for (let ri = 0; ri < 8; ri++) {
        const ang = (ri / 8) * Math.PI;
        addLobbyBox(5.7, 0.012, ri % 2 === 0 ? 0.24 : 0.14, 0, F0 + 0.008, medZ, shinyColumnBrassMat, 0, ang, 0);
      }
      addLobbyCyl(1.12, 1.12, 0.016, 16, 0, F0 + 0.008, medZ, mats.lobbyMarble);
      addLobbyCyl(0.56, 0.56, 0.020, 12, 0, F0 + 0.010, medZ, shinyColumnBrassMat);

      // 3. Black-Onyx & Brass Dado Wainscoting + Speed-Line Pilasters on All 4 Soaring Walls
      const dadoH = 2.20;
      const dadoMidY = F0 + dadoH * 0.5;
      const wallFace = lobbyHalf; // 16.44 m
      const dadoOff = wallFace - 0.06;
      // North wall dado
      addLobbyBox(wallFace * 2 - 0.12, dadoH, 0.10, 0, dadoMidY, -dadoOff, lobbyOnyxMat);
      addLobbyBox(wallFace * 2 - 0.10, 0.14, 0.14, 0, F0 + dadoH + 0.07, -dadoOff, shinyColumnBrassMat);
      // South wall dado (split cleanly around South entrance doorway [-3.05, +3.05])
      const sDadoLen = wallFace - 3.05;
      const sDadoCtr = 3.05 + sDadoLen * 0.5;
      for (const sx of [-1, 1]) {
        addLobbyBox(sDadoLen, dadoH, 0.10, sx * sDadoCtr, dadoMidY, dadoOff, lobbyOnyxMat);
        addLobbyBox(sDadoLen, 0.14, 0.14, sx * sDadoCtr, F0 + dadoH + 0.07, dadoOff, shinyColumnBrassMat);
      }
      // West & East wall dados
      for (const sx of [-1, 1]) {
        addLobbyBox(0.10, dadoH, wallFace * 2 - 0.24, sx * dadoOff, dadoMidY, 0, lobbyOnyxMat);
        addLobbyBox(0.14, 0.14, wallFace * 2 - 0.20, sx * dadoOff, F0 + dadoH + 0.07, 0, shinyColumnBrassMat);
      }
      // Full-height gleaming chrome & brass Art Deco speed-line wall pilasters (y = 2.4..18.54 m)
      const pilBotY = F0 + dadoH + 0.14;
      const pilH = lobbyCeilUnderY - pilBotY;
      const pilMidY = pilBotY + pilH * 0.5;
      for (const off of [-12.2, -8.6, -4.4, 4.4, 8.6, 12.2]) {
        for (const sz of [-1, 1]) {
          addLobbyBox(0.46, pilH, 0.18, off, pilMidY, sz * (wallFace - 0.10), shinyColumnChromeMat);
          addLobbyBox(0.14, pilH, 0.24, off, pilMidY, sz * (wallFace - 0.12), shinyColumnBrassMat);
        }
      }
      for (const off of [-12.4, -8.6, -1.4, 1.4, 8.6, 12.4]) {
        for (const sx of [-1, 1]) {
          addLobbyBox(0.18, pilH, 0.46, sx * (wallFace - 0.10), pilMidY, off, shinyColumnChromeMat);
          addLobbyBox(0.24, pilH, 0.14, sx * (wallFace - 0.12), pilMidY, off, shinyColumnBrassMat);
        }
      }
      // Continuous upper gilded Art Deco frieze band beneath the 4-story coffered ceiling
      addLobbyBox(wallFace * 2 - 0.10, 0.42, 0.18, 0, lobbyCeilUnderY - 0.26, -(wallFace - 0.10), shinyColumnBrassMat);
      addLobbyBox(wallFace * 2 - 0.10, 0.42, 0.18, 0, lobbyCeilUnderY - 0.26, wallFace - 0.10, shinyColumnBrassMat);
      addLobbyBox(0.18, 0.42, wallFace * 2 - 0.28, -(wallFace - 0.10), lobbyCeilUnderY - 0.26, 0, shinyColumnBrassMat);
      addLobbyBox(0.18, 0.42, wallFace * 2 - 0.28, wallFace - 0.10, lobbyCeilUnderY - 0.26, 0, shinyColumnBrassMat);

      // 4. 4 Giant Framed Gilded Art Deco Relief Murals on East & West Soaring Walls
      const muralGeo = new THREE.PlaneGeometry(4.9, 7.7);
      for (const sx of [-1, 1]) {
        for (const mz of [-5.2, 5.2]) {
          const mx = sx * (wallFace - 0.14);
          // Stepped dark-onyx & mirror-brass Deco frame
          addLobbyBox(0.16, 8.2, 5.4, mx, 7.6, mz, lobbyOnyxMat);
          addLobbyBox(0.20, 0.26, 5.6, mx - sx * 0.03, 11.75, mz, shinyColumnBrassMat);
          addLobbyBox(0.20, 0.26, 5.6, mx - sx * 0.03, 3.45, mz, shinyColumnBrassMat);
          addLobbyBox(0.20, 8.4, 0.26, mx - sx * 0.03, 7.6, mz - 2.68, shinyColumnBrassMat);
          addLobbyBox(0.20, 8.4, 0.26, mx - sx * 0.03, 7.6, mz + 2.68, shinyColumnBrassMat);
          // Stepped Art Deco crown crest above each mural
          addLobbyBox(0.18, 0.55, 3.2, mx - sx * 0.02, 12.15, mz, shinyColumnBrassMat);
          addLobbyBox(0.18, 0.45, 1.6, mx - sx * 0.02, 12.62, mz, shinyColumnChromeMat);
          // Gilded mural canvas plane cleanly proud of backing (zero Z-fighting)
          const muralMesh = new THREE.Mesh(muralGeo, decoMuralMat);
          muralMesh.position.set(mx - sx * 0.10, 7.6, mz);
          muralMesh.rotation.y = sx > 0 ? -Math.PI / 2 : Math.PI / 2;
          hotelInteriorGroup.add(muralMesh);
        }
      }

      // 5. Grand Gilded Art Deco Sunburst Fan Arch Above South Entrance Doorway (z = +wallFace)
      const southArtZ = wallFace - 0.14;
      addLobbyBox(7.2, 0.32, 0.22, 0, 5.65, southArtZ, shinyColumnBrassMat);
      addLobbyBox(6.8, 4.4, 0.12, 0, 8.0, southArtZ + 0.04, lobbyOnyxMat);
      for (let ri = -4; ri <= 4; ri++) {
        const ang = ri * 0.18;
        const rayLen = 4.6 - Math.abs(ri) * 0.35;
        addLobbyBox(
          0.18,
          rayLen,
          0.18,
          Math.sin(ang) * (rayLen * 0.5),
          6.0 + Math.cos(ang) * (rayLen * 0.5),
          southArtZ - 0.04,
          ri % 2 === 0 ? shinyColumnBrassMat : shinyColumnChromeMat,
          0,
          0,
          -ang
        );
      }
      addLobbyCyl(1.1, 1.1, 0.22, 16, 0, 6.0, southArtZ - 0.06, shinyColumnBrassMat, Math.PI / 2, 0, 0);

      // 6. Monumental Framed Oil Painting of Reginald Chatsworth on North Wall Behind the Elevator!
      const portZ = -(wallFace - 0.14); // -16.30 m (cleanly proud of North wall at -16.44 m)
      const portCtrY = 6.55; // Spans y = 3.05..10.05 m (visible over/behind open birdcage elevator & up close!)
      const portW = 5.6;
      const portH = 7.0;
      // Heavy stepped mahogany, black-onyx & mirror-brass museum frame
      addLobbyBox(portW + 0.72, portH + 0.72, 0.18, 0, portCtrY, portZ, lobbyOnyxMat);
      addLobbyBox(portW + 0.92, 0.34, 0.28, 0, portCtrY + portH * 0.5 + 0.24, portZ + 0.05, shinyColumnBrassMat);
      addLobbyBox(portW + 0.92, 0.34, 0.28, 0, portCtrY - portH * 0.5 - 0.24, portZ + 0.05, shinyColumnBrassMat);
      addLobbyBox(0.34, portH + 0.82, 0.28, -(portW * 0.5 + 0.24), portCtrY, portZ + 0.05, shinyColumnBrassMat);
      addLobbyBox(0.34, portH + 0.82, 0.28, portW * 0.5 + 0.24, portCtrY, portZ + 0.05, shinyColumnBrassMat);
      // Radiating Art Deco gilded sunburst crest crowning the portrait frame
      for (let ri = -3; ri <= 3; ri++) {
        const ang = ri * 0.22;
        const rLen = 1.65 - Math.abs(ri) * 0.18;
        addLobbyBox(
          0.16,
          rLen,
          0.18,
          Math.sin(ang) * (rLen * 0.5),
          portCtrY + portH * 0.5 + 0.42 + Math.cos(ang) * (rLen * 0.48),
          portZ + 0.06,
          ri % 2 === 0 ? shinyColumnBrassMat : shinyColumnChromeMat,
          0,
          0,
          -ang
        );
      }
      // Oil painting canvas of Reginald Chatsworth (facing South +Z, cleanly proud of onyx backing)
      const portraitMesh = new THREE.Mesh(new THREE.PlaneGeometry(portW, portH), reginaldPortraitMat);
      portraitMesh.position.set(0, portCtrY, portZ + 0.12);
      hotelInteriorGroup.add(portraitMesh);

      // Commemorative black-onyx pedestal & engraved brass nameplate plaque directly beneath portrait
      addLobbyBox(3.6, 2.35, 0.36, 0, F0 + 1.175, -(wallFace - 0.18), lobbyOnyxMat);
      addLobbyBox(3.8, 0.12, 0.44, 0, F0 + 2.38, -(wallFace - 0.18), shinyColumnBrassMat);
      const plaqueMesh = new THREE.Mesh(new THREE.PlaneGeometry(2.8, 0.70), reginaldPlaqueMat);
      plaqueMesh.position.set(0, F0 + 1.55, -(wallFace - 0.39));
      hotelInteriorGroup.add(plaqueMesh);
      colliders.push(localBoxToWorldAABB(cx, cz, 0, 0, -(wallFace - 0.18), 1.9, 0.24, F0 + 2.5, F0));

      // Twin angled brass museum picture-lights above Reginald Chatsworth's portrait
      for (const lx of [-1.6, 1.6]) {
        addLobbyBox(0.08, 0.08, 0.72, lx, portCtrY + portH * 0.5 + 0.52, portZ + 0.42, shinyColumnBrassMat);
        addLobbyBox(0.95, 0.14, 0.22, lx, portCtrY + portH * 0.5 + 0.48, portZ + 0.78, shinyColumnBrassMat, 0.35, 0, 0);
        addLobbyBox(0.84, 0.08, 0.14, lx, portCtrY + portH * 0.5 + 0.42, portZ + 0.75, mats.chandelierCrystal, 0.35, 0, 0);
      }
      // Twin tall Art Deco chrome & brass standing floor torchères flanking the portrait
      for (const tx of [-4.0, 4.0]) {
        const tz = -(wallFace - 1.15);
        addLobbyCyl(0.32, 0.42, 0.45, 8, tx, F0 + 0.225, tz, lobbyOnyxMat);
        addLobbyCyl(0.08, 0.11, 2.55, 10, tx, F0 + 1.72, tz, shinyColumnChromeMat);
        addLobbyCyl(0.16, 0.16, 0.14, 10, tx, F0 + 2.95, tz, shinyColumnBrassMat);
        addLobbyCyl(0.36, 0.16, 0.52, 10, tx, F0 + 3.28, tz, mats.chandelierCrystal);
        colliders.push(localBoxToWorldAABB(cx, cz, 0, tx, tz, 0.42, 0.42, F0 + 3.6, F0));
      }

      // 7. Deep Stepped Art Deco Coffered 4-Story Ceiling (y = 18.08..18.54 m) + 4 Grand Multi-Tier Chandeliers
      for (const bxC of [-8.6, 8.6]) {
        addLobbyBox(1.15, 0.46, wallFace * 2 - 0.2, bxC, lobbyCeilUnderY - 0.23, 0, lobbyOnyxMat);
        addLobbyBox(1.26, 0.10, wallFace * 2 - 0.2, bxC, lobbyCeilUnderY - 0.48, 0, shinyColumnBrassMat);
      }
      for (const bzC of [-12.4, -8.6, 8.6, 12.4]) {
        addLobbyBox(wallFace * 2 - 0.2, 0.46, 1.15, 0, lobbyCeilUnderY - 0.23, bzC, lobbyOnyxMat);
        addLobbyBox(wallFace * 2 - 0.2, 0.10, 1.26, 0, lobbyCeilUnderY - 0.48, bzC, shinyColumnBrassMat);
      }

      const grandChandelierCoords: Array<[number, number]> = [
        [0, 10.2],
        [0, -11.4],
        [-12.4, -1.4],
        [12.4, -1.4],
      ];
      for (let chi = 0; chi < grandChandelierCoords.length; chi++) {
        const [chx, chz] = grandChandelierCoords[chi];
        const chBotY = 14.0;
        const rodH = lobbyCeilUnderY - chBotY;
        // Ceiling medallion rosette + brass suspension rod
        addLobbyCyl(1.45, 1.45, 0.14, 16, chx, lobbyCeilUnderY - 0.07, chz, shinyColumnBrassMat);
        addLobbyCyl(0.08, 0.08, rodH, 8, chx, chBotY + rodH * 0.5, chz, shinyColumnBrassMat);
        // 3 Stepped Art Deco glowing crystal & gilded brass chandelier tiers
        const tiers: Array<[number, number, number]> = [
          [1.65, 0.55, chBotY + 1.45],
          [1.18, 0.52, chBotY + 0.86],
          [0.68, 0.46, chBotY + 0.34],
        ];
        for (let ti = 0; ti < tiers.length; ti++) {
          const [tr, th, ty] = tiers[ti];
          addLobbyCyl(tr, tr * 0.88, th, 14, chx, ty, chz, mats.chandelierCrystal);
          addLobbyCyl(tr + 0.08, tr + 0.08, 0.09, 14, chx, ty + th * 0.5, chz, shinyColumnBrassMat);
          addLobbyCyl(tr * 0.92, tr * 0.92, 0.08, 14, chx, ty - th * 0.5, chz, shinyColumnBrassMat);
        }
        // Brass Art Deco finial spike at chandelier bottom
        addLobbyCyl(0.24, 0.02, 0.48, 8, chx, chBotY - 0.14, chz, shinyColumnBrassMat);
      }

      const bakedLobbyDeco = bakeGroupToParts(lobbyDecoTmp, (g) => g);
      for (let i = 0; i < lobbyDecoGeos.length; i++) lobbyDecoGeos[i].dispose();
      for (let i = 0; i < bakedLobbyDeco.length; i++) {
        const m = new THREE.Mesh(bakedLobbyDeco[i].geo, bakedLobbyDeco[i].mat);
        m.receiveShadow = true;
        hotelInteriorGroup.add(m);
      }
    }

    // Rich Per-Floor Office Interiors (k = firstOfficeFloorIdx..enclosedFloors - 1):
    // Varied layouts per floor (glazed private offices, dense bullpen/typing-pool desks, typewriters,
    // Art Deco coffee stations, filing cabinet banks with open drawers, desk inbox stacks & scattered papers).
    // Each floor is isolated in its own THREE.Group inside floorDetailGroups so cityGenerator only renders
    // floors within ±2 stories vertically of the player!
    const officeRng = mulberry32(hashCoords(seed, bx, bz, 6431));
    const floorDetailGroups: Array<{ floorIdx: number; floorY: number; group: THREE.Group }> = [];
    const mDummy = new THREE.Object3D();

    for (let k = firstOfficeFloorIdx; k < enclosedFloors; k++) {
      const fy = floorYs[k];
      const half = getIntHalfForFloor(k);
      const isBridgeFloor =
        k === CHATSWORTH_SKYBRIDGE_FLOOR_IDX || k === CHATSWORTH_UPPER_SKYBRIDGE_FLOOR_IDX;

      const floorGroup = new THREE.Group();
      floorGroup.visible = false;
      hotelInteriorGroup.add(floorGroup);
      floorDetailGroups.push({ floorIdx: k, floorY: fy, group: floorGroup });

      const deskMatrices: THREE.Matrix4[] = [];
      const typewriterMatrices: THREE.Matrix4[] = [];
      const lampMatrices: THREE.Matrix4[] = [];
      const paperStackMatrices: THREE.Matrix4[] = [];
      const scatteredPaperMatrices: THREE.Matrix4[] = [];
      const cabinetMatrices: THREE.Matrix4[] = [];
      const openCabinetMatrices: THREE.Matrix4[] = [];
      const coffeeStationMatrices: THREE.Matrix4[] = [];

      // Per-floor occupied footprints + partition wall/doorway clearance boxes (local XZ)
      const occupied: Array<{ minX: number; maxX: number; minZ: number; maxZ: number }> = [];
      const partTmp = new THREE.Group();
      const partTmpGeos: THREE.BufferGeometry[] = [];
      const addPartBox = (
        bw: number,
        bh: number,
        bd: number,
        px: number,
        py: number,
        pz: number,
        mat: THREE.Material
      ) => {
        const g = new THREE.BoxGeometry(bw, bh, bd);
        partTmpGeos.push(g);
        const m = new THREE.Mesh(g, mat);
        m.position.set(px, py, pz);
        partTmp.add(m);
      };

      // Reserve central stairwell/elevator core & North/South landings (plus Floor 5 spiral well & arrival throat)
      if (isCenter && k === firstOfficeFloorIdx) {
        occupied.push({ minX: -5.8, maxX: 6.2, minZ: -9.5, maxZ: 4.6 });
      } else {
        occupied.push({ minX: -5.8, maxX: 5.8, minZ: -7.2, maxZ: 4.6 });
      }
      // Reserve structural columns
      for (let ci = 0; ci < colPositions.length; ci++) {
        const [cpx, cpz] = colPositions[ci];
        occupied.push({ minX: cpx - 0.85, maxX: cpx + 0.85, minZ: cpz - 0.85, maxZ: cpz + 0.85 });
      }
      // Reserve open bridge corridors on Floor 6 & Floor 19
      if (isBridgeFloor) {
        if (bridgeDirs.includes('north')) {
          occupied.push({ minX: -3.5, maxX: 3.5, minZ: -half, maxZ: -5.0 });
        }
        if (bridgeDirs.includes('south')) {
          occupied.push({ minX: -3.5, maxX: 3.5, minZ: 2.2, maxZ: half });
        }
        if (bridgeDirs.includes('west')) {
          occupied.push({ minX: -half, maxX: -4.4, minZ: -3.5, maxZ: 3.5 });
        }
        if (bridgeDirs.includes('east')) {
          occupied.push({ minX: 4.4, maxX: half, minZ: -3.5, maxZ: 3.5 });
        }
      }

      const isRectClear = (
        px: number,
        pz: number,
        hx: number,
        hz: number,
        wallPad = 0.25
      ): boolean => {
        if (
          px - hx < -(half - wallPad) ||
          px + hx > half - wallPad ||
          pz - hz < -(half - wallPad) ||
          pz + hz > half - wallPad
        ) {
          return false;
        }
        for (let oi = 0; oi < occupied.length; oi++) {
          const o = occupied[oi];
          if (px + hx > o.minX && px - hx < o.maxX && pz + hz > o.minZ && pz - hz < o.maxZ) {
            return false;
          }
        }
        return true;
      };

      const reserveRect = (px: number, pz: number, hx: number, hz: number) => {
        occupied.push({ minX: px - hx, maxX: px + hx, minZ: pz - hz, maxZ: pz + hz });
      };

      // Helper: builds an Art Deco mahogany, brass & frosted-glass interior partition wall with optional open doorway
      const addGlazedPartitionWall = (
        alongX: boolean,
        fixedCoord: number,
        startC: number,
        endC: number,
        doorCenter: number | null
      ) => {
        const cMin = Math.min(startC, endC);
        const cMax = Math.max(startC, endC);
        const wallT = 0.14;
        const doorHalf = 0.95; // 1.90 m wide walkable open office doorway!
        const segments: Array<[number, number]> =
          doorCenter !== null
            ? [
                [cMin, Math.max(cMin, doorCenter - doorHalf)],
                [Math.min(cMax, doorCenter + doorHalf), cMax],
              ]
            : [[cMin, cMax]];

        for (let si = 0; si < segments.length; si++) {
          const [a, b] = segments[si];
          const segLen = b - a;
          if (segLen < 0.22) continue;
          const mid = (a + b) * 0.5;
          const px = alongX ? mid : fixedCoord;
          const pz = alongX ? fixedCoord : mid;
          const sx = alongX ? segLen : wallT;
          const sz = alongX ? wallT : segLen;
          const glassSx = alongX ? segLen - 0.04 : 0.04;
          const glassSz = alongX ? 0.04 : segLen - 0.04;

          // Mahogany lower wainscot (0..1.04) + brass chair rail (1.04..1.10) + frosted glass (1.10..2.74) + top transom
          addPartBox(sx, 1.04, sz, px, fy + 0.52, pz, mats.mahoganyWood);
          addPartBox(sx + 0.02, 0.06, sz + 0.02, px, fy + 1.07, pz, mats.agedBrass);
          addPartBox(glassSx, 1.64, glassSz, px, fy + 1.92, pz, mats.hotelDoorFrostedGlass);
          addPartBox(sx, 0.22, sz, px, fy + 2.85, pz, mats.mahoganyWood);
          addPartBox(sx + 0.03, 0.05, sz + 0.03, px, fy + 2.98, pz, mats.agedBrass);

          // Vertical dark-iron glazing mullions
          const mCount = Math.max(1, Math.floor(segLen / 1.35));
          for (let mi = 0; mi <= mCount; mi++) {
            const mc = a + (mi / mCount) * segLen;
            const mx = alongX ? mc : fixedCoord;
            const mz = alongX ? fixedCoord : mc;
            addPartBox(0.06, 1.66, 0.06, mx, fy + 1.92, mz, darkIronMat);
          }

          colliders.push(localBoxToWorldAABB(cx, cz, 0, px, pz, sx * 0.5 + 0.04, sz * 0.5 + 0.04, fy + 2.95, fy));
          reserveRect(px, pz, sx * 0.5 + 0.22, sz * 0.5 + 0.22);
        }

        // Open doorway transom header & clear entry threshold reservation (no collider blocking walking through!)
        if (doorCenter !== null) {
          const dPx = alongX ? doorCenter : fixedCoord;
          const dPz = alongX ? fixedCoord : doorCenter;
          const hdrW = doorHalf * 2;
          addPartBox(alongX ? hdrW : wallT, 0.54, alongX ? wallT : hdrW, dPx, fy + 2.69, dPz, mats.mahoganyWood);
          addPartBox(
            alongX ? hdrW + 0.04 : wallT + 0.03,
            0.05,
            alongX ? wallT + 0.03 : hdrW + 0.04,
            dPx,
            fy + 2.98,
            dPz,
            mats.agedBrass
          );
          // Keep doorway swing/entry path clear of desks and cabinets
          reserveRect(dPx, dPz, alongX ? doorHalf + 0.25 : 1.15, alongX ? 1.15 : doorHalf + 0.25);
        }
      };

      // Helper: places a desk with typewriter, banker's lamp & inbox paper stack variation
      const tryPlaceDesk = (
        dx: number,
        dz: number,
        baseRotY: number,
        typewriterProb: number,
        lampProb: number,
        paperProb: number,
        allowJitter = true
      ): boolean => {
        const rotY = baseRotY + (allowJitter ? (officeRng() - 0.5) * 0.14 : 0);
        const hx = Math.abs(Math.cos(rotY)) * 0.90 + Math.abs(Math.sin(rotY)) * 0.88;
        const hz = Math.abs(Math.sin(rotY)) * 0.90 + Math.abs(Math.cos(rotY)) * 0.88;
        if (!isRectClear(dx, dz, hx, hz, 0.45)) return false;

        mDummy.position.set(dx, fy, dz);
        mDummy.rotation.set(0, rotY, 0);
        mDummy.scale.set(1, 1, 1);
        mDummy.updateMatrix();
        deskMatrices.push(mDummy.matrix.clone());

        const colHx = Math.abs(Math.cos(rotY)) * 0.84 + Math.abs(Math.sin(rotY)) * 0.50;
        const colHz = Math.abs(Math.sin(rotY)) * 0.84 + Math.abs(Math.cos(rotY)) * 0.50;
        colliders.push(localBoxToWorldAABB(cx, cz, 0, dx, dz, colHx, colHz, fy + 1.15, fy));
        reserveRect(dx, dz, hx + 0.15, hz + 0.15);

        const cosR = Math.cos(rotY);
        const sinR = Math.sin(rotY);
        const placeOnDesk = (
          ox: number,
          oz: number,
          yawOff: number,
          target: THREE.Matrix4[],
          extraY = 0
        ) => {
          mDummy.position.set(dx + ox * cosR + oz * sinR, fy + 0.78 + extraY, dz - ox * sinR + oz * cosR);
          mDummy.rotation.set(0, rotY + yawOff, 0);
          mDummy.scale.set(1, 1, 1);
          mDummy.updateMatrix();
          target.push(mDummy.matrix.clone());
        };

        const hasTypewriter = officeRng() < typewriterProb;
        if (hasTypewriter) {
          placeOnDesk((officeRng() - 0.5) * 0.18, -0.04, (officeRng() - 0.5) * 0.22, typewriterMatrices);
        }
        if (officeRng() < lampProb) {
          placeOnDesk(0.55, -0.20, -0.35 + (officeRng() - 0.5) * 0.25, lampMatrices);
        }
        if (officeRng() < paperProb) {
          // Place oak inbox + crooked stacks on left side (or center-left if no typewriter)
          placeOnDesk(hasTypewriter ? -0.56 : -0.34, -0.10, (officeRng() - 0.5) * 0.35, paperStackMatrices);
        }
        if (officeRng() < 0.38) {
          // Scattered loose sheets on the desk corner
          placeOnDesk(hasTypewriter ? 0.34 : 0.08, 0.14, officeRng() * Math.PI * 2, scatteredPaperMatrices, 0.002);
        }
        return true;
      };

      // Helper: places a closed or open-drawer steel filing cabinet
      const tryPlaceCabinet = (fx: number, fz: number, rotY: number, openProb = 0.34): boolean => {
        if (!isRectClear(fx, fz, 0.42, 0.42, 0.28)) return false;
        mDummy.position.set(fx, fy, fz);
        mDummy.rotation.set(0, rotY, 0);
        mDummy.scale.set(1, 1, 1);
        mDummy.updateMatrix();
        if (officeRng() < openProb) {
          openCabinetMatrices.push(mDummy.matrix.clone());
        } else {
          cabinetMatrices.push(mDummy.matrix.clone());
        }
        colliders.push(localBoxToWorldAABB(cx, cz, 0, fx, fz, 0.36, 0.36, fy + 1.45, fy));
        reserveRect(fx, fz, 0.38, 0.38);
        return true;
      };

      // Helper: places a bank of N side-by-side steel filing cabinets facing rotY
      const placeCabinetBank = (
        startX: number,
        startZ: number,
        stepX: number,
        stepZ: number,
        count: number,
        rotY: number
      ) => {
        for (let bi = 0; bi < count; bi++) {
          const fx = startX + stepX * bi;
          const fz = startZ + stepZ * bi;
          if (tryPlaceCabinet(fx, fz, rotY, 0.36) && officeRng() < 0.35) {
            // Loose papers dropped in front of the filing bank!
            const frontX = fx + Math.sin(rotY) * 0.72 + (officeRng() - 0.5) * 0.25;
            const frontZ = fz + Math.cos(rotY) * 0.72 + (officeRng() - 0.5) * 0.25;
            if (isRectClear(frontX, frontZ, 0.22, 0.22, 0.35)) {
              mDummy.position.set(frontX, fy, frontZ);
              mDummy.rotation.set(0, officeRng() * Math.PI * 2, 0);
              mDummy.scale.set(1, 1, 1);
              mDummy.updateMatrix();
              scatteredPaperMatrices.push(mDummy.matrix.clone());
            }
          }
        }
      };

      // Helper: places an Art Deco office coffee station credenza + mugs + wastebasket
      const tryPlaceCoffeeStation = (sx: number, sz: number, rotY: number): boolean => {
        const alongX = Math.abs(Math.cos(rotY)) > 0.5;
        const hx = alongX ? 1.15 : 0.48;
        const hz = alongX ? 0.48 : 1.15;
        if (!isRectClear(sx, sz, hx, hz, 0.30)) return false;
        mDummy.position.set(sx, fy, sz);
        mDummy.rotation.set(0, rotY, 0);
        mDummy.scale.set(1, 1, 1);
        mDummy.updateMatrix();
        coffeeStationMatrices.push(mDummy.matrix.clone());
        colliders.push(
          localBoxToWorldAABB(cx, cz, 0, sx, sz, alongX ? 0.96 : 0.38, alongX ? 0.38 : 0.96, fy + 1.48, fy)
        );
        reserveRect(sx, sz, hx + 0.18, hz + 0.18);
        return true;
      };

      // 4 distinct architectural office floor archetypes rotated deterministically across floors & towers
      const archetype = (k + Math.abs(bx * 3 + bz * 5)) % 4;
      const partXAbs = isCenter ? 7.2 : 6.2;
      const partZNorth = isCenter ? -7.4 : -6.6;
      const partZSouth = isCenter ? 6.4 : 5.8;

      // Determine which corners get enclosed glazed private offices on this floor
      const allCorners: Array<[number, number]> = [
        [-1, -1],
        [1, -1],
        [-1, 1],
        [1, 1],
      ];
      // Deterministic Fisher-Yates shuffle of corners per floor
      for (let i = allCorners.length - 1; i > 0; i--) {
        const j = Math.floor(officeRng() * (i + 1));
        const tmp = allCorners[i];
        allCorners[i] = allCorners[j];
        allCorners[j] = tmp;
      }
      const numPrivateOffices =
        archetype === 0 ? 3 : archetype === 1 ? 1 : archetype === 2 ? (half >= 12.2 ? 4 : 3) : 2;
      const officeCornerSet = new Set<string>();

      for (let ci = 0; ci < numPrivateOffices; ci++) {
        const [sx, sz] = allCorners[ci];
        const pxWall = sx * partXAbs;
        const pzWall = sz > 0 ? partZSouth : partZNorth;
        // Doorway on the X-facing partition wall (opens into the N/S main corridor cleanly!)
        const doorOnXWall = officeRng() < 0.55;
        const doorZ = sz > 0 ? pzWall + 1.55 : pzWall - 1.55;
        const doorX = sx * (partXAbs + 1.55);

        addGlazedPartitionWall(false, pxWall, pzWall, sz * half, doorOnXWall ? doorZ : null);
        addGlazedPartitionWall(true, pzWall, pxWall, sx * half, doorOnXWall ? null : doorX);
        officeCornerSet.add(`${sx},${sz}`);

        // Furnish inside the private glazed corner office: executive desk, typewriter, lamp, papers & filing cabinets
        const execX = sx * (partXAbs + (half - partXAbs) * 0.52);
        const execZ = sz > 0 ? pzWall + (half - pzWall) * 0.52 : pzWall - (half + pzWall) * 0.52;
        const execRotY = doorOnXWall ? (sx > 0 ? -Math.PI / 2 : Math.PI / 2) : sz > 0 ? Math.PI : 0;
        tryPlaceDesk(execX, execZ, execRotY, 0.72, 0.82, 0.90, true);

        // Side cabinet pair tucked against the outer wall inside the office
        const cabWallX = sx * (half - 0.52);
        const cabStartZ = sz > 0 ? half - 1.4 : -(half - 1.4);
        placeCabinetBank(cabWallX, cabStartZ, 0, sz > 0 ? -0.62 : 0.62, 2 + Math.floor(officeRng() * 2), sx > 0 ? -Math.PI / 2 : Math.PI / 2);
      }

      // Place 1–2 Art Deco Coffee Stations in varied open break nooks around the floor
      const coffeeCandidates: Array<[number, number, number]> = [
        [-(half - 0.58), -2.4, Math.PI / 2],
        [half - 0.58, -2.4, -Math.PI / 2],
        [-(half - 0.58), 2.8, Math.PI / 2],
        [half - 0.58, 2.8, -Math.PI / 2],
        [0.0, -(half - 0.58), 0],
        [0.0, half - 0.58, Math.PI],
        [-2.8, -(half - 0.58), 0],
        [2.8, half - 0.58, Math.PI],
      ];
      for (let i = coffeeCandidates.length - 1; i > 0; i--) {
        const j = Math.floor(officeRng() * (i + 1));
        const tmp = coffeeCandidates[i];
        coffeeCandidates[i] = coffeeCandidates[j];
        coffeeCandidates[j] = tmp;
      }
      const targetCoffeeStations = archetype === 1 || half >= 13.8 ? 2 : 1;
      let coffeePlaced = 0;
      for (let ci = 0; ci < coffeeCandidates.length && coffeePlaced < targetCoffeeStations; ci++) {
        const [cxP, czP, cRot] = coffeeCandidates[ci];
        if (tryPlaceCoffeeStation(cxP, czP, cRot)) {
          coffeePlaced++;
        }
      }

      // Dedicated Filing Cabinet Banks along open perimeter walls & archive zones (varied per floor!)
      const wallCabinetBanks: Array<{
        x: number;
        z: number;
        sx: number;
        sz: number;
        count: number;
        rotY: number;
      }> = [
        { x: -(half - 0.52), z: -5.4, sx: 0, sz: 0.62, count: 3 + (archetype === 2 ? 2 : 0), rotY: Math.PI / 2 },
        { x: half - 0.52, z: -5.4, sx: 0, sz: 0.62, count: 3 + (archetype === 3 ? 2 : 0), rotY: -Math.PI / 2 },
        { x: -(half - 0.52), z: 4.8, sx: 0, sz: 0.62, count: 2 + Math.floor(officeRng() * 2), rotY: Math.PI / 2 },
        { x: half - 0.52, z: 4.8, sx: 0, sz: 0.62, count: 2 + Math.floor(officeRng() * 2), rotY: -Math.PI / 2 },
        { x: -5.0, z: -(half - 0.52), sx: 0.62, sz: 0, count: 3, rotY: 0 },
        { x: 3.4, z: -(half - 0.52), sx: 0.62, sz: 0, count: 3, rotY: 0 },
        { x: -5.0, z: half - 0.52, sx: 0.62, sz: 0, count: 3, rotY: Math.PI },
        { x: 3.4, z: half - 0.52, sx: 0.62, sz: 0, count: 3, rotY: Math.PI },
      ];
      for (let bi = 0; bi < wallCabinetBanks.length; bi++) {
        if (officeRng() > (archetype >= 2 ? 0.78 : 0.62)) continue;
        const b = wallCabinetBanks[bi];
        placeCabinetBank(b.x, b.z, b.sx, b.sz, b.count, b.rotY);
      }

      // Dense Open Bullpen / Typing Pool / Accounting Desk Grids filling all open floor space!
      const twRate = archetype === 1 ? 0.74 : archetype === 3 ? 0.56 : 0.64;
      const lampRate = archetype === 3 ? 0.62 : 0.44;
      const paperRate = archetype === 3 ? 0.88 : 0.76;
      const densityKeep = archetype === 1 ? 0.90 : archetype === 0 ? 0.84 : 0.80;

      // West & East open bullpen columns (double rows on larger Center floors, single/staggered on Annex)
      const wingXs: number[] =
        half >= 13.8
          ? [-(half - 2.2), -(half - 5.2), half - 5.2, half - 2.2]
          : [-(half - 2.3), half - 2.3];
      const wingZMin = -(half - 2.3);
      const wingZMax = half - 2.3;
      const wingZStep = archetype === 1 ? 2.55 : 2.85;

      for (let wi = 0; wi < wingXs.length; wi++) {
        const wx = wingXs[wi];
        const baseRot =
          archetype === 1
            ? wx < 0
              ? Math.PI / 2
              : -Math.PI / 2
            : archetype === 3
              ? wi % 2 === 0
                ? 0
                : Math.PI
              : wx < 0
                ? Math.PI / 2
                : -Math.PI / 2;
        for (let wz = wingZMin; wz <= wingZMax + 0.05; wz += wingZStep) {
          if (officeRng() > densityKeep) continue;
          // Skip interior of enclosed corner offices (already furnished with an executive desk!)
          const inCornerX = Math.abs(wx) > partXAbs - 0.4;
          const inCornerZ = wz < partZNorth + 0.4 || wz > partZSouth - 0.4;
          if (inCornerX && inCornerZ && officeCornerSet.has(`${wx > 0 ? 1 : -1},${wz > 0 ? 1 : -1}`)) {
            continue;
          }
          tryPlaceDesk(wx, wz, baseRot, twRate, lampRate, paperRate, true);
        }
      }

      // North & South mid-wing bullpen rows (x ∈ [-5.2, +5.2], clear of bridge corridors!)
      const midXs = [-4.6, -1.6, 1.6, 4.6];
      const northZs = half >= 13.8 ? [-(half - 2.2), -(half - 5.1)] : [-(half - 2.2)];
      const southZs = half >= 13.8 ? [half - 2.2, half - 5.1] : [half - 2.2];
      for (let ni = 0; ni < northZs.length; ni++) {
        for (let xi = 0; xi < midXs.length; xi++) {
          if (officeRng() > densityKeep) continue;
          tryPlaceDesk(midXs[xi], northZs[ni], 0, twRate, lampRate, paperRate, true);
        }
      }
      for (let si = 0; si < southZs.length; si++) {
        for (let xi = 0; xi < midXs.length; xi++) {
          if (officeRng() > densityKeep) continue;
          tryPlaceDesk(midXs[xi], southZs[si], Math.PI, twRate, lampRate, paperRate, true);
        }
      }

      // Scattered loose paper clusters across open floor aisles, near desks, cabinets & break nooks
      const targetPaperClusters = 14 + Math.floor(officeRng() * 12);
      for (let pi = 0; pi < targetPaperClusters * 2 && scatteredPaperMatrices.length < targetPaperClusters + 10; pi++) {
        const px = (officeRng() * 2 - 1) * (half - 1.1);
        const pz = (officeRng() * 2 - 1) * (half - 1.1);
        // Keep papers off the open stairwell holes & elevator shaft
        if (Math.abs(px) < 4.8 && pz > -5.3 && pz < 2.5) continue;
        mDummy.position.set(px, fy, pz);
        mDummy.rotation.set(0, officeRng() * Math.PI * 2, 0);
        const sc = 0.78 + officeRng() * 0.45;
        mDummy.scale.set(sc, 1, sc);
        mDummy.updateMatrix();
        scatteredPaperMatrices.push(mDummy.matrix.clone());
      }

      // Bake per-floor glazed office partitions & attach per-floor InstancedMeshes into floorGroup
      if (partTmpGeos.length > 0) {
        const bakedParts = bakeGroupToParts(partTmp, (g) => g);
        for (let gi = 0; gi < partTmpGeos.length; gi++) partTmpGeos[gi].dispose();
        for (let bi = 0; bi < bakedParts.length; bi++) {
          const pm = new THREE.Mesh(bakedParts[bi].geo, bakedParts[bi].mat);
          pm.receiveShadow = true;
          floorGroup.add(pm);
        }
      }
      buildInstancedParts(floorGroup, deskUnitParts, deskMatrices);
      buildInstancedParts(floorGroup, typewriterParts, typewriterMatrices);
      buildInstancedParts(floorGroup, bankerLampParts, lampMatrices);
      buildInstancedParts(floorGroup, paperStackParts, paperStackMatrices);
      buildInstancedParts(floorGroup, scatteredPapersParts, scatteredPaperMatrices);
      buildInstancedParts(floorGroup, filingCabinetParts, cabinetMatrices);
      buildInstancedParts(floorGroup, openFilingCabinetParts, openCabinetMatrices);
      buildInstancedParts(floorGroup, coffeeStationParts, coffeeStationMatrices);
    }

    // -----------------------------------------------------------------------
    // 8. RANDOM DECORATIVE PIPES FLOWING FROM FLOOR TO FLOOR
    // -----------------------------------------------------------------------
    const pipeGroupTmp = new THREE.Group();
    const pipeTmpGeos: THREE.BufferGeometry[] = [];
    const pipeRng = mulberry32(hashCoords(seed, bx, bz, 8821));
    buildFloorToFloorPipes(
      pipeGroupTmp,
      pipeTmpGeos,
      interiorCasters,
      colliders,
      cx,
      cz,
      floorYs,
      enclosedTopY,
      getIntHalfForFloor,
      pipeRng,
      firstOfficeFloorIdx
    );
    const bakedPipes = bakeGroupToParts(pipeGroupTmp, (g) => g);
    for (let i = 0; i < pipeTmpGeos.length; i++) pipeTmpGeos[i].dispose();
    for (let i = 0; i < bakedPipes.length; i++) {
      const pm = new THREE.Mesh(bakedPipes[i].geo, bakedPipes[i].mat);
      pm.receiveShadow = true;
      hotelInteriorGroup.add(pm);
    }

    // -----------------------------------------------------------------------
    // 9. DIM ATMOSPHERIC INTERIOR CHANDELIERS, CONE SHADOW LIGHTS & ELEVATOR CAB LIGHT
    // -----------------------------------------------------------------------
    // Build interior occluders array before baking static shadow cones
    for (let i = 0; i < interiorCasters.length; i++) {
      interiorOccluders.push(buildStaticOccluderRecord(interiorCasters[i]));
    }

    // Dim warm Art Deco pendant fixture per floor (1 centered in front of elevator + subtle perimeter glow)
    const pendantStemGeo = new THREE.CylinderGeometry(0.035, 0.035, 0.42, 6);
    const pendantRingGeo = new THREE.CylinderGeometry(0.46, 0.32, 0.24, 10);
    const pendantBulbGeo = new THREE.SphereGeometry(0.18, 8, 6);

    for (let k = 0; k < enclosedFloors; k++) {
      // On the main Chatsworth Spire, Floors 1–4 (k = 0..3) are an open 4-story spiral Grand Lobby atrium
      // illuminated by the 4 monumental multi-tier chandeliers and elevator transom sconce below (zero floating pendants!).
      if (isCenter && k < firstOfficeFloorIdx) continue;

      const nextY = k + 1 < floorYs.length ? floorYs[k + 1] : enclosedTopY;
      const lampY = nextY - 0.56;
      const lampZ = 0.6; // Directly in front of elevator door & lobby aisle

      const stem = new THREE.Mesh(pendantStemGeo, mats.agedBrass);
      stem.position.set(0, lampY + 0.24, lampZ);
      const shade = new THREE.Mesh(pendantRingGeo, mats.chandelierCrystal);
      shade.position.set(0, lampY, lampZ);
      const bulb = new THREE.Mesh(pendantBulbGeo, mats.chandelierCrystal);
      bulb.position.set(0, lampY - 0.08, lampZ);
      hotelInteriorGroup.add(stem, shade, bulb);

      // Pooled warm PointLight anchor (dim & atmospheric, tagged to CHATSWORTH_COMPLEX_HOTEL_KEY)
      pushLightAnchor(
        lightAnchors,
        cx,
        cz,
        0,
        0,
        lampY - 0.15,
        lampZ,
        0xffce84,
        k === 0 ? 1.85 : 1.45,
        24,
        1.5,
        k * 0.65,
        false,
        CHATSWORTH_COMPLEX_HOTEL_KEY,
        true
      );

      // Shadow-casting ConeLightData (includes dynamic elevator doors & entrance doors!)
      const cone: ConeLightData = {
        id: `chatsworth_${key}_f${k}`,
        origin: new THREE.Vector3(cx, lampY - 0.12, cz + lampZ),
        direction: new THREE.Vector3(0, -1, 0),
        cosInner: Math.cos(Math.PI * 0.34),
        cosOuter: Math.cos(Math.PI * 0.48),
        sinOuter: Math.sin(Math.PI * 0.48),
        range: 19.0,
        color: 0xffce84,
        intensity: k === 0 ? 0.42 : 0.36,
        isUnderground: false,
        includeDynamicDoors: true,
      };
      if (interiorOccluders.length > 0) {
        const bakedGeo = buildStaticPerspectiveShadowVolumeGeometry(
          interiorOccluders,
          cone,
          20.0,
          -1,
          -1,
          0.03
        );
        if (bakedGeo) {
          cone.staticShadowGeometry = bakedGeo;
        }
      }
      interiorLights.push(cone);
    }

    // 4-Story Grand Art Deco Lobby Chandelier Lights, Elevator Archway Sconce & Portrait Picture-Light
    if (isCenter) {
      const grandLobbyLightCoords: Array<[number, number]> = [
        [0, 10.2],
        [0, -11.4],
        [-12.4, -1.4],
        [12.4, -1.4],
      ];
      for (let chi = 0; chi < grandLobbyLightCoords.length; chi++) {
        const [chx, chz] = grandLobbyLightCoords[chi];
        const lightY = 13.7;
        pushLightAnchor(
          lightAnchors,
          cx,
          cz,
          0,
          chx,
          lightY,
          chz,
          0xffcf82,
          2.05,
          30,
          1.45,
          0.9 + chi * 0.55,
          false,
          CHATSWORTH_COMPLEX_HOTEL_KEY,
          true
        );

        const grandCone: ConeLightData = {
          id: `chatsworth_${key}_grand_chandelier_${chi}`,
          origin: new THREE.Vector3(cx + chx, lightY, cz + chz),
          direction: new THREE.Vector3(0, -1, 0),
          cosInner: Math.cos(Math.PI * 0.35),
          cosOuter: Math.cos(Math.PI * 0.49),
          sinOuter: Math.sin(Math.PI * 0.49),
          range: 24.0,
          color: 0xffcf82,
          intensity: 0.36,
          isUnderground: false,
          includeDynamicDoors: true,
        };
        if (interiorOccluders.length > 0) {
          const bakedGeo = buildStaticPerspectiveShadowVolumeGeometry(
            interiorOccluders,
            grandCone,
            25.0,
            -1,
            -1,
            0.03
          );
          if (bakedGeo) {
            grandCone.staticShadowGeometry = bakedGeo;
          }
        }
        interiorLights.push(grandCone);
      }

      // Ground-floor elevator archway transom sconce (mounted flush on South shaft transom beam at y = F0 + 2.94)
      const transomY = F0 + 2.94;
      const transomZ = CORE_ELEV_FRONT_Z + 0.16;
      addIntBox(0.92, 0.14, 0.16, 0, transomY, transomZ, shinyColumnBrassMat);
      addIntBox(0.76, 0.10, 0.12, 0, transomY - 0.10, transomZ + 0.02, mats.chandelierCrystal);
      pushLightAnchor(
        lightAnchors,
        cx,
        cz,
        0,
        0,
        transomY - 0.16,
        transomZ + 0.35,
        0xffce84,
        1.45,
        16,
        1.5,
        0.35,
        false,
        CHATSWORTH_COMPLEX_HOTEL_KEY,
        true
      );
      const elevArchCone: ConeLightData = {
        id: `chatsworth_${key}_elev_arch`,
        origin: new THREE.Vector3(cx, transomY - 0.14, cz + transomZ + 0.35),
        direction: new THREE.Vector3(0, -1, 0),
        cosInner: Math.cos(Math.PI * 0.34),
        cosOuter: Math.cos(Math.PI * 0.48),
        sinOuter: Math.sin(Math.PI * 0.48),
        range: 14.0,
        color: 0xffce84,
        intensity: 0.34,
        isUnderground: false,
        includeDynamicDoors: true,
      };
      if (interiorOccluders.length > 0) {
        const bakedGeo = buildStaticPerspectiveShadowVolumeGeometry(
          interiorOccluders,
          elevArchCone,
          15.0,
          -1,
          -1,
          0.03
        );
        if (bakedGeo) {
          elevArchCone.staticShadowGeometry = bakedGeo;
        }
      }
      interiorLights.push(elevArchCone);

      // Dedicated dim warm museum picture-light softly illuminating Reginald Chatsworth's oil portrait
      pushLightAnchor(
        lightAnchors,
        cx,
        cz,
        0,
        0,
        10.35,
        -14.95,
        0xffdca0,
        1.35,
        14,
        1.5,
        2.4,
        false,
        CHATSWORTH_COMPLEX_HOTEL_KEY,
        true
      );
    }

    // Moving dim warm elevator cab spotlight (casts real folding lattice shadows as cab moves!)
    const cabLight: ConeLightData = {
      id: `chatsworth_${key}_elev_cab`,
      origin: new THREE.Vector3(cx, F0 + 2.46, cz + CORE_ELEV_CENTER_Z + 0.10),
      direction: new THREE.Vector3(0, -1, 0),
      cosInner: Math.cos(Math.PI * 0.32),
      cosOuter: Math.cos(Math.PI * 0.47),
      sinOuter: Math.sin(Math.PI * 0.47),
      range: 14.0,
      color: 0xffd188,
      intensity: 0.34,
      isUnderground: false,
      includeDynamicDoors: true,
    };
    interiorLights.push(cabLight);

    // -----------------------------------------------------------------------
    // 10. BAKE SHELL, EXTERIOR & INTERIOR GEOMETRIES + ENTRANCE DOORS
    // -----------------------------------------------------------------------
    const bakedShell = bakeGroupToParts(shellTmp, (g) => g);
    for (let i = 0; i < shellTmpGeos.length; i++) shellTmpGeos[i].dispose();
    for (let i = 0; i < bakedShell.length; i++) {
      const m = new THREE.Mesh(bakedShell[i].geo, bakedShell[i].mat);
      m.receiveShadow = true;
      hotelShellGroup.add(m);
    }

    const bakedExt = bakeGroupToParts(extTmp, (g) => g);
    for (let i = 0; i < extTmpGeos.length; i++) extTmpGeos[i].dispose();
    for (let i = 0; i < bakedExt.length; i++) {
      const m = new THREE.Mesh(bakedExt[i].geo, bakedExt[i].mat);
      m.receiveShadow = true;
      surfaceGroup.add(m);
    }

    const bakedInt = bakeGroupToParts(interiorTmp, (g) => g);
    for (let i = 0; i < interiorTmpGeos.length; i++) interiorTmpGeos[i].dispose();
    for (let i = 0; i < bakedInt.length; i++) {
      const m = new THREE.Mesh(bakedInt[i].geo, bakedInt[i].mat);
      m.receiveShadow = true;
      hotelInteriorGroup.add(m);
    }

    flushWindowBatch(surfaceGroup, windowBatch);

    // Opening & Closing Art Deco Entrance Doors on ALL FIVE buildings!
    const doors = buildChatsworthEntranceDoors(hotelShellGroup, doorLocalZ);
    const doorCollider = localBoxToWorldAABB(cx, cz, 0, 0, doorLocalZ, 2.95, 0.35, 5.0, 0);
    colliders.push(doorCollider);

    // -----------------------------------------------------------------------
    // 11. STREETLAMPS, RAIN SPOUTS & STREET PROPS (STAYING CLEAR OF SUBWAY & RAIL!)
    // -----------------------------------------------------------------------
    pushRectCornerSpouts(
      rainSpouts,
      cx,
      cz,
      0,
      0,
      0,
      podiumHalf,
      podiumHalf,
      podiumTopY,
      0.14,
      'building'
    );

    const lampCoords: Array<[number, number]> = [
      [-23.5, 23.5],
      [23.5, 23.5],
      [-23.5, -23.5],
      [23.5, -23.5],
    ];
    for (let li = 0; li < lampCoords.length; li++) {
      const [lx, lz] = lampCoords[li];
      const wx = cx + lx;
      const wz = cz + lz;
      if (isPointInStreetcarClearance(wx, wz, 1.5)) continue;
      if (isPointInWestRailClearance(wx, wz, 2.5)) continue;
      if (hasSouthSubwayEntry && lx >= 6.0 && lx <= 20.5 && lz >= -26.0 && lz <= -18.5) continue;

      const lamp = buildStreetlamp(mats);
      lamp.position.set(lx, 0.14, lz);
      surfaceGroup.add(lamp);
      colliders.push(localBoxToWorldAABB(cx, cz, 0, lx, lz, 0.32, 0.32, 5.2, 0));
      pushStaticPrismCaster(staticCasters, lampPoleOccluder, cx, cz, 0, lx, 2.5, lz);
      pushLightAnchor(lightAnchors, cx, cz, 0, lx, 4.95, lz, 0xffcc88, 2.0, 20, 1.6, li * 1.1, false);
    }

    const crowdSpots: Array<{ x: number; z: number; y: number; rotY: number; withLetter: boolean }> = [
      { x: -7.5, z: podiumHalf + 4.2, y: 0.14, rotY: 0.4, withLetter: true },
      { x: 7.5, z: podiumHalf + 4.0, y: 0.14, rotY: -0.5, withLetter: false },
      { x: -(podiumHalf + 4.2), z: 4.5, y: 0.14, rotY: Math.PI * 0.45, withLetter: false },
      { x: podiumHalf + 4.2, z: -4.5, y: 0.14, rotY: -Math.PI * 0.55, withLetter: false },
    ].filter((sp) => {
      const wx = cx + sp.x;
      const wz = cz + sp.z;
      if (isPointInStreetcarClearance(wx, wz, 1.2)) return false;
      if (isPointInWestRailClearance(wx, wz, 2.5)) return false;
      if (hasSouthSubwayEntry && sp.x >= 6.0 && sp.x <= 20.5 && sp.z >= -26.0 && sp.z <= -18.5) {
        return false;
      }
      return true;
    });

    placeStreetCrowdAndLetters(
      surfaceGroup,
      crowdSpots,
      bx,
      bz,
      cx,
      cz,
      0,
      key,
      ROLE_DISPLAY_NAME[role],
      rng,
      artifacts,
      lightAnchors,
      staticCasters
    );

    // -----------------------------------------------------------------------
    // 12. SHADOW VOLUMES & ELEVATOR / INTERIOR ZONE RECORD
    // -----------------------------------------------------------------------
    const surfaceOccluders: StaticOccluderRecord[] = [];
    for (let i = 0; i < staticCasters.length; i++) {
      surfaceOccluders.push(buildStaticOccluderRecord(staticCasters[i]));
    }
    const shadowRes = finalizeBlockShadowMesh(staticCasters, isCenter ? 460 : 250);
    const intShadowRes = finalizeBlockShadowMesh(interiorCasters);

    const phaseOffset = (hashCoords(seed, bx, bz, 919) % 1000) * 0.045;
    const elevator: HotelElevatorZone = {
      minX: HOTEL_ELEV_MIN_X,
      maxX: HOTEL_ELEV_MAX_X,
      minZ: CORE_ELEV_BACK_Z,
      maxZ: CORE_ELEV_FRONT_Z,
      floorYs: elevStopYs,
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
      cabLight,
      ceilY: elevCeilY,
    };

    const hotelInterior: HotelInteriorZone = {
      worldX: cx,
      worldZ: cz,
      rotSteps: 0,
      hotelName: ROLE_DISPLAY_NAME[role],
      numFloors,
      floorYs,
      ceilY: isCenter ? elevCeilY : enclosedTopY,
      minX: -(podiumHalf - 0.1),
      maxX: podiumHalf - 0.1,
      minZ: -(podiumHalf - 0.1),
      maxZ: podiumHalf + 0.15,
      floors,
      stairs,
      spiralStairs: spiralStairs.length > 0 ? spiralStairs : undefined,
      elevator,
      isVisible: false,
      leftDoorPivot: doors.leftDoorPivot,
      rightDoorPivot: doors.rightDoorPivot,
      doorOpenAmount: 0,
      doorLocalZ,
      doorCollider,
      openAirAboveY: isCenter ? CHATSWORTH_OBS_OPEN_AIR_Y : undefined,
      bridgeZones,
      isChatsworthComplex: true,
      chatsworthRole: role,
      skybridgeFloorIdx: CHATSWORTH_SKYBRIDGE_FLOOR_IDX,
      upperSkybridgeFloorIdx: CHATSWORTH_UPPER_SKYBRIDGE_FLOOR_IDX,
      observationFloorIdx: isCenter ? CHATSWORTH_OBS_FLOOR_IDX : undefined,
      floorDetailGroups,
      extraDoors,
      interiorOccluders,
      interiorLights,
    };

    const maxVisualY = isCenter ? 234 : 112;
    const halfGrid = GRID_STEP * 0.5 + 2;
    const boundingBox = new THREE.Box3(
      new THREE.Vector3(cx - halfGrid, -2.5, cz - halfGrid),
      new THREE.Vector3(cx + halfGrid, maxVisualY, cz + halfGrid)
    );

    return {
      key,
      bx,
      bz,
      name: `${ROLE_DISPLAY_NAME[role]} (${formatStreetAddress(bx, bz).intersection})`,
      kind: 'chatsworth',
      group: blockGroup,
      surfaceGroup,
      hotelShellGroup,
      hotelInteriorGroup,
      hotelInterior,
      boundingBox,
      colliders,
      skyObstacles: [],
      artifacts,
      lightAnchors,
      rainSpouts,
      rainShelters,
      surfaceOccluders,
      shadowVolumeMesh: shadowRes?.mesh,
      shadowVolumeBounds: shadowRes?.bounds,
      hotelInteriorShadowMesh: intShadowRes?.mesh,
    };
  }

  return {
    buildChatsworthBlock,
  };
}
