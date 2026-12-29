import * as THREE from 'three';
import { mulberry32 } from '../../utils/prng';

export type FountainParticlePreset =
  | 'grand'
  | 'garden'
  | 'garden_column'
  | 'vault'
  | 'botanical_wing'
  | 'botanical_pond'
  | 'blue_waterwall';

export const FOUNTAIN_PARTICLE_LIMITS: Record<
  FountainParticlePreset,
  { minCount: number; maxCount: number }
> = {
  grand: { minCount: 240, maxCount: 2400 },
  garden: { minCount: 96, maxCount: 960 },
  garden_column: { minCount: 112, maxCount: 1120 },
  vault: { minCount: 64, maxCount: 640 },
  botanical_wing: { minCount: 166, maxCount: 1660 },
  botanical_pond: { minCount: 131, maxCount: 1310 },
  blue_waterwall: { minCount: 36, maxCount: 220 },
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
  } else if (preset === 'vault') {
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
  } else if (preset === 'botanical_wing' || preset === 'botanical_pond') {
    const isWing = preset === 'botanical_wing';
    const rng = mulberry32(isWing ? 314159 : 271828);

    const rBasin = isWing ? 4.8 : 3.8;
    const rBowl1 = isWing ? 2.15 : 1.78;
    const rBowl2 = isWing ? 1.24 : 1.02;
    const yPool = 0.58;
    const yBowl1 = 2.16;
    const yBowl2 = 3.4;
    const yCrown = isWing ? 4.18 : 3.92;

    // 1. Tall central aerated crown plume rising from brass finial nozzle into upper tazza bowl
    const plumeCount = isWing ? 220 : 180;
    for (let p = 0; p < plumeCount; p++) {
      const ang0 = rng() * Math.PI * 2;
      const r0 = rng() * 0.055;
      const endAng = ang0 + (rng() - 0.5) * 0.55;
      const endR = (isWing ? 0.22 : 0.18) + rng() * (isWing ? 0.56 : 0.46);
      pushArcParticle(
        list,
        Math.sin(ang0) * r0,
        yCrown,
        Math.cos(ang0) * r0,
        Math.sin(endAng) * endR,
        yBowl2,
        Math.cos(endAng) * endR,
        yCrown + (isWing ? 2.05 : 1.72) + rng() * (isWing ? 0.62 : 0.52),
        0.095 + rng() * 0.05,
        1,
        rng
      );
    }

    // 2. 6 delicate crown-collar arching spray jets into upper tazza bowl
    const collarPerJet = isWing ? 28 : 22;
    for (let i = 0; i < 6; i++) {
      const baseAng = (i / 6) * Math.PI * 2;
      for (let p = 0; p < collarPerJet; p++) {
        const ang = baseAng + (rng() - 0.5) * 0.04;
        const endAng = baseAng + (rng() - 0.5) * 0.08;
        const rStart = isWing ? 0.2 : 0.18;
        const endR = (isWing ? 0.78 : 0.64) + rng() * (isWing ? 0.26 : 0.22);
        pushArcParticle(
          list,
          Math.sin(ang) * rStart,
          yCrown - 0.24,
          Math.cos(ang) * rStart,
          Math.sin(endAng) * endR,
          yBowl2,
          Math.cos(endAng) * endR,
          yCrown + (isWing ? 0.52 : 0.44) + rng() * 0.24,
          0.072 + rng() * 0.036,
          0,
          rng
        );
      }
    }

    // 3. 8 upper tazza bowl lip spillover cascades into lower tazza bowl
    const upperPerStream = isWing ? 28 : 24;
    for (let i = 0; i < 8; i++) {
      const baseAng = (i / 8) * Math.PI * 2 + 0.18;
      for (let p = 0; p < upperPerStream; p++) {
        const ang = baseAng + (rng() - 0.5) * 0.045;
        const endAng = baseAng + (rng() - 0.5) * 0.07;
        const endR = (isWing ? 1.62 : 1.36) + (rng() - 0.5) * 0.22;
        pushArcParticle(
          list,
          Math.sin(ang) * (rBowl2 - 0.01),
          yBowl2 + 0.03,
          Math.cos(ang) * (rBowl2 - 0.01),
          Math.sin(endAng) * endR,
          yBowl1,
          Math.cos(endAng) * endR,
          yBowl2 + 0.08 + rng() * 0.05,
          0.07 + rng() * 0.035,
          0,
          rng
        );
      }
    }

    // 4. 12 lower tazza bowl lip spillover cascades into main conservatory reflecting pool
    const lowerPerStream = isWing ? 30 : 24;
    for (let i = 0; i < 12; i++) {
      const baseAng = (i / 12) * Math.PI * 2 + 0.09;
      for (let p = 0; p < lowerPerStream; p++) {
        const ang = baseAng + (rng() - 0.5) * 0.04;
        const endAng = baseAng + (rng() - 0.5) * 0.065;
        const endR = (isWing ? 2.66 : 2.24) + (rng() - 0.5) * 0.28;
        pushArcParticle(
          list,
          Math.sin(ang) * (rBowl1 - 0.01),
          yBowl1 + 0.05,
          Math.cos(ang) * (rBowl1 - 0.01),
          Math.sin(endAng) * endR,
          yPool,
          Math.cos(endAng) * endR,
          yBowl1 + 0.1 + rng() * 0.06,
          0.078 + rng() * 0.038,
          0,
          rng
        );
      }
    }

    // 5. 8 perimeter bronze basin-rim spout jets arcing gracefully inward into the pool
    const rimPerJet = isWing ? 56 : 42;
    const rJetStart = rBasin - 0.12;
    const rJetLand = isWing ? 2.9 : 2.38;
    for (let i = 0; i < 8; i++) {
      const baseAng = (i / 8) * Math.PI * 2;
      for (let p = 0; p < rimPerJet; p++) {
        const ang = baseAng + (rng() - 0.5) * 0.025;
        const endAng = baseAng + (rng() - 0.5) * 0.05;
        const endR = rJetLand + (rng() - 0.5) * 0.28;
        pushArcParticle(
          list,
          Math.sin(ang) * rJetStart,
          yPool + 0.1,
          Math.cos(ang) * rJetStart,
          Math.sin(endAng) * endR,
          yPool,
          Math.cos(endAng) * endR,
          (isWing ? 1.92 : 1.68) + rng() * 0.16,
          0.075 + rng() * 0.04,
          0,
          rng
        );
      }
    }

    // 6. Impact splash mist rings at perimeter jet impacts, lower cascade, lower bowl, & upper bowl
    const rimSplashCount = isWing ? 72 : 52;
    for (let p = 0; p < rimSplashCount; p++) {
      const ang = rng() * Math.PI * 2;
      const r = rJetLand + (rng() - 0.5) * 0.42;
      pushSplashParticle(
        list,
        Math.sin(ang) * r,
        yPool + 0.02,
        Math.cos(ang) * r,
        0.78 + rng() * 0.95,
        0.28 + rng() * 0.58,
        0.34 + rng() * 0.28,
        0.125 + rng() * 0.075,
        rng
      );
    }
    const lowerPoolSplashCount = isWing ? 72 : 52;
    const rLowerLand = isWing ? 2.66 : 2.24;
    for (let p = 0; p < lowerPoolSplashCount; p++) {
      const ang = rng() * Math.PI * 2;
      const r = rLowerLand + (rng() - 0.5) * 0.44;
      pushSplashParticle(
        list,
        Math.sin(ang) * r,
        yPool + 0.02,
        Math.cos(ang) * r,
        0.82 + rng() * 0.98,
        0.3 + rng() * 0.6,
        0.36 + rng() * 0.28,
        0.13 + rng() * 0.075,
        rng
      );
    }
    const midBowlSplashCount = isWing ? 56 : 44;
    const rMidLand = isWing ? 1.62 : 1.36;
    for (let p = 0; p < midBowlSplashCount; p++) {
      const ang = rng() * Math.PI * 2;
      const r = rMidLand + (rng() - 0.5) * 0.36;
      pushSplashParticle(
        list,
        Math.sin(ang) * r,
        yBowl1 + 0.02,
        Math.cos(ang) * r,
        0.65 + rng() * 0.8,
        0.24 + rng() * 0.48,
        0.3 + rng() * 0.24,
        0.11 + rng() * 0.06,
        rng
      );
    }
    const topBowlSplashCount = isWing ? 40 : 34;
    const rTopLand = isWing ? 0.62 : 0.5;
    for (let p = 0; p < topBowlSplashCount; p++) {
      const ang = rng() * Math.PI * 2;
      const r = rTopLand + (rng() - 0.5) * 0.42;
      pushSplashParticle(
        list,
        Math.sin(ang) * r,
        yBowl2 + 0.02,
        Math.cos(ang) * r,
        0.72 + rng() * 0.88,
        0.24 + rng() * 0.5,
        0.3 + rng() * 0.24,
        0.11 + rng() * 0.06,
        rng
      );
    }
  } else if (preset === 'blue_waterwall') {
    const rng = mulberry32(404219);
    // Normalized across X in [-0.46, +0.46] at basin water level y=0 (scaled by curtain width in X, scale.y = 1)
    // 1. Frothy impact bounce droplets arching gently forward (+Z) out of the waterfall plunge line (130 pts)
    for (let p = 0; p < 130; p++) {
      const x0 = (rng() - 0.5) * 0.92;
      const z0 = (rng() - 0.5) * 0.08;
      const x1 = x0 + (rng() - 0.5) * 0.14;
      const z1 = 0.10 + rng() * 0.34;
      pushArcParticle(
        list,
        x0,
        0.02,
        z0,
        x1,
        0.0,
        z1,
        0.24 + rng() * 0.62,
        0.075 + rng() * 0.045,
        0,
        rng
      );
    }
    // 2. Rising aerated basin mist plumes along the impact line (90 pts)
    for (let p = 0; p < 90; p++) {
      const x0 = (rng() - 0.5) * 0.94;
      const z0 = 0.04 + rng() * 0.16;
      list.push({
        x: x0,
        y: 0.03,
        z: z0,
        vx: (rng() - 0.5) * 0.18,
        vy: 0.72 + rng() * 0.95,
        vz: 0.14 + rng() * 0.32,
        life: 0.34 + rng() * 0.32,
        phase: rng(),
        size: 0.13 + rng() * 0.09,
        kind: 2,
        rand: rng(),
      });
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
          : preset === 'botanical_wing'
            ? 912347
            : preset === 'botanical_pond'
              ? 654323
              : preset === 'blue_waterwall'
                ? 442913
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
  } else if (preset === 'botanical_wing') {
    geo.boundingBox = new THREE.Box3(
      new THREE.Vector3(-5.0, 0.4, -5.0),
      new THREE.Vector3(5.0, 7.2, 5.0)
    );
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 3.6, 0), 6.2);
  } else if (preset === 'botanical_pond') {
    geo.boundingBox = new THREE.Box3(
      new THREE.Vector3(-4.0, 0.4, -4.0),
      new THREE.Vector3(4.0, 6.5, 4.0)
    );
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 3.2, 0), 5.2);
  } else if (preset === 'blue_waterwall') {
    geo.boundingBox = new THREE.Box3(
      new THREE.Vector3(-0.75, -0.1, -0.3),
      new THREE.Vector3(0.75, 1.4, 0.75)
    );
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.55, 0.2), 1.2);
  } else {
    geo.boundingBox = new THREE.Box3(
      new THREE.Vector3(-2.1, -0.1, -2.1),
      new THREE.Vector3(2.1, 3.2, 2.1)
    );
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1.4, 0), 2.6);
  }

  return regGeo(geo);
}

/** Builds a smooth parabolic falling water-veil sheet from (rTop, yTop) down to (rBot, yBot). */
function buildParabolicVeilGeometry(
  rTop: number,
  yTop: number,
  rBot: number,
  yBot: number,
  radialSegs: number,
  regGeo: <T extends THREE.BufferGeometry>(g: T) => T
): THREE.BufferGeometry {
  const pts: THREE.Vector2[] = [];
  const steps = 10;
  for (let i = 0; i <= steps; i++) {
    // t = 0 at bottom (impact), t = 1 at top (bowl lip) so UV.y = 0..1 bottom->top
    const t = i / steps;
    const fall = 1 - t; // 0 at lip, 1 at pool impact
    const r = rTop + (rBot - rTop) * Math.sqrt(Math.max(0, fall));
    const y = yTop - (yTop - yBot) * fall * fall;
    pts.push(new THREE.Vector2(r, y));
  }
  return regGeo(new THREE.LatheGeometry(pts, radialSegs));
}

export interface FountainParticleLibrary {
  material: THREE.ShaderMaterial;
  createFountainPoints: (preset: FountainParticlePreset) => THREE.Points;
  createBotanicalWaterEffects: (variant: 'wing' | 'pond') => THREE.Group;
  createBlueWaterwallEffects: (width: number, height: number, basinDepth?: number) => THREE.Group;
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
  const uTime = { value: 0 };
  const uHighlights = { value: 1.0 };
  const uFogColor = { value: new THREE.Color(0x090f18) };
  const uFogDensity = { value: 0.008 };

  const material = regMat(
    new THREE.ShaderMaterial({
      uniforms: {
        uTime,
        uGravity: { value: GRAVITY },
        uPointScale: { value: 400 },
        uParticleScale: { value: 1.0 },
        uHighlights,
        uFogColor,
        uFogDensity,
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

  // Translucent downward-flowing ribbed waterfall veil shader for conservatory tazza tiers
  const waterVeilMaterial = regMat(
    new THREE.ShaderMaterial({
      uniforms: {
        uTime,
        uHighlights,
        uFogColor,
        uFogDensity,
      },
      vertexShader: `
        uniform float uFogDensity;
        varying vec2 vUv;
        varying float vFogFactor;
        void main() {
          vUv = uv;
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mvPos;
          float depth = max(0.35, -mvPos.z);
          vFogFactor = clamp(1.0 - exp(-uFogDensity * uFogDensity * depth * depth), 0.0, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform float uHighlights;
        uniform vec3 uFogColor;
        varying vec2 vUv;
        varying float vFogFactor;
        void main() {
          float ang = vUv.x * 6.2831853;
          float flow = vUv.y * 5.2 + uTime * 3.4;
          float ribA = 0.5 + 0.5 * sin(ang * 12.0 + sin(flow * 1.4) * 0.7);
          float ribB = 0.5 + 0.5 * sin(ang * 24.0 - uTime * 2.1 + vUv.y * 9.0);
          float streak = 0.5 + 0.5 * sin(vUv.y * 26.0 + uTime * 10.5 + ribA * 3.2);
          float shimmer = pow(ribA * 0.55 + ribB * 0.45, 1.45) * (0.65 + 0.35 * streak);

          // Frothy crest at bowl lip (vUv.y -> 1) and aerated plunge skirt at water impact (vUv.y -> 0)
          float lipFoam = smoothstep(0.84, 0.99, vUv.y);
          float plungeFoam = smoothstep(0.24, 0.02, vUv.y);
          float topFade = smoothstep(1.0, 0.95, vUv.y);
          float botFade = smoothstep(0.0, 0.07, vUv.y);

          float alpha = (0.20 + 0.36 * shimmer + 0.28 * lipFoam + 0.30 * plungeFoam) * topFade * botFade;
          vec3 aqua = vec3(0.42, 0.78, 0.86);
          vec3 foam = vec3(0.92, 0.98, 1.00);
          float whiteMix = clamp(shimmer * 0.55 + lipFoam * 0.65 + plungeFoam * 0.72, 0.0, 1.0);
          vec3 col = mix(aqua, foam, whiteMix) + vec3(0.14, 0.19, 0.22) * pow(shimmer, 3.0) * uHighlights;
          col = mix(col, uFogColor, vFogFactor);
          gl_FragColor = vec4(col, alpha);
        }
      `,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
    })
  );

  // Translucent outward-expanding concentric splash-foam ripple rings on pool & bowl water
  const splashRingMaterial = regMat(
    new THREE.ShaderMaterial({
      uniforms: {
        uTime,
        uHighlights,
        uFogColor,
        uFogDensity,
      },
      vertexShader: `
        uniform float uFogDensity;
        varying vec2 vUv;
        varying float vFogFactor;
        void main() {
          vUv = uv;
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mvPos;
          float depth = max(0.35, -mvPos.z);
          vFogFactor = clamp(1.0 - exp(-uFogDensity * uFogDensity * depth * depth), 0.0, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform float uHighlights;
        uniform vec3 uFogColor;
        varying vec2 vUv;
        varying float vFogFactor;
        void main() {
          vec2 p = (vUv - vec2(0.5)) * 2.0;
          float r = length(p);
          if (r > 1.0) discard;
          float ang = atan(p.y, p.x);

          // Soft concentric expanding waves + sparkling foam bands
          float w1 = 0.5 + 0.5 * sin(r * 28.0 - uTime * 5.4 + sin(ang * 8.0) * 0.45);
          float w2 = 0.5 + 0.5 * sin(r * 46.0 - uTime * 7.8 - cos(ang * 12.0) * 0.35);
          float wave = pow(w1 * 0.6 + w2 * 0.4, 2.2);

          // Twin splash-impact aeration bands (inner cascade band + outer rim-jet landing band)
          float bandA = exp(-pow((r - 0.56) * 7.5, 2.0));
          float bandB = exp(-pow((r - 0.68) * 6.5, 2.0));
          float edgeMask = smoothstep(0.14, 0.28, r) * smoothstep(1.0, 0.80, r);

          float foamAmt = (wave * 0.55 + (bandA + bandB) * (0.45 + 0.45 * wave)) * edgeMask;
          float alpha = clamp(foamAmt * 0.54, 0.0, 0.62);
          if (alpha < 0.01) discard;

          vec3 aqua = vec3(0.46, 0.82, 0.89);
          vec3 white = vec3(0.94, 0.99, 1.0);
          vec3 col = mix(aqua, white, clamp(0.42 + foamAmt * 0.65, 0.0, 1.0));
          col += vec3(0.12, 0.16, 0.18) * wave * uHighlights;
          col = mix(col, uFogColor, vFogFactor);
          gl_FragColor = vec4(col, alpha);
        }
      `,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
    })
  );

  // Shared botanical fountain veil & ripple geometries (wing: R=4.8, pond: R=3.8)
  const wingUpperVeilGeo = buildParabolicVeilGeometry(1.25, 3.43, 1.61, 2.15, 32, regGeo);
  const wingLowerVeilGeo = buildParabolicVeilGeometry(2.16, 2.21, 2.65, 0.57, 36, regGeo);
  const wingPoolHaloGeo = regGeo(new THREE.CircleGeometry(4.65, 36));
  wingPoolHaloGeo.rotateX(-Math.PI / 2);
  const wingLowerBowlHaloGeo = regGeo(new THREE.CircleGeometry(2.02, 28));
  wingLowerBowlHaloGeo.rotateX(-Math.PI / 2);
  const wingUpperBowlHaloGeo = regGeo(new THREE.CircleGeometry(1.12, 24));
  wingUpperBowlHaloGeo.rotateX(-Math.PI / 2);

  const pondUpperVeilGeo = buildParabolicVeilGeometry(1.03, 3.43, 1.35, 2.15, 28, regGeo);
  const pondLowerVeilGeo = buildParabolicVeilGeometry(1.79, 2.21, 2.23, 0.57, 32, regGeo);
  const pondPoolHaloGeo = regGeo(new THREE.CircleGeometry(3.66, 32));
  pondPoolHaloGeo.rotateX(-Math.PI / 2);
  const pondLowerBowlHaloGeo = regGeo(new THREE.CircleGeometry(1.66, 24));
  pondLowerBowlHaloGeo.rotateX(-Math.PI / 2);
  const pondUpperBowlHaloGeo = regGeo(new THREE.CircleGeometry(0.92, 20));
  pondUpperBowlHaloGeo.rotateX(-Math.PI / 2);

  const createBotanicalWaterEffects = (variant: 'wing' | 'pond'): THREE.Group => {
    const grp = new THREE.Group();
    grp.name = `botanical_water_fx_${variant}`;
    const isWing = variant === 'wing';

    const upperVeil = new THREE.Mesh(
      isWing ? wingUpperVeilGeo : pondUpperVeilGeo,
      waterVeilMaterial
    );
    upperVeil.renderOrder = 1;
    const lowerVeil = new THREE.Mesh(
      isWing ? wingLowerVeilGeo : pondLowerVeilGeo,
      waterVeilMaterial
    );
    lowerVeil.renderOrder = 1;

    const poolHalo = new THREE.Mesh(
      isWing ? wingPoolHaloGeo : pondPoolHaloGeo,
      splashRingMaterial
    );
    poolHalo.position.y = 0.592;
    poolHalo.renderOrder = 1;

    const lowerBowlHalo = new THREE.Mesh(
      isWing ? wingLowerBowlHaloGeo : pondLowerBowlHaloGeo,
      splashRingMaterial
    );
    lowerBowlHalo.position.y = 2.172;
    lowerBowlHalo.renderOrder = 1;

    const upperBowlHalo = new THREE.Mesh(
      isWing ? wingUpperBowlHaloGeo : pondUpperBowlHaloGeo,
      splashRingMaterial
    );
    upperBowlHalo.position.y = 3.412;
    upperBowlHalo.renderOrder = 1;

    grp.add(upperVeil, lowerVeil, poolHalo, lowerBowlHalo, upperBowlHalo);
    return grp;
  };

  // Floor-to-ceiling vertical cascading waterwall curtain shader (meter-scaled via modelMatrix so every height flows identically!)
  const waterCurtainMaterial = regMat(
    new THREE.ShaderMaterial({
      uniforms: {
        uTime,
        uHighlights,
        uFogColor,
        uFogDensity,
      },
      vertexShader: `
        uniform float uTime;
        uniform float uFogDensity;
        varying vec2 vUv;
        varying vec2 vMeters;
        varying float vFogFactor;
        void main() {
          vUv = uv;
          float sx = length(vec3(modelMatrix[0][0], modelMatrix[0][1], modelMatrix[0][2]));
          float sy = length(vec3(modelMatrix[1][0], modelMatrix[1][1], modelMatrix[1][2]));
          vMeters = vec2(position.x * sx, position.y * sy);
          vec3 p = position;
          // Gentle continuous downward ripple heave along the falling sheet (zero at top weir & basin plunge)
          float edgePin = sin(uv.y * 3.14159265) * sin(uv.x * 3.14159265);
          p.z += (sin(vMeters.y * 2.6 + uTime * 8.2 + vMeters.x * 3.1) * 0.018
                + cos(vMeters.x * 5.4 - uTime * 3.6 + vMeters.y * 1.4) * 0.010) * edgePin;
          vec4 mvPos = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mvPos;
          float depth = max(0.35, -mvPos.z);
          vFogFactor = clamp(1.0 - exp(-uFogDensity * uFogDensity * depth * depth), 0.0, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform float uHighlights;
        uniform vec3 uFogColor;
        varying vec2 vUv;
        varying vec2 vMeters;
        varying float vFogFactor;

        float hash21(vec2 p) {
          p = fract(p * vec2(127.1, 311.7));
          p += dot(p, p + 34.53);
          return fract(p.x * p.y);
        }
        float noise2(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
            mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }

        void main() {
          // Physical downward-scrolling water ribbons (+uTime shifts crests strictly downward in -Y)
          float xM = vMeters.x;
          float yM = vMeters.y;
          float nA = noise2(vec2(xM * 2.4, yM * 0.95 + uTime * 3.8));
          float nB = noise2(vec2(xM * 5.2 + 3.7, yM * 1.65 + uTime * 5.6));
          float nC = noise2(vec2(xM * 9.5 + 1.3, yM * 2.85 + uTime * 7.8));
          float rib = 0.5 + 0.5 * sin(xM * 11.5 + sin(yM * 1.6 + uTime * 4.2) * 1.1);
          float sheet = nA * 0.44 + nB * 0.34 + nC * 0.22;
          float streaks = pow(clamp(sheet * 0.72 + rib * 0.28, 0.0, 1.0), 1.35);

          // Frothy white crest right under ceiling weir (vUv.y -> 1) and churning plunge foam at basin (vUv.y -> 0)
          float topWeirFoam = smoothstep(0.90, 0.995, vUv.y);
          float botPlungeFoam = smoothstep(0.16, 0.015, vUv.y);
          float sideFade = smoothstep(0.0, 0.045, vUv.x) * smoothstep(1.0, 0.955, vUv.x);
          float vertMask = smoothstep(0.0, 0.025, vUv.y) * smoothstep(1.0, 0.98, vUv.y);

          // Egyptian Nile turquoise-sapphire water shifting to luminous aerated silver-white foam
          vec3 deepTurquoise = vec3(0.11, 0.44, 0.58);
          vec3 brightAqua = vec3(0.36, 0.78, 0.88);
          vec3 foamWhite = vec3(0.92, 0.98, 1.00);

          float foamMix = clamp(streaks * 0.62 + topWeirFoam * 0.58 + botPlungeFoam * 0.78, 0.0, 1.0);
          vec3 col = mix(deepTurquoise, brightAqua, clamp(streaks * 1.15, 0.0, 1.0));
          col = mix(col, foamWhite, smoothstep(0.35, 0.96, foamMix));
          // Sparkling golden-cyan specular glints catching station temple lamps
          float glint = pow(clamp(nB * nC * 2.1, 0.0, 1.0), 3.0) * uHighlights;
          col += vec3(0.24, 0.34, 0.36) * glint;

          float alpha = clamp((0.34 + 0.38 * streaks + 0.24 * topWeirFoam + 0.32 * botPlungeFoam) * sideFade * vertMask, 0.0, 0.88);
          col = mix(col, uFogColor, vFogFactor);
          gl_FragColor = vec4(col, alpha);
        }
      `,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
    })
  );

  // Horizontal aerated basin foam strip sitting just above catch-basin water where the curtain plunges
  const splashStripMaterial = regMat(
    new THREE.ShaderMaterial({
      uniforms: {
        uTime,
        uHighlights,
        uFogColor,
        uFogDensity,
      },
      vertexShader: `
        uniform float uFogDensity;
        varying vec2 vUv;
        varying float vWidthM;
        varying float vFogFactor;
        void main() {
          vUv = uv;
          float sx = length(vec3(modelMatrix[0][0], modelMatrix[0][1], modelMatrix[0][2]));
          vWidthM = position.x * sx;
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mvPos;
          float depth = max(0.35, -mvPos.z);
          vFogFactor = clamp(1.0 - exp(-uFogDensity * uFogDensity * depth * depth), 0.0, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uTime;
        uniform float uHighlights;
        uniform vec3 uFogColor;
        varying vec2 vUv;
        varying float vWidthM;
        varying float vFogFactor;
        void main() {
          // vUv.y = 0 at back impact line, 1 at front basin edge (after rotateX(-PI/2), +Z maps to vUv.y=0..1)
          float distFromImpact = 1.0 - vUv.y;
          float w1 = 0.5 + 0.5 * sin(distFromImpact * 22.0 - uTime * 6.4 + sin(vWidthM * 4.2) * 0.8);
          float w2 = 0.5 + 0.5 * sin(distFromImpact * 36.0 - uTime * 9.2 - cos(vWidthM * 7.6) * 0.6);
          float ripple = pow(w1 * 0.6 + w2 * 0.4, 1.9);

          float impactBand = exp(-pow((distFromImpact - 0.18) * 5.2, 2.0));
          float sideFade = smoothstep(0.0, 0.08, vUv.x) * smoothstep(1.0, 0.92, vUv.x);
          float depthFade = smoothstep(0.0, 0.08, distFromImpact) * smoothstep(1.0, 0.35, distFromImpact);

          float foam = (impactBand * (0.68 + 0.32 * ripple) + ripple * 0.45 * depthFade) * sideFade;
          float alpha = clamp(foam * 0.68, 0.0, 0.72);
          if (alpha < 0.01) discard;

          vec3 aqua = vec3(0.34, 0.78, 0.86);
          vec3 white = vec3(0.95, 0.99, 1.0);
          vec3 col = mix(aqua, white, clamp(0.45 + foam * 0.6, 0.0, 1.0));
          col += vec3(0.14, 0.18, 0.20) * ripple * uHighlights;
          col = mix(col, uFogColor, vFogFactor);
          gl_FragColor = vec4(col, alpha);
        }
      `,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
    })
  );

  // Shared unit geometries for Blue Line tunnel floor-to-ceiling waterwalls (registered in sharedGeos so block unload never disposes them!)
  const unitWaterCurtainGeo = regGeo(new THREE.PlaneGeometry(1, 1, 8, 16));
  unitWaterCurtainGeo.translate(0, 0.5, 0);
  const unitSplashStripGeo = regGeo(new THREE.PlaneGeometry(1, 1, 6, 2));
  unitSplashStripGeo.rotateX(-Math.PI / 2);

  const presetGeos: Record<FountainParticlePreset, THREE.BufferGeometry> = {
    grand: buildPresetGeometry('grand', regGeo),
    garden: buildPresetGeometry('garden', regGeo),
    garden_column: buildPresetGeometry('garden_column', regGeo),
    vault: buildPresetGeometry('vault', regGeo),
    botanical_wing: buildPresetGeometry('botanical_wing', regGeo),
    botanical_pond: buildPresetGeometry('botanical_pond', regGeo),
    blue_waterwall: buildPresetGeometry('blue_waterwall', regGeo),
  };

  let particleScale = 1.0;
  const drawCounts: Record<FountainParticlePreset, number> = {
    grand: FOUNTAIN_PARTICLE_LIMITS.grand.maxCount,
    garden: FOUNTAIN_PARTICLE_LIMITS.garden.maxCount,
    garden_column: FOUNTAIN_PARTICLE_LIMITS.garden_column.maxCount,
    vault: FOUNTAIN_PARTICLE_LIMITS.vault.maxCount,
    botanical_wing: FOUNTAIN_PARTICLE_LIMITS.botanical_wing.maxCount,
    botanical_pond: FOUNTAIN_PARTICLE_LIMITS.botanical_pond.maxCount,
    blue_waterwall: FOUNTAIN_PARTICLE_LIMITS.blue_waterwall.maxCount,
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
    botanical_wing: drawCounts.botanical_wing,
    botanical_pond: drawCounts.botanical_pond,
    blue_waterwall: drawCounts.blue_waterwall,
  });

  const createFountainPoints = (preset: FountainParticlePreset): THREE.Points => {
    const pts = new THREE.Points(presetGeos[preset], material);
    pts.name = `fountain_particles_${preset}`;
    pts.renderOrder = 2;
    return pts;
  };

  const createBlueWaterwallEffects = (
    width: number,
    height: number,
    basinDepth = 0.48
  ): THREE.Group => {
    const grp = new THREE.Group();
    grp.name = 'blue_waterwall_fx';

    // 1. Primary falling water curtain (local y ∈ [0, height], x ∈ [-width/2, +width/2], facing +Z)
    const curtain = new THREE.Mesh(unitWaterCurtainGeo, waterCurtainMaterial);
    curtain.scale.set(width, height, 1);
    curtain.renderOrder = 1;
    grp.add(curtain);

    // 2. Aerated churning foam strip on the catch-basin water surface (0.016m proud of fountainWater!)
    const splashStrip = new THREE.Mesh(unitSplashStripGeo, splashStripMaterial);
    splashStrip.scale.set(width * 0.98, 1, basinDepth);
    splashStrip.position.set(0, 0.016, basinDepth * 0.42);
    splashStrip.renderOrder = 1;
    grp.add(splashStrip);

    // 3. Ballistic mist & bouncing splash droplets along the plunge line (scale.y = 1 keeps exact gravity!)
    const splashPts = createFountainPoints('blue_waterwall');
    splashPts.scale.set(width, 1, 1);
    splashPts.position.set(0, 0.02, 0.04);
    grp.add(splashPts);

    return grp;
  };

  const update = (
    elapsed: number,
    pointScale: number,
    camPos: THREE.Vector3,
    fogColor: THREE.Color,
    fogDensity: number,
    highlightsEnabled: boolean
  ): void => {
    uTime.value = elapsed;
    material.uniforms.uPointScale.value = Math.max(1.0, pointScale);
    material.uniforms.uCameraPos.value.copy(camPos);
    uFogColor.value.copy(fogColor);
    uFogDensity.value = fogDensity;
    uHighlights.value = highlightsEnabled ? 1.0 : 0.0;
  };

  return {
    material,
    createFountainPoints,
    createBotanicalWaterEffects,
    createBlueWaterwallEffects,
    setParticleScale,
    getParticleScale,
    getDrawCounts,
    update,
  };
}

