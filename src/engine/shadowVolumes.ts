import * as THREE from 'three';
import type {
  ConeLightData,
  StaticCarHeadlightRig,
  StaticOccluderRecord,
} from '../types/world';

export const KEY_LIGHT_DIR = new THREE.Vector3(45, 52, -62).normalize();
export const SHADOW_EXTRUDE_DIST = 225;
export const SHADOW_SURFACE_BIAS = 0.045;

export interface OccluderTemplate {
  vertices: Float32Array; // [x,y,z, ...]
  vertexCount: number;
  triangles: Uint16Array; // [i0,i1,i2, ...] CCW outward
  triangleCount: number;
  edges: Int32Array; // [a, b, triLeft, triRight, ...]
  edgeCount: number;
  maxOutputTriangles: number;
}

export interface StaticShadowCaster {
  template: OccluderTemplate;
  matrix: THREE.Matrix4;
}

export interface DynamicHotelDoorState {
  key: string;
  visible: boolean;
  doorOpenAmount: number;
  leftDoorPivot?: THREE.Group;
  rightDoorPivot?: THREE.Group;
  elevatorDoorGroups?: THREE.Group[];
  elevatorCabGroup?: THREE.Group;
}

export type ShadowBufferAllocator = (neededFloats: number) => Float32Array;

export type DynamicTrainOccluderAppender = (
  cone: ConeLightData,
  extrudeDist: number,
  bias: number,
  getBuffer: ShadowBufferAllocator,
  ptr: number
) => number;

export type DynamicTrainDirectionalOccluderAppender = (
  lightDir: THREE.Vector3,
  extrudeDist: number,
  bias: number,
  cameraPos: THREE.Vector3,
  getBuffer: ShadowBufferAllocator,
  ptr: number
) => number;

export interface PointLightShadowData {
  position: THREE.Vector3;
  distance: number;
  decay: number;
  intensity: number;
}

export interface ShadowRenderParams {
  playerY: number;
  openAirFactor?: number;
  showGardenTrains?: boolean;
  shadowTintHex: number;
  shadowOpacity: number;
  fogDensity: number;
  searchlights: ConeLightData[];
  trainHeadlights: ConeLightData[];
  carHeadlights: StaticCarHeadlightRig[];
  hotelInteriorLights?: ConeLightData[];
  streetcarInteriorLights?: ConeLightData[];
  shoreLights?: ConeLightData[];
  undergroundLights?: ConeLightData[];
  airshipLights?: ConeLightData[];
  playerFlashlight?: ConeLightData | null;
  pointLights?: PointLightShadowData[];
  surfaceOccluders: StaticOccluderRecord[];
  undergroundOccluders: StaticOccluderRecord[];
  interiorOccluders?: StaticOccluderRecord[];
  airshipGroups: THREE.Group[];
  hotelDoors: DynamicHotelDoorState[];
  appendDynamicTrainOccluders?: DynamicTrainOccluderAppender;
  appendDirectionalTrainOccluders?: DynamicTrainDirectionalOccluderAppender;
  appendAirshipGondolaOccluders?: DynamicTrainOccluderAppender;
  playerInsideAirship?: boolean;
  playerShadowActive?: boolean;
  playerShadowPos?: THREE.Vector3;
  playerShadowYaw?: number;
  maxConeLights: number;
}

// Pre-allocated scratch buffers so moving object recalculation does zero GC
let _scratchWorldVerts = new Float32Array(1024 * 3);
let _scratchStartVerts = new Float32Array(1024 * 3);
let _scratchFarVerts = new Float32Array(1024 * 3);
let _scratchIsLit = new Uint8Array(2048);

function ensureScratchCapacity(vertCount: number, triCount: number): void {
  if (vertCount * 3 > _scratchWorldVerts.length) {
    const cap = Math.max(vertCount * 3, _scratchWorldVerts.length * 2);
    _scratchWorldVerts = new Float32Array(cap);
    _scratchStartVerts = new Float32Array(cap);
    _scratchFarVerts = new Float32Array(cap);
  }
  if (triCount > _scratchIsLit.length) {
    _scratchIsLit = new Uint8Array(Math.max(triCount, _scratchIsLit.length * 2));
  }
}

export function buildOccluderTemplate(
  positions: number[],
  indices: number[]
): OccluderTemplate {
  const vertexCount = positions.length / 3;
  const triangleCount = indices.length / 3;
  const vertices = new Float32Array(positions);
  const triangles = new Uint16Array(indices);

  // Build unique topological half-edge pairs [a, b, triL, triR]
  // where a->b runs CCW in triL and b->a runs CCW in triR
  const halfEdgeMap = new Map<string, { a: number; b: number; triL: number }>();
  const edgeRecords: number[] = [];

  for (let t = 0; t < triangleCount; t++) {
    const i0 = triangles[t * 3];
    const i1 = triangles[t * 3 + 1];
    const i2 = triangles[t * 3 + 2];
    const pairs: [number, number][] = [
      [i0, i1],
      [i1, i2],
      [i2, i0],
    ];
    for (let k = 0; k < 3; k++) {
      const a = pairs[k][0];
      const b = pairs[k][1];
      const revKey = `${b}_${a}`;
      const match = halfEdgeMap.get(revKey);
      if (match) {
        edgeRecords.push(match.a, match.b, match.triL, t);
        halfEdgeMap.delete(revKey);
      } else {
        halfEdgeMap.set(`${a}_${b}`, { a, b, triL: t });
      }
    }
  }

  const edgeCount = edgeRecords.length / 4;
  return {
    vertices,
    vertexCount,
    triangles,
    triangleCount,
    edges: new Int32Array(edgeRecords),
    edgeCount,
    maxOutputTriangles: triangleCount + edgeCount * 2,
  };
}

export function appendBoxToRaw(
  positions: number[],
  indices: number[],
  w: number,
  h: number,
  d: number,
  cx = 0,
  cy = 0,
  cz = 0,
  rotX = 0,
  rotZ = 0
): void {
  const base = positions.length / 3;
  const hx = w * 0.5;
  const hy = h * 0.5;
  const hz = d * 0.5;

  const corners: [number, number, number][] = [
    [-hx, -hy, -hz], // 0: L B Back
    [hx, -hy, -hz],  // 1: R B Back
    [hx, hy, -hz],   // 2: R T Back
    [-hx, hy, -hz],  // 3: L T Back
    [-hx, -hy, hz],  // 4: L B Front
    [hx, -hy, hz],   // 5: R B Front
    [hx, hy, hz],    // 6: R T Front
    [-hx, hy, hz],   // 7: L T Front
  ];

  const cosX = Math.cos(rotX);
  const sinX = Math.sin(rotX);
  const cosZ = Math.cos(rotZ);
  const sinZ = Math.sin(rotZ);

  for (let i = 0; i < 8; i++) {
    let [x, y, z] = corners[i];
    if (rotZ !== 0) {
      const nx = x * cosZ - y * sinZ;
      const ny = x * sinZ + y * cosZ;
      x = nx;
      y = ny;
    }
    if (rotX !== 0) {
      const ny = y * cosX - z * sinX;
      const nz = y * sinX + z * cosX;
      y = ny;
      z = nz;
    }
    positions.push(x + cx, y + cy, z + cz);
  }

  // Strictly CCW outward winding on all 6 quads
  const boxTris = [
    4, 5, 6, 4, 6, 7, // Front (+Z)
    1, 0, 3, 1, 3, 2, // Back (-Z)
    5, 1, 2, 5, 2, 6, // Right (+X)
    0, 4, 7, 0, 7, 3, // Left (-X)
    7, 6, 2, 7, 2, 3, // Top (+Y)
    0, 1, 5, 0, 5, 4, // Bottom (-Y)
  ];
  for (let i = 0; i < boxTris.length; i++) {
    indices.push(base + boxTris[i]);
  }
}

export function createUnitBoxOccluderTemplate(): OccluderTemplate {
  const pos: number[] = [];
  const idx: number[] = [];
  appendBoxToRaw(pos, idx, 1, 1, 1);
  return buildOccluderTemplate(pos, idx);
}

export function createClosedPrismOccluderTemplate(
  rTop: number,
  rBottom: number,
  height: number,
  radialSegments = 10
): OccluderTemplate {
  const pos: number[] = [];
  const idx: number[] = [];
  const hy = height * 0.5;
  const hasTopRing = rTop > 0.02;

  pos.push(0, -hy, 0);
  for (let i = 0; i < radialSegments; i++) {
    const theta = (i / radialSegments) * Math.PI * 2;
    pos.push(Math.cos(theta) * rBottom, -hy, -Math.sin(theta) * rBottom);
  }

  if (hasTopRing) {
    for (let i = 0; i < radialSegments; i++) {
      const theta = (i / radialSegments) * Math.PI * 2;
      pos.push(Math.cos(theta) * rTop, hy, -Math.sin(theta) * rTop);
    }
    const topCenter = 1 + radialSegments * 2;
    pos.push(0, hy, 0);

    for (let i = 0; i < radialSegments; i++) {
      const next = (i + 1) % radialSegments;
      const b0 = 1 + i;
      const b1 = 1 + next;
      const t0 = 1 + radialSegments + i;
      const t1 = 1 + radialSegments + next;

      idx.push(0, b1, b0);
      idx.push(b0, b1, t1, b0, t1, t0);
      idx.push(topCenter, t0, t1);
    }
  } else {
    const apex = 1 + radialSegments;
    pos.push(0, hy, 0);
    for (let i = 0; i < radialSegments; i++) {
      const next = (i + 1) % radialSegments;
      const b0 = 1 + i;
      const b1 = 1 + next;
      idx.push(0, b1, b0);
      idx.push(b0, b1, apex);
    }
  }

  return buildOccluderTemplate(pos, idx);
}

// Closed watertight triangular gable prism (unit width -0.5..0.5, height 0..1, depth -0.5..0.5)
export function createTriangularPrismOccluderTemplate(): OccluderTemplate {
  const pos = [
    -0.5, 0, -0.5, // 0: L B Back
    0.5, 0, -0.5,  // 1: R B Back
    0, 1, -0.5,    // 2: Apex Back
    -0.5, 0, 0.5,  // 3: L B Front
    0.5, 0, 0.5,   // 4: R B Front
    0, 1, 0.5,     // 5: Apex Front
  ];
  // Strictly CCW outward triangles across all 5 faces (8 tris, 9 paired edges)
  const idx = [
    3, 4, 5,       // Front (+Z)
    1, 0, 2,       // Back (-Z)
    0, 1, 4, 0, 4, 3, // Bottom (-Y)
    4, 1, 2, 4, 2, 5, // Right slope
    0, 3, 5, 0, 5, 2, // Left slope
  ];
  return buildOccluderTemplate(pos, idx);
}

/**
 * Closed 2-manifold CCW outward OccluderTemplate extruded from a 2D (u, v) contour
 * into 3D (x = u, y in [yBottom..yTop], z = -v), matching ExtrudeGeometry rotated -PI/2 around X.
 */
export function createExtrudedPolygonOccluderTemplate(
  contourUV: Array<{ x: number; y: number }>,
  yBottom: number,
  yTop: number,
  localMatrix?: THREE.Matrix4
): OccluderTemplate {
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i < contourUV.length; i++) {
    const p = contourUV[i];
    if (pts.length > 0) {
      const prev = pts[pts.length - 1];
      if (Math.hypot(p.x - prev.x, p.y - prev.y) < 1e-4) continue;
    }
    pts.push(new THREE.Vector2(p.x, p.y));
  }
  if (pts.length > 2) {
    const first = pts[0];
    const last = pts[pts.length - 1];
    if (Math.hypot(first.x - last.x, first.y - last.y) < 1e-4) {
      pts.pop();
    }
  }
  if (THREE.ShapeUtils.isClockWise(pts)) {
    pts.reverse();
  }

  const tris2D = THREE.ShapeUtils.triangulateShape(pts, []);
  const n = pts.length;
  const pos: number[] = [];
  const idx: number[] = [];
  const v = new THREE.Vector3();

  for (let i = 0; i < n; i++) {
    v.set(pts[i].x, yBottom, -pts[i].y);
    if (localMatrix) v.applyMatrix4(localMatrix);
    pos.push(v.x, v.y, v.z);
  }
  for (let i = 0; i < n; i++) {
    v.set(pts[i].x, yTop, -pts[i].y);
    if (localMatrix) v.applyMatrix4(localMatrix);
    pos.push(v.x, v.y, v.z);
  }

  // Bottom cap (-Y outward)
  for (let t = 0; t < tris2D.length; t++) {
    const [a, b, c] = tris2D[t];
    idx.push(a, c, b);
  }
  // Top cap (+Y outward)
  for (let t = 0; t < tris2D.length; t++) {
    const [a, b, c] = tris2D[t];
    idx.push(n + a, n + b, n + c);
  }
  // Side perimeter quads (outward)
  for (let i = 0; i < n; i++) {
    const next = (i + 1) % n;
    idx.push(i, next, n + next, i, n + next, n + i);
  }

  return buildOccluderTemplate(pos, idx);
}

// Closed watertight rigid-airship occluder (teardrop hull + gondola + 4 cruciform fins)
export function createZeppelinOccluderTemplate(): OccluderTemplate {
  const pos: number[] = [];
  const idx: number[] = [];

  const halfLen = 38;
  const maxRadius = 8.4;
  const radialSegs = 14;
  const rings = 10;

  pos.push(0, 0, -halfLen);

  for (let r = 1; r < rings; r++) {
    const t = r / rings;
    const z = (t - 0.5) * halfLen * 2;
    const profile = Math.pow(Math.sin(t * Math.PI), 0.72) * (0.82 + 0.34 * t);
    const rad = Math.max(0.25, profile * maxRadius);
    for (let s = 0; s < radialSegs; s++) {
      const ang = (s / radialSegs) * Math.PI * 2;
      pos.push(Math.cos(ang) * rad, Math.sin(ang) * rad, z);
    }
  }

  const nosePole = pos.length / 3;
  pos.push(0, 0, halfLen + 2.4);

  for (let s = 0; s < radialSegs; s++) {
    const next = (s + 1) % radialSegs;
    idx.push(0, 1 + next, 1 + s);
  }

  for (let r = 0; r < rings - 2; r++) {
    const r0 = 1 + r * radialSegs;
    const r1 = 1 + (r + 1) * radialSegs;
    for (let s = 0; s < radialSegs; s++) {
      const next = (s + 1) % radialSegs;
      const a0 = r0 + s;
      const b0 = r0 + next;
      const a1 = r1 + s;
      const b1 = r1 + next;
      idx.push(a0, b0, b1, a0, b1, a1);
    }
  }

  const lastRing = 1 + (rings - 2) * radialSegs;
  for (let s = 0; s < radialSegs; s++) {
    const next = (s + 1) % radialSegs;
    idx.push(lastRing + s, lastRing + next, nosePole);
  }

  appendBoxToRaw(pos, idx, 3.8, 2.7, 19.0, 0, -maxRadius - 1.35, 9.0);
  appendBoxToRaw(pos, idx, 0.45, 7.2, 10.5, 0, 7.2, -halfLen + 11.5);
  appendBoxToRaw(pos, idx, 0.45, 7.2, 10.5, 0, -7.2, -halfLen + 11.5);
  appendBoxToRaw(pos, idx, 7.2, 0.45, 10.5, 7.2, 0, -halfLen + 11.5);
  appendBoxToRaw(pos, idx, 7.2, 0.45, 10.5, -7.2, 0, -halfLen + 11.5);

  return buildOccluderTemplate(pos, idx);
}

// Closed watertight chamfered-rectangle lofted human silhouette (no limbs, strictly CCW outward)
export function createPlayerOccluderTemplate(): OccluderTemplate {
  const pos: number[] = [];
  const idx: number[] = [];

  // [y, halfWidthX, halfDepthZ, chamferFraction]
  const rings: readonly [number, number, number, number][] = [
    [0.0, 0.145, 0.11, 0.34],   // Grounded stance base
    [0.56, 0.155, 0.105, 0.34], // Lower silhouette
    [0.96, 0.175, 0.115, 0.34], // Hips / coat hem
    [1.12, 0.155, 0.10, 0.34],  // Waist taper
    [1.38, 0.235, 0.118, 0.32], // Broad shoulders / torso (no limbs)
    [1.46, 0.185, 0.102, 0.34], // Chamfered shoulder slope
    [1.5, 0.072, 0.072, 0.36],  // Neck
    [1.56, 0.092, 0.098, 0.36], // Jaw
    [1.65, 0.098, 0.104, 0.36], // Head
    [1.71, 0.058, 0.062, 0.36], // Chamfered crown
  ];

  const segs = 8;
  const botCenterIdx = 0;
  pos.push(0, rings[0][0], 0);

  for (let r = 0; r < rings.length; r++) {
    const [y, rx, rz, chamfer] = rings[r];
    const cx = rx * chamfer;
    const cz = rz * chamfer;
    // CCW when viewed from +Y (+X -> -Z -> -X -> +Z) so ring quads face strictly outward
    const ringPts: [number, number][] = [
      [rx, rz - cz],
      [rx, -rz + cz],
      [rx - cx, -rz],
      [-rx + cx, -rz],
      [-rx, -rz + cz],
      [-rx, rz - cz],
      [-rx + cx, rz],
      [rx - cx, rz],
    ];
    for (let s = 0; s < segs; s++) {
      pos.push(ringPts[s][0], y, ringPts[s][1]);
    }
  }

  const topCenterIdx = 1 + rings.length * segs;
  pos.push(0, rings[rings.length - 1][0], 0);

  // Bottom cap (-Y outward)
  for (let s = 0; s < segs; s++) {
    const next = (s + 1) % segs;
    idx.push(botCenterIdx, 1 + next, 1 + s);
  }

  // Lofted side bands
  for (let r = 0; r < rings.length - 1; r++) {
    const r0 = 1 + r * segs;
    const r1 = 1 + (r + 1) * segs;
    for (let s = 0; s < segs; s++) {
      const next = (s + 1) % segs;
      const b0 = r0 + s;
      const b1 = r0 + next;
      const t0 = r1 + s;
      const t1 = r1 + next;
      idx.push(b0, b1, t1, b0, t1, t0);
    }
  }

  // Top cap (+Y outward)
  const topRingStart = 1 + (rings.length - 1) * segs;
  for (let s = 0; s < segs; s++) {
    const next = (s + 1) % segs;
    idx.push(topCenterIdx, topRingStart + s, topRingStart + next);
  }

  return buildOccluderTemplate(pos, idx);
}

export const UNIT_BOX_OCCLUDER = createUnitBoxOccluderTemplate();

function createElevatorLatticeLeafOccluderTemplate(dirSign: 1 | -1): OccluderTemplate {
  const pos: number[] = [];
  const idx: number[] = [];
  const w = 1.30;
  const h = 2.66;
  const addBar = (
    bw: number,
    bh: number,
    bd: number,
    px: number,
    py: number,
    pz: number,
    rz = 0
  ) => {
    appendBoxToRaw(pos, idx, bw, bh, bd, dirSign * px, py, pz, 0, dirSign * rz);
  };

  // Outer jamb stile, center meeting stile, top/bottom guide rails, and mid tie-bar
  addBar(0.085, h, 0.068, 0.0425, h * 0.5, 0);
  addBar(0.095, h, 0.072, w - 0.0475, h * 0.5, 0);
  addBar(w, 0.085, 0.068, w * 0.5, 0.0425, 0);
  addBar(w, 0.09, 0.068, w * 0.5, h - 0.045, 0);

  const innerMinX = 0.09;
  const innerMaxX = w - 0.10;
  const innerSpan = innerMaxX - innerMinX;
  const innerBot = 0.08;
  const innerTop = h - 0.09;
  const innerH = innerTop - innerBot;
  const innerMidY = (innerBot + innerTop) * 0.5;

  // 3 inner vertical folding pickets + horizontal mid tie-bar
  const bays = 4;
  for (let i = 1; i < bays; i++) {
    const px = innerMinX + (i / bays) * innerSpan;
    addBar(0.048, innerH, 0.052, px, innerMidY, 0);
  }
  addBar(innerSpan, 0.055, 0.058, (innerMinX + innerMaxX) * 0.5, innerMidY, 0);

  // Repeating bold diamond X-scissor lattice diagonals (2×2 full-leaf X bays for crisp readable lattice shadows)
  const xCols = 2;
  const xRows = 2;
  const cellW = innerSpan / xCols;
  const cellH = innerH / xRows;
  const diagLen = Math.hypot(cellW, cellH * 0.92);
  const diagAng = Math.atan2(cellH * 0.92, cellW);
  for (let ty = 0; ty < xRows; ty++) {
    const cyBar = innerBot + (ty + 0.5) * cellH;
    for (let tx = 0; tx < xCols; tx++) {
      const cxBar = innerMinX + (tx + 0.5) * cellW;
      addBar(diagLen, 0.044, 0.032, cxBar, cyBar, 0.018, diagAng);
      addBar(diagLen, 0.044, 0.032, cxBar, cyBar, -0.018, -diagAng);
    }
  }

  return buildOccluderTemplate(pos, idx);
}

const ELEVATOR_LATTICE_LEFT_OCCLUDER = createElevatorLatticeLeafOccluderTemplate(1);
const ELEVATOR_LATTICE_RIGHT_OCCLUDER = createElevatorLatticeLeafOccluderTemplate(-1);

function createElevatorCabCageOccluderTemplate(): OccluderTemplate {
  const pos: number[] = [];
  const idx: number[] = [];
  const cabW = 3.0;
  const cabD = 2.94;
  const hx = cabW * 0.48;
  const hz = cabD * 0.48;

  // Cab canopy roof & floor deck
  appendBoxToRaw(pos, idx, 3.08, 0.16, 3.02, 0, 2.98, 0);
  appendBoxToRaw(pos, idx, 3.04, 0.065, 2.98, 0, 0.098, 0);

  // 4 corner brass posts + front jamb pockets
  for (const cxP of [-hx, hx]) {
    for (const czP of [-hz, hz]) {
      appendBoxToRaw(pos, idx, 0.11, 2.85, 0.11, cxP, 1.555, czP);
    }
  }
  appendBoxToRaw(pos, idx, 0.14, 2.72, 0.12, -1.36, 1.49, hz);
  appendBoxToRaw(pos, idx, 0.14, 2.72, 0.12, 1.36, 1.49, hz);
  appendBoxToRaw(pos, idx, cabW - 0.10, 0.10, 0.12, 0, 2.84, hz);

  // Lower waist-high solid wainscoting panels around Left, Right, and Rear of cab
  appendBoxToRaw(pos, idx, 0.08, 0.92, cabD - 0.12, -hx, 0.59, 0);
  appendBoxToRaw(pos, idx, 0.08, 0.92, cabD - 0.12, hx, 0.59, 0);
  appendBoxToRaw(pos, idx, cabW - 0.12, 0.92, 0.08, 0, 0.59, -hz);

  // Open vertical birdcage iron grille bars along Left, Right, and Rear (casting radial bar shadows outward!)
  for (const zBar of [-1.08, -0.54, 0, 0.54, 1.08]) {
    appendBoxToRaw(pos, idx, 0.038, 1.78, 0.038, -hx, 1.99, zBar);
    appendBoxToRaw(pos, idx, 0.038, 1.78, 0.038, hx, 1.99, zBar);
  }
  for (const xBar of [-1.08, -0.54, 0, 0.54, 1.08]) {
    appendBoxToRaw(pos, idx, 0.038, 1.78, 0.038, xBar, 1.99, -hz);
  }

  return buildOccluderTemplate(pos, idx);
}

const ELEVATOR_CAB_CAGE_OCCLUDER = createElevatorCabCageOccluderTemplate();

export function buildStaticOccluderRecord(
  caster: StaticShadowCaster
): StaticOccluderRecord {
  const verts = caster.template.vertices;
  const vCount = caster.template.vertexCount;
  const m = caster.matrix.elements;
  const m0 = m[0], m1 = m[1], m2 = m[2];
  const m4 = m[4], m5 = m[5], m6 = m[6];
  const m8 = m[8], m9 = m[9], m10 = m[10];
  const m12 = m[12], m13 = m[13], m14 = m[14];

  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

  for (let i = 0; i < vCount; i++) {
    const idx = i * 3;
    const vx = verts[idx];
    const vy = verts[idx + 1];
    const vz = verts[idx + 2];
    const wx = m0 * vx + m4 * vy + m8 * vz + m12;
    const wy = m1 * vx + m5 * vy + m9 * vz + m13;
    const wz = m2 * vx + m6 * vy + m10 * vz + m14;
    if (wx < minX) minX = wx;
    if (wx > maxX) maxX = wx;
    if (wy < minY) minY = wy;
    if (wy > maxY) maxY = wy;
    if (wz < minZ) minZ = wz;
    if (wz > maxZ) maxZ = wz;
  }

  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  const cz = (minZ + maxZ) * 0.5;
  const hx = (maxX - minX) * 0.5;
  const hy = (maxY - minY) * 0.5;
  const hz = (maxZ - minZ) * 0.5;

  return {
    template: caster.template,
    matrix: caster.matrix,
    sphereCenter: new THREE.Vector3(cx, cy, cz),
    sphereRadius: Math.hypot(hx, hy, hz),
  };
}

export function sphereIntersectsCone(
  cx: number,
  cy: number,
  cz: number,
  r: number,
  cone: ConeLightData
): boolean {
  const ux = cx - cone.origin.x;
  const uy = cy - cone.origin.y;
  const uz = cz - cone.origin.z;
  const uLenSq = ux * ux + uy * uy + uz * uz;
  const maxReach = cone.range + r;
  if (uLenSq > maxReach * maxReach) return false;
  if (cone.cosOuter <= -0.999) return true;

  const dx = cone.direction.x;
  const dy = cone.direction.y;
  const dz = cone.direction.z;
  const proj = ux * dx + uy * dy + uz * dz;
  if (cone.cosOuter >= 0 && proj < -r) return false;
  if (proj > cone.range + r) return false;

  const invSin = 1 / Math.max(0.05, cone.sinOuter);
  const vx = ux + dx * (r * invSin);
  const vy = uy + dy * (r * invSin);
  const vz = uz + dz * (r * invSin);
  const vProj = vx * dx + vy * dy + vz * dz;
  if (cone.cosOuter < 0) {
    if (vProj >= 0) return true;
    const vLenSq = vx * vx + vy * vy + vz * vz;
    return vProj * vProj <= vLenSq * cone.cosOuter * cone.cosOuter;
  }
  if (vProj <= 0) return uLenSq <= r * r;

  const vLenSq = vx * vx + vy * vy + vz * vz;
  return vProj * vProj >= vLenSq * cone.cosOuter * cone.cosOuter;
}

export function extrudeTemplateIntoBuffer(
  template: OccluderTemplate,
  matrixWorld: THREE.Matrix4 | null,
  lightDir: THREE.Vector3,
  extrudeDist: number,
  surfaceBias: number,
  outBuffer: Float32Array,
  floatOffset: number
): number {
  const vCount = template.vertexCount;
  const tCount = template.triangleCount;
  ensureScratchCapacity(vCount, tCount);

  const verts = template.vertices;
  const tris = template.triangles;
  const edges = template.edges;

  const lx = lightDir.x;
  const ly = lightDir.y;
  const lz = lightDir.z;
  const biasX = -lx * surfaceBias;
  const biasY = -ly * surfaceBias;
  const biasZ = -lz * surfaceBias;
  const extX = -lx * extrudeDist;
  const extY = -ly * extrudeDist;
  const extZ = -lz * extrudeDist;

  if (matrixWorld) {
    const m = matrixWorld.elements;
    const m0 = m[0], m1 = m[1], m2 = m[2];
    const m4 = m[4], m5 = m[5], m6 = m[6];
    const m8 = m[8], m9 = m[9], m10 = m[10];
    const m12 = m[12], m13 = m[13], m14 = m[14];

    for (let i = 0; i < vCount; i++) {
      const idx = i * 3;
      const vx = verts[idx];
      const vy = verts[idx + 1];
      const vz = verts[idx + 2];
      const wx = m0 * vx + m4 * vy + m8 * vz + m12;
      const wy = m1 * vx + m5 * vy + m9 * vz + m13;
      const wz = m2 * vx + m6 * vy + m10 * vz + m14;
      _scratchWorldVerts[idx] = wx;
      _scratchWorldVerts[idx + 1] = wy;
      _scratchWorldVerts[idx + 2] = wz;

      const sx = wx + biasX;
      const sy = wy + biasY;
      const sz = wz + biasZ;
      _scratchStartVerts[idx] = sx;
      _scratchStartVerts[idx + 1] = sy;
      _scratchStartVerts[idx + 2] = sz;

      _scratchFarVerts[idx] = sx + extX;
      _scratchFarVerts[idx + 1] = sy + extY;
      _scratchFarVerts[idx + 2] = sz + extZ;
    }
  } else {
    for (let i = 0; i < vCount; i++) {
      const idx = i * 3;
      const wx = verts[idx];
      const wy = verts[idx + 1];
      const wz = verts[idx + 2];
      _scratchWorldVerts[idx] = wx;
      _scratchWorldVerts[idx + 1] = wy;
      _scratchWorldVerts[idx + 2] = wz;

      const sx = wx + biasX;
      const sy = wy + biasY;
      const sz = wz + biasZ;
      _scratchStartVerts[idx] = sx;
      _scratchStartVerts[idx + 1] = sy;
      _scratchStartVerts[idx + 2] = sz;

      _scratchFarVerts[idx] = sx + extX;
      _scratchFarVerts[idx + 1] = sy + extY;
      _scratchFarVerts[idx + 2] = sz + extZ;
    }
  }

  let ptr = floatOffset;

  for (let t = 0; t < tCount; t++) {
    const i0 = tris[t * 3] * 3;
    const i1 = tris[t * 3 + 1] * 3;
    const i2 = tris[t * 3 + 2] * 3;

    const ax = _scratchWorldVerts[i0];
    const ay = _scratchWorldVerts[i0 + 1];
    const az = _scratchWorldVerts[i0 + 2];

    const e1x = _scratchWorldVerts[i1] - ax;
    const e1y = _scratchWorldVerts[i1 + 1] - ay;
    const e1z = _scratchWorldVerts[i1 + 2] - az;

    const e2x = _scratchWorldVerts[i2] - ax;
    const e2y = _scratchWorldVerts[i2 + 1] - ay;
    const e2z = _scratchWorldVerts[i2 + 2] - az;

    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;

    const lit = nx * lx + ny * ly + nz * lz > 0 ? 1 : 0;
    _scratchIsLit[t] = lit;

    const src = lit ? _scratchStartVerts : _scratchFarVerts;
    outBuffer[ptr++] = src[i0];
    outBuffer[ptr++] = src[i0 + 1];
    outBuffer[ptr++] = src[i0 + 2];
    outBuffer[ptr++] = src[i1];
    outBuffer[ptr++] = src[i1 + 1];
    outBuffer[ptr++] = src[i1 + 2];
    outBuffer[ptr++] = src[i2];
    outBuffer[ptr++] = src[i2 + 1];
    outBuffer[ptr++] = src[i2 + 2];
  }

  const edgeCount = template.edgeCount;
  for (let e = 0; e < edgeCount; e++) {
    const base = e * 4;
    const litL = _scratchIsLit[edges[base + 2]];
    const litR = _scratchIsLit[edges[base + 3]];
    if (litL === litR) continue;

    const a = (litL ? edges[base] : edges[base + 1]) * 3;
    const b = (litL ? edges[base + 1] : edges[base]) * 3;

    outBuffer[ptr++] = _scratchStartVerts[a];
    outBuffer[ptr++] = _scratchStartVerts[a + 1];
    outBuffer[ptr++] = _scratchStartVerts[a + 2];
    outBuffer[ptr++] = _scratchFarVerts[a];
    outBuffer[ptr++] = _scratchFarVerts[a + 1];
    outBuffer[ptr++] = _scratchFarVerts[a + 2];
    outBuffer[ptr++] = _scratchStartVerts[b];
    outBuffer[ptr++] = _scratchStartVerts[b + 1];
    outBuffer[ptr++] = _scratchStartVerts[b + 2];

    outBuffer[ptr++] = _scratchStartVerts[b];
    outBuffer[ptr++] = _scratchStartVerts[b + 1];
    outBuffer[ptr++] = _scratchStartVerts[b + 2];
    outBuffer[ptr++] = _scratchFarVerts[a];
    outBuffer[ptr++] = _scratchFarVerts[a + 1];
    outBuffer[ptr++] = _scratchFarVerts[a + 2];
    outBuffer[ptr++] = _scratchFarVerts[b];
    outBuffer[ptr++] = _scratchFarVerts[b + 1];
    outBuffer[ptr++] = _scratchFarVerts[b + 2];
  }

  return ptr;
}

export function extrudePerspectiveIntoBuffer(
  template: OccluderTemplate,
  matrixWorld: THREE.Matrix4 | null,
  lightOrigin: THREE.Vector3,
  extrudeDist: number,
  surfaceBias: number,
  outBuffer: Float32Array,
  floatOffset: number
): number {
  const vCount = template.vertexCount;
  const tCount = template.triangleCount;
  ensureScratchCapacity(vCount, tCount);

  const verts = template.vertices;
  const tris = template.triangles;
  const edges = template.edges;

  const ox = lightOrigin.x;
  const oy = lightOrigin.y;
  const oz = lightOrigin.z;

  if (matrixWorld) {
    const m = matrixWorld.elements;
    const m0 = m[0], m1 = m[1], m2 = m[2];
    const m4 = m[4], m5 = m[5], m6 = m[6];
    const m8 = m[8], m9 = m[9], m10 = m[10];
    const m12 = m[12], m13 = m[13], m14 = m[14];

    for (let i = 0; i < vCount; i++) {
      const idx = i * 3;
      const vx = verts[idx];
      const vy = verts[idx + 1];
      const vz = verts[idx + 2];
      const wx = m0 * vx + m4 * vy + m8 * vz + m12;
      const wy = m1 * vx + m5 * vy + m9 * vz + m13;
      const wz = m2 * vx + m6 * vy + m10 * vz + m14;
      _scratchWorldVerts[idx] = wx;
      _scratchWorldVerts[idx + 1] = wy;
      _scratchWorldVerts[idx + 2] = wz;

      const dx = wx - ox;
      const dy = wy - oy;
      const dz = wz - oz;
      const d = Math.hypot(dx, dy, dz);
      const inv = d > 0.001 ? 1 / d : 0;
      const rx = dx * inv;
      const ry = dy * inv;
      const rz = dz * inv;

      const sx = wx + rx * surfaceBias;
      const sy = wy + ry * surfaceBias;
      const sz = wz + rz * surfaceBias;
      _scratchStartVerts[idx] = sx;
      _scratchStartVerts[idx + 1] = sy;
      _scratchStartVerts[idx + 2] = sz;

      _scratchFarVerts[idx] = sx + rx * extrudeDist;
      _scratchFarVerts[idx + 1] = sy + ry * extrudeDist;
      _scratchFarVerts[idx + 2] = sz + rz * extrudeDist;
    }
  } else {
    for (let i = 0; i < vCount; i++) {
      const idx = i * 3;
      const wx = verts[idx];
      const wy = verts[idx + 1];
      const wz = verts[idx + 2];
      _scratchWorldVerts[idx] = wx;
      _scratchWorldVerts[idx + 1] = wy;
      _scratchWorldVerts[idx + 2] = wz;

      const dx = wx - ox;
      const dy = wy - oy;
      const dz = wz - oz;
      const d = Math.hypot(dx, dy, dz);
      const inv = d > 0.001 ? 1 / d : 0;
      const rx = dx * inv;
      const ry = dy * inv;
      const rz = dz * inv;

      const sx = wx + rx * surfaceBias;
      const sy = wy + ry * surfaceBias;
      const sz = wz + rz * surfaceBias;
      _scratchStartVerts[idx] = sx;
      _scratchStartVerts[idx + 1] = sy;
      _scratchStartVerts[idx + 2] = sz;

      _scratchFarVerts[idx] = sx + rx * extrudeDist;
      _scratchFarVerts[idx + 1] = sy + ry * extrudeDist;
      _scratchFarVerts[idx + 2] = sz + rz * extrudeDist;
    }
  }

  let litCount = 0;
  for (let t = 0; t < tCount; t++) {
    const i0 = tris[t * 3] * 3;
    const i1 = tris[t * 3 + 1] * 3;
    const i2 = tris[t * 3 + 2] * 3;

    const ax = _scratchWorldVerts[i0];
    const ay = _scratchWorldVerts[i0 + 1];
    const az = _scratchWorldVerts[i0 + 2];

    const e1x = _scratchWorldVerts[i1] - ax;
    const e1y = _scratchWorldVerts[i1 + 1] - ay;
    const e1z = _scratchWorldVerts[i1 + 2] - az;

    const e2x = _scratchWorldVerts[i2] - ax;
    const e2y = _scratchWorldVerts[i2 + 1] - ay;
    const e2z = _scratchWorldVerts[i2 + 2] - az;

    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;

    const lit = nx * (ox - ax) + ny * (oy - ay) + nz * (oz - az) > 0 ? 1 : 0;
    _scratchIsLit[t] = lit;
    litCount += lit;
  }

  // If lightOrigin is strictly inside a closed convex occluder, skip degenerate extrusion
  if (litCount === 0 || litCount === tCount) {
    return floatOffset;
  }

  let ptr = floatOffset;
  for (let t = 0; t < tCount; t++) {
    const i0 = tris[t * 3] * 3;
    const i1 = tris[t * 3 + 1] * 3;
    const i2 = tris[t * 3 + 2] * 3;
    const src = _scratchIsLit[t] ? _scratchStartVerts : _scratchFarVerts;
    outBuffer[ptr++] = src[i0];
    outBuffer[ptr++] = src[i0 + 1];
    outBuffer[ptr++] = src[i0 + 2];
    outBuffer[ptr++] = src[i1];
    outBuffer[ptr++] = src[i1 + 1];
    outBuffer[ptr++] = src[i1 + 2];
    outBuffer[ptr++] = src[i2];
    outBuffer[ptr++] = src[i2 + 1];
    outBuffer[ptr++] = src[i2 + 2];
  }

  const edgeCount = template.edgeCount;
  for (let e = 0; e < edgeCount; e++) {
    const base = e * 4;
    const litL = _scratchIsLit[edges[base + 2]];
    const litR = _scratchIsLit[edges[base + 3]];
    if (litL === litR) continue;

    const a = (litL ? edges[base] : edges[base + 1]) * 3;
    const b = (litL ? edges[base + 1] : edges[base]) * 3;

    outBuffer[ptr++] = _scratchStartVerts[a];
    outBuffer[ptr++] = _scratchStartVerts[a + 1];
    outBuffer[ptr++] = _scratchStartVerts[a + 2];
    outBuffer[ptr++] = _scratchFarVerts[a];
    outBuffer[ptr++] = _scratchFarVerts[a + 1];
    outBuffer[ptr++] = _scratchFarVerts[a + 2];
    outBuffer[ptr++] = _scratchStartVerts[b];
    outBuffer[ptr++] = _scratchStartVerts[b + 1];
    outBuffer[ptr++] = _scratchStartVerts[b + 2];

    outBuffer[ptr++] = _scratchStartVerts[b];
    outBuffer[ptr++] = _scratchStartVerts[b + 1];
    outBuffer[ptr++] = _scratchStartVerts[b + 2];
    outBuffer[ptr++] = _scratchFarVerts[a];
    outBuffer[ptr++] = _scratchFarVerts[a + 1];
    outBuffer[ptr++] = _scratchFarVerts[a + 2];
    outBuffer[ptr++] = _scratchFarVerts[b];
    outBuffer[ptr++] = _scratchFarVerts[b + 1];
    outBuffer[ptr++] = _scratchFarVerts[b + 2];
  }

  return ptr;
}

export function buildStaticShadowVolumeGeometry(
  casters: StaticShadowCaster[],
  lightDir: THREE.Vector3 = KEY_LIGHT_DIR,
  extrudeDist = SHADOW_EXTRUDE_DIST
): THREE.BufferGeometry {
  let maxFloats = 0;
  for (let i = 0; i < casters.length; i++) {
    maxFloats += casters[i].template.maxOutputTriangles * 9;
  }

  const temp = new Float32Array(Math.max(9, maxFloats));
  let offset = 0;
  for (let i = 0; i < casters.length; i++) {
    offset = extrudeTemplateIntoBuffer(
      casters[i].template,
      casters[i].matrix,
      lightDir,
      extrudeDist,
      SHADOW_SURFACE_BIAS,
      temp,
      offset
    );
  }

  const trimmed = temp.subarray(0, offset);
  const finalBuf = new Float32Array(trimmed.length);
  finalBuf.set(trimmed);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(finalBuf, 3));
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

export function buildStaticPerspectiveShadowVolumeGeometry(
  occluders: StaticOccluderRecord[],
  cone: ConeLightData,
  extrudeDist: number,
  excludeStart = -1,
  excludeEnd = excludeStart,
  surfaceBias = SHADOW_SURFACE_BIAS
): THREE.BufferGeometry {
  let maxFloats = 0;
  const matched: StaticOccluderRecord[] = [];
  for (let i = 0; i < occluders.length; i++) {
    if (excludeStart >= 0 && i >= excludeStart && i <= excludeEnd) continue;
    const occ = occluders[i];
    if (
      sphereIntersectsCone(
        occ.sphereCenter.x,
        occ.sphereCenter.y,
        occ.sphereCenter.z,
        occ.sphereRadius,
        cone
      )
    ) {
      matched.push(occ);
      maxFloats += occ.template.maxOutputTriangles * 9;
    }
  }

  if (matched.length === 0) {
    const emptyGeo = new THREE.BufferGeometry();
    emptyGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(0), 3));
    return emptyGeo;
  }

  const temp = new Float32Array(Math.max(9, maxFloats));
  let offset = 0;
  for (let i = 0; i < matched.length; i++) {
    offset = extrudePerspectiveIntoBuffer(
      matched[i].template,
      matched[i].matrix,
      cone.origin,
      extrudeDist,
      surfaceBias,
      temp,
      offset
    );
  }

  const finalBuf = new Float32Array(offset);
  finalBuf.set(temp.subarray(0, offset));

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(finalBuf, 3));
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}

const _doorLeafMat = new THREE.Matrix4();
const _doorLocalOffset = new THREE.Matrix4();
const _viewProj = new THREE.Matrix4();
const _invViewProj = new THREE.Matrix4();
const _drawSize = new THREE.Vector2();
const _coneColor = new THREE.Color();
const _sphereCenter = new THREE.Vector3();
const _scissorRect = new THREE.Vector4();
const _playerMatrix = new THREE.Matrix4();
const _playerQuat = new THREE.Quaternion();
const _playerPos = new THREE.Vector3();
const _playerScale = new THREE.Vector3(1, 1, 1);
const _playerCenter = new THREE.Vector3();
const _yAxis = new THREE.Vector3(0, 1, 0);
const PLAYER_BODY_BACK_OFFSET = 0.26;
const PLAYER_BOUNDING_RADIUS = 0.94;

export function computeConeBoundingSphere(
  cone: ConeLightData,
  outCenter: THREE.Vector3
): number {
  const r = cone.range;
  if (cone.cosOuter >= 0.70710678) {
    const rad = r / (2 * cone.cosOuter);
    outCenter.copy(cone.origin).addScaledVector(cone.direction, rad);
    return rad;
  }
  if (cone.cosOuter >= 0) {
    outCenter.copy(cone.origin).addScaledVector(cone.direction, r * cone.cosOuter);
    return r * cone.sinOuter;
  }
  outCenter.copy(cone.origin);
  return r;
}

// Returns 0 = offscreen (skip), 1 = bounded scissor in outRect, 2 = full viewport
function computeLightScissor(
  cone: ConeLightData,
  camera: THREE.PerspectiveCamera,
  rtWidth: number,
  rtHeight: number,
  outRect: THREE.Vector4
): 0 | 1 | 2 {
  const r = computeConeBoundingSphere(cone, _sphereCenter);
  const cx = _sphereCenter.x;
  const cy = _sphereCenter.y;
  const cz = _sphereCenter.z;

  const dx = cx - camera.position.x;
  const dy = cy - camera.position.y;
  const dz = cz - camera.position.z;
  const safeR = r + camera.near + 0.75;
  if (dx * dx + dy * dy + dz * dz <= safeR * safeR) {
    return 2;
  }

  // View-space Z test (camera looks down -Z)
  const vm = camera.matrixWorldInverse.elements;
  const zView = vm[2] * cx + vm[6] * cy + vm[10] * cz + vm[14];
  if (zView - r > -camera.near || zView + r < -camera.far) {
    return 0;
  }

  const m = _viewProj.elements;
  const m0 = m[0], m1 = m[1], m3 = m[3];
  const m4 = m[4], m5 = m[5], m7 = m[7];
  const m8 = m[8], m9 = m[9], m11 = m[11];
  const m12 = m[12], m13 = m[13], m15 = m[15];

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (let i = 0; i < 8; i++) {
    const px = cx + (i & 1 ? r : -r);
    const py = cy + (i & 2 ? r : -r);
    const pz = cz + (i & 4 ? r : -r);
    const cw = m3 * px + m7 * py + m11 * pz + m15;
    if (cw <= 0.05) {
      return 2;
    }
    const invW = 1 / cw;
    const ndcX = (m0 * px + m4 * py + m8 * pz + m12) * invW;
    const ndcY = (m1 * px + m5 * py + m9 * pz + m13) * invW;
    if (ndcX < minX) minX = ndcX;
    if (ndcX > maxX) maxX = ndcX;
    if (ndcY < minY) minY = ndcY;
    if (ndcY > maxY) maxY = ndcY;
  }

  if (maxX < -1 || minX > 1 || maxY < -1 || minY > 1) {
    return 0;
  }

  const cMinX = minX < -1 ? -1 : minX;
  const cMaxX = maxX > 1 ? 1 : maxX;
  const cMinY = minY < -1 ? -1 : minY;
  const cMaxY = maxY > 1 ? 1 : maxY;

  const x0 = Math.max(0, Math.floor((cMinX * 0.5 + 0.5) * rtWidth) - 4);
  const x1 = Math.min(rtWidth, Math.ceil((cMaxX * 0.5 + 0.5) * rtWidth) + 4);
  const y0 = Math.max(0, Math.floor((cMinY * 0.5 + 0.5) * rtHeight) - 4);
  const y1 = Math.min(rtHeight, Math.ceil((cMaxY * 0.5 + 0.5) * rtHeight) + 4);
  if (x1 <= x0 || y1 <= y0) {
    return 0;
  }

  outRect.set(x0, y0, x1 - x0, y1 - y0);
  return 1;
}

const SPOTLIGHT_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const SPOTLIGHT_FRAG = /* glsl */ `
uniform sampler2D uDepthTex;
uniform mat4 uInvProjView;
uniform vec3 uCamPos;
uniform vec3 uLightPos;
uniform vec3 uLightDir;
uniform vec3 uLightColor;
uniform vec4 uLightParams;
uniform vec4 uScreenTexel;
varying vec2 vUv;

vec3 reconstructWorld(vec2 uv, float depth) {
  vec4 ndc = vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
  vec4 wp = uInvProjView * ndc;
  return wp.xyz / wp.w;
}

void main() {
  float dC = texture2D(uDepthTex, vUv).r;
  if (dC >= 0.99985) discard;

  vec3 pC = reconstructWorld(vUv, dC);
  vec3 toLight = uLightPos - pC;
  float distSq = dot(toLight, toLight);
  float range = uLightParams.z;
  if (distSq > range * range || distSq < 0.0001) discard;

  float dist = sqrt(distSq);
  vec3 L = toLight / dist;
  float cosAng = dot(-L, uLightDir);
  float cosOuter = uLightParams.y;
  if (cosAng <= cosOuter) discard;

  float dR = texture2D(uDepthTex, vUv + vec2(uScreenTexel.x, 0.0)).r;
  float dL = texture2D(uDepthTex, vUv - vec2(uScreenTexel.x, 0.0)).r;
  float dU = texture2D(uDepthTex, vUv + vec2(0.0, uScreenTexel.y)).r;
  float dD = texture2D(uDepthTex, vUv - vec2(0.0, uScreenTexel.y)).r;

  vec3 dxW = abs(dR - dC) < abs(dC - dL)
    ? (reconstructWorld(vUv + vec2(uScreenTexel.x, 0.0), dR) - pC)
    : (pC - reconstructWorld(vUv - vec2(uScreenTexel.x, 0.0), dL));
  vec3 dyW = abs(dU - dC) < abs(dC - dD)
    ? (reconstructWorld(vUv + vec2(0.0, uScreenTexel.y), dU) - pC)
    : (pC - reconstructWorld(vUv - vec2(0.0, uScreenTexel.y), dD));

  vec3 nCross = cross(dxW, dyW);
  float nLen = length(nCross);
  vec3 N = nLen > 1e-7 ? (nCross / nLen) : L;
  if (dot(N, uCamPos - pC) < 0.0) N = -N;

  float rawNdotL = dot(N, L);
  float ndotl = smoothstep(-0.08, 0.34, rawNdotL) * (0.38 + 0.62 * clamp(rawNdotL, 0.0, 1.0));
  if (ndotl <= 0.001) discard;

  float spot = smoothstep(cosOuter, uLightParams.x, cosAng);
  float dNorm = clamp(dist / range, 0.0, 1.0);
  float atten = pow(1.0 - dNorm, 1.45) / (1.0 + 0.015 * dist + 0.00045 * distSq);

  float camDist = length(pC - uCamPos);
  float fogDensity = uScreenTexel.z;
  float fogFactor = exp(-fogDensity * fogDensity * camDist * camDist);

  float irradiance = uLightParams.w * spot * atten * ndotl * fogFactor;
  gl_FragColor = vec4(uLightColor * irradiance, 1.0);
}
`;

const POINTLIGHT_SHADOW_FRAG = /* glsl */ `
uniform sampler2D uDepthTex;
uniform mat4 uInvProjView;
uniform vec3 uCamPos;
uniform vec3 uLightPos;
uniform vec4 uLightParams;
uniform vec4 uScreenTexel;
uniform vec3 uShadowColor;
varying vec2 vUv;

vec3 reconstructWorld(vec2 uv, float depth) {
  vec4 ndc = vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
  vec4 wp = uInvProjView * ndc;
  return wp.xyz / wp.w;
}

void main() {
  float dC = texture2D(uDepthTex, vUv).r;
  if (dC >= 0.99985) discard;

  vec3 pC = reconstructWorld(vUv, dC);
  vec3 toLight = uLightPos - pC;
  float distSq = dot(toLight, toLight);
  float range = uLightParams.x;
  if (distSq >= range * range || distSq < 0.0001) discard;

  float dist = sqrt(distSq);
  vec3 L = toLight / dist;

  float dR = texture2D(uDepthTex, vUv + vec2(uScreenTexel.x, 0.0)).r;
  float dL = texture2D(uDepthTex, vUv - vec2(uScreenTexel.x, 0.0)).r;
  float dU = texture2D(uDepthTex, vUv + vec2(0.0, uScreenTexel.y)).r;
  float dD = texture2D(uDepthTex, vUv - vec2(0.0, uScreenTexel.y)).r;

  vec3 dxW = abs(dR - dC) < abs(dC - dL)
    ? (reconstructWorld(vUv + vec2(uScreenTexel.x, 0.0), dR) - pC)
    : (pC - reconstructWorld(vUv - vec2(uScreenTexel.x, 0.0), dL));
  vec3 dyW = abs(dU - dC) < abs(dC - dD)
    ? (reconstructWorld(vUv + vec2(0.0, uScreenTexel.y), dU) - pC)
    : (pC - reconstructWorld(vUv - vec2(0.0, uScreenTexel.y), dD));

  vec3 nCross = cross(dxW, dyW);
  float nLen = length(nCross);
  vec3 N = nLen > 1e-7 ? (nCross / nLen) : L;
  if (dot(N, uCamPos - pC) < 0.0) N = -N;

  float rawNdotL = dot(N, L);
  float ndotl = smoothstep(-0.04, 0.30, rawNdotL) * (0.35 + 0.65 * clamp(rawNdotL, 0.0, 1.0));
  if (ndotl <= 0.001) discard;

  float dNorm = clamp(dist / range, 0.0, 1.0);
  float win = 1.0 - dNorm * dNorm;
  float decayFactor = 1.0 / (1.0 + 0.14 * pow(max(dist, 0.5), uLightParams.y));
  float alpha = clamp(uLightParams.z * 0.055 * win * win * decayFactor * ndotl, 0.0, uLightParams.w);
  if (alpha <= 0.008) discard;

  gl_FragColor = vec4(uShadowColor, alpha);
}
`;

const BLIT_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const TONEMAP_LUMA_FRAG = /* glsl */ `
uniform sampler2D tDiffuse;
uniform float uExposure;
varying vec2 vUv;

vec3 rrtAndOdtFit(vec3 v) {
  vec3 a = v * (v + 0.0245786) - 0.000090537;
  vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
  return a / b;
}

vec3 acesFilmic(vec3 color) {
  const mat3 ACESInputMat = mat3(
    vec3(0.59719, 0.07600, 0.02840),
    vec3(0.35458, 0.90834, 0.13383),
    vec3(0.04823, 0.01566, 0.83777)
  );
  const mat3 ACESOutputMat = mat3(
    vec3( 1.60475, -0.10208, -0.00327),
    vec3(-0.53108,  1.10813, -0.07276),
    vec3(-0.07367, -0.00605,  1.07602)
  );
  color *= uExposure / 0.6;
  color = ACESInputMat * color;
  color = rrtAndOdtFit(color);
  color = ACESOutputMat * color;
  return clamp(color, 0.0, 1.0);
}

vec3 linearToSrgb(vec3 c) {
  return mix(
    pow(c, vec3(0.41666)) * 1.055 - vec3(0.055),
    c * 12.92,
    vec3(lessThanEqual(c, vec3(0.0031308)))
  );
}

void main() {
  vec3 hdr = max(texture2D(tDiffuse, vUv).rgb, vec3(0.0));
  vec3 srgb = linearToSrgb(acesFilmic(hdr));
  float luma = dot(srgb, vec3(0.299, 0.587, 0.114));
  gl_FragColor = vec4(srgb, luma);
}
`;

const FXAA_FRAG = /* glsl */ `
uniform sampler2D tDiffuse;
uniform vec2 uTexelSize;
varying vec2 vUv;

const float FXAA_CONTRAST_THRESHOLD = 0.0312;
const float FXAA_RELATIVE_THRESHOLD = 0.063;
const float FXAA_SUBPIXEL_BLENDING = 0.75;
const float FXAA_EDGE_GUESS = 8.0;

float sampleLuma(vec2 uv) {
  return texture2D(tDiffuse, uv).a;
}

float edgeStepSize(int i) {
  if (i == 0) return 1.0;
  if (i == 1) return 1.5;
  if (i == 2) return 2.0;
  if (i == 3) return 2.0;
  if (i == 4) return 2.0;
  return 4.0;
}

void main() {
  vec4 center = texture2D(tDiffuse, vUv);
  float lM = center.a;
  float lN = sampleLuma(vUv + vec2(0.0, uTexelSize.y));
  float lS = sampleLuma(vUv - vec2(0.0, uTexelSize.y));
  float lE = sampleLuma(vUv + vec2(uTexelSize.x, 0.0));
  float lW = sampleLuma(vUv - vec2(uTexelSize.x, 0.0));

  float highest = max(lM, max(max(lN, lS), max(lE, lW)));
  float lowest = min(lM, min(min(lN, lS), min(lE, lW)));
  float contrast = highest - lowest;

  if (contrast < max(FXAA_CONTRAST_THRESHOLD, FXAA_RELATIVE_THRESHOLD * highest)) {
    gl_FragColor = vec4(center.rgb, 1.0);
    return;
  }

  float lNE = sampleLuma(vUv + vec2(uTexelSize.x, uTexelSize.y));
  float lNW = sampleLuma(vUv + vec2(-uTexelSize.x, uTexelSize.y));
  float lSE = sampleLuma(vUv + vec2(uTexelSize.x, -uTexelSize.y));
  float lSW = sampleLuma(vUv + vec2(-uTexelSize.x, -uTexelSize.y));

  // Subpixel aliasing blend factor
  float filterLuma = (2.0 * (lN + lE + lS + lW) + lNE + lNW + lSE + lSW) * (1.0 / 12.0);
  float subpix = clamp(abs(filterLuma - lM) / contrast, 0.0, 1.0);
  float smoothSubpix = smoothstep(0.0, 1.0, subpix);
  float pixelBlend = smoothSubpix * smoothSubpix * FXAA_SUBPIXEL_BLENDING;

  // Determine edge orientation (horizontal vs vertical)
  float horizontal =
    abs(lN + lS - 2.0 * lM) * 2.0 +
    abs(lNE + lSE - 2.0 * lE) +
    abs(lNW + lSW - 2.0 * lW);
  float vertical =
    abs(lE + lW - 2.0 * lM) * 2.0 +
    abs(lNE + lNW - 2.0 * lN) +
    abs(lSE + lSW - 2.0 * lS);
  bool isHorizontal = horizontal >= vertical;

  float pLuma = isHorizontal ? lN : lE;
  float nLuma = isHorizontal ? lS : lW;
  float pGradient = abs(pLuma - lM);
  float nGradient = abs(nLuma - lM);

  float pixelStep = isHorizontal ? uTexelSize.y : uTexelSize.x;
  float oppositeLuma = pLuma;
  float gradient = pGradient;
  if (pGradient < nGradient) {
    pixelStep = -pixelStep;
    oppositeLuma = nLuma;
    gradient = nGradient;
  }

  // Edge endpoint search in both directions along the edge
  vec2 uvEdge = vUv;
  vec2 edgeStep;
  if (isHorizontal) {
    uvEdge.y += pixelStep * 0.5;
    edgeStep = vec2(uTexelSize.x, 0.0);
  } else {
    uvEdge.x += pixelStep * 0.5;
    edgeStep = vec2(0.0, uTexelSize.y);
  }

  float edgeLuma = (lM + oppositeLuma) * 0.5;
  float gradientThreshold = gradient * 0.25;

  vec2 puv = uvEdge + edgeStep;
  float pLumaDelta = sampleLuma(puv) - edgeLuma;
  bool pAtEnd = abs(pLumaDelta) >= gradientThreshold;
  for (int i = 1; i < 6; i++) {
    if (pAtEnd) break;
    puv += edgeStep * edgeStepSize(i);
    pLumaDelta = sampleLuma(puv) - edgeLuma;
    pAtEnd = abs(pLumaDelta) >= gradientThreshold;
  }
  if (!pAtEnd) {
    puv += edgeStep * FXAA_EDGE_GUESS;
  }

  vec2 nuv = uvEdge - edgeStep;
  float nLumaDelta = sampleLuma(nuv) - edgeLuma;
  bool nAtEnd = abs(nLumaDelta) >= gradientThreshold;
  for (int i = 1; i < 6; i++) {
    if (nAtEnd) break;
    nuv -= edgeStep * edgeStepSize(i);
    nLumaDelta = sampleLuma(nuv) - edgeLuma;
    nAtEnd = abs(nLumaDelta) >= gradientThreshold;
  }
  if (!nAtEnd) {
    nuv -= edgeStep * FXAA_EDGE_GUESS;
  }

  float pDist = isHorizontal ? (puv.x - vUv.x) : (puv.y - vUv.y);
  float nDist = isHorizontal ? (vUv.x - nuv.x) : (vUv.y - nuv.y);

  float shortestDist;
  bool deltaSign;
  if (pDist <= nDist) {
    shortestDist = pDist;
    deltaSign = pLumaDelta >= 0.0;
  } else {
    shortestDist = nDist;
    deltaSign = nLumaDelta >= 0.0;
  }

  float edgeBlend = 0.0;
  if (deltaSign != (lM - edgeLuma >= 0.0)) {
    edgeBlend = 0.5 - shortestDist / (pDist + nDist);
  }

  float finalBlend = max(pixelBlend, edgeBlend);
  vec2 finalUv = vUv;
  if (isHorizontal) {
    finalUv.y += pixelStep * finalBlend;
  } else {
    finalUv.x += pixelStep * finalBlend;
  }

  gl_FragColor = vec4(texture2D(tDiffuse, finalUv).rgb, 1.0);
}
`;

export class ShadowVolumeSystem {
  public readonly shadowScene: THREE.Scene;

  private volumePlaceholderMat: THREE.MeshBasicMaterial;
  private backStencilMat: THREE.MeshBasicMaterial;
  private frontStencilMat: THREE.MeshBasicMaterial;

  private overlayScene: THREE.Scene;
  private overlayCam: THREE.OrthographicCamera;
  private overlayGeo: THREE.PlaneGeometry;
  private overlayMat: THREE.MeshBasicMaterial;

  // Multi-pass offscreen HDR + DepthStencil + DepthCopy + LDR FXAA targets
  private rtWidth = 1;
  private rtHeight = 1;
  private rtInitialized = false;
  private workTarget: THREE.WebGLRenderTarget;
  private depthCopyTarget: THREE.WebGLRenderTarget;
  private ldrTarget: THREE.WebGLRenderTarget;

  private coneShadowScene: THREE.Scene;
  private dynamicConeBuffer: Float32Array;
  private dynamicConeGeo: THREE.BufferGeometry;
  private dynamicConeMesh: THREE.Mesh;
  private staticConeMesh: THREE.Mesh;
  private emptyStaticGeo: THREE.BufferGeometry;

  private coneLightScene: THREE.Scene;
  private coneLightMat: THREE.ShaderMaterial;

  private pointLightShadowScene: THREE.Scene;
  private pointLightShadowMat: THREE.ShaderMaterial;

  private toneMapScene: THREE.Scene;
  private toneMapMat: THREE.ShaderMaterial;
  private screenBlitScene: THREE.Scene;
  private screenBlitMat: THREE.ShaderMaterial;

  private zeppelinTemplate: OccluderTemplate;
  private flagshipInteriorTemplate: OccluderTemplate | null = null;
  private airshipMeshes: THREE.Mesh[] = [];
  private airshipBuffers: Float32Array[] = [];

  private playerTemplate: OccluderTemplate;
  private playerKeyBuffer: Float32Array;
  private playerKeyMesh: THREE.Mesh;

  private dynamicTrainKeyBuffer: Float32Array;
  private dynamicTrainKeyGeo: THREE.BufferGeometry;
  private dynamicTrainKeyMesh: THREE.Mesh;

  private doorMeshes = new Map<
    string,
    { mesh: THREE.Mesh; buffer: Float32Array; lastOpen: number }
  >();
  private activeDoorKeys = new Set<string>();
  private selectedCones: ConeLightData[] = [];

  constructor(pixelWidth: number, pixelHeight: number) {
    this.shadowScene = new THREE.Scene();
    this.rtWidth = Math.max(1, pixelWidth);
    this.rtHeight = Math.max(1, pixelHeight);

    const workDepthTex = new THREE.DepthTexture(
      this.rtWidth,
      this.rtHeight,
      THREE.UnsignedInt248Type
    );
    workDepthTex.format = THREE.DepthStencilFormat;
    workDepthTex.minFilter = THREE.NearestFilter;
    workDepthTex.magFilter = THREE.NearestFilter;
    workDepthTex.generateMipmaps = false;

    this.workTarget = new THREE.WebGLRenderTarget(this.rtWidth, this.rtHeight, {
      format: THREE.RGBAFormat,
      type: THREE.HalfFloatType,
      depthBuffer: true,
      stencilBuffer: true,
      samples: 0,
    });
    this.workTarget.depthTexture = workDepthTex;

    const copyDepthTex = new THREE.DepthTexture(
      this.rtWidth,
      this.rtHeight,
      THREE.UnsignedInt248Type
    );
    copyDepthTex.format = THREE.DepthStencilFormat;
    copyDepthTex.minFilter = THREE.NearestFilter;
    copyDepthTex.magFilter = THREE.NearestFilter;
    copyDepthTex.generateMipmaps = false;

    this.depthCopyTarget = new THREE.WebGLRenderTarget(this.rtWidth, this.rtHeight, {
      format: THREE.RGBAFormat,
      type: THREE.UnsignedByteType,
      depthBuffer: true,
      stencilBuffer: true,
      samples: 0,
    });
    this.depthCopyTarget.depthTexture = copyDepthTex;

    this.ldrTarget = new THREE.WebGLRenderTarget(this.rtWidth, this.rtHeight, {
      format: THREE.RGBAFormat,
      type: THREE.UnsignedByteType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      wrapS: THREE.ClampToEdgeWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      depthBuffer: false,
      stencilBuffer: false,
      generateMipmaps: false,
      samples: 0,
    });

    this.volumePlaceholderMat = new THREE.MeshBasicMaterial({
      colorWrite: false,
      depthWrite: false,
    });

    this.backStencilMat = new THREE.MeshBasicMaterial({
      side: THREE.BackSide,
      colorWrite: false,
      depthWrite: false,
      depthTest: true,
      depthFunc: THREE.LessDepth,
      polygonOffset: true,
      polygonOffsetFactor: 2,
      polygonOffsetUnits: 4,
      stencilWrite: true,
      stencilWriteMask: 0xff,
      stencilFunc: THREE.AlwaysStencilFunc,
      stencilRef: 0,
      stencilFuncMask: 0xff,
      stencilFail: THREE.KeepStencilOp,
      stencilZFail: THREE.IncrementWrapStencilOp,
      stencilZPass: THREE.KeepStencilOp,
    });

    this.frontStencilMat = new THREE.MeshBasicMaterial({
      side: THREE.FrontSide,
      colorWrite: false,
      depthWrite: false,
      depthTest: true,
      depthFunc: THREE.LessDepth,
      polygonOffset: true,
      polygonOffsetFactor: 2,
      polygonOffsetUnits: 4,
      stencilWrite: true,
      stencilWriteMask: 0xff,
      stencilFunc: THREE.AlwaysStencilFunc,
      stencilRef: 0,
      stencilFuncMask: 0xff,
      stencilFail: THREE.KeepStencilOp,
      stencilZFail: THREE.DecrementWrapStencilOp,
      stencilZPass: THREE.KeepStencilOp,
    });

    this.overlayCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.overlayGeo = new THREE.PlaneGeometry(2, 2);

    this.overlayScene = new THREE.Scene();
    this.overlayMat = new THREE.MeshBasicMaterial({
      color: 0x050812,
      transparent: true,
      opacity: 0.44,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      stencilWrite: true,
      stencilWriteMask: 0x00,
      stencilFunc: THREE.NotEqualStencilFunc,
      stencilRef: 0,
      stencilFuncMask: 0xff,
      stencilFail: THREE.KeepStencilOp,
      stencilZFail: THREE.KeepStencilOp,
      stencilZPass: THREE.KeepStencilOp,
    });
    const overlayQuad = new THREE.Mesh(this.overlayGeo, this.overlayMat);
    overlayQuad.frustumCulled = false;
    this.overlayScene.add(overlayQuad);

    // Dynamic + Static Cone Shadow Volume container
    this.coneShadowScene = new THREE.Scene();
    this.dynamicConeBuffer = new Float32Array(32768 * 3);
    this.dynamicConeGeo = new THREE.BufferGeometry();
    const dynAttr = new THREE.BufferAttribute(this.dynamicConeBuffer, 3);
    dynAttr.setUsage(THREE.DynamicDrawUsage);
    this.dynamicConeGeo.setAttribute('position', dynAttr);
    this.dynamicConeGeo.setDrawRange(0, 0);
    this.dynamicConeMesh = new THREE.Mesh(this.dynamicConeGeo, this.volumePlaceholderMat);
    this.dynamicConeMesh.frustumCulled = false;

    this.emptyStaticGeo = new THREE.BufferGeometry();
    this.emptyStaticGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(0), 3));
    this.staticConeMesh = new THREE.Mesh(this.emptyStaticGeo, this.volumePlaceholderMat);
    this.staticConeMesh.frustumCulled = false;
    this.staticConeMesh.visible = false;
    this.coneShadowScene.add(this.dynamicConeMesh, this.staticConeMesh);

    // Stencil-masked additive spotlight surface shader pass (stencil == 0)
    this.coneLightScene = new THREE.Scene();
    this.coneLightMat = new THREE.ShaderMaterial({
      vertexShader: SPOTLIGHT_VERT,
      fragmentShader: SPOTLIGHT_FRAG,
      uniforms: {
        uDepthTex: { value: copyDepthTex },
        uInvProjView: { value: new THREE.Matrix4() },
        uCamPos: { value: new THREE.Vector3() },
        uLightPos: { value: new THREE.Vector3() },
        uLightDir: { value: new THREE.Vector3(0, -1, 0) },
        uLightColor: { value: new THREE.Color(0xffe2a8) },
        uLightParams: { value: new THREE.Vector4(0.98, 0.94, 90, 2.5) },
        uScreenTexel: { value: new THREE.Vector4(1 / this.rtWidth, 1 / this.rtHeight, 0.01, 0) },
      },
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      stencilWrite: true,
      stencilWriteMask: 0x00,
      stencilFunc: THREE.EqualStencilFunc,
      stencilRef: 0,
      stencilFuncMask: 0xff,
      stencilFail: THREE.KeepStencilOp,
      stencilZFail: THREE.KeepStencilOp,
      stencilZPass: THREE.KeepStencilOp,
    });
    const spotQuad = new THREE.Mesh(this.overlayGeo, this.coneLightMat);
    spotQuad.frustumCulled = false;
    this.coneLightScene.add(spotQuad);

    // Stencil-masked darkening pass for active PointLight player shadows (stencil != 0)
    this.pointLightShadowScene = new THREE.Scene();
    this.pointLightShadowMat = new THREE.ShaderMaterial({
      vertexShader: SPOTLIGHT_VERT,
      fragmentShader: POINTLIGHT_SHADOW_FRAG,
      uniforms: {
        uDepthTex: { value: copyDepthTex },
        uInvProjView: { value: new THREE.Matrix4() },
        uCamPos: { value: new THREE.Vector3() },
        uLightPos: { value: new THREE.Vector3() },
        uLightParams: { value: new THREE.Vector4(24, 1.6, 16, 0.44) },
        uScreenTexel: { value: new THREE.Vector4(1 / this.rtWidth, 1 / this.rtHeight, 0, 0) },
        uShadowColor: { value: new THREE.Color(0x050812) },
      },
      transparent: true,
      blending: THREE.NormalBlending,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      stencilWrite: true,
      stencilWriteMask: 0x00,
      stencilFunc: THREE.NotEqualStencilFunc,
      stencilRef: 0,
      stencilFuncMask: 0xff,
      stencilFail: THREE.KeepStencilOp,
      stencilZFail: THREE.KeepStencilOp,
      stencilZPass: THREE.KeepStencilOp,
    });
    const ptShadowQuad = new THREE.Mesh(this.overlayGeo, this.pointLightShadowMat);
    ptShadowQuad.frustumCulled = false;
    this.pointLightShadowScene.add(ptShadowQuad);

    // Pass 6a: ACES Filmic tone-map + sRGB + luma pack from HDR workTarget -> ldrTarget
    this.toneMapScene = new THREE.Scene();
    this.toneMapMat = new THREE.ShaderMaterial({
      vertexShader: BLIT_VERT,
      fragmentShader: TONEMAP_LUMA_FRAG,
      uniforms: {
        tDiffuse: { value: this.workTarget.texture },
        uExposure: { value: 1.02 },
      },
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    const toneMapQuad = new THREE.Mesh(this.overlayGeo, this.toneMapMat);
    toneMapQuad.frustumCulled = false;
    this.toneMapScene.add(toneMapQuad);

    // Pass 6b: FXAA 3.11 screen blit from sRGB+luma ldrTarget -> screen
    this.screenBlitScene = new THREE.Scene();
    this.screenBlitMat = new THREE.ShaderMaterial({
      vertexShader: BLIT_VERT,
      fragmentShader: FXAA_FRAG,
      uniforms: {
        tDiffuse: { value: this.ldrTarget.texture },
        uTexelSize: { value: new THREE.Vector2(1 / this.rtWidth, 1 / this.rtHeight) },
      },
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    const blitQuad = new THREE.Mesh(this.overlayGeo, this.screenBlitMat);
    blitQuad.frustumCulled = false;
    this.screenBlitScene.add(blitQuad);

    // Pre-allocate dynamic shadow volume geometry buffers for moving aircraft (fleet, shuttle, Colossus, escorts & Spruce Goose)
    this.zeppelinTemplate = createZeppelinOccluderTemplate();
    const maxAirshipFloats = this.zeppelinTemplate.maxOutputTriangles * 9;
    for (let i = 0; i < 7; i++) {
      const buffer = new Float32Array(maxAirshipFloats);
      const geo = new THREE.BufferGeometry();
      const attr = new THREE.BufferAttribute(buffer, 3);
      attr.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('position', attr);
      geo.setDrawRange(0, 0);

      const mesh = new THREE.Mesh(geo, this.volumePlaceholderMat);
      mesh.frustumCulled = false;
      this.shadowScene.add(mesh);
      this.airshipMeshes.push(mesh);
      this.airshipBuffers.push(buffer);
    }

    // Pre-allocated dynamic shadow volume geometry for the player silhouette (key light)
    this.playerTemplate = createPlayerOccluderTemplate();
    this.playerKeyBuffer = new Float32Array(this.playerTemplate.maxOutputTriangles * 9);
    const playerGeo = new THREE.BufferGeometry();
    const playerAttr = new THREE.BufferAttribute(this.playerKeyBuffer, 3);
    playerAttr.setUsage(THREE.DynamicDrawUsage);
    playerGeo.setAttribute('position', playerAttr);
    playerGeo.setDrawRange(0, 0);
    this.playerKeyMesh = new THREE.Mesh(playerGeo, this.volumePlaceholderMat);
    this.playerKeyMesh.frustumCulled = false;
    this.playerKeyMesh.visible = false;
    this.shadowScene.add(this.playerKeyMesh);

    // Pre-allocated dynamic shadow volume geometry for open-air Roman garden subway trains (global moon key light)
    this.dynamicTrainKeyBuffer = new Float32Array(24576 * 3);
    this.dynamicTrainKeyGeo = new THREE.BufferGeometry();
    const trainKeyAttr = new THREE.BufferAttribute(this.dynamicTrainKeyBuffer, 3);
    trainKeyAttr.setUsage(THREE.DynamicDrawUsage);
    this.dynamicTrainKeyGeo.setAttribute('position', trainKeyAttr);
    this.dynamicTrainKeyGeo.setDrawRange(0, 0);
    this.dynamicTrainKeyMesh = new THREE.Mesh(this.dynamicTrainKeyGeo, this.volumePlaceholderMat);
    this.dynamicTrainKeyMesh.frustumCulled = false;
    this.dynamicTrainKeyMesh.visible = false;
    this.shadowScene.add(this.dynamicTrainKeyMesh);
  }

  private ensureDynamicTrainKeyCapacity(requiredFloats: number): Float32Array {
    if (requiredFloats <= this.dynamicTrainKeyBuffer.length) {
      return this.dynamicTrainKeyBuffer;
    }
    let nextLen = this.dynamicTrainKeyBuffer.length;
    while (nextLen < requiredFloats) {
      nextLen *= 2;
    }
    const next = new Float32Array(nextLen);
    next.set(this.dynamicTrainKeyBuffer);
    this.dynamicTrainKeyBuffer = next;
    const attr = new THREE.BufferAttribute(this.dynamicTrainKeyBuffer, 3);
    attr.setUsage(THREE.DynamicDrawUsage);
    this.dynamicTrainKeyGeo.setAttribute('position', attr);
    return this.dynamicTrainKeyBuffer;
  }

  public attachStaticCityRoot(root: THREE.Group): void {
    this.shadowScene.add(root);
  }

  public detachStaticCityRoot(root: THREE.Group): void {
    this.shadowScene.remove(root);
  }

  public setFlagshipInteriorTemplate(template: OccluderTemplate | null): void {
    this.flagshipInteriorTemplate = template;
    if (!template || this.airshipMeshes.length === 0) return;
    const neededFloats =
      Math.max(this.zeppelinTemplate.maxOutputTriangles, template.maxOutputTriangles) * 9;
    if (this.airshipBuffers[0].length < neededFloats) {
      const nextBuf = new Float32Array(neededFloats);
      const nextAttr = new THREE.BufferAttribute(nextBuf, 3);
      nextAttr.setUsage(THREE.DynamicDrawUsage);
      const geo = this.airshipMeshes[0].geometry;
      geo.setAttribute('position', nextAttr);
      geo.setDrawRange(0, 0);
      this.airshipBuffers[0] = nextBuf;
    }
  }

  public updateMovingObjects(
    airshipGroups: THREE.Group[],
    hotelDoors: DynamicHotelDoorState[],
    playerInsideAirship = false,
    isSurfaceExposed = true
  ): void {
    const airshipExtrudeDist = Math.max(SHADOW_EXTRUDE_DIST, 280);
    for (let i = 0; i < this.airshipMeshes.length; i++) {
      const mesh = this.airshipMeshes[i];
      const actorGroup = airshipGroups[i];
      const actorFade = (actorGroup?.userData?.fleetOpacity as number | undefined) ?? 1;
      const actorEnabled = (actorGroup?.userData?.airshipEnabled as boolean | undefined) ?? true;
      const allowWhenCulled = isSurfaceExposed && actorEnabled;
      if (!actorGroup || (!actorGroup.visible && !allowWhenCulled) || actorFade < 0.25) {
        mesh.visible = false;
        continue;
      }

      const useFlagshipInterior =
        i === 0 && playerInsideAirship && this.flagshipInteriorTemplate !== null;
      if (i === 0 && playerInsideAirship && !useFlagshipInterior) {
        mesh.visible = false;
        continue;
      }

      const useCustomInterior =
        Boolean(actorGroup.userData?.useInteriorTemplate) &&
        actorGroup.userData?.interiorTemplate != null;
      const customInteriorTemplate = actorGroup.userData?.interiorTemplate as
        | OccluderTemplate
        | undefined;
      const customTemplate = actorGroup.userData?.customTemplate as OccluderTemplate | undefined;
      const activeTemplate = useFlagshipInterior
        ? this.flagshipInteriorTemplate!
        : useCustomInterior && customInteriorTemplate
          ? customInteriorTemplate
          : (customTemplate ?? this.zeppelinTemplate);
      const customBias = actorGroup.userData?.shadowSurfaceBias as number | undefined;
      const surfaceBias =
        useFlagshipInterior || useCustomInterior ? 0.055 : (customBias ?? 0.12);
      const customExtrude = actorGroup.userData?.shadowExtrudeDist as number | undefined;
      const extrudeDist = customExtrude ?? airshipExtrudeDist;

      const neededFloats = activeTemplate.maxOutputTriangles * 9;
      if (this.airshipBuffers[i].length < neededFloats) {
        const nextBuf = new Float32Array(neededFloats);
        const nextAttr = new THREE.BufferAttribute(nextBuf, 3);
        nextAttr.setUsage(THREE.DynamicDrawUsage);
        mesh.geometry.setAttribute('position', nextAttr);
        mesh.geometry.setDrawRange(0, 0);
        this.airshipBuffers[i] = nextBuf;
      }

      mesh.visible = true;
      actorGroup.updateWorldMatrix(true, false);
      const buf = this.airshipBuffers[i];
      const floatsWritten = extrudeTemplateIntoBuffer(
        activeTemplate,
        actorGroup.matrixWorld,
        KEY_LIGHT_DIR,
        extrudeDist,
        surfaceBias,
        buf,
        0
      );

      const geo = mesh.geometry;
      const posAttr = geo.attributes.position as THREE.BufferAttribute;
      posAttr.needsUpdate = true;
      geo.setDrawRange(0, floatsWritten / 3);
    }

    this.activeDoorKeys.clear();
    const maxDoorFloats = UNIT_BOX_OCCLUDER.maxOutputTriangles * 9 * 2;

    for (let i = 0; i < hotelDoors.length; i++) {
      const d = hotelDoors[i];
      this.activeDoorKeys.add(d.key);

      let entry = this.doorMeshes.get(d.key);
      if (!entry) {
        const buffer = new Float32Array(maxDoorFloats);
        const geo = new THREE.BufferGeometry();
        const attr = new THREE.BufferAttribute(buffer, 3);
        attr.setUsage(THREE.DynamicDrawUsage);
        geo.setAttribute('position', attr);
        geo.setDrawRange(0, 0);

        const mesh = new THREE.Mesh(geo, this.volumePlaceholderMat);
        mesh.frustumCulled = false;
        this.shadowScene.add(mesh);
        entry = { mesh, buffer, lastOpen: -999 };
        this.doorMeshes.set(d.key, entry);
      }

      entry.mesh.visible = d.visible;
      if (!d.visible || !d.leftDoorPivot || !d.rightDoorPivot) continue;

      if (Math.abs(d.doorOpenAmount - entry.lastOpen) > 0.0005) {
        entry.lastOpen = d.doorOpenAmount;
        let ptr = 0;

        d.leftDoorPivot.updateWorldMatrix(true, false);
        _doorLocalOffset.makeScale(2.9, 3.32, 0.16);
        _doorLocalOffset.setPosition(1.45, 1.86, 0);
        _doorLeafMat.multiplyMatrices(d.leftDoorPivot.matrixWorld, _doorLocalOffset);
        ptr = extrudeTemplateIntoBuffer(
          UNIT_BOX_OCCLUDER,
          _doorLeafMat,
          KEY_LIGHT_DIR,
          SHADOW_EXTRUDE_DIST,
          0.035,
          entry.buffer,
          ptr
        );

        d.rightDoorPivot.updateWorldMatrix(true, false);
        _doorLocalOffset.makeScale(2.9, 3.32, 0.16);
        _doorLocalOffset.setPosition(-1.45, 1.86, 0);
        _doorLeafMat.multiplyMatrices(d.rightDoorPivot.matrixWorld, _doorLocalOffset);
        ptr = extrudeTemplateIntoBuffer(
          UNIT_BOX_OCCLUDER,
          _doorLeafMat,
          KEY_LIGHT_DIR,
          SHADOW_EXTRUDE_DIST,
          0.035,
          entry.buffer,
          ptr
        );

        const geo = entry.mesh.geometry;
        (geo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
        geo.setDrawRange(0, ptr / 3);
      }
    }

    for (const [key, entry] of this.doorMeshes.entries()) {
      if (!this.activeDoorKeys.has(key)) {
        this.shadowScene.remove(entry.mesh);
        entry.mesh.geometry.dispose();
        this.doorMeshes.delete(key);
      }
    }
  }

  private ensureDynamicConeCapacity = (neededFloats: number): Float32Array => {
    if (neededFloats > this.dynamicConeBuffer.length) {
      const nextCap = Math.max(neededFloats, this.dynamicConeBuffer.length * 2);
      const next = new Float32Array(nextCap);
      next.set(this.dynamicConeBuffer);
      this.dynamicConeBuffer = next;
      const attr = new THREE.BufferAttribute(this.dynamicConeBuffer, 3);
      attr.setUsage(THREE.DynamicDrawUsage);
      this.dynamicConeGeo.setAttribute('position', attr);
    }
    return this.dynamicConeBuffer;
  };

  private appendOccluderPoolToConeBuffer(
    cone: ConeLightData,
    occluders: StaticOccluderRecord[],
    extrudeDist: number,
    bias: number,
    camPos: THREE.Vector3 | undefined,
    ptr: number
  ): number {
    for (let i = 0; i < occluders.length; i++) {
      const occ = occluders[i];
      if (
        camPos &&
        occ.sphereRadius < 1.5 &&
        camPos.distanceToSquared(occ.sphereCenter) <
          (occ.sphereRadius + 0.24) * (occ.sphereRadius + 0.24)
      ) {
        continue;
      }
      if (
        !sphereIntersectsCone(
          occ.sphereCenter.x,
          occ.sphereCenter.y,
          occ.sphereCenter.z,
          occ.sphereRadius,
          cone
        )
      ) {
        continue;
      }

      const needed = ptr + occ.template.maxOutputTriangles * 9;
      this.ensureDynamicConeCapacity(needed);
      ptr = extrudePerspectiveIntoBuffer(
        occ.template,
        occ.matrix,
        cone.origin,
        extrudeDist,
        bias,
        this.dynamicConeBuffer,
        ptr
      );
    }
    return ptr;
  }

  private updatePlayerTransform(params: ShadowRenderParams): boolean {
    if (!params.playerShadowActive || !params.playerShadowPos) {
      return false;
    }
    const yaw = params.playerShadowYaw ?? 0;
    const footY = params.playerShadowPos.y - 1.72;
    const bodyX = params.playerShadowPos.x + Math.sin(yaw) * PLAYER_BODY_BACK_OFFSET;
    const bodyZ = params.playerShadowPos.z + Math.cos(yaw) * PLAYER_BODY_BACK_OFFSET;
    _playerPos.set(bodyX, footY, bodyZ);
    _playerQuat.setFromAxisAngle(_yAxis, yaw);
    _playerMatrix.compose(_playerPos, _playerQuat, _playerScale);
    _playerCenter.set(bodyX, footY + 0.86, bodyZ);
    return true;
  }

  private appendPlayerToConeBuffer(
    cone: ConeLightData,
    extrudeDist: number,
    ptr: number
  ): number {
    if (
      !sphereIntersectsCone(
        _playerCenter.x,
        _playerCenter.y,
        _playerCenter.z,
        PLAYER_BOUNDING_RADIUS,
        cone
      )
    ) {
      return ptr;
    }
    const dx = cone.origin.x - _playerCenter.x;
    const dz = cone.origin.z - _playerCenter.z;
    const footY = _playerCenter.y - 0.86;
    if (
      dx * dx + dz * dz < 0.25 * 0.25 &&
      cone.origin.y >= footY - 0.05 &&
      cone.origin.y <= footY + 1.8
    ) {
      return ptr;
    }
    const needed = ptr + this.playerTemplate.maxOutputTriangles * 9;
    this.ensureDynamicConeCapacity(needed);
    return extrudePerspectiveIntoBuffer(
      this.playerTemplate,
      _playerMatrix,
      cone.origin,
      extrudeDist,
      0.015,
      this.dynamicConeBuffer,
      ptr
    );
  }

  private buildDynamicConeShadowVolume(
    cone: ConeLightData,
    occluders: StaticOccluderRecord[],
    hotelDoors: DynamicHotelDoorState[],
    extraOccluders1?: StaticOccluderRecord[],
    extraOccluders2?: StaticOccluderRecord[],
    camPos?: THREE.Vector3,
    appendDynamicTrainOccluders?: DynamicTrainOccluderAppender,
    appendAirshipGondolaOccluders?: DynamicTrainOccluderAppender,
    onlyAirshipInterior = false,
    includePlayer = false
  ): number {
    let ptr = 0;
    const useAirshipOccluders = cone.isAirshipLight || onlyAirshipInterior;
    const isHotelElevatorLight = cone.id.endsWith('_elev_cab');
    const isVehicleHeadlight =
      cone.id.startsWith('driving_car_hl_') ||
      cone.id.startsWith('driving_truck_hl_') ||
      cone.id.startsWith('streetcar_hl_');
    const extrudeDist = useAirshipOccluders
      ? Math.min(48, cone.range + 6)
      : isHotelElevatorLight
        ? Math.min(32, cone.range + 8)
        : Math.min(200, cone.range + 14);
    const bias = useAirshipOccluders
      ? 0.015
      : isHotelElevatorLight
        ? 0.025
        : isVehicleHeadlight
          ? 0.028
          : cone.isUnderground
            ? 0.036
            : 0.065;

    if (useAirshipOccluders) {
      if (appendAirshipGondolaOccluders) {
        ptr = appendAirshipGondolaOccluders(
          cone,
          extrudeDist,
          bias,
          this.ensureDynamicConeCapacity,
          ptr
        );
      }
    } else {
      ptr = this.appendOccluderPoolToConeBuffer(
        cone,
        occluders,
        extrudeDist,
        bias,
        camPos,
        ptr
      );

      if (extraOccluders1 && extraOccluders1.length > 0) {
        ptr = this.appendOccluderPoolToConeBuffer(
          cone,
          extraOccluders1,
          extrudeDist,
          bias,
          camPos,
          ptr
        );
      }

      if (extraOccluders2 && extraOccluders2.length > 0) {
        ptr = this.appendOccluderPoolToConeBuffer(
          cone,
          extraOccluders2,
          extrudeDist,
          bias,
          camPos,
          ptr
        );
      }

      if (!cone.isUnderground) {
        ptr = this.appendHotelDoorsToConeBuffer(cone, hotelDoors, extrudeDist, ptr);
        if (cone.id === 'zepp_sl_0' && appendAirshipGondolaOccluders) {
          ptr = appendAirshipGondolaOccluders(
            cone,
            Math.min(48, cone.range + 4),
            0.025,
            this.ensureDynamicConeCapacity,
            ptr
          );
        }
      }
      if (appendDynamicTrainOccluders && !isHotelElevatorLight) {
        ptr = appendDynamicTrainOccluders(
          cone,
          extrudeDist,
          bias,
          this.ensureDynamicConeCapacity,
          ptr
        );
      }
    }

    if (includePlayer) {
      ptr = this.appendPlayerToConeBuffer(cone, extrudeDist, ptr);
    }

    if (ptr > 0) {
      const attr = this.dynamicConeGeo.attributes.position as THREE.BufferAttribute;
      attr.needsUpdate = true;
    }
    const vertCount = ptr / 3;
    this.dynamicConeGeo.setDrawRange(0, vertCount);
    return vertCount;
  }

  private appendHotelDoorsToConeBuffer(
    cone: ConeLightData,
    hotelDoors: DynamicHotelDoorState[],
    extrudeDist: number,
    ptr: number
  ): number {
    for (let i = 0; i < hotelDoors.length; i++) {
      const d = hotelDoors[i];
      if (!d.visible) continue;

      if (d.leftDoorPivot && d.rightDoorPivot) {
        d.leftDoorPivot.updateWorldMatrix(true, false);
        d.rightDoorPivot.updateWorldMatrix(true, false);
        const lm = d.leftDoorPivot.matrixWorld.elements;
        let entranceInCone = sphereIntersectsCone(lm[12], lm[13] + 1.85, lm[14], 4.8, cone);
        if (!entranceInCone) {
          const rm = d.rightDoorPivot.matrixWorld.elements;
          entranceInCone = sphereIntersectsCone(rm[12], rm[13] + 1.85, rm[14], 4.8, cone);
        }
        if (entranceInCone) {
          const needed = ptr + UNIT_BOX_OCCLUDER.maxOutputTriangles * 9 * 2;
          this.ensureDynamicConeCapacity(needed);

          _doorLocalOffset.makeScale(2.9, 3.32, 0.16);
          _doorLocalOffset.setPosition(1.45, 1.86, 0);
          _doorLeafMat.multiplyMatrices(d.leftDoorPivot.matrixWorld, _doorLocalOffset);
          ptr = extrudePerspectiveIntoBuffer(
            UNIT_BOX_OCCLUDER,
            _doorLeafMat,
            cone.origin,
            extrudeDist,
            0.04,
            this.dynamicConeBuffer,
            ptr
          );

          _doorLocalOffset.makeScale(2.9, 3.32, 0.16);
          _doorLocalOffset.setPosition(-1.45, 1.86, 0);
          _doorLeafMat.multiplyMatrices(d.rightDoorPivot.matrixWorld, _doorLocalOffset);
          ptr = extrudePerspectiveIntoBuffer(
            UNIT_BOX_OCCLUDER,
            _doorLeafMat,
            cone.origin,
            extrudeDist,
            0.04,
            this.dynamicConeBuffer,
            ptr
          );
        }
      }

      // Moving open birdcage elevator cab (canopy, floor, corner posts, waist paneling & vertical grille bars)
      if (d.elevatorCabGroup) {
        d.elevatorCabGroup.updateWorldMatrix(true, false);
        const cm = d.elevatorCabGroup.matrixWorld.elements;
        if (sphereIntersectsCone(cm[12], cm[13] + 1.5, cm[14], 2.7, cone)) {
          this.ensureDynamicConeCapacity(ptr + ELEVATOR_CAB_CAGE_OCCLUDER.maxOutputTriangles * 9);
          ptr = extrudePerspectiveIntoBuffer(
            ELEVATOR_CAB_CAGE_OCCLUDER,
            d.elevatorCabGroup.matrixWorld,
            cone.origin,
            extrudeDist,
            0.025,
            this.dynamicConeBuffer,
            ptr
          );
        }
      }

      // Animated bi-parting folding metal lattice elevator doors (every floor + moving cab door)
      if (d.elevatorDoorGroups && d.elevatorDoorGroups.length > 0) {
        const leafFloats =
          (ELEVATOR_LATTICE_LEFT_OCCLUDER.maxOutputTriangles +
            ELEVATOR_LATTICE_RIGHT_OCCLUDER.maxOutputTriangles) *
          9;
        for (let eIdx = 0; eIdx < d.elevatorDoorGroups.length; eIdx++) {
          const doorGrp = d.elevatorDoorGroups[eIdx];
          if (doorGrp.children.length < 2) continue;
          doorGrp.updateWorldMatrix(true, true);
          const gm = doorGrp.matrixWorld.elements;
          if (!sphereIntersectsCone(gm[12], gm[13] + 1.38, gm[14], 2.45, cone)) continue;

          const leftLeaf = doorGrp.children[0];
          const rightLeaf = doorGrp.children[1];
          this.ensureDynamicConeCapacity(ptr + leafFloats);

          ptr = extrudePerspectiveIntoBuffer(
            ELEVATOR_LATTICE_LEFT_OCCLUDER,
            leftLeaf.matrixWorld,
            cone.origin,
            extrudeDist,
            0.025,
            this.dynamicConeBuffer,
            ptr
          );
          ptr = extrudePerspectiveIntoBuffer(
            ELEVATOR_LATTICE_RIGHT_OCCLUDER,
            rightLeaf.matrixWorld,
            cone.origin,
            extrudeDist,
            0.025,
            this.dynamicConeBuffer,
            ptr
          );
        }
      }
    }
    return ptr;
  }

  private ensureRenderTargets(renderer: THREE.WebGLRenderer): void {
    renderer.getDrawingBufferSize(_drawSize);
    const w = Math.max(1, Math.round(_drawSize.x));
    const h = Math.max(1, Math.round(_drawSize.y));

    if (!this.rtInitialized || w !== this.rtWidth || h !== this.rtHeight) {
      this.rtWidth = w;
      this.rtHeight = h;
      this.workTarget.setSize(w, h);
      this.depthCopyTarget.setSize(w, h);
      this.ldrTarget.setSize(w, h);
      renderer.initRenderTarget(this.workTarget);
      renderer.initRenderTarget(this.depthCopyTarget);
      renderer.initRenderTarget(this.ldrTarget);
      (this.screenBlitMat.uniforms.uTexelSize.value as THREE.Vector2).set(1 / w, 1 / h);
      this.rtInitialized = true;
    }
  }

  public render(
    renderer: THREE.WebGLRenderer,
    mainScene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    params: ShadowRenderParams
  ): void {
    this.ensureRenderTargets(renderer);

    const prevTarget = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;

    const surfaceFade =
      params.openAirFactor ?? THREE.MathUtils.clamp((params.playerY + 2.2) / 1.4, 0, 1);
    const isSurfaceExposed = surfaceFade > 0.05;

    // 1. Update key-light dynamic moving objects (4 airships, swinging hotel doors & player silhouette)
    this.updateMovingObjects(
      params.airshipGroups,
      params.hotelDoors,
      Boolean(params.playerInsideAirship),
      isSurfaceExposed
    );
    const playerShadowReady = this.updatePlayerTransform(params);

    // 2. Render primary scene into HDR DepthStencil workTarget (autoClear resets color, depth, stencil=0)
    renderer.autoClear = true;
    renderer.setRenderTarget(this.workTarget);
    renderer.render(mainScene, camera);

    // 3. Copy scene depth into read-only depthCopyTarget (prevents WebGL2 FBO depth feedback loop)
    renderer.setRenderTarget(null);
    if (this.workTarget.depthTexture && this.depthCopyTarget.depthTexture) {
      renderer.copyTextureToTexture(
        this.workTarget.depthTexture,
        this.depthCopyTarget.depthTexture
      );
    }
    renderer.setRenderTarget(this.workTarget);
    renderer.autoClear = false;

    // 4. Key-Light Z-Fail Shadow Volume Pass (on surface / sunken open-air gardens / near stairs / inside airship)
    const effectiveOpacity = params.shadowOpacity * surfaceFade;
    if (effectiveOpacity > 0.01) {
      if (playerShadowReady) {
        const playerFloats = extrudeTemplateIntoBuffer(
          this.playerTemplate,
          _playerMatrix,
          KEY_LIGHT_DIR,
          SHADOW_EXTRUDE_DIST,
          0.015,
          this.playerKeyBuffer,
          0
        );
        const playerGeo = this.playerKeyMesh.geometry;
        (playerGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
        playerGeo.setDrawRange(0, playerFloats / 3);
        this.playerKeyMesh.visible = playerFloats > 0;
      } else {
        this.playerKeyMesh.visible = false;
      }

      if (params.showGardenTrains && params.appendDirectionalTrainOccluders) {
        const trainKeyFloats = params.appendDirectionalTrainOccluders(
          KEY_LIGHT_DIR,
          64,
          0.02,
          camera.position,
          (needed) => this.ensureDynamicTrainKeyCapacity(needed),
          0
        );
        if (trainKeyFloats > 0) {
          (this.dynamicTrainKeyGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
          this.dynamicTrainKeyGeo.setDrawRange(0, trainKeyFloats / 3);
          this.dynamicTrainKeyMesh.visible = true;
        } else {
          this.dynamicTrainKeyMesh.visible = false;
        }
      } else {
        this.dynamicTrainKeyMesh.visible = false;
      }

      this.shadowScene.overrideMaterial = this.backStencilMat;
      renderer.render(this.shadowScene, camera);

      this.shadowScene.overrideMaterial = this.frontStencilMat;
      renderer.render(this.shadowScene, camera);
      this.shadowScene.overrideMaterial = null;

      this.overlayMat.color.setHex(params.shadowTintHex);
      this.overlayMat.opacity = effectiveOpacity;
      renderer.render(this.overlayScene, this.overlayCam);
    } else {
      this.playerKeyMesh.visible = false;
      this.dynamicTrainKeyMesh.visible = false;
    }

    // 4b. Active PointLight player shadow volumes (streetlamps, kiosk lamps, signs, artifacts)
    const hasPointLights = Boolean(
      playerShadowReady && params.pointLights && params.pointLights.length > 0
    );
    let matricesComputed = false;
    if (hasPointLights && params.pointLights) {
      _viewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      _invViewProj.copy(_viewProj).invert();
      matricesComputed = true;

      const plUniforms = this.pointLightShadowMat.uniforms;
      plUniforms.uDepthTex.value = this.depthCopyTarget.depthTexture;
      (plUniforms.uInvProjView.value as THREE.Matrix4).copy(_invViewProj);
      (plUniforms.uCamPos.value as THREE.Vector3).copy(camera.position);
      (plUniforms.uScreenTexel.value as THREE.Vector4).set(
        1 / this.rtWidth,
        1 / this.rtHeight,
        0,
        0
      );
      (plUniforms.uShadowColor.value as THREE.Color).setHex(params.shadowTintHex);

      const footY = _playerCenter.y - 0.86;
      const maxOpacity = Math.min(0.45, Math.max(0.24, params.shadowOpacity));

      for (let i = 0; i < params.pointLights.length; i++) {
        const pl = params.pointLights[i];
        if (pl.intensity <= 0.05 || pl.distance <= 0.2) continue;

        const dx = pl.position.x - _playerCenter.x;
        const dy = pl.position.y - _playerCenter.y;
        const dz = pl.position.z - _playerCenter.z;
        const maxReach = pl.distance + PLAYER_BOUNDING_RADIUS;
        if (dx * dx + dy * dy + dz * dz > maxReach * maxReach) continue;
        if (
          dx * dx + dz * dz < 0.25 * 0.25 &&
          pl.position.y >= footY - 0.05 &&
          pl.position.y <= footY + 1.8
        ) {
          continue;
        }

        const extrudeDist = Math.min(36, pl.distance + 4);
        this.ensureDynamicConeCapacity(this.playerTemplate.maxOutputTriangles * 9);
        const ptr = extrudePerspectiveIntoBuffer(
          this.playerTemplate,
          _playerMatrix,
          pl.position,
          extrudeDist,
          0.015,
          this.dynamicConeBuffer,
          0
        );
        if (ptr <= 0) continue;

        const attr = this.dynamicConeGeo.attributes.position as THREE.BufferAttribute;
        attr.needsUpdate = true;
        this.dynamicConeGeo.setDrawRange(0, ptr / 3);
        this.dynamicConeMesh.visible = true;
        this.staticConeMesh.visible = false;

        renderer.clear(false, false, true);
        this.coneShadowScene.overrideMaterial = this.backStencilMat;
        renderer.render(this.coneShadowScene, camera);

        this.coneShadowScene.overrideMaterial = this.frontStencilMat;
        renderer.render(this.coneShadowScene, camera);
        this.coneShadowScene.overrideMaterial = null;

        (plUniforms.uLightPos.value as THREE.Vector3).copy(pl.position);
        (plUniforms.uLightParams.value as THREE.Vector4).set(
          pl.distance,
          pl.decay,
          pl.intensity,
          maxOpacity
        );
        renderer.render(this.pointLightShadowScene, this.overlayCam);
      }
      this.dynamicConeMesh.visible = false;
    }

    // 5. Gather active shadowed cone lights (player flashlight first, then searchlights & headlights)
    this.selectedCones.length = 0;
    const maxLights = params.maxConeLights;
    const playerFlashlight = params.playerFlashlight ?? null;

    if (playerFlashlight && playerFlashlight.intensity > 0.01 && this.selectedCones.length < maxLights) {
      this.selectedCones.push(playerFlashlight);
    }
    if (params.playerInsideAirship && params.airshipLights) {
      for (
        let i = 0;
        i < params.airshipLights.length && this.selectedCones.length < maxLights;
        i++
      ) {
        this.selectedCones.push(params.airshipLights[i]);
      }
    }
    if (
      params.hotelInteriorLights &&
      (isSurfaceExposed || params.playerY >= -1.5) &&
      !params.playerInsideAirship
    ) {
      for (
        let i = 0;
        i < params.hotelInteriorLights.length && this.selectedCones.length < maxLights;
        i++
      ) {
        if (params.hotelInteriorLights[i].intensity > 0.005) {
          this.selectedCones.push(params.hotelInteriorLights[i]);
        }
      }
    }
    if (
      params.streetcarInteriorLights &&
      (isSurfaceExposed || params.playerY >= -2.5) &&
      !params.playerInsideAirship
    ) {
      for (
        let i = 0;
        i < params.streetcarInteriorLights.length && this.selectedCones.length < maxLights;
        i++
      ) {
        if (params.streetcarInteriorLights[i].intensity > 0.005) {
          this.selectedCones.push(params.streetcarInteriorLights[i]);
        }
      }
    }
    if (params.playerY < -1.5 || params.showGardenTrains) {
      for (let i = 0; i < params.trainHeadlights.length && this.selectedCones.length < maxLights; i++) {
        this.selectedCones.push(params.trainHeadlights[i]);
      }
    }
    if (
      params.shoreLights &&
      (isSurfaceExposed || params.playerY >= -2.5) &&
      !params.playerInsideAirship
    ) {
      for (
        let i = 0;
        i < params.shoreLights.length && this.selectedCones.length < maxLights;
        i++
      ) {
        if (params.shoreLights[i].intensity > 0.005) {
          this.selectedCones.push(params.shoreLights[i]);
        }
      }
    }
    if (isSurfaceExposed || params.playerY >= -2.2) {
      for (let i = 0; i < params.searchlights.length && this.selectedCones.length < maxLights; i++) {
        const sl = params.searchlights[i];
        if (
          params.playerInsideAirship &&
          sl.id !== 'zepp_sl_0' &&
          sl.id !== 'botanical_lighthouse'
        ) {
          continue;
        }
        this.selectedCones.push(sl);
      }
    }
    if (params.undergroundLights && params.playerY < -1.5) {
      for (
        let i = 0;
        i < params.undergroundLights.length && this.selectedCones.length < maxLights;
        i++
      ) {
        this.selectedCones.push(params.undergroundLights[i]);
      }
    }
    if ((isSurfaceExposed || params.playerY >= -1.8) && !params.playerInsideAirship) {
      for (let i = 0; i < params.carHeadlights.length && this.selectedCones.length < maxLights; i++) {
        this.selectedCones.push(params.carHeadlights[i].light);
      }
    }
    if (
      !params.playerInsideAirship &&
      params.airshipLights &&
      (isSurfaceExposed || params.playerY >= -1.5)
    ) {
      for (
        let i = 0;
        i < params.airshipLights.length && this.selectedCones.length < maxLights;
        i++
      ) {
        this.selectedCones.push(params.airshipLights[i]);
      }
    }

    if (this.selectedCones.length > 0) {
      if (!matricesComputed) {
        _viewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
        _invViewProj.copy(_viewProj).invert();
      }

      const uniforms = this.coneLightMat.uniforms;
      uniforms.uDepthTex.value = this.depthCopyTarget.depthTexture;
      (uniforms.uInvProjView.value as THREE.Matrix4).copy(_invViewProj);
      (uniforms.uCamPos.value as THREE.Vector3).copy(camera.position);
      (uniforms.uScreenTexel.value as THREE.Vector4).set(
        1 / this.rtWidth,
        1 / this.rtHeight,
        params.fogDensity,
        0
      );

      for (let i = 0; i < this.selectedCones.length; i++) {
        const cone = this.selectedCones[i];
        const scissorMode = computeLightScissor(
          cone,
          camera,
          this.rtWidth,
          this.rtHeight,
          _scissorRect
        );
        if (scissorMode === 0) continue;
        if (scissorMode === 1) {
          renderer.setScissorTest(true);
          renderer.setScissor(_scissorRect);
        } else {
          renderer.setScissorTest(false);
        }

        renderer.clear(false, false, true); // Clear stencil only

        let hasVolumeVerts = false;
        const isFlashlight = cone === playerFlashlight;
        const includePlayerInCone = playerShadowReady && !isFlashlight;
        if (cone.staticShadowGeometry) {
          // Baked static perspective shadow volume + optional dynamic doors / moving train shells / player silhouette
          const posAttr = cone.staticShadowGeometry.getAttribute('position');
          if (posAttr && posAttr.count > 0) {
            this.staticConeMesh.geometry = cone.staticShadowGeometry;
            if (cone.staticShadowMatrix) {
              this.staticConeMesh.matrixAutoUpdate = false;
              this.staticConeMesh.matrix.copy(cone.staticShadowMatrix);
              this.staticConeMesh.matrixWorld.copy(cone.staticShadowMatrix);
              this.staticConeMesh.matrixWorldNeedsUpdate = false;
            } else {
              this.staticConeMesh.matrixAutoUpdate = true;
              this.staticConeMesh.matrix.identity();
              this.staticConeMesh.matrixWorld.identity();
            }
            this.staticConeMesh.visible = true;
            hasVolumeVerts = true;
          } else {
            this.staticConeMesh.visible = false;
          }
          let dynPtr = 0;
          if (cone.includeDynamicDoors && !cone.isUnderground && params.hotelDoors.length > 0) {
            dynPtr = this.appendHotelDoorsToConeBuffer(
              cone,
              params.hotelDoors,
              Math.min(200, cone.range + 10),
              dynPtr
            );
          }
          if (
            params.appendDynamicTrainOccluders &&
            (cone.isUnderground ||
              cone.includeDynamicMonorail ||
              cone.includeDynamicStreetcarDoors ||
              cone.includeDynamicVehicles)
          ) {
            dynPtr = params.appendDynamicTrainOccluders(
              cone,
              cone.includeDynamicStreetcarDoors
                ? Math.min(20, cone.range + 4)
                : cone.includeDynamicVehicles
                  ? Math.min(40, cone.range + 8)
                  : cone.includeDynamicMonorail
                    ? Math.min(28, cone.range + 4)
                    : Math.min(16, cone.range),
              cone.includeDynamicStreetcarDoors ? 0.022 : cone.includeDynamicVehicles ? 0.028 : 0.032,
              this.ensureDynamicConeCapacity,
              dynPtr
            );
          }
          if (includePlayerInCone) {
            const playerExtrude = cone.isAirshipLight
              ? Math.min(48, cone.range + 6)
              : Math.min(200, cone.range + 14);
            dynPtr = this.appendPlayerToConeBuffer(cone, playerExtrude, dynPtr);
          }
          if (dynPtr > 0) {
            const attr = this.dynamicConeGeo.attributes.position as THREE.BufferAttribute;
            attr.needsUpdate = true;
            this.dynamicConeGeo.setDrawRange(0, dynPtr / 3);
            this.dynamicConeMesh.visible = true;
            hasVolumeVerts = true;
          } else {
            this.dynamicConeGeo.setDrawRange(0, 0);
            this.dynamicConeMesh.visible = false;
          }
        } else {
          // Dynamic perspective shadow volume for moving searchlight / train headlight / vehicle headlight / flashlight / player
          const insideAirshipFlashlight = Boolean(isFlashlight && params.playerInsideAirship);
          const isHotelElevatorLight = cone.id.endsWith('_elev_cab');
          const isVehicleHeadlight =
            cone.id.startsWith('driving_car_hl_') ||
            cone.id.startsWith('driving_truck_hl_') ||
            cone.id.startsWith('streetcar_hl_');
          const occPool = isHotelElevatorLight
            ? (params.interiorOccluders ?? params.surfaceOccluders)
            : cone.isUnderground
              ? params.undergroundOccluders
              : params.surfaceOccluders;
          const extra1 =
            (isFlashlight || isVehicleHeadlight || cone.id.startsWith('mono_hl_')) &&
            !cone.isUnderground
              ? params.interiorOccluders
              : cone.isUnderground && params.showGardenTrains
                ? params.surfaceOccluders
                : undefined;
          const extra2 = isFlashlight
            ? !cone.isUnderground && params.playerY < 0.25
              ? params.undergroundOccluders
              : cone.isUnderground && params.playerY > -4.8
                ? params.surfaceOccluders
                : undefined
            : undefined;

          const vertCount = this.buildDynamicConeShadowVolume(
            cone,
            occPool,
            params.hotelDoors,
            extra1,
            extra2,
            isFlashlight ? camera.position : undefined,
            params.appendDynamicTrainOccluders,
            params.appendAirshipGondolaOccluders,
            insideAirshipFlashlight,
            includePlayerInCone
          );
          if (vertCount > 0) {
            this.dynamicConeMesh.visible = true;
            this.staticConeMesh.visible = false;
            hasVolumeVerts = true;
          } else {
            this.dynamicConeMesh.visible = false;
            this.staticConeMesh.visible = false;
          }
        }

        if (hasVolumeVerts) {
          this.coneShadowScene.overrideMaterial = this.backStencilMat;
          renderer.render(this.coneShadowScene, camera);

          this.coneShadowScene.overrideMaterial = this.frontStencilMat;
          renderer.render(this.coneShadowScene, camera);
          this.coneShadowScene.overrideMaterial = null;
        }

        _coneColor.setHex(cone.color);
        (uniforms.uLightPos.value as THREE.Vector3).copy(cone.origin);
        (uniforms.uLightDir.value as THREE.Vector3).copy(cone.direction);
        (uniforms.uLightColor.value as THREE.Color).copy(_coneColor);
        (uniforms.uLightParams.value as THREE.Vector4).set(
          cone.cosInner,
          cone.cosOuter,
          cone.range,
          cone.intensity
        );

        renderer.render(this.coneLightScene, this.overlayCam);
      }

      renderer.setScissorTest(false);
      this.staticConeMesh.geometry = this.emptyStaticGeo;
      this.staticConeMesh.matrixAutoUpdate = true;
      this.staticConeMesh.matrix.identity();
      this.staticConeMesh.matrixWorld.identity();
      this.staticConeMesh.visible = false;
      this.dynamicConeMesh.visible = false;
    }

    // 6. ACES Filmic tone-map + sRGB + luma pack into ldrTarget, then FXAA blit to screen framebuffer
    this.toneMapMat.uniforms.uExposure.value = renderer.toneMappingExposure;
    renderer.setRenderTarget(this.ldrTarget);
    renderer.render(this.toneMapScene, this.overlayCam);

    renderer.setRenderTarget(prevTarget);
    renderer.clear(true, true, true);
    renderer.render(this.screenBlitScene, this.overlayCam);

    renderer.autoClear = prevAutoClear;
  }

  public dispose(): void {
    for (let i = 0; i < this.airshipMeshes.length; i++) {
      this.shadowScene.remove(this.airshipMeshes[i]);
      this.airshipMeshes[i].geometry.dispose();
    }
    this.airshipMeshes.length = 0;
    this.airshipBuffers.length = 0;

    this.shadowScene.remove(this.playerKeyMesh);
    this.playerKeyMesh.geometry.dispose();

    this.shadowScene.remove(this.dynamicTrainKeyMesh);
    this.dynamicTrainKeyGeo.dispose();

    for (const entry of this.doorMeshes.values()) {
      this.shadowScene.remove(entry.mesh);
      entry.mesh.geometry.dispose();
    }
    this.doorMeshes.clear();

    this.workTarget.depthTexture?.dispose();
    this.workTarget.dispose();
    this.depthCopyTarget.depthTexture?.dispose();
    this.depthCopyTarget.dispose();
    this.ldrTarget.dispose();

    this.dynamicConeGeo.dispose();
    this.emptyStaticGeo.dispose();
    this.coneLightMat.dispose();
    this.pointLightShadowMat.dispose();
    this.toneMapMat.dispose();
    this.screenBlitMat.dispose();

    this.overlayGeo.dispose();
    this.overlayMat.dispose();
    this.volumePlaceholderMat.dispose();
    this.backStencilMat.dispose();
    this.frontStencilMat.dispose();
  }
}
