import * as THREE from 'three';

export interface MoonSkySystem {
  group: THREE.Group;
  update: (
    elapsed: number,
    cameraPos: THREE.Vector3,
    skyColor: THREE.Color,
    moonTint: THREE.Color,
    overcast?: number
  ) => void;
  dispose: () => void;
}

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
varying vec2 vUv;

void main() {
  float clearMask = 1.0 - smoothstep(0.05, 0.85, uOvercast);
  if (clearMask <= 0.002) discard;

  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  if (r >= 1.0) discard;

  float edgeFade = smoothstep(1.0, 0.25, r);
  float innerGlow = exp(-r * 6.5) * 0.58;
  float outerHalo = exp(-r * 2.4) * 0.19;
  float mistRing = smoothstep(0.55, 0.22, abs(r - 0.34)) * 0.035;

  float glow = (innerGlow + outerHalo + mistRing) * edgeFade * clearMask;
  if (glow <= 0.001) discard;

  vec3 col = mix(vec3(0.46, 0.64, 0.94), uMoonTint, 0.45) * glow;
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
  float rim = exp(-pow((r - 0.37) * 9.0, 2.0)) * 0.26;
  return (bowl - 0.85) * 0.18 + rim;
}

void main() {
  float clearMask = 1.0 - smoothstep(0.10, 0.78, uOvercast);
  if (clearMask <= 0.002) discard;

  vec2 p = vUv * 2.0 - 1.0;
  float r2 = dot(p, p);
  float r = sqrt(r2);

  // Smooth anti-aliased silhouette edge
  float discAlpha = (1.0 - smoothstep(0.978, 1.0, r)) * clearMask;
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

  // Classic near-side mare distribution bias (northern & western basins, southern highlands)
  float basinBias =
    smoothstep(-0.35, 0.55, n.y * 0.65 - n.x * 0.38) * 0.14 +
    exp(-dot(p - vec2(0.42, 0.24), p - vec2(0.42, 0.24)) * 12.0) * 0.22 +
    exp(-dot(p - vec2(-0.34, 0.28), p - vec2(-0.34, 0.28)) * 7.5) * 0.18;
  float mariaMask = smoothstep(0.46, 0.62, mariaRaw + basinBias - 0.08);

  // Multi-scale craters & Tycho southern ray burst
  float craters = craterLayer(n, 5.5) * 0.7 + craterLayer(n + vec3(4.2), 11.5) * 0.45;
  vec2 tychoDelta = p - vec2(-0.16, -0.58);
  float tychoDist = length(tychoDelta);
  float tychoAngle = atan(tychoDelta.y, tychoDelta.x);
  float rays = pow(max(0.0, sin(tychoAngle * 11.0 + sin(tychoAngle * 5.0) * 1.6)), 6.0);
  float tychoRays = rays * exp(-tychoDist * 2.6) * smoothstep(0.03, 0.12, tychoDist) * 0.22;

  float fineGrain = (fbm3(n * 18.0) - 0.5) * 0.12;

  vec3 highlandCol = vec3(0.95, 0.96, 1.0);
  vec3 mareCol = vec3(0.50, 0.55, 0.64);
  vec3 surface = mix(highlandCol, mareCol, mariaMask);
  surface += vec3(craters + fineGrain + tychoRays);
  surface = clamp(surface, vec3(0.32), vec3(1.12));

  // Subtle spherical limb darkening + lunar atmospheric radiance
  float limb = pow(clamp(nz, 0.02, 1.0), 0.24);
  vec3 moonRadiance = surface * mix(vec3(0.92, 0.95, 1.0), uMoonTint, 0.28) * limb * 1.55;

  // Soft sliver of atmospheric glow right outside the crisp lunar limb
  float edgeHalo = smoothstep(1.0, 0.94, r) * 0.08 * clearMask;
  moonRadiance += uMoonTint * edgeHalo * (1.0 - discAlpha);

  gl_FragColor = vec4(moonRadiance, discAlpha);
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
  float alpha = cloudCover * horizonMask;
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
  vec3 clearCloudBase = mix(nightCloudRim, nightCloudDark, belly);

  // Overcast brooding slate-gray stratus shading with subtle lower-deck contrast & city light scatter near horizon
  vec3 overcastDark = uSkyColor * 0.62 + vec3(0.032, 0.038, 0.048);
  vec3 overcastLight = uSkyColor * 1.28 + vec3(0.088, 0.098, 0.115);
  float overcastShade = smoothstep(0.22, 0.82, overcastBillow);
  vec3 overcastBase = mix(overcastLight, overcastDark, overcastShade);
  float horizonCityGlow = (1.0 - smoothstep(0.05, 0.48, dir.y)) * uOvercast;
  overcastBase += vec3(0.048, 0.052, 0.062) * horizonCityGlow;

  vec3 cloudBase = mix(clearCloudBase, overcastBase, uOvercast);

  float scatterAtten = 1.0 - uOvercast * 0.88;
  vec3 silverScatter = uMoonTint * (
    nearMoon * (0.28 + 0.72 * softFringe) +
    wideHalo * (0.08 + 0.18 * softFringe)
  ) * scatterAtten;
  vec3 moonTranslucency = uMoonTint * nearMoon * exp(-cloudCover * 1.75) * 0.34 * scatterAtten;
  vec3 overcastGlow = vec3(0.58, 0.64, 0.74) * overcastDiffuseGlow * (1.15 - overcastShade * 0.5);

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

  const uMoonTint = { value: new THREE.Color(0xd2e4ff) };
  const uSkyColor = { value: new THREE.Color(0x070b14) };
  const uTime = { value: 0 };
  const uMoonDir = { value: normDir.clone() };
  const uOvercast = { value: 0 };

  // Scale sky dome & lunar planes uniformly so distant ocean landmarks & snow-capped mountains
  // (up to 11km radius / ~19km across-map view) always render cleanly in front of clouds and moon
  const SKY_SCALE = 42;

  // 1. Atmospheric Silver Lunar Corona (renders behind lunar disc)
  const coronaGeo = new THREE.PlaneGeometry(230 * SKY_SCALE, 230 * SKY_SCALE);
  const coronaMat = new THREE.ShaderMaterial({
    vertexShader: CORONA_VERT,
    fragmentShader: CORONA_FRAG,
    uniforms: {
      uMoonTint,
      uOvercast,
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

  // 2. Full Moon Disc with procedural lunar maria, craters & Tycho ray system
  const moonGeo = new THREE.PlaneGeometry(54 * SKY_SCALE, 54 * SKY_SCALE);
  const moonMat = new THREE.ShaderMaterial({
    vertexShader: MOON_VERT,
    fragmentShader: MOON_FRAG,
    uniforms: {
      uMoonTint,
      uOvercast,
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

  // 3. Drifting Celestial Cloud Dome (inside moon radius so clouds pass in front & partly obscure it)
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

  return {
    group,
    update: (elapsed, cameraPos, skyColor, moonTint, overcast = 0) => {
      group.position.copy(cameraPos);
      uTime.value = elapsed;
      uSkyColor.value.copy(skyColor);
      uMoonTint.value.copy(moonTint);
      uOvercast.value = THREE.MathUtils.clamp(overcast, 0, 1);
      const showMoon = uOvercast.value < 0.86;
      moonMesh.visible = showMoon;
      coronaMesh.visible = showMoon;
    },
    dispose: () => {
      coronaGeo.dispose();
      coronaMat.dispose();
      moonGeo.dispose();
      moonMat.dispose();
      cloudGeo.dispose();
      cloudMat.dispose();
    },
  };
}
