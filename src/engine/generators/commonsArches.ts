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
import { FountainParticleLibrary } from './fountainParticles';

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
  | 'wood'
  | 'travertine'
  | 'foliage'
  | 'soil';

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
    wood: [],
    travertine: [],
    foliage: [],
    soil: [],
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

  return b.finalize(regGeo);
}

function createArtNouveauSpandrelGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-6.92, 2.65);
  shape.lineTo(-5.72, 2.65);
  // Left pointed-oval Art Nouveau side arch (center x=-4.65, crown y=4.55)
  shape.bezierCurveTo(-5.72, 3.88, -5.12, 4.35, -4.65, 4.55);
  shape.bezierCurveTo(-4.18, 4.35, -3.58, 3.88, -3.58, 2.65);
  // Inner pier underside step
  shape.lineTo(-3.55, 3.05);
  shape.lineTo(-2.14, 3.05);
  // Central elongated horseshoe Art Nouveau arch (span -2.14..+2.14, crown y=6.08)
  shape.bezierCurveTo(-2.30, 4.10, -1.65, 5.86, 0.0, 6.08);
  shape.bezierCurveTo(1.65, 5.86, 2.30, 4.10, 2.14, 3.05);
  // Right inner pier underside step
  shape.lineTo(3.55, 3.05);
  shape.lineTo(3.58, 2.65);
  // Right pointed-oval Art Nouveau side arch
  shape.bezierCurveTo(3.58, 3.88, 4.18, 4.35, 4.65, 4.55);
  shape.bezierCurveTo(5.12, 4.35, 5.72, 3.88, 5.72, 2.65);
  shape.lineTo(6.92, 2.65);
  // Continuous undulating botanical skyline cresting back to -6.92
  shape.lineTo(6.92, 5.95);
  shape.bezierCurveTo(6.05, 6.18, 5.20, 5.64, 3.70, 5.82);
  shape.bezierCurveTo(2.45, 5.98, 1.50, 7.64, 0.0, 7.64);
  shape.bezierCurveTo(-1.50, 7.64, -2.45, 5.98, -3.70, 5.82);
  shape.bezierCurveTo(-5.20, 5.64, -6.05, 6.18, -6.92, 5.95);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 1.12,
    bevelEnabled: true,
    bevelThickness: 0.022,
    bevelSize: 0.02,
    bevelSegments: 2,
    curveSegments: 26,
  });
  geo.translate(0, 0, -0.56);
  scaleGeometryUVs(geo, 0.1);
  return geo;
}

function createArtNouveauCopingGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-7.16, 5.91);
  shape.bezierCurveTo(-6.20, 6.14, -5.28, 5.60, -3.70, 5.78);
  shape.bezierCurveTo(-2.45, 5.94, -1.50, 7.60, 0.0, 7.60);
  shape.bezierCurveTo(1.50, 7.60, 2.45, 5.94, 3.70, 5.78);
  shape.bezierCurveTo(5.28, 5.60, 6.20, 6.14, 7.16, 5.91);
  shape.lineTo(7.16, 6.19);
  shape.bezierCurveTo(6.20, 6.42, 5.28, 5.88, 3.70, 6.06);
  shape.bezierCurveTo(2.45, 6.22, 1.50, 7.88, 0.0, 7.88);
  shape.bezierCurveTo(-1.50, 7.88, -2.45, 6.22, -3.70, 6.06);
  shape.bezierCurveTo(-5.28, 5.88, -6.20, 6.42, -7.16, 6.19);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 1.38,
    bevelEnabled: true,
    bevelThickness: 0.02,
    bevelSize: 0.018,
    bevelSegments: 2,
    curveSegments: 26,
  });
  geo.translate(0, 0, -0.69);
  scaleGeometryUVs(geo, 0.14);
  return geo;
}

function createArtNouveauCenterArchivoltGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-2.14, 3.05);
  shape.bezierCurveTo(-2.30, 4.10, -1.65, 5.86, 0.0, 6.08);
  shape.bezierCurveTo(1.65, 5.86, 2.30, 4.10, 2.14, 3.05);
  shape.lineTo(2.42, 3.05);
  shape.bezierCurveTo(2.58, 4.22, 1.88, 6.12, 0.0, 6.35);
  shape.bezierCurveTo(-1.88, 6.12, -2.58, 4.22, -2.42, 3.05);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.11,
    bevelEnabled: true,
    bevelThickness: 0.014,
    bevelSize: 0.012,
    bevelSegments: 2,
    curveSegments: 24,
  });
  geo.translate(0, 0, -0.055);
  scaleGeometryUVs(geo, 0.16);
  return geo;
}

function createArtNouveauSideArchivoltGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-1.07, 2.65);
  shape.bezierCurveTo(-1.07, 3.88, -0.47, 4.35, 0.0, 4.55);
  shape.bezierCurveTo(0.47, 4.35, 1.07, 3.88, 1.07, 2.65);
  shape.lineTo(1.30, 2.65);
  shape.bezierCurveTo(1.30, 4.02, 0.62, 4.55, 0.0, 4.78);
  shape.bezierCurveTo(-0.62, 4.55, -1.30, 4.02, -1.30, 2.65);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.11,
    bevelEnabled: true,
    bevelThickness: 0.014,
    bevelSize: 0.012,
    bevelSegments: 2,
    curveSegments: 20,
  });
  geo.translate(0, 0, -0.055);
  scaleGeometryUVs(geo, 0.16);
  return geo;
}

function createArtNouveauLancetPanelGeometry(w: number, h: number, depth = 0.06): THREE.BufferGeometry {
  const hw = w * 0.5;
  const hh = h * 0.5;
  const shape = new THREE.Shape();
  shape.moveTo(-hw * 0.88, -hh);
  shape.bezierCurveTo(-hw * 0.94, -hh * 0.25, -hw * 1.15, hh * 0.35, -hw * 0.72, hh * 0.74);
  shape.quadraticCurveTo(0, hh * 1.12, hw * 0.72, hh * 0.74);
  shape.bezierCurveTo(hw * 1.15, hh * 0.35, hw * 0.94, -hh * 0.25, hw * 0.88, -hh);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.012,
    bevelSize: 0.01,
    bevelSegments: 2,
    curveSegments: 14,
  });
  geo.translate(0, 0, -depth * 0.5);
  scaleGeometryUVs(geo, 0.25);
  return geo;
}

function buildArtNouveauArchMeshes(
  regGeo: <T extends THREE.BufferGeometry>(g: T) => T
): MergedBucketMeshes {
  const b = new ArchGeometryBuilder();

  // 1. Four Tapered Botanical Limestone & Marble Piers
  // Inner piers: x = ±2.85 (width 1.40 -> ±2.15..3.55), Outer piers: x = ±6.30 (width 1.16 -> ±5.72..6.88)
  const innerPierXs = [-2.85, 2.85];
  const outerPierXs = [-6.30, 6.30];

  for (const px of innerPierXs) {
    b.addBox('limestone', 1.62, 0.22, 1.44, px, 0.11, 0);
    b.addBox('marble', 1.50, 0.14, 1.34, px, 0.29, 0);
    b.addBox('limestone', 1.38, 2.52, 1.22, px, 1.62, 0);
    b.addBox('brass', 1.46, 0.08, 1.28, px, 2.91, 0);
    b.addBox('marble', 1.56, 0.14, 1.34, px, 3.01, 0);
  }
  for (const px of outerPierXs) {
    b.addBox('limestone', 1.36, 0.20, 1.38, px, 0.10, 0);
    b.addBox('marble', 1.26, 0.14, 1.28, px, 0.27, 0);
    b.addBox('limestone', 1.14, 2.14, 1.18, px, 1.41, 0);
    b.addBox('brass', 1.22, 0.08, 1.24, px, 2.51, 0);
    b.addBox('marble', 1.32, 0.14, 1.30, px, 2.61, 0);
  }

  // Proud terracotta lancet relief panels on front/back faces of piers
  const innerLancet = createArtNouveauLancetPanelGeometry(0.58, 1.86, 0.06);
  const outerLancet = createArtNouveauLancetPanelGeometry(0.46, 1.48, 0.06);
  for (const px of innerPierXs) {
    b.add('terracotta', innerLancet, px, 1.58, 0.635, 0, 0, 0, 1, 1, 1, false);
    b.add('terracotta', innerLancet, px, 1.58, -0.635, 0, Math.PI, 0, 1, 1, 1, false);
  }
  for (const px of outerPierXs) {
    b.add('terracotta', outerLancet, px, 1.39, 0.615, 0, 0, 0, 1, 1, 1, false);
    b.add('terracotta', outerLancet, px, 1.39, -0.615, 0, Math.PI, 0, 1, 1, 1, false);
  }
  innerLancet.dispose();
  outerLancet.dispose();

  // 2. Unified Tripartite Art Nouveau Extruded Spandrel, Undulating Copper Crest & Whiplash Archivolts
  b.add('limestone', createArtNouveauSpandrelGeometry(), 0, 0, 0);
  b.add('copper', createArtNouveauCopingGeometry(), 0, 0, 0);

  const centerArchivolt = createArtNouveauCenterArchivoltGeometry();
  b.add('copper', centerArchivolt, 0, 0, 0.635, 0, 0, 0, 1, 1, 1, false);
  b.add('copper', centerArchivolt, 0, 0, -0.635, 0, 0, 0, 1, 1, 1, true);

  const sideArchivolt = createArtNouveauSideArchivoltGeometry();
  for (const side of [-1, 1] as const) {
    const sx = side * 4.65;
    b.add('copper', sideArchivolt, sx, 0, 0.635, 0, 0, 0, 1, 1, 1, false);
    b.add('copper', sideArchivolt, sx, 0, -0.635, 0, 0, 0, 1, 1, 1, false);
  }
  sideArchivolt.dispose();

  // 3. Sinuous Verdigris-Copper Botanical Stalk Colonnettes & Whiplash Tendril Brackets
  const innerStalkCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.36, 0),
    new THREE.Vector3(0.06, 1.25, 0.05),
    new THREE.Vector3(-0.04, 2.25, 0.02),
    new THREE.Vector3(0.0, 2.95, 0),
  ]);
  const innerStalkGeo = new THREE.TubeGeometry(innerStalkCurve, 14, 0.085, 8, false);
  const whiplashBracketCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0.18, 0.36, 0),
    new THREE.Vector3(0.46, 0.72, 0),
    new THREE.Vector3(0.74, 0.86, 0),
  ]);
  const whiplashBracketGeo = new THREE.TubeGeometry(whiplashBracketCurve, 12, 0.042, 7, false);
  const budGeo = new THREE.SphereGeometry(0.11, 8, 6);

  const stalkSpecs: Array<{ x: number; dirX: number }> = [
    { x: -2.18, dirX: 1 },
    { x: 2.18, dirX: -1 },
    { x: -3.52, dirX: -1 },
    { x: 3.52, dirX: 1 },
    { x: -5.75, dirX: 1 },
    { x: 5.75, dirX: -1 },
  ];
  for (const s of stalkSpecs) {
    const isOuter = Math.abs(s.x) > 4.5;
    for (const cz of [-0.68, 0.68]) {
      b.add(
        'copper',
        innerStalkGeo,
        s.x,
        0,
        cz,
        0,
        0,
        0,
        s.dirX,
        isOuter ? 0.86 : 1.0,
        cz > 0 ? 1 : -1,
        false
      );
      b.add('brass', budGeo, s.x, isOuter ? 2.55 : 2.95, cz, 0, 0, 0, 1, 1.35, 1, false);
      if (Math.abs(s.x) < 3.0) {
        b.add(
          'copper',
          whiplashBracketGeo,
          s.x,
          2.92,
          cz > 0 ? 0.54 : -0.54,
          0,
          0,
          0,
          s.dirX,
          1,
          1,
          false
        );
      }
    }
  }
  innerStalkGeo.dispose();
  whiplashBracketGeo.dispose();
  budGeo.dispose();

  // 4. Delicate Upper Transom Peacock-Fan Wrought-Iron & Brass Tracery (strictly in arch crowns)
  const centerFanArc = new THREE.TorusGeometry(1.12, 0.032, 6, 18, Math.PI * 0.92);
  b.add('copper', centerFanArc, 0, 4.92, 0, 0, 0, Math.PI * 0.04, 1, 1, 1, true);
  b.add('brass', new THREE.TorusGeometry(0.32, 0.035, 6, 14), 0, 5.05, 0);
  const centerSpokeGeo = new THREE.CylinderGeometry(0.022, 0.022, 0.74, 8);
  for (let i = -3; i <= 3; i++) {
    const ang = (i / 3) * (Math.PI * 0.36);
    b.add(
      'brass',
      centerSpokeGeo,
      Math.sin(ang) * 0.72,
      5.05 + Math.cos(ang) * 0.72,
      0,
      0,
      0,
      -ang,
      1,
      1,
      1,
      false
    );
  }
  centerSpokeGeo.dispose();

  const sideSpokeGeo = new THREE.CylinderGeometry(0.018, 0.018, 0.48, 8);
  for (const side of [-1, 1] as const) {
    const sx = side * 4.65;
    b.add('copper', new THREE.TorusGeometry(0.62, 0.028, 6, 14, Math.PI * 0.88), sx, 3.88, 0, 0, 0, Math.PI * 0.06);
    for (let i = -2; i <= 2; i++) {
      const ang = (i / 2) * (Math.PI * 0.32);
      b.add(
        'brass',
        sideSpokeGeo,
        sx + Math.sin(ang) * 0.38,
        3.96 + Math.cos(ang) * 0.38,
        0,
        0,
        0,
        -ang,
        1,
        1,
        1,
        false
      );
    }
  }
  sideSpokeGeo.dispose();

  // 5. Embossed Botanical Crest Escutcheons, Side Medallions & Glowing Lotus Pier Finials
  for (const tz of [-0.66, 0.66]) {
    b.add('brass', new THREE.TorusGeometry(0.46, 0.06, 8, 18), 0, 6.82, tz);
    b.add('terracotta', new THREE.CylinderGeometry(0.38, 0.38, 0.06, 14), 0, 6.82, tz - Math.sign(tz) * 0.02, Math.PI / 2, 0, 0);
    b.add('brass', new THREE.SphereGeometry(0.14, 10, 8), 0, 6.82, tz + Math.sign(tz) * 0.03);
    for (const side of [-1, 1] as const) {
      const mx = side * 4.65;
      b.add('copper', new THREE.TorusGeometry(0.28, 0.045, 7, 16), mx, 5.20, tz);
      b.add('brass', new THREE.SphereGeometry(0.10, 8, 6), mx, 5.20, tz + Math.sign(tz) * 0.02);
    }
  }

  // Central botanical palmette crest + 2 outer lotus calyx frosted glassLit tulip lamps
  b.add('copper', new THREE.CylinderGeometry(0.22, 0.42, 0.36, 10), 0, 7.98, 0);
  b.add('brass', new THREE.CylinderGeometry(0.06, 0.16, 0.56, 8), 0, 8.38, 0);
  for (const side of [-1, 1] as const) {
    const px = side * 6.30;
    b.add('limestone', new THREE.BoxGeometry(0.84, 0.28, 0.84), px, 6.24, 0);
    b.add('copper', new THREE.CylinderGeometry(0.32, 0.18, 0.26, 10), px, 6.51, 0);
    b.add('glassLit', new THREE.SphereGeometry(0.28, 12, 10), px, 6.88, 0);
    b.add('brass', new THREE.ConeGeometry(0.30, 0.22, 10), px, 7.16, 0);
  }

  // 6. Suspended Art Nouveau Blossom Lanterns (central + side bays)
  b.add('iron', new THREE.CylinderGeometry(0.024, 0.024, 0.72, 6), 0, 5.42, 0);
  b.add('copper', new THREE.ConeGeometry(0.28, 0.22, 10), 0, 5.06, 0);
  b.add('glassLit', new THREE.CylinderGeometry(0.18, 0.12, 0.32, 10), 0, 4.82, 0);
  b.add('brass', new THREE.SphereGeometry(0.08, 8, 6), 0, 4.62, 0);
  for (const side of [-1, 1] as const) {
    const lx = side * 4.65;
    b.add('iron', new THREE.CylinderGeometry(0.02, 0.02, 0.46, 6), lx, 4.10, 0);
    b.add('copper', new THREE.ConeGeometry(0.20, 0.16, 8), lx, 3.86, 0);
    b.add('glassLit', new THREE.CylinderGeometry(0.13, 0.08, 0.24, 8), lx, 3.68, 0);
  }

  return b.finalize(regGeo);
}

function buildLowWallMeshes(
  style: CommonsLowWallStyle,
  wingType: CommonsWallWingType,
  regGeo: <T extends THREE.BufferGeometry>(g: T) => T
): MergedBucketMeshes {
  const b = new ArchGeometryBuilder();
  const wallLen = wingType === 'greek' ? 14.40 : 13.52;

  // Low masonry plinth, inset waist wall & projecting marble coping
  b.addBox('limestone', wallLen, 0.22, 0.54, 0, 0.11, 0);
  b.addBox(style === 'art_nouveau' ? 'terracotta' : 'limestone', wallLen - 0.04, 0.42, 0.42, 0, 0.43, 0);
  b.addBox('marble', wallLen, 0.10, 0.52, 0, 0.69, 0);

  // Two proud intermediate balustrade piers dividing the wing cleanly into 3 bays (bottom at +0.01 avoiding plinth coplanar)
  const pierXs = [-wallLen * 0.22, wallLen * 0.22];
  for (const px of pierXs) {
    b.addBox('limestone', 0.62, 1.13, 0.66, px, 0.575, 0);
    b.addBox('marble', 0.72, 0.12, 0.76, px, 1.20, 0);
    if (style === 'art_nouveau') {
      b.add('copper', new THREE.CylinderGeometry(0.16, 0.09, 0.18, 10), px, 1.34, 0);
      b.add('brass', new THREE.SphereGeometry(0.13, 10, 8), px, 1.48, 0);
    } else {
      b.add('brass', new THREE.SphereGeometry(0.17, 10, 8), px, 1.42, 0);
    }
  }

  // Three wrought-iron / verdigris botanical railing bays atop coping (y = 0.74..1.16)
  const bayStarts = [-wallLen * 0.5 + 0.14, pierXs[0] + 0.33, pierXs[1] + 0.33];
  const bayEnds = [pierXs[0] - 0.33, pierXs[1] - 0.33, wallLen * 0.5 - 0.14];
  const picketGeo = new THREE.CylinderGeometry(0.022, 0.022, 0.38, 6);
  const finialGeo = new THREE.ConeGeometry(0.036, 0.08, 6);
  const hoopGeo = new THREE.TorusGeometry(0.32, 0.024, 6, 12, Math.PI);
  const budGeo = new THREE.SphereGeometry(0.042, 6, 6);

  for (let bi = 0; bi < 3; bi++) {
    const x0 = bayStarts[bi];
    const x1 = bayEnds[bi];
    const bw = x1 - x0;
    const bc = (x0 + x1) * 0.5;
    if (bw < 0.6) continue;

    // Top & bottom iron rails (distinct depth 0.065 vs pickets 0.044)
    b.addBox(style === 'art_nouveau' ? 'copper' : 'iron', bw, 0.045, 0.065, bc, 1.14, 0);
    b.addBox(style === 'art_nouveau' ? 'copper' : 'iron', bw, 0.04, 0.065, bc, 0.76, 0);

    if (style === 'art_nouveau') {
      const hoopCount = Math.max(3, Math.floor(bw / 0.72));
      const step = bw / hoopCount;
      for (let hi = 0; hi < hoopCount; hi++) {
        const hx = x0 + (hi + 0.5) * step;
        b.add('copper', hoopGeo, hx, 0.77, 0, 0, 0, 0, (step * 0.46) / 0.32, 1, 1, false);
        b.add('brass', budGeo, hx, 1.10, 0, 0, 0, 0, 1, 1, 1, false);
        if (hi > 0) {
          b.add('copper', picketGeo, x0 + hi * step, 0.95, 0, 0, 0, 0, 1, 1, 1, false);
        }
      }
    } else {
      const pCount = Math.max(4, Math.floor(bw / 0.38));
      for (let pi = 0; pi < pCount; pi++) {
        const px = THREE.MathUtils.lerp(x0 + 0.14, x1 - 0.14, pi / Math.max(1, pCount - 1));
        b.add('iron', picketGeo, px, 0.95, 0, 0, 0, 0, 1, 1, 1, false);
        b.add('brass', finialGeo, px, 1.19, 0, 0, 0, 0, 1, 1, 1, false);
      }
    }
  }
  picketGeo.dispose();
  finialGeo.dispose();
  hoopGeo.dispose();
  budGeo.dispose();

  return b.finalize(regGeo);
}

function buildCornerPierMeshes(
  style: CommonsLowWallStyle,
  regGeo: <T extends THREE.BufferGeometry>(g: T) => T
): MergedBucketMeshes {
  const b = new ArchGeometryBuilder();
  b.addBox('limestone', 1.44, 0.26, 1.44, 0, 0.13, 0);
  b.addBox('marble', 1.32, 0.14, 1.32, 0, 0.33, 0);
  b.addBox(style === 'art_nouveau' ? 'terracotta' : 'limestone', 1.16, 0.86, 1.16, 0, 0.83, 0);
  b.addBox('marble', 1.36, 0.16, 1.36, 0, 1.34, 0);
  if (style === 'art_nouveau') {
    b.add('copper', new THREE.CylinderGeometry(0.32, 0.18, 0.30, 10), 0, 1.57, 0);
    b.add('glassLit', new THREE.SphereGeometry(0.24, 10, 8), 0, 1.88, 0);
    b.add('brass', new THREE.ConeGeometry(0.24, 0.20, 10), 0, 2.12, 0);
  } else {
    const urnPts = [
      new THREE.Vector2(0.0, 0.0),
      new THREE.Vector2(0.26, 0.0),
      new THREE.Vector2(0.14, 0.16),
      new THREE.Vector2(0.32, 0.52),
      new THREE.Vector2(0.22, 0.72),
      new THREE.Vector2(0.28, 0.80),
      new THREE.Vector2(0.18, 0.80),
    ];
    b.add('copper', new THREE.LatheGeometry(urnPts, 12), 0, 1.42, 0);
  }
  return b.finalize(regGeo);
}

function buildArtDecoInstallationMeshes(
  variant: ArtDecoInstallationStyle,
  regGeo: <T extends THREE.BufferGeometry>(g: T) => T
): MergedBucketMeshes {
  const b = new ArchGeometryBuilder();

  if (variant === 0) {
    // 0: Sunburst Ziggurat Obelisk
    b.add('stoneDark', new THREE.CylinderGeometry(5.35, 5.55, 0.24, 8), 0, 0.12, 0);
    b.add('limestone', new THREE.CylinderGeometry(4.45, 4.65, 0.22, 8), 0, 0.35, 0);
    b.add('marble', new THREE.CylinderGeometry(3.45, 3.65, 0.24, 8), 0, 0.58, 0);

    // 5-tier stepped Deco obelisk shaft with gilded corner fins & warm glassLit vertical flutes
    const tiers: Array<[number, number, number, ArchMaterialBucket]> = [
      [2.60, 0.70, 2.15, 'limestone'],
      [2.05, 2.15, 3.60, 'marble'],
      [1.56, 3.60, 5.20, 'limestone'],
      [1.14, 5.20, 6.80, 'marble'],
      [0.74, 6.80, 8.40, 'limestone'],
    ];
    for (const [w, y0, y1, mat] of tiers) {
      const h = y1 - y0;
      b.addBox(mat, w, h, w, 0, y0 + h * 0.5, 0);
      b.addBox('brass', w + 0.18, 0.08, w + 0.18, 0, y1 - 0.03, 0);
      b.addBox('brass', w * 0.22, h - 0.12, w + 0.10, 0, y0 + h * 0.5, 0);
      b.addBox('brass', w + 0.10, h - 0.16, w * 0.22, 0, y0 + h * 0.5, 0);
    }
    // Glowing corner frosted flutes
    for (const sx of [-1, 1] as const) {
      for (const sz of [-1, 1] as const) {
        b.addBox('glassLit', 0.16, 4.16, 0.16, sx * 0.88, 2.81, sz * 0.88);
      }
    }
    // Gleaming brass pyramidal pinnacle (y = 8.40..9.65)
    b.add('brass', new THREE.ConeGeometry(0.64, 1.25, 4), 0, 9.02, 0, 0, Math.PI / 4, 0);

    // Iconic Art Deco Sunburst Halo & 12 Non-overlapping Outer Rays (at y = 5.35)
    b.add('brass', new THREE.TorusGeometry(1.95, 0.09, 8, 24), 0, 5.35, 0);
    b.add('copper', new THREE.TorusGeometry(1.48, 0.065, 8, 24), 0, 5.35, 0);
    for (let r = 0; r < 12; r++) {
      const ang = (r / 12) * Math.PI * 2;
      const rayDepth = r % 2 === 0 ? 0.10 : 0.08;
      b.addBox(
        'brass',
        0.10,
        1.12,
        rayDepth,
        Math.sin(ang) * 2.08,
        5.35 + Math.cos(ang) * 2.08,
        0,
        0,
        0,
        -ang
      );
    }

    // 4 Diagonal stepped marble chevron corner plinths
    for (let i = 0; i < 4; i++) {
      const ang = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const px = Math.sin(ang) * 4.25;
      const pz = Math.cos(ang) * 4.25;
      b.addBox('marble', 0.92, 0.90, 0.92, px, 0.68, pz, 0, ang, 0);
      b.addBox('brass', 0.66, 0.72, 0.66, px, 1.49, pz, 0, ang, 0);
      b.add('glassLit', new THREE.SphereGeometry(0.24, 10, 8), px, 2.02, pz);
    }
  } else if (variant === 1) {
    // 1: Celestial Astrolabe & Winged Rings
    b.add('stoneDark', new THREE.CylinderGeometry(5.45, 5.65, 0.20, 32), 0, 0.10, 0);
    b.add('limestone', new THREE.CylinderGeometry(4.65, 4.82, 0.22, 32), 0, 0.31, 0);
    b.add('marble', new THREE.CylinderGeometry(3.75, 3.92, 0.22, 32), 0, 0.53, 0);
    b.addBox('brass', 7.2, 0.020, 0.14, 0, 0.654, 0);
    b.addBox('brass', 0.14, 0.020, 7.2, 0, 0.659, 0);

    // Central octagonal pier & 4 swept Deco fin buttresses
    b.add('limestone', new THREE.CylinderGeometry(1.18, 1.45, 1.42, 8), 0, 1.35, 0);
    b.add('brass', new THREE.CylinderGeometry(1.26, 1.26, 0.12, 8), 0, 2.08, 0);
    for (let i = 0; i < 4; i++) {
      const ang = (i / 4) * Math.PI * 2;
      const fx = Math.sin(ang) * 1.95;
      const fz = Math.cos(ang) * 1.95;
      b.addBox('marble', 0.42, 2.25, 1.38, fx, 1.75, fz, 0, ang, 0);
      b.addBox('brass', 0.48, 0.10, 1.44, fx, 2.88, fz, 0, ang, 0);
    }

    // Three interlocking tilted brass & verdigris astrolabe rings around glowing orb core (center y = 4.45)
    b.add('brass', new THREE.TorusGeometry(2.95, 0.11, 10, 32), 0, 4.45, 0, 0.34, 0.45, 0.2);
    b.add('copper', new THREE.TorusGeometry(2.38, 0.095, 10, 28), 0, 4.45, 0, -0.58, 0.92, -0.35);
    b.add('brass', new THREE.TorusGeometry(1.80, 0.085, 10, 24), 0, 4.45, 0, 1.02, -0.45, 0.6);
    b.add('glassLit', new THREE.SphereGeometry(0.58, 14, 12), 0, 4.45, 0);
    // Diagonal celestial meridian spear (6.2m long) piercing the orb core
    b.add('brass', new THREE.CylinderGeometry(0.055, 0.11, 6.2, 10), 0, 4.45, 0, 0.45, 0.35, -0.52);

    // 4 Perimeter Art Deco light bollards
    for (let i = 0; i < 4; i++) {
      const ang = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const bx = Math.sin(ang) * 4.95;
      const bz = Math.cos(ang) * 4.95;
      b.addBox('marble', 0.66, 0.85, 0.66, bx, 0.62, bz, 0, ang, 0);
      b.addBox('glassLit', 0.44, 0.38, 0.44, bx, 1.24, bz, 0, ang, 0);
      b.addBox('brass', 0.54, 0.08, 0.54, bx, 1.47, bz, 0, ang, 0);
    }
  } else {
    // 2: Tri-Winged Cascade Monolith
    b.add('stoneDark', new THREE.CylinderGeometry(5.40, 5.60, 0.22, 6), 0, 0.11, 0);
    b.add('limestone', new THREE.CylinderGeometry(4.55, 4.75, 0.22, 6), 0, 0.33, 0);
    b.add('marble', new THREE.CylinderGeometry(3.65, 3.85, 0.22, 6), 0, 0.55, 0);

    const wingHeights = [6.6, 7.7, 8.8];
    for (let w = 0; w < 3; w++) {
      const ang = (w / 3) * Math.PI * 2 + Math.PI / 6;
      const hOuter = wingHeights[w];
      const hInner = hOuter - 1.35;
      const cxOuter = Math.sin(ang) * 2.55;
      const czOuter = Math.cos(ang) * 2.55;
      const cxMid = Math.sin(ang) * 1.45;
      const czMid = Math.cos(ang) * 1.45;
      b.addBox('limestone', 0.78, hInner, 1.45, cxOuter, 0.67 + hInner * 0.5, czOuter, 0, ang, 0);
      b.addBox('marble', 0.68, hOuter, 1.25, cxMid, 0.65 + hOuter * 0.5, czMid, 0, ang, 0);
      b.addBox('copper', 0.84, 0.28, 1.32, cxMid, 0.65 + hOuter * 0.65, czMid, 0, ang, 0);
      b.addBox('brass', 0.88, 0.16, 1.36, cxMid, 0.65 + hOuter + 0.08, czMid, 0, ang, 0);
    }

    // Central fluted frosted-glass light spire + brass octahedron crown
    b.add('glassLit', new THREE.CylinderGeometry(0.46, 0.56, 6.6, 8), 0, 3.96, 0);
    for (let f = 0; f < 4; f++) {
      const fang = (f / 4) * Math.PI;
      b.addBox('brass', 0.14, 6.64 - f * 0.03, 1.18, 0, 4.04, 0, 0, fang, 0);
    }
    b.add('brass', new THREE.CylinderGeometry(0.68, 0.52, 0.34, 8), 0, 7.42, 0);
    b.add('brass', new THREE.OctahedronGeometry(0.55, 0), 0, 8.20, 0);
  }

  return b.finalize(regGeo);
}

function buildSunkenMeetingMeshes(
  regGeo: <T extends THREE.BufferGeometry>(g: T) => T
): MergedBucketMeshes {
  const b = new ArchGeometryBuilder();

  // 1. Recessed Court Floor Slab (top at y = -0.50, underside at y = -0.60, strictly above subway ceiling -0.65)
  b.addBox('limestone', 16.88, 0.10, 16.88, 0, -0.55, 0, 0, 0, 0, 12);

  // Dark slate courtyard border inlay strips (proud of -0.50 floor, underside clear at -0.506)
  for (const sgn of [-1, 1] as const) {
    b.addBox('stoneDark', 14.6, 0.014, 0.54, 0, -0.499, sgn * 7.05, 0, 0, 0, 8);
    b.addBox('stoneDark', 0.54, 0.014, 13.52, sgn * 7.05, -0.499, 0, 0, 0, 0, 8);
  }

  // Central inlaid octagonal marble medallion & brass compass star
  b.add('marble', new THREE.CylinderGeometry(3.25, 3.25, 0.014, 8), 0, -0.495, 0);
  const compRing = new THREE.TorusGeometry(3.25, 0.035, 6, 8);
  compRing.rotateX(Math.PI / 2);
  compRing.rotateY(Math.PI / 8);
  b.add('brass', compRing, 0, -0.490, 0);
  b.addBox('brass', 6.2, 0.012, 0.10, 0, -0.486, 0);
  b.addBox('brass', 0.10, 0.012, 6.2, 0, -0.481, 0);

  // 2. Central Low Octagonal Gathering Table & Glowing Frosted Lantern Brazier
  b.add('limestone', new THREE.CylinderGeometry(1.18, 1.32, 0.63, 8), 0, -0.195, 0);
  b.add('marble', new THREE.CylinderGeometry(1.42, 1.32, 0.14, 8), 0, 0.19, 0);
  b.add('brass', new THREE.CylinderGeometry(0.68, 0.76, 0.08, 10), 0, 0.30, 0);
  b.add('glassLit', new THREE.CylinderGeometry(0.42, 0.36, 0.34, 8), 0, 0.51, 0);
  b.add('brass', new THREE.CylinderGeometry(0.14, 0.56, 0.18, 8), 0, 0.76, 0);
  b.add('brass', new THREE.SphereGeometry(0.11, 8, 6), 0, 0.90, 0);

  // 3. Four Cardinal Wide Entrance Stairs (dir = 0..3 -> +Z, +X, -Z, -X) & Flanking Retaining Walls + Benches
  const rotateXZ = (lx: number, lz: number, rotY: number): [number, number] => {
    const c = Math.round(Math.cos(rotY));
    const s = Math.round(Math.sin(rotY));
    return [lx * c + lz * s, -lx * s + lz * c];
  };

  for (let side = 0; side < 4; side++) {
    const rotY = side * (Math.PI / 2);
    const placeBox = (
      mat: ArchMaterialBucket,
      w: number,
      h: number,
      d: number,
      lx: number,
      ly: number,
      lz: number
    ) => {
      const [wx, wz] = rotateXZ(lx, lz, rotY);
      b.addBox(mat, w, h, d, wx, ly, wz, 0, rotY, 0);
    };

    // 3 non-overlapping limestone stair treads across z in [7.20..8.385] ascending -0.50 -> +0.14
    placeBox('limestone', 4.40, 0.16, 0.39, 0, -0.42, 7.39);
    placeBox('limestone', 4.40, 0.32, 0.39, 0, -0.34, 7.79);
    placeBox('limestone', 4.40, 0.48, 0.39, 0, -0.26, 8.19);
    // Proud brass tread nosings
    placeBox('brass', 4.34, 0.016, 0.05, 0, -0.334, 7.215);
    placeBox('brass', 4.34, 0.016, 0.05, 0, -0.174, 7.615);
    placeBox('brass', 4.34, 0.016, 0.05, 0, -0.014, 8.015);

    // Flanking stepped cheek walls & inner newel orb pedestals (at lx = ±2.41)
    for (const cSide of [-1, 1] as const) {
      const cxCheek = cSide * 2.41;
      placeBox('limestone', 0.38, 0.88, 1.62, cxCheek, -0.06, 8.00);
      placeBox('marble', 0.46, 0.09, 1.70, cxCheek, 0.425, 8.00);
      placeBox('marble', 0.50, 0.57, 0.50, cxCheek, -0.225, 7.22);
      const [ox, oz] = rotateXZ(cxCheek, 7.22, rotY);
      b.add('brass', new THREE.SphereGeometry(0.18, 10, 8), ox, 0.21, oz);
    }

    // Left & Right retaining walls, rim parapets capping the sidewalk cutout & built-in mahogany benches
    for (const bSide of [-1, 1] as const) {
      const bxWall = bSide * 5.29;
      const bxBench = bSide * 4.95;
      placeBox('limestone', 5.30, 0.635, 0.36, bxWall, -0.1825, 8.19);
      placeBox('marble', 5.30, 0.31, 0.82, bxWall, 0.293, 8.36);
      placeBox('brass', 5.26, 0.06, 0.24, bxWall, 0.478, 8.36);

      // Mahogany & limestone built-in conversation bench tucked against retaining wall (stops at ±7.00, clear of corner return)
      placeBox('wood', 4.10, 0.08, 0.56, bxBench, -0.06, 7.66);
      placeBox('wood', 4.10, 0.40, 0.09, bxBench, 0.18, 7.92);
      placeBox('limestone', 0.28, 0.40, 0.48, bxBench - 1.45, -0.30, 7.66);
      placeBox('limestone', 0.28, 0.40, 0.48, bxBench + 1.45, -0.30, 7.66);
    }
  }

  // 4. Four Corner Rim Pier Pedestals & Urn Finials (at ±8.42, ±8.42) + 4 Inner Lamp Plinth Pads (±6.65)
  for (const sx of [-1, 1] as const) {
    for (const sz of [-1, 1] as const) {
      b.addBox('limestone', 0.92, 0.66, 0.92, sx * 8.42, 0.43, sz * 8.42);
      b.addBox('marble', 1.04, 0.12, 1.04, sx * 8.42, 0.82, sz * 8.42);
      b.add('brass', new THREE.SphereGeometry(0.24, 12, 10), sx * 8.42, 1.12, sz * 8.42);
      b.add('limestone', new THREE.CylinderGeometry(0.46, 0.52, 0.074, 8), sx * 6.65, -0.477, sz * 6.65);
    }
  }

  return b.finalize(regGeo);
}

export type ParkBenchStyle = 'classic' | 'double_planter' | 'paired_nook' | 'l_corner';
export type ConversationAreaStyle = 'pergola' | 'exedra' | 'bistro' | 'alcove';

function appendParkBenchToBuilder(
  b: ArchGeometryBuilder,
  cx: number,
  baseY: number,
  cz: number,
  rotY: number,
  len = 2.6
): void {
  const cos = Math.cos(rotY);
  const sin = Math.sin(rotY);
  const toWorld = (lx: number, lz: number): [number, number] => [
    cx + lx * cos + lz * sin,
    cz - lx * sin + lz * cos,
  ];
  const placeBox = (
    bucket: ArchMaterialBucket,
    w: number,
    h: number,
    d: number,
    lx: number,
    ly: number,
    lz: number,
    rx = 0
  ) => {
    const [wx, wz] = toWorld(lx, lz);
    b.addBox(bucket, w, h, d, wx, baseY + ly, wz, rx, rotY, 0, 5);
  };

  // 3 sculpted cast-iron leg frames (embedded 0.02 below baseY; uprights embedded 8mm into foot shoe)
  const legXs = [-len * 0.41, 0, len * 0.41];
  for (let i = 0; i < legXs.length; i++) {
    const ux = legXs[i];
    placeBox('iron', 0.1, 0.068, 0.58, ux, 0.014, 0.0);
    placeBox('iron', 0.062, 0.416, 0.062, ux, 0.244, 0.21);
    placeBox('iron', 0.062, 0.85, 0.062, ux, 0.468, -0.22, -0.13);
    placeBox('iron', 0.052, 0.05, 0.34, ux, 0.405, 0.0);
  }

  // 3 mahogany seat slats (strictly above leg tops at 0.452)
  for (const sz of [0.18, 0.01, -0.16]) {
    placeBox('wood', len, 0.042, 0.13, 0, 0.478, sz);
  }

  // 2 gently inclined mahogany backrest slats
  placeBox('wood', len, 0.135, 0.036, 0, 0.665, -0.22, -0.14);
  placeBox('wood', len, 0.135, 0.036, 0, 0.845, -0.252, -0.14);

  // End armrests & brass finials
  for (const side of [-1, 1] as const) {
    const ax = side * (len * 0.5 + 0.036);
    placeBox('iron', 0.048, 0.19, 0.44, ax, 0.57, 0.0);
    placeBox('brass', 0.064, 0.038, 0.5, ax, 0.692, 0.01);
    const [fx, fz] = toWorld(ax, 0.25);
    b.add('brass', new THREE.SphereGeometry(0.04, 8, 6), fx, baseY + 0.728, fz);
  }
}

function appendPlanterUrnToBuilder(
  b: ArchGeometryBuilder,
  cx: number,
  baseY: number,
  cz: number,
  scale = 1.0
): void {
  const s = scale;
  // Stepped limestone plinth embedded slightly below baseY (each tier embedded into previous)
  b.addBox('limestone', 0.92 * s, 0.14 * s, 0.92 * s, cx, baseY + 0.05 * s, cz, 0, 0, 0, 6);
  // Fluted planter bowl (embedded into plinth)
  b.add(
    'limestone',
    new THREE.CylinderGeometry(0.46 * s, 0.34 * s, 0.56 * s, 10),
    cx,
    baseY + 0.382 * s,
    cz
  );
  // Marble collar rim (embedded into bowl)
  b.add(
    'marble',
    new THREE.CylinderGeometry(0.51 * s, 0.47 * s, 0.11 * s, 10),
    cx,
    baseY + 0.698 * s,
    cz
  );
  // Dark soil bed (embedded into marble collar)
  b.add(
    'soil',
    new THREE.CylinderGeometry(0.42 * s, 0.4 * s, 0.065 * s, 10),
    cx,
    baseY + 0.736 * s,
    cz
  );
  // Sculpted trimmed topiary bush (2 stacked spheres)
  b.add('foliage', new THREE.SphereGeometry(0.42 * s, 10, 8), cx, baseY + 1.06 * s, cz);
  b.add('foliage', new THREE.SphereGeometry(0.26 * s, 8, 6), cx, baseY + 1.48 * s, cz);
}

function appendBistroTableToBuilder(
  b: ArchGeometryBuilder,
  cx: number,
  baseY: number,
  cz: number,
  radius = 0.64,
  withChessInlay = true
): void {
  // Cast-iron claw plinth & fluted column (embedded 10mm into plinth & brass collar)
  b.add('iron', new THREE.CylinderGeometry(0.24, 0.34, 0.09, 10), cx, baseY + 0.025, cz);
  b.add('iron', new THREE.CylinderGeometry(0.07, 0.095, 0.645, 10), cx, baseY + 0.376, cz);
  b.add('brass', new THREE.CylinderGeometry(0.14, 0.08, 0.085, 10), cx, baseY + 0.684, cz);
  // Circular marble tabletop + brass apron trim
  b.add('marble', new THREE.CylinderGeometry(radius, radius * 0.98, 0.056, 16), cx, baseY + 0.74, cz);
  b.add('brass', new THREE.TorusGeometry(radius + 0.005, 0.018, 6, 20), cx, baseY + 0.74, cz, Math.PI / 2, 0, 0);
  if (withChessInlay) {
    // Raised brass-framed dark stone chessboard plaque (each layer embedded 4-5mm into layer below)
    b.addBox('brass', 0.48, 0.018, 0.48, cx, baseY + 0.772, cz, 0, Math.PI / 4, 0, 4);
    b.addBox('stoneDark', 0.42, 0.02, 0.42, cx, baseY + 0.786, cz, 0, Math.PI / 4, 0, 4);
  }
}

function buildParkBenchMeshes(
  style: ParkBenchStyle,
  regGeo: <T extends THREE.BufferGeometry>(g: T) => T
): MergedBucketMeshes {
  const b = new ArchGeometryBuilder();
  if (style === 'classic') {
    appendParkBenchToBuilder(b, 0, 0, 0, 0, 2.6);
  } else if (style === 'double_planter') {
    // Raised limestone & marble planter spine separating two back-to-back promenade benches
    b.addBox('limestone', 2.9, 0.56, 0.72, 0, 0.26, 0, 0, 0, 0, 6);
    b.addBox('marble', 3.04, 0.11, 0.84, 0, 0.582, 0, 0, 0, 0, 6);
    b.addBox('soil', 2.66, 0.06, 0.52, 0, 0.628, 0, 0, 0, 0, 4);
    // 3 sculpted cypress shrubs along the spine
    for (const sx of [-0.9, 0, 0.9]) {
      const r = sx === 0 ? 0.36 : 0.3;
      b.add('foliage', new THREE.SphereGeometry(r, 9, 7), sx, 0.9 + (sx === 0 ? 0.06 : 0), 0);
    }
    for (const sx of [-1.42, 1.42]) {
      b.add('brass', new THREE.SphereGeometry(0.11, 8, 6), sx, 0.74, 0);
    }
    appendParkBenchToBuilder(b, 0, 0, 0.78, 0, 2.55);
    appendParkBenchToBuilder(b, 0, 0, -0.78, Math.PI, 2.55);
  } else if (style === 'paired_nook') {
    // Intimate travertine runner with marble end curb trims (overlapping cleanly by 3cm, distinct Y)
    b.addBox('travertine', 3.4, 0.06, 4.4, 0, 0.01, 0, 0, 0, 0, 8);
    b.addBox('marble', 3.52, 0.052, 0.18, 0, 0.011, 2.24, 0, 0, 0, 6);
    b.addBox('marble', 3.52, 0.052, 0.18, 0, 0.011, -2.24, 0, 0, 0, 6);
    appendParkBenchToBuilder(b, 0, 0.04, -1.62, 0, 2.55);
    appendParkBenchToBuilder(b, 0, 0.04, 1.62, Math.PI, 2.55);
    appendBistroTableToBuilder(b, 0, 0.04, 0, 0.56, true);
  } else {
    // 'l_corner': L-shaped conversation benches framing a corner planter urn & round side table
    b.addBox('travertine', 3.8, 0.06, 3.8, 0, 0.01, 0, 0, 0, 0, 8);
    appendPlanterUrnToBuilder(b, -1.25, 0.04, -1.25, 0.95);
    appendParkBenchToBuilder(b, 0.45, 0.04, -1.25, 0, 2.35);
    appendParkBenchToBuilder(b, -1.25, 0.04, 0.45, Math.PI / 2, 2.35);
    appendBistroTableToBuilder(b, 0.45, 0.04, 0.45, 0.54, false);
  }
  return b.finalize(regGeo);
}

function buildConversationAreaMeshes(
  style: ConversationAreaStyle,
  regGeo: <T extends THREE.BufferGeometry>(g: T) => T
): MergedBucketMeshes {
  const b = new ArchGeometryBuilder();
  const PAD_TOP = 0.044;

  if (style === 'pergola') {
    // 1. Octagonal travertine dais + marble border curb
    b.add('travertine', new THREE.CylinderGeometry(4.55, 4.72, 0.064, 8), 0, 0.012, 0, 0, Math.PI / 8, 0);
    b.add('marble', new THREE.TorusGeometry(4.58, 0.055, 6, 8), 0, 0.036, 0, Math.PI / 2, 0, Math.PI / 8);

    // 2. 4 Fluted cast-iron & brass pergola corner columns + open bronze/verdigris trellis canopy
    for (const sx of [-1, 1] as const) {
      for (const sz of [-1, 1] as const) {
        const px = sx * 2.75;
        const pz = sz * 2.75;
        b.addBox('marble', 0.62, 0.34, 0.62, px, PAD_TOP + 0.15, pz, 0, 0, 0, 5);
        b.addBox('limestone', 0.48, 0.14, 0.48, px, PAD_TOP + 0.37, pz, 0, 0, 0, 5);
        b.add('iron', new THREE.CylinderGeometry(0.11, 0.14, 2.7, 10), px, PAD_TOP + 1.76, pz);
        b.add('brass', new THREE.CylinderGeometry(0.19, 0.12, 0.2, 10), px, PAD_TOP + 3.16, pz);
      }
    }
    // Perimeter pergola beams (4 sides; Z-beams inset slightly in Y so no coplanar cross-joint)
    for (const sz of [-2.75, 2.75]) {
      b.addBox('copper', 6.18, 0.24, 0.24, 0, PAD_TOP + 3.35, sz, 0, 0, 0, 8);
      b.addBox('brass', 6.26, 0.065, 0.28, 0, PAD_TOP + 3.49, sz, 0, 0, 0, 8);
    }
    for (const sx of [-2.75, 2.75]) {
      b.addBox('copper', 0.24, 0.22, 5.24, sx, PAD_TOP + 3.35, 0, 0, 0, 0, 8);
      b.addBox('brass', 0.28, 0.055, 5.2, sx, PAD_TOP + 3.49, 0, 0, 0, 0, 8);
    }
    // Overhead trellis cross-rafters
    for (let i = -3; i <= 3; i++) {
      b.addBox('wood', 0.09, 0.14, 5.38, i * 0.78, PAD_TOP + 3.58, 0, 0, 0, 0, 6);
    }
    // Central hanging warm Art Deco lantern
    b.add('brass', new THREE.CylinderGeometry(0.025, 0.025, 0.62, 6), 0, PAD_TOP + 3.24, 0);
    b.add('copper', new THREE.ConeGeometry(0.32, 0.18, 8), 0, PAD_TOP + 2.94, 0);
    b.add('glassLit', new THREE.SphereGeometry(0.22, 10, 8), 0, PAD_TOP + 2.74, 0);
    b.add('brass', new THREE.ConeGeometry(0.11, 0.12, 8), 0, PAD_TOP + 2.5, 0, Math.PI, 0, 0);

    // 3. 4 Inward-facing park benches + central parlor table
    appendParkBenchToBuilder(b, 0, PAD_TOP, -2.55, 0, 2.5);
    appendParkBenchToBuilder(b, 0, PAD_TOP, 2.55, Math.PI, 2.5);
    appendParkBenchToBuilder(b, -2.55, PAD_TOP, 0, Math.PI / 2, 2.5);
    appendParkBenchToBuilder(b, 2.55, PAD_TOP, 0, -Math.PI / 2, 2.5);
    appendBistroTableToBuilder(b, 0, PAD_TOP, 0, 0.88, true);
  } else if (style === 'exedra') {
    // 1. Circular travertine medallion
    b.add('travertine', new THREE.CylinderGeometry(4.7, 4.88, 0.064, 20), 0, 0.012, 0);
    b.add('marble', new THREE.TorusGeometry(4.72, 0.055, 6, 24), 0, 0.036, 0, Math.PI / 2, 0, 0);

    // 2. Central stepped circular planter with layered cypress centerpiece & boxwood ring
    b.add('limestone', new THREE.CylinderGeometry(1.94, 2.02, 0.64, 16), 0, PAD_TOP + 0.3, 0);
    b.add('marble', new THREE.CylinderGeometry(2.08, 1.98, 0.12, 16), 0, PAD_TOP + 0.662, 0);
    b.add('soil', new THREE.CylinderGeometry(1.82, 1.8, 0.06, 16), 0, PAD_TOP + 0.71, 0);
    // Tall central sculpted cypress tree (trunk + 3 tapered foliage tiers)
    b.add('wood', new THREE.CylinderGeometry(0.14, 0.2, 0.9, 8), 0, PAD_TOP + 1.08, 0);
    b.add('foliage', new THREE.ConeGeometry(1.05, 1.35, 10), 0, PAD_TOP + 1.85, 0);
    b.add('foliage', new THREE.ConeGeometry(0.82, 1.25, 10), 0, PAD_TOP + 2.55, 0);
    b.add('foliage', new THREE.ConeGeometry(0.52, 1.05, 10), 0, PAD_TOP + 3.22, 0);
    // 4 low flanking boxwood spheres & brass rim spheres
    for (let i = 0; i < 4; i++) {
      const ang = (i / 4) * Math.PI * 2;
      b.add('foliage', new THREE.SphereGeometry(0.46, 9, 7), Math.cos(ang) * 1.18, PAD_TOP + 1.02, Math.sin(ang) * 1.18);
      const bAng = ang + Math.PI / 4;
      b.add('brass', new THREE.SphereGeometry(0.1, 8, 6), Math.cos(bAng) * 1.96, PAD_TOP + 0.78, Math.sin(bAng) * 1.96);
    }

    // 3. 4 Radially arranged park benches around the planter + 2 companion urns
    for (let i = 0; i < 4; i++) {
      const ang = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const r = 3.28;
      appendParkBenchToBuilder(b, Math.sin(ang) * r, PAD_TOP, Math.cos(ang) * r, ang, 2.35);
    }
    appendPlanterUrnToBuilder(b, -3.75, PAD_TOP, 0, 0.85);
    appendPlanterUrnToBuilder(b, 3.75, PAD_TOP, 0, 0.85);
  } else if (style === 'bistro') {
    // 1. Rectangular travertine & marble-bordered terrace pad (cleanly staggered borders, zero coplanar)
    b.addBox('travertine', 7.8, 0.064, 6.2, 0, 0.012, 0, 0, 0, 0, 10);
    for (const sz of [-3.14, 3.14]) {
      b.addBox('marble', 8.08, 0.056, 0.18, 0, 0.014, sz, 0, 0, 0, 8);
    }
    for (const sx of [-3.94, 3.94]) {
      b.addBox('marble', 0.18, 0.048, 6.14, sx, 0.014, 0, 0, 0, 0, 8);
    }

    // 2. Twin Parisian chess tables flanked by 4 face-to-face conversation benches
    for (const tx of [-1.92, 1.92]) {
      appendBistroTableToBuilder(b, tx, PAD_TOP, 0, 0.68, true);
      appendParkBenchToBuilder(b, tx, PAD_TOP, -1.55, 0, 2.45);
      appendParkBenchToBuilder(b, tx, PAD_TOP, 1.55, Math.PI, 2.45);
    }
    // 4 Corner limestone planter urns
    for (const sx of [-3.42, 3.42]) {
      for (const sz of [-2.58, 2.58]) {
        appendPlanterUrnToBuilder(b, sx, PAD_TOP, sz, 0.82);
      }
    }
  } else {
    // 'alcove': Two opposing curved low-wall limestone alcoves + central brass armillary sundial
    b.add('travertine', new THREE.CylinderGeometry(4.65, 4.82, 0.064, 16), 0, 0.012, 0);
    b.add('marble', new THREE.TorusGeometry(4.68, 0.055, 6, 20), 0, 0.036, 0, Math.PI / 2, 0, 0);

    // Two opposing 3-segment dwarf balustrade alcove walls (north & south) cradling 4 angled benches
    for (const side of [-1, 1] as const) {
      const baseRot = side < 0 ? 0 : Math.PI;
      for (const seg of [-1, 0, 1] as const) {
        const ang = baseRot + seg * 0.48;
        const rWall = 3.72;
        const wx = Math.sin(ang) * rWall;
        const wz = -Math.cos(ang) * rWall;
        // Stagger center segment vertically by 12mm so angled joints never share horizontal planes
        const segBump = seg === 0 ? 0.012 : 0.0;
        b.addBox('limestone', 1.78, 0.86, 0.34, wx, PAD_TOP + 0.41 + segBump, wz, 0, -ang, 0, 6);
        b.addBox('marble', 1.86, 0.12, 0.46, wx, PAD_TOP + 0.885 + segBump, wz, 0, -ang, 0, 6);
      }
      // End pier finials on each alcove crescent (distinct bottom & top Y from wall segments)
      for (const endSign of [-1, 1] as const) {
        const ang = baseRot + endSign * 0.75;
        const ex = Math.sin(ang) * 3.72;
        const ez = -Math.cos(ang) * 3.72;
        b.addBox('limestone', 0.56, 1.08, 0.56, ex, PAD_TOP + 0.515, ez, 0, -ang, 0, 5);
        b.addBox('marble', 0.64, 0.12, 0.64, ex, PAD_TOP + 1.092, ez, 0, -ang, 0, 5);
        b.add('brass', new THREE.SphereGeometry(0.16, 10, 8), ex, PAD_TOP + 1.28, ez);
      }
      // 2 inward-facing benches tucked neatly inside each crescent alcove (staggered 5mm so ends never share plane)
      for (const bSign of [-1, 1] as const) {
        const bAng = baseRot + bSign * 0.42;
        const rBench = 2.75;
        const bx = Math.sin(bAng) * rBench;
        const bz = -Math.cos(bAng) * rBench;
        appendParkBenchToBuilder(b, bx, PAD_TOP + (bSign > 0 ? 0.005 : 0), bz, -bAng, 1.85);
      }
    }

    // Central fluted marble pedestal & gleaming brass armillary sphere (embedded stacked tiers)
    b.add('limestone', new THREE.CylinderGeometry(0.86, 0.96, 0.18, 12), 0, PAD_TOP + 0.07, 0);
    b.add('marble', new THREE.CylinderGeometry(0.42, 0.52, 0.99, 12), 0, PAD_TOP + 0.64, 0);
    b.add('marble', new THREE.CylinderGeometry(0.62, 0.48, 0.16, 12), 0, PAD_TOP + 1.19, 0);
    const armY = PAD_TOP + 1.96;
    b.add('copper', new THREE.CylinderGeometry(0.08, 0.14, 0.27, 10), 0, PAD_TOP + 1.38, 0);
    b.add('brass', new THREE.TorusGeometry(0.58, 0.036, 8, 22), 0, armY, 0, 0, 0, 0);
    b.add('brass', new THREE.TorusGeometry(0.54, 0.032, 8, 22), 0, armY, 0, Math.PI / 2, 0.38, 0);
    b.add('copper', new THREE.TorusGeometry(0.5, 0.03, 8, 22), 0, armY, 0, 0.45, Math.PI / 3, 0.25);
    b.add('brass', new THREE.CylinderGeometry(0.022, 0.022, 1.48, 6), 0, armY, 0, 0, 0, -0.58);
    b.add('brass', new THREE.SphereGeometry(0.11, 10, 8), 0, armY, 0);
  }

  return b.finalize(regGeo);
}

function buildQuadPavilionMeshes(
  regGeo: <T extends THREE.BufferGeometry>(g: T) => T
): MergedBucketMeshes {
  const b = new ArchGeometryBuilder();

  // Stepped circular marble & travertine rotunda dais
  b.add('limestone', new THREE.CylinderGeometry(5.25, 5.42, 0.08, 24), 0, 0.02, 0);
  b.add('travertine', new THREE.CylinderGeometry(4.65, 4.72, 0.048, 24), 0, 0.064, 0);
  const DTOP = 0.088;

  // 8 Fluted rotunda columns arranged on diagonals/octants (embedded stacked tiers)
  for (let i = 0; i < 8; i++) {
    const ang = (i / 8) * Math.PI * 2 + Math.PI / 8;
    const r = 4.08;
    const px = Math.sin(ang) * r;
    const pz = Math.cos(ang) * r;
    b.add('marble', new THREE.CylinderGeometry(0.24, 0.28, 0.34, 10), px, DTOP + 0.15, pz);
    b.add('iron', new THREE.CylinderGeometry(0.12, 0.15, 3.16, 10), px, DTOP + 1.87, pz);
    b.add('brass', new THREE.CylinderGeometry(0.22, 0.14, 0.22, 10), px, DTOP + 3.51, pz);
  }

  // Ring entablature & open-ribbed verdigris copper dome cupola
  b.add('limestone', new THREE.TorusGeometry(4.08, 0.2, 8, 24), 0, DTOP + 3.74, 0, Math.PI / 2, 0, 0);
  b.add('brass', new THREE.TorusGeometry(4.24, 0.055, 6, 24), 0, DTOP + 3.92, 0, Math.PI / 2, 0, 0);
  b.add('copper', new THREE.TorusGeometry(2.85, 0.11, 6, 20), 0, DTOP + 4.65, 0, Math.PI / 2, 0, 0);
  b.add('copper', new THREE.CylinderGeometry(0.75, 0.95, 0.24, 12), 0, DTOP + 5.15, 0);
  b.add('brass', new THREE.ConeGeometry(0.32, 0.72, 10), 0, DTOP + 5.62, 0);
  for (let i = 0; i < 8; i++) {
    const ang = (i / 8) * Math.PI * 2 + Math.PI / 8;
    const rx = Math.sin(ang) * 2.4;
    const rz = Math.cos(ang) * 2.4;
    b.addBox('copper', 0.13, 0.14, 3.55, rx, DTOP + 4.46, rz, 0.39, ang, 0, 6);
  }
  // Central pendant lantern
  b.add('brass', new THREE.CylinderGeometry(0.03, 0.03, 1.45, 6), 0, DTOP + 4.35, 0);
  b.add('copper', new THREE.ConeGeometry(0.38, 0.22, 10), 0, DTOP + 3.62, 0);
  b.add('glassLit', new THREE.SphereGeometry(0.26, 10, 8), 0, DTOP + 3.38, 0);

  // 4 Inward-facing diagonal park benches + central compass table
  for (let i = 0; i < 4; i++) {
    const ang = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const r = 2.95;
    appendParkBenchToBuilder(b, Math.sin(ang) * r, DTOP, Math.cos(ang) * r, ang + Math.PI, 2.2);
  }
  appendBistroTableToBuilder(b, 0, DTOP, 0, 0.95, true);

  return b.finalize(regGeo);
}

export type CommonsArchStyle = 'greek' | 'italianate' | 'art_nouveau';
export type CommonsLowWallStyle = 'classical' | 'art_nouveau';
export type CommonsWallWingType = 'greek' | 'triple';
export type ArtDecoInstallationStyle = 0 | 1 | 2;

export type LocalBoxToWorldAABBFn = (
  cx: number,
  cz: number,
  rotSteps: number,
  lx: number,
  lz: number,
  halfW: number,
  halfD: number,
  maxY: number,
  minY?: number
) => CollisionBox;

export type PushStaticBoxCasterFn = (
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
) => void;

export type PushStaticPrismCasterFn = (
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
) => void;

export interface CommonsArchLibrary {
  greekMeshes: MergedBucketMeshes;
  italianateMeshes: MergedBucketMeshes;
  artNouveauMeshes: MergedBucketMeshes;
  fountainMeshes: MergedBucketMeshes;
  instantiateArch: (style: CommonsArchStyle, mats: MaterialLibrary, castShadow: boolean) => THREE.Group;
  instantiateFountain: (mats: MaterialLibrary, castShadow: boolean) => THREE.Group;
  instantiateLowWall: (
    style: CommonsLowWallStyle,
    wingType: CommonsWallWingType,
    mats: MaterialLibrary,
    castShadow: boolean
  ) => THREE.Group;
  instantiateCornerPier: (
    style: CommonsLowWallStyle,
    mats: MaterialLibrary,
    castShadow: boolean
  ) => THREE.Group;
  instantiateArtDeco: (
    variant: ArtDecoInstallationStyle,
    mats: MaterialLibrary,
    castShadow: boolean
  ) => THREE.Group;
  instantiateSunkenMeeting: (mats: MaterialLibrary, castShadow: boolean) => THREE.Group;
  pushArchColliders: (
    style: CommonsArchStyle,
    colliders: CollisionBox[],
    cx: number,
    cz: number,
    blockRotSteps: number,
    archX: number,
    archZ: number,
    archRotY: number,
    localBoxToWorldAABB: LocalBoxToWorldAABBFn
  ) => void;
  pushLowWallColliders: (
    wingType: CommonsWallWingType,
    colliders: CollisionBox[],
    cx: number,
    cz: number,
    blockRotSteps: number,
    wallX: number,
    wallZ: number,
    wallRotY: number,
    localBoxToWorldAABB: LocalBoxToWorldAABBFn
  ) => void;
  pushCornerPierColliders: (
    colliders: CollisionBox[],
    cx: number,
    cz: number,
    blockRotSteps: number,
    px: number,
    pz: number,
    localBoxToWorldAABB: LocalBoxToWorldAABBFn
  ) => void;
  pushArtDecoColliders: (
    variant: ArtDecoInstallationStyle,
    colliders: CollisionBox[],
    cx: number,
    cz: number,
    blockRotSteps: number,
    localBoxToWorldAABB: LocalBoxToWorldAABBFn
  ) => void;
  pushSunkenMeetingColliders: (
    colliders: CollisionBox[],
    cx: number,
    cz: number,
    blockRotSteps: number,
    localBoxToWorldAABB: LocalBoxToWorldAABBFn
  ) => void;
  pushArchShadowCasters: (
    style: CommonsArchStyle,
    casters: StaticShadowCaster[],
    cx: number,
    cz: number,
    blockRotSteps: number,
    archX: number,
    baseY: number,
    archZ: number,
    archRotY: number,
    pushBox: PushStaticBoxCasterFn,
    pushPrism: PushStaticPrismCasterFn
  ) => void;
  pushLowWallShadowCasters: (
    wingType: CommonsWallWingType,
    casters: StaticShadowCaster[],
    cx: number,
    cz: number,
    blockRotSteps: number,
    wallX: number,
    baseY: number,
    wallZ: number,
    wallRotY: number,
    pushBox: PushStaticBoxCasterFn
  ) => void;
  pushCornerPierShadowCasters: (
    casters: StaticShadowCaster[],
    cx: number,
    cz: number,
    blockRotSteps: number,
    px: number,
    baseY: number,
    pz: number,
    pushBox: PushStaticBoxCasterFn
  ) => void;
  pushArtDecoShadowCasters: (
    variant: ArtDecoInstallationStyle,
    casters: StaticShadowCaster[],
    cx: number,
    cz: number,
    blockRotSteps: number,
    baseY: number,
    pushBox: PushStaticBoxCasterFn,
    pushPrism: PushStaticPrismCasterFn
  ) => void;
  pushSunkenMeetingShadowCasters: (
    casters: StaticShadowCaster[],
    cx: number,
    cz: number,
    blockRotSteps: number,
    pushBox: PushStaticBoxCasterFn
  ) => void;
  pushFountainShadowCasters: (
    casters: StaticShadowCaster[],
    cx: number,
    cz: number,
    blockRotSteps: number,
    baseY: number,
    pushPrism: PushStaticPrismCasterFn
  ) => void;
  instantiateParkBench: (
    style: ParkBenchStyle,
    mats: MaterialLibrary,
    castShadow: boolean
  ) => THREE.Group;
  instantiateConversationArea: (
    style: ConversationAreaStyle,
    mats: MaterialLibrary,
    castShadow: boolean
  ) => THREE.Group;
  instantiateQuadPavilion: (mats: MaterialLibrary, castShadow: boolean) => THREE.Group;
  pushParkBenchColliders: (
    style: ParkBenchStyle,
    colliders: CollisionBox[],
    cx: number,
    cz: number,
    blockRotSteps: number,
    bx: number,
    bz: number,
    rotY: number,
    localBoxToWorldAABB: LocalBoxToWorldAABBFn
  ) => void;
  pushConversationAreaColliders: (
    style: ConversationAreaStyle,
    colliders: CollisionBox[],
    cx: number,
    cz: number,
    blockRotSteps: number,
    ax: number,
    az: number,
    rotY: number,
    localBoxToWorldAABB: LocalBoxToWorldAABBFn
  ) => void;
  pushQuadPavilionColliders: (
    colliders: CollisionBox[],
    cx: number,
    cz: number,
    px: number,
    pz: number,
    localBoxToWorldAABB: LocalBoxToWorldAABBFn
  ) => void;
  pushParkBenchShadowCasters: (
    style: ParkBenchStyle,
    casters: StaticShadowCaster[],
    cx: number,
    cz: number,
    blockRotSteps: number,
    bx: number,
    baseY: number,
    bz: number,
    rotY: number,
    pushBox: PushStaticBoxCasterFn
  ) => void;
  pushConversationAreaShadowCasters: (
    style: ConversationAreaStyle,
    casters: StaticShadowCaster[],
    cx: number,
    cz: number,
    blockRotSteps: number,
    ax: number,
    baseY: number,
    az: number,
    rotY: number,
    pushBox: PushStaticBoxCasterFn,
    pushPrism: PushStaticPrismCasterFn
  ) => void;
  pushQuadPavilionShadowCasters: (
    casters: StaticShadowCaster[],
    cx: number,
    cz: number,
    px: number,
    baseY: number,
    pz: number,
    pushBox: PushStaticBoxCasterFn,
    pushPrism: PushStaticPrismCasterFn
  ) => void;
}

export function createCommonsArchLibrary(
  regGeo: <T extends THREE.BufferGeometry>(g: T) => T,
  fountainParticles?: FountainParticleLibrary
): CommonsArchLibrary {
  const greekMeshes = buildGreekArchMeshes(regGeo);
  const italianateMeshes = buildItalianateArchMeshes(regGeo);
  const artNouveauMeshes = buildArtNouveauArchMeshes(regGeo);
  const fountainMeshes = buildGrandFountainMeshes(regGeo);

  const lowWallClassicalGreek = buildLowWallMeshes('classical', 'greek', regGeo);
  const lowWallClassicalTriple = buildLowWallMeshes('classical', 'triple', regGeo);
  const lowWallArtNouveauGreek = buildLowWallMeshes('art_nouveau', 'greek', regGeo);
  const lowWallArtNouveauTriple = buildLowWallMeshes('art_nouveau', 'triple', regGeo);
  const cornerPierClassical = buildCornerPierMeshes('classical', regGeo);
  const cornerPierArtNouveau = buildCornerPierMeshes('art_nouveau', regGeo);

  const artDecoMeshes: Record<ArtDecoInstallationStyle, MergedBucketMeshes> = {
    0: buildArtDecoInstallationMeshes(0, regGeo),
    1: buildArtDecoInstallationMeshes(1, regGeo),
    2: buildArtDecoInstallationMeshes(2, regGeo),
  };
  const sunkenMeetingMeshes = buildSunkenMeetingMeshes(regGeo);

  const parkBenchMeshes: Record<ParkBenchStyle, MergedBucketMeshes> = {
    classic: buildParkBenchMeshes('classic', regGeo),
    double_planter: buildParkBenchMeshes('double_planter', regGeo),
    paired_nook: buildParkBenchMeshes('paired_nook', regGeo),
    l_corner: buildParkBenchMeshes('l_corner', regGeo),
  };
  const conversationAreaMeshes: Record<ConversationAreaStyle, MergedBucketMeshes> = {
    pergola: buildConversationAreaMeshes('pergola', regGeo),
    exedra: buildConversationAreaMeshes('exedra', regGeo),
    bistro: buildConversationAreaMeshes('bistro', regGeo),
    alcove: buildConversationAreaMeshes('alcove', regGeo),
  };
  const quadPavilionMeshes = buildQuadPavilionMeshes(regGeo);

  // Shared watertight shadow occluder templates
  const greekColOccluder = createClosedPrismOccluderTemplate(0.32, 0.36, 4.95, 10);
  const greekUrnOccluder = createClosedPrismOccluderTemplate(0.28, 0.2, 0.94, 8);
  const greekPedimentOccluder = createTriangularPrismOccluderTemplate();
  const italColonnetteOccluder = createClosedPrismOccluderTemplate(0.15, 0.17, 2.35, 8);
  const italUrnOccluder = createClosedPrismOccluderTemplate(0.26, 0.18, 0.76, 8);
  const artNouveauFinialOccluder = createClosedPrismOccluderTemplate(0.22, 0.26, 0.96, 8);

  const fntStepsOccluder = createClosedPrismOccluderTemplate(9.0, 9.45, 0.36, 14);
  const fntBasinWallOccluder = createClosedPrismOccluderTemplate(8.46, 8.5, 0.82, 16);
  const fntRimPierOccluder = createClosedPrismOccluderTemplate(0.58, 0.62, 1.08, 4);
  const fntCenterPierOccluder = createClosedPrismOccluderTemplate(1.42, 2.68, 2.15, 8);
  const fntLowerBowlOccluder = createClosedPrismOccluderTemplate(3.88, 1.48, 0.86, 14);
  const fntMidStemOccluder = createClosedPrismOccluderTemplate(0.92, 1.02, 1.9, 10);
  const fntUpperBowlOccluder = createClosedPrismOccluderTemplate(2.18, 0.92, 0.78, 12);
  const fntFinialPedOccluder = createClosedPrismOccluderTemplate(0.48, 0.68, 1.15, 8);
  const fntFinialCapOccluder = createClosedPrismOccluderTemplate(0.14, 0.56, 1.25, 8);

  const decoDaisOccluder = createClosedPrismOccluderTemplate(5.3, 5.5, 0.56, 10);
  const decoPierOccluder = createClosedPrismOccluderTemplate(1.2, 1.45, 1.5, 8);

  const exedraPlanterOccluder = createClosedPrismOccluderTemplate(2.0, 2.04, 0.72, 12);
  const exedraCypressOccluder = createClosedPrismOccluderTemplate(0.18, 1.02, 2.65, 8);
  const pergolaColOccluder = createClosedPrismOccluderTemplate(0.16, 0.22, 3.25, 8);
  const bistroTableOccluder = createClosedPrismOccluderTemplate(0.68, 0.64, 0.78, 10);
  const armillaryPedOccluder = createClosedPrismOccluderTemplate(0.54, 0.86, 1.35, 10);
  const quadColOccluder = createClosedPrismOccluderTemplate(0.16, 0.22, 3.55, 8);
  const quadDomeCapOccluder = createClosedPrismOccluderTemplate(0.85, 2.65, 1.35, 10);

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
      wood: mats.mahoganyWood,
      travertine: mats.romanTravertine,
      foliage: mats.cypressFoliage,
      soil: mats.yardDirt,
    };

    (Object.keys(bucketMap) as ArchMaterialBucket[]).forEach((bucket) => {
      const geo = bucketMap[bucket];
      if (!geo) return;
      const mesh = new THREE.Mesh(geo, matMap[bucket]);
      const isGlassLit = bucket === 'glassLit';
      mesh.castShadow = castShadow && !isGlassLit && bucket !== 'water';
      mesh.receiveShadow = !isGlassLit;
      group.add(mesh);
    });
    return group;
  };

  const instantiateArch = (
    style: CommonsArchStyle,
    mats: MaterialLibrary,
    castShadow: boolean
  ): THREE.Group => {
    const map =
      style === 'greek'
        ? greekMeshes
        : style === 'italianate'
          ? italianateMeshes
          : artNouveauMeshes;
    return instantiateBuckets(map, mats, castShadow);
  };

  const instantiateLowWall = (
    style: CommonsLowWallStyle,
    wingType: CommonsWallWingType,
    mats: MaterialLibrary,
    castShadow: boolean
  ): THREE.Group => {
    const map =
      style === 'art_nouveau'
        ? wingType === 'greek'
          ? lowWallArtNouveauGreek
          : lowWallArtNouveauTriple
        : wingType === 'greek'
          ? lowWallClassicalGreek
          : lowWallClassicalTriple;
    return instantiateBuckets(map, mats, castShadow);
  };

  const instantiateCornerPier = (
    style: CommonsLowWallStyle,
    mats: MaterialLibrary,
    castShadow: boolean
  ): THREE.Group => {
    return instantiateBuckets(
      style === 'art_nouveau' ? cornerPierArtNouveau : cornerPierClassical,
      mats,
      castShadow
    );
  };

  const instantiateArtDeco = (
    variant: ArtDecoInstallationStyle,
    mats: MaterialLibrary,
    castShadow: boolean
  ): THREE.Group => {
    return instantiateBuckets(artDecoMeshes[variant], mats, castShadow);
  };

  const instantiateSunkenMeeting = (mats: MaterialLibrary, castShadow: boolean): THREE.Group => {
    return instantiateBuckets(sunkenMeetingMeshes, mats, castShadow);
  };

  const instantiateFountain = (mats: MaterialLibrary, castShadow: boolean): THREE.Group => {
    const group = instantiateBuckets(fountainMeshes, mats, castShadow);
    if (fountainParticles) {
      group.add(fountainParticles.createFountainPoints('grand'));
    }
    return group;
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
    style: CommonsArchStyle,
    colliders: CollisionBox[],
    cx: number,
    cz: number,
    blockRotSteps: number,
    archX: number,
    archZ: number,
    archRotY: number,
    localBoxToWorldAABB: LocalBoxToWorldAABBFn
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
      addCollider(-3.85, 0, 1.9, 1.24, 5.9);
      addCollider(3.85, 0, 1.9, 1.24, 5.9);
      addCollider(-5.6, 0, 0.48, 0.48, 2.0);
      addCollider(5.6, 0, 0.48, 0.48, 2.0);
    } else if (style === 'italianate') {
      addCollider(-2.85, 0, 0.84, 1.05, 5.8);
      addCollider(2.85, 0, 0.84, 1.05, 5.8);
      addCollider(-6.3, 0, 0.68, 0.96, 5.8);
      addCollider(6.3, 0, 0.68, 0.96, 5.8);
    } else {
      // Three-part Art Nouveau arch: 4 piers solid, central and both side openings stay open
      addCollider(-2.85, 0, 0.80, 0.92, 5.9);
      addCollider(2.85, 0, 0.80, 0.92, 5.9);
      addCollider(-6.3, 0, 0.68, 0.88, 5.9);
      addCollider(6.3, 0, 0.68, 0.88, 5.9);
    }
  };

  const pushLowWallColliders = (
    wingType: CommonsWallWingType,
    colliders: CollisionBox[],
    cx: number,
    cz: number,
    blockRotSteps: number,
    wallX: number,
    wallZ: number,
    wallRotY: number,
    localBoxToWorldAABB: LocalBoxToWorldAABBFn
  ) => {
    const swapped = Math.abs(Math.round(Math.sin(wallRotY))) === 1;
    const hw = wingType === 'greek' ? 7.26 : 6.82;
    const hd = 0.36;
    colliders.push(
      localBoxToWorldAABB(
        cx,
        cz,
        blockRotSteps,
        wallX,
        wallZ,
        swapped ? hd : hw,
        swapped ? hw : hd,
        1.45,
        0
      )
    );
  };

  const pushCornerPierColliders = (
    colliders: CollisionBox[],
    cx: number,
    cz: number,
    blockRotSteps: number,
    px: number,
    pz: number,
    localBoxToWorldAABB: LocalBoxToWorldAABBFn
  ) => {
    colliders.push(localBoxToWorldAABB(cx, cz, blockRotSteps, px, pz, 0.72, 0.72, 2.25, 0));
  };

  const pushArtDecoColliders = (
    _variant: ArtDecoInstallationStyle,
    colliders: CollisionBox[],
    cx: number,
    cz: number,
    blockRotSteps: number,
    localBoxToWorldAABB: LocalBoxToWorldAABBFn
  ) => {
    colliders.push(
      localBoxToWorldAABB(cx, cz, blockRotSteps, 0, 0, 4.9, 3.2, 2.2, 0),
      localBoxToWorldAABB(cx, cz, blockRotSteps, 0, 0, 3.2, 4.9, 2.2, 0),
      localBoxToWorldAABB(cx, cz, blockRotSteps, 0, 0, 2.4, 2.4, 9.5, 0)
    );
  };

  const pushSunkenMeetingColliders = (
    colliders: CollisionBox[],
    cx: number,
    cz: number,
    blockRotSteps: number,
    localBoxToWorldAABB: LocalBoxToWorldAABBFn
  ) => {
    // Low central gathering table / brazier
    colliders.push(localBoxToWorldAABB(cx, cz, blockRotSteps, 0, 0, 1.38, 1.38, 0.95, -0.55));
    // 4 Corner rim pier pedestals
    for (const sx of [-1, 1] as const) {
      for (const sz of [-1, 1] as const) {
        colliders.push(
          localBoxToWorldAABB(cx, cz, blockRotSteps, sx * 8.42, sz * 8.42, 0.52, 0.52, 1.45, -0.55)
        );
      }
    }
    // 8 Rim parapet + retaining walls & 4 stair cheek walls (leaving 4 cardinal [-2.20..+2.20] stairways open)
    for (const bSide of [-1, 1] as const) {
      const bxWall = bSide * 5.29;
      for (const zSign of [-1, 1] as const) {
        colliders.push(
          localBoxToWorldAABB(cx, cz, blockRotSteps, bxWall, zSign * 8.36, 2.66, 0.46, 0.75, -0.55),
          localBoxToWorldAABB(cx, cz, blockRotSteps, zSign * 8.36, bxWall, 0.46, 2.66, 0.75, -0.55)
        );
        // Built-in benches
        colliders.push(
          localBoxToWorldAABB(cx, cz, blockRotSteps, bxWall, zSign * 7.66, 2.30, 0.28, 0.25, -0.55),
          localBoxToWorldAABB(cx, cz, blockRotSteps, zSign * 7.66, bxWall, 0.28, 2.30, 0.25, -0.55)
        );
      }
    }
    for (const cSide of [-1, 1] as const) {
      const cPos = cSide * 2.41;
      for (const eSign of [-1, 1] as const) {
        colliders.push(
          localBoxToWorldAABB(cx, cz, blockRotSteps, cPos, eSign * 8.00, 0.24, 0.85, 0.65, -0.55),
          localBoxToWorldAABB(cx, cz, blockRotSteps, eSign * 8.00, cPos, 0.85, 0.24, 0.65, -0.55)
        );
      }
    }
  };

  const pushArchShadowCasters = (
    style: CommonsArchStyle,
    casters: StaticShadowCaster[],
    cx: number,
    cz: number,
    blockRotSteps: number,
    archX: number,
    baseY: number,
    archZ: number,
    archRotY: number,
    pushBox: PushStaticBoxCasterFn,
    pushPrism: PushStaticPrismCasterFn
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
      for (const side of [-1, 1] as const) {
        addBox(side * 3.85, 0.24, 0, 3.8, 0.48, 2.45);
        addBox(side * 3.85, 3.24, 0, 2.66, 5.52, 1.18);
        addBox(side * 5.6, 0.47, 0, 0.92, 0.94, 0.92);
        addPrism(greekUrnOccluder, side * 5.6, 1.41, 0);
      }
      for (const colX of [-4.9, -2.72, 2.72, 4.9]) {
        for (const colZ of [-0.74, 0.74]) {
          addPrism(greekColOccluder, colX, 3.45, colZ);
        }
      }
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
      addBox(0, 6.72, 0, 12.1, 1.32, 2.62);
      addPrism(greekPedimentOccluder, 0, 7.38, 0, 12.0, 2.02, 2.65);
      addBox(0, 9.75, 0, 0.68, 0.76, 0.68);
    } else if (style === 'italianate') {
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
    } else {
      // Three-part Art Nouveau Arch occluders (leaving all 3 openings clear)
      for (const px of [-2.85, 2.85]) {
        addBox(px, 2.95, 0, 1.42, 5.9, 1.26);
      }
      for (const px of [-6.3, 6.3]) {
        addBox(px, 2.95, 0, 1.20, 5.9, 1.22);
        addPrism(artNouveauFinialOccluder, px, 6.68, 0);
      }
      // Central elongated arch haunches & cresting crown
      addBox(0, 6.82, 0, 4.6, 1.56, 1.22);
      addBox(-1.95, 5.38, 0, 1.0, 1.32, 1.20);
      addBox(1.95, 5.38, 0, 1.0, 1.32, 1.20);
      for (const side of [-1, 1] as const) {
        addBox(side * 4.65, 5.20, 0, 2.24, 1.48, 1.20);
      }
    }
  };

  const pushLowWallShadowCasters = (
    wingType: CommonsWallWingType,
    casters: StaticShadowCaster[],
    cx: number,
    cz: number,
    blockRotSteps: number,
    wallX: number,
    baseY: number,
    wallZ: number,
    wallRotY: number,
    pushBox: PushStaticBoxCasterFn
  ) => {
    const wallLen = wingType === 'greek' ? 14.52 : 13.64;
    pushBox(casters, cx, cz, blockRotSteps, wallX, baseY + 0.37, wallZ, wallLen, 0.74, 0.52, 0, wallRotY, 0);
    for (const px of [-wallLen * 0.22, wallLen * 0.22]) {
      const [bx, bz] = toBlockLocal(wallX, wallZ, wallRotY, px, 0);
      pushBox(casters, cx, cz, blockRotSteps, bx, baseY + 0.62, bz, 0.68, 1.24, 0.68, 0, wallRotY, 0);
    }
  };

  const pushCornerPierShadowCasters = (
    casters: StaticShadowCaster[],
    cx: number,
    cz: number,
    blockRotSteps: number,
    px: number,
    baseY: number,
    pz: number,
    pushBox: PushStaticBoxCasterFn
  ) => {
    pushBox(casters, cx, cz, blockRotSteps, px, baseY + 0.72, pz, 1.32, 1.44, 1.32);
  };

  const pushArtDecoShadowCasters = (
    variant: ArtDecoInstallationStyle,
    casters: StaticShadowCaster[],
    cx: number,
    cz: number,
    blockRotSteps: number,
    baseY: number,
    pushBox: PushStaticBoxCasterFn,
    pushPrism: PushStaticPrismCasterFn
  ) => {
    pushPrism(casters, decoDaisOccluder, cx, cz, blockRotSteps, 0, baseY + 0.28, 0);
    if (variant === 0) {
      pushBox(casters, cx, cz, blockRotSteps, 0, baseY + 4.85, 0, 2.2, 8.2, 2.2);
      pushBox(casters, cx, cz, blockRotSteps, 0, baseY + 5.35, 0, 3.8, 3.8, 0.42);
    } else if (variant === 1) {
      pushPrism(casters, decoPierOccluder, cx, cz, blockRotSteps, 0, baseY + 1.35, 0);
      pushBox(casters, cx, cz, blockRotSteps, 0, baseY + 4.45, 0, 4.8, 4.8, 0.48, 0.34, 0.45, 0.2);
    } else {
      for (let w = 0; w < 3; w++) {
        const ang = (w / 3) * Math.PI * 2 + Math.PI / 6;
        pushBox(
          casters,
          cx,
          cz,
          blockRotSteps,
          Math.sin(ang) * 1.9,
          baseY + 4.4,
          Math.cos(ang) * 1.9,
          0.78,
          7.6,
          1.35,
          0,
          ang,
          0
        );
      }
    }
  };

  const pushSunkenMeetingShadowCasters = (
    casters: StaticShadowCaster[],
    cx: number,
    cz: number,
    blockRotSteps: number,
    pushBox: PushStaticBoxCasterFn
  ) => {
    // Low central table + rim corner piers + parapet walls
    pushBox(casters, cx, cz, blockRotSteps, 0, -0.06, 0, 2.2, 0.88, 2.2);
    for (const sx of [-1, 1] as const) {
      for (const sz of [-1, 1] as const) {
        pushBox(casters, cx, cz, blockRotSteps, sx * 8.42, 0.49, sz * 8.42, 0.96, 0.78, 0.96);
      }
    }
    for (const bSide of [-1, 1] as const) {
      const bxWall = bSide * 5.29;
      for (const zSign of [-1, 1] as const) {
        pushBox(casters, cx, cz, blockRotSteps, bxWall, 0.28, zSign * 8.36, 5.3, 0.38, 0.82);
        pushBox(casters, cx, cz, blockRotSteps, zSign * 8.36, 0.28, bxWall, 0.82, 0.38, 5.3);
      }
    }
  };

  const pushFountainShadowCasters = (
    casters: StaticShadowCaster[],
    cx: number,
    cz: number,
    blockRotSteps: number,
    baseY: number,
    pushPrism: PushStaticPrismCasterFn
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

  const instantiateParkBench = (
    style: ParkBenchStyle,
    mats: MaterialLibrary,
    castShadow: boolean
  ): THREE.Group => instantiateBuckets(parkBenchMeshes[style], mats, castShadow);

  const instantiateConversationArea = (
    style: ConversationAreaStyle,
    mats: MaterialLibrary,
    castShadow: boolean
  ): THREE.Group => instantiateBuckets(conversationAreaMeshes[style], mats, castShadow);

  const instantiateQuadPavilion = (
    mats: MaterialLibrary,
    castShadow: boolean
  ): THREE.Group => instantiateBuckets(quadPavilionMeshes, mats, castShadow);

  const pushLocalRotatedOBBCollider = (
    colliders: CollisionBox[],
    cx: number,
    cz: number,
    blockRotSteps: number,
    anchorX: number,
    anchorZ: number,
    anchorRotY: number,
    lx: number,
    lz: number,
    localRotY: number,
    halfW: number,
    halfD: number,
    maxY: number
  ) => {
    const [blx, blz] = toBlockLocal(anchorX, anchorZ, anchorRotY, lx, lz);
    const blockAngle = blockRotSteps * (Math.PI / 2);
    const bc = Math.round(Math.cos(blockAngle));
    const bs = Math.round(Math.sin(blockAngle));
    const wx = cx + blx * bc + blz * bs;
    const wz = cz - blx * bs + blz * bc;
    const totAngle = blockAngle + anchorRotY + localRotY;
    const cos = Math.cos(totAngle);
    const sin = Math.sin(totAngle);
    const ex = Math.abs(cos) * halfW + Math.abs(sin) * halfD;
    const ez = Math.abs(sin) * halfW + Math.abs(cos) * halfD;
    colliders.push({
      minX: wx - ex,
      maxX: wx + ex,
      minZ: wz - ez,
      maxZ: wz + ez,
      maxY,
      obb: { cx: wx, cz: wz, cos, sin, hx: halfW, hz: halfD },
    });
  };

  const pushParkBenchColliders = (
    style: ParkBenchStyle,
    colliders: CollisionBox[],
    cx: number,
    cz: number,
    blockRotSteps: number,
    bx: number,
    bz: number,
    rotY: number,
    _localBoxToWorldAABB: LocalBoxToWorldAABBFn
  ) => {
    const addBox = (lx: number, lz: number, hw: number, hd: number, maxY: number, lRot = 0) =>
      pushLocalRotatedOBBCollider(
        colliders,
        cx,
        cz,
        blockRotSteps,
        bx,
        bz,
        rotY,
        lx,
        lz,
        lRot,
        hw,
        hd,
        maxY
      );
    if (style === 'classic') {
      addBox(0, 0, 1.36, 0.36, 1.15);
    } else if (style === 'double_planter') {
      addBox(0, 0, 1.54, 1.14, 1.25);
    } else if (style === 'paired_nook') {
      addBox(0, -1.62, 1.34, 0.36, 1.15);
      addBox(0, 1.62, 1.34, 0.36, 1.15);
      addBox(0, 0, 0.6, 0.6, 1.0);
    } else {
      addBox(-1.25, -1.25, 0.54, 0.54, 1.65);
      addBox(0.45, -1.25, 1.24, 0.36, 1.15);
      addBox(-1.25, 0.45, 0.36, 1.24, 1.15);
      addBox(0.45, 0.45, 0.58, 0.58, 1.0);
    }
  };

  const pushConversationAreaColliders = (
    style: ConversationAreaStyle,
    colliders: CollisionBox[],
    cx: number,
    cz: number,
    blockRotSteps: number,
    ax: number,
    az: number,
    rotY: number,
    _localBoxToWorldAABB: LocalBoxToWorldAABBFn
  ) => {
    const addBox = (lx: number, lz: number, hw: number, hd: number, maxY: number, lRot = 0) =>
      pushLocalRotatedOBBCollider(
        colliders,
        cx,
        cz,
        blockRotSteps,
        ax,
        az,
        rotY,
        lx,
        lz,
        lRot,
        hw,
        hd,
        maxY
      );

    if (style === 'pergola') {
      for (const sx of [-1, 1] as const) {
        for (const sz of [-1, 1] as const) {
          addBox(sx * 2.75, sz * 2.75, 0.36, 0.36, 3.8);
        }
      }
      addBox(0, -2.55, 1.32, 0.36, 1.15);
      addBox(0, 2.55, 1.32, 0.36, 1.15);
      addBox(-2.55, 0, 0.36, 1.32, 1.15);
      addBox(2.55, 0, 0.36, 1.32, 1.15);
      addBox(0, 0, 0.92, 0.92, 1.0);
    } else if (style === 'exedra') {
      addBox(0, 0, 2.02, 1.25, 1.8, 0);
      addBox(0, 0, 1.25, 2.02, 1.8, 0);
      addBox(0, 0, 1.98, 1.22, 1.8, Math.PI / 4);
      for (let i = 0; i < 4; i++) {
        const ang = (i / 4) * Math.PI * 2 + Math.PI / 4;
        addBox(Math.sin(ang) * 3.28, Math.cos(ang) * 3.28, 1.24, 0.36, 1.15, ang);
      }
      addBox(-3.75, 0, 0.46, 0.46, 1.55);
      addBox(3.75, 0, 0.46, 0.46, 1.55);
    } else if (style === 'bistro') {
      for (const tx of [-1.92, 1.92]) {
        addBox(tx, 0, 0.72, 0.72, 1.0);
        addBox(tx, -1.55, 1.28, 0.36, 1.15);
        addBox(tx, 1.55, 1.28, 0.36, 1.15);
      }
      for (const sx of [-3.42, 3.42]) {
        for (const sz of [-2.58, 2.58]) {
          addBox(sx, sz, 0.44, 0.44, 1.55);
        }
      }
    } else {
      // 'alcove'
      for (const side of [-1, 1] as const) {
        const baseRot = side < 0 ? 0 : Math.PI;
        for (const seg of [-1, 0, 1] as const) {
          const ang = baseRot + seg * 0.48;
          addBox(Math.sin(ang) * 3.72, -Math.cos(ang) * 3.72, 0.98, 0.28, 1.25, -ang);
        }
        for (const bSign of [-1, 1] as const) {
          const bAng = baseRot + bSign * 0.36;
          addBox(Math.sin(bAng) * 2.75, -Math.cos(bAng) * 2.75, 1.04, 0.36, 1.15, -bAng);
        }
      }
      addBox(0, 0, 0.92, 0.92, 2.6);
    }
  };

  const pushQuadPavilionColliders = (
    colliders: CollisionBox[],
    cx: number,
    cz: number,
    px: number,
    pz: number,
    _localBoxToWorldAABB: LocalBoxToWorldAABBFn
  ) => {
    const addBox = (lx: number, lz: number, hw: number, hd: number, maxY: number, lRot = 0) =>
      pushLocalRotatedOBBCollider(colliders, cx, cz, 0, px, pz, 0, lx, lz, lRot, hw, hd, maxY);

    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2 + Math.PI / 8;
      addBox(Math.sin(ang) * 4.08, Math.cos(ang) * 4.08, 0.28, 0.28, 4.2, ang);
    }
    for (let i = 0; i < 4; i++) {
      const ang = (i / 4) * Math.PI * 2 + Math.PI / 4;
      addBox(Math.sin(ang) * 2.95, Math.cos(ang) * 2.95, 1.16, 0.36, 1.2, ang + Math.PI);
    }
    addBox(0, 0, 0.98, 0.98, 1.1);
  };

  const pushParkBenchShadowCasters = (
    style: ParkBenchStyle,
    casters: StaticShadowCaster[],
    cx: number,
    cz: number,
    blockRotSteps: number,
    bx: number,
    baseY: number,
    bz: number,
    rotY: number,
    pushBox: PushStaticBoxCasterFn
  ) => {
    const addBox = (
      lx: number,
      ly: number,
      lz: number,
      w: number,
      h: number,
      d: number,
      lRot = 0
    ) => {
      const [blx, blz] = toBlockLocal(bx, bz, rotY, lx, lz);
      pushBox(casters, cx, cz, blockRotSteps, blx, baseY + ly, blz, w, h, d, 0, rotY + lRot, 0);
    };
    if (style === 'classic') {
      addBox(0, 0.48, 0, 2.58, 0.88, 0.56);
    } else if (style === 'double_planter') {
      addBox(0, 0.52, 0, 2.96, 1.04, 1.98);
    } else if (style === 'paired_nook') {
      addBox(0, 0.52, -1.62, 2.55, 0.88, 0.56);
      addBox(0, 0.52, 1.62, 2.55, 0.88, 0.56);
      addBox(0, 0.42, 0, 1.04, 0.78, 1.04);
    } else {
      addBox(-1.25, 0.72, -1.25, 0.86, 1.38, 0.86);
      addBox(0.45, 0.52, -1.25, 2.35, 0.88, 0.56);
      addBox(-1.25, 0.52, 0.45, 0.56, 0.88, 2.35);
      addBox(0.45, 0.42, 0.45, 0.96, 0.78, 0.96);
    }
  };

  const pushConversationAreaShadowCasters = (
    style: ConversationAreaStyle,
    casters: StaticShadowCaster[],
    cx: number,
    cz: number,
    blockRotSteps: number,
    ax: number,
    baseY: number,
    az: number,
    rotY: number,
    pushBox: PushStaticBoxCasterFn,
    pushPrism: PushStaticPrismCasterFn
  ) => {
    const addBox = (
      lx: number,
      ly: number,
      lz: number,
      w: number,
      h: number,
      d: number,
      lRot = 0
    ) => {
      const [blx, blz] = toBlockLocal(ax, az, rotY, lx, lz);
      pushBox(casters, cx, cz, blockRotSteps, blx, baseY + ly, blz, w, h, d, 0, rotY + lRot, 0);
    };
    const addPrism = (template: OccluderTemplate, lx: number, ly: number, lz: number) => {
      const [blx, blz] = toBlockLocal(ax, az, rotY, lx, lz);
      pushPrism(casters, template, cx, cz, blockRotSteps, blx, baseY + ly, blz, 1, 1, 1, rotY);
    };

    if (style === 'pergola') {
      for (const sx of [-1, 1] as const) {
        for (const sz of [-1, 1] as const) {
          addPrism(pergolaColOccluder, sx * 2.75, 1.66, sz * 2.75);
        }
      }
      for (const sz of [-2.75, 2.75]) {
        addBox(0, 3.42, sz, 6.18, 0.28, 0.28);
      }
      for (const sx of [-2.75, 2.75]) {
        addBox(sx, 3.42, 0, 0.28, 0.28, 5.24);
      }
      addBox(0, 0.52, -2.55, 2.48, 0.88, 0.56);
      addBox(0, 0.52, 2.55, 2.48, 0.88, 0.56);
      addBox(-2.55, 0.52, 0, 0.56, 0.88, 2.48);
      addBox(2.55, 0.52, 0, 0.56, 0.88, 2.48);
      addPrism(bistroTableOccluder, 0, 0.43, 0);
    } else if (style === 'exedra') {
      addPrism(exedraPlanterOccluder, 0, 0.4, 0);
      addPrism(exedraCypressOccluder, 0, 2.02, 0);
      for (let i = 0; i < 4; i++) {
        const ang = (i / 4) * Math.PI * 2 + Math.PI / 4;
        addBox(Math.sin(ang) * 3.28, 0.52, Math.cos(ang) * 3.28, 2.35, 0.88, 0.56, ang);
      }
    } else if (style === 'bistro') {
      for (const tx of [-1.92, 1.92]) {
        addPrism(bistroTableOccluder, tx, 0.43, 0);
        addBox(tx, 0.52, -1.55, 2.45, 0.88, 0.56);
        addBox(tx, 0.52, 1.55, 2.45, 0.88, 0.56);
      }
      for (const sx of [-3.42, 3.42]) {
        for (const sz of [-2.58, 2.58]) {
          addBox(sx, 0.65, sz, 0.74, 1.24, 0.74);
        }
      }
    } else {
      for (const side of [-1, 1] as const) {
        const baseRot = side < 0 ? 0 : Math.PI;
        for (const seg of [-1, 0, 1] as const) {
          const ang = baseRot + seg * 0.48;
          addBox(Math.sin(ang) * 3.72, 0.5, -Math.cos(ang) * 3.72, 1.84, 0.96, 0.42, -ang);
        }
        for (const bSign of [-1, 1] as const) {
          const bAng = baseRot + bSign * 0.36;
          addBox(Math.sin(bAng) * 2.75, 0.52, -Math.cos(bAng) * 2.75, 1.95, 0.88, 0.56, -bAng);
        }
      }
      addPrism(armillaryPedOccluder, 0, 0.72, 0);
    }
  };

  const pushQuadPavilionShadowCasters = (
    casters: StaticShadowCaster[],
    cx: number,
    cz: number,
    px: number,
    baseY: number,
    pz: number,
    pushBox: PushStaticBoxCasterFn,
    pushPrism: PushStaticPrismCasterFn
  ) => {
    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2 + Math.PI / 8;
      pushPrism(
        casters,
        quadColOccluder,
        cx,
        cz,
        0,
        px + Math.sin(ang) * 4.08,
        baseY + 1.86,
        pz + Math.cos(ang) * 4.08
      );
    }
    pushPrism(casters, quadDomeCapOccluder, cx, cz, 0, px, baseY + 4.55, pz);
    for (let i = 0; i < 4; i++) {
      const ang = (i / 4) * Math.PI * 2 + Math.PI / 4;
      pushBox(
        casters,
        cx,
        cz,
        0,
        px + Math.sin(ang) * 2.95,
        baseY + 0.54,
        pz + Math.cos(ang) * 2.95,
        2.2,
        0.88,
        0.56,
        0,
        ang + Math.PI,
        0
      );
    }
    pushPrism(casters, bistroTableOccluder, cx, cz, 0, px, baseY + 0.46, pz);
  };

  return {
    greekMeshes,
    italianateMeshes,
    artNouveauMeshes,
    fountainMeshes,
    instantiateArch,
    instantiateFountain,
    instantiateLowWall,
    instantiateCornerPier,
    instantiateArtDeco,
    instantiateSunkenMeeting,
    pushArchColliders,
    pushLowWallColliders,
    pushCornerPierColliders,
    pushArtDecoColliders,
    pushSunkenMeetingColliders,
    pushArchShadowCasters,
    pushLowWallShadowCasters,
    pushCornerPierShadowCasters,
    pushArtDecoShadowCasters,
    pushSunkenMeetingShadowCasters,
    pushFountainShadowCasters,
    instantiateParkBench,
    instantiateConversationArea,
    instantiateQuadPavilion,
    pushParkBenchColliders,
    pushConversationAreaColliders,
    pushQuadPavilionColliders,
    pushParkBenchShadowCasters,
    pushConversationAreaShadowCasters,
    pushQuadPavilionShadowCasters,
  };
}
