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
import { BakedStaticPart, GRID_STEP, bakeGroupToParts } from './shared';
import {
  WEST_RAIL_CAB_FLOOR_STEP,
  WEST_RAIL_CAR_SPECS,
  WEST_RAIL_CONSIST_HALF_LEN,
  WEST_RAIL_FLOOR_Y,
  WEST_RAIL_HEAD_Y,
  WEST_RAIL_TUNNEL_BORE_LEN,
  WEST_RAIL_TUNNEL_PORTAL_Z,
  WEST_RAIL_X,
  WestRailTrainState,
  evalWestRailGradeCrossingState,
  evalWestRailTrackX,
  evalWestRailTrainById,
  findActiveWestRailTrainIds,
} from './westRailNetwork';

/**
 * Double-Length Luxury 1930s Silver Streamliner Diesel Train System
 * ("Silver Zephyr · West Express") + Animated Level Grade Crossing Gates & Lights.
 *
 * Full mainline scale (4.48m wide, ~5.72m tall, 147.8m 4-car articulated consist),
 * with smooth curved turtle-back aerodynamic roofs, sealed hull joints, sculpted 3D
 * rounded bulldog locomotive nose, streamlined rounded-end Observation Car, push-pull
 * bidirectional operation (single locomotive at either end, no turnaround required),
 * rich Art Deco exterior & interior details, and walkable end-to-end interiors:
 *   Car 0: 36.8m 1930s EMD E-unit rounded bulldog-nose diesel locomotive (engine hallway + panoramic cab)
 *   Car 1: 35.6m Luxury fluted-silver Dining Coach (11 pierced window bays, openable vestibule doors, linen booths)
 *   Car 2: 35.6m Luxury fluted-silver Parlor Lounge (11 pierced window bays, swivel club chairs, brass lamps)
 *   Car 3: 35.6m Luxury fluted-silver Rounded-End Streamliner Observation Car (wraparound curved stern lounge & drumhead)
 *
 * Also manages pooled animated level grade-crossing assemblies (black-and-white striped
 * lowering crossing arms, "RAILROAD CROSSING" crossbucks, and alternating flashing red lights)
 * at all open E-W street crossings along the West Rail corridor.
 */

export interface WestRailCarPose {
  trainId: number;
  carIdx: number; // 0 = EMD loco, 1 = diner, 2 = lounge, 3 = rounded observation car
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
  setTrainsEnabled: (enabled: boolean) => void;
  isTrainsEnabled: () => boolean;
  update: (
    elapsed: number,
    focusPos: THREE.Vector3,
    frustum?: THREE.Frustum,
    disableSurfaceHeadlights?: boolean
  ) => void;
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

function makeDrumheadTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  const grad = ctx.createRadialGradient(128, 128, 12, 128, 128, 124);
  grad.addColorStop(0, '#c82b32');
  grad.addColorStop(0.76, '#84161b');
  grad.addColorStop(1, '#3e0a0c');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(128, 128, 124, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#f4ebd4';
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.arc(128, 128, 114, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = '#d4b46a';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(128, 128, 102, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = '#fff5dc';
  ctx.font = 'bold 30px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('SILVER', 128, 102);
  ctx.font = 'bold 34px sans-serif';
  ctx.fillText('ZEPHYR', 128, 140);
  ctx.font = 'bold 16px sans-serif';
  ctx.fillStyle = '#f2d99a';
  ctx.fillText('METROPOLIS', 128, 174);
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

const OBS_TAIL_EXP = 2.45;

/** Evaluates (x, z) along the superelliptical rounded observation stern U-curve (phi ∈ [-PI/2 .. +PI/2]). */
function evalObsTailXZ(phi: number, halfW: number, tailLen: number): [number, number] {
  const s = Math.sin(phi);
  const c = Math.cos(phi);
  const inv = 2 / OBS_TAIL_EXP;
  const x = halfW * Math.sign(s) * Math.pow(Math.abs(s), inv);
  const z = -tailLen * Math.pow(Math.max(0, c), inv);
  return [x, z];
}

/**
 * Builds a watertight 3D curved U-band wall/trim wrapping around the rounded observation tail
 * from port (-X, z=0) around the stern (0, -tailLen) to starboard (+X, z=0).
 */
function createObsTailBandGeo(
  halfW: number,
  tailLen: number,
  yBot: number,
  yTop: number,
  thickness: number,
  radialOutOffset = 0,
  segs = 32
): THREE.BufferGeometry {
  const outerW = halfW + radialOutOffset;
  const outerL = tailLen + radialOutOffset;
  const innerW = Math.max(0.1, outerW - thickness);
  const innerL = Math.max(0.1, outerL - thickness);
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  // 4 rings of (segs + 1) vertices: 0=outerBot, 1=outerTop, 2=innerTop, 3=innerBot
  const ringCount = segs + 1;
  for (let r = 0; r < 4; r++) {
    const isOuter = r === 0 || r === 1;
    const isTop = r === 1 || r === 2;
    const rw = isOuter ? outerW : innerW;
    const rl = isOuter ? outerL : innerL;
    const y = isTop ? yTop : yBot;
    for (let i = 0; i <= segs; i++) {
      const frac = i / segs;
      const phi = -Math.PI * 0.5 + frac * Math.PI;
      const [x, z] = evalObsTailXZ(phi, rw, rl);
      positions.push(x, y, z);
      uvs.push(frac * 3.0, isTop ? 1 : 0);
    }
  }

  const pushQuad = (a: number, b: number, c: number, d: number) => {
    indices.push(a, b, c, a, c, d);
  };
  const r0 = 0;
  const r1 = ringCount;
  const r2 = ringCount * 2;
  const r3 = ringCount * 3;
  for (let i = 0; i < segs; i++) {
    // Outer wall (outward normal)
    pushQuad(r0 + i, r1 + i, r1 + i + 1, r0 + i + 1);
    // Top rim (+Y normal)
    pushQuad(r1 + i, r2 + i, r2 + i + 1, r1 + i + 1);
    // Inner wall (inward normal)
    pushQuad(r2 + i, r3 + i, r3 + i + 1, r2 + i + 1);
    // Bottom rim (-Y normal)
    pushQuad(r3 + i, r0 + i, r0 + i + 1, r3 + i + 1);
  }
  // Seal port (i = 0) and starboard (i = segs) joint faces at z = 0
  pushQuad(r0, r3, r2, r1);
  pushQuad(r0 + segs, r1 + segs, r2 + segs, r3 + segs);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Curved wraparound observation glass ribbon (used with DoubleSide clearGlassMat). */
function createObsTailGlassGeo(
  halfW: number,
  tailLen: number,
  yBot: number,
  yTop: number,
  segs = 32
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const ringCount = segs + 1;
  for (let r = 0; r < 2; r++) {
    const y = r === 0 ? yBot : yTop;
    for (let i = 0; i <= segs; i++) {
      const frac = i / segs;
      const phi = -Math.PI * 0.5 + frac * Math.PI;
      const [x, z] = evalObsTailXZ(phi, halfW, tailLen);
      positions.push(x, y, z);
      uvs.push(frac * 3.0, r);
    }
  }
  for (let i = 0; i < segs; i++) {
    const a = i;
    const b = ringCount + i;
    const c = ringCount + i + 1;
    const d = i + 1;
    indices.push(a, b, c, a, c, d);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Solid U-shaped curved floor / underframe slab for the rounded observation lounge. */
function createObsTailFloorGeo(
  halfW: number,
  tailLen: number,
  yBot: number,
  yTop: number,
  segs = 28
): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  for (let i = 0; i <= segs; i++) {
    const phi = -Math.PI * 0.5 + (i / segs) * Math.PI;
    const [x, z] = evalObsTailXZ(phi, halfW, tailLen);
    // Shape sits in XY, rotated -PI/2 around X so shape +Y maps to world -Z!
    if (i === 0) shape.moveTo(x, -z);
    else shape.lineTo(x, -z);
  }
  shape.closePath();
  const thickness = Math.max(0.02, yTop - yBot);
  const geo = new THREE.ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: false });
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, yBot, 0);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Smoothly lofted 3D curved beaver-tail / bullet observation roof dome continuing the exact
 * streamliner turtle-back roof arch at z = 0 smoothly down over the rounded stern to z = -tailLen,
 * with solid vaulted inner ceiling and sealed seams (ZERO gaps!).
 */
function createObsTailRoofGeo(
  halfW: number,
  tailLen: number,
  roofBaseY: number,
  roofRise: number,
  eaveDrop = 0.16
): THREE.BufferGeometry {
  const vStations = 18;
  const xSegs = 28;
  const loopSegs = xSegs * 2;
  const loopCount = loopSegs + 1;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const outerHalfW = halfW + 0.035;
  const outerTailLen = tailLen + 0.035;

  const evalLoopPt = (v: number, k: number): [number, number, number] => {
    const wScale = Math.pow(Math.max(0.0001, 1 - Math.pow(v, OBS_TAIL_EXP)), 1 / OBS_TAIL_EXP);
    const isTop = k <= xSegs;
    const t = isTop ? -1 + (2 * k) / xSegs : 1 - (2 * (k - xSegs)) / xSegs;
    const curHalfW = isTop ? outerHalfW * wScale : Math.max(0.0001, (halfW - 0.18) * wScale);
    const x = t * curHalfW;
    const z = -v * outerTailLen;
    // Aerodynamic beaver-tail crown taper: matches straight roof exactly at v=0, sweeps gracefully to eave at v=1
    const riseScale = Math.pow(Math.max(0, 1 - Math.pow(v, 2.1)), 0.56);
    const outerY = roofBaseY + evalStreamlinerRoofArchY(t, roofRise * riseScale, eaveDrop);
    const innerArch = evalStreamlinerRoofArchY(t, roofRise * 0.52 * riseScale, 0.04);
    const innerY = Math.min(outerY - 0.03, roofBaseY + Math.max(-0.04, innerArch));
    return [x, isTop ? outerY : innerY, z];
  };

  for (let iv = 0; iv <= vStations; iv++) {
    const v = (iv / vStations) * 0.996;
    for (let k = 0; k <= loopSegs; k++) {
      const [x, y, z] = evalLoopPt(v, k);
      positions.push(x, y, z);
      uvs.push(v * 2.0, k / loopSegs);
    }
  }
  for (let iv = 0; iv < vStations; iv++) {
    for (let k = 0; k < loopSegs; k++) {
      const a = iv * loopCount + k;
      const b = (iv + 1) * loopCount + k;
      const c = (iv + 1) * loopCount + (k + 1);
      const d = iv * loopCount + (k + 1);
      // With z decreasing as iv increases and x increasing on top loop: (a, d, b) faces +Y outward!
      indices.push(a, d, b);
      indices.push(b, d, c);
    }
  }
  // Seal rear tip apex (v = 1.0)
  const apexIdx = positions.length / 3;
  positions.push(0, roofBaseY - eaveDrop * 0.5, -outerTailLen);
  uvs.push(2.0, 0.5);
  const lastStart = vStations * loopCount;
  for (let k = 0; k < loopSegs; k++) {
    indices.push(lastStart + k, lastStart + k + 1, apexIdx);
  }
  // Seal front joint face at v = 0 (z = 0)
  for (let i = 0; i < xSegs; i++) {
    const t0 = i;
    const t1 = i + 1;
    const b1 = loopSegs - (i + 1);
    const b0 = loopSegs - i;
    indices.push(t0, b0, t1);
    indices.push(t1, b0, b1);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

// Vestibule door longitudinal offsets in car-local coordinates (+Z = front / loco end of consist)
export function getWestRailDoorOffsets(carIdx: number): readonly number[] {
  if (carIdx === 1 || carIdx === 2) return [-15.8, 15.8];
  if (carIdx === 3) return [15.8];
  return [];
}

export function createWestRailSystem(_mats: MaterialLibrary, seed = 42): WestRailSystem {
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
  const drumheadTex = makeDrumheadTexture();
  if (drumheadTex) ownedTexs.push(drumheadTex);

  // Outside stainless-steel / chrome body materials (metallic PBR for signature Silver Zephyr sheen)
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
  // Lightweight Lambert materials for non-silver interior, underframe, glass, and crossing parts
  const crimsonStripeMat = regMat(
    new THREE.MeshLambertMaterial({
      color: 0x911d21,
    })
  );
  const upholsteryMat = regMat(
    new THREE.MeshLambertMaterial({
      color: 0x7b1d24,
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
    new THREE.MeshLambertMaterial({
      color: 0xd8ecf8,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  );
  const bogieMat = regMat(
    new THREE.MeshLambertMaterial({
      color: 0x262b31,
    })
  );
  const engineBlockMat = regMat(
    new THREE.MeshLambertMaterial({
      color: 0x34424a,
    })
  );
  const steelGrateMat = regMat(
    new THREE.MeshLambertMaterial({
      color: 0x4b535c,
    })
  );
  const bellowsMat = regMat(
    new THREE.MeshLambertMaterial({
      color: 0x1a1d21,
    })
  );
  const interiorCreamMat = regMat(
    new THREE.MeshLambertMaterial({
      color: 0xefe7d6,
    })
  );
  const brassMat = regMat(new THREE.MeshLambertMaterial({ color: 0xc2974e }));
  const interiorWoodMat = regMat(new THREE.MeshLambertMaterial({ color: 0x4b2919 }));
  const carpetMat = regMat(new THREE.MeshLambertMaterial({ color: 0x6b1e23 }));
  const linenMat = regMat(new THREE.MeshLambertMaterial({ color: 0xf7f2e8 }));
  const safetyYellowMat = regMat(new THREE.MeshLambertMaterial({ color: 0xd9a834 }));
  const lampGlowMat = regMat(new THREE.MeshBasicMaterial({ color: 0xffe4aa }));
  const gaugeGlowMat = regMat(new THREE.MeshBasicMaterial({ color: 0xfff0c2 }));
  const numberboardMat = regMat(
    new THREE.MeshBasicMaterial({
      color: 0xffffff,
      map: numBoardTex ?? undefined,
    })
  );
  const drumheadMat = regMat(
    new THREE.MeshBasicMaterial({
      color: 0xffffff,
      map: drumheadTex ?? undefined,
    })
  );
  const headlightOnMat = regMat(new THREE.MeshBasicMaterial({ color: 0xfff6dc }));
  const headlightDimMat = regMat(new THREE.MeshBasicMaterial({ color: 0x5c584c }));
  const markerRedMat = regMat(new THREE.MeshBasicMaterial({ color: 0xff3b2f }));

  // Grade crossing materials
  const gateMastMat = regMat(new THREE.MeshLambertMaterial({ color: 0x262b30 }));
  const gateHousingMat = regMat(new THREE.MeshLambertMaterial({ color: 0x3b424a }));
  const gateArmMat = regMat(
    new THREE.MeshLambertMaterial({
      color: 0xffffff,
      map: gateStripeTex ?? undefined,
    })
  );
  const gateCounterweightMat = regMat(new THREE.MeshLambertMaterial({ color: 0x9b2226 }));
  const crossRailMat = regMat(
    new THREE.MeshLambertMaterial({
      color: 0xffffff,
      map: crossRailTex ?? undefined,
    })
  );
  const crossCrossMat = regMat(
    new THREE.MeshLambertMaterial({
      color: 0xffffff,
      map: crossCrossTex ?? undefined,
    })
  );
  const crossBackMat = regMat(new THREE.MeshLambertMaterial({ color: 0xe6e3da }));
  const flashHoodMat = regMat(new THREE.MeshLambertMaterial({ color: 0x15171a }));
  const flashRedOnMat = regMat(new THREE.MeshBasicMaterial({ color: 0xff241c }));
  const flashRedOffMat = regMat(new THREE.MeshLambertMaterial({ color: 0x4a1111 }));

  const floorRelY = WEST_RAIL_FLOOR_Y - WEST_RAIL_HEAD_Y; // 1.30m above railhead (clears 1.12m wheels & 1.18m flanges!)

  // Shared bogie & aerodynamic shell geometries
  const wheelGeo = regGeo(new THREE.CylinderGeometry(0.56, 0.56, 0.24, 18));
  wheelGeo.rotateZ(Math.PI / 2);
  const wheelFlangeGeo = regGeo(new THREE.CylinderGeometry(0.62, 0.62, 0.05, 18));
  wheelFlangeGeo.rotateZ(Math.PI / 2);
  const wheelHubGeo = regGeo(new THREE.CylinderGeometry(0.22, 0.25, 0.30, 12));
  wheelHubGeo.rotateZ(Math.PI / 2);
  const wheelRimGeo = regGeo(new THREE.TorusGeometry(0.42, 0.035, 6, 16));
  wheelRimGeo.rotateY(Math.PI / 2);
  const axleGeo = regGeo(new THREE.CylinderGeometry(0.095, 0.095, 2.38, 10));
  axleGeo.rotateZ(Math.PI / 2);
  const bogieSideTopGeo = regGeo(new THREE.BoxGeometry(0.22, 0.22, 5.20));
  const bogieSideBotGeo = regGeo(new THREE.BoxGeometry(0.18, 0.14, 4.92));
  const bogieEqualizerGeo = regGeo(new THREE.BoxGeometry(0.10, 0.13, 3.96));
  const bogieEndTransomGeo = regGeo(new THREE.BoxGeometry(2.58, 0.20, 0.24));
  const bogieCrossGeo = regGeo(new THREE.BoxGeometry(2.62, 0.38, 0.88));
  const bogieBolsterPlankGeo = regGeo(new THREE.BoxGeometry(2.54, 0.12, 0.72));
  const springGeo = regGeo(new THREE.CylinderGeometry(0.11, 0.11, 0.38, 10));
  const primarySpringGeo = regGeo(new THREE.CylinderGeometry(0.075, 0.075, 0.28, 8));
  const damperGeo = regGeo(new THREE.CylinderGeometry(0.055, 0.055, 0.44, 8));
  const journalBoxGeo = regGeo(new THREE.BoxGeometry(0.30, 0.34, 0.36));
  const journalLidGeo = regGeo(new THREE.BoxGeometry(0.05, 0.24, 0.24));
  const pedestalJawGeo = regGeo(new THREE.BoxGeometry(0.24, 0.44, 0.14));
  const brakeShoeGeo = regGeo(new THREE.BoxGeometry(0.16, 0.30, 0.12));
  const brakeBeamGeo = regGeo(new THREE.BoxGeometry(1.76, 0.10, 0.12));
  const brakeCylGeo = regGeo(new THREE.CylinderGeometry(0.13, 0.13, 0.56, 10));
  brakeCylGeo.rotateX(Math.PI / 2);
  const tractionMotorGeo = regGeo(new THREE.CylinderGeometry(0.24, 0.24, 1.18, 10));
  tractionMotorGeo.rotateZ(Math.PI / 2);
  const portholeRingGeo = regGeo(new THREE.TorusGeometry(0.42, 0.065, 8, 18));
  portholeRingGeo.rotateY(Math.PI / 2);
  const portholeGlassGeo = regGeo(new THREE.CircleGeometry(0.38, 16));

  // Double-length aerodynamic dimensions (+20% taller walls & bulldog nose; 36.8m loco, 35.6m coaches & obs car)
  const LOCO_LEN = 36.8; // z ∈ [-18.4, +18.4]
  const LOCO_W = 4.48;
  const LOCO_HALF_W = LOCO_W * 0.5; // 2.24
  const LOCO_WALL_H = 3.86; // +20% (was 3.22): floorRelY (1.30) .. 5.16
  const LOCO_ROOF_RISE = 0.88; // peak at 6.04 above railhead
  const LOCO_NOSE_START_Z = 13.6; // nose spans z ∈ [13.6, 18.2] (+0.22 rounded prow -> 18.42)
  const LOCO_NOSE_LEN = 4.6;
  const LOCO_BODY_LEN = LOCO_NOSE_START_Z + LOCO_LEN * 0.5; // 32.0m (z ∈ [-18.4, +13.6], center z = -2.4)
  const LOCO_BODY_CENTER_Z = (LOCO_NOSE_START_Z - LOCO_LEN * 0.5) * 0.5; // -2.4
  const LOCO_SILL_Y = floorRelY + 2.48; // +20% taller proud bulldog nose (3.78m above railhead, was 3.36m)
  const LOCO_WS_BOT_Y = LOCO_SILL_Y - 0.04; // 3.74m
  const LOCO_WS_TOP_Y = floorRelY + LOCO_WALL_H - 0.20; // 4.96m (panoramic 1.22m windshield)
  const LOCO_CAB_FLOOR_Y = floorRelY + WEST_RAIL_CAB_FLOOR_STEP; // 2.20m above railhead
  const LOCO_CAB_START_Z = 11.20; // engine room z ∈ [-18.4, +11.20], elevated cab z ∈ [+11.20, +13.85]
  const LOCO_ENG_LOWER_H = 2.06; // 1.72 * 1.20
  const LOCO_ENG_MID_H = 0.98;   // 0.82 * 1.20
  const LOCO_ENG_UPPER_H = LOCO_WALL_H - LOCO_ENG_LOWER_H - LOCO_ENG_MID_H; // 0.82
  const LOCO_ENG_MID_Y = floorRelY + LOCO_ENG_LOWER_H + LOCO_ENG_MID_H * 0.5;
  const LOCO_ENG_UPPER_Y = floorRelY + LOCO_ENG_LOWER_H + LOCO_ENG_MID_H + LOCO_ENG_UPPER_H * 0.5;

  const COACH_LEN = 35.6; // z ∈ [-17.8, +17.8]
  const COACH_W = 4.42;
  const COACH_HALF_W = COACH_W * 0.5; // 2.21
  const COACH_WALL_H = 3.82; // +20% (was 3.18): floorRelY (1.30) .. 5.12
  const COACH_ROOF_RISE = 0.86; // peak at 5.98 above railhead
  const COACH_WIN_BOT = 1.22;
  const COACH_WIN_TOP = 2.94; // 1.72m tall panoramic windows

  const OBS_TAIL_START_Z = -11.8; // straight body z ∈ [-11.8, +17.8] (29.6m), rounded stern z ∈ [-17.8, -11.8] (6.0m)
  const OBS_TAIL_LEN = 6.0;
  const OBS_STRAIGHT_LEN = COACH_LEN * 0.5 - OBS_TAIL_START_Z; // 29.6m
  const OBS_STRAIGHT_CENTER_Z = (COACH_LEN * 0.5 + OBS_TAIL_START_Z) * 0.5; // +3.0m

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
  const obsStraightRoofGeo = regGeo(createStreamlinerRoofGeo(COACH_HALF_W, COACH_ROOF_RISE, OBS_STRAIGHT_LEN, 0.16));
  const obsTailRoofGeo = regGeo(
    createObsTailRoofGeo(COACH_HALF_W, OBS_TAIL_LEN, floorRelY + COACH_WALL_H, COACH_ROOF_RISE, 0.16)
  );
  const obsTailLowerGeo = regGeo(
    createObsTailBandGeo(COACH_HALF_W, OBS_TAIL_LEN, floorRelY - 0.14, floorRelY + COACH_WIN_BOT, 0.16, 0, 32)
  );
  const obsTailUpperGeo = regGeo(
    createObsTailBandGeo(COACH_HALF_W, OBS_TAIL_LEN, floorRelY + COACH_WIN_TOP, floorRelY + COACH_WALL_H + 0.02, 0.16, 0, 32)
  );
  const obsTailStripeGeo = regGeo(
    createObsTailBandGeo(COACH_HALF_W, OBS_TAIL_LEN, floorRelY + 0.78, floorRelY + 1.08, 0.04, 0.03, 32)
  );
  const obsTailChromeHiGeo = regGeo(
    createObsTailBandGeo(COACH_HALF_W, OBS_TAIL_LEN, floorRelY + 1.09, floorRelY + 1.16, 0.05, 0.04, 32)
  );
  const obsTailChromeLoGeo = regGeo(
    createObsTailBandGeo(COACH_HALF_W, OBS_TAIL_LEN, floorRelY + 0.70, floorRelY + 0.77, 0.05, 0.04, 32)
  );
  const obsTailSillGeo = regGeo(
    createObsTailBandGeo(COACH_HALF_W, OBS_TAIL_LEN, floorRelY + COACH_WIN_BOT - 0.02, floorRelY + COACH_WIN_BOT + 0.05, 0.19, 0.02, 32)
  );
  const obsTailLintelGeo = regGeo(
    createObsTailBandGeo(COACH_HALF_W, OBS_TAIL_LEN, floorRelY + COACH_WIN_TOP - 0.04, floorRelY + COACH_WIN_TOP + 0.03, 0.19, 0.02, 32)
  );
  const obsTailDripGeo = regGeo(
    createObsTailBandGeo(COACH_HALF_W, OBS_TAIL_LEN, floorRelY + COACH_WALL_H - 0.10, floorRelY + COACH_WALL_H - 0.02, 0.06, 0.04, 32)
  );
  const obsTailGlassGeo = regGeo(
    createObsTailGlassGeo(COACH_HALF_W - 0.08, OBS_TAIL_LEN - 0.08, floorRelY + COACH_WIN_BOT + 0.02, floorRelY + COACH_WIN_TOP - 0.02, 32)
  );
  const obsTailUnderframeGeo = regGeo(
    createObsTailFloorGeo(COACH_HALF_W - 0.08, OBS_TAIL_LEN - 0.08, floorRelY - 0.12, floorRelY - 0.04, 28)
  );
  const obsTailFloorGeo = regGeo(
    createObsTailFloorGeo(COACH_HALF_W - 0.12, OBS_TAIL_LEN - 0.12, floorRelY - 0.04, floorRelY + 0.02, 28)
  );
  const obsTailCarpetGeo = regGeo(
    createObsTailFloorGeo(COACH_HALF_W - 0.56, OBS_TAIL_LEN - 0.56, floorRelY + 0.015, floorRelY + 0.036, 24)
  );
  const obsTailWainscotGeo = regGeo(
    createObsTailBandGeo(COACH_HALF_W - 0.16, OBS_TAIL_LEN - 0.16, floorRelY + 0.02, floorRelY + COACH_WIN_BOT - 0.02, 0.05, 0, 28)
  );

  // Detailed 1930s Commonwealth / Blomberg passenger & EMD diesel trucks:
  // arched upper/lower sideframes, end transoms, pedestal jaws, hinged journal boxes, primary & secondary
  // coil spring nests, hydraulic dampers, equalizer bars, full axles, wheel hubs/rims, brake shoes/beams & cylinders.
  const addBogie = (parent: THREE.Group, localZ: number, threeAxle: boolean) => {
    const bg = new THREE.Group();
    bg.position.set(0, 0.56, localZ);
    const axles = threeAxle ? [-1.92, 0, 1.92] : [-1.52, 1.52];
    const frameScaleZ = threeAxle ? 1.0 : 0.80;
    const endTransomZ = threeAxle ? 2.52 : 2.02;

    for (const sgn of [-1, 1] as const) {
      const fx = sgn * 1.24;
      // Upper heavy cast-steel arch rail + lower tie chord + equalizer bar
      const topRail = new THREE.Mesh(bogieSideTopGeo, bogieMat);
      topRail.position.set(fx, 0.30, 0);
      topRail.scale.z = frameScaleZ;
      const botRail = new THREE.Mesh(bogieSideBotGeo, bogieMat);
      botRail.position.set(fx, -0.18, 0);
      botRail.scale.z = frameScaleZ;
      const eqBar = new THREE.Mesh(bogieEqualizerGeo, steelGrateMat);
      eqBar.position.set(fx + sgn * 0.06, -0.12, 0);
      eqBar.scale.z = frameScaleZ;
      bg.add(topRail, botRail, eqBar);

      // Secondary bolster coil spring nest (twin coil springs + vertical hydraulic shock damper)
      for (const spz of [-0.42, 0.42]) {
        const sp = new THREE.Mesh(springGeo, steelGrateMat);
        sp.position.set(fx + sgn * 0.02, 0.02, spz);
        bg.add(sp);
      }
      const damper = new THREE.Mesh(damperGeo, chromeTrimMat);
      damper.position.set(fx + sgn * 0.07, 0.05, 0);
      bg.add(damper);

      // Horizontal cast-iron air brake cylinders mounted along upper sideframe
      for (const bcz of threeAxle ? [-1.02, 1.02] : [-0.82, 0.82]) {
        const bc = new THREE.Mesh(brakeCylGeo, engineBlockMat);
        bc.position.set(fx + sgn * 0.14, 0.24, bcz);
        bg.add(bc);
      }

      // Per-axle pedestal jaws, roller-bearing journal boxes with hinged brass lids & primary coil springs
      for (const az of axles) {
        const jb = new THREE.Mesh(journalBoxGeo, bogieMat);
        jb.position.set(sgn * 1.30, 0.0, az);
        const lid = new THREE.Mesh(journalLidGeo, brassMat);
        lid.position.set(sgn * 1.46, 0.0, az);
        bg.add(jb, lid);
        for (const jOff of [-0.24, 0.24]) {
          const jaw = new THREE.Mesh(pedestalJawGeo, bogieMat);
          jaw.position.set(fx, 0.04, az + jOff);
          bg.add(jaw);
        }
        const pSpring = new THREE.Mesh(primarySpringGeo, steelGrateMat);
        pSpring.position.set(fx + sgn * 0.02, 0.24, az);
        bg.add(pSpring);
      }
    }

    // Central swing-hanger bolster, lower spring plank & front/rear end transoms
    const cross = new THREE.Mesh(bogieCrossGeo, bogieMat);
    cross.position.y = 0.18;
    const plank = new THREE.Mesh(bogieBolsterPlankGeo, steelGrateMat);
    plank.position.y = -0.18;
    bg.add(cross, plank);
    for (const tz of [-endTransomZ, endTransomZ]) {
      const transom = new THREE.Mesh(bogieEndTransomGeo, bogieMat);
      transom.position.set(0, 0.24, tz);
      bg.add(transom);
    }

    // Full steel wheelsets (axles, beveled hubs, rims, flanges), cast-iron brake shoes/beams & traction motors
    for (let ai = 0; ai < axles.length; ai++) {
      const az = axles[ai];
      const axle = new THREE.Mesh(axleGeo, steelGrateMat);
      axle.position.set(0, 0, az);
      bg.add(axle);

      for (const sgn of [-1, 1] as const) {
        const w = new THREE.Mesh(wheelGeo, bogieMat);
        w.position.set(sgn * 0.78, 0, az);
        const hub = new THREE.Mesh(wheelHubGeo, steelGrateMat);
        hub.position.set(sgn * 0.80, 0, az);
        const rim = new THREE.Mesh(wheelRimGeo, chromeTrimMat);
        rim.position.set(sgn * 0.90, 0, az);
        const fl = new THREE.Mesh(wheelFlangeGeo, chromeTrimMat);
        fl.position.set(sgn * 0.67, 0, az);
        bg.add(w, hub, rim, fl);

        // Dual clasp brake shoes hugging front & rear tread of each wheel
        for (const bDir of [-1, 1] as const) {
          const shoe = new THREE.Mesh(brakeShoeGeo, engineBlockMat);
          shoe.position.set(sgn * 0.78, 0.02, az + bDir * 0.60);
          shoe.rotation.x = -bDir * 0.16;
          bg.add(shoe);
        }
      }
      // Cross brake hanger beam linking left & right brake shoes on each axle
      const beamDir = az >= 0 ? -1 : 1;
      const bBeam = new THREE.Mesh(brakeBeamGeo, bogieMat);
      bBeam.position.set(0, 0.02, az + beamDir * 0.62);
      bg.add(bBeam);

      // Axle-hung traction motor housings on the outer powered axles of 3-axle EMD locomotive trucks
      if (threeAxle && ai !== 1) {
        const tm = new THREE.Mesh(tractionMotorGeo, engineBlockMat);
        tm.position.set(0, 0.06, az - Math.sign(az) * 0.42);
        bg.add(tm);
      }
    }
    parent.add(bg);
  };

  // Inter-car black bellows, threshold floor plates, and drawbar couplers are built dynamically per
  // consist joint (createInterCarGangway) so both ends remain attached to neighboring cars and stretch
  // smoothly through curves.

  // End bulkhead wall with a REAL open 1.56m center doorway + sealed roof arch cap above
  const addEndBulkheadWithDoorway = (
    parent: THREE.Group,
    zPos: number,
    carW: number,
    wallH: number,
    roofCapGeo?: THREE.BufferGeometry,
    doorH = 2.82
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

  interface BuiltObservation extends BuiltCoach {
    headlightLens: THREE.Mesh;
    markerMeshes: THREE.Mesh[];
  }

  // Pierced-window geometry definitions shared with shadow occluders (double-length 36.8m loco & 35.6m coaches)
  const LOCO_PORTHOLE_ZS = [-15.8, -12.7, -9.6, -6.5, -3.4, -0.3, 2.8, 5.9, 9.0];
  const LOCO_ENGINE_MID_SEGS: Array<[number, number]> = [
    [-18.4, -16.20],
    [-15.40, -13.10],
    [-12.30, -10.00],
    [-9.20, -6.90],
    [-6.10, -3.80],
    [-3.00, -0.70],
    [0.10, 2.40],
    [3.20, 5.50],
    [6.30, 8.60],
    [9.40, LOCO_CAB_START_Z],
  ];
  const COACH_WIN_CENTERS = [-12.5, -10.0, -7.5, -5.0, -2.5, 0.0, 2.5, 5.0, 7.5, 10.0, 12.5];
  const COACH_PIER_RANGES: Array<[number, number]> = [
    [-14.90, -13.43],
    [-11.57, -10.93],
    [-9.07, -8.43],
    [-6.57, -5.93],
    [-4.07, -3.43],
    [-1.57, -0.93],
    [0.93, 1.57],
    [3.43, 4.07],
    [5.93, 6.57],
    [8.43, 9.07],
    [10.93, 11.57],
    [13.43, 14.90],
  ];
  const OBS_WIN_CENTERS = [-10.0, -7.5, -5.0, -2.5, 0.0, 2.5, 5.0, 7.5, 10.0, 12.5];
  const OBS_PIER_RANGES: Array<[number, number]> = [
    [-11.80, -10.93],
    [-9.07, -8.43],
    [-6.57, -5.93],
    [-4.07, -3.43],
    [-1.57, -0.93],
    [0.93, 1.57],
    [3.43, 4.07],
    [5.93, 6.57],
    [8.43, 9.07],
    [10.93, 11.57],
    [13.43, 14.90],
  ];

  /**
   * Double-Length 1930s EMD E-unit Rounded Bulldog-Nose Diesel Locomotive (36.8m, +Z = nose forward).
   * Features raised underframe/floor clearing the 1.18m wheel flanges, tall sculpted 3D rounded
   * aerodynamic bulldog nose, elevated panoramic engineer's cab with split-vee windshield,
   * Art Deco illuminated numberboards, long twin-prime-mover engine room corridor with 9 pierced
   * chrome portholes per side, and detailed cab interior.
   */
  function buildEmdLocomotive(): BuiltLoco {
    const root = new THREE.Group();
    const len = LOCO_LEN;
    const w = LOCO_W;
    const halfW = LOCO_HALF_W;
    const wallH = LOCO_WALL_H;
    const engLen = LOCO_CAB_START_Z + len * 0.5; // 29.6m (z ∈ [-18.4, +11.2])
    const engCenterZ = (LOCO_CAB_START_Z - len * 0.5) * 0.5; // -3.60m
    const cabWallLen = 2.65; // z ∈ [11.20, 13.85]
    const cabWallCenterZ = LOCO_CAB_START_Z + cabWallLen * 0.5; // 12.525m
    const bodyFullLen = LOCO_CAB_START_Z + cabWallLen + len * 0.5; // 32.25m (z ∈ [-18.4, +13.85])
    const bodyFullCenterZ = (LOCO_CAB_START_Z + cabWallLen - len * 0.5) * 0.5; // -2.275m
    const noseTipZ = LOCO_NOSE_START_Z + LOCO_NOSE_LEN; // 18.20m (+0.22 rounded prow -> 18.42)

    // 1. Heavy steel underframe deck strictly above wheel flange top (y ∈ [1.19, 1.26]),
    //    between-bogies long fuel tank (z ∈ [-7.4, +7.4]), walkable engine hallway & elevated cab deck
    const underframe = new THREE.Mesh(regGeo(new THREE.BoxGeometry(w - 0.14, 0.07, 33.0)), bogieMat);
    underframe.position.set(0, floorRelY - 0.075, -1.9);
    const fuelTank = new THREE.Mesh(regGeo(new THREE.BoxGeometry(w - 0.72, 0.72, 14.8)), bogieMat);
    fuelTank.position.set(0, 0.82, 0.0);
    const hallwayFloor = new THREE.Mesh(regGeo(new THREE.BoxGeometry(w - 0.24, 0.06, engLen)), steelGrateMat);
    hallwayFloor.position.set(0, floorRelY - 0.02, engCenterZ);
    // Three clean entry steps rising +0.90m into the elevated EMD engineer's cab deck
    const step1 = new THREE.Mesh(regGeo(new THREE.BoxGeometry(1.56, 0.24, 0.26)), steelGrateMat);
    step1.position.set(0, floorRelY + 0.12, 10.62);
    const step2 = new THREE.Mesh(regGeo(new THREE.BoxGeometry(1.56, 0.52, 0.26)), steelGrateMat);
    step2.position.set(0, floorRelY + 0.26, 10.86);
    const step3 = new THREE.Mesh(regGeo(new THREE.BoxGeometry(1.56, 0.76, 0.26)), steelGrateMat);
    step3.position.set(0, floorRelY + 0.38, 11.10);
    const cabPlinth = new THREE.Mesh(regGeo(new THREE.BoxGeometry(w - 0.28, WEST_RAIL_CAB_FLOOR_STEP - 0.04, 2.84)), bogieMat);
    cabPlinth.position.set(0, floorRelY + (WEST_RAIL_CAB_FLOOR_STEP - 0.04) * 0.5, 12.62);
    const cabFloor = new THREE.Mesh(regGeo(new THREE.BoxGeometry(w - 0.26, 0.06, 2.86)), interiorWoodMat);
    cabFloor.position.set(0, LOCO_CAB_FLOOR_Y - 0.01, 12.62);
    root.add(underframe, fuelTank, hallwayFloor, step1, step2, step3, cabPlinth, cabFloor);

    // 2. Smooth curved aerodynamic turtle-back roof spanning z ∈ [-18.4, +13.6]
    const roof = new THREE.Mesh(locoRoofGeo, roofSilverMat);
    roof.position.set(0, floorRelY + wallH, LOCO_BODY_CENTER_Z);
    const hallLight = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.56, 0.06, 28.8)), lampGlowMat);
    hallLight.position.set(0, floorRelY + wallH + 0.30, -3.2);
    root.add(roof, hallLight);

    // 3. Pierced Side Walls (engine room with 9 real portholes + elevated cab side window + sealed skirts!)
    const cabWinBotY = LOCO_WS_BOT_Y; // 3.74m
    const cabWinTopY = LOCO_WS_TOP_Y - 0.04; // 4.92m
    const cabWinH = cabWinTopY - cabWinBotY; // 1.18m
    const cabWinMidY = (cabWinBotY + cabWinTopY) * 0.5;
    for (const sgn of [-1, 1] as const) {
      const sx = sgn * (halfW - 0.08);
      // Engine room lower fluted stainless body wall (z ∈ [-18.4, +11.20])
      const engLower = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.16, LOCO_ENG_LOWER_H, engLen)), flutedSilverMat);
      engLower.position.set(sx, floorRelY + LOCO_ENG_LOWER_H * 0.5, engCenterZ);
      // Cab side lower fluted wall rising cleanly to cab window sill (z ∈ [+11.20, +13.85])
      const cabLowerH = cabWinBotY - floorRelY;
      const cabLower = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.16, cabLowerH, cabWallLen)), flutedSilverMat);
      cabLower.position.set(sx, floorRelY + cabLowerH * 0.5, cabWallCenterZ);
      // Lower side skirt apron concealing underframe between bogies (z ∈ [-8.6, +8.6])
      const sideSkirt = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.12, 0.52, 17.2)), smoothSilverMat);
      sideSkirt.position.set(sx + sgn * 0.02, floorRelY - 0.24, 0.0);
      // Engine room upper shoulder letterboard above portholes
      const engUpper = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.16, LOCO_ENG_UPPER_H, engLen)), smoothSilverMat);
      engUpper.position.set(sx, LOCO_ENG_UPPER_Y, engCenterZ);
      // Cab upper eave strip above side cab window
      const cabUpperH = floorRelY + wallH - cabWinTopY;
      const cabUpper = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.16, cabUpperH, cabWallLen)), smoothSilverMat);
      cabUpper.position.set(sx, cabWinTopY + cabUpperH * 0.5, cabWallCenterZ);
      // Cab front A-pillar post (z ∈ [13.52, 13.85])
      const cabFrontPost = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.16, cabWinH + 0.06, 0.33)), flutedSilverMat);
      cabFrontPost.position.set(sx, cabWinMidY, 13.685);
      // Chrome drip rail sealing the roof-to-wall eave seam
      const dripRail = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.08, 0.08, bodyFullLen)), chromeTrimMat);
      dripRail.position.set(sx + sgn * 0.08, floorRelY + wallH - 0.06, bodyFullCenterZ);
      // Stainless intake louver strip along upper engine room
      const louver = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.06, 0.58, 26.4)), louverMat);
      louver.position.set(sx + sgn * 0.08, LOCO_ENG_UPPER_Y, -3.4);
      // Crimson Art Deco speed stripe & twin chrome trim rails
      const stripe = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.06, 0.42, bodyFullLen)), crimsonStripeMat);
      stripe.position.set(sx + sgn * 0.08, floorRelY + 1.62, bodyFullCenterZ);
      const chromeHi = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.07, 0.08, bodyFullLen + 0.08)), chromeTrimMat);
      chromeHi.position.set(sx + sgn * 0.09, floorRelY + 1.88, bodyFullCenterZ + 0.02);
      const chromeLo = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.07, 0.08, bodyFullLen + 0.08)), chromeTrimMat);
      chromeLo.position.set(sx + sgn * 0.09, floorRelY + 1.36, bodyFullCenterZ + 0.02);
      const chromeBelt = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.06, 0.07, bodyFullLen)), chromeTrimMat);
      chromeBelt.position.set(sx + sgn * 0.08, floorRelY + 0.14, bodyFullCenterZ);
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

      // Engine-room middle band (height 0.98m) with 9 pierced chrome portholes
      for (const [z0, z1] of LOCO_ENGINE_MID_SEGS) {
        const seg = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.16, LOCO_ENG_MID_H + 0.02, z1 - z0)), flutedSilverMat);
        seg.position.set(sx, LOCO_ENG_MID_Y, (z0 + z1) * 0.5);
        root.add(seg);
      }
      for (const pz of LOCO_PORTHOLE_ZS) {
        const ring = new THREE.Mesh(portholeRingGeo, chromeTrimMat);
        ring.position.set(sx + sgn * 0.08, LOCO_ENG_MID_Y, pz);
        const glass = new THREE.Mesh(portholeGlassGeo, clearGlassMat);
        glass.rotation.y = sgn * (Math.PI / 2);
        glass.position.set(sx, LOCO_ENG_MID_Y, pz);
        root.add(ring, glass);
      }
      // See-through elevated cab side window (z ∈ [11.20, 13.52])
      const cabSideGlass = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.05, cabWinH - 0.04, 2.30)), clearGlassMat);
      cabSideGlass.position.set(sx, cabWinMidY, 12.36);
      const cabFrameTop = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.19, 0.07, 2.36)), chromeTrimMat);
      cabFrameTop.position.set(sx, cabWinTopY, 12.36);
      const cabFrameBot = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.19, 0.07, 2.36)), chromeTrimMat);
      cabFrameBot.position.set(sx, cabWinBotY, 12.36);
      // Crew side-door grab rails behind cab
      for (const gOff of [10.45, 11.02]) {
        const grab = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.025, 0.025, 2.15, 6)), chromeTrimMat);
        grab.position.set(sx + sgn * 0.11, floorRelY + 1.32, gOff);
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
      const wingBack = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.07, 0.42, 2.45)), crimsonStripeMat);
      wingBack.position.set(sgn * 2.13, floorRelY + 1.60, LOCO_NOSE_START_Z + 1.35);
      wingBack.rotation.y = -sgn * 0.14;
      wingBack.rotation.x = 0.08;
      const wingFwd = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.07, 0.34, 1.85)), crimsonStripeMat);
      wingFwd.position.set(sgn * 1.66, floorRelY + 1.40, LOCO_NOSE_START_Z + 3.22);
      wingFwd.rotation.y = -sgn * 0.44;
      wingFwd.rotation.x = 0.12;
      const wingChrome = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.08, 0.08, 2.45)), chromeTrimMat);
      wingChrome.position.set(sgn * 2.15, floorRelY + 1.86, LOCO_NOSE_START_Z + 1.35);
      wingChrome.rotation.y = -sgn * 0.14;
      wingChrome.rotation.x = 0.08;
      root.add(wingBack, wingFwd, wingChrome);
    }

    // 7 Curved Art Deco chrome nose grille bars & winged Zephyr medallion across the taller bulldog prow
    for (let i = 0; i < 7; i++) {
      const gw = 2.28 - i * 0.14;
      const slat = new THREE.Mesh(regGeo(new THREE.BoxGeometry(gw, 0.085, 0.24)), chromeTrimMat);
      slat.position.set(0, 1.02 + i * 0.24, noseTipZ + 0.14 - i * 0.048);
      root.add(slat);
    }
    const emblem = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.48, 0.48, 0.12, 16)), crimsonStripeMat);
    emblem.rotation.x = Math.PI / 2;
    emblem.position.set(0, 2.82, noseTipZ - 0.06);
    const emblemRing = new THREE.Mesh(regGeo(new THREE.TorusGeometry(0.50, 0.065, 8, 16)), chromeTrimMat);
    emblemRing.position.set(0, 2.82, noseTipZ - 0.02);
    root.add(emblem, emblemRing);

    // Streamlined sloped pilot / cowcatcher & heavy knuckle coupler
    const pilot = new THREE.Mesh(regGeo(new THREE.BoxGeometry(w * 0.72, 0.56, 1.05)), bogieMat);
    pilot.position.set(0, 0.46, noseTipZ - 0.22);
    pilot.rotation.x = 0.26;
    const coupler = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.44, 0.32, 0.78)), bogieMat);
    coupler.position.set(0, 0.62, noseTipZ + 0.32);
    root.add(pilot, coupler);

    // Sealed Curved Wraparound Cab Brow Fairing continuing the curved roof smoothly over the windshield
    const cabBrow = new THREE.Mesh(locoCabBrowGeo, roofSilverMat);
    cabBrow.position.set(0, 0, LOCO_NOSE_START_Z - 0.08);
    root.add(cabBrow);

    // Sealed Panoramic Split-Vee Front Cab Windshield
    const wsBotY = LOCO_WS_BOT_Y;
    const wsTopY = LOCO_WS_TOP_Y;
    const wsMidY = (wsBotY + wsTopY) * 0.5;
    const wsH = wsTopY - wsBotY;
    const wsCenterZ = LOCO_NOSE_START_Z + 0.80;
    const wsEdgeZ = LOCO_NOSE_START_Z + 0.26;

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

      const cornerCheek = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.28, wsH + 0.28, 0.56)), smoothSilverMat);
      cornerCheek.position.set(sgn * (halfW - 0.14), wsMidY + 0.04, LOCO_NOSE_START_Z + 0.12);
      cornerCheek.rotation.x = -0.16;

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

    // Upper Mars warning light integrated in curved brow + recessed twin-beam main headlight on nose crown
    const marsHousing = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.28, 0.34, 0.72, 14)), chromeTrimMat);
    marsHousing.rotation.x = Math.PI / 2;
    marsHousing.position.set(0, wsTopY + 0.32, LOCO_NOSE_START_Z + 0.92);
    const marsLens = new THREE.Mesh(regGeo(new THREE.SphereGeometry(0.22, 10, 8)), headlightOnMat);
    marsLens.position.set(0, wsTopY + 0.32, LOCO_NOSE_START_Z + 1.26);

    const hlHousing = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.36, 0.44, 0.92, 14)), chromeTrimMat);
    hlHousing.rotation.x = Math.PI / 2;
    hlHousing.position.set(0, 3.40, noseTipZ - 1.18);
    const headlightLens = new THREE.Mesh(regGeo(new THREE.SphereGeometry(0.30, 10, 8)), headlightOnMat);
    headlightLens.position.set(0, 3.40, noseTipZ - 0.75);
    root.add(marsHousing, marsLens, hlHousing, headlightLens);

    const markerMeshes: THREE.Mesh[] = [];
    for (const sgn of [-1, 1] as const) {
      const mRing = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.15, 0.16, 0.24, 10)), chromeTrimMat);
      mRing.rotation.x = Math.PI / 2;
      mRing.position.set(sgn * 1.44, 3.26, noseTipZ - 1.42);
      const mMesh = new THREE.Mesh(regGeo(new THREE.SphereGeometry(0.13, 8, 6)), markerRedMat);
      mMesh.position.set(sgn * 1.44, 3.26, noseTipZ - 1.30);
      root.add(mRing, mMesh);
      markerMeshes.push(mMesh);
    }

    // 5. Interior Engine Room Hallway (tandem twin-bank V16 diesel prime movers flanking wide walkable center aisle)
    for (const sgn of [-1, 1] as const) {
      for (const ez of [-10.6, 1.8]) {
        const engineBase = new THREE.Mesh(regGeo(new THREE.BoxGeometry(1.04, 1.62, 10.6)), engineBlockMat);
        engineBase.position.set(sgn * 1.48, floorRelY + 0.81, ez);
        const cylBank = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.76, 0.50, 9.8)), steelGrateMat);
        cylBank.position.set(sgn * 1.42, floorRelY + 1.82, ez);
        const fuelPipe = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.055, 0.055, 10.0, 8)), brassMat);
        fuelPipe.rotation.x = Math.PI / 2;
        fuelPipe.position.set(sgn * 0.98, floorRelY + 1.66, ez);
        root.add(engineBase, cylBank, fuelPipe);
      }
      const handrail = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.036, 0.036, 26.2, 8)), safetyYellowMat);
      handrail.rotation.x = Math.PI / 2;
      handrail.position.set(sgn * 0.88, floorRelY + 1.14, -4.1);
      root.add(handrail);
    }

    // 6. Elevated Front Cab Interior: Open Bulkhead, Control Stand, Glowing Brass Gauges, Levers & Crew Seats
    addEndBulkheadWithDoorway(root, 10.60, w - 0.24, wallH, undefined, 3.10);
    const desk = new THREE.Mesh(regGeo(new THREE.BoxGeometry(3.64, 1.24, 0.96)), bogieMat);
    desk.position.set(0, LOCO_CAB_FLOOR_Y + 0.62, 13.55);
    const gaugePanel = new THREE.Mesh(regGeo(new THREE.BoxGeometry(1.52, 0.44, 0.12)), gaugeGlowMat);
    gaugePanel.position.set(0.88, LOCO_CAB_FLOOR_Y + 1.34, 13.64);
    gaugePanel.rotation.x = -0.35;
    const throttle = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.03, 0.038, 0.46, 8)), brassMat);
    throttle.position.set(0.58, LOCO_CAB_FLOOR_Y + 1.40, 13.34);
    throttle.rotation.x = -0.35;
    const brakeLever = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.03, 0.038, 0.42, 8)), crimsonStripeMat);
    brakeLever.position.set(1.18, LOCO_CAB_FLOOR_Y + 1.38, 13.34);
    brakeLever.rotation.x = 0.25;
    root.add(desk, gaugePanel, throttle, brakeLever);

    for (const sgn of [-1, 1] as const) {
      const ped = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.08, 0.16, 0.64, 8)), bogieMat);
      ped.position.set(sgn * 1.36, LOCO_CAB_FLOOR_Y + 0.32, 12.45);
      const seat = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.72, 0.18, 0.68)), upholsteryMat);
      seat.position.set(sgn * 1.36, LOCO_CAB_FLOOR_Y + 0.70, 12.45);
      const back = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.72, 0.82, 0.16)), upholsteryMat);
      back.position.set(sgn * 1.36, LOCO_CAB_FLOOR_Y + 1.12, 12.14);
      root.add(ped, seat, back);
    }

    // 7. Rear Bulkhead Doorway + Sealed Roof End-Cap (stretching bellows connects to Car 1 Diner)
    addEndBulkheadWithDoorway(root, -len * 0.5 + 0.10, w - 0.22, wallH, locoRoofEndCapGeo, 2.82);

    // 8. Streamlined Roofline Details: 6 radiator fan shrouds, 4 exhaust stacks & 3-chime brass horns
    const roofPeakY = floorRelY + wallH + LOCO_ROOF_RISE;
    for (const fz of [-15.2, -10.8, -6.4, -2.0, 2.4, 6.8]) {
      const fanRing = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.92, 1.02, 0.14, 16)), roofSilverMat);
      fanRing.position.set(0, roofPeakY - 0.01, fz);
      const fanWell = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.78, 0.78, 0.16, 14)), bogieMat);
      fanWell.position.set(0, roofPeakY + 0.0, fz);
      root.add(fanRing, fanWell);
    }
    for (const ez of [-13.0, -8.6, 0.2, 4.6]) {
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
      horn.position.set(hx, roofPeakY - 0.01, 11.95);
      root.add(horn);
    }

    // Heavy 3-axle A1A-A1A Blomberg diesel trucks (top of flanges 1.18m < floor underframe 1.19m!)
    addBogie(root, 11.8, true);
    addBogie(root, -11.8, true);

    return { root, headlightLens, marsLens, markerMeshes };
  }

  /**
   * Double-Length Walkable Luxury Fluted-Silver Coach (35.6m; Car 1 = Dining Car, Car 2 = Parlor Lounge).
   * Features raised floor clearing the bogie wheels, smooth extruded curved turtle-back roof with
   * sealed arch end-caps, vaulted ceiling, 11 true pierced panoramic window bays, openable vestibule
   * doors at ±15.8m, luxury Art Deco furnishings, and sealed walkable inter-car gangways at both ends.
   */
  function buildCoach(isLounge: boolean): BuiltCoach {
    const root = new THREE.Group();
    const len = COACH_LEN;
    const w = COACH_W;
    const halfW = COACH_HALF_W;
    const wallH = COACH_WALL_H;
    const doors: BuiltCoach['doors'] = [];

    // 1. Underframe plate strictly above 1.18m wheel flanges, twin underframe equipment boxes, walkable mahogany floor
    const underframe = new THREE.Mesh(regGeo(new THREE.BoxGeometry(w - 0.16, 0.07, len)), bogieMat);
    underframe.position.set(0, floorRelY - 0.075, 0);
    for (const bz of [-4.2, 4.2]) {
      const batteryBox = new THREE.Mesh(regGeo(new THREE.BoxGeometry(w - 0.85, 0.68, 6.4)), bogieMat);
      batteryBox.position.set(0, 0.82, bz);
      root.add(batteryBox);
    }
    const floor = new THREE.Mesh(regGeo(new THREE.BoxGeometry(w - 0.22, 0.06, len)), interiorWoodMat);
    floor.position.set(0, floorRelY - 0.02, 0);
    const carpet = new THREE.Mesh(regGeo(new THREE.BoxGeometry(1.52, 0.025, len - 0.24)), carpetMat);
    carpet.position.set(0, floorRelY + 0.022, 0);
    root.add(underframe, floor, carpet);

    // 2. Smooth extruded curved roof + vaulted cream ceiling + Art Deco cove lighting
    const roof = new THREE.Mesh(coachRoofGeo, roofSilverMat);
    roof.position.set(0, floorRelY + wallH, 0);
    const ceiling = new THREE.Mesh(regGeo(new THREE.BoxGeometry(w - 0.48, 0.08, len - 0.36)), interiorCreamMat);
    ceiling.position.set(0, floorRelY + wallH + 0.26, 0);
    const coveLight = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.72, 0.06, len - 1.6)), lampGlowMat);
    coveLight.position.set(0, floorRelY + wallH + 0.20, 0);
    root.add(roof, ceiling, coveLight);

    // 3. True Pierced Side Walls & Real Openable Vestibule Doorways (z = ±15.8, opening width 1.80m)
    // Door openings: z ∈ [-16.7, -14.9] and [+14.9, +16.7] -> ZERO solid wall behind doors!
    // 11 Wide Panoramic Window Bays: centers at z = -12.5 .. +12.5 (each 1.86m wide × 1.40m tall)
    const winCenters = COACH_WIN_CENTERS;
    const pierRanges = COACH_PIER_RANGES;
    const doorOffsets = getWestRailDoorOffsets(isLounge ? 2 : 1);
    const winH = COACH_WIN_TOP - COACH_WIN_BOT; // 1.40m
    const winMid = (COACH_WIN_BOT + COACH_WIN_TOP) * 0.5; // 1.82m above floor
    const upperBandH = wallH - COACH_WIN_TOP; // 0.66m

    for (const sgn of [-1, 1] as const) {
      const sx = sgn * (halfW - 0.08);
      // Center body lower fluted wall between the two vestibule doors (z ∈ [-14.9, +14.9])
      const midLower = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.16, COACH_WIN_BOT, 29.80)), flutedSilverMat);
      midLower.position.set(sx, floorRelY + COACH_WIN_BOT * 0.5, 0);
      const sideSkirt = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.12, 0.48, 17.2)), smoothSilverMat);
      sideSkirt.position.set(sx + sgn * 0.02, floorRelY - 0.22, 0);
      const midStripe = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.06, 0.30, 29.84)), crimsonStripeMat);
      midStripe.position.set(sx + sgn * 0.08, floorRelY + 0.93, 0);
      const midChromeHi = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.07, 0.07, 29.84)), chromeTrimMat);
      midChromeHi.position.set(sx + sgn * 0.09, floorRelY + 1.125, 0);
      const midChromeLo = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.07, 0.07, 29.84)), chromeTrimMat);
      midChromeLo.position.set(sx + sgn * 0.09, floorRelY + 0.735, 0);

      // End corner panels outside the vestibule doors (z ∈ ±[16.70, 17.80])
      for (const zSgn of [-1, 1] as const) {
        const corner = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.16, wallH, 1.10)), flutedSilverMat);
        corner.position.set(sx, floorRelY + wallH * 0.5, zSgn * 17.25);
        root.add(corner);
      }

      // Full-length upper letterboard above windows & doors
      const upperBand = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.16, upperBandH + 0.02, len)), smoothSilverMat);
      upperBand.position.set(sx, floorRelY + COACH_WIN_TOP + upperBandH * 0.5, 0);
      const chromeEave = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.07, 0.08, len)), chromeTrimMat);
      chromeEave.position.set(sx + sgn * 0.08, floorRelY + COACH_WIN_TOP + 0.04, 0);
      const dripRail = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.08, 0.08, len)), chromeTrimMat);
      dripRail.position.set(sx + sgn * 0.08, floorRelY + wallH - 0.06, 0);

      // Overhead chrome luggage rack & mahogany wainscoting inside coach
      const rack = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.58, 0.05, 29.2)), chromeTrimMat);
      rack.position.set(sgn * (halfW - 0.46), floorRelY + COACH_WIN_TOP + 0.12, 0);
      const wainscot = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.05, COACH_WIN_BOT - 0.04, 29.4)), interiorWoodMat);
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

      // 11 wide transparent panoramic window panes with chrome frames
      for (const wz of winCenters) {
        const pane = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.05, winH - 0.04, 1.86)), clearGlassMat);
        pane.position.set(sx, floorRelY + winMid, wz);
        const sill = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.20, 0.07, 1.92)), chromeTrimMat);
        sill.position.set(sx, floorRelY + COACH_WIN_BOT + 0.01, wz);
        const lintel = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.20, 0.07, 1.92)), chromeTrimMat);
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
        const dLower = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.11, 1.26, 1.78)), smoothSilverMat);
        dLower.position.y = 0.63;
        const dGlass = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.05, 1.50, 1.32)), clearGlassMat);
        dGlass.position.y = 2.01;
        const dTop = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.11, 0.18, 1.78)), chromeTrimMat);
        dTop.position.y = 2.85;
        for (const sSide of [-1, 1] as const) {
          const dStile = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.11, 1.54, 0.23)), chromeTrimMat);
          dStile.position.set(0, 2.01, sSide * 0.77);
          doorGrp.add(dStile);
        }
        doorGrp.add(dLower, dGlass, dTop);
        root.add(doorGrp);
        doors.push({ group: doorGrp, baseZ: dz, dir: dz >= 0 ? -1 : 1, side: sgn });
      }
    }

    // 4. Luxury Coach Seating & Art Deco Tables (aligned with all 11 window bays, wide 1.52m walkable aisle!)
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
          // Parlor Lounge: plush crimson swivel club armchairs + cocktail tables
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

          if (i % 2 === 0 && i < winCenters.length - 1) {
            const tblX = sgn * 1.66;
            const tblZ = wz + 1.25;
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

    // 5. Open Pass-Through End Bulkheads + Sealed Roof Arch End-Caps (stretching bellows connect adjacent cars)
    addEndBulkheadWithDoorway(root, len * 0.5 - 0.10, w - 0.22, wallH, coachRoofEndCapGeo, 2.82);
    addEndBulkheadWithDoorway(root, -len * 0.5 + 0.10, w - 0.22, wallH, coachRoofEndCapGeo, 2.82);

    addBogie(root, 11.5, false);
    addBogie(root, -11.5, false);
    return { root, doors };
  }

  /**
   * Double-Length Streamlined Rounded-End Observation Car (35.6m, Car 3).
   * Front (+Z = +17.8) couples via open bulkhead & walkable gangway to Car 2 (Lounge) with
   * openable vestibule doors at z = +15.8. Rear (-Z = -11.8 .. -17.8) sweeps into an iconic
   * 1930s Burlington Zephyr / 20th Century Limited rounded bullet/beaver-tail observation stern
   * with continuous wraparound panoramic glass, chrome mullions, illuminated "SILVER ZEPHYR"
   * drumhead emblem, red tail markers, and push-pull reverse headlamp for bidirectional operation.
   */
  function buildObservationCar(): BuiltObservation {
    const root = new THREE.Group();
    const len = COACH_LEN;
    const w = COACH_W;
    const halfW = COACH_HALF_W;
    const wallH = COACH_WALL_H;
    const doors: BuiltCoach['doors'] = [];
    const winH = COACH_WIN_TOP - COACH_WIN_BOT; // 1.40m
    const winMid = (COACH_WIN_BOT + COACH_WIN_TOP) * 0.5;
    const upperBandH = wallH - COACH_WIN_TOP;

    // 1. Straight-section underframe, equipment boxes, mahogany floor, carpet, roof & vaulted ceiling (z ∈ [-11.8, +17.8])
    const underframe = new THREE.Mesh(regGeo(new THREE.BoxGeometry(w - 0.16, 0.07, OBS_STRAIGHT_LEN)), bogieMat);
    underframe.position.set(0, floorRelY - 0.075, OBS_STRAIGHT_CENTER_Z);
    for (const bz of [-4.2, 4.2]) {
      const batteryBox = new THREE.Mesh(regGeo(new THREE.BoxGeometry(w - 0.85, 0.68, 6.4)), bogieMat);
      batteryBox.position.set(0, 0.82, bz);
      root.add(batteryBox);
    }
    const floor = new THREE.Mesh(regGeo(new THREE.BoxGeometry(w - 0.22, 0.06, OBS_STRAIGHT_LEN)), interiorWoodMat);
    floor.position.set(0, floorRelY - 0.02, OBS_STRAIGHT_CENTER_Z);
    const carpet = new THREE.Mesh(regGeo(new THREE.BoxGeometry(1.52, 0.025, OBS_STRAIGHT_LEN - 0.12)), carpetMat);
    carpet.position.set(0, floorRelY + 0.022, OBS_STRAIGHT_CENTER_Z);
    const straightRoof = new THREE.Mesh(obsStraightRoofGeo, roofSilverMat);
    straightRoof.position.set(0, floorRelY + wallH, OBS_STRAIGHT_CENTER_Z);
    const ceiling = new THREE.Mesh(regGeo(new THREE.BoxGeometry(w - 0.48, 0.08, OBS_STRAIGHT_LEN - 0.20)), interiorCreamMat);
    ceiling.position.set(0, floorRelY + wallH + 0.26, OBS_STRAIGHT_CENTER_Z);
    const coveLight = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.72, 0.06, OBS_STRAIGHT_LEN + 2.4)), lampGlowMat);
    coveLight.position.set(0, floorRelY + wallH + 0.20, OBS_STRAIGHT_CENTER_Z - 1.6);
    root.add(underframe, floor, carpet, straightRoof, ceiling, coveLight);

    // 2. Straight Side Walls (z ∈ [-11.8, +14.9] main body + front vestibule doorway at z = +15.8 + corner [+16.7, +17.8])
    const bodySideLen = 14.9 - OBS_TAIL_START_Z; // 26.70m
    const bodySideCenterZ = (14.9 + OBS_TAIL_START_Z) * 0.5; // +1.55m
    const doorOffsets = getWestRailDoorOffsets(3);

    for (const sgn of [-1, 1] as const) {
      const sx = sgn * (halfW - 0.08);
      const midLower = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.16, COACH_WIN_BOT, bodySideLen)), flutedSilverMat);
      midLower.position.set(sx, floorRelY + COACH_WIN_BOT * 0.5, bodySideCenterZ);
      const sideSkirt = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.12, 0.48, 17.2)), smoothSilverMat);
      sideSkirt.position.set(sx + sgn * 0.02, floorRelY - 0.22, 0);
      const midStripe = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.06, 0.30, bodySideLen + 0.04)), crimsonStripeMat);
      midStripe.position.set(sx + sgn * 0.08, floorRelY + 0.93, bodySideCenterZ);
      const midChromeHi = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.07, 0.07, bodySideLen + 0.04)), chromeTrimMat);
      midChromeHi.position.set(sx + sgn * 0.09, floorRelY + 1.125, bodySideCenterZ);
      const midChromeLo = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.07, 0.07, bodySideLen + 0.04)), chromeTrimMat);
      midChromeLo.position.set(sx + sgn * 0.09, floorRelY + 0.735, bodySideCenterZ);

      // Front corner panel outside the front vestibule doorway (z ∈ [+16.7, +17.8])
      const frontCorner = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.16, wallH, 1.10)), flutedSilverMat);
      frontCorner.position.set(sx, floorRelY + wallH * 0.5, 17.25);

      const upperBand = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.16, upperBandH + 0.02, OBS_STRAIGHT_LEN)), smoothSilverMat);
      upperBand.position.set(sx, floorRelY + COACH_WIN_TOP + upperBandH * 0.5, OBS_STRAIGHT_CENTER_Z);
      const chromeEave = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.07, 0.08, OBS_STRAIGHT_LEN)), chromeTrimMat);
      chromeEave.position.set(sx + sgn * 0.08, floorRelY + COACH_WIN_TOP + 0.04, OBS_STRAIGHT_CENTER_Z);
      const dripRail = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.08, 0.08, OBS_STRAIGHT_LEN)), chromeTrimMat);
      dripRail.position.set(sx + sgn * 0.08, floorRelY + wallH - 0.06, OBS_STRAIGHT_CENTER_Z);

      const rack = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.58, 0.05, 26.2)), chromeTrimMat);
      rack.position.set(sgn * (halfW - 0.46), floorRelY + COACH_WIN_TOP + 0.12, bodySideCenterZ);
      const wainscot = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.05, COACH_WIN_BOT - 0.04, 26.4)), interiorWoodMat);
      wainscot.position.set(sgn * (halfW - 0.18), floorRelY + (COACH_WIN_BOT - 0.04) * 0.5, bodySideCenterZ);
      root.add(
        midLower,
        sideSkirt,
        midStripe,
        midChromeHi,
        midChromeLo,
        frontCorner,
        upperBand,
        chromeEave,
        dripRail,
        rack,
        wainscot
      );

      for (const [z0, z1] of OBS_PIER_RANGES) {
        const pmz = (z0 + z1) * 0.5;
        const pier = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.16, winH + 0.04, z1 - z0)), flutedSilverMat);
        pier.position.set(sx, floorRelY + winMid, pmz);
        const sconce = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.06, 0.26, 0.10)), lampGlowMat);
        sconce.position.set(sgn * (halfW - 0.19), floorRelY + winMid + 0.18, pmz);
        root.add(pier, sconce);
      }

      for (const wz of OBS_WIN_CENTERS) {
        const pane = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.05, winH - 0.04, 1.86)), clearGlassMat);
        pane.position.set(sx, floorRelY + winMid, wz);
        const sill = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.20, 0.07, 1.92)), chromeTrimMat);
        sill.position.set(sx, floorRelY + COACH_WIN_BOT + 0.01, wz);
        const lintel = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.20, 0.07, 1.92)), chromeTrimMat);
        lintel.position.set(sx, floorRelY + COACH_WIN_TOP - 0.01, wz);
        root.add(pane, sill, lintel);
      }

      // Openable front vestibule door at z = +15.8
      for (const dz of doorOffsets) {
        for (const gOff of [-0.94, 0.94]) {
          const grab = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.028, 0.028, 1.95, 6)), brassMat);
          grab.position.set(sx + sgn * 0.11, floorRelY + 1.24, dz + gOff);
          root.add(grab);
        }
        const doorGrp = new THREE.Group();
        doorGrp.position.set(sx + sgn * 0.01, floorRelY, dz);
        const dLower = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.11, 1.26, 1.78)), smoothSilverMat);
        dLower.position.y = 0.63;
        const dGlass = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.05, 1.50, 1.32)), clearGlassMat);
        dGlass.position.y = 2.01;
        const dTop = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.11, 0.18, 1.78)), chromeTrimMat);
        dTop.position.y = 2.85;
        for (const sSide of [-1, 1] as const) {
          const dStile = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.11, 1.54, 0.23)), chromeTrimMat);
          dStile.position.set(0, 2.01, sSide * 0.77);
          doorGrp.add(dStile);
        }
        doorGrp.add(dLower, dGlass, dTop);
        root.add(doorGrp);
        doors.push({ group: doorGrp, baseZ: dz, dir: -1, side: sgn });
      }
    }

    // 3. Streamlined Rounded Beaver-Tail / Bullet Observation End (z ∈ [-17.8, -11.8])
    const tailGrp = new THREE.Group();
    tailGrp.position.set(0, 0, OBS_TAIL_START_Z);
    tailGrp.add(
      new THREE.Mesh(obsTailLowerGeo, flutedSilverMat),
      new THREE.Mesh(obsTailUpperGeo, smoothSilverMat),
      new THREE.Mesh(obsTailStripeGeo, crimsonStripeMat),
      new THREE.Mesh(obsTailChromeHiGeo, chromeTrimMat),
      new THREE.Mesh(obsTailChromeLoGeo, chromeTrimMat),
      new THREE.Mesh(obsTailSillGeo, chromeTrimMat),
      new THREE.Mesh(obsTailLintelGeo, chromeTrimMat),
      new THREE.Mesh(obsTailDripGeo, chromeTrimMat),
      new THREE.Mesh(obsTailRoofGeo, roofSilverMat),
      new THREE.Mesh(obsTailGlassGeo, clearGlassMat),
      new THREE.Mesh(obsTailUnderframeGeo, bogieMat),
      new THREE.Mesh(obsTailFloorGeo, interiorWoodMat),
      new THREE.Mesh(obsTailCarpetGeo, carpetMat),
      new THREE.Mesh(obsTailWainscotGeo, interiorWoodMat)
    );

    // 6 sculpted chrome mullions dividing the curved wraparound glass into 5 sweeping panoramic bays
    const mullionGeo = regGeo(new THREE.BoxGeometry(0.14, winH + 0.04, 0.16));
    for (const frac of [-0.98, -0.66, -0.32, 0.32, 0.66, 0.98]) {
      const phi = frac * Math.PI * 0.5;
      const [mx, mz] = evalObsTailXZ(phi, halfW - 0.07, OBS_TAIL_LEN - 0.07);
      const mullion = new THREE.Mesh(mullionGeo, chromeTrimMat);
      mullion.position.set(mx, floorRelY + winMid, mz);
      mullion.rotation.y = -phi;
      tailGrp.add(mullion);
    }

    // Illuminated Art Deco "SILVER ZEPHYR" circular rear drumhead & winged chrome emblem
    const drumBezel = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.50, 0.52, 0.14, 20)), chromeTrimMat);
    drumBezel.rotation.x = Math.PI / 2;
    drumBezel.position.set(0, floorRelY + 0.68, -OBS_TAIL_LEN - 0.03);
    const drumFace = new THREE.Mesh(regGeo(new THREE.CircleGeometry(0.45, 20)), drumheadMat);
    drumFace.rotation.y = Math.PI;
    drumFace.position.set(0, floorRelY + 0.68, -OBS_TAIL_LEN - 0.11);
    const rearCoupler = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.42, 0.30, 0.66)), bogieMat);
    rearCoupler.position.set(0, 0.62, -OBS_TAIL_LEN - 0.22);
    tailGrp.add(drumBezel, drumFace, rearCoupler);

    // Recessed push-pull reverse headlight in the rounded upper stern crown + twin red tail markers
    const obsHlHousing = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.24, 0.30, 0.52, 14)), chromeTrimMat);
    obsHlHousing.rotation.x = Math.PI / 2;
    obsHlHousing.position.set(0, floorRelY + wallH - 0.26, -OBS_TAIL_LEN + 0.10);
    const headlightLens = new THREE.Mesh(regGeo(new THREE.SphereGeometry(0.20, 10, 8)), headlightDimMat);
    headlightLens.position.set(0, floorRelY + wallH - 0.26, -OBS_TAIL_LEN - 0.14);
    tailGrp.add(obsHlHousing, headlightLens);

    const markerMeshes: THREE.Mesh[] = [];
    for (const sgn of [-1, 1] as const) {
      const phiM = sgn * 0.24 * Math.PI * 0.5;
      const [tx, tz] = evalObsTailXZ(phiM, halfW + 0.02, OBS_TAIL_LEN + 0.02);
      const mRing = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.13, 0.14, 0.22, 10)), chromeTrimMat);
      mRing.rotation.x = Math.PI / 2;
      mRing.position.set(tx, floorRelY + wallH - 0.32, tz + 0.04);
      const mMesh = new THREE.Mesh(regGeo(new THREE.SphereGeometry(0.11, 8, 6)), markerRedMat);
      mMesh.position.set(tx, floorRelY + wallH - 0.32, tz - 0.08);
      tailGrp.add(mRing, mMesh);
      markerMeshes.push(mMesh);
    }
    root.add(tailGrp);

    // 4. Observation Salon Interior: Art Deco Cocktail Bar + Parlor Club Chairs + Rounded Stern Seating
    const addClubChair = (x: number, z: number, rotY: number) => {
      const cg = new THREE.Group();
      cg.position.set(x, floorRelY, z);
      cg.rotation.y = rotY;
      const ped = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.10, 0.20, 0.40, 8)), brassMat);
      ped.position.y = 0.20;
      const cushion = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.86, 0.20, 0.78)), upholsteryMat);
      cushion.position.y = 0.48;
      const back = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.84, 0.90, 0.18)), upholsteryMat);
      back.position.set(0, 0.94, -0.30);
      back.rotation.x = -0.14;
      for (const armS of [-1, 1] as const) {
        const arm = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.14, 0.30, 0.70)), interiorWoodMat);
        arm.position.set(armS * 0.41, 0.72, -0.02);
        cg.add(arm);
      }
      cg.add(ped, cushion, back);
      root.add(cg);
    };

    // Art Deco mahogany & brass observation cocktail bar along port side (z ∈ [-10.6, -6.2], leaves wide center aisle!)
    const barBase = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.88, 1.06, 4.4)), interiorWoodMat);
    barBase.position.set(-1.54, floorRelY + 0.53, -8.4);
    const barTop = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.98, 0.08, 4.54)), chromeTrimMat);
    barTop.position.set(-1.50, floorRelY + 1.09, -8.4);
    const barRail = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.032, 0.032, 4.4, 8)), brassMat);
    barRail.rotation.x = Math.PI / 2;
    barRail.position.set(-0.98, floorRelY + 0.22, -8.4);
    root.add(barBase, barTop, barRail);

    // Straight-section plush club chairs & brass lamp tables
    for (let i = 0; i < OBS_WIN_CENTERS.length; i++) {
      const wz = OBS_WIN_CENTERS[i];
      for (const sgn of [-1, 1] as const) {
        if (sgn === -1 && wz <= -6.0) continue; // Keep port cocktail bar area clear
        addClubChair(sgn * 1.42, wz, -sgn * 0.52);
        if (i % 2 === 1 && i < OBS_WIN_CENTERS.length - 1) {
          const tblX = sgn * 1.66;
          const tblZ = wz + 1.25;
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

    // Panoramic curved-stern observation lounge chairs angled toward the sweeping rear windows
    for (const sgn of [-1, 1] as const) {
      addClubChair(sgn * 1.32, -12.9, sgn * 2.42);
      addClubChair(sgn * 0.96, -15.0, sgn * 2.62);
      const tPed = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.045, 0.10, 0.66, 8)), brassMat);
      tPed.position.set(sgn * 1.48, floorRelY + 0.33, -13.95);
      const tTop = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.28, 0.28, 0.06, 12)), interiorWoodMat);
      tTop.position.set(sgn * 1.48, floorRelY + 0.68, -13.95);
      const tLamp = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.09, 0.14, 0.18, 10)), lampGlowMat);
      tLamp.position.set(sgn * 1.48, floorRelY + 0.86, -13.95);
      root.add(tPed, tTop, tLamp);
    }

    // 5. Front Pass-Through Bulkhead + Sealed Roof Arch End-Cap (stretching bellows connects to Car 2 Lounge)
    addEndBulkheadWithDoorway(root, len * 0.5 - 0.10, w - 0.22, wallH, coachRoofEndCapGeo, 2.82);

    addBogie(root, 11.5, false);
    addBogie(root, -11.5, false);
    return { root, doors, headlightLens, markerMeshes };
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

  // Dynamic inter-car gangway connector: pleated black rubber bellows + stretched steel walkway
  // floor plate + drawbar coupler staying attached flush to both neighboring car end bulkheads
  // and stretching/shearing smoothly through curves.
  const BELLOW_SEGS = 8;
  const BELLOW_RINGS = BELLOW_SEGS + 1;
  const BELLOW_FACES = 8;
  const FLOOR_SEGS = 4;
  const FLOOR_RINGS = FLOOR_SEGS + 1;
  const FLOOR_FACES = 4;
  const couplerUnitGeo = regGeo(new THREE.BoxGeometry(0.36, 0.26, 1.0));
  const _bellowRingScratch = new Float32Array(BELLOW_RINGS * BELLOW_FACES * 3);
  const _floorRingScratch = new Float32Array(FLOOR_RINGS * FLOOR_FACES * 3);

  interface InterCarGangway {
    group: THREE.Group;
    bellowsPos: Float32Array;
    bellowsNorm: Float32Array;
    bellowsPosAttr: THREE.BufferAttribute;
    bellowsNormAttr: THREE.BufferAttribute;
    floorPos: Float32Array;
    floorNorm: Float32Array;
    floorPosAttr: THREE.BufferAttribute;
    floorNormAttr: THREE.BufferAttribute;
    coupler: THREE.Mesh;
    midX: number;
    midZ: number;
    yaw: number;
    chordLen: number;
  }

  function createDynamicQuadLoftGeo(segs: number, faces: number): {
    geo: THREE.BufferGeometry;
    pos: Float32Array;
    norm: Float32Array;
    posAttr: THREE.BufferAttribute;
    normAttr: THREE.BufferAttribute;
  } {
    const quadCount = segs * faces;
    const vertCount = quadCount * 4;
    const pos = new Float32Array(vertCount * 3);
    const norm = new Float32Array(vertCount * 3);
    const idx = new Uint16Array(quadCount * 6);
    for (let q = 0; q < quadCount; q++) {
      const v = q * 4;
      const o = q * 6;
      idx[o] = v;
      idx[o + 1] = v + 1;
      idx[o + 2] = v + 2;
      idx[o + 3] = v;
      idx[o + 4] = v + 2;
      idx[o + 5] = v + 3;
    }
    const geo = regGeo(new THREE.BufferGeometry());
    const posAttr = new THREE.BufferAttribute(pos, 3);
    const normAttr = new THREE.BufferAttribute(norm, 3);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    normAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', posAttr);
    geo.setAttribute('normal', normAttr);
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    // Generous fixed local bounding sphere around joint midpoint (max stretched half-extent < 2.5m)
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, floorRelY + 1.5, 0), 4.5);
    return { geo, pos, norm, posAttr, normAttr };
  }

  function writeLoftQuads(
    rings: Float32Array,
    segs: number,
    faces: number,
    pos: Float32Array,
    norm: Float32Array
  ): void {
    const ringStride = faces * 3;
    let vp = 0;
    for (let s = 0; s < segs; s++) {
      const r0Base = s * ringStride;
      const r1Base = (s + 1) * ringStride;
      for (let f = 0; f < faces; f++) {
        const k0 = f * 3;
        const k1 = ((f + 1) % faces) * 3;
        const x00 = rings[r0Base + k0];
        const y00 = rings[r0Base + k0 + 1];
        const z00 = rings[r0Base + k0 + 2];
        const x10 = rings[r1Base + k0];
        const y10 = rings[r1Base + k0 + 1];
        const z10 = rings[r1Base + k0 + 2];
        const x11 = rings[r1Base + k1];
        const y11 = rings[r1Base + k1 + 1];
        const z11 = rings[r1Base + k1 + 2];
        const x01 = rings[r0Base + k1];
        const y01 = rings[r0Base + k1 + 1];
        const z01 = rings[r0Base + k1 + 2];

        const e1x = x10 - x00;
        const e1y = y10 - y00;
        const e1z = z10 - z00;
        const e2x = x01 - x00;
        const e2y = y01 - y00;
        const e2z = z01 - z00;
        let nx = e1y * e2z - e1z * e2y;
        let ny = e1z * e2x - e1x * e2z;
        let nz = e1x * e2y - e1y * e2x;
        const nLen = Math.hypot(nx, ny, nz) || 1;
        nx /= nLen;
        ny /= nLen;
        nz /= nLen;

        pos[vp] = x00;
        pos[vp + 1] = y00;
        pos[vp + 2] = z00;
        pos[vp + 3] = x10;
        pos[vp + 4] = y10;
        pos[vp + 5] = z10;
        pos[vp + 6] = x11;
        pos[vp + 7] = y11;
        pos[vp + 8] = z11;
        pos[vp + 9] = x01;
        pos[vp + 10] = y01;
        pos[vp + 11] = z01;

        for (let k = 0; k < 12; k += 3) {
          norm[vp + k] = nx;
          norm[vp + k + 1] = ny;
          norm[vp + k + 2] = nz;
        }
        vp += 12;
      }
    }
  }

  function createInterCarGangway(): InterCarGangway {
    const g = new THREE.Group();
    g.visible = false;
    const b = createDynamicQuadLoftGeo(BELLOW_SEGS, BELLOW_FACES);
    const bellowsMesh = new THREE.Mesh(b.geo, bellowsMat);
    const f = createDynamicQuadLoftGeo(FLOOR_SEGS, FLOOR_FACES);
    const floorMesh = new THREE.Mesh(f.geo, steelGrateMat);
    const coupler = new THREE.Mesh(couplerUnitGeo, bogieMat);
    coupler.position.set(0, 0.62, 0);
    g.add(bellowsMesh, floorMesh, coupler);
    group.add(g);
    return {
      group: g,
      bellowsPos: b.pos,
      bellowsNorm: b.norm,
      bellowsPosAttr: b.posAttr,
      bellowsNormAttr: b.normAttr,
      floorPos: f.pos,
      floorNorm: f.norm,
      floorPosAttr: f.posAttr,
      floorNormAttr: f.normAttr,
      coupler,
      midX: 0,
      midZ: 0,
      yaw: 0,
      chordLen: 1.4,
    };
  }

  function updateInterCarGangway(conn: InterCarGangway, poseA: WestRailCarPose, poseB: WestRailCarPose): void {
    // Anchor flush inside Car A rear bulkhead (-lenA/2 + tuck) and Car B front bulkhead (+lenB/2 - tuck)
    const bellowTuck = 0.06;
    const p0x = poseA.centerX - poseA.fwdX * (poseA.length * 0.5 - bellowTuck);
    const p0z = poseA.centerZ - poseA.fwdZ * (poseA.length * 0.5 - bellowTuck);
    const p1x = poseB.centerX + poseB.fwdX * (poseB.length * 0.5 - bellowTuck);
    const p1z = poseB.centerZ + poseB.fwdZ * (poseB.length * 0.5 - bellowTuck);

    const midX = (p0x + p1x) * 0.5;
    const midZ = (p0z + p1z) * 0.5;
    const dx = p1x - p0x;
    const dz = p1z - p0z;
    const chordLen = Math.hypot(dx, dz) || 1;
    const yaw = Math.atan2(dx, dz);

    conn.group.position.set(midX, WEST_RAIL_HEAD_Y, midZ);
    conn.midX = midX;
    conn.midZ = midZ;
    conn.yaw = yaw;
    conn.chordLen = chordLen;

    const r0x = poseA.sideX;
    const r0z = poseA.sideZ;
    const r1x = poseB.sideX;
    const r1z = poseB.sideZ;

    // 1. Deformable accordion-pleated hollow black bellows (U-profile: outer walls/roof + inner corridor)
    const a0x = p0x - midX;
    const a0z = p0z - midZ;
    const a1x = p1x - midX;
    const a1z = p1z - midZ;
    const inW = 0.88;
    const outWBase = 1.08;
    const botY = floorRelY - 0.08;
    const inH = floorRelY + 2.86;
    const outHBase = floorRelY + 3.08;

    for (let i = 0; i <= BELLOW_SEGS; i++) {
      const u = i / BELLOW_SEGS;
      const cx = a0x + (a1x - a0x) * u;
      const cz = a0z + (a1z - a0z) * u;
      let rx = r0x + (r1x - r0x) * u;
      let rz = r0z + (r1z - r0z) * u;
      const rl = Math.hypot(rx, rz) || 1;
      rx /= rl;
      rz /= rl;

      // Subtle accordion ridges on odd intermediate rings; ends (i=0, BELLOW_SEGS) stay flush against car bulkheads
      const pleat = i % 2 === 1 ? 0.055 : 0.0;
      const outW = outWBase + pleat;
      const outH = outHBase + pleat;
      const base = i * BELLOW_FACES * 3;

      // 0: (-outW, botY), 1: (-outW, outH), 2: (+outW, outH), 3: (+outW, botY)
      // 4: (+inW, botY),  5: (+inW, inH),   6: (-inW, inH),   7: (-inW, botY)
      _bellowRingScratch[base] = cx - outW * rx;
      _bellowRingScratch[base + 1] = botY;
      _bellowRingScratch[base + 2] = cz - outW * rz;
      _bellowRingScratch[base + 3] = cx - outW * rx;
      _bellowRingScratch[base + 4] = outH;
      _bellowRingScratch[base + 5] = cz - outW * rz;
      _bellowRingScratch[base + 6] = cx + outW * rx;
      _bellowRingScratch[base + 7] = outH;
      _bellowRingScratch[base + 8] = cz + outW * rz;
      _bellowRingScratch[base + 9] = cx + outW * rx;
      _bellowRingScratch[base + 10] = botY;
      _bellowRingScratch[base + 11] = cz + outW * rz;
      _bellowRingScratch[base + 12] = cx + inW * rx;
      _bellowRingScratch[base + 13] = botY;
      _bellowRingScratch[base + 14] = cz + inW * rz;
      _bellowRingScratch[base + 15] = cx + inW * rx;
      _bellowRingScratch[base + 16] = inH;
      _bellowRingScratch[base + 17] = cz + inW * rz;
      _bellowRingScratch[base + 18] = cx - inW * rx;
      _bellowRingScratch[base + 19] = inH;
      _bellowRingScratch[base + 20] = cz - inW * rz;
      _bellowRingScratch[base + 21] = cx - inW * rx;
      _bellowRingScratch[base + 22] = botY;
      _bellowRingScratch[base + 23] = cz - inW * rz;
    }
    writeLoftQuads(_bellowRingScratch, BELLOW_SEGS, BELLOW_FACES, conn.bellowsPos, conn.bellowsNorm);
    conn.bellowsPosAttr.needsUpdate = true;
    conn.bellowsNormAttr.needsUpdate = true;

    // 2. Stretched steel walkway floor plate bridging both car doorways strictly inside the bellows walls
    const floorTuck = 0.14;
    const f0x = poseA.centerX - poseA.fwdX * (poseA.length * 0.5 - floorTuck) - midX;
    const f0z = poseA.centerZ - poseA.fwdZ * (poseA.length * 0.5 - floorTuck) - midZ;
    const f1x = poseB.centerX + poseB.fwdX * (poseB.length * 0.5 - floorTuck) - midX;
    const f1z = poseB.centerZ + poseB.fwdZ * (poseB.length * 0.5 - floorTuck) - midZ;
    const floorW = 0.88;
    const floorBotY = floorRelY - 0.075;
    const floorTopY = floorRelY + 0.005; // 5mm below car mahogany floor top (floorRelY + 0.01) -> zero Z-fighting

    for (let i = 0; i <= FLOOR_SEGS; i++) {
      const u = i / FLOOR_SEGS;
      const cx = f0x + (f1x - f0x) * u;
      const cz = f0z + (f1z - f0z) * u;
      let rx = r0x + (r1x - r0x) * u;
      let rz = r0z + (r1z - r0z) * u;
      const rl = Math.hypot(rx, rz) || 1;
      rx /= rl;
      rz /= rl;
      const base = i * FLOOR_FACES * 3;
      _floorRingScratch[base] = cx - floorW * rx;
      _floorRingScratch[base + 1] = floorBotY;
      _floorRingScratch[base + 2] = cz - floorW * rz;
      _floorRingScratch[base + 3] = cx - floorW * rx;
      _floorRingScratch[base + 4] = floorTopY;
      _floorRingScratch[base + 5] = cz - floorW * rz;
      _floorRingScratch[base + 6] = cx + floorW * rx;
      _floorRingScratch[base + 7] = floorTopY;
      _floorRingScratch[base + 8] = cz + floorW * rz;
      _floorRingScratch[base + 9] = cx + floorW * rx;
      _floorRingScratch[base + 10] = floorBotY;
      _floorRingScratch[base + 11] = cz + floorW * rz;
    }
    writeLoftQuads(_floorRingScratch, FLOOR_SEGS, FLOOR_FACES, conn.floorPos, conn.floorNorm);
    conn.floorPosAttr.needsUpdate = true;
    conn.floorNormAttr.needsUpdate = true;

    // 3. Under-floor inter-car drawbar coupler linking both cars along the chord
    conn.coupler.rotation.y = yaw;
    conn.coupler.scale.z = chordLen + 0.24;
  }

  // Reusable pool of 4 articulated 4-car double-length silver streamliner consists
  interface ConsistSlot {
    active: boolean;
    trainId: number;
    state: WestRailTrainState;
    cars: Array<{
      group: THREE.Group;
      pose: WestRailCarPose;
      doors: BuiltCoach['doors'];
      loco?: BuiltLoco;
      obs?: BuiltObservation;
    }>;
    gangways: InterCarGangway[];
  }

  interface BakedDynamicMeshSpec {
    geo: THREE.BufferGeometry;
    mat: THREE.Material;
    pos: THREE.Vector3;
    quat: THREE.Quaternion;
    scale: THREE.Vector3;
  }

  interface BakedDoorSpec {
    parts: BakedStaticPart[];
    pos: THREE.Vector3;
    baseZ: number;
    dir: BuiltCoach['doors'][number]['dir'];
    side: BuiltCoach['doors'][number]['side'];
  }

  const detachDynamicMeshSpec = (
    root: THREE.Group,
    mesh: THREE.Mesh
  ): BakedDynamicMeshSpec => {
    root.updateMatrixWorld(true);
    const invRoot = new THREE.Matrix4().copy(root.matrixWorld).invert();
    const rel = new THREE.Matrix4().multiplyMatrices(invRoot, mesh.matrixWorld);
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    rel.decompose(pos, quat, scale);
    mesh.parent?.remove(mesh);
    return {
      geo: mesh.geometry,
      mat: Array.isArray(mesh.material) ? mesh.material[0] : mesh.material,
      pos,
      quat,
      scale,
    };
  };

  const instantiateDynamicMesh = (spec: BakedDynamicMeshSpec): THREE.Mesh => {
    const m = new THREE.Mesh(spec.geo, spec.mat);
    m.position.copy(spec.pos);
    m.quaternion.copy(spec.quat);
    m.scale.copy(spec.scale);
    return m;
  };

  const appendBakedParts = (target: THREE.Group, parts: BakedStaticPart[]): void => {
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      const m = new THREE.Mesh(p.geo, p.mat);
      m.renderOrder = p.renderOrder;
      m.receiveShadow = p.receiveShadow;
      target.add(m);
    }
  };

  const detachAndBakeDoors = (doors: BuiltCoach['doors']): BakedDoorSpec[] => {
    const out: BakedDoorSpec[] = [];
    for (let i = 0; i < doors.length; i++) {
      const d = doors[i];
      const pos = d.group.position.clone();
      d.group.parent?.remove(d.group);
      d.group.position.set(0, 0, 0);
      const parts = bakeGroupToParts(d.group, regGeo);
      out.push({ parts, pos, baseZ: d.baseZ, dir: d.dir, side: d.side });
    }
    return out;
  };

  const instantiateDoors = (
    target: THREE.Group,
    specs: BakedDoorSpec[]
  ): BuiltCoach['doors'] => {
    const doors: BuiltCoach['doors'] = [];
    for (let i = 0; i < specs.length; i++) {
      const s = specs[i];
      const doorGrp = new THREE.Group();
      doorGrp.position.copy(s.pos);
      appendBakedParts(doorGrp, s.parts);
      target.add(doorGrp);
      doors.push({ group: doorGrp, baseZ: s.baseZ, dir: s.dir, side: s.side });
    }
    return doors;
  };

  // Build and bake each car type ONCE so all 4 consist slots share merged static geometries
  const locoProto = buildEmdLocomotive();
  const locoHeadlightSpec = detachDynamicMeshSpec(locoProto.root, locoProto.headlightLens);
  const locoMarsSpec = detachDynamicMeshSpec(locoProto.root, locoProto.marsLens);
  const locoMarkerSpecs = locoProto.markerMeshes.map((m) =>
    detachDynamicMeshSpec(locoProto.root, m)
  );
  const locoStaticParts = bakeGroupToParts(locoProto.root, regGeo);

  const dinerProto = buildCoach(false);
  const dinerDoorSpecs = detachAndBakeDoors(dinerProto.doors);
  const dinerStaticParts = bakeGroupToParts(dinerProto.root, regGeo);

  const loungeProto = buildCoach(true);
  const loungeDoorSpecs = detachAndBakeDoors(loungeProto.doors);
  const loungeStaticParts = bakeGroupToParts(loungeProto.root, regGeo);

  const obsProto = buildObservationCar();
  const obsDoorSpecs = detachAndBakeDoors(obsProto.doors);
  const obsHeadlightSpec = detachDynamicMeshSpec(obsProto.root, obsProto.headlightLens);
  const obsMarkerSpecs = obsProto.markerMeshes.map((m) =>
    detachDynamicMeshSpec(obsProto.root, m)
  );
  const obsStaticParts = bakeGroupToParts(obsProto.root, regGeo);

  const instantiateLoco = (): BuiltLoco => {
    const root = new THREE.Group();
    appendBakedParts(root, locoStaticParts);
    const headlightLens = instantiateDynamicMesh(locoHeadlightSpec);
    const marsLens = instantiateDynamicMesh(locoMarsSpec);
    const markerMeshes = locoMarkerSpecs.map(instantiateDynamicMesh);
    root.add(headlightLens, marsLens, ...markerMeshes);
    return { root, headlightLens, marsLens, markerMeshes };
  };

  const instantiateCoach = (
    staticParts: BakedStaticPart[],
    doorSpecs: BakedDoorSpec[]
  ): BuiltCoach => {
    const root = new THREE.Group();
    appendBakedParts(root, staticParts);
    const doors = instantiateDoors(root, doorSpecs);
    return { root, doors };
  };

  const instantiateObs = (): BuiltObservation => {
    const root = new THREE.Group();
    appendBakedParts(root, obsStaticParts);
    const doors = instantiateDoors(root, obsDoorSpecs);
    const headlightLens = instantiateDynamicMesh(obsHeadlightSpec);
    const markerMeshes = obsMarkerSpecs.map(instantiateDynamicMesh);
    root.add(headlightLens, ...markerMeshes);
    return { root, doors, headlightLens, markerMeshes };
  };

  const POOL_SIZE = 4;
  const slots: ConsistSlot[] = [];
  for (let p = 0; p < POOL_SIZE; p++) {
    const loco = instantiateLoco();
    const diner = instantiateCoach(dinerStaticParts, dinerDoorSpecs);
    const lounge = instantiateCoach(loungeStaticParts, loungeDoorSpecs);
    const obs = instantiateObs();
    const cars = [
      { group: loco.root, doors: [] as BuiltCoach['doors'], loco },
      { group: diner.root, doors: diner.doors },
      { group: lounge.root, doors: lounge.doors },
      { group: obs.root, doors: obs.doors, obs },
    ].map((c, idx) => {
      c.group.visible = false;
      group.add(c.group);
      const spec = WEST_RAIL_CAR_SPECS[idx];
      return {
        group: c.group,
        doors: c.doors,
        loco: c.loco,
        obs: c.obs,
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
    const gangways = [
      createInterCarGangway(),
      createInterCarGangway(),
      createInterCarGangway(),
    ];
    slots.push({
      active: false,
      trainId: -999999,
      state: evalWestRailTrainById(0, 0),
      cars,
      gangways,
    });
  }

  function computeCarPose(state: WestRailTrainState, carIdx: number, out: WestRailCarPose): WestRailCarPose {
    const spec = WEST_RAIL_CAR_SPECS[carIdx];
    // flip = +1 when locomotive is at North end (+q), -1 when locomotive is at South end (-q).
    // Car-local +Z always points toward Car 0 (locomotive nose) and -Z toward Car 3 (rounded observation stern).
    const flip = state.locoAtSouth ? -1 : 1;
    const qCenter = state.q + flip * spec.sOffset;
    const qF = qCenter + flip * spec.bogieHalf;
    const qR = qCenter - flip * spec.bogieHalf;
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

  let trainsEnabled = true;

  const setTrainsEnabled = (enabled: boolean): void => {
    trainsEnabled = enabled;
    if (!enabled) {
      activeHeadlights.length = 0;
      for (let p = 0; p < POOL_SIZE; p++) {
        const slot = slots[p];
        slot.active = false;
        for (let ci = 0; ci < 4; ci++) {
          slot.cars[ci].group.visible = false;
        }
        for (let gi = 0; gi < 3; gi++) {
          slot.gangways[gi].group.visible = false;
        }
      }
    }
  };

  const isTrainsEnabled = (): boolean => trainsEnabled;

  // Maximum render distance for Silver Zephyr trains: 3 city blocks (210 m) from the player
  const MAX_TRAIN_RENDER_DIST = 3 * GRID_STEP;
  const MAX_TRAIN_RENDER_DIST_SQ = MAX_TRAIN_RENDER_DIST * MAX_TRAIN_RENDER_DIST;

  function update(
    elapsed: number,
    focusPos: THREE.Vector3,
    _frustum?: THREE.Frustum,
    disableSurfaceHeadlights = false
  ) {
    const focusQ = Math.max(0, -focusPos.z);
    activeHeadlights.length = 0;

    let usedSlots = 0;
    // Fast lateral reject: if the player is more than 3 blocks (+ siding offset) east/west of the corridor, skip all trains
    if (trainsEnabled && Math.abs(focusPos.x - WEST_RAIL_X) <= MAX_TRAIN_RENDER_DIST + 8.0) {
      const activeIds = findActiveWestRailTrainIds(
        elapsed,
        focusQ,
        MAX_TRAIN_RENDER_DIST + WEST_RAIL_CONSIST_HALF_LEN + 6.0
      );

      for (let idx = 0; idx < activeIds.length && usedSlots < POOL_SIZE; idx++) {
        const id = activeIds[idx];
        const slot = slots[usedSlots];
        evalWestRailTrainById(id, elapsed, slot.state);

        let anyCarInRange = false;
        for (let ci = 0; ci < 4; ci++) {
          const car = slot.cars[ci];
          computeCarPose(slot.state, ci, car.pose);
          const dx = car.pose.centerX - focusPos.x;
          const dz = car.pose.centerZ - focusPos.z;
          if (dx * dx + dz * dz <= MAX_TRAIN_RENDER_DIST_SQ) {
            anyCarInRange = true;
          }
        }
        if (!anyCarInRange) {
          continue;
        }

        usedSlots++;
        slot.active = true;
        slot.trainId = id;

        // Push-pull leading end: locomotive leads when traveling toward its nose, otherwise rounded observation car leads
        const locoLeading =
          (slot.state.dir === 1 && !slot.state.locoAtSouth) ||
          (slot.state.dir === -1 && slot.state.locoAtSouth);

        const minVisibleCarZ = WEST_RAIL_TUNNEL_PORTAL_Z - (WEST_RAIL_TUNNEL_BORE_LEN - 20.0);
        for (let ci = 0; ci < 4; ci++) {
          const car = slot.cars[ci];
          const dx = car.pose.centerX - focusPos.x;
          const dz = car.pose.centerZ - focusPos.z;
          const carVisible =
            car.pose.centerZ >= minVisibleCarZ &&
            dx * dx + dz * dz <= MAX_TRAIN_RENDER_DIST_SQ;
          car.group.visible = carVisible;
          if (!carVisible) continue;
          car.group.position.set(car.pose.centerX, WEST_RAIL_HEAD_Y, car.pose.centerZ);
          car.group.rotation.y = car.pose.yaw;

          for (let di = 0; di < car.doors.length; di++) {
            const d = car.doors[di];
            d.group.position.z = d.baseZ + d.dir * slot.state.doorOpen * 1.66;
          }

          const carInTunnel = car.pose.centerZ < WEST_RAIL_TUNNEL_PORTAL_Z;
          const allowHeadlightLens = !disableSurfaceHeadlights || carInTunnel;
          if (car.loco) {
            const lit = locoLeading && allowHeadlightLens;
            car.loco.headlightLens.material = lit ? headlightOnMat : headlightDimMat;
            car.loco.marsLens.material = lit ? headlightOnMat : headlightDimMat;
            for (const mm of car.loco.markerMeshes) {
              mm.visible = !locoLeading;
            }
          }
          if (car.obs) {
            const lit = !locoLeading && allowHeadlightLens;
            car.obs.headlightLens.material = lit ? headlightOnMat : headlightDimMat;
            for (const mm of car.obs.markerMeshes) {
              mm.visible = locoLeading;
            }
          }
        }

        for (let gi = 0; gi < 3; gi++) {
          const conn = slot.gangways[gi];
          const carA = slot.cars[gi];
          const carB = slot.cars[gi + 1];
          const visible = carA.group.visible && carB.group.visible;
          conn.group.visible = visible;
          if (visible) {
            updateInterCarGangway(conn, carA.pose, carB.pose);
          }
        }

        const leadIdx = locoLeading ? 0 : 3;
        const leadCar = slot.cars[leadIdx];
        if (leadCar.group.visible) {
          const leadPose = leadCar.pose;
          const leadFwdSign = locoLeading ? 1 : -1;
          const leadOffset = locoLeading ? 17.6 : 17.4;
          const hx = leadPose.centerX + leadPose.fwdX * leadFwdSign * leadOffset;
          const hz = leadPose.centerZ + leadPose.fwdZ * leadFwdSign * leadOffset;
          if (hz >= WEST_RAIL_TUNNEL_PORTAL_Z - 58.0) {
            activeHeadlights.push({
              id: `west_rail_hl_${id}`,
              origin: new THREE.Vector3(hx, WEST_RAIL_HEAD_Y + (locoLeading ? 3.40 : 4.86), hz),
              direction: new THREE.Vector3(leadPose.fwdX * leadFwdSign, -0.055, leadPose.fwdZ * leadFwdSign).normalize(),
              cosInner: Math.cos(0.14),
              cosOuter: Math.cos(0.32),
              sinOuter: Math.sin(0.32),
              range: 56,
              color: 0xfff0cc,
              intensity: 3.6,
              isUnderground: hz < WEST_RAIL_TUNNEL_PORTAL_Z,
            });
          }
        }
      }
    }

    for (let p = usedSlots; p < POOL_SIZE; p++) {
      const slot = slots[p];
      slot.active = false;
      for (let ci = 0; ci < 4; ci++) {
        slot.cars[ci].group.visible = false;
      }
      for (let gi = 0; gi < 3; gi++) {
        slot.gangways[gi].group.visible = false;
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

        const gateProg = trainsEnabled ? cState.gateProgress : 0;
        const flashing = trainsEnabled ? cState.flashing : false;
        applyCrossingPostVisuals(cSlot.westPrimary, gateProg, flashing, cState.flashSide, -1);
        applyCrossingPostVisuals(cSlot.eastPrimary, gateProg, flashing, cState.flashSide, 1);
        applyCrossingPostVisuals(cSlot.westAux, gateProg, flashing, cState.flashSide, 1);
        applyCrossingPostVisuals(cSlot.eastAux, gateProg, flashing, cState.flashSide, -1);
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
    if (!trainsEnabled) return null;
    if (wz < WEST_RAIL_TUNNEL_PORTAL_Z + 14.0) return null;
    if (wy < -0.5 || wy > WEST_RAIL_FLOOR_Y + 1.2) return null;
    const focusQ = Math.max(0, -wz);
    const ids = findActiveWestRailTrainIds(elapsed, focusQ, 160.0);
    for (const id of ids) {
      evalWestRailTrainById(id, elapsed, tmpState);
      if (tmpState.doorOpen < 0.45) continue;
      for (const ci of [1, 2, 3]) {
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
    if (!trainsEnabled) return null;
    if (wy > 7.2 || wy < -0.6) return null;
    const focusQ = Math.max(0, -wz);
    const ids = findActiveWestRailTrainIds(elapsed, focusQ, 160.0);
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
  // the double-length Silver Zephyr interiors!)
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

    // Floor slab + twin underframe equipment boxes
    appendBoxToRaw(pos, idx, w - 0.16, 0.14, len, 0, floorRelY - 0.05, 0);
    appendBoxToRaw(pos, idx, w - 0.85, 0.68, 6.4, 0, 0.82, -4.2);
    appendBoxToRaw(pos, idx, w - 0.85, 0.68, 6.4, 0, 0.82, 4.2);
    // Curved turtle-back roof approximated by lower eave deck + narrower crown ridge
    appendBoxToRaw(pos, idx, w, 0.36, len, 0, floorRelY + wallH + 0.14, 0);
    appendBoxToRaw(pos, idx, w * 0.72, 0.44, len, 0, floorRelY + wallH + 0.54, 0);

    for (const sgn of [-1, 1] as const) {
      const sx = sgn * (halfW - 0.08);
      // Lower fluted wall between vestibule doors (z ∈ [-14.9, +14.9])
      appendBoxToRaw(pos, idx, 0.16, COACH_WIN_BOT, 29.80, sx, floorRelY + COACH_WIN_BOT * 0.5, 0);
      // Full-length upper letterboard (above windows & doors)
      appendBoxToRaw(pos, idx, 0.16, upperBandH, len, sx, floorRelY + COACH_WIN_TOP + upperBandH * 0.5, 0);
      // End corner wall panels outside vestibule doorways (z ∈ ±[16.7, 17.8])
      for (const zSgn of [-1, 1] as const) {
        appendBoxToRaw(pos, idx, 0.16, wallH, 1.10, sx, floorRelY + wallH * 0.5, zSgn * 17.25);
      }
      // 12 vertical window piers (leaves all 11 wide panoramic window bays OPEN!)
      for (const [z0, z1] of COACH_PIER_RANGES) {
        appendBoxToRaw(pos, idx, 0.16, winH, z1 - z0, sx, floorRelY + winMid, (z0 + z1) * 0.5);
      }
    }

    // Front & rear end bulkheads with real open 1.56m × 2.82m center doorways
    const doorHalfW = 0.78;
    const doorH = 2.82;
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

  const buildObservationShellOccluder = (): OccluderTemplate => {
    const pos: number[] = [];
    const idx: number[] = [];
    const len = COACH_LEN;
    const w = COACH_W;
    const halfW = COACH_HALF_W;
    const wallH = COACH_WALL_H;
    const winH = COACH_WIN_TOP - COACH_WIN_BOT;
    const winMid = (COACH_WIN_BOT + COACH_WIN_TOP) * 0.5;
    const upperBandH = wallH - COACH_WIN_TOP;
    const bodySideLen = 14.9 - OBS_TAIL_START_Z; // 26.70m
    const bodySideCenterZ = (14.9 + OBS_TAIL_START_Z) * 0.5; // +1.55m

    // Straight body floor, underframe boxes & roof (z ∈ [-11.8, +17.8])
    appendBoxToRaw(pos, idx, w - 0.16, 0.14, OBS_STRAIGHT_LEN, 0, floorRelY - 0.05, OBS_STRAIGHT_CENTER_Z);
    appendBoxToRaw(pos, idx, w - 0.85, 0.68, 6.4, 0, 0.82, -4.2);
    appendBoxToRaw(pos, idx, w - 0.85, 0.68, 6.4, 0, 0.82, 4.2);
    appendBoxToRaw(pos, idx, w, 0.36, OBS_STRAIGHT_LEN, 0, floorRelY + wallH + 0.14, OBS_STRAIGHT_CENTER_Z);
    appendBoxToRaw(pos, idx, w * 0.72, 0.44, OBS_STRAIGHT_LEN, 0, floorRelY + wallH + 0.54, OBS_STRAIGHT_CENTER_Z);

    // Tapered rounded observation tail floor, lower hull & beaver-tail roof (leaves wraparound windows OPEN!)
    const tailSections: Array<[number, number, number, number]> = [
      [w * 0.94, 2.2, -12.9, 0.12],
      [w * 0.78, 2.0, -15.0, 0.04],
      [w * 0.48, 1.7, -16.85, -0.06],
    ];
    for (const [tw, td, tz, roofOff] of tailSections) {
      appendBoxToRaw(pos, idx, tw, COACH_WIN_BOT + 0.14, td, 0, floorRelY + (COACH_WIN_BOT - 0.14) * 0.5, tz);
      appendBoxToRaw(pos, idx, tw, upperBandH + 0.36, td, 0, floorRelY + COACH_WIN_TOP + (upperBandH + 0.36) * 0.5 + roofOff, tz);
    }
    // 6 slim vertical mullions along the curved wraparound observation glass
    for (const frac of [-0.98, -0.66, -0.32, 0.32, 0.66, 0.98]) {
      const phi = frac * Math.PI * 0.5;
      const [mx, mz] = evalObsTailXZ(phi, halfW - 0.07, OBS_TAIL_LEN - 0.07);
      appendBoxToRaw(pos, idx, 0.14, winH, 0.14, mx, floorRelY + winMid, OBS_TAIL_START_Z + mz);
    }

    for (const sgn of [-1, 1] as const) {
      const sx = sgn * (halfW - 0.08);
      appendBoxToRaw(pos, idx, 0.16, COACH_WIN_BOT, bodySideLen, sx, floorRelY + COACH_WIN_BOT * 0.5, bodySideCenterZ);
      appendBoxToRaw(pos, idx, 0.16, upperBandH, OBS_STRAIGHT_LEN, sx, floorRelY + COACH_WIN_TOP + upperBandH * 0.5, OBS_STRAIGHT_CENTER_Z);
      appendBoxToRaw(pos, idx, 0.16, wallH, 1.10, sx, floorRelY + wallH * 0.5, 17.25);
      for (const [z0, z1] of OBS_PIER_RANGES) {
        appendBoxToRaw(pos, idx, 0.16, winH, z1 - z0, sx, floorRelY + winMid, (z0 + z1) * 0.5);
      }
    }

    // Front bulkhead with open 1.56m × 2.82m doorway
    const doorHalfW = 0.78;
    const doorH = 2.82;
    const sideW = (w - 0.22) * 0.5 - doorHalfW;
    const headerH = wallH - doorH;
    const zPos = len * 0.5 - 0.10;
    for (const sgn of [-1, 1] as const) {
      appendBoxToRaw(pos, idx, sideW, wallH, 0.18, sgn * (doorHalfW + sideW * 0.5), floorRelY + wallH * 0.5, zPos);
    }
    if (headerH > 0.05) {
      appendBoxToRaw(pos, idx, doorHalfW * 2, headerH, 0.18, 0, floorRelY + doorH + headerH * 0.5, zPos);
    }

    return buildOccluderTemplate(pos, idx);
  };

  const buildCoachDoorLeafOccluder = (): OccluderTemplate => {
    const pos: number[] = [];
    const idx: number[] = [];
    // Lower solid door panel + left/right stiles + top rail (leaves door window OPEN!)
    appendBoxToRaw(pos, idx, 0.11, 1.26, 1.78, 0, 0.63, 0);
    appendBoxToRaw(pos, idx, 0.11, 0.18, 1.78, 0, 2.85, 0);
    for (const sSide of [-1, 1] as const) {
      appendBoxToRaw(pos, idx, 0.11, 1.54, 0.23, 0, 2.01, sSide * 0.77);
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
    const engLen = LOCO_CAB_START_Z + len * 0.5; // 29.6m
    const engCenterZ = (LOCO_CAB_START_Z - len * 0.5) * 0.5; // -3.60m
    const cabWallLen = 2.65;
    const cabWallCenterZ = LOCO_CAB_START_Z + cabWallLen * 0.5; // 12.525m
    const cabWinBotY = LOCO_WS_BOT_Y;
    const cabWinTopY = LOCO_WS_TOP_Y - 0.04;
    const cabWinH = cabWinTopY - cabWinBotY;
    const cabWinMidY = (cabWinBotY + cabWinTopY) * 0.5;
    const wsH = LOCO_WS_TOP_Y - LOCO_WS_BOT_Y;
    const wsMidY = (LOCO_WS_BOT_Y + LOCO_WS_TOP_Y) * 0.5;

    // Floor slab, long fuel tank, streamlined roof deck & curved cab brow
    appendBoxToRaw(pos, idx, w - 0.14, 0.14, 33.0, 0, floorRelY - 0.05, -1.9);
    appendBoxToRaw(pos, idx, w - 0.72, 0.72, 14.8, 0, 0.82, 0.0);
    appendBoxToRaw(pos, idx, w, 0.36, LOCO_BODY_LEN, 0, floorRelY + wallH + 0.14, LOCO_BODY_CENTER_Z);
    appendBoxToRaw(pos, idx, w * 0.72, 0.44, LOCO_BODY_LEN, 0, floorRelY + wallH + 0.54, LOCO_BODY_CENTER_Z);
    appendBoxToRaw(pos, idx, w * 0.94, 0.62, 1.24, 0, LOCO_WS_TOP_Y + 0.32, LOCO_NOSE_START_Z + 0.56);

    // Tall rounded bulldog nose prow below windshield sill (3 tapered sections spanning LOCO_NOSE_LEN = 4.6m)
    appendBoxToRaw(pos, idx, w * 0.96, LOCO_SILL_Y - 0.48, 1.90, 0, (LOCO_SILL_Y + 0.48) * 0.5, LOCO_NOSE_START_Z + 0.95);
    appendBoxToRaw(pos, idx, w * 0.80, LOCO_SILL_Y - 0.66, 1.60, 0, (LOCO_SILL_Y - 0.18 + 0.48) * 0.5, LOCO_NOSE_START_Z + 2.68);
    appendBoxToRaw(pos, idx, w * 0.54, LOCO_SILL_Y - 0.92, 1.15, 0, (LOCO_SILL_Y - 0.42 + 0.52) * 0.5, LOCO_NOSE_START_Z + 4.02);

    for (const sgn of [-1, 1] as const) {
      const sx = sgn * (halfW - 0.08);
      appendBoxToRaw(pos, idx, 0.16, LOCO_ENG_LOWER_H, engLen, sx, floorRelY + LOCO_ENG_LOWER_H * 0.5, engCenterZ);
      appendBoxToRaw(pos, idx, 0.16, LOCO_ENG_UPPER_H, engLen, sx, LOCO_ENG_UPPER_Y, engCenterZ);
      // Engine room middle piers (leaves all 9 porthole openings OPEN!)
      for (const [z0, z1] of LOCO_ENGINE_MID_SEGS) {
        appendBoxToRaw(pos, idx, 0.16, LOCO_ENG_MID_H, z1 - z0, sx, LOCO_ENG_MID_Y, (z0 + z1) * 0.5);
      }
      // Cab lower wall, upper eave strip & front A-pillar post (leaves cab side window OPEN!)
      const cabLowerH = cabWinBotY - floorRelY;
      appendBoxToRaw(pos, idx, 0.16, cabLowerH, cabWallLen, sx, floorRelY + cabLowerH * 0.5, cabWallCenterZ);
      const cabUpperH = floorRelY + wallH - cabWinTopY;
      appendBoxToRaw(pos, idx, 0.16, cabUpperH, cabWallLen, sx, cabWinTopY + cabUpperH * 0.5, cabWallCenterZ);
      appendBoxToRaw(pos, idx, 0.24, cabWinH + 0.18, 0.52, sgn * (halfW - 0.14), cabWinMidY, LOCO_NOSE_START_Z + 0.10);
    }

    // Split-vee windshield center mullion (leaves both front windshield panes OPEN!)
    appendBoxToRaw(pos, idx, 0.14, wsH + 0.18, 0.22, 0, wsMidY, LOCO_NOSE_START_Z + 0.80, -0.18, 0);

    // Rear & internal cab bulkheads with center doorway cutouts
    const doorHalfW = 0.78;
    const sideW = (w - 0.22) * 0.5 - doorHalfW;
    for (const [zPos, doorH] of [
      [-len * 0.5 + 0.10, 2.82],
      [10.60, 3.10],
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
  const obsShellOccluder = buildObservationShellOccluder();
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
    if (!trainsEnabled) return ptr;
    const detailDistSq = 85 * 85;
    for (let p = 0; p < POOL_SIZE; p++) {
      const slot = slots[p];
      if (!slot.active) continue;
      for (let ci = 0; ci < 4; ci++) {
        const car = slot.cars[ci];
        if (!car.group.visible) continue;
        const pose = car.pose;
        if (!sphereIntersectsCone(pose.centerX, WEST_RAIL_HEAD_Y + 3.2, pose.centerZ, 20.0, cone)) continue;
        const dx = pose.centerX - cone.origin.x;
        const dz = pose.centerZ - cone.origin.z;
        if (dx * dx + dz * dz <= detailDistSq) {
          const tpl = ci === 0 ? locoShellOccluder : ci === 3 ? obsShellOccluder : coachShellOccluder;
          _occPos.set(pose.centerX, WEST_RAIL_HEAD_Y, pose.centerZ);
          _occQuat.setFromAxisAngle(_yAxis, pose.yaw);
          _occScale.set(1, 1, 1);
          _occMat.compose(_occPos, _occQuat, _occScale);
          const extraDoorFloats = car.doors.length * coachDoorLeafOccluder.maxOutputTriangles * 9;
          const buf = getBuffer(ptr + tpl.maxOutputTriangles * 9 + extraDoorFloats);
          ptr = extrudePerspectiveIntoBuffer(tpl, _occMat, cone.origin, extrudeDist, bias, buf, ptr);
          for (let di = 0; di < car.doors.length; di++) {
            const d = car.doors[di];
            const dzPos = d.baseZ + d.dir * slot.state.doorOpen * 1.66;
            _doorLocalMat.makeTranslation(d.side * (COACH_HALF_W - 0.07), floorRelY, dzPos);
            _doorWorldMat.multiplyMatrices(_occMat, _doorLocalMat);
            ptr = extrudePerspectiveIntoBuffer(coachDoorLeafOccluder, _doorWorldMat, cone.origin, extrudeDist, bias, buf, ptr);
          }
        } else {
          const buf = getBuffer(ptr + UNIT_BOX_OCCLUDER.maxOutputTriangles * 9);
          _occPos.set(pose.centerX, WEST_RAIL_HEAD_Y + 3.3, pose.centerZ);
          _occQuat.setFromAxisAngle(_yAxis, pose.yaw);
          _occScale.set(pose.halfWidth * 2, 5.8, pose.length);
          _occMat.compose(_occPos, _occQuat, _occScale);
          ptr = extrudePerspectiveIntoBuffer(UNIT_BOX_OCCLUDER, _occMat, cone.origin, extrudeDist, bias, buf, ptr);
        }
      }
      for (let gi = 0; gi < 3; gi++) {
        const conn = slot.gangways[gi];
        if (!conn.group.visible) continue;
        if (!sphereIntersectsCone(conn.midX, WEST_RAIL_HEAD_Y + floorRelY + 1.5, conn.midZ, 3.0, cone)) continue;
        const dx = conn.midX - cone.origin.x;
        const dz = conn.midZ - cone.origin.z;
        if (dx * dx + dz * dz > detailDistSq) continue;
        const buf = getBuffer(ptr + 3 * UNIT_BOX_OCCLUDER.maxOutputTriangles * 9);
        _occQuat.setFromAxisAngle(_yAxis, conn.yaw);
        const cosY = Math.cos(conn.yaw);
        const sinY = Math.sin(conn.yaw);
        const wallY = WEST_RAIL_HEAD_Y + floorRelY + 1.39;
        for (const sgn of [-1, 1] as const) {
          const lat = sgn * 0.98;
          _occPos.set(conn.midX + lat * cosY, wallY, conn.midZ - lat * sinY);
          _occScale.set(0.20, 2.94, conn.chordLen);
          _occMat.compose(_occPos, _occQuat, _occScale);
          ptr = extrudePerspectiveIntoBuffer(UNIT_BOX_OCCLUDER, _occMat, cone.origin, extrudeDist, bias, buf, ptr);
        }
        _occPos.set(conn.midX, WEST_RAIL_HEAD_Y + floorRelY + 2.97, conn.midZ);
        _occScale.set(2.16, 0.22, conn.chordLen);
        _occMat.compose(_occPos, _occQuat, _occScale);
        ptr = extrudePerspectiveIntoBuffer(UNIT_BOX_OCCLUDER, _occMat, cone.origin, extrudeDist, bias, buf, ptr);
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
    if (!trainsEnabled) return ptr;
    const detailDistSq = 140 * 140;
    for (let p = 0; p < POOL_SIZE; p++) {
      const slot = slots[p];
      if (!slot.active) continue;
      for (let ci = 0; ci < 4; ci++) {
        const car = slot.cars[ci];
        if (!car.group.visible) continue;
        const pose = car.pose;
        if (pose.centerZ < WEST_RAIL_TUNNEL_PORTAL_Z - 14.0) continue;
        const dx = pose.centerX - cameraPos.x;
        const dz = pose.centerZ - cameraPos.z;
        const dSq = dx * dx + dz * dz;
        if (dSq > MAX_TRAIN_RENDER_DIST_SQ) continue;
        if (dSq <= detailDistSq) {
          const tpl = ci === 0 ? locoShellOccluder : ci === 3 ? obsShellOccluder : coachShellOccluder;
          _occPos.set(pose.centerX, WEST_RAIL_HEAD_Y, pose.centerZ);
          _occQuat.setFromAxisAngle(_yAxis, pose.yaw);
          _occScale.set(1, 1, 1);
          _occMat.compose(_occPos, _occQuat, _occScale);
          const extraDoorFloats = car.doors.length * coachDoorLeafOccluder.maxOutputTriangles * 9;
          const buf = getBuffer(ptr + tpl.maxOutputTriangles * 9 + extraDoorFloats);
          ptr = extrudeTemplateIntoBuffer(tpl, _occMat, lightDir, extrudeDist, bias, buf, ptr);
          for (let di = 0; di < car.doors.length; di++) {
            const d = car.doors[di];
            const dzPos = d.baseZ + d.dir * slot.state.doorOpen * 1.66;
            _doorLocalMat.makeTranslation(d.side * (COACH_HALF_W - 0.07), floorRelY, dzPos);
            _doorWorldMat.multiplyMatrices(_occMat, _doorLocalMat);
            ptr = extrudeTemplateIntoBuffer(coachDoorLeafOccluder, _doorWorldMat, lightDir, extrudeDist, bias, buf, ptr);
          }
        } else {
          const buf = getBuffer(ptr + UNIT_BOX_OCCLUDER.maxOutputTriangles * 9);
          _occPos.set(pose.centerX, WEST_RAIL_HEAD_Y + 3.3, pose.centerZ);
          _occQuat.setFromAxisAngle(_yAxis, pose.yaw);
          _occScale.set(pose.halfWidth * 2, 5.8, pose.length);
          _occMat.compose(_occPos, _occQuat, _occScale);
          ptr = extrudeTemplateIntoBuffer(UNIT_BOX_OCCLUDER, _occMat, lightDir, extrudeDist, bias, buf, ptr);
        }
      }
      for (let gi = 0; gi < 3; gi++) {
        const conn = slot.gangways[gi];
        if (!conn.group.visible) continue;
        if (conn.midZ < WEST_RAIL_TUNNEL_PORTAL_Z - 14.0) continue;
        const dx = conn.midX - cameraPos.x;
        const dz = conn.midZ - cameraPos.z;
        if (dx * dx + dz * dz > detailDistSq) continue;
        const buf = getBuffer(ptr + 3 * UNIT_BOX_OCCLUDER.maxOutputTriangles * 9);
        _occQuat.setFromAxisAngle(_yAxis, conn.yaw);
        const cosY = Math.cos(conn.yaw);
        const sinY = Math.sin(conn.yaw);
        const wallY = WEST_RAIL_HEAD_Y + floorRelY + 1.39;
        for (const sgn of [-1, 1] as const) {
          const lat = sgn * 0.98;
          _occPos.set(conn.midX + lat * cosY, wallY, conn.midZ - lat * sinY);
          _occScale.set(0.20, 2.94, conn.chordLen);
          _occMat.compose(_occPos, _occQuat, _occScale);
          ptr = extrudeTemplateIntoBuffer(UNIT_BOX_OCCLUDER, _occMat, lightDir, extrudeDist, bias, buf, ptr);
        }
        _occPos.set(conn.midX, WEST_RAIL_HEAD_Y + floorRelY + 2.97, conn.midZ);
        _occScale.set(2.16, 0.22, conn.chordLen);
        _occMat.compose(_occPos, _occQuat, _occScale);
        ptr = extrudeTemplateIntoBuffer(UNIT_BOX_OCCLUDER, _occMat, lightDir, extrudeDist, bias, buf, ptr);
      }
    }
    return ptr;
  };

  return {
    group,
    setTrainsEnabled,
    isTrainsEnabled,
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
