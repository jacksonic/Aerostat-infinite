import * as THREE from 'three';
import {
  CityBlockRecord,
  CollisionBox,
  LightAnchor,
} from '../../types/world';
import { StaticShadowCaster } from '../shadowVolumes';
import {
  CityBuilderContext,
  DIAG_FLOOR_Y,
  DIAG_HALF_SPAN_U,
  DIAG_ROT_Y,
  DIAG_TRACK_V,
  GRID_STEP,
  RED_YARD_MIN_B,
  RED_YARD_RAMP_B,
  applyBoxWorldUVs,
  bakeGroupToParts,
  pushLightAnchor,
} from './shared';
import { StreetPropsGenerator } from './streetProps';

/**
 * Red Line Surface Ramp (-29, -29) and Surface Switching Yard (-30..-32).
 *
 * Aligned along the 45° NW-SE diagonal Red Line axis (DIAG_ROT_Y = -PI/4):
 *   +u points SE toward Union Station (underground at y = -16.0)
 *   -u points NW into the surface switching yard (ground level y = 0.0)
 */

export function getRedYardGroundHeightAt(x: number, z: number): number | null {
  const bx = Math.round(x / GRID_STEP);
  const bz = Math.round(z / GRID_STEP);
  if (bx !== bz || bx > RED_YARD_RAMP_B || bx < RED_YARD_MIN_B) return null;

  const cx = bx * GRID_STEP;
  const cz = bz * GRID_STEP;
  const dx = x - cx;
  const dz = z - cz;
  const u = (dx + dz) * Math.SQRT1_2;
  const v = (-dx + dz) * Math.SQRT1_2;

  if (bx === RED_YARD_RAMP_B) {
    // Open-cut concrete ramp from y = 0.0 at u = -49.5 (NW) down to y = -16.0 at u = +49.5 (SE)
    if (Math.abs(v) <= 9.5) {
      const t = THREE.MathUtils.clamp((u + DIAG_HALF_SPAN_U) / (DIAG_HALF_SPAN_U * 2), 0, 1);
      return THREE.MathUtils.lerp(0.0, DIAG_FLOOR_Y, t);
    }
    return 0.0;
  }

  return 0.0;
}

export function createRedLineYardGenerator(
  ctx: CityBuilderContext,
  _streetProps: StreetPropsGenerator
) {
  const { mats, isSoftwareGl, regMat, pushStaticBoxCaster, finalizeBlockShadowMesh } = ctx;

  const ballastMat = regMat(new THREE.MeshStandardMaterial({ color: 0x45423d, roughness: 0.96 }));
  const yardGroundMat = regMat(new THREE.MeshStandardMaterial({ color: 0x3b4435, roughness: 0.95 }));
  const redCarMat = regMat(new THREE.MeshStandardMaterial({ color: 0x8f2422, roughness: 0.45, metalness: 0.35 }));
  const steelMat = regMat(new THREE.MeshStandardMaterial({ color: 0x2c343d, roughness: 0.48, metalness: 0.68 }));
  const railMat = mats.streetcarRailSteel;

  function buildRedLineYardBlock(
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

    const colliders: CollisionBox[] = [];
    const skyObstacles: CollisionBox[] = [];
    const staticCasters: StaticShadowCaster[] = [];
    const lightAnchors: LightAnchor[] = [];

    const diagGroup = new THREE.Group();
    diagGroup.rotation.y = DIAG_ROT_Y;
    const tmpGeos: THREE.BufferGeometry[] = [];
    const regTmp = <T extends THREE.BufferGeometry>(g: T): T => {
      tmpGeos.push(g);
      return g;
    };

    const addDiagBox = (
      uLen: number,
      h: number,
      vW: number,
      u: number,
      y: number,
      v: number,
      mat: THREE.Material,
      uvScale = 10,
      castShadow = false
    ) => {
      const geo = regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(uLen, h, vW), uLen, h, vW, uvScale));
      const m = new THREE.Mesh(geo, mat);
      m.position.set(u, y, v);
      m.receiveShadow = true;
      diagGroup.add(m);
      if (castShadow) {
        pushStaticBoxCaster(staticCasters, cx, cz, 0, (u - v) * Math.SQRT1_2, y, (u + v) * Math.SQRT1_2, uLen, h, vW, 0, DIAG_ROT_Y, 0);
      }
      return m;
    };

    // Surrounding natural ground apron
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(GRID_STEP, GRID_STEP), yardGroundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    surfaceGroup.add(ground);

    if (bx === RED_YARD_RAMP_B) {
      // Open-cut concrete ramp from y = 0.0 (u = -49.5 NW) to y = -16.0 (u = +49.5 SE)
      const segs = 12;
      const span = DIAG_HALF_SPAN_U * 2;
      const segU = span / segs;
      for (let i = 0; i < segs; i++) {
        const ua = -DIAG_HALF_SPAN_U + i * segU;
        const ub = ua + segU;
        const um = (ua + ub) * 0.5;
        const ya = THREE.MathUtils.lerp(0, DIAG_FLOOR_Y, i / segs);
        const yb = THREE.MathUtils.lerp(0, DIAG_FLOOR_Y, (i + 1) / segs);
        const ym = (ya + yb) * 0.5;
        const pitch = Math.atan2(yb - ya, segU);
        const len = Math.hypot(segU, yb - ya);
        const deck = new THREE.Mesh(
          regTmp(new THREE.BoxGeometry(len + 0.1, 0.35, 19.0)),
          ballastMat
        );
        deck.position.set(um, ym - 0.18, 0);
        deck.rotation.z = pitch;
        diagGroup.add(deck);
        for (const vOff of [-DIAG_TRACK_V - 0.72, -DIAG_TRACK_V + 0.72, DIAG_TRACK_V - 0.72, DIAG_TRACK_V + 0.72]) {
          const r = new THREE.Mesh(regTmp(new THREE.BoxGeometry(len + 0.1, 0.14, 0.10)), railMat);
          r.position.set(um, ym + 0.08, vOff);
          r.rotation.z = pitch;
          diagGroup.add(r);
        }
        // Concrete retaining side walls up to y = 0.3
        const wallH = Math.max(0.6, 0.3 - Math.min(ya, yb));
        for (const sgn of [-1, 1] as const) {
          addDiagBox(segU + 0.1, wallH, 0.6, um, 0.3 - wallH * 0.5, sgn * 9.8, mats.sootConcrete, 10, false);
          addDiagBox(segU + 0.1, 0.9, 0.14, um, 0.75, sgn * 9.8, steelMat, 6, false);
        }
      }
      // Tunnel portal headwall arch at SE end (u = +45)
      addDiagBox(1.8, 7.5, 22.0, 44.0, DIAG_FLOOR_Y + 7.5, 0, mats.sootConcrete, 12, true);
    } else {
      // Surface switching yard (-30, -31, -32) with 4 parallel diagonal storage tracks
      const yardLen = 96.0;
      addDiagBox(yardLen, 0.12, 26.0, 0, 0.06, 0, ballastMat, 14, false);
      for (const v of [-9.0, -3.0, 3.0, 9.0]) {
        addDiagBox(yardLen, 0.14, 0.10, 0, 0.18, v - 0.72, railMat, 10, false);
        addDiagBox(yardLen, 0.14, 0.10, 0, 0.18, v + 0.72, railMat, 10, false);
        if (bx === RED_YARD_MIN_B) {
          // Buffer stops at NW end
          addDiagBox(0.9, 1.15, 2.2, -32.0, 0.70, v, steelMat, 4, true);
        }
      }
      // Crossover ladder tracks & switching tower on (-30, -30)
      if (bx === -30) {
        addDiagBox(36.0, 0.12, 0.12, 0, 0.19, 0, railMat, 8, false);
        // Brick Switching Tower beside the yard
        addDiagBox(6.8, 9.5, 6.2, 6.0, 4.75, -17.5, mats.darkBrick, 10, true);
        addDiagBox(7.4, 0.45, 6.8, 6.0, 9.6, -17.5, mats.limestone, 8, false);
        addDiagBox(6.2, 2.2, 5.6, 6.0, 7.6, -17.5, mats.windowWarmLit, 6, false);
      }
      // Open-front Car Service Shed on (-31, -31)
      if (bx === -31) {
        addDiagBox(28.0, 6.4, 0.55, 0, 3.2, -13.2, mats.darkBrick, 12, true);
        addDiagBox(28.0, 6.4, 0.55, 0, 3.2, 13.2, mats.darkBrick, 12, true);
        addDiagBox(28.8, 0.6, 27.4, 0, 6.6, 0, steelMat, 14, true);
      }
      // Static parked crimson Red Line subway cars on outer storage tracks
      if (bx === -31 || bx === -32) {
        for (const v of [-9.0, 9.0]) {
          addDiagBox(24.0, 2.9, 2.75, bx === -31 ? -8 : 4, 1.95, v, redCarMat, 10, true);
          addDiagBox(24.2, 0.32, 2.82, bx === -31 ? -8 : 4, 3.52, v, steelMat, 8, false);
        }
      }
      // Yard floodlight masts
      for (const u of [-24, 24]) {
        addDiagBox(0.32, 11.5, 0.32, u, 5.75, 14.5, steelMat, 4, true);
        pushLightAnchor(
          lightAnchors,
          cx,
          cz,
          0,
          (u - 14.5) * Math.SQRT1_2,
          11.2,
          (u + 14.5) * Math.SQRT1_2,
          0xffe2b0,
          24,
          38,
          1.4,
          rng() * Math.PI * 2,
          false
        );
      }
    }

    const bakedParts = bakeGroupToParts(diagGroup, (g) => g);
    for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();
    for (let i = 0; i < bakedParts.length; i++) {
      const part = bakedParts[i];
      const mesh = new THREE.Mesh(part.geo, part.mat);
      mesh.receiveShadow = part.receiveShadow;
      mesh.castShadow = !isSoftwareGl;
      surfaceGroup.add(mesh);
    }

    const { mesh: shadowVolumeMesh, bounds: shadowVolumeBounds } =
      finalizeBlockShadowMesh(staticCasters);

    const boundingBox = new THREE.Box3(
      new THREE.Vector3(cx - 46, -20, cz - 46),
      new THREE.Vector3(cx + 46, 16, cz + 46)
    );

    return {
      key,
      bx,
      bz,
      kind: 'red_yard',
      name:
        bx === RED_YARD_RAMP_B
          ? 'Red Line Surface Ramp'
          : 'Red Line Surface Switching Yard',
      group: blockGroup,
      surfaceGroup,
      boundingBox,
      colliders,
      skyObstacles,
      artifacts: [],
      lightAnchors,
      shadowVolumeMesh,
      shadowVolumeBounds,
    };
  }

  return { buildRedLineYardBlock };
}
