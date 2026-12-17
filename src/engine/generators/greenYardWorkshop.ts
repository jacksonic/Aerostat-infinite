import * as THREE from 'three';
import { CollisionBox, LightAnchor } from '../../types/world';
import { MaterialLibrary } from '../materials';
import { StaticShadowCaster } from '../shadowVolumes';
import { CityBuilderContext, applyBoxWorldUVs, bakeGroupToParts, pushLightAnchor } from './shared';
import {
  GREEN_YARD_SHOP_APRON_MAX_Z,
  GREEN_YARD_SHOP_APRON_MIN_Z,
  GREEN_YARD_SHOP_FLOOR_Y,
  GREEN_YARD_SHOP_MAX_Z,
  GREEN_YARD_SHOP_MIN_Z,
  GREEN_YARD_SHOP_RAIL_Y,
  GREEN_YARD_SHOP_TRACK_ZS,
  GreenYardWorkshopLayout,
} from './greenYardPath';

/**
 * Green Line car repair workshops ("car shops") for the unused North corners of the
 * Green Yard, plus outdoor parts storage in the South corners.
 *
 * Everything here is static scenery: a large brick shed with three service tracks
 * running out of open roll-up doorways, broken subway cars in various states of
 * repair (lifted on jacks with trucks removed, doors or side panels stripped, roof
 * open, end smashed, fire damaged), loose trucks, wheelsets, traction motors,
 * workbenches, racks, drums and crates. All meshes are baked into a handful of
 * merged per-material meshes per block to keep draw calls low.
 */

export interface GreenYardWorkshopBuildTarget {
  cx: number;
  cz: number;
  key: string;
  rng: () => number;
  surfaceGroup: THREE.Group;
  colliders: CollisionBox[];
  skyObstacles: CollisionBox[];
  surfaceCasters: StaticShadowCaster[];
  lightAnchors: LightAnchor[];
  buildStreetlamp: (mats: MaterialLibrary) => THREE.Group;
}

export interface GreenYardWorkshopKit {
  /** Shed, interior, service tracks and parked broken cars (portal block bx = 8 / 12). */
  buildWorkshop: (t: GreenYardWorkshopBuildTarget, layout: GreenYardWorkshopLayout) => void;
  /** Outdoor shop apron with buffer-stop spurs and cars awaiting service (throat block bx = 9 / 11). */
  buildWorkshopApron: (t: GreenYardWorkshopBuildTarget, layout: GreenYardWorkshopLayout) => void;
  /** Outdoor parts storage on the South apron of a portal block (bx = 8 / 12). */
  buildPartsYard: (t: GreenYardWorkshopBuildTarget, layout: GreenYardWorkshopLayout) => void;
}

interface BrokenCarOptions {
  /** Raise body on jack stands with trucks removed (m). 0 = sitting on its own trucks. */
  lift?: number;
  /** Body sits on timber cribbing with no trucks at all (outdoor scrap shell). */
  cribbing?: boolean;
  doorsMissing?: boolean;
  /** Local car side (+1 / -1 along world z) whose side panels & glass are stripped to the frame. */
  strippedSide?: 1 | -1;
  roofOpen?: boolean;
  /** Local car end (+1 / -1 along world x) that is crushed in. */
  smashedEnd?: 1 | -1;
  charred?: boolean;
  /** Fraction of side windows that are broken out (0..1). */
  brokenWindows?: number;
}

const CAR_LEN = 10.5;
const CAR_HALF = CAR_LEN / 2;
const CAR_HALF_W = 1.45;
const BOGIE_HALF_BASE = 3.65;
const DOOR_XS = [-3.05, 0, 3.05];
const SIDE_SEGMENTS: Array<[number, number]> = [
  [-5.2, -3.71],
  [-2.39, -0.66],
  [0.66, 2.39],
  [3.71, 5.2],
];

const SHOP_WALL_T = 0.4;
const SHOP_WALL_TOP = 7.6;
const SHOP_RIDGE_RISE = 2.6;
const SHOP_DOOR_HALF_W = 2.4;
const SHOP_DOOR_TOP = 5.9;
const SHOP_PERSONNEL_DOOR_U = 29.5;

export function createGreenYardWorkshopKit(ctx: CityBuilderContext): GreenYardWorkshopKit {
  const { mats, regGeo, regMat, pushStaticBoxCaster } = ctx;

  // ---- Shared unit geometries (cloned into per-block baked meshes) ----
  const unitBox = regGeo(new THREE.BoxGeometry(1, 1, 1));
  const unitCyl = regGeo(new THREE.CylinderGeometry(0.5, 0.5, 1, 14));
  const unitCylLow = regGeo(new THREE.CylinderGeometry(0.5, 0.5, 1, 8));
  const wheelGeo = regGeo(new THREE.CylinderGeometry(0.36, 0.36, 0.13, 16).rotateX(Math.PI / 2));
  const flangeGeo = regGeo(new THREE.CylinderGeometry(0.41, 0.41, 0.03, 16).rotateX(Math.PI / 2));
  const axleGeo = regGeo(new THREE.CylinderGeometry(0.08, 0.08, 1.65, 8).rotateX(Math.PI / 2));
  const lampShadeGeo = regGeo(new THREE.CylinderGeometry(0.07, 0.48, 0.34, 12, 1, true));
  const bulbGeo = regGeo(new THREE.SphereGeometry(0.13, 8, 6));

  // ---- Workshop-specific materials ----
  const charredMat = regMat(new THREE.MeshLambertMaterial({ color: 0x2b2622 }));
  const creamMat = regMat(new THREE.MeshLambertMaterial({ color: 0xd8cfb4 }));
  const carDoorMat = regMat(new THREE.MeshLambertMaterial({ color: 0x202731 }));
  const primerMat = regMat(new THREE.MeshLambertMaterial({ color: 0x8a4a33 }));
  const toolRedMat = regMat(new THREE.MeshLambertMaterial({ color: 0x7c2119 }));
  const drumBlueMat = regMat(new THREE.MeshLambertMaterial({ color: 0x24405e }));
  const pitDarkMat = regMat(new THREE.MeshLambertMaterial({ color: 0x0d0e10 }));
  const oilStainMat = regMat(
    new THREE.MeshLambertMaterial({ color: 0x111111, transparent: true, opacity: 0.45, depthWrite: false })
  );
  const tagMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0xe0641c, emissive: 0x5a1f00, emissiveIntensity: 0.35, roughness: 0.6 })
  );
  const shopGlassMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0x8fa29c, roughness: 0.25, metalness: 0.3, transparent: true, opacity: 0.55 })
  );
  const shopSignMat = mats.createSubwaySignMaterial('IRT GREEN LINE · CAR REPAIR SHOP');

  const glassMat = mats.vehicleWindowGlass;
  const ironMat = mats.rustedIron;
  const steelMat = mats.monorailSteel;
  const yellowMat = mats.subwaySafetyYellow;

  function buildWorkshopKitInto(t: GreenYardWorkshopBuildTarget, layout: GreenYardWorkshopLayout) {
    const { cx, cz } = t;
    const bake = new THREE.Group();
    const tmpGeos: THREE.BufferGeometry[] = [];
    const dir = layout.dir;
    /** World x for a distance u measured from the closed gable wall toward the doorways. */
    const X = (u: number) => layout.closedX + dir * u;
    const spanX = (u0: number, u1: number): [number, number] => {
      const a = X(u0);
      const b = X(u1);
      return a < b ? [a, b] : [b, a];
    };

    const box = (
      mat: THREE.Material,
      w: number,
      h: number,
      d: number,
      x: number,
      y: number,
      z: number,
      parent: THREE.Object3D = bake,
      rx = 0,
      ry = 0,
      rz = 0
    ): THREE.Mesh => {
      const m = new THREE.Mesh(unitBox, mat);
      m.scale.set(w, h, d);
      m.position.set(x, y, z);
      m.rotation.set(rx, ry, rz);
      parent.add(m);
      return m;
    };
    /** World-space box with world-scaled UVs (brick, concrete, roofing). */
    const wbox = (
      mat: THREE.Material,
      x0: number,
      x1: number,
      y0: number,
      y1: number,
      z0: number,
      z1: number,
      uvScale = 8,
      caster = false
    ) => {
      const w = x1 - x0;
      const h = y1 - y0;
      const d = z1 - z0;
      if (w <= 0 || h <= 0 || d <= 0) return;
      const g = applyBoxWorldUVs(new THREE.BoxGeometry(w, h, d), w, h, d, uvScale);
      tmpGeos.push(g);
      const m = new THREE.Mesh(g, mat);
      m.position.set(0.5 * (x0 + x1) - cx, 0.5 * (y0 + y1), 0.5 * (z0 + z1) - cz);
      bake.add(m);
      if (caster) {
        pushStaticBoxCaster(
          t.surfaceCasters,
          cx,
          cz,
          0,
          0.5 * (x0 + x1) - cx,
          0.5 * (y0 + y1),
          0.5 * (z0 + z1) - cz,
          w,
          h,
          d
        );
      }
    };
    const cyl = (
      mat: THREE.Material,
      r: number,
      len: number,
      x: number,
      y: number,
      z: number,
      axis: 'x' | 'y' | 'z' = 'y',
      parent: THREE.Object3D = bake,
      low = false
    ): THREE.Mesh => {
      const m = new THREE.Mesh(low ? unitCylLow : unitCyl, mat);
      m.scale.set(r * 2, len, r * 2);
      m.position.set(x, y, z);
      if (axis === 'x') m.rotation.z = Math.PI / 2;
      if (axis === 'z') m.rotation.x = Math.PI / 2;
      parent.add(m);
      return m;
    };
    const collide = (x0: number, x1: number, z0: number, z1: number, y0: number, y1: number) => {
      t.colliders.push({
        minX: Math.min(x0, x1),
        maxX: Math.max(x0, x1),
        minZ: Math.min(z0, z1),
        maxZ: Math.max(z0, z1),
        minY: y0,
        maxY: y1,
      });
    };
    /** Local-space helper converting world (x, z) into the bake group's block-relative frame. */
    const L = (x: number, z: number): [number, number] => [x - cx, z - cz];

    // ---------------------------------------------------------------------
    // Rolling stock & parts
    // ---------------------------------------------------------------------
    const addWheelset = (parent: THREE.Object3D, x: number, y: number, z: number) => {
      // y = wheel tread bottom (rail top)
      for (const s of [-1, 1]) {
        const w = new THREE.Mesh(wheelGeo, steelMat);
        w.position.set(x, y + 0.36, z + s * 0.75);
        const f = new THREE.Mesh(flangeGeo, ironMat);
        f.position.set(x, y + 0.36, z + s * 0.67);
        parent.add(w, f);
      }
      const a = new THREE.Mesh(axleGeo, ironMat);
      a.position.set(x, y + 0.36, z);
      parent.add(a);
      // Axle-hung bearing boxes
      for (const s of [-1, 1]) box(ironMat, 0.3, 0.26, 0.18, x, y + 0.36, z + s * 0.92, parent);
    };

    const addBogie = (parent: THREE.Object3D, x: number, y: number, z: number, withMotor = true) => {
      for (const wx of [-0.95, 0.95]) addWheelset(parent, x + wx, y, z);
      for (const s of [-1, 1]) {
        box(ironMat, 2.18, 0.28, 0.16, x, y + 0.4, z + s * 1.08, parent);
        for (const sx of [-0.45, 0.45]) cyl(steelMat, 0.11, 0.26, x + sx, y + 0.62, z + s * 1.08, 'y', parent, true);
        box(ironMat, 1.4, 0.08, 0.22, x, y + 0.24, z + s * 1.24, parent); // third-rail shoe beam
      }
      box(ironMat, 0.56, 0.32, 2.16, x, y + 0.42, z, parent); // bolster
      if (withMotor) cyl(charredMat, 0.26, 0.8, x + 0.48, y + 0.36, z, 'z', parent);
    };

    const addTractionMotor = (x: number, y: number, z: number) => {
      const [lx, lz] = L(x, z);
      cyl(charredMat, 0.36, 0.95, lx, y + 0.42, lz, 'z');
      box(ironMat, 0.7, 0.12, 1.1, lx, y + 0.06, lz);
      box(steelMat, 0.22, 0.22, 0.3, lx, y + 0.42, lz + 0.62);
      collide(x - 0.45, x + 0.45, z - 0.65, z + 0.65, y - 0.2, y + 0.85);
    };

    const addJackStand = (x: number, z: number, topY: number) => {
      const [lx, lz] = L(x, z);
      const h = topY - GREEN_YARD_SHOP_FLOOR_Y;
      box(yellowMat, 0.62, 0.12, 0.62, lx, GREEN_YARD_SHOP_FLOOR_Y + 0.06, lz);
      box(yellowMat, 0.34, h - 0.2, 0.34, lx, GREEN_YARD_SHOP_FLOOR_Y + 0.12 + (h - 0.2) / 2, lz);
      box(ironMat, 0.5, 0.08, 0.5, lx, topY - 0.04, lz);
    };

    const addCribbing = (x: number, z: number, topY: number) => {
      const [lx, lz] = L(x, z);
      let y = GREEN_YARD_SHOP_FLOOR_Y - 0.02;
      let layer = 0;
      while (y < topY - 0.05) {
        const h = Math.min(0.18, topY - y);
        for (const off of [-0.32, 0.32]) {
          if (layer % 2 === 0) box(mats.weatheredWood, 1.1, h, 0.2, lx, y + h / 2, lz + off);
          else box(mats.weatheredWood, 0.2, h, 1.1, lx + off, y + h / 2, lz);
        }
        y += h;
        layer++;
      }
    };

    const addBrokenCar = (xc: number, zc: number, opts: BrokenCarOptions = {}) => {
      const lift = opts.lift ?? 0;
      const raised = lift > 0 || Boolean(opts.cribbing);
      const baseY = GREEN_YARD_SHOP_RAIL_Y + lift;
      const g = new THREE.Group();
      const [lx, lz] = L(xc, zc);
      g.position.set(lx, baseY, lz);
      bake.add(g);
      const body = opts.charred ? charredMat : mats.subwayTrainBody;
      const broken = opts.brokenWindows ?? 0;
      const rng = t.rng;

      if (!raised) {
        for (const bx of [-BOGIE_HALF_BASE, BOGIE_HALF_BASE]) addBogie(g, bx, 0, 0, true);
      }

      // Chassis, underframe equipment and floor
      box(ironMat, CAR_LEN - 0.08, 0.44, 2.6, 0, 0.7, 0, g);
      box(charredMat, 1.6, 0.34, 1.15, -1.2, 0.42, 0, g);
      box(charredMat, 1.6, 0.34, 1.15, 1.25, 0.42, 0.1, g);
      cyl(ironMat, 0.21, 1.45, -0.2, 0.39, -0.68, 'x', g);
      box(mats.mahoganyWood, CAR_LEN - 0.14, 0.1, 2.74, 0, 0.97, 0, g);
      box(body, CAR_LEN + 0.04, 0.14, 2.82, 0, 0.98, 0, g); // skirt sill

      // Interior: cream ceiling liner, longitudinal benches
      box(creamMat, CAR_LEN - 0.2, 0.04, 2.5, 0, 3.36, 0, g);
      for (const s of [-1, 1]) {
        for (const [a, b] of SIDE_SEGMENTS) {
          if (rng() < 0.15 && (opts.charred || broken > 0)) continue; // seats pulled out
          box(mats.weatheredWood, b - a - 0.1, 0.44, 0.42, 0.5 * (a + b), 1.24, s * 1.08, g);
        }
      }

      // Side walls
      for (const s of [-1, 1] as const) {
        const zW = s * 1.38;
        if (opts.strippedSide === s) {
          // Stripped to the steel frame: bare posts, sill & header rails, primer patches
          for (let x = -CAR_HALF + 0.25; x <= CAR_HALF - 0.2; x += 0.74) {
            box(primerMat, 0.08, 2.28, 0.08, x, 2.16, zW, g);
          }
          box(primerMat, CAR_LEN - 0.1, 0.1, 0.1, 0, 1.08, zW, g);
          box(primerMat, CAR_LEN - 0.1, 0.1, 0.1, 0, 1.52, zW, g);
          box(primerMat, CAR_LEN - 0.1, 0.12, 0.1, 0, 3.26, zW, g);
        } else {
          for (let i = 0; i < SIDE_SEGMENTS.length; i++) {
            const [a, b] = SIDE_SEGMENTS[i];
            const segLen = b - a;
            const mid = 0.5 * (a + b);
            const nearSmash =
              opts.smashedEnd !== undefined &&
              ((opts.smashedEnd > 0 && i === SIDE_SEGMENTS.length - 1) || (opts.smashedEnd < 0 && i === 0));
            const panelMat = nearSmash ? charredMat : body;
            box(panelMat, segLen, 0.5, 0.1, mid, 1.27, zW, g, nearSmash ? 0.08 * s : 0);
            box(panelMat, 0.16, 1.64, 0.1, a + 0.08, 2.34, zW, g);
            box(panelMat, 0.16, 1.64, 0.1, b - 0.08, 2.34, zW, g);
            box(panelMat, 0.13, 1.64, 0.1, mid, 2.34, zW, g);
            for (const half of [-1, 1]) {
              const paneX = mid + half * (segLen * 0.25);
              if (nearSmash || rng() < broken) {
                // Broken out: jagged shard remnants along the bottom of the opening
                box(glassMat, segLen * 0.42, 0.22, 0.014, paneX, 1.64, zW, g, 0, 0, 0.18 * half);
              } else {
                box(glassMat, segLen * 0.5 - 0.15, 1.56, 0.014, paneX, 2.34, zW, g);
              }
            }
          }
          box(body, CAR_LEN - 0.12, 0.24, 0.1, 0, 3.28, zW, g); // upper header
          box(creamMat, CAR_LEN, 0.06, 0.11, 0, 1.53, zW, g); // belt line
          // "BAD ORDER" placard
          box(tagMat, 0.86, 0.42, 0.02, 1.52, 1.9, s * 1.44, g);
        }
        // Doors: closed leaves, or leaves removed (open portals)
        for (const dx of DOOR_XS) {
          box(body, 1.32, 0.24, 0.1, dx, 3.28, zW, g); // door header
          if (opts.doorsMissing || opts.strippedSide === s) continue;
          for (const h of [-1, 1]) box(carDoorMat, 0.65, 2.26, 0.04, dx + h * 0.33, 2.15, zW, g);
        }
      }

      // Ends (cab windows, anti-climber, coupler, lamps)
      for (const e of [-1, 1] as const) {
        const smashed = opts.smashedEnd === e;
        const endG = new THREE.Group();
        endG.position.set(e * (CAR_HALF - 0.05), 0, 0);
        if (smashed) {
          endG.position.x -= e * 0.55;
          endG.rotation.set(0.06, e * 0.22, -e * 0.12);
        }
        g.add(endG);
        const endMat = smashed ? charredMat : body;
        box(endMat, 0.1, 0.9, 2.74, 0, 1.47, 0, endG);
        for (const zs of [-1, 1]) box(endMat, 0.1, 1.3, 0.62, 0, 2.57, zs * 1.06, endG);
        box(endMat, 0.1, 0.34, 2.74, 0, 3.32, 0, endG);
        if (!smashed && !opts.charred) box(glassMat, 0.014, 1.2, 1.46, e * 0.01, 2.57, 0, endG);
        box(ironMat, 0.18, 0.22, 2.45, e * 0.14, 1.0, 0, endG); // anti-climber
        if (!smashed) {
          box(ironMat, 0.55, 0.2, 0.36, e * 0.36, 0.8, 0, endG); // coupler
          for (const zs of [-1, 1]) cyl(steelMat, 0.17, 0.2, e * 0.1, 1.62, zs * 0.92, 'x', endG, true);
        } else {
          // Crumpled sheet & bent coupler hanging
          box(charredMat, 0.5, 0.18, 0.36, e * 0.3, 0.55, 0.2, endG, 0, 0, e * 0.55);
          box(body, 0.06, 1.1, 1.3, e * 0.2, 1.9, -0.6, endG, 0.35, 0.4, 0.1);
        }
      }

      // Roof: eaves, slopes, monitor clerestory, deck
      const roofSpans: Array<[number, number]> = opts.roofOpen
        ? [
            [-CAR_HALF + 0.05, -2.1],
            [2.1, CAR_HALF - 0.05],
          ]
        : [[-CAR_HALF + 0.05, CAR_HALF - 0.05]];
      for (const s of [-1, 1]) box(body, CAR_LEN + 0.04, 0.09, 0.14, 0, 3.44, s * 1.4, g);
      for (const [a, b] of roofSpans) {
        const len = b - a;
        const mid = 0.5 * (a + b);
        for (const s of [-1, 1]) {
          box(mats.tarPaperRoof, len, 0.1, 0.7, mid, 3.56, s * 1.05, g, -s * 0.24);
          box(mats.tarPaperRoof, len, 0.38, 0.08, mid, 3.75, s * 0.86, g);
        }
        box(mats.tarPaperRoof, len, 0.12, 1.76, mid, 3.98, 0, g);
      }
      if (opts.roofOpen) {
        // Exposed carlines over the opening
        for (let x = -1.8; x <= 1.81; x += 0.6) box(primerMat, 0.06, 0.08, 2.7, x, 3.5, 0, g);
      }
      if (opts.smashedEnd !== undefined) {
        // Buckled roof sheet peeled up at the crushed end
        box(mats.tarPaperRoof, 1.6, 0.06, 1.7, opts.smashedEnd * (CAR_HALF - 1.4), 4.12, 0.2, g, 0.25, 0.3, opts.smashedEnd * -0.35);
      }

      if (opts.cribbing) {
        for (const bx of [-BOGIE_HALF_BASE, 0, BOGIE_HALF_BASE]) addCribbing(xc + bx, zc, baseY + 0.48);
      } else if (lift > 0) {
        for (const bx of [-BOGIE_HALF_BASE, BOGIE_HALF_BASE]) {
          for (const zs of [-1, 1]) addJackStand(xc + bx, zc + zs * 1.0, baseY + 0.48);
        }
      }

      collide(
        xc - CAR_HALF - 0.45,
        xc + CAR_HALF + 0.45,
        zc - CAR_HALF_W,
        zc + CAR_HALF_W,
        GREEN_YARD_SHOP_FLOOR_Y - 0.3,
        baseY + 4.1
      );
    };

    const addLooseBogie = (x: number, z: number, y = GREEN_YARD_SHOP_RAIL_Y) => {
      const [lx, lz] = L(x, z);
      addBogie(bake, lx, y, lz, true);
      collide(x - 1.3, x + 1.3, z - 1.3, z + 1.3, y - 0.3, y + 0.85);
    };
    const addLooseWheelset = (x: number, z: number, y = GREEN_YARD_SHOP_RAIL_Y) => {
      const [lx, lz] = L(x, z);
      addWheelset(bake, lx, y, lz);
      collide(x - 0.42, x + 0.42, z - 1.0, z + 1.0, y - 0.3, y + 0.8);
    };

    const addDrums = (x: number, z: number, n: number) => {
      for (let i = 0; i < n; i++) {
        const ox = (i % 3) * 0.62 - 0.62;
        const oz = Math.floor(i / 3) * 0.62;
        const [lx, lz] = L(x + ox, z + oz);
        const m = t.rng() < 0.5 ? drumBlueMat : ironMat;
        cyl(m, 0.29, 0.88, lx, GREEN_YARD_SHOP_FLOOR_Y + 0.44, lz);
        cyl(charredMat, 0.3, 0.03, lx, GREEN_YARD_SHOP_FLOOR_Y + 0.88, lz, 'y', bake, true);
      }
      const rows = Math.ceil(n / 3);
      collide(x - 0.95, x + 0.95, z - 0.32, z + (rows - 1) * 0.62 + 0.32, -0.3, 1.1);
    };

    const addCrates = (x: number, z: number, floorY: number) => {
      const [lx, lz] = L(x, z);
      box(mats.crateWood, 1.2, 0.9, 1.0, lx, floorY + 0.45, lz);
      box(mats.crateWood, 1.0, 0.8, 0.9, lx + 0.1, floorY + 1.3, lz - 0.05, bake, 0, 0.2);
      box(mats.crateWood, 0.9, 0.7, 0.9, lx + 1.15, floorY + 0.35, lz + 0.1, bake, 0, -0.15);
      collide(x - 0.65, x + 1.65, z - 0.6, z + 0.6, floorY - 0.3, floorY + 1.75);
    };

    const addWorkbench = (x: number, z: number, faceZ: 1 | -1) => {
      const [lx, lz] = L(x, z);
      const fy = GREEN_YARD_SHOP_FLOOR_Y;
      box(mats.weatheredWood, 2.4, 0.08, 0.8, lx, fy + 0.92, lz);
      for (const sx of [-1.1, 1.1]) for (const sz of [-0.32, 0.32]) box(ironMat, 0.07, 0.88, 0.07, lx + sx, fy + 0.44, lz + sz);
      box(mats.weatheredWood, 2.3, 0.05, 0.7, lx, fy + 0.25, lz);
      box(ironMat, 0.22, 0.18, 0.16, lx - 0.85, fy + 1.05, lz + faceZ * 0.3); // vise
      box(toolRedMat, 0.6, 0.28, 0.3, lx + 0.6, fy + 1.1, lz - faceZ * 0.12); // toolbox
      box(steelMat, 0.5, 0.06, 0.12, lx + 0.1, fy + 0.99, lz); // parts on bench
      box(mats.weatheredWood, 2.4, 1.1, 0.04, lx, fy + 1.55, lz - faceZ * 0.42); // pegboard
      collide(x - 1.25, x + 1.25, z - 0.45, z + 0.45, -0.3, fy + 1.1);
    };

    const addToolChest = (x: number, z: number) => {
      const [lx, lz] = L(x, z);
      const fy = GREEN_YARD_SHOP_FLOOR_Y;
      box(toolRedMat, 1.0, 1.1, 0.6, lx, fy + 0.6, lz);
      for (let i = 0; i < 5; i++) box(steelMat, 0.8, 0.02, 0.01, lx, fy + 0.25 + i * 0.18, lz + 0.305);
      collide(x - 0.52, x + 0.52, z - 0.32, z + 0.32, -0.3, fy + 1.2);
    };

    const addShelving = (x0: number, x1: number, z: number, depth: number, floorY: number) => {
      const len = Math.abs(x1 - x0);
      const xm = 0.5 * (x0 + x1);
      const [lx, lz] = L(xm, z);
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) box(ironMat, 0.06, 2.4, 0.06, lx + sx * (len / 2 - 0.05), floorY + 1.2, lz + sz * (depth / 2 - 0.03));
      for (let i = 0; i < 4; i++) {
        const y = floorY + 0.15 + i * 0.72;
        box(steelMat, len, 0.04, depth, lx, y, lz);
        // Stocked parts: brake shoes, gear boxes, cartons
        for (let k = 0; k < Math.floor(len / 0.7); k++) {
          if (t.rng() < 0.3) continue;
          const px = lx - len / 2 + 0.4 + k * 0.7;
          const r = t.rng();
          if (r < 0.4) box(mats.crateWood, 0.5, 0.36, depth * 0.7, px, y + 0.2, lz);
          else if (r < 0.7) box(charredMat, 0.42, 0.16, depth * 0.55, px, y + 0.1, lz);
          else cyl(steelMat, 0.17, depth * 0.6, px, y + 0.19, lz, 'z', bake, true);
        }
      }
      collide(Math.min(x0, x1), Math.max(x0, x1), z - depth / 2, z + depth / 2, -0.3, floorY + 2.4);
    };

    const addBufferStop = (x: number, z: number, faceDir: 1 | -1) => {
      const [lx, lz] = L(x, z);
      const y = GREEN_YARD_SHOP_RAIL_Y;
      for (const s of [-1, 1]) {
        box(ironMat, 1.6, 0.16, 0.14, lx - faceDir * 0.6, y + 0.55, lz + s * 0.72, bake, 0, 0, faceDir * 0.55);
        box(ironMat, 0.16, 1.0, 0.16, lx, y + 0.5, lz + s * 0.72);
      }
      box(yellowMat, 0.3, 0.36, 2.2, lx + faceDir * 0.12, y + 0.95, lz);
      for (let i = -2; i <= 2; i++) box(charredMat, 0.31, 0.37, 0.18, lx + faceDir * 0.12, y + 0.95, lz + i * 0.45);
      collide(x - 0.9, x + 0.9, z - 1.15, z + 1.15, -0.3, y + 1.15);
    };

    const addRails = (u0: number, u1: number, z: number) => {
      const [x0, x1] = spanX(u0, u1);
      for (const s of [-0.72, 0.72]) {
        wbox(steelMat, x0, x1, GREEN_YARD_SHOP_FLOOR_Y - 0.03, GREEN_YARD_SHOP_RAIL_Y, z + s - 0.04, z + s + 0.04, 6);
      }
    };

    const addHangingLamp = (x: number, z: number, y: number) => {
      const [lx, lz] = L(x, z);
      box(ironMat, 0.03, SHOP_WALL_TOP + 0.6 - y, 0.03, lx, 0.5 * (SHOP_WALL_TOP + 0.6 + y), lz);
      const shade = new THREE.Mesh(lampShadeGeo, mats.verdigrisCopper);
      shade.position.set(lx, y, lz);
      const bulb = new THREE.Mesh(bulbGeo, mats.windowWarmLit);
      bulb.position.set(lx, y - 0.12, lz);
      bake.add(shade, bulb);
    };

    const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
      tmpGeos.push(g);
      return g;
    };

    const finish = () => {
      const parts = bakeGroupToParts(bake, (g) => g);
      for (let i = 0; i < parts.length; i++) {
        const p = parts[i];
        const mesh = new THREE.Mesh(p.geo, p.mat);
        mesh.receiveShadow = true;
        mesh.castShadow = false;
        mesh.renderOrder = p.renderOrder;
        t.surfaceGroup.add(mesh);
      }
      for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();
    };

    return {
      X,
      spanX,
      box,
      wbox,
      cyl,
      collide,
      L,
      addWheelset,
      addBogie,
      addTractionMotor,
      addBrokenCar,
      addLooseBogie,
      addLooseWheelset,
      addDrums,
      addCrates,
      addWorkbench,
      addToolChest,
      addShelving,
      addBufferStop,
      addRails,
      addHangingLamp,
      addCribbing,
      trackGeo,
      finish,
      bake,
    };
  }

  // -----------------------------------------------------------------------
  // Workshop shed + interior
  // -----------------------------------------------------------------------
  function buildWorkshop(t: GreenYardWorkshopBuildTarget, layout: GreenYardWorkshopLayout): void {
    const k = buildWorkshopKitInto(t, layout);
    const { X, spanX, box, wbox, cyl, collide, L } = k;
    const { cx, cz } = t;
    const dir = layout.dir;
    const fy = GREEN_YARD_SHOP_FLOOR_Y;
    const doorU = Math.abs(layout.doorX - layout.closedX);
    const seamU = Math.abs(layout.seamX - layout.closedX);
    const zMin = GREEN_YARD_SHOP_MIN_Z;
    const zMax = GREEN_YARD_SHOP_MAX_Z;
    const zMid = 0.5 * (zMin + zMax);
    const halfW = 0.5 * (zMax - zMin);
    const [tA, tB, tC] = GREEN_YARD_SHOP_TRACK_ZS;

    // Floor slab (to the block seam) + painted walkway lines + oil stains
    {
      const [x0, x1] = spanX(0, seamU);
      wbox(mats.sootConcrete, x0, x1, -0.12, fy, zMin, zMax, 10);
      const [lx0, lx1] = spanX(1.0, doorU - 0.6);
      for (const zl of [tA - 1.75, tB + 1.75, tB - 1.75, tC + 1.75, tA + 1.75, tC - 1.75]) {
        wbox(mats.subwaySafetyYellow, lx0, lx1, fy, fy + 0.006, zl - 0.05, zl + 0.05, 4);
      }
      for (let i = 0; i < 9; i++) {
        const u = 4 + t.rng() * (doorU - 8);
        const z = GREEN_YARD_SHOP_TRACK_ZS[i % 3] + (t.rng() - 0.5) * 1.2;
        const r = 0.5 + t.rng() * 0.9;
        const [lx, lz] = L(X(u), z);
        box(oilStainMat, r * 2, 0.004, r * 1.4, lx, fy + 0.004 + i * 0.0004, lz, k.bake, 0, t.rng() * Math.PI);
      }
    }

    // Walls: North & South long walls, closed gable wall, doorway wall with three open portals
    const wallMat = mats.darkBrick;
    {
      const [x0, x1] = spanX(0, doorU);
      wbox(wallMat, x0, x1, fy, SHOP_WALL_TOP, zMin, zMin + SHOP_WALL_T, 6, true);
      collide(x0, x1, zMin, zMin + SHOP_WALL_T, -0.5, SHOP_WALL_TOP + 0.5);

      // South wall with personnel doorway (u = 28.6..30.4)
      const pd0 = SHOP_PERSONNEL_DOOR_U - 0.9;
      const pd1 = SHOP_PERSONNEL_DOOR_U + 0.9;
      for (const [ua, ub] of [
        [0, pd0],
        [pd1, doorU],
      ] as Array<[number, number]>) {
        const [sx0, sx1] = spanX(ua, ub);
        wbox(wallMat, sx0, sx1, fy, SHOP_WALL_TOP, zMax - SHOP_WALL_T, zMax, 6, true);
        collide(sx0, sx1, zMax - SHOP_WALL_T, zMax, -0.5, SHOP_WALL_TOP + 0.5);
      }
      const [px0, px1] = spanX(pd0, pd1);
      wbox(wallMat, px0, px1, fy + 2.7, SHOP_WALL_TOP, zMax - SHOP_WALL_T, zMax, 6, true);
      wbox(mats.limestone, px0 - 0.15, px1 + 0.15, fy + 2.62, fy + 2.8, zMax - SHOP_WALL_T - 0.05, zMax + 0.08, 4);
      // Open steel personnel door swung outward against the wall
      {
        const hingeX = X(pd1);
        const [lx, lz] = L(hingeX - dir * 0.05, zMax + 0.5);
        box(carDoorMat, 0.05, 2.5, 0.9, lx, fy + 1.3, lz);
      }
      // Lamp over personnel door
      {
        const [lx, lz] = L(X(SHOP_PERSONNEL_DOOR_U), zMax + 0.3);
        box(ironMat, 0.06, 0.06, 0.5, lx, fy + 3.2, lz);
        const shade = new THREE.Mesh(lampShadeGeo, mats.verdigrisCopper);
        shade.scale.setScalar(0.6);
        shade.position.set(lx, fy + 3.05, lz + 0.25);
        const bulb = new THREE.Mesh(bulbGeo, mats.windowWarmLit);
        bulb.scale.setScalar(0.7);
        bulb.position.set(lx, fy + 2.95, lz + 0.25);
        k.bake.add(shade, bulb);
      }

      // Closed gable wall
      const [gx0, gx1] = spanX(0, SHOP_WALL_T);
      wbox(wallMat, gx0, gx1, fy, SHOP_WALL_TOP, zMin, zMax, 6, true);
      collide(gx0, gx1, zMin, zMax, -0.5, SHOP_WALL_TOP + 0.5);

      // Doorway wall: piers between the three track portals + lintel
      const [dx0, dx1] = spanX(doorU - SHOP_WALL_T, doorU);
      const piers: Array<[number, number]> = [];
      let zCursor = zMin;
      for (const tz of GREEN_YARD_SHOP_TRACK_ZS) {
        piers.push([zCursor, tz - SHOP_DOOR_HALF_W]);
        zCursor = tz + SHOP_DOOR_HALF_W;
      }
      piers.push([zCursor, zMax]);
      for (const [z0, z1] of piers) {
        wbox(wallMat, dx0, dx1, fy, SHOP_DOOR_TOP, z0, z1, 6, true);
        collide(dx0, dx1, z0, z1, -0.5, SHOP_WALL_TOP + 0.5);
        // Limestone pier quoins / buffer guards
        wbox(mats.limestone, dx0 - 0.06, dx1 + 0.06, fy, fy + 1.2, z0 - 0.04, z1 + 0.04, 4);
      }
      wbox(wallMat, dx0, dx1, SHOP_DOOR_TOP, SHOP_WALL_TOP, zMin, zMax, 6, true);
      wbox(mats.limestone, dx0 - 0.08, dx1 + 0.08, SHOP_DOOR_TOP - 0.18, SHOP_DOOR_TOP, zMin, zMax, 4);
      // Rolled-up roll-door drums & guides above each portal (doors open)
      for (const tz of GREEN_YARD_SHOP_TRACK_ZS) {
        const [lx, lz] = L(X(doorU - SHOP_WALL_T - 0.45), tz);
        cyl(ironMat, 0.38, SHOP_DOOR_HALF_W * 2 + 0.3, lx, SHOP_DOOR_TOP + 0.35, lz, 'z');
        box(charredMat, 0.5, 0.06, SHOP_DOOR_HALF_W * 2 + 0.3, lx, SHOP_DOOR_TOP + 0.02, lz);
        for (const s of [-1, 1]) {
          box(ironMat, 0.14, SHOP_DOOR_TOP - fy, 0.1, lx + dir * 0.2, 0.5 * (fy + SHOP_DOOR_TOP), lz + s * (SHOP_DOOR_HALF_W - 0.05));
          // Yellow-black hazard striping on portal jambs
          box(yellowMat, 0.12, 1.4, 0.12, lx + dir * 0.62, fy + 0.7, lz + s * (SHOP_DOOR_HALF_W + 0.02));
        }
      }
      // Shop sign over the portals, facing the yard
      {
        const sign = new THREE.Mesh(new THREE.PlaneGeometry(9.2, 1.1), shopSignMat);
        const [lx, lz] = L(X(doorU) + dir * 0.03, zMid);
        sign.position.set(lx, SHOP_DOOR_TOP + 0.85, lz);
        sign.rotation.y = dir > 0 ? Math.PI / 2 : -Math.PI / 2;
        t.surfaceGroup.add(sign);
      }

      // Brick pilasters + limestone cornice along long walls
      for (let u = 0.2; u <= doorU - 0.1; u += 5.75) {
        const [qx0, qx1] = spanX(u - 0.3, u + 0.3);
        wbox(wallMat, qx0, qx1, fy, SHOP_WALL_TOP, zMin - 0.28, zMin, 6);
        if (Math.abs(u - SHOP_PERSONNEL_DOOR_U) > 1.4) {
          wbox(wallMat, qx0, qx1, fy, SHOP_WALL_TOP, zMax, zMax + 0.28, 6);
        }
      }
      const [cx0, cx1] = spanX(-0.3, doorU + 0.3);
      wbox(mats.limestone, cx0, cx1, SHOP_WALL_TOP - 0.25, SHOP_WALL_TOP, zMin - 0.35, zMin + SHOP_WALL_T + 0.05, 4);
      wbox(mats.limestone, cx0, cx1, SHOP_WALL_TOP - 0.25, SHOP_WALL_TOP, zMax - SHOP_WALL_T - 0.05, zMax + 0.35, 4);
      wbox(mats.limestone, cx0, cx1, fy, fy + 0.55, zMin - 0.3, zMin, 4); // water table
      wbox(mats.limestone, cx0, cx1, fy, fy + 0.55, zMax, zMax + 0.3, 4);

      // Tall clerestory windows (multi-pane steel sash) on both long walls, inside & out
      for (let u = 3.075; u < doorU - 2; u += 5.75) {
        if (Math.abs(u - SHOP_PERSONNEL_DOOR_U) < 2.2) continue;
        for (const [zFace, out] of [
          [zMin, -1],
          [zMin + SHOP_WALL_T, 1],
          [zMax, 1],
          [zMax - SHOP_WALL_T, -1],
        ] as Array<[number, number]>) {
          const [lx, lz] = L(X(u), zFace + out * 0.012);
          box(shopGlassMat, 3.2, 2.6, 0.02, lx, 5.0, lz);
          for (let m = -1; m <= 1; m++) box(ironMat, 0.06, 2.6, 0.04, lx + m * 1.07, 5.0, lz);
          for (const my of [4.13, 5.0, 5.87]) box(ironMat, 3.2, 0.05, 0.04, lx, my, lz);
          if (out * (zFace < zMid ? -1 : 1) > 0) {
            box(mats.limestone, 3.5, 0.12, 0.22, lx, 3.66, lz + out * 0.08); // exterior sill
          }
        }
      }
    }

    // Gable triangles on both end walls
    for (const uWall of [0, doorU - SHOP_WALL_T]) {
      const shape = new THREE.Shape();
      shape.moveTo(-halfW - 0.05, 0);
      shape.lineTo(halfW + 0.05, 0);
      shape.lineTo(0, SHOP_RIDGE_RISE);
      shape.closePath();
      const g = k.trackGeo(new THREE.ExtrudeGeometry(shape, { depth: SHOP_WALL_T, bevelEnabled: false }));
      g.rotateY(Math.PI / 2); // shape x -> world -z, extrusion -> world +x
      const m = new THREE.Mesh(g, wallMat);
      const [x0] = spanX(uWall, uWall + SHOP_WALL_T);
      const [lx, lz] = L(x0, zMid);
      m.position.set(lx, SHOP_WALL_TOP, lz);
      k.bake.add(m);
      // Round gable vent
      const [vx, vz] = L(X(uWall + (uWall === 0 ? -0.02 : SHOP_WALL_T + 0.02)), zMid);
      cyl(ironMat, 0.6, 0.06, vx, SHOP_WALL_TOP + 1.05, vz, 'x');
    }

    // Gabled roof (two slabs) + ridge cap, with interior roof trusses
    {
      const slope = SHOP_RIDGE_RISE / halfW;
      const ang = Math.atan(slope);
      const over = 0.5;
      const run = halfW + over;
      const slabLen = run / Math.cos(ang);
      const [rx0, rx1] = spanX(-0.4, doorU + 0.4);
      const rLen = rx1 - rx0;
      const rMidX = 0.5 * (rx0 + rx1) - cx;
      for (const side of [-1, 1]) {
        // side -1 = North slab (rises toward +z to the ridge)
        const zc = zMid + side * (run / 2);
        const yc = SHOP_WALL_TOP + SHOP_RIDGE_RISE - (run / 2) * slope + 0.14;
        const rx = side < 0 ? -ang : ang;
        box(mats.tarPaperRoof, rLen, 0.24, slabLen, rMidX, yc, zc - cz, k.bake, rx);
        pushStaticBoxCaster(t.surfaceCasters, cx, cz, 0, rMidX, yc, zc - cz, rLen, 0.24, slabLen, rx);
        // Skylight strip near the ridge
        const sz = zMid + side * 2.4;
        const sy = SHOP_WALL_TOP + SHOP_RIDGE_RISE - 2.4 * slope + 0.28;
        box(shopGlassMat, rLen - 4, 0.05, 1.6, rMidX, sy, sz - cz, k.bake, rx);
      }
      box(mats.rustedIron, rLen + 0.1, 0.18, 0.5, rMidX, SHOP_WALL_TOP + SHOP_RIDGE_RISE + 0.24, zMid - cz);

      // Steel roof trusses every 5.75 m (bottom chord, rafters, king post, diagonals)
      for (let u = 5.75; u < doorU - 1; u += 5.75) {
        const [lx, lz] = L(X(u), zMid);
        box(ironMat, 0.18, 0.24, 2 * halfW - 0.8, lx, SHOP_WALL_TOP - 0.2, lz);
        for (const s of [-1, 1]) {
          box(ironMat, 0.16, 0.2, halfW / Math.cos(ang), lx, SHOP_WALL_TOP + SHOP_RIDGE_RISE / 2 - 0.1, lz + s * halfW * 0.5, k.bake, s < 0 ? -ang : ang);
          box(ironMat, 0.1, 0.1, Math.hypot(halfW * 0.5, SHOP_RIDGE_RISE * 0.5), lx, SHOP_WALL_TOP + SHOP_RIDGE_RISE * 0.25, lz + s * halfW * 0.5, k.bake, s < 0 ? ang * 2.2 : -ang * 2.2);
        }
        box(ironMat, 0.12, SHOP_RIDGE_RISE, 0.12, lx, SHOP_WALL_TOP + SHOP_RIDGE_RISE / 2 - 0.1, lz);
      }
    }

    // Overhead travelling crane: runway beams on wall columns + bridge girder, trolley, hook
    const craneU = 24.0;
    {
      for (const zr of [zMin + SHOP_WALL_T + 0.35, zMax - SHOP_WALL_T - 0.35]) {
        const [x0, x1] = spanX(0.4, doorU - SHOP_WALL_T);
        wbox(yellowMat, x0, x1, 6.0, 6.45, zr - 0.18, zr + 0.18, 6);
        for (let u = 5.75; u < doorU - 1; u += 5.75) {
          const [lx, lz] = L(X(u), zr);
          box(ironMat, 0.34, 6.0 - fy, 0.34, lx, 0.5 * (6.0 + fy), lz);
          k.collide(X(u) - 0.2, X(u) + 0.2, zr - 0.2, zr + 0.2, -0.3, 6.0);
        }
      }
      const [lx, lz] = L(X(craneU), zMid);
      box(yellowMat, 0.7, 0.75, 2 * halfW - 0.9, lx, 6.85, lz);
      for (const s of [-1, 1]) box(yellowMat, 1.6, 0.45, 0.5, lx, 6.7, lz + s * (halfW - 0.75));
      // Trolley parked over Track A, hoisting a traction motor out of the lifted car's truck
      const [tlx, tlz] = L(X(craneU), tA);
      box(charredMat, 1.2, 0.6, 1.4, tlx, 7.45, tlz);
      for (const s of [-0.18, 0.18]) box(ironMat, 0.025, 3.7, 0.025, tlx + s, 5.2, tlz);
      box(ironMat, 0.36, 0.3, 0.2, tlx, 3.3, tlz);
      box(ironMat, 0.06, 0.4, 0.06, tlx, 3.0, tlz);
      cyl(charredMat, 0.36, 0.95, tlx, 2.45, tlz, 'z');
      box(ironMat, 0.7, 0.1, 1.1, tlx, 2.02, tlz);
      collide(X(craneU) - 0.4, X(craneU) + 0.4, tA - 0.6, tA + 0.6, 1.95, 3.5);
    }

    // ----- Service tracks, buffer stops & inspection pit -----
    for (const tz of GREEN_YARD_SHOP_TRACK_ZS) {
      k.addRails(1.0, seamU, tz);
      k.addBufferStop(X(1.3), tz, dir);
    }
    {
      // Grated inspection pit along Track B between the rails (u = 6..40)
      const [px0, px1] = spanX(6, 40);
      wbox(pitDarkMat, px0, px1, fy - 0.02, fy + 0.003, tB - 0.6, tB + 0.6, 4);
      for (let u = 6.2; u < 40; u += 0.45) {
        const [lx, lz] = L(X(u), tB);
        box(ironMat, 0.05, 0.02, 1.2, lx, fy + 0.012, lz);
      }
      for (const s of [-1, 1]) wbox(yellowMat, px0, px1, fy, fy + 0.008, tB + s * 0.95 - 0.07, tB + s * 0.95 + 0.07, 4);
    }

    // ----- Broken cars & parts waiting for service -----
    // Track A: car lifted on jacks with trucks rolled out, then a coupled pair stripped for overhaul
    k.addBrokenCar(X(9.0), tA, { lift: 1.1, brokenWindows: 0.1 });
    k.addLooseBogie(X(17.6), tA);
    k.addLooseBogie(X(20.9), tA);
    k.addBrokenCar(X(33.6), tA, { doorsMissing: true, brokenWindows: 0.35 });
    k.addBrokenCar(X(44.8), tA, { strippedSide: -1, brokenWindows: 0.2 });
    // Track B: roof hatch open over the pit, loose wheelsets, collision-damaged car near the doors
    k.addBrokenCar(X(14.0), tB, { roofOpen: true });
    for (const u of [23.2, 24.9, 26.6]) k.addLooseWheelset(X(u), tB);
    k.addBrokenCar(X(44.5), tB, { smashedEnd: dir, brokenWindows: 0.5 });
    {
      // Debris from the crushed end on the floor
      for (let i = 0; i < 6; i++) {
        const u = 50.2 + t.rng() * 2.5;
        const z = tB + (t.rng() - 0.5) * 2.2;
        const [lx, lz] = L(X(u), z);
        k.box(i % 2 ? charredMat : mats.subwayTrainBody, 0.3 + t.rng() * 0.5, 0.04, 0.2 + t.rng() * 0.4, lx, fy + 0.03, lz, k.bake, 0, t.rng() * 3, 0);
      }
    }
    // Track C: side panels stripped (facing the South aisle), fire-damaged car, flatcar of wheelsets
    k.addBrokenCar(X(10.5), tC, { strippedSide: 1 });
    k.addBrokenCar(X(23.6), tC, { charred: true, doorsMissing: true, brokenWindows: 1 });
    {
      // Shop flatcar loaded with wheelsets
      const u = 45.0;
      const xc = X(u);
      const [lx, lz] = L(xc, tC);
      const y = GREEN_YARD_SHOP_RAIL_Y;
      for (const bx of [-2.2, 2.2]) k.addBogie(k.bake, lx + bx, y, lz, false);
      box(ironMat, 6.6, 0.32, 2.5, lx, y + 0.78, lz);
      box(mats.weatheredWood, 6.5, 0.08, 2.45, lx, y + 0.98, lz);
      for (const ox of [-2.3, -1.15, 0, 1.15, 2.3]) k.addWheelset(k.bake, lx + ox, y + 1.02, lz);
      collide(xc - 3.4, xc + 3.4, tC - 1.3, tC + 1.3, -0.3, y + 1.9);
    }

    // ----- North aisle: workbenches, tool chests, wheelset storage -----
    const benchZ = zMin + SHOP_WALL_T + 0.5;
    // (benches & chests sit between the crane runway columns at u = 5.75 * n)
    for (const u of [2.5, 8.6, 14.4]) k.addWorkbench(X(u), benchZ, 1);
    k.addToolChest(X(4.5), zMin + SHOP_WALL_T + 0.4);
    k.addToolChest(X(7.0), zMin + SHOP_WALL_T + 0.4);
    {
      // Wheelset storage rails along North wall
      const [x0, x1] = spanX(29.0, 42.0);
      const zr = zMin + SHOP_WALL_T + 1.35;
      for (const s of [-0.72, 0.72]) wbox(ironMat, x0, x1, fy, fy + 0.22, zr + s - 0.06, zr + s + 0.06, 4);
      for (let u = 29.8; u < 41.6; u += 1.0) {
        const [lx, lz] = L(X(u), zr);
        k.addWheelset(k.bake, lx, fy + 0.22, lz);
      }
      collide(x0, x1, zr - 1.0, zr + 1.0, -0.3, fy + 1.05);
    }
    k.addShelving(X(46.5), X(51.3), zMin + SHOP_WALL_T + 0.4, 0.7, fy);
    k.addTractionMotor(X(51.5), zMin + SHOP_WALL_T + 1.6, fy);

    // ----- South aisle: removed roof section, leaning panels, drums, crates, shelving -----
    {
      const zr = zMax - SHOP_WALL_T - 1.6;
      // Roof section on trestles
      for (const u of [3.2, 7.4]) {
        const [lx, lz] = L(X(u), zr);
        k.box(mats.weatheredWood, 0.12, 0.8, 1.9, lx, fy + 0.4, lz);
        k.box(mats.weatheredWood, 0.3, 0.1, 2.0, lx, fy + 0.85, lz);
      }
      const [lx, lz] = L(X(5.3), zr);
      k.box(mats.tarPaperRoof, 5.0, 0.12, 1.76, lx, fy + 0.96, lz);
      k.box(mats.tarPaperRoof, 5.0, 0.38, 0.08, lx, fy + 1.2, lz - 0.86);
      k.box(mats.tarPaperRoof, 5.0, 0.38, 0.08, lx, fy + 1.2, lz + 0.86);
      const [ux0, ux1] = spanX(2.6, 8.0);
      collide(ux0, ux1, zr - 1.0, zr + 1.0, -0.3, fy + 1.45);

      // Removed door leaves & side panels leaning against the South wall
      const zl = zMax - SHOP_WALL_T - 0.22;
      for (let i = 0; i < 7; i++) {
        const u = 12.3 + i * 0.7;
        const [plx, plz] = L(X(u), zl);
        const isDoor = i % 3 !== 2;
        k.box(isDoor ? carDoorMat : mats.subwayTrainBody, 0.65, isDoor ? 2.26 : 1.7, 0.04, plx, fy + (isDoor ? 1.12 : 0.85), plz, k.bake, 0.12, 0, 0);
      }
      const [lx0, lx1] = spanX(11.9, 16.8);
      collide(lx0, lx1, zl - 0.25, zl + 0.2, -0.3, fy + 2.3);

      // Parts cart
      {
        const [clx, clz] = L(X(19.5), zMax - SHOP_WALL_T - 1.2);
        k.box(steelMat, 1.4, 0.05, 0.7, clx, fy + 0.85, clz);
        k.box(steelMat, 1.4, 0.05, 0.7, clx, fy + 0.35, clz);
        for (const sx of [-0.65, 0.65]) for (const sz of [-0.3, 0.3]) k.box(ironMat, 0.04, 0.8, 0.04, clx + sx, fy + 0.5, clz + sz);
        k.cyl(charredMat, 0.2, 0.5, clx - 0.3, fy + 1.08, clz, 'x');
        k.box(mats.crateWood, 0.5, 0.3, 0.4, clx + 0.35, fy + 1.03, clz);
        const cxw = X(19.5);
        collide(cxw - 0.75, cxw + 0.75, zMax - SHOP_WALL_T - 1.6, zMax - SHOP_WALL_T - 0.8, -0.3, fy + 1.3);
      }

      k.addDrums(X(36.5), zMax - SHOP_WALL_T - 1.0, 5);
      k.addCrates(X(40.0), zMax - SHOP_WALL_T - 0.8, fy);
      k.addShelving(X(46.5), X(51.3), zMax - SHOP_WALL_T - 0.55, 0.7, fy);
    }

    // ----- Interior hanging lamps + light anchors -----
    for (let u = 6.0; u < doorU - 3; u += 8.5) {
      for (const z of [tA + 3.1, tC - 3.1]) k.addHangingLamp(X(u), z, 6.55);
    }
    for (const u of [11.0, 28.5, 46.0]) {
      pushLightAnchor(t.lightAnchors, cx, cz, 0, X(u) - cx, 6.2, zMid - cz, 0xffe2b0, 11.0, 26, 1.4, t.rng() * Math.PI * 2, false);
    }
    // Exterior lamp over the portals
    {
      const [lx, lz] = L(X(doorU) + dir * 0.6, zMid);
      k.box(ironMat, 0.6, 0.06, 0.06, lx - dir * 0.3, SHOP_DOOR_TOP + 1.6, lz);
      const shade = new THREE.Mesh(lampShadeGeo, mats.verdigrisCopper);
      shade.position.set(lx, SHOP_DOOR_TOP + 1.45, lz);
      const bulb = new THREE.Mesh(bulbGeo, mats.windowWarmLit);
      bulb.position.set(lx, SHOP_DOOR_TOP + 1.33, lz);
      k.bake.add(shade, bulb);
      pushLightAnchor(t.lightAnchors, cx, cz, 0, X(doorU) + dir * 0.8 - cx, SHOP_DOOR_TOP + 1.2, zMid - cz, 0xffd088, 12.0, 24, 1.5, t.rng() * Math.PI * 2, false);
    }

    // Sky obstacle covering the shed (keeps airborne traffic above the roof)
    {
      const [x0, x1] = spanX(-0.6, doorU + 0.6);
      t.skyObstacles.push({ minX: x0, maxX: x1, minZ: zMin - 0.6, maxZ: zMax + 0.6, maxY: SHOP_WALL_TOP + SHOP_RIDGE_RISE + 1.0 });
    }

    k.finish();
  }

  // -----------------------------------------------------------------------
  // Outdoor shop apron in the throat block
  // -----------------------------------------------------------------------
  function buildWorkshopApron(t: GreenYardWorkshopBuildTarget, layout: GreenYardWorkshopLayout): void {
    const k = buildWorkshopKitInto(t, layout);
    const { X, spanX, wbox } = k;
    const fy = GREEN_YARD_SHOP_FLOOR_Y;
    const dir = layout.dir;
    const seamU = Math.abs(layout.seamX - layout.closedX);
    const apronU = Math.abs(layout.apronEndX - layout.closedX);
    const [tA, tB, tC] = GREEN_YARD_SHOP_TRACK_ZS;

    const [x0, x1] = spanX(seamU, apronU);
    wbox(mats.sootConcrete, x0, x1, -0.3, fy, GREEN_YARD_SHOP_APRON_MIN_Z, GREEN_YARD_SHOP_APRON_MAX_Z, 10);
    // Concrete kerb edging along the apron sides
    for (const ze of [GREEN_YARD_SHOP_APRON_MIN_Z, GREEN_YARD_SHOP_APRON_MAX_Z]) {
      wbox(mats.limestone, x0, x1, fy - 0.02, fy + 0.04, ze - 0.12, ze + 0.12, 4);
    }
    for (const tz of GREEN_YARD_SHOP_TRACK_ZS) {
      k.addRails(seamU, apronU - 0.6, tz);
      k.addBufferStop(X(apronU - 1.1), tz, (-dir) as 1 | -1);
    }

    // Cars and parts waiting to go into the shop
    k.addBrokenCar(X(seamU + 9.5), tA, { brokenWindows: 0.6, smashedEnd: (-dir) as 1 | -1 });
    k.addLooseBogie(X(seamU + 5.0), tB);
    k.addLooseBogie(X(seamU + 8.4), tB);
    k.addTractionMotor(X(seamU + 11.0), tB + 2.0, fy);
    k.addBrokenCar(X(seamU + 18.5), tC, { doorsMissing: true, brokenWindows: 0.25 });
    k.addDrums(X(apronU - 4.0), tB - 1.9, 3);
    k.addCrates(X(apronU - 6.5), tB + 2.0, fy);

    // Yard lamp at the apron's North corner
    const lamp = t.buildStreetlamp(mats);
    const lampX = X(apronU - 2.6);
    const lampZ = GREEN_YARD_SHOP_APRON_MIN_Z - 0.9;
    lamp.position.set(lampX - t.cx, -0.14, lampZ - t.cz);
    t.surfaceGroup.add(lamp);
    k.collide(lampX - 0.26, lampX + 0.26, lampZ - 0.26, lampZ + 0.26, -0.5, 6.2);
    pushLightAnchor(t.lightAnchors, t.cx, t.cz, 0, lampX - t.cx, 5.56, lampZ - t.cz, 0xffd088, 13.5, 25, 1.5, t.rng() * Math.PI * 2, false);

    k.finish();
  }

  // -----------------------------------------------------------------------
  // Outdoor parts storage on the South apron of the portal block
  // -----------------------------------------------------------------------
  function buildPartsYard(t: GreenYardWorkshopBuildTarget, layout: GreenYardWorkshopLayout): void {
    const k = buildWorkshopKitInto(t, layout);
    const { X, spanX, wbox, collide, L } = k;
    const groundY = 0.14;
    const dy = groundY - GREEN_YARD_SHOP_FLOOR_Y;
    // Wheelset storage track on sleepers (z = 18.4)
    const zr = 18.4;
    {
      const [x0, x1] = spanX(4.0, 26.0);
      for (let u = 4.3; u < 26; u += 0.9) {
        const [lx, lz] = L(X(u), zr);
        k.box(mats.mahoganyWood, 0.26, 0.12, 2.2, lx, groundY + 0.06, lz);
      }
      for (const s of [-0.72, 0.72]) wbox(steelMat, x0, x1, groundY + 0.12, groundY + 0.25, zr + s - 0.04, zr + s + 0.04, 4);
      for (let u = 5.0; u < 25.5; u += 1.05) {
        if (t.rng() < 0.18) continue;
        const [lx, lz] = L(X(u), zr);
        k.addWheelset(k.bake, lx, groundY + 0.25, lz);
      }
      collide(x0, x1, zr - 1.1, zr + 1.1, -0.3, groundY + 1.1);
    }
    // Stripped car shell on timber cribbing awaiting rebuild
    {
      const shellU = 40.0;
      const zs = 22.6;
      // Shell rests on timber cribbing (no trucks); lift is measured from the shop rail height
      k.addBrokenCar(X(shellU), zs, { cribbing: true, lift: 0.5 + dy, strippedSide: -1, roofOpen: true, doorsMissing: true, brokenWindows: 0.7 });
    }
    // Spare trucks & motors
    k.addLooseBogie(X(10.5), 23.4, groundY);
    k.addLooseBogie(X(14.0), 23.4, groundY);
    k.addTractionMotor(X(17.4), 23.6, groundY);
    k.addTractionMotor(X(19.0), 23.6, groundY);
    k.addCrates(X(22.5), 24.6, groundY);
    k.addDrums(X(28.5), 24.4, 6);
    k.addShelving(X(50.0), X(55.5), 25.9, 0.8, groundY);
    k.finish();
  }

  return { buildWorkshop, buildWorkshopApron, buildPartsYard };
}
