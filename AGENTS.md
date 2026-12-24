# AGENTS.md — Aerostat Infinite (Metropolis)

This guide distills the architecture, rendering invariants, shadow pipeline, entity interactions, and engineering rules for **Aerostat Infinite**. Follow these guidelines whenever making changes to the codebase.

---

## 1. Core Conventions & Verification

- **City Name:** The city is **Metropolis** (never "New York" in signage, labels, comments, or UI).
- **Mandatory Build Check:** Before finishing or committing any change, run:
  ```bash
  npx tsc --noEmit && npm run lint && npm run build
  ```
  All three must exit with code `0`.
- **Documentation & Scope:** Preserve unrelated existing comments/docstrings. Keep changes focused on the request without adding unrequested HUD widgets, notifications, or debug readouts.
- **Persistence & HUD Defaults:** Silent 10-second `localStorage` auto-save, URL location/seed share button, **Union** distance readout, and **Highlights ON** by default.

---

## 2. World Structure & Concentric Zones

- **Grid & Orientation (`src/engine/generators/shared.ts`):**
  - `GRID_STEP = 70` m per city block; Union Station sits at `(bx = 0, bz = 0)`.
  - Ocean lies to the south (`+Z`, past `SEAWALL_Z = 105`); the city extends north (`-Z`) and east/west (`±X`).
  - Camera uses `PerspectiveCamera(64, aspect, 0.12, 6500)` (`src/engine/ExplorationEngine.ts`), and `createMoonSky` (`src/engine/moonSky.ts`) is uniformly scaled `10×` (`SKY_SCALE = 10`) so distant ocean landmarks render cleanly in front of clouds and the moon.
- **Three 20-Block-Radius Zones:**
  - **Downtown (`r ≤ 20`):** Dense Art Deco city blocks, multi-story walkable hotels (4–16 floors with central open lattice-door elevator & alternating staircases), Roman Gardens, Union Station, Harbor Piers + Ocean Liner, and the 2×2 **Crystal Palace** Grand Botanical Gardens (`bx ∈ {2, 3}, bz ∈ {-3, -2}`).
  - **Midtown (`20 < r ≤ 40`):** Brownstones, storefronts, small house developments, and neighborhood park blocks (replacing grand plazas). Shoreline is parkland and houses only (no warehouses or piers); seawalls wrap cleanly around the road allowance at the midtown-to-country transition so streetcars retain road clearance.
  - **Country (`r > 40`):** Small house villages, farms, walkable country church (dim flickering interior + organ music shifting to minor during 5 s blackouts every 10 s), and natural rock/beach shoreline.
- **Country Terrain & Shoreline Invariants (`zoneBlocks.ts`, `waterfront.ts`, `countryTextures.ts`):**
  - Block elevation uses a continuous rolling-hill function of distance and angle from Union Station, strictly bounded to `≤ 0.2 m` difference between adjacent blocks, with edge embankments and flat roads at the average height of neighboring blocks.
  - Country dirt roads use interlocking 2 m wobbly edge segments and sit low enough that streetcar tracks remain completely visible without coplanars.
  - Country beaches feature wiggling shorelines, animated lapping surf, textured sand/rock/plants with smooth dry-to-wet-to-water blending, and an inshore ocean plane extending continuously into the sand and synced to the main ocean's mode (`waves` / `specular` / `flat`) and world-space bump UVs at the seam.

---

## 3. Shadows — Critical Architecture & Rules

**Shadows are a core pillar of the visual identity.** Do **not** rely on Three.js `castShadow = true` shadow maps; the engine uses a custom **Z-Fail Stencil Shadow Volume** renderer in `src/engine/shadowVolumes.ts` (`ShadowVolumeSystem`).

### How the Shadow Pipeline Works
1. **Moonlight Key-Light Stencil Pass (`KEY_LIGHT_DIR`):**
   - **Static outdoor geometry:** Every building, wall, fence, porch, garden, crop, tree, lamppost, park prop, beach log/rock/plant, yard structure, viaduct, and Crystal Palace truss/plant MUST register a closed, watertight `OccluderTemplate` (strictly **CCW outward** triangle winding) into the block's `staticCasters` (e.g., `pushStaticBoxCaster`, `pushStaticPrismCaster`, `pushStaticTemplateCaster`).
   - **Dynamic airships (`airshipGroups` via `zeppelins.getShadowGroups()`):**
     - `ShadowVolumeSystem.updateMovingObjects` extrudes shadows for all active airship slots (up to 6: circling fleet, shuttle, Colossus, and 2 escorts).
     - **Frustum-culling rule:** When the player is on the surface (`isSurfaceExposed`), airship shadows MUST render even if the airship itself is outside the camera frustum, because its shadow can project directly in front of the player. Keep transforms fresh (`updateWorldMatrix`) when culled.
     - Per-airship `userData` overrides (`customTemplate`, `shadowExtrudeDist`, `shadowSurfaceBias`) let non-standard airships like the Colossus self-shade accurately with an exact watertight occluder and reach the ocean from high altitude.
   - **Dynamic trains (`appendDirectionalTrainOccluders`):**
     - Controlled by `showGardenTrains` in `ExplorationEngine.ts`. Always include every surface/open-air rail system (including Silver Zephyr across adjacent blocks, since the consist exceeds one block length) so moon shadows never flicker at block handoffs.
   - **Dynamic doors & player:** Swinging hotel entrance doors, animated folding metal lattice elevator doors (`hotelDoors`), and the player silhouette (`playerTemplate`).

2. **Perspective Cone / Spotlight Stencil Pass (`ConeLightData`):**
   - Used for airship searchlights, train/streetcar/car headlights, hotel chandeliers & elevator cabin light, country church lamps, subway station lights, and the player's flashlight.
   - Occluders are partitioned by zone (`surfaceOccluders`, `undergroundOccluders`, `interiorOccluders`) plus dynamic appenders (`appendDynamicTrainOccluders`, `appendAirshipGondolaOccluders`).
   - **Interior lighting & shadow rules:**
     - Keep interior lights dim and atmospheric (e.g., 1 dim light per hotel chandelier, dimmed elevator cabin light, dim church interior with moonlight casting shadows through window cutouts).
     - Every interior obstacle (hotel columns, elevator shaft, folding lattice doors, church pews/columns, flagship cabin walls) must be registered in `interiorOccluders` or `hotelDoors`. Verify top-floor / highest chandelier lights also cast shadows properly on elevator doors and railings.

3. **Custom Per-Pixel Shader Spotlights (Distant Ocean Colossus):**
   - **Never** add extra global `THREE.SpotLight`s to `this.scene` for isolated landmarks — doing so increases `NUM_SPOT_LIGHTS` globally across every city material shader.
   - Instead, the Colossus and shuttle inject per-pixel `N·L` diffuse + specular spotlight evaluation and fast analytic slab ray-AABB spotlight shadows (`colossusSpotShadow`) via `onBeforeCompile` with a unique `customProgramCacheKey`.

### Mandatory Shadow Checklist for Any New Geometry
- Is the occluder watertight and CCW outward? (Open/inverted meshes cause stencil shadow streaks.)
- Does the occluder match the visual mesh's exact orientation/rotation (e.g., logs, sloped roofs, rotated trusses, crane booms)?
- Is `shadowSurfaceBias` tuned to avoid self-shadow acne while preserving crisp self-shading?
- Is `shadowExtrudeDist` long enough to reach the ground/ocean from the object's altitude?
- Are moving or interior objects hooked into `hotelDoors`, `airshipGroups`, `interiorOccluders`, or `appendDynamicTrainOccluders`?

---

## 4. Entity Systems & Interactions

### Rail & Subway Networks
- **Green Line (E–W Subways — `subwayStation.ts`, `subwayTrain.ts`, `greenYard*.ts`):**
  - Runs on even `bz ≤ 0` within `MIDTOWN_RADIUS_BLOCKS` (`isGreenLineSubwayBlock`), terminating in level underground balloon loops at the country border (`isGreenLineTerminusLoop`).
  - North–south pedestrian transfer corridors exist only between consecutive stations (`bz - 2` / `bz + 2`). Boundary stations (`bz === 0` south stub and any northern station where `!isGreenLineSubwayBlock(bx, bz - 2)`) MUST seal their unused transfer stubs with bulkheads, gates, signs, and colliders.
  - Subway yards include multi-track workshop buildings with open doorways and broken trains/parts under service.
  - **Surface stairs:** Every surface entrance (city, park, beach, Crystal Palace) must carve clean openings in **all** overlapping ground layers (base asphalt, raised floors/sidewalks, bluff grass/dune tufts). Stair side railings and underground wall colliders must sit flush with the stair width so players never snag on inward overhangs.
- **Red Line (45° NW–SE — `subwayStation.ts`, `redLineLoop.ts`, `redLineYard.ts`):**
  - Runs diagonally through Union Station and climbs via a curved tunnel into a grid-aligned surface switching yard with a single-tunnel entry/exit and 180° turnaround loop using real Red Line train instances (no dummy meshes).
- **Blue Line (Grand Loop — `blueLinePath.ts`, `blueLineBuilder.ts`, `unionSubwayVault.ts`):**
  - Loops through Union Station's curved underground vault (~30° NE to ~30° NW) with alternating center-island and outside-platform stations, turning east–west at the midtown–country boundary.
  - Outside platforms feature walkable tunnel service doors at both ends. Platform stairs are narrowed so riders can walk around them, with sloped railings and colliders strictly aligned to stair/landing openings (never blocking Flight 1 → Landing 1 or protruding onto crosswalk bridges).
  - Union Station Gallery includes an illuminated transit wall map covering all lines.
- **Yellow Monorail (`monorailPath.ts`, `yellowMonorail.ts`, `monorailTrain.ts`):**
  - Runs elevated through the city and directly through the Crystal Palace, terminating in a country-border loop with synced train handoffs. Viaduct piers are placed only at block edges and one center support per block to stay clear of subways; Roman Garden viaduct walls stay trimmed to the garden span.
- **Silver Zephyr / West Rail (`westRailNetwork.ts`, `westRailTrack.ts`, `westRailVehicle.ts`):**
  - Push-pull double-length 4-car streamliner (`WEST_RAIL_MAX_SPEED = 17.5 m/s`) with bulldog-nose locomotive (runs at either end without turning around), rounded observation car, detailed bogies, elevated floor clearing wheels, and shadows casting through windows.
  - Uses animated **level crossings** (arms + flashing lights, no overhead crossing light anchor, no road bridges/underpasses). Props, plazas, gardens, and fences must stay clear of tracks; track heights must align across crossings and extended station sidings.

### Street Traffic & Crossing Rules
- **Streetcars (`streetcarNetwork.ts`, `streetcarTrack.ts`, `streetcarVehicle.ts`):**
  - 25% pull trailers linked via low tow bars between bogie pivot points (no headlight or trolley pole on trailers; doors open in sync with lead car).
  - Slow down behind approaching streetcars to prevent collisions; hold slow speed around curves until trailers clear; loop smoothly at shoreline and country boundaries.
  - Overhead wire poles render independently of track visibility, skip alleyways, and expand block bounding boxes so frustum culling never drops protruding poles/wires.
- **Cars & Cargo Vans (`drivingCars.ts`, `vintageCar.ts`, `drivingTrucks.ts`, `streamlinerVan.ts`):**
  - 1930s streamliner cargo vans replace 1/3 of trucks; cars use simplified shaders and park on brownstone sidewalks (clear of streetcar tracks). Routes serve city blocks, country houses, and farm-to-store deliveries.
- **Level Crossing Safety:** Cars, trucks, and streetcars MUST stop when crossing arms are lowered, and stop + bounce back if they hit a train.

### Airships (`src/engine/generators/airship.ts`)
- **Circling Fleet (2 airships):** Low-altitude boardable Flagship (`y = 41 m`, walkable interior/gondola/airbag with interior shadow occluders) + 1 high-altitude circler (`y = 118 m`). Fleet waits `10 s` before fading out to relocate/catch up with the player.
- **Colossus–Player Shuttle (1 airship):** Flies continuously between the player's live position (`y = 155 m`, above the circling fleet) and behind the Colossus's stern (`y = 228 m`). Uses slow turning and slow acceleration with top speed matched to `WEST_RAIL_MAX_SPEED` (`17.5 m/s`). **Never fades out or teleports** to catch up; uses `fog: false` cloned materials so moonlight and escort spotlights remain visible over the ocean.
- **Distant Ocean Colossus & 2 Escorts:**
  - Enormous low-detail Zeppelin (`5×` diameter, `10×` length, `y = 300 m`, far south over the ocean) turning slowly `±25°` over 3 minutes pointing toward the city, always rendered on the surface.
  - Uses cloned core zeppelin materials (`fog: false`, zero self-emissive glow, `2×` repeating UVs), a row of 9 standard-sized gondolas, and frugal single-draw-call merged dark-gray steel cranes & truss gantries.
  - Illuminated **only** by moonlight (with exact watertight self-shading occluder including gondolas, cranes, and gantries) and the 2 escorts' spotlights (no cabin lights or nav beacons).
  - Escort spotlights use real per-pixel skin lighting + analytic crane/gantry shadows, randomized horizontal/vertical sweeps that can miss the Colossus, fast-attenuating volumetric haze beams clipped at the Colossus centerline along the hull span, and automatic smooth tracking of the shuttle airship when nearby.

---

## 5. Rendering, Geometry, Performance & Audio Rules

- **No Coplanars / No Floating Parts:** Never stack coplanar surfaces (e.g., sidewalks under grass, signs flush on walls, elevator shaft floor flush with cabin floor). Offset wall plaques/signs cleanly proud of walls (accounting for concave sagitta on curved vaults) and ground all columns, walls, mullions, and plinths to their supporting floor or `y = 0`.
- **Fog Awareness:** City `FogExp2` (`density ~ 0.01`) completely obscures `fog: true` objects past ~350 m. Distant ocean entities and sky elements must set `fog: false`.
- **Material & Draw-Call Hygiene:**
  - Never mutate shared `MaterialLibrary` (`mats.*`) instances in-place; clone them and register for disposal in the owning system's `dispose()`.
  - Always set a unique `customProgramCacheKey` when using `onBeforeCompile`.
  - Be frugal with triangles and draw calls: merge static detail groups (`mergeGeometries` / `bakeGroupToParts`) or use `InstancedMesh`.
  - Keep dynamic `PointLight` usage within the fixed `LIGHT_POOL_SIZE = 16` pool in `ExplorationEngine.ts`.
- **Web Audio Hygiene (`src/engine/audioEngine.ts`):**
  - Construct `AudioContext` with `{ latencyHint: 'playback' }` to avoid buffer underruns under heavy frame load.
  - Never snap gain abruptly to `0` or `1` (causes audible pops/clicks); always apply a `5–15 ms` fade using `linearRampToValueAtTime()` or `setTargetAtTime()`, and crossfade looping noise buffers seamlessly.
- **Walkability & Clearance:**
  - Keep pathways, tracks, stair landings, and platforms clear of benches, trees, columns, flowerbeds, and props.
  - Always verify both horizontal (`minX/maxX`, `minZ/maxZ`) and vertical (`minY/maxY`) collider bounds on multi-level structures (subways, mezzanines, bridges, hotels, elevators) so colliders on one level never block movement on another.
