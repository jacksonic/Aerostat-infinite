import * as THREE from 'three';
import {
  CityBlockRecord,
  CollisionBox,
  ConeLightData,
  GreenYardMimicLampMeshes,
  GreenYardSignalHeadMeshes,
  GreenYardSignalRig,
  LightAnchor,
  StaticOccluderRecord,
} from '../../types/world';
import {
  StaticShadowCaster,
  buildStaticOccluderRecord,
  buildStaticPerspectiveShadowVolumeGeometry,
} from '../shadowVolumes';
import {
  BLOCK_SIZE,
  CityBuilderContext,
  GRID_STEP,
  applyBoxWorldUVs,
  localBoxToWorldAABB,
  pushLightAnchor,
} from './shared';
import { StreetPropsGenerator } from './streetProps';
import {
  GREEN_YARD_CENTER_X,
  GREEN_YARD_EAST_PORTAL_GANTRY_X,
  GREEN_YARD_EAST_PORTAL_X,
  GREEN_YARD_EAST_GANTRY_X,
  GREEN_YARD_EAST_RAMP_END_X,
  GREEN_YARD_EAST_RAMP_START_X,
  GREEN_YARD_NORTH_TRACK_Z,
  GREEN_YARD_OFFICE_BOUNDS,
  GREEN_YARD_PLAT_COUNT,
  GREEN_YARD_PLAT_MAX_X,
  GREEN_YARD_PLAT_MIN_X,
  GREEN_YARD_PLAT_RAMP_LEN,
  GREEN_YARD_PLAT_WIDTH,
  GREEN_YARD_PLAT_Y,
  GREEN_YARD_SLOT_COUNT,
  GREEN_YARD_SOUTH_TRACK_Z,
  GREEN_YARD_STREETLIGHT_POS,
  GREEN_YARD_UNDERGROUND_FLOOR_Y,
  GREEN_YARD_WEST_GANTRY_X,
  GREEN_YARD_WEST_PORTAL_GANTRY_X,
  GREEN_YARD_WEST_PORTAL_X,
  GREEN_YARD_WEST_RAMP_END_X,
  GREEN_YARD_WEST_RAMP_START_X,
  GREEN_YARD_WORKSHOPS,
  YardTrackPolylinePoint,
  evalGreenYardRailY,
  getGreenYardPlatformZ,
  getGreenYardSlotZ,
  getGreenYardVisualTrackPolylines,
} from './greenYardPath';
import { GreenYardSimulation } from './greenYardSimulation';
import { GreenYardWorkshopBuildTarget, createGreenYardWorkshopKit } from './greenYardWorkshop';

export interface GreenYardGenerator {
  buildGreenYardBlock: (
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    rng: () => number,
    key: string
  ) => CityBlockRecord;
  updateGreenYardSignals: (rec: CityBlockRecord, sim: GreenYardSimulation) => void;
}

/**
 * Merges two simple geometries offset along +/-X into one double-sided signal lens geometry
 * so updating a single mesh material updates both West-facing and East-facing lenses.
 */
function buildDualDiskGeometry(radius: number, halfOffsetX: number): THREE.BufferGeometry {
  const gEast = new THREE.CylinderGeometry(radius, radius, 0.03, 12);
  gEast.rotateZ(Math.PI / 2);
  gEast.translate(halfOffsetX, 0, 0);

  const gWest = new THREE.CylinderGeometry(radius, radius, 0.03, 12);
  gWest.rotateZ(Math.PI / 2);
  gWest.translate(-halfOffsetX, 0, 0);

  const posA = gEast.getAttribute('position');
  const normA = gEast.getAttribute('normal');
  const idxA = gEast.getIndex();
  const posB = gWest.getAttribute('position');
  const normB = gWest.getAttribute('normal');
  const idxB = gWest.getIndex();

  const totalVerts = posA.count + posB.count;
  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  positions.set(posA.array as Float32Array, 0);
  positions.set(posB.array as Float32Array, posA.count * 3);
  normals.set(normA.array as Float32Array, 0);
  normals.set(normB.array as Float32Array, posA.count * 3);

  const aIdxCount = idxA ? idxA.count : 0;
  const bIdxCount = idxB ? idxB.count : 0;
  const indices = new Uint16Array(aIdxCount + bIdxCount);
  if (idxA) indices.set(idxA.array as Uint16Array, 0);
  if (idxB) {
    const arrB = idxB.array;
    for (let i = 0; i < bIdxCount; i++) {
      indices[aIdxCount + i] = arrB[i] + posA.count;
    }
  }

  gEast.dispose();
  gWest.dispose();

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.setIndex(new THREE.BufferAttribute(indices, 1));
  return merged;
}

function buildSwitchTrackGroup(
  polylines: YardTrackPolylinePoint[][],
  railMat: THREE.Material,
  tieMat: THREE.Material,
  standMat: THREE.Material,
  targetMat: THREE.Material,
  minX: number,
  maxX: number,
  cx: number,
  cz: number
): THREE.Group {
  const group = new THREE.Group();
  const tieMatrices: THREE.Matrix4[] = [];
  const railMatrices: THREE.Matrix4[] = [];
  const dummy = new THREE.Object3D();

  const halfGauge = 0.72;
  const railY = -0.04;
  const tieY = -0.11;

  for (let tIdx = 0; tIdx < polylines.length; tIdx++) {
    const poly = polylines[tIdx];
    let tieAccum = 0;
    for (let i = 0; i < poly.length - 1; i++) {
      const a = poly[i];
      const b = poly[i + 1];
      const midX = 0.5 * (a.x + b.x);
      if (midX < minX || midX > maxX) continue;
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const segLen = Math.hypot(dx, dz);
      if (segLen < 0.05) continue;

      const tx = dx / segLen;
      const tz = dz / segLen;
      const nx = -tz;
      const nz = tx;
      const yaw = Math.atan2(-tz, tx);
      const midZ = 0.5 * (a.z + b.z);

      for (const side of [-1, 1]) {
        dummy.position.set(
          midX + nx * halfGauge * side - cx,
          railY,
          midZ + nz * halfGauge * side - cz
        );
        dummy.rotation.set(0, yaw, 0);
        dummy.scale.set(segLen + 0.08, 1, 1);
        dummy.updateMatrix();
        railMatrices.push(dummy.matrix.clone());
      }

      tieAccum += segLen;
      while (tieAccum >= 0.95) {
        tieAccum -= 0.95;
        const frac = Math.max(0, Math.min(1, 1 - tieAccum / segLen));
        const px = a.x + dx * frac;
        const pz = a.z + dz * frac;
        dummy.position.set(px - cx, tieY, pz - cz);
        dummy.rotation.set(0, yaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        tieMatrices.push(dummy.matrix.clone());
      }
    }
  }

  if (railMatrices.length > 0) {
    const unitRailGeo = new THREE.BoxGeometry(1.0, 0.11, 0.11);
    const railInst = new THREE.InstancedMesh(unitRailGeo, railMat, railMatrices.length);
    for (let i = 0; i < railMatrices.length; i++) {
      railInst.setMatrixAt(i, railMatrices[i]);
    }
    railInst.instanceMatrix.needsUpdate = true;
    railInst.receiveShadow = true;
    group.add(railInst);
  }

  if (tieMatrices.length > 0) {
    const tieGeo = new THREE.BoxGeometry(0.28, 0.09, 2.24);
    const tieInst = new THREE.InstancedMesh(tieGeo, tieMat, tieMatrices.length);
    for (let i = 0; i < tieMatrices.length; i++) {
      tieInst.setMatrixAt(i, tieMatrices[i]);
    }
    tieInst.instanceMatrix.needsUpdate = true;
    tieInst.receiveShadow = true;
    group.add(tieInst);
  }

  // Dwarf switch harp stands near main throat frog positions
  const harpBaseGeo = new THREE.BoxGeometry(0.28, 0.18, 0.28);
  const harpMastGeo = new THREE.CylinderGeometry(0.035, 0.045, 0.85, 6);
  const harpTargetGeo = new THREE.BoxGeometry(0.04, 0.26, 0.26);
  const isWest = minX < GREEN_YARD_CENTER_X;
  const standSpecs: Array<[number, number]> = isWest
    ? [
        [594.0, 4.9],
        [594.0, 14.0],
        [616.0, 4.9],
        [616.0, 14.0],
        [635.0, -3.5],
        [644.0, -10.8],
        [638.0, 15.2],
        [647.0, 22.8],
      ]
    : [
        [806.0, 4.9],
        [806.0, 14.0],
        [784.0, 4.9],
        [784.0, 14.0],
        [765.0, -3.5],
        [756.0, -10.8],
        [762.0, 15.2],
        [753.0, 22.8],
      ];

  for (let i = 0; i < standSpecs.length; i++) {
    const [sx, sz] = standSpecs[i];
    const base = new THREE.Mesh(harpBaseGeo, standMat);
    base.position.set(sx - cx, -0.05, sz - cz);
    const mast = new THREE.Mesh(harpMastGeo, standMat);
    mast.position.set(sx - cx, 0.36, sz - cz);
    const target = new THREE.Mesh(harpTargetGeo, targetMat);
    target.position.set(sx - cx, 0.72, sz - cz);
    group.add(base, mast, target);
  }

  return group;
}

export function createGreenYardGenerator(
  ctx: CityBuilderContext,
  streetProps: StreetPropsGenerator
): GreenYardGenerator {
  const {
    mats,
    isSoftwareGl,
    regGeo,
    regMat,
    regTex,
    pushStaticBoxCaster,
    finalizeBlockShadowMesh,
    redSigMat,
    greenSigMat,
  } = ctx;
  const { buildStreetlamp, ledgerBookGeo, ledgerPenGeo } = streetProps;
  const workshopKit = createGreenYardWorkshopKit(ctx);

  // Signal lens materials (bright emissive for lit aspects, dark glass for off lenses)
  const lensOffMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x161a18,
      emissive: 0x050605,
      emissiveIntensity: 0.15,
      roughness: 0.35,
      metalness: 0.25,
    })
  );
  const redLitMat = regMat(
    new THREE.MeshBasicMaterial({
      color: 0xff3b28,
    })
  );
  const amberLitMat = regMat(
    new THREE.MeshBasicMaterial({
      color: 0xffbf2e,
    })
  );
  const greenLitMat = regMat(
    new THREE.MeshBasicMaterial({
      color: 0x3eff8a,
    })
  );

  // Office mimic board lamp materials
  const mimicEmptyMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x202624,
      emissive: 0x040605,
      emissiveIntensity: 0.2,
      roughness: 0.45,
      metalness: 0.2,
    })
  );
  const mimicParkedMat = regMat(
    new THREE.MeshBasicMaterial({
      color: 0xd99432,
    })
  );
  const mimicPreDepartMat = regMat(
    new THREE.MeshBasicMaterial({
      color: 0x48ff8d,
    })
  );
  const mimicMovingMat = regMat(
    new THREE.MeshBasicMaterial({
      color: 0x40e8ff,
    })
  );

  // Office clear glass & enamel green hardware (consistent with IRT booths)
  const officeGlassMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xd2e9e2,
      transparent: true,
      opacity: 0.18,
      roughness: 0.08,
      metalness: 0.14,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  );
  const enamelGreenMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x1d4034,
      roughness: 0.36,
      metalness: 0.35,
    })
  );
  const signalHousingMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x1a1e22,
      roughness: 0.54,
      metalness: 0.55,
    })
  );

  // Signs for Yardmaster's Office, Mimic Board, and Sealed N-S Bulkhead
  const yardSignMat = mats.createSubwaySignMaterial('IRT GREEN LINE · SWITCHING YARD');
  const officeSignMat = mats.createSubwaySignMaterial("YARDMASTER'S OFFICE");
  const bulkheadSignMat = mats.createSubwaySignMaterial('YARD SERVICE TRACKS · AUTHORIZED ONLY');

  // Canvas texture for the 10-track interlocking mimic diagram faceplate inside the office
  const mimicFaceMat = (() => {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 256;
    const c = canvas.getContext('2d')!;
    c.fillStyle = '#0e1614';
    c.fillRect(0, 0, 512, 256);
    c.strokeStyle = '#c89b54';
    c.lineWidth = 4;
    c.strokeRect(8, 8, 496, 240);
    c.fillStyle = '#f2e8cf';
    c.font = 'bold 20px monospace';
    c.textAlign = 'center';
    c.fillText('IRT GREEN LINE · INTERLOCKING BOARD', 256, 36);
    c.font = 'bold 14px monospace';
    c.textAlign = 'left';
    for (let i = 0; i < 10; i++) {
      const y = 62 + i * 18;
      c.fillStyle = '#92b4a4';
      c.fillText(`TRK ${String(i + 1).padStart(2, '0')}`, 26, y);
      c.strokeStyle = '#335244';
      c.lineWidth = 3;
      c.beginPath();
      c.moveTo(98, y - 5);
      c.lineTo(442, y - 5);
      c.stroke();
    }
    c.fillStyle = '#c89b54';
    c.font = 'bold 12px monospace';
    c.fillText('AMBER=PARKED   GREEN=10s WARMUP   CYAN=SWITCHING', 26, 240);

    const tex = regTex(new THREE.CanvasTexture(canvas));
    tex.colorSpace = THREE.SRGBColorSpace;
    return regMat(
      new THREE.MeshStandardMaterial({
        map: tex,
        emissiveMap: tex,
        emissive: 0x8fb8a4,
        emissiveIntensity: 0.25,
        roughness: 0.42,
        metalness: 0.15,
      })
    );
  })();

  // Shared dual-face signal lens geometries
  const gantryLensGeo = regGeo(buildDualDiskGeometry(0.16, 0.23));
  const gantryHeadBoxGeo = regGeo(new THREE.BoxGeometry(0.44, 1.32, 0.5));
  const gantryVisorGeo = regGeo(new THREE.BoxGeometry(0.22, 0.04, 0.34));
  const portalHeadBoxGeo = regGeo(new THREE.BoxGeometry(0.44, 0.94, 0.5));
  const portalLensGeo = regGeo(buildDualDiskGeometry(0.15, 0.23));
  const mimicBulbGeo = regGeo(new THREE.SphereGeometry(0.055, 8, 6));

  function updateGreenYardSignals(rec: CityBlockRecord, sim: GreenYardSimulation): void {
    const rig = rec.greenYardSignals;
    if (!rig) return;

    for (let i = 0; i < rig.gantryHeads.length; i++) {
      const h = rig.gantryHeads[i];
      const aspect = sim.getGantrySignalAspect(h.end, h.slot ?? 0);
      h.redLens.material = aspect === 'red' ? redLitMat : lensOffMat;
      if (h.yellowLens) {
        h.yellowLens.material = aspect === 'yellow' ? amberLitMat : lensOffMat;
      }
      h.greenLens.material = aspect === 'green' ? greenLitMat : lensOffMat;
    }

    for (let i = 0; i < rig.portalHeads.length; i++) {
      const h = rig.portalHeads[i];
      const aspect = sim.getPortalSignalAspect(h.end, h.track ?? 0);
      h.redLens.material = aspect === 'red' ? redLitMat : lensOffMat;
      h.greenLens.material = aspect === 'green' ? greenLitMat : lensOffMat;
    }

    for (let i = 0; i < rig.mimicLamps.length; i++) {
      const m = rig.mimicLamps[i];
      const st = sim.getSlotMimicState(m.slot);
      m.lamp.material =
        st === 'moving'
          ? mimicMovingMat
          : st === 'pre_depart'
            ? mimicPreDepartMat
            : st === 'parked'
              ? mimicParkedMat
              : mimicEmptyMat;
    }
  }

  function buildGreenYardBlock(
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
    const undergroundGroup = new THREE.Group();
    undergroundGroup.visible = false;
    blockGroup.add(surfaceGroup, undergroundGroup);

    const colliders: CollisionBox[] = [];
    const skyObstacles: CollisionBox[] = [];
    const lightAnchors: LightAnchor[] = [];
    const surfaceCasters: StaticShadowCaster[] = [];
    const undergroundOccluders: StaticOccluderRecord[] = [];
    const tunnelLights: ConeLightData[] = [];
    const greenYardLights: ConeLightData[] = [];

    const gantryHeads: GreenYardSignalHeadMeshes[] = [];
    const portalHeads: GreenYardSignalHeadMeshes[] = [];
    const mimicLamps: GreenYardMimicLampMeshes[] = [];

    const ugCasters: StaticShadowCaster[] = [];

    // Car repair workshop scenery (North corners) & parts storage (South corners) target
    const workshopTarget: GreenYardWorkshopBuildTarget = {
      cx,
      cz,
      key,
      rng,
      surfaceGroup,
      colliders,
      skyObstacles,
      surfaceCasters,
      lightAnchors,
      buildStreetlamp,
    };

    const sHalf = GRID_STEP / 2; // 35
    const bHalf = BLOCK_SIZE / 2; // 29

    // Helper: add world-coordinate aligned box in surfaceGroup (translating from block center cx, cz)
    const addWorldBox = (
      target: THREE.Group,
      wxMin: number,
      wxMax: number,
      yMin: number,
      yMax: number,
      wzMin: number,
      wzMax: number,
      mat: THREE.Material,
      uvScale = 12,
      castShadow = false,
      receiveShadow = true,
      addCaster = false
    ): THREE.Mesh => {
      const w = wxMax - wxMin;
      const h = yMax - yMin;
      const d = wzMax - wzMin;
      const wx = 0.5 * (wxMin + wxMax);
      const wy = 0.5 * (yMin + yMax);
      const wz = 0.5 * (wzMin + wzMax);
      const mesh = new THREE.Mesh(
        applyBoxWorldUVs(new THREE.BoxGeometry(w, h, d), w, h, d, uvScale),
        mat
      );
      mesh.position.set(wx - cx, wy, wz - cz);
      mesh.castShadow = castShadow && !isSoftwareGl;
      mesh.receiveShadow = receiveShadow;
      target.add(mesh);
      if (addCaster) {
        pushStaticBoxCaster(surfaceCasters, cx, cz, 0, wx - cx, wy, wz - cz, w, h, d);
      }
      return mesh;
    };

    const addWorldAsphalt = (wxMin: number, wxMax: number, wzMin: number, wzMax: number) => {
      const w = wxMax - wxMin;
      const d = wzMax - wzMin;
      if (w <= 0 || d <= 0) return;
      const geo = new THREE.PlaneGeometry(w, d);
      geo.rotateX(-Math.PI / 2);
      const uv = geo.attributes.uv;
      for (let i = 0; i < uv.count; i++) {
        uv.setXY(i, uv.getX(i) * (w / GRID_STEP), uv.getY(i) * (d / GRID_STEP));
      }
      const mesh = new THREE.Mesh(geo, mats.asphalt);
      mesh.position.set(0.5 * (wxMin + wxMax) - cx, 0.0, 0.5 * (wzMin + wzMax) - cz);
      mesh.receiveShadow = true;
      surfaceGroup.add(mesh);
    };

    const addFenceSpan = (
      wx0: number,
      wz0: number,
      wx1: number,
      wz1: number,
      baseY = 0.14
    ) => {
      const dx = wx1 - wx0;
      const dz = wz1 - wz0;
      const len = Math.hypot(dx, dz);
      if (len < 0.4) return;
      const yaw = Math.atan2(-dz, dx);
      const mx = 0.5 * (wx0 + wx1) - cx;
      const mz = 0.5 * (wz0 + wz1) - cz;
      const fg = new THREE.Group();
      fg.position.set(mx, baseY, mz);
      fg.rotation.y = yaw;

      // Bottom & top rails
      const railGeo = new THREE.BoxGeometry(len, 0.06, 0.06);
      const topRail = new THREE.Mesh(railGeo, mats.rustedIron);
      topRail.position.set(0, 1.78, 0);
      const midRail = new THREE.Mesh(railGeo, mats.rustedIron);
      midRail.position.set(0, 0.96, 0);
      const botRail = new THREE.Mesh(railGeo, mats.rustedIron);
      botRail.position.set(0, 0.14, 0);
      fg.add(topRail, midRail, botRail);

      // Posts every ~3.2m
      const nPosts = Math.max(2, Math.round(len / 3.2) + 1);
      const postGeo = new THREE.BoxGeometry(0.11, 1.92, 0.11);
      const postInst = new THREE.InstancedMesh(postGeo, mats.rustedIron, nPosts);
      const pDummy = new THREE.Object3D();
      for (let i = 0; i < nPosts; i++) {
        const u = nPosts === 1 ? 0 : (i / (nPosts - 1) - 0.5) * len;
        pDummy.position.set(u, 0.96, 0);
        pDummy.updateMatrix();
        postInst.setMatrixAt(i, pDummy.matrix);
      }
      postInst.instanceMatrix.needsUpdate = true;
      fg.add(postInst);

      // Pickets every 0.36m
      const nPickets = Math.max(2, Math.floor(len / 0.36));
      const picketGeo = new THREE.BoxGeometry(0.032, 1.62, 0.032);
      const picketInst = new THREE.InstancedMesh(picketGeo, mats.rustedIron, nPickets);
      for (let i = 0; i < nPickets; i++) {
        const u = ((i + 0.5) / nPickets - 0.5) * len;
        pDummy.position.set(u, 0.96, 0);
        pDummy.updateMatrix();
        picketInst.setMatrixAt(i, pDummy.matrix);
      }
      picketInst.instanceMatrix.needsUpdate = true;
      fg.add(picketInst);

      surfaceGroup.add(fg);

      const minX = Math.min(wx0, wx1) - cx;
      const maxX = Math.max(wx0, wx1) - cx;
      const minZ = Math.min(wz0, wz1) - cz;
      const maxZ = Math.max(wz0, wz1) - cz;
      colliders.push(
        localBoxToWorldAABB(
          cx,
          cz,
          0,
          0.5 * (minX + maxX),
          0.5 * (minZ + maxZ),
          Math.max(0.14, 0.5 * (maxX - minX)),
          Math.max(0.14, 0.5 * (maxZ - minZ)),
          baseY + 2.0,
          baseY - 0.4
        )
      );
      pushStaticBoxCaster(
        surfaceCasters,
        cx,
        cz,
        0,
        0.5 * (minX + maxX),
        baseY + 0.95,
        0.5 * (minZ + maxZ),
        Math.max(0.16, maxX - minX),
        1.85,
        Math.max(0.16, maxZ - minZ)
      );
    };

    const addSteelRailing = (
      wx0: number,
      wz0: number,
      wx1: number,
      wz1: number,
      baseY = 0.32
    ) => {
      const dx = wx1 - wx0;
      const dz = wz1 - wz0;
      const len = Math.hypot(dx, dz);
      if (len < 0.3) return;
      const yaw = Math.atan2(-dz, dx);
      const rg = new THREE.Group();
      rg.position.set(0.5 * (wx0 + wx1) - cx, baseY, 0.5 * (wz0 + wz1) - cz);
      rg.rotation.y = yaw;

      const railGeo = new THREE.BoxGeometry(len, 0.055, 0.055);
      const topR = new THREE.Mesh(railGeo, mats.rustedIron);
      topR.position.set(0, 1.05, 0);
      const midR = new THREE.Mesh(railGeo, mats.rustedIron);
      midR.position.set(0, 0.54, 0);
      rg.add(topR, midR);

      const nPosts = Math.max(2, Math.round(len / 2.5) + 1);
      const pGeo = new THREE.BoxGeometry(0.08, 1.08, 0.08);
      const pInst = new THREE.InstancedMesh(pGeo, mats.rustedIron, nPosts);
      const pDum = new THREE.Object3D();
      for (let i = 0; i < nPosts; i++) {
        const u = nPosts === 1 ? 0 : (i / (nPosts - 1) - 0.5) * len;
        pDum.position.set(u, 0.54, 0);
        pDum.updateMatrix();
        pInst.setMatrixAt(i, pDum.matrix);
      }
      pInst.instanceMatrix.needsUpdate = true;
      rg.add(pInst);
      surfaceGroup.add(rg);

      const minX = Math.min(wx0, wx1) - cx;
      const maxX = Math.max(wx0, wx1) - cx;
      const minZ = Math.min(wz0, wz1) - cz;
      const maxZ = Math.max(wz0, wz1) - cz;
      colliders.push(
        localBoxToWorldAABB(
          cx,
          cz,
          0,
          0.5 * (minX + maxX),
          0.5 * (minZ + maxZ),
          Math.max(0.12, 0.5 * (maxX - minX)),
          Math.max(0.12, 0.5 * (maxZ - minZ)),
          baseY + 1.35,
          baseY - 0.4
        )
      );
    };

    const addGantrySignalHead = (
      end: 'west' | 'east',
      slot: number,
      gx: number,
      gz: number,
      baseY: number
    ) => {
      const lx = gx - cx;
      const lz = gz - cz;
      const housing = new THREE.Mesh(gantryHeadBoxGeo, signalHousingMat);
      housing.position.set(lx, baseY, lz);
      housing.castShadow = !isSoftwareGl;
      surfaceGroup.add(housing);

      const makeLens = (dy: number): THREE.Mesh => {
        const lens = new THREE.Mesh(gantryLensGeo, lensOffMat);
        lens.position.set(lx, baseY + dy, lz);
        surfaceGroup.add(lens);
        // Upper metal hood visors on both East and West signal faces
        for (const s of [-1, 1]) {
          const visor = new THREE.Mesh(gantryVisorGeo, signalHousingMat);
          visor.position.set(lx + s * 0.31, baseY + dy + 0.16, lz);
          surfaceGroup.add(visor);
        }
        return lens;
      };

      const redLens = makeLens(0.38);
      const yellowLens = makeLens(0.0);
      const greenLens = makeLens(-0.38);

      gantryHeads.push({ end, slot, redLens, yellowLens, greenLens });
    };

    const addPortalSignalHead = (
      end: 'west' | 'east',
      track: 0 | 1,
      gx: number,
      gz: number,
      baseY: number
    ) => {
      const lx = gx - cx;
      const lz = gz - cz;
      const housing = new THREE.Mesh(portalHeadBoxGeo, signalHousingMat);
      housing.position.set(lx, baseY, lz);
      housing.castShadow = !isSoftwareGl;
      surfaceGroup.add(housing);

      const makeLens = (dy: number): THREE.Mesh => {
        const lens = new THREE.Mesh(portalLensGeo, lensOffMat);
        lens.position.set(lx, baseY + dy, lz);
        surfaceGroup.add(lens);
        for (const s of [-1, 1]) {
          const visor = new THREE.Mesh(gantryVisorGeo, signalHousingMat);
          visor.position.set(lx + s * 0.31, baseY + dy + 0.15, lz);
          surfaceGroup.add(visor);
        }
        return lens;
      };

      const redLens = makeLens(0.21);
      const greenLens = makeLens(-0.21);
      portalHeads.push({ end, track, redLens, greenLens });
    };

    const blockMinX = cx - sHalf;
    const blockMaxX = cx + sHalf;
    const yardMinX = Math.max(blockMinX, cx - bHalf); // only bx=8 clamps West to -bHalf (531)
    const yardMaxX = Math.min(blockMaxX, cx + bHalf); // only bx=12 clamps East to +bHalf (869)
    const walkMinX = bx === 8 ? cx - bHalf : blockMinX;
    const walkMaxX = bx === 12 ? cx + bHalf : blockMaxX;

    // 1. Perimeter Open Roads (North/South asphalt outside z = ±29, plus outer W/E streets on bx=8 / bx=12)
    addWorldAsphalt(blockMinX, blockMaxX, -sHalf, -bHalf);
    addWorldAsphalt(blockMinX, blockMaxX, bHalf, sHalf);
    if (bx === 8) {
      addWorldAsphalt(blockMinX, cx - bHalf, -bHalf, bHalf); // sx=8 outer West road
    }
    if (bx === 12) {
      addWorldAsphalt(cx + bHalf, blockMaxX, -bHalf, bHalf); // sx=13 outer East road
    }

    // Continuous North & South sidewalks (y = 0.14) across every block
    addWorldBox(surfaceGroup, walkMinX, walkMaxX, 0.0, 0.14, -bHalf, -26.8, mats.sidewalk, BLOCK_SIZE);
    addWorldBox(surfaceGroup, walkMinX, walkMaxX, 0.0, 0.14, 26.8, bHalf, mats.sidewalk, BLOCK_SIZE);

    // North-South transfer corridor bulkhead seal on even blocks (bx = 8, 10, 12)
    if (bx % 2 === 0) {
      const bulkMinX = cx - 23.15;
      const bulkMaxX = cx - 18.85;
      addWorldBox(
        undergroundGroup,
        bulkMinX,
        bulkMaxX,
        GREEN_YARD_UNDERGROUND_FLOOR_Y - 0.12,
        -1.75,
        -35.0,
        -34.65,
        mats.subwayTileWall,
        14
      );
      addWorldBox(
        undergroundGroup,
        bulkMinX,
        bulkMaxX,
        -1.75,
        -1.3,
        -35.0,
        -34.45,
        mats.sootConcrete,
        12
      );
      const sign = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 0.65), bulkheadSignMat);
      sign.position.set(-21.0, -3.55, -34.62);
      sign.rotation.y = Math.PI;
      undergroundGroup.add(sign);
      colliders.push(localBoxToWorldAABB(cx, cz, 0, -21.0, -34.7, 2.2, 0.45, -1.7, -6.6));
      pushStaticBoxCaster(ugCasters, cx, cz, 0, -21.0, -4.1, -34.82, 4.3, 4.8, 0.35);
    }

    // 2. Block-Specific Layout
    if (bx === 8 || bx === 12) {
      const isWest = bx === 8;
      const portalX = isWest ? GREEN_YARD_WEST_PORTAL_X : GREEN_YARD_EAST_PORTAL_X;
      const rampStartX = isWest ? GREEN_YARD_WEST_RAMP_START_X : GREEN_YARD_EAST_RAMP_START_X;
      const rampEndX = isWest ? GREEN_YARD_WEST_RAMP_END_X : GREEN_YARD_EAST_RAMP_END_X;
      const portalGantryX = isWest
        ? GREEN_YARD_WEST_PORTAL_GANTRY_X
        : GREEN_YARD_EAST_PORTAL_GANTRY_X;

      const innerMinX = isWest ? yardMinX : blockMinX;
      const innerMaxX = isWest ? blockMaxX : yardMaxX;
      const cutMinX = isWest ? portalX : rampStartX;
      const cutMaxX = isWest ? rampEndX : portalX;
      const capMinX = isWest ? yardMinX : portalX;
      const capMaxX = isWest ? portalX : yardMaxX;

      // Sidewalk concrete cap above the short underground portal stub (x = 531..532.5 or 867.5..869)
      addWorldBox(surfaceGroup, capMinX, capMaxX, -0.02, 0.14, -26.8, 26.8, mats.sidewalk, BLOCK_SIZE);

      // Sidewalk flanking aprons N & S of the open-cut tunnel ramp
      addWorldBox(surfaceGroup, cutMinX, cutMaxX, -0.02, 0.14, -26.8, 3.62, mats.sidewalk, BLOCK_SIZE);
      addWorldBox(surfaceGroup, cutMinX, cutMaxX, -0.02, 0.14, 15.18, 26.8, mats.sidewalk, BLOCK_SIZE);

      // Flat gravel ballast transition at yard end (592..595 on West, 805..808 on East)
      if (isWest) {
        addWorldBox(surfaceGroup, rampEndX, blockMaxX, -0.5, -0.14, -26.8, 26.8, mats.gravelBallast, 14);
      } else {
        addWorldBox(surfaceGroup, blockMinX, rampStartX, -0.5, -0.14, -26.8, 26.8, mats.gravelBallast, 14);
      }

      // Retaining concrete walls flanking the open trench (z = 3.62..4.07 & 14.73..15.18)
      addWorldBox(
        surfaceGroup,
        cutMinX,
        cutMaxX,
        -7.45,
        0.32,
        3.62,
        4.07,
        mats.sootConcrete,
        12,
        false,
        true,
        true
      );
      addWorldBox(
        surfaceGroup,
        cutMinX,
        cutMaxX,
        -7.45,
        0.32,
        14.73,
        15.18,
        mats.sootConcrete,
        12,
        false,
        true,
        true
      );
      // Limestone coping caps along top of trench retaining walls
      addWorldBox(surfaceGroup, cutMinX, cutMaxX, 0.32, 0.42, 3.55, 4.14, mats.limestone, 12);
      addWorldBox(surfaceGroup, cutMinX, cutMaxX, 0.32, 0.42, 14.66, 15.25, mats.limestone, 12);

      // Guardrails along open-cut retaining walls (only above y=0.32) + below-grade concrete trench wall colliders
      addSteelRailing(cutMinX, 3.74, cutMaxX, 3.74, 0.42);
      addSteelRailing(cutMinX, 15.06, cutMaxX, 15.06, 0.42);
      const trenchMidX = 0.5 * (cutMinX + cutMaxX);
      const trenchHalfX = 0.5 * (cutMaxX - cutMinX);
      colliders.push(
        localBoxToWorldAABB(cx, cz, 0, trenchMidX - cx, 3.845 - cz, trenchHalfX, 0.23, 0.45, -7.6),
        localBoxToWorldAABB(cx, cz, 0, trenchMidX - cx, 14.955 - cz, trenchHalfX, 0.23, 0.45, -7.6)
      );

      // Sloped concrete ramp ballast floor + sloped ties + continuous 2-track sloped rails
      const slopeSegCount = 24;
      const rampDX = (cutMaxX - cutMinX) / slopeSegCount;
      const tieGeo = new THREE.BoxGeometry(0.28, 0.09, 2.24);
      const railGeo = new THREE.BoxGeometry(rampDX + 0.06, 0.11, 0.11);
      const bedGeo = new THREE.BoxGeometry(rampDX + 0.08, 0.35, 10.66);

      const slopeBedInst = new THREE.InstancedMesh(bedGeo, mats.gravelBallast, slopeSegCount);
      const slopeRailInst = new THREE.InstancedMesh(railGeo, mats.streetcarRailSteel, slopeSegCount * 4);
      const slopeTieCount = Math.floor((cutMaxX - cutMinX) / 1.05);
      const slopeTieInst = new THREE.InstancedMesh(tieGeo, mats.mahoganyWood, slopeTieCount * 2);

      const sDummy = new THREE.Object3D();
      let railMatIdx = 0;
      for (let i = 0; i < slopeSegCount; i++) {
        const x0 = cutMinX + i * rampDX;
        const x1 = x0 + rampDX;
        const xm = 0.5 * (x0 + x1);
        const s0 = evalGreenYardRailY(x0);
        const s1 = evalGreenYardRailY(x1);
        const sm = evalGreenYardRailY(xm);
        const pitch = Math.atan2(s1.y - s0.y, rampDX);

        sDummy.position.set(xm - cx, sm.y - 0.315, 9.4 - cz);
        sDummy.rotation.set(0, 0, pitch);
        sDummy.scale.set(1 / Math.max(0.92, Math.cos(pitch)), 1, 1);
        sDummy.updateMatrix();
        slopeBedInst.setMatrixAt(i, sDummy.matrix);

        for (const zCenter of [GREEN_YARD_NORTH_TRACK_Z, GREEN_YARD_SOUTH_TRACK_Z]) {
          for (const side of [-0.72, 0.72]) {
            sDummy.position.set(xm - cx, sm.y - 0.055, zCenter + side - cz);
            sDummy.rotation.set(0, 0, pitch);
            sDummy.scale.set(1 / Math.max(0.92, Math.cos(pitch)), 1, 1);
            sDummy.updateMatrix();
            slopeRailInst.setMatrixAt(railMatIdx++, sDummy.matrix);
          }
        }
      }
      slopeBedInst.instanceMatrix.needsUpdate = true;
      slopeBedInst.receiveShadow = true;
      slopeRailInst.instanceMatrix.needsUpdate = true;

      let sTieIdx = 0;
      for (let i = 0; i < slopeTieCount; i++) {
        const tx = cutMinX + (i + 0.5) * ((cutMaxX - cutMinX) / slopeTieCount);
        const st = evalGreenYardRailY(tx);
        const pitch = st.pitch;
        for (const zCenter of [GREEN_YARD_NORTH_TRACK_Z, GREEN_YARD_SOUTH_TRACK_Z]) {
          sDummy.position.set(tx - cx, st.y - 0.11, zCenter - cz);
          sDummy.rotation.set(0, 0, pitch);
          sDummy.scale.set(1, 1, 1);
          sDummy.updateMatrix();
          slopeTieInst.setMatrixAt(sTieIdx++, sDummy.matrix);
        }
      }
      slopeTieInst.instanceMatrix.needsUpdate = true;
      surfaceGroup.add(slopeBedInst, slopeRailInst, slopeTieInst);

      // Limestone & Sootsone Tunnel Portal Headwall & Arch at portalX (532.5 / 867.5)
      const pFacing = isWest ? 1 : -1;
      addWorldBox(
        surfaceGroup,
        portalX - 0.45,
        portalX + 0.45,
        -1.1,
        0.95,
        3.35,
        15.45,
        mats.limestone,
        12,
        true,
        true,
        true
      );
      addWorldBox(
        surfaceGroup,
        portalX - 0.52,
        portalX + 0.52,
        0.95,
        1.15,
        3.2,
        15.6,
        mats.limestone,
        12,
        false,
        true,
        true
      );
      // Central stone pier between Track 0 and Track 1 barrels + flanking limestone pilasters
      addWorldBox(
        surfaceGroup,
        portalX - 0.5,
        portalX + 0.5,
        -7.4,
        -0.8,
        9.1,
        9.7,
        mats.limestone,
        12,
        true,
        true,
        true
      );
      addWorldBox(
        surfaceGroup,
        portalX - 0.52,
        portalX + 0.52,
        -7.4,
        0.95,
        3.35,
        4.12,
        mats.limestone,
        12,
        false,
        true,
        true
      );
      addWorldBox(
        surfaceGroup,
        portalX - 0.52,
        portalX + 0.52,
        -7.4,
        0.95,
        14.68,
        15.45,
        mats.limestone,
        12,
        false,
        true,
        true
      );
      colliders.push(
        localBoxToWorldAABB(cx, cz, 0, portalX - cx, 9.4 - cz, 0.55, 6.1, 1.35, -0.35),
        localBoxToWorldAABB(cx, cz, 0, portalX - cx, 9.4 - cz, 0.45, 0.36, -0.5, -7.6)
      );
      const portalPlaque = new THREE.Mesh(
        new THREE.PlaneGeometry(5.6, 0.72),
        yardSignMat
      );
      portalPlaque.position.set(portalX + pFacing * 0.48 - cx, 0.25, 9.4 - cz);
      portalPlaque.rotation.y = pFacing > 0 ? Math.PI / 2 : -Math.PI / 2;
      surfaceGroup.add(portalPlaque);

      // Portal Underground Tunnel Barrel Stub matching bx=7 / bx=13 alignment (x = 525..532.5 or 867.5..875)
      const ugMinX = isWest ? blockMinX : portalX;
      const ugMaxX = isWest ? portalX : blockMaxX;
      addWorldBox(
        undergroundGroup,
        ugMinX,
        ugMaxX,
        -7.45,
        -7.18,
        3.85,
        14.95,
        mats.gravelBallast,
        14
      );
      addWorldBox(
        undergroundGroup,
        ugMinX,
        ugMaxX,
        -7.35,
        -1.1,
        3.62,
        4.07,
        mats.sootConcrete,
        12
      );
      addWorldBox(
        undergroundGroup,
        ugMinX,
        ugMaxX,
        -7.35,
        -1.1,
        14.73,
        15.18,
        mats.sootConcrete,
        12
      );
      addWorldBox(
        undergroundGroup,
        ugMinX,
        ugMaxX,
        -1.1,
        -0.65,
        3.0,
        15.8,
        mats.sootConcrete,
        12
      );
      const ugMidColX = 0.5 * (ugMinX + ugMaxX);
      addWorldBox(
        undergroundGroup,
        ugMidColX - 0.16,
        ugMidColX + 0.16,
        -7.25,
        -1.1,
        9.24,
        9.56,
        mats.rustedIron,
        8
      );
      const ugTrackLen = ugMaxX - ugMinX;
      const ugRailGeo = new THREE.BoxGeometry(ugTrackLen, 0.14, 0.12);
      for (const zc of [GREEN_YARD_NORTH_TRACK_Z, GREEN_YARD_SOUTH_TRACK_Z]) {
        for (const off of [-0.72, 0.72]) {
          const r = new THREE.Mesh(ugRailGeo, mats.rustedIron);
          r.position.set(ugMidColX - cx, -7.08, zc + off - cz);
          undergroundGroup.add(r);
        }
      }
      const ugSigSphere = new THREE.Mesh(
        new THREE.SphereGeometry(0.18, 8, 8),
        isWest ? greenSigMat : redSigMat
      );
      ugSigSphere.position.set(ugMidColX - cx, -3.4, 9.4 - cz);
      undergroundGroup.add(ugSigSphere);

      colliders.push(
        localBoxToWorldAABB(
          cx,
          cz,
          0,
          ugMidColX - cx,
          3.85 - cz,
          ugTrackLen * 0.5,
          0.26,
          -1.1,
          -7.6
        ),
        localBoxToWorldAABB(
          cx,
          cz,
          0,
          ugMidColX - cx,
          14.95 - cz,
          ugTrackLen * 0.5,
          0.26,
          -1.1,
          -7.6
        )
      );
      pushStaticBoxCaster(ugCasters, cx, cz, 0, ugMidColX - cx, -4.22, 3.85 - cz, ugTrackLen, 6.25, 0.45);
      pushStaticBoxCaster(ugCasters, cx, cz, 0, ugMidColX - cx, -4.22, 14.95 - cz, ugTrackLen, 6.25, 0.45);
      pushStaticBoxCaster(ugCasters, cx, cz, 0, ugMidColX - cx, -4.17, 9.4 - cz, 0.34, 6.15, 0.34);

      const ugOccs: StaticOccluderRecord[] = ugCasters.map(buildStaticOccluderRecord);
      for (let i = 0; i < ugOccs.length; i++) undergroundOccluders.push(ugOccs[i]);

      // Portal barrel sconce lighting
      for (const wz of [4.18, 14.62]) {
        const shade = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.16, 0.22), mats.agedBrass);
        shade.position.set(ugMidColX - cx, -2.72, wz - cz);
        const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 8), mats.windowWarmLit);
        bulb.position.set(ugMidColX - cx, -2.86, wz - cz);
        undergroundGroup.add(shade, bulb);
        lightAnchors.push({
          worldPos: new THREE.Vector3(ugMidColX, -2.92, wz),
          color: 0xffb866,
          baseIntensity: 10.5,
          distance: 22,
          decay: 1.45,
          phase: rng() * Math.PI * 2,
          isUnderground: true,
          hasConeShadow: true,
        });
        const cone: ConeLightData = {
          id: `${key}_portal_sconce_${wz < 9 ? 'n' : 's'}`,
          origin: new THREE.Vector3(ugMidColX, -2.92, wz),
          direction: new THREE.Vector3(0, -0.46, wz < 9 ? 0.888 : -0.888).normalize(),
          cosInner: Math.cos(0.45),
          cosOuter: Math.cos(1.22),
          sinOuter: Math.sin(1.22),
          range: 19.5,
          color: 0xffb866,
          intensity: 0.48,
          isUnderground: true,
        };
        cone.staticShadowGeometry = buildStaticPerspectiveShadowVolumeGeometry(
          ugOccs,
          cone,
          23.5,
          -1,
          -1,
          0.035
        );
        tunnelLights.push(cone);
      }

      // Portal Signal Bridge (x = 594.0 on bx=8, x = 806.0 on bx=12) spanning Track 0 & Track 1
      for (const colZ of [3.1, 15.7]) {
        addWorldBox(
          surfaceGroup,
          portalGantryX - 0.25,
          portalGantryX + 0.25,
          0.14,
          5.65,
          colZ - 0.25,
          colZ + 0.25,
          mats.rustedIron,
          8,
          true,
          true,
          true
        );
        colliders.push(
          localBoxToWorldAABB(cx, cz, 0, portalGantryX - cx, colZ - cz, 0.3, 0.3, 5.7, -0.2)
        );
      }
      addWorldBox(
        surfaceGroup,
        portalGantryX - 0.32,
        portalGantryX + 0.32,
        5.05,
        5.65,
        2.85,
        15.95,
        mats.rustedIron,
        8,
        true,
        true,
        true
      );
      addPortalSignalHead(
        isWest ? 'west' : 'east',
        0,
        portalGantryX,
        GREEN_YARD_NORTH_TRACK_Z,
        4.42
      );
      addPortalSignalHead(
        isWest ? 'west' : 'east',
        1,
        portalGantryX,
        GREEN_YARD_SOUTH_TRACK_Z,
        4.42
      );
      skyObstacles.push({
        minX: portalGantryX - 0.7,
        maxX: portalGantryX + 0.7,
        minZ: 2.6,
        maxZ: 16.2,
        maxY: 6.0,
      });

      // Perimeter Yard Fences along North & South z = ±26.8 + corner return along portal end
      addFenceSpan(innerMinX, -26.8, innerMaxX, -26.8, 0.14);
      addFenceSpan(innerMinX, 26.8, innerMaxX, 26.8, 0.14);
      addFenceSpan(
        isWest ? yardMinX + 0.2 : yardMaxX - 0.2,
        -26.8,
        isWest ? yardMinX + 0.2 : yardMaxX - 0.2,
        3.55,
        0.14
      );
      addFenceSpan(
        isWest ? yardMinX + 0.2 : yardMaxX - 0.2,
        15.25,
        isWest ? yardMinX + 0.2 : yardMaxX - 0.2,
        26.8,
        0.14
      );

      // Car repair workshop in the North corner + outdoor parts storage in the South corner
      const shopLayout = GREEN_YARD_WORKSHOPS[isWest ? 0 : 1];
      workshopKit.buildWorkshop(workshopTarget, shopLayout);
      workshopKit.buildPartsYard(workshopTarget, shopLayout);

      // Streetlamp near outer yard portal corner
      const lamp = buildStreetlamp(mats);
      const lampX = isWest ? 530.2 : 869.8;
      const lampZ = isWest ? 2.2 : 16.8;
      lamp.position.set(lampX - cx, 0.14, lampZ - cz);
      surfaceGroup.add(lamp);
      pushLightAnchor(
        lightAnchors,
        cx,
        cz,
        0,
        lampX - cx,
        5.84,
        lampZ - cz,
        0xffd088,
        13.5,
        25,
        1.5,
        rng() * Math.PI * 2,
        false
      );
    } else if (bx === 9 || bx === 11) {
      const isWest = bx === 9;
      const gantryX = isWest ? GREEN_YARD_WEST_GANTRY_X : GREEN_YARD_EAST_GANTRY_X;
      const trackClipMinX = isWest ? GREEN_YARD_WEST_RAMP_END_X : 730.0;
      const trackClipMaxX = isWest ? 670.0 : GREEN_YARD_EAST_RAMP_START_X;

      // Full flat gravel ballast bed (z in [-26.8, 26.8], y = -0.14)
      addWorldBox(surfaceGroup, blockMinX, blockMaxX, -0.5, -0.14, -26.8, 26.8, mats.gravelBallast, 14);

      // Switch throat polylines: both mainline stubs, X-crossovers, and 10 ladder turnouts
      const polys = getGreenYardVisualTrackPolylines(isWest ? 'west' : 'east');
      surfaceGroup.add(
        buildSwitchTrackGroup(
          polys,
          mats.streetcarRailSteel,
          mats.mahoganyWood,
          mats.rustedIron,
          mats.subwaySafetyYellow,
          trackClipMinX - 0.5,
          trackClipMaxX + 0.5,
          cx,
          cz
        )
      );

      // Outdoor workshop apron: buffer-stop spurs out of the car shop doorways (North corner)
      workshopKit.buildWorkshopApron(workshopTarget, GREEN_YARD_WORKSHOPS[isWest ? 0 : 1]);

      // North & South yard boundary iron fences along z = ±26.8
      addFenceSpan(blockMinX, -26.8, blockMaxX, -26.8, 0.14);
      addFenceSpan(blockMinX, 26.8, blockMaxX, 26.8, 0.14);

      // Towering Steel Signal Gantry at x = 663.5 (West) / 736.5 (East) holding 10 overhead 3-aspect heads
      const colNorthZ = -18.2;
      const colSouthZ = 27.6;
      for (const colZ of [colNorthZ, colSouthZ]) {
        // Concrete pedestal footing
        addWorldBox(
          surfaceGroup,
          gantryX - 0.55,
          gantryX + 0.55,
          -0.14,
          0.45,
          colZ - 0.55,
          colZ + 0.55,
          mats.sootConcrete,
          8,
          false,
          true,
          true
        );
        // Twin steel legs + cross bracing
        for (const zOff of [-0.32, 0.32]) {
          addWorldBox(
            surfaceGroup,
            gantryX - 0.2,
            gantryX + 0.2,
            0.45,
            7.6,
            colZ + zOff - 0.14,
            colZ + zOff + 0.14,
            mats.rustedIron,
            8,
            true,
            true,
            true
          );
        }
        colliders.push(localBoxToWorldAABB(cx, cz, 0, gantryX - cx, colZ - cz, 0.55, 0.55, 7.6, -0.2));
      }

      // Main overhead bridge truss chords spanning all 10 tracks (z = -18.7..+28.1)
      addWorldBox(
        surfaceGroup,
        gantryX - 0.5,
        gantryX + 0.5,
        6.28,
        6.58,
        colNorthZ - 0.5,
        colSouthZ + 0.5,
        mats.rustedIron,
        10,
        true,
        true,
        true
      );
      addWorldBox(
        surfaceGroup,
        gantryX - 0.5,
        gantryX + 0.5,
        7.35,
        7.65,
        colNorthZ - 0.5,
        colSouthZ + 0.5,
        mats.rustedIron,
        10,
        true,
        true,
        true
      );
      // Grated catwalk deck & vertical steel web struts between lower & upper truss chords
      addWorldBox(
        surfaceGroup,
        gantryX - 0.44,
        gantryX + 0.44,
        6.58,
        6.68,
        colNorthZ - 0.4,
        colSouthZ + 0.4,
        mats.monorailSteel,
        10
      );
      for (let wz = colNorthZ + 1.0; wz <= colSouthZ - 0.5; wz += 3.2) {
        addWorldBox(
          surfaceGroup,
          gantryX - 0.35,
          gantryX + 0.35,
          6.58,
          7.35,
          wz - 0.08,
          wz + 0.08,
          mats.rustedIron,
          8
        );
      }

      // Overhead sign board centered on gantry
      for (const s of [-1, 1]) {
        const gSign = new THREE.Mesh(
          new THREE.PlaneGeometry(6.8, 0.78),
          yardSignMat
        );
        gSign.position.set(gantryX + s * 0.53 - cx, 7.0, 5.2 - cz);
        gSign.rotation.y = s > 0 ? Math.PI / 2 : -Math.PI / 2;
        surfaceGroup.add(gSign);
      }

      // 10 hooded 3-aspect R / Y / G signal heads aligned directly over Storage Tracks 0..9
      for (let slot = 0; slot < GREEN_YARD_SLOT_COUNT; slot++) {
        const sz = getGreenYardSlotZ(slot);
        // Short vertical steel hanger mount from lower chord (y=6.28) to head center (y=5.42)
        addWorldBox(
          surfaceGroup,
          gantryX - 0.07,
          gantryX + 0.07,
          5.95,
          6.28,
          sz - 0.07,
          sz + 0.07,
          mats.rustedIron,
          8
        );
        addGantrySignalHead(isWest ? 'west' : 'east', slot, gantryX, sz, 5.42);
      }

      skyObstacles.push({
        minX: gantryX - 0.8,
        maxX: gantryX + 0.8,
        minZ: colNorthZ - 0.7,
        maxZ: colSouthZ + 0.7,
        maxY: 8.4,
      });
    } else if (bx === 10) {
      // Center Yard Block (x = 665..735): 10 Storage Tracks + 11 Wooden Platforms + Yardmaster's Office + Streetlight

      // Ballast bed across center yard interior
      addWorldBox(surfaceGroup, blockMinX, blockMaxX, -0.5, -0.14, -26.8, 26.8, mats.gravelBallast, 14);

      // North apron under/around Yardmaster's Office (x in [668..732], z in [-26.8..-16.2], y = 0.14)
      addWorldBox(surfaceGroup, 668.0, 732.0, -0.14, 0.14, -26.8, -16.2, mats.sidewalk, 12);

      // West & East transverse concrete boardwalks connecting the 11 platform ramps to North apron & South sidewalk
      addWorldBox(surfaceGroup, 669.5, 672.5, -0.14, 0.14, -17.5, 27.85, mats.sidewalk, 12);
      addWorldBox(surfaceGroup, 727.5, 730.5, -0.14, 0.14, -17.5, 27.85, mats.sidewalk, 12);

      // 10 Parallel Storage Tracks (x = 670..730 across the platforms)
      const trackLen = 60.0;
      const trackMidX = 700.0;
      const straightRailGeo = new THREE.BoxGeometry(trackLen, 0.11, 0.11);
      const straightRailInst = new THREE.InstancedMesh(
        straightRailGeo,
        mats.streetcarRailSteel,
        GREEN_YARD_SLOT_COUNT * 2
      );
      const tDummy = new THREE.Object3D();
      let rIdx = 0;
      for (let slot = 0; slot < GREEN_YARD_SLOT_COUNT; slot++) {
        const sz = getGreenYardSlotZ(slot);
        for (const side of [-0.72, 0.72]) {
          tDummy.position.set(trackMidX - cx, -0.04, sz + side - cz);
          tDummy.rotation.set(0, 0, 0);
          tDummy.scale.set(1, 1, 1);
          tDummy.updateMatrix();
          straightRailInst.setMatrixAt(rIdx++, tDummy.matrix);
        }
      }
      straightRailInst.instanceMatrix.needsUpdate = true;
      straightRailInst.receiveShadow = true;

      const tiesPerTrack = 64;
      const straightTieGeo = new THREE.BoxGeometry(0.28, 0.09, 2.24);
      const straightTieInst = new THREE.InstancedMesh(
        straightTieGeo,
        mats.mahoganyWood,
        GREEN_YARD_SLOT_COUNT * tiesPerTrack
      );
      let stIdx = 0;
      for (let slot = 0; slot < GREEN_YARD_SLOT_COUNT; slot++) {
        const sz = getGreenYardSlotZ(slot);
        for (let k = 0; k < tiesPerTrack; k++) {
          const tx = 670.35 + (k / (tiesPerTrack - 1)) * 59.3;
          tDummy.position.set(tx - cx, -0.11, sz - cz);
          tDummy.rotation.set(0, 0, 0);
          tDummy.updateMatrix();
          straightTieInst.setMatrixAt(stIdx++, tDummy.matrix);
        }
      }
      straightTieInst.instanceMatrix.needsUpdate = true;
      straightTieInst.receiveShadow = true;
      surfaceGroup.add(straightRailInst, straightTieInst);

      // 11 Narrow Wooden Boarding Platforms (x = 676..724, width = 1.18m, top y = 1.02m) + 3.5m timber end ramps
      const platLen = GREEN_YARD_PLAT_MAX_X - GREEN_YARD_PLAT_MIN_X; // 48m
      const platMidX = 0.5 * (GREEN_YARD_PLAT_MIN_X + GREEN_YARD_PLAT_MAX_X); // 700
      const rampSlopeAngle = Math.atan2(GREEN_YARD_PLAT_Y - 0.14, GREEN_YARD_PLAT_RAMP_LEN);
      const rampSlopeLen = Math.hypot(GREEN_YARD_PLAT_RAMP_LEN, GREEN_YARD_PLAT_Y - 0.14);

      const deckGeo = applyBoxWorldUVs(
        new THREE.BoxGeometry(platLen, 0.16, GREEN_YARD_PLAT_WIDTH),
        platLen,
        0.16,
        GREEN_YARD_PLAT_WIDTH,
        8
      );
      const trimGeo = new THREE.BoxGeometry(platLen, 0.04, 0.09);
      const beamGeo = new THREE.BoxGeometry(platLen - 0.4, 0.16, 0.18);
      const postGeo = new THREE.BoxGeometry(0.16, 1.02, 0.16);
      const rampGeo = applyBoxWorldUVs(
        new THREE.BoxGeometry(rampSlopeLen, 0.14, GREEN_YARD_PLAT_WIDTH),
        rampSlopeLen,
        0.14,
        GREEN_YARD_PLAT_WIDTH,
        6
      );

      const deckInst = new THREE.InstancedMesh(deckGeo, mats.weatheredWood, GREEN_YARD_PLAT_COUNT);
      const trimInst = new THREE.InstancedMesh(
        trimGeo,
        mats.subwaySafetyYellow,
        GREEN_YARD_PLAT_COUNT * 2
      );
      const beamInst = new THREE.InstancedMesh(
        beamGeo,
        mats.mahoganyWood,
        GREEN_YARD_PLAT_COUNT * 2
      );
      const postsPerPlat = 11;
      const postInst = new THREE.InstancedMesh(
        postGeo,
        mats.rustedIron,
        GREEN_YARD_PLAT_COUNT * postsPerPlat
      );
      const rampInst = new THREE.InstancedMesh(
        rampGeo,
        mats.weatheredWood,
        GREEN_YARD_PLAT_COUNT * 2
      );

      let trIdx = 0;
      let bmIdx = 0;
      let poIdx = 0;
      let rmIdx = 0;
      for (let p = 0; p < GREEN_YARD_PLAT_COUNT; p++) {
        const pz = getGreenYardPlatformZ(p);
        // Platform wooden plank deck (top at y = 1.02)
        tDummy.position.set(platMidX - cx, GREEN_YARD_PLAT_Y - 0.08, pz - cz);
        tDummy.rotation.set(0, 0, 0);
        tDummy.scale.set(1, 1, 1);
        tDummy.updateMatrix();
        deckInst.setMatrixAt(p, tDummy.matrix);

        // Safety yellow coping edges on both track sides + timber stringer beams underneath
        for (const side of [-1, 1]) {
          tDummy.position.set(
            platMidX - cx,
            GREEN_YARD_PLAT_Y - 0.012,
            pz + side * (GREEN_YARD_PLAT_WIDTH * 0.5 - 0.045) - cz
          );
          tDummy.updateMatrix();
          trimInst.setMatrixAt(trIdx++, tDummy.matrix);

          tDummy.position.set(platMidX - cx, GREEN_YARD_PLAT_Y - 0.24, pz + side * 0.34 - cz);
          tDummy.updateMatrix();
          beamInst.setMatrixAt(bmIdx++, tDummy.matrix);
        }

        // Steel/timber supporting bents every ~4.8m underneath platform (between the rails)
        for (let b = 0; b < postsPerPlat; b++) {
          const px = GREEN_YARD_PLAT_MIN_X + 0.6 + (b / (postsPerPlat - 1)) * (platLen - 1.2);
          tDummy.position.set(px - cx, 0.37, pz - cz);
          tDummy.updateMatrix();
          postInst.setMatrixAt(poIdx++, tDummy.matrix);
        }

        // West sloped ramp (672.5..676.0 ascending +X) & East sloped ramp (724.0..727.5 descending +X)
        tDummy.position.set(
          GREEN_YARD_PLAT_MIN_X - GREEN_YARD_PLAT_RAMP_LEN * 0.5 - cx,
          0.58 - 0.07,
          pz - cz
        );
        tDummy.rotation.set(0, 0, rampSlopeAngle);
        tDummy.updateMatrix();
        rampInst.setMatrixAt(rmIdx++, tDummy.matrix);

        tDummy.position.set(
          GREEN_YARD_PLAT_MAX_X + GREEN_YARD_PLAT_RAMP_LEN * 0.5 - cx,
          0.58 - 0.07,
          pz - cz
        );
        tDummy.rotation.set(0, 0, -rampSlopeAngle);
        tDummy.updateMatrix();
        rampInst.setMatrixAt(rmIdx++, tDummy.matrix);

        pushStaticBoxCaster(
          surfaceCasters,
          cx,
          cz,
          0,
          platMidX - cx,
          0.44,
          pz - cz,
          platLen,
          1.16,
          GREEN_YARD_PLAT_WIDTH
        );
      }

      deckInst.instanceMatrix.needsUpdate = true;
      deckInst.castShadow = !isSoftwareGl;
      deckInst.receiveShadow = true;
      trimInst.instanceMatrix.needsUpdate = true;
      beamInst.instanceMatrix.needsUpdate = true;
      postInst.instanceMatrix.needsUpdate = true;
      rampInst.instanceMatrix.needsUpdate = true;
      rampInst.receiveShadow = true;
      surfaceGroup.add(deckInst, trimInst, beamInst, postInst, rampInst);

      // North & South fences on bx=10 with open pedestrian entrance gates:
      // North gate: x in [686..694] (leading past Outdoor Streetlight into Yardmaster's Office & West boardwalk)
      // South gates: x in [669..673.2] and [726.8..731] (offset to z=27.85 to clear Platform 10 at z=26.65)
      addFenceSpan(blockMinX, -26.8, 686.0, -26.8, 0.14);
      addFenceSpan(694.0, -26.8, blockMaxX, -26.8, 0.14);
      addFenceSpan(blockMinX, 26.8, blockMinX, 27.85, 0.14);
      addFenceSpan(blockMaxX, 26.8, blockMaxX, 27.85, 0.14);
      addFenceSpan(blockMinX, 27.85, 669.0, 27.85, 0.14);
      addFenceSpan(673.2, 27.85, 726.8, 27.85, 0.14);
      addFenceSpan(731.0, 27.85, blockMaxX, 27.85, 0.14);

      // Walkable Yardmaster's Office (x = 694.5..705.5, z = -26.6..-21.2, floorY = 0.24)
      const ob = GREEN_YARD_OFFICE_BOUNDS;
      const offMidX = 0.5 * (ob.minX + ob.maxX); // 700
      const offMidZ = 0.5 * (ob.minZ + ob.maxZ); // -23.9
      const roofBotY = ob.floorY + 3.22; // 3.46
      const wallTopY = ob.floorY + ob.wallHeight; // 3.79

      // Base stone foundation + warm hardwood interior floor (y = 0.24) + door stone threshold step
      addWorldBox(surfaceGroup, ob.minX - 0.12, ob.maxX + 0.12, 0.1, ob.floorY, ob.minZ - 0.12, ob.maxZ + 0.12, mats.limestone, 10);
      addWorldBox(surfaceGroup, ob.minX + 0.22, ob.maxX - 0.22, ob.floorY - 0.03, ob.floorY, ob.minZ + 0.22, ob.maxZ - 0.22, mats.mahoganyWood, 6);
      addWorldBox(surfaceGroup, ob.doorMinX - 0.25, ob.doorMaxX + 0.25, 0.14, 0.19, ob.maxZ - 0.12, ob.maxZ + 0.45, mats.limestone, 6);

      // North Wall (solid brick up to wallTopY)
      addWorldBox(surfaceGroup, ob.minX, ob.maxX, ob.floorY, wallTopY, ob.minZ, ob.minZ + 0.24, mats.darkBrick, 10, true, true, true);
      colliders.push(
        localBoxToWorldAABB(
          cx,
          cz,
          0,
          offMidX - cx,
          ob.minZ + 0.12 - cz,
          5.55,
          0.18,
          wallTopY + 0.2,
          ob.floorY - 0.3
        )
      );

      // West & East Side Walls with Sash Glazed Observation Windows (y = 1.25..2.85)
      for (const sideX of [ob.minX, ob.maxX - 0.24]) {
        const wallCx = sideX + 0.12;
        addWorldBox(surfaceGroup, sideX, sideX + 0.24, ob.floorY, 1.25, ob.minZ + 0.24, ob.maxZ - 0.24, mats.darkBrick, 10, true, true, true);
        addWorldBox(surfaceGroup, sideX, sideX + 0.24, 2.85, wallTopY, ob.minZ + 0.24, ob.maxZ - 0.24, mats.darkBrick, 10, true, true, true);
        addWorldBox(surfaceGroup, sideX, sideX + 0.24, 1.25, 2.85, ob.minZ + 0.24, -24.75, mats.darkBrick, 10, true, true, true);
        addWorldBox(surfaceGroup, sideX, sideX + 0.24, 1.25, 2.85, -23.05, ob.maxZ - 0.24, mats.darkBrick, 10, true, true, true);
        // Glazed window pane + limestone sill
        addWorldBox(surfaceGroup, sideX + 0.08, sideX + 0.16, 1.25, 2.85, -24.75, -23.05, officeGlassMat, 6, false, false, false);
        addWorldBox(surfaceGroup, sideX - 0.06, sideX + 0.3, 1.18, 1.27, -24.82, -22.98, mats.limestone, 6);
        colliders.push(
          localBoxToWorldAABB(cx, cz, 0, wallCx - cx, offMidZ - cz, 0.18, 2.75, wallTopY + 0.2, ob.floorY - 0.3)
        );
      }

      // South Front Wall (z = -21.2): West Corner Pier | 1.8m OPEN DOOR (695.6..697.4) | Track-Overlook Panoramic Window Bay
      const southZ0 = ob.maxZ - 0.24;
      const southZ1 = ob.maxZ;
      // West Pier beside door
      addWorldBox(surfaceGroup, ob.minX, ob.doorMinX, ob.floorY, wallTopY, southZ0, southZ1, mats.darkBrick, 10, true, true, true);
      colliders.push(
        localBoxToWorldAABB(
          cx,
          cz,
          0,
          0.5 * (ob.minX + ob.doorMinX) - cx,
          ob.maxZ - 0.12 - cz,
          0.5 * (ob.doorMinX - ob.minX) + 0.06,
          0.18,
          wallTopY + 0.2,
          ob.floorY - 0.3
        )
      );
      // Overhead door transom beam (2.65..wallTopY -> clears headY comfortably!)
      addWorldBox(surfaceGroup, ob.doorMinX, ob.doorMaxX, 2.65, wallTopY, southZ0, southZ1, mats.limestone, 10, true, true, true);
      // Open mahogany entry door swung neatly inside against West reveal
      addWorldBox(surfaceGroup, ob.doorMinX + 0.04, ob.doorMinX + 0.12, ob.floorY, 2.6, ob.maxZ - 1.15, ob.maxZ - 0.24, mats.mahoganyWood, 6);

      // East Front Window Wall overlooking yard (x = 697.4..705.5)
      addWorldBox(surfaceGroup, ob.doorMaxX, ob.maxX, ob.floorY, 1.25, southZ0, southZ1, mats.darkBrick, 10, true, true, true);
      addWorldBox(surfaceGroup, ob.doorMaxX, ob.maxX, 2.85, wallTopY, southZ0, southZ1, mats.darkBrick, 10, true, true, true);
      addWorldBox(surfaceGroup, ob.doorMaxX, 698.35, 1.25, 2.85, southZ0, southZ1, mats.darkBrick, 10, true, true, true);
      addWorldBox(surfaceGroup, 704.55, ob.maxX, 1.25, 2.85, southZ0, southZ1, mats.darkBrick, 10, true, true, true);
      for (const mullX of [700.4, 702.5]) {
        addWorldBox(surfaceGroup, mullX - 0.07, mullX + 0.07, 1.25, 2.85, southZ0, southZ1, mats.mahoganyWood, 6);
      }
      addWorldBox(surfaceGroup, 698.35, 704.55, 1.25, 2.85, southZ0 + 0.08, southZ0 + 0.16, officeGlassMat, 6, false, false, false);
      addWorldBox(surfaceGroup, 698.25, 704.65, 1.18, 1.27, southZ0 - 0.06, southZ1 + 0.08, mats.limestone, 6);
      colliders.push(
        localBoxToWorldAABB(
          cx,
          cz,
          0,
          0.5 * (ob.doorMaxX + ob.maxX) - cx,
          ob.maxZ - 0.12 - cz,
          0.5 * (ob.maxX - ob.doorMaxX) + 0.06,
          0.18,
          wallTopY + 0.2,
          ob.floorY - 0.3
        )
      );

      // Office Cornice, Overhanging Timber Eaves & Sloped Roof Slab (minY=3.45 so walkable inside!)
      addWorldBox(surfaceGroup, ob.minX - 0.45, ob.maxX + 0.45, roofBotY, roofBotY + 0.34, ob.minZ - 0.45, ob.maxZ + 0.45, mats.limestone, 10, true, true, true);
      addWorldBox(surfaceGroup, ob.minX - 0.35, ob.maxX + 0.35, roofBotY + 0.34, roofBotY + 0.68, ob.minZ - 0.35, ob.maxZ + 0.35, mats.tarPaperRoof, 8, true, true, true);
      addWorldBox(surfaceGroup, ob.minX + 1.4, ob.maxX - 1.4, roofBotY + 0.68, roofBotY + 1.15, ob.minZ + 1.1, ob.maxZ - 1.1, mats.verdigrisCopper, 8, true, true, true);
      colliders.push(localBoxToWorldAABB(cx, cz, 0, offMidX - cx, offMidZ - cz, 5.9, 3.1, 4.75, 3.45));
      skyObstacles.push({
        minX: ob.minX - 0.6,
        maxX: ob.maxX + 0.6,
        minZ: ob.minZ - 0.6,
        maxZ: ob.maxZ + 0.6,
        maxY: 5.2,
      });

      // Yardmaster's Office Sign above South observation window + Brass Pendant Canopy Lights inside
      const offSignMesh = new THREE.Mesh(
        new THREE.PlaneGeometry(4.4, 0.54),
        officeSignMat
      );
      offSignMesh.position.set(701.4 - cx, 3.22, ob.maxZ + 0.04 - cz);
      surfaceGroup.add(offSignMesh);

      for (const lxInside of [697.8, 702.2]) {
        const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.35, 6), mats.agedBrass);
        stem.position.set(lxInside - cx, roofBotY - 0.17, offMidZ - cz);
        const shade = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.16, 12, 1, true), enamelGreenMat);
        shade.position.set(lxInside - cx, roofBotY - 0.35, offMidZ - cz);
        const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 8), mats.windowWarmLit);
        bulb.position.set(lxInside - cx, roofBotY - 0.4, offMidZ - cz);
        surfaceGroup.add(stem, shade, bulb);
        pushLightAnchor(
          lightAnchors,
          cx,
          cz,
          0,
          lxInside - cx,
          roofBotY - 0.48,
          offMidZ - cz,
          0xffd288,
          12.0,
          14,
          1.5,
          rng() * Math.PI * 2,
          false
        );
      }

      // Live 10-Slot Interlocking Mimic Board along North Interior Wall (z = -26.26)
      addWorldBox(surfaceGroup, 697.6, 702.4, 1.05, 2.75, ob.minZ + 0.24, ob.minZ + 0.42, enamelGreenMat, 6);
      const mimicPlate = new THREE.Mesh(new THREE.PlaneGeometry(4.5, 1.52), mimicFaceMat);
      mimicPlate.position.set(700.0 - cx, 1.9, ob.minZ + 0.43 - cz);
      surfaceGroup.add(mimicPlate);

      for (let slot = 0; slot < GREEN_YARD_SLOT_COUNT; slot++) {
        // Vertical Y aligned with TRK 01..TRK 10 rows drawn on mimicFaceMat canvas (top=row 0, bottom=row 9)
        const ly = 1.9 + 1.52 * (0.5 - (60 + slot * 18) / 256);
        const bulb = new THREE.Mesh(mimicBulbGeo, mimicEmptyMat);
        bulb.position.set(701.72 - cx, ly, ob.minZ + 0.46 - cz);
        surfaceGroup.add(bulb);
        mimicLamps.push({ slot, lamp: bulb });
      }

      // 10 Mechanical Interlocking Lever Frame (North-West interior wall x = 695.5..697.3)
      addWorldBox(surfaceGroup, 695.4, 697.3, ob.floorY, 1.02, ob.minZ + 0.24, ob.minZ + 0.85, mats.rustedIron, 6);
      const leverGeo = new THREE.CylinderGeometry(0.014, 0.014, 0.56, 6);
      for (let lv = 0; lv < 10; lv++) {
        const lx = 695.56 + lv * 0.16;
        const lever = new THREE.Mesh(leverGeo, mats.agedBrass);
        lever.position.set(lx - cx, 1.24, ob.minZ + 0.58 - cz);
        lever.rotation.x = lv % 2 === 0 ? 0.28 : -0.22;
        surfaceGroup.add(lever);
      }
      colliders.push(localBoxToWorldAABB(cx, cz, 0, 699.0 - cx, ob.minZ + 0.56 - cz, 3.6, 0.34, 2.8, ob.floorY));

      // Dispatcher Mahogany Desk, Ledger, Banker's Lamp & Swivel Chair at East Window Bay
      const deskX = 703.75;
      const deskZ = -23.75;
      addWorldBox(surfaceGroup, deskX - 0.95, deskX + 0.95, 0.96, 1.04, deskZ - 0.44, deskZ + 0.44, mats.mahoganyWood, 6);
      addWorldBox(surfaceGroup, deskX - 0.88, deskX - 0.42, ob.floorY, 0.96, deskZ - 0.4, deskZ + 0.4, mats.mahoganyWood, 6);
      addWorldBox(surfaceGroup, deskX + 0.42, deskX + 0.88, ob.floorY, 0.96, deskZ - 0.4, deskZ + 0.4, mats.mahoganyWood, 6);
      const book = new THREE.Mesh(ledgerBookGeo, mats.velvetCrimson);
      book.position.set(deskX - 0.18 - cx, 1.07, deskZ - cz);
      book.rotation.y = 0.18;
      const pen = new THREE.Mesh(ledgerPenGeo, mats.agedBrass);
      pen.position.set(deskX + 0.06 - cx, 1.08, deskZ + 0.12 - cz);
      pen.rotation.z = Math.PI / 2;
      pen.rotation.y = -0.4;
      const lampBase = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 0.04, 10), mats.agedBrass);
      lampBase.position.set(deskX + 0.62 - cx, 1.06, deskZ - 0.22 - cz);
      const lampArm = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.34, 8), mats.agedBrass);
      lampArm.position.set(deskX + 0.62 - cx, 1.24, deskZ - 0.22 - cz);
      const lampShade = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.12, 0.16), enamelGreenMat);
      lampShade.position.set(deskX + 0.62 - cx, 1.42, deskZ - 0.2 - cz);
      // Wooden dispatcher chair facing south-west from behind desk
      const chairSeat = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.06, 0.46), mats.mahoganyWood);
      chairSeat.position.set(deskX - cx, 0.72, deskZ - 0.76 - cz);
      const chairPed = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.18, 0.48, 8), mats.rustedIron);
      chairPed.position.set(deskX - cx, 0.48, deskZ - 0.76 - cz);
      surfaceGroup.add(book, pen, lampBase, lampArm, lampShade, chairSeat, chairPed);
      colliders.push(localBoxToWorldAABB(cx, cz, 0, deskX - cx, deskZ - cz, 0.96, 0.48, 1.2, ob.floorY));

      // Finalize static shadow casters early on bx=10 so Outdoor Streetlight can bake its perspective shadow cone!
      const surfaceOccluders = surfaceCasters.map(buildStaticOccluderRecord);

      // Outdoor Streetlight outside Yardmaster's Office entrance (693.6, 0.14, -20.2)
      const outdoorLamp = buildStreetlamp(mats);
      const sl = GREEN_YARD_STREETLIGHT_POS;
      outdoorLamp.position.set(sl.x - cx, sl.y, sl.z - cz);
      surfaceGroup.add(outdoorLamp);
      colliders.push(localBoxToWorldAABB(cx, cz, 0, sl.x - cx, sl.z - cz, 0.26, 0.26, 6.2, 0.0));
      pushLightAnchor(
        lightAnchors,
        cx,
        cz,
        0,
        sl.x - cx,
        sl.y + 5.7,
        sl.z - cz,
        0xffd088,
        15.0,
        28,
        1.45,
        rng() * Math.PI * 2,
        false,
        undefined,
        true
      );
      const officeStreetCone: ConeLightData = {
        id: `${key}_office_streetlight`,
        origin: new THREE.Vector3(sl.x, sl.y + 5.65, sl.z),
        direction: new THREE.Vector3(0, -1, 0),
        cosInner: Math.cos(0.42),
        cosOuter: Math.cos(1.18),
        sinOuter: Math.sin(1.18),
        range: 22.0,
        color: 0xffd088,
        intensity: 0.72,
        isUnderground: false,
      };
      officeStreetCone.staticShadowGeometry = buildStaticPerspectiveShadowVolumeGeometry(
        surfaceOccluders,
        officeStreetCone,
        24.0,
        -1,
        -1,
        0.03
      );
      greenYardLights.push(officeStreetCone);

      const staticShadow = finalizeBlockShadowMesh(surfaceCasters);
      const hasSignals = true;
      const greenYardSignals: GreenYardSignalRig | undefined = hasSignals
        ? { gantryHeads, portalHeads, mimicLamps }
        : undefined;

      const blockName = 'IRT Green Line · Switching Yard';
      const boundingBox = new THREE.Box3(
        new THREE.Vector3(cx - 42, -10, cz - 36),
        new THREE.Vector3(cx + 42, 16, cz + 36)
      );

      return {
        key,
        bx,
        bz,
        kind: 'green_yard',
        name: blockName,
        group: blockGroup,
        surfaceGroup,
        undergroundGroup,
        boundingBox,
        colliders,
        skyObstacles,
        artifacts: [],
        shadowVolumeMesh: staticShadow.mesh,
        shadowVolumeBounds: staticShadow.bounds,
        surfaceOccluders,
        undergroundOccluders,
        tunnelLights,
        greenYardSignals,
        greenYardLights,
        lightAnchors,
      };
    }

    // Blocks 8, 9, 11, 12 finalize cleanly here
    const staticShadow = finalizeBlockShadowMesh(surfaceCasters);
    const surfaceOccluders = surfaceCasters.map(buildStaticOccluderRecord);
    const greenYardSignals: GreenYardSignalRig | undefined =
      gantryHeads.length > 0 || portalHeads.length > 0 || mimicLamps.length > 0
        ? { gantryHeads, portalHeads, mimicLamps }
        : undefined;

    const blockNames: Record<number, string> = {
      8: 'IRT Green Line · West Portal Cut',
      9: 'IRT Green Line · West Switch Throat',
      11: 'IRT Green Line · East Switch Throat',
      12: 'IRT Green Line · East Portal Cut',
    };

    const boundingBox = new THREE.Box3(
      new THREE.Vector3(cx - 42, -10, cz - 36),
      new THREE.Vector3(cx + 42, 16, cz + 36)
    );

    return {
      key,
      bx,
      bz,
      kind: 'green_yard',
      name: blockNameFor(bx, blockNames),
      group: blockGroup,
      surfaceGroup,
      undergroundGroup,
      boundingBox,
      colliders,
      skyObstacles,
      artifacts: [],
      shadowVolumeMesh: staticShadow.mesh,
      shadowVolumeBounds: staticShadow.bounds,
      surfaceOccluders,
      undergroundOccluders,
      tunnelLights,
      greenYardSignals,
      greenYardLights,
      lightAnchors,
    };
  }

  return {
    buildGreenYardBlock,
    updateGreenYardSignals,
  };
}

function blockNameFor(bx: number, names: Record<number, string>): string {
  return names[bx] ?? 'IRT Green Line · Switching Yard';
}
