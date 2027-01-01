import * as THREE from 'three';
import {
  CityBlockRecord,
  CollisionBox,
  ConeLightData,
  LightAnchor,
  StaticOccluderRecord,
  WaterShaderMode,
} from '../../types/world';
import {
  StaticShadowCaster,
  UNIT_BOX_OCCLUDER,
  buildStaticOccluderRecord,
  buildStaticPerspectiveShadowVolumeGeometry,
  createClosedPrismOccluderTemplate,
} from '../shadowVolumes';
import {
  CityBuilderContext,
  COUNTRY_WILDERNESS_BLOCKS,
  GRID_STEP,
  MIDTOWN_RADIUS_BLOCKS,
  applyBoxWorldUVs,
  bakeGroupToParts,
  getCountryTerrainHeightAt,
  getSignedMountainDistM,
  getUncarvedCountryTerrainHeightAt,
  isGreenLineSubwayBlock,
  localBoxToWorldAABB,
  pushLightAnchor,
  sampleWildernessBiomeWeights,
} from './shared';
import { getMountainHeightAt } from './mountains';
import {
  RIVER_CANAL_CENTER_X,
  RIVER_CANAL_EAST_BX,
  RIVER_CANAL_NORTH_BZ,
  RIVER_CANAL_PROMENADE_Y,
  RIVER_CANAL_WATER_HALF_W,
  RIVER_CANAL_WEST_BX,
  RIVER_TUNNEL_BASE_CEIL_Y,
  RIVER_WATER_BASE_Y,
  RiverBridgeSpan,
  RiverFieldSample,
  evalBridgeProfileY,
  evalGreenRiverTunnelDip,
  evalRiverBridgeDeckAt,
  evalRiverFieldAt,
  evalRiverShoreWetnessAt,
  evalRiverWaterSurfaceYAt,
  getGreenRiverTunnelSpanAtBz,
  getOwnedRiverBridgesForBlock,
  getRiverZoneLabel,
  isRiverBlock,
  isRiverBlockingNSStreet,
  isRiverCanalBlock,
  isRiverWaterfrontMouthBlock,
} from './riverNetwork';

export interface RiverBlockGenerator {
  buildRiverBlock: (
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    rng: () => number,
    key: string
  ) => CityBlockRecord;
  attachOwnedBridgesToBlock: (rec: CityBlockRecord, rng: () => number) => void;
  setWaterShaderMode: (mode: WaterShaderMode) => void;
  setSpecularEnabled: (enabled: boolean) => void;
  setAtmosphereSun: (sunAmount: number) => void;
  update: (elapsed: number) => void;
  dispose: () => void;
}

const _sampleScratch: RiverFieldSample = {
  inInfluence: false,
  inWater: false,
  distFromCenter: Infinity,
  signedLateral: 0,
  halfWidth: 0,
  bankWidth: 0,
  waterY: RIVER_WATER_BASE_Y,
  bedY: RIVER_WATER_BASE_Y - 2.6,
  flowX: 0,
  flowZ: 1,
  isCanal: false,
  rapids: 0,
  branchId: 'main',
};

const RIVER_WATER_VERT = /* glsl */ `
attribute vec2 aFlowDir;
attribute float aRapids;
attribute float aBankFactor;
attribute float aWaterDepth;

uniform float uTime;
uniform float uWaterFxEnabled;

varying vec3 vWorldPos;
varying vec2 vFlowDir;
varying float vRapids;
varying float vBankFactor;
varying float vWaterDepth;
varying float vWaveCrest;

#include <fog_pars_vertex>

void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  // Smooth world-space swells with constant frequency (zero lever-arm blowup at distant scrub bends!)
  float w1 = sin(wp.x * 0.13 + wp.z * 0.15 - uTime * 2.2) * 0.62;
  float w2 = cos(wp.x * 0.21 - wp.z * 0.19 - uTime * 2.9) * 0.38;
  float depthMask = smoothstep(0.05, 0.95, aWaterDepth);
  float waveAmp = (0.032 + aRapids * 0.085) * depthMask * (1.0 - aBankFactor * 0.55) * uWaterFxEnabled;
  float swell = (w1 + w2) * waveAmp;
  vec3 pos = position;
  pos.y += swell;
  vec4 worldFinal = modelMatrix * vec4(pos, 1.0);
  vWorldPos = worldFinal.xyz;
  vFlowDir = aFlowDir;
  vRapids = aRapids;
  vBankFactor = aBankFactor;
  vWaterDepth = aWaterDepth;
  vWaveCrest = clamp(swell / max(0.025, waveAmp) * 0.5 + 0.5, 0.0, 1.0);

  vec4 mvPosition = viewMatrix * worldFinal;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}
`;

const RIVER_WATER_FRAG = /* glsl */ `
uniform float uTime;
uniform float uWaterFxEnabled;
uniform float uSpecularEnabled;
uniform float uSunAmount;

varying vec3 vWorldPos;
varying vec2 vFlowDir;
varying float vRapids;
varying float vBankFactor;
varying float vWaterDepth;
varying float vWaveCrest;

#include <fog_pars_fragment>

float hash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.53);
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

float fbm2(vec2 p) {
  return noise2(p) * 0.62 + noise2(p * 2.07 + vec2(5.2, 1.7)) * 0.38;
}

void main() {
  // Dual-phase world-space flow mapping: evaluates smooth fBM directly in vWorldPos.xz advected by -fDir,
  // eliminating lever-arm stretching at distant scrub bends/confluences and phase tearing across varying rapids.
  vec2 fDir = normalize(vFlowDir + vec2(0.0, 1e-4));
  float period = 5.5;
  float p0 = fract(uTime / period);
  float p1 = fract(uTime / period + 0.5);
  float phaseBlend = abs(2.0 * p0 - 1.0);

  // Calm river flow layer (constant world speed 2.2 m/s)
  vec2 calmShift0 = fDir * (p0 * period * 2.2 * uWaterFxEnabled);
  vec2 calmShift1 = fDir * (p1 * period * 2.2 * uWaterFxEnabled);
  float calmA0 = fbm2((vWorldPos.xz - calmShift0) * 0.14);
  float calmA1 = fbm2((vWorldPos.xz - calmShift1) * 0.14 + vec2(13.7, 7.3));
  float calmRip = mix(calmA0, calmA1, phaseBlend);

  float calmB0 = fbm2((vWorldPos.xz - calmShift0 * 1.25) * 0.24 + vec2(4.1, 9.2));
  float calmB1 = fbm2((vWorldPos.xz - calmShift1 * 1.25) * 0.24 + vec2(17.8, 2.9));
  float calmDetail = mix(calmB0, calmB1, phaseBlend);

  // Brisk scrubland / country rapids flow layer (constant world speed 5.0 m/s)
  vec2 rapShift0 = fDir * (p0 * period * 5.0 * uWaterFxEnabled);
  vec2 rapShift1 = fDir * (p1 * period * 5.0 * uWaterFxEnabled);
  float rap0 = fbm2((vWorldPos.xz - rapShift0) * 0.22 + vec2(3.1, 8.9));
  float rap1 = fbm2((vWorldPos.xz - rapShift1) * 0.22 + vec2(19.4, 2.6));
  float rapRip = mix(rap0, rap1, phaseBlend);

  float rapMask = smoothstep(0.05, 0.85, vRapids);
  float ripple = mix(calmRip * 0.65 + calmDetail * 0.35, rapRip, rapMask);

  // Organic ripple-feathered jagged shoreline edge (silky translucent blend into wet shoreline rocks)
  float shoreD = vWaterDepth + (ripple - 0.5) * 0.14;
  float shoreAlpha = smoothstep(-0.02, 0.36, shoreD);
  if (shoreAlpha < 0.005) discard;

  // Deep moonlit teal-navy river palette shifting to sunlit morning teal-cobalt at dawn
  vec3 deepCol = mix(vec3(0.032, 0.095, 0.148), vec3(0.075, 0.205, 0.295), uSunAmount);
  vec3 shallowCol = mix(vec3(0.068, 0.155, 0.205), vec3(0.145, 0.305, 0.365), uSunAmount);
  float shallowMask = max(vBankFactor * 0.65, 1.0 - smoothstep(0.1, 1.2, shoreD));
  vec3 waterCol = mix(deepCol, shallowCol, clamp(shallowMask + rapMask * 0.28, 0.0, 1.0));

  // Smooth moonlight/sunlight normal perturbation & glint
  vec3 microN = normalize(vec3(
    (calmRip - 0.5) * (0.22 + rapMask * 0.24),
    1.0,
    (calmDetail - 0.5) * (0.22 + rapMask * 0.24)
  ));
  vec3 moonDir = normalize(mix(vec3(-0.36, 0.84, 0.41), vec3(0.486, 0.562, -0.670), uSunAmount));
  vec3 viewDir = normalize(cameraPosition - vWorldPos);
  vec3 halfV = normalize(moonDir + viewDir);

  float ndl = max(dot(microN, moonDir), 0.0);
  vec3 lit = waterCol * (0.62 + ndl * (0.68 + 0.24 * uSunAmount));

  float specPow = mix(38.0, 18.0, rapMask);
  float glint = pow(max(dot(microN, halfV), 0.0), specPow) * (0.22 + 0.58 * uSpecularEnabled) * uWaterFxEnabled;
  float streakGlint = smoothstep(0.66, 0.94, ripple) * pow(max(dot(vec3(0.0, 1.0, 0.0), halfV), 0.0), 8.0) * 0.16 * uWaterFxEnabled;

  // Delicate foaming shoreline lace + smooth whitewater rapids streaks
  float lapBand = smoothstep(0.0, 0.14, shoreD) * (1.0 - smoothstep(0.14, 0.56, shoreD));
  float shoreFoam = lapBand * smoothstep(0.30, 0.72, ripple) * (0.45 + rapMask * 0.42);
  float bankFoam = smoothstep(0.76, 0.98, vBankFactor) * smoothstep(0.40, 0.76, ripple) * (0.22 + rapMask * 0.35);
  float rapidStreak = smoothstep(0.56 - rapMask * 0.22, 0.86 - rapMask * 0.14, rapRip) * rapMask * 0.68;
  float crestFoam = smoothstep(0.65, 0.95, vWaveCrest) * rapMask * 0.26;
  float totalFoam = clamp(shoreFoam + bankFoam + rapidStreak + crestFoam, 0.0, 0.88);
  vec3 glintTint = mix(vec3(0.24, 0.34, 0.44), vec3(0.78, 0.58, 0.34), uSunAmount);
  vec3 foamCol = mix(vec3(0.64, 0.76, 0.86), vec3(0.95, 0.92, 0.88), uSunAmount);

  vec3 col = mix(lit + glintTint * (glint + streakGlint), foamCol, totalFoam);

  gl_FragColor = vec4(col, shoreAlpha);
  #include <fog_fragment>
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/**
 * Returns the height of the riverbank/bed terrain at world (wx, wz) for natural Midtown/Country/Scrub river blocks.
 */
function sampleRiverTerrainY(seed: number, wx: number, wz: number): number {
  const rBlocks = Math.hypot(wx, wz) / GRID_STEP;
  if (rBlocks <= MIDTOWN_RADIUS_BLOCKS - 0.5) {
    // Midtown flat land at y = 0 smoothly carved down into river channel
    const s = evalRiverFieldAt(wx, wz, _sampleScratch);
    if (!s.inInfluence) return 0.0;
    const bankDist = s.distFromCenter - s.halfWidth;
    if (bankDist <= 0) {
      const u = Math.min(1.0, s.distFromCenter / Math.max(1.0, s.halfWidth));
      return s.waterY - (0.35 + 2.5 * (1.0 - u * u));
    }
    const t = THREE.MathUtils.clamp(bankDist / Math.max(1.0, s.bankWidth), 0, 1);
    const st = t * t * (3 - 2 * t);
    return THREE.MathUtils.lerp(s.waterY - 0.35, 0.0, st);
  }
  return getCountryTerrainHeightAt(seed, wx, wz);
}

/**
 * Computes exact abutment ground elevation for bridge endpoints.
 */
function sampleBridgeAbutmentY(seed: number, wx: number, wz: number): number {
  const rBlocks = Math.hypot(wx, wz) / GRID_STEP;
  if (rBlocks <= MIDTOWN_RADIUS_BLOCKS + 0.5) return 0.0;
  return getUncarvedCountryTerrainHeightAt(seed, wx, wz);
}

/**
 * Evaluates walkable surface height on any fancy river bridge, Downtown canal promenade/stairs,
 * or natural Midtown/Country/Scrub riverbank. Returns null when not on a river structure/block.
 */
export function getRiverGroundHeightAt(
  seed: number,
  wx: number,
  wz: number,
  currentFootY: number
): number | null {
  // Underground subways (Green -6m, Red -16m, Blue -24m) pass freely beneath river & bridges
  if (currentFootY < -3.4) return null;

  // 1. Check arched fancy road bridges (roadway + raised pedestrian sidewalks)
  const br = evalRiverBridgeDeckAt(
    wx,
    wz,
    (ax, az) => sampleBridgeAbutmentY(seed, ax, az),
    0.25
  );
  if (br.onBridge) {
    // Allow walking beneath high bridge spans along the lower canal promenade (y = -1.15m)
    if (currentFootY < br.deckY - 1.35 && isRiverCanalBlock(Math.round(wx / GRID_STEP), Math.round(wz / GRID_STEP))) {
      return RIVER_CANAL_PROMENADE_Y;
    }
    return br.deckY;
  }

  // 1b. Walkable Decorative Art Deco Ocean Piers jutting south from the Harbor Mouth (SEAWALL_Z = 105..128.2)
  if (wz >= 104.3 && wz <= 128.3) {
    const westPierX = RIVER_CANAL_WEST_BX * GRID_STEP - 19.6; // -579.6 (lx = -19.6, flush with canal wall at -15.0)
    const eastPierX = RIVER_CANAL_EAST_BX * GRID_STEP + 19.6; // -470.4 (lx = +19.6, flush with canal wall at +15.0)
    for (const pierWorldX of [westPierX, eastPierX]) {
      const dxP = Math.abs(wx - pierWorldX);
      if (dxP <= 4.65) {
        if (wz <= 123.5) return 0.14;
        if (Math.hypot(wx - pierWorldX, wz - 123.5) <= 4.65) return 0.14;
      }
    }
  }

  const bx = Math.round(wx / GRID_STEP);
  const bz = Math.round(wz / GRID_STEP);
  if (!isRiverBlock(bx, bz)) return null;

  // 2. Downtown Canal blocks: upper avenue, upper esplanade, stepped stone stairs, lower waterside promenade
  if (isRiverCanalBlock(bx, bz)) {
    const cx = bx * GRID_STEP;
    const cz = bz * GRID_STEP;
    const lx = wx - cx;
    const lz = wz - cz;
    const isWestHalf = bx === RIVER_CANAL_WEST_BX;
    const bankCoord = isWestHalf ? -lx : lx; // +35 = outer avenue, +20.6 = upper wall, +15.2 = water edge
    if (isRiverWaterfrontMouthBlock(bx, bz) && lz >= 29.0 && bankCoord >= 20.5) {
      // Flush waterfront quay esplanade apron matching adjacent waterfront.ts blocks (y = 0.14)
      return 0.14;
    }
    if (bankCoord >= 29.0) return 0.0; // Outer canal-side avenue road
    if (bankCoord >= 20.6) return 0.14; // Upper canal esplanade sidewalk
    if (bankCoord >= 18.0 && Math.abs(lz) <= 4.7) {
      // Stepped stone staircase connecting upper esplanade (0.14) to lower canal promenade (-1.15)
      const t = THREE.MathUtils.clamp((20.6 - bankCoord) / 2.6, 0, 1);
      return THREE.MathUtils.lerp(0.14, RIVER_CANAL_PROMENADE_Y, t);
    }
    if (bankCoord >= 15.0) return RIVER_CANAL_PROMENADE_Y; // Lower stone canal promenade
    return RIVER_WATER_BASE_Y;
  }

  // 3. Natural Midtown / Country / Scrub river blocks:
  // On Midtown river-edge blocks, open N-S streets and paved E-W street shoulders sit on solid retaining embankments.
  const ty = sampleRiverTerrainY(seed, wx, wz);
  if (Math.hypot(bx, bz) <= MIDTOWN_RADIUS_BLOCKS + 0.5) {
    const lx = wx - bx * GRID_STEP;
    const lz = wz - bz * GRID_STEP;
    const westOpen = !isRiverBlockingNSStreet(bx, bz);
    const eastOpen = !isRiverBlockingNSStreet(bx + 1, bz);
    const northPaved = !isRiverBlock(bx, bz - 1) || ty >= -0.08;
    const southPaved = !isRiverBlock(bx, bz + 1) || ty >= -0.08;
    if (
      (lx <= -29.0 && westOpen) ||
      (lx >= 29.0 && eastOpen) ||
      (lz <= -29.0 && northPaved) ||
      (lz >= 29.0 && southPaved)
    ) {
      return 0.0;
    }
    if (
      (((lx <= -26.6 && lx > -29.0 && westOpen) || (lx >= 26.6 && lx < 29.0 && eastOpen)) &&
        Math.abs(lz) <= 29.0) ||
      (((lz <= -26.6 && lz > -29.0 && northPaved) || (lz >= 26.6 && lz < 29.0 && southPaved)) &&
        Math.abs(lx) <= 29.0)
    ) {
      return 0.14;
    }
  }
  const wy = evalRiverWaterSurfaceYAt(wx, wz);
  return Math.max(wy - 0.15, ty);
}

export function createRiverBlockGenerator(ctx: CityBuilderContext): RiverBlockGenerator {
  const {
    seed,
    mats,
    regGeo,
    regMat,
    pushStaticBoxCaster,
    finalizeBlockShadowMesh,
  } = ctx;

  const uTime = { value: 0 };
  const uWaterFxEnabled = { value: 1.0 };
  const uSpecularEnabled = { value: 1.0 };
  const uSunAmount = { value: 0.0 };

  let currentMode: WaterShaderMode = 'waves';
  let specularEnabled = true;

  const syncWaterUniforms = () => {
    uWaterFxEnabled.value = currentMode === 'flat' ? 0.0 : 1.0;
    uSpecularEnabled.value = currentMode === 'specular' && specularEnabled ? 1.0 : 0.0;
  };

  const riverWaterMat = regMat(
    new THREE.ShaderMaterial({
      vertexShader: RIVER_WATER_VERT,
      fragmentShader: RIVER_WATER_FRAG,
      uniforms: THREE.UniformsUtils.merge([
        THREE.UniformsLib.fog,
        {
          uTime,
          uWaterFxEnabled,
          uSpecularEnabled,
          uSunAmount,
        },
      ]),
      fog: true,
      toneMapped: true,
      transparent: true,
      depthWrite: false,
    })
  );
  // Share live uniform wrappers directly (UniformsUtils.merge deep-clones uniform objects)
  riverWaterMat.uniforms.uTime = uTime;
  riverWaterMat.uniforms.uWaterFxEnabled = uWaterFxEnabled;
  riverWaterMat.uniforms.uSpecularEnabled = uSpecularEnabled;
  riverWaterMat.uniforms.uSunAmount = uSunAmount;

  const riverTerrainMat = regMat(
    new THREE.MeshLambertMaterial({
      vertexColors: true,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    })
  );

  // Seamless PBR 3-way biome-splatted + wet-shore terrain material matching zoneBlocks.ts wildernessTerrainMat bit-for-bit
  const ct = mats.countryTextures;
  const scrubRiverTerrainMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: ct.rockyDirt.map,
      bumpMap: ct.rockyDirt.bumpMap,
      bumpScale: 0.085,
      roughness: 0.96,
      metalness: 0.02,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    })
  );
  scrubRiverTerrainMat.customProgramCacheKey = () => 'river_wilderness_splat_std_v1';
  scrubRiverTerrainMat.onBeforeCompile = (shader) => {
    shader.uniforms.uScrubMap = { value: ct.scrubGrass.map };
    shader.uniforms.uRockMap = { value: ct.coastalRock.map };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute vec3 aBiomeWeights;
        attribute vec2 aShoreWet;
        varying vec3 vBiomeWeights;
        varying vec2 vShoreWet;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vBiomeWeights = aBiomeWeights;
        vShoreWet = aShoreWet;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D uScrubMap;
        uniform sampler2D uRockMap;
        varying vec3 vBiomeWeights;
        varying vec2 vShoreWet;`
      )
      .replace(
        '#include <map_fragment>',
        `#ifdef USE_MAP
          vec4 texScrub = texture2D( uScrubMap, vMapUv );
          vec4 texDirt = texture2D( map, vMapUv );
          vec4 texRock = texture2D( uRockMap, vMapUv * 0.85 );
          vec3 bw = vBiomeWeights;
          float bSum = max(0.001, bw.x + bw.y + bw.z);
          bw /= bSum;
          vec4 sampledDiffuseColor = texScrub * bw.x + texDirt * bw.y + texRock * bw.z;
          sampledDiffuseColor = mix( sampledDiffuseColor, texRock * vec4(0.76, 0.77, 0.75, 1.0), vShoreWet.x * 0.82 );
          sampledDiffuseColor.rgb *= mix( 1.0, 0.34, vShoreWet.y );
          diffuseColor *= sampledDiffuseColor;
        #endif`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        roughnessFactor *= mix( 1.0, 0.42, vShoreWet.y );`
      );
  };

  const bridgeSteelMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x2c363f,
      roughness: 0.48,
      metalness: 0.72,
    })
  );

  const bridgeTrussMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x38434a,
      roughness: 0.56,
      metalness: 0.64,
    })
  );

  // Farm rustic wood & covered bridge materials (built from shared countryTextures, registered for disposal)
  const rusticDeckPlankMat = regMat(
    new THREE.MeshStandardMaterial({
      map: ct.churchWoodFloor.map,
      bumpMap: ct.churchWoodFloor.bumpMap,
      bumpScale: 0.07,
      color: 0x9b8467,
      roughness: 0.9,
      metalness: 0.02,
    })
  );

  const rusticTimberMat = regMat(
    new THREE.MeshStandardMaterial({
      map: ct.barnSiding.map,
      bumpMap: ct.barnSiding.bumpMap,
      bumpScale: 0.08,
      color: 0x826d56,
      roughness: 0.92,
      metalness: 0.02,
    })
  );

  const rusticDarkBeamMat = regMat(
    new THREE.MeshStandardMaterial({
      map: ct.barnSiding.map,
      bumpMap: ct.barnSiding.bumpMap,
      bumpScale: 0.07,
      color: 0x4b3d31,
      roughness: 0.9,
      metalness: 0.03,
    })
  );

  const coveredBarnRedMat = regMat(
    new THREE.MeshStandardMaterial({
      map: ct.barnSiding.map,
      bumpMap: ct.barnSiding.bumpMap,
      bumpScale: 0.08,
      color: 0x7e342a,
      roughness: 0.88,
      metalness: 0.02,
    })
  );

  const coveredShingleRoofMat = regMat(
    new THREE.MeshStandardMaterial({
      map: ct.roofShingle.map,
      bumpMap: ct.roofShingle.bumpMap,
      bumpScale: 0.09,
      color: 0x494037,
      roughness: 0.92,
      metalness: 0.02,
    })
  );

  const coveredTrimCreamMat = regMat(
    new THREE.MeshStandardMaterial({
      map: ct.houseSiding.map,
      bumpMap: ct.houseSiding.bumpMap,
      bumpScale: 0.05,
      color: 0xb9ae99,
      roughness: 0.86,
      metalness: 0.02,
    })
  );

  const rusticFieldStoneMat = regMat(
    new THREE.MeshStandardMaterial({
      map: ct.fieldStone.map,
      bumpMap: ct.fieldStone.bumpMap,
      bumpScale: 0.1,
      color: 0x8c8579,
      roughness: 0.94,
      metalness: 0.02,
    })
  );

  const bridgeLanternMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xffe4aa,
      emissive: new THREE.Color(0xffc76e),
      emissiveIntensity: 1.35,
      roughness: 0.25,
      metalness: 0.05,
    })
  );

  const canalBeaconRedMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xff6b52,
      emissive: new THREE.Color(0xe63b24),
      emissiveIntensity: 1.5,
      roughness: 0.3,
    })
  );

  const canalBeaconGreenMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x70f0a8,
      emissive: new THREE.Color(0x28b86a),
      emissiveIntensity: 1.5,
      roughness: 0.3,
    })
  );

  const roadStripeMat = regMat(
    new THREE.MeshBasicMaterial({
      color: 0xc9a84a,
    })
  );

  const tunnelCastIronMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x2a2f36,
      roughness: 0.74,
      metalness: 0.48,
    })
  );

  const rockBoulderMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x52575e,
      roughness: 0.92,
      metalness: 0.06,
    })
  );

  const wetBoulderMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x2e353d,
      roughness: 0.42,
      metalness: 0.14,
    })
  );

  const foamRingMat = regMat(
    new THREE.MeshBasicMaterial({
      color: 0x9ab4c7,
      transparent: true,
      opacity: 0.52,
      depthWrite: false,
    })
  );

  const foliageMat = regMat(
    new THREE.MeshLambertMaterial({
      color: 0x263f27,
    })
  );

  const scrubFoliageMat = regMat(
    new THREE.MeshLambertMaterial({
      color: 0x3b4a2e,
    })
  );

  const riverSignMat = regMat(mats.createSubwaySignMaterial('UNDER RIVER TUNNEL · METROPOLIS RIVER'));
  const riverPortalSignMat = regMat(mats.createSubwaySignMaterial('METROPOLIS RIVER TUBE · EXPRESS'));
  const riverTunnelSignGeo = regGeo(new THREE.PlaneGeometry(5.6, 0.92));

  // Shared boulder dodecahedron geometry for rapids
  const boulderGeo = regGeo(new THREE.DodecahedronGeometry(1.0, 1));
  const foliageGeo = regGeo(new THREE.DodecahedronGeometry(1.0, 1));
  const foamRingGeo = regGeo(new THREE.RingGeometry(0.85, 1.48, 12));
  foamRingGeo.rotateX(-Math.PI / 2);

  // Monumental Downtown Art Deco bridge tower, curve & sculpture materials
  const decoBronzeStatueMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x3b6a5d,
      roughness: 0.42,
      metalness: 0.68,
    })
  );
  const decoGildedMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xcba458,
      roughness: 0.3,
      metalness: 0.85,
    })
  );
  const decoDarkGraniteMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x262930,
      roughness: 0.48,
      metalness: 0.18,
    })
  );
  const decoFrostedGlassMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xffe9be,
      emissive: new THREE.Color(0xffc86d),
      emissiveIntensity: 1.25,
      roughness: 0.22,
      metalness: 0.05,
    })
  );
  const unitCylOccluder = createClosedPrismOccluderTemplate(1.0, 1.0, 1.0, 10);
  const _decoPos = new THREE.Vector3();
  const _decoScale = new THREE.Vector3();
  const _decoMat4 = new THREE.Matrix4();

  const emitDecoBox = (
    targetGroup: THREE.Group,
    tmpGeos: THREE.BufferGeometry[],
    casters: StaticShadowCaster[],
    blockCx: number,
    blockCz: number,
    lx: number,
    y: number,
    lz: number,
    w: number,
    h: number,
    d: number,
    mat: THREE.Material,
    rotX = 0,
    rotY = 0,
    rotZ = 0,
    castShadow = true,
    uvRef = 8
  ) => {
    const geo = applyBoxWorldUVs(new THREE.BoxGeometry(w, h, d), w, h, d, uvRef);
    tmpGeos.push(geo);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(lx, y, lz);
    mesh.rotation.order = 'YZX';
    mesh.rotation.set(rotX, rotY, rotZ);
    mesh.receiveShadow = true;
    targetGroup.add(mesh);
    if (castShadow) {
      mesh.updateMatrix();
      _decoPos.set(blockCx + lx, y, blockCz + lz);
      _decoScale.set(w, h, d);
      _decoMat4.compose(_decoPos, mesh.quaternion, _decoScale);
      casters.push({ template: UNIT_BOX_OCCLUDER, matrix: _decoMat4.clone() });
    }
  };

  const emitDecoCyl = (
    targetGroup: THREE.Group,
    tmpGeos: THREE.BufferGeometry[],
    casters: StaticShadowCaster[],
    blockCx: number,
    blockCz: number,
    lx: number,
    y: number,
    lz: number,
    rTop: number,
    rBot: number,
    h: number,
    mat: THREE.Material,
    segs = 12,
    castShadow = true,
    rotY = 0
  ) => {
    const geo = new THREE.CylinderGeometry(rTop, rBot, h, segs);
    tmpGeos.push(geo);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(lx, y, lz);
    mesh.rotation.y = rotY;
    mesh.receiveShadow = true;
    targetGroup.add(mesh);
    if (castShadow) {
      const rAvg = Math.max(0.08, (rTop + rBot) * 0.5);
      mesh.updateMatrix();
      _decoPos.set(blockCx + lx, y, blockCz + lz);
      _decoScale.set(rAvg, h, rAvg);
      _decoMat4.compose(_decoPos, mesh.quaternion, _decoScale);
      casters.push({ template: unitCylOccluder, matrix: _decoMat4.clone() });
    }
  };

  /**
   * Emits a true semicircular half-drum extending strictly southward (+Z) from lz across x ∈ [lx - radius, lx + radius]
   * and y ∈ [yMin, yMin + h], with world-scale UVs and zero overlap into the straight pier flanks north of lz.
   */
  const emitDecoHalfDrum = (
    targetGroup: THREE.Group,
    tmpGeos: THREE.BufferGeometry[],
    casters: StaticShadowCaster[],
    blockCx: number,
    blockCz: number,
    lx: number,
    yMin: number,
    lz: number,
    radius: number,
    h: number,
    mat: THREE.Material,
    segs = 16,
    castShadow = true,
    uvRef = 12
  ) => {
    const shape = new THREE.Shape();
    // CCW 2D semicircle in XY (x = cos(a)*R, y = -sin(a)*R for a = PI..0) -> after rotateX(-PI/2) extends strictly +Z!
    for (let i = 0; i <= segs; i++) {
      const a = Math.PI * (1 - i / segs);
      const sx = Math.cos(a) * radius;
      const sy = -Math.sin(a) * radius;
      if (i === 0) shape.moveTo(sx, sy);
      else shape.lineTo(sx, sy);
    }
    shape.closePath();
    const geo = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false, curveSegments: 1 });
    geo.rotateX(-Math.PI / 2);
    const uvAttr = geo.attributes.uv;
    if (uvAttr && uvRef > 0) {
      for (let i = 0; i < uvAttr.count; i++) {
        uvAttr.setXY(i, uvAttr.getX(i) / uvRef, uvAttr.getY(i) / uvRef);
      }
      uvAttr.needsUpdate = true;
    }
    tmpGeos.push(geo);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(lx, yMin, lz);
    mesh.receiveShadow = true;
    targetGroup.add(mesh);
    if (castShadow) {
      const rCast = Math.max(0.08, radius * 0.96);
      _decoPos.set(blockCx + lx, yMin + h * 0.5, blockCz + lz);
      _decoScale.set(rCast, h, rCast);
      _decoMat4.compose(_decoPos, new THREE.Quaternion(), _decoScale);
      casters.push({ template: unitCylOccluder, matrix: _decoMat4.clone() });
    }
  };

  const pushExtrudedProfileMesh = (
    targetGroup: THREE.Group,
    tmpGeos: THREE.BufferGeometry[],
    shape: THREE.Shape,
    width: number,
    lx: number,
    baseY: number,
    lz: number,
    yaw: number,
    mat: THREE.Material,
    uvRef = 6
  ) => {
    const geo = new THREE.ExtrudeGeometry(shape, { depth: width, bevelEnabled: false, curveSegments: 1 });
    geo.translate(0, 0, -width * 0.5);
    const uvAttr = geo.attributes.uv;
    if (uvAttr && uvRef > 0) {
      for (let i = 0; i < uvAttr.count; i++) {
        uvAttr.setXY(i, uvAttr.getX(i) / uvRef, uvAttr.getY(i) / uvRef);
      }
      uvAttr.needsUpdate = true;
    }
    tmpGeos.push(geo);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(lx, baseY, lz);
    mesh.rotation.y = yaw;
    mesh.receiveShadow = true;
    targetGroup.add(mesh);
  };

  /**
   * Solid curved Art Deco buttress grounded flat on a horizontal ledge/deck at y = baseY and
   * anchored cleanly into a vertical wall behind (x <= 0) along unit direction (dirX, dirZ).
   */
  const emitDecoGroundedButtress = (
    targetGroup: THREE.Group,
    tmpGeos: THREE.BufferGeometry[],
    casters: StaticShadowCaster[],
    blockCx: number,
    blockCz: number,
    baseLx: number,
    baseY: number,
    baseLz: number,
    dirX: number,
    dirZ: number,
    radiusOut: number,
    riseH: number,
    width: number,
    mat: THREE.Material,
    trimMat: THREE.Material | null,
    castShadow = true
  ) => {
    const yaw = Math.atan2(-dirZ, dirX);
    const embed = 0.14;
    const steps = 10;

    // Closed CCW 2D buttress polygon: flat bottom on ledge, smooth quarter-ellipse up into wall, solid back inside wall
    const bodyShape = new THREE.Shape();
    bodyShape.moveTo(-embed, 0);
    for (let i = 0; i <= steps; i++) {
      const a = (i / steps) * (Math.PI * 0.5);
      bodyShape.lineTo(radiusOut * Math.cos(a), riseH * Math.sin(a));
    }
    bodyShape.lineTo(-embed, riseH);
    bodyShape.closePath();
    pushExtrudedProfileMesh(targetGroup, tmpGeos, bodyShape, width, baseLx, baseY, baseLz, yaw, mat, 6);

    if (trimMat) {
      const trimShape = new THREE.Shape();
      const outPad = 0.045;
      const inDepth = 0.12;
      for (let i = 0; i <= steps; i++) {
        const a = (i / steps) * (Math.PI * 0.5);
        const r = radiusOut * Math.cos(a) + Math.cos(a) * outPad;
        const y = Math.max(0, riseH * Math.sin(a) + Math.sin(a) * outPad);
        if (i === 0) trimShape.moveTo(r, y);
        else trimShape.lineTo(r, y);
      }
      for (let i = steps; i >= 0; i--) {
        const a = (i / steps) * (Math.PI * 0.5);
        const r = Math.max(-embed * 0.5, radiusOut * Math.cos(a) - Math.cos(a) * inDepth);
        const y = Math.max(0, riseH * Math.sin(a) - Math.sin(a) * inDepth);
        trimShape.lineTo(r, y);
      }
      trimShape.closePath();
      pushExtrudedProfileMesh(targetGroup, tmpGeos, trimShape, width * 0.44, baseLx, baseY, baseLz, yaw, trimMat, 4);
    }

    if (castShadow) {
      const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
      for (const [f0, f1] of [
        [0.0, 0.45],
        [0.42, 0.88],
      ] as const) {
        const aMid = ((f0 + f1) * 0.5) * (Math.PI * 0.5);
        const rSpan = Math.max(0.14, radiusOut * Math.cos(aMid) + 0.06);
        const hSpan = (f1 - f0) * riseH;
        const yMid = baseY + (f0 + f1) * 0.5 * riseH;
        const rCenter = rSpan * 0.5 - 0.04;
        _decoPos.set(blockCx + baseLx + dirX * rCenter, yMid, blockCz + baseLz + dirZ * rCenter);
        _decoScale.set(rSpan, hSpan, width);
        _decoMat4.compose(_decoPos, q, _decoScale);
        casters.push({ template: UNIT_BOX_OCCLUDER, matrix: _decoMat4.clone() });
      }
    }
  };

  /**
   * Streamlined solid Art Deco wall-mounted curved fin (used when there is no horizontal wall underneath):
   * emerges smoothly out of the vertical tower wall at baseY, swells horizontally to maxOut, and curves
   * cleanly back into the wall at baseY + finH — zero floating horizontal toes!
   */
  const emitDecoCurvedFin = (
    targetGroup: THREE.Group,
    tmpGeos: THREE.BufferGeometry[],
    casters: StaticShadowCaster[],
    blockCx: number,
    blockCz: number,
    baseLx: number,
    baseY: number,
    baseLz: number,
    dirX: number,
    dirZ: number,
    maxOut: number,
    finH: number,
    width: number,
    mat: THREE.Material,
    trimMat: THREE.Material | null,
    castShadow = true
  ) => {
    const yaw = Math.atan2(-dirZ, dirX);
    const embed = 0.18;
    const steps = 12;
    const evalFinOut = (t: number): number => {
      const s = Math.sin(t * Math.PI);
      if (s <= 1e-5) return 0;
      return maxOut * Math.pow(s, 0.72) * (1.0 + 0.18 * Math.cos(t * Math.PI));
    };

    // Closed CCW 2D streamlined fin polygon: starts inside wall at bottom, curves out & back into wall at top
    const finShape = new THREE.Shape();
    finShape.moveTo(-embed, 0);
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      finShape.lineTo(evalFinOut(t), t * finH);
    }
    finShape.lineTo(-embed, finH);
    finShape.closePath();
    pushExtrudedProfileMesh(targetGroup, tmpGeos, finShape, width, baseLx, baseY, baseLz, yaw, mat, 6);

    if (trimMat) {
      const trimShape = new THREE.Shape();
      const outPad = 0.045;
      const inDepth = 0.11;
      for (let i = 0; i <= steps; i++) {
        const t = 0.03 + (i / steps) * 0.94;
        const rx = evalFinOut(t) + outPad;
        const ry = t * finH;
        if (i === 0) trimShape.moveTo(rx, ry);
        else trimShape.lineTo(rx, ry);
      }
      for (let i = steps; i >= 0; i--) {
        const t = 0.03 + (i / steps) * 0.94;
        trimShape.lineTo(Math.max(-embed * 0.5, evalFinOut(t) - inDepth), t * finH);
      }
      trimShape.closePath();
      pushExtrudedProfileMesh(targetGroup, tmpGeos, trimShape, width * 0.44, baseLx, baseY, baseLz, yaw, trimMat, 4);
    }

    if (castShadow) {
      const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
      for (const [t0, t1] of [
        [0.10, 0.40],
        [0.38, 0.68],
        [0.65, 0.90],
      ] as const) {
        const tM = (t0 + t1) * 0.5;
        const rOut = evalFinOut(tM);
        const rSpan = Math.max(0.14, rOut + 0.08);
        const hSpan = (t1 - t0) * finH;
        const yMid = baseY + tM * finH;
        const rCenter = rSpan * 0.5 - 0.06;
        _decoPos.set(blockCx + baseLx + dirX * rCenter, yMid, blockCz + baseLz + dirZ * rCenter);
        _decoScale.set(rSpan, hSpan, width);
        _decoMat4.compose(_decoPos, q, _decoScale);
        casters.push({ template: UNIT_BOX_OCCLUDER, matrix: _decoMat4.clone() });
      }
    }
  };

  /**
   * Sculpted 1930s Metropolis Art Deco bridge & harbor gateway statue (verdigris bronze & gilded gold).
   * - 'winged_guardian': Heroic winged figure holding a glowing gilded beacon orb/torch aloft.
   * - 'deco_eagle': Stylized upright Art Deco winged eagle crest perched on a gilded orb.
   * facingYaw follows Three.js Y-rotation where local +X points in (cos(yaw), -sin(yaw)).
   */
  const emitArtDecoStatue = (
    targetGroup: THREE.Group,
    tmpGeos: THREE.BufferGeometry[],
    casters: StaticShadowCaster[],
    lightAnchors: LightAnchor[],
    blockCx: number,
    blockCz: number,
    lx: number,
    baseY: number,
    lz: number,
    facingYaw: number,
    scale: number,
    kind: 'winged_guardian' | 'deco_eagle',
    rng: () => number,
    emitTorchLight = false
  ) => {
    const fwdX = Math.cos(facingYaw);
    const fwdZ = -Math.sin(facingYaw);
    const rightX = -fwdZ;
    const rightZ = fwdX;
    const atLocal = (f: number, up: number, r: number): [number, number, number] => [
      lx + (f * fwdX + r * rightX) * scale,
      baseY + up * scale,
      lz + (f * fwdZ + r * rightZ) * scale,
    ];

    // Fluted dark-granite & gilded-brass Art Deco statue plinth collar
    emitDecoCyl(targetGroup, tmpGeos, casters, blockCx, blockCz, lx, baseY + 0.14 * scale, lz, 0.56 * scale, 0.66 * scale, 0.28 * scale, decoDarkGraniteMat, 10, true);
    emitDecoCyl(targetGroup, tmpGeos, casters, blockCx, blockCz, lx, baseY + 0.31 * scale, lz, 0.52 * scale, 0.56 * scale, 0.08 * scale, decoGildedMat, 10, false);

    if (kind === 'winged_guardian') {
      // Sculpted vertical-fluted Art Deco verdigris-bronze robe & heroic torso
      emitDecoCyl(targetGroup, tmpGeos, casters, blockCx, blockCz, lx, baseY + 1.05 * scale, lz, 0.28 * scale, 0.44 * scale, 1.42 * scale, decoBronzeStatueMat, 10, true);
      // Gilded vertical robe pleat & chest chevron breastplate
      const [pxF, pyF, pzF] = atLocal(0.32, 1.08, 0);
      emitDecoBox(targetGroup, tmpGeos, casters, blockCx, blockCz, pxF, pyF, pzF, 0.14 * scale, 1.28 * scale, 0.18 * scale, decoGildedMat, 0, facingYaw, 0, false, 4);
      // Broad Art Deco shoulders & upper chest
      const [sx, sy, sz] = atLocal(0.02, 1.88, 0);
      emitDecoBox(targetGroup, tmpGeos, casters, blockCx, blockCz, sx, sy, sz, 0.38 * scale, 0.48 * scale, 0.86 * scale, decoBronzeStatueMat, 0, facingYaw, 0, true, 4);
      const [cx2, cy2, cz2] = atLocal(0.21, 1.92, 0);
      emitDecoBox(targetGroup, tmpGeos, casters, blockCx, blockCz, cx2, cy2, cz2, 0.10 * scale, 0.32 * scale, 0.58 * scale, decoGildedMat, 0, facingYaw, 0, false, 4);

      // Stylized serene Art Deco head & radiating gilded sunburst crown
      const [hx, hy, hz] = atLocal(0.06, 2.34, 0);
      emitDecoCyl(targetGroup, tmpGeos, casters, blockCx, blockCz, hx, hy, hz, 0.17 * scale, 0.15 * scale, 0.36 * scale, decoBronzeStatueMat, 10, true);
      const [crx, cry, crz] = atLocal(0.04, 2.56, 0);
      emitDecoBox(targetGroup, tmpGeos, casters, blockCx, blockCz, crx, cry, crz, 0.12 * scale, 0.24 * scale, 0.36 * scale, decoGildedMat, 0, facingYaw, 0.12, true, 4);

      // Raised right arm holding aloft a glowing gilded Art Deco Beacon Torch / Orb
      const [ax, ay, az] = atLocal(0.22, 2.38, 0.38);
      emitDecoBox(targetGroup, tmpGeos, casters, blockCx, blockCz, ax, ay, az, 0.16 * scale, 0.72 * scale, 0.16 * scale, decoBronzeStatueMat, 0.12, facingYaw, -0.28, true, 4);
      const [tx, ty, tz] = atLocal(0.32, 2.86, 0.42);
      emitDecoCyl(targetGroup, tmpGeos, casters, blockCx, blockCz, tx, ty - 0.12 * scale, tz, 0.16 * scale, 0.08 * scale, 0.24 * scale, decoGildedMat, 8, false);
      emitDecoCyl(targetGroup, tmpGeos, casters, blockCx, blockCz, tx, ty + 0.08 * scale, tz, 0.15 * scale, 0.15 * scale, 0.28 * scale, bridgeLanternMat, 8, false);
      if (emitTorchLight) {
        pushLightAnchor(
          lightAnchors,
          blockCx,
          blockCz,
          0,
          tx,
          ty + 0.08 * scale,
          tz,
          0xffd88a,
          12.0,
          36,
          1.4,
          rng() * Math.PI * 2,
          false
        );
      }

      // Left arm & vertical gilded Art Deco heraldic staff
      const [lax, lay, laz] = atLocal(0.14, 1.56, -0.44);
      emitDecoBox(targetGroup, tmpGeos, casters, blockCx, blockCz, lax, lay, laz, 0.15 * scale, 0.62 * scale, 0.15 * scale, decoBronzeStatueMat, 0, facingYaw, 0.15, true, 4);
      const [stx, sty, stz] = atLocal(0.22, 1.48, -0.50);
      emitDecoCyl(targetGroup, tmpGeos, casters, blockCx, blockCz, stx, sty, stz, 0.05 * scale, 0.05 * scale, 2.35 * scale, decoGildedMat, 6, false);

      // Sweeping 4-tier curved Art Deco wings unfurling heroically backward & upward on both sides
      for (const wSide of [-1, 1] as const) {
        for (let tier = 0; tier < 4; tier++) {
          const t = tier / 3;
          const bladeLen = (0.78 + t * 0.72) * scale;
          const bladeH = (0.28 - t * 0.04) * scale;
          const fOff = -0.26 - tier * 0.20;
          const uOff = 1.62 + tier * 0.30;
          const rOff = wSide * (0.34 + tier * 0.24);
          const [wx, wy, wz] = atLocal(fOff, uOff, rOff);
          const wingPitch = 0.42 + t * 0.36;
          const wingYaw = facingYaw + wSide * (0.38 - t * 0.08);
          emitDecoBox(
            targetGroup,
            tmpGeos,
            casters,
            blockCx,
            blockCz,
            wx,
            wy,
            wz,
            bladeLen,
            bladeH,
            0.10 * scale,
            tier === 3 ? decoGildedMat : decoBronzeStatueMat,
            wSide * 0.18,
            wingYaw,
            -wingPitch,
            true,
            4
          );
        }
      }
    } else {
      // 'deco_eagle': Iconic 1930s Art Deco Winged Eagle Crest perched on a gilded brass globe
      emitDecoCyl(targetGroup, tmpGeos, casters, blockCx, blockCz, lx, baseY + 0.62 * scale, lz, 0.34 * scale, 0.34 * scale, 0.54 * scale, decoGildedMat, 10, true);
      // Upright sculpted Art Deco eagle torso & proud puffed chest
      const [bx, by, bz] = atLocal(0.06, 1.32, 0);
      emitDecoCyl(targetGroup, tmpGeos, casters, blockCx, blockCz, bx, by, bz, 0.24 * scale, 0.34 * scale, 0.96 * scale, decoBronzeStatueMat, 10, true);
      // Tapered tail plume sweeping downward behind
      const [tlx, tly, tlz] = atLocal(-0.34, 0.92, 0);
      emitDecoBox(targetGroup, tmpGeos, casters, blockCx, blockCz, tlx, tly, tlz, 0.56 * scale, 0.22 * scale, 0.34 * scale, decoBronzeStatueMat, 0, facingYaw, 0.55, true, 4);
      // Sharp stylized Art Deco eagle head & gilded beak facing outward
      const [hx, hy, hz] = atLocal(0.18, 1.94, 0);
      emitDecoBox(targetGroup, tmpGeos, casters, blockCx, blockCz, hx, hy, hz, 0.42 * scale, 0.30 * scale, 0.26 * scale, decoBronzeStatueMat, 0, facingYaw, -0.1, true, 4);
      const [bkx, bky, bkz] = atLocal(0.42, 1.90, 0);
      emitDecoBox(targetGroup, tmpGeos, casters, blockCx, blockCz, bkx, bky, bkz, 0.22 * scale, 0.14 * scale, 0.14 * scale, decoGildedMat, 0, facingYaw, -0.25, false, 4);

      // Sweeping 3-tier aerodynamic Art Deco eagle wings with gilded leading edges
      for (const wSide of [-1, 1] as const) {
        for (let tier = 0; tier < 3; tier++) {
          const t = tier / 2;
          const bladeLen = (0.85 + t * 0.65) * scale;
          const fOff = -0.18 - tier * 0.18;
          const uOff = 1.24 + tier * 0.28;
          const rOff = wSide * (0.42 + tier * 0.30);
          const [wx, wy, wz] = atLocal(fOff, uOff, rOff);
          const wingYaw = facingYaw + wSide * (0.58 - t * 0.10);
          emitDecoBox(
            targetGroup,
            tmpGeos,
            casters,
            blockCx,
            blockCz,
            wx,
            wy,
            wz,
            bladeLen,
            0.24 * scale,
            0.10 * scale,
            tier === 2 ? decoGildedMat : decoBronzeStatueMat,
            wSide * 0.22,
            wingYaw,
            -(0.35 + t * 0.32),
            true,
            4
          );
        }
      }
    }
  };

  /**
   * Builds a high-detail fancy road bridge mesh + watertight shadow casters + walkable parapet colliders + bridge lamps.
   */
  function buildFancyBridge(
    span: RiverBridgeSpan,
    blockCx: number,
    blockCz: number,
    targetGroup: THREE.Group,
    tmpGeos: THREE.BufferGeometry[],
    casters: StaticShadowCaster[],
    colliders: CollisionBox[],
    lightAnchors: LightAnchor[],
    rng: () => number
  ): void {
    const regTmp = <T extends THREE.BufferGeometry>(g: T): T => {
      tmpGeos.push(g);
      return g;
    };

    const isEW = span.axis === 'EW';
    const spanLen = span.spanMax - span.spanMin;
    const baseYMin = isEW
      ? sampleBridgeAbutmentY(seed, span.spanMin, span.centerPerp)
      : sampleBridgeAbutmentY(seed, span.centerPerp, span.spanMin);
    const baseYMax = isEW
      ? sampleBridgeAbutmentY(seed, span.spanMax, span.centerPerp)
      : sampleBridgeAbutmentY(seed, span.centerPerp, span.spanMax);

    // Helper: bridge-frame (alongS in [0, spanLen], perpT in [-totalHalfW, +totalHalfW]) -> block-local (lx, lz)
    const toLocalXZ = (alongS: number, perpT: number): [number, number] => {
      const alongWorld = span.spanMin + alongS;
      if (isEW) {
        return [alongWorld - blockCx, span.centerPerp + perpT - blockCz];
      }
      return [span.centerPerp + perpT - blockCx, alongWorld - blockCz];
    };

    const yawAlign = isEW ? 0 : -Math.PI / 2;
    const _casterPos = new THREE.Vector3();
    const _casterScale = new THREE.Vector3();
    const _casterMat = new THREE.Matrix4();
    const addBox = (
      alongS: number,
      y: number,
      perpT: number,
      lenAlong: number,
      h: number,
      widPerp: number,
      mat: THREE.Material,
      pitchRad = 0,
      castShadow = true,
      uvRef = 10,
      rollRad = 0
    ) => {
      const [lx, lz] = toLocalXZ(alongS, perpT);
      const geo = regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(lenAlong, h, widPerp), lenAlong, h, widPerp, uvRef));
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(lx, y, lz);
      mesh.rotation.order = 'YZX';
      mesh.rotation.set(rollRad, yawAlign, pitchRad);
      mesh.receiveShadow = true;
      targetGroup.add(mesh);
      if (castShadow) {
        mesh.updateMatrix();
        _casterPos.set(blockCx + lx, y, blockCz + lz);
        _casterScale.set(lenAlong, h, widPerp);
        _casterMat.compose(_casterPos, mesh.quaternion, _casterScale);
        casters.push({ template: UNIT_BOX_OCCLUDER, matrix: _casterMat.clone() });
      }
    };

    // Helper: subtract [gapMin, gapMax] world intervals from [baseMin, baseMax] world interval
    const computeSideIntervals = (
      baseMinW: number,
      baseMaxW: number,
      gaps: ReadonlyArray<[number, number]>
    ): Array<[number, number]> => {
      if (baseMaxW <= baseMinW + 1.0) return [];
      let segs: Array<[number, number]> = [[baseMinW, baseMaxW]];
      for (let gi = 0; gi < gaps.length; gi++) {
        const [g0, g1] = gaps[gi];
        const next: Array<[number, number]> = [];
        for (let si = 0; si < segs.length; si++) {
          const [a, b] = segs[si];
          if (g1 <= a || g0 >= b) {
            next.push([a, b]);
          } else {
            if (g0 > a + 1.0) next.push([a, g0]);
            if (g1 < b - 1.0) next.push([g1, b]);
          }
        }
        segs = next;
      }
      // Convert to bridge-local s in [0, spanLen]
      return segs
        .map(([a, b]): [number, number] => [
          THREE.MathUtils.clamp(a - span.spanMin, 0, spanLen),
          THREE.MathUtils.clamp(b - span.spanMin, 0, spanLen),
        ])
        .filter(([a, b]) => b - a >= 2.0);
    };

    const guardSegsBySide: Record<-1 | 1, Array<[number, number]>> = {
      [-1]: computeSideIntervals(span.guardMin, span.guardMax, span.openMinusGaps),
      [1]: computeSideIntervals(span.guardMin, span.guardMax, span.openPlusGaps),
    };

    const isInsideGuardSegs = (side: -1 | 1, sVal: number, pad = 0): boolean => {
      const segs = guardSegsBySide[side];
      for (let i = 0; i < segs.length; i++) {
        if (sVal >= segs[i][0] + pad && sVal <= segs[i][1] - pad) return true;
      }
      return false;
    };

    // Precompute overhead superstructure span bounds (strictly clear of cross-street gaps on both sides)
    const pickLongestSeg = (segs: ReadonlyArray<[number, number]>): [number, number] | null => {
      let best: [number, number] | null = null;
      for (let i = 0; i < segs.length; i++) {
        if (!best || segs[i][1] - segs[i][0] > best[1] - best[0]) best = segs[i];
      }
      return best;
    };
    const longMinus = pickLongestSeg(guardSegsBySide[-1]);
    const longPlus = pickLongestSeg(guardSegsBySide[1]);
    const superMinS =
      longMinus && longPlus
        ? Math.max(4.0, longMinus[0], longPlus[0])
        : Math.max(4.0, span.guardMin - span.spanMin);
    const superMaxS =
      longMinus && longPlus
        ? Math.min(spanLen - 4.0, longMinus[1], longPlus[1])
        : Math.min(spanLen - 4.0, span.guardMax - span.spanMin);

    // 1. Segmented Gradual-Ramp Roadway Deck, Clear Pedestrian Sidewalks & Structural Deck Belly
    const segCount = Math.max(8, Math.round(spanLen / 7.5));
    const ds = spanLen / segCount;
    const roadW = span.roadHalfW * 2.0;
    const sideW = span.totalHalfW - span.roadHalfW;
    const sideMid = span.roadHalfW + sideW * 0.5;
    const isRusticWood =
      span.style === 'country_wood' || span.style === 'country_wood_covered';
    const isCoveredWood =
      span.style === 'country_wood_covered' && superMaxS - superMinS >= 20.0;
    const isCountry =
      span.style === 'country_stone' || span.style === 'country_truss' || isRusticWood;
    const deckRoadMat = isRusticWood
      ? rusticDeckPlankMat
      : isCountry
        ? mats.sootConcrete
        : mats.asphalt;
    const deckTrimMat = isRusticWood
      ? rusticTimberMat
      : span.style === 'country_stone'
        ? mats.sootConcrete
        : mats.limestone;
    const railMat = isRusticWood
      ? rusticDarkBeamMat
      : span.style === 'art_deco_canal' || span.style === 'tied_arch'
        ? bridgeSteelMat
        : span.style === 'country_truss'
          ? bridgeTrussMat
          : deckTrimMat;

    for (let i = 0; i < segCount; i++) {
      const s0 = i * ds;
      const s1 = (i + 1) * ds;
      const sMid = (s0 + s1) * 0.5;
      const p0 = evalBridgeProfileY(span, span.spanMin + s0, baseYMin, baseYMax);
      const p1 = evalBridgeProfileY(span, span.spanMin + s1, baseYMin, baseYMax);
      const yMid = (p0.y + p1.y) * 0.5;
      const dy = p1.y - p0.y;
      const segLen = Math.hypot(ds, dy) + 0.08;
      const pitch = Math.atan2(dy, ds);

      // Roadway slab (weathered timber planks on rustic bridges, concrete/asphalt on urban bridges)
      addBox(sMid, yMid - 0.36, 0, segLen, 0.72, roadW, deckRoadMat, pitch, true, isRusticWood ? 6 : 12);

      // Heavy longitudinal timber stringer girders underneath rustic wood bridges
      if (isRusticWood) {
        const strOuter = Math.max(1.2, span.roadHalfW - 0.35);
        const strInner = strOuter * 0.34;
        for (const strPerp of [-strOuter, -strInner, strInner, strOuter]) {
          addBox(sMid, yMid - 0.86, strPerp, segLen + 0.04, 0.44, 0.34, rusticDarkBeamMat, pitch, Math.abs(strPerp) > strInner + 0.2, 6);
        }
      }

      // Dashed golden road centerline (downtown & midtown)
      if (!isCountry && i % 2 === 0) {
        addBox(sMid, yMid + 0.015, 0, segLen * 0.52, 0.02, 0.18, roadStripeMat, pitch, false, 4);
      }
    }

    // 1a. Raised Pedestrian Sidewalks (trimmed cleanly at open cross-street mouths) + Smooth Lateral Approach Ramps
    for (const side of [-1, 1] as const) {
      const sideCutouts: Array<[number, number]> = [];
      for (let ji = 0; ji < span.junctions.length; ji++) {
        const j = span.junctions[ji];
        if (j.side !== side) continue;
        const cutHalf = j.rampLen > 0.5 ? j.totalHalfW : j.roadHalfW;
        sideCutouts.push([j.alongCenter - cutHalf, j.alongCenter + cutHalf]);
      }
      const walkSegs = computeSideIntervals(span.spanMin, span.spanMax, sideCutouts);
      for (let wi = 0; wi < walkSegs.length; wi++) {
        const [w0, w1] = walkSegs[wi];
        const wLen = w1 - w0;
        const wSteps = Math.max(1, Math.round(wLen / 7.5));
        const wDs = wLen / wSteps;
        for (let k = 0; k < wSteps; k++) {
          const sa = w0 + k * wDs;
          const sb = sa + wDs;
          const sm = (sa + sb) * 0.5;
          const pa = evalBridgeProfileY(span, span.spanMin + sa, baseYMin, baseYMax);
          const pb = evalBridgeProfileY(span, span.spanMin + sb, baseYMin, baseYMax);
          const ym = (pa.y + pb.y) * 0.5;
          const dy = pb.y - pa.y;
          const sLen = Math.hypot(wDs, dy) + 0.06;
          const pitch = Math.atan2(dy, wDs);
          addBox(sm, ym - 0.24, side * sideMid, sLen, 0.76, sideW + 0.1, deckTrimMat, pitch, true, 8);
          // Heavy timber wheel-guard curb separating farm wagon/car roadway from plank walkway
          if (isRusticWood) {
            addBox(sm, ym + 0.22, side * (span.roadHalfW + 0.12), sLen, 0.20, 0.22, rusticDarkBeamMat, pitch, false, 6);
          }
        }
      }

      // Emit flush roadway mouths (for flat junctions) and smooth C1-curved lateral approach ramps (for elevated junctions)
      const emitSmoothRampSurface = (
        alongMinW: number,
        alongMaxW: number,
        rampL: number,
        yOff: number,
        mat: THREE.Material,
        nu: number,
        nv: number
      ) => {
        const positions: number[] = [];
        const uvs: number[] = [];
        const indices: number[] = [];
        const flipWinding = isEW ? side > 0 : side < 0;
        const yBot = Math.min(baseYMin, baseYMax) - 4.2;

        const evalPt = (uFrac: number, vFrac: number): [number, number, number] => {
          const alongW = THREE.MathUtils.lerp(alongMinW, alongMaxW, uFrac);
          const dOut = rampL * vFrac;
          const perpW = span.centerPerp + side * (span.roadHalfW + dOut);
          const clampedAlong = THREE.MathUtils.clamp(alongW, span.spanMin, span.spanMax);
          const profY = evalBridgeProfileY(span, clampedAlong, baseYMin, baseYMax).y;
          const bY = THREE.MathUtils.lerp(baseYMin, baseYMax, (clampedAlong - span.spanMin) / spanLen);
          const t = THREE.MathUtils.clamp(1.0 - vFrac, 0, 1);
          const ease = t * t * (3.0 - 2.0 * t);
          const y = bY + (profY - bY) * ease + yOff + (ease > 0.001 ? 0.002 * ease : 0);
          const lx = (isEW ? alongW : perpW) - blockCx;
          const lz = (isEW ? perpW : alongW) - blockCz;
          return [lx, y, lz];
        };

        // Top surface vertices
        for (let iv = 0; iv <= nv; iv++) {
          const vf = iv / nv;
          for (let iu = 0; iu <= nu; iu++) {
            const uf = iu / nu;
            const [lx, y, lz] = evalPt(uf, vf);
            positions.push(lx, y, lz);
            uvs.push((lx + blockCx) / 10.0, (lz + blockCz) / 10.0);
          }
        }
        const stride = nu + 1;
        for (let iv = 0; iv < nv; iv++) {
          for (let iu = 0; iu < nu; iu++) {
            const i00 = iv * stride + iu;
            const i10 = i00 + 1;
            const i01 = i00 + stride;
            const i11 = i01 + 1;
            if (flipWinding) {
              indices.push(i00, i01, i11, i00, i11, i10);
            } else {
              indices.push(i00, i10, i11, i00, i11, i01);
            }
          }
        }

        // Solid vertical retaining skirts along all 4 sides down to yBot (-4.2m riverbed) so zero floating gap
        const pushQuad = (a: [number, number, number], b: [number, number, number], c: [number, number, number], d: [number, number, number]) => {
          const base = positions.length / 3;
          positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], d[0], d[1], d[2]);
          uvs.push(0, 1, 1, 1, 1, 0, 0, 0);
          indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
        };
        for (const edgeU of [0, 1] as const) {
          for (let iv = 0; iv < nv; iv++) {
            const pA = evalPt(edgeU, iv / nv);
            const pB = evalPt(edgeU, (iv + 1) / nv);
            const bA: [number, number, number] = [pA[0], yBot, pA[2]];
            const bB: [number, number, number] = [pB[0], yBot, pB[2]];
            const flipEdge = (edgeU === 0) !== flipWinding;
            if (flipEdge) {
              pushQuad(pA, pB, bB, bA);
            } else {
              pushQuad(pB, pA, bA, bB);
            }
          }
        }
        for (const edgeV of [0, 1] as const) {
          for (let iu = 0; iu < nu; iu++) {
            const pA = evalPt(iu / nu, edgeV);
            const pB = evalPt((iu + 1) / nu, edgeV);
            const bA: [number, number, number] = [pA[0], yBot, pA[2]];
            const bB: [number, number, number] = [pB[0], yBot, pB[2]];
            const flipEdge = (edgeV === 1) !== flipWinding;
            if (flipEdge) {
              pushQuad(pA, pB, bB, bA);
            } else {
              pushQuad(pB, pA, bA, bB);
            }
          }
        }

        const geo = regTmp(new THREE.BufferGeometry());
        geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
        geo.setIndex(indices);
        geo.computeVertexNormals();
        const mesh = new THREE.Mesh(geo, mat);
        mesh.receiveShadow = true;
        targetGroup.add(mesh);
      };

      for (let ji = 0; ji < span.junctions.length; ji++) {
        const j = span.junctions[ji];
        if (j.side !== side) continue;
        if (j.rampLen > 0.5) {
          // Smooth triangulated roadway ramp (exact match to evalRiverBridgeDeckAt!)
          emitSmoothRampSurface(
            j.alongCenter - j.roadHalfW,
            j.alongCenter + j.roadHalfW,
            j.rampLen,
            0.0,
            deckRoadMat,
            4,
            10
          );
          // Smooth raised sidewalks flanking both sides of the lateral approach ramp
          emitSmoothRampSurface(
            j.alongCenter - j.totalHalfW,
            j.alongCenter - j.roadHalfW,
            j.rampLen,
            0.14,
            deckTrimMat,
            1,
            10
          );
          emitSmoothRampSurface(
            j.alongCenter + j.roadHalfW,
            j.alongCenter + j.totalHalfW,
            j.rampLen,
            0.14,
            deckTrimMat,
            1,
            10
          );
          // Shadow caster for the elevated ramp prism
          const midPerp = side * (span.roadHalfW + j.rampLen * 0.35);
          const midAlongS = THREE.MathUtils.clamp(j.alongCenter - span.spanMin, 0, spanLen);
          const [rlx, rlz] = toLocalXZ(midAlongS, midPerp);
          const rDeckY = evalBridgeProfileY(
            span,
            THREE.MathUtils.clamp(j.alongCenter, span.spanMin, span.spanMax),
            baseYMin,
            baseYMax
          ).y;
          if (rDeckY > 0.08) {
            pushStaticBoxCaster(
              casters,
              blockCx,
              blockCz,
              0,
              rlx,
              rDeckY * 0.3 - 0.25,
              rlz,
              isEW ? j.totalHalfW * 2.0 : j.rampLen * 0.7,
              rDeckY * 0.6 + 0.5,
              isEW ? j.rampLen * 0.7 : j.totalHalfW * 2.0
            );
          }
        } else {
          // Flat cross-street mouth: emit flush asphalt roadway slab replacing the +0.14m bridge sidewalk
          const m0 = Math.max(0, j.alongCenter - j.roadHalfW - span.spanMin);
          const m1 = Math.min(spanLen, j.alongCenter + j.roadHalfW - span.spanMin);
          if (m1 > m0 + 0.3) {
            const sm = (m0 + m1) * 0.5;
            const pa = evalBridgeProfileY(span, span.spanMin + m0, baseYMin, baseYMax);
            const pb = evalBridgeProfileY(span, span.spanMin + m1, baseYMin, baseYMax);
            const ym = (pa.y + pb.y) * 0.5;
            const dy = pb.y - pa.y;
            const pitch = Math.atan2(dy, m1 - m0);
            addBox(sm, ym - 0.36, side * sideMid, Math.hypot(m1 - m0, dy) + 0.06, 0.72, sideW + 0.1, deckRoadMat, pitch, false, 12);
          }
        }
      }
    }

    // 1b. Outer-Rim Bridge Guard Rails & Parapet Colliders:
    // Mounted strictly OUTSIDE the clear pedestrian sidewalk (inner face at totalHalfW = 8.4m / 7.4m)
    // and ONLY over actual chasm guardSegments (never across canal esplanades, bank sidewalks,
    // house frontages, or open intersecting streets/turning streetcar tracks!).
    const railH = span.style === 'country_stone' || span.style === 'beaux_arts' ? 1.02 : 1.1;
    const colliderMinY = Math.min(baseYMin, baseYMax) - 1.0;
    const colliderMaxY = Math.max(baseYMin, baseYMax) + span.archRise + 2.4;

    for (const side of [-1, 1] as const) {
      const segs = guardSegsBySide[side];
      const paraPerp = side * (span.totalHalfW + 0.16);
      for (let gi = 0; gi < segs.length; gi++) {
        const [g0, g1] = segs[gi];
        const gLen = g1 - g0;
        const gSteps = Math.max(1, Math.round(gLen / (isRusticWood ? 3.2 : 7.5)));
        const gDs = gLen / gSteps;

        for (let k = 0; k < gSteps; k++) {
          const sa = g0 + k * gDs;
          const sb = sa + gDs;
          const sm = (sa + sb) * 0.5;
          const pa = evalBridgeProfileY(span, span.spanMin + sa, baseYMin, baseYMax);
          const pb = evalBridgeProfileY(span, span.spanMin + sb, baseYMin, baseYMax);
          const ym = (pa.y + pb.y) * 0.5;
          const dy = pb.y - pa.y;
          const sLen = Math.hypot(gDs, dy) + 0.06;
          const pitch = Math.atan2(dy, gDs);

          // Supporting outer fascia ledger under the outer-rim guard rail
          addBox(
            sm,
            ym - 0.24,
            paraPerp,
            sLen,
            0.76,
            0.36,
            isRusticWood ? rusticDarkBeamMat : deckTrimMat,
            pitch,
            false,
            6
          );

          // Inside the covered bridge house span, the timber barn walls serve as the enclosure
          if (isCoveredWood && sm >= superMinS - 0.2 && sm <= superMaxS + 0.2) {
            continue;
          }

          if (isRusticWood) {
            // Rustic split-timber farm guard rail: heavy curb rail, twin rough-sawn planks & stout timber posts
            addBox(sm, ym + 0.14 + 0.14, paraPerp, sLen, 0.24, 0.26, rusticDarkBeamMat, pitch, true, 6);
            addBox(sm, ym + 0.14 + 0.58, paraPerp, sLen, 0.14, 0.16, rusticTimberMat, pitch, true, 6);
            addBox(sm, ym + 0.14 + 1.04, paraPerp, sLen, 0.16, 0.18, rusticTimberMat, pitch, true, 6);
            addBox(sa, pa.y + 0.14 + 0.58, paraPerp, 0.22, 1.18, 0.24, rusticDarkBeamMat, 0, true, 4);
            if (k === gSteps - 1) {
              addBox(sb, pb.y + 0.14 + 0.58, paraPerp, 0.22, 1.18, 0.24, rusticDarkBeamMat, 0, true, 4);
            }
          } else if (span.style === 'beaux_arts' || span.style === 'country_stone') {
            addBox(sm, ym + 0.14 + railH * 0.5, paraPerp, sLen, railH, 0.30, deckTrimMat, pitch, true, 6);
            addBox(sm, ym + 0.14 + railH + 0.07, paraPerp, sLen + 0.04, 0.14, 0.40, mats.limestone, pitch, false, 6);
          } else {
            addBox(sm, ym + 0.14 + 0.20, paraPerp, sLen, 0.40, 0.28, deckTrimMat, pitch, true, 6);
            addBox(sm, ym + 0.14 + railH, paraPerp, sLen, 0.11, 0.20, railMat, pitch, true, 6);
            addBox(sm, ym + 0.14 + railH * 0.60, paraPerp, sLen, 0.07, 0.12, railMat, pitch, false, 6);
            addBox(sm, ym + 0.14 + railH * 0.55, paraPerp, 0.20, railH * 0.9, 0.22, railMat, 0, true, 4);
          }
        }

        // Protective parapet collider strictly matching this chasm guard segment (outer edge -> never blocks sidewalks!)
        const colPerp = side * (span.totalHalfW + 0.18);
        const [lx, lz] = toLocalXZ((g0 + g1) * 0.5, colPerp);
        if (isEW) {
          colliders.push(
            localBoxToWorldAABB(blockCx, blockCz, 0, lx, lz, gLen * 0.5, 0.22, colliderMaxY, colliderMinY)
          );
        } else {
          colliders.push(
            localBoxToWorldAABB(blockCx, blockCz, 0, lx, lz, 0.22, gLen * 0.5, colliderMaxY, colliderMinY)
          );
        }
      }
    }

    // 2. Massive Rusticated Stone Abutments, Decorative Landing Skirting, Timber Trestle Bents & River Piers
    const waterY = evalRiverWaterSurfaceYAt(
      isEW ? (span.spanMin + span.spanMax) * 0.5 : span.centerPerp,
      isEW ? span.centerPerp : (span.spanMin + span.spanMax) * 0.5
    );
    const pierBotY = waterY - 4.2;

    const archStartS = Math.max(4.0, span.guardMin - span.spanMin);
    const archEndS = Math.min(spanLen - 4.0, span.guardMax - span.spanMin);

    // Helper: check if an outward ornamental projection on `side` would overlap an open cross-street junction/ramp
    const isInJunctionProjectionZone = (side: -1 | 1, sLocal: number, pad = 0.65): boolean => {
      const alongW = span.spanMin + sLocal;
      for (let ji = 0; ji < span.junctions.length; ji++) {
        const j = span.junctions[ji];
        if (j.side !== side) continue;
        if (Math.abs(alongW - j.alongCenter) <= j.totalHalfW + pad) return true;
      }
      return false;
    };

    // End abutments anchoring spanMin & spanMax deep below riverbed
    const endAbutMat = isRusticWood ? rusticFieldStoneMat : mats.sootConcrete;
    for (const endIdx of [0, 1] as const) {
      const sEnd = endIdx === 0 ? 1.8 : spanLen - 1.8;
      const yEnd = endIdx === 0 ? baseYMin : baseYMax;
      const hAbut = Math.max(2.0, yEnd - 0.15 - pierBotY);
      addBox(sEnd, pierBotY + hAbut * 0.5, 0, 4.4, hAbut, span.totalHalfW * 2.0 + 0.4, endAbutMat, 0, true, 8);
    }

    // 2a. Rustic Farm Bridge Fieldstone Wing Embankments & Multi-Pile Timber Trestle Bents
    if (isRusticWood) {
      const approachRanges: Array<[number, number]> = [
        [0.0, Math.min(spanLen * 0.44, archStartS)],
        [Math.max(spanLen * 0.56, archEndS), spanLen],
      ];
      for (let rIdx = 0; rIdx < approachRanges.length; rIdx++) {
        const [r0, r1] = approachRanges[rIdx];
        const rLen = r1 - r0;
        if (rLen < 3.0) continue;
        const steps = Math.max(2, Math.round(rLen / 6.5));
        const stepDs = rLen / steps;
        const coreHalfW = span.totalHalfW - 0.08;
        for (let k = 0; k < steps; k++) {
          const sa = r0 + k * stepDs;
          const sb = sa + stepDs;
          const sm = (sa + sb) * 0.5;
          const pa = evalBridgeProfileY(span, span.spanMin + sa, baseYMin, baseYMax);
          const pb = evalBridgeProfileY(span, span.spanMin + sb, baseYMin, baseYMax);
          const ym = (pa.y + pb.y) * 0.5;
          const dy = pb.y - pa.y;
          const pitch = Math.atan2(dy, stepDs);
          const topY = Math.min(pa.y, pb.y) - 0.52;
          const coreH = Math.max(1.4, topY - pierBotY);

          // Dry-laid river fieldstone embankment core under rustic approaches
          addBox(sm, pierBotY + coreH * 0.5, 0, stepDs + 0.14, coreH, coreHalfW * 2.0, rusticFieldStoneMat, 0, true, 8);
          for (const side of [-1, 1] as const) {
            if (isInJunctionProjectionZone(side, sm, 0.8)) continue;
            // Heavy timber crib retaining log along upper embankment shoulder
            addBox(sm, ym - 0.58, side * (span.totalHalfW + 0.08), Math.hypot(stepDs, dy) + 0.08, 0.34, 0.36, rusticDarkBeamMat, pitch, false, 6);
            // Stout vertical timber crib post bracing the stone wing embankment
            const postH = Math.max(1.4, pa.y - 0.48 - pierBotY);
            addBox(sa, pierBotY + postH * 0.5, side * (span.totalHalfW + 0.14), 0.38, postH, 0.38, rusticDarkBeamMat, 0, true, 6);
          }
        }
      }

      // Authentic multi-pile timber trestle bents with diagonal X-bracing & waterline fieldstone rock cribs
      const chasmLen = Math.max(10.0, archEndS - archStartS);
      const bentCount = Math.max(2, Math.round(chasmLen / 12.5));
      const bentDs = chasmLen / bentCount;
      const pileOuter = Math.max(2.0, span.totalHalfW - 0.55);
      const pilePerps = [-pileOuter, 0, pileOuter];

      for (let bi = 0; bi <= bentCount; bi++) {
        const sBent = archStartS + bi * bentDs;
        const deckY = evalBridgeProfileY(span, span.spanMin + sBent, baseYMin, baseYMax).y;
        const capY = deckY - 0.96;
        const pileTopY = capY - 0.22;
        const pileH = Math.max(2.0, pileTopY - pierBotY);

        // Heavy transverse timber cap beam spanning all 3 pilings under the deck stringers
        addBox(sBent, capY, 0, 0.50, 0.46, span.totalHalfW * 2.0 + 0.8, rusticDarkBeamMat, 0, true, 6);

        // 3 stout vertical creosote timber pilings driven deep into the riverbed
        for (let pi = 0; pi < pilePerps.length; pi++) {
          const pp = pilePerps[pi];
          addBox(sBent, pierBotY + pileH * 0.5, pp, 0.42, pileH, 0.42, rusticDarkBeamMat, 0, true, 6);
        }

        // Fieldstone rock-filled timber crib footing protecting piling bases at waterline
        const cribTopY = Math.min(capY - 1.1, waterY + 0.55);
        const cribH = cribTopY - pierBotY;
        if (cribH > 0.8) {
          addBox(sBent, pierBotY + cribH * 0.5, 0, 1.65, cribH, span.totalHalfW * 2.0 + 1.3, rusticFieldStoneMat, 0, true, 8);
          addBox(sBent, cribTopY + 0.1, 0, 1.82, 0.24, span.totalHalfW * 2.0 + 1.45, rusticDarkBeamMat, 0, false, 6);
        }

        // Transverse diagonal timber X-bracing between outer & center pilings above waterline
        const braceBotY = Math.max(pierBotY + 0.8, cribTopY + 0.12);
        const braceTopY = capY - 0.22;
        const braceH = braceTopY - braceBotY;
        if (braceH > 0.85) {
          const braceMidY = (braceBotY + braceTopY) * 0.5;
          for (const bayMidP of [-pileOuter * 0.5, pileOuter * 0.5]) {
            const diagLen = Math.hypot(pileOuter, braceH);
            const diagAng = Math.atan2(braceH, pileOuter);
            addBox(sBent + 0.22, braceMidY, bayMidP, 0.16, 0.22, diagLen, rusticTimberMat, 0, false, 4, diagAng);
            addBox(sBent - 0.22, braceMidY, bayMidP, 0.16, 0.22, diagLen, rusticTimberMat, 0, false, 4, -diagAng);
          }
        }

        // Longitudinal diagonal timber knee-braces rising from outer pilings to deck stringers
        if (braceH > 0.8) {
          for (const side of [-1, 1] as const) {
            const kp = side * pileOuter;
            for (const dir of [-1, 1] as const) {
              if ((bi === 0 && dir < 0) || (bi === bentCount && dir > 0)) continue;
              addBox(
                sBent + dir * 1.15,
                capY - 0.85,
                kp,
                2.55,
                0.26,
                0.26,
                rusticDarkBeamMat,
                dir * 0.68,
                true,
                4
              );
            }
          }
        }
      }
    } else if (!span.isCanal) {
      // 2a (Urban/Stone). Decorative Masonry Landing Skirting & Monumental Arch-Springing Skewback Piers (Midtown & Country):
      // Encloses the entire space under landing approaches and buries all under-deck arch toes & tied-arch
      // springing shoes cleanly inside solid rusticated masonry with pilasters, molded cornices & blind-arch relief.
      const springStartS =
        span.style === 'tied_arch' || span.style === 'country_truss' ? superMinS : archStartS;
      const springEndS =
        span.style === 'tied_arch' || span.style === 'country_truss' ? superMaxS : archEndS;
      const skirtRanges: Array<[number, number, number]> = [
        [0.0, Math.min(spanLen * 0.44, springStartS + 1.6), springStartS],
        [Math.max(spanLen * 0.56, springEndS - 1.6), spanLen, springEndS],
      ];

      for (let rIdx = 0; rIdx < skirtRanges.length; rIdx++) {
        const [r0, r1, springS] = skirtRanges[rIdx];
        const rLen = r1 - r0;
        if (rLen < 3.5) continue;

        // Solid recessed masonry core wall following the gradual ramp profile down to pierBotY
        const skirtSteps = Math.max(2, Math.round(rLen / 6.5));
        const skirtDs = rLen / skirtSteps;
        const coreHalfW = span.totalHalfW - 0.06;

        for (let k = 0; k < skirtSteps; k++) {
          const sa = r0 + k * skirtDs;
          const sb = sa + skirtDs;
          const sm = (sa + sb) * 0.5;
          const pa = evalBridgeProfileY(span, span.spanMin + sa, baseYMin, baseYMax);
          const pb = evalBridgeProfileY(span, span.spanMin + sb, baseYMin, baseYMax);
          const ym = (pa.y + pb.y) * 0.5;
          const dy = pb.y - pa.y;
          const pitch = Math.atan2(dy, skirtDs);
          const segLen = Math.hypot(skirtDs, dy) + 0.08;
          const topY = Math.min(pa.y, pb.y) - 0.34;
          const coreH = Math.max(1.5, topY - pierBotY);

          // Main recessed dark-masonry spandrel core wall beneath the bridge deck
          addBox(sm, pierBotY + coreH * 0.5, 0, skirtDs + 0.14, coreH, coreHalfW * 2.0, mats.sootConcrete, 0, true, 10);

          // Decorative fascia cornice molding, rusticated base plinth & blind-arch voussoir relief on each exposed side
          for (const side of [-1, 1] as const) {
            if (isInJunctionProjectionZone(side, sm, 0.8)) continue;
            const facePerp = side * (span.totalHalfW + 0.08);
            // Sloped limestone cornice belt directly below sidewalk edge
            addBox(sm, ym - 0.44, facePerp, segLen, 0.28, 0.34, deckTrimMat, pitch, false, 6);
            // Decorative recessed limestone spandrel blind-arch lintel + keystone accent between pilasters
            if (!isCountry && skirtDs >= 4.2) {
              addBox(sm, ym - 0.88, side * (span.totalHalfW + 0.02), skirtDs * 0.68, 0.32, 0.22, deckTrimMat, pitch, false, 6);
              addBox(sm, ym - 0.78, side * (span.totalHalfW + 0.10), 0.54, 0.54, 0.26, mats.limestone, 0, false, 4);
              // Subtle lower horizontal stone stringcourse band
              const bandY = Math.max(pierBotY + 1.2, ym - 1.95);
              addBox(sm, bandY, side * (span.totalHalfW + 0.06), skirtDs + 0.06, 0.24, 0.28, deckTrimMat, 0, false, 6);
            }
            // Rusticated granite water-table base plinth along the lower bank/waterline
            const plinthTop = Math.min(topY - 0.4, waterY + 1.45);
            const plinthH = plinthTop - pierBotY;
            if (plinthH > 0.6) {
              addBox(sm, pierBotY + plinthH * 0.5, side * (span.totalHalfW + 0.14), skirtDs + 0.1, plinthH, 0.44, mats.sootConcrete, 0, false, 8);
            }
          }
        }

        // Rhythmic projecting vertical limestone pilasters along the landing skirt (every ~6.5m)
        for (let k = 0; k <= skirtSteps; k++) {
          const sp = r0 + k * skirtDs;
          // Skip pilaster right on top of the monumental skewback pier (drawn separately below)
          if (Math.abs(sp - springS) < 2.6) continue;
          const deckP = evalBridgeProfileY(span, span.spanMin + sp, baseYMin, baseYMax).y;
          const pilTop = deckP - 0.26;
          const pilH = Math.max(1.5, pilTop - pierBotY);
          for (const side of [-1, 1] as const) {
            if (isInJunctionProjectionZone(side, sp, 0.8)) continue;
            const pilPerp = side * (span.totalHalfW + 0.14);
            addBox(sp, pierBotY + pilH * 0.5, pilPerp, 0.92, pilH, 0.42, deckTrimMat, 0, true, 6);
            // Stepped Art Deco corbel capital right beneath the cornice
            addBox(sp, pilTop - 0.18, side * (span.totalHalfW + 0.20), 1.18, 0.34, 0.52, mats.limestone, 0, false, 4);
            if (!isCountry) {
              addBox(sp, pilTop - 0.52, side * (span.totalHalfW + 0.22), 0.72, 0.14, 0.46, mats.agedBrass, 0, false, 4);
            }
          }
        }

        // Monumental Arch-Springing Skewback Pier enclosing raw arch endings & thrust shoes
        const pierCenterS = rIdx === 0 ? springS - 0.7 : springS + 0.7;
        const pierDeckY = evalBridgeProfileY(span, span.spanMin + pierCenterS, baseYMin, baseYMax).y;
        const skewTopY = pierDeckY - 0.18;
        const skewH = Math.max(2.2, skewTopY - pierBotY);
        const skewW = 4.8;

        // Solid full-width pier core burying all 3 under-deck arch toes cleanly inside masonry
        addBox(pierCenterS, pierBotY + skewH * 0.5, 0, skewW, skewH, span.totalHalfW * 2.0 + 0.4, deckTrimMat, 0, true, 8);

        for (const side of [-1, 1] as const) {
          if (isInJunctionProjectionZone(side, pierCenterS, 1.4)) continue;
          // Projecting stepped granite/limestone buttress pier + cornice cap + cutwater base
          const butPerp = side * (span.totalHalfW + 0.52);
          addBox(pierCenterS, pierBotY + skewH * 0.5, butPerp, skewW + 0.4, skewH, 1.15, deckTrimMat, 0, true, 6);
          addBox(pierCenterS, skewTopY - 0.14, side * (span.totalHalfW + 0.62), skewW + 0.9, 0.42, 1.38, mats.limestone, 0, true, 6);
          // Stepped rusticated waterline cutwater footing
          const footH = Math.max(1.2, Math.min(skewTopY - 0.6, waterY + 1.85) - pierBotY);
          addBox(pierCenterS, pierBotY + footH * 0.5, side * (span.totalHalfW + 0.78), skewW + 1.1, footH, 1.55, mats.sootConcrete, 0, true, 8);
          if (!isCountry) {
            // Decorative recessed Art Deco fluted vertical medallion on pier cheek
            addBox(pierCenterS, skewTopY - 1.15, side * (span.totalHalfW + 1.12), 1.45, 1.35, 0.18, mats.sootConcrete, 0, false, 4);
            addBox(pierCenterS, skewTopY - 0.58, side * (span.totalHalfW + 1.16), 1.85, 0.18, 0.22, mats.agedBrass, 0, false, 4);
          }
          // Heavy cast-steel skewback thrust housing anchoring tied_arch & country_truss end shoes (outside sidewalk!)
          if (span.style === 'tied_arch' || span.style === 'country_truss') {
            const shoeDeckY = evalBridgeProfileY(span, span.spanMin + springS, baseYMin, baseYMax).y;
            addBox(springS, shoeDeckY + 0.42, side * (span.totalHalfW + 0.40), 2.1, 1.35, 0.80, bridgeSteelMat, 0, true, 4);
            addBox(springS, shoeDeckY - 0.12, side * (span.totalHalfW + 0.44), 2.6, 0.42, 0.88, mats.limestone, 0, true, 4);
          }
        }
      }
    }

    // Central cutwater stone pier(s) for long multi-arch bridges (canal, beaux_arts, country_stone)
    const pierFracs: number[] =
      span.style === 'art_deco_canal'
        ? [0.5]
        : span.style === 'beaux_arts'
          ? [0.333, 0.667]
          : span.style === 'country_stone' && spanLen > 60
            ? [0.5]
            : [];

    for (let pi = 0; pi < pierFracs.length; pi++) {
      const f = pierFracs[pi];
      const sPier = spanLen * f;
      const deckY = evalBridgeProfileY(span, span.spanMin + sPier, baseYMin, baseYMax).y;
      const pierH = Math.max(2.5, deckY - 0.45 - pierBotY);
      // Main pier shaft
      addBox(sPier, pierBotY + pierH * 0.5, 0, 4.6, pierH, span.totalHalfW * 2.0 + 2.4, mats.limestone, 0, true, 8);
      // Boat-prow triangular cutwaters projecting upstream & downstream
      for (const side of [-1, 1] as const) {
        const cutPerp = side * (span.totalHalfW + 2.0);
        addBox(sPier, pierBotY + pierH * 0.42, cutPerp, 3.0, pierH * 0.84, 2.2, mats.sootConcrete, 0, true, 6);
        // Beaux-Arts projecting scenic overlook balcony perched over each pier (outside outer rail!)
        if (span.style === 'beaux_arts' && isInsideGuardSegs(side, sPier, 2.5)) {
          addBox(sPier, deckY - 0.14, side * (span.totalHalfW + 1.25), 5.2, 0.55, 2.1, mats.limestone, 0, true, 6);
          addBox(sPier, deckY + 0.65, side * (span.totalHalfW + 2.15), 5.2, 1.05, 0.32, mats.limestone, 0, true, 6);
        }
      }
    }

    // 3. Under-Deck Structural Arches (Canal Twin Arches, Beaux-Arts Triple Arches, Country Stone Arches)
    if (
      span.style === 'art_deco_canal' ||
      span.style === 'beaux_arts' ||
      span.style === 'country_stone'
    ) {
      // Tuck arch toes 0.6m into skewback & mid-river piers so zero raw arch geometry endings ever show!
      const tuck = span.isCanal ? 0.0 : 0.65;
      const aMin = Math.max(2.5, archStartS - tuck);
      const aMax = Math.min(spanLen - 2.5, archEndS + tuck);
      const archSpans: Array<[number, number]> =
        pierFracs.length === 0
          ? [[aMin, aMax]]
          : pierFracs.length === 1
            ? [
                [aMin, spanLen * 0.5 - 1.75],
                [spanLen * 0.5 + 1.75, aMax],
              ]
            : [
                [aMin, spanLen * 0.333 - 1.75],
                [spanLen * 0.333 + 1.75, spanLen * 0.667 - 1.75],
                [spanLen * 0.667 + 1.75, aMax],
              ];
      const archMat = span.style === 'art_deco_canal' ? bridgeSteelMat : deckTrimMat;
      const ribOffsets = [-span.totalHalfW + 0.45, 0, span.totalHalfW - 0.45];

      for (let ai = 0; ai < archSpans.length; ai++) {
        const [a0, a1] = archSpans[ai];
        const aLen = a1 - a0;
        if (aLen < 8.0) continue;
        const steps = 10;
        for (let k = 0; k < steps; k++) {
          const t0 = k / steps;
          const t1 = (k + 1) / steps;
          const sA = a0 + aLen * t0;
          const sB = a0 + aLen * t1;
          const sM = (sA + sB) * 0.5;
          const deckA = evalBridgeProfileY(span, span.spanMin + sA, baseYMin, baseYMax).y;
          const deckB = evalBridgeProfileY(span, span.spanMin + sB, baseYMin, baseYMax).y;
          const springY = waterY + 0.55;
          const crownA = deckA - 0.72;
          const crownB = deckB - 0.72;
          const yA = springY + (crownA - springY) * Math.sin(t0 * Math.PI);
          const yB = springY + (crownB - springY) * Math.sin(t1 * Math.PI);
          const dS = sB - sA;
          const dY = yB - yA;
          const segL = Math.hypot(dS, dY) + 0.12;
          const ang = Math.atan2(dY, dS);
          const yM = (yA + yB) * 0.5;

          for (let ri = 0; ri < ribOffsets.length; ri++) {
            const perp = ribOffsets[ri];
            const isOuter = ri !== 1;
            addBox(sM, yM, perp, segL, isOuter ? 0.68 : 0.52, isOuter ? 0.62 : 0.45, archMat, ang, isOuter, 6);
            if (isOuter && k > 0 && k < steps - 1 && k % 2 === 0) {
              const strutTop = (deckA + deckB) * 0.5 - 0.55;
              const strutH = strutTop - yM;
              if (strutH > 0.35) {
                addBox(sM, yM + strutH * 0.5, perp, 0.34, strutH, 0.38, archMat, 0, true, 4);
              }
            }
          }
        }
      }
    }

    // 4. Overhead Signature Superstructure for Midtown Tied-Arch & Country Steel Pratt Truss Bridges:
    // Positioned strictly OUTSIDE the pedestrian sidewalks (totalHalfW + 0.24) and spanning strictly
    // over the guarded river chasm clear of ALL open cross-street gaps on both sides, with overhead
    // sway bracing >= 7.5m above deck to clear streetcars and overhead trolley contact/span wires cleanly!
    if (span.style === 'tied_arch' && superMaxS - superMinS >= 22.0) {
      const a0 = superMinS;
      const a1 = superMaxS;
      const aLen = a1 - a0;
      const archPeakRise = Math.min(14.5, Math.max(9.2, aLen * 0.13));
      const steps = 14;
      const ribPerp = span.totalHalfW + 0.24;

      for (let k = 0; k < steps; k++) {
        const t0 = k / steps;
        const t1 = (k + 1) / steps;
        const sA = a0 + aLen * t0;
        const sB = a0 + aLen * t1;
        const sM = (sA + sB) * 0.5;
        const dA = evalBridgeProfileY(span, span.spanMin + sA, baseYMin, baseYMax).y;
        const dB = evalBridgeProfileY(span, span.spanMin + sB, baseYMin, baseYMax).y;
        const yA = dA + 0.35 + archPeakRise * Math.sin(t0 * Math.PI);
        const yB = dB + 0.35 + archPeakRise * Math.sin(t1 * Math.PI);
        const dS = sB - sA;
        const dY = yB - yA;
        const segL = Math.hypot(dS, dY) + 0.14;
        const ang = Math.atan2(dY, dS);
        const yM = (yA + yB) * 0.5;
        const deckM = (dA + dB) * 0.5;

        for (const side of [-1, 1] as const) {
          addBox(sM, yM, side * ribPerp, segL, 0.88, 0.64, bridgeSteelMat, ang, true, 6);
          if (k > 0 && k < steps && isInsideGuardSegs(side, sM, 0.5)) {
            const hHanger = yM - deckM - 0.3;
            if (hHanger > 1.0) {
              addBox(sM, deckM + 0.25 + hHanger * 0.5, side * ribPerp, 0.16, hHanger, 0.16, mats.rustedIron, 0, true, 4);
            }
          }
        }
        // Overhead transverse sway-bracing struts strictly above 7.5m (clears 5.85m trolley wire & 6.50m span wire!)
        if (yM - deckM >= 7.5 && k % 2 === 1) {
          addBox(sM, yM - 0.1, 0, 0.45, 0.45, ribPerp * 2.0, bridgeSteelMat, 0, true, 6);
        }
      }
    } else if (span.style === 'country_truss' && superMaxS - superMinS >= 22.0) {
      const t0 = superMinS;
      const t1 = superMaxS;
      const tLen = t1 - t0;
      const bays = Math.max(4, Math.round(tLen / 9.0));
      const bayLen = tLen / bays;
      const trussH = 7.6;
      const ribPerp = span.totalHalfW + 0.24;

      for (let b = 0; b < bays; b++) {
        const sA = t0 + b * bayLen;
        const sB = sA + bayLen;
        const sM = (sA + sB) * 0.5;
        const yA = evalBridgeProfileY(span, span.spanMin + sA, baseYMin, baseYMax).y;
        const yB = evalBridgeProfileY(span, span.spanMin + sB, baseYMin, baseYMax).y;
        const yM = (yA + yB) * 0.5;
        const isFirst = b === 0;
        const isLast = b === bays - 1;

        for (const side of [-1, 1] as const) {
          const p = side * ribPerp;
          if (isFirst) {
            const dL = Math.hypot(bayLen, trussH);
            const ang = Math.atan2(trussH, bayLen);
            addBox(sM, yM + trussH * 0.5, p, dL, 0.46, 0.44, bridgeTrussMat, ang, true, 6);
          } else if (isLast) {
            const dL = Math.hypot(bayLen, trussH);
            const ang = Math.atan2(-trussH, bayLen);
            addBox(sM, yM + trussH * 0.5, p, dL, 0.46, 0.44, bridgeTrussMat, ang, true, 6);
          } else {
            const dy = yB - yA;
            addBox(sM, yM + trussH, p, Math.hypot(bayLen, dy) + 0.1, 0.46, 0.44, bridgeTrussMat, Math.atan2(dy, bayLen), true, 6);
            const diagDir = b < bays * 0.5 ? -1 : 1;
            const dL = Math.hypot(bayLen, trussH);
            addBox(sM, yM + trussH * 0.5, p, dL, 0.24, 0.24, bridgeTrussMat, Math.atan2(diagDir * trussH, bayLen), true, 4);
          }
          if (!isLast && isInsideGuardSegs(side, sB, 0.2)) {
            addBox(sB, yB + trussH * 0.5, p, 0.34, trussH, 0.34, bridgeTrussMat, 0, true, 4);
          }
        }
        if (!isFirst && !isLast) {
          addBox(sA, yA + trussH, 0, 0.36, 0.36, ribPerp * 2.0, bridgeTrussMat, 0, true, 6);
        }
      }
    } else if (isCoveredWood) {
      // Classic Rural Timber Covered Bridge House:
      // Snug two-lane barn-red board-and-batten house (7.68m wall-to-wall, 4.60m clear tie-beam headroom
      // clearing all cars, cargo trucks & vans), scenic river-view moonlight windows, exposed interior
      // timber lattice trusses, pitched cedar-shingle gable roof, cream portal trim, and hanging barn lanterns.
      const c0 = superMinS;
      const c1 = superMaxS;
      const cLen = c1 - c0;
      const wallPerp = span.totalHalfW + 0.24; // 3.84m -> snug two-lane drive-through clearing cars & trucks!
      const eaveH = 4.95;
      const roofRise = 2.45;
      const roofHalfSpan = wallPerp + 0.72;
      const roofSlopeW = Math.hypot(roofHalfSpan, roofRise);
      const roofAng = Math.atan2(roofRise, roofHalfSpan);
      const bayCount = Math.max(4, Math.round(cLen / 5.2));
      const bayDs = cLen / bayCount;

      for (let b = 0; b < bayCount; b++) {
        const sA = c0 + b * bayDs;
        const sB = sA + bayDs;
        const sM = (sA + sB) * 0.5;
        const yA = evalBridgeProfileY(span, span.spanMin + sA, baseYMin, baseYMax).y;
        const yB = evalBridgeProfileY(span, span.spanMin + sB, baseYMin, baseYMax).y;
        const yM = (yA + yB) * 0.5;
        const dy = yB - yA;
        const bLen = Math.hypot(bayDs, dy) + 0.08;
        const pitch = Math.atan2(dy, bayDs);

        for (const side of [-1, 1] as const) {
          const wp = side * wallPerp;
          const innerP = side * (wallPerp - 0.18);

          // Lower solid barn-red board-and-batten wainscot wall (yDeck + 0.14 .. yDeck + 2.38)
          addBox(sM, yM + 1.26, wp, bLen, 2.24, 0.24, coveredBarnRedMat, pitch, true, 6);
          // Upper barn-red frieze cladding below eaves (yDeck + 3.65 .. yDeck + eaveH)
          addBox(sM, yM + 4.30, wp, bLen, 1.30, 0.24, coveredBarnRedMat, pitch, true, 6);

          // Scenic river-view window bay (yDeck + 2.38 .. 3.65) framed by dark timber sill, header & center mullion
          addBox(sM, yM + 2.40, wp, bLen, 0.14, 0.30, rusticDarkBeamMat, pitch, false, 4);
          addBox(sM, yM + 3.63, wp, bLen, 0.14, 0.30, rusticDarkBeamMat, pitch, false, 4);
          addBox(sM, yM + 3.015, wp, 0.22, 1.26, 0.24, rusticDarkBeamMat, 0, true, 4);

          // Narrow barn-red corner/bay wall piers flanking each post so moonlight streams through crisp window bays
          addBox(sA + 0.34, yA + 3.015, wp, 0.68, 1.28, 0.24, coveredBarnRedMat, 0, true, 4);
          addBox(sB - 0.34, yB + 3.015, wp, 0.68, 1.28, 0.24, coveredBarnRedMat, 0, true, 4);

          // Exposed interior timber lattice truss chords & diagonal X-bracing
          addBox(sM, yM + 0.30, innerP, bLen, 0.30, 0.22, rusticDarkBeamMat, pitch, false, 6);
          addBox(sM, yM + eaveH - 0.16, innerP, bLen, 0.32, 0.24, rusticDarkBeamMat, pitch, true, 6);
          const trussDiagL = Math.hypot(bayDs, eaveH - 0.55);
          const trussDiagAng = Math.atan2(eaveH - 0.55, bayDs);
          addBox(sM, yM + eaveH * 0.5, innerP, trussDiagL, 0.18, 0.16, rusticTimberMat, trussDiagAng, false, 4);
          addBox(sM, yM + eaveH * 0.5, innerP, trussDiagL, 0.18, 0.16, rusticTimberMat, -trussDiagAng, false, 4);

          // Pitched cedar-shingle gable roof slope (left & right halves, overhanging eaves)
          addBox(
            sM,
            yM + eaveH + roofRise * 0.5 + 0.08,
            side * (roofHalfSpan * 0.5),
            bLen + 0.06,
            0.24,
            roofSlopeW,
            coveredShingleRoofMat,
            pitch,
            true,
            6,
            side * roofAng
          );
          // Weathered timber fascia eave board along outer roof drip edge
          addBox(
            sM,
            yM + eaveH + 0.04,
            side * (roofHalfSpan - 0.06),
            bLen + 0.06,
            0.26,
            0.14,
            coveredTrimCreamMat,
            pitch,
            false,
            4
          );
        }

        // Continuous dark timber ridge cap sealing the gable roof peak watertight
        addBox(sM, yM + eaveH + roofRise + 0.14, 0, bLen + 0.06, 0.28, 0.40, rusticDarkBeamMat, pitch, true, 6);

        // Interior hanging barn lantern every 3 bays along the overhead tie-beams (high above trucks!)
        if (b % 3 === 1) {
          const lanY = yM + eaveH - 0.68;
          addBox(sM, yM + eaveH - 0.36, 0, 0.06, 0.40, 0.06, mats.rustedIron, 0, false, 2);
          addBox(sM, lanY, 0, 0.32, 0.42, 0.32, bridgeLanternMat, 0, false, 4);
          addBox(sM, lanY + 0.24, 0, 0.44, 0.10, 0.44, mats.rustedIron, 0, false, 2);
          const [lx, lz] = toLocalXZ(sM, 0);
          pushLightAnchor(
            lightAnchors,
            blockCx,
            blockCz,
            0,
            lx,
            lanY,
            lz,
            0xffc874,
            8.5,
            24,
            1.4,
            rng() * Math.PI * 2,
            false
          );
        }
      }

      // Interior structural timber bents (king-posts, overhead tie-beams, knee-braces & gable rafters) at every bay post
      for (let b = 0; b <= bayCount; b++) {
        const sP = c0 + b * bayDs;
        const yP = evalBridgeProfileY(span, span.spanMin + sP, baseYMin, baseYMax).y;
        const tieY = yP + eaveH - 0.16;

        // Overhead transverse timber tie-beam (underside at yP + 4.62m -> clears all trucks & vans!)
        addBox(sP, tieY, 0, 0.30, 0.34, wallPerp * 2.0 + 0.12, rusticDarkBeamMat, 0, true, 6);
        // Central gable king-post rising from tie-beam up to ridge beam
        addBox(sP, tieY + roofRise * 0.5, 0, 0.24, roofRise - 0.12, 0.24, rusticDarkBeamMat, 0, false, 4);

        for (const side of [-1, 1] as const) {
          // Vertical interior wall king-post
          addBox(sP, yP + eaveH * 0.5, side * (wallPerp - 0.12), 0.30, eaveH, 0.30, rusticDarkBeamMat, 0, true, 6);
          // Upper-corner 45° timber knee-brace tucked cleanly above yP + 3.9m outside the two-lane envelope
          addBox(
            sP,
            tieY - 0.50,
            side * (wallPerp - 0.56),
            0.20,
            0.20,
            1.15,
            rusticDarkBeamMat,
            0,
            false,
            4,
            side * 0.785
          );
        }
      }

      // Iconic Barn-Red Gable End Portals with Cream Trim, Bargeboards, Louver Vents & Entry Lanterns
      for (const endIdx of [0, 1] as const) {
        const sEnd = endIdx === 0 ? c0 : c1;
        const outDir = endIdx === 0 ? -1 : 1;
        const yEnd = evalBridgeProfileY(span, span.spanMin + sEnd, baseYMin, baseYMax).y;

        // Stepped barn-red gable pediment triangle cleanly filling above the drive-through portal up to roof peak
        const gableCourses = 5;
        const courseH = roofRise / gableCourses;
        for (let ci = 0; ci < gableCourses; ci++) {
          const frac = (ci + 0.5) / gableCourses;
          const cw = Math.max(0.8, roofHalfSpan * 2.0 * (1.0 - (ci + 0.85) / gableCourses));
          addBox(
            sEnd + outDir * 0.08,
            yEnd + eaveH + frac * roofRise - 0.06,
            0,
            0.28,
            courseH + 0.08,
            cw,
            coveredBarnRedMat,
            0,
            true,
            6
          );
        }

        // Cream rural portal header lintel & vertical side jamb trim boards
        addBox(sEnd + outDir * 0.22, yEnd + eaveH - 0.16, 0, 0.24, 0.40, wallPerp * 2.0 + 0.42, coveredTrimCreamMat, 0, true, 6);
        for (const side of [-1, 1] as const) {
          addBox(sEnd + outDir * 0.22, yEnd + eaveH * 0.5, side * (wallPerp + 0.08), 0.28, eaveH, 0.34, coveredTrimCreamMat, 0, true, 6);
          // Sloped cream gable bargeboard fascia framing the overhanging eaves
          addBox(
            sEnd + outDir * 0.32,
            yEnd + eaveH + roofRise * 0.5 + 0.06,
            side * (roofHalfSpan * 0.5),
            0.32,
            0.28,
            roofSlopeW + 0.14,
            coveredTrimCreamMat,
            0,
            true,
            6,
            side * roofAng
          );
          // Flanking warm portal barn lanterns mounted on timber brackets outside the drive-through mouth
          const lanY = yEnd + 3.25;
          const lanPerp = side * (wallPerp + 0.38);
          addBox(sEnd + outDir * 0.32, lanY + 0.26, side * (wallPerp + 0.22), 0.14, 0.12, 0.38, mats.rustedIron, 0, false, 2);
          addBox(sEnd + outDir * 0.32, lanY, lanPerp, 0.34, 0.44, 0.34, bridgeLanternMat, 0, false, 4);
          const [lx, lz] = toLocalXZ(sEnd + outDir * 0.32, lanPerp);
          pushLightAnchor(
            lightAnchors,
            blockCx,
            blockCz,
            0,
            lx,
            lanY,
            lz,
            0xffcf82,
            9.0,
            26,
            1.45,
            rng() * Math.PI * 2,
            false
          );
        }

        // Centered decorative timber diamond louver vent on the gable pediment
        addBox(sEnd + outDir * 0.26, yEnd + eaveH + roofRise * 0.44, 0, 0.14, 0.86, 0.86, coveredTrimCreamMat, 0, false, 4, Math.PI * 0.25);
        addBox(sEnd + outDir * 0.30, yEnd + eaveH + roofRise * 0.44, 0, 0.10, 0.58, 0.58, rusticDarkBeamMat, 0, false, 4, Math.PI * 0.25);
      }
    }

    // 5. Bridge Portal Pylons / Rustic Entry Posts & Bridge Lanterns:
    if (isRusticWood) {
      // Open farm rustic wood bridges get weathered timber entry posts with hung farm barn lanterns
      // (covered bridges already feature their illuminated barn-red gable portals!).
      if (!isCoveredWood) {
        for (const side of [-1, 1] as const) {
          const segs = guardSegsBySide[side];
          if (segs.length === 0) continue;
          const postEnds = [segs[0][0], segs[segs.length - 1][1]];
          const pOut = side * (span.totalHalfW + 0.44);
          for (let ei = 0; ei < postEnds.length; ei++) {
            const sEnd = postEnds[ei];
            const yBase = evalBridgeProfileY(span, span.spanMin + sEnd, baseYMin, baseYMax).y;
            // Heavy chamfered timber portal post seated on fieldstone base
            addBox(sEnd, yBase - 0.15, pOut, 0.72, 0.85, 0.72, rusticFieldStoneMat, 0, true, 4);
            addBox(sEnd, yBase + 1.25, pOut, 0.38, 2.35, 0.38, rusticDarkBeamMat, 0, true, 4);
            addBox(sEnd, yBase + 2.48, pOut, 0.52, 0.16, 0.52, rusticTimberMat, 0, true, 4);
            // Warm rustic amber barn lantern perched on iron post cap
            const crownY = yBase + 2.78;
            addBox(sEnd, crownY, pOut, 0.34, 0.44, 0.34, bridgeLanternMat, 0, false, 4);
            addBox(sEnd, crownY + 0.26, pOut, 0.44, 0.10, 0.44, mats.rustedIron, 0, false, 2);

            const [lx, lz] = toLocalXZ(sEnd, pOut);
            pushLightAnchor(
              lightAnchors,
              blockCx,
              blockCz,
              0,
              lx,
              crownY,
              lz,
              0xffcf82,
              8.0,
              24,
              1.4,
              rng() * Math.PI * 2,
              false
            );
          }
        }

        // Sparse rustic timber lantern posts along the outer guard rail rim (cleanly outside the two-lane envelope)
        const lampCount = Math.max(2, Math.floor(spanLen / 38.0));
        for (let li = 1; li < lampCount; li++) {
          const sLamp = (spanLen * li) / lampCount;
          const yDeck = evalBridgeProfileY(span, span.spanMin + sLamp, baseYMin, baseYMax).y + 0.14;
          for (const side of [-1, 1] as const) {
            if (!isInsideGuardSegs(side, sLamp, 2.5)) continue;
            const p = side * (span.totalHalfW + 0.18);
            addBox(sLamp, yDeck + 1.9, p, 0.20, 3.6, 0.20, rusticDarkBeamMat, 0, true, 4);
            addBox(sLamp, yDeck + 3.62, side * (span.totalHalfW + 0.08), 0.12, 0.12, 0.36, rusticDarkBeamMat, 0, false, 4);
            const lanY = yDeck + 3.36;
            const lanPerp = side * (span.totalHalfW + 0.02);
            addBox(sLamp, lanY, lanPerp, 0.32, 0.42, 0.32, bridgeLanternMat, 0, false, 4);
            if (li % 2 === 1) {
              const [lx, lz] = toLocalXZ(sLamp, lanPerp);
              pushLightAnchor(
                lightAnchors,
                blockCx,
                blockCz,
                0,
                lx,
                lanY,
                lz,
                0xffc978,
                7.0,
                22,
                1.4,
                rng() * Math.PI * 2,
                false
              );
            }
          }
        }
      }
    } else {
      // Monumental Bridge Towers, Art Deco Variations & Bridge Lamps:
      // Mounted on projecting stone corbel pedestals STRICTLY OUTSIDE the outer guard rail
      // at the actual chasm guard ends so sidewalks & cross-streets stay 100% clear, with solid
      // end-return collars sealing every bridge guard rail seamlessly into its tower podium!
      const isCanalStyle = span.style === 'art_deco_canal';
      const pylonH =
        isCanalStyle
          ? 6.8
          : span.style === 'beaux_arts' || span.style === 'tied_arch'
            ? 5.2
            : 3.2;
      const canalVariant = Math.abs(span.streetIdx) % 4;

      for (const side of [-1, 1] as const) {
        const segs = guardSegsBySide[side];
        if (segs.length === 0) continue;
        const pylonEnds = [segs[0][0], segs[segs.length - 1][1]];
        const pOut = side * (span.totalHalfW + (isCanalStyle ? 0.90 : 0.72));
        const paraPerp = side * (span.totalHalfW + 0.16);
        const collarMidPerp = (paraPerp + pOut) * 0.5;
        const collarW = Math.abs(pOut - paraPerp) + 0.30;

        for (let ei = 0; ei < pylonEnds.length; ei++) {
          const sEnd = pylonEnds[ei];
          const yBase = evalBridgeProfileY(span, span.spanMin + sEnd, baseYMin, baseYMax).y;

          // Zero-gap end-return masonry collar tying the bridge outer guard rail cleanly into the tower pedestal
          addBox(sEnd, yBase + 0.14 + 0.56, collarMidPerp, 0.42, 1.12, collarW, mats.limestone, 0, true, 6);
          addBox(sEnd, yBase + 0.14 + 1.14, collarMidPerp, 0.48, 0.14, collarW + 0.08, decoGildedMat, 0, false, 4);

          if (!isCanalStyle) {
            // Midtown / Beaux-Arts / Masonry / Steel Obelisk Pylons
            addBox(sEnd, yBase - 0.55, pOut, 1.45, 1.35, 1.35, mats.sootConcrete, 0, true, 6);
            addBox(sEnd, yBase + pylonH * 0.42, pOut, 1.18, pylonH * 0.84, 1.18, mats.limestone, 0, true, 6);
            addBox(sEnd, yBase + pylonH * 0.88, pOut, 0.86, pylonH * 0.24, 0.86, mats.limestone, 0, true, 6);
            const crownY = yBase + pylonH + 0.50;
            addBox(sEnd, crownY, pOut, 0.62, 0.92, 0.62, bridgeLanternMat, 0, false, 4);
            addBox(sEnd, crownY + 0.54, pOut, 0.36, 0.28, 0.36, mats.agedBrass, 0, true, 4);

            const [lx, lz] = toLocalXZ(sEnd, pOut);
            pushLightAnchor(
              lightAnchors,
              blockCx,
              blockCz,
              0,
              lx,
              crownY,
              lz,
              0xffd590,
              9.5,
              28,
              1.45,
              rng() * Math.PI * 2,
              false
            );
            continue;
          }

          // --- DOWNTOWN ART DECO CANAL BRIDGE TOWERS (4 distinct architectural variants + Ocean-Side Shoreline Towers) ---
          // Shift 0.15m canalward so the 1.80m podium straddles the upper canal balustrade (wallX = ±20.65)
          // with zero corner crack while leaving the 8.5m canal esplanade completely unobstructed.
          const sTower = ei === 0 ? sEnd + 0.15 : sEnd - 0.15;
          const [tx, tz] = toLocalXZ(sTower, pOut);
          const canalDirX = ei === 0 ? 1 : -1; // Points inward over the canal water
          const sideDirZ = side; // Points away from bridge deck (-1 north, +1 south)
          const isShorelineOceanTower = span.streetIdx === 1 && side === 1;
          const canalFacingYaw = ei === 0 ? 0 : Math.PI;

          // Heavy rusticated granite corbel pedestal descending cleanly into the canal wall (zero floating parts!)
          const corbelH = 3.15;
          emitDecoBox(targetGroup, tmpGeos, casters, blockCx, blockCz, tx, yBase - 1.65 + corbelH * 0.5, tz, 1.82, corbelH, 1.82, decoDarkGraniteMat, 0, 0, 0, true, 8);
          const podiumTopY = yBase + 1.50;
          // Stepped limestone & gilded brass dado plinth
          emitDecoBox(targetGroup, tmpGeos, casters, blockCx, blockCz, tx, podiumTopY + 0.18, tz, 1.94, 0.36, 1.94, mats.limestone, 0, 0, 0, true, 6);
          emitDecoBox(targetGroup, tmpGeos, casters, blockCx, blockCz, tx, podiumTopY + 0.42, tz, 1.78, 0.14, 1.78, decoGildedMat, 0, 0, 0, false, 4);

          // Tower base collider (strictly outside bridge sidewalk and clear of canal walkway)
          colliders.push(
            localBoxToWorldAABB(blockCx, blockCz, 0, tx, tz, 0.92, 0.92, yBase + 9.0, yBase - 1.2)
          );

          let lanternY = podiumTopY + 6.5;

          if (isShorelineOceanTower) {
            // SPECIAL OCEAN-SIDE SHORELINE BRIDGE TOWERS (sz = 1, south side facing the harbor mouth & ocean!):
            // Fluted limestone cylinder, sweeping ocean-facing Art Deco curved fins, frosted lantern drum,
            // and a heroic sculpted Winged Guardian statue gazing south over the ocean!
            const shaftBaseY = podiumTopY + 0.48;
            // Lower octagonal granite & limestone transition collar
            emitDecoCyl(targetGroup, tmpGeos, casters, blockCx, blockCz, tx, shaftBaseY + 0.55, tz, 0.84, 0.96, 1.10, mats.limestone, 12, true);
            // Streamlined Art Deco curved fins emerging cleanly from the fluted shaft and curving back in below the crown
            emitDecoCurvedFin(targetGroup, tmpGeos, casters, blockCx, blockCz, tx, shaftBaseY + 0.55, tz + 0.72, 0, 1, 0.72, 4.20, 0.40, mats.limestone, decoGildedMat, true);
            emitDecoCurvedFin(targetGroup, tmpGeos, casters, blockCx, blockCz, tx + canalDirX * 0.72, shaftBaseY + 0.55, tz, canalDirX, 0, 0.64, 3.95, 0.38, mats.limestone, decoGildedMat, true);
            // Tall fluted cylindrical limestone tower shaft
            emitDecoCyl(targetGroup, tmpGeos, casters, blockCx, blockCz, tx, shaftBaseY + 3.20, tz, 0.68, 0.78, 4.40, mats.limestone, 12, true);
            // 4 dark-granite vertical shadow-flutes & 2 gilded brass chevron speed-rings
            for (const [fx, fz] of [
              [0.74, 0],
              [-0.74, 0],
              [0, 0.74],
              [0, -0.74],
            ] as const) {
              emitDecoBox(targetGroup, tmpGeos, casters, blockCx, blockCz, tx + fx, shaftBaseY + 3.15, tz + fz, 0.16, 4.10, 0.16, decoDarkGraniteMat, 0, 0, 0, false, 4);
            }
            emitDecoCyl(targetGroup, tmpGeos, casters, blockCx, blockCz, tx, shaftBaseY + 2.35, tz, 0.84, 0.84, 0.18, decoGildedMat, 12, false);
            emitDecoCyl(targetGroup, tmpGeos, casters, blockCx, blockCz, tx, shaftBaseY + 5.15, tz, 0.80, 0.80, 0.22, decoGildedMat, 12, false);
            // Glowing frosted-glass Art Deco lantern drum caged by 4 gilded mullions
            lanternY = shaftBaseY + 5.95;
            emitDecoCyl(targetGroup, tmpGeos, casters, blockCx, blockCz, tx, lanternY, tz, 0.58, 0.58, 1.32, decoFrostedGlassMat, 12, false);
            for (const ang of [0, Math.PI * 0.5, Math.PI, Math.PI * 1.5]) {
              emitDecoBox(
                targetGroup,
                tmpGeos,
                casters,
                blockCx,
                blockCz,
                tx + Math.cos(ang) * 0.62,
                lanternY,
                tz + Math.sin(ang) * 0.62,
                0.10,
                1.40,
                0.10,
                decoGildedMat,
                0,
                0,
                0,
                false,
                4
              );
            }
            // Curved Art Deco stepped dome collar supporting the ocean-facing statue
            emitDecoCyl(targetGroup, tmpGeos, casters, blockCx, blockCz, tx, lanternY + 0.90, tz, 0.56, 0.78, 0.48, mats.limestone, 12, true);
            emitArtDecoStatue(
              targetGroup,
              tmpGeos,
              casters,
              lightAnchors,
              blockCx,
              blockCz,
              tx,
              lanternY + 1.14,
              tz,
              -Math.PI * 0.5, // Facing due south (+Z) out over the harbor & ocean!
              0.96,
              'winged_guardian',
              rng,
              false
            );
          } else if (canalVariant === 0) {
            // VARIANT 0: Stepped Ziggurat Sunburst Spire with Streamlined Deco Fins
            const base = podiumTopY + 0.48;
            emitDecoBox(targetGroup, tmpGeos, casters, blockCx, blockCz, tx, base + 1.55, tz, 1.46, 3.10, 1.46, mats.limestone, 0, 0, 0, true, 6);
            emitDecoBox(targetGroup, tmpGeos, casters, blockCx, blockCz, tx, base + 3.15, tz, 1.54, 0.16, 1.54, decoGildedMat, 0, 0, 0, false, 4);
            emitDecoBox(targetGroup, tmpGeos, casters, blockCx, blockCz, tx, base + 4.25, tz, 1.12, 2.05, 1.12, mats.limestone, 0, 0, 0, true, 6);
            emitDecoBox(targetGroup, tmpGeos, casters, blockCx, blockCz, tx, base + 5.32, tz, 1.18, 0.14, 1.18, decoDarkGraniteMat, 0, 0, 0, false, 4);
            // Recessed vertical luminous light slots on 4 faces
            for (const [fx, fz, wS, dS] of [
              [0.74, 0, 0.08, 0.24],
              [-0.74, 0, 0.08, 0.24],
              [0, 0.74, 0.24, 0.08],
              [0, -0.74, 0.24, 0.08],
            ] as const) {
              emitDecoBox(targetGroup, tmpGeos, casters, blockCx, blockCz, tx + fx, base + 1.70, tz + fz, wS, 2.40, dS, decoFrostedGlassMat, 0, 0, 0, false, 4);
            }
            // Twin streamlined Art Deco fins curving out from the ziggurat shaft and back in cleanly
            emitDecoCurvedFin(targetGroup, tmpGeos, casters, blockCx, blockCz, tx + canalDirX * 0.72, base + 0.25, tz, canalDirX, 0, 0.58, 2.70, 0.34, mats.limestone, decoGildedMat, true);
            emitDecoCurvedFin(targetGroup, tmpGeos, casters, blockCx, blockCz, tx, base + 0.25, tz + sideDirZ * 0.72, 0, sideDirZ, 0.58, 2.70, 0.34, mats.limestone, decoGildedMat, true);
            // Glowing sunburst lantern tier + tiered gilded spire needle
            lanternY = base + 5.95;
            emitDecoBox(targetGroup, tmpGeos, casters, blockCx, blockCz, tx, lanternY, tz, 0.74, 1.12, 0.74, decoFrostedGlassMat, 0, 0, 0, false, 4);
            emitDecoBox(targetGroup, tmpGeos, casters, blockCx, blockCz, tx, lanternY + 0.72, tz, 0.88, 0.28, 0.88, decoDarkGraniteMat, 0, 0, 0, true, 4);
            emitDecoCyl(targetGroup, tmpGeos, casters, blockCx, blockCz, tx, lanternY + 1.55, tz, 0.06, 0.34, 1.45, decoGildedMat, 8, true);
          } else if (canalVariant === 1) {
            // VARIANT 1: Streamline Moderne Fluted Drum crowned by a Winged Art Deco Eagle Statue
            const base = podiumTopY + 0.48;
            emitDecoCyl(targetGroup, tmpGeos, casters, blockCx, blockCz, tx, base + 2.25, tz, 0.66, 0.76, 4.50, mats.limestone, 12, true);
            // Horizontal brass speed-rings & vertical dark-granite ribs
            for (const ry of [1.15, 2.75, 4.35]) {
              emitDecoCyl(targetGroup, tmpGeos, casters, blockCx, blockCz, tx, base + ry, tz, 0.80, 0.80, 0.14, decoGildedMat, 12, false);
            }
            for (const ang of [Math.PI * 0.25, Math.PI * 0.75, Math.PI * 1.25, Math.PI * 1.75]) {
              emitDecoBox(targetGroup, tmpGeos, casters, blockCx, blockCz, tx + Math.cos(ang) * 0.70, base + 2.25, tz + Math.sin(ang) * 0.70, 0.14, 4.10, 0.14, decoDarkGraniteMat, 0, ang, 0, false, 4);
            }
            emitDecoCurvedFin(targetGroup, tmpGeos, casters, blockCx, blockCz, tx + canalDirX * 0.70, base + 0.35, tz, canalDirX, 0, 0.58, 3.70, 0.32, mats.limestone, decoGildedMat, true);
            emitDecoCurvedFin(targetGroup, tmpGeos, casters, blockCx, blockCz, tx, base + 0.35, tz + sideDirZ * 0.70, 0, sideDirZ, 0.58, 3.70, 0.32, mats.limestone, decoGildedMat, true);
            // Glowing frosted lantern collar
            lanternY = base + 5.05;
            emitDecoCyl(targetGroup, tmpGeos, casters, blockCx, blockCz, tx, lanternY, tz, 0.56, 0.56, 1.04, decoFrostedGlassMat, 12, false);
            emitDecoCyl(targetGroup, tmpGeos, casters, blockCx, blockCz, tx, lanternY + 0.64, tz, 0.64, 0.70, 0.26, mats.limestone, 12, true);
            emitArtDecoStatue(
              targetGroup,
              tmpGeos,
              casters,
              lightAnchors,
              blockCx,
              blockCz,
              tx,
              lanternY + 0.77,
              tz,
              canalFacingYaw,
              0.88,
              'deco_eagle',
              rng,
              false
            );
          } else if (canalVariant === 2) {
            // VARIANT 2: Aerodynamic Swept-Fin Octagonal Beacon Pylon with 4 Curved Wing-Fins
            const base = podiumTopY + 0.48;
            emitDecoCyl(targetGroup, tmpGeos, casters, blockCx, blockCz, tx, base + 2.65, tz, 0.48, 0.78, 5.30, mats.limestone, 8, true, Math.PI / 8);
            emitDecoCyl(targetGroup, tmpGeos, casters, blockCx, blockCz, tx, base + 0.85, tz, 0.84, 0.90, 1.70, decoDarkGraniteMat, 8, true, Math.PI / 8);
            // 4 sculpted aerodynamic Art Deco curved fins swelling out and tapering back into the octagonal shaft
            emitDecoCurvedFin(targetGroup, tmpGeos, casters, blockCx, blockCz, tx + canalDirX * 0.66, base + 0.35, tz, canalDirX, 0, 0.72, 4.35, 0.32, mats.limestone, decoGildedMat, true);
            emitDecoCurvedFin(targetGroup, tmpGeos, casters, blockCx, blockCz, tx, base + 0.35, tz + sideDirZ * 0.66, 0, sideDirZ, 0.72, 4.35, 0.32, mats.limestone, decoGildedMat, true);
            emitDecoCurvedFin(targetGroup, tmpGeos, casters, blockCx, blockCz, tx - canalDirX * 0.56, base + 1.80, tz, -canalDirX, 0, 0.52, 2.75, 0.28, decoDarkGraniteMat, decoGildedMat, true);
            emitDecoCurvedFin(targetGroup, tmpGeos, casters, blockCx, blockCz, tx, base + 1.95, tz - sideDirZ * 0.54, 0, -sideDirZ, 0.42, 2.60, 0.26, decoDarkGraniteMat, decoGildedMat, true);
            // Tall luminous frosted beacon lantern + scalloped gilded brazier finial
            lanternY = base + 6.05;
            emitDecoCyl(targetGroup, tmpGeos, casters, blockCx, blockCz, tx, lanternY, tz, 0.46, 0.52, 1.48, decoFrostedGlassMat, 8, false, Math.PI / 8);
            emitDecoCyl(targetGroup, tmpGeos, casters, blockCx, blockCz, tx, lanternY + 0.88, tz, 0.58, 0.38, 0.34, decoGildedMat, 8, true, Math.PI / 8);
            emitDecoCyl(targetGroup, tmpGeos, casters, blockCx, blockCz, tx, lanternY + 1.55, tz, 0.05, 0.22, 1.05, decoGildedMat, 8, true);
          } else {
            // VARIANT 3: Open-Arcade Deco Lantern Belfry crowned by a Winged Guardian Statue
            const base = podiumTopY + 0.48;
            emitDecoBox(targetGroup, tmpGeos, casters, blockCx, blockCz, tx, base + 1.65, tz, 1.40, 3.30, 1.40, mats.limestone, 0, 0, 0, true, 6);
            emitDecoBox(targetGroup, tmpGeos, casters, blockCx, blockCz, tx, base + 1.65, tz, 1.46, 2.60, 0.34, decoDarkGraniteMat, 0, 0, 0, false, 4);
            emitDecoBox(targetGroup, tmpGeos, casters, blockCx, blockCz, tx, base + 1.65, tz, 0.34, 2.60, 1.46, decoDarkGraniteMat, 0, 0, 0, false, 4);
            emitDecoBox(targetGroup, tmpGeos, casters, blockCx, blockCz, tx, base + 3.40, tz, 1.54, 0.24, 1.54, decoGildedMat, 0, 0, 0, true, 4);
            emitDecoCurvedFin(targetGroup, tmpGeos, casters, blockCx, blockCz, tx + canalDirX * 0.69, base + 0.25, tz, canalDirX, 0, 0.58, 2.90, 0.34, mats.limestone, decoGildedMat, true);
            emitDecoCurvedFin(targetGroup, tmpGeos, casters, blockCx, blockCz, tx, base + 0.25, tz + sideDirZ * 0.69, 0, sideDirZ, 0.58, 2.90, 0.34, mats.limestone, decoGildedMat, true);
            // Open 4-pier Art Deco lantern arcade framing glowing frosted glass core
            lanternY = base + 4.45;
            emitDecoCyl(targetGroup, tmpGeos, casters, blockCx, blockCz, tx, lanternY, tz, 0.44, 0.44, 1.72, decoFrostedGlassMat, 10, false);
            for (const cxOff of [-0.54, 0.54]) {
              for (const czOff of [-0.54, 0.54]) {
                emitDecoBox(targetGroup, tmpGeos, casters, blockCx, blockCz, tx + cxOff, lanternY, tz + czOff, 0.22, 1.88, 0.22, mats.limestone, 0, 0, 0, true, 4);
              }
            }
            // Curved cupola dome + Winged Guardian statue facing across the canal
            emitDecoBox(targetGroup, tmpGeos, casters, blockCx, blockCz, tx, lanternY + 1.06, tz, 1.46, 0.24, 1.46, mats.limestone, 0, 0, 0, true, 4);
            emitDecoCyl(targetGroup, tmpGeos, casters, blockCx, blockCz, tx, lanternY + 1.42, tz, 0.46, 0.72, 0.50, decoDarkGraniteMat, 10, true);
            emitArtDecoStatue(
              targetGroup,
              tmpGeos,
              casters,
              lightAnchors,
              blockCx,
              blockCz,
              tx,
              lanternY + 1.67,
              tz,
              canalFacingYaw,
              0.82,
              'winged_guardian',
              rng,
              false
            );
          }

          pushLightAnchor(
            lightAnchors,
            blockCx,
            blockCz,
            0,
            tx,
            lanternY,
            tz,
            isShorelineOceanTower ? 0xffe09c : 0xffd590,
            isShorelineOceanTower ? 13.0 : 10.5,
            isShorelineOceanTower ? 36 : 30,
            1.42,
            rng() * Math.PI * 2,
            false
          );
        }
      }

      // Intermediate ornate bridge lamp standards mounted strictly on the outer rail rim (never blocking sidewalks!)
      const lampCount = Math.max(2, Math.floor(spanLen / 28.0));
      for (let li = 1; li < lampCount; li++) {
        const sLamp = (spanLen * li) / lampCount;
        const yDeck = evalBridgeProfileY(span, span.spanMin + sLamp, baseYMin, baseYMax).y + 0.14;
        for (const side of [-1, 1] as const) {
          if (!isInsideGuardSegs(side, sLamp, 2.2)) continue;
          const p = side * (span.totalHalfW + 0.18);
          addBox(sLamp, yDeck + 2.4, p, 0.18, 4.4, 0.18, mats.rustedIron, 0, true, 4);
          addBox(sLamp, yDeck + 4.75, p, 0.42, 0.56, 0.42, bridgeLanternMat, 0, false, 4);
          if (li % 2 === 1) {
            const [lx, lz] = toLocalXZ(sLamp, p);
            pushLightAnchor(
              lightAnchors,
              blockCx,
              blockCz,
              0,
              lx,
              yDeck + 4.75,
              lz,
              0xffcf80,
              7.5,
              24,
              1.45,
              rng() * Math.PI * 2,
              false
            );
          }
        }
      }
    }
  }

  /**
   * Builds a Downtown Stone Canal block (bx ∈ {-8, -7}, bz ∈ [-18, +1]).
   */
  function buildCanalBlock(
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    rng: () => number,
    key: string
  ): CityBlockRecord {
    const blockGroup = new THREE.Group();
    blockGroup.position.set(cx, 0, cz);
    const surfaceGroup = new THREE.Group();
    blockGroup.add(surfaceGroup);

    const staticBakeGroup = new THREE.Group();
    const tmpGeos: THREE.BufferGeometry[] = [];
    const regTmp = <T extends THREE.BufferGeometry>(g: T): T => {
      tmpGeos.push(g);
      return g;
    };

    const colliders: CollisionBox[] = [];
    const skyObstacles: CollisionBox[] = [];
    const lightAnchors: LightAnchor[] = [];
    const staticCasters: StaticShadowCaster[] = [];

    const isWestHalf = bx === RIVER_CANAL_WEST_BX; // bx = -8 (cx = -560); canal center = -525 (+35 local)
    const isHarborMouth = isRiverWaterfrontMouthBlock(bx, bz);
    const isNorthLock = bz === RIVER_CANAL_NORTH_BZ;

    // Local X bounds of canal water vs stone embankment/promenade/boulevard
    // West block (-8, cx=-560): street sx=-8 at lx=-35..-29; upper walkway -29..-21; lower promenade -21..-15; water -15..+35
    // East block (-7, cx=-490): water -35..+15; lower promenade +15..+21; upper walkway +21..+29; street sx=-6 at +29..+35
    const bankSign = isWestHalf ? -1 : 1; // -1 on west bank, +1 on east bank
    const waterMinX = isWestHalf ? -15.5 : -35.0;
    const waterMaxX = isWestHalf ? 35.0 : 15.5;
    const waterSpanX = waterMaxX - waterMinX;
    const waterMidX = (waterMinX + waterMaxX) * 0.5;
    const waterMinZ = -35.0;
    // On harbor mouth blocks (bz = 1), stop canal water cleanly at lz = 33.02 where the main ocean plane starts (SEAWALL_Z - 2.0 = 103.0)
    // so there is zero coplanar water-on-water overlap at the canal mouth!
    const waterMaxZ = isHarborMouth ? 33.02 : 35.0;
    const waterSpanZ = waterMaxZ - waterMinZ;
    const waterMidZ = (waterMinZ + waterMaxZ) * 0.5;

    // 1. Flowing Canal Water Surface Grid (y = -2.20 m, matching ocean seamlessly!)
    const segX = 12;
    const segZ = 14;
    const waterGeo = new THREE.PlaneGeometry(waterSpanX, waterSpanZ, segX, segZ);
    waterGeo.rotateX(-Math.PI / 2);
    waterGeo.translate(waterMidX, RIVER_WATER_BASE_Y, waterMidZ);
    const wPos = waterGeo.attributes.position;
    const wCount = wPos.count;
    const flowDirs = new Float32Array(wCount * 2);
    const rapidsArr = new Float32Array(wCount);
    const bankFactors = new Float32Array(wCount);
    const waterDepths = new Float32Array(wCount);
    for (let i = 0; i < wCount; i++) {
      const lx = wPos.getX(i);
      const wx = cx + lx;
      const distCenter = Math.abs(wx - RIVER_CANAL_CENTER_X);
      flowDirs[i * 2] = 0;
      flowDirs[i * 2 + 1] = 1; // Flowing south (+Z) into harbor ocean
      rapidsArr[i] = 0.0;
      bankFactors[i] = THREE.MathUtils.clamp((distCenter - (RIVER_CANAL_WATER_HALF_W - 7.0)) / 7.5, 0, 1);
      waterDepths[i] = 2.8;
    }
    waterGeo.setAttribute('aFlowDir', new THREE.BufferAttribute(flowDirs, 2));
    waterGeo.setAttribute('aRapids', new THREE.BufferAttribute(rapidsArr, 1));
    waterGeo.setAttribute('aBankFactor', new THREE.BufferAttribute(bankFactors, 1));
    waterGeo.setAttribute('aWaterDepth', new THREE.BufferAttribute(waterDepths, 1));
    const waterMesh = new THREE.Mesh(waterGeo, riverWaterMat);
    waterMesh.receiveShadow = false;
    waterMesh.castShadow = false;
    surfaceGroup.add(waterMesh);

    const hasGreenSubway = bz <= 0 && bz % 2 === 0 && isGreenLineSubwayBlock(bx, bz);

    // 2. Dark Submerged Canal Bed Floor (y = -5.0 m), split clear of Green Line under-river ramp
    if (!hasGreenSubway) {
      const bedMesh = new THREE.Mesh(
        regTmp(new THREE.BoxGeometry(waterSpanX + 2.0, 0.4, GRID_STEP)),
        mats.sootConcrete
      );
      bedMesh.position.set(waterMidX, -5.0, 0);
      staticBakeGroup.add(bedMesh);
    } else {
      for (const [z0, z1] of [
        [-35.0, 3.4],
        [15.4, 35.0],
      ] as const) {
        const dZ = z1 - z0;
        const bedStrip = new THREE.Mesh(
          regTmp(new THREE.BoxGeometry(waterSpanX + 2.0, 0.4, dZ)),
          mats.sootConcrete
        );
        bedStrip.position.set(waterMidX, -5.0, (z0 + z1) * 0.5);
        staticBakeGroup.add(bedStrip);
      }
      // Deep center channel over the bottom of the tunnel dip (s >= 36m where tunnel roof top is -5.26m <= -5.20m)
      const deepBedW = 34.0;
      const deepBedX = -bankSign * 18.0;
      const bedDeep = new THREE.Mesh(
        regTmp(new THREE.BoxGeometry(deepBedW, 0.4, 12.0)),
        mats.sootConcrete
      );
      bedDeep.position.set(deepBedX, -5.0, 9.4);
      staticBakeGroup.add(bedDeep);
    }

    const addBox = (
      lx: number,
      ly: number,
      lz: number,
      w: number,
      h: number,
      d: number,
      mat: THREE.Material,
      castShadow = true,
      uvRef = 10
    ) => {
      const geo = regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(w, h, d), w, h, d, uvRef));
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(lx, ly, lz);
      mesh.receiveShadow = true;
      staticBakeGroup.add(mesh);
      if (castShadow) {
        pushStaticBoxCaster(staticCasters, cx, cz, 0, lx, ly, lz, w, h, d);
      }
    };

    // 3. Bankside Boulevard Asphalt Strip, Upper Sidewalk Promenade, Stepped Granite Canal Wall & Lower Waterside Walk
    // Outer avenue strip: lx in [-35, -29] (west) or [+29, +35] (east)
    const roadX = bankSign * 32.0;
    // Upper stone esplanade sidewalk: lx in [-29, -20.5] (west) or [+20.5, +29] (east)
    const upperX = bankSign * 24.75;
    // Lower waterside stone promenade at y = RIVER_CANAL_PROMENADE_Y (-1.15m), width 5.5m (lx 15..20.5)
    const lowerX = bankSign * 17.75;

    if (isHarborMouth) {
      // Stop asphalt cleanly at lz = 29.0, and stop quay/esplanade foundation bodies at lz = 33.80 behind the seawall face
      // so zero coplanar faces overlap seawallFace (lz = 33.80..35.05) or the ocean pier (lz >= 35.0)!
      addBox(roadX, -0.15, -3.0, 6.0, 0.3, 64.0, mats.asphalt, false, 16);
      addBox(roadX, -2.53, 31.40, 6.0, 5.34, 4.80, mats.sidewalk, true, 12);
      addBox(upperX, -2.53, -0.60, 8.5, 5.34, 68.80, mats.sidewalk, true, 12);
      // Pier-approach esplanade strip (lx ∈ [±20.5, ±24.2]) runs cleanly through lz = 33.80..35.0 right onto the ocean pier!
      addBox(bankSign * 22.35, -2.53, 34.40, 3.70, 5.34, 1.20, mats.sidewalk, true, 12);
      // Thin flush quay deck cap over seawall top (lz = 33.80..34.42, lx ∈ [±24.2, ±35.0]) meeting coping cleanly
      addBox(bankSign * 29.60, 0.07, 34.11, 10.80, 0.14, 0.62, mats.sidewalk, false, 12);
      // Lower waterside promenade ends cleanly at lz = 34.25 against the solid granite pier north bulkhead
      addBox(lowerX, -3.18, -0.375, 5.5, 4.06, 69.25, mats.limestone, true, 10);
      // Solid granite pier north bulkhead (lx ∈ [±15.0, ±20.5], lz ∈ [34.25, 35.00]) sealing lower promenade & supporting north balustrade!
      addBox(lowerX, -2.63, 34.625, 5.5, 5.54, 0.75, mats.limestone, true, 10);
    } else {
      addBox(roadX, -0.15, 0, 6.0, 0.3, GRID_STEP, mats.asphalt, false, 16);
      if (!hasGreenSubway) {
        addBox(upperX, -2.53, 0, 8.5, 5.34, GRID_STEP, mats.sidewalk, true, 12);
        addBox(lowerX, -3.18, 0, 5.5, 4.06, GRID_STEP, mats.limestone, true, 10);
      } else {
        for (const [z0, z1] of [
          [-35.0, 3.4],
          [15.4, 35.0],
        ] as const) {
          const dZ = z1 - z0;
          const mZ = (z0 + z1) * 0.5;
          addBox(upperX, -2.53, mZ, 8.5, 5.34, dZ, mats.sidewalk, true, 12);
          addBox(lowerX, -3.18, mZ, 5.5, 4.06, dZ, mats.limestone, true, 10);
        }
        // Over the curved Green Line tunnel (lz ∈ [3.4, 15.4]): trim soffit cleanly above the cast-iron tunnel roof
        addBox(upperX, -0.605, 9.4, 8.5, 1.49, 12.0, mats.sidewalk, true, 12);
        addBox(lowerX, -2.2, 9.4, 5.5, 2.1, 12.0, mats.limestone, true, 10);
      }
    }

    // Heavy granite coping lip & protective wrought-iron water railing along the lower canal edge (lx = ±15.22)
    // Trimmed at lz = 34.25 on harbor mouth blocks so it butts cleanly into the solid pier north bulkhead!
    const edgeX = bankSign * 15.22;
    const edgeLen = isHarborMouth ? 69.25 : GRID_STEP;
    const edgeMidZ = isHarborMouth ? -0.375 : 0;
    addBox(edgeX, RIVER_CANAL_PROMENADE_Y + 0.08, edgeMidZ, 0.56, 0.16, edgeLen, mats.limestone, false, 6);
    addBox(edgeX, RIVER_CANAL_PROMENADE_Y + 1.02, edgeMidZ, 0.14, 0.1, edgeLen, bridgeSteelMat, true, 4);
    addBox(edgeX, RIVER_CANAL_PROMENADE_Y + 0.58, edgeMidZ, 0.1, 0.08, edgeLen, bridgeSteelMat, false, 4);
    for (let lz = -31.5; lz <= 31.5; lz += 7.0) {
      addBox(edgeX, RIVER_CANAL_PROMENADE_Y + 0.55, lz, 0.22, 1.08, 0.22, bridgeSteelMat, true, 4);
      // Bronze mooring bollards along canal wall
      if (Math.abs(lz) < 26) {
        addBox(bankSign * 15.85, RIVER_CANAL_PROMENADE_Y + 0.34, lz + 3.5, 0.34, 0.68, 0.34, mats.agedBrass, true, 3);
      }
    }

    // Protective collider along lower canal water edge (maxY = -0.05 blocks lower promenade at -1.15 while staying cleanly below bridge decks >= +0.15!)
    colliders.push(
      localBoxToWorldAABB(cx, cz, 0, edgeX, edgeMidZ, 0.35, edgeLen * 0.5, -0.05, -5.0)
    );

    // Upper promenade balustrade wall sealed tightly into E-W bridge tower pedestals (±26.75) and central stair gap (±4.85),
    // extending all the way to the waterfront seawall (+34.72) on harbor mouth blocks (bz = 1) so zero shoreline gap exists!
    const wallX = bankSign * 20.65;
    const southBalustradeEnd = isHarborMouth ? 34.72 : 26.75;
    for (const segZ of [
      [-26.75, -4.85],
      [4.85, southBalustradeEnd],
    ] as const) {
      const len = segZ[1] - segZ[0];
      const midZ = (segZ[0] + segZ[1]) * 0.5;
      addBox(wallX, 0.58, midZ, 0.42, 0.92, len, mats.limestone, true, 8);
      addBox(wallX, 1.08, midZ, 0.52, 0.12, len + 0.04, mats.limestone, false, 6);
      colliders.push(
        localBoxToWorldAABB(cx, cz, 0, wallX, midZ, 0.32, len * 0.5, 2.2, RIVER_CANAL_PROMENADE_Y)
      );
    }
    // Crisp limestone end-piers framing the central stairs & bridge-end terminations
    for (const pierZ of [-26.65, -4.85, 4.85, isHarborMouth ? 34.62 : 26.65]) {
      addBox(wallX, 0.68, pierZ, 0.62, 1.12, 0.62, mats.limestone, true, 4);
      addBox(wallX, 1.28, pierZ, 0.48, 0.10, 0.48, decoGildedMat, false, 4);
    }

    // Stepped stone staircase connecting Upper Esplanade (y = 0.14) down to Lower Canal Promenade (y = -1.15) at lz ∈ [-4.5, +4.5]
    const stairSteps = 8;
    for (let st = 0; st < stairSteps; st++) {
      const t = (st + 0.5) / stairSteps;
      const sx = bankSign * THREE.MathUtils.lerp(20.6, 18.2, t);
      const sy = THREE.MathUtils.lerp(0.14, RIVER_CANAL_PROMENADE_Y, t);
      addBox(sx, sy - 0.18, 0, 0.36, 0.36, 9.2, mats.limestone, false, 4);
    }

    // Ornate Art Deco Canal Streetlamps along Upper Promenade
    for (const lz of [-16.0, 16.0]) {
      const lampX = bankSign * 22.0;
      addBox(lampX, 2.7, lz, 0.24, 5.1, 0.24, mats.rustedIron, true, 4);
      addBox(lampX, 5.45, lz, 0.46, 0.62, 0.46, bridgeLanternMat, false, 4);
      pushLightAnchor(
        lightAnchors,
        cx,
        cz,
        0,
        lampX,
        5.45,
        lz,
        0xffd28a,
        8.0,
        24,
        1.45,
        rng() * Math.PI * 2,
        false
      );
    }

    // 4. Special Canal Landmarks: Ocean-Side Decorative Piers & Monumental Gateway Towers (bz = 1) & North Lock Gatehouse (bz = -18)
    if (isHarborMouth) {
      // Pier centerline sits at lx = ±19.60, width = 9.20m (lx ∈ [±15.00, ±24.20]) so the canal-side pier wall
      // aligns dead-flush with the canal embankment (lx = ±15.00) with zero jog!
      const pierX = bankSign * 19.60; // Center world X: -579.6 (west) / -470.4 (east)
      const pierW = 9.20;
      const pierHalfW = pierW * 0.5; // 4.60m
      const railOff = 4.38; // Outer railing cap at 4.38 + 0.18 = 4.56m < 4.60m -> 100% supported on solid stone!
      const outerGateX = bankSign * (19.60 + railOff); // ±23.98 (meets pier outer flank railing directly!)
      const innerCornerX = bankSign * (19.60 - railOff); // ±15.22 (meets pier canal-side railing directly!)

      // (a) Continuous Ocean Seawall & Balustrade matching adjacent waterfront.ts blocks (bx = -9 & bx = -6)
      // Spans lx from outer edge (±35.0) inward to outer pier face (±24.20) for seawall masonry, and to outerGateX (±23.98) for railing!
      const seawallSpan = 10.80; // 35.0 - 24.20
      const seawallMidX = bankSign * (24.20 + seawallSpan * 0.5);
      addBox(seawallMidX, -2.60, 34.425, seawallSpan, 5.20, 1.25, mats.sootConcrete, true, 12);
      addBox(seawallMidX, 0.16, 34.72, seawallSpan, 0.22, 0.68, mats.limestone, false, 10);
      const railSpanOuter = 35.0 - 23.98;
      const railMidOuter = bankSign * (23.98 + railSpanOuter * 0.5);
      addBox(railMidOuter, 0.57, 34.62, railSpanOuter, 0.86, 0.24, mats.rustedIron, true, 8);
      addBox(railMidOuter, 1.06, 34.62, railSpanOuter, 0.16, 0.36, mats.limestone, false, 8);
      // Matching seawall piers (including grand framed gateway pier centered on outerGateX)
      addBox(bankSign * 32.5, 0.77, 34.62, 0.65, 1.26, 0.56, mats.limestone, true, 4);
      addBox(outerGateX, 0.86, 34.62, 0.72, 1.44, 0.72, mats.limestone, true, 4);
      addBox(outerGateX, 1.64, 34.62, 0.54, 0.14, 0.54, decoGildedMat, false, 4);
      // Solid seawall railing collider continuous with waterfront.ts (minZ = cz+34.25, maxZ = cz+35.15)
      colliders.push(
        localBoxToWorldAABB(cx, cz, 0, railMidOuter, 34.70, railSpanOuter * 0.5 + 0.15, 0.45, 2.4, -0.5)
      );

      // (b) Pier North-Flank Balustrade solidly grounded on the granite pier north bulkhead (lx ∈ [±15.22, ±20.65], lz = 34.62)
      // Guards BOTH the 1.29m drop from the pier deck north onto the lower canal promenade AND seals the south end of the lower promenade!
      const innerBulkSpan = 20.65 - 15.22;
      const innerBulkMidX = bankSign * (15.22 + innerBulkSpan * 0.5);
      addBox(innerBulkMidX, 0.57, 34.62, innerBulkSpan, 0.86, 0.24, mats.rustedIron, true, 6);
      addBox(innerBulkMidX, 1.06, 34.62, innerBulkSpan, 0.16, 0.36, mats.limestone, false, 6);
      addBox(innerCornerX, 0.86, 34.62, 0.72, 1.44, 0.72, mats.limestone, true, 4);
      addBox(innerCornerX, 1.64, 34.62, 0.54, 0.14, 0.54, decoGildedMat, false, 4);
      colliders.push(
        localBoxToWorldAABB(cx, cz, 0, innerBulkMidX, 34.65, innerBulkSpan * 0.5 + 0.18, 0.40, 2.4, -2.0)
      );

      // (c) Walkable Decorative Art Deco Ocean Pier jutting 23.1m south into the ocean (lz = +35.0 .. +58.1)
      const pierStartZ = 35.0;
      const prowCenterZ = 53.5;
      const pierStraightLen = prowCenterZ - pierStartZ; // 18.5m straight + 4.6m curved prow = 23.1m ocean projection!
      const pierMidZ = (pierStartZ + prowCenterZ) * 0.5;

      // Main stone promenade deck (top y = +0.14 flush with upper esplanade) & solid submerged granite body
      addBox(pierX, -2.63, pierMidZ, pierW, 5.54, pierStraightLen, mats.sidewalk, true, 12);
      // Lower stepped granite sea-apron wave ledge (top y = -1.15, projecting 0.90m outside both flanks)
      addBox(pierX, -3.285, pierMidZ, pierW + 1.80, 4.27, pierStraightLen, decoDarkGraniteMat, true, 10);
      // Gilded Art Deco wave-trim stringcourse & sweeping curved cutwater buttresses along both pier flanks
      for (const flankSign of [-1, 1] as const) {
        addBox(pierX + flankSign * (pierHalfW + 0.04), -0.35, pierMidZ, 0.12, 0.24, pierStraightLen, decoGildedMat, false, 6);
        for (const cutZ of [38.5, 44.0, 49.5]) {
          emitDecoGroundedButtress(
            staticBakeGroup,
            tmpGeos,
            staticCasters,
            cx,
            cz,
            pierX + flankSign * pierHalfW,
            -1.15,
            cutZ,
            flankSign,
            0,
            0.86,
            1.24,
            0.46,
            mats.limestone,
            decoGildedMat,
            true
          );
          // Bronze harbor mooring bollard on the lower wave-apron
          addBox(pierX + flankSign * (pierHalfW + 0.54), -0.82, cutZ + 2.2, 0.34, 0.66, 0.34, mats.agedBrass, true, 3);
        }
      }

      // True Semi-Circular Extruded Art Deco Ocean Prow (extends strictly south lz ∈ [53.5, 58.1] — zero box overlap & zero z-fighting!)
      emitDecoHalfDrum(staticBakeGroup, tmpGeos, staticCasters, cx, cz, pierX, -5.40, prowCenterZ, pierHalfW, 5.54, mats.sidewalk, 16, true, 12);
      emitDecoHalfDrum(staticBakeGroup, tmpGeos, staticCasters, cx, cz, pierX, -5.42, prowCenterZ, pierHalfW + 0.90, 4.27, decoDarkGraniteMat, 16, true, 10);
      emitDecoHalfDrum(staticBakeGroup, tmpGeos, staticCasters, cx, cz, pierX, -0.47, prowCenterZ, pierHalfW + 0.08, 0.24, decoGildedMat, 16, false, 6);

      // Continuous Pier Parapet Railings along both straight flanks (lz = 34.62 .. 53.5) + solid colliders
      for (const flankSign of [-1, 1] as const) {
        const railX = pierX + flankSign * railOff;
        const flankLen = prowCenterZ - 34.62;
        const flankMidZ = (34.62 + prowCenterZ) * 0.5;
        addBox(railX, 0.57, flankMidZ, 0.24, 0.86, flankLen, mats.rustedIron, true, 6);
        addBox(railX, 1.06, flankMidZ, 0.36, 0.16, flankLen + 0.04, mats.limestone, false, 6);
        for (const postZ of [39.5, 44.5, 49.0, 53.5]) {
          addBox(railX, 0.77, postZ, 0.44, 1.26, 0.44, mats.limestone, true, 4);
        }
        colliders.push(
          localBoxToWorldAABB(cx, cz, 0, railX, flankMidZ, 0.28, flankLen * 0.5 + 0.12, 2.4, -0.5)
        );
      }

      // 8-Segment Curved Semi-Circular Ocean Prow Parapet Railing & Colliders (inset cleanly inside the 4.60m prow deck!)
      const prowSegs = 8;
      const prowRailR = railOff;
      for (let ps = 0; ps < prowSegs; ps++) {
        const a0 = (ps / prowSegs) * Math.PI;
        const a1 = ((ps + 1) / prowSegs) * Math.PI;
        const x0 = pierX + Math.cos(a0) * prowRailR;
        const z0 = prowCenterZ + Math.sin(a0) * prowRailR;
        const x1 = pierX + Math.cos(a1) * prowRailR;
        const z1 = prowCenterZ + Math.sin(a1) * prowRailR;
        const mx = (x0 + x1) * 0.5;
        const mz = (z0 + z1) * 0.5;
        const dx = x1 - x0;
        const dz = z1 - z0;
        const sLen = Math.hypot(dx, dz) + 0.14;
        const yaw = Math.atan2(-dz, dx);

        emitDecoBox(staticBakeGroup, tmpGeos, staticCasters, cx, cz, mx, 0.57, mz, sLen, 0.86, 0.24, mats.rustedIron, 0, yaw, 0, true, 4);
        emitDecoBox(staticBakeGroup, tmpGeos, staticCasters, cx, cz, mx, 1.06, mz, sLen + 0.04, 0.16, 0.36, mats.limestone, 0, yaw, 0, false, 4);
        if (ps > 0 && ps % 2 === 0) {
          emitDecoBox(staticBakeGroup, tmpGeos, staticCasters, cx, cz, x0, 0.77, z0, 0.44, 1.26, 0.44, mats.limestone, 0, -a0, 0, true, 4);
        }
        colliders.push(
          localBoxToWorldAABB(cx, cz, 0, mx, mz, Math.abs(dx) * 0.5 + 0.24, Math.abs(dz) * 0.5 + 0.24, 2.4, -0.5)
        );
      }

      // Flanking Art Deco Pier Promenade Lanterns leading out to the Monumental Ocean Tower
      for (const lampZ of [39.5, 44.5]) {
        for (const flankSign of [-1, 1] as const) {
          const lxP = pierX + flankSign * railOff;
          addBox(lxP, 2.55, lampZ, 0.20, 2.4, 0.20, mats.rustedIron, true, 4);
          addBox(lxP, 4.02, lampZ, 0.44, 0.58, 0.44, decoFrostedGlassMat, false, 4);
          addBox(lxP, 4.40, lampZ, 0.32, 0.18, 0.32, decoGildedMat, false, 4);
        }
        pushLightAnchor(
          lightAnchors,
          cx,
          cz,
          0,
          pierX,
          4.1,
          lampZ,
          0xffd590,
          8.5,
          24,
          1.45,
          rng() * Math.PI * 2,
          false
        );
      }

      // (d) MONUMENTAL OCEAN-SIDE ART DECO GATEWAY TOWER (pierX, lz = 49.0, ~19.6m total height!)
      // Surrounded by a 2.0m walkable promenade on both sides so players can walk all the way out to the semicircular ocean prow!
      const towerZ = 49.0;
      const beaconMat = isWestHalf ? canalBeaconRedMat : canalBeaconGreenMat;
      const beaconColor = isWestHalf ? 0xff6244 : 0x4ae890;

      // Stepped dark-granite & limestone octagonal/square podium base (4.2m wide -> leaves 2.35m walkway on both sides!)
      emitDecoBox(staticBakeGroup, tmpGeos, staticCasters, cx, cz, pierX, 1.34, towerZ, 4.20, 2.40, 4.20, decoDarkGraniteMat, 0, 0, 0, true, 8);
      emitDecoBox(staticBakeGroup, tmpGeos, staticCasters, cx, cz, pierX, 2.74, towerZ, 4.45, 0.42, 4.45, mats.limestone, 0, 0, 0, true, 6);
      emitDecoBox(staticBakeGroup, tmpGeos, staticCasters, cx, cz, pierX, 3.04, towerZ, 4.05, 0.20, 4.05, decoGildedMat, 0, 0, 0, false, 4);

      // 2 Solid Grounded Curved Buttresses on the north & south podium faces resting directly on the pier deck (y = 0.14)
      for (const dzS of [-1, 1] as const) {
        emitDecoGroundedButtress(
          staticBakeGroup,
          tmpGeos,
          staticCasters,
          cx,
          cz,
          pierX,
          0.14,
          towerZ + dzS * 2.10,
          0,
          dzS,
          0.72,
          2.40,
          0.66,
          mats.limestone,
          decoGildedMat,
          true
        );
      }

      // 4 Grand Streamlined Art Deco Curved Fins emerging cleanly from the fluted shaft and curving back in below the collar!
      for (const [dxS, dzS] of [
        [0, 1],
        [0, -1],
        [1, 0],
        [-1, 0],
      ] as const) {
        emitDecoCurvedFin(
          staticBakeGroup,
          tmpGeos,
          staticCasters,
          cx,
          cz,
          pierX + dxS * 1.90,
          3.30,
          towerZ + dzS * 1.90,
          dxS,
          dzS,
          0.85,
          5.60,
          0.54,
          mats.limestone,
          decoGildedMat,
          true
        );
      }

      // Fluted Cylindrical Art Deco Limestone Shaft (y = 3.14 .. 11.40) with 8 dark-granite vertical flutes & gilded speed-rings
      emitDecoCyl(staticBakeGroup, tmpGeos, staticCasters, cx, cz, pierX, 7.25, towerZ, 1.72, 2.02, 8.25, mats.limestone, 12, true);
      for (let fi = 0; fi < 8; fi++) {
        const ang = (fi / 8) * Math.PI * 2;
        const rFlute = 1.92;
        emitDecoBox(
          staticBakeGroup,
          tmpGeos,
          staticCasters,
          cx,
          cz,
          pierX + Math.cos(ang) * rFlute,
          7.15,
          towerZ + Math.sin(ang) * rFlute,
          0.24,
          7.60,
          0.24,
          fi % 2 === 0 ? decoDarkGraniteMat : decoFrostedGlassMat,
          0,
          -ang,
          0,
          false,
          4
        );
      }
      for (const ry of [5.4, 8.2, 11.15]) {
        emitDecoCyl(staticBakeGroup, tmpGeos, staticCasters, cx, cz, pierX, ry, towerZ, 2.08 - (ry - 5.4) * 0.03, 2.08 - (ry - 5.4) * 0.03, 0.24, decoGildedMat, 12, false);
      }

      // Circular Observation Collar & Glowing Port-Red / Starboard-Green Harbor Navigation Beacon Drum (y = 11.4 .. 13.4)
      emitDecoCyl(staticBakeGroup, tmpGeos, staticCasters, cx, cz, pierX, 11.52, towerZ, 2.12, 1.85, 0.48, mats.limestone, 12, true);
      emitDecoCyl(staticBakeGroup, tmpGeos, staticCasters, cx, cz, pierX, 12.60, towerZ, 1.48, 1.48, 1.85, beaconMat, 12, false);
      for (let bi = 0; bi < 8; bi++) {
        const ang = (bi / 8) * Math.PI * 2;
        emitDecoBox(
          staticBakeGroup,
          tmpGeos,
          staticCasters,
          cx,
          cz,
          pierX + Math.cos(ang) * 1.56,
          12.60,
          towerZ + Math.sin(ang) * 1.56,
          0.14,
          1.98,
          0.14,
          decoGildedMat,
          0,
          -ang,
          0,
          false,
          4
        );
      }

      // Curved Stepped Art Deco Dome Collar & Monumental 5.3m Winged Guardian Statue gazing south out over the ocean!
      emitDecoCyl(staticBakeGroup, tmpGeos, staticCasters, cx, cz, pierX, 13.78, towerZ, 1.35, 1.92, 0.62, mats.limestone, 12, true);
      emitDecoCyl(staticBakeGroup, tmpGeos, staticCasters, cx, cz, pierX, 14.20, towerZ, 1.24, 1.38, 0.24, decoGildedMat, 12, false);
      emitArtDecoStatue(
        staticBakeGroup,
        tmpGeos,
        staticCasters,
        lightAnchors,
        cx,
        cz,
        pierX,
        14.32,
        towerZ,
        -Math.PI * 0.5, // Facing due south (+Z) out over the ocean!
        1.85,
        'winged_guardian',
        rng,
        true
      );

      colliders.push(localBoxToWorldAABB(cx, cz, 0, pierX, towerZ, 2.25, 2.25, 18.0, -2.0));
      colliders.push(localBoxToWorldAABB(cx, cz, 0, pierX, towerZ - 2.46, 0.36, 0.38, 2.6, 0.0));
      colliders.push(localBoxToWorldAABB(cx, cz, 0, pierX, towerZ + 2.46, 0.36, 0.38, 2.6, 0.0));
      skyObstacles.push(localBoxToWorldAABB(cx, cz, 0, pierX, towerZ, 3.6, 3.6, 22.0, 0));
      pushLightAnchor(
        lightAnchors,
        cx,
        cz,
        0,
        pierX,
        12.60,
        towerZ,
        beaconColor,
        18.0,
        54,
        1.32,
        rng() * Math.PI * 2,
        false,
        undefined,
        false,
        true
      );
    }

    if (isNorthLock) {
      // Grand Art Deco Canal Head Lock Gatehouse Pylons (lz = -22.5, cleanly south of the sz = -18 bridge at -35..-26.6)
      const gateX = bankSign * 17.8;
      addBox(gateX, 3.8, -22.5, 4.4, 10.6, 5.2, mats.limestone, true, 8);
      addBox(gateX, 9.6, -22.5, 2.8, 1.4, 3.4, mats.agedBrass, true, 6);
      addBox(gateX, 11.0, -22.5, 1.4, 1.5, 1.4, bridgeLanternMat, false, 4);
      colliders.push(localBoxToWorldAABB(cx, cz, 0, gateX, -22.5, 2.3, 2.7, 12.0, -2.0));
      pushLightAnchor(
        lightAnchors,
        cx,
        cz,
        0,
        gateX,
        11.0,
        -22.5,
        0xffd690,
        14.0,
        42,
        1.4,
        rng() * Math.PI * 2,
        false
      );
    }

    // 5. Attach any Fancy Road Bridges owned by this block (canal bridges on sz = bz!)
    attachOwnedBridgesForBlock(bx, bz, cx, cz, staticBakeGroup, tmpGeos, staticCasters, colliders, lightAnchors, rng);

    // 6. Bake static canal geometry
    const bakedParts = bakeGroupToParts(staticBakeGroup, regGeo);
    for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();
    const canalBox = new THREE.Box3(
      new THREE.Vector3(cx - 42, -8, cz - 42),
      new THREE.Vector3(cx + 42, isHarborMouth ? 26 : 22, cz + (isHarborMouth ? 64 : 42))
    );
    const canalOrigin = new THREE.Vector3(cx, 0, cz);
    const partBox = new THREE.Box3();
    for (let i = 0; i < bakedParts.length; i++) {
      const p = bakedParts[i];
      if (!p.geo.boundingBox) p.geo.computeBoundingBox();
      if (p.geo.boundingBox) {
        partBox.copy(p.geo.boundingBox).translate(canalOrigin);
        canalBox.union(partBox);
      }
      const m = new THREE.Mesh(p.geo, p.mat);
      m.receiveShadow = p.receiveShadow;
      m.renderOrder = p.renderOrder;
      surfaceGroup.add(m);
    }

    const staticShadow = finalizeBlockShadowMesh(staticCasters);
    const surfaceOccluders: StaticOccluderRecord[] = [];
    for (let i = 0; i < staticCasters.length; i++) {
      surfaceOccluders.push(buildStaticOccluderRecord(staticCasters[i]));
    }

    const rec: CityBlockRecord = {
      key,
      bx,
      bz,
      kind: 'river',
      name: getRiverZoneLabel(bx, bz),
      group: blockGroup,
      surfaceGroup,
      boundingBox: canalBox,
      colliders,
      skyObstacles,
      artifacts: [],
      lightAnchors,
      shadowVolumeMesh: staticShadow.mesh,
      shadowVolumeBounds: staticShadow.bounds,
      surfaceOccluders,
      undergroundOccluders: [],
    };

    // 7. Attach Submerged Green Line Under-River Cast-Iron Tunnel if even bz
    if (bz <= 0 && bz % 2 === 0 && isGreenLineSubwayBlock(bx, bz)) {
      attachRiverGreenTunnel(rec, rng);
    }

    return rec;
  }

  /**
   * Builds a Natural Zigzagging River / Tributary block in Midtown, Country, or Scrub/Wilderness.
   */
  function buildNaturalRiverBlock(
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    rng: () => number,
    key: string
  ): CityBlockRecord {
    const blockGroup = new THREE.Group();
    blockGroup.position.set(cx, 0, cz);
    const surfaceGroup = new THREE.Group();
    blockGroup.add(surfaceGroup);

    const staticBakeGroup = new THREE.Group();
    const tmpGeos: THREE.BufferGeometry[] = [];
    const regTmp = <T extends THREE.BufferGeometry>(g: T): T => {
      tmpGeos.push(g);
      return g;
    };

    const colliders: CollisionBox[] = [];
    const skyObstacles: CollisionBox[] = [];
    const lightAnchors: LightAnchor[] = [];
    const staticCasters: StaticShadowCaster[] = [];

    const rBlocks = Math.hypot(bx, bz);
    const isMidtown = rBlocks <= MIDTOWN_RADIUS_BLOCKS + 0.5;
    const isScrub = rBlocks >= COUNTRY_WILDERNESS_BLOCKS - 10;

    // 1. High-Resolution Sculpted Riverbank + Riverbed Terrain Mesh (28×28 = 2.5m grid for crisp jagged coves,
    // with odd perimeter vertices linearly stitched to 14×14 neighbor blocks for zero T-junction cracks!)
    const segs = 28;
    const stride = segs + 1;
    const half = GRID_STEP * 0.5;
    const step = GRID_STEP / segs;
    let minY = Infinity;
    let maxY = -Infinity;

    if (isScrub) {
      // Seamless PBR scrub-to-shore terrain matching zoneBlocks.ts wildernessTerrainMat bit-for-bit on all ±35m borders
      const uvDiv = 14.0;
      const positions = new Float32Array(stride * stride * 3);
      const normals = new Float32Array(stride * stride * 3);
      const uvs = new Float32Array(stride * stride * 2);
      const biomeWeights = new Float32Array(stride * stride * 3);
      const shoreWets = new Float32Array(stride * stride * 2);
      const signedDist = new Float32Array(stride * stride);
      const indices: number[] = [];

      const evalWildernessY = (wx: number, wz: number): number =>
        Math.max(getCountryTerrainHeightAt(seed, wx, wz), getMountainHeightAt(seed, wx, wz));

      const sampleNorm = (wx: number, wz: number): [number, number, number] => {
        const eps = 0.6;
        const dYdX = (evalWildernessY(wx + eps, wz) - evalWildernessY(wx - eps, wz)) / (2 * eps);
        const dYdZ = (evalWildernessY(wx, wz + eps) - evalWildernessY(wx, wz - eps)) / (2 * eps);
        const len = Math.hypot(dYdX, 1, dYdZ);
        return [-dYdX / len, 1 / len, -dYdZ / len];
      };

      for (let iz = 0; iz <= segs; iz++) {
        const lz = -half + iz * step;
        const wz = cz + lz;
        for (let ix = 0; ix <= segs; ix++) {
          const lx = -half + ix * step;
          const wx = cx + lx;
          const drM = getSignedMountainDistM(wx, wz);
          let tuck = 0;
          if (drM > 0) {
            const tt = Math.min(1, drM / 18.0);
            tuck = tt * tt * (3 - 2 * tt) * 2.8;
          }
          const y = evalWildernessY(wx, wz) - tuck;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
          const [nx, ny, nz] = sampleNorm(wx, wz);
          const [bw0, bw1, bw2] = sampleWildernessBiomeWeights(seed, wx, wz, ny);
          const [swCobble, swWet] = evalRiverShoreWetnessAt(wx, wz);

          const idx = iz * stride + ix;
          signedDist[idx] = drM;
          positions[idx * 3] = lx;
          positions[idx * 3 + 1] = y;
          positions[idx * 3 + 2] = lz;
          normals[idx * 3] = nx;
          normals[idx * 3 + 1] = ny;
          normals[idx * 3 + 2] = nz;
          uvs[idx * 2] = wx / uvDiv;
          uvs[idx * 2 + 1] = wz / uvDiv;
          biomeWeights[idx * 3] = bw0;
          biomeWeights[idx * 3 + 1] = bw1;
          biomeWeights[idx * 3 + 2] = bw2;
          shoreWets[idx * 2] = swCobble;
          shoreWets[idx * 2 + 1] = swWet;
        }
      }

      // Stitch odd perimeter vertices linearly between even (5.0m) vertices so ±35m edges match 14x14 scrub blocks bit-for-bit
      const stitchOddVert = (idx: number, iA: number, iB: number) => {
        positions[idx * 3 + 1] = 0.5 * (positions[iA * 3 + 1] + positions[iB * 3 + 1]);
        const nx = normals[iA * 3] + normals[iB * 3];
        const ny = normals[iA * 3 + 1] + normals[iB * 3 + 1];
        const nz = normals[iA * 3 + 2] + normals[iB * 3 + 2];
        const nl = Math.hypot(nx, ny, nz) || 1;
        normals[idx * 3] = nx / nl;
        normals[idx * 3 + 1] = ny / nl;
        normals[idx * 3 + 2] = nz / nl;
        biomeWeights[idx * 3] = 0.5 * (biomeWeights[iA * 3] + biomeWeights[iB * 3]);
        biomeWeights[idx * 3 + 1] = 0.5 * (biomeWeights[iA * 3 + 1] + biomeWeights[iB * 3 + 1]);
        biomeWeights[idx * 3 + 2] = 0.5 * (biomeWeights[iA * 3 + 2] + biomeWeights[iB * 3 + 2]);
        shoreWets[idx * 2] = 0.5 * (shoreWets[iA * 2] + shoreWets[iB * 2]);
        shoreWets[idx * 2 + 1] = 0.5 * (shoreWets[iA * 2 + 1] + shoreWets[iB * 2 + 1]);
      };
      for (let ix = 1; ix < segs; ix += 2) {
        stitchOddVert(ix, ix - 1, ix + 1);
        stitchOddVert(segs * stride + ix, segs * stride + ix - 1, segs * stride + ix + 1);
      }
      for (let iz = 1; iz < segs; iz += 2) {
        stitchOddVert(iz * stride, (iz - 1) * stride, (iz + 1) * stride);
        stitchOddVert(iz * stride + segs, (iz - 1) * stride + segs, (iz + 1) * stride + segs);
      }

      for (let iz = 0; iz < segs; iz++) {
        for (let ix = 0; ix < segs; ix++) {
          const i00 = iz * stride + ix;
          const i10 = i00 + 1;
          const i01 = i00 + stride;
          const i11 = i01 + 1;
          if (
            signedDist[i00] > 20.0 &&
            signedDist[i10] > 20.0 &&
            signedDist[i01] > 20.0 &&
            signedDist[i11] > 20.0
          ) {
            continue;
          }
          if ((ix + iz) % 2 === 0) {
            indices.push(i00, i01, i11, i00, i11, i10);
          } else {
            indices.push(i00, i01, i10, i10, i01, i11);
          }
        }
      }

      const terrainGeo = new THREE.BufferGeometry();
      terrainGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      terrainGeo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
      terrainGeo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
      terrainGeo.setAttribute('aBiomeWeights', new THREE.BufferAttribute(biomeWeights, 3));
      terrainGeo.setAttribute('aShoreWet', new THREE.BufferAttribute(shoreWets, 2));
      terrainGeo.setIndex(indices);
      const terrainMesh = new THREE.Mesh(terrainGeo, scrubRiverTerrainMat);
      terrainMesh.receiveShadow = true;
      surfaceGroup.add(terrainMesh);
    } else {
      const terrainGeo = new THREE.PlaneGeometry(GRID_STEP, GRID_STEP, segs, segs);
      terrainGeo.rotateX(-Math.PI / 2);
      const tPos = terrainGeo.attributes.position;
      const tColors = new Float32Array(tPos.count * 3);

      const colMidtownGrass = new THREE.Color(0x283e26);
      const colCountryGrass = new THREE.Color(0x324628);
      const colCobbleBank = new THREE.Color(0x4b4a46);
      const colWetShore = new THREE.Color(0x2b302f);
      const colBed = new THREE.Color(0x192023);
      const colTmp = new THREE.Color();

      for (let i = 0; i < tPos.count; i++) {
        const lx = tPos.getX(i);
        const lz = tPos.getZ(i);
        const wx = cx + lx;
        const wz = cz + lz;
        const y = sampleRiverTerrainY(seed, wx, wz);
        tPos.setY(i, y);
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;

        const s = evalRiverFieldAt(wx, wz, _sampleScratch);
        const landCol = isMidtown ? colMidtownGrass : colCountryGrass;
        if (!s.inInfluence) {
          colTmp.copy(landCol);
        } else {
          const bankDist = s.distFromCenter - s.halfWidth;
          if (bankDist <= -3.5) {
            colTmp.copy(colBed);
          } else if (bankDist <= 1.2) {
            const t = THREE.MathUtils.clamp((bankDist + 3.5) / 4.7, 0, 1);
            colTmp.copy(colBed).lerp(colWetShore, t);
          } else if (bankDist <= 5.5) {
            const t = THREE.MathUtils.clamp((bankDist - 1.2) / 4.3, 0, 1);
            colTmp.copy(colWetShore).lerp(colCobbleBank, t);
          } else {
            const t = THREE.MathUtils.clamp((bankDist - 5.5) / Math.max(4.0, s.bankWidth - 5.5), 0, 1);
            colTmp.copy(colCobbleBank).lerp(landCol, t);
          }
        }
        tColors[i * 3] = colTmp.r;
        tColors[i * 3 + 1] = colTmp.g;
        tColors[i * 3 + 2] = colTmp.b;
      }
      // Stitch odd perimeter vertices linearly between even (5.0m) vertices for seamless country borders
      for (let ix = 1; ix < segs; ix += 2) {
        tPos.setY(ix, 0.5 * (tPos.getY(ix - 1) + tPos.getY(ix + 1)));
        const bot = segs * stride + ix;
        tPos.setY(bot, 0.5 * (tPos.getY(bot - 1) + tPos.getY(bot + 1)));
      }
      for (let iz = 1; iz < segs; iz += 2) {
        const left = iz * stride;
        tPos.setY(left, 0.5 * (tPos.getY((iz - 1) * stride) + tPos.getY((iz + 1) * stride)));
        const right = iz * stride + segs;
        tPos.setY(right, 0.5 * (tPos.getY((iz - 1) * stride + segs) + tPos.getY((iz + 1) * stride + segs)));
      }
      terrainGeo.setAttribute('color', new THREE.BufferAttribute(tColors, 3));
      terrainGeo.computeVertexNormals();
      const terrainMesh = new THREE.Mesh(terrainGeo, riverTerrainMat);
      terrainMesh.receiveShadow = true;
      surfaceGroup.add(terrainMesh);
    }

    // 2. High-Resolution Flowing River Water Sheet (28×28 = 2.5m grid matching terrain diagonals & border stitching!)
    const wSegs = 28;
    const wStep = GRID_STEP / wSegs;
    const wPositions: number[] = [];
    const wFlows: number[] = [];
    const wRapids: number[] = [];
    const wBanks: number[] = [];
    const wDepths: number[] = [];
    const wIndices: number[] = [];
    const vMap = new Int32Array((wSegs + 1) * (wSegs + 1)).fill(-1);

    const sampleExactTerrainY = (wx: number, wz: number): number => {
      if (!isScrub) return sampleRiverTerrainY(seed, wx, wz);
      const drM = getSignedMountainDistM(wx, wz);
      let tuck = 0;
      if (drM > 0) {
        const tt = Math.min(1, drM / 18.0);
        tuck = tt * tt * (3 - 2 * tt) * 2.8;
      }
      return Math.max(getCountryTerrainHeightAt(seed, wx, wz), getMountainHeightAt(seed, wx, wz)) - tuck;
    };

    const gridWet = new Uint8Array((wSegs + 1) * (wSegs + 1));
    for (let iz = 0; iz <= wSegs; iz++) {
      for (let ix = 0; ix <= wSegs; ix++) {
        const lx = -35 + ix * wStep;
        const lz = -35 + iz * wStep;
        const wx = cx + lx;
        const wz = cz + lz;
        const s = evalRiverFieldAt(wx, wz, _sampleScratch);
        if (s.inInfluence && s.distFromCenter <= s.halfWidth + 6.5) {
          gridWet[iz * (wSegs + 1) + ix] = 1;
        }
      }
    }

    const ensureWaterVert = (ix: number, iz: number): number => {
      const idx = iz * (wSegs + 1) + ix;
      if (vMap[idx] !== -1) return vMap[idx];
      const lx = -35 + ix * wStep;
      const lz = -35 + iz * wStep;
      const wx = cx + lx;
      const wz = cz + lz;
      const s = evalRiverFieldAt(wx, wz, _sampleScratch);
      let wy = evalRiverWaterSurfaceYAt(wx, wz);
      let gy = sampleExactTerrainY(wx, wz);
      // Stitch odd perimeter vertices linearly between adjacent even (5.0m) vertices so water matches stitched terrain edges bit-for-bit!
      if ((iz === 0 || iz === wSegs) && (ix & 1) === 1) {
        const wxA = wx - wStep;
        const wxB = wx + wStep;
        wy = 0.5 * (evalRiverWaterSurfaceYAt(wxA, wz) + evalRiverWaterSurfaceYAt(wxB, wz));
        gy = 0.5 * (sampleExactTerrainY(wxA, wz) + sampleExactTerrainY(wxB, wz));
      } else if ((ix === 0 || ix === wSegs) && (iz & 1) === 1) {
        const wzA = wz - wStep;
        const wzB = wz + wStep;
        wy = 0.5 * (evalRiverWaterSurfaceYAt(wx, wzA) + evalRiverWaterSurfaceYAt(wx, wzB));
        gy = 0.5 * (sampleExactTerrainY(wx, wzA) + sampleExactTerrainY(wx, wzB));
      }
      const vId = wPositions.length / 3;
      wPositions.push(lx, wy, lz);
      wFlows.push(s.inInfluence ? s.flowX : 0, s.inInfluence ? s.flowZ : 1);
      wRapids.push(s.inInfluence ? s.rapids : 0);
      const bf = s.inInfluence
        ? THREE.MathUtils.clamp((s.distFromCenter - (s.halfWidth - 6.5)) / 7.5, 0, 1)
        : 1.0;
      wBanks.push(bf);
      wDepths.push(wy - gy);
      vMap[idx] = vId;
      return vId;
    };

    for (let iz = 0; iz < wSegs; iz++) {
      for (let ix = 0; ix < wSegs; ix++) {
        const i00 = iz * (wSegs + 1) + ix;
        const i10 = i00 + 1;
        const i01 = i00 + (wSegs + 1);
        const i11 = i01 + 1;
        if (gridWet[i00] || gridWet[i10] || gridWet[i01] || gridWet[i11]) {
          const v00 = ensureWaterVert(ix, iz);
          const v10 = ensureWaterVert(ix + 1, iz);
          const v01 = ensureWaterVert(ix, iz + 1);
          const v11 = ensureWaterVert(ix + 1, iz + 1);
          // Match exact alternating terrain diagonal orientation to eliminate 2.5m shoreline sawtooth notches!
          if ((ix + iz) % 2 === 0) {
            wIndices.push(v00, v01, v11, v00, v11, v10);
          } else {
            wIndices.push(v00, v01, v10, v10, v01, v11);
          }
        }
      }
    }

    if (wIndices.length > 0) {
      const waterGeo = new THREE.BufferGeometry();
      waterGeo.setAttribute('position', new THREE.Float32BufferAttribute(wPositions, 3));
      waterGeo.setAttribute('aFlowDir', new THREE.Float32BufferAttribute(wFlows, 2));
      waterGeo.setAttribute('aRapids', new THREE.Float32BufferAttribute(wRapids, 1));
      waterGeo.setAttribute('aBankFactor', new THREE.Float32BufferAttribute(wBanks, 1));
      waterGeo.setAttribute('aWaterDepth', new THREE.Float32BufferAttribute(wDepths, 1));
      waterGeo.setIndex(wIndices);
      waterGeo.computeVertexNormals();
      const waterMesh = new THREE.Mesh(waterGeo, riverWaterMat);
      waterMesh.renderOrder = 1;
      surfaceGroup.add(waterMesh);
    }

    // 3. Natural Riverbank Boulders, Rapids Mid-Stream Rocks + Foam Rings, & Bankside Trees / Scrub Bushes
    const isRoadlessScrub = rBlocks >= COUNTRY_WILDERNESS_BLOCKS;
    const propSpread = isRoadlessScrub ? 66.0 : 58.0;
    const propEdgeLimit = isRoadlessScrub ? 33.2 : 25.0;
    const boulderCount = isScrub ? 18 : isMidtown ? 7 : 10;
    for (let bi = 0; bi < boulderCount; bi++) {
      const lx = (rng() - 0.5) * propSpread;
      const lz = (rng() - 0.5) * propSpread;
      const wx = cx + lx;
      const wz = cz + lz;
      const s = evalRiverFieldAt(wx, wz, _sampleScratch);
      if (!s.inInfluence) continue;

      const bankDist = s.distFromCenter - s.halfWidth;
      // Place either on shoreline riprap (bankDist in [-2, +6]) OR mid-stream rapid rocks (in Country/Scrub rapids!)
      const isRapidRock = s.rapids > 0.25 && bankDist < -2.0 && rng() < 0.55;
      const isShoreRock = bankDist >= -1.8 && bankDist <= 6.2;
      if (!isRapidRock && !isShoreRock) continue;

      // Stay clear of E-W / N-S street crossings in city/country zones
      if (Math.abs(lx) > propEdgeLimit || Math.abs(lz) > propEdgeLimit) continue;

      const rx = (isRapidRock ? 1.15 : 0.95) + rng() * 1.45;
      const ry = (isRapidRock ? 0.85 : 0.65) + rng() * 0.95;
      const rz = (isRapidRock ? 1.15 : 0.95) + rng() * 1.45;
      const yaw = rng() * Math.PI * 2;
      const yBase = isRapidRock ? s.waterY - ry * 0.12 : sampleRiverTerrainY(seed, wx, wz) + ry * 0.25;

      const rockMesh = new THREE.Mesh(boulderGeo, isRapidRock ? wetBoulderMat : rockBoulderMat);
      rockMesh.position.set(lx, yBase, lz);
      rockMesh.scale.set(rx, ry, rz);
      rockMesh.rotation.set((rng() - 0.5) * 0.3, yaw, (rng() - 0.5) * 0.3);
      rockMesh.receiveShadow = true;
      staticBakeGroup.add(rockMesh);

      pushStaticBoxCaster(staticCasters, cx, cz, 0, lx, yBase, lz, rx * 1.4, ry * 1.4, rz * 1.4, 0, yaw, 0);

      if (isRapidRock) {
        // Whitewater foam ring swirling around mid-stream rapids boulder
        const ring = new THREE.Mesh(foamRingGeo, foamRingMat);
        ring.position.set(lx, s.waterY + 0.04, lz);
        ring.scale.set(rx * 1.25, 1, rz * 1.25);
        surfaceGroup.add(ring);
      } else {
        colliders.push(
          localBoxToWorldAABB(cx, cz, 0, lx, lz, rx * 0.85, rz * 0.85, yBase + ry, yBase - 1.0)
        );
      }
    }

    // Bankside trees & scrub bushes safely outside roadways and above waterline
    const treeCount = isScrub ? 8 : 8;
    const treeSpread = isRoadlessScrub ? 64.0 : 52.0;
    const treeEdgeLimit = isRoadlessScrub ? 32.5 : 25.5;
    for (let ti = 0; ti < treeCount; ti++) {
      const lx = (rng() - 0.5) * treeSpread;
      const lz = (rng() - 0.5) * treeSpread;
      if (Math.abs(lx) > treeEdgeLimit || Math.abs(lz) > treeEdgeLimit) continue;
      const wx = cx + lx;
      const wz = cz + lz;
      const s = evalRiverFieldAt(wx, wz, _sampleScratch);
      if (s.inInfluence && s.distFromCenter < s.halfWidth + 4.5) continue;

      const gy = sampleRiverTerrainY(seed, wx, wz);
      const trunkH = (isScrub ? 2.4 : 3.6) + rng() * 2.2;
      const trunkR = 0.22 + rng() * 0.1;
      const trunk = new THREE.Mesh(
        regTmp(new THREE.CylinderGeometry(trunkR * 0.72, trunkR, trunkH, 7)),
        mats.weatheredWood
      );
      trunk.position.set(lx, gy + trunkH * 0.5 - 0.2, lz);
      staticBakeGroup.add(trunk);

      const crownR = (isScrub ? 1.5 : 2.3) + rng() * 1.1;
      const crown = new THREE.Mesh(foliageGeo, isScrub ? scrubFoliageMat : foliageMat);
      crown.position.set(lx, gy + trunkH + crownR * 0.35, lz);
      crown.scale.set(crownR, crownR * 0.88, crownR * (0.85 + rng() * 0.3));
      staticBakeGroup.add(crown);

      pushStaticBoxCaster(staticCasters, cx, cz, 0, lx, gy + trunkH * 0.5, lz, trunkR * 2.2, trunkH, trunkR * 2.2);
      pushStaticBoxCaster(
        staticCasters,
        cx,
        cz,
        0,
        lx,
        gy + trunkH + crownR * 0.35,
        lz,
        crownR * 1.65,
        crownR * 1.45,
        crownR * 1.65
      );
      colliders.push(
        localBoxToWorldAABB(cx, cz, 0, lx, lz, trunkR + 0.22, trunkR + 0.22, gy + trunkH, gy - 0.6)
      );
    }

    // Low sagebrush / chaparral scrub bushes blending outer scrubland right up to the rocky shore
    if (isScrub) {
      const bushCount = 14;
      for (let bi = 0; bi < bushCount; bi++) {
        const lx = (rng() - 0.5) * propSpread;
        const lz = (rng() - 0.5) * propSpread;
        if (Math.abs(lx) > propEdgeLimit || Math.abs(lz) > propEdgeLimit) continue;
        const wx = cx + lx;
        const wz = cz + lz;
        const s = evalRiverFieldAt(wx, wz, _sampleScratch);
        if (s.inInfluence && s.distFromCenter < s.halfWidth + 4.8) continue;
        const gy = sampleRiverTerrainY(seed, wx, wz);
        const br = 0.72 + rng() * 0.78;
        const bh = 0.52 + rng() * 0.45;
        const bush = new THREE.Mesh(foliageGeo, scrubFoliageMat);
        bush.position.set(lx, gy + bh * 0.42, lz);
        bush.scale.set(br, bh, br * (0.8 + rng() * 0.4));
        bush.rotation.y = rng() * Math.PI * 2;
        bush.receiveShadow = true;
        staticBakeGroup.add(bush);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, lx, gy + bh * 0.42, lz, br * 1.4, bh * 1.1, br * 1.4);
      }
    }

    // 3b. Midtown River-Edge Approach Roadways, Retaining Embankments & Sidewalks:
    // Ensure EVERY open Midtown N-S street and every dry/city-bordering E-W street on a Midtown river block
    // meets bridge abutments and lateral streetcar ramps seamlessly with zero gaps, supported by solid
    // stone retaining foundations plunging to -4.2m whenever the natural riverbank drops beneath the street.
    if (isMidtown) {
      const westOpen = !isRiverBlockingNSStreet(bx, bz);
      const eastOpen = !isRiverBlockingNSStreet(bx + 1, bz);

      const emitStreetEdgeRuns = (
        isEWEdge: boolean,
        edgeSign: -1 | 1,
        alwaysPave: boolean,
        trimMin: number,
        trimMax: number
      ) => {
        const stepM = 0.5;
        const nSteps = Math.round((trimMax - trimMin) / stepM);
        let runStart: number | null = null;
        let runMinTy = 0;

        const flushRun = (a: number, b: number, minTy: number) => {
          // Slight 0.25m end tuck seals cleanly against bridge abutments and lateral ramp feet
          const aExt = Math.max(trimMin, a - 0.25);
          const bExt = Math.min(trimMax, b + 0.25);
          const len = bExt - aExt;
          if (len < 0.35) return;
          const mid = (aExt + bExt) * 0.5;
          const needsRetaining = minTy < -0.10;
          const roadDepth = needsRetaining ? 4.2 : 0.36;

          // Flush asphalt half-roadway (top at y = 0.0) + deep retaining foundation when over riverbank slope
          const rGeo = regTmp(
            applyBoxWorldUVs(
              new THREE.BoxGeometry(isEWEdge ? len : 6.0, 0.36, isEWEdge ? 6.0 : len),
              isEWEdge ? len : 6.0,
              0.36,
              isEWEdge ? 6.0 : len,
              16
            )
          );
          const rMesh = new THREE.Mesh(rGeo, mats.asphalt);
          rMesh.position.set(
            isEWEdge ? mid : edgeSign * 32.0,
            -0.18,
            isEWEdge ? edgeSign * 32.0 : mid
          );
          rMesh.receiveShadow = true;
          staticBakeGroup.add(rMesh);

          if (needsRetaining) {
            const fH = roadDepth - 0.32;
            const fGeo = regTmp(
              applyBoxWorldUVs(
                new THREE.BoxGeometry(isEWEdge ? len : 6.0, fH, isEWEdge ? 6.0 : len),
                isEWEdge ? len : 6.0,
                fH,
                isEWEdge ? 6.0 : len,
                10
              )
            );
            const fMesh = new THREE.Mesh(fGeo, mats.sootConcrete);
            fMesh.position.set(
              isEWEdge ? mid : edgeSign * 32.0,
              -0.32 - fH * 0.5,
              isEWEdge ? edgeSign * 32.0 : mid
            );
            fMesh.receiveShadow = true;
            staticBakeGroup.add(fMesh);
          }

          // Raised bankside sidewalk strip (top at y = 0.14) trimmed cleanly inside cross-street mouths (±29m)
          const sA = Math.max(aExt, -29.0);
          const sB = Math.min(bExt, 29.0);
          const sLen = sB - sA;
          if (sLen >= 0.45) {
            const sMid = (sA + sB) * 0.5;
            const sideH = needsRetaining ? 4.34 : 0.5;
            const sGeo = regTmp(
              applyBoxWorldUVs(
                new THREE.BoxGeometry(isEWEdge ? sLen : 2.4, sideH, isEWEdge ? 2.4 : sLen),
                isEWEdge ? sLen : 2.4,
                sideH,
                isEWEdge ? 2.4 : sLen,
                10
              )
            );
            const sMesh = new THREE.Mesh(sGeo, mats.sidewalk);
            sMesh.position.set(
              isEWEdge ? sMid : edgeSign * 27.8,
              0.14 - sideH * 0.5,
              isEWEdge ? edgeSign * 27.8 : sMid
            );
            sMesh.receiveShadow = true;
            staticBakeGroup.add(sMesh);

            if (needsRetaining) {
              pushStaticBoxCaster(
                staticCasters,
                cx,
                cz,
                0,
                isEWEdge ? sMid : edgeSign * 27.8,
                0.14 - sideH * 0.5,
                isEWEdge ? edgeSign * 27.8 : sMid,
                isEWEdge ? sLen : 2.4,
                sideH,
                isEWEdge ? 2.4 : sLen
              );
            }

            // Protective stone/iron riverfront curb railing strictly on inner river-facing edge when riverbank drops > 0.55m
            if (minTy < -0.55 && sLen >= 2.0) {
              const railOff = edgeSign * 26.68;
              const railGeo = regTmp(
                applyBoxWorldUVs(
                  new THREE.BoxGeometry(isEWEdge ? sLen : 0.22, 0.92, isEWEdge ? 0.22 : sLen),
                  isEWEdge ? sLen : 0.22,
                  0.92,
                  isEWEdge ? 0.22 : sLen,
                  6
                )
              );
              const railMesh = new THREE.Mesh(railGeo, mats.limestone);
              railMesh.position.set(
                isEWEdge ? sMid : railOff,
                0.14 + 0.46,
                isEWEdge ? railOff : sMid
              );
              railMesh.receiveShadow = true;
              staticBakeGroup.add(railMesh);
              pushStaticBoxCaster(
                staticCasters,
                cx,
                cz,
                0,
                isEWEdge ? sMid : railOff,
                0.14 + 0.46,
                isEWEdge ? railOff : sMid,
                isEWEdge ? sLen : 0.22,
                0.92,
                isEWEdge ? 0.22 : sLen
              );
              colliders.push(
                localBoxToWorldAABB(
                  cx,
                  cz,
                  0,
                  isEWEdge ? sMid : railOff,
                  isEWEdge ? railOff : sMid,
                  isEWEdge ? sLen * 0.5 : 0.18,
                  isEWEdge ? 0.18 : sLen * 0.5,
                  1.8,
                  -1.0
                )
              );
            }
          }
        };

        for (let si = 0; si < nSteps; si++) {
          const l0 = trimMin + si * stepM;
          const lMid = l0 + stepM * 0.5;
          const wx = isEWEdge ? cx + lMid : cx + edgeSign * 32.0;
          const wz = isEWEdge ? cz + edgeSign * 32.0 : cz + lMid;
          const tyRoad = sampleRiverTerrainY(seed, wx, wz);
          const wxSide = isEWEdge ? cx + lMid : cx + edgeSign * 26.8;
          const wzSide = isEWEdge ? cz + edgeSign * 26.8 : cz + lMid;
          const tySide = sampleRiverTerrainY(seed, wxSide, wzSide);
          const localMinTy = Math.min(tyRoad, tySide);
          const isOpenNSCorner =
            isEWEdge && ((lMid <= -29.0 && westOpen) || (lMid >= 29.0 && eastOpen));
          const shouldPave = alwaysPave || isOpenNSCorner || tyRoad >= -0.08;
          const coveredByBridge = evalRiverBridgeDeckAt(wx, wz).onBridge;

          if (shouldPave && !coveredByBridge) {
            if (runStart === null) {
              runStart = l0;
              runMinTy = localMinTy;
            } else if (localMinTy < runMinTy) {
              runMinTy = localMinTy;
            }
          } else if (runStart !== null) {
            flushRun(runStart, l0, runMinTy);
            runStart = null;
          }
        }
        if (runStart !== null) {
          flushRun(runStart, trimMax, runMinTy);
        }
      };

      for (const edgeSign of [-1, 1] as const) {
        const ewBordersCity = !isRiverBlock(bx, bz + edgeSign);
        emitStreetEdgeRuns(true, edgeSign, ewBordersCity, -35.0, 35.0);
        const nsOpen = edgeSign < 0 ? westOpen : eastOpen;
        if (nsOpen) {
          emitStreetEdgeRuns(false, edgeSign, true, -29.0, 29.0);
        }
      }
    }

    // 4. Attach any Fancy Road Bridges owned by this block (EW or NS)
    attachOwnedBridgesForBlock(bx, bz, cx, cz, staticBakeGroup, tmpGeos, staticCasters, colliders, lightAnchors, rng);

    // 5. Bake static geometry
    const bakedParts = bakeGroupToParts(staticBakeGroup, regGeo);
    for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();
    const blockOrigin = new THREE.Vector3(cx, 0, cz);
    const partBox = new THREE.Box3();
    const recBox = new THREE.Box3(
      new THREE.Vector3(cx - 46, Math.min(-10, minY - 4), cz - 46),
      new THREE.Vector3(cx + 46, Math.max(22, maxY + 18), cz + 46)
    );
    for (let i = 0; i < bakedParts.length; i++) {
      const p = bakedParts[i];
      p.geo.computeBoundingBox();
      if (p.geo.boundingBox) {
        partBox.copy(p.geo.boundingBox).translate(blockOrigin);
        recBox.union(partBox);
      }
      const m = new THREE.Mesh(p.geo, p.mat);
      m.receiveShadow = p.receiveShadow;
      m.renderOrder = p.renderOrder;
      surfaceGroup.add(m);
    }

    const staticShadow = finalizeBlockShadowMesh(staticCasters);
    const surfaceOccluders: StaticOccluderRecord[] = [];
    for (let i = 0; i < staticCasters.length; i++) {
      surfaceOccluders.push(buildStaticOccluderRecord(staticCasters[i]));
    }

    const rec: CityBlockRecord = {
      key,
      bx,
      bz,
      kind: 'river',
      name: getRiverZoneLabel(bx, bz),
      group: blockGroup,
      surfaceGroup,
      boundingBox: recBox,
      colliders,
      skyObstacles,
      artifacts: [],
      lightAnchors,
      shadowVolumeMesh: staticShadow.mesh,
      shadowVolumeBounds: staticShadow.bounds,
      surfaceOccluders,
      undergroundOccluders: [],
    };

    // 6. Attach Submerged Green Line Under-River Cast-Iron Tunnel if even bz inside Green Line radius
    if (bz <= 0 && bz % 2 === 0 && isGreenLineSubwayBlock(bx, bz)) {
      attachRiverGreenTunnel(rec, rng);
    }

    return rec;
  }

  function attachOwnedBridgesForBlock(
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    targetGroup: THREE.Group,
    tmpGeos: THREE.BufferGeometry[],
    casters: StaticShadowCaster[],
    colliders: CollisionBox[],
    lightAnchors: LightAnchor[],
    rng: () => number
  ): void {
    const owned = getOwnedRiverBridgesForBlock(bx, bz);
    for (let i = 0; i < owned.length; i++) {
      buildFancyBridge(owned[i], cx, cz, targetGroup, tmpGeos, casters, colliders, lightAnchors, rng);
    }
  }

  function attachOwnedBridgesToBlock(rec: CityBlockRecord, rng: () => number): void {
    const owned = getOwnedRiverBridgesForBlock(rec.bx, rec.bz);
    if (owned.length === 0) return;

    const cx = rec.bx * GRID_STEP;
    const cz = rec.bz * GRID_STEP;
    const bridgeBakeGroup = new THREE.Group();
    const tmpGeos: THREE.BufferGeometry[] = [];
    const bridgeCasters: StaticShadowCaster[] = [];
    for (let i = 0; i < owned.length; i++) {
      buildFancyBridge(
        owned[i],
        cx,
        cz,
        bridgeBakeGroup,
        tmpGeos,
        bridgeCasters,
        rec.colliders,
        rec.lightAnchors,
        rng
      );
    }

    const baked = bakeGroupToParts(bridgeBakeGroup, regGeo);
    for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();
    const bridgeOrigin = new THREE.Vector3(cx, 0, cz);
    const bridgePartBox = new THREE.Box3();
    for (let i = 0; i < baked.length; i++) {
      const p = baked[i];
      p.geo.computeBoundingBox();
      if (p.geo.boundingBox) {
        bridgePartBox.copy(p.geo.boundingBox).translate(bridgeOrigin);
        rec.boundingBox.union(bridgePartBox);
      }
      const m = new THREE.Mesh(p.geo, p.mat);
      m.receiveShadow = p.receiveShadow;
      m.renderOrder = p.renderOrder;
      rec.surfaceGroup.add(m);
    }

    if (bridgeCasters.length > 0) {
      if (!rec.surfaceOccluders) rec.surfaceOccluders = [];
      for (let i = 0; i < bridgeCasters.length; i++) {
        rec.surfaceOccluders.push(buildStaticOccluderRecord(bridgeCasters[i]));
      }
      // Also bake shadow volume for bridge on non-river bank block (reusing westRailShadowMesh slot if unused, else attach directly)
      const bridgeShadow = finalizeBlockShadowMesh(bridgeCasters);
      if (!rec.westRailShadowMesh) {
        rec.westRailShadowMesh = bridgeShadow.mesh;
        rec.westRailShadowBounds = bridgeShadow.bounds;
      } else {
        rec.group.add(bridgeShadow.mesh);
      }
    }
  }

  function attachRiverGreenTunnel(rec: CityBlockRecord, rng: () => number): void {
    const cx = rec.bx * GRID_STEP;
    const cz = rec.bz * GRID_STEP;
    const bz = rec.bz;
    if (!rec.undergroundGroup) {
      const ug = new THREE.Group();
      rec.group.add(ug);
      rec.undergroundGroup = ug;
    }

    const proto = new THREE.Group();
    const tmp: THREE.BufferGeometry[] = [];
    const rTmp = <T extends THREE.BufferGeometry>(g: T): T => {
      tmp.push(g);
      return g;
    };

    const ugCasters: StaticShadowCaster[] = [];
    const segCount = 14;
    const segDx = GRID_STEP / segCount; // 5.0m segments across lx ∈ [-35, +35]
    const tieGeo = rTmp(new THREE.BoxGeometry(0.24, 0.16, 2.2));
    const colGeo = rTmp(new THREE.BoxGeometry(0.36, 4.85, 0.36));
    const ribTopGeo = rTmp(new THREE.BoxGeometry(0.38, 0.24, 11.1));
    const ribSideGeo = rTmp(new THREE.BoxGeometry(0.38, 4.75, 0.26));
    const sconceGeo = rTmp(new THREE.BoxGeometry(0.34, 0.42, 0.22));
    const dipScratch0 = { dipY: 0, slopeX: 0, ceilY: -1.1, inRiverTube: false, distFromPortal: 0 };
    const dipScratch1 = { dipY: 0, slopeX: 0, ceilY: -1.1, inRiverTube: false, distFromPortal: 0 };

    for (let i = 0; i < segCount; i++) {
      const lx0 = -35.0 + i * segDx;
      const lx1 = lx0 + segDx;
      const lxMid = lx0 + segDx * 0.5;
      evalGreenRiverTunnelDip(cx + lx0, bz, dipScratch0);
      evalGreenRiverTunnelDip(cx + lx1, bz, dipScratch1);
      const y0 = dipScratch0.dipY;
      const y1 = dipScratch1.dipY;
      const yMid = 0.5 * (y0 + y1);
      const dy = y1 - y0;
      const segLen = Math.hypot(segDx, dy);
      const pitchZ = Math.atan2(dy, segDx);

      // Sloped gravel ballast (overlapped 0.08m at hinges so no micro-cracks appear on vertical curves)
      const ballast = new THREE.Mesh(
        rTmp(
          applyBoxWorldUVs(
            new THREE.BoxGeometry(segLen + 0.08, 0.36, 10.8),
            segLen + 0.08,
            0.36,
            10.8,
            12
          )
        ),
        mats.gravelBallast
      );
      ballast.position.set(lxMid, -7.42 + yMid, 9.4);
      ballast.rotation.z = pitchZ;
      proto.add(ballast);

      // Sloped brass running rails
      const railGeo = rTmp(new THREE.BoxGeometry(segLen + 0.06, 0.16, 0.14));
      for (const rz of [6.0, 7.4, 11.4, 12.8]) {
        const rail = new THREE.Mesh(railGeo, mats.agedBrass);
        rail.position.set(lxMid, -7.12 + yMid, rz);
        rail.rotation.z = pitchZ;
        proto.add(rail);
      }

      // Wooden ties pitched along the vertical curve (3 per 5m segment)
      for (let tIdx = 0; tIdx < 3; tIdx++) {
        const frac = (tIdx + 0.5) / 3;
        const tx = lx0 + frac * segDx;
        const ty = -7.2 + THREE.MathUtils.lerp(y0, y1, frac);
        const tN = new THREE.Mesh(tieGeo, mats.mahoganyWood);
        tN.position.set(tx, ty, 6.7);
        tN.rotation.z = pitchZ;
        const tS = new THREE.Mesh(tieGeo, mats.mahoganyWood);
        tS.position.set(tx, ty, 12.1);
        tS.rotation.z = pitchZ;
        proto.add(tN, tS);
      }

      // Armored cast-iron roof slab (underside = -2.60 + dipY, top = -2.26 + dipY; deep center = -5.26m below riverbed)
      const roof = new THREE.Mesh(
        rTmp(
          applyBoxWorldUVs(
            new THREE.BoxGeometry(segLen + 0.12, 0.34, 12.8),
            segLen + 0.12,
            0.34,
            12.8,
            12
          )
        ),
        tunnelCastIronMat
      );
      roof.position.set(lxMid, RIVER_TUNNEL_BASE_CEIL_Y + 0.17 + yMid, 9.4);
      roof.rotation.z = pitchZ;
      proto.add(roof);

      // Cast-iron side tube walls (y = -7.675 .. -2.425 + dipY, overlapping both ballast and roof slab watertight!)
      const sideGeo = rTmp(
        applyBoxWorldUVs(
          new THREE.BoxGeometry(segLen + 0.12, 5.25, 0.54),
          segLen + 0.12,
          5.25,
          0.54,
          10
        )
      );
      const sideN = new THREE.Mesh(sideGeo, tunnelCastIronMat);
      sideN.position.set(lxMid, -5.05 + yMid, 3.85);
      sideN.rotation.z = pitchZ;
      const sideS = new THREE.Mesh(sideGeo, tunnelCastIronMat);
      sideS.position.set(lxMid, -5.05 + yMid, 14.95);
      sideS.rotation.z = pitchZ;
      proto.add(sideN, sideS);

      // Emergency concrete maintenance walkway ledges along both outer walls
      const walkGeo = rTmp(new THREE.BoxGeometry(segLen + 0.08, 0.85, 0.65));
      const wN = new THREE.Mesh(walkGeo, mats.sootConcrete);
      wN.position.set(lxMid, -6.95 + yMid, 4.45);
      wN.rotation.z = pitchZ;
      const wS = new THREE.Mesh(walkGeo, mats.sootConcrete);
      wS.position.set(lxMid, -6.95 + yMid, 14.35);
      wS.rotation.z = pitchZ;
      proto.add(wN, wS);

      // Center steel stanchion & segmented cast-iron ring ribs
      const col = new THREE.Mesh(colGeo, tunnelCastIronMat);
      col.position.set(lxMid, -5.0 + yMid, 9.4);
      const rt = new THREE.Mesh(ribTopGeo, mats.rustedIron);
      rt.position.set(lxMid, RIVER_TUNNEL_BASE_CEIL_Y - 0.12 + yMid, 9.4);
      rt.rotation.z = pitchZ;
      const rn = new THREE.Mesh(ribSideGeo, mats.rustedIron);
      rn.position.set(lxMid, -5.0 + yMid, 4.18);
      const rs = new THREE.Mesh(ribSideGeo, mats.rustedIron);
      rs.position.set(lxMid, -5.0 + yMid, 14.62);
      proto.add(col, rt, rn, rs);

      // Underground shadow occluders matching each curved segment
      pushStaticBoxCaster(ugCasters, cx, cz, 0, lxMid, -5.0 + yMid, 9.4, 0.36, 4.85, 0.36);
      pushStaticBoxCaster(ugCasters, cx, cz, 0, lxMid, -5.05 + yMid, 3.85, segDx + 0.1, 5.25, 0.54);
      pushStaticBoxCaster(ugCasters, cx, cz, 0, lxMid, -5.05 + yMid, 14.95, segDx + 0.1, 5.25, 0.54);
    }

    // Watertight cast-iron portal bulkhead collars at river-to-station / river-to-tunnel seams (x = dipMinX / dipMaxX)
    const span = getGreenRiverTunnelSpanAtBz(bz);
    const portalSides: Array<-1 | 1> = [];
    if (span) {
      if (Math.abs(cx - 35.0 - span.dipMinX) < 0.5) portalSides.push(-1);
      if (Math.abs(cx + 35.0 - span.dipMaxX) < 0.5) portalSides.push(1);
    }
    for (let pIdx = 0; pIdx < portalSides.length; pIdx++) {
      const side = portalSides[pIdx];
      // Outer face sits 4cm past ±35m seam so zero hairline gap can ever open between station/tunnel and river tube
      const portalX = side * 34.64;

      // Upper bulkhead headwall sealing station/tunnel roof (-1.10..-0.65) cleanly down to river tube roof (-2.60)
      const headwall = new THREE.Mesh(
        rTmp(applyBoxWorldUVs(new THREE.BoxGeometry(0.8, 2.2, 13.0), 0.8, 2.2, 13.0, 10)),
        tunnelCastIronMat
      );
      headwall.position.set(portalX, -1.62, 9.4);
      proto.add(headwall);

      // Riveted iron lintel beam along the portal arch soffit
      const lintel = new THREE.Mesh(rTmp(new THREE.BoxGeometry(0.92, 0.22, 11.5)), mats.rustedIron);
      lintel.position.set(portalX, -2.66, 9.4);
      proto.add(lintel);

      // Full-height cast-iron side pilasters bridging concrete station/tunnel walls (0.45m) to river tube walls (0.54m)
      const pilasterGeo = rTmp(
        applyBoxWorldUVs(new THREE.BoxGeometry(0.8, 7.25, 0.74), 0.8, 7.25, 0.74, 10)
      );
      const pilN = new THREE.Mesh(pilasterGeo, tunnelCastIronMat);
      pilN.position.set(portalX, -4.145, 3.85);
      const pilS = new THREE.Mesh(pilasterGeo, tunnelCastIronMat);
      pilS.position.set(portalX, -4.145, 14.95);
      proto.add(pilN, pilS);

      // Sub-ballast sill sealing under the tracks at the vertical curve hinge
      const sill = new THREE.Mesh(rTmp(new THREE.BoxGeometry(0.8, 0.65, 11.6)), tunnelCastIronMat);
      sill.position.set(portalX, -7.65, 9.4);
      proto.add(sill);

      pushStaticBoxCaster(ugCasters, cx, cz, 0, portalX, -1.62, 9.4, 0.8, 2.2, 13.0);
      pushStaticBoxCaster(ugCasters, cx, cz, 0, portalX, -4.145, 3.85, 0.8, 7.25, 0.74);
      pushStaticBoxCaster(ugCasters, cx, cz, 0, portalX, -4.145, 14.95, 0.8, 7.25, 0.74);

      // Station/tunnel-facing portal header plaque mounted cleanly proud of the bulkhead face
      const pSign = new THREE.Mesh(riverTunnelSignGeo, riverPortalSignMat);
      pSign.position.set(side * 35.07, -1.92, 9.4);
      pSign.rotation.y = side > 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
      rec.undergroundGroup.add(pSign);
    }

    // Waterproof amber bulkhead sconce housings along both curved walls
    for (const sx of [-24, -8, 8, 24]) {
      const dipY = evalGreenRiverTunnelDip(cx + sx, bz, dipScratch0).dipY;
      for (const sz of [4.24, 14.56]) {
        const lamp = new THREE.Mesh(sconceGeo, bridgeLanternMat);
        lamp.position.set(sx, -3.55 + dipY, sz);
        proto.add(lamp);
      }
    }

    const bakedParts = bakeGroupToParts(proto, regGeo);
    for (let i = 0; i < tmp.length; i++) tmp[i].dispose();
    for (let i = 0; i < bakedParts.length; i++) {
      const p = bakedParts[i];
      const m = new THREE.Mesh(p.geo, p.mat);
      m.receiveShadow = p.receiveShadow;
      rec.undergroundGroup.add(m);
    }

    // "UNDER RIVER TUNNEL" ceramic plaques along both walls (pitched to match local tunnel grade)
    const centerDip = evalGreenRiverTunnelDip(cx, bz, dipScratch0);
    const centerPitch = Math.atan(centerDip.slopeX);
    const sN = new THREE.Mesh(riverTunnelSignGeo, riverSignMat);
    sN.position.set(0, -3.65 + centerDip.dipY, 4.17);
    sN.rotation.z = centerPitch;
    const sS = new THREE.Mesh(riverTunnelSignGeo, riverSignMat);
    sS.position.set(0, -3.65 + centerDip.dipY, 14.63);
    sS.rotation.y = Math.PI;
    sS.rotation.z = -centerPitch;
    rec.undergroundGroup.add(sN, sS);

    // Side wall colliders keeping underground track walkers inside the river tube
    rec.colliders.push(
      localBoxToWorldAABB(cx, cz, 0, 0, 3.85, 35.0, 0.35, -0.5, -12.0),
      localBoxToWorldAABB(cx, cz, 0, 0, 14.95, 35.0, 0.35, -0.5, -12.0)
    );

    if (!rec.undergroundOccluders) rec.undergroundOccluders = [];
    const tubeOccs: StaticOccluderRecord[] = [];
    for (let i = 0; i < ugCasters.length; i++) {
      const occ = buildStaticOccluderRecord(ugCasters[i]);
      tubeOccs.push(occ);
      rec.undergroundOccluders.push(occ);
    }

    if (!rec.tunnelLights) rec.tunnelLights = [];
    const cosInner = Math.cos(0.45);
    const cosOuter = Math.cos(1.18);
    const sinOuter = Math.sin(1.18);
    for (const sx of [-24, 0, 24]) {
      const dipY = evalGreenRiverTunnelDip(cx + sx, bz, dipScratch0).dipY;
      const ly = -3.55 + dipY;
      for (const sz of [4.28, 14.52]) {
        pushLightAnchor(
          rec.lightAnchors,
          cx,
          cz,
          0,
          sx,
          ly,
          sz,
          0xffb662,
          9.0,
          20,
          1.45,
          rng() * Math.PI * 2,
          true,
          undefined,
          true
        );
        const isNorth = sz < 9.4;
        const cone: ConeLightData = {
          id: `${rec.key}_riv_tube_${isNorth ? 'n' : 's'}_${sx}`,
          origin: new THREE.Vector3(cx + sx, ly, cz + sz),
          direction: new THREE.Vector3(0, -0.42, isNorth ? 0.907 : -0.907).normalize(),
          cosInner,
          cosOuter,
          sinOuter,
          range: 18.0,
          color: 0xffb662,
          intensity: 0.45,
          isUnderground: true,
        };
        cone.staticShadowGeometry = buildStaticPerspectiveShadowVolumeGeometry(
          tubeOccs,
          cone,
          22.0,
          -1,
          -1,
          0.035
        );
        rec.tunnelLights.push(cone);
      }
    }

    rec.boundingBox.min.y = Math.min(rec.boundingBox.min.y, -12.5);
    rec.boundingBox.min.x = Math.min(rec.boundingBox.min.x, cx - 38);
    rec.boundingBox.max.x = Math.max(rec.boundingBox.max.x, cx + 38);
  }

  function buildRiverBlock(
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    rng: () => number,
    key: string
  ): CityBlockRecord {
    if (isRiverCanalBlock(bx, bz)) {
      return buildCanalBlock(bx, bz, cx, cz, rng, key);
    }
    return buildNaturalRiverBlock(bx, bz, cx, cz, rng, key);
  }

  return {
    buildRiverBlock,
    attachOwnedBridgesToBlock,
    setWaterShaderMode: (mode) => {
      currentMode = mode;
      syncWaterUniforms();
    },
    setSpecularEnabled: (enabled) => {
      specularEnabled = enabled;
      syncWaterUniforms();
    },
    setAtmosphereSun: (sunAmount) => {
      uSunAmount.value = THREE.MathUtils.clamp(sunAmount, 0, 1);
    },
    update: (elapsed) => {
      uTime.value = elapsed;
    },
    dispose: () => {
      // Geometries and materials registered via ctx.regGeo / ctx.regMat are disposed by builderCtx.dispose()
    },
  };
}
