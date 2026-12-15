import * as THREE from 'three';
import { mulberry32 } from '../../utils/prng';

export type FountainParticlePreset = 'grand' | 'garden' | 'garden_column' | 'vault';

export const FOUNTAIN_PARTICLE_LIMITS: Record<
  FountainParticlePreset,
  { minCount: number; maxCount: number }
> = {
  grand: { minCount: 240, maxCount: 2400 },
  garden: { minCount: 96, maxCount: 960 },
  garden_column: { minCount: 112, maxCount: 1120 },
  vault: { minCount: 64, maxCount: 640 },
};

const GRAVITY = 9.81;

interface FountainParticleSpec {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  phase: number;
  size: number;
  kind: number;
  rand: number;
}

function pushArcParticle(
  list: FountainParticleSpec[],
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
  yPeak: number,
  size: number,
  kind: number,
  rng: () => number
): void {
  const peakY = Math.max(y0 + 0.04, y1 + 0.04, yPeak);
  const vy = Math.sqrt(2 * GRAVITY * (peakY - y0));
  const tUp = vy / GRAVITY;
  const tDown = Math.sqrt((2 * (peakY - y1)) / GRAVITY);
  const life = Math.max(0.18, tUp + tDown);
  const vx = (x1 - x0) / life;
  const vz = (z1 - z0) / life;
  list.push({
    x: x0,
    y: y0,
    z: z0,
    vx,
    vy,
    vz,
    life,
    phase: rng(),
    size,
    kind,
    rand: rng(),
  });
}

function pushSplashParticle(
  list: FountainParticleSpec[],
  x0: number,
  y0: number,
  z0: number,
  vy: number,
  radialSpeed: number,
  life: number,
  size: number,
  rng: () => number
): void {
  const ang = rng() * Math.PI * 2;
  list.push({
    x: x0,
    y: y0,
    z: z0,
    vx: Math.cos(ang) * radialSpeed,
    vy,
    vz: Math.sin(ang) * radialSpeed,
    life,
    phase: rng(),
    size,
    kind: 2,
    rand: rng(),
  });
}

function buildPresetGeometry(
  preset: FountainParticlePreset,
  regGeo: <T extends THREE.BufferGeometry>(g: T) => T
): THREE.BufferGeometry {
  const list: FountainParticleSpec[] = [];

  if (preset === 'grand') {
    const rng = mulberry32(902101);

    // 1. 8 outer bronze spout jets launching inward into main basin (~720 pts)
    for (let i = 0; i < 8; i++) {
      const baseAng = (i / 8) * Math.PI * 2;
      for (let p = 0; p < 90; p++) {
        const ang = baseAng + (rng() - 0.5) * 0.025;
        const x0 = Math.sin(ang) * 7.42;
        const z0 = Math.cos(ang) * 7.42;
        const endAng = baseAng + (rng() - 0.5) * 0.045;
        const endR = 3.05 + (rng() - 0.5) * 0.32;
        pushArcParticle(
          list,
          x0,
          1.18,
          z0,
          Math.sin(endAng) * endR,
          0.96,
          Math.cos(endAng) * endR,
          2.45 + rng() * 0.15,
          0.09 + rng() * 0.05,
          0,
          rng
        );
      }
    }

    // 2. 12 lower tazza bowl cascades spilling into main basin (~576 pts)
    for (let i = 0; i < 12; i++) {
      const baseAng = (i / 12) * Math.PI * 2 + 0.12;
      for (let p = 0; p < 48; p++) {
        const ang = baseAng + (rng() - 0.5) * 0.035;
        const x0 = Math.sin(ang) * 3.74;
        const z0 = Math.cos(ang) * 3.74;
        const endAng = baseAng + (rng() - 0.5) * 0.06;
        const endR = 5.38 + (rng() - 0.5) * 0.36;
        pushArcParticle(
          list,
          x0,
          3.24,
          z0,
          Math.sin(endAng) * endR,
          0.96,
          Math.cos(endAng) * endR,
          3.32 + rng() * 0.06,
          0.085 + rng() * 0.045,
          0,
          rng
        );
      }
    }

    // 3. 8 upper tazza bowl cascades spilling into lower bowl (~336 pts)
    for (let i = 0; i < 8; i++) {
      const baseAng = (i / 8) * Math.PI * 2 + 0.2;
      for (let p = 0; p < 42; p++) {
        const ang = baseAng + (rng() - 0.5) * 0.04;
        const x0 = Math.sin(ang) * 2.08;
        const z0 = Math.cos(ang) * 2.08;
        const endAng = baseAng + (rng() - 0.5) * 0.065;
        const endR = 3.15 + (rng() - 0.5) * 0.3;
        pushArcParticle(
          list,
          x0,
          5.82,
          z0,
          Math.sin(endAng) * endR,
          3.2,
          Math.cos(endAng) * endR,
          5.88 + rng() * 0.06,
          0.075 + rng() * 0.04,
          0,
          rng
        );
      }
    }

    // 4. Central crown vertical aerated plume + 6 arching droops (~480 pts)
    for (let p = 0; p < 240; p++) {
      const ang0 = rng() * Math.PI * 2;
      const r0 = rng() * 0.06;
      const endAng = ang0 + (rng() - 0.5) * 0.5;
      const endR = 0.35 + rng() * 0.48;
      pushArcParticle(
        list,
        Math.sin(ang0) * r0,
        8.2,
        Math.cos(ang0) * r0,
        Math.sin(endAng) * endR,
        5.78,
        Math.cos(endAng) * endR,
        9.75 + rng() * 1.7,
        0.11 + rng() * 0.06,
        1,
        rng
      );
    }
    for (let i = 0; i < 6; i++) {
      const baseAng = (i / 6) * Math.PI * 2;
      for (let p = 0; p < 40; p++) {
        const ang = baseAng + (rng() - 0.5) * 0.08;
        const endAng = baseAng + (rng() - 0.5) * 0.14;
        const endR = 0.95 + rng() * 0.65;
        pushArcParticle(
          list,
          Math.sin(ang) * 0.14,
          8.2,
          Math.cos(ang) * 0.14,
          Math.sin(endAng) * endR,
          5.78,
          Math.cos(endAng) * endR,
          9.75 + rng() * 0.45,
          0.08 + rng() * 0.04,
          0,
          rng
        );
      }
    }

    // 5. Impact splash mist rings on main basin, lower bowl, and upper bowl (~288 pts)
    for (let p = 0; p < 104; p++) {
      const ang = rng() * Math.PI * 2;
      const r = 3.05 + (rng() - 0.5) * 0.56;
      pushSplashParticle(
        list,
        Math.sin(ang) * r,
        0.98,
        Math.cos(ang) * r,
        1.1 + rng() * 1.35,
        0.4 + rng() * 0.85,
        0.38 + rng() * 0.34,
        0.14 + rng() * 0.09,
        rng
      );
    }
    for (let p = 0; p < 96; p++) {
      const ang = rng() * Math.PI * 2;
      const r = 5.38 + (rng() - 0.5) * 0.56;
      pushSplashParticle(
        list,
        Math.sin(ang) * r,
        0.98,
        Math.cos(ang) * r,
        1.0 + rng() * 1.25,
        0.42 + rng() * 0.85,
        0.38 + rng() * 0.34,
        0.14 + rng() * 0.09,
        rng
      );
    }
    for (let p = 0; p < 48; p++) {
      const ang = rng() * Math.PI * 2;
      const r = 3.15 + (rng() - 0.5) * 0.44;
      pushSplashParticle(
        list,
        Math.sin(ang) * r,
        3.22,
        Math.cos(ang) * r,
        0.9 + rng() * 1.05,
        0.35 + rng() * 0.7,
        0.34 + rng() * 0.28,
        0.12 + rng() * 0.08,
        rng
      );
    }
    for (let p = 0; p < 40; p++) {
      const ang = rng() * Math.PI * 2;
      const r = 1.15 + (rng() - 0.5) * 0.48;
      pushSplashParticle(
        list,
        Math.sin(ang) * r,
        5.8,
        Math.cos(ang) * r,
        0.9 + rng() * 1.1,
        0.3 + rng() * 0.65,
        0.32 + rng() * 0.28,
        0.12 + rng() * 0.07,
        rng
      );
    }
  } else if (preset === 'garden') {
    const rng = mulberry32(441082);

    // 1. Central tiered plume rising from bowl2 (y = 2.82 above GARDEN_FLOOR_Y) (~326 pts)
    for (let p = 0; p < 326; p++) {
      const ang0 = rng() * Math.PI * 2;
      const r0 = rng() * 0.06;
      const endAng = ang0 + (rng() - 0.5) * 0.55;
      const endR = 0.25 + rng() * 0.57;
      pushArcParticle(
        list,
        Math.sin(ang0) * r0,
        2.82,
        Math.cos(ang0) * r0,
        Math.sin(endAng) * endR,
        2.8,
        Math.cos(endAng) * endR,
        4.55 + rng() * 0.6,
        0.085 + rng() * 0.045,
        1,
        rng
      );
    }

    // 2. 8 upper bowl spillovers (r = 0.93, y = 2.81 -> r = 1.38, y = 1.67) (~211 pts)
    for (let p = 0; p < 211; p++) {
      const i = p % 8;
      const baseAng = (i / 8) * Math.PI * 2 + 0.14;
      const ang = baseAng + (rng() - 0.5) * 0.04;
      const endAng = baseAng + (rng() - 0.5) * 0.06;
      const endR = 1.38 + (rng() - 0.5) * 0.24;
      pushArcParticle(
        list,
        Math.sin(ang) * 0.93,
        2.81,
        Math.cos(ang) * 0.93,
        Math.sin(endAng) * endR,
        1.67,
        Math.cos(endAng) * endR,
        2.86 + rng() * 0.06,
        0.07 + rng() * 0.035,
        0,
        rng
      );
    }

    // 3. 12 lower bowl spillovers (r = 1.63, y = 1.68 -> r = 2.18, y = 0.52) (~288 pts)
    for (let i = 0; i < 12; i++) {
      const baseAng = (i / 12) * Math.PI * 2 + 0.08;
      for (let p = 0; p < 24; p++) {
        const ang = baseAng + (rng() - 0.5) * 0.04;
        const endAng = baseAng + (rng() - 0.5) * 0.06;
        const endR = 2.18 + (rng() - 0.5) * 0.32;
        pushArcParticle(
          list,
          Math.sin(ang) * 1.63,
          1.68,
          Math.cos(ang) * 1.63,
          Math.sin(endAng) * endR,
          0.52,
          Math.cos(endAng) * endR,
          1.73 + rng() * 0.06,
          0.075 + rng() * 0.035,
          0,
          rng
        );
      }
    }

    // 4. Splash mist rings (~135 pts)
    for (let p = 0; p < 55; p++) {
      const ang = rng() * Math.PI * 2;
      const r = 2.18 + (rng() - 0.5) * 0.44;
      pushSplashParticle(
        list,
        Math.sin(ang) * r,
        0.54,
        Math.cos(ang) * r,
        0.75 + rng() * 0.9,
        0.28 + rng() * 0.58,
        0.34 + rng() * 0.28,
        0.12 + rng() * 0.07,
        rng
      );
    }
    for (let p = 0; p < 45; p++) {
      const ang = rng() * Math.PI * 2;
      const r = 1.38 + (rng() - 0.5) * 0.36;
      pushSplashParticle(
        list,
        Math.sin(ang) * r,
        1.69,
        Math.cos(ang) * r,
        0.65 + rng() * 0.78,
        0.24 + rng() * 0.48,
        0.3 + rng() * 0.24,
        0.11 + rng() * 0.06,
        rng
      );
    }
    for (let p = 0; p < 35; p++) {
      const ang = rng() * Math.PI * 2;
      const r = 0.55 + (rng() - 0.5) * 0.44;
      pushSplashParticle(
        list,
        Math.sin(ang) * r,
        2.82,
        Math.cos(ang) * r,
        0.7 + rng() * 0.82,
        0.24 + rng() * 0.5,
        0.3 + rng() * 0.24,
        0.11 + rng() * 0.06,
        rng
      );
    }
  } else if (preset === 'garden_column') {
    const rng = mulberry32(91813);

    // 1. 8 brass collar spouts arcing outward from the fluted marble column into the upper bowl (288 pts)
    for (let i = 0; i < 8; i++) {
      const baseAng = (i / 8) * Math.PI * 2;
      for (let p = 0; p < 36; p++) {
        const ang = baseAng + (rng() - 0.5) * 0.03;
        const endAng = baseAng + (rng() - 0.5) * 0.06;
        const endR = 1.40 + rng() * 0.34;
        pushArcParticle(
          list,
          Math.sin(ang) * 0.98,
          3.26,
          Math.cos(ang) * 0.98,
          Math.sin(endAng) * endR,
          2.72,
          Math.cos(endAng) * endR,
          3.64 + rng() * 0.24,
          0.08 + rng() * 0.04,
          1,
          rng
        );
      }
    }

    // 2. 12 upper-bowl rim cascades dropping to wide lower basin (288 pts)
    for (let i = 0; i < 12; i++) {
      const baseAng = (i / 12) * Math.PI * 2 + 0.14;
      for (let p = 0; p < 24; p++) {
        const ang = baseAng + (rng() - 0.5) * 0.035;
        const endAng = baseAng + (rng() - 0.5) * 0.055;
        const endR = 2.36 + rng() * 0.40;
        pushArcParticle(
          list,
          Math.sin(ang) * 1.94,
          2.74,
          Math.cos(ang) * 1.94,
          Math.sin(endAng) * endR,
          1.33,
          Math.cos(endAng) * endR,
          2.80 + rng() * 0.06,
          0.075 + rng() * 0.035,
          0,
          rng
        );
      }
    }

    // 3. 16 lower-basin rim cascades spilling into reflecting pool inside [-4.2..4.2] (352 pts)
    for (let i = 0; i < 16; i++) {
      const baseAng = (i / 16) * Math.PI * 2 + 0.08;
      for (let p = 0; p < 22; p++) {
        const ang = baseAng + (rng() - 0.5) * 0.035;
        const endAng = baseAng + (rng() - 0.5) * 0.055;
        const endR = 3.50 + rng() * 0.36;
        pushArcParticle(
          list,
          Math.sin(ang) * 3.04,
          1.34,
          Math.cos(ang) * 3.04,
          Math.sin(endAng) * endR,
          0.52,
          Math.cos(endAng) * endR,
          1.42 + rng() * 0.07,
          0.08 + rng() * 0.04,
          0,
          rng
        );
      }
    }

    // 4. Pool, lower basin & upper bowl splash mist rings (192 pts)
    for (let p = 0; p < 80; p++) {
      const ang = rng() * Math.PI * 2;
      const r = 3.68 + (rng() - 0.5) * 0.48;
      pushSplashParticle(
        list,
        Math.sin(ang) * r,
        0.54,
        Math.cos(ang) * r,
        0.75 + rng() * 0.9,
        0.28 + rng() * 0.58,
        0.34 + rng() * 0.28,
        0.12 + rng() * 0.07,
        rng
      );
    }
    for (let p = 0; p < 64; p++) {
      const ang = rng() * Math.PI * 2;
      const r = 2.56 + (rng() - 0.5) * 0.44;
      pushSplashParticle(
        list,
        Math.sin(ang) * r,
        1.35,
        Math.cos(ang) * r,
        0.65 + rng() * 0.78,
        0.24 + rng() * 0.48,
        0.3 + rng() * 0.24,
        0.11 + rng() * 0.06,
        rng
      );
    }
    for (let p = 0; p < 48; p++) {
      const ang = rng() * Math.PI * 2;
      const r = 1.56 + (rng() - 0.5) * 0.36;
      pushSplashParticle(
        list,
        Math.sin(ang) * r,
        2.74,
        Math.cos(ang) * r,
        0.65 + rng() * 0.78,
        0.24 + rng() * 0.46,
        0.28 + rng() * 0.24,
        0.105 + rng() * 0.06,
        rng
      );
    }
  } else {
    const rng = mulberry32(77319);

    // 1. Central brass tazza plume rising cleanly beneath -6.24 vault deck (local y=0 at -12.37) (~268 pts)
    for (let p = 0; p < 268; p++) {
      const ang0 = rng() * Math.PI * 2;
      const r0 = rng() * 0.05;
      const endAng = ang0 + (rng() - 0.5) * 0.55;
      const endR = 0.25 + rng() * 0.7;
      pushArcParticle(
        list,
        Math.sin(ang0) * r0,
        0.96,
        Math.cos(ang0) * r0,
        Math.sin(endAng) * endR,
        0.94,
        Math.cos(endAng) * endR,
        2.35 + rng() * 0.5,
        0.08 + rng() * 0.04,
        1,
        rng
      );
    }

    // 2. 10 brass bowl rim cascades dropping into octagonal basin (~270 pts)
    for (let i = 0; i < 10; i++) {
      const baseAng = (i / 10) * Math.PI * 2 + 0.16;
      for (let p = 0; p < 27; p++) {
        const ang = baseAng + (rng() - 0.5) * 0.04;
        const endAng = baseAng + (rng() - 0.5) * 0.06;
        const endR = 1.68 + (rng() - 0.5) * 0.28;
        pushArcParticle(
          list,
          Math.sin(ang) * 1.13,
          0.96,
          Math.cos(ang) * 1.13,
          Math.sin(endAng) * endR,
          0.0,
          Math.cos(endAng) * endR,
          1.01 + rng() * 0.06,
          0.07 + rng() * 0.035,
          0,
          rng
        );
      }
    }

    // 3. Basin & bowl splash mist rings (~102 pts)
    for (let p = 0; p < 56; p++) {
      const ang = rng() * Math.PI * 2;
      const r = 1.68 + (rng() - 0.5) * 0.4;
      pushSplashParticle(
        list,
        Math.sin(ang) * r,
        0.02,
        Math.cos(ang) * r,
        0.65 + rng() * 0.78,
        0.24 + rng() * 0.48,
        0.3 + rng() * 0.25,
        0.11 + rng() * 0.06,
        rng
      );
    }
    for (let p = 0; p < 46; p++) {
      const ang = rng() * Math.PI * 2;
      const r = 0.62 + (rng() - 0.5) * 0.44;
      pushSplashParticle(
        list,
        Math.sin(ang) * r,
        0.96,
        Math.cos(ang) * r,
        0.62 + rng() * 0.72,
        0.22 + rng() * 0.45,
        0.28 + rng() * 0.24,
        0.1 + rng() * 0.06,
        rng
      );
    }
  }

  // Deterministic Fisher-Yates shuffle so any prefix [0..drawCount) preserves full emitter coverage
  const shuffleRng = mulberry32(
    preset === 'grand'
      ? 131071
      : preset === 'garden'
        ? 524287
        : preset === 'garden_column'
          ? 786433
          : 65537
  );
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(shuffleRng() * (i + 1));
    const tmp = list[i];
    list[i] = list[j];
    list[j] = tmp;
  }

  const count = list.length;
  const positions = new Float32Array(count * 3);
  const velocities = new Float32Array(count * 3);
  const params = new Float32Array(count * 4);
  const rands = new Float32Array(count);

  for (let i = 0; i < count; i++) {
    const p = list[i];
    positions[i * 3] = p.x;
    positions[i * 3 + 1] = p.y;
    positions[i * 3 + 2] = p.z;

    velocities[i * 3] = p.vx;
    velocities[i * 3 + 1] = p.vy;
    velocities[i * 3 + 2] = p.vz;

    params[i * 4] = p.life;
    params[i * 4 + 1] = p.phase;
    params[i * 4 + 2] = p.size;
    params[i * 4 + 3] = p.kind;

    rands[i] = p.rand;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('aVelocity', new THREE.BufferAttribute(velocities, 3));
  geo.setAttribute('aParams', new THREE.BufferAttribute(params, 4));
  geo.setAttribute('aRand', new THREE.BufferAttribute(rands, 1));
  geo.setDrawRange(0, count);

  // Explicit flight-envelope bounds prevent premature frustum culling of tall parabolic plumes
  if (preset === 'grand') {
    geo.boundingBox = new THREE.Box3(
      new THREE.Vector3(-8.6, 0.4, -8.6),
      new THREE.Vector3(8.6, 12.2, 8.6)
    );
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 5.8, 0), 10.5);
  } else if (preset === 'garden') {
    geo.boundingBox = new THREE.Box3(
      new THREE.Vector3(-2.6, 0.3, -2.6),
      new THREE.Vector3(2.6, 5.6, 2.6)
    );
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 2.8, 0), 3.8);
  } else if (preset === 'garden_column') {
    geo.boundingBox = new THREE.Box3(
      new THREE.Vector3(-4.4, 0.3, -4.4),
      new THREE.Vector3(4.4, 4.3, 4.4)
    );
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 2.2, 0), 5.0);
  } else {
    geo.boundingBox = new THREE.Box3(
      new THREE.Vector3(-2.1, -0.1, -2.1),
      new THREE.Vector3(2.1, 3.2, 2.1)
    );
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1.4, 0), 2.6);
  }

  return regGeo(geo);
}

export interface FountainParticleLibrary {
  material: THREE.ShaderMaterial;
  createFountainPoints: (preset: FountainParticlePreset) => THREE.Points;
  setParticleScale: (scale: number) => void;
  getParticleScale: () => number;
  getDrawCounts: () => Record<FountainParticlePreset, number>;
  update: (
    elapsed: number,
    pointScale: number,
    camPos: THREE.Vector3,
    fogColor: THREE.Color,
    fogDensity: number,
    highlightsEnabled: boolean
  ) => void;
}

export function createFountainParticleLibrary(
  regGeo: <T extends THREE.BufferGeometry>(g: T) => T,
  regMat: <T extends THREE.Material>(m: T) => T
): FountainParticleLibrary {
  const material = regMat(
    new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uGravity: { value: GRAVITY },
        uPointScale: { value: 400 },
        uParticleScale: { value: 1.0 },
        uHighlights: { value: 1.0 },
        uFogColor: { value: new THREE.Color(0x090f18) },
        uFogDensity: { value: 0.008 },
        uCameraPos: { value: new THREE.Vector3() },
      },
      vertexShader: `
        attribute vec3 aVelocity;
        attribute vec4 aParams;
        attribute float aRand;

        uniform float uTime;
        uniform float uGravity;
        uniform float uPointScale;
        uniform float uParticleScale;
        uniform float uFogDensity;
        uniform vec3 uCameraPos;

        varying float vAlpha;
        varying float vKind;
        varying float vFogFactor;
        varying float vShimmer;

        void main() {
          float life = aParams.x;
          float phase = aParams.y;
          float worldSize = aParams.z;
          float kind = aParams.w;

          float age = mod(uTime + phase * life, life);
          float lifeNorm = age / life;

          float isSplash = step(1.5, kind);
          float isPlume = step(0.5, kind) * (1.0 - isSplash);

          float flutter = age * age * (0.18 + 0.55 * isSplash + 0.14 * isPlume);
          vec3 drift = vec3(
            sin(aRand * 43.0 + uTime * 2.1) * flutter,
            0.0,
            cos(aRand * 67.0 + uTime * 1.9) * flutter
          );

          vec3 localPos = position + aVelocity * age + vec3(0.0, -0.5 * uGravity * age * age, 0.0) + drift;
          vec4 worldPos = modelMatrix * vec4(localPos, 1.0);
          vec4 mvPosition = viewMatrix * worldPos;
          gl_Position = projectionMatrix * mvPosition;

          float camDist = length(worldPos.xyz - uCameraPos);
          float distFade = 1.0 - smoothstep(75.0, 145.0, camDist);

          float fadeIn = mix(smoothstep(0.0, 0.06, lifeNorm), smoothstep(0.0, 0.12, lifeNorm), isSplash);
          float fadeOut = mix(1.0 - smoothstep(0.84, 1.0, lifeNorm), 1.0 - smoothstep(0.55, 1.0, lifeNorm), isSplash);
          float baseOpacity = mix(0.86, 0.58, isSplash);

          vAlpha = baseOpacity * fadeIn * fadeOut * distFade;
          vKind = kind;
          vShimmer = 0.5 + 0.5 * sin(aRand * 31.0 + uTime * 5.2);

          float depth = max(0.35, -mvPosition.z);
          vFogFactor = clamp(1.0 - exp(-uFogDensity * uFogDensity * depth * depth), 0.0, 1.0);

          float scaleComp = mix(1.38, 1.0, uParticleScale);
          float sizeFactor = worldSize * scaleComp * (1.0 + isSplash * lifeNorm * 0.45);
          gl_PointSize = clamp(sizeFactor * projectionMatrix[1][1] * uPointScale / depth, 1.5, 28.0);
        }
      `,
      fragmentShader: `
        uniform float uHighlights;
        uniform vec3 uFogColor;

        varying float vAlpha;
        varying float vKind;
        varying float vFogFactor;
        varying float vShimmer;

        void main() {
          vec2 uv = gl_PointCoord - vec2(0.5);
          float d = length(uv);
          if (d > 0.5) discard;

          float isSplash = step(1.5, vKind);
          float isPlume = step(0.5, vKind) * (1.0 - isSplash);

          float dropletShape = 1.0 - smoothstep(0.12, 0.5, d);
          float mistShape = pow(1.0 - smoothstep(0.0, 0.5, d), 1.6) * 0.46;
          float shapeAlpha = mix(dropletShape, mistShape, isSplash);

          float alpha = vAlpha * shapeAlpha;
          if (alpha <= 0.004) discard;

          vec2 glintDelta = uv - vec2(-0.1, -0.1);
          float glint = exp(-dot(glintDelta, glintDelta) * 34.0) * (0.55 + 0.45 * vShimmer) * uHighlights;

          vec3 aquaBase = vec3(0.49, 0.77, 0.87);
          vec3 frothWhite = vec3(0.90, 0.97, 1.00);
          float crestMix = clamp(smoothstep(0.35, 0.05, d) * (0.45 + 0.35 * isPlume + 0.25 * isSplash) + glint * 0.65, 0.0, 1.0);
          vec3 col = mix(aquaBase, frothWhite, crestMix) + vec3(0.14, 0.18, 0.22) * glint;
          col = mix(col, uFogColor, vFogFactor);

          gl_FragColor = vec4(col, alpha);
        }
      `,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.NormalBlending,
    })
  );

  const presetGeos: Record<FountainParticlePreset, THREE.BufferGeometry> = {
    grand: buildPresetGeometry('grand', regGeo),
    garden: buildPresetGeometry('garden', regGeo),
    garden_column: buildPresetGeometry('garden_column', regGeo),
    vault: buildPresetGeometry('vault', regGeo),
  };

  let particleScale = 1.0;
  const drawCounts: Record<FountainParticlePreset, number> = {
    grand: FOUNTAIN_PARTICLE_LIMITS.grand.maxCount,
    garden: FOUNTAIN_PARTICLE_LIMITS.garden.maxCount,
    garden_column: FOUNTAIN_PARTICLE_LIMITS.garden_column.maxCount,
    vault: FOUNTAIN_PARTICLE_LIMITS.vault.maxCount,
  };

  const setParticleScale = (scale: number): void => {
    const clamped = THREE.MathUtils.clamp(scale, 0.1, 1.0);
    particleScale = clamped;
    material.uniforms.uParticleScale.value = clamped;
    (Object.keys(presetGeos) as FountainParticlePreset[]).forEach((preset) => {
      const { minCount, maxCount } = FOUNTAIN_PARTICLE_LIMITS[preset];
      const nextCount = Math.max(minCount, Math.min(maxCount, Math.round(maxCount * clamped)));
      drawCounts[preset] = nextCount;
      presetGeos[preset].setDrawRange(0, nextCount);
    });
  };

  const getParticleScale = (): number => particleScale;

  const getDrawCounts = (): Record<FountainParticlePreset, number> => ({
    grand: drawCounts.grand,
    garden: drawCounts.garden,
    garden_column: drawCounts.garden_column,
    vault: drawCounts.vault,
  });

  const createFountainPoints = (preset: FountainParticlePreset): THREE.Points => {
    const pts = new THREE.Points(presetGeos[preset], material);
    pts.name = `fountain_particles_${preset}`;
    pts.renderOrder = 2;
    return pts;
  };

  const update = (
    elapsed: number,
    pointScale: number,
    camPos: THREE.Vector3,
    fogColor: THREE.Color,
    fogDensity: number,
    highlightsEnabled: boolean
  ): void => {
    material.uniforms.uTime.value = elapsed;
    material.uniforms.uPointScale.value = Math.max(1.0, pointScale);
    material.uniforms.uCameraPos.value.copy(camPos);
    material.uniforms.uFogColor.value.copy(fogColor);
    material.uniforms.uFogDensity.value = fogDensity;
    material.uniforms.uHighlights.value = highlightsEnabled ? 1.0 : 0.0;
  };

  return {
    material,
    createFountainPoints,
    setParticleScale,
    getParticleScale,
    getDrawCounts,
    update,
  };
}
