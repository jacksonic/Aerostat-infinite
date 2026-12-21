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
import {
  WEST_RAIL_CAR_SPECS,
  WEST_RAIL_FLOOR_Y,
  WEST_RAIL_HEAD_Y,
  WestRailTrainState,
  evalWestRailTrackX,
  evalWestRailTrainById,
  findActiveWestRailTrainIds,
} from './westRailNetwork';

/**
 * Luxury 1930s Silver Streamliner Diesel Train System ("Silver Zephyr · West Express").
 *
 * Larger main-line scale (3.36m wide, 4.50m tall, 54.8m 4-car articulated consist),
 * fully walkable from North EMD Cab ↔ Engine Hallway ↔ Dining Coach ↔ Parlor Lounge ↔ Engine Hallway ↔ South EMD Cab:
 *   Car 0 (North): 1930s EMD E-unit bulldog slant-nose diesel locomotive (walkable engine hallway + panoramic front cab)
 *   Car 1:         Luxury fluted-silver Dining Coach (true pierced windows, real openable vestibule doors, linen booths)
 *   Car 2:         Luxury fluted-silver Parlor-Observation Lounge (pierced windows, swivel club chairs, brass lamps)
 *   Car 3 (South): 1930s EMD E-unit bulldog slant-nose diesel locomotive (reversed, walkable engine hallway + front cab)
 */

export interface WestRailCarPose {
  trainId: number;
  carIdx: number; // 0 = north EMD loco, 1 = diner, 2 = lounge, 3 = south EMD loco
  centerX: number;
  centerY: number;
  centerZ: number;
  fwdX: number;
  fwdZ: number;
  sideX: number;
  sideZ: number;
  yaw: number;
  length: number;
  halfWidth: number;
  doorOpen: number;
  dir: 1 | -1;
  terminalTrack: 0 | 1;
  atStationIdx: number;
  statusLabel: string;
}

export interface WestRailSystem {
  group: THREE.Group;
  update: (elapsed: number, focusPos: THREE.Vector3, frustum?: THREE.Frustum) => void;
  getTrainStateById: (trainId: number, elapsed: number, out?: WestRailTrainState) => WestRailTrainState;
  getCarPoseById: (trainId: number, carIdx: number, elapsed: number, out?: WestRailCarPose) => WestRailCarPose;
  findBoardableCarNear: (
    wx: number,
    wy: number,
    wz: number,
    elapsed: number,
    maxDist?: number
  ) => WestRailCarPose | null;
  isOpenDoorAt: (carIdx: number, relAlong: number, doorOpen: number) => number | null;
  resolveExteriorCollision: (
    wx: number,
    wy: number,
    wz: number,
    playerRadius: number,
    elapsed: number
  ) => { x: number; z: number } | null;
  getHeadlights: (out: ConeLightData[]) => void;
  getInteriorLights: (out: ConeLightData[]) => void;
  appendShadowOccluders: DynamicTrainOccluderAppender;
  appendDirectionalShadowOccluders: DynamicTrainDirectionalOccluderAppender;
  dispose: () => void;
}

function makeFlutedSilverTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#dde3eb';
  ctx.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y += 8) {
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, y, 256, 2);
    ctx.fillStyle = '#d1d9e4';
    ctx.fillRect(0, y + 2, 256, 2);
    ctx.fillStyle = '#8b96a6';
    ctx.fillRect(0, y + 4, 256, 2);
    ctx.fillStyle = '#bfc8d4';
    ctx.fillRect(0, y + 6, 256, 2);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 1);
  return tex;
}

function makeLouverGrilleTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 64;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#252b32';
  ctx.fillRect(0, 0, 128, 64);
  for (let y = 4; y < 60; y += 6) {
    ctx.fillStyle = '#cdd6e0';
    ctx.fillRect(4, y, 120, 2);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

/**
 * Smooth sculpted lower bulldog nose prow for 1930s EMD E-unit.
 * Stays cleanly below the cab windshield sill (y <= 1.98 above railhead) so the
 * panoramic split-vee cab windshield above it is 100% open and see-through!
 */
function createEmdLowerNoseGeo(width: number, noseLen: number): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  // 2D shape in (zForward, yAboveRail) -> rotated so +X becomes +Z
  shape.moveTo(0, 0.72);
  shape.lineTo(noseLen * 0.76, 0.72);
  shape.quadraticCurveTo(noseLen * 1.04, 0.78, noseLen, 1.48);
  shape.quadraticCurveTo(noseLen * 0.96, 1.98, noseLen * 0.56, 2.02);
  shape.lineTo(0, 2.02);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: width,
    bevelEnabled: true,
    bevelThickness: 0.14,
    bevelSize: 0.08,
    bevelSegments: 2,
    curveSegments: 12,
  });
  geo.translate(0, 0, -width * 0.5);
  geo.rotateY(-Math.PI / 2);
  return geo;
}

// Vestibule door longitudinal offsets in car-local coordinates (+Z = north / front of car)
export function getWestRailDoorOffsets(carIdx: number): readonly number[] {
  if (carIdx === 1 || carIdx === 2) return [-5.45, 5.45];
  return [];
}

export function createWestRailSystem(mats: MaterialLibrary): WestRailSystem {
  const group = new THREE.Group();
  const ownedGeos: THREE.BufferGeometry[] = [];
  const ownedMats: THREE.Material[] = [];
  const ownedTexs: THREE.Texture[] = [];
  const regGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    ownedGeos.push(g);
    return g;
  };
  const regMat = <T extends THREE.Material>(m: T): T => {
    ownedMats.push(m);
    return m;
  };

  const flutedTex = makeFlutedSilverTexture();
  if (flutedTex) ownedTexs.push(flutedTex);
  const louverTex = makeLouverGrilleTexture();
  if (louverTex) ownedTexs.push(louverTex);

  const flutedSilverMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xe6ecf3,
      map: flutedTex ?? undefined,
      metalness: 0.76,
      roughness: 0.24,
    })
  );
  const smoothSilverMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      metalness: 0.78,
      roughness: 0.22,
    })
  );
  const chromeTrimMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xf4f7fb,
      metalness: 0.90,
      roughness: 0.14,
    })
  );
  const crimsonStripeMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x8f1e21,
      metalness: 0.26,
      roughness: 0.34,
    })
  );
  const upholsteryMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x7b1d24,
      roughness: 0.84,
      metalness: 0.04,
    })
  );
  const louverMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xb2bcc8,
      map: louverTex ?? undefined,
      metalness: 0.62,
      roughness: 0.36,
    })
  );
  // Crisp see-through tinted train glass (visible from inside & outside!)
  const clearGlassMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xd8eaf6,
      transparent: true,
      opacity: 0.22,
      roughness: 0.08,
      metalness: 0.20,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  );
  const bogieMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x24292e,
      roughness: 0.72,
      metalness: 0.62,
    })
  );
  const engineBlockMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x35424a,
      roughness: 0.56,
      metalness: 0.58,
    })
  );
  const steelGrateMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x4b535c,
      roughness: 0.68,
      metalness: 0.65,
    })
  );
  const bellowsMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x1a1d21,
      roughness: 0.90,
      metalness: 0.10,
    })
  );
  const interiorCreamMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xede5d4,
      roughness: 0.62,
      metalness: 0.04,
    })
  );
  const brassMat = mats.agedBrass;
  const interiorWoodMat = mats.mahoganyWood;
  const carpetMat = regMat(new THREE.MeshStandardMaterial({ color: 0x6b1e23, roughness: 0.88 }));
  const linenMat = regMat(new THREE.MeshStandardMaterial({ color: 0xf7f2e8, roughness: 0.75 }));
  const safetyYellowMat = regMat(new THREE.MeshStandardMaterial({ color: 0xd9a834, roughness: 0.52 }));
  const lampGlowMat = regMat(new THREE.MeshBasicMaterial({ color: 0xffe4aa }));
  const gaugeGlowMat = regMat(new THREE.MeshBasicMaterial({ color: 0xfff0c2 }));
  const headlightOnMat = regMat(new THREE.MeshBasicMaterial({ color: 0xfff6dc }));
  const headlightDimMat = regMat(new THREE.MeshBasicMaterial({ color: 0x5c584c }));
  const markerRedMat = regMat(new THREE.MeshBasicMaterial({ color: 0xff3b2f }));

  const floorRelY = WEST_RAIL_FLOOR_Y - WEST_RAIL_HEAD_Y; // 0.83m above railhead

  const wheelGeo = regGeo(new THREE.CylinderGeometry(0.46, 0.46, 0.20, 14));
  wheelGeo.rotateZ(Math.PI / 2);
  const bogieSideGeo = regGeo(new THREE.BoxGeometry(0.18, 0.44, 3.85));
  const bogieCrossGeo = regGeo(new THREE.BoxGeometry(1.96, 0.30, 0.65));
  const springGeo = regGeo(new THREE.CylinderGeometry(0.12, 0.12, 0.34, 8));
  const emdLowerNoseGeo = regGeo(createEmdLowerNoseGeo(3.06, 2.75));
  const portholeRingGeo = regGeo(new THREE.TorusGeometry(0.30, 0.05, 6, 16));
  portholeRingGeo.rotateY(Math.PI / 2);
  const portholeGlassGeo = regGeo(new THREE.CircleGeometry(0.27, 14));

  const addBogie = (parent: THREE.Group, localZ: number, threeAxle: boolean) => {
    const bg = new THREE.Group();
    bg.position.set(0, 0.46, localZ);
    const axles = threeAxle ? [-1.42, 0, 1.42] : [-1.15, 1.15];
    for (const sgn of [-1, 1] as const) {
      const side = new THREE.Mesh(bogieSideGeo, bogieMat);
      side.position.set(sgn * 0.96, 0.06, 0);
      side.scale.z = threeAxle ? 1.0 : 0.82;
      bg.add(side);
      for (const spz of [-0.55, 0.55]) {
        const sp = new THREE.Mesh(springGeo, bogieMat);
        sp.position.set(sgn * 0.96, -0.02, spz);
        bg.add(sp);
      }
    }
    const cross = new THREE.Mesh(bogieCrossGeo, bogieMat);
    cross.position.y = 0.08;
    bg.add(cross);
    for (const az of axles) {
      for (const sgn of [-1, 1] as const) {
        const w = new THREE.Mesh(wheelGeo, bogieMat);
        w.position.set(sgn * 0.74, 0, az);
        bg.add(w);
      }
    }
    parent.add(bg);
  };

  // Helper: hollow walkable inter-car gangway bellows + threshold plate (open 1.2m × 2.2m pass-through!)
  const addWalkableGangway = (parent: THREE.Group, zPos: number) => {
    const gW = 1.42;
    const gH = 2.24;
    const gD = 0.44;
    const floorPlate = new THREE.Mesh(regGeo(new THREE.BoxGeometry(gW, 0.08, gD + 0.14)), steelGrateMat);
    floorPlate.position.set(0, floorRelY - 0.03, zPos);
    const roofBellow = new THREE.Mesh(regGeo(new THREE.BoxGeometry(gW + 0.24, 0.18, gD)), bellowsMat);
    roofBellow.position.set(0, floorRelY + gH + 0.06, zPos);
    parent.add(floorPlate, roofBellow);
    for (const sgn of [-1, 1] as const) {
      const wallBellow = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.14, gH, gD)), bellowsMat);
      wallBellow.position.set(sgn * (gW * 0.5 + 0.05), floorRelY + gH * 0.5, zPos);
      parent.add(wallBellow);
    }
  };

  // Helper: end bulkhead wall with a REAL open 1.24m × 2.18m center doorway
  const addEndBulkheadWithDoorway = (parent: THREE.Group, zPos: number, carW: number, wallH: number) => {
    const doorHalfW = 0.62;
    const doorH = 2.18;
    const sideW = carW * 0.5 - doorHalfW;
    for (const sgn of [-1, 1] as const) {
      const panel = new THREE.Mesh(regGeo(new THREE.BoxGeometry(sideW, wallH, 0.14)), smoothSilverMat);
      panel.position.set(sgn * (doorHalfW + sideW * 0.5), floorRelY + wallH * 0.5, zPos);
      const jamb = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.08, doorH, 0.18)), chromeTrimMat);
      jamb.position.set(sgn * doorHalfW, floorRelY + doorH * 0.5, zPos);
      parent.add(panel, jamb);
    }
    const headerH = wallH - doorH;
    if (headerH > 0.05) {
      const header = new THREE.Mesh(regGeo(new THREE.BoxGeometry(doorHalfW * 2, headerH, 0.14)), smoothSilverMat);
      header.position.set(0, floorRelY + doorH + headerH * 0.5, zPos);
      parent.add(header);
    }
  };

  interface BuiltLoco {
    root: THREE.Group;
    headlightLens: THREE.Mesh;
    marsLens: THREE.Mesh;
    markerMeshes: THREE.Mesh[];
  }

  interface BuiltCoach {
    root: THREE.Group;
    doors: Array<{ group: THREE.Group; baseZ: number; dir: number; side: -1 | 1 }>;
  }

  /**
   * Larger-scale 1930s EMD E-unit bulldog slant-nose diesel locomotive (+Z = nose forward).
   * Features a full-length walkable central hallway from the rear gangway past twin V12 diesel
   * engine blocks & real pierced portholes straight into the panoramic split-vee front cab!
   */
  function buildEmdLocomotive(): BuiltLoco {
    const root = new THREE.Group();
    const len = 13.8; // z ∈ [-6.9, +6.9]
    const w = 3.36;
    const halfW = w * 0.5;
    const wallH = 2.74; // floorRelY (0.83) .. 3.57

    // 1. Underframe & walkable floor deck (rear gangway z=-6.9 to front cab z=+4.6)
    const underframe = new THREE.Mesh(regGeo(new THREE.BoxGeometry(w - 0.12, 0.24, 11.8)), bogieMat);
    underframe.position.set(0, floorRelY - 0.16, -0.9);
    const hallwayFloor = new THREE.Mesh(regGeo(new THREE.BoxGeometry(w - 0.20, 0.06, 11.4)), steelGrateMat);
    hallwayFloor.position.set(0, floorRelY - 0.02, -1.1);
    const cabFloor = new THREE.Mesh(regGeo(new THREE.BoxGeometry(w - 0.24, 0.06, 2.8)), interiorWoodMat);
    cabFloor.position.set(0, floorRelY + 0.01, 3.15);
    root.add(underframe, hallwayFloor, cabFloor);

    // 2. Curved streamlined roof spanning engine room & cab turret (z ∈ [-6.9, +3.8])
    const roof = new THREE.Mesh(
      regGeo(new THREE.CylinderGeometry(halfW, halfW, 10.7, 16, 1, false, 0, Math.PI)),
      smoothSilverMat
    );
    roof.rotation.z = Math.PI / 2;
    roof.rotation.y = Math.PI / 2;
    roof.scale.set(1, 0.38, 1);
    roof.position.set(0, floorRelY + wallH - 0.02, -1.55);
    // Warm interior ceiling light strip along engine hallway & cab
    const hallLight = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.44, 0.05, 9.6)), lampGlowMat);
    hallLight.position.set(0, floorRelY + wallH + 0.24, -1.2);
    root.add(roof, hallLight);

    // 3. Pierced Side Walls (engine room with 3 real portholes + open side cab window!)
    // Engine room z ∈ [-6.9, +2.0], Cab z ∈ [+2.0, +4.2]
    const portholeZs = [-4.8, -2.2, 0.4];
    for (const sgn of [-1, 1] as const) {
      const sx = sgn * (halfW - 0.06);
      // Lower fluted stainless skirt (full engine + cab length z ∈ [-6.9, +4.3])
      const lowerSkirt = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.12, 1.38, 11.2)), flutedSilverMat);
      lowerSkirt.position.set(sx, floorRelY + 0.69, -1.3);
      // Upper fluted shoulder above portholes & cab window (y = floorRelY + 2.10 .. +2.74)
      const upperBand = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.12, 0.64, 11.2)), smoothSilverMat);
      upperBand.position.set(sx, floorRelY + 2.42, -1.3);
      // Stainless intake louver strip along upper engine room
      const louver = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.05, 0.44, 8.2)), louverMat);
      louver.position.set(sx + sgn * 0.06, floorRelY + 2.42, -2.5);
      // Crimson Art Deco speed stripe & chrome trim rails
      const stripe = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.05, 0.28, 11.2)), crimsonStripeMat);
      stripe.position.set(sx + sgn * 0.06, floorRelY + 1.06, -1.3);
      const chromeHi = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.06, 0.07, 11.3)), chromeTrimMat);
      chromeHi.position.set(sx + sgn * 0.07, floorRelY + 1.24, -1.25);
      const chromeLo = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.06, 0.06, 11.3)), chromeTrimMat);
      chromeLo.position.set(sx + sgn * 0.07, floorRelY + 0.88, -1.25);
      root.add(lowerSkirt, upperBand, louver, stripe, chromeHi, chromeLo);

      // Middle band (y = floorRelY + 1.38 .. +2.10, height 0.72m) with pierced portholes & cab window
      const midSegs: Array<[number, number]> = [
        [-6.9, -5.12],
        [-4.48, -2.52],
        [-1.88, 0.08],
        [0.72, 2.20],
        [3.85, 4.30],
      ];
      for (const [z0, z1] of midSegs) {
        const seg = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.12, 0.72, z1 - z0)), flutedSilverMat);
        seg.position.set(sx, floorRelY + 1.74, (z0 + z1) * 0.5);
        root.add(seg);
      }
      // 3 real see-through chrome-bezeled porthole windows
      for (const pz of portholeZs) {
        const ring = new THREE.Mesh(portholeRingGeo, chromeTrimMat);
        ring.position.set(sx + sgn * 0.06, floorRelY + 1.74, pz);
        const glass = new THREE.Mesh(portholeGlassGeo, clearGlassMat);
        glass.rotation.y = sgn * (Math.PI / 2);
        glass.position.set(sx, floorRelY + 1.74, pz);
        root.add(ring, glass);
      }
      // See-through cab side window (z ∈ [2.20, 3.85])
      const cabSideGlass = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.04, 0.70, 1.64)), clearGlassMat);
      cabSideGlass.position.set(sx, floorRelY + 1.74, 3.025);
      const cabFrameTop = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.15, 0.06, 1.68)), chromeTrimMat);
      cabFrameTop.position.set(sx, floorRelY + 2.09, 3.025);
      const cabFrameBot = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.15, 0.06, 1.68)), chromeTrimMat);
      cabFrameBot.position.set(sx, floorRelY + 1.39, 3.025);
      root.add(cabSideGlass, cabFrameTop, cabFrameBot);
    }

    // 4. Sculpted Bulldog Slant-Nose Prow (below windshield!) + Open See-Through Split-Vee Windshield
    const nose = new THREE.Mesh(emdLowerNoseGeo, smoothSilverMat);
    nose.position.set(0, 0, 4.15); // extends cleanly to z = +6.90, top at y = 2.02 (0.19m below windshield sill!)
    root.add(nose);

    // Swept crimson & chrome winged nose stripes wrapping around the bulldog prow
    for (const sgn of [-1, 1] as const) {
      const wing = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.06, 0.24, 2.55)), crimsonStripeMat);
      wing.position.set(sgn * 1.60, 1.66, 5.45);
      wing.rotation.y = -sgn * 0.14;
      wing.rotation.x = 0.12;
      root.add(wing);
    }
    // Chrome nose V-grille slats & winged Art Deco emblem
    for (let i = 0; i < 4; i++) {
      const slat = new THREE.Mesh(regGeo(new THREE.BoxGeometry(1.72 - i * 0.16, 0.07, 0.18)), chromeTrimMat);
      slat.position.set(0, 0.96 + i * 0.24, 6.90 - i * 0.05);
      root.add(slat);
    }
    const emblem = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.34, 0.34, 0.09, 14)), crimsonStripeMat);
    emblem.rotation.x = Math.PI / 2;
    emblem.position.set(0, 1.80, 6.82);
    const emblemRing = new THREE.Mesh(regGeo(new THREE.TorusGeometry(0.35, 0.048, 6, 14)), chromeTrimMat);
    emblemRing.position.set(0, 1.80, 6.84);
    root.add(emblem, emblemRing);

    // Streamlined sloped pilot / cowcatcher & coupler pocket
    const pilot = new THREE.Mesh(regGeo(new THREE.BoxGeometry(w - 0.18, 0.58, 0.92)), bogieMat);
    pilot.position.set(0, 0.50, 6.68);
    pilot.rotation.x = 0.24;
    const coupler = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.38, 0.28, 0.65)), bogieMat);
    coupler.position.set(0, 0.60, 7.12);
    root.add(pilot, coupler);

    // Panoramic Split-Vee Front Cab Windshield (see-through from inside the cab!)
    const wsY = floorRelY + 1.86; // 2.69m above railhead (eye height inside cab is ~2.55m -> perfect view!)
    for (const sgn of [-1, 1] as const) {
      const pane = new THREE.Mesh(regGeo(new THREE.BoxGeometry(1.42, 0.92, 0.05)), clearGlassMat);
      pane.position.set(sgn * 0.76, wsY, 4.22);
      pane.rotation.y = -sgn * 0.22;
      pane.rotation.x = -0.24;
      const frameT = new THREE.Mesh(regGeo(new THREE.BoxGeometry(1.46, 0.09, 0.12)), chromeTrimMat);
      frameT.position.set(sgn * 0.76, wsY + 0.45, 4.10);
      frameT.rotation.y = -sgn * 0.22;
      const frameB = new THREE.Mesh(regGeo(new THREE.BoxGeometry(1.46, 0.09, 0.12)), chromeTrimMat);
      frameB.position.set(sgn * 0.76, wsY - 0.45, 4.34);
      frameB.rotation.y = -sgn * 0.22;
      const sidePost = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.12, 0.96, 0.14)), smoothSilverMat);
      sidePost.position.set(sgn * 1.56, wsY, 4.02);
      sidePost.rotation.x = -0.24;
      root.add(pane, frameT, frameB, sidePost);
    }
    const centerMullion = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.10, 0.98, 0.14)), chromeTrimMat);
    centerMullion.position.set(0, wsY, 4.38);
    centerMullion.rotation.x = -0.24;
    // Raked turret cab brow fairing above windshield
    const cabBrow = new THREE.Mesh(regGeo(new THREE.BoxGeometry(w - 0.16, 0.52, 0.96)), smoothSilverMat);
    cabBrow.position.set(0, floorRelY + wallH - 0.12, 3.85);
    cabBrow.rotation.x = 0.26;
    root.add(centerMullion, cabBrow);

    // Upper Mars warning light (on cab brow) + lower main twin-beam headlight (on nose)
    const marsHousing = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.24, 0.28, 0.54, 10)), chromeTrimMat);
    marsHousing.rotation.x = Math.PI / 2;
    marsHousing.position.set(0, floorRelY + wallH - 0.06, 4.18);
    const marsLens = new THREE.Mesh(regGeo(new THREE.SphereGeometry(0.19, 8, 6)), headlightOnMat);
    marsLens.position.set(0, floorRelY + wallH - 0.06, 4.44);

    const hlHousing = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.28, 0.34, 0.72, 10)), chromeTrimMat);
    hlHousing.rotation.x = Math.PI / 2;
    hlHousing.position.set(0, 2.02, 5.82);
    const headlightLens = new THREE.Mesh(regGeo(new THREE.SphereGeometry(0.23, 8, 6)), headlightOnMat);
    headlightLens.position.set(0, 2.02, 6.16);
    root.add(marsHousing, marsLens, hlHousing, headlightLens);

    const markerMeshes: THREE.Mesh[] = [];
    for (const sgn of [-1, 1] as const) {
      const mMesh = new THREE.Mesh(regGeo(new THREE.SphereGeometry(0.11, 8, 6)), markerRedMat);
      mMesh.position.set(sgn * 1.24, 2.04, 6.08);
      root.add(mMesh);
      markerMeshes.push(mMesh);
    }

    // 5. Interior Engine Room Hallway (twin V12 diesel engines flanking walkable center aisle)
    for (const sgn of [-1, 1] as const) {
      // Main V12 diesel engine housing tucked cleanly at |x| ∈ [0.68, 1.50] (leaves 1.36m center hallway!)
      const engineBase = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.76, 1.32, 6.8)), engineBlockMat);
      engineBase.position.set(sgn * 1.12, floorRelY + 0.66, -2.3);
      const cylBank = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.56, 0.42, 6.2)), steelGrateMat);
      cylBank.position.set(sgn * 1.06, floorRelY + 1.46, -2.3);
      const fuelPipe = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.04, 0.04, 6.4, 8)), brassMat);
      fuelPipe.rotation.x = Math.PI / 2;
      fuelPipe.position.set(sgn * 0.74, floorRelY + 1.32, -2.3);
      const handrail = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.03, 0.03, 7.6, 8)), safetyYellowMat);
      handrail.rotation.x = Math.PI / 2;
      handrail.position.set(sgn * 0.66, floorRelY + 0.96, -2.3);
      root.add(engineBase, cylBank, fuelPipe, handrail);
    }

    // 6. Front Cab Interior: Open Cab Bulkhead, Control Stand, Glowing Gauges, Levers & Crew Seats
    addEndBulkheadWithDoorway(root, 1.85, w - 0.16, wallH);
    const desk = new THREE.Mesh(regGeo(new THREE.BoxGeometry(2.72, 1.02, 0.72)), bogieMat);
    desk.position.set(0, floorRelY + 0.51, 3.85);
    const gaugePanel = new THREE.Mesh(regGeo(new THREE.BoxGeometry(1.15, 0.34, 0.10)), gaugeGlowMat);
    gaugePanel.position.set(0.68, floorRelY + 1.12, 3.92);
    gaugePanel.rotation.x = -0.35;
    const throttle = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.025, 0.03, 0.36, 8)), brassMat);
    throttle.position.set(0.45, floorRelY + 1.18, 3.68);
    throttle.rotation.x = -0.35;
    const brakeLever = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.025, 0.03, 0.32, 8)), crimsonStripeMat);
    brakeLever.position.set(0.92, floorRelY + 1.16, 3.68);
    brakeLever.rotation.x = 0.25;
    root.add(desk, gaugePanel, throttle, brakeLever);

    // Engineer (right) & Fireman (left) leather swivel seats
    for (const sgn of [-1, 1] as const) {
      const ped = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.06, 0.12, 0.54, 8)), bogieMat);
      ped.position.set(sgn * 1.04, floorRelY + 0.27, 2.88);
      const seat = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.54, 0.14, 0.52)), upholsteryMat);
      seat.position.set(sgn * 1.04, floorRelY + 0.58, 2.88);
      const back = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.54, 0.62, 0.12)), upholsteryMat);
      back.position.set(sgn * 1.04, floorRelY + 0.90, 2.64);
      root.add(ped, seat, back);
    }

    // 7. Rear Bulkhead Doorway & Walkable Gangway Bellows connecting to Coach
    addEndBulkheadWithDoorway(root, -len * 0.5 + 0.08, w - 0.16, wallH);
    addWalkableGangway(root, -len * 0.5 - 0.05);

    // 8. Roofline diesel details: radiator fan housings, twin exhaust stacks & brass air horns
    for (const fz of [-5.0, -2.5, 0.0]) {
      const fan = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.68, 0.74, 0.18, 12)), bogieMat);
      fan.position.set(0, floorRelY + wallH + 0.62, fz);
      root.add(fan);
    }
    for (const ez of [-3.7, -1.2]) {
      const stack = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.20, 0.23, 0.34, 8)), bogieMat);
      stack.position.set(0, floorRelY + wallH + 0.72, ez);
      root.add(stack);
    }
    for (const sgn of [-1, 1] as const) {
      const horn = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.05, 0.11, 0.62, 8)), brassMat);
      horn.rotation.x = Math.PI / 2;
      horn.position.set(sgn * 0.44, floorRelY + wallH + 0.62, 2.55);
      root.add(horn);
    }

    // Heavy 3-axle A1A-A1A Blomberg diesel trucks
    addBogie(root, 4.35, true);
    addBogie(root, -4.55, true);

    return { root, headlightLens, marsLens, markerMeshes };
  }

  /**
   * Larger-scale walkable luxury fluted-silver coach (Car 1 = Dining Car, Car 2 = Parlor Lounge).
   * Built with TRUE pierced window bays, REAL openable vestibule doorways, luxury seating,
   * overhead luggage racks, and walkable inter-car gangways at both ends.
   */
  function buildCoach(isLounge: boolean): BuiltCoach {
    const root = new THREE.Group();
    const len = 13.4; // z ∈ [-6.7, +6.7]
    const w = 3.32;
    const halfW = w * 0.5;
    const wallH = 2.70; // floorRelY (0.83) .. 3.53
    const doors: BuiltCoach['doors'] = [];

    // 1. Underframe, walkable floor & burgundy velvet aisle runner
    const underframe = new THREE.Mesh(regGeo(new THREE.BoxGeometry(w - 0.12, 0.24, len)), bogieMat);
    underframe.position.set(0, floorRelY - 0.16, 0);
    const floor = new THREE.Mesh(regGeo(new THREE.BoxGeometry(w - 0.16, 0.08, len)), interiorWoodMat);
    floor.position.set(0, floorRelY - 0.02, 0);
    const carpet = new THREE.Mesh(regGeo(new THREE.BoxGeometry(1.16, 0.025, len - 0.2)), carpetMat);
    carpet.position.set(0, floorRelY + 0.025, 0);
    root.add(underframe, floor, carpet);

    // 2. Arched stainless roof + warm cream interior ceiling + glowing cove light
    const roof = new THREE.Mesh(
      regGeo(new THREE.CylinderGeometry(halfW, halfW, len, 16, 1, false, 0, Math.PI)),
      smoothSilverMat
    );
    roof.rotation.z = Math.PI / 2;
    roof.rotation.y = Math.PI / 2;
    roof.scale.set(1, 0.38, 1);
    roof.position.set(0, floorRelY + wallH - 0.02, 0);
    const ceiling = new THREE.Mesh(regGeo(new THREE.BoxGeometry(w - 0.36, 0.06, len - 0.3)), interiorCreamMat);
    ceiling.position.set(0, floorRelY + wallH - 0.02, 0);
    const coveLight = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.56, 0.05, len - 1.2)), lampGlowMat);
    coveLight.position.set(0, floorRelY + wallH - 0.07, 0);
    root.add(roof, ceiling, coveLight);

    // 3. True Pierced Side Walls & Real Openable Vestibule Doorways (z = ±5.45, width 1.40m)
    // Door openings: z ∈ [-6.15, -4.75] and [+4.75, +6.15] -> ZERO solid wall behind doors!
    // 5 Panoramic Window Bays: centers at z = -3.6, -1.8, 0.0, +1.8, +3.6 (each 1.36m wide × 1.08m tall)
    const winCenters = [-3.6, -1.8, 0.0, 1.8, 3.6];
    const pierRanges: Array<[number, number]> = [
      [-4.75, -4.28],
      [-2.92, -2.48],
      [-1.12, -0.68],
      [0.68, 1.12],
      [2.48, 2.92],
      [4.28, 4.75],
    ];
    const doorOffsets = getWestRailDoorOffsets(isLounge ? 2 : 1);

    for (const sgn of [-1, 1] as const) {
      const sx = sgn * (halfW - 0.06);
      // Center body lower skirt between the two vestibule doors (z ∈ [-4.75, +4.75])
      const midLower = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.12, 0.96, 9.50)), flutedSilverMat);
      midLower.position.set(sx, floorRelY + 0.48, 0);
      const midStripe = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.05, 0.22, 9.52)), crimsonStripeMat);
      midStripe.position.set(sx + sgn * 0.06, floorRelY + 0.78, 0);
      // Short end corner panels outside the vestibule doors (z ∈ ±[6.15, 6.70])
      for (const zSgn of [-1, 1] as const) {
        const corner = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.12, wallH, 0.55)), flutedSilverMat);
        corner.position.set(sx, floorRelY + wallH * 0.5, zSgn * 6.425);
        root.add(corner);
      }
      // Full-length upper letterboard above windows & doors (y = floorRelY + 2.04 .. +2.70)
      const upperBand = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.12, 0.66, len)), smoothSilverMat);
      upperBand.position.set(sx, floorRelY + 2.37, 0);
      const chromeEave = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.06, 0.07, len)), chromeTrimMat);
      chromeEave.position.set(sx + sgn * 0.06, floorRelY + 2.06, 0);
      // Overhead luggage rack inside coach
      const rack = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.46, 0.04, 9.2)), chromeTrimMat);
      rack.position.set(sgn * (halfW - 0.36), floorRelY + 2.12, 0);
      root.add(midLower, midStripe, upperBand, chromeEave, rack);

      // Vertical fluted window piers
      for (const [z0, z1] of pierRanges) {
        const pier = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.12, 1.08, z1 - z0)), flutedSilverMat);
        pier.position.set(sx, floorRelY + 1.50, (z0 + z1) * 0.5);
        root.add(pier);
      }
      // 5 real transparent window panes with chrome frames
      for (const wz of winCenters) {
        const pane = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.04, 1.06, 1.36)), clearGlassMat);
        pane.position.set(sx, floorRelY + 1.50, wz);
        const sill = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.16, 0.06, 1.40)), chromeTrimMat);
        sill.position.set(sx, floorRelY + 0.97, wz);
        root.add(pane, sill);
      }

      // Real openable vestibule doors (slide cleanly into wall pockets!) + brass grab rails
      for (const dz of doorOffsets) {
        // Vertical brass grab rails flanking doorway
        for (const gOff of [-0.74, 0.74]) {
          const grab = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.022, 0.022, 1.55, 6)), brassMat);
          grab.position.set(sx + sgn * 0.09, floorRelY + 1.05, dz + gOff);
          root.add(grab);
        }
        // Animated door assembly (lower stainless leaf + transparent upper window pane + chrome frame)
        const doorGrp = new THREE.Group();
        doorGrp.position.set(sx + sgn * 0.01, floorRelY, dz);
        const dLower = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.09, 1.02, 1.38)), smoothSilverMat);
        dLower.position.y = 0.51;
        const dGlass = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.04, 0.88, 1.02)), clearGlassMat);
        dGlass.position.y = 1.48;
        const dTop = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.09, 0.14, 1.38)), chromeTrimMat);
        dTop.position.y = 1.98;
        for (const sSide of [-1, 1] as const) {
          const dStile = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.09, 0.90, 0.18)), chromeTrimMat);
          dStile.position.set(0, 1.48, sSide * 0.60);
          doorGrp.add(dStile);
        }
        doorGrp.add(dLower, dGlass, dTop);
        root.add(doorGrp);
        doors.push({ group: doorGrp, baseZ: dz, dir: dz >= 0 ? -1 : 1, side: sgn });
      }
    }

    // 4. Luxury Coach Seating & Tables (aligned cleanly with window bays, clear 1.16m center aisle!)
    const seatZs = [-3.6, -1.8, 0.0, 1.8, 3.6];
    for (let i = 0; i < seatZs.length; i++) {
      const sz = seatZs[i];
      for (const sgn of [-1, 1] as const) {
        if (!isLounge) {
          // Dining Coach: opposing plush crimson booths + white-linen dining table & brass lamp
          const tableX = sgn * 1.10;
          const ped = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.05, 0.09, 0.72, 8)), chromeTrimMat);
          ped.position.set(tableX, floorRelY + 0.36, sz);
          const top = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.78, 0.06, 0.66)), linenMat);
          top.position.set(tableX, floorRelY + 0.74, sz);
          const lampBase = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.04, 0.07, 0.22, 8)), brassMat);
          lampBase.position.set(sgn * 1.34, floorRelY + 0.88, sz);
          const lampShade = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.08, 0.14, 0.14, 8)), lampGlowMat);
          lampShade.position.set(sgn * 1.34, floorRelY + 1.04, sz);
          root.add(ped, top, lampBase, lampShade);

          for (const bDir of [-1, 1] as const) {
            const bz = sz + bDir * 0.56;
            const cushion = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.84, 0.16, 0.44)), upholsteryMat);
            cushion.position.set(tableX, floorRelY + 0.44, bz);
            const base = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.80, 0.36, 0.40)), interiorWoodMat);
            base.position.set(tableX, floorRelY + 0.18, bz);
            const back = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.84, 0.68, 0.12)), upholsteryMat);
            back.position.set(tableX, floorRelY + 0.80, bz + bDir * 0.19);
            root.add(cushion, base, back);
          }
        } else {
          // Parlor-Observation Lounge: plush crimson swivel club armchair + brass cocktail side table
          const chairX = sgn * 1.06;
          const chairGrp = new THREE.Group();
          chairGrp.position.set(chairX, floorRelY, sz);
          chairGrp.rotation.y = -sgn * 0.48; // gracefully angled toward aisle & panoramic window
          const ped = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.08, 0.16, 0.34, 8)), brassMat);
          ped.position.y = 0.17;
          const cushion = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.68, 0.16, 0.62)), upholsteryMat);
          cushion.position.y = 0.42;
          const back = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.66, 0.72, 0.14)), upholsteryMat);
          back.position.set(0, 0.80, -0.26);
          back.rotation.x = -0.14;
          for (const armS of [-1, 1] as const) {
            const arm = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.11, 0.24, 0.56)), interiorWoodMat);
            arm.position.set(armS * 0.32, 0.60, -0.02);
            chairGrp.add(arm);
          }
          chairGrp.add(ped, cushion, back);
          root.add(chairGrp);

          if (i % 2 === 0) {
            const tblX = sgn * 1.24;
            const tblZ = sz + 0.88;
            const tPed = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.035, 0.08, 0.54, 8)), brassMat);
            tPed.position.set(tblX, floorRelY + 0.27, tblZ);
            const tTop = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.24, 0.24, 0.05, 12)), interiorWoodMat);
            tTop.position.set(tblX, floorRelY + 0.56, tblZ);
            const tLamp = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.07, 0.11, 0.15, 8)), lampGlowMat);
            tLamp.position.set(tblX, floorRelY + 0.72, tblZ);
            root.add(tPed, tTop, tLamp);
          }
        }
      }
    }

    // 5. Open Pass-Through End Bulkheads & Walkable Inter-Car Gangway Bellows at BOTH ends
    addEndBulkheadWithDoorway(root, len * 0.5 - 0.08, w - 0.16, wallH);
    addEndBulkheadWithDoorway(root, -len * 0.5 + 0.08, w - 0.16, wallH);
    addWalkableGangway(root, len * 0.5 + 0.05);
    addWalkableGangway(root, -len * 0.5 - 0.05);

    addBogie(root, 4.4, false);
    addBogie(root, -4.4, false);
    return { root, doors };
  }

  // Reusable pool of 4 articulated 4-car silver streamliner consists
  interface ConsistSlot {
    active: boolean;
    trainId: number;
    state: WestRailTrainState;
    cars: Array<{
      group: THREE.Group;
      pose: WestRailCarPose;
      doors: BuiltCoach['doors'];
      loco?: BuiltLoco;
    }>;
  }

  const POOL_SIZE = 4;
  const slots: ConsistSlot[] = [];
  for (let p = 0; p < POOL_SIZE; p++) {
    const locoN = buildEmdLocomotive();
    const diner = buildCoach(false);
    const lounge = buildCoach(true);
    const locoS = buildEmdLocomotive();
    const cars = [
      { group: locoN.root, doors: [] as BuiltCoach['doors'], loco: locoN },
      { group: diner.root, doors: diner.doors },
      { group: lounge.root, doors: lounge.doors },
      { group: locoS.root, doors: [] as BuiltCoach['doors'], loco: locoS },
    ].map((c, idx) => {
      c.group.visible = false;
      group.add(c.group);
      const spec = WEST_RAIL_CAR_SPECS[idx];
      return {
        group: c.group,
        doors: c.doors,
        loco: c.loco,
        pose: {
          trainId: -1,
          carIdx: idx,
          centerX: 0,
          centerY: WEST_RAIL_HEAD_Y,
          centerZ: 0,
          fwdX: 0,
          fwdZ: -1,
          sideX: 1,
          sideZ: 0,
          yaw: Math.PI,
          length: spec.length,
          halfWidth: spec.halfWidth,
          doorOpen: 0,
          dir: 1 as 1 | -1,
          terminalTrack: 0 as 0 | 1,
          atStationIdx: -1,
          statusLabel: 'SILVER ZEPHYR',
        },
      };
    });
    slots.push({
      active: false,
      trainId: -999999,
      state: evalWestRailTrainById(0, 0),
      cars,
    });
  }

  function computeCarPose(state: WestRailTrainState, carIdx: number, out: WestRailCarPose): WestRailCarPose {
    const spec = WEST_RAIL_CAR_SPECS[carIdx];
    const qCenter = state.q + spec.sOffset;
    const qF = qCenter + spec.bogieHalf;
    const qR = qCenter - spec.bogieHalf;
    const xF = evalWestRailTrackX(qF, state.dir, state.terminalTrack).x;
    const xR = evalWestRailTrackX(qR, state.dir, state.terminalTrack).x;
    const zF = -qF;
    const zR = -qR;
    const dx = xF - xR;
    const dz = zF - zR;
    const span = Math.hypot(dx, dz) || 1;
    const fwdX = dx / span;
    const fwdZ = dz / span;
    const sideX = -fwdZ;
    const sideZ = fwdX;

    out.trainId = state.trainId;
    out.carIdx = carIdx;
    out.centerX = (xF + xR) * 0.5;
    out.centerY = WEST_RAIL_HEAD_Y;
    out.centerZ = (zF + zR) * 0.5;
    out.fwdX = fwdX;
    out.fwdZ = fwdZ;
    out.sideX = sideX;
    out.sideZ = sideZ;
    out.yaw = Math.atan2(fwdX, fwdZ);
    out.length = spec.length;
    out.halfWidth = spec.halfWidth;
    out.doorOpen = state.doorOpen;
    out.dir = state.dir;
    out.terminalTrack = state.terminalTrack;
    out.atStationIdx = state.atStationIdx;
    out.statusLabel = state.statusLabel;
    return out;
  }

  const activeHeadlights: ConeLightData[] = [];
  const tmpState = evalWestRailTrainById(0, 0);
  const tmpPose: WestRailCarPose = {
    trainId: 0,
    carIdx: 0,
    centerX: 0,
    centerY: WEST_RAIL_HEAD_Y,
    centerZ: 0,
    fwdX: 0,
    fwdZ: -1,
    sideX: 1,
    sideZ: 0,
    yaw: Math.PI,
    length: 13.8,
    halfWidth: 1.68,
    doorOpen: 0,
    dir: 1,
    terminalTrack: 0,
    atStationIdx: -1,
    statusLabel: 'SILVER ZEPHYR',
  };

  function update(elapsed: number, focusPos: THREE.Vector3, _frustum?: THREE.Frustum) {
    const focusQ = Math.max(0, -focusPos.z);
    const activeIds = findActiveWestRailTrainIds(elapsed, focusQ, 320.0);
    activeHeadlights.length = 0;

    for (let p = 0; p < POOL_SIZE; p++) {
      const slot = slots[p];
      if (p < activeIds.length) {
        const id = activeIds[p];
        slot.active = true;
        slot.trainId = id;
        evalWestRailTrainById(id, elapsed, slot.state);

        for (let ci = 0; ci < 4; ci++) {
          const car = slot.cars[ci];
          computeCarPose(slot.state, ci, car.pose);
          car.group.visible = true;
          car.group.position.set(car.pose.centerX, WEST_RAIL_HEAD_Y, car.pose.centerZ);
          car.group.rotation.y = ci === 3 ? car.pose.yaw + Math.PI : car.pose.yaw;

          for (let di = 0; di < car.doors.length; di++) {
            const d = car.doors[di];
            d.group.position.z = d.baseZ + d.dir * slot.state.doorOpen * 1.28;
          }

          if (car.loco) {
            const isLeading = (slot.state.dir === 1 && ci === 0) || (slot.state.dir === -1 && ci === 3);
            car.loco.headlightLens.material = isLeading ? headlightOnMat : headlightDimMat;
            car.loco.marsLens.material = isLeading ? headlightOnMat : headlightDimMat;
            for (const mm of car.loco.markerMeshes) {
              mm.visible = !isLeading;
            }
          }
        }

        const leadIdx = slot.state.dir === 1 ? 0 : 3;
        const leadPose = slot.cars[leadIdx].pose;
        const dirSign = slot.state.dir;
        const hx = leadPose.centerX + leadPose.fwdX * dirSign * 6.5;
        const hz = leadPose.centerZ + leadPose.fwdZ * dirSign * 6.5;
        activeHeadlights.push({
          id: `west_rail_hl_${id}`,
          origin: new THREE.Vector3(hx, WEST_RAIL_HEAD_Y + 2.04, hz),
          direction: new THREE.Vector3(leadPose.fwdX * dirSign, -0.055, leadPose.fwdZ * dirSign).normalize(),
          cosInner: Math.cos(0.14),
          cosOuter: Math.cos(0.32),
          sinOuter: Math.sin(0.32),
          range: 48,
          color: 0xfff0cc,
          intensity: 3.4,
          isUnderground: false,
        });
      } else {
        slot.active = false;
        for (let ci = 0; ci < 4; ci++) {
          slot.cars[ci].group.visible = false;
        }
      }
    }
  }

  function isOpenDoorAt(carIdx: number, relAlong: number, doorOpen: number): number | null {
    if (doorOpen < 0.45) return null;
    const offsets = getWestRailDoorOffsets(carIdx);
    for (let i = 0; i < offsets.length; i++) {
      if (Math.abs(relAlong - offsets[i]) <= 0.85) return offsets[i];
    }
    return null;
  }

  function findBoardableCarNear(
    wx: number,
    wy: number,
    wz: number,
    elapsed: number,
    maxDist = 2.4
  ): WestRailCarPose | null {
    if (wy < -0.5 || wy > 2.4) return null;
    const focusQ = Math.max(0, -wz);
    const ids = findActiveWestRailTrainIds(elapsed, focusQ, 90.0);
    for (const id of ids) {
      evalWestRailTrainById(id, elapsed, tmpState);
      if (tmpState.doorOpen < 0.45) continue;
      for (const ci of [1, 2]) {
        computeCarPose(tmpState, ci, tmpPose);
        const dx = wx - tmpPose.centerX;
        const dz = wz - tmpPose.centerZ;
        const relAlong = dx * tmpPose.fwdX + dz * tmpPose.fwdZ;
        const relLat = dx * tmpPose.sideX + dz * tmpPose.sideZ;
        if (Math.abs(relLat) <= tmpPose.halfWidth + maxDist && isOpenDoorAt(ci, relAlong, tmpState.doorOpen) !== null) {
          return { ...tmpPose };
        }
      }
    }
    return null;
  }

  function resolveExteriorCollision(
    wx: number,
    wy: number,
    wz: number,
    playerRadius: number,
    elapsed: number
  ): { x: number; z: number } | null {
    if (wy > 4.8 || wy < -0.6) return null;
    const focusQ = Math.max(0, -wz);
    const ids = findActiveWestRailTrainIds(elapsed, focusQ, 90.0);
    let outX = wx;
    let outZ = wz;
    let hit = false;
    for (const id of ids) {
      evalWestRailTrainById(id, elapsed, tmpState);
      for (let ci = 0; ci < 4; ci++) {
        computeCarPose(tmpState, ci, tmpPose);
        const dx = outX - tmpPose.centerX;
        const dz = outZ - tmpPose.centerZ;
        const relAlong = dx * tmpPose.fwdX + dz * tmpPose.fwdZ;
        const relLat = dx * tmpPose.sideX + dz * tmpPose.sideZ;
        const limAlong = tmpPose.length * 0.5 + playerRadius;
        const limLat = tmpPose.halfWidth + playerRadius;
        if (Math.abs(relAlong) < limAlong && Math.abs(relLat) < limLat) {
          if (isOpenDoorAt(ci, relAlong, tmpState.doorOpen) !== null) continue;
          const pushLat = relLat >= 0 ? limLat - relLat : -limLat - relLat;
          outX += tmpPose.sideX * pushLat;
          outZ += tmpPose.sideZ * pushLat;
          hit = true;
        }
      }
    }
    return hit ? { x: outX, z: outZ } : null;
  }

  const _occMat = new THREE.Matrix4();
  const _occQuat = new THREE.Quaternion();
  const _occPos = new THREE.Vector3();
  const _occScale = new THREE.Vector3();
  const _yAxis = new THREE.Vector3(0, 1, 0);

  const appendShadowOccluders: DynamicTrainOccluderAppender = (cone, extrudeDist, bias, getBuffer, ptr) => {
    for (let p = 0; p < POOL_SIZE; p++) {
      const slot = slots[p];
      if (!slot.active) continue;
      for (let ci = 0; ci < 4; ci++) {
        const pose = slot.cars[ci].pose;
        if (!sphereIntersectsCone(pose.centerX, WEST_RAIL_HEAD_Y + 2.2, pose.centerZ, 8.2, cone)) continue;
        const buf = getBuffer(ptr + UNIT_BOX_OCCLUDER.maxOutputTriangles * 9);
        _occPos.set(pose.centerX, WEST_RAIL_HEAD_Y + 2.2, pose.centerZ);
        _occQuat.setFromAxisAngle(_yAxis, pose.yaw);
        _occScale.set(pose.halfWidth * 2, 4.0, pose.length);
        _occMat.compose(_occPos, _occQuat, _occScale);
        ptr = extrudePerspectiveIntoBuffer(UNIT_BOX_OCCLUDER, _occMat, cone.origin, extrudeDist, bias, buf, ptr);
      }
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
    for (let p = 0; p < POOL_SIZE; p++) {
      const slot = slots[p];
      if (!slot.active) continue;
      for (let ci = 0; ci < 4; ci++) {
        const pose = slot.cars[ci].pose;
        const dx = pose.centerX - cameraPos.x;
        const dz = pose.centerZ - cameraPos.z;
        if (dx * dx + dz * dz > 185 * 185) continue;
        const buf = getBuffer(ptr + UNIT_BOX_OCCLUDER.maxOutputTriangles * 9);
        _occPos.set(pose.centerX, WEST_RAIL_HEAD_Y + 2.2, pose.centerZ);
        _occQuat.setFromAxisAngle(_yAxis, pose.yaw);
        _occScale.set(pose.halfWidth * 2, 4.0, pose.length);
        _occMat.compose(_occPos, _occQuat, _occScale);
        ptr = extrudeTemplateIntoBuffer(UNIT_BOX_OCCLUDER, _occMat, lightDir, extrudeDist, bias, buf, ptr);
      }
    }
    return ptr;
  };

  return {
    group,
    update,
    getTrainStateById: (trainId, elapsed, out) => evalWestRailTrainById(trainId, elapsed, out),
    getCarPoseById: (trainId, carIdx, elapsed, out = { ...tmpPose }) => {
      evalWestRailTrainById(trainId, elapsed, tmpState);
      return computeCarPose(tmpState, carIdx, out);
    },
    findBoardableCarNear,
    isOpenDoorAt,
    resolveExteriorCollision,
    getHeadlights: (out) => {
      out.length = 0;
      for (let i = 0; i < activeHeadlights.length; i++) out.push(activeHeadlights[i]);
    },
    getInteriorLights: (out) => {
      out.length = 0;
    },
    appendShadowOccluders,
    appendDirectionalShadowOccluders,
    dispose: () => {
      for (let i = 0; i < ownedGeos.length; i++) ownedGeos[i].dispose();
      for (let i = 0; i < ownedMats.length; i++) ownedMats[i].dispose();
      for (let i = 0; i < ownedTexs.length; i++) ownedTexs[i].dispose();
    },
  };
}
