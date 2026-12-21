import * as THREE from 'three';
import {
  CityBlockRecord,
  CollisionBox,
  LightAnchor,
} from '../../types/world';
import { StaticShadowCaster } from '../shadowVolumes';
import {
  BLOCK_SIZE,
  CityBuilderContext,
  GRID_STEP,
  applyBoxWorldUVs,
  bakeGroupToParts,
  localBoxToWorldAABB,
  pushLightAnchor,
} from './shared';
import { StreetPropsGenerator } from './streetProps';
import { WEST_RAIL_PLATFORM_Y, WEST_RAIL_TERMINAL_BUMPER_Z } from './westRailNetwork';

/**
 * Builds Union West Terminal on block (-1, 0) immediately west of Union Station.
 * - Preserves the east sidewalk strip (lx ∈ [25.5, 29.0], world x ∈ [-44.5, -41.0])
 *   completely flat at y = 0.14 for the Opposite Union Streetcar Platform.
 * - Art Deco limestone headhouse with 3 tall open arched portals facing Union Station.
 * - Vaulted glass-and-steel train shed spanning Track 1 (x = -105.0) & Track 2 (x = -98.2).
 * - Three 51.7m high-level platforms (z ∈ [-25.5, +26.2]) at y = 1.05 connected by
 *   a grand concourse ramp & south cross-platform behind buffer stops.
 */
export function createWestTerminalGenerator(
  ctx: CityBuilderContext,
  streetProps: StreetPropsGenerator
) {
  const {
    mats,
    isSoftwareGl,
    regGeo,
    streetPlaneGeo,
    sidewalkGeo,
    pushStaticBoxCaster,
    finalizeBlockShadowMesh,
  } = ctx;
  const { buildStreetlamp } = streetProps;

  // Terminal deck/platform local X bounds relative to cx = -70.0
  //   West Platform:       wx ∈ [-110.2, -106.6] -> lx ∈ [-40.2, -36.6] (clear of (-2, 0) sidewalk at -111.0)
  //   Track 1:             wx = -105.0           -> lx = -35.0
  //   Center Island Plat:  wx ∈ [-103.4, -99.8]  -> lx ∈ [-33.4, -29.8]
  //   Track 2:             wx = -98.2            -> lx = -28.2
  //   East Concourse Plat: wx ∈ [-96.6, -84.0]   -> lx ∈ [-26.6, -14.0]
  //   Concourse Ramp:      wx ∈ [-84.0, -78.0]   -> lx ∈ [-14.0, -8.0] (0.20 → 1.05)
  //   Headhouse:           wx ∈ [-60.0, -46.0]   -> lx ∈ [10.0, 24.0]
  //   Streetcar strip:     wx ∈ [-44.5, -41.0]   -> lx ∈ [25.5, 29.0] (UNTOUCHED y = 0.14)

  const glassRoofMat = ctx.regMat(
    new THREE.MeshStandardMaterial({
      color: 0xaec8d6,
      roughness: 0.22,
      metalness: 0.18,
      transparent: true,
      opacity: 0.42,
      side: THREE.DoubleSide,
      depthWrite: false,
    })
  );

  const safetyStripMat = ctx.regMat(
    new THREE.MeshStandardMaterial({
      color: 0xd9a834,
      roughness: 0.65,
      metalness: 0.05,
    })
  );

  const shedSteelMat = ctx.regMat(
    new THREE.MeshStandardMaterial({
      color: 0x2c343d,
      roughness: 0.46,
      metalness: 0.72,
    })
  );

  const concourseMarbleMat = ctx.regMat(
    new THREE.MeshStandardMaterial({
      color: 0xd6cfc0,
      roughness: 0.36,
      metalness: 0.06,
    })
  );

  const trackSign1Mat = mats.createUnionSignMaterial('TRACK 1 · WEST', 'SILVER ZEPHYR · NORTH');
  const trackSign2Mat = mats.createUnionSignMaterial('TRACK 2 · EAST', 'SILVER COMET · NORTH');
  const headhouseSignMat = mats.createUnionSignMaterial(
    'UNION WEST TERMINAL',
    'SILVER STREAMLINER EXPRESS'
  );
  const depBoardMat = mats.createUnionSignMaterial(
    'DEPARTURES · EVERY 4 MIN',
    'SECTOR 20 · 40 · 60 NORTH'
  );

  const shedArchGeo = regGeo(new THREE.TorusGeometry(24.25, 0.28, 6, 20, Math.PI));
  const platformColumnGeo = regGeo(new THREE.CylinderGeometry(0.16, 0.21, 6.0, 8));
  const benchSeatGeo = regGeo(new THREE.BoxGeometry(2.4, 0.12, 0.56));
  const benchBackGeo = regGeo(new THREE.BoxGeometry(2.4, 0.52, 0.09));
  const benchLegGeo = regGeo(new THREE.BoxGeometry(0.1, 0.44, 0.5));

  function buildWestTerminalBlock(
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
    const lightAnchors: LightAnchor[] = [];
    const staticCasters: StaticShadowCaster[] = [];

    // Base street asphalt & sidewalk (east strip stays completely flat at y = 0.14)
    const street = new THREE.Mesh(streetPlaneGeo, mats.asphalt);
    street.receiveShadow = true;
    surfaceGroup.add(street);

    const sidewalk = new THREE.Mesh(sidewalkGeo, mats.sidewalk);
    sidewalk.position.y = 0.07;
    sidewalk.receiveShadow = true;
    surfaceGroup.add(sidewalk);

    const bakeGroup = new THREE.Group();
    const tmpGeos: THREE.BufferGeometry[] = [];
    const regTmp = <T extends THREE.BufferGeometry>(g: T): T => {
      tmpGeos.push(g);
      return g;
    };

    const addBox = (
      w: number,
      h: number,
      d: number,
      lx: number,
      ly: number,
      lz: number,
      mat: THREE.Material,
      uvScale = 12,
      castShadow = false
    ) => {
      const geo = regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(w, h, d), w, h, d, uvScale));
      const m = new THREE.Mesh(geo, mat);
      m.position.set(lx, ly, lz);
      m.receiveShadow = true;
      bakeGroup.add(m);
      if (castShadow) {
        pushStaticBoxCaster(staticCasters, cx, cz, 0, lx, ly, lz, w, h, d);
      }
      return m;
    };

    const addSolidBox = (
      w: number,
      h: number,
      d: number,
      lx: number,
      ly: number,
      lz: number,
      mat: THREE.Material,
      uvScale = 12
    ) => {
      addBox(w, h, d, lx, ly, lz, mat, uvScale, true);
      colliders.push(
        localBoxToWorldAABB(cx, cz, 0, lx, lz, w * 0.5, d * 0.5, ly + h * 0.5, ly - h * 0.5)
      );
    };

    // -------------------------------------------------------------------------
    // 1. Concourse Slab, Three 51.7m High-Level Platforms, Cross-Platform & Ramps
    // -------------------------------------------------------------------------
    const platZMin = -25.5;
    const platZMax = WEST_RAIL_TERMINAL_BUMPER_Z; // 26.2
    const platLen = platZMax - platZMin; // 51.7m
    const platCenterZ = (platZMin + platZMax) * 0.5; // +0.35

    // Main concourse terrazzo floor inside headhouse & apron (lx ∈ [-8.0, 24.5], lz ∈ [-25.5, 26.2])
    addBox(32.5, 0.20, platLen, 8.25, 0.10, platCenterZ, concourseMarbleMat, 16, false);

    // West Platform (lx ∈ [-40.2, -36.6])
    addBox(3.6, WEST_RAIL_PLATFORM_Y, platLen, -38.4, WEST_RAIL_PLATFORM_Y * 0.5, platCenterZ, mats.limestone, 12, true);
    addBox(0.24, 0.03, platLen - 0.6, -36.78, WEST_RAIL_PLATFORM_Y + 0.015, platCenterZ, safetyStripMat, 8, false);

    // Center Island Platform (lx ∈ [-33.4, -29.8])
    addBox(3.6, WEST_RAIL_PLATFORM_Y, platLen, -31.6, WEST_RAIL_PLATFORM_Y * 0.5, platCenterZ, mats.limestone, 12, true);
    addBox(0.24, 0.03, platLen - 0.6, -33.22, WEST_RAIL_PLATFORM_Y + 0.015, platCenterZ, safetyStripMat, 8, false);
    addBox(0.24, 0.03, platLen - 0.6, -29.98, WEST_RAIL_PLATFORM_Y + 0.015, platCenterZ, safetyStripMat, 8, false);

    // East Concourse Platform (lx ∈ [-26.6, -14.0])
    addBox(12.6, WEST_RAIL_PLATFORM_Y, platLen, -20.3, WEST_RAIL_PLATFORM_Y * 0.5, platCenterZ, concourseMarbleMat, 14, true);
    addBox(0.24, 0.03, platLen - 0.6, -26.42, WEST_RAIL_PLATFORM_Y + 0.015, platCenterZ, safetyStripMat, 8, false);

    // South cross-platform connecting all 3 platforms behind the buffer stops (lz ∈ [26.2, 28.8])
    const crossZMin = WEST_RAIL_TERMINAL_BUMPER_Z;
    const crossZMax = 28.8;
    const crossLen = crossZMax - crossZMin; // 2.6m
    const crossCenterZ = (crossZMin + crossZMax) * 0.5;
    addBox(22.6, WEST_RAIL_PLATFORM_Y, crossLen, -25.3, WEST_RAIL_PLATFORM_Y * 0.5, crossCenterZ, mats.limestone, 12, true);

    // Grand concourse ramp descending smoothly eastwards (lx ∈ [-14.0, -8.0], y: 1.05 ↔ 0.20)
    const rampX0 = -14.0;
    const rampX1 = -8.0;
    const rampLen = Math.hypot(rampX1 - rampX0, WEST_RAIL_PLATFORM_Y - 0.20);
    const rampAngle = Math.atan2(WEST_RAIL_PLATFORM_Y - 0.20, rampX1 - rampX0);
    const rampGeo = regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(rampLen, 0.22, 42.0), rampLen, 0.22, 42.0, 12));
    const rampMesh = new THREE.Mesh(rampGeo, concourseMarbleMat);
    rampMesh.position.set((rampX0 + rampX1) * 0.5, (WEST_RAIL_PLATFORM_Y + 0.20) * 0.5 - 0.11, 0.5);
    rampMesh.rotation.z = -rampAngle;
    rampMesh.receiveShadow = true;
    bakeGroup.add(rampMesh);
    // Solid fill cheek panels flanking ramp north/south
    addBox(6.0, 0.85, 0.42, -11.0, 0.625, -20.7, mats.unionLimestone, 8, true);
    addBox(6.0, 0.85, 0.42, -11.0, 0.625, 21.7, mats.unionLimestone, 8, true);
    colliders.push(localBoxToWorldAABB(cx, cz, 0, -11.0, -20.7, 3.0, 0.25, 1.35, 0.1));
    colliders.push(localBoxToWorldAABB(cx, cz, 0, -11.0, 21.7, 3.0, 0.25, 1.35, 0.1));

    // West Platform South Ramp down to sidewalk (lx ∈ [-40.2, -36.6], lz ∈ [26.2, 28.8], y: 1.05 ↔ 0.14)
    const wpRampSpan = crossLen;
    const wpRampLen = Math.hypot(wpRampSpan, WEST_RAIL_PLATFORM_Y - 0.14);
    const wpRampAng = Math.atan2(WEST_RAIL_PLATFORM_Y - 0.14, wpRampSpan);
    const wpRampGeo = regTmp(applyBoxWorldUVs(new THREE.BoxGeometry(3.6, 0.20, wpRampLen), 3.6, 0.20, wpRampLen, 8));
    const wpRampMesh = new THREE.Mesh(wpRampGeo, mats.limestone);
    wpRampMesh.position.set(-38.4, (WEST_RAIL_PLATFORM_Y + 0.14) * 0.5 - 0.10, crossCenterZ);
    wpRampMesh.rotation.x = wpRampAng;
    wpRampMesh.receiveShadow = true;
    bakeGroup.add(wpRampMesh);

    // -------------------------------------------------------------------------
    // 2. Art Deco Limestone Headhouse (lx ∈ [10.0, 24.0], facing Union Station)
    //    Three wide open arched portals along east facade (lx = 23.4)
    // -------------------------------------------------------------------------
    const wallH = 12.6;
    addSolidBox(1.2, wallH, 12.0, 23.4, wallH * 0.5, -19.5, mats.unionLimestone, 14);
    addSolidBox(1.2, wallH, 12.0, 23.4, wallH * 0.5, 19.5, mats.unionLimestone, 14);
    // Two interior fluted piers separating the 3 tall open portals ([-13.5,-6.0], [-4.0,4.0], [6.0,13.5])
    addSolidBox(1.3, wallH, 2.0, 23.4, wallH * 0.5, -5.0, mats.unionLimestone, 10);
    addSolidBox(1.3, wallH, 2.0, 23.4, wallH * 0.5, 5.0, mats.unionLimestone, 10);
    // Entablature & Art Deco stepped parapet above portals (portal clear height = 7.6m)
    addBox(1.6, 5.0, 27.6, 23.4, 7.6 + 2.5, 0.0, mats.unionLimestone, 14, true);
    addBox(2.0, 0.55, 51.4, 23.4, wallH + 0.275, 0.0, mats.agedBrass, 10, false);
    addBox(1.8, 2.2, 18.0, 23.4, wallH + 1.65, 0.0, mats.unionLimestone, 12, true);

    // North & south headhouse side walls
    addSolidBox(14.0, wallH, 1.1, 17.0, wallH * 0.5, -24.95, mats.unionLimestone, 14);
    addSolidBox(14.0, wallH, 1.1, 17.0, wallH * 0.5, 24.95, mats.unionLimestone, 14);

    // Headhouse flat roof & brass clerestory monitor
    addBox(14.6, 0.85, 51.2, 17.0, wallH - 0.42, 0.0, mats.sootConcrete, 14, true);
    addBox(8.2, 2.6, 32.0, 17.0, wallH + 1.3, 0.0, mats.unionLimestone, 12, true);
    addBox(8.6, 0.35, 32.4, 17.0, wallH + 2.75, 0.0, mats.agedBrass, 10, false);

    // Illuminated east facade sign facing Union Station
    const hhSign = new THREE.Mesh(regTmp(new THREE.PlaneGeometry(14.4, 2.15)), headhouseSignMat);
    hhSign.position.set(24.34, 9.85, 0.0);
    hhSign.rotation.y = Math.PI / 2;
    bakeGroup.add(hhSign);

    // Departure board inside headhouse facing entering passengers
    addBox(0.28, 3.1, 10.6, 10.8, 5.2, 0.0, shedSteelMat, 6, false);
    const depSign = new THREE.Mesh(regTmp(new THREE.PlaneGeometry(10.0, 2.6)), depBoardMat);
    depSign.position.set(11.0, 5.2, 0.0);
    depSign.rotation.y = Math.PI / 2;
    bakeGroup.add(depSign);

    // Brass ticket booth on the south side of the concourse (clear of center axis & ramps)
    addSolidBox(4.0, 2.8, 6.2, 15.5, 0.20 + 1.4, 13.8, mats.mahoganyWood, 6);
    addBox(4.25, 0.18, 6.45, 15.5, 0.20 + 2.89, 13.8, mats.agedBrass, 6, false);
    pushLightAnchor(lightAnchors, cx, cz, 0, 15.5, 3.8, 13.8, 0xffd796, 10, 16, 1.35, rng() * Math.PI * 2, false);

    // Interior concourse structural columns
    for (const colZ of [-17.0, -9.5, 9.5, 17.0]) {
      for (const colX of [10.4, 17.8]) {
        if (colX === 17.8 && colZ > 10 && colZ < 17) continue;
        addSolidBox(0.85, wallH - 0.8, 0.85, colX, (wallH - 0.8) * 0.5, colZ, mats.limestone, 8);
      }
    }

    // -------------------------------------------------------------------------
    // 3. Vaulted Glass-and-Steel Train Shed (spanning lx ∈ [-38.5, 10.0])
    //    springY = 6.2m -> arch peak ≈ 16.4m
    // -------------------------------------------------------------------------
    const shedCenterX = -14.25;
    const shedZMin = -25.0;
    const shedZMax = 26.2;
    const springY = 6.2;

    for (let z = shedZMin; z <= shedZMax + 0.01; z += 8.53) {
      const col = new THREE.Mesh(platformColumnGeo, shedSteelMat);
      col.position.set(-38.5, WEST_RAIL_PLATFORM_Y + 3.0, z);
      bakeGroup.add(col);
      pushStaticBoxCaster(staticCasters, cx, cz, 0, -38.5, WEST_RAIL_PLATFORM_Y + 3.0, z, 0.42, 6.0, 0.42);
      colliders.push(
        localBoxToWorldAABB(cx, cz, 0, -38.5, z, 0.28, 0.28, WEST_RAIL_PLATFORM_Y + 6.0, WEST_RAIL_PLATFORM_Y)
      );

      const arch = new THREE.Mesh(shedArchGeo, shedSteelMat);
      arch.position.set(shedCenterX, springY, z);
      arch.scale.set(1, 0.42, 1);
      bakeGroup.add(arch);
    }

    addBox(0.55, 0.48, shedZMax - shedZMin, -38.5, springY, (shedZMin + shedZMax) * 0.5, shedSteelMat, 12, true);
    addBox(0.55, 0.48, shedZMax - shedZMin, 10.0, springY, (shedZMin + shedZMax) * 0.5, shedSteelMat, 12, true);
    addBox(0.5, 0.42, shedZMax - shedZMin, shedCenterX, springY + 24.25 * 0.42, (shedZMin + shedZMax) * 0.5, shedSteelMat, 12, false);

    const vaultGeo = regTmp(
      new THREE.CylinderGeometry(24.25, 24.25, shedZMax - shedZMin, 16, 1, true, 0, Math.PI)
    );
    vaultGeo.rotateZ(Math.PI / 2);
    vaultGeo.rotateY(Math.PI / 2);
    const vaultMesh = new THREE.Mesh(vaultGeo, glassRoofMat);
    vaultMesh.position.set(shedCenterX, springY, (shedZMin + shedZMax) * 0.5);
    vaultMesh.scale.set(1, 0.42, 1);
    surfaceGroup.add(vaultMesh);

    // -------------------------------------------------------------------------
    // 4. Platform Furniture, Overhead Track Signs & Warm Lighting
    // -------------------------------------------------------------------------
    const addBench = (lx: number, ly: number, lz: number, rotY = 0) => {
      const g = new THREE.Group();
      const seat = new THREE.Mesh(benchSeatGeo, mats.mahoganyWood);
      seat.position.y = 0.46;
      const back = new THREE.Mesh(benchBackGeo, mats.mahoganyWood);
      back.position.set(0, 0.74, -0.24);
      const legL = new THREE.Mesh(benchLegGeo, shedSteelMat);
      legL.position.set(-0.98, 0.22, 0);
      const legR = new THREE.Mesh(benchLegGeo, shedSteelMat);
      legR.position.set(0.98, 0.22, 0);
      g.add(seat, back, legL, legR);
      g.position.set(lx, ly, lz);
      g.rotation.y = rotY;
      bakeGroup.add(g);
    };

    for (const bzOff of [-15.0, -5.0, 5.0, 15.0]) {
      addBench(-18.5, WEST_RAIL_PLATFORM_Y, bzOff, Math.PI / 2);
      addBench(-31.6, WEST_RAIL_PLATFORM_Y, bzOff, 0);
    }
    addBench(2.0, 0.20, -14.0, Math.PI / 2);
    addBench(2.0, 0.20, -4.5, Math.PI / 2);
    addBench(2.0, 0.20, 4.5, Math.PI / 2);

    // Overhead Track 1 & Track 2 Art Deco blade signs
    const addTrackSign = (lx: number, lz: number, mat: THREE.Material) => {
      addBox(0.1, 1.4, 0.1, lx - 1.5, 5.45, lz, shedSteelMat, 4, false);
      addBox(0.1, 1.4, 0.1, lx + 1.5, 5.45, lz, shedSteelMat, 4, false);
      const faceF = new THREE.Mesh(regTmp(new THREE.PlaneGeometry(3.4, 0.92)), mat);
      faceF.position.set(lx, 4.75, lz + 0.08);
      const faceB = new THREE.Mesh(regTmp(new THREE.PlaneGeometry(3.4, 0.92)), mat);
      faceB.position.set(lx, 4.75, lz - 0.08);
      faceB.rotation.y = Math.PI;
      bakeGroup.add(faceF, faceB);
    };
    addTrackSign(-35.0, -18.5, trackSign1Mat);
    addTrackSign(-28.2, -18.5, trackSign2Mat);

    // Warm concourse & platform light anchors
    for (const lz of [-18.0, -6.0, 6.0, 18.0]) {
      pushLightAnchor(lightAnchors, cx, cz, 0, -21.0, 5.5, lz, 0xffdba0, 14, 24, 1.25, rng() * Math.PI * 2, false);
      pushLightAnchor(lightAnchors, cx, cz, 0, -31.6, 5.3, lz, 0xffdba0, 13, 22, 1.15, rng() * Math.PI * 2, false);
    }
    pushLightAnchor(lightAnchors, cx, cz, 0, 17.0, 9.2, -8.0, 0xffe0ad, 18, 28, 1.4, rng() * Math.PI * 2, false);
    pushLightAnchor(lightAnchors, cx, cz, 0, 17.0, 9.2, 8.0, 0xffe0ad, 18, 28, 1.4, rng() * Math.PI * 2, false);

    // Decorative corner streetlamps on the untouched outer sidewalks
    for (const [lx, lz] of [
      [26.5, -26.5],
      [26.5, 26.5],
      [-26.5, -26.5],
    ] as const) {
      const lamp = buildStreetlamp(mats);
      lamp.position.set(lx, 0.14, lz);
      surfaceGroup.add(lamp);
      pushLightAnchor(lightAnchors, cx, cz, 0, lx, 5.5, lz, 0xffd796, 14, 24, 1.0, rng() * Math.PI * 2, false);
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

    skyObstacles.push({
      minX: cx - 42,
      maxX: cx + 26,
      minY: 0,
      maxY: 17.2,
      minZ: cz - 27,
      maxZ: cz + 29,
    });

    const boundingBox = new THREE.Box3(
      new THREE.Vector3(cx - 44, -12, cz - 38),
      new THREE.Vector3(cx + 38, 20, cz + 38)
    );

    void BLOCK_SIZE;
    void GRID_STEP;

    return {
      key,
      bx,
      bz,
      kind: 'west_terminal',
      name: 'Union West · Silver Zephyr Terminal',
      group: blockGroup,
      surfaceGroup,
      boundingBox,
      colliders,
      skyObstacles,
      artifacts: [],
      lightAnchors,
      shadowVolumeMesh,
      shadowVolumeBounds,
    };
  }

  return { buildWestTerminalBlock };
}
