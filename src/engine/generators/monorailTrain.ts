import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { MaterialLibrary } from '../materials';
import {
  OccluderTemplate,
  appendBoxToRaw,
  buildOccluderTemplate,
} from '../shadowVolumes';
import type {
  BakedTrainPart,
  TrainCommonMaterials,
  TrainOccluderTemplates,
  TrainPrototype,
} from './subwayTrain';

export const MONO_CAR_LEN = 10.5;
export const MONO_CAR_GAP = 0.62;
export const MONO_CAR_PITCH = MONO_CAR_LEN + MONO_CAR_GAP; // 11.12m
export const MONO_CAR_OFFSETS = [-MONO_CAR_PITCH, 0, MONO_CAR_PITCH];
export const MONO_DOOR_XS = [-3.05, 0, 3.05];
export const MONO_PIVOT_Y_OFFSET = 4.05; // MONO_RAIL_Y (15.65) - MONO_FLOOR_Y (11.60)
export const MONO_DOOR_Y_OFFSET = -5.07; // Shifts subway floor y=1.02 down to y=-4.05 (MONO_FLOOR_Y)
export const MONO_BEAM_LOCAL_Y = -3.35; // 15.65 - 3.35 = 12.30 world y (matches front lower headlamp)

const _dummy = new THREE.Object3D();

export function getMonoCarRockSign(localCarX: number): number {
  const halfBlend = 0.55;
  const join = MONO_CAR_PITCH * 0.5; // ±5.56m
  if (localCarX <= -join - halfBlend) return 1;
  if (localCarX < -join + halfBlend) {
    const t = THREE.MathUtils.smoothstep(localCarX, -join - halfBlend, -join + halfBlend);
    return 1 - 2 * t;
  }
  if (localCarX <= join - halfBlend) return -1;
  if (localCarX < join + halfBlend) {
    const t = THREE.MathUtils.smoothstep(localCarX, join - halfBlend, join + halfBlend);
    return -1 + 2 * t;
  }
  return 1;
}

function createMonoRouteSignMaterial(): {
  mat: THREE.MeshLambertMaterial;
  tex: THREE.CanvasTexture;
} {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#181408';
  ctx.fillRect(0, 0, 256, 64);

  ctx.strokeStyle = '#eab308';
  ctx.lineWidth = 4;
  ctx.strokeRect(3, 3, 250, 58);

  ctx.fillStyle = '#e5a912';
  ctx.beginPath();
  ctx.arc(38, 32, 18, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#1a1204';
  ctx.font = '700 21px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('M', 38, 33);

  ctx.fillStyle = '#fef08a';
  ctx.font = '700 19px Georgia, serif';
  ctx.fillText('YELLOW · MONORAIL', 152, 33);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.MeshLambertMaterial({
    map: tex,
    emissiveMap: tex,
    emissive: new THREE.Color(0xffe082),
    emissiveIntensity: 1.5,
  });
  return { mat, tex };
}

function bakeStaticInstancedParts(
  insts: THREE.InstancedMesh[],
  regGeoFn: <T extends THREE.BufferGeometry>(g: T) => T,
  keepInstanceX?: (x: number) => boolean
): BakedTrainPart[] {
  const buckets = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const instMat = new THREE.Matrix4();

  for (let m = 0; m < insts.length; m++) {
    const inst = insts[m];
    const mat = Array.isArray(inst.material) ? inst.material[0] : inst.material;
    if (!mat) continue;
    let list = buckets.get(mat);
    if (!list) {
      list = [];
      buckets.set(mat, list);
    }
    const src = inst.geometry;
    for (let i = 0; i < inst.count; i++) {
      inst.getMatrixAt(i, instMat);
      if (keepInstanceX && !keepInstanceX(instMat.elements[12])) continue;
      const g = src.index ? src.toNonIndexed() : src.clone();
      if (!g.attributes.normal) {
        g.computeVertexNormals();
      }
      if (!g.attributes.uv) {
        const count = g.attributes.position.count;
        g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
      }
      for (const attrName of Object.keys(g.attributes)) {
        if (attrName !== 'position' && attrName !== 'normal' && attrName !== 'uv') {
          g.deleteAttribute(attrName);
        }
      }
      g.applyMatrix4(instMat);
      list.push(g);
    }
  }

  const parts: BakedTrainPart[] = [];
  for (const [mat, geos] of buckets.entries()) {
    if (geos.length === 0) continue;
    let finalGeo: THREE.BufferGeometry;
    if (geos.length === 1) {
      finalGeo = regGeoFn(geos[0]);
    } else {
      const merged = mergeGeometries(geos, false);
      for (let i = 0; i < geos.length; i++) {
        geos[i].dispose();
      }
      if (!merged) continue;
      finalGeo = regGeoFn(merged);
    }
    finalGeo.computeBoundingBox();
    finalGeo.computeBoundingSphere();
    parts.push({ geo: finalGeo, mat });
  }
  return parts;
}

/**
 * Builds the 3-car 1903 Wuppertal-style Yellow Line hanging monorail prototype.
 * Origin sits at the overhead running rail (y = 0 => world y = MONO_RAIL_Y = 15.65),
 * placing the oak passenger floor at local y = -4.05 (world y = MONO_FLOOR_Y = 11.60).
 */
export function createMonorailTrainPrototype(
  mats: MaterialLibrary,
  commonMats: TrainCommonMaterials,
  sharedGeos: THREE.BufferGeometry[],
  sharedMats: THREE.Material[],
  sharedTexs: THREE.Texture[]
): TrainPrototype {
  const carLen = MONO_CAR_LEN;
  const carGap = MONO_CAR_GAP;
  const carOffsets = MONO_CAR_OFFSETS;
  const carCount = carOffsets.length;
  const yOff = MONO_DOOR_Y_OFFSET; // -5.07

  const reg = <T extends THREE.BufferGeometry>(g: T): T => {
    sharedGeos.push(g);
    return g;
  };
  const tmpGeos: THREE.BufferGeometry[] = [];
  const tmpReg = <T extends THREE.BufferGeometry>(g: T): T => {
    tmpGeos.push(g);
    return g;
  };

  const {
    glassMat,
    creamInteriorMat,
    rattanSeatMat,
    trainWoodMat,
    trainIronMat,
    trainRoofMat,
    trainBrassMat,
    wheelSteelMat,
    headlampMat,
    tailLampMat,
  } = commonMats;

  const bodyMat = mats.subwayTrainBodyYellow;
  const hangerSteelMat = new THREE.MeshLambertMaterial({ color: 0x3b444f });
  const doorMat = new THREE.MeshLambertMaterial({ color: 0x6b4d12 });
  const { mat: routeSignMat, tex: routeSignTex } = createMonoRouteSignMaterial();
  sharedMats.push(hangerSteelMat, doorMat, routeSignMat);
  sharedTexs.push(routeSignTex);

  // 1. Overhead Running Bogies, Swan-Neck Suspension Arms & Roof Bolsters (y = -1.18 .. +0.34, clear of girder y=15.77+)
  const bogieFrameGeo = tmpReg(new THREE.BoxGeometry(1.75, 0.24, 0.14));
  const bogieUnderYokeGeo = tmpReg(new THREE.BoxGeometry(0.54, 0.16, 0.88));
  const hangerVertGeo = tmpReg(new THREE.BoxGeometry(0.32, 0.66, 0.14));
  const hangerDiagGeo = tmpReg(new THREE.BoxGeometry(0.30, 0.72, 0.14));
  const roofBolsterGeo = tmpReg(new THREE.BoxGeometry(0.46, 0.18, 2.04));
  const bolsterSpringGeo = tmpReg(new THREE.CylinderGeometry(0.09, 0.09, 0.20, 8));
  const wheelTreadGeo = tmpReg(new THREE.CylinderGeometry(0.18, 0.18, 0.10, 12));
  wheelTreadGeo.rotateX(Math.PI / 2);
  const wheelFlangeGeo = tmpReg(new THREE.CylinderGeometry(0.22, 0.22, 0.03, 12));
  wheelFlangeGeo.rotateX(Math.PI / 2);
  const bogieAxleGeo = tmpReg(new THREE.CylinderGeometry(0.055, 0.055, 0.78, 8));
  bogieAxleGeo.rotateX(Math.PI / 2);

  // 2. Smooth 1903 Streamlined Underbelly Hull (NO lower wheels!) & Oak Floor (top at y = -4.05)
  const floorGeo = tmpReg(new THREE.BoxGeometry(carLen - 0.14, 0.10, 2.74));
  const aisleRunnerGeo = tmpReg(new THREE.BoxGeometry(carLen - 0.18, 0.03, 1.24));
  const bellyBeamGeo = tmpReg(new THREE.BoxGeometry(carLen - 0.12, 0.24, 2.46));
  const bellySkirtGeo = tmpReg(new THREE.BoxGeometry(carLen - 0.36, 0.18, 2.02));
  const skirtSillGeo = tmpReg(new THREE.BoxGeometry(carLen + 0.04, 0.12, 2.82));
  const endApronGeo = tmpReg(new THREE.BoxGeometry(0.14, 0.34, 2.38));

  // 3. Riveted Yellow Car Body Sides & Window Pillars
  const lowerLongGeo = tmpReg(new THREE.BoxGeometry(1.73, 0.50, 0.10));
  const lowerEndGeo = tmpReg(new THREE.BoxGeometry(1.48, 0.50, 0.10));
  const beltBayLongGeo = tmpReg(new THREE.BoxGeometry(1.73, 0.08, 0.11));
  const beltBayEndGeo = tmpReg(new THREE.BoxGeometry(1.48, 0.08, 0.11));
  const cornerPostGeo = tmpReg(new THREE.BoxGeometry(0.40, 1.64, 0.10));
  const wideJambGeo = tmpReg(new THREE.BoxGeometry(0.16, 1.64, 0.10));
  const narrowMullionGeo = tmpReg(new THREE.BoxGeometry(0.13, 1.64, 0.10));
  const sideWinGlassGeo = tmpReg(new THREE.BoxGeometry(0.66, 1.56, 0.014));

  // Clerestory roof & headers
  const upperHeaderGeo = tmpReg(new THREE.BoxGeometry(carLen - 0.12, 0.24, 0.10));
  const eaveTrimGeo = tmpReg(new THREE.BoxGeometry(carLen + 0.04, 0.09, 0.14));
  const eaveSlopeGeo = tmpReg(new THREE.BoxGeometry(carLen - 0.16, 0.10, 0.70));
  const monitorWallGeo = tmpReg(new THREE.BoxGeometry(carLen - 0.14, 0.38, 0.08));
  const roofDeckGeo = tmpReg(new THREE.BoxGeometry(carLen - 0.10, 0.12, 1.76));
  const roofLinerGeo = tmpReg(new THREE.BoxGeometry(carLen - 0.18, 0.04, 1.62));

  // Interior seating & brass hardware
  const benchEndSeatGeo = tmpReg(new THREE.BoxGeometry(1.36, 0.44, 0.42));
  const benchMidSeatGeo = tmpReg(new THREE.BoxGeometry(1.58, 0.44, 0.42));
  const benchEndBackGeo = tmpReg(new THREE.BoxGeometry(1.36, 0.50, 0.08));
  const benchMidBackGeo = tmpReg(new THREE.BoxGeometry(1.58, 0.50, 0.08));
  const poleGeo = tmpReg(new THREE.CylinderGeometry(0.025, 0.025, 2.62, 8));
  const strapRailGeo = tmpReg(new THREE.CylinderGeometry(0.018, 0.018, carLen - 0.65, 8));
  strapRailGeo.rotateZ(Math.PI / 2);
  const strapDropGeo = tmpReg(new THREE.CylinderGeometry(0.014, 0.014, 0.32, 6));
  const strapHandleGeo = tmpReg(new THREE.TorusGeometry(0.055, 0.013, 6, 12));
  const ceilingDomeGeo = tmpReg(
    new THREE.SphereGeometry(0.14, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.55)
  );
  ceilingDomeGeo.rotateX(Math.PI);

  // End bulkheads, cab walls & inter-car gangways
  const endCornerGeo = tmpReg(new THREE.BoxGeometry(0.10, 2.16, 0.74));
  const endHeaderGeo = tmpReg(new THREE.BoxGeometry(0.10, 0.24, 2.74));
  const endMonitorHeaderGeo = tmpReg(new THREE.BoxGeometry(0.10, 0.64, 1.72));
  const cabLowerCenterGeo = tmpReg(new THREE.BoxGeometry(0.10, 0.66, 1.24));
  const cabUpperCenterGeo = tmpReg(new THREE.BoxGeometry(0.10, 0.24, 1.24));
  const cabMullionGeo = tmpReg(new THREE.BoxGeometry(0.10, 1.26, 0.30));
  const cabWinGlassGeo = tmpReg(new THREE.BoxGeometry(0.014, 1.26, 0.64));
  const consoleGeo = tmpReg(new THREE.BoxGeometry(0.42, 0.94, 0.52));

  const gangFloorGeo = tmpReg(new THREE.BoxGeometry(carGap + 0.16, 0.08, 1.48));
  const gangWallGeo = tmpReg(new THREE.BoxGeometry(carGap + 0.16, 2.18, 0.08));
  const gangRoofGeo = tmpReg(new THREE.BoxGeometry(carGap + 0.16, 0.12, 1.56));

  // Hollow sliding door leaves shifted down by MONO_DOOR_Y_OFFSET (-5.07) to match overhead-rail origin
  const doorBotPart = new THREE.BoxGeometry(0.65, 0.67, 0.04);
  doorBotPart.translate(0, -0.795 + yOff, 0);
  const doorTopPart = new THREE.BoxGeometry(0.65, 0.21, 0.04);
  doorTopPart.translate(0, 1.025 + yOff, 0);
  const doorLeftPart = new THREE.BoxGeometry(0.155, 1.38, 0.04);
  doorLeftPart.translate(-0.2475, 0.23 + yOff, 0);
  const doorRightPart = new THREE.BoxGeometry(0.155, 1.38, 0.04);
  doorRightPart.translate(0.2475, 0.23 + yOff, 0);
  const mergedDoorLeaf = mergeGeometries(
    [doorBotPart, doorTopPart, doorLeftPart, doorRightPart],
    false
  );
  doorBotPart.dispose();
  doorTopPart.dispose();
  doorLeftPart.dispose();
  doorRightPart.dispose();
  const doorLeafGeo = reg(mergedDoorLeaf ?? new THREE.BoxGeometry(0.65, 2.26, 0.04));
  const doorLeafGlassGeo = reg(new THREE.BoxGeometry(0.34, 1.38, 0.014));
  doorLeafGlassGeo.translate(0, yOff, 0);

  // Exterior cab bumper/cowling & lamps
  const antiClimberGeo = tmpReg(new THREE.BoxGeometry(0.18, 0.20, 2.45));
  const couplerGeo = tmpReg(new THREE.BoxGeometry(0.50, 0.16, 0.34));
  const grabRailGeo = tmpReg(new THREE.CylinderGeometry(0.022, 0.022, 1.80, 6));
  const signGeo = tmpReg(new THREE.PlaneGeometry(1.16, 0.3));
  const lampHousingGeo = tmpReg(new THREE.CylinderGeometry(0.17, 0.2, 0.22, 10));
  lampHousingGeo.rotateZ(Math.PI / 2);
  const lampLensGeo = tmpReg(new THREE.SphereGeometry(0.15, 8, 8));
  const beamGeo = reg(new THREE.CylinderGeometry(0.32, 5.2, 28, 16, 1, true));
  beamGeo.rotateZ(Math.PI / 2);
  beamGeo.translate(14, 0, 0);

  // Build InstancedMeshes for baking
  const bogieCount = carCount * 2;
  const bogieFrameInst = new THREE.InstancedMesh(bogieFrameGeo, hangerSteelMat, bogieCount * 2);
  const bogieUnderYokeInst = new THREE.InstancedMesh(bogieUnderYokeGeo, hangerSteelMat, bogieCount * 2);
  const hangerVertInst = new THREE.InstancedMesh(hangerVertGeo, hangerSteelMat, bogieCount * 2);
  const hangerDiagInst = new THREE.InstancedMesh(hangerDiagGeo, hangerSteelMat, bogieCount * 2);
  const roofBolsterInst = new THREE.InstancedMesh(roofBolsterGeo, trainIronMat, bogieCount);
  const bolsterSpringInst = new THREE.InstancedMesh(bolsterSpringGeo, trainBrassMat, bogieCount * 2);
  const bogieAxleInst = new THREE.InstancedMesh(bogieAxleGeo, trainIronMat, bogieCount * 2);
  const wheelTreadInst = new THREE.InstancedMesh(wheelTreadGeo, wheelSteelMat, bogieCount * 4);
  const wheelFlangeInst = new THREE.InstancedMesh(wheelFlangeGeo, trainIronMat, bogieCount * 4);

  const floorInst = new THREE.InstancedMesh(floorGeo, trainWoodMat, carCount);
  const runnerInst = new THREE.InstancedMesh(aisleRunnerGeo, trainRoofMat, carCount);
  const bellyBeamInst = new THREE.InstancedMesh(bellyBeamGeo, trainIronMat, carCount);
  const bellySkirtInst = new THREE.InstancedMesh(bellySkirtGeo, hangerSteelMat, carCount);
  const skirtSillInst = new THREE.InstancedMesh(skirtSillGeo, trainBrassMat, carCount);
  const endApronInst = new THREE.InstancedMesh(endApronGeo, hangerSteelMat, carCount * 2);

  const lowerLongInst = new THREE.InstancedMesh(lowerLongGeo, bodyMat, carCount * 4);
  const lowerEndInst = new THREE.InstancedMesh(lowerEndGeo, bodyMat, carCount * 4);
  const beltLongInst = new THREE.InstancedMesh(beltBayLongGeo, trainBrassMat, carCount * 4);
  const beltEndInst = new THREE.InstancedMesh(beltBayEndGeo, trainBrassMat, carCount * 4);

  const cornerPostInst = new THREE.InstancedMesh(cornerPostGeo, bodyMat, carCount * 8);
  const wideJambInst = new THREE.InstancedMesh(wideJambGeo, bodyMat, carCount * 8);
  const mullionInst = new THREE.InstancedMesh(narrowMullionGeo, bodyMat, carCount * 4);
  const sideWinGlassInst = new THREE.InstancedMesh(sideWinGlassGeo, glassMat, carCount * 12);

  const upperHeaderInst = new THREE.InstancedMesh(upperHeaderGeo, bodyMat, carCount * 2);
  const eaveTrimInst = new THREE.InstancedMesh(eaveTrimGeo, trainBrassMat, carCount * 2);
  const eaveSlopeInst = new THREE.InstancedMesh(eaveSlopeGeo, creamInteriorMat, carCount * 2);
  const monitorWallInst = new THREE.InstancedMesh(monitorWallGeo, creamInteriorMat, carCount * 2);
  const roofDeckInst = new THREE.InstancedMesh(roofDeckGeo, trainRoofMat, carCount);
  const roofLinerInst = new THREE.InstancedMesh(roofLinerGeo, creamInteriorMat, carCount);

  const benchEndSeatInst = new THREE.InstancedMesh(benchEndSeatGeo, rattanSeatMat, carCount * 4);
  const benchMidSeatInst = new THREE.InstancedMesh(benchMidSeatGeo, rattanSeatMat, carCount * 4);
  const benchEndBackInst = new THREE.InstancedMesh(benchEndBackGeo, trainWoodMat, carCount * 4);
  const benchMidBackInst = new THREE.InstancedMesh(benchMidBackGeo, trainWoodMat, carCount * 4);
  const poleInst = new THREE.InstancedMesh(poleGeo, trainBrassMat, carCount * 12);
  const strapRailInst = new THREE.InstancedMesh(strapRailGeo, trainBrassMat, carCount * 2);
  const strapDropInst = new THREE.InstancedMesh(strapDropGeo, trainIronMat, carCount * 12);
  const strapHandleInst = new THREE.InstancedMesh(strapHandleGeo, trainBrassMat, carCount * 12);
  const domeInst = new THREE.InstancedMesh(ceilingDomeGeo, trainRoofMat, carCount * 4);

  const endCornerInst = new THREE.InstancedMesh(endCornerGeo, bodyMat, carCount * 4);
  const endHeaderInst = new THREE.InstancedMesh(endHeaderGeo, bodyMat, carCount * 2);
  const endMonitorHeaderInst = new THREE.InstancedMesh(endMonitorHeaderGeo, bodyMat, carCount * 2);
  const cabLowerInst = new THREE.InstancedMesh(cabLowerCenterGeo, bodyMat, 2);
  const cabUpperInst = new THREE.InstancedMesh(cabUpperCenterGeo, bodyMat, 2);
  const cabMullionInst = new THREE.InstancedMesh(cabMullionGeo, bodyMat, 4);
  const cabWinGlassInst = new THREE.InstancedMesh(cabWinGlassGeo, glassMat, 2);
  const consoleInst = new THREE.InstancedMesh(consoleGeo, trainIronMat, 2);

  const gangFloorInst = new THREE.InstancedMesh(gangFloorGeo, trainRoofMat, carCount - 1);
  const gangWallInst = new THREE.InstancedMesh(gangWallGeo, trainIronMat, (carCount - 1) * 2);
  const gangRoofInst = new THREE.InstancedMesh(gangRoofGeo, trainIronMat, carCount - 1);

  const antiClimberInst = new THREE.InstancedMesh(antiClimberGeo, trainIronMat, 2);
  const couplerInst = new THREE.InstancedMesh(couplerGeo, trainIronMat, 2);
  const grabRailInst = new THREE.InstancedMesh(grabRailGeo, trainBrassMat, 8);
  const signInst = new THREE.InstancedMesh(signGeo, routeSignMat, 2);
  const lampHousingInst = new THREE.InstancedMesh(lampHousingGeo, trainBrassMat, 5);
  const headlampInst = new THREE.InstancedMesh(lampLensGeo, headlampMat, 3);
  const tailLampInst = new THREE.InstancedMesh(lampLensGeo, tailLampMat, 2);

  let bogieFrameIdx = 0;
  let bogieYokeIdx = 0;
  let hangerVertIdx = 0;
  let hangerDiagIdx = 0;
  let bolsterIdx = 0;
  let springIdx = 0;
  let axleIdx = 0;
  let wheelIdx = 0;
  let apronIdx = 0;

  let lowerLongIdx = 0;
  let lowerEndIdx = 0;
  let cornerPostIdx = 0;
  let wideJambIdx = 0;
  let mullionIdx = 0;
  let sideWinIdx = 0;
  let upperIdx = 0;
  let benchEndIdx = 0;
  let benchMidIdx = 0;
  let poleIdx = 0;
  let strapRailIdx = 0;
  let strapIdx = 0;
  let domeIdx = 0;
  let endCornerIdx = 0;
  let endHeaderIdx = 0;
  let gangWallIdx = 0;

  const evenDoorLocalXs: number[] = [];
  const oddDoorLocalXs: number[] = [];

  for (let cIdx = 0; cIdx < carOffsets.length; cIdx++) {
    const cx = carOffsets[cIdx];
    _dummy.scale.set(1, 1, 1);
    _dummy.rotation.set(0, 0, 0);

    // Overhead suspension bogies & 1903 Schwebebahn C-hanger arms (clear of girder & rail head)
    for (const bx of [-3.40, 3.40]) {
      _dummy.rotation.set(0, 0, 0);
      _dummy.position.set(cx + bx, -1.04, 0);
      _dummy.updateMatrix();
      roofBolsterInst.setMatrixAt(bolsterIdx++, _dummy.matrix);

      for (const side of [-1, 1]) {
        _dummy.rotation.set(0, 0, 0);
        _dummy.position.set(cx + bx, -0.02, side * 0.34);
        _dummy.updateMatrix();
        bogieFrameInst.setMatrixAt(bogieFrameIdx++, _dummy.matrix);

        _dummy.position.set(cx + bx, -0.92, side * 0.62);
        _dummy.updateMatrix();
        bolsterSpringInst.setMatrixAt(springIdx++, _dummy.matrix);
      }

      // Twin C-frame vertical/diagonal suspension yokes curving around track centerline (+Z inner cheek, +Z open air up to y=+0.42)
      for (const hOff of [-0.54, 0.54]) {
        _dummy.rotation.set(0, 0, 0);
        _dummy.position.set(cx + bx + hOff, -0.16, 0);
        _dummy.updateMatrix();
        bogieUnderYokeInst.setMatrixAt(bogieYokeIdx++, _dummy.matrix);

        _dummy.position.set(cx + bx + hOff, -0.24, 0.36);
        _dummy.updateMatrix();
        hangerVertInst.setMatrixAt(hangerVertIdx++, _dummy.matrix);

        _dummy.rotation.set(0.46, 0, 0);
        _dummy.position.set(cx + bx + hOff, -0.74, 0.18);
        _dummy.updateMatrix();
        hangerDiagInst.setMatrixAt(hangerDiagIdx++, _dummy.matrix);

        _dummy.rotation.set(0, 0, 0);
        _dummy.position.set(cx + bx + hOff, 0.08, 0);
        _dummy.updateMatrix();
        bogieAxleInst.setMatrixAt(axleIdx++, _dummy.matrix);

        for (const side of [-1, 1]) {
          _dummy.position.set(cx + bx + hOff, 0.08, side * 0.14);
          _dummy.updateMatrix();
          wheelTreadInst.setMatrixAt(wheelIdx, _dummy.matrix);

          _dummy.position.set(cx + bx + hOff, 0.08, side * 0.10);
          _dummy.updateMatrix();
          wheelFlangeInst.setMatrixAt(wheelIdx, _dummy.matrix);
          wheelIdx++;
        }
      }
    }

    // Oak passenger floor deck & smooth tapered underbelly steel pan (NO bottom bogies)
    _dummy.rotation.set(0, 0, 0);
    _dummy.position.set(cx, 0.97 + yOff, 0);
    _dummy.updateMatrix();
    floorInst.setMatrixAt(cIdx, _dummy.matrix);

    _dummy.position.set(cx, 1.025 + yOff, 0);
    _dummy.updateMatrix();
    runnerInst.setMatrixAt(cIdx, _dummy.matrix);

    _dummy.position.set(cx, -4.22, 0);
    _dummy.updateMatrix();
    bellyBeamInst.setMatrixAt(cIdx, _dummy.matrix);

    _dummy.position.set(cx, -4.38, 0);
    _dummy.updateMatrix();
    bellySkirtInst.setMatrixAt(cIdx, _dummy.matrix);

    _dummy.position.set(cx, -4.11, 0);
    _dummy.updateMatrix();
    skirtSillInst.setMatrixAt(cIdx, _dummy.matrix);

    for (const endDir of [-1, 1]) {
      _dummy.position.set(cx + endDir * (carLen / 2 - 0.12), -4.27, 0);
      _dummy.updateMatrix();
      endApronInst.setMatrixAt(apronIdx++, _dummy.matrix);
    }

    // Side walls, windows, mullions, clerestory roof & interior benches
    for (const side of [-1, 1]) {
      const wallZ = side * 1.38;

      for (const bx of [-4.45, 4.45]) {
        _dummy.rotation.set(0, 0, 0);
        _dummy.position.set(cx + bx, 1.27 + yOff, wallZ);
        _dummy.updateMatrix();
        lowerEndInst.setMatrixAt(lowerEndIdx, _dummy.matrix);
        _dummy.position.set(cx + bx, 1.49 + yOff, side * 1.395);
        _dummy.updateMatrix();
        beltEndInst.setMatrixAt(lowerEndIdx++, _dummy.matrix);

        _dummy.position.set(cx + bx, 1.24 + yOff, side * 1.09);
        _dummy.updateMatrix();
        benchEndSeatInst.setMatrixAt(benchEndIdx, _dummy.matrix);
        _dummy.position.set(cx + bx, 1.71 + yOff, side * 1.27);
        _dummy.updateMatrix();
        benchEndBackInst.setMatrixAt(benchEndIdx++, _dummy.matrix);
      }

      for (const bx of [-1.525, 1.525]) {
        _dummy.rotation.set(0, 0, 0);
        _dummy.position.set(cx + bx, 1.27 + yOff, wallZ);
        _dummy.updateMatrix();
        lowerLongInst.setMatrixAt(lowerLongIdx, _dummy.matrix);
        _dummy.position.set(cx + bx, 1.49 + yOff, side * 1.395);
        _dummy.updateMatrix();
        beltLongInst.setMatrixAt(lowerLongIdx++, _dummy.matrix);

        _dummy.position.set(cx + bx, 1.24 + yOff, side * 1.09);
        _dummy.updateMatrix();
        benchMidSeatInst.setMatrixAt(benchMidIdx, _dummy.matrix);
        _dummy.position.set(cx + bx, 1.71 + yOff, side * 1.27);
        _dummy.updateMatrix();
        benchMidBackInst.setMatrixAt(benchMidIdx++, _dummy.matrix);
      }

      for (const px of [-4.99, -3.91, 3.91, 4.99]) {
        _dummy.rotation.set(0, 0, 0);
        _dummy.position.set(cx + px, 2.34 + yOff, wallZ);
        _dummy.updateMatrix();
        cornerPostInst.setMatrixAt(cornerPostIdx++, _dummy.matrix);
      }
      for (const px of [-2.31, -0.74, 0.74, 2.31]) {
        _dummy.rotation.set(0, 0, 0);
        _dummy.position.set(cx + px, 2.34 + yOff, wallZ);
        _dummy.updateMatrix();
        wideJambInst.setMatrixAt(wideJambIdx++, _dummy.matrix);
      }
      for (const px of [-1.525, 1.525]) {
        _dummy.rotation.set(0, 0, 0);
        _dummy.position.set(cx + px, 2.34 + yOff, wallZ);
        _dummy.updateMatrix();
        mullionInst.setMatrixAt(mullionIdx++, _dummy.matrix);
      }
      for (const wx of [-4.45, -1.91, -1.14, 1.14, 1.91, 4.45]) {
        _dummy.rotation.set(0, side > 0 ? 0 : Math.PI, 0);
        _dummy.position.set(cx + wx, 2.34 + yOff, wallZ);
        _dummy.updateMatrix();
        sideWinGlassInst.setMatrixAt(sideWinIdx++, _dummy.matrix);
      }

      _dummy.rotation.set(0, 0, 0);
      _dummy.position.set(cx, 3.28 + yOff, wallZ);
      _dummy.updateMatrix();
      upperHeaderInst.setMatrixAt(upperIdx, _dummy.matrix);

      _dummy.position.set(cx, 3.40 + yOff, side * 1.41);
      _dummy.updateMatrix();
      eaveTrimInst.setMatrixAt(upperIdx, _dummy.matrix);

      _dummy.rotation.set(side * 0.54, 0, 0);
      _dummy.position.set(cx, 3.56 + yOff, side * 1.12);
      _dummy.updateMatrix();
      eaveSlopeInst.setMatrixAt(upperIdx, _dummy.matrix);

      _dummy.rotation.set(0, 0, 0);
      _dummy.position.set(cx, 3.89 + yOff, side * 0.85);
      _dummy.updateMatrix();
      monitorWallInst.setMatrixAt(upperIdx++, _dummy.matrix);

      _dummy.rotation.set(0, 0, 0);
      _dummy.position.set(cx, 3.24 + yOff, side * 0.66);
      _dummy.updateMatrix();
      strapRailInst.setMatrixAt(strapRailIdx++, _dummy.matrix);

      for (const sx of [-4.2, -2.5, -1.2, 1.2, 2.5, 4.2]) {
        _dummy.rotation.set(0, 0, 0);
        _dummy.position.set(cx + sx, 3.08 + yOff, side * 0.66);
        _dummy.updateMatrix();
        strapDropInst.setMatrixAt(strapIdx, _dummy.matrix);

        _dummy.rotation.set(0, Math.PI / 2, 0);
        _dummy.position.set(cx + sx, 2.88 + yOff, side * 0.66);
        _dummy.updateMatrix();
        strapHandleInst.setMatrixAt(strapIdx++, _dummy.matrix);
      }
    }

    _dummy.rotation.set(0, 0, 0);
    _dummy.position.set(cx, 4.10 + yOff, 0);
    _dummy.updateMatrix();
    roofDeckInst.setMatrixAt(cIdx, _dummy.matrix);

    _dummy.position.set(cx, 4.02 + yOff, 0);
    _dummy.updateMatrix();
    roofLinerInst.setMatrixAt(cIdx, _dummy.matrix);

    for (const lx of [-3.3, -1.1, 1.1, 3.3]) {
      _dummy.rotation.set(0, 0, 0);
      _dummy.position.set(cx + lx, 4.00 + yOff, 0);
      _dummy.updateMatrix();
      domeInst.setMatrixAt(domeIdx++, _dummy.matrix);
    }

    for (const dx of MONO_DOOR_XS) {
      for (const pOff of [-0.72, 0.72]) {
        for (const side of [-1, 1]) {
          _dummy.rotation.set(0, 0, 0);
          _dummy.position.set(cx + dx + pOff, 2.33 + yOff, side * 0.86);
          _dummy.updateMatrix();
          poleInst.setMatrixAt(poleIdx++, _dummy.matrix);
        }
      }
      const doorBaseX = cx + dx;
      const targetDoorXs = cIdx % 2 === 0 ? evenDoorLocalXs : oddDoorLocalXs;
      for (const leafSign of [-1, 1]) {
        targetDoorXs.push(doorBaseX + leafSign * 0.33);
      }
    }

    for (const endDir of [-1, 1]) {
      const endX = cx + endDir * (carLen / 2 - 0.06);
      _dummy.rotation.set(0, 0, 0);
      _dummy.position.set(endX, 3.30 + yOff, 0);
      _dummy.updateMatrix();
      endHeaderInst.setMatrixAt(endHeaderIdx, _dummy.matrix);

      _dummy.position.set(endX, 3.74 + yOff, 0);
      _dummy.updateMatrix();
      endMonitorHeaderInst.setMatrixAt(endHeaderIdx++, _dummy.matrix);

      for (const side of [-1, 1]) {
        _dummy.position.set(endX, 2.10 + yOff, side * 0.99);
        _dummy.updateMatrix();
        endCornerInst.setMatrixAt(endCornerIdx++, _dummy.matrix);
      }
    }

    if (cIdx < carCount - 1) {
      const gx = cx + carLen / 2 + carGap / 2;
      _dummy.rotation.set(0, 0, 0);
      _dummy.position.set(gx, 0.98 + yOff, 0);
      _dummy.updateMatrix();
      gangFloorInst.setMatrixAt(cIdx, _dummy.matrix);

      _dummy.position.set(gx, 3.20 + yOff, 0);
      _dummy.updateMatrix();
      gangRoofInst.setMatrixAt(cIdx, _dummy.matrix);

      for (const side of [-1, 1]) {
        _dummy.position.set(gx, 2.11 + yOff, side * 0.72);
        _dummy.updateMatrix();
        gangWallInst.setMatrixAt(gangWallIdx++, _dummy.matrix);
      }
    }
  }

  // Front (+X, Car 2 = even parity) & Rear (-X, Car 0 = even parity) Cab Bulkheads & Hardware
  const noseX = carOffsets[carCount - 1] + carLen / 2 - 0.06;
  const tailX = carOffsets[0] - carLen / 2 + 0.06;
  let mullIdx = 0;
  let grabIdx = 0;

  [
    { x: noseX, dir: 1, rotY: Math.PI / 2 },
    { x: tailX, dir: -1, rotY: -Math.PI / 2 },
  ].forEach((end, eIdx) => {
    _dummy.scale.set(1, 1, 1);
    _dummy.rotation.set(0, 0, 0);
    _dummy.position.set(end.x, 1.35 + yOff, 0);
    _dummy.updateMatrix();
    cabLowerInst.setMatrixAt(eIdx, _dummy.matrix);

    _dummy.position.set(end.x, 3.06 + yOff, 0);
    _dummy.updateMatrix();
    cabUpperInst.setMatrixAt(eIdx, _dummy.matrix);

    _dummy.position.set(end.x, 2.31 + yOff, 0);
    _dummy.updateMatrix();
    cabWinGlassInst.setMatrixAt(eIdx, _dummy.matrix);

    for (const mz of [-0.47, 0.47]) {
      _dummy.position.set(end.x, 2.31 + yOff, mz);
      _dummy.updateMatrix();
      cabMullionInst.setMatrixAt(mullIdx++, _dummy.matrix);
    }

    _dummy.position.set(end.x - end.dir * 0.34, 1.49 + yOff, 0.42);
    _dummy.updateMatrix();
    consoleInst.setMatrixAt(eIdx, _dummy.matrix);

    _dummy.position.set(end.x + end.dir * 0.11, 0.72 + yOff, 0);
    _dummy.updateMatrix();
    antiClimberInst.setMatrixAt(eIdx, _dummy.matrix);

    _dummy.position.set(end.x + end.dir * 0.31, 0.62 + yOff, 0);
    _dummy.updateMatrix();
    couplerInst.setMatrixAt(eIdx, _dummy.matrix);

    _dummy.rotation.set(0, end.rotY, 0);
    _dummy.position.set(end.x + end.dir * 0.08, 3.18 + yOff, 0);
    _dummy.updateMatrix();
    signInst.setMatrixAt(eIdx, _dummy.matrix);

    for (const zGrab of [-1.22, -0.36, 0.36, 1.22]) {
      _dummy.rotation.set(0, 0, 0);
      _dummy.position.set(end.x + end.dir * 0.12, 1.72 + yOff, zGrab);
      _dummy.updateMatrix();
      grabRailInst.setMatrixAt(grabIdx++, _dummy.matrix);
    }
  });

  // Headlamps & Tail Lamps
  _dummy.rotation.set(0, 0, 0);
  const headlampPositions: [number, number, number, number][] = [
    [noseX + 0.11, 1.22 + yOff, -0.78, 1],
    [noseX + 0.11, 1.22 + yOff, 0.78, 1],
    [noseX + 0.10, 3.84 + yOff, 0, 0.85],
  ];
  headlampPositions.forEach(([hx, hy, hz, sc], i) => {
    _dummy.scale.setScalar(sc);
    _dummy.position.set(hx, hy, hz);
    _dummy.updateMatrix();
    lampHousingInst.setMatrixAt(i, _dummy.matrix);
    _dummy.position.set(hx + 0.09, hy, hz);
    _dummy.updateMatrix();
    headlampInst.setMatrixAt(i, _dummy.matrix);
  });

  const tailPositions: [number, number, number][] = [
    [tailX - 0.11, 3.12 + yOff, -0.92],
    [tailX - 0.11, 3.12 + yOff, 0.92],
  ];
  tailPositions.forEach(([tx, ty, tz], i) => {
    _dummy.scale.setScalar(0.75);
    _dummy.position.set(tx, ty, tz);
    _dummy.updateMatrix();
    lampHousingInst.setMatrixAt(3 + i, _dummy.matrix);
    _dummy.position.set(tx - 0.08, ty, tz);
    _dummy.updateMatrix();
    tailLampInst.setMatrixAt(i, _dummy.matrix);
  });

  const staticInsts = [
    bogieFrameInst,
    bogieUnderYokeInst,
    hangerVertInst,
    hangerDiagInst,
    roofBolsterInst,
    bolsterSpringInst,
    bogieAxleInst,
    wheelTreadInst,
    wheelFlangeInst,
    floorInst,
    runnerInst,
    bellyBeamInst,
    bellySkirtInst,
    skirtSillInst,
    endApronInst,
    lowerLongInst,
    lowerEndInst,
    beltLongInst,
    beltEndInst,
    cornerPostInst,
    wideJambInst,
    mullionInst,
    sideWinGlassInst,
    upperHeaderInst,
    eaveTrimInst,
    eaveSlopeInst,
    monitorWallInst,
    roofDeckInst,
    roofLinerInst,
    benchEndSeatInst,
    benchMidSeatInst,
    benchEndBackInst,
    benchMidBackInst,
    poleInst,
    strapRailInst,
    strapDropInst,
    strapHandleInst,
    domeInst,
    endCornerInst,
    endHeaderInst,
    endMonitorHeaderInst,
    cabLowerInst,
    cabUpperInst,
    cabMullionInst,
    cabWinGlassInst,
    consoleInst,
    antiClimberInst,
    couplerInst,
    grabRailInst,
    signInst,
    lampHousingInst,
    headlampInst,
    tailLampInst,
  ];
  const gangwayInsts = [gangFloorInst, gangWallInst, gangRoofInst];

  // Car 0 (-11.12) & Car 2 (+11.12) => even parity; Car 1 (0) => odd parity
  const isEvenCarX = (x: number): boolean => Math.abs(x) > MONO_CAR_PITCH * 0.5;
  const evenStaticParts = bakeStaticInstancedParts(staticInsts, reg, isEvenCarX);
  const oddStaticParts = bakeStaticInstancedParts(staticInsts, reg, (x) => !isEvenCarX(x));
  const gangwayStaticParts = bakeStaticInstancedParts(gangwayInsts, reg);

  for (let i = 0; i < staticInsts.length; i++) staticInsts[i].dispose();
  for (let i = 0; i < gangwayInsts.length; i++) gangwayInsts[i].dispose();
  for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();

  return {
    evenStaticParts,
    oddStaticParts,
    gangwayStaticParts,
    doorLeafGeo,
    doorLeafGlassGeo,
    beamGeo,
    doorMat,
    glassMat,
    beamMat: mats.trainHeadlightBeam,
    evenDoorLocalXs,
    oddDoorLocalXs,
    beamOriginLocalX: noseX + 0.16,
    beamOriginY: MONO_BEAM_LOCAL_Y,
    beamParentParity: 'even',
  };
}

export function createMonorailOccluderTemplates(): TrainOccluderTemplates {
  const carLen = MONO_CAR_LEN;
  const carGap = MONO_CAR_GAP;
  const yOff = MONO_DOOR_Y_OFFSET;

  // 1. Hollow hanging car shell (roof bolsters + bogies + clerestory + pillars + floor pan)
  const carPos: number[] = [];
  const carIdx: number[] = [];

  // Floor & steel underbelly pan (top below floor surface -4.05 to avoid floor self-shadowing)
  appendBoxToRaw(carPos, carIdx, carLen - 0.14, 0.34, 2.58, 0, -4.25, 0);

  // Overhead bogie trucks & roof bolster cross-bars
  for (const bx of [-3.40, 3.40]) {
    appendBoxToRaw(carPos, carIdx, 0.44, 0.16, 1.98, bx, -1.04, 0);
    appendBoxToRaw(carPos, carIdx, 1.70, 0.22, 0.80, bx, -0.02, 0);
    for (const hOff of [-0.54, 0.54]) {
      appendBoxToRaw(carPos, carIdx, 0.30, 0.84, 0.28, bx + hOff, -0.52, 0.26);
    }
  }

  for (const side of [-1, 1]) {
    const wallZ = side * 1.38;
    for (const bx of [-4.45, 4.45]) {
      appendBoxToRaw(carPos, carIdx, 1.48, 0.56, 0.08, bx, 1.24 + yOff, wallZ);
    }
    for (const bx of [-1.525, 1.525]) {
      appendBoxToRaw(carPos, carIdx, 1.73, 0.56, 0.08, bx, 1.24 + yOff, wallZ);
    }
    for (const px of [-4.99, -3.91, 3.91, 4.99]) {
      appendBoxToRaw(carPos, carIdx, 0.40, 1.67, 0.08, px, 2.345 + yOff, wallZ);
    }
    for (const px of [-2.31, -0.74, 0.74, 2.31]) {
      appendBoxToRaw(carPos, carIdx, 0.16, 1.67, 0.08, px, 2.345 + yOff, wallZ);
    }
    for (const px of [-1.525, 1.525]) {
      appendBoxToRaw(carPos, carIdx, 0.13, 1.67, 0.08, px, 2.345 + yOff, wallZ);
    }
  }

  appendBoxToRaw(carPos, carIdx, carLen - 0.16, 0.22, 2.74, 0, 3.29 + yOff, 0);
  appendBoxToRaw(carPos, carIdx, carLen - 0.16, 0.72, 1.66, 0, 3.76 + yOff, 0);

  for (const endDir of [-1, 1]) {
    const endX = endDir * (carLen / 2 - 0.06);
    for (const side of [-1, 1]) {
      appendBoxToRaw(carPos, carIdx, 0.08, 2.16, 0.72, endX, 2.08 + yOff, side * 0.99);
    }
  }
  const carShell = buildOccluderTemplate(carPos, carIdx);

  const makeCabEnd = (dir: 1 | -1): OccluderTemplate => {
    const p: number[] = [];
    const ix: number[] = [];
    const ex = dir * (carLen / 2 - 0.06);
    appendBoxToRaw(p, ix, 0.08, 0.66, 1.24, ex, 1.35 + yOff, 0);
    appendBoxToRaw(p, ix, 0.08, 0.24, 1.24, ex, 3.06 + yOff, 0);
    appendBoxToRaw(p, ix, 0.08, 1.26, 0.30, ex, 2.31 + yOff, -0.47);
    appendBoxToRaw(p, ix, 0.08, 1.26, 0.30, ex, 2.31 + yOff, 0.47);
    return buildOccluderTemplate(p, ix);
  };
  const frontCab = makeCabEnd(1);
  const rearCab = makeCabEnd(-1);

  const gPos: number[] = [];
  const gIdx: number[] = [];
  appendBoxToRaw(gPos, gIdx, carGap + 0.16, 0.08, 1.48, 0, 0.94 + yOff, 0);
  appendBoxToRaw(gPos, gIdx, carGap + 0.16, 0.12, 1.56, 0, 3.20 + yOff, 0);
  appendBoxToRaw(gPos, gIdx, carGap + 0.16, 2.18, 0.08, 0, 2.11 + yOff, -0.72);
  appendBoxToRaw(gPos, gIdx, carGap + 0.16, 2.18, 0.08, 0, 2.11 + yOff, 0.72);
  const gangway = buildOccluderTemplate(gPos, gIdx);

  const makeClosedDoorsSide = (side: -1 | 1): OccluderTemplate => {
    const p: number[] = [];
    const ix: number[] = [];
    const dz = side * 1.48;
    for (const dx of MONO_DOOR_XS) {
      appendBoxToRaw(p, ix, 1.30, 0.67, 0.03, dx, 1.355 + yOff, dz);
      appendBoxToRaw(p, ix, 1.30, 0.21, 0.03, dx, 3.175 + yOff, dz);
      appendBoxToRaw(p, ix, 0.31, 1.38, 0.03, dx, 2.38 + yOff, dz);
      appendBoxToRaw(p, ix, 0.155, 1.38, 0.03, dx - 0.5775, 2.38 + yOff, dz);
      appendBoxToRaw(p, ix, 0.155, 1.38, 0.03, dx + 0.5775, 2.38 + yOff, dz);
    }
    return buildOccluderTemplate(p, ix);
  };
  const closedDoorsMinusZ = makeClosedDoorsSide(-1);
  const closedDoorsPlusZ = makeClosedDoorsSide(1);

  return {
    carShell,
    frontCab,
    rearCab,
    gangway,
    closedDoorsMinusZ,
    closedDoorsPlusZ,
  };
}
