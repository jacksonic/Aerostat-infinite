import * as THREE from 'three';
import {
  CityBlockRecord,
  CollisionBox,
  HarborWalkableZone,
  HotelFloorSlab,
  HotelStairFlight,
  LightAnchor,
  RainShelterBox,
  StaticOccluderRecord,
  SubwayStationZone,
  WorldArtifact,
} from '../../types/world';
import { hashCoords } from '../../utils/prng';
import {
  StaticShadowCaster,
  buildStaticOccluderRecord,
  createClosedPrismOccluderTemplate,
  createTriangularPrismOccluderTemplate,
} from '../shadowVolumes';
import {
  BLOCK_SIZE,
  CityBuilderContext,
  GRID_STEP,
  INDUSTRIAL_MIN_BX,
  INDUSTRIAL_MIN_BZ,
  INDUSTRIAL_PIER_BX,
  IndustrialDistrictRole,
  WindowBatch,
  addWindowsGrid,
  applyBoxWorldUVs,
  bakeGroupToParts,
  getIndustrialRole,
  localBoxToWorldAABB,
  pushLightAnchor,
  pushRainShelterBox,
} from './shared';
import { StreetPropsGenerator } from './streetProps';
import {
  MAIN_STAIR_BOT_Z,
  MAIN_STAIR_MAX_X,
  MAIN_STAIR_MIN_X,
  MAIN_STAIR_TOP_Z,
  SubwayStationGenerator,
} from './subwayStation';
import {
  BakedCarPart,
  CAR_VARIANT_COUNT,
  bakeVintageCarGroup,
  populateVintageCarBody,
} from './vintageCar';

export interface IndustrialComplexGenerator {
  buildIndustrialBlock: (
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    rng: () => number,
    key: string,
    hasSubway: boolean,
    hasSouthSubwayEntry: boolean
  ) => CityBlockRecord;
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

export function createIndustrialComplexGenerator(
  ctx: CityBuilderContext,
  streetProps: StreetPropsGenerator,
  subway: SubwayStationGenerator
): IndustrialComplexGenerator {
  const {
    seed,
    mats,
    regGeo,
    regMat,
    regTex,
    streetPlaneGeo,
    sidewalkGeo,
    lampPoleOccluder,
    pushStaticBoxCaster,
    pushStaticPrismCaster,
    finalizeBlockShadowMesh,
    flushWindowBatch,
    isPointInStreetcarClearance,
  } = ctx;

  const { buildStreetlamp } = streetProps;
  const {
    addGroundWithSubwayCutout,
    buildSubwayStation,
    pushSubwaySurfaceCasters,
    pushSouthSubwaySurfaceCasters,
  } = subway;

  // --- Shared procedural industrial materials (registered for disposal, never mutating mats.*) ---
  const createCorrugatedMat = (baseHex: string, ribHex: string, rustTint: string): THREE.MeshStandardMaterial => {
    const [canvas, c] = makeCanvas(256, 256);
    c.fillStyle = baseHex;
    c.fillRect(0, 0, 256, 256);
    for (let x = 0; x < 256; x += 8) {
      c.fillStyle = ribHex;
      c.fillRect(x, 0, 3, 256);
      c.fillStyle = 'rgba(255,255,255,0.06)';
      c.fillRect(x + 3, 0, 2, 256);
    }
    // Horizontal panel seams & weathered grime streaks
    c.fillStyle = 'rgba(12,12,14,0.34)';
    c.fillRect(0, 126, 256, 3);
    c.fillRect(0, 252, 256, 4);
    c.fillStyle = rustTint;
    for (let i = 0; i < 18; i++) {
      const rx = (i * 47) % 240;
      const ry = (i * 73) % 220;
      c.fillRect(rx, ry, 14 + (i % 12), 26 + (i % 24));
    }
    const tex = regTex(new THREE.CanvasTexture(canvas));
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    return regMat(
      mats.applyDistanceFade(
        new THREE.MeshStandardMaterial({
          map: tex,
          roughness: 0.78,
          metalness: 0.42,
        })
      )
    );
  };

  const corrugatedSteelMat = createCorrugatedMat('#4b5259', '#31373d', 'rgba(102,52,32,0.16)');
  const corrugatedRustMat = createCorrugatedMat('#57443b', '#3a2b25', 'rgba(126,58,28,0.28)');
  const structSteelMat = regMat(
    mats.applyDistanceFade(
      new THREE.MeshStandardMaterial({
        color: 0x353b42,
        roughness: 0.72,
        metalness: 0.52,
      })
    )
  );
  const blastSteelMat = regMat(
    mats.applyDistanceFade(
      new THREE.MeshStandardMaterial({
        color: 0x2a2d32,
        roughness: 0.68,
        metalness: 0.58,
      })
    )
  );
  const industrialConcreteMat = regMat(
    mats.applyDistanceFade(
      new THREE.MeshStandardMaterial({
        color: 0x6c6962,
        roughness: 0.92,
        metalness: 0.04,
      })
    )
  );
  const coalPileMat = regMat(
    mats.applyDistanceFade(
      new THREE.MeshStandardMaterial({
        color: 0x1b1d20,
        roughness: 0.94,
        metalness: 0.08,
      })
    )
  );
  const ironOreMat = regMat(
    mats.applyDistanceFade(
      new THREE.MeshStandardMaterial({
        color: 0x6b3526,
        roughness: 0.92,
        metalness: 0.14,
      })
    )
  );
  const slagPileMat = regMat(
    mats.applyDistanceFade(
      new THREE.MeshStandardMaterial({
        color: 0x4b4742,
        roughness: 0.95,
        metalness: 0.06,
      })
    )
  );
  const furnaceGlowMat = regMat(
    mats.applyDistanceFade(
      new THREE.MeshStandardMaterial({
        color: 0xd96b24,
        emissive: 0xd9420e,
        emissiveIntensity: 0.62,
        roughness: 0.45,
        metalness: 0.0,
      })
    )
  );
  const factorySkylightMat = regMat(
    mats.applyDistanceFade(
      new THREE.MeshStandardMaterial({
        color: 0x2d3a44,
        emissive: 0x45351e,
        emissiveIntensity: 0.12,
        roughness: 0.36,
        metalness: 0.25,
      })
    )
  );
  const dimBulbMat = regMat(
    mats.applyDistanceFade(
      new THREE.MeshStandardMaterial({
        color: 0xc9a870,
        emissive: 0xc48b3c,
        emissiveIntensity: 0.55,
        roughness: 0.35,
        metalness: 0.0,
      })
    )
  );
  const primerBodyMat = regMat(
    mats.applyDistanceFade(
      new THREE.MeshStandardMaterial({
        color: 0x6f757b,
        roughness: 0.64,
        metalness: 0.48,
      })
    )
  );
  const toolRedMat = regMat(
    mats.applyDistanceFade(
      new THREE.MeshStandardMaterial({
        color: 0x6e2620,
        roughness: 0.66,
        metalness: 0.32,
      })
    )
  );
  const tankWhiteMat = regMat(
    mats.applyDistanceFade(
      new THREE.MeshStandardMaterial({
        color: 0xa6a39a,
        roughness: 0.66,
        metalness: 0.28,
      })
    )
  );
  const lumberMat = regMat(
    mats.applyDistanceFade(
      new THREE.MeshStandardMaterial({
        color: 0x9b764d,
        roughness: 0.88,
        metalness: 0.02,
      })
    )
  );

  // Cached painted factory fascia signage
  const signCache = new Map<string, THREE.MeshStandardMaterial>();
  const getFactorySignMat = (
    title: string,
    subtitle: string,
    bg = '#242930',
    fg = '#e6dec8',
    accent = '#c45b2c'
  ): THREE.MeshStandardMaterial => {
    const k = `${title}|${subtitle}|${bg}`;
    const existing = signCache.get(k);
    if (existing) return existing;
    const [canvas, c] = makeCanvas(512, 128);
    c.fillStyle = bg;
    c.fillRect(0, 0, 512, 128);
    c.strokeStyle = accent;
    c.lineWidth = 6;
    c.strokeRect(6, 6, 500, 116);
    c.fillStyle = fg;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.font = 'bold 34px "Cinzel", Georgia, serif';
    c.fillText(title, 256, 48);
    c.fillStyle = '#c8bca2';
    c.font = '600 18px sans-serif';
    c.fillText(subtitle, 256, 92);
    const tex = regTex(new THREE.CanvasTexture(canvas));
    tex.colorSpace = THREE.SRGBColorSpace;
    const mat = regMat(
      mats.applyDistanceFade(
        new THREE.MeshStandardMaterial({
          map: tex,
          roughness: 0.76,
          metalness: 0.14,
          emissive: 0x261d12,
          emissiveMap: tex,
          emissiveIntensity: 0.1,
        })
      )
    );
    signCache.set(k, mat);
    return mat;
  };

  // Shared watertight shadow occluder templates (CCW outward)
  const unitCyl8Occluder = createClosedPrismOccluderTemplate(1.0, 1.0, 1.0, 8);
  const unitCyl10Occluder = createClosedPrismOccluderTemplate(1.0, 1.0, 1.0, 10);
  const unitTaperStackOccluder = createClosedPrismOccluderTemplate(0.68, 1.0, 1.0, 8);
  const unitMoundPrismOccluder = createTriangularPrismOccluderTemplate();
  const unitWaterTankLegOccluder = createClosedPrismOccluderTemplate(1.5, 1.8, 1.8, 4);
  const unitWaterTankOccluder = createClosedPrismOccluderTemplate(2.1, 2.1, 3.6, 10);
  const unitWaterTankConeOccluder = createClosedPrismOccluderTemplate(0.0, 2.3, 1.5, 10);

  // Cached baked static 1930s sedans (variants 0..4) for Car Plant assembly bays & dispatch lots
  const cachedCarTemplates: BakedCarPart[][] = [];
  for (let v = 0; v < CAR_VARIANT_COUNT; v++) {
    const tmpGroup = new THREE.Group();
    const tmpGeos: THREE.BufferGeometry[] = [];
    populateVintageCarBody(tmpGroup, tmpGeos, mats, {
      variantIdx: v,
      includeStaticRearDoors: true,
      includeStaticWheels: true,
      includeStaticTailLamps: false,
      lightsOn: false,
    });
    cachedCarTemplates.push(bakeVintageCarGroup(tmpGroup, tmpGeos, regGeo));
  }

  // Reusable triangular mound geometry (1x1x1 unit prism centered at origin, matching unitMoundPrismOccluder)
  const buildUnitTriPrismGeo = (): THREE.BufferGeometry => {
    const shape = new THREE.Shape();
    shape.moveTo(-0.5, -0.5);
    shape.lineTo(0.5, -0.5);
    shape.lineTo(0.0, 0.5);
    shape.closePath();
    const geo = new THREE.ExtrudeGeometry(shape, { depth: 1.0, bevelEnabled: false });
    geo.translate(0, 0, -0.5);
    geo.computeVertexNormals();
    return regGeo(geo);
  };
  const unitTriPrismGeo = buildUnitTriPrismGeo();

  const buildUnitSawtoothGeo = (): THREE.BufferGeometry => {
    // Asymmetric right-triangle north-light sawtooth prism (vertical glass face on -Z or +X)
    const shape = new THREE.Shape();
    shape.moveTo(-0.5, -0.5);
    shape.lineTo(0.5, -0.5);
    shape.lineTo(-0.5, 0.5);
    shape.closePath();
    const geo = new THREE.ExtrudeGeometry(shape, { depth: 1.0, bevelEnabled: false });
    geo.translate(0, 0, -0.5);
    geo.computeVertexNormals();
    return regGeo(geo);
  };
  const unitSawtoothGeo = buildUnitSawtoothGeo();

  function buildIndustrialBlock(
    bx: number,
    bz: number,
    cx: number,
    cz: number,
    rng: () => number,
    key: string,
    hasSubway: boolean,
    hasSouthSubwayEntry = false
  ): CityBlockRecord {
    const role: IndustrialDistrictRole = getIndustrialRole(bx, bz) ?? 'warehouse';
    const isRailSpine = bx === INDUSTRIAL_PIER_BX; // bx = -29 (odd -> never has subway!)
    const col = bx - INDUSTRIAL_MIN_BX; // 0..7 inside 8x8, -1 on west yard, 8 on east yard
    const row = bz - INDUSTRIAL_MIN_BZ; // 0..7 inside 8x8, -1 on north yard

    const blockGroup = new THREE.Group();
    blockGroup.position.set(cx, 0, cz);
    const surfaceGroup = new THREE.Group();
    blockGroup.add(surfaceGroup);

    const colliders: CollisionBox[] = [];
    const skyObstacles: CollisionBox[] = [];
    const artifacts: WorldArtifact[] = [];
    const lightAnchors: LightAnchor[] = [];
    const rainShelters: RainShelterBox[] = [];
    const windowBatch: WindowBatch = { dark: [], lit: [], boarded: [] };
    const staticCasters: StaticShadowCaster[] = [];
    const floors: HotelFloorSlab[] = [];
    const stairs: HotelStairFlight[] = [];

    const localRotGroup = new THREE.Group();
    surfaceGroup.add(localRotGroup);

    let undergroundGroup: THREE.Group | undefined;
    let subwayStation: SubwayStationZone | undefined;
    const undergroundOccluders: StaticOccluderRecord[] = [];

    const hasSubwayExclusion = hasSubway || hasSouthSubwayEntry;

    if (hasSubway) {
      addGroundWithSubwayCutout(
        localRotGroup,
        MAIN_STAIR_MIN_X,
        MAIN_STAIR_MAX_X,
        MAIN_STAIR_TOP_Z,
        MAIN_STAIR_BOT_Z
      );
      undergroundGroup = new THREE.Group();
      blockGroup.add(undergroundGroup);
      const undergroundRotGroup = new THREE.Group();
      undergroundGroup.add(undergroundRotGroup);
      subwayStation = buildSubwayStation(
        bx,
        bz,
        cx,
        cz,
        0,
        localRotGroup,
        undergroundRotGroup,
        rng,
        key,
        colliders,
        artifacts,
        lightAnchors,
        undergroundOccluders
      );
    } else if (hasSouthSubwayEntry) {
      addGroundWithSubwayCutout(surfaceGroup, 7.6, 18.6, -24.6, -20.2);
    } else {
      const street = new THREE.Mesh(streetPlaneGeo, mats.asphalt);
      street.receiveShadow = true;
      surfaceGroup.add(street);

      const padMat = role === 'yard' ? mats.gravelBallast : mats.sidewalk;
      const padMesh = new THREE.Mesh(sidewalkGeo, padMat);
      padMesh.position.y = 0.07;
      padMesh.receiveShadow = true;
      surfaceGroup.add(padMesh);
    }

    const bakeGroup = new THREE.Group();
    const tmpGeos: THREE.BufferGeometry[] = [];
    const carGroup = new THREE.Group();

    const addBox = (
      w: number,
      h: number,
      d: number,
      px: number,
      py: number,
      pz: number,
      mat: THREE.Material,
      refU = 14,
      rx = 0,
      ry = 0,
      rz = 0
    ) => {
      const g = applyBoxWorldUVs(new THREE.BoxGeometry(w, h, d), w, h, d, refU);
      tmpGeos.push(g);
      const m = new THREE.Mesh(g, mat);
      m.position.set(px, py, pz);
      m.rotation.set(rx, ry, rz);
      m.receiveShadow = true;
      bakeGroup.add(m);
    };

    const addCyl = (
      rTop: number,
      rBot: number,
      h: number,
      segs: number,
      px: number,
      py: number,
      pz: number,
      mat: THREE.Material,
      rx = 0,
      ry = 0,
      rz = 0
    ) => {
      const g = new THREE.CylinderGeometry(rTop, rBot, h, segs);
      tmpGeos.push(g);
      const m = new THREE.Mesh(g, mat);
      m.position.set(px, py, pz);
      m.rotation.set(rx, ry, rz);
      m.receiveShadow = true;
      bakeGroup.add(m);
    };

    const addSolidBox = (
      w: number,
      h: number,
      d: number,
      px: number,
      yBase: number,
      pz: number,
      mat: THREE.Material,
      opts?: { refU?: number; addCollider?: boolean; addSky?: boolean; castShadow?: boolean }
    ) => {
      const cy = yBase + h * 0.5;
      addBox(w, h, d, px, cy, pz, mat, opts?.refU ?? 14);
      if (opts?.castShadow !== false) {
        pushStaticBoxCaster(staticCasters, cx, cz, 0, px, cy, pz, w, h, d);
      }
      if (opts?.addCollider !== false) {
        colliders.push(localBoxToWorldAABB(cx, cz, 0, px, pz, w * 0.5, d * 0.5, yBase + h, yBase));
      }
      if (opts?.addSky) {
        skyObstacles.push(localBoxToWorldAABB(cx, cz, 0, px, pz, w * 0.5, d * 0.5, yBase + h, yBase));
      }
    };

    interface HallDoorSpec {
      face: 'N' | 'S' | 'E' | 'W';
      offset: number; // along wall tangent (X for N/S, Z for E/W) relative to hall center
      width: number;
      height: number;
    }

    /**
     * Builds a hollow, walkable factory or warehouse hall with 4 structural walls pierced by
     * real open doorways (with steel lintels, slid-aside bay doors, matching colliders & watertight
     * shadow casters), exposed overhead steel roof trusses, concrete interior floor & rain shelter.
     */
    const addHollowIndustrialHall = (
      w: number,
      h: number,
      d: number,
      px: number,
      yBase: number,
      pz: number,
      wallMat: THREE.Material,
      doors: HallDoorSpec[],
      opts?: { floorY?: number; refU?: number; trussCount?: number }
    ) => {
      const thick = 0.56;
      const floorY = opts?.floorY ?? 0.16;
      const refU = opts?.refU ?? 14;
      const halfW = w * 0.5;
      const halfD = d * 0.5;

      // Solid raised foundation/floor slab inside the hall (never coplanar with 0.14 sidewalk!)
      const slabH = Math.max(0.06, floorY - 0.14);
      addBox(w - 0.2, slabH, d - 0.2, px, 0.14 + slabH * 0.5, pz, industrialConcreteMat, 14);
      floors.push({
        minX: px - halfW + thick * 0.5,
        maxX: px + halfW - thick * 0.5,
        minZ: pz - halfD + thick * 0.5,
        maxZ: pz + halfD - thick * 0.5,
        y: floorY,
      });

      const buildPiercedWall = (face: 'N' | 'S' | 'E' | 'W') => {
        const isNS = face === 'N' || face === 'S';
        const span = isNS ? w : d - thick * 2;
        const wallDoors = doors
          .filter((dr) => dr.face === face)
          .sort((a, b) => a.offset - b.offset);

        const emitSeg = (t0: number, t1: number, segY0: number, segY1: number) => {
          const segLen = t1 - t0;
          const segH = segY1 - segY0;
          if (segLen <= 0.08 || segH <= 0.08) return;
          const tm = (t0 + t1) * 0.5;
          const ym = (segY0 + segY1) * 0.5;
          const wx = isNS ? px + tm : px + (face === 'E' ? halfW - thick * 0.5 : -halfW + thick * 0.5);
          const wz = isNS ? pz + (face === 'S' ? halfD - thick * 0.5 : -halfD + thick * 0.5) : pz + tm;
          const bw = isNS ? segLen : thick;
          const bd = isNS ? thick : segLen;
          addBox(bw, segH, bd, wx, ym, wz, wallMat, refU);
          pushStaticBoxCaster(staticCasters, cx, cz, 0, wx, ym, wz, bw, segH, bd);
          colliders.push(localBoxToWorldAABB(cx, cz, 0, wx, wz, bw * 0.5, bd * 0.5, segY1, segY0));
        };

        let cursor = -span * 0.5;
        for (let i = 0; i < wallDoors.length; i++) {
          const dr = wallDoors[i];
          const d0 = Math.max(-span * 0.5 + 0.35, dr.offset - dr.width * 0.5);
          const d1 = Math.min(span * 0.5 - 0.35, dr.offset + dr.width * 0.5);
          if (d0 > cursor) emitSeg(cursor, d0, yBase, yBase + h);
          const doorTop = Math.min(yBase + h - 0.6, floorY + dr.height);
          // Solid wall header above doorway
          emitSeg(d0, d1, doorTop, yBase + h);
          // Foundation sill below elevated warehouse dock doors (0.14 -> floorY)
          if (floorY > yBase + 0.15) {
            emitSeg(d0, d1, yBase, floorY - 0.02);
          }
          // Steel door lintel + slid-aside corrugated steel bay door leaf flanking the opening
          const dm = (d0 + d1) * 0.5;
          const lintelX = isNS ? px + dm : px + (face === 'E' ? halfW - thick * 0.5 : -halfW + thick * 0.5);
          const lintelZ = isNS ? pz + (face === 'S' ? halfD - thick * 0.5 : -halfD + thick * 0.5) : pz + dm;
          addBox(
            isNS ? dr.width + 0.5 : thick + 0.14,
            0.34,
            isNS ? thick + 0.14 : dr.width + 0.5,
            lintelX,
            doorTop + 0.12,
            lintelZ,
            structSteelMat,
            6
          );
          // Slid-open steel door panel mounted proud on the outside wall next to the doorway
          const panelOff = d1 + dr.width * 0.45;
          if (panelOff + dr.width * 0.42 < span * 0.5) {
            const pOut = face === 'E' || face === 'S' ? 0.36 : -0.36;
            const pwx = isNS ? px + panelOff : px + (face === 'E' ? halfW : -halfW) + pOut * 0.5;
            const pwz = isNS ? pz + (face === 'S' ? halfD : -halfD) + pOut * 0.5 : pz + panelOff;
            addBox(
              isNS ? dr.width * 0.85 : 0.16,
              dr.height - 0.15,
              isNS ? 0.16 : dr.width * 0.85,
              pwx,
              floorY + (dr.height - 0.15) * 0.5,
              pwz,
              corrugatedRustMat,
              4
            );
          }
          cursor = Math.max(cursor, d1);
        }
        if (cursor < span * 0.5) emitSeg(cursor, span * 0.5, yBase, yBase + h);
      };

      buildPiercedWall('N');
      buildPiercedWall('S');
      buildPiercedWall('E');
      buildPiercedWall('W');

      // Solid roof slab with watertight shadow caster + rain shelter + sky obstacle
      const roofY = yBase + h;
      addBox(w + 0.6, 0.48, d + 0.6, px, roofY + 0.24, pz, mats.tarPaperRoof, 12);
      pushStaticBoxCaster(staticCasters, cx, cz, 0, px, roofY + 0.24, pz, w + 0.4, 0.55, d + 0.4);
      skyObstacles.push(localBoxToWorldAABB(cx, cz, 0, px, pz, halfW + 0.4, halfD + 0.4, roofY + 0.6, yBase));
      pushRainShelterBox(rainShelters, cx, cz, 0, px, pz, halfW, halfD, yBase, roofY + 0.4);

      // Exposed interior steel roof trusses spanning across the ceiling
      const trussCount = opts?.trussCount ?? Math.max(2, Math.floor(Math.max(w, d) / 9.5));
      const spanAlongX = w <= d;
      for (let ti = 0; ti < trussCount; ti++) {
        const frac = (ti + 1) / (trussCount + 1) - 0.5;
        if (spanAlongX) {
          const tz = pz + frac * (d - 2.0);
          addBox(w - 1.2, 0.42, 0.34, px, roofY - 0.7, tz, structSteelMat, 8);
          addBox(w - 1.2, 0.24, 0.22, px, roofY - 1.65, tz, structSteelMat, 8);
        } else {
          const tx = px + frac * (w - 2.0);
          addBox(0.34, 0.42, d - 1.2, tx, roofY - 0.7, pz, structSteelMat, 8);
          addBox(0.22, 0.24, d - 1.2, tx, roofY - 1.65, pz, structSteelMat, 8);
        }
      }
    };

    const addInteriorPendantLamp = (px: number, py: number, pz: number, intensity = 0.35, range = 17) => {
      addBox(0.06, 1.4, 0.06, px, py + 0.85, pz, structSteelMat, 2);
      addCyl(0.14, 0.44, 0.24, 8, px, py + 0.14, pz, blastSteelMat);
      addCyl(0.11, 0.11, 0.11, 6, px, py, pz, dimBulbMat);
      pushLightAnchor(lightAnchors, cx, cz, 0, px, py - 0.15, pz, 0xdfb272, intensity, range, 1.95, px * 0.3 + pz * 0.2, false);
    };

    /** Walkable interior steel/timber mezzanine gallery + steel access stairs inside factories & warehouses. */
    const addInteriorMezzanine = (
      px: number,
      pz: number,
      w: number,
      d: number,
      baseY: number,
      mezY: number,
      stairAxis: 'x' | 'z',
      stairDir: 1 | -1,
      openSide: 'N' | 'S' | 'E' | 'W' = stairAxis === 'z' ? 'W' : 'S'
    ) => {
      addBox(w, 0.24, d, px, mezY - 0.12, pz, mats.weatheredWood, 8);
      floors.push({ minX: px - w * 0.5, maxX: px + w * 0.5, minZ: pz - d * 0.5, maxZ: pz + d * 0.5, y: mezY });
      // Support steel columns at corners
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          addSolidBox(0.32, mezY - baseY, 0.32, px + sx * (w * 0.5 - 0.25), baseY, pz + sz * (d * 0.5 - 0.25), structSteelMat, {
            refU: 4,
            castShadow: false,
          });
        }
      }
      // Detailed yellow safety guardrail (top bar, mid bar & vertical stanchions) along open interior edges!
      const railH = 1.02;
      const addMezRail = (rx0: number, ry0: number, rz0: number, rx1: number, ry1: number, rz1: number) => {
        const dx = rx1 - rx0;
        const dy = ry1 - ry0;
        const dz = rz1 - rz0;
        const horiz = Math.hypot(dx, dz);
        const len = Math.hypot(horiz, dy);
        if (len < 0.25) return;
        const mx = (rx0 + rx1) * 0.5;
        const my = (ry0 + ry1) * 0.5;
        const mz = (rz0 + rz1) * 0.5;
        const isAlongX = Math.abs(dx) >= Math.abs(dz);
        const pitch = Math.atan2(dy, horiz);
        const rx = isAlongX ? 0 : (dz >= 0 ? -pitch : pitch);
        const rz = isAlongX ? (dx >= 0 ? pitch : -pitch) : 0;
        addBox(isAlongX ? len : 0.07, 0.07, isAlongX ? 0.07 : len, mx, my + railH, mz, mats.subwaySafetyYellow, 4, rx, 0, rz);
        addBox(isAlongX ? len : 0.05, 0.05, isAlongX ? 0.05 : len, mx, my + railH * 0.52, mz, structSteelMat, 4, rx, 0, rz);
        const posts = Math.max(2, Math.ceil(horiz / 1.8));
        for (let i = 0; i <= posts; i++) {
          const t = i / posts;
          addBox(0.06, railH, 0.06, rx0 + dx * t, ry0 + dy * t + railH * 0.5, rz0 + dz * t, structSteelMat, 2);
        }
      };

      if (stairAxis === 'z') {
        const railX = openSide === 'W' ? px - w * 0.5 + 0.1 : px + w * 0.5 - 0.1;
        addMezRail(railX, mezY, pz - d * 0.5 + 0.1, railX, mezY, pz + d * 0.5 - 0.1);
        // Rail along the stair-entry edge stops short of the 2.2m stair opening on the +X side
        const endZ = stairDir === 1 ? pz - d * 0.5 + 0.1 : pz + d * 0.5 - 0.1;
        const railSpanW = Math.max(1.0, w - 2.3);
        addMezRail(px - w * 0.5 + 0.1, mezY, endZ, px - w * 0.5 + railSpanW, mezY, endZ);
        // Steel stairs running along Z at east edge of mezzanine + twin stair handrails
        const stRun = 5.0;
        const stX = px + w * 0.5 - 1.1;
        const stZ0 = stairDir === 1 ? pz - d * 0.5 - stRun : pz + d * 0.5;
        const stZ1 = stZ0 + stRun;
        const stZm = (stZ0 + stZ1) * 0.5;
        const pitch = Math.atan2(mezY - baseY, stRun) * (stairDir === 1 ? -1 : 1);
        addBox(1.8, 0.2, Math.hypot(stRun, mezY - baseY), stX, (baseY + mezY) * 0.5, stZm, structSteelMat, 6, pitch, 0, 0);
        const yAtZ0 = stairDir === 1 ? baseY : mezY;
        const yAtZ1 = stairDir === 1 ? mezY : baseY;
        addMezRail(stX - 0.85, yAtZ0, stZ0, stX - 0.85, yAtZ1, stZ1);
        addMezRail(stX + 0.85, yAtZ0, stZ0, stX + 0.85, yAtZ1, stZ1);
        stairs.push({ minX: stX - 0.9, maxX: stX + 0.9, minZ: stZ0, maxZ: stZ1, axis: 'z', dir: stairDir, yLow: baseY, yHigh: mezY });
      } else {
        const railZ = openSide === 'N' ? pz - d * 0.5 + 0.1 : pz + d * 0.5 - 0.1;
        addMezRail(px - w * 0.5 + 0.1, mezY, railZ, px + w * 0.5 - 0.1, mezY, railZ);
        const stRun = 5.2;
        const stZ = openSide === 'N' ? pz - d * 0.5 + 1.1 : pz + d * 0.5 - 1.1;
        const stX0 = stairDir === 1 ? px - w * 0.5 - stRun : px + w * 0.5;
        const stX1 = stX0 + stRun;
        const stXm = (stX0 + stX1) * 0.5;
        const pitch = Math.atan2(mezY - baseY, stRun) * (stairDir === 1 ? 1 : -1);
        addBox(Math.hypot(stRun, mezY - baseY), 0.2, 1.8, stXm, (baseY + mezY) * 0.5, stZ, structSteelMat, 6, 0, 0, pitch);
        const yAtX0 = stairDir === 1 ? baseY : mezY;
        const yAtX1 = stairDir === 1 ? mezY : baseY;
        addMezRail(stX0, yAtX0, stZ - 0.85, stX1, yAtX1, stZ - 0.85);
        addMezRail(stX0, yAtX0, stZ + 0.85, stX1, yAtX1, stZ + 0.85);
        stairs.push({ minX: stX0, maxX: stX1, minZ: stZ - 0.9, maxZ: stZ + 0.9, axis: 'x', dir: stairDir, yLow: baseY, yHigh: mezY });
      }
      // Foreman's wooden shipping desk & ledger cabinet up on the mezzanine (away from stair landing)
      addBox(2.2, 0.88, 1.05, px - w * 0.18, mezY + 0.44, pz, mats.weatheredWood, 4);
      addBox(0.95, 1.4, 0.72, px - w * 0.18 - 1.7, mezY + 0.7, pz, toolRedMat, 4);
    };

    /** Heavy multi-tier warehouse industrial timber/steel racking loaded with shipping crates & oil drums. */
    const addWarehouseShelfRack = (px: number, pz: number, len: number, alongZ: boolean, baseY: number) => {
      const w = alongZ ? 2.1 : len;
      const d = alongZ ? len : 2.1;
      const rackH = 4.6;
      // Steel vertical uprights & 3 shelf decks
      const bays = Math.max(2, Math.floor(len / 3.4));
      for (let i = 0; i <= bays; i++) {
        const off = -len * 0.5 + (i / bays) * len;
        for (const sgn of [-0.95, 0.95]) {
          const ux = alongZ ? px + sgn : px + off;
          const uz = alongZ ? pz + off : pz + sgn;
          addBox(0.14, rackH, 0.14, ux, baseY + rackH * 0.5, uz, structSteelMat, 4);
        }
      }
      for (const shY of [1.55, 3.1, 4.5]) {
        addBox(w, 0.14, d, px, baseY + shY, pz, mats.weatheredWood, 6);
      }
      // Crates & oil drums stocked across all 3 shelf tiers
      for (let i = 0; i < bays; i++) {
        const off = -len * 0.5 + ((i + 0.5) / bays) * len;
        const bxPos = alongZ ? px : px + off;
        const bzPos = alongZ ? pz + off : pz;
        addBox(1.5, 1.25, 1.5, bxPos, baseY + 0.625, bzPos, i % 2 === 0 ? mats.crateWood : mats.weatheredWood, 4);
        addBox(1.4, 1.18, 1.4, bxPos, baseY + 1.62 + 0.59, bzPos, i % 3 === 0 ? corrugatedRustMat : mats.crateWood, 4);
        if (i % 2 === 0) {
          addCyl(0.36, 0.36, 0.98, 8, bxPos - 0.35, baseY + 3.18 + 0.49, bzPos, toolRedMat);
          addCyl(0.36, 0.36, 0.98, 8, bxPos + 0.35, baseY + 3.18 + 0.49, bzPos, blastSteelMat);
        } else {
          addBox(1.35, 1.05, 1.35, bxPos, baseY + 3.18 + 0.525, bzPos, mats.crateWood, 4);
        }
      }
      colliders.push(localBoxToWorldAABB(cx, cz, 0, px, pz, w * 0.5, d * 0.5, baseY + rackH, baseY));
    };

    const addSmokestack = (px: number, pz: number, rBot: number, rTop: number, h: number, brick: boolean) => {
      // Heavy concrete/brick octagonal-feeling plinth
      const baseH = 3.2;
      addSolidBox(rBot * 2.4, baseH, rBot * 2.4, px, 0.14, pz, brick ? mats.darkBrick : industrialConcreteMat, {
        refU: 8,
        addSky: true,
      });
      const shaftH = h - baseH;
      const shaftCy = 0.14 + baseH + shaftH * 0.5;
      addCyl(rTop, rBot, shaftH, 10, px, shaftCy, pz, brick ? mats.darkBrick : blastSteelMat);
      // Reinforcing iron bands & flared rim crown
      for (let f = 0.22; f <= 0.88; f += 0.22) {
        const rr = THREE.MathUtils.lerp(rBot, rTop, f) + 0.08;
        addCyl(rr, rr, 0.32, 10, px, 0.14 + baseH + shaftH * f, pz, structSteelMat);
      }
      addCyl(rTop + 0.28, rTop + 0.06, 0.85, 10, px, 0.14 + h - 0.35, pz, mats.sootConcrete);
      // Watertight tapered prism shadow caster
      pushStaticPrismCaster(staticCasters, unitTaperStackOccluder, cx, cz, 0, px, shaftCy, pz, rBot, shaftH, rBot);
      skyObstacles.push(localBoxToWorldAABB(cx, cz, 0, px, pz, rBot * 1.15, rBot * 1.15, 0.14 + h, 0.14));
      colliders.push(localBoxToWorldAABB(cx, cz, 0, px, pz, rBot * 1.1, rBot * 1.1, 0.14 + h, 0.14));
    };

    const addWaterTank = (px: number, yRoof: number, pz: number) => {
      addCyl(1.45, 1.75, 1.8, 4, px, yRoof + 0.9, pz, structSteelMat);
      addCyl(2.05, 2.05, 3.6, 10, px, yRoof + 3.6, pz, mats.weatheredWood);
      addCyl(0.08, 2.25, 1.45, 10, px, yRoof + 6.1, pz, mats.verdigrisCopper);
      pushStaticPrismCaster(staticCasters, unitWaterTankLegOccluder, cx, cz, 0, px, yRoof + 0.9, pz);
      pushStaticPrismCaster(staticCasters, unitWaterTankOccluder, cx, cz, 0, px, yRoof + 3.6, pz);
      pushStaticPrismCaster(staticCasters, unitWaterTankConeOccluder, cx, cz, 0, px, yRoof + 6.1, pz);
      skyObstacles.push(localBoxToWorldAABB(cx, cz, 0, px, pz, 2.3, 2.3, yRoof + 7.0, yRoof));
    };

    const addBulkMound = (
      px: number,
      pz: number,
      w: number,
      h: number,
      d: number,
      mat: THREE.Material,
      rotY = 0
    ) => {
      const m = new THREE.Mesh(unitTriPrismGeo, mat);
      m.position.set(px, 0.14 + h * 0.5, pz);
      m.rotation.y = rotY;
      m.scale.set(w, h, d);
      m.receiveShadow = true;
      bakeGroup.add(m);
      pushStaticPrismCaster(
        staticCasters,
        unitMoundPrismOccluder,
        cx,
        cz,
        0,
        px,
        0.14 + h * 0.5,
        pz,
        w,
        h,
        d,
        rotY
      );
      const halfX = Math.abs(Math.cos(rotY)) * (w * 0.45) + Math.abs(Math.sin(rotY)) * (d * 0.45);
      const halfZ = Math.abs(Math.sin(rotY)) * (w * 0.45) + Math.abs(Math.cos(rotY)) * (d * 0.45);
      colliders.push(localBoxToWorldAABB(cx, cz, 0, px, pz, halfX, halfZ, 0.14 + h, 0.14));
    };

    const addOverheadGantry = (
      px: number,
      pz: number,
      spanW: number,
      runD: number,
      h: number,
      bridgeZOffset: number
    ) => {
      // 4 legs + 2 longitudinal runway beams + travelling bridge + hoist trolley
      const halfW = spanW * 0.5;
      const halfD = runD * 0.5;
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          addSolidBox(0.65, h, 0.65, px + sx * halfW, 0.14, pz + sz * halfD, structSteelMat, { refU: 4 });
        }
        // Longitudinal runway girder
        addBox(0.72, 0.95, runD + 1.0, px + sx * halfW, 0.14 + h - 0.35, pz, structSteelMat, 8);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, px + sx * halfW, 0.14 + h - 0.35, pz, 0.72, 0.95, runD + 1.0);
      }
      // Travelling yellow-and-steel bridge crane girder + operator cab
      const bzLocal = pz + bridgeZOffset;
      addBox(spanW + 1.2, 1.15, 1.35, px, 0.14 + h + 0.55, bzLocal, mats.subwaySafetyYellow, 8);
      pushStaticBoxCaster(staticCasters, cx, cz, 0, px, 0.14 + h + 0.55, bzLocal, spanW + 1.2, 1.15, 1.35);
      addBox(1.8, 1.9, 1.5, px - halfW + 2.2, 0.14 + h - 0.85, bzLocal, corrugatedRustMat, 6);
      pushStaticBoxCaster(staticCasters, cx, cz, 0, px - halfW + 2.2, 0.14 + h - 0.85, bzLocal, 1.8, 1.9, 1.5);
      skyObstacles.push(localBoxToWorldAABB(cx, cz, 0, px, pz, halfW + 0.8, halfD + 0.8, 0.14 + h + 1.4, 0.14 + h - 1.2));
    };

    const addCrateStack = (px: number, pz: number, cols: number, rows: number, tiers: number, baseY = 0.14) => {
      const cw = 2.1;
      const ch = 1.65;
      const cd = 2.1;
      const gap = 0.22;
      const totalW = cols * cw + (cols - 1) * gap;
      const totalD = rows * cd + (rows - 1) * gap;
      for (let t = 0; t < tiers; t++) {
        const subCols = Math.max(1, cols - (t >= 2 ? 1 : 0));
        for (let ci = 0; ci < subCols; ci++) {
          for (let ri = 0; ri < rows; ri++) {
            const lx = px - totalW * 0.5 + cw * 0.5 + ci * (cw + gap) + (t % 2) * 0.18;
            const lz = pz - totalD * 0.5 + cd * 0.5 + ri * (cd + gap);
            const ly = baseY + t * ch + ch * 0.5;
            addBox(cw, ch, cd, lx, ly, lz, (ci + ri + t) % 3 === 0 ? mats.weatheredWood : mats.crateWood, 4);
          }
        }
      }
      const stackH = tiers * ch;
      pushStaticBoxCaster(staticCasters, cx, cz, 0, px, baseY + stackH * 0.5, pz, totalW, stackH, totalD);
      colliders.push(localBoxToWorldAABB(cx, cz, 0, px, pz, totalW * 0.5, totalD * 0.5, baseY + stackH, baseY));
    };

    const addSteelCoilAndBeamStack = (px: number, pz: number, mat: THREE.Material) => {
      // Steel I-beam stack
      for (let tier = 0; tier < 3; tier++) {
        for (let b = -1; b <= 1; b++) {
          addBox(6.8, 0.34, 0.42, px, 0.14 + 0.17 + tier * 0.44, pz - 1.4 + b * 0.65, mat, 6);
        }
      }
      pushStaticBoxCaster(staticCasters, cx, cz, 0, px, 0.14 + 0.68, pz - 1.4, 6.8, 1.35, 1.9);
      colliders.push(localBoxToWorldAABB(cx, cz, 0, px, pz - 1.4, 3.45, 1.0, 1.6, 0.14));
      // Rolled steel coils beside beams
      for (let ci = -1; ci <= 1; ci++) {
        addCyl(0.92, 0.92, 1.5, 10, px + ci * 2.1, 0.14 + 0.92, pz + 1.4, blastSteelMat, Math.PI * 0.5, 0, 0);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, px + ci * 2.1, 0.14 + 0.92, pz + 1.4, 1.84, 1.84, 1.5);
      }
      colliders.push(localBoxToWorldAABB(cx, cz, 0, px, pz + 1.4, 3.1, 0.85, 2.0, 0.14));
    };

    const addStaticVintageCar = (px: number, pz: number, rotY: number, variantIdx: number, baseY = 0.14) => {
      const parts = cachedCarTemplates[Math.abs(variantIdx) % cachedCarTemplates.length];
      for (let i = 0; i < parts.length; i++) {
        const m = new THREE.Mesh(parts[i].geo, parts[i].mat);
        m.position.set(px, baseY, pz);
        m.rotation.y = rotY;
        m.receiveShadow = true;
        carGroup.add(m);
      }
      const isEW = Math.abs(Math.sin(rotY)) > 0.7;
      const w = isEW ? 4.5 : 1.95;
      const d = isEW ? 1.95 : 4.5;
      pushStaticBoxCaster(staticCasters, cx, cz, 0, px, baseY + 0.92, pz, w * 0.92, 1.55, d * 0.92);
      colliders.push(localBoxToWorldAABB(cx, cz, 0, px, pz, w * 0.5, d * 0.5, baseY + 1.85, baseY));
    };

    const addYardLightPole = (px: number, pz: number, h = 11.5) => {
      if (hasSubwayExclusion && px > 2.5 && pz < -5.0) return;
      addCyl(0.14, 0.24, h, 6, px, 0.14 + h * 0.5, pz, structSteelMat);
      addBox(2.2, 0.28, 0.4, px, 0.14 + h, pz, structSteelMat, 4);
      addBox(0.55, 0.28, 0.35, px - 0.7, 0.14 + h - 0.16, pz, dimBulbMat, 2);
      addBox(0.55, 0.28, 0.35, px + 0.7, 0.14 + h - 0.16, pz, dimBulbMat, 2);
      pushStaticPrismCaster(staticCasters, unitCyl8Occluder, cx, cz, 0, px, 0.14 + h * 0.5, pz, 0.2, h, 0.2);
      colliders.push(localBoxToWorldAABB(cx, cz, 0, px, pz, 0.32, 0.32, 0.14 + h, 0.14));
      pushLightAnchor(
        lightAnchors,
        cx,
        cz,
        0,
        px,
        0.14 + h - 0.4,
        pz,
        0xd9a868,
        0.42,
        22,
        1.85,
        (bx * 7 + bz * 13) * 0.37,
        false
      );
    };

    /** Overhead twin insulated steel steam / blast-gas pipe rack on steel H-frame trestles. */
    const addPipeRack = (x0: number, z0: number, x1: number, z1: number, yPipe: number) => {
      const dx = x1 - x0;
      const dz = z1 - z0;
      const len = Math.hypot(dx, dz);
      if (len < 2.0) return;
      const isEW = Math.abs(dx) >= Math.abs(dz);
      const mx = (x0 + x1) * 0.5;
      const mz = (z0 + z1) * 0.5;
      // Twin main horizontal pipes + walkway channel girder
      for (const off of [-0.52, 0.52]) {
        const px = isEW ? mx : mx + off;
        const pz = isEW ? mz + off : mz;
        addCyl(0.32, 0.32, len, 8, px, yPipe + 0.36, pz, off < 0 ? corrugatedRustMat : structSteelMat, isEW ? 0 : Math.PI * 0.5, 0, isEW ? Math.PI * 0.5 : 0);
      }
      addBox(isEW ? len : 1.7, 0.28, isEW ? 1.7 : len, mx, yPipe, mz, structSteelMat, 8);
      pushStaticBoxCaster(staticCasters, cx, cz, 0, mx, yPipe + 0.25, mz, isEW ? len : 1.7, 0.95, isEW ? 1.7 : len);
      // H-frame steel support bents every ~8m
      const bents = Math.max(2, Math.round(len / 8.5));
      for (let bi = 0; bi <= bents; bi++) {
        const t = bi / bents;
        const bxP = x0 + dx * t;
        const bzP = z0 + dz * t;
        const legH = yPipe - 0.14;
        for (const sgn of [-0.72, 0.72]) {
          const lx = isEW ? bxP : bxP + sgn;
          const lz = isEW ? bzP + sgn : bzP;
          addSolidBox(0.26, legH, 0.26, lx, 0.14, lz, structSteelMat, { refU: 4 });
        }
        addBox(isEW ? 0.24 : 1.65, 0.24, isEW ? 1.65 : 0.24, bxP, yPipe * 0.58, bzP, structSteelMat, 4);
      }
    };

    /** Outdoor high-voltage oil-cooled transformer substation bank with porcelain bushings & yellow safety bollards. */
    const addTransformerBank = (px: number, pz: number) => {
      addSolidBox(7.8, 0.34, 4.4, px, 0.14, pz, industrialConcreteMat, { refU: 6 });
      for (let ti = -1; ti <= 1; ti++) {
        const tx = px + ti * 2.3;
        addSolidBox(1.55, 2.5, 1.85, tx, 0.48, pz, blastSteelMat, { refU: 4 });
        // Cooling radiator fins & twin ceramic porcelain insulator bushings on top
        addBox(1.75, 1.8, 0.25, tx, 1.68, pz + 0.95, structSteelMat, 4);
        for (const bOff of [-0.4, 0.4]) {
          addCyl(0.11, 0.16, 0.95, 6, tx + bOff, 3.45, pz, tankWhiteMat);
        }
      }
      // Overhead steel busbar frame & corner safety bollards
      addBox(7.0, 0.14, 0.14, px, 4.05, pz, structSteelMat, 6);
      for (const sx of [-3.6, 3.6]) {
        for (const sz of [-1.95, 1.95]) {
          addCyl(0.11, 0.11, 1.05, 6, px + sx, 0.66, pz + sz, mats.subwaySafetyYellow);
        }
      }
    };

    /** Wall-mounted 1930s sheet-metal cyclone dust / paint-fume collector with conical hopper & vent stack. */
    const addCycloneCollector = (px: number, py: number, pz: number, outX: number) => {
      addCyl(1.15, 1.15, 2.6, 10, px, py + 2.8, pz, corrugatedSteelMat);
      addCyl(0.28, 1.15, 2.2, 10, px, py + 0.4, pz, corrugatedRustMat);
      addCyl(0.45, 0.45, 3.2, 8, px, py + 5.6, pz, blastSteelMat);
      // Horizontal duct connecting back into factory wall
      addBox(1.4, 0.72, 0.72, px - outX * 0.95, py + 3.4, pz, corrugatedSteelMat, 4);
      pushStaticPrismCaster(staticCasters, unitCyl8Occluder, cx, cz, 0, px, py + 2.4, pz, 1.15, 5.0, 1.15);
      colliders.push(localBoxToWorldAABB(cx, cz, 0, px, pz, 1.25, 1.25, py + 4.4, 0.14));
    };

    /** Row of rotary turbine / mushroom exhaust ventilators along an industrial roofline. */
    const addRoofVentRow = (px: number, yRoof: number, pz: number, count: number, spacing: number, alongZ: boolean) => {
      for (let i = 0; i < count; i++) {
        const off = (i - (count - 1) * 0.5) * spacing;
        const vx = alongZ ? px : px + off;
        const vz = alongZ ? pz + off : pz;
        addCyl(0.42, 0.48, 0.95, 8, vx, yRoof + 0.48, vz, corrugatedSteelMat);
        addCyl(0.18, 0.76, 0.42, 8, vx, yRoof + 1.12, vz, blastSteelMat);
      }
    };

    /** Exterior vertical steel roof-access maintenance ladder with safety cage hoops. */
    const addWallCagedLadder = (px: number, yBase: number, yTop: number, pz: number, face: 'N' | 'S' | 'E' | 'W') => {
      const h = yTop - yBase;
      if (h < 3.0) return;
      const isNS = face === 'N' || face === 'S';
      const out = face === 'E' || face === 'S' ? 1 : -1;
      for (const sgn of [-0.26, 0.26]) {
        addBox(0.06, h, 0.06, isNS ? px + sgn : px, yBase + h * 0.5, isNS ? pz : pz + sgn, structSteelMat, 2);
      }
      for (let ry = yBase + 0.45; ry < yTop - 0.2; ry += 0.55) {
        addBox(isNS ? 0.52 : 0.05, 0.05, isNS ? 0.05 : 0.52, px, ry, pz, structSteelMat, 2);
      }
      for (let cy = yBase + 2.8; cy < yTop - 0.4; cy += 1.8) {
        addBox(isNS ? 0.86 : 0.65, 0.06, isNS ? 0.65 : 0.86, isNS ? px : px + out * 0.3, cy, isNS ? pz + out * 0.3 : pz, mats.subwaySafetyYellow, 2);
      }
    };

    /** Stacked industrial concrete culvert pipes, oversized timber cable spools & banded oil drum cluster. */
    const addCableSpoolsAndCulverts = (px: number, pz: number) => {
      // 3 concrete culvert pipes (2 bottom + 1 pyramid top)
      for (const dx of [-0.85, 0.85]) {
        addCyl(0.68, 0.68, 3.6, 10, px + dx, 0.14 + 0.68, pz - 1.3, industrialConcreteMat, Math.PI * 0.5, 0, 0);
      }
      addCyl(0.68, 0.68, 3.6, 10, px, 0.14 + 1.86, pz - 1.3, industrialConcreteMat, Math.PI * 0.5, 0, 0);
      pushStaticBoxCaster(staticCasters, cx, cz, 0, px, 0.14 + 1.25, pz - 1.3, 3.0, 2.4, 3.6);
      colliders.push(localBoxToWorldAABB(cx, cz, 0, px, pz - 1.3, 1.65, 1.9, 2.6, 0.14));
      // Twin giant wooden electrical/hawser cable reels + steel drum trio
      for (const rx of [-1.4, 0.6]) {
        const rz = pz + 2.1;
        addCyl(1.05, 1.05, 0.16, 12, px + rx, 0.14 + 1.05, rz - 0.48, lumberMat, Math.PI * 0.5, 0, 0);
        addCyl(1.05, 1.05, 0.16, 12, px + rx, 0.14 + 1.05, rz + 0.48, lumberMat, Math.PI * 0.5, 0, 0);
        addCyl(0.76, 0.76, 0.86, 10, px + rx, 0.14 + 1.05, rz, blastSteelMat, Math.PI * 0.5, 0, 0);
      }
      for (let di = 0; di < 3; di++) {
        addCyl(0.36, 0.36, 0.96, 8, px + 2.2 + (di === 2 ? 0.45 : 0), 0.14 + 0.48, pz + 1.4 + (di % 2) * 0.85, di % 2 === 0 ? toolRedMat : blastSteelMat);
      }
      pushStaticBoxCaster(staticCasters, cx, cz, 0, px - 0.4, 0.14 + 1.05, pz + 2.1, 3.9, 2.1, 1.3);
      colliders.push(localBoxToWorldAABB(cx, cz, 0, px + 0.2, pz + 2.1, 2.7, 1.15, 2.2, 0.14));
    };

    /** Subtle industrial yellow floor safety aisle striping + wall-mounted red fire-extinguisher / gauge box. */
    const addFloorAisleStripes = (px: number, pz: number, len: number, aisleW: number, alongZ: boolean, floorY: number) => {
      const y = floorY + 0.018;
      for (const sgn of [-0.5, 0.5]) {
        const sx = alongZ ? px + sgn * aisleW : px;
        const sz = alongZ ? pz : pz + sgn * aisleW;
        addBox(alongZ ? 0.14 : len, 0.02, alongZ ? len : 0.14, sx, y, sz, mats.subwaySafetyYellow, 8);
      }
    };

    /** Overhead warehouse sack-hoist I-beam jib protruding above a loading bay doorway. */
    const addDockHoistJib = (px: number, py: number, pz: number, dirX: number, dirZ: number) => {
      const len = 2.6;
      const mx = px + dirX * (len * 0.5);
      const mz = pz + dirZ * (len * 0.5);
      const isEW = Math.abs(dirX) >= Math.abs(dirZ);
      addBox(isEW ? len : 0.22, 0.26, isEW ? 0.22 : len, mx, py, mz, mats.subwaySafetyYellow, 4);
      addBox(0.32, 0.36, 0.32, px + dirX * (len - 0.35), py - 0.26, pz + dirZ * (len - 0.35), blastSteelMat, 2);
      addBox(0.05, 1.25, 0.05, px + dirX * (len - 0.35), py - 1.05, pz + dirZ * (len - 0.35), structSteelMat, 2);
    };

    let blockName = 'Metropolis Industrial District';

    // =========================================================================
    // 1. STEEL FOUNDRY & BLAST FURNACE WORKS (bx ∈ [-33, -29], bz ∈ [-7, -4])
    // =========================================================================
    if (role === 'foundry') {
      if (isRailSpine) {
        // bx = -29: Ore Tipple, Coke Ovens & Elevated Rail High-Line Loading Spine
        // Leaves clean viaduct corridor x ∈ [-11.5, +0.5] (viaduct rail centerline at local x = -5.5)
        blockName = row <= 1 ? 'Metropolis Steel · Coal Shunt Ramp & Coke Battery' : 'Metropolis Steel · Ore Tipple Spine';

        // West side: Brick Coke Oven Battery & Quench Tower (x ∈ [-26.5, -13.5])
        addSolidBox(12.2, 7.6, 38.0, -20.0, 0.14, 1.0, mats.darkBrick, { refU: 12, addSky: true });
        // Oven door arches with subtle glowing coke-oven slits
        for (let oz = -14.0; oz <= 16.0; oz += 4.2) {
          addBox(0.28, 2.6, 1.2, -13.85, 0.14 + 2.2, oz, blastSteelMat, 4);
          if (Math.abs(oz + row * 3) % 8 < 4) {
            addBox(0.14, 1.8, 0.42, -13.72, 0.14 + 2.2, oz, furnaceGlowMat, 2);
          }
        }
        // Coal charging larry gallery on top of coke battery
        addSolidBox(8.6, 3.2, 34.0, -20.0, 7.74, 1.0, corrugatedSteelMat, { refU: 10, addSky: true });
        // Quench tower at north end of coke battery
        addSolidBox(9.2, 18.5, 9.2, -20.0, 0.14, -22.5, mats.weatheredWood, { refU: 10, addSky: true });
        addBox(6.8, 4.5, 6.8, -20.0, 20.89, -22.5, corrugatedRustMat, 8);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, -20.0, 20.89, -22.5, 6.8, 4.5, 6.8);

        // East side: Towering Cylindrical Reinforced-Concrete Ore & Coal Silos (x ∈ [+6, +26])
        for (let si = 0; si < 3; si++) {
          const sz = -17.0 + si * 17.0;
          for (const sx of [10.5, 21.5]) {
            const siloH = 21.5;
            addCyl(4.4, 4.4, siloH, 12, sx, 0.14 + siloH * 0.5, sz, industrialConcreteMat);
            addCyl(4.65, 4.65, 0.8, 12, sx, 0.14 + siloH + 0.4, sz, mats.sootConcrete);
            pushStaticPrismCaster(staticCasters, unitCyl10Occluder, cx, cz, 0, sx, 0.14 + siloH * 0.5, sz, 4.4, siloH, 4.4);
            colliders.push(localBoxToWorldAABB(cx, cz, 0, sx, sz, 4.4, 4.4, 0.14 + siloH, 0.14));
            skyObstacles.push(localBoxToWorldAABB(cx, cz, 0, sx, sz, 4.6, 4.6, 0.14 + siloH + 1.0, 0.14));
          }
        }
        // Penthouse conveyor headhouse spanning across silo tops
        addSolidBox(17.5, 3.8, 44.0, 16.0, 22.14, 0.0, corrugatedSteelMat, { refU: 10, addSky: true });
        // Overhead enclosed conveyor bridge & hopper bin (on elevated blocks row >= 2, cleanly clear of ramp!)
        if (row >= 2) {
          addBox(23.5, 3.2, 4.4, 3.5, 17.6, -4.0, corrugatedSteelMat, 8);
          pushStaticBoxCaster(staticCasters, cx, cz, 0, 3.5, 17.6, -4.0, 23.5, 3.2, 4.4);
          skyObstacles.push(localBoxToWorldAABB(cx, cz, 0, 3.5, -4.0, 11.75, 2.2, 19.2, 16.0));
          addBox(7.2, 4.2, 14.0, -5.5, 18.0, -4.0, blastSteelMat, 8);
          pushStaticBoxCaster(staticCasters, cx, cz, 0, -5.5, 18.0, -4.0, 7.2, 4.2, 14.0);
          for (const sx of [-10.0, -1.0]) {
            for (const sz of [-10.0, 2.0]) {
              addSolidBox(0.85, 16.0, 0.85, sx, 0.14, sz, structSteelMat, { refU: 4 });
            }
          }
        }

        // Overhead twin steam/blast-gas pipe rack running cleanly along the silo corridor + quench tower ladder + drum pallet
        addPipeRack(3.2, -19.0, 3.2, 19.0, 6.2);
        addWallCagedLadder(-15.22, 0.14, 18.6, -22.5, 'E');
        for (let di = 0; di < 4; di++) {
          addCyl(0.36, 0.36, 0.96, 8, 22.8 + (di % 2) * 0.9, 0.14 + 0.48, 23.2 + Math.floor(di / 2) * 0.9, di % 2 === 0 ? toolRedMat : blastSteelMat);
        }

        // Dim foundry hearth glow & yard light
        pushLightAnchor(lightAnchors, cx, cz, 0, -12.5, 3.2, 0.0, 0xd9561a, 0.52, 20, 1.9, bx + bz, false);
        addYardLightPole(2.5, 23.0, 10.5);
      } else if (col >= 1 && col <= 2 && row <= 1) {
        // Blast Furnace & Cowper Hot-Blast Stove Complex (4 monumental blocks!)
        const furnaceNum = row * 2 + (col - 1) + 1;
        blockName = `Metropolis Steel · Blast Furnace No. ${furnaceNum}`;

        // Main Blast Furnace Tower centered in SW/W quadrant (always clear of NE subway plaza!)
        const fx = -9.0;
        const fz = 6.5;
        const fH = 35.0 + (furnaceNum % 2) * 5.0;
        // Concrete hearth base & glowing tuyere ring
        addSolidBox(13.5, 5.2, 13.5, fx, 0.14, fz, industrialConcreteMat, { refU: 10, addSky: true });
        addCyl(5.6, 6.2, 6.0, 12, fx, 0.14 + 5.2 + 3.0, fz, blastSteelMat);
        // Glowing molten-iron hearth slits around base
        for (const sgn of [-1, 1]) {
          addBox(4.2, 2.4, 0.35, fx, 0.14 + 2.4, fz + sgn * 6.82, furnaceGlowMat, 4);
          addBox(0.35, 2.4, 4.2, fx + sgn * 6.82, 0.14 + 2.4, fz, furnaceGlowMat, 4);
        }
        // Main tapered riveted furnace stack
        const stackH = fH - 11.2;
        addCyl(3.8, 5.5, stackH, 12, fx, 0.14 + 11.2 + stackH * 0.5, fz, blastSteelMat);
        // Bleeder pipe & charging top gantry platform
        addBox(10.5, 1.1, 10.5, fx, 0.14 + fH + 0.5, fz, structSteelMat, 8);
        addBox(6.4, 6.2, 6.4, fx, 0.14 + fH + 4.1, fz, structSteelMat, 8);
        addCyl(1.1, 1.3, 7.5, 8, fx, 0.14 + fH + 10.8, fz, blastSteelMat);
        pushStaticPrismCaster(staticCasters, unitTaperStackOccluder, cx, cz, 0, fx, 0.14 + 5.2 + (fH - 5.2) * 0.5, fz, 5.8, fH - 5.2, 5.8);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, fx, 0.14 + fH + 4.1, fz, 6.4, 6.2, 6.4);
        skyObstacles.push(localBoxToWorldAABB(cx, cz, 0, fx, fz, 6.6, 6.6, 0.14 + fH + 14.5, 0.14));
        colliders.push(localBoxToWorldAABB(cx, cz, 0, fx, fz, 6.8, 6.8, 0.14 + fH, 0.14));

        // 3 Cowper Hot-Blast Stoves standing in a row south/east of the furnace
        for (let si = 0; si < 3; si++) {
          const sx = 6.5 + si * 7.8;
          const sz = 13.5;
          const sh = 24.5;
          addCyl(2.9, 2.9, sh, 10, sx, 0.14 + sh * 0.5, sz, corrugatedRustMat);
          // Domed top cap
          addCyl(0.8, 2.9, 2.2, 10, sx, 0.14 + sh + 1.1, sz, blastSteelMat);
          pushStaticPrismCaster(staticCasters, unitCyl10Occluder, cx, cz, 0, sx, 0.14 + sh * 0.5, sz, 2.9, sh + 1.5, 2.9);
          colliders.push(localBoxToWorldAABB(cx, cz, 0, sx, sz, 3.0, 3.0, 0.14 + sh, 0.14));
          skyObstacles.push(localBoxToWorldAABB(cx, cz, 0, sx, sz, 3.1, 3.1, 0.14 + sh + 2.5, 0.14));
        }
        // Overhead hot-blast collector pipe linking stoves to blast furnace
        addBox(24.0, 2.1, 2.1, 5.5, 19.5, 11.5, blastSteelMat, 8);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, 5.5, 19.5, 11.5, 24.0, 2.1, 2.1);

        // Inclined Skip-Hoist Truss Bridge climbing from NW ore bunker up to blast furnace top
        addBox(3.4, 2.6, 30.0, fx - 2.0, 19.2, fz - 12.5, structSteelMat, 8, -0.78, 0, 0);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, fx - 2.0, 19.2, fz - 12.5, 3.4, 2.6, 28.0, -0.78, 0, 0);

        // Cast-House Brick Shed (NW / West, walkable interior with molten-iron runners & slag ladle!)
        addHollowIndustrialHall(18.0, 10.5, 16.0, -16.5, 0.14, -15.5, mats.darkBrick, [
          { face: 'E', offset: 0.0, width: 4.4, height: 4.0 },
          { face: 'N', offset: 0.0, width: 4.0, height: 4.0 },
        ]);
        addWindowsGrid(windowBatch, 18.0, 10.5, 16.0, 0.14, rng, false, -16.5, -15.5, (_px, py) => py < 4.9);
        addRoofVentRow(-16.5, 0.14 + 10.5 + 0.48, -15.5, 3, 4.5, false);
        // Interior refractory molten-iron runner channels, slag ladle car, aisle striping & gauge box inside cast-house
        addFloorAisleStripes(-14.5, -10.6, 10.5, 2.1, false, 0.16);
        addBox(0.32, 1.35, 1.1, -24.75, 1.65, -11.5, toolRedMat, 4);
        addBox(12.0, 0.24, 1.4, -16.5, 0.28, -14.0, mats.sootConcrete, 6);
        addBox(11.4, 0.12, 0.55, -16.5, 0.42, -14.0, furnaceGlowMat, 4);
        addCyl(1.4, 1.15, 2.2, 8, -21.0, 1.6, -18.5, blastSteelMat);
        addCyl(1.25, 1.25, 0.22, 8, -21.0, 2.75, -18.5, furnaceGlowMat);
        colliders.push(localBoxToWorldAABB(cx, cz, 0, -21.0, -18.5, 1.5, 1.5, 3.0, 0.16));
        addInteriorPendantLamp(-16.5, 6.2, -15.5, 0.36, 16);

        // West yard blast-gas pipe rack & SW pipe/spool staging
        addPipeRack(-23.0, -6.5, -23.0, 13.5, 6.2);
        addCableSpoolsAndCulverts(-19.5, 20.0);

        // Towering Brick Smokestack
        addSmokestack(20.5, 2.0, 2.4, 1.55, 48.0 + (furnaceNum % 2) * 5.0, true);

        // Molten furnace glow light + dim work lights
        pushLightAnchor(lightAnchors, cx, cz, 0, fx + 7.4, 3.4, fz, 0xd95014, 0.65, 22, 1.9, furnaceNum * 1.1, false);
        pushLightAnchor(lightAnchors, cx, cz, 0, fx, 3.4, fz - 7.6, 0xd95c1e, 0.52, 20, 1.95, furnaceNum * 1.9, false);
        addYardLightPole(-24.0, 23.0, 11.0);
      } else if (col === 0 && row <= 1) {
        // Foundry Powerhouse, Turbine Hall & Cooling Towers (walkable Turbine Hall interior!)
        blockName = row === 0 ? 'Metropolis Steel · Central Powerhouse' : 'Metropolis Steel · Turbine & Cooling Works';

        const hallW = 24.0;
        const hallD = 42.0;
        const hallH = 17.5;
        addHollowIndustrialHall(hallW, hallH, hallD, -14.0, 0.14, 2.0, mats.darkBrick, [
          { face: 'E', offset: -10.0, width: 4.8, height: 4.4 },
          { face: 'E', offset: 10.0, width: 4.8, height: 4.4 },
          { face: 'S', offset: 0.0, width: 5.2, height: 4.4 },
        ]);
        // Rooftop clerestory monitor + exhaust turbine cowls + exterior caged ladder
        addSolidBox(11.0, 3.6, 36.0, -14.0, 0.14 + hallH + 0.5, 2.0, corrugatedSteelMat, { refU: 10, addSky: true });
        addRoofVentRow(-14.0, 0.14 + hallH + 4.1, 2.0, 5, 6.8, true);
        addWallCagedLadder(-21.5, 0.14, 0.14 + hallH, 23.18, 'S');
        addWindowsGrid(windowBatch, hallW, hallH, hallD, 0.14, rng, false, -14.0, 2.0, (_px, py) => py < 5.2);
        addBox(16.0, 3.4, 0.18, -14.0, 13.8, 23.14, getFactorySignMat('METROPOLIS STEEL', 'POWERHOUSE & TURBINES'), 16);

        // Interior: Two massive 1930s Steam Turbo-Generator Units on concrete pedestals + Switchboards + Bridge Crane!
        addFloorAisleStripes(-7.8, 2.0, 33.0, 2.4, true, 0.16);
        addSolidBox(1.4, 0.92, 3.2, -5.2, 0.16, 2.0, mats.weatheredWood, { refU: 4, castShadow: false });
        for (const tz of [-8.0, 11.0]) {
          addSolidBox(6.4, 1.4, 13.5, -14.5, 0.16, tz, industrialConcreteMat, { refU: 8, castShadow: false });
          // Cylindrical steam turbine casing + copper-wound generator drum
          addCyl(1.75, 2.15, 6.2, 10, -14.5, 3.2, tz - 2.6, blastSteelMat, Math.PI * 0.5, 0, 0);
          addCyl(2.05, 2.05, 4.6, 10, -14.5, 3.2, tz + 3.1, toolRedMat, Math.PI * 0.5, 0, 0);
          addCyl(0.45, 0.45, 8.5, 8, -17.4, 5.2, tz - 2.0, structSteelMat);
          colliders.push(localBoxToWorldAABB(cx, cz, 0, -14.5, tz, 3.3, 6.8, 5.2, 0.16));
        }
        // West wall electrical control switchboard gallery with dim gauge lamps
        addSolidBox(1.8, 3.2, 28.0, -24.2, 0.16, 2.0, blastSteelMat, { refU: 8, castShadow: false });
        for (let gz = -10.0; gz <= 14.0; gz += 4.0) {
          addBox(0.14, 0.85, 1.8, -23.22, 2.1, gz, dimBulbMat, 2);
        }
        // Interior overhead yellow service bridge crane (y = 12.2m)
        addBox(22.2, 1.1, 1.4, -14.0, 12.2, 1.5, mats.subwaySafetyYellow, 8);
        addInteriorPendantLamp(-14.0, 9.5, -8.0, 0.36, 20);
        addInteriorPendantLamp(-14.0, 9.5, 11.0, 0.36, 20);

        // Twin tapered cooling towers on SE quadrant + steam pipe rack & high-voltage transformer substation!
        for (const sz of [4.0, 18.5]) {
          const ctH = 21.0;
          addCyl(4.4, 6.2, ctH, 10, 13.5, 0.14 + ctH * 0.5, sz, mats.weatheredWood);
          addCyl(4.8, 4.8, 0.65, 10, 13.5, 0.14 + ctH + 0.3, sz, structSteelMat);
          pushStaticPrismCaster(staticCasters, unitTaperStackOccluder, cx, cz, 0, 13.5, 0.14 + ctH * 0.5, sz, 6.2, ctH, 6.2);
          colliders.push(localBoxToWorldAABB(cx, cz, 0, 13.5, sz, 6.0, 6.0, 0.14 + ctH, 0.14));
          skyObstacles.push(localBoxToWorldAABB(cx, cz, 0, 13.5, sz, 6.2, 6.2, 0.14 + ctH + 1.0, 0.14));
        }
        addPipeRack(-1.5, 1.0, 7.2, 1.0, 7.2);
        if (!hasSubwayExclusion) {
          addTransformerBank(13.5, -8.0);
        } else {
          addTransformerBank(3.5, 19.5);
        }

        addSmokestack(-21.0, -23.5, 2.1, 1.35, 45.0, true);
        if (!hasSubwayExclusion) {
          addSmokestack(14.0, -16.0, 2.1, 1.35, 42.0, true);
        }
        addYardLightPole(2.0, 24.0, 11.5);
      } else {
        // Open-Hearth Steel Foundry Halls & Rolling Mills (walkable hollow hall connecting into East casting bay!)
        blockName = row === 2 ? 'Metropolis Steel · Open-Hearth Foundry' : 'Metropolis Steel · Structural Rolling Mill';

        const hallD = 24.0;
        const hallH = 14.8 + (col % 2) * 2.4;
        // Walkable hollow Foundry Hall (west 34m, x ∈ [-25, +9], z ∈ [0, +24]) with wide open North & East doorways!
        addHollowIndustrialHall(34.0, hallH, hallD, -8.0, 0.14, 12.0, mats.darkBrick, [
          { face: 'N', offset: -6.0, width: 5.2, height: 4.4 },
          { face: 'E', offset: 0.0, width: 6.4, height: 4.8 }, // Opens straight into the East casting portico!
          { face: 'W', offset: -2.0, width: 4.6, height: 4.2 },
        ]);
        addWindowsGrid(windowBatch, 34.0, hallH, hallD, 0.14, rng, false, -8.0, 12.0, (_px, py) => py < 5.2);
        addWallCagedLadder(-25.18, 0.14, 0.14 + hallH, 18.5, 'W');

        // Interior: 3 Brick Open-Hearth Furnaces along south interior wall (z = 20.6) with recessed glowing hearths!
        addFloorAisleStripes(-8.0, 7.6, 26.0, 2.3, false, 0.16);
        addBox(0.32, 1.35, 1.1, -24.25, 1.65, 16.5, toolRedMat, 4); // Interior fire & furnace pressure panel
        for (const hx of [-18.5, -8.0, 2.5]) {
          addSolidBox(6.6, 5.4, 3.8, hx, 0.16, 20.6, mats.darkBrick, { refU: 8, castShadow: false });
          addBox(3.2, 2.1, 0.24, hx, 2.1, 18.65, furnaceGlowMat, 4);
          addBox(3.6, 0.35, 0.45, hx, 3.25, 18.65, blastSteelMat, 4);
          // Brick exhaust uptake rising to ceiling
          addBox(2.4, hallH - 5.4, 2.2, hx, 5.56 + (hallH - 5.4) * 0.5, 21.2, mats.darkBrick, 8);
        }
        // Interior Overhead Bridge Crane suspending a glowing Molten-Iron Pouring Ladle over cast-iron Ingot Molds!
        addBox(32.0, 1.15, 1.5, -8.0, 10.6, 12.0, mats.subwaySafetyYellow, 8);
        addBox(0.12, 4.6, 0.12, -9.2, 8.2, 12.0, structSteelMat, 2);
        addBox(0.12, 4.6, 0.12, -6.8, 8.2, 12.0, structSteelMat, 2);
        addCyl(1.45, 1.2, 2.4, 10, -8.0, 5.2, 12.0, blastSteelMat); // Suspended pouring ladle
        addCyl(1.3, 1.3, 0.18, 10, -8.0, 6.45, 12.0, furnaceGlowMat);
        // Row of cast-iron ingot molds & rolling mill roller table with glowing billet
        for (let im = -2; im <= 2; im++) {
          addSolidBox(1.1, 1.4, 1.1, -8.0 + im * 2.1, 0.16, 12.0, blastSteelMat, { refU: 4, castShadow: false });
        }
        // Rolling mill stand on west floor (x = -19.5, z = 11.0)
        addSolidBox(3.4, 3.8, 2.4, -19.5, 0.16, 11.0, structSteelMat, { refU: 6, castShadow: false });
        addBox(7.0, 0.95, 1.6, -19.5, 0.64, 6.2, blastSteelMat, 6);
        addBox(0.45, 0.35, 5.8, -19.5, 1.25, 6.2, furnaceGlowMat, 4); // Glowing hot rolled steel billet!
        // Walkable Interior Steel Catwalk Mezzanine along north-east interior corner
        addInteriorMezzanine(2.5, 4.2, 10.0, 5.2, 0.16, 4.6, 'x', 1);
        addInteriorPendantLamp(-15.0, 8.8, 11.0, 0.36, 19);
        addInteriorPendantLamp(-1.0, 8.8, 11.0, 0.36, 19);
        pushLightAnchor(lightAnchors, cx, cz, 0, -8.0, 2.8, 17.5, 0xd95014, 0.52, 18, 1.95, col + row, false);

        // Monitor roof clerestory spanning full 50m hall + open bay + rooftop rotary exhaust ventilators
        addSolidBox(48.0, 3.8, 9.6, 0.0, 0.14 + hallH + 0.5, 12.0, corrugatedSteelMat, { refU: 10, addSky: true });
        addRoofVentRow(0.0, 0.14 + hallH + 4.3, 12.0, 6, 7.2, false);
        addBox(48.2, 1.6, 0.18, 0.0, 0.14 + hallH + 2.4, 7.1, factorySkylightMat, 12);
        addBox(48.2, 1.6, 0.18, 0.0, 0.14 + hallH + 2.4, 16.9, factorySkylightMat, 12);

        // Open walkable steel-frame casting & shipping bay (x ∈ [+9, +25], z ∈ [0, +24])
        addSolidBox(16.0, 1.1, hallD, 17.0, 0.14 + hallH - 0.55, 12.0, corrugatedSteelMat, {
          refU: 10,
          addCollider: false,
          addSky: true,
        });
        for (const sx of [9.6, 24.4]) {
          for (const sz of [0.6, 7.4, 16.6, 23.4]) {
            addSolidBox(0.75, hallH, 0.75, sx, 0.14, sz, structSteelMat, { refU: 4 });
          }
        }
        pushRainShelterBox(rainShelters, cx, cz, 0, 17.0, 12.0, 8.2, 12.2, 0.14, 0.14 + hallH);
        addSteelCoilAndBeamStack(17.0, 18.0, structSteelMat);

        // Factory wall fascia sign
        addBox(
          20.0,
          3.2,
          0.18,
          -8.0,
          0.14 + hallH - 2.2,
          24.14,
          getFactorySignMat('METROPOLIS STEEL WORKS', row === 2 ? 'OPEN-HEARTH FOUNDRY' : 'ROLLING MILL NO. 2'),
          16
        );

        // North half: Outdoor Overhead Travelling Gantry Crane + Steel Stockyard + North Pipe Rack + Tall Smokestack
        addOverheadGantry(-11.0, -14.0, 24.0, 18.0, 10.5, (col % 2 === 0 ? -3.0 : 3.5));
        addPipeRack(-19.0, -25.0, 2.5, -25.0, 6.0);
        addSteelCoilAndBeamStack(-11.0, -14.0, corrugatedRustMat);
        addSmokestack(-24.5, -23.0, 2.0, 1.25, 41.0 + (col % 2) * 5.0, col % 2 === 0);

        if (!hasSubwayExclusion) {
          addBulkMound(15.0, -14.5, 13.5, 5.2, 11.5, col % 2 === 0 ? coalPileMat : ironOreMat, 0);
        }
        pushLightAnchor(lightAnchors, cx, cz, 0, -6.0, 3.6, -2.5, 0xd9561a, 0.55, 22, 1.9, col * 2.1 + row, false);
        addYardLightPole(24.0, -2.0, 11.0);
      }
    }

    // =========================================================================
    // 2. CAR PLANT — METROPOLIS MOTOR WORKS (bx ∈ [-28, -26], bz ∈ [-7, -2])
    // =========================================================================
    else if (role === 'car_plant') {
      const isMainAssembly = col >= 5 && col <= 6 && row >= 1 && row <= 4;

      if (isMainAssembly) {
        const plantTitles = [
          ['METROPOLIS MOTOR WORKS', 'BODY STAMPING PLANT'],
          ['METROPOLIS MOTOR WORKS', 'CHASSIS & ENGINE HALL'],
          ['METROPOLIS MOTOR WORKS', 'FINAL ASSEMBLY LINE'],
          ['METROPOLIS MOTOR WORKS', 'PAINT & TRIM WORKS'],
        ];
        const [title, sub] = plantTitles[(row - 1) % plantTitles.length];
        blockName = `${title} · ${sub}`;

        // Iconic 1930s Albert Kahn Daylight Factory with Sawtooth North-Light Roof!
        // Main hall footprint sits across south & west (clear of NE subway plaza if present)
        const hallZ = hasSubwayExclusion ? 7.5 : 1.0;
        const hallD = hasSubwayExclusion ? 33.0 : 44.0;
        const hallW = 48.0;
        const hallH = 13.6;

        // Ground floor: Walkable hollow Main Manufacturing Hall (west 34m) opening straight into the East Assembly Line Bay!
        addHollowIndustrialHall(34.0, hallH, hallD, -7.0, 0.14, hallZ, industrialConcreteMat, [
          { face: 'E', offset: -6.0, width: 5.4, height: 4.4 },
          { face: 'E', offset: 8.0, width: 5.4, height: 4.4 },
          { face: 'S', offset: 4.5, width: 5.2, height: 4.4 },
          { face: 'N', offset: -4.0, width: 4.8, height: 4.2 },
        ]);
        // Red brick corner & bay pilasters for classic 1930s automotive plant look
        for (let px = -23.4; px <= 9.6; px += 8.2) {
          addBox(1.1, hallH, 0.45, px, 0.14 + hallH * 0.5, hallZ + hallD * 0.5 + 0.12, mats.darkBrick, 8);
          addBox(1.1, hallH, 0.45, px, 0.14 + hallH * 0.5, hallZ - hallD * 0.5 - 0.12, mats.darkBrick, 8);
        }
        addWindowsGrid(windowBatch, 34.0, hallH, hallD, 0.14, rng, false, -7.0, hallZ, (_px, py) => py < 5.2);

        // --- Interior of Main Car Plant Manufacturing Hall (x ∈ [-23, +9], z ∈ [hallZ - hallD/2, hallZ + hallD/2]) ---
        // Row of towering cast-iron double-column hydraulic body-stamping presses along the interior West wall!
        for (let pi = 0; pi < (hasSubwayExclusion ? 2 : 3); pi++) {
          const pzPr = hallZ - hallD * 0.3 + pi * 11.5;
          addSolidBox(3.4, 5.6, 3.8, -20.5, 0.16, pzPr, blastSteelMat, { refU: 6, castShadow: false });
          addBox(2.4, 1.0, 2.8, -19.8, 2.2, pzPr, toolRedMat, 4); // Hydraulic press die ram
          addBox(2.2, 0.55, 2.6, -19.8, 1.15, pzPr, primerBodyMat, 4); // Stamped steel fender blank
          // Stacked sheet-steel blank pallets beside press
          addSolidBox(2.4, 0.9, 2.6, -15.5, 0.16, pzPr + 3.2, primerBodyMat, { refU: 4, castShadow: false });
        }
        // Interior Center Sub-Assembly Track running N-S down center of the hall (x = -7.0)
        const intLineLen = hallD - 8.0;
        addBox(2.6, 0.04, intLineLen, -7.0, 0.18, hallZ, blastSteelMat, 8);
        addFloorAisleStripes(-7.0, hallZ, intLineLen, 3.3, true, 0.16);
        addBox(0.3, 0.38, intLineLen, -7.0, 7.6, hallZ, mats.subwaySafetyYellow, 8); // Overhead engine-drop rail
        // Overhead pneumatic air-hose festoon drops & red fire-extinguisher cabinets on interior wall
        for (let hz = hallZ - intLineLen * 0.38; hz <= hallZ + intLineLen * 0.38; hz += 7.5) {
          addCyl(0.04, 0.04, 3.2, 6, -5.2, 5.9, hz, mats.subwaySafetyYellow);
          addBox(0.28, 0.28, 0.28, -5.2, 4.25, hz, toolRedMat, 2);
        }
        addBox(0.3, 1.15, 0.72, 9.25, 1.65, hallZ + 1.0, toolRedMat, 4);
        // Exterior paint-shop cyclone dust collectors, caged roof ladder & South loading-bay safety bollards
        addCycloneCollector(-25.35, 3.4, hallZ - 7.5, -1);
        addCycloneCollector(-25.35, 3.4, hallZ + 7.5, -1);
        addWallCagedLadder(-24.18, 0.14, 0.14 + hallH, hallZ, 'W');
        for (const bxBol of [-5.6, 0.6]) {
          addCyl(0.14, 0.16, 1.1, 6, bxBol, 0.69, hallZ + hallD * 0.5 + 0.85, mats.subwaySafetyYellow);
        }
        // Staged bare chassis & freshly painted 1930s sedans inside the plant floor
        addBox(1.5, 0.28, 4.1, -7.0, 0.52, hallZ - 9.0, blastSteelMat, 4);
        addBox(0.68, 0.68, 1.0, -7.0, 1.05, hallZ - 7.8, toolRedMat, 4); // Engine block on chassis
        colliders.push(localBoxToWorldAABB(cx, cz, 0, -7.0, hallZ - 9.0, 0.9, 2.1, 1.5, 0.16));
        // Overhead chain hoist dropping an inline-6 engine block above chassis!
        addBox(0.1, 3.8, 0.1, -7.0, 5.5, hallZ - 7.8, structSteelMat, 2);
        addBox(0.72, 0.68, 1.1, -7.0, 3.4, hallZ - 7.8, toolRedMat, 4);
        addStaticVintageCar(-7.0, hallZ + 1.5, 0, (bx + bz) % CAR_VARIANT_COUNT, 0.18);
        if (!hasSubwayExclusion) {
          addStaticVintageCar(-7.0, hallZ + 11.5, 0, (bx + bz + 2) % CAR_VARIANT_COUNT, 0.18);
        }
        // Interior parts shelving & Foreman's Walkable Steel Mezzanine Deck (y = 4.6m)
        addWarehouseShelfRack(2.5, hallZ - 1.0, 10.0, true, 0.16);
        addInteriorMezzanine(-16.5, hallZ + hallD * 0.5 - 4.2, 11.0, 5.4, 0.16, 4.6, 'x', -1, 'N');
        addInteriorPendantLamp(-14.0, 8.2, hallZ - 8.0, 0.35, 19);
        addInteriorPendantLamp(-4.0, 8.2, hallZ + 6.0, 0.35, 19);

        // East Open Walkable Assembly Line Bay (x ∈ [+10, +24], upper story from y = 5.4..13.6m, open walkable floor below!)
        addSolidBox(14.0, hallH - 5.2, hallD, 17.0, 0.14 + 5.2, hallZ, industrialConcreteMat, {
          refU: 12,
          addCollider: false,
          addSky: true,
        });
        addWindowsGrid(windowBatch, 14.0, hallH - 5.2, hallD, 0.14 + 5.2, rng, false, 17.0, hallZ);
        for (const pz of [hallZ - hallD * 0.5 + 0.6, hallZ, hallZ + hallD * 0.5 - 0.6]) {
          addSolidBox(0.85, 5.2, 0.85, 23.5, 0.14, pz, structSteelMat, { refU: 4 });
        }
        pushRainShelterBox(rainShelters, cx, cz, 0, 17.0, hallZ, 7.2, hallD * 0.5, 0.14, 0.14 + 5.2);

        // --- Detailed 1930s Automotive Assembly Line (Conveyor Chain Track, Overhead Monorail Hoists, Presses & Workstations) ---
        const lineX = 16.2; // Main assembly conveyor centerline (leaves wide walkable aisle x ∈ [19.0, 23.0]!)
        const lineLen = hallD - 3.6;
        // Steel conveyor floor grate, haul chain channel & yellow safety boundary curbs
        addBox(2.8, 0.04, lineLen, lineX, 0.16, hallZ, blastSteelMat, 8);
        addBox(0.18, 0.08, lineLen, lineX - 0.85, 0.18, hallZ, structSteelMat, 4);
        addBox(0.18, 0.08, lineLen, lineX + 0.85, 0.18, hallZ, structSteelMat, 4);
        addBox(0.24, 0.06, lineLen, lineX, 0.18, hallZ, corrugatedRustMat, 4); // Central haul chain trough
        addBox(0.14, 0.04, lineLen, lineX + 1.85, 0.16, hallZ, mats.subwaySafetyYellow, 8);
        addBox(0.14, 0.04, lineLen, lineX - 1.85, 0.16, hallZ, mats.subwaySafetyYellow, 8);

        // Overhead I-beam trolley monorail & hanging stamped-parts conveyor running full length of bay (y = 4.95m)
        addBox(0.32, 0.42, lineLen, lineX, 4.95, hallZ, mats.subwaySafetyYellow, 8);
        addBox(0.22, 0.28, lineLen, 12.2, 4.85, hallZ, structSteelMat, 8);
        // Hanging painted/primer car doors & fenders suspended from the west overhead parts rail
        for (let pz = hallZ - lineLen * 0.4; pz <= hallZ + lineLen * 0.4; pz += 4.2) {
          addBox(0.08, 1.35, 0.08, 12.2, 4.1, pz, structSteelMat, 2);
          addBox(0.14, 1.15, 1.25, 12.2, 3.05, pz, primerBodyMat, 4);
        }

        // West wall heavy cast-iron body-stamping press frames & mechanic workbenches (strictly clear of East doorways at -6.0 and +8.0!)
        const pressOffsets = hasSubwayExclusion ? [-12.2, 1.2] : [-15.2, 1.2, 16.0];
        for (const pzOff of pressOffsets) {
          const pzPress = hallZ + pzOff;
          // Stamping press uprights + heavy crown + die bed
          addSolidBox(1.8, 4.2, 2.8, 11.1, 0.14, pzPress, blastSteelMat, { refU: 6 });
          addBox(1.4, 0.65, 2.2, 11.4, 1.45, pzPress, primerBodyMat, 4);
          addBox(1.2, 0.55, 1.8, 11.4, 2.55, pzPress, toolRedMat, 4);
        }
        const benchOffsets = hasSubwayExclusion ? [-12.2 + 2.7] : [-11.5, 12.8];
        for (const bzOff of benchOffsets) {
          addSolidBox(1.3, 0.92, 2.4, 11.2, 0.14, hallZ + bzOff, mats.weatheredWood, { refU: 4 });
          addBox(0.85, 1.1, 0.95, 11.0, 0.14 + 0.55, hallZ + bzOff + 1.8, toolRedMat, 4);
        }

        // Progressive 4-Stage Assembly Stations along the conveyor line (North -> South):
        const stZs = hasSubwayExclusion
          ? [hallZ - 9.5, hallZ, hallZ + 9.5]
          : [hallZ - 14.5, hallZ - 4.8, hallZ + 4.9, hallZ + 14.6];

        // Station 0: Bare Riveted Steel Ladder Chassis Frame + Axles + Mounted Engine Block on Dolly
        if (stZs.length >= 1) {
          const sz0 = stZs[0];
          // Wheeled assembly dolly
          addBox(1.6, 0.24, 4.2, lineX, 0.42, sz0, mats.subwaySafetyYellow, 4);
          // Twin ladder frame rails & 4 crossmembers
          addBox(0.14, 0.18, 4.1, lineX - 0.58, 0.68, sz0, blastSteelMat, 4);
          addBox(0.14, 0.18, 4.1, lineX + 0.58, 0.68, sz0, blastSteelMat, 4);
          for (const czOff of [-1.6, -0.5, 0.6, 1.6]) {
            addBox(1.3, 0.16, 0.18, lineX, 0.68, sz0 + czOff, blastSteelMat, 4);
          }
          // Front & rear axles + brake drums + inline-6 cast-iron engine block + chrome radiator!
          addCyl(0.08, 0.08, 1.8, 6, lineX, 0.55, sz0 + 1.35, structSteelMat, 0, 0, Math.PI * 0.5);
          addCyl(0.08, 0.08, 1.8, 6, lineX, 0.55, sz0 - 1.35, structSteelMat, 0, 0, Math.PI * 0.5);
          addBox(0.68, 0.68, 1.05, lineX, 1.05, sz0 + 1.15, toolRedMat, 4);
          addBox(0.75, 0.72, 0.22, lineX, 1.06, sz0 + 1.82, mats.chromeTrim, 2);
          colliders.push(localBoxToWorldAABB(cx, cz, 0, lineX, sz0, 0.95, 2.2, 1.5, 0.14));
          pushStaticBoxCaster(staticCasters, cx, cz, 0, lineX, 0.78, sz0, 1.5, 1.1, 4.2);
        }

        // Station 1: Body-Drop Station! Unpainted Primer Chassis + Overhead Chain Hoist Lowering Stamped Car Body Shell!
        if (stZs.length >= 2) {
          const sz1 = stZs[1];
          // Lower chassis + primer fenders on dolly
          addBox(1.85, 0.58, 4.3, lineX, 0.68, sz1, primerBodyMat, 6);
          addBox(0.65, 0.62, 1.0, lineX, 1.1, sz1 + 1.15, toolRedMat, 4);
          // Overhead chain hoist trolley on yellow I-beam + twin vertical lift chains + spreader bar
          addBox(0.95, 0.55, 1.35, lineX, 4.55, sz1, toolRedMat, 4);
          addBox(1.85, 0.18, 2.4, lineX, 3.25, sz1, mats.subwaySafetyYellow, 4);
          for (const cxCh of [-0.72, 0.72]) {
            addBox(0.07, 1.35, 0.07, lineX + cxCh, 3.9, sz1, structSteelMat, 2);
            addBox(0.06, 0.95, 0.06, lineX + cxCh, 2.72, sz1 - 0.8, structSteelMat, 2);
            addBox(0.06, 0.95, 0.06, lineX + cxCh, 2.72, sz1 + 0.8, structSteelMat, 2);
          }
          // Suspended primer-steel car body shell mid-descent onto the chassis!
          addBox(1.72, 0.62, 3.6, lineX, 2.02, sz1, primerBodyMat, 6);
          addBox(1.52, 0.56, 1.95, lineX, 2.55, sz1 - 0.25, primerBodyMat, 6);
          colliders.push(localBoxToWorldAABB(cx, cz, 0, lineX, sz1, 1.0, 2.25, 2.9, 0.14));
          pushStaticBoxCaster(staticCasters, cx, cz, 0, lineX, 1.55, sz1, 1.85, 2.6, 4.3);
        }

        // Station 2: Trim & Wheel-Mount Station — Painted Sedan flanked by Stacked Whitewall Tire Racks & Engine Crates!
        if (stZs.length >= 3) {
          const sz2 = stZs[2];
          addStaticVintageCar(lineX, sz2, 0, (bx + bz + 1) % CAR_VARIANT_COUNT, 0.18);
          // Stacked whitewall tire rack on east side of station
          for (let ti = 0; ti < 4; ti++) {
            addCyl(0.36, 0.36, 0.24, 10, 19.6, 0.26 + ti * 0.25, sz2 - 1.1, coalPileMat);
            addCyl(0.36, 0.36, 0.24, 10, 19.6, 0.26 + ti * 0.25, sz2 + 0.4, coalPileMat);
          }
          // Wooden engine-block parts crate & steel hoist jig
          addSolidBox(1.4, 1.1, 1.4, 19.8, 0.14, sz2 + 2.1, mats.crateWood, { refU: 4 });
        }

        // Station 3: Final Inspection & Roll-Off Station — Finished 1930s Art Deco Sedan!
        if (stZs.length >= 4) {
          const sz3 = stZs[3];
          addStaticVintageCar(lineX, sz3, 0, (bx + bz + 3) % CAR_VARIANT_COUNT, 0.18);
          // Inspection arch gantry framing the end of the assembly line
          addBox(0.24, 3.6, 0.24, lineX - 1.75, 1.94, sz3 + 2.6, mats.subwaySafetyYellow, 4);
          addBox(0.24, 3.6, 0.24, lineX + 1.75, 1.94, sz3 + 2.6, mats.subwaySafetyYellow, 4);
          addBox(3.75, 0.32, 0.36, lineX, 3.74, sz3 + 2.6, mats.subwaySafetyYellow, 4);
        }

        // Dim hanging industrial green-enamel pendant lamps along the assembly line (low atmospheric wattage!)
        for (const lzLamp of [hallZ - 8.5, hallZ, hallZ + 8.5]) {
          addBox(0.06, 0.85, 0.06, lineX, 4.78, lzLamp, structSteelMat, 2);
          addCyl(0.14, 0.46, 0.26, 8, lineX, 4.28, lzLamp, blastSteelMat);
          addCyl(0.12, 0.12, 0.12, 6, lineX, 4.12, lzLamp, dimBulbMat);
        }
        pushLightAnchor(lightAnchors, cx, cz, 0, lineX, 4.0, hallZ - 7.5, 0xe0b678, 0.38, 17, 1.95, bx + bz, false);
        pushLightAnchor(lightAnchors, cx, cz, 0, lineX, 4.0, hallZ + 7.5, 0xe0b678, 0.38, 17, 1.95, bx + bz + 1.4, false);

        // Iconic Sawtooth North-Light Roof Ridges (4 parallel pitched bays across the roof!)
        const numBays = 4;
        const bayD = hallD / numBays;
        const sawH = 3.4;
        for (let bi = 0; bi < numBays; bi++) {
          const bzc = hallZ - hallD * 0.5 + (bi + 0.5) * bayD;
          const m = new THREE.Mesh(unitSawtoothGeo, corrugatedSteelMat);
          m.position.set(0.0, 0.14 + hallH + sawH * 0.5, bzc);
          m.rotation.y = Math.PI * 0.5; // slopes along Z, vertical glass face facing North (-Z)
          m.scale.set(bayD, sawH, hallW);
          m.receiveShadow = true;
          bakeGroup.add(m);
          // Glazed north-light window band on vertical face
          addBox(hallW - 0.6, sawH * 0.72, 0.14, 0.0, 0.14 + hallH + sawH * 0.48, bzc - bayD * 0.5 + 0.06, factorySkylightMat, 10);
          pushStaticBoxCaster(staticCasters, cx, cz, 0, 0.0, 0.14 + hallH + sawH * 0.35, bzc, hallW, sawH * 0.7, bayD * 0.85);
        }

        // Bold rooftop factory sign & water tower
        addBox(24.0, 3.8, 0.35, -4.0, 0.14 + hallH + sawH + 2.4, hallZ + hallD * 0.5 - 1.2, getFactorySignMat(title, sub, '#1d2633', '#f0e8d0', '#d49a38'), 24);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, -4.0, 0.14 + hallH + sawH + 2.4, hallZ + hallD * 0.5 - 1.2, 24.0, 3.8, 0.4);
        // Sign truss legs
        for (const sx of [-13.5, -4.0, 5.5]) {
          addBox(0.35, 3.2, 0.35, sx, 0.14 + hallH + sawH + 0.8, hallZ + hallD * 0.5 - 1.2, structSteelMat, 4);
        }
        addWaterTank(-18.0, 0.14 + hallH + 0.5, hallZ - hallD * 0.3);

        // Overhead Enclosed Steel Skybridge linking col 5 (bx=-28) -> col 6 (bx=-27) across street at y = 9.4m!
        // Clears streetcar wires (6.5m) by almost 3m!
        if (col === 5) {
          addBox(22.0, 3.4, 4.8, 35.0, 10.9, hallZ, corrugatedSteelMat, 8);
          addBox(22.0, 1.3, 0.16, 35.0, 11.1, hallZ + 2.44, factorySkylightMat, 8);
          addBox(22.0, 1.3, 0.16, 35.0, 11.1, hallZ - 2.44, factorySkylightMat, 8);
          pushStaticBoxCaster(staticCasters, cx, cz, 0, 35.0, 10.9, hallZ, 22.0, 3.4, 4.8);
          skyObstacles.push(localBoxToWorldAABB(cx, cz, 0, 35.0, hallZ, 11.0, 2.5, 12.7, 9.1));
        }
      } else {
        // Finished Vehicle Dispatch Lot, Parts Receiving & Inspection Canopies (bx = -26 or bz ∈ {-7, -2})
        blockName =
          col === 7
            ? 'Metropolis Motor Works · Finished Car Dispatch'
            : row === 0
              ? 'Metropolis Motor Works · Parts & Press Annex'
              : 'Metropolis Motor Works · Export Staging Yard';

        // Paved concrete lot apron (no coplanar with sidewalk/cutout)
        if (!hasSubwayExclusion) {
          addBox(BLOCK_SIZE - 1.6, 0.04, BLOCK_SIZE - 1.6, 0, 0.16, 0, mats.asphalt, 18);
        }
        // Corrugated steel inspection canopy along West side (x ∈ [-24, -10])
        const canD = 38.0;
        addSolidBox(14.0, 0.7, canD, -17.0, 4.6, 2.0, corrugatedSteelMat, {
          refU: 10,
          addCollider: false,
          addSky: true,
        });
        for (const sx of [-23.4, -10.6]) {
          for (const sz of [-16.0, -4.0, 8.0, 20.0]) {
            addSolidBox(0.45, 4.6, 0.45, sx, 0.14, sz, structSteelMat, { refU: 4 });
          }
        }
        pushRainShelterBox(rainShelters, cx, cz, 0, -17.0, 2.0, 7.2, canD * 0.5, 0.14, 5.2);
        addBox(
          13.6,
          1.8,
          0.18,
          -17.0,
          5.3,
          21.12,
          getFactorySignMat('MOTOR WORKS', 'FINISHED CAR DISPATCH', '#1d2633', '#efe6cf', '#d49a38'),
          14
        );

        // Neat factory rows of brand-new 1930s sedans ready for shipment!
        const laneXs = [-20.0, -14.0, -3.5, 3.5, 11.5, 19.5];
        const laneZs = [-17.0, -10.0, -3.0, 4.0, 11.0, 18.0];
        let carIdx = Math.abs(hashCoords(seed, bx, bz, 307));
        for (let xi = 0; xi < laneXs.length; xi++) {
          for (let zi = 0; zi < laneZs.length; zi++) {
            const lx = laneXs[xi];
            const lz = laneZs[zi];
            // Keep driving aisles open & stay clear of NE subway plaza
            if (zi === 2) continue;
            if (hasSubwayExclusion && lx > 1.5 && lz < -5.5) continue;
            // Skip occasional spots for realism + low draw count (~14-18 cars per dispatch lot)
            if ((xi + zi * 3 + col) % 3 === 1 && xi >= 2) continue;
            addStaticVintageCar(lx, lz, zi % 2 === 0 ? 0 : Math.PI, carIdx % CAR_VARIANT_COUNT, 0.18);
            carIdx++;
          }
        }

        // Small brick dispatch gatehouse on SW corner + yellow barrier arm, rooftop vent & stacked tires
        addSolidBox(6.4, 3.6, 5.2, -23.0, 0.14, 24.5, mats.darkBrick, { refU: 8 });
        addBox(7.0, 0.3, 5.8, -23.0, 3.89, 24.5, mats.sootConcrete, 8);
        addRoofVentRow(-23.0, 4.04, 24.5, 1, 2.0, false);
        addBox(0.28, 1.3, 0.28, -19.2, 0.79, 24.8, mats.subwaySafetyYellow, 2);
        addBox(4.8, 0.14, 0.14, -16.8, 2.15, 24.8, mats.subwaySafetyYellow, 4, 0, 0, 0.36); // Raised security barrier arm!
        for (let ti = 0; ti < 4; ti++) {
          addCyl(0.38, 0.38, 0.24, 10, -14.8, 0.26 + ti * 0.25, 25.4, coalPileMat);
        }
        addYardLightPole(-4.0, 24.5, 11.5);
        addYardLightPole(22.0, 24.5, 11.5);
      }
    }

    // =========================================================================
    // 3. WAREHOUSES & PORT FREIGHT DEPOTS (South Waterfront-Facing Band)
    // =========================================================================
    else if (role === 'warehouse') {
      if (isRailSpine) {
        // bx = -29, bz ∈ [-3, 0]: Walkable Flanking Freight Transfer Warehouses straddling the Elevated Rail Viaduct!
        blockName = `Metropolis Freight · High-Line Depot ${row - 3}`;

        // West narrow brick freight shed (x ∈ [-26.25, -13.75], walkable ground interior y = 0.16m)
        const wH = 9.4;
        addHollowIndustrialHall(12.5, wH, 42.0, -20.0, 0.14, 0.0, mats.darkBrick, [
          { face: 'E', offset: -10.0, width: 4.4, height: 3.8 },
          { face: 'E', offset: 10.0, width: 4.4, height: 3.8 },
        ]);
        addWindowsGrid(windowBatch, 12.5, wH, 42.0, 0.14, rng, false, -20.0, 0.0, (_px, py) => py < 4.8);
        addRoofVentRow(-20.0, 0.14 + wH + 0.48, 0.0, 4, 9.0, true);
        addWarehouseShelfRack(-23.6, -8.0, 14.0, true, 0.16);
        addWarehouseShelfRack(-23.6, 10.0, 12.0, true, 0.16);
        addCrateStack(-17.8, 0.0, 2, 2, 2, 0.16);
        addInteriorPendantLamp(-20.0, 6.4, -8.0, 0.34, 16);
        addInteriorPendantLamp(-20.0, 6.4, 10.0, 0.34, 16);

        // East wide port transit warehouse (x ∈ [+7.0, +26.0], raised dock-height floor y = 1.04m flush with exterior loading dock!)
        const eH = 12.2;
        addHollowIndustrialHall(
          19.0,
          eH,
          42.0,
          16.5,
          0.14,
          0.0,
          row % 2 === 0 ? corrugatedSteelMat : mats.darkBrick,
          [
            { face: 'W', offset: -12.0, width: 4.4, height: 3.8 },
            { face: 'W', offset: 0.0, width: 4.4, height: 3.8 },
            { face: 'W', offset: 12.0, width: 4.4, height: 3.8 },
          ],
          { floorY: 1.04 }
        );
        addWindowsGrid(windowBatch, 19.0, eH, 42.0, 0.14, rng, false, 16.5, 0.0, (_px, py) => py < 5.6);
        addRoofVentRow(16.5, 0.14 + eH + 0.48, 0.0, 4, 9.5, true);
        addWallCagedLadder(26.18, 0.14, 0.14 + eH, 16.0, 'E');
        // Overhead yellow warehouse sack-hoist jib beams protruding above all 3 West dock doors!
        for (const dzHoist of [-12.0, 0.0, 12.0]) {
          addDockHoistJib(7.0, 6.4, dzHoist, -1, 0);
        }
        // Interior warehouse shelving racks, yellow aisle striping, shipping tally desk & crates
        addFloorAisleStripes(12.2, 0.0, 34.0, 2.3, true, 1.04);
        addSolidBox(1.4, 0.92, 2.4, 10.6, 1.04, -18.0, mats.weatheredWood, { refU: 4, castShadow: false });
        addWarehouseShelfRack(23.2, -9.0, 14.0, true, 1.04);
        addWarehouseShelfRack(23.2, 9.0, 14.0, true, 1.04);
        addCrateStack(15.5, -13.0, 2, 2, 2, 1.04);
        addCrateStack(15.5, 13.0, 2, 2, 2, 1.04);
        addInteriorPendantLamp(16.5, 7.8, -10.0, 0.34, 18);
        addInteriorPendantLamp(16.5, 7.8, 10.0, 0.34, 18);

        // Walkable timber loading platform (x ∈ [+4.2, +7.0], y = 1.04m) + south access ramp straight into the 3 West doorways!
        addSolidBox(2.8, 0.9, 36.0, 5.6, 0.14, -1.0, mats.weatheredWood, { refU: 6, addCollider: false });
        floors.push({ minX: 4.2, maxX: 7.4, minZ: -19.0, maxZ: 17.0, y: 1.04 });
        addBox(2.8, 0.22, 4.4, 5.6, 0.52, 19.0, mats.weatheredWood, 6, 0.21, 0, 0);
        stairs.push({ minX: 4.2, maxX: 7.0, minZ: 17.0, maxZ: 21.2, axis: 'z', dir: -1, yLow: 0.14, yHigh: 1.04 });
        addCrateStack(5.6, -16.5, 1, 1, 2, 1.04);
        // Oil drum pair & hand-truck cart on dock margin (cleanly clear of doors and ramp!)
        addCyl(0.36, 0.36, 0.96, 8, 5.2, 1.04 + 0.48, 15.2, toolRedMat);
        addCyl(0.36, 0.36, 0.96, 8, 6.0, 1.04 + 0.48, 15.2, blastSteelMat);
        addYardLightPole(2.0, 23.0, 10.5);
      } else {
        // Heavy Multi-Story Brick & Corrugated Steel Port Warehouses (fully walkable furnished interiors!)
        const whNum = (col + 1) * 10 + (row - 3);
        const isAutoExport = col >= 5;
        blockName = isAutoExport
          ? `Metropolis Export Packing · Shed ${whNum}`
          : `Metropolis Port Warehouse No. ${whNum}`;

        const whWallMat = (col + row) % 3 === 0 ? corrugatedSteelMat : mats.darkBrick;
        const whH = 11.4 + ((col + row) % 3) * 2.8;

        // Primary South Warehouse Building (spans x ∈ [-24, +24], z ∈ [+3, +24], raised floor y = 1.04m flush with north loading dock!)
        addHollowIndustrialHall(
          48.0,
          whH,
          21.0,
          0.0,
          0.14,
          13.5,
          whWallMat,
          [
            { face: 'N', offset: -14.0, width: 4.6, height: 3.8 },
            { face: 'N', offset: 0.0, width: 4.6, height: 3.8 },
            { face: 'N', offset: 14.0, width: 4.6, height: 3.8 },
            { face: 'S', offset: 0.0, width: 4.8, height: 3.8 },
          ],
          { floorY: 1.04 }
        );
        addSolidBox(36.0, 2.8, 7.6, 0.0, 0.14 + whH + 0.5, 13.5, corrugatedSteelMat, { refU: 10, addSky: true });
        addRoofVentRow(0.0, 0.14 + whH + 3.3, 13.5, 5, 7.2, false);
        addWallCagedLadder(24.18, 0.14, 0.14 + whH, 18.0, 'E');
        addWindowsGrid(windowBatch, 48.0, whH, 21.0, 0.14, rng, false, 0.0, 13.5, (_px, py) => py < 5.6);
        // Overhead yellow warehouse sack-hoist jib beams above the 3 North loading bays!
        for (const dxHoist of [-14.0, 0.0, 14.0]) {
          addDockHoistJib(dxHoist, 6.4, 3.0, 0, -1);
        }

        // South doorway access ramp so player can enter from the south avenue as well as the north loading dock!
        addBox(4.8, 0.24, 4.0, 0.0, 0.54, 25.5, mats.weatheredWood, 6, 0.23, 0, 0);
        stairs.push({ minX: -2.4, maxX: 2.4, minZ: 23.5, maxZ: 27.5, axis: 'z', dir: -1, yLow: 0.14, yHigh: 1.04 });

        // Interior of Main Port Warehouse / Export Packing Hall (y = 1.04m floor):
        addFloorAisleStripes(0.0, 7.4, 36.0, 2.3, false, 1.04);
        addSolidBox(2.2, 0.92, 1.2, -17.5, 1.04, 17.6, mats.weatheredWood, { refU: 4, castShadow: false });
        addBox(0.32, 1.15, 0.72, -23.25, 2.45, 7.5, toolRedMat, 4); // Interior fire cabinet
        // Multi-tier industrial storage shelving racks flanking the freight aisles
        addWarehouseShelfRack(-15.5, 21.2, 13.5, false, 1.04);
        addWarehouseShelfRack(15.5, 21.2, 13.5, false, 1.04);
        addWarehouseShelfRack(-21.2, 12.5, 12.0, true, 1.04);
        if (isAutoExport) {
          // Export Packing Shed interior: Brand-new 1930s sedans staged inside for export crating + timber frames!
          addStaticVintageCar(-8.0, 14.5, Math.PI * 0.5, (col + row) % CAR_VARIANT_COUNT, 1.06);
          addStaticVintageCar(7.5, 14.5, -Math.PI * 0.5, (col + row + 2) % CAR_VARIANT_COUNT, 1.06);
          addCrateStack(11.5, 10.5, 2, 2, 2, 1.04);
        } else {
          // Port Freight Warehouse interior: Heavy crate pallets, rolled steel coils & oil drums!
          addCrateStack(-8.5, 14.0, 3, 2, 2, 1.04);
          addCrateStack(8.5, 14.0, 3, 2, 2, 1.04);
        }
        // Walkable Interior Loft Mezzanine Gallery along East bay (y = 4.9m) with stairs strictly inside north wall (z = 4.5..9.5)!
        addInteriorMezzanine(19.2, 14.0, 7.2, 9.0, 1.04, 4.9, 'z', 1, 'W');
        addInteriorPendantLamp(-12.0, 7.6, 13.5, 0.34, 18);
        addInteriorPendantLamp(6.0, 7.6, 13.5, 0.34, 18);

        // Raised walkable loading platform along the north face (z ∈ [0.2, 3.2], y = 1.04m)
        addSolidBox(40.0, 0.9, 2.8, 0.0, 0.14, 1.6, mats.weatheredWood, { refU: 6, addCollider: false });
        floors.push({ minX: -20.0, maxX: 20.0, minZ: 0.2, maxZ: 3.5, y: 1.04 });
        addBox(4.4, 0.22, 2.8, -22.2, 0.52, 1.6, mats.weatheredWood, 6, 0, 0, 0.21);
        stairs.push({ minX: -24.4, maxX: -20.0, minZ: 0.2, maxZ: 3.0, axis: 'x', dir: 1, yLow: 0.14, yHigh: 1.04 });
        // Yellow dock bumper bollards & East dock oil-drum cluster (clear of doors!)
        for (const bxBol of [-18.2, -9.2, 9.2, 18.2]) {
          addCyl(0.13, 0.15, 0.95, 6, bxBol, 0.62, -0.05, mats.subwaySafetyYellow);
        }
        for (let di = 0; di < 3; di++) {
          addCyl(0.35, 0.35, 0.94, 8, 17.8 + di * 0.8, 1.04 + 0.47, 1.6, di % 2 === 0 ? toolRedMat : blastSteelMat);
        }
        // Corrugated steel canopy overhanging the loading dock
        addBox(44.0, 0.35, 4.2, 0.0, 4.9, 1.1, corrugatedRustMat, 8);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, 0.0, 4.9, 1.1, 44.0, 0.35, 4.2);
        pushRainShelterBox(rainShelters, cx, cz, 0, 0.0, 1.1, 22.0, 2.1, 0.14, 4.9);

        // Bold warehouse painted fascia sign
        addBox(
          20.0,
          3.0,
          0.18,
          0.0,
          0.14 + whH - 2.0,
          24.14,
          getFactorySignMat(
            isAutoExport ? 'EXPORT CRATING' : `WAREHOUSE ${whNum}`,
            isAutoExport ? 'METROPOLIS MOTOR SHIPPING' : 'METROPOLIS IRON & FREIGHT'
          ),
          16
        );

        // North half: Walkable Secondary Brick Annex (West, clear of NE subway plaza!) + Freight Courtyard
        addHollowIndustrialHall(24.0, whH - 2.0, 18.0, -13.0, 0.14, -14.5, mats.darkBrick, [
          { face: 'S', offset: 0.0, width: 4.6, height: 3.8 },
          { face: 'E', offset: 0.0, width: 4.4, height: 3.8 },
        ]);
        addWindowsGrid(windowBatch, 24.0, whH - 2.0, 18.0, 0.14, rng, false, -13.0, -14.5, (_px, py) => py < 4.8);
        addRoofVentRow(-13.0, 0.14 + whH - 2.0 + 0.48, -14.5, 3, 6.5, false);
        // Furnished interior inside North Brick Annex
        addWarehouseShelfRack(-16.5, -21.2, 13.0, false, 0.16);
        addCrateStack(-19.5, -13.0, 2, 2, 2, 0.16);
        addInteriorPendantLamp(-13.0, 6.2, -14.5, 0.34, 16);
        addWaterTank(-17.0, 0.14 + whH - 1.5, -15.0);

        if (!hasSubwayExclusion) {
          addCrateStack(13.5, -15.5, 4, 3, 3);
          if (isAutoExport) {
            addStaticVintageCar(11.0, -6.5, Math.PI * 0.5, (col + row) % CAR_VARIANT_COUNT, 0.14);
            addStaticVintageCar(18.5, -6.5, Math.PI * 0.5, (col + row + 2) % CAR_VARIANT_COUNT, 0.14);
          } else {
            addSteelCoilAndBeamStack(13.5, -6.5, structSteelMat);
          }
        }
        addYardLightPole(-24.0, -2.5, 11.0);
        addYardLightPole(24.0, -2.5, 11.0);
      }
    }

    // =========================================================================
    // 4. OUTER STORAGE YARD BLOCKS (26 blocks wrapping West, North, East)
    // =========================================================================
    else {
      const side: 'west' | 'north' | 'east' =
        bx < INDUSTRIAL_MIN_BX ? 'west' : bx > INDUSTRIAL_MIN_BX + 7 ? 'east' : 'north';

      blockName =
        side === 'west'
          ? 'Metropolis Storage Yard · Ore & Coal Depot'
          : side === 'east'
            ? 'Metropolis Storage Yard · Auto & Fuel Depot'
            : 'Metropolis Storage Yard · Bulk Materials';

      // Gravel/dirt industrial yard surface inside block (skip overlap with subway stairwell!)
      if (!hasSubwayExclusion) {
        addBox(BLOCK_SIZE - 2.0, 0.04, BLOCK_SIZE - 2.0, 0, 0.15, 0, mats.yardDirt, 18);
      }

      // Perimeter Industrial Corrugated-Iron & Post Yard Fence with Wide Open Gates (12m openings on E/W/N/S)
      const fenceH = 2.6;
      const fHalf = 27.6;
      const addFenceSeg = (x0: number, z0: number, x1: number, z1: number) => {
        const dx = x1 - x0;
        const dz = z1 - z0;
        const len = Math.hypot(dx, dz);
        if (len < 1.0) return;
        const mx = (x0 + x1) * 0.5;
        const mz = (z0 + z1) * 0.5;
        const isEW = Math.abs(dx) >= Math.abs(dz);
        const w = isEW ? len : 0.24;
        const d = isEW ? 0.24 : len;
        addSolidBox(w, fenceH, d, mx, 0.14, mz, corrugatedRustMat, { refU: 6 });
        // Steel fence posts
        const steps = Math.max(2, Math.floor(len / 5.5));
        for (let i = 0; i <= steps; i++) {
          const t = i / steps;
          addBox(0.32, fenceH + 0.35, 0.32, x0 + dx * t, 0.14 + (fenceH + 0.35) * 0.5, z0 + dz * t, structSteelMat, 4);
        }
      };
      const addGatePillar = (gx: number, gz: number) => {
        addBox(0.55, 3.3, 0.55, gx, 0.14 + 1.65, gz, structSteelMat, 4);
        addBox(0.62, 0.42, 0.62, gx, 0.14 + 2.7, gz, mats.subwaySafetyYellow, 4);
        addBox(0.62, 0.42, 0.62, gx, 0.14 + 1.2, gz, mats.subwaySafetyYellow, 4);
      };
      // South fence (with wide truck gate; keep coal rail corridor open on bx=-29 bz=-8!)
      if (side === 'north' && isRailSpine) {
        addFenceSeg(-fHalf, fHalf, -12.0, fHalf);
        addFenceSeg(6.0, fHalf, fHalf, fHalf);
        addGatePillar(-12.0, fHalf);
        addGatePillar(6.0, fHalf);
      } else {
        addFenceSeg(-fHalf, fHalf, -7.0, fHalf);
        addFenceSeg(7.0, fHalf, fHalf, fHalf);
        addGatePillar(-7.0, fHalf);
        addGatePillar(7.0, fHalf);
      }
      // North fence (skipping NE subway plaza when present, plus central 14m gate)
      addFenceSeg(-fHalf, -fHalf, -7.0, -fHalf);
      if (!hasSubwayExclusion) {
        addFenceSeg(7.0, -fHalf, fHalf, -fHalf);
      }
      // West fence (with central 14m gate)
      addFenceSeg(-fHalf, -fHalf, -fHalf, -7.0);
      addFenceSeg(-fHalf, 7.0, -fHalf, fHalf);
      addGatePillar(-fHalf, -7.0);
      addGatePillar(-fHalf, 7.0);
      // East fence (with central 14m gate, avoiding NE subway plaza)
      if (!hasSubwayExclusion) {
        addFenceSeg(fHalf, -fHalf, fHalf, -7.0);
      }
      addFenceSeg(fHalf, 7.0, fHalf, fHalf);

      // Gatehouse + Concrete Truck Weighbridge Scale Deck on SW corner (skip on Coal Heap rail spine!)
      if (!(side === 'north' && isRailSpine)) {
        addSolidBox(6.2, 3.4, 4.8, -21.5, 0.14, 21.5, mats.darkBrick, { refU: 8 });
        addBox(6.8, 0.32, 5.4, -21.5, 3.7, 21.5, mats.sootConcrete, 8);
        addBox(1.8, 1.2, 0.14, -21.5, 2.0, 23.95, dimBulbMat, 4);
        addBox(
          6.0,
          1.1,
          0.16,
          -21.5,
          3.2,
          23.98,
          getFactorySignMat('STORAGE YARD', side.toUpperCase() + ' DEPOT', '#282522', '#e8dfc8', '#b85c2a'),
          8
        );
        // Walkable concrete truck weighbridge scale platform right alongside SW gatehouse!
        addBox(7.2, 0.12, 3.8, -13.2, 0.22, 21.5, blastSteelMat, 8);
        addBox(7.4, 0.08, 0.16, -13.2, 0.26, 19.62, mats.subwaySafetyYellow, 6);
        addBox(7.4, 0.08, 0.16, -13.2, 0.26, 23.38, mats.subwaySafetyYellow, 6);
      }

      const variant = Math.abs(hashCoords(seed, bx, bz, 919)) % 3;

      if (side === 'west') {
        // West Yards (adjacent to Steel Foundry): Massive Coal & Iron Ore Mounds + Gantry Crane + Steel Coils + Culverts/Spools
        addBulkMound(-11.0, -13.0, 19.0, 7.4, 15.0, variant === 0 ? ironOreMat : coalPileMat, 0);
        addBulkMound(-10.5, 8.0, 17.0, 6.2, 14.0, variant === 2 ? slagPileMat : ironOreMat, Math.PI * 0.5);
        addOverheadGantry(11.5, 11.5, 20.0, 20.0, 10.0, variant === 0 ? -3.0 : 4.0);
        addSteelCoilAndBeamStack(11.5, 11.5, structSteelMat);
        if (!hasSubwayExclusion) {
          addCrateStack(13.5, -14.5, 3, 3, 2);
          addCableSpoolsAndCulverts(22.5, -21.5);
        }
      } else if (side === 'east') {
        // East Yards (adjacent to Car Plant): Fuel Tank Farm + Export Crates + Overflow Finished Cars + Cable Spools
        if (variant === 0) {
          // Cylindrical Steel Oil / Fuel Tank Farm with concrete containment berm
          addSolidBox(22.0, 1.1, 22.0, -11.5, 0.14, -11.5, industrialConcreteMat, { refU: 10 });
          for (const [tx, tz] of [
            [-16.5, -16.5],
            [-6.5, -16.5],
            [-16.5, -6.5],
            [-6.5, -6.5],
          ]) {
            addCyl(3.9, 3.9, 10.5, 12, tx, 1.24 + 5.25, tz, tankWhiteMat);
            addCyl(3.9, 0.6, 0.7, 12, tx, 1.24 + 10.85, tz, structSteelMat);
            pushStaticPrismCaster(staticCasters, unitCyl10Occluder, cx, cz, 0, tx, 1.24 + 5.25, tz, 3.9, 10.5, 3.9);
            colliders.push(localBoxToWorldAABB(cx, cz, 0, tx, tz, 4.0, 4.0, 12.2, 0.14));
            skyObstacles.push(localBoxToWorldAABB(cx, cz, 0, tx, tz, 4.1, 4.1, 12.5, 0.14));
          }
          addCrateStack(13.0, 13.0, 4, 4, 3);
          addCableSpoolsAndCulverts(-17.5, 11.5);
        } else {
          // Export Crating & Overflow Finished Vehicle Staging Yard
          addCrateStack(-12.0, -13.0, 4, 4, 3);
          addCrateStack(-10.0, 10.0, 3, 3, 2);
          for (let ci = 0; ci < 3; ci++) {
            addStaticVintageCar(10.5 + ci * 5.2, 10.5, 0, (bx + bz + ci) % CAR_VARIANT_COUNT, 0.18);
            addStaticVintageCar(10.5 + ci * 5.2, 18.0, 0, (bx + bz + ci + 2) % CAR_VARIANT_COUNT, 0.18);
          }
        }
        if (!hasSubwayExclusion) {
          addSteelCoilAndBeamStack(13.0, -13.5, corrugatedRustMat);
          addCableSpoolsAndCulverts(21.5, -21.5);
        }
      } else {
        // North Yards (bz = -8): Keep bx = -29 west/center clear for Ground-Level Coal Heap & Conveyor Station!
        if (isRailSpine) {
          blockName = 'Metropolis Coal Heap · Conveyor Loading Station';
          // East side reserve coal mound & steel gantry cleanly clear of boarding platform (x <= +3.5)!
          addBulkMound(16.5, 11.5, 16.0, 6.4, 20.0, coalPileMat, 0);
          addOverheadGantry(16.0, -13.5, 16.0, 16.0, 10.0, 0);
          addSteelCoilAndBeamStack(16.0, -13.5, structSteelMat);
        } else {
          // Lumber Stacks, Aggregate Concrete Bunkers, Pipe Racks, Culverts & Storage Silos
          for (let li = 0; li < 3; li++) {
            addSolidBox(11.0, 2.8, 3.2, -13.5, 0.14, -18.0 + li * 5.2, lumberMat, { refU: 6 });
          }
          // 3-sided concrete slag/limestone bunker with heaped bulk pile
          addSolidBox(16.0, 3.2, 0.65, -11.5, 0.14, 18.5, industrialConcreteMat, { refU: 8 });
          addSolidBox(0.65, 3.2, 14.0, -19.2, 0.14, 11.5, industrialConcreteMat, { refU: 8 });
          addSolidBox(0.65, 3.2, 14.0, -3.8, 0.14, 11.5, industrialConcreteMat, { refU: 8 });
          addBulkMound(-11.5, 11.5, 14.2, 5.6, 12.6, variant === 1 ? coalPileMat : slagPileMat, 0);

          addCrateStack(13.5, 12.5, 4, 3, 3);
          if (!hasSubwayExclusion) {
            addCableSpoolsAndCulverts(1.0, -21.0);
            // Pair of vertical grain/cement/flux storage silos
            for (const sx of [9.5, 18.5]) {
              addCyl(3.4, 3.4, 15.0, 10, sx, 0.14 + 7.5, -14.5, tankWhiteMat);
              pushStaticPrismCaster(staticCasters, unitCyl10Occluder, cx, cz, 0, sx, 0.14 + 7.5, -14.5, 3.4, 15.0, 3.4);
              colliders.push(localBoxToWorldAABB(cx, cz, 0, sx, -14.5, 3.5, 3.5, 15.5, 0.14));
              skyObstacles.push(localBoxToWorldAABB(cx, cz, 0, sx, -14.5, 3.6, 3.6, 16.0, 0.14));
            }
          }
        }
      }

      addYardLightPole(-24.0, -24.0, 12.0);
      addYardLightPole(24.0, 24.0, 12.0);
    }

    // Perimeter streetlamps (strictly clear of streetcar clearance!)
    const lampSpots: ReadonlyArray<[number, number]> = [
      [-28.0, -28.0],
      [28.0, 28.0],
    ];
    for (let li = 0; li < lampSpots.length; li++) {
      const [lx, lz] = lampSpots[li];
      if (isPointInStreetcarClearance(cx + lx, cz + lz, 0.8)) continue;
      const lamp = buildStreetlamp(mats);
      lamp.position.set(lx, 0.14, lz);
      surfaceGroup.add(lamp);
      pushStaticPrismCaster(staticCasters, lampPoleOccluder, cx, cz, 0, lx, 2.94, lz);
      pushLightAnchor(lightAnchors, cx, cz, 0, lx, 5.8, lz, 0xd9a868, 0.42, 18, 1.95, bx * 3 + bz * 5 + li, false);
    }

    // Subway surface shadow casters
    if (hasSubway) {
      pushSubwaySurfaceCasters(staticCasters, cx, cz, 0);
    } else if (hasSouthSubwayEntry) {
      pushSouthSubwaySurfaceCasters(staticCasters, cx, cz);
    }

    // Bake all static industrial geometry by material into frugal draw calls
    const bakedParts = bakeGroupToParts(bakeGroup, (g) => g);
    for (let i = 0; i < bakedParts.length; i++) {
      const part = bakedParts[i];
      const mesh = new THREE.Mesh(part.geo, part.mat);
      mesh.renderOrder = part.renderOrder;
      mesh.receiveShadow = part.receiveShadow;
      surfaceGroup.add(mesh);
    }
    for (let i = 0; i < tmpGeos.length; i++) {
      tmpGeos[i].dispose();
    }
    if (carGroup.children.length > 0) {
      surfaceGroup.add(carGroup);
    }
    flushWindowBatch(surfaceGroup, windowBatch);

    const { mesh: shadowVolumeMesh, bounds: shadowVolumeBounds } = finalizeBlockShadowMesh(staticCasters);
    const surfaceOccluders: StaticOccluderRecord[] = [];
    for (let i = 0; i < staticCasters.length; i++) {
      surfaceOccluders.push(buildStaticOccluderRecord(staticCasters[i]));
    }

    let harborWalkable: HarborWalkableZone | undefined;
    if (floors.length > 0 || stairs.length > 0) {
      harborWalkable = {
        worldX: cx,
        worldZ: cz,
        minX: -BLOCK_SIZE * 0.5,
        maxX: BLOCK_SIZE * 0.5,
        minZ: -BLOCK_SIZE * 0.5,
        maxZ: BLOCK_SIZE * 0.5,
        floors,
        stairs,
      };
    }

    const half = GRID_STEP * 0.5;
    const maxY = role === 'foundry' ? 62 : 28;
    const boundingBox = new THREE.Box3(
      new THREE.Vector3(cx - half - 4, hasSubway ? -12 : -1, cz - half - 4),
      new THREE.Vector3(cx + half + 14, maxY, cz + half + 4)
    );

    return {
      key,
      bx,
      bz,
      kind: role === 'yard' ? 'industrial_yard' : 'industrial',
      name: blockName,
      group: blockGroup,
      surfaceGroup,
      undergroundGroup,
      boundingBox,
      colliders,
      skyObstacles,
      artifacts,
      subwayStation,
      southSubwayEntrance: hasSouthSubwayEntry ? new THREE.Vector3(cx + 13.1, 0, cz - 22.4) : undefined,
      harborWalkable,
      lightAnchors,
      rainShelters: rainShelters.length > 0 ? rainShelters : undefined,
      shadowVolumeMesh,
      shadowVolumeBounds,
      surfaceOccluders,
      undergroundOccluders: undergroundOccluders.length > 0 ? undergroundOccluders : undefined,
    };
  }

  return { buildIndustrialBlock };
}
