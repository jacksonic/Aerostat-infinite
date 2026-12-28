import * as THREE from 'three';
import { ConeLightData, TrafficVehicleObstacle } from '../../types/world';
import { MaterialLibrary } from '../materials';
import {
  DynamicTrainDirectionalOccluderAppender,
  DynamicTrainOccluderAppender,
  OccluderTemplate,
  appendBoxToRaw,
  buildOccluderTemplate,
  extrudePerspectiveIntoBuffer,
  extrudeTemplateIntoBuffer,
  sphereIntersectsCone,
} from '../shadowVolumes';
import {
  SCIENCE_BASE_CENTER_X,
  SCIENCE_BASE_CENTER_Z,
  SCIENCE_JEEP_GATE_APPROACH_Z,
  SCIENCE_JEEP_ROAD_Z,
  SCIENCE_JEEP_SCRUB_START_X,
  bakeGroupToParts,
  evalScienceJeepScrubTrailZ,
  getCountryTerrainHeightAt,
} from './shared';

/**
 * Rideable Military-Science Recon Jeep ("Sector IX Recon Jeep · 09")
 *
 * Drives a continuous closed-loop circuit between:
 *   1. Sector 60 Silver Line Train Station (x = -84.0, z = -4162.4, eastbound lane of the open
 *      country dirt road immediately beside the south ramp of the East Siding Platform)
 *   2. Metropolis Proving Ground · Sector IX (x = 4202.4, z = -4190.0, central courtyard right
 *      between Bunker Alpha, Bunker Beta, and the Rotating Radar Tower)
 *
 * Route stays 100% on the existing open E-W country dirt road (z = -4165) through the outer
 * farm/scrub-mix belt, winds across a cleared roadless scrubland desert trail over 10m hills,
 * enters through Sector IX's open Main South Gate, loops smoothly around the concrete courtyard,
 * and returns westbound on the opposite lane with 20s boarding stops at both ends.
 */

export const JEEP_HALF_WIDTH = 0.90;
export const JEEP_HALF_LENGTH = 1.98;
export const JEEP_SEAT_MAX_LAT = 0.44;
export const JEEP_WHEEL_RADIUS = 0.42;

const JEEP_MAX_VISIBLE_DIST = 265.0;
const JEEP_MAX_SHADOW_DIST_SQ = 210.0 * 210.0;
const JEEP_STOP_DWELL_S = 20.0;
const JEEP_OPEN_CRUISE_SPEED = 28.0; // m/s across open country road & scrubland trail
const JEEP_COMPOUND_SPEED = 10.5;    // m/s inside Sector IX compound & turnaround loops
const JEEP_ACCEL_DIST = 48.0;        // smooth accel/decel ramp approaching/leaving stops

export interface JeepRiderState {
  x: number;
  y: number;
  z: number;
  yaw: number;
  fwdX: number;
  fwdZ: number;
  speed: number;
  atStop: 'station' | 'installation' | null;
  statusLabel: string;
}

export interface JeepBoardCandidate {
  jeepId: number;
  distance: number;
  seatSide: -1 | 1;
  vehicleLabel: string;
}

export interface ScienceJeepSystem {
  group: THREE.Group;
  update: (
    delta: number,
    elapsed: number,
    playerPos: THREE.Vector3,
    riddenJeepId: number | null,
    hideForHotel: boolean
  ) => void;
  isVisible: () => boolean;
  getRiderState: (out: JeepRiderState, jeepId?: number) => JeepRiderState;
  computeRiderEyeWorld: (relLat: number, out: THREE.Vector3, jeepId?: number) => THREE.Vector3;
  getBodyTiltQuaternion: (out: THREE.Quaternion, jeepId?: number) => boolean;
  findBoardableJeepNear: (
    px: number,
    pz: number,
    footY: number,
    maxDist?: number
  ) => JeepBoardCandidate | null;
  findNearestJeep: (
    px: number,
    pz: number,
    maxDist: number
  ) => JeepBoardCandidate | null;
  resolvePlayerCollision: (
    px: number,
    pz: number,
    footY: number,
    radius: number
  ) => { x: number; z: number } | null;
  getHeadlights: (out: ConeLightData[]) => void;
  appendVehicleObstacle: (out: TrafficVehicleObstacle[]) => void;
  appendShadowOccluders: DynamicTrainOccluderAppender;
  appendDirectionalShadowOccluders: DynamicTrainDirectionalOccluderAppender;
  dispose: () => void;
}

interface PathSample {
  x: number;
  z: number;
  s: number;
  tx: number;
  tz: number;
  speedCap: number;
}

/** Build a smooth closed circuit polyline with corner rounding and exact arc-length lookup. */
function buildJeepCircuit(): {
  samples: PathSample[];
  totalLen: number;
  stationStopS: number;
  baseStopS: number;
} {
  const rawPts: Array<{ x: number; z: number; speedCap: number; tag?: 'station' | 'base' }> = [];
  const push = (x: number, z: number, speedCap: number, tag?: 'station' | 'base') => {
    rawPts.push({ x, z, speedCap, tag });
  };

  const laneOff = 2.55;
  const cx = SCIENCE_BASE_CENTER_X; // 4200
  const cz = SCIENCE_BASE_CENTER_Z; // -4200

  // 1. Sector 60 Silver Line Station Eastbound Boarding Stop (right beside East Platform south ramp!)
  push(-84.0, SCIENCE_JEEP_ROAD_Z + laneOff, JEEP_COMPOUND_SPEED, 'station');
  push(-35.0, SCIENCE_JEEP_ROAD_Z + laneOff, 18.0);

  // 2. Eastbound along existing open E-W country dirt street (z = -4165 + 2.55)
  for (let wx = 120; wx <= SCIENCE_JEEP_SCRUB_START_X; wx += 140) {
    push(wx, SCIENCE_JEEP_ROAD_Z + laneOff, JEEP_OPEN_CRUISE_SPEED);
  }

  // 3. Eastbound across rolling roadless scrubland trail (cleared corridor!)
  const scrubSegs = 28;
  for (let i = 1; i <= scrubSegs; i++) {
    const t = i / scrubSegs;
    const wx = THREE.MathUtils.lerp(SCIENCE_JEEP_SCRUB_START_X, cx - 8.0, t);
    const wz = evalScienceJeepScrubTrailZ(wx) + laneOff;
    const sp = i > scrubSegs - 3 ? 16.0 : JEEP_OPEN_CRUISE_SPEED;
    push(wx, wz, sp);
  }

  // 4. Curve smoothly north into Sector IX Main South Gate (lx = +2.5, lz = +86) up central concrete boulevard
  push(cx + 2.5, SCIENCE_JEEP_GATE_APPROACH_Z + 1.5, 11.0);
  push(cx + 2.5, cz + 88.0, JEEP_COMPOUND_SPEED);
  push(cx + 2.5, cz + 56.0, JEEP_COMPOUND_SPEED);
  push(cx + 2.5, cz + 28.0, JEEP_COMPOUND_SPEED);
  // Sector IX Central Courtyard Boarding Stop (right between Bunker Alpha, Bunker Beta & Radar Tower!)
  push(cx + 2.5, cz + 10.0, JEEP_COMPOUND_SPEED, 'base');

  // 5. Sector IX North Courtyard Turnaround Loop (strictly inside open concrete courtyard apron!)
  push(cx + 2.5, cz - 12.0, JEEP_COMPOUND_SPEED);
  push(cx + 7.4, cz - 18.5, 8.5);
  push(cx + 6.8, cz - 25.0, 8.5);
  push(cx + 0.2, cz - 27.2, 8.5);
  push(cx - 2.5, cz - 21.5, 8.5);
  push(cx - 2.5, cz - 10.0, JEEP_COMPOUND_SPEED);

  // 6. Southbound out the Main South Gate
  push(cx - 2.5, cz + 28.0, JEEP_COMPOUND_SPEED);
  push(cx - 2.5, cz + 56.0, JEEP_COMPOUND_SPEED);
  push(cx - 2.5, cz + 88.0, JEEP_COMPOUND_SPEED);
  push(cx - 3.5, SCIENCE_JEEP_GATE_APPROACH_Z - 3.2, 11.0);

  // 7. Westbound across rolling scrubland trail (opposite north/westbound lane!)
  for (let i = scrubSegs - 1; i >= 0; i--) {
    const t = i / scrubSegs;
    const wx = THREE.MathUtils.lerp(SCIENCE_JEEP_SCRUB_START_X, cx - 10.0, t);
    const wz = evalScienceJeepScrubTrailZ(wx) - laneOff;
    const sp = i > scrubSegs - 3 ? 16.0 : JEEP_OPEN_CRUISE_SPEED;
    push(wx, wz, sp);
  }

  // 8. Westbound along existing open E-W country dirt street (z = -4165 - 2.55)
  for (let wx = SCIENCE_JEEP_SCRUB_START_X - 140; wx >= 0; wx -= 140) {
    push(wx, SCIENCE_JEEP_ROAD_Z - laneOff, JEEP_OPEN_CRUISE_SPEED);
  }
  push(-55.0, SCIENCE_JEEP_ROAD_Z - laneOff, 14.0);
  push(-84.5, SCIENCE_JEEP_ROAD_Z - laneOff, 8.0);

  // 9. Compact U-turn right inside the 12m-wide open road immediately east of Sector 60 crossing!
  push(-88.2, SCIENCE_JEEP_ROAD_Z - 1.6, 6.5);
  push(-89.3, SCIENCE_JEEP_ROAD_Z, 6.5);
  push(-88.2, SCIENCE_JEEP_ROAD_Z + 1.6, 6.5);

  // Apply 2 passes of Chaikin corner-smoothing on non-tagged corners so turns glide like silk
  let pts = rawPts;
  for (let pass = 0; pass < 2; pass++) {
    const next: typeof rawPts = [];
    const n = pts.length;
    for (let i = 0; i < n; i++) {
      const pPrev = pts[(i - 1 + n) % n];
      const pCur = pts[i];
      const pNext = pts[(i + 1) % n];
      const dPrev = Math.hypot(pCur.x - pPrev.x, pCur.z - pPrev.z);
      const dNext = Math.hypot(pNext.x - pCur.x, pNext.z - pCur.z);
      // Keep tagged stops exact and only round short/medium bends cleanly
      if (pCur.tag) {
        next.push(pCur);
        continue;
      }
      const cutPrev = Math.min(dPrev * 0.25, 10.0);
      const cutNext = Math.min(dNext * 0.25, 10.0);
      const tP = dPrev > 0.01 ? cutPrev / dPrev : 0;
      const tN = dNext > 0.01 ? cutNext / dNext : 0;
      next.push({
        x: THREE.MathUtils.lerp(pCur.x, pPrev.x, tP),
        z: THREE.MathUtils.lerp(pCur.z, pPrev.z, tP),
        speedCap: pCur.speedCap,
      });
      next.push({
        x: THREE.MathUtils.lerp(pCur.x, pNext.x, tN),
        z: THREE.MathUtils.lerp(pCur.z, pNext.z, tN),
        speedCap: pCur.speedCap,
      });
    }
    pts = next;
  }

  // Compute cumulative arc length, tangents, and exact stop arc positions
  const samples: PathSample[] = [];
  let accumS = 0;
  let stationStopS = 0;
  let baseStopS = 0;
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const pCur = pts[i];
    const pNext = pts[(i + 1) % n];
    const pPrev = pts[(i - 1 + n) % n];
    if (i > 0) {
      accumS += Math.hypot(pCur.x - pPrev.x, pCur.z - pPrev.z);
    }
    if (pCur.tag === 'station') stationStopS = accumS;
    if (pCur.tag === 'base') baseStopS = accumS;
    let dx = pNext.x - pPrev.x;
    let dz = pNext.z - pPrev.z;
    const len = Math.hypot(dx, dz) || 1;
    dx /= len;
    dz /= len;
    samples.push({
      x: pCur.x,
      z: pCur.z,
      s: accumS,
      tx: dx,
      tz: dz,
      speedCap: pCur.speedCap,
    });
  }
  const closingLen = Math.hypot(pts[0].x - pts[n - 1].x, pts[0].z - pts[n - 1].z);
  const totalLen = accumS + closingLen;

  return { samples, totalLen, stationStopS, baseStopS };
}

/** Build watertight CCW outward shadow occluder template matching the Jeep silhouette. */
function buildJeepOccluderTemplate(): OccluderTemplate {
  const pos: number[] = [];
  const idx: number[] = [];
  // Main lower armored tub & fenders
  appendBoxToRaw(pos, idx, 1.66, 0.72, 3.68, 0, 0.78, 0);
  // Front hood & slotted grille block
  appendBoxToRaw(pos, idx, 1.44, 0.44, 1.42, 0, 1.16, 1.02);
  // Windshield frame & roll-hoop canvas roof canopy
  appendBoxToRaw(pos, idx, 1.54, 0.62, 0.14, 0, 1.52, 0.36);
  appendBoxToRaw(pos, idx, 1.52, 0.14, 1.88, 0, 1.92, -0.62);
  // Rear spare tire + jerry can silhouette
  appendBoxToRaw(pos, idx, 1.18, 0.74, 0.34, 0, 0.96, -1.96);
  return buildOccluderTemplate(pos, idx);
}

/** Stenciled olive-drab military hood side plate ("SECTOR IX · 09" / "SECTOR IX · 10"). */
function createJeepStencilTexture(unitCode: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#475038';
  ctx.fillRect(0, 0, 256, 64);
  ctx.fillStyle = 'rgba(232, 228, 206, 0.88)';
  ctx.font = 'bold 26px "Courier New", monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(`SECTOR IX · ${unitCode}`, 128, 34);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Glowing warm-emerald 1930s Jeep speedometer & compass dash texture. */
function createJeepDashTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#24291e';
  ctx.fillRect(0, 0, 256, 64);
  for (const [gx, col] of [
    [54, '#8effb8'],
    [110, '#ffd47e'],
    [160, '#ffd47e'],
    [206, '#8effb8'],
  ] as const) {
    ctx.fillStyle = '#101812';
    ctx.beginPath();
    ctx.arc(gx, 32, 18, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = col;
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(gx, 32);
    ctx.lineTo(gx + 8, 22);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function createScienceJeepSystem(
  mats: MaterialLibrary,
  seed: number
): ScienceJeepSystem {
  const group = new THREE.Group();
  group.name = 'SectorIXReconJeep';

  const ownedGeos: THREE.BufferGeometry[] = [];
  const ownedMats: THREE.Material[] = [];
  const ownedTexs: THREE.Texture[] = [];
  const regGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    ownedGeos.push(g);
    return g;
  };
  const regMat = <T extends THREE.Material>(m: T): T => {
    mats.applyDistanceFade(m);
    ownedMats.push(m);
    return m;
  };
  const regTex = <T extends THREE.Texture>(t: T): T => {
    ownedTexs.push(t);
    return t;
  };

  // =========================================================================
  // 1. Owned Materials
  // =========================================================================
  const oliveBodyMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x4b553b,
      roughness: 0.78,
      metalness: 0.24,
    })
  );
  const darkOliveMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x353d2b,
      roughness: 0.84,
      metalness: 0.28,
    })
  );
  const canvasMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x8a7e62,
      roughness: 0.94,
      metalness: 0.02,
      side: THREE.DoubleSide,
    })
  );
  const steelMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x2d3133,
      roughness: 0.68,
      metalness: 0.64,
    })
  );
  const tireMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x1e2022,
      roughness: 0.94,
      metalness: 0.05,
    })
  );
  const brassMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xb6934a,
      roughness: 0.36,
      metalness: 0.80,
    })
  );
  const woodHandleMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x7b5c3b,
      roughness: 0.88,
      metalness: 0.04,
    })
  );
  const jerryCanMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x7a3426,
      roughness: 0.72,
      metalness: 0.32,
    })
  );
  const glassMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x7a96a0,
      transparent: true,
      opacity: 0.34,
      roughness: 0.14,
      metalness: 0.2,
    })
  );
  const stencilMats = ['09', '10'].map((code) => {
    const tex = regTex(createJeepStencilTexture(code));
    return regMat(
      new THREE.MeshStandardMaterial({
        map: tex,
        roughness: 0.78,
        metalness: 0.18,
      })
    );
  });
  const dashTex = regTex(createJeepDashTexture());
  const dashMat = regMat(
    new THREE.MeshStandardMaterial({
      map: dashTex,
      emissive: 0x86e8a6,
      emissiveMap: dashTex,
      emissiveIntensity: 0.75,
      roughness: 0.45,
    })
  );
  const headlampLensMat = regMat(
    new THREE.MeshBasicMaterial({
      color: 0xfff0c4,
    })
  );
  const tailLampMat = regMat(
    new THREE.MeshBasicMaterial({
      color: 0xff2e22,
    })
  );
  const antennaTipMat = regMat(
    new THREE.MeshBasicMaterial({
      color: 0xff8c28,
    })
  );

  // =========================================================================
  // 2. Build Shared 1930s Military Recon Jeep Geometries & 2 Staggered Units
  //    Local +Z = forward (hood/grille), +Y = up, +X = right (passenger side)
  // =========================================================================
  // Bake static body parts once and share across both Jeeps!
  const bodyTmp = new THREE.Group();
  const tmpGeos: THREE.BufferGeometry[] = [];
  const addB = (
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    x: number,
    y: number,
    z: number,
    rx = 0,
    ry = 0,
    rz = 0
  ) => {
    tmpGeos.push(geo);
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, rz);
    bodyTmp.add(m);
  };

  // Heavy steel ladder frame chassis & floor pan (y = 0.44..0.56)
  addB(new THREE.BoxGeometry(1.18, 0.14, 3.55), steelMat, 0, 0.46, 0);
  addB(new THREE.BoxGeometry(1.56, 0.08, 2.35), darkOliveMat, 0, 0.54, -0.45);
  // Front & rear steel bumpers with tow shackles
  addB(new THREE.BoxGeometry(1.74, 0.16, 0.14), steelMat, 0, 0.56, 1.90);
  addB(new THREE.BoxGeometry(1.66, 0.16, 0.12), steelMat, 0, 0.56, -1.86);
  for (const sx of [-0.52, 0.52]) {
    addB(new THREE.BoxGeometry(0.10, 0.14, 0.24), steelMat, sx, 0.56, 1.98);
  }

  // Flat-fender Willys-style hood & iconic vertical-slotted front military grille!
  addB(new THREE.BoxGeometry(1.26, 0.58, 1.38), oliveBodyMat, 0, 0.88, 1.05);
  addB(new THREE.BoxGeometry(1.30, 0.08, 1.40), oliveBodyMat, 0, 1.18, 1.04); // hood lid
  // Vertical slotted grille face at z = 1.75
  addB(new THREE.BoxGeometry(1.34, 0.58, 0.08), darkOliveMat, 0, 0.88, 1.74);
  for (let s = -3; s <= 3; s++) {
    addB(new THREE.BoxGeometry(0.055, 0.42, 0.10), steelMat, s * 0.12, 0.86, 1.77);
  }
  // Recessed twin round brass-rimmed headlamps + lenses
  for (const sx of [-0.54, 0.54]) {
    addB(new THREE.CylinderGeometry(0.135, 0.145, 0.14, 12), brassMat, sx, 0.96, 1.76, Math.PI * 0.5);
    addB(new THREE.CylinderGeometry(0.11, 0.11, 0.05, 12), headlampLensMat, sx, 0.96, 1.82, Math.PI * 0.5);
    // Flat protruding steel front fenders
    addB(new THREE.BoxGeometry(0.32, 0.07, 1.12), oliveBodyMat, sx * 1.46, 0.94, 1.14);
    addB(new THREE.BoxGeometry(0.06, 0.28, 0.36), oliveBodyMat, sx * 1.74, 0.82, 1.54, 0.35);
    // Running board / rocker sill
    addB(new THREE.BoxGeometry(0.22, 0.06, 1.25), steelMat, sx * 1.46, 0.46, -0.04);
  }

  // Open-sided military tub walls (cut down low at front doorways for effortless boarding!)
  for (const sx of [-1, 1] as const) {
    // Low door cutout sill
    addB(new THREE.BoxGeometry(0.10, 0.26, 0.86), oliveBodyMat, sx * 0.78, 0.68, 0.02);
    // Rear quarter tub panel + wheel arch flare
    addB(new THREE.BoxGeometry(0.12, 0.62, 1.38), oliveBodyMat, sx * 0.78, 0.86, -1.12);
    addB(new THREE.BoxGeometry(0.24, 0.08, 0.92), oliveBodyMat, sx * 0.84, 0.98, -1.14);
    // Side grab handle
    addB(new THREE.CylinderGeometry(0.02, 0.02, 0.38, 6), steelMat, sx * 0.86, 0.96, -0.58, Math.PI * 0.5);
  }
  // Rear tailgate panel
  addB(new THREE.BoxGeometry(1.56, 0.62, 0.10), oliveBodyMat, 0, 0.86, -1.78);
  // Side-mounted entrenching shovel & axe on left flank (classic WW2/interwar Jeep detail!)
  addB(new THREE.CylinderGeometry(0.022, 0.022, 1.05, 6), woodHandleMat, -0.87, 0.82, -0.15, Math.PI * 0.5 + 0.08);
  addB(new THREE.BoxGeometry(0.04, 0.20, 0.26), steelMat, -0.87, 0.86, 0.44);

  // Dashboard cowl + glowing speedometer/compass cluster + gearshift levers
  addB(new THREE.BoxGeometry(1.50, 0.48, 0.28), darkOliveMat, 0, 0.96, 0.38);
  addB(new THREE.BoxGeometry(0.76, 0.20, 0.04), dashMat, -0.18, 1.06, 0.23);
  addB(new THREE.CylinderGeometry(0.02, 0.02, 0.52, 6), steelMat, -0.02, 0.78, 0.14, -0.22);
  addB(new THREE.SphereGeometry(0.042, 8, 6), brassMat, -0.02, 1.03, 0.08);

  // Split-pane angled military Windshield Frame + clear tinted glass
  const wsTilt = -0.26;
  addB(new THREE.BoxGeometry(1.54, 0.07, 0.07), oliveBodyMat, 0, 1.24, 0.40, wsTilt);
  addB(new THREE.BoxGeometry(1.54, 0.07, 0.07), oliveBodyMat, 0, 1.74, 0.27, wsTilt);
  for (const sx of [-0.74, 0, 0.74]) {
    addB(new THREE.BoxGeometry(0.065, 0.54, 0.07), oliveBodyMat, sx, 1.49, 0.335, wsTilt);
  }
  addB(new THREE.BoxGeometry(1.42, 0.46, 0.025), glassMat, 0, 1.49, 0.335, wsTilt);

  // Front Driver & Passenger Canvas Bucket Seats + Rear Folding Bench
  for (const sx of [-0.38, 0.38]) {
    addB(new THREE.BoxGeometry(0.56, 0.14, 0.54), canvasMat, sx, 0.72, -0.24);
    addB(new THREE.BoxGeometry(0.54, 0.54, 0.12), canvasMat, sx, 1.02, -0.48, -0.16);
    addB(new THREE.BoxGeometry(0.58, 0.24, 0.56), steelMat, sx, 0.62, -0.24);
  }
  // Rear bench seat
  addB(new THREE.BoxGeometry(1.24, 0.14, 0.52), canvasMat, 0, 0.76, -1.24);
  addB(new THREE.BoxGeometry(1.24, 0.48, 0.12), canvasMat, 0, 1.04, -1.48, -0.14);

  // Tubular steel roll hoops & open-sided khaki canvas sun canopy overhead
  for (const rz of [-0.62, -1.56]) {
    for (const sx of [-0.76, 0.76]) {
      addB(new THREE.CylinderGeometry(0.026, 0.026, 0.88, 6), steelMat, sx, 1.54, rz);
    }
    addB(new THREE.CylinderGeometry(0.026, 0.026, 1.54, 6), steelMat, 0, 1.98, rz, 0, 0, Math.PI * 0.5);
  }
  // Overhead khaki canvas canopy bridging windshield header to rear bow (leaves all 4 sides open for panoramic view!)
  addB(new THREE.BoxGeometry(1.52, 0.05, 1.88), canvasMat, 0, 1.98, -0.64, 0.06);

  // Rear full-size spare knobby tire + strapped steel Jerry Can + glowing taillights
  addB(new THREE.CylinderGeometry(0.39, 0.39, 0.24, 14), tireMat, 0.28, 0.94, -1.94, Math.PI * 0.5);
  addB(new THREE.CylinderGeometry(0.20, 0.20, 0.26, 10), oliveBodyMat, 0.28, 0.94, -1.94, Math.PI * 0.5);
  addB(new THREE.BoxGeometry(0.36, 0.48, 0.20), jerryCanMat, -0.42, 0.94, -1.92);
  addB(new THREE.BoxGeometry(0.38, 0.06, 0.22), steelMat, -0.42, 0.94, -1.92);
  for (const sx of [-0.66, 0.66]) {
    addB(new THREE.CylinderGeometry(0.065, 0.065, 0.06, 8), tailLampMat, sx, 0.72, -1.84, Math.PI * 0.5);
  }

  const bodyParts = bakeGroupToParts(bodyTmp, regGeo);
  for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();

  // Shared per-unit animated sub-part geometries
  const stencilPlateGeo = regGeo(new THREE.BoxGeometry(0.02, 0.22, 0.92));
  const steerColGeo = regGeo(new THREE.CylinderGeometry(0.032, 0.036, 0.44, 8));
  const steerRimGeo = regGeo(new THREE.TorusGeometry(0.20, 0.022, 6, 16));
  const steerSpokeGeo = regGeo(new THREE.BoxGeometry(0.022, 0.38, 0.018));
  const antRodGeo = regGeo(new THREE.CylinderGeometry(0.008, 0.022, 2.45, 6));
  const antTipGeo = regGeo(new THREE.SphereGeometry(0.045, 8, 6));
  const beamGeo = regGeo(new THREE.ConeGeometry(2.6, 15.0, 12, 1, true));
  beamGeo.translate(0, -7.5, 0);
  beamGeo.rotateX(-Math.PI * 0.5);
  const wheelGeo = regGeo(new THREE.CylinderGeometry(JEEP_WHEEL_RADIUS, JEEP_WHEEL_RADIUS, 0.28, 16));
  wheelGeo.rotateZ(Math.PI * 0.5);
  const rimGeo = regGeo(new THREE.CylinderGeometry(0.22, 0.22, 0.295, 10));
  rimGeo.rotateZ(Math.PI * 0.5);
  const hubGeo = regGeo(new THREE.CylinderGeometry(0.08, 0.08, 0.32, 8));
  hubGeo.rotateZ(Math.PI * 0.5);

  const wheelOffsets: Array<[number, number, boolean]> = [
    [-0.84, 1.24, true],   // FL
    [0.84, 1.24, true],    // FR
    [-0.84, -1.18, false], // RL
    [0.84, -1.18, false],  // RR
  ];

  // =========================================================================
  // 3. Circuit Simulation State (2 Staggered Recon Jeeps: Unit 09 & Unit 10)
  // =========================================================================
  const circuit = buildJeepCircuit();
  const { samples, totalLen, stationStopS, baseStopS } = circuit;
  const jeepOccluderTemplate = buildJeepOccluderTemplate();

  interface JeepUnit {
    id: number;
    unitCode: string;
    vehicleLabel: string;
    jeepRoot: THREE.Group;
    bodyPivot: THREE.Group;
    steeringPivot: THREE.Group;
    antennaPivot: THREE.Group;
    wheelSteerPivots: THREE.Group[];
    wheelSpinMeshes: THREE.Group[];
    curS: number;
    dwellRemaining: number;
    currentStop: 'station' | 'installation' | null;
    lastStopVisited: 'station' | 'installation';
    curSpeed: number;
    wheelSpinRad: number;
    steerAngle: number;
    curX: number;
    curY: number;
    curZ: number;
    curYaw: number;
    curFwdX: number;
    curFwdZ: number;
    smoothPitch: number;
    smoothRoll: number;
    visibleCached: boolean;
    headlightL: ConeLightData;
    headlightR: ConeLightData;
  }

  const sampleAtS = (sRaw: number, out: { x: number; z: number; tx: number; tz: number; speedCap: number }) => {
    const s = ((sRaw % totalLen) + totalLen) % totalLen;
    let lo = 0;
    let hi = samples.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (samples[mid].s <= s) lo = mid;
      else hi = mid - 1;
    }
    const a = samples[lo];
    const nextIdx = (lo + 1) % samples.length;
    const b = samples[nextIdx];
    const segLen = nextIdx === 0 ? totalLen - a.s : b.s - a.s;
    const t = segLen > 1e-4 ? THREE.MathUtils.clamp((s - a.s) / segLen, 0, 1) : 0;
    out.x = THREE.MathUtils.lerp(a.x, b.x, t);
    out.z = THREE.MathUtils.lerp(a.z, b.z, t);
    let tx = THREE.MathUtils.lerp(a.tx, b.tx, t);
    let tz = THREE.MathUtils.lerp(a.tz, b.tz, t);
    const tl = Math.hypot(tx, tz) || 1;
    tx /= tl;
    tz /= tl;
    out.tx = tx;
    out.tz = tz;
    out.speedCap = THREE.MathUtils.lerp(a.speedCap, b.speedCap, t);
  };

  const forwardDist = (fromS: number, toS: number): number => {
    const d = (toS - fromS) % totalLen;
    return d < 0 ? d + totalLen : d;
  };

  const _initSample = { x: 0, z: 0, tx: 0, tz: -1, speedCap: 10 };

  const spawnJeepUnit = (
    id: number,
    unitCode: string,
    startStop: 'station' | 'installation',
    startDwellS: number
  ): JeepUnit => {
    const jeepRoot = new THREE.Group();
    const bodyPivot = new THREE.Group();
    jeepRoot.add(bodyPivot);
    group.add(jeepRoot);

    for (let i = 0; i < bodyParts.length; i++) {
      const m = new THREE.Mesh(bodyParts[i].geo, bodyParts[i].mat);
      m.receiveShadow = true;
      bodyPivot.add(m);
    }

    // Per-unit stenciled hood side plates ("SECTOR IX · 09" / "SECTOR IX · 10")
    const sMat = stencilMats[id % stencilMats.length];
    for (const sx of [0.64, -0.64]) {
      const plate = new THREE.Mesh(stencilPlateGeo, sMat);
      plate.position.set(sx, 1.02, 1.06);
      plate.receiveShadow = true;
      bodyPivot.add(plate);
    }

    // Animated Steering Wheel
    const steeringPivot = new THREE.Group();
    steeringPivot.position.set(-0.38, 1.12, 0.16);
    steeringPivot.rotation.x = 0.62;
    const colMesh = new THREE.Mesh(steerColGeo, steelMat);
    colMesh.rotation.x = Math.PI * 0.5;
    colMesh.position.z = 0.22;
    steeringPivot.add(colMesh);
    steeringPivot.add(new THREE.Mesh(steerRimGeo, steelMat));
    for (let sp = 0; sp < 3; sp++) {
      const spoke = new THREE.Mesh(steerSpokeGeo, brassMat);
      spoke.rotation.z = (sp / 3) * Math.PI;
      steeringPivot.add(spoke);
    }
    bodyPivot.add(steeringPivot);

    // Flexible 2.5m Rear Whip Radio Antenna
    const antennaPivot = new THREE.Group();
    antennaPivot.position.set(-0.78, 1.18, -1.72);
    const antRod = new THREE.Mesh(antRodGeo, steelMat);
    antRod.position.y = 1.225;
    antennaPivot.add(antRod);
    const antTip = new THREE.Mesh(antTipGeo, antennaTipMat);
    antTip.position.y = 2.46;
    antennaPivot.add(antTip);
    bodyPivot.add(antennaPivot);

    // Volumetric headlight glow cones attached to front lamps
    for (const sx of [-0.54, 0.54]) {
      const beam = new THREE.Mesh(beamGeo, mats.carHeadlightBeam);
      beam.position.set(sx, 0.95, 1.88);
      beam.renderOrder = 3;
      bodyPivot.add(beam);
    }

    // 4 Rugged Knobby Off-Road Wheels
    const wheelSteerPivots: THREE.Group[] = [];
    const wheelSpinMeshes: THREE.Group[] = [];
    for (const [wx, wz, isFront] of wheelOffsets) {
      const steerGrp = new THREE.Group();
      steerGrp.position.set(wx, JEEP_WHEEL_RADIUS, wz);
      const spinGrp = new THREE.Group();
      spinGrp.add(new THREE.Mesh(wheelGeo, tireMat));
      spinGrp.add(new THREE.Mesh(rimGeo, oliveBodyMat));
      spinGrp.add(new THREE.Mesh(hubGeo, brassMat));
      steerGrp.add(spinGrp);
      jeepRoot.add(steerGrp);
      if (isFront) wheelSteerPivots.push(steerGrp);
      wheelSpinMeshes.push(spinGrp);
    }

    const startS = startStop === 'installation' ? baseStopS : stationStopS;
    sampleAtS(startS, _initSample);
    const startY = getCountryTerrainHeightAt(seed, _initSample.x, _initSample.z);

    const makeHeadlight = (lampIdx: number): ConeLightData => ({
      id: `science_jeep_${id}_hl_${lampIdx}`,
      origin: new THREE.Vector3(),
      direction: new THREE.Vector3(0, -0.1, 1),
      cosInner: Math.cos(0.32),
      cosOuter: Math.cos(0.58),
      sinOuter: Math.sin(0.58),
      range: 46.0,
      color: 0xffebb8,
      intensity: 1.65,
      isUnderground: false,
    });

    return {
      id,
      unitCode,
      vehicleLabel: `Sector IX Recon Jeep · ${unitCode}`,
      jeepRoot,
      bodyPivot,
      steeringPivot,
      antennaPivot,
      wheelSteerPivots,
      wheelSpinMeshes,
      curS: startS,
      dwellRemaining: startDwellS,
      currentStop: startStop,
      lastStopVisited: startStop,
      curSpeed: 0,
      wheelSpinRad: 0,
      steerAngle: 0,
      curX: _initSample.x,
      curY: startY,
      curZ: _initSample.z,
      curYaw: Math.atan2(_initSample.tx, _initSample.tz),
      curFwdX: _initSample.tx,
      curFwdZ: _initSample.tz,
      smoothPitch: 0,
      smoothRoll: 0,
      visibleCached: false,
      headlightL: makeHeadlight(0),
      headlightR: makeHeadlight(1),
    };
  };

  // Start Unit 09 at Sector IX Courtyard and Unit 10 at Sector 60 Silver Line Station (180° apart!)
  // so boarding is immediately available at both termini and service frequency is doubled!
  const units: JeepUnit[] = [
    spawnJeepUnit(0, '09', 'installation', 14.0),
    spawnJeepUnit(1, '10', 'station', 14.0),
  ];

  let anyVisibleCached = false;

  const _sCur = { x: 0, z: 0, tx: 0, tz: -1, speedCap: 10 };
  const _sAhead = { x: 0, z: 0, tx: 0, tz: -1, speedCap: 10 };
  const _hlLocal = new THREE.Vector3();
  const _hlDirLocal = new THREE.Vector3(0, -0.12, 1).normalize();
  const _hlRotMat = new THREE.Matrix3();
  const _bodyWorldQuat = new THREE.Quaternion();
  const _bodyEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  const _yAxis = new THREE.Vector3(0, 1, 0);

  const getUnit = (jeepId = 0): JeepUnit => units[jeepId] ?? units[0];

  const update = (
    delta: number,
    elapsed: number,
    playerPos: THREE.Vector3,
    riddenJeepId: number | null,
    hideForHotel: boolean
  ) => {
    const dt = Math.min(delta, 0.1);
    let anyVis = false;

    // Pulse tiny amber/red whip antenna beacon shared across fleet
    const tipPulse = 0.55 + 0.45 * Math.sin(elapsed * 3.8);
    antennaTipMat.color.setRGB(1.0 * tipPulse, 0.48 * tipPulse, 0.14 * tipPulse);

    for (let uIdx = 0; uIdx < units.length; uIdx++) {
      const u = units[uIdx];
      const isRidden = riddenJeepId === u.id;

      // 1. Advance along the closed circuit with smooth stops at Sector 60 Station & Sector IX Courtyard
      if (u.dwellRemaining > 0) {
        u.dwellRemaining = Math.max(0, u.dwellRemaining - dt);
        u.curSpeed = 0;
        if (u.dwellRemaining <= 0) {
          u.currentStop = null;
        }
      } else {
        sampleAtS(u.curS, _sCur);
        const nextStopS = u.lastStopVisited === 'installation' ? stationStopS : baseStopS;
        const distToStop = forwardDist(u.curS, nextStopS);
        const distFromPrev = forwardDist(
          u.lastStopVisited === 'installation' ? baseStopS : stationStopS,
          u.curS
        );

        const accelFactor = THREE.MathUtils.clamp(Math.sqrt((distFromPrev + 2.0) / JEEP_ACCEL_DIST), 0.18, 1.0);
        const brakeFactor = THREE.MathUtils.clamp(Math.sqrt(distToStop / JEEP_ACCEL_DIST), 0.12, 1.0);
        const targetSpeed = _sCur.speedCap * Math.min(accelFactor, brakeFactor);
        const maxAccel = targetSpeed > u.curSpeed ? 9.5 : 14.0;
        u.curSpeed += THREE.MathUtils.clamp(targetSpeed - u.curSpeed, -maxAccel * dt, maxAccel * dt);
        const step = Math.max(0, u.curSpeed * dt);

        if (step >= distToStop - 0.15 && distToStop < 18.0) {
          u.curS = nextStopS;
          u.curSpeed = 0;
          u.dwellRemaining = JEEP_STOP_DWELL_S;
          u.currentStop = u.lastStopVisited === 'installation' ? 'station' : 'installation';
          u.lastStopVisited = u.currentStop;
        } else {
          u.curS = (u.curS + step) % totalLen;
        }
      }

      // 2. Sample exact position, heading, curvature & 4-wheel terrain heights
      sampleAtS(u.curS, _sCur);
      sampleAtS(u.curS + 4.5, _sAhead);
      u.curX = _sCur.x;
      u.curZ = _sCur.z;
      u.curFwdX = _sCur.tx;
      u.curFwdZ = _sCur.tz;
      u.curYaw = Math.atan2(u.curFwdX, u.curFwdZ);

      const sideX = -u.curFwdZ;
      const sideZ = u.curFwdX;

      const hFL = getCountryTerrainHeightAt(seed, u.curX + u.curFwdX * 1.24 - sideX * 0.84, u.curZ + u.curFwdZ * 1.24 - sideZ * 0.84);
      const hFR = getCountryTerrainHeightAt(seed, u.curX + u.curFwdX * 1.24 + sideX * 0.84, u.curZ + u.curFwdZ * 1.24 + sideZ * 0.84);
      const hRL = getCountryTerrainHeightAt(seed, u.curX - u.curFwdX * 1.18 - sideX * 0.84, u.curZ - u.curFwdZ * 1.18 - sideZ * 0.84);
      const hRR = getCountryTerrainHeightAt(seed, u.curX - u.curFwdX * 1.18 + sideX * 0.84, u.curZ - u.curFwdZ * 1.18 + sideZ * 0.84);
      u.curY = 0.25 * (hFL + hFR + hRL + hRR) + 0.025;

      const frontY = 0.5 * (hFL + hFR);
      const rearY = 0.5 * (hRL + hRR);
      const leftY = 0.5 * (hFL + hRL);
      const rightY = 0.5 * (hFR + hRR);
      const targetPitch = -Math.atan2(frontY - rearY, 2.42);
      const targetRoll = Math.atan2(rightY - leftY, 1.68);

      const yawAhead = Math.atan2(_sAhead.tx, _sAhead.tz);
      const dYaw = Math.atan2(Math.sin(yawAhead - u.curYaw), Math.cos(yawAhead - u.curYaw));
      const targetSteer = THREE.MathUtils.clamp(dYaw * 2.2, -0.52, 0.52);
      u.steerAngle = THREE.MathUtils.lerp(u.steerAngle, targetSteer, Math.min(1, dt * 8.0));

      const speedNorm = THREE.MathUtils.clamp(u.curSpeed / JEEP_OPEN_CRUISE_SPEED, 0, 1);
      const phase = u.id * 1.7;
      const bumpRoll =
        speedNorm * (0.014 * Math.sin(elapsed * 9.2 + phase) + 0.009 * Math.cos(elapsed * 15.6 + phase)) -
        u.steerAngle * speedNorm * 0.06;
      const bumpPitch = speedNorm * 0.011 * Math.sin(elapsed * 11.4 + phase);
      const idleHeave =
        0.005 * Math.sin(elapsed * 26.0 + phase) + speedNorm * 0.024 * Math.sin(elapsed * 13.2 + phase);

      u.smoothPitch = THREE.MathUtils.lerp(u.smoothPitch, targetPitch + bumpPitch, Math.min(1, dt * 10.0));
      u.smoothRoll = THREE.MathUtils.lerp(u.smoothRoll, targetRoll + bumpRoll, Math.min(1, dt * 10.0));

      // 3. Visibility & transform updates
      const distSq = (u.curX - playerPos.x) ** 2 + (u.curZ - playerPos.z) ** 2;
      const vis = !hideForHotel && (isRidden || distSq <= JEEP_MAX_VISIBLE_DIST * JEEP_MAX_VISIBLE_DIST);
      u.visibleCached = vis;
      u.jeepRoot.visible = vis;
      if (!vis) continue;
      anyVis = true;

      u.jeepRoot.position.set(u.curX, u.curY, u.curZ);
      u.jeepRoot.rotation.set(0, u.curYaw, 0);
      u.bodyPivot.position.set(0, idleHeave, 0);
      u.bodyPivot.rotation.set(u.smoothPitch, 0, u.smoothRoll, 'YXZ');

      // Spin wheels & steer front wheels + steering wheel + whip antenna sway
      u.wheelSpinRad += (u.curSpeed * dt) / JEEP_WHEEL_RADIUS;
      for (let i = 0; i < u.wheelSpinMeshes.length; i++) {
        u.wheelSpinMeshes[i].rotation.x = u.wheelSpinRad;
      }
      for (let i = 0; i < u.wheelSteerPivots.length; i++) {
        u.wheelSteerPivots[i].rotation.y = u.steerAngle;
      }
      u.steeringPivot.rotation.z = -u.steerAngle * 2.4;
      u.antennaPivot.rotation.x = -speedNorm * 0.32 + Math.sin(elapsed * 7.5 + phase) * (0.04 + speedNorm * 0.09);
      u.antennaPivot.rotation.z = Math.cos(elapsed * 5.8 + phase) * (0.03 + speedNorm * 0.06) + u.steerAngle * 0.25;

      u.jeepRoot.updateMatrixWorld(true);

      // 4. Update world-space headlight cones from bodyPivot.matrixWorld
      _hlRotMat.setFromMatrix4(u.bodyPivot.matrixWorld);
      const updateHl = (hl: ConeLightData, sx: number) => {
        _hlLocal.set(sx, 0.96, 1.92).applyMatrix4(u.bodyPivot.matrixWorld);
        hl.origin.copy(_hlLocal);
        hl.direction.copy(_hlDirLocal).applyMatrix3(_hlRotMat).normalize();
      };
      updateHl(u.headlightL, -0.54);
      updateHl(u.headlightR, 0.54);
    }

    anyVisibleCached = anyVis;
    group.visible = anyVis;
  };

  const getStatusLabel = (u: JeepUnit): string => {
    if (u.currentStop === 'station') {
      return `${u.vehicleLabel} · At Sector 60 Silver Line Station`;
    }
    if (u.currentStop === 'installation') {
      return `${u.vehicleLabel} · At Sector IX Installation`;
    }
    return u.lastStopVisited === 'installation'
      ? `${u.vehicleLabel} · Bound for Sector 60 Silver Line`
      : `${u.vehicleLabel} · Bound for Sector IX Installation`;
  };

  const getRiderState = (out: JeepRiderState, jeepId = 0): JeepRiderState => {
    const u = getUnit(jeepId);
    out.x = u.curX;
    out.y = u.curY;
    out.z = u.curZ;
    out.yaw = u.curYaw;
    out.fwdX = u.curFwdX;
    out.fwdZ = u.curFwdZ;
    out.speed = u.curSpeed;
    out.atStop = u.currentStop;
    out.statusLabel = getStatusLabel(u);
    return out;
  };

  const computeRiderEyeWorld = (relLat: number, out: THREE.Vector3, jeepId = 0): THREE.Vector3 => {
    const u = getUnit(jeepId);
    if (!u.visibleCached) {
      u.jeepRoot.position.set(u.curX, u.curY, u.curZ);
      u.jeepRoot.rotation.set(0, u.curYaw, 0);
      u.bodyPivot.position.set(0, 0, 0);
      u.bodyPivot.rotation.set(u.smoothPitch, 0, u.smoothRoll, 'YXZ');
      u.jeepRoot.updateMatrixWorld(true);
    }
    out.set(THREE.MathUtils.clamp(relLat, -JEEP_SEAT_MAX_LAT, JEEP_SEAT_MAX_LAT), 1.56, -0.22);
    out.applyMatrix4(u.bodyPivot.matrixWorld);
    return out;
  };

  const getBodyTiltQuaternion = (out: THREE.Quaternion, jeepId = 0): boolean => {
    const u = getUnit(jeepId);
    _bodyEuler.set(u.smoothPitch * 0.72, 0, u.smoothRoll * 0.72, 'YXZ');
    _bodyWorldQuat.setFromAxisAngle(_yAxis, u.curYaw);
    out.setFromEuler(_bodyEuler);
    out.premultiply(_bodyWorldQuat);
    _bodyWorldQuat.invert();
    out.multiply(_bodyWorldQuat);
    return true;
  };

  const findBoardableJeepNear = (
    px: number,
    pz: number,
    footY: number,
    maxDist = 4.6
  ): JeepBoardCandidate | null => {
    let best: JeepBoardCandidate | null = null;
    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      if (!u.visibleCached) continue;
      if (Math.abs(footY - u.curY) > 2.4) continue;
      const dx = px - u.curX;
      const dz = pz - u.curZ;
      const dist = Math.hypot(dx, dz);
      if (dist > maxDist) continue;
      if (!best || dist < best.distance) {
        const sideX = -u.curFwdZ;
        const sideZ = u.curFwdX;
        const lat = dx * sideX + dz * sideZ;
        best = {
          jeepId: u.id,
          distance: dist,
          seatSide: lat >= 0 ? 1 : -1,
          vehicleLabel: u.vehicleLabel,
        };
      }
    }
    return best;
  };

  const findNearestJeep = (
    px: number,
    pz: number,
    maxDist: number
  ): JeepBoardCandidate | null => {
    let best: JeepBoardCandidate | null = null;
    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      const dx = px - u.curX;
      const dz = pz - u.curZ;
      const dist = Math.hypot(dx, dz);
      if (dist > maxDist) continue;
      if (!best || dist < best.distance) {
        const sideX = -u.curFwdZ;
        const sideZ = u.curFwdX;
        const lat = dx * sideX + dz * sideZ;
        best = {
          jeepId: u.id,
          distance: dist,
          seatSide: lat >= 0 ? 1 : -1,
          vehicleLabel: u.vehicleLabel,
        };
      }
    }
    return best;
  };

  const resolvePlayerCollision = (
    px: number,
    pz: number,
    footY: number,
    radius: number
  ): { x: number; z: number } | null => {
    let curPx = px;
    let curPz = pz;
    let collided = false;
    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      if (!u.visibleCached) continue;
      if (footY > u.curY + 2.1 || footY + 1.8 < u.curY - 0.2) continue;
      const dx = curPx - u.curX;
      const dz = curPz - u.curZ;
      const sideX = -u.curFwdZ;
      const sideZ = u.curFwdX;
      const along = dx * u.curFwdX + dz * u.curFwdZ;
      const lat = dx * sideX + dz * sideZ;
      const limA = JEEP_HALF_LENGTH + radius;
      const limL = JEEP_HALF_WIDTH + radius;
      if (Math.abs(along) >= limA || Math.abs(lat) >= limL) continue;
      const penA = limA - Math.abs(along);
      const penL = limL - Math.abs(lat);
      if (penL <= penA) {
        const sgn = lat >= 0 ? 1 : -1;
        curPx += sideX * sgn * penL;
        curPz += sideZ * sgn * penL;
      } else {
        const sgn = along >= 0 ? 1 : -1;
        curPx += u.curFwdX * sgn * penA;
        curPz += u.curFwdZ * sgn * penA;
      }
      collided = true;
    }
    return collided ? { x: curPx, z: curPz } : null;
  };

  const getHeadlights = (out: ConeLightData[]): void => {
    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      if (!u.visibleCached) continue;
      out.push(u.headlightL, u.headlightR);
    }
  };

  const appendVehicleObstacle = (out: TrafficVehicleObstacle[]): void => {
    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      if (!u.visibleCached) continue;
      out.push({
        id: `science_jeep_${u.unitCode}`,
        kind: 'car',
        x: u.curX,
        z: u.curZ,
        fwdX: u.curFwdX,
        fwdZ: u.curFwdZ,
        halfLen: JEEP_HALF_LENGTH,
        halfWidth: JEEP_HALF_WIDTH,
        speedMps: u.curSpeed,
        priority: 1,
      });
    }
  };

  const appendShadowOccluders: DynamicTrainOccluderAppender = (
    cone,
    extrudeDist,
    bias,
    getBuffer,
    ptr
  ) => {
    if (!anyVisibleCached) return ptr;
    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      if (!u.visibleCached) continue;
      if (cone.id === u.headlightL.id || cone.id === u.headlightR.id) continue;
      if (!sphereIntersectsCone(u.curX, u.curY + 1.0, u.curZ, 2.6, cone)) continue;
      const buf = getBuffer(ptr + jeepOccluderTemplate.maxOutputTriangles * 9);
      ptr = extrudePerspectiveIntoBuffer(
        jeepOccluderTemplate,
        u.bodyPivot.matrixWorld,
        cone.origin,
        extrudeDist,
        bias,
        buf,
        ptr
      );
    }
    return ptr;
  };

  const appendDirectionalShadowOccluders: DynamicTrainDirectionalOccluderAppender = (
    lightDir,
    extrudeDist,
    bias,
    cameraPos,
    getBuffer,
    ptr
  ) => {
    if (!anyVisibleCached) return ptr;
    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      if (!u.visibleCached) continue;
      const dx = u.curX - cameraPos.x;
      const dz = u.curZ - cameraPos.z;
      if (dx * dx + dz * dz > JEEP_MAX_SHADOW_DIST_SQ) continue;
      const buf = getBuffer(ptr + jeepOccluderTemplate.maxOutputTriangles * 9);
      ptr = extrudeTemplateIntoBuffer(
        jeepOccluderTemplate,
        u.bodyPivot.matrixWorld,
        lightDir,
        extrudeDist,
        bias,
        buf,
        ptr
      );
    }
    return ptr;
  };

  const dispose = () => {
    for (let i = 0; i < ownedGeos.length; i++) ownedGeos[i].dispose();
    for (let i = 0; i < ownedMats.length; i++) ownedMats[i].dispose();
    for (let i = 0; i < ownedTexs.length; i++) ownedTexs[i].dispose();
  };

  return {
    group,
    update,
    isVisible: () => anyVisibleCached,
    getRiderState,
    computeRiderEyeWorld,
    getBodyTiltQuaternion,
    findBoardableJeepNear,
    findNearestJeep,
    resolvePlayerCollision,
    getHeadlights,
    appendVehicleObstacle,
    appendShadowOccluders,
    appendDirectionalShadowOccluders,
    dispose,
  };
}
