import * as THREE from 'three';
import { MaterialLibrary } from '../materials';

/**
 * Shared 1930s Streamliner Art Deco Cargo Van geometry & occluder builder.
 * Used by both pooled dynamic traffic (`drivingTrucks.ts`) and parked block props
 * (`streetProps.ts`) so moving and static vans share an identical teardrop silhouette
 * and cast accurate hollow-cab/windowed shadow volumes with zero coplanar triangles.
 */

export const VAN_SCALE = 1.2;
export const VAN_CARGO_FLOOR_Y = 0.72;
export const VAN_RIDER_EYE_OFFSET_Y = 1.50;
export const VAN_HEADLIGHT_X = 0.86;
export const VAN_HEADLIGHT_Y = 1.18;
export const VAN_HEADLIGHT_Z = 2.98;
export const VAN_FRONT_WHEEL_X = 0.96;
export const VAN_FRONT_WHEEL_Y = 0.43 * VAN_SCALE;
export const VAN_FRONT_WHEEL_Z = 1.76 * VAN_SCALE;
export const VAN_REAR_WHEEL_X = 0.96;
export const VAN_REAR_WHEEL_Y = 0.50 * VAN_SCALE;
export const VAN_REAR_WHEEL_Z = -1.56 * VAN_SCALE;
export const VAN_REAR_DOOR_HINGE_X = 0.95;
export const VAN_REAR_DOOR_HINGE_Z = -2.96;

export interface StreamlinerVanOptions {
  variantIdx?: number;
  withCargo?: boolean;
  isDead?: boolean;
  bodyPivotY?: number;
  includeStaticRearDoors?: boolean;
  carLampMat?: THREE.Material;
  tailLampMat?: THREE.Material;
}

export interface VanOccluderBoxSpec {
  w: number;
  h: number;
  d: number;
  x: number;
  y: number;
  z: number;
}

export function resolveVanMaterials(
  mats: MaterialLibrary,
  variantIdx: number,
  isDead = false
): {
  bodyMat: THREE.Material;
  accentMat: THREE.Material;
  chromeMat: THREE.Material;
} {
  const paintPool =
    mats.truckPaints.length > 0 ? mats.truckPaints : [mats.carSedanDark];
  const idx = Math.abs(variantIdx) % paintPool.length;
  const bodyMat = paintPool[idx];
  // Indices 3 (ochre mustard) & 4 (dusty cream) get dark navy/maroon contrast; darker coats get ivory
  const accentMat =
    idx === 3 || idx === 4
      ? idx === 3
        ? mats.carSedanNavy
        : mats.carSedanMaroon
      : mats.silkIvory;
  const chromeMat = isDead
    ? variantIdx % 2 === 0
      ? mats.verdigrisCopper
      : mats.rustedIron
    : mats.chromeTrim;
  return { bodyMat, accentMat, chromeMat };
}

/**
 * Populates `targetGroup` with the sculpted Art Deco streamliner van body
 * (excluding wheels, headlight beams, and—for dynamic vans—the animated rear doors).
 * All new temporary geometries are pushed onto `tmpGeos` so callers can merge and dispose cleanly.
 */
export function populateStreamlinerVanBody(
  targetGroup: THREE.Group,
  tmpGeos: THREE.BufferGeometry[],
  mats: MaterialLibrary,
  opts: StreamlinerVanOptions = {}
): void {
  const variantIdx = opts.variantIdx ?? 0;
  const withCargo = opts.withCargo ?? true;
  const isDead = opts.isDead ?? false;
  const pivotY = opts.bodyPivotY ?? 0;
  const includeStaticRearDoors = opts.includeStaticRearDoors ?? false;
  const lensMat = isDead ? mats.carGlass : opts.carLampMat ?? mats.windowWarmLit;
  const tailMat = isDead ? mats.rustedIron : opts.tailLampMat ?? mats.velvetCrimson;

  const { bodyMat, accentMat, chromeMat } = resolveVanMaterials(
    mats,
    variantIdx,
    isDead
  );

  const track = <T extends THREE.BufferGeometry>(g: T): T => {
    tmpGeos.push(g);
    return g;
  };
  const addBox = (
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
    const m = new THREE.Mesh(track(new THREE.BoxGeometry(w, h, d)), mat);
    m.position.set(x, y - pivotY, z);
    if (rx || ry || rz) m.rotation.set(rx, ry, rz);
    targetGroup.add(m);
    return m;
  };
  const addCyl = (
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
    rz = 0
  ) => {
    const m = new THREE.Mesh(track(new THREE.CylinderGeometry(rt, rb, h, segs)), mat);
    m.position.set(x, y - pivotY, z);
    if (rx || ry || rz) m.rotation.set(rx, ry, rz);
    targetGroup.add(m);
    return m;
  };
  const addTorus = (
    r: number,
    tube: number,
    rSegs: number,
    tSegs: number,
    x: number,
    y: number,
    z: number,
    mat: THREE.Material,
    rx = 0,
    ry = 0,
    rz = 0
  ) => {
    const m = new THREE.Mesh(track(new THREE.TorusGeometry(r, tube, rSegs, tSegs)), mat);
    m.position.set(x, y - pivotY, z);
    if (rx || ry || rz) m.rotation.set(rx, ry, rz);
    targetGroup.add(m);
    return m;
  };

  // 1. Twin steel frame rails, axles, wrap-around Art Deco front bumper & split rear bumper + step
  for (const side of [-1, 1] as const) {
    addBox(0.12, 0.14, 5.74, side * 0.54, 0.51, 0.02, mats.rustedIron);
  }
  addCyl(0.058, 0.058, 1.84, 8, 0, VAN_FRONT_WHEEL_Y, VAN_FRONT_WHEEL_Z, mats.rustedIron, 0, 0, Math.PI * 0.5);
  addCyl(0.058, 0.058, 1.84, 8, 0, VAN_REAR_WHEEL_Y, VAN_REAR_WHEEL_Z, mats.rustedIron, 0, 0, Math.PI * 0.5);

  // Curved Art Deco wrap-around chrome front bumper + angled wings + twin vertical overriders
  addBox(1.96, 0.16, 0.11, 0, 0.44, 3.14, chromeMat);
  for (const side of [-1, 1] as const) {
    addBox(0.14, 0.12, 0.28, side * 1.05, 0.44, 3.04, chromeMat, 0, side * -0.44, 0);
    addBox(0.08, 0.28, 0.08, side * 0.5, 0.45, 3.185, chromeMat);
  }

  // Split rear chrome bumper flanking a central non-slip steel step board
  for (const side of [-1, 1] as const) {
    addBox(0.56, 0.15, 0.11, side * 0.76, 0.44, -3.09, chromeMat);
    addBox(0.075, 0.24, 0.07, side * 0.66, 0.45, -3.13, chromeMat);
  }
  addBox(0.72, 0.07, 0.14, 0, 0.44, -3.08, mats.rustedIron);

  // 2. Sculpted Streamliner Torpedo Prow Nose (ExtrudeGeometry side silhouette)
  const noseShape = new THREE.Shape();
  noseShape.moveTo(1.42, 0.66);
  noseShape.lineTo(2.74, 0.66);
  noseShape.quadraticCurveTo(2.99, 0.68, 3.01, 0.86);
  noseShape.lineTo(2.98, 1.24);
  noseShape.bezierCurveTo(2.92, 1.62, 2.42, 1.84, 1.42, 1.86);
  noseShape.closePath();
  const noseGeo = track(
    new THREE.ExtrudeGeometry(noseShape, {
      depth: 1.24,
      bevelEnabled: true,
      bevelThickness: 0.055,
      bevelSize: 0.045,
      bevelSegments: 2,
      curveSegments: 14,
    })
  );
  noseGeo.translate(0, 0, -0.62);
  noseGeo.rotateY(-Math.PI / 2);
  const noseMesh = new THREE.Mesh(noseGeo, bodyMat);
  noseMesh.position.set(0, -pivotY, 0);
  targetGroup.add(noseMesh);

  // 3. Waterfall Art Deco Chrome Grille, Side Hood Louvers, Center Spine & Winged Mascot
  addBox(0.68, 0.72, 0.09, 0, 1.12, 3.035, mats.rustedIron, -0.08, 0, 0);
  addBox(0.08, 0.86, 0.11, 0, 1.18, 3.095, chromeMat, -0.08, 0, 0);
  const grilleBarSpecs: Array<[number, number, number]> = [
    [0.64, 0.78, 3.065],
    [0.80, 0.92, 3.095],
    [0.88, 1.06, 3.105],
    [0.86, 1.20, 3.09],
    [0.76, 1.34, 3.05],
    [0.60, 1.48, 2.985],
  ];
  for (const [w, y, z] of grilleBarSpecs) {
    addBox(w, 0.042, 0.075, 0, y, z, chromeMat);
  }
  // Horizontal hood louver speed strips + central spine + Art Deco winged ornament
  for (const side of [-1, 1] as const) {
    for (const ly of [1.14, 1.27, 1.40]) {
      addBox(0.06, 0.036, 0.92, side * 0.695, ly, 2.08, chromeMat);
    }
  }
  addBox(0.068, 0.06, 1.02, 0, 1.89, 2.06, chromeMat);
  addBox(0.036, 0.10, 0.28, 0, 1.96, 2.48, chromeMat);
  addBox(0.16, 0.036, 0.12, 0, 1.98, 2.42, chromeMat);

  // 4. Swept Teardrop Front Fenders + Running Boards + Bulged Catwalks + Chrome Bullet Headlamps
  const frontFenderShape = new THREE.Shape();
  frontFenderShape.moveTo(2.86, 0.42);
  frontFenderShape.lineTo(2.69, 0.42);
  frontFenderShape.absarc(VAN_FRONT_WHEEL_Z, VAN_FRONT_WHEEL_Y, 0.57, -0.14, Math.PI + 0.14, false);
  frontFenderShape.lineTo(1.52, 0.34);
  frontFenderShape.lineTo(0.46, 0.34);
  frontFenderShape.lineTo(0.46, 0.46);
  frontFenderShape.lineTo(1.36, 0.46);
  frontFenderShape.bezierCurveTo(1.62, 1.28, 2.54, 1.34, 2.86, 0.58);
  frontFenderShape.closePath();
  const frontFenderGeo = track(
    new THREE.ExtrudeGeometry(frontFenderShape, {
      depth: 0.30,
      bevelEnabled: true,
      bevelThickness: 0.025,
      bevelSize: 0.025,
      bevelSegments: 2,
      curveSegments: 14,
    })
  );
  frontFenderGeo.translate(0, 0, -0.15);
  frontFenderGeo.rotateY(-Math.PI / 2);

  for (const side of [-1, 1] as const) {
    const fMesh = new THREE.Mesh(frontFenderGeo, bodyMat);
    fMesh.position.set(side * 1.01, -pivotY, 0);
    targetGroup.add(fMesh);

    // Chrome running-board molding strip & rubber tread pad (cleanly separated from fender faces)
    addBox(0.05, 0.05, 0.88, side * 1.195, 0.40, 0.94, chromeMat);
    addBox(0.22, 0.06, 0.82, side * 1.03, 0.475, 0.92, mats.carTire);

    // Inner fender catwalk bridging torpedo nose to front fender & faired bullet chrome headlamp
    addBox(0.30, 0.38, 0.62, side * 0.78, 0.94, 2.60, bodyMat, 0.22, 0, 0);
    addCyl(0.145, 0.055, 0.38, 12, side * VAN_HEADLIGHT_X, VAN_HEADLIGHT_Y, 2.75, chromeMat, Math.PI * 0.5, 0, 0);
    const lensMesh = new THREE.Mesh(track(new THREE.SphereGeometry(0.132, 10, 8)), lensMat);
    lensMesh.position.set(side * VAN_HEADLIGHT_X, VAN_HEADLIGHT_Y - pivotY, 2.94);
    targetGroup.add(lensMesh);
  }

  // 5. Forward Cab Enclosure (hollow interior: floorboard, firewall, doors, dashboard, wheel, seat, split V-windshield)
  addBox(1.88, 0.04, 0.76, 0, 0.70, 1.01, mats.weatheredWood);
  addBox(1.92, 0.96, 0.10, 0, 1.24, 1.44, bodyMat); // firewall
  // Half-height partition separating driver compartment from cargo bay
  addBox(1.88, 0.84, 0.08, 0, 1.13, 0.54, bodyMat);
  addBox(1.90, 0.06, 0.10, 0, 1.56, 0.54, chromeMat);

  for (const side of [-1, 1] as const) {
    // Cab door lower body, leather inner trim card & chrome handle (inset inside pillars)
    addBox(0.088, 1.22, 0.78, side * 1.06, 1.29, 1.01, bodyMat);
    addBox(0.036, 0.96, 0.70, side * 0.98, 1.32, 1.01, mats.carInteriorLeather);
    addBox(0.04, 0.034, 0.16, side * 1.115, 1.66, 0.74, chromeMat);
    // Cab window waist & header rails + transparent cab door glass
    addBox(0.116, 0.12, 0.74, side * 1.06, 1.94, 1.01, bodyMat);
    addBox(0.116, 0.12, 0.72, side * 1.06, 2.48, 1.00, bodyMat);
    addBox(0.016, 0.46, 0.62, side * 1.045, 2.21, 1.01, mats.vehicleWindowGlass);
  }

  // Raked Art Deco A-pillars, central V-windshield mullion, V-panes & rounded roof brow w/ 3 clearance lamps
  for (const side of [-1, 1] as const) {
    addBox(0.11, 0.78, 0.10, side * 0.98, 2.21, 1.34, bodyMat, -0.32, 0, 0);
    addBox(0.86, 0.58, 0.02, side * 0.47, 2.20, 1.33, mats.vehicleWindowGlass, -0.32, side * 0.11, 0);
  }
  addBox(0.07, 0.74, 0.10, 0, 2.21, 1.38, chromeMat, -0.32, 0, 0);
  addBox(1.88, 0.11, 0.10, 0, 1.88, 1.44, bodyMat);
  addBox(1.94, 0.14, 0.28, 0, 2.58, 1.24, bodyMat, 0.22, 0, 0);
  for (const cxLamp of [-0.36, 0, 0.36]) {
    const marker = new THREE.Mesh(
      track(new THREE.SphereGeometry(0.048, 8, 6)),
      isDead ? mats.carGlass : mats.taxiSignLit
    );
    marker.position.set(cxLamp, 2.66 - pivotY, 1.28);
    targetGroup.add(marker);
  }

  // Detailed Art Deco Cab Interior: mahogany dash, chrome bezel, glowing dials, wheel, shifter & leather bench
  addBox(1.80, 0.32, 0.24, 0, 1.72, 1.29, mats.mahoganyWood);
  addBox(0.76, 0.16, 0.06, 0.32, 1.73, 1.15, chromeMat);
  for (const gx of [0.12, 0.32, 0.52]) {
    addCyl(0.048, 0.048, 0.032, 10, gx, 1.73, 1.11, isDead ? mats.rustedIron : mats.carDashGlow, Math.PI * 0.5, 0, 0);
  }
  addBox(1.66, 0.18, 0.48, 0, 0.90, 0.88, mats.mahoganyWood);
  addBox(1.70, 0.20, 0.52, 0, 1.11, 0.88, mats.carInteriorLeather);
  addBox(1.66, 0.62, 0.14, 0, 1.49, 0.66, mats.carInteriorLeather, -0.1, 0, 0);
  addCyl(0.032, 0.032, 0.86, 8, 0.44, 1.44, 1.20, chromeMat, -0.62, 0, 0);
  addTorus(0.21, 0.024, 6, 14, 0.44, 1.76, 0.98, mats.mahoganyWood, Math.PI * 0.5 - 0.62, 0, 0);
  addBox(0.38, 0.024, 0.024, 0.44, 1.76, 0.98, chromeMat, -0.62, 0, 0);
  addCyl(0.018, 0.018, 0.62, 6, 0.02, 1.18, 1.12, chromeMat, -0.22, 0, 0);
  const knobMesh = new THREE.Mesh(track(new THREE.SphereGeometry(0.038, 8, 6)), chromeMat);
  knobMesh.position.set(0.02, 1.48 - pivotY, 1.05);
  targetGroup.add(knobMesh);

  // 6. Enclosed Streamliner Cargo Body (low wood floor, wheelwells, arched walls, speedlines, ribbon windows)
  addBox(1.96, 0.045, 4.24, 0, 0.6275, -0.80, mats.rustedIron); // steel subfloor pan [0.605..0.650], [−2.92..+1.32]
  addBox(1.88, 0.04, 3.35, 0, 0.70, -1.195, mats.weatheredWood); // cargo plank deck [0.68..0.72], [−2.87..+0.48]

  // Inner wheelwells inside cargo bay (protruding cleanly inside side walls)
  for (const side of [-1, 1] as const) {
    addBox(0.22, 0.54, 1.24, side * 0.855, 0.97, VAN_REAR_WHEEL_Z, mats.rustedIron);
  }

  // Structural B, C, D corner & intermediate side pillars (wider & taller than panels -> zero coplanar overlaps!)
  for (const side of [-1, 1] as const) {
    for (const pz of [0.54, -1.04, -1.22, -2.52, -2.86]) {
      const topH = pz === -2.86 ? 2.68 : 2.57;
      const botY = pz === -1.22 || pz === -2.52 ? 1.25 : 0.665;
      addBox(0.145, topH - botY, 0.09, side * 1.06, 0.5 * (topH + botY), pz, bodyMat);
    }
    // Lower cargo body panels cleanly embedded between pillar posts (never touching coplanar neighbors!)
    addBox(0.088, 1.22, 1.54, side * 1.06, 1.29, -0.25, bodyMat); // front section [-1.02..+0.52]
    addBox(0.088, 0.60, 1.26, side * 1.06, 1.60, VAN_REAR_WHEEL_Z, bodyMat); // wheel-arch header [-2.50..-1.24]
    addBox(0.088, 1.22, 0.30, side * 1.06, 1.29, -2.69, bodyMat); // rear quarter [-2.84..-2.54]

    // Two-tone Art Deco livery band + triple parallel chrome speedlines (cleanly clear of wall, pillar & rail faces)
    addBox(0.06, 0.32, 3.50, side * 1.125, 1.62, -1.18, accentMat);
    for (const [sy, dLen, cz] of [
      [1.83, 3.54, -1.17],
      [1.43, 3.30, -1.20],
      [1.33, 3.16, -1.25],
    ] as Array<[number, number, number]>) {
      addBox(0.06, 0.042, dLen, side * 1.145, sy, cz, chromeMat);
    }

    // Upper cargo belt rail & roof header + 2 sleek Art Deco horizontal ribbon windows per side
    addBox(0.116, 0.14, 3.42, side * 1.06, 1.95, -1.16, bodyMat);
    addBox(0.116, 0.14, 3.39, side * 1.06, 2.48, -1.16, bodyMat);
    for (const [wzMin, wzMax] of [
      [-2.42, -1.32],
      [-0.94, 0.42],
    ] as Array<[number, number]>) {
      const len = wzMax - wzMin;
      const mid = 0.5 * (wzMin + wzMax);
      addBox(0.016, 0.40, len, side * 1.045, 2.215, mid, mats.vehicleWindowGlass);
      addBox(0.036, 0.032, len + 0.04, side * 1.085, 2.055, mid, chromeMat);
      addBox(0.036, 0.032, len + 0.04, side * 1.085, 2.375, mid, chromeMat);
      addBox(0.036, 0.026, len + 0.02, side * 1.085, 2.215, mid, chromeMat);
    }

    // Streamlined rear fender skirt / spat blister with arched bottom over the upper rear wheel
    const rearSpatShape = new THREE.Shape();
    rearSpatShape.moveTo(-1.12, 0.62);
    rearSpatShape.quadraticCurveTo(-1.12, 1.38, -1.87, 1.44);
    rearSpatShape.quadraticCurveTo(-2.62, 1.38, -2.66, 0.56);
    rearSpatShape.lineTo(-2.36, 0.54);
    rearSpatShape.quadraticCurveTo(-1.87, 0.94, -1.38, 0.58);
    rearSpatShape.closePath();
    const rearSpatGeo = track(
      new THREE.ExtrudeGeometry(rearSpatShape, {
        depth: 0.06,
        bevelEnabled: true,
        bevelThickness: 0.02,
        bevelSize: 0.02,
        bevelSegments: 2,
        curveSegments: 12,
      })
    );
    rearSpatGeo.translate(0, 0, -0.03);
    rearSpatGeo.rotateY(-Math.PI / 2);
    const spatMesh = new THREE.Mesh(rearSpatGeo, bodyMat);
    spatMesh.position.set(side * 1.18, -pivotY, 0);
    targetGroup.add(spatMesh);
    // Twin Art Deco speed bars on rear fender spat
    for (const fy of [0.96, 1.10]) {
      addBox(0.06, 0.042, 1.06, side * 1.22, fy, VAN_REAR_WHEEL_Z, chromeMat);
    }
  }

  // 7. Crowned Streamliner Fastback Roof + Cargo Ceiling Ribs & Dome Lamp + Art Deco Dorsal Fin
  addBox(1.56, 0.11, 3.96, 0, 2.755, -0.86, bodyMat);
  for (const side of [-1, 1] as const) {
    addBox(0.36, 0.11, 3.98, side * 0.87, 2.61, -0.90, bodyMat, 0, 0, side * -0.34);
  }
  addBox(1.12, 0.08, 3.74, 0, 2.835, -0.92, accentMat);
  // Central Art Deco dorsal spine fin + chrome top crest
  addBox(0.10, 0.10, 3.44, 0, 2.90, -1.04, bodyMat);
  addBox(0.05, 0.05, 3.30, 0, 2.955, -1.08, chromeMat);

  // Interior headliner ribs & glowing dome lamp inside cargo compartment
  for (const rz of [0.05, -0.85, -1.75, -2.55]) {
    addBox(1.48, 0.032, 0.055, 0, 2.66, rz, mats.rustedIron);
  }
  addCyl(0.09, 0.09, 0.04, 10, 0, 2.665, -1.30, isDead ? mats.carGlass : mats.carDashGlow);

  // Rear door portal header & threshold sill (+ static rear corner tail lights when included)
  addBox(1.88, 0.20, 0.10, 0, 2.58, -2.86, bodyMat);
  addBox(1.88, 0.14, 0.10, 0, 0.73, -2.86, bodyMat);
  if (includeStaticRearDoors || opts.tailLampMat !== undefined) {
    for (const side of [-1, 1] as const) {
      addCyl(0.072, 0.072, 0.10, 8, side * 0.98, 0.96, -3.02, tailMat, Math.PI * 0.5, 0, 0);
    }
  }

  // 8. Optional interior freight stacked behind cab bulkhead (embedded 14mm into deck to avoid floor coplanars)
  if (withCargo && !isDead) {
    addBox(0.78, 0.78, 0.78, -0.48, VAN_CARGO_FLOOR_Y + 0.376, -0.06, mats.crateWood, 0, 0.06, 0);
    addBox(0.68, 0.64, 0.72, 0.46, VAN_CARGO_FLOOR_Y + 0.306, -0.12, mats.crateWood, 0, -0.09, 0);
    addCyl(0.28, 0.28, 0.90, 12, -0.52, VAN_CARGO_FLOOR_Y + 0.436, -0.76, mats.rustedIron);
  } else if (isDead) {
    // Tipped rusting drum inside abandoned shop/yard van
    addCyl(0.28, 0.28, 0.88, 10, 0.16, VAN_CARGO_FLOOR_Y + 0.28, -0.68, mats.rustedIron, Math.PI * 0.5, 0.35, 0);
  }

  // 9. Static parked vans include closed (or slightly ajar when dead) twin rear doors inline
  if (includeStaticRearDoors) {
    for (const side of [-1, 1] as const) {
      const dg = new THREE.Group();
      dg.position.set(side * VAN_REAR_DOOR_HINGE_X, 0, VAN_REAR_DOOR_HINGE_Z);
      if (isDead && side === 1) {
        dg.rotation.y = -0.34;
      }
      targetGroup.add(dg);
      populateStreamlinerVanRearDoor(dg, tmpGeos, mats, variantIdx, side, pivotY, isDead);
    }
  }
}

/**
 * Builds one hinged Art Deco rear cargo door relative to its outer hinge pivot
 * at `(side * VAN_REAR_DOOR_HINGE_X, 0, VAN_REAR_DOOR_HINGE_Z)`.
 * Doors swing cleanly outward via negative rotation on +X (+side) and positive on -X (-side).
 */
export function populateStreamlinerVanRearDoor(
  targetGroup: THREE.Group,
  tmpGeos: THREE.BufferGeometry[],
  mats: MaterialLibrary,
  variantIdx: number,
  side: -1 | 1,
  bodyPivotY = 0,
  isDead = false
): void {
  const { bodyMat, accentMat, chromeMat } = resolveVanMaterials(
    mats,
    variantIdx,
    isDead
  );
  const inward = -side; // door spans from hinge (lx = 0) to near centerline (lx = inward * 0.91)
  const addBox = (
    w: number,
    h: number,
    d: number,
    lx: number,
    yWorld: number,
    lz: number,
    mat: THREE.Material
  ) => {
    const g = new THREE.BoxGeometry(w, h, d);
    tmpGeos.push(g);
    const m = new THREE.Mesh(g, mat);
    m.position.set(lx, yWorld - bodyPivotY, lz);
    targetGroup.add(m);
  };

  // Lower solid painted door leaf + inset wooden inner liner + Art Deco livery band + chrome belt molding & latch
  addBox(0.90, 0.98, 0.052, inward * 0.46, 1.27, 0.0, bodyMat);
  addBox(0.82, 0.86, 0.03, inward * 0.46, 1.27, 0.03, mats.weatheredWood);
  addBox(0.84, 0.20, 0.032, inward * 0.46, 1.57, -0.022, accentMat);
  addBox(0.86, 0.04, 0.044, inward * 0.46, 1.43, -0.038, chromeMat);
  addBox(0.86, 0.04, 0.044, inward * 0.46, 1.705, -0.038, chromeMat);
  addBox(0.04, 0.16, 0.056, inward * 0.83, 1.57, -0.044, chromeMat); // vertical Art Deco handle

  // Upper door window surround (stiles inset in X and thinner in Z so zero coplanar faces) + top rail + transparent glass
  addBox(0.085, 0.74, 0.032, inward * 0.07, 2.115, 0.0, bodyMat); // hinge stile
  addBox(0.085, 0.74, 0.032, inward * 0.85, 2.115, 0.0, bodyMat); // center stile
  addBox(0.72, 0.11, 0.052, inward * 0.46, 2.445, 0.0, bodyMat); // top rail
  addBox(0.68, 0.50, 0.016, inward * 0.46, 2.115, 0.0, mats.vehicleWindowGlass);
}

/**
 * Box occluder layout matching the hollow-cab & windowed cargo body so moonlight
 * and directional shadows stream cleanly through the V-windshield, side ribbon windows,
 * and rear door windows.
 */
export function buildStreamlinerVanOccluderSpecs(
  bodyPivotY = 0
): VanOccluderBoxSpec[] {
  const specs: VanOccluderBoxSpec[] = [
    // Torpedo nose & front bumper/fender skirts
    { w: 1.42, h: 1.24, d: 1.66, x: 0, y: 1.26 - bodyPivotY, z: 2.24 },
    // Front & rear wheel/axle blocks
    { w: 2.26, h: 1.02, d: 1.02, x: 0, y: 0.52 - bodyPivotY, z: VAN_FRONT_WHEEL_Z },
    { w: 2.28, h: 1.18, d: 1.18, x: 0, y: 0.59 - bodyPivotY, z: VAN_REAR_WHEEL_Z },
    // Cargo & cab floor pan
    { w: 2.02, h: 0.14, d: 4.38, x: 0, y: 0.67 - bodyPivotY, z: -0.74 },
    // Left & right lower cab/cargo walls + rear fender spats (leaves upper ribbon windows open)
    { w: 0.18, h: 1.24, d: 4.34, x: -1.07, y: 1.32 - bodyPivotY, z: -0.78 },
    { w: 0.18, h: 1.24, d: 4.34, x: 1.07, y: 1.32 - bodyPivotY, z: -0.78 },
    // Crowned fastback roof slab
    { w: 1.98, h: 0.24, d: 4.06, x: 0, y: 2.71 - bodyPivotY, z: -0.84 },
    // Corner & intermediate upper window pillars
    { w: 0.14, h: 0.66, d: 0.14, x: -1.02, y: 2.24 - bodyPivotY, z: 1.32 },
    { w: 0.14, h: 0.66, d: 0.14, x: 1.02, y: 2.24 - bodyPivotY, z: 1.32 },
    { w: 0.14, h: 0.66, d: 0.14, x: -1.06, y: 2.24 - bodyPivotY, z: 0.54 },
    { w: 0.14, h: 0.66, d: 0.14, x: 1.06, y: 2.24 - bodyPivotY, z: 0.54 },
    { w: 0.14, h: 0.66, d: 0.18, x: -1.06, y: 2.24 - bodyPivotY, z: -1.13 },
    { w: 0.14, h: 0.66, d: 0.18, x: 1.06, y: 2.24 - bodyPivotY, z: -1.13 },
    { w: 0.14, h: 0.72, d: 0.16, x: -1.02, y: 2.22 - bodyPivotY, z: -2.92 },
    { w: 0.14, h: 0.72, d: 0.16, x: 1.02, y: 2.22 - bodyPivotY, z: -2.92 },
  ];
  return specs;
}
