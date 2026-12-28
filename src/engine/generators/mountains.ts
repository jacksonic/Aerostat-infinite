import * as THREE from 'three';
import {
  MOUNTAIN_DEPTH_M,
  MOUNTAIN_START_RADIUS,
  WEST_RAIL_TUNNEL_PORTAL_Z,
  evalWildernessBaseHeightAt,
  getMountainBoundaryRadiusM,
  getSignedMountainDistM,
} from './shared';
import { WEST_RAIL_X } from './westRailNetwork';
import { evalRiverMountainGorgeCarveMask } from './riverNetwork';

/**
 * Distant Snow-Capped Alpine Mountain Range ("Northern Cordillera")
 *
 * Encircles Metropolis 60 blocks past the 40-block country boundary
 * (MOUNTAIN_START_RADIUS = 100 * 70 = 7000 m from Union Station) around the
 * northern, northwestern, and northeastern horizons.
 *
 * - Always rendered as a frugal single-draw-call low-LOD terrain mesh (`fog: false`)
 *   with custom moonlit alpine rock/snow shading and gentle valley haze so the
 *   snow-capped summits stay dramatically readable from downtown, airships,
 *   waterfront, and country plains.
 * - Blends continuously out of the 10m rolling scrub/rocky-dirt/rock-formation
 *   foothill terrain at r = 7000 m.
 * - Shrinks smoothly down to sea level (`y <= -2.2 m`) near the East and West
 *   ocean shorelines (`z -> 55..105 m`).
 * - Carves a crisp alpine railway cutting along the Silver Zephyr corridor
 *   (`x = -105`) leading straight into the Mountain Tunnel Portal (`z = -7130`).
 */

export interface DistantMountainsSystem {
  group: THREE.Group;
  update: (
    visible: boolean,
    cameraPos: THREE.Vector3,
    skyColor: THREE.Color,
    moonTint: THREE.Color,
    hemiSky: THREE.Color,
    keyIntensity: number,
    hemiIntensity?: number,
    fogDensity?: number
  ) => void;
  dispose: () => void;
}

const SHORE_BLUFF_Z = 55.0;
const SHORE_TAPER_SPAN = 2250.0; // Mountains shrink smoothly to sea level over ~32 blocks approaching the shore
const SEA_LEVEL_Y = -2.2;

// Alpine Ski Chalet & Aerial Cable Car anchors (immediately west of Silver Line Mountain Station at x=-105, z=-7000)
export const SKI_CHALET_BASE_X = -158.0;
export const SKI_CHALET_BASE_Z = -7000.0;
export const SKI_CHALET_UPPER_X = -270.0;
export const SKI_CHALET_UPPER_Z = -7430.0;
export const SKI_CHALET_SHELF_X = -276.0;
export const SKI_CHALET_SHELF_Z = -7444.0;
const SKI_CHALET_SHELF_FLAT_R = 26.0;
const SKI_CHALET_SHELF_BLEND_R = 92.0;

function smoothstep01(t: number): number {
  const c = t <= 0 ? 0 : t >= 1 ? 1 : t;
  return c * c * (3 - 2 * c);
}

function hash2D(ix: number, iz: number, seed: number): number {
  let n = Math.imul(ix, 374761393) ^ Math.imul(iz, 668265263) ^ Math.imul(seed, 1442695041);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function valueNoise2D(x: number, z: number, seed: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);

  const a = hash2D(ix, iz, seed);
  const b = hash2D(ix + 1, iz, seed);
  const c = hash2D(ix, iz + 1, seed);
  const d = hash2D(ix + 1, iz + 1, seed);

  return (a + (b - a) * ux) + ((c + (d - c) * ux) - (a + (b - a) * ux)) * uz;
}

/** Ridged multifractal alpine noise in [0, 1] creating sharp arêtes, peaks, and glacial valleys. */
function ridgedAlpineNoise(x: number, z: number, seed: number): number {
  let sum = 0;
  let norm = 0;
  let amp = 0.56;
  let freq = 1.0;
  let weight = 1.0;

  for (let i = 0; i < 4; i++) {
    const n = valueNoise2D(x * freq + i * 19.3, z * freq - i * 13.7, seed + i * 97);
    let ridge = 1.0 - Math.abs(n * 2.0 - 1.0);
    ridge = ridge * ridge * weight;
    weight = Math.max(0.25, Math.min(1.0, ridge * 1.45));
    sum += ridge * amp;
    norm += amp;
    // Slight coordinate rotation per octave eliminates grid alignment
    const rx = x * 0.8 - z * 0.6;
    const rz = x * 0.6 + z * 0.8;
    x = rx;
    z = rz;
    freq *= 2.08;
    amp *= 0.48;
  }

  return sum / norm;
}

/**
 * Evaluates the shoreline taper factor [0, 1] — 0 at/south of the coastal bluff (`z >= 55`),
 * smoothly climbing to 1 over ~2250 m northward so the range shrinks gracefully to sea level
 * along both the East and West shorelines.
 */
function evalShorelineTaper(wz: number): number {
  const distNorth = SHORE_BLUFF_Z - wz;
  if (distNorth <= 0) return 0;
  const s = smoothstep01(distNorth / SHORE_TAPER_SPAN);
  return Math.pow(s, 1.32);
}

/**
 * Smooth railway canyon carving mask along the Silver Zephyr corridor (`x = -105`) leading
 * from Sector 100 (`z = -7035`) into the Northern Range Tunnel Portal (`z = -7130`):
 * - Funnels naturally from a wide station clearing (±20m) down to a snug rocky cutting
 *   hugging the West headwall shoulder (-8.4m) and clearing the East ejection apron (+11.0m),
 *   pinching into the East headwall shoulder (+8.4m) strictly north of the apron.
 * - Closes smoothly over the stone portal headwall across z = -7130.1 .. -7134.3 so the
 *   mountain rock wraps continuously over and around both portal shoulders with zero gap.
 */
function evalWestRailCanyonCarveMask(wx: number, wz: number): number {
  const signedSide = wx - WEST_RAIL_X;
  const dxRail = Math.abs(signedSide);
  if (dxRail >= 78.0 || wz <= WEST_RAIL_TUNNEL_PORTAL_Z - 17.0) return 1.0;

  const tPortal = smoothstep01((-7035.0 - wz) / 93.0);
  let flatHalfW: number;
  if (signedSide < 0) {
    // West flank hugs smoothly down to the 8.4m granite headwall shoulder
    flatHalfW = THREE.MathUtils.lerp(20.0, 8.4, tPortal);
  } else {
    // East flank clears the lit ejection apron (x in [-101.6, -95.2], z in [-7128.5, -7105.5])
    // and pinches smoothly behind the north end of the apron into the East headwall shoulder
    const portalPinch = smoothstep01((WEST_RAIL_TUNNEL_PORTAL_Z + 1.5 - wz) / 2.2);
    flatHalfW = THREE.MathUtils.lerp(20.0, 11.0, tPortal) - 2.6 * portalPinch;
  }

  const wallSpan = THREE.MathUtils.lerp(42.0, 22.0, tPortal);
  const latKeep = smoothstep01((dxRail - flatHalfW) / wallSpan);
  // Smooth 16m climb behind the portal face seats ring 9 (z ≈ -7133.4) directly into the 12.2..13.8m
  // granite parapet with zero sky gap, then sweeps smoothly upward into the towering cliff over the bore
  const northClose = smoothstep01((WEST_RAIL_TUNNEL_PORTAL_Z - 0.1 - wz) / 16.0);
  return Math.max(latKeep, northClose);
}

/**
 * Evaluates the pure alpine massif rise (meters) strictly above the wilderness foothill base
 * past the jagged mountain boundary (`getMountainBoundaryRadiusM`). Used both to build the
 * seamless mountain elevation and to determine steep cliff collision without blocking walkable
 * 10m wilderness foothills.
 */
export function getMountainCliffRiseAt(seed: number, wx: number, wz: number): number {
  const r = Math.hypot(wx, wz);
  if (r <= MOUNTAIN_START_RADIUS - 420.0) return 0;

  const shoreTaper = evalShorelineTaper(wz);
  if (shoreTaper <= 0) {
    return 0;
  }

  const rStart = getMountainBoundaryRadiusM(wx, wz);
  const dr = r - rStart;
  if (dr <= 0) return 0;

  const u = dr / MOUNTAIN_DEPTH_M;
  if (u >= 1.0) return 0;

  // Dual-tier alpine envelope: crisp front range rising smoothly out of foothills + towering inner cordillera
  // Both envelopes taper smoothly to 0 well before the outer mesh edge (u <= 0.85) so no vertical back-cliff cutoff ever appears.
  const frontRise = smoothstep01(u / 0.24);
  const frontFall = 1.0 - smoothstep01((u - 0.32) / 0.28);
  const frontEnv = frontRise * (0.45 + 0.55 * frontFall) * (1.0 - smoothstep01((u - 0.62) / 0.22));

  const mainRise = smoothstep01((u - 0.14) / 0.34);
  const mainFall = 1.0 - smoothstep01((u - 0.54) / 0.30);
  const mainEnv = mainRise * mainFall;

  const outerFall = 1.0 - smoothstep01((u - 0.64) / 0.20);

  // Broad iconic peak groupings + serrated ridged alpine crags
  const nx = wx * 0.00058;
  const nz = wz * 0.00058;
  const ridgePrimary = ridgedAlpineNoise(nx, nz, seed + 17);
  const ridgeSecondary = ridgedAlpineNoise(nx * 2.15 + 7.4, nz * 2.15 - 5.2, seed + 211);
  const broadMassif = valueNoise2D(nx * 0.68 - 3.1, nz * 0.68 + 4.9, seed + 409);

  // Sculpt dramatic peaks (950m..1680m inland) with C1-smooth onset at jagged rStart
  const toeSmooth = smoothstep01(dr / 95.0);
  const frontHeight = frontEnv * (220.0 + ridgePrimary * 520.0 + ridgeSecondary * 170.0);
  const mainHeight =
    mainEnv * (360.0 + Math.pow(ridgePrimary, 1.15) * 1020.0 + ridgeSecondary * 290.0 + broadMassif * 240.0);
  // Gentle rocky spur shoulders rising smoothly behind the jagged mountain toe (no abrupt shelf crease)
  const spurRelief =
    smoothstep01(dr / 140.0) * (1.0 - smoothstep01((dr - 220.0) / 380.0)) * (8.0 + ridgeSecondary * 22.0);
  const baseSlope = (Math.min(dr * 0.36 * toeSmooth, 124.0) + spurRelief) * outerFall;

  // Smooth polynomial maximum (zero-preserving at a=b=0) eliminates sharp horizontal creases where envelopes meet
  const smax = (a: number, b: number, k: number): number => {
    const hi = Math.max(a, b);
    const ke = Math.min(k, hi * 0.8);
    if (ke <= 1e-4) return hi;
    const d = Math.max(ke - Math.abs(a - b), 0.0) / ke;
    return hi + d * d * ke * 0.25;
  };
  let h = smax(smax(frontHeight, mainHeight, 52.0), baseSlope, 28.0) * shoreTaper;

  // Guarantee a dramatic, continuous rocky cliff face crowning & wrapping the Silver Zephyr tunnel portal
  // and completely burying the 90m dark tunnel bore (roof at y = 10.0m, z = -7130..-7220),
  // fading cleanly back into the natural alpine range beyond the bore so no artificial back-wall wedge forms.
  const dxRail = Math.abs(wx - WEST_RAIL_X);
  if (dxRail < 220.0 && wz <= WEST_RAIL_TUNNEL_PORTAL_Z + 4.0 && wz >= WEST_RAIL_TUNNEL_PORTAL_Z - 320.0) {
    const portalLat = 1.0 - smoothstep01((dxRail - 48.0) / 172.0);
    const portalDepth = smoothstep01((WEST_RAIL_TUNNEL_PORTAL_Z + 0.8 - wz) / 8.0);
    const depthBeyond = Math.max(0, WEST_RAIL_TUNNEL_PORTAL_Z - wz);
    const boreFadeOut = 1.0 - smoothstep01((depthBeyond - 110.0) / 190.0);
    const minPortalCliff =
      portalLat * portalDepth * boreFadeOut * (24.0 + Math.min(depthBeyond, 120.0) * 0.62);
    if (h < minPortalCliff) h = minPortalCliff;
  }

  // Carve the funneling alpine railway cutting along the Silver Zephyr corridor up to the tunnel mouth
  h *= evalWestRailCanyonCarveMask(wx, wz);

  // Carve dramatic rocky mountain gorges for the three alpine river tributary waterfalls
  h *= evalRiverMountainGorgeCarveMask(wx, wz);

  return h;
}

/**
 * Deterministic deck elevation (meters) for the Summit Ski Chalet & Upper Cable Car Station
 * perched on the alpine shoulder west-northwest of Silver Line Mountain Station.
 */
export function getSkiChaletTerraceY(seed: number): number {
  const rawH =
    evalWildernessBaseHeightAt(seed, SKI_CHALET_SHELF_X, SKI_CHALET_SHELF_Z) +
    getMountainCliffRiseAt(seed, SKI_CHALET_SHELF_X, SKI_CHALET_SHELF_Z);
  return Math.round(THREE.MathUtils.clamp(rawH, 195.0, 275.0) * 10) / 10;
}

/**
 * Deterministic alpine terrain elevation (meters) for the distant snow-capped mountain range.
 * - Blends continuously out of the wilderness foothill elevation (`evalWildernessBaseHeightAt`)
 *   along the jagged mountain foot contour (`getMountainBoundaryRadiusM`) with zero seam or step.
 * - Shrinks smoothly to sea level near the East/West shorelines (`wz -> 55..105`).
 * - Carves a funneling flat-floor railway canyon along the Silver Zephyr corridor (`x = -105`)
 *   up to `WEST_RAIL_TUNNEL_PORTAL_Z (-7130)`, then rises steeply over the tunnel arch.
 * - Sculpts a smooth alpine shelf plateau beneath the Summit Ski Chalet & Upper Cable Car Station.
 */
export function getMountainHeightAt(seed: number, wx: number, wz: number): number {
  if (getSignedMountainDistM(wx, wz) <= -30.0) return 0;

  const baseH = evalWildernessBaseHeightAt(seed, wx, wz);
  const cliffH = getMountainCliffRiseAt(seed, wx, wz);
  // Keep the Silver Zephyr railway cutting flat right up to the tunnel portal mouth
  // (cliffH already incorporates evalWestRailCanyonCarveMask; apply it once to baseH only)
  let totalH = baseH * evalWestRailCanyonCarveMask(wx, wz) + cliffH;

  // Keep the Cable Car Ground Station apron & lower launch corridor carved and slightly lowered
  // so swinging cable cars always clear the ground generously as they accelerate out of the station
  const cDx = SKI_CHALET_UPPER_X - SKI_CHALET_BASE_X;
  const cDz = SKI_CHALET_UPPER_Z - SKI_CHALET_BASE_Z;
  const cLen = Math.hypot(cDx, cDz);
  const cUx = cDx / cLen;
  const cUz = cDz / cLen;
  const cRx = -cUz;
  const cRz = cUx;
  const relX = wx - SKI_CHALET_BASE_X;
  const relZ = wz - SKI_CHALET_BASE_Z;
  const lineU = relX * cUx + relZ * cUz;
  const lineR = Math.abs(relX * cRx + relZ * cRz);
  if (lineU > -26.0 && lineU < 78.0 && lineR < 34.0) {
    const uMask =
      lineU < -14.0
        ? smoothstep01((-14.0 - lineU) / 12.0)
        : lineU > 38.0
          ? smoothstep01((lineU - 38.0) / 40.0)
          : 0.0;
    const rMask = smoothstep01((lineR - 14.0) / 20.0);
    const carveKeep = Math.max(uMask, rMask);
    totalH *= carveKeep;

    // Subtle graded valley depression (-0.95m) directly under the cable launch span (u in 8..44)
    if (lineU > 4.0 && lineU < 52.0 && lineR < 18.0) {
      const dipIn = smoothstep01((lineU - 4.0) / 8.0);
      const dipOut = 1.0 - smoothstep01((lineU - 36.0) / 16.0);
      const dipLat = 1.0 - smoothstep01((lineR - 9.0) / 9.0);
      totalH -= 0.95 * dipIn * dipOut * dipLat;
    }
  }

  // Smooth alpine shelf plateau directly beneath the Summit Ski Chalet & Upper Cable Car Station
  const shelfDist = Math.hypot(wx - SKI_CHALET_SHELF_X, wz - SKI_CHALET_SHELF_Z);
  if (shelfDist < SKI_CHALET_SHELF_BLEND_R) {
    const shelfT = 1.0 - smoothstep01((shelfDist - SKI_CHALET_SHELF_FLAT_R) / (SKI_CHALET_SHELF_BLEND_R - SKI_CHALET_SHELF_FLAT_R));
    const shelfTargetY = getSkiChaletTerraceY(seed) - 0.55;
    totalH = THREE.MathUtils.lerp(totalH, shelfTargetY, shelfT);
  }

  return totalH;
}

const MOUNTAIN_VERT = /* glsl */ `
attribute float aCliffRise;
varying vec3 vWorldPos;
varying vec3 vNormal;
varying float vCliffRise;

void main() {
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPos.xyz;
  vNormal = normalize(mat3(modelMatrix) * normal);
  vCliffRise = aCliffRise;
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const MOUNTAIN_FRAG = /* glsl */ `
uniform vec3 uMoonDir;
uniform vec3 uMoonTint;
uniform vec3 uSkyColor;
uniform vec3 uHemiSky;
uniform float uKeyIntensity;
uniform float uHemiIntensity;
uniform float uFogDensity;
uniform vec3 uCameraPos;

varying vec3 vWorldPos;
varying vec3 vNormal;
varying float vCliffRise;

vec2 hash22(vec2 p) {
  p = mod(p, 289.0);
  vec2 q = vec2(
    dot(p, vec2(127.1, 311.7)),
    dot(p, vec2(269.5, 183.3))
  );
  float a = fract(sin(q.x) * 43758.5453) * 6.2831853 + fract(sin(q.y) * 19134.1731) * 1.37;
  return vec2(cos(a), sin(a));
}

// C2-continuous quintic gradient (Perlin) noise in [0, 1]:
// Zero axis-aligned derivative grid lines and full precision even at ±11,000m world coords!
float noise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);

  float a = dot(hash22(i), f);
  float b = dot(hash22(i + vec2(1.0, 0.0)), f - vec2(1.0, 0.0));
  float c = dot(hash22(i + vec2(0.0, 1.0)), f - vec2(0.0, 1.0));
  float d = dot(hash22(i + vec2(1.0, 1.0)), f - vec2(1.0, 1.0));

  return 0.5 + 0.5 * mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm3(vec2 p) {
  // Initial irrational rotation prevents any residual world-X/Z alignment
  mat2 rot0 = mat2(0.866025, -0.5, 0.5, 0.866025);
  p = rot0 * p;
  float sum = 0.0;
  float amp = 0.55;
  mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
  for (int i = 0; i < 3; i++) {
    sum += amp * noise2(p);
    p = rot * p * 2.06 + vec2(17.3, -9.4);
    amp *= 0.48;
  }
  return sum;
}

void main() {
  // Smooth analytic heightfield normal (zero per-triangle facet or skirt-normal seams)
  vec3 smoothN = normalize(vNormal);

  float elev = vWorldPos.y;
  float cliffRise = max(vCliffRise, 0.0);
  float camDist = length(vWorldPos - uCameraPos);

  // Continuous world-space rocky strata, close-up scree grain & alpine snowline variation
  float detailA = fbm3(vWorldPos.xz * 0.0024);
  float detailB = fbm3(vWorldPos.xz * 0.011 + vec2(elev * 0.014, -elev * 0.009));
  float strata = sin(elev * 0.085 + detailA * 6.0) * 0.5 + 0.5;

  // Close-range procedural rock/gravel surface grain matching wilderness PBR texture scale
  // (fades cleanly out past 180m to eliminate any distant aliasing/shimmer)
  float nearDetailFade = 1.0 - smoothstep(45.0, 220.0, camDist);
  float detailMed = fbm3(vWorldPos.xz * 0.085);
  float detailFine = noise2(vWorldPos.xz * 0.42);
  float grainMod = 1.0 + nearDetailFade * ((detailMed - 0.5) * 0.30 + (detailFine - 0.5) * 0.18);

  // Continuous C2 gradient-noise micro-normal perturbation (zero square-grid derivative artifacts)
  float eps = 18.0;
  float hC = fbm3(vWorldPos.xz * 0.0065);
  float hX = fbm3((vWorldPos.xz + vec2(eps, 0.0)) * 0.0065);
  float hZ = fbm3((vWorldPos.xz + vec2(0.0, eps)) * 0.0065);
  vec2 microGrad = vec2(hX - hC, hZ - hC) * 0.95;
  // Subtle close-range rock relief bump matching wilderness bumpMap
  float nearEps = 1.4;
  float nC = fbm3(vWorldPos.xz * 0.14);
  float nX = fbm3((vWorldPos.xz + vec2(nearEps, 0.0)) * 0.14);
  float nZ = fbm3((vWorldPos.xz + vec2(0.0, nearEps)) * 0.14);
  vec2 nearGrad = vec2(nX - nC, nZ - nC) * (0.42 * nearDetailFade);
  vec3 N = normalize(smoothN + vec3(-(microGrad.x + nearGrad.x), 0.0, -(microGrad.y + nearGrad.y)));

  float slopeUp = clamp(N.y, 0.0, 1.0);

  // Biome albedos calibrated in linear space to match wildernessTerrainMat & canyon gravel floor
  // right at vCliffRise = 0 (regardless of 0..24m foothill elevation!), rising into cool granite & snow.
  vec3 canyonEarthBase = mix(vec3(0.188, 0.168, 0.134), vec3(0.156, 0.152, 0.136), detailA);
  vec3 foothillCol = mix(vec3(0.132, 0.150, 0.178), vec3(0.172, 0.194, 0.228), detailB);
  float baseBlend = smoothstep(2.0, 44.0, cliffRise + (detailB - 0.5) * 14.0);
  vec3 lowerCol = mix(canyonEarthBase, foothillCol, baseBlend);
  vec3 graniteDark = vec3(0.148, 0.172, 0.214);
  vec3 graniteLight = vec3(0.248, 0.285, 0.345);
  vec3 rockCol = mix(graniteDark, graniteLight, clamp(detailB * 0.65 + strata * 0.35, 0.0, 1.0));
  vec3 snowCol = mix(vec3(0.76, 0.84, 0.94), vec3(0.95, 0.97, 1.0), detailA * 0.6 + 0.4);

  // Transition ground earth/foothills -> granite rock (exposing granite cleanly on steep canyon cliffs above toe)
  float rockMask = smoothstep(48.0, 195.0, cliffRise + (detailA - 0.5) * 65.0);
  float steepCliffRock = smoothstep(0.80, 0.42, slopeUp) * smoothstep(5.0, 24.0, cliffRise);
  vec3 albedo = mix(lowerCol, rockCol, max(rockMask, steepCliffRock * 0.85)) * grainMod;

  // Snow cap accumulation above snowline with soft slope blending (prevents triangle-edge snow creasing)
  float snowline = 310.0 + (detailA - 0.5) * 145.0 + (detailB - 0.5) * 55.0;
  float elevSnow = smoothstep(snowline - 75.0, snowline + 145.0, elev);
  // Higher summits hold wind-packed snow even on steeper faces
  float highSummitBoost = smoothstep(740.0, 1180.0, elev) * 0.30;
  float slopeSnow = smoothstep(0.22 - highSummitBoost, 0.74 - highSummitBoost * 0.45, slopeUp);
  float snowMask = clamp(elevSnow * slopeSnow, 0.0, 1.0);
  // Light snow dusting in alpine gullies just below the main snowline
  float gullyDust = smoothstep(snowline - 140.0, snowline + 25.0, elev) * smoothstep(0.62, 0.88, slopeUp) * 0.32;
  snowMask = clamp(max(snowMask, gullyDust), 0.0, 1.0);

  albedo = mix(albedo, snowCol, snowMask);

  // Moonlight directional key + rim light + hemisphere + RoomEnvironment IBL ambient:
  // Matches Three.js MeshStandardMaterial PBR lighting (including scene.environmentIntensity = 0.20 IBL!)
  // so moon-shadowed canyon walls & foothills never collapse into pitch black and match adjacent terrain/masonry.
  float alpineLift = smoothstep(32.0, 250.0, cliffRise);
  vec3 L = normalize(uMoonDir);
  vec3 V = normalize(uCameraPos - vWorldPos);
  float ndl = max(dot(N, L), 0.0);
  float rockWrap = max((dot(N, L) + 0.14) / 1.14, 0.0);
  float snowWrap = max((dot(N, L) + 0.26) / 1.26, 0.0);
  float diffuseTerm = mix(mix(ndl, rockWrap, 0.25), mix(mix(ndl, rockWrap, 0.45), snowWrap, snowMask * 0.6), alpineLift);

  float keyGain = mix(0.33, 0.74, alpineLift);
  vec3 keyLit = uMoonTint * (diffuseTerm * uKeyIntensity * keyGain);

  vec3 rimDir = normalize(vec3(-L.x, 0.68, -L.z));
  float rimNdl = max(dot(N, rimDir), 0.0);
  float rimWrap = max((dot(N, rimDir) + 0.18) / 1.18, 0.0);
  float rimGain = mix(0.18, 0.26, alpineLift);
  vec3 rimLit = mix(uHemiSky, uMoonTint, 0.30) * (mix(rimNdl, rimWrap, 0.45) * rimGain);

  float hemiBlend = clamp(N.y * 0.5 + 0.5, 0.0, 1.0);
  vec3 hemiGroundCol = uSkyColor * 0.55;
  vec3 pbrHemi = mix(hemiGroundCol, uHemiSky, hemiBlend) * (uHemiIntensity * 1.05);
  vec3 alpineHemi = mix(hemiGroundCol, uHemiSky * 0.95, hemiBlend) * 0.56;
  vec3 hemiLit = mix(pbrHemi, alpineHemi, alpineLift);

  // Match Three.js RoomEnvironment studio IBL (environmentIntensity = 0.20) on PBR terrain & granite masonry
  vec3 iblAmbient = mix(vec3(0.20, 0.195, 0.19), vec3(0.08, 0.095, 0.125), alpineLift);

  // Soft icy moonlight specular shimmer on moon-facing snow caps
  vec3 H = normalize(L + V);
  float spec = pow(max(dot(N, H), 0.0), 22.0) * snowMask * 0.28 * uKeyIntensity;

  vec3 lit = albedo * (iblAmbient + hemiLit + keyLit + rimLit) + uMoonTint * spec;

  // Smooth nocturnal atmospheric perspective without creating a jet-black band between wilderness & peaks:
  // - Right at the toe (cliffRise <= 18m), blend gently with scene FogExp2 so the seam dissolves seamlessly.
  // - Above the toe, transition smoothly into soft nocturnal blue-slate valley mist capped below 0.56.
  float fogD = uFogDensity * camDist;
  float sceneFog = 1.0 - exp(-(fogD * fogD));
  float groundSeamWeight = (1.0 - smoothstep(2.0, 24.0, cliffRise)) * (1.0 - smoothstep(140.0, 340.0, camDist));
  float farFactor = smoothstep(380.0, 5600.0, camDist);
  float valleyMist = (1.0 - smoothstep(20.0, 320.0, cliffRise)) * 0.54 * farFactor;
  float upperAerial = farFactor * (0.20 - snowMask * 0.09);
  float distHaze = max(valleyMist, upperAerial);
  float hazeAmount = mix(distHaze, min(sceneFog, 0.78), groundSeamWeight);

  vec3 mistTint = mix(uSkyColor, uHemiSky * 0.45 + uSkyColor * 0.55, 0.36);
  vec3 hazeColor = mix(mistTint, uSkyColor, groundSeamWeight * 0.65);
  vec3 finalColor = mix(lit, hazeColor, hazeAmount);

  gl_FragColor = vec4(finalColor, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function createDistantMountainsSystem(
  seed: number,
  moonDirection: THREE.Vector3
): DistantMountainsSystem {
  const group = new THREE.Group();

  // Build radial offset rings measured from the jagged mountain boundary contour `rBound(theta)`:
  // tight spacing across the front foothill, bottom cableway trench & tunnel portal face,
  // widening smoothly across the towering alpine ridges out to the back slope.
  const portalFloorRingIdx = 11;
  const portalTopRingIdx = 12;
  const drOffsets: number[] = [
    -20, // 0: Underground skirt tucked cleanly beneath wilderness terrain (zero seam gap)
    0, // 1: Exact jagged mountain foot contour (matches wilderness height bit-for-bit)
    8, // 2: Tight foothill handoff ring eliminating chord height error at the seam
    20, // 3
    36, // 4
    54, // 5
    72, // 6
    88, // 7: Smooth canyon approach ring
    102, // 8
    114, // 9: Smooth canyon approach ring
    124, // 10: Approach floor ring just south of the tunnel portal (z ≈ -7123.2)
    131.2, // 11: portalFloorRingIdx (r = 7131.2 -> z ≈ -7130.4, seated behind granite headwall face)
    134.2, // 12: portalTopRingIdx   (r = 7134.2 -> z ≈ -7133.4, seated deep inside 5.4m granite headwall)
    139.0, // 13: Lower brow slope rising cleanly behind the granite parapet
    148.0, // 14: Mid cliff slope over tunnel bore entrance
    166, // 15
    198, // 16
    245, // 17
    295, // 18
    345, // 19
    395, // 20
    425, // 21
    449, // 22: Ski Chalet shelf center
    472, // 23
    515, // 24
    585, // 25
    690, // 26
    900, // 27
    1180, // 28
    1520, // 29
    1900, // 30
    2320, // 31
    2760, // 32
    3200, // 33
    3600, // 34
    3920, // 35: Backslope foot at y = 0 (zero sheer cliff cutoff!)
    MOUNTAIN_DEPTH_M + 350, // 36: Outer backslope skirt
  ];

  // Build angular samples from just south of East shoreline (-0.032 rad) around North to just south of West shoreline (PI + 0.032 rad),
  // using ~50m perimeter spacing to follow every jagged spur & cove cleanly, plus extra fine resolution
  // around the Silver Zephyr tunnel canyon and the western Alpine Ski Chalet corridor.
  const railTheta = Math.atan2(-WEST_RAIL_TUNNEL_PORTAL_Z, WEST_RAIL_X);
  const railFineEast = 0.026; // +185m east of x = -105
  const railFineWest = 0.048; // -340m west of x = -105 (covers cableway & ski chalet shelf cleanly)
  const thetas: number[] = [];
  const startTheta = -0.032;
  const endTheta = Math.PI + 0.032;
  const coarseStep = (endTheta - startTheta) / 440;

  for (let t = startTheta; t < railTheta - railFineEast - 1e-4; t += coarseStep) {
    thetas.push(t);
  }
  // Dense angular samples across the Silver Zephyr canyon, flanking rock cliffs, and western cable car / chalet shelf
  const fineOffsetsM = [
    -335, -285, -245, -210, -185, -165, -145, -125, -105, -82, -62, -46, -34, -24, -17, -12, -8.0,
    -4.0, 0, 4.0, 8.0, 10.8, 14.5, 20, 28, 38, 50, 66, 86, 112, 148, 185,
  ];
  for (let i = 0; i < fineOffsetsM.length; i++) {
    const dTheta = -fineOffsetsM[i] / Math.abs(WEST_RAIL_TUNNEL_PORTAL_Z);
    thetas.push(railTheta + dTheta);
  }
  for (let t = railTheta + railFineWest + coarseStep * 0.5; t <= endTheta + 1e-4; t += coarseStep) {
    thetas.push(Math.min(endTheta, t));
  }
  thetas.sort((a, b) => a - b);

  const numR = drOffsets.length;
  const numA = thetas.length;
  const positions = new Float32Array(numR * numA * 3);
  const normals = new Float32Array(numR * numA * 3);
  const cliffRises = new Float32Array(numR * numA);
  const indices: number[] = [];

  // Precompute jagged boundary radius per angular ray so rings align seamlessly with every rocky spur & cove
  const rayBoundR = new Float32Array(numA);
  for (let ai = 0; ai < numA; ai++) {
    const th = thetas[ai];
    rayBoundR[ai] = getMountainBoundaryRadiusM(
      MOUNTAIN_START_RADIUS * Math.cos(th),
      -MOUNTAIN_START_RADIUS * Math.sin(th)
    );
  }

  // Analytic central-difference normal scaled to local ring spacing:
  // - Guarantees 0° seam error between wilderness and mountain at dr = 0
  // - Avoids sub-vertex noise aliasing on coarse distant alpine rings!
  const sampleAnalyticNormal = (
    wx: number,
    wz: number,
    dxRail: number,
    ringStepM: number,
    out: Float32Array,
    vIdx: number
  ) => {
    const eps =
      dxRail < 90.0 && wz < -6940.0 && wz > -7260.0
        ? 3.0
        : THREE.MathUtils.clamp(ringStepM * 0.42, 5.5, 65.0);
    const hAt = (px: number, pz: number) =>
      Math.max(evalWildernessBaseHeightAt(seed, px, pz), getMountainHeightAt(seed, px, pz));
    const dYdX = (hAt(wx + eps, wz) - hAt(wx - eps, wz)) / (2 * eps);
    const dYdZ = (hAt(wx, wz + eps) - hAt(wx, wz - eps)) / (2 * eps);
    const invLen = 1 / Math.hypot(-dYdX, 1, -dYdZ);
    out[vIdx] = -dYdX * invLen;
    out[vIdx + 1] = invLen;
    out[vIdx + 2] = -dYdZ * invLen;
  };

  for (let ri = 0; ri < numR; ri++) {
    const drOff = drOffsets[ri];
    const isInnerSkirt = ri === 0;
    const isOuterSkirt = ri === numR - 1;
    const ringStepM =
      ri > 0 && ri < numR - 1
        ? 0.5 * (drOffsets[ri + 1] - drOffsets[ri - 1])
        : 12.0;
    // Follow jagged contour cleanly across the front foothills (dr <= 240m), then relax smoothly
    // back to a shear-free polar grid across the towering inner peaks (240m .. 2400m).
    const relaxT = smoothstep01((drOff - 240.0) / 2160.0);
    for (let ai = 0; ai < numA; ai++) {
      const th = thetas[ai];
      const r = THREE.MathUtils.lerp(rayBoundR[ai], MOUNTAIN_START_RADIUS, relaxT) + drOff;
      const wx = r * Math.cos(th);
      const wz = -r * Math.sin(th);
      const dxRail = Math.abs(wx - WEST_RAIL_X);
      const vSlot = ri * numA + ai;
      const vIdx = vSlot * 3;

      let wy: number;
      let cRise = 0;
      if (isInnerSkirt) {
        wy =
          wz >= SHORE_BLUFF_Z
            ? SEA_LEVEL_Y - 4.0
            : evalWildernessBaseHeightAt(seed, wx, wz) - 2.2;
        normals[vIdx] = 0;
        normals[vIdx + 1] = 1;
        normals[vIdx + 2] = 0;
      } else if (isOuterSkirt) {
        wy = -16.0;
        normals[vIdx] = 0;
        normals[vIdx + 1] = 1;
        normals[vIdx + 2] = 0;
      } else if (wz >= SHORE_BLUFF_Z) {
        // Shrink seamlessly below sea level right at/south of the coastal beach
        const seaT = smoothstep01((wz - SHORE_BLUFF_Z) / 65.0);
        wy = THREE.MathUtils.lerp(-0.35, SEA_LEVEL_Y - 3.5, seaT);
        normals[vIdx] = 0;
        normals[vIdx + 1] = 1;
        normals[vIdx + 2] = 0;
      } else {
        wy = getMountainHeightAt(seed, wx, wz);
        cRise = Math.max(0, getMountainCliffRiseAt(seed, wx, wz));
        // Seat the mountain slope directly inside the 12.2m..13.8m granite portal headwall & parapet
        // across |dx| <= 8.4 (zero sky gap above the portal, zero arch overhang), then blend smoothly
        // into the rising rocky canyon shoulders across |dx| = 8.4..15.0!
        if (ri === portalTopRingIdx && dxRail <= 15.0) {
          if (dxRail <= 8.4) {
            wy = THREE.MathUtils.clamp(wy, 12.4, 13.3);
          } else {
            const shoulderT = smoothstep01((dxRail - 8.4) / 6.6);
            const seatedTarget = THREE.MathUtils.lerp(13.0, Math.max(wy, 14.2), shoulderT);
            wy = THREE.MathUtils.lerp(seatedTarget, Math.max(wy, 12.6), shoulderT);
          }
          cRise = Math.max(cRise, wy);
          sampleAnalyticNormal(wx, wz - 2.5, dxRail, 6.0, normals, vIdx);
        } else {
          sampleAnalyticNormal(wx, wz, dxRail, ringStepM, normals, vIdx);
        }
        // Tuck flat canyon floor & Sector 100 / Base Station gravel floor well below y = 0 so ballast/gravel never Z-fights
        const inCanyonFloor =
          wz > WEST_RAIL_TUNNEL_PORTAL_Z - 0.8 &&
          ((dxRail <= 24.0 && wy < 0.35) ||
            (wx >= -192.0 && wx <= -34.0 && wz > -7045.0 && wy < 0.35));
        if (inCanyonFloor) {
          wy = -1.4;
          cRise = 0;
        }
      }

      positions[vIdx] = wx;
      positions[vIdx + 1] = wy;
      positions[vIdx + 2] = wz;
      cliffRises[vSlot] = cRise;
    }
  }

  // Copy ring 1's exact analytic normal onto buried inner skirt ring 0 so interpolation near dr = 0 is 100% smooth
  for (let ai = 0; ai < numA; ai++) {
    const src = (1 * numA + ai) * 3;
    const dst = ai * 3;
    normals[dst] = normals[src];
    normals[dst + 1] = normals[src + 1];
    normals[dst + 2] = normals[src + 2];
  }

  // Gentle 2-pass normal relaxation strictly on interior alpine rings (ri >= 3, excluding the tunnel cutout seam)
  // eliminates grid/Mach shading stripes on coarse snowy slopes while keeping ring 1's exact 0° wilderness seam normal!
  const smoothBuf = new Float32Array(normals.length);
  for (let pass = 0; pass < 2; pass++) {
    const read = pass === 0 ? normals : smoothBuf;
    const write = pass === 0 ? smoothBuf : normals;
    write.set(read);
    for (let ri = 3; ri < numR - 2; ri++) {
      for (let ai = 1; ai < numA - 1; ai++) {
        const idx = (ri * numA + ai) * 3;
        const wx = positions[idx];
        // Don't smear across the tunnel portal cutout gap
        if (
          (ri === portalFloorRingIdx || ri === portalTopRingIdx) &&
          Math.abs(wx - WEST_RAIL_X) <= 16.0
        ) {
          continue;
        }
        const iL = (ri * numA + (ai - 1)) * 3;
        const iR = (ri * numA + (ai + 1)) * 3;
        const iD = ((ri - 1) * numA + ai) * 3;
        const iU = ((ri + 1) * numA + ai) * 3;
        const nx = read[idx] * 0.48 + (read[iL] + read[iR] + read[iD] + read[iU]) * 0.13;
        const ny = read[idx + 1] * 0.48 + (read[iL + 1] + read[iR + 1] + read[iD + 1] + read[iU + 1]) * 0.13;
        const nz = read[idx + 2] * 0.48 + (read[iL + 2] + read[iR + 2] + read[iD + 2] + read[iU + 2]) * 0.13;
        const invLen = 1 / Math.max(1e-5, Math.hypot(nx, ny, nz));
        write[idx] = nx * invLen;
        write[idx + 1] = ny * invLen;
        write[idx + 2] = nz * invLen;
      }
    }
  }

  // CCW outward (upward-facing) triangle winding using shorter-3D-diagonal quad triangulation
  // (eliminates long diagonal ridge-cutting creases on curved/jagged slopes!)
  for (let ri = 0; ri < numR - 1; ri++) {
    for (let ai = 0; ai < numA - 1; ai++) {
      // Leave the arched stone tunnel mouth open (strictly inside the ±8.4m granite portal headwall!)
      if (ri === portalFloorRingIdx) {
        const xA = positions[(portalTopRingIdx * numA + ai) * 3];
        const xB = positions[(portalTopRingIdx * numA + (ai + 1)) * 3];
        if (Math.abs(xA - WEST_RAIL_X) <= 8.2 && Math.abs(xB - WEST_RAIL_X) <= 8.2) {
          continue;
        }
      }

      const i00 = ri * numA + ai;
      const i10 = (ri + 1) * numA + ai;
      const i01 = ri * numA + (ai + 1);
      const i11 = (ri + 1) * numA + (ai + 1);

      const d00_11 =
        (positions[i00 * 3] - positions[i11 * 3]) ** 2 +
        (positions[i00 * 3 + 1] - positions[i11 * 3 + 1]) ** 2 +
        (positions[i00 * 3 + 2] - positions[i11 * 3 + 2]) ** 2;
      const d10_01 =
        (positions[i10 * 3] - positions[i01 * 3]) ** 2 +
        (positions[i10 * 3 + 1] - positions[i01 * 3 + 1]) ** 2 +
        (positions[i10 * 3 + 2] - positions[i01 * 3 + 2]) ** 2;

      if (d00_11 <= d10_01) {
        indices.push(i00, i10, i11);
        indices.push(i00, i11, i01);
      } else {
        indices.push(i00, i10, i01);
        indices.push(i10, i11, i01);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('aCliffRise', new THREE.BufferAttribute(cliffRises, 1));
  geo.setIndex(indices);
  geo.computeBoundingSphere();

  const uMoonDir = { value: moonDirection.clone().normalize() };
  const uMoonTint = { value: new THREE.Color(0xcfe2ff) };
  const uSkyColor = { value: new THREE.Color(0x070b14) };
  const uHemiSky = { value: new THREE.Color(0x2a3b5c) };
  const uKeyIntensity = { value: 1.55 };
  const uHemiIntensity = { value: 0.25 };
  const uFogDensity = { value: 0.0102 };
  const uCameraPos = { value: new THREE.Vector3() };

  const mat = new THREE.ShaderMaterial({
    vertexShader: MOUNTAIN_VERT,
    fragmentShader: MOUNTAIN_FRAG,
    uniforms: {
      uMoonDir,
      uMoonTint,
      uSkyColor,
      uHemiSky,
      uKeyIntensity,
      uHemiIntensity,
      uFogDensity,
      uCameraPos,
    },
    fog: false,
    toneMapped: true,
    side: THREE.FrontSide,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.receiveShadow = false;
  mesh.castShadow = false;
  group.add(mesh);

  return {
    group,
    update: (
      visible,
      cameraPos,
      skyColor,
      moonTint,
      hemiSky,
      keyIntensity,
      hemiIntensity = 0.25,
      fogDensity = 0.0102
    ) => {
      group.visible = visible;
      if (!visible) return;
      uCameraPos.value.copy(cameraPos);
      uSkyColor.value.copy(skyColor);
      uMoonTint.value.copy(moonTint);
      uHemiSky.value.copy(hemiSky);
      uKeyIntensity.value = keyIntensity;
      uHemiIntensity.value = hemiIntensity;
      uFogDensity.value = fogDensity;
    },
    dispose: () => {
      geo.dispose();
      mat.dispose();
    },
  };
}
