import * as THREE from 'three';
import { ConeLightData } from '../../types/world';
import { MaterialLibrary } from '../materials';
import {
  DynamicTrainDirectionalOccluderAppender,
  DynamicTrainOccluderAppender,
  OccluderTemplate,
  UNIT_BOX_OCCLUDER,
  appendBoxToRaw,
  buildOccluderTemplate,
  extrudePerspectiveIntoBuffer,
  extrudeTemplateIntoBuffer,
  sphereIntersectsCone,
} from '../shadowVolumes';
import { GRID_STEP } from './shared';
import {
  WEST_RAIL_CAB_FLOOR_STEP,
  WEST_RAIL_CAR_SPECS,
  WEST_RAIL_FLOOR_Y,
  WEST_RAIL_HEAD_Y,
  WEST_RAIL_X,
  WestRailTrainState,
  evalWestRailGradeCrossingState,
  evalWestRailTrackX,
  evalWestRailTrainById,
  findActiveWestRailTrainIds,
} from './westRailNetwork';

/**
 * Refined +33% Enlarged Luxury 1930s Silver Streamliner Diesel Train System
 * ("Silver Zephyr · West Express") + Animated Level Grade Crossing Gates & Lights.
 *
 * Full mainline scale (4.48m wide, ~5.82m tall, 73.3m 4-car articulated consist),
 * with smooth curved turtle-back aerodynamic roofs (zero cylinder roofs), sealed hull
 * joints, sculpted 3D rounded bulldog locomotive noses, rich Art Deco exterior & interior
 * details, and walkable end-to-end interiors:
 *   Car 0 (North): 1930s EMD E-unit rounded bulldog-nose diesel locomotive (engine hallway + panoramic cab)
 *   Car 1:         Luxury fluted-silver Dining Coach (pierced windows, openable vestibule doors, linen booths)
 *   Car 2:         Luxury fluted-silver Parlor-Observation Lounge (club chairs, cocktail bar, brass lamps)
 *   Car 3 (South): 1930s EMD E-unit rounded bulldog-nose diesel locomotive (reversed)
 *
 * Also manages pooled animated level grade-crossing assemblies (black-and-white striped
 * lowering crossing arms, "RAILROAD CROSSING" crossbucks, and alternating flashing red lights)
 * at all open E-W street crossings along the West Rail corridor.
 */

export interface WestRailCarPose {
  trainId: number;
  carIdx: number; // 0 = north EMD loco, 1 = diner, 2 = lounge, 3 = south EMD loco
  centerX: number;
  centerY: number;
  centerZ: number;
  fwdX: number;
  fwdZ: number;
  sideX: number;
  sideZ: number;
  yaw: number;
  length: number;
  halfWidth: number;
  doorOpen: number;
  dir: 1 | -1;
  terminalTrack: 0 | 1;
  atStationIdx: number;
  statusLabel: string;
}

export interface WestRailSystem {
  group: THREE.Group;
  update: (elapsed: number, focusPos: THREE.Vector3, frustum?: THREE.Frustum) => void;
  getTrainStateById: (trainId: number, elapsed: number, out?: WestRailTrainState) => WestRailTrainState;
  getCarPoseById: (trainId: number, carIdx: number, elapsed: number, out?: WestRailCarPose) => WestRailCarPose;
  findBoardableCarNear: (
    wx: number,
    wy: number,
    wz: number,
    elapsed: number,
    maxDist?: number
  ) => WestRailCarPose | null;
  isOpenDoorAt: (carIdx: number, relAlong: number, doorOpen: number) => number | null;
  resolveExteriorCollision: (
    wx: number,
    wy: number,
    wz: number,
    playerRadius: number,
    elapsed: number
  ) => { x: number; z: number } | null;
  getHeadlights: (out: ConeLightData[]) => void;
  getInteriorLights: (out: ConeLightData[]) => void;
  appendShadowOccluders: DynamicTrainOccluderAppender;
  appendDirectionalShadowOccluders: DynamicTrainDirectionalOccluderAppender;
  dispose: () => void;
}

function makeFlutedSilverTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#dde3eb';
  ctx.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y += 8) {
    ctx.fillStyle = '#fafcff';
    ctx.fillRect(0, y, 256, 2);
    ctx.fillStyle = '#d1d9e4';
    ctx.fillRect(0, y + 2, 256, 2);
    ctx.fillStyle = '#8793a4';
    ctx.fillRect(0, y + 4, 256, 2);
    ctx.fillStyle = '#bfc8d4';
    ctx.fillRect(0, y + 6, 256, 2);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(5, 1);
  return tex;
}

function makeLouverGrilleTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 64;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#232930';
  ctx.fillRect(0, 0, 128, 64);
  for (let y = 4; y < 60; y += 6) {
    ctx.fillStyle = '#cfd8e2';
    ctx.fillRect(4, y, 120, 2);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

function makeGateArmStripeTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#f4f2eb';
  ctx.fillRect(0, 0, 256, 64);
  ctx.fillStyle = '#181a1d';
  for (let x = -64; x < 320; x += 32) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + 16, 0);
    ctx.lineTo(x + 36, 64);
    ctx.lineTo(x + 20, 64);
    ctx.closePath();
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.repeat.set(2, 1);
  return tex;
}

function makeCrossbuckTexture(label: string): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#f5f3ec';
  ctx.fillRect(0, 0, 256, 64);
  ctx.strokeStyle = '#15171a';
  ctx.lineWidth = 5;
  ctx.strokeRect(3, 3, 250, 58);
  ctx.fillStyle = '#15171a';
  ctx.font = 'bold 34px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, 128, 34);
  return new THREE.CanvasTexture(c);
}

function makeNumberboardTexture(text: string): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 64;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#161a20';
  ctx.fillRect(0, 0, 128, 64);
  ctx.strokeStyle = '#d4dce6';
  ctx.lineWidth = 4;
  ctx.strokeRect(4, 4, 120, 56);
  ctx.fillStyle = '#fff3cf';
  ctx.font = 'bold 36px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 64, 34);
  return new THREE.CanvasTexture(c);
}

/**
 * Evaluates a smooth aerodynamic 1930s streamliner turtle-back roof arch height
 * y(u) for normalized lateral coordinate u ∈ [-1, 1].
 * Curves gently across the crown and rolls smoothly down into rounded eaves
 * that tuck cleanly over the upper side walls with zero sharp corners or gaps.
 */
function evalStreamlinerRoofArchY(u: number, rise: number, eaveDrop: number): number {
  const au = Math.min(1, Math.abs(u));
  // Smooth superelliptical turtle-back arch: flat broad crown + rounded eave shoulder
  const arch = Math.pow(Math.max(0, 1 - Math.pow(au, 2.55)), 0.56);
  return arch * rise - eaveDrop * Math.pow(au, 4.0);
}

/**
 * Extruded smooth curved streamliner roof shell with solid closed end-cap crowns
 * (replaces the old faceted CylinderGeometry roof). Centered on Z ∈ [-length/2, +length/2],
 * baseline y = 0 sits at the top of the side walls (eaves tuck down by eaveDrop to seal!).
 */
function createStreamlinerRoofGeo(
  halfW: number,
  rise: number,
  length: number,
  eaveDrop = 0.14
): THREE.ExtrudeGeometry {
  const segs = 28;
  const shape = new THREE.Shape();
  const outerHalfW = halfW + 0.035;
  shape.moveTo(-outerHalfW, -eaveDrop);
  for (let i = 0; i <= segs; i++) {
    const u = -1 + (2 * i) / segs;
    const x = u * outerHalfW;
    const y = evalStreamlinerRoofArchY(u, rise, eaveDrop);
    shape.lineTo(x, y);
  }
  shape.lineTo(outerHalfW, -eaveDrop);
  // Subtle concave inner ceiling vault (solidly closes the cross-section while leaving interior headroom!)
  const innerHalfW = halfW - 0.22;
  const innerRise = rise * 0.52;
  for (let i = segs; i >= 0; i--) {
    const u = -1 + (2 * i) / segs;
    const x = u * innerHalfW;
    const y = Math.max(-0.04, evalStreamlinerRoofArchY(u, innerRise, 0.04));
    shape.lineTo(x, y);
  }
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: length,
    bevelEnabled: false,
    curveSegments: 1,
  });
  geo.translate(0, 0, -length * 0.5);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Solid end-cap arch bulkhead closing the roof cavity above the vertical end walls
 * so zero interior gaps are ever visible from outside or inside.
 */
function createRoofEndCapGeo(halfW: number, rise: number, thickness = 0.18): THREE.ExtrudeGeometry {
  const segs = 24;
  const shape = new THREE.Shape();
  shape.moveTo(-halfW, -0.08);
  for (let i = 0; i <= segs; i++) {
    const u = -1 + (2 * i) / segs;
    shape.lineTo(u * halfW, evalStreamlinerRoofArchY(u, rise - 0.02, 0.08));
  }
  shape.lineTo(halfW, -0.08);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: false,
  });
  geo.translate(0, 0, -thickness * 0.5);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Sculpted 3D rounded aerodynamic 1930s EMD E-unit / Burlington Zephyr bulldog nose.
 * Smoothly lofts multi-station rounded cross-sections in BOTH width (plan-view bullet taper)
 * AND height (sloped hood crown curving down into a rounded Art Deco prow and lower skirt),
 * with sealed rear bulkhead, sealed underside belly, and sealed rounded front cap (ZERO holes!).
 *
 * Local coordinates:
 *   z = 0 sits at the cab front bulkhead (z = +5.20 in locomotive space)
 *   z = +noseLen reaches the rounded nose prow (z = +9.20 in locomotive space)
 *   y is height above railhead (y ∈ [0.46 .. 2.58], cleanly meeting the split-vee windshield sill!)
 */
function createRoundedBulldogNoseGeo(
  halfW: number,
  noseLen: number,
  sillY: number,
  skirtY: number
): THREE.BufferGeometry {
  const zStations = 18;
  const radialSegs = 24;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const ringCount = radialSegs + 1;
  // Evaluate a closed rounded-rect / elliptical cross-section at longitudinal station u ∈ [0..1]
  // Theta sweeps from -PI/2 (bottom center) -> 0 (right side) -> +PI/2 (top center) -> PI (left side) -> 3PI/2 (bottom)
  const evalStationPoint = (u: number, theta: number): [number, number, number] => {
    // Plan-view rounded bullet nose taper: stays full width near cab, curves roundly into prow
    const wFactor = Math.pow(Math.max(0.0001, 1 - Math.pow(u, 2.50)), 0.42);
    const curHalfW = halfW * wFactor;

    // Tall proud 1930s EMD bulldog hood crown: high shoulder from sillY with gentle aerodynamic sweep
    const crownDrop = 0.14 * u + 0.36 * Math.pow(u, 2.8);
    const curTopY = sillY - crownDrop;
    // Lower skirt sweeps subtly upward right at the rounded nose chin
    const curBotY = skirtY + 0.24 * Math.pow(u, 3.2);
    const midY = (curTopY + curBotY) * 0.5;
    const halfH = Math.max(0.06, (curTopY - curBotY) * 0.5);

    const c = Math.cos(theta);
    const s = Math.sin(theta);
    // Fuller muscular bulldog upper shoulders near cab (p=3.2) rounding gracefully into bullet prow (p=2.3)
    const p = 3.2 - 0.9 * u;
    const sx = Math.sign(c) * Math.pow(Math.abs(c), 2 / p);
    const sy = Math.sign(s) * Math.pow(Math.abs(s), 2 / p);

    // Classic 3D rounded locomotive prow curvature along centerline
    const prowBulge = 0.28 * (1 - Math.abs(sx)) * Math.sin(Math.PI * Math.min(1, u * 0.95));
    const x = curHalfW * sx;
    const y = midY + halfH * sy;
    const z = u * noseLen + prowBulge * (0.25 + 0.75 * u);
    return [x, y, z];
  };

  // Build lofted surface rings from u = 0 to u = 0.985
  for (let iz = 0; iz <= zStations; iz++) {
    const u = (iz / zStations) * 0.985;
    for (let ir = 0; ir <= radialSegs; ir++) {
      const frac = ir / radialSegs;
      const theta = -Math.PI * 0.5 + frac * Math.PI * 2;
      const [x, y, z] = evalStationPoint(u, theta);
      positions.push(x, y, z);
      uvs.push(u * 2.0, frac * 2.0);
    }
  }

  for (let iz = 0; iz < zStations; iz++) {
    for (let ir = 0; ir < radialSegs; ir++) {
      const a = iz * ringCount + ir;
      const b = (iz + 1) * ringCount + ir;
      const c = (iz + 1) * ringCount + (ir + 1);
      const d = iz * ringCount + (ir + 1);
      indices.push(a, d, b);
      indices.push(b, d, c);
    }
  }

  // Seal rounded front apex cap (u = 1.0)
  const frontApexIdx = positions.length / 3;
  const frontMidY = (sillY - 0.50 + skirtY + 0.24) * 0.5;
  positions.push(0, frontMidY, noseLen + 0.22);
  uvs.push(2.0, 1.0);
  const lastRingStart = zStations * ringCount;
  for (let ir = 0; ir < radialSegs; ir++) {
    indices.push(lastRingStart + ir, lastRingStart + ir + 1, frontApexIdx);
  }

  // Seal rear bulkhead cap (u = 0.0) so nose is 100% solid watertight
  const rearCenterIdx = positions.length / 3;
  positions.push(0, (sillY + skirtY) * 0.5, 0);
  uvs.push(0, 1.0);
  for (let ir = 0; ir < radialSegs; ir++) {
    indices.push(ir + 1, ir, rearCenterIdx);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Smoothly curved wraparound cab turret brow fairing that continues the exact
 * streamliner roof curve forward over the raked split-vee windshield and tapers
 * gracefully into the rounded front brow with ZERO gaps!
 */
function createRoundedCabBrowGeo(
  halfW: number,
  roofBaseY: number,
  roofRise: number,
  browLen: number,
  headerY: number
): THREE.BufferGeometry {
  const zStations = 10;
  const xSegs = 24;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const ringCount = xSegs + 1;

  // Top curved skin + underside soffit forming a solid closed brow fairing
  // Sweep outer arch left->right, then underside right->left (closed loop of 2*xSegs segments)
  const loopSegs = xSegs * 2;
  const loopCount = loopSegs + 1;

  const evalLoopPt = (u: number, k: number): [number, number, number] => {
    const wScale = 1 - 0.14 * Math.pow(u, 1.8);
    const curHalfW = (halfW + 0.03) * wScale;
    const isTop = k <= xSegs;
    const t = isTop ? -1 + (2 * k) / xSegs : 1 - (2 * (k - xSegs)) / xSegs;
    const x = t * curHalfW;

    // Center forward sweep creates the iconic V-shaped cab brow matching the split-vee windshield!
    const vSweep = 0.34 * (1 - Math.abs(t)) * u;
    const z = u * browLen + vSweep;

    const backTopY = roofBaseY + evalStreamlinerRoofArchY(t, roofRise, 0.14);
    const frontTopY = headerY + 0.24 * Math.pow(Math.max(0, 1 - t * t), 0.7);
    const topY = THREE.MathUtils.lerp(backTopY, frontTopY, Math.pow(u, 1.35));

    const backBotY = roofBaseY - 0.08 + evalStreamlinerRoofArchY(t, roofRise * 0.45, 0.04);
    const frontBotY = headerY - 0.06;
    const botY = THREE.MathUtils.lerp(backBotY, frontBotY, u);

    return [x, isTop ? topY : Math.min(topY - 0.04, botY), z];
  };

  for (let iz = 0; iz <= zStations; iz++) {
    const u = iz / zStations;
    for (let k = 0; k <= loopSegs; k++) {
      const [x, y, z] = evalLoopPt(u, k);
      positions.push(x, y, z);
      uvs.push(u, k / loopSegs);
    }
  }
  for (let iz = 0; iz < zStations; iz++) {
    for (let k = 0; k < loopSegs; k++) {
      const a = iz * loopCount + k;
      const b = (iz + 1) * loopCount + k;
      const c = (iz + 1) * loopCount + (k + 1);
      const d = iz * loopCount + (k + 1);
      indices.push(a, b, d);
      indices.push(b, c, d);
    }
  }
  // Seal front visor face (iz = zStations)
  const fStart = zStations * loopCount;
  for (let i = 0; i < xSegs; i++) {
    const t0 = fStart + i;
    const t1 = fStart + i + 1;
    const b1 = fStart + loopSegs - (i + 1);
    const b0 = fStart + loopSegs - i;
    indices.push(t0, b0, t1);
    indices.push(t1, b0, b1);
  }
  // Seal rear joint face (iz = 0)
  for (let i = 0; i < xSegs; i++) {
    const t0 = i;
    const t1 = i + 1;
    const b1 = loopSegs - (i + 1);
    const b0 = loopSegs - i;
    indices.push(t0, t1, b0);
    indices.push(t1, b1, b0);
  }
  void ringCount;

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

// Vestibule door longitudinal offsets in car-local coordinates (+Z = north / front of car)
export function getWestRailDoorOffsets(carIdx: number): readonly number[] {
  if (carIdx === 1 || carIdx === 2) return [-7.25, 7.25];
  return [];
}

export function createWestRailSystem(mats: MaterialLibrary, seed = 42): WestRailSystem {
  const group = new THREE.Group();
  const ownedGeos: THREE.BufferGeometry[] = [];
  const ownedMats: THREE.Material[] = [];
  const ownedTexs: THREE.Texture[] = [];
  const regGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    ownedGeos.push(g);
    return g;
  };
  const regMat = <T extends THREE.Material>(m: T): T => {
    ownedMats.push(m);
    return m;
  };

  const flutedTex = makeFlutedSilverTexture();
  if (flutedTex) ownedTexs.push(flutedTex);
  const louverTex = makeLouverGrilleTexture();
  if (louverTex) ownedTexs.push(louverTex);
  const gateStripeTex = makeGateArmStripeTexture();
  if (gateStripeTex) ownedTexs.push(gateStripeTex);
  const crossRailTex = makeCrossbuckTexture('RAILROAD');
  if (crossRailTex) ownedTexs.push(crossRailTex);
  const crossCrossTex = makeCrossbuckTexture('CROSSING');
  if (crossCrossTex) ownedTexs.push(crossCrossTex);
  const numBoardTex = makeNumberboardTexture('9900');
  if (numBoardTex) ownedTexs.push(numBoardTex);

  const flutedSilverMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xe9eef4,
      map: flutedTex ?? undefined,
      metalness: 0.78,
      roughness: 0.22,
    })
  );
  const smoothSilverMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xe4eaf1,
      metalness: 0.80,
      roughness: 0.20,
    })
  );
  const roofSilverMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xdce3ec,
      metalness: 0.74,
      roughness: 0.26,
    })
  );
  const chromeTrimMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xf6f9fc,
      metalness: 0.92,
      roughness: 0.12,
    })
  );
  const crimsonStripeMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x911d21,
      metalness: 0.26,
      roughness: 0.32,
    })
  );
  const upholsteryMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x7b1d24,
      roughness: 0.84,
      metalness: 0.04,
    })
  );
  const louverMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xb6c0cc,
      map: louverTex ?? undefined,
      metalness: 0.64,
      roughness: 0.34,
    })
  );
  const clearGlassMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xd8ecf8,
      transparent: true,
      opacity: 0.22,
      roughness: 0.08,
      metalness: 0.20,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  );
  const bogieMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x22272c,
      roughness: 0.70,
      metalness: 0.64,
    })
  );
  const engineBlockMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x34424a,
      roughness: 0.54,
      metalness: 0.58,
    })
  );
  const steelGrateMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x4b535c,
      roughness: 0.68,
      metalness: 0.65,
    })
  );
  const bellowsMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x1a1d21,
      roughness: 0.90,
      metalness: 0.10,
    })
  );
  const interiorCreamMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xefe7d6,
      roughness: 0.62,
      metalness: 0.04,
    })
  );
  const brassMat = mats.agedBrass;
  const interiorWoodMat = mats.mahoganyWood;
  const carpetMat = regMat(new THREE.MeshStandardMaterial({ color: 0x6b1e23, roughness: 0.88 }));
  const linenMat = regMat(new THREE.MeshStandardMaterial({ color: 0xf7f2e8, roughness: 0.75 }));
  const safetyYellowMat = regMat(new THREE.MeshStandardMaterial({ color: 0xd9a834, roughness: 0.52 }));
  const lampGlowMat = regMat(new THREE.MeshBasicMaterial({ color: 0xffe4aa }));
  const gaugeGlowMat = regMat(new THREE.MeshBasicMaterial({ color: 0xfff0c2 }));
  const numberboardMat = regMat(
    new THREE.MeshBasicMaterial({
      color: 0xffffff,
      map: numBoardTex ?? undefined,
    })
  );
  const headlightOnMat = regMat(new THREE.MeshBasicMaterial({ color: 0xfff6dc }));
  const headlightDimMat = regMat(new THREE.MeshBasicMaterial({ color: 0x5c584c }));
  const markerRedMat = regMat(new THREE.MeshBasicMaterial({ color: 0xff3b2f }));

  // Grade crossing materials
  const gateMastMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0x262b30, roughness: 0.52, metalness: 0.68 })
  );
  const gateHousingMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0x3b424a, roughness: 0.48, metalness: 0.62 })
  );
  const gateArmMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: gateStripeTex ?? undefined,
      roughness: 0.60,
      metalness: 0.08,
    })
  );
  const gateCounterweightMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0x9b2226, roughness: 0.55, metalness: 0.25 })
  );
  const crossRailMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: crossRailTex ?? undefined,
      roughness: 0.55,
      metalness: 0.08,
    })
  );
  const crossCrossMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: crossCrossTex ?? undefined,
      roughness: 0.55,
      metalness: 0.08,
    })
  );
  const crossBackMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0xe6e3da, roughness: 0.65, metalness: 0.06 })
  );
  const flashHoodMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0x15171a, roughness: 0.55, metalness: 0.35 })
  );
  const flashRedOnMat = regMat(new THREE.MeshBasicMaterial({ color: 0xff241c }));
  const flashRedOffMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0x4a1111, roughness: 0.40, metalness: 0.15 })
  );

  const floorRelY = WEST_RAIL_FLOOR_Y - WEST_RAIL_HEAD_Y; // 1.30m above railhead (clears 1.12m wheels & 1.18m flanges!)

  // +33% enlarged shared bogie & aerodynamic shell geometries
  const wheelGeo = regGeo(new THREE.CylinderGeometry(0.56, 0.56, 0.24, 16));
  wheelGeo.rotateZ(Math.PI / 2);
  const wheelFlangeGeo = regGeo(new THREE.CylinderGeometry(0.62, 0.62, 0.05, 16));
  wheelFlangeGeo.rotateZ(Math.PI / 2);
  const bogieSideGeo = regGeo(new THREE.BoxGeometry(0.24, 0.56, 5.15));
  const bogieCrossGeo = regGeo(new THREE.BoxGeometry(2.55, 0.38, 0.84));
  const springGeo = regGeo(new THREE.CylinderGeometry(0.15, 0.15, 0.44, 10));
  const journalBoxGeo = regGeo(new THREE.BoxGeometry(0.32, 0.32, 0.34));
  const portholeRingGeo = regGeo(new THREE.TorusGeometry(0.38, 0.06, 8, 18));
  portholeRingGeo.rotateY(Math.PI / 2);
  const portholeGlassGeo = regGeo(new THREE.CircleGeometry(0.34, 16));

  // Curved aerodynamic roofs, end-caps, taller rounded bulldog nose & cab brow (ZERO CylinderGeometry roofs!)
  const LOCO_LEN = 18.4; // z ∈ [-9.2, +9.2]
  const LOCO_W = 4.48;
  const LOCO_HALF_W = LOCO_W * 0.5; // 2.24
  const LOCO_WALL_H = 3.22; // floorRelY (1.30) .. 4.52
  const LOCO_ROOF_RISE = 0.88; // peak at 5.40 above railhead (5.72m world, clears 5.85m streetcar wire!)
  const LOCO_BODY_LEN = 14.2; // z ∈ [-9.2, +5.0]
  const LOCO_NOSE_START_Z = 5.0; // nose spans z ∈ [5.0, 9.0] (+0.22 rounded prow -> 9.22)
  const LOCO_NOSE_LEN = 4.0;
  const LOCO_SILL_Y = floorRelY + 2.06; // 3.36m above railhead (tall proud 1930s EMD bulldog nose!)
  const LOCO_WS_BOT_Y = LOCO_SILL_Y - 0.04; // 3.32m
  const LOCO_WS_TOP_Y = floorRelY + 3.04; // 4.34m
  const LOCO_CAB_FLOOR_Y = floorRelY + WEST_RAIL_CAB_FLOOR_STEP; // 1.80m above railhead

  const COACH_LEN = 17.8; // z ∈ [-8.9, +8.9]
  const COACH_W = 4.42;
  const COACH_HALF_W = COACH_W * 0.5; // 2.21
  const COACH_WALL_H = 3.18; // floorRelY (1.30) .. 4.48
  const COACH_ROOF_RISE = 0.86; // peak at 5.34 above railhead (5.66m world)
  const COACH_WIN_BOT = 1.12;
  const COACH_WIN_TOP = 2.52;

  const locoRoofGeo = regGeo(createStreamlinerRoofGeo(LOCO_HALF_W, LOCO_ROOF_RISE, LOCO_BODY_LEN, 0.16));
  const locoRoofEndCapGeo = regGeo(createRoofEndCapGeo(LOCO_HALF_W, LOCO_ROOF_RISE, 0.20));
  const locoNoseGeo = regGeo(createRoundedBulldogNoseGeo(LOCO_HALF_W, LOCO_NOSE_LEN, LOCO_SILL_Y, 0.44));
  const locoCabBrowGeo = regGeo(
    createRoundedCabBrowGeo(
      LOCO_HALF_W,
      floorRelY + LOCO_WALL_H,
      LOCO_ROOF_RISE,
      1.18,
      LOCO_WS_TOP_Y
    )
  );
  const coachRoofGeo = regGeo(createStreamlinerRoofGeo(COACH_HALF_W, COACH_ROOF_RISE, COACH_LEN, 0.16));
  const coachRoofEndCapGeo = regGeo(createRoofEndCapGeo(COACH_HALF_W, COACH_ROOF_RISE, 0.20));

  const addBogie = (parent: THREE.Group, localZ: number, threeAxle: boolean) => {
    const bg = new THREE.Group();
    bg.position.set(0, 0.56, localZ);
    const axles = threeAxle ? [-1.88, 0, 1.88] : [-1.52, 1.52];
    for (const sgn of [-1, 1] as const) {
      const side = new THREE.Mesh(bogieSideGeo, bogieMat);
      side.position.set(sgn * 1.24, 0.08, 0);
      side.scale.z = threeAxle ? 1.0 : 0.82;
      bg.add(side);
      for (const spz of [-0.74, 0.74]) {
        const sp = new THREE.Mesh(springGeo, bogieMat);
        sp.position.set(sgn * 1.24, -0.02, spz);
        bg.add(sp);
      }
      for (const az of axles) {
        const jb = new THREE.Mesh(journalBoxGeo, bogieMat);
        jb.position.set(sgn * 1.32, 0.0, az);
        bg.add(jb);
      }
    }
    const cross = new THREE.Mesh(bogieCrossGeo, bogieMat);
    cross.position.y = 0.10;
    bg.add(cross);
    for (const az of axles) {
      for (const sgn of [-1, 1] as const) {
        const w = new THREE.Mesh(wheelGeo, bogieMat);
        w.position.set(sgn * 0.78, 0, az);
        const fl = new THREE.Mesh(wheelFlangeGeo, chromeTrimMat);
        fl.position.set(sgn * 0.67, 0, az);
        bg.add(w, fl);
      }
    }
    parent.add(bg);
  };

  // Hollow walkable inter-car gangway bellows + threshold plate (sealed full-width diaphragm!)
  const addWalkableGangway = (parent: THREE.Group, zPos: number) => {
    const gW = 1.76;
    const gH = 2.62;
    const gD = 0.54;
    const floorPlate = new THREE.Mesh(regGeo(new THREE.BoxGeometry(gW, 0.08, gD + 0.16)), steelGrateMat);
    floorPlate.position.set(0, floorRelY - 0.03, zPos);
    const roofBellow = new THREE.Mesh(regGeo(new THREE.BoxGeometry(gW + 0.36, 0.22, gD)), bellowsMat);
    roofBellow.position.set(0, floorRelY + gH + 0.09, zPos);
    parent.add(floorPlate, roofBellow);
    for (const sgn of [-1, 1] as const) {
      const wallBellow = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.20, gH + 0.08, gD)), bellowsMat);
      wallBellow.position.set(sgn * (gW * 0.5 + 0.08), floorRelY + gH * 0.5, zPos);
      parent.add(wallBellow);
    }
  };

  // End bulkhead wall with a REAL open 1.56m center doorway + sealed roof arch cap above
  const addEndBulkheadWithDoorway = (
    parent: THREE.Group,
    zPos: number,
    carW: number,
    wallH: number,
    roofCapGeo?: THREE.BufferGeometry,
    doorH = 2.58
  ) => {
    const doorHalfW = 0.78;
    const sideW = carW * 0.5 - doorHalfW;
    for (const sgn of [-1, 1] as const) {
      const panel = new THREE.Mesh(regGeo(new THREE.BoxGeometry(sideW, wallH + 0.08, 0.18)), smoothSilverMat);
      panel.position.set(sgn * (doorHalfW + sideW * 0.5), floorRelY + wallH * 0.5, zPos);
      const jamb = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.10, doorH, 0.22)), chromeTrimMat);
      jamb.position.set(sgn * doorHalfW, floorRelY + doorH * 0.5, zPos);
      parent.add(panel, jamb);
    }
    const headerH = wallH - doorH + 0.12;
    if (headerH > 0.05) {
      const header = new THREE.Mesh(regGeo(new THREE.BoxGeometry(doorHalfW * 2 + 0.06, headerH, 0.18)), smoothSilverMat);
      header.position.set(0, floorRelY + doorH + headerH * 0.5, zPos);
      parent.add(header);
    }
    if (roofCapGeo) {
      const cap = new THREE.Mesh(roofCapGeo, roofSilverMat);
      cap.position.set(0, floorRelY + wallH, zPos);
      parent.add(cap);
    }
  };

  interface BuiltLoco {
    root: THREE.Group;
    headlightLens: THREE.Mesh;
    marsLens: THREE.Mesh;
    markerMeshes: THREE.Mesh[];
  }

  interface BuiltCoach {
    root: THREE.Group;
    doors: Array<{ group: THREE.Group; baseZ: number; dir: number; side: -1 | 1 }>;
  }

  // Pierced-window geometry definitions shared with shadow occluders
  const LOCO_PORTHOLE_ZS = [-7.1, -4.4, -1.7, 1.0];
  const LOCO_ENGINE_MID_SEGS: Array<[number, number]> = [
    [-9.2, -7.50],
    [-6.70, -4.80],
    [-4.00, -2.10],
    [-1.30, 0.60],
    [1.40, 2.86],
  ];
  const COACH_WIN_CENTERS = [-4.8, -2.4, 0.0, 2.4, 4.8];
  const COACH_PIER_RANGES: Array<[number, number]> = [
    [-6.35, -5.71],
    [-3.89, -3.31],
    [-1.49, -0.91],
    [0.91, 1.49],
    [3.31, 3.89],
    [5.71, 6.35],
  ];

  /**
   * +33% Enlarged 1930s EMD E-unit Rounded Bulldog-Nose Diesel Locomotive (+Z = nose forward).
   * Features raised underframe/floor clearing the 1.18m wheel flanges, tall sculpted 3D rounded
   * aerodynamic bulldog nose, elevated panoramic engineer's cab with split-vee windshield,
   * Art Deco illuminated numberboards, twin V12 engine room corridor with 4 pierced chrome
   * portholes per side, and detailed cab interior.
   */
  function buildEmdLocomotive(): BuiltLoco {
    const root = new THREE.Group();
    const len = LOCO_LEN;
    const w = LOCO_W;
    const halfW = LOCO_HALF_W;
    const wallH = LOCO_WALL_H;

    // 1. Heavy steel underframe deck strictly above wheel flange top (y ∈ [1.19, 1.26]),
    //    between-bogies fuel tank (z ∈ [-3.2, +2.6]), walkable engine hallway & elevated cab deck
    const underframe = new THREE.Mesh(regGeo(new THREE.BoxGeometry(w - 0.14, 0.07, 15.2)), bogieMat);
    underframe.position.set(0, floorRelY - 0.075, -1.4);
    const fuelTank = new THREE.Mesh(regGeo(new THREE.BoxGeometry(w - 0.72, 0.72, 5.6)), bogieMat);
    fuelTank.position.set(0, 0.82, -0.3);
    const hallwayFloor = new THREE.Mesh(regGeo(new THREE.BoxGeometry(w - 0.24, 0.06, 12.1)), steelGrateMat);
    hallwayFloor.position.set(0, floorRelY - 0.02, -3.15);
    // Two clean entry steps rising +0.50m into the elevated EMD engineer's cab deck
    const step1 = new THREE.Mesh(regGeo(new THREE.BoxGeometry(1.56, 0.17, 0.30)), steelGrateMat);
    step1.position.set(0, floorRelY + 0.085, 2.42);
    const step2 = new THREE.Mesh(regGeo(new THREE.BoxGeometry(1.56, 0.34, 0.30)), steelGrateMat);
    step2.position.set(0, floorRelY + 0.17, 2.70);
    const cabPlinth = new THREE.Mesh(regGeo(new THREE.BoxGeometry(w - 0.28, WEST_RAIL_CAB_FLOOR_STEP - 0.04, 2.75)), bogieMat);
    cabPlinth.position.set(0, floorRelY + (WEST_RAIL_CAB_FLOOR_STEP - 0.04) * 0.5, 4.18);
    const cabFloor = new THREE.Mesh(regGeo(new THREE.BoxGeometry(w - 0.26, 0.06, 2.78)), interiorWoodMat);
    cabFloor.position.set(0, LOCO_CAB_FLOOR_Y - 0.01, 4.18);
    root.add(underframe, fuelTank, hallwayFloor, step1, step2, cabPlinth, cabFloor);

    // 2. Smooth curved aerodynamic turtle-back roof (ZERO cylinder roof!) spanning z ∈ [-9.2, +5.0]
    const roof = new THREE.Mesh(locoRoofGeo, roofSilverMat);
    roof.position.set(0, floorRelY + wallH, -2.1);
    const hallLight = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.56, 0.06, 12.6)), lampGlowMat);
    hallLight.position.set(0, floorRelY + wallH + 0.30, -1.9);
    root.add(roof, hallLight);

    // 3. Pierced Side Walls (engine room with 4 real portholes + elevated cab side window + sealed skirts!)
    // Engine room z ∈ [-9.2, +2.86], Cab z ∈ [+2.86, +5.25]
    const cabWinBotY = LOCO_WS_BOT_Y; // 3.32m (aligns seamlessly with front windshield!)
    const cabWinTopY = LOCO_WS_TOP_Y - 0.04; // 4.30m
    const cabWinH = cabWinTopY - cabWinBotY; // 0.98m
    const cabWinMidY = (cabWinBotY + cabWinTopY) * 0.5;
    for (const sgn of [-1, 1] as const) {
      const sx = sgn * (halfW - 0.08);
      // Engine room lower fluted stainless body wall (z ∈ [-9.2, +2.86], y ∈ [floorRelY .. floorRelY + 1.72])
      const engLower = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.16, 1.72, 12.06)), flutedSilverMat);
      engLower.position.set(sx, floorRelY + 0.86, -3.17);
      // Cab side lower fluted wall rising cleanly to cab window sill (z ∈ [+2.86, +5.25])
      const cabLowerH = cabWinBotY - floorRelY;
      const cabLower = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.16, cabLowerH, 2.39)), flutedSilverMat);
      cabLower.position.set(sx, floorRelY + cabLowerH * 0.5, 4.055);
      // Lower side skirt apron concealing underframe between bogies (z ∈ [-3.5, +2.9])
      const sideSkirt = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.12, 0.52, 6.4)), smoothSilverMat);
      sideSkirt.position.set(sx + sgn * 0.02, floorRelY - 0.24, -0.3);
      // Engine room upper shoulder letterboard above portholes (y = floorRelY + 2.54 .. +3.22)
      const engUpper = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.16, 0.68, 12.06)), smoothSilverMat);
      engUpper.position.set(sx, floorRelY + 2.88, -3.17);
      // Cab upper eave strip above side cab window (y = cabWinTopY .. floorRelY + wallH)
      const cabUpperH = floorRelY + wallH - cabWinTopY;
      const cabUpper = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.16, cabUpperH, 2.39)), smoothSilverMat);
      cabUpper.position.set(sx, cabWinTopY + cabUpperH * 0.5, 4.055);
      // Cab front A-pillar post (z ∈ [4.92, 5.25])
      const cabFrontPost = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.16, cabWinH + 0.06, 0.33)), flutedSilverMat);
      cabFrontPost.position.set(sx, cabWinMidY, 5.085);
      // Chrome drip rail sealing the roof-to-wall eave seam
      const dripRail = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.08, 0.08, 14.5)), chromeTrimMat);
      dripRail.position.set(sx + sgn * 0.08, floorRelY + wallH - 0.06, -1.975);
      // Stainless intake louver strip along upper engine room
      const louver = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.06, 0.48, 10.6)), louverMat);
      louver.position.set(sx + sgn * 0.08, floorRelY + 2.88, -3.5);
      // Crimson Art Deco speed stripe & twin chrome trim rails
      const stripe = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.06, 0.36, 14.48)), crimsonStripeMat);
      stripe.position.set(sx + sgn * 0.08, floorRelY + 1.38, -1.975);
      const chromeHi = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.07, 0.08, 14.55)), chromeTrimMat);
      chromeHi.position.set(sx + sgn * 0.09, floorRelY + 1.60, -1.95);
      const chromeLo = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.07, 0.08, 14.55)), chromeTrimMat);
      chromeLo.position.set(sx + sgn * 0.09, floorRelY + 1.16, -1.95);
      const chromeBelt = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.06, 0.07, 14.45)), chromeTrimMat);
      chromeBelt.position.set(sx + sgn * 0.08, floorRelY + 0.14, -1.975);
      root.add(
        engLower,
        cabLower,
        sideSkirt,
        engUpper,
        cabUpper,
        cabFrontPost,
        dripRail,
        louver,
        stripe,
        chromeHi,
        chromeLo,
        chromeBelt
      );

      // Engine-room middle band (y = floorRelY + 1.72 .. +2.54, height 0.82m) with 4 pierced portholes
      for (const [z0, z1] of LOCO_ENGINE_MID_SEGS) {
        const seg = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.16, 0.84, z1 - z0)), flutedSilverMat);
        seg.position.set(sx, floorRelY + 2.13, (z0 + z1) * 0.5);
        root.add(seg);
      }
      for (const pz of LOCO_PORTHOLE_ZS) {
        const ring = new THREE.Mesh(portholeRingGeo, chromeTrimMat);
        ring.position.set(sx + sgn * 0.08, floorRelY + 2.13, pz);
        const glass = new THREE.Mesh(portholeGlassGeo, clearGlassMat);
        glass.rotation.y = sgn * (Math.PI / 2);
        glass.position.set(sx, floorRelY + 2.13, pz);
        root.add(ring, glass);
      }
      // See-through elevated cab side window (z ∈ [2.86, 4.92], aligned with front split-vee windshield)
      const cabSideGlass = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.05, cabWinH - 0.04, 2.04)), clearGlassMat);
      cabSideGlass.position.set(sx, cabWinMidY, 3.89);
      const cabFrameTop = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.19, 0.07, 2.10)), chromeTrimMat);
      cabFrameTop.position.set(sx, cabWinTopY, 3.89);
      const cabFrameBot = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.19, 0.07, 2.10)), chromeTrimMat);
      cabFrameBot.position.set(sx, cabWinBotY, 3.89);
      // Crew side-door grab rails behind cab
      for (const gOff of [2.20, 2.76]) {
        const grab = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.025, 0.025, 1.85, 6)), chromeTrimMat);
        grab.position.set(sx + sgn * 0.11, floorRelY + 1.18, gOff);
        root.add(grab);
      }
      root.add(cabSideGlass, cabFrameTop, cabFrameBot);
    }

    // 4. Tall Sculpted 3D Rounded Bulldog Nose Prow + Sealed Curved Cab Brow + Split-Vee Windshield
    const nose = new THREE.Mesh(locoNoseGeo, smoothSilverMat);
    nose.position.set(0, 0, LOCO_NOSE_START_Z);
    root.add(nose);

    // Swept crimson & chrome winged Art Deco nose chevrons conforming to the taller rounded prow
    for (const sgn of [-1, 1] as const) {
      const wingBack = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.07, 0.36, 2.15)), crimsonStripeMat);
      wingBack.position.set(sgn * 2.13, floorRelY + 1.36, 6.20);
      wingBack.rotation.y = -sgn * 0.14;
      wingBack.rotation.x = 0.08;
      const wingFwd = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.07, 0.30, 1.65)), crimsonStripeMat);
      wingFwd.position.set(sgn * 1.66, floorRelY + 1.18, 7.82);
      wingFwd.rotation.y = -sgn * 0.44;
      wingFwd.rotation.x = 0.12;
      const wingChrome = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.08, 0.08, 2.15)), chromeTrimMat);
      wingChrome.position.set(sgn * 2.15, floorRelY + 1.58, 6.20);
      wingChrome.rotation.y = -sgn * 0.14;
      wingChrome.rotation.x = 0.08;
      root.add(wingBack, wingFwd, wingChrome);
    }

    // 6 Curved Art Deco chrome nose grille bars & winged Zephyr medallion across the taller bulldog prow
    for (let i = 0; i < 6; i++) {
      const gw = 2.25 - i * 0.16;
      const slat = new THREE.Mesh(regGeo(new THREE.BoxGeometry(gw, 0.08, 0.24)), chromeTrimMat);
      slat.position.set(0, 0.98 + i * 0.22, 9.14 - i * 0.055);
      root.add(slat);
    }
    const emblem = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.46, 0.46, 0.12, 16)), crimsonStripeMat);
    emblem.rotation.x = Math.PI / 2;
    emblem.position.set(0, 2.42, 8.94);
    const emblemRing = new THREE.Mesh(regGeo(new THREE.TorusGeometry(0.48, 0.065, 8, 16)), chromeTrimMat);
    emblemRing.position.set(0, 2.42, 8.98);
    root.add(emblem, emblemRing);

    // Streamlined sloped pilot / cowcatcher & heavy knuckle coupler
    const pilot = new THREE.Mesh(regGeo(new THREE.BoxGeometry(w * 0.72, 0.56, 1.05)), bogieMat);
    pilot.position.set(0, 0.46, 8.78);
    pilot.rotation.x = 0.26;
    const coupler = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.44, 0.32, 0.78)), bogieMat);
    coupler.position.set(0, 0.62, 9.32);
    root.add(pilot, coupler);

    // Sealed Curved Wraparound Cab Brow Fairing continuing the curved roof smoothly over the windshield!
    const cabBrow = new THREE.Mesh(locoCabBrowGeo, roofSilverMat);
    cabBrow.position.set(0, 0, LOCO_NOSE_START_Z - 0.08);
    root.add(cabBrow);

    // Sealed Panoramic Split-Vee Front Cab Windshield (zero corner gaps, 100% see-through!)
    const wsBotY = LOCO_WS_BOT_Y; // 3.32m above railhead
    const wsTopY = LOCO_WS_TOP_Y; // 4.34m above railhead
    const wsMidY = (wsBotY + wsTopY) * 0.5; // 3.83m (elevated cab eye height is 3.52m -> great forward view!)
    const wsH = wsTopY - wsBotY; // 1.02m tall glass
    const wsCenterZ = LOCO_NOSE_START_Z + 0.80; // 5.80 at center mullion
    const wsEdgeZ = LOCO_NOSE_START_Z + 0.26; // 5.26 at side walls

    // Solid interior sill ledge sealing bottom of windshield directly onto the tall rounded nose top
    const sillDeck = new THREE.Mesh(regGeo(new THREE.BoxGeometry(w - 0.22, 0.22, 1.05)), smoothSilverMat);
    sillDeck.position.set(0, wsBotY - 0.08, LOCO_NOSE_START_Z + 0.36);
    root.add(sillDeck);

    for (const sgn of [-1, 1] as const) {
      const halfSpanX = halfW - 0.14;
      const dx = halfSpanX;
      const dz = wsCenterZ - wsEdgeZ;
      const paneW = Math.hypot(dx, dz) + 0.08;
      const yawV = -sgn * Math.atan2(dz, dx);
      const midX = sgn * (halfSpanX * 0.5);
      const midZ = (wsCenterZ + wsEdgeZ) * 0.5;

      const pane = new THREE.Mesh(regGeo(new THREE.BoxGeometry(paneW, wsH, 0.05)), clearGlassMat);
      pane.position.set(midX, wsMidY, midZ);
      pane.rotation.y = yawV;
      pane.rotation.x = -0.18;

      const frameT = new THREE.Mesh(regGeo(new THREE.BoxGeometry(paneW + 0.08, 0.14, 0.22)), chromeTrimMat);
      frameT.position.set(midX, wsTopY + 0.02, midZ - 0.12);
      frameT.rotation.y = yawV;

      const frameB = new THREE.Mesh(regGeo(new THREE.BoxGeometry(paneW + 0.08, 0.16, 0.26)), chromeTrimMat);
      frameB.position.set(midX, wsBotY - 0.02, midZ + 0.12);
      frameB.rotation.y = yawV;

      // Solid sealed A-pillar corner cheek sealing the side wall to the windshield frame
      const cornerCheek = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.28, wsH + 0.28, 0.56)), smoothSilverMat);
      cornerCheek.position.set(sgn * (halfW - 0.14), wsMidY + 0.04, LOCO_NOSE_START_Z + 0.12);
      cornerCheek.rotation.x = -0.16;

      // Illuminated Art Deco angled numberboards flanking the curved cab brow
      const numHousing = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.76, 0.34, 0.18)), chromeTrimMat);
      numHousing.position.set(sgn * 1.32, wsTopY + 0.28, LOCO_NOSE_START_Z + 0.44);
      numHousing.rotation.y = -sgn * 0.34;
      numHousing.rotation.x = -0.22;
      const numFace = new THREE.Mesh(regGeo(new THREE.PlaneGeometry(0.68, 0.26)), numberboardMat);
      numFace.position.set(sgn * 1.35, wsTopY + 0.28, LOCO_NOSE_START_Z + 0.54);
      numFace.rotation.y = -sgn * 0.34;
      numFace.rotation.x = -0.22;

      root.add(pane, frameT, frameB, cornerCheek, numHousing, numFace);
    }

    const centerMullion = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.14, wsH + 0.20, 0.22)), chromeTrimMat);
    centerMullion.position.set(0, wsMidY, wsCenterZ);
    centerMullion.rotation.x = -0.18;
    root.add(centerMullion);

    // Upper Mars warning light integrated in curved brow + recessed twin-beam main headlight on tall nose crown
    const marsHousing = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.28, 0.34, 0.72, 14)), chromeTrimMat);
    marsHousing.rotation.x = Math.PI / 2;
    marsHousing.position.set(0, wsTopY + 0.32, LOCO_NOSE_START_Z + 0.92);
    const marsLens = new THREE.Mesh(regGeo(new THREE.SphereGeometry(0.22, 10, 8)), headlightOnMat);
    marsLens.position.set(0, wsTopY + 0.32, LOCO_NOSE_START_Z + 1.26);

    const hlHousing = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.36, 0.44, 0.92, 14)), chromeTrimMat);
    hlHousing.rotation.x = Math.PI / 2;
    hlHousing.position.set(0, 2.98, LOCO_NOSE_START_Z + 2.82);
    const headlightLens = new THREE.Mesh(regGeo(new THREE.SphereGeometry(0.30, 10, 8)), headlightOnMat);
    headlightLens.position.set(0, 2.98, LOCO_NOSE_START_Z + 3.25);
    root.add(marsHousing, marsLens, hlHousing, headlightLens);

    const markerMeshes: THREE.Mesh[] = [];
    for (const sgn of [-1, 1] as const) {
      const mRing = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.15, 0.16, 0.24, 10)), chromeTrimMat);
      mRing.rotation.x = Math.PI / 2;
      mRing.position.set(sgn * 1.44, 2.86, LOCO_NOSE_START_Z + 2.58);
      const mMesh = new THREE.Mesh(regGeo(new THREE.SphereGeometry(0.13, 8, 6)), markerRedMat);
      mMesh.position.set(sgn * 1.44, 2.86, LOCO_NOSE_START_Z + 2.70);
      root.add(mRing, mMesh);
      markerMeshes.push(mMesh);
    }

    // 5. Interior Engine Room Hallway (twin V12 diesel prime movers flanking wide walkable center aisle)
    for (const sgn of [-1, 1] as const) {
      // Leaves 1.80m wide central corridor (|x| <= 0.90)
      const engineBase = new THREE.Mesh(regGeo(new THREE.BoxGeometry(1.04, 1.62, 9.2)), engineBlockMat);
      engineBase.position.set(sgn * 1.48, floorRelY + 0.81, -3.1);
      const cylBank = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.76, 0.50, 8.4)), steelGrateMat);
      cylBank.position.set(sgn * 1.42, floorRelY + 1.82, -3.1);
      const fuelPipe = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.055, 0.055, 8.6, 8)), brassMat);
      fuelPipe.rotation.x = Math.PI / 2;
      fuelPipe.position.set(sgn * 0.98, floorRelY + 1.66, -3.1);
      const handrail = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.036, 0.036, 10.2, 8)), safetyYellowMat);
      handrail.rotation.x = Math.PI / 2;
      handrail.position.set(sgn * 0.88, floorRelY + 1.14, -3.1);
      root.add(engineBase, cylBank, fuelPipe, handrail);
    }

    // 6. Elevated Front Cab Interior: Open Bulkhead, Control Stand, Glowing Brass Gauges, Levers & Crew Seats
    addEndBulkheadWithDoorway(root, 2.25, w - 0.24, wallH, undefined, 2.72);
    const desk = new THREE.Mesh(regGeo(new THREE.BoxGeometry(3.64, 1.24, 0.96)), bogieMat);
    desk.position.set(0, LOCO_CAB_FLOOR_Y + 0.62, 4.95);
    const gaugePanel = new THREE.Mesh(regGeo(new THREE.BoxGeometry(1.52, 0.44, 0.12)), gaugeGlowMat);
    gaugePanel.position.set(0.88, LOCO_CAB_FLOOR_Y + 1.34, 5.04);
    gaugePanel.rotation.x = -0.35;
    const throttle = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.03, 0.038, 0.46, 8)), brassMat);
    throttle.position.set(0.58, LOCO_CAB_FLOOR_Y + 1.40, 4.74);
    throttle.rotation.x = -0.35;
    const brakeLever = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.03, 0.038, 0.42, 8)), crimsonStripeMat);
    brakeLever.position.set(1.18, LOCO_CAB_FLOOR_Y + 1.38, 4.74);
    brakeLever.rotation.x = 0.25;
    root.add(desk, gaugePanel, throttle, brakeLever);

    for (const sgn of [-1, 1] as const) {
      const ped = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.08, 0.16, 0.64, 8)), bogieMat);
      ped.position.set(sgn * 1.36, LOCO_CAB_FLOOR_Y + 0.32, 3.85);
      const seat = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.72, 0.18, 0.68)), upholsteryMat);
      seat.position.set(sgn * 1.36, LOCO_CAB_FLOOR_Y + 0.70, 3.85);
      const back = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.72, 0.82, 0.16)), upholsteryMat);
      back.position.set(sgn * 1.36, LOCO_CAB_FLOOR_Y + 1.12, 3.54);
      root.add(ped, seat, back);
    }

    // 7. Rear Bulkhead Doorway + Sealed Roof End-Cap + Walkable Gangway Bellows
    addEndBulkheadWithDoorway(root, -len * 0.5 + 0.10, w - 0.22, wallH, locoRoofEndCapGeo, 2.58);
    addWalkableGangway(root, -len * 0.5 - 0.06);

    // 8. Streamlined Roofline Details: low-profile radiator shrouds, exhaust stacks & 3-chime brass horns
    const roofPeakY = floorRelY + wallH + LOCO_ROOF_RISE;
    for (const fz of [-6.8, -3.4, 0.0]) {
      const fanRing = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.92, 1.02, 0.14, 16)), roofSilverMat);
      fanRing.position.set(0, roofPeakY - 0.01, fz);
      const fanWell = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.78, 0.78, 0.16, 14)), bogieMat);
      fanWell.position.set(0, roofPeakY + 0.0, fz);
      root.add(fanRing, fanWell);
    }
    for (const ez of [-5.1, -1.7]) {
      const stack = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.24, 0.30, 0.22, 10)), bogieMat);
      stack.position.set(0, roofPeakY + 0.02, ez);
      root.add(stack);
    }
    for (const [hx, hLen] of [
      [-0.54, 0.82],
      [0.0, 0.96],
      [0.54, 0.70],
    ] as const) {
      const horn = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.06, 0.12, hLen, 10)), brassMat);
      horn.rotation.x = Math.PI / 2;
      horn.position.set(hx, roofPeakY - 0.01, 3.45);
      root.add(horn);
    }

    // Heavy 3-axle A1A-A1A Blomberg diesel trucks (top of flanges 1.18m < floor underframe 1.19m!)
    addBogie(root, 5.85, true);
    addBogie(root, -6.05, true);

    return { root, headlightLens, marsLens, markerMeshes };
  }

  /**
   * +33% Enlarged Walkable Luxury Fluted-Silver Coach (Car 1 = Dining Car, Car 2 = Parlor Lounge).
   * Features raised floor clearing the bogie wheels, smooth extruded curved turtle-back roof with
   * sealed arch end-caps, vaulted ceiling, true pierced panoramic window bays, openable vestibule
   * doors, luxury Art Deco furnishings, and sealed walkable inter-car gangways at both ends.
   */
  function buildCoach(isLounge: boolean): BuiltCoach {
    const root = new THREE.Group();
    const len = COACH_LEN;
    const w = COACH_W;
    const halfW = COACH_HALF_W;
    const wallH = COACH_WALL_H;
    const doors: BuiltCoach['doors'] = [];

    // 1. Underframe plate strictly above 1.18m wheel flanges, between-bogies battery box, walkable mahogany floor
    const underframe = new THREE.Mesh(regGeo(new THREE.BoxGeometry(w - 0.16, 0.07, len)), bogieMat);
    underframe.position.set(0, floorRelY - 0.075, 0);
    const batteryBox = new THREE.Mesh(regGeo(new THREE.BoxGeometry(w - 0.85, 0.68, 6.0)), bogieMat);
    batteryBox.position.set(0, 0.82, 0);
    const floor = new THREE.Mesh(regGeo(new THREE.BoxGeometry(w - 0.22, 0.06, len)), interiorWoodMat);
    floor.position.set(0, floorRelY - 0.02, 0);
    const carpet = new THREE.Mesh(regGeo(new THREE.BoxGeometry(1.52, 0.025, len - 0.24)), carpetMat);
    carpet.position.set(0, floorRelY + 0.022, 0);
    root.add(underframe, batteryBox, floor, carpet);

    // 2. Smooth extruded curved roof + vaulted cream ceiling + Art Deco cove lighting
    const roof = new THREE.Mesh(coachRoofGeo, roofSilverMat);
    roof.position.set(0, floorRelY + wallH, 0);
    const ceiling = new THREE.Mesh(regGeo(new THREE.BoxGeometry(w - 0.48, 0.08, len - 0.36)), interiorCreamMat);
    ceiling.position.set(0, floorRelY + wallH + 0.26, 0);
    const coveLight = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.72, 0.06, len - 1.6)), lampGlowMat);
    coveLight.position.set(0, floorRelY + wallH + 0.20, 0);
    root.add(roof, ceiling, coveLight);

    // 3. True Pierced Side Walls & Real Openable Vestibule Doorways (z = ±7.25, opening width 1.80m)
    // Door openings: z ∈ [-8.15, -6.35] and [+6.35, +8.15] -> ZERO solid wall behind doors!
    // 5 Wide Panoramic Window Bays: centers at z = -4.8, -2.4, 0.0, +2.4, +4.8 (each 1.82m wide × 1.40m tall)
    const winCenters = COACH_WIN_CENTERS;
    const pierRanges = COACH_PIER_RANGES;
    const doorOffsets = getWestRailDoorOffsets(isLounge ? 2 : 1);
    const winH = COACH_WIN_TOP - COACH_WIN_BOT; // 1.40m
    const winMid = (COACH_WIN_BOT + COACH_WIN_TOP) * 0.5; // 1.82m above floor
    const upperBandH = wallH - COACH_WIN_TOP; // 0.66m

    for (const sgn of [-1, 1] as const) {
      const sx = sgn * (halfW - 0.08);
      // Center body lower fluted wall between the two vestibule doors (z ∈ [-6.35, +6.35])
      const midLower = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.16, COACH_WIN_BOT, 12.70)), flutedSilverMat);
      midLower.position.set(sx, floorRelY + COACH_WIN_BOT * 0.5, 0);
      const sideSkirt = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.12, 0.48, 6.8)), smoothSilverMat);
      sideSkirt.position.set(sx + sgn * 0.02, floorRelY - 0.22, 0);
      const midStripe = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.06, 0.28, 12.74)), crimsonStripeMat);
      midStripe.position.set(sx + sgn * 0.08, floorRelY + 0.86, 0);
      const midChromeHi = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.07, 0.07, 12.74)), chromeTrimMat);
      midChromeHi.position.set(sx + sgn * 0.09, floorRelY + 1.04, 0);
      const midChromeLo = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.07, 0.07, 12.74)), chromeTrimMat);
      midChromeLo.position.set(sx + sgn * 0.09, floorRelY + 0.68, 0);

      // End corner panels outside the vestibule doors (z ∈ ±[8.15, 8.90])
      for (const zSgn of [-1, 1] as const) {
        const corner = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.16, wallH, 0.75)), flutedSilverMat);
        corner.position.set(sx, floorRelY + wallH * 0.5, zSgn * 8.525);
        root.add(corner);
      }

      // Full-length upper letterboard above windows & doors (y = floorRelY + 2.52 .. +3.18)
      const upperBand = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.16, upperBandH + 0.02, len)), smoothSilverMat);
      upperBand.position.set(sx, floorRelY + COACH_WIN_TOP + upperBandH * 0.5, 0);
      const chromeEave = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.07, 0.08, len)), chromeTrimMat);
      chromeEave.position.set(sx + sgn * 0.08, floorRelY + COACH_WIN_TOP + 0.04, 0);
      const dripRail = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.08, 0.08, len)), chromeTrimMat);
      dripRail.position.set(sx + sgn * 0.08, floorRelY + wallH - 0.06, 0);

      // Overhead chrome luggage rack & mahogany wainscoting inside coach
      const rack = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.58, 0.05, 12.2)), chromeTrimMat);
      rack.position.set(sgn * (halfW - 0.46), floorRelY + COACH_WIN_TOP + 0.12, 0);
      const wainscot = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.05, COACH_WIN_BOT - 0.04, 12.4)), interiorWoodMat);
      wainscot.position.set(sgn * (halfW - 0.18), floorRelY + (COACH_WIN_BOT - 0.04) * 0.5, 0);
      root.add(midLower, sideSkirt, midStripe, midChromeHi, midChromeLo, upperBand, chromeEave, dripRail, rack, wainscot);

      // Vertical fluted window piers + interior Art Deco brass wall sconces
      for (const [z0, z1] of pierRanges) {
        const pmz = (z0 + z1) * 0.5;
        const pier = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.16, winH + 0.04, z1 - z0)), flutedSilverMat);
        pier.position.set(sx, floorRelY + winMid, pmz);
        const sconce = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.06, 0.26, 0.10)), lampGlowMat);
        sconce.position.set(sgn * (halfW - 0.19), floorRelY + winMid + 0.18, pmz);
        root.add(pier, sconce);
      }

      // 5 wide transparent panoramic window panes with chrome frames
      for (const wz of winCenters) {
        const pane = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.05, winH - 0.04, 1.82)), clearGlassMat);
        pane.position.set(sx, floorRelY + winMid, wz);
        const sill = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.20, 0.07, 1.88)), chromeTrimMat);
        sill.position.set(sx, floorRelY + COACH_WIN_BOT + 0.01, wz);
        const lintel = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.20, 0.07, 1.88)), chromeTrimMat);
        lintel.position.set(sx, floorRelY + COACH_WIN_TOP - 0.01, wz);
        root.add(pane, sill, lintel);
      }

      // Real openable vestibule doors (slide smoothly into wall pockets!) + brass grab rails
      for (const dz of doorOffsets) {
        for (const gOff of [-0.94, 0.94]) {
          const grab = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.028, 0.028, 1.95, 6)), brassMat);
          grab.position.set(sx + sgn * 0.11, floorRelY + 1.24, dz + gOff);
          root.add(grab);
        }
        const doorGrp = new THREE.Group();
        doorGrp.position.set(sx + sgn * 0.01, floorRelY, dz);
        const dLower = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.11, 1.18, 1.78)), smoothSilverMat);
        dLower.position.y = 0.59;
        const dGlass = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.05, 1.18, 1.32)), clearGlassMat);
        dGlass.position.y = 1.77;
        const dTop = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.11, 0.18, 1.78)), chromeTrimMat);
        dTop.position.y = 2.44;
        for (const sSide of [-1, 1] as const) {
          const dStile = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.11, 1.22, 0.23)), chromeTrimMat);
          dStile.position.set(0, 1.77, sSide * 0.77);
          doorGrp.add(dStile);
        }
        doorGrp.add(dLower, dGlass, dTop);
        root.add(doorGrp);
        doors.push({ group: doorGrp, baseZ: dz, dir: dz >= 0 ? -1 : 1, side: sgn });
      }
    }

    // 4. Luxury Coach Seating & Art Deco Tables (aligned with window bays, wide 1.52m walkable aisle!)
    for (let i = 0; i < winCenters.length; i++) {
      const wz = winCenters[i];
      for (const sgn of [-1, 1] as const) {
        if (!isLounge) {
          // Dining Coach: opposing plush crimson booths + white-linen dining table & brass Art Deco lamp
          const tableX = sgn * 1.46;
          const ped = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.06, 0.12, 0.84, 8)), chromeTrimMat);
          ped.position.set(tableX, floorRelY + 0.42, wz);
          const top = new THREE.Mesh(regGeo(new THREE.BoxGeometry(1.04, 0.07, 0.88)), linenMat);
          top.position.set(tableX, floorRelY + 0.86, wz);
          const lampBase = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.05, 0.09, 0.26, 8)), brassMat);
          lampBase.position.set(sgn * 1.78, floorRelY + 1.02, wz);
          const lampShade = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.10, 0.17, 0.17, 10)), lampGlowMat);
          lampShade.position.set(sgn * 1.78, floorRelY + 1.20, wz);
          root.add(ped, top, lampBase, lampShade);

          for (const bDir of [-1, 1] as const) {
            const bz = wz + bDir * 0.74;
            const cushion = new THREE.Mesh(regGeo(new THREE.BoxGeometry(1.12, 0.20, 0.56)), upholsteryMat);
            cushion.position.set(tableX, floorRelY + 0.50, bz);
            const base = new THREE.Mesh(regGeo(new THREE.BoxGeometry(1.06, 0.42, 0.50)), interiorWoodMat);
            base.position.set(tableX, floorRelY + 0.21, bz);
            const back = new THREE.Mesh(regGeo(new THREE.BoxGeometry(1.12, 0.86, 0.15)), upholsteryMat);
            back.position.set(tableX, floorRelY + 0.94, bz + bDir * 0.24);
            root.add(cushion, base, back);
          }
        } else {
          // Parlor-Observation Lounge: plush crimson swivel club armchairs + cocktail tables
          const chairX = sgn * 1.42;
          const chairGrp = new THREE.Group();
          chairGrp.position.set(chairX, floorRelY, wz);
          chairGrp.rotation.y = -sgn * 0.48;
          const ped = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.10, 0.20, 0.40, 8)), brassMat);
          ped.position.y = 0.20;
          const cushion = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.88, 0.20, 0.80)), upholsteryMat);
          cushion.position.y = 0.48;
          const back = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.86, 0.92, 0.18)), upholsteryMat);
          back.position.set(0, 0.96, -0.32);
          back.rotation.x = -0.14;
          for (const armS of [-1, 1] as const) {
            const arm = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.14, 0.30, 0.72)), interiorWoodMat);
            arm.position.set(armS * 0.42, 0.72, -0.02);
            chairGrp.add(arm);
          }
          chairGrp.add(ped, cushion, back);
          root.add(chairGrp);

          if (i % 2 === 0) {
            const tblX = sgn * 1.66;
            const tblZ = wz + 1.18;
            const tPed = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.045, 0.10, 0.66, 8)), brassMat);
            tPed.position.set(tblX, floorRelY + 0.33, tblZ);
            const tTop = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.30, 0.30, 0.06, 12)), interiorWoodMat);
            tTop.position.set(tblX, floorRelY + 0.68, tblZ);
            const tLamp = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.09, 0.14, 0.18, 10)), lampGlowMat);
            tLamp.position.set(tblX, floorRelY + 0.86, tblZ);
            root.add(tPed, tTop, tLamp);
          }
        }
      }
    }

    // 5. Open Pass-Through End Bulkheads + Sealed Roof Arch End-Caps + Walkable Gangways at BOTH ends
    addEndBulkheadWithDoorway(root, len * 0.5 - 0.10, w - 0.22, wallH, coachRoofEndCapGeo, 2.58);
    addEndBulkheadWithDoorway(root, -len * 0.5 + 0.10, w - 0.22, wallH, coachRoofEndCapGeo, 2.58);
    addWalkableGangway(root, len * 0.5 + 0.06);
    addWalkableGangway(root, -len * 0.5 - 0.06);

    addBogie(root, 5.85, false);
    addBogie(root, -5.85, false);
    return { root, doors };
  }

  // ---------------------------------------------------------------------------
  // Animated Level Grade Crossing Gate & Alternating Flashing Red Light Pool
  // ---------------------------------------------------------------------------
  const mastBaseGeo = regGeo(new THREE.CylinderGeometry(0.24, 0.32, 0.52, 8));
  const mastPoleGeo = regGeo(new THREE.CylinderGeometry(0.085, 0.10, 4.25, 10));
  const mastCapGeo = regGeo(new THREE.SphereGeometry(0.11, 8, 6));
  const crossArmBarGeo = regGeo(new THREE.BoxGeometry(0.10, 0.10, 1.32));
  const flashHoodGeo = regGeo(new THREE.CylinderGeometry(0.26, 0.26, 0.14, 14));
  flashHoodGeo.rotateZ(Math.PI / 2);
  const flashVisorGeo = regGeo(new THREE.CylinderGeometry(0.19, 0.19, 0.24, 12, 1, true, -Math.PI * 0.45, Math.PI * 0.9));
  flashVisorGeo.rotateZ(Math.PI / 2);
  const flashLensGeo = regGeo(new THREE.CircleGeometry(0.155, 12));
  const crossBladeGeo = regGeo(new THREE.BoxGeometry(0.05, 0.26, 1.56));
  const gateGearBoxGeo = regGeo(new THREE.BoxGeometry(0.34, 0.46, 0.36));
  const gateArmLen = 5.45;
  const gateArmGeo = regGeo(new THREE.BoxGeometry(0.08, 0.15, gateArmLen));
  const gateTailGeo = regGeo(new THREE.BoxGeometry(0.14, 0.22, 1.15));
  const armLightGeo = regGeo(new THREE.SphereGeometry(0.075, 8, 6));

  interface CrossingGatePost {
    root: THREE.Group;
    armPivot?: THREE.Group;
    leftLenses: THREE.Mesh[];
    rightLenses: THREE.Mesh[];
    armLights: THREE.Mesh[];
  }

  interface CrossingAssemblySlot {
    root: THREE.Group;
    westPrimary: CrossingGatePost; // West approach right-hand side (z = +5.65), arm reaches north (-Z) across eastbound lane
    eastPrimary: CrossingGatePost; // East approach right-hand side (z = -5.65), arm reaches south (+Z) across westbound lane
    westAux: CrossingGatePost;     // West approach left-hand flashing crossbuck (z = -5.65)
    eastAux: CrossingGatePost;     // East approach left-hand flashing crossbuck (z = +5.65)
  }

  function buildCrossingGatePost(hasGateArm: boolean, armExtendDirZ: 1 | -1): CrossingGatePost {
    const root = new THREE.Group();
    const leftLenses: THREE.Mesh[] = [];
    const rightLenses: THREE.Mesh[] = [];
    const armLights: THREE.Mesh[] = [];

    const base = new THREE.Mesh(mastBaseGeo, gateMastMat);
    base.position.y = 0.26;
    const pole = new THREE.Mesh(mastPoleGeo, gateMastMat);
    pole.position.y = 2.28;
    const cap = new THREE.Mesh(mastCapGeo, chromeTrimMat);
    cap.position.y = 4.42;
    root.add(base, pole, cap);

    // Classic white "RAILROAD CROSSING" X-crossbuck blades at y = 3.55m (visible from both E & W!)
    const bladeA = new THREE.Mesh(crossBladeGeo, [
      crossRailMat,
      crossRailMat,
      crossBackMat,
      crossBackMat,
      crossBackMat,
      crossBackMat,
    ]);
    bladeA.position.y = 3.58;
    bladeA.rotation.x = 0.52;
    const bladeB = new THREE.Mesh(crossBladeGeo, [
      crossCrossMat,
      crossCrossMat,
      crossBackMat,
      crossBackMat,
      crossBackMat,
      crossBackMat,
    ]);
    bladeB.position.y = 3.58;
    bladeB.rotation.x = -0.52;
    root.add(bladeA, bladeB);

    // Twin alternating flashing red lights on horizontal bar at y = 2.68m (facing BOTH -X and +X approaches!)
    const bar = new THREE.Mesh(crossArmBarGeo, gateMastMat);
    bar.position.y = 2.68;
    root.add(bar);

    for (const sideIdx of [0, 1] as const) {
      const lz = sideIdx === 0 ? -0.56 : 0.56;
      const hood = new THREE.Mesh(flashHoodGeo, flashHoodMat);
      hood.position.set(0, 2.68, lz);
      root.add(hood);

      for (const faceSign of [-1, 1] as const) {
        const lens = new THREE.Mesh(flashLensGeo, flashRedOffMat);
        lens.rotation.y = faceSign * (Math.PI / 2);
        lens.position.set(faceSign * 0.082, 2.68, lz);
        const visor = new THREE.Mesh(flashVisorGeo, flashHoodMat);
        visor.position.set(faceSign * 0.14, 2.74, lz);
        root.add(lens, visor);
        if (sideIdx === 0) leftLenses.push(lens);
        else rightLenses.push(lens);
      }
    }

    let armPivot: THREE.Group | undefined;
    if (hasGateArm) {
      const gearBox = new THREE.Mesh(gateGearBoxGeo, gateHousingMat);
      gearBox.position.set(0, 1.18, 0);
      root.add(gearBox);

      armPivot = new THREE.Group();
      armPivot.position.set(0, 1.18, 0);
      // Striped wooden crossing gate arm extending along armExtendDirZ across traffic lane
      const arm = new THREE.Mesh(gateArmGeo, gateArmMat);
      arm.position.set(0.18, 0, armExtendDirZ * (gateArmLen * 0.5));
      const tail = new THREE.Mesh(gateTailGeo, gateCounterweightMat);
      tail.position.set(0.18, 0, -armExtendDirZ * 0.56);
      armPivot.add(arm, tail);

      // 3 red arm warning lamps along the striped gate arm
      for (const d of [1.65, 3.35, 5.05]) {
        const lamp = new THREE.Mesh(armLightGeo, flashRedOffMat);
        lamp.position.set(0.18, 0.14, armExtendDirZ * d);
        armPivot.add(lamp);
        armLights.push(lamp);
      }
      root.add(armPivot);
    }

    return { root, armPivot, leftLenses, rightLenses, armLights };
  }

  const CROSSING_POOL_SIZE = 10;
  const crossingSlots: CrossingAssemblySlot[] = [];
  for (let i = 0; i < CROSSING_POOL_SIZE; i++) {
    const cRoot = new THREE.Group();
    cRoot.visible = false;
    const westPrimary = buildCrossingGatePost(true, -1); // sits on south side (+5.65), arm lowers northward (-Z)
    const eastPrimary = buildCrossingGatePost(true, 1);  // sits on north side (-5.65), arm lowers southward (+Z)
    const westAux = buildCrossingGatePost(false, 1);
    const eastAux = buildCrossingGatePost(false, -1);
    cRoot.add(westPrimary.root, eastPrimary.root, westAux.root, eastAux.root);
    group.add(cRoot);
    crossingSlots.push({ root: cRoot, westPrimary, eastPrimary, westAux, eastAux });
  }

  // Reusable pool of 4 articulated 4-car silver streamliner consists
  interface ConsistSlot {
    active: boolean;
    trainId: number;
    state: WestRailTrainState;
    cars: Array<{
      group: THREE.Group;
      pose: WestRailCarPose;
      doors: BuiltCoach['doors'];
      loco?: BuiltLoco;
    }>;
  }

  const POOL_SIZE = 4;
  const slots: ConsistSlot[] = [];
  for (let p = 0; p < POOL_SIZE; p++) {
    const locoN = buildEmdLocomotive();
    const diner = buildCoach(false);
    const lounge = buildCoach(true);
    const locoS = buildEmdLocomotive();
    const cars = [
      { group: locoN.root, doors: [] as BuiltCoach['doors'], loco: locoN },
      { group: diner.root, doors: diner.doors },
      { group: lounge.root, doors: lounge.doors },
      { group: locoS.root, doors: [] as BuiltCoach['doors'], loco: locoS },
    ].map((c, idx) => {
      c.group.visible = false;
      group.add(c.group);
      const spec = WEST_RAIL_CAR_SPECS[idx];
      return {
        group: c.group,
        doors: c.doors,
        loco: c.loco,
        pose: {
          trainId: -1,
          carIdx: idx,
          centerX: 0,
          centerY: WEST_RAIL_HEAD_Y,
          centerZ: 0,
          fwdX: 0,
          fwdZ: -1,
          sideX: 1,
          sideZ: 0,
          yaw: Math.PI,
          length: spec.length,
          halfWidth: spec.halfWidth,
          doorOpen: 0,
          dir: 1 as 1 | -1,
          terminalTrack: 0 as 0 | 1,
          atStationIdx: -1,
          statusLabel: 'SILVER ZEPHYR',
        },
      };
    });
    slots.push({
      active: false,
      trainId: -999999,
      state: evalWestRailTrainById(0, 0),
      cars,
    });
  }

  function computeCarPose(state: WestRailTrainState, carIdx: number, out: WestRailCarPose): WestRailCarPose {
    const spec = WEST_RAIL_CAR_SPECS[carIdx];
    const qCenter = state.q + spec.sOffset;
    const qF = qCenter + spec.bogieHalf;
    const qR = qCenter - spec.bogieHalf;
    const xF = evalWestRailTrackX(qF, state.dir, state.terminalTrack).x;
    const xR = evalWestRailTrackX(qR, state.dir, state.terminalTrack).x;
    const zF = -qF;
    const zR = -qR;
    const dx = xF - xR;
    const dz = zF - zR;
    const span = Math.hypot(dx, dz) || 1;
    const fwdX = dx / span;
    const fwdZ = dz / span;
    const sideX = -fwdZ;
    const sideZ = fwdX;

    out.trainId = state.trainId;
    out.carIdx = carIdx;
    out.centerX = (xF + xR) * 0.5;
    out.centerY = WEST_RAIL_HEAD_Y;
    out.centerZ = (zF + zR) * 0.5;
    out.fwdX = fwdX;
    out.fwdZ = fwdZ;
    out.sideX = sideX;
    out.sideZ = sideZ;
    out.yaw = Math.atan2(fwdX, fwdZ);
    out.length = spec.length;
    out.halfWidth = spec.halfWidth;
    out.doorOpen = state.doorOpen;
    out.dir = state.dir;
    out.terminalTrack = state.terminalTrack;
    out.atStationIdx = state.atStationIdx;
    out.statusLabel = state.statusLabel;
    return out;
  }

  const activeHeadlights: ConeLightData[] = [];
  const tmpState = evalWestRailTrainById(0, 0);
  const tmpPose: WestRailCarPose = {
    trainId: 0,
    carIdx: 0,
    centerX: 0,
    centerY: WEST_RAIL_HEAD_Y,
    centerZ: 0,
    fwdX: 0,
    fwdZ: -1,
    sideX: 1,
    sideZ: 0,
    yaw: Math.PI,
    length: WEST_RAIL_CAR_SPECS[0].length,
    halfWidth: WEST_RAIL_CAR_SPECS[0].halfWidth,
    doorOpen: 0,
    dir: 1,
    terminalTrack: 0,
    atStationIdx: -1,
    statusLabel: 'SILVER ZEPHYR',
  };

  const applyCrossingPostVisuals = (
    post: CrossingGatePost,
    gateProgress: number,
    flashing: boolean,
    flashSide: 0 | 1,
    armExtendDirZ: 1 | -1
  ) => {
    const leftMat = flashing && flashSide === 0 ? flashRedOnMat : flashRedOffMat;
    const rightMat = flashing && flashSide === 1 ? flashRedOnMat : flashRedOffMat;
    for (let i = 0; i < post.leftLenses.length; i++) post.leftLenses[i].material = leftMat;
    for (let i = 0; i < post.rightLenses.length; i++) post.rightLenses[i].material = rightMat;

    if (post.armPivot) {
      // Smoothly rotate arm from vertical raised (~82 deg) to horizontal lowered (0 deg)
      const raiseRad = (1 - gateProgress) * 1.43;
      // Rotate around X so arm extending along +Z lifts to +Y (rotX = -raiseRad) and arm extending along -Z lifts to +Y (rotX = +raiseRad)
      post.armPivot.rotation.x = armExtendDirZ === 1 ? -raiseRad : raiseRad;
      for (let i = 0; i < post.armLights.length; i++) {
        // Tip light steady red while active, inner two alternate with crossing flashers
        const lit = flashing && (i === post.armLights.length - 1 || i % 2 === flashSide);
        post.armLights[i].material = lit ? flashRedOnMat : flashRedOffMat;
      }
    }
  };

  function update(elapsed: number, focusPos: THREE.Vector3, _frustum?: THREE.Frustum) {
    const focusQ = Math.max(0, -focusPos.z);
    const activeIds = findActiveWestRailTrainIds(elapsed, focusQ, 360.0);
    activeHeadlights.length = 0;

    for (let p = 0; p < POOL_SIZE; p++) {
      const slot = slots[p];
      if (p < activeIds.length) {
        const id = activeIds[p];
        slot.active = true;
        slot.trainId = id;
        evalWestRailTrainById(id, elapsed, slot.state);

        for (let ci = 0; ci < 4; ci++) {
          const car = slot.cars[ci];
          computeCarPose(slot.state, ci, car.pose);
          car.group.visible = true;
          car.group.position.set(car.pose.centerX, WEST_RAIL_HEAD_Y, car.pose.centerZ);
          car.group.rotation.y = ci === 3 ? car.pose.yaw + Math.PI : car.pose.yaw;

          for (let di = 0; di < car.doors.length; di++) {
            const d = car.doors[di];
            d.group.position.z = d.baseZ + d.dir * slot.state.doorOpen * 1.66;
          }

          if (car.loco) {
            const isLeading = (slot.state.dir === 1 && ci === 0) || (slot.state.dir === -1 && ci === 3);
            car.loco.headlightLens.material = isLeading ? headlightOnMat : headlightDimMat;
            car.loco.marsLens.material = isLeading ? headlightOnMat : headlightDimMat;
            for (const mm of car.loco.markerMeshes) {
              mm.visible = !isLeading;
            }
          }
        }

        const leadIdx = slot.state.dir === 1 ? 0 : 3;
        const leadPose = slot.cars[leadIdx].pose;
        const dirSign = slot.state.dir;
        const hx = leadPose.centerX + leadPose.fwdX * dirSign * 8.6;
        const hz = leadPose.centerZ + leadPose.fwdZ * dirSign * 8.6;
        activeHeadlights.push({
          id: `west_rail_hl_${id}`,
          origin: new THREE.Vector3(hx, WEST_RAIL_HEAD_Y + 2.98, hz),
          direction: new THREE.Vector3(leadPose.fwdX * dirSign, -0.055, leadPose.fwdZ * dirSign).normalize(),
          cosInner: Math.cos(0.14),
          cosOuter: Math.cos(0.32),
          sinOuter: Math.sin(0.32),
          range: 56,
          color: 0xfff0cc,
          intensity: 3.6,
          isUnderground: false,
        });
      } else {
        slot.active = false;
        for (let ci = 0; ci < 4; ci++) {
          slot.cars[ci].group.visible = false;
        }
      }
    }

    // Update nearby level grade crossing gates & alternating flashing red lights
    let usedCrossings = 0;
    if (Math.abs(focusPos.x - WEST_RAIL_X) < 340.0) {
      const centerSz = Math.min(0, Math.round(focusPos.z / GRID_STEP + 0.5));
      const minSz = centerSz - 4;
      const maxSz = Math.min(0, centerSz + 4);
      for (let sz = maxSz; sz >= minSz && usedCrossings < CROSSING_POOL_SIZE; sz--) {
        const cState = evalWestRailGradeCrossingState(seed, sz, elapsed);
        if (!cState) continue;
        const cSlot = crossingSlots[usedCrossings++];
        cSlot.root.visible = true;
        const { worldZ, westGateX, eastGateX } = cState.geom;

        // Place posts cleanly on the curb edge (±5.65m from street centerline)
        cSlot.westPrimary.root.position.set(westGateX, 0.14, worldZ + 5.65);
        cSlot.eastPrimary.root.position.set(eastGateX, 0.14, worldZ - 5.65);
        cSlot.westAux.root.position.set(westGateX, 0.14, worldZ - 5.65);
        cSlot.eastAux.root.position.set(eastGateX, 0.14, worldZ + 5.65);

        applyCrossingPostVisuals(cSlot.westPrimary, cState.gateProgress, cState.flashing, cState.flashSide, -1);
        applyCrossingPostVisuals(cSlot.eastPrimary, cState.gateProgress, cState.flashing, cState.flashSide, 1);
        applyCrossingPostVisuals(cSlot.westAux, cState.gateProgress, cState.flashing, cState.flashSide, 1);
        applyCrossingPostVisuals(cSlot.eastAux, cState.gateProgress, cState.flashing, cState.flashSide, -1);
      }
    }
    for (let i = usedCrossings; i < CROSSING_POOL_SIZE; i++) {
      crossingSlots[i].root.visible = false;
    }
  }

  function isOpenDoorAt(carIdx: number, relAlong: number, doorOpen: number): number | null {
    if (doorOpen < 0.45) return null;
    const offsets = getWestRailDoorOffsets(carIdx);
    for (let i = 0; i < offsets.length; i++) {
      if (Math.abs(relAlong - offsets[i]) <= 1.12) return offsets[i];
    }
    return null;
  }

  function findBoardableCarNear(
    wx: number,
    wy: number,
    wz: number,
    elapsed: number,
    maxDist = 2.6
  ): WestRailCarPose | null {
    if (wy < -0.5 || wy > WEST_RAIL_FLOOR_Y + 1.2) return null;
    const focusQ = Math.max(0, -wz);
    const ids = findActiveWestRailTrainIds(elapsed, focusQ, 110.0);
    for (const id of ids) {
      evalWestRailTrainById(id, elapsed, tmpState);
      if (tmpState.doorOpen < 0.45) continue;
      for (const ci of [1, 2]) {
        computeCarPose(tmpState, ci, tmpPose);
        const dx = wx - tmpPose.centerX;
        const dz = wz - tmpPose.centerZ;
        const relAlong = dx * tmpPose.fwdX + dz * tmpPose.fwdZ;
        const relLat = dx * tmpPose.sideX + dz * tmpPose.sideZ;
        if (Math.abs(relLat) <= tmpPose.halfWidth + maxDist && isOpenDoorAt(ci, relAlong, tmpState.doorOpen) !== null) {
          return { ...tmpPose };
        }
      }
    }
    return null;
  }

  function resolveExteriorCollision(
    wx: number,
    wy: number,
    wz: number,
    playerRadius: number,
    elapsed: number
  ): { x: number; z: number } | null {
    if (wy > 6.3 || wy < -0.6) return null;
    const focusQ = Math.max(0, -wz);
    const ids = findActiveWestRailTrainIds(elapsed, focusQ, 110.0);
    let outX = wx;
    let outZ = wz;
    let hit = false;
    for (const id of ids) {
      evalWestRailTrainById(id, elapsed, tmpState);
      for (let ci = 0; ci < 4; ci++) {
        computeCarPose(tmpState, ci, tmpPose);
        const dx = outX - tmpPose.centerX;
        const dz = outZ - tmpPose.centerZ;
        const relAlong = dx * tmpPose.fwdX + dz * tmpPose.fwdZ;
        const relLat = dx * tmpPose.sideX + dz * tmpPose.sideZ;
        const limAlong = tmpPose.length * 0.5 + playerRadius;
        const limLat = tmpPose.halfWidth + playerRadius;
        if (Math.abs(relAlong) < limAlong && Math.abs(relLat) < limLat) {
          if (isOpenDoorAt(ci, relAlong, tmpState.doorOpen) !== null) continue;
          const pushLat = relLat >= 0 ? limLat - relLat : -limLat - relLat;
          outX += tmpPose.sideX * pushLat;
          outZ += tmpPose.sideZ * pushLat;
          hit = true;
        }
      }
    }
    return hit ? { x: outX, z: outZ } : null;
  }

  // ---------------------------------------------------------------------------
  // Pierced-Window Stencil Shadow Occluder Templates (sun/moonlight & streetlamps
  // cast sharp window-pier, porthole, windshield, and doorway shadows right into
  // the Silver Zephyr interiors!)
  // ---------------------------------------------------------------------------
  const buildCoachShellOccluder = (): OccluderTemplate => {
    const pos: number[] = [];
    const idx: number[] = [];
    const len = COACH_LEN;
    const w = COACH_W;
    const halfW = COACH_HALF_W;
    const wallH = COACH_WALL_H;
    const winH = COACH_WIN_TOP - COACH_WIN_BOT;
    const winMid = (COACH_WIN_BOT + COACH_WIN_TOP) * 0.5;
    const upperBandH = wallH - COACH_WIN_TOP;

    // Floor slab + battery box
    appendBoxToRaw(pos, idx, w - 0.16, 0.14, len, 0, floorRelY - 0.05, 0);
    appendBoxToRaw(pos, idx, w - 0.85, 0.68, 6.0, 0, 0.82, 0);
    // Curved turtle-back roof approximated by lower eave deck + narrower crown ridge
    appendBoxToRaw(pos, idx, w, 0.36, len, 0, floorRelY + wallH + 0.14, 0);
    appendBoxToRaw(pos, idx, w * 0.72, 0.44, len, 0, floorRelY + wallH + 0.54, 0);

    for (const sgn of [-1, 1] as const) {
      const sx = sgn * (halfW - 0.08);
      // Lower fluted wall between vestibule doors (below windows)
      appendBoxToRaw(pos, idx, 0.16, COACH_WIN_BOT, 12.70, sx, floorRelY + COACH_WIN_BOT * 0.5, 0);
      // Full-length upper letterboard (above windows & doors)
      appendBoxToRaw(pos, idx, 0.16, upperBandH, len, sx, floorRelY + COACH_WIN_TOP + upperBandH * 0.5, 0);
      // End corner wall panels outside vestibule doorways
      for (const zSgn of [-1, 1] as const) {
        appendBoxToRaw(pos, idx, 0.16, wallH, 0.75, sx, floorRelY + wallH * 0.5, zSgn * 8.525);
      }
      // 6 vertical window piers (leaves all 5 wide panoramic window bays OPEN!)
      for (const [z0, z1] of COACH_PIER_RANGES) {
        appendBoxToRaw(pos, idx, 0.16, winH, z1 - z0, sx, floorRelY + winMid, (z0 + z1) * 0.5);
      }
    }

    // Front & rear end bulkheads with real open 1.56m × 2.58m center doorways
    const doorHalfW = 0.78;
    const doorH = 2.58;
    const sideW = (w - 0.22) * 0.5 - doorHalfW;
    const headerH = wallH - doorH;
    for (const zPos of [len * 0.5 - 0.10, -len * 0.5 + 0.10]) {
      for (const sgn of [-1, 1] as const) {
        appendBoxToRaw(pos, idx, sideW, wallH, 0.18, sgn * (doorHalfW + sideW * 0.5), floorRelY + wallH * 0.5, zPos);
      }
      if (headerH > 0.05) {
        appendBoxToRaw(pos, idx, doorHalfW * 2, headerH, 0.18, 0, floorRelY + doorH + headerH * 0.5, zPos);
      }
    }

    return buildOccluderTemplate(pos, idx);
  };

  const buildCoachDoorLeafOccluder = (): OccluderTemplate => {
    const pos: number[] = [];
    const idx: number[] = [];
    // Lower solid door panel + left/right stiles + top rail (leaves door window OPEN!)
    appendBoxToRaw(pos, idx, 0.11, 1.18, 1.78, 0, 0.59, 0);
    appendBoxToRaw(pos, idx, 0.11, 0.18, 1.78, 0, 2.44, 0);
    for (const sSide of [-1, 1] as const) {
      appendBoxToRaw(pos, idx, 0.11, 1.20, 0.23, 0, 1.77, sSide * 0.77);
    }
    return buildOccluderTemplate(pos, idx);
  };

  const buildLocoShellOccluder = (): OccluderTemplate => {
    const pos: number[] = [];
    const idx: number[] = [];
    const len = LOCO_LEN;
    const w = LOCO_W;
    const halfW = LOCO_HALF_W;
    const wallH = LOCO_WALL_H;
    const cabWinBotY = LOCO_WS_BOT_Y;
    const cabWinTopY = LOCO_WS_TOP_Y - 0.04;
    const cabWinH = cabWinTopY - cabWinBotY;
    const cabWinMidY = (cabWinBotY + cabWinTopY) * 0.5;
    const wsH = LOCO_WS_TOP_Y - LOCO_WS_BOT_Y;
    const wsMidY = (LOCO_WS_BOT_Y + LOCO_WS_TOP_Y) * 0.5;

    // Floor slab, fuel tank, elevated cab plinth
    appendBoxToRaw(pos, idx, w - 0.14, 0.14, 15.2, 0, floorRelY - 0.05, -1.4);
    appendBoxToRaw(pos, idx, w - 0.72, 0.72, 5.6, 0, 0.82, -0.3);
    // Streamlined roof deck & crown ridge (z ∈ [-9.2, +5.0]) + curved cab brow over windshield
    appendBoxToRaw(pos, idx, w, 0.36, LOCO_BODY_LEN, 0, floorRelY + wallH + 0.14, -2.1);
    appendBoxToRaw(pos, idx, w * 0.72, 0.44, LOCO_BODY_LEN, 0, floorRelY + wallH + 0.54, -2.1);
    appendBoxToRaw(pos, idx, w * 0.94, 0.62, 1.24, 0, LOCO_WS_TOP_Y + 0.32, LOCO_NOSE_START_Z + 0.56);

    // Tall rounded bulldog nose prow below windshield sill (3 tapered sections)
    appendBoxToRaw(pos, idx, w * 0.96, LOCO_SILL_Y - 0.48, 1.70, 0, (LOCO_SILL_Y + 0.48) * 0.5, LOCO_NOSE_START_Z + 0.85);
    appendBoxToRaw(pos, idx, w * 0.80, LOCO_SILL_Y - 0.66, 1.40, 0, (LOCO_SILL_Y - 0.18 + 0.48) * 0.5, LOCO_NOSE_START_Z + 2.38);
    appendBoxToRaw(pos, idx, w * 0.54, LOCO_SILL_Y - 0.92, 1.00, 0, (LOCO_SILL_Y - 0.42 + 0.52) * 0.5, LOCO_NOSE_START_Z + 3.55);

    for (const sgn of [-1, 1] as const) {
      const sx = sgn * (halfW - 0.08);
      // Engine room lower & upper bands
      appendBoxToRaw(pos, idx, 0.16, 1.72, 12.06, sx, floorRelY + 0.86, -3.17);
      appendBoxToRaw(pos, idx, 0.16, 0.68, 12.06, sx, floorRelY + 2.88, -3.17);
      // Engine room middle piers (leaves all 4 porthole openings OPEN!)
      for (const [z0, z1] of LOCO_ENGINE_MID_SEGS) {
        appendBoxToRaw(pos, idx, 0.16, 0.82, z1 - z0, sx, floorRelY + 2.13, (z0 + z1) * 0.5);
      }
      // Cab lower wall, upper eave strip & front A-pillar post (leaves cab side window OPEN!)
      const cabLowerH = cabWinBotY - floorRelY;
      appendBoxToRaw(pos, idx, 0.16, cabLowerH, 2.39, sx, floorRelY + cabLowerH * 0.5, 4.055);
      const cabUpperH = floorRelY + wallH - cabWinTopY;
      appendBoxToRaw(pos, idx, 0.16, cabUpperH, 2.39, sx, cabWinTopY + cabUpperH * 0.5, 4.055);
      appendBoxToRaw(pos, idx, 0.24, cabWinH + 0.18, 0.52, sgn * (halfW - 0.14), cabWinMidY, LOCO_NOSE_START_Z + 0.10);
    }

    // Split-vee windshield center mullion (leaves both front windshield panes OPEN!)
    appendBoxToRaw(pos, idx, 0.14, wsH + 0.18, 0.22, 0, wsMidY, LOCO_NOSE_START_Z + 0.80, -0.18, 0);

    // Rear & internal cab bulkheads with center doorway cutouts
    const doorHalfW = 0.78;
    const sideW = (w - 0.22) * 0.5 - doorHalfW;
    for (const [zPos, doorH] of [
      [-len * 0.5 + 0.10, 2.58],
      [2.25, 2.72],
    ] as const) {
      for (const sgn of [-1, 1] as const) {
        appendBoxToRaw(pos, idx, sideW, wallH, 0.18, sgn * (doorHalfW + sideW * 0.5), floorRelY + wallH * 0.5, zPos);
      }
      const headerH = wallH - doorH;
      if (headerH > 0.05) {
        appendBoxToRaw(pos, idx, doorHalfW * 2, headerH, 0.18, 0, floorRelY + doorH + headerH * 0.5, zPos);
      }
    }

    return buildOccluderTemplate(pos, idx);
  };

  const coachShellOccluder = buildCoachShellOccluder();
  const coachDoorLeafOccluder = buildCoachDoorLeafOccluder();
  const locoShellOccluder = buildLocoShellOccluder();

  const _occMat = new THREE.Matrix4();
  const _doorLocalMat = new THREE.Matrix4();
  const _doorWorldMat = new THREE.Matrix4();
  const _occQuat = new THREE.Quaternion();
  const _occPos = new THREE.Vector3();
  const _occScale = new THREE.Vector3();
  const _yAxis = new THREE.Vector3(0, 1, 0);

  const appendShadowOccluders: DynamicTrainOccluderAppender = (cone, extrudeDist, bias, getBuffer, ptr) => {
    const detailDistSq = 65 * 65;
    for (let p = 0; p < POOL_SIZE; p++) {
      const slot = slots[p];
      if (!slot.active) continue;
      for (let ci = 0; ci < 4; ci++) {
        const car = slot.cars[ci];
        const pose = car.pose;
        if (!sphereIntersectsCone(pose.centerX, WEST_RAIL_HEAD_Y + 2.8, pose.centerZ, 10.8, cone)) continue;
        const dx = pose.centerX - cone.origin.x;
        const dz = pose.centerZ - cone.origin.z;
        if (dx * dx + dz * dz <= detailDistSq) {
          const isLoco = ci === 0 || ci === 3;
          const tpl = isLoco ? locoShellOccluder : coachShellOccluder;
          const yaw = ci === 3 ? pose.yaw + Math.PI : pose.yaw;
          _occPos.set(pose.centerX, WEST_RAIL_HEAD_Y, pose.centerZ);
          _occQuat.setFromAxisAngle(_yAxis, yaw);
          _occScale.set(1, 1, 1);
          _occMat.compose(_occPos, _occQuat, _occScale);
          const extraDoorFloats = isLoco ? 0 : car.doors.length * coachDoorLeafOccluder.maxOutputTriangles * 9;
          const buf = getBuffer(ptr + tpl.maxOutputTriangles * 9 + extraDoorFloats);
          ptr = extrudePerspectiveIntoBuffer(tpl, _occMat, cone.origin, extrudeDist, bias, buf, ptr);
          if (!isLoco) {
            for (let di = 0; di < car.doors.length; di++) {
              const d = car.doors[di];
              const dzPos = d.baseZ + d.dir * slot.state.doorOpen * 1.66;
              _doorLocalMat.makeTranslation(d.side * (COACH_HALF_W - 0.07), floorRelY, dzPos);
              _doorWorldMat.multiplyMatrices(_occMat, _doorLocalMat);
              ptr = extrudePerspectiveIntoBuffer(coachDoorLeafOccluder, _doorWorldMat, cone.origin, extrudeDist, bias, buf, ptr);
            }
          }
        } else {
          const buf = getBuffer(ptr + UNIT_BOX_OCCLUDER.maxOutputTriangles * 9);
          _occPos.set(pose.centerX, WEST_RAIL_HEAD_Y + 2.9, pose.centerZ);
          _occQuat.setFromAxisAngle(_yAxis, pose.yaw);
          _occScale.set(pose.halfWidth * 2, 5.0, pose.length);
          _occMat.compose(_occPos, _occQuat, _occScale);
          ptr = extrudePerspectiveIntoBuffer(UNIT_BOX_OCCLUDER, _occMat, cone.origin, extrudeDist, bias, buf, ptr);
        }
      }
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
    const detailDistSq = 115 * 115;
    for (let p = 0; p < POOL_SIZE; p++) {
      const slot = slots[p];
      if (!slot.active) continue;
      for (let ci = 0; ci < 4; ci++) {
        const car = slot.cars[ci];
        const pose = car.pose;
        const dx = pose.centerX - cameraPos.x;
        const dz = pose.centerZ - cameraPos.z;
        const dSq = dx * dx + dz * dz;
        if (dSq > 200 * 200) continue;
        if (dSq <= detailDistSq) {
          const isLoco = ci === 0 || ci === 3;
          const tpl = isLoco ? locoShellOccluder : coachShellOccluder;
          const yaw = ci === 3 ? pose.yaw + Math.PI : pose.yaw;
          _occPos.set(pose.centerX, WEST_RAIL_HEAD_Y, pose.centerZ);
          _occQuat.setFromAxisAngle(_yAxis, yaw);
          _occScale.set(1, 1, 1);
          _occMat.compose(_occPos, _occQuat, _occScale);
          const extraDoorFloats = isLoco ? 0 : car.doors.length * coachDoorLeafOccluder.maxOutputTriangles * 9;
          const buf = getBuffer(ptr + tpl.maxOutputTriangles * 9 + extraDoorFloats);
          ptr = extrudeTemplateIntoBuffer(tpl, _occMat, lightDir, extrudeDist, bias, buf, ptr);
          if (!isLoco) {
            for (let di = 0; di < car.doors.length; di++) {
              const d = car.doors[di];
              const dzPos = d.baseZ + d.dir * slot.state.doorOpen * 1.66;
              _doorLocalMat.makeTranslation(d.side * (COACH_HALF_W - 0.07), floorRelY, dzPos);
              _doorWorldMat.multiplyMatrices(_occMat, _doorLocalMat);
              ptr = extrudeTemplateIntoBuffer(coachDoorLeafOccluder, _doorWorldMat, lightDir, extrudeDist, bias, buf, ptr);
            }
          }
        } else {
          const buf = getBuffer(ptr + UNIT_BOX_OCCLUDER.maxOutputTriangles * 9);
          _occPos.set(pose.centerX, WEST_RAIL_HEAD_Y + 2.9, pose.centerZ);
          _occQuat.setFromAxisAngle(_yAxis, pose.yaw);
          _occScale.set(pose.halfWidth * 2, 5.0, pose.length);
          _occMat.compose(_occPos, _occQuat, _occScale);
          ptr = extrudeTemplateIntoBuffer(UNIT_BOX_OCCLUDER, _occMat, lightDir, extrudeDist, bias, buf, ptr);
        }
      }
    }
    return ptr;
  };

  return {
    group,
    update,
    getTrainStateById: (trainId, elapsed, out) => evalWestRailTrainById(trainId, elapsed, out),
    getCarPoseById: (trainId, carIdx, elapsed, out = { ...tmpPose }) => {
      evalWestRailTrainById(trainId, elapsed, tmpState);
      return computeCarPose(tmpState, carIdx, out);
    },
    findBoardableCarNear,
    isOpenDoorAt,
    resolveExteriorCollision,
    getHeadlights: (out) => {
      out.length = 0;
      for (let i = 0; i < activeHeadlights.length; i++) out.push(activeHeadlights[i]);
    },
    getInteriorLights: (out) => {
      out.length = 0;
    },
    appendShadowOccluders,
    appendDirectionalShadowOccluders,
    dispose: () => {
      for (let i = 0; i < ownedGeos.length; i++) ownedGeos[i].dispose();
      for (let i = 0; i < ownedMats.length; i++) ownedMats[i].dispose();
      for (let i = 0; i < ownedTexs.length; i++) ownedTexs[i].dispose();
    },
  };
}
