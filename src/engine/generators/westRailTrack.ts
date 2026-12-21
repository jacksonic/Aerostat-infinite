import * as THREE from 'three';
import { CityBlockRecord } from '../../types/world';
import { StaticShadowCaster } from '../shadowVolumes';
import {
  CityBuilderContext,
  GRID_STEP,
  applyBoxWorldUVs,
  bakeGroupToParts,
  localBoxToWorldAABB,
  pushLightAnchor,
} from './shared';
import { StreetPropsGenerator } from './streetProps';
import {
  WEST_RAIL_BRIDGE_DECK_Y,
  WEST_RAIL_GAUGE,
  WEST_RAIL_HEAD_Y,
  WEST_RAIL_PLATFORM_Y,
  WEST_RAIL_SIDING_FLAT_HALF,
  WEST_RAIL_SIDING_HALF_SEP,
  WEST_RAIL_SIDING_INTERVAL_BLOCKS,
  WEST_RAIL_TERMINAL_BUMPER_Z,
  WEST_RAIL_TRACK2_MERGE_Q,
  WEST_RAIL_X,
  WestRailCutoutRect,
  evalWestRailRoadCrossingY,
  evalWestRailTrackX,
  getWestRailCrossingBounds,
  getWestRailUnderpassCutoutsForBlock,
  isWestRailCorridorBlock,
  isWestRailSidingBz,
  isWestRailViaductAtBz,
} from './westRailNetwork';

/**
 * Creates a stone spandrel wall with a true semicircular arch cutout for
 * the Roman Garden West Rail viaduct. Lies in the YZ plane (span along Z, height along Y, extruded along X).
 */
function createViaductArchWallGeo(
  spanZ: number,
  wallBotY: number,
  wallTopY: number,
  archRadius: number,
  springY: number,
  thicknessX: number
): THREE.ExtrudeGeometry {
  const hz = spanZ * 0.5;
  const shape = new THREE.Shape();
  shape.moveTo(-hz, wallBotY);
  shape.lineTo(-archRadius, wallBotY);
  shape.lineTo(-archRadius, springY);
  shape.absarc(0, springY, archRadius, Math.PI, 0, true);
  shape.lineTo(archRadius, wallBotY);
  shape.lineTo(hz, wallBotY);
  shape.lineTo(hz, wallTopY);
  shape.lineTo(-hz, wallTopY);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thicknessX,
    bevelEnabled: false,
    curveSegments: 14,
  });
  geo.translate(0, 0, -thicknessX * 0.5);
  geo.rotateY(Math.PI / 2);
  return geo;
}

/**
 * Clean weathered asphalt texture with longitudinal double-yellow center line
 * for continuous smooth bridge & underpass road ribbons.
 */
function createCrossingRoadTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#33363b';
  ctx.fillRect(0, 0, 256, 256);
  // Subtle asphalt aggregate grain
  for (let i = 0; i < 1200; i++) {
    const x = (i * 73) % 256;
    const y = (i * 137) % 256;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.045)' : 'rgba(0,0,0,0.07)';
    ctx.fillRect(x, y, 2, 2);
  }
  // Crisp longitudinal double-yellow centerline (V = 0.5) & faint curb edge lines
  ctx.fillStyle = '#c8a642';
  ctx.fillRect(0, 122, 256, 4);
  ctx.fillRect(0, 130, 256, 4);
  ctx.fillStyle = 'rgba(220,224,230,0.32)';
  ctx.fillRect(0, 16, 256, 3);
  ctx.fillRect(0, 237, 256, 3);

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

/**
 * Builds a continuous, gap-free smooth 3D road ribbon along X from xStart to xEnd,
 * following exact surface heights yFn(x), with top deck + side skirts + underside.
 */
function buildSmoothRoadRibbonGeo(
  xStart: number,
  xEnd: number,
  slices: number,
  halfWidthZ: number,
  thicknessY: number,
  yFn: (wx: number) => number,
  cx: number,
  szZLocal: number,
  uvRepeatMeters = 8.0
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];

  const pushTri = (
    ax: number, ay: number, az: number, au: number, av: number,
    bx: number, by: number, bz: number, bu: number, bv: number,
    cxp: number, cyp: number, czp: number, cu: number, cv: number
  ) => {
    positions.push(ax, ay, az, bx, by, bz, cxp, cyp, czp);
    uvs.push(au, av, bu, bv, cu, cv);
  };

  const pushQuad = (
    p0: [number, number, number, number, number],
    p1: [number, number, number, number, number],
    p2: [number, number, number, number, number],
    p3: [number, number, number, number, number]
  ) => {
    pushTri(p0[0], p0[1], p0[2], p0[3], p0[4], p1[0], p1[1], p1[2], p1[3], p1[4], p2[0], p2[1], p2[2], p2[3], p2[4]);
    pushTri(p0[0], p0[1], p0[2], p0[3], p0[4], p2[0], p2[1], p2[2], p2[3], p2[4], p3[0], p3[1], p3[2], p3[3], p3[4]);
  };

  const zN = szZLocal - halfWidthZ;
  const zS = szZLocal + halfWidthZ;

  for (let i = 0; i < slices; i++) {
    const t0 = i / slices;
    const t1 = (i + 1) / slices;
    const wx0 = THREE.MathUtils.lerp(xStart, xEnd, t0);
    const wx1 = THREE.MathUtils.lerp(xStart, xEnd, t1);
    const lx0 = wx0 - cx;
    const lx1 = wx1 - cx;
    const y0 = yFn(wx0);
    const y1 = yFn(wx1);
    const u0 = (wx0 - xStart) / uvRepeatMeters;
    const u1 = (wx1 - xStart) / uvRepeatMeters;

    // Top road surface (+Y normal)
    pushQuad(
      [lx0, y0, zN, u0, 0],
      [lx0, y0, zS, u0, 1],
      [lx1, y1, zS, u1, 1],
      [lx1, y1, zN, u1, 0]
    );
    // Underside (-Y normal)
    pushQuad(
      [lx0, y0 - thicknessY, zS, u0, 1],
      [lx0, y0 - thicknessY, zN, u0, 0],
      [lx1, y1 - thicknessY, zN, u1, 0],
      [lx1, y1 - thicknessY, zS, u1, 1]
    );
    // North & South vertical edges
    pushQuad(
      [lx0, y0, zN, u0, 1],
      [lx1, y1, zN, u1, 1],
      [lx1, y1 - thicknessY, zN, u1, 0],
      [lx0, y0 - thicknessY, zN, u0, 0]
    );
    pushQuad(
      [lx1, y1, zS, u1, 1],
      [lx0, y0, zS, u0, 1],
      [lx0, y0 - thicknessY, zS, u0, 0],
      [lx1, y1 - thicknessY, zS, u1, 0]
    );
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a solid filled-in masonry embankment wall directly beneath a sloped
 * bridge approach ramp from y = baseY up to yFn(x) - topInset.
 */
function buildBridgeEmbankmentGeo(
  xStart: number,
  xEnd: number,
  slices: number,
  halfWidthZ: number,
  baseY: number,
  topInset: number,
  yFn: (wx: number) => number,
  cx: number,
  szZLocal: number,
  uvScale = 6.0
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];

  const pushQuad = (
    p0: [number, number, number, number, number],
    p1: [number, number, number, number, number],
    p2: [number, number, number, number, number],
    p3: [number, number, number, number, number]
  ) => {
    positions.push(
      p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], p2[0], p2[1], p2[2],
      p0[0], p0[1], p0[2], p2[0], p2[1], p2[2], p3[0], p3[1], p3[2]
    );
    uvs.push(p0[3], p0[4], p1[3], p1[4], p2[3], p2[4], p0[3], p0[4], p2[3], p2[4], p3[3], p3[4]);
  };

  const zN = szZLocal - halfWidthZ;
  const zS = szZLocal + halfWidthZ;

  for (let i = 0; i < slices; i++) {
    const wx0 = THREE.MathUtils.lerp(xStart, xEnd, i / slices);
    const wx1 = THREE.MathUtils.lerp(xStart, xEnd, (i + 1) / slices);
    const lx0 = wx0 - cx;
    const lx1 = wx1 - cx;
    const yTop0 = Math.max(baseY + 0.05, yFn(wx0) - topInset);
    const yTop1 = Math.max(baseY + 0.05, yFn(wx1) - topInset);
    const u0 = wx0 / uvScale;
    const u1 = wx1 / uvScale;
    const v0 = (yTop0 - baseY) / uvScale;
    const v1 = (yTop1 - baseY) / uvScale;

    // North face (-Z normal)
    pushQuad(
      [lx0, yTop0, zN, u0, v0],
      [lx1, yTop1, zN, u1, v1],
      [lx1, baseY, zN, u1, 0],
      [lx0, baseY, zN, u0, 0]
    );
    // South face (+Z normal)
    pushQuad(
      [lx1, yTop1, zS, u1, v1],
      [lx0, yTop0, zS, u0, v0],
      [lx0, baseY, zS, u0, 0],
      [lx1, baseY, zS, u1, 0]
    );
  }

  // End caps sealing the embankment at xStart (-X normal) and xEnd (+X normal)
  const capStartY = Math.max(baseY + 0.05, yFn(xStart) - topInset);
  const capEndY = Math.max(baseY + 0.05, yFn(xEnd) - topInset);
  pushQuad(
    [xStart - cx, capStartY, zS, 0, (capStartY - baseY) / uvScale],
    [xStart - cx, capStartY, zN, (halfWidthZ * 2) / uvScale, (capStartY - baseY) / uvScale],
    [xStart - cx, baseY, zN, (halfWidthZ * 2) / uvScale, 0],
    [xStart - cx, baseY, zS, 0, 0]
  );
  pushQuad(
    [xEnd - cx, capEndY, zN, 0, (capEndY - baseY) / uvScale],
    [xEnd - cx, capEndY, zS, (halfWidthZ * 2) / uvScale, (capEndY - baseY) / uvScale],
    [xEnd - cx, baseY, zS, (halfWidthZ * 2) / uvScale, 0],
    [xEnd - cx, baseY, zN, 0, 0]
  );

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.computeVertexNormals();
  return geo;
}

/**
 * Attaches West Rail tracks, sleepers, buffer stops, wayside signals,
 * true-arch Roman Garden stone viaducts, solid-embankment E-W road bridges,
 * gap-free textured underpasses with rock-solid collision, and 54m 20-block siding stations.
 */
export function createWestRailTrackGenerator(
  ctx: CityBuilderContext,
  streetProps: StreetPropsGenerator
) {
  const { seed, mats, isSoftwareGl, regGeo, pushStaticBoxCaster, finalizeBlockShadowMesh } = ctx;
  const { buildStreetlamp } = streetProps;

  const railSteelMat = mats.streetcarRailSteel;
  const ballastMat = ctx.regMat(
    new THREE.MeshStandardMaterial({ color: 0x45423d, roughness: 0.94, metalness: 0.04 })
  );
  const sleeperMat = mats.weatheredWood;
  const viaductStoneMat = mats.romanTravertine;
  const parapetSteelMat = ctx.regMat(
    new THREE.MeshStandardMaterial({ color: 0x2c343d, roughness: 0.45, metalness: 0.72 })
  );
  const crossingRoadTex = createCrossingRoadTexture();
  const crossingRoadMat = ctx.regMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: crossingRoadTex ?? undefined,
      roughness: 0.88,
      metalness: 0.04,
    })
  );
  const safetyStripMat = ctx.regMat(
    new THREE.MeshStandardMaterial({ color: 0xd9a834, roughness: 0.65, metalness: 0.05 })
  );
  const signalGreenMat = ctx.regMat(new THREE.MeshBasicMaterial({ color: 0x3bd176 }));
  const signalAmberMat = ctx.regMat(new THREE.MeshBasicMaterial({ color: 0xffb84d }));

  interface Rect2D {
    x0: number;
    x1: number;
    z0: number;
    z1: number;
  }

  function subtractRect(src: Rect2D, cut: Rect2D): Rect2D[] {
    if (
      cut.x1 <= src.x0 + 0.01 ||
      cut.x0 >= src.x1 - 0.01 ||
      cut.z1 <= src.z0 + 0.01 ||
      cut.z0 >= src.z1 - 0.01
    ) {
      return [src];
    }
    const out: Rect2D[] = [];
    if (cut.x0 > src.x0 + 0.01) out.push({ x0: src.x0, x1: cut.x0, z0: src.z0, z1: src.z1 });
    if (cut.x1 < src.x1 - 0.01) out.push({ x0: cut.x1, x1: src.x1, z0: src.z0, z1: src.z1 });
    const midX0 = Math.max(src.x0, cut.x0);
    const midX1 = Math.min(src.x1, cut.x1);
    if (cut.z0 > src.z0 + 0.01) out.push({ x0: midX0, x1: midX1, z0: src.z0, z1: cut.z0 });
    if (cut.z1 < src.z1 - 0.01) out.push({ x0: midX0, x1: midX1, z0: cut.z1, z1: src.z1 });
    return out;
  }

  function carveUnderpassFromAsphalt(rec: CityBlockRecord, cutouts: WestRailCutoutRect[]) {
    if (cutouts.length === 0) return;
    rec.surfaceGroup.updateMatrixWorld(true);
    const invRoot = new THREE.Matrix4().copy(rec.surfaceGroup.matrixWorld).invert();
    const toReplace: Array<{ mesh: THREE.Mesh; rects: Rect2D[] }> = [];

    rec.surfaceGroup.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (!m.isMesh || m.material !== mats.asphalt) return;
      if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
      const bb = m.geometry.boundingBox;
      if (!bb) return;
      const rel = new THREE.Matrix4().multiplyMatrices(invRoot, m.matrixWorld);
      const localBox = bb.clone().applyMatrix4(rel);
      if (localBox.max.y > 0.05 || localBox.min.y < -0.05) return;

      let rects: Rect2D[] = [
        { x0: localBox.min.x, x1: localBox.max.x, z0: localBox.min.z, z1: localBox.max.z },
      ];
      let hit = false;
      for (const c of cutouts) {
        const next: Rect2D[] = [];
        for (const r of rects) {
          const split = subtractRect(r, { x0: c.minX, x1: c.maxX, z0: c.minZ, z1: c.maxZ });
          if (split.length !== 1 || split[0] !== r) hit = true;
          next.push(...split);
        }
        rects = next;
      }
      if (hit) toReplace.push({ mesh: m, rects });
    });

    for (const item of toReplace) {
      const parent = item.mesh.parent;
      if (parent) parent.remove(item.mesh);
      for (const r of item.rects) {
        const w = r.x1 - r.x0;
        const d = r.z1 - r.z0;
        if (w < 0.02 || d < 0.02) continue;
        const geo = regGeo(new THREE.PlaneGeometry(w, d));
        geo.rotateX(-Math.PI / 2);
        const uv = geo.attributes.uv;
        for (let i = 0; i < uv.count; i++) {
          uv.setXY(i, uv.getX(i) * (w / GRID_STEP), uv.getY(i) * (d / GRID_STEP));
        }
        const strip = new THREE.Mesh(geo, mats.asphalt);
        strip.position.set((r.x0 + r.x1) * 0.5, 0, (r.z0 + r.z1) * 0.5);
        strip.receiveShadow = true;
        rec.surfaceGroup.add(strip);
      }
    }
  }

  function attachWestRailInfrastructure(rec: CityBlockRecord) {
    const { bx, bz } = rec;
    if (!isWestRailCorridorBlock(bx, bz)) return;

    const cx = bx * GRID_STEP;
    const cz = bz * GRID_STEP;
    const bakeGroup = new THREE.Group();
    const tmpGeos: THREE.BufferGeometry[] = [];
    const regTmp = <T extends THREE.BufferGeometry>(g: T): T => {
      tmpGeos.push(g);
      return g;
    };
    const casters: StaticShadowCaster[] = [];
    const anchors = rec.lightAnchors;

    const addWorldBox = (
      w: number,
      h: number,
      d: number,
      wx: number,
      wy: number,
      wz: number,
      mat: THREE.Material,
      uvScale = 8,
      castShadow = false,
      yaw = 0
    ) => {
      const geo = regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(w, h, d), w, h, d, uvScale));
      const m = new THREE.Mesh(geo, mat);
      m.position.set(wx - cx, wy, wz - cz);
      if (yaw !== 0) m.rotation.y = yaw;
      m.receiveShadow = true;
      bakeGroup.add(m);
      if (castShadow && yaw === 0) {
        pushStaticBoxCaster(casters, cx, cz, 0, wx - cx, wy, wz - cz, w, h, d);
      }
      return m;
    };

    // Always carve depressed underpass cutouts on both bordering corridor blocks
    const cutouts = getWestRailUnderpassCutoutsForBlock(seed, bx, bz);
    if (cutouts.length > 0) {
      carveUnderpassFromAsphalt(rec, cutouts);
    }

    const addTrackSpan = (
      zStart: number,
      zEnd: number,
      dir: 1 | -1,
      terminalTrack: 0 | 1,
      skipCenterIfSame: boolean
    ) => {
      const steps = Math.max(4, Math.ceil(Math.abs(zEnd - zStart) / 2.2));
      const dz = (zEnd - zStart) / steps;
      const halfGauge = WEST_RAIL_GAUGE * 0.5;
      for (let i = 0; i < steps; i++) {
        const za = zStart + i * dz;
        const zb = za + dz;
        const x0 = evalWestRailTrackX(-za, dir, terminalTrack).x;
        const x1 = evalWestRailTrackX(-zb, dir, terminalTrack).x;
        if (skipCenterIfSame && Math.abs(x0 - WEST_RAIL_X) < 0.04 && Math.abs(x1 - WEST_RAIL_X) < 0.04) {
          continue;
        }
        const dx = x1 - x0;
        const segLen = Math.hypot(dx, dz);
        const yaw = Math.atan2(dx, dz);
        const mx = (x0 + x1) * 0.5;
        const mz = (za + zb) * 0.5;
        const nx = dz / segLen;
        const nz = -dx / segLen;

        addWorldBox(2.95, 0.08, segLen + 0.14, mx, 0.04, mz, ballastMat, 6, false, yaw);
        addWorldBox(0.11, 0.16, segLen + 0.06, mx + nx * halfGauge, WEST_RAIL_HEAD_Y - 0.08, mz + nz * halfGauge, railSteelMat, 4, false, yaw);
        addWorldBox(0.11, 0.16, segLen + 0.06, mx - nx * halfGauge, WEST_RAIL_HEAD_Y - 0.08, mz - nz * halfGauge, railSteelMat, 4, false, yaw);

        for (const t of [0.25, 0.75]) {
          addWorldBox(
            2.45,
            0.10,
            0.24,
            THREE.MathUtils.lerp(x0, x1, t),
            0.12,
            THREE.MathUtils.lerp(za, zb, t),
            sleeperMat,
            4,
            false,
            yaw
          );
        }
      }
    };

    const isSiding = isWestRailSidingBz(bz);
    const isViaduct = isWestRailViaductAtBz(seed, bz);

    // Helper: build a 54m 20-block Victorian brick siding high-level platform cleanly inside |lz| <= 29.0
    const buildSidingPlatform = (side: 'east' | 'west') => {
      const pX = side === 'east' ? -98.97 : -111.03;
      const pW = 3.4;
      const edgeX = side === 'east' ? pX - pW * 0.5 + 0.16 : pX + pW * 0.5 - 0.16;
      const pLen = 54.0;
      const topY = WEST_RAIL_PLATFORM_Y;
      addWorldBox(pW, topY - 0.16, pLen, pX, (topY - 0.16) * 0.5, cz, mats.darkBrick, 10, true);
      addWorldBox(pW + 0.04, 0.16, pLen, pX, topY - 0.08, cz, mats.limestone, 10, false);
      addWorldBox(0.22, 0.03, pLen - 0.6, edgeX, topY + 0.015, cz, safetyStripMat, 6, false);

      // Sloped end ramps down to y = 0.14 (z ∈ ±[27.0, 29.0])
      for (const sgn of [-1, 1] as const) {
        const rampSpan = 2.0;
        const rLen = Math.hypot(rampSpan, topY - 0.14);
        const rAng = Math.atan2(topY - 0.14, rampSpan);
        const geo = regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(pW, 0.18, rLen), pW, 0.18, rLen, 8));
        const m = new THREE.Mesh(geo, mats.limestone);
        m.position.set(pX - cx, (topY + 0.14) * 0.5 - 0.09, sgn * (pLen * 0.5 + rampSpan * 0.5));
        m.rotation.x = sgn * rAng;
        m.receiveShadow = true;
        bakeGroup.add(m);
      }

      if (rec.kind === 'garden') {
        for (const pzOff of [-18, 0, 18]) {
          addWorldBox(2.0, 6.4, 1.4, pX, -3.15, cz + pzOff, viaductStoneMat, 8, true);
          rec.colliders.push(localBoxToWorldAABB(cx, cz, 0, pX - cx, pzOff, 1.0, 0.7, 0.1, -6.4));
        }
      }

      // Victorian canopy & columns
      const canopyH = 3.85;
      addWorldBox(pW + 0.35, 0.20, 40.0, pX, topY + canopyH, cz, parapetSteelMat, 10, true);
      for (const lz of [-18, -6, 6, 18]) {
        const colX = pX + (side === 'east' ? 0.92 : -0.92);
        addWorldBox(0.24, canopyH, 0.24, colX, topY + canopyH * 0.5, cz + lz, parapetSteelMat, 4, true);
        rec.colliders.push(
          localBoxToWorldAABB(cx, cz, 0, colX - cx, lz, 0.18, 0.18, topY + canopyH, topY)
        );
      }

      const sectorNum = Math.abs(bz);
      const signMat = mats.createUnionSignMaterial(
        `SECTOR ${sectorNum} · SIDING`,
        side === 'east' ? 'NORTHBOUND · SILVER ZEPHYR' : 'SOUTHBOUND · UNION WEST'
      );
      const signPlane = new THREE.Mesh(regTmp(new THREE.PlaneGeometry(4.2, 0.9)), signMat);
      signPlane.position.set(pX - cx + (side === 'east' ? -0.35 : 0.35), topY + 3.05, 0);
      signPlane.rotation.y = side === 'east' ? -Math.PI / 2 : Math.PI / 2;
      bakeGroup.add(signPlane);

      for (const lz of [-12, 0, 12]) {
        pushLightAnchor(anchors, cx, cz, 0, pX - cx, topY + canopyH - 0.35, lz, 0xffdba0, 12, 20, 1.2, 0, false);
      }
      addWorldBox(0.18, 2.8, 0.18, edgeX, topY + 1.4, cz + 25.5, parapetSteelMat, 4, false);
      const sigLamp = new THREE.Mesh(
        regTmp(new THREE.SphereGeometry(0.14, 8, 6)),
        side === 'east' ? signalGreenMat : signalAmberMat
      );
      sigLamp.position.set(edgeX - cx, topY + 2.9, 25.5);
      bakeGroup.add(sigLamp);
    };

    // Helper: build one half (west or east of x = -105.0) of an E-W bridge or underpass
    // Entire width stays cleanly inside the 12m road right-of-way (z ∈ [szZ - 6.0, szZ + 6.0]).
    const buildCrossingHalf = (sz: number, side: 'west' | 'east') => {
      const crossing = getWestRailCrossingBounds(seed, sz);
      if (!crossing) return;
      const szZ = (sz - 0.5) * GRID_STEP;
      const szZLocal = szZ - cz;
      const xStart = side === 'west' ? crossing.rampWestMinX : WEST_RAIL_X;
      const xEnd = side === 'west' ? WEST_RAIL_X : crossing.rampEastMaxX;
      const slices = 20;
      const yFn = (wx: number) => evalWestRailRoadCrossingY(seed, wx, szZ, 1.0)?.y ?? 0;

      if (crossing.kind === 'bridge') {
        const roadHalf = 4.4; // 8.8m 2-lane asphalt roadway
        const swCenterOff = 5.125; // 1.45m elevated sidewalk on each side (4.40..5.85)
        const parOff = 5.88; // 0.24m parapet strictly inside ±6.0m road right-of-way

        // 1. Continuous smooth road ribbon (zero segment seams!)
        const roadGeo = regTmp(
          buildSmoothRoadRibbonGeo(xStart, xEnd, slices, roadHalf, 0.48, yFn, cx, szZLocal, 8.0)
        );
        const roadMesh = new THREE.Mesh(roadGeo, crossingRoadMat);
        roadMesh.receiveShadow = true;
        bakeGroup.add(roadMesh);

        // 2. Continuous smooth raised limestone sidewalks & parapets on north & south edges
        for (const sgn of [-1, 1] as const) {
          const swGeo = regTmp(
            buildSmoothRoadRibbonGeo(
              xStart,
              xEnd,
              slices,
              0.74,
              0.24,
              (wx) => yFn(wx) + 0.10,
              cx,
              szZLocal + sgn * swCenterOff,
              8.0
            )
          );
          const swMesh = new THREE.Mesh(swGeo, mats.limestone);
          swMesh.receiveShadow = true;
          bakeGroup.add(swMesh);

          const parGeo = regTmp(
            buildSmoothRoadRibbonGeo(
              xStart,
              xEnd,
              slices,
              0.14,
              1.02,
              (wx) => yFn(wx) + 1.04,
              cx,
              szZLocal + sgn * parOff,
              8.0
            )
          );
          const parMesh = new THREE.Mesh(parGeo, mats.limestone);
          parMesh.receiveShadow = true;
          bakeGroup.add(parMesh);
        }

        // 3. Solid filled-in brick embankment below the approach ramp — leaves ONLY the track portal open!
        const embX0 = side === 'west' ? crossing.rampWestMinX : crossing.flatMaxX;
        const embX1 = side === 'west' ? crossing.flatMinX : crossing.rampEastMaxX;
        if (embX1 > embX0 + 0.2) {
          const embGeo = regTmp(
            buildBridgeEmbankmentGeo(embX0, embX1, 14, 5.96, -0.35, 0.35, yFn, cx, szZLocal, 6.0)
          );
          const embMesh = new THREE.Mesh(embGeo, mats.darkBrick);
          embMesh.receiveShadow = true;
          bakeGroup.add(embMesh);

          // Solid gap-free embankment colliders: block ground pedestrians, never snag ramp walkers
          const embCols = 10;
          const ew = (embX1 - embX0) / embCols;
          for (let i = 0; i < embCols; i++) {
            const xa = embX0 + i * ew;
            const xb = xa + ew;
            const xm = (xa + xb) * 0.5;
            const minDeckY = Math.min(yFn(xa), yFn(xb));
            if (minDeckY > 0.55) {
              rec.colliders.push(
                localBoxToWorldAABB(cx, cz, 0, xm - cx, szZLocal, ew * 0.5 + 0.04, 5.95, minDeckY - 0.18, -0.5)
              );
              pushStaticBoxCaster(casters, cx, cz, 0, xm - cx, (minDeckY - 0.35) * 0.5, szZLocal, ew, minDeckY - 0.35, 11.8);
            }
          }
        }

        // 4. Bridge side-parapet colliders (keeps bridge walkers safely inside, never blocks track portal below)
        const parSegs = 12;
        const pw = (xEnd - xStart) / parSegs;
        for (let i = 0; i < parSegs; i++) {
          const xa = xStart + i * pw;
          const xb = xa + pw;
          const xm = (xa + xb) * 0.5;
          const yLow = Math.min(yFn(xa), yFn(xb));
          const yHigh = Math.max(yFn(xa), yFn(xb));
          if (yHigh > 0.35) {
            for (const sgn of [-1, 1] as const) {
              rec.colliders.push(
                localBoxToWorldAABB(
                  cx,
                  cz,
                  0,
                  xm - cx,
                  szZLocal + sgn * parOff,
                  pw * 0.5 + 0.05,
                  0.22,
                  yHigh + 1.25,
                  Math.max(0.25, yLow + 0.15)
                )
              );
            }
          }
        }

        // 5. Steel deck girders across the open track portal + limestone portal piers
        const spanHalfX = side === 'west' ? WEST_RAIL_X - crossing.flatMinX : crossing.flatMaxX - WEST_RAIL_X;
        const gMidX = side === 'west' ? WEST_RAIL_X - spanHalfX * 0.5 : WEST_RAIL_X + spanHalfX * 0.5;
        for (const gOff of [-4.2, 0, 4.2]) {
          addWorldBox(spanHalfX + 1.2, 0.56, 0.42, gMidX, WEST_RAIL_BRIDGE_DECK_Y - 0.47, szZ + gOff, parapetSteelMat, 8, true);
        }
        // Limestone portal abutment framing the open track portal
        const abutX = side === 'west' ? crossing.flatMinX - 0.85 : crossing.flatMaxX + 0.85;
        addWorldBox(1.7, WEST_RAIL_BRIDGE_DECK_Y - 0.1, 12.0, abutX, (WEST_RAIL_BRIDGE_DECK_Y - 0.1) * 0.5, szZ, mats.limestone, 10, true);
        rec.colliders.push(
          localBoxToWorldAABB(cx, cz, 0, abutX - cx, szZLocal, 0.88, 6.0, WEST_RAIL_BRIDGE_DECK_Y - 0.2, -0.5)
        );
        // 2 bridge lampposts on this half
        const lampX = side === 'west' ? crossing.flatMinX - 0.4 : crossing.flatMaxX + 0.4;
        for (const sgn of [-1, 1] as const) {
          const lamp = buildStreetlamp(mats);
          lamp.position.set(lampX - cx, WEST_RAIL_BRIDGE_DECK_Y + 0.12, szZLocal + sgn * 5.2);
          rec.surfaceGroup.add(lamp);
        }
      } else {
        // Underpass half: continuous smooth depressed road ribbon + textured subwayTileWall retaining walls + zero holes!
        const roadHalf = 5.88; // overlaps retaining wall inner face at ±5.72 -> ZERO edge holes!
        const roadGeo = regTmp(
          buildSmoothRoadRibbonGeo(xStart, xEnd, slices, roadHalf, 0.35, yFn, cx, szZLocal, 8.0)
        );
        const roadMesh = new THREE.Mesh(roadGeo, crossingRoadMat);
        roadMesh.receiveShadow = true;
        bakeGroup.add(roadMesh);

        // Textured tiled retaining walls (mats.subwayTileWall) + limestone coping + wrought-iron guardrails
        const wallSegs = 14;
        const segW = (xEnd - xStart) / wallSegs;
        for (let i = 0; i < wallSegs; i++) {
          const xa = xStart + i * segW;
          const xb = xa + segW;
          const xm = (xa + xb) * 0.5;
          const ya = yFn(xa);
          const yb = yFn(xb);
          const wallTop = 0.24;
          const wallBot = Math.min(ya, yb) - 0.42;
          const wallH = wallTop - wallBot;
          const underRailBridge = Math.abs(xm - WEST_RAIL_X) <= 3.35;

          if (wallH > 0.2) {
            for (const sgn of [-1, 1] as const) {
              const wz = szZ + sgn * 5.92; // inner face 5.72, outer face 6.12 (overlaps ±6.00 curb -> ZERO seam holes!)
              addWorldBox(segW + 0.10, wallH, 0.40, xm, (wallTop + wallBot) * 0.5, wz, mats.subwayTileWall, 6, false);
              if (!underRailBridge) {
                addWorldBox(segW + 0.10, 0.16, 0.48, xm, 0.32, wz, mats.limestone, 6, false);
                addWorldBox(segW + 0.10, 0.82, 0.14, xm, 0.80, wz, parapetSteelMat, 6, false);
                // Full-height collider: prevents sidewalk pedestrians falling in AND keeps underpass walkers inside
                rec.colliders.push(
                  localBoxToWorldAABB(cx, cz, 0, xm - cx, wz - cz, segW * 0.5 + 0.05, 0.24, 1.22, wallBot)
                );
              } else {
                // Under the overhead rail bridge: collider stops at -0.52 so track walkers pass freely at y=0!
                rec.colliders.push(
                  localBoxToWorldAABB(cx, cz, 0, xm - cx, wz - cz, segW * 0.5 + 0.05, 0.24, -0.52, wallBot)
                );
              }
            }
          }
        }

        // Overhead rail bridge slab, side girders & abutment cheeks owned by east half (-1, bz)
        if (side === 'east') {
          addWorldBox(6.8, 0.52, 12.24, WEST_RAIL_X, -0.26, szZ, parapetSteelMat, 10, true);
          for (const sgn of [-1, 1] as const) {
            const gx = WEST_RAIL_X + sgn * 3.30;
            addWorldBox(0.32, 1.55, 12.24, gx, 0.46, szZ, parapetSteelMat, 8, true);
            // Side-girder collider keeps track walkers safely on the overhead rail bridge
            rec.colliders.push(
              localBoxToWorldAABB(cx, cz, 0, gx - cx, szZLocal, 0.20, 6.0, 1.30, -0.10)
            );
          }
          pushLightAnchor(anchors, cx, cz, 0, WEST_RAIL_X - cx, -0.72, szZLocal, 0xffe2ad, 14, 20, 1.35, 0, false);
        }
      }
    };

    // -------------------------------------------------------------------------
    // Block (-1, bz) owns: tracks, viaducts, east crossing half, east siding platform
    // -------------------------------------------------------------------------
    if (bx === -1) {
      const zSouth = bz === 0 ? WEST_RAIL_TERMINAL_BUMPER_Z : cz + 35.0;
      const zNorth = cz - 35.0;

      addTrackSpan(zSouth, zNorth, -1, 0, false);
      if (bz === 0 || bz === -1 || bz === -2) {
        const t2South = Math.min(zSouth, WEST_RAIL_TERMINAL_BUMPER_Z);
        const t2North = Math.max(zNorth, -WEST_RAIL_TRACK2_MERGE_Q);
        if (t2North < t2South) {
          addTrackSpan(t2South, t2North, 1, 1, bz !== 0);
        }
      }
      if (isSiding || isWestRailSidingBz(bz - 1) || isWestRailSidingBz(bz + 1)) {
        addTrackSpan(zSouth, zNorth, 1, 0, true);
        if (isSiding) {
          addWorldBox(
            WEST_RAIL_SIDING_HALF_SEP * 2 + 2.9,
            0.09,
            WEST_RAIL_SIDING_FLAT_HALF * 2,
            WEST_RAIL_X,
            0.045,
            cz,
            ballastMat,
            10,
            false
          );
        }
      }

      if (bz === 0) {
        for (const bxW of [WEST_RAIL_X, -98.2]) {
          addWorldBox(2.3, 1.15, 0.72, bxW, 0.58, WEST_RAIL_TERMINAL_BUMPER_Z + 0.36, parapetSteelMat, 4, true);
          addWorldBox(2.45, 0.24, 0.24, bxW, 0.98, WEST_RAIL_TERMINAL_BUMPER_Z + 0.04, safetyStripMat, 4, false);
          rec.colliders.push(
            localBoxToWorldAABB(cx, cz, 0, bxW - cx, WEST_RAIL_TERMINAL_BUMPER_Z + 0.36, 1.2, 0.42, 1.4, 0.1)
          );
        }
      }

      if (!isViaduct && bz < 0 && !isSiding) {
        addWorldBox(0.30, 0.18, 58.0, WEST_RAIL_X - 3.05, 0.09, cz, mats.limestone, 10, false);
        addWorldBox(0.30, 0.18, 58.0, WEST_RAIL_X + 3.05, 0.09, cz, mats.limestone, 10, false);
      }

      if (bz < 0 && !isSiding && Math.abs(bz) % 5 === 0) {
        const sigX = WEST_RAIL_X + 3.55;
        addWorldBox(0.18, 3.8, 0.18, sigX, 1.9, cz, parapetSteelMat, 4, true);
        addWorldBox(0.46, 0.78, 0.36, sigX, 3.65, cz, parapetSteelMat, 4, false);
        const lamp = new THREE.Mesh(
          regTmp(new THREE.SphereGeometry(0.13, 8, 6)),
          Math.abs(bz) % 10 === 0 ? signalGreenMat : signalAmberMat
        );
        lamp.position.set(sigX - cx, 3.65, 0.2);
        bakeGroup.add(lamp);
      }

      // True-arch Roman Garden stone viaduct spanning bz ∈ [-35, +35]
      if (isViaduct) {
        const deckW = isSiding ? 10.0 : 6.2;
        addWorldBox(deckW, 0.72, GRID_STEP, WEST_RAIL_X, -0.36, cz, viaductStoneMat, 12, true);
        for (const sgn of [-1, 1] as const) {
          const px = WEST_RAIL_X + sgn * (deckW * 0.5 - 0.22);
          addWorldBox(0.38, 0.96, GRID_STEP, px, 0.48, cz, viaductStoneMat, 10, true);
          addWorldBox(0.14, 0.10, GRID_STEP, px, 1.02, cz, mats.agedBrass, 8, false);
        }
        const bayArchGeo = regTmp(
          createViaductArchWallGeo(14.0, -6.3, -0.72, 5.2, -5.0, deckW - 0.6)
        );
        for (let iz = -28; iz <= 28; iz += 14) {
          const archMesh = new THREE.Mesh(bayArchGeo, viaductStoneMat);
          archMesh.position.set(WEST_RAIL_X - cx, 0, iz);
          archMesh.receiveShadow = true;
          bakeGroup.add(archMesh);
        }
        for (const pzOff of [-21, -7, 7, 21]) {
          addWorldBox(deckW - 0.1, 0.46, 3.9, WEST_RAIL_X, -6.07, cz + pzOff, viaductStoneMat, 8, false);
          addWorldBox(deckW - 0.1, 0.36, 4.1, WEST_RAIL_X, -0.90, cz + pzOff, viaductStoneMat, 8, false);
          rec.colliders.push(
            localBoxToWorldAABB(cx, cz, 0, WEST_RAIL_X - cx, pzOff, (deckW - 0.6) * 0.5, 1.8, -0.6, -6.4)
          );
          pushLightAnchor(anchors, cx, cz, 0, WEST_RAIL_X - cx, 1.35, pzOff, 0xffdba0, 10, 16, 0.9, 0, false);
        }
      }

      buildCrossingHalf(bz, 'east');
      if (isSiding) {
        buildSidingPlatform('east');
      }
    }

    // -------------------------------------------------------------------------
    // Block (-2, bz) owns: west crossing half + west 20-block siding platform
    // -------------------------------------------------------------------------
    if (bx === -2) {
      buildCrossingHalf(bz, 'west');
      if (isSiding) {
        buildSidingPlatform('west');
      }
    }

    const bakedParts = bakeGroupToParts(bakeGroup, (g) => g);
    for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();
    const expandBox = new THREE.Box3();
    for (let i = 0; i < bakedParts.length; i++) {
      const part = bakedParts[i];
      const mesh = new THREE.Mesh(part.geo, part.mat);
      mesh.receiveShadow = part.receiveShadow;
      mesh.castShadow = !isSoftwareGl;
      rec.surfaceGroup.add(mesh);
      if (!part.geo.boundingBox) part.geo.computeBoundingBox();
      if (part.geo.boundingBox) {
        expandBox.copy(part.geo.boundingBox).translate(new THREE.Vector3(cx, 0, cz));
        rec.boundingBox.union(expandBox);
      }
    }

    rec.boundingBox.min.x = Math.min(rec.boundingBox.min.x, cx - 38);
    rec.boundingBox.max.x = Math.max(rec.boundingBox.max.x, cx + 38);
    rec.boundingBox.min.z = Math.min(rec.boundingBox.min.z, cz - 42);
    rec.boundingBox.max.z = Math.max(rec.boundingBox.max.z, cz + 42);
    if (getWestRailCrossingBounds(seed, bz)?.kind === 'bridge') {
      rec.boundingBox.max.y = Math.max(rec.boundingBox.max.y, WEST_RAIL_BRIDGE_DECK_Y + 7.0);
    }

    if (casters.length > 0) {
      const { mesh, bounds } = finalizeBlockShadowMesh(casters);
      rec.westRailShadowMesh = mesh;
      rec.westRailShadowBounds = bounds;
    }

    void WEST_RAIL_SIDING_INTERVAL_BLOCKS;
  }

  return { attachWestRailInfrastructure };
}
