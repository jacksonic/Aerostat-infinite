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
 * Grand 2x2 Crystal Palace Botanical Gardens on blocks bx ∈ {3, 4}, bz ∈ {-4, -3}.
 *
 * World footprint: wx ∈ [185, 305], wz ∈ [-305, -185], center (245, -245) (120m x 120m).
 *   - SW (3, -3): Yellow Monorail enters diagonally; owns the Central Crystal Glass Dome (peak 42m).
 *   - SE (4, -3): Preserves south subway entry stair cutout & N-S subway corridor.
 *   - NW (3, -4): Preserves E-W Green Line subway tunnel underneath.
 *   - NE (4, -4): Green Line Subway Station + Yellow Monorail Elevated Station INSIDE the glass palace!
 *   - Center N-S nave (sx = 4, wx = 245): Line B Streetcar runs straight through tall open arched portals!
 */

export const BOTANICAL_MIN_X = 185.0;
export const BOTANICAL_MAX_X = 305.0;
export const BOTANICAL_MIN_Z = -305.0;
export const BOTANICAL_MAX_Z = -185.0;
export const BOTANICAL_CENTER_X = 245.0;
export const BOTANICAL_CENTER_Z = -245.0;

export function isBotanicalBlock(bx: number, bz: number): boolean {
  return (bx === 3 || bx === 4) && (bz === -4 || bz === -3);
}

/** True when world (wx, wz) sits beneath the diagonal Yellow Monorail envelope (cap tree height). */
function isUnderMonorailEnvelope(wx: number, wz: number): boolean {
  return Math.abs(wx + wz) * Math.SQRT1_2 <= 9.5;
}

/** True when (wx, wz) must stay clear of garden trees, beds, ponds, and colliders. */
function isBotanicalClearZone(wx: number, wz: number): boolean {
  // Streetcar central nave & flanking promenades (Line B along x = 245)
  if (wx >= 236.0 && wx <= 254.0) return true;
  // Central E-W pedestrian promenade across omitted seam z = -245
  if (Math.abs(wz - BOTANICAL_CENTER_Z) <= 5.2) return true;
  // Main Green Line subway stair cutout on (4, -4)
  if (wx >= 289.5 && wx <= 299.0 && wz >= -304.5 && wz <= -289.5) return true;
  // South subway stair cutout on (4, -3)
  if (wx >= 285.5 && wx <= 300.5 && wz >= -236.5 && wz <= -228.5) return true;
  // Yellow Monorail station columns/stairs central zone on (4, -4)
  if (Math.abs(wx - 280.0) <= 22.0 && Math.abs(wz + 280.0) <= 22.0) return true;
  // Outer glass perimeter clearance
  if (wx < 189.0 || wx > 301.0 || wz < -301.0 || wz > -189.0) return true;
  // Diagonal Yellow Monorail column footprint on (3, -3) & (4, -4)
  if (Math.abs(wx + wz) * Math.SQRT1_2 <= 4.0) return true;
  return false;
}

export function createBotanicalGardensGenerator(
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

  // Victorian iron & translucent crystal glass materials
  const ironRibMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0xcfdcd4, metalness: 0.45, roughness: 0.42 })
  );
  const ironTrimMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0x2d4a40, metalness: 0.55, roughness: 0.44 })
  );
  const crystalGlassMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xd2eef0,
      roughness: 0.12,
      metalness: 0.10,
      transparent: true,
      opacity: 0.32,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
  );
  const soilMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0x38281c, roughness: 0.96, metalness: 0.0 })
  );
  const pondWaterMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0x2f8e94, roughness: 0.18, metalness: 0.15 })
  );
  const barkMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0x6b4e37, roughness: 0.92, metalness: 0.02 })
  );
  const foliageMats = [
    regMat(new THREE.MeshStandardMaterial({ color: 0x1d5e31, roughness: 0.78 })),
    regMat(new THREE.MeshStandardMaterial({ color: 0x2e8540, roughness: 0.74 })),
    regMat(new THREE.MeshStandardMaterial({ color: 0x4da348, roughness: 0.72 })),
  ];
  const flowerMats = [
    regMat(new THREE.MeshStandardMaterial({ color: 0xd92b43, roughness: 0.65 })), // hibiscus
    regMat(new THREE.MeshStandardMaterial({ color: 0xcc338b, roughness: 0.65 })), // bougainvillea
    regMat(new THREE.MeshStandardMaterial({ color: 0xf2b129, roughness: 0.65 })), // bird-of-paradise
    regMat(new THREE.MeshStandardMaterial({ color: 0x8c4cd9, roughness: 0.65 })), // orchid
    regMat(new THREE.MeshStandardMaterial({ color: 0xf7f0dc, roughness: 0.65 })), // gardenia
  ];
  const lotusMat = regMat(
    new THREE.MeshStandardMaterial({ color: 0xf29bb5, roughness: 0.55 })
  );
  const conservatorySignMat = mats.createUnionSignMaterial(
    'CRYSTAL PALACE',
    'BOTANICAL GARDENS · CONSERVATORY'
  );

  function buildBotanicalBlock(
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    rng: () => number,
    key: string,
    isSubwayGrid: boolean,
    hasSouthSubwayEntry: boolean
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

    if (isSubwayGrid) {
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
    } else if (hasSouthSubwayEntry) {
      addGroundWithSubwayCutout(surfaceGroup, 7.6, 18.6, -24.6, -20.2);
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
    const glassGroup = new THREE.Group();
    const tmpGeos: THREE.BufferGeometry[] = [];
    const regTmp = <T extends THREE.BufferGeometry>(g: T): T => {
      tmpGeos.push(g);
      return g;
    };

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
        pushStaticBoxCaster(staticCasters, cx, cz, 0, wx - cx, wy, wz - cz, w, h, d, 0, rotY, 0);
      }
      if (solid) {
        colliders.push(
          localBoxToWorldAABB(cx, cz, 0, wx - cx, wz - cz, w * 0.5, d * 0.5, wy + h * 0.5, wy - h * 0.5)
        );
      }
      return m;
    };

    const addGlassPane = (
      w: number,
      h: number,
      d: number,
      wx: number,
      wy: number,
      wz: number
    ) => {
      const geo = new THREE.BoxGeometry(w, h, d);
      const m = new THREE.Mesh(geo, crystalGlassMat);
      m.position.set(wx - cx, wy, wz - cz);
      glassGroup.add(m);
      return m;
    };

    // Garden limestone promenade fill over omitted internal E-W seam z = -245 (outside streetcar nave)
    if (bz === -4) {
      const seamX0 = bx === 3 ? 185.0 : 251.5;
      const seamX1 = bx === 3 ? 238.5 : 305.0;
      addWorldBox(seamX1 - seamX0, 0.14, 12.2, (seamX0 + seamX1) * 0.5, 0.07, BOTANICAL_CENTER_Z, mats.limestone, 14, false, false);
    }

    // -------------------------------------------------------------------------
    // 1. Perimeter Victorian Iron-and-Glass Curtain Walls (height 19.5m)
    // -------------------------------------------------------------------------
    const wallH = 19.5;
    const isMonorailQuad = bx + bz === 0; // (3, -3) and (4, -4)

    const buildWallSegmentAlongX = (x0: number, x1: number, wz: number, isNorth: boolean) => {
      const step = 6.0;
      for (let xa = x0; xa < x1 - 0.1; xa += step) {
        const xb = Math.min(x1, xa + step);
        const xm = (xa + xb) * 0.5;
        const w = xb - xa;

        // Tall open streetcar portal at wx ∈ [237.5, 252.5] (clear height 14.5m)
        const inStreetcarPortal = xm >= 237.5 && xm <= 252.5;
        // Diagonal Yellow Monorail portal through wall between y = 8.5 and 20.5
        const inMonoPortal = isMonorailQuad && isUnderMonorailEnvelope(xm, wz);

        if (inStreetcarPortal) {
          // Upper transom glass & iron arch lintel above streetcar portal (y = 14.5..19.5)
          addWorldBox(w, 0.55, 0.55, xm, 14.75, wz, ironTrimMat, 6, true, false);
          addGlassPane(w - 0.1, 4.4, 0.16, xm, 17.2, wz);
          addWorldBox(w, 0.65, 0.72, xm, wallH, wz, ironRibMat, 8, false, false);
          continue;
        }

        // Low stone knee-wall (y = 0.14..1.4)
        addWorldBox(w, 1.35, 0.62, xm, 0.72, wz, ironTrimMat, 8, true, true);
        // Iron mullion at segment edge
        addWorldBox(0.32, wallH, 0.44, xa, wallH * 0.5, wz, ironRibMat, 6, false, false);
        // Roof eaves cornice
        addWorldBox(w, 0.65, 0.72, xm, wallH, wz, ironRibMat, 8, false, false);

        if (inMonoPortal) {
          // Lower crystal pane only (y = 1.4..8.5) — keep y = 8.5..19.5 wide open for hanging monorail!
          addGlassPane(w - 0.1, 7.1, 0.16, xm, 4.95, wz);
        } else {
          addGlassPane(w - 0.1, wallH - 1.5, 0.16, xm, 1.4 + (wallH - 1.5) * 0.5, wz);
          // Solid wall collider only below 8m to avoid colliding with diagonal upper openings
          colliders.push(localBoxToWorldAABB(cx, cz, 0, xm - cx, wz - cz, w * 0.5, 0.35, 8.0, 0.1));
        }

        if (isNorth && Math.abs(xm - BOTANICAL_CENTER_X) < 3.0) {
          // Ignored here; main sign added once below
        }
      }
      // End mullion
      addWorldBox(0.36, wallH, 0.48, x1, wallH * 0.5, wz, ironRibMat, 6, false, false);
    };

    const buildWallSegmentAlongZ = (z0: number, z1: number, wx: number) => {
      const step = 6.0;
      for (let za = z0; za < z1 - 0.1; za += step) {
        const zb = Math.min(z1, za + step);
        const zm = (za + zb) * 0.5;
        const d = zb - za;

        // Wide East & West pedestrian entry portals (wz ∈ [-251.5, -238.5], clear height 9.5m)
        const inPedPortal = zm >= -251.5 && zm <= -238.5;
        const inMonoPortal = isMonorailQuad && isUnderMonorailEnvelope(wx, zm);

        if (inPedPortal) {
          addWorldBox(0.55, 0.55, d, wx, 9.75, zm, ironTrimMat, 6, true, false);
          addGlassPane(0.16, 9.2, d - 0.1, wx, 14.8, zm);
          addWorldBox(0.72, 0.65, d, wx, wallH, zm, ironRibMat, 8, false, false);
          continue;
        }

        addWorldBox(0.62, 1.35, d, wx, 0.72, zm, ironTrimMat, 8, true, true);
        addWorldBox(0.44, wallH, 0.32, wx, wallH * 0.5, za, ironRibMat, 6, false, false);
        addWorldBox(0.72, 0.65, d, wx, wallH, zm, ironRibMat, 8, false, false);

        if (inMonoPortal) {
          addGlassPane(0.16, 7.1, d - 0.1, wx, 4.95, zm);
        } else {
          addGlassPane(0.16, wallH - 1.5, d - 0.1, wx, 1.4 + (wallH - 1.5) * 0.5, zm);
          colliders.push(localBoxToWorldAABB(cx, cz, 0, wx - cx, zm - cz, 0.35, d * 0.5, 8.0, 0.1));
        }
      }
      addWorldBox(0.48, wallH, 0.36, wx, wallH * 0.5, z1, ironRibMat, 6, false, false);
    };

    const qxMin = bx === 3 ? BOTANICAL_MIN_X : BOTANICAL_CENTER_X;
    const qxMax = bx === 3 ? BOTANICAL_CENTER_X : BOTANICAL_MAX_X;
    const qzMin = bz === -4 ? BOTANICAL_MIN_Z : BOTANICAL_CENTER_Z;
    const qzMax = bz === -4 ? BOTANICAL_CENTER_Z : BOTANICAL_MAX_Z;

    if (bz === -4) buildWallSegmentAlongX(qxMin, qxMax, BOTANICAL_MIN_Z, true);
    if (bz === -3) buildWallSegmentAlongX(qxMin, qxMax, BOTANICAL_MAX_Z, false);
    if (bx === 3) buildWallSegmentAlongZ(qzMin, qzMax, BOTANICAL_MIN_X);
    if (bx === 4) buildWallSegmentAlongZ(qzMin, qzMax, BOTANICAL_MAX_X);

    // Conservatory entrance signs over the north & south streetcar portals
    if (bx === 3 && bz === -4) {
      const nSign = new THREE.Mesh(regTmp(new THREE.PlaneGeometry(14.5, 2.3)), conservatorySignMat);
      nSign.position.set(BOTANICAL_CENTER_X - cx, 16.2, BOTANICAL_MIN_Z - cz - 0.35);
      nSign.rotation.y = Math.PI;
      bakeGroup.add(nSign);
    }
    if (bx === 3 && bz === -3) {
      const sSign = new THREE.Mesh(regTmp(new THREE.PlaneGeometry(14.5, 2.3)), conservatorySignMat);
      sSign.position.set(BOTANICAL_CENTER_X - cx, 16.2, BOTANICAL_MAX_Z - cz + 0.35);
      bakeGroup.add(sSign);
    }

    // -------------------------------------------------------------------------
    // 2. Vaulted Glass Skylight Roof (y = 19.5..24.8m) & Central Crystal Dome
    // -------------------------------------------------------------------------
    const roofW = 60.0;
    const roofD = 60.0;
    const roofMidX = (qxMin + qxMax) * 0.5;
    const roofMidZ = (qzMin + qzMax) * 0.5;
    // Gently arched translucent glass roof slab well above the y = 17.35m monorail guideway
    const roofGlassGeo = new THREE.CylinderGeometry(30.0, 30.0, roofD, 14, 1, true, 0, Math.PI);
    roofGlassGeo.rotateZ(Math.PI / 2);
    roofGlassGeo.rotateY(Math.PI / 2);
    const roofGlass = new THREE.Mesh(roofGlassGeo, crystalGlassMat);
    roofGlass.scale.set(1, 0.175, 1); // peaks around y = 24.75m
    roofGlass.position.set(roofMidX - cx, wallH, roofMidZ - cz);
    glassGroup.add(roofGlass);

    // Steel truss roof ribs every 15m
    for (const rz of [qzMin + 2, qzMin + 20, qzMin + 40, qzMax - 2]) {
      const rib = new THREE.Mesh(regTmp(new THREE.TorusGeometry(30.0, 0.24, 6, 16, Math.PI)), ironRibMat);
      rib.scale.set(1, 0.175, 1);
      rib.position.set(roofMidX - cx, wallH, rz - cz);
      bakeGroup.add(rib);
    }
    void roofW;

    // Monumental Central Crystal Glass Dome (owned by SW quadrant (3, -3), centered at 245, -245)
    if (bx === 3 && bz === -3) {
      const domeCX = BOTANICAL_CENTER_X - cx;
      const domeCZ = BOTANICAL_CENTER_Z - cz;
      // Octagonal iron base drum (y = 21.5..24.5)
      const drum = new THREE.Mesh(regTmp(new THREE.CylinderGeometry(24.5, 25.2, 3.0, 12, 1, true)), ironRibMat);
      drum.position.set(domeCX, 23.0, domeCZ);
      bakeGroup.add(drum);
      // Curved crystal glass dome (y = 24.5..38.0)
      const domeGlass = new THREE.Mesh(
        new THREE.SphereGeometry(24.2, 20, 10, 0, Math.PI * 2, 0, Math.PI * 0.48),
        crystalGlassMat
      );
      domeGlass.scale.set(1, 0.56, 1);
      domeGlass.position.set(domeCX, 24.5, domeCZ);
      glassGroup.add(domeGlass);
      // Iron meridian ribs arching over the dome
      for (let ri = 0; ri < 6; ri++) {
        const arc = new THREE.Mesh(regTmp(new THREE.TorusGeometry(24.3, 0.22, 6, 20, Math.PI)), ironRibMat);
        arc.scale.set(1, 0.56, 1);
        arc.position.set(domeCX, 24.5, domeCZ);
        arc.rotation.y = (ri / 6) * Math.PI;
        bakeGroup.add(arc);
      }
      // Gilded botanical finial cupola (peaks at y = 42.2m)
      const cupola = new THREE.Mesh(regTmp(new THREE.CylinderGeometry(2.8, 3.4, 2.4, 10)), mats.agedBrass);
      cupola.position.set(domeCX, 38.6, domeCZ);
      const finial = new THREE.Mesh(regTmp(new THREE.ConeGeometry(2.8, 2.6, 10)), ironTrimMat);
      finial.position.set(domeCX, 41.0, domeCZ);
      bakeGroup.add(cupola, finial);
    }

    // -------------------------------------------------------------------------
    // 3. Rich Tropical Foliage, Planter Beds, Flowers & Koi Reflecting Ponds
    // -------------------------------------------------------------------------
    const addPalmTree = (wx: number, wz: number, rawH: number) => {
      const h = isUnderMonorailEnvelope(wx, wz) ? Math.min(rawH, 6.8) : rawH;
      const leanX = (rng() - 0.5) * 0.65;
      const leanZ = (rng() - 0.5) * 0.65;
      // 3-segment curved ringed trunk
      for (let si = 0; si < 3; si++) {
        const t0 = si / 3;
        const t1 = (si + 1) / 3;
        const segH = h / 3;
        const radBot = THREE.MathUtils.lerp(0.32, 0.16, t0);
        const radTop = THREE.MathUtils.lerp(0.32, 0.16, t1);
        const trunk = new THREE.Mesh(regTmp(new THREE.CylinderGeometry(radTop, radBot, segH + 0.15, 7)), barkMat);
        trunk.position.set(wx - cx + leanX * (t0 + t1) * 0.5, 0.45 + segH * (si + 0.5), wz - cz + leanZ * (t0 + t1) * 0.5);
        trunk.rotation.set(leanZ * 0.16, 0, -leanX * 0.16);
        bakeGroup.add(trunk);
      }
      const crownX = wx + leanX;
      const crownY = 0.45 + h;
      const crownZ = wz + leanZ;
      const frondCount = 7;
      for (let fi = 0; fi < frondCount; fi++) {
        const ang = (fi / frondCount) * Math.PI * 2 + rng() * 0.25;
        const frondLen = 2.6 + rng() * 1.1;
        const frond = new THREE.Mesh(
          regTmp(new THREE.BoxGeometry(0.55, 0.08, frondLen)),
          foliageMats[fi % foliageMats.length]
        );
        frond.position.set(
          crownX - cx + Math.sin(ang) * frondLen * 0.46,
          crownY - 0.25,
          crownZ - cz + Math.cos(ang) * frondLen * 0.46
        );
        frond.rotation.order = 'YXZ';
        frond.rotation.y = ang;
        frond.rotation.x = 0.34;
        bakeGroup.add(frond);
      }
      colliders.push(localBoxToWorldAABB(cx, cz, 0, wx - cx, wz - cz, 0.35, 0.35, 3.0, 0.14));
    };

    const addTropicalTree = (wx: number, wz: number, rawH: number) => {
      const h = isUnderMonorailEnvelope(wx, wz) ? Math.min(rawH, 6.2) : rawH;
      const trunkH = h * 0.58;
      const trunk = new THREE.Mesh(regTmp(new THREE.CylinderGeometry(0.24, 0.38, trunkH, 7)), barkMat);
      trunk.position.set(wx - cx, 0.45 + trunkH * 0.5, wz - cz);
      bakeGroup.add(trunk);
      // Layered broadleaf canopy spheres
      for (let ci = 0; ci < 3; ci++) {
        const r = (1.8 + rng() * 0.9) * (isUnderMonorailEnvelope(wx, wz) ? 0.72 : 1.0);
        const cap = new THREE.Mesh(
          regTmp(new THREE.DodecahedronGeometry(r, 0)),
          foliageMats[(ci + Math.floor(rng() * 3)) % foliageMats.length]
        );
        cap.position.set(
          wx - cx + (ci - 1) * 0.85,
          0.45 + trunkH + 0.5 + (ci % 2) * 0.55,
          wz - cz + (rng() - 0.5) * 0.8
        );
        cap.scale.set(1.15, 0.72, 1.15);
        bakeGroup.add(cap);
      }
      colliders.push(localBoxToWorldAABB(cx, cz, 0, wx - cx, wz - cz, 0.4, 0.4, 3.0, 0.14));
    };

    const addFernCluster = (wx: number, wz: number, scale = 1.0) => {
      const blades = 5;
      for (let i = 0; i < blades; i++) {
        const ang = (i / blades) * Math.PI * 2 + rng() * 0.4;
        const b = new THREE.Mesh(
          regTmp(new THREE.BoxGeometry(0.32 * scale, 0.06, 1.35 * scale)),
          foliageMats[(i + 1) % foliageMats.length]
        );
        b.position.set(wx - cx + Math.sin(ang) * 0.55 * scale, 0.58 + 0.25 * scale, wz - cz + Math.cos(ang) * 0.55 * scale);
        b.rotation.order = 'YXZ';
        b.rotation.y = ang;
        b.rotation.x = -0.38;
        bakeGroup.add(b);
      }
    };

    const addFlowerCluster = (wx: number, wz: number, count: number) => {
      for (let i = 0; i < count; i++) {
        const fx = wx + (rng() - 0.5) * 2.6;
        const fz = wz + (rng() - 0.5) * 2.6;
        if (isBotanicalClearZone(fx, fz)) continue;
        const fm = flowerMats[Math.floor(rng() * flowerMats.length)];
        const shrub = new THREE.Mesh(regTmp(new THREE.SphereGeometry(0.36 + rng() * 0.18, 6, 5)), foliageMats[2]);
        shrub.position.set(fx - cx, 0.55, fz - cz);
        shrub.scale.set(1.2, 0.65, 1.2);
        const blossom = new THREE.Mesh(regTmp(new THREE.SphereGeometry(0.20 + rng() * 0.10, 6, 5)), fm);
        blossom.position.set(fx - cx + (rng() - 0.5) * 0.16, 0.78 + rng() * 0.12, fz - cz + (rng() - 0.5) * 0.16);
        bakeGroup.add(shrub, blossom);
      }
    };

    const addPlanterBed = (x0: number, x1: number, z0: number, z1: number) => {
      const w = x1 - x0;
      const d = z1 - z0;
      const xm = (x0 + x1) * 0.5;
      const zm = (z0 + z1) * 0.5;
      addWorldBox(w, 0.44, d, xm, 0.30, zm, mats.limestone, 8, false, false);
      addWorldBox(w - 0.55, 0.12, d - 0.55, xm, 0.49, zm, soilMat, 6, false, false);
    };

    const addKoiPond = (wx: number, wz: number, w: number, d: number) => {
      addWorldBox(w + 1.0, 0.40, d + 1.0, wx, 0.28, wz, mats.limestone, 8, false, false);
      addWorldBox(w, 0.10, d, wx, 0.44, wz, pondWaterMat, 8, false, false);
      // Floating emerald lily pads & pink lotus blossoms
      for (let i = 0; i < 6; i++) {
        const lx = wx + (rng() - 0.5) * (w - 1.6);
        const lz = wz + (rng() - 0.5) * (d - 1.6);
        const pad = new THREE.Mesh(regTmp(new THREE.CylinderGeometry(0.42, 0.42, 0.05, 8)), foliageMats[1]);
        pad.position.set(lx - cx, 0.51, lz - cz);
        bakeGroup.add(pad);
        if (i % 2 === 0) {
          const lotus = new THREE.Mesh(regTmp(new THREE.ConeGeometry(0.18, 0.16, 6)), lotusMat);
          lotus.rotation.x = Math.PI;
          lotus.position.set(lx - cx, 0.58, lz - cz);
          bakeGroup.add(lotus);
        }
      }
    };

    // Quadrant-specific garden bed & tropical foliage layouts
    const bedSpots: Array<[number, number, number, number]> =
      bx === 3 && bz === -3
        ? [[193, 211, -234, -214], [216, 232, -234, -216], [193, 224, -207, -193]]
        : bx === 3 && bz === -4
          ? [[193, 212, -296, -276], [217, 232, -296, -276], [193, 226, -268, -254]]
          : bx === 4 && bz === -3
            ? [[259, 282, -224, -194], [286, 298, -222, -194]]
            : [[258, 270, -299, -291], [258, 270, -265, -253], [288, 299, -274, -253]];

    for (let bi = 0; bi < bedSpots.length; bi++) {
      const [x0, x1, z0, z1] = bedSpots[bi];
      addPlanterBed(x0, x1, z0, z1);
      const xm = (x0 + x1) * 0.5;
      const zm = (z0 + z1) * 0.5;
      // Populate with palm trees, broadleaf canopy trees, ferns, and flower clusters
      if (!isBotanicalClearZone(xm, zm)) {
        if (bi % 2 === 0) addPalmTree(xm, zm, 8.5 + rng() * 3.5);
        else addTropicalTree(xm, zm, 8.0 + rng() * 3.0);
      }
      for (const fx of [x0 + 2.5, x1 - 2.5]) {
        for (const fz of [z0 + 2.5, z1 - 2.5]) {
          if (isBotanicalClearZone(fx, fz)) continue;
          if (rng() < 0.45) addPalmTree(fx, fz, 6.2 + rng() * 3.2);
          else addFernCluster(fx, fz, 0.9 + rng() * 0.4);
          addFlowerCluster(fx, fz, 4);
        }
      }
    }

    // Koi & lotus reflecting ponds in SW, NW, and SE quadrants
    if (bx === 3 && bz === -3) addKoiPond(229.0, -201.0, 7.2, 6.4);
    if (bx === 3 && bz === -4) addKoiPond(228.0, -261.0, 6.8, 5.8);
    if (bx === 4 && bz === -3) addKoiPond(270.0, -235.0, 7.8, 5.2);

    // Extra lush walkway ferns & warm Victorian lanterns framing the streetcar central nave
    for (const lz of [qzMin + 10, qzMin + 28, qzMax - 12]) {
      const lxW = bx === 3 ? 236.2 : 253.8;
      if (!isBotanicalClearZone(lxW + (bx === 3 ? -1 : 1), lz)) {
        addFernCluster(lxW + (bx === 3 ? -1 : 1), lz, 1.0);
      }
      const lamp = buildStreetlamp(mats);
      lamp.position.set(lxW - cx, 0.14, lz - cz);
      surfaceGroup.add(lamp);
      pushLightAnchor(lightAnchors, cx, cz, 0, lxW - cx, 5.5, lz - cz, 0xffe0ad, 18, 28, 1.2, rng() * Math.PI * 2, false);
    }

    // Bake static opaque geometry
    const bakedParts = bakeGroupToParts(bakeGroup, (g) => g);
    for (let i = 0; i < tmpGeos.length; i++) tmpGeos[i].dispose();
    for (let i = 0; i < bakedParts.length; i++) {
      const part = bakedParts[i];
      const mesh = new THREE.Mesh(part.geo, part.mat);
      mesh.receiveShadow = part.receiveShadow;
      mesh.castShadow = !isSoftwareGl;
      surfaceGroup.add(mesh);
    }
    surfaceGroup.add(glassGroup);

    const { mesh: shadowVolumeMesh, bounds: shadowVolumeBounds } =
      finalizeBlockShadowMesh(staticCasters);

    skyObstacles.push({
      minX: qxMin,
      maxX: qxMax,
      minY: 0,
      maxY: bx === 3 && bz === -3 ? 42.5 : 25.5,
      minZ: qzMin,
      maxZ: qzMax,
    });

    const boundingBox = new THREE.Box3(
      new THREE.Vector3(cx - 42, -12, cz - 42),
      new THREE.Vector3(cx + 42, bx === 3 && bz === -3 ? 44 : 28, cz + 42)
    );

    return {
      key,
      bx,
      bz,
      kind: 'botanical',
      name: 'Crystal Palace · Botanical Gardens',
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

  return { buildBotanicalBlock };
}
