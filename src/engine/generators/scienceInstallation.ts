import * as THREE from 'three';
import {
  CollisionBox,
  ConeLightData,
  LightAnchor,
  RainShelterBox,
  StaticOccluderRecord,
  WorldLadder,
} from '../../types/world';
import { mulberry32 } from '../../utils/prng';
import { MaterialLibrary } from '../materials';
import {
  DynamicTrainDirectionalOccluderAppender,
  DynamicTrainOccluderAppender,
  OccluderTemplate,
  StaticShadowCaster,
  UNIT_BOX_OCCLUDER,
  appendBoxToRaw,
  buildOccluderTemplate,
  buildStaticOccluderRecord,
  buildStaticPerspectiveShadowVolumeGeometry,
  buildStaticShadowVolumeGeometry,
  createClosedPrismOccluderTemplate,
  createTriangularPrismOccluderTemplate,
  extrudePerspectiveIntoBuffer,
  extrudeTemplateIntoBuffer,
  sphereIntersectsCone,
} from '../shadowVolumes';
import {
  SCIENCE_BASE_CENTER_X,
  SCIENCE_BASE_CENTER_Z,
  SCIENCE_BASE_CLEAR_MAX_X,
  SCIENCE_BASE_CLEAR_MAX_Z,
  SCIENCE_BASE_CLEAR_MIN_X,
  SCIENCE_BASE_CLEAR_MIN_Z,
  applyBoxWorldUVs,
  bakeGroupToParts,
  getScienceBasePlateauY,
  localRotatedBoxToWorldOBB,
} from './shared';

/**
 * Secret Scrubland Science Installation ("Metropolis Proving Ground · Sector IX")
 *
 * Situated deep in the northeast roadless scrubland at block (60, -60) -> world (4200, -4200),
 * ~5.94 km NE of Union Station on a seamlessly graded terrain plateau (`getScienceBasePlateauY`),
 * enclosed by a 192m x 172m barbed-wire security perimeter with 4 corner watchtowers and a
 * walkable guard checkpoint:
 * - Walkable Bunkers (3 full-interior reinforced concrete bunkers + covered blast tunnel):
 *   1. Bunker Alpha (Command & Telemetry): earth-bermed casemate with zig-zag blast entry,
 *      illuminated central radar plotting table, vacuum-tube oscilloscope consoles, archive vault,
 *      exterior concrete stairs to a walkable rooftop observation deck, and a walkable covered
 *      concrete blast tunnel leading directly into the Radar Tower base.
 *   2. Bunker Beta (High-Voltage Radio & Power): curved Quonset-arch concrete bunker housing
 *      twin diesel-electric generators, copper high-voltage transmitter coils with pulsing corona
 *      glow, and overhead porcelain roof bushings feeding the antenna masts.
 *   3. Bunker Gamma (Proving Ground Observation Pillbox): low earth-bermed pillbox overlooking
 *      the WW1 tank proving field with horizontal armored observation slits and rangefinder tripod.
 * - Giant Radio Antennae: 3 towering guyed steel lattice masts (78m, 62m, 56m) with dipole &
 *   Yagi cross-arms, catenary overhead copper aerial curtains, porcelain insulators, and pulsing
 *   crimson aviation warning beacons.
 * - Giant Rotating Radar Dish: 19m wire-grid parabolic dish + feed-horn quadrupod mounted atop a
 *   walkable octagonal concrete Radar Pedestal Bunker (with synchronized spinning interior drive
 *   shaft), casting live rotating moonlight & spotlight stencil shadow volumes.
 * - Astronomical Observatory & Giant Telescope: 2-level walkable cylindrical Art Deco concrete
 *   observatory with curving stairs to an upper circular gallery ring, slotted silver-white
 *   hemispherical dome, and a 17.5m equatorial refracting telescope protruding through the slit.
 * - Barbed-Wire Perimeter Fence: Y-top steel posts, chain-link mesh, triple angled top barbed
 *   wire strands, coiled concertina wire rolls, 4 corner watchtowers, main south gate checkpoint,
 *   and a breached west fence gap where a WW1 tank crashed through.
 * - Old Broken WW1 Tanks: 5 rusted, battered Great War wrecks (3 rhomboidal Mark IV heavy tanks
 *   with side sponsons, ditching beams, and snapped tracks + 2 Renault FT-17 light tanks with
 *   trench tails and askew turrets) scattered across craters, berms, the fence breach, and a
 *   field-repair salvage hoist.
 */

const MAX_VISIBLE_DIST = 320.0;
const MAX_TOWER_VISIBLE_DIST = 460.0;
const MAX_SHADOW_DIST = 265.0;
const MAX_SHADOW_DIST_SQ = MAX_SHADOW_DIST * MAX_SHADOW_DIST;
const NEAR_REGION_DIST = 620.0;

const FLOOR_PAD_Y = 0.03;
const BUNKER_FLOOR_Y = 0.14;
const BUNKER_A_ROOF_Y = 4.90;
const OBS_GALLERY_Y = 5.60;
const WATCHTOWER_DECK_Y = 8.70;
const MASTER_TOWER_LX = 72.0;
const MASTER_TOWER_LZ = -56.0;
const MASTER_TOWER_TOP_Y = 78.0;
const MASTER_TOWER_DECK_HALF = 2.10;

export interface ObservatoryTelescopeState {
  azimuth: number;
  altitude: number;
  compassDeg: number;
  altDeg: number;
  dirX: number;
  dirY: number;
  dirZ: number;
  slewSpeed: number;
}

export interface ScienceInstallationSystem {
  group: THREE.Group;
  shadowVolumeGroup: THREE.Group;
  colliders: CollisionBox[];
  skyObstacles: CollisionBox[];
  lightAnchors: LightAnchor[];
  coneLights: ConeLightData[];
  surfaceOccluders: StaticOccluderRecord[];
  rainShelters: RainShelterBox[];
  ladders: WorldLadder[];
  update: (
    delta: number,
    elapsed: number,
    playerPos: THREE.Vector3,
    visibleOnSurface: boolean
  ) => void;
  isNearRegion: () => boolean;
  hasVisibleDynamicCasters: () => boolean;
  getGroundHeightAt: (x: number, z: number, currentFootY: number) => number | null;
  getLandmarkLabelAt: (x: number, y: number, z: number) => string | null;
  isNearTelescopeSeat: (x: number, footY: number, z: number) => boolean;
  slewTelescope: (
    azInput: number,
    altInput: number,
    brisk: boolean,
    delta: number
  ) => { dAz: number; dAlt: number; slewSpeed: number };
  getTelescopeState: (out: ObservatoryTelescopeState) => ObservatoryTelescopeState;
  computeTelescopeSeatEyeWorld: (out: THREE.Vector3) => void;
  computeTelescopeEyepieceWorld: (out: THREE.Vector3) => void;
  computeTelescopeExitWorldPos: (out: THREE.Vector3) => void;
  appendShadowOccluders: DynamicTrainOccluderAppender;
  appendDirectionalShadowOccluders: DynamicTrainDirectionalOccluderAppender;
  dispose: () => void;
}

interface SpatialChunk {
  group: THREE.Group;
  shadowMesh: THREE.Mesh | null;
  centerX: number;
  centerZ: number;
  radiusPad: number;
  maxVisibleDist?: number;
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

function makeRepeatTex(
  canvas: HTMLCanvasElement,
  isColor: boolean,
  repX = 1,
  repY = 1
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repX, repY);
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

function makeClampTex(canvas: HTMLCanvasElement, isColor = true): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/** Board-formed weathered bunker concrete with tie-rod dimples, rust drips & formwork joints. */
function createBunkerConcreteTextures(
  regTex: <T extends THREE.Texture>(t: T) => T
): { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture } {
  const w = 256;
  const h = 256;
  const [c, ctx] = makeCanvas(w, h);
  const [bc, bctx] = makeCanvas(w, h);
  const rng = mulberry32(90911);

  ctx.fillStyle = '#6d6b64';
  ctx.fillRect(0, 0, w, h);
  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, w, h);

  // Horizontal timber formwork bands
  const bands = 8;
  const bandH = h / bands;
  for (let i = 0; i < bands; i++) {
    const y = i * bandH;
    const shade = 98 + Math.floor(rng() * 18);
    ctx.fillStyle = `rgb(${shade}, ${shade - 2}, ${shade - 8})`;
    ctx.fillRect(0, y, w, bandH);
    ctx.fillStyle = 'rgba(28, 26, 22, 0.45)';
    ctx.fillRect(0, y, w, 2);
    bctx.fillStyle = '#3c3c3c';
    bctx.fillRect(0, y, w, 2);
  }

  // Vertical form panel joints & form-tie holes with subtle rust streaks
  for (let vx = 0; vx < w; vx += 128) {
    ctx.fillStyle = 'rgba(30, 28, 24, 0.35)';
    ctx.fillRect(vx, 0, 2, h);
    bctx.fillStyle = '#484848';
    bctx.fillRect(vx, 0, 2, h);
  }
  for (let ty = 16; ty < h; ty += 64) {
    for (let tx = 32; tx < w; tx += 64) {
      ctx.fillStyle = 'rgba(26, 24, 20, 0.65)';
      ctx.beginPath();
      ctx.arc(tx, ty, 3, 0, Math.PI * 2);
      ctx.fill();
      bctx.fillStyle = '#242424';
      bctx.beginPath();
      bctx.arc(tx, ty, 3, 0, Math.PI * 2);
      bctx.fill();
      // Faint rust/water drip below form tie
      const drip = ctx.createLinearGradient(tx, ty, tx, ty + 28);
      drip.addColorStop(0, 'rgba(92, 54, 30, 0.36)');
      drip.addColorStop(1, 'rgba(92, 54, 30, 0)');
      ctx.fillStyle = drip;
      ctx.fillRect(tx - 2, ty + 2, 4, 28);
    }
  }

  // Mottled weathering & mineral streaks
  for (let i = 0; i < 420; i++) {
    const x = rng() * w;
    const y = rng() * h;
    const sz = 2 + rng() * 10;
    ctx.fillStyle =
      rng() > 0.5 ? 'rgba(42, 40, 35, 0.14)' : 'rgba(155, 150, 138, 0.12)';
    ctx.fillRect(x, y, sz, sz * (0.6 + rng() * 1.4));
    bctx.fillStyle = rng() > 0.5 ? 'rgba(96,96,96,0.22)' : 'rgba(154,154,154,0.22)';
    bctx.fillRect(x, y, sz * 0.7, sz * 0.7);
  }

  return {
    map: regTex(makeRepeatTex(c, true, 1, 1)),
    bumpMap: regTex(makeRepeatTex(bc, false, 1, 1)),
  };
}

/** Riveted military olive-rust armor plate texture for broken WW1 tanks & blast doors. */
function createRivetedArmorTextures(
  regTex: <T extends THREE.Texture>(t: T) => T,
  baseHex: string,
  rustDensity = 0.6
): { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture } {
  const w = 256;
  const h = 256;
  const [c, ctx] = makeCanvas(w, h);
  const [bc, bctx] = makeCanvas(w, h);
  const rng = mulberry32(baseHex.charCodeAt(2) * 773 + Math.round(rustDensity * 997));

  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, w, h);
  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, w, h);

  // Armor plate seams
  for (const s of [0, 128]) {
    ctx.fillStyle = 'rgba(18, 16, 14, 0.52)';
    ctx.fillRect(0, s, w, 3);
    ctx.fillRect(s, 0, 3, h);
    bctx.fillStyle = '#2c2c2c';
    bctx.fillRect(0, s, w, 3);
    bctx.fillRect(s, 0, 3, h);
  }

  // Rows of heavy WW1 dome-head rivets along plate perimeters
  for (const base of [0, 128]) {
    for (let p = 10; p < 122; p += 16) {
      for (const [rx, ry] of [
        [base + p, base + 9],
        [base + p, base + 120],
        [base + 9, base + p],
        [base + 120, base + p],
      ]) {
        ctx.fillStyle = 'rgba(20, 18, 16, 0.55)';
        ctx.beginPath();
        ctx.arc(rx + 1, ry + 1, 3.0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(165, 158, 142, 0.36)';
        ctx.beginPath();
        ctx.arc(rx, ry, 2.4, 0, Math.PI * 2);
        ctx.fill();
        bctx.fillStyle = '#dcdcdc';
        bctx.beginPath();
        bctx.arc(rx, ry, 2.8, 0, Math.PI * 2);
        bctx.fill();
      }
    }
  }

  // Heavy rust blooms, scorched streaks & dried scrub mud splatter
  const patchCount = Math.floor(85 * rustDensity);
  for (let i = 0; i < patchCount; i++) {
    const rx = rng() * w;
    const ry = rng() * h;
    const rw = 8 + rng() * 38;
    const rh = 10 + rng() * 44;
    const pick = rng();
    ctx.fillStyle =
      pick < 0.5
        ? `rgba(112, 48, 22, ${0.28 + rng() * 0.34})`
        : pick < 0.8
          ? `rgba(74, 34, 18, ${0.26 + rng() * 0.32})`
          : `rgba(136, 114, 78, ${0.18 + rng() * 0.24})`;
    ctx.fillRect(rx, ry, rw, rh);
  }

  return {
    map: regTex(makeRepeatTex(c, true, 1, 1)),
    bumpMap: regTex(makeRepeatTex(bc, false, 1, 1)),
  };
}

/** Semi-transparent diamond chain-link fence wire texture. */
function createChainLinkTexture(regTex: <T extends THREE.Texture>(t: T) => T): THREE.CanvasTexture {
  const s = 128;
  const [c, ctx] = makeCanvas(s, s);
  ctx.clearRect(0, 0, s, s);

  ctx.strokeStyle = 'rgba(148, 152, 146, 0.82)';
  ctx.lineWidth = 2.6;
  const step = 16;
  for (let i = -s; i <= s * 2; i += step) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + s, s);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(i, s);
    ctx.lineTo(i + s, 0);
    ctx.stroke();
  }
  // Subtle rust flecks on wire intersections
  ctx.strokeStyle = 'rgba(110, 62, 34, 0.45)';
  ctx.lineWidth = 1.6;
  for (let y = 0; y < s; y += 32) {
    ctx.beginPath();
    ctx.moveTo(0, y + 8);
    ctx.lineTo(s, y + 8);
    ctx.stroke();
  }

  return regTex(makeRepeatTex(c, true, 1, 1));
}

/** Weathered stenciled metal signage (gate arch, bunker designations, danger plaques). */
function createStenciledSignTexture(
  regTex: <T extends THREE.Texture>(t: T) => T,
  title: string,
  subtitle: string,
  accentHex = '#d8a63e',
  bgHex = '#2a2d28',
  canvasW = 1024
): THREE.CanvasTexture {
  const w = canvasW;
  const h = 192;
  const [c, ctx] = makeCanvas(w, h);
  const rng = mulberry32(title.length * 131 + subtitle.length * 53);

  ctx.fillStyle = bgHex;
  ctx.fillRect(0, 0, w, h);

  // Hazard border stripes top & bottom
  ctx.fillStyle = accentHex;
  ctx.fillRect(0, 0, w, 14);
  ctx.fillRect(0, h - 14, w, 14);
  ctx.fillStyle = '#1d1e1b';
  for (let x = -24; x < w + 24; x += 38) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + 16, 0);
    ctx.lineTo(x + 4, 14);
    ctx.lineTo(x - 12, 14);
    ctx.closePath();
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(x, h - 14);
    ctx.lineTo(x + 16, h - 14);
    ctx.lineTo(x + 4, h);
    ctx.lineTo(x - 12, h);
    ctx.closePath();
    ctx.fill();
  }

  ctx.strokeStyle = 'rgba(218, 212, 192, 0.45)';
  ctx.lineWidth = 3;
  ctx.strokeRect(14, 22, w - 28, h - 44);

  const maxTextW = w - 84;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  let titleSize = 54;
  ctx.font = `bold ${titleSize}px "Courier New", monospace`;
  const measuredTitle = ctx.measureText(title).width;
  if (measuredTitle > maxTextW) {
    titleSize = Math.max(24, Math.floor((titleSize * maxTextW) / measuredTitle));
    ctx.font = `bold ${titleSize}px "Courier New", monospace`;
  }
  ctx.fillStyle = '#e8e2cc';
  ctx.fillText(title, w * 0.5, 76, maxTextW);

  let subSize = 30;
  ctx.font = `bold ${subSize}px "Courier New", monospace`;
  const measuredSub = ctx.measureText(subtitle).width;
  if (measuredSub > maxTextW) {
    subSize = Math.max(16, Math.floor((subSize * maxTextW) / measuredSub));
    ctx.font = `bold ${subSize}px "Courier New", monospace`;
  }
  ctx.fillStyle = accentHex;
  ctx.fillText(subtitle, w * 0.5, 130, maxTextW);

  // Weathering rust & grit flecks
  for (let i = 0; i < 65; i++) {
    ctx.fillStyle =
      rng() > 0.45 ? 'rgba(98, 48, 24, 0.28)' : 'rgba(20, 20, 18, 0.24)';
    ctx.fillRect(rng() * w, rng() * h, 8 + rng() * 32, 3 + rng() * 14);
  }

  return regTex(makeClampTex(c, true));
}

/** Illuminated green-amber 1930s radar plotting map table texture. */
function createRadarMapTexture(regTex: <T extends THREE.Texture>(t: T) => T): THREE.CanvasTexture {
  const s = 512;
  const [c, ctx] = makeCanvas(s, s);
  const cx = s * 0.5;
  const cy = s * 0.5;

  const bg = ctx.createRadialGradient(cx, cy, 14, cx, cy, s * 0.5);
  bg.addColorStop(0, '#133b2e');
  bg.addColorStop(0.68, '#0c2720');
  bg.addColorStop(1, '#071612');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, s, s);

  // Concentric range rings
  ctx.strokeStyle = 'rgba(104, 224, 168, 0.48)';
  ctx.lineWidth = 2;
  for (const r of [56, 112, 168, 224]) {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Azimuth spokes
  for (let a = 0; a < 12; a++) {
    const ang = (a / 12) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(ang) * 238, cy + Math.sin(ang) * 238);
    ctx.stroke();
  }

  // Stylized Metropolis coastline & scrubland sector contours
  ctx.strokeStyle = 'rgba(218, 190, 96, 0.55)';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(48, 372);
  ctx.quadraticCurveTo(185, 344, 305, 362);
  ctx.quadraticCurveTo(400, 378, 464, 345);
  ctx.stroke();

  // Radar sweep wedge
  const sweepGrad = ctx.createRadialGradient(cx, cy, 10, cx, cy, 224);
  sweepGrad.addColorStop(0, 'rgba(130, 255, 185, 0.36)');
  sweepGrad.addColorStop(1, 'rgba(130, 255, 185, 0.04)');
  ctx.fillStyle = sweepGrad;
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.arc(cx, cy, 224, -0.95, -0.35);
  ctx.closePath();
  ctx.fill();

  // Glowing blips (airships, mountains, Sector IX)
  const blips: Array<[number, number, string]> = [
    [cx + 68, cy - 86, 'AER-01'],
    [cx - 94, cy - 42, 'SIG-4'],
    [cx + 124, cy + 52, 'COAST-S'],
    [cx - 32, cy - 148, 'ALP-N'],
  ];
  ctx.font = 'bold 14px "Courier New", monospace';
  for (const [bx, by, lbl] of blips) {
    ctx.fillStyle = '#9dffb8';
    ctx.beginPath();
    ctx.arc(bx, by, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(170, 255, 200, 0.85)';
    ctx.fillText(lbl, bx + 9, by + 4);
  }

  ctx.fillStyle = '#e8c86a';
  ctx.font = 'bold 16px "Courier New", monospace';
  ctx.textAlign = 'center';
  ctx.fillText('METROPOLIS SECTOR IX · TELEMETRY GRID', cx, 32);

  // Cracked glass impact & darkened burnt phosphor quadrant on the old plotting table
  ctx.fillStyle = 'rgba(6, 12, 10, 0.72)';
  ctx.beginPath();
  ctx.moveTo(cx + 88, cy + 72);
  ctx.lineTo(s, cy + 20);
  ctx.lineTo(s, s);
  ctx.lineTo(cx + 22, s);
  ctx.closePath();
  ctx.fill();
  const impX = cx + 92;
  const impY = cy + 78;
  ctx.strokeStyle = 'rgba(210, 245, 232, 0.75)';
  ctx.lineWidth = 2.0;
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2 + 0.2;
    const rLen = 44 + (i % 3) * 42;
    ctx.beginPath();
    ctx.moveTo(impX, impY);
    ctx.lineTo(impX + Math.cos(a) * rLen * 0.55, impY + Math.sin(a) * rLen * 0.55);
    ctx.lineTo(impX + Math.cos(a + 0.14) * rLen, impY + Math.sin(a + 0.14) * rLen);
    ctx.stroke();
  }

  return regTex(makeClampTex(c, true));
}

/**
 * Procedural circular 1930s PPI CRT radar screen texture:
 * - 'cracked_lit': flickering emerald-green circular scope with radial spiderweb glass fracture,
 *   dead burnt phosphor wedge, and static interference arcs.
 * - 'shattered_dead': dark broken cathode-ray tube with missing jagged glass cavity and dust.
 */
function createBrokenRadarScopeTexture(
  regTex: <T extends THREE.Texture>(t: T) => T,
  variant: 'cracked_lit' | 'shattered_dead'
): THREE.CanvasTexture {
  const s = 256;
  const [c, ctx] = makeCanvas(s, s);
  const cx = s * 0.5;
  const cy = s * 0.5;
  const r = s * 0.47;

  ctx.fillStyle = '#080c0a';
  ctx.fillRect(0, 0, s, s);

  if (variant === 'cracked_lit') {
    const bg = ctx.createRadialGradient(cx, cy, 8, cx, cy, r);
    bg.addColorStop(0, '#144935');
    bg.addColorStop(0.65, '#0b2c20');
    bg.addColorStop(1, '#05140e');
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();

    // Etched range rings & crosshairs
    ctx.strokeStyle = 'rgba(116, 245, 178, 0.52)';
    ctx.lineWidth = 1.6;
    for (const frac of [0.28, 0.54, 0.80, 0.96]) {
      ctx.beginPath();
      ctx.arc(cx, cy, r * frac, 0, Math.PI * 2);
      ctx.stroke();
    }
    for (let a = 0; a < 8; a++) {
      const ang = (a / 8) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(ang) * r, cy + Math.sin(ang) * r);
      ctx.stroke();
    }

    // Glitching emerald sweep & static blips
    const sweep = ctx.createRadialGradient(cx, cy, 4, cx, cy, r);
    sweep.addColorStop(0, 'rgba(145, 255, 195, 0.62)');
    sweep.addColorStop(1, 'rgba(105, 255, 175, 0.08)');
    ctx.fillStyle = sweep;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, r, -1.35, -0.55);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#a8ffd0';
    for (const [bx, by, br] of [
      [cx - 34, cy - 42, 4.5],
      [cx + 46, cy - 18, 3.8],
      [cx - 58, cy + 28, 3.2],
      [cx + 12, cy - 68, 4.0],
    ] as const) {
      ctx.beginPath();
      ctx.arc(bx, by, br, 0, Math.PI * 2);
      ctx.fill();
    }

    // Burnt dead phosphor wedge on lower-right where glass cracked
    ctx.fillStyle = 'rgba(6, 12, 10, 0.88)';
    ctx.beginPath();
    ctx.moveTo(cx + 26, cy + 24);
    ctx.lineTo(cx + r, cy - 12);
    ctx.lineTo(cx + r, cy + r);
    ctx.lineTo(cx - 18, cy + r);
    ctx.closePath();
    ctx.fill();

    // Crisp spiderweb glass cracks radiating from impact point
    const ix = cx + 28;
    const iy = cy + 26;
    ctx.strokeStyle = 'rgba(218, 255, 236, 0.88)';
    ctx.lineWidth = 2.0;
    for (let k = 0; k < 11; k++) {
      const a = (k / 11) * Math.PI * 2 + 0.17;
      const len = 34 + (k % 3) * 32;
      ctx.beginPath();
      ctx.moveTo(ix, iy);
      ctx.lineTo(ix + Math.cos(a) * len * 0.5, iy + Math.sin(a) * len * 0.5);
      ctx.lineTo(ix + Math.cos(a + 0.16) * len, iy + Math.sin(a + 0.16) * len);
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(200, 240, 224, 0.65)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(ix, iy, 18, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(ix, iy, 36, 0.2, 4.6);
    ctx.stroke();
  } else {
    // Dead shattered CRT tube
    const bg = ctx.createRadialGradient(cx, cy, 10, cx, cy, r);
    bg.addColorStop(0, '#171f1b');
    bg.addColorStop(0.7, '#0f1412');
    bg.addColorStop(1, '#060807');
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();

    // Faint dead etched glass reticule
    ctx.strokeStyle = 'rgba(92, 108, 98, 0.28)';
    ctx.lineWidth = 1.4;
    for (const frac of [0.3, 0.6, 0.9]) {
      ctx.beginPath();
      ctx.arc(cx, cy, r * frac, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Jagged black hole where CRT glass shattered inward
    const hx = cx - 12;
    const hy = cy + 6;
    ctx.fillStyle = '#030404';
    ctx.beginPath();
    ctx.moveTo(hx - 28, hy - 18);
    ctx.lineTo(hx + 6, hy - 34);
    ctx.lineTo(hx + 34, hy - 8);
    ctx.lineTo(hx + 22, hy + 28);
    ctx.lineTo(hx - 16, hy + 32);
    ctx.lineTo(hx - 36, hy + 6);
    ctx.closePath();
    ctx.fill();

    // Bright glass shard rims & spiderweb fractures across dead face
    ctx.strokeStyle = 'rgba(182, 198, 190, 0.78)';
    ctx.lineWidth = 2.0;
    ctx.stroke();
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2 + 0.25;
      const len = 56 + (k % 3) * 28;
      ctx.beginPath();
      ctx.moveTo(hx + Math.cos(a) * 18, hy + Math.sin(a) * 18);
      ctx.lineTo(hx + Math.cos(a + 0.08) * len, hy + Math.sin(a + 0.08) * len);
      ctx.stroke();
    }
    // Scorch & dust smears
    ctx.fillStyle = 'rgba(54, 42, 30, 0.32)';
    ctx.beginPath();
    ctx.arc(cx + 32, cy - 38, 34, 0, Math.PI * 2);
    ctx.fill();
  }

  // Outer dark bevel shadow ring
  ctx.strokeStyle = '#181c1a';
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.stroke();

  return regTex(makeClampTex(c, true));
}

/** 1930s vacuum-tube oscilloscope & dial console face texture. */
function createConsolePanelTexture(regTex: <T extends THREE.Texture>(t: T) => T): THREE.CanvasTexture {
  const w = 512;
  const h = 256;
  const [c, ctx] = makeCanvas(w, h);

  ctx.fillStyle = '#262b28';
  ctx.fillRect(0, 0, w, h);

  // Subtle rack dividers
  ctx.strokeStyle = '#121513';
  ctx.lineWidth = 4;
  ctx.strokeRect(4, 4, w - 8, h - 8);
  ctx.beginPath();
  ctx.moveTo(174, 4);
  ctx.lineTo(174, h - 4);
  ctx.moveTo(342, 4);
  ctx.lineTo(342, h - 4);
  ctx.stroke();

  // Left circular CRT oscilloscope
  ctx.fillStyle = '#0c2b1e';
  ctx.beginPath();
  ctx.arc(88, 92, 54, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#5a635c';
  ctx.lineWidth = 6;
  ctx.stroke();

  // Glowing green waveform
  ctx.strokeStyle = '#7dffb2';
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  for (let x = -46; x <= 46; x += 3) {
    const wy = Math.sin(x * 0.22) * 20 * Math.cos(x * 0.05) + Math.sin(x * 0.55) * 6;
    if (x === -46) ctx.moveTo(88 + x, 92 + wy);
    else ctx.lineTo(88 + x, 92 + wy);
  }
  ctx.stroke();

  // Middle bank of 4 glowing warm analog gauges
  for (let row = 0; row < 2; row++) {
    for (let col = 0; col < 2; col++) {
      const gx = 216 + col * 82;
      const gy = 68 + row * 82;
      ctx.fillStyle = '#d6c89e';
      ctx.beginPath();
      ctx.arc(gx, gy, 27, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#3c3a32';
      ctx.lineWidth = 4;
      ctx.stroke();
      ctx.strokeStyle = '#8b2416';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(gx, gy);
      ctx.lineTo(gx + Math.cos(-1.1 + row * 0.7 + col * 0.9) * 21, gy + Math.sin(-1.1 + row * 0.7 + col * 0.9) * 21);
      ctx.stroke();
    }
  }

  // Right frequency tuner & indicator lamps
  ctx.fillStyle = '#1b1a14';
  ctx.fillRect(362, 34, 126, 62);
  ctx.fillStyle = '#d99a3e';
  ctx.fillRect(370, 56, 110, 18);
  ctx.fillStyle = '#331d0c';
  for (let tx = 376; tx <= 474; tx += 10) {
    ctx.fillRect(tx, 56, 2, 18);
  }
  const lampCols = ['#ff4c2c', '#4cff8a', '#ffbb3c', '#4cff8a'];
  for (let i = 0; i < 4; i++) {
    ctx.fillStyle = lampCols[i];
    ctx.beginPath();
    ctx.arc(378 + i * 32, 134, 8, 0, Math.PI * 2);
    ctx.fill();
  }

  // Bottom row of brass knobs & toggle switches
  for (let x = 28; x < w - 20; x += 38) {
    ctx.fillStyle = '#161816';
    ctx.beginPath();
    ctx.arc(x, 214, 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#9c8b5c';
    ctx.fillRect(x - 2, 205, 4, 10);
  }

  return regTex(makeClampTex(c, true));
}

/** Slate chalkboard with ionosphere / radar / celestial physics sketches. */
function createChalkboardTexture(
  regTex: <T extends THREE.Texture>(t: T) => T,
  mode: 'radar' | 'astronomy'
): THREE.CanvasTexture {
  const w = 512;
  const h = 256;
  const [c, ctx] = makeCanvas(w, h);
  ctx.fillStyle = '#1c2420';
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = 'rgba(222, 224, 212, 0.72)';
  ctx.fillStyle = 'rgba(226, 228, 216, 0.8)';
  ctx.lineWidth = 2;

  if (mode === 'radar') {
    ctx.font = 'bold 20px "Courier New", monospace';
    ctx.fillText('IONOSPHERE ECHO · ARRAY IX', 22, 34);
    ctx.font = '15px "Courier New", monospace';
    ctx.fillText('f = 42.6 MHz   lambda = 7.04 m', 22, 66);
    ctx.fillText('R = c * dt / 2   az = +0.24 rad/s', 22, 92);
    ctx.fillText('PARABOLA FOCAL LENGTH: 7.40 m', 22, 118);
    // Parabolic dish sketch
    ctx.beginPath();
    ctx.arc(385, 130, 76, 0.65 * Math.PI, 1.35 * Math.PI);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(318, 130);
    ctx.lineTo(445, 130);
    ctx.moveTo(335, 86);
    ctx.lineTo(418, 130);
    ctx.lineTo(335, 174);
    ctx.stroke();
    // Sine wave at bottom
    ctx.beginPath();
    for (let x = 22; x < 280; x += 4) {
      const y = 192 + Math.sin(x * 0.08) * 24;
      if (x === 22) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  } else {
    ctx.font = 'bold 20px "Courier New", monospace';
    ctx.fillText('METROPOLIS OBSERVATORY · EPOCH 1936', 22, 34);
    ctx.font = '15px "Courier New", monospace';
    ctx.fillText('RA 05h 55m 10s   DEC +07d 24m', 22, 66);
    ctx.fillText('OBJECTIVE D = 920 mm   F/15.2', 22, 92);
    // Celestial orbits & constellation diagram
    ctx.beginPath();
    ctx.ellipse(365, 145, 92, 54, -0.25, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(365, 145, 18, 0, Math.PI * 2);
    ctx.stroke();
    const stars = [
      [54, 152],
      [96, 178],
      [144, 146],
      [188, 184],
      [230, 158],
    ];
    ctx.beginPath();
    for (let i = 0; i < stars.length; i++) {
      const [sx, sy] = stars[i];
      if (i === 0) ctx.moveTo(sx, sy);
      else ctx.lineTo(sx, sy);
    }
    ctx.stroke();
    for (const [sx, sy] of stars) {
      ctx.beginPath();
      ctx.arc(sx, sy, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  return regTex(makeClampTex(c, true));
}

/** Build a watertight CCW outward OccluderTemplate for the rotating parabolic radar dish & cradle. */
function buildRadarDishOccluderTemplate(): OccluderTemplate {
  const pos: number[] = [];
  const idx: number[] = [];

  // Closed tapered prism along +Y (strictly CCW outward) in turntable local space
  const appendPrismY = (
    rBot: number,
    rTop: number,
    yBot: number,
    yTop: number,
    segs: number
  ) => {
    const base = pos.length / 3;
    pos.push(0, yBot, 0); // base + 0: bottom center
    pos.push(0, yTop, 0); // base + 1: top center
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      pos.push(rBot * ca, yBot, -rBot * sa);
    }
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      pos.push(rTop * ca, yTop, -rTop * sa);
    }
    const botStart = base + 2;
    const topStart = base + 2 + segs;
    for (let i = 0; i < segs; i++) {
      const next = (i + 1) % segs;
      // Top cap (+Y) & bottom cap (-Y)
      idx.push(base + 1, topStart + i, topStart + next);
      idx.push(base + 0, botStart + next, botStart + i);
      // Outward side quad
      idx.push(botStart + i, botStart + next, topStart + next);
      idx.push(botStart + i, topStart + next, topStart + i);
    }
  };

  // Turntable circular ring gear & angled steel A-frame trunnion yoke (y = 0 at RADAR_DECK_Y)
  appendPrismY(4.5, 4.3, 0.0, 0.92, 12);
  appendBoxToRaw(pos, idx, 1.05, 7.6, 2.2, -3.1, 4.3, 0, 0, -0.08);
  appendBoxToRaw(pos, idx, 1.05, 7.6, 2.2, 3.1, 4.3, 0, 0, 0.08);
  appendBoxToRaw(pos, idx, 1.2, 1.35, 1.45, -3.55, 8.15, 0);
  appendBoxToRaw(pos, idx, 1.2, 1.35, 1.45, 3.55, 8.15, 0);
  appendBoxToRaw(pos, idx, 6.8, 1.1, 1.5, 0, 7.85, 0);

  // Parabolic dish sub-group tilted 22° upward around X (dish center at (0, 8.4, 0))
  const tilt = -0.38; // rotateX(-0.38): +Z tilts UP (+Y)
  const ct = Math.cos(tilt);
  const st = Math.sin(tilt);
  const pushDishVertex = (x: number, y: number, z: number) => {
    pos.push(x, y * ct - z * st + 8.4, y * st + z * ct);
  };

  const appendTiltedBox = (
    w: number,
    h: number,
    d: number,
    lx: number,
    ly: number,
    lz: number
  ) => {
    const baseVert = pos.length / 3;
    appendBoxToRaw(pos, idx, w, h, d, lx, ly, lz);
    for (let v = baseVert; v < pos.length / 3; v++) {
      const y = pos[v * 3 + 1];
      const z = pos[v * 3 + 2];
      pos[v * 3 + 1] = y * ct - z * st + 8.4;
      pos[v * 3 + 2] = y * st + z * ct;
    }
  };

  // Closed tapered prism along dishLocal +Z (strictly CCW outward)
  const appendTiltedPrismZ = (
    r0: number,
    r1: number,
    z0: number,
    z1: number,
    segs: number
  ) => {
    const base = pos.length / 3;
    pushDishVertex(0, 0, z0); // base + 0: back center (-Z)
    pushDishVertex(0, 0, z1); // base + 1: front center (+Z)
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      pushDishVertex(r0 * Math.cos(a), r0 * Math.sin(a), z0);
    }
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      pushDishVertex(r1 * Math.cos(a), r1 * Math.sin(a), z1);
    }
    const bStart = base + 2;
    const fStart = base + 2 + segs;
    for (let i = 0; i < segs; i++) {
      const next = (i + 1) % segs;
      idx.push(base + 1, fStart + i, fStart + next);
      idx.push(base + 0, bStart + next, bStart + i);
      idx.push(bStart + i, bStart + next, fStart + next);
      idx.push(bStart + i, fStart + next, fStart + i);
    }
  };

  // Watertight oriented beam between two dishLocal endpoints (right-handed basis => strictly CCW outward)
  const boxTris = [
    4, 5, 6, 4, 6, 7, // +F
    1, 0, 3, 1, 3, 2, // -F
    5, 1, 2, 5, 2, 6, // +U
    0, 4, 7, 0, 7, 3, // -U
    7, 6, 2, 7, 2, 3, // +V
    0, 1, 5, 0, 5, 4, // -V
  ];
  const cornerSigns: [number, number, number][] = [
    [-1, -1, -1],
    [1, -1, -1],
    [1, 1, -1],
    [-1, 1, -1],
    [-1, -1, 1],
    [1, -1, 1],
    [1, 1, 1],
    [-1, 1, 1],
  ];
  const appendTiltedBeam = (
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    halfW: number,
    halfH: number,
    extend = 0
  ) => {
    const dx = bx - ax;
    const dy = by - ay;
    const dz = bz - az;
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-4) return;
    const fx = dx / len;
    const fy = dy / len;
    const fz = dz / len;
    // Reference vector not collinear with F
    let rx = 0;
    let ry = 0;
    let rz = 1;
    if (Math.abs(fz) > 0.9) {
      rx = 1;
      ry = 0;
      rz = 0;
    }
    // U = normalize(R x F)
    let ux = ry * fz - rz * fy;
    let uy = rz * fx - rx * fz;
    let uz = rx * fy - ry * fx;
    const uLen = Math.hypot(ux, uy, uz);
    ux /= uLen;
    uy /= uLen;
    uz /= uLen;
    // V = F x U => det([U, V, F]) = +1
    const vx = fy * uz - fz * uy;
    const vy = fz * ux - fx * uz;
    const vz = fx * uy - fy * ux;

    const mx = (ax + bx) * 0.5;
    const my = (ay + by) * 0.5;
    const mz = (az + bz) * 0.5;
    const hl = len * 0.5 + extend;

    const base = pos.length / 3;
    for (let c = 0; c < 8; c++) {
      const [sx, sy, sz] = cornerSigns[c];
      const ox = sx * halfW;
      const oy = sy * halfH;
      const oz = sz * hl;
      pushDishVertex(
        mx + ox * ux + oy * vx + oz * fx,
        my + ox * uy + oy * vy + oz * fy,
        mz + ox * uz + oy * vz + oz * fz
      );
    }
    for (let t = 0; t < boxTris.length; t++) {
      idx.push(base + boxTris[t]);
    }
  };

  const dishRadius = 9.5;
  const dishDepth = 2.65;
  const focalZ = 7.45;

  // Rear counterweight housing & central cylindrical spider hub
  appendTiltedBox(4.6, 2.6, 2.4, 0, 0, -3.2);
  appendTiltedPrismZ(2.35, 2.1, -1.3, -0.1, 10);

  // 16 curved radial parabolic truss ribs (3 parabolic segments each) + 8 rear diagonal backing struts
  const numRibs = 16;
  const ribFracs = [0.2, 0.48, 0.75, 1.0];
  for (let i = 0; i < numRibs; i++) {
    const ang = (i / numRibs) * Math.PI * 2;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    for (let s = 0; s < ribFracs.length - 1; s++) {
      const f0 = ribFracs[s];
      const f1 = ribFracs[s + 1];
      appendTiltedBeam(
        ca * f0 * dishRadius,
        sa * f0 * dishRadius,
        f0 * f0 * dishDepth,
        ca * f1 * dishRadius,
        sa * f1 * dishRadius,
        f1 * f1 * dishDepth,
        0.13,
        0.13,
        0.05
      );
    }
    if (i % 2 === 0) {
      appendTiltedBeam(
        ca * 1.9,
        sa * 1.9,
        -2.2,
        ca * (dishRadius * 0.78),
        sa * (dishRadius * 0.78),
        0.78 * 0.78 * dishDepth,
        0.11,
        0.11,
        0.04
      );
    }
  }

  // 5 concentric circular steel reflector rings (aligned with the 16 radial ribs)
  const ringSpecs: [number, number][] = [
    [0.24, 0.11],
    [0.44, 0.11],
    [0.64, 0.11],
    [0.84, 0.12],
    [1.0, 0.18],
  ];
  for (let rIdx = 0; rIdx < ringSpecs.length; rIdx++) {
    const [frac, halfR] = ringSpecs[rIdx];
    const rr = frac * dishRadius;
    const rz = frac * frac * dishDepth;
    for (let i = 0; i < numRibs; i++) {
      const a0 = (i / numRibs) * Math.PI * 2;
      const a1 = ((i + 1) / numRibs) * Math.PI * 2;
      appendTiltedBeam(
        Math.cos(a0) * rr,
        Math.sin(a0) * rr,
        rz,
        Math.cos(a1) * rr,
        Math.sin(a1) * rr,
        rz,
        halfR,
        halfR,
        0.06
      );
    }
  }

  // 4 converging quadrupod feed-horn struts + flared brass feed horn & copper emitter assembly
  for (let q = 0; q < 4; q++) {
    const qa = (q / 4) * Math.PI * 2 + Math.PI * 0.25;
    appendTiltedBeam(
      Math.cos(qa) * 5.6,
      Math.sin(qa) * 5.6,
      0.35 * dishDepth,
      Math.cos(qa) * 0.42,
      Math.sin(qa) * 0.42,
      focalZ,
      0.12,
      0.12,
      0.06
    );
  }
  appendTiltedPrismZ(0.52, 1.15, focalZ - 1.21, focalZ - 0.49, 8);
  appendTiltedPrismZ(0.88, 0.65, focalZ - 0.675, focalZ + 0.72, 8);

  return buildOccluderTemplate(pos, idx);
}

/**
 * Exact parallel-slit hemisphere dome shell for one side (`side = +1` or `-1`),
 * carving a constant-width vertical observing slot `|x| >= halfSlitW` from horizon
 * cleanly past zenith so high-altitude telescope slews are 100% unobstructed.
 */
function buildParallelSlitDomeGeo(
  radius: number,
  halfSlitW: number,
  side: -1 | 1,
  flipInward: boolean,
  uTile: number,
  vTile: number,
  nAlpha = 12,
  nBeta = 20
): THREE.BufferGeometry {
  const alphaMin = Math.asin(THREE.MathUtils.clamp(halfSlitW / radius, 0.01, 0.98));
  const alphaMax = Math.PI * 0.5;
  const cols = nBeta + 1;
  const rows = nAlpha + 1;
  const positions = new Float32Array(rows * cols * 3);
  const normals = new Float32Array(rows * cols * 3);
  const uvs = new Float32Array(rows * cols * 2);
  const indices: number[] = [];

  const nSign = flipInward ? -1 : 1;
  for (let ia = 0; ia <= nAlpha; ia++) {
    const fa = ia / nAlpha;
    const a = alphaMin + (alphaMax - alphaMin) * fa;
    const sinA = Math.sin(a);
    const cosA = Math.cos(a);
    const rSlice = radius * cosA;
    const x = side * radius * sinA;
    for (let ib = 0; ib <= nBeta; ib++) {
      const fb = ib / nBeta;
      const b = fb * Math.PI;
      const y = rSlice * Math.sin(b);
      const z = rSlice * Math.cos(b);
      const vi = ia * cols + ib;
      positions[vi * 3] = x;
      positions[vi * 3 + 1] = y;
      positions[vi * 3 + 2] = z;
      normals[vi * 3] = (x / radius) * nSign;
      normals[vi * 3 + 1] = (y / radius) * nSign;
      normals[vi * 3 + 2] = (z / radius) * nSign;
      uvs[vi * 2] = fb * uTile;
      uvs[vi * 2 + 1] = fa * vTile;
    }
  }

  // Verify CCW outward winding: for side=+1 outward, (i00, i10, i11) & (i00, i11, i01)
  const normalOrder = (side === 1) !== flipInward;
  for (let ia = 0; ia < nAlpha; ia++) {
    for (let ib = 0; ib < nBeta; ib++) {
      const i00 = ia * cols + ib;
      const i10 = (ia + 1) * cols + ib;
      const i01 = ia * cols + (ib + 1);
      const i11 = (ia + 1) * cols + (ib + 1);
      if (normalOrder) {
        indices.push(i00, i10, i11, i00, i11, i01);
      } else {
        indices.push(i00, i11, i10, i00, i01, i11);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

/**
 * Curved riveted-steel rear dome shutter bridging `x in [-halfSlitW, +halfSlitW]`
 * from `betaStart` (past zenith on the rear side) down to the rear horizon (`beta = PI`).
 */
function buildRearSlitShutterGeo(
  radius: number,
  halfSlitW: number,
  betaStart: number,
  flipInward: boolean,
  uTile: number,
  vTile: number,
  nX = 4,
  nBeta = 8
): THREE.BufferGeometry {
  const cols = nX + 1;
  const rows = nBeta + 1;
  const positions = new Float32Array(rows * cols * 3);
  const normals = new Float32Array(rows * cols * 3);
  const uvs = new Float32Array(rows * cols * 2);
  const indices: number[] = [];
  const nSign = flipInward ? -1 : 1;

  for (let ib = 0; ib <= nBeta; ib++) {
    const fb = ib / nBeta;
    const b = betaStart + (Math.PI - betaStart) * fb;
    const sinB = Math.sin(b);
    const cosB = Math.cos(b);
    for (let ix = 0; ix <= nX; ix++) {
      const fx = ix / nX;
      const x = THREE.MathUtils.lerp(-halfSlitW, halfSlitW, fx);
      const rSlice = Math.sqrt(Math.max(0.01, radius * radius - x * x));
      const y = rSlice * sinB;
      const z = rSlice * cosB;
      const vi = ib * cols + ix;
      positions[vi * 3] = x;
      positions[vi * 3 + 1] = y;
      positions[vi * 3 + 2] = z;
      normals[vi * 3] = (x / radius) * nSign;
      normals[vi * 3 + 1] = (y / radius) * nSign;
      normals[vi * 3 + 2] = (z / radius) * nSign;
      uvs[vi * 2] = fx * uTile;
      uvs[vi * 2 + 1] = fb * vTile;
    }
  }

  // dP/db = (0, r cos b, -r sin b), dP/dx = (1, ~0, ~0) -> dP/db x dP/dx = (0, -r sin b, -r cos b) = -outward!
  // So outward CCW uses (i00, i11, i10) and (i00, i01, i11) when !flipInward.
  for (let ib = 0; ib < nBeta; ib++) {
    for (let ix = 0; ix < nX; ix++) {
      const i00 = ib * cols + ix;
      const i10 = (ib + 1) * cols + ix;
      const i01 = ib * cols + (ix + 1);
      const i11 = (ib + 1) * cols + (ix + 1);
      if (!flipInward) {
        indices.push(i00, i11, i10, i00, i01, i11);
      } else {
        indices.push(i00, i10, i11, i00, i11, i01);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

/**
 * Watertight CCW-outward occluder for the rotating slotted observatory dome.
 * Built from overlapping closed curved box facets so moonlight casts accurate live rotating
 * shadows while beaming cleanly straight through the open front-to-zenith observing slit.
 */
function buildObservatoryDomeOccluderTemplate(
  domeR: number,
  halfSlitW: number,
  rearBetaStart: number
): OccluderTemplate {
  const pos: number[] = [];
  const idx: number[] = [];
  const boxTris = [
    4, 5, 6, 4, 6, 7, // +F
    1, 0, 3, 1, 3, 2, // -F
    5, 1, 2, 5, 2, 6, // +U
    0, 4, 7, 0, 7, 3, // -U
    7, 6, 2, 7, 2, 3, // +V
    0, 1, 5, 0, 5, 4, // -V
  ];
  const cornerSigns: [number, number, number][] = [
    [-1, -1, -1],
    [1, -1, -1],
    [1, 1, -1],
    [-1, 1, -1],
    [-1, -1, 1],
    [1, -1, 1],
    [1, 1, 1],
    [-1, 1, 1],
  ];

  const appendShellSlab = (
    cx: number,
    cy: number,
    cz: number,
    nx: number,
    ny: number,
    nz: number,
    tx: number,
    ty: number,
    tz: number,
    halfU: number,
    halfV: number,
    halfThick: number
  ) => {
    // Basis: U = tangent1, V = N x U, F = N (outward) -> det([U, V, F]) = +1
    const uLen = Math.hypot(tx, ty, tz);
    if (uLen < 1e-4) return;
    const ux = tx / uLen;
    const uy = ty / uLen;
    const uz = tz / uLen;
    // Orthogonalize U against N
    const dotUN = ux * nx + uy * ny + uz * nz;
    let ox = ux - dotUN * nx;
    let oy = uy - dotUN * ny;
    let oz = uz - dotUN * nz;
    const oLen = Math.hypot(ox, oy, oz);
    if (oLen < 1e-4) return;
    ox /= oLen;
    oy /= oLen;
    oz /= oLen;
    // V = N x O -> det([O, V, N]) = +1
    const vx = ny * oz - nz * oy;
    const vy = nz * ox - nx * oz;
    const vz = nx * oy - ny * ox;

    const base = pos.length / 3;
    for (let c = 0; c < 8; c++) {
      const [sx, sy, sz] = cornerSigns[c];
      pos.push(
        cx + sx * halfU * ox + sy * halfV * vx + sz * halfThick * nx,
        cy + sx * halfU * oy + sy * halfV * vy + sz * halfThick * ny,
        cz + sx * halfU * oz + sy * halfV * vz + sz * halfThick * nz
      );
    }
    for (let t = 0; t < boxTris.length; t++) {
      idx.push(base + boxTris[t]);
    }
  };

  const midR = domeR - 0.35;
  const alphaMin = Math.asin(THREE.MathUtils.clamp((halfSlitW + 0.12) / midR, 0.01, 0.95));
  const alphaMax = Math.PI * 0.48;
  const nA = 3;
  const nB = 5;

  for (const side of [-1, 1] as const) {
    for (let ia = 0; ia < nA; ia++) {
      const a0 = alphaMin + ((alphaMax - alphaMin) * ia) / nA;
      const a1 = alphaMin + ((alphaMax - alphaMin) * (ia + 1)) / nA;
      const aMid = (a0 + a1) * 0.5;
      const halfArcA = midR * (a1 - a0) * 0.54;
      const rSlice = midR * Math.cos(aMid);
      for (let ib = 0; ib < nB; ib++) {
        const b0 = (Math.PI * ib) / nB;
        const b1 = (Math.PI * (ib + 1)) / nB;
        const bMid = (b0 + b1) * 0.5;
        const halfArcB = Math.max(0.55, rSlice * (b1 - b0) * 0.55);
        const nx = side * Math.sin(aMid);
        const ny = Math.cos(aMid) * Math.sin(bMid);
        const nz = Math.cos(aMid) * Math.cos(bMid);
        // Tangent along beta
        const tx = 0;
        const ty = Math.cos(bMid);
        const tz = -Math.sin(bMid);
        appendShellSlab(
          nx * midR,
          ny * midR,
          nz * midR,
          nx,
          ny,
          nz,
          tx,
          ty,
          tz,
          halfArcB,
          halfArcA,
          0.36
        );
      }
    }
  }

  // Closed rear shutter cap slabs behind the open zenith slit
  const nRear = 2;
  for (let ib = 0; ib < nRear; ib++) {
    const b0 = rearBetaStart + ((Math.PI - rearBetaStart) * ib) / nRear;
    const b1 = rearBetaStart + ((Math.PI - rearBetaStart) * (ib + 1)) / nRear;
    const bMid = (b0 + b1) * 0.5;
    const nx = 0;
    const ny = Math.sin(bMid);
    const nz = Math.cos(bMid);
    appendShellSlab(
      0,
      ny * midR,
      nz * midR,
      nx,
      ny,
      nz,
      1,
      0,
      0,
      halfSlitW + 0.35,
      midR * (b1 - b0) * 0.55,
      0.36
    );
  }

  return buildOccluderTemplate(pos, idx);
}

/**
 * Watertight CCW-outward octagonal prism occluder for the 17.5m refracting telescope barrel
 * in `obsTubeGroup` local space (pointing along +Z from s = -4.6 to s = +13.1).
 */
function buildObservatoryTubeOccluderTemplate(): OccluderTemplate {
  const pos: number[] = [];
  const idx: number[] = [];
  const segs = 8;
  const z0 = -4.6;
  const z1 = 13.1;
  const r0 = 0.68;
  const r1 = 0.72;
  const base = 0;
  for (let i = 0; i < segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    pos.push(Math.cos(a) * r0, Math.sin(a) * r0, z0);
  }
  for (let i = 0; i < segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    pos.push(Math.cos(a) * r1, Math.sin(a) * r1, z1);
  }
  const c0 = base + segs * 2;
  const c1 = c0 + 1;
  pos.push(0, 0, z0);
  pos.push(0, 0, z1);
  for (let i = 0; i < segs; i++) {
    const ni = (i + 1) % segs;
    const b0 = base + i;
    const b1 = base + ni;
    const t0 = base + segs + i;
    const t1 = base + segs + ni;
    // Outward radial normal is (+cos a, +sin a, 0); b0 -> b1 is +theta, b0 -> t0 is +Z,
    // (+theta) x (+Z) = +radial -> CCW outward: (b0, b1, t1) and (b0, t1, t0)
    idx.push(b0, b1, t1, b0, t1, t0);
    // -Z cap: (c0, b1, b0) -> outward -Z
    idx.push(c0, b1, b0);
    // +Z cap: (c1, t0, t1) -> outward +Z
    idx.push(c1, t0, t1);
  }
  return buildOccluderTemplate(pos, idx);
}

export function createScienceInstallationSystem(
  mats: MaterialLibrary,
  seed: number
): ScienceInstallationSystem {
  const group = new THREE.Group();
  group.name = 'SecretScienceInstallation';
  const shadowVolumeGroup = new THREE.Group();
  shadowVolumeGroup.name = 'SecretScienceInstallationShadows';

  const ownedGeos: THREE.BufferGeometry[] = [];
  const ownedMats: THREE.Material[] = [];
  const ownedTexs: THREE.Texture[] = [];

  const regGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    ownedGeos.push(g);
    return g;
  };
  const regMat = <T extends THREE.Material>(m: T): T => {
    mats.applyDistanceFade(m);
    ownedMats.push(m);
    return m;
  };
  const regRawMat = <T extends THREE.Material>(m: T): T => {
    ownedMats.push(m);
    return m;
  };
  const regTex = <T extends THREE.Texture>(t: T): T => {
    ownedTexs.push(t);
    return t;
  };

  const CX = SCIENCE_BASE_CENTER_X;
  const CZ = SCIENCE_BASE_CENTER_Z;
  const PAD_Y = getScienceBasePlateauY(seed);

  const colliders: CollisionBox[] = [];
  const skyObstacles: CollisionBox[] = [];
  const lightAnchors: LightAnchor[] = [];
  const coneLights: ConeLightData[] = [];
  const surfaceOccluders: StaticOccluderRecord[] = [];
  const rainShelters: RainShelterBox[] = [];
  const ladders: WorldLadder[] = [];
  const spatialChunks: SpatialChunk[] = [];

  const prism8Occluder = createClosedPrismOccluderTemplate(1, 1, 1, 8);
  const prism12Occluder = createClosedPrismOccluderTemplate(1, 1, 1, 12);
  const triPrismOccluder = createTriangularPrismOccluderTemplate();
  const radarDishOccluderTemplate = buildRadarDishOccluderTemplate();
  const obsDomeOccluderTemplate = buildObservatoryDomeOccluderTemplate(12.45, 2.24, Math.PI * 0.64);
  const obsTubeOccluderTemplate = buildObservatoryTubeOccluderTemplate();

  const _occlQuat = new THREE.Quaternion();
  const _occlEuler = new THREE.Euler();
  const _occlScale = new THREE.Vector3();
  const _occlPos = new THREE.Vector3();

  // =========================================================================
  // 1. Owned Procedural Textures & Materials
  // =========================================================================
  const concTex = createBunkerConcreteTextures(regTex);
  const bunkerConcreteMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xb6b3a8,
      map: concTex.map,
      bumpMap: concTex.bumpMap,
      bumpScale: 0.14,
      roughness: 0.92,
      metalness: 0.04,
    })
  );
  const bunkerDarkConcreteMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x7b7972,
      map: concTex.map,
      bumpMap: concTex.bumpMap,
      bumpScale: 0.16,
      roughness: 0.95,
      metalness: 0.05,
    })
  );
  const apronConcreteMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x868278,
      map: concTex.map,
      bumpMap: concTex.bumpMap,
      bumpScale: 0.10,
      roughness: 0.96,
      metalness: 0.02,
    })
  );
  const bunkerBermMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x7a765c,
      map: mats.countryTextures.scrubGrass.map,
      bumpMap: mats.countryTextures.scrubGrass.bumpMap,
      bumpScale: 0.18,
      roughness: 0.97,
      metalness: 0.0,
    })
  );
  const craterDirtMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x6f624e,
      map: mats.countryTextures.rockyDirt.map,
      bumpMap: mats.countryTextures.rockyDirt.bumpMap,
      bumpScale: 0.22,
      roughness: 0.98,
      metalness: 0.0,
    })
  );

  const oliveArmorTex = createRivetedArmorTextures(regTex, '#4c523c', 0.72);
  const tankOliveArmorMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x9c9e8a,
      map: oliveArmorTex.map,
      bumpMap: oliveArmorTex.bumpMap,
      bumpScale: 0.16,
      roughness: 0.86,
      metalness: 0.34,
    })
  );
  const ochreArmorTex = createRivetedArmorTextures(regTex, '#6b5a3f', 0.85);
  const tankOchreArmorMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xa4947a,
      map: ochreArmorTex.map,
      bumpMap: ochreArmorTex.bumpMap,
      bumpScale: 0.18,
      roughness: 0.88,
      metalness: 0.28,
    })
  );
  const slateSteelTex = createRivetedArmorTextures(regTex, '#434b50', 0.42);
  const blastSteelMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x889196,
      map: slateSteelTex.map,
      bumpMap: slateSteelTex.bumpMap,
      bumpScale: 0.14,
      roughness: 0.72,
      metalness: 0.56,
    })
  );
  const rustSteelMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x6c422a,
      roughness: 0.88,
      metalness: 0.38,
    })
  );
  const darkIronMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x2e3133,
      roughness: 0.74,
      metalness: 0.62,
    })
  );
  const galvSteelMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x8d9396,
      roughness: 0.62,
      metalness: 0.58,
    })
  );
  const towerSteelRedMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x8f3a2b,
      roughness: 0.76,
      metalness: 0.42,
    })
  );
  const towerSteelIvoryMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xc2bcb0,
      roughness: 0.74,
      metalness: 0.36,
    })
  );
  const domeSilverMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xbec4c8,
      map: slateSteelTex.map,
      bumpMap: slateSteelTex.bumpMap,
      bumpScale: 0.08,
      roughness: 0.48,
      metalness: 0.58,
    })
  );
  // Dedicated dark riveted interior dome lining (used on explicit inward-facing inner shell)
  const domeInteriorMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x6c767c,
      map: slateSteelTex.map,
      bumpMap: slateSteelTex.bumpMap,
      bumpScale: 0.14,
      roughness: 0.72,
      metalness: 0.44,
    })
  );
  // Visible placeholder material for static shadow-volume meshes (hitInvisible has visible:false, which skips stencil passes!)
  const shadowPlaceholderMat = regRawMat(
    new THREE.MeshBasicMaterial({
      colorWrite: false,
      depthWrite: false,
    })
  );
  const telescopeIvoryMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xd6d0c0,
      roughness: 0.42,
      metalness: 0.26,
    })
  );
  const obsLeatherMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x5c1f1b,
      roughness: 0.62,
      metalness: 0.08,
    })
  );
  const obsDialMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xf4dca4,
      emissive: 0xc9923a,
      emissiveIntensity: 0.72,
      roughness: 0.28,
      metalness: 0.18,
    })
  );
  const copperCoilMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xa65f34,
      roughness: 0.42,
      metalness: 0.78,
    })
  );
  const brassTrimMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xb6934a,
      roughness: 0.36,
      metalness: 0.82,
    })
  );
  const porcelainMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xd8d6cc,
      roughness: 0.24,
      metalness: 0.08,
    })
  );
  const hazardYellowMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xc99c2c,
      roughness: 0.74,
      metalness: 0.16,
    })
  );
  const crateWoodMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x7e6442,
      roughness: 0.90,
      metalness: 0.04,
    })
  );
  const lensGlassMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x1a3846,
      emissive: 0x0b1f2a,
      emissiveIntensity: 0.4,
      roughness: 0.12,
      metalness: 0.35,
    })
  );
  const chainLinkTex = createChainLinkTexture(regTex);
  const chainLinkMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x9fa6a0,
      map: chainLinkTex,
      transparent: true,
      alphaTest: 0.22,
      side: THREE.DoubleSide,
      roughness: 0.65,
      metalness: 0.55,
    })
  );
  const radarMeshMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x9aa4a8,
      map: chainLinkTex,
      transparent: true,
      alphaTest: 0.18,
      side: THREE.DoubleSide,
      roughness: 0.52,
      metalness: 0.65,
    })
  );
  const radarMapTex = createRadarMapTexture(regTex);
  const radarMapMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: radarMapTex,
      emissive: 0x52c48c,
      emissiveMap: radarMapTex,
      emissiveIntensity: 0.85,
      roughness: 0.28,
      metalness: 0.12,
    })
  );
  const consoleTex = createConsolePanelTexture(regTex);
  const consolePanelMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xd8dfd8,
      map: consoleTex,
      emissive: 0x74b888,
      emissiveMap: consoleTex,
      emissiveIntensity: 0.42,
      roughness: 0.54,
      metalness: 0.22,
    })
  );
  const brokenRadarLitTex = createBrokenRadarScopeTexture(regTex, 'cracked_lit');
  const brokenRadarLitMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: brokenRadarLitTex,
      emissive: 0x62e8a4,
      emissiveMap: brokenRadarLitTex,
      emissiveIntensity: 0.92,
      roughness: 0.20,
      metalness: 0.18,
    })
  );
  const brokenRadarDeadTex = createBrokenRadarScopeTexture(regTex, 'shattered_dead');
  const brokenRadarDeadMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xb6beb8,
      map: brokenRadarDeadTex,
      roughness: 0.24,
      metalness: 0.34,
    })
  );
  const radarChalkMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xd8ded8,
      map: createChalkboardTexture(regTex, 'radar'),
      roughness: 0.92,
      metalness: 0.0,
    })
  );
  const astroChalkMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xd8ded8,
      map: createChalkboardTexture(regTex, 'astronomy'),
      roughness: 0.92,
      metalness: 0.0,
    })
  );
  const warmLampBulbMat = regMat(
    new THREE.MeshBasicMaterial({
      color: 0xffd28a,
    })
  );
  const greenLampBulbMat = regMat(
    new THREE.MeshBasicMaterial({
      color: 0x86f2b2,
    })
  );
  // Animated materials (cloned/owned so safe to modulate every frame)
  const aviationBeaconMat = regRawMat(
    new THREE.MeshBasicMaterial({
      color: 0xff2818,
      fog: true,
    })
  );
  const radarFeedBeaconMat = regMat(
    new THREE.MeshBasicMaterial({
      color: 0xffa834,
    })
  );
  const teslaCoronaMat = regMat(
    new THREE.MeshBasicMaterial({
      color: 0x78a8ff,
      transparent: true,
      opacity: 0.62,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );

  // Stenciled sign materials
  const mainGateSignMat = regMat(
    new THREE.MeshStandardMaterial({
      map: createStenciledSignTexture(
        regTex,
        'METROPOLIS PROVING GROUND',
        'SECTOR IX · RESTRICTED SCIENCE INSTALLATION',
        '#d9a438',
        '#252924',
        1280
      ),
      roughness: 0.78,
      metalness: 0.28,
    })
  );
  const bunkerASignMat = regMat(
    new THREE.MeshStandardMaterial({
      map: createStenciledSignTexture(
        regTex,
        'BUNKER ALPHA',
        'COMMAND · RADAR PLOTTING & TELEMETRY',
        '#72c894',
        '#232824'
      ),
      roughness: 0.80,
      metalness: 0.24,
    })
  );
  const bunkerBSignMat = regMat(
    new THREE.MeshStandardMaterial({
      map: createStenciledSignTexture(
        regTex,
        'BUNKER BETA',
        'DANGER · HIGH VOLTAGE RADIO & POWER',
        '#df8c34',
        '#292522'
      ),
      roughness: 0.80,
      metalness: 0.24,
    })
  );
  const bunkerCSignMat = regMat(
    new THREE.MeshStandardMaterial({
      map: createStenciledSignTexture(
        regTex,
        'BUNKER GAMMA',
        'ORDNANCE OBSERVATION · PROVING FIELD',
        '#d4a842',
        '#282722'
      ),
      roughness: 0.80,
      metalness: 0.24,
    })
  );
  const obsSignMat = regMat(
    new THREE.MeshStandardMaterial({
      map: createStenciledSignTexture(
        regTex,
        'SECTOR IX OBSERVATORY',
        '920mm EQUATORIAL REFRACTOR',
        '#a8c4d8',
        '#21272d'
      ),
      roughness: 0.76,
      metalness: 0.26,
    })
  );
  const dangerFenceSignMat = regMat(
    new THREE.MeshStandardMaterial({
      map: createStenciledSignTexture(
        regTex,
        'RESTRICTED AREA',
        'KEEP OUT · BARBED WIRE & HIGH VOLTAGE',
        '#d84830',
        '#292220'
      ),
      roughness: 0.82,
      metalness: 0.22,
    })
  );

  // =========================================================================
  // 2. Shared Geometry & Shadow-Caster Builders
  // =========================================================================
  const addCollider = (
    lx: number,
    lz: number,
    halfX: number,
    halfZ: number,
    maxLy: number,
    minLy = -1.0
  ) => {
    colliders.push({
      minX: CX + lx - halfX,
      maxX: CX + lx + halfX,
      minZ: CZ + lz - halfZ,
      maxZ: CZ + lz + halfZ,
      minY: PAD_Y + minLy,
      maxY: PAD_Y + maxLy,
    });
  };

  const addRotatedCollider = (
    lx: number,
    lz: number,
    halfX: number,
    halfZ: number,
    yaw: number,
    maxLy: number,
    minLy = -1.0
  ) => {
    const obb = localRotatedBoxToWorldOBB(
      CX + lx,
      CZ + lz,
      yaw,
      0,
      0,
      halfX,
      halfZ,
      PAD_Y + maxLy,
      PAD_Y + minLy
    );
    colliders.push(obb);
  };

  const addRainShelter = (
    minLx: number,
    maxLx: number,
    minLz: number,
    maxLz: number,
    roofLy: number,
    floorLy = -0.2
  ) => {
    rainShelters.push({
      minX: CX + minLx,
      maxX: CX + maxLx,
      minZ: CZ + minLz,
      maxZ: CZ + maxLz,
      minY: PAD_Y + floorLy,
      maxY: PAD_Y + roofLy,
    });
  };

  const addLightAnchor = (
    lx: number,
    ly: number,
    lz: number,
    color: number,
    intensity: number,
    distance: number,
    pulseRate = 0.0
  ): LightAnchor => {
    const anchor: LightAnchor = {
      worldPos: new THREE.Vector3(CX + lx, PAD_Y + ly, CZ + lz),
      color,
      baseIntensity: intensity,
      distance,
      decay: 1.6,
      phase: (lx * 0.37 + lz * 0.23) % (Math.PI * 2),
      isUnderground: false,
      ...(pulseRate > 0 ? { pulseRate, pulseMinFactor: 0.86 } : {}),
    };
    lightAnchors.push(anchor);
    return anchor;
  };

  let nextSpotConeId = 0;
  const addSpotCone = (
    lx: number,
    ly: number,
    lz: number,
    dirX: number,
    dirY: number,
    dirZ: number,
    outerAngle: number,
    penumbra: number,
    range: number,
    color: number,
    intensity: number
  ) => {
    const innerAngle = outerAngle * (1.0 - THREE.MathUtils.clamp(penumbra, 0.05, 0.85));
    coneLights.push({
      id: `science_spot_${nextSpotConeId++}`,
      origin: new THREE.Vector3(CX + lx, PAD_Y + ly, CZ + lz),
      direction: new THREE.Vector3(dirX, dirY, dirZ).normalize(),
      cosInner: Math.cos(innerAngle),
      cosOuter: Math.cos(outerAngle),
      sinOuter: Math.sin(outerAngle),
      range,
      color,
      intensity,
      isUnderground: false,
      isOutdoorSpotlight: true,
    });
  };

  interface ChunkCtx {
    tmpGroup: THREE.Group;
    tmpGeos: THREE.BufferGeometry[];
    casters: StaticShadowCaster[];
    addBox: (
      mat: THREE.Material,
      lx: number,
      ly: number,
      lz: number,
      w: number,
      h: number,
      d: number,
      opts?: {
        rx?: number;
        ry?: number;
        rz?: number;
        uvTile?: number;
        castShadow?: boolean;
        occluder?: boolean;
      }
    ) => THREE.Mesh;
    addCyl: (
      mat: THREE.Material,
      lx: number,
      ly: number,
      lz: number,
      rTop: number,
      rBot: number,
      h: number,
      segs: number,
      opts?: {
        rx?: number;
        ry?: number;
        rz?: number;
        castShadow?: boolean;
        occluder?: boolean;
      }
    ) => THREE.Mesh;
    addCasterBox: (
      lx: number,
      ly: number,
      lz: number,
      w: number,
      h: number,
      d: number,
      rx?: number,
      ry?: number,
      rz?: number,
      registerSurfaceOccluder?: boolean
    ) => void;
    addCasterTemplate: (
      template: OccluderTemplate,
      lx: number,
      ly: number,
      lz: number,
      sx: number,
      sy: number,
      sz: number,
      rx?: number,
      ry?: number,
      rz?: number,
      registerSurfaceOccluder?: boolean
    ) => void;
    addLineBar: (
      mat: THREE.Material,
      x0: number,
      y0: number,
      z0: number,
      x1: number,
      y1: number,
      z1: number,
      radius: number,
      segs?: number,
      castShadow?: boolean
    ) => void;
  }

  const makeChunkCtx = (): ChunkCtx => {
    const tmpGroup = new THREE.Group();
    const tmpGeos: THREE.BufferGeometry[] = [];
    const casters: StaticShadowCaster[] = [];

    const addCasterTemplate = (
      template: OccluderTemplate,
      lx: number,
      ly: number,
      lz: number,
      sx: number,
      sy: number,
      sz: number,
      rx = 0,
      ry = 0,
      rz = 0,
      registerSurfaceOccluder = false
    ) => {
      _occlEuler.set(rx, ry, rz, 'YXZ');
      _occlQuat.setFromEuler(_occlEuler);
      _occlPos.set(CX + lx, PAD_Y + ly, CZ + lz);
      _occlScale.set(sx, sy, sz);
      const matrix = new THREE.Matrix4().compose(_occlPos, _occlQuat, _occlScale);
      const caster: StaticShadowCaster = { template, matrix };
      casters.push(caster);
      if (registerSurfaceOccluder) {
        surfaceOccluders.push(buildStaticOccluderRecord(caster));
      }
    };

    const addCasterBox = (
      lx: number,
      ly: number,
      lz: number,
      w: number,
      h: number,
      d: number,
      rx = 0,
      ry = 0,
      rz = 0,
      registerSurfaceOccluder = false
    ) => {
      addCasterTemplate(
        UNIT_BOX_OCCLUDER,
        lx,
        ly,
        lz,
        w,
        h,
        d,
        rx,
        ry,
        rz,
        registerSurfaceOccluder
      );
    };

    const addBox: ChunkCtx['addBox'] = (mat, lx, ly, lz, w, h, d, opts) => {
      const g = new THREE.BoxGeometry(w, h, d);
      if (opts?.uvTile && opts.uvTile > 0) {
        applyBoxWorldUVs(g, w, h, d, opts.uvTile);
      }
      tmpGeos.push(g);
      const m = new THREE.Mesh(g, mat);
      m.position.set(CX + lx, PAD_Y + ly, CZ + lz);
      if (opts?.rx || opts?.ry || opts?.rz) {
        m.rotation.set(opts.rx ?? 0, opts.ry ?? 0, opts.rz ?? 0, 'YXZ');
      }
      tmpGroup.add(m);
      if (opts?.castShadow) {
        addCasterBox(
          lx,
          ly,
          lz,
          w,
          h,
          d,
          opts.rx ?? 0,
          opts.ry ?? 0,
          opts.rz ?? 0,
          !!opts.occluder
        );
      }
      return m;
    };

    const addCyl: ChunkCtx['addCyl'] = (mat, lx, ly, lz, rTop, rBot, h, segs, opts) => {
      const g = new THREE.CylinderGeometry(rTop, rBot, h, segs);
      tmpGeos.push(g);
      const m = new THREE.Mesh(g, mat);
      m.position.set(CX + lx, PAD_Y + ly, CZ + lz);
      if (opts?.rx || opts?.ry || opts?.rz) {
        m.rotation.set(opts.rx ?? 0, opts.ry ?? 0, opts.rz ?? 0, 'YXZ');
      }
      tmpGroup.add(m);
      if (opts?.castShadow) {
        const r = Math.max(rTop, rBot);
        addCasterTemplate(
          segs >= 10 ? prism12Occluder : prism8Occluder,
          lx,
          ly,
          lz,
          r,
          h,
          r,
          opts.rx ?? 0,
          opts.ry ?? 0,
          opts.rz ?? 0,
          !!opts.occluder
        );
      }
      return m;
    };

    const _vA = new THREE.Vector3();
    const _vB = new THREE.Vector3();
    const _vMid = new THREE.Vector3();
    const _vDir = new THREE.Vector3();
    const _up = new THREE.Vector3(0, 1, 0);
    const _q = new THREE.Quaternion();

    const addLineBar: ChunkCtx['addLineBar'] = (
      mat,
      x0,
      y0,
      z0,
      x1,
      y1,
      z1,
      radius,
      segs = 6,
      castShadow = false
    ) => {
      _vA.set(CX + x0, PAD_Y + y0, CZ + z0);
      _vB.set(CX + x1, PAD_Y + y1, CZ + z1);
      _vDir.subVectors(_vB, _vA);
      const len = _vDir.length();
      if (len < 0.01) return;
      _vMid.addVectors(_vA, _vB).multiplyScalar(0.5);
      _vDir.divideScalar(len);
      _q.setFromUnitVectors(_up, _vDir);

      const g = new THREE.CylinderGeometry(radius, radius, len, segs);
      tmpGeos.push(g);
      const m = new THREE.Mesh(g, mat);
      m.position.copy(_vMid);
      m.quaternion.copy(_q);
      tmpGroup.add(m);

      if (castShadow && radius >= 0.09) {
        const matrix = new THREE.Matrix4().compose(
          _vMid,
          _q,
          new THREE.Vector3(radius * 1.9, len, radius * 1.9)
        );
        casters.push({ template: UNIT_BOX_OCCLUDER, matrix });
      }
    };

    return {
      tmpGroup,
      tmpGeos,
      casters,
      addBox,
      addCyl,
      addCasterBox,
      addCasterTemplate,
      addLineBar,
    };
  };

  const finalizeChunk = (
    ctx: ChunkCtx,
    centerLx: number,
    centerLz: number,
    radiusPad: number,
    maxVisibleDist?: number
  ) => {
    const chunkGroup = new THREE.Group();
    const parts = bakeGroupToParts(ctx.tmpGroup, regGeo);
    for (let i = 0; i < parts.length; i++) {
      const mesh = new THREE.Mesh(parts[i].geo, parts[i].mat);
      mesh.receiveShadow = true;
      chunkGroup.add(mesh);
    }
    for (let i = 0; i < ctx.tmpGeos.length; i++) {
      ctx.tmpGeos[i].dispose();
    }
    group.add(chunkGroup);

    let shadowMesh: THREE.Mesh | null = null;
    if (ctx.casters.length > 0) {
      const shGeo = buildStaticShadowVolumeGeometry(ctx.casters);
      if (shGeo) {
        regGeo(shGeo);
        shadowMesh = new THREE.Mesh(shGeo, shadowPlaceholderMat);
        shadowMesh.frustumCulled = false;
        shadowVolumeGroup.add(shadowMesh);
      }
    }

    spatialChunks.push({
      group: chunkGroup,
      shadowMesh,
      centerX: CX + centerLx,
      centerZ: CZ + centerLz,
      radiusPad,
      maxVisibleDist,
    });
  };

  /** Add a sloped earth berm banked against a bunker wall (trapezoidal prism, watertight shadow). */
  const addEarthBerm = (
    ctx: ChunkCtx,
    lx: number,
    lz: number,
    length: number,
    depth: number,
    height: number,
    yaw: number
  ) => {
    // Oriented so +Z is against the bunker wall (tall face), -Z slopes smoothly down to ground
    const g = new THREE.BufferGeometry();
    const hl = length * 0.5;
    const hd = depth * 0.5;
    const topZ = hd - 0.6;
    // 8-vertex sloped embankment prism with strictly CCW outward normals on every face
    const verts = new Float32Array([
      -hl, 0, -hd,       // 0: front-bot-left
      hl, 0, -hd,        // 1: front-bot-right
      hl, 0, hd,         // 2: back-bot-right
      -hl, 0, hd,        // 3: back-bot-left
      -hl, height, topZ, // 4: top-front-left
      hl, height, topZ,  // 5: top-front-right
      hl, height, hd,    // 6: top-back-right
      -hl, height, hd,   // 7: top-back-left
    ]);
    const indices = [
      // sloped front face (-Z facing up-outward)
      0, 5, 1, 0, 4, 5,
      // top narrow crest (+Y)
      4, 6, 5, 4, 7, 6,
      // back vertical face (+Z)
      2, 7, 3, 2, 6, 7,
      // left end cap (-X)
      3, 4, 0, 3, 7, 4,
      // right end cap (+X)
      1, 6, 2, 1, 5, 6,
      // bottom cap (-Y)
      0, 2, 3, 0, 1, 2,
    ];
    const uvs = new Float32Array([
      0, 0, length / 6, 0, length / 6, depth / 6, 0, depth / 6,
      0, depth / 8, length / 6, depth / 8, length / 6, depth / 6, 0, depth / 6,
    ]);
    g.setAttribute('position', new THREE.BufferAttribute(verts, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    g.setIndex(indices);
    g.computeVertexNormals();
    ctx.tmpGeos.push(g);

    const mesh = new THREE.Mesh(g, bunkerBermMat);
    mesh.position.set(CX + lx, PAD_Y - 0.04, CZ + lz);
    mesh.rotation.y = yaw;
    ctx.tmpGroup.add(mesh);

    // Watertight shadow volume matching the berm mass
    ctx.addCasterTemplate(
      triPrismOccluder,
      lx,
      height * 0.5,
      lz,
      length,
      height,
      depth,
      0,
      yaw,
      0,
      false
    );
    addRotatedCollider(lx, lz, hl, hd, yaw, height + 0.4);
  };

  /** Add a dim industrial caged bulkhead/ceiling light fixture + optional LightAnchor. */
  const addCageLamp = (
    ctx: ChunkCtx,
    lx: number,
    ly: number,
    lz: number,
    colorHex: number,
    intensity: number,
    dist: number,
    isGreen = false,
    withAnchor = true
  ) => {
    ctx.addCyl(darkIronMat, lx, ly + 0.14, lz, 0.16, 0.22, 0.14, 8);
    ctx.addCyl(isGreen ? greenLampBulbMat : warmLampBulbMat, lx, ly, lz, 0.10, 0.08, 0.18, 8);
    if (withAnchor) {
      addLightAnchor(lx, ly - 0.12, lz, colorHex, intensity, dist, 0.45);
    }
  };

  /** Add a detailed swung-open riveted steel bunker blast door (ribs, forged hinges, locking dog-wheel). */
  const addBlastDoorLeaf = (
    ctx: ChunkCtx,
    lx: number,
    ly: number,
    lz: number,
    width: number,
    height: number,
    thick: number,
    yaw: number,
    hingeSign: -1 | 1 = -1
  ) => {
    const doorGrp = new THREE.Group();
    doorGrp.position.set(CX + lx, PAD_Y + ly, CZ + lz);
    doorGrp.rotation.y = yaw;
    const addDP = (
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      x: number,
      y: number,
      z: number,
      rx = 0,
      ry = 0,
      rz = 0
    ) => {
      ctx.tmpGeos.push(geo);
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.rotation.set(rx, ry, rz);
      doorGrp.add(m);
    };
    // Main armored steel door leaf (width along X, height along Y, thickness along Z)
    addDP(new THREE.BoxGeometry(width, height, thick), blastSteelMat, 0, 0, 0);
    // Heavy perimeter bolted angle-iron frame & 3 horizontal blast stiffening ribs
    addDP(new THREE.BoxGeometry(width + 0.04, 0.12, thick + 0.06), darkIronMat, 0, height * 0.5 - 0.06, 0);
    addDP(new THREE.BoxGeometry(width + 0.04, 0.12, thick + 0.06), darkIronMat, 0, -height * 0.5 + 0.06, 0);
    for (const ryF of [-0.26, 0.0, 0.26]) {
      addDP(new THREE.BoxGeometry(width - 0.14, 0.11, thick + 0.07), darkIronMat, 0, height * ryF, 0);
    }
    // 3 heavy forged hinge pintles along the hinge edge
    const hx = hingeSign * (width * 0.5 - 0.04);
    for (const hyF of [-0.34, 0.0, 0.34]) {
      addDP(new THREE.CylinderGeometry(0.085, 0.085, 0.34, 8), darkIronMat, hx, height * hyF, 0);
      addDP(
        new THREE.BoxGeometry(0.52, 0.12, thick + 0.09),
        rustSteelMat,
        hx - hingeSign * 0.24,
        height * hyF,
        0
      );
    }
    // Central submarine-style circular locking dog-wheel on both faces
    const wx = -hingeSign * (width * 0.16);
    for (const wzSign of [-1, 1] as const) {
      const wz = wzSign * (thick * 0.5 + 0.09);
      addDP(new THREE.TorusGeometry(0.24, 0.028, 6, 12), brassTrimMat, wx, -0.05, wz);
      addDP(new THREE.CylinderGeometry(0.04, 0.04, 0.16, 6), darkIronMat, wx, -0.05, wzSign * (thick * 0.5 + 0.04), Math.PI * 0.5);
      addDP(new THREE.BoxGeometry(0.46, 0.032, 0.032), brassTrimMat, wx, -0.05, wz);
      addDP(new THREE.BoxGeometry(0.032, 0.46, 0.032), brassTrimMat, wx, -0.05, wz);
    }
    // Subtle hazard caution stripe on the latch edge
    addDP(
      new THREE.BoxGeometry(0.08, height * 0.62, thick + 0.02),
      hazardYellowMat,
      -hingeSign * (width * 0.5 - 0.07),
      0,
      0
    );
    ctx.tmpGroup.add(doorGrp);
    ctx.addCasterBox(lx, ly, lz, width, height, thick, 0, yaw, 0, false);
  };

  /** Add a stepped brutalist concrete wall buttress / blast pilaster with shadow caster. */
  const addConcreteButtress = (
    ctx: ChunkCtx,
    lx: number,
    lz: number,
    width: number,
    height: number,
    depth: number,
    yaw = 0
  ) => {
    // Lower wider plinth + main concrete pilaster + dark concrete sloped cap
    ctx.addBox(bunkerDarkConcreteMat, lx, 0.32, lz, width + 0.16, 0.64, depth + 0.16, {
      ry: yaw,
      uvTile: 2,
      castShadow: true,
    });
    ctx.addBox(bunkerConcreteMat, lx, height * 0.5, lz, width, height, depth, {
      ry: yaw,
      uvTile: 3,
      castShadow: true,
      occluder: true,
    });
    ctx.addBox(bunkerDarkConcreteMat, lx, height + 0.1, lz, width + 0.1, 0.2, depth + 0.1, {
      ry: yaw,
      uvTile: 2,
      castShadow: true,
    });
  };

  /** Add a wooden crate or stacked crate cluster. */
  const addCrate = (
    ctx: ChunkCtx,
    lx: number,
    ly: number,
    lz: number,
    w: number,
    h: number,
    d: number,
    yaw = 0,
    withCollider = true,
    castShadow = true
  ) => {
    ctx.addBox(crateWoodMat, lx, ly + h * 0.5, lz, w, h, d, {
      ry: yaw,
      uvTile: 2.2,
      castShadow,
    });
    // Dark steel corner bands
    ctx.addBox(darkIronMat, lx, ly + h * 0.14, lz, w + 0.03, 0.08, d + 0.03, { ry: yaw });
    ctx.addBox(darkIronMat, lx, ly + h * 0.86, lz, w + 0.03, 0.08, d + 0.03, { ry: yaw });
    if (withCollider) {
      addRotatedCollider(lx, lz, w * 0.5 + 0.06, d * 0.5 + 0.06, yaw, ly + h, ly - 0.1);
    }
  };

  /**
   * Add a 1930s 3D circular CRT PPI radar monitor (standing pedestal or benchtop)
   * with heavy steel chassis, cylindrical hood, brass bezel ring, tuning dials,
   * and either a cracked sputtering phosphor screen or a shattered dead glass tube.
   */
  const addBrokenRadarScopeUnit = (
    ctx: ChunkCtx,
    lx: number,
    ly: number,
    lz: number,
    yaw: number,
    variant: 'cracked_lit' | 'shattered_dead',
    opts?: { benchtop?: boolean; askew?: number; withCollider?: boolean }
  ) => {
    const benchtop = !!opts?.benchtop;
    const askew = opts?.askew ?? 0;
    const uGroup = new THREE.Group();
    uGroup.position.set(CX + lx, PAD_Y + ly, CZ + lz);
    uGroup.rotation.set(askew * 0.35, yaw, askew, 'YXZ');

    const pushU = (
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      x: number,
      y: number,
      z: number,
      rx = 0,
      ry = 0,
      rz = 0
    ) => {
      ctx.tmpGeos.push(geo);
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.rotation.set(rx, ry, rz);
      uGroup.add(m);
    };

    const scopeCenterY = benchtop ? 0.52 : 1.38;
    const scopeR = benchtop ? 0.30 : 0.42;

    if (!benchtop) {
      // Heavy riveted steel pedestal cabinet with sloped operator deck
      pushU(new THREE.BoxGeometry(1.18, 1.05, 0.96), blastSteelMat, 0, 0.525, 0);
      pushU(new THREE.BoxGeometry(1.24, 0.10, 1.04), darkIronMat, 0, 0.05, 0);
      // Sloped control shelf with brass rotary dials & toggle switches
      pushU(new THREE.BoxGeometry(1.14, 0.16, 0.42), darkIronMat, 0, 0.96, 0.56, 0.32);
      for (const kx of [-0.36, -0.14, 0.14, 0.36]) {
        pushU(new THREE.CylinderGeometry(0.055, 0.065, 0.08, 8), brassTrimMat, kx, 1.05, 0.62, 0.32);
      }
      // Upper CRT monitor turret box (tilted slightly back for comfortable viewing)
      pushU(new THREE.BoxGeometry(1.06, 0.92, 0.88), darkIronMat, 0, scopeCenterY, -0.04, -0.18);
    } else {
      // Compact benchtop radar oscilloscope housing
      pushU(new THREE.BoxGeometry(0.82, 0.78, 0.72), darkIronMat, 0, 0.44, -0.02, -0.14);
      for (const kx of [-0.26, 0, 0.26]) {
        pushU(new THREE.CylinderGeometry(0.04, 0.045, 0.07, 8), brassTrimMat, kx, 0.14, 0.36, Math.PI * 0.5);
      }
    }

    // Protruding cylindrical circular CRT visor hood + heavy brass bezel ring
    const hoodTilt = benchtop ? -0.14 : -0.18;
    const faceZ = benchtop ? 0.35 : 0.41;
    pushU(
      new THREE.TorusGeometry(scopeR, 0.045, 8, 22),
      brassTrimMat,
      0,
      scopeCenterY + 0.02,
      faceZ + 0.04,
      hoodTilt
    );
    // Deep circular rubber/steel glare hood around the CRT face
    pushU(
      new THREE.CylinderGeometry(scopeR + 0.03, scopeR + 0.01, 0.18, 20, 1, true),
      darkIronMat,
      0,
      scopeCenterY + 0.03,
      faceZ + 0.10,
      Math.PI * 0.5 + hoodTilt
    );
    // The circular CRT radar glass screen itself!
    const screenMat = variant === 'cracked_lit' ? brokenRadarLitMat : brokenRadarDeadMat;
    pushU(
      new THREE.CircleGeometry(scopeR - 0.015, 24),
      screenMat,
      0,
      scopeCenterY + 0.02,
      faceZ + 0.035,
      hoodTilt
    );
    // Dangling broken patch wire on damaged units
    if (variant === 'shattered_dead' || Math.abs(askew) > 0.02) {
      pushU(
        new THREE.CylinderGeometry(0.016, 0.016, 0.58, 5),
        copperCoilMat,
        0.34,
        scopeCenterY - 0.42,
        faceZ + 0.08,
        0.24,
        0,
        0.38
      );
    }

    ctx.tmpGroup.add(uGroup);

    if (!benchtop) {
      ctx.addCasterBox(lx, ly + 0.92, lz, 1.18, 1.84, 1.0, askew * 0.35, yaw, askew, true);
      if (opts?.withCollider !== false) {
        addRotatedCollider(lx, lz, 0.68, 0.62, yaw, ly + 1.95, ly - 0.1);
      }
    }
  };

  // =========================================================================
  // 3. CHUNK 1: Perimeter Barbed-Wire Fence, 4 Corner Watchtowers, Guard Gate & Roads
  // =========================================================================
  {
    const ctx = makeChunkCtx();

    // Compound concrete aprons & roads (slightly above PAD_Y so zero coplanar z-fighting)
    // Main N-S road from South Gate (+88) to Radar Pedestal (-36)
    ctx.addBox(apronConcreteMat, 0, FLOOR_PAD_Y * 0.5, 26, 12.0, FLOOR_PAD_Y, 126.0, { uvTile: 12 });
    // Main E-W boulevard (+20..+27) across the entire base
    ctx.addBox(apronConcreteMat, 0, FLOOR_PAD_Y * 0.5 + 0.004, 23.5, 184.0, FLOOR_PAD_Y, 7.2, {
      uvTile: 12,
    });
    // North courtyard apron around Bunker B & Radar Pedestal
    ctx.addBox(apronConcreteMat, 22, FLOOR_PAD_Y * 0.5 + 0.002, -16, 66.0, FLOOR_PAD_Y, 22.0, {
      uvTile: 12,
    });
    // West walkway connecting Bunker A to Observatory
    ctx.addBox(apronConcreteMat, -46, FLOOR_PAD_Y * 0.5 + 0.003, -28, 7.0, FLOOR_PAD_Y, 34.0, {
      uvTile: 10,
    });

    // Helper: straight barbed-wire security fence run with Y-outriggers, 3 top barbed strands,
    // chain-link wire mesh panels, concrete footings, and outer coiled concertina wire rolls
    const addFenceSegment = (
      x0: number,
      z0: number,
      x1: number,
      z1: number,
      outwardSign: 1 | -1,
      withConcertina = true,
      signInterval = 36
    ) => {
      const dx = x1 - x0;
      const dz = z1 - z0;
      const len = Math.hypot(dx, dz);
      if (len < 1.0) return;
      const ux = dx / len;
      const uz = dz / len;
      // Outward normal (rotated 90 deg)
      const nx = -uz * outwardSign;
      const nz = ux * outwardSign;
      const yaw = Math.atan2(dx, dz);

      const postSpacing = 6.0;
      const count = Math.max(2, Math.round(len / postSpacing));
      const step = len / count;

      for (let i = 0; i <= count; i++) {
        const px = x0 + ux * (i * step);
        const pz = z0 + uz * (i * step);
        // Concrete post footing
        ctx.addBox(bunkerDarkConcreteMat, px, 0.16, pz, 0.34, 0.36, 0.34);
        // Main vertical galvanized steel post (3.1m tall)
        ctx.addCyl(galvSteelMat, px, 1.65, pz, 0.055, 0.065, 3.1, 6, { castShadow: i % 2 === 0 });
        // Angled outward Y-outrigger arm for barbed wire
        const ax1 = px + nx * 0.68;
        const az1 = pz + nz * 0.68;
        ctx.addLineBar(galvSteelMat, px, 3.12, pz, ax1, 3.82, az1, 0.036, 5);
        // Inward short brace arm
        const ix1 = px - nx * 0.42;
        const iz1 = pz - nz * 0.42;
        ctx.addLineBar(galvSteelMat, px, 3.12, pz, ix1, 3.68, iz1, 0.032, 5);
      }

      // Continuous chain-link wire panel + top/mid/bottom tension rails
      const mx = (x0 + x1) * 0.5;
      const mz = (z0 + z1) * 0.5;
      const panelGeo = new THREE.PlaneGeometry(len, 2.92);
      const uvAttr = panelGeo.attributes.uv as THREE.BufferAttribute;
      for (let u = 0; u < uvAttr.count; u++) {
        uvAttr.setXY(u, uvAttr.getX(u) * (len / 2.2), uvAttr.getY(u) * 1.4);
      }
      ctx.tmpGeos.push(panelGeo);
      const panelMesh = new THREE.Mesh(panelGeo, chainLinkMat);
      panelMesh.position.set(CX + mx, PAD_Y + 1.62, CZ + mz);
      panelMesh.rotation.y = yaw + Math.PI * 0.5;
      ctx.tmpGroup.add(panelMesh);

      // Horizontal steel top & bottom rails
      ctx.addLineBar(galvSteelMat, x0, 3.08, z0, x1, 3.08, z1, 0.035, 5);
      ctx.addLineBar(galvSteelMat, x0, 0.24, z0, x1, 0.24, z1, 0.028, 5);

      // 4 taut strands of barbed wire (3 along outward Y-arm + 1 on inward arm)
      for (const [fOut, hOff] of [
        [0.22, 3.35],
        [0.45, 3.58],
        [0.68, 3.82],
        [-0.42, 3.68],
      ] as const) {
        ctx.addLineBar(
          rustSteelMat,
          x0 + nx * fOut,
          hOff,
          z0 + nz * fOut,
          x1 + nx * fOut,
          hOff,
          z1 + nz * fOut,
          0.018,
          4
        );
      }
      // Subtle barb ticks spaced every 2.2m along the topmost outer barbed wire strand
      for (let d = 1.4; d < len - 1.0; d += 2.2) {
        const bx = x0 + ux * d + nx * 0.68;
        const bz = z0 + uz * d + nz * 0.68;
        ctx.addBox(rustSteelMat, bx, 3.82, bz, 0.14, 0.10, 0.14, { ry: d * 0.7 });
      }

      // Coiled concertina barbed-wire rolls resting along the outer foot of the fence
      if (withConcertina) {
        const coilCount = Math.floor(len / 1.35);
        for (let ci = 0; ci < coilCount; ci++) {
          const dist = (ci + 0.5) * (len / coilCount);
          const rx = x0 + ux * dist + nx * 0.88;
          const rz = z0 + uz * dist + nz * 0.88;
          const torusGeo = new THREE.TorusGeometry(0.46, 0.024, 5, 10);
          ctx.tmpGeos.push(torusGeo);
          const tm = new THREE.Mesh(torusGeo, rustSteelMat);
          tm.position.set(CX + rx, PAD_Y + 0.44, CZ + rz);
          tm.rotation.y = yaw + 0.35 * (ci % 2 === 0 ? 1 : -1);
          tm.rotation.x = 0.22;
          ctx.tmpGroup.add(tm);
        }
      }

      // Stenciled "RESTRICTED AREA" warning plaques mounted on the fence
      if (signInterval > 0 && len >= 18) {
        for (let d = signInterval * 0.5; d < len - 6; d += signInterval) {
          const sx = x0 + ux * d + nx * 0.12;
          const sz = z0 + uz * d + nz * 0.12;
          ctx.addBox(dangerFenceSignMat, sx, 2.05, sz, 2.8, 0.68, 0.05, {
            ry: yaw + Math.PI * 0.5,
          });
        }
      }

      // Fence collider (blocks walking through intact fence; open gates & west tank breach are separate gaps)
      addRotatedCollider(mx, mz, 0.65, len * 0.5, yaw, 3.9, -0.5);
    };

    // South perimeter fence (split at Main Gate lx in [-8, +8])
    addFenceSegment(-96, 86, -8.2, 86, 1, true, 32);
    addFenceSegment(8.2, 86, 96, 86, 1, true, 32);
    // North perimeter fence (split at North Service Gate lx in [-5.5, +5.5])
    addFenceSegment(-96, -86, -5.6, -86, -1, true, 36);
    addFenceSegment(5.6, -86, 96, -86, -1, true, 36);
    // East perimeter fence (continuous)
    addFenceSegment(96, -86, 96, 86, -1, true, 36);
    // West perimeter fence (breached at lz in [18, 28] by FT-17 WW1 tank #3!)
    addFenceSegment(-96, -86, -96, 17.6, 1, true, 34);
    addFenceSegment(-96, 28.4, -96, 86, 1, true, 30);

    // Bent & snapped fence posts tangled around the West tank breach (lz = 17.8 & 28.2)
    ctx.addCyl(galvSteelMat, -95.2, 1.15, 18.2, 0.06, 0.06, 2.9, 6, { rx: 0.45, rz: -0.62 });
    ctx.addCyl(galvSteelMat, -95.0, 1.05, 27.9, 0.06, 0.06, 2.9, 6, { rx: -0.52, rz: -0.55 });

    // Main South Security Gate Portal (lx in [-8.2, +8.2], lz = +86)
    for (const side of [-1, 1] as const) {
      const gx = side * 8.4;
      ctx.addBox(bunkerConcreteMat, gx, 2.75, 86, 1.25, 5.5, 1.25, {
        uvTile: 3,
        castShadow: true,
        occluder: true,
      });
      ctx.addBox(bunkerDarkConcreteMat, gx, 5.65, 86, 1.48, 0.36, 1.48, { castShadow: true });
      addCollider(gx, 86, 0.72, 0.72, 5.8);
      // Open iron swing gate leaves folded cleanly inward along the driveway edges
      const leafX = side * 7.8;
      ctx.addBox(darkIronMat, leafX, 1.55, 82.2, 0.14, 2.8, 6.4, { castShadow: true });
      addCollider(leafX, 82.2, 0.25, 3.25, 3.1);
    }
    // Overhead steel sign truss spanning the Main Gate (clear height 5.3m -> cleanly walkable!)
    ctx.addBox(darkIronMat, 0, 5.52, 86, 17.8, 0.42, 0.65, { castShadow: true });
    ctx.addBox(darkIronMat, 0, 7.12, 86, 17.8, 0.32, 0.55, { castShadow: true });
    ctx.addBox(mainGateSignMat, 0, 6.32, 86.39, 15.4, 1.72, 0.12, { castShadow: true });
    ctx.addBox(mainGateSignMat, 0, 6.32, 85.61, 15.4, 1.72, 0.12, { ry: Math.PI });
    // Raised counterweighted black-and-yellow security barrier arm (angled up at 68 deg!)
    ctx.addBox(darkIronMat, -6.9, 0.72, 84.8, 0.65, 1.44, 0.65, { castShadow: true });
    addCollider(-6.9, 84.8, 0.42, 0.42, 1.5);
    ctx.addLineBar(hazardYellowMat, -6.9, 1.22, 84.8, -3.5, 6.85, 84.8, 0.085, 6, true);
    ctx.addBox(darkIronMat, -7.5, 0.85, 84.8, 0.55, 0.55, 0.55);

    // Main Gate downward spotlight (pre-baked perspective shadow cone)
    addCageLamp(ctx, 0, 5.26, 86.4, 0xffd184, 15.0, 28.0, false, true);
    addSpotCone(0, 5.2, 86.4, 0, -0.94, 0.34, 0.68, 0.42, 28.0, 0xffd28a, 1.55);

    // Walkable Concrete Guard Checkpoint House (lx in [-17.5, -10.0], lz in [76.0, 83.5])
    {
      const gx0 = -17.5;
      const gx1 = -10.0;
      const gz0 = 76.0;
      const gz1 = 83.5;
      const gcx = (gx0 + gx1) * 0.5;
      const gcz = (gz0 + gz1) * 0.5;
      ctx.addBox(apronConcreteMat, gcx, 0.07, gcz, 7.6, 0.14, 7.6, { uvTile: 4 });
      // Concrete roof slab & overhang
      ctx.addBox(bunkerConcreteMat, gcx, 3.32, gcz, 8.3, 0.36, 8.3, {
        uvTile: 4,
        castShadow: true,
        occluder: true,
      });
      // North, West, South walls + East wall with wide open doorway (lz in [78.4, 81.2])
      ctx.addBox(bunkerConcreteMat, gcx, 1.66, gz0 + 0.22, 7.5, 3.04, 0.44, {
        uvTile: 4,
        castShadow: true,
        occluder: true,
      });
      ctx.addBox(bunkerConcreteMat, gx0 + 0.22, 1.66, gcz, 0.44, 3.04, 7.1, {
        uvTile: 4,
        castShadow: true,
        occluder: true,
      });
      // South wall with observation window cutout facing the approach road
      ctx.addBox(bunkerConcreteMat, gcx, 0.62, gz1 - 0.22, 7.5, 1.0, 0.44, {
        uvTile: 4,
        castShadow: true,
        occluder: true,
      });
      ctx.addBox(bunkerConcreteMat, gcx, 2.74, gz1 - 0.22, 7.5, 0.88, 0.44, {
        uvTile: 4,
        castShadow: true,
      });
      ctx.addBox(bunkerConcreteMat, gx0 + 0.85, 1.72, gz1 - 0.22, 1.7, 1.25, 0.44, { castShadow: true });
      ctx.addBox(bunkerConcreteMat, gx1 - 0.85, 1.72, gz1 - 0.22, 1.7, 1.25, 0.44, { castShadow: true });
      // East wall split around 2.8m doorway
      ctx.addBox(bunkerConcreteMat, gx1 - 0.22, 1.66, 77.2, 0.44, 3.04, 2.4, {
        uvTile: 4,
        castShadow: true,
        occluder: true,
      });
      ctx.addBox(bunkerConcreteMat, gx1 - 0.22, 1.66, 82.35, 0.44, 3.04, 2.3, {
        uvTile: 4,
        castShadow: true,
        occluder: true,
      });
      ctx.addBox(bunkerConcreteMat, gx1 - 0.22, 2.82, 79.8, 0.44, 0.72, 2.8, { castShadow: true });
      // Interior guard desk & dim green desk lamp
      ctx.addBox(crateWoodMat, gcx - 0.6, 0.56, gz1 - 1.2, 3.2, 0.84, 0.95);
      addCageLamp(ctx, gcx, 3.02, gcz, 0x9df0b4, 7.5, 13.0, true, true);

      // Guardhouse colliders & rain shelter
      addCollider(gcx, gz0 + 0.22, 3.75, 0.26, 3.6);
      addCollider(gx0 + 0.22, gcz, 0.26, 3.75, 3.6);
      addCollider(gcx, gz1 - 0.22, 3.75, 0.26, 3.6);
      addCollider(gx1 - 0.22, 77.2, 0.26, 1.22, 3.6);
      addCollider(gx1 - 0.22, 82.35, 0.26, 1.18, 3.6);
      addCollider(gcx - 0.6, gz1 - 1.2, 1.65, 0.52, 1.1);
      addRainShelter(gx0, gx1, gz0, gz1, 3.5);
    }

    // 4 Corner Guard Watchtowers (NW, NE, SE, SW inside fence corners) with vertical steel ladders & walkable lookout platforms!
    const watchtowers: Array<{
      id: string;
      label: string;
      wx: number;
      wz: number;
      lookYaw: number;
      ladderDirZ: 1 | -1;
    }> = [
      { id: 'watchtower_nw', label: 'NW Watchtower', wx: -90.5, wz: -80.5, lookYaw: Math.PI * 0.25, ladderDirZ: 1 },
      { id: 'watchtower_ne', label: 'NE Watchtower', wx: 90.5, wz: -80.5, lookYaw: -Math.PI * 0.25, ladderDirZ: 1 },
      { id: 'watchtower_se', label: 'SE Watchtower', wx: 90.5, wz: 80.5, lookYaw: -Math.PI * 0.75, ladderDirZ: -1 },
      { id: 'watchtower_sw', label: 'SW Watchtower', wx: -90.5, wz: 80.5, lookYaw: Math.PI * 0.75, ladderDirZ: -1 },
    ];
    for (const wt of watchtowers) {
      const { wx, wz, lookYaw, ladderDirZ } = wt;
      // Concrete foundation pad (y = 0..0.44) + lower approach step apron in front of the ladder
      ctx.addBox(bunkerDarkConcreteMat, wx, 0.22, wz, 4.8, 0.44, 4.8, { uvTile: 4, castShadow: true });
      ctx.addBox(bunkerDarkConcreteMat, wx, 0.11, wz + ladderDirZ * 2.82, 2.2, 0.22, 0.92, { uvTile: 3 });

      // 4 tall steel corner stilts rising to deck underside (y = 8.40m) with ground-level stilt colliders
      const sOffBot = 1.92;
      const sOffTop = 1.78;
      for (const sx of [-1, 1] as const) {
        for (const sz of [-1, 1] as const) {
          ctx.addLineBar(
            darkIronMat,
            wx + sx * sOffBot,
            0.4,
            wz + sz * sOffBot,
            wx + sx * sOffTop,
            8.4,
            wz + sz * sOffTop,
            0.12,
            6,
            true
          );
          addCollider(wx + sx * 1.86, wz + sz * 1.86, 0.24, 0.24, 8.35, -0.5);
        }
      }
      // Horizontal perimeter girt ties & X-bracing cross struts (keep bottom bay of ladder side clear!)
      for (const h0 of [0.8, 4.4]) {
        const h1 = h0 + 3.6;
        const r0 = h0 < 2 ? 1.9 : 1.84;
        const r1 = h0 < 2 ? 1.84 : 1.78;
        const northFaceZ0 = wz - r0;
        const northFaceZ1 = wz - r1;
        const southFaceZ0 = wz + r0;
        const southFaceZ1 = wz + r1;
        // East & West sides always X-braced
        ctx.addLineBar(rustSteelMat, wx - r0, h0, wz + r0, wx - r1, h1, wz - r1, 0.05, 4);
        ctx.addLineBar(rustSteelMat, wx - r0, h0, wz - r0, wx - r1, h1, wz + r1, 0.05, 4);
        ctx.addLineBar(rustSteelMat, wx + r0, h0, wz - r0, wx + r1, h1, wz + r1, 0.05, 4);
        ctx.addLineBar(rustSteelMat, wx + r0, h0, wz + r0, wx + r1, h1, wz - r1, 0.05, 4);
        // Outer (non-ladder) Z face always X-braced; ladder side braced on upper bay only so ladder base stays clean
        if (ladderDirZ === 1) {
          ctx.addLineBar(rustSteelMat, wx - r0, h0, northFaceZ0, wx + r1, h1, northFaceZ1, 0.05, 4);
          ctx.addLineBar(rustSteelMat, wx + r0, h0, northFaceZ0, wx - r1, h1, northFaceZ1, 0.05, 4);
          if (h0 > 2) {
            ctx.addLineBar(rustSteelMat, wx + r0, h0, southFaceZ0, wx - r1, h1, southFaceZ1, 0.05, 4);
            ctx.addLineBar(rustSteelMat, wx - r0, h0, southFaceZ0, wx + r1, h1, southFaceZ1, 0.05, 4);
          }
        } else {
          ctx.addLineBar(rustSteelMat, wx + r0, h0, southFaceZ0, wx - r1, h1, southFaceZ1, 0.05, 4);
          ctx.addLineBar(rustSteelMat, wx - r0, h0, southFaceZ0, wx + r1, h1, southFaceZ1, 0.05, 4);
          if (h0 > 2) {
            ctx.addLineBar(rustSteelMat, wx - r0, h0, northFaceZ0, wx + r1, h1, northFaceZ1, 0.05, 4);
            ctx.addLineBar(rustSteelMat, wx + r0, h0, northFaceZ0, wx - r1, h1, northFaceZ1, 0.05, 4);
          }
        }
      }

      // Walkable Observation Platform Deck (4.8m x 4.8m, top walkable floor at WATCHTOWER_DECK_Y = 8.70m!)
      ctx.addBox(bunkerDarkConcreteMat, wx, WATCHTOWER_DECK_Y - 0.15, wz, 4.8, 0.30, 4.8, {
        uvTile: 4,
        castShadow: true,
        occluder: true,
      });

      // Hollow waist-high riveted steel parapet walls around the 4.8m x 4.8m walkable platform (y = 8.70..9.82m)
      const paraH = 1.12;
      const paraY = WATCHTOWER_DECK_Y + paraH * 0.5;
      const wallOff = 2.26;
      const railTopY = WATCHTOWER_DECK_Y + paraH + 0.05;
      // West & East full parapet walls + dark-iron sill caps
      ctx.addBox(blastSteelMat, wx - wallOff, paraY, wz, 0.18, paraH, 4.68, { uvTile: 3, castShadow: true });
      ctx.addBox(blastSteelMat, wx + wallOff, paraY, wz, 0.18, paraH, 4.68, { uvTile: 3, castShadow: true });
      ctx.addBox(darkIronMat, wx - wallOff, railTopY, wz, 0.24, 0.08, 4.74);
      ctx.addBox(darkIronMat, wx + wallOff, railTopY, wz, 0.24, 0.08, 4.74);
      // Outer (non-ladder) parapet wall + sill cap
      ctx.addBox(blastSteelMat, wx, paraY, wz - ladderDirZ * wallOff, 4.34, paraH, 0.18, {
        uvTile: 3,
        castShadow: true,
      });
      ctx.addBox(darkIronMat, wx, railTopY, wz - ladderDirZ * wallOff, 4.42, 0.08, 0.24);
      // Ladder-side parapet split around a clean 1.24m wide open ladder entry gate (x in [wx - 0.62, wx + 0.62])
      for (const side of [-1, 1] as const) {
        ctx.addBox(blastSteelMat, wx + side * 1.48, paraY, wz + ladderDirZ * wallOff, 1.56, paraH, 0.18, {
          uvTile: 2,
          castShadow: true,
        });
        ctx.addBox(darkIronMat, wx + side * 1.48, railTopY, wz + ladderDirZ * wallOff, 1.62, 0.08, 0.24);
      }
      // Subtle yellow-striped floor caution edge marking the ladder entry gate on the upper deck
      ctx.addBox(hazardYellowMat, wx, WATCHTOWER_DECK_Y + 0.015, wz + ladderDirZ * 2.18, 1.22, 0.03, 0.22);

      // Upper-level perimeter parapet colliders (minY = 8.55 -> keeps player safely on the walkable deck!)
      addCollider(wx - wallOff, wz, 0.22, 2.42, 12.4, WATCHTOWER_DECK_Y - 0.15);
      addCollider(wx + wallOff, wz, 0.22, 2.42, 12.4, WATCHTOWER_DECK_Y - 0.15);
      addCollider(wx, wz - ladderDirZ * wallOff, 2.42, 0.22, 12.4, WATCHTOWER_DECK_Y - 0.15);
      addCollider(wx, wz + ladderDirZ * wallOff, 2.42, 0.22, 12.4, WATCHTOWER_DECK_Y - 0.15);

      // 4 open cabin corner roof mullions (y = 9.82..11.42m -> 2.72m clear headroom!) + pitched roof
      for (const sx of [-2.22, 2.22]) {
        for (const sz of [-2.22, 2.22]) {
          ctx.addBox(darkIronMat, wx + sx, 10.62, wz + sz, 0.18, 1.60, 0.18, { castShadow: true });
        }
      }
      // Roof eaves beam ring + pitched corrugated steel pyramid roof
      ctx.addBox(darkIronMat, wx, 11.44, wz, 4.72, 0.14, 4.72, { castShadow: true });
      ctx.addCyl(blastSteelMat, wx, 12.15, wz, 0.38, 3.85, 1.35, 4, {
        ry: Math.PI * 0.25,
        castShadow: true,
        occluder: true,
      });
      // Overhead caged warm lookout light inside walkable cabin + rain shelter
      addCageLamp(ctx, wx, 11.12, wz, 0xffd288, 9.0, 18.0, false, true);
      addRainShelter(wx - 2.45, wx + 2.45, wz - 2.45, wz + 2.45, 12.2);

      // Mounted brass/iron swivel searchlight on cantilevered bracket outside the inward corner mullion + aligned spotlight cone
      const cornerSX = Math.sin(lookYaw) >= 0 ? 1 : -1;
      const cornerSZ = Math.cos(lookYaw) >= 0 ? 1 : -1;
      const postX = wx + cornerSX * 2.22;
      const postZ = wz + cornerSZ * 2.22;
      const spotDownAngle = 0.56; // ~32 deg downward pitch into compound yard
      const spotHoriz = Math.cos(spotDownAngle);
      const spotDirX = Math.sin(lookYaw) * spotHoriz;
      const spotDirY = -Math.sin(spotDownAngle);
      const spotDirZ = Math.cos(lookYaw) * spotHoriz;
      const bracketY = railTopY + 0.16;
      const lampPx = postX + Math.sin(lookYaw) * 0.48;
      const lampPy = railTopY + 0.42;
      const lampPz = postZ + Math.cos(lookYaw) * 0.48;
      // Iron mounting arm + diagonal support brace anchored cleanly to the corner mullion and parapet sill
      ctx.addLineBar(darkIronMat, postX, bracketY, postZ, lampPx, bracketY, lampPz, 0.055, 6);
      ctx.addLineBar(darkIronMat, postX, railTopY - 0.18, postZ, lampPx, bracketY - 0.02, lampPz, 0.04, 5);
      // Vertical swivel yoke post from bracket arm into searchlight underside
      ctx.addCyl(darkIronMat, lampPx, bracketY + 0.12, lampPz, 0.052, 0.072, 0.28, 6);
      // Tapered brass searchlight housing (+Y local maps exactly to spotDir under YXZ Euler(pi/2 + downAngle, lookYaw, 0))
      const spotRx = Math.PI * 0.5 + spotDownAngle;
      ctx.addCyl(brassTrimMat, lampPx, lampPy, lampPz, 0.24, 0.15, 0.42, 12, {
        rx: spotRx,
        ry: lookYaw,
      });
      // Dark-iron rear lamp cap
      ctx.addCyl(
        darkIronMat,
        lampPx - spotDirX * 0.23,
        lampPy - spotDirY * 0.23,
        lampPz - spotDirZ * 0.23,
        0.155,
        0.12,
        0.08,
        10,
        { rx: spotRx, ry: lookYaw }
      );
      // Glowing glass lens face proud of the brass searchlight front bezel (zero coplanar)
      ctx.addCyl(
        warmLampBulbMat,
        lampPx + spotDirX * 0.205,
        lampPy + spotDirY * 0.205,
        lampPz + spotDirZ * 0.205,
        0.215,
        0.215,
        0.03,
        12,
        { rx: spotRx, ry: lookYaw }
      );
      // Perspective spotlight cone starting cleanly in front of the glowing lens outside the deck occluder
      addSpotCone(
        lampPx + spotDirX * 0.26,
        lampPy + spotDirY * 0.26,
        lampPz + spotDirZ * 0.26,
        spotDirX,
        spotDirY,
        spotDirZ,
        0.44,
        0.45,
        46.0,
        0xffd288,
        1.45
      );

      // Vertical Steel Ladder with Safety Cage mounted on the inward face (z = wz + ladderDirZ * 2.50)
      const ladZ = wz + ladderDirZ * 2.50;
      const railHalfX = 0.30;
      // Twin vertical steel ladder rails rising from ground (y = 0) up 1.05m above the platform deck as entry grab handles
      for (const side of [-1, 1] as const) {
        const rx = wx + side * railHalfX;
        ctx.addCyl(darkIronMat, rx, (WATCHTOWER_DECK_Y + 1.05) * 0.5, ladZ, 0.036, 0.036, WATCHTOWER_DECK_Y + 1.05, 6, {
          castShadow: true,
        });
        // Curved return top grab-bars bridging over the parapet entry into the deck edge
        ctx.addLineBar(
          darkIronMat,
          rx,
          WATCHTOWER_DECK_Y + 1.05,
          ladZ,
          rx,
          WATCHTOWER_DECK_Y + 1.05,
          wz + ladderDirZ * 2.12,
          0.032,
          5
        );
        ctx.addCyl(
          darkIronMat,
          rx,
          WATCHTOWER_DECK_Y + 0.52,
          wz + ladderDirZ * 2.12,
          0.032,
          0.032,
          1.05,
          5
        );
        // Horizontal wall standoff brackets tying ladder rails cleanly to the steel stilts/deck
        for (const tieY of [2.4, 5.4, 8.55]) {
          ctx.addLineBar(darkIronMat, rx, tieY, ladZ, rx, tieY, wz + ladderDirZ * 1.92, 0.028, 4);
        }
      }
      // Steel ladder rungs every 0.36m from y = 0.40 up to WATCHTOWER_DECK_Y - 0.04
      for (let ry = 0.40; ry <= WATCHTOWER_DECK_Y - 0.02; ry += 0.36) {
        ctx.addBox(galvSteelMat, wx, ry, ladZ, railHalfX * 2 + 0.04, 0.04, 0.04);
      }
      // Industrial steel safety cage hoops (y = 2.65..8.65, leaving lower 2.4m wide open to step onto!)
      const cageDepth = 0.78;
      const cageOuterZ = ladZ + ladderDirZ * cageDepth;
      const cageHalfX = 0.44;
      for (let hy = 2.65; hy <= WATCHTOWER_DECK_Y + 0.05; hy += 1.20) {
        ctx.addLineBar(rustSteelMat, wx - railHalfX, hy, ladZ, wx - cageHalfX, hy, ladZ + ladderDirZ * 0.42, 0.024, 4);
        ctx.addLineBar(rustSteelMat, wx - cageHalfX, hy, ladZ + ladderDirZ * 0.42, wx - 0.24, hy, cageOuterZ, 0.024, 4);
        ctx.addLineBar(rustSteelMat, wx - 0.24, hy, cageOuterZ, wx + 0.24, hy, cageOuterZ, 0.024, 4);
        ctx.addLineBar(rustSteelMat, wx + 0.24, hy, cageOuterZ, wx + cageHalfX, hy, ladZ + ladderDirZ * 0.42, 0.024, 4);
        ctx.addLineBar(rustSteelMat, wx + cageHalfX, hy, ladZ + ladderDirZ * 0.42, wx + railHalfX, hy, ladZ, 0.024, 4);
      }
      // 3 vertical steel cage spine straps connecting the safety hoops
      for (const [cxOff, czPos] of [
        [-cageHalfX, ladZ + ladderDirZ * 0.42],
        [0, cageOuterZ],
        [cageHalfX, ladZ + ladderDirZ * 0.42],
      ] as const) {
        ctx.addCyl(rustSteelMat, wx + cxOff, 5.65, czPos, 0.022, 0.022, 6.1, 4);
      }

      // Register climbable WorldLadder for smooth automatic ascend/descend UI animation!
      ladders.push({
        id: wt.id,
        label: wt.label,
        bottomX: CX + wx,
        bottomY: PAD_Y + 0.03,
        bottomZ: CZ + wz + ladderDirZ * 3.55,
        topX: CX + wx,
        topY: PAD_Y + WATCHTOWER_DECK_Y,
        topZ: CZ + wz + ladderDirZ * 1.15,
        climbX: CX + wx,
        climbZ: CZ + ladZ + ladderDirZ * 0.44,
        faceYaw: ladderDirZ === 1 ? 0 : Math.PI,
      });
    }

    // Courtyard floodlight poles along central boulevard
    const floodPoles: Array<[number, number, number, number]> = [
      [-8.5, 29.0, 0.25, -0.45],
      [8.5, 29.0, -0.25, 0.45],
      [11.5, -15.5, -0.35, 0.15],
      [-14.5, 28.5, 0.15, 0.55],
    ];
    for (const [fx, fz, dirX, dirZ] of floodPoles) {
      const horiz = Math.hypot(dirX, dirZ);
      const vLen = Math.hypot(horiz, -0.84);
      const uX = dirX / vLen;
      const uY = -0.84 / vLen;
      const uZ = dirZ / vLen;
      const floodYaw = Math.atan2(dirX, dirZ);
      const floodTilt = Math.atan2(horiz, 0.84);
      ctx.addCyl(darkIronMat, fx, 4.6, fz, 0.11, 0.16, 9.2, 6, { castShadow: true });
      ctx.addBox(darkIronMat, fx, 9.22, fz, 1.3, 0.22, 0.40, {
        rx: -floodTilt,
        ry: floodYaw,
        castShadow: true,
      });
      ctx.addBox(warmLampBulbMat, fx + uX * 0.115, 9.22 + uY * 0.115, fz + uZ * 0.115, 0.96, 0.06, 0.26, {
        rx: -floodTilt,
        ry: floodYaw,
      });
      addLightAnchor(fx + uX * 0.45, 9.22 + uY * 0.45, fz + uZ * 0.45, 0xffd082, 14.0, 32.0, 0.18);
      addSpotCone(
        fx + uX * 0.20,
        9.22 + uY * 0.20,
        fz + uZ * 0.20,
        uX,
        uY,
        uZ,
        0.64,
        0.45,
        34.0,
        0xffd48c,
        1.45
      );
      addCollider(fx, fz, 0.35, 0.35, 9.4);
    }

    finalizeChunk(ctx, 0, 0, 126.0, MAX_VISIBLE_DIST);
  }

  // =========================================================================
  // 4. CHUNK 2: BUNKER ALPHA (Walkable Command & Radar Plotting Bunker) + Covered Blast Tunnel
  // =========================================================================
  {
    const ctx = makeChunkCtx();

    // Footprint: lx in [-56, -12], lz in [-12, +18] (44m x 30m)
    // Floor at BUNKER_FLOOR_Y (0.14), ceiling at 4.30, walkable rooftop deck at BUNKER_A_ROOF_Y (4.90)
    const x0 = -56.0;
    const x1 = -12.0;
    const z0 = -12.0;
    const z1 = 18.0;
    const wA = x1 - x0; // 44m
    const dA = z1 - z0; // 30m
    const cxA = (x0 + x1) * 0.5; // -34
    const czA = (z0 + z1) * 0.5; // +3
    const wallH = 4.24;
    const wallY = BUNKER_FLOOR_Y + wallH * 0.5;
    const wallT = 1.1;

    // Concrete floor slab & wide entry threshold ramps
    ctx.addBox(bunkerDarkConcreteMat, cxA, BUNKER_FLOOR_Y * 0.5, czA, wA, BUNKER_FLOOR_Y, dA, {
      uvTile: 8,
    });
    // Heavy reinforced concrete roof slab (walkable rooftop deck at y = 4.90)
    ctx.addBox(bunkerConcreteMat, cxA, 4.60, czA, wA + 0.8, 0.60, dA + 0.8, {
      uvTile: 8,
      castShadow: true,
      occluder: true,
    });
    addRainShelter(x0 - 0.5, x1 + 0.5, z0 - 0.5, z1 + 0.5, 5.0);

    // Rooftop concrete parapet (y = 4.90..6.00) with open East stair entry gap at lz in [-0.8, +1.8]
    const pH = 1.10;
    const pY = BUNKER_A_ROOF_Y + pH * 0.5;
    ctx.addBox(bunkerConcreteMat, cxA, pY, z0 + 0.25, wA + 0.4, pH, 0.5, { uvTile: 6, castShadow: true });
    ctx.addBox(bunkerConcreteMat, cxA, pY, z1 - 0.25, wA + 0.4, pH, 0.5, { uvTile: 6, castShadow: true });
    ctx.addBox(bunkerConcreteMat, x0 + 0.25, pY, czA, 0.5, pH, dA, { uvTile: 6, castShadow: true });
    // East parapet split around rooftop stair gate (lz in [-0.8, +1.8])
    ctx.addBox(bunkerConcreteMat, x1 - 0.25, pY, -6.4, 0.5, pH, 11.2, { uvTile: 6, castShadow: true });
    ctx.addBox(bunkerConcreteMat, x1 - 0.25, pY, 9.9, 0.5, pH, 16.2, { uvTile: 6, castShadow: true });
    // Parapet colliders (only active at roof level: minY = BUNKER_A_ROOF_Y - 0.2)
    addCollider(cxA, z0 + 0.25, wA * 0.5 + 0.2, 0.32, 6.4, BUNKER_A_ROOF_Y - 0.2);
    addCollider(cxA, z1 - 0.25, wA * 0.5 + 0.2, 0.32, 6.4, BUNKER_A_ROOF_Y - 0.2);
    addCollider(x0 + 0.25, czA, 0.32, dA * 0.5 + 0.2, 6.4, BUNKER_A_ROOF_Y - 0.2);
    addCollider(x1 - 0.25, -6.4, 0.32, 5.65, 6.4, BUNKER_A_ROOF_Y - 0.2);
    addCollider(x1 - 0.25, 9.9, 0.32, 8.15, 6.4, BUNKER_A_ROOF_Y - 0.2);

    // Rooftop armored ventilation cowls with steel intake louvers, steel periscope mast, weather mast & observation desk
    for (const [vx, vz] of [
      [-48, -4],
      [-48, 8],
      [-36, -6],
    ] as const) {
      ctx.addBox(bunkerDarkConcreteMat, vx, BUNKER_A_ROOF_Y + 0.75, vz, 2.2, 1.5, 2.2, {
        uvTile: 3,
        castShadow: true,
      });
      ctx.addBox(blastSteelMat, vx, BUNKER_A_ROOF_Y + 1.62, vz, 2.6, 0.34, 2.6, { castShadow: true });
      // Recessed louver fins along all 4 sides of each armored vent hood
      for (const lvY of [0.42, 0.74, 1.06]) {
        ctx.addBox(darkIronMat, vx, BUNKER_A_ROOF_Y + lvY, vz + 1.13, 1.55, 0.08, 0.06);
        ctx.addBox(darkIronMat, vx, BUNKER_A_ROOF_Y + lvY, vz - 1.13, 1.55, 0.08, 0.06);
        ctx.addBox(darkIronMat, vx + 1.13, BUNKER_A_ROOF_Y + lvY, vz, 0.06, 0.08, 1.55);
        ctx.addBox(darkIronMat, vx - 1.13, BUNKER_A_ROOF_Y + lvY, vz, 0.06, 0.08, 1.55);
      }
      addCollider(vx, vz, 1.25, 1.25, BUNKER_A_ROOF_Y + 2.0, BUNKER_A_ROOF_Y - 0.2);
    }
    // Armored roof observation cupola / periscope turret with riveted vision ring & hood
    ctx.addCyl(blastSteelMat, -32, BUNKER_A_ROOF_Y + 0.72, 6, 1.65, 1.85, 1.44, 10, { castShadow: true });
    ctx.addCyl(darkIronMat, -32, BUNKER_A_ROOF_Y + 1.48, 6, 1.72, 1.72, 0.14, 10);
    ctx.addCyl(darkIronMat, -32, BUNKER_A_ROOF_Y + 2.25, 6, 0.22, 0.26, 2.1, 8, { castShadow: true });
    ctx.addBox(darkIronMat, -32, BUNKER_A_ROOF_Y + 3.25, 6.3, 0.42, 0.42, 0.9, { castShadow: true });
    ctx.addCyl(lensGlassMat, -32, BUNKER_A_ROOF_Y + 3.25, 6.76, 0.15, 0.15, 0.06, 8, { rx: Math.PI * 0.5 });
    addCollider(-32, 6, 1.9, 1.9, BUNKER_A_ROOF_Y + 3.5, BUNKER_A_ROOF_Y - 0.2);
    // Rooftop armored bulkhead escape hatch & brass alidade spotting stand
    ctx.addBox(bunkerDarkConcreteMat, -22.5, BUNKER_A_ROOF_Y + 0.34, -5.5, 2.2, 0.68, 2.2, { castShadow: true });
    ctx.addBox(blastSteelMat, -22.5, BUNKER_A_ROOF_Y + 0.72, -5.5, 1.9, 0.12, 1.9);
    ctx.addBox(darkIronMat, -22.5, BUNKER_A_ROOF_Y + 0.84, -5.5, 0.45, 0.10, 0.45);
    addCollider(-22.5, -5.5, 1.15, 1.15, BUNKER_A_ROOF_Y + 1.2, BUNKER_A_ROOF_Y - 0.2);
    // Rooftop anemometer / meteorological mast (SW corner)
    ctx.addCyl(darkIronMat, -52.5, BUNKER_A_ROOF_Y + 2.6, 13.5, 0.08, 0.12, 5.2, 6, { castShadow: true });
    ctx.addBox(galvSteelMat, -52.5, BUNKER_A_ROOF_Y + 4.95, 13.5, 1.35, 0.05, 0.05);
    ctx.addBox(galvSteelMat, -52.5, BUNKER_A_ROOF_Y + 4.95, 13.5, 0.05, 0.05, 1.35);
    for (const [cx, cz] of [[-0.68, 0], [0.68, 0], [0, -0.68], [0, 0.68]] as const) {
      ctx.addCyl(brassTrimMat, -52.5 + cx, BUNKER_A_ROOF_Y + 4.95, 13.5 + cz, 0.10, 0.04, 0.14, 6);
    }
    // Rooftop concrete observation parapet table with mounted brass spotting binoculars (SE corner)
    ctx.addCyl(bunkerDarkConcreteMat, -18.5, BUNKER_A_ROOF_Y + 0.55, 13.5, 0.35, 0.48, 1.1, 8, { castShadow: true });
    ctx.addCyl(brassTrimMat, -18.5, BUNKER_A_ROOF_Y + 1.14, 13.5, 0.55, 0.55, 0.08, 12);
    ctx.addCyl(darkIronMat, -18.5, BUNKER_A_ROOF_Y + 1.42, 13.7, 0.09, 0.09, 0.72, 8, { rx: Math.PI * 0.5 - 0.12 });
    addCollider(-18.5, 13.5, 0.6, 0.6, BUNKER_A_ROOF_Y + 1.8, BUNKER_A_ROOF_Y - 0.2);

    // West wall (solid concrete, earth-bermed outside)
    ctx.addBox(bunkerConcreteMat, x0 + wallT * 0.5, wallY, czA, wallT, wallH, dA, {
      uvTile: 6,
      castShadow: true,
      occluder: true,
    });
    addCollider(x0 + wallT * 0.5, czA, wallT * 0.55, dA * 0.5, 4.9);

    // North wall (open blast tunnel portal at lx in [-17.5, -13.5], z = -12)
    ctx.addBox(bunkerConcreteMat, -36.75, wallY, z0 + wallT * 0.5, 38.5, wallH, wallT, {
      uvTile: 6,
      castShadow: true,
      occluder: true,
    });
    ctx.addBox(bunkerConcreteMat, -12.75, wallY, z0 + wallT * 0.5, 1.5, wallH, wallT, {
      uvTile: 4,
      castShadow: true,
      occluder: true,
    });
    ctx.addBox(bunkerConcreteMat, -15.5, 3.84, z0 + wallT * 0.5, 4.2, 1.0, wallT, { castShadow: true });
    addCollider(-36.75, z0 + wallT * 0.5, 19.3, wallT * 0.55, 4.9);
    addCollider(-12.75, z0 + wallT * 0.5, 0.8, wallT * 0.55, 4.9);

    // South wall (wide 6.0m main blast entrance at lx in [-37, -31]; armored observation slit in East room lx in [-24, -15])
    ctx.addBox(bunkerConcreteMat, -46.5, wallY, z1 - wallT * 0.5, 19.0, wallH, wallT, {
      uvTile: 6,
      castShadow: true,
      occluder: true,
    });
    addCollider(-46.5, z1 - wallT * 0.5, 9.55, wallT * 0.55, 4.9);
    // Exterior stepped brutalist concrete buttresses along Bunker Alpha South & East flanks
    for (const bxP of [-54.8, -47.2, -40.2, -27.2, -13.0]) {
      addConcreteButtress(ctx, bxP, z1 + 0.34, 1.15, 4.25, 0.72);
    }
    for (const bzP of [-11.2, 3.5, 10.5, 16.8]) {
      addConcreteButtress(ctx, x1 + 0.34, bzP, 0.72, 4.25, 1.15);
    }
    // Overhead blast lintel, concrete canopy with support corbels, steel edge trim & sign above South Main Entrance
    ctx.addBox(bunkerConcreteMat, -34.0, 3.84, z1 - wallT * 0.5, 6.2, 1.05, wallT, {
      uvTile: 4,
      castShadow: true,
    });
    ctx.addBox(bunkerConcreteMat, -34.0, 4.15, z1 + 1.5, 8.8, 0.52, 3.2, {
      uvTile: 4,
      castShadow: true,
    });
    ctx.addBox(darkIronMat, -34.0, 4.15, z1 + 3.12, 8.86, 0.22, 0.08);
    // Angled reinforced concrete canopy corbel brackets flanking the entrance
    for (const side of [-1, 1] as const) {
      ctx.addBox(bunkerDarkConcreteMat, -34.0 + side * 4.15, 3.35, z1 + 0.85, 0.55, 1.15, 1.65, {
        rx: 0.42,
        castShadow: true,
      });
    }
    ctx.addBox(bunkerASignMat, -34.0, 4.18, z1 + 3.18, 7.8, 1.26, 0.08);
    // Flanking heavy riveted steel blast doors swung wide open outward (with ribs, hinges & locking wheels)
    addBlastDoorLeaf(ctx, -37.8, 1.88, z1 + 1.45, 2.75, 3.42, 0.28, Math.PI * 0.5 + 0.32, 1);
    addBlastDoorLeaf(ctx, -30.2, 1.88, z1 + 1.45, 2.75, 3.42, 0.28, Math.PI * 0.5 - 0.32, 1);
    addCollider(-37.8, z1 + 1.45, 0.55, 1.45, 3.8);
    addCollider(-30.2, z1 + 1.45, 0.55, 1.45, 3.8);

    // South-East wall section (lx in [-31, -12]) with recessed horizontal armored observation slit
    ctx.addBox(bunkerConcreteMat, -28.0, wallY, z1 - wallT * 0.5, 6.0, wallH, wallT, {
      uvTile: 6,
      castShadow: true,
      occluder: true,
    });
    // Observation slit sill + header + stepped concrete blast visor hood & armored steel mullions (lx in [-25, -14])
    ctx.addBox(bunkerConcreteMat, -19.5, 0.74, z1 - wallT * 0.5, 11.0, 1.24, wallT, {
      uvTile: 5,
      castShadow: true,
      occluder: true,
    });
    ctx.addBox(bunkerConcreteMat, -19.5, 3.24, z1 - wallT * 0.5, 11.0, 2.24, wallT, {
      uvTile: 5,
      castShadow: true,
      occluder: true,
    });
    // Stepped concrete ricochet deflector visor above & sloped sill apron below South observation slit
    ctx.addBox(bunkerDarkConcreteMat, -19.5, 2.42, z1 + 0.28, 11.4, 0.34, 0.68, { castShadow: true });
    ctx.addBox(bunkerDarkConcreteMat, -19.5, 1.26, z1 + 0.16, 11.2, 0.18, 0.42);
    for (const mx of [-22.4, -19.5, -16.6]) {
      ctx.addBox(blastSteelMat, mx, 1.76, z1 - 0.18, 0.24, 0.88, 0.52, { castShadow: true });
    }
    ctx.addBox(bunkerConcreteMat, -13.0, wallY, z1 - wallT * 0.5, 2.0, wallH, wallT, {
      uvTile: 4,
      castShadow: true,
      occluder: true,
    });
    addCollider(-21.5, z1 - wallT * 0.5, 9.55, wallT * 0.55, 4.9);

    // East wall (wide 4.4m doorway at lz in [-8.2, -3.8] facing courtyard)
    ctx.addBox(bunkerConcreteMat, x1 - wallT * 0.5, wallY, -10.1, wallT, wallH, 3.8, {
      uvTile: 5,
      castShadow: true,
      occluder: true,
    });
    ctx.addBox(bunkerConcreteMat, x1 - wallT * 0.5, wallY, 7.1, wallT, wallH, 21.8, {
      uvTile: 6,
      castShadow: true,
      occluder: true,
    });
    ctx.addBox(bunkerConcreteMat, x1 - wallT * 0.5, 3.84, -6.0, wallT, 1.05, 4.6, { castShadow: true });
    // Cantilevered concrete blast canopy & detailed swung-open steel blast door on East entrance
    ctx.addBox(bunkerDarkConcreteMat, x1 + 0.85, 4.12, -6.0, 1.9, 0.42, 5.4, { castShadow: true });
    addBlastDoorLeaf(ctx, x1 + 1.1, 1.88, -3.3, 2.2, 3.35, 0.24, -0.25, -1);
    addCollider(x1 - wallT * 0.5, -10.1, wallT * 0.55, 1.95, 4.9);
    addCollider(x1 - wallT * 0.5, 7.1, wallT * 0.55, 10.95, 4.9);

    // Exterior Concrete Staircase climbing up East Flank to Walkable Rooftop Deck (lx in [-12, -9.2], lz in [-1.2, +13.0])
    {
      const stepCount = 20;
      const stairX = -10.6;
      const stairW = 2.6;
      const zBot = 13.0;
      const zTop = 2.0;
      const runStep = (zBot - zTop) / stepCount;
      const riseStep = (BUNKER_A_ROOF_Y - FLOOR_PAD_Y) / stepCount;
      for (let i = 0; i < stepCount; i++) {
        const sy = FLOOR_PAD_Y + (i + 1) * riseStep;
        const sz = zBot - (i + 0.5) * runStep;
        ctx.addBox(bunkerDarkConcreteMat, stairX, sy * 0.5, sz, stairW, sy, runStep + 0.06, {
          uvTile: 4,
          castShadow: i % 4 === 0,
        });
      }
      // Top concrete landing platform (lz in [-1.2, +2.0], y = BUNKER_A_ROOF_Y)
      ctx.addBox(bunkerDarkConcreteMat, stairX, BUNKER_A_ROOF_Y * 0.5, 0.4, stairW, BUNKER_A_ROOF_Y, 3.25, {
        uvTile: 4,
        castShadow: true,
      });
      // Outer East steel pipe handrail along stairs & top landing
      ctx.addLineBar(darkIronMat, -9.35, 1.05, zBot, -9.35, BUNKER_A_ROOF_Y + 1.05, zTop, 0.045, 5);
      ctx.addLineBar(darkIronMat, -9.35, 0.55, zBot, -9.35, BUNKER_A_ROOF_Y + 0.55, zTop, 0.032, 5);
      for (let p = 0; p <= 5; p++) {
        const t = p / 5;
        const pz = THREE.MathUtils.lerp(zBot, zTop, t);
        const py = THREE.MathUtils.lerp(FLOOR_PAD_Y, BUNKER_A_ROOF_Y, t);
        ctx.addCyl(darkIronMat, -9.35, py + 0.55, pz, 0.04, 0.04, 1.1, 6);
      }
      // Landing railings (East & North edges)
      ctx.addLineBar(darkIronMat, -9.35, BUNKER_A_ROOF_Y + 1.05, 2.0, -9.35, BUNKER_A_ROOF_Y + 1.05, -1.15, 0.045, 5);
      ctx.addLineBar(darkIronMat, -9.35, BUNKER_A_ROOF_Y + 1.05, -1.15, -12.0, BUNKER_A_ROOF_Y + 1.05, -1.15, 0.045, 5);
      ctx.addCyl(darkIronMat, -9.35, BUNKER_A_ROOF_Y + 0.55, -1.15, 0.04, 0.04, 1.1, 6);
      // Outer stair guard collider (prevents walking off east edge of stairs/landing, keeps stair face open at z = +13)
      addCollider(-9.25, 5.9, 0.22, 7.15, BUNKER_A_ROOF_Y + 1.3, -0.2);
      addCollider(-10.6, -1.25, 1.45, 0.22, BUNKER_A_ROOF_Y + 1.3, -0.2);
    }

    // Sloped Earth Berms heaped up West & North outer flanks of Bunker Alpha
    addEarthBerm(ctx, -59.6, 3.0, 29.0, 7.2, 4.3, Math.PI * 0.5);
    addEarthBerm(ctx, -38.0, -15.6, 34.0, 7.2, 4.3, 0);

    // Interior concrete blast baffle inside South entrance (walk cleanly around East or West side!)
    ctx.addBox(bunkerDarkConcreteMat, -34.0, wallY, 13.4, 7.6, wallH, 0.85, {
      uvTile: 4,
      castShadow: true,
      occluder: true,
    });
    ctx.addBox(hazardYellowMat, -34.0, 1.18, 13.86, 7.4, 0.24, 0.04);
    // Steel electrical breaker cabinet & fire-extinguisher cylinder mounted on North face of South blast baffle
    ctx.addBox(blastSteelMat, -35.8, BUNKER_FLOOR_Y + 1.55, 12.88, 1.15, 1.35, 0.26);
    ctx.addBox(darkIronMat, -35.8, BUNKER_FLOOR_Y + 1.55, 12.73, 0.92, 1.12, 0.04);
    ctx.addCyl(towerSteelRedMat, -31.8, BUNKER_FLOOR_Y + 1.25, 12.84, 0.11, 0.11, 0.68, 8);
    ctx.addCyl(brassTrimMat, -31.8, BUNKER_FLOOR_Y + 1.65, 12.84, 0.05, 0.07, 0.14, 6);
    addCollider(-34.0, 13.4, 3.85, 0.48, 4.6);

    // Interior dividing concrete wall separating Operations Hall (West) & Archive Vault (East)
    // Open wide doorway at lz in [-2.8, +4.2] (7.0m wide)
    ctx.addBox(bunkerDarkConcreteMat, -25.8, wallY, -7.4, 0.72, wallH, 9.2, {
      uvTile: 4,
      castShadow: true,
      occluder: true,
    });
    ctx.addBox(bunkerDarkConcreteMat, -25.8, wallY, 11.1, 0.72, wallH, 13.8, {
      uvTile: 4,
      castShadow: true,
      occluder: true,
    });
    addCollider(-25.8, -7.4, 0.42, 4.65, 4.6);
    addCollider(-25.8, 11.1, 0.42, 6.95, 4.6);

    // 4 Concrete interior structural columns in Operations Hall with chamfered plinths, capitals & overhead concrete beams
    for (const [colX, colZ] of [
      [-47.5, -4.5],
      [-47.5, 7.5],
      [-34.5, -4.5],
      [-34.5, 7.5],
    ] as const) {
      ctx.addBox(bunkerDarkConcreteMat, colX, wallY, colZ, 1.15, wallH, 1.15, {
        uvTile: 4,
        castShadow: true,
        occluder: true,
      });
      ctx.addBox(bunkerConcreteMat, colX, BUNKER_FLOOR_Y + 0.18, colZ, 1.38, 0.36, 1.38);
      ctx.addBox(bunkerConcreteMat, colX, BUNKER_FLOOR_Y + wallH - 0.18, colZ, 1.46, 0.36, 1.46);
      // Riveted iron corner bumper angles on lower half of column
      ctx.addBox(darkIronMat, colX, BUNKER_FLOOR_Y + 0.95, colZ, 1.20, 0.12, 1.20);
      addCollider(colX, colZ, 0.65, 0.65, 4.6);
    }
    // Exposed reinforced concrete ceiling beams & overhead copper cable raceways (y = 4.10 .. 4.30)
    for (const bzBeam of [-4.5, 7.5]) {
      ctx.addBox(bunkerDarkConcreteMat, -40.8, 4.16, bzBeam, 29.2, 0.34, 0.56);
    }
    for (const bxBeam of [-47.5, -34.5]) {
      ctx.addBox(bunkerDarkConcreteMat, bxBeam, 4.16, 3.0, 0.56, 0.34, 28.4);
    }
    // Overhead steel cable tray & twin copper telemetry conduits from West consoles to center plotting table
    ctx.addBox(darkIronMat, -47.2, 3.92, 1.5, 12.6, 0.08, 0.48);
    ctx.addCyl(copperCoilMat, -47.2, 3.98, 1.38, 0.04, 0.04, 12.6, 6, { rz: Math.PI * 0.5 });
    ctx.addCyl(copperCoilMat, -47.2, 3.98, 1.62, 0.04, 0.04, 12.6, 6, { rz: Math.PI * 0.5 });

    // Center Illuminated Circular Radar Plotting Table (lx = -41.0, lz = +1.5)
    ctx.addCyl(darkIronMat, -41.0, BUNKER_FLOOR_Y + 0.48, 1.5, 2.2, 2.5, 0.96, 16, {
      castShadow: true,
      occluder: true,
    });
    ctx.addCyl(brassTrimMat, -41.0, BUNKER_FLOOR_Y + 0.98, 1.5, 3.25, 3.32, 0.14, 24);
    ctx.addCyl(radarMapMat, -41.0, BUNKER_FLOOR_Y + 1.07, 1.5, 3.04, 3.04, 0.04, 24);
    // Suspended industrial green-enamel ring lamp shade hanging over the plotting table (well above head height at y = 3.45)
    const plotShade = new THREE.Mesh(new THREE.TorusGeometry(2.15, 0.11, 6, 20), darkIronMat);
    ctx.tmpGeos.push(plotShade.geometry);
    plotShade.position.set(CX - 41.0, PAD_Y + 3.45, CZ + 1.5);
    plotShade.rotation.x = Math.PI * 0.5;
    ctx.tmpGroup.add(plotShade);
    for (let r = 0; r < 4; r++) {
      const ra = (r / 4) * Math.PI * 2 + Math.PI * 0.25;
      ctx.addCyl(darkIronMat, -41.0 + Math.cos(ra) * 2.15, 3.88, 1.5 + Math.sin(ra) * 2.15, 0.025, 0.025, 0.88, 5);
    }
    // 4 steel operator stools tucked neatly around the plotting table rim
    for (let s = 0; s < 4; s++) {
      const sa = (s / 4) * Math.PI * 2 + 0.4;
      const sx = -41.0 + Math.cos(sa) * 3.55;
      const sz = 1.5 + Math.sin(sa) * 3.55;
      ctx.addCyl(darkIronMat, sx, BUNKER_FLOOR_Y + 0.32, sz, 0.05, 0.22, 0.64, 6);
      ctx.addCyl(crateWoodMat, sx, BUNKER_FLOOR_Y + 0.66, sz, 0.26, 0.26, 0.06, 8);
    }
    // Miniature wooden/brass marker blocks & brass plotter ruler on the plotting map
    for (const [mx, mz] of [
      [-40.1, 0.6],
      [-42.2, 1.9],
      [-40.6, 2.6],
    ] as const) {
      ctx.addBox(hazardYellowMat, mx, BUNKER_FLOOR_Y + 1.16, mz, 0.24, 0.14, 0.14, { ry: mx });
    }
    ctx.addBox(brassTrimMat, -41.3, BUNKER_FLOOR_Y + 1.11, 0.7, 1.35, 0.025, 0.09, { ry: 0.48 });
    addCollider(-41.0, 1.5, 3.25, 3.25, 1.5, 0);
    addLightAnchor(-41.0, 2.1, 1.5, 0x72f0ad, 9.5, 15.0, 0.12);

    // Banks of 1930s Vacuum-Tube Radar & Radio Consoles along West & North Walls
    for (const cz of [-7.0, -2.5, 2.0, 6.5, 11.0]) {
      ctx.addBox(darkIronMat, -53.8, BUNKER_FLOOR_Y + 1.08, cz, 1.3, 2.16, 3.6, {
        castShadow: true,
        occluder: true,
      });
      ctx.addBox(consolePanelMat, -53.12, BUNKER_FLOOR_Y + 1.32, cz, 3.36, 1.24, 0.06, {
        ry: Math.PI * 0.5,
      });
      ctx.addBox(darkIronMat, -52.85, BUNKER_FLOOR_Y + 0.44, cz, 0.65, 0.88, 3.5);
      // Top ceramic insulators & brass tuning dials rising above each radio rack
      ctx.addCyl(porcelainMat, -53.8, BUNKER_FLOOR_Y + 2.32, cz - 0.9, 0.07, 0.10, 0.34, 6);
      ctx.addCyl(porcelainMat, -53.8, BUNKER_FLOOR_Y + 2.32, cz + 0.9, 0.07, 0.10, 0.34, 6);
      ctx.addLineBar(copperCoilMat, -53.8, BUNKER_FLOOR_Y + 2.48, cz - 0.9, -53.8, BUNKER_FLOOR_Y + 2.48, cz + 0.9, 0.025, 5);
    }
    addCollider(-53.4, 2.0, 1.2, 11.2, 2.6, 0);

    for (const cxN of [-46.5, -40.5, -34.5]) {
      ctx.addBox(darkIronMat, cxN, BUNKER_FLOOR_Y + 1.08, -10.1, 4.4, 2.16, 1.25, {
        castShadow: true,
        occluder: true,
      });
      ctx.addBox(consolePanelMat, cxN, BUNKER_FLOOR_Y + 1.32, -9.44, 4.1, 1.24, 0.06);
      // Vertical steel conduit risers feeding ceiling raceway
      ctx.addCyl(rustSteelMat, cxN - 1.4, BUNKER_FLOOR_Y + 3.18, -10.35, 0.045, 0.045, 2.05, 6);
      ctx.addCyl(rustSteelMat, cxN + 1.4, BUNKER_FLOOR_Y + 3.18, -10.35, 0.045, 0.045, 2.05, 6);
    }
    addCollider(-40.5, -10.0, 8.6, 0.85, 2.6, 0);

    // Ionosphere physics chalkboard mounted on the interior dividing wall
    ctx.addBox(darkIronMat, -26.22, BUNKER_FLOOR_Y + 2.05, 9.2, 0.08, 1.95, 3.85);
    ctx.addBox(radarChalkMat, -26.28, BUNKER_FLOOR_Y + 2.05, 9.2, 3.64, 1.78, 0.04, {
      ry: -Math.PI * 0.5,
    });

    // Broken 1930s Circular CRT PPI Radar Scope Consoles ringing the Operations Hall!
    // (Mix of cracked sputtering emerald scopes and shattered dead cathode-ray tubes)
    addBrokenRadarScopeUnit(ctx, -49.8, BUNKER_FLOOR_Y, -6.2, 0.72, 'cracked_lit');
    addBrokenRadarScopeUnit(ctx, -49.8, BUNKER_FLOOR_Y, 1.5, Math.PI * 0.5, 'shattered_dead', { askew: 0.08 });
    addBrokenRadarScopeUnit(ctx, -49.8, BUNKER_FLOOR_Y, 9.2, 2.35, 'cracked_lit');
    addBrokenRadarScopeUnit(ctx, -31.8, BUNKER_FLOOR_Y, -6.8, -0.52, 'shattered_dead', { askew: -0.06 });
    addBrokenRadarScopeUnit(ctx, -28.4, BUNKER_FLOOR_Y, -3.2, -Math.PI * 0.5, 'cracked_lit');
    addBrokenRadarScopeUnit(ctx, -28.4, BUNKER_FLOOR_Y, 5.8, -1.78, 'shattered_dead', { askew: 0.11 });

    // Archive & Specimen Vault furnishings (East Room: lx in [-25, -13])
    // Steel filing cabinets along dividing wall with brass drawer pulls + specimen rack along East wall
    for (let i = 0; i < 4; i++) {
      const fz = 6.2 + i * 1.45;
      ctx.addBox(blastSteelMat, -24.7, BUNKER_FLOOR_Y + 0.85, fz, 0.9, 1.7, 1.2, {
        uvTile: 2,
        castShadow: true,
      });
      for (const dy of [0.35, 0.72, 1.09, 1.46]) {
        ctx.addBox(brassTrimMat, -24.22, BUNKER_FLOOR_Y + dy, fz, 0.04, 0.04, 0.24);
      }
    }
    addCollider(-24.7, 8.4, 0.55, 3.0, 2.0, 0);
    // Steel archive specimen shelving along East Archive wall (lx = -13.6, lz in [1.0, 6.2])
    for (const sy of [0.55, 1.25, 1.95]) {
      ctx.addBox(darkIronMat, -13.6, BUNKER_FLOOR_Y + sy, 3.6, 0.78, 0.06, 4.8);
    }
    for (const szP of [1.25, 3.6, 5.95]) {
      ctx.addBox(darkIronMat, -13.6, BUNKER_FLOOR_Y + 1.12, szP, 0.78, 2.24, 0.08);
    }
    for (let k = 0; k < 5; k++) {
      const kz = 1.6 + k * 0.95;
      ctx.addCyl(lensGlassMat, -13.6, BUNKER_FLOOR_Y + 1.48, kz, 0.12, 0.13, 0.36, 8);
      ctx.addCyl(brassTrimMat, -13.6, BUNKER_FLOOR_Y + 2.12, kz, 0.18, 0.18, 0.22, 8);
    }
    addCollider(-13.6, 3.6, 0.48, 2.5, 2.3, 0);
    // Lab workbench under South observation slit with Leyden-jar capacitor array + brass coil + broken radar scope
    ctx.addBox(crateWoodMat, -19.5, BUNKER_FLOOR_Y + 0.48, 15.6, 7.6, 0.96, 1.15, { castShadow: true });
    for (let j = 0; j < 3; j++) {
      const jx = -22.2 + j * 1.8;
      ctx.addCyl(lensGlassMat, jx, BUNKER_FLOOR_Y + 1.22, 15.6, 0.18, 0.20, 0.52, 8);
      ctx.addCyl(copperCoilMat, jx, BUNKER_FLOOR_Y + 1.54, 15.6, 0.05, 0.05, 0.24, 6);
    }
    addBrokenRadarScopeUnit(ctx, -17.0, BUNKER_FLOOR_Y + 0.96, 15.5, Math.PI - 0.18, 'shattered_dead', {
      benchtop: true,
      askew: 0.09,
    });
    addCollider(-19.5, 15.6, 3.85, 0.65, 1.7, 0);
    addCrate(ctx, -15.2, BUNKER_FLOOR_Y, 8.2, 1.8, 1.4, 1.6, 0.14);
    addCrate(ctx, -15.6, BUNKER_FLOOR_Y, 10.6, 1.5, 1.2, 1.5, -0.22);
    addCrate(ctx, -15.2, BUNKER_FLOOR_Y + 1.4, 8.2, 1.2, 0.95, 1.1, 0.35, false);

    // Dim atmospheric overhead cage lamps in Bunker Alpha
    addCageLamp(ctx, -48.0, 4.14, 1.5, 0xffc87a, 8.5, 16.0, false, true);
    addCageLamp(ctx, -34.0, 4.14, 1.5, 0xffc87a, 8.0, 16.0, false, true);
    addCageLamp(ctx, -19.5, 4.14, -4.0, 0xffc472, 7.5, 15.0, false, true);
    addCageLamp(ctx, -19.5, 4.14, 11.0, 0x90edb4, 6.5, 14.0, true, true);
    // Exterior South entrance sconce + perspective cone spotlight
    addCageLamp(ctx, -34.0, 3.74, z1 + 1.8, 0xffcf82, 11.0, 22.0, false, true);
    addSpotCone(-34.0, 3.65, z1 + 1.8, 0, -0.92, 0.39, 0.66, 0.45, 24.0, 0xffd082, 1.4);

    // WALKABLE COVERED CONCRETE BLAST TUNNEL connecting Bunker Alpha (z = -12) to Radar Pedestal (z = -40)
    // Tunnel footprint: lx in [-17.8, -13.2] (4.6m exterior, 3.6m clear walkable interior!), lz in [-40, -12] (28m long)
    {
      const txC = -15.5;
      const tz0 = -40.0;
      const tz1 = -12.0;
      const tLen = tz1 - tz0; // 28m
      const tzC = (tz0 + tz1) * 0.5; // -26.0
      const tH = 3.65;
      ctx.addBox(bunkerDarkConcreteMat, txC, BUNKER_FLOOR_Y * 0.5, tzC, 4.6, BUNKER_FLOOR_Y, tLen, {
        uvTile: 6,
      });
      // Roof slab
      ctx.addBox(bunkerConcreteMat, txC, BUNKER_FLOOR_Y + tH + 0.25, tzC, 5.0, 0.50, tLen, {
        uvTile: 6,
        castShadow: true,
        occluder: true,
      });
      // West & East concrete walls with narrow slotted vision vents, blast portal ribs & power conduit pipes
      for (const side of [-1, 1] as const) {
        const wx = txC + side * 2.05;
        ctx.addBox(bunkerConcreteMat, wx, BUNKER_FLOOR_Y + 0.85, tzC, 0.50, 1.70, tLen, {
          uvTile: 6,
          castShadow: true,
          occluder: true,
        });
        ctx.addBox(bunkerConcreteMat, wx, BUNKER_FLOOR_Y + 3.02, tzC, 0.50, 1.26, tLen, {
          uvTile: 6,
          castShadow: true,
          occluder: true,
        });
        // Solid piers between vision slits + exterior concrete buttress fins every 4.5m
        for (let z = tz0 + 1.4; z <= tz1 - 1.2; z += 4.5) {
          ctx.addBox(bunkerConcreteMat, wx, BUNKER_FLOOR_Y + 2.05, z, 0.52, 0.72, 1.8, {
            castShadow: true,
          });
          ctx.addBox(bunkerDarkConcreteMat, wx + side * 0.42, BUNKER_FLOOR_Y + 1.8, z, 0.44, 3.55, 0.52, {
            castShadow: true,
          });
        }
        // Interior wall-mounted heavy copper/steel conduit pipes linking Bunker Alpha to Radar Bunker
        ctx.addCyl(rustSteelMat, wx - side * 0.30, BUNKER_FLOOR_Y + 2.95, tzC, 0.05, 0.05, tLen - 0.6, 6, {
          rx: Math.PI * 0.5,
        });
        ctx.addCyl(copperCoilMat, wx - side * 0.30, BUNKER_FLOOR_Y + 3.16, tzC, 0.04, 0.04, tLen - 0.6, 6, {
          rx: Math.PI * 0.5,
        });
        addCollider(wx, tzC, 0.30, tLen * 0.5, 4.3);
      }
      // Transverse interior concrete blast ceiling ribs every 4.5m (clear height 3.40m)
      for (let z = tz0 + 1.4; z <= tz1 - 1.2; z += 4.5) {
        ctx.addBox(bunkerDarkConcreteMat, txC, BUNKER_FLOOR_Y + tH - 0.14, z, 3.65, 0.26, 0.38);
      }
      addRainShelter(txC - 2.3, txC + 2.3, tz0, tz1, 4.3);
      // Dim caged lamps down the blast corridor
      addCageLamp(ctx, txC, BUNKER_FLOOR_Y + tH - 0.14, -19.0, 0xffc674, 5.5, 12.0, false, true);
      addCageLamp(ctx, txC, BUNKER_FLOOR_Y + tH - 0.14, -33.0, 0xffc674, 5.5, 12.0, false, true);
    }

    finalizeChunk(ctx, -34, -8, 48.0, MAX_VISIBLE_DIST);
  }

  // =========================================================================
  // 5. CHUNK 3: RADAR PEDESTAL BUNKER + LIVE GIANT ROTATING RADAR DISH
  // =========================================================================
  const RADAR_LX = -11.0;
  const RADAR_LZ = -48.0;
  const RADAR_DECK_Y = 10.6;
  let radarTurntableGroup: THREE.Group | null = null;
  let radarDriveShaftGroup: THREE.Group | null = null;
  const radarDishWorldMat = new THREE.Matrix4();
  const radarDishWorldCenter = new THREE.Vector3(
    CX + RADAR_LX,
    PAD_Y + RADAR_DECK_Y + 8.0,
    CZ + RADAR_LZ
  );

  {
    const ctx = makeChunkCtx();
    // Walkable concrete pedestal bunker base: lx in [-19, -3], lz in [-56, -40] (16m x 16m, 10.6m tall)
    const rx0 = RADAR_LX - 8.0; // -19
    const rx1 = RADAR_LX + 8.0; // -3
    const rz0 = RADAR_LZ - 8.0; // -56
    const rz1 = RADAR_LZ + 8.0; // -40
    const baseH = 4.2;
    const roofBottomY = BUNKER_FLOOR_Y + baseH; // 4.34m
    const roofThick = 0.76;
    const roofTopY = roofBottomY + roofThick; // 5.10m
    const upperBotY = roofTopY - 0.04; // Tucked 4cm into roof slab to avoid any coplanar seam
    const upperH = RADAR_DECK_Y - upperBotY; // 5.54m

    ctx.addBox(bunkerDarkConcreteMat, RADAR_LX, BUNKER_FLOOR_Y * 0.5, RADAR_LZ, 16.0, BUNKER_FLOOR_Y, 16.0, {
      uvTile: 6,
    });
    // Full-footprint reinforced concrete bunker roof slab sealing all 4 square corners (y = 4.34 .. 5.10)
    ctx.addBox(
      bunkerConcreteMat,
      RADAR_LX,
      roofBottomY + roofThick * 0.5,
      RADAR_LZ,
      16.5,
      roofThick,
      16.5,
      {
        uvTile: 6,
        castShadow: true,
        occluder: true,
      }
    );
    // Low perimeter concrete roof parapet coping framing the 4 filled roof corners (y = 5.10 .. 5.46)
    const paraY = roofTopY + 0.18;
    ctx.addBox(bunkerDarkConcreteMat, RADAR_LX, paraY, RADAR_LZ - 8.01, 16.5, 0.36, 0.48, {
      uvTile: 6,
      castShadow: true,
      occluder: true,
    });
    ctx.addBox(bunkerDarkConcreteMat, RADAR_LX, paraY, RADAR_LZ + 8.01, 16.5, 0.36, 0.48, {
      uvTile: 6,
      castShadow: true,
      occluder: true,
    });
    ctx.addBox(bunkerDarkConcreteMat, RADAR_LX - 8.01, paraY, RADAR_LZ, 0.48, 0.36, 15.54, {
      uvTile: 6,
      castShadow: true,
      occluder: true,
    });
    ctx.addBox(bunkerDarkConcreteMat, RADAR_LX + 8.01, paraY, RADAR_LZ, 0.48, 0.36, 15.54, {
      uvTile: 6,
      castShadow: true,
      occluder: true,
    });
    // 4 armored steel pressure-relief ventilator mushrooms tucked into the 4 filled roof corners (y = 5.10)
    for (const sx of [-1, 1] as const) {
      for (const sz of [-1, 1] as const) {
        const vx = RADAR_LX + sx * 6.35;
        const vz = RADAR_LZ + sz * 6.35;
        ctx.addCyl(bunkerDarkConcreteMat, vx, roofTopY + 0.36, vz, 0.56, 0.64, 0.72, 8, { castShadow: true });
        ctx.addCyl(blastSteelMat, vx, roofTopY + 0.86, vz, 0.42, 0.42, 0.32, 8);
        ctx.addCyl(darkIronMat, vx, roofTopY + 1.06, vz, 0.72, 0.78, 0.16, 8, { castShadow: true });
      }
    }
    // Tapered octagonal upper concrete radar pedestal rising from the roof deck (y = 5.06 .. 10.60)
    ctx.addCyl(bunkerConcreteMat, RADAR_LX, upperBotY + upperH * 0.5, RADAR_LZ, 6.2, 8.2, upperH, 8, {
      ry: Math.PI / 8,
      castShadow: true,
      occluder: true,
    });
    // Exterior armored high-voltage & telemetry cable bus climbing the West face of the octagonal tower
    const rWestBot = 8.2 * Math.cos(Math.PI / 8) + 0.14;
    const rWestTop = 6.2 * Math.cos(Math.PI / 8) + 0.14;
    for (const zOff of [-0.28, 0.0, 0.28]) {
      ctx.addLineBar(
        zOff === 0 ? copperCoilMat : darkIronMat,
        RADAR_LX - rWestBot,
        roofTopY,
        RADAR_LZ + zOff,
        RADAR_LX - rWestTop,
        RADAR_DECK_Y - 0.2,
        RADAR_LZ + zOff,
        zOff === 0 ? 0.09 : 0.065,
        6
      );
    }
    // Flared concrete turntable ring collar at deck level
    ctx.addCyl(bunkerDarkConcreteMat, RADAR_LX, RADAR_DECK_Y - 0.35, RADAR_LZ, 6.8, 6.4, 0.72, 16, {
      castShadow: true,
    });
    // Steel safety catwalk railing posts around the upper radar deck
    for (let i = 0; i < 16; i++) {
      const a0 = (i / 16) * Math.PI * 2;
      const a1 = ((i + 1) / 16) * Math.PI * 2;
      const rRail = 6.55;
      ctx.addCyl(
        darkIronMat,
        RADAR_LX + Math.cos(a0) * rRail,
        RADAR_DECK_Y + 0.55,
        RADAR_LZ + Math.sin(a0) * rRail,
        0.04,
        0.04,
        1.1,
        5
      );
      ctx.addLineBar(
        darkIronMat,
        RADAR_LX + Math.cos(a0) * rRail,
        RADAR_DECK_Y + 1.05,
        RADAR_LZ + Math.sin(a0) * rRail,
        RADAR_LX + Math.cos(a1) * rRail,
        RADAR_DECK_Y + 1.05,
        RADAR_LZ + Math.sin(a1) * rRail,
        0.04,
        4
      );
    }

    // Ground-floor walkable concrete walls:
    // - North & West solid
    // - South wall open at lx in [-17.4, -13.6] connecting cleanly to the Covered Blast Tunnel!
    // - East wall open at lz in [-50.2, -45.8] (4.4m wide courtyard doorway!)
    const wY = BUNKER_FLOOR_Y + baseH * 0.5;
    ctx.addBox(bunkerConcreteMat, RADAR_LX, wY, rz0 + 0.5, 16.0, baseH, 1.0, {
      uvTile: 6,
      castShadow: true,
      occluder: true,
    });
    ctx.addBox(bunkerConcreteMat, rx0 + 0.5, wY, RADAR_LZ, 1.0, baseH, 16.0, {
      uvTile: 6,
      castShadow: true,
      occluder: true,
    });
    // South wall split around tunnel mouth (-17.4 .. -13.6) + header lintel above blast tunnel ceiling
    ctx.addBox(bunkerConcreteMat, -18.2, wY, rz1 - 0.5, 1.6, baseH, 1.0, {
      uvTile: 4,
      castShadow: true,
      occluder: true,
    });
    ctx.addBox(bunkerConcreteMat, -8.3, wY, rz1 - 0.5, 10.6, baseH, 1.0, {
      uvTile: 6,
      castShadow: true,
      occluder: true,
    });
    ctx.addBox(bunkerConcreteMat, -15.5, 4.06, rz1 - 0.5, 4.0, 0.56, 1.0, {
      uvTile: 4,
      castShadow: true,
      occluder: true,
    });
    // East wall split around 4.4m doorway (-50.2 .. -45.8)
    ctx.addBox(bunkerConcreteMat, rx1 - 0.5, wY, -53.1, 1.0, baseH, 5.8, {
      uvTile: 5,
      castShadow: true,
      occluder: true,
    });
    ctx.addBox(bunkerConcreteMat, rx1 - 0.5, wY, -42.9, 1.0, baseH, 5.8, {
      uvTile: 5,
      castShadow: true,
      occluder: true,
    });
    ctx.addBox(bunkerConcreteMat, rx1 - 0.5, 3.84, RADAR_LZ, 1.0, 1.0, 4.6, {
      castShadow: true,
      occluder: true,
    });
    // Stepped brutalist corner buttresses anchoring all 4 square corners of the Radar Pedestal Bunker
    for (const sx of [-1, 1] as const) {
      for (const sz of [-1, 1] as const) {
        addConcreteButtress(ctx, RADAR_LX + sx * 7.85, RADAR_LZ + sz * 7.85, 1.15, baseH, 1.15, Math.PI * 0.25);
      }
    }
    // Cantilevered concrete blast canopy & detailed swung-open riveted steel blast door at East doorway
    ctx.addBox(bunkerDarkConcreteMat, rx1 + 0.92, 4.12, RADAR_LZ, 2.0, 0.44, 5.6, { castShadow: true });
    addBlastDoorLeaf(ctx, rx1 + 1.12, 1.84, RADAR_LZ + 2.55, 2.25, 3.32, 0.24, -0.22, -1);
    addCollider(rx1 + 1.12, RADAR_LZ + 2.55, 1.15, 0.35, 3.6);

    // Colliders & rain shelter for Radar Pedestal Bunker
    addCollider(RADAR_LX, rz0 + 0.5, 8.0, 0.55, 11.0);
    addCollider(rx0 + 0.5, RADAR_LZ, 0.55, 8.0, 11.0);
    addCollider(-18.2, rz1 - 0.5, 0.85, 0.55, 11.0);
    addCollider(-8.3, rz1 - 0.5, 5.35, 0.55, 11.0);
    addCollider(rx1 - 0.5, -53.1, 0.55, 2.95, 11.0);
    addCollider(rx1 - 0.5, -42.9, 0.55, 2.95, 11.0);
    // Upper tower & dish sky obstacle
    skyObstacles.push({
      minX: CX + RADAR_LX - 11.5,
      maxX: CX + RADAR_LX + 11.5,
      minZ: CZ + RADAR_LZ - 11.5,
      maxZ: CZ + RADAR_LZ + 11.5,
      minY: PAD_Y,
      maxY: PAD_Y + 31.0,
    });
    addRainShelter(rx0, rx1, rz0, rz1, 10.6);

    // Interior Radar Drive Gearbox Housing + Reduction Spur Gear + Electric Motor Busbars + Safety Handrail + Ceiling Beams
    ctx.addCyl(blastSteelMat, RADAR_LX, BUNKER_FLOOR_Y + 0.52, RADAR_LZ, 1.85, 2.1, 1.04, 12, { castShadow: true });
    ctx.addCyl(brassTrimMat, RADAR_LX, BUNKER_FLOOR_Y + 1.12, RADAR_LZ, 1.48, 1.54, 0.18, 16);
    ctx.addCyl(darkIronMat, RADAR_LX, BUNKER_FLOOR_Y + 4.02, RADAR_LZ, 1.15, 1.35, 0.38, 12);
    // Steel safety guardrail stanchions & top rail encircling the central rotating azimuth drive shaft
    for (let g = 0; g < 8; g++) {
      const a0 = (g / 8) * Math.PI * 2;
      const a1 = ((g + 1) / 8) * Math.PI * 2;
      const rG = 2.08;
      ctx.addCyl(hazardYellowMat, RADAR_LX + Math.cos(a0) * rG, BUNKER_FLOOR_Y + 0.56, RADAR_LZ + Math.sin(a0) * rG, 0.035, 0.035, 1.12, 5);
      ctx.addLineBar(
        hazardYellowMat,
        RADAR_LX + Math.cos(a0) * rG,
        BUNKER_FLOOR_Y + 1.10,
        RADAR_LZ + Math.sin(a0) * rG,
        RADAR_LX + Math.cos(a1) * rG,
        BUNKER_FLOOR_Y + 1.10,
        RADAR_LZ + Math.sin(a1) * rG,
        0.032,
        5
      );
    }
    // Overhead steel radial ceiling I-beams anchored cleanly into the solid concrete roof slab (y = 4.22)
    ctx.addBox(darkIronMat, RADAR_LX, roofBottomY - 0.12, RADAR_LZ, 14.2, 0.24, 0.34);
    ctx.addBox(darkIronMat, RADAR_LX, roofBottomY - 0.12, RADAR_LZ, 0.34, 0.24, 14.2);
    ctx.addBox(darkIronMat, RADAR_LX - 4.8, BUNKER_FLOOR_Y + 1.05, RADAR_LZ - 5.2, 3.6, 2.1, 1.2, { castShadow: true });
    ctx.addBox(consolePanelMat, RADAR_LX - 4.8, BUNKER_FLOOR_Y + 1.25, RADAR_LZ - 4.56, 3.3, 1.2, 0.06);
    ctx.addBox(copperCoilMat, RADAR_LX + 3.2, BUNKER_FLOOR_Y + 0.9, RADAR_LZ - 5.2, 1.8, 1.8, 1.4, { castShadow: true });
    // Overhead copper drive power busbars feeding from the NE motor cabinet to the central azimuth gearbox
    ctx.addLineBar(copperCoilMat, RADAR_LX + 3.2, BUNKER_FLOOR_Y + 1.82, RADAR_LZ - 5.2, RADAR_LX + 3.2, 3.65, RADAR_LZ - 5.2, 0.055, 6);
    ctx.addLineBar(copperCoilMat, RADAR_LX + 3.2, 3.65, RADAR_LZ - 5.2, RADAR_LX + 0.7, 3.65, RADAR_LZ - 0.7, 0.055, 6);
    addBrokenRadarScopeUnit(ctx, RADAR_LX - 5.4, BUNKER_FLOOR_Y, RADAR_LZ + 0.6, Math.PI * 0.5 - 0.15, 'cracked_lit');
    addBrokenRadarScopeUnit(ctx, RADAR_LX + 4.2, BUNKER_FLOOR_Y, RADAR_LZ + 4.4, -2.55, 'shattered_dead', {
      askew: -0.09,
    });
    addCollider(RADAR_LX, RADAR_LZ, 2.15, 2.15, 4.4, 0);
    addCollider(RADAR_LX - 4.8, RADAR_LZ - 5.2, 1.9, 0.7, 2.5, 0);
    addCageLamp(ctx, RADAR_LX - 3.6, 4.18, RADAR_LZ + 3.0, 0x8ef0b2, 8.0, 15.0, true, true);
    addCageLamp(ctx, RADAR_LX + 3.8, 4.18, RADAR_LZ - 2.0, 0xffc674, 7.5, 15.0, false, true);

    // Exterior steel service ladder: lower flight outside the North bunker wall + upper flight on the NE tower face
    const lowerLadX = RADAR_LX + 5.6;
    const lowerLadZ = rz0 - 0.34;
    for (const side of [-0.28, 0.28] as const) {
      ctx.addCyl(darkIronMat, lowerLadX + side, 2.95, lowerLadZ, 0.025, 0.025, 5.1, 5);
    }
    for (let y = 0.6; y <= roofTopY + 0.35; y += 0.45) {
      ctx.addBox(darkIronMat, lowerLadX, y, lowerLadZ, 0.56, 0.04, 0.04);
    }
    const neDiag = Math.SQRT1_2;
    const rFaceBot = 8.2 * Math.cos(Math.PI / 8) + 0.18;
    const rFaceTop = 6.2 * Math.cos(Math.PI / 8) + 0.18;
    for (let y = roofTopY + 0.45; y <= RADAR_DECK_Y; y += 0.45) {
      const t = Math.max(0, Math.min(1, (y - upperBotY) / upperH));
      const rFace = rFaceBot + (rFaceTop - rFaceBot) * t;
      ctx.addBox(darkIronMat, RADAR_LX + neDiag * rFace, y, RADAR_LZ - neDiag * rFace, 0.56, 0.04, 0.04, {
        ry: -Math.PI * 0.25,
      });
    }

    finalizeChunk(ctx, RADAR_LX, RADAR_LZ, 26.0, MAX_TOWER_VISIBLE_DIST);

    // Build LIVE ROTATING RADAR DISH & INTERIOR DRIVE SHAFT (animated every frame + live shadows!)
    const turntableTmp = new THREE.Group();
    const tGeos: THREE.BufferGeometry[] = [];
    const addTGeo = <T extends THREE.BufferGeometry>(g: T): T => {
      tGeos.push(g);
      return g;
    };
    const addTBox = (
      mat: THREE.Material,
      x: number,
      y: number,
      z: number,
      w: number,
      h: number,
      d: number,
      rx = 0,
      ry = 0,
      rz = 0
    ) => {
      const m = new THREE.Mesh(addTGeo(new THREE.BoxGeometry(w, h, d)), mat);
      m.position.set(x, y, z);
      m.rotation.set(rx, ry, rz);
      turntableTmp.add(m);
    };
    const addTCyl = (
      mat: THREE.Material,
      x: number,
      y: number,
      z: number,
      rt: number,
      rb: number,
      h: number,
      segs: number,
      rx = 0,
      ry = 0,
      rz = 0
    ) => {
      const m = new THREE.Mesh(addTGeo(new THREE.CylinderGeometry(rt, rb, h, segs)), mat);
      m.position.set(x, y, z);
      m.rotation.set(rx, ry, rz);
      turntableTmp.add(m);
    };

    // Azimuth ring gear & heavy trunnion yoke (in turntable local space: y = 0 at RADAR_DECK_Y)
    addTCyl(darkIronMat, 0, 0.42, 0, 4.3, 4.5, 0.84, 20);
    addTCyl(brassTrimMat, 0, 0.88, 0, 3.85, 3.85, 0.16, 20);
    // Twin angled steel A-frame yoke towers supporting the dish trunnion at y = 8.4m
    for (const s of [-1, 1] as const) {
      addTBox(blastSteelMat, s * 3.1, 4.3, 0, 1.05, 7.6, 2.2, 0, 0, s * 0.08);
      addTBox(darkIronMat, s * 3.55, 8.15, 0, 1.2, 1.35, 1.45);
    }
    addTBox(darkIronMat, 0, 7.85, 0, 6.8, 1.1, 1.5);

    // Parabolic Dish Sub-Group tilted 22° upward (rotateX = -0.38 so +Z dish face aims skyward!)
    const dishLocal = new THREE.Group();
    dishLocal.position.set(0, 8.4, 0);
    dishLocal.rotation.x = -0.38;
    const dishRadius = 9.5; // 19.0m diameter giant parabolic dish!
    const dishDepth = 2.65;
    const focalZ = 7.45;

    // Rear steel counterweight housing & structural spider hub
    const cwMesh = new THREE.Mesh(addTGeo(new THREE.BoxGeometry(4.6, 2.6, 2.4)), blastSteelMat);
    cwMesh.position.set(0, 0, -3.2);
    dishLocal.add(cwMesh);
    const hubMesh = new THREE.Mesh(
      addTGeo(new THREE.CylinderGeometry(2.1, 2.35, 1.2, 12)),
      darkIronMat
    );
    hubMesh.rotation.x = Math.PI * 0.5;
    hubMesh.position.set(0, 0, -0.7);
    dishLocal.add(hubMesh);

    // 16 curved radial parabolic truss ribs + rear backing struts
    const numRibs = 16;
    const ribSegs = 6;
    const _rA = new THREE.Vector3();
    const _rB = new THREE.Vector3();
    const _rMid = new THREE.Vector3();
    const _rDir = new THREE.Vector3();
    const _rUp = new THREE.Vector3(0, 1, 0);
    const _rQ = new THREE.Quaternion();
    const addDishBar = (
      mat: THREE.Material,
      a: THREE.Vector3,
      b: THREE.Vector3,
      rad: number,
      segs = 5
    ) => {
      _rDir.subVectors(b, a);
      const len = _rDir.length();
      if (len < 0.01) return;
      _rMid.addVectors(a, b).multiplyScalar(0.5);
      _rDir.divideScalar(len);
      _rQ.setFromUnitVectors(_rUp, _rDir);
      const bar = new THREE.Mesh(addTGeo(new THREE.CylinderGeometry(rad, rad, len, segs)), mat);
      bar.position.copy(_rMid);
      bar.quaternion.copy(_rQ);
      dishLocal.add(bar);
    };

    for (let i = 0; i < numRibs; i++) {
      const ang = (i / numRibs) * Math.PI * 2;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      for (let s = 0; s < ribSegs; s++) {
        const f0 = s / ribSegs;
        const f1 = (s + 1) / ribSegs;
        const r0 = f0 * dishRadius;
        const r1 = f1 * dishRadius;
        const z0 = f0 * f0 * dishDepth;
        const z1 = f1 * f1 * dishDepth;
        _rA.set(ca * r0, sa * r0, z0);
        _rB.set(ca * r1, sa * r1, z1);
        addDishBar(galvSteelMat, _rA, _rB, 0.11, 5);
      }
      // Diagonal back truss brace from rear hub to outer rib ring
      if (i % 2 === 0) {
        _rA.set(ca * 1.9, sa * 1.9, -2.2);
        _rB.set(ca * (dishRadius * 0.78), sa * (dishRadius * 0.78), 0.78 * 0.78 * dishDepth);
        addDishBar(darkIronMat, _rA, _rB, 0.09, 5);
      }
    }

    // 5 concentric circular steel reflector rings
    for (const frac of [0.24, 0.44, 0.64, 0.84, 1.0]) {
      const rr = frac * dishRadius;
      const rz = frac * frac * dishDepth;
      const ring = new THREE.Mesh(
        addTGeo(new THREE.TorusGeometry(rr, frac === 1.0 ? 0.16 : 0.085, 6, 32)),
        frac === 1.0 ? towerSteelIvoryMat : galvSteelMat
      );
      ring.position.set(0, 0, rz);
      dishLocal.add(ring);
    }

    // Curved parabolic open wire-grid reflector surface (lathe profile rotated so axis is +Z)
    const lathePts: THREE.Vector2[] = [];
    for (let k = 0; k <= 8; k++) {
      const f = k / 8;
      lathePts.push(new THREE.Vector2(Math.max(0.15, f * dishRadius), f * f * dishDepth));
    }
    const dishLatheGeo = addTGeo(new THREE.LatheGeometry(lathePts, 28));
    // Scale UVs so the wire-mesh texture repeats cleanly across the parabolic bowl
    const dUv = dishLatheGeo.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < dUv.count; i++) {
      dUv.setXY(i, dUv.getX(i) * 14.0, dUv.getY(i) * 5.0);
    }
    const dishMesh = new THREE.Mesh(dishLatheGeo, radarMeshMat);
    dishMesh.rotation.x = Math.PI * 0.5;
    dishLocal.add(dishMesh);

    // Forward Quadrupod Feed-Horn Struts & Copper Waveguide Emitter at focus
    for (let q = 0; q < 4; q++) {
      const qa = (q / 4) * Math.PI * 2 + Math.PI * 0.25;
      _rA.set(Math.cos(qa) * 5.6, Math.sin(qa) * 5.6, 0.35 * dishDepth);
      _rB.set(Math.cos(qa) * 0.42, Math.sin(qa) * 0.42, focalZ);
      addDishBar(towerSteelIvoryMat, _rA, _rB, 0.10, 6);
    }
    const feedBody = new THREE.Mesh(
      addTGeo(new THREE.CylinderGeometry(0.65, 0.88, 1.35, 10)),
      copperCoilMat
    );
    feedBody.rotation.x = Math.PI * 0.5;
    feedBody.position.set(0, 0, focalZ);
    dishLocal.add(feedBody);
    const feedHorn = new THREE.Mesh(
      addTGeo(new THREE.CylinderGeometry(1.15, 0.52, 0.72, 10)),
      brassTrimMat
    );
    feedHorn.rotation.x = Math.PI * 0.5;
    feedHorn.position.set(0, 0, focalZ - 0.85);
    dishLocal.add(feedHorn);
    const feedLamp = new THREE.Mesh(
      addTGeo(new THREE.SphereGeometry(0.28, 8, 8)),
      radarFeedBeaconMat
    );
    feedLamp.position.set(0, 0, focalZ + 0.85);
    dishLocal.add(feedLamp);

    turntableTmp.add(dishLocal);
    turntableTmp.updateMatrixWorld(true);

    // Bake rotating turntable + dish into minimal draw calls inside radarTurntableGroup!
    radarTurntableGroup = new THREE.Group();
    radarTurntableGroup.position.set(CX + RADAR_LX, PAD_Y + RADAR_DECK_Y, CZ + RADAR_LZ);
    const dishParts = bakeGroupToParts(turntableTmp, regGeo);
    for (let i = 0; i < dishParts.length; i++) {
      const m = new THREE.Mesh(dishParts[i].geo, dishParts[i].mat);
      m.receiveShadow = true;
      radarTurntableGroup.add(m);
    }
    for (let i = 0; i < tGeos.length; i++) tGeos[i].dispose();
    group.add(radarTurntableGroup);

    // Synchronized rotating central steel azimuth drive shaft inside the walkable Radar Bunker base!
    radarDriveShaftGroup = new THREE.Group();
    radarDriveShaftGroup.position.set(CX + RADAR_LX, PAD_Y + BUNKER_FLOOR_Y + 2.55, CZ + RADAR_LZ);
    const shaftGeo = regGeo(new THREE.CylinderGeometry(0.46, 0.52, 3.3, 10));
    radarDriveShaftGroup.add(new THREE.Mesh(shaftGeo, brassTrimMat));
    const spokesGeo = regGeo(new THREE.BoxGeometry(2.55, 0.24, 0.34));
    const spokeA = new THREE.Mesh(spokesGeo, darkIronMat);
    spokeA.position.y = -1.1;
    radarDriveShaftGroup.add(spokeA);
    const spokeB = new THREE.Mesh(spokesGeo, darkIronMat);
    spokeB.position.y = -1.1;
    spokeB.rotation.y = Math.PI * 0.5;
    radarDriveShaftGroup.add(spokeB);
    group.add(radarDriveShaftGroup);
  }

  // =========================================================================
  // 6. CHUNK 4: ASTRONOMICAL OBSERVATORY & GIANT 17.5m REFRACTING TELESCOPE
  // =========================================================================
  const OBS_LX = -62.0;
  const OBS_LZ = -52.0;
  const OBS_R = 12.2;
  const OBS_WALL_H = 10.2;
  const OBS_DOME_R = OBS_R + 0.25;
  const OBS_INNER_DOME_R = OBS_DOME_R - 0.38;
  const OBS_SLIT_HALF_W = 2.24;
  const OBS_REAR_SHUTTER_BETA = Math.PI * 0.64;
  const OBS_PIVOT_Y = 12.90;
  const OBS_PIVOT_Z = -1.80;
  const OBS_SEAT_S = -6.05;
  const OBS_SEAT_RUP = -0.30;
  const OBS_MIN_ALT = 0.14; // ~8.0 deg above horizon
  const OBS_MAX_ALT = 1.34; // ~76.8 deg near zenith (clean pier & dome clearance)

  // Live rotatable dome & alt-azimuth telescope state (starts pointing NE near the bright moon)
  let obsAzimuth = 2.38;
  let obsAltitude = 0.54;
  let obsAzVel = 0;
  let obsAltVel = 0;
  let obsSlewSpeedCached = 0;
  let obsAzimuthGroup: THREE.Group | null = null;
  let obsDomeGroup: THREE.Group | null = null;
  let obsTubeGroup: THREE.Group | null = null;
  let obsSeatGroup: THREE.Group | null = null;
  let obsAzWheelGroup: THREE.Group | null = null;
  let obsAltWheelGroup: THREE.Group | null = null;
  const obsDomeWorldMat = new THREE.Matrix4();
  const obsTubeWorldMat = new THREE.Matrix4();
  const obsWorldCenter = new THREE.Vector3(CX + OBS_LX, PAD_Y + OBS_WALL_H + 5.0, CZ + OBS_LZ);
  let obsVisibleCached = false;

  {
    const ctx = makeChunkCtx();

    // Concrete rotunda floor & circular entry plaza pad
    ctx.addCyl(bunkerDarkConcreteMat, OBS_LX, BUNKER_FLOOR_Y * 0.5, OBS_LZ, OBS_R + 0.6, OBS_R + 1.0, BUNKER_FLOOR_Y, 24);
    addRainShelter(OBS_LX - OBS_R, OBS_LX + OBS_R, OBS_LZ - OBS_R, OBS_LZ + OBS_R, OBS_WALL_H + 10.0);

    // 16-segment cylindrical concrete rotunda wall with a clean wide entrance portal facing SE (i = 2, angle ~+45 deg)
    const wallSegs = 16;
    const doorSegIdx = 2; // Facing SE (+X, +Z) directly toward the central courtyard!
    const segArcW = 2 * OBS_R * Math.sin(Math.PI / wallSegs) + 0.34;
    for (let i = 0; i < wallSegs; i++) {
      const ang = (i / wallSegs) * Math.PI * 2;
      const sx = OBS_LX + Math.cos(ang) * (OBS_R - 0.38);
      const sz = OBS_LZ + Math.sin(ang) * (OBS_R - 0.38);
      const wallYaw = -ang + Math.PI * 0.5;
      if (i === doorSegIdx) {
        // Door header & observatory signage plaque above the 4.6m wide recessed portal
        ctx.addBox(bunkerConcreteMat, sx, 6.9, sz, segArcW, 6.6, 0.85, {
          ry: wallYaw,
          uvTile: 5,
          castShadow: true,
        });
        ctx.addBox(
          obsSignMat,
          OBS_LX + Math.cos(ang) * (OBS_R + 0.16),
          4.45,
          OBS_LZ + Math.sin(ang) * (OBS_R + 0.16),
          6.0,
          1.16,
          0.08,
          { ry: wallYaw }
        );
        // Open bronze-steel entrance doors
        for (const ds of [-1, 1] as const) {
          const dAng = ang + ds * 0.17;
          ctx.addBox(
            blastSteelMat,
            OBS_LX + Math.cos(dAng) * (OBS_R + 0.55),
            BUNKER_FLOOR_Y + 1.75,
            OBS_LZ + Math.sin(dAng) * (OBS_R + 0.55),
            0.18,
            3.4,
            1.4,
            { ry: wallYaw + ds * 0.35 }
          );
        }
        continue;
      }
      ctx.addBox(bunkerConcreteMat, sx, OBS_WALL_H * 0.5, sz, segArcW, OBS_WALL_H, 0.82, {
        ry: wallYaw,
        uvTile: 6,
        castShadow: true,
        occluder: true,
      });
      // Art Deco exterior vertical concrete pilasters
      const px = OBS_LX + Math.cos(ang + Math.PI / wallSegs) * (OBS_R + 0.12);
      const pz = OBS_LZ + Math.sin(ang + Math.PI / wallSegs) * (OBS_R + 0.12);
      ctx.addBox(bunkerDarkConcreteMat, px, OBS_WALL_H * 0.5, pz, 0.68, OBS_WALL_H + 0.3, 0.68, {
        ry: wallYaw,
        castShadow: i % 2 === 0,
      });
      addRotatedCollider(sx, sz, segArcW * 0.52, 0.52, wallYaw, OBS_WALL_H + 1.0);
    }

    // Decorative concrete cornice ring & steel dome rotation track at y = 10.2m
    const corniceRing = new THREE.Mesh(
      new THREE.TorusGeometry(OBS_R + 0.2, 0.45, 8, 28),
      bunkerDarkConcreteMat
    );
    ctx.tmpGeos.push(corniceRing.geometry);
    corniceRing.position.set(CX + OBS_LX, PAD_Y + OBS_WALL_H, CZ + OBS_LZ);
    corniceRing.rotation.x = Math.PI * 0.5;
    ctx.tmpGroup.add(corniceRing);

    // Massive Central Concrete Telescope Pier (isolated octagonal pillar rising to y = 9.2m)
    ctx.addCyl(bunkerDarkConcreteMat, OBS_LX, 4.65, OBS_LZ, 2.05, 2.65, 9.2, 8, {
      castShadow: true,
      occluder: true,
    });
    ctx.addCyl(blastSteelMat, OBS_LX, 9.35, OBS_LZ, 2.25, 2.25, 0.36, 12);
    addCollider(OBS_LX, OBS_LZ, 2.55, 2.55, 9.6, 0);

    // Walkable Upper Circular Observation Gallery Ring (y = OBS_GALLERY_Y = 5.6m, radius 8.2..11.65m)
    // Cutout spans segments 11..13 (ang in [3.4558, 4.3982]), giving >= 2.42m headroom on the climb
    // and landing the top stair tread 100% FLUSH against segment 14 (a0 = 4.3982)!
    const galSegs = 20;
    const galInnerR = 8.2;
    const galOuterR = 11.65;
    const galMidR = (galInnerR + galOuterR) * 0.5;
    const galW = galOuterR - galInnerR;
    const stairCutStartIdx = 11; // a = 3.4558 rad
    const stairCutEndIdx = 14;   // a = 4.3982 rad (exact top-of-stairs arrival!)
    const stairCutStartAng = (stairCutStartIdx / galSegs) * Math.PI * 2;
    const stairCutEndAng = (stairCutEndIdx / galSegs) * Math.PI * 2;

    for (let i = 0; i < galSegs; i++) {
      if (i >= stairCutStartIdx && i < stairCutEndIdx) continue;
      const a0 = (i / galSegs) * Math.PI * 2;
      const a1 = ((i + 1) / galSegs) * Math.PI * 2;
      const aMid = (a0 + a1) * 0.5;
      const chord = 2 * galOuterR * Math.sin(Math.PI / galSegs) + 0.28;
      const gx = OBS_LX + Math.cos(aMid) * galMidR;
      const gz = OBS_LZ + Math.sin(aMid) * galMidR;
      ctx.addBox(blastSteelMat, gx, OBS_GALLERY_Y - 0.16, gz, chord, 0.32, galW, {
        ry: -aMid + Math.PI * 0.5,
        uvTile: 4,
        castShadow: true,
      });
      // Support steel corbel bracket beneath gallery every other segment
      if (i % 2 === 0) {
        const bx0 = OBS_LX + Math.cos(aMid) * (OBS_R - 0.65);
        const bz0 = OBS_LZ + Math.sin(aMid) * (OBS_R - 0.65);
        const bx1 = OBS_LX + Math.cos(aMid) * (galInnerR + 0.35);
        const bz1 = OBS_LZ + Math.sin(aMid) * (galInnerR + 0.35);
        ctx.addLineBar(darkIronMat, bx0, OBS_GALLERY_Y - 1.65, bz0, bx1, OBS_GALLERY_Y - 0.24, bz1, 0.08, 5);
      }
      // Inner steel gallery safety railing
      const ix0 = OBS_LX + Math.cos(a0) * (galInnerR + 0.12);
      const iz0 = OBS_LZ + Math.sin(a0) * (galInnerR + 0.12);
      const ix1 = OBS_LX + Math.cos(a1) * (galInnerR + 0.12);
      const iz1 = OBS_LZ + Math.sin(a1) * (galInnerR + 0.12);
      ctx.addLineBar(darkIronMat, ix0, OBS_GALLERY_Y + 1.05, iz0, ix1, OBS_GALLERY_Y + 1.05, iz1, 0.04, 5);
      ctx.addLineBar(darkIronMat, ix0, OBS_GALLERY_Y + 0.52, iz0, ix1, OBS_GALLERY_Y + 0.52, iz1, 0.03, 5);
      ctx.addCyl(darkIronMat, ix0, OBS_GALLERY_Y + 0.54, iz0, 0.035, 0.035, 1.08, 5);
      if (i === stairCutStartIdx - 1) {
        // End post at back edge of stairwell cutout
        ctx.addCyl(darkIronMat, ix1, OBS_GALLERY_Y + 0.54, iz1, 0.04, 0.04, 1.08, 5);
      }
      // Gallery inner rail collider (only at gallery height so ground floor stays open!)
      addRotatedCollider(
        (ix0 + ix1) * 0.5,
        (iz0 + iz1) * 0.5,
        2 * galInnerR * Math.sin(Math.PI / galSegs) * 0.52,
        0.18,
        -aMid + Math.PI * 0.5,
        OBS_GALLERY_Y + 1.35,
        OBS_GALLERY_Y - 0.15
      );
    }

    // Radial safety guardrail sealing the back drop edge of the stairwell cutout (at stairCutStartAng)
    {
      const rIn = galInnerR + 0.12;
      const rOut = galOuterR - 0.15;
      const cA = Math.cos(stairCutStartAng);
      const sA = Math.sin(stairCutStartAng);
      ctx.addLineBar(
        darkIronMat,
        OBS_LX + cA * rIn,
        OBS_GALLERY_Y + 1.05,
        OBS_LZ + sA * rIn,
        OBS_LX + cA * rOut,
        OBS_GALLERY_Y + 1.05,
        OBS_LZ + sA * rOut,
        0.04,
        5
      );
      ctx.addLineBar(
        darkIronMat,
        OBS_LX + cA * rIn,
        OBS_GALLERY_Y + 0.52,
        OBS_LZ + sA * rIn,
        OBS_LX + cA * rOut,
        OBS_GALLERY_Y + 0.52,
        OBS_LZ + sA * rOut,
        0.03,
        5
      );
      ctx.addCyl(darkIronMat, OBS_LX + cA * galMidR, OBS_GALLERY_Y + 0.54, OBS_LZ + sA * galMidR, 0.035, 0.035, 1.08, 5);
      addRotatedCollider(
        OBS_LX + cA * galMidR,
        OBS_LZ + sA * galMidR,
        0.18,
        galW * 0.5,
        -stairCutStartAng + Math.PI * 0.5,
        OBS_GALLERY_Y + 1.35,
        OBS_GALLERY_Y - 0.15
      );
    }

    // Curving Interior Steel Staircase hugging inner rotunda wall (r = 8.35..11.55m,
    // climbing smoothly from aStart = 2.52 at y = 0.14 up to exact flush arrival at stairCutEndAng = 4.3982, y = 5.60!)
    {
      const steps = 24;
      const aStart = 2.52;
      const aEnd = stairCutEndAng; // exact flush meet with segment 14!
      const railR = galInnerR + 0.12;
      for (let s = 0; s < steps; s++) {
        const t = (s + 1) / steps;
        const ang = THREE.MathUtils.lerp(aStart, aEnd, t);
        const sy = THREE.MathUtils.lerp(BUNKER_FLOOR_Y, OBS_GALLERY_Y, t);
        const sx = OBS_LX + Math.cos(ang) * galMidR;
        const sz = OBS_LZ + Math.sin(ang) * galMidR;
        // Overlapping steel stair tread spanning full gallery width so zero gap between steps or at top landing
        ctx.addBox(blastSteelMat, sx, sy - 0.10, sz, 1.12, 0.20, galW - 0.18, {
          ry: -ang + Math.PI * 0.5,
          castShadow: s % 3 === 0,
        });
        // Steel handrail posts every 3 steps + continuous sloping top & mid handrails joining gallery rail flush at top
        const prevT = s / steps;
        const prevAng = THREE.MathUtils.lerp(aStart, aEnd, prevT);
        const prevY = THREE.MathUtils.lerp(BUNKER_FLOOR_Y, OBS_GALLERY_Y, prevT);
        if (s % 3 === 0) {
          ctx.addCyl(
            darkIronMat,
            OBS_LX + Math.cos(prevAng) * railR,
            prevY + 0.52,
            OBS_LZ + Math.sin(prevAng) * railR,
            0.035,
            0.035,
            1.08,
            5
          );
        }
        ctx.addLineBar(
          darkIronMat,
          OBS_LX + Math.cos(prevAng) * railR,
          prevY + 1.05,
          OBS_LZ + Math.sin(prevAng) * railR,
          OBS_LX + Math.cos(ang) * railR,
          sy + 1.05,
          OBS_LZ + Math.sin(ang) * railR,
          0.04,
          5
        );
        ctx.addLineBar(
          darkIronMat,
          OBS_LX + Math.cos(prevAng) * railR,
          prevY + 0.52,
          OBS_LZ + Math.sin(prevAng) * railR,
          OBS_LX + Math.cos(ang) * railR,
          sy + 0.52,
          OBS_LZ + Math.sin(ang) * railR,
          0.028,
          4
        );
        // Twin curved steel stringer beams underneath the stairs
        for (const strR of [galInnerR + 0.35, galOuterR - 0.45]) {
          ctx.addLineBar(
            darkIronMat,
            OBS_LX + Math.cos(prevAng) * strR,
            prevY - 0.22,
            OBS_LZ + Math.sin(prevAng) * strR,
            OBS_LX + Math.cos(ang) * strR,
            sy - 0.22,
            OBS_LZ + Math.sin(ang) * strR,
            0.09,
            5
          );
        }
      }
      // Flush steel transition threshold plate locking top stair step into gallery segment 14
      const topX = OBS_LX + Math.cos(aEnd) * galMidR;
      const topZ = OBS_LZ + Math.sin(aEnd) * galMidR;
      ctx.addBox(blastSteelMat, topX, OBS_GALLERY_Y - 0.14, topZ, 0.95, 0.28, galW, {
        ry: -aEnd + Math.PI * 0.5,
      });
    }

    // Ground-floor astronomical displays: star-chart chalkboard, brass celestial globe, clock-drive cabinet
    ctx.addBox(darkIronMat, OBS_LX - 5.2, BUNKER_FLOOR_Y + 1.95, OBS_LZ - 7.8, 3.85, 1.95, 0.10, {
      ry: 0.45,
      castShadow: true,
    });
    ctx.addBox(astroChalkMat, OBS_LX - 5.14, BUNKER_FLOOR_Y + 1.95, OBS_LZ - 7.72, 3.65, 1.78, 0.04, {
      ry: 0.45,
    });
    // Brass celestial globe on pedestal
    ctx.addCyl(crateWoodMat, OBS_LX + 4.8, BUNKER_FLOOR_Y + 0.55, OBS_LZ - 4.4, 0.42, 0.56, 1.1, 10, {
      castShadow: true,
    });
    const globe = new THREE.Mesh(new THREE.SphereGeometry(0.58, 12, 10), brassTrimMat);
    ctx.tmpGeos.push(globe.geometry);
    globe.position.set(CX + OBS_LX + 4.8, PAD_Y + BUNKER_FLOOR_Y + 1.58, CZ + OBS_LZ - 4.4);
    ctx.tmpGroup.add(globe);
    addCollider(OBS_LX + 4.8, OBS_LZ - 4.4, 0.65, 0.65, 2.2, 0);

    // Upper-gallery astronomer's log desk & rolling observing step-platform near the telescope eyepiece!
    {
      // Eyepiece descends toward (-sin(0.55), -cos(0.55)) = NW direction (ang ~ 4.16 rad);
      // place astronomer's desk tucked cleanly against the outer wall at ang = 5.18 rad
      const deskAng = 5.18;
      const deskYaw = -deskAng + Math.PI * 0.5;
      const deskR = galOuterR - 0.82;
      const deskX = OBS_LX + Math.cos(deskAng) * deskR;
      const deskZ = OBS_LZ + Math.sin(deskAng) * deskR;
      const tanX = -Math.sin(deskAng);
      const tanZ = Math.cos(deskAng);
      ctx.addBox(crateWoodMat, deskX, OBS_GALLERY_Y + 0.44, deskZ, 1.95, 0.88, 0.84, {
        ry: deskYaw,
      });
      ctx.addBox(porcelainMat, deskX, OBS_GALLERY_Y + 0.91, deskZ, 0.72, 0.05, 0.52, {
        ry: deskYaw + 0.12,
      });
      ctx.addCyl(brassTrimMat, deskX + tanX * 0.62, OBS_GALLERY_Y + 1.12, deskZ + tanZ * 0.62, 0.08, 0.14, 0.42, 8);
      // Tight oriented OBB matching the desk footprint so ~2.0m of clear walkway remains past the inner railing
      addRotatedCollider(deskX, deskZ, 0.96, 0.40, deskYaw, OBS_GALLERY_Y + 1.35, OBS_GALLERY_Y - 0.15);
    }

    // Warm brass interior sconces (ground floor + upper gallery illuminating the ribbed dome interior!)
    addCageLamp(ctx, OBS_LX + 7.2, 3.8, OBS_LZ + 5.6, 0xffcc80, 9.0, 18.0, false, true);
    addCageLamp(ctx, OBS_LX - 7.4, 3.8, OBS_LZ - 4.8, 0xffcc80, 8.5, 18.0, false, true);
    addCageLamp(ctx, OBS_LX + 5.2, OBS_GALLERY_Y + 3.4, OBS_LZ - 6.2, 0xa8d4ff, 11.0, 26.0, false, true);
    addCageLamp(ctx, OBS_LX - 5.2, OBS_GALLERY_Y + 3.4, OBS_LZ + 6.2, 0xffcf8a, 10.0, 24.0, false, true);

    // Fixed brass dome-rotation gear track bolted to the concrete rotunda cornice at y = 10.2m
    {
      const gearTrackGeo = new THREE.TorusGeometry(OBS_INNER_DOME_R - 0.10, 0.24, 6, 28);
      ctx.tmpGeos.push(gearTrackGeo);
      const gearTrack = new THREE.Mesh(gearTrackGeo, brassTrimMat);
      gearTrack.position.set(CX + OBS_LX, PAD_Y + OBS_WALL_H + 0.18, CZ + OBS_LZ);
      gearTrack.rotation.x = Math.PI * 0.5;
      ctx.tmpGroup.add(gearTrack);
    }

    skyObstacles.push({
      minX: CX + OBS_LX - 14.0,
      maxX: CX + OBS_LX + 14.0,
      minZ: CZ + OBS_LZ - 14.0,
      maxZ: CZ + OBS_LZ + 14.0,
      minY: PAD_Y,
      maxY: PAD_Y + 25.0,
    });

    finalizeChunk(ctx, OBS_LX, OBS_LZ, 26.0, MAX_TOWER_VISIBLE_DIST);

    // =========================================================================
    // LIVE ARTICULATED ROTATING DOME, ALT-AZIMUTH TELESCOPE & RIDEABLE SEAT
    // =========================================================================
    const obsUp = new THREE.Vector3(0, 1, 0);
    const obsA = new THREE.Vector3();
    const obsB = new THREE.Vector3();
    const obsMid = new THREE.Vector3();
    const obsDir = new THREE.Vector3();
    const obsQ = new THREE.Quaternion();

    const makeBuilder = () => {
      const tmp = new THREE.Group();
      const geos: THREE.BufferGeometry[] = [];
      const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
        geos.push(g);
        return g;
      };
      const addBox = (
        mat: THREE.Material,
        x: number,
        y: number,
        z: number,
        w: number,
        h: number,
        d: number,
        rx = 0,
        ry = 0,
        rz = 0
      ) => {
        const m = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(w, h, d)), mat);
        m.position.set(x, y, z);
        m.rotation.set(rx, ry, rz);
        tmp.add(m);
      };
      const addCyl = (
        mat: THREE.Material,
        x: number,
        y: number,
        z: number,
        rt: number,
        rb: number,
        h: number,
        segs: number,
        rx = 0,
        ry = 0,
        rz = 0
      ) => {
        const m = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(rt, rb, h, segs)), mat);
        m.position.set(x, y, z);
        m.rotation.set(rx, ry, rz);
        tmp.add(m);
      };
      const addBar = (
        mat: THREE.Material,
        ax: number,
        ay: number,
        az: number,
        bx: number,
        by: number,
        bz: number,
        rad: number,
        segs = 8
      ) => {
        obsA.set(ax, ay, az);
        obsB.set(bx, by, bz);
        obsDir.subVectors(obsB, obsA);
        const len = obsDir.length();
        if (len < 1e-4) return;
        obsMid.addVectors(obsA, obsB).multiplyScalar(0.5);
        obsDir.divideScalar(len);
        obsQ.setFromUnitVectors(obsUp, obsDir);
        const m = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(rad, rad, len, segs)), mat);
        m.position.copy(obsMid);
        m.quaternion.copy(obsQ);
        tmp.add(m);
      };
      const bakeInto = (target: THREE.Group) => {
        tmp.updateMatrixWorld(true);
        const parts = bakeGroupToParts(tmp, regGeo);
        for (let i = 0; i < parts.length; i++) {
          const m = new THREE.Mesh(parts[i].geo, parts[i].mat);
          m.receiveShadow = true;
          target.add(m);
        }
        for (let i = 0; i < geos.length; i++) geos[i].dispose();
      };
      return { tmp, trackGeo, addBox, addCyl, addBar, bakeInto };
    };

    // Root azimuth turntable group (rotates smoothly 360° around the central pier)
    obsAzimuthGroup = new THREE.Group();
    obsAzimuthGroup.position.set(CX + OBS_LX, PAD_Y, CZ + OBS_LZ);
    obsAzimuthGroup.rotation.y = obsAzimuth;
    group.add(obsAzimuthGroup);

    // 1. LIVE ROTATING PARALLEL-SLIT DOUBLE-WALLED HEMISPHERICAL DOME
    obsDomeGroup = new THREE.Group();
    obsDomeGroup.position.set(0, OBS_WALL_H, 0);
    obsAzimuthGroup.add(obsDomeGroup);
    {
      const b = makeBuilder();
      const archR = Math.sqrt(OBS_DOME_R * OBS_DOME_R - OBS_SLIT_HALF_W * OBS_SLIT_HALF_W);

      for (const side of [-1, 1] as const) {
        // Exterior silver riveted parallel-slit dome shell
        const outerGeo = b.trackGeo(
          buildParallelSlitDomeGeo(OBS_DOME_R, OBS_SLIT_HALF_W, side, false, 6.0, 3.0)
        );
        b.tmp.add(new THREE.Mesh(outerGeo, domeSilverMat));

        // Interior dark riveted architectural-steel dome ceiling shell (inward normals)
        const innerGeo = b.trackGeo(
          buildParallelSlitDomeGeo(OBS_INNER_DOME_R, OBS_SLIT_HALF_W, side, true, 8.0, 4.0)
        );
        b.tmp.add(new THREE.Mesh(innerGeo, domeInteriorMat));

        // Thick arched steel shutter box-girders capping the 0.38m double-wall along both slit edges
        const ribGeo = b.trackGeo(new THREE.TorusGeometry(archR - 0.04, 0.36, 8, 28, Math.PI));
        const ribMesh = new THREE.Mesh(ribGeo, blastSteelMat);
        ribMesh.position.set(side * OBS_SLIT_HALF_W, 0, 0);
        ribMesh.rotation.y = Math.PI * 0.5;
        b.tmp.add(ribMesh);

        // Curved interior steel structural arch ribs parallel to the observing slit
        for (const aFrac of [0.22, 0.48, 0.74]) {
          const alphaMin = Math.asin(OBS_SLIT_HALF_W / OBS_INNER_DOME_R);
          const alpha = alphaMin + (Math.PI * 0.5 - alphaMin) * aFrac;
          const rSlice = (OBS_INNER_DOME_R - 0.08) * Math.cos(alpha);
          const mRibGeo = b.trackGeo(new THREE.TorusGeometry(rSlice, 0.13, 6, 20, Math.PI));
          const mRib = new THREE.Mesh(mRibGeo, darkIronMat);
          mRib.position.set(side * (OBS_INNER_DOME_R - 0.08) * Math.sin(alpha), 0, 0);
          mRib.rotation.y = Math.PI * 0.5;
          b.tmp.add(mRib);
        }

        // Split horizontal steel purlin arcs along each side half (never crossing the open slit!)
        for (const elev of [0.36, 0.76]) {
          const rRing = (OBS_INNER_DOME_R - 0.10) * Math.cos(elev);
          const yRing = (OBS_INNER_DOME_R - 0.10) * Math.sin(elev);
          if (rRing <= OBS_SLIT_HALF_W + 0.35) continue;
          const cutAng = Math.asin(THREE.MathUtils.clamp((OBS_SLIT_HALF_W + 0.12) / rRing, 0, 0.96));
          const arcSpan = Math.PI - 2 * cutAng;
          if (arcSpan <= 0.15) continue;
          const purlGeo = b.trackGeo(new THREE.TorusGeometry(rRing, 0.12, 6, 18, arcSpan));
          const purl = new THREE.Mesh(purlGeo, darkIronMat);
          purl.position.set(0, yRing, 0);
          purl.rotation.x = Math.PI * 0.5;
          purl.rotation.y = side === 1 ? Math.PI * 0.5 - cutAng : -Math.PI * 0.5 - cutAng;
          b.tmp.add(purl);
        }
      }

      // Curved riveted-steel rear dome shutter arch behind zenith (beta in [0.64*PI, PI])
      b.tmp.add(
        new THREE.Mesh(
          b.trackGeo(
            buildRearSlitShutterGeo(OBS_DOME_R, OBS_SLIT_HALF_W, OBS_REAR_SHUTTER_BETA, false, 1.5, 2.0)
          ),
          domeSilverMat
        )
      );
      b.tmp.add(
        new THREE.Mesh(
          b.trackGeo(
            buildRearSlitShutterGeo(OBS_INNER_DOME_R, OBS_SLIT_HALF_W, OBS_REAR_SHUTTER_BETA, true, 1.8, 2.4)
          ),
          domeInteriorMat
        )
      );
      // Heavy riveted crossbar beam framing the top edge of the rear shutter behind zenith
      const rearTopR = Math.sqrt(OBS_DOME_R * OBS_DOME_R - OBS_SLIT_HALF_W * OBS_SLIT_HALF_W) - 0.14;
      b.addBox(
        blastSteelMat,
        0,
        rearTopR * Math.sin(OBS_REAR_SHUTTER_BETA),
        rearTopR * Math.cos(OBS_REAR_SHUTTER_BETA),
        OBS_SLIT_HALF_W * 2.04,
        0.34,
        0.42,
        OBS_REAR_SHUTTER_BETA - Math.PI * 0.5,
        0,
        0
      );

      // Rotating brass gallery boarding marker lantern suspended via overhead L-bracket strictly inside the inner rail (r = 7.96m)
      // so the gallery walkway has full 4.6m overhead clearance while marking the live telescope boarding station!
      const lanternY = OBS_GALLERY_Y - OBS_WALL_H + 1.15;
      const lanternZ = -(galInnerR - 0.24);
      const domeRimZ = -(OBS_INNER_DOME_R - 0.32);
      for (const sx of [-0.45, 0.45] as const) {
        b.addBar(darkIronMat, sx, 0.08, domeRimZ, sx, 0.08, lanternZ, 0.04, 6);
        b.addBar(darkIronMat, sx, 0.08, lanternZ, sx, lanternY + 0.13, lanternZ, 0.036, 6);
      }
      b.addBox(brassTrimMat, 0, lanternY, lanternZ, 1.18, 0.26, 0.16);
      b.addBox(obsDialMat, 0, lanternY, lanternZ - 0.08, 0.96, 0.16, 0.04);

      b.bakeInto(obsDomeGroup);
    }

    // 2. ALT-AZIMUTH TURNTABLE & SWEEPING CAST-IRON FORK YOKE MOUNT (in obsAzimuthGroup)
    {
      const b = makeBuilder();
      const mountY = 9.50;

      // Bolted cast-iron azimuth turntable base + 12 brass hex bolts + engraved brass Azimuth Setting Circle
      b.addCyl(darkIronMat, 0, mountY, 0, 2.15, 2.35, 0.48, 16);
      b.addCyl(brassTrimMat, 0, mountY + 0.34, 0, 2.02, 2.02, 0.16, 24);
      b.addCyl(darkIronMat, 0, mountY + 0.52, 0, 1.72, 1.92, 0.24, 16);
      for (let k = 0; k < 12; k++) {
        const ba = (k / 12) * Math.PI * 2;
        b.addCyl(brassTrimMat, Math.cos(ba) * 1.98, mountY + 0.26, Math.sin(ba) * 1.98, 0.075, 0.075, 0.12, 6);
      }

      // Clock-drive mechanical governor box & brass flywheels bolted to the azimuth turntable flank
      b.addBox(blastSteelMat, -1.85, mountY - 1.2, 0.15, 0.95, 1.65, 1.10);
      b.addCyl(brassTrimMat, -2.36, mountY - 0.9, 0.15, 0.36, 0.36, 0.12, 14, 0, 0, Math.PI * 0.5);
      b.addCyl(brassTrimMat, -2.36, mountY - 1.55, 0.15, 0.24, 0.24, 0.12, 12, 0, 0, Math.PI * 0.5);

      // Heavy cast-iron fork saddle platform & forward cast-iron counterweight pack balancing rear-swept yoke
      b.addBox(darkIronMat, 0, mountY + 0.92, -0.15, 3.25, 0.62, 3.20);
      for (let cw = 0; cw < 4; cw++) {
        b.addBox(
          cw % 2 === 0 ? darkIronMat : blastSteelMat,
          0,
          mountY + 0.95 + cw * 0.28,
          1.55,
          2.25 - cw * 0.12,
          0.22,
          0.88
        );
      }

      // Twin sweeping Art Deco cast-iron Alt-Azimuth Fork Yoke Arms rising to trunnions at (±1.48, 12.90, -1.80)
      for (const side of [-1, 1] as const) {
        const sx = side * 1.48;
        b.addBar(darkIronMat, sx, mountY + 0.95, -0.35, sx, OBS_PIVOT_Y, OBS_PIVOT_Z, 0.44, 10);
        b.addBar(blastSteelMat, sx, mountY + 1.05, 0.55, sx, OBS_PIVOT_Y - 0.45, OBS_PIVOT_Z + 0.25, 0.22, 8);
        // Trunnion bearing cap housing + large engraved brass Altitude Setting Circle
        b.addCyl(darkIronMat, sx, OBS_PIVOT_Y, OBS_PIVOT_Z, 0.68, 0.68, 0.54, 14, 0, 0, Math.PI * 0.5);
        b.addCyl(brassTrimMat, side * 1.12, OBS_PIVOT_Y, OBS_PIVOT_Z, 1.24, 1.24, 0.12, 22, 0, 0, Math.PI * 0.5);
      }
      // Structural fork yoke cross-tie beam behind pier top
      b.addBar(darkIronMat, -1.48, mountY + 1.65, -0.95, 1.48, mountY + 1.65, -0.95, 0.24, 8);

      b.bakeInto(obsAzimuthGroup);
    }

    // 3. GIANT 17.5m ALT-AZIMUTH REFRACTING TELESCOPE OPTICAL TUBE (pivots in altitude around X!)
    obsTubeGroup = new THREE.Group();
    obsTubeGroup.position.set(0, OBS_PIVOT_Y, OBS_PIVOT_Z);
    obsTubeGroup.rotation.x = -obsAltitude;
    obsAzimuthGroup.add(obsTubeGroup);
    {
      const b = makeBuilder();

      // Horizontal altitude trunnion cross-axle + heavy central cast-iron cradle sleeve
      b.addBar(darkIronMat, -1.78, 0, 0, 1.78, 0, 0, 0.30, 12);
      b.addBar(blastSteelMat, 0, 0, -1.45, 0, 0, 1.45, 0.84, 16);

      // Stepped/tapered 17.5m ivory-enamel main optical tube (along +Z in local tube space)
      const sections: Array<[number, number, number, THREE.Material]> = [
        [-4.5, -2.5, 0.58, telescopeIvoryMat],
        [-2.5, -1.45, 0.72, telescopeIvoryMat],
        [1.45, 5.0, 0.74, telescopeIvoryMat],
        [5.0, 8.4, 0.68, telescopeIvoryMat],
        [8.4, 11.2, 0.64, telescopeIvoryMat],
      ];
      for (const [s0, s1, rad, mat] of sections) {
        b.addBar(mat, 0, 0, s0, 0, 0, s1, rad, 16);
      }

      // Riveted brass reinforcing cradle bands & clamping rings along the entire optical barrel
      for (const [s, rad] of [
        [-4.45, 0.63],
        [-2.5, 0.77],
        [-1.45, 0.89],
        [1.45, 0.89],
        [5.0, 0.79],
        [8.4, 0.73],
        [11.15, 0.75],
      ] as const) {
        b.addBar(brassTrimMat, 0, 0, s - 0.13, 0, 0, s + 0.13, rad, 16);
      }

      // 4 Longitudinal steel anti-flexure tension truss rods hugging the optical barrel
      for (const [rx, ry] of [
        [0.82, 0],
        [-0.82, 0],
        [0, 0.82],
        [0, -0.82],
      ] as const) {
        b.addBar(darkIronMat, rx * 0.86, ry * 0.86, -4.3, rx * 0.88, ry * 0.88, 11.0, 0.045, 6);
      }

      // Flared dark-steel Objective Dew Shield, brass lens cell collar & recessed doublet glass objective lens
      b.addBar(blastSteelMat, 0, 0, 11.15, 0, 0, 13.20, 0.74, 16);
      b.addBar(brassTrimMat, 0, 0, 13.10, 0, 0, 13.28, 0.78, 16);
      b.addBar(lensGlassMat, 0, 0, 11.55, 0, 0, 11.72, 0.62, 16);

      // Parallel 5.8m Brass Guide Refractor Scope (+X flank) & Wide-Field Finder Scope (+Y top)
      b.addBar(brassTrimMat, 1.04, 0.12, -4.2, 1.04, 0.12, 1.6, 0.17, 10);
      b.addBar(darkIronMat, 1.04, 0.12, 1.55, 1.04, 0.12, 2.15, 0.19, 10);
      for (const bs of [-3.4, -1.2, 0.9]) {
        b.addBar(brassTrimMat, 0.64, 0.06, bs, 1.04, 0.12, bs, 0.055, 6);
      }
      b.addBar(brassTrimMat, 0, 0.96, -4.3, 0, 0.96, -1.3, 0.11, 8);
      for (const fs of [-3.9, -1.9]) {
        b.addBar(darkIronMat, 0, 0.56, fs, 0, 0.96, fs, 0.04, 6);
      }

      // Ornate Observer Breech: brass focuser drawtube, ocular eyepiece, astrograph camera & seat yoke pins
      b.addBar(brassTrimMat, 0, 0, -4.5, 0, 0, -5.25, 0.34, 12);
      b.addBar(brassTrimMat, 0, 0, -5.25, 0, 0, -5.65, 0.16, 10);
      b.addBar(darkIronMat, 0, 0, -5.62, 0, 0, -5.88, 0.11, 10);
      // Mahogany-and-brass glass-plate astrograph camera bolted beneath the breech
      b.addBox(crateWoodMat, 0, -0.60, -4.85, 0.60, 0.42, 0.54);
      b.addBox(brassTrimMat, 0, -0.60, -4.85, 0.64, 0.08, 0.58);
      // Sturdy rear steel gimbal yoke arms extending cleanly back to the rideable observer seat hinge!
      for (const side of [-1, 1] as const) {
        b.addBar(darkIronMat, side * 0.44, -0.22, -4.55, side * 0.48, OBS_SEAT_RUP, OBS_SEAT_S, 0.065, 8);
        b.addBar(brassTrimMat, side * 0.36, 0.08, -4.60, side * 0.48, OBS_SEAT_RUP, OBS_SEAT_S, 0.04, 6);
      }
      b.addBar(brassTrimMat, -0.54, OBS_SEAT_RUP, OBS_SEAT_S, 0.54, OBS_SEAT_RUP, OBS_SEAT_S, 0.055, 8);

      b.bakeInto(obsTubeGroup);
    }

    // 4. RIDEABLE GRAVITY-LEVELED ASTRONOMER'S OBSERVING CHAIR (stays upright in world Y!)
    obsSeatGroup = new THREE.Group();
    obsAzimuthGroup.add(obsSeatGroup);
    {
      const b = makeBuilder();

      // Twin vertical steel & brass gimbal suspension frames hanging down from hinge pins (±0.48, 0, 0)
      for (const side of [-1, 1] as const) {
        const sx = side * 0.46;
        // Upper yoke trunnion cuff
        b.addCyl(brassTrimMat, sx, 0, 0, 0.09, 0.09, 0.14, 10, 0, 0, Math.PI * 0.5);
        // Side suspension frame down to seat cradle & footrest
        b.addBar(darkIronMat, sx, 0, 0, sx, -0.34, -0.34, 0.045, 6);
        b.addBar(darkIronMat, sx, 0, 0, sx, -0.78, 0.04, 0.04, 6);
        b.addBar(darkIronMat, sx, -0.34, -0.34, sx, -0.78, 0.04, 0.04, 6);
        b.addBar(brassTrimMat, sx, -0.34, -0.66, sx, 0.36, -0.68, 0.038, 6);
        // Padded leather armrests
        b.addBox(obsLeatherMat, side * 0.39, -0.05, -0.34, 0.12, 0.08, 0.58);
        b.addBar(brassTrimMat, side * 0.39, -0.34, -0.08, side * 0.39, -0.08, -0.08, 0.03, 6);
      }

      // Plush tufted oxblood-leather seat cushion & curved upholstered backrest + riveted brass trim
      b.addBox(darkIronMat, 0, -0.40, -0.35, 0.86, 0.08, 0.68);
      b.addBox(obsLeatherMat, 0, -0.31, -0.34, 0.76, 0.14, 0.62);
      b.addBox(obsLeatherMat, 0, 0.08, -0.66, 0.74, 0.74, 0.14, -0.10, 0, 0);
      b.addBox(brassTrimMat, 0, 0.45, -0.70, 0.78, 0.06, 0.06);

      // Cast-iron & brass footrest stirrup bar
      b.addBox(darkIronMat, 0, -0.78, 0.04, 0.84, 0.06, 0.24);
      b.addBar(brassTrimMat, -0.44, -0.78, 0.14, 0.44, -0.78, 0.14, 0.032, 8);

      // Forward brass slow-motion instrument crossbar & illuminated alt-azimuth vernier dial plate
      b.addBar(brassTrimMat, -0.46, 0.08, 0.12, 0.46, 0.08, 0.12, 0.032, 8);
      b.addBar(darkIronMat, -0.46, 0, 0, -0.46, 0.08, 0.12, 0.032, 6);
      b.addBar(darkIronMat, 0.46, 0, 0, 0.46, 0.08, 0.12, 0.032, 6);
      b.addBox(darkIronMat, 0, 0.07, 0.16, 0.34, 0.18, 0.06, -0.52, 0, 0);
      b.addBox(obsDialMat, 0, 0.08, 0.13, 0.28, 0.13, 0.02, -0.52, 0, 0);

      b.bakeInto(obsSeatGroup);

      // Twin live-spinning spoked brass handwheels (Left = Azimuth Drive, Right = Altitude Drive)
      const buildHandwheel = (): THREE.Group => {
        const wg = new THREE.Group();
        const wb = makeBuilder();
        const rimGeo = wb.trackGeo(new THREE.TorusGeometry(0.16, 0.022, 6, 16));
        const rim = new THREE.Mesh(rimGeo, brassTrimMat);
        rim.rotation.y = Math.PI * 0.5;
        wb.tmp.add(rim);
        wb.addCyl(darkIronMat, 0, 0, 0, 0.045, 0.045, 0.08, 8, 0, 0, Math.PI * 0.5);
        for (let sp = 0; sp < 4; sp++) {
          const sa = (sp / 4) * Math.PI;
          wb.addBar(
            brassTrimMat,
            0,
            Math.cos(sa) * -0.15,
            Math.sin(sa) * -0.15,
            0,
            Math.cos(sa) * 0.15,
            Math.sin(sa) * 0.15,
            0.015,
            5
          );
        }
        wb.bakeInto(wg);
        return wg;
      };

      obsAzWheelGroup = buildHandwheel();
      obsAzWheelGroup.position.set(-0.36, 0.08, 0.12);
      obsSeatGroup.add(obsAzWheelGroup);

      obsAltWheelGroup = buildHandwheel();
      obsAltWheelGroup.position.set(0.36, 0.08, 0.12);
      obsSeatGroup.add(obsAltWheelGroup);
    }

    // Initialize exact seat position & world matrices
    const syncObservatoryTransforms = () => {
      if (!obsAzimuthGroup || !obsTubeGroup || !obsSeatGroup || !obsDomeGroup) return;
      obsAzimuthGroup.rotation.y = obsAzimuth;
      obsTubeGroup.rotation.x = -obsAltitude;
      const sinAlt = Math.sin(obsAltitude);
      const cosAlt = Math.cos(obsAltitude);
      obsSeatGroup.position.set(
        0,
        OBS_PIVOT_Y + OBS_SEAT_S * sinAlt + OBS_SEAT_RUP * cosAlt,
        OBS_PIVOT_Z + OBS_SEAT_S * cosAlt - OBS_SEAT_RUP * sinAlt
      );
      obsAzimuthGroup.updateMatrixWorld(true);
      obsDomeWorldMat.copy(obsDomeGroup.matrixWorld);
      obsTubeWorldMat.copy(obsTubeGroup.matrixWorld);
    };
    syncObservatoryTransforms();
  }

  // =========================================================================
  // 7. CHUNK 5: BUNKER BETA (High-Voltage Radio/Power) + GIANT RADIO ANTENNAE (78m, 62m, 56m)
  // =========================================================================
  const beaconPositions: Array<[number, number, number]> = [];
  let coronaSphereMesh: THREE.Mesh | null = null;
  let coronaLightAnchor: LightAnchor | null = null;

  {
    const ctx = makeChunkCtx();

    // --- A. Walkable Bunker Beta (High-Voltage Radio & Power Bunker: lx in [16, 52], lz in [-48, -18]) ---
    const bx0 = 16.0;
    const bx1 = 52.0;
    const bz0 = -48.0;
    const bz1 = -18.0;
    const bcx = (bx0 + bx1) * 0.5; // 34
    const bcz = (bz0 + bz1) * 0.5; // -33
    const bW = bx1 - bx0; // 36m
    const bD = bz1 - bz0; // 30m
    const bWallH = 4.0;
    const bWallY = BUNKER_FLOOR_Y + bWallH * 0.5;

    ctx.addBox(bunkerDarkConcreteMat, bcx, BUNKER_FLOOR_Y * 0.5, bcz, bW, BUNKER_FLOOR_Y, bD, {
      uvTile: 8,
    });
    // Heavy Quonset-arch corrugated-steel & concrete roof vault spanning East-West (crown y = 7.4m)
    const archR = bD * 0.5 + 0.35; // 15.35m half-span? Use shallower segmental barrel vault so headroom is 6.8m!
    const archSegs = 10;
    const archMaxRise = 3.1;
    for (let s = 0; s < archSegs; s++) {
      const f0 = s / archSegs;
      const f1 = (s + 1) / archSegs;
      const zA = bz0 + f0 * bD;
      const zB = bz0 + f1 * bD;
      const yA = BUNKER_FLOOR_Y + bWallH + Math.sin(f0 * Math.PI) * archMaxRise;
      const yB = BUNKER_FLOOR_Y + bWallH + Math.sin(f1 * Math.PI) * archMaxRise;
      const segLen = Math.hypot(zB - zA, yB - yA) + 0.14;
      const tilt = Math.atan2(yB - yA, zB - zA);
      ctx.addBox(blastSteelMat, bcx, (yA + yB) * 0.5, (zA + zB) * 0.5, bW + 0.6, 0.38, segLen, {
        rx: -tilt,
        uvTile: 5,
        castShadow: true,
        occluder: s === 4 || s === 5,
      });
      // Structural exterior arched steel expansion ribs spanning the Quonset barrel vault every 6m
      for (const ribX of [19.0, 26.5, 34.0, 41.5, 49.0]) {
        ctx.addBox(darkIronMat, ribX, (yA + yB) * 0.5 + 0.14, (zA + zB) * 0.5, 0.34, 0.24, segLen, {
          rx: -tilt,
        });
      }
    }
    // Concrete end gable spandrels closing the barrel vault at West & East ends
    ctx.addBox(bunkerConcreteMat, bx0 + 0.45, BUNKER_FLOOR_Y + bWallH + 1.15, bcz, 0.9, 2.3, bD * 0.78, {
      uvTile: 5,
      castShadow: true,
    });
    ctx.addBox(bunkerConcreteMat, bx1 - 0.45, BUNKER_FLOOR_Y + bWallH + 1.15, bcz, 0.9, 2.3, bD * 0.78, {
      uvTile: 5,
      castShadow: true,
    });
    // High-gable louvered steel exhaust vent grilles centered in the West & East concrete spandrels
    for (const gx of [bx0 - 0.04, bx1 + 0.04]) {
      ctx.addBox(darkIronMat, gx, BUNKER_FLOOR_Y + bWallH + 1.35, bcz, 0.12, 1.45, 4.4);
      for (let lv = -0.5; lv <= 0.55; lv += 0.26) {
        ctx.addBox(blastSteelMat, gx, BUNKER_FLOOR_Y + bWallH + 1.35 + lv, bcz, 0.16, 0.08, 4.1);
      }
    }
    addRainShelter(bx0 - 0.4, bx1 + 0.4, bz0 - 0.4, bz1 + 0.4, 7.6);
    void archR;

    // Concrete walls with wide open West doorway (lz in [-35.5, -30.5]) and South doorway (lx in [31.5, 36.5])
    ctx.addBox(bunkerConcreteMat, bcx, bWallY, bz0 + 0.5, bW, bWallH, 1.0, {
      uvTile: 6,
      castShadow: true,
      occluder: true,
    });
    ctx.addBox(bunkerConcreteMat, bx1 - 0.5, bWallY, bcz, 1.0, bWallH, bD, {
      uvTile: 6,
      castShadow: true,
      occluder: true,
    });
    // West wall split around 5.0m doorway
    ctx.addBox(bunkerConcreteMat, bx0 + 0.5, bWallY, -41.75, 1.0, bWallH, 12.5, {
      uvTile: 6,
      castShadow: true,
      occluder: true,
    });
    ctx.addBox(bunkerConcreteMat, bx0 + 0.5, bWallY, -24.25, 1.0, bWallH, 12.5, {
      uvTile: 6,
      castShadow: true,
      occluder: true,
    });
    // South wall split around 5.0m doorway + stenciled BUNKER BETA sign
    ctx.addBox(bunkerConcreteMat, 23.75, bWallY, bz1 - 0.5, 15.5, bWallH, 1.0, {
      uvTile: 6,
      castShadow: true,
      occluder: true,
    });
    ctx.addBox(bunkerConcreteMat, 44.25, bWallY, bz1 - 0.5, 15.5, bWallH, 1.0, {
      uvTile: 6,
      castShadow: true,
      occluder: true,
    });
    ctx.addBox(bunkerBSignMat, 34.0, 4.22, bz1 + 0.22, 7.6, 1.24, 0.08);
    // Exterior stepped concrete buttresses along South, West & East walls of Bunker Beta
    for (const bxP of [17.0, 29.8, 38.2, 45.2, 51.0]) {
      addConcreteButtress(ctx, bxP, bz1 + 0.34, 1.05, bWallH, 0.72);
    }
    for (const bzP of [-46.8, -37.2, -28.8, -19.2]) {
      addConcreteButtress(ctx, bx0 - 0.34, bzP, 0.72, bWallH, 1.05);
      addConcreteButtress(ctx, bx1 + 0.34, bzP, 0.72, bWallH, 1.05);
    }
    // Detailed swung-open steel blast doors & concrete blast hoods flanking South & West entrances
    ctx.addBox(bunkerDarkConcreteMat, bx0 - 0.85, 3.92, bcz, 1.9, 0.42, 6.2, { castShadow: true });
    addBlastDoorLeaf(ctx, bx0 - 1.15, 1.88, -36.2, 2.35, 3.45, 0.26, 0.24, 1);
    addBlastDoorLeaf(ctx, 37.3, 1.88, bz1 + 1.25, 2.35, 3.45, 0.26, Math.PI * 0.5 - 0.28, 1);
    addCollider(bx0 - 1.15, -36.2, 1.2, 0.38, 3.8);
    addCollider(37.3, bz1 + 1.25, 0.38, 1.2, 3.8);

    // Exterior twin horizontal steel diesel fuel storage tanks on concrete cradles (South-West flank)
    for (const tzOff of [-16.6, -14.8]) {
      ctx.addBox(bunkerDarkConcreteMat, 20.6, 0.42, tzOff, 0.55, 0.84, 1.5, { castShadow: true });
      ctx.addBox(bunkerDarkConcreteMat, 24.4, 0.42, tzOff, 0.55, 0.84, 1.5, { castShadow: true });
      ctx.addCyl(rustSteelMat, 22.5, 1.22, tzOff, 0.76, 0.76, 5.2, 12, {
        rz: Math.PI * 0.5,
        castShadow: true,
        occluder: true,
      });
      ctx.addCyl(darkIronMat, 22.5, 2.04, tzOff, 0.16, 0.18, 0.26, 8);
    }
    // Steel diesel supply pipe manifold running from storage tanks into Bunker Beta South wall
    ctx.addLineBar(darkIronMat, 22.5, 1.15, -14.8, 22.5, 1.15, bz1, 0.065, 6);
    addCollider(22.5, -15.7, 2.8, 1.7, 2.3);

    // Colliders for Bunker Beta walls
    addCollider(bcx, bz0 + 0.5, bW * 0.5, 0.55, 7.6);
    addCollider(bx1 - 0.5, bcz, 0.55, bD * 0.5, 7.6);
    addCollider(bx0 + 0.5, -41.75, 0.55, 6.3, 7.6);
    addCollider(bx0 + 0.5, -24.25, 0.55, 6.3, 7.6);
    addCollider(23.75, bz1 - 0.5, 7.8, 0.55, 7.6);
    addCollider(44.25, bz1 - 0.5, 7.8, 0.55, 7.6);

    // Earth berm along the North outer wall of Bunker Beta
    addEarthBerm(ctx, bcx, bz0 - 3.4, 32.0, 6.8, 3.8, 0);

    // Interior Heavy Diesel-Electric Generators (North-West bay of Bunker Beta) with cylinder heads, manifolds & flywheel guards
    for (const gz of [-41.0, -35.5]) {
      ctx.addBox(bunkerDarkConcreteMat, 24.5, BUNKER_FLOOR_Y + 0.25, gz, 8.6, 0.5, 2.8);
      ctx.addBox(blastSteelMat, 22.8, BUNKER_FLOOR_Y + 1.38, gz, 4.6, 1.8, 1.9, { uvTile: 3, castShadow: true });
      // 6 distinct cast-iron diesel cylinder head covers & brass valve caps along the top of the engine block
      for (let cyl = 0; cyl < 6; cyl++) {
        const cxCyl = 20.95 + cyl * 0.72;
        ctx.addBox(darkIronMat, cxCyl, BUNKER_FLOOR_Y + 2.42, gz, 0.52, 0.34, 1.18);
        ctx.addCyl(brassTrimMat, cxCyl, BUNKER_FLOOR_Y + 2.66, gz + 0.28, 0.08, 0.08, 0.14, 6);
      }
      // Curved steel exhaust manifold pipe feeding the vertical roof exhaust stack
      ctx.addCyl(rustSteelMat, 22.8, BUNKER_FLOOR_Y + 2.52, gz - 0.78, 0.15, 0.15, 3.8, 8, { rz: Math.PI * 0.5 });
      ctx.addCyl(copperCoilMat, 26.8, BUNKER_FLOOR_Y + 1.38, gz, 0.95, 0.95, 2.2, 12, {
        rz: Math.PI * 0.5,
        castShadow: true,
      });
      // Cast-iron alternator end-bell housing & brass brush commutator ring
      ctx.addCyl(darkIronMat, 28.0, BUNKER_FLOOR_Y + 1.38, gz, 0.65, 0.85, 0.42, 10, { rz: Math.PI * 0.5 });
      ctx.addCyl(darkIronMat, 25.4, BUNKER_FLOOR_Y + 1.45, gz, 1.18, 1.18, 0.28, 14, {
        rz: Math.PI * 0.5,
      });
      // Safety yellow flywheel guard rail on the aisle side
      ctx.addLineBar(hazardYellowMat, 24.8, BUNKER_FLOOR_Y + 1.12, gz + 1.36, 26.2, BUNKER_FLOOR_Y + 1.12, gz + 1.36, 0.032, 5);
      ctx.addCyl(hazardYellowMat, 24.8, BUNKER_FLOOR_Y + 0.80, gz + 1.36, 0.03, 0.03, 0.66, 5);
      ctx.addCyl(hazardYellowMat, 26.2, BUNKER_FLOOR_Y + 0.80, gz + 1.36, 0.03, 0.03, 0.66, 5);
      // Vertical steel exhaust stack rising through roof with rain cap above vault
      ctx.addCyl(rustSteelMat, 21.4, 5.2, gz, 0.26, 0.28, 6.8, 8, { castShadow: true });
      ctx.addCyl(darkIronMat, 21.4, 8.72, gz, 0.42, 0.36, 0.12, 8);
      addCollider(24.5, gz, 4.4, 1.5, 2.6, 0);
    }

    // Overhead Yellow-and-Iron Travelling Bridge Crane spanning Bunker Beta at y = 5.55m (well above head height!)
    for (const czRail of [-38.2, -37.1]) {
      ctx.addBox(hazardYellowMat, 29.0, 5.58, czRail, 24.4, 0.42, 0.26);
    }
    ctx.addBox(darkIronMat, 25.2, 5.28, -37.65, 1.65, 0.52, 1.45);
    ctx.addLineBar(darkIronMat, 25.2, 5.02, -37.65, 25.2, 3.35, -37.65, 0.035, 5);
    ctx.addCyl(brassTrimMat, 25.2, 3.28, -37.65, 0.16, 0.12, 0.22, 8);

    // Interior High-Voltage Copper Tesla/Spark-Gap Transmitter Array (East bay of Bunker Beta)
    for (const tz of [-41.5, -33.0, -24.5]) {
      ctx.addBox(bunkerDarkConcreteMat, 45.2, BUNKER_FLOOR_Y + 0.35, tz, 3.6, 0.7, 3.6);
      ctx.addCyl(porcelainMat, 45.2, BUNKER_FLOOR_Y + 1.15, tz, 0.65, 0.85, 0.95, 10);
      ctx.addCyl(copperCoilMat, 45.2, BUNKER_FLOOR_Y + 2.75, tz, 0.92, 0.98, 2.3, 14, {
        castShadow: true,
        occluder: true,
      });
      // Helical primary copper drive ring around the base of each secondary coil
      const priRing = new THREE.Mesh(new THREE.TorusGeometry(1.36, 0.075, 6, 16), copperCoilMat);
      ctx.tmpGeos.push(priRing.geometry);
      priRing.position.set(CX + 45.2, PAD_Y + BUNKER_FLOOR_Y + 1.72, CZ + tz);
      priRing.rotation.x = Math.PI * 0.5;
      ctx.tmpGroup.add(priRing);
      // Top spun-brass toroid corona terminal
      const tor = new THREE.Mesh(new THREE.TorusGeometry(1.12, 0.28, 8, 16), brassTrimMat);
      ctx.tmpGeos.push(tor.geometry);
      tor.position.set(CX + 45.2, PAD_Y + BUNKER_FLOOR_Y + 4.18, CZ + tz);
      tor.rotation.x = Math.PI * 0.5;
      ctx.tmpGroup.add(tor);
      addCollider(45.2, tz, 1.9, 1.9, 4.6, 0);
    }
    // Overhead copper busbar linking the 3 transmitter coils + diagonal feeder risers to roof bushings
    ctx.addLineBar(copperCoilMat, 45.2, 4.65, -41.5, 45.2, 4.65, -24.5, 0.08, 6);
    for (const bzF of [-40.0, -33.0, -26.0]) {
      ctx.addLineBar(copperCoilMat, 45.2, 4.65, bzF, 47.0, 5.75, bzF, 0.055, 6);
    }

    // High-voltage slate switchboard wall along South-West interior with overhead copper knife-switches & busbars
    ctx.addBox(darkIronMat, 24.5, BUNKER_FLOOR_Y + 1.25, -20.2, 9.4, 2.5, 1.0);
    ctx.addBox(consolePanelMat, 24.5, BUNKER_FLOOR_Y + 1.45, -20.74, 8.8, 1.4, 0.06, { ry: Math.PI });
    for (let sw = 0; sw < 5; sw++) {
      const swX = 20.9 + sw * 1.8;
      ctx.addCyl(porcelainMat, swX, BUNKER_FLOOR_Y + 2.74, -20.2, 0.08, 0.12, 0.44, 6);
      ctx.addBox(copperCoilMat, swX, BUNKER_FLOOR_Y + 3.04, -20.2, 0.06, 0.48, 0.12, { rx: 0.35 });
    }
    ctx.addLineBar(copperCoilMat, 20.4, BUNKER_FLOOR_Y + 3.22, -20.2, 28.6, BUNKER_FLOOR_Y + 3.22, -20.2, 0.045, 5);
    addCollider(24.5, -20.2, 4.8, 0.65, 2.8, 0);

    // Roof porcelain high-voltage feed-through bushings & exterior steel support gantry
    for (const bzB of [-40.0, -33.0, -26.0]) {
      ctx.addCyl(porcelainMat, 47.0, 6.8, bzB, 0.22, 0.36, 2.2, 8, { castShadow: true });
      ctx.addCyl(copperCoilMat, 47.0, 8.1, bzB, 0.08, 0.08, 0.65, 6);
    }
    ctx.addLineBar(darkIronMat, 47.0, 7.6, -40.8, 47.0, 7.6, -25.2, 0.07, 6);

    // Bunker Beta dim interior lights + pulsing violet-blue arc corona on center coil
    addCageLamp(ctx, 25.0, 6.1, -28.0, 0xffc670, 9.0, 18.0, false, true);
    addCageLamp(ctx, 36.0, 6.1, -33.0, 0xffc670, 9.0, 18.0, false, true);
    coronaLightAnchor = addLightAnchor(45.2, 4.8, -33.0, 0x7cb4ff, 11.0, 18.0, 3.2);
    coronaSphereMesh = new THREE.Mesh(
      regGeo(new THREE.SphereGeometry(0.95, 12, 10)),
      teslaCoronaMat
    );
    coronaSphereMesh.position.set(CX + 45.2, PAD_Y + 4.45, CZ - 33.0);
    group.add(coronaSphereMesh);

    // --- B. GIANT GUYED STEEL LATTICE RADIO ANTENNAE (78m Master, 62m North, 56m East) ---
    const addRadioLatticeTower = (
      tx: number,
      tz: number,
      height: number,
      baseHalf: number,
      topHalf: number,
      bays: number,
      crossArmHeights: number[],
      guyAnchorRadius: number,
      climbableCorner = false
    ) => {
      // Heavy stepped concrete pier foundation + giant porcelain base insulators
      ctx.addBox(bunkerDarkConcreteMat, tx, 0.55, tz, baseHalf * 2.45, 1.1, baseHalf * 2.45, {
        uvTile: 4,
        castShadow: true,
        occluder: true,
      });
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          ctx.addCyl(
            porcelainMat,
            tx + sx * baseHalf,
            1.42,
            tz + sz * baseHalf,
            0.34,
            0.46,
            0.78,
            8
          );
        }
      }
      addCollider(tx, tz, baseHalf * 1.25, baseHalf * 1.25, 4.0);

      // Stacked alternating red-and-ivory aviation-striped open steel lattice bays
      const yStart = 1.75;
      const bayH = (height - yStart) / bays;
      for (let b = 0; b < bays; b++) {
        const t0 = b / bays;
        const t1 = (b + 1) / bays;
        const y0 = yStart + b * bayH;
        const y1 = yStart + (b + 1) * bayH;
        const h0 = THREE.MathUtils.lerp(baseHalf, topHalf, t0);
        const h1 = THREE.MathUtils.lerp(baseHalf, topHalf, t1);
        const mat = Math.floor((b / bays) * 5) % 2 === 0 ? towerSteelRedMat : towerSteelIvoryMat;
        const legR = THREE.MathUtils.lerp(0.24, 0.11, t0);
        const braceR = THREE.MathUtils.lerp(0.095, 0.055, t0);

        // 4 tapered corner legs
        const c0: Array<[number, number]> = [
          [tx - h0, tz - h0],
          [tx + h0, tz - h0],
          [tx + h0, tz + h0],
          [tx - h0, tz + h0],
        ];
        const c1: Array<[number, number]> = [
          [tx - h1, tz - h1],
          [tx + h1, tz - h1],
          [tx + h1, tz + h1],
          [tx - h1, tz + h1],
        ];
        for (let k = 0; k < 4; k++) {
          const nk = (k + 1) % 4;
          ctx.addLineBar(mat, c0[k][0], y0, c0[k][1], c1[k][0], y1, c1[k][1], legR, 5, b < 6);
          // Horizontal tie ring at top of bay
          ctx.addLineBar(mat, c1[k][0], y1, c1[k][1], c1[nk][0], y1, c1[nk][1], braceR, 4);
          // X-bracing diagonals on all 4 faces
          ctx.addLineBar(mat, c0[k][0], y0, c0[k][1], c1[nk][0], y1, c1[nk][1], braceR, 4);
          ctx.addLineBar(mat, c0[nk][0], y0, c0[nk][1], c1[k][0], y1, c1[k][1], braceR, 4);
        }

        // Steel maintenance deck every ~3 bays
        if (b > 0 && b % 3 === 0 && b < bays - 1) {
          ctx.addBox(blastSteelMat, tx, y1 + 0.08, tz, h1 * 2.65, 0.18, h1 * 2.65, {
            castShadow: true,
          });
        }
      }

      // Towering central lightning mast & pulsing crimson aviation beacon at top
      ctx.addCyl(galvSteelMat, tx, height + 3.6, tz, 0.06, 0.16, 7.2, 6, { castShadow: true });
      beaconPositions.push([tx, height + 7.45, tz]);

      // Sweeping horizontal dipole & directional cage antenna cross-arms
      for (let ci = 0; ci < crossArmHeights.length; ci++) {
        const ay = crossArmHeights[ci];
        const span = 18.0 - ci * 3.5;
        // On climbable corner tower, fan booms cleanly NW-SE so SW corner climbing corridor stays 100% clear
        const armYaw = climbableCorner
          ? -Math.PI * 0.25 + (ci - 1) * 0.24
          : ci * (Math.PI * 0.5) + 0.35;
        const ax = Math.cos(armYaw) * span * 0.5;
        const az = Math.sin(armYaw) * span * 0.5;
        ctx.addLineBar(galvSteelMat, tx - ax, ay, tz - az, tx + ax, ay, tz + az, 0.14, 6, true);
        // Crossed dipole elements spaced along the boom
        const px = -Math.sin(armYaw);
        const pz = Math.cos(armYaw);
        for (let e = -3; e <= 3; e++) {
          if (e === 0) continue;
          const f = climbableCorner
            ? Math.sign(e) * (0.48 + (Math.abs(e) - 1) * 0.26)
            : e / 3;
          const ex = tx + ax * f;
          const ez = tz + az * f;
          const elemHalf = 4.6 - Math.abs(f) * 1.4;
          ctx.addLineBar(
            copperCoilMat,
            ex - px * elemHalf,
            ay,
            ez - pz * elemHalf,
            ex + px * elemHalf,
            ay,
            ez + pz * elemHalf,
            0.055,
            4
          );
        }
      }

      // 4 taut diagonal (or cardinal on climbable corner tower) steel guy cables anchored to concrete deadman blocks
      for (let g = 0; g < 4; g++) {
        const ga = (g / 4) * Math.PI * 2 + (climbableCorner ? 0 : Math.PI * 0.25);
        const gx = tx + Math.cos(ga) * guyAnchorRadius;
        const gz = tz + Math.sin(ga) * guyAnchorRadius;
        // Keep anchors strictly inside perimeter fence
        const clampedGx = THREE.MathUtils.clamp(gx, -92, 92);
        const clampedGz = THREE.MathUtils.clamp(gz, -82, 82);
        ctx.addBox(bunkerDarkConcreteMat, clampedGx, 0.45, clampedGz, 1.35, 0.9, 1.35, {
          ry: ga,
          castShadow: true,
        });
        addCollider(clampedGx, clampedGz, 0.72, 0.72, 1.1);
        ctx.addLineBar(
          darkIronMat,
          clampedGx,
          0.75,
          clampedGz,
          tx + Math.cos(ga) * (baseHalf * 0.6),
          height * 0.52,
          tz + Math.sin(ga) * (baseHalf * 0.6),
          0.04,
          4
        );
        ctx.addLineBar(
          darkIronMat,
          clampedGx,
          0.75,
          clampedGz,
          tx + Math.cos(ga) * (topHalf * 1.15),
          height * 0.86,
          tz + Math.sin(ga) * (topHalf * 1.15),
          0.04,
          4
        );
      }

      // Climbable SW Corner Steel Ladder + Walkable Top Observation Crow's-Nest Platform (78m Master Tower)
      if (climbableCorner) {
        const deckH = MASTER_TOWER_DECK_HALF; // 2.10m -> 4.2m x 4.2m walkable top deck
        const railOff = deckH - 0.06; // 2.04m
        const gateOff = 1.12; // Open SW corner ladder gate from -2.04..-1.12 on South & +1.12..+2.04 on West

        // Walkable riveted steel top observation platform at y = height (78.0m) + 4 underside cantilever struts
        ctx.addBox(blastSteelMat, tx, height - 0.12, tz, deckH * 2, 0.24, deckH * 2, {
          uvTile: 4,
          castShadow: true,
        });
        for (const sx of [-1, 1] as const) {
          for (const sz of [-1, 1] as const) {
            ctx.addLineBar(
              darkIronMat,
              tx + sx * (topHalf + 0.06),
              height - 1.85,
              tz + sz * (topHalf + 0.06),
              tx + sx * (deckH - 0.10),
              height - 0.22,
              tz + sz * (deckH - 0.10),
              0.085,
              5
            );
          }
        }

        // Helper for steel safety railing spans along the top observation deck perimeter
        const addDeckRailing = (x0: number, z0: number, x1: number, z1: number, posts: number) => {
          const spanLen = Math.hypot(x1 - x0, z1 - z0);
          const midX = (x0 + x1) * 0.5;
          const midZ = (z0 + z1) * 0.5;
          const ang = Math.atan2(x1 - x0, z1 - z0);
          // Steel toe kick-plate
          ctx.addBox(darkIronMat, midX, height + 0.07, midZ, 0.05, 0.14, spanLen, { ry: ang });
          // Mid and top tubular guardrails
          ctx.addLineBar(darkIronMat, x0, height + 0.56, z0, x1, height + 0.56, z1, 0.032, 5);
          ctx.addLineBar(galvSteelMat, x0, height + 1.12, z0, x1, height + 1.12, z1, 0.04, 6);
          for (let i = 0; i <= posts; i++) {
            const f = i / posts;
            const px = THREE.MathUtils.lerp(x0, x1, f);
            const pz = THREE.MathUtils.lerp(z0, z1, f);
            ctx.addCyl(darkIronMat, px, height + 0.56, pz, 0.034, 0.038, 1.12, 5);
          }
        };
        // North full rail, East full rail, South rail (stopping at SW ladder gate), West rail (stopping at SW ladder gate)
        addDeckRailing(tx - railOff, tz - railOff, tx + railOff, tz - railOff, 3);
        addDeckRailing(tx + railOff, tz - railOff, tx + railOff, tz + railOff, 3);
        addDeckRailing(tx + railOff, tz + railOff, tx - gateOff, tz + railOff, 2);
        addDeckRailing(tx - railOff, tz - railOff, tx - railOff, tz + gateOff, 2);

        // Yellow caution stripe marking the SW corner ladder entrance on the top deck (zero coplanar)
        ctx.addBox(hazardYellowMat, tx - 1.62, height + 0.015, tz + 1.62, 1.32, 0.03, 0.22, {
          ry: -Math.PI * 0.25,
        });

        // Subtle warm overhead service cage lamp on a corner post at the NE deck corner
        ctx.addCyl(darkIronMat, tx + 1.88, height + 1.05, tz - 1.88, 0.035, 0.042, 2.1, 6);
        addCageLamp(ctx, tx + 1.88, height + 2.02, tz - 1.88, 0xffd288, 8.5, 16.0, false, true);

        // Upper-level perimeter railing colliders & central lightning mast collar collider (safe 360 walkaround at 78m!)
        addCollider(tx - railOff, tz, 0.18, deckH + 0.06, height + 4.0, height - 0.30);
        addCollider(tx + railOff, tz, 0.18, deckH + 0.06, height + 4.0, height - 0.30);
        addCollider(tx, tz - railOff, deckH + 0.06, 0.18, height + 4.0, height - 0.30);
        addCollider(tx, tz + railOff, deckH + 0.06, 0.18, height + 4.0, height - 0.30);
        addCollider(tx, tz, 0.28, 0.28, height + 4.0, height - 0.30);

        // SW Corner Tapered Steel Ladder running cleanly outside the concrete pier, maintenance decks, and SW lattice leg
        const diagX = -Math.SQRT1_2;
        const diagZ = Math.SQRT1_2;
        const tanX = Math.SQRT1_2;
        const tanZ = Math.SQRT1_2;
        const cBot = 4.92;
        const cTop = deckH + 0.05; // 2.15m -> flush against the SW corner of the 4.2m top deck
        const railHalf = 0.30;
        const ladCenterAt = (y: number): [number, number] => {
          const frac = y / height;
          const c = THREE.MathUtils.lerp(cBot, cTop, frac);
          return [tx - c, tz + c];
        };
        const legCornerAt = (y: number): [number, number] => {
          const frac = THREE.MathUtils.clamp((y - yStart) / (height - yStart), 0, 1);
          const h = THREE.MathUtils.lerp(baseHalf, topHalf, frac);
          return [tx - h, tz + h];
        };

        // Concrete entry approach apron at ground level directly in front of the SW corner ladder base
        ctx.addBox(bunkerDarkConcreteMat, tx - 5.28, 0.09, tz + 5.28, 1.85, 0.18, 0.96, {
          ry: -Math.PI * 0.25,
          uvTile: 3,
        });

        // Twin continuous tapered steel side rails (y = 0 .. height + 1.08) + curved top entry grab handles
        const [bxC, bzC] = ladCenterAt(0);
        const [txC, tzC] = ladCenterAt(height);
        const topRailY = height + 1.08;
        const [txTopR, tzTopR] = ladCenterAt(topRailY);
        for (const side of [-1, 1] as const) {
          const ox = side * railHalf * tanX;
          const oz = side * railHalf * tanZ;
          ctx.addLineBar(
            darkIronMat,
            bxC + ox,
            0.0,
            bzC + oz,
            txTopR + ox,
            topRailY,
            tzTopR + oz,
            0.038,
            6,
            true
          );
          // Curved return top grab-bars bridging over the SW deck corner down into the platform floor
          const deckGrabX = tx - 1.74 + ox;
          const deckGrabZ = tz + 1.74 + oz;
          ctx.addLineBar(darkIronMat, txTopR + ox, topRailY, tzTopR + oz, deckGrabX, topRailY, deckGrabZ, 0.034, 5);
          ctx.addCyl(darkIronMat, deckGrabX, height + 0.54, deckGrabZ, 0.034, 0.034, 1.08, 5);

          // Pier base standoff bracket at y = 0.75 + periodic standoff ties to the SW tower corner leg every 4.0m
          ctx.addLineBar(darkIronMat, bxC + ox, 0.75, bzC + oz, tx - 4.55 + ox, 0.75, tz + 4.55 + oz, 0.03, 4);
          for (let ty = 3.2; ty <= height - 0.4; ty += 4.0) {
            const [lcx, lcz] = ladCenterAt(ty);
            const [lgx, lgz] = legCornerAt(ty);
            ctx.addLineBar(darkIronMat, lcx + ox, ty, lcz + oz, lgx, ty, lgz, 0.03, 4);
          }
        }

        // Galvanized steel ladder rungs every 0.40m from y = 0.40 up to y = height - 0.05
        for (let ry = 0.40; ry <= height - 0.05; ry += 0.40) {
          const [rcx, rcz] = ladCenterAt(ry);
          ctx.addBox(galvSteelMat, rcx, ry, rcz, railHalf * 2 + 0.04, 0.042, 0.042, {
            ry: -Math.PI * 0.25,
          });
        }

        // Industrial safety cage hoops (y = 3.0..height, leaving bottom 3.0m open) + 3 continuous tapered spine straps
        const cageDepth = 0.78;
        const cageHalf = 0.44;
        const cagePt = (y: number, alongTan: number, outDiag: number): [number, number] => {
          const [cx0, cz0] = ladCenterAt(y);
          return [cx0 + tanX * alongTan + diagX * outDiag, cz0 + tanZ * alongTan + diagZ * outDiag];
        };
        for (let hy = 3.0; hy <= height + 0.05; hy += 2.4) {
          const p0 = cagePt(hy, -railHalf, 0);
          const p1 = cagePt(hy, -cageHalf, 0.42);
          const p2 = cagePt(hy, -0.24, cageDepth);
          const p3 = cagePt(hy, 0.24, cageDepth);
          const p4 = cagePt(hy, cageHalf, 0.42);
          const p5 = cagePt(hy, railHalf, 0);
          ctx.addLineBar(rustSteelMat, p0[0], hy, p0[1], p1[0], hy, p1[1], 0.024, 4);
          ctx.addLineBar(rustSteelMat, p1[0], hy, p1[1], p2[0], hy, p2[1], 0.024, 4);
          ctx.addLineBar(rustSteelMat, p2[0], hy, p2[1], p3[0], hy, p3[1], 0.024, 4);
          ctx.addLineBar(rustSteelMat, p3[0], hy, p3[1], p4[0], hy, p4[1], 0.024, 4);
          ctx.addLineBar(rustSteelMat, p4[0], hy, p4[1], p5[0], hy, p5[1], 0.024, 4);
        }
        for (const [tOff, dOff] of [
          [-cageHalf, 0.42],
          [0, cageDepth],
          [cageHalf, 0.42],
        ] as const) {
          const sb = cagePt(3.0, tOff, dOff);
          const st = cagePt(height, tOff, dOff);
          ctx.addLineBar(rustSteelMat, sb[0], 3.0, sb[1], st[0], height, st[1], 0.024, 4);
        }

        // Register tapered corner ladder for smooth automatic ascend/descend UI animation
        ladders.push({
          id: 'radio_tower_middle',
          label: 'Master Radio Tower (78m)',
          bottomX: CX + bxC + diagX * 1.15,
          bottomY: PAD_Y + FLOOR_PAD_Y,
          bottomZ: CZ + bzC + diagZ * 1.15,
          topX: CX + tx - 1.18,
          topY: PAD_Y + height,
          topZ: CZ + tz + 1.18,
          climbX: CX + bxC + diagX * 0.44,
          climbZ: CZ + bzC + diagZ * 0.44,
          climbTopX: CX + txC + diagX * 0.44,
          climbTopZ: CZ + tzC + diagZ * 0.44,
          climbSpeed: 6.8,
          faceYaw: -Math.PI * 0.25,
        });
      }

      // Tapered shadow volume column so the towering mast casts a crisp long moonlight shadow
      ctx.addCasterTemplate(
        prism8Occluder,
        tx,
        height * 0.48,
        tz,
        baseHalf * 0.62,
        height * 0.94,
        baseHalf * 0.62,
        0,
        0,
        0,
        true
      );
      skyObstacles.push({
        minX: CX + tx - baseHalf - 2.0,
        maxX: CX + tx + baseHalf + 2.0,
        minZ: CZ + tz - baseHalf - 2.0,
        maxZ: CZ + tz + baseHalf + 2.0,
        minY: PAD_Y,
        maxY: PAD_Y + height + 8.5,
      });
    };

    // Primary 78m Master Radio Mast (middle hub, NE) with SW corner ladder & walkable top platform, plus 62m North & 56m East masts
    addRadioLatticeTower(MASTER_TOWER_LX, MASTER_TOWER_LZ, MASTER_TOWER_TOP_Y, 3.8, 0.95, 11, [48.0, 62.0, 72.5], 20.0, true);
    addRadioLatticeTower(24.0, -68.0, 62.0, 3.0, 0.82, 9, [42.0, 56.0], 17.5);
    addRadioLatticeTower(76.0, -6.0, 56.0, 2.8, 0.78, 8, [38.0, 50.5], 16.5);

    // Overhead Catenary Copper Aerial Curtains strung between the 3 giant masts + feeder lines to Bunker Beta!
    const addCatenaryWire = (
      x0: number,
      y0: number,
      z0: number,
      x1: number,
      y1: number,
      z1: number,
      sag: number,
      segs = 8
    ) => {
      for (let i = 0; i < segs; i++) {
        const t0 = i / segs;
        const t1 = (i + 1) / segs;
        const s0 = 4 * t0 * (1 - t0) * sag;
        const s1 = 4 * t1 * (1 - t1) * sag;
        ctx.addLineBar(
          copperCoilMat,
          THREE.MathUtils.lerp(x0, x1, t0),
          THREE.MathUtils.lerp(y0, y1, t0) - s0,
          THREE.MathUtils.lerp(z0, z1, t0),
          THREE.MathUtils.lerp(x0, x1, t1),
          THREE.MathUtils.lerp(y0, y1, t1) - s1,
          THREE.MathUtils.lerp(z0, z1, t1),
          0.05,
          4
        );
      }
    };
    // Twin parallel aerial spans: Master (72,-56) <-> North (24,-68) & Master <-> East (76,-6)
    addCatenaryWire(72, 54, -56, 24, 52, -68, 4.2);
    addCatenaryWire(72, 48, -56, 24, 46, -68, 3.8);
    addCatenaryWire(72, 52, -56, 76, 48, -6, 4.4);
    addCatenaryWire(72, 46, -56, 76, 42, -6, 3.9);
    // Feeder drop cables descending off the Master Aerial West face (clear of SW corner ladder) onto Bunker Beta's porcelain bushings!
    addCatenaryWire(69.8, 48, -57.2, 47, 8.3, -40, 2.2, 6);
    addCatenaryWire(69.8, 46, -56.4, 47, 8.3, -33, 2.4, 6);
    addCatenaryWire(76, 42, -6, 47, 8.3, -26, 2.2, 6);

    finalizeChunk(ctx, 50, -40, 62.0, MAX_TOWER_VISIBLE_DIST);

    // Pulsing crimson aviation warning beacons at the tips of all 3 giant masts
    const beaconGeo = regGeo(new THREE.SphereGeometry(0.68, 10, 8));
    for (const [bx, by, bz] of beaconPositions) {
      const bm = new THREE.Mesh(beaconGeo, aviationBeaconMat);
      bm.position.set(CX + bx, PAD_Y + by, CZ + bz);
      group.add(bm);
    }
  }

  // =========================================================================
  // 8. CHUNK 6: BUNKER GAMMA (Proving Ground Pillbox) + 5 OLD BROKEN WW1 TANKS
  // =========================================================================
  {
    const ctx = makeChunkCtx();

    // --- A. Walkable Bunker Gamma (Proving Ground Observation Pillbox: lx in [34, 62], lz in [34, 54]) ---
    const gx0 = 34.0;
    const gx1 = 62.0;
    const gz0 = 34.0;
    const gz1 = 54.0;
    const gcx = (gx0 + gx1) * 0.5; // 48
    const gcz = (gz0 + gz1) * 0.5; // 44
    const gW = gx1 - gx0; // 28m
    const gD = gz1 - gz0; // 20m
    const gWallH = 3.55;
    const gWallY = BUNKER_FLOOR_Y + gWallH * 0.5;

    ctx.addBox(bunkerDarkConcreteMat, gcx, BUNKER_FLOOR_Y * 0.5, gcz, gW, BUNKER_FLOOR_Y, gD, {
      uvTile: 6,
    });
    // Heavy chamfered concrete blast roof slab (y = 3.69..4.35) + rooftop armored rangefinder cupola & blast vent stack
    ctx.addBox(bunkerConcreteMat, gcx, 4.02, gcz, gW + 0.9, 0.66, gD + 0.9, {
      uvTile: 6,
      castShadow: true,
      occluder: true,
    });
    // Rooftop armored steel observation cupola overlooking the WW1 tank proving field
    ctx.addCyl(bunkerDarkConcreteMat, 39.5, 4.72, gcz, 2.05, 2.25, 0.74, 10, { castShadow: true, occluder: true });
    ctx.addCyl(blastSteelMat, 39.5, 5.42, gcz, 1.55, 1.75, 0.78, 10, { castShadow: true, occluder: true });
    ctx.addCyl(darkIronMat, 39.5, 5.84, gcz, 1.48, 1.60, 0.16, 10);
    ctx.addBox(darkIronMat, 38.05, 5.42, gcz, 0.35, 0.18, 1.35); // West viewing slit hood
    // Rooftop armored blast-proof ventilator mushroom stack
    ctx.addCyl(bunkerDarkConcreteMat, 55.5, 4.78, 40.0, 0.52, 0.62, 0.86, 8, { castShadow: true });
    ctx.addCyl(darkIronMat, 55.5, 5.34, 40.0, 0.88, 0.92, 0.20, 8, { castShadow: true });
    addRainShelter(gx0 - 0.5, gx1 + 0.5, gz0 - 0.5, gz1 + 0.5, 4.5);

    // East & South solid concrete walls (earth-bermed outside)
    ctx.addBox(bunkerConcreteMat, gx1 - 0.55, gWallY, gcz, 1.1, gWallH, gD, {
      uvTile: 5,
      castShadow: true,
      occluder: true,
    });
    ctx.addBox(bunkerConcreteMat, gcx, gWallY, gz1 - 0.55, gW, gWallH, 1.1, {
      uvTile: 5,
      castShadow: true,
      occluder: true,
    });
    // North wall with wide 5.0m open blast doorway (lx in [45.5, 50.5]) + Bunker Gamma sign
    ctx.addBox(bunkerConcreteMat, 39.75, gWallY, gz0 + 0.55, 11.5, gWallH, 1.1, {
      uvTile: 5,
      castShadow: true,
      occluder: true,
    });
    ctx.addBox(bunkerConcreteMat, 56.25, gWallY, gz0 + 0.55, 11.5, gWallH, 1.1, {
      uvTile: 5,
      castShadow: true,
      occluder: true,
    });
    ctx.addBox(bunkerCSignMat, 48.0, 4.02, gz0 - 0.51, 7.4, 1.22, 0.08, { ry: Math.PI });
    // Stepped concrete buttresses on exposed NW/North/West faces & swung-open riveted steel North blast door
    for (const bxG of [35.0, 44.6, 51.4, 60.8]) {
      addConcreteButtress(ctx, bxG, gz0 - 0.34, 1.0, gWallH, 0.72);
    }
    addConcreteButtress(ctx, gx0 - 0.34, gz1 - 0.9, 0.72, gWallH, 1.0);
    addBlastDoorLeaf(ctx, 51.35, 1.78, gz0 - 1.2, 2.3, 3.22, 0.24, Math.PI * 0.5 + 0.32, -1);
    addCollider(51.35, gz0 - 1.2, 0.38, 1.2, 3.6);
    // West front wall overlooking the WW1 Tank Proving Field with twin long armored observation slits!
    ctx.addBox(bunkerConcreteMat, gx0 + 0.55, BUNKER_FLOOR_Y + 0.68, gcz, 1.1, 1.36, gD, {
      uvTile: 5,
      castShadow: true,
      occluder: true,
    });
    ctx.addBox(bunkerConcreteMat, gx0 + 0.55, BUNKER_FLOOR_Y + 2.90, gcz, 1.1, 1.30, gD, {
      uvTile: 5,
      castShadow: true,
      occluder: true,
    });
    // Stepped concrete blast-deflector visor hood, sloped sill apron & armored steel shutter tracks on West slits
    ctx.addBox(bunkerDarkConcreteMat, gx0 - 0.42, BUNKER_FLOOR_Y + 2.48, gcz, 0.92, 0.44, gD - 1.2, {
      castShadow: true,
    });
    ctx.addBox(bunkerDarkConcreteMat, gx0 - 0.22, BUNKER_FLOOR_Y + 1.30, gcz, 0.52, 0.20, gD - 1.2);
    ctx.addBox(darkIronMat, gx0 + 0.02, BUNKER_FLOOR_Y + 2.26, gcz, 0.14, 0.10, gD - 1.6);
    ctx.addBox(darkIronMat, gx0 + 0.02, BUNKER_FLOOR_Y + 1.38, gcz, 0.14, 0.10, gD - 1.6);
    // Thick concrete mullions dividing the West observation slits
    for (const mz of [35.4, 44.0, 52.6]) {
      ctx.addBox(bunkerConcreteMat, gx0 + 0.55, BUNKER_FLOOR_Y + 1.80, mz, 1.12, 0.96, 2.8, {
        castShadow: true,
      });
    }
    // Colliders for Bunker Gamma
    addCollider(gx1 - 0.55, gcz, 0.6, gD * 0.5, 4.5);
    addCollider(gcx, gz1 - 0.55, gW * 0.5, 0.6, 4.5);
    addCollider(gx0 + 0.55, gcz, 0.6, gD * 0.5, 4.5);
    addCollider(39.75, gz0 + 0.55, 5.8, 0.6, 4.5);
    addCollider(56.25, gz0 + 0.55, 5.8, 0.6, 4.5);

    // Earth berms banked up the East & South flanks of Bunker Gamma
    addEarthBerm(ctx, gx1 + 3.2, gcz, 19.0, 6.4, 3.6, -Math.PI * 0.5);
    addEarthBerm(ctx, gcx, gz1 + 3.2, 26.0, 6.4, 3.6, Math.PI);

    // Interior concrete ceiling beams, observation ledge + brass azimuth bearing rail & stereo optical rangefinders
    for (const bxB of [41.0, 48.0, 55.0]) {
      ctx.addBox(bunkerDarkConcreteMat, bxB, 3.55, gcz, 0.52, 0.28, gD - 2.2);
    }
    // Interior concrete sill shelf & brass azimuth bearing scale plate under the West slits
    ctx.addBox(bunkerDarkConcreteMat, gx0 + 1.38, BUNKER_FLOOR_Y + 0.62, gcz, 0.64, 1.24, gD - 2.4);
    ctx.addBox(brassTrimMat, gx0 + 1.42, BUNKER_FLOOR_Y + 1.26, gcz, 0.34, 0.04, gD - 3.6);
    for (const tz of [39.6, 48.4]) {
      // Tripod legs + horizontal stereo optical rangefinder bar with brass handwheels & lens hoods aimed west
      ctx.addLineBar(darkIronMat, 36.8, BUNKER_FLOOR_Y, tz - 0.45, 36.8, BUNKER_FLOOR_Y + 1.55, tz, 0.032, 5);
      ctx.addLineBar(darkIronMat, 36.8, BUNKER_FLOOR_Y, tz + 0.45, 36.8, BUNKER_FLOOR_Y + 1.55, tz, 0.032, 5);
      ctx.addLineBar(darkIronMat, 37.35, BUNKER_FLOOR_Y, tz, 36.8, BUNKER_FLOOR_Y + 1.55, tz, 0.032, 5);
      ctx.addCyl(brassTrimMat, 36.65, BUNKER_FLOOR_Y + 1.62, tz, 0.09, 0.09, 1.55, 8, {
        rx: Math.PI * 0.5,
      });
      ctx.addCyl(darkIronMat, 36.65, BUNKER_FLOOR_Y + 1.62, tz - 0.78, 0.12, 0.12, 0.18, 8, { rx: Math.PI * 0.5 });
      ctx.addCyl(darkIronMat, 36.65, BUNKER_FLOOR_Y + 1.62, tz + 0.78, 0.12, 0.12, 0.18, 8, { rx: Math.PI * 0.5 });
      ctx.addCyl(darkIronMat, 36.35, BUNKER_FLOOR_Y + 1.62, tz, 0.08, 0.08, 0.55, 8, {
        rz: Math.PI * 0.5,
      });
      ctx.addCyl(brassTrimMat, 36.92, BUNKER_FLOOR_Y + 1.48, tz, 0.12, 0.12, 0.05, 8, { rz: Math.PI * 0.5 });
    }
    // Metallurgy & ordnance workbench (South-East) with bench vise, spare tank track links, gears & cracked radar scope
    ctx.addBox(crateWoodMat, 52.5, BUNKER_FLOOR_Y + 0.48, 50.8, 6.2, 0.96, 1.2, { castShadow: true });
    ctx.addCyl(rustSteelMat, 51.2, BUNKER_FLOOR_Y + 1.06, 50.8, 0.42, 0.42, 0.18, 10);
    ctx.addCyl(rustSteelMat, 53.6, BUNKER_FLOOR_Y + 1.12, 50.8, 0.30, 0.30, 0.32, 8);
    // Cast-iron bench vise + copper spool + stacked spare tank track grouser plates on bench
    ctx.addBox(darkIronMat, 54.8, BUNKER_FLOOR_Y + 1.12, 50.45, 0.34, 0.32, 0.46);
    ctx.addCyl(copperCoilMat, 52.3, BUNKER_FLOOR_Y + 1.14, 51.0, 0.22, 0.22, 0.36, 8);
    ctx.addBox(rustSteelMat, 54.4, BUNKER_FLOOR_Y + 1.01, 51.05, 0.68, 0.09, 0.38, { ry: 0.22 });
    addBrokenRadarScopeUnit(ctx, 50.2, BUNKER_FLOOR_Y + 0.96, 50.7, Math.PI + 0.25, 'cracked_lit', {
      benchtop: true,
      askew: 0.07,
    });
    addCollider(52.5, 50.8, 3.15, 0.65, 1.6, 0);
    // East-wall steel ordnance & armor-plate test rack with brass WW1 artillery shells
    for (const sy of [0.55, 1.35, 2.15]) {
      ctx.addBox(darkIronMat, 60.1, BUNKER_FLOOR_Y + sy, 48.2, 0.85, 0.06, 5.2);
    }
    for (const szR of [45.7, 48.2, 50.7]) {
      ctx.addBox(darkIronMat, 60.1, BUNKER_FLOOR_Y + 1.22, szR, 0.85, 2.44, 0.08);
    }
    for (let sh = 0; sh < 7; sh++) {
      const shz = 46.1 + sh * 0.68;
      ctx.addCyl(brassTrimMat, 60.1, BUNKER_FLOOR_Y + 0.88, shz, 0.07, 0.085, 0.58, 8);
      ctx.addCyl(darkIronMat, 60.1, BUNKER_FLOOR_Y + 1.22, shz, 0.015, 0.07, 0.18, 8);
      // Horizontal stacked shells on middle shelf
      ctx.addCyl(brassTrimMat, 60.1, BUNKER_FLOOR_Y + 1.48, shz, 0.075, 0.075, 0.62, 8, { rz: Math.PI * 0.5 });
    }
    // Leaning steel armor test plates beside the ordnance rack
    ctx.addBox(blastSteelMat, 59.8, BUNKER_FLOOR_Y + 0.72, 37.2, 0.14, 1.45, 1.85, { rz: -0.14, castShadow: true });
    ctx.addBox(tankOliveArmorMat, 59.4, BUNKER_FLOOR_Y + 0.66, 37.4, 0.12, 1.32, 1.55, { rz: -0.22 });
    addCollider(60.0, 48.2, 0.55, 2.7, 2.5, 0);
    addCrate(ctx, 57.5, BUNKER_FLOOR_Y, 40.2, 2.0, 1.35, 1.8, 0.12);
    addCrate(ctx, 57.2, BUNKER_FLOOR_Y, 43.2, 1.8, 1.25, 1.8, -0.18);
    addCrate(ctx, 57.5, BUNKER_FLOOR_Y + 1.35, 40.2, 1.3, 0.95, 1.2, 0.45, false);
    addCageLamp(ctx, 41.0, 3.56, 44.0, 0xffc670, 7.5, 16.0, false, true);
    addCageLamp(ctx, 54.0, 3.56, 44.0, 0xffc670, 7.5, 16.0, false, true);

    // --- B. OLD BROKEN WW1 TANKS (Mark IV/V Rhomboidal Heavy Tanks & Renault FT-17 Light Tanks) ---

    /**
     * Build a detailed, weathered WW1 Mark IV / Mark V Rhomboidal Heavy Tank wreck
     * (~8.0m long x 4.2m wide x 2.55m tall) with signature lozenge track frames,
     * riveted side sponsons & 6-pounder guns, armored top cab, ditching beam,
     * optional snapped/unspooled track tail, and watertight shadow caster.
     */
    const addBrokenWW1MarkIV = (spec: {
      lx: number;
      lz: number;
      yaw: number;
      roll: number;
      pitch: number;
      armorMat: THREE.Material;
      droopLeftGun?: boolean;
      missingRightSponson?: boolean;
      snappedTrackSide?: -1 | 0 | 1;
      withCrater?: boolean;
      askewDitchingBeam?: boolean;
    }) => {
      // Compute exact sink depth from roll & pitch so even the highest bottom track corner embeds solidly into the earth
      const sinkY =
        Math.abs(Math.sin(spec.roll)) * 1.95 +
        Math.abs(Math.sin(spec.pitch)) * 2.95 +
        0.24;
      const tankGroup = new THREE.Group();
      const tPos = new THREE.Vector3(CX + spec.lx, PAD_Y - sinkY, CZ + spec.lz);
      tankGroup.position.copy(tPos);
      tankGroup.rotation.set(spec.pitch, spec.yaw, spec.roll, 'YXZ');

      const pushPart = (
        geo: THREE.BufferGeometry,
        mat: THREE.Material,
        x: number,
        y: number,
        z: number,
        rx = 0,
        ry = 0,
        rz = 0
      ) => {
        ctx.tmpGeos.push(geo);
        const m = new THREE.Mesh(geo, mat);
        m.position.set(x, y, z);
        m.rotation.set(rx, ry, rz);
        tankGroup.add(m);
      };

      // Signature WW1 Rhomboidal lozenge hull profile (extruded along X width)
      const hullShape = new THREE.Shape();
      hullShape.moveTo(-3.95, 0.72); // rear tail idler
      hullShape.lineTo(-2.65, 0.06); // rear bottom run
      hullShape.lineTo(2.15, 0.06);  // front bottom run
      hullShape.lineTo(3.98, 1.32);  // iconic high climbed front nose horn!
      hullShape.lineTo(2.65, 2.42);  // top front crest
      hullShape.lineTo(-2.35, 2.34); // top rear deck
      hullShape.closePath();

      // Main central armored hull body (width 2.05m)
      const mainHullGeo = new THREE.ExtrudeGeometry(hullShape, {
        depth: 2.04,
        bevelEnabled: false,
      });
      mainHullGeo.translate(0, 0, -1.02);
      mainHullGeo.rotateY(-Math.PI * 0.5); // so climbing front nose (+x) maps to local +Z (front), width along X!
      pushPart(mainHullGeo, spec.armorMat, 0, 0, 0);

      // Left & Right wrap-around Rhomboidal Track Frames + Steel Track Grouser Plates
      const trackShape = new THREE.Shape();
      trackShape.moveTo(-4.10, 0.74);
      trackShape.lineTo(-2.72, 0.0);
      trackShape.lineTo(2.24, 0.0);
      trackShape.lineTo(4.14, 1.35);
      trackShape.lineTo(2.74, 2.54);
      trackShape.lineTo(-2.45, 2.46);
      trackShape.closePath();

      for (const side of [-1, 1] as const) {
        const tx = side * 1.40;
        const tGeo = new THREE.ExtrudeGeometry(trackShape, {
          depth: 0.76,
          bevelEnabled: false,
        });
        tGeo.translate(0, 0, -0.38);
        tGeo.rotateY(-Math.PI * 0.5);
        pushPart(tGeo, rustSteelMat, tx, 0, 0);

        // Riveted armored outer track skirt plate
        const skirtGeo = new THREE.ExtrudeGeometry(hullShape, {
          depth: 0.10,
          bevelEnabled: false,
        });
        skirtGeo.translate(0, 0, -0.05);
        skirtGeo.rotateY(-Math.PI * 0.5);
        pushPart(skirtGeo, spec.armorMat, tx + side * 0.42, 0.04, 0);

        // Distinct individual steel track grouser cleats wrapping top, front upper/lower ramps & rear slope
        for (let g = 0; g < 11; g++) {
          const gz = -2.3 + g * 0.50;
          pushPart(new THREE.BoxGeometry(0.80, 0.07, 0.14), darkIronMat, tx, 2.52, gz);
          if (g % 2 === 0) {
            pushPart(new THREE.BoxGeometry(0.84, 0.05, 0.06), rustSteelMat, tx, 2.57, gz);
          }
        }
        for (let g = 0; g < 5; g++) {
          const t = g / 4;
          const gz = THREE.MathUtils.lerp(2.74, 4.10, t);
          const gy = THREE.MathUtils.lerp(2.50, 1.36, t);
          pushPart(new THREE.BoxGeometry(0.80, 0.07, 0.14), darkIronMat, tx, gy, gz, 0.72);
        }
        // Front lower climbing ramp & rear tail slope grouser cleats
        for (let g = 0; g < 4; g++) {
          const t = (g + 0.5) / 4;
          pushPart(
            new THREE.BoxGeometry(0.80, 0.07, 0.14),
            darkIronMat,
            tx,
            THREE.MathUtils.lerp(0.10, 1.24, t),
            THREE.MathUtils.lerp(2.35, 4.04, t),
            -0.64
          );
          pushPart(
            new THREE.BoxGeometry(0.80, 0.07, 0.14),
            darkIronMat,
            tx,
            THREE.MathUtils.lerp(2.38, 0.82, t),
            THREE.MathUtils.lerp(-2.50, -4.02, t),
            -0.80
          );
        }
        // Exposed drive sprocket, front idler hub bosses, lower roller axle caps & bolted inspection hatches on outer skirt
        const skirtOutX = tx + side * 0.49;
        pushPart(new THREE.CylinderGeometry(0.32, 0.36, 0.14, 10), darkIronMat, skirtOutX, 0.76, -3.52, 0, 0, Math.PI * 0.5);
        pushPart(new THREE.CylinderGeometry(0.28, 0.32, 0.14, 10), darkIronMat, skirtOutX, 1.32, 3.56, 0, 0, Math.PI * 0.5);
        for (let r = 0; r < 5; r++) {
          pushPart(
            new THREE.CylinderGeometry(0.12, 0.14, 0.10, 8),
            darkIronMat,
            skirtOutX,
            0.34,
            -2.05 + r * 0.96,
            0,
            0,
            Math.PI * 0.5
          );
        }
        // Riveted track-skirt inspection door & mud-chute louver plate
        pushPart(new THREE.BoxGeometry(0.06, 0.62, 0.88), rustSteelMat, skirtOutX - side * 0.01, 1.35, -1.65);
        pushPart(new THREE.BoxGeometry(0.08, 0.08, 0.72), darkIronMat, skirtOutX, 0.62, -1.65);
        // Authentic WW1 White-Red-White vertical tactical recognition stripes on the front track horn
        pushPart(new THREE.BoxGeometry(0.03, 0.76, 0.19), towerSteelIvoryMat, skirtOutX, 1.56, 2.78);
        pushPart(new THREE.BoxGeometry(0.03, 0.76, 0.19), towerSteelRedMat, skirtOutX, 1.56, 2.98);
        pushPart(new THREE.BoxGeometry(0.03, 0.76, 0.19), towerSteelIvoryMat, skirtOutX, 1.56, 3.18);
        // Heavy forged steel towing shackles bolted to front nose & rear tail track horns
        pushPart(new THREE.TorusGeometry(0.14, 0.035, 5, 10), darkIronMat, tx, 1.30, 4.18, Math.PI * 0.5);
        pushPart(new THREE.TorusGeometry(0.14, 0.035, 5, 10), darkIronMat, tx, 0.72, -4.14, Math.PI * 0.5);

        // Armored Side Sponsons (iconic protruding Mark IV gun casemates with overhanging lips, recoil cradles & MG ports!)
        if (side === 1 && spec.missingRightSponson) {
          // Torn-open dark sponson mounting bay (removed for Sector IX metallurgy testing) with exposed brackets & conduit
          pushPart(new THREE.BoxGeometry(0.24, 1.25, 1.75), darkIronMat, side * 1.82, 1.26, 0.35);
          pushPart(new THREE.BoxGeometry(0.32, 0.10, 1.92), rustSteelMat, side * 1.90, 1.90, 0.35);
          pushPart(new THREE.BoxGeometry(0.32, 0.10, 1.92), rustSteelMat, side * 1.90, 0.62, 0.35);
          for (const bz of [-0.42, 0.08, 0.58, 1.08]) {
            pushPart(new THREE.CylinderGeometry(0.04, 0.04, 0.18, 6), brassTrimMat, side * 1.96, 1.78, bz, 0, 0, Math.PI * 0.5);
            pushPart(new THREE.CylinderGeometry(0.04, 0.04, 0.18, 6), brassTrimMat, side * 1.96, 0.74, bz, 0, 0, Math.PI * 0.5);
          }
          // Hanging cut copper wiring/oil pipe dangling out of open bay
          pushPart(new THREE.CylinderGeometry(0.035, 0.035, 0.95, 6), copperCoilMat, side * 1.96, 0.92, 0.22, 0.25, 0, -0.35);
        } else {
          pushPart(new THREE.BoxGeometry(0.95, 1.32, 1.92), spec.armorMat, side * 2.18, 1.24, 0.32);
          // Overhanging top & bottom bolted sponson armor flanges + side Lewis MG ball-mount
          pushPart(new THREE.BoxGeometry(1.06, 0.11, 2.04), darkIronMat, side * 2.20, 1.91, 0.32);
          pushPart(new THREE.BoxGeometry(1.06, 0.11, 2.04), darkIronMat, side * 2.20, 0.57, 0.32);
          pushPart(new THREE.SphereGeometry(0.16, 7, 6), darkIronMat, side * 2.66, 1.26, -0.08);
          pushPart(new THREE.CylinderGeometry(0.035, 0.045, 0.65, 6), darkIronMat, side * 2.94, 1.26, -0.08, 0, 0, Math.PI * 0.5);
          // Cylindrical armored 6-pounder naval gun shield drum + recoil cradle + barrel + muzzle collar
          pushPart(new THREE.CylinderGeometry(0.34, 0.40, 1.28, 10), darkIronMat, side * 2.48, 1.24, 1.15);
          const droop = side === -1 && spec.droopLeftGun ? 0.34 : 0.05;
          pushPart(
            new THREE.CylinderGeometry(0.068, 0.10, 2.35, 8),
            darkIronMat,
            side * 2.46,
            1.28 - droop * 1.1,
            2.38,
            Math.PI * 0.5 + droop,
            0,
            0
          );
          // Recoil recuperator cylinder slung below the 6-pounder barrel + brass breech collar + muzzle band
          pushPart(
            new THREE.CylinderGeometry(0.065, 0.075, 0.92, 6),
            rustSteelMat,
            side * 2.46,
            1.14 - droop * 0.6,
            1.78,
            Math.PI * 0.5 + droop,
            0,
            0
          );
          pushPart(
            new THREE.CylinderGeometry(0.10, 0.10, 0.16, 8),
            rustSteelMat,
            side * 2.46,
            1.28 - droop * 2.05,
            3.35,
            Math.PI * 0.5 + droop,
            0,
            0
          );
        }
      }

      // Forward bow armored glacis details: driver & commander vision hoods + front hull Lewis-gun ball mount
      for (const vx of [-0.46, 0.46]) {
        pushPart(new THREE.BoxGeometry(0.46, 0.14, 0.24), darkIronMat, vx, 2.02, 3.16, 0.69);
        pushPart(new THREE.BoxGeometry(0.40, 0.05, 0.10), rustSteelMat, vx, 2.08, 3.24, 0.35);
      }
      pushPart(new THREE.SphereGeometry(0.18, 7, 6), darkIronMat, 0.0, 1.72, 3.44);
      pushPart(new THREE.CylinderGeometry(0.036, 0.048, 0.72, 6), darkIronMat, 0.0, 1.72, 3.80, Math.PI * 0.5);

      // Raised forward Armored Commander's Cab Cupola + armored periscope + vision flaps + recessed open top hatch
      pushPart(new THREE.BoxGeometry(1.88, 0.62, 1.85), spec.armorMat, 0, 2.68, 1.05);
      pushPart(new THREE.BoxGeometry(1.94, 0.12, 0.35), darkIronMat, 0, 2.74, 1.82);
      pushPart(new THREE.BoxGeometry(1.94, 0.08, 1.92), darkIronMat, 0, 2.98, 1.05);
      // Dark interior hatch opening + blown-open hinged steel hatch lid + periscope hood
      pushPart(new THREE.BoxGeometry(0.76, 0.05, 0.72), darkIronMat, -0.22, 3.01, 0.85);
      pushPart(new THREE.BoxGeometry(0.88, 0.08, 0.82), rustSteelMat, -0.35, 3.24, 0.45, 0.65, 0.12, 0.45);
      pushPart(new THREE.BoxGeometry(0.28, 0.24, 0.34), darkIronMat, 0.52, 3.12, 1.45);

      // Twin longitudinal roof I-beam ditching-beam carrier rails + rear radiator intake louvers
      for (const rx of [-0.94, 0.94]) {
        pushPart(new THREE.BoxGeometry(0.12, 0.14, 4.75), darkIronMat, rx, 2.50, 0.02);
      }
      for (let lv = 0; lv < 5; lv++) {
        pushPart(new THREE.BoxGeometry(1.32, 0.08, 0.12), darkIronMat, 0, 2.42, -0.20 - lv * 0.24, 0.32);
      }

      // Rear steel exhaust silencer box, curved manifold pipe & external rear armored petrol tank between tail horns
      pushPart(new THREE.BoxGeometry(1.35, 0.44, 0.58), rustSteelMat, 0, 2.52, -1.75);
      pushPart(new THREE.CylinderGeometry(0.09, 0.09, 1.5, 6), rustSteelMat, 0.55, 2.46, -2.55, Math.PI * 0.5);
      pushPart(new THREE.CylinderGeometry(0.08, 0.08, 1.5, 6), rustSteelMat, -0.55, 2.46, -2.55, Math.PI * 0.5);
      // External rear armored fuel tank nestled between rear track horns
      pushPart(new THREE.BoxGeometry(1.48, 0.62, 0.74), rustSteelMat, 0, 1.06, -3.38);
      pushPart(new THREE.CylinderGeometry(0.09, 0.09, 0.14, 6), brassTrimMat, 0.38, 1.42, -3.38);

      // Iconic WW1 wooden & iron-strapped trench-crossing Ditching Beam strapped across roof rails
      const beamX = spec.askewDitchingBeam ? 0.25 : 0;
      const beamRy = spec.askewDitchingBeam ? 0.28 : 0;
      const beamRz = spec.askewDitchingBeam ? -0.10 : 0;
      const beamGrp = new THREE.Group();
      beamGrp.position.set(beamX, 2.74, -0.75);
      beamGrp.rotation.set(0, beamRy, beamRz);
      const beamWood = new THREE.Mesh(new THREE.BoxGeometry(3.85, 0.30, 0.30), crateWoodMat);
      ctx.tmpGeos.push(beamWood.geometry);
      beamGrp.add(beamWood);
      for (const bxStrap of [-1.86, -0.95, 0.0, 0.95, 1.86]) {
        const strap = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.34, 0.34), darkIronMat);
        ctx.tmpGeos.push(strap.geometry);
        strap.position.x = bxStrap;
        beamGrp.add(strap);
      }
      tankGroup.add(beamGrp);

      ctx.tmpGroup.add(tankGroup);

      // Optional snapped track tail resting flat on the scrub dirt behind the tank (level yaw-only group!)
      if (spec.snappedTrackSide) {
        const s = spec.snappedTrackSide;
        const tailGrp = new THREE.Group();
        tailGrp.position.set(CX + spec.lx, PAD_Y + 0.04, CZ + spec.lz);
        tailGrp.rotation.y = spec.yaw;
        for (let k = 0; k < 6; k++) {
          const lGeo = new THREE.BoxGeometry(0.76, 0.08, 0.46);
          ctx.tmpGeos.push(lGeo);
          const lm = new THREE.Mesh(lGeo, rustSteelMat);
          lm.position.set(s * 1.40 + k * 0.04 * s, 0.0, -3.75 - k * 0.54);
          lm.rotation.set(0.04 * (k % 2), 0.08 * s * k, 0);
          tailGrp.add(lm);
          const ribGeo = new THREE.BoxGeometry(0.78, 0.05, 0.08);
          ctx.tmpGeos.push(ribGeo);
          const rm = new THREE.Mesh(ribGeo, darkIronMat);
          rm.position.set(s * 1.40 + k * 0.04 * s, 0.05, -3.75 - k * 0.54);
          rm.rotation.set(0.04 * (k % 2), 0.08 * s * k, 0);
          tailGrp.add(rm);
        }
        ctx.tmpGroup.add(tailGrp);
      }

      // Optional shallow rimmed mud/shell crater beneath the wreck
      if (spec.withCrater) {
        const craterRing = new THREE.Mesh(
          new THREE.TorusGeometry(4.8, 0.68, 6, 14),
          craterDirtMat
        );
        ctx.tmpGeos.push(craterRing.geometry);
        craterRing.position.set(CX + spec.lx, PAD_Y - 0.18, CZ + spec.lz);
        craterRing.rotation.x = Math.PI * 0.5;
        craterRing.scale.set(1.15, 0.92, 0.52);
        ctx.tmpGroup.add(craterRing);
      }

      // Stepped watertight shadow casters (main hull + raised commander cupola) & rotated collider
      ctx.addCasterBox(
        spec.lx,
        1.26 - sinkY,
        spec.lz,
        spec.missingRightSponson ? 3.8 : 4.6,
        2.44,
        7.8,
        spec.pitch,
        spec.yaw,
        spec.roll,
        true
      );
      ctx.addCasterBox(
        spec.lx + Math.sin(spec.yaw) * 1.05,
        2.74 - sinkY,
        spec.lz + Math.cos(spec.yaw) * 1.05,
        1.92,
        0.72,
        1.92,
        spec.pitch,
        spec.yaw,
        spec.roll,
        false
      );
      addRotatedCollider(spec.lx, spec.lz, 2.35, 4.05, spec.yaw, 3.1 - sinkY, -0.5);
    };

    /**
     * Build a weathered WW1 Renault FT-17 Light Tank wreck (~5.0m long x 1.8m wide x 2.25m tall)
     * with narrow riveted hull, curved trench-crossing skid tail, bogie roadwheel suspension,
     * articulated track plates, stowed trench tools, and octagonal riveted turret twisted askew with 37mm cannon.
     */
    const addBrokenWW1FT17 = (spec: {
      lx: number;
      lz: number;
      yaw: number;
      roll: number;
      pitch: number;
      turretYaw: number;
      armorMat: THREE.Material;
    }) => {
      // Exact corner sink depth so no tilted FT-17 track corner ever lifts off the scrub dirt
      const sinkY =
        Math.abs(Math.sin(spec.roll)) * 1.15 +
        Math.abs(Math.sin(spec.pitch)) * 2.05 +
        0.20;
      const tankGroup = new THREE.Group();
      tankGroup.position.set(CX + spec.lx, PAD_Y - sinkY, CZ + spec.lz);
      tankGroup.rotation.set(spec.pitch, spec.yaw, spec.roll, 'YXZ');

      const pushPart = (
        geo: THREE.BufferGeometry,
        mat: THREE.Material,
        x: number,
        y: number,
        z: number,
        rx = 0,
        ry = 0,
        rz = 0
      ) => {
        ctx.tmpGeos.push(geo);
        const m = new THREE.Mesh(geo, mat);
        m.position.set(x, y, z);
        m.rotation.set(rx, ry, rz);
        tankGroup.add(m);
      };

      // Narrow riveted FT-17 body, sloping nose glacis, driver's visor hood & rear engine louvers
      pushPart(new THREE.BoxGeometry(1.18, 1.05, 3.15), spec.armorMat, 0, 0.92, 0.05);
      pushPart(new THREE.BoxGeometry(1.12, 0.65, 1.05), spec.armorMat, 0, 0.88, 1.85, 0.42);
      // Three-piece driver's folding armored visor & dark vision slit + ajar upper driver flap
      pushPart(new THREE.BoxGeometry(0.76, 0.24, 0.32), darkIronMat, 0, 1.24, 1.62, 0.22);
      pushPart(new THREE.BoxGeometry(0.68, 0.06, 0.46), rustSteelMat, 0, 1.44, 1.42, -0.45);
      // Sloped rear engine intake louver slats & external right-flank exhaust muffler + pipe
      for (let lv = 0; lv < 4; lv++) {
        pushPart(new THREE.BoxGeometry(0.92, 0.06, 0.14), darkIronMat, 0, 1.47, -0.45 - lv * 0.26, 0.24);
      }
      pushPart(new THREE.CylinderGeometry(0.11, 0.11, 0.92, 8), rustSteelMat, 0.66, 1.28, -0.82, Math.PI * 0.5);
      pushPart(new THREE.CylinderGeometry(0.045, 0.045, 0.72, 6), rustSteelMat, 0.66, 1.28, -1.52, Math.PI * 0.5);
      // Stowed wooden-handled trench pickaxe/shovel strapped to left hull flank + front forged towing hook
      pushPart(new THREE.CylinderGeometry(0.025, 0.025, 1.25, 5), crateWoodMat, -0.64, 1.22, -0.62, Math.PI * 0.5);
      pushPart(new THREE.BoxGeometry(0.05, 0.18, 0.26), darkIronMat, -0.65, 1.22, -1.24);
      pushPart(new THREE.TorusGeometry(0.11, 0.028, 5, 10), darkIronMat, 0, 0.66, 2.38, Math.PI * 0.5);

      // Iconic curved rear trench-crossing steel skid tail with diagonal gussets & ground skid shoe!
      pushPart(new THREE.BoxGeometry(1.05, 0.16, 1.28), rustSteelMat, 0, 0.48, -2.02, -0.35);
      pushPart(new THREE.BoxGeometry(1.08, 0.08, 0.36), darkIronMat, 0, 0.24, -2.56, 0.15);
      pushPart(new THREE.BoxGeometry(0.14, 0.86, 0.18), darkIronMat, -0.44, 0.92, -1.78, 0.35);
      pushPart(new THREE.BoxGeometry(0.14, 0.86, 0.18), darkIronMat, 0.44, 0.92, -1.78, 0.35);
      pushPart(new THREE.BoxGeometry(0.88, 0.10, 0.12), darkIronMat, 0, 0.84, -1.86);

      // Left & Right high-front wrap-around bogie track frames with roadwheels, coil springs & articulated track plates
      for (const side of [-1, 1] as const) {
        const tx = side * 0.78;
        const tOutX = tx + side * 0.20;
        pushPart(new THREE.BoxGeometry(0.38, 1.15, 3.65), rustSteelMat, tx, 0.58, 0.15);
        // Individual steel track grouser plates along top run & front climb
        for (let g = 0; g < 11; g++) {
          pushPart(new THREE.BoxGeometry(0.42, 0.055, 0.14), darkIronMat, tx, 1.18, -1.52 + g * 0.34);
        }
        // 7 lower steel bogie roadwheels + oscillating bogie carrier rails + vertical coil suspension housing
        pushPart(new THREE.BoxGeometry(0.08, 0.14, 2.92), darkIronMat, tOutX, 0.44, 0.12);
        for (let w = 0; w < 7; w++) {
          pushPart(
            new THREE.CylinderGeometry(0.15, 0.15, 0.12, 8),
            darkIronMat,
            tOutX,
            0.22,
            -1.15 + w * 0.42,
            0,
            0,
            Math.PI * 0.5
          );
        }
        // Coil suspension spring drum & front track-tensioning screw rod
        pushPart(new THREE.CylinderGeometry(0.12, 0.12, 0.46, 8), rustSteelMat, tOutX, 0.76, 0.18);
        pushPart(new THREE.CylinderGeometry(0.035, 0.035, 0.88, 6), darkIronMat, tOutX, 0.94, 1.38, Math.PI * 0.5);
        // Large signature front wooden/iron spoked idler wheel + outer hub boss
        pushPart(
          new THREE.CylinderGeometry(0.56, 0.56, 0.40, 12),
          darkIronMat,
          tx,
          0.64,
          1.92,
          0,
          0,
          Math.PI * 0.5
        );
        pushPart(
          new THREE.CylinderGeometry(0.42, 0.42, 0.43, 12),
          crateWoodMat,
          tx,
          0.64,
          1.92,
          0,
          0,
          Math.PI * 0.5
        );
        pushPart(
          new THREE.CylinderGeometry(0.16, 0.18, 0.48, 8),
          rustSteelMat,
          tx,
          0.64,
          1.92,
          0,
          0,
          Math.PI * 0.5
        );
        // Rear drive sprocket & bolted hub flange
        pushPart(
          new THREE.CylinderGeometry(0.42, 0.42, 0.40, 10),
          darkIronMat,
          tx,
          0.52,
          -1.56,
          0,
          0,
          Math.PI * 0.5
        );
        pushPart(
          new THREE.CylinderGeometry(0.18, 0.20, 0.46, 8),
          rustSteelMat,
          tx,
          0.52,
          -1.56,
          0,
          0,
          Math.PI * 0.5
        );
      }

      // Exposed armored turret bearing race ring beneath the jammed turret
      pushPart(new THREE.CylinderGeometry(0.68, 0.72, 0.12, 12), darkIronMat, 0, 1.48, 0.32);

      // Octagonal riveted rotating turret (knocked askew!) + mantlet + recoil cylinder + open cupola + 37mm cannon
      const turGrp = new THREE.Group();
      turGrp.position.set(0, 1.52, 0.32);
      turGrp.rotation.y = spec.turretYaw;
      turGrp.rotation.z = 0.09; // slightly jammed off its race ring!
      const addTP = (
        geo: THREE.BufferGeometry,
        mat: THREE.Material,
        x: number,
        y: number,
        z: number,
        rx = 0,
        ry = 0,
        rz = 0
      ) => {
        ctx.tmpGeos.push(geo);
        const m = new THREE.Mesh(geo, mat);
        m.position.set(x, y, z);
        m.rotation.set(rx, ry, rz);
        turGrp.add(m);
      };
      addTP(new THREE.CylinderGeometry(0.54, 0.68, 0.76, 8), spec.armorMat, 0, 0.36, 0);
      // Turret top rim ring + vision slit bars + rear lifting eye
      addTP(new THREE.CylinderGeometry(0.56, 0.56, 0.07, 8), darkIronMat, 0, 0.74, 0);
      addTP(new THREE.BoxGeometry(0.32, 0.07, 0.08), darkIronMat, 0, 0.48, -0.62);
      addTP(new THREE.BoxGeometry(0.08, 0.07, 0.32), darkIronMat, 0.60, 0.48, 0.0);
      addTP(new THREE.BoxGeometry(0.08, 0.07, 0.32), darkIronMat, -0.60, 0.48, 0.0);
      // Dark interior cupola opening + blown-open mushroom cupola lid
      addTP(new THREE.CylinderGeometry(0.24, 0.24, 0.06, 8), darkIronMat, 0, 0.77, -0.02);
      addTP(new THREE.CylinderGeometry(0.28, 0.34, 0.24, 8), rustSteelMat, 0, 0.88, -0.10, -0.42);
      // Cast armored 37mm Puteaux gun mantlet + cannon barrel + lower recoil recuperator + muzzle band
      addTP(new THREE.BoxGeometry(0.38, 0.40, 0.28), darkIronMat, 0, 0.36, 0.62);
      addTP(new THREE.CylinderGeometry(0.055, 0.085, 1.28, 8), darkIronMat, 0, 0.36, 0.96, Math.PI * 0.5 + 0.16);
      addTP(new THREE.CylinderGeometry(0.048, 0.055, 0.52, 6), rustSteelMat, 0, 0.25, 0.82, Math.PI * 0.5 + 0.16);
      addTP(new THREE.CylinderGeometry(0.072, 0.072, 0.10, 8), rustSteelMat, 0, 0.27, 1.54, Math.PI * 0.5 + 0.16);
      tankGroup.add(turGrp);

      ctx.tmpGroup.add(tankGroup);

      // Stepped watertight shadow casters (hull + askew octagonal turret) & rotated collider
      ctx.addCasterBox(
        spec.lx,
        0.92 - sinkY,
        spec.lz,
        1.95,
        1.55,
        4.6,
        spec.pitch,
        spec.yaw,
        spec.roll,
        true
      );
      ctx.addCasterBox(
        spec.lx + Math.sin(spec.yaw) * 0.32,
        1.94 - sinkY,
        spec.lz + Math.cos(spec.yaw) * 0.32,
        1.25,
        0.95,
        1.25,
        spec.pitch,
        spec.yaw + spec.turretYaw,
        spec.roll,
        false
      );
      addRotatedCollider(spec.lx, spec.lz, 1.08, 2.35, spec.yaw, 2.4 - sinkY, -0.5);
    };

    // Place 5 Distinct Broken WW1 Tanks across the Proving Field, Salvage Hoist & West Fence Breach!
    // 1. Mark IV Heavy Tank Wreck #1 — in a blast crater right in front of Bunker Gamma's observation slits
    addBrokenWW1MarkIV({
      lx: -38.0,
      lz: 46.0,
      yaw: -0.42,
      roll: 0.13,
      pitch: -0.07,
      armorMat: tankOliveArmorMat,
      droopLeftGun: true,
      snappedTrackSide: 1,
      withCrater: true,
      askewDitchingBeam: true,
    });

    // 2. Mark IV Heavy Tank Wreck #2 — half-sunk in churned dirt in the South Proving Yard
    addBrokenWW1MarkIV({
      lx: 8.5,
      lz: 56.0,
      yaw: 2.32,
      roll: -0.11,
      pitch: 0.09,
      armorMat: tankOchreArmorMat,
      droopLeftGun: false,
      snappedTrackSide: -1,
      withCrater: true,
      askewDitchingBeam: false,
    });

    // 3. Renault FT-17 Wreck #3 — crashed half-through the breached West Barbed Wire Fence!
    addBrokenWW1FT17({
      lx: -92.5,
      lz: 23.0,
      yaw: 0.62,
      roll: 0.08,
      pitch: -0.04,
      turretYaw: -0.85,
      armorMat: tankOliveArmorMat,
    });

    // 4. Mark IV Heavy Tank Wreck #4 — under a rusted A-frame field-repair hoist east of Bunker Gamma
    addBrokenWW1MarkIV({
      lx: 72.0,
      lz: 28.0,
      yaw: -1.68,
      roll: -0.04,
      pitch: -0.03,
      armorMat: tankOchreArmorMat,
      missingRightSponson: true,
      askewDitchingBeam: true,
    });
    // Rusted steel A-frame gantry hoist straddling Wreck #4 + chain pulley trolley + removed sponson on timber cribbing
    ctx.addLineBar(rustSteelMat, 66.5, 0, 24.5, 68.0, 6.2, 27.8, 0.16, 6, true);
    ctx.addLineBar(rustSteelMat, 66.5, 0, 31.2, 68.0, 6.2, 27.8, 0.16, 6, true);
    ctx.addLineBar(rustSteelMat, 77.5, 0, 24.5, 76.0, 6.2, 27.8, 0.16, 6, true);
    ctx.addLineBar(rustSteelMat, 77.5, 0, 31.2, 76.0, 6.2, 27.8, 0.16, 6, true);
    // Horizontal A-frame cross-ties & overhead I-beam girder with travelling chain block & hook
    ctx.addLineBar(rustSteelMat, 67.2, 3.1, 26.1, 67.2, 3.1, 29.5, 0.10, 5);
    ctx.addLineBar(rustSteelMat, 76.8, 3.1, 26.1, 76.8, 3.1, 29.5, 0.10, 5);
    ctx.addLineBar(darkIronMat, 67.6, 6.2, 27.8, 76.4, 6.2, 27.8, 0.20, 6, true);
    ctx.addBox(darkIronMat, 72.0, 5.92, 27.8, 0.72, 0.48, 0.56);
    ctx.addLineBar(darkIronMat, 72.0, 5.75, 27.8, 72.0, 3.45, 27.8, 0.055, 5);
    ctx.addCyl(brassTrimMat, 72.0, 3.35, 27.8, 0.20, 0.14, 0.28, 8);
    // Removed Mark IV side sponson resting on heavy wooden cribbing sleepers with gun shield & stub barrel
    ctx.addBox(crateWoodMat, 70.9, 0.12, 33.8, 0.34, 0.24, 1.35, { ry: 0.35 });
    ctx.addBox(crateWoodMat, 72.1, 0.12, 34.2, 0.34, 0.24, 1.35, { ry: 0.35 });
    ctx.addBox(tankOchreArmorMat, 71.5, 0.86, 34.0, 1.85, 1.25, 0.95, { ry: 0.35, castShadow: true });
    ctx.addBox(darkIronMat, 71.5, 1.50, 34.0, 1.94, 0.10, 1.04, { ry: 0.35 });
    ctx.addCyl(darkIronMat, 72.35, 0.88, 33.7, 0.30, 0.36, 1.18, 8, { ry: 0.35 });
    ctx.addCyl(darkIronMat, 73.1, 0.88, 33.4, 0.07, 0.095, 1.55, 8, { rz: Math.PI * 0.5, ry: 0.35 });
    addCrate(ctx, 76.2, 0, 34.4, 1.8, 1.2, 1.5, -0.2);

    // 5. Renault FT-17 Wreck #5 — abandoned in the far SW proving field near shell craters & obstacles
    addBrokenWW1FT17({
      lx: -66.0,
      lz: 63.0,
      yaw: 1.24,
      roll: -0.15,
      pitch: 0.08,
      turretYaw: 1.42,
      armorMat: tankOchreArmorMat,
    });

    // Proving field atmosphere: rusted Czech-style steel anti-tank hedgehogs, shell craters,
    // wooden barbed-wire stakes & rusted fuel drums
    const hedgehogs: Array<[number, number, number]> = [
      [-24.0, 56.0, 0.3],
      [-18.5, 62.0, 1.1],
      [-52.0, 55.0, -0.5],
      [-54.0, 36.0, 0.8],
      [20.0, 44.0, -0.4],
      [24.0, 66.0, 0.9],
    ];
    for (const [hx, hz, hyaw] of hedgehogs) {
      ctx.addBox(rustSteelMat, hx, 0.78, hz, 2.2, 0.16, 0.16, { rx: 0.65, ry: hyaw, rz: 0.65, castShadow: true });
      ctx.addBox(rustSteelMat, hx, 0.78, hz, 0.16, 2.2, 0.16, { rx: -0.55, ry: hyaw, rz: 0.72 });
      ctx.addBox(rustSteelMat, hx, 0.78, hz, 0.16, 0.16, 2.2, { rx: 0.72, ry: hyaw, rz: -0.55 });
      addCollider(hx, hz, 0.95, 0.95, 1.6);
    }

    // Extra shell craters & rusted oil drums scattered around the proving field
    for (const [cxM, czM, crR] of [
      [-18.0, 44.0, 3.8],
      [-54.0, 68.0, 4.4],
      [22.0, 58.0, 3.5],
    ] as const) {
      const cRing = new THREE.Mesh(
        new THREE.TorusGeometry(crR, 0.56, 6, 14),
        craterDirtMat
      );
      ctx.tmpGeos.push(cRing.geometry);
      cRing.position.set(CX + cxM, PAD_Y - 0.16, CZ + czM);
      cRing.rotation.x = Math.PI * 0.5;
      cRing.scale.set(1.0, 1.0, 0.46);
      ctx.tmpGroup.add(cRing);
    }
    for (const [dx, dz] of [
      [30.5, 36.5],
      [31.3, 37.3],
      [30.8, 38.2],
      [-12.5, 33.0],
      [-13.4, 33.7],
    ] as const) {
      ctx.addCyl(rustSteelMat, dx, 0.48, dz, 0.30, 0.30, 0.96, 8, { castShadow: true });
    }

    finalizeChunk(ctx, -6, 48, 96.0, MAX_VISIBLE_DIST);
  }

  // =========================================================================
  // 9. Pre-Bake Perspective Shadow Volumes for Compound Spotlights
  // =========================================================================
  for (let i = 0; i < coneLights.length; i++) {
    const cl = coneLights[i];
    const pGeo = buildStaticPerspectiveShadowVolumeGeometry(
      surfaceOccluders,
      cl,
      cl.range + 6.0
    );
    if (pGeo.attributes.position && pGeo.attributes.position.count > 0) {
      regGeo(pGeo);
      cl.staticShadowGeometry = pGeo;
    } else {
      pGeo.dispose();
    }
  }

  // =========================================================================
  // 10. Runtime Update (Rotating Radar Dish, Observatory Dome/Telescope & Chunk Culling)
  // =========================================================================
  let nearRegionCached = false;
  let radarDishVisibleCached = false;
  let obsSlewSteppedThisFrame = false;

  const syncObservatoryLiveTransforms = () => {
    if (!obsAzimuthGroup || !obsTubeGroup || !obsSeatGroup || !obsDomeGroup) return;
    obsAzimuthGroup.rotation.y = obsAzimuth;
    obsTubeGroup.rotation.x = -obsAltitude;
    const sinAlt = Math.sin(obsAltitude);
    const cosAlt = Math.cos(obsAltitude);
    obsSeatGroup.position.set(
      0,
      OBS_PIVOT_Y + OBS_SEAT_S * sinAlt + OBS_SEAT_RUP * cosAlt,
      OBS_PIVOT_Z + OBS_SEAT_S * cosAlt - OBS_SEAT_RUP * sinAlt
    );
    obsAzimuthGroup.updateMatrixWorld(true);
    obsDomeWorldMat.copy(obsDomeGroup.matrixWorld);
    obsTubeWorldMat.copy(obsTubeGroup.matrixWorld);
  };

  const update = (
    delta: number,
    elapsed: number,
    playerPos: THREE.Vector3,
    visibleOnSurface: boolean
  ) => {
    const px = playerPos.x;
    const pz = playerPos.z;
    const dx = px - CX;
    const dz = pz - CZ;
    const nearRegion = visibleOnSurface && dx * dx + dz * dz < NEAR_REGION_DIST * NEAR_REGION_DIST;
    nearRegionCached = nearRegion;
    group.visible = nearRegion;
    shadowVolumeGroup.visible = nearRegion;
    if (!nearRegion) {
      radarDishVisibleCached = false;
      obsVisibleCached = false;
      obsSlewSteppedThisFrame = false;
      return;
    }

    // 1. Rotate the Giant Parabolic Radar Dish & synchronized interior azimuth drive shaft!
    const radarYaw = elapsed * 0.24;
    if (radarTurntableGroup) {
      radarTurntableGroup.rotation.y = radarYaw;
      const rdx = CX + RADAR_LX - px;
      const rdz = CZ + RADAR_LZ - pz;
      const rDist = Math.hypot(rdx, rdz);
      radarDishVisibleCached = rDist <= MAX_TOWER_VISIBLE_DIST;
      radarTurntableGroup.visible = radarDishVisibleCached;
      radarTurntableGroup.updateMatrixWorld(true);
      radarDishWorldMat.copy(radarTurntableGroup.matrixWorld);
    }
    if (radarDriveShaftGroup) {
      radarDriveShaftGroup.rotation.y = radarYaw;
      radarDriveShaftGroup.visible = radarDishVisibleCached;
    }

    // 1B. Sync Live Rotating Observatory Dome, Alt-Azimuth Telescope & Rideable Seat
    if (!obsSlewSteppedThisFrame && (Math.abs(obsAzVel) > 1e-4 || Math.abs(obsAltVel) > 1e-4)) {
      obsAzVel = THREE.MathUtils.damp(obsAzVel, 0, 5.5, delta);
      obsAltVel = THREE.MathUtils.damp(obsAltVel, 0, 6.0, delta);
      const dAz = obsAzVel * delta;
      const prevAlt = obsAltitude;
      obsAzimuth += dAz;
      obsAltitude = THREE.MathUtils.clamp(obsAltitude + obsAltVel * delta, OBS_MIN_ALT, OBS_MAX_ALT);
      const dAlt = obsAltitude - prevAlt;
      if (obsAzWheelGroup) obsAzWheelGroup.rotation.x += dAz * 26.0;
      if (obsAltWheelGroup) obsAltWheelGroup.rotation.x += dAlt * 28.0;
      obsSlewSpeedCached = Math.hypot(obsAzVel, obsAltVel);
    } else if (!obsSlewSteppedThisFrame) {
      obsSlewSpeedCached = 0;
    }
    obsSlewSteppedThisFrame = false;

    if (obsAzimuthGroup) {
      const odx = CX + OBS_LX - px;
      const odz = CZ + OBS_LZ - pz;
      obsVisibleCached = Math.hypot(odx, odz) <= MAX_TOWER_VISIBLE_DIST;
      obsAzimuthGroup.visible = obsVisibleCached;
      if (obsVisibleCached) {
        syncObservatoryLiveTransforms();
      }
    }

    // 2. Pulsing crimson aviation warning beacons atop the 3 giant radio masts
    const beaconCycle = 0.5 + 0.5 * Math.sin(elapsed * 2.8);
    const beaconBoost = beaconCycle > 0.45 ? 1.0 : 0.22;
    aviationBeaconMat.color.setRGB(1.0 * beaconBoost, 0.14 * beaconBoost, 0.08 * beaconBoost);

    // 3. Subtle pulsing amber emitter beacon on radar dish feed horn
    const feedPulse = 0.55 + 0.45 * Math.sin(elapsed * 4.4);
    radarFeedBeaconMat.color.setRGB(1.0 * feedPulse, 0.64 * feedPulse, 0.18 * feedPulse);

    // 4. Subtle violet-blue electrical corona shimmer inside Bunker Beta + cracked CRT radar screen glitch flicker
    const arcPulse =
      0.55 + 0.25 * Math.sin(elapsed * 5.8) + 0.20 * Math.sin(elapsed * 19.3) * Math.max(0, Math.sin(elapsed * 2.4));
    const arcClamped = THREE.MathUtils.clamp(arcPulse, 0.2, 1.0);
    if (coronaSphereMesh) {
      const s = 0.86 + 0.24 * arcClamped;
      coronaSphereMesh.scale.set(s, s, s);
    }
    teslaCoronaMat.opacity = 0.34 + 0.38 * arcClamped;
    if (coronaLightAnchor) {
      coronaLightAnchor.baseIntensity = 7.0 + 7.5 * arcClamped;
    }
    const crtGlitch =
      Math.sin(elapsed * 11.3) * Math.sin(elapsed * 29.7) > 0.72
        ? 0.28
        : 0.84 + 0.16 * Math.sin(elapsed * 3.7);
    brokenRadarLitMat.emissiveIntensity = crtGlitch;

    // 5. Distance-cull spatial chunks & static shadow volumes
    for (let i = 0; i < spatialChunks.length; i++) {
      const ch = spatialChunks[i];
      const cdx = ch.centerX - px;
      const cdz = ch.centerZ - pz;
      const d = Math.hypot(cdx, cdz) - ch.radiusPad;
      const visCutoff = ch.maxVisibleDist ?? MAX_VISIBLE_DIST;
      ch.group.visible = d <= visCutoff;
      if (ch.shadowMesh) {
        ch.shadowMesh.visible = d <= MAX_SHADOW_DIST;
      }
    }
  };

  // =========================================================================
  // 10B. Observatory Telescope Riding, Slewing & Boarding Helpers
  // =========================================================================
  const _obsSeatLocalScratch = new THREE.Vector3();

  const isNearTelescopeSeat = (x: number, footY: number, z: number): boolean => {
    if (!obsSeatGroup) return false;
    const relFootY = footY - PAD_Y;
    if (relFootY < OBS_GALLERY_Y - 1.35 || relFootY > OBS_GALLERY_Y + 3.6) return false;
    const lx = x - CX - OBS_LX;
    const lz = z - CZ - OBS_LZ;
    const oDist = Math.hypot(lx, lz);
    return oDist <= OBS_R + 0.6;
  };

  const slewTelescope = (
    azInput: number,
    altInput: number,
    brisk: boolean,
    delta: number
  ): { dAz: number; dAlt: number; slewSpeed: number } => {
    const azMax = brisk ? 0.30 : 0.15;
    const altMax = brisk ? 0.25 : 0.13;
    obsAzVel = THREE.MathUtils.damp(obsAzVel, THREE.MathUtils.clamp(azInput, -1, 1) * azMax, 5.2, delta);
    obsAltVel = THREE.MathUtils.damp(obsAltVel, THREE.MathUtils.clamp(altInput, -1, 1) * altMax, 5.8, delta);

    const prevAz = obsAzimuth;
    const prevAlt = obsAltitude;
    obsAzimuth += obsAzVel * delta;
    const nextAlt = obsAltitude + obsAltVel * delta;
    obsAltitude = THREE.MathUtils.clamp(nextAlt, OBS_MIN_ALT, OBS_MAX_ALT);
    if (
      (obsAltitude <= OBS_MIN_ALT + 1e-5 && obsAltVel < 0) ||
      (obsAltitude >= OBS_MAX_ALT - 1e-5 && obsAltVel > 0)
    ) {
      obsAltVel = 0;
    }

    const dAz = obsAzimuth - prevAz;
    const dAlt = obsAltitude - prevAlt;
    if (obsAzWheelGroup) obsAzWheelGroup.rotation.x += dAz * 26.0;
    if (obsAltWheelGroup) obsAltWheelGroup.rotation.x += dAlt * 28.0;

    obsSlewSpeedCached = Math.hypot(obsAzVel, obsAltVel);
    obsSlewSteppedThisFrame = true;
    syncObservatoryLiveTransforms();
    return { dAz, dAlt, slewSpeed: obsSlewSpeedCached };
  };

  const getTelescopeState = (out: ObservatoryTelescopeState): ObservatoryTelescopeState => {
    const cosAlt = Math.cos(obsAltitude);
    const dirX = Math.sin(obsAzimuth) * cosAlt;
    const dirY = Math.sin(obsAltitude);
    const dirZ = Math.cos(obsAzimuth) * cosAlt;
    const compassDeg = (((Math.atan2(dirX, -dirZ) * 180) / Math.PI) % 360 + 360) % 360;
    const altDeg = (obsAltitude * 180) / Math.PI;
    out.azimuth = obsAzimuth;
    out.altitude = obsAltitude;
    out.compassDeg = compassDeg;
    out.altDeg = altDeg;
    out.dirX = dirX;
    out.dirY = dirY;
    out.dirZ = dirZ;
    out.slewSpeed = obsSlewSpeedCached;
    return out;
  };

  const computeTelescopeSeatEyeWorld = (out: THREE.Vector3): void => {
    if (!obsSeatGroup) {
      out.set(CX + OBS_LX, PAD_Y + OBS_GALLERY_Y + 3.0, CZ + OBS_LZ);
      return;
    }
    _obsSeatLocalScratch.set(0, 0.56, -0.24);
    out.copy(_obsSeatLocalScratch).applyMatrix4(obsSeatGroup.matrixWorld);
  };

  const computeTelescopeEyepieceWorld = (out: THREE.Vector3): void => {
    if (!obsTubeGroup) {
      out.set(CX + OBS_LX, PAD_Y + OBS_PIVOT_Y, CZ + OBS_LZ);
      return;
    }
    // Place optical eyepiece camera right outside the objective lens exit pupil (s = +13.35)
    // so zero tube or dome geometry obstructs the magnified starfield & bright moon view!
    _obsSeatLocalScratch.set(0, 0, 13.35);
    out.copy(_obsSeatLocalScratch).applyMatrix4(obsTubeGroup.matrixWorld);
  };

  const computeTelescopeExitWorldPos = (out: THREE.Vector3): void => {
    // Disembark onto the solid Upper Observation Gallery directly behind the telescope,
    // snapping cleanly outside the stairwell cutout [3.35, 4.46] and desk [4.94, 5.44].
    let ang = Math.atan2(-Math.cos(obsAzimuth), -Math.sin(obsAzimuth));
    if (ang < 0) ang += Math.PI * 2;
    if (ang >= 3.35 && ang <= 4.46) {
      ang = Math.abs(ang - 3.35) <= Math.abs(ang - 4.46) ? 3.28 : 4.54;
    } else if (ang >= 4.94 && ang <= 5.44) {
      ang = Math.abs(ang - 4.94) <= Math.abs(ang - 5.44) ? 4.88 : 5.50;
    }
    const exitR = 9.65;
    out.set(
      CX + OBS_LX + Math.cos(ang) * exitR,
      PAD_Y + OBS_GALLERY_Y + 1.72,
      CZ + OBS_LZ + Math.sin(ang) * exitR
    );
  };

  // =========================================================================
  // 11. Walkable Ground Heights (Bunkers, Rooftop Deck, Exterior Stairs, Observatory Gallery)
  // =========================================================================
  const getGroundHeightAt = (x: number, z: number, currentFootY: number): number | null => {
    if (
      x < SCIENCE_BASE_CLEAR_MIN_X ||
      x > SCIENCE_BASE_CLEAR_MAX_X ||
      z < SCIENCE_BASE_CLEAR_MIN_Z ||
      z > SCIENCE_BASE_CLEAR_MAX_Z
    ) {
      return null;
    }
    const lx = x - CX;
    const lz = z - CZ;
    const relFootY = currentFootY - PAD_Y;

    // 0. 78m Master Radio Tower Walkable Top Observation Platform (checked before low-altitude relFootY > 12m guard!)
    if (
      Math.abs(lx - MASTER_TOWER_LX) <= MASTER_TOWER_DECK_HALF + 0.35 &&
      Math.abs(lz - MASTER_TOWER_LZ) <= MASTER_TOWER_DECK_HALF + 0.35 &&
      relFootY >= MASTER_TOWER_TOP_Y - 2.2 &&
      relFootY <= MASTER_TOWER_TOP_Y + 4.5
    ) {
      return PAD_Y + MASTER_TOWER_TOP_Y;
    }

    if (relFootY < -1.5 || relFootY > 12.0) return null;

    // 1. Bunker Alpha: Floor (0.14), Exterior East Staircase (0.03 -> 4.90), Top Landing & Walkable Rooftop Deck (4.90)
    if (lx >= -12.1 && lx <= -9.15 && lz >= -1.25 && lz <= 13.15) {
      if (lz <= 2.05 && relFootY >= BUNKER_A_ROOF_Y - 1.35) {
        return PAD_Y + BUNKER_A_ROOF_Y;
      }
      if (lz >= 1.95 && lz <= 13.15) {
        const t = THREE.MathUtils.clamp((13.0 - lz) / 11.0, 0, 1);
        const stairY = THREE.MathUtils.lerp(FLOOR_PAD_Y, BUNKER_A_ROOF_Y, t);
        if (Math.abs(stairY - relFootY) <= 1.35) {
          return PAD_Y + stairY;
        }
      }
    }
    if (lx >= -56.2 && lx <= -11.8 && lz >= -12.2 && lz <= 18.2) {
      if (relFootY >= BUNKER_A_ROOF_Y - 1.15) {
        return PAD_Y + BUNKER_A_ROOF_Y;
      }
      return PAD_Y + BUNKER_FLOOR_Y;
    }

    // 2. Covered Concrete Blast Tunnel (lx in [-17.8, -13.2], lz in [-40, -12])
    if (lx >= -17.8 && lx <= -13.2 && lz >= -40.2 && lz <= -11.8) {
      return PAD_Y + BUNKER_FLOOR_Y;
    }

    // 3. Radar Pedestal Bunker ground floor (lx in [-19, -3], lz in [-56, -40])
    if (lx >= -19.0 && lx <= -3.0 && lz >= -56.0 && lz <= -40.0) {
      return PAD_Y + BUNKER_FLOOR_Y;
    }

    // 4. Astronomical Observatory: Ground Floor (0.14), Curving Staircase (0.14 -> 5.60), Upper Observation Gallery (5.60)
    const odx = lx - OBS_LX;
    const odz = lz - OBS_LZ;
    const oDist = Math.hypot(odx, odz);
    if (oDist <= OBS_R + 0.5) {
      let ang = Math.atan2(odz, odx);
      if (ang < 0) ang += Math.PI * 2;
      const stairStartAng = 2.52;
      const stairCutStartAng = (11 / 20) * Math.PI * 2; // 3.4558 rad
      const stairEndAng = (14 / 20) * Math.PI * 2;      // 4.3982 rad (flush with gallery segment 14!)
      // Curving staircase (r in [8.0, 11.85], ang in [2.46, 4.48]) — overlaps gallery threshold seamlessly at 4.3982!
      if (oDist >= 8.0 && oDist <= 11.85 && ang >= 2.46 && ang <= 4.48) {
        const t = THREE.MathUtils.clamp((ang - stairStartAng) / (stairEndAng - stairStartAng), 0, 1);
        const stairY = THREE.MathUtils.lerp(BUNKER_FLOOR_Y, OBS_GALLERY_Y, t);
        if (Math.abs(stairY - relFootY) <= 1.45) {
          return PAD_Y + stairY;
        }
      }
      // Upper circular gallery ring (r in [8.0, 11.85], solid everywhere outside stairwell cutout [3.4558, 4.38])
      if (
        oDist >= 8.0 &&
        oDist <= 11.85 &&
        !(ang >= stairCutStartAng && ang < stairEndAng - 0.03) &&
        relFootY >= OBS_GALLERY_Y - 1.35
      ) {
        return PAD_Y + OBS_GALLERY_Y;
      }
      return PAD_Y + BUNKER_FLOOR_Y;
    }

    // 5. Bunker Beta (lx in [16, 52], lz in [-48, -18])
    if (lx >= 15.8 && lx <= 52.2 && lz >= -48.2 && lz <= -17.8) {
      return PAD_Y + BUNKER_FLOOR_Y;
    }

    // 6. Bunker Gamma (lx in [34, 62], lz in [34, 54])
    if (lx >= 33.8 && lx <= 62.2 && lz >= 33.8 && lz <= 54.2) {
      return PAD_Y + BUNKER_FLOOR_Y;
    }

    // 7. South Gate Guardhouse (lx in [-17.6, -9.9], lz in [75.9, 83.6])
    if (lx >= -17.6 && lx <= -9.9 && lz >= 75.9 && lz <= 83.6) {
      return PAD_Y + BUNKER_FLOOR_Y;
    }

    // 7b. 4 Corner Guard Watchtowers: Foundation Pad (0.44) & Elevated Walkable Lookout Platform (8.70)
    for (const [wx, wz] of [
      [-90.5, -80.5],
      [90.5, -80.5],
      [90.5, 80.5],
      [-90.5, 80.5],
    ] as const) {
      if (Math.abs(lx - wx) <= 2.45 && Math.abs(lz - wz) <= 2.45) {
        if (relFootY >= WATCHTOWER_DECK_Y - 1.35) {
          return PAD_Y + WATCHTOWER_DECK_Y;
        }
        return PAD_Y + 0.44;
      }
    }

    // 8. Compound concrete aprons & roads
    if (
      (lx >= -6.2 && lx <= 6.2 && lz >= -37.0 && lz <= 89.0) ||
      (lx >= -92.0 && lx <= 92.0 && lz >= 19.8 && lz <= 27.2) ||
      (lx >= -11.0 && lx <= 55.0 && lz >= -27.0 && lz <= -5.0) ||
      (lx >= -49.5 && lx <= -42.5 && lz >= -45.0 && lz <= -11.0)
    ) {
      return PAD_Y + FLOOR_PAD_Y;
    }

    return null;
  };

  // =========================================================================
  // 12. Landmark Location Labels for Existing HUD Readout
  // =========================================================================
  const getLandmarkLabelAt = (x: number, y: number, z: number): string | null => {
    if (
      x < SCIENCE_BASE_CLEAR_MIN_X ||
      x > SCIENCE_BASE_CLEAR_MAX_X ||
      z < SCIENCE_BASE_CLEAR_MIN_Z ||
      z > SCIENCE_BASE_CLEAR_MAX_Z
    ) {
      return null;
    }
    const lx = x - CX;
    const lz = z - CZ;
    const relY = y - PAD_Y;

    if (
      Math.abs(lx - MASTER_TOWER_LX) <= 4.0 &&
      Math.abs(lz - MASTER_TOWER_LZ) <= 4.0 &&
      relY >= MASTER_TOWER_TOP_Y - 2.0
    ) {
      return 'Sector IX · Master Radio Tower Crown (78m)';
    }

    for (const [wx, wz, wtName] of [
      [-90.5, -80.5, 'NW Guard Watchtower'],
      [90.5, -80.5, 'NE Guard Watchtower'],
      [90.5, 80.5, 'SE Guard Watchtower'],
      [-90.5, 80.5, 'SW Guard Watchtower'],
    ] as const) {
      if (Math.abs(lx - wx) <= 3.6 && Math.abs(lz - wz) <= 3.6 && relY >= WATCHTOWER_DECK_Y - 1.0) {
        return `Sector IX · ${wtName}`;
      }
    }

    if (lx >= -56 && lx <= -12 && lz >= -12 && lz <= 18) {
      return relY >= BUNKER_A_ROOF_Y - 0.5
        ? 'Sector IX · Bunker Alpha Rooftop Deck'
        : 'Sector IX · Bunker Alpha (Command & Radar)';
    }
    if (lx >= -18 && lx <= -13 && lz >= -40 && lz <= -12) {
      return 'Sector IX · Armored Blast Corridor';
    }
    if (lx >= -19 && lx <= -3 && lz >= -56 && lz <= -40) {
      return 'Sector IX · Rotating Radar Tower';
    }
    if (Math.hypot(lx - OBS_LX, lz - OBS_LZ) <= OBS_R + 1.5) {
      return relY >= OBS_GALLERY_Y - 0.5
        ? 'Sector IX · Observatory Telescope Gallery'
        : 'Sector IX · Alt-Azimuth Telescope Observatory';
    }
    if (lx >= 16 && lx <= 52 && lz >= -48 && lz <= -18) {
      return 'Sector IX · Bunker Beta (High-Voltage Radio)';
    }
    if (lx >= 34 && lx <= 62 && lz >= 34 && lz <= 54) {
      return 'Sector IX · Bunker Gamma (Observation Pillbox)';
    }
    if (lx >= 16 && lx <= 88 && lz >= -78 && lz <= 2) {
      return 'Sector IX · Giant Radio Antenna Array';
    }
    if (lx >= -96 && lx <= 84 && lz >= 20 && lz <= 82) {
      return 'Sector IX · WW1 Tank Proving Field';
    }
    return 'Metropolis Proving Ground · Sector IX';
  };

  // =========================================================================
  // 13. Dynamic Shadow Volume Appenders (Rotating Radar Dish + Observatory Dome & Telescope)
  // =========================================================================
  const appendShadowOccluders: DynamicTrainOccluderAppender = (
    cone: ConeLightData,
    extrudeDist,
    bias,
    getBuffer,
    ptr
  ) => {
    if (!group.visible) return ptr;
    if (
      radarDishVisibleCached &&
      sphereIntersectsCone(
        radarDishWorldCenter.x,
        radarDishWorldCenter.y,
        radarDishWorldCenter.z,
        12.5,
        cone
      )
    ) {
      const buf = getBuffer(ptr + radarDishOccluderTemplate.maxOutputTriangles * 9);
      ptr = extrudePerspectiveIntoBuffer(
        radarDishOccluderTemplate,
        radarDishWorldMat,
        cone.origin,
        extrudeDist,
        bias,
        buf,
        ptr
      );
    }
    if (
      obsVisibleCached &&
      sphereIntersectsCone(obsWorldCenter.x, obsWorldCenter.y, obsWorldCenter.z, 15.5, cone)
    ) {
      const buf1 = getBuffer(ptr + obsDomeOccluderTemplate.maxOutputTriangles * 9);
      ptr = extrudePerspectiveIntoBuffer(
        obsDomeOccluderTemplate,
        obsDomeWorldMat,
        cone.origin,
        extrudeDist,
        bias,
        buf1,
        ptr
      );
      const buf2 = getBuffer(ptr + obsTubeOccluderTemplate.maxOutputTriangles * 9);
      ptr = extrudePerspectiveIntoBuffer(
        obsTubeOccluderTemplate,
        obsTubeWorldMat,
        cone.origin,
        extrudeDist,
        bias,
        buf2,
        ptr
      );
    }
    return ptr;
  };

  const appendDirectionalShadowOccluders: DynamicTrainDirectionalOccluderAppender = (
    lightDir,
    extrudeDist,
    bias,
    cameraPos,
    getBuffer,
    ptr
  ) => {
    if (!group.visible) return ptr;
    if (radarDishVisibleCached) {
      const dx = radarDishWorldCenter.x - cameraPos.x;
      const dz = radarDishWorldCenter.z - cameraPos.z;
      if (dx * dx + dz * dz <= MAX_SHADOW_DIST_SQ) {
        const buf = getBuffer(ptr + radarDishOccluderTemplate.maxOutputTriangles * 9);
        ptr = extrudeTemplateIntoBuffer(
          radarDishOccluderTemplate,
          radarDishWorldMat,
          lightDir,
          extrudeDist,
          bias,
          buf,
          ptr
        );
      }
    }
    if (obsVisibleCached) {
      const dx = obsWorldCenter.x - cameraPos.x;
      const dz = obsWorldCenter.z - cameraPos.z;
      if (dx * dx + dz * dz <= MAX_SHADOW_DIST_SQ) {
        const buf1 = getBuffer(ptr + obsDomeOccluderTemplate.maxOutputTriangles * 9);
        ptr = extrudeTemplateIntoBuffer(
          obsDomeOccluderTemplate,
          obsDomeWorldMat,
          lightDir,
          extrudeDist,
          bias,
          buf1,
          ptr
        );
        const buf2 = getBuffer(ptr + obsTubeOccluderTemplate.maxOutputTriangles * 9);
        ptr = extrudeTemplateIntoBuffer(
          obsTubeOccluderTemplate,
          obsTubeWorldMat,
          lightDir,
          extrudeDist,
          bias,
          buf2,
          ptr
        );
      }
    }
    return ptr;
  };

  const dispose = () => {
    for (let i = 0; i < ownedGeos.length; i++) ownedGeos[i].dispose();
    for (let i = 0; i < ownedMats.length; i++) ownedMats[i].dispose();
    for (let i = 0; i < ownedTexs.length; i++) ownedTexs[i].dispose();
  };

  return {
    group,
    shadowVolumeGroup,
    colliders,
    skyObstacles,
    lightAnchors,
    coneLights,
    surfaceOccluders,
    rainShelters,
    ladders,
    update,
    isNearRegion: () => nearRegionCached,
    hasVisibleDynamicCasters: () => radarDishVisibleCached || obsVisibleCached,
    getGroundHeightAt,
    getLandmarkLabelAt,
    isNearTelescopeSeat,
    slewTelescope,
    getTelescopeState,
    computeTelescopeSeatEyeWorld,
    computeTelescopeEyepieceWorld,
    computeTelescopeExitWorldPos,
    appendShadowOccluders,
    appendDirectionalShadowOccluders,
    dispose,
  };
}
