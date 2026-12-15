import * as THREE from 'three';
import { ConeLightData, StaticOccluderRecord } from '../../types/world';
import { MaterialLibrary } from '../materials';
import {
  DynamicTrainDirectionalOccluderAppender,
  DynamicTrainOccluderAppender,
  OccluderTemplate,
  UNIT_BOX_OCCLUDER,
  appendBoxToRaw,
  buildOccluderTemplate,
  buildStaticOccluderRecord,
  buildStaticPerspectiveShadowVolumeGeometry,
  createExtrudedPolygonOccluderTemplate,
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
  STREETCAR_POLE_BASE_PITCH,
  STREETCAR_POLE_LEN,
  STREETCAR_ROUTE_SPACING,
  STREETCAR_TURRET_X,
  STREETCAR_TURRET_Y,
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

export interface StreetcarCollisionResult {
  x: number;
  z: number;
  hit: boolean;
  bounced: boolean;
  impulseX: number;
  impulseZ: number;
  bounceSide: -1 | 0 | 1;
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
  getInteriorLights: (out: ConeLightData[]) => void;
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
  resolveExteriorCollision: (
    x: number,
    z: number,
    radius: number,
    footY: number,
    preferSide?: -1 | 1
  ) => StreetcarCollisionResult;
  appendShadowOccluders: DynamicTrainOccluderAppender;
  appendDirectionalShadowOccluders: DynamicTrainDirectionalOccluderAppender;
  dispose: () => void;
}

interface BifoldDoorHalf {
  outerPivot: THREE.Group;
  innerPivot: THREE.Group;
  dir: -1 | 1;
}

interface DoorPairSet {
  frontBifold: BifoldDoorHalf;
  rearBifold: BifoldDoorHalf;
  centerX: number;
}

interface StreetcarPoolSlot {
  group: THREE.Group;
  bodyPivot: THREE.Group;
  polePivot: THREE.Group;
  tensionRope: THREE.Mesh;
  rearBogie: THREE.Group;
  frontBogie: THREE.Group;
  doorPairs: DoorPairSet[];
  destSignMesh: THREE.Mesh;
  activeRouteIdx: number;
  activeCarId: number;
  lastDoorOpen: number;
  speedMps: number;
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
  const amberLampMat = regMat(new THREE.MeshBasicMaterial({ color: 0xffb833 }));
  const tailLightMat = regMat(new THREE.MeshBasicMaterial({ color: 0xff2b20 }));
  const wirePoleMat = mats.streetcarWire;
  const ropeMat = regMat(new THREE.MeshLambertMaterial({ color: 0x9b8668 }));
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

  /**
   * Builds a watertight double-walled curved band centered vertically at `y`, curving around `(x, z)`
   * along radius `rIn..rOut` from `thetaMin` to `thetaMax` (`theta=0` points along +X when `ry=0`).
   */
  const addCurvedArcBand = (
    rIn: number,
    rOut: number,
    h: number,
    thetaMin: number,
    thetaMax: number,
    segs: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.Material,
    ry = 0
  ) => {
    const shape = new THREE.Shape();
    for (let i = 0; i <= segs; i++) {
      const th = thetaMin + (thetaMax - thetaMin) * (i / segs);
      const sx = rOut * Math.cos(th);
      const sy = -rOut * Math.sin(th);
      if (i === 0) shape.moveTo(sx, sy);
      else shape.lineTo(sx, sy);
    }
    for (let i = segs; i >= 0; i--) {
      const th = thetaMin + (thetaMax - thetaMin) * (i / segs);
      shape.lineTo(rIn * Math.cos(th), -rIn * Math.sin(th));
    }
    shape.closePath();

    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: h,
      bevelEnabled: false,
      curveSegments: 1,
    });
    geo.translate(0, 0, -h * 0.5);
    geo.rotateX(-Math.PI / 2);
    bodyParts.push({ geo: regGeo(geo), mat, x, y, z, ry });
  };

  /**
   * Builds a watertight solid semicircular slab centered vertically at `y` extending from `x` toward +X (`ry=0`) or -X (`ry=Math.PI`).
   */
  const addSemiDisc = (
    radius: number,
    h: number,
    segs: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.Material,
    ry = 0
  ) => {
    const shape = new THREE.Shape();
    for (let i = 0; i <= segs; i++) {
      const th = -Math.PI * 0.5 + Math.PI * (i / segs);
      const sx = radius * Math.cos(th);
      const sy = -radius * Math.sin(th);
      if (i === 0) shape.moveTo(sx, sy);
      else shape.lineTo(sx, sy);
    }
    shape.closePath();

    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: h,
      bevelEnabled: false,
      curveSegments: 1,
    });
    geo.translate(0, 0, -h * 0.5);
    geo.rotateX(-Math.PI / 2);
    bodyParts.push({ geo: regGeo(geo), mat, x, y, z, ry });
  };

  // Key 20%-enlarged body dimensions (16.56m long x 3.00m wide x 3.88m tall turret)
  const BODY_HALF_X = 6.78;
  const PROW_OUTER_R = 1.50;
  const PROW_INNER_R = 1.38;

  // -------------------------------------------------------------------------
  // 1. Sealed Floor Deck, Semicircular End Floors & Right-Side Stepwells
  // -------------------------------------------------------------------------
  // Main interior floor (top at y = STREETCAR_FLOOR_OFFSET_Y = 0.64)
  addBodyBox(13.52, 0.09, 2.04, 0, 0.595, -0.40, floorWoodMat);
  // Right-side aisle extensions (+Z) strictly abutting z = +0.62, sealing front-right corner behind front door
  for (const [x0, x1] of [
    [-6.76, STREETCAR_DOOR_CENTER_X - 0.86],
    [STREETCAR_DOOR_CENTER_X + 0.86, STREETCAR_DOOR_FRONT_X - 0.86],
    [STREETCAR_DOOR_FRONT_X + 0.86, 6.76],
  ] as Array<[number, number]>) {
    const len = x1 - x0;
    addBodyBox(len, 0.09, 0.80, (x0 + x1) * 0.5, 0.595, 1.02, floorWoodMat);
  }
  // Semicircular front & rear cabin end floors (overlapping 1cm at x=±6.75, 8mm vertical inset -> 0 coplanars)
  addSemiDisc(1.42, 0.072, 14, 6.75, 0.594, 0, floorWoodMat, 0);
  addSemiDisc(1.42, 0.072, 14, -6.75, 0.594, 0, floorWoodMat, Math.PI);

  // Right-side two-step entry wells at Front Door (+5.52) & Center Door (-0.06)
  for (const dxDoor of [STREETCAR_DOOR_FRONT_X, STREETCAR_DOOR_CENTER_X]) {
    addBodyBox(1.62, 0.07, 0.40, dxDoor, 0.26, 1.24, darkIronMat);
    addBodyBox(1.56, 0.03, 0.07, dxDoor, 0.305, 1.42, brassMat);
    addBodyBox(1.62, 0.07, 0.40, dxDoor, 0.45, 0.84, darkIronMat);
    addBodyBox(1.56, 0.03, 0.07, dxDoor, 0.495, 1.02, brassMat);
  }

  // -------------------------------------------------------------------------
  // 2. Under-Chassis Equipment & Sealed Purple Lower Body / Curved Prows
  // -------------------------------------------------------------------------
  addBodyBox(13.80, 0.16, 1.40, 0, 0.44, 0, darkIronMat);
  // Under-body traction resistor grid housing & twin air-brake reservoirs between bogies
  addBodyBox(3.40, 0.22, 1.68, 0, 0.31, 0, darkIronMat);
  for (const side of [-1, 1] as const) {
    addBodyCyl(0.16, 0.16, 1.80, 10, -2.0, 0.28, side * 0.88, darkIronMat, 0, 0, Math.PI / 2);
  }

  // Left (-Z) uninterrupted lower purple flank (3mm inset in thickness vs curved prow -> 0 coplanars at x=±6.78)
  addBodyBox(13.57, 1.29, 0.114, 0, 1.09, -1.44, purpleMat);
  // Right (+Z) lower purple flanks split cleanly around Front & Center doorways
  for (const [x0, x1] of [
    [-6.785, STREETCAR_DOOR_CENTER_X - 0.835],
    [STREETCAR_DOOR_CENTER_X + 0.835, STREETCAR_DOOR_FRONT_X - 0.835],
    [STREETCAR_DOOR_FRONT_X + 0.835, 6.785],
  ] as Array<[number, number]>) {
    const len = x1 - x0;
    addBodyBox(len, 1.29, 0.114, (x0 + x1) * 0.5, 1.09, 1.44, purpleMat);
  }

  // Watertight double-walled curved Front & Rear Lower Purple Aprons (r = 1.38..1.50, y = 0.44..1.74)
  addCurvedArcBand(PROW_INNER_R, PROW_OUTER_R, 1.30, -Math.PI * 0.5, Math.PI * 0.5, 14, BODY_HALF_X, 1.09, 0, purpleMat, 0);
  addCurvedArcBand(PROW_INNER_R, PROW_OUTER_R, 1.30, -Math.PI * 0.5, Math.PI * 0.5, 14, -BODY_HALF_X, 1.09, 0, purpleMat, Math.PI);

  // Chrome beltline speed-stripe & wraparound white window-sill collars (angle ±0.494*PI prevents x=±6.78 radial coplanars)
  addBodyBox(13.52, 0.06, 0.036, 0, 1.74, -1.515, chromeMat);
  for (const [x0, x1] of [
    [-6.76, STREETCAR_DOOR_CENTER_X - 0.835],
    [STREETCAR_DOOR_CENTER_X + 0.835, STREETCAR_DOOR_FRONT_X - 0.835],
    [STREETCAR_DOOR_FRONT_X + 0.835, 6.76],
  ] as Array<[number, number]>) {
    addBodyBox(x1 - x0, 0.06, 0.036, (x0 + x1) * 0.5, 1.74, 1.515, chromeMat);
  }
  addCurvedArcBand(1.37, 1.525, 0.070, -Math.PI * 0.492, Math.PI * 0.492, 14, BODY_HALF_X, 1.778, 0, whiteMat, 0);
  addCurvedArcBand(1.37, 1.52, 0.066, -Math.PI * 0.492, Math.PI * 0.492, 14, -BODY_HALF_X, 1.776, 0, whiteMat, Math.PI);

  // -------------------------------------------------------------------------
  // 3. Detailed 1930s Art Deco Front Exterior (all flush on R=1.50m nose curve)
  // -------------------------------------------------------------------------
  // Curved wraparound chrome spring bumper, backing brackets & twin overriders
  addCurvedArcBand(1.53, 1.66, 0.16, -0.98, 0.98, 10, BODY_HALF_X, 0.56, 0, chromeMat, 0);
  addCurvedArcBand(1.51, 1.55, 0.12, -0.96, 0.96, 10, BODY_HALF_X, 0.56, 0, darkIronMat, 0);
  for (const side of [-1, 1] as const) {
    const thOv = side * 0.38;
    addBodyBox(
      0.11,
      0.34,
      0.10,
      BODY_HALF_X + 1.63 * Math.cos(thOv),
      0.56,
      1.63 * Math.sin(thOv),
      chromeMat,
      0,
      -thOv,
      0
    );
    // Mounting struts from frame into bumper
    addBodyBox(0.18, 0.08, 0.09, BODY_HALF_X + 1.49, 0.56, side * 0.52, darkIronMat);
  }
  // Under-nose curved lifeguard pilot / cowcatcher guard
  addCurvedArcBand(1.28, 1.41, 0.24, -0.85, 0.85, 8, BODY_HALF_X, 0.34, 0, darkIronMat, 0);

  // Louvered lower front ventilation grille (curved recess + 3 chrome horizontal slats)
  addCurvedArcBand(1.48, 1.53, 0.34, -0.26, 0.26, 6, BODY_HALF_X, 0.88, 0, darkIronMat, 0);
  for (const gy of [0.77, 0.88, 0.99]) {
    addCurvedArcBand(1.52, 1.56, 0.04, -0.24, 0.24, 6, BODY_HALF_X, gy, 0, chromeMat, 0);
  }

  // Deep-bezel Streamliner Cyclops Headlight, warm glowing lens & chrome top visor hood
  addBodyCyl(0.22, 0.26, 0.24, 14, BODY_HALF_X + 1.49, 1.30, 0, chromeMat, 0, 0, Math.PI / 2);
  addBodyCyl(0.19, 0.19, 0.07, 14, BODY_HALF_X + 1.61, 1.30, 0, domeLampMat, 0, 0, Math.PI / 2);
  addBodyBox(0.22, 0.04, 0.46, BODY_HALF_X + 1.57, 1.53, 0, chromeMat);
  // Winged Art Deco brass emblem above headlight (distinct X planes -> 0 coplanars)
  addBodyBox(0.08, 0.10, 0.24, BODY_HALF_X + 1.515, 1.60, 0, brassMat);
  addBodyBox(0.05, 0.04, 0.44, BODY_HALF_X + 1.488, 1.62, 0, chromeMat);

  // Cream-White & Chrome curved Art Deco front V-wings flanking headlight
  for (const side of [-1, 1] as const) {
    addBodyBox(0.28, 0.09, 0.98, 7.94, 1.46, side * 0.68, whiteMat, side * 0.28, side * -0.52, 0);
    addBodyBox(0.24, 0.04, 0.92, 7.97, 1.46, side * 0.68, chromeMat, side * 0.28, side * -0.52, 0);
  }

  // Vertical brass exterior boarding grab rail right beside front right doorway
  addBodyCyl(0.022, 0.022, 1.45, 8, STREETCAR_DOOR_FRONT_X + 0.96, 1.62, 1.54, brassMat);
  for (const gy of [0.95, 2.29]) {
    addBodyBox(0.05, 0.05, 0.12, STREETCAR_DOOR_FRONT_X + 0.96, gy, 1.49, brassMat);
  }

  // -------------------------------------------------------------------------
  // 4. Detailed 1930s Exterior Rear End (all flush on R=1.50m tail curve)
  // -------------------------------------------------------------------------
  // Curved wraparound chrome rear spring bumper, overriders & emergency coupler drawbar
  addCurvedArcBand(1.53, 1.65, 0.15, -0.96, 0.96, 10, -BODY_HALF_X, 0.56, 0, chromeMat, Math.PI);
  addCurvedArcBand(1.51, 1.54, 0.11, -0.94, 0.94, 10, -BODY_HALF_X, 0.56, 0, darkIronMat, Math.PI);
  for (const side of [-1, 1] as const) {
    const thOv = side * 0.38;
    addBodyBox(
      0.11,
      0.32,
      0.10,
      -BODY_HALF_X - 1.62 * Math.cos(thOv),
      0.56,
      side * 1.62 * Math.sin(0.38),
      chromeMat,
      0,
      thOv,
      0
    );
  }
  // Emergency coupler pocket & drawbar tongue
  addBodyBox(0.36, 0.12, 0.24, -BODY_HALF_X - 1.44, 0.36, 0, darkIronMat);
  addBodyBox(0.26, 0.08, 0.12, -BODY_HALF_X - 1.62, 0.36, 0, darkIronMat);

  // Rear 4-slat traction cooling louver grille
  addCurvedArcBand(1.48, 1.53, 0.34, -0.24, 0.24, 6, -BODY_HALF_X, 0.92, 0, darkIronMat, Math.PI);
  for (const gy of [0.81, 0.92, 1.03]) {
    addCurvedArcBand(1.52, 1.56, 0.036, -0.22, 0.22, 6, -BODY_HALF_X, gy, 0, chromeMat, Math.PI);
  }

  // Classic PCC Rear Trolley Rope Retriever Drum + brass spring cap + top rope-guide eyelet
  addBodyCyl(0.16, 0.16, 0.16, 12, -BODY_HALF_X - 1.53, 1.28, 0, darkIronMat, 0, 0, Math.PI / 2);
  addBodyCyl(0.12, 0.12, 0.05, 12, -BODY_HALF_X - 1.615, 1.28, 0, brassMat, 0, 0, Math.PI / 2);
  addBodyCyl(0.032, 0.032, 0.06, 8, -BODY_HALF_X - 1.61, 1.43, 0, brassMat);

  // Flush-mounted twin chrome & ruby tail/brake lamps strictly ON the R=1.50 tail curve (theta = ±28 deg)
  for (const side of [-1, 1] as const) {
    const thTail = side * 0.49;
    const tx = -BODY_HALF_X - 1.51 * Math.cos(thTail);
    const tz = 1.51 * Math.sin(thTail);
    addBodyBox(0.14, 0.20, 0.22, tx, 1.38, tz, chromeMat, 0, thTail, 0);
    addBodyBox(
      0.08,
      0.14,
      0.16,
      -BODY_HALF_X - 1.56 * Math.cos(thTail),
      1.38,
      1.56 * Math.sin(thTail),
      tailLightMat,
      0,
      thTail,
      0
    );
  }
  // Center high-mount stop/brake lamp & Art Deco chrome tail speed-wings (elevated above tail lamp bezel)
  addBodyBox(0.12, 0.13, 0.30, -BODY_HALF_X - 1.50, 1.62, 0, chromeMat);
  addBodyBox(0.08, 0.09, 0.24, -BODY_HALF_X - 1.54, 1.62, 0, tailLightMat);
  addCurvedArcBand(1.48, 1.54, 0.045, -0.58, 0.58, 8, -BODY_HALF_X, 1.54, 0, chromeMat, Math.PI);

  // -------------------------------------------------------------------------
  // 5. Sealed Cream-White Window Piers, Letterboard, Standee Transoms & Curved Glass
  // -------------------------------------------------------------------------
  // Straight Left & Right upper white letterboards (y = 2.82..3.26, 5mm inset from curved brow -> 0 coplanars)
  addBodyBox(13.58, 0.43, 0.115, 0, 3.04, -1.4325, whiteMat);
  addBodyBox(13.58, 0.43, 0.115, 0, 3.04, 1.4325, whiteMat);

  // Watertight Curved Front & Rear Upper White Brows + Chrome Drip-Rail Gutters
  addCurvedArcBand(1.37, 1.495, 0.44, -Math.PI * 0.5, Math.PI * 0.5, 14, BODY_HALF_X, 3.04, 0, whiteMat, 0);
  addCurvedArcBand(1.37, 1.495, 0.44, -Math.PI * 0.5, Math.PI * 0.5, 14, -BODY_HALF_X, 3.04, 0, whiteMat, Math.PI);
  addCurvedArcBand(1.498, 1.535, 0.045, -Math.PI * 0.492, Math.PI * 0.492, 14, BODY_HALF_X, 2.83, 0, chromeMat, 0);
  addCurvedArcBand(1.498, 1.535, 0.045, -Math.PI * 0.492, Math.PI * 0.492, 14, -BODY_HALF_X, 2.83, 0, chromeMat, Math.PI);

  // Twin Front Amber & Rear Red Roof-Corner Clearance Marker Lamps on upper brow (theta = ±38 deg)
  for (const side of [-1, 1] as const) {
    const thM = side * 0.66;
    const fy = 3.16;
    const fx = BODY_HALF_X + 1.49 * Math.cos(thM);
    const fz = 1.49 * Math.sin(thM);
    addBodyBox(0.11, 0.11, 0.16, fx, fy, fz, chromeMat, 0, -thM, 0);
    addBodyBox(0.07, 0.07, 0.11, BODY_HALF_X + 1.53 * Math.cos(thM), fy, 1.53 * Math.sin(thM), amberLampMat, 0, -thM, 0);

    const rxM = -BODY_HALF_X - 1.49 * Math.cos(thM);
    addBodyBox(0.11, 0.11, 0.16, rxM, fy, fz, chromeMat, 0, thM, 0);
    addBodyBox(0.07, 0.07, 0.11, -BODY_HALF_X - 1.53 * Math.cos(thM), fy, 1.53 * Math.sin(thM), tailLightMat, 0, thM, 0);
  }

  // Rear illuminated number/route badge plate above center rear window
  addBodyBox(0.14, 0.28, 0.96, -BODY_HALF_X - 1.47, 3.04, 0, darkIronMat);
  addBodyBox(0.05, 0.21, 0.88, -BODY_HALF_X - 1.525, 3.04, 0, whiteMat);

  // Straight Side Window Piers & Door Jambs
  const pierXs = [-6.58, -4.92, -3.26, -1.60, 0.94, 2.60, 4.26, 6.60];
  for (const px of pierXs) {
    addBodyBox(0.28, 1.12, 0.09, px, 2.28, -1.435, whiteMat);
    const inCenterDoor = px > STREETCAR_DOOR_CENTER_X - 0.92 && px < STREETCAR_DOOR_CENTER_X + 0.92;
    const inFrontDoor = px > STREETCAR_DOOR_FRONT_X - 0.92 && px < STREETCAR_DOOR_FRONT_X + 0.92;
    if (!inCenterDoor && !inFrontDoor) {
      addBodyBox(0.28, 1.12, 0.09, px, 2.28, 1.435, whiteMat);
    }
  }
  for (const dxDoor of [STREETCAR_DOOR_FRONT_X, STREETCAR_DOOR_CENTER_X]) {
    for (const sgn of [-1, 1] as const) {
      addBodyBox(0.10, 2.40, 0.15, dxDoor + sgn * 0.86, 1.635, 1.435, whiteMat);
    }
  }

  // Horizontal PCC Standee Window Transom Bars (side + front/rear curves)
  addBodyBox(13.34, 0.044, 0.044, 0, 2.54, -1.435, whiteMat);
  for (const [x0, x1] of [
    [-6.67, -0.90],
    [0.84, 4.64],
    [6.41, 6.75],
  ] as Array<[number, number]>) {
    addBodyBox(x1 - x0, 0.044, 0.044, (x0 + x1) * 0.5, 2.54, 1.435, whiteMat);
  }
  addCurvedArcBand(1.41, 1.46, 0.05, -Math.PI * 0.5, Math.PI * 0.5, 14, BODY_HALF_X, 2.54, 0, whiteMat, 0);
  addCurvedArcBand(1.41, 1.46, 0.05, -Math.PI * 0.5, Math.PI * 0.5, 14, -BODY_HALF_X, 2.54, 0, whiteMat, Math.PI);

  // Side 80%-Transparent Glass Panes (covering full left side + ALL 3 right side bays including front-right bay!)
  const leftWindowGeo = regGeo(new THREE.BoxGeometry(13.32, 1.06, 0.02));
  bodyParts.push({ geo: leftWindowGeo, mat: glassMat, x: 0, y: 2.28, z: -1.435 });
  for (const [x0, x1] of [
    [-6.66, -0.90],
    [0.84, 4.64],
    [6.41, 6.76],
  ] as Array<[number, number]>) {
    addBodyBox(x1 - x0, 1.06, 0.02, (x0 + x1) * 0.5, 2.28, 1.435, glassMat);
  }

  // Watertight Curved Front Windshield & Quarter Windows + Pillars strictly on R=1.435m curve
  addCurvedArcBand(1.425, 1.445, 1.12, -Math.PI * 0.5, Math.PI * 0.5, 14, BODY_HALF_X, 2.28, 0, glassMat, 0);
  addBodyBox(0.08, 1.08, 0.14, BODY_HALF_X + 1.435, 2.295, 0, whiteMat); // Center windshield mullion
  for (const side of [-1, 1] as const) {
    for (const [angDeg, wPost] of [
      [44, 0.14],
      [82, 0.13],
    ] as Array<[number, number]>) {
      const thP = side * ((angDeg * Math.PI) / 180);
      addBodyBox(
        0.08,
        1.08,
        wPost,
        BODY_HALF_X + 1.435 * Math.cos(thP),
        2.295,
        1.435 * Math.sin(thP),
        whiteMat,
        0,
        -thP,
        0
      );
    }
    // Chrome windshield wipers anchored at lower sill (theta = ±16 deg)
    const thW = side * 0.28;
    addBodyBox(
      0.03,
      0.66,
      0.03,
      BODY_HALF_X + 1.465 * Math.cos(thW),
      2.13,
      1.465 * Math.sin(thW),
      chromeMat,
      0.16,
      -thW,
      0
    );
  }
  // Operator exterior side mirror & stalk outside left A-pillar
  addBodyBox(0.035, 0.035, 0.22, BODY_HALF_X + 0.98, 2.38, -1.52, chromeMat);
  addBodyBox(0.10, 0.24, 0.06, BODY_HALF_X + 0.98, 2.40, -1.62, chromeMat, 0, -0.35, 0);

  // Watertight Curved Rear Wraparound Windows + 4 Radially Oriented Mullions strictly on R=1.435m curve
  addCurvedArcBand(1.425, 1.445, 1.12, -Math.PI * 0.5, Math.PI * 0.5, 14, -BODY_HALF_X, 2.28, 0, glassMat, Math.PI);
  for (const side of [-1, 1] as const) {
    for (const angDeg of [28, 78]) {
      const thR = side * ((angDeg * Math.PI) / 180);
      addBodyBox(
        0.08,
        1.08,
        0.14,
        -BODY_HALF_X - 1.435 * Math.cos(thR),
        2.295,
        1.435 * Math.sin(thR),
        whiteMat,
        0,
        thR,
        0
      );
    }
  }

  // Protruding Illuminated Front Destination Roller Sign Box housing + visor + backlit plane
  addBodyBox(0.20, 0.38, 1.42, BODY_HALF_X + 1.50, 3.04, 0, darkIronMat);
  addBodyBox(0.26, 0.04, 1.48, BODY_HALF_X + 1.53, 3.25, 0, whiteMat);
  const destSignGeo = regGeo(new THREE.PlaneGeometry(1.34, 0.32));
  destSignGeo.rotateY(Math.PI / 2);

  // -------------------------------------------------------------------------
  // 6. Scaled Multi-Tier Rounded White Roof + Central Purple Monitor Shroud
  // -------------------------------------------------------------------------
  addBodyBox(13.56, 0.21, 2.88, 0, 3.365, 0, whiteMat);
  addSemiDisc(1.44, 0.198, 14, BODY_HALF_X - 0.02, 3.365, 0, whiteMat, 0);
  addSemiDisc(1.44, 0.198, 14, -(BODY_HALF_X - 0.02), 3.365, 0, whiteMat, Math.PI);

  addBodyBox(12.88, 0.17, 2.24, 0, 3.545, 0, whiteMat);
  addSemiDisc(1.12, 0.158, 14, 6.42, 3.545, 0, whiteMat, 0);
  addSemiDisc(1.12, 0.158, 14, -6.42, 3.545, 0, whiteMat, Math.PI);

  // Royal Purple center roof rib & monitor louver cowl (rounded caps at both ends)
  addBodyBox(11.50, 0.18, 1.50, -0.24, 3.70, 0, purpleMat);
  addSemiDisc(0.75, 0.168, 10, 5.49, 3.70, 0, purpleMat, 0);
  addSemiDisc(0.75, 0.168, 10, -5.97, 3.70, 0, purpleMat, Math.PI);
  addBodyBox(2.20, 0.12, 0.86, STREETCAR_TURRET_X, 3.83, 0, darkIronMat); // Trolley base mount pad

  // -------------------------------------------------------------------------
  // 7. Scaled Walkable 1930s Interior (Purple-White Seats, Soffit, Lamps, Rear Bench, Cab)
  // -------------------------------------------------------------------------
  addBodyBox(13.0, 0.06, 2.04, 0, 3.24, 0, whiteMat); // Main ceiling soffit
  addSemiDisc(1.02, 0.05, 12, 6.48, 3.24, 0, whiteMat, 0);
  addSemiDisc(1.02, 0.05, 12, -6.48, 3.24, 0, whiteMat, Math.PI);
  for (const lx of [-5.40, -2.73, STREETCAR_DOOR_CENTER_X, 2.73, STREETCAR_DOOR_FRONT_X]) {
    addBodyCyl(0.19, 0.21, 0.07, 10, lx, 3.18, 0, domeLampMat);
  }
  // 8 rows of plush purple seats with cream-white grab tops along both walls (aisle clear [-0.78..+0.78])
  const seatXs = [-5.5, -4.1, -2.7, -1.45, 1.35, 2.75, 4.15];
  for (const sx of seatXs) {
    for (const side of [-1, 1] as const) {
      addBodyBox(0.66, 0.42, 0.56, sx, 0.84, side * 1.08, purpleMat);
      addBodyBox(0.14, 0.56, 0.54, sx - 0.28, 1.32, side * 1.08, purpleMat);
      addBodyBox(0.12, 0.08, 0.56, sx - 0.28, 1.63, side * 1.08, whiteMat);
    }
  }
  // Rear curved wraparound lounge bench inside tail window (x = -7.0..-7.6)
  addCurvedArcBand(0.76, 1.28, 0.42, -0.92, 0.92, 10, -BODY_HALF_X, 0.84, 0, purpleMat, Math.PI);
  addCurvedArcBand(1.16, 1.29, 0.54, -0.90, 0.90, 10, -BODY_HALF_X, 1.31, 0, purpleMat, Math.PI);
  addCurvedArcBand(1.15, 1.30, 0.08, -0.91, 0.91, 10, -BODY_HALF_X, 1.61, 0, whiteMat, Math.PI);

  // Chrome vertical aisle stanchions
  for (const stx of [-4.7, -1.85, 1.05, 4.45]) {
    for (const side of [-1, 1] as const) {
      addBodyCyl(0.03, 0.03, 2.64, 6, stx, 1.93, side * 0.80, chromeMat);
    }
  }
  // Front operator cab control pedestal, modesty partition & brass farebox inside curved windshield
  addBodyBox(0.50, 1.04, 0.68, 6.92, 1.15, -0.54, darkIronMat);
  addBodyCyl(0.07, 0.07, 0.16, 8, 6.88, 1.74, -0.62, brassMat); // Brass controller knob
  addBodyBox(0.06, 1.02, 0.72, 6.48, 1.14, -0.56, purpleMat); // Operator modesty shield
  addBodyCyl(0.13, 0.16, 1.00, 8, 6.44, 1.13, 0.58, darkIronMat); // Farebox stand
  addBodyBox(0.28, 0.30, 0.26, 6.44, 1.70, 0.58, chromeMat);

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

  // Dynamic Animated Geometry Templates (Articulated bifold doors, scaled Bogie Trucks, Swiveling Trolley Pole)
  const DOOR_PANEL_W = 0.404;
  const DOOR_THICK = 0.036;
  const DOOR_FOLD_MAX_RAD = 1.36;
  const doorLowerGeo = regGeo(new THREE.BoxGeometry(DOOR_PANEL_W, 1.29, DOOR_THICK)); // y = 0.45..1.74
  const doorHeaderGeo = regGeo(new THREE.BoxGeometry(DOOR_PANEL_W, 0.27, DOOR_THICK)); // y = 2.54..2.81
  const doorStileGeo = regGeo(new THREE.BoxGeometry(0.062, 0.80, DOOR_THICK)); // y = 1.74..2.54
  const doorGlassGeo = regGeo(new THREE.BoxGeometry(0.28, 0.80, 0.018)); // y = 1.74..2.54
  const doorBeltTrimGeo = regGeo(new THREE.BoxGeometry(0.39, 0.048, 0.01));
  const doorHingePinGeo = regGeo(new THREE.CylinderGeometry(0.016, 0.016, 2.34, 6));
  const doorAstragalGeo = regGeo(new THREE.BoxGeometry(0.028, 2.36, 0.046));
  const bogieFrameGeo = regGeo(new THREE.BoxGeometry(2.52, 0.21, 0.16));
  const bogieBolsterGeo = regGeo(new THREE.BoxGeometry(0.50, 0.19, 1.76));
  // Standard-gauge 1.435m wheelsets with larger 0.36m radius wheels
  const wheelGeo = regGeo(new THREE.CylinderGeometry(0.36, 0.36, 0.10, 12));
  wheelGeo.rotateX(Math.PI / 2);
  const flangeGeo = regGeo(new THREE.CylinderGeometry(0.405, 0.405, 0.028, 12));
  flangeGeo.rotateX(Math.PI / 2);
  const axleGeo = regGeo(new THREE.CylinderGeometry(0.065, 0.065, 1.80, 8));
  axleGeo.rotateX(Math.PI / 2);

  // 2-DOF articulated trolley pole spanning from turret (STREETCAR_TURRET_X, 3.88) beyond rear of car to overhead wire
  const poleGeo = regGeo(new THREE.CylinderGeometry(0.02, 0.036, STREETCAR_POLE_LEN, 6));
  poleGeo.rotateZ(Math.PI / 2);
  const harpGeo = regGeo(new THREE.BoxGeometry(0.12, 0.09, 0.14));
  const trolleyWheelGeo = regGeo(new THREE.CylinderGeometry(0.062, 0.062, 0.045, 10));
  trolleyWheelGeo.rotateX(Math.PI / 2);
  const poleBaseTurretGeo = regGeo(new THREE.CylinderGeometry(0.13, 0.16, 0.12, 8));
  const ropeEyeGeo = regGeo(new THREE.CylinderGeometry(0.024, 0.024, 0.04, 6));
  const tensionRopeGeo = regGeo(new THREE.CylinderGeometry(0.013, 0.013, 1.0, 6));
  const ROPE_SPOOL_X = -BODY_HALF_X - 1.61; // -8.39
  const ROPE_SPOOL_Y = 1.44;
  const ROPE_SPOOL_Z = 0;
  const ROPE_POLE_OFFSET_X = -(STREETCAR_POLE_LEN - 0.14);
  const ROPE_POLE_OFFSET_Y = -0.06;

  function buildBogieGroup(): THREE.Group {
    const bg = new THREE.Group();
    const bolster = new THREE.Mesh(bogieBolsterGeo, darkIronMat);
    bolster.position.set(0, 0.37, 0);
    bg.add(bolster);
    for (const side of [-1, 1] as const) {
      const frame = new THREE.Mesh(bogieFrameGeo, darkIronMat);
      frame.position.set(0, 0.37, side * 0.94);
      bg.add(frame);
    }
    for (const wx of [-0.98, 0.98]) {
      const axle = new THREE.Mesh(axleGeo, darkIronMat);
      axle.position.set(wx, 0.37, 0);
      bg.add(axle);
      for (const side of [-1, 1] as const) {
        const wheel = new THREE.Mesh(wheelGeo, mats.streetcarRailSteel);
        wheel.position.set(wx, 0.37, side * 0.755);
        const flange = new THREE.Mesh(flangeGeo, mats.streetcarRailSteel);
        flange.position.set(wx, 0.37, side * 0.692);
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
    destSignMesh.position.set(BODY_HALF_X + 1.608, 3.04, 0);
    bodyPivot.add(destSignMesh);

    const buildBifoldPanel = (dir: -1 | 1, addAstragal: boolean): THREE.Group => {
      const panel = new THREE.Group();
      const cx = -dir * DOOR_PANEL_W * 0.5;
      const cz = DOOR_THICK * 0.5;

      const lower = new THREE.Mesh(doorLowerGeo, purpleMat);
      lower.position.set(cx, 1.095, cz);
      const header = new THREE.Mesh(doorHeaderGeo, whiteMat);
      header.position.set(cx, 2.675, cz);
      const leftStile = new THREE.Mesh(doorStileGeo, whiteMat);
      leftStile.position.set(cx - 0.171, 2.14, cz);
      const rightStile = new THREE.Mesh(doorStileGeo, whiteMat);
      rightStile.position.set(cx + 0.171, 2.14, cz);
      const glass = new THREE.Mesh(doorGlassGeo, glassMat);
      glass.position.set(cx, 2.14, cz);
      glass.renderOrder = 3;
      const beltTrim = new THREE.Mesh(doorBeltTrimGeo, chromeMat);
      beltTrim.position.set(cx, 1.74, DOOR_THICK + 0.005);

      panel.add(lower, header, leftStile, rightStile, glass, beltTrim);
      if (addAstragal) {
        const astragal = new THREE.Mesh(doorAstragalGeo, darkIronMat);
        astragal.position.set(-dir * DOOR_PANEL_W, 1.63, cz);
        panel.add(astragal);
      }
      return panel;
    };

    const doorPairs: DoorPairSet[] = [];
    for (const dxDoor of [STREETCAR_DOOR_FRONT_X, STREETCAR_DOOR_CENTER_X]) {
      const doorTag = dxDoor > 0 ? 'front' : 'center';
      const buildBifoldHalf = (dir: -1 | 1): BifoldDoorHalf => {
        const outerPivot = new THREE.Group();
        outerPivot.name = `streetcar_door_${doorTag}_${dir > 0 ? 'fwd' : 'aft'}`;
        outerPivot.position.set(dxDoor + dir * (DOOR_PANEL_W * 2), 0, 1.442);

        const jambPin = new THREE.Mesh(doorHingePinGeo, darkIronMat);
        jambPin.position.set(0, 1.63, 0.016);
        outerPivot.add(jambPin, buildBifoldPanel(dir, false));

        const innerPivot = new THREE.Group();
        innerPivot.name = `${outerPivot.name}_inner`;
        innerPivot.position.set(-dir * DOOR_PANEL_W, 0, 0);

        const midPin = new THREE.Mesh(doorHingePinGeo, darkIronMat);
        midPin.position.set(0, 1.63, 0.016);
        innerPivot.add(midPin, buildBifoldPanel(dir, dir === 1));

        outerPivot.add(innerPivot);
        bodyPivot.add(outerPivot);
        return { outerPivot, innerPivot, dir };
      };
      doorPairs.push({
        frontBifold: buildBifoldHalf(1),
        rearBifold: buildBifoldHalf(-1),
        centerX: dxDoor,
      });
    }

    const polePivot = new THREE.Group();
    polePivot.name = 'streetcar_trolley_pole';
    polePivot.position.set(STREETCAR_TURRET_X, STREETCAR_TURRET_Y, 0);
    polePivot.rotation.order = 'YZX';
    const poleRod = new THREE.Mesh(poleGeo, wirePoleMat);
    poleRod.position.set(-STREETCAR_POLE_LEN * 0.5, 0, 0);
    const harp = new THREE.Mesh(harpGeo, brassMat);
    harp.position.set(-STREETCAR_POLE_LEN + 0.06, -0.02, 0);
    const tWheel = new THREE.Mesh(trolleyWheelGeo, brassMat);
    tWheel.name = 'streetcar_trolley_wheel';
    tWheel.position.set(-STREETCAR_POLE_LEN, 0, 0);
    const turretCap = new THREE.Mesh(poleBaseTurretGeo, darkIronMat);
    turretCap.position.set(0, 0.02, 0);
    const ropeEye = new THREE.Mesh(ropeEyeGeo, brassMat);
    ropeEye.name = 'streetcar_pole_rope_eye';
    ropeEye.position.set(ROPE_POLE_OFFSET_X, ROPE_POLE_OFFSET_Y, 0);
    polePivot.add(poleRod, harp, tWheel, turretCap, ropeEye);
    bodyPivot.add(polePivot);

    const tensionRope = new THREE.Mesh(tensionRopeGeo, ropeMat);
    tensionRope.name = 'streetcar_trolley_rope';
    bodyPivot.add(tensionRope);

    const rearBogie = buildBogieGroup();
    const frontBogie = buildBogieGroup();
    g.add(rearBogie, frontBogie);

    g.visible = false;
    rootGroup.add(g);

    return {
      group: g,
      bodyPivot,
      polePivot,
      tensionRope,
      rearBogie,
      frontBogie,
      doorPairs,
      destSignMesh,
      activeRouteIdx: 0,
      activeCarId: 0,
      lastDoorOpen: 0,
      speedMps: 0,
      centerX: 0,
      centerY: 0,
      centerZ: 0,
      fwdX: 0,
      fwdZ: 1,
      sideX: -1,
      sideZ: 0,
      bodyMatrixWorld: new THREE.Matrix4(),
      beamLocalX: BODY_HALF_X + 1.66,
      beamLocalY: 1.30,
    };
  }

  const pool: StreetcarPoolSlot[] = [];
  const headlightPool: ConeLightData[] = [];
  const interiorRearLightPool: ConeLightData[] = [];
  const interiorFrontLightPool: ConeLightData[] = [];
  const outerAng = 0.28;
  const innerAng = 0.12;
  const cosOuter = Math.cos(outerAng);
  const cosInner = Math.cos(innerAng);
  const sinOuter = Math.sin(outerAng);

  // Two dim incandescent ceiling lights (center/rear door + front ceiling) with pre-baked rigid local shell shadows
  const REAR_INT_LIGHT_LOCAL = new THREE.Vector3(STREETCAR_DOOR_CENTER_X, 2.98, 0);
  const FRONT_INT_LIGHT_LOCAL = new THREE.Vector3(STREETCAR_DOOR_FRONT_X, 2.98, 0);
  const INT_LIGHT_INNER_ANG = 1.38;
  const INT_LIGHT_OUTER_ANG = 1.72;
  const INT_LIGHT_COS_INNER = Math.cos(INT_LIGHT_INNER_ANG);
  const INT_LIGHT_COS_OUTER = Math.cos(INT_LIGHT_OUTER_ANG);
  const INT_LIGHT_SIN_OUTER = Math.sin(INT_LIGHT_OUTER_ANG);
  const INT_LIGHT_RANGE = 14.5;
  const INT_LIGHT_COLOR = 0xffdf9e;
  const INT_LIGHT_INTENSITY = 0.126;

  const shellOccluders: StaticOccluderRecord[] = [];
  const _occQuat = new THREE.Quaternion();
  const _occScale = new THREE.Vector3();
  const _occPos = new THREE.Vector3();
  const _occUp = new THREE.Vector3(0, 1, 0);
  const pushLocalBoxOcc = (
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    ry = 0
  ) => {
    const matrix = new THREE.Matrix4();
    _occPos.set(x, y, z);
    _occQuat.setFromAxisAngle(_occUp, ry);
    _occScale.set(w, h, d);
    matrix.compose(_occPos, _occQuat, _occScale);
    shellOccluders.push(buildStaticOccluderRecord({ template: UNIT_BOX_OCCLUDER, matrix }));
  };

  // Watertight roof stadium slab (y = 3.24..3.52)
  const roofContour: Array<{ x: number; y: number }> = [];
  for (let i = 0; i <= 10; i++) {
    const th = -Math.PI * 0.5 + (Math.PI * i) / 10;
    roofContour.push({ x: BODY_HALF_X + 1.48 * Math.cos(th), y: 1.48 * Math.sin(th) });
  }
  for (let i = 0; i <= 10; i++) {
    const th = Math.PI * 0.5 + (Math.PI * i) / 10;
    roofContour.push({ x: -BODY_HALF_X + 1.48 * Math.cos(th), y: 1.48 * Math.sin(th) });
  }
  shellOccluders.push(
    buildStaticOccluderRecord({
      template: createExtrudedPolygonOccluderTemplate(roofContour, 3.24, 3.52),
      matrix: new THREE.Matrix4(),
    })
  );

  // Main interior floor + 3 right bays outside doorways + semicircular end floors + doorway stepwell treads/risers
  pushLocalBoxOcc(13.58, 0.20, 2.04, 0, 0.54, -0.40);
  for (const [x0, x1] of [
    [-6.79, STREETCAR_DOOR_CENTER_X - 0.81],
    [STREETCAR_DOOR_CENTER_X + 0.81, STREETCAR_DOOR_FRONT_X - 0.81],
    [STREETCAR_DOOR_FRONT_X + 0.81, 6.79],
  ] as Array<[number, number]>) {
    pushLocalBoxOcc(x1 - x0, 0.20, 0.82, (x0 + x1) * 0.5, 0.54, 1.02);
  }
  const frontFloorSemi: Array<{ x: number; y: number }> = [];
  const rearFloorSemi: Array<{ x: number; y: number }> = [];
  for (let i = 0; i <= 10; i++) {
    const th = -Math.PI * 0.5 + (Math.PI * i) / 10;
    frontFloorSemi.push({ x: 6.75 + 1.48 * Math.cos(th), y: 1.48 * Math.sin(th) });
    rearFloorSemi.push({ x: -6.75 - 1.48 * Math.cos(th), y: 1.48 * Math.sin(th) });
  }
  shellOccluders.push(
    buildStaticOccluderRecord({
      template: createExtrudedPolygonOccluderTemplate(frontFloorSemi, 0.44, 0.64),
      matrix: new THREE.Matrix4(),
    }),
    buildStaticOccluderRecord({
      template: createExtrudedPolygonOccluderTemplate(rearFloorSemi, 0.44, 0.64),
      matrix: new THREE.Matrix4(),
    })
  );
  for (const dxDoor of [STREETCAR_DOOR_FRONT_X, STREETCAR_DOOR_CENTER_X]) {
    pushLocalBoxOcc(1.62, 0.07, 0.40, dxDoor, 0.26, 1.24);
    pushLocalBoxOcc(1.62, 0.07, 0.40, dxDoor, 0.45, 0.84);
    pushLocalBoxOcc(1.62, 0.24, 0.06, dxDoor, 0.50, 0.63);
    pushLocalBoxOcc(1.62, 0.24, 0.06, dxDoor, 0.35, 1.04);
  }

  // Straight & curved upper letterboard / brow (y = 2.82..3.26)
  pushLocalBoxOcc(13.60, 0.44, 0.12, 0, 3.04, -1.44);
  pushLocalBoxOcc(13.60, 0.44, 0.12, 0, 3.04, 1.44);
  const prowSegDegs = [-81, -63, -45, -27, -9, 9, 27, 45, 63, 81];
  for (let k = 0; k < prowSegDegs.length; k++) {
    const th = (prowSegDegs[k] * Math.PI) / 180;
    const cosT = Math.cos(th);
    const sinT = Math.sin(th);
    pushLocalBoxOcc(0.14, 0.44, 0.54, BODY_HALF_X + 1.44 * cosT, 3.04, 1.44 * sinT, -th);
    pushLocalBoxOcc(0.14, 0.44, 0.54, -BODY_HALF_X - 1.44 * cosT, 3.04, 1.44 * sinT, th);
    // Curved lower purple apron (y = 0.44..1.74)
    pushLocalBoxOcc(0.14, 1.30, 0.54, BODY_HALF_X + 1.44 * cosT, 1.09, 1.44 * sinT, -th);
    pushLocalBoxOcc(0.14, 1.30, 0.54, -BODY_HALF_X - 1.44 * cosT, 1.09, 1.44 * sinT, th);
  }

  // Straight lower purple flanks (left uninterrupted, right split cleanly around open doorways)
  pushLocalBoxOcc(13.60, 1.30, 0.12, 0, 1.09, -1.44);
  for (const [x0, x1] of [
    [-6.80, STREETCAR_DOOR_CENTER_X - 0.81],
    [STREETCAR_DOOR_CENTER_X + 0.81, STREETCAR_DOOR_FRONT_X - 0.81],
    [STREETCAR_DOOR_FRONT_X + 0.81, 6.80],
  ] as Array<[number, number]>) {
    pushLocalBoxOcc(x1 - x0, 1.30, 0.12, (x0 + x1) * 0.5, 1.09, 1.44);
  }

  // Window piers, right-side door jambs & curved front/rear window mullions (open windows & doorways left unoccluded)
  for (const px of [-6.58, -4.92, -3.26, -1.60, 0.94, 2.60, 4.26, 6.60]) {
    pushLocalBoxOcc(0.28, 1.12, 0.10, px, 2.28, -1.435);
    const inCenterDoor = px > STREETCAR_DOOR_CENTER_X - 0.92 && px < STREETCAR_DOOR_CENTER_X + 0.92;
    const inFrontDoor = px > STREETCAR_DOOR_FRONT_X - 0.92 && px < STREETCAR_DOOR_FRONT_X + 0.92;
    if (!inCenterDoor && !inFrontDoor) {
      pushLocalBoxOcc(0.28, 1.12, 0.10, px, 2.28, 1.435);
    }
  }
  for (const dxDoor of [STREETCAR_DOOR_FRONT_X, STREETCAR_DOOR_CENTER_X]) {
    for (const sgn of [-1, 1] as const) {
      pushLocalBoxOcc(0.10, 2.38, 0.15, dxDoor + sgn * 0.86, 1.635, 1.435);
    }
  }
  pushLocalBoxOcc(0.10, 1.12, 0.14, BODY_HALF_X + 1.435, 2.28, 0);
  for (const side of [-1, 1] as const) {
    for (const [angDeg, wPost] of [
      [44, 0.14],
      [82, 0.13],
    ] as Array<[number, number]>) {
      const thP = side * ((angDeg * Math.PI) / 180);
      pushLocalBoxOcc(
        0.10,
        1.12,
        wPost,
        BODY_HALF_X + 1.435 * Math.cos(thP),
        2.28,
        1.435 * Math.sin(thP),
        -thP
      );
    }
    for (const angDeg of [28, 78]) {
      const thR = side * ((angDeg * Math.PI) / 180);
      pushLocalBoxOcc(
        0.10,
        1.12,
        0.14,
        -BODY_HALF_X - 1.435 * Math.cos(thR),
        2.28,
        1.435 * Math.sin(thR),
        thR
      );
    }
  }

  const bakeDummyDir = new THREE.Vector3(0, -1, 0);
  const rearInteriorShadowGeo = regGeo(
    buildStaticPerspectiveShadowVolumeGeometry(
      shellOccluders,
      {
        id: 'streetcar_bake_rear',
        origin: REAR_INT_LIGHT_LOCAL,
        direction: bakeDummyDir,
        cosInner: INT_LIGHT_COS_INNER,
        cosOuter: INT_LIGHT_COS_OUTER,
        sinOuter: INT_LIGHT_SIN_OUTER,
        range: INT_LIGHT_RANGE,
        color: INT_LIGHT_COLOR,
        intensity: INT_LIGHT_INTENSITY,
        isUnderground: false,
      },
      18.0,
      -1,
      -1,
      0.025
    )
  );
  const frontInteriorShadowGeo = regGeo(
    buildStaticPerspectiveShadowVolumeGeometry(
      shellOccluders,
      {
        id: 'streetcar_bake_front',
        origin: FRONT_INT_LIGHT_LOCAL,
        direction: bakeDummyDir,
        cosInner: INT_LIGHT_COS_INNER,
        cosOuter: INT_LIGHT_COS_OUTER,
        sinOuter: INT_LIGHT_SIN_OUTER,
        range: INT_LIGHT_RANGE,
        color: INT_LIGHT_COLOR,
        intensity: INT_LIGHT_INTENSITY,
        isUnderground: false,
      },
      18.0,
      -1,
      -1,
      0.025
    )
  );

  // Dynamic bifold panel occluders (lower panel + header + left/right stiles, leaving the 0.28m window glass open)
  const createBifoldDoorPanelOccluder = (dir: -1 | 1): OccluderTemplate => {
    const pos: number[] = [];
    const idx: number[] = [];
    const cx = -dir * DOOR_PANEL_W * 0.5;
    const cz = DOOR_THICK * 0.5;
    appendBoxToRaw(pos, idx, DOOR_PANEL_W + 0.004, 1.29, DOOR_THICK, cx, 1.095, cz);
    appendBoxToRaw(pos, idx, DOOR_PANEL_W + 0.004, 0.27, DOOR_THICK, cx, 2.675, cz);
    appendBoxToRaw(pos, idx, 0.064, 0.804, DOOR_THICK, cx - 0.171, 2.14, cz);
    appendBoxToRaw(pos, idx, 0.064, 0.804, DOOR_THICK, cx + 0.171, 2.14, cz);
    return buildOccluderTemplate(pos, idx);
  };
  const doorPanelOccFwd = createBifoldDoorPanelOccluder(1);
  const doorPanelOccAft = createBifoldDoorPanelOccluder(-1);

  for (let i = 0; i < STREETCAR_POOL_SIZE; i++) {
    const slot = instantiateSlot(i);
    pool.push(slot);
    headlightPool.push({
      id: `streetcar_hl_${i}`,
      origin: new THREE.Vector3(),
      direction: new THREE.Vector3(0, 0, 1),
      cosInner,
      cosOuter,
      sinOuter,
      range: 46,
      color: 0xfff0c4,
      intensity: 2.45,
      isUnderground: false,
    });
    interiorRearLightPool.push({
      id: `streetcar_int_rear_${i}`,
      origin: new THREE.Vector3(),
      direction: new THREE.Vector3(0, -1, 0),
      cosInner: INT_LIGHT_COS_INNER,
      cosOuter: INT_LIGHT_COS_OUTER,
      sinOuter: INT_LIGHT_SIN_OUTER,
      range: INT_LIGHT_RANGE,
      color: INT_LIGHT_COLOR,
      intensity: INT_LIGHT_INTENSITY,
      isUnderground: false,
      includeDynamicStreetcarDoors: true,
      staticShadowGeometry: rearInteriorShadowGeo,
      staticShadowMatrix: slot.bodyMatrixWorld,
    });
    interiorFrontLightPool.push({
      id: `streetcar_int_front_${i}`,
      origin: new THREE.Vector3(),
      direction: new THREE.Vector3(0, -1, 0),
      cosInner: INT_LIGHT_COS_INNER,
      cosOuter: INT_LIGHT_COS_OUTER,
      sinOuter: INT_LIGHT_SIN_OUTER,
      range: INT_LIGHT_RANGE,
      color: INT_LIGHT_COLOR,
      intensity: INT_LIGHT_INTENSITY,
      isUnderground: false,
      includeDynamicStreetcarDoors: true,
      staticShadowGeometry: frontInteriorShadowGeo,
      staticShadowMatrix: slot.bodyMatrixWorld,
    });
  }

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
    polePitchRad: STREETCAR_POLE_BASE_PITCH,
    poleWireQ: 0,
    doorOpen: 0,
    speedMps: 0,
    speedNorm: 0,
    maxCurvature: 0,
    shudderY: 0,
    shudderAlong: 0,
    shudderPitchRad: 0,
    shudderRollRad: 0,
    atStopIdx: -1,
    destLabel: 'WATERFRONT · PIER 54',
    rearBogie: { x: 0, y: 0, z: 0, tx: 0, tz: 0, curvature: 0, segmentIdx: 0 },
    frontBogie: { x: 0, y: 0, z: 0, tx: 0, tz: 0, curvature: 0, segmentIdx: 0 },
  };
  const _sphereScratch = new THREE.Sphere();
  const _forwardVecScratch = new THREE.Vector3();
  const _rightVecScratch = new THREE.Vector3();
  const _ropeDirScratch = new THREE.Vector3();
  const _upAxis = new THREE.Vector3(0, 1, 0);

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
            polePitchRad: STREETCAR_POLE_BASE_PITCH,
            poleWireQ: 0,
            doorOpen: 0,
            speedMps: 0,
            speedNorm: 0,
            maxCurvature: 0,
            shudderY: 0,
            shudderAlong: 0,
            shudderPitchRad: 0,
            shudderRollRad: 0,
            atStopIdx: -1,
            destLabel: '',
            rearBogie: { x: 0, y: 0, z: 0, tx: 0, tz: 0, curvature: 0, segmentIdx: 0 },
            frontBogie: { x: 0, y: 0, z: 0, tx: 0, tz: 0, curvature: 0, segmentIdx: 0 },
          });
        }
        const st = network.evalStreetcarById(route, carId, elapsed, _candidatePool[candIdx]);
        if (!st) continue;

        const dx = st.centerX - playerPos.x;
        const dy = st.centerY + 1.8 - playerPos.y;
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

        _sphereScratch.center.set(st.centerX, st.centerY + 1.9, st.centerZ);
        _sphereScratch.radius = 11.5;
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
      slot.speedMps = st.speedMps;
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
      slot.polePivot.rotation.set(0, st.poleYawOffset, -st.polePitchRad);

      // Keep tension rope taut from rear retriever spool eyelet to moving trolley pole tie-off eye
      const cosP = Math.cos(st.polePitchRad);
      const sinP = Math.sin(st.polePitchRad);
      const cosY = Math.cos(st.poleYawOffset);
      const sinY = Math.sin(st.poleYawOffset);
      const px1 = ROPE_POLE_OFFSET_X * cosP + ROPE_POLE_OFFSET_Y * sinP;
      const py1 = -ROPE_POLE_OFFSET_X * sinP + ROPE_POLE_OFFSET_Y * cosP;
      const hx = STREETCAR_TURRET_X + px1 * cosY;
      const hy = STREETCAR_TURRET_Y + py1;
      const hz = -px1 * sinY;
      const dxR = hx - ROPE_SPOOL_X;
      const dyR = hy - ROPE_SPOOL_Y;
      const dzR = hz - ROPE_SPOOL_Z;
      const rLen = Math.max(0.05, Math.hypot(dxR, dyR, dzR));
      slot.tensionRope.position.set(
        (ROPE_SPOOL_X + hx) * 0.5,
        (ROPE_SPOOL_Y + hy) * 0.5,
        (ROPE_SPOOL_Z + hz) * 0.5
      );
      slot.tensionRope.scale.set(1, rLen, 1);
      _ropeDirScratch.set(dxR / rLen, dyR / rLen, dzR / rLen);
      slot.tensionRope.quaternion.setFromUnitVectors(_upAxis, _ropeDirScratch);

      slot.rearBogie.position.set(st.rearBogie.x, st.rearBogie.y, st.rearBogie.z);
      slot.rearBogie.rotation.y = Math.atan2(-st.rearBogie.tz, st.rearBogie.tx);
      slot.frontBogie.position.set(st.frontBogie.x, st.frontBogie.y, st.frontBogie.z);
      slot.frontBogie.rotation.y = Math.atan2(-st.frontBogie.tz, st.frontBogie.tx);

      // Animate right-side 4-panel articulated bifold door pairs folding outward cleanly at jamb hinges
      const foldAngle = THREE.MathUtils.clamp(st.doorOpen, 0, 1.05) * DOOR_FOLD_MAX_RAD;
      for (let d = 0; d < slot.doorPairs.length; d++) {
        const dp = slot.doorPairs[d];
        dp.frontBifold.outerPivot.rotation.y = foldAngle;
        dp.frontBifold.innerPivot.rotation.y = -2 * foldAngle;
        dp.rearBifold.outerPivot.rotation.y = -foldAngle;
        dp.rearBifold.innerPivot.rotation.y = 2 * foldAngle;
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

  function getInteriorLights(out: ConeLightData[]): void {
    out.length = 0;
    const lxRear = REAR_INT_LIGHT_LOCAL.x;
    const lxFront = FRONT_INT_LIGHT_LOCAL.x;
    const ly = REAR_INT_LIGHT_LOCAL.y;
    for (let i = 0; i < STREETCAR_POOL_SIZE; i++) {
      const slot = pool[i];
      if (!slot.group.visible) continue;
      const m = slot.bodyMatrixWorld.elements;

      const rLight = interiorRearLightPool[i];
      rLight.origin.set(
        m[0] * lxRear + m[4] * ly + m[12],
        m[1] * lxRear + m[5] * ly + m[13],
        m[2] * lxRear + m[6] * ly + m[14]
      );
      rLight.direction.set(-m[4], -m[5], -m[6]).normalize();

      const fLight = interiorFrontLightPool[i];
      fLight.origin.set(
        m[0] * lxFront + m[4] * ly + m[12],
        m[1] * lxFront + m[5] * ly + m[13],
        m[2] * lxFront + m[6] * ly + m[14]
      );
      fLight.direction.set(-m[4], -m[5], -m[6]).normalize();

      out.push(rLight, fLight);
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
    if (Math.abs(relAlong - STREETCAR_DOOR_FRONT_X) <= 0.75) return STREETCAR_DOOR_FRONT_X;
    if (Math.abs(relAlong - STREETCAR_DOOR_CENTER_X) <= 0.75) return STREETCAR_DOOR_CENTER_X;
    return null;
  }

  function findBoardableStreetcarNear(
    px: number,
    pz: number,
    footY: number,
    elapsed: number,
    out: StreetcarEvalState = _evalScratch
  ): StreetcarEvalState | null {
    if (footY < -0.45 || footY > 1.35) return null;
    const centerRouteIdx = Math.round(Math.round(px / GRID_STEP) / STREETCAR_ROUTE_SPACING);
    let best: StreetcarEvalState | null = null;
    let bestDistSq = 14.5 * 14.5;

    const requiredMinSz = Math.min(-16, Math.round(pz / GRID_STEP) - 10);
    for (let rk = centerRouteIdx - 1; rk <= centerRouteIdx + 1; rk++) {
      const route = network.getRoute(rk, requiredMinSz);
      for (let s = 0; s < route.stops.length; s++) {
        const stop = route.stops[s];
        const sdx = px - stop.x;
        const sdz = pz - stop.z;
        if (sdx * sdx + sdz * sdz > 15.0 * 15.0) continue;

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
    footY: number,
    preferSide?: -1 | 1
  ): StreetcarCollisionResult {
    if (footY < -0.4 || footY > 4.1) {
      return { x, z, hit: false, bounced: false, impulseX: 0, impulseZ: 0, bounceSide: 0 };
    }
    let rx = x;
    let rz = z;
    let hit = false;
    let bounced = false;
    let impulseX = 0;
    let impulseZ = 0;
    let bounceSide: -1 | 0 | 1 = 0;

    for (let i = 0; i < STREETCAR_POOL_SIZE; i++) {
      const slot = pool[i];
      if (!slot.group.visible) continue;
      if (footY < slot.centerY - 0.5 || footY > slot.centerY + 4.0) continue;

      const dx = rx - slot.centerX;
      const dz = rz - slot.centerZ;
      if (dx * dx + dz * dz > 11.5 * 11.5) continue;

      const relAlong = dx * slot.fwdX + dz * slot.fwdZ;
      const relLat = dx * slot.sideX + dz * slot.sideZ;

      const halfAlong = STREETCAR_CAR_HALF_LEN + radius;
      const halfLat = STREETCAR_CAR_HALF_WIDTH + radius;

      if (Math.abs(relAlong) < halfAlong && Math.abs(relLat) < halfLat) {
        // Allow stepping cleanly into open right-side doorways (+Z) when stopped with doors open
        const openDoorCenter =
          relLat > 0.45 ? isOpenDoorAt(relAlong, slot.lastDoorOpen) : null;
        if (openDoorCenter !== null && Math.abs(relAlong - openDoorCenter) <= 0.56) {
          continue;
        }
        hit = true;
        const penAlong = halfAlong - Math.abs(relAlong);
        const penLat = halfLat - Math.abs(relLat);
        const moving = slot.speedMps > 0.35;
        const inFrontOfCar =
          relAlong > 0 && (penAlong < penLat || relAlong > STREETCAR_CAR_HALF_LEN - 0.85);

        if (moving && inFrontOfCar) {
          const bSide: -1 | 1 = preferSide ?? (relLat >= -0.05 ? 1 : -1);
          const distToSideEdge = halfLat - bSide * relLat;
          if (penAlong < penLat) {
            const latStep = Math.min(
              distToSideEdge,
              Math.max(0.55, penAlong * 1.9 + slot.speedMps * 0.05)
            );
            rx += slot.sideX * bSide * latStep;
            rz += slot.sideZ * bSide * latStep;
            if (latStep < distToSideEdge - 1e-4) {
              rx += slot.fwdX * penAlong;
              rz += slot.fwdZ * penAlong;
            }
          } else {
            rx += slot.sideX * bSide * distToSideEdge;
            rz += slot.sideZ * bSide * distToSideEdge;
          }
          const latBounceSpeed = THREE.MathUtils.clamp(7.5 + slot.speedMps * 0.65, 8.5, 16.0);
          const fwdGlanceSpeed = slot.speedMps * 0.22;
          impulseX = slot.sideX * bSide * latBounceSpeed + slot.fwdX * fwdGlanceSpeed;
          impulseZ = slot.sideZ * bSide * latBounceSpeed + slot.fwdZ * fwdGlanceSpeed;
          bounced = true;
          bounceSide = bSide;
        } else if (penLat <= penAlong) {
          const pushSide: -1 | 1 = relLat >= 0 ? 1 : -1;
          rx += slot.sideX * pushSide * penLat;
          rz += slot.sideZ * pushSide * penLat;
          if (moving && !bounced) {
            impulseX = slot.sideX * pushSide * 3.2;
            impulseZ = slot.sideZ * pushSide * 3.2;
            bounced = true;
            bounceSide = pushSide;
          }
        } else {
          const pushAlong = (relAlong >= 0 ? 1 : -1) * penAlong;
          rx += slot.fwdX * pushAlong;
          rz += slot.fwdZ * pushAlong;
        }
      }
    }
    return { x: rx, z: rz, hit, bounced, impulseX, impulseZ, bounceSide };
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
      if (cone.id === interiorRearLightPool[i].id || cone.id === interiorFrontLightPool[i].id) {
        const panelNeed = doorPanelOccFwd.maxOutputTriangles * 9;
        for (let d = 0; d < slot.doorPairs.length; d++) {
          const dp = slot.doorPairs[d];
          let buf = getBuffer(ptr + panelNeed);
          ptr = extrudePerspectiveIntoBuffer(
            doorPanelOccFwd,
            dp.frontBifold.outerPivot.matrixWorld,
            cone.origin,
            extrudeDist,
            bias,
            buf,
            ptr
          );
          buf = getBuffer(ptr + panelNeed);
          ptr = extrudePerspectiveIntoBuffer(
            doorPanelOccFwd,
            dp.frontBifold.innerPivot.matrixWorld,
            cone.origin,
            extrudeDist,
            bias,
            buf,
            ptr
          );
          buf = getBuffer(ptr + panelNeed);
          ptr = extrudePerspectiveIntoBuffer(
            doorPanelOccAft,
            dp.rearBifold.outerPivot.matrixWorld,
            cone.origin,
            extrudeDist,
            bias,
            buf,
            ptr
          );
          buf = getBuffer(ptr + panelNeed);
          ptr = extrudePerspectiveIntoBuffer(
            doorPanelOccAft,
            dp.rearBifold.innerPivot.matrixWorld,
            cone.origin,
            extrudeDist,
            bias,
            buf,
            ptr
          );
        }
        continue;
      }
      if (
        !sphereIntersectsCone(
          slot.centerX,
          slot.centerY + 2.1,
          slot.centerZ,
          10.2,
          cone
        )
      ) {
        continue;
      }
      _occScaleMat.makeScale(16.4, 3.30, 3.00);
      _occScaleMat.setPosition(0, 2.12, 0);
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

      _occScaleMat.makeScale(16.4, 3.30, 3.00);
      _occScaleMat.setPosition(0, 2.12, 0);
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
    getInteriorLights,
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
