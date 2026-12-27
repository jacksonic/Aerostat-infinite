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
    keyIntensity: number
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
  const frontRise = smoothstep01(u / 0.24);
  const frontFall = 1.0 - smoothstep01((u - 0.34) / 0.30);
  const frontEnv = frontRise * (0.45 + 0.55 * frontFall);

  const mainRise = smoothstep01((u - 0.14) / 0.36);
  const mainFall = 1.0 - smoothstep01((u - 0.66) / 0.34);
  const mainEnv = mainRise * mainFall;

  const outerFall = 1.0 - smoothstep01((u - 0.78) / 0.22);

  // Broad iconic peak groupings + serrated ridged alpine crags
  const nx = wx * 0.00058;
  const nz = wz * 0.00058;
  const ridgePrimary = ridgedAlpineNoise(nx, nz, seed + 17);
  const ridgeSecondary = ridgedAlpineNoise(nx * 2.15 + 7.4, nz * 2.15 - 5.2, seed + 211);
  const broadMassif = valueNoise2D(nx * 0.68 - 3.1, nz * 0.68 + 4.9, seed + 409);

  // Sculpt dramatic peaks (950m..1680m inland) with C1-smooth onset at jagged rStart
  const toeSmooth = smoothstep01(dr / 85.0);
  const frontHeight = frontEnv * (220.0 + ridgePrimary * 520.0 + ridgeSecondary * 170.0);
  const mainHeight =
    mainEnv * (360.0 + Math.pow(ridgePrimary, 1.15) * 1020.0 + ridgeSecondary * 290.0 + broadMassif * 240.0);
  // Crisp rocky spur shoulders immediately behind the jagged mountain toe
  const spurRelief = smoothstep01(dr / 55.0) * (1.0 - smoothstep01((dr - 180.0) / 360.0)) * (16.0 + ridgeSecondary * 38.0);
  const baseSlope = (Math.min(dr * 0.38 * toeSmooth, 128.0) + spurRelief) * outerFall;

  let h = Math.max(frontHeight, mainHeight, baseSlope) * shoreTaper;

  // Guarantee a dramatic, continuous rocky cliff face crowning & wrapping the Silver Zephyr tunnel portal
  // and completely burying the 90m dark tunnel bore (roof at y = 10.0m, z = -7130..-7220)
  const dxRail = Math.abs(wx - WEST_RAIL_X);
  if (dxRail < 220.0 && wz <= WEST_RAIL_TUNNEL_PORTAL_Z + 4.0) {
    const portalLat = 1.0 - smoothstep01((dxRail - 48.0) / 172.0);
    const portalDepth = smoothstep01((WEST_RAIL_TUNNEL_PORTAL_Z + 0.8 - wz) / 8.0);
    const depthBeyond = Math.max(0, WEST_RAIL_TUNNEL_PORTAL_Z - wz);
    const minPortalCliff = portalLat * portalDepth * (24.0 + depthBeyond * 0.62);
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
varying vec3 vWorldPos;
varying vec3 vNormal;

void main() {
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPos.xyz;
  vNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const MOUNTAIN_FRAG = /* glsl */ `
uniform vec3 uMoonDir;
uniform vec3 uMoonTint;
uniform vec3 uSkyColor;
uniform vec3 uHemiSky;
uniform float uKeyIntensity;
uniform vec3 uCameraPos;

varying vec3 vWorldPos;
varying vec3 vNormal;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float fbm3(vec2 p) {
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
  // Purely smooth interpolated vertex normal (zero per-triangle flat-facet seams)
  vec3 smoothN = normalize(vNormal);

  float elev = vWorldPos.y;

  // Continuous world-space rocky strata & alpine snowline variation
  float detailA = fbm3(vWorldPos.xz * 0.0024);
  float detailB = fbm3(vWorldPos.xz * 0.011 + vec2(elev * 0.014, -elev * 0.009));
  float strata = sin(elev * 0.085 + detailA * 6.0) * 0.5 + 0.5;

  // Continuous procedural micro-normal perturbation in world space (100% seamless across triangles)
  float eps = 18.0;
  float hC = fbm3(vWorldPos.xz * 0.0065);
  float hX = fbm3((vWorldPos.xz + vec2(eps, 0.0)) * 0.0065);
  float hZ = fbm3((vWorldPos.xz + vec2(0.0, eps)) * 0.0065);
  vec2 microGrad = vec2(hX - hC, hZ - hC) * 1.45;
  vec3 N = normalize(smoothN + vec3(-microGrad.x, 0.0, -microGrad.y));

  float slopeUp = clamp(N.y, 0.0, 1.0);

  // Biome albedos calibrated for Metropolis nocturnal moonlight palette
  vec3 scrubDirtBase = mix(vec3(0.118, 0.108, 0.088), vec3(0.088, 0.098, 0.072), detailA);
  vec3 foothillCol = mix(vec3(0.065, 0.088, 0.102), vec3(0.105, 0.128, 0.145), detailB);
  float baseBlend = smoothstep(12.0, 72.0, elev + (detailB - 0.5) * 28.0);
  vec3 lowerCol = mix(scrubDirtBase, foothillCol, baseBlend);
  vec3 graniteDark = vec3(0.145, 0.172, 0.215);
  vec3 graniteLight = vec3(0.245, 0.285, 0.345);
  vec3 rockCol = mix(graniteDark, graniteLight, clamp(detailB * 0.65 + strata * 0.35, 0.0, 1.0));
  vec3 snowCol = mix(vec3(0.76, 0.84, 0.94), vec3(0.95, 0.97, 1.0), detailA * 0.6 + 0.4);

  // Transition wilderness earth/foothills -> granite rock (and expose crisp granite on steep low canyon walls)
  float rockMask = smoothstep(55.0, 210.0, elev + (detailA - 0.5) * 70.0);
  float steepCliffRock = smoothstep(0.84, 0.46, slopeUp) * smoothstep(1.5, 11.0, elev);
  vec3 albedo = mix(lowerCol, rockCol, max(rockMask, steepCliffRock * 0.92));

  // Snow cap accumulation above snowline, exposing dark granite ribs on sheer vertical cliffs
  float snowline = 310.0 + (detailA - 0.5) * 145.0 + (detailB - 0.5) * 55.0;
  float elevSnow = smoothstep(snowline - 65.0, snowline + 135.0, elev);
  // Higher summits hold wind-packed snow even on steeper faces
  float highSummitBoost = smoothstep(740.0, 1180.0, elev) * 0.30;
  float slopeSnow = smoothstep(0.28 - highSummitBoost, 0.68 - highSummitBoost * 0.5, slopeUp);
  float snowMask = clamp(elevSnow * slopeSnow, 0.0, 1.0);
  // Light snow dusting in alpine gullies just below the main snowline
  float gullyDust = smoothstep(snowline - 140.0, snowline + 25.0, elev) * smoothstep(0.65, 0.88, slopeUp) * 0.35;
  snowMask = clamp(max(snowMask, gullyDust), 0.0, 1.0);

  albedo = mix(albedo, snowCol, snowMask);

  // Moonlight directional key + hemisphere ambient + cool rim light
  vec3 L = normalize(uMoonDir);
  vec3 V = normalize(uCameraPos - vWorldPos);
  float ndl = max(dot(N, L), 0.0);
  // Soft wrap lighting across ridges & snowfields for silky smooth tonal transitions
  float rockWrap = max((dot(N, L) + 0.10) / 1.10, 0.0);
  float snowWrap = max((dot(N, L) + 0.24) / 1.24, 0.0);
  float diffuseTerm = mix(mix(ndl, rockWrap, 0.45), snowWrap, snowMask * 0.6);

  vec3 keyLit = uMoonTint * (diffuseTerm * uKeyIntensity * 0.78);
  vec3 rimDir = normalize(vec3(-L.x, 0.45, -L.z));
  float rimNdl = max(dot(N, rimDir), 0.0);
  vec3 rimLit = mix(uHemiSky, uMoonTint, 0.35) * (rimNdl * 0.22);
  vec3 hemiLit = mix(uSkyColor * 0.55, uHemiSky * 0.95, clamp(N.y * 0.5 + 0.5, 0.0, 1.0)) * 0.62;

  // Soft icy moonlight specular shimmer on moon-facing snow caps
  vec3 H = normalize(L + V);
  float spec = pow(max(dot(N, H), 0.0), 22.0) * snowMask * 0.28 * uKeyIntensity;

  vec3 lit = albedo * (hemiLit + keyLit + rimLit) + uMoonTint * spec;

  // Gentle distance- and altitude-dependent nocturnal atmospheric perspective:
  // Soft valley mist hugs the distant lower foothills while high snow peaks cut cleanly against the sky.
  float camDist = length(vWorldPos - uCameraPos);
  float farFactor = smoothstep(650.0, 6200.0, camDist);
  float valleyMist = (1.0 - smoothstep(10.0, 360.0, elev)) * 0.72 * farFactor;
  float upperAerial = farFactor * (0.20 - snowMask * 0.09);
  float hazeAmount = clamp(max(valleyMist, upperAerial), 0.0, 0.84);

  vec3 hazeColor = mix(uSkyColor, uHemiSky * 0.52 + uSkyColor * 0.48, 0.32);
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
  const portalFloorRingIdx = 8;
  const portalTopRingIdx = 9;
  const drOffsets: number[] = [
    -24, // 0: Underground skirt tucked cleanly beneath wilderness terrain (zero seam gap)
    0, // 1: Exact jagged mountain foot contour (matches wilderness height bit-for-bit)
    16, // 2
    34, // 3
    52, // 4
    72, // 5
    100, // 6
    124, // 7: Approach floor ring just south of the tunnel portal (z ≈ -7123.2)
    131.2, // 8: portalFloorRingIdx (r = 7131.2 -> z ≈ -7130.4, seated behind granite headwall face)
    134.2, // 9: portalTopRingIdx   (r = 7134.2 -> z ≈ -7133.4, seated deep inside 5.4m granite headwall)
    139.0, // 10: Lower brow slope rising cleanly behind the granite parapet
    148.0, // 11: Mid cliff slope over tunnel bore entrance
    166, // 12
    198, // 13
    245, // 14
    295, // 15
    345, // 16
    395, // 17
    425, // 18
    449, // 19: Ski Chalet shelf center
    472, // 20
    515, // 21
    585, // 22
    690, // 23
    940, // 24
    1280, // 25
    1680, // 26
    2120, // 27
    2580, // 28
    3060, // 29
    3550, // 30
    MOUNTAIN_DEPTH_M, // 31: Outer backslope skirt (4000m)
  ];

  // Build angular samples from just south of East shoreline (-0.032 rad) around North to just south of West shoreline (PI + 0.032 rad),
  // using ~70m (1 block) perimeter spacing to resolve jagged spurs & coves cleanly, plus extra fine resolution
  // around the Silver Zephyr tunnel canyon and the western Alpine Ski Chalet corridor.
  const railTheta = Math.atan2(-WEST_RAIL_TUNNEL_PORTAL_Z, WEST_RAIL_X);
  const railFineEast = 0.026; // +185m east of x = -105
  const railFineWest = 0.048; // -340m west of x = -105 (covers cableway & ski chalet shelf cleanly)
  const thetas: number[] = [];
  const startTheta = -0.032;
  const endTheta = Math.PI + 0.032;
  const coarseStep = (endTheta - startTheta) / 316;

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

  for (let ri = 0; ri < numR; ri++) {
    const drOff = drOffsets[ri];
    const isInnerSkirt = ri === 0;
    const isOuterSkirt = ri === numR - 1;
    // Follow jagged contour through the front range (dr <= 1200m), then relax smoothly along the far outer backslope
    const relaxT = smoothstep01((drOff - 1200.0) / (MOUNTAIN_DEPTH_M - 1200.0));
    for (let ai = 0; ai < numA; ai++) {
      const th = thetas[ai];
      const r = THREE.MathUtils.lerp(rayBoundR[ai], MOUNTAIN_START_RADIUS, relaxT) + drOff;
      const wx = r * Math.cos(th);
      const wz = -r * Math.sin(th);
      const dxRail = Math.abs(wx - WEST_RAIL_X);

      let wy: number;
      if (isInnerSkirt) {
        wy =
          wz >= SHORE_BLUFF_Z
            ? SEA_LEVEL_Y - 4.0
            : evalWildernessBaseHeightAt(seed, wx, wz) - 2.6;
      } else if (isOuterSkirt) {
        wy = -16.0;
      } else if (wz >= SHORE_BLUFF_Z) {
        // Shrink seamlessly below sea level right at/south of the coastal beach
        const seaT = smoothstep01((wz - SHORE_BLUFF_Z) / 65.0);
        wy = THREE.MathUtils.lerp(-0.35, SEA_LEVEL_Y - 3.5, seaT);
      } else {
        wy = getMountainHeightAt(seed, wx, wz);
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
        }
        // Tuck flat canyon floor & Sector 100 / Base Station gravel floor well below y = 0 so ballast/gravel never Z-fights
        const inCanyonFloor =
          wz > WEST_RAIL_TUNNEL_PORTAL_Z - 0.8 &&
          ((dxRail <= 24.0 && wy < 0.35) ||
            (wx >= -192.0 && wx <= -34.0 && wz > -7045.0 && wy < 0.35));
        if (inCanyonFloor) {
          wy = -1.4;
        }
      }

      const vIdx = (ri * numA + ai) * 3;
      positions[vIdx] = wx;
      positions[vIdx + 1] = wy;
      positions[vIdx + 2] = wz;
    }
  }

  // CCW outward (upward-facing) triangle winding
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

      // Alternate diagonal split slightly to reduce polar grid striping on diagonal ridges
      if ((ri + ai) % 2 === 0) {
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
  geo.setIndex(indices);
  geo.computeVertexNormals();

  // Gentle 2-pass Laplacian smoothing on vertex normals eliminates diagonal-split Mach banding
  // across coarse low-LOD rings while preserving crisp alpine silhouette geometry.
  const normAttr = geo.getAttribute('normal') as THREE.BufferAttribute;
  const srcNorm = new Float32Array(normAttr.array as Float32Array);
  const dstNorm = new Float32Array(srcNorm.length);
  for (let pass = 0; pass < 2; pass++) {
    const read = pass === 0 ? srcNorm : dstNorm;
    const write = pass === 0 ? dstNorm : srcNorm;
    for (let ri = 0; ri < numR; ri++) {
      for (let ai = 0; ai < numA; ai++) {
        const idx = (ri * numA + ai) * 3;
        if (ri === 0 || ri === numR - 1 || ai === 0 || ai === numA - 1) {
          write[idx] = read[idx];
          write[idx + 1] = read[idx + 1];
          write[idx + 2] = read[idx + 2];
          continue;
        }
        const iL = (ri * numA + (ai - 1)) * 3;
        const iR = (ri * numA + (ai + 1)) * 3;
        const iD = ((ri - 1) * numA + ai) * 3;
        const iU = ((ri + 1) * numA + ai) * 3;
        let nx = read[idx] * 0.52 + (read[iL] + read[iR] + read[iD] + read[iU]) * 0.12;
        let ny = read[idx + 1] * 0.52 + (read[iL + 1] + read[iR + 1] + read[iD + 1] + read[iU + 1]) * 0.12;
        let nz = read[idx + 2] * 0.52 + (read[iL + 2] + read[iR + 2] + read[iD + 2] + read[iU + 2]) * 0.12;
        const invLen = 1 / Math.max(1e-5, Math.hypot(nx, ny, nz));
        write[idx] = nx * invLen;
        write[idx + 1] = ny * invLen;
        write[idx + 2] = nz * invLen;
      }
    }
  }
  (normAttr.array as Float32Array).set(srcNorm);
  normAttr.needsUpdate = true;
  geo.computeBoundingSphere();

  const uMoonDir = { value: moonDirection.clone().normalize() };
  const uMoonTint = { value: new THREE.Color(0xcfe2ff) };
  const uSkyColor = { value: new THREE.Color(0x070b14) };
  const uHemiSky = { value: new THREE.Color(0x2a3b5c) };
  const uKeyIntensity = { value: 1.55 };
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
      uCameraPos,
    },
    fog: false,
    toneMapped: true,
    side: THREE.FrontSide,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.receiveShadow = false;
  mesh.castShadow = false;
  group.add(mesh);

  return {
    group,
    update: (visible, cameraPos, skyColor, moonTint, hemiSky, keyIntensity) => {
      group.visible = visible;
      if (!visible) return;
      uCameraPos.value.copy(cameraPos);
      uSkyColor.value.copy(skyColor);
      uMoonTint.value.copy(moonTint);
      uHemiSky.value.copy(hemiSky);
      uKeyIntensity.value = keyIntensity;
    },
    dispose: () => {
      geo.dispose();
      mat.dispose();
    },
  };
}
