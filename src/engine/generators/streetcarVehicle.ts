import * as THREE from 'three';
import { ConeLightData, StaticOccluderRecord, TrafficVehicleObstacle } from '../../types/world';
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
import { GRID_STEP, isStreetcarRouteActive } from './shared';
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
  STREETCAR_TOWBAR_LEN,
  STREETCAR_TOWBAR_Y,
  STREETCAR_TURRET_X,
  STREETCAR_TURRET_Y,
  StreetcarEvalState,
  StreetcarNetwork,
  StreetcarRouteData,
  StreetcarTrackDir,
  streetcarHasTrailer,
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
    trackDir: StreetcarTrackDir,
    carId: number,
    elapsed: number,
    out?: StreetcarEvalState,
    isTrailer?: boolean
  ) => StreetcarEvalState | null;
  getActiveVehicleObstacles: (out: TrafficVehicleObstacle[]) => void;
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
  activeTrackDir: StreetcarTrackDir;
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

interface StreetcarTrailerSlot {
  group: THREE.Group;
  bodyPivot: THREE.Group;
  rearBogie: THREE.Group;
  frontBogie: THREE.Group;
  doorPairs: DoorPairSet[];
  destSignMesh: THREE.Mesh;
  towBarGroup: THREE.Group;
  towBarShaft: THREE.Mesh;
  towBarEndFront: THREE.Group;
  towBarEndRear: THREE.Group;
  activeRouteIdx: number;
  activeTrackDir: StreetcarTrackDir;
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
}

const STREETCAR_POOL_SIZE = 18;
const STREETCAR_TRAILER_POOL_SIZE = 10;

export function createStreetcarSystem(
  mats: MaterialLibrary,
  network: StreetcarNetwork
): StreetcarSystem {
  const rootGroup = new THREE.Group();
  rootGroup.name = 'streetcar_fleet_group';

  const sharedGeos: THREE.BufferGeometry[] = [];
  const sharedMats: THREE.Material[] = [];
  const sharedTextures: THREE.Texture[] = [];
  const regGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    sharedGeos.push(g);
    return g;
  };
  const regMat = <T extends THREE.Material>(m: T): T => {
    sharedMats.push(m);
    return m;
  };
  const LIFT = 0.24;

  const createAdCardTexture = (): THREE.CanvasTexture | null => {
    if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
      return null;
    }
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.fillStyle = '#f5ebd2';
    ctx.fillRect(0, 0, 512, 128);
    ctx.fillStyle = '#4f286e';
    ctx.fillRect(8, 8, 496, 112);
    ctx.fillStyle = '#f7edd5';
    ctx.fillRect(14, 14, 484, 100);
    ctx.strokeStyle = '#c2974e';
    ctx.lineWidth = 4;
    ctx.strokeRect(18, 18, 476, 92);

    ctx.fillStyle = '#3b1c54';
    ctx.font = 'bold 26px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.fillText('PIER 54 SEAFOOD · UNION GALLERY', 256, 56);
    ctx.fillStyle = '#8b2635';
    ctx.font = 'bold 18px sans-serif';
    ctx.fillText('EXPRESS 10¢ FARE · RIDE THE STREAMLINER', 256, 88);

    const tex = new THREE.CanvasTexture(canvas);
    tex.needsUpdate = true;
    sharedTextures.push(tex);
    return tex;
  };

  // Shared 1930s PCC Materials (purple, cream-white, 80% transparent glass, chrome, dark steel bogie)
  const purpleMat = mats.streetcarPurple;
  const whiteMat = mats.streetcarWhite;
  const chromeMat = regMat(new THREE.MeshLambertMaterial({ color: 0xd9e1eb }));
  const darkIronMat = regMat(new THREE.MeshLambertMaterial({ color: 0x252a32 }));
  const floorWoodMat = regMat(new THREE.MeshLambertMaterial({ color: 0x5c422c }));
  const mahoganyMat = regMat(new THREE.MeshLambertMaterial({ color: 0x4b2919 }));
  const aisleRunnerMat = regMat(new THREE.MeshLambertMaterial({ color: 0x4b254f }));
  const leatherStrapMat = regMat(new THREE.MeshLambertMaterial({ color: 0x6b3a22 }));
  const brassMat = regMat(new THREE.MeshLambertMaterial({ color: 0xc2974e }));
  const domeLampMat = regMat(new THREE.MeshBasicMaterial({ color: 0xfff1cf }));
  const gaugeGlowMat = regMat(new THREE.MeshBasicMaterial({ color: 0xffe6a6 }));
  const amberLampMat = regMat(new THREE.MeshBasicMaterial({ color: 0xffb833 }));
  const tailLightMat = regMat(new THREE.MeshBasicMaterial({ color: 0xff2b20 }));
  const adCardTex = createAdCardTexture();
  const adCardMat = regMat(
    new THREE.MeshLambertMaterial({
      color: 0xf7edd5,
      ...(adCardTex ? { map: adCardTex } : {}),
    })
  );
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
    leadOnly?: boolean;
  }
  const bodyParts: PartSpec[] = [];
  const markLeadOnly = (count = 1) => {
    for (let i = Math.max(0, bodyParts.length - count); i < bodyParts.length; i++) {
      bodyParts[i].leadOnly = true;
    }
  };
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

  // Key 20%-enlarged body dimensions (16.56m long x 3.00m wide x 4.12m tall turret)
  const BODY_HALF_X = 6.78;
  const PROW_OUTER_R = 1.50;
  const PROW_INNER_R = 1.38;

  // -------------------------------------------------------------------------
  // 1. Sealed Floor Deck, Semicircular End Floors & Right-Side Stepwells
  // -------------------------------------------------------------------------
  // Main interior floor (top at y = STREETCAR_FLOOR_OFFSET_Y = 0.88, bottom 0.79 above 0.775 bogie flanges)
  addBodyBox(13.52, 0.09, 2.04, 0, 0.595 + LIFT, -0.40, floorWoodMat);
  // Right-side aisle extensions (+Z) strictly abutting z = +0.62, sealing front-right corner behind front door
  for (const [x0, x1] of [
    [-6.76, STREETCAR_DOOR_CENTER_X - 0.86],
    [STREETCAR_DOOR_CENTER_X + 0.86, STREETCAR_DOOR_FRONT_X - 0.86],
    [STREETCAR_DOOR_FRONT_X + 0.86, 6.76],
  ] as Array<[number, number]>) {
    const len = x1 - x0;
    addBodyBox(len, 0.09, 0.80, (x0 + x1) * 0.5, 0.595 + LIFT, 1.02, floorWoodMat);
  }
  // Semicircular front & rear cabin end floors (overlapping 1cm at x=±6.75, 8mm vertical inset -> 0 coplanars)
  addSemiDisc(1.42, 0.072, 14, 6.75, 0.594 + LIFT, 0, floorWoodMat, 0);
  addSemiDisc(1.42, 0.072, 14, -6.75, 0.594 + LIFT, 0, floorWoodMat, Math.PI);

  // Right-side two-step entry wells with sealed risers at Front Door (+5.52) & Center Door (-0.06)
  for (const dxDoor of [STREETCAR_DOOR_FRONT_X, STREETCAR_DOOR_CENTER_X]) {
    addBodyBox(1.62, 0.07, 0.39, dxDoor, 0.345, 1.245, darkIronMat);
    addBodyBox(1.56, 0.028, 0.07, dxDoor, 0.382, 1.42, brassMat);
    addBodyBox(1.60, 0.24, 0.04, dxDoor, 0.47, 1.042, darkIronMat);
    addBodyBox(1.62, 0.07, 0.39, dxDoor, 0.595, 0.84, darkIronMat);
    addBodyBox(1.56, 0.028, 0.07, dxDoor, 0.632, 1.015, brassMat);
    addBodyBox(1.60, 0.25, 0.04, dxDoor, 0.71, 0.63, darkIronMat);
  }

  // -------------------------------------------------------------------------
  // 2. Under-Chassis Equipment & Sealed Purple Lower Body / Curved Prows
  // -------------------------------------------------------------------------
  // Narrowed upper center spine strictly above bogie axles (y=0.59..0.73, inside wheel flanges ±0.692)
  addBodyBox(13.80, 0.14, 1.18, 0, 0.66, 0, darkIronMat);
  // Under-body traction resistor grid housing & twin air-brake reservoirs squarely between bogies
  addBodyBox(3.20, 0.20, 1.56, 0, 0.51, 0, darkIronMat);
  for (const side of [-1, 1] as const) {
    addBodyCyl(0.15, 0.15, 1.80, 10, -1.10, 0.44, side * 0.92, darkIronMat, 0, 0, Math.PI / 2);
  }

  // Left (-Z) uninterrupted lower purple flank (3mm inset in thickness vs curved prow -> 0 coplanars at x=±6.78)
  addBodyBox(13.57, 1.29, 0.114, 0, 1.09 + LIFT, -1.44, purpleMat);
  // Right (+Z) lower purple flanks split cleanly around Front & Center doorways
  for (const [x0, x1] of [
    [-6.785, STREETCAR_DOOR_CENTER_X - 0.835],
    [STREETCAR_DOOR_CENTER_X + 0.835, STREETCAR_DOOR_FRONT_X - 0.835],
    [STREETCAR_DOOR_FRONT_X + 0.835, 6.785],
  ] as Array<[number, number]>) {
    const len = x1 - x0;
    addBodyBox(len, 1.29, 0.114, (x0 + x1) * 0.5, 1.09 + LIFT, 1.44, purpleMat);
  }

  // Watertight double-walled curved Front & Rear Lower Purple Aprons (r = 1.38..1.50, y = 0.68..1.98)
  addCurvedArcBand(PROW_INNER_R, PROW_OUTER_R, 1.30, -Math.PI * 0.5, Math.PI * 0.5, 14, BODY_HALF_X, 1.09 + LIFT, 0, purpleMat, 0);
  addCurvedArcBand(PROW_INNER_R, PROW_OUTER_R, 1.30, -Math.PI * 0.5, Math.PI * 0.5, 14, -BODY_HALF_X, 1.09 + LIFT, 0, purpleMat, Math.PI);

  // Chrome beltline speed-stripe & wraparound white window-sill collars (angle ±0.494*PI prevents x=±6.78 radial coplanars)
  addBodyBox(13.52, 0.06, 0.036, 0, 1.74 + LIFT, -1.515, chromeMat);
  for (const [x0, x1] of [
    [-6.76, STREETCAR_DOOR_CENTER_X - 0.835],
    [STREETCAR_DOOR_CENTER_X + 0.835, STREETCAR_DOOR_FRONT_X - 0.835],
    [STREETCAR_DOOR_FRONT_X + 0.835, 6.76],
  ] as Array<[number, number]>) {
    addBodyBox(x1 - x0, 0.06, 0.036, (x0 + x1) * 0.5, 1.74 + LIFT, 1.515, chromeMat);
  }
  addCurvedArcBand(1.37, 1.525, 0.070, -Math.PI * 0.492, Math.PI * 0.492, 14, BODY_HALF_X, 1.778 + LIFT, 0, whiteMat, 0);
  addCurvedArcBand(1.37, 1.52, 0.066, -Math.PI * 0.492, Math.PI * 0.492, 14, -BODY_HALF_X, 1.776 + LIFT, 0, whiteMat, Math.PI);

  // -------------------------------------------------------------------------
  // 3. Detailed 1930s Art Deco Front Exterior (all flush on R=1.50m nose curve)
  // -------------------------------------------------------------------------
  // Curved wraparound chrome spring bumper, backing brackets & twin overriders
  addCurvedArcBand(1.53, 1.66, 0.16, -0.98, 0.98, 10, BODY_HALF_X, 0.56 + LIFT, 0, chromeMat, 0);
  addCurvedArcBand(1.51, 1.55, 0.12, -0.96, 0.96, 10, BODY_HALF_X, 0.56 + LIFT, 0, darkIronMat, 0);
  for (const side of [-1, 1] as const) {
    const thOv = side * 0.38;
    addBodyBox(
      0.11,
      0.34,
      0.10,
      BODY_HALF_X + 1.63 * Math.cos(thOv),
      0.56 + LIFT,
      1.63 * Math.sin(thOv),
      chromeMat,
      0,
      -thOv,
      0
    );
    // Mounting struts from frame into bumper
    addBodyBox(0.18, 0.08, 0.09, BODY_HALF_X + 1.49, 0.56 + LIFT, side * 0.52, darkIronMat);
  }
  // Under-nose curved lifeguard pilot / cowcatcher guard
  addCurvedArcBand(1.28, 1.41, 0.24, -0.85, 0.85, 8, BODY_HALF_X, 0.34 + LIFT, 0, darkIronMat, 0);

  // Louvered lower front ventilation grille (curved recess + 3 chrome horizontal slats)
  addCurvedArcBand(1.48, 1.53, 0.34, -0.26, 0.26, 6, BODY_HALF_X, 0.88 + LIFT, 0, darkIronMat, 0);
  for (const gy of [0.77 + LIFT, 0.88 + LIFT, 0.99 + LIFT]) {
    addCurvedArcBand(1.52, 1.56, 0.04, -0.24, 0.24, 6, BODY_HALF_X, gy, 0, chromeMat, 0);
  }

  // Deep-bezel Streamliner Cyclops Headlight, warm glowing lens & chrome top visor hood (lead car only)
  addBodyCyl(0.22, 0.26, 0.24, 14, BODY_HALF_X + 1.49, 1.30 + LIFT, 0, chromeMat, 0, 0, Math.PI / 2);
  addBodyCyl(0.19, 0.19, 0.07, 14, BODY_HALF_X + 1.61, 1.30 + LIFT, 0, domeLampMat, 0, 0, Math.PI / 2);
  addBodyBox(0.22, 0.04, 0.46, BODY_HALF_X + 1.57, 1.53 + LIFT, 0, chromeMat);
  markLeadOnly(3);
  // Winged Art Deco brass emblem above headlight (distinct X planes -> 0 coplanars)
  addBodyBox(0.08, 0.10, 0.24, BODY_HALF_X + 1.515, 1.60 + LIFT, 0, brassMat);
  addBodyBox(0.05, 0.04, 0.44, BODY_HALF_X + 1.488, 1.62 + LIFT, 0, chromeMat);

  // Cream-White & Chrome curved Art Deco front V-wings flanking headlight
  for (const side of [-1, 1] as const) {
    addBodyBox(0.28, 0.09, 0.98, 7.94, 1.46 + LIFT, side * 0.68, whiteMat, side * 0.28, side * -0.52, 0);
    addBodyBox(0.24, 0.04, 0.92, 7.97, 1.46 + LIFT, side * 0.68, chromeMat, side * 0.28, side * -0.52, 0);
  }

  // Vertical brass exterior boarding grab rail right beside front right doorway
  addBodyCyl(0.022, 0.022, 1.45, 8, STREETCAR_DOOR_FRONT_X + 0.96, 1.62 + LIFT, 1.54, brassMat);
  for (const gy of [0.95 + LIFT, 2.29 + LIFT]) {
    addBodyBox(0.05, 0.05, 0.12, STREETCAR_DOOR_FRONT_X + 0.96, gy, 1.49, brassMat);
  }

  // -------------------------------------------------------------------------
  // 4. Detailed 1930s Exterior Rear End (all flush on R=1.50m tail curve)
  // -------------------------------------------------------------------------
  // Curved wraparound chrome rear spring bumper, overriders & emergency coupler drawbar
  addCurvedArcBand(1.53, 1.65, 0.15, -0.96, 0.96, 10, -BODY_HALF_X, 0.56 + LIFT, 0, chromeMat, Math.PI);
  addCurvedArcBand(1.51, 1.54, 0.11, -0.94, 0.94, 10, -BODY_HALF_X, 0.56 + LIFT, 0, darkIronMat, Math.PI);
  for (const side of [-1, 1] as const) {
    const thOv = side * 0.38;
    addBodyBox(
      0.11,
      0.32,
      0.10,
      -BODY_HALF_X - 1.62 * Math.cos(thOv),
      0.56 + LIFT,
      side * 1.62 * Math.sin(0.38),
      chromeMat,
      0,
      thOv,
      0
    );
  }
  // Emergency coupler pocket & drawbar tongue
  addBodyBox(0.36, 0.12, 0.24, -BODY_HALF_X - 1.44, 0.36 + LIFT, 0, darkIronMat);
  addBodyBox(0.26, 0.08, 0.12, -BODY_HALF_X - 1.62, 0.36 + LIFT, 0, darkIronMat);

  // Rear 4-slat traction cooling louver grille
  addCurvedArcBand(1.48, 1.53, 0.34, -0.24, 0.24, 6, -BODY_HALF_X, 0.92 + LIFT, 0, darkIronMat, Math.PI);
  for (const gy of [0.81 + LIFT, 0.92 + LIFT, 1.03 + LIFT]) {
    addCurvedArcBand(1.52, 1.56, 0.036, -0.22, 0.22, 6, -BODY_HALF_X, gy, 0, chromeMat, Math.PI);
  }

  // Classic PCC Rear Trolley Rope Retriever Drum + brass spring cap + top rope-guide eyelet (lead car only)
  addBodyCyl(0.16, 0.16, 0.16, 12, -BODY_HALF_X - 1.53, 1.28 + LIFT, 0, darkIronMat, 0, 0, Math.PI / 2);
  addBodyCyl(0.12, 0.12, 0.05, 12, -BODY_HALF_X - 1.615, 1.28 + LIFT, 0, brassMat, 0, 0, Math.PI / 2);
  addBodyCyl(0.032, 0.032, 0.06, 8, -BODY_HALF_X - 1.61, 1.43 + LIFT, 0, brassMat);
  markLeadOnly(3);

  // Flush-mounted twin chrome & ruby tail/brake lamps strictly ON the R=1.50 tail curve (theta = ±28 deg)
  for (const side of [-1, 1] as const) {
    const thTail = side * 0.49;
    const tx = -BODY_HALF_X - 1.51 * Math.cos(thTail);
    const tz = 1.51 * Math.sin(thTail);
    addBodyBox(0.14, 0.20, 0.22, tx, 1.38 + LIFT, tz, chromeMat, 0, thTail, 0);
    addBodyBox(
      0.08,
      0.14,
      0.16,
      -BODY_HALF_X - 1.56 * Math.cos(thTail),
      1.38 + LIFT,
      1.56 * Math.sin(thTail),
      tailLightMat,
      0,
      thTail,
      0
    );
  }
  // Center high-mount stop/brake lamp & Art Deco chrome tail speed-wings (elevated above tail lamp bezel)
  addBodyBox(0.12, 0.13, 0.30, -BODY_HALF_X - 1.50, 1.62 + LIFT, 0, chromeMat);
  addBodyBox(0.08, 0.09, 0.24, -BODY_HALF_X - 1.54, 1.62 + LIFT, 0, tailLightMat);
  addCurvedArcBand(1.48, 1.54, 0.045, -0.58, 0.58, 8, -BODY_HALF_X, 1.54 + LIFT, 0, chromeMat, Math.PI);

  // -------------------------------------------------------------------------
  // 5. Sealed Cream-White Window Piers, Letterboard, Standee Transoms & Curved Glass
  // -------------------------------------------------------------------------
  // Straight Left & Right upper white letterboards (y = 3.06..3.50, 5mm inset from curved brow -> 0 coplanars)
  addBodyBox(13.58, 0.43, 0.115, 0, 3.04 + LIFT, -1.4325, whiteMat);
  addBodyBox(13.58, 0.43, 0.115, 0, 3.04 + LIFT, 1.4325, whiteMat);

  // Watertight Curved Front & Rear Upper White Brows + Chrome Drip-Rail Gutters
  addCurvedArcBand(1.37, 1.495, 0.44, -Math.PI * 0.5, Math.PI * 0.5, 14, BODY_HALF_X, 3.04 + LIFT, 0, whiteMat, 0);
  addCurvedArcBand(1.37, 1.495, 0.44, -Math.PI * 0.5, Math.PI * 0.5, 14, -BODY_HALF_X, 3.04 + LIFT, 0, whiteMat, Math.PI);
  addCurvedArcBand(1.498, 1.535, 0.045, -Math.PI * 0.492, Math.PI * 0.492, 14, BODY_HALF_X, 2.83 + LIFT, 0, chromeMat, 0);
  addCurvedArcBand(1.498, 1.535, 0.045, -Math.PI * 0.492, Math.PI * 0.492, 14, -BODY_HALF_X, 2.83 + LIFT, 0, chromeMat, Math.PI);

  // Twin Front Amber & Rear Red Roof-Corner Clearance Marker Lamps on upper brow (theta = ±38 deg)
  for (const side of [-1, 1] as const) {
    const thM = side * 0.66;
    const fy = 3.16 + LIFT;
    const fx = BODY_HALF_X + 1.49 * Math.cos(thM);
    const fz = 1.49 * Math.sin(thM);
    addBodyBox(0.11, 0.11, 0.16, fx, fy, fz, chromeMat, 0, -thM, 0);
    addBodyBox(0.07, 0.07, 0.11, BODY_HALF_X + 1.53 * Math.cos(thM), fy, 1.53 * Math.sin(thM), amberLampMat, 0, -thM, 0);

    const rxM = -BODY_HALF_X - 1.49 * Math.cos(thM);
    addBodyBox(0.11, 0.11, 0.16, rxM, fy, fz, chromeMat, 0, thM, 0);
    addBodyBox(0.07, 0.07, 0.11, -BODY_HALF_X - 1.53 * Math.cos(thM), fy, 1.53 * Math.sin(thM), tailLightMat, 0, thM, 0);
  }

  // Rear illuminated number/route badge plate above center rear window
  addBodyBox(0.14, 0.28, 0.96, -BODY_HALF_X - 1.47, 3.04 + LIFT, 0, darkIronMat);
  addBodyBox(0.05, 0.21, 0.88, -BODY_HALF_X - 1.525, 3.04 + LIFT, 0, whiteMat);

  // Straight Side Window Piers & Door Jambs
  const pierXs = [-6.58, -4.92, -3.26, -1.60, 0.94, 2.60, 4.26, 6.60];
  for (const px of pierXs) {
    addBodyBox(0.28, 1.12, 0.09, px, 2.28 + LIFT, -1.435, whiteMat);
    const inCenterDoor = px > STREETCAR_DOOR_CENTER_X - 0.92 && px < STREETCAR_DOOR_CENTER_X + 0.92;
    const inFrontDoor = px > STREETCAR_DOOR_FRONT_X - 0.92 && px < STREETCAR_DOOR_FRONT_X + 0.92;
    if (!inCenterDoor && !inFrontDoor) {
      addBodyBox(0.28, 1.12, 0.09, px, 2.28 + LIFT, 1.435, whiteMat);
    }
  }
  for (const dxDoor of [STREETCAR_DOOR_FRONT_X, STREETCAR_DOOR_CENTER_X]) {
    for (const sgn of [-1, 1] as const) {
      addBodyBox(0.10, 2.40, 0.15, dxDoor + sgn * 0.86, 1.635 + LIFT, 1.435, whiteMat);
    }
  }

  // Horizontal PCC Standee Window Transom Bars (side + front/rear curves)
  addBodyBox(13.34, 0.044, 0.044, 0, 2.54 + LIFT, -1.435, whiteMat);
  for (const [x0, x1] of [
    [-6.67, -0.90],
    [0.84, 4.64],
    [6.41, 6.75],
  ] as Array<[number, number]>) {
    addBodyBox(x1 - x0, 0.044, 0.044, (x0 + x1) * 0.5, 2.54 + LIFT, 1.435, whiteMat);
  }
  addCurvedArcBand(1.41, 1.46, 0.05, -Math.PI * 0.5, Math.PI * 0.5, 14, BODY_HALF_X, 2.54 + LIFT, 0, whiteMat, 0);
  addCurvedArcBand(1.41, 1.46, 0.05, -Math.PI * 0.5, Math.PI * 0.5, 14, -BODY_HALF_X, 2.54 + LIFT, 0, whiteMat, Math.PI);

  // Side 80%-Transparent Glass Panes (covering full left side + ALL 3 right side bays including front-right bay!)
  const leftWindowGeo = regGeo(new THREE.BoxGeometry(13.32, 1.06, 0.02));
  bodyParts.push({ geo: leftWindowGeo, mat: glassMat, x: 0, y: 2.28 + LIFT, z: -1.435 });
  for (const [x0, x1] of [
    [-6.66, -0.90],
    [0.84, 4.64],
    [6.41, 6.76],
  ] as Array<[number, number]>) {
    addBodyBox(x1 - x0, 1.06, 0.02, (x0 + x1) * 0.5, 2.28 + LIFT, 1.435, glassMat);
  }

  // Watertight Curved Front Windshield & Quarter Windows + Pillars strictly on R=1.435m curve
  addCurvedArcBand(1.425, 1.445, 1.12, -Math.PI * 0.5, Math.PI * 0.5, 14, BODY_HALF_X, 2.28 + LIFT, 0, glassMat, 0);
  addBodyBox(0.08, 1.08, 0.14, BODY_HALF_X + 1.435, 2.295 + LIFT, 0, whiteMat); // Center windshield mullion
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
        2.295 + LIFT,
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
      2.13 + LIFT,
      1.465 * Math.sin(thW),
      chromeMat,
      0.16,
      -thW,
      0
    );
  }
  // Operator exterior side mirror & stalk outside left A-pillar
  addBodyBox(0.035, 0.035, 0.22, BODY_HALF_X + 0.98, 2.38 + LIFT, -1.52, chromeMat);
  addBodyBox(0.10, 0.24, 0.06, BODY_HALF_X + 0.98, 2.40 + LIFT, -1.62, chromeMat, 0, -0.35, 0);

  // Watertight Curved Rear Wraparound Windows + 4 Radially Oriented Mullions strictly on R=1.435m curve
  addCurvedArcBand(1.425, 1.445, 1.12, -Math.PI * 0.5, Math.PI * 0.5, 14, -BODY_HALF_X, 2.28 + LIFT, 0, glassMat, Math.PI);
  for (const side of [-1, 1] as const) {
    for (const angDeg of [28, 78]) {
      const thR = side * ((angDeg * Math.PI) / 180);
      addBodyBox(
        0.08,
        1.08,
        0.14,
        -BODY_HALF_X - 1.435 * Math.cos(thR),
        2.295 + LIFT,
        1.435 * Math.sin(thR),
        whiteMat,
        0,
        thR,
        0
      );
    }
  }

  // Protruding Illuminated Front Destination Roller Sign Box housing + visor + backlit plane
  addBodyBox(0.20, 0.38, 1.42, BODY_HALF_X + 1.50, 3.04 + LIFT, 0, darkIronMat);
  addBodyBox(0.26, 0.04, 1.48, BODY_HALF_X + 1.53, 3.25 + LIFT, 0, whiteMat);
  const destSignGeo = regGeo(new THREE.PlaneGeometry(1.34, 0.32));
  destSignGeo.rotateY(Math.PI / 2);

  // -------------------------------------------------------------------------
  // 6. Scaled Multi-Tier Rounded White Roof + Central Purple Monitor Shroud
  // -------------------------------------------------------------------------
  addBodyBox(13.56, 0.21, 2.88, 0, 3.365 + LIFT, 0, whiteMat);
  addSemiDisc(1.44, 0.198, 14, BODY_HALF_X - 0.02, 3.365 + LIFT, 0, whiteMat, 0);
  addSemiDisc(1.44, 0.198, 14, -(BODY_HALF_X - 0.02), 3.365 + LIFT, 0, whiteMat, Math.PI);

  addBodyBox(12.88, 0.17, 2.24, 0, 3.545 + LIFT, 0, whiteMat);
  addSemiDisc(1.12, 0.158, 14, 6.42, 3.545 + LIFT, 0, whiteMat, 0);
  addSemiDisc(1.12, 0.158, 14, -6.42, 3.545 + LIFT, 0, whiteMat, Math.PI);

  // Royal Purple center roof rib & monitor louver cowl (rounded caps at both ends)
  addBodyBox(11.50, 0.18, 1.50, -0.24, 3.70 + LIFT, 0, purpleMat);
  addSemiDisc(0.75, 0.168, 10, 5.49, 3.70 + LIFT, 0, purpleMat, 0);
  addSemiDisc(0.75, 0.168, 10, -5.97, 3.70 + LIFT, 0, purpleMat, Math.PI);
  addBodyBox(2.20, 0.12, 0.86, STREETCAR_TURRET_X, 3.83 + LIFT, 0, darkIronMat); // Trolley base mount pad (lead car only)
  markLeadOnly(1);

  // -------------------------------------------------------------------------
  // 7. Richly Decorated 1930s Walkable Interior (Floor top y = 0.88m, Ceiling y = 3.48m)
  // -------------------------------------------------------------------------
  addBodyBox(13.0, 0.06, 2.04, 0, 3.24 + LIFT, 0, whiteMat); // Main ceiling soffit (y = 3.45..3.51)
  addSemiDisc(1.02, 0.05, 12, 6.48, 3.24 + LIFT, 0, whiteMat, 0);
  addSemiDisc(1.02, 0.05, 12, -6.48, 3.24 + LIFT, 0, whiteMat, Math.PI);
  for (const rx of [-6.10, -4.10, -1.35, 1.35, 4.10]) {
    addBodyBox(0.08, 0.04, 2.36, rx, 3.435, 0, whiteMat); // Transverse painted ceiling ribs
  }
  for (const lx of [-5.40, -2.73, STREETCAR_DOOR_CENTER_X, 2.73, STREETCAR_DOOR_FRONT_X]) {
    addBodyCyl(0.24, 0.25, 0.036, 12, lx, 3.442, 0, brassMat); // Spun brass dome fixture bezel
    addBodyCyl(0.19, 0.21, 0.07, 10, lx, 3.42, 0, domeLampMat);
  }

  // Royal-plum aisle carpet runner & twin brass edge strips (embedded 5mm into 0.88m deck -> 0 coplanars)
  addBodyBox(12.80, 0.012, 1.04, -0.10, 0.881, 0, aisleRunnerMat);
  for (const side of [-1, 1] as const) {
    addBodyBox(12.82, 0.014, 0.035, -0.10, 0.884, side * 0.545, brassMat);
  }

  // Mahogany interior wainscoting, mid batten, brass dado cap rail & stop-request bell cord
  addBodyBox(13.40, 1.06, 0.024, 0, 1.415, -1.355, mahoganyMat);
  addBodyBox(13.38, 0.030, 0.036, 0, 1.955, -1.342, brassMat);
  addBodyBox(13.36, 0.020, 0.012, 0, 1.42, -1.339, brassMat);
  for (const [x0, x1] of [
    [-6.70, STREETCAR_DOOR_CENTER_X - 0.90],
    [STREETCAR_DOOR_CENTER_X + 0.90, STREETCAR_DOOR_FRONT_X - 0.90],
    [STREETCAR_DOOR_FRONT_X + 0.90, 6.70],
  ] as Array<[number, number]>) {
    const wBay = x1 - x0;
    const cxBay = (x0 + x1) * 0.5;
    addBodyBox(wBay, 1.06, 0.024, cxBay, 1.415, 1.355, mahoganyMat);
    addBodyBox(wBay - 0.012, 0.030, 0.036, cxBay, 1.955, 1.342, brassMat);
    addBodyBox(wBay - 0.020, 0.020, 0.012, cxBay, 1.42, 1.339, brassMat);
  }
  for (const side of [-1, 1] as const) {
    addBodyCyl(0.005, 0.005, 12.80, 6, -0.10, 3.00, side * 1.33, brassMat, 0, 0, Math.PI / 2);
    for (const px of [-6.58, -4.92, -3.26, -1.60, 0.94, 2.60, 4.26, 6.60]) {
      const inDoor =
        side > 0 &&
        ((px > STREETCAR_DOOR_CENTER_X - 0.92 && px < STREETCAR_DOOR_CENTER_X + 0.92) ||
          (px > STREETCAR_DOOR_FRONT_X - 0.92 && px < STREETCAR_DOOR_FRONT_X + 0.92));
      if (!inDoor) {
        addBodyBox(0.03, 0.028, 0.12, px, 3.00, side * 1.36, brassMat);
      }
    }
  }

  // 4 pairs of framed 1930s Art Deco transit advertising cards along angled ceiling coves
  const adCardGeo = regGeo(new THREE.PlaneGeometry(0.98, 0.22));
  const adCardTilt = 0.58;
  for (const adX of [-4.09, -2.43, 1.77, 3.43]) {
    for (const side of [-1, 1] as const) {
      const cardYaw = side > 0 ? Math.PI : 0;
      const cardRx = -side * adCardTilt;
      addBodyBox(1.06, 0.28, 0.024, adX, 3.26, side * 1.18, brassMat, cardRx, cardYaw, 0);
      for (const sxOff of [-0.38, 0.38]) {
        addBodyBox(0.06, 0.05, 0.19, adX + sxOff, 3.28, side * 1.29, darkIronMat);
      }
      bodyParts.push({
        geo: adCardGeo,
        mat: adCardMat,
        x: adX,
        y: 3.26 - 0.015 * Math.sin(adCardTilt),
        z: side * (1.18 - 0.015 * Math.cos(adCardTilt)),
        rx: cardRx,
        ry: cardYaw,
      });
    }
  }

  // 7 rows of chrome-pedestal plush purple seats with armrests, wall brackets & brass grab handles (aisle clear [-0.78..+0.78])
  const seatXs = [-5.5, -4.1, -2.7, -1.45, 1.35, 2.75, 4.15];
  for (const sx of seatXs) {
    for (const side of [-1, 1] as const) {
      addBodyBox(0.24, 0.026, 0.16, sx, 0.889, side * 0.86, chromeMat);
      addBodyCyl(0.025, 0.025, 0.30, 8, sx, 1.02, side * 0.86, chromeMat);
      addBodyBox(0.28, 0.048, 0.22, sx, 1.134, side * 1.23, darkIronMat);
      addBodyBox(0.66, 0.16, 0.56, sx, 1.24, side * 1.08, purpleMat);
      addBodyBox(0.13, 0.58, 0.54, sx - 0.26, 1.56, side * 1.08, purpleMat);
      addBodyBox(0.11, 0.08, 0.56, sx - 0.26, 1.88, side * 1.08, whiteMat);
      addBodyBox(0.04, 0.22, 0.04, sx + 0.16, 1.41, side * 0.805, chromeMat);
      addBodyBox(0.44, 0.045, 0.048, sx - 0.02, 1.52, side * 0.805, purpleMat);
      addBodyBox(0.03, 0.14, 0.12, sx - 0.26, 1.94, side * 0.85, brassMat);
    }
  }

  // Rear curved wraparound lounge bench with mahogany kick inside tail window
  addCurvedArcBand(0.84, 1.26, 0.296, -0.90, 0.90, 10, -BODY_HALF_X, 1.03, 0, mahoganyMat, Math.PI);
  addCurvedArcBand(0.76, 1.28, 0.16, -0.92, 0.92, 10, -BODY_HALF_X, 1.26, 0, purpleMat, Math.PI);
  addCurvedArcBand(1.16, 1.29, 0.54, -0.90, 0.90, 10, -BODY_HALF_X, 1.56, 0, purpleMat, Math.PI);
  addCurvedArcBand(1.15, 1.30, 0.08, -0.91, 0.91, 10, -BODY_HALF_X, 1.86, 0, whiteMat, Math.PI);

  // Chrome vertical aisle stanchions + brass collars + overhead chrome grab rails + leather-and-brass standee straps
  for (const stx of [-4.7, -1.85, 0.90, 4.45]) {
    for (const side of [-1, 1] as const) {
      addBodyCyl(0.03, 0.03, 2.64, 6, stx, 2.17, side * 0.80, chromeMat);
      addBodyCyl(0.055, 0.055, 0.028, 8, stx, 0.888, side * 0.80, brassMat);
      addBodyCyl(0.055, 0.055, 0.028, 8, stx, 3.444, side * 0.80, brassMat);
    }
  }
  for (const side of [-1, 1] as const) {
    addBodyCyl(0.022, 0.022, 10.40, 8, -0.20, 3.16, side * 0.76, chromeMat, 0, 0, Math.PI / 2);
    for (const hx of [-4.7, -2.5, -0.3, 2.0, 4.45]) {
      addBodyCyl(0.018, 0.018, 0.30, 6, hx, 3.31, side * 0.76, chromeMat);
    }
    for (const strapX of [-5.0, -3.5, -2.2, -0.9, 0.4, 1.7, 3.0, 4.1]) {
      addBodyCyl(0.028, 0.028, 0.045, 6, strapX, 3.16, side * 0.76, brassMat);
      addBodyBox(0.028, 0.23, 0.032, strapX, 3.04, side * 0.76, leatherStrapMat);
      addBodyBox(0.018, 0.072, 0.072, strapX, 2.895, side * 0.76, brassMat);
    }
  }

  // Brass & mahogany stairwell modesty safety rails behind both right-side doors
  for (const dxDoor of [STREETCAR_DOOR_FRONT_X, STREETCAR_DOOR_CENTER_X]) {
    addBodyCyl(0.024, 0.024, 1.24, 6, dxDoor - 0.82, 1.48, 0.80, chromeMat);
    addBodyBox(0.036, 0.036, 0.56, dxDoor - 0.82, 2.04, 1.07, brassMat);
    addBodyBox(0.032, 0.032, 0.56, dxDoor - 0.82, 1.48, 1.07, brassMat);
    addBodyBox(0.024, 0.74, 0.46, dxDoor - 0.82, 1.62, 1.06, mahoganyMat);
  }

  // Detailed Operator Cab: mahogany/glass modesty partition, swivel seat, contoured console, glowing gauges, levers, gong pedal & farebox
  addBodyBox(0.06, 1.04, 0.76, 6.42, 1.39, -0.58, mahoganyMat);
  addBodyBox(0.02, 0.54, 0.72, 6.42, 2.18, -0.58, glassMat);
  addBodyBox(0.07, 0.04, 0.78, 6.42, 2.47, -0.58, brassMat);
  addBodyCyl(0.028, 0.028, 2.64, 6, 6.42, 2.17, -0.20, chromeMat);
  addBodyBox(0.22, 0.026, 0.22, 6.66, 0.889, -0.56, chromeMat);
  addBodyCyl(0.03, 0.03, 0.36, 8, 6.66, 1.04, -0.56, chromeMat);
  addBodyCyl(0.22, 0.22, 0.12, 10, 6.66, 1.27, -0.56, purpleMat);
  addBodyBox(0.08, 0.32, 0.36, 6.50, 1.54, -0.56, purpleMat);
  addBodyBox(0.52, 1.02, 0.72, 7.08, 1.38, -0.54, darkIronMat);
  addBodyBox(0.48, 0.04, 0.68, 7.08, 1.91, -0.54, mahoganyMat);
  addBodyCyl(0.06, 0.07, 0.14, 8, 6.98, 2.00, -0.66, brassMat); // Master controller turret
  addBodyBox(0.16, 0.03, 0.04, 7.05, 2.08, -0.66, chromeMat);
  addBodyCyl(0.045, 0.05, 0.10, 8, 7.18, 1.98, -0.44, brassMat); // Air-brake valve stand
  addBodyBox(0.15, 0.03, 0.035, 7.12, 2.04, -0.44, brassMat);
  for (const gZ of [-0.14, 0, 0.14]) {
    addBodyCyl(0.055, 0.055, 0.03, 10, 7.02, 1.96, -0.54 + gZ, brassMat, 0, 0, Math.PI / 2 - 0.45);
    addBodyCyl(0.042, 0.042, 0.036, 10, 7.02, 1.96, -0.54 + gZ, gaugeGlowMat, 0, 0, Math.PI / 2 - 0.45);
  }
  addBodyCyl(0.09, 0.10, 0.04, 8, 7.36, 0.894, -0.42, brassMat); // Foot gong bell/pedal
  addBodyBox(0.04, 0.09, 0.30, 7.25, 3.12, -0.35, darkIronMat); // Interior operator rearview mirror
  addBodyCyl(0.02, 0.02, 0.24, 6, 7.25, 3.28, -0.35, chromeMat);
  // Vintage Cleveland / Johnson mechanical Farebox beside front entrance
  addBodyCyl(0.14, 0.17, 0.028, 8, 6.46, 0.888, 0.58, brassMat);
  addBodyCyl(0.11, 0.14, 0.96, 8, 6.46, 1.35, 0.58, darkIronMat);
  addBodyCyl(0.13, 0.13, 0.06, 8, 6.46, 1.88, 0.58, brassMat);
  addBodyCyl(0.11, 0.11, 0.22, 10, 6.46, 2.01, 0.58, glassMat);
  addBodyCyl(0.12, 0.12, 0.05, 10, 6.46, 2.14, 0.58, chromeMat);

  // Merge static body parts per material for both lead cars and trailers (no headlight or trolley pole hardware)
  interface MergedCarPart {
    geo: THREE.BufferGeometry;
    mat: THREE.Material;
  }
  const bakeNorm = new THREE.Vector3();
  const normMat = new THREE.Matrix3();
  const bakeBodyParts = (parts: PartSpec[]): MergedCarPart[] => {
    const bakeGroup = new THREE.Group();
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      const m = new THREE.Mesh(p.geo, p.mat);
      m.position.set(p.x, p.y, p.z);
      if (p.rx || p.ry || p.rz) m.rotation.set(p.rx ?? 0, p.ry ?? 0, p.rz ?? 0);
      bakeGroup.add(m);
    }
    bakeGroup.updateMatrixWorld(true);

    const buckets = new Map<THREE.Material, THREE.BufferGeometry[]>();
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

    const merged: MergedCarPart[] = [];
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
      merged.push({ geo: mergedGeo, mat });
    }
    return merged;
  };
  const mergedBodyParts = bakeBodyParts(bodyParts);
  const mergedTrailerBodyParts = bakeBodyParts(bodyParts.filter((p) => !p.leadOnly));

  // Dynamic Animated Geometry Templates (Articulated bifold doors, scaled Bogie Trucks, Swiveling Trolley Pole)
  const DOOR_PANEL_W = 0.404;
  const DOOR_THICK = 0.036;
  const DOOR_FOLD_MAX_RAD = 1.36;
  const doorLowerGeo = regGeo(new THREE.BoxGeometry(DOOR_PANEL_W, 1.29, DOOR_THICK)); // y = 0.69..1.98
  const doorHeaderGeo = regGeo(new THREE.BoxGeometry(DOOR_PANEL_W, 0.27, DOOR_THICK)); // y = 2.78..3.05
  const doorStileGeo = regGeo(new THREE.BoxGeometry(0.062, 0.80, DOOR_THICK)); // y = 1.98..2.78
  const doorGlassGeo = regGeo(new THREE.BoxGeometry(0.28, 0.80, 0.018)); // y = 1.98..2.78
  const doorBeltTrimGeo = regGeo(new THREE.BoxGeometry(0.39, 0.048, 0.01));
  const doorHingePinGeo = regGeo(new THREE.CylinderGeometry(0.016, 0.016, 2.34, 6));
  const doorAstragalGeo = regGeo(new THREE.BoxGeometry(0.028, 2.36, 0.046));
  const bogieFrameGeo = regGeo(new THREE.BoxGeometry(2.52, 0.21, 0.16));
  const bogieBolsterGeo = regGeo(new THREE.BoxGeometry(0.50, 0.19, 1.76));
  // Standard-gauge 1.435m wheelsets with larger 0.36m radius wheels (top 0.775m flange below 0.79m car floor)
  const wheelGeo = regGeo(new THREE.CylinderGeometry(0.36, 0.36, 0.10, 12));
  wheelGeo.rotateX(Math.PI / 2);
  const flangeGeo = regGeo(new THREE.CylinderGeometry(0.405, 0.405, 0.028, 12));
  flangeGeo.rotateX(Math.PI / 2);
  const axleGeo = regGeo(new THREE.CylinderGeometry(0.065, 0.065, 1.80, 8));
  axleGeo.rotateX(Math.PI / 2);

  // Long, low bogie-to-bogie tow bar geometries (horizontal faces spaced >= 9mm from bogie bolsters/axles -> 0 coplanars)
  const towBarShaftGeo = regGeo(new THREE.BoxGeometry(STREETCAR_TOWBAR_LEN - 0.22, 0.056, 0.092));
  const towBarDraftTubeGeo = regGeo(new THREE.CylinderGeometry(0.074, 0.074, 0.86, 10));
  towBarDraftTubeGeo.rotateZ(Math.PI / 2);
  const towBarCollarGeo = regGeo(new THREE.CylinderGeometry(0.09, 0.09, 0.056, 10));
  towBarCollarGeo.rotateZ(Math.PI / 2);
  const towBarClevisGeo = regGeo(new THREE.CylinderGeometry(0.092, 0.092, 0.078, 10));
  const towBarKingpinGeo = regGeo(new THREE.CylinderGeometry(0.054, 0.054, 0.14, 10));
  const towBarNutGeo = regGeo(new THREE.CylinderGeometry(0.04, 0.04, 0.046, 8));

  // 2-DOF articulated trolley pole spanning from turret (STREETCAR_TURRET_X, 4.12) beyond rear of car to overhead wire
  const poleGeo = regGeo(new THREE.CylinderGeometry(0.02, 0.036, STREETCAR_POLE_LEN, 6));
  poleGeo.rotateZ(Math.PI / 2);
  const harpGeo = regGeo(new THREE.BoxGeometry(0.12, 0.09, 0.14));
  const trolleyWheelGeo = regGeo(new THREE.CylinderGeometry(0.062, 0.062, 0.045, 10));
  trolleyWheelGeo.rotateX(Math.PI / 2);
  const poleBaseTurretGeo = regGeo(new THREE.CylinderGeometry(0.13, 0.16, 0.12, 8));
  const ropeEyeGeo = regGeo(new THREE.CylinderGeometry(0.024, 0.024, 0.04, 6));
  const tensionRopeGeo = regGeo(new THREE.CylinderGeometry(0.013, 0.013, 1.0, 6));
  const ROPE_SPOOL_X = -BODY_HALF_X - 1.61; // -8.39
  const ROPE_SPOOL_Y = 1.44 + LIFT;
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

  function buildDoorPairsForBody(bodyPivot: THREE.Group, prefix: string): DoorPairSet[] {
    const buildBifoldPanel = (dir: -1 | 1, addAstragal: boolean): THREE.Group => {
      const panel = new THREE.Group();
      const cx = -dir * DOOR_PANEL_W * 0.5;
      const cz = DOOR_THICK * 0.5;

      const lower = new THREE.Mesh(doorLowerGeo, purpleMat);
      lower.position.set(cx, 1.095 + LIFT, cz);
      const header = new THREE.Mesh(doorHeaderGeo, whiteMat);
      header.position.set(cx, 2.675 + LIFT, cz);
      const leftStile = new THREE.Mesh(doorStileGeo, whiteMat);
      leftStile.position.set(cx - 0.171, 2.14 + LIFT, cz);
      const rightStile = new THREE.Mesh(doorStileGeo, whiteMat);
      rightStile.position.set(cx + 0.171, 2.14 + LIFT, cz);
      const glass = new THREE.Mesh(doorGlassGeo, glassMat);
      glass.position.set(cx, 2.14 + LIFT, cz);
      glass.renderOrder = 3;
      const beltTrim = new THREE.Mesh(doorBeltTrimGeo, chromeMat);
      beltTrim.position.set(cx, 1.74 + LIFT, DOOR_THICK + 0.005);

      panel.add(lower, header, leftStile, rightStile, glass, beltTrim);
      if (addAstragal) {
        const astragal = new THREE.Mesh(doorAstragalGeo, darkIronMat);
        astragal.position.set(-dir * DOOR_PANEL_W, 1.63 + LIFT, cz);
        panel.add(astragal);
      }
      return panel;
    };

    const doorPairs: DoorPairSet[] = [];
    for (const dxDoor of [STREETCAR_DOOR_FRONT_X, STREETCAR_DOOR_CENTER_X]) {
      const doorTag = dxDoor > 0 ? 'front' : 'center';
      const buildBifoldHalf = (dir: -1 | 1): BifoldDoorHalf => {
        const outerPivot = new THREE.Group();
        outerPivot.name = `${prefix}_door_${doorTag}_${dir > 0 ? 'fwd' : 'aft'}`;
        outerPivot.position.set(dxDoor + dir * (DOOR_PANEL_W * 2), 0, 1.442);

        const jambPin = new THREE.Mesh(doorHingePinGeo, darkIronMat);
        jambPin.position.set(0, 1.63 + LIFT, 0.016);
        outerPivot.add(jambPin, buildBifoldPanel(dir, false));

        const innerPivot = new THREE.Group();
        innerPivot.name = `${outerPivot.name}_inner`;
        innerPivot.position.set(-dir * DOOR_PANEL_W, 0, 0);

        const midPin = new THREE.Mesh(doorHingePinGeo, darkIronMat);
        midPin.position.set(0, 1.63 + LIFT, 0.016);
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
    return doorPairs;
  }

  function buildTowBarEndCap(name: string): THREE.Group {
    const end = new THREE.Group();
    end.name = name;
    const clevis = new THREE.Mesh(towBarClevisGeo, darkIronMat);
    const kingpin = new THREE.Mesh(towBarKingpinGeo, darkIronMat);
    kingpin.position.set(0, 0.072, 0);
    const nut = new THREE.Mesh(towBarNutGeo, brassMat);
    nut.position.set(0, -0.042, 0);
    end.add(clevis, kingpin, nut);
    return end;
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
    destSignMesh.position.set(BODY_HALF_X + 1.608, 3.04 + LIFT, 0);
    bodyPivot.add(destSignMesh);

    const doorPairs = buildDoorPairsForBody(bodyPivot, 'streetcar');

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
      activeTrackDir: 0,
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
      beamLocalY: 1.30 + LIFT,
    };
  }

  function instantiateTrailerSlot(idx: number): StreetcarTrailerSlot {
    const g = new THREE.Group();
    g.name = `streetcar_trailer_slot_${idx}`;
    const bodyPivot = new THREE.Group();
    g.add(bodyPivot);

    for (let i = 0; i < mergedTrailerBodyParts.length; i++) {
      const m = new THREE.Mesh(mergedTrailerBodyParts[i].geo, mergedTrailerBodyParts[i].mat);
      if (mergedTrailerBodyParts[i].mat === glassMat) {
        m.renderOrder = 3;
      }
      bodyPivot.add(m);
    }

    const destSignMesh = new THREE.Mesh(
      destSignGeo,
      mats.createStreetcarDestSignMaterial('WATERFRONT · PIER 54')
    );
    destSignMesh.position.set(BODY_HALF_X + 1.608, 3.04 + LIFT, 0);
    bodyPivot.add(destSignMesh);

    const doorPairs = buildDoorPairsForBody(bodyPivot, 'streetcar_trailer');

    const rearBogie = buildBogieGroup();
    const frontBogie = buildBogieGroup();
    g.add(rearBogie, frontBogie);

    // Long, low tow bar linking lead rear bogie pivot (+halfLen) to trailer front bogie pivot (-halfLen)
    const towBarGroup = new THREE.Group();
    towBarGroup.name = `streetcar_towbar_${idx}`;
    const towBarShaft = new THREE.Mesh(towBarShaftGeo, darkIronMat);
    const draftTube = new THREE.Mesh(towBarDraftTubeGeo, darkIronMat);
    const collarFwd = new THREE.Mesh(towBarCollarGeo, brassMat);
    collarFwd.position.set(0.43, 0, 0);
    const collarAft = new THREE.Mesh(towBarCollarGeo, brassMat);
    collarAft.position.set(-0.43, 0, 0);
    const towBarEndFront = buildTowBarEndCap('towbar_lead_bogie_pivot');
    towBarEndFront.position.set(STREETCAR_TOWBAR_LEN * 0.5, 0, 0);
    const towBarEndRear = buildTowBarEndCap('towbar_trailer_bogie_pivot');
    towBarEndRear.position.set(-STREETCAR_TOWBAR_LEN * 0.5, 0, 0);
    towBarGroup.add(towBarShaft, draftTube, collarFwd, collarAft, towBarEndFront, towBarEndRear);
    g.add(towBarGroup);

    g.visible = false;
    rootGroup.add(g);

    return {
      group: g,
      bodyPivot,
      rearBogie,
      frontBogie,
      doorPairs,
      destSignMesh,
      towBarGroup,
      towBarShaft,
      towBarEndFront,
      towBarEndRear,
      activeRouteIdx: 0,
      activeTrackDir: 0,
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
    };
  }

  const pool: StreetcarPoolSlot[] = [];
  const trailerPool: StreetcarTrailerSlot[] = [];
  const headlightPool: ConeLightData[] = [];
  const interiorRearLightPool: ConeLightData[] = [];
  const interiorFrontLightPool: ConeLightData[] = [];
  const trailerInteriorRearLightPool: ConeLightData[] = [];
  const trailerInteriorFrontLightPool: ConeLightData[] = [];
  const outerAng = 0.28;
  const innerAng = 0.12;
  const cosOuter = Math.cos(outerAng);
  const cosInner = Math.cos(innerAng);
  const sinOuter = Math.sin(outerAng);

  // Two dim incandescent ceiling lights (center/rear door + front ceiling) with pre-baked rigid local shell shadows
  const REAR_INT_LIGHT_LOCAL = new THREE.Vector3(STREETCAR_DOOR_CENTER_X, 2.98 + LIFT, 0);
  const FRONT_INT_LIGHT_LOCAL = new THREE.Vector3(STREETCAR_DOOR_FRONT_X, 2.98 + LIFT, 0);
  const INT_LIGHT_INNER_ANG = 1.38;
  const INT_LIGHT_OUTER_ANG = 1.72;
  const INT_LIGHT_COS_INNER = Math.cos(INT_LIGHT_INNER_ANG);
  const INT_LIGHT_COS_OUTER = Math.cos(INT_LIGHT_OUTER_ANG);
  const INT_LIGHT_SIN_OUTER = Math.sin(INT_LIGHT_OUTER_ANG);
  const INT_LIGHT_RANGE = 14.5;
  const INT_LIGHT_COLOR = 0xffdf9e;
  const INT_LIGHT_INTENSITY = 0.063;

  const shellOccluders: StaticOccluderRecord[] = [];
  const moonShellOccluders: StaticOccluderRecord[] = [];
  const _occQuat = new THREE.Quaternion();
  const _occScale = new THREE.Vector3();
  const _occPos = new THREE.Vector3();
  const _occUp = new THREE.Vector3(0, 1, 0);
  const pushLocalBoxOcc = (
    target: StaticOccluderRecord[],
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
    target.push(buildStaticOccluderRecord({ template: UNIT_BOX_OCCLUDER, matrix }));
  };

  // Watertight roof stadium slab for interior lights (y = 3.48..3.76)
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
      template: createExtrudedPolygonOccluderTemplate(roofContour, 3.24 + LIFT, 3.52 + LIFT),
      matrix: new THREE.Matrix4(),
    })
  );

  // Main interior floor + 3 right bays outside doorways + semicircular end floors + doorway stepwell treads/risers
  pushLocalBoxOcc(shellOccluders, 13.58, 0.20, 2.04, 0, 0.54 + LIFT, -0.40);
  for (const [x0, x1] of [
    [-6.79, STREETCAR_DOOR_CENTER_X - 0.81],
    [STREETCAR_DOOR_CENTER_X + 0.81, STREETCAR_DOOR_FRONT_X - 0.81],
    [STREETCAR_DOOR_FRONT_X + 0.81, 6.79],
  ] as Array<[number, number]>) {
    pushLocalBoxOcc(shellOccluders, x1 - x0, 0.20, 0.82, (x0 + x1) * 0.5, 0.54 + LIFT, 1.02);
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
      template: createExtrudedPolygonOccluderTemplate(frontFloorSemi, 0.44 + LIFT, 0.64 + LIFT),
      matrix: new THREE.Matrix4(),
    }),
    buildStaticOccluderRecord({
      template: createExtrudedPolygonOccluderTemplate(rearFloorSemi, 0.44 + LIFT, 0.64 + LIFT),
      matrix: new THREE.Matrix4(),
    })
  );
  for (const dxDoor of [STREETCAR_DOOR_FRONT_X, STREETCAR_DOOR_CENTER_X]) {
    pushLocalBoxOcc(shellOccluders, 1.62, 0.07, 0.39, dxDoor, 0.345, 1.245);
    pushLocalBoxOcc(shellOccluders, 1.62, 0.07, 0.39, dxDoor, 0.595, 0.84);
    pushLocalBoxOcc(shellOccluders, 1.60, 0.25, 0.04, dxDoor, 0.71, 0.63);
    pushLocalBoxOcc(shellOccluders, 1.60, 0.24, 0.04, dxDoor, 0.47, 1.042);
  }

  // Straight & curved upper letterboard / brow (y = 3.06..3.50)
  pushLocalBoxOcc(shellOccluders, 13.60, 0.44, 0.12, 0, 3.04 + LIFT, -1.44);
  pushLocalBoxOcc(shellOccluders, 13.60, 0.44, 0.12, 0, 3.04 + LIFT, 1.44);
  const prowSegDegs = [-81, -63, -45, -27, -9, 9, 27, 45, 63, 81];
  for (let k = 0; k < prowSegDegs.length; k++) {
    const th = (prowSegDegs[k] * Math.PI) / 180;
    const cosT = Math.cos(th);
    const sinT = Math.sin(th);
    pushLocalBoxOcc(shellOccluders, 0.14, 0.44, 0.54, BODY_HALF_X + 1.44 * cosT, 3.04 + LIFT, 1.44 * sinT, -th);
    pushLocalBoxOcc(shellOccluders, 0.14, 0.44, 0.54, -BODY_HALF_X - 1.44 * cosT, 3.04 + LIFT, 1.44 * sinT, th);
    // Curved lower purple apron (y = 0.68..1.98)
    pushLocalBoxOcc(shellOccluders, 0.14, 1.30, 0.54, BODY_HALF_X + 1.44 * cosT, 1.09 + LIFT, 1.44 * sinT, -th);
    pushLocalBoxOcc(shellOccluders, 0.14, 1.30, 0.54, -BODY_HALF_X - 1.44 * cosT, 1.09 + LIFT, 1.44 * sinT, th);
  }

  // Straight lower purple flanks (left uninterrupted, right split cleanly around open doorways)
  pushLocalBoxOcc(shellOccluders, 13.60, 1.30, 0.12, 0, 1.09 + LIFT, -1.44);
  for (const [x0, x1] of [
    [-6.80, STREETCAR_DOOR_CENTER_X - 0.81],
    [STREETCAR_DOOR_CENTER_X + 0.81, STREETCAR_DOOR_FRONT_X - 0.81],
    [STREETCAR_DOOR_FRONT_X + 0.81, 6.80],
  ] as Array<[number, number]>) {
    pushLocalBoxOcc(shellOccluders, x1 - x0, 1.30, 0.12, (x0 + x1) * 0.5, 1.09 + LIFT, 1.44);
  }

  // Window piers, right-side door jambs & curved front/rear window mullions (open windows & doorways left unoccluded)
  for (const px of [-6.58, -4.92, -3.26, -1.60, 0.94, 2.60, 4.26, 6.60]) {
    pushLocalBoxOcc(shellOccluders, 0.28, 1.12, 0.10, px, 2.28 + LIFT, -1.435);
    const inCenterDoor = px > STREETCAR_DOOR_CENTER_X - 0.92 && px < STREETCAR_DOOR_CENTER_X + 0.92;
    const inFrontDoor = px > STREETCAR_DOOR_FRONT_X - 0.92 && px < STREETCAR_DOOR_FRONT_X + 0.92;
    if (!inCenterDoor && !inFrontDoor) {
      pushLocalBoxOcc(shellOccluders, 0.28, 1.12, 0.10, px, 2.28 + LIFT, 1.435);
    }
  }
  for (const dxDoor of [STREETCAR_DOOR_FRONT_X, STREETCAR_DOOR_CENTER_X]) {
    for (const sgn of [-1, 1] as const) {
      pushLocalBoxOcc(shellOccluders, 0.10, 2.38, 0.15, dxDoor + sgn * 0.86, 1.635 + LIFT, 1.435);
    }
  }
  pushLocalBoxOcc(shellOccluders, 0.10, 1.12, 0.14, BODY_HALF_X + 1.435, 2.28 + LIFT, 0);
  for (const side of [-1, 1] as const) {
    for (const [angDeg, wPost] of [
      [44, 0.14],
      [82, 0.13],
    ] as Array<[number, number]>) {
      const thP = side * ((angDeg * Math.PI) / 180);
      pushLocalBoxOcc(
        shellOccluders,
        0.10,
        1.12,
        wPost,
        BODY_HALF_X + 1.435 * Math.cos(thP),
        2.28 + LIFT,
        1.435 * Math.sin(thP),
        -thP
      );
    }
    for (const angDeg of [28, 78]) {
      const thR = side * ((angDeg * Math.PI) / 180);
      pushLocalBoxOcc(
        shellOccluders,
        0.10,
        1.12,
        0.14,
        -BODY_HALF_X - 1.435 * Math.cos(thR),
        2.28 + LIFT,
        1.435 * Math.sin(thR),
        thR
      );
    }
  }

  // Strictly inset hollow occluder shell for global moonlight & exterior cone lights:
  // outer faces sit 3.5-6cm inside visual roof/flanks/floor so lit exterior skin never self-shadows,
  // while windows remain open so sunlight/moonlight streams into the cabin floor and seats.
  const makeStadiumContour = (xMin: number, xMax: number, r: number, segs = 7): Array<{ x: number; y: number }> => {
    const pts: Array<{ x: number; y: number }> = [];
    for (let i = 0; i <= segs; i++) {
      const th = -Math.PI * 0.5 + (Math.PI * i) / segs;
      pts.push({ x: xMax + r * Math.cos(th), y: r * Math.sin(th) });
    }
    for (let i = 0; i <= segs; i++) {
      const th = Math.PI * 0.5 + (Math.PI * i) / segs;
      pts.push({ x: xMin + r * Math.cos(th), y: r * Math.sin(th) });
    }
    return pts;
  };
  moonShellOccluders.push(
    buildStaticOccluderRecord({
      template: createExtrudedPolygonOccluderTemplate(makeStadiumContour(-6.75, 6.75, 1.40, 7), 3.49, 3.66),
      matrix: new THREE.Matrix4(),
    }),
    buildStaticOccluderRecord({
      template: createExtrudedPolygonOccluderTemplate(makeStadiumContour(-6.41, 6.41, 1.06, 7), 3.65, 3.82),
      matrix: new THREE.Matrix4(),
    }),
    buildStaticOccluderRecord({
      template: createExtrudedPolygonOccluderTemplate(makeStadiumContour(-5.96, 5.48, 0.69, 6), 3.81, 3.98),
      matrix: new THREE.Matrix4(),
    })
  );
  // Inset cabin floor (top 0.835 is 4.5cm below visible wood floor & runner so moonbeams hitting the aisle don't self-shadow)
  pushLocalBoxOcc(moonShellOccluders, 13.48, 0.13, 2.02, 0, 0.77, -0.40);
  for (const [x0, x1] of [
    [-6.76, STREETCAR_DOOR_CENTER_X - 0.86],
    [STREETCAR_DOOR_CENTER_X + 0.86, STREETCAR_DOOR_FRONT_X - 0.86],
    [STREETCAR_DOOR_FRONT_X + 0.86, 6.76],
  ] as Array<[number, number]>) {
    pushLocalBoxOcc(moonShellOccluders, x1 - x0, 0.13, 0.80, (x0 + x1) * 0.5, 0.77, 1.00);
  }
  const moonFrontSemi: Array<{ x: number; y: number }> = [];
  const moonRearSemi: Array<{ x: number; y: number }> = [];
  for (let i = 0; i <= 7; i++) {
    const th = -Math.PI * 0.5 + (Math.PI * i) / 7;
    moonFrontSemi.push({ x: 6.74 + 1.40 * Math.cos(th), y: 1.40 * Math.sin(th) });
    moonRearSemi.push({ x: -6.74 - 1.40 * Math.cos(th), y: 1.40 * Math.sin(th) });
  }
  moonShellOccluders.push(
    buildStaticOccluderRecord({
      template: createExtrudedPolygonOccluderTemplate(moonFrontSemi, 0.705, 0.835),
      matrix: new THREE.Matrix4(),
    }),
    buildStaticOccluderRecord({
      template: createExtrudedPolygonOccluderTemplate(moonRearSemi, 0.705, 0.835),
      matrix: new THREE.Matrix4(),
    })
  );
  for (const dxDoor of [STREETCAR_DOOR_FRONT_X, STREETCAR_DOOR_CENTER_X]) {
    pushLocalBoxOcc(moonShellOccluders, 1.58, 0.05, 0.36, dxDoor, 0.34, 1.245);
    pushLocalBoxOcc(moonShellOccluders, 1.58, 0.05, 0.36, dxDoor, 0.59, 0.84);
    pushLocalBoxOcc(moonShellOccluders, 1.56, 0.22, 0.03, dxDoor, 0.71, 0.63);
    pushLocalBoxOcc(moonShellOccluders, 1.56, 0.22, 0.03, dxDoor, 0.47, 1.042);
  }
  // Inset straight & curved lower flanks + upper letterboards (|z|=1.405, r=1.405, thickness 0.05 -> >=3.6cm inside outer skin)
  pushLocalBoxOcc(moonShellOccluders, 13.52, 1.24, 0.05, 0, 1.325, -1.405);
  pushLocalBoxOcc(moonShellOccluders, 13.52, 0.43, 0.05, 0, 3.305, -1.405);
  pushLocalBoxOcc(moonShellOccluders, 13.52, 0.43, 0.05, 0, 3.305, 1.405);
  for (const [x0, x1] of [
    [-6.78, STREETCAR_DOOR_CENTER_X - 0.835],
    [STREETCAR_DOOR_CENTER_X + 0.835, STREETCAR_DOOR_FRONT_X - 0.835],
    [STREETCAR_DOOR_FRONT_X + 0.835, 6.78],
  ] as Array<[number, number]>) {
    pushLocalBoxOcc(moonShellOccluders, x1 - x0, 1.24, 0.05, (x0 + x1) * 0.5, 1.325, 1.405);
  }
  const moonCurveDegs = [-78.75, -56.25, -33.75, -11.25, 11.25, 33.75, 56.25, 78.75];
  for (let k = 0; k < moonCurveDegs.length; k++) {
    const th = (moonCurveDegs[k] * Math.PI) / 180;
    const cosT = Math.cos(th);
    const sinT = Math.sin(th);
    pushLocalBoxOcc(moonShellOccluders, 0.05, 1.24, 0.58, BODY_HALF_X + 1.405 * cosT, 1.325, 1.405 * sinT, -th);
    pushLocalBoxOcc(moonShellOccluders, 0.05, 1.24, 0.58, -BODY_HALF_X - 1.405 * cosT, 1.325, 1.405 * sinT, th);
    pushLocalBoxOcc(moonShellOccluders, 0.05, 0.43, 0.58, BODY_HALF_X + 1.405 * cosT, 3.305, 1.405 * sinT, -th);
    pushLocalBoxOcc(moonShellOccluders, 0.05, 0.43, 0.58, -BODY_HALF_X - 1.405 * cosT, 3.305, 1.405 * sinT, th);
  }
  // Inset window piers, door jambs & front/rear mullions (y = 1.93..3.11 -> open windows remain clear for moonlight!)
  for (const px of [-6.58, -4.92, -3.26, -1.60, 0.94, 2.60, 4.26, 6.60]) {
    pushLocalBoxOcc(moonShellOccluders, 0.24, 1.18, 0.05, px, 2.52, -1.405);
    const inCenterDoor = px > STREETCAR_DOOR_CENTER_X - 0.92 && px < STREETCAR_DOOR_CENTER_X + 0.92;
    const inFrontDoor = px > STREETCAR_DOOR_FRONT_X - 0.92 && px < STREETCAR_DOOR_FRONT_X + 0.92;
    if (!inCenterDoor && !inFrontDoor) {
      pushLocalBoxOcc(moonShellOccluders, 0.24, 1.18, 0.05, px, 2.52, 1.405);
    }
  }
  for (const dxDoor of [STREETCAR_DOOR_FRONT_X, STREETCAR_DOOR_CENTER_X]) {
    for (const sgn of [-1, 1] as const) {
      pushLocalBoxOcc(moonShellOccluders, 0.08, 2.42, 0.09, dxDoor + sgn * 0.86, 1.915, 1.425);
    }
  }
  pushLocalBoxOcc(moonShellOccluders, 0.05, 1.18, 0.11, BODY_HALF_X + 1.405, 2.52, 0);
  for (const side of [-1, 1] as const) {
    for (const [angDeg, wPost] of [
      [44, 0.11],
      [82, 0.10],
    ] as Array<[number, number]>) {
      const thP = side * ((angDeg * Math.PI) / 180);
      pushLocalBoxOcc(
        moonShellOccluders,
        0.05,
        1.18,
        wPost,
        BODY_HALF_X + 1.405 * Math.cos(thP),
        2.52,
        1.405 * Math.sin(thP),
        -thP
      );
    }
    for (const angDeg of [28, 78]) {
      const thR = side * ((angDeg * Math.PI) / 180);
      pushLocalBoxOcc(
        moonShellOccluders,
        0.05,
        1.18,
        0.11,
        -BODY_HALF_X - 1.405 * Math.cos(thR),
        2.52,
        1.405 * Math.sin(thR),
        thR
      );
    }
  }

  // Far-distance rounded stadium hull occluder (inset 8cm so distant cars have no square-box corner shadows)
  const farHullOccluder = createExtrudedPolygonOccluderTemplate(makeStadiumContour(-6.75, 6.75, 1.42, 6), 0.72, 3.66);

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

  // Dynamic bifold panel occluders (inset 4mm in thickness; lower panel + header + stiles leave 0.28m door windows open)
  const createBifoldDoorPanelOccluder = (dir: -1 | 1): OccluderTemplate => {
    const pos: number[] = [];
    const idx: number[] = [];
    const cx = -dir * DOOR_PANEL_W * 0.5;
    const cz = DOOR_THICK * 0.5;
    const occThick = DOOR_THICK - 0.008;
    appendBoxToRaw(pos, idx, DOOR_PANEL_W + 0.004, 1.29, occThick, cx, 1.095 + LIFT, cz);
    appendBoxToRaw(pos, idx, DOOR_PANEL_W + 0.004, 0.27, occThick, cx, 2.675 + LIFT, cz);
    appendBoxToRaw(pos, idx, 0.064, 0.804, occThick, cx - 0.171, 2.14 + LIFT, cz);
    appendBoxToRaw(pos, idx, 0.064, 0.804, occThick, cx + 0.171, 2.14 + LIFT, cz);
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

  for (let i = 0; i < STREETCAR_TRAILER_POOL_SIZE; i++) {
    const trSlot = instantiateTrailerSlot(i);
    trailerPool.push(trSlot);
    trailerInteriorRearLightPool.push({
      id: `streetcar_tr_int_rear_${i}`,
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
      staticShadowMatrix: trSlot.bodyMatrixWorld,
    });
    trailerInteriorFrontLightPool.push({
      id: `streetcar_tr_int_front_${i}`,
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
      staticShadowMatrix: trSlot.bodyMatrixWorld,
    });
  }

  const makeEvalScratch = (): StreetcarEvalState => ({
    routeIdx: 0,
    trackDir: 0,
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
    hasTrailer: false,
    isTrailer: false,
  });

  const _evalScratch = makeEvalScratch();
  const _trailerEvalScratch = makeEvalScratch();
  const _boardLeadScratch = makeEvalScratch();
  const _boardTrailerScratch = makeEvalScratch();
  const _sphereScratch = new THREE.Sphere();
  const _forwardVecScratch = new THREE.Vector3();
  const _rightVecScratch = new THREE.Vector3();
  const _ropeDirScratch = new THREE.Vector3();
  const _upAxis = new THREE.Vector3(0, 1, 0);

  interface CandidateCar {
    route: StreetcarRouteData;
    trackDir: StreetcarTrackDir;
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
    for (let i = 0; i < STREETCAR_TRAILER_POOL_SIZE; i++) {
      trailerPool[i].group.visible = false;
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

    // Step streetcar-vs-streetcar collision avoidance before sampling any car this frame
    network.setTrafficFocus(playerPos.x, playerPos.z);
    network.advanceTraffic(elapsed);

    if (options?.hideForHotel) {
      return status;
    }

    const lagCarIds = Math.ceil(network.getMaxTrafficDelay() / STREETCAR_HEADWAY);
    const playerBx = Math.round(playerPos.x / GRID_STEP);
    const playerBz = Math.round(playerPos.z / GRID_STEP);
    const centerRouteIdx = Math.round(playerBx / STREETCAR_ROUTE_SPACING);

    _forwardVecScratch.set(-Math.sin(playerYaw), 0, -Math.cos(playerYaw)).normalize();
    _rightVecScratch.set(Math.cos(playerYaw), 0, -Math.sin(playerYaw)).normalize();

    const candidates: CandidateCar[] = [];
    let candIdx = 0;

    for (let rk = centerRouteIdx - 2; rk <= centerRouteIdx + 2; rk++) {
      if (!isStreetcarRouteActive(rk)) continue;
      const route = network.getRoute(rk, Math.min(-48, playerBz - 8));
      if (
        playerPos.x < route.minWorldX - 240 ||
        playerPos.x > route.maxWorldX + 240 ||
        playerPos.z > route.maxWorldZ + 220 ||
        playerPos.z < route.minWorldZ - 220
      ) {
        continue;
      }

      for (const trackDir of [0, 1] as const) {
        const track = route.tracks[trackDir];
        const firstT = track.stops[0]?.arriveT ?? -500;
        const lastT = track.stops[track.stops.length - 1]?.departT ?? 500;
        // Braked streetcars lag their timetable, keeping older car ids in service a little longer
        const minCarId =
          Math.floor((elapsed + track.phaseOffset - lastT) / STREETCAR_HEADWAY) - 1 - lagCarIds;
        const maxCarId = Math.ceil((elapsed + track.phaseOffset - firstT) / STREETCAR_HEADWAY) + 1;

        for (let carId = minCarId; carId <= maxCarId; carId++) {
          if (candIdx >= _candidatePool.length) {
            _candidatePool.push(makeEvalScratch());
          }
          const st = network.evalStreetcarById(route, trackDir, carId, elapsed, _candidatePool[candIdx]);
          if (!st) continue;

          const dx = st.centerX - playerPos.x;
          const dy = st.centerY + 1.8 - playerPos.y;
          const dz = st.centerZ - playerPos.z;
          const leadDistSq = dx * dx + dz * dz + dy * dy * 0.4;
          let effDistSq = leadDistSq;
          let trPreview: StreetcarEvalState | null = null;
          if (st.hasTrailer && leadDistSq <= 285 * 285) {
            trPreview = network.evalStreetcarTrailerById(
              route,
              trackDir,
              carId,
              elapsed,
              _trailerEvalScratch,
              st
            );
            if (trPreview) {
              const tdx = trPreview.centerX - playerPos.x;
              const tdy = trPreview.centerY + 1.8 - playerPos.y;
              const tdz = trPreview.centerZ - playerPos.z;
              const trDistSq = tdx * tdx + tdz * tdz + tdy * tdy * 0.4;
              if (trDistSq < effDistSq) effDistSq = trDistSq;
            }
          }
          if (effDistSq > 260 * 260) continue;

          const sampleAudioFor = (carSt: StreetcarEvalState) => {
            const adx = carSt.centerX - playerPos.x;
            const ady = carSt.centerY + 1.8 - playerPos.y;
            const adz = carSt.centerZ - playerPos.z;
            const dist = Math.sqrt(adx * adx + adz * adz + ady * ady);
            if (dist < status.nearestDist) {
              status.nearestDist = dist;
              const invD = Math.max(1e-4, dist);
              status.pan = THREE.MathUtils.clamp(
                (adx * _rightVecScratch.x + adz * _rightVecScratch.z) / invD,
                -1,
                1
              );
              const prox = THREE.MathUtils.clamp(1 - dist / 85, 0, 1);
              const sp = THREE.MathUtils.clamp(carSt.speedNorm, 0, 1);
              status.rumbleIntensity = prox * prox * (0.28 + 0.72 * sp);
              status.clackIntensity = prox * sp;
            }

            if (carSt.maxCurvature > 0.005 && carSt.speedNorm > 0.04) {
              const proxC = THREE.MathUtils.clamp(1 - dist / 95, 0, 1);
              const curv = THREE.MathUtils.clamp(carSt.maxCurvature * 14.0, 0, 1);
              const spC = THREE.MathUtils.clamp(carSt.speedNorm * 1.1, 0, 1);
              const sq = proxC * curv * spC * 0.58;
              const gr = proxC * curv * spC * 0.72;
              if (sq > status.curveSqueal) {
                status.curveSqueal = sq;
                status.curveGrind = gr;
                status.curvePan = THREE.MathUtils.clamp(
                  (adx * _rightVecScratch.x + adz * _rightVecScratch.z) / Math.max(1, dist),
                  -1,
                  1
                );
              }
            }
          };
          sampleAudioFor(st);
          if (trPreview) sampleAudioFor(trPreview);

          _sphereScratch.center.set(st.centerX, st.centerY + 2.05, st.centerZ);
          _sphereScratch.radius = 11.5;
          let inFrustum = effDistSq <= 72 * 72 || frustum.intersectsSphere(_sphereScratch);
          if (!inFrustum && trPreview) {
            _sphereScratch.center.set(trPreview.centerX, trPreview.centerY + 2.05, trPreview.centerZ);
            _sphereScratch.radius = 11.5;
            inFrustum = frustum.intersectsSphere(_sphereScratch);
          }
          if (!inFrustum) {
            continue;
          }

          candIdx++;
          candidates.push({ route, trackDir, carId, distSq: effDistSq, state: st });
        }
      }
    }

    candidates.sort((a, b) => a.distSq - b.distSq);
    const activeCount = Math.min(STREETCAR_POOL_SIZE, candidates.length);
    let trailerPtr = 0;

    for (let i = 0; i < activeCount; i++) {
      const c = candidates[i];
      const st = c.state;
      const slot = pool[i];

      slot.group.visible = true;
      slot.activeRouteIdx = st.routeIdx;
      slot.activeTrackDir = st.trackDir;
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

      // Coupled trailer car (1/4 of streetcars): no headlight, no trolley pole, doors synced with lead car,
      // pulled via long, low tow bar linking lead rear bogie pivot to trailer front bogie pivot.
      if (st.hasTrailer && trailerPtr < STREETCAR_TRAILER_POOL_SIZE) {
        const trSt = network.evalStreetcarTrailerById(
          c.route,
          c.trackDir,
          c.carId,
          elapsed,
          _trailerEvalScratch,
          st
        );
        if (trSt) {
          const trSlot = trailerPool[trailerPtr++];
          trSlot.group.visible = true;
          trSlot.activeRouteIdx = trSt.routeIdx;
          trSlot.activeTrackDir = trSt.trackDir;
          trSlot.activeCarId = trSt.carId;
          trSlot.lastDoorOpen = trSt.doorOpen;
          trSlot.speedMps = trSt.speedMps;
          trSlot.centerX = trSt.centerX;
          trSlot.centerY = trSt.centerY;
          trSlot.centerZ = trSt.centerZ;
          trSlot.fwdX = trSt.fwdX;
          trSlot.fwdZ = trSt.fwdZ;
          trSlot.sideX = trSt.sideX;
          trSlot.sideZ = trSt.sideZ;

          trSlot.bodyPivot.position.set(trSt.centerX, trSt.centerY, trSt.centerZ);
          trSlot.bodyPivot.rotation.order = 'YXZ';
          trSlot.bodyPivot.rotation.set(trSt.rollRad, trSt.yaw, trSt.pitchRad);

          trSlot.rearBogie.position.set(trSt.rearBogie.x, trSt.rearBogie.y, trSt.rearBogie.z);
          trSlot.rearBogie.rotation.y = Math.atan2(-trSt.rearBogie.tz, trSt.rearBogie.tx);
          trSlot.frontBogie.position.set(trSt.frontBogie.x, trSt.frontBogie.y, trSt.frontBogie.z);
          trSlot.frontBogie.rotation.y = Math.atan2(-trSt.frontBogie.tz, trSt.frontBogie.tx);

          // Synchronize trailer doors with lead car doors
          for (let d = 0; d < trSlot.doorPairs.length; d++) {
            const dp = trSlot.doorPairs[d];
            dp.frontBifold.outerPivot.rotation.y = foldAngle;
            dp.frontBifold.innerPivot.rotation.y = -2 * foldAngle;
            dp.rearBifold.outerPivot.rotation.y = -foldAngle;
            dp.rearBifold.innerPivot.rotation.y = 2 * foldAngle;
          }

          if (trSlot.destSignMesh.material !== wantDestMat) {
            trSlot.destSignMesh.material = wantDestMat;
          }

          // Align long, low tow bar directly between lead rear bogie pivot and trailer front bogie pivot
          const tbDx = st.rearBogie.x - trSt.frontBogie.x;
          const tbDy = st.rearBogie.y - trSt.frontBogie.y;
          const tbDz = st.rearBogie.z - trSt.frontBogie.z;
          const tbHoriz = Math.max(1e-4, Math.hypot(tbDx, tbDz));
          const tbLen = Math.max(0.5, Math.hypot(tbHoriz, tbDy));
          trSlot.towBarGroup.position.set(
            (st.rearBogie.x + trSt.frontBogie.x) * 0.5,
            (st.rearBogie.y + trSt.frontBogie.y) * 0.5 + STREETCAR_TOWBAR_Y,
            (st.rearBogie.z + trSt.frontBogie.z) * 0.5
          );
          trSlot.towBarGroup.rotation.order = 'YXZ';
          trSlot.towBarGroup.rotation.set(
            0,
            Math.atan2(-tbDz, tbDx),
            Math.atan2(tbDy, tbHoriz)
          );
          trSlot.towBarShaft.scale.set(
            Math.max(0.1, (tbLen - 0.22) / (STREETCAR_TOWBAR_LEN - 0.22)),
            1,
            1
          );
          trSlot.towBarEndFront.position.x = tbLen * 0.5;
          trSlot.towBarEndRear.position.x = -tbLen * 0.5;

          trSlot.group.updateMatrixWorld(true);
          trSlot.bodyMatrixWorld.copy(trSlot.bodyPivot.matrixWorld);
        }
      }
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
    const pushCarInteriorLights = (
      m: number[],
      rLight: ConeLightData,
      fLight: ConeLightData
    ) => {
      rLight.origin.set(
        m[0] * lxRear + m[4] * ly + m[12],
        m[1] * lxRear + m[5] * ly + m[13],
        m[2] * lxRear + m[6] * ly + m[14]
      );
      rLight.direction.set(-m[4], -m[5], -m[6]).normalize();

      fLight.origin.set(
        m[0] * lxFront + m[4] * ly + m[12],
        m[1] * lxFront + m[5] * ly + m[13],
        m[2] * lxFront + m[6] * ly + m[14]
      );
      fLight.direction.set(-m[4], -m[5], -m[6]).normalize();

      out.push(rLight, fLight);
    };

    for (let i = 0; i < STREETCAR_POOL_SIZE; i++) {
      const slot = pool[i];
      if (!slot.group.visible) continue;
      pushCarInteriorLights(
        slot.bodyMatrixWorld.elements,
        interiorRearLightPool[i],
        interiorFrontLightPool[i]
      );
    }
    for (let i = 0; i < STREETCAR_TRAILER_POOL_SIZE; i++) {
      const trSlot = trailerPool[i];
      if (!trSlot.group.visible) continue;
      pushCarInteriorLights(
        trSlot.bodyMatrixWorld.elements,
        trailerInteriorRearLightPool[i],
        trailerInteriorFrontLightPool[i]
      );
    }
  }

  function getStreetcarStateById(
    routeIdx: number,
    trackDir: StreetcarTrackDir,
    carId: number,
    elapsed: number,
    out?: StreetcarEvalState,
    isTrailer = false
  ): StreetcarEvalState | null {
    network.advanceTraffic(elapsed);
    const route = network.getRoute(routeIdx);
    if (isTrailer) {
      return network.evalStreetcarTrailerById(route, trackDir, carId, elapsed, out);
    }
    return network.evalStreetcarById(route, trackDir, carId, elapsed, out);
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
    network.advanceTraffic(elapsed);
    const lagCarIds = Math.ceil(network.getMaxTrafficDelay() / STREETCAR_HEADWAY);
    const centerRouteIdx = Math.round(Math.round(px / GRID_STEP) / STREETCAR_ROUTE_SPACING);
    let best: StreetcarEvalState | null = null;
    let bestDistSq = 14.5 * 14.5;

    const requiredMinSz = Math.min(-16, Math.round(pz / GRID_STEP) - 10);
    for (let rk = centerRouteIdx - 1; rk <= centerRouteIdx + 1; rk++) {
      if (!isStreetcarRouteActive(rk)) continue;
      const route = network.getRoute(rk, requiredMinSz);
      for (const trackDir of [0, 1] as const) {
        const track = route.tracks[trackDir];
        for (let s = 0; s < track.stops.length; s++) {
          const stop = track.stops[s];
          const sdx = px - stop.x;
          const sdz = pz - stop.z;
          // Widen stop pre-filter to 34m so players standing beside a coupled trailer's open doors can board
          if (sdx * sdx + sdz * sdz > 34.0 * 34.0) continue;

          const approxCarId = network.getFirstCarIdAtTime(track, elapsed, stop.q);
          for (let cid = approxCarId - 1 - lagCarIds; cid <= approxCarId + 1; cid++) {
            const candidate = network.evalStreetcarById(
              route,
              trackDir,
              cid,
              elapsed,
              _boardLeadScratch
            );
            if (!candidate || candidate.doorOpen < 0.42) continue;
            const dSq = (px - candidate.centerX) ** 2 + (pz - candidate.centerZ) ** 2;
            if (dSq < bestDistSq) {
              bestDistSq = dSq;
              best = network.evalStreetcarById(route, trackDir, cid, elapsed, out);
            }
            if (streetcarHasTrailer(route.routeIdx, trackDir, cid)) {
              const trCand = network.evalStreetcarTrailerById(
                route,
                trackDir,
                cid,
                elapsed,
                _boardTrailerScratch,
                candidate
              );
              if (trCand) {
                const trDistSq = (px - trCand.centerX) ** 2 + (pz - trCand.centerZ) ** 2;
                if (trDistSq < bestDistSq) {
                  bestDistSq = trDistSq;
                  best = network.evalStreetcarTrailerById(
                    route,
                    trackDir,
                    cid,
                    elapsed,
                    out,
                    candidate
                  );
                }
              }
            }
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
    if (footY < -0.4 || footY > 4.35) {
      return { x, z, hit: false, bounced: false, impulseX: 0, impulseZ: 0, bounceSide: 0 };
    }
    let rx = x;
    let rz = z;
    let hit = false;
    let bounced = false;
    let impulseX = 0;
    let impulseZ = 0;
    let bounceSide: -1 | 0 | 1 = 0;

    const testSlotCollision = (slot: {
      group: THREE.Group;
      centerX: number;
      centerY: number;
      centerZ: number;
      fwdX: number;
      fwdZ: number;
      sideX: number;
      sideZ: number;
      lastDoorOpen: number;
      speedMps: number;
    }) => {
      if (!slot.group.visible) return;
      if (footY < slot.centerY - 0.5 || footY > slot.centerY + 4.25) return;

      const dx = rx - slot.centerX;
      const dz = rz - slot.centerZ;
      if (dx * dx + dz * dz > 11.5 * 11.5) return;

      const relAlong = dx * slot.fwdX + dz * slot.fwdZ;
      const relLat = dx * slot.sideX + dz * slot.sideZ;

      const halfAlong = STREETCAR_CAR_HALF_LEN + radius;
      const halfLat = STREETCAR_CAR_HALF_WIDTH + radius;

      if (Math.abs(relAlong) < halfAlong && Math.abs(relLat) < halfLat) {
        // Allow stepping cleanly into open right-side doorways (+Z) when stopped with doors open
        const openDoorCenter =
          relLat > 0.45 ? isOpenDoorAt(relAlong, slot.lastDoorOpen) : null;
        if (openDoorCenter !== null && Math.abs(relAlong - openDoorCenter) <= 0.56) {
          return;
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
    };

    for (let i = 0; i < STREETCAR_POOL_SIZE; i++) {
      testSlotCollision(pool[i]);
    }
    for (let i = 0; i < STREETCAR_TRAILER_POOL_SIZE; i++) {
      testSlotCollision(trailerPool[i]);
    }
    return { x: rx, z: rz, hit, bounced, impulseX, impulseZ, bounceSide };
  }

  // Dynamic shadow volume extrusion using inset hollow interior shell + dynamic bifold doors (near)
  // and rounded inset stadium hull (far), so moonlight enters windows/open doors without self-shadowing exterior flanks/roof.
  const _occWorldMat = new THREE.Matrix4();
  const moonShellMaxFloats = moonShellOccluders.reduce(
    (sum, rec) => sum + rec.template.maxOutputTriangles * 9,
    0
  );
  const doorPairMaxFloats =
    2 * (doorPanelOccFwd.maxOutputTriangles + doorPanelOccAft.maxOutputTriangles) * 9;

  const appendDoorPairPanelsPerspective = (
    slot: { doorPairs: DoorPairSet[] },
    origin: THREE.Vector3,
    extrudeDist: number,
    bias: number,
    buf: Float32Array,
    ptr: number
  ): number => {
    for (let d = 0; d < slot.doorPairs.length; d++) {
      const dp = slot.doorPairs[d];
      ptr = extrudePerspectiveIntoBuffer(
        doorPanelOccFwd,
        dp.frontBifold.outerPivot.matrixWorld,
        origin,
        extrudeDist,
        bias,
        buf,
        ptr
      );
      ptr = extrudePerspectiveIntoBuffer(
        doorPanelOccFwd,
        dp.frontBifold.innerPivot.matrixWorld,
        origin,
        extrudeDist,
        bias,
        buf,
        ptr
      );
      ptr = extrudePerspectiveIntoBuffer(
        doorPanelOccAft,
        dp.rearBifold.outerPivot.matrixWorld,
        origin,
        extrudeDist,
        bias,
        buf,
        ptr
      );
      ptr = extrudePerspectiveIntoBuffer(
        doorPanelOccAft,
        dp.rearBifold.innerPivot.matrixWorld,
        origin,
        extrudeDist,
        bias,
        buf,
        ptr
      );
    }
    return ptr;
  };

  const appendDoorPairPanelsDirectional = (
    slot: { doorPairs: DoorPairSet[] },
    lightDir: THREE.Vector3,
    extrudeDist: number,
    bias: number,
    buf: Float32Array,
    ptr: number
  ): number => {
    for (let d = 0; d < slot.doorPairs.length; d++) {
      const dp = slot.doorPairs[d];
      ptr = extrudeTemplateIntoBuffer(
        doorPanelOccFwd,
        dp.frontBifold.outerPivot.matrixWorld,
        lightDir,
        extrudeDist,
        bias,
        buf,
        ptr
      );
      ptr = extrudeTemplateIntoBuffer(
        doorPanelOccFwd,
        dp.frontBifold.innerPivot.matrixWorld,
        lightDir,
        extrudeDist,
        bias,
        buf,
        ptr
      );
      ptr = extrudeTemplateIntoBuffer(
        doorPanelOccAft,
        dp.rearBifold.outerPivot.matrixWorld,
        lightDir,
        extrudeDist,
        bias,
        buf,
        ptr
      );
      ptr = extrudeTemplateIntoBuffer(
        doorPanelOccAft,
        dp.rearBifold.innerPivot.matrixWorld,
        lightDir,
        extrudeDist,
        bias,
        buf,
        ptr
      );
    }
    return ptr;
  };

  const appendShadowOccluders: DynamicTrainOccluderAppender = (
    cone,
    extrudeDist,
    bias,
    getBuffer,
    ptr
  ) => {
    const detailDistSq = 45 * 45;
    const appendSlotPerspective = (
      slot: {
        group: THREE.Group;
        centerX: number;
        centerY: number;
        centerZ: number;
        bodyMatrixWorld: THREE.Matrix4;
        doorPairs: DoorPairSet[];
      },
      ownHeadlightId: string | null,
      ownRearIntId: string,
      ownFrontIntId: string
    ) => {
      if (!slot.group.visible) return;
      if (ownHeadlightId !== null && cone.id === ownHeadlightId) return;
      if (cone.id === ownRearIntId || cone.id === ownFrontIntId) {
        const buf = getBuffer(ptr + slot.doorPairs.length * doorPairMaxFloats);
        ptr = appendDoorPairPanelsPerspective(slot, cone.origin, extrudeDist, bias, buf, ptr);
        return;
      }
      if (
        !sphereIntersectsCone(
          slot.centerX,
          slot.centerY + 2.2,
          slot.centerZ,
          10.2,
          cone
        )
      ) {
        return;
      }
      const dx = slot.centerX - cone.origin.x;
      const dz = slot.centerZ - cone.origin.z;
      if (dx * dx + dz * dz <= detailDistSq) {
        const buf = getBuffer(
          ptr + moonShellMaxFloats + slot.doorPairs.length * doorPairMaxFloats
        );
        for (let k = 0; k < moonShellOccluders.length; k++) {
          const rec = moonShellOccluders[k];
          _occWorldMat.multiplyMatrices(slot.bodyMatrixWorld, rec.matrix);
          ptr = extrudePerspectiveIntoBuffer(
            rec.template,
            _occWorldMat,
            cone.origin,
            extrudeDist,
            bias,
            buf,
            ptr
          );
        }
        ptr = appendDoorPairPanelsPerspective(slot, cone.origin, extrudeDist, bias, buf, ptr);
      } else {
        const buf = getBuffer(ptr + farHullOccluder.maxOutputTriangles * 9);
        ptr = extrudePerspectiveIntoBuffer(
          farHullOccluder,
          slot.bodyMatrixWorld,
          cone.origin,
          extrudeDist,
          bias,
          buf,
          ptr
        );
      }
    };

    for (let i = 0; i < STREETCAR_POOL_SIZE; i++) {
      appendSlotPerspective(
        pool[i],
        headlightPool[i].id,
        interiorRearLightPool[i].id,
        interiorFrontLightPool[i].id
      );
    }
    for (let i = 0; i < STREETCAR_TRAILER_POOL_SIZE; i++) {
      appendSlotPerspective(
        trailerPool[i],
        null,
        trailerInteriorRearLightPool[i].id,
        trailerInteriorFrontLightPool[i].id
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
    const detailDistSq = 65 * 65;
    const maxDistSq = 115 * 115;
    const appendSlotDirectional = (slot: {
      group: THREE.Group;
      centerX: number;
      centerZ: number;
      bodyMatrixWorld: THREE.Matrix4;
      doorPairs: DoorPairSet[];
    }) => {
      if (!slot.group.visible) return;
      const dx = slot.centerX - cameraPos.x;
      const dz = slot.centerZ - cameraPos.z;
      const dSq = dx * dx + dz * dz;
      if (dSq > maxDistSq) return;

      if (dSq <= detailDistSq) {
        const buf = getBuffer(
          ptr + moonShellMaxFloats + slot.doorPairs.length * doorPairMaxFloats
        );
        for (let k = 0; k < moonShellOccluders.length; k++) {
          const rec = moonShellOccluders[k];
          _occWorldMat.multiplyMatrices(slot.bodyMatrixWorld, rec.matrix);
          ptr = extrudeTemplateIntoBuffer(
            rec.template,
            _occWorldMat,
            lightDir,
            extrudeDist,
            bias,
            buf,
            ptr
          );
        }
        ptr = appendDoorPairPanelsDirectional(slot, lightDir, extrudeDist, bias, buf, ptr);
      } else {
        const buf = getBuffer(ptr + farHullOccluder.maxOutputTriangles * 9);
        ptr = extrudeTemplateIntoBuffer(
          farHullOccluder,
          slot.bodyMatrixWorld,
          lightDir,
          extrudeDist,
          bias,
          buf,
          ptr
        );
      }
    };

    for (let i = 0; i < STREETCAR_POOL_SIZE; i++) {
      appendSlotDirectional(pool[i]);
    }
    for (let i = 0; i < STREETCAR_TRAILER_POOL_SIZE; i++) {
      appendSlotDirectional(trailerPool[i]);
    }
    return ptr;
  };

  void STREETCAR_FLOOR_OFFSET_Y;

  const vehicleObstaclePool: TrafficVehicleObstacle[] = Array.from(
    { length: STREETCAR_POOL_SIZE + STREETCAR_TRAILER_POOL_SIZE },
    (_, i) => ({
      id: `sc_pool_${i}`,
      kind: 'streetcar',
      x: 0,
      z: 0,
      fwdX: 0,
      fwdZ: 1,
      halfLen: STREETCAR_CAR_HALF_LEN,
      halfWidth: STREETCAR_CAR_HALF_WIDTH,
      speedMps: 0,
      priority: 3,
    })
  );

  function getActiveVehicleObstacles(out: TrafficVehicleObstacle[]): void {
    out.length = 0;
    let ptr = 0;
    for (let i = 0; i < STREETCAR_POOL_SIZE; i++) {
      const slot = pool[i];
      if (!slot.group.visible) continue;
      const obs = vehicleObstaclePool[ptr++];
      obs.id = `sc_${slot.activeRouteIdx}_${slot.activeTrackDir}_${slot.activeCarId}`;
      obs.kind = 'streetcar';
      obs.x = slot.centerX;
      obs.z = slot.centerZ;
      obs.fwdX = slot.fwdX;
      obs.fwdZ = slot.fwdZ;
      obs.halfLen = STREETCAR_CAR_HALF_LEN;
      obs.halfWidth = STREETCAR_CAR_HALF_WIDTH;
      obs.speedMps = slot.speedMps;
      obs.priority = 3;
      out.push(obs);
    }
    for (let i = 0; i < STREETCAR_TRAILER_POOL_SIZE; i++) {
      const trSlot = trailerPool[i];
      if (!trSlot.group.visible) continue;
      const obs = vehicleObstaclePool[ptr++];
      obs.id = `sc_${trSlot.activeRouteIdx}_${trSlot.activeTrackDir}_${trSlot.activeCarId}_tr`;
      obs.kind = 'streetcar';
      obs.x = trSlot.centerX;
      obs.z = trSlot.centerZ;
      obs.fwdX = trSlot.fwdX;
      obs.fwdZ = trSlot.fwdZ;
      obs.halfLen = STREETCAR_CAR_HALF_LEN;
      obs.halfWidth = STREETCAR_CAR_HALF_WIDTH;
      obs.speedMps = trSlot.speedMps;
      obs.priority = 3;
      out.push(obs);
    }
  }

  return {
    group: rootGroup,
    update,
    getHeadlights,
    getInteriorLights,
    getStreetcarStateById,
    getActiveVehicleObstacles,
    findBoardableStreetcarNear,
    isOpenDoorAt,
    resolveExteriorCollision,
    appendShadowOccluders,
    appendDirectionalShadowOccluders,
    dispose: () => {
      sharedGeos.forEach((g) => g.dispose());
      sharedMats.forEach((m) => m.dispose());
      sharedTextures.forEach((t) => t.dispose());
    },
  };
}
