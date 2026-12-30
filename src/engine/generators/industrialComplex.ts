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
  WorldLadder,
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
  localRotatedBoxToWorldOBB,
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

  const { buildStreetlamp, placeStreetCrowdAndLetters } = streetProps;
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

  // Board-formed weathered architectural concrete (horizontal form seams, tie-rod dimples, soot weathering)
  const industrialConcreteMat = (() => {
    const [canvas, c] = makeCanvas(256, 256);
    c.fillStyle = '#6f6c64';
    c.fillRect(0, 0, 256, 256);
    for (let y = 0; y < 256; y += 32) {
      c.fillStyle = (y / 32) % 2 === 0 ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.045)';
      c.fillRect(0, y, 256, 32);
      c.fillStyle = 'rgba(20,18,16,0.28)';
      c.fillRect(0, y, 256, 2);
      // Concrete form tie-rod dimples
      for (let x = 24; x < 256; x += 64) {
        c.fillStyle = 'rgba(22,20,18,0.36)';
        c.beginPath();
        c.arc(x, y + 16, 3, 0, Math.PI * 2);
        c.fill();
      }
    }
    // Subtle aggregate grit & vertical rain-soot drips
    for (let i = 0; i < 420; i++) {
      const gx = (i * 73) % 256;
      const gy = (i * 131) % 256;
      c.fillStyle = i % 2 === 0 ? 'rgba(30,28,25,0.12)' : 'rgba(220,214,200,0.08)';
      c.fillRect(gx, gy, 2 + (i % 3), 2 + (i % 2));
    }
    for (let s = 0; s < 14; s++) {
      const sx = (s * 59) % 244;
      c.fillStyle = 'rgba(24,22,20,0.11)';
      c.fillRect(sx, 0, 6 + (s % 8), 80 + (s % 120));
    }
    const tex = regTex(new THREE.CanvasTexture(canvas));
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    return regMat(
      mats.applyDistanceFade(
        new THREE.MeshStandardMaterial({
          map: tex,
          roughness: 0.9,
          metalness: 0.05,
        })
      )
    );
  })();

  // Scored oil-stained factory concrete interior floor (expansion joints, trolley tracks, subtle oil grime)
  const factoryFloorMat = (() => {
    const [canvas, c] = makeCanvas(256, 256);
    c.fillStyle = '#535452';
    c.fillRect(0, 0, 256, 256);
    // Scored concrete expansion tile grid (64px tiles)
    for (let ty = 0; ty < 256; ty += 64) {
      for (let tx = 0; tx < 256; tx += 64) {
        c.fillStyle = ((tx + ty) / 64) % 2 === 0 ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.035)';
        c.fillRect(tx, ty, 64, 64);
      }
      c.fillStyle = 'rgba(14,14,15,0.42)';
      c.fillRect(0, ty, 256, 2);
      c.fillRect(ty, 0, 2, 256);
    }
    // Subtle dark grease smudges & worn concrete speckle
    for (let i = 0; i < 24; i++) {
      const ox = (i * 67 + 19) % 240;
      const oy = (i * 97 + 31) % 240;
      const r = 10 + (i % 18);
      const grad = c.createRadialGradient(ox, oy, 2, ox, oy, r);
      grad.addColorStop(0, 'rgba(18,16,14,0.28)');
      grad.addColorStop(1, 'rgba(18,16,14,0)');
      c.fillStyle = grad;
      c.beginPath();
      c.arc(ox, oy, r, 0, Math.PI * 2);
      c.fill();
    }
    for (let i = 0; i < 500; i++) {
      c.fillStyle = i % 3 === 0 ? 'rgba(20,20,20,0.14)' : 'rgba(210,206,196,0.06)';
      c.fillRect((i * 83) % 256, (i * 149) % 256, 2, 2);
    }
    const tex = regTex(new THREE.CanvasTexture(canvas));
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    return regMat(
      mats.applyDistanceFade(
        new THREE.MeshStandardMaterial({
          map: tex,
          roughness: 0.84,
          metalness: 0.1,
        })
      )
    );
  })();

  // Riveted plate steel (blast furnaces, stamping presses, turbines, heavy machinery)
  const blastSteelMat = (() => {
    const [canvas, c] = makeCanvas(256, 256);
    c.fillStyle = '#2d3137';
    c.fillRect(0, 0, 256, 256);
    for (let py = 0; py < 256; py += 64) {
      c.fillStyle = 'rgba(10,12,14,0.52)';
      c.fillRect(0, py, 256, 3);
      c.fillStyle = 'rgba(200,210,220,0.07)';
      c.fillRect(0, py + 3, 256, 2);
      for (let px = 8; px < 256; px += 16) {
        c.fillStyle = 'rgba(155,165,175,0.22)';
        c.fillRect(px, py + 8, 3, 3);
        c.fillRect(px, py + 54, 3, 3);
      }
    }
    for (let px = 0; px < 256; px += 128) {
      c.fillStyle = 'rgba(10,12,14,0.45)';
      c.fillRect(px, 0, 3, 256);
    }
    // Subtle dark oil & rust patina streaks
    for (let i = 0; i < 16; i++) {
      c.fillStyle = i % 2 === 0 ? 'rgba(110,56,30,0.14)' : 'rgba(10,10,12,0.18)';
      c.fillRect((i * 53) % 240, (i * 89) % 220, 12 + (i % 14), 28 + (i % 24));
    }
    const tex = regTex(new THREE.CanvasTexture(canvas));
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    return regMat(
      mats.applyDistanceFade(
        new THREE.MeshStandardMaterial({
          map: tex,
          roughness: 0.66,
          metalness: 0.56,
        })
      )
    );
  })();

  // Industrial framed steel sliding bay door with frosted upper transom panes & diagonal steel bracing
  const bayDoorMat = (() => {
    const [canvas, c] = makeCanvas(256, 256);
    c.fillStyle = '#3b4248';
    c.fillRect(0, 0, 256, 256);
    // Vertical steel panel ribs
    for (let x = 14; x < 242; x += 12) {
      c.fillStyle = 'rgba(14,16,18,0.34)';
      c.fillRect(x, 12, 3, 232);
      c.fillStyle = 'rgba(220,226,232,0.06)';
      c.fillRect(x + 3, 12, 2, 232);
    }
    // Outer heavy riveted steel door frame & middle lock rail
    c.strokeStyle = '#23282d';
    c.lineWidth = 14;
    c.strokeRect(7, 7, 242, 242);
    c.fillStyle = '#262b30';
    c.fillRect(10, 114, 236, 14);
    // Upper row of 4 frosted industrial wired-glass transom panes
    for (let pi = 0; pi < 4; pi++) {
      const gx = 24 + pi * 54;
      c.fillStyle = '#5c6666';
      c.fillRect(gx, 28, 44, 68);
      c.fillStyle = 'rgba(218,196,148,0.22)';
      c.fillRect(gx + 3, 31, 38, 62);
      c.strokeStyle = '#252a2f';
      c.lineWidth = 3;
      c.strokeRect(gx, 28, 44, 68);
      c.beginPath();
      c.moveTo(gx + 22, 28);
      c.lineTo(gx + 22, 96);
      c.moveTo(gx, 62);
      c.lineTo(gx + 44, 62);
      c.stroke();
    }
    // Lower rust & grime splash along door kickplate
    c.fillStyle = 'rgba(98,52,28,0.34)';
    c.fillRect(14, 206, 228, 36);
    c.fillStyle = '#c9a038';
    c.fillRect(14, 232, 228, 8);
    const tex = regTex(new THREE.CanvasTexture(canvas));
    tex.colorSpace = THREE.SRGBColorSpace;
    return regMat(
      mats.applyDistanceFade(
        new THREE.MeshStandardMaterial({
          map: tex,
          roughness: 0.72,
          metalness: 0.44,
        })
      )
    );
  })();

  // Yellow & Black diagonal industrial safety hazard chevron striping
  const hazardStripeMat = (() => {
    const [canvas, c] = makeCanvas(128, 128);
    c.fillStyle = '#c49622';
    c.fillRect(0, 0, 128, 128);
    c.fillStyle = '#1e2022';
    for (let i = -128; i < 256; i += 32) {
      c.beginPath();
      c.moveTo(i, 0);
      c.lineTo(i + 16, 0);
      c.lineTo(i - 112, 128);
      c.lineTo(i - 128, 128);
      c.closePath();
      c.fill();
    }
    const tex = regTex(new THREE.CanvasTexture(canvas));
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    return regMat(
      mats.applyDistanceFade(
        new THREE.MeshStandardMaterial({
          map: tex,
          roughness: 0.74,
          metalness: 0.14,
        })
      )
    );
  })();

  // 1930s Industrial Brass/Bakelite Pressure Gauge & Electrical Switchboard Control Panel
  const gaugePanelMat = (() => {
    const [canvas, c] = makeCanvas(256, 128);
    c.fillStyle = '#202428';
    c.fillRect(0, 0, 256, 128);
    c.strokeStyle = '#484e54';
    c.lineWidth = 4;
    c.strokeRect(4, 4, 248, 120);
    // 3 Analog pressure/voltage dials with needles
    for (let i = 0; i < 3; i++) {
      const gx = 48 + i * 80;
      const gy = 48;
      c.fillStyle = '#b49244';
      c.beginPath();
      c.arc(gx, gy, 24, 0, Math.PI * 2);
      c.fill();
      c.fillStyle = '#d9cfa8';
      c.beginPath();
      c.arc(gx, gy, 19, 0, Math.PI * 2);
      c.fill();
      c.strokeStyle = '#1b1d1f';
      c.lineWidth = 2;
      c.beginPath();
      c.moveTo(gx, gy);
      c.lineTo(gx + Math.cos(-0.9 + i * 0.7) * 14, gy + Math.sin(-0.9 + i * 0.7) * 14);
      c.stroke();
    }
    // Lower row of toggle switches & red/amber indicator lamps
    for (let i = 0; i < 6; i++) {
      const sx = 32 + i * 38;
      c.fillStyle = i % 3 === 0 ? '#c43e22' : '#c89b3c';
      c.beginPath();
      c.arc(sx, 96, 6, 0, Math.PI * 2);
      c.fill();
      c.fillStyle = '#6c7278';
      c.fillRect(sx - 3, 106, 6, 10);
    }
    const tex = regTex(new THREE.CanvasTexture(canvas));
    tex.colorSpace = THREE.SRGBColorSpace;
    return regMat(
      mats.applyDistanceFade(
        new THREE.MeshStandardMaterial({
          map: tex,
          emissive: 0x3b2c14,
          emissiveMap: tex,
          emissiveIntensity: 0.24,
          roughness: 0.48,
          metalness: 0.36,
        })
      )
    );
  })();

  // Glossy Dark Iridescent Motor / Machine Oil Spill Puddle (soft organic edges, polygonOffset prevents all Z-fighting!)
  const oilSpillMat = (() => {
    const [canvas, c] = makeCanvas(256, 256);
    c.clearRect(0, 0, 256, 256);
    // Multi-lobed organic dark oil puddle base
    const lobes: ReadonlyArray<[number, number, number]> = [
      [128, 128, 84],
      [86, 104, 52],
      [172, 144, 58],
      [114, 174, 46],
      [158, 92, 42],
      [76, 152, 34],
    ];
    for (const [lx, ly, lr] of lobes) {
      const g = c.createRadialGradient(lx, ly, lr * 0.22, lx, ly, lr);
      g.addColorStop(0, 'rgba(10, 10, 12, 0.94)');
      g.addColorStop(0.68, 'rgba(16, 14, 18, 0.86)');
      g.addColorStop(0.9, 'rgba(26, 22, 20, 0.42)');
      g.addColorStop(1, 'rgba(20, 18, 16, 0.0)');
      c.fillStyle = g;
      c.beginPath();
      c.arc(lx, ly, lr, 0, Math.PI * 2);
      c.fill();
    }
    // Subtle iridescent petroleum rainbow sheen rings inside the puddle
    const sheen = c.createRadialGradient(118, 120, 8, 128, 128, 64);
    sheen.addColorStop(0, 'rgba(54, 96, 112, 0.26)');
    sheen.addColorStop(0.45, 'rgba(98, 48, 108, 0.22)');
    sheen.addColorStop(0.78, 'rgba(116, 94, 44, 0.16)');
    sheen.addColorStop(1, 'rgba(0, 0, 0, 0)');
    c.fillStyle = sheen;
    c.beginPath();
    c.arc(128, 128, 66, 0, Math.PI * 2);
    c.fill();
    // Tiny stray oil droplets around puddle edge
    for (const [dx, dy, dr] of [
      [42, 122, 9],
      [212, 112, 10],
      [148, 212, 8],
      [96, 52, 7],
    ] as const) {
      const dg = c.createRadialGradient(dx, dy, 1, dx, dy, dr);
      dg.addColorStop(0, 'rgba(12, 12, 14, 0.88)');
      dg.addColorStop(1, 'rgba(12, 12, 14, 0)');
      c.fillStyle = dg;
      c.beginPath();
      c.arc(dx, dy, dr, 0, Math.PI * 2);
      c.fill();
    }
    const tex = regTex(new THREE.CanvasTexture(canvas));
    tex.colorSpace = THREE.SRGBColorSpace;
    return regMat(
      mats.applyDistanceFade(
        new THREE.MeshStandardMaterial({
          map: tex,
          transparent: true,
          depthWrite: false,
          roughness: 0.08,
          metalness: 0.78,
          polygonOffset: true,
          polygonOffsetFactor: -2,
          polygonOffsetUnits: -2,
        })
      )
    );
  })();

  const structSteelMat = regMat(
    mats.applyDistanceFade(
      new THREE.MeshStandardMaterial({
        color: 0x353b42,
        roughness: 0.72,
        metalness: 0.52,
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

  // Cached painted factory & warehouse fascia signage
  const signCache = new Map<string, THREE.MeshStandardMaterial>();
  const getFactorySignMat = (
    title: string,
    subtitle: string,
    bg = '#242930',
    fg = '#ece4ce',
    accent = '#c45b2c'
  ): THREE.MeshStandardMaterial => {
    const k = `${title}|${subtitle}|${bg}|${accent}`;
    const existing = signCache.get(k);
    if (existing) return existing;
    const [canvas, c] = makeCanvas(768, 192);
    c.fillStyle = bg;
    c.fillRect(0, 0, 768, 192);
    // Double industrial painted border & corner rivet bolts
    c.strokeStyle = accent;
    c.lineWidth = 8;
    c.strokeRect(8, 8, 752, 176);
    c.strokeStyle = 'rgba(236,228,206,0.38)';
    c.lineWidth = 2;
    c.strokeRect(19, 19, 730, 154);
    c.fillStyle = 'rgba(20,22,26,0.65)';
    for (const rx of [28, 740]) {
      for (const ry of [28, 164]) {
        c.beginPath();
        c.arc(rx, ry, 4.5, 0, Math.PI * 2);
        c.fill();
      }
    }
    c.fillStyle = fg;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.font = 'bold 52px "Cinzel", Georgia, serif';
    c.fillText(title, 384, 72, 688);
    c.fillStyle = '#d4c8ae';
    c.font = '600 26px sans-serif';
    c.fillText(subtitle, 384, 136, 688);
    const tex = regTex(new THREE.CanvasTexture(canvas));
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    const mat = regMat(
      mats.applyDistanceFade(
        new THREE.MeshStandardMaterial({
          map: tex,
          roughness: 0.68,
          metalness: 0.14,
          emissive: 0x453928,
          emissiveMap: tex,
          emissiveIntensity: 0.3,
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
    const ladders: WorldLadder[] = [];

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

    // Unit-UV box helper (0..1 per face) for non-tiling painted signage & instrument panels
    const addSignBox = (
      w: number,
      h: number,
      d: number,
      px: number,
      py: number,
      pz: number,
      mat: THREE.Material,
      rx = 0,
      ry = 0,
      rz = 0
    ) => {
      const g = new THREE.BoxGeometry(w, h, d);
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
     * real open doorways (with steel jamb frames, hazard bumper strips, overhead sliding roller
     * rails, smart non-overlapping slid-aside bay doors, matching colliders & watertight shadow
     * casters), exposed overhead steel roof trusses, scored oil-stained concrete floor & rain shelter.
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
      opts?: { floorY?: number; refU?: number; trussCount?: number; eastRoofFlush?: boolean }
    ) => {
      const thick = 0.56;
      const floorY = opts?.floorY ?? 0.2;
      const refU = opts?.refU ?? 14;
      const halfW = w * 0.5;
      const halfD = d * 0.5;

      // Exact-height scored concrete floor slab nested cleanly inside structural walls (ZERO wall/sidewalk coplanar!)
      const slabH = Math.max(0.06, floorY - 0.14);
      addBox(w - thick * 1.4, slabH, d - thick * 1.4, px, floorY - slabH * 0.5, pz, factoryFloorMat, 12);
      floors.push({
        minX: px - halfW + thick * 0.45,
        maxX: px + halfW - thick * 0.45,
        minZ: pz - halfD + thick * 0.45,
        maxZ: pz + halfD - thick * 0.45,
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
          // Foundation sill / flush steel doorway threshold plate
          if (floorY > yBase + 0.12) {
            emitSeg(d0, d1, yBase, floorY - 0.04);
          }
          const dm = (d0 + d1) * 0.5;
          const wallCenterX = isNS ? px + dm : px + (face === 'E' ? halfW - thick * 0.5 : -halfW + thick * 0.5);
          const wallCenterZ = isNS ? pz + (face === 'S' ? halfD - thick * 0.5 : -halfD + thick * 0.5) : pz + dm;
          const outSgn = face === 'E' || face === 'S' ? 1 : -1;
          const outFaceCoord = isNS ? pz + outSgn * halfD : px + outSgn * halfW;

          // Flush steel doorway threshold sill plate bridging exterior to interior floor
          addBox(
            isNS ? dr.width - 0.08 : thick + 0.04,
            0.05,
            isNS ? thick + 0.04 : dr.width - 0.08,
            wallCenterX,
            floorY - 0.02,
            wallCenterZ,
            blastSteelMat,
            4
          );

          // Left & right steel doorway jamb channels + yellow/black hazard bumper strips along lower jambs
          const jambH = doorTop - floorY;
          for (const edgeT of [d0 + 0.07, d1 - 0.07]) {
            const jx = isNS ? px + edgeT : wallCenterX;
            const jz = isNS ? wallCenterZ : pz + edgeT;
            addBox(
              isNS ? 0.14 : thick + 0.08,
              jambH,
              isNS ? thick + 0.08 : 0.14,
              jx,
              floorY + jambH * 0.5,
              jz,
              structSteelMat,
              4
            );
            // Yellow/black safety hazard bumper strip on outer lower jamb (proud of wall face, zero coplanar!)
            addBox(
              isNS ? 0.18 : 0.08,
              Math.min(1.65, jambH * 0.5),
              isNS ? 0.08 : 0.18,
              isNS ? jx : outFaceCoord + outSgn * 0.05,
              floorY + Math.min(0.82, jambH * 0.25),
              isNS ? outFaceCoord + outSgn * 0.05 : jz,
              hazardStripeMat,
              2
            );
          }

          // Heavy steel I-beam lintel proud of wall faces (zero coplanar with wall header!)
          addBox(
            isNS ? dr.width + 0.56 : thick + 0.16,
            0.34,
            isNS ? thick + 0.16 : dr.width + 0.56,
            wallCenterX,
            doorTop + 0.14,
            wallCenterZ,
            structSteelMat,
            6
          );

          // Smart slid-open framed steel bay door leaf + overhead steel roller track (auto-picks clear side!)
          const panelW = dr.width * 0.9;
          const nextD0 = i + 1 < wallDoors.length ? wallDoors[i + 1].offset - wallDoors[i + 1].width * 0.5 : span * 0.5;
          const prevD1 = i > 0 ? wallDoors[i - 1].offset + wallDoors[i - 1].width * 0.5 : -span * 0.5;
          const rightClear = nextD0 - d1 >= panelW + 0.35;
          const leftClear = d0 - prevD1 >= panelW + 0.35;
          const slideDir = rightClear ? 1 : leftClear ? -1 : 0;

          if (slideDir !== 0) {
            const panelCenterT = slideDir === 1 ? d1 + panelW * 0.5 + 0.12 : d0 - panelW * 0.5 - 0.12;
            const trackSpan = dr.width + panelW + 0.45;
            const trackCenterT = slideDir === 1 ? dm + panelW * 0.5 + 0.06 : dm - panelW * 0.5 - 0.06;
            const proudDist = 0.22;
            const pwx = isNS ? px + panelCenterT : outFaceCoord + outSgn * proudDist;
            const pwz = isNS ? outFaceCoord + outSgn * proudDist : pz + panelCenterT;
            const twx = isNS ? px + trackCenterT : outFaceCoord + outSgn * (proudDist + 0.02);
            const twz = isNS ? outFaceCoord + outSgn * (proudDist + 0.02) : pz + trackCenterT;
            const doorH = dr.height - 0.12;

            // Overhead horizontal steel sliding-door roller rail beam
            addBox(
              isNS ? trackSpan : 0.14,
              0.18,
              isNS ? 0.14 : trackSpan,
              twx,
              doorTop + 0.22,
              twz,
              blastSteelMat,
              6
            );
            // Textured ribbed steel sliding bay door leaf (cleanly proud of outer wall — ZERO coplanar!)
            addBox(
              isNS ? panelW : 0.14,
              doorH,
              isNS ? 0.14 : panelW,
              pwx,
              floorY + doorH * 0.5 + 0.02,
              pwz,
              bayDoorMat,
              panelW
            );
            // Twin steel roller trolley straps hanging door leaf from overhead track
            for (const sgnH of [-0.34, 0.34]) {
              const ht = panelCenterT + sgnH * panelW;
              addBox(
                isNS ? 0.14 : 0.18,
                0.44,
                isNS ? 0.18 : 0.14,
                isNS ? px + ht : pwx,
                doorTop + 0.06,
                isNS ? pwz : pz + ht,
                structSteelMat,
                2
              );
            }
          }
          cursor = Math.max(cursor, d1);
        }
        if (cursor < span * 0.5) emitSeg(cursor, span * 0.5, yBase, yBase + h);
      };

      buildPiercedWall('N');
      buildPiercedWall('S');
      buildPiercedWall('E');
      buildPiercedWall('W');

      // Solid roof slab (flushed cleanly on East edge when attached to an open East casting/assembly bay!)
      const roofY = yBase + h;
      const roofOverE = opts?.eastRoofFlush ? 0.0 : 0.3;
      const roofW = w + 0.3 + roofOverE;
      const roofCx = px + (roofOverE - 0.3) * 0.5;
      addBox(roofW, 0.48, d + 0.6, roofCx, roofY + 0.24, pz, mats.tarPaperRoof, 12);
      pushStaticBoxCaster(staticCasters, cx, cz, 0, roofCx, roofY + 0.24, pz, roofW - 0.1, 0.55, d + 0.4);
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

    const addSmokestack = (
      px: number,
      pz: number,
      rBot: number,
      rTop: number,
      h: number,
      brick: boolean,
      ladderFace: 'N' | 'S' | 'E' | 'W' = 'W',
      stackTag = 'stack'
    ) => {
      // Heavy concrete/brick square plinth (y = 0.14..3.34)
      const yBase = 0.14;
      const baseH = 3.2;
      const plinthHalf = rBot * 1.2;
      addSolidBox(plinthHalf * 2, baseH, plinthHalf * 2, px, yBase, pz, brick ? mats.darkBrick : industrialConcreteMat, {
        refU: 8,
        addSky: true,
      });
      const shaftBotY = yBase + baseH;
      const shaftH = h - baseH;
      const shaftCy = shaftBotY + shaftH * 0.5;
      addCyl(rTop, rBot, shaftH, 12, px, shaftCy, pz, brick ? mats.darkBrick : blastSteelMat);
      // Reinforcing iron bands & flared soot-blackened rim crown
      for (let f = 0.22; f <= 0.88; f += 0.22) {
        const rr = THREE.MathUtils.lerp(rBot, rTop, f) + 0.08;
        addCyl(rr, rr, 0.32, 12, px, shaftBotY + shaftH * f, pz, structSteelMat);
      }
      addCyl(rTop + 0.28, rTop + 0.06, 0.85, 12, px, yBase + h - 0.35, pz, mats.sootConcrete);

      // Upper 360° cantilevered steel inspection catwalk gallery just below the flared crown rim
      const deckY = yBase + h - 2.2;
      const fDeck = THREE.MathUtils.clamp((deckY - shaftBotY) / shaftH, 0, 1);
      const rShaftDeck = THREE.MathUtils.lerp(rBot, rTop, fDeck);
      const rDeckOut = rShaftDeck + 2.05;
      const rRail = rDeckOut - 0.05;

      const isNS = ladderFace === 'N' || ladderFace === 'S';
      const out = ladderFace === 'E' || ladderFace === 'S' ? 1 : -1;
      const nx = isNS ? 0 : out;
      const nz = isNS ? out : 0;
      const tx = isNS ? 1 : 0;
      const tz = isNS ? 0 : 1;
      const kGate = ladderFace === 'E' ? 0 : ladderFace === 'S' ? 3 : ladderFace === 'W' ? 6 : 9;

      // Single-piece 330° 12-sided annular steel catwalk deck (zero coplanars, crisp 30° open ladder hatch at kGate!)
      const deckShape = new THREE.Shape();
      for (let si = 0; si <= 11; si++) {
        const a = (kGate + 0.5 + si) * (Math.PI / 6);
        const x = Math.cos(a) * rDeckOut;
        const y = Math.sin(a) * rDeckOut;
        if (si === 0) deckShape.moveTo(x, y);
        else deckShape.lineTo(x, y);
      }
      for (let si = 11; si >= 0; si--) {
        const a = (kGate + 0.5 + si) * (Math.PI / 6);
        deckShape.lineTo(Math.cos(a) * (rShaftDeck - 0.08), Math.sin(a) * (rShaftDeck - 0.08));
      }
      deckShape.closePath();
      const deckGeo = new THREE.ExtrudeGeometry(deckShape, { depth: 0.14, bevelEnabled: false });
      deckGeo.rotateX(Math.PI * 0.5); // maps (sx, sy, 0..0.14) -> (sx, 0..-0.14, sy), preserving CCW outward winding!
      tmpGeos.push(deckGeo);
      const deckMesh = new THREE.Mesh(deckGeo, structSteelMat);
      deckMesh.position.set(px, deckY, pz);
      deckMesh.receiveShadow = true;
      bakeGroup.add(deckMesh);

      // 12 radial steel knee-brace corbel brackets supporting the catwalk deck from the chimney shaft
      for (let k = 0; k < 12; k++) {
        const a = (k + 0.5) * (Math.PI / 6);
        const cosA = Math.cos(a);
        const sinA = Math.sin(a);
        const brIn = rShaftDeck - 0.06;
        const brOut = rDeckOut - 0.14;
        const brSpan = brOut - brIn;
        const brDrop = 1.25;
        const brLen = Math.hypot(brSpan, brDrop);
        const brMidR = (brIn + brOut) * 0.5;
        const brPitch = Math.atan2(brDrop, brSpan);
        const bg = new THREE.BoxGeometry(brLen, 0.08, 0.08);
        bg.rotateZ(brPitch);
        bg.rotateY(-a);
        tmpGeos.push(bg);
        const bm = new THREE.Mesh(bg, structSteelMat);
        bm.position.set(px + cosA * brMidR, deckY - 0.14 - brDrop * 0.5, pz + sinA * brMidR);
        bm.receiveShadow = true;
        bakeGroup.add(bm);
      }

      // Yellow safety coaming stripes flanking both radial edges of the 30° ladder hatch (proud of deckY -> zero coplanar!)
      for (const edgeOff of [-0.5, 0.5] as const) {
        const aEdge = (kGate + edgeOff) * (Math.PI / 6);
        const stripLen = rDeckOut - rShaftDeck - 0.14;
        const stripMidR = (rShaftDeck + rDeckOut) * 0.5;
        const tanOff = edgeOff > 0 ? 0.06 : -0.06;
        addBox(
          stripLen,
          0.03,
          0.11,
          px + Math.cos(aEdge) * stripMidR - Math.sin(aEdge) * tanOff,
          deckY + 0.015,
          pz + Math.sin(aEdge) * stripMidR + Math.cos(aEdge) * tanOff,
          mats.subwaySafetyYellow,
          2,
          0,
          -aEdge,
          0
        );
      }

      // Full 360° 12-sided steel perimeter safety railing around the outer catwalk edge
      for (let k = 0; k < 12; k++) {
        const a0 = (k - 0.5) * (Math.PI / 6);
        const a1 = (k + 0.5) * (Math.PI / 6);
        const x0 = px + rRail * Math.cos(a0);
        const z0 = pz + rRail * Math.sin(a0);
        const x1 = px + rRail * Math.cos(a1);
        const z1 = pz + rRail * Math.sin(a1);
        const mx = (x0 + x1) * 0.5;
        const mz = (z0 + z1) * 0.5;
        const segLen = Math.hypot(x1 - x0, z1 - z0);
        const ry = Math.atan2(-(z1 - z0), x1 - x0);
        addBox(segLen, 0.055, 0.055, mx, deckY + 1.02, mz, structSteelMat, 2, 0, ry, 0);
        addBox(segLen, 0.045, 0.045, mx, deckY + 0.52, mz, structSteelMat, 2, 0, ry, 0);
        addBox(0.055, 1.02, 0.055, x0, deckY + 0.51, z0, structSteelMat, 2);
        colliders.push(
          localRotatedBoxToWorldOBB(cx + mx, cz + mz, ry, 0, 0, segLen * 0.5, 0.06, deckY + 1.35, deckY - 0.1)
        );
      }

      // Tapered climbable caged steel chimney ladder hugging the shaft from ground pad up through the catwalk hatch!
      const rLadBot = plinthHalf + 0.16;
      const rLadTop = rShaftDeck + 0.24;
      const ladSpanY = deckY - yBase;
      const ladDr = rLadTop - rLadBot;
      const ladRailLen = Math.hypot(ladDr, ladSpanY);
      const ladTiltRx = isNS ? Math.atan2(nz * ladDr, ladSpanY) : 0;
      const ladTiltRz = isNS ? 0 : -Math.atan2(nx * ladDr, ladSpanY);
      const ladMidR = (rLadBot + rLadTop) * 0.5;
      const railHalf = 0.28;

      // Twin tapered vertical side rails + upper hatch grab handles anchored cleanly into the upper chimney wall
      for (const sgn of [-1, 1] as const) {
        addBox(
          0.06,
          ladRailLen,
          0.06,
          px + nx * ladMidR + tx * sgn * railHalf,
          yBase + ladSpanY * 0.5,
          pz + nz * ladMidR + tz * sgn * railHalf,
          structSteelMat,
          2,
          ladTiltRx,
          0,
          ladTiltRz
        );
        // Vertical grab-handle extensions above deckY + inward tie-back bars into the brick shaft (leaving catwalk sides 100% open!)
        addBox(
          0.06,
          1.05,
          0.06,
          px + nx * rLadTop + tx * sgn * railHalf,
          deckY + 0.525,
          pz + nz * rLadTop + tz * sgn * railHalf,
          structSteelMat,
          2
        );
        const tieLen = rLadTop - rShaftDeck + 0.12;
        addBox(
          isNS ? 0.055 : tieLen,
          0.055,
          isNS ? tieLen : 0.055,
          px + nx * (rLadTop - tieLen * 0.5) + tx * sgn * railHalf,
          deckY + 1.02,
          pz + nz * (rLadTop - tieLen * 0.5) + tz * sgn * railHalf,
          structSteelMat,
          2
        );
      }

      // Steel ladder rungs every 0.40m locked cleanly onto the tapered side rails
      for (let ry = yBase + 0.42; ry <= deckY - 0.08; ry += 0.40) {
        const f = (ry - yBase) / ladSpanY;
        const rAtY = THREE.MathUtils.lerp(rLadBot, rLadTop, f);
        addBox(
          isNS ? railHalf * 2 : 0.045,
          0.045,
          isNS ? 0.045 : railHalf * 2,
          px + nx * rAtY,
          ry,
          pz + nz * rAtY,
          structSteelMat,
          2
        );
      }

      // Horizontal wall standoff anchor brackets every 3.4m tying rails into plinth & tapered shaft
      for (let by = yBase + 1.8; by <= deckY - 0.4; by += 3.4) {
        const f = (by - yBase) / ladSpanY;
        const rAtY = THREE.MathUtils.lerp(rLadBot, rLadTop, f);
        const rWallAtY =
          by <= shaftBotY
            ? plinthHalf
            : THREE.MathUtils.lerp(rBot, rTop, THREE.MathUtils.clamp((by - shaftBotY) / shaftH, 0, 1));
        const bLen = Math.max(0.18, rAtY - rWallAtY + 0.12);
        for (const sgn of [-1, 1] as const) {
          addBox(
            isNS ? 0.05 : bLen,
            0.05,
            isNS ? bLen : 0.05,
            px + nx * (rAtY - bLen * 0.5) + tx * sgn * railHalf,
            by,
            pz + nz * (rAtY - bLen * 0.5) + tz * sgn * railHalf,
            structSteelMat,
            2
          );
        }
      }

      // Open-back tapered yellow safety cage hoops + 3 tapered vertical cage stringers (terminating cleanly beneath catwalk deck!)
      const cageHalf = 0.44;
      const cageDepth = 0.72;
      const cageBotY = yBase + 2.8;
      const cageTopY = deckY - 0.22;
      if (cageTopY > cageBotY + 1.0) {
        for (let hy = cageBotY; hy <= cageTopY + 0.05; hy += 1.85) {
          const f = (hy - yBase) / ladSpanY;
          const rAtY = THREE.MathUtils.lerp(rLadBot, rLadTop, f);
          for (const sgn of [-1, 1] as const) {
            addBox(
              isNS ? 0.045 : cageDepth,
              0.045,
              isNS ? cageDepth : 0.045,
              px + nx * (rAtY + cageDepth * 0.5) + tx * sgn * cageHalf,
              hy,
              pz + nz * (rAtY + cageDepth * 0.5) + tz * sgn * cageHalf,
              mats.subwaySafetyYellow,
              2
            );
          }
          addBox(
            isNS ? cageHalf * 2 + 0.045 : 0.045,
            0.045,
            isNS ? 0.045 : cageHalf * 2 + 0.045,
            px + nx * (rAtY + cageDepth),
            hy,
            pz + nz * (rAtY + cageDepth),
            mats.subwaySafetyYellow,
            2
          );
        }
        const fBot = (cageBotY - yBase) / ladSpanY;
        const fTop = (cageTopY - yBase) / ladSpanY;
        const rCageMid = THREE.MathUtils.lerp(rLadBot, rLadTop, (fBot + fTop) * 0.5) + cageDepth;
        const cageSpanY = cageTopY - cageBotY;
        const cageStrLen = Math.hypot(ladDr * (fTop - fBot), cageSpanY);
        for (const tOff of [-cageHalf, 0, cageHalf]) {
          addBox(
            0.04,
            cageStrLen,
            0.04,
            px + nx * rCageMid + tx * tOff,
            (cageBotY + cageTopY) * 0.5,
            pz + nz * rCageMid + tz * tOff,
            structSteelMat,
            2,
            ladTiltRx,
            0,
            ladTiltRz
          );
        }
      }

      // Walkable catwalk floor & tapered two-tier shaft colliders (inscribed core at deckY so corners never protrude past brick!)
      floors.push({ minX: px - rDeckOut, maxX: px + rDeckOut, minZ: pz - rDeckOut, maxZ: pz + rDeckOut, y: deckY });
      colliders.push(localBoxToWorldAABB(cx, cz, 0, px, pz, rBot * 1.05, rBot * 1.05, deckY - 0.35, yBase));
      const upperCoreHalf = rShaftDeck * 0.70; // corner radius = 0.70 * sqrt(2) = 0.99 * rShaftDeck (strictly inside brick!)
      colliders.push(localRotatedBoxToWorldOBB(cx + px, cz + pz, 0, 0, 0, upperCoreHalf, upperCoreHalf, yBase + h + 0.5, deckY - 0.14));
      colliders.push(localRotatedBoxToWorldOBB(cx + px, cz + pz, Math.PI * 0.25, 0, 0, upperCoreHalf, upperCoreHalf, yBase + h + 0.5, deckY - 0.14));

      // Watertight tapered prism shadow caster for chimney shaft + annular crown deck caster
      pushStaticPrismCaster(staticCasters, unitTaperStackOccluder, cx, cz, 0, px, shaftCy, pz, rBot, shaftH, rBot);
      pushStaticPrismCaster(staticCasters, unitCyl10Occluder, cx, cz, 0, px, deckY - 0.07, pz, rDeckOut, 0.14, rDeckOut);
      skyObstacles.push(localBoxToWorldAABB(cx, cz, 0, px, pz, rBot * 1.15, rBot * 1.15, yBase + h, yBase));
      skyObstacles.push(localBoxToWorldAABB(cx, cz, 0, px, pz, rDeckOut + 0.25, rDeckOut + 0.25, yBase + h + 0.5, deckY - 1.2));

      // Register climbable tapered chimney WorldLadder (dismounting 30° tangentially into the center of the solid steel gallery!)
      const aTop = kGate * (Math.PI / 6) + (30 * Math.PI) / 180;
      const rTopSpot = rShaftDeck + 0.92;
      ladders.push({
        id: `ind_chimney_${bx}_${bz}_${stackTag}`,
        label: `Industrial Smokestack (${Math.round(h)}m)`,
        bottomX: cx + px + nx * (rLadBot + 1.15),
        bottomY: yBase,
        bottomZ: cz + pz + nz * (rLadBot + 1.15),
        topX: cx + px + Math.cos(aTop) * rTopSpot,
        topY: deckY,
        topZ: cz + pz + Math.sin(aTop) * rTopSpot,
        climbX: cx + px + nx * (rLadBot + 0.44),
        climbZ: cz + pz + nz * (rLadBot + 0.44),
        climbTopX: cx + px + nx * (rLadTop + 0.44),
        climbTopZ: cz + pz + nz * (rLadTop + 0.44),
        climbSpeed: 5.2,
        faceYaw: Math.atan2(nx, nz),
      });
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

    /**
     * Climbable exterior vertical steel silo ladder with open-back safety cage hoops,
     * step-over top grab rails, wall standoff brackets, shadow caster, and native WorldLadder.
     */
    const addClimbableSiloLadder = (
      id: string,
      label: string,
      px: number,
      pz: number,
      yBase: number,
      yTop: number,
      face: 'N' | 'S' | 'E' | 'W',
      standoffWallDist: number,
      standoffMidY?: number,
      upperWallDist?: number,
      climbSpeed = 3.8
    ) => {
      const h = yTop - yBase;
      if (h < 3.0) return;
      const isNS = face === 'N' || face === 'S';
      const out = face === 'E' || face === 'S' ? 1 : -1;
      const nx = isNS ? 0 : out;
      const nz = isNS ? out : 0;
      const tx = isNS ? 1 : 0;
      const tz = isNS ? 0 : 1;
      const railHalf = 0.28;
      const railTopY = yTop + 1.05;
      const railH = railTopY - yBase;

      // Twin vertical steel side rails + top step-over grab-rail loops onto the silo deck/roof
      for (const sgn of [-1, 1] as const) {
        const rx = px + tx * sgn * railHalf;
        const rz = pz + tz * sgn * railHalf;
        addBox(0.065, railH, 0.065, rx, yBase + railH * 0.5, rz, structSteelMat, 2);
        // Step-over horizontal grab bar extending 0.62m inward onto the top deck + vertical return post
        addBox(
          isNS ? 0.06 : 0.62,
          0.06,
          isNS ? 0.62 : 0.06,
          rx - nx * 0.31,
          railTopY,
          rz - nz * 0.31,
          structSteelMat,
          2
        );
        addBox(0.06, 1.05, 0.06, rx - nx * 0.62, yTop + 0.525, rz - nz * 0.62, structSteelMat, 2);
      }

      // Horizontal steel wall standoff brackets tying rails cleanly into the concrete/steel wall
      for (let by = yBase + 1.8; by <= yTop - 0.2; by += 3.2) {
        const dWall =
          standoffMidY !== undefined && upperWallDist !== undefined && by >= standoffMidY
            ? upperWallDist
            : standoffWallDist;
        const bLen = dWall + 0.12;
        for (const sgn of [-1, 1] as const) {
          const rx = px + tx * sgn * railHalf - nx * (bLen * 0.5);
          const rz = pz + tz * sgn * railHalf - nz * (bLen * 0.5);
          addBox(isNS ? 0.055 : bLen, 0.055, isNS ? bLen : 0.055, rx, by, rz, structSteelMat, 2);
        }
      }

      // Steel ladder rungs every 0.38m from ground pad up to top edge
      for (let ry = yBase + 0.40; ry <= yTop - 0.06; ry += 0.38) {
        addBox(isNS ? railHalf * 2 : 0.045, 0.045, isNS ? 0.045 : railHalf * 2, px, ry, pz, structSteelMat, 2);
      }

      // Open-back steel safety cage hoops + 3 vertical stringers (starting at head clearance yBase + 2.60m)
      const cageHalf = 0.44;
      const cageDepth = 0.72;
      const cageBotY = yBase + 2.60;
      const cageTopY = yTop + 0.85;
      if (cageTopY > cageBotY + 0.5) {
        for (let hy = cageBotY; hy <= cageTopY + 0.05; hy += 1.55) {
          for (const sgn of [-1, 1] as const) {
            addBox(
              isNS ? 0.045 : cageDepth,
              0.045,
              isNS ? cageDepth : 0.045,
              px + tx * sgn * cageHalf + nx * (cageDepth * 0.5),
              hy,
              pz + tz * sgn * cageHalf + nz * (cageDepth * 0.5),
              mats.subwaySafetyYellow,
              2
            );
          }
          addBox(
            isNS ? cageHalf * 2 + 0.045 : 0.045,
            0.045,
            isNS ? 0.045 : cageHalf * 2 + 0.045,
            px + nx * cageDepth,
            hy,
            pz + nz * cageDepth,
            mats.subwaySafetyYellow,
            2
          );
        }
        const cageH = cageTopY - cageBotY;
        for (const tOff of [-cageHalf, 0, cageHalf]) {
          addBox(
            0.04,
            cageH,
            0.04,
            px + tx * tOff + nx * cageDepth,
            cageBotY + cageH * 0.5,
            pz + tz * tOff + nz * cageDepth,
            structSteelMat,
            2
          );
        }
      }

      // Watertight shadow caster for ladder rails column
      pushStaticBoxCaster(
        staticCasters,
        cx,
        cz,
        0,
        px,
        yBase + h * 0.5,
        pz,
        isNS ? 0.64 : 0.14,
        h,
        isNS ? 0.14 : 0.64
      );

      ladders.push({
        id,
        label,
        bottomX: cx + px + nx * 1.15,
        bottomY: yBase,
        bottomZ: cz + pz + nz * 1.15,
        topX: cx + px - nx * 1.45,
        topY: yTop,
        topZ: cz + pz - nz * 1.45,
        climbX: cx + px + nx * 0.44,
        climbZ: cz + pz + nz * 0.44,
        climbSpeed,
        faceYaw: Math.atan2(nx, nz),
      });
    };

    /** Industrial steel safety handrail span along X or Z on an elevated silo roof / catwalk with matching collider. */
    const addRoofRailSpan = (
      x0: number,
      z0: number,
      x1: number,
      z1: number,
      deckY: number
    ) => {
      const dx = x1 - x0;
      const dz = z1 - z0;
      const span = Math.hypot(dx, dz);
      if (span < 0.25) return;
      const alongX = Math.abs(dx) >= Math.abs(dz);
      const mx = (x0 + x1) * 0.5;
      const mz = (z0 + z1) * 0.5;
      addBox(alongX ? span : 0.06, 0.06, alongX ? 0.06 : span, mx, deckY + 1.02, mz, structSteelMat, 4);
      addBox(alongX ? span : 0.045, 0.045, alongX ? 0.045 : span, mx, deckY + 0.52, mz, structSteelMat, 4);
      const posts = Math.max(2, Math.round(span / 2.6));
      for (let pi = 0; pi <= posts; pi++) {
        const t = pi / posts;
        addBox(0.06, 1.02, 0.06, THREE.MathUtils.lerp(x0, x1, t), deckY + 0.51, THREE.MathUtils.lerp(z0, z1, t), structSteelMat, 2);
      }
      colliders.push(
        localBoxToWorldAABB(
          cx,
          cz,
          0,
          mx,
          mz,
          alongX ? span * 0.5 : 0.06,
          alongX ? 0.06 : span * 0.5,
          deckY + 1.35,
          deckY - 0.1
        )
      );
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

    /**
     * Glossy dark iridescent oil spill puddle placed cleanly proud of floor/ground (`polygonOffset` prevents
     * all Z-fighting). Optionally places a leaking tipped 55-gallon oil drum right beside the slick!
     */
    const addOilSpill = (
      px: number,
      pz: number,
      rx: number,
      rz: number,
      baseY: number,
      rotY = 0,
      withTippedDrum = false
    ) => {
      const g = new THREE.PlaneGeometry(rx * 2, rz * 2);
      tmpGeos.push(g);
      const m = new THREE.Mesh(g, oilSpillMat);
      m.rotation.set(-Math.PI * 0.5, 0, rotY);
      m.position.set(px, baseY + 0.015, pz);
      m.renderOrder = 2;
      m.receiveShadow = true;
      bakeGroup.add(m);
      if (withTippedDrum) {
        const dx = Math.cos(rotY) * (rx * 0.55);
        const dz = Math.sin(rotY) * (rz * 0.55);
        addCyl(0.35, 0.35, 0.94, 10, px + dx, baseY + 0.35, pz + dz, toolRedMat, Math.PI * 0.5, rotY + 0.4, 0);
        addCyl(0.35, 0.35, 0.94, 10, px + dx - 0.72, baseY + 0.47, pz + dz + 0.42, blastSteelMat);
      }
    };

    /** Heavy 1930s factory mechanic workbench with oak top, steel vise, red toolbox & spare steel gears. */
    const addFactoryWorkbench = (px: number, pz: number, baseY: number, alongZ: boolean) => {
      const w = alongZ ? 1.15 : 3.0;
      const d = alongZ ? 3.0 : 1.15;
      addBox(w, 0.1, d, px, baseY + 0.88, pz, mats.weatheredWood, 4);
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          addBox(0.1, 0.84, 0.1, px + sx * (w * 0.42), baseY + 0.42, pz + sz * (d * 0.42), structSteelMat, 2);
        }
      }
      addBox(w * 0.85, 0.06, d * 0.85, px, baseY + 0.28, pz, structSteelMat, 4);
      // Red steel mechanic's tool chest + cast-iron bench vise
      addBox(0.62, 0.34, 0.42, px + (alongZ ? 0 : -0.75), baseY + 1.1, pz + (alongZ ? -0.75 : 0), toolRedMat, 2);
      addBox(0.28, 0.22, 0.32, px + (alongZ ? 0.3 : 0.85), baseY + 1.04, pz + (alongZ ? 0.85 : 0.3), blastSteelMat, 2);
      colliders.push(localBoxToWorldAABB(cx, cz, 0, px, pz, w * 0.52, d * 0.52, baseY + 1.35, baseY));
    };

    /** Warehouse cast-iron platform freight scale & wooden two-wheel hand-truck cart. */
    const addFreightScaleAndCart = (px: number, pz: number, baseY: number) => {
      // Cast-iron beam platform scale
      addBox(1.15, 0.14, 1.35, px, baseY + 0.07, pz, blastSteelMat, 4);
      addBox(0.16, 1.32, 0.16, px, baseY + 0.72, pz - 0.55, structSteelMat, 2);
      addSignBox(0.55, 0.18, 0.24, px, baseY + 1.35, pz - 0.55, gaugePanelMat);
      // Slanted wooden two-wheel sack hand-truck beside the scale
      addBox(0.58, 1.25, 0.1, px + 1.15, baseY + 0.65, pz, mats.weatheredWood, 2, -0.25, 0, 0);
      addBox(0.62, 0.06, 0.46, px + 1.15, baseY + 0.08, pz + 0.3, structSteelMat, 2);
      addCyl(0.16, 0.16, 0.1, 8, px + 0.82, baseY + 0.16, pz - 0.08, blastSteelMat, 0, 0, Math.PI * 0.5);
      addCyl(0.16, 0.16, 0.1, 8, px + 1.48, baseY + 0.16, pz - 0.08, blastSteelMat, 0, 0, Math.PI * 0.5);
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
        // Penthouse conveyor headhouse spanning across silo tops (walkable roof at y = 25.94 with perimeter guardrails & twin silo ladders!)
        const penthouseDeckY = 25.94;
        addSolidBox(17.5, 3.8, 44.0, 16.0, 22.14, 0.0, corrugatedSteelMat, { refU: 10, addCollider: false, addSky: true });
        colliders.push(localBoxToWorldAABB(cx, cz, 0, 16.0, 0.0, 8.75, 22.0, penthouseDeckY - 0.14, 22.14));
        floors.push({ minX: 7.30, maxX: 24.70, minZ: -21.95, maxZ: 21.95, y: penthouseDeckY });
        // Perimeter steel safety guardrails around the silo headhouse roof (open 1.30m ladder gates at South x=10.5 and North x=21.5)
        addRoofRailSpan(7.37, -21.88, 7.37, 21.88, penthouseDeckY);
        addRoofRailSpan(24.63, -21.88, 24.63, 21.88, penthouseDeckY);
        addRoofRailSpan(7.37, 21.88, 9.85, 21.88, penthouseDeckY);
        addRoofRailSpan(11.15, 21.88, 24.63, 21.88, penthouseDeckY);
        addRoofRailSpan(7.37, -21.88, 20.85, -21.88, penthouseDeckY);
        addRoofRailSpan(22.15, -21.88, 24.63, -21.88, penthouseDeckY);
        // Yellow step-off caution strips at both silo roof ladder gates (proud of roof -> zero coplanar)
        addBox(1.26, 0.03, 0.22, 10.5, penthouseDeckY + 0.015, 21.74, mats.subwaySafetyYellow, 2);
        addBox(1.26, 0.03, 0.22, 21.5, penthouseDeckY + 0.015, -21.74, mats.subwaySafetyYellow, 2);
        // Climbable caged steel vertical ladders on South face (SW silo) & North face (NE silo)
        addClimbableSiloLadder(
          `ind_ore_silo_s_${bx}_${bz}`,
          'Ore Silo Headhouse · South Ladder',
          10.5,
          22.18,
          0.14,
          penthouseDeckY,
          'S',
          0.78,
          22.14,
          0.18,
          4.2
        );
        addClimbableSiloLadder(
          `ind_ore_silo_n_${bx}_${bz}`,
          'Ore Silo Headhouse · North Ladder',
          21.5,
          -22.18,
          0.14,
          penthouseDeckY,
          'N',
          0.78,
          22.14,
          0.18,
          4.2
        );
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

        // Overhead twin steam/blast-gas pipe rack running cleanly along the silo corridor + quench tower ladder + drum pallet & oil spill
        addPipeRack(3.2, -19.0, 3.2, 19.0, 6.2);
        addWallCagedLadder(-15.22, 0.14, 18.6, -22.5, 'E');
        for (let di = 0; di < 4; di++) {
          addCyl(0.36, 0.36, 0.96, 8, 22.8 + (di % 2) * 0.9, 0.14 + 0.48, 23.2 + Math.floor(di / 2) * 0.9, di % 2 === 0 ? toolRedMat : blastSteelMat);
        }
        addOilSpill(21.4, 22.6, 2.2, 1.8, 0.14, 0.5);
        addOilSpill(-12.2, 14.0, 2.4, 1.9, 0.14, 1.1);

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

        // Cast-House Brick Shed (NW / West, walkable interior with molten-iron runners, slag ladle, workbench & oil spills!)
        addHollowIndustrialHall(18.0, 10.5, 16.0, -16.5, 0.14, -15.5, mats.darkBrick, [
          { face: 'E', offset: 0.0, width: 4.4, height: 4.0 },
          { face: 'N', offset: 0.0, width: 4.0, height: 4.0 },
        ]);
        addWindowsGrid(windowBatch, 18.0, 10.5, 16.0, 0.14, rng, false, -16.5, -15.5, (_px, py) => py < 4.9);
        addRoofVentRow(-16.5, 0.14 + 10.5 + 0.48, -15.5, 3, 4.5, false);
        // Interior refractory molten-iron runner channels, slag ladle car, aisle striping, gauge panel, workbench & oil spills!
        addFloorAisleStripes(-14.5, -10.6, 10.5, 2.1, false, 0.2);
        addBox(0.28, 1.35, 1.5, -24.72, 1.75, -11.5, blastSteelMat, 4);
        addSignBox(0.08, 0.95, 1.25, -24.54, 1.85, -11.5, gaugePanelMat);
        addBox(12.0, 0.24, 1.4, -16.5, 0.32, -14.0, mats.sootConcrete, 6);
        addBox(11.4, 0.12, 0.55, -16.5, 0.46, -14.0, furnaceGlowMat, 4);
        addCyl(1.4, 1.15, 2.2, 8, -21.0, 1.65, -18.5, blastSteelMat);
        addCyl(1.25, 1.25, 0.22, 8, -21.0, 2.8, -18.5, furnaceGlowMat);
        colliders.push(localBoxToWorldAABB(cx, cz, 0, -21.0, -18.5, 1.5, 1.5, 3.0, 0.2));
        addFactoryWorkbench(-11.8, -21.5, 0.2, false);
        addOilSpill(-18.2, -17.8, 2.3, 1.8, 0.2, 0.6, true);
        addOilSpill(-11.4, -11.2, 1.8, 1.5, 0.2, 1.9);
        addInteriorPendantLamp(-16.5, 6.2, -15.5, 0.36, 16);

        // West yard blast-gas pipe rack, SW pipe/spool staging & yard oil slick
        addPipeRack(-23.0, -6.5, -23.0, 13.5, 6.2);
        addCableSpoolsAndCulverts(-19.5, 20.0);
        addOilSpill(-17.0, 16.5, 2.6, 2.1, 0.14, 0.8);

        // Towering Brick Smokestack (west ladder facing unobstructed foundry courtyard)
        addSmokestack(20.5, 2.0, 2.4, 1.55, 48.0 + (furnaceNum % 2) * 5.0, true, 'W', 'furnace');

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
        // Rooftop clerestory monitor + exhaust turbine cowls + exterior caged ladder (clear of fascia sign!)
        addSolidBox(11.0, 3.6, 36.0, -14.0, 0.14 + hallH + 0.5, 2.0, corrugatedSteelMat, { refU: 10, addSky: true });
        addRoofVentRow(-14.0, 0.14 + hallH + 4.1, 2.0, 5, 6.8, true);
        addWallCagedLadder(-23.6, 0.14, 0.14 + hallH, 23.18, 'S');
        addWindowsGrid(windowBatch, hallW, hallH, hallD, 0.14, rng, false, -14.0, 2.0, (_px, py) => py < 5.2);
        addBox(16.5, 3.8, 0.1, -14.0, 13.8, 23.13, structSteelMat, 8);
        addSignBox(16.0, 3.4, 0.1, -14.0, 13.8, 23.24, getFactorySignMat('METROPOLIS STEEL', 'POWERHOUSE & TURBINES'));

        // Interior: Two massive 1930s Steam Turbo-Generator Units on hazard-trimmed pedestals, Lube Pumps, Switchboards & Oil Spills!
        addFloorAisleStripes(-7.8, 2.0, 33.0, 2.4, true, 0.2);
        addFactoryWorkbench(-5.2, 2.0, 0.2, true);
        for (const tz of [-8.0, 11.0]) {
          addSolidBox(6.4, 1.4, 13.5, -14.5, 0.2, tz, industrialConcreteMat, { refU: 8, castShadow: false });
          // Yellow/black hazard curb trim along east edge of concrete turbine plinth
          addBox(0.14, 0.26, 13.5, -11.24, 0.34, tz, hazardStripeMat, 4);
          // Cylindrical steam turbine casing + copper-wound generator drum + side oil-lubrication pump tank
          addCyl(1.75, 2.15, 6.2, 10, -14.5, 3.24, tz - 2.6, blastSteelMat, Math.PI * 0.5, 0, 0);
          addCyl(2.05, 2.05, 4.6, 10, -14.5, 3.24, tz + 3.1, toolRedMat, Math.PI * 0.5, 0, 0);
          addCyl(0.45, 0.45, 8.5, 8, -17.4, 5.24, tz - 2.0, structSteelMat);
          addCyl(0.52, 0.52, 1.5, 8, -10.4, 0.95, tz + 3.8, corrugatedRustMat); // Turbine lube-oil pressure tank
          addOilSpill(-10.1, tz + 4.4, 2.2, 1.8, 0.2, tz * 0.12);
          colliders.push(localBoxToWorldAABB(cx, cz, 0, -14.5, tz, 3.3, 6.8, 5.2, 0.2));
        }
        // West wall electrical control switchboard gallery with textured analog gauge panels & overhead copper conduits
        addSolidBox(1.8, 3.2, 28.0, -24.2, 0.2, 2.0, blastSteelMat, { refU: 8, castShadow: false });
        for (let gz = -10.0; gz <= 14.0; gz += 4.0) {
          addSignBox(0.1, 1.15, 2.4, -23.22, 2.15, gz, gaugePanelMat);
          addCyl(0.08, 0.08, 5.2, 6, -24.2, 6.0, gz, corrugatedRustMat); // Rising vertical busbar conduit
        }
        addOilSpill(-19.5, 1.8, 2.6, 2.0, 0.2, 0.7, true);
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
          addOilSpill(13.5, -5.2, 2.5, 1.6, 0.14, 0.25); // Transformer coolant oil leak
        } else {
          addTransformerBank(3.5, 19.5);
          addOilSpill(3.5, 16.8, 2.2, 1.5, 0.14, 0.4);
        }

        addSmokestack(-21.0, -23.5, 2.1, 1.35, 45.0, true, 'E', 'power_nw');
        if (!hasSubwayExclusion) {
          addSmokestack(14.0, -16.0, 2.1, 1.35, 42.0, true, 'W', 'power_ne');
        }
        addYardLightPole(2.0, 24.0, 11.5);
      } else {
        // Open-Hearth Steel Foundry Halls & Rolling Mills (walkable hollow hall connecting into East casting bay!)
        blockName = row === 2 ? 'Metropolis Steel · Open-Hearth Foundry' : 'Metropolis Steel · Structural Rolling Mill';

        const hallD = 24.0;
        const hallH = 14.8 + (col % 2) * 2.4;
        // Walkable hollow Foundry Hall (west 34m, x ∈ [-25, +9], z ∈ [0, +24]) with eastRoofFlush so ZERO roof coplanar with East bay!
        addHollowIndustrialHall(
          34.0,
          hallH,
          hallD,
          -8.0,
          0.14,
          12.0,
          mats.darkBrick,
          [
            { face: 'N', offset: -6.0, width: 5.2, height: 4.4 },
            { face: 'E', offset: 0.0, width: 6.4, height: 4.8 }, // Opens straight into the East casting portico!
            { face: 'W', offset: -2.0, width: 4.6, height: 4.2 },
          ],
          { eastRoofFlush: true }
        );
        // Skip interior East wall face (px > 8.2) so windows never clip inside the open casting bay!
        addWindowsGrid(windowBatch, 34.0, hallH, hallD, 0.14, rng, false, -8.0, 12.0, (wx, py) => py < 5.2 || wx > 8.2);
        addWallCagedLadder(-25.18, 0.14, 0.14 + hallH, 18.5, 'W');

        // Interior: 3 Brick Open-Hearth Furnaces, Gauge Consoles, Workbench, Stacked Ingots & Glossy Hydraulic Oil Spills!
        addFloorAisleStripes(-8.0, 7.6, 26.0, 2.3, false, 0.2);
        addBox(0.28, 1.35, 1.6, -24.22, 1.75, 16.5, blastSteelMat, 4);
        addSignBox(0.08, 0.95, 1.35, -24.04, 1.85, 16.5, gaugePanelMat); // Furnace pressure & pyrometer gauge panel
        addFactoryWorkbench(-13.8, 2.6, 0.2, false);
        // Stacked cast-iron billet pallet along north-west interior wall
        for (let st = 0; st < 3; st++) {
          addBox(3.4, 0.34, 1.4, -20.5, 0.2 + 0.17 + st * 0.36, 2.4, blastSteelMat, 4);
        }
        colliders.push(localBoxToWorldAABB(cx, cz, 0, -20.5, 2.4, 1.75, 0.78, 1.4, 0.2));
        for (const hx of [-18.5, -8.0, 2.5]) {
          addSolidBox(6.6, 5.4, 3.8, hx, 0.2, 20.6, mats.darkBrick, { refU: 8, castShadow: false });
          addBox(3.2, 2.1, 0.24, hx, 2.14, 18.65, furnaceGlowMat, 4);
          addBox(3.6, 0.35, 0.45, hx, 3.29, 18.65, blastSteelMat, 4);
          // Brick exhaust uptake rising to ceiling
          addBox(2.4, hallH - 5.4, 2.2, hx, 5.6 + (hallH - 5.4) * 0.5, 21.2, mats.darkBrick, 8);
        }
        // Interior Overhead Bridge Crane suspending a glowing Molten-Iron Pouring Ladle over cast-iron Ingot Molds!
        addBox(32.0, 1.15, 1.5, -8.0, 10.6, 12.0, mats.subwaySafetyYellow, 8);
        addBox(0.12, 4.6, 0.12, -9.2, 8.2, 12.0, structSteelMat, 2);
        addBox(0.12, 4.6, 0.12, -6.8, 8.2, 12.0, structSteelMat, 2);
        addCyl(1.45, 1.2, 2.4, 10, -8.0, 5.2, 12.0, blastSteelMat); // Suspended pouring ladle
        addCyl(1.3, 1.3, 0.18, 10, -8.0, 6.45, 12.0, furnaceGlowMat);
        // Row of cast-iron ingot molds & rolling mill roller table with glowing billet
        for (let im = -2; im <= 2; im++) {
          addSolidBox(1.1, 1.4, 1.1, -8.0 + im * 2.1, 0.2, 12.0, blastSteelMat, { refU: 4, castShadow: false });
        }
        // Rolling mill stand on west floor (x = -19.5, z = 11.0) + hydraulic coolant/oil spills!
        addSolidBox(3.4, 3.8, 2.4, -19.5, 0.2, 11.0, structSteelMat, { refU: 6, castShadow: false });
        addBox(7.0, 0.95, 1.6, -19.5, 0.68, 6.2, blastSteelMat, 6);
        addBox(0.45, 0.35, 5.8, -19.5, 1.29, 6.2, furnaceGlowMat, 4); // Glowing hot rolled steel billet!
        addOilSpill(-18.2, 14.2, 2.6, 2.0, 0.2, 0.4, true);
        addOilSpill(-3.5, 15.6, 2.2, 1.7, 0.2, 2.1);
        // Walkable Interior Steel Catwalk Mezzanine along north-east interior corner
        addInteriorMezzanine(2.5, 4.2, 10.0, 5.2, 0.2, 4.6, 'x', 1);
        addInteriorPendantLamp(-15.0, 8.8, 11.0, 0.36, 19);
        addInteriorPendantLamp(-1.0, 8.8, 11.0, 0.36, 19);
        pushLightAnchor(lightAnchors, cx, cz, 0, -8.0, 2.8, 17.5, 0xd95014, 0.52, 18, 1.95, col + row, false);

        // Monitor roof clerestory spanning full 50m hall + open bay + rooftop rotary exhaust ventilators (resting cleanly at roof top!)
        addSolidBox(48.0, 3.8, 9.6, 0.0, 0.14 + hallH + 0.5, 12.0, corrugatedSteelMat, { refU: 10, addSky: true });
        addRoofVentRow(0.0, 0.14 + hallH + 4.3, 12.0, 6, 7.2, false);
        addBox(48.2, 1.6, 0.18, 0.0, 0.14 + hallH + 2.4, 7.1, factorySkylightMat, 12);
        addBox(48.2, 1.6, 0.18, 0.0, 0.14 + hallH + 2.4, 16.9, factorySkylightMat, 12);

        // Open walkable steel-frame casting & shipping bay (x ∈ [+9.06, +25], cleanly stepped below main roof — ZERO coplanar!)
        addSolidBox(15.94, 0.9, hallD, 17.03, 0.14 + hallH - 0.95, 12.0, corrugatedSteelMat, {
          refU: 10,
          addCollider: false,
          addSky: true,
        });
        for (const sx of [9.6, 24.4]) {
          for (const sz of [0.6, 7.4, 16.6, 23.4]) {
            addSolidBox(0.75, hallH - 0.95, 0.75, sx, 0.14, sz, structSteelMat, { refU: 4 });
          }
        }
        pushRainShelterBox(rainShelters, cx, cz, 0, 17.0, 12.0, 8.2, 12.2, 0.14, 0.14 + hallH);
        addSteelCoilAndBeamStack(17.0, 18.0, structSteelMat);
        addOilSpill(16.5, 9.0, 2.5, 2.0, 0.14, 1.2);

        // Factory wall fascia sign cleanly proud of brick wall & windows (0..1 unit UVs!)
        addBox(20.5, 3.6, 0.1, -8.0, 0.14 + hallH - 2.2, 24.13, structSteelMat, 8);
        addSignBox(
          20.0,
          3.2,
          0.1,
          -8.0,
          0.14 + hallH - 2.2,
          24.24,
          getFactorySignMat('METROPOLIS STEEL WORKS', row === 2 ? 'OPEN-HEARTH FOUNDRY' : 'ROLLING MILL NO. 2')
        );

        // North half: Outdoor Overhead Travelling Gantry Crane + Steel Stockyard + North Pipe Rack + Tall Smokestack
        addOverheadGantry(-11.0, -14.0, 24.0, 18.0, 10.5, (col % 2 === 0 ? -3.0 : 3.5));
        addPipeRack(-19.0, -25.0, 2.5, -25.0, 6.0);
        addSteelCoilAndBeamStack(-11.0, -14.0, corrugatedRustMat);
        addOilSpill(-11.0, -7.2, 2.4, 1.8, 0.14, 0.3);
        addSmokestack(-24.5, -23.0, 2.0, 1.25, 41.0 + (col % 2) * 5.0, col % 2 === 0, 'S', 'hearth_nw');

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

        // Ground floor: Walkable hollow Main Manufacturing Hall (west 34m) with eastRoofFlush so ZERO roof/wall coplanar with East bay!
        addHollowIndustrialHall(
          34.0,
          hallH,
          hallD,
          -7.0,
          0.14,
          hallZ,
          industrialConcreteMat,
          [
            { face: 'E', offset: -6.0, width: 5.4, height: 4.4 },
            { face: 'E', offset: 8.0, width: 5.4, height: 4.4 },
            { face: 'S', offset: 4.5, width: 5.2, height: 4.4 },
            { face: 'N', offset: -4.0, width: 4.8, height: 4.2 },
          ],
          { eastRoofFlush: true }
        );
        // Red brick corner & bay pilasters (strictly clear of South/North doorways & slid-open bay doors — ZERO coplanar clipping!)
        for (let px = -23.4; px <= 9.6; px += 8.2) {
          // South door is at x ∈ [-5.1, +0.1], slid-open door leaf extends to +5.1 -> skip pilasters in [-5.8, +5.8]!
          if (px < -5.8 || px > 5.8) {
            addBox(1.1, hallH, 0.32, px, 0.14 + hallH * 0.5, hallZ + hallD * 0.5 + 0.16, mats.darkBrick, 8);
          }
          // North door is at x ∈ [-13.4, -8.6], slid-open door leaf extends to -4.1 -> skip pilasters in [-14.2, -3.5]!
          if (px < -14.2 || px > -3.5) {
            addBox(1.1, hallH, 0.32, px, 0.14 + hallH * 0.5, hallZ - hallD * 0.5 - 0.16, mats.darkBrick, 8);
          }
        }
        // Skip interior East junction face (wx > 9.2) so windows never overlap East Assembly Bay!
        addWindowsGrid(windowBatch, 34.0, hallH, hallD, 0.14, rng, false, -7.0, hallZ, (wx, py) => py < 5.2 || wx > 9.2);

        // --- Interior of Main Car Plant Manufacturing Hall (floorY = 0.20m) ---
        // Row of towering cast-iron double-column hydraulic body-stamping presses with hazard bases, gauge consoles & cutting-oil spills!
        for (let pi = 0; pi < (hasSubwayExclusion ? 2 : 3); pi++) {
          const pzPr = hallZ - hallD * 0.3 + pi * 11.5;
          addSolidBox(3.4, 5.6, 3.8, -20.5, 0.2, pzPr, blastSteelMat, { refU: 6, castShadow: false });
          addBox(0.12, 0.28, 3.82, -18.75, 0.34, pzPr, hazardStripeMat, 4); // Press base safety stripe
          addSignBox(0.1, 0.72, 1.05, -18.76, 1.65, pzPr + 1.25, gaugePanelMat); // Press hydraulic control panel
          addBox(2.4, 1.0, 2.8, -19.8, 2.24, pzPr, toolRedMat, 4); // Hydraulic press die ram
          addBox(2.2, 0.55, 2.6, -19.8, 1.19, pzPr, primerBodyMat, 4); // Stamped steel fender blank
          // Stacked sheet-steel blank pallets beside press + glossy cutting-oil spill
          addSolidBox(2.4, 0.9, 2.6, -15.5, 0.2, pzPr + 3.2, primerBodyMat, { refU: 4, castShadow: false });
          addOilSpill(-17.4, pzPr - 1.2, 2.1, 1.7, 0.2, pi * 0.9 + 0.3, pi === 0);
        }
        // Interior Center Sub-Assembly Track running N-S cleanly proud of 0.20m floor (ZERO coplanar!)
        const intLineLen = hallD - 8.0;
        addBox(2.6, 0.05, intLineLen, -7.0, 0.225, hallZ, blastSteelMat, 8);
        addFloorAisleStripes(-7.0, hallZ, intLineLen, 3.3, true, 0.2);
        addBox(0.3, 0.38, intLineLen, -7.0, 7.6, hallZ, mats.subwaySafetyYellow, 8); // Overhead engine-drop rail
        // Overhead pneumatic air-hose festoon drops, red fire-extinguisher cabinet, gauge console & mechanic workbench
        for (let hz = hallZ - intLineLen * 0.38; hz <= hallZ + intLineLen * 0.38; hz += 7.5) {
          addCyl(0.04, 0.04, 3.2, 6, -5.2, 5.9, hz, mats.subwaySafetyYellow);
          addBox(0.28, 0.28, 0.28, -5.2, 4.25, hz, toolRedMat, 2);
        }
        addBox(0.3, 1.15, 0.72, 9.25, 1.68, hallZ + 1.0, toolRedMat, 4);
        addSignBox(0.1, 0.95, 1.4, 9.36, 1.85, hallZ - 1.2, gaugePanelMat);
        addFactoryWorkbench(2.4, hallZ + 9.2, 0.2, true);
        // Exterior paint-shop cyclone dust collectors, caged roof ladder & South loading-bay safety bollards
        addCycloneCollector(-25.35, 3.4, hallZ - 7.5, -1);
        addCycloneCollector(-25.35, 3.4, hallZ + 7.5, -1);
        addWallCagedLadder(-24.18, 0.14, 0.14 + hallH, hallZ, 'W');
        for (const bxBol of [-5.6, 0.6]) {
          addCyl(0.14, 0.16, 1.1, 6, bxBol, 0.69, hallZ + hallD * 0.5 + 0.85, mats.subwaySafetyYellow);
        }
        // Staged bare chassis & freshly painted 1930s sedans inside the plant floor + motor-oil slicks!
        addBox(1.5, 0.28, 4.1, -7.0, 0.56, hallZ - 9.0, blastSteelMat, 4);
        addBox(0.68, 0.68, 1.0, -7.0, 1.09, hallZ - 7.8, toolRedMat, 4); // Engine block on chassis
        addOilSpill(-7.0, hallZ - 7.8, 1.6, 2.0, 0.25, 0.35);
        colliders.push(localBoxToWorldAABB(cx, cz, 0, -7.0, hallZ - 9.0, 0.9, 2.1, 1.5, 0.2));
        // Overhead chain hoist dropping an inline-6 engine block above chassis!
        addBox(0.1, 3.8, 0.1, -7.0, 5.5, hallZ - 7.8, structSteelMat, 2);
        addBox(0.72, 0.68, 1.1, -7.0, 3.4, hallZ - 7.8, toolRedMat, 4);
        addStaticVintageCar(-7.0, hallZ + 1.5, 0, (bx + bz) % CAR_VARIANT_COUNT, 0.25);
        if (!hasSubwayExclusion) {
          addStaticVintageCar(-7.0, hallZ + 11.5, 0, (bx + bz + 2) % CAR_VARIANT_COUNT, 0.25);
        }
        // Interior parts shelving & Foreman's Walkable Steel Mezzanine Deck (y = 4.6m)
        addWarehouseShelfRack(2.5, hallZ - 1.0, 10.0, true, 0.2);
        addInteriorMezzanine(-16.5, hallZ + hallD * 0.5 - 4.2, 11.0, 5.4, 0.2, 4.6, 'x', -1, 'N');
        addInteriorPendantLamp(-14.0, 8.2, hallZ - 8.0, 0.35, 19);
        addInteriorPendantLamp(-4.0, 8.2, hallZ + 6.0, 0.35, 19);

        // East Open Walkable Assembly Line Bay (inset +0.08m east of Main Hall wall x=+10.0 -> ZERO wall/window coplanar!)
        addSolidBox(13.92, hallH - 5.2, hallD - 0.12, 17.04, 0.14 + 5.2, hallZ, industrialConcreteMat, {
          refU: 12,
          addCollider: false,
          addSky: true,
        });
        addWindowsGrid(windowBatch, 13.92, hallH - 5.2, hallD - 0.12, 0.14 + 5.2, rng, false, 17.04, hallZ, (wx) => wx < 10.6);
        for (const pz of [hallZ - hallD * 0.5 + 0.6, hallZ, hallZ + hallD * 0.5 - 0.6]) {
          addSolidBox(0.85, 5.2, 0.85, 23.5, 0.14, pz, structSteelMat, { refU: 4 });
        }
        pushRainShelterBox(rainShelters, cx, cz, 0, 17.0, hallZ, 7.2, hallD * 0.5, 0.14, 0.14 + 5.2);

        // --- Detailed 1930s Automotive Assembly Line (Cleanly layered non-coplanar track heights + oil drip slicks!) ---
        const lineX = 16.2; // Main assembly conveyor centerline (leaves wide walkable aisle x ∈ [19.0, 23.0]!)
        const lineLen = hallD - 3.6;
        // Steel conveyor floor grate (0.14..0.18), haul chain rails (0.18..0.22), & yellow safety stripes (0.14..0.175) — ZERO overlap!
        addBox(2.8, 0.04, lineLen, lineX, 0.16, hallZ, blastSteelMat, 8);
        addBox(0.18, 0.04, lineLen, lineX - 0.85, 0.2, hallZ, structSteelMat, 4);
        addBox(0.18, 0.04, lineLen, lineX + 0.85, 0.2, hallZ, structSteelMat, 4);
        addBox(0.24, 0.03, lineLen, lineX, 0.195, hallZ, corrugatedRustMat, 4); // Central haul chain trough
        addBox(0.14, 0.035, lineLen, lineX + 1.85, 0.158, hallZ, mats.subwaySafetyYellow, 8);
        addBox(0.14, 0.035, lineLen, lineX - 1.85, 0.158, hallZ, mats.subwaySafetyYellow, 8);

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
          addFactoryWorkbench(11.2, hallZ + bzOff, 0.14, true);
        }

        // Progressive 4-Stage Assembly Stations along the conveyor line (North -> South):
        const stZs = hasSubwayExclusion
          ? [hallZ - 9.5, hallZ, hallZ + 9.5]
          : [hallZ - 14.5, hallZ - 4.8, hallZ + 4.9, hallZ + 14.6];

        // Station 0: Bare Riveted Steel Ladder Chassis Frame + Axles + Mounted Engine Block on Dolly + Oil Drip!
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
          addOilSpill(lineX, sz0 + 1.0, 1.4, 1.6, 0.18, 0.5);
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
          addOilSpill(lineX + 2.6, sz1 + 0.8, 1.5, 1.3, 0.14, 1.3);
          colliders.push(localBoxToWorldAABB(cx, cz, 0, lineX, sz1, 1.0, 2.25, 2.9, 0.14));
          pushStaticBoxCaster(staticCasters, cx, cz, 0, lineX, 1.55, sz1, 1.85, 2.6, 4.3);
        }

        // Station 2: Trim & Wheel-Mount Station — Painted Sedan flanked by Stacked Whitewall Tire Racks & Engine Crates!
        if (stZs.length >= 3) {
          const sz2 = stZs[2];
          addStaticVintageCar(lineX, sz2, 0, (bx + bz + 1) % CAR_VARIANT_COUNT, 0.2);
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
          addStaticVintageCar(lineX, sz3, 0, (bx + bz + 3) % CAR_VARIANT_COUNT, 0.2);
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

        // Iconic Sawtooth North-Light Roof Ridges resting cleanly ATOP the roof slab (0.14 + hallH + 0.48 -> ZERO roof Z-fighting!)
        const numBays = 4;
        const bayD = hallD / numBays;
        const sawH = 3.4;
        const sawBaseY = 0.14 + hallH + 0.48;
        for (let bi = 0; bi < numBays; bi++) {
          const bzc = hallZ - hallD * 0.5 + (bi + 0.5) * bayD;
          const m = new THREE.Mesh(unitSawtoothGeo, corrugatedSteelMat);
          m.position.set(0.0, sawBaseY + sawH * 0.5, bzc);
          m.rotation.y = Math.PI * 0.5; // slopes along Z, vertical glass face facing North (-Z)
          m.scale.set(bayD, sawH, hallW);
          m.receiveShadow = true;
          bakeGroup.add(m);
          // Glazed north-light window band proud of vertical sawtooth face
          addBox(hallW - 0.6, sawH * 0.72, 0.14, 0.0, sawBaseY + sawH * 0.48, bzc - bayD * 0.5 - 0.04, factorySkylightMat, 10);
          pushStaticBoxCaster(staticCasters, cx, cz, 0, 0.0, sawBaseY + sawH * 0.35, bzc, hallW, sawH * 0.7, bayD * 0.85);
        }

        // Bold rooftop factory sign & water tower (0..1 unit UVs readable from both South & North!)
        addSignBox(24.0, 3.8, 0.35, -4.0, sawBaseY + sawH + 2.2, hallZ + hallD * 0.5 - 1.2, getFactorySignMat(title, sub, '#1d2633', '#f0e8d0', '#d49a38'));
        pushStaticBoxCaster(staticCasters, cx, cz, 0, -4.0, sawBaseY + sawH + 2.2, hallZ + hallD * 0.5 - 1.2, 24.0, 3.8, 0.4);
        // Sign truss legs
        for (const sx of [-13.5, -4.0, 5.5]) {
          addBox(0.35, 3.2, 0.35, sx, sawBaseY + sawH + 0.6, hallZ + hallD * 0.5 - 1.2, structSteelMat, 4);
        }
        addWaterTank(-18.0, sawBaseY, hallZ - hallD * 0.3);

        // Overhead Enclosed Steel Skybridge linking col 5 (bx=-28) -> col 6 (bx=-27) across street at y = 9.4m!
        // Clears streetcar wires (6.5m) by almost 3m!
        if (col === 5) {
          addBox(22.0, 3.4, 4.8, 35.0, 10.9, hallZ, corrugatedSteelMat, 8);
          addBox(22.0, 1.3, 0.16, 35.0, 11.1, hallZ + 2.46, factorySkylightMat, 8);
          addBox(22.0, 1.3, 0.16, 35.0, 11.1, hallZ - 2.46, factorySkylightMat, 8);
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

        // Paved concrete lot apron (0.14..0.20m — cleanly proud of sidewalk, ZERO coplanar!)
        const lotY = hasSubwayExclusion ? 0.14 : 0.2;
        if (!hasSubwayExclusion) {
          addBox(BLOCK_SIZE - 1.6, 0.06, BLOCK_SIZE - 1.6, 0, 0.17, 0, mats.asphalt, 18);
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
        addSignBox(
          13.6,
          1.8,
          0.18,
          -17.0,
          5.3,
          21.18,
          getFactorySignMat('MOTOR WORKS', 'FINISHED CAR DISPATCH', '#1d2633', '#efe6cf', '#d49a38')
        );

        // Neat factory rows of brand-new 1930s sedans ready for shipment + scattered motor-oil drips!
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
            addStaticVintageCar(lx, lz, zi % 2 === 0 ? 0 : Math.PI, carIdx % CAR_VARIANT_COUNT, lotY);
            if ((xi + zi) % 5 === 0) {
              addOilSpill(lx, lz + 1.2, 0.95, 0.8, lotY, carIdx * 0.7);
            }
            carIdx++;
          }
        }
        // Oil spill near dispatch lane & gatehouse tire stack
        addOilSpill(-11.5, 22.8, 1.9, 1.4, lotY, 0.4, true);

        // Small brick dispatch gatehouse on SW corner + yellow barrier arm, rooftop vent & stacked tires
        addSolidBox(6.4, 3.6, 5.2, -23.0, 0.14, 24.5, mats.darkBrick, { refU: 8 });
        addBox(7.0, 0.3, 5.8, -23.0, 3.89, 24.5, mats.sootConcrete, 8);
        addRoofVentRow(-23.0, 4.04, 24.5, 1, 2.0, false);
        addBox(0.28, 1.3, 0.28, -19.2, 0.79, 24.8, mats.subwaySafetyYellow, 2);
        addBox(4.8, 0.14, 0.14, -16.8, 2.15, 24.8, mats.subwaySafetyYellow, 4, 0, 0, 0.36); // Raised security barrier arm!
        for (let ti = 0; ti < 4; ti++) {
          addCyl(0.38, 0.38, 0.24, 10, -14.8, lotY + 0.12 + ti * 0.25, 25.4, coalPileMat);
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

        // West narrow brick freight shed (x ∈ [-26.25, -13.75], walkable ground interior y = 0.20m)
        const wH = 9.4;
        addHollowIndustrialHall(12.5, wH, 42.0, -20.0, 0.14, 0.0, mats.darkBrick, [
          { face: 'E', offset: -10.0, width: 4.4, height: 3.8 },
          { face: 'E', offset: 10.0, width: 4.4, height: 3.8 },
        ]);
        addWindowsGrid(windowBatch, 12.5, wH, 42.0, 0.14, rng, false, -20.0, 0.0, (_px, py) => py < 4.8);
        addRoofVentRow(-20.0, 0.14 + wH + 0.48, 0.0, 4, 9.0, true);
        addWarehouseShelfRack(-23.6, -8.0, 14.0, true, 0.2);
        addWarehouseShelfRack(-23.6, 10.0, 12.0, true, 0.2);
        addCrateStack(-17.8, 0.0, 2, 2, 2, 0.2);
        addFreightScaleAndCart(-18.2, -16.0, 0.2);
        addOilSpill(-18.0, 13.5, 2.0, 1.6, 0.2, 0.7, true);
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
        // High-Line Freight Transit Depot fascia signs (South street & West rail-dock faces, 0..1 unit UVs!)
        const depotSignMat = getFactorySignMat(`HIGH-LINE DEPOT ${row - 3}`, 'METROPOLIS RAIL & PORT FREIGHT');
        addBox(14.5, 3.0, 0.1, 16.5, 0.14 + eH - 2.0, 21.13, structSteelMat, 8);
        addSignBox(14.0, 2.6, 0.1, 16.5, 0.14 + eH - 2.0, 21.24, depotSignMat);
        addBox(0.1, 3.0, 16.5, 6.87, 0.14 + eH - 2.0, 0.0, structSteelMat, 8);
        addSignBox(0.1, 2.6, 16.0, 6.76, 0.14 + eH - 2.0, 0.0, depotSignMat);
        // Overhead yellow warehouse sack-hoist jib beams protruding above all 3 West dock doors!
        for (const dzHoist of [-12.0, 0.0, 12.0]) {
          addDockHoistJib(7.0, 6.4, dzHoist, -1, 0);
        }
        // Interior warehouse shelving racks, yellow aisle striping, shipping tally desk, freight scale & oil spills!
        addFloorAisleStripes(12.2, 0.0, 34.0, 2.3, true, 1.04);
        addSolidBox(1.4, 0.92, 2.4, 10.6, 1.04, -18.0, mats.weatheredWood, { refU: 4, castShadow: false });
        addFreightScaleAndCart(14.5, -17.8, 1.04);
        addWarehouseShelfRack(23.2, -9.0, 14.0, true, 1.04);
        addWarehouseShelfRack(23.2, 9.0, 14.0, true, 1.04);
        addCrateStack(15.5, -13.0, 2, 2, 2, 1.04);
        addCrateStack(15.5, 13.0, 2, 2, 2, 1.04);
        addOilSpill(16.2, 2.4, 2.2, 1.7, 1.04, 1.4, true);
        addInteriorPendantLamp(16.5, 7.8, -10.0, 0.34, 18);
        addInteriorPendantLamp(16.5, 7.8, 10.0, 0.34, 18);

        // Walkable timber loading platform (inset 4cm west of wall x=7.0 -> ZERO coplanar!) + hazard curb + south access ramp
        addSolidBox(2.74, 0.9, 36.0, 5.58, 0.14, -1.0, mats.weatheredWood, { refU: 6, addCollider: false });
        addBox(0.12, 0.24, 36.0, 4.18, 0.92, -1.0, hazardStripeMat, 4);
        floors.push({ minX: 4.2, maxX: 7.4, minZ: -19.0, maxZ: 17.0, y: 1.04 });
        addBox(2.74, 0.22, 4.4, 5.58, 0.52, 19.0, mats.weatheredWood, 6, 0.21, 0, 0);
        stairs.push({ minX: 4.2, maxX: 7.0, minZ: 17.0, maxZ: 21.2, axis: 'z', dir: -1, yLow: 0.14, yHigh: 1.04 });
        addCrateStack(5.58, -16.5, 1, 1, 2, 1.04);
        // Oil drum pair & glossy leak spill on dock margin (cleanly clear of doors and ramp!)
        addCyl(0.36, 0.36, 0.96, 8, 5.2, 1.04 + 0.48, 15.2, toolRedMat);
        addCyl(0.36, 0.36, 0.96, 8, 6.0, 1.04 + 0.48, 15.2, blastSteelMat);
        addOilSpill(5.5, 14.5, 1.1, 1.0, 1.04, 0.3);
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
        addFreightScaleAndCart(-14.0, 17.6, 1.04);
        addBox(0.32, 1.15, 0.72, -23.25, 2.45, 7.5, toolRedMat, 4); // Interior fire cabinet
        addSignBox(0.1, 0.95, 1.35, -23.38, 2.45, 10.2, gaugePanelMat); // Warehouse crane/lighting control panel
        // Multi-tier industrial storage shelving racks flanking the freight aisles
        addWarehouseShelfRack(-15.5, 21.2, 13.5, false, 1.04);
        addWarehouseShelfRack(15.5, 21.2, 13.5, false, 1.04);
        addWarehouseShelfRack(-21.2, 12.5, 12.0, true, 1.04);
        if (isAutoExport) {
          // Export Packing Shed interior: Brand-new 1930s sedans staged inside for export crating + timber frames + oil drips!
          addStaticVintageCar(-8.0, 14.5, Math.PI * 0.5, (col + row) % CAR_VARIANT_COUNT, 1.06);
          addStaticVintageCar(7.5, 14.5, -Math.PI * 0.5, (col + row + 2) % CAR_VARIANT_COUNT, 1.06);
          addOilSpill(-7.2, 14.5, 1.4, 1.2, 1.04, 0.4);
          addOilSpill(4.0, 10.6, 2.0, 1.6, 1.04, 1.8, true);
          addCrateStack(11.5, 10.5, 2, 2, 2, 1.04);
        } else {
          // Port Freight Warehouse interior: Heavy crate pallets, rolled steel coils, leaking oil drums & spills!
          addCrateStack(-8.5, 14.0, 3, 2, 2, 1.04);
          addCrateStack(8.5, 14.0, 3, 2, 2, 1.04);
          addOilSpill(-2.2, 14.5, 2.3, 1.9, 1.04, 0.9, true);
          addOilSpill(13.2, 10.4, 1.8, 1.5, 1.04, 2.2);
        }
        // Walkable Interior Loft Mezzanine Gallery along East bay (y = 4.9m) with stairs strictly inside north wall (z = 4.5..9.5)!
        addInteriorMezzanine(19.2, 14.0, 7.2, 9.0, 1.04, 4.9, 'z', 1, 'W');
        addInteriorPendantLamp(-12.0, 7.6, 13.5, 0.34, 18);
        addInteriorPendantLamp(6.0, 7.6, 13.5, 0.34, 18);

        // Raised walkable loading platform along the north face (inset 4cm north of wall z=3.0 -> ZERO coplanar!) + hazard curb!
        addSolidBox(40.0, 0.9, 2.74, 0.0, 0.14, 1.58, mats.weatheredWood, { refU: 6, addCollider: false });
        addBox(40.0, 0.24, 0.12, 0.0, 0.92, 0.18, hazardStripeMat, 4);
        floors.push({ minX: -20.0, maxX: 20.0, minZ: 0.2, maxZ: 3.5, y: 1.04 });
        addBox(4.4, 0.22, 2.74, -22.2, 0.52, 1.58, mats.weatheredWood, 6, 0, 0, 0.21);
        stairs.push({ minX: -24.4, maxX: -20.0, minZ: 0.2, maxZ: 3.0, axis: 'x', dir: 1, yLow: 0.14, yHigh: 1.04 });
        // Yellow dock bumper bollards, oil-drum cluster & dock oil slick (clear of doors!)
        for (const bxBol of [-18.2, -9.2, 9.2, 18.2]) {
          addCyl(0.13, 0.15, 0.95, 6, bxBol, 0.62, -0.05, mats.subwaySafetyYellow);
        }
        for (let di = 0; di < 3; di++) {
          addCyl(0.35, 0.35, 0.94, 8, 17.8 + di * 0.8, 1.04 + 0.47, 1.6, di % 2 === 0 ? toolRedMat : blastSteelMat);
        }
        addOilSpill(18.0, 1.6, 1.4, 1.0, 1.04, 0.5);
        addOilSpill(-4.5, -2.2, 2.2, 1.7, 0.14, 0.2); // Freight courtyard oil puddle in front of loading bay
        // Corrugated steel canopy overhanging the loading dock
        addBox(44.0, 0.35, 4.2, 0.0, 4.9, 1.1, corrugatedRustMat, 8);
        pushStaticBoxCaster(staticCasters, cx, cz, 0, 0.0, 4.9, 1.1, 44.0, 0.35, 4.2);
        pushRainShelterBox(rainShelters, cx, cz, 0, 0.0, 1.1, 22.0, 2.1, 0.14, 4.9);

        // Bold warehouse painted fascia signs on both South (harbor) & North (loading dock) faces (0..1 unit UVs!)
        const whSignMat = getFactorySignMat(
          isAutoExport ? 'EXPORT CRATING' : `WAREHOUSE ${whNum}`,
          isAutoExport ? 'METROPOLIS MOTOR SHIPPING' : 'METROPOLIS IRON & FREIGHT'
        );
        addBox(20.5, 3.4, 0.1, 0.0, 0.14 + whH - 2.0, 24.13, structSteelMat, 8);
        addSignBox(20.0, 3.0, 0.1, 0.0, 0.14 + whH - 2.0, 24.24, whSignMat);
        addBox(20.5, 3.4, 0.1, 0.0, 0.14 + whH - 2.0, 2.87, structSteelMat, 8);
        addSignBox(20.0, 3.0, 0.1, 0.0, 0.14 + whH - 2.0, 2.76, whSignMat);

        // North half: Walkable Secondary Brick Annex (West, clear of NE subway plaza!) + Freight Courtyard
        addHollowIndustrialHall(24.0, whH - 2.0, 18.0, -13.0, 0.14, -14.5, mats.darkBrick, [
          { face: 'S', offset: 0.0, width: 4.6, height: 3.8 },
          { face: 'E', offset: 0.0, width: 4.4, height: 3.8 },
        ]);
        addWindowsGrid(windowBatch, 24.0, whH - 2.0, 18.0, 0.14, rng, false, -13.0, -14.5, (_px, py) => py < 4.8);
        addRoofVentRow(-13.0, 0.14 + whH - 2.0 + 0.48, -14.5, 3, 6.5, false);
        // Furnished interior inside North Brick Annex (floorY = 0.20m) + workbench & oil spill!
        addWarehouseShelfRack(-16.5, -21.2, 13.0, false, 0.2);
        addCrateStack(-19.5, -13.0, 2, 2, 2, 0.2);
        addFactoryWorkbench(-5.2, -21.2, 0.2, false);
        addOilSpill(-10.5, -12.8, 2.0, 1.6, 0.2, 1.1, true);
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

      // Gravel/dirt industrial yard surface cleanly proud of 0.14m sidewalk (0.14..0.20m, ZERO coplanar!)
      const yardY = hasSubwayExclusion ? 0.14 : 0.2;
      if (!hasSubwayExclusion) {
        addBox(BLOCK_SIZE - 2.0, 0.06, BLOCK_SIZE - 2.0, 0, 0.17, 0, mats.yardDirt, 18);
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
        addBox(0.62, 0.42, 0.62, gx, 0.14 + 2.7, gz, hazardStripeMat, 4);
        addBox(0.62, 0.42, 0.62, gx, 0.14 + 1.2, gz, hazardStripeMat, 4);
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
        addSignBox(
          6.0,
          0.96,
          0.14,
          -21.5,
          3.72,
          24.3,
          getFactorySignMat('STORAGE YARD', side.toUpperCase() + ' DEPOT', '#282522', '#e8dfc8', '#b85c2a')
        );
        // Walkable concrete truck weighbridge scale platform right alongside SW gatehouse!
        addBox(7.2, 0.08, 3.8, -13.2, yardY + 0.04, 21.5, blastSteelMat, 8);
        addBox(7.4, 0.08, 0.16, -13.2, yardY + 0.06, 19.62, hazardStripeMat, 6);
        addBox(7.4, 0.08, 0.16, -13.2, yardY + 0.06, 23.38, hazardStripeMat, 6);
        addOilSpill(-13.2, 21.5, 1.6, 1.2, yardY + 0.08, 0.3);
      }

      const variant = Math.abs(hashCoords(seed, bx, bz, 919)) % 3;

      if (side === 'west') {
        // West Yards (adjacent to Steel Foundry): Massive Coal & Iron Ore Mounds + Gantry Crane + Steel Coils + Oil Spills
        addBulkMound(-11.0, -13.0, 19.0, 7.4, 15.0, variant === 0 ? ironOreMat : coalPileMat, 0);
        addBulkMound(-10.5, 8.0, 17.0, 6.2, 14.0, variant === 2 ? slagPileMat : ironOreMat, Math.PI * 0.5);
        addOverheadGantry(11.5, 11.5, 20.0, 20.0, 10.0, variant === 0 ? -3.0 : 4.0);
        addSteelCoilAndBeamStack(11.5, 11.5, structSteelMat);
        addOilSpill(5.5, 2.0, 2.8, 2.2, yardY, 0.9, true);
        if (!hasSubwayExclusion) {
          addCrateStack(13.5, -14.5, 3, 3, 2);
          addCableSpoolsAndCulverts(22.5, -21.5);
        }
      } else if (side === 'east') {
        // East Yards (adjacent to Car Plant): Fuel Tank Farm + Export Crates + Overflow Finished Cars + Fuel Oil Spills
        if (variant === 0) {
          // Cylindrical Steel Oil / Fuel Tank Farm with concrete containment berm & crude oil seepage slicks!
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
          addOilSpill(-11.5, -11.5, 3.6, 3.2, 1.24, 0.6); // Dark crude oil pooled on containment berm between tanks!
          addOilSpill(1.5, -3.5, 2.8, 2.1, yardY, 1.4, true);
          addCrateStack(13.0, 13.0, 4, 4, 3);
          addCableSpoolsAndCulverts(-17.5, 11.5);
        } else {
          // Export Crating & Overflow Finished Vehicle Staging Yard
          addCrateStack(-12.0, -13.0, 4, 4, 3);
          addCrateStack(-10.0, 10.0, 3, 3, 2);
          for (let ci = 0; ci < 3; ci++) {
            addStaticVintageCar(10.5 + ci * 5.2, 10.5, 0, (bx + bz + ci) % CAR_VARIANT_COUNT, yardY);
            addStaticVintageCar(10.5 + ci * 5.2, 18.0, 0, (bx + bz + ci + 2) % CAR_VARIANT_COUNT, yardY);
          }
          addOilSpill(15.5, 14.5, 2.2, 1.6, yardY, 0.5);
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
          addOilSpill(8.2, -4.0, 2.3, 1.8, yardY, 0.4, true);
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

          addOilSpill(4.5, 3.5, 2.5, 2.0, yardY, 1.2, true);
          addCrateStack(13.5, 12.5, 4, 3, 3);
          if (!hasSubwayExclusion) {
            addCableSpoolsAndCulverts(1.0, -21.0);
            // Pair of vertical grain/cement/flux storage silos with climbable caged ladders, walkable top decks & connecting catwalk!
            const siloTopY = 15.14;
            const siloZ = -14.5;
            const siloXs = [9.5, 18.5] as const;
            for (let si = 0; si < siloXs.length; si++) {
              const sx = siloXs[si];
              addCyl(3.4, 3.4, 14.92, 12, sx, 0.14 + 7.46, siloZ, tankWhiteMat);
              // Steel top deck cap plate (y = 15.06..15.14 -> zero coplanar with cylinder top at 15.06!)
              addCyl(3.48, 3.48, 0.08, 12, sx, siloTopY - 0.04, siloZ, structSteelMat);
              pushStaticPrismCaster(staticCasters, unitCyl10Occluder, cx, cz, 0, sx, 0.14 + 7.5, siloZ, 3.4, 15.0, 3.4);
              // Body collider stops cleanly below the walkable roof deck (15.00 < 15.14 + 0.38)
              colliders.push(localBoxToWorldAABB(cx, cz, 0, sx, siloZ, 3.5, 3.5, siloTopY - 0.14, 0.14));
              skyObstacles.push(localBoxToWorldAABB(cx, cz, 0, sx, siloZ, 3.6, 3.6, siloTopY + 1.2, 0.14));
              floors.push({ minX: sx - 3.25, maxX: sx + 3.25, minZ: siloZ - 3.25, maxZ: siloZ + 3.25, y: siloTopY });

              // 12-sided steel perimeter safety railing around silo top (leaving open gates at South ladder & inner catwalk bridge!)
              const rRail = 3.24;
              const bridgeSeg = si === 0 ? 0 : 6; // East (+X) on West silo, West (-X) on East silo
              for (let k = 0; k < 12; k++) {
                if (k === 3 || k === bridgeSeg) continue; // k=3 is South (+Z) ladder gate
                const a0 = (k - 0.5) * (Math.PI / 6);
                const a1 = (k + 0.5) * (Math.PI / 6);
                const x0 = sx + rRail * Math.cos(a0);
                const z0 = siloZ + rRail * Math.sin(a0);
                const x1 = sx + rRail * Math.cos(a1);
                const z1 = siloZ + rRail * Math.sin(a1);
                const mx = (x0 + x1) * 0.5;
                const mz = (z0 + z1) * 0.5;
                const segLen = Math.hypot(x1 - x0, z1 - z0);
                const ry = Math.atan2(-(z1 - z0), x1 - x0);
                addBox(segLen, 0.055, 0.055, mx, siloTopY + 1.02, mz, structSteelMat, 2, 0, ry, 0);
                addBox(segLen, 0.045, 0.045, mx, siloTopY + 0.52, mz, structSteelMat, 2, 0, ry, 0);
                addBox(0.055, 1.02, 0.055, x0, siloTopY + 0.51, z0, structSteelMat, 2);
                const nextK = (k + 1) % 12;
                if (nextK === 3 || nextK === bridgeSeg) {
                  addBox(0.055, 1.02, 0.055, x1, siloTopY + 0.51, z1, structSteelMat, 2);
                }
                colliders.push(
                  localRotatedBoxToWorldOBB(cx + mx, cz + mz, ry, 0, 0, segLen * 0.5, 0.06, siloTopY + 1.35, siloTopY - 0.1)
                );
              }
              // Yellow step-off caution strip at South ladder gate
              addBox(1.20, 0.03, 0.22, sx, siloTopY + 0.015, siloZ + 3.00, mats.subwaySafetyYellow, 2);

              // Climbable caged steel ladder mounted on the South face of each storage silo
              addClimbableSiloLadder(
                `ind_yard_silo_${bx}_${bz}_${si}`,
                si === 0 ? 'West Storage Silo Ladder' : 'East Storage Silo Ladder',
                sx,
                siloZ + 3.60,
                0.14,
                siloTopY,
                'S',
                0.20,
                undefined,
                undefined,
                3.6
              );
            }
            // Connecting steel catwalk bridge spanning between the two storage silo tops (0.02m proud of silo caps -> zero coplanar!)
            const bridgeLen = 2.90;
            const bridgeW = 1.68;
            const bridgeX = 14.0;
            addBox(bridgeLen, 0.14, bridgeW, bridgeX, siloTopY - 0.05, siloZ, structSteelMat, 4);
            pushStaticBoxCaster(staticCasters, cx, cz, 0, bridgeX, siloTopY - 0.05, siloZ, bridgeLen, 0.14, bridgeW);
            floors.push({ minX: 12.25, maxX: 15.75, minZ: siloZ - 0.86, maxZ: siloZ + 0.86, y: siloTopY + 0.02 });
            addRoofRailSpan(12.63, siloZ - 0.84, 15.37, siloZ - 0.84, siloTopY + 0.02);
            addRoofRailSpan(12.63, siloZ + 0.84, 15.37, siloZ + 0.84, siloTopY + 0.02);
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

    // Industrial Zone Workers (Steelworkers, Machinists, Foremen, Dockworkers) on open sidewalks & yard aprons
    const rawIndustrialSpots =
      role === 'yard'
        ? [
            { x: -27.2, z: -12.0, y: 0.14, rotY: 1.35 + rng() * 0.5, withLetter: false },
            { x: 27.2, z: 12.0, y: 0.14, rotY: -1.65 + rng() * 0.5, withLetter: false },
            { x: -12.0, z: 27.2, y: 0.14, rotY: 2.9 + rng() * 0.5, withLetter: false },
            { x: 12.0, z: -27.2, y: 0.14, rotY: -0.25 + rng() * 0.5, withLetter: false },
            { x: -4.0, z: 24.5, y: 0.2, rotY: 0.15 + rng() * 0.6, withLetter: false },
            { x: 24.5, z: -3.5, y: 0.2, rotY: -1.4 + rng() * 0.6, withLetter: false },
          ]
        : [
            { x: -27.2, z: -10.5, y: 0.14, rotY: 1.3 + rng() * 0.6, withLetter: false },
            { x: 27.2, z: 10.5, y: 0.14, rotY: -1.6 + rng() * 0.6, withLetter: false },
            { x: -17.5, z: 27.2, y: 0.14, rotY: 2.85 + rng() * 0.6, withLetter: false },
            { x: 17.5, z: 27.2, y: 0.14, rotY: 3.15 + rng() * 0.5, withLetter: false },
            { x: -17.5, z: -27.2, y: 0.14, rotY: -0.2 + rng() * 0.6, withLetter: false },
            { x: 17.5, z: -27.2, y: 0.14, rotY: 0.2 + rng() * 0.5, withLetter: false },
            { x: -27.2, z: 16.0, y: 0.14, rotY: 1.65 + rng() * 0.5, withLetter: false },
            { x: 27.2, z: -16.0, y: 0.14, rotY: -1.25 + rng() * 0.5, withLetter: false },
          ];
    const filteredIndustrialSpots = rawIndustrialSpots.filter((s) => {
      if (isRailSpine && Math.abs(s.x) < 14.5) return false;
      if (
        hasSubway &&
        s.x >= MAIN_STAIR_MIN_X - 1.5 &&
        s.x <= MAIN_STAIR_MAX_X + 1.5 &&
        s.z >= MAIN_STAIR_TOP_Z - 1.5 &&
        s.z <= MAIN_STAIR_BOT_Z + 1.5
      ) {
        return false;
      }
      if (hasSouthSubwayEntry && s.x >= 6.0 && s.x <= 20.5 && s.z >= -26.5 && s.z <= -18.5) {
        return false;
      }
      return true;
    });
    if (filteredIndustrialSpots.length > 0) {
      const startIdx = Math.abs(hashCoords(seed, bx, bz, 947)) % filteredIndustrialSpots.length;
      const orderedIndustrialSpots = [
        ...filteredIndustrialSpots.slice(startIdx),
        ...filteredIndustrialSpots.slice(0, startIdx),
      ];
      placeStreetCrowdAndLetters(
        surfaceGroup,
        orderedIndustrialSpots,
        bx,
        bz,
        cx,
        cz,
        0,
        key,
        blockName,
        rng,
        artifacts,
        lightAnchors,
        staticCasters,
        {
          zone: 'industrial',
          maxCount: role === 'yard' ? 1 : 2,
          colliders,
          colliderPad: 0.85,
        }
      );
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
      ladders: ladders.length > 0 ? ladders : undefined,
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
