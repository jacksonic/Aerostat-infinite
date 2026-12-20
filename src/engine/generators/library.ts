import * as THREE from 'three';
import {
  CityBlockRecord,
  CollisionBox,
  LightAnchor,
  StaticOccluderRecord,
  SubwayStationZone,
} from '../../types/world';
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
  MAIN_STAIR_BOT_Z,
  MAIN_STAIR_MAX_X,
  MAIN_STAIR_MIN_X,
  MAIN_STAIR_TOP_Z,
  SubwayStationGenerator,
} from './subwayStation';

/**
 * Metropolitan Public Library — grand two-block Beaux-Arts landmark east of Union Station.
 *
 * Occupies blocks (bx = 1, bz = 0) and (bx = 2, bz = 0), bridging over omitted
 * N-S street sx = 2 (x = 105.0).
 *
 * Symmetrical about Central Rotunda center (wx = 105.0, wz = 0.0):
 *   - Opposite Union East Streetcar Platform: wx ∈ [39.55, 43.95] (left untouched at y = 0.28!)
 *   - West Approach Terrace & Steps: wx ∈ [49.0, 59.5], wz ∈ [-14.0, +14.0]
 *   - West Wing (Grand Reading Room & Perimeter Stacks): wx ∈ [59.5, 88.0], wz ∈ [-20.0, +20.0]
 *   - Central Rotunda + Copper Dome & Cupola: center (105.0, 0.0), outer radius 18.5m, peak 35.5m
 *   - East Wing (Multi-Bay Stacks & Curatorial Offices): wx ∈ [122.0, 150.5], wz ∈ [-20.0, +20.0]
 *     (clears block (2,0) Green Line subway stair at wx ∈ [152.2, 156.6], wz ∈ [-22.425, -11.425]!)
 *   - East Entry Steps: wx ∈ [150.5, 155.5], wz ∈ [-6.5, +6.5]
 */

export const LIBRARY_FLOOR_Y = 1.20;
export const LIBRARY_MEZZ_Y = 6.80;
export const LIBRARY_ROTUNDA_X = 105.0;
export const LIBRARY_ROTUNDA_Z = 0.0;

export function isLibraryBlock(bx: number, bz: number): boolean {
  return bz === 0 && (bx === 1 || bx === 2);
}

/**
 * World-space ground elevation inside the Metropolitan Public Library footprint.
 * Returns null outside walkable library surfaces so subway stairs on (2, 0) and
 * the Opposite Union East Streetcar Platform fall through cleanly.
 */
export function getLibraryGroundHeightAt(
  x: number,
  z: number,
  currentFootY: number
): number | null {
  if (x < 48.8 || x > 155.7 || Math.abs(z) > 20.5) return null;

  // Block (2, 0) Green Line subway stair well — always fall through to subway station logic
  if (x >= 152.1 && x <= 156.7 && z >= -22.55 && z <= -11.35) {
    return null;
  }

  // West ceremonial steps (wx: 51.0 → 56.0 rises 0.14 → 1.20) & terrace (56.0 → 59.5)
  if (x >= 50.8 && x < 56.0 && Math.abs(z) <= 13.5) {
    const t = THREE.MathUtils.clamp((x - 51.0) / 5.0, 0, 1);
    return THREE.MathUtils.lerp(0.14, LIBRARY_FLOOR_Y, t);
  }
  if (x >= 56.0 && x < 59.5 && Math.abs(z) <= 14.0) {
    return LIBRARY_FLOOR_Y;
  }

  // East entry steps (wx: 150.5 → 155.5 descends 1.20 → 0.14, south of subway stairs)
  if (x > 150.5 && x <= 155.5 && Math.abs(z) <= 6.5) {
    const t = THREE.MathUtils.clamp((155.5 - x) / 5.0, 0, 1);
    return THREE.MathUtils.lerp(0.14, LIBRARY_FLOOR_Y, t);
  }

  // Interior footprint check (wings + rotunda)
  const inWing = ((x >= 59.5 && x <= 88.0) || (x >= 122.0 && x <= 150.5)) && Math.abs(z) <= 20.0;
  const distRotunda = Math.hypot(x - LIBRARY_ROTUNDA_X, z - LIBRARY_ROTUNDA_Z);
  const inRotunda = distRotunda <= 18.2;
  if (!inWing && !inRotunda) return null;

  // Twin Grand Marble Staircases on north & south flanks of Central Rotunda
  // Climb from wx = 98.0 (y = 1.20) to wx = 112.0 (y = 6.80)
  if (x >= 97.8 && x <= 112.2 && Math.abs(z) >= 12.4 && Math.abs(z) <= 15.4) {
    const t = THREE.MathUtils.clamp((x - 98.0) / 14.0, 0, 1);
    const stairY = THREE.MathUtils.lerp(LIBRARY_FLOOR_Y, LIBRARY_MEZZ_Y, t);
    if (currentFootY >= stairY - 1.55 && currentFootY <= stairY + 1.55) {
      return stairY;
    }
  }

  // Mezzanine balcony level (y = 6.80) when player is already near/above mezzanine height
  if (currentFootY >= LIBRARY_MEZZ_Y - 1.5) {
    const onRotundaMezz = distRotunda >= 12.3 && distRotunda <= 17.8;
    const onWingMezz =
      ((x >= 59.8 && x <= 88.2) || (x >= 121.8 && x <= 150.2)) &&
      Math.abs(z) >= 12.2 &&
      Math.abs(z) <= 19.7;
    if (onRotundaMezz || onWingMezz) {
      return LIBRARY_MEZZ_Y;
    }
  }

  return LIBRARY_FLOOR_Y;
}

export function createLibraryGenerator(
  ctx: CityBuilderContext,
  streetProps: StreetPropsGenerator,
  subway: SubwayStationGenerator
) {
  const {
    mats,
    isSoftwareGl,
    regMat,
    streetPlaneGeo,
    sidewalkGeo,
    pushStaticBoxCaster,
    finalizeBlockShadowMesh,
  } = ctx;
  const { buildStreetlamp } = streetProps;
  const { addGroundWithSubwayCutout, buildSubwayStation } = subway;

  // Library-specific architectural & interior materials
  const creamMarbleMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0xe6dfd0, roughness: 0.34, metalness: 0.05 })
  );
  const darkMarbleMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0x3b3d42, roughness: 0.28, metalness: 0.08 })
  );
  const bankerGreenMat = regMat(
    new THREE.MeshBasicMaterial({ color: 0x57d47c })
  );
  const domeCopperMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0x4f7f73, roughness: 0.42, metalness: 0.48 })
  );
  const glassOculusMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xd9edf2,
      emissive: 0x9ec6d4,
      emissiveIntensity: 0.35,
      roughness: 0.2,
      metalness: 0.1,
      transparent: true,
      opacity: 0.58,
      side: THREE.DoubleSide,
    })
  );
  const frostedOfficeGlassMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xd6e1df,
      roughness: 0.55,
      metalness: 0.08,
      transparent: true,
      opacity: 0.48,
      side: THREE.DoubleSide,
    })
  );
  const bookMats = [
    regMat(new THREE.MeshStandardMaterial({ color: 0x7d2324, roughness: 0.8 })),
    regMat(new THREE.MeshStandardMaterial({ color: 0x1e3c5a, roughness: 0.8 })),
    regMat(new THREE.MeshStandardMaterial({ color: 0x26513b, roughness: 0.8 })),
    regMat(new THREE.MeshStandardMaterial({ color: 0x9c6e2c, roughness: 0.8 })),
    regMat(new THREE.MeshStandardMaterial({ color: 0x4d2d44, roughness: 0.8 })),
  ];
  const librarySignMat = mats.createUnionSignMaterial(
    'METROPOLITAN PUBLIC LIBRARY',
    'READING ROOM · ROTUNDA · ARCHIVES'
  );
  const eastSignMat = mats.createUnionSignMaterial(
    'EAST WING · STACKS & OFFICES',
    'METROPOLITAN PUBLIC LIBRARY'
  );

  function buildLibraryBlock(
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
    blockGroup.add(surfaceGroup);

    const colliders: CollisionBox[] = [];
    const skyObstacles: CollisionBox[] = [];
    const staticCasters: StaticShadowCaster[] = [];
    const lightAnchors: LightAnchor[] = [];
    const undergroundOccluders: StaticOccluderRecord[] = [];
    let undergroundGroup: THREE.Group | undefined;
    let subwayStation: SubwayStationZone | undefined;

    if (bx === 2) {
      // Preserve Green Line subway station & stairs on block (2, 0)
      addGroundWithSubwayCutout(
        surfaceGroup,
        MAIN_STAIR_MIN_X,
        MAIN_STAIR_MAX_X,
        MAIN_STAIR_TOP_Z,
        MAIN_STAIR_BOT_Z
      );
      undergroundGroup = new THREE.Group();
      blockGroup.add(undergroundGroup);
      subwayStation = buildSubwayStation(
        bx,
        bz,
        cx,
        cz,
        0,
        surfaceGroup,
        undergroundGroup,
        rng,
        key,
        colliders,
        [],
        lightAnchors,
        undergroundOccluders
      );
    } else {
      const street = new THREE.Mesh(streetPlaneGeo, mats.asphalt);
      street.receiveShadow = true;
      surfaceGroup.add(street);

      const sidewalkMesh = new THREE.Mesh(sidewalkGeo, mats.sidewalk);
      sidewalkMesh.position.y = 0.07;
      sidewalkMesh.receiveShadow = true;
      surfaceGroup.add(sidewalkMesh);
    }

    const bakeGroup = new THREE.Group();
    const tmpGeos: THREE.BufferGeometry[] = [];
    const regTmp = <T extends THREE.BufferGeometry>(g: T): T => {
      tmpGeos.push(g);
      return g;
    };

    // World-coordinate box helper (automatically translated into block-local coords)
    const addWorldBox = (
      w: number,
      h: number,
      d: number,
      wx: number,
      wy: number,
      wz: number,
      mat: THREE.Material,
      uvScale = 10,
      castShadow = false,
      solid = false,
      rotY = 0
    ) => {
      const geo = regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(w, h, d), w, h, d, uvScale));
      const m = new THREE.Mesh(geo, mat);
      m.position.set(wx - cx, wy, wz - cz);
      if (rotY !== 0) m.rotation.y = rotY;
      m.receiveShadow = true;
      bakeGroup.add(m);
      if (castShadow) {
        pushStaticBoxCaster(castersRef, cx, cz, 0, wx - cx, wy, wz - cz, w, h, d, 0, rotY, 0);
      }
      if (solid) {
        colliders.push(
          localBoxToWorldAABB(cx, cz, 0, wx - cx, wz - cz, w * 0.5, d * 0.5, wy + h * 0.5, wy - h * 0.5)
        );
      }
      return m;
    };
    const castersRef = staticCasters;

    // Double-sided tall bookshelf stack filled with colorful bound book blocks
    const addBookshelfStack = (
      wx: number,
      baseY: number,
      wz: number,
      length: number,
      height: number,
      depth: number,
      alongX: boolean
    ) => {
      const w = alongX ? length : depth;
      const d = alongX ? depth : length;
      // Mahogany frame & top cornice
      addWorldBox(w, height, d, wx, baseY + height * 0.5, wz, mats.mahoganyWood, 6, false, true);
      addWorldBox(w + 0.14, 0.14, d + 0.14, wx, baseY + height + 0.07, wz, mats.mahoganyWood, 6, false, false);
      // 4 tiers of colorful bound books protruding slightly from both faces
      const shelfCount = 4;
      for (let si = 0; si < shelfCount; si++) {
        const sy = baseY + 0.35 + si * ((height - 0.55) / shelfCount);
        const bm = bookMats[(Math.floor(Math.abs(wx * 3 + wz * 5)) + si) % bookMats.length];
        const bw = alongX ? length - 0.25 : depth + 0.08;
        const bd = alongX ? depth + 0.08 : length - 0.25;
        addWorldBox(bw, 0.34, bd, wx, sy, wz, bm, 4, false, false);
      }
    };

    const addReadingTable = (wx: number, baseY: number, wz: number) => {
      // Long mahogany reading table + 2 glowing green banker's lamps + 4 oak chairs
      addWorldBox(4.8, 0.10, 1.45, wx, baseY + 0.78, wz, mats.mahoganyWood, 6, false, true);
      addWorldBox(0.18, 0.75, 1.15, wx - 1.95, baseY + 0.375, wz, mats.mahoganyWood, 4, false, false);
      addWorldBox(0.18, 0.75, 1.15, wx + 1.95, baseY + 0.375, wz, mats.mahoganyWood, 4, false, false);
      for (const lx of [-1.2, 1.2]) {
        addWorldBox(0.12, 0.28, 0.12, wx + lx, baseY + 0.96, wz, mats.agedBrass, 2, false, false);
        addWorldBox(0.32, 0.14, 0.22, wx + lx, baseY + 1.12, wz, bankerGreenMat, 2, false, false);
      }
      for (const sz of [-1.05, 1.05]) {
        for (const sx of [-1.35, 1.35]) {
          addWorldBox(0.50, 0.08, 0.48, wx + sx, baseY + 0.46, wz + sz, mats.mahoganyWood, 4, false, false);
          addWorldBox(0.50, 0.46, 0.08, wx + sx, baseY + 0.72, wz + sz + Math.sign(sz) * 0.20, mats.mahoganyWood, 4, false, false);
        }
      }
    };

    const addOfficeFurnishings = (wx: number, baseY: number, wz: number, facingNorth: boolean) => {
      const fz = facingNorth ? -1 : 1;
      // Executive desk & green banker's lamp
      addWorldBox(2.4, 0.78, 1.05, wx, baseY + 0.39, wz - fz * 1.4, mats.mahoganyWood, 6, false, true);
      addWorldBox(0.32, 0.14, 0.22, wx + 0.6, baseY + 0.92, wz - fz * 1.4, bankerGreenMat, 2, false, false);
      // Leather swivel chair behind desk
      addWorldBox(0.58, 0.62, 0.56, wx, baseY + 0.52, wz - fz * 2.5, mats.terracotta, 4, false, false);
      // Rear wall bookcase & steel filing cabinet
      addBookshelfStack(wx - 1.5, baseY, wz - fz * 4.4, 2.8, 2.8, 0.55, true);
      addWorldBox(0.85, 1.45, 0.65, wx + 2.1, baseY + 0.725, wz - fz * 4.3, mats.sootConcrete, 4, false, true);
    };

    const wallH = 18.5;
    const fY = LIBRARY_FLOOR_Y;
    const mY = LIBRARY_MEZZ_Y;

    // -------------------------------------------------------------------------
    // BLOCK (1, 0): West Terrace, West Wing (Reading Room & Stacks), Central Rotunda
    // -------------------------------------------------------------------------
    if (bx === 1) {
      // Extended sidewalk apron covering omitted street sx = 2 (x ∈ [99, 111])
      addWorldBox(12.2, 0.14, 58.0, 105.0, 0.07, 0.0, mats.sidewalk, 12, false, false);

      // Grand West Approach Terrace & Steps facing Union Station (wx ∈ [51, 59.5])
      addWorldBox(3.5, fY, 28.0, 57.75, fY * 0.5, 0.0, mats.unionLimestone, 12, true, false);
      for (let si = 0; si < 6; si++) {
        const sx0 = 51.0 + si * (5.0 / 6);
        const stepH = fY * ((si + 1) / 6);
        addWorldBox(5.0 / 6 + 0.06, stepH, 27.0, sx0 + 2.5 / 6, stepH * 0.5, 0.0, creamMarbleMat, 10, false, false);
      }
      // Classical flanking plinths & lion pedestals beside the ceremonial steps
      for (const sgn of [-1, 1] as const) {
        addWorldBox(4.8, 1.9, 1.8, 53.5, 0.95, sgn * 14.4, mats.unionLimestone, 8, true, true);
        addWorldBox(2.2, 1.4, 1.15, 53.5, 2.6, sgn * 14.4, creamMarbleMat, 6, false, false);
        const lamp = buildStreetlamp(mats);
        lamp.position.set(50.2 - cx, 0.14, sgn * 15.2);
        surfaceGroup.add(lamp);
      }

      // West Wing plinth, grand floor & exterior walls (wx ∈ [59.5, 88.0], wz ∈ [-20.0, +20.0])
      addWorldBox(28.5, fY, 40.0, 73.75, fY * 0.5, 0.0, creamMarbleMat, 14, true, false);
      // North & South exterior walls with tall classical pilasters
      for (const sgn of [-1, 1] as const) {
        addWorldBox(28.5, wallH, 1.1, 73.75, wallH * 0.5, sgn * 19.45, mats.unionLimestone, 14, true, true);
        for (let px = 61.5; px <= 86.0; px += 4.9) {
          addWorldBox(0.95, wallH - 1.5, 0.55, px, wallH * 0.5, sgn * 20.1, creamMarbleMat, 8, false, false);
        }
        // Roof cornice
        addWorldBox(29.8, 1.2, 1.9, 73.75, wallH + 0.6, sgn * 19.7, mats.unionLimestone, 12, false, false);
      }
      // West facade wall (wide open central portal |wz| <= 5.5, clear height 7.8m)
      addWorldBox(1.2, wallH, 14.5, 60.1, wallH * 0.5, -12.75, mats.unionLimestone, 14, true, true);
      addWorldBox(1.2, wallH, 14.5, 60.1, wallH * 0.5, 12.75, mats.unionLimestone, 14, true, true);
      addWorldBox(1.4, wallH - 7.8, 11.4, 60.1, 7.8 + (wallH - 7.8) * 0.5, 0.0, mats.unionLimestone, 12, true, false);
      // Grand Ionic portico columns & pediment sign facing Union Station
      for (const colZ of [-10.5, -6.5, 6.5, 10.5]) {
        const col = new THREE.Mesh(regTmp(new THREE.CylinderGeometry(0.55, 0.65, 12.4, 12)), creamMarbleMat);
        col.position.set(57.2 - cx, fY + 6.2, colZ);
        bakeGroup.add(col);
        colliders.push(localBoxToWorldAABB(cx, cz, 0, 57.2 - cx, colZ, 0.68, 0.68, fY + 12.5, fY));
      }
      addWorldBox(4.4, 1.8, 25.0, 58.0, 14.4, 0.0, mats.unionLimestone, 12, true, false);
      const westSign = new THREE.Mesh(regTmp(new THREE.PlaneGeometry(16.0, 2.2)), librarySignMat);
      westSign.position.set(55.7 - cx, 14.4, 0.0);
      westSign.rotation.y = -Math.PI / 2;
      bakeGroup.add(westSign);

      // West Wing roof + central skylight strip
      addWorldBox(29.0, 0.9, 13.0, 73.75, wallH - 0.45, -13.5, mats.sootConcrete, 14, true, false);
      addWorldBox(29.0, 0.9, 13.0, 73.75, wallH - 0.45, 13.5, mats.sootConcrete, 14, true, false);
      addWorldBox(28.5, 0.25, 14.0, 73.75, wallH - 0.2, 0.0, glassOculusMat, 12, false, false);

      // West Wing mezzanine galleries (|wz| ∈ [12.5, 19.2]) + bronze railings
      for (const sgn of [-1, 1] as const) {
        addWorldBox(27.5, 0.36, 6.8, 74.0, mY - 0.18, sgn * 15.8, creamMarbleMat, 12, false, false);
        addWorldBox(27.5, 0.98, 0.16, 74.0, mY + 0.49, sgn * 12.48, mats.agedBrass, 6, false, false);
        colliders.push(localBoxToWorldAABB(cx, cz, 0, 74.0 - cx, sgn * 12.48, 13.7, 0.16, mY + 1.05, mY));
        // Ground-floor & mezzanine perimeter bookshelf stacks
        for (const sx of [64.5, 70.5, 76.5, 82.5]) {
          addBookshelfStack(sx, fY, sgn * 16.2, 4.6, 3.0, 0.72, false);
          addBookshelfStack(sx, mY, sgn * 16.4, 4.4, 3.0, 0.72, false);
        }
      }

      // West Wing Grand Reading Room tables & banker's lamps
      for (const tx of [67.0, 74.5, 82.0]) {
        addReadingTable(tx, fY, -4.6);
        addReadingTable(tx, fY, 4.6);
      }

      // West Wing warm interior light anchors
      for (const lx of [67.0, 74.5, 82.0]) {
        pushLightAnchor(lightAnchors, cx, cz, 0, lx - cx, 9.5, 0.0, 0xffe0ad, 18, 28, 1.35, rng() * Math.PI * 2, false);
      }

      // -----------------------------------------------------------------------
      // CENTRAL ROTUNDA (world center 105.0, 0.0, outer radius 18.5m, peak 35.5m)
      // -----------------------------------------------------------------------
      const rotFloorGeo = regTmp(new THREE.CylinderGeometry(18.5, 18.5, fY, 32));
      const rotFloor = new THREE.Mesh(rotFloorGeo, creamMarbleMat);
      rotFloor.position.set(LIBRARY_ROTUNDA_X - cx, fY * 0.5, 0);
      rotFloor.receiveShadow = true;
      bakeGroup.add(rotFloor);

      // Decorative dark marble radial ring inlay around circulation desk
      const inlayGeo = regTmp(new THREE.RingGeometry(5.6, 6.8, 32));
      inlayGeo.rotateX(-Math.PI / 2);
      const inlay = new THREE.Mesh(inlayGeo, darkMarbleMat);
      inlay.position.set(LIBRARY_ROTUNDA_X - cx, fY + 0.02, 0);
      bakeGroup.add(inlay);

      // 12 Monumental Fluted Marble Rotunda Columns (r = 14.2m)
      for (let ci = 0; ci < 12; ci++) {
        const ang = (ci / 12) * Math.PI * 2;
        const px = LIBRARY_ROTUNDA_X + Math.cos(ang) * 14.2;
        const pz = Math.sin(ang) * 14.2;
        // Skip columns right across the wide East/West wing entry portals
        if (Math.abs(pz) < 5.5) continue;
        const col = new THREE.Mesh(regTmp(new THREE.CylinderGeometry(0.62, 0.72, 19.6, 12)), creamMarbleMat);
        col.position.set(px - cx, fY + 9.8, pz);
        bakeGroup.add(col);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, px - cx, fY + 9.8, pz, 1.2, 19.6, 1.2);
        colliders.push(localBoxToWorldAABB(cx, cz, 0, px - cx, pz, 0.72, 0.72, fY + 19.6, fY));
      }

      // Rotunda masonry drum walls (segmented arc leaving East & West openings |wz| <= 7.0)
      for (let ai = 0; ai < 24; ai++) {
        const aMid = ((ai + 0.5) / 24) * Math.PI * 2;
        const wx = LIBRARY_ROTUNDA_X + Math.cos(aMid) * 18.0;
        const wz = Math.sin(aMid) * 18.0;
        const segLen = (2 * Math.PI * 18.0) / 24 + 0.35;
        if (Math.abs(wz) < 6.8) {
          // Lintel wall above wing portal (y = 8.4..22.0)
          addWorldBox(segLen, 13.6, 1.15, wx, 15.2, wz, mats.unionLimestone, 12, true, false, -aMid + Math.PI / 2);
        } else {
          addWorldBox(segLen, 21.8, 1.15, wx, 10.9, wz, mats.unionLimestone, 12, true, true, -aMid + Math.PI / 2);
        }
      }

      // Upper Rotunda drum ring (y = 19.5..22.0) + Ribbed Verdigris Copper Dome (y = 22.0..32.0)
      const drumGeo = regTmp(new THREE.CylinderGeometry(18.6, 18.6, 3.2, 24, 1, true));
      const drumMesh = new THREE.Mesh(drumGeo, mats.unionLimestone);
      drumMesh.position.set(LIBRARY_ROTUNDA_X - cx, 20.6, 0);
      bakeGroup.add(drumMesh);

      const domeGeo = regTmp(new THREE.SphereGeometry(18.2, 24, 12, 0, Math.PI * 2, 0, Math.PI * 0.48));
      const domeMesh = new THREE.Mesh(domeGeo, domeCopperMat);
      domeMesh.scale.set(1, 0.56, 1); // Peaks around y = 32.2m
      domeMesh.position.set(LIBRARY_ROTUNDA_X - cx, 22.0, 0);
      bakeGroup.add(domeMesh);

      // Gilded Cupola Lantern & Oculus (peaking at y = 35.8m)
      const cupolaGeo = regTmp(new THREE.CylinderGeometry(2.6, 2.9, 2.8, 12));
      const cupola = new THREE.Mesh(cupolaGeo, mats.agedBrass);
      cupola.position.set(LIBRARY_ROTUNDA_X - cx, 33.0, 0);
      const spire = new THREE.Mesh(regTmp(new THREE.ConeGeometry(2.9, 2.2, 12)), domeCopperMat);
      spire.position.set(LIBRARY_ROTUNDA_X - cx, 35.2, 0);
      const oculus = new THREE.Mesh(regTmp(new THREE.CircleGeometry(3.1, 16)), glassOculusMat);
      oculus.rotation.x = Math.PI / 2;
      oculus.position.set(LIBRARY_ROTUNDA_X - cx, 31.4, 0);
      bakeGroup.add(cupola, spire, oculus);

      // Circular central Oak Circulation Desk + Brass Celestial Globe + green banker's lamps
      const deskOuter = new THREE.Mesh(regTmp(new THREE.CylinderGeometry(3.2, 3.35, 1.05, 18, 1, true)), mats.mahoganyWood);
      deskOuter.position.set(LIBRARY_ROTUNDA_X - cx, fY + 0.525, 0);
      const deskTop = new THREE.Mesh(regTmp(new THREE.RingGeometry(2.3, 3.4, 18)), mats.mahoganyWood);
      deskTop.rotation.x = -Math.PI / 2;
      deskTop.position.set(LIBRARY_ROTUNDA_X - cx, fY + 1.06, 0);
      bakeGroup.add(deskOuter, deskTop);
      // Central brass globe pedestal
      const globePed = new THREE.Mesh(regTmp(new THREE.CylinderGeometry(0.45, 0.6, 1.3, 10)), darkMarbleMat);
      globePed.position.set(LIBRARY_ROTUNDA_X - cx, fY + 0.65, 0);
      const globe = new THREE.Mesh(regTmp(new THREE.SphereGeometry(0.72, 14, 10)), mats.agedBrass);
      globe.position.set(LIBRARY_ROTUNDA_X - cx, fY + 2.05, 0);
      bakeGroup.add(globePed, globe);
      colliders.push(localBoxToWorldAABB(cx, cz, 0, LIBRARY_ROTUNDA_X - cx, 0, 1.1, 1.1, fY + 2.8, fY));

      // Rotunda Mezzanine Ring (r ∈ [12.5, 17.5], y = 6.80)
      const mezzRingGeo = regTmp(new THREE.RingGeometry(12.5, 17.6, 28));
      mezzRingGeo.rotateX(-Math.PI / 2);
      const mezzRing = new THREE.Mesh(mezzRingGeo, creamMarbleMat);
      mezzRing.position.set(LIBRARY_ROTUNDA_X - cx, mY, 0);
      bakeGroup.add(mezzRing);
      const mezzRailGeo = regTmp(new THREE.TorusGeometry(12.55, 0.08, 6, 28));
      mezzRailGeo.rotateX(Math.PI / 2);
      const mezzRail = new THREE.Mesh(mezzRailGeo, mats.agedBrass);
      mezzRail.position.set(LIBRARY_ROTUNDA_X - cx, mY + 0.96, 0);
      bakeGroup.add(mezzRail);

      // Twin Grand Marble Staircases climbing from wx = 98 (1.20) to wx = 112 (6.80) along north & south flanks
      for (const sgn of [-1, 1] as const) {
        const stRun = 14.0;
        const stRise = mY - fY;
        const stLen = Math.hypot(stRun, stRise);
        const stAng = Math.atan2(stRise, stRun);
        const stGeo = regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(stLen, 0.34, 2.8), stLen, 0.34, 2.8, 10));
        const stMesh = new THREE.Mesh(stGeo, creamMarbleMat);
        stMesh.position.set(LIBRARY_ROTUNDA_X - cx, (fY + mY) * 0.5 - 0.17, sgn * 13.9);
        stMesh.rotation.z = stAng;
        stMesh.receiveShadow = true;
        bakeGroup.add(stMesh);
      }

      // Rotunda grand lighting
      pushLightAnchor(lightAnchors, cx, cz, 0, LIBRARY_ROTUNDA_X - cx, 18.0, 0.0, 0xffe4b5, 26, 36, 1.55, rng() * Math.PI * 2, false);
      pushLightAnchor(lightAnchors, cx, cz, 0, LIBRARY_ROTUNDA_X - cx, 5.2, 0.0, 0xffdba0, 16, 24, 1.35, rng() * Math.PI * 2, false);

      skyObstacles.push({
        minX: 59,
        maxX: 124,
        minY: 0,
        maxY: 36.5,
        minZ: -21,
        maxZ: 21,
      });
    }

    // -------------------------------------------------------------------------
    // BLOCK (2, 0): East Wing (Multi-Bay Bookshelf Stacks & Curatorial Offices)
    //   Leaves wx >= 152.2, wz ∈ [-22.425, -11.425] completely clear for Green Line subway!
    // -------------------------------------------------------------------------
    if (bx === 2) {
      addWorldBox(28.5, fY, 40.0, 136.25, fY * 0.5, 0.0, creamMarbleMat, 14, true, false);
      // North & South exterior walls
      for (const sgn of [-1, 1] as const) {
        addWorldBox(28.5, wallH, 1.1, 136.25, wallH * 0.5, sgn * 19.45, mats.unionLimestone, 14, true, true);
        for (let px = 124.0; px <= 148.5; px += 4.9) {
          addWorldBox(0.95, wallH - 1.5, 0.55, px, wallH * 0.5, sgn * 20.1, creamMarbleMat, 8, false, false);
        }
        addWorldBox(29.8, 1.2, 1.9, 136.25, wallH + 0.6, sgn * 19.7, mats.unionLimestone, 12, false, false);
      }
      // East facade wall with open doorway (|wz| <= 5.0, clear height 7.2m)
      addWorldBox(1.2, wallH, 15.0, 149.9, wallH * 0.5, -12.5, mats.unionLimestone, 14, true, true);
      addWorldBox(1.2, wallH, 15.0, 149.9, wallH * 0.5, 12.5, mats.unionLimestone, 14, true, true);
      addWorldBox(1.4, wallH - 7.2, 10.4, 149.9, 7.2 + (wallH - 7.2) * 0.5, 0.0, mats.unionLimestone, 12, true, false);
      const eastSign = new THREE.Mesh(regTmp(new THREE.PlaneGeometry(11.0, 1.8)), eastSignMat);
      eastSign.position.set(150.65 - cx, 9.2, 0.0);
      eastSign.rotation.y = Math.PI / 2;
      bakeGroup.add(eastSign);

      // East Entry Steps descending to sidewalk south of Green Line subway stair
      for (let si = 0; si < 6; si++) {
        const sx0 = 155.5 - (si + 1) * (5.0 / 6);
        const stepH = fY * ((si + 1) / 6);
        addWorldBox(5.0 / 6 + 0.06, stepH, 13.0, sx0 + 2.5 / 6, stepH * 0.5, 0.0, creamMarbleMat, 8, false, false);
      }

      // Roof + skylight
      addWorldBox(29.0, 0.9, 13.0, 136.25, wallH - 0.45, -13.5, mats.sootConcrete, 14, true, false);
      addWorldBox(29.0, 0.9, 13.0, 136.25, wallH - 0.45, 13.5, mats.sootConcrete, 14, true, false);
      addWorldBox(28.5, 0.25, 14.0, 136.25, wallH - 0.2, 0.0, glassOculusMat, 12, false, false);

      // Ground-floor North half (wz ∈ [-19, -6.5]): 5 parallel double-sided bookshelf stacks
      for (let ri = 0; ri < 5; ri++) {
        const rx = 126.0 + ri * 5.0; // Wide ~4.1m aisles between stacks
        addBookshelfStack(rx, fY, -12.6, 9.2, 3.3, 0.85, false);
      }

      // Ground-floor South half (wz ∈ [6.5, 19.0]): 3 partitioned Curatorial & Librarian Offices
      const officeCenters = [128.0, 136.0, 144.0];
      for (let oi = 0; oi < officeCenters.length; oi++) {
        const ox = officeCenters[oi];
        // Front corridor wall (wz = 6.5) with wide 2.2m open doorway centered at ox
        addWorldBox(2.8, 3.8, 0.22, ox - 2.5, fY + 1.9, 6.5, mats.mahoganyWood, 6, false, true);
        addWorldBox(2.8, 3.8, 0.22, ox + 2.5, fY + 1.9, 6.5, mats.mahoganyWood, 6, false, true);
        // Frosted glass transom strip above partition
        addWorldBox(2.6, 1.0, 0.08, ox - 2.5, fY + 4.3, 6.5, frostedOfficeGlassMat, 4, false, false);
        addWorldBox(2.6, 1.0, 0.08, ox + 2.5, fY + 4.3, 6.5, frostedOfficeGlassMat, 4, false, false);
        // Dividing walls between offices
        addWorldBox(0.24, 3.8, 12.2, ox - 4.0, fY + 1.9, 12.6, mats.mahoganyWood, 6, false, true);
        if (oi === 2) {
          addWorldBox(0.24, 3.8, 12.2, ox + 4.0, fY + 1.9, 12.6, mats.mahoganyWood, 6, false, true);
        }
        addOfficeFurnishings(ox, fY, 13.0, false);
        pushLightAnchor(lightAnchors, cx, cz, 0, ox - cx, fY + 3.4, 12.5, 0xffdba0, 12, 18, 1.15, rng() * Math.PI * 2, false);
      }

      // Upper Mezzanine Galleries (|wz| ∈ [12.5, 19.2]) with upper stacks & 2 Head Archivist offices
      for (const sgn of [-1, 1] as const) {
        addWorldBox(27.5, 0.36, 6.8, 136.0, mY - 0.18, sgn * 15.8, creamMarbleMat, 12, false, false);
        addWorldBox(27.5, 0.98, 0.16, 136.0, mY + 0.49, sgn * 12.48, mats.agedBrass, 6, false, false);
        colliders.push(localBoxToWorldAABB(cx, cz, 0, 136.0 - cx, sgn * 12.48, 13.7, 0.16, mY + 1.05, mY));
      }
      for (const sx of [126.5, 132.5, 138.5, 144.5]) {
        addBookshelfStack(sx, mY, -16.4, 4.4, 3.0, 0.72, false);
      }
      for (const ox of [130.0, 142.0]) {
        addWorldBox(0.24, 3.4, 5.2, ox - 5.2, mY + 1.7, 16.5, mats.mahoganyWood, 6, false, true);
        addOfficeFurnishings(ox, mY, 15.6, false);
      }

      // East Wing central corridor lighting
      for (const lx of [128.0, 136.0, 144.0]) {
        pushLightAnchor(lightAnchors, cx, cz, 0, lx - cx, 9.5, 0.0, 0xffe0ad, 18, 28, 1.35, rng() * Math.PI * 2, false);
      }

      skyObstacles.push({
        minX: 121,
        maxX: 151,
        minY: 0,
        maxY: 20.5,
        minZ: -21,
        maxZ: 21,
      });
    }

    const bakedParts = bakeGroupToParts(bakeGroup, (g) => g);
    for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();
    for (let i = 0; i < bakedParts.length; i++) {
      const part = bakedParts[i];
      const mesh = new THREE.Mesh(part.geo, part.mat);
      mesh.receiveShadow = part.receiveShadow;
      mesh.castShadow = !isSoftwareGl;
      surfaceGroup.add(mesh);
    }

    const { mesh: shadowVolumeMesh, bounds: shadowVolumeBounds } =
      finalizeBlockShadowMesh(staticCasters);

    const boundingBox = new THREE.Box3(
      new THREE.Vector3(cx - 38, -12, cz - 38),
      new THREE.Vector3(cx + 56, 38, cz + 38)
    );

    return {
      key,
      bx,
      bz,
      kind: 'library',
      name:
        bx === 1
          ? 'Metropolitan Public Library · Rotunda & West Wing'
          : 'Metropolitan Public Library · East Wing',
      group: blockGroup,
      surfaceGroup,
      undergroundGroup,
      subwayStation,
      boundingBox,
      colliders,
      skyObstacles,
      artifacts: [],
      lightAnchors,
      shadowVolumeMesh,
      shadowVolumeBounds,
      undergroundOccluders,
    };
  }

  return { buildLibraryBlock };
}
