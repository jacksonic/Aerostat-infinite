import * as THREE from 'three';
import { mulberry32 } from '../utils/prng';

export interface CelestialTarget {
  id: string;
  name: string;
  subtitle: string;
  dir: THREE.Vector3;
  compassDeg: number;
  altDeg: number;
  detectRadiusRad: number;
}

export interface MoonSkySystem {
  group: THREE.Group;
  celestialTargets: readonly CelestialTarget[];
  findCelestialTarget: (dir: THREE.Vector3) => CelestialTarget | null;
  update: (
    elapsed: number,
    cameraPos: THREE.Vector3,
    skyColor: THREE.Color,
    moonTint: THREE.Color,
    overcast?: number,
    telescopeMode?: number,
    telescopeZoom?: number,
    sunAmount?: number
  ) => void;
  dispose: () => void;
}

/** Convert compass bearing (0° = North/-Z, 90° = East/+X) & altitude (0°..90°) into a world unit vector. */
function celestialDirFromAltAz(compassDeg: number, altDeg: number): THREE.Vector3 {
  const az = (compassDeg * Math.PI) / 180;
  const alt = (altDeg * Math.PI) / 180;
  const ca = Math.cos(alt);
  return new THREE.Vector3(Math.sin(az) * ca, Math.sin(alt), -Math.cos(az) * ca).normalize();
}

const SKY_DOME_VERT = /* glsl */ `
varying vec3 vLocalDir;
void main() {
  vLocalDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const SKY_DOME_FRAG = /* glsl */ `
uniform vec3 uMoonDir;
uniform vec3 uSkyColor;
uniform float uSunAmount;
uniform float uOvercast;

varying vec3 vLocalDir;

void main() {
  if (uSunAmount <= 0.002) discard;

  vec3 dir = normalize(vLocalDir);
  vec3 sunDir = normalize(uMoonDir);
  float y = clamp(dir.y, 0.0, 1.0);
  float sunCos = dot(dir, sunDir);
  float sunAmt = max(sunCos, 0.0);

  // Azimuth alignment with the rising sun along the horizon
  vec2 sunHoriz = normalize(sunDir.xz);
  vec2 dirHoriz = normalize(dir.xz + vec2(1e-5, 0.0));
  float azAlign = clamp(dot(dirHoriz, sunHoriz), -1.0, 1.0);
  float sunSide = smoothstep(-0.35, 0.95, azAlign);

  // Clear dawn Rayleigh gradient: warm rose-apricot horizon -> soft morning blue -> deep cerulean zenith
  vec3 horizonRose = uSkyColor;
  vec3 lowWarm = mix(vec3(0.46, 0.36, 0.45), vec3(0.92, 0.56, 0.34), sunSide);
  vec3 midBlue = mix(vec3(0.16, 0.30, 0.56), vec3(0.28, 0.44, 0.68), sunSide * 0.65);
  vec3 zenithBlue = vec3(0.068, 0.165, 0.375);

  vec3 clearSky = mix(horizonRose, lowWarm, smoothstep(0.015, 0.16, y));
  clearSky = mix(clearSky, midBlue, smoothstep(0.11, 0.42, y));
  clearSky = mix(clearSky, zenithBlue, smoothstep(0.36, 0.88, y));

  // Warm golden-apricot horizon sunrise blush + atmospheric Mie solar aureole
  float horizonBand = exp(-y * 5.2) * smoothstep(-0.02, 0.06, dir.y);
  clearSky += vec3(0.74, 0.38, 0.16) * pow(max(azAlign, 0.0), 2.1) * horizonBand;
  clearSky += vec3(0.48, 0.32, 0.17) * pow(sunAmt, 4.0) * smoothstep(-0.04, 0.14, dir.y);
  clearSky += vec3(0.58, 0.44, 0.25) * pow(sunAmt, 18.0) * smoothstep(-0.02, 0.10, dir.y);

  // Lock seamlessly to uSkyColor right at/below horizon so distant city fog & ocean blend cleanly
  clearSky = mix(uSkyColor, clearSky, smoothstep(0.0, 0.055, dir.y));

  // Overcast morning sky: moody warm-pewter horizon lifting to cool morning slate zenith
  vec3 overcastZenith = uSkyColor * 0.64 + vec3(0.055, 0.072, 0.098);
  vec3 overcastSky = mix(uSkyColor, overcastZenith, smoothstep(0.04, 0.72, y));
  overcastSky += vec3(0.15, 0.13, 0.10) * pow(sunAmt, 2.8) * smoothstep(0.0, 0.20, dir.y);

  vec3 col = mix(clearSky, overcastSky, uOvercast);
  gl_FragColor = vec4(col, clamp(uSunAmount, 0.0, 1.0));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const DEEP_SKY_VERT = /* glsl */ `
varying vec3 vLocalDir;
void main() {
  vLocalDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const DEEP_SKY_FRAG = /* glsl */ `
uniform float uTime;
uniform float uOvercast;
uniform float uSunAmount;
uniform float uTelescopeMode;
uniform float uTelescopeZoom;
uniform vec3 uMoonDir;
uniform vec3 uSaturnDir;
uniform vec3 uJupiterDir;
uniform vec3 uAndromedaDir;
uniform vec3 uOrionDir;
uniform vec3 uPleiadesDir;
uniform vec3 uRingNebDir;
uniform vec3 uHerculesDir;

varying vec3 vLocalDir;

float hash3(vec3 p) {
  p = fract(p * vec3(443.897, 441.423, 437.195));
  p += dot(p, p.yzx + 19.19);
  return fract((p.x + p.y) * p.z);
}

float noise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float n000 = hash3(i);
  float n100 = hash3(i + vec3(1.0, 0.0, 0.0));
  float n010 = hash3(i + vec3(0.0, 1.0, 0.0));
  float n110 = hash3(i + vec3(1.0, 1.0, 0.0));
  float n001 = hash3(i + vec3(0.0, 0.0, 1.0));
  float n101 = hash3(i + vec3(1.0, 0.0, 1.0));
  float n011 = hash3(i + vec3(0.0, 1.0, 1.0));
  float n111 = hash3(i + vec3(1.0, 1.0, 1.0));
  return mix(
    mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y),
    mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y),
    f.z
  );
}

float fbm4(vec3 p) {
  float sum = 0.0;
  float amp = 0.52;
  for (int i = 0; i < 4; i++) {
    sum += amp * noise3(p);
    p = p * 2.08 + vec3(11.3, -7.9, 6.4);
    amp *= 0.48;
  }
  return sum;
}

vec2 tangentOffset(vec3 dir, vec3 center) {
  vec3 upRef = abs(center.y) > 0.92 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
  vec3 right = normalize(cross(upRef, center));
  vec3 up = cross(center, right);
  vec3 delta = dir - center * dot(dir, center);
  return vec2(dot(delta, right), dot(delta, up));
}

void main() {
  vec3 dir = normalize(vLocalDir);

  // Soft horizon atmospheric extinction
  float horizonMask = smoothstep(-0.01, 0.14, dir.y);
  if (horizonMask <= 0.002) discard;

  // Keep stars/deep sky subtly visible when peering through telescope even in light mist,
  // and wash out cleanly as the dawn sun brightens the sky
  float nightMask = 1.0 - smoothstep(0.0, 0.65, uSunAmount);
  float clearMask = (1.0 - smoothstep(0.08, 0.82, uOvercast * (1.0 - uTelescopeMode * 0.42))) * nightMask;
  if (clearMask <= 0.002) discard;

  // Avoid rendering deep-sky glow directly behind the solid lunar disc
  float moonCos = dot(dir, uMoonDir);
  float moonOcc = smoothstep(0.9986, 0.9978, moonCos);

  float boost = 1.0 + uTelescopeMode * 0.65 + uTelescopeZoom * 1.15;
  vec3 col = vec3(0.0);

  // 1. Sweeping Milky Way Galactic Band (tilted grandly across NE -> Zenith -> SW)
  vec3 galPole = normalize(vec3(-0.62, 0.54, -0.57));
  float galLat = abs(dot(dir, galPole));
  float bandEnv = exp(-galLat * galLat * 18.0);
  if (bandEnv > 0.01) {
    float n1 = fbm4(dir * 4.8 + vec3(1.7, -2.3, 4.1));
    float n2 = fbm4(dir * 11.5 - vec3(3.2, 5.1, -1.9));
    float dustLane = smoothstep(0.38, 0.68, fbm4(dir * 8.2 + vec3(-4.1, 2.7, 3.3))) * exp(-galLat * galLat * 78.0);
    float coreWarmth = smoothstep(0.1, 0.85, dot(dir, normalize(vec3(-0.55, 0.36, 0.75))));
    vec3 mwOuter = vec3(0.18, 0.25, 0.44);
    vec3 mwCore = vec3(0.46, 0.39, 0.30);
    vec3 mwCol = mix(mwOuter, mwCore, coreWarmth * 0.65);
    float mwIntensity = bandEnv * (0.28 + 0.72 * n1) * (0.65 + 0.55 * n2) * (1.0 - dustLane * 0.74);
    col += mwCol * mwIntensity * (0.14 + 0.22 * uTelescopeMode + 0.16 * uTelescopeZoom);
  }

  // 2. Andromeda Galaxy (M31) — tilted luminous spiral disc + companion M32
  if (dot(dir, uAndromedaDir) > 0.9965) {
    vec2 p = tangentOffset(dir, uAndromedaDir) / 0.028;
    float c = 0.82;
    float s = 0.57;
    vec2 rot = vec2(p.x * c - p.y * s, p.x * s + p.y * c);
    vec2 ell = vec2(rot.x, rot.y * 3.15);
    float r = length(ell);
    if (r < 2.2) {
      float ang = atan(ell.y, ell.x);
      float spiral = 0.5 + 0.5 * sin(ang * 2.0 - log(r + 0.09) * 5.8);
      float dust = 0.5 + 0.5 * sin(ang * 2.0 - log(r + 0.09) * 5.8 + 1.8);
      float core = exp(-r * r * 14.0) * 1.45;
      float disc = exp(-r * 1.95) * (0.58 + 0.42 * spiral) * (1.0 - dust * 0.26 * smoothstep(0.2, 0.9, r));
      vec3 m31Col = mix(vec3(0.62, 0.74, 0.98), vec3(1.0, 0.92, 0.76), clamp(core * 0.85, 0.0, 1.0));
      // Companion dwarf elliptical M32
      float m32r = length(rot - vec2(0.22, -0.34));
      float m32 = exp(-m32r * m32r * 95.0) * 0.65;
      col += (m31Col * (core + disc * 0.52) + vec3(0.96, 0.90, 0.78) * m32) * (0.28 + 0.58 * boost * 0.45);
    }
  }

  // 3. Great Orion Nebula (M42) — glowing rose-magenta & teal emission nebula + Trapezium
  if (dot(dir, uOrionDir) > 0.9972) {
    vec2 p = tangentOffset(dir, uOrionDir) / 0.022;
    float r = length(p);
    if (r < 2.1) {
      float nA = fbm4(vec3(p * 2.6, 1.4));
      float nB = fbm4(vec3(p * 5.4 + vec2(3.1, -2.4), 4.2));
      float wing = exp(-r * 1.65) * smoothstep(0.26, 0.80, nA + 0.18 * (1.0 - r * 0.5));
      float core = exp(-r * r * 6.5) * (0.72 + 0.45 * nB);
      float darkBay = smoothstep(0.45, 0.75, nB) * exp(-length(p - vec2(0.18, 0.14)) * 3.8);
      vec3 outerRose = vec3(0.86, 0.34, 0.56);
      vec3 innerTeal = vec3(0.42, 0.88, 0.94);
      vec3 neb = (outerRose * wing * 0.85 + innerTeal * core * 0.95) * (1.0 - darkBay * 0.62);
      // Trapezium quartet of pinpoint young blue-white stars at core
      float trap =
        exp(-dot(p - vec2(0.02, 0.03), p - vec2(0.02, 0.03)) * 2200.0) +
        exp(-dot(p - vec2(-0.04, 0.01), p - vec2(-0.04, 0.01)) * 2200.0) +
        exp(-dot(p - vec2(0.01, -0.04), p - vec2(0.01, -0.04)) * 2400.0) +
        exp(-dot(p - vec2(-0.02, 0.06), p - vec2(-0.02, 0.06)) * 2600.0);
      col += (neb * (0.26 + 0.45 * boost * 0.5) + vec3(0.86, 0.94, 1.0) * trap * (0.75 + 0.5 * uTelescopeZoom));
    }
  }

  // 4. The Pleiades (M45) — sapphire reflection nebulosity around the Seven Sisters
  if (dot(dir, uPleiadesDir) > 0.9975) {
    vec2 p = tangentOffset(dir, uPleiadesDir) / 0.020;
    float r = length(p);
    if (r < 2.0) {
      float wisps = fbm4(vec3(p * 3.8, 7.2)) * 0.65 + fbm4(vec3(p * 7.8 + vec2(0.0, p.x * 2.0), 2.1)) * 0.35;
      float glow = exp(-r * 1.9) * smoothstep(0.28, 0.78, wisps);
      col += vec3(0.32, 0.58, 1.0) * glow * (0.22 + 0.38 * boost * 0.5);
    }
  }

  // 5. Ring Nebula (M57) — luminous emerald-cyan & rose-coral planetary ring
  if (dot(dir, uRingNebDir) > 0.9988) {
    vec2 p = tangentOffset(dir, uRingNebDir) / 0.0085;
    vec2 ell = vec2(p.x, p.y * 1.28);
    float r = length(ell);
    if (r < 1.9) {
      float ringBand = exp(-pow((r - 0.68) * 4.8, 2.0));
      float innerFill = exp(-r * r * 3.8) * 0.36;
      float outerEdge = exp(-pow((r - 0.86) * 6.5, 2.0));
      float dwarf = exp(-r * r * 320.0) * (0.45 + 0.75 * uTelescopeZoom);
      vec3 ringCol =
        vec3(0.24, 0.90, 0.78) * (ringBand * 0.95 + innerFill) +
        vec3(0.95, 0.38, 0.42) * outerEdge * 0.85 +
        vec3(0.84, 0.93, 1.0) * dwarf;
      col += ringCol * (0.18 + 0.55 * uTelescopeMode + 0.55 * uTelescopeZoom);
    }
  }

  // 6. Hercules Globular Cluster (M13) — shimmering golden-white star swarm
  if (dot(dir, uHerculesDir) > 0.9982) {
    vec2 p = tangentOffset(dir, uHerculesDir) / 0.013;
    float r = length(p);
    if (r < 1.9) {
      float core = exp(-r * r * 7.5);
      float halo = exp(-r * 2.6) * 0.45;
      float gran =
        pow(max(0.0, noise3(vec3(p * 34.0, 3.3))), 5.0) *
        (0.88 + 0.12 * sin(uTime * 2.4 + p.x * 19.0 + p.y * 13.0)) *
        exp(-r * 1.9) *
        (0.4 + 1.4 * uTelescopeZoom);
      col += vec3(1.0, 0.92, 0.76) * ((core * 0.72 + halo * 0.45) * (0.24 + 0.48 * boost * 0.5) + gran * 1.4);
    }
  }

  // 7. Saturn — crisp golden banded planet with tilted icy rings & Cassini Division!
  if (dot(dir, uSaturnDir) > 0.9985) {
    vec2 p = tangentOffset(dir, uSaturnDir) / 0.0046;
    float rGlow = length(p);
    // Subtle naked-eye golden beacon halo
    col += vec3(1.0, 0.90, 0.68) * exp(-rGlow * 1.8) * (0.28 * (1.0 - uTelescopeZoom * 0.65));

    // Ring tilt rotation (~24 deg) & inclination (~22 deg)
    float ct = 0.913;
    float st = 0.407;
    vec2 rp = vec2(p.x * ct - p.y * st, p.x * st + p.y * ct);
    vec2 ringPlane = vec2(rp.x, rp.y * 2.65);
    float rr = length(ringPlane);

    // Oblate planet disc
    vec2 sp = vec2(rp.x, rp.y * 1.11);
    float sr = length(sp);
    float planetMask = 1.0 - smoothstep(0.95, 1.03, sr);

    // Ring structure (C-ring, bright B-ring, dark Cassini Division at r=1.92, A-ring out to 2.38)
    float ringIn = smoothstep(1.24, 1.32, rr);
    float ringOut = 1.0 - smoothstep(2.32, 2.40, rr);
    float cassini = 1.0 - exp(-pow((rr - 1.92) * 18.0, 2.0)) * 0.88;
    float ringBands = 0.78 + 0.22 * sin(rr * 26.0) * 0.5 + 0.18 * smoothstep(1.42, 1.85, rr) * (1.0 - smoothstep(1.85, 2.0, rr));
    float ringAlpha = ringIn * ringOut * cassini * 0.92;

    // Shadow of Saturn cast onto rear-right quadrant of rings
    float ringShadow = 1.0 - smoothstep(0.85, 1.10, length(vec2(rp.x - 0.36, rp.y * 1.11 + 0.14))) * step(0.0, rp.y) * 0.72;
    vec3 ringCol = mix(vec3(0.86, 0.78, 0.62), vec3(1.0, 0.95, 0.82), ringBands) * (0.95 + 0.35 * uTelescopeZoom) * ringShadow;

    // Planet surface bands & sunlit shading
    float sz = sqrt(max(0.0, 1.0 - min(sr * sr, 1.0)));
    vec3 sn = normalize(vec3(sp.x, sp.y, sz));
    float sunLit = clamp(dot(sn, normalize(vec3(-0.32, 0.22, 0.92))), 0.16, 1.0);
    float bands = 0.5 + 0.5 * sin(sp.y * 14.0 + sin(sp.y * 5.0));
    vec3 satCol = mix(vec3(0.82, 0.68, 0.44), vec3(0.98, 0.90, 0.68), bands) * sunLit * (1.15 + 0.35 * uTelescopeZoom);

    // Depth sort: front rings (rp.y < 0) render over planet; rear rings (rp.y >= 0) render behind planet
    vec3 satComposite = vec3(0.0);
    if (rp.y < 0.0) {
      satComposite = mix(satCol * planetMask, ringCol, ringAlpha);
    } else {
      satComposite = mix(ringCol * ringAlpha, satCol, planetMask);
    }
    col += satComposite;
  }

  // 8. Jupiter & 4 Galilean Moons — ochre-cream banded gas giant + 4 equatorial pinpoint moons!
  if (dot(dir, uJupiterDir) > 0.9982) {
    vec2 p = tangentOffset(dir, uJupiterDir) / 0.0052;
    float rGlow = length(p);
    col += vec3(0.98, 0.93, 0.84) * exp(-rGlow * 1.65) * (0.34 * (1.0 - uTelescopeZoom * 0.65));

    float ct = 0.96;
    float st = -0.28;
    vec2 jp = vec2(p.x * ct - p.y * st, p.x * st + p.y * ct);
    vec2 sp = vec2(jp.x, jp.y * 1.065);
    float sr = length(sp);
    float planetMask = 1.0 - smoothstep(0.95, 1.03, sr);
    if (planetMask > 0.001) {
      float sz = sqrt(max(0.0, 1.0 - min(sr * sr, 1.0)));
      vec3 jn = normalize(vec3(sp.x, sp.y, sz));
      float jLit = clamp(dot(jn, normalize(vec3(0.28, 0.16, 0.94))), 0.20, 1.0);
      float belt = sin(sp.y * 15.0 + 0.4 * sin(sp.x * 4.0 + sp.y * 8.0));
      vec3 jCol = mix(vec3(0.76, 0.54, 0.38), vec3(0.98, 0.94, 0.84), smoothstep(-0.45, 0.55, belt));
      // Great Red Spot
      float grs = exp(-dot((sp - vec2(0.28, -0.32)) * vec2(1.0, 1.9), (sp - vec2(0.28, -0.32)) * vec2(1.0, 1.9)) * 28.0);
      jCol = mix(jCol, vec3(0.88, 0.36, 0.24), grs * 0.82);
      col += jCol * jLit * planetMask * (1.22 + 0.32 * uTelescopeZoom);
    }

    // 4 Galilean Moons (Io, Europa, Ganymede, Callisto) aligned along equatorial plane
    float moonVis = 0.22 + 0.95 * uTelescopeZoom;
    float moons =
      exp(-dot(jp - vec2(-1.85, 0.02), jp - vec2(-1.85, 0.02)) * 120.0) +
      exp(-dot(jp - vec2(1.62, -0.02), jp - vec2(1.62, -0.02)) * 130.0) +
      exp(-dot(jp - vec2(2.78, 0.01), jp - vec2(2.78, 0.01)) * 110.0) +
      exp(-dot(jp - vec2(-3.45, -0.01), jp - vec2(-3.45, -0.01)) * 140.0);
    col += vec3(1.0, 0.95, 0.84) * moons * moonVis;
  }

  col *= horizonMask * clearMask * moonOcc;
  float alpha = clamp(max(col.r, max(col.g, col.b)), 0.0, 1.0);
  if (alpha <= 0.002) discard;

  gl_FragColor = vec4(col, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const STAR_VERT = /* glsl */ `
attribute vec3 aColor;
attribute float aSize;
attribute float aPhase;
attribute float aMag;

uniform float uTime;
uniform float uPixelRatio;
uniform float uOvercast;
uniform float uSunAmount;
uniform float uTelescopeMode;
uniform float uTelescopeZoom;
uniform vec3 uMoonDir;

varying vec3 vColor;
varying float vAlpha;
varying float vSpike;

void main() {
  vec3 dir = normalize(position);

  // Horizon extinction, overcast fade & dawn sky washout
  float horizonMask = smoothstep(-0.01, 0.10, dir.y);
  float nightMask = 1.0 - smoothstep(0.0, 0.62, uSunAmount);
  float clearMask = (1.0 - smoothstep(0.06, 0.78, uOvercast * (1.0 - uTelescopeMode * 0.45))) * nightMask;

  // Hide stars directly behind the solid full moon disc
  float moonCos = dot(dir, uMoonDir);
  float moonOcc = smoothstep(0.99875, 0.9981, moonCos);

  // Faint stars blossom smoothly as telescope mode & optical magnification engage
  float magCutoff = 0.42 + uTelescopeMode * 0.32 + uTelescopeZoom * 0.34;
  float magVis = smoothstep(magCutoff + 0.14, magCutoff - 0.18, aMag);

  // Gentle organic scintillation (stronger near horizon, steadier near zenith)
  float horizonTurbulence = mix(0.32, 0.10, clamp(dir.y * 1.4, 0.0, 1.0));
  float twinkle = 1.0 - horizonTurbulence * (0.5 + 0.5 * sin(uTime * (2.1 + fract(aPhase * 7.3) * 3.4) + aPhase * 62.83));

  float brightness = mix(1.0, 0.34, aMag) * (0.72 + 0.38 * uTelescopeMode + 0.42 * uTelescopeZoom);
  vAlpha = horizonMask * clearMask * moonOcc * magVis * twinkle * brightness;
  vColor = aColor;
  vSpike = smoothstep(0.24, 0.0, aMag) * (0.28 + 0.72 * uTelescopeZoom);

  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  float zoomScale = 1.0 + uTelescopeMode * 0.16 + uTelescopeZoom * 0.38;
  gl_PointSize = clamp(aSize * zoomScale * uPixelRatio, 1.15, 11.5);
  gl_Position = projectionMatrix * mvPosition;
}
`;

const STAR_FRAG = /* glsl */ `
varying vec3 vColor;
varying float vAlpha;
varying float vSpike;

void main() {
  if (vAlpha <= 0.008) discard;
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(p, p);
  if (r2 > 1.0) discard;

  // Crisp Airy-disc pinpoint core + soft halo
  float core = exp(-r2 * 14.0);
  float halo = exp(-r2 * 3.6) * 0.36;

  // Subtle 4-point refractor diffraction spikes on the brightest 1st-magnitude stars
  float sx = exp(-abs(p.y) * 14.0) * exp(-abs(p.x) * 2.8);
  float sy = exp(-abs(p.x) * 14.0) * exp(-abs(p.y) * 2.8);
  float spikes = (sx + sy) * 0.42 * vSpike;

  float energy = (core + halo + spikes) * vAlpha;
  vec3 col = mix(vColor, vec3(1.0), core * 0.55) * energy;
  gl_FragColor = vec4(col, clamp(energy, 0.0, 1.0));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const CORONA_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const CORONA_FRAG = /* glsl */ `
uniform vec3 uMoonTint;
uniform float uOvercast;
uniform float uSunAmount;
uniform float uTelescopeMode;
varying vec2 vUv;

void main() {
  float nightMask = 1.0 - smoothstep(0.0, 0.55, uSunAmount);
  float clearMask = (1.0 - smoothstep(0.05, 0.85, uOvercast * (1.0 - uTelescopeMode * 0.35))) * nightMask;
  if (clearMask <= 0.002) discard;

  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r >= 1.0) discard;

  float edgeFade = smoothstep(1.0, 0.22, r);
  float innerGlow = exp(-r * 6.0) * (0.72 + 0.16 * uTelescopeMode);
  float outerHalo = exp(-r * 2.3) * 0.23;
  float mistRing = smoothstep(0.55, 0.22, abs(r - 0.34)) * 0.042;

  float glow = (innerGlow + outerHalo + mistRing) * edgeFade * clearMask;
  if (glow <= 0.001) discard;

  vec3 col = mix(vec3(0.52, 0.70, 0.98), uMoonTint, 0.48) * glow;
  gl_FragColor = vec4(col, glow);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const MOON_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const MOON_FRAG = /* glsl */ `
uniform vec3 uMoonTint;
uniform float uOvercast;
uniform float uSunAmount;
uniform float uTelescopeMode;
uniform float uTelescopeZoom;
varying vec2 vUv;

float hash3(vec3 p) {
  p = fract(p * vec3(443.897, 441.423, 437.195));
  p += dot(p, p.yzx + 19.19);
  return fract((p.x + p.y) * p.z);
}

float noise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);

  float n000 = hash3(i);
  float n100 = hash3(i + vec3(1.0, 0.0, 0.0));
  float n010 = hash3(i + vec3(0.0, 1.0, 0.0));
  float n110 = hash3(i + vec3(1.0, 1.0, 0.0));
  float n001 = hash3(i + vec3(0.0, 0.0, 1.0));
  float n101 = hash3(i + vec3(1.0, 0.0, 1.0));
  float n011 = hash3(i + vec3(0.0, 1.0, 1.0));
  float n111 = hash3(i + vec3(1.0, 1.0, 1.0));

  float nx00 = mix(n000, n100, f.x);
  float nx10 = mix(n010, n110, f.x);
  float nx01 = mix(n001, n101, f.x);
  float nx11 = mix(n011, n111, f.x);
  float nxy0 = mix(nx00, nx10, f.y);
  float nxy1 = mix(nx01, nx11, f.y);
  return mix(nxy0, nxy1, f.z);
}

float fbm3(vec3 p) {
  float sum = 0.0;
  float amp = 0.5;
  for (int i = 0; i < 5; i++) {
    sum += amp * noise3(p);
    p = p * 2.04 + vec3(13.7, -9.2, 5.1);
    amp *= 0.5;
  }
  return sum;
}

float craterLayer(vec3 p, float scale) {
  vec3 sp = p * scale;
  vec3 ip = floor(sp);
  vec3 fp = fract(sp);
  float best = 1.0;
  float secondBest = 1.0;
  for (int z = -1; z <= 1; z++) {
    for (int y = -1; y <= 1; y++) {
      for (int x = -1; x <= 1; x++) {
        vec3 o = vec3(float(x), float(y), float(z));
        vec3 rnd = vec3(
          hash3(ip + o + vec3(1.1, 0.0, 0.0)),
          hash3(ip + o + vec3(0.0, 2.3, 0.0)),
          hash3(ip + o + vec3(0.0, 0.0, 3.7))
        );
        vec3 d = o + 0.2 + 0.6 * rnd - fp;
        float dist = dot(d, d);
        if (dist < best) {
          secondBest = best;
          best = dist;
        } else if (dist < secondBest) {
          secondBest = dist;
        }
      }
    }
  }
  float r = sqrt(best);
  float bowl = smoothstep(0.0, 0.36, r);
  float rim = exp(-pow((r - 0.37) * 9.0, 2.0)) * 0.28;
  float peak = exp(-r * r * 140.0) * 0.14;
  return (bowl - 0.85) * 0.19 + rim + peak;
}

void main() {
  float nightMask = 1.0 - smoothstep(0.0, 0.50, uSunAmount);
  float clearMask = (1.0 - smoothstep(0.10, 0.78, uOvercast * (1.0 - uTelescopeMode * 0.35))) * nightMask;
  if (clearMask <= 0.002) discard;

  vec2 p = vUv * 2.0 - 1.0;
  float r2 = dot(p, p);
  float r = sqrt(r2);

  // Smooth anti-aliased silhouette edge
  float discAlpha = (1.0 - smoothstep(0.982, 1.0, r)) * clearMask;
  if (discAlpha <= 0.002) discard;

  float nz = sqrt(max(0.0, 1.0 - min(r2, 1.0)));
  vec3 n = normalize(vec3(p.x, p.y, nz));

  // Domain-warped lunar maria (dark basalt plains vs bright highlands)
  vec3 warp = vec3(
    fbm3(n * 2.3 + vec3(2.1, -1.4, 0.8)),
    fbm3(n * 2.3 + vec3(-3.5, 4.2, 1.7)),
    fbm3(n * 2.3 + vec3(0.9, 2.8, -3.1))
  );
  float mariaRaw = fbm3(n * 2.7 + (warp - 0.5) * 1.15);

  // Classic near-side mare distribution bias (Mare Imbrium, Serenitatis, Tranquillitatis, Oceanus Procellarum)
  float basinBias =
    smoothstep(-0.35, 0.55, n.y * 0.65 - n.x * 0.38) * 0.14 +
    exp(-dot(p - vec2(0.42, 0.24), p - vec2(0.42, 0.24)) * 12.0) * 0.22 +
    exp(-dot(p - vec2(-0.34, 0.28), p - vec2(-0.34, 0.28)) * 7.5) * 0.18 +
    exp(-dot(p - vec2(0.16, 0.12), p - vec2(0.16, 0.12)) * 15.0) * 0.14;
  float mariaMask = smoothstep(0.46, 0.62, mariaRaw + basinBias - 0.08);

  // Multi-scale craters + telescopic micro-crater layer + Tycho & Copernicus ray bursts
  float craters =
    craterLayer(n, 5.5) * 0.72 +
    craterLayer(n + vec3(4.2), 11.5) * 0.48;
  if (uTelescopeZoom > 0.05) {
    craters += craterLayer(n + vec3(-2.8, 5.1, 1.3), 23.0) * 0.36 * uTelescopeZoom;
  }

  vec2 tychoDelta = p - vec2(-0.16, -0.58);
  float tychoDist = length(tychoDelta);
  float tychoAngle = atan(tychoDelta.y, tychoDelta.x);
  float rays = pow(max(0.0, sin(tychoAngle * 11.0 + sin(tychoAngle * 5.0) * 1.6)), 6.0);
  float tychoRays = rays * exp(-tychoDist * 2.4) * smoothstep(0.025, 0.11, tychoDist) * 0.26;

  vec2 copDelta = p - vec2(-0.32, 0.14);
  float copDist = length(copDelta);
  float copAng = atan(copDelta.y, copDelta.x);
  float copRays = pow(max(0.0, sin(copAng * 9.0 + 1.2)), 5.0) * exp(-copDist * 4.5) * smoothstep(0.02, 0.08, copDist) * 0.18;

  float fineGrain = (fbm3(n * (18.0 + 14.0 * uTelescopeZoom)) - 0.5) * (0.12 + 0.08 * uTelescopeZoom);

  vec3 highlandCol = vec3(0.98, 0.99, 1.02);
  vec3 mareCol = vec3(0.48, 0.54, 0.64);
  vec3 surface = mix(highlandCol, mareCol, mariaMask);
  surface += vec3(craters + fineGrain + tychoRays + copRays);
  surface = clamp(surface, vec3(0.30), vec3(1.22));

  // Subtle spherical limb darkening + luminous full-moon radiance
  float limb = pow(clamp(nz, 0.02, 1.0), 0.22);
  float brightnessMul = 1.82 + 0.24 * uTelescopeMode;
  vec3 moonRadiance = surface * mix(vec3(0.95, 0.97, 1.02), uMoonTint, 0.24) * limb * brightnessMul;

  // Soft sliver of atmospheric glow right outside the crisp lunar limb
  float edgeHalo = smoothstep(1.0, 0.93, r) * 0.12 * clearMask;
  moonRadiance += uMoonTint * edgeHalo * (1.0 - discAlpha);

  gl_FragColor = vec4(moonRadiance, discAlpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const SUN_CORONA_FRAG = /* glsl */ `
uniform float uTime;
uniform float uOvercast;
uniform float uSunAmount;
varying vec2 vUv;

void main() {
  float sunVis = smoothstep(0.18, 0.85, uSunAmount) * (1.0 - smoothstep(0.06, 0.86, uOvercast));
  if (sunVis <= 0.002) discard;

  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r >= 1.0) discard;

  float edgeFade = smoothstep(1.0, 0.16, r);
  float innerBloom = exp(-r * 7.6) * 1.25;
  float midAureole = exp(-r * 3.1) * 0.44;
  float outerScatter = exp(-r * 1.55) * 0.14;

  // Subtle breathing crepuscular sunrise rays
  float ang = atan(p.y, p.x);
  float rayWaveA = 0.5 + 0.5 * sin(ang * 8.0 + uTime * 0.06);
  float rayWaveB = 0.5 + 0.5 * sin(ang * 13.0 - uTime * 0.04 + 1.7);
  float rays = pow(rayWaveA * 0.58 + rayWaveB * 0.42, 3.0) * exp(-r * 4.2) * smoothstep(0.06, 0.20, r) * 0.15;

  float glow = (innerBloom + midAureole + outerScatter + rays) * edgeFade * sunVis;
  if (glow <= 0.001) discard;

  vec3 innerCol = vec3(1.0, 0.94, 0.78);
  vec3 midCol = vec3(1.0, 0.73, 0.38);
  vec3 outerCol = vec3(0.96, 0.52, 0.32);
  vec3 tint = mix(innerCol, midCol, smoothstep(0.05, 0.34, r));
  tint = mix(tint, outerCol, smoothstep(0.32, 0.82, r));

  vec3 col = tint * glow;
  gl_FragColor = vec4(col, clamp(glow, 0.0, 1.0));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const SUN_FRAG = /* glsl */ `
uniform float uTime;
uniform float uOvercast;
uniform float uSunAmount;
uniform float uTelescopeZoom;
varying vec2 vUv;

float sunHash(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.53);
  return fract(p.x * p.y);
}

float sunNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = sunHash(i);
  float b = sunHash(i + vec2(1.0, 0.0));
  float c = sunHash(i + vec2(0.0, 1.0));
  float d = sunHash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

void main() {
  float sunVis = smoothstep(0.28, 0.90, uSunAmount) * (1.0 - smoothstep(0.14, 0.84, uOvercast));
  if (sunVis <= 0.002) discard;

  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r >= 1.0) discard;

  // Crisp solar photosphere core inside r <= 0.64 surrounded by fiery chromospheric bloom
  float rDisc = r / 0.64;
  float discMask = 1.0 - smoothstep(0.955, 1.02, rDisc);
  float mu = sqrt(max(0.0, 1.0 - min(rDisc * rDisc, 1.0)));

  // Subtle photospheric granulation (sharper when peering through the observatory telescope)
  float granA = sunNoise(p * (14.0 + 14.0 * uTelescopeZoom) + vec2(uTime * 0.08, -uTime * 0.05));
  float granB = sunNoise(p * (28.0 + 22.0 * uTelescopeZoom) - vec2(uTime * 0.06, uTime * 0.09));
  float gran = (granA * 0.6 + granB * 0.4 - 0.5) * (0.06 + 0.14 * uTelescopeZoom);

  // Astrophysical limb darkening: blinding white-cream core warming to golden-orange at the solar limb
  float limb = pow(clamp(mu, 0.02, 1.0), 0.44);
  vec3 coreCol = vec3(3.4, 2.98, 2.28);
  vec3 limbCol = vec3(2.35, 1.24, 0.36);
  vec3 photosphere = mix(limbCol, coreCol, limb) * (1.0 + gran);

  // Soft incandescent chromosphere bloom right outside the disc edge
  float rimBloom = exp(-max(0.0, rDisc - 0.90) * 5.2) * (1.0 - smoothstep(0.64, 1.0, r));
  vec3 bloomCol = vec3(1.85, 1.05, 0.42) * rimBloom * 0.72;

  float alpha = clamp(max(discMask, rimBloom * 0.85) * sunVis, 0.0, 1.0);
  if (alpha <= 0.002) discard;

  vec3 col = mix(bloomCol, photosphere, discMask);
  gl_FragColor = vec4(col, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const CLOUDS_VERT = /* glsl */ `
varying vec3 vLocalDir;
void main() {
  vLocalDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const CLOUDS_FRAG = /* glsl */ `
uniform float uTime;
uniform vec3 uMoonDir;
uniform vec3 uSkyColor;
uniform vec3 uMoonTint;
uniform float uOvercast;
uniform float uSunAmount;
uniform float uTelescopeMode;
uniform float uTelescopeZoom;

varying vec3 vLocalDir;

vec3 mod289_3(vec3 x) {
  return x - floor(x * (1.0 / 289.0)) * 289.0;
}

vec2 mod289_2(vec2 x) {
  return x - floor(x * (1.0 / 289.0)) * 289.0;
}

vec3 permute3(vec3 x) {
  return mod289_3(((x * 34.0) + 1.0) * x);
}

// Smooth C2-continuous 2D simplex gradient noise in [0, 1]
float snoise2(vec2 v) {
  const vec4 C = vec4(
    0.211324865405187,  // (3.0 - sqrt(3.0)) / 6.0
    0.366025403784439,  // 0.5 * (sqrt(3.0) - 1.0)
   -0.577350269189626,  // -1.0 + 2.0 * C.x
    0.024390243902439   // 1.0 / 41.0
  );
  vec2 i = floor(v + dot(v, C.yy));
  vec2 x0 = v - i + dot(i, C.xx);

  vec2 i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec4 x12 = x0.xyxy + C.xxzz;
  x12.xy -= i1;

  i = mod289_2(i);
  vec3 p = permute3(permute3(i.y + vec3(0.0, i1.y, 1.0)) + i.x + vec3(0.0, i1.x, 1.0));

  vec3 m = max(0.5 - vec3(dot(x0, x0), dot(x12.xy, x12.xy), dot(x12.zw, x12.zw)), 0.0);
  m = m * m;
  m = m * m;

  vec3 x = 2.0 * fract(p * C.www) - 1.0;
  vec3 h = abs(x) - 0.5;
  vec3 ox = floor(x + 0.5);
  vec3 a0 = x - ox;

  m *= 1.79284291400159 - 0.85373472095314 * (a0 * a0 + h * h);

  vec3 g;
  g.x = a0.x * x0.x + h.x * x0.y;
  g.yz = a0.yz * x12.xz + h.yz * x12.yw;
  return 0.5 + 0.5 * (130.0 * dot(m, g));
}

float fbmSmooth4(vec2 p) {
  float sum = 0.0;
  float norm = 0.0;
  float amp = 0.54;
  mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
  for (int i = 0; i < 4; i++) {
    sum += amp * snoise2(p);
    norm += amp;
    p = rot * p * 1.92 + vec2(11.3, 19.7);
    amp *= 0.42;
  }
  return sum / norm;
}

float fbmSmooth3(vec2 p) {
  float sum = 0.0;
  float norm = 0.0;
  float amp = 0.58;
  mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
  for (int i = 0; i < 3; i++) {
    sum += amp * snoise2(p);
    norm += amp;
    p = rot * p * 1.88 + vec2(-14.2, 23.4);
    amp *= 0.40;
  }
  return sum / norm;
}

void main() {
  vec3 dir = normalize(vLocalDir);

  // Silky gradual horizon fade into city atmospheric fog
  float horizonMask = smoothstep(0.01, mix(0.28, 0.14, uOvercast), dir.y);
  if (horizonMask <= 0.002) discard;

  // Perspective cloud deck projection with generous horizon softening to avoid band compression
  vec2 projUv = dir.xz / (max(dir.y, 0.05) + 0.25);

  float driftScale = 1.0 + uOvercast * 1.15;

  // Layer 1: Broad, velvety drifting cloud banks (or full stratus blanket in overcast rain)
  vec2 driftA = vec2(uTime * 0.018 * driftScale, uTime * 0.007 * driftScale) + vec2(0.24, -0.15);
  vec2 pA = projUv * mix(0.44, 0.54, uOvercast) + driftA;
  vec2 warpA = vec2(
    snoise2(pA * 0.55 - driftA * 0.25),
    snoise2(pA * 0.55 + vec2(5.2, -3.8) + driftA * 0.18)
  ) - 0.5;
  float baseA = fbmSmooth4(pA + warpA * 0.34);
  float densityA = smoothstep(0.35, 0.78, baseA);
  densityA = densityA * densityA * (3.0 - 2.0 * densityA);

  // Layer 2: Soft translucent high-altitude mist veil / heavy under-deck rain clouds
  vec2 driftB = vec2(uTime * 0.028 * driftScale, -uTime * 0.009 * driftScale) + vec2(-0.32, 0.21);
  vec2 pB = projUv * mix(0.68, 0.92, uOvercast) + driftB + vec2(7.4, -3.9);
  float baseB = fbmSmooth3(pB);
  float densityB = smoothstep(0.36, 0.82, baseB) * 0.48;

  float clearCover = clamp(densityA + densityB * (1.0 - densityA * 0.6), 0.0, 0.86);
  // Full overcast nimbostratus cloud deck with rolling thickness variations
  float overcastBillow = clamp(baseA * 0.68 + baseB * 0.42, 0.0, 1.0);
  float overcastCover = mix(0.88, 1.0, smoothstep(0.22, 0.82, overcastBillow));
  float cloudCover = mix(clearCover, overcastCover, uOvercast);

  // Gently thin clear-sky clouds while observing through the mountain observatory telescope
  float telescopeThin = mix(1.0, mix(0.32, 0.10, uTelescopeZoom), uTelescopeMode * (1.0 - uOvercast * 0.65));
  float alpha = cloudCover * horizonMask * telescopeThin;
  if (alpha <= 0.003) discard;

  // Smooth Mie forward scattering & soft silver-lining around the moon (heavily diffused when overcast)
  float cosMoon = clamp(dot(dir, normalize(uMoonDir)), -1.0, 1.0);
  float nearMoon = pow(max(cosMoon, 0.0), 12.0);
  float wideHalo = pow(max(cosMoon, 0.0), 2.8);
  float overcastDiffuseGlow = pow(max(cosMoon, 0.0), 2.0) * 0.10 * uOvercast;

  // Continuous optical thickness curves (no sharp contour rings)
  float belly = smoothstep(0.12, 0.92, cloudCover);
  float softFringe = smoothstep(0.02, 0.46, cloudCover) * (1.0 - smoothstep(0.34, 0.96, cloudCover));

  vec3 nightCloudDark = uSkyColor * 0.58 + vec3(0.024, 0.032, 0.050);
  vec3 nightCloudRim = uSkyColor * 1.12 + uMoonTint * 0.14;
  vec3 nightClearBase = mix(nightCloudRim, nightCloudDark, belly);

  // Dawn-lit clouds: warm peach-gold rims facing the rising sun, rosy-mauve bellies away from sun
  float sunFacing = pow(0.5 + 0.5 * cosMoon, 1.55);
  vec3 dawnCloudDark = mix(vec3(0.24, 0.24, 0.34), vec3(0.46, 0.33, 0.36), sunFacing * 0.65);
  vec3 dawnCloudRim = mix(vec3(0.76, 0.58, 0.56), vec3(1.08, 0.78, 0.52), sunFacing);
  vec3 dawnClearBase = mix(dawnCloudRim, dawnCloudDark, belly);
  vec3 clearCloudBase = mix(nightClearBase, dawnClearBase, uSunAmount);

  // Overcast brooding slate-gray stratus shading (brighter pewter-warm morning stratus at dawn)
  vec3 nightOvercastDark = uSkyColor * 0.62 + vec3(0.032, 0.038, 0.048);
  vec3 nightOvercastLight = uSkyColor * 1.28 + vec3(0.088, 0.098, 0.115);
  vec3 dawnOvercastDark = uSkyColor * 0.72 + vec3(0.055, 0.060, 0.072);
  vec3 dawnOvercastLight = uSkyColor * 1.18 + vec3(0.15, 0.14, 0.13);
  vec3 overcastDark = mix(nightOvercastDark, dawnOvercastDark, uSunAmount);
  vec3 overcastLight = mix(nightOvercastLight, dawnOvercastLight, uSunAmount);
  float overcastShade = smoothstep(0.22, 0.82, overcastBillow);
  vec3 overcastBase = mix(overcastLight, overcastDark, overcastShade);
  float horizonCityGlow = (1.0 - smoothstep(0.05, 0.48, dir.y)) * uOvercast;
  overcastBase += mix(vec3(0.048, 0.052, 0.062), vec3(0.075, 0.068, 0.064), uSunAmount) * horizonCityGlow;

  vec3 cloudBase = mix(clearCloudBase, overcastBase, uOvercast);

  float scatterAtten = 1.0 - uOvercast * 0.88;
  vec3 scatterTint = mix(uMoonTint, vec3(1.22, 0.84, 0.46), uSunAmount);
  vec3 silverScatter = scatterTint * (
    nearMoon * (0.28 + 0.72 * softFringe) +
    wideHalo * (0.08 + 0.18 * softFringe)
  ) * scatterAtten * (1.0 + 0.35 * uSunAmount);
  vec3 moonTranslucency = scatterTint * nearMoon * exp(-cloudCover * 1.75) * (0.34 + 0.24 * uSunAmount) * scatterAtten;
  vec3 overcastGlowTint = mix(vec3(0.58, 0.64, 0.74), vec3(0.95, 0.86, 0.72), uSunAmount);
  vec3 overcastGlow = overcastGlowTint * overcastDiffuseGlow * (1.15 - overcastShade * 0.5) * (1.0 + 0.75 * uSunAmount);

  vec3 finalColor = cloudBase + silverScatter + moonTranslucency + overcastGlow;
  finalColor = mix(uSkyColor, finalColor, horizonMask);

  gl_FragColor = vec4(finalColor, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function createMoonSky(moonDirection: THREE.Vector3): MoonSkySystem {
  const group = new THREE.Group();
  const normDir = moonDirection.clone().normalize();
  const moonCompassDeg =
    (((Math.atan2(normDir.x, -normDir.z) * 180) / Math.PI) % 360 + 360) % 360;
  const moonAltDeg = (Math.asin(THREE.MathUtils.clamp(normDir.y, -1, 1)) * 180) / Math.PI;

  const saturnDir = celestialDirFromAltAz(218, 41);
  const jupiterDir = celestialDirFromAltAz(92, 29);
  const andromedaDir = celestialDirFromAltAz(318, 52);
  const orionDir = celestialDirFromAltAz(184, 24);
  const pleiadesDir = celestialDirFromAltAz(268, 56);
  const ringNebDir = celestialDirFromAltAz(14, 64);
  const herculesDir = celestialDirFromAltAz(128, 61);

  const celestialTargets: CelestialTarget[] = [
    {
      id: 'moon',
      name: 'Full Moon',
      subtitle: 'Mare Imbrium & Tycho Rays',
      dir: normDir.clone(),
      compassDeg: moonCompassDeg,
      altDeg: moonAltDeg,
      detectRadiusRad: 0.085,
    },
    {
      id: 'saturn',
      name: 'Saturn',
      subtitle: 'Ringed Giant & Cassini Division',
      dir: saturnDir.clone(),
      compassDeg: 218,
      altDeg: 41,
      detectRadiusRad: 0.055,
    },
    {
      id: 'jupiter',
      name: 'Jupiter',
      subtitle: 'Great Red Spot & 4 Galilean Moons',
      dir: jupiterDir.clone(),
      compassDeg: 92,
      altDeg: 29,
      detectRadiusRad: 0.055,
    },
    {
      id: 'andromeda',
      name: 'Andromeda Galaxy (M31)',
      subtitle: 'Spiral Galaxy & Companion M32',
      dir: andromedaDir.clone(),
      compassDeg: 318,
      altDeg: 52,
      detectRadiusRad: 0.06,
    },
    {
      id: 'orion',
      name: 'Great Orion Nebula (M42)',
      subtitle: 'Emission Nebula & Trapezium',
      dir: orionDir.clone(),
      compassDeg: 184,
      altDeg: 24,
      detectRadiusRad: 0.06,
    },
    {
      id: 'pleiades',
      name: 'The Pleiades (M45)',
      subtitle: 'Seven Sisters Reflection Cluster',
      dir: pleiadesDir.clone(),
      compassDeg: 268,
      altDeg: 56,
      detectRadiusRad: 0.06,
    },
    {
      id: 'ring_nebula',
      name: 'Ring Nebula (M57)',
      subtitle: 'Planetary Nebula in Lyra',
      dir: ringNebDir.clone(),
      compassDeg: 14,
      altDeg: 64,
      detectRadiusRad: 0.055,
    },
    {
      id: 'hercules',
      name: 'Hercules Cluster (M13)',
      subtitle: 'Globular Star Cluster',
      dir: herculesDir.clone(),
      compassDeg: 128,
      altDeg: 61,
      detectRadiusRad: 0.055,
    },
  ];

  const sunTarget: CelestialTarget = {
    id: 'sun',
    name: 'Morning Sun',
    subtitle: 'Solar Photosphere & Dawn Corona',
    dir: normDir.clone(),
    compassDeg: moonCompassDeg,
    altDeg: moonAltDeg,
    detectRadiusRad: 0.085,
  };

  const uMoonTint = { value: new THREE.Color(0xd2e4ff) };
  const uSkyColor = { value: new THREE.Color(0x070b14) };
  const uTime = { value: 0 };
  const uMoonDir = { value: normDir.clone() };
  const uOvercast = { value: 0 };
  const uSunAmount = { value: 0 };
  const uTelescopeMode = { value: 0 };
  const uTelescopeZoom = { value: 0 };
  const uPixelRatio = {
    value: typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1,
  };

  // Scale sky dome & lunar planes uniformly so distant ocean landmarks & snow-capped mountains
  // (up to 11km radius / ~19km across-map view) always render cleanly in front of clouds, moon & stars
  const SKY_SCALE = 42;

  // 0. Atmospheric Dawn Sky Dome (warm sunrise gradient behind clouds & sun; hidden at night)
  const skyDomeGeo = new THREE.SphereGeometry(605 * SKY_SCALE, 48, 28);
  const skyDomeMat = new THREE.ShaderMaterial({
    vertexShader: SKY_DOME_VERT,
    fragmentShader: SKY_DOME_FRAG,
    uniforms: {
      uMoonDir,
      uSkyColor,
      uSunAmount,
      uOvercast,
    },
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    fog: false,
    toneMapped: true,
  });
  const skyDomeMesh = new THREE.Mesh(skyDomeGeo, skyDomeMat);
  skyDomeMesh.frustumCulled = false;
  skyDomeMesh.renderOrder = -50;
  skyDomeMesh.visible = false;
  group.add(skyDomeMesh);

  // 0A. Deep-Sky Celestial Dome (Milky Way, Nebulae, Galaxies, Saturn & Jupiter)
  const deepSkyGeo = new THREE.SphereGeometry(595 * SKY_SCALE, 56, 32);
  const deepSkyMat = new THREE.ShaderMaterial({
    vertexShader: DEEP_SKY_VERT,
    fragmentShader: DEEP_SKY_FRAG,
    uniforms: {
      uTime,
      uOvercast,
      uSunAmount,
      uTelescopeMode,
      uTelescopeZoom,
      uMoonDir,
      uSaturnDir: { value: saturnDir },
      uJupiterDir: { value: jupiterDir },
      uAndromedaDir: { value: andromedaDir },
      uOrionDir: { value: orionDir },
      uPleiadesDir: { value: pleiadesDir },
      uRingNebDir: { value: ringNebDir },
      uHerculesDir: { value: herculesDir },
    },
    side: THREE.BackSide,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    depthTest: true,
    fog: false,
    toneMapped: true,
  });
  const deepSkyMesh = new THREE.Mesh(deepSkyGeo, deepSkyMat);
  deepSkyMesh.frustumCulled = false;
  deepSkyMesh.renderOrder = -40;
  group.add(deepSkyMesh);

  // 0B. 3D Pinpoint Starfield (~6,800 seeded stars + recognizable constellations & Pleiades cluster)
  const rng = mulberry32(19360412);
  const STAR_RADIUS = 585 * SKY_SCALE;

  // Named landmark constellation & cluster stars: [compassDeg, altDeg, r, g, b, size, mag]
  const featuredStars: Array<[number, number, number, number, number, number, number]> = [
    // Orion (framing M42 at Az 184, Alt 24)
    [176.5, 36.2, 1.0, 0.72, 0.52, 5.4, 0.02], // Betelgeuse (amber-red supergiant)
    [188.2, 35.4, 0.80, 0.88, 1.0, 4.2, 0.08], // Bellatrix
    [181.6, 28.2, 0.82, 0.90, 1.0, 4.4, 0.06], // Alnitak (Belt)
    [184.0, 28.8, 0.84, 0.92, 1.0, 4.6, 0.05], // Alnilam (Belt)
    [186.4, 29.4, 0.82, 0.90, 1.0, 4.2, 0.08], // Mintaka (Belt)
    [178.4, 19.6, 0.86, 0.92, 1.0, 4.0, 0.10], // Saiph
    [191.2, 18.8, 0.76, 0.88, 1.0, 5.5, 0.01], // Rigel (brilliant blue-white)
    // Pleiades Seven Sisters (clustered tightly around Az 268, Alt 56)
    [268.0, 56.0, 0.74, 0.88, 1.0, 4.6, 0.04], // Alcyone
    [266.9, 55.6, 0.76, 0.90, 1.0, 3.8, 0.12], // Atlas
    [267.1, 55.9, 0.78, 0.91, 1.0, 3.3, 0.18], // Pleione
    [268.8, 56.5, 0.75, 0.89, 1.0, 4.0, 0.10], // Electra
    [268.5, 56.9, 0.76, 0.90, 1.0, 4.1, 0.09], // Maia
    [268.3, 55.5, 0.74, 0.88, 1.0, 3.9, 0.11], // Merope
    [269.1, 56.8, 0.78, 0.91, 1.0, 3.6, 0.15], // Taygeta
    // Ursa Major / Big Dipper (Northern sky)
    [346.0, 42.0, 1.0, 0.91, 0.74, 4.6, 0.05], // Dubhe
    [347.5, 36.8, 0.92, 0.96, 1.0, 4.1, 0.09], // Merak
    [354.5, 35.8, 0.94, 0.97, 1.0, 4.0, 0.10], // Phecda
    [355.2, 41.0, 0.95, 0.97, 1.0, 3.5, 0.16], // Megrez
    [2.5, 43.2, 0.90, 0.95, 1.0, 4.6, 0.05], // Alioth
    [8.2, 45.2, 0.92, 0.96, 1.0, 4.2, 0.08], // Mizar
    [15.4, 43.6, 0.80, 0.90, 1.0, 4.5, 0.06], // Alkaid
    [0.0, 46.5, 1.0, 0.96, 0.86, 4.8, 0.04], // Polaris
    // Cassiopeia W-shape (NW sky near Andromeda)
    [312.0, 62.5, 0.98, 0.92, 0.78, 4.3, 0.08],
    [318.2, 60.2, 1.0, 0.86, 0.66, 4.4, 0.07],
    [323.5, 63.0, 0.82, 0.90, 1.0, 4.5, 0.06],
    [329.8, 60.8, 0.90, 0.94, 1.0, 4.0, 0.10],
    [335.4, 63.6, 0.86, 0.92, 1.0, 3.8, 0.13],
    // Cygnus Northern Cross (High North-East along Milky Way)
    [22.0, 69.0, 0.90, 0.95, 1.0, 5.2, 0.02], // Deneb
    [16.0, 63.2, 0.98, 0.94, 0.82, 4.4, 0.07], // Sadr
    [6.5, 56.5, 1.0, 0.84, 0.60, 4.1, 0.10], // Albireo
    [25.5, 59.8, 0.96, 0.88, 0.72, 4.0, 0.11], // Gienah
    [8.8, 68.5, 0.84, 0.91, 1.0, 3.9, 0.12], // Fawaris
    // Bright seasonal guide beacons
    [164.0, 16.5, 0.84, 0.93, 1.0, 5.8, 0.0], // Sirius
    [138.0, 48.0, 1.0, 0.80, 0.56, 5.3, 0.01], // Arcturus
    [52.0, 58.0, 0.84, 0.93, 1.0, 5.2, 0.01], // Vega
    [244.0, 31.0, 1.0, 0.93, 0.76, 5.0, 0.03], // Capella
    [206.0, 22.0, 1.0, 0.70, 0.48, 4.8, 0.04], // Aldebaran
  ];

  const RANDOM_STAR_COUNT = 6800;
  const totalStars = featuredStars.length + RANDOM_STAR_COUNT;
  const starPositions = new Float32Array(totalStars * 3);
  const starColors = new Float32Array(totalStars * 3);
  const starSizes = new Float32Array(totalStars);
  const starPhases = new Float32Array(totalStars);
  const starMags = new Float32Array(totalStars);

  // Spectral palette (realistic O/B/A/F/G/K/M blackbody star colors)
  const spectralPalette: ReadonlyArray<[number, number, number]> = [
    [0.68, 0.82, 1.0], // O/B sapphire-white
    [0.82, 0.90, 1.0], // B/A blue-white
    [0.96, 0.97, 1.0], // A pure white
    [1.0, 0.96, 0.86], // F/G pale cream-gold
    [1.0, 0.88, 0.68], // K warm amber
    [1.0, 0.72, 0.52], // M soft orange-red giant
  ];

  let sIdx = 0;
  for (let i = 0; i < featuredStars.length; i++) {
    const [azDeg, altDeg, r, g, b, sz, mag] = featuredStars[i];
    const d = celestialDirFromAltAz(azDeg, altDeg);
    starPositions[sIdx * 3] = d.x * STAR_RADIUS;
    starPositions[sIdx * 3 + 1] = d.y * STAR_RADIUS;
    starPositions[sIdx * 3 + 2] = d.z * STAR_RADIUS;
    starColors[sIdx * 3] = r;
    starColors[sIdx * 3 + 1] = g;
    starColors[sIdx * 3 + 2] = b;
    starSizes[sIdx] = sz;
    starPhases[sIdx] = rng();
    starMags[sIdx] = mag;
    sIdx++;
  }

  // Galactic plane normal for concentrating extra faint stars along the Milky Way arch
  const galPole = new THREE.Vector3(-0.62, 0.54, -0.57).normalize();
  const galU = new THREE.Vector3(0, 1, 0).cross(galPole).normalize();
  const galV = new THREE.Vector3().crossVectors(galPole, galU).normalize();
  const tmpStarDir = new THREE.Vector3();

  for (let i = 0; i < RANDOM_STAR_COUNT; i++) {
    // 32% of random stars concentrate gently along the Milky Way band for rich telescopic sweeping!
    if (i < RANDOM_STAR_COUNT * 0.32) {
      const lon = rng() * Math.PI * 2;
      const lat = (rng() + rng() + rng() - 1.5) * 0.28;
      const cl = Math.cos(lat);
      tmpStarDir
        .set(0, 0, 0)
        .addScaledVector(galU, Math.cos(lon) * cl)
        .addScaledVector(galV, Math.sin(lon) * cl)
        .addScaledVector(galPole, Math.sin(lat))
        .normalize();
      if (tmpStarDir.y < 0.01) tmpStarDir.y = Math.abs(tmpStarDir.y) + 0.01;
      tmpStarDir.normalize();
    } else {
      const u = rng();
      const sinAlt = 0.015 + u * 0.985;
      const cosAlt = Math.sqrt(Math.max(0, 1 - sinAlt * sinAlt));
      const az = rng() * Math.PI * 2;
      tmpStarDir.set(Math.sin(az) * cosAlt, sinAlt, Math.cos(az) * cosAlt);
    }

    starPositions[sIdx * 3] = tmpStarDir.x * STAR_RADIUS;
    starPositions[sIdx * 3 + 1] = tmpStarDir.y * STAR_RADIUS;
    starPositions[sIdx * 3 + 2] = tmpStarDir.z * STAR_RADIUS;

    // Power-law magnitude: few bright stars, many crisp faint pinpoint telescopic stars
    const mag = Math.pow(rng(), 0.52);
    const palPick = rng();
    const specIdx =
      palPick < 0.14
        ? 0
        : palPick < 0.34
          ? 1
          : palPick < 0.58
            ? 2
            : palPick < 0.78
              ? 3
              : palPick < 0.92
                ? 4
                : 5;
    const [cr, cg, cb] = spectralPalette[specIdx];
    starColors[sIdx * 3] = cr;
    starColors[sIdx * 3 + 1] = cg;
    starColors[sIdx * 3 + 2] = cb;

    starSizes[sIdx] = THREE.MathUtils.lerp(3.8, 1.35, mag);
    starPhases[sIdx] = rng();
    starMags[sIdx] = mag;
    sIdx++;
  }

  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
  starGeo.setAttribute('aColor', new THREE.BufferAttribute(starColors, 3));
  starGeo.setAttribute('aSize', new THREE.BufferAttribute(starSizes, 1));
  starGeo.setAttribute('aPhase', new THREE.BufferAttribute(starPhases, 1));
  starGeo.setAttribute('aMag', new THREE.BufferAttribute(starMags, 1));

  const starMat = new THREE.ShaderMaterial({
    vertexShader: STAR_VERT,
    fragmentShader: STAR_FRAG,
    uniforms: {
      uTime,
      uPixelRatio,
      uOvercast,
      uSunAmount,
      uTelescopeMode,
      uTelescopeZoom,
      uMoonDir,
    },
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    depthTest: true,
    fog: false,
    toneMapped: true,
  });
  const starPoints = new THREE.Points(starGeo, starMat);
  starPoints.frustumCulled = false;
  starPoints.renderOrder = -35;
  group.add(starPoints);

  // 1. Atmospheric Silver Lunar Corona (renders behind lunar disc)
  const coronaGeo = new THREE.PlaneGeometry(236 * SKY_SCALE, 236 * SKY_SCALE);
  const coronaMat = new THREE.ShaderMaterial({
    vertexShader: CORONA_VERT,
    fragmentShader: CORONA_FRAG,
    uniforms: {
      uMoonTint,
      uOvercast,
      uSunAmount,
      uTelescopeMode,
    },
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    depthTest: true,
    fog: false,
    toneMapped: true,
  });
  const coronaMesh = new THREE.Mesh(coronaGeo, coronaMat);
  coronaMesh.position.copy(normDir).multiplyScalar(558 * SKY_SCALE);
  coronaMesh.lookAt(0, 0, 0);
  coronaMesh.frustumCulled = false;
  coronaMesh.renderOrder = -30;
  group.add(coronaMesh);

  // 1B. Atmospheric Golden Solar Corona & Crepuscular Rays (dawn preset)
  const sunCoronaGeo = new THREE.PlaneGeometry(310 * SKY_SCALE, 310 * SKY_SCALE);
  const sunCoronaMat = new THREE.ShaderMaterial({
    vertexShader: CORONA_VERT,
    fragmentShader: SUN_CORONA_FRAG,
    uniforms: {
      uTime,
      uOvercast,
      uSunAmount,
    },
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    depthTest: true,
    fog: false,
    toneMapped: true,
  });
  const sunCoronaMesh = new THREE.Mesh(sunCoronaGeo, sunCoronaMat);
  sunCoronaMesh.position.copy(normDir).multiplyScalar(556 * SKY_SCALE);
  sunCoronaMesh.lookAt(0, 0, 0);
  sunCoronaMesh.frustumCulled = false;
  sunCoronaMesh.renderOrder = -28;
  sunCoronaMesh.visible = false;
  group.add(sunCoronaMesh);

  // 2. Bright Full Moon Disc with procedural lunar maria, high-res craters & Tycho/Copernicus rays
  const moonGeo = new THREE.PlaneGeometry(54 * SKY_SCALE, 54 * SKY_SCALE);
  const moonMat = new THREE.ShaderMaterial({
    vertexShader: MOON_VERT,
    fragmentShader: MOON_FRAG,
    uniforms: {
      uMoonTint,
      uOvercast,
      uSunAmount,
      uTelescopeMode,
      uTelescopeZoom,
    },
    transparent: true,
    depthWrite: false,
    depthTest: true,
    fog: false,
    toneMapped: true,
  });
  const moonMesh = new THREE.Mesh(moonGeo, moonMat);
  moonMesh.position.copy(normDir).multiplyScalar(555 * SKY_SCALE);
  moonMesh.lookAt(0, 0, 0);
  moonMesh.frustumCulled = false;
  moonMesh.renderOrder = -20;
  group.add(moonMesh);

  // 2B. Radiant Morning Sun Disc with limb darkening & chromosphere bloom (replaces moon at dawn)
  const sunGeo = new THREE.PlaneGeometry(42 * SKY_SCALE, 42 * SKY_SCALE);
  const sunMat = new THREE.ShaderMaterial({
    vertexShader: MOON_VERT,
    fragmentShader: SUN_FRAG,
    uniforms: {
      uTime,
      uOvercast,
      uSunAmount,
      uTelescopeZoom,
    },
    transparent: true,
    depthWrite: false,
    depthTest: true,
    fog: false,
    toneMapped: true,
  });
  const sunMesh = new THREE.Mesh(sunGeo, sunMat);
  sunMesh.position.copy(normDir).multiplyScalar(553 * SKY_SCALE);
  sunMesh.lookAt(0, 0, 0);
  sunMesh.frustumCulled = false;
  sunMesh.renderOrder = -18;
  sunMesh.visible = false;
  group.add(sunMesh);

  // 3. Drifting Celestial Cloud Dome (inside moon/sun radius so clouds pass in front & partly obscure it)
  const cloudGeo = new THREE.SphereGeometry(525 * SKY_SCALE, 64, 36);
  const cloudMat = new THREE.ShaderMaterial({
    vertexShader: CLOUDS_VERT,
    fragmentShader: CLOUDS_FRAG,
    uniforms: {
      uTime,
      uMoonDir,
      uSkyColor,
      uMoonTint,
      uOvercast,
      uSunAmount,
      uTelescopeMode,
      uTelescopeZoom,
    },
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    fog: false,
    toneMapped: true,
  });
  const cloudMesh = new THREE.Mesh(cloudGeo, cloudMat);
  cloudMesh.frustumCulled = false;
  cloudMesh.renderOrder = -10;
  group.add(cloudMesh);

  const findCelestialTarget = (dir: THREE.Vector3): CelestialTarget | null => {
    if (uSunAmount.value > 0.5) {
      const dot = THREE.MathUtils.clamp(dir.dot(sunTarget.dir), -1, 1);
      return Math.acos(dot) <= sunTarget.detectRadiusRad ? sunTarget : null;
    }
    let best: CelestialTarget | null = null;
    let bestAngle = Infinity;
    for (let i = 0; i < celestialTargets.length; i++) {
      const t = celestialTargets[i];
      const dot = THREE.MathUtils.clamp(dir.dot(t.dir), -1, 1);
      const ang = Math.acos(dot);
      if (ang <= t.detectRadiusRad && ang < bestAngle) {
        bestAngle = ang;
        best = t;
      }
    }
    return best;
  };

  return {
    group,
    celestialTargets,
    findCelestialTarget,
    update: (
      elapsed,
      cameraPos,
      skyColor,
      moonTint,
      overcast = 0,
      telescopeMode = 0,
      telescopeZoom = 0,
      sunAmount = 0
    ) => {
      group.position.copy(cameraPos);
      uTime.value = elapsed;
      uSkyColor.value.copy(skyColor);
      uMoonTint.value.copy(moonTint);
      uOvercast.value = THREE.MathUtils.clamp(overcast, 0, 1);
      uSunAmount.value = THREE.MathUtils.clamp(sunAmount, 0, 1);
      uTelescopeMode.value = THREE.MathUtils.clamp(telescopeMode, 0, 1);
      uTelescopeZoom.value = THREE.MathUtils.clamp(telescopeZoom, 0, 1);
      if (typeof window !== 'undefined') {
        uPixelRatio.value = Math.min(window.devicePixelRatio || 1, 2);
      }
      const effectiveOvercast = uOvercast.value * (1 - uTelescopeMode.value * 0.35);
      const showCelestial = effectiveOvercast < 0.88;
      const sunVal = uSunAmount.value;
      skyDomeMesh.visible = sunVal > 0.002;
      moonMesh.visible = showCelestial && sunVal < 0.52;
      coronaMesh.visible = showCelestial && sunVal < 0.57;
      starPoints.visible = showCelestial && sunVal < 0.65;
      deepSkyMesh.visible = showCelestial && sunVal < 0.68;
      const showSun = uOvercast.value < 0.88 && sunVal > 0.18;
      sunCoronaMesh.visible = showSun;
      sunMesh.visible = showSun && sunVal > 0.28;
    },
    dispose: () => {
      skyDomeGeo.dispose();
      skyDomeMat.dispose();
      deepSkyGeo.dispose();
      deepSkyMat.dispose();
      starGeo.dispose();
      starMat.dispose();
      coronaGeo.dispose();
      coronaMat.dispose();
      sunCoronaGeo.dispose();
      sunCoronaMat.dispose();
      moonGeo.dispose();
      moonMat.dispose();
      sunGeo.dispose();
      sunMat.dispose();
      cloudGeo.dispose();
      cloudMat.dispose();
    },
  };
}
