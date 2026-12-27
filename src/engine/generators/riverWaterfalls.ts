import * as THREE from 'three';
import { getMountainHeightAt } from './mountains';
import {
  evalRiverWaterSurfaceYAt,
  getRiverWaterfallSpecs,
} from './riverNetwork';

/**
 * Persistent Alpine Waterfalls & Mountain Rapids System ("Three Northern Cascades").
 *
 * Feeds the three northern tributaries of the Metropolis River:
 * 1. West Fork ("Cascade Gorge Falls") -> Country Confluence #1
 * 2. Center Fork ("Granite Falls") -> Scrub Confluence #2
 * 3. East Fork ("Silverhead Falls") -> Scrub Confluence #2 (scenic vista west of Ski Chalet)
 *
 * Uses `fog: false` with distance-matched nocturnal atmospheric perspective (identical to `mountains.ts`)
 * so the moonlit cascading waterfalls shimmer visibly down the northern peaks from downtown, airships,
 * and the Ski Chalet, while revealing stepped cliff ledges, foaming rapids chutes, churning plunge
 * pools, gorge boulders, and rising spray mist up close.
 */

export interface RiverWaterfallsSystem {
  group: THREE.Group;
  update: (
    visible: boolean,
    elapsed: number,
    cameraPos: THREE.Vector3,
    skyColor: THREE.Color,
    moonTint: THREE.Color,
    hemiSky: THREE.Color
  ) => void;
  dispose: () => void;
}

const WATERFALL_VERT = /* glsl */ `
attribute float aFlowDist;
attribute float aSteepness;
attribute float aEdge;
attribute float aAcross;

uniform float uTime;

varying vec3 vWorldPos;
varying float vFlowDist;
varying float vSteepness;
varying float vEdge;
varying float vAcross;

void main() {
  vec3 pos = position;
  // Subtle turbulent cascade heave traveling strictly downhill (constant angular speed prevents phase scrambling)
  float heave = sin(aFlowDist * 0.24 - uTime * 5.0) * (0.14 + aSteepness * 0.24) * (1.0 - aEdge * 0.8);
  pos.y += heave;
  vec4 wp = modelMatrix * vec4(pos, 1.0);
  vWorldPos = wp.xyz;
  vFlowDist = aFlowDist;
  vSteepness = aSteepness;
  vEdge = aEdge;
  vAcross = aAcross;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const WATERFALL_FRAG = /* glsl */ `
uniform float uTime;
uniform vec3 uCameraPos;
uniform vec3 uSkyColor;
uniform vec3 uMoonTint;
uniform vec3 uHemiSky;

varying vec3 vWorldPos;
varying float vFlowDist;
varying float vSteepness;
varying float vEdge;
varying float vAcross;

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

void main() {
  // Never multiply uTime by spatially-varying vSteepness (which scrambles/reverses flow on cliff tiers!).
  // Instead blend two constant-speed downward-scrolling flow layers so the entire cliff tumbles vertically.
  float rapidsAlongA = vFlowDist * 0.14 - uTime * 2.1;
  float rapidsAlongB = vFlowDist * 0.26 - uTime * 3.4;
  float rapidsA = noise2(vec2(vAcross * 1.3, rapidsAlongA));
  float rapidsB = noise2(vec2(vAcross * 2.7 + 4.3, rapidsAlongB));
  float rapidsPattern = rapidsA * 0.56 + rapidsB * 0.44;

  // Vertically elongated cascading ribbons & tumbling foam plumes falling briskly down steep mountain drops
  float fallAlongA = vFlowDist * 0.075 - uTime * 3.2;
  float fallAlongB = vFlowDist * 0.155 - uTime * 4.8;
  float fallAlongC = vFlowDist * 0.26 - uTime * 6.2;
  float fallRibbon = noise2(vec2(vAcross * 2.3, fallAlongA));
  float fallPlume = noise2(vec2(vAcross * 4.5 + 3.7, fallAlongB));
  float fallSpray = noise2(vec2(vAcross * 7.8 + 1.9, fallAlongC));
  float fallPattern = fallRibbon * 0.46 + fallPlume * 0.36 + fallSpray * 0.18;

  float steepMix = smoothstep(0.12, 0.72, vSteepness);
  float curtain = mix(rapidsPattern, fallPattern, steepMix);

  // Deep glacial teal-slate troughs shifting to frothy moonlit silver-white foam (unclamped contrast on steep cliffs!)
  vec3 waterBase = vec3(0.07, 0.17, 0.25);
  vec3 rapidFoam = vec3(0.56, 0.72, 0.86);
  vec3 fallWhite = vec3(0.86, 0.93, 0.99);

  float foamAmt = clamp(
    0.14 + steepMix * 0.14 + smoothstep(0.24, 0.82, curtain) * 0.72 + smoothstep(0.74, 1.0, vEdge) * 0.16,
    0.0,
    1.0
  );
  vec3 albedo = mix(waterBase, mix(rapidFoam, fallWhite, steepMix), foamAmt);
  vec3 lit = albedo * (uHemiSky * 0.72 + uMoonTint * (0.58 + steepMix * 0.34));

  // Softly fade ragged lateral edges onto the mountain granite
  float edgeAlpha = 1.0 - smoothstep(0.76, 1.0, vEdge);

  // Match mountain aerial perspective so distant waterfalls sit naturally in the alpine horizon
  float camDist = length(vWorldPos - uCameraPos);
  float farFactor = smoothstep(700.0, 6500.0, camDist);
  float hazeAmount = clamp(farFactor * (0.34 - steepMix * 0.12), 0.0, 0.76);
  vec3 hazeColor = mix(uSkyColor, uHemiSky * 0.52 + uSkyColor * 0.48, 0.32);
  vec3 finalCol = mix(lit, hazeColor, hazeAmount);

  gl_FragColor = vec4(finalCol, edgeAlpha * 0.94);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const MIST_VERT = /* glsl */ `
attribute float aPhase;
attribute float aSize;

uniform float uTime;

varying float vAlpha;

void main() {
  float cycle = fract(aPhase + uTime * 0.16);
  vec3 pos = position;
  pos.y += cycle * 18.0;
  pos.x += sin(cycle * 6.2831 + aPhase * 17.0) * (2.5 + cycle * 6.0);
  pos.z += cos(cycle * 6.2831 + aPhase * 23.0) * (2.5 + cycle * 6.0);

  vAlpha = sin(cycle * 3.14159) * 0.38;
  vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
  gl_Position = projectionMatrix * mvPos;
  float dist = max(12.0, -mvPos.z);
  gl_PointSize = clamp(aSize * (420.0 / dist), 2.0, 56.0);
}
`;

const MIST_FRAG = /* glsl */ `
uniform vec3 uMoonTint;

varying float vAlpha;

void main() {
  vec2 d = gl_PointCoord - vec2(0.5);
  float r2 = dot(d, d);
  if (r2 > 0.25) discard;
  float soft = pow(1.0 - r2 * 4.0, 1.8);
  vec3 col = mix(vec3(0.62, 0.74, 0.86), uMoonTint, 0.45);
  gl_FragColor = vec4(col, soft * vAlpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function createRiverWaterfallsSystem(seed: number): RiverWaterfallsSystem {
  const group = new THREE.Group();
  const specs = getRiverWaterfallSpecs();
  const geos: THREE.BufferGeometry[] = [];
  const matsToDispose: THREE.Material[] = [];

  const uTime = { value: 0 };
  const uCameraPos = { value: new THREE.Vector3() };
  const uSkyColor = { value: new THREE.Color(0x070b14) };
  const uMoonTint = { value: new THREE.Color(0xcfe2ff) };
  const uHemiSky = { value: new THREE.Color(0x2a3b5c) };

  const waterfallMat = new THREE.ShaderMaterial({
    vertexShader: WATERFALL_VERT,
    fragmentShader: WATERFALL_FRAG,
    uniforms: {
      uTime,
      uCameraPos,
      uSkyColor,
      uMoonTint,
      uHemiSky,
    },
    transparent: true,
    depthWrite: true,
    fog: false,
    toneMapped: true,
    side: THREE.DoubleSide,
  });
  matsToDispose.push(waterfallMat);

  const mistMat = new THREE.ShaderMaterial({
    vertexShader: MIST_VERT,
    fragmentShader: MIST_FRAG,
    uniforms: {
      uTime,
      uMoonTint,
    },
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    fog: false,
    toneMapped: true,
  });
  matsToDispose.push(mistMat);

  const rockMat = new THREE.MeshLambertMaterial({
    color: 0x3b444f,
    fog: false,
  });
  matsToDispose.push(rockMat);

  const positions: number[] = [];
  const flowDists: number[] = [];
  const steepnesses: number[] = [];
  const edges: number[] = [];
  const acrossCoords: number[] = [];
  const indices: number[] = [];

  const mistPositions: number[] = [];
  const mistPhases: number[] = [];
  const mistSizes: number[] = [];

  const boulderGeo = new THREE.DodecahedronGeometry(1.0, 1);
  geos.push(boulderGeo);
  const boulderMatrices: THREE.Matrix4[] = [];
  const dummy = new THREE.Object3D();

  for (let wi = 0; wi < specs.length; wi++) {
    const wf = specs[wi];
    const upX = -wf.downX;
    const upZ = -wf.downZ;
    // Right-hand perpendicular vector across the cascade
    const rightX = wf.downZ;
    const rightZ = -wf.downX;

    const footWaterY = evalRiverWaterSurfaceYAt(wf.footX, wf.footZ);

    // Sample profile from mountain top (s = 0, upstream) down to plunge pool & upper scrub rapids (90m downstream of foot)
    const rowCount = 46;
    const colCount = 7; // 6 quads across the chute width

    // First sample raw mountain heights along centerline and enforce monotonic descent with dramatic stepped waterfall drops
    const rawYs: number[] = [];
    const xs: number[] = [];
    const zs: number[] = [];
    const halfWs: number[] = [];

    for (let r = 0; r <= rowCount; r++) {
      const frac = r / rowCount; // 0 = high mountain top, 1 = 90m downstream of mountain foot
      const alongFromFoot = wf.slopeLen * (1.0 - frac) - 90.0 * frac;
      // Organic gentle S-wiggle down the alpine gorge
      const wiggle = Math.sin(frac * Math.PI * 3.0 + wi * 1.9) * (10.0 * (1.0 - Math.abs(frac - 0.5)));
      const cx = wf.footX + upX * alongFromFoot + rightX * wiggle;
      const cz = wf.footZ + upZ * alongFromFoot + rightZ * wiggle;
      xs.push(cx);
      zs.push(cz);

      const mtnY = alongFromFoot > -12.0 ? getMountainHeightAt(seed, cx, cz) : footWaterY;
      // Add sculpted alpine cliff terraces (tiered waterfall drops!) along the upper 75% of the slope
      let targetY: number;
      if (alongFromFoot <= 0) {
        // Plunge pool & lower foaming rapid outlet blending seamlessly into scrubland tributary
        const outT = THREE.MathUtils.clamp(-alongFromFoot / 90.0, 0, 1);
        targetY = THREE.MathUtils.lerp(footWaterY + 0.55, evalRiverWaterSurfaceYAt(cx, cz) + 0.08, outT);
      } else {
        const baseSlopeY = Math.max(footWaterY + 1.0, mtnY + 1.15);
        // Sculpt stair-stepped cliff drops so waterfalls leap clearly off rocky tiers
        const tierPhase = (1.0 - alongFromFoot / wf.slopeLen) * wf.tierCount;
        const tierFrac = tierPhase - Math.floor(tierPhase);
        const dropBias = tierFrac < 0.72 ? 4.8 * (1.0 - tierFrac / 0.72) : -2.2 * ((tierFrac - 0.72) / 0.28);
        targetY = Math.max(footWaterY + 0.6, baseSlopeY + dropBias);
      }
      rawYs.push(targetY);

      // Narrow alpine chute near summit widening into broad foaming plunge pool & rapids at base
      const plungeFlare = Math.exp(-Math.pow((alongFromFoot - 8.0) / 36.0, 2.0)) * 9.5;
      const hw = THREE.MathUtils.lerp(wf.cascadeHalfW * 0.58, wf.cascadeHalfW * 1.15, frac) + plungeFlare;
      halfWs.push(hw);
    }

    // Enforce monotonically non-increasing elevation from top to bottom (water always flows downhill!)
    for (let r = 1; r <= rowCount; r++) {
      if (rawYs[r] > rawYs[r - 1] - 0.12) {
        rawYs[r] = rawYs[r - 1] - 0.12;
      }
    }
    // Pin the final outlet row cleanly to the tributary river water surface
    rawYs[rowCount] = evalRiverWaterSurfaceYAt(xs[rowCount], zs[rowCount]) + 0.05;

    const baseVertIdx = positions.length / 3;
    let cumFlow = 0;

    for (let r = 0; r <= rowCount; r++) {
      if (r > 0) {
        cumFlow += Math.hypot(
          xs[r] - xs[r - 1],
          rawYs[r] - rawYs[r - 1],
          zs[r] - zs[r - 1]
        );
      }
      const prevY = rawYs[Math.max(0, r - 1)];
      const nextY = rawYs[Math.min(rowCount, r + 1)];
      const horizSpan =
        Math.hypot(
          xs[Math.min(rowCount, r + 1)] - xs[Math.max(0, r - 1)],
          zs[Math.min(rowCount, r + 1)] - zs[Math.max(0, r - 1)]
        ) || 1.0;
      const dropSlope = Math.max(0, (prevY - nextY) / horizSpan);
      const steepness = THREE.MathUtils.clamp((dropSlope - 0.12) / 0.65, 0, 1);

      const hw = halfWs[r];
      for (let c = 0; c <= colCount; c++) {
        const u = c / colCount; // 0..1 across width
        const lat = (u * 2.0 - 1.0) * hw;
        const edge = Math.abs(u * 2.0 - 1.0);
        const px = xs[r] + rightX * lat;
        const pz = zs[r] + rightZ * lat;
        // Slightly crown center of cascade and tuck outer edges down into gorge rock
        const crownY = rawYs[r] + (1.0 - edge * edge) * (0.4 + steepness * 0.9) - edge * edge * 1.4;
        positions.push(px, crownY, pz);
        flowDists.push(cumFlow);
        steepnesses.push(steepness);
        edges.push(edge);
        acrossCoords.push(lat * 0.16 + wi * 11.3);
      }

      // Emit rising mist particles at steep waterfall drop bases and the main plunge pool!
      if (steepness > 0.45 || r === Math.round(rowCount * 0.84)) {
        const count = r === Math.round(rowCount * 0.84) ? 18 : 6;
        for (let m = 0; m < count; m++) {
          const tLat = ((m + 0.5) / count - 0.5) * 2.0 * hw * 0.95;
          mistPositions.push(
            xs[r] + rightX * tLat,
            rawYs[r] + 0.8,
            zs[r] + rightZ * tLat
          );
          mistPhases.push(((wi * 37 + r * 13 + m * 29) % 100) / 100);
          mistSizes.push(r === Math.round(rowCount * 0.84) ? 26.0 : 18.0);
        }
      }

      // Place flanking alpine gorge boulders along the lower rapids & plunge pool
      if (r >= Math.round(rowCount * 0.62) && r % 2 === 0) {
        for (const side of [-1, 1] as const) {
          const bLat = side * (hw + 2.2 + ((r * 7 + wi * 11) % 5));
          const bx = xs[r] + rightX * bLat;
          const bz = zs[r] + rightZ * bLat;
          const bScale = 2.6 + ((r * 13 + wi * 5 + (side > 0 ? 3 : 0)) % 4) * 1.1;
          dummy.position.set(bx, rawYs[r] + bScale * 0.15, bz);
          dummy.rotation.set(0.15 * side, (r + wi) * 0.9, 0.1);
          dummy.scale.set(bScale * 1.15, bScale * 0.82, bScale);
          dummy.updateMatrix();
          boulderMatrices.push(dummy.matrix.clone());
        }
      }
    }

    const stride = colCount + 1;
    for (let r = 0; r < rowCount; r++) {
      for (let c = 0; c < colCount; c++) {
        const i00 = baseVertIdx + r * stride + c;
        const i10 = i00 + 1;
        const i01 = i00 + stride;
        const i11 = i01 + 1;
        indices.push(i00, i01, i11, i00, i11, i10);
      }
    }
  }

  const wfGeo = new THREE.BufferGeometry();
  wfGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  wfGeo.setAttribute('aFlowDist', new THREE.Float32BufferAttribute(flowDists, 1));
  wfGeo.setAttribute('aSteepness', new THREE.Float32BufferAttribute(steepnesses, 1));
  wfGeo.setAttribute('aEdge', new THREE.Float32BufferAttribute(edges, 1));
  wfGeo.setAttribute('aAcross', new THREE.Float32BufferAttribute(acrossCoords, 1));
  wfGeo.setIndex(indices);
  wfGeo.computeVertexNormals();
  wfGeo.computeBoundingSphere();
  geos.push(wfGeo);

  const wfMesh = new THREE.Mesh(wfGeo, waterfallMat);
  wfMesh.frustumCulled = false;
  wfMesh.renderOrder = 1;
  group.add(wfMesh);

  if (mistPositions.length > 0) {
    const mistGeo = new THREE.BufferGeometry();
    mistGeo.setAttribute('position', new THREE.Float32BufferAttribute(mistPositions, 3));
    mistGeo.setAttribute('aPhase', new THREE.Float32BufferAttribute(mistPhases, 1));
    mistGeo.setAttribute('aSize', new THREE.Float32BufferAttribute(mistSizes, 1));
    mistGeo.computeBoundingSphere();
    geos.push(mistGeo);
    const mistPoints = new THREE.Points(mistGeo, mistMat);
    mistPoints.frustumCulled = false;
    mistPoints.renderOrder = 2;
    group.add(mistPoints);
  }

  if (boulderMatrices.length > 0) {
    const boulderInst = new THREE.InstancedMesh(boulderGeo, rockMat, boulderMatrices.length);
    for (let i = 0; i < boulderMatrices.length; i++) {
      boulderInst.setMatrixAt(i, boulderMatrices[i]);
    }
    boulderInst.instanceMatrix.needsUpdate = true;
    boulderInst.frustumCulled = false;
    group.add(boulderInst);
  }

  return {
    group,
    update: (visible, elapsed, cameraPos, skyColor, moonTint, hemiSky) => {
      group.visible = visible;
      if (!visible) return;
      uTime.value = elapsed;
      uCameraPos.value.copy(cameraPos);
      uSkyColor.value.copy(skyColor);
      uMoonTint.value.copy(moonTint);
      uHemiSky.value.copy(hemiSky);
    },
    dispose: () => {
      for (let i = 0; i < geos.length; i++) geos[i].dispose();
      for (let i = 0; i < matsToDispose.length; i++) matsToDispose[i].dispose();
    },
  };
}
