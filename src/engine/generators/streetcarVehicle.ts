import * as THREE from 'three';
import { ConeLightData } from '../../types/world';
import { MaterialLibrary } from '../materials';
import {
  DynamicTrainDirectionalOccluderAppender,
  DynamicTrainOccluderAppender,
  UNIT_BOX_OCCLUDER,
  extrudePerspectiveIntoBuffer,
  extrudeTemplateIntoBuffer,
  sphereIntersectsCone,
} from '../shadowVolumes';
import { GRID_STEP } from './shared';
import {
  STREETCAR_CAR_HALF_LEN,
  STREETCAR_CAR_HALF_WIDTH,
  STREETCAR_DOOR_CENTER_X,
  STREETCAR_DOOR_FRONT_X,
  STREETCAR_FLOOR_OFFSET_Y,
  STREETCAR_HEADWAY,
  STREETCAR_ROUTE_SPACING,
  STREETCAR_WIRE_HEIGHT,
  StreetcarEvalState,
  StreetcarNetwork,
  StreetcarRouteData,
} from './streetcarNetwork';

export interface StreetcarAudioStatus {
  nearestDist: number;
  pan: number;
  rumbleIntensity: number;
  clackIntensity: number;
  curveSqueal: number;
  curveGrind: number;
  curvePan: number;
}

export interface StreetcarSystem {
  group: THREE.Group;
  update: (
    elapsed: number,
    playerPos: THREE.Vector3,
    playerYaw: number,
    frustum: THREE.Frustum,
    options?: { hideForHotel?: boolean }
  ) => StreetcarAudioStatus;
  getHeadlights: (out: ConeLightData[]) => void;
  getStreetcarStateById: (
    routeIdx: number,
    carId: number,
    elapsed: number,
    out?: StreetcarEvalState
  ) => StreetcarEvalState | null;
  findBoardableStreetcarNear: (
    px: number,
    pz: number,
    footY: number,
    elapsed: number,
    out?: StreetcarEvalState
  ) => StreetcarEvalState | null;
  isOpenDoorAt: (relAlong: number, doorOpen: number) => number | null;
  resolveExteriorCollision: (x: number, z: number, radius: number, footY: number) => [number, number];
  appendShadowOccluders: DynamicTrainOccluderAppender;
  appendDirectionalShadowOccluders: DynamicTrainDirectionalOccluderAppender;
  dispose: () => void;
}

interface DoorLeafPair {
  frontLeaf: THREE.Mesh;
  rearLeaf: THREE.Mesh;
  centerX: number;
}

interface StreetcarPoolSlot {
  group: THREE.Group;
  bodyPivot: THREE.Group;
  polePivot: THREE.Group;
  rearBogie: THREE.Group;
  frontBogie: THREE.Group;
  doorPairs: DoorLeafPair[];
  destSignMesh: THREE.Mesh;
  activeRouteIdx: number;
  activeCarId: number;
  lastDoorOpen: number;
  centerX: number;
  centerY: number;
  centerZ: number;
  fwdX: number;
  fwdZ: number;
  sideX: number;
  sideZ: number;
  bodyMatrixWorld: THREE.Matrix4;
  beamLocalX: number;
  beamLocalY: number;
}

const STREETCAR_POOL_SIZE = 10;

export function createStreetcarSystem(
  mats: MaterialLibrary,
  network: StreetcarNetwork
): StreetcarSystem {
  const rootGroup = new THREE.Group();
  rootGroup.name = 'streetcar_fleet_group';

  const sharedGeos: THREE.BufferGeometry[] = [];
  const sharedMats: THREE.Material[] = [];
  const regGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    sharedGeos.push(g);
    return g;
  };
  const regMat = <T extends THREE.Material>(m: T): T => {
    sharedMats.push(m);
    return m;
  };

  // Shared 1930s PCC Materials (purple, cream-white, 80% transparent glass, chrome, dark steel bogie)
  const purpleMat = mats.streetcarPurple;
  const whiteMat = mats.streetcarWhite;
  const chromeMat = regMat(new THREE.MeshLambertMaterial({ color: 0xd9e1eb }));
  const darkIronMat = regMat(new THREE.MeshLambertMaterial({ color: 0x252a32 }));
  const floorWoodMat = regMat(new THREE.MeshLambertMaterial({ color: 0x5c422c }));
  const brassMat = regMat(new THREE.MeshLambertMaterial({ color: 0xc2974e }));
  const domeLampMat = regMat(new THREE.MeshBasicMaterial({ color: 0xfff1cf }));
  const tailLightMat = regMat(new THREE.MeshBasicMaterial({ color: 0xff2b20 }));
  const wirePoleMat = mats.streetcarWire;
  const glassMat = regMat(
    new THREE.MeshLambertMaterial({
      color: 0xdde9f4,
      transparent: true,
      opacity: 0.20,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  );

  // Reusable static PCC car geometry parts + animated door/bogie/pole templates
  interface PartSpec {
    geo: THREE.BufferGeometry;
    mat: THREE.Material;
    x: number;
    y: number;
    z: number;
    rx?: number;
    ry?: number;
    rz?: number;
  }
  const bodyParts: PartSpec[] = [];
  const addBodyBox = (
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.Material,
    rx = 0,
    ry = 0,
    rz = 0
  ) => {
    bodyParts.push({
      geo: regGeo(new THREE.BoxGeometry(w, h, d)),
      mat,
      x,
      y,
      z,
      rx,
      ry,
      rz,
    });
  };
  const addBodyCyl = (
    rt: number,
    rb: number,
    h: number,
    segs: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.Material,
    rx = 0,
    ry = 0,
    rz = 0,
    thetaStart = 0,
    thetaLength = Math.PI * 2
  ) => {
    bodyParts.push({
      geo: regGeo(new THREE.CylinderGeometry(rt, rb, h, segs, 1, false, thetaStart, thetaLength)),
      mat,
      x,
      y,
      z,
      rx,
      ry,
      rz,
    });
  };

  // -------------------------------------------------------------------------
  // 1. Floor Deck & Right-Side Boarding Stepwells (+Z is right/curb side)
  // -------------------------------------------------------------------------
  // Main interior floor (top at y = STREETCAR_FLOOR_OFFSET_Y = 0.54)
  addBodyBox(12.2, 0.08, 1.66, -0.1, 0.50, -0.35, floorWoodMat);
  // Extra aisle extension to +Z wall between and outside the two doorways (strictly abutting z = +0.48, offset from jambs/flanks)
  for (const [x0, x1] of [
    [-6.2, STREETCAR_DOOR_CENTER_X - 0.72],
    [STREETCAR_DOOR_CENTER_X + 0.72, STREETCAR_DOOR_FRONT_X - 0.72],
    [STREETCAR_DOOR_FRONT_X + 0.72, 6.0],
  ] as Array<[number, number]>) {
    const len = x1 - x0;
    addBodyBox(len, 0.08, 0.72, (x0 + x1) * 0.5, 0.50, 0.84, floorWoodMat);
  }
  // Right-side two-step entry wells at Front Door (+4.60) & Center Door (-0.05) (proud brass nosing, non-coplanar ends)
  for (const dxDoor of [STREETCAR_DOOR_FRONT_X, STREETCAR_DOOR_CENTER_X]) {
    addBodyBox(1.34, 0.06, 0.34, dxDoor, 0.22, 1.04, darkIronMat);
    addBodyBox(1.30, 0.025, 0.06, dxDoor, 0.258, 1.19, brassMat);
    addBodyBox(1.34, 0.06, 0.34, dxDoor, 0.38, 0.70, darkIronMat);
    addBodyBox(1.30, 0.025, 0.06, dxDoor, 0.418, 0.85, brassMat);
  }

  // -------------------------------------------------------------------------
  // 2. Royal Purple Lower Body, Skirts & Rounded Streamlined Front/Rear Prows
  // -------------------------------------------------------------------------
  // Under-chassis main longitudinal frame rail inside wheelwells
  addBodyBox(11.6, 0.14, 1.18, 0, 0.38, 0, darkIronMat);

  // Left (-Z) uninterrupted lower purple flank (x in [-5.66..+5.66], y in [0.36..1.46], z in [-1.24..-1.14])
  addBodyBox(11.32, 1.10, 0.10, 0, 0.91, -1.19, purpleMat);
  // Right (+Z) lower purple flanks split cleanly around Front & Center doorways (ends inside jambs at ±0.695)
  for (const [x0, x1] of [
    [-5.66, STREETCAR_DOOR_CENTER_X - 0.695],
    [STREETCAR_DOOR_CENTER_X + 0.695, STREETCAR_DOOR_FRONT_X - 0.695],
    [STREETCAR_DOOR_FRONT_X + 0.695, 5.66],
  ] as Array<[number, number]>) {
    const len = x1 - x0;
    addBodyBox(len, 1.10, 0.10, (x0 + x1) * 0.5, 0.91, 1.19, purpleMat);
  }

  // Rounded front apron & dash (x = +5.64 .. +6.88, y = 0.37 .. 1.45, semi-cylinder centered at x = +5.64)
  addBodyCyl(1.22, 1.24, 1.08, 12, 5.64, 0.91, 0, purpleMat, 0, 0, 0, 0, Math.PI);
  // Rounded rear tail apron (x = -6.88 .. -5.64, y = 0.37 .. 1.45)
  addBodyCyl(1.22, 1.24, 1.08, 12, -5.64, 0.91, 0, purpleMat, 0, 0, 0, Math.PI, Math.PI);

  // Front & rear wraparound chrome spring bumpers (y = 0.44, strictly outside +/-6.88)
  addBodyBox(0.14, 0.12, 1.98, 6.89, 0.44, 0, chromeMat);
  addBodyBox(0.14, 0.12, 1.98, -6.89, 0.44, 0, chromeMat);
  // Centered Streamliner Cyclops Headlight Housing & Warm Lens (x = +6.91, y = 1.10, z = 0)
  addBodyCyl(0.18, 0.21, 0.18, 12, 6.86, 1.10, 0, chromeMat, 0, 0, Math.PI / 2);
  addBodyCyl(0.14, 0.14, 0.06, 12, 6.95, 1.10, 0, domeLampMat, 0, 0, Math.PI / 2);
  // Twin ruby tail marker lamps at rear
  for (const tz of [-0.82, 0.82]) {
    addBodyBox(0.08, 0.14, 0.16, -6.88, 1.26, tz, tailLightMat);
  }

  // Chrome beltline speed-stripe & signature White Art Deco Front V-Wing Trim (proud at z=±1.265 / x=+6.86)
  addBodyBox(11.28, 0.06, 0.03, 0, 1.46, -1.265, chromeMat);
  for (const [x0, x1] of [
    [-5.64, STREETCAR_DOOR_CENTER_X - 0.695],
    [STREETCAR_DOOR_CENTER_X + 0.695, STREETCAR_DOOR_FRONT_X - 0.695],
    [STREETCAR_DOOR_FRONT_X + 0.695, 5.64],
  ] as Array<[number, number]>) {
    addBodyBox(x1 - x0, 0.06, 0.03, (x0 + x1) * 0.5, 1.46, 1.265, chromeMat);
  }
  // White front anti-climber belt accent & PCC V-wings around headlight
  addBodyCyl(1.26, 1.26, 0.09, 12, 5.64, 1.45, 0, whiteMat, 0, 0, 0, 0, Math.PI);
  for (const side of [-1, 1] as const) {
    addBodyBox(0.14, 0.08, 0.72, 6.62, 1.18, side * 0.52, whiteMat, side * 0.34, side * -0.45, 0);
  }

  // -------------------------------------------------------------------------
  // 3. Cream-White Window Piers, Letterboard & 80%-Transparent Glass
  // -------------------------------------------------------------------------
  // Upper white letterboard header above windows (y = 2.34 .. 2.72, z in ±[1.125..1.245])
  addBodyBox(11.34, 0.38, 0.12, 0, 2.53, -1.185, whiteMat);
  addBodyBox(11.34, 0.38, 0.12, 0, 2.53, 1.185, whiteMat);

  // Structural white window piers along Left (-Z) and Right (+Z) sides (recessed z in ±[1.145..1.225] -> 0 coplanars)
  const pierXs = [-5.48, -4.10, -2.72, -1.34, 0.78, 2.16, 3.54, 5.50];
  for (const px of pierXs) {
    addBodyBox(0.24, 0.92, 0.08, px, 1.90, -1.185, whiteMat);
    // Skip right piers where they cross doorways (-0.75..+0.65 or +3.90..+5.30)
    const inCenterDoor = px > STREETCAR_DOOR_CENTER_X - 0.78 && px < STREETCAR_DOOR_CENTER_X + 0.78;
    const inFrontDoor = px > STREETCAR_DOOR_FRONT_X - 0.78 && px < STREETCAR_DOOR_FRONT_X + 0.78;
    if (!inCenterDoor && !inFrontDoor) {
      addBodyBox(0.24, 0.92, 0.08, px, 1.90, 1.185, whiteMat);
    }
  }
  // Door jamb white posts framing both right-side doors cleanly (proud z in [1.115..1.255], y in [0.475..2.355])
  for (const dxDoor of [STREETCAR_DOOR_FRONT_X, STREETCAR_DOOR_CENTER_X]) {
    for (const sgn of [-1, 1] as const) {
      addBodyBox(0.08, 1.88, 0.14, dxDoor + sgn * 0.72, 1.415, 1.185, whiteMat);
    }
  }

  // 80% Transparent side window panes between piers (left side + right side outside doors)
  const leftWindowGeo = regGeo(new THREE.BoxGeometry(10.8, 0.84, 0.02));
  bodyParts.push({ geo: leftWindowGeo, mat: glassMat, x: 0, y: 1.90, z: -1.185 });
  for (const [x0, x1] of [
    [-5.36, -0.80],
    [0.72, 3.80],
  ] as Array<[number, number]>) {
    addBodyBox(x1 - x0, 0.84, 0.02, (x0 + x1) * 0.5, 1.90, 1.185, glassMat);
  }

  // Front raked curved V-windshield (center mullion + A-pillars + brow + twin angled 80% transparent glass panes)
  addBodyBox(0.14, 0.94, 0.12, 6.70, 1.91, 0, whiteMat, 0, 0, 0.20); // Center V-mullion
  addBodyCyl(1.18, 1.21, 0.36, 12, 5.64, 2.53, 0, whiteMat, 0, 0, 0, 0, Math.PI); // Front brow (max x = 6.85)
  for (const side of [-1, 1] as const) {
    addBodyBox(0.14, 0.94, 0.12, 6.20, 1.91, side * 1.04, whiteMat, 0, side * -0.46, 0.20); // A-pillars
    addBodyBox(0.03, 0.94, 1.14, 6.44, 1.91, side * 0.52, glassMat, 0, side * -0.46, 0.20); // Twin raked V glass
  }

  // Rear window frame & glass
  addBodyCyl(1.18, 1.21, 0.36, 12, -5.64, 2.53, 0, whiteMat, 0, 0, 0, Math.PI, Math.PI);
  for (const rz of [-1.02, -0.34, 0.34, 1.02]) {
    addBodyBox(0.12, 0.92, 0.11, -6.48, 1.90, rz, whiteMat);
  }
  addBodyBox(0.03, 0.84, 1.88, -6.50, 1.90, 0, glassMat);

  // Illuminated Front Destination Roller Sign Box housing (proud ahead of x=6.85 brow; backlit plane at x=6.925)
  addBodyBox(0.16, 0.32, 1.18, 6.84, 2.53, 0, darkIronMat);
  const destSignGeo = regGeo(new THREE.PlaneGeometry(1.12, 0.27));
  destSignGeo.rotateY(Math.PI / 2);

  // -------------------------------------------------------------------------
  // 4. Rounded White Roof + Central Purple Roof Shroud (interlocking tiers, 0 coplanars)
  // -------------------------------------------------------------------------
  addBodyBox(11.30, 0.19, 2.38, 0, 2.805, 0, whiteMat);
  addBodyCyl(1.19, 1.19, 0.18, 12, 5.64, 2.805, 0, whiteMat, 0, 0, 0, 0, Math.PI);
  addBodyCyl(1.19, 1.19, 0.18, 12, -5.64, 2.805, 0, whiteMat, 0, 0, 0, Math.PI, Math.PI);

  addBodyBox(10.74, 0.15, 1.86, 0, 2.96, 0, whiteMat);
  addBodyCyl(0.92, 0.92, 0.14, 12, 5.36, 2.96, 0, whiteMat, 0, 0, 0, 0, Math.PI);
  addBodyCyl(0.92, 0.92, 0.14, 12, -5.36, 2.96, 0, whiteMat, 0, 0, 0, Math.PI, Math.PI);

  // Royal Purple center roof rib & monitor louver cowl (y = 3.025 .. 3.165)
  addBodyBox(9.6, 0.14, 1.24, -0.2, 3.095, 0, purpleMat);
  addBodyBox(2.2, 0.10, 0.72, -1.6, 3.195, 0, darkIronMat); // Trolley base mount pad

  // -------------------------------------------------------------------------
  // 5. Walkable Detailed 1930s Interior (Purple-White Seats, Stanchions, Lights, Cab)
  // -------------------------------------------------------------------------
  addBodyBox(10.8, 0.05, 1.64, 0, 2.71, 0, whiteMat); // Clean interior ceiling soffit
  for (let lx = -4.2; lx <= 4.21; lx += 2.1) {
    addBodyCyl(0.16, 0.18, 0.06, 10, lx, 2.66, 0, domeLampMat);
  }
  // 7 rows of purple seats with creamy white grab tops (embedded 1cm into floor & 2cm off flank walls)
  const seatXs = [-4.6, -3.4, -2.2, -1.15, 1.2, 2.35, 3.4];
  for (const sx of seatXs) {
    for (const side of [-1, 1] as const) {
      addBodyBox(0.56, 0.35, 0.48, sx, 0.705, side * 0.88, purpleMat);
      addBodyBox(0.12, 0.48, 0.46, sx - 0.24, 1.10, side * 0.88, purpleMat);
      addBodyBox(0.10, 0.07, 0.48, sx - 0.24, 1.365, side * 0.88, whiteMat);
    }
  }
  // Chrome vertical aisle stanchions (embedded cleanly in floor & ceiling soffit, outside aisle [-0.62..+0.62])
  for (const stx of [-3.9, -1.5, 0.85, 3.7]) {
    for (const side of [-1, 1] as const) {
      addBodyCyl(0.025, 0.025, 2.20, 6, stx, 1.61, side * 0.66, chromeMat);
    }
  }
  // Front operator cab control pedestal & brass farebox inside windshield (embedded cleanly in floor)
  addBodyBox(0.42, 0.90, 0.56, 5.75, 0.97, -0.45, darkIronMat);
  addBodyCyl(0.06, 0.06, 0.14, 8, 5.72, 1.48, -0.52, brassMat); // Brass controller knob
  addBodyCyl(0.11, 0.14, 0.86, 8, 5.35, 0.95, 0.48, darkIronMat); // Farebox stand
  addBodyBox(0.24, 0.26, 0.22, 5.35, 1.44, 0.48, chromeMat);

  // Merge all static body parts per material so each PCC streetcar uses minimal draw calls!
  const bakeGroup = new THREE.Group();
  for (let i = 0; i < bodyParts.length; i++) {
    const p = bodyParts[i];
    const m = new THREE.Mesh(p.geo, p.mat);
    m.position.set(p.x, p.y, p.z);
    if (p.rx || p.ry || p.rz) m.rotation.set(p.rx ?? 0, p.ry ?? 0, p.rz ?? 0);
    bakeGroup.add(m);
  }
  bakeGroup.updateMatrixWorld(true);

  const buckets = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const bakePos = new THREE.Vector3();
  const bakeNorm = new THREE.Vector3();
  const normMat = new THREE.Matrix3();
  for (const obj of bakeGroup.children) {
    const m = obj as THREE.Mesh;
    const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
    g.applyMatrix4(m.matrixWorld);
    normMat.getNormalMatrix(m.matrixWorld);
    const nAttr = g.getAttribute('normal');
    if (nAttr) {
      for (let k = 0; k < nAttr.count; k++) {
        bakeNorm.fromBufferAttribute(nAttr, k).applyMatrix3(normMat).normalize();
        nAttr.setXYZ(k, bakeNorm.x, bakeNorm.y, bakeNorm.z);
      }
    }
    const list = buckets.get(m.material as THREE.Material);
    if (list) list.push(g);
    else buckets.set(m.material as THREE.Material, [g]);
  }
  void bakePos;

  interface MergedCarPart {
    geo: THREE.BufferGeometry;
    mat: THREE.Material;
  }
  const mergedBodyParts: MergedCarPart[] = [];
  for (const [mat, list] of buckets.entries()) {
    let totalVerts = 0;
    for (const g of list) totalVerts += g.getAttribute('position').count;
    const positions = new Float32Array(totalVerts * 3);
    const normals = new Float32Array(totalVerts * 3);
    const uvs = new Float32Array(totalVerts * 2);
    let offset = 0;
    for (const g of list) {
      const pAttr = g.getAttribute('position');
      const nAttr = g.getAttribute('normal');
      const uvAttr = g.getAttribute('uv');
      const count = pAttr.count;
      positions.set(pAttr.array as Float32Array, offset * 3);
      normals.set(nAttr.array as Float32Array, offset * 3);
      if (uvAttr) uvs.set(uvAttr.array as Float32Array, offset * 2);
      offset += count;
      g.dispose();
    }
    const mergedGeo = regGeo(new THREE.BufferGeometry());
    mergedGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    mergedGeo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    mergedGeo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    mergedBodyParts.push({ geo: mergedGeo, mat });
  }

  // Dynamic Animated Geometry Templates (Door leaves, Bogie Trucks, Swiveling Trolley Pole)
  const doorLowerGeo = regGeo(new THREE.BoxGeometry(0.64, 0.72, 0.04));
  const doorGlassGeo = regGeo(new THREE.BoxGeometry(0.50, 0.88, 0.02));
  const doorHeaderGeo = regGeo(new THREE.BoxGeometry(0.64, 0.22, 0.04));
  const bogieFrameGeo = regGeo(new THREE.BoxGeometry(2.1, 0.18, 0.14));
  const bogieBolsterGeo = regGeo(new THREE.BoxGeometry(0.42, 0.16, 1.56));
  const wheelGeo = regGeo(new THREE.CylinderGeometry(0.32, 0.32, 0.09, 12));
  wheelGeo.rotateX(Math.PI / 2);
  const flangeGeo = regGeo(new THREE.CylinderGeometry(0.36, 0.36, 0.025, 12));
  flangeGeo.rotateX(Math.PI / 2);
  const axleGeo = regGeo(new THREE.CylinderGeometry(0.055, 0.055, 1.52, 8));
  axleGeo.rotateX(Math.PI / 2);

  // Trolley pole spanning diagonally from turret base (0, 0, 0 at roof y=3.22) up to overhead wire y=5.45 (dy=+2.23)
  const POLE_DX = -3.6;
  const POLE_DY = STREETCAR_WIRE_HEIGHT - 3.22; // 2.23m
  const poleLen = Math.hypot(POLE_DX, POLE_DY);
  const poleGeo = regGeo(new THREE.CylinderGeometry(0.018, 0.032, poleLen, 6));
  poleGeo.rotateZ(Math.atan2(-POLE_DX, POLE_DY));
  const harpGeo = regGeo(new THREE.BoxGeometry(0.10, 0.08, 0.12));
  const trolleyWheelGeo = regGeo(new THREE.CylinderGeometry(0.055, 0.055, 0.04, 10));
  trolleyWheelGeo.rotateX(Math.PI / 2);

  function buildBogieGroup(): THREE.Group {
    const bg = new THREE.Group();
    const bolster = new THREE.Mesh(bogieBolsterGeo, darkIronMat);
    bolster.position.set(0, 0.34, 0);
    bg.add(bolster);
    for (const side of [-1, 1] as const) {
      const frame = new THREE.Mesh(bogieFrameGeo, darkIronMat);
      frame.position.set(0, 0.34, side * 0.84);
      bg.add(frame);
    }
    for (const wx of [-0.82, 0.82]) {
      const axle = new THREE.Mesh(axleGeo, darkIronMat);
      axle.position.set(wx, 0.34, 0);
      bg.add(axle);
      for (const side of [-1, 1] as const) {
        const wheel = new THREE.Mesh(wheelGeo, mats.streetcarRailSteel);
        wheel.position.set(wx, 0.34, side * 0.755);
        const flange = new THREE.Mesh(flangeGeo, mats.streetcarRailSteel);
        flange.position.set(wx, 0.34, side * 0.695);
        bg.add(wheel, flange);
      }
    }
    return bg;
  }

  function instantiateSlot(idx: number): StreetcarPoolSlot {
    const g = new THREE.Group();
    g.name = `streetcar_slot_${idx}`;
    const bodyPivot = new THREE.Group();
    g.add(bodyPivot);

    for (let i = 0; i < mergedBodyParts.length; i++) {
      const m = new THREE.Mesh(mergedBodyParts[i].geo, mergedBodyParts[i].mat);
      if (mergedBodyParts[i].mat === glassMat) {
        m.renderOrder = 3;
      }
      bodyPivot.add(m);
    }

    const destSignMesh = new THREE.Mesh(
      destSignGeo,
      mats.createStreetcarDestSignMaterial('WATERFRONT · PIER 54')
    );
    destSignMesh.position.set(6.925, 2.53, 0);
    bodyPivot.add(destSignMesh);

    const doorPairs: DoorLeafPair[] = [];
    for (const dxDoor of [STREETCAR_DOOR_FRONT_X, STREETCAR_DOOR_CENTER_X]) {
      const buildLeaf = (dir: -1 | 1): THREE.Mesh => {
        const leaf = new THREE.Mesh(doorLowerGeo, purpleMat);
        leaf.position.set(dxDoor + dir * 0.33, 0.86, 1.21);
        const top = new THREE.Mesh(doorHeaderGeo, whiteMat);
        top.position.set(0, 1.32, 0);
        const glass = new THREE.Mesh(doorGlassGeo, glassMat);
        glass.position.set(0, 0.78, 0);
        glass.renderOrder = 3;
        leaf.add(top, glass);
        bodyPivot.add(leaf);
        return leaf;
      };
      doorPairs.push({
        frontLeaf: buildLeaf(1),
        rearLeaf: buildLeaf(-1),
        centerX: dxDoor,
      });
    }

    const polePivot = new THREE.Group();
    polePivot.position.set(-1.6, 3.22, 0);
    const poleRod = new THREE.Mesh(poleGeo, wirePoleMat);
    poleRod.position.set(POLE_DX * 0.5, POLE_DY * 0.5, 0);
    const harp = new THREE.Mesh(harpGeo, brassMat);
    harp.position.set(POLE_DX, POLE_DY - 0.04, 0);
    const tWheel = new THREE.Mesh(trolleyWheelGeo, brassMat);
    tWheel.position.set(POLE_DX, POLE_DY, 0);
    polePivot.add(poleRod, harp, tWheel);
    bodyPivot.add(polePivot);

    const rearBogie = buildBogieGroup();
    const frontBogie = buildBogieGroup();
    g.add(rearBogie, frontBogie);

    g.visible = false;
    rootGroup.add(g);

    return {
      group: g,
      bodyPivot,
      polePivot,
      rearBogie,
      frontBogie,
      doorPairs,
      destSignMesh,
      activeRouteIdx: 0,
      activeCarId: 0,
      lastDoorOpen: 0,
      centerX: 0,
      centerY: 0,
      centerZ: 0,
      fwdX: 0,
      fwdZ: 1,
      sideX: -1,
      sideZ: 0,
      bodyMatrixWorld: new THREE.Matrix4(),
      beamLocalX: 6.98,
      beamLocalY: 1.10,
    };
  }

  const pool: StreetcarPoolSlot[] = [];
  const headlightPool: ConeLightData[] = [];
  const outerAng = 0.28;
  const innerAng = 0.12;
  const cosOuter = Math.cos(outerAng);
  const cosInner = Math.cos(innerAng);
  const sinOuter = Math.sin(outerAng);

  for (let i = 0; i < STREETCAR_POOL_SIZE; i++) {
    pool.push(instantiateSlot(i));
    headlightPool.push({
      id: `streetcar_hl_${i}`,
      origin: new THREE.Vector3(),
      direction: new THREE.Vector3(0, 0, 1),
      cosInner,
      cosOuter,
      sinOuter,
      range: 42,
      color: 0xfff0c4,
      intensity: 2.35,
      isUnderground: false,
    });
  }

  // Precomputed empty state scratches
  const _evalScratch: StreetcarEvalState = {
    routeIdx: 0,
    carId: 0,
    q: 0,
    centerX: 0,
    centerY: 0,
    centerZ: 0,
    fwdX: 0,
    fwdZ: 1,
    sideX: -1,
    sideZ: 0,
    yaw: 0,
    pitchRad: 0,
    rollRad: 0,
    poleYawOffset: 0,
    doorOpen: 0,
    speedMps: 0,
    speedNorm: 0,
    maxCurvature: 0,
    shudderY: 0,
    shudderAlong: 0,
    atStopIdx: -1,
    destLabel: 'WATERFRONT · PIER 54',
    rearBogie: { x: 0, y: 0, z: 0, tx: 0, tz: 0, curvature: 0, segmentIdx: 0 },
    frontBogie: { x: 0, y: 0, z: 0, tx: 0, tz: 0, curvature: 0, segmentIdx: 0 },
  };
  const _sphereScratch = new THREE.Sphere();
  const _forwardVecScratch = new THREE.Vector3();
  const _rightVecScratch = new THREE.Vector3();

  interface CandidateCar {
    route: StreetcarRouteData;
    carId: number;
    distSq: number;
    state: StreetcarEvalState;
  }
  const _candidatePool: StreetcarEvalState[] = [];

  function update(
    elapsed: number,
    playerPos: THREE.Vector3,
    playerYaw: number,
    frustum: THREE.Frustum,
    options?: { hideForHotel?: boolean }
  ): StreetcarAudioStatus {
    for (let i = 0; i < STREETCAR_POOL_SIZE; i++) {
      pool[i].group.visible = false;
    }

    const status: StreetcarAudioStatus = {
      nearestDist: Infinity,
      pan: 0,
      rumbleIntensity: 0,
      clackIntensity: 0,
      curveSqueal: 0,
      curveGrind: 0,
      curvePan: 0,
    };

    if (options?.hideForHotel) {
      return status;
    }

    const playerBx = Math.round(playerPos.x / GRID_STEP);
    const playerBz = Math.round(playerPos.z / GRID_STEP);
    const centerRouteIdx = Math.round(playerBx / STREETCAR_ROUTE_SPACING);

    _forwardVecScratch.set(-Math.sin(playerYaw), 0, -Math.cos(playerYaw)).normalize();
    _rightVecScratch.set(Math.cos(playerYaw), 0, -Math.sin(playerYaw)).normalize();

    const candidates: CandidateCar[] = [];
    let candIdx = 0;

    for (let rk = centerRouteIdx - 2; rk <= centerRouteIdx + 2; rk++) {
      const route = network.getRoute(rk, Math.min(-48, playerBz - 8));
      if (
        playerPos.x < route.minWorldX - 240 ||
        playerPos.x > route.maxWorldX + 240 ||
        playerPos.z > route.maxWorldZ + 220
      ) {
        continue;
      }

      const firstT = route.stops[0]?.arriveT ?? -500;
      const lastT = route.stops[route.stops.length - 1]?.departT ?? 500;
      const minCarId = Math.floor((elapsed + route.phaseOffset - lastT) / STREETCAR_HEADWAY) - 1;
      const maxCarId = Math.ceil((elapsed + route.phaseOffset - firstT) / STREETCAR_HEADWAY) + 1;

      for (let carId = minCarId; carId <= maxCarId; carId++) {
        if (candIdx >= _candidatePool.length) {
          _candidatePool.push({
            routeIdx: 0,
            carId: 0,
            q: 0,
            centerX: 0,
            centerY: 0,
            centerZ: 0,
            fwdX: 0,
            fwdZ: 1,
            sideX: -1,
            sideZ: 0,
            yaw: 0,
            pitchRad: 0,
            rollRad: 0,
            poleYawOffset: 0,
            doorOpen: 0,
            speedMps: 0,
            speedNorm: 0,
            maxCurvature: 0,
            shudderY: 0,
            shudderAlong: 0,
            atStopIdx: -1,
            destLabel: '',
            rearBogie: { x: 0, y: 0, z: 0, tx: 0, tz: 0, curvature: 0, segmentIdx: 0 },
            frontBogie: { x: 0, y: 0, z: 0, tx: 0, tz: 0, curvature: 0, segmentIdx: 0 },
          });
        }
        const st = network.evalStreetcarById(route, carId, elapsed, _candidatePool[candIdx]);
        if (!st) continue;

        const dx = st.centerX - playerPos.x;
        const dy = st.centerY + 1.5 - playerPos.y;
        const dz = st.centerZ - playerPos.z;
        const distSq = dx * dx + dz * dz + dy * dy * 0.4;
        if (distSq > 260 * 260) continue;

        const dist = Math.sqrt(dx * dx + dz * dz + dy * dy);
        if (dist < status.nearestDist) {
          status.nearestDist = dist;
          const invD = Math.max(1e-4, dist);
          status.pan = THREE.MathUtils.clamp(
            (dx * _rightVecScratch.x + dz * _rightVecScratch.z) / invD,
            -1,
            1
          );
          const prox = THREE.MathUtils.clamp(1 - dist / 85, 0, 1);
          const sp = THREE.MathUtils.clamp(st.speedNorm, 0, 1);
          status.rumbleIntensity = prox * prox * (0.28 + 0.72 * sp);
          status.clackIntensity = prox * sp;
        }

        if (st.maxCurvature > 0.005 && st.speedNorm > 0.04) {
          const proxC = THREE.MathUtils.clamp(1 - dist / 95, 0, 1);
          const curv = THREE.MathUtils.clamp(st.maxCurvature * 14.0, 0, 1);
          const spC = THREE.MathUtils.clamp(st.speedNorm * 1.1, 0, 1);
          const sq = proxC * curv * spC * 0.58;
          const gr = proxC * curv * spC * 0.72;
          if (sq > status.curveSqueal) {
            status.curveSqueal = sq;
            status.curveGrind = gr;
            status.curvePan = THREE.MathUtils.clamp(
              (dx * _rightVecScratch.x + dz * _rightVecScratch.z) / Math.max(1, dist),
              -1,
              1
            );
          }
        }

        _sphereScratch.center.set(st.centerX, st.centerY + 1.6, st.centerZ);
        _sphereScratch.radius = 9.5;
        if (distSq > 55 * 55 && !frustum.intersectsSphere(_sphereScratch)) {
          continue;
        }

        candIdx++;
        candidates.push({ route, carId, distSq, state: st });
      }
    }

    candidates.sort((a, b) => a.distSq - b.distSq);
    const activeCount = Math.min(STREETCAR_POOL_SIZE, candidates.length);

    for (let i = 0; i < activeCount; i++) {
      const c = candidates[i];
      const st = c.state;
      const slot = pool[i];

      slot.group.visible = true;
      slot.activeRouteIdx = st.routeIdx;
      slot.activeCarId = st.carId;
      slot.lastDoorOpen = st.doorOpen;
      slot.centerX = st.centerX;
      slot.centerY = st.centerY;
      slot.centerZ = st.centerZ;
      slot.fwdX = st.fwdX;
      slot.fwdZ = st.fwdZ;
      slot.sideX = st.sideX;
      slot.sideZ = st.sideZ;

      slot.bodyPivot.position.set(st.centerX, st.centerY, st.centerZ);
      slot.bodyPivot.rotation.order = 'YXZ';
      slot.bodyPivot.rotation.set(st.rollRad, st.yaw, st.pitchRad);
      slot.polePivot.rotation.y = st.poleYawOffset;

      slot.rearBogie.position.set(st.rearBogie.x, st.rearBogie.y, st.rearBogie.z);
      slot.rearBogie.rotation.y = Math.atan2(-st.rearBogie.tz, st.rearBogie.tx);
      slot.frontBogie.position.set(st.frontBogie.x, st.frontBogie.y, st.frontBogie.z);
      slot.frontBogie.rotation.y = Math.atan2(-st.frontBogie.tz, st.frontBogie.tx);

      // Animate right-side bi-fold door leaves sliding clear to +/- 0.58m outside doorway width
      const slide = st.doorOpen * 0.58;
      for (let d = 0; d < slot.doorPairs.length; d++) {
        const dp = slot.doorPairs[d];
        dp.frontLeaf.position.x = dp.centerX + 0.33 + slide;
        dp.frontLeaf.position.z = 1.21 + st.doorOpen * 0.05;
        dp.rearLeaf.position.x = dp.centerX - 0.33 - slide;
        dp.rearLeaf.position.z = 1.21 + st.doorOpen * 0.05;
      }

      const wantDestMat = mats.createStreetcarDestSignMaterial(st.destLabel);
      if (slot.destSignMesh.material !== wantDestMat) {
        slot.destSignMesh.material = wantDestMat;
      }

      slot.group.updateMatrixWorld(true);
      slot.bodyMatrixWorld.copy(slot.bodyPivot.matrixWorld);
    }

    return status;
  }

  function getHeadlights(out: ConeLightData[]): void {
    out.length = 0;
    for (let i = 0; i < STREETCAR_POOL_SIZE; i++) {
      const slot = pool[i];
      if (!slot.group.visible) continue;
      const m = slot.bodyMatrixWorld.elements;
      const lx = slot.beamLocalX;
      const ly = slot.beamLocalY;
      const hl = headlightPool[i];
      hl.origin.set(
        m[0] * lx + m[4] * ly + m[12],
        m[1] * lx + m[5] * ly + m[13],
        m[2] * lx + m[6] * ly + m[14]
      );
      hl.direction.set(m[0], m[1] - 0.045, m[2]).normalize();
      out.push(hl);
    }
  }

  function getStreetcarStateById(
    routeIdx: number,
    carId: number,
    elapsed: number,
    out?: StreetcarEvalState
  ): StreetcarEvalState | null {
    const route = network.getRoute(routeIdx);
    return network.evalStreetcarById(route, carId, elapsed, out);
  }

  function isOpenDoorAt(relAlong: number, doorOpen: number): number | null {
    if (doorOpen < 0.42) return null;
    if (Math.abs(relAlong - STREETCAR_DOOR_FRONT_X) <= 0.62) return STREETCAR_DOOR_FRONT_X;
    if (Math.abs(relAlong - STREETCAR_DOOR_CENTER_X) <= 0.62) return STREETCAR_DOOR_CENTER_X;
    return null;
  }

  function findBoardableStreetcarNear(
    px: number,
    pz: number,
    footY: number,
    elapsed: number,
    out: StreetcarEvalState = _evalScratch
  ): StreetcarEvalState | null {
    if (footY < -0.45 || footY > 1.25) return null;
    const centerRouteIdx = Math.round(Math.round(px / GRID_STEP) / STREETCAR_ROUTE_SPACING);
    let best: StreetcarEvalState | null = null;
    let bestDistSq = 12.0 * 12.0;

    const requiredMinSz = Math.min(-16, Math.round(pz / GRID_STEP) - 10);
    for (let rk = centerRouteIdx - 1; rk <= centerRouteIdx + 1; rk++) {
      const route = network.getRoute(rk, requiredMinSz);
      for (let s = 0; s < route.stops.length; s++) {
        const stop = route.stops[s];
        const sdx = px - stop.x;
        const sdz = pz - stop.z;
        if (sdx * sdx + sdz * sdz > 12.5 * 12.5) continue;

        const approxCarId = network.getFirstCarIdAtTime(route, elapsed, stop.q);
        for (let cid = approxCarId - 1; cid <= approxCarId + 1; cid++) {
          const candidate = network.evalStreetcarById(route, cid, elapsed);
          if (!candidate || candidate.doorOpen < 0.42) continue;
          const dSq =
            (px - candidate.centerX) ** 2 + (pz - candidate.centerZ) ** 2;
          if (dSq < bestDistSq) {
            bestDistSq = dSq;
            best = network.evalStreetcarById(route, cid, elapsed, out);
          }
        }
      }
    }
    return best;
  }

  function resolveExteriorCollision(
    x: number,
    z: number,
    radius: number,
    footY: number
  ): [number, number] {
    if (footY < -0.4 || footY > 3.4) return [x, z];
    let rx = x;
    let rz = z;
    for (let i = 0; i < STREETCAR_POOL_SIZE; i++) {
      const slot = pool[i];
      if (!slot.group.visible) continue;
      if (footY < slot.centerY - 0.5 || footY > slot.centerY + 3.3) continue;

      const dx = rx - slot.centerX;
      const dz = rz - slot.centerZ;
      if (dx * dx + dz * dz > 9.5 * 9.5) continue;

      const relAlong = dx * slot.fwdX + dz * slot.fwdZ;
      const relLat = dx * slot.sideX + dz * slot.sideZ;

      const halfAlong = STREETCAR_CAR_HALF_LEN + radius;
      const halfLat = STREETCAR_CAR_HALF_WIDTH + radius;

      if (Math.abs(relAlong) < halfAlong && Math.abs(relLat) < halfLat) {
        // Allow stepping cleanly into open right-side doorways (+Z) when stopped with doors open
        const openDoorCenter =
          relLat > 0.35 ? isOpenDoorAt(relAlong, slot.lastDoorOpen) : null;
        if (openDoorCenter !== null && Math.abs(relAlong - openDoorCenter) <= 0.44) {
          continue;
        }
        const penAlong = halfAlong - Math.abs(relAlong);
        const penLat = halfLat - Math.abs(relLat);
        if (penLat <= penAlong) {
          const pushLat = (relLat >= 0 ? 1 : -1) * penLat;
          rx += slot.sideX * pushLat;
          rz += slot.sideZ * pushLat;
        } else {
          const pushAlong = (relAlong >= 0 ? 1 : -1) * penAlong;
          rx += slot.fwdX * pushAlong;
          rz += slot.fwdZ * pushAlong;
        }
      }
    }
    return [rx, rz];
  }

  // Dynamic shadow volume extrusion using scaled UNIT_BOX_OCCLUDER for each visible streetcar body
  const _occScaleMat = new THREE.Matrix4();
  const _occWorldMat = new THREE.Matrix4();

  const appendShadowOccluders: DynamicTrainOccluderAppender = (
    cone,
    extrudeDist,
    bias,
    getBuffer,
    ptr
  ) => {
    for (let i = 0; i < STREETCAR_POOL_SIZE; i++) {
      const slot = pool[i];
      if (!slot.group.visible) continue;
      if (cone.id === headlightPool[i].id) continue;
      if (
        !sphereIntersectsCone(
          slot.centerX,
          slot.centerY + 1.75,
          slot.centerZ,
          8.2,
          cone
        )
      ) {
        continue;
      }
      _occScaleMat.makeScale(13.6, 2.75, 2.50);
      _occScaleMat.setPosition(0, 1.76, 0);
      _occWorldMat.multiplyMatrices(slot.bodyMatrixWorld, _occScaleMat);
      const buf = getBuffer(ptr + UNIT_BOX_OCCLUDER.maxOutputTriangles * 9);
      ptr = extrudePerspectiveIntoBuffer(
        UNIT_BOX_OCCLUDER,
        _occWorldMat,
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
    const maxDistSq = 115 * 115;
    for (let i = 0; i < STREETCAR_POOL_SIZE; i++) {
      const slot = pool[i];
      if (!slot.group.visible) continue;
      const dx = slot.centerX - cameraPos.x;
      const dz = slot.centerZ - cameraPos.z;
      if (dx * dx + dz * dz > maxDistSq) continue;

      _occScaleMat.makeScale(13.6, 2.75, 2.50);
      _occScaleMat.setPosition(0, 1.76, 0);
      _occWorldMat.multiplyMatrices(slot.bodyMatrixWorld, _occScaleMat);
      const buf = getBuffer(ptr + UNIT_BOX_OCCLUDER.maxOutputTriangles * 9);
      ptr = extrudeTemplateIntoBuffer(
        UNIT_BOX_OCCLUDER,
        _occWorldMat,
        lightDir,
        extrudeDist,
        bias,
        buf,
        ptr
      );
    }
    return ptr;
  };

  void STREETCAR_FLOOR_OFFSET_Y;

  return {
    group: rootGroup,
    update,
    getHeadlights,
    getStreetcarStateById,
    findBoardableStreetcarNear,
    isOpenDoorAt,
    resolveExteriorCollision,
    appendShadowOccluders,
    appendDirectionalShadowOccluders,
    dispose: () => {
      sharedGeos.forEach((g) => g.dispose());
      sharedMats.forEach((m) => m.dispose());
    },
  };
}
