import * as THREE from 'three';
import { RainShelterBox, RainSpoutPoint, TrafficVehicleObstacle, WeatherMode } from '../types/world';

export type { RainShelterBox };

export interface RainShelterObb {
  center: THREE.Vector3;
  right: THREE.Vector3;
  up: THREE.Vector3;
  forward: THREE.Vector3;
  halfExtents: THREE.Vector3;
}

export interface RainUpdateParams {
  dt: number;
  elapsed: number;
  camera: THREE.Camera;
  playerPos: THREE.Vector3;
  drawingBufferHeight: number;
  weatherMode: WeatherMode;
  rainIntensity: number;
  openAirFactor: number;
  fogColor: THREE.Color;
  fogDensity: number;
  groundFloorY: number;
  shelterBoxes: readonly RainShelterBox[];
  vehicleShelterObb: RainShelterObb | null;
  vehicleShelterObb2?: RainShelterObb | null;
  vehicles: readonly TrafficVehicleObstacle[];
  getGroundY: (x: number, z: number) => number;
  candidateSpouts: readonly RainSpoutPoint[];
}

export interface RainSystem {
  group: THREE.Group;
  update: (params: RainUpdateParams) => void;
  resetEffects: () => void;
  dispose: () => void;
}

// Core texture-driven rain constants (adapted from fromtheghost/rain-demo)
const MAX_RAIN_COUNT = 34000;
const MAX_SHELTER_BOXES = 16;
const RAIN_RADIUS = 22.0;
const RAIN_HEIGHT = 18.0;
const BASE_RAIN_SIZE = 7.4;
const MIN_ANGLE_SIZE_SCALE = 0.7;
const MIN_ANGLE_UV_SQUASH = 0.05;

// Vehicle rear tire & bumper runoff spray constants
const MAX_VEHICLE_PARTICLES = 1800;
const VEHICLE_RUNOFF_RADIUS = 56.0;
const VEHICLE_RUNOFF_RADIUS_SQ = VEHICLE_RUNOFF_RADIUS * VEHICLE_RUNOFF_RADIUS;

// Building, porch & overhang corner runoff stream + splash constants
const MAX_ACTIVE_SPOUTS = 56;
const SPOUT_ACTIVE_RADIUS = 44.0;
const SPOUT_ACTIVE_RADIUS_SQ = SPOUT_ACTIVE_RADIUS * SPOUT_ACTIVE_RADIUS;
const PARTICLES_PER_SPOUT = 28;
const MAX_SPOUT_PARTICLES = MAX_ACTIVE_SPOUTS * PARTICLES_PER_SPOUT;

/**
 * Generates a procedural CanvasTexture matching fromtheghost/rain-demo's rainDrop.png:
 * a soft, vertically tapered translucent streak centered at u = 0.5 so horizontal UV squash
 * turns vertical streaks into droplets when looking steeply upward or downward.
 */
function createRainDropTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const img = ctx.createImageData(size, size);
    const data = img.data;
    const half = size * 0.5;
    for (let y = 0; y < size; y++) {
      const v = y / (size - 1);
      // Smooth vertical envelope matching rainDrop.png (peaks near center, fades cleanly by top/bottom)
      const dv = Math.abs(v - 0.5) * 2.0; // 0 at center, 1 at top/bottom
      const vMask = Math.max(0, 1.0 - dv / 0.74);
      const vSmooth = vMask * vMask * (3.0 - 2.0 * vMask);
      if (vSmooth <= 0.001) continue;
      for (let x = 0; x < size; x++) {
        const dx = Math.abs(x + 0.5 - half);
        // Narrow soft core (~2.8px half-width at 256px) matching 512px reference (~5.5px half-width)
        const uNorm = dx / 3.2;
        if (uNorm >= 1.0) continue;
        const uSmooth = (1.0 - uNorm * uNorm);
        const alpha = Math.min(255, Math.round(uSmooth * uSmooth * vSmooth * 165));
        const idx = (y * size + x) * 4;
        data[idx] = 255;
        data[idx + 1] = 255;
        data[idx + 2] = 255;
        data[idx + 3] = alpha;
      }
    }
    ctx.putImageData(img, 0, 0);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

const RAIN_VERT = /* glsl */ `
attribute float aSpeed;
attribute float aPhase;

uniform float uTime;
uniform float uSize;
uniform float uPointScale;
uniform float uOverallSpeed;
uniform float uHeight;
uniform float uRadius;
uniform vec2 uWindXZ;
uniform vec3 uOrigin;
uniform vec2 uOriginModXZ;
uniform float uOriginModY;
uniform float uGroundFloorY;
uniform int uShelterCount;
uniform vec3 uShelterRelMin[${MAX_SHELTER_BOXES}];
uniform vec3 uShelterRelMax[${MAX_SHELTER_BOXES}];
uniform float uHasVehicleShelter;
uniform vec3 uVehicleShelterRelCenter;
uniform vec3 uVehicleShelterRight;
uniform vec3 uVehicleShelterUp;
uniform vec3 uVehicleShelterFwd;
uniform vec3 uVehicleShelterHalf;
uniform float uHasVehicleShelter2;
uniform vec3 uVehicleShelter2RelCenter;
uniform vec3 uVehicleShelter2Right;
uniform vec3 uVehicleShelter2Up;
uniform vec3 uVehicleShelter2Fwd;
uniform vec3 uVehicleShelter2Half;
uniform float uFogDensity;

varying float vAlpha;

void main() {
  float span = uRadius * 2.0;
  float wrappedY = mod(position.y - uOriginModY - uTime * uOverallSpeed * aSpeed, uHeight);
  float fallDist = uHeight - wrappedY;
  vec2 relXZ = mod(position.xz - uOriginModXZ + uWindXZ * fallDist + uRadius, span) - uRadius;

  vec3 offsetPos = vec3(
    relXZ.x,
    wrappedY - 3.6,
    relXZ.y
  );

  vec3 worldPos = uOrigin + offsetPos;

  // Clip below street / floor level
  float groundFade = smoothstep(uGroundFloorY - 0.15, uGroundFloorY + 0.55, worldPos.y);

  // Exclude raindrops falling inside nearby roofed structures (Empire State lower floors, churches,
  // Crystal Palace Botanical Gardens, Union Station, hotels, rail workshops, canopies, porches, Titanic)
  float shelterMask = 1.0;
  for (int i = 0; i < ${MAX_SHELTER_BOXES}; i++) {
    if (i >= uShelterCount) break;
    vec3 insideMin = step(uShelterRelMin[i], offsetPos);
    vec3 insideMax = step(offsetPos, uShelterRelMax[i]);
    float inside = insideMin.x * insideMin.y * insideMin.z * insideMax.x * insideMax.y * insideMax.z;
    shelterMask *= (1.0 - inside);
  }

  // Exclude raindrops falling inside the oriented cabin volume(s) of a vehicle the player is riding
  if (uHasVehicleShelter > 0.5) {
    vec3 relVeh = offsetPos - uVehicleShelterRelCenter;
    vec3 localVeh = vec3(
      dot(relVeh, uVehicleShelterRight),
      dot(relVeh, uVehicleShelterUp),
      dot(relVeh, uVehicleShelterFwd)
    );
    vec3 insideVeh = step(abs(localVeh), uVehicleShelterHalf);
    shelterMask *= (1.0 - insideVeh.x * insideVeh.y * insideVeh.z);
  }
  if (uHasVehicleShelter2 > 0.5) {
    vec3 relVeh2 = offsetPos - uVehicleShelter2RelCenter;
    vec3 localVeh2 = vec3(
      dot(relVeh2, uVehicleShelter2Right),
      dot(relVeh2, uVehicleShelter2Up),
      dot(relVeh2, uVehicleShelter2Fwd)
    );
    vec3 insideVeh2 = step(abs(localVeh2), uVehicleShelter2Half);
    shelterMask *= (1.0 - insideVeh2.x * insideVeh2.y * insideVeh2.z);
  }

  float radialDist = length(relXZ);
  float edgeFade = 1.0 - smoothstep(uRadius * 0.68, uRadius, radialDist);

  vec4 mvPosition = modelViewMatrix * vec4(offsetPos, 1.0);
  float camDist = max(1.0, -mvPosition.z);
  float fogFade = exp(-uFogDensity * uFogDensity * camDist * camDist * 0.85);
  float nearFade = smoothstep(0.28, 0.95, camDist);

  float shimmer = 0.72 + 0.28 * sin(uTime * 11.0 + aPhase * 62.8318);
  vAlpha = groundFade * shelterMask * edgeFade * fogFade * nearFade * shimmer;

  if (vAlpha <= 0.004) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    return;
  }

  gl_Position = projectionMatrix * mvPosition;
  gl_PointSize = clamp(uSize * uPointScale / camDist, 1.25, 96.0);
}
`;

const RAIN_FRAG = /* glsl */ `
uniform sampler2D uTexture;
uniform vec3 uColor;
uniform float uOpacity;
uniform float uUvSquash;

varying float vAlpha;

void main() {
  if (vAlpha <= 0.004) discard;
  vec2 uv = gl_PointCoord;
  // Horizontally squash UVs around center to avoid long line look when looking up/down
  uv.x = 0.5 + (uv.x - 0.5) * uUvSquash;

  vec4 tex = texture2D(uTexture, uv);
  float alpha = tex.a * uOpacity * vAlpha;
  if (alpha <= 0.004) discard;

  gl_FragColor = vec4(uColor, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

// Vehicle rear runoff spray shader
const VEHICLE_SPRAY_VERT = /* glsl */ `
attribute float aSize;
attribute float aAlpha;
attribute float aKind;

uniform float uPointScale;
uniform float uFogDensity;

varying float vAlpha;
varying float vKind;
varying float vFogFactor;

void main() {
  vAlpha = aAlpha;
  vKind = aKind;
  if (aAlpha <= 0.004 || aSize <= 0.001) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    vFogFactor = 1.0;
    return;
  }
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  float dist = max(0.5, -mvPosition.z);
  vFogFactor = 1.0 - exp(-uFogDensity * uFogDensity * dist * dist);
  gl_Position = projectionMatrix * mvPosition;
  gl_PointSize = clamp((aSize * uPointScale) / dist, 1.5, 64.0);
}
`;

const VEHICLE_SPRAY_FRAG = /* glsl */ `
uniform vec3 uFogColor;
uniform float uRainIntensity;

varying float vAlpha;
varying float vKind;
varying float vFogFactor;

void main() {
  if (vAlpha <= 0.004) discard;
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(p, p);
  if (r2 >= 1.0) discard;

  float r = sqrt(r2);
  // Kind 0 = soft misty wake puff, Kind 1 = crisp water droplet kicked off rear tire
  float softMist = pow(1.0 - r2, 1.85) * 0.52;
  float crispDrop = smoothstep(1.0, 0.25, r) * 0.85;
  float shape = mix(softMist, crispDrop, vKind);

  vec3 mistCol = vec3(0.52, 0.58, 0.66);
  vec3 dropCol = vec3(0.76, 0.83, 0.92);
  vec3 baseCol = mix(mistCol, dropCol, vKind);
  vec3 finalCol = mix(baseCol, uFogColor, clamp(vFogFactor * 0.85, 0.0, 1.0));

  float alpha = shape * vAlpha * uRainIntensity * (1.0 - vFogFactor * 0.65);
  if (alpha <= 0.004) discard;

  gl_FragColor = vec4(finalCol, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

// Building / porch / overhang corner running stream shader (crossed curved vertical ribbons)
const STREAM_VERT = /* glsl */ `
attribute vec3 aSpoutTop;
attribute vec4 aSpoutParams; // x = dropHeight, y = outX, z = outZ, w = seed

uniform float uTime;
uniform float uRainIntensity;
uniform vec3 uPlayerPos;
uniform float uFogDensity;

varying vec2 vUv;
varying float vDropH;
varying float vSeed;
varying float vDistFade;
varying float vFogFactor;

void main() {
  // Base geometry: position.x = lateral strip offset (-0.5..0.5), position.y = normalized fall t (0=top, 1=bottom), position.z = cross-plane depth offset (-0.5..0.5)
  float t = clamp(position.y, 0.0, 1.0);
  float dropH = max(0.3, aSpoutParams.x);
  vec2 outDir = aSpoutParams.yz;
  float seed = aSpoutParams.w;

  // Parabolic runoff trajectory arcing out from the corner lip as gravity accelerates the stream
  float horizReach = (0.14 + 0.16 * min(dropH * 0.12, 1.0)) * sqrt(t) + 0.05 * t * t;
  // Subtle organic wind sway along the falling stream
  float sway = sin(uTime * 5.8 + seed * 19.3 - t * 8.5) * 0.022 * t * (0.7 + 0.5 * uRainIntensity);
  vec2 perpDir = vec2(-outDir.y, outDir.x);

  vec3 center = vec3(
    aSpoutTop.x + outDir.x * horizReach + perpDir.x * sway,
    aSpoutTop.y - dropH * t,
    aSpoutTop.z + outDir.y * horizReach + perpDir.y * sway
  );

  // Stream narrows slightly as water accelerates, then fans gently right near ground impact
  float widthProfile = mix(0.068, 0.044, smoothstep(0.0, 0.45, t)) + smoothstep(0.84, 1.0, t) * 0.045;
  widthProfile *= (0.78 + 0.36 * uRainIntensity);

  vec3 worldPos = center + vec3(position.x * widthProfile, 0.0, position.z * widthProfile);

  vec2 dPlayer = center.xz - uPlayerPos.xz;
  float pDist = length(dPlayer);
  vDistFade = 1.0 - smoothstep(32.0, 44.0, pDist);

  vec4 mvPosition = modelViewMatrix * vec4(worldPos, 1.0);
  float camDist = max(0.5, -mvPosition.z);
  vFogFactor = 1.0 - exp(-uFogDensity * uFogDensity * camDist * camDist);

  vUv = uv;
  vDropH = dropH;
  vSeed = seed;

  gl_Position = projectionMatrix * mvPosition;
}
`;

const STREAM_FRAG = /* glsl */ `
uniform float uTime;
uniform float uRainIntensity;
uniform vec3 uFogColor;

varying vec2 vUv;
varying float vDropH;
varying float vSeed;
varying float vDistFade;
varying float vFogFactor;

void main() {
  if (vDistFade <= 0.004) discard;

  // Cross-section core intensity (brightest along center of rivulet, soft edges)
  float crossDist = abs(vUv.x - 0.5) * 2.0;
  float core = pow(max(0.0, 1.0 - crossDist), 1.45);

  // Fast downward scrolling glistening water pulses & beaded breakup on tall drops
  float flowCoordA = vUv.y * max(2.2, vDropH * 0.55) - uTime * (4.6 + 1.8 * uRainIntensity) + vSeed * 17.0;
  float flowCoordB = vUv.y * max(4.0, vDropH * 1.15) - uTime * (6.8 + 2.2 * uRainIntensity) - vSeed * 11.0;
  float streakA = 0.55 + 0.45 * sin(flowCoordA * 6.28318);
  float streakB = 0.50 + 0.50 * sin(flowCoordB * 6.28318 + sin(flowCoordA * 3.14159));
  float rivulet = mix(0.42, 1.0, streakA * 0.6 + streakB * 0.4);

  // Smooth entry at roof/porch lip and subtle dispersion right at impact splash
  float topFade = smoothstep(0.0, 0.05, vUv.y);
  float bottomFade = 1.0 - smoothstep(0.95, 1.0, vUv.y) * 0.25;

  vec3 waterCol = mix(vec3(0.52, 0.62, 0.74), vec3(0.86, 0.92, 1.0), core * streakB);
  vec3 finalCol = mix(waterCol, uFogColor, clamp(vFogFactor * 0.85, 0.0, 1.0));

  float alpha = core * rivulet * topFade * bottomFade * (0.48 + 0.28 * uRainIntensity) * vDistFade * (1.0 - vFogFactor * 0.7);
  if (alpha <= 0.005) discard;

  gl_FragColor = vec4(finalCol, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

// Ground splash ripple & foam disc shader at the bottom of each corner stream
const SPLASH_RING_VERT = /* glsl */ `
attribute vec4 aImpactPos; // xyz = ground impact pos, w = seed

uniform vec3 uPlayerPos;
uniform float uRainIntensity;
uniform float uFogDensity;

varying vec2 vUv;
varying float vSeed;
varying float vDistFade;
varying float vFogFactor;

void main() {
  float scale = 0.85 + 0.42 * uRainIntensity;
  vec3 worldPos = aImpactPos.xyz + vec3(position.x * scale, 0.0, position.z * scale);

  vec2 dPlayer = aImpactPos.xz - uPlayerPos.xz;
  vDistFade = 1.0 - smoothstep(32.0, 44.0, length(dPlayer));

  vec4 mvPosition = modelViewMatrix * vec4(worldPos, 1.0);
  float camDist = max(0.5, -mvPosition.z);
  vFogFactor = 1.0 - exp(-uFogDensity * uFogDensity * camDist * camDist);

  vUv = uv;
  vSeed = aImpactPos.w;
  gl_Position = projectionMatrix * mvPosition;
}
`;

const SPLASH_RING_FRAG = /* glsl */ `
uniform float uTime;
uniform float uRainIntensity;
uniform vec3 uFogColor;

varying vec2 vUv;
varying float vSeed;
varying float vDistFade;
varying float vFogFactor;

void main() {
  if (vDistFade <= 0.004) discard;
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r >= 1.0) discard;

  // Dual overlapping expanding concentric impact ripples
  float phaseA = fract(uTime * 2.4 + vSeed * 3.7);
  float phaseB = fract(uTime * 2.4 + vSeed * 3.7 + 0.5);
  float ringA = exp(-pow((r - phaseA * 0.92) * 14.0, 2.0)) * (1.0 - phaseA);
  float ringB = exp(-pow((r - phaseB * 0.92) * 14.0, 2.0)) * (1.0 - phaseB);

  // Bubbling splash crown right at impact center
  float pulse = 0.78 + 0.22 * sin(uTime * 19.0 + vSeed * 25.0);
  float crown = exp(-r * 6.5) * 0.72 * pulse;
  float wetSheen = smoothstep(1.0, 0.15, r) * 0.16;

  float intensity = clamp(crown + (ringA + ringB) * 0.62 + wetSheen, 0.0, 1.0);
  vec3 col = mix(vec3(0.56, 0.66, 0.78), vec3(0.88, 0.93, 1.0), clamp(crown + ringA * 0.5, 0.0, 1.0));
  vec3 finalCol = mix(col, uFogColor, clamp(vFogFactor * 0.85, 0.0, 1.0));

  float alpha = intensity * (0.52 + 0.30 * uRainIntensity) * vDistFade * (1.0 - vFogFactor * 0.72);
  if (alpha <= 0.005) discard;

  gl_FragColor = vec4(finalCol, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

// GPU-animated splashing water droplets & falling stream beads at each active corner spout
const SPOUT_DROPLET_VERT = /* glsl */ `
attribute vec3 aSpoutTop;
attribute vec4 aSpoutMeta; // x = dropHeight, y = outX, z = outZ, w = seed
attribute vec4 aParticleRand; // x = phase, y = angle, z = speedScale, w = kind (0 = ground splash, 1 = falling bead)

uniform float uTime;
uniform float uRainIntensity;
uniform float uPointScale;
uniform vec3 uPlayerPos;
uniform float uFogDensity;

varying float vAlpha;
varying float vKind;
varying float vFogFactor;

void main() {
  float dropH = aSpoutMeta.x;
  if (dropH <= 0.05) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    vAlpha = 0.0;
    vKind = 0.0;
    vFogFactor = 1.0;
    return;
  }

  vec2 outDir = aSpoutMeta.yz;
  float seed = aSpoutMeta.w;
  float phase = aParticleRand.x;
  float ang = aParticleRand.y;
  float spd = aParticleRand.z;
  float kind = aParticleRand.w;

  float horizReachEnd = (0.14 + 0.16 * min(dropH * 0.12, 1.0)) + 0.05;
  vec3 impactPos = vec3(
    aSpoutTop.x + outDir.x * horizReachEnd,
    aSpoutTop.y - dropH + 0.03,
    aSpoutTop.z + outDir.y * horizReachEnd
  );

  vec3 worldPos;
  float lifeAlpha;
  float ptSize;

  if (kind < 0.5) {
    // Ground splash droplet bouncing upward and radially outward from impact point
    float life = mix(0.28, 0.54, spd);
    float age = mod(uTime + phase * 10.0 + seed * 3.1, life);
    float u = age / life;
    float vy0 = mix(1.35, 2.85, spd) * (0.75 + 0.35 * uRainIntensity);
    float vr = mix(0.45, 1.48, fract(spd * 2.71 + phase)) * (0.78 + 0.32 * uRainIntensity);
    // Bias splash slightly outward away from wall corner so droplets don't clip into building facade
    vec2 radial = vec2(cos(ang), sin(ang));
    vec2 splashDir = normalize(radial + outDir * 0.55);
    float yOff = max(0.0, vy0 * age - 0.5 * 9.81 * age * age);
    worldPos = vec3(
      impactPos.x + splashDir.x * vr * age,
      impactPos.y + yOff,
      impactPos.z + splashDir.y * vr * age
    );
    lifeAlpha = smoothstep(0.0, 0.12, u) * (1.0 - smoothstep(0.62, 1.0, u));
    ptSize = mix(0.055, 0.095, spd) * (1.0 - 0.35 * u);
  } else {
    // Falling beaded droplets detaching slightly from the corner stream
    float fallTime = max(0.32, sqrt(2.0 * dropH / 9.81) * 0.85);
    float age = mod(uTime + phase * 10.0 + seed * 5.7, fallTime);
    float t = clamp(age / fallTime, 0.0, 1.0);
    float reach = (0.14 + 0.16 * min(dropH * 0.12, 1.0)) * sqrt(t) + 0.05 * t * t;
    vec2 jitter = vec2(cos(ang), sin(ang)) * (0.04 + 0.09 * t);
    worldPos = vec3(
      aSpoutTop.x + outDir.x * reach + jitter.x,
      aSpoutTop.y - dropH * (t * t * 0.72 + t * 0.28),
      aSpoutTop.z + outDir.y * reach + jitter.y
    );
    lifeAlpha = smoothstep(0.0, 0.08, t) * (1.0 - smoothstep(0.88, 1.0, t)) * 0.88;
    ptSize = mix(0.045, 0.075, spd);
  }

  vec2 dPlayer = impactPos.xz - uPlayerPos.xz;
  float distFade = 1.0 - smoothstep(32.0, 44.0, length(dPlayer));

  vec4 mvPosition = modelViewMatrix * vec4(worldPos, 1.0);
  float camDist = max(0.5, -mvPosition.z);
  vFogFactor = 1.0 - exp(-uFogDensity * uFogDensity * camDist * camDist);
  vAlpha = lifeAlpha * distFade;
  vKind = kind;

  gl_Position = projectionMatrix * mvPosition;
  gl_PointSize = clamp((ptSize * uPointScale) / camDist, 1.5, 22.0);
}
`;

const SPOUT_DROPLET_FRAG = /* glsl */ `
uniform vec3 uFogColor;
uniform float uRainIntensity;

varying float vAlpha;
varying float vKind;
varying float vFogFactor;

void main() {
  if (vAlpha <= 0.004) discard;
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(p, p);
  if (r2 >= 1.0) discard;

  float disc = smoothstep(1.0, 0.15, sqrt(r2));
  vec3 col = mix(vec3(0.76, 0.84, 0.94), vec3(0.90, 0.95, 1.0), vKind * 0.5 + disc * 0.35);
  vec3 finalCol = mix(col, uFogColor, clamp(vFogFactor * 0.85, 0.0, 1.0));

  float alpha = disc * vAlpha * (0.62 + 0.32 * uRainIntensity) * (1.0 - vFogFactor * 0.7);
  if (alpha <= 0.004) discard;

  gl_FragColor = vec4(finalCol, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/** Builds crossed dual vertical ribbon geometry (2 perpendicular strips) so corner streams look volumetric from all 360° angles. */
function buildCrossedStreamGeometry(segmentsY = 14): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  let vertOffset = 0;

  // Two crossed vertical strips: Plane 0 along X, Plane 1 along Z
  for (let plane = 0; plane < 2; plane++) {
    for (let iy = 0; iy <= segmentsY; iy++) {
      const v = iy / segmentsY;
      for (let ix = 0; ix <= 1; ix++) {
        const s = ix === 0 ? -0.5 : 0.5;
        if (plane === 0) {
          positions.push(s, v, 0);
        } else {
          positions.push(0, v, s);
        }
        uvs.push(ix, v);
      }
    }
    for (let iy = 0; iy < segmentsY; iy++) {
      const row = vertOffset + iy * 2;
      indices.push(row, row + 1, row + 2);
      indices.push(row + 1, row + 3, row + 2);
    }
    vertOffset += (segmentsY + 1) * 2;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

export function createRainSystem(): RainSystem {
  const group = new THREE.Group();
  group.name = 'weather_rain_system';
  group.visible = false;

  // ---------------------------------------------------------------------------
  // 1. Texture-Driven Particle Rain (based on fromtheghost/rain-demo)
  // ---------------------------------------------------------------------------
  const rainTexture = createRainDropTexture();

  const rainPositions = new Float32Array(MAX_RAIN_COUNT * 3);
  const rainSpeeds = new Float32Array(MAX_RAIN_COUNT);
  const rainPhases = new Float32Array(MAX_RAIN_COUNT);

  // Deterministic LCG so rain cylinder has uniform, clump-free coverage
  let rngState = 19340811;
  const nextRand = (): number => {
    rngState = (Math.imul(rngState, 1664525) + 1013904223) >>> 0;
    return rngState / 4294967296;
  };

  const rainSpan = RAIN_RADIUS * 2.0;
  for (let i = 0; i < MAX_RAIN_COUNT; i++) {
    rainPositions[i * 3 + 0] = (nextRand() - 0.5) * rainSpan;
    rainPositions[i * 3 + 1] = nextRand() * RAIN_HEIGHT;
    rainPositions[i * 3 + 2] = (nextRand() - 0.5) * rainSpan;
    rainSpeeds[i] = 0.55 + nextRand() * 0.95;
    rainPhases[i] = nextRand();
  }

  const rainGeo = new THREE.BufferGeometry();
  rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPositions, 3));
  rainGeo.setAttribute('aSpeed', new THREE.BufferAttribute(rainSpeeds, 1));
  rainGeo.setAttribute('aPhase', new THREE.BufferAttribute(rainPhases, 1));

  const rainUniforms = {
    uTime: { value: 0 },
    uTexture: { value: rainTexture },
    uSize: { value: BASE_RAIN_SIZE },
    uPointScale: { value: 38.0 },
    uOpacity: { value: 0.72 },
    uOverallSpeed: { value: 36.0 },
    uColor: { value: new THREE.Color(0xc8d8ea) },
    uUvSquash: { value: 1.0 },
    uHeight: { value: RAIN_HEIGHT },
    uRadius: { value: RAIN_RADIUS },
    uWindXZ: { value: new THREE.Vector2(0.06, 0.03) },
    uOrigin: { value: new THREE.Vector3() },
    uOriginModXZ: { value: new THREE.Vector2() },
    uOriginModY: { value: 0 },
    uGroundFloorY: { value: 0.0 },
    uShelterCount: { value: 0 },
    uShelterRelMin: {
      value: Array.from({ length: MAX_SHELTER_BOXES }, () => new THREE.Vector3()),
    },
    uShelterRelMax: {
      value: Array.from({ length: MAX_SHELTER_BOXES }, () => new THREE.Vector3()),
    },
    uHasVehicleShelter: { value: 0.0 },
    uVehicleShelterRelCenter: { value: new THREE.Vector3() },
    uVehicleShelterRight: { value: new THREE.Vector3(1, 0, 0) },
    uVehicleShelterUp: { value: new THREE.Vector3(0, 1, 0) },
    uVehicleShelterFwd: { value: new THREE.Vector3(0, 0, 1) },
    uVehicleShelterHalf: { value: new THREE.Vector3() },
    uHasVehicleShelter2: { value: 0.0 },
    uVehicleShelter2RelCenter: { value: new THREE.Vector3() },
    uVehicleShelter2Right: { value: new THREE.Vector3(1, 0, 0) },
    uVehicleShelter2Up: { value: new THREE.Vector3(0, 1, 0) },
    uVehicleShelter2Fwd: { value: new THREE.Vector3(0, 0, 1) },
    uVehicleShelter2Half: { value: new THREE.Vector3() },
    uFogDensity: { value: 0.012 },
  };

  const rainMat = new THREE.ShaderMaterial({
    uniforms: rainUniforms,
    vertexShader: RAIN_VERT,
    fragmentShader: RAIN_FRAG,
    depthWrite: false,
    depthTest: true,
    transparent: true,
    blending: THREE.NormalBlending,
  });

  const rainPoints = new THREE.Points(rainGeo, rainMat);
  rainPoints.frustumCulled = false;
  rainPoints.renderOrder = 4;
  group.add(rainPoints);

  // ---------------------------------------------------------------------------
  // 2. Close-Range Vehicle Rear Runoff Spray Trail (single Points draw call)
  // ---------------------------------------------------------------------------
  const vehPos = new Float32Array(MAX_VEHICLE_PARTICLES * 3);
  const vehVel = new Float32Array(MAX_VEHICLE_PARTICLES * 3);
  const vehAge = new Float32Array(MAX_VEHICLE_PARTICLES);
  const vehLife = new Float32Array(MAX_VEHICLE_PARTICLES);
  const vehGroundY = new Float32Array(MAX_VEHICLE_PARTICLES);
  const vehBaseSize = new Float32Array(MAX_VEHICLE_PARTICLES);
  const vehBaseAlpha = new Float32Array(MAX_VEHICLE_PARTICLES);
  const vehSizeAttrArr = new Float32Array(MAX_VEHICLE_PARTICLES);
  const vehAlphaAttrArr = new Float32Array(MAX_VEHICLE_PARTICLES);
  const vehKindAttrArr = new Float32Array(MAX_VEHICLE_PARTICLES);

  const vehPosAttr = new THREE.BufferAttribute(vehPos, 3);
  vehPosAttr.setUsage(THREE.DynamicDrawUsage);
  const vehSizeAttr = new THREE.BufferAttribute(vehSizeAttrArr, 1);
  vehSizeAttr.setUsage(THREE.DynamicDrawUsage);
  const vehAlphaAttr = new THREE.BufferAttribute(vehAlphaAttrArr, 1);
  vehAlphaAttr.setUsage(THREE.DynamicDrawUsage);
  const vehKindAttr = new THREE.BufferAttribute(vehKindAttrArr, 1);
  vehKindAttr.setUsage(THREE.DynamicDrawUsage);

  const vehGeo = new THREE.BufferGeometry();
  vehGeo.setAttribute('position', vehPosAttr);
  vehGeo.setAttribute('aSize', vehSizeAttr);
  vehGeo.setAttribute('aAlpha', vehAlphaAttr);
  vehGeo.setAttribute('aKind', vehKindAttr);

  const vehUniforms = {
    uPointScale: { value: 400.0 },
    uFogColor: { value: new THREE.Color(0x161b24) },
    uFogDensity: { value: 0.012 },
    uRainIntensity: { value: 0.0 },
  };

  const vehMat = new THREE.ShaderMaterial({
    uniforms: vehUniforms,
    vertexShader: VEHICLE_SPRAY_VERT,
    fragmentShader: VEHICLE_SPRAY_FRAG,
    depthWrite: false,
    depthTest: true,
    transparent: true,
    blending: THREE.NormalBlending,
  });

  const vehPoints = new THREE.Points(vehGeo, vehMat);
  vehPoints.frustumCulled = false;
  vehPoints.renderOrder = 3;
  group.add(vehPoints);

  let vehWriteCursor = 0;
  let vehLiveCount = 0;
  const vehicleEmitAccum = new Map<string, number>();

  const spawnVehicleSprayParticle = (
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    gy: number,
    life: number,
    size: number,
    alpha: number,
    kind: 0 | 1
  ): void => {
    const idx = vehWriteCursor;
    vehWriteCursor = (vehWriteCursor + 1) % MAX_VEHICLE_PARTICLES;
    if (vehLife[idx] <= 0) vehLiveCount++;
    vehPos[idx * 3 + 0] = x;
    vehPos[idx * 3 + 1] = y;
    vehPos[idx * 3 + 2] = z;
    vehVel[idx * 3 + 0] = vx;
    vehVel[idx * 3 + 1] = vy;
    vehVel[idx * 3 + 2] = vz;
    vehAge[idx] = 0;
    vehLife[idx] = life;
    vehGroundY[idx] = gy;
    vehBaseSize[idx] = size;
    vehBaseAlpha[idx] = alpha;
    vehSizeAttrArr[idx] = size;
    vehAlphaAttrArr[idx] = alpha;
    vehKindAttrArr[idx] = kind;
  };

  // ---------------------------------------------------------------------------
  // 3. Close-Range Building / Porch / Overhang Corner Streams + Splashes
  // ---------------------------------------------------------------------------
  // 3A. Running Water Streams (InstancedMesh of crossed curved vertical strips)
  const streamGeo = buildCrossedStreamGeometry(14);
  const streamTopArr = new Float32Array(MAX_ACTIVE_SPOUTS * 3);
  const streamParamsArr = new Float32Array(MAX_ACTIVE_SPOUTS * 4);
  const streamTopAttr = new THREE.InstancedBufferAttribute(streamTopArr, 3);
  streamTopAttr.setUsage(THREE.DynamicDrawUsage);
  const streamParamsAttr = new THREE.InstancedBufferAttribute(streamParamsArr, 4);
  streamParamsAttr.setUsage(THREE.DynamicDrawUsage);
  streamGeo.setAttribute('aSpoutTop', streamTopAttr);
  streamGeo.setAttribute('aSpoutParams', streamParamsAttr);

  const streamUniforms = {
    uTime: { value: 0 },
    uRainIntensity: { value: 0 },
    uPlayerPos: { value: new THREE.Vector3() },
    uFogColor: { value: new THREE.Color(0x161b24) },
    uFogDensity: { value: 0.012 },
  };

  const streamMat = new THREE.ShaderMaterial({
    uniforms: streamUniforms,
    vertexShader: STREAM_VERT,
    fragmentShader: STREAM_FRAG,
    side: THREE.DoubleSide,
    depthWrite: false,
    depthTest: true,
    transparent: true,
    blending: THREE.NormalBlending,
  });

  const streamMesh = new THREE.InstancedMesh(streamGeo, streamMat, MAX_ACTIVE_SPOUTS);
  streamMesh.count = 0;
  streamMesh.frustumCulled = false;
  streamMesh.renderOrder = 3;
  // Identity instance matrices (positions come from aSpoutTop/aSpoutParams in vertex shader)
  const identityMat = new THREE.Matrix4();
  for (let i = 0; i < MAX_ACTIVE_SPOUTS; i++) {
    streamMesh.setMatrixAt(i, identityMat);
  }
  streamMesh.instanceMatrix.needsUpdate = true;
  group.add(streamMesh);

  // 3B. Ground Splash Ripple Rings (InstancedMesh of horizontal quads at impact points)
  const splashRingGeo = new THREE.PlaneGeometry(1.25, 1.25);
  splashRingGeo.rotateX(-Math.PI / 2);
  const impactPosArr = new Float32Array(MAX_ACTIVE_SPOUTS * 4);
  const impactPosAttr = new THREE.InstancedBufferAttribute(impactPosArr, 4);
  impactPosAttr.setUsage(THREE.DynamicDrawUsage);
  splashRingGeo.setAttribute('aImpactPos', impactPosAttr);

  const splashRingUniforms = {
    uTime: { value: 0 },
    uRainIntensity: { value: 0 },
    uPlayerPos: { value: new THREE.Vector3() },
    uFogColor: { value: new THREE.Color(0x161b24) },
    uFogDensity: { value: 0.012 },
  };

  const splashRingMat = new THREE.ShaderMaterial({
    uniforms: splashRingUniforms,
    vertexShader: SPLASH_RING_VERT,
    fragmentShader: SPLASH_RING_FRAG,
    depthWrite: false,
    depthTest: true,
    transparent: true,
    blending: THREE.NormalBlending,
  });

  const splashRingMesh = new THREE.InstancedMesh(
    splashRingGeo,
    splashRingMat,
    MAX_ACTIVE_SPOUTS
  );
  splashRingMesh.count = 0;
  splashRingMesh.frustumCulled = false;
  splashRingMesh.renderOrder = 2;
  for (let i = 0; i < MAX_ACTIVE_SPOUTS; i++) {
    splashRingMesh.setMatrixAt(i, identityMat);
  }
  splashRingMesh.instanceMatrix.needsUpdate = true;
  group.add(splashRingMesh);

  // 3C. GPU-Animated Corner Splash Droplets & Stream Beads (single Points draw call)
  const spoutDropDummyPos = new Float32Array(MAX_SPOUT_PARTICLES * 3);
  const spoutDropTopArr = new Float32Array(MAX_SPOUT_PARTICLES * 3);
  const spoutDropMetaArr = new Float32Array(MAX_SPOUT_PARTICLES * 4);
  const spoutDropRandArr = new Float32Array(MAX_SPOUT_PARTICLES * 4);

  for (let s = 0; s < MAX_ACTIVE_SPOUTS; s++) {
    for (let p = 0; p < PARTICLES_PER_SPOUT; p++) {
      const idx = s * PARTICLES_PER_SPOUT + p;
      spoutDropRandArr[idx * 4 + 0] = nextRand(); // phase
      spoutDropRandArr[idx * 4 + 1] = nextRand() * Math.PI * 2; // angle
      spoutDropRandArr[idx * 4 + 2] = nextRand(); // speedScale
      spoutDropRandArr[idx * 4 + 3] = p < 20 ? 0.0 : 1.0; // 20 splash droplets + 8 falling beads
    }
  }

  const spoutDropTopAttr = new THREE.BufferAttribute(spoutDropTopArr, 3);
  spoutDropTopAttr.setUsage(THREE.DynamicDrawUsage);
  const spoutDropMetaAttr = new THREE.BufferAttribute(spoutDropMetaArr, 4);
  spoutDropMetaAttr.setUsage(THREE.DynamicDrawUsage);

  const spoutDropGeo = new THREE.BufferGeometry();
  spoutDropGeo.setAttribute('position', new THREE.BufferAttribute(spoutDropDummyPos, 3));
  spoutDropGeo.setAttribute('aSpoutTop', spoutDropTopAttr);
  spoutDropGeo.setAttribute('aSpoutMeta', spoutDropMetaAttr);
  spoutDropGeo.setAttribute('aParticleRand', new THREE.BufferAttribute(spoutDropRandArr, 4));
  spoutDropGeo.setDrawRange(0, 0);

  const spoutDropUniforms = {
    uTime: { value: 0 },
    uRainIntensity: { value: 0 },
    uPointScale: { value: 400.0 },
    uPlayerPos: { value: new THREE.Vector3() },
    uFogColor: { value: new THREE.Color(0x161b24) },
    uFogDensity: { value: 0.012 },
  };

  const spoutDropMat = new THREE.ShaderMaterial({
    uniforms: spoutDropUniforms,
    vertexShader: SPOUT_DROPLET_VERT,
    fragmentShader: SPOUT_DROPLET_FRAG,
    depthWrite: false,
    depthTest: true,
    transparent: true,
    blending: THREE.NormalBlending,
  });

  const spoutDropPoints = new THREE.Points(spoutDropGeo, spoutDropMat);
  spoutDropPoints.frustumCulled = false;
  spoutDropPoints.renderOrder = 3;
  group.add(spoutDropPoints);

  // Reusable scratch state (zero per-frame allocations)
  const camDir = new THREE.Vector3();
  let lastVerticalFacing = -1;
  let lastSpoutUpdateX = 1e9;
  let lastSpoutUpdateZ = 1e9;
  let lastCandidateCount = -1;
  let rainClock = 0;

  interface RankedSpout {
    spout: RainSpoutPoint;
    distSq: number;
  }
  const rankedSpouts: RankedSpout[] = [];

  const resetEffects = (): void => {
    vehLiveCount = 0;
    vehWriteCursor = 0;
    vehicleEmitAccum.clear();
    for (let i = 0; i < MAX_VEHICLE_PARTICLES; i++) {
      vehLife[i] = 0;
      vehSizeAttrArr[i] = 0;
      vehAlphaAttrArr[i] = 0;
    }
    vehSizeAttr.needsUpdate = true;
    vehAlphaAttr.needsUpdate = true;
    streamMesh.count = 0;
    splashRingMesh.count = 0;
    spoutDropGeo.setDrawRange(0, 0);
    lastSpoutUpdateX = 1e9;
    lastSpoutUpdateZ = 1e9;
    lastCandidateCount = -1;
  };

  const rebuildActiveSpouts = (
    px: number,
    pz: number,
    candidates: readonly RainSpoutPoint[]
  ): void => {
    rankedSpouts.length = 0;
    for (let i = 0; i < candidates.length; i++) {
      const sp = candidates[i];
      const dx = sp.x - px;
      const dz = sp.z - pz;
      const d2 = dx * dx + dz * dz;
      if (d2 <= SPOUT_ACTIVE_RADIUS_SQ && sp.y - sp.groundY >= 0.45) {
        rankedSpouts.push({ spout: sp, distSq: d2 });
      }
    }
    if (rankedSpouts.length > MAX_ACTIVE_SPOUTS) {
      rankedSpouts.sort((a, b) => a.distSq - b.distSq);
      rankedSpouts.length = MAX_ACTIVE_SPOUTS;
    }

    const count = rankedSpouts.length;
    for (let i = 0; i < count; i++) {
      const sp = rankedSpouts[i].spout;
      const dropH = Math.max(0.45, sp.y - sp.groundY);
      const outLen = Math.hypot(sp.outX, sp.outZ) || 1.0;
      const ox = sp.outX / outLen;
      const oz = sp.outZ / outLen;
      const seed = Math.abs(Math.sin(sp.x * 12.9898 + sp.z * 78.233 + sp.y * 37.719));

      streamTopArr[i * 3 + 0] = sp.x;
      streamTopArr[i * 3 + 1] = sp.y;
      streamTopArr[i * 3 + 2] = sp.z;

      streamParamsArr[i * 4 + 0] = dropH;
      streamParamsArr[i * 4 + 1] = ox;
      streamParamsArr[i * 4 + 2] = oz;
      streamParamsArr[i * 4 + 3] = seed;

      const horizReach = 0.14 + 0.16 * Math.min(dropH * 0.12, 1.0) + 0.05;
      impactPosArr[i * 4 + 0] = sp.x + ox * horizReach;
      impactPosArr[i * 4 + 1] = sp.groundY + 0.026;
      impactPosArr[i * 4 + 2] = sp.z + oz * horizReach;
      impactPosArr[i * 4 + 3] = seed;

      const baseP = i * PARTICLES_PER_SPOUT;
      for (let p = 0; p < PARTICLES_PER_SPOUT; p++) {
        const pi = baseP + p;
        spoutDropTopArr[pi * 3 + 0] = sp.x;
        spoutDropTopArr[pi * 3 + 1] = sp.y;
        spoutDropTopArr[pi * 3 + 2] = sp.z;

        spoutDropMetaArr[pi * 4 + 0] = dropH;
        spoutDropMetaArr[pi * 4 + 1] = ox;
        spoutDropMetaArr[pi * 4 + 2] = oz;
        spoutDropMetaArr[pi * 4 + 3] = seed;
      }
    }

    streamMesh.count = count;
    splashRingMesh.count = count;
    spoutDropGeo.setDrawRange(0, count * PARTICLES_PER_SPOUT);
    streamTopAttr.needsUpdate = true;
    streamParamsAttr.needsUpdate = true;
    impactPosAttr.needsUpdate = true;
    spoutDropTopAttr.needsUpdate = true;
    spoutDropMetaAttr.needsUpdate = true;
  };

  const update = (params: RainUpdateParams): void => {
    const {
      dt,
      elapsed,
      camera,
      playerPos,
      drawingBufferHeight,
      weatherMode,
      rainIntensity,
      openAirFactor,
      fogColor,
      fogDensity,
      groundFloorY,
      shelterBoxes,
      vehicleShelterObb,
      vehicleShelterObb2 = null,
      vehicles,
      getGroundY,
      candidateSpouts,
    } = params;

    const effectiveRain = rainIntensity * THREE.MathUtils.clamp(openAirFactor, 0, 1);
    if (effectiveRain <= 0.004) {
      if (group.visible) {
        group.visible = false;
        if (vehLiveCount > 0) resetEffects();
      }
      return;
    }
    group.visible = true;

    const clampedDt = Math.min(dt, 0.05);
    rainClock += clampedDt;
    const isStorm = weatherMode === 'storm';

    // --- 1. Update Core Texture-Driven Particle Rain ---
    rainPoints.position.copy(camera.position);
    rainUniforms.uTime.value = rainClock;
    rainUniforms.uOrigin.value.copy(camera.position);
    rainUniforms.uOriginModXZ.value.set(
      ((camera.position.x % rainSpan) + rainSpan) % rainSpan,
      ((camera.position.z % rainSpan) + rainSpan) % rainSpan
    );
    rainUniforms.uOriginModY.value =
      ((camera.position.y % RAIN_HEIGHT) + RAIN_HEIGHT) % RAIN_HEIGHT;
    rainUniforms.uGroundFloorY.value = groundFloorY;
    rainUniforms.uFogDensity.value = fogDensity;
    rainUniforms.uPointScale.value = Math.max(16.0, drawingBufferHeight * 0.042);
    rainUniforms.uOverallSpeed.value = isStorm ? 45.0 : 35.0;
    rainUniforms.uOpacity.value = (isStorm ? 0.88 : 0.70) * effectiveRain;
    rainUniforms.uWindXZ.value.set(
      isStorm ? 0.13 : 0.06,
      isStorm ? 0.06 : 0.025
    );

    const shelterCount = Math.min(MAX_SHELTER_BOXES, shelterBoxes.length);
    rainUniforms.uShelterCount.value = shelterCount;
    const relMinArr = rainUniforms.uShelterRelMin.value;
    const relMaxArr = rainUniforms.uShelterRelMax.value;
    for (let i = 0; i < shelterCount; i++) {
      const box = shelterBoxes[i];
      relMinArr[i].set(
        box.minX - camera.position.x,
        box.minY - camera.position.y,
        box.minZ - camera.position.z
      );
      relMaxArr[i].set(
        box.maxX - camera.position.x,
        box.maxY - camera.position.y,
        box.maxZ - camera.position.z
      );
    }

    if (vehicleShelterObb) {
      rainUniforms.uHasVehicleShelter.value = 1.0;
      // Compute center relative to camera in float64 to preserve sub-millimeter precision far from origin
      rainUniforms.uVehicleShelterRelCenter.value.set(
        vehicleShelterObb.center.x - camera.position.x,
        vehicleShelterObb.center.y - camera.position.y,
        vehicleShelterObb.center.z - camera.position.z
      );
      rainUniforms.uVehicleShelterRight.value.copy(vehicleShelterObb.right);
      rainUniforms.uVehicleShelterUp.value.copy(vehicleShelterObb.up);
      rainUniforms.uVehicleShelterFwd.value.copy(vehicleShelterObb.forward);
      rainUniforms.uVehicleShelterHalf.value.copy(vehicleShelterObb.halfExtents);
    } else {
      rainUniforms.uHasVehicleShelter.value = 0.0;
    }

    if (vehicleShelterObb2) {
      rainUniforms.uHasVehicleShelter2.value = 1.0;
      rainUniforms.uVehicleShelter2RelCenter.value.set(
        vehicleShelterObb2.center.x - camera.position.x,
        vehicleShelterObb2.center.y - camera.position.y,
        vehicleShelterObb2.center.z - camera.position.z
      );
      rainUniforms.uVehicleShelter2Right.value.copy(vehicleShelterObb2.right);
      rainUniforms.uVehicleShelter2Up.value.copy(vehicleShelterObb2.up);
      rainUniforms.uVehicleShelter2Fwd.value.copy(vehicleShelterObb2.forward);
      rainUniforms.uVehicleShelter2Half.value.copy(vehicleShelterObb2.halfExtents);
    } else {
      rainUniforms.uHasVehicleShelter2.value = 0.0;
    }

    const activeRainCount = Math.min(
      MAX_RAIN_COUNT,
      Math.max(4000, Math.round(MAX_RAIN_COUNT * (isStorm ? 1.0 : 0.68) * Math.min(1, rainIntensity * 1.15)))
    );
    rainGeo.setDrawRange(0, activeRainCount);

    // Exact fromtheghost/rain-demo camera pitch UV-squash & size scaling
    camera.getWorldDirection(camDir);
    const verticalFacing = Math.abs(camDir.y);
    if (Math.abs(verticalFacing - lastVerticalFacing) > 0.001) {
      lastVerticalFacing = verticalFacing;
      const sizeScale = THREE.MathUtils.lerp(1.0, MIN_ANGLE_SIZE_SCALE, verticalFacing);
      const uvSquash = THREE.MathUtils.lerp(1.0, MIN_ANGLE_UV_SQUASH, verticalFacing);
      rainUniforms.uUvSquash.value = uvSquash;
      rainUniforms.uSize.value = BASE_RAIN_SIZE * sizeScale * (0.5 + 0.5 * uvSquash);
    }

    // --- 2. Update Close-Range Vehicle Rear Runoff Spray Trails ---
    const pointScale = Math.max(1.0, drawingBufferHeight * 0.5);
    vehUniforms.uPointScale.value = pointScale;
    vehUniforms.uFogColor.value.copy(fogColor);
    vehUniforms.uFogDensity.value = fogDensity;
    vehUniforms.uRainIntensity.value = effectiveRain;

    // Step existing spray particles
    const drag = Math.exp(-2.6 * clampedDt);
    let anyVehChanged = false;
    if (vehLiveCount > 0) {
      let alive = 0;
      for (let i = 0; i < MAX_VEHICLE_PARTICLES; i++) {
        const life = vehLife[i];
        if (life <= 0) continue;
        const age = vehAge[i] + clampedDt;
        if (age >= life) {
          vehLife[i] = 0;
          vehSizeAttrArr[i] = 0;
          vehAlphaAttrArr[i] = 0;
          anyVehChanged = true;
          continue;
        }
        vehAge[i] = age;
        alive++;
        const isDrop = vehKindAttrArr[i] > 0.5;
        let vx = vehVel[i * 3 + 0] * (isDrop ? 1.0 - 0.6 * clampedDt : drag);
        let vy = vehVel[i * 3 + 1] - (isDrop ? 8.6 : 2.9) * clampedDt;
        let vz = vehVel[i * 3 + 2] * (isDrop ? 1.0 - 0.6 * clampedDt : drag);

        let x = vehPos[i * 3 + 0] + vx * clampedDt;
        let y = vehPos[i * 3 + 1] + vy * clampedDt;
        let z = vehPos[i * 3 + 2] + vz * clampedDt;

        const gy = vehGroundY[i] + 0.04;
        if (y < gy) {
          y = gy;
          vy = Math.abs(vy) * 0.22;
          vx *= 0.72;
          vz *= 0.72;
        }

        vehPos[i * 3 + 0] = x;
        vehPos[i * 3 + 1] = y;
        vehPos[i * 3 + 2] = z;
        vehVel[i * 3 + 0] = vx;
        vehVel[i * 3 + 1] = vy;
        vehVel[i * 3 + 2] = vz;

        const u = age / life;
        const fade = Math.min(1, u * 5.0) * (1.0 - u) * (1.0 - u * 0.35);
        vehAlphaAttrArr[i] = vehBaseAlpha[i] * fade;
        // Mist puffs expand softly as they trail behind the vehicle; droplets shrink slightly
        vehSizeAttrArr[i] = isDrop
          ? vehBaseSize[i] * (1.0 - 0.35 * u)
          : vehBaseSize[i] * (0.75 + 1.35 * u);
        anyVehChanged = true;
      }
      vehLiveCount = alive;
    }

    // Emit fresh rear runoff spray from moving vehicles near the player
    if (effectiveRain > 0.08 && vehicles.length > 0) {
      const px = playerPos.x;
      const pz = playerPos.z;
      for (let vIdx = 0; vIdx < vehicles.length; vIdx++) {
        const v = vehicles[vIdx];
        if (v.speedMps < 0.45) continue;
        const dx = v.x - px;
        const dz = v.z - pz;
        const d2 = dx * dx + dz * dz;
        if (d2 > VEHICLE_RUNOFF_RADIUS_SQ) continue;

        const dist = Math.sqrt(d2);
        const distWeight = 1.0 - THREE.MathUtils.smoothstep(dist, 34.0, VEHICLE_RUNOFF_RADIUS);
        if (distWeight <= 0.02) continue;

        const speedNorm = THREE.MathUtils.clamp(v.speedMps / 11.0, 0.12, 1.45);
        const kindScale = v.kind === 'truck' ? 1.35 : v.kind === 'streetcar' ? 1.15 : 1.0;
        const emitRate = (26.0 + 62.0 * speedNorm) * kindScale * effectiveRain * distWeight;
        let accum = (vehicleEmitAccum.get(v.id) ?? 0) + emitRate * clampedDt;
        const spawnCount = Math.min(10, Math.floor(accum));
        accum -= spawnCount;
        vehicleEmitAccum.set(v.id, accum);

        if (spawnCount <= 0) continue;
        anyVehChanged = true;

        const rearDist = v.halfLen * 0.94;
        const rearCenterX = v.x - v.fwdX * rearDist;
        const rearCenterZ = v.z - v.fwdZ * rearDist;
        const rightX = -v.fwdZ;
        const rightZ = v.fwdX;
        const wheelLat = v.halfWidth * (v.kind === 'streetcar' ? 0.68 : 0.78);
        const gy = getGroundY(rearCenterX, rearCenterZ);

        for (let s = 0; s < spawnCount; s++) {
          const isDrop: 0 | 1 = nextRand() < 0.44 ? 1 : 0;
          // Emit mainly from left & right rear tires, plus lighter center rear runoff mist
          const slotRoll = nextRand();
          const latOffset =
            slotRoll < 0.44
              ? -wheelLat + (nextRand() - 0.5) * 0.24
              : slotRoll < 0.88
                ? wheelLat + (nextRand() - 0.5) * 0.24
                : (nextRand() - 0.5) * wheelLat * 1.3;
          const alongJitter = (nextRand() - 0.5) * 0.42;

          const sx = rearCenterX + rightX * latOffset - v.fwdX * alongJitter;
          const sz = rearCenterZ + rightZ * latOffset - v.fwdZ * alongJitter;
          const sy = gy + (isDrop ? 0.14 + nextRand() * 0.28 : 0.18 + nextRand() * 0.42);

          // Roostertail spray kicks backward relative to the moving vehicle & curls upward
          const backSpeed = v.speedMps * (isDrop ? 0.20 + nextRand() * 0.34 : 0.12 + nextRand() * 0.26);
          const sideSpread =
            (latOffset >= 0 ? 1 : -1) * (0.25 + nextRand() * 0.85) + (nextRand() - 0.5) * 0.65;
          const upSpeed =
            (isDrop ? 1.15 + nextRand() * 1.75 : 0.65 + nextRand() * 1.15) *
            (0.65 + 0.55 * speedNorm) *
            (v.kind === 'truck' ? 1.18 : 1.0);

          const vx = -v.fwdX * backSpeed + rightX * sideSpread;
          const vz = -v.fwdZ * backSpeed + rightZ * sideSpread;
          const life = isDrop ? 0.28 + nextRand() * 0.28 : 0.48 + nextRand() * 0.48;
          const size = isDrop
            ? 0.065 + nextRand() * 0.055
            : (0.28 + nextRand() * 0.34) * (v.kind === 'truck' ? 1.25 : 1.0);
          const alpha = isDrop ? 0.72 + nextRand() * 0.22 : 0.38 + nextRand() * 0.24;

          spawnVehicleSprayParticle(sx, sy, sz, vx, upSpeed, vz, gy, life, size, alpha, isDrop);
        }
      }
      if (vehicleEmitAccum.size > 96) {
        vehicleEmitAccum.clear();
      }
    }

    if (anyVehChanged) {
      vehPosAttr.needsUpdate = true;
      vehSizeAttr.needsUpdate = true;
      vehAlphaAttr.needsUpdate = true;
      vehKindAttr.needsUpdate = true;
    }

    // --- 3. Update Close-Range Building / Porch / Overhang Corner Streams + Splashes ---
    const movedSq =
      (playerPos.x - lastSpoutUpdateX) * (playerPos.x - lastSpoutUpdateX) +
      (playerPos.z - lastSpoutUpdateZ) * (playerPos.z - lastSpoutUpdateZ);
    if (movedSq > 4.0 || candidateSpouts.length !== lastCandidateCount) {
      lastSpoutUpdateX = playerPos.x;
      lastSpoutUpdateZ = playerPos.z;
      lastCandidateCount = candidateSpouts.length;
      rebuildActiveSpouts(playerPos.x, playerPos.z, candidateSpouts);
    }

    const showSpouts = streamMesh.count > 0 && effectiveRain > 0.04;
    streamMesh.visible = showSpouts;
    splashRingMesh.visible = showSpouts;
    spoutDropPoints.visible = showSpouts;

    if (showSpouts) {
      streamUniforms.uTime.value = elapsed;
      streamUniforms.uRainIntensity.value = effectiveRain;
      streamUniforms.uPlayerPos.value.copy(playerPos);
      streamUniforms.uFogColor.value.copy(fogColor);
      streamUniforms.uFogDensity.value = fogDensity;

      splashRingUniforms.uTime.value = elapsed;
      splashRingUniforms.uRainIntensity.value = effectiveRain;
      splashRingUniforms.uPlayerPos.value.copy(playerPos);
      splashRingUniforms.uFogColor.value.copy(fogColor);
      splashRingUniforms.uFogDensity.value = fogDensity;

      spoutDropUniforms.uTime.value = elapsed;
      spoutDropUniforms.uRainIntensity.value = effectiveRain;
      spoutDropUniforms.uPointScale.value = pointScale;
      spoutDropUniforms.uPlayerPos.value.copy(playerPos);
      spoutDropUniforms.uFogColor.value.copy(fogColor);
      spoutDropUniforms.uFogDensity.value = fogDensity;
    }
  };

  const dispose = (): void => {
    rainGeo.dispose();
    rainMat.dispose();
    rainTexture.dispose();
    vehGeo.dispose();
    vehMat.dispose();
    streamGeo.dispose();
    streamMat.dispose();
    splashRingGeo.dispose();
    splashRingMat.dispose();
    spoutDropGeo.dispose();
    spoutDropMat.dispose();
    vehicleEmitAccum.clear();
  };

  return {
    group,
    update,
    resetEffects,
    dispose,
  };
}
