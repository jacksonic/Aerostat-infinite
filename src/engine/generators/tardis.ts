import * as THREE from 'three';
import { CollisionBox, LightAnchor } from '../../types/world';
import { StaticShadowCaster } from '../shadowVolumes';
import {
  CityBuilderContext,
  bakeGroupToParts,
  localRotatedBoxToWorldOBB,
} from './shared';

export interface TardisPlacementResult {
  group: THREE.Group;
  beacon: {
    mat: THREE.MeshStandardMaterial;
    phase: number;
    pulseRate: number;
    minEmissive: number;
    maxEmissive: number;
  };
  lightAnchor: LightAnchor;
}

export interface TardisGenerator {
  buildTardis: (
    cx: number,
    cz: number,
    lx: number,
    baseY: number,
    lz: number,
    rotY: number,
    colliders: CollisionBox[],
    lightAnchors: LightAnchor[],
    staticCasters: StaticShadowCaster[],
    phase?: number
  ) => TardisPlacementResult;
}

/**
 * Generates Doctor Who's iconic 1960s blue British Police Box (TARDIS) with:
 * - Stepped timber plinth, proud corner posts, recessed 4-row panelled walls & 6-pane frosted windows
 * - 4 backlit "POLICE PUBLIC CALL BOX" top signs + illuminated "PULL TO OPEN" front door notice + St. John badge
 * - Stepped pyramidal roof topped by a Fresnel glass lantern with a single dimly pulsing white light
 */
export function createTardisGenerator(ctx: CityBuilderContext): TardisGenerator {
  const { mats, isSoftwareGl, pushStaticBoxCaster } = ctx;

  function buildTardis(
    cx: number,
    cz: number,
    lx: number,
    baseY: number,
    lz: number,
    rotY: number,
    colliders: CollisionBox[],
    lightAnchors: LightAnchor[],
    staticCasters: StaticShadowCaster[],
    phase = 0.6
  ): TardisPlacementResult {
    const root = new THREE.Group();
    root.name = 'tardis_police_box';
    root.position.set(lx, baseY, lz);
    root.rotation.y = rotY;

    const bakeGroup = new THREE.Group();
    const tmpGeos: THREE.BufferGeometry[] = [];
    const regTmp = <T extends THREE.BufferGeometry>(g: T): T => {
      tmpGeos.push(g);
      return g;
    };

    const addBakedBox = (
      w: number,
      h: number,
      d: number,
      x: number,
      y: number,
      z: number,
      mat: THREE.Material,
      parent: THREE.Object3D = bakeGroup
    ) => {
      const m = new THREE.Mesh(regTmp(new THREE.BoxGeometry(w, h, d)), mat);
      m.position.set(x, y, z);
      m.receiveShadow = true;
      parent.add(m);
      return m;
    };

    // 1. Stepped Base Plinth (bottom +0.005 above floor to prevent z-fighting with travertine)
    addBakedBox(1.66, 0.09, 1.66, 0, 0.05, 0, mats.tardisBlueWood);
    addBakedBox(1.54, 0.095, 1.54, 0, 0.128, 0, mats.tardisBlueWood);

    // 2. Four Thick Proud Corner Pillars (x, z in [±0.530..±0.740], y in [0.160..2.570])
    for (const sx of [-0.635, 0.635]) {
      for (const sz of [-0.635, 0.635]) {
        addBakedBox(0.21, 2.41, 0.21, sx, 1.365, sz, mats.tardisBlueWood);
      }
    }

    // 3. Four Recessed Panelled Faces (Front +Z has doors, notice sign, St. John badge & chrome hardware)
    const signTopMats: THREE.Material[] = [
      mats.tardisBlueWood,
      mats.tardisBlueWood,
      mats.tardisBlueWood,
      mats.tardisBlueWood,
      mats.tardisSignTop,
      mats.tardisBlueWood,
    ];
    const doorNoticeMats: THREE.Material[] = [
      mats.tardisBlueWood,
      mats.tardisBlueWood,
      mats.tardisBlueWood,
      mats.tardisBlueWood,
      mats.tardisDoorNotice,
      mats.tardisBlueWood,
    ];
    const stJohnMats: THREE.Material[] = [
      mats.tardisBlueWood,
      mats.tardisStJohnBadge,
      mats.tardisBlueWood,
    ];

    const railSpecs: Array<[number, number]> = [
      [0.224, 0.064],
      [0.755, 0.052],
      [1.295, 0.052],
      [1.835, 0.052],
      [2.454, 0.06],
    ];
    const panelRowYs = [0.485, 1.025, 1.565];

    for (let faceIdx = 0; faceIdx < 4; faceIdx++) {
      const faceBake = new THREE.Group();
      faceBake.rotation.y = faceIdx * (Math.PI / 2);
      bakeGroup.add(faceBake);

      const faceLive = new THREE.Group();
      faceLive.rotation.y = faceIdx * (Math.PI / 2);
      root.add(faceLive);

      // Recessed main wall backing (u in [-0.545..+0.545], z in [0.590..0.650], y in [0.145..2.515])
      addBakedBox(1.09, 2.37, 0.06, 0, 1.33, 0.62, mats.tardisBlueWood, faceBake);

      // Proud vertical center divider stile (z in [0.622..0.706], y in [0.206..2.526])
      addBakedBox(0.072, 2.32, 0.084, 0, 1.366, 0.664, mats.tardisBlueWood, faceBake);

      // 5 Horizontal rails split cleanly left/right of center stile (u in [±0.020..±0.560], z in [0.608..0.690])
      for (const [ry, rh] of railSpecs) {
        for (const uSide of [-1, 1] as const) {
          addBakedBox(0.54, rh, 0.082, uSide * 0.29, ry, 0.649, mats.tardisBlueWood, faceBake);
        }
      }

      // 2 Top Six-Pane Frosted Windows per side (8 windows total)
      for (const uSide of [-1, 1] as const) {
        const uMid = uSide * 0.28;
        // Glowing frosted pebble-glass backing (z in [0.636..0.664])
        const winMesh = new THREE.Mesh(
          new THREE.BoxGeometry(0.4, 0.52, 0.028),
          mats.tardisWindowGlass
        );
        winMesh.name = 'tardis_window';
        winMesh.position.set(uMid, 2.15, 0.65);
        faceLive.add(winMesh);

        // 2 Vertical timber mullions (z in [0.622..0.676])
        for (const mOff of [-0.068, 0.068]) {
          addBakedBox(0.022, 0.6, 0.054, uMid + mOff, 2.15, 0.649, mats.tardisBlueWood, faceBake);
        }
        // 1 Horizontal sash mullion (z in [0.608..0.688], >=12mm clear of vertical 0.622/0.676 & glass 0.636/0.664)
        addBakedBox(0.44, 0.022, 0.08, uMid, 2.15, 0.648, mats.tardisBlueWood, faceBake);
      }

      // 3 Lower Rows x 2 Columns of recessed Police Box panels (z in [0.636..0.664])
      for (let rIdx = 0; rIdx < panelRowYs.length; rIdx++) {
        const py = panelRowYs[rIdx];
        for (const uSide of [-1, 1] as const) {
          const uMid = uSide * 0.28;
          const isFrontDoorNotice = faceIdx === 0 && rIdx === 2 && uSide === -1;
          if (isFrontDoorNotice) {
            // Illuminated "POLICE TELEPHONE / FREE FOR USE OF PUBLIC / PULL TO OPEN" door notice
            const noticeMesh = new THREE.Mesh(
              new THREE.BoxGeometry(0.36, 0.42, 0.028),
              doorNoticeMats
            );
            noticeMesh.name = 'tardis_door_notice';
            noticeMesh.position.set(uMid, py, 0.65);
            faceLive.add(noticeMesh);
          } else {
            addBakedBox(0.36, 0.39, 0.028, uMid, py, 0.65, mats.tardisBlueWood, faceBake);
            // Classic St. John Ambulance circular emblem on front right door (z in [0.620..0.676])
            if (faceIdx === 0 && rIdx === 2 && uSide === 1) {
              const badgeMesh = new THREE.Mesh(
                new THREE.CylinderGeometry(0.072, 0.072, 0.056, 16),
                stJohnMats
              );
              badgeMesh.name = 'tardis_st_john_badge';
              badgeMesh.rotation.x = Math.PI / 2;
              badgeMesh.position.set(uMid, py, 0.648);
              faceLive.add(badgeMesh);
            }
          }
        }
      }

      // Front Door Chrome Handle & Yale Lock
      if (faceIdx === 0) {
        addBakedBox(0.024, 0.14, 0.024, 0.078, 1.15, 0.692, mats.chromeTrim, faceBake);
        addBakedBox(0.02, 0.024, 0.042, 0.078, 1.2, 0.673, mats.chromeTrim, faceBake);
        addBakedBox(0.02, 0.024, 0.042, 0.078, 1.1, 0.673, mats.chromeTrim, faceBake);
        const yaleLock = new THREE.Mesh(
          regTmp(new THREE.CylinderGeometry(0.022, 0.022, 0.034, 10)),
          mats.chromeTrim
        );
        yaleLock.rotation.x = Math.PI / 2;
        yaleLock.position.set(-0.078, 1.35, 0.655);
        faceBake.add(yaleLock);
      }

      // Illuminated Top Sign Plaque ("POLICE  PUBLIC CALL  BOX") on all 4 sides
      const topSignMesh = new THREE.Mesh(
        new THREE.BoxGeometry(1.4, 0.165, 0.028),
        signTopMats
      );
      topSignMesh.name = 'tardis_top_sign';
      topSignMesh.position.set(0, 2.656, 0.792);
      faceLive.add(topSignMesh);
    }

    // 4. Top Sign-Box Frieze & Overhanging Cornice Moldings
    addBakedBox(1.54, 0.05, 1.54, 0, 2.525, 0, mats.tardisBlueWood);
    addBakedBox(1.58, 0.24, 1.58, 0, 2.656, 0, mats.tardisBlueWood);
    addBakedBox(1.66, 0.056, 1.66, 0, 2.79, 0, mats.tardisBlueWood);

    // 5. Stepped Pyramidal Police Box Roof
    addBakedBox(1.42, 0.12, 1.42, 0, 2.864, 0, mats.tardisBlueWood);
    addBakedBox(1.14, 0.11, 1.14, 0, 2.965, 0, mats.tardisBlueWood);
    const pyrCap = new THREE.Mesh(
      regTmp(new THREE.ConeGeometry(0.68, 0.15, 4)),
      mats.tardisBlueWood
    );
    pyrCap.rotation.y = Math.PI / 4;
    pyrCap.position.set(0, 3.081, 0);
    pyrCap.receiveShadow = true;
    bakeGroup.add(pyrCap);

    // 6. Roof Lantern Housing & Single Dimly Pulsing White Fresnel Glass Lamp
    addBakedBox(0.24, 0.055, 0.24, 0, 3.1325, 0, mats.tardisBlueWood);
    for (const mx of [-0.098, 0.098]) {
      for (const mz of [-0.098, 0.098]) {
        addBakedBox(0.018, 0.25, 0.018, mx, 3.26, mz, mats.tardisBlueWood);
      }
    }
    const lanternCap = new THREE.Mesh(
      regTmp(new THREE.CylinderGeometry(0.036, 0.15, 0.068, 12)),
      mats.tardisBlueWood
    );
    lanternCap.position.set(0, 3.398, 0);
    bakeGroup.add(lanternCap);
    const lanternFinial = new THREE.Mesh(
      regTmp(new THREE.SphereGeometry(0.028, 10, 8)),
      mats.tardisBlueWood
    );
    lanternFinial.position.set(0, 3.442, 0);
    bakeGroup.add(lanternFinial);

    // Glowing Fresnel white roof lantern cylinder (animated per frame via CityBlockRecord.tardisBeacon)
    const beaconMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.086, 0.086, 0.23, 14),
      mats.tardisRoofBeacon
    );
    beaconMesh.name = 'tardis_roof_beacon';
    beaconMesh.position.set(0, 3.26, 0);
    root.add(beaconMesh);

    // Bake all static timber/chrome parts into minimal draw calls
    const bakedParts = bakeGroupToParts(bakeGroup, (g) => g);
    for (let i = 0; i < tmpGeos.length; i++) {
      tmpGeos[i].dispose();
    }
    for (let i = 0; i < bakedParts.length; i++) {
      const part = bakedParts[i];
      const mesh = new THREE.Mesh(part.geo, part.mat);
      mesh.receiveShadow = part.receiveShadow;
      mesh.castShadow = !isSoftwareGl;
      root.add(mesh);
    }

    // Solid OBB collider matching base plinth footprint
    colliders.push(
      localRotatedBoxToWorldOBB(
        cx + lx,
        cz + lz,
        rotY,
        0,
        0,
        0.86,
        0.86,
        baseY + 3.45,
        baseY - 0.2
      )
    );

    // Static shadow volume casters (body + roof cap, kept below roof lamp at y = +3.28)
    pushStaticBoxCaster(staticCasters, cx, cz, 0, lx, baseY + 1.4, lz, 1.56, 2.76, 1.56, 0, rotY, 0);
    pushStaticBoxCaster(staticCasters, cx, cz, 0, lx, baseY + 2.91, lz, 1.36, 0.22, 1.36, 0, rotY, 0);

    // Single white dimly pulsing roof light anchor (synchronized with beaconMesh emissive pulse)
    const pulseRate = 1.85;
    const lightAnchor: LightAnchor = {
      worldPos: new THREE.Vector3(cx + lx, baseY + 3.28, cz + lz),
      color: 0xf4f8ff,
      baseIntensity: 2.8,
      distance: 12,
      decay: 1.75,
      phase,
      isUnderground: false,
      pulseRate,
      pulseMinFactor: 0.16,
    };
    lightAnchors.push(lightAnchor);

    return {
      group: root,
      beacon: {
        mat: mats.tardisRoofBeacon,
        phase,
        pulseRate,
        minEmissive: 0.2,
        maxEmissive: 1.35,
      },
      lightAnchor,
    };
  }

  return { buildTardis };
}
