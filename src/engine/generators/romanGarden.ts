import * as THREE from 'three';
import { HISTORICAL_ARTIFACTS } from '../../data/historicalArchive';
import {
  CityBlockRecord,
  CollisionBox,
  HotelFloorSlab,
  HotelStairFlight,
  LightAnchor,
  RomanGardenZone,
  WorldArtifact,
} from '../../types/world';
import { generateGardenName, hashCoords } from '../../utils/prng';
import {
  StaticShadowCaster,
  buildStaticOccluderRecord,
  createClosedPrismOccluderTemplate,
} from '../shadowVolumes';
import {
  CityBuilderContext,
  GRID_STEP,
  applyBoxWorldUVs,
  bakeGroupToParts,
  localBoxToWorldAABB,
  localToWorldXZ,
  pushLightAnchor,
} from './shared';
import { StreetPropsGenerator } from './streetProps';
import { SubwayStationGenerator } from './subwayStation';

export const GARDEN_BASIN_HALF = 24.5;
export const GARDEN_FLOOR_Y = -6.0;
const RIM_Y = 0.14;

export interface RomanGardenGenerator {
  buildRomanGardenBlock: (
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    rng: () => number,
    key: string,
    hasSubwayTracks: boolean,
    hasNSTunnel: boolean,
    hasNorthPedTunnel: boolean
  ) => CityBlockRecord;
}

/**
 * Creates a flat extruded Roman stone spandrel wall with a semicircular arch cutout.
 * Oriented in the XY plane (width along X, height along Y, extruded thickness along Z centered at 0).
 */
function createRomanSpandrelGeo(
  totalW: number,
  wallBotY: number,
  wallTopY: number,
  archRadius: number,
  springY: number,
  thickness: number
): THREE.ExtrudeGeometry {
  const hw = totalW * 0.5;
  const shape = new THREE.Shape();
  shape.moveTo(-hw, wallBotY);
  shape.lineTo(-archRadius, wallBotY);
  shape.lineTo(-archRadius, springY);
  shape.absarc(0, springY, archRadius, Math.PI, 0, true);
  shape.lineTo(archRadius, wallBotY);
  shape.lineTo(hw, wallBotY);
  shape.lineTo(hw, wallTopY);
  shape.lineTo(-hw, wallTopY);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: false,
    curveSegments: 16,
  });
  geo.translate(0, 0, -thickness * 0.5);
  // Scale UVs into world meters for crisp travertine ashlar tiling
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) / 14, uv.getY(i) / 14);
  }
  uv.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

/**
 * Creates a protruding carved Roman archivolt ring wrapping a semicircular arch opening.
 */
function createArchivoltRingGeo(
  innerR: number,
  outerR: number,
  depth: number
): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  shape.absarc(0, 0, outerR, 0, Math.PI, false);
  shape.lineTo(-innerR, 0);
  shape.absarc(0, 0, innerR, Math.PI, 0, true);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.04,
    bevelSize: 0.04,
    bevelSegments: 2,
    curveSegments: 16,
  });
  geo.translate(0, 0, -depth * 0.5);
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) / 8, uv.getY(i) / 8);
  }
  uv.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

export function createRomanGardenGenerator(
  ctx: CityBuilderContext,
  streetProps: StreetPropsGenerator,
  subway: SubwayStationGenerator
): RomanGardenGenerator {
  const {
    seed,
    mats,
    isSoftwareGl,
    regGeo,
    lampPoleOccluder,
    pedestalOccluder,
    pushStaticBoxCaster,
    pushStaticPrismCaster,
    finalizeBlockShadowMesh,
  } = ctx;
  const { buildStreetlamp, buildArtifactProp, placeStreetCrowdAndLetters } = streetProps;
  const { addGroundWithSubwayCutout } = subway;

  // Shared reusable Roman garden geometries (never disposed per block)
  const balusterGeo = regGeo(new THREE.CylinderGeometry(0.065, 0.085, 0.78, 8));
  const columnShaftGeo = regGeo(new THREE.CylinderGeometry(0.24, 0.28, 3.5, 12));
  const columnBaseGeo = regGeo(new THREE.BoxGeometry(0.76, 0.34, 0.76));
  const columnCapGeo = regGeo(new THREE.BoxGeometry(0.78, 0.28, 0.78));
  const brazierStemGeo = regGeo(new THREE.CylinderGeometry(0.11, 0.22, 1.15, 8));
  const brazierBowlGeo = regGeo(new THREE.CylinderGeometry(0.36, 0.16, 0.26, 10));
  const brazierFlameGeo = regGeo(new THREE.SphereGeometry(0.19, 8, 8));
  const cypressTrunkGeo = regGeo(new THREE.CylinderGeometry(0.14, 0.22, 1.4, 7));
  const cypressLowGeo = regGeo(new THREE.ConeGeometry(1.02, 2.8, 10));
  const cypressMidGeo = regGeo(new THREE.ConeGeometry(0.84, 3.0, 10));
  const cypressTopGeo = regGeo(new THREE.ConeGeometry(0.56, 2.6, 10));
  const urnBaseGeo = regGeo(new THREE.CylinderGeometry(0.24, 0.32, 0.45, 10));
  const urnBodyGeo = regGeo(new THREE.CylinderGeometry(0.42, 0.2, 0.68, 10));
  const fountainPedGeo = regGeo(new THREE.CylinderGeometry(0.45, 0.65, 1.35, 12));
  const fountainBowlGeo = regGeo(new THREE.CylinderGeometry(1.65, 0.65, 0.42, 16));
  const fountainUpperBowlGeo = regGeo(new THREE.CylinderGeometry(0.95, 0.36, 0.32, 14));
  const fountainJetGeo = regGeo(new THREE.CylinderGeometry(0.08, 0.22, 2.2, 10, 1, true));
  const subTieGeo = regGeo(new THREE.BoxGeometry(0.32, 0.12, 2.35));
  const subMidColGeo = regGeo(new THREE.BoxGeometry(0.32, 6.15, 0.32));
  const subRailSegGeo = regGeo(new THREE.BoxGeometry(70.0, 0.14, 0.12));
  const wallLampBulbGeo = regGeo(new THREE.SphereGeometry(0.14, 8, 8));
  const wallLampShadeGeo = regGeo(new THREE.BoxGeometry(0.32, 0.16, 0.22));
  const pedBulbGeo = regGeo(new THREE.SphereGeometry(0.18, 8, 8));

  // Shared Roman garden occluder templates for crisp moonlight/flashlight/headlight shadows
  const romanColOccluder = createClosedPrismOccluderTemplate(0.26, 0.3, 4.1, 8);
  const cypressOccluder = createClosedPrismOccluderTemplate(0.18, 0.96, 6.2, 8);
  const brazierOccluder = createClosedPrismOccluderTemplate(0.22, 0.28, 1.35, 6);
  const fountainOccluder = createClosedPrismOccluderTemplate(0.85, 1.55, 2.4, 10);

  // Pre-baked Roman stone arch geometries (reused across all Roman Garden blocks)
  // Top of retaining spandrels ends cleanly at y = -0.02 (below sidewalk bottom y = 0.0) to prevent sidewalk z-fighting.
  // 1. Subway single-track arch spandrel (width 5.4m per bay, opening radius 2.0m, springline y=-3.0 -> crown y=-1.0)
  const subwayArchSpandrelGeo = regGeo(
    createRomanSpandrelGeo(5.4, -7.39, -0.02, 2.0, -3.0, 0.72)
  );
  const subwayArchivoltGeo = regGeo(createArchivoltRingGeo(1.98, 2.34, 0.22));

  // 2. Pedestrian tunnel arch spandrel (width 6.0m, opening radius 1.95m, springline y=-3.95 -> crown y=-2.0)
  const pedArchSpandrelGeo = regGeo(
    createRomanSpandrelGeo(6.0, -6.15, -0.02, 1.95, -3.95, 0.72)
  );
  const pedArchivoltGeo = regGeo(createArchivoltRingGeo(1.93, 2.28, 0.22));

  // 3. Footbridge arch spandrel spanning each subway track (width 4.6m per bay, top -2.28 cleanly below deck soffit -2.27)
  const bridgeArchSpandrelGeo = regGeo(
    createRomanSpandrelGeo(4.6, -7.39, -2.28, 1.95, -4.4, 5.5)
  );
  const bridgeArchivoltGeo = regGeo(createArchivoltRingGeo(1.93, 2.22, 0.14));

  function buildRomanGardenBlock(
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    rng: () => number,
    key: string,
    hasSubwayTracks: boolean,
    hasNSTunnel: boolean,
    hasNorthPedTunnel: boolean
  ): CityBlockRecord {
    const blockGroup = new THREE.Group();
    blockGroup.position.set(cx, 0, cz);

    const surfaceGroup = new THREE.Group();
    blockGroup.add(surfaceGroup);

    const gardenName = generateGardenName(rng);
    const colliders: CollisionBox[] = [];
    const artifacts: WorldArtifact[] = [];
    const lightAnchors: LightAnchor[] = [];
    const staticCasters: StaticShadowCaster[] = [];
    const floors: HotelFloorSlab[] = [];
    const stairs: HotelStairFlight[] = [];

    // Cut the 49m x 49m open-air sunken Roman garden basin out of the street/sidewalk deck
    addGroundWithSubwayCutout(
      surfaceGroup,
      -GARDEN_BASIN_HALF,
      GARDEN_BASIN_HALF,
      -GARDEN_BASIN_HALF,
      GARDEN_BASIN_HALF
    );

    const stoneBakeGroup = new THREE.Group();
    const tmpGeos: THREE.BufferGeometry[] = [];
    const regTmp = <T extends THREE.BufferGeometry>(g: T): T => {
      tmpGeos.push(g);
      return g;
    };

    const addBox = (
      bw: number,
      bh: number,
      bd: number,
      px: number,
      py: number,
      pz: number,
      mat: THREE.Material,
      refU = 14,
      receiveShadow = true
    ) => {
      const geo = regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(bw, bh, bd), bw, bh, bd, refU));
      const m = new THREE.Mesh(geo, mat);
      m.position.set(px, py, pz);
      m.receiveShadow = receiveShadow;
      stoneBakeGroup.add(m);
      return m;
    };

    const addBrazier = (lx: number, ly: number, lz: number, withLight = true) => {
      const g = new THREE.Group();
      const stem = new THREE.Mesh(brazierStemGeo, mats.agedBrass);
      stem.position.y = 0.575;
      const bowl = new THREE.Mesh(brazierBowlGeo, mats.verdigrisCopper);
      bowl.position.y = 1.18;
      const flame = new THREE.Mesh(brazierFlameGeo, mats.windowWarmLit);
      flame.position.y = 1.38;
      g.add(stem, bowl, flame);
      g.position.set(lx, ly, lz);
      surfaceGroup.add(g);
      pushStaticPrismCaster(staticCasters, brazierOccluder, cx, cz, 0, lx, ly + 0.675, lz);
      if (withLight) {
        pushLightAnchor(
          lightAnchors,
          cx,
          cz,
          0,
          lx,
          ly + 1.55,
          lz,
          0xffb662,
          14,
          19,
          1.55,
          rng() * Math.PI * 2,
          false
        );
      }
    };

    const addCypress = (lx: number, ly: number, lz: number, scale = 1.0) => {
      const g = new THREE.Group();
      const trunk = new THREE.Mesh(cypressTrunkGeo, mats.mahoganyWood);
      trunk.position.y = 0.7;
      const low = new THREE.Mesh(cypressLowGeo, mats.cypressFoliage);
      low.position.y = 2.3;
      const mid = new THREE.Mesh(cypressMidGeo, mats.cypressFoliage);
      mid.position.y = 4.05;
      const top = new THREE.Mesh(cypressTopGeo, mats.cypressFoliage);
      top.position.y = 5.65;
      g.add(trunk, low, mid, top);
      g.position.set(lx, ly, lz);
      g.scale.setScalar(scale);
      surfaceGroup.add(g);
      pushStaticPrismCaster(
        staticCasters,
        cypressOccluder,
        cx,
        cz,
        0,
        lx,
        ly + 3.2 * scale,
        lz,
        scale,
        scale,
        scale
      );
      colliders.push(localBoxToWorldAABB(cx, cz, 0, lx, lz, 0.45 * scale, 0.45 * scale, ly + 6.5 * scale, ly - 0.5));
    };

    const addRomanUrn = (lx: number, ly: number, lz: number) => {
      const g = new THREE.Group();
      const base = new THREE.Mesh(urnBaseGeo, mats.romanTravertine);
      base.position.y = 0.225;
      const body = new THREE.Mesh(urnBodyGeo, mats.terracotta);
      body.position.y = 0.76;
      g.add(base, body);
      g.position.set(lx, ly, lz);
      surfaceGroup.add(g);
    };

    const addRomanBench = (lx: number, ly: number, lz: number, rotY = 0) => {
      const seatW = rotY === 0 ? 2.8 : 0.72;
      const seatD = rotY === 0 ? 0.72 : 2.8;
      addBox(seatW, 0.14, seatD, lx, ly + 0.5, lz, mats.romanTravertine, 8);
      if (rotY === 0) {
        addBox(0.28, 0.44, 0.62, lx - 1.05, ly + 0.22, lz, mats.romanTravertine, 8);
        addBox(0.28, 0.44, 0.62, lx + 1.05, ly + 0.22, lz, mats.romanTravertine, 8);
      } else {
        addBox(0.62, 0.44, 0.28, lx, ly + 0.22, lz - 1.05, mats.romanTravertine, 8);
        addBox(0.62, 0.44, 0.28, lx, ly + 0.22, lz + 1.05, mats.romanTravertine, 8);
      }
      colliders.push(
        localBoxToWorldAABB(cx, cz, 0, lx, lz, seatW * 0.5, seatD * 0.5, ly + 0.65, ly - 0.2)
      );
      pushStaticBoxCaster(staticCasters, cx, cz, 0, lx, ly + 0.3, lz, seatW, 0.58, seatD);
    };

    // Deduplicate stone piers when two balustrade runs meet at a 90-degree corner
    const placedPiers = new Set<string>();

    const addBalustradeRun = (
      x0: number,
      z0: number,
      x1: number,
      z1: number,
      baseY: number,
      addCollider = true,
      addShadow = true,
      colMinY?: number,
      colMaxY?: number
    ) => {
      const dx = x1 - x0;
      const dz = z1 - z0;
      const len = Math.hypot(dx, dz);
      if (len < 0.2) return;
      const mx = (x0 + x1) * 0.5;
      const mz = (z0 + z1) * 0.5;
      const alongX = Math.abs(dx) >= Math.abs(dz);
      const bw = alongX ? len : 0.34;
      const bd = alongX ? 0.34 : len;

      // Collect pier positions along this run so plinth & top coping rails span cleanly BETWEEN piers without overlapping them
      const pierSpacing = 5.0;
      const balSpacing = 0.62;
      const steps = Math.max(1, Math.floor(len / balSpacing));
      const pierTs: number[] = [];
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const distFromStart = t * len;
        const isEndPier = i === 0 || i === steps;
        const isMidPier =
          !isEndPier &&
          len > 5.5 &&
          Math.abs(distFromStart % pierSpacing) < balSpacing * 0.45 &&
          len - distFromStart > 1.8;
        if (isEndPier || isMidPier) {
          pierTs.push(t);
          const bxPos = x0 + dx * t;
          const bzPos = z0 + dz * t;
          const pKey = `${Math.round(bxPos * 4)}_${Math.round(baseY * 4)}_${Math.round(bzPos * 4)}`;
          if (!placedPiers.has(pKey)) {
            placedPiers.add(pKey);
            // Lift bottom by +0.005m so pier bottom never coplanar-fights sidewalk/deck/floor top
            addBox(0.54, 1.135, 0.54, bxPos, baseY + 0.5725, bzPos, mats.romanTravertine, 8);
            addBox(0.62, 0.1, 0.62, bxPos, baseY + 1.19, bzPos, mats.limestone, 8);
          }
        } else {
          const bxPos = x0 + dx * t;
          const bzPos = z0 + dz * t;
          const bal = new THREE.Mesh(balusterGeo, mats.romanTravertine);
          bal.position.set(bxPos, baseY + 0.575, bzPos);
          stoneBakeGroup.add(bal);
        }
      }

      // Build bottom plinth curb and top coping rail strictly in the clear spans between piers
      const pierHalf = 0.272;
      for (let p = 0; p < pierTs.length - 1; p++) {
        const d0 = pierTs[p] * len + pierHalf;
        const d1 = pierTs[p + 1] * len - pierHalf;
        const segLen = d1 - d0;
        if (segLen <= 0.04) continue;
        const segMidT = ((d0 + d1) * 0.5) / len;
        const sx = x0 + dx * segMidT;
        const sz = z0 + dz * segMidT;
        addBox(
          alongX ? segLen : 0.34,
          0.195,
          alongX ? 0.34 : segLen,
          sx,
          baseY + 0.1025,
          sz,
          mats.romanTravertine,
          10
        );
        addBox(
          alongX ? segLen : 0.44,
          0.16,
          alongX ? 0.44 : segLen,
          sx,
          baseY + 1.02,
          sz,
          mats.romanTravertine,
          10
        );
      }

      if (addCollider) {
        colliders.push(
          localBoxToWorldAABB(
            cx,
            cz,
            0,
            mx,
            mz,
            bw * 0.5 + 0.08,
            bd * 0.5 + 0.08,
            colMaxY ?? baseY + 1.45,
            colMinY ?? baseY - 0.1
          )
        );
      }
      if (addShadow) {
        pushStaticBoxCaster(staticCasters, cx, cz, 0, mx, baseY + 0.55, mz, bw, 1.1, bd);
      }
    };

    // =========================================================================
    // 1. SUNKEN BASIN TRAVERTINE FLOOR & SUBWAY RAIL CUTTING (y = -6.0)
    // =========================================================================
    if (hasSubwayTracks) {
      // North garden floor slab (z: -24.5 .. 4.72) & South garden floor slab (z: 14.08 .. 24.5)
      addBox(49.0, 0.24, 29.22, 0, GARDEN_FLOOR_Y - 0.12, -9.89, mats.romanTravertine, 14);
      addBox(49.0, 0.24, 10.42, 0, GARDEN_FLOOR_Y - 0.12, 19.29, mats.romanTravertine, 14);
      // Open-air sunken track pit retaining aprons (split cleanly around central bridge x = -2.86..+2.86, top flush at -6.005)
      const apronSegs: Array<[number, number]> = [
        [-24.48, -2.86],
        [2.86, 24.48],
      ];
      for (const [ax0, ax1] of apronSegs) {
        const aw = ax1 - ax0;
        const amx = (ax0 + ax1) * 0.5;
        addBox(aw, 1.38, 0.44, amx, -6.695, 4.94, mats.romanTravertine, 12);
        addBox(aw, 1.38, 0.44, amx, -6.695, 13.86, mats.romanTravertine, 12);
      }

      // Continuous gravel ballast, wooden ties & 4 brass rails across entire 70m block (-35..+35)
      addBox(70.0, 0.3, 10.65, 0, -7.4, 9.4, mats.gravelBallast, 36);
      const railZs = [6.0, 7.4, 11.4, 12.8];
      for (let i = 0; i < railZs.length; i++) {
        const rail = new THREE.Mesh(subRailSegGeo, mats.agedBrass);
        rail.position.set(0, -7.12, railZs[i]);
        stoneBakeGroup.add(rail);
      }
      for (let i = 0; i < 50; i++) {
        const tx = -34.3 + i * 1.4;
        const tieN = new THREE.Mesh(subTieGeo, mats.mahoganyWood);
        tieN.position.set(tx, -7.2, 6.7);
        const tieS = new THREE.Mesh(subTieGeo, mats.mahoganyWood);
        tieS.position.set(tx, -7.2, 12.1);
        stoneBakeGroup.add(tieN, tieS);
      }

      // Track-side Roman stone safety balustrades (cleanly clear of bridge x=±2.92 and retaining walls x=±24.5)
      addBalustradeRun(-24.0, 4.5, -3.28, 4.5, GARDEN_FLOOR_Y, true, true, -7.5, -4.2);
      addBalustradeRun(3.28, 4.5, 24.0, 4.5, GARDEN_FLOOR_Y, true, true, -7.5, -4.2);
      addBalustradeRun(-24.0, 14.3, -3.28, 14.3, GARDEN_FLOOR_Y, true, true, -7.5, -4.2);
      addBalustradeRun(3.28, 14.3, 24.0, 14.3, GARDEN_FLOOR_Y, true, true, -7.5, -4.2);

      floors.push(
        { minX: -24.5, maxX: 24.5, minZ: -24.5, maxZ: 4.8, y: GARDEN_FLOOR_Y },
        { minX: -24.5, maxX: 24.5, minZ: 14.0, maxZ: 24.5, y: GARDEN_FLOOR_Y }
      );
    } else {
      // Full continuous sunken Roman flagstone courtyard
      addBox(49.0, 0.24, 49.0, 0, GARDEN_FLOOR_Y - 0.12, 0, mats.romanTravertine, 14);
      floors.push({ minX: -24.5, maxX: 24.5, minZ: -24.5, maxZ: 24.5, y: GARDEN_FLOOR_Y });
    }

    // =========================================================================
    // 2. SUNKEN PERIMETER RETAINING WALLS + MONUMENTAL ROMAN STONE TUNNEL ARCHES
    // =========================================================================
    const wallBotY = -6.2;
    // Stop retaining wall top cleanly at y = -0.004 (just below sidewalk bottom y = 0.0) so it never z-fights the sidewalk strip
    const WALL_TOP_Y = -0.004;
    const wallH = WALL_TOP_Y - wallBotY; // 6.196m
    const wallMidY = (wallBotY + WALL_TOP_Y) * 0.5;
    const WALL_CENTER = GARDEN_BASIN_HALF + 0.36; // 24.86 (inner face flush at 24.50, outer face at 25.22)

    // Helper: builds solid retaining wall segments along an axis while skipping arch openings (and omitting protruding moldings behind stairs)
    // North/South walls span [-24.5, +24.5] while West/East walls cover the corners [-25.22, +25.22] -> zero corner overlap!
    const buildRetainingWallWithGaps = (
      axis: 'x' | 'z',
      fixedCoord: number,
      inwardSign: 1 | -1,
      gaps: Array<[number, number]>,
      noMoldingRanges: Array<[number, number]> = []
    ) => {
      const sorted = [...gaps].sort((a, b) => a[0] - b[0]);
      const segs: Array<[number, number]> = [];
      let cursor = axis === 'x' ? -GARDEN_BASIN_HALF : -(GARDEN_BASIN_HALF + 0.72);
      const end = axis === 'x' ? GARDEN_BASIN_HALF : GARDEN_BASIN_HALF + 0.72;
      for (const [g0, g1] of sorted) {
        if (g0 > cursor + 0.05) segs.push([cursor, g0]);
        cursor = Math.max(cursor, g1);
      }
      if (end > cursor + 0.05) segs.push([cursor, end]);

      const pilH = WALL_TOP_Y - 0.32 - (GARDEN_FLOOR_Y + 0.54);
      const pilMidY = (GARDEN_FLOOR_Y + 0.54 + (WALL_TOP_Y - 0.32)) * 0.5;

      for (const [s0, s1] of segs) {
        const len = s1 - s0;
        const mid = (s0 + s1) * 0.5;

        if (axis === 'x') {
          addBox(len, wallH, 0.72, mid, wallMidY, fixedCoord, mats.romanTravertine, 14);
          colliders.push(
            localBoxToWorldAABB(cx, cz, 0, mid, fixedCoord, len * 0.5, 0.42, 0.02, -7.5)
          );
          pushStaticBoxCaster(staticCasters, cx, cz, 0, mid, wallMidY, fixedCoord, len, wallH, 0.72);
        } else {
          addBox(0.72, wallH, len, fixedCoord, wallMidY, mid, mats.romanTravertine, 14);
          colliders.push(
            localBoxToWorldAABB(cx, cz, 0, fixedCoord, mid, 0.42, len * 0.5, 0.02, -7.5)
          );
          pushStaticBoxCaster(staticCasters, cx, cz, 0, fixedCoord, wallMidY, mid, 0.72, wallH, len);
        }

        // Sub-divide interior decorative moldings around any stairways hugging this wall so steps never clip moldings
        const clampStart = Math.max(s0 + 0.04, -GARDEN_BASIN_HALF + 0.28);
        const clampEnd = Math.min(s1 - 0.04, GARDEN_BASIN_HALF - 0.28);
        const mSpans: Array<[number, number]> = [];
        let mCur = clampStart;
        const sortedNoMold = [...noMoldingRanges].sort((a, b) => a[0] - b[0]);
        for (const [n0, n1] of sortedNoMold) {
          if (n0 > mCur + 0.25 && n0 < clampEnd) {
            mSpans.push([mCur, Math.min(n0, clampEnd)]);
          }
          mCur = Math.max(mCur, n1);
        }
        if (clampEnd > mCur + 0.25) {
          mSpans.push([mCur, clampEnd]);
        }

        for (const [m0, m1] of mSpans) {
          const mLen = m1 - m0;
          const mMid = (m0 + m1) * 0.5;
          if (axis === 'x') {
            addBox(mLen, 0.53, 0.22, mMid, GARDEN_FLOOR_Y + 0.275, fixedCoord + inwardSign * 0.47, mats.limestone, 12);
            addBox(mLen, 0.32, 0.28, mMid, WALL_TOP_Y - 0.16, fixedCoord + inwardSign * 0.5, mats.limestone, 12);
          } else {
            addBox(0.22, 0.53, mLen, fixedCoord + inwardSign * 0.47, GARDEN_FLOOR_Y + 0.275, mMid, mats.limestone, 12);
            addBox(0.28, 0.32, mLen, fixedCoord + inwardSign * 0.5, WALL_TOP_Y - 0.16, mMid, mats.limestone, 12);
          }
          const pilCount = Math.floor(mLen / 6.0);
          for (let p = 1; p < pilCount; p++) {
            const pc = m0 + (p / pilCount) * mLen;
            if (axis === 'x') {
              addBox(0.6, pilH, 0.2, pc, pilMidY, fixedCoord + inwardSign * 0.46, mats.limestone, 10);
            } else {
              addBox(0.2, pilH, 0.6, fixedCoord + inwardSign * 0.46, pilMidY, pc, mats.limestone, 10);
            }
          }
        }
      }
    };

    const northGaps: Array<[number, number]> = [];
    const southGaps: Array<[number, number]> = [];
    const westGaps: Array<[number, number]> = [];
    const eastGaps: Array<[number, number]> = [];

    if (hasSubwayTracks) {
      westGaps.push([4.0, 14.8]);
      eastGaps.push([4.0, 14.8]);
    }
    if (hasNSTunnel) {
      northGaps.push([-24.0, -18.0]);
      southGaps.push([-24.0, -18.0]);
    }
    if (hasNorthPedTunnel) {
      northGaps.push([2.4, 8.4]);
    }

    buildRetainingWallWithGaps('x', -WALL_CENTER, 1, northGaps, [[-15.7, 0.1]]);
    buildRetainingWallWithGaps('x', WALL_CENTER, -1, southGaps, [[3.2, 19.0]]);
    buildRetainingWallWithGaps('z', -WALL_CENTER, 1, westGaps, hasNSTunnel ? [] : [[-21.7, -5.9]]);
    buildRetainingWallWithGaps(
      'z',
      WALL_CENTER,
      -1,
      eastGaps,
      hasNSTunnel ? [[-21.7, -5.9], [5.9, 21.7]] : [[-21.7, -5.9]]
    );

    // Build Twin Roman Stone Subway Tunnel Arches + Under-Street Tunnel Stubs (West & East)
    if (hasSubwayTracks) {
      for (const side of [-1, 1] as const) {
        const wallX = side * WALL_CENTER;
        const inward = -side;

        // Twin semicircular arched stone portals (North track z=6.7, South track z=12.1)
        for (const trackZ of [6.7, 12.1]) {
          const spandrel = new THREE.Mesh(subwayArchSpandrelGeo, mats.romanTravertine);
          spandrel.rotation.y = Math.PI / 2;
          spandrel.position.set(wallX, 0, trackZ);
          spandrel.receiveShadow = true;
          stoneBakeGroup.add(spandrel);

          // Archivolt sits cleanly proud on the garden-facing surface (never intersects spandrel interior)
          const archivolt = new THREE.Mesh(subwayArchivoltGeo, mats.limestone);
          archivolt.rotation.y = Math.PI / 2;
          archivolt.position.set(wallX + inward * 0.47, -3.0, trackZ);
          stoneBakeGroup.add(archivolt);

          // Carved trapezoidal Roman keystone proud of archivolt at arch crown (y = -0.82)
          addBox(0.28, 0.64, 0.56, wallX + inward * 0.54, -0.82, trackZ, mats.limestone, 6);
        }

        // Flanking stone pilasters, central pier between tracks & grand entablature cornice (strictly proud of inner face ±24.50)
        for (const pz of [4.15, 9.4, 14.65]) {
          const pw = pz === 9.4 ? 1.38 : 0.86;
          addBox(0.28, 4.24, pw, wallX + inward * 0.5, -5.26, pz, mats.romanTravertine, 10);
          addBox(0.36, 0.28, pw + 0.16, wallX + inward * 0.54, -3.0, pz, mats.limestone, 8);
        }
        // Grand entablature lintel strictly below sidewalk (y = -0.44 .. -0.02)
        addBox(0.34, 0.42, 11.1, wallX + inward * 0.53, WALL_TOP_Y - 0.21, 9.4, mats.limestone, 12);

        // Arch portal shadow casters (piers & spandrel header)
        pushStaticBoxCaster(staticCasters, cx, cz, 0, wallX, -5.1, 4.15, 1.16, 4.6, 0.86);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, wallX, -5.1, 9.4, 1.16, 4.6, 1.38);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, wallX, -5.1, 14.65, 1.16, 4.6, 0.86);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, wallX, -0.5, 9.4, 1.16, 1.25, 11.4);

        // Enclosed under-street subway tunnel stub starting cleanly behind spandrel back (±25.24 .. ±35.0)
        const stubStart = GARDEN_BASIN_HALF + 0.74; // 25.24
        const stubLen = 35.0 - stubStart; // 9.76
        const stubCenterX = side * (stubStart + stubLen * 0.5);
        addBox(stubLen, 0.45, 12.8, stubCenterX, -0.875, 9.4, mats.sootConcrete, 12);
        addBox(stubLen, 6.25, 0.45, stubCenterX, -4.225, 3.85, mats.sootConcrete, 12);
        addBox(stubLen, 6.25, 0.45, stubCenterX, -4.225, 14.95, mats.sootConcrete, 12);
        for (const colOff of [27.5, 32.5]) {
          const midCol = new THREE.Mesh(subMidColGeo, mats.rustedIron);
          midCol.position.set(side * colOff, -4.175, 9.4);
          stoneBakeGroup.add(midCol);
        }
        // Warm tunnel sconces inside each under-street stub
        for (const wz of [4.16, 14.64]) {
          const shade = new THREE.Mesh(wallLampShadeGeo, mats.agedBrass);
          shade.position.set(side * 29.5, -2.72, wz);
          const bulb = new THREE.Mesh(wallLampBulbGeo, mats.windowWarmLit);
          bulb.position.set(side * 29.5, -2.86, wz);
          stoneBakeGroup.add(shade, bulb);
        }
        pushLightAnchor(
          lightAnchors,
          cx,
          cz,
          0,
          side * 29.0,
          -2.85,
          9.4,
          0xffb866,
          12,
          20,
          1.45,
          rng() * Math.PI * 2,
          true
        );
      }

      // =========================================================================
      // 2b. CENTRAL ROMAN ARCHED STONE FOOTBRIDGE OVER THE SUBWAY TRACKS
      // =========================================================================
      const BRIDGE_DECK_Y = -1.85;
      const BRIDGE_SOFFIT_Y = BRIDGE_DECK_Y - 0.42; // -2.27
      // Twin vaulted stone arches supporting the bridge over z = 6.7 and z = 12.1
      // Each spandrel is 4.6m wide (4.4..9.0 and 9.8..14.4) and stops at y=-2.28 -> zero overlap with piers or deck!
      for (const trackZ of [6.7, 12.1]) {
        const bSpandrel = new THREE.Mesh(bridgeArchSpandrelGeo, mats.romanTravertine);
        bSpandrel.rotation.y = Math.PI / 2;
        bSpandrel.position.set(0, 0, trackZ);
        bSpandrel.receiveShadow = true;
        stoneBakeGroup.add(bSpandrel);

        // Two distinct exterior archivolt rings on West (-2.82) & East (+2.82) faces proud of spandrel (±2.75)
        for (const sideX of [-1, 1] as const) {
          const bArchivolt = new THREE.Mesh(bridgeArchivoltGeo, mats.limestone);
          bArchivolt.rotation.y = Math.PI / 2;
          bArchivolt.position.set(sideX * 2.82, -4.4, trackZ);
          stoneBakeGroup.add(bArchivolt);
        }
      }
      // Central & abutment piers end cleanly at y = -2.28 (underneath deck soffit -2.27) and sit proud of spandrels (±2.84 vs ±2.75)
      const pierH = BRIDGE_SOFFIT_Y - 0.01 - -7.38; // 5.10m
      const pierMidY = (-7.38 + (BRIDGE_SOFFIT_Y - 0.01)) * 0.5;
      addBox(5.68, pierH, 0.8, 0, pierMidY, 9.4, mats.romanTravertine, 10);
      addBox(5.86, 0.28, 1.0, 0, -4.38, 9.4, mats.limestone, 8);
      // North & South bridge abutment piers (z = 4.02..4.40 and 14.40..14.78)
      addBox(5.68, pierH, 0.38, 0, pierMidY, 4.21, mats.romanTravertine, 10);
      addBox(5.68, pierH, 0.38, 0, pierMidY, 14.59, mats.romanTravertine, 10);

      // Flat travertine bridge walkway deck (sole horizontal surface at y = -1.85, soffit at -2.27 > train roof -2.86)
      addBox(5.84, 0.42, 10.6, 0, BRIDGE_DECK_Y - 0.21, 9.4, mats.romanTravertine, 12);
      floors.push({ minX: -2.8, maxX: 2.8, minZ: 4.1, maxZ: 14.7, y: BRIDGE_DECK_Y });

      // Bridge shadow casters
      pushStaticBoxCaster(staticCasters, cx, cz, 0, 0, pierMidY, 9.4, 5.68, pierH, 0.8);
      pushStaticBoxCaster(staticCasters, cx, cz, 0, 0, BRIDGE_DECK_Y - 0.21, 9.4, 5.84, 0.42, 10.6);

      // Bridge balustrades along West (x = -2.65) and East (x = +2.65) edges (piers end at z=4.13..4.67 and 14.13..14.67)
      addBalustradeRun(-2.65, 4.4, -2.65, 14.4, BRIDGE_DECK_Y, true, true, -2.4, -0.3);
      addBalustradeRun(2.65, 4.4, 2.65, 14.4, BRIDGE_DECK_Y, true, true, -2.4, -0.3);

      // Stepped travertine ramps meeting deck edges cleanly at z = 4.10 (North) and z = 14.70 (South)
      const bridgeRamps: Array<{ zLow: number; zHigh: number; dir: 1 | -1 }> = [
        { zLow: -1.8, zHigh: 4.1, dir: 1 }, // North ramp ascending +Z
        { zLow: 14.7, zHigh: 19.2, dir: -1 }, // South ramp ascending -Z
      ];
      for (const ramp of bridgeRamps) {
        const span = ramp.zHigh - ramp.zLow;
        const stepCount = 16;
        const stepD = span / stepCount;
        for (let s = 0; s < stepCount; s++) {
          const t = (s + 0.5) / stepCount;
          const elev = ramp.dir === 1 ? t : 1 - t;
          const sy = THREE.MathUtils.lerp(GARDEN_FLOOR_Y, BRIDGE_DECK_Y, elev);
          const sz = ramp.zLow + t * span;
          // Exact stepD (no neighbor overlap) and bottom at GARDEN_FLOOR_Y + 0.005 (no floor coplanar face)
          const stepH = Math.max(0.18, sy - (GARDEN_FLOOR_Y + 0.005));
          addBox(5.04, stepH, stepD - 0.002, 0, GARDEN_FLOOR_Y + 0.005 + stepH * 0.5, sz, mats.romanTravertine, 10);
        }
        // Solid stone parapet side cheeks strictly outside the steps (±2.72 vs ±2.52) and clear of bridge deck/piers
        const cheekZ0 = ramp.dir === 1 ? ramp.zLow : ramp.zLow + 0.02;
        const cheekZ1 = ramp.dir === 1 ? ramp.zHigh - 0.02 : ramp.zHigh;
        const cheekSpan = cheekZ1 - cheekZ0;
        const rampMidZ = (cheekZ0 + cheekZ1) * 0.5;
        const cheekH = 3.2;
        for (const sx of [-2.72, 2.72]) {
          addBox(0.36, cheekH, cheekSpan, sx, GARDEN_FLOOR_Y + 0.005 + cheekH * 0.5, rampMidZ, mats.romanTravertine, 10);
          colliders.push(
            localBoxToWorldAABB(cx, cz, 0, sx, rampMidZ, 0.24, cheekSpan * 0.5, BRIDGE_DECK_Y + 1.2, GARDEN_FLOOR_Y - 0.2)
          );
          pushStaticBoxCaster(staticCasters, cx, cz, 0, sx, GARDEN_FLOOR_Y + cheekH * 0.5, rampMidZ, 0.36, cheekH, cheekSpan);
        }
        stairs.push({
          minX: -2.6,
          maxX: 2.6,
          minZ: ramp.zLow,
          maxZ: ramp.zHigh,
          axis: 'z',
          dir: ramp.dir,
          yLow: GARDEN_FLOOR_Y,
          yHigh: BRIDGE_DECK_Y,
        });
      }

      // Warm bronze lanterns atop the 4 bridge deck corners
      for (const bxPos of [-2.65, 2.65]) {
        for (const bzPos of [4.4, 14.4]) {
          addBrazier(bxPos, BRIDGE_DECK_Y + 1.24, bzPos, bzPos === 4.4);
        }
      }
    }

    // Helper: builds a carved Roman Stone Pedestrian Tunnel Arch + enclosed tiled under-street stub
    const buildPedestrianTunnelPortal = (
      portalX: number,
      wallSide: -1 | 1, // -1 = North wall (z=-24.5), +1 = South wall (z=+24.5)
      corridorWidth: number
    ) => {
      const wallZ = wallSide * WALL_CENTER;
      const inward = -wallSide;

      const spandrel = new THREE.Mesh(pedArchSpandrelGeo, mats.romanTravertine);
      spandrel.position.set(portalX, 0, wallZ);
      spandrel.receiveShadow = true;
      stoneBakeGroup.add(spandrel);

      const archivolt = new THREE.Mesh(pedArchivoltGeo, mats.limestone);
      archivolt.position.set(portalX, -3.95, wallZ + inward * 0.47);
      stoneBakeGroup.add(archivolt);

      // Carved keystone + flanking pilasters + classical architrave lintel (proud of inner face ±24.50, strictly below sidewalk y=0.0)
      addBox(0.52, 0.62, 0.28, portalX, -1.82, wallZ + inward * 0.54, mats.limestone, 6);
      for (const pxOff of [-2.35, 2.35]) {
        addBox(0.84, 2.02, 0.28, portalX + pxOff, -4.98, wallZ + inward * 0.5, mats.romanTravertine, 10);
        addBox(0.96, 0.26, 0.36, portalX + pxOff, -3.95, wallZ + inward * 0.54, mats.limestone, 8);
        colliders.push(
          localBoxToWorldAABB(cx, cz, 0, portalX + pxOff, wallZ, 0.45, 0.58, 0.02, -7.5)
        );
        pushStaticBoxCaster(staticCasters, cx, cz, 0, portalX + pxOff, -3.95, wallZ, 0.84, 4.4, 1.14);
      }
      addBox(5.96, 0.42, 0.34, portalX, WALL_TOP_Y - 0.21, wallZ + inward * 0.53, mats.limestone, 12);
      pushStaticBoxCaster(staticCasters, cx, cz, 0, portalX, -1.0, wallZ, 6.0, 2.1, 1.1);

      // Enclosed tiled under-street pedestrian tunnel stub starting cleanly behind spandrel back (±25.24 .. ±35.0)
      const stubEdge = GARDEN_BASIN_HALF + 0.74;
      const stubZ0 = wallSide < 0 ? -35.0 : stubEdge;
      const stubZ1 = wallSide < 0 ? -stubEdge : 35.0;
      const stubLen = stubZ1 - stubZ0;
      const stubMidZ = (stubZ0 + stubZ1) * 0.5;
      const halfW = corridorWidth * 0.5;

      // Subway-tile floor, walls & concrete roof under the street
      addBox(corridorWidth + 0.2, 0.24, stubLen, portalX, GARDEN_FLOOR_Y - 0.12, stubMidZ, mats.subwayFloor, 14);
      addBox(0.36, 4.1, stubLen, portalX - halfW - 0.16, -3.95, stubMidZ, mats.subwayTileWall, 14);
      addBox(0.36, 4.1, stubLen, portalX + halfW + 0.16, -3.95, stubMidZ, mats.subwayTileWall, 14);
      addBox(corridorWidth + 0.6, 0.45, stubLen, portalX, -1.775, stubMidZ, mats.sootConcrete, 12);

      // Ceiling Edison lamp inside the pedestrian tunnel stub
      const bulb = new THREE.Mesh(pedBulbGeo, mats.windowWarmLit);
      bulb.position.set(portalX, -2.14, stubMidZ);
      stoneBakeGroup.add(bulb);
      pushLightAnchor(
        lightAnchors,
        cx,
        cz,
        0,
        portalX,
        -2.25,
        stubMidZ,
        0xffc978,
        14,
        18,
        1.5,
        rng() * Math.PI * 2,
        true
      );
      // Warm flanking portal lantern on garden face
      addBrazier(portalX + (portalX < 0 ? 2.55 : -2.55), GARDEN_FLOOR_Y, wallZ + inward * 1.15, true);

      // Underground tunnel wall colliders (only active underground, leaving street above completely clear!)
      colliders.push(
        localBoxToWorldAABB(cx, cz, 0, portalX - halfW - 0.18, stubMidZ, 0.25, stubLen * 0.5, -1.5, -7.5),
        localBoxToWorldAABB(cx, cz, 0, portalX + halfW + 0.18, stubMidZ, 0.25, stubLen * 0.5, -1.5, -7.5)
      );
    };

    if (hasNSTunnel) {
      buildPedestrianTunnelPortal(-21.0, -1, 4.0);
      buildPedestrianTunnelPortal(-21.0, 1, 4.0);
    }
    if (hasNorthPedTunnel) {
      buildPedestrianTunnelPortal(5.4, -1, 4.4);
    }

    // =========================================================================
    // 3. PERIMETER GRAND STONE STAIRS DESCENDING FROM UPPER RIM TO GARDEN FLOOR
    // =========================================================================
    type PerimeterStairSpec = {
      wall: 'north' | 'south' | 'east' | 'west';
      /** Top entry landing bounds (flush with upper rim y = 0.14) */
      landMinX: number;
      landMaxX: number;
      landMinZ: number;
      landMaxZ: number;
      /** Descending stair flight bounds */
      flight: HotelStairFlight;
    };

    const stairSpecs: PerimeterStairSpec[] = [
      // 1. North Edge Grand Stair (clears both x=-21 N-S tunnel and x=5.4 North Ped tunnel)
      {
        wall: 'north',
        landMinX: -15.5,
        landMaxX: -12.1,
        landMinZ: -24.5,
        landMaxZ: -21.1,
        flight: {
          minX: -12.1,
          maxX: -0.1,
          minZ: -24.5,
          maxZ: -21.1,
          axis: 'x',
          dir: -1,
          yLow: GARDEN_FLOOR_Y,
          yHigh: RIM_Y,
        },
      },
      // 2. South Edge Grand Stair (offset East of x = -2.8..+2.8 so central footbridge exits cleanly)
      {
        wall: 'south',
        landMinX: 15.4,
        landMaxX: 18.8,
        landMinZ: 21.1,
        landMaxZ: 24.5,
        flight: {
          minX: 3.4,
          maxX: 15.4,
          minZ: 21.1,
          maxZ: 24.5,
          axis: 'x',
          dir: 1,
          yLow: GARDEN_FLOOR_Y,
          yHigh: RIM_Y,
        },
      },
      // 3. East Edge Grand Stair (North half — well clear of z=4..14.8 subway arches)
      {
        wall: 'east',
        landMinX: 21.1,
        landMaxX: 24.5,
        landMinZ: -21.5,
        landMaxZ: -18.1,
        flight: {
          minX: 21.1,
          maxX: 24.5,
          minZ: -18.1,
          maxZ: -6.1,
          axis: 'z',
          dir: -1,
          yLow: GARDEN_FLOOR_Y,
          yHigh: RIM_Y,
        },
      },
    ];

    if (!hasNSTunnel) {
      // 4a. West Edge Grand Stair (North half — well clear of z=4..14.8 subway arches)
      stairSpecs.push({
        wall: 'west',
        landMinX: -24.5,
        landMaxX: -21.1,
        landMinZ: -21.5,
        landMaxZ: -18.1,
        flight: {
          minX: -24.5,
          maxX: -21.1,
          minZ: -18.1,
          maxZ: -6.1,
          axis: 'z',
          dir: -1,
          yLow: GARDEN_FLOOR_Y,
          yHigh: RIM_Y,
        },
      });
    } else {
      // 4b. East Edge South Grand Stair (on N-S tunnel blocks so West N-S walkway stays wide open)
      stairSpecs.push({
        wall: 'east',
        landMinX: 21.1,
        landMaxX: 24.5,
        landMinZ: 18.1,
        landMaxZ: 21.5,
        flight: {
          minX: 21.1,
          maxX: 24.5,
          minZ: 6.1,
          maxZ: 18.1,
          axis: 'z',
          dir: 1,
          yLow: GARDEN_FLOOR_Y,
          yHigh: RIM_Y,
        },
      });
    }

    const rimOpenings: Record<'north' | 'south' | 'east' | 'west', Array<[number, number]>> = {
      north: [],
      south: [],
      east: [],
      west: [],
    };

    for (const sp of stairSpecs) {
      const fl = sp.flight;
      const lw = sp.landMaxX - sp.landMinX;
      const ld = sp.landMaxZ - sp.landMinZ;
      const lcx = (sp.landMinX + sp.landMaxX) * 0.5;
      const lcz = (sp.landMinZ + sp.landMaxZ) * 0.5;

      // Solid travertine pier masonry supporting top landing (inset 0.02m from retaining wall & lifted +0.005m off floor)
      const pierW = sp.wall === 'east' || sp.wall === 'west' ? lw - 0.02 : lw;
      const pierD = sp.wall === 'north' || sp.wall === 'south' ? ld - 0.02 : ld;
      const pierCx = sp.wall === 'east' ? lcx - 0.01 : sp.wall === 'west' ? lcx + 0.01 : lcx;
      const pierCz = sp.wall === 'south' ? lcz - 0.01 : sp.wall === 'north' ? lcz + 0.01 : lcz;
      const landH = RIM_Y - (GARDEN_FLOOR_Y + 0.005);
      addBox(pierW, landH, pierD, pierCx, GARDEN_FLOOR_Y + 0.005 + landH * 0.5, pierCz, mats.romanTravertine, 12);
      floors.push({
        minX: sp.landMinX,
        maxX: sp.landMaxX,
        minZ: sp.landMinZ,
        maxZ: sp.landMaxZ,
        y: RIM_Y,
      });
      pushStaticBoxCaster(staticCasters, cx, cz, 0, lcx, (RIM_Y + GARDEN_FLOOR_Y) * 0.5, lcz, lw, RIM_Y - GARDEN_FLOOR_Y, ld);
      // Underground-only collider under top landing so players on garden floor can't walk into the stair pier
      colliders.push(localBoxToWorldAABB(cx, cz, 0, lcx, lcz, lw * 0.5, ld * 0.5, -0.35, -6.5));

      // 24 Carved travertine steps strictly non-overlapping along run and inset from retaining & cheek walls
      const stepCount = 24;
      const span = fl.axis === 'x' ? fl.maxX - fl.minX : fl.maxZ - fl.minZ;
      const stepRun = span / stepCount;
      for (let i = 0; i < stepCount; i++) {
        const t = (i + 0.5) / stepCount;
        const elev = fl.dir === 1 ? t : 1 - t;
        const topY = THREE.MathUtils.lerp(fl.yLow, fl.yHigh, elev);
        const h = Math.max(0.24, topY - (GARDEN_FLOOR_Y + 0.005));
        const py = GARDEN_FLOOR_Y + 0.005 + h * 0.5;
        if (fl.axis === 'x') {
          const sx = fl.minX + t * span;
          const czStep = (fl.minZ + fl.maxZ) * 0.5 + (sp.wall === 'north' ? -0.06 : 0.06);
          addBox(stepRun - 0.002, h, fl.maxZ - fl.minZ - 0.2, sx, py, czStep, mats.romanTravertine, 10);
        } else {
          const sz = fl.minZ + t * span;
          const cxStep = (fl.minX + fl.maxX) * 0.5 + (sp.wall === 'west' ? -0.06 : 0.06);
          addBox(fl.maxX - fl.minX - 0.2, h, stepRun - 0.002, cxStep, py, sz, mats.romanTravertine, 10);
        }
      }
      stairs.push(fl);

      // Inner garden-facing solid stepped stone parapet & landing side-rail preventing sideways falls
      const RIM_BAL = GARDEN_BASIN_HALF + 0.27; // 24.77 — sits squarely on the sidewalk rim (24.50..29.00)
      const cheekH = 3.8;
      const cheekMidY = GARDEN_FLOOR_Y + 0.005 + cheekH * 0.5;
      if (sp.wall === 'north') {
        rimOpenings.north.push([sp.landMinX, sp.landMaxX]);
        addBalustradeRun(sp.landMinX, -21.1, sp.landMaxX, -21.1, RIM_Y, true, true, -6.2, RIM_Y + 1.3);
        addBalustradeRun(sp.landMinX, -RIM_BAL, sp.landMinX, -21.1, RIM_Y, true, true, -6.2, RIM_Y + 1.3);
        const cheekMidX = (fl.minX + fl.maxX) * 0.5 + 0.14;
        addBox(span - 0.28, cheekH, 0.34, cheekMidX, cheekMidY, -21.04, mats.romanTravertine, 10);
        colliders.push(localBoxToWorldAABB(cx, cz, 0, cheekMidX, -21.04, span * 0.5, 0.24, RIM_Y + 0.8, -6.4));
        pushStaticBoxCaster(staticCasters, cx, cz, 0, cheekMidX, cheekMidY, -21.04, span, cheekH, 0.34);
        addBrazier(fl.maxX + 0.45, GARDEN_FLOOR_Y, -21.04, true);
      } else if (sp.wall === 'south') {
        rimOpenings.south.push([sp.landMinX, sp.landMaxX]);
        addBalustradeRun(sp.landMinX, 21.1, sp.landMaxX, 21.1, RIM_Y, true, true, -6.2, RIM_Y + 1.3);
        addBalustradeRun(sp.landMaxX, 21.1, sp.landMaxX, RIM_BAL, RIM_Y, true, true, -6.2, RIM_Y + 1.3);
        const cheekMidX = (fl.minX + fl.maxX) * 0.5 - 0.14;
        addBox(span - 0.28, cheekH, 0.34, cheekMidX, cheekMidY, 21.04, mats.romanTravertine, 10);
        colliders.push(localBoxToWorldAABB(cx, cz, 0, cheekMidX, 21.04, span * 0.5, 0.24, RIM_Y + 0.8, -6.4));
        pushStaticBoxCaster(staticCasters, cx, cz, 0, cheekMidX, cheekMidY, 21.04, span, cheekH, 0.34);
        addBrazier(fl.minX - 0.45, GARDEN_FLOOR_Y, 21.04, true);
      } else if (sp.wall === 'east') {
        rimOpenings.east.push([sp.landMinZ, sp.landMaxZ]);
        addBalustradeRun(21.1, sp.landMinZ, 21.1, sp.landMaxZ, RIM_Y, true, true, -6.2, RIM_Y + 1.3);
        const backZ = fl.dir === -1 ? sp.landMinZ : sp.landMaxZ;
        addBalustradeRun(21.1, backZ, RIM_BAL, backZ, RIM_Y, true, true, -6.2, RIM_Y + 1.3);
        const cheekMidZ = (fl.minZ + fl.maxZ) * 0.5 + (fl.dir === -1 ? 0.14 : -0.14);
        addBox(0.34, cheekH, span - 0.28, 21.04, cheekMidY, cheekMidZ, mats.romanTravertine, 10);
        colliders.push(localBoxToWorldAABB(cx, cz, 0, 21.04, cheekMidZ, 0.24, span * 0.5, RIM_Y + 0.8, -6.4));
        pushStaticBoxCaster(staticCasters, cx, cz, 0, 21.04, cheekMidY, cheekMidZ, 0.34, cheekH, span);
        const footZ = fl.dir === -1 ? fl.maxZ + 0.45 : fl.minZ - 0.45;
        addBrazier(21.04, GARDEN_FLOOR_Y, footZ, false);
      } else {
        rimOpenings.west.push([sp.landMinZ, sp.landMaxZ]);
        addBalustradeRun(-21.1, sp.landMinZ, -21.1, sp.landMaxZ, RIM_Y, true, true, -6.2, RIM_Y + 1.3);
        addBalustradeRun(-RIM_BAL, sp.landMinZ, -21.1, sp.landMinZ, RIM_Y, true, true, -6.2, RIM_Y + 1.3);
        const cheekMidZ = (fl.minZ + fl.maxZ) * 0.5 + 0.14;
        addBox(0.34, cheekH, span - 0.28, -21.04, cheekMidY, cheekMidZ, mats.romanTravertine, 10);
        colliders.push(localBoxToWorldAABB(cx, cz, 0, -21.04, cheekMidZ, 0.24, span * 0.5, RIM_Y + 0.8, -6.4));
        pushStaticBoxCaster(staticCasters, cx, cz, 0, -21.04, cheekMidY, cheekMidZ, 0.34, cheekH, span);
        addBrazier(-21.04, GARDEN_FLOOR_Y, fl.maxZ + 0.45, false);
      }
    }

    // Upper Perimeter Balustrade seated cleanly on the sidewalk rim (±24.77) with deduplicated corner piers
    const RIM_BAL_COORD = GARDEN_BASIN_HALF + 0.27;
    const buildRimBalustrade = (
      axis: 'x' | 'z',
      fixedCoord: number,
      openings: Array<[number, number]>
    ) => {
      const sorted = [...openings].sort((a, b) => a[0] - b[0]);
      let cursor = -RIM_BAL_COORD;
      for (const [o0, o1] of sorted) {
        if (o0 > cursor + 0.2) {
          if (axis === 'x') addBalustradeRun(cursor, fixedCoord, o0, fixedCoord, RIM_Y, true, true, 0.05, 1.5);
          else addBalustradeRun(fixedCoord, cursor, fixedCoord, o0, RIM_Y, true, true, 0.05, 1.5);
        }
        cursor = Math.max(cursor, o1);
      }
      if (RIM_BAL_COORD > cursor + 0.2) {
        if (axis === 'x') addBalustradeRun(cursor, fixedCoord, RIM_BAL_COORD, fixedCoord, RIM_Y, true, true, 0.05, 1.5);
        else addBalustradeRun(fixedCoord, cursor, fixedCoord, RIM_BAL_COORD, RIM_Y, true, true, 0.05, 1.5);
      }
    };

    buildRimBalustrade('x', -RIM_BAL_COORD, rimOpenings.north);
    buildRimBalustrade('x', RIM_BAL_COORD, rimOpenings.south);
    buildRimBalustrade('z', -RIM_BAL_COORD, rimOpenings.west);
    buildRimBalustrade('z', RIM_BAL_COORD, rimOpenings.east);

    // =========================================================================
    // 4. CLASSICAL ROMAN GARDEN LANDSCAPING: REFLECTING POOLS, COLONNADES & CYPRESSES
    // =========================================================================
    const addParterreBed = (
      bxMin: number,
      bxMax: number,
      bzMin: number,
      bzMax: number,
      withCypresses = true
    ) => {
      const w = bxMax - bxMin;
      const d = bzMax - bzMin;
      const mx = (bxMin + bxMax) * 0.5;
      const mz = (bzMin + bzMax) * 0.5;
      // Low travertine curbing framing the manicured lawn parterre (lifted +0.005m off floor)
      addBox(w, 0.24, 0.34, mx, GARDEN_FLOOR_Y + 0.125, bzMin + 0.17, mats.romanTravertine, 8);
      addBox(w, 0.24, 0.34, mx, GARDEN_FLOOR_Y + 0.125, bzMax - 0.17, mats.romanTravertine, 8);
      addBox(0.34, 0.24, d - 0.684, bxMin + 0.17, GARDEN_FLOOR_Y + 0.125, mz, mats.romanTravertine, 8);
      addBox(0.34, 0.24, d - 0.684, bxMax - 0.17, GARDEN_FLOOR_Y + 0.125, mz, mats.romanTravertine, 8);
      // Sunken turf lawn bed strictly inside curbs
      addBox(w - 0.7, 0.16, d - 0.7, mx, GARDEN_FLOOR_Y + 0.085, mz, mats.gardenGrass, 8);
      // Trimmed inner boxwood hedge border with clean non-overlapping corners
      if (w >= 4.0 && d >= 3.2) {
        addBox(w - 1.5, 0.68, 0.52, mx, GARDEN_FLOOR_Y + 0.425, bzMin + 0.95, mats.cypressFoliage, 6);
        addBox(w - 1.5, 0.68, 0.52, mx, GARDEN_FLOOR_Y + 0.425, bzMax - 0.95, mats.cypressFoliage, 6);
        addBox(0.52, 0.68, d - 2.44, bxMin + 0.95, GARDEN_FLOOR_Y + 0.425, mz, mats.cypressFoliage, 6);
        addBox(0.52, 0.68, d - 2.44, bxMax - 0.95, GARDEN_FLOOR_Y + 0.425, mz, mats.cypressFoliage, 6);
      }
      if (withCypresses) {
        if (w >= 5.5 && d >= 5.5) {
          addCypress(bxMin + 1.45, GARDEN_FLOOR_Y + 0.12, bzMin + 1.45, 0.96);
          addCypress(bxMax - 1.45, GARDEN_FLOOR_Y + 0.12, bzMax - 1.45, 1.05);
          addCypress(bxMin + 1.45, GARDEN_FLOOR_Y + 0.12, bzMax - 1.45, 0.88);
          addCypress(bxMax - 1.45, GARDEN_FLOOR_Y + 0.12, bzMin + 1.45, 0.92);
        } else {
          addCypress(mx - w * 0.28, GARDEN_FLOOR_Y + 0.12, mz, 0.95);
          addCypress(mx + w * 0.28, GARDEN_FLOOR_Y + 0.12, mz, 0.88);
        }
      }
      // Corner terracotta urns
      addRomanUrn(bxMin + 0.25, GARDEN_FLOOR_Y + 0.24, bzMin + 0.25);
      addRomanUrn(bxMax - 0.25, GARDEN_FLOOR_Y + 0.24, bzMax - 0.25);
    };

    const addReflectingPool = (
      pxMin: number,
      pxMax: number,
      pzMin: number,
      pzMax: number,
      withCenterFountain: boolean
    ) => {
      const w = pxMax - pxMin;
      const d = pzMax - pzMin;
      const mx = (pxMin + pxMax) * 0.5;
      const mz = (pzMin + pzMax) * 0.5;
      // Wide travertine coping basin walls
      addBox(w, 0.66, 0.56, mx, GARDEN_FLOOR_Y + 0.33, pzMin + 0.28, mats.romanTravertine, 10);
      addBox(w, 0.66, 0.56, mx, GARDEN_FLOOR_Y + 0.33, pzMax - 0.28, mats.romanTravertine, 10);
      addBox(0.56, 0.66, d - 1.12, pxMin + 0.28, GARDEN_FLOOR_Y + 0.33, mz, mats.romanTravertine, 10);
      addBox(0.56, 0.66, d - 1.12, pxMax - 0.28, GARDEN_FLOOR_Y + 0.33, mz, mats.romanTravertine, 10);
      // Dark stone pool liner floor
      addBox(w - 1.1, 0.1, d - 1.1, mx, GARDEN_FLOOR_Y + 0.08, mz, mats.sootConcrete, 10);

      // Animated shimmering pool water surface (kept out of static bake so shader ripples animate!)
      const waterGeo = new THREE.PlaneGeometry(w - 1.04, d - 1.04);
      waterGeo.rotateX(-Math.PI / 2);
      const waterMesh = new THREE.Mesh(waterGeo, mats.fountainWater);
      waterMesh.position.set(mx, GARDEN_FLOOR_Y + 0.52, mz);
      surfaceGroup.add(waterMesh);

      colliders.push(
        localBoxToWorldAABB(cx, cz, 0, mx, mz, w * 0.5, d * 0.5, GARDEN_FLOOR_Y + 0.85, GARDEN_FLOOR_Y - 0.2)
      );

      if (withCenterFountain) {
        const ped = new THREE.Mesh(fountainPedGeo, mats.romanTravertine);
        ped.position.set(mx, GARDEN_FLOOR_Y + 0.72, mz);
        const bowl1 = new THREE.Mesh(fountainBowlGeo, mats.limestone);
        bowl1.position.set(mx, GARDEN_FLOOR_Y + 1.48, mz);
        const ped2 = new THREE.Mesh(brazierStemGeo, mats.romanTravertine);
        ped2.position.set(mx, GARDEN_FLOOR_Y + 2.05, mz);
        const bowl2 = new THREE.Mesh(fountainUpperBowlGeo, mats.limestone);
        bowl2.position.set(mx, GARDEN_FLOOR_Y + 2.66, mz);
        stoneBakeGroup.add(ped, bowl1, ped2, bowl2);

        const jet = new THREE.Mesh(fountainJetGeo, mats.fountainJet);
        jet.position.set(mx, GARDEN_FLOOR_Y + 3.65, mz);
        surfaceGroup.add(jet);

        pushStaticPrismCaster(staticCasters, fountainOccluder, cx, cz, 0, mx, GARDEN_FLOOR_Y + 1.35, mz);
        pushLightAnchor(
          lightAnchors,
          cx,
          cz,
          0,
          mx,
          GARDEN_FLOOR_Y + 2.9,
          mz,
          0x9fd2ff,
          14,
          20,
          1.55,
          rng() * Math.PI * 2,
          false
        );
      }
    };

    const addRomanPergola = (
      axis: 'x' | 'z',
      x0: number,
      z0: number,
      x1: number,
      z1: number,
      colCount: number
    ) => {
      const dx = x1 - x0;
      const dz = z1 - z0;
      const len = Math.hypot(dx, dz);
      const mx = (x0 + x1) * 0.5;
      const mz = (z0 + z1) * 0.5;
      for (let i = 0; i < colCount; i++) {
        const t = colCount > 1 ? i / (colCount - 1) : 0.5;
        const px = x0 + dx * t;
        const pz = z0 + dz * t;
        const base = new THREE.Mesh(columnBaseGeo, mats.romanTravertine);
        base.position.set(px, GARDEN_FLOOR_Y + 0.17, pz);
        const shaft = new THREE.Mesh(columnShaftGeo, mats.limestone);
        shaft.position.set(px, GARDEN_FLOOR_Y + 2.09, pz);
        const cap = new THREE.Mesh(columnCapGeo, mats.romanTravertine);
        cap.position.set(px, GARDEN_FLOOR_Y + 3.98, pz);
        stoneBakeGroup.add(base, shaft, cap);

        colliders.push(
          localBoxToWorldAABB(cx, cz, 0, px, pz, 0.4, 0.4, GARDEN_FLOOR_Y + 4.3, GARDEN_FLOOR_Y - 0.2)
        );
        pushStaticPrismCaster(staticCasters, romanColOccluder, cx, cz, 0, px, GARDEN_FLOOR_Y + 2.1, pz);
      }
      // Carved stone architrave entablature spanning atop the Roman colonnade
      const bw = axis === 'x' ? len + 0.8 : 0.72;
      const bd = axis === 'x' ? 0.72 : len + 0.8;
      addBox(bw, 0.44, bd, mx, GARDEN_FLOOR_Y + 4.34, mz, mats.romanTravertine, 12);
      pushStaticBoxCaster(staticCasters, cx, cz, 0, mx, GARDEN_FLOOR_Y + 4.34, mz, bw, 0.44, bd);
    };

    if (hasSubwayTracks) {
      // North Cloister: Twin reflecting pools flanking the central approach to the arched footbridge
      addReflectingPool(-15.5, -5.8, -14.8, -6.2, true);
      addReflectingPool(5.8, 15.5, -14.8, -6.2, true);
      // North cypress & boxwood terrace beds
      addParterreBed(-17.8, -5.8, -4.6, 2.2, true);
      addParterreBed(5.8, 17.8, -4.6, 2.2, true);
      // Classical Roman colonnade framing the north terrace vista
      addRomanPergola('x', -14.5, -17.6, 14.5, -17.6, 7);
      // South Cloister: Twin cypress parterre terraces & train-watching stone benches
      addParterreBed(-17.5, -5.8, 15.6, 19.6, true);
      addParterreBed(5.8, 17.5, 15.6, 19.6, true);
      addRomanBench(-10.5, GARDEN_FLOOR_Y, 15.1, 0);
      addRomanBench(10.5, GARDEN_FLOOR_Y, 15.1, 0);
      addRomanBench(-10.5, GARDEN_FLOOR_Y, -16.0, 0);
      addRomanBench(10.5, GARDEN_FLOOR_Y, -16.0, 0);
    } else {
      // Full Roman Peristyle Courtyard: Grand Central Reflecting Basin & Fountain
      addReflectingPool(-6.2, 6.2, -6.2, 6.2, true);
      // 4 Symmetrical Cypress & Boxwood Parterre Quadrants (keep x = -23..-19 wide open for N-S tunnel walkway!)
      const westXMin = hasNSTunnel ? -16.8 : -17.4;
      addParterreBed(westXMin, -8.8, -17.2, -8.8, true);
      addParterreBed(8.8, 17.4, -17.2, -8.8, true);
      addParterreBed(westXMin, -8.8, 8.8, 17.2, true);
      addParterreBed(8.8, 17.4, 8.8, 17.2, true);

      // Twin East & West Roman Colonnade Pergolas framing the central reflecting basin
      addRomanPergola('z', -17.6, -7.2, -17.6, 7.2, 5);
      addRomanPergola('z', 17.6, -7.2, 17.6, 7.2, 5);

      // Carved travertine benches around the central fountain plaza
      addRomanBench(0, GARDEN_FLOOR_Y, -7.8, 0);
      addRomanBench(0, GARDEN_FLOOR_Y, 7.8, 0);
      addRomanBench(-7.8, GARDEN_FLOOR_Y, 0, Math.PI / 2);
      addRomanBench(7.8, GARDEN_FLOOR_Y, 0, Math.PI / 2);

      // Corner glowing bronze tripod braziers around the fountain
      addBrazier(-7.4, GARDEN_FLOOR_Y, -7.4, true);
      addBrazier(7.4, GARDEN_FLOOR_Y, 7.4, true);
      addBrazier(-7.4, GARDEN_FLOOR_Y, 7.4, false);
      addBrazier(7.4, GARDEN_FLOOR_Y, -7.4, false);
    }

    // Bake all static travertine walls, stairs, arches, pools, curbs & colonnades into minimal draw calls
    const bakedParts = bakeGroupToParts(stoneBakeGroup, (g) => g);
    for (let i = 0; i < tmpGeos.length; i++) {
      tmpGeos[i].dispose();
    }
    for (let i = 0; i < bakedParts.length; i++) {
      const part = bakedParts[i];
      const mesh = new THREE.Mesh(part.geo, part.mat);
      mesh.receiveShadow = part.receiveShadow;
      mesh.castShadow = !isSoftwareGl;
      surfaceGroup.add(mesh);
    }

    // =========================================================================
    // 5. UPPER RIM STREETLAMPS, 1934 VISITORS & HISTORICAL ARTIFACT
    // =========================================================================
    const lampCoords: [number, number][] = [
      [-26.8, -26.8],
      [26.8, -26.8],
      [-26.8, 26.8],
      [26.8, 26.8],
    ];
    lampCoords.forEach(([lx, lz], idx) => {
      const lamp = buildStreetlamp(mats);
      lamp.position.set(lx, RIM_Y, lz);
      surfaceGroup.add(lamp);
      pushStaticPrismCaster(staticCasters, lampPoleOccluder, cx, cz, 0, lx, 2.94, lz);
      if (idx % 2 === 0) {
        pushLightAnchor(
          lightAnchors,
          cx,
          cz,
          0,
          lx,
          5.9,
          lz,
          0xffc978,
          16,
          24,
          1.55,
          rng() * Math.PI * 2,
          false
        );
      }
    });

    // Discoverable 1934 Artifact resting on a pedestal inside the sunken garden
    const artX = hasSubwayTracks ? 0 : 0;
    const artZ = hasSubwayTracks ? -10.5 : -12.5;
    const [wax, waz] = localToWorldXZ(artX, artZ, cx, cz, 0);
    const tpl = HISTORICAL_ARTIFACTS[hashCoords(seed, bx, bz, 99) % HISTORICAL_ARTIFACTS.length];
    const built = buildArtifactProp(
      tpl,
      `${key}_garden_art`,
      key,
      `${gardenName} · Sunken Cloister`,
      new THREE.Vector3(wax, GARDEN_FLOOR_Y, waz),
      true,
      false,
      lightAnchors
    );
    built.group.position.set(artX, GARDEN_FLOOR_Y, artZ);
    surfaceGroup.add(built.group);
    artifacts.push(built.artifact);
    pushStaticPrismCaster(staticCasters, pedestalOccluder, cx, cz, 0, artX, GARDEN_FLOOR_Y + 0.43, artZ);

    // 1934 Evening Strollers admiring the sunken Roman gardens
    const crowdSpots = hasSubwayTracks
      ? [
          { x: -3.6, z: -7.5, y: GARDEN_FLOOR_Y, rotY: 0.5, withLetter: true },
          { x: 4.2, z: -9.8, y: GARDEN_FLOOR_Y, rotY: -0.7, withLetter: false },
          { x: -12.0, z: 16.5, y: GARDEN_FLOOR_Y, rotY: 0.1, withLetter: false },
        ]
      : [
          { x: -8.2, z: -4.4, y: GARDEN_FLOOR_Y, rotY: 1.1, withLetter: true },
          { x: 8.4, z: 3.8, y: GARDEN_FLOOR_Y, rotY: -1.6, withLetter: false },
          { x: -3.2, z: 11.4, y: GARDEN_FLOOR_Y, rotY: 2.9, withLetter: false },
        ];
    placeStreetCrowdAndLetters(
      surfaceGroup,
      crowdSpots,
      bx,
      bz,
      cx,
      cz,
      0,
      key,
      gardenName,
      rng,
      artifacts,
      lightAnchors,
      staticCasters
    );

    const staticShadow = finalizeBlockShadowMesh(staticCasters);
    const surfaceOccluders = staticCasters.map(buildStaticOccluderRecord);

    const romanGarden: RomanGardenZone = {
      worldX: cx,
      worldZ: cz,
      basinMinX: -GARDEN_BASIN_HALF,
      basinMaxX: GARDEN_BASIN_HALF,
      basinMinZ: -GARDEN_BASIN_HALF,
      basinMaxZ: GARDEN_BASIN_HALF,
      floorY: GARDEN_FLOOR_Y,
      hasSubwayTracks,
      hasNSTunnel,
      hasNorthPedTunnel,
      floors,
      stairs,
    };

    const boundingBox = new THREE.Box3(
      new THREE.Vector3(cx - GRID_STEP * 0.5 - 3, -10, cz - GRID_STEP * 0.5 - 3),
      new THREE.Vector3(cx + GRID_STEP * 0.5 + 3, 14, cz + GRID_STEP * 0.5 + 3)
    );

    return {
      key,
      bx,
      bz,
      kind: 'garden',
      name: gardenName,
      group: blockGroup,
      surfaceGroup,
      boundingBox,
      colliders,
      skyObstacles: [],
      artifacts,
      romanGarden,
      shadowVolumeMesh: staticShadow.mesh,
      shadowVolumeBounds: staticShadow.bounds,
      surfaceOccluders,
      lightAnchors,
    };
  }

  return {
    buildRomanGardenBlock,
  };
}
