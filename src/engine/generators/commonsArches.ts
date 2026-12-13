import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CollisionBox } from '../../types/world';
import { MaterialLibrary } from '../materials';
import {
  OccluderTemplate,
  StaticShadowCaster,
  UNIT_BOX_OCCLUDER,
  createClosedPrismOccluderTemplate,
  createTriangularPrismOccluderTemplate,
} from '../shadowVolumes';

type ArchMaterialBucket =
  | 'limestone'
  | 'marble'
  | 'terracotta'
  | 'brass'
  | 'copper'
  | 'iron'
  | 'glassLit'
  | 'stoneDark'
  | 'water'
  | 'jet';

const _mat4 = new THREE.Matrix4();
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _euler = new THREE.Euler();
const _scale = new THREE.Vector3();

function applyBoxWorldUVs(
  geo: THREE.BoxGeometry,
  w: number,
  h: number,
  d: number,
  refU: number,
  refV = refU
): THREE.BoxGeometry {
  const uv = geo.attributes.uv;
  const norm = geo.attributes.normal;
  for (let i = 0; i < uv.count; i++) {
    const nx = Math.abs(norm.getX(i));
    const ny = Math.abs(norm.getY(i));
    let u = uv.getX(i);
    let v = uv.getY(i);
    if (nx > 0.5) {
      u *= d / refU;
      v *= h / refV;
    } else if (ny > 0.5) {
      u *= w / refU;
      v *= d / refV;
    } else {
      u *= w / refU;
      v *= h / refV;
    }
    uv.setXY(i, u, v);
  }
  uv.needsUpdate = true;
  return geo;
}

function scaleGeometryUVs(geo: THREE.BufferGeometry, scaleU: number, scaleV = scaleU): void {
  const uv = geo.attributes.uv;
  if (!uv) return;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) * scaleU, uv.getY(i) * scaleV);
  }
  uv.needsUpdate = true;
}

class ArchGeometryBuilder {
  private buckets: Record<ArchMaterialBucket, THREE.BufferGeometry[]> = {
    limestone: [],
    marble: [],
    terracotta: [],
    brass: [],
    copper: [],
    iron: [],
    glassLit: [],
    stoneDark: [],
    water: [],
    jet: [],
  };

  public add(
    bucket: ArchMaterialBucket,
    geo: THREE.BufferGeometry,
    x = 0,
    y = 0,
    z = 0,
    rx = 0,
    ry = 0,
    rz = 0,
    sx = 1,
    sy = 1,
    sz = 1,
    disposeSource = true
  ): void {
    const nonIdx = geo.index ? geo.toNonIndexed() : geo.clone();
    if (disposeSource) geo.dispose();

    if (!nonIdx.attributes.normal) {
      nonIdx.computeVertexNormals();
    }
    if (!nonIdx.attributes.uv) {
      const count = nonIdx.attributes.position.count;
      nonIdx.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }
    for (const attrName of Object.keys(nonIdx.attributes)) {
      if (attrName !== 'position' && attrName !== 'normal' && attrName !== 'uv') {
        nonIdx.deleteAttribute(attrName);
      }
    }

    _pos.set(x, y, z);
    _euler.set(rx, ry, rz, 'YXZ');
    _quat.setFromEuler(_euler);
    _scale.set(sx, sy, sz);
    _mat4.compose(_pos, _quat, _scale);
    nonIdx.applyMatrix4(_mat4);

    this.buckets[bucket].push(nonIdx);
  }

  public addBox(
    bucket: ArchMaterialBucket,
    w: number,
    h: number,
    d: number,
    x = 0,
    y = 0,
    z = 0,
    rx = 0,
    ry = 0,
    rz = 0,
    uvRef = 10
  ): void {
    const box = applyBoxWorldUVs(new THREE.BoxGeometry(w, h, d), w, h, d, uvRef);
    this.add(bucket, box, x, y, z, rx, ry, rz, 1, 1, 1, true);
  }

  public finalize(regGeo: <T extends THREE.BufferGeometry>(g: T) => T): MergedBucketMeshes {
    const result: MergedBucketMeshes = {};
    (Object.keys(this.buckets) as ArchMaterialBucket[]).forEach((bucket) => {
      const list = this.buckets[bucket];
      if (list.length === 0) return;
      const merged = mergeGeometries(list, false);
      for (let i = 0; i < list.length; i++) {
        list[i].dispose();
      }
      list.length = 0;
      if (merged) {
        merged.computeBoundingSphere();
        result[bucket] = regGeo(merged);
      }
    });
    return result;
  }
}

type MergedBucketMeshes = Partial<Record<ArchMaterialBucket, THREE.BufferGeometry>>;

function createArchSpandrelGeometry(
  outerW: number,
  topH: number,
  springY: number,
  archR: number,
  depth: number,
  bevel = 0.025
): THREE.BufferGeometry {
  const halfW = outerW * 0.5;
  const shape = new THREE.Shape();
  shape.moveTo(-halfW, springY);
  shape.lineTo(-archR, springY);
  shape.absarc(0, springY, archR, Math.PI, 0, true);
  shape.lineTo(halfW, springY);
  shape.lineTo(halfW, topH);
  shape.lineTo(-halfW, topH);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel * 0.85,
    bevelSegments: 2,
    curveSegments: 24,
  });
  geo.translate(0, 0, -depth * 0.5);
  scaleGeometryUVs(geo, 0.1);
  return geo;
}

function createArchivoltGeometry(
  innerR: number,
  outerR: number,
  depth: number,
  bevel = 0.024
): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(innerR, 0);
  shape.lineTo(outerR, 0);
  shape.absarc(0, 0, outerR, 0, Math.PI, false);
  shape.lineTo(-innerR, 0);
  shape.absarc(0, 0, innerR, Math.PI, 0, true);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel * 0.8,
    bevelSegments: 2,
    curveSegments: 26,
  });
  geo.translate(0, 0, -depth * 0.5);
  scaleGeometryUVs(geo, 0.14);
  return geo;
}

function createKeystoneGeometry(
  topW: number,
  botW: number,
  h: number,
  depth: number
): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-botW * 0.5, -h * 0.5);
  shape.lineTo(botW * 0.5, -h * 0.5);
  shape.lineTo(topW * 0.5, h * 0.5);
  shape.lineTo(-topW * 0.5, h * 0.5);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.03,
    bevelSize: 0.025,
    bevelSegments: 2,
  });
  geo.translate(0, 0, -depth * 0.5);
  scaleGeometryUVs(geo, 0.25);
  return geo;
}

function createFlutedColumnShaftGeometry(
  radius: number,
  height: number,
  flutes = 20
): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  const fluteDepth = radius * 0.1;
  const arrisRatio = 0.16;
  const stepAng = (Math.PI * 2) / flutes;

  for (let i = 0; i < flutes; i++) {
    const a0 = i * stepAng;
    const a1 = a0 + stepAng * arrisRatio;
    const aMid = a0 + stepAng * (0.5 + arrisRatio * 0.5);
    const a2 = (i + 1) * stepAng;

    const x0 = Math.cos(a0) * radius;
    const y0 = Math.sin(a0) * radius;
    if (i === 0) shape.moveTo(x0, y0);
    else shape.lineTo(x0, y0);

    shape.lineTo(Math.cos(a1) * radius, Math.sin(a1) * radius);
    shape.quadraticCurveTo(
      Math.cos(aMid) * (radius - fluteDepth * 1.45),
      Math.sin(aMid) * (radius - fluteDepth * 1.45),
      Math.cos(a2) * radius,
      Math.sin(a2) * radius
    );
  }
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: height,
    bevelEnabled: false,
    curveSegments: 3,
    steps: 1,
  });
  // Rotate so extrusion along +Z stands upright along +Y from 0..height, with slight entasis taper
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const py = pos.getY(i);
    const t = THREE.MathUtils.clamp(py / height, 0, 1);
    // Classical Greek entasis: slight swell at 1/3 height, tapering to 0.86 at neck
    const taper = 1.0 - 0.14 * Math.pow(t, 1.35) + 0.025 * Math.sin(t * Math.PI);
    pos.setX(i, pos.getX(i) * taper);
    pos.setZ(i, pos.getZ(i) * taper);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  scaleGeometryUVs(geo, 0.22);
  return geo;
}

function createGreekPedimentTympanumGeometry(
  spanW: number,
  apexH: number,
  depth: number
): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-spanW * 0.5, 0);
  shape.lineTo(spanW * 0.5, 0);
  shape.lineTo(0, apexH);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.03,
    bevelSize: 0.02,
    bevelSegments: 1,
  });
  geo.translate(0, 0, -depth * 0.5);
  scaleGeometryUVs(geo, 0.12);
  return geo;
}

function createCorbelScrollGeometry(
  projD: number,
  height: number,
  width: number
): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.lineTo(projD * 0.34, 0);
  shape.bezierCurveTo(
    projD * 0.42,
    height * 0.35,
    projD * 0.96,
    height * 0.36,
    projD,
    height * 0.78
  );
  shape.lineTo(projD, height);
  shape.lineTo(0, height);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: width,
    bevelEnabled: true,
    bevelThickness: 0.015,
    bevelSize: 0.012,
    bevelSegments: 2,
    curveSegments: 10,
  });
  geo.translate(0, 0, -width * 0.5);
  geo.rotateY(-Math.PI / 2);
  scaleGeometryUVs(geo, 0.4);
  return geo;
}

function buildGreekArchMeshes(
  regGeo: <T extends THREE.BufferGeometry>(g: T) => T
): MergedBucketMeshes {
  const b = new ArchGeometryBuilder();

  // 1. Stepped Greek Stylobate Wings (left & right of 4.4m clear archway)
  for (const side of [-1, 1] as const) {
    const wx = side * 3.85;
    b.addBox('limestone', 3.9, 0.16, 2.55, wx, 0.08, 0);
    b.addBox('limestone', 3.7, 0.16, 2.38, wx, 0.24, 0);
    b.addBox('marble', 3.5, 0.16, 2.22, wx, 0.4, 0);

    // Solid inner limestone ashlar pier & molded impost capital (arch springs at y = 3.45)
    b.addBox('limestone', 2.65, 2.95, 1.12, wx, 0.48 + 1.475, 0);
    b.addBox('marble', 2.86, 0.22, 1.32, wx, 3.46, 0);
    // Upper pier wall carrying architrave above springline
    b.addBox('limestone', 2.68, 2.38, 1.24, wx, 3.57 + 1.19, 0);

    // Outer classical urn pedestal & turned verdigris copper urn at ground level
    const urnX = side * 5.6;
    b.addBox('marble', 0.88, 0.82, 0.88, urnX, 0.41, 0);
    b.addBox('limestone', 0.96, 0.12, 0.96, urnX, 0.88, 0);
    const urnPts = [
      new THREE.Vector2(0.0, 0.0),
      new THREE.Vector2(0.24, 0.0),
      new THREE.Vector2(0.14, 0.16),
      new THREE.Vector2(0.11, 0.3),
      new THREE.Vector2(0.32, 0.56),
      new THREE.Vector2(0.34, 0.72),
      new THREE.Vector2(0.24, 0.86),
      new THREE.Vector2(0.3, 0.94),
      new THREE.Vector2(0.22, 0.94),
    ];
    b.add('copper', new THREE.LatheGeometry(urnPts, 14), urnX, 0.94, 0);
  }

  // 2. Eight Fluted Ionic-Doric Hybrid Columns (4 forward z=+0.74, 4 rear z=-0.74)
  const atticBasePts = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.46, 0.0),
    new THREE.Vector2(0.46, 0.08),
    new THREE.Vector2(0.42, 0.14),
    new THREE.Vector2(0.35, 0.2),
    new THREE.Vector2(0.4, 0.26),
    new THREE.Vector2(0.35, 0.32),
  ];
  const echinusPts = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.32, 0.0),
    new THREE.Vector2(0.34, 0.05),
    new THREE.Vector2(0.42, 0.14),
    new THREE.Vector2(0.44, 0.2),
    new THREE.Vector2(0.0, 0.2),
  ];
  const shaftTemplate = createFlutedColumnShaftGeometry(0.35, 4.78, 20);
  const atticTemplate = new THREE.LatheGeometry(atticBasePts, 16);
  const echinusTemplate = new THREE.LatheGeometry(echinusPts, 16);
  const brassCollarTemplate = new THREE.CylinderGeometry(0.33, 0.33, 0.07, 16);
  const voluteRingTemplate = new THREE.TorusGeometry(0.135, 0.055, 8, 16);
  const voluteTubeTemplate = new THREE.CylinderGeometry(0.135, 0.135, 0.42, 12);
  voluteTubeTemplate.rotateX(Math.PI / 2);

  const colXs = [-4.9, -2.72, 2.72, 4.9];
  const colZs = [-0.74, 0.74];
  for (let xi = 0; xi < colXs.length; xi++) {
    for (let zi = 0; zi < colZs.length; zi++) {
      const cx = colXs[xi];
      const cz = colZs[zi];
      b.addBox('marble', 0.96, 0.14, 0.96, cx, 0.55, cz);
      b.add('marble', atticTemplate, cx, 0.62, cz, 0, 0, 0, 1, 1, 1, false);
      b.add('limestone', shaftTemplate, cx, 0.94, cz, 0, 0, 0, 1, 1, 1, false);
      b.add('brass', brassCollarTemplate, cx, 5.7, cz, 0, 0, 0, 1, 1, 1, false);
      b.add('marble', echinusTemplate, cx, 5.72, cz, 0, 0, 0, 1, 1, 1, false);
      b.addBox('marble', 0.92, 0.12, 0.92, cx, 5.96, cz);

      // Twin Ionic Volute Scrolls flanking left & right of capital
      for (const vSide of [-1, 1] as const) {
        const vx = cx + vSide * 0.42;
        b.add('marble', voluteTubeTemplate, vx, 5.83, cz, 0, 0, 0, 1, 1, 1, false);
        b.add('marble', voluteRingTemplate, vx, 5.83, cz + 0.22, 0, 0, 0, 1, 1, 1, false);
        b.add('marble', voluteRingTemplate, vx, 5.83, cz - 0.22, 0, 0, 0, 1, 1, 1, false);
        b.add('brass', new THREE.SphereGeometry(0.055, 8, 6), vx, 5.83, cz + 0.26);
        b.add('brass', new THREE.SphereGeometry(0.055, 8, 6), vx, 5.83, cz - 0.26);
      }
    }
  }
  shaftTemplate.dispose();
  atticTemplate.dispose();
  echinusTemplate.dispose();
  brassCollarTemplate.dispose();
  voluteRingTemplate.dispose();
  voluteTubeTemplate.dispose();

  // 3. Central Semicircular Coffered Arch Span (span = 4.4m, r = 2.2m, springY = 3.45, crown = 5.65)
  b.add('limestone', createArchSpandrelGeometry(5.16, 6.02, 3.45, 2.2, 1.38, 0.025), 0, 0, 0);

  // Projecting front & rear molded archivolts
  const archivoltGeo = createArchivoltGeometry(2.16, 2.55, 0.18, 0.025);
  b.add('marble', archivoltGeo, 0, 3.45, 0.72, 0, 0, 0, 1, 1, 1, false);
  b.add('marble', archivoltGeo, 0, 3.45, -0.72, 0, 0, 0, 1, 1, 1, true);

  // Coffered brass arch-soffit ribs inside the vault
  for (let s = 1; s <= 7; s++) {
    const ang = (s / 8) * Math.PI;
    const rx = Math.cos(ang) * 2.18;
    const ry = 3.45 + Math.sin(ang) * 2.18;
    b.addBox('brass', 0.12, 0.06, 1.36, rx, ry, 0, 0, 0, ang - Math.PI / 2);
  }

  // Prominent stepped Greek Keystone + gilded anthemion rosette
  const keyGeo = createKeystoneGeometry(0.76, 0.48, 0.76, 1.66);
  b.add('marble', keyGeo, 0, 5.78, 0);
  b.add('brass', new THREE.CylinderGeometry(0.18, 0.18, 0.08, 12), 0, 5.8, 0.85, Math.PI / 2, 0, 0);
  b.add('brass', new THREE.CylinderGeometry(0.18, 0.18, 0.08, 12), 0, 5.8, -0.85, Math.PI / 2, 0, 0);

  // 4. Classical Greek Entablature (Architrave + Triglyph/Metope Frieze + Dentil Cornice)
  b.addBox('marble', 11.4, 0.2, 2.34, 0, 6.12, 0);
  b.addBox('limestone', 11.6, 0.24, 2.42, 0, 6.34, 0);

  // Frieze backing & alternating Triglyphs + Metopes with brass paterae
  b.addBox('limestone', 11.3, 0.56, 2.22, 0, 6.74, 0);
  for (let i = -5; i <= 5; i++) {
    const tx = i * 1.06;
    for (const tz of [-1.14, 1.14]) {
      b.addBox('marble', 0.34, 0.54, 0.1, tx, 6.74, tz);
      // Vertical triglyph grooves (2 brass-shadowed flutes)
      b.addBox('limestone', 0.05, 0.44, 0.12, tx - 0.07, 6.74, tz);
      b.addBox('limestone', 0.05, 0.44, 0.12, tx + 0.07, 6.74, tz);
    }
    if (i < 5) {
      const mx = tx + 0.53;
      for (const mz of [-1.11, 1.11]) {
        b.addBox('copper', 0.62, 0.44, 0.04, mx, 6.74, mz);
        b.add('brass', new THREE.CylinderGeometry(0.15, 0.15, 0.07, 12), mx, 6.74, mz + Math.sign(mz) * 0.02, Math.PI / 2, 0, 0);
      }
    }
  }

  // Dentil course + projecting Geison cornice
  for (let i = -9; i <= 9; i++) {
    const dx = i * 0.58;
    b.addBox('marble', 0.24, 0.14, 2.52, dx, 7.09, 0);
  }
  b.addBox('marble', 12.2, 0.24, 2.74, 0, 7.28, 0);

  // 5. Crowning Triangular Greek Pediment (y = 7.40 to 9.35)
  b.add('limestone', createGreekPedimentTympanumGeometry(11.3, 1.72, 2.02), 0, 7.4, 0);

  // Projecting raking cornices on left & right slopes
  const slopeHalfW = 5.95;
  const slopeApexH = 1.92;
  const slopeLen = Math.hypot(slopeHalfW, slopeApexH) + 0.22;
  const slopeAng = Math.atan2(slopeApexH, slopeHalfW);
  for (const side of [-1, 1] as const) {
    b.addBox(
      'marble',
      slopeLen,
      0.24,
      2.72,
      side * (slopeHalfW * 0.5),
      7.4 + slopeApexH * 0.5 + 0.11,
      0,
      0,
      0,
      -side * slopeAng
    );
  }

  // Central Gilded Wreath & Sunburst Rosette in Tympanum (front & back)
  for (const tz of [-1.06, 1.06]) {
    b.add('brass', new THREE.TorusGeometry(0.46, 0.07, 8, 20), 0, 8.05, tz);
    b.add('brass', new THREE.CylinderGeometry(0.24, 0.24, 0.08, 12), 0, 8.05, tz, Math.PI / 2, 0, 0);
  }

  // Three Acroteria Finials (apex + left/right eaves)
  b.addBox('marble', 0.72, 0.26, 0.72, 0, 9.48, 0);
  b.add('copper', new THREE.CylinderGeometry(0.22, 0.32, 0.42, 8), 0, 9.82, 0);
  b.add('brass', new THREE.OctahedronGeometry(0.24, 0), 0, 10.18, 0);
  for (const side of [-1, 1] as const) {
    b.addBox('marble', 0.46, 0.2, 0.46, side * 5.85, 7.52, 0);
    b.add('copper', new THREE.ConeGeometry(0.22, 0.56, 8), side * 5.85, 7.9, 0);
  }

  // 6. Suspended Classical Bronze & Frosted-Glass Arch Lantern (at crown soffit y = 5.05)
  b.add('iron', new THREE.CylinderGeometry(0.03, 0.03, 0.72, 6), 0, 5.34, 0);
  b.add('brass', new THREE.CylinderGeometry(0.26, 0.18, 0.14, 8), 0, 4.98, 0);
  b.add('glassLit', new THREE.CylinderGeometry(0.2, 0.16, 0.34, 8), 0, 4.76, 0);
  b.add('copper', new THREE.ConeGeometry(0.28, 0.22, 8), 0, 5.08, 0);

  return b.finalize(regGeo);
}

function buildItalianateArchMeshes(
  regGeo: <T extends THREE.BufferGeometry>(g: T) => T
): MergedBucketMeshes {
  const b = new ArchGeometryBuilder();

  // Dimensions along local X: total span = 13.8m (-6.9..+6.9), depth = 2.4m
  // Central Arch: x = 0, r = 2.10m, springY = 3.55m, crown = 5.65m
  // Inner Piers: x = ±2.85 (width = 1.5m)
  // Flanking Side Arches: x = ±4.65, r = 1.05m, springY = 3.10m, crown = 4.15m
  // Outer Piers: x = ±6.30 (width = 1.2m)

  const innerPierXs = [-2.85, 2.85];
  const outerPierXs = [-6.3, 6.3];

  // 1. Molded Plinths & Rusticated Ashlar Piers (alternating terracotta & chamfered limestone courses)
  const buildRusticatedPier = (px: number, pw: number, pd: number, springH: number) => {
    b.addBox('limestone', pw + 0.28, 0.24, pd + 0.28, px, 0.12, 0);
    b.addBox('marble', pw + 0.16, 0.2, pd + 0.16, px, 0.34, 0);

    const courseCount = 6;
    const courseStart = 0.44;
    const courseH = (springH - courseStart - 0.16) / courseCount;
    for (let c = 0; c < courseCount; c++) {
      const cy = courseStart + (c + 0.5) * courseH;
      const isRusticatedBand = c % 2 === 0;
      const mat: ArchMaterialBucket = isRusticatedBand ? 'limestone' : 'terracotta';
      const outset = isRusticatedBand ? 0.08 : 0.0;
      b.addBox(mat, pw + outset, courseH - 0.025, pd + outset, px, cy, 0);
    }
    // Molded Impost Cornice at arch springline
    b.addBox('marble', pw + 0.28, 0.2, pd + 0.28, px, springH, 0);
    // Upper spandrel pier masonry up to cornice y = 6.18
    const upperH = 6.18 - (springH + 0.1);
    b.addBox('terracotta', pw, upperH, pd, px, springH + 0.1 + upperH * 0.5, 0);
  };

  for (const px of innerPierXs) {
    buildRusticatedPier(px, 1.5, 1.48, 3.55);
  }
  for (const px of outerPierXs) {
    buildRusticatedPier(px, 1.2, 1.42, 3.1);
  }

  // 2. Coupled Florentine Marble Colonnettes on pedestals flanking the piers
  const colShaftGeo = new THREE.CylinderGeometry(0.145, 0.165, 2.28, 12);
  const colCapGeo = new THREE.CylinderGeometry(0.23, 0.15, 0.24, 10);
  const colBaseGeo = new THREE.CylinderGeometry(0.21, 0.23, 0.16, 12);
  const colonnetteSpecs: Array<{ x: number; pedH: number }> = [
    { x: -2.42, pedH: 0.92 },
    { x: -3.28, pedH: 0.92 },
    { x: 2.42, pedH: 0.92 },
    { x: 3.28, pedH: 0.92 },
    { x: -5.9, pedH: 0.72 },
    { x: 5.9, pedH: 0.72 },
  ];
  for (const spec of colonnetteSpecs) {
    for (const cz of [-0.84, 0.84]) {
      b.addBox('limestone', 0.44, spec.pedH, 0.44, spec.x, spec.pedH * 0.5, cz);
      b.add('marble', colBaseGeo, spec.x, spec.pedH + 0.08, cz, 0, 0, 0, 1, 1, 1, false);
      const shaftTop = spec.x < -5.5 || spec.x > 5.5 ? 2.86 : 3.34;
      const shaftH = shaftTop - (spec.pedH + 0.16);
      b.add(
        'marble',
        colShaftGeo,
        spec.x,
        spec.pedH + 0.16 + shaftH * 0.5,
        cz,
        0,
        0,
        0,
        1,
        shaftH / 2.28,
        1,
        false
      );
      b.add('brass', colCapGeo, spec.x, shaftTop + 0.12, cz, 0, 0, 0, 1, 1, 1, false);
    }
  }
  colShaftGeo.dispose();
  colCapGeo.dispose();
  colBaseGeo.dispose();

  // 3. Central Grand Arch + Two Flanking Side Arches (Palladian Triple-Arch Arcade)
  // Central spandrel & archivolt
  b.add('terracotta', createArchSpandrelGeometry(4.36, 6.18, 3.55, 2.1, 1.38, 0.025), 0, 0, 0);
  const mainArchivolt = createArchivoltGeometry(2.06, 2.42, 0.16, 0.024);
  b.add('marble', mainArchivolt, 0, 3.55, 0.72, 0, 0, 0, 1, 1, 1, false);
  b.add('marble', mainArchivolt, 0, 3.55, -0.72, 0, 0, 0, 1, 1, 1, true);
  b.add('marble', createKeystoneGeometry(0.68, 0.44, 0.72, 1.68), 0, 5.74, 0);
  b.addBox('brass', 0.22, 0.36, 1.72, 0, 5.74, 0);

  // Coffered brass arch-soffit ribs in central vault
  for (let s = 1; s <= 5; s++) {
    const ang = (s / 6) * Math.PI;
    b.addBox(
      'brass',
      0.1,
      0.06,
      1.34,
      Math.cos(ang) * 2.08,
      3.55 + Math.sin(ang) * 2.08,
      0,
      0,
      0,
      ang - Math.PI / 2
    );
  }

  // Side arches
  const sideArchivolt = createArchivoltGeometry(1.02, 1.28, 0.14, 0.02);
  for (const side of [-1, 1] as const) {
    const sx = side * 4.65;
    b.add('terracotta', createArchSpandrelGeometry(2.26, 6.18, 3.1, 1.05, 1.34, 0.02), sx, 0, 0);
    b.add('marble', sideArchivolt, sx, 3.1, 0.7, 0, 0, 0, 1, 1, 1, false);
    b.add('marble', sideArchivolt, sx, 3.1, -0.7, 0, 0, 0, 1, 1, 1, false);
    b.add('marble', createKeystoneGeometry(0.46, 0.3, 0.5, 1.6), sx, 4.24, 0);
  }
  sideArchivolt.dispose();

  // 4. Four Carved Florentine Spandrel Roundels / Medallions
  const roundelPositions: Array<[number, number, number]> = [
    [-2.04, 5.45, 0.3],
    [2.04, 5.45, 0.3],
    [-4.65, 5.18, 0.38],
    [4.65, 5.18, 0.38],
  ];
  for (const [rx, ry, rad] of roundelPositions) {
    for (const rz of [-0.74, 0.74]) {
      b.add('marble', new THREE.TorusGeometry(rad, 0.055, 8, 18), rx, ry, rz);
      b.add(
        'copper',
        new THREE.CylinderGeometry(rad * 0.88, rad * 0.88, 0.06, 16),
        rx,
        ry,
        rz - Math.sign(rz) * 0.02,
        Math.PI / 2,
        0,
        0
      );
      b.add('brass', new THREE.SphereGeometry(rad * 0.28, 8, 6), rx, ry, rz + Math.sign(rz) * 0.02);
    }
  }

  // 5. Signature Italianate Bracketed Modillion Cornice (y = 6.18..7.06)
  b.addBox('marble', 13.9, 0.18, 1.88, 0, 6.26, 0);
  b.addBox('terracotta', 13.7, 0.46, 1.66, 0, 6.58, 0);
  // 15 Sculpted S-curve Console Corbel Brackets supporting deep overhanging eaves
  const corbelTemplate = createCorbelScrollGeometry(0.42, 0.44, 0.18);
  for (let i = -7; i <= 7; i++) {
    const bx = i * 0.92;
    b.add('marble', corbelTemplate, bx, 6.35, 0.84, 0, 0, 0, 1, 1, 1, false);
    b.add('marble', corbelTemplate, bx, 6.35, -0.84, 0, Math.PI, 0, 1, 1, 1, false);
  }
  corbelTemplate.dispose();

  // Deep projecting Italianate upper cornice overhang
  b.addBox('limestone', 14.5, 0.24, 2.74, 0, 6.94, 0);
  b.addBox('terracotta', 14.7, 0.16, 2.9, 0, 7.12, 0);

  // 6. Open Florentine Balustrade Parapet & Turned Classical Urns (y = 7.20..8.80)
  // Parapet pedestals over the 4 main piers + turned copper/marble urns
  const balUrnPts = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.24, 0.0),
    new THREE.Vector2(0.14, 0.14),
    new THREE.Vector2(0.11, 0.26),
    new THREE.Vector2(0.3, 0.48),
    new THREE.Vector2(0.22, 0.68),
    new THREE.Vector2(0.27, 0.76),
    new THREE.Vector2(0.18, 0.76),
  ];
  const balUrnTemplate = new THREE.LatheGeometry(balUrnPts, 12);
  for (const px of [...innerPierXs, ...outerPierXs]) {
    b.addBox('limestone', 0.92, 0.92, 0.92, px, 7.66, 0);
    b.addBox('marble', 1.02, 0.14, 1.02, px, 8.16, 0);
    b.add('copper', balUrnTemplate, px, 8.23, 0, 0, 0, 0, 1, 1, 1, false);
  }
  balUrnTemplate.dispose();

  // Turned double-bellied Renaissance balusters along the 3 bays (front & back parapet rails)
  const balusterPts = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.095, 0.0),
    new THREE.Vector2(0.06, 0.1),
    new THREE.Vector2(0.115, 0.26),
    new THREE.Vector2(0.055, 0.44),
    new THREE.Vector2(0.09, 0.58),
    new THREE.Vector2(0.055, 0.68),
    new THREE.Vector2(0.09, 0.74),
  ];
  const balusterTemplate = new THREE.LatheGeometry(balusterPts, 10);
  const parapetBays: Array<{ x0: number; x1: number; count: number }> = [
    { x0: -2.25, x1: 2.25, count: 9 },
    { x0: -5.7, x1: -3.45, count: 5 },
    { x0: 3.45, x1: 5.7, count: 5 },
  ];
  for (const bay of parapetBays) {
    const bayW = bay.x1 - bay.x0;
    const bayCx = (bay.x0 + bay.x1) * 0.5;
    for (const pz of [-0.46, 0.46]) {
      b.addBox('limestone', bayW, 0.14, 0.26, bayCx, 7.27, pz);
      b.addBox('marble', bayW, 0.14, 0.3, bayCx, 8.12, pz);
      for (let i = 0; i < bay.count; i++) {
        const bx = THREE.MathUtils.lerp(bay.x0 + 0.28, bay.x1 - 0.28, i / Math.max(1, bay.count - 1));
        b.add('marble', balusterTemplate, bx, 7.34, pz, 0, 0, 0, 1, 1, 1, false);
      }
    }
  }
  balusterTemplate.dispose();

  // 7. Wrought-Iron & Brass Hanging Florentine Lanterns (central + side arches)
  b.add('iron', new THREE.CylinderGeometry(0.025, 0.025, 0.72, 6), 0, 5.26, 0);
  b.add('brass', new THREE.CylinderGeometry(0.24, 0.16, 0.12, 8), 0, 4.9, 0);
  b.add('glassLit', new THREE.CylinderGeometry(0.18, 0.14, 0.32, 8), 0, 4.68, 0);
  b.add('copper', new THREE.ConeGeometry(0.26, 0.2, 8), 0, 4.98, 0);

  for (const side of [-1, 1] as const) {
    const lx = side * 4.65;
    b.add('iron', new THREE.CylinderGeometry(0.02, 0.02, 0.44, 6), lx, 3.9, 0);
    b.add('glassLit', new THREE.CylinderGeometry(0.13, 0.1, 0.24, 8), lx, 3.58, 0);
    b.add('brass', new THREE.ConeGeometry(0.18, 0.14, 8), lx, 3.74, 0);
  }

  return b.finalize(regGeo);
}

function swapGeometryUVs(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const uv = geo.attributes.uv;
  if (!uv) return geo;
  for (let i = 0; i < uv.count; i++) {
    const u = uv.getX(i);
    const v = uv.getY(i);
    uv.setXY(i, v, u);
  }
  uv.needsUpdate = true;
  return geo;
}

function buildGrandFountainMeshes(
  regGeo: <T extends THREE.BufferGeometry>(g: T) => T
): MergedBucketMeshes {
  const b = new ArchGeometryBuilder();

  // 1. Wide Stepped Circular Promenade Plinth (y = 0..0.36 at plazaY = 0.14)
  b.add('limestone', new THREE.CylinderGeometry(9.28, 9.48, 0.18, 32), 0, 0.09, 0);
  b.add('marble', new THREE.CylinderGeometry(8.86, 9.02, 0.18, 32), 0, 0.27, 0);

  // 2. Main Sculpted Limestone Basin Wall & Recessed Pool Bed
  const outerWallPts = [
    new THREE.Vector2(7.82, 0.36),
    new THREE.Vector2(8.46, 0.36),
    new THREE.Vector2(8.44, 0.96),
    new THREE.Vector2(8.58, 1.04),
    new THREE.Vector2(8.58, 1.14),
    new THREE.Vector2(7.68, 1.14),
    new THREE.Vector2(7.68, 1.02),
    new THREE.Vector2(7.84, 0.98),
    new THREE.Vector2(7.84, 0.44),
    new THREE.Vector2(0.0, 0.44),
  ];
  b.add('limestone', new THREE.LatheGeometry(outerWallPts, 32), 0, 0, 0);
  // Molded marble coping ring atop outer wall
  const copingGeo = new THREE.TorusGeometry(8.14, 0.14, 10, 40);
  copingGeo.rotateX(Math.PI / 2);
  copingGeo.scale(1, 0.55, 1);
  b.add('marble', copingGeo, 0, 1.17, 0);
  // Dark submerged slate pool floor
  const bedGeo = new THREE.CircleGeometry(7.88, 32);
  bedGeo.rotateX(-Math.PI / 2);
  b.add('stoneDark', bedGeo, 0, 0.46, 0);

  // Main shimmering water pool (y = 0.96)
  const mainPoolGeo = new THREE.CircleGeometry(7.85, 36);
  mainPoolGeo.rotateX(-Math.PI / 2);
  b.add('water', mainPoolGeo, 0, 0.96, 0);

  // 3. Eight Carved Outer Rim Pier Buttresses, Bronze Spout Masks & Cardinal/Diagonal Finials
  const rimUrnPts = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.24, 0.0),
    new THREE.Vector2(0.14, 0.14),
    new THREE.Vector2(0.11, 0.28),
    new THREE.Vector2(0.32, 0.52),
    new THREE.Vector2(0.34, 0.68),
    new THREE.Vector2(0.22, 0.82),
    new THREE.Vector2(0.29, 0.9),
    new THREE.Vector2(0.2, 0.9),
  ];
  const rimUrnGeo = new THREE.LatheGeometry(rimUrnPts, 12);
  const spoutNozzleGeo = new THREE.CylinderGeometry(0.075, 0.11, 0.36, 8);
  spoutNozzleGeo.rotateX(Math.PI / 2);

  for (let i = 0; i < 8; i++) {
    const ang = (i / 8) * Math.PI * 2;
    const rx = Math.sin(ang) * 8.15;
    const rz = Math.cos(ang) * 8.15;

    // Pier plinth + shaft + marble cap
    b.addBox('limestone', 0.92, 0.94, 0.92, rx, 0.83, rz, 0, ang, 0);
    b.addBox('marble', 1.04, 0.16, 1.04, rx, 1.36, rz, 0, ang, 0);

    // Bronze spout rosette & inward nozzle at r = 7.68, y = 1.12
    const sx = Math.sin(ang) * 7.66;
    const sz = Math.cos(ang) * 7.66;
    b.add(
      'brass',
      new THREE.CylinderGeometry(0.22, 0.22, 0.08, 12),
      sx,
      1.12,
      sz,
      Math.PI / 2,
      ang,
      0
    );
    b.add(
      'brass',
      spoutNozzleGeo,
      Math.sin(ang) * 7.52,
      1.14,
      Math.cos(ang) * 7.52,
      -0.28,
      ang,
      0,
      1,
      1,
      1,
      false
    );

    if (i % 2 === 0) {
      // Cardinal piers: sculpted marble orb finials facing the 4 grand arches
      b.add('marble', new THREE.CylinderGeometry(0.18, 0.26, 0.16, 12), rx, 1.52, rz);
      b.add('marble', new THREE.SphereGeometry(0.32, 14, 12), rx, 1.86, rz);
    } else {
      // Diagonal piers: verdigris copper amphora urns
      b.add('copper', rimUrnGeo, rx, 1.44, rz, 0, 0, 0, 1, 1, 1, false);
    }

    // Parabolic arcing water jet launching inward from outer bronze spout toward central pier
    const jetCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(Math.sin(ang) * 7.42, 1.18, Math.cos(ang) * 7.42),
      new THREE.Vector3(Math.sin(ang) * 6.25, 2.35, Math.cos(ang) * 6.25),
      new THREE.Vector3(Math.sin(ang) * 4.95, 2.52, Math.cos(ang) * 4.95),
      new THREE.Vector3(Math.sin(ang) * 3.72, 1.82, Math.cos(ang) * 3.72),
      new THREE.Vector3(Math.sin(ang) * 3.05, 0.94, Math.cos(ang) * 3.05),
    ]);
    b.add('jet', new THREE.TubeGeometry(jetCurve, 18, 0.068, 6, false), 0, 0, 0);
  }
  rimUrnGeo.dispose();
  spoutNozzleGeo.dispose();

  // 4. Submerged Octagonal Pedestal, 4 Volute Scroll Buttresses & Lower Grand Tazza Bowl
  b.add('limestone', new THREE.CylinderGeometry(2.48, 2.74, 0.68, 8), 0, 0.72, 0);
  b.add('marble', new THREE.CylinderGeometry(1.75, 2.05, 0.24, 8), 0, 1.18, 0);
  b.add('limestone', new THREE.CylinderGeometry(1.36, 1.62, 1.25, 8), 0, 1.92, 0);

  // Four Classical S-Curve Scroll Buttresses & Brass Spout Masks around Central Pier
  const buttressGeo = createCorbelScrollGeometry(0.95, 1.38, 0.36);
  for (let i = 0; i < 4; i++) {
    const ang = (i / 4) * Math.PI * 2;
    b.add('marble', buttressGeo, Math.sin(ang) * 1.48, 1.18, Math.cos(ang) * 1.48, 0, ang, 0, 1, 1, 1, false);
    const maskAng = ang + Math.PI / 4;
    b.add(
      'brass',
      new THREE.CylinderGeometry(0.24, 0.24, 0.1, 10),
      Math.sin(maskAng) * 1.5,
      1.95,
      Math.cos(maskAng) * 1.5,
      Math.PI / 2,
      maskAng,
      0
    );
  }
  buttressGeo.dispose();

  // Lower Grand Tazza Bowl (y = 2.48..3.34, outer r = 3.88)
  const lowerBowlPts = [
    new THREE.Vector2(0.0, 2.48),
    new THREE.Vector2(1.42, 2.48),
    new THREE.Vector2(2.15, 2.66),
    new THREE.Vector2(3.15, 2.92),
    new THREE.Vector2(3.82, 3.16),
    new THREE.Vector2(3.92, 3.3),
    new THREE.Vector2(3.72, 3.34),
    new THREE.Vector2(3.52, 3.24),
    new THREE.Vector2(2.6, 2.98),
    new THREE.Vector2(0.0, 2.92),
  ];
  b.add('marble', new THREE.LatheGeometry(lowerBowlPts, 28), 0, 0, 0);
  const lowerRimBrass = new THREE.TorusGeometry(3.84, 0.085, 8, 32);
  lowerRimBrass.rotateX(Math.PI / 2);
  b.add('brass', lowerRimBrass, 0, 3.32, 0);

  // Lower Bowl Water Pool (y = 3.20)
  const lowerPoolGeo = new THREE.CircleGeometry(3.62, 28);
  lowerPoolGeo.rotateX(-Math.PI / 2);
  b.add('water', lowerPoolGeo, 0, 3.2, 0);

  // 12 Parabolic Cascade Streams spilling from Lower Bowl down into Main Basin
  for (let i = 0; i < 12; i++) {
    const ang = (i / 12) * Math.PI * 2 + 0.12;
    const cascadeCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(Math.sin(ang) * 3.74, 3.24, Math.cos(ang) * 3.74),
      new THREE.Vector3(Math.sin(ang) * 4.48, 3.05, Math.cos(ang) * 4.48),
      new THREE.Vector3(Math.sin(ang) * 5.05, 2.15, Math.cos(ang) * 5.05),
      new THREE.Vector3(Math.sin(ang) * 5.38, 0.94, Math.cos(ang) * 5.38),
    ]);
    b.add('jet', new THREE.TubeGeometry(cascadeCurve, 12, 0.075, 6, false), 0, 0, 0);
  }

  // 5. Middle Fluted Baluster Chalice Stem & Four Coupled Colonnettes (y = 3.20..5.16)
  const stemPts = [
    new THREE.Vector2(0.0, 3.16),
    new THREE.Vector2(1.08, 3.16),
    new THREE.Vector2(0.95, 3.45),
    new THREE.Vector2(0.58, 3.92),
    new THREE.Vector2(0.76, 4.35),
    new THREE.Vector2(0.56, 4.78),
    new THREE.Vector2(0.96, 5.14),
    new THREE.Vector2(0.0, 5.14),
  ];
  b.add('limestone', new THREE.LatheGeometry(stemPts, 16), 0, 0, 0);
  b.add('brass', new THREE.CylinderGeometry(0.68, 0.68, 0.1, 16), 0, 4.35, 0);

  const midColGeo = new THREE.CylinderGeometry(0.12, 0.14, 1.72, 10);
  for (let i = 0; i < 4; i++) {
    const ang = (i / 4) * Math.PI * 2 + Math.PI / 4;
    b.add('marble', midColGeo, Math.sin(ang) * 0.84, 4.18, Math.cos(ang) * 0.84, 0, 0, 0, 1, 1, 1, false);
  }
  midColGeo.dispose();

  // 6. Upper Classical Tazza Bowl (y = 5.12..5.90, outer r = 2.20)
  const upperBowlPts = [
    new THREE.Vector2(0.0, 5.12),
    new THREE.Vector2(0.92, 5.12),
    new THREE.Vector2(1.52, 5.38),
    new THREE.Vector2(2.14, 5.72),
    new THREE.Vector2(2.22, 5.86),
    new THREE.Vector2(2.05, 5.88),
    new THREE.Vector2(1.88, 5.78),
    new THREE.Vector2(1.2, 5.56),
    new THREE.Vector2(0.0, 5.54),
  ];
  b.add('marble', new THREE.LatheGeometry(upperBowlPts, 24), 0, 0, 0);
  const upperRimBrass = new THREE.TorusGeometry(2.16, 0.065, 8, 28);
  upperRimBrass.rotateX(Math.PI / 2);
  b.add('brass', upperRimBrass, 0, 5.86, 0);

  // Upper Bowl Water Pool (y = 5.78)
  const upperPoolGeo = new THREE.CircleGeometry(1.94, 24);
  upperPoolGeo.rotateX(-Math.PI / 2);
  b.add('water', upperPoolGeo, 0, 5.78, 0);

  // 8 Parabolic Cascade Streams spilling from Upper Bowl into Lower Bowl
  for (let i = 0; i < 8; i++) {
    const ang = (i / 8) * Math.PI * 2 + 0.2;
    const upperCascade = new THREE.CatmullRomCurve3([
      new THREE.Vector3(Math.sin(ang) * 2.08, 5.82, Math.cos(ang) * 2.08),
      new THREE.Vector3(Math.sin(ang) * 2.55, 5.65, Math.cos(ang) * 2.55),
      new THREE.Vector3(Math.sin(ang) * 2.95, 4.65, Math.cos(ang) * 2.95),
      new THREE.Vector3(Math.sin(ang) * 3.15, 3.18, Math.cos(ang) * 3.15),
    ]);
    b.add('jet', new THREE.TubeGeometry(upperCascade, 10, 0.055, 6, false), 0, 0, 0);
  }

  // 7. Crowning Finial Pedestal, Acanthus Calyx, Verdigris Pine-Cone Dome & Brass Crown Nozzle
  b.add('marble', new THREE.CylinderGeometry(0.46, 0.68, 0.96, 12), 0, 6.24, 0);
  b.add('brass', new THREE.CylinderGeometry(0.56, 0.42, 0.24, 12), 0, 6.82, 0);
  const finialDomePts = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.52, 0.0),
    new THREE.Vector2(0.58, 0.24),
    new THREE.Vector2(0.44, 0.56),
    new THREE.Vector2(0.24, 0.78),
    new THREE.Vector2(0.12, 0.96),
    new THREE.Vector2(0.0, 0.96),
  ];
  b.add('copper', new THREE.LatheGeometry(finialDomePts, 14), 0, 6.94, 0);
  b.add('brass', new THREE.CylinderGeometry(0.11, 0.18, 0.34, 10), 0, 8.04, 0);

  // 8. Central Crown Vertical Water Plume & Umbrella Spray Fan (UV swapped so flow rises smoothly!)
  const plumeOuter = swapGeometryUVs(new THREE.CylinderGeometry(0.48, 0.14, 2.75, 12, 6, true));
  b.add('jet', plumeOuter, 0, 9.54, 0);
  const plumeCore = swapGeometryUVs(new THREE.CylinderGeometry(0.18, 0.11, 3.05, 10, 4, true));
  b.add('jet', plumeCore, 0, 9.7, 0);

  // 6 Arching Crown Plume Droops falling back into Upper Bowl
  for (let i = 0; i < 6; i++) {
    const ang = (i / 6) * Math.PI * 2;
    const crownArc = new THREE.CatmullRomCurve3([
      new THREE.Vector3(Math.sin(ang) * 0.14, 8.2, Math.cos(ang) * 0.14),
      new THREE.Vector3(Math.sin(ang) * 0.52, 9.75, Math.cos(ang) * 0.52),
      new THREE.Vector3(Math.sin(ang) * 1.1, 9.25, Math.cos(ang) * 1.1),
      new THREE.Vector3(Math.sin(ang) * 1.48, 5.76, Math.cos(ang) * 1.48),
    ]);
    b.add('jet', new THREE.TubeGeometry(crownArc, 14, 0.045, 5, false), 0, 0, 0);
  }

  return b.finalize(regGeo);
}

export interface CommonsArchLibrary {
  greekMeshes: MergedBucketMeshes;
  italianateMeshes: MergedBucketMeshes;
  fountainMeshes: MergedBucketMeshes;
  instantiateArch: (style: 'greek' | 'italianate', mats: MaterialLibrary, castShadow: boolean) => THREE.Group;
  instantiateFountain: (mats: MaterialLibrary, castShadow: boolean) => THREE.Group;
  pushArchColliders: (
    style: 'greek' | 'italianate',
    colliders: CollisionBox[],
    cx: number,
    cz: number,
    blockRotSteps: number,
    archX: number,
    archZ: number,
    archRotY: number,
    localBoxToWorldAABB: (
      cx: number,
      cz: number,
      rotSteps: number,
      lx: number,
      lz: number,
      halfW: number,
      halfD: number,
      maxY: number,
      minY?: number
    ) => CollisionBox
  ) => void;
  pushArchShadowCasters: (
    style: 'greek' | 'italianate',
    casters: StaticShadowCaster[],
    cx: number,
    cz: number,
    blockRotSteps: number,
    archX: number,
    baseY: number,
    archZ: number,
    archRotY: number,
    pushBox: (
      casters: StaticShadowCaster[],
      cx: number,
      cz: number,
      rotSteps: number,
      lx: number,
      ly: number,
      lz: number,
      w: number,
      h: number,
      d: number,
      localRotX?: number,
      localRotY?: number,
      localRotZ?: number
    ) => void,
    pushPrism: (
      casters: StaticShadowCaster[],
      template: OccluderTemplate,
      cx: number,
      cz: number,
      rotSteps: number,
      lx: number,
      ly: number,
      lz: number,
      scaleX?: number,
      scaleY?: number,
      scaleZ?: number,
      localRotY?: number
    ) => void
  ) => void;
  pushFountainShadowCasters: (
    casters: StaticShadowCaster[],
    cx: number,
    cz: number,
    blockRotSteps: number,
    baseY: number,
    pushPrism: (
      casters: StaticShadowCaster[],
      template: OccluderTemplate,
      cx: number,
      cz: number,
      rotSteps: number,
      lx: number,
      ly: number,
      lz: number,
      scaleX?: number,
      scaleY?: number,
      scaleZ?: number,
      localRotY?: number
    ) => void
  ) => void;
}

export function createCommonsArchLibrary(
  regGeo: <T extends THREE.BufferGeometry>(g: T) => T
): CommonsArchLibrary {
  const greekMeshes = buildGreekArchMeshes(regGeo);
  const italianateMeshes = buildItalianateArchMeshes(regGeo);
  const fountainMeshes = buildGrandFountainMeshes(regGeo);

  // Shared watertight shadow occluder templates for classical arches & grand fountain
  const greekColOccluder = createClosedPrismOccluderTemplate(0.32, 0.36, 4.95, 10);
  const greekUrnOccluder = createClosedPrismOccluderTemplate(0.28, 0.2, 0.94, 8);
  const greekPedimentOccluder = createTriangularPrismOccluderTemplate();
  const italColonnetteOccluder = createClosedPrismOccluderTemplate(0.15, 0.17, 2.35, 8);
  const italUrnOccluder = createClosedPrismOccluderTemplate(0.26, 0.18, 0.76, 8);

  const fntStepsOccluder = createClosedPrismOccluderTemplate(9.0, 9.45, 0.36, 14);
  const fntBasinWallOccluder = createClosedPrismOccluderTemplate(8.46, 8.5, 0.82, 16);
  const fntRimPierOccluder = createClosedPrismOccluderTemplate(0.58, 0.62, 1.08, 4);
  const fntCenterPierOccluder = createClosedPrismOccluderTemplate(1.42, 2.68, 2.15, 8);
  const fntLowerBowlOccluder = createClosedPrismOccluderTemplate(3.88, 1.48, 0.86, 14);
  const fntMidStemOccluder = createClosedPrismOccluderTemplate(0.92, 1.02, 1.9, 10);
  const fntUpperBowlOccluder = createClosedPrismOccluderTemplate(2.18, 0.92, 0.78, 12);
  const fntFinialPedOccluder = createClosedPrismOccluderTemplate(0.48, 0.68, 1.15, 8);
  const fntFinialCapOccluder = createClosedPrismOccluderTemplate(0.14, 0.56, 1.25, 8);

  const instantiateBuckets = (
    bucketMap: MergedBucketMeshes,
    mats: MaterialLibrary,
    castShadow: boolean
  ): THREE.Group => {
    const group = new THREE.Group();
    const matMap: Record<ArchMaterialBucket, THREE.Material> = {
      limestone: mats.limestone,
      marble: mats.lobbyMarble,
      terracotta: mats.terracotta,
      brass: mats.agedBrass,
      copper: mats.verdigrisCopper,
      iron: mats.rustedIron,
      glassLit: mats.windowWarmLit,
      stoneDark: mats.sootConcrete,
      water: mats.fountainWater,
      jet: mats.fountainJet,
    };

    (Object.keys(bucketMap) as ArchMaterialBucket[]).forEach((bucket) => {
      const geo = bucketMap[bucket];
      if (!geo) return;
      const mesh = new THREE.Mesh(geo, matMap[bucket]);
      const isTransparentOrGlow = bucket === 'glassLit' || bucket === 'jet';
      mesh.castShadow = castShadow && !isTransparentOrGlow && bucket !== 'water';
      mesh.receiveShadow = !isTransparentOrGlow;
      group.add(mesh);
    });
    return group;
  };

  const instantiateArch = (
    style: 'greek' | 'italianate',
    mats: MaterialLibrary,
    castShadow: boolean
  ): THREE.Group => {
    return instantiateBuckets(style === 'greek' ? greekMeshes : italianateMeshes, mats, castShadow);
  };

  const instantiateFountain = (mats: MaterialLibrary, castShadow: boolean): THREE.Group => {
    return instantiateBuckets(fountainMeshes, mats, castShadow);
  };

  const toBlockLocal = (
    archX: number,
    archZ: number,
    archRotY: number,
    lx: number,
    lz: number
  ): [number, number] => {
    const cos = Math.round(Math.cos(archRotY));
    const sin = Math.round(Math.sin(archRotY));
    return [archX + lx * cos + lz * sin, archZ - lx * sin + lz * cos];
  };

  const pushArchColliders = (
    style: 'greek' | 'italianate',
    colliders: CollisionBox[],
    cx: number,
    cz: number,
    blockRotSteps: number,
    archX: number,
    archZ: number,
    archRotY: number,
    localBoxToWorldAABB: (
      cx: number,
      cz: number,
      rotSteps: number,
      lx: number,
      lz: number,
      halfW: number,
      halfD: number,
      maxY: number,
      minY?: number
    ) => CollisionBox
  ) => {
    const swapped = Math.abs(Math.round(Math.sin(archRotY))) === 1;
    const addCollider = (lx: number, lz: number, hw: number, hd: number, maxY: number) => {
      const [bx, bz] = toBlockLocal(archX, archZ, archRotY, lx, lz);
      colliders.push(
        localBoxToWorldAABB(
          cx,
          cz,
          blockRotSteps,
          bx,
          bz,
          swapped ? hd : hw,
          swapped ? hw : hd,
          maxY,
          0
        )
      );
    };

    if (style === 'greek') {
      // Left & Right stylobate wings + outer urn pedestals (central 4.4m arch stays open!)
      addCollider(-3.85, 0, 1.9, 1.24, 5.9);
      addCollider(3.85, 0, 1.9, 1.24, 5.9);
      addCollider(-5.6, 0, 0.48, 0.48, 2.0);
      addCollider(5.6, 0, 0.48, 0.48, 2.0);
    } else {
      // Four rusticated piers (leaving all 3 round arches open to walk through!)
      addCollider(-2.85, 0, 0.84, 1.05, 5.8);
      addCollider(2.85, 0, 0.84, 1.05, 5.8);
      addCollider(-6.3, 0, 0.68, 0.96, 5.8);
      addCollider(6.3, 0, 0.68, 0.96, 5.8);
    }
  };

  const pushArchShadowCasters = (
    style: 'greek' | 'italianate',
    casters: StaticShadowCaster[],
    cx: number,
    cz: number,
    blockRotSteps: number,
    archX: number,
    baseY: number,
    archZ: number,
    archRotY: number,
    pushBox: (
      casters: StaticShadowCaster[],
      cx: number,
      cz: number,
      rotSteps: number,
      lx: number,
      ly: number,
      lz: number,
      w: number,
      h: number,
      d: number,
      localRotX?: number,
      localRotY?: number,
      localRotZ?: number
    ) => void,
    pushPrism: (
      casters: StaticShadowCaster[],
      template: OccluderTemplate,
      cx: number,
      cz: number,
      rotSteps: number,
      lx: number,
      ly: number,
      lz: number,
      scaleX?: number,
      scaleY?: number,
      scaleZ?: number,
      localRotY?: number
    ) => void
  ) => {
    const addBox = (
      lx: number,
      ly: number,
      lz: number,
      w: number,
      h: number,
      d: number,
      rx = 0,
      ry = 0,
      rz = 0
    ) => {
      const [bx, bz] = toBlockLocal(archX, archZ, archRotY, lx, lz);
      pushBox(casters, cx, cz, blockRotSteps, bx, baseY + ly, bz, w, h, d, rx, archRotY + ry, rz);
    };

    const addPrism = (
      template: OccluderTemplate,
      lx: number,
      ly: number,
      lz: number,
      sx = 1,
      sy = 1,
      sz = 1,
      ry = 0
    ) => {
      const [bx, bz] = toBlockLocal(archX, archZ, archRotY, lx, lz);
      pushPrism(casters, template, cx, cz, blockRotSteps, bx, baseY + ly, bz, sx, sy, sz, archRotY + ry);
    };

    if (style === 'greek') {
      // Stylobate plinths, solid piers, upper piers & outer urns
      for (const side of [-1, 1] as const) {
        addBox(side * 3.85, 0.24, 0, 3.8, 0.48, 2.45);
        addBox(side * 3.85, 3.24, 0, 2.66, 5.52, 1.18);
        addBox(side * 5.6, 0.47, 0, 0.92, 0.94, 0.92);
        addPrism(greekUrnOccluder, side * 5.6, 1.41, 0);
      }
      // 8 fluted columns
      for (const colX of [-4.9, -2.72, 2.72, 4.9]) {
        for (const colZ of [-0.74, 0.74]) {
          addPrism(greekColOccluder, colX, 3.45, colZ);
        }
      }
      // Curved arch ring & spandrel shoulders
      const archSegs = 8;
      for (let i = 0; i < archSegs; i++) {
        const ang = ((i + 0.5) / archSegs) * Math.PI;
        const rMid = 2.44;
        const segLen = 2 * rMid * Math.sin(Math.PI / (2 * archSegs)) + 0.08;
        addBox(
          Math.cos(ang) * rMid,
          3.45 + Math.sin(ang) * rMid,
          0,
          0.54,
          segLen,
          1.54,
          0,
          0,
          ang
        );
      }
      addBox(-2.15, 5.58, 0, 1.15, 0.85, 1.4);
      addBox(2.15, 5.58, 0, 1.15, 0.85, 1.4);
      addBox(0, 5.78, 0, 0.72, 0.76, 1.66);

      // Entablature & Geison cornice
      addBox(0, 6.72, 0, 12.1, 1.32, 2.62);

      // Triangular Greek Pediment & Acroteria
      addPrism(greekPedimentOccluder, 0, 7.38, 0, 12.0, 2.02, 2.65);
      addBox(0, 9.75, 0, 0.68, 0.76, 0.68);
    } else {
      // Four rusticated Italianate piers + colonnettes
      for (const px of [-2.85, 2.85]) {
        addBox(px, 3.09, 0, 1.54, 6.18, 1.52);
      }
      for (const px of [-6.3, 6.3]) {
        addBox(px, 3.09, 0, 1.24, 6.18, 1.46);
      }
      for (const cxLocal of [-2.42, -3.28, 2.42, 3.28, -5.9, 5.9]) {
        const isOuter = Math.abs(cxLocal) > 5;
        for (const czLocal of [-0.84, 0.84]) {
          addPrism(italColonnetteOccluder, cxLocal, isOuter ? 1.85 : 2.1, czLocal);
        }
      }

      // Central grand arch ring & keystone
      const mainSegs = 8;
      for (let i = 0; i < mainSegs; i++) {
        const ang = ((i + 0.5) / mainSegs) * Math.PI;
        const rMid = 2.28;
        const segLen = 2 * rMid * Math.sin(Math.PI / (2 * mainSegs)) + 0.08;
        addBox(
          Math.cos(ang) * rMid,
          3.55 + Math.sin(ang) * rMid,
          0,
          0.46,
          segLen,
          1.46,
          0,
          0,
          ang
        );
      }
      addBox(-1.9, 5.66, 0, 0.95, 1.0, 1.42);
      addBox(1.9, 5.66, 0, 0.95, 1.0, 1.42);
      addBox(0, 5.9, 0, 0.72, 0.64, 1.68);

      // Flanking side arch rings & upper spandrels
      for (const side of [-1, 1] as const) {
        const sx = side * 4.65;
        for (let i = 0; i < 6; i++) {
          const ang = ((i + 0.5) / 6) * Math.PI;
          const rMid = 1.2;
          const segLen = 2 * rMid * Math.sin(Math.PI / 12) + 0.08;
          addBox(
            sx + Math.cos(ang) * rMid,
            3.1 + Math.sin(ang) * rMid,
            0,
            0.34,
            segLen,
            1.4,
            0,
            0,
            ang
          );
        }
        addBox(sx, 5.18, 0, 2.2, 2.0, 1.38);
      }

      // Deep overhanging bracketed cornice + balustrade pedestals & urns
      addBox(0, 6.72, 0, 14.6, 0.98, 2.82);
      for (const px of [-6.3, -2.85, 2.85, 6.3]) {
        addBox(px, 7.71, 0, 0.96, 1.02, 0.96);
        addPrism(italUrnOccluder, px, 8.61, 0);
      }
      for (const [bx, bw] of [
        [0, 4.5],
        [-4.57, 2.25],
        [4.57, 2.25],
      ] as const) {
        addBox(bx, 7.68, 0, bw, 0.92, 1.12);
      }
    }
  };

  const pushFountainShadowCasters = (
    casters: StaticShadowCaster[],
    cx: number,
    cz: number,
    blockRotSteps: number,
    baseY: number,
    pushPrism: (
      casters: StaticShadowCaster[],
      template: OccluderTemplate,
      cx: number,
      cz: number,
      rotSteps: number,
      lx: number,
      ly: number,
      lz: number,
      scaleX?: number,
      scaleY?: number,
      scaleZ?: number,
      localRotY?: number
    ) => void
  ) => {
    pushPrism(casters, fntStepsOccluder, cx, cz, blockRotSteps, 0, baseY + 0.18, 0);
    pushPrism(casters, fntBasinWallOccluder, cx, cz, blockRotSteps, 0, baseY + 0.77, 0);
    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2;
      pushPrism(
        casters,
        fntRimPierOccluder,
        cx,
        cz,
        blockRotSteps,
        Math.sin(ang) * 8.15,
        baseY + 0.9,
        Math.cos(ang) * 8.15,
        1,
        1,
        1,
        ang
      );
    }
    pushPrism(casters, fntCenterPierOccluder, cx, cz, blockRotSteps, 0, baseY + 1.44, 0);
    pushPrism(casters, fntLowerBowlOccluder, cx, cz, blockRotSteps, 0, baseY + 2.91, 0);
    pushPrism(casters, fntMidStemOccluder, cx, cz, blockRotSteps, 0, baseY + 4.18, 0);
    pushPrism(casters, fntUpperBowlOccluder, cx, cz, blockRotSteps, 0, baseY + 5.51, 0);
    pushPrism(casters, fntFinialPedOccluder, cx, cz, blockRotSteps, 0, baseY + 6.42, 0);
    pushPrism(casters, fntFinialCapOccluder, cx, cz, blockRotSteps, 0, baseY + 7.56, 0);
  };

  return {
    greekMeshes,
    italianateMeshes,
    fountainMeshes,
    instantiateArch,
    instantiateFountain,
    pushArchColliders,
    pushArchShadowCasters,
    pushFountainShadowCasters,
  };
}
