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
 * Pool of 4 reusable 4-car articulated consists:
 *   Car 0 (North): Sculpted 1930s EMD E-unit bulldog slant-nose diesel locomotive
 *   Car 1:         Luxury fluted-silver Dining Coach (walkable, white-linen booths & table lamps)
 *   Car 2:         Luxury fluted-silver Parlor-Observation Lounge (walkable, swivel armchairs)
 *   Car 3 (South): Sculpted 1930s EMD E-unit bulldog slant-nose diesel locomotive (reversed)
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
  ctx.fillStyle = '#dce2ea';
  ctx.fillRect(0, 0, 256, 256);
  // Crisp horizontal stainless-steel streamliner fluting ribs with subtle specular highlight bands
  for (let y = 0; y < 256; y += 8) {
    ctx.fillStyle = '#f6f8fb';
    ctx.fillRect(0, y, 256, 2);
    ctx.fillStyle = '#cfd7e2';
    ctx.fillRect(0, y + 2, 256, 2);
    ctx.fillStyle = '#8b96a6';
    ctx.fillRect(0, y + 4, 256, 2);
    ctx.fillStyle = '#bcc5d1';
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
  ctx.fillStyle = '#2d333b';
  ctx.fillRect(0, 0, 128, 64);
  for (let y = 4; y < 60; y += 6) {
    ctx.fillStyle = '#c8d1dc';
    ctx.fillRect(4, y, 120, 2);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

/**
 * Creates the iconic sculpted 1930s EMD E-unit bulldog slant-nose prow profile
 * extruded across width `w` (nose points along +Z).
 */
function createEmdNoseGeometry(w: number, noseLen: number): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  // 2D shape in (z, y) coords -> rotated so shape X becomes world +Z and depth becomes X
  shape.moveTo(0, 0.72);
  shape.lineTo(noseLen * 0.72, 0.72);
  shape.quadraticCurveTo(noseLen * 1.05, 0.78, noseLen, 1.55);
  shape.quadraticCurveTo(noseLen * 0.96, 2.22, noseLen * 0.62, 2.52);
  shape.lineTo(0.45, 2.75);
  // Raked cab windshield & curved turret brow
  shape.quadraticCurveTo(0.18, 3.22, -0.35, 3.68);
  shape.quadraticCurveTo(-0.85, 3.92, -1.6, 3.96);
  shape.lineTo(-1.6, 0.72);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: w,
    bevelEnabled: true,
    bevelThickness: 0.14,
    bevelSize: 0.10,
    bevelSegments: 2,
    curveSegments: 10,
  });
  geo.translate(0, 0, -w * 0.5);
  // Rotate so shape +X -> +Z, extrusion depth -> X
  geo.rotateY(-Math.PI / 2);
  return geo;
}

// Vestibule door longitudinal offsets in car-local coordinates (+Z = north / front of car)
export function getWestRailDoorOffsets(carIdx: number): readonly number[] {
  if (carIdx === 1 || carIdx === 2) return [-4.4, 4.4];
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
      metalness: 0.78,
      roughness: 0.24,
    })
  );
  const smoothSilverMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      metalness: 0.80,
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
      metalness: 0.28,
      roughness: 0.34,
    })
  );
  const louverMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xadb7c4,
      map: louverTex ?? undefined,
      metalness: 0.62,
      roughness: 0.38,
    })
  );
  const glassMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xffe4b8,
      emissive: 0xffc878,
      emissiveIntensity: 0.55,
      transparent: true,
      opacity: 0.48,
      roughness: 0.12,
      metalness: 0.25,
      side: THREE.DoubleSide,
    })
  );
  const windshieldMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x1d2935,
      roughness: 0.14,
      metalness: 0.55,
      transparent: true,
      opacity: 0.82,
    })
  );
  const portholeGlowMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xffe6b3,
      emissive: 0xffb85c,
      emissiveIntensity: 0.95,
      roughness: 0.22,
    })
  );
  const bogieMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x262b30,
      roughness: 0.72,
      metalness: 0.62,
    })
  );
  const bellowsMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x1c1e22,
      roughness: 0.88,
      metalness: 0.12,
    })
  );
  const brassMat = mats.agedBrass;
  const interiorWoodMat = mats.mahoganyWood;
  const carpetMat = regMat(new THREE.MeshStandardMaterial({ color: 0x6b1e23, roughness: 0.88 }));
  const linenMat = regMat(new THREE.MeshStandardMaterial({ color: 0xf4efe6, roughness: 0.75 }));
  const lampGlowMat = regMat(new THREE.MeshBasicMaterial({ color: 0xffe3a8 }));
  const headlightOnMat = regMat(new THREE.MeshBasicMaterial({ color: 0xfff6dc }));
  const headlightDimMat = regMat(new THREE.MeshBasicMaterial({ color: 0x5c584c }));
  const markerRedMat = regMat(new THREE.MeshBasicMaterial({ color: 0xff3b2f }));

  const wheelGeo = regGeo(new THREE.CylinderGeometry(0.42, 0.42, 0.18, 12));
  wheelGeo.rotateZ(Math.PI / 2);
  const bogieFrameGeo = regGeo(new THREE.BoxGeometry(1.92, 0.34, 3.35));
  const chairSeatGeo = regGeo(new THREE.BoxGeometry(0.56, 0.14, 0.54));
  const chairBackGeo = regGeo(new THREE.BoxGeometry(0.56, 0.58, 0.12));
  const tablePedGeo = regGeo(new THREE.CylinderGeometry(0.05, 0.08, 0.66, 8));
  const tableTopGeo = regGeo(new THREE.BoxGeometry(0.68, 0.06, 0.74));
  const lampShadeGeo = regGeo(new THREE.CylinderGeometry(0.07, 0.12, 0.14, 8));
  const emdNoseGeo = regGeo(createEmdNoseGeometry(2.84, 2.75));
  const portholeRingGeo = regGeo(new THREE.TorusGeometry(0.28, 0.045, 6, 14));
  portholeRingGeo.rotateY(Math.PI / 2);
  const portholeGlassGeo = regGeo(new THREE.CylinderGeometry(0.25, 0.25, 0.06, 12));
  portholeGlassGeo.rotateZ(Math.PI / 2);

  const addBogie = (parent: THREE.Group, localZ: number, threeAxle: boolean) => {
    const bg = new THREE.Group();
    bg.position.set(0, 0.42, localZ);
    const frame = new THREE.Mesh(bogieFrameGeo, bogieMat);
    frame.position.y = 0.08;
    bg.add(frame);
    const axles = threeAxle ? [-1.22, 0, 1.22] : [-0.98, 0.98];
    for (const az of axles) {
      for (const sgn of [-1, 1] as const) {
        const w = new THREE.Mesh(wheelGeo, bogieMat);
        w.position.set(sgn * 0.72, 0, az);
        bg.add(w);
      }
    }
    parent.add(bg);
  };

  interface BuiltLoco {
    root: THREE.Group;
    headlightLens: THREE.Mesh;
    marsLens: THREE.Mesh;
    markerMeshes: THREE.Mesh[];
  }

  interface BuiltCoach {
    root: THREE.Group;
    doors: Array<{ mesh: THREE.Mesh; baseZ: number; dir: number; side: -1 | 1 }>;
  }

  /**
   * Sculpted 1930s EMD E-unit bulldog slant-nose diesel locomotive (+Z = nose forward).
   */
  function buildEmdLocomotive(): BuiltLoco {
    const root = new THREE.Group();
    const len = 12.6;
    const w = 3.04;

    // Main fluted stainless carbody (z ∈ [-6.3, +3.7])
    const body = new THREE.Mesh(regGeo(new THREE.BoxGeometry(w, 2.75, 10.0)), flutedSilverMat);
    body.position.set(0, 2.15, -1.3);
    root.add(body);

    // Streamlined rounded roof spanning carbody back to rear vestibule
    const roof = new THREE.Mesh(
      regGeo(new THREE.CylinderGeometry(w * 0.5, w * 0.5, 10.4, 14, 1, false, 0, Math.PI)),
      smoothSilverMat
    );
    roof.rotation.z = Math.PI / 2;
    roof.rotation.y = Math.PI / 2;
    roof.scale.set(1, 0.52, 1);
    roof.position.set(0, 3.52, -1.5);
    root.add(roof);

    // Sculpted extruded EMD bulldog slant-nose prow (attached at z = +3.5, extending to +6.25)
    const nose = new THREE.Mesh(emdNoseGeo, smoothSilverMat);
    nose.position.set(0, 0, 3.5);
    root.add(nose);

    // Streamlined sloped pilot / cowcatcher & coupler pocket
    const pilot = new THREE.Mesh(regGeo(new THREE.BoxGeometry(w - 0.16, 0.56, 0.9)), bogieMat);
    pilot.position.set(0, 0.54, len * 0.5 - 0.25);
    pilot.rotation.x = 0.22;
    const coupler = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.36, 0.28, 0.65)), bogieMat);
    coupler.position.set(0, 0.64, len * 0.5 + 0.18);
    root.add(pilot, coupler);

    // Bold Art Deco crimson speed-stripe & polished chrome wings wrapping sides and meeting in nose V-chevron
    for (const sgn of [-1, 1] as const) {
      const sx = sgn * (w * 0.5 + 0.015);
      const stripe = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.05, 0.26, 10.2)), crimsonStripeMat);
      stripe.position.set(sx, 1.92, -1.1);
      const chromeHi = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.06, 0.08, 10.4)), chromeTrimMat);
      chromeHi.position.set(sx + sgn * 0.01, 2.09, -1.0);
      const chromeLo = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.06, 0.06, 10.4)), chromeTrimMat);
      chromeLo.position.set(sx + sgn * 0.01, 1.75, -1.0);
      // Swept forward nose wing bars
      const wing = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.06, 0.22, 2.3)), crimsonStripeMat);
      wing.position.set(sgn * 1.48, 1.76, 4.95);
      wing.rotation.y = -sgn * 0.16;
      wing.rotation.x = 0.18;
      root.add(stripe, chromeHi, chromeLo, wing);

      // 3 iconic EMD chrome-bezeled circular porthole engine-room windows per side
      for (const pz of [-4.1, -1.6, 0.9]) {
        const ring = new THREE.Mesh(portholeRingGeo, chromeTrimMat);
        ring.position.set(sx + sgn * 0.02, 2.66, pz);
        const glass = new THREE.Mesh(portholeGlassGeo, portholeGlowMat);
        glass.position.set(sx + sgn * 0.01, 2.66, pz);
        root.add(ring, glass);
      }

      // Stainless steel air intake louver grilles along upper shoulder
      const louver = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.06, 0.56, 7.6)), louverMat);
      louver.position.set(sx, 3.16, -1.5);
      root.add(louver);

      // Cab side window with warm interior glow
      const cabWin = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.06, 0.62, 1.35)), glassMat);
      cabWin.position.set(sx, 3.04, 2.45);
      root.add(cabWin);
    }

    // Split-vee angled front windshield with central chrome mullion divider
    for (const sgn of [-1, 1] as const) {
      const pane = new THREE.Mesh(regGeo(new THREE.BoxGeometry(1.18, 0.68, 0.12)), windshieldMat);
      pane.position.set(sgn * 0.62, 3.02, 3.56);
      pane.rotation.y = -sgn * 0.24;
      pane.rotation.x = -0.34;
      root.add(pane);
    }
    const mullion = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.11, 0.72, 0.18)), chromeTrimMat);
    mullion.position.set(0, 3.03, 3.68);
    mullion.rotation.x = -0.34;
    root.add(mullion);

    // Chrome nose V-chevron winged emblem + anti-climber grille slats
    for (let i = 0; i < 4; i++) {
      const slat = new THREE.Mesh(regGeo(new THREE.BoxGeometry(1.55 - i * 0.16, 0.065, 0.16)), chromeTrimMat);
      slat.position.set(0, 1.12 + i * 0.24, 6.26 - i * 0.06);
      root.add(slat);
    }
    const emblem = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.32, 0.32, 0.09, 14)), crimsonStripeMat);
    emblem.rotation.x = Math.PI / 2;
    emblem.position.set(0, 1.88, 6.18);
    const emblemRing = new THREE.Mesh(regGeo(new THREE.TorusGeometry(0.33, 0.045, 6, 14)), chromeTrimMat);
    emblemRing.position.set(0, 1.88, 6.20);
    root.add(emblem, emblemRing);

    // Twin vertical headlights: upper Mars warning light + lower main twin-beam headlight
    const marsHousing = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.24, 0.28, 0.56, 10)), chromeTrimMat);
    marsHousing.rotation.x = Math.PI / 2;
    marsHousing.position.set(0, 3.44, 3.22);
    const marsLens = new THREE.Mesh(regGeo(new THREE.SphereGeometry(0.19, 8, 6)), headlightOnMat);
    marsLens.position.set(0, 3.44, 3.48);

    const hlHousing = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.28, 0.34, 0.72, 10)), chromeTrimMat);
    hlHousing.rotation.x = Math.PI / 2;
    hlHousing.position.set(0, 2.38, 5.22);
    const headlightLens = new THREE.Mesh(regGeo(new THREE.SphereGeometry(0.23, 8, 6)), headlightOnMat);
    headlightLens.position.set(0, 2.38, 5.56);
    root.add(marsHousing, marsLens, hlHousing, headlightLens);

    // Trailing red marker lights mounted below windshield corners
    const markerMeshes: THREE.Mesh[] = [];
    for (const sgn of [-1, 1] as const) {
      const mMesh = new THREE.Mesh(regGeo(new THREE.SphereGeometry(0.11, 8, 6)), markerRedMat);
      mMesh.position.set(sgn * 1.15, 2.35, 5.56);
      root.add(mMesh);
      markerMeshes.push(mMesh);
    }

    // Roofline diesel details: radiator fan housings, twin exhaust stacks & brass air-chime horns
    for (const fz of [-4.6, -2.4, -0.2]) {
      const fan = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.62, 0.68, 0.18, 12)), bogieMat);
      fan.position.set(0, 4.28, fz);
      root.add(fan);
    }
    for (const ez of [-3.4, -1.2]) {
      const stack = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.19, 0.22, 0.36, 8)), bogieMat);
      stack.position.set(0, 4.38, ez);
      root.add(stack);
    }
    for (const sgn of [-1, 1] as const) {
      const horn = new THREE.Mesh(regGeo(new THREE.CylinderGeometry(0.05, 0.10, 0.56, 8)), brassMat);
      horn.rotation.x = Math.PI / 2;
      horn.position.set(sgn * 0.42, 4.28, 2.15);
      root.add(horn);
    }

    // Rear accordion diaphragm connecting cleanly to coach
    const diaphragm = new THREE.Mesh(regGeo(new THREE.BoxGeometry(2.1, 2.45, 0.42)), bellowsMat);
    diaphragm.position.set(0, 2.05, -len * 0.5 - 0.12);
    root.add(diaphragm);

    // Heavy 3-axle A1A-A1A Blomberg diesel trucks
    addBogie(root, 3.65, true);
    addBogie(root, -3.95, true);

    return { root, headlightLens, marsLens, markerMeshes };
  }

  /**
   * Walkable luxury fluted-silver coach (Car 1 = Dining Car, Car 2 = Parlor-Observation Lounge).
   */
  function buildCoach(isLounge: boolean): BuiltCoach {
    const root = new THREE.Group();
    const len = 11.8;
    const w = 3.04;
    const floorRelY = WEST_RAIL_FLOOR_Y - WEST_RAIL_HEAD_Y; // 0.73m above railhead
    const doors: BuiltCoach['doors'] = [];

    // Floor slab + burgundy velvet aisle carpet
    const floor = new THREE.Mesh(regGeo(new THREE.BoxGeometry(w, 0.26, len)), smoothSilverMat);
    floor.position.y = floorRelY - 0.13;
    const carpet = new THREE.Mesh(regGeo(new THREE.BoxGeometry(1.18, 0.03, len - 0.3)), carpetMat);
    carpet.position.y = floorRelY + 0.015;
    root.add(floor, carpet);

    // Streamlined arched roof + glowing Art Deco cove ceiling strip
    const roof = new THREE.Mesh(
      regGeo(new THREE.CylinderGeometry(w * 0.5, w * 0.5, len, 12, 1, false, 0, Math.PI)),
      smoothSilverMat
    );
    roof.rotation.z = Math.PI / 2;
    roof.rotation.y = Math.PI / 2;
    roof.scale.set(1, 0.52, 1);
    roof.position.set(0, 3.16, 0);
    const coveLight = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.66, 0.06, len - 1.2)), lampGlowMat);
    coveLight.position.set(0, 3.35, 0);
    root.add(roof, coveLight);

    // Fluted stainless lower skirts, crimson speed stripe, panoramic windows & sliding vestibule doors
    const doorOffsets = getWestRailDoorOffsets(isLounge ? 2 : 1);
    for (const sgn of [-1, 1] as const) {
      const sx = sgn * (w * 0.5 - 0.04);
      const lower = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.10, 1.05, len)), flutedSilverMat);
      lower.position.set(sx, floorRelY + 0.525, 0);
      const stripe = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.12, 0.20, len)), crimsonStripeMat);
      stripe.position.set(sx + sgn * 0.01, floorRelY + 0.88, 0);
      const winBand = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.06, 0.98, len - 2.6)), glassMat);
      winBand.position.set(sx, floorRelY + 1.54, 0);
      const upper = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.10, 0.42, len)), smoothSilverMat);
      upper.position.set(sx, floorRelY + 2.24, 0);
      root.add(lower, stripe, winBand, upper);

      for (const dz of doorOffsets) {
        const doorMesh = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.12, 2.02, 0.94)), chromeTrimMat);
        doorMesh.position.set(sx + sgn * 0.02, floorRelY + 1.01, dz);
        root.add(doorMesh);
        doors.push({ mesh: doorMesh, baseZ: dz, dir: dz >= 0 ? -1 : 1, side: sgn });
      }
    }

    // Rich luxury interior furniture
    for (const lz of [-2.4, 0.0, 2.4]) {
      for (const sgn of [-1, 1] as const) {
        const seat = new THREE.Mesh(chairSeatGeo, interiorWoodMat);
        seat.position.set(sgn * 1.02, floorRelY + 0.44, lz - 0.55);
        const back = new THREE.Mesh(chairBackGeo, interiorWoodMat);
        back.position.set(sgn * 1.02, floorRelY + 0.72, lz - 0.78);
        root.add(seat, back);

        if (!isLounge) {
          // Dining Car: white-linen tables & glowing brass Art Deco table lamps
          const ped = new THREE.Mesh(tablePedGeo, chromeTrimMat);
          ped.position.set(sgn * 1.02, floorRelY + 0.34, lz + 0.08);
          const top = new THREE.Mesh(tableTopGeo, linenMat);
          top.position.set(sgn * 1.02, floorRelY + 0.70, lz + 0.08);
          const lamp = new THREE.Mesh(lampShadeGeo, lampGlowMat);
          lamp.position.set(sgn * 1.02, floorRelY + 0.92, lz + 0.08);
          root.add(ped, top, lamp);
        } else {
          // Parlor-Observation Lounge: opposing brass accent lamp & side table
          const sideTop = new THREE.Mesh(regGeo(new THREE.BoxGeometry(0.42, 0.05, 0.42)), brassMat);
          sideTop.position.set(sgn * 1.08, floorRelY + 0.52, lz + 0.08);
          const lamp = new THREE.Mesh(lampShadeGeo, lampGlowMat);
          lamp.position.set(sgn * 1.08, floorRelY + 0.68, lz + 0.08);
          root.add(sideTop, lamp);
        }
      }
    }

    // End gangway bellows connecting cars seamlessly
    for (const sgn of [-1, 1] as const) {
      const bellows = new THREE.Mesh(regGeo(new THREE.BoxGeometry(2.05, 2.38, 0.36)), bellowsMat);
      bellows.position.set(0, 2.02, sgn * (len * 0.5 + 0.14));
      root.add(bellows);
    }

    addBogie(root, 3.9, false);
    addBogie(root, -3.9, false);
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
    length: 12.6,
    halfWidth: 1.54,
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
          // Car 3 (south EMD loco) faces south (-Z) so its bulldog nose leads southbound!
          car.group.rotation.y = ci === 3 ? car.pose.yaw + Math.PI : car.pose.yaw;

          for (let di = 0; di < car.doors.length; di++) {
            const d = car.doors[di];
            d.mesh.position.z = d.baseZ + d.dir * slot.state.doorOpen * 0.88;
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

        // Active volumetric headlight cone on whichever EMD unit is leading
        const leadIdx = slot.state.dir === 1 ? 0 : 3;
        const leadPose = slot.cars[leadIdx].pose;
        const dirSign = slot.state.dir;
        const hx = leadPose.centerX + leadPose.fwdX * dirSign * 6.0;
        const hz = leadPose.centerZ + leadPose.fwdZ * dirSign * 6.0;
        activeHeadlights.push({
          id: `west_rail_hl_${id}`,
          origin: new THREE.Vector3(hx, WEST_RAIL_HEAD_Y + 2.38, hz),
          direction: new THREE.Vector3(leadPose.fwdX * dirSign, -0.055, leadPose.fwdZ * dirSign).normalize(),
          cosInner: Math.cos(0.14),
          cosOuter: Math.cos(0.32),
          sinOuter: Math.sin(0.32),
          range: 46,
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
      if (Math.abs(relAlong - offsets[i]) <= 0.78) return offsets[i];
    }
    return null;
  }

  function findBoardableCarNear(
    wx: number,
    wy: number,
    wz: number,
    elapsed: number,
    maxDist = 2.2
  ): WestRailCarPose | null {
    if (wy < -0.5 || wy > 2.2) return null;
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
    if (wy > 4.6 || wy < -0.6) return null;
    const focusQ = Math.max(0, -wz);
    const ids = findActiveWestRailTrainIds(elapsed, focusQ, 80.0);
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
        if (!sphereIntersectsCone(pose.centerX, WEST_RAIL_HEAD_Y + 2.0, pose.centerZ, 7.2, cone)) continue;
        const buf = getBuffer(ptr + UNIT_BOX_OCCLUDER.maxOutputTriangles * 9);
        _occPos.set(pose.centerX, WEST_RAIL_HEAD_Y + 2.0, pose.centerZ);
        _occQuat.setFromAxisAngle(_yAxis, pose.yaw);
        _occScale.set(pose.halfWidth * 2, 3.6, pose.length);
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
        if (dx * dx + dz * dz > 175 * 175) continue;
        const buf = getBuffer(ptr + UNIT_BOX_OCCLUDER.maxOutputTriangles * 9);
        _occPos.set(pose.centerX, WEST_RAIL_HEAD_Y + 2.0, pose.centerZ);
        _occQuat.setFromAxisAngle(_yAxis, pose.yaw);
        _occScale.set(pose.halfWidth * 2, 3.6, pose.length);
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
