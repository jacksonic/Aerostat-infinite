import * as THREE from 'three';
import {
  CityBlockRecord,
  CollisionBox,
  LightAnchor,
} from '../../types/world';
import { StaticShadowCaster, buildStaticOccluderRecord } from '../shadowVolumes';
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
  buildInstancedMeshFromMatrices,
  localRotatedBoxToWorldOBB,
  localRotatedToWorldXZ,
  pushLightAnchor,
} from './shared';
import { StreetPropsGenerator } from './streetProps';

/**
 * Red Line Surface Ramp (-29, -29) and 3-block Surface Switching Yard (-30..-32, -30..-32).
 *
 * Aligned along the 45° NW–SE diagonal Red Line axis (DIAG_ROT_Y = -Math.PI / 4):
 *   +u points SE toward Union Station (underground at DIAG_FLOOR_Y = -16.0)
 *   -u points NW into the surface switching yard (ground level y = 0.0)
 */

const _yardDummy = new THREE.Object3D();
export const RED_YARD_TRACK_VS = [-12.0, -6.0, 0.0, 6.0, 12.0] as const;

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
    if (Math.abs(v) <= 9.6) {
      const t = THREE.MathUtils.clamp((u + DIAG_HALF_SPAN_U) / (DIAG_HALF_SPAN_U * 2), 0, 1);
      return THREE.MathUtils.lerp(0.0, DIAG_FLOOR_Y, t);
    }
    return 0.0;
  }

  // Elevated inspection walkways on (-31, -31)
  if (bx === RED_YARD_RAMP_B - 2 && Math.abs(u) <= 22.0) {
    for (const pv of [-9.0, -3.0, 3.0, 9.0]) {
      if (Math.abs(v - pv) <= 0.72) return 0.95;
    }
  }
  return 0.0;
}

export function isRedYardRampOpenAirAt(x: number, y: number, z: number): boolean {
  const bx = Math.round(x / GRID_STEP);
  const bz = Math.round(z / GRID_STEP);
  if (bx !== RED_YARD_RAMP_B || bz !== RED_YARD_RAMP_B) return false;
  const dx = x - bx * GRID_STEP;
  const dz = z - bz * GRID_STEP;
  const u = (dx + dz) * Math.SQRT1_2;
  const v = (-dx + dz) * Math.SQRT1_2;
  return Math.abs(v) <= 10.5 && u <= 44.0 && y >= DIAG_FLOOR_Y - 1.5;
}

export function createRedLineYardGenerator(
  ctx: CityBuilderContext,
  _streetProps: StreetPropsGenerator
) {
  const {
    mats,
    isSoftwareGl,
    regGeo,
    regMat,
    pushStaticBoxCaster,
    finalizeBlockShadowMesh,
  } = ctx;

  const ballastMat = regMat(new THREE.MeshStandardMaterial({ color: 0x47433d, roughness: 0.96 }));
  const yardGroundMat = regMat(new THREE.MeshStandardMaterial({ color: 0x4a5b3b, roughness: 0.95 }));
  const redCarMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0x912523, roughness: 0.44, metalness: 0.34 })
  );
  const silverStripeMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0xbcc4cc, roughness: 0.35, metalness: 0.7 })
  );
  const steelMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0x2c343d, roughness: 0.48, metalness: 0.68 })
  );
  const sigGreenMat = regMat(new THREE.MeshBasicMaterial({ color: 0x4aff78 }));
  const sigRedMat = regMat(new THREE.MeshBasicMaterial({ color: 0xff3b30 }));
  const sigAmberMat = regMat(new THREE.MeshBasicMaterial({ color: 0xffbe3b }));
  const railMat = mats.streetcarRailSteel;

  const tieGeo = regGeo(new THREE.BoxGeometry(0.24, 0.12, 2.35));
  const groundPlaneGeo = regGeo(new THREE.PlaneGeometry(GRID_STEP, GRID_STEP));
  groundPlaneGeo.rotateX(-Math.PI / 2);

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
      castShadow = false,
      rotY = 0,
      rotZ = 0
    ) => {
      const geo = regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(uLen, h, vW), uLen, h, vW, uvScale));
      const m = new THREE.Mesh(geo, mat);
      m.position.set(u, y, v);
      m.rotation.set(0, rotY, rotZ);
      m.receiveShadow = true;
      diagGroup.add(m);
      if (castShadow) {
        const [wx, wz] = localRotatedToWorldXZ(u, v, cx, cz, DIAG_ROT_Y);
        pushStaticBoxCaster(
          staticCasters,
          cx,
          cz,
          0,
          wx - cx,
          y,
          wz - cz,
          uLen,
          h,
          vW,
          0,
          DIAG_ROT_Y + rotY,
          rotZ
        );
      }
      return m;
    };

    const pushDiagCollider = (
      u: number,
      v: number,
      halfU: number,
      halfV: number,
      maxY: number,
      minY = -0.5
    ) => {
      colliders.push(localRotatedBoxToWorldOBB(cx, cz, DIAG_ROT_Y, u, v, halfU, halfV, maxY, minY));
    };

    const pushDiagLight = (
      u: number,
      y: number,
      v: number,
      color: number,
      intensity: number,
      dist: number
    ) => {
      const [wx, wz] = localRotatedToWorldXZ(u, v, cx, cz, DIAG_ROT_Y);
      pushLightAnchor(
        lightAnchors,
        cx,
        cz,
        0,
        wx - cx,
        y,
        wz - cz,
        color,
        intensity,
        dist,
        1.4,
        rng() * Math.PI * 2,
        false
      );
    };

    const tieMatrices: THREE.Matrix4[] = [];
    const pushTie = (u: number, y: number, v: number, pitch = 0, yaw = 0) => {
      _yardDummy.position.set(u, y, v);
      _yardDummy.rotation.set(0, yaw, pitch);
      _yardDummy.scale.set(1, 1, 1);
      _yardDummy.updateMatrix();
      tieMatrices.push(_yardDummy.matrix.clone());
    };

    // Helper: detailed 1930s Art Deco crimson Red Line subway car parked on yard track
    const addParkedRedCar = (uCenter: number, vTrack: number, baseY = 0.22, lit = true) => {
      const carLen = 14.4;
      // Underframe & dual bogies with steel wheels
      addDiagBox(carLen - 0.6, 0.36, 2.55, uCenter, baseY + 0.56, vTrack, steelMat, 6, false);
      for (const bOff of [-4.2, 4.2]) {
        addDiagBox(2.2, 0.44, 1.95, uCenter + bOff, baseY + 0.32, vTrack, mats.rustedIron, 4, false);
      }
      // Crimson Art Deco body + brushed silver belt stripe + curved clerestory roof
      addDiagBox(carLen, 2.52, 2.86, uCenter, baseY + 1.96, vTrack, redCarMat, 8, true);
      addDiagBox(carLen + 0.04, 0.22, 2.9, uCenter, baseY + 1.56, vTrack, silverStripeMat, 8, false);
      addDiagBox(carLen - 0.3, 0.32, 2.66, uCenter, baseY + 3.32, vTrack, steelMat, 8, false);
      addDiagBox(carLen - 1.8, 0.24, 1.55, uCenter, baseY + 3.56, vTrack, mats.sootConcrete, 8, false);
      // Warm lit side passenger windows & cab headlights
      for (const wOff of [-4.8, -2.4, 0, 2.4, 4.8]) {
        addDiagBox(1.5, 0.92, 2.9, uCenter + wOff, baseY + 2.32, vTrack, lit ? mats.windowWarmLit : mats.windowDark, 4, false);
      }
      addDiagBox(carLen + 0.08, 0.34, 0.42, uCenter, baseY + 1.24, vTrack, sigAmberMat, 2, false);
      pushDiagCollider(uCenter, vTrack, carLen * 0.5, 1.5, baseY + 3.7, baseY);
    };

    // Surrounding countryside ground apron (omitted over ramp trench on bx === RED_YARD_RAMP_B)
    if (bx !== RED_YARD_RAMP_B) {
      const ground = new THREE.Mesh(groundPlaneGeo, yardGroundMat);
      ground.receiveShadow = true;
      surfaceGroup.add(ground);
    } else {
      // Side embankments flanking the open-cut diagonal trench
      addDiagBox(102.0, 0.3, 36.0, 0, -0.15, -28.0, yardGroundMat, 20, false);
      addDiagBox(102.0, 0.3, 36.0, 0, -0.15, 28.0, yardGroundMat, 20, false);
    }

    if (bx === RED_YARD_RAMP_B) {
      // OPEN-CUT CONCRETE SURFACE RAMP (-29, -29): y = 0.0 at NW (u = -49.5) down to y = -16.0 at SE (u = +49.5)
      const segs = 14;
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

        // Sloped concrete & ballast trackbed
        addDiagBox(len + 0.14, 0.38, 19.6, um, ym - 0.19, 0, ballastMat, 12, false, 0, pitch);
        for (const tv of [-DIAG_TRACK_V, DIAG_TRACK_V]) {
          // Running rails + yellow-capped live third rail
          addDiagBox(len + 0.12, 0.14, 0.1, um, ym + 0.08, tv - 0.72, railMat, 8, false, 0, pitch);
          addDiagBox(len + 0.12, 0.14, 0.1, um, ym + 0.08, tv + 0.72, railMat, 8, false, 0, pitch);
          addDiagBox(len + 0.1, 0.18, 0.16, um, ym + 0.14, tv + (tv < 0 ? 1.22 : -1.22), mats.subwaySafetyYellow, 8, false, 0, pitch);
          // Sleepers along ramp
          for (let s = 0; s < 5; s++) {
            const frac = (s + 0.5) / 5;
            pushTie(THREE.MathUtils.lerp(ua, ub, frac), THREE.MathUtils.lerp(ya, yb, frac) + 0.01, tv, pitch);
          }
        }

        // Stepped concrete retaining walls & surface safety railings along both edges of the cut
        const wallH = Math.max(0.9, 0.4 - Math.min(ya, yb));
        for (const sgn of [-1, 1] as const) {
          addDiagBox(segU + 0.14, wallH, 0.72, um, 0.4 - wallH * 0.5, sgn * 10.0, mats.sootConcrete, 10, false);
          addDiagBox(segU + 0.14, 0.22, 0.96, um, 0.45, sgn * 10.0, mats.limestone, 10, false);
          addDiagBox(segU + 0.14, 0.1, 0.1, um, 1.38, sgn * 10.0, steelMat, 6, false);
          addDiagBox(0.12, 0.9, 0.12, ua, 0.94, sgn * 10.0, steelMat, 4, false);
        }

        // Overhead riveted steel trench cross-struts where cut is deep
        if (i >= 4 && i % 2 === 0) {
          addDiagBox(0.55, 0.65, 20.6, um, 0.15, 0, steelMat, 8, true);
        }
      }

      // Monumental Concrete Tunnel Portal Headwall at SE end (u = +45)
      addDiagBox(2.4, 8.2, 22.8, 45.2, DIAG_FLOOR_Y + 8.6, 0, mats.sootConcrete, 12, true);
      addDiagBox(2.7, 0.55, 23.4, 45.2, DIAG_FLOOR_Y + 12.8, 0, mats.limestone, 12, false);
      // Portal warning lamps
      addDiagBox(0.32, 0.42, 0.32, 43.9, DIAG_FLOOR_Y + 5.8, -DIAG_TRACK_V, sigGreenMat, 2, false);
      addDiagBox(0.32, 0.42, 0.32, 43.9, DIAG_FLOOR_Y + 5.8, DIAG_TRACK_V, sigAmberMat, 2, false);
      pushDiagLight(41.0, DIAG_FLOOR_Y + 5.4, 0, 0xffd184, 14, 28);
      pushDiagLight(-12.0, 4.5, -10.5, 0xffd184, 12, 26);

      // Retaining wall rim colliders
      pushDiagCollider(0, -10.1, DIAG_HALF_SPAN_U, 0.45, 2.0, -1.0);
      pushDiagCollider(0, 10.1, DIAG_HALF_SPAN_U, 0.45, 2.0, -1.0);
    } else {
      // SURFACE SWITCHING YARD (-30, -31, -32)
      const isThroat = bx === RED_YARD_RAMP_B - 1; // -30
      const isStorage = bx === RED_YARD_RAMP_B - 2; // -31
      const isEndShop = bx === RED_YARD_MIN_B; // -32

      const yardHalfU = isEndShop ? 34.0 : 49.48;
      const yardCenterU = isEndShop ? 15.6 : 0.0;
      const yardSpanU = yardHalfU * 2;
      // Wide crushed-stone yard ballast apron (strictly bounded within diagonal block seam!)
      addDiagBox(yardSpanU, 0.14, 32.0, yardCenterU, 0.07, 0, ballastMat, 16, false);

      // Parallel storage tracks (5 tracks on -31 & -32; fanning switch leads on -30)
      const trackMinU = isEndShop ? -26.0 : -49.6;
      const trackMaxU = isThroat ? 18.0 : 49.6;
      const trackLen = trackMaxU - trackMinU;
      const trackMidU = (trackMinU + trackMaxU) * 0.5;

      for (const v of RED_YARD_TRACK_VS) {
        addDiagBox(trackLen, 0.14, 0.1, trackMidU, 0.19, v - 0.72, railMat, 10, false);
        addDiagBox(trackLen, 0.14, 0.1, trackMidU, 0.19, v + 0.72, railMat, 10, false);
        addDiagBox(trackLen, 0.15, 0.14, trackMidU, 0.22, v + 1.2, mats.subwaySafetyYellow, 10, false);
        for (let tu = trackMinU + 0.6; tu <= trackMaxU - 0.6; tu += 1.45) {
          pushTie(tu, 0.14, v);
        }
      }

      if (isThroat) {
        // Mainline approach rails from ramp (u in [18, +49.6]) at v = ±6.0
        for (const tv of [-DIAG_TRACK_V, DIAG_TRACK_V]) {
          addDiagBox(32.0, 0.14, 0.1, 33.8, 0.19, tv - 0.72, railMat, 10, false);
          addDiagBox(32.0, 0.14, 0.1, 33.8, 0.19, tv + 0.72, railMat, 10, false);
          for (let tu = 18.5; tu <= 49.0; tu += 1.45) {
            pushTie(tu, 0.14, tv);
          }
        }
        // Diagonal turnout ladder switch leads fanning v = ±6.0 -> v = -12, 0, +12
        const switchLeads: Array<[number, number, number, number]> = [
          [42.0, -6.0, 14.0, -12.0],
          [38.0, -6.0, 10.0, 0.0],
          [38.0, 6.0, 10.0, 0.0],
          [42.0, 6.0, 14.0, 12.0],
        ];
        for (const [u0, v0, u1, v1] of switchLeads) {
          const du = u1 - u0;
          const dv = v1 - v0;
          const sLen = Math.hypot(du, dv);
          const sYaw = Math.atan2(-dv, du);
          const um = (u0 + u1) * 0.5;
          const vm = (v0 + v1) * 0.5;
          const nx = -dv / sLen;
          const nz = du / sLen;
          addDiagBox(sLen, 0.14, 0.1, um + nx * 0.72, 0.19, vm + nz * 0.72, railMat, 8, false, sYaw);
          addDiagBox(sLen, 0.14, 0.1, um - nx * 0.72, 0.19, vm - nz * 0.72, railMat, 8, false, sYaw);
          // Manual switch throw stand beside turnout frog
          addDiagBox(0.32, 0.95, 0.32, u0 - 3.0, 0.56, v0 + Math.sign(v1 - v0) * 1.9, steelMat, 2, false);
          addDiagBox(0.12, 0.34, 0.34, u0 - 3.0, 1.05, v0 + Math.sign(v1 - v0) * 1.9, sigAmberMat, 2, false);
        }

        // Riveted Steel Overhead Signal Gantry spanning the throat at u = 16.0
        addDiagBox(0.75, 6.8, 0.75, 16.0, 3.4, -15.6, steelMat, 6, true);
        addDiagBox(0.75, 6.8, 0.75, 16.0, 3.4, 15.6, steelMat, 6, true);
        addDiagBox(0.85, 0.85, 32.2, 16.0, 6.65, 0, steelMat, 12, true);
        for (let i = 0; i < RED_YARD_TRACK_VS.length; i++) {
          const sv = RED_YARD_TRACK_VS[i];
          addDiagBox(0.45, 1.25, 0.52, 16.45, 5.75, sv, steelMat, 4, false);
          addDiagBox(0.5, 0.28, 0.28, 16.48, 6.02, sv, i % 2 === 0 ? sigGreenMat : sigRedMat, 2, false);
          addDiagBox(0.5, 0.24, 0.24, 16.48, 5.56, sv, sigAmberMat, 2, false);
        }
        pushDiagLight(16.0, 6.2, 0, 0xffd284, 16, 36);

        // Brick & Glass Yardmaster Control Tower overlooking the switch throat (v = -18.5, u = 22.0)
        const twU = 22.0;
        const twV = -18.5;
        addDiagBox(6.8, 4.6, 5.4, twU, 2.3, twV, mats.darkBrick, 8, true);
        addDiagBox(7.2, 0.28, 5.8, twU, 4.72, twV, mats.limestone, 8, false);
        addDiagBox(6.4, 2.5, 5.0, twU, 6.05, twV, mats.windowWarmLit, 8, false);
        addDiagBox(6.6, 0.22, 5.2, twU, 5.05, twV, steelMat, 8, false);
        addDiagBox(7.6, 0.36, 6.2, twU, 7.45, twV, mats.verdigrisCopper, 8, true);
        pushDiagCollider(twU, twV, 3.6, 2.9, 7.6, 0);
        pushDiagLight(twU, 6.1, twV + 3.4, 0xffd07a, 14, 28);
      }

      if (isStorage) {
        // Elevated timber inspection catwalks between tracks + yard floodlight towers
        for (const pv of [-9.0, -3.0, 3.0, 9.0]) {
          addDiagBox(44.0, 0.16, 1.38, 0, 0.88, pv, mats.weatheredWood, 12, false);
          for (let pu = -20.0; pu <= 20.0; pu += 8.0) {
            addDiagBox(0.24, 0.86, 1.24, pu, 0.44, pv, steelMat, 4, false);
          }
        }
        // Floodlight towers flanking storage yard
        for (const fv of [-16.8, 16.8]) {
          addDiagBox(0.48, 11.5, 0.48, 0, 5.75, fv, steelMat, 8, true);
          addDiagBox(0.6, 0.65, 2.4, 0, 11.5, fv, mats.windowWarmLit, 4, false);
          pushDiagLight(0, 11.2, fv * 0.85, 0xffe2a8, 18, 42);
        }
        // Parked multi-car Red Line subway consists staged on yard tracks
        addParkedRedCar(-12.0, -12.0, 0.22, true);
        addParkedRedCar(4.0, -12.0, 0.22, true);
        addParkedRedCar(-6.0, 0.0, 0.22, false);
        addParkedRedCar(10.0, 0.0, 0.22, false);
        addParkedRedCar(-14.0, 12.0, 0.22, true);
        addParkedRedCar(2.0, 12.0, 0.22, true);
      }

      if (isEndShop) {
        // Heavy Steel & Timber End-of-Track Buffer Stops with glowing red lanterns at u = -25.5
        for (const v of RED_YARD_TRACK_VS) {
          addDiagBox(1.1, 1.25, 2.25, -25.5, 0.72, v, steelMat, 4, true);
          addDiagBox(0.32, 0.42, 2.4, -24.9, 1.02, v, mats.weatheredWood, 4, false);
          addDiagBox(0.26, 0.26, 0.26, -24.8, 1.48, v, sigRedMat, 2, false);
          pushDiagCollider(-25.5, v, 0.8, 1.2, 1.6, 0);
        }

        // Brick & Steel Red Line Carhouse Repair Workshop straddling tracks v = -12 and v = -6 (u in [-22, +14])
        const shopMidU = -4.0;
        const shopLen = 36.0;
        const shopMidV = -9.0;
        const shopW = 14.4;
        const shopH = 7.4;
        // Closed NW back wall & side brick walls with industrial lit windows
        addDiagBox(0.85, shopH, shopW, shopMidU - shopLen * 0.5, shopH * 0.5, shopMidV, mats.darkBrick, 10, true);
        addDiagBox(shopLen, shopH, 0.75, shopMidU, shopH * 0.5, shopMidV - shopW * 0.5, mats.darkBrick, 12, true);
        addDiagBox(shopLen, shopH, 0.75, shopMidU, shopH * 0.5, shopMidV + shopW * 0.5, mats.darkBrick, 12, true);
        // Flat industrial roof + clerestory skylight monitor
        addDiagBox(shopLen + 0.6, 0.45, shopW + 0.8, shopMidU, shopH + 0.2, shopMidV, mats.tarPaperRoof, 14, true);
        addDiagBox(shopLen - 4.0, 1.35, 5.2, shopMidU, shopH + 1.0, shopMidV, mats.windowWarmLit, 10, false);
        addDiagBox(shopLen - 3.6, 0.3, 5.6, shopMidU, shopH + 1.75, shopMidV, steelMat, 10, false);
        // Open SE doorway lintel over tracks v = -12 and v = -6 (leaving tall 4.8m bays open!)
        addDiagBox(0.85, 2.5, shopW, shopMidU + shopLen * 0.5, shopH - 1.25, shopMidV, mats.darkBrick, 10, true);
        addDiagBox(0.95, 4.9, 1.2, shopMidU + shopLen * 0.5, 2.45, shopMidV, mats.darkBrick, 6, true);
        // Side industrial window bays
        for (let wu = -16.0; wu <= 8.0; wu += 8.0) {
          addDiagBox(4.2, 2.6, 0.86, wu, 4.1, shopMidV - shopW * 0.5, mats.windowWarmLit, 6, false);
          addDiagBox(4.2, 2.6, 0.86, wu, 4.1, shopMidV + shopW * 0.5, mats.windowWarmLit, 6, false);
        }
        // Service car inside workshop + spare bogie & parts crates outside doorway
        addParkedRedCar(-6.0, -12.0, 0.22, true);
        addParkedRedCar(4.0, -6.0, 0.22, true);
        addDiagBox(2.2, 0.55, 1.9, 20.0, 0.42, -12.0, mats.rustedIron, 4, false);
        addDiagBox(1.4, 1.1, 1.4, 21.0, 0.65, -2.5, mats.crateWood, 4, false);
        addDiagBox(1.2, 0.9, 1.2, 22.8, 0.55, -2.2, mats.crateWood, 4, false);
        pushDiagLight(shopMidU + 8.0, 6.2, shopMidV, 0xffd280, 16, 32);

        // Workshop wall colliders (leaving the open track bays clear!)
        pushDiagCollider(shopMidU - shopLen * 0.5, shopMidV, 0.5, shopW * 0.5, shopH, 0);
        pushDiagCollider(shopMidU, shopMidV - shopW * 0.5, shopLen * 0.5, 0.45, shopH, 0);
        pushDiagCollider(shopMidU, shopMidV + shopW * 0.5, shopLen * 0.5, 0.45, shopH, 0);
      }

      // Yard perimeter steel fence along outer edges
      for (const fv of [-16.2, 16.2]) {
        if (isThroat && fv < 0) continue;
        addDiagBox(yardSpanU - 4.0, 0.1, 0.1, yardCenterU, 1.85, fv, steelMat, 12, false);
        addDiagBox(yardSpanU - 4.0, 0.1, 0.1, yardCenterU, 0.95, fv, steelMat, 12, false);
        for (let pu = yardCenterU - yardHalfU + 3.0; pu <= yardCenterU + yardHalfU - 3.0; pu += 6.0) {
          addDiagBox(0.14, 2.0, 0.14, pu, 1.0, fv, steelMat, 4, false);
        }
      }
    }

    const bakedParts = bakeGroupToParts(diagGroup, (g) => g);
    for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();
    const bakedGroup = new THREE.Group();
    for (let i = 0; i < bakedParts.length; i++) {
      const mesh = new THREE.Mesh(bakedParts[i].geo, bakedParts[i].mat);
      mesh.castShadow = !isSoftwareGl;
      mesh.receiveShadow = true;
      bakedGroup.add(mesh);
    }
    surfaceGroup.add(bakedGroup);

    if (tieMatrices.length > 0) {
      const tieInst = buildInstancedMeshFromMatrices(tieGeo, mats.weatheredWood, tieMatrices);
      tieInst.rotation.y = DIAG_ROT_Y;
      surfaceGroup.add(tieInst);
    }

    const { mesh: shadowVolumeMesh, bounds: shadowVolumeBounds } =
      finalizeBlockShadowMesh(staticCasters);
    const surfaceOccluders = staticCasters.map(buildStaticOccluderRecord);

    const boundingBox = new THREE.Box3(
      new THREE.Vector3(cx - 46, bx === RED_YARD_RAMP_B ? -20 : -2, cz - 46),
      new THREE.Vector3(cx + 46, 18, cz + 46)
    );

    return {
      key,
      bx,
      bz,
      kind: 'red_yard',
      name: bx === RED_YARD_RAMP_B ? 'Red Line Surface Ramp' : 'Red Line Switching Yard',
      group: blockGroup,
      surfaceGroup,
      boundingBox,
      colliders,
      skyObstacles,
      artifacts: [],
      hasDiagonalTunnel: bx === RED_YARD_RAMP_B,
      shadowVolumeMesh,
      shadowVolumeBounds,
      surfaceOccluders,
      lightAnchors,
    };
  }

  return {
    buildRedLineYardBlock,
  };
}
