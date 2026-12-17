import * as THREE from 'three';
import { MaterialLibrary } from '../materials';
import { paintGeometryVertexColor } from './streamlinerVan';

/**
 * Shared 1930s Art Deco Sedan & Checker Cab geometry, lightweight shader batcher,
 * and merged whitewall wheel builder.
 *
 * Uses only stock `MeshLambertMaterial` (vertex-colored opaque + transparent glass +
 * lightweight taxi crest) and `MeshBasicMaterial` (vertex-colored emissive lamps) with
 * zero PBR/clearcoat/sheen/bump/IBL overhead, collapsing static parked cars to 2-5 draw
 * calls and driving cars to 13-14 draw calls.
 */

export const CAR_VARIANT_COUNT = 5;

/** 0 = Taxi Yellow, 1 = Dark Sedan, 2 = Maroon Sedan, 3 = Navy Sedan, 4 = Forest Sedan */
export const CAR_PAINT_HEXES: readonly number[] = [
  0xba882c, // Checker Cab Yellow
  0x1a1e26, // Charcoal Sedan
  0x421c20, // Maroon Sedan
  0x162438, // Midnight Navy Sedan
  0x183127, // Forest Green Sedan
];

export const CAR_COLOR_CHROME = 0xd9e1eb;
export const CAR_COLOR_IRON = 0x2b2524;
export const CAR_COLOR_TIRE = 0x16171a;
export const CAR_COLOR_WHITEWALL = 0xe2dac8;
export const CAR_COLOR_RIM_DARK = 0x1a1e26;
export const CAR_COLOR_MAHOGANY = 0x4b2919;
export const CAR_COLOR_LEATHER = 0x593424;
export const CAR_COLOR_CRIMSON_SEAT = 0x622227;
export const CAR_COLOR_CARPET = 0x26211e;
export const CAR_COLOR_DEAD_LENS = 0x0d131c;
export const CAR_COLOR_HEADLAMP = 0xffefc2;
export const CAR_COLOR_DASH_GLOW = 0xffe4a8;
export const CAR_COLOR_TAIL_LAMP = 0xd93829;

export interface VintageCarBuildOptions {
  /** 0 = Taxi Yellow, 1..4 = Sedan coats */
  variantIdx: number;
  bodyPivotY?: number;
  /** True for static parked cars (includes fixed rear doors + baked 4 wheels); false for dynamic cars (animated doors + spinning wheels). */
  includeStaticRearDoors?: boolean;
  includeStaticWheels?: boolean;
  includeStaticTailLamps?: boolean;
  /** False on curbside brownstone parked cars (headlamps/taillamps/dome/gauges off). */
  lightsOn?: boolean;
}

export interface BakedCarPart {
  geo: THREE.BufferGeometry;
  mat: THREE.Material;
}

export function resolveCarColors(variantIdx: number): {
  bodyHex: number;
  seatHex: number;
  isTaxi: boolean;
} {
  const idx = Math.abs(variantIdx) % CAR_VARIANT_COUNT;
  const isTaxi = idx === 0;
  const bodyHex = CAR_PAINT_HEXES[idx];
  const seatHex = idx === 0 || idx === 4 ? CAR_COLOR_LEATHER : CAR_COLOR_CRIMSON_SEAT;
  return { bodyHex, seatHex, isTaxi };
}

/**
 * Merges meshes inside `tempGroup` into one `BufferGeometry` per material,
 * preserving `position`, `normal`, vertex `color` (for vertex-colored materials),
 * and `uv` (only for textured materials like `taxiSignLambert`), then disposes `tmpGeos`.
 */
export function bakeVintageCarGroup(
  tempGroup: THREE.Group,
  tmpGeos: THREE.BufferGeometry[],
  regGeo: <T extends THREE.BufferGeometry>(g: T) => T
): BakedCarPart[] {
  tempGroup.updateMatrixWorld(true);
  const matMap = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const normMat = new THREE.Matrix3();
  const tmpVec = new THREE.Vector3();

  tempGroup.traverse((ch) => {
    if (!(ch as THREE.Mesh).isMesh) return;
    const m = ch as THREE.Mesh;
    const mat = Array.isArray(m.material) ? m.material[0] : m.material;
    if (!mat) return;
    const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
    g.applyMatrix4(m.matrixWorld);
    normMat.getNormalMatrix(m.matrixWorld);
    const nAttr = g.getAttribute('normal');
    if (nAttr) {
      for (let k = 0; k < nAttr.count; k++) {
        tmpVec.fromBufferAttribute(nAttr, k).applyMatrix3(normMat).normalize();
        nAttr.setXYZ(k, tmpVec.x, tmpVec.y, tmpVec.z);
      }
    }
    const list = matMap.get(mat);
    if (list) list.push(g);
    else matMap.set(mat, [g]);
  });

  for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();

  const result: BakedCarPart[] = [];
  for (const [mat, geos] of matMap.entries()) {
    const lambert = mat as THREE.MeshLambertMaterial;
    const useColor = Boolean(lambert.vertexColors);
    const useUv = Boolean(lambert.map || lambert.emissiveMap);
    let totalVerts = 0;
    for (let i = 0; i < geos.length; i++) {
      totalVerts += geos[i].getAttribute('position').count;
    }
    const positions = new Float32Array(totalVerts * 3);
    const normals = new Float32Array(totalVerts * 3);
    const colors = useColor ? new Float32Array(totalVerts * 3) : null;
    const uvs = useUv ? new Float32Array(totalVerts * 2) : null;
    let off = 0;
    for (let i = 0; i < geos.length; i++) {
      const g = geos[i];
      const p = g.getAttribute('position');
      const n = g.getAttribute('normal');
      const c = p.count;
      positions.set(p.array as Float32Array, off * 3);
      if (n) normals.set(n.array as Float32Array, off * 3);
      if (colors) {
        const colAttr = g.getAttribute('color');
        if (colAttr) {
          colors.set(colAttr.array as Float32Array, off * 3);
        } else {
          colors.fill(1, off * 3, (off + c) * 3);
        }
      }
      if (uvs) {
        const uvAttr = g.getAttribute('uv');
        if (uvAttr) uvs.set(uvAttr.array as Float32Array, off * 2);
      }
      off += c;
      g.dispose();
    }
    const merged = regGeo(new THREE.BufferGeometry());
    merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    if (colors) {
      merged.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    }
    if (uvs) {
      merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    }
    result.push({ mat, geo: merged });
  }
  return result;
}

/**
 * Builds a single vertex-colored `BufferGeometry` for one vintage car whitewall wheel
 * (rubber tire + ivory whitewall + painted steel dish + chrome dome hubcap) -> 1 Lambert draw call!
 */
export function buildMergedCarWheelGeometry(
  side: -1 | 1,
  rimHex: number,
  regGeo: <T extends THREE.BufferGeometry>(g: T) => T,
  mats: MaterialLibrary
): THREE.BufferGeometry {
  const tempGroup = new THREE.Group();
  const tmpGeos: THREE.BufferGeometry[] = [];
  const track = <T extends THREE.BufferGeometry>(g: T): T => {
    tmpGeos.push(g);
    return g;
  };
  const bodyMat = mats.vanBodyLambert;

  const tireGeo = paintGeometryVertexColor(
    track(new THREE.TorusGeometry(0.275, 0.095, 8, 14)),
    CAR_COLOR_TIRE
  );
  tireGeo.rotateY(Math.PI * 0.5);
  tempGroup.add(new THREE.Mesh(tireGeo, bodyMat));

  const wwGeo = paintGeometryVertexColor(
    track(new THREE.TorusGeometry(0.235, 0.026, 5, 14)),
    CAR_COLOR_WHITEWALL
  );
  wwGeo.rotateY(Math.PI * 0.5);
  const ww = new THREE.Mesh(wwGeo, bodyMat);
  ww.position.x = side * 0.055;
  tempGroup.add(ww);

  const rimGeo = paintGeometryVertexColor(
    track(new THREE.CylinderGeometry(0.22, 0.22, 0.15, 10)),
    rimHex
  );
  rimGeo.rotateZ(Math.PI * 0.5);
  tempGroup.add(new THREE.Mesh(rimGeo, bodyMat));

  const hubGeo = paintGeometryVertexColor(
    track(new THREE.SphereGeometry(0.13, 8, 6)),
    CAR_COLOR_CHROME
  );
  hubGeo.scale(0.45, 1, 1);
  const hub = new THREE.Mesh(hubGeo, bodyMat);
  hub.position.x = side * 0.085;
  tempGroup.add(hub);

  const baked = bakeVintageCarGroup(tempGroup, tmpGeos, regGeo);
  return baked[0].geo;
}

/**
 * Populates `targetGroup` with the 1930s Art Deco sedan / Checker cab body
 * using lightweight vertex-colored `vanBodyLambert`, `vanGlassLambert`, `vanLampBasic`,
 * and `taxiSignLambert` (when `isTaxi`).
 */
export function populateVintageCarBody(
  targetGroup: THREE.Group,
  tmpGeos: THREE.BufferGeometry[],
  mats: MaterialLibrary,
  opts: VintageCarBuildOptions
): void {
  const {
    variantIdx,
    bodyPivotY = 0,
    includeStaticRearDoors = false,
    includeStaticWheels = false,
    includeStaticTailLamps = false,
    lightsOn = true,
  } = opts;
  const { bodyHex, seatHex, isTaxi } = resolveCarColors(variantIdx);
  const opaqueMat = mats.vanBodyLambert;
  const glassMat = mats.vanGlassLambert;
  const lampMat = mats.vanLampBasic;

  const track = <T extends THREE.BufferGeometry>(g: T): T => {
    tmpGeos.push(g);
    return g;
  };
  const addBox = (
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    hex: number,
    rx = 0,
    ry = 0,
    rz = 0,
    mat: THREE.Material = opaqueMat
  ) => {
    const geo = track(new THREE.BoxGeometry(w, h, d));
    if (mat === opaqueMat || mat === lampMat) {
      paintGeometryVertexColor(geo, hex);
    }
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y - bodyPivotY, z);
    if (rx || ry || rz) m.rotation.set(rx, ry, rz);
    targetGroup.add(m);
  };
  const addGlassBox = (
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    rx = 0,
    ry = 0,
    rz = 0
  ) => addBox(w, h, d, x, y, z, 0, rx, ry, rz, glassMat);
  const addCyl = (
    rt: number,
    rb: number,
    h: number,
    segs: number,
    x: number,
    y: number,
    z: number,
    hex: number,
    rx = 0,
    ry = 0,
    rz = 0,
    mat: THREE.Material = opaqueMat
  ) => {
    const geo = track(new THREE.CylinderGeometry(rt, rb, h, segs));
    if (mat === opaqueMat || mat === lampMat) {
      paintGeometryVertexColor(geo, hex);
    }
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y - bodyPivotY, z);
    if (rx || ry || rz) m.rotation.set(rx, ry, rz);
    targetGroup.add(m);
  };
  const addTorus = (
    r: number,
    tube: number,
    rSegs: number,
    tSegs: number,
    x: number,
    y: number,
    z: number,
    hex: number,
    rx = 0,
    ry = 0,
    rz = 0
  ) => {
    const geo = paintGeometryVertexColor(
      track(new THREE.TorusGeometry(r, tube, rSegs, tSegs)),
      hex
    );
    const m = new THREE.Mesh(geo, opaqueMat);
    m.position.set(x, y - bodyPivotY, z);
    if (rx || ry || rz) m.rotation.set(rx, ry, rz);
    targetGroup.add(m);
  };
  const addSphere = (
    r: number,
    wSegs: number,
    hSegs: number,
    x: number,
    y: number,
    z: number,
    hex: number,
    mat: THREE.Material = opaqueMat,
    sx = 1
  ) => {
    const geo = track(new THREE.SphereGeometry(r, wSegs, hSegs));
    if (sx !== 1) geo.scale(sx, 1, 1);
    if (mat === opaqueMat || mat === lampMat) {
      paintGeometryVertexColor(geo, hex);
    }
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y - bodyPivotY, z);
    targetGroup.add(m);
  };

  // Underbody pan + sculpted Art Deco engine hood + rear bustle trunk
  addBox(1.44, 0.05, 2.02, 0, 0.385, -0.28, CAR_COLOR_IRON);
  addBox(1.3, 0.66, 1.36, 0, 0.74, 1.4, bodyHex);
  addBox(1.18, 0.14, 1.3, 0, 1.12, 1.39, bodyHex);
  addBox(0.045, 0.075, 0.32, 0, 1.245, 1.92, CAR_COLOR_CHROME);
  addBox(1.42, 0.66, 0.84, 0, 0.74, -1.7, bodyHex);
  addBox(1.34, 0.16, 0.76, 0, 1.13, -1.66, bodyHex, -0.22, 0, 0);
  for (const side of [-1, 1] as const) {
    addBox(0.05, 0.04, 0.72, side * 0.655, 0.9, 1.42, CAR_COLOR_CHROME);
    addBox(0.05, 0.04, 0.72, side * 0.655, 0.8, 1.42, CAR_COLOR_CHROME);
  }

  // Hollow cabin shell (front doors fixed; rear doors either baked inline or mounted on animated pivots)
  addBox(1.34, 0.72, 0.09, 0, 0.8, 0.66, bodyHex);
  addBox(1.34, 0.72, 0.09, 0, 0.8, -1.22, bodyHex);
  for (const side of [-1, 1] as const) {
    addBox(0.06, 0.72, 0.82, side * 0.7, 0.8, 0.19, bodyHex);
    addBox(0.022, 0.6, 0.74, side * 0.648, 0.8, 0.19, seatHex);
    if (includeStaticRearDoors) {
      addBox(0.06, 0.72, 0.86, side * 0.7, 0.8, -0.71, bodyHex);
      addBox(0.022, 0.6, 0.78, side * 0.648, 0.8, -0.71, seatHex);
      addBox(0.036, 0.04, 1.76, side * 0.732, 1.09, -0.28, CAR_COLOR_CHROME);
      addBox(0.035, 0.032, 0.15, side * 0.762, 1.01, -0.44, CAR_COLOR_CHROME);
      addGlassBox(0.018, 0.46, 0.72, side * 0.7, 1.42, -0.68);
    } else {
      addBox(0.036, 0.04, 0.84, side * 0.732, 1.09, 0.19, CAR_COLOR_CHROME);
    }
    addBox(0.035, 0.032, 0.15, side * 0.762, 1.01, -0.09, CAR_COLOR_CHROME);
    addBox(0.055, 0.035, 1.48, side * 0.968, 0.34, 0.0, CAR_COLOR_CHROME);
  }

  // Upper greenhouse: A/B/C pillars, roof rails, crowned roof, headliner, dome lamp & glass
  for (const side of [-1, 1] as const) {
    addBox(0.036, 0.56, 0.065, side * 0.7, 1.43, 0.55, bodyHex, -0.3, 0, 0);
    addBox(0.036, 0.5, 0.085, side * 0.7, 1.43, -0.24, bodyHex);
    addBox(0.036, 0.55, 0.13, side * 0.7, 1.43, -1.14, bodyHex, 0.24, 0, 0);
    addBox(0.08, 0.08, 1.56, side * 0.695, 1.695, -0.3, bodyHex);
    addGlassBox(0.018, 0.46, 0.66, side * 0.7, 1.42, 0.16);
  }
  addBox(1.52, 0.06, 1.62, 0, 1.745, -0.3, bodyHex);
  addBox(1.26, 0.06, 1.34, 0, 1.795, -0.3, bodyHex);
  addBox(1.24, 0.022, 1.44, 0, 1.675, -0.3, CAR_COLOR_CARPET);
  addCyl(
    0.06,
    0.06,
    0.024,
    8,
    0,
    1.652,
    -0.3,
    lightsOn ? CAR_COLOR_DASH_GLOW : CAR_COLOR_DEAD_LENS,
    0,
    0,
    0,
    lightsOn ? lampMat : opaqueMat
  );
  addGlassBox(1.28, 0.48, 0.018, 0, 1.43, 0.55, -0.3, 0, 0);
  addBox(0.034, 0.5, 0.036, 0, 1.43, 0.55, CAR_COLOR_CHROME, -0.3, 0, 0);
  addGlassBox(1.24, 0.45, 0.018, 0, 1.43, -1.14, 0.24, 0, 0);

  // Detailed 1930s Cabin Interior: carpet, tunnel, walnut dashboard, glowing gauges, steering wheel, seats
  addBox(1.3, 0.028, 1.84, 0, 0.435, -0.28, CAR_COLOR_CARPET);
  addBox(0.22, 0.11, 1.7, 0, 0.49, -0.28, CAR_COLOR_CARPET);
  addBox(1.24, 0.24, 0.22, 0, 1.07, 0.49, CAR_COLOR_MAHOGANY);
  addBox(1.2, 0.032, 0.04, 0, 1.08, 0.376, CAR_COLOR_CHROME);
  for (const gx of [0.36, 0.21, -0.02]) {
    addCyl(
      0.046,
      0.046,
      0.032,
      8,
      gx,
      1.09,
      0.358,
      lightsOn ? CAR_COLOR_DASH_GLOW : CAR_COLOR_IRON,
      Math.PI * 0.5,
      0,
      0,
      lightsOn ? lampMat : opaqueMat
    );
  }
  addCyl(0.024, 0.026, 0.48, 6, 0.36, 0.97, 0.4, CAR_COLOR_CHROME, -0.74, 0, 0);
  addTorus(0.18, 0.02, 5, 12, 0.36, 1.16, 0.19, CAR_COLOR_MAHOGANY, Math.PI * 0.5 - 0.74, 0, 0);
  addBox(0.32, 0.022, 0.022, 0.36, 1.16, 0.19, CAR_COLOR_CHROME, -0.74, 0, 0);

  // Front & rear plush bench seats + passenger grab rail + rear armrests + parcel shelf
  addBox(1.14, 0.16, 0.36, 0, 0.54, -0.04, CAR_COLOR_MAHOGANY);
  addBox(1.24, 0.19, 0.45, 0, 0.69, -0.03, seatHex);
  addBox(1.2, 0.46, 0.12, 0, 0.97, -0.22, seatHex, -0.14, 0, 0);
  addCyl(0.015, 0.015, 0.92, 6, 0, 1.09, -0.31, CAR_COLOR_CHROME, 0, 0, Math.PI * 0.5);

  addBox(1.14, 0.16, 0.36, 0, 0.54, -0.84, CAR_COLOR_MAHOGANY);
  addBox(1.24, 0.21, 0.48, 0, 0.7, -0.84, seatHex);
  addBox(1.2, 0.52, 0.13, 0, 1.02, -1.07, seatHex, -0.15, 0, 0);
  for (const side of [-1, 1] as const) {
    addBox(0.1, 0.09, 0.38, side * 0.57, 0.87, -0.82, seatHex);
  }
  addBox(1.24, 0.04, 0.18, 0, 1.17, -1.11, CAR_COLOR_CARPET);

  // Sweeping wheel-arch fenders & running boards
  const fenderShape = new THREE.Shape();
  fenderShape.moveTo(2.08, 0.34);
  fenderShape.lineTo(1.88, 0.26);
  fenderShape.absarc(1.42, 0.37, 0.45, -0.16, Math.PI + 0.14, false);
  fenderShape.lineTo(0.86, 0.25);
  fenderShape.lineTo(-0.84, 0.25);
  fenderShape.absarc(-1.38, 0.37, 0.45, -0.14, Math.PI + 0.16, false);
  fenderShape.lineTo(-1.86, 0.26);
  fenderShape.lineTo(-2.08, 0.33);
  fenderShape.lineTo(-2.06, 0.5);
  fenderShape.bezierCurveTo(-1.84, 1.14, -0.92, 1.14, -0.74, 0.38);
  fenderShape.lineTo(0.76, 0.38);
  fenderShape.bezierCurveTo(0.94, 1.14, 1.86, 1.14, 2.08, 0.48);
  fenderShape.closePath();
  const fenderGeo = paintGeometryVertexColor(
    track(
      new THREE.ExtrudeGeometry(fenderShape, {
        depth: 0.2,
        bevelEnabled: true,
        bevelThickness: 0.02,
        bevelSize: 0.02,
        bevelSegments: 1,
        curveSegments: 10,
      })
    ),
    bodyHex
  );
  fenderGeo.translate(0, 0, -0.1);
  fenderGeo.rotateY(-Math.PI / 2);
  for (const side of [-1, 1] as const) {
    const fm = new THREE.Mesh(fenderGeo, opaqueMat);
    fm.position.set(side * 0.86, -bodyPivotY, 0);
    targetGroup.add(fm);
  }

  // Fluted chrome radiator grille + bumpers + overriders
  addBox(0.72, 0.7, 0.12, 0, 0.77, 2.13, CAR_COLOR_CHROME);
  for (const gx of [-0.26, -0.13, 0, 0.13, 0.26]) {
    addBox(0.04, 0.72, 0.05, gx, 0.78, 2.195, CAR_COLOR_CHROME);
  }
  for (const bz of [2.3, -2.29]) {
    addBox(1.98, 0.13, 0.1, 0, 0.36, bz, CAR_COLOR_CHROME);
    for (const ox of [-0.46, 0.46]) {
      addBox(0.07, 0.24, 0.14, ox, 0.38, bz, CAR_COLOR_CHROME);
    }
  }

  // Bullet chrome headlamps + lenses (+ static tail lamps when included)
  for (const side of [-1, 1] as const) {
    addCyl(0.12, 0.06, 0.24, 10, side * 0.66, 0.87, 1.98, CAR_COLOR_CHROME, Math.PI * 0.5, 0, 0);
    addSphere(
      0.11,
      8,
      6,
      side * 0.66,
      0.87,
      2.08,
      lightsOn ? CAR_COLOR_HEADLAMP : CAR_COLOR_DEAD_LENS,
      lightsOn ? lampMat : opaqueMat
    );
    if (includeStaticTailLamps) {
      addCyl(
        0.06,
        0.06,
        0.09,
        8,
        side * 0.68,
        0.74,
        -2.14,
        lightsOn ? CAR_COLOR_TAIL_LAMP : CAR_COLOR_IRON,
        Math.PI * 0.5,
        0,
        0,
        lightsOn ? lampMat : opaqueMat
      );
    }
  }

  // Rear Continental spare wheel
  addTorus(0.25, 0.085, 7, 14, 0, 0.81, -2.17, CAR_COLOR_TIRE, -0.18, 0, 0);
  addCyl(0.23, 0.23, 0.14, 10, 0, 0.81, -2.18, bodyHex, Math.PI * 0.5 - 0.18, 0, 0);

  // Illuminated TAXI roof crest (lightweight Lambert with emissive texture, no bump/PBR)
  if (isTaxi) {
    if (lightsOn) {
      addBox(0.56, 0.18, 0.24, 0, 1.88, 0.2, 0, 0, 0, 0, mats.taxiSignLambert);
    } else {
      addBox(0.56, 0.18, 0.24, 0, 1.88, 0.2, CAR_PAINT_HEXES[0]);
    }
  }

  // Optional baked static whitewall wheels (for parked hotel/brownstone cars -> merged straight into the 1 opaque mesh!)
  if (includeStaticWheels) {
    const wheelCoords: ReadonlyArray<[number, number]> = [
      [-0.86, 1.42],
      [0.86, 1.42],
      [-0.86, -1.38],
      [0.86, -1.38],
    ];
    for (const [wx, wz] of wheelCoords) {
      const side = Math.sign(wx);
      addTorus(0.275, 0.095, 8, 14, wx, 0.37, wz, CAR_COLOR_TIRE, 0, Math.PI * 0.5, 0);
      addTorus(0.235, 0.026, 5, 14, wx + side * 0.055, 0.37, wz, CAR_COLOR_WHITEWALL, 0, Math.PI * 0.5, 0);
      addCyl(0.22, 0.22, 0.15, 10, wx, 0.37, wz, bodyHex, 0, 0, Math.PI * 0.5);
      addSphere(0.13, 8, 6, wx + side * 0.085, 0.37, wz, CAR_COLOR_CHROME, opaqueMat, 0.45);
    }
  }
}

/**
 * Populates one hinged rear passenger door relative to its hinge at `(side * 0.70, 0, -0.26)`.
 */
export function populateVintageCarRearDoor(
  targetGroup: THREE.Group,
  tmpGeos: THREE.BufferGeometry[],
  mats: MaterialLibrary,
  variantIdx: number,
  side: -1 | 1,
  bodyPivotY: number
): void {
  const { bodyHex, seatHex } = resolveCarColors(variantIdx);
  const opaqueMat = mats.vanBodyLambert;
  const glassMat = mats.vanGlassLambert;
  const addBox = (
    w: number,
    h: number,
    d: number,
    lx: number,
    yWorld: number,
    lz: number,
    hex: number,
    mat: THREE.Material = opaqueMat
  ) => {
    const geo = new THREE.BoxGeometry(w, h, d);
    if (mat === opaqueMat) {
      paintGeometryVertexColor(geo, hex);
    }
    tmpGeos.push(geo);
    const m = new THREE.Mesh(geo, mat);
    m.position.set(lx, yWorld - bodyPivotY, lz);
    targetGroup.add(m);
  };
  // Door spans z ∈ [-0.90..0.0] in hinge-local coords (world z ∈ [-1.16..-0.26])
  addBox(0.06, 0.72, 0.86, 0, 0.8, -0.45, bodyHex);
  addBox(0.022, 0.6, 0.78, -side * 0.052, 0.8, -0.45, seatHex);
  addBox(0.036, 0.04, 0.84, side * 0.032, 1.09, -0.45, CAR_COLOR_CHROME);
  addBox(0.035, 0.032, 0.15, side * 0.062, 1.01, -0.18, CAR_COLOR_CHROME);
  // Transparent rear door glass window
  addBox(0.018, 0.46, 0.72, 0, 1.42, -0.44, 0, glassMat);
}
