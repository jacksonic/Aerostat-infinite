import * as THREE from 'three';
import { CollisionBox } from '../types/world';
import { MaterialLibrary } from './materials';
import {
  DynamicTrainDirectionalOccluderAppender,
  DynamicTrainOccluderAppender,
  OccluderTemplate,
  extrudePerspectiveIntoBuffer,
  extrudeTemplateIntoBuffer,
  sphereIntersectsCone,
} from './shadowVolumes';
import {
  PeopleGenerator,
  PersonShatterPieceTemplate,
  PersonStyle,
} from './generators/people';
import { GRID_STEP } from './generators/shared';

export interface RegisteredStandingPerson {
  bx: number;
  bz: number;
  worldX: number;
  worldY: number;
  worldZ: number;
  worldYaw: number;
  headPivotWorld?: THREE.Vector3;
  restHeadLocalYaw?: number;
  style: PersonStyle;
  poseIdx: number;
  variantSeed: number;
  group: THREE.Group;
  highDetailGroup?: THREE.Group;
  midLodGroup?: THREE.Group;
  lodGroup?: THREE.Group;
  shadowSpecs: Array<{ template: OccluderTemplate; worldMatrix: THREE.Matrix4; isHead?: boolean }>;
}

interface StandingPersonEntry extends RegisteredStandingPerson {
  blockKey: string;
  shattered: boolean;
  lodLevel: 0 | 1 | 2 | 3;
  midLodBuilt: boolean;
  highDetailBuilt: boolean;
  headTurnYaw: number;
  headTurnStartYaw: number;
  headTurnTargetYaw: number;
  headTurnAnimT: number;
  headTurnAnimDur: number;
  headTurnAnimating: boolean;
  headTurnedForCurrentStill: boolean;
  dynamicHeadGeo?: THREE.BufferGeometry;
  baseHeadPos?: Float32Array;
  baseHeadNorm?: Float32Array;
  headTwistWeights?: Float32Array;
  baseHeadShadowMatrices?: Map<number, THREE.Matrix4>;
}

interface ShatteredPieceBody {
  template: PersonShatterPieceTemplate;
  meshGroup: THREE.Group;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  quat: THREE.Quaternion;
  angVel: THREE.Vector3;
  /** Local unit axis of the piece's longest dimension (tends to lie flat on ground when settling). */
  longLocalAxis: THREE.Vector3;
  /** Preferred horizontal tip direction if piece lands near-vertically. */
  tipBiasX: number;
  tipBiasZ: number;
  restitution: number;
  bounceCount: number;
  groundContactTime: number;
  sleeping: boolean;
  /** Cached world matrix for occluder extrusion (pos, quat, occluderScale). */
  occluderMatrix: THREE.Matrix4;
}

interface ShatteredPersonCluster {
  blockKey: string;
  originX: number;
  originY: number;
  originZ: number;
  rootGroup: THREE.Group;
  pieces: ShatteredPieceBody[];
  allSleeping: boolean;
}

export interface PersonShatterImpactEvent {
  worldX: number;
  worldY: number;
  worldZ: number;
  impactSpeed: number;
  pieceCount: number;
}

export interface PersonHeadTurnEvent {
  worldX: number;
  worldY: number;
  worldZ: number;
  turnAngleRad: number;
  durationSec: number;
  dist: number;
}

export interface PeopleShatterSystem {
  /** World-space container holding all active shattered mannequin pieces. */
  group: THREE.Group;
  registerPerson: (person: RegisteredStandingPerson) => void;
  unregisterBlock: (bx: number, bz: number) => void;
  setWireframe: (enabled: boolean) => void;
  /** Enables or disables rendering, LOD updates, and shadow extrusion for all people. */
  setRenderEnabled: (enabled: boolean) => void;
  isRenderEnabled: () => boolean;
  /**
   * Switches standing people dynamically across LOD tiers and 1-block culling:
   * - LOD0 (high detail): < 10 m (exit hysteresis 8.5 m)
   * - LOD1 (sculpted mid detail): 10 m – 30 m (exit hysteresis 26 m)
   * - LOD2 (lightweight silhouette): 30 m – 1 city block (70 m, exit hysteresis 64 m)
   * - Culled (hidden): > 1 city block (70 m)
   */
  updateLod: (camX: number, camZ: number, allowColdBuild?: boolean) => void;
  /**
   * Tracks motionless player proximity and smoothly rotates nearby mannequins' heads
   * toward the player (up to 15 degrees) after 5 seconds of standing still.
   */
  updateHeadTracking: (
    dt: number,
    playerX: number,
    playerFootY: number,
    playerZ: number,
    playerCanTrigger: boolean
  ) => PersonHeadTurnEvent[];
  /**
   * Detects collisions between the player cylinder and standing street people,
   * bursting collided people into large sculpted pieces launched along the impact vector.
   */
  checkPlayerCollisions: (
    playerX: number,
    playerFootY: number,
    playerZ: number,
    velX: number,
    velZ: number
  ) => PersonShatterImpactEvent[];
  /** Steps rigid-body scatter physics (gravity, ground height bounce, friction, wall deflection, settling). */
  update: (
    dt: number,
    getGroundHeightAt: (x: number, z: number, refFootY: number) => number,
    getCollidersNear: (x: number, z: number) => CollisionBox[]
  ) => void;
  /** True when there are standing people or shattered pieces that can cast shadows. */
  hasActiveCasters: () => boolean;
  /** Appends directional moonlight shadow volumes for intact standing people and scattered pieces. */
  appendDirectionalShadowOccluders: DynamicTrainDirectionalOccluderAppender;
  /** Appends perspective cone shadow volumes (flashlight, headlights, searchlights) for people and pieces. */
  appendShadowOccluders: DynamicTrainOccluderAppender;
  dispose: () => void;
}

const PERSON_HIT_RADIUS = 0.62;
const PERSON_HIT_RADIUS_SQ = PERSON_HIT_RADIUS * PERSON_HIT_RADIUS;
const PERSON_HEIGHT = 1.78;
const PLAYER_HEIGHT = 1.75;
const GRAVITY = 9.81;
const MAX_SHATTERED_CLUSTERS = 28;
const STANDING_SHADOW_MAX_DIST_SQ = GRID_STEP * GRID_STEP;
const PIECE_SHADOW_MAX_DIST_SQ = GRID_STEP * GRID_STEP;
/** Distance and dwell thresholds for the eerie motionless-player mannequin head turn. */
const HEAD_TURN_NEAR_DIST = 6.5;
const HEAD_TURN_NEAR_DIST_SQ = HEAD_TURN_NEAR_DIST * HEAD_TURN_NEAR_DIST;
const HEAD_TURN_STILL_SECONDS = 5.0;
const MAX_HEAD_TURN_RAD = THREE.MathUtils.degToRad(15);
const MIN_HEAD_TURN_DELTA_RAD = THREE.MathUtils.degToRad(1.2);
const PLAYER_STILL_ANCHOR_RADIUS_SQ = 0.12 * 0.12;
/** Switch standing people to sculpted mid-detail LOD1 at 10 m (exit back to LOD0 inside 8.5 m). */
const PERSON_LOD1_ENTER_DIST_SQ = 10 * 10;
const PERSON_LOD1_EXIT_DIST_SQ = 8.5 * 8.5;
/** Switch standing people to low-poly LOD2 at 30 m (exit back to LOD1 inside 26 m). */
const PERSON_LOD2_ENTER_DIST_SQ = 30 * 30;
const PERSON_LOD2_EXIT_DIST_SQ = 26 * 26;
/** Cull standing people completely past 1 city block (70 m); restore LOD2 inside 64 m. */
const PERSON_CULL_ENTER_DIST_SQ = GRID_STEP * GRID_STEP;
const PERSON_CULL_EXIT_DIST_SQ = (GRID_STEP - 6) * (GRID_STEP - 6);
/** Pre-warm lazy LOD1 and LOD0 templates ahead of switch thresholds so upgrades are ready before arrival. */
const PERSON_LOD1_PREWARM_DIST_SQ = 42 * 42;
const PERSON_LOD0_PREWARM_DIST_SQ = 18 * 18;

function makeBlockKey(bx: number, bz: number): string {
  return `${bx},${bz}`;
}

/** Simple deterministic hash in [0, 1) for reproducible per-piece scatter variation. */
function pieceHash(seed: number): number {
  let h = Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export function createPeopleShatterSystem(
  peopleGen: PeopleGenerator,
  mats: MaterialLibrary
): PeopleShatterSystem {
  const group = new THREE.Group();
  group.name = 'PeopleShatterPiecesRoot';

  const peopleByBlock = new Map<string, StandingPersonEntry[]>();
  const clusters: ShatteredPersonCluster[] = [];
  const activeHeadTurnEntries = new Set<StandingPersonEntry>();
  const turnedInStillEntries = new Set<StandingPersonEntry>();
  let standingCount = 0;
  let wireframeOn = false;
  let renderEnabled = true;
  let hasLastCam = false;
  let lastCamX = 0;
  let lastCamZ = 0;
  let hasStillAnchor = false;
  let stillAnchorX = 0;
  let stillAnchorY = 0;
  let stillAnchorZ = 0;
  let playerStillTime = 0;

  // Pre-allocated scratch math objects (zero per-frame heap allocations!)
  const _rotMat = new THREE.Matrix4();
  const _pivotToOriginMat = new THREE.Matrix4();
  const _originToPivotMat = new THREE.Matrix4();
  const _headTurnMat = new THREE.Matrix4();
  const _deltaQuat = new THREE.Quaternion();
  const _axis = new THREE.Vector3();
  const _wLong = new THREE.Vector3();
  const _horizLong = new THREE.Vector3();
  const _torqueAxis = new THREE.Vector3();
  const _impactScratch: PersonShatterImpactEvent[] = [];
  const _headTurnScratch: PersonHeadTurnEvent[] = [];
  const _pendingLodUpgrades: Array<{
    entry: StandingPersonEntry;
    tier: 0 | 1;
    distSq: number;
  }> = [];

  function applyLodVisibility(entry: StandingPersonEntry, level: 0 | 1 | 2 | 3): void {
    if (level === 3) {
      entry.group.visible = false;
      return;
    }
    entry.group.visible = renderEnabled && !entry.shattered;
    if (!entry.highDetailGroup || !entry.lodGroup) return;
    const hasHigh = entry.highDetailBuilt || entry.highDetailGroup.children.length > 0;
    const hasMid =
      entry.midLodGroup !== undefined &&
      (entry.midLodBuilt || entry.midLodGroup.children.length > 0);
    let effective: 0 | 1 | 2 = level;
    if (effective === 0 && !hasHigh) {
      effective = hasMid ? 1 : 2;
    } else if (effective === 1 && !hasMid) {
      effective = 2;
    }
    if (entry.midLodGroup) {
      entry.highDetailGroup.visible = effective === 0;
      entry.midLodGroup.visible = effective === 1;
      entry.lodGroup.visible = effective === 2;
    } else {
      entry.highDetailGroup.visible = effective !== 2;
      entry.lodGroup.visible = effective === 2;
    }
  }

  function attachMidLod(entry: StandingPersonEntry): void {
    if (entry.midLodBuilt || !entry.midLodGroup) return;
    peopleGen.populateMidLodGroup(
      entry.midLodGroup,
      entry.style,
      entry.poseIdx,
      entry.variantSeed
    );
    if (wireframeOn) {
      mats.applyWireframeToObject(entry.midLodGroup, true);
    }
    entry.midLodBuilt = true;
  }

  function disposeDynamicHeadGeo(entry: StandingPersonEntry): void {
    if (entry.dynamicHeadGeo) {
      entry.dynamicHeadGeo.dispose();
      entry.dynamicHeadGeo = undefined;
      entry.baseHeadPos = undefined;
      entry.baseHeadNorm = undefined;
      entry.headTwistWeights = undefined;
    }
  }

  /**
   * Smoothly applies a yaw offset (radians, up to ±15°) to a standing mannequin's head:
   * - Rotates hair, ears, hats, earrings, and goggles rigidly around the head pivot.
   * - Lazily clones the sculpted head+neck mesh once and smoothly twists vertices above the
   *   collarbones (keeping trapezius/shoulders locked so strapless gowns & collars stay seamless).
   * - Updates world-space shadow occluders belonging to the head/hat hierarchy.
   */
  function applyEntryHeadYaw(entry: StandingPersonEntry, yaw: number): void {
    entry.headTurnYaw = yaw;

    // 1. Rotate rigid head accessories (hair, ears, hat, goggles, earrings) around headPivot
    if (entry.highDetailGroup && entry.highDetailBuilt) {
      let headAccGroup: THREE.Object3D | undefined;
      let faceMesh: THREE.Mesh | undefined;
      const children = entry.highDetailGroup.children;
      for (let i = 0; i < children.length; i++) {
        const ch = children[i];
        if (ch.name === 'PersonHeadAccessoryGroup') {
          headAccGroup = ch;
        } else if (ch.name === 'PersonHeadFaceMesh' && (ch as THREE.Mesh).isMesh) {
          faceMesh = ch as THREE.Mesh;
        }
      }
      if (headAccGroup) {
        headAccGroup.rotation.y = yaw;
      }

      // 2. Smoothly twist sculpted face+neck mesh while keeping shoulders/collarbones pinned
      if (faceMesh) {
        if (!entry.dynamicHeadGeo) {
          const cloned = faceMesh.geometry.clone();
          const posAttr = cloned.attributes.position;
          const normAttr = cloned.attributes.normal;
          if (posAttr && normAttr) {
            const count = posAttr.count;
            const basePos = new Float32Array(count * 3);
            const baseNorm = new Float32Array(count * 3);
            const weights = new Float32Array(count);
            for (let vi = 0; vi < count; vi++) {
              const x = posAttr.getX(vi);
              const y = posAttr.getY(vi);
              const z = posAttr.getZ(vi);
              basePos[vi * 3] = x;
              basePos[vi * 3 + 1] = y;
              basePos[vi * 3 + 2] = z;
              baseNorm[vi * 3] = normAttr.getX(vi);
              baseNorm[vi * 3 + 1] = normAttr.getY(vi);
              baseNorm[vi * 3 + 2] = normAttr.getZ(vi);
              // Smooth ramp across cylindrical neck (y in [-0.082, -0.016] relative to headPivot):
              // 0 at collarbones/trapezius, 1 from chin/jaw through entire skull & face
              const t = Math.max(0, Math.min(1, (y - -0.082) / (-0.016 - -0.082)));
              weights[vi] = t * t * (3 - 2 * t);
            }
            entry.dynamicHeadGeo = cloned;
            entry.baseHeadPos = basePos;
            entry.baseHeadNorm = baseNorm;
            entry.headTwistWeights = weights;
            faceMesh.geometry = cloned;
          } else {
            cloned.dispose();
          }
        }

        if (entry.dynamicHeadGeo && entry.baseHeadPos && entry.baseHeadNorm && entry.headTwistWeights) {
          const posAttr = entry.dynamicHeadGeo.attributes.position as THREE.BufferAttribute;
          const normAttr = entry.dynamicHeadGeo.attributes.normal as THREE.BufferAttribute;
          const posArr = posAttr.array as Float32Array;
          const normArr = normAttr.array as Float32Array;
          const basePos = entry.baseHeadPos;
          const baseNorm = entry.baseHeadNorm;
          const weights = entry.headTwistWeights;
          const cosFull = Math.cos(yaw);
          const sinFull = Math.sin(yaw);
          const count = weights.length;

          for (let vi = 0; vi < count; vi++) {
            const w = weights[vi];
            const i3 = vi * 3;
            if (w <= 0) {
              posArr[i3] = basePos[i3];
              posArr[i3 + 1] = basePos[i3 + 1];
              posArr[i3 + 2] = basePos[i3 + 2];
              normArr[i3] = baseNorm[i3];
              normArr[i3 + 1] = baseNorm[i3 + 1];
              normArr[i3 + 2] = baseNorm[i3 + 2];
            } else {
              const c = w >= 1 ? cosFull : Math.cos(yaw * w);
              const s = w >= 1 ? sinFull : Math.sin(yaw * w);
              const bx = basePos[i3];
              const bz = basePos[i3 + 2];
              posArr[i3] = bx * c + bz * s;
              posArr[i3 + 1] = basePos[i3 + 1];
              posArr[i3 + 2] = -bx * s + bz * c;

              const bnx = baseNorm[i3];
              const bnz = baseNorm[i3 + 2];
              normArr[i3] = bnx * c + bnz * s;
              normArr[i3 + 1] = baseNorm[i3 + 1];
              normArr[i3 + 2] = -bnx * s + bnz * c;
            }
          }
          posAttr.needsUpdate = true;
          normAttr.needsUpdate = true;
        }
      }
    }

    // 3. Rotate head/hat shadow occluders around world-space head pivot so shadows stay 1:1 synced
    if (entry.headPivotWorld) {
      const specs = entry.shadowSpecs;
      if (!entry.baseHeadShadowMatrices) {
        for (let s = 0; s < specs.length; s++) {
          if (specs[s].isHead) {
            if (!entry.baseHeadShadowMatrices) {
              entry.baseHeadShadowMatrices = new Map();
            }
            entry.baseHeadShadowMatrices.set(s, specs[s].worldMatrix.clone());
          }
        }
      }
      if (entry.baseHeadShadowMatrices && entry.baseHeadShadowMatrices.size > 0) {
        const px = entry.headPivotWorld.x;
        const py = entry.headPivotWorld.y;
        const pz = entry.headPivotWorld.z;
        _pivotToOriginMat.makeTranslation(-px, -py, -pz);
        _rotMat.makeRotationY(yaw);
        _originToPivotMat.makeTranslation(px, py, pz);
        _headTurnMat.multiplyMatrices(_originToPivotMat, _rotMat).multiply(_pivotToOriginMat);
        for (const [idx, baseMat] of entry.baseHeadShadowMatrices.entries()) {
          specs[idx].worldMatrix.multiplyMatrices(_headTurnMat, baseMat);
        }
      }
    }
  }

  function attachHighDetail(entry: StandingPersonEntry): void {
    if (entry.highDetailBuilt || !entry.highDetailGroup) return;
    peopleGen.populateHighDetailGroup(
      entry.highDetailGroup,
      entry.style,
      entry.poseIdx,
      entry.variantSeed
    );
    if (wireframeOn) {
      mats.applyWireframeToObject(entry.highDetailGroup, true);
    }
    entry.highDetailBuilt = true;
    if (Math.abs(entry.headTurnYaw) > 1e-4) {
      applyEntryHeadYaw(entry, entry.headTurnYaw);
    }
  }

  function registerPerson(person: RegisteredStandingPerson): void {
    const blockKey = makeBlockKey(person.bx, person.bz);
    let list = peopleByBlock.get(blockKey);
    if (!list) {
      list = [];
      peopleByBlock.set(blockKey, list);
    }
    const midLodBuilt = Boolean(person.midLodGroup && person.midLodGroup.children.length > 0);
    const highDetailBuilt = Boolean(
      person.highDetailGroup && person.highDetailGroup.children.length > 0
    );
    let initLod: 0 | 1 | 2 | 3 = 2;
    if (hasLastCam && person.highDetailGroup && person.lodGroup) {
      const dx = person.worldX - lastCamX;
      const dz = person.worldZ - lastCamZ;
      const distSq = dx * dx + dz * dz;
      if (distSq > PERSON_CULL_ENTER_DIST_SQ) {
        initLod = 3;
      } else if (distSq > PERSON_LOD2_ENTER_DIST_SQ) {
        initLod = 2;
      } else if (person.midLodGroup && distSq > PERSON_LOD1_ENTER_DIST_SQ) {
        initLod = 1;
      } else {
        initLod = 0;
      }
    }
    const entry: StandingPersonEntry = {
      ...person,
      blockKey,
      shattered: false,
      lodLevel: initLod,
      midLodBuilt,
      highDetailBuilt,
      headTurnYaw: 0,
      headTurnStartYaw: 0,
      headTurnTargetYaw: 0,
      headTurnAnimT: 1,
      headTurnAnimDur: 0.85,
      headTurnAnimating: false,
      headTurnedForCurrentStill: false,
    };
    applyLodVisibility(entry, initLod);
    list.push(entry);
    standingCount++;
  }

  function updateLod(camX: number, camZ: number, allowColdBuild = true): void {
    hasLastCam = true;
    lastCamX = camX;
    lastCamZ = camZ;
    if (!renderEnabled || standingCount === 0) return;

    _pendingLodUpgrades.length = 0;

    for (const list of peopleByBlock.values()) {
      for (let i = 0; i < list.length; i++) {
        const entry = list[i];
        if (entry.shattered || !entry.highDetailGroup || !entry.lodGroup) continue;
        const dx = entry.worldX - camX;
        const dz = entry.worldZ - camZ;
        const distSq = dx * dx + dz * dz;
        let nextLod = entry.lodLevel;
        if (entry.midLodGroup) {
          if (entry.lodLevel === 0) {
            if (distSq > PERSON_CULL_ENTER_DIST_SQ) nextLod = 3;
            else if (distSq > PERSON_LOD2_ENTER_DIST_SQ) nextLod = 2;
            else if (distSq > PERSON_LOD1_ENTER_DIST_SQ) nextLod = 1;
          } else if (entry.lodLevel === 1) {
            if (distSq > PERSON_CULL_ENTER_DIST_SQ) nextLod = 3;
            else if (distSq > PERSON_LOD2_ENTER_DIST_SQ) nextLod = 2;
            else if (distSq < PERSON_LOD1_EXIT_DIST_SQ) nextLod = 0;
          } else if (entry.lodLevel === 2) {
            if (distSq > PERSON_CULL_ENTER_DIST_SQ) nextLod = 3;
            else if (distSq < PERSON_LOD1_EXIT_DIST_SQ) nextLod = 0;
            else if (distSq < PERSON_LOD2_EXIT_DIST_SQ) nextLod = 1;
          } else {
            if (distSq < PERSON_LOD1_EXIT_DIST_SQ) nextLod = 0;
            else if (distSq < PERSON_LOD2_EXIT_DIST_SQ) nextLod = 1;
            else if (distSq < PERSON_CULL_EXIT_DIST_SQ) nextLod = 2;
          }
        } else {
          if (entry.lodLevel === 0) {
            if (distSq > PERSON_CULL_ENTER_DIST_SQ) nextLod = 3;
            else if (distSq > PERSON_LOD2_ENTER_DIST_SQ) nextLod = 2;
          } else if (entry.lodLevel === 2) {
            if (distSq > PERSON_CULL_ENTER_DIST_SQ) nextLod = 3;
            else if (distSq < PERSON_LOD2_EXIT_DIST_SQ) nextLod = 0;
          } else {
            if (distSq < PERSON_LOD2_EXIT_DIST_SQ) nextLod = 0;
            else if (distSq < PERSON_CULL_EXIT_DIST_SQ) nextLod = 2;
          }
        }

        let upgradedNow = false;
        if (
          nextLod !== 3 &&
          entry.midLodGroup &&
          !entry.midLodBuilt &&
          (nextLod === 1 || distSq < PERSON_LOD1_PREWARM_DIST_SQ)
        ) {
          if (peopleGen.isMidLodCached(entry.style, entry.poseIdx, entry.variantSeed)) {
            attachMidLod(entry);
            upgradedNow = true;
          } else if (allowColdBuild) {
            _pendingLodUpgrades.push({ entry, tier: 1, distSq });
          }
        }
        if (
          nextLod !== 3 &&
          !entry.highDetailBuilt &&
          (nextLod === 0 || distSq < PERSON_LOD0_PREWARM_DIST_SQ)
        ) {
          if (peopleGen.isHighDetailCached(entry.style, entry.poseIdx, entry.variantSeed)) {
            attachHighDetail(entry);
            upgradedNow = true;
          } else if (allowColdBuild) {
            _pendingLodUpgrades.push({ entry, tier: 0, distSq });
          }
        }

        if (nextLod !== entry.lodLevel || upgradedNow) {
          entry.lodLevel = nextLod;
          applyLodVisibility(entry, nextLod);
        }
      }
    }

    // Build at most ONE cold mannequin LOD template per frame (nearest-first), then attach it
    // to any other waiting people that share that newly cached template for free.
    if (allowColdBuild && _pendingLodUpgrades.length > 0) {
      if (_pendingLodUpgrades.length > 1) {
        _pendingLodUpgrades.sort((a, b) => a.distSq - b.distSq);
      }
      let builtCold = false;
      for (let i = 0; i < _pendingLodUpgrades.length; i++) {
        const item = _pendingLodUpgrades[i];
        const e = item.entry;
        if (item.tier === 0) {
          if (e.highDetailBuilt) continue;
          const isCached = peopleGen.isHighDetailCached(e.style, e.poseIdx, e.variantSeed);
          if (!isCached) {
            if (builtCold) continue;
            builtCold = true;
          }
          attachHighDetail(e);
          applyLodVisibility(e, e.lodLevel);
        } else {
          if (e.midLodBuilt) continue;
          const isCached = peopleGen.isMidLodCached(e.style, e.poseIdx, e.variantSeed);
          if (!isCached) {
            if (builtCold) continue;
            builtCold = true;
          }
          attachMidLod(e);
          applyLodVisibility(e, e.lodLevel);
        }
      }
    }
  }

  function removeClusterAt(idx: number): void {
    const c = clusters[idx];
    group.remove(c.rootGroup);
    clusters.splice(idx, 1);
  }

  function unregisterBlock(bx: number, bz: number): void {
    const blockKey = makeBlockKey(bx, bz);
    const list = peopleByBlock.get(blockKey);
    if (list) {
      for (let i = 0; i < list.length; i++) {
        const e = list[i];
        if (!e.shattered) standingCount--;
        activeHeadTurnEntries.delete(e);
        turnedInStillEntries.delete(e);
        disposeDynamicHeadGeo(e);
      }
      peopleByBlock.delete(blockKey);
    }
    for (let i = clusters.length - 1; i >= 0; i--) {
      if (clusters[i].blockKey === blockKey) {
        removeClusterAt(i);
      }
    }
  }

  function setWireframe(enabled: boolean): void {
    wireframeOn = enabled;
    mats.applyWireframeToObject(group, enabled);
  }

  function setRenderEnabled(enabled: boolean): void {
    if (renderEnabled === enabled) return;
    renderEnabled = enabled;
    for (const list of peopleByBlock.values()) {
      for (let i = 0; i < list.length; i++) {
        const entry = list[i];
        entry.group.visible = renderEnabled && !entry.shattered && entry.lodLevel !== 3;
      }
    }
    if (!renderEnabled) {
      group.visible = false;
      hasStillAnchor = false;
      playerStillTime = 0;
      if (turnedInStillEntries.size > 0) {
        for (const e of turnedInStillEntries) {
          e.headTurnedForCurrentStill = false;
        }
        turnedInStillEntries.clear();
      }
    }
  }

  function isRenderEnabled(): boolean {
    return renderEnabled;
  }

  function updatePieceOccluderMatrix(piece: ShatteredPieceBody): void {
    piece.occluderMatrix.compose(piece.pos, piece.quat, piece.template.occluderScale);
  }

  /**
   * Bursts a standing mannequin into its exact sculpted anatomical pieces, launching each piece
   * along the impact vector with realistic mass-weighted momentum, vertical arc, radial burst,
   * and off-center tumble torque.
   */
  function shatterPerson(
    entry: StandingPersonEntry,
    impactDirX: number,
    impactDirZ: number,
    impactSpeed: number
  ): number {
    entry.shattered = true;
    entry.group.visible = false;
    entry.headTurnAnimating = false;
    activeHeadTurnEntries.delete(entry);
    turnedInStillEntries.delete(entry);
    disposeDynamicHeadGeo(entry);
    standingCount = Math.max(0, standingCount - 1);

    // Enforce bounded cluster count (evict oldest settled cluster first)
    if (clusters.length >= MAX_SHATTERED_CLUSTERS) {
      let evictIdx = 0;
      for (let i = 0; i < clusters.length; i++) {
        if (clusters[i].allSleeping) {
          evictIdx = i;
          break;
        }
      }
      removeClusterAt(evictIdx);
    }

    const templates = peopleGen.getShatterPieces(entry.style, entry.poseIdx, entry.variantSeed);
    const clusterRoot = new THREE.Group();
    const pieces: ShatteredPieceBody[] = [];

    const cosY = Math.cos(entry.worldYaw);
    const sinY = Math.sin(entry.worldYaw);
    const baseQuat = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(0, 1, 0),
      entry.worldYaw
    );

    // Perpendicular right vector to impact direction (for lateral fan spread & forward pitch torque)
    const perpX = -impactDirZ;
    const perpZ = impactDirX;

    // Effective impact speed: even a slow brush produces a crisp knock-apart; sprinting launches far
    const effSpeed = THREE.MathUtils.clamp(Math.max(impactSpeed, 2.35), 2.35, 13.5);
    const speedNorm = THREE.MathUtils.clamp((effSpeed - 2.2) / 8.5, 0, 1);

    // Base seed mixing position + variant so every collision breaks organically
    const baseSeed =
      (Math.imul(Math.round(entry.worldX * 13), 73856093) ^
        Math.imul(Math.round(entry.worldZ * 13), 19349663) ^
        Math.imul(entry.variantSeed + 17, 83492791)) |
      0;

    for (let i = 0; i < templates.length; i++) {
      const tpl = templates[i];
      const meshGroup = new THREE.Group();
      for (let p = 0; p < tpl.parts.length; p++) {
        const part = tpl.parts[p];
        const mesh = new THREE.Mesh(part.geo, part.mat);
        mesh.receiveShadow = part.receiveShadow;
        mesh.renderOrder = part.renderOrder;
        meshGroup.add(mesh);
      }
      if (wireframeOn || mats.isWireframeEnabled()) {
        mats.applyWireframeToObject(meshGroup, true);
      }

      // Exact standing world position of this piece's geometric CoM
      const lx = tpl.localOrigin.x;
      const ly = tpl.localOrigin.y;
      const lz = tpl.localOrigin.z;
      const offX = lx * cosY + lz * sinY;
      const offZ = -lx * sinY + lz * cosY;
      const pos = new THREE.Vector3(entry.worldX + offX, entry.worldY + ly, entry.worldZ + offZ);
      const quat = baseQuat.clone();
      if (tpl.kind === 'head' && Math.abs(entry.headTurnYaw) > 1e-4) {
        _axis.set(0, 1, 0);
        _deltaQuat.setFromAxisAngle(_axis, entry.headTurnYaw);
        quat.premultiply(_deltaQuat);
      }

      meshGroup.position.copy(pos);
      meshGroup.quaternion.copy(quat);
      clusterRoot.add(meshGroup);

      // Deterministic per-piece variation
      const r1 = pieceHash(baseSeed + i * 31 + 1);
      const r2 = pieceHash(baseSeed + i * 31 + 7);
      const r3 = pieceHash(baseSeed + i * 31 + 19);
      const r4 = pieceHash(baseSeed + i * 31 + 29);

      // Mass-weighted impulse: lighter pieces (head, arms, cane) fly faster/farther than heavy skirt/torso
      const massWeight = THREE.MathUtils.clamp(Math.pow(3.1 / tpl.mass, 0.36), 0.72, 1.38);

      // Anatomical forward multiplier: chest-height & upper parts take strongest direct impulse
      const kind = tpl.kind;
      const fwdMul =
        kind === 'head'
          ? 0.94
          : kind === 'torso'
            ? 0.84
            : kind === 'armL' || kind === 'armR'
              ? 0.88
              : kind === 'prop'
                ? 0.98
                : kind === 'lower'
                  ? 0.58
                  : 0.54; // legL / legR

      const fwdSpeed = effSpeed * fwdMul * massWeight * (0.86 + r1 * 0.28);

      // Outward burst from anatomical offset around person center + directional spread cone
      const horizLen = Math.hypot(offX, offZ);
      const outDirX = horizLen > 0.03 ? offX / horizLen : (r2 - 0.5) * 2;
      const outDirZ = horizLen > 0.03 ? offZ / horizLen : (r3 - 0.5) * 2;
      const burstSpeed = (0.55 + speedNorm * 1.15) * massWeight * (0.75 + r2 * 0.5);

      // Lateral scatter fan strictly biased along impact cone (±26°)
      const latSign =
        kind === 'armL' || kind === 'legL'
          ? 1
          : kind === 'armR' || kind === 'legR'
            ? -1
            : r2 > 0.5
              ? 1
              : -1;
      const latSpread =
        latSign * (0.28 + r3 * 0.88) * (0.45 + effSpeed * 0.16) * (kind === 'torso' || kind === 'lower' ? 0.55 : 1.0);

      // Vertical launch arc: head, arms, cane arc higher; heavy skirt & legs hop lower
      const baseUp =
        kind === 'head'
          ? 1.65
          : kind === 'prop'
            ? 1.9
            : kind === 'armL' || kind === 'armR'
              ? 1.45
              : kind === 'torso'
                ? 1.05
                : kind === 'lower'
                  ? 0.65
                  : 0.72;
      const vy = (baseUp + effSpeed * (kind === 'lower' ? 0.14 : 0.24)) * (0.85 + r4 * 0.3);

      const vel = new THREE.Vector3(
        impactDirX * fwdSpeed + outDirX * burstSpeed + perpX * latSpread,
        vy,
        impactDirZ * fwdSpeed + outDirZ * burstSpeed + perpZ * latSpread
      );

      // Physically motivated tumble angular velocity:
      // Off-center height relative to chest impact (~1.0 m) pitches head/torso/legs realistically
      // around the axis perpendicular to the impact vector!
      const impactRefY = 1.0;
      const heightOffset = ly - impactRefY;
      // Pitch forward (+ around impact right-hand perp axis: up × impactDir = (-impactDirZ, 0, impactDirX))
      // Pieces above chest tip backward slightly or whip forward; pieces below kick forward at top
      const pitchAxisX = impactDirZ;
      const pitchAxisZ = -impactDirX;
      const spinScale = (3.4 + effSpeed * 0.62) * Math.sqrt(2.8 / tpl.mass);
      const pitchSpin =
        (heightOffset >= 0 ? 0.65 + r1 * 0.75 : -(0.55 + r1 * 0.65)) * spinScale;
      const yawSpin = (r2 - 0.5) * 2.0 * spinScale * 0.95;
      const rollSpin = (r3 - 0.5) * 2.0 * spinScale * 0.7;

      const angVel = new THREE.Vector3(
        pitchAxisX * pitchSpin + impactDirX * rollSpin,
        yawSpin,
        pitchAxisZ * pitchSpin + impactDirZ * rollSpin
      );

      // Determine piece's longest local axis (so gravity naturally lays arms, legs, torso, cane flat!)
      const hx = tpl.halfExtents.x;
      const hy = tpl.halfExtents.y;
      const hz = tpl.halfExtents.z;
      const longLocalAxis =
        hy >= hx && hy >= hz
          ? new THREE.Vector3(0, 1, 0)
          : hx >= hz
            ? new THREE.Vector3(1, 0, 0)
            : new THREE.Vector3(0, 0, 1);

      const restitution =
        kind === 'head' || kind === 'prop'
          ? 0.36
          : kind === 'armL' || kind === 'armR'
            ? 0.33
            : kind === 'legL' || kind === 'legR'
              ? 0.3
              : 0.25;

      const body: ShatteredPieceBody = {
        template: tpl,
        meshGroup,
        pos,
        vel,
        quat,
        angVel,
        longLocalAxis,
        tipBiasX: impactDirX * 0.8 + perpX * (r4 - 0.5) * 0.4,
        tipBiasZ: impactDirZ * 0.8 + perpZ * (r4 - 0.5) * 0.4,
        restitution,
        bounceCount: 0,
        groundContactTime: 0,
        sleeping: false,
        occluderMatrix: new THREE.Matrix4(),
      };
      updatePieceOccluderMatrix(body);
      pieces.push(body);
    }

    group.add(clusterRoot);
    clusters.push({
      blockKey: entry.blockKey,
      originX: entry.worldX,
      originY: entry.worldY + 0.85,
      originZ: entry.worldZ,
      rootGroup: clusterRoot,
      pieces,
      allSleeping: false,
    });

    return pieces.length;
  }

  function checkPlayerCollisions(
    playerX: number,
    playerFootY: number,
    playerZ: number,
    velX: number,
    velZ: number
  ): PersonShatterImpactEvent[] {
    _impactScratch.length = 0;
    if (standingCount === 0) return _impactScratch;

    const pbx = Math.round(playerX / GRID_STEP);
    const pbz = Math.round(playerZ / GRID_STEP);
    const playerHeadY = playerFootY + PLAYER_HEIGHT;
    const velSpeed = Math.hypot(velX, velZ);

    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const list = peopleByBlock.get(makeBlockKey(pbx + dx, pbz + dz));
        if (!list) continue;

        for (let i = 0; i < list.length; i++) {
          const entry = list[i];
          if (entry.shattered) continue;

          // Vertical cylinder overlap
          if (playerFootY > entry.worldY + PERSON_HEIGHT || playerHeadY < entry.worldY - 0.15) {
            continue;
          }

          const rx = entry.worldX - playerX;
          const rz = entry.worldZ - playerZ;
          const distSq = rx * rx + rz * rz;
          if (distSq > PERSON_HIT_RADIUS_SQ) continue;

          // Compute impact direction blending player velocity + player-to-person normal
          let sepX = 0;
          let sepZ = 1;
          if (distSq > 1e-6) {
            const invD = 1 / Math.sqrt(distSq);
            sepX = rx * invD;
            sepZ = rz * invD;
          } else if (velSpeed > 0.05) {
            sepX = velX / velSpeed;
            sepZ = velZ / velSpeed;
          }

          let dirX = sepX;
          let dirZ = sepZ;
          if (velSpeed > 0.35) {
            const vnx = velX / velSpeed;
            const vnz = velZ / velSpeed;
            // Only blend player velocity if moving generally toward/past the person
            const approachDot = vnx * sepX + vnz * sepZ;
            const velBlend = approachDot > -0.25 ? 0.72 : 0.25;
            dirX = vnx * velBlend + sepX * (1 - velBlend);
            dirZ = vnz * velBlend + sepZ * (1 - velBlend);
            const dLen = Math.hypot(dirX, dirZ);
            if (dLen > 1e-5) {
              dirX /= dLen;
              dirZ /= dLen;
            } else {
              dirX = sepX;
              dirZ = sepZ;
            }
          }

          const pieceCount = shatterPerson(entry, dirX, dirZ, velSpeed);
          _impactScratch.push({
            worldX: entry.worldX,
            worldY: entry.worldY + 1.0,
            worldZ: entry.worldZ,
            impactSpeed: velSpeed,
            pieceCount,
          });
        }
      }
    }

    return _impactScratch;
  }

  function stepSinglePiece(
    piece: ShatteredPieceBody,
    dt: number,
    getGroundHeightAt: (x: number, z: number, refFootY: number) => number,
    getCollidersNear: (x: number, z: number) => CollisionBox[]
  ): void {
    const he = piece.template.halfExtents;

    // 1. Gravity + linear & angular integration
    piece.vel.y -= GRAVITY * dt;
    piece.pos.x += piece.vel.x * dt;
    piece.pos.y += piece.vel.y * dt;
    piece.pos.z += piece.vel.z * dt;

    const angSpeed = piece.angVel.length();
    if (angSpeed > 1e-4) {
      _axis.copy(piece.angVel).multiplyScalar(1 / angSpeed);
      _deltaQuat.setFromAxisAngle(_axis, angSpeed * dt);
      piece.quat.premultiply(_deltaQuat).normalize();
    }

    // 2. Exact OBB vertical support distance from center to lowest point in world Y
    _rotMat.makeRotationFromQuaternion(piece.quat);
    const e = _rotMat.elements;
    // Column-major elements: row 1 (world Y components of local X, Y, Z axes) are e[1], e[5], e[9]
    const supportY = Math.abs(e[1]) * he.x + Math.abs(e[5]) * he.y + Math.abs(e[9]) * he.z;
    const minRadiusXZ = Math.max(0.06, Math.min(he.x, he.z) * 0.85);

    // 3. Horizontal bounce off nearby solid walls / building colliders
    const horizSpeedSq = piece.vel.x * piece.vel.x + piece.vel.z * piece.vel.z;
    if (horizSpeedSq > 0.02) {
      const colliders = getCollidersNear(piece.pos.x, piece.pos.z);
      const pieceBotY = piece.pos.y - supportY;
      const pieceTopY = piece.pos.y + supportY;
      for (let i = 0; i < colliders.length; i++) {
        const c = colliders[i];
        const minY = c.minY ?? -10;
        if (pieceBotY >= c.maxY - 0.05 || pieceTopY <= minY + 0.05) continue;
        if (
          piece.pos.x + minRadiusXZ > c.minX &&
          piece.pos.x - minRadiusXZ < c.maxX &&
          piece.pos.z + minRadiusXZ > c.minZ &&
          piece.pos.z - minRadiusXZ < c.maxZ
        ) {
          const penLeft = piece.pos.x + minRadiusXZ - c.minX;
          const penRight = c.maxX - (piece.pos.x - minRadiusXZ);
          const penFront = piece.pos.z + minRadiusXZ - c.minZ;
          const penBack = c.maxZ - (piece.pos.z - minRadiusXZ);
          const minPen = Math.min(penLeft, penRight, penFront, penBack);

          if (minPen === penLeft) {
            piece.pos.x = c.minX - minRadiusXZ;
            if (piece.vel.x > 0) piece.vel.x = -piece.vel.x * 0.42;
          } else if (minPen === penRight) {
            piece.pos.x = c.maxX + minRadiusXZ;
            if (piece.vel.x < 0) piece.vel.x = -piece.vel.x * 0.42;
          } else if (minPen === penFront) {
            piece.pos.z = c.minZ - minRadiusXZ;
            if (piece.vel.z > 0) piece.vel.z = -piece.vel.z * 0.42;
          } else {
            piece.pos.z = c.maxZ + minRadiusXZ;
            if (piece.vel.z < 0) piece.vel.z = -piece.vel.z * 0.42;
          }
          piece.vel.x *= 0.85;
          piece.vel.z *= 0.85;
          piece.angVel.y += (piece.vel.x - piece.vel.z) * 1.4;
        }
      }
    }

    // 4. Terrain / sidewalk / slope ground contact, bounce, rolling & flat settling
    const groundY = getGroundHeightAt(piece.pos.x, piece.pos.z, piece.pos.y - supportY + 0.35);
    const minCenterY = groundY + supportY;

    if (piece.pos.y <= minCenterY) {
      piece.pos.y = minCenterY;

      if (piece.vel.y < -0.58) {
        // Energetic bounce with porcelain restitution + friction impulse + rolling spin kick
        piece.vel.y = -piece.vel.y * piece.restitution;
        piece.vel.x *= 0.74;
        piece.vel.z *= 0.74;
        piece.bounceCount++;

        // Couple sliding velocity into rolling angular velocity (v × up gives natural roll axis)
        piece.angVel.x = piece.angVel.x * 0.65 + piece.vel.z * 2.1;
        piece.angVel.y *= 0.68;
        piece.angVel.z = piece.angVel.z * 0.65 - piece.vel.x * 2.1;
      } else {
        // Sliding / rolling contact on ground
        piece.vel.y = 0;
        piece.groundContactTime += dt;

        // Pavement sliding friction
        const slideDamp = Math.exp(-6.8 * dt);
        piece.vel.x *= slideDamp;
        piece.vel.z *= slideDamp;

        // Gravitational flat-settling torque: pull piece's longest axis horizontal onto ground
        _wLong.copy(piece.longLocalAxis).applyQuaternion(piece.quat);
        const ly = _wLong.y;
        const absLy = Math.abs(ly);
        if (absLy > 0.04) {
          // Ensure we rotate the upward-pointing end downward toward the horizontal plane
          if (ly < 0) _wLong.negate();
          const horizMag = Math.hypot(_wLong.x, _wLong.z);
          if (horizMag > 0.06) {
            _horizLong.set(_wLong.x / horizMag, 0, _wLong.z / horizMag);
          } else {
            // Nearly vertical: tip smoothly toward impact bias direction
            const bLen = Math.hypot(piece.tipBiasX, piece.tipBiasZ) || 1;
            _horizLong.set(piece.tipBiasX / bLen, 0, piece.tipBiasZ / bLen);
          }
          _torqueAxis.crossVectors(_wLong, _horizLong);
          const tLen = _torqueAxis.length();
          if (tLen > 1e-4) {
            _torqueAxis.multiplyScalar(1 / tLen);
            const torqueStrength = 14.5 * Math.min(1, absLy * 1.4) * dt;
            piece.angVel.addScaledVector(_torqueAxis, torqueStrength);
          }
        }

        // Angular damping on pavement
        const spinDamp = Math.exp(-7.5 * dt);
        piece.angVel.multiplyScalar(spinDamp);

        // Sleep once velocity, spin, and tilt settle cleanly
        const speedSq = piece.vel.lengthSq();
        const angSq = piece.angVel.lengthSq();
        if (
          speedSq < 0.0025 &&
          angSq < 0.012 &&
          (absLy < 0.14 || piece.groundContactTime > 1.8)
        ) {
          piece.vel.set(0, 0, 0);
          piece.angVel.set(0, 0, 0);
          piece.sleeping = true;
        }
      }
    } else {
      // Gentle aerodynamic drag while airborne
      const airDamp = Math.exp(-0.28 * dt);
      piece.vel.x *= airDamp;
      piece.vel.z *= airDamp;
      piece.angVel.multiplyScalar(Math.exp(-0.18 * dt));
    }

    piece.meshGroup.position.copy(piece.pos);
    piece.meshGroup.quaternion.copy(piece.quat);
    updatePieceOccluderMatrix(piece);
  }

  function update(
    dt: number,
    getGroundHeightAt: (x: number, z: number, refFootY: number) => number,
    getCollidersNear: (x: number, z: number) => CollisionBox[]
  ): void {
    if (clusters.length === 0) return;
    const clampedDt = Math.min(Math.max(dt, 0), 0.05);
    if (clampedDt <= 0) return;

    const substeps = clampedDt > 0.024 ? 2 : 1;
    const stepDt = clampedDt / substeps;

    for (let c = 0; c < clusters.length; c++) {
      const cluster = clusters[c];
      if (cluster.allSleeping) continue;

      let anyAwake = false;
      for (let p = 0; p < cluster.pieces.length; p++) {
        const piece = cluster.pieces[p];
        if (piece.sleeping) continue;
        for (let s = 0; s < substeps; s++) {
          stepSinglePiece(piece, stepDt, getGroundHeightAt, getCollidersNear);
          if (piece.sleeping) break;
        }
        if (!piece.sleeping) anyAwake = true;
      }
      if (!anyAwake) {
        cluster.allSleeping = true;
      }
    }
  }

  function hasActiveCasters(): boolean {
    return renderEnabled && (standingCount > 0 || clusters.length > 0);
  }

  const appendDirectionalShadowOccluders: DynamicTrainDirectionalOccluderAppender = (
    lightDir,
    extrudeDist,
    bias,
    cameraPos,
    getBuffer,
    ptr
  ) => {
    if (!renderEnabled) return ptr;
    const camBx = Math.round(cameraPos.x / GRID_STEP);
    const camBz = Math.round(cameraPos.z / GRID_STEP);

    // 1. Intact standing people within shadow range (removes shadow instantaneously on shatter!)
    if (standingCount > 0) {
      for (let dx = -2; dx <= 2; dx++) {
        for (let dz = -2; dz <= 2; dz++) {
          const list = peopleByBlock.get(makeBlockKey(camBx + dx, camBz + dz));
          if (!list) continue;
          for (let i = 0; i < list.length; i++) {
            const entry = list[i];
            if (entry.shattered || entry.lodLevel === 3) continue;
            const ddx = entry.worldX - cameraPos.x;
            const ddz = entry.worldZ - cameraPos.z;
            if (ddx * ddx + ddz * ddz > STANDING_SHADOW_MAX_DIST_SQ) continue;

            const specs = entry.shadowSpecs;
            for (let s = 0; s < specs.length; s++) {
              const sp = specs[s];
              const buf = getBuffer(ptr + sp.template.maxOutputTriangles * 9);
              ptr = extrudeTemplateIntoBuffer(
                sp.template,
                sp.worldMatrix,
                lightDir,
                extrudeDist,
                bias,
                buf,
                ptr
              );
            }
          }
        }
      }
    }

    // 2. Flying & settled shattered mannequin pieces
    for (let c = 0; c < clusters.length; c++) {
      const cluster = clusters[c];
      const cdx = cluster.originX - cameraPos.x;
      const cdz = cluster.originZ - cameraPos.z;
      if (cdx * cdx + cdz * cdz > PIECE_SHADOW_MAX_DIST_SQ) continue;

      const pieces = cluster.pieces;
      for (let p = 0; p < pieces.length; p++) {
        const piece = pieces[p];
        const tpl = piece.template.occluder;
        const buf = getBuffer(ptr + tpl.maxOutputTriangles * 9);
        ptr = extrudeTemplateIntoBuffer(
          tpl,
          piece.occluderMatrix,
          lightDir,
          extrudeDist,
          0.025,
          buf,
          ptr
        );
      }
    }

    return ptr;
  };

  const appendShadowOccluders: DynamicTrainOccluderAppender = (
    cone,
    extrudeDist,
    bias,
    getBuffer,
    ptr
  ) => {
    if (!renderEnabled) return ptr;
    const midDist = Math.min(cone.range * 0.45, 48);
    const coneBx = Math.round((cone.origin.x + cone.direction.x * midDist) / GRID_STEP);
    const coneBz = Math.round((cone.origin.z + cone.direction.z * midDist) / GRID_STEP);

    // 1. Intact standing people inside spotlight / headlight / flashlight cone
    if (standingCount > 0) {
      for (let dx = -2; dx <= 2; dx++) {
        for (let dz = -2; dz <= 2; dz++) {
          const list = peopleByBlock.get(makeBlockKey(coneBx + dx, coneBz + dz));
          if (!list) continue;
          for (let i = 0; i < list.length; i++) {
            const entry = list[i];
            if (entry.shattered || entry.lodLevel === 3) continue;
            if (!sphereIntersectsCone(entry.worldX, entry.worldY + 0.9, entry.worldZ, 1.15, cone)) {
              continue;
            }
            const specs = entry.shadowSpecs;
            for (let s = 0; s < specs.length; s++) {
              const sp = specs[s];
              const buf = getBuffer(ptr + sp.template.maxOutputTriangles * 9);
              ptr = extrudePerspectiveIntoBuffer(
                sp.template,
                sp.worldMatrix,
                cone.origin,
                extrudeDist,
                bias,
                buf,
                ptr
              );
            }
          }
        }
      }
    }

    // 2. Shattered pieces inside spotlight / headlight / flashlight cone
    for (let c = 0; c < clusters.length; c++) {
      const cluster = clusters[c];
      if (!sphereIntersectsCone(cluster.originX, cluster.originY, cluster.originZ, 14.0, cone)) {
        continue;
      }
      const pieces = cluster.pieces;
      for (let p = 0; p < pieces.length; p++) {
        const piece = pieces[p];
        const he = piece.template.halfExtents;
        const rad = Math.hypot(he.x, he.y, he.z);
        // Skip if piece is practically touching the flashlight lens to avoid near-plane shadow artifacts
        const dSq = piece.pos.distanceToSquared(cone.origin);
        if (dSq < (rad + 0.16) * (rad + 0.16)) continue;
        if (!sphereIntersectsCone(piece.pos.x, piece.pos.y, piece.pos.z, rad, cone)) continue;

        const tpl = piece.template.occluder;
        const buf = getBuffer(ptr + tpl.maxOutputTriangles * 9);
        ptr = extrudePerspectiveIntoBuffer(
          tpl,
          piece.occluderMatrix,
          cone.origin,
          extrudeDist,
          0.025,
          buf,
          ptr
        );
      }
    }

    return ptr;
  };

  function resetStillness(playerX: number, playerFootY: number, playerZ: number): void {
    stillAnchorX = playerX;
    stillAnchorY = playerFootY;
    stillAnchorZ = playerZ;
    hasStillAnchor = true;
    playerStillTime = 0;
    if (turnedInStillEntries.size > 0) {
      for (const e of turnedInStillEntries) {
        e.headTurnedForCurrentStill = false;
      }
      turnedInStillEntries.clear();
    }
  }

  function updateHeadTracking(
    dt: number,
    playerX: number,
    playerFootY: number,
    playerZ: number,
    playerCanTrigger: boolean
  ): PersonHeadTurnEvent[] {
    _headTurnScratch.length = 0;
    const clampedDt = Math.min(Math.max(dt, 0), 0.1);

    // 1. Track player stillness anchor and trigger nearby mannequin head turns after 5 s motionless
    if (!playerCanTrigger || standingCount === 0) {
      resetStillness(playerX, playerFootY, playerZ);
    } else if (!hasStillAnchor) {
      resetStillness(playerX, playerFootY, playerZ);
    } else {
      const mx = playerX - stillAnchorX;
      const my = playerFootY - stillAnchorY;
      const mz = playerZ - stillAnchorZ;
      if (mx * mx + my * my + mz * mz > PLAYER_STILL_ANCHOR_RADIUS_SQ) {
        resetStillness(playerX, playerFootY, playerZ);
      } else {
        playerStillTime += clampedDt;
        if (playerStillTime >= HEAD_TURN_STILL_SECONDS) {
          const pbx = Math.round(playerX / GRID_STEP);
          const pbz = Math.round(playerZ / GRID_STEP);
          for (let dx = -1; dx <= 1; dx++) {
            for (let dz = -1; dz <= 1; dz++) {
              const list = peopleByBlock.get(makeBlockKey(pbx + dx, pbz + dz));
              if (!list) continue;
              for (let i = 0; i < list.length; i++) {
                const entry = list[i];
                if (entry.shattered || entry.headTurnedForCurrentStill) continue;
                if (Math.abs(playerFootY - entry.worldY) > 2.2) continue;

                const toPlayerX = playerX - entry.worldX;
                const toPlayerZ = playerZ - entry.worldZ;
                const distSq = toPlayerX * toPlayerX + toPlayerZ * toPlayerZ;
                if (distSq > HEAD_TURN_NEAR_DIST_SQ || distSq < 1e-4) continue;

                entry.headTurnedForCurrentStill = true;
                turnedInStillEntries.add(entry);

                // Compute shortest yaw angle from mannequin's resting face direction to player, clamped to ±15°
                const toPlayerYaw = Math.atan2(toPlayerX, toPlayerZ);
                const restingHeadWorldYaw = entry.worldYaw + (entry.restHeadLocalYaw ?? 0);
                let deltaYaw = toPlayerYaw - restingHeadWorldYaw;
                while (deltaYaw > Math.PI) deltaYaw -= Math.PI * 2;
                while (deltaYaw < -Math.PI) deltaYaw += Math.PI * 2;
                const targetYaw = THREE.MathUtils.clamp(
                  deltaYaw,
                  -MAX_HEAD_TURN_RAD,
                  MAX_HEAD_TURN_RAD
                );
                const turnAmount = Math.abs(targetYaw - entry.headTurnYaw);
                if (turnAmount < MIN_HEAD_TURN_DELTA_RAD) continue;

                // Ensure high-detail head meshes are populated before starting the visual turn
                if (entry.highDetailGroup && !entry.highDetailBuilt) {
                  attachHighDetail(entry);
                  entry.lodLevel = 0;
                  applyLodVisibility(entry, 0);
                }

                const durationSec = 0.52 + (turnAmount / MAX_HEAD_TURN_RAD) * 0.58;
                entry.headTurnStartYaw = entry.headTurnYaw;
                entry.headTurnTargetYaw = targetYaw;
                entry.headTurnAnimT = 0;
                entry.headTurnAnimDur = durationSec;
                entry.headTurnAnimating = true;
                activeHeadTurnEntries.add(entry);

                _headTurnScratch.push({
                  worldX: entry.headPivotWorld ? entry.headPivotWorld.x : entry.worldX,
                  worldY: entry.headPivotWorld ? entry.headPivotWorld.y : entry.worldY + 1.56,
                  worldZ: entry.headPivotWorld ? entry.headPivotWorld.z : entry.worldZ,
                  turnAngleRad: turnAmount,
                  durationSec,
                  dist: Math.sqrt(distSq),
                });
              }
            }
          }
        }
      }
    }

    // 2. Advance active stiff-plastic mannequin head turn animations
    if (activeHeadTurnEntries.size > 0 && clampedDt > 0) {
      for (const entry of activeHeadTurnEntries) {
        if (entry.shattered || !entry.headTurnAnimating) {
          activeHeadTurnEntries.delete(entry);
          continue;
        }
        entry.headTurnAnimT = Math.min(
          1,
          entry.headTurnAnimT + clampedDt / Math.max(0.1, entry.headTurnAnimDur)
        );
        const t = entry.headTurnAnimT;
        // Smooth ease-in-out with subtle stick-slip plastic joint resistance
        const eased = THREE.MathUtils.clamp(
          t * t * (3 - 2 * t) + 0.026 * Math.sin(t * Math.PI * 3) * Math.sin(t * Math.PI),
          0,
          1
        );
        const curYaw = THREE.MathUtils.lerp(entry.headTurnStartYaw, entry.headTurnTargetYaw, eased);
        applyEntryHeadYaw(entry, curYaw);

        if (t >= 1) {
          applyEntryHeadYaw(entry, entry.headTurnTargetYaw);
          entry.headTurnAnimating = false;
          activeHeadTurnEntries.delete(entry);
        }
      }
    }

    return _headTurnScratch;
  }

  function dispose(): void {
    for (const list of peopleByBlock.values()) {
      for (let i = 0; i < list.length; i++) {
        disposeDynamicHeadGeo(list[i]);
      }
    }
    peopleByBlock.clear();
    activeHeadTurnEntries.clear();
    turnedInStillEntries.clear();
    hasStillAnchor = false;
    playerStillTime = 0;
    standingCount = 0;
    for (let i = clusters.length - 1; i >= 0; i--) {
      group.remove(clusters[i].rootGroup);
    }
    clusters.length = 0;
  }

  return {
    group,
    registerPerson,
    unregisterBlock,
    setWireframe,
    setRenderEnabled,
    isRenderEnabled,
    updateLod,
    updateHeadTracking,
    checkPlayerCollisions,
    update,
    hasActiveCasters,
    appendDirectionalShadowOccluders,
    appendShadowOccluders,
    dispose,
  };
}
