import { useCallback, useEffect, useRef, useState } from 'react';
import { ArchiveDrawer } from './components/ArchiveDrawer';
import { ArtifactDossierModal } from './components/ArtifactDossierModal';
import { ExplorerHud } from './components/ExplorerHud';
import { TitleOverlay } from './components/TitleOverlay';
import { ExplorationEngine } from './engine/ExplorationEngine';
import {
  AtmospherePreset,
  DiscoveredEntry,
  ExplorerTelemetry,
  FidelityMode,
  WorldArtifact,
} from './types/world';
import {
  AUTOSAVE_INTERVAL_MS,
  SavedLocation,
  buildLocationUrl,
  copyText,
  loadAutosave,
  readLocationFromUrl,
  writeAutosave,
} from './utils/savedLocation';

const INITIAL_TELEMETRY: ExplorerTelemetry = {
  intersection: 'Broadway & W. 34th St',
  districtLabel: 'Midtown East',
  bearingLabel: 'N 000°',
  nearestLandmark: 'Hotel Belvedere',
  unionStationDist: 0,
  discoveredCount: 0,
  totalSeenInWorld: 0,
  flashlightOn: false,
  highlightsEnabled: true,
  highlightsMode: 'on',
  fidelityMode: 'auto',
  fidelityLevel: 'high',
  waterShaderMode: 'waves',
  weatherMode: 'clear',
  wireframeMode: false,
  zephyrDisabled: false,
  fountainParticleScale: 1,
  fps: 60,
  frameTimeMs: 16.7,
  renderCalls: 0,
  renderTriangles: 0,
  ridingAirship: false,
  isPointerLocked: false,
  hoveredArtifact: null,
};

function detectTouchDevice(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    'ontouchstart' in window ||
    navigator.maxTouchPoints > 0 ||
    window.matchMedia?.('(pointer: coarse)').matches === true
  );
}

export default function App() {
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<ExplorationEngine | null>(null);

  const [isTouchDevice, setIsTouchDevice] = useState<boolean>(() => detectTouchDevice());
  const [touchControlsVisible, setTouchControlsVisible] = useState<boolean>(() =>
    detectTouchDevice()
  );

  // A shared location link takes priority over the local auto-save.
  const [initialLocation] = useState<SavedLocation | null>(() => {
    const fromUrl = readLocationFromUrl();
    const fromSave = loadAutosave();
    if (fromUrl) {
      return {
        ...fromUrl,
        fidelityMode: fromUrl.fidelityMode ?? fromSave?.fidelityMode,
      };
    }
    return fromSave;
  });

  const [seed, setSeed] = useState<number>(initialLocation?.seed ?? 193408);
  const [entered, setEntered] = useState<boolean>(false);
  const [preset, setPreset] = useState<AtmospherePreset>(initialLocation?.preset ?? 'dusk');
  const [muted, setMuted] = useState<boolean>(false);
  const [dockCollapsed, setDockCollapsed] = useState<boolean>(false);
  const [contextLost, setContextLost] = useState<boolean>(false);
  const [qrVisible, setQrVisible] = useState<boolean>(false);
  const [qrUrl, setQrUrl] = useState<string>(() =>
    typeof window !== 'undefined' ? window.location.href : ''
  );

  const [telemetry, setTelemetry] = useState<ExplorerTelemetry>(INITIAL_TELEMETRY);
  const [activeDossier, setActiveDossier] = useState<DiscoveredEntry | null>(null);
  const [archiveOpen, setArchiveOpen] = useState<boolean>(false);
  const [discoveredEntries, setDiscoveredEntries] = useState<DiscoveredEntry[]>([]);

  useEffect(() => {
    const mq = window.matchMedia?.('(pointer: coarse)');
    if (!mq) return;
    const onChange = () => {
      const touch = detectTouchDevice();
      setIsTouchDevice(touch);
      if (touch) setTouchControlsVisible(true);
    };
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  const handleInspectArtifact = useCallback(
    (artifact: WorldArtifact, intersection: string) => {
      const entry: DiscoveredEntry = {
        instanceId: artifact.instanceId,
        template: artifact.template,
        locationName: artifact.locationName,
        intersection,
        discoveredAt: new Date().toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
        }),
      };

      setDiscoveredEntries((prev) => {
        if (prev.some((p) => p.instanceId === entry.instanceId)) return prev;
        return [entry, ...prev];
      });
      setActiveDossier(entry);
      engineRef.current?.setModalPaused(true);
    },
    []
  );

  const callbacksRef = useRef({
    onTelemetry: setTelemetry,
    onInspectArtifact: handleInspectArtifact,
    onContextLost: setContextLost,
  });

  useEffect(() => {
    callbacksRef.current = {
      onTelemetry: setTelemetry,
      onInspectArtifact: handleInspectArtifact,
      onContextLost: setContextLost,
    };
  }, [handleInspectArtifact]);

  useEffect(() => {
    const mount = canvasMountRef.current;
    if (!mount) return;

    const engine = new ExplorationEngine(mount, seed, {
      onTelemetry: (t) => callbacksRef.current.onTelemetry(t),
      onInspectArtifact: (a, inter) => callbacksRef.current.onInspectArtifact(a, inter),
      onContextLost: (lost) => callbacksRef.current.onContextLost(lost),
    });
    engineRef.current = engine;

    if (initialLocation?.pose) engine.setPlayerPose(initialLocation.pose);
    if (initialLocation?.preset) engine.setAtmospherePreset(initialLocation.preset, true);
    if (initialLocation?.weatherMode) engine.setWeatherMode(initialLocation.weatherMode);
    if (initialLocation?.fidelityMode) engine.setFidelityMode(initialLocation.fidelityMode);

    return () => {
      engine.dispose();
      engineRef.current = null;
    };
    // Initialize WebGL canvas once on mount; seed changes call regenerateCity()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Silent auto-save of seed, location, view angle, weather, and world time
  // to localStorage and the browser URL (updating the bottom-right QR code).
  const presetRef = useRef(preset);
  useEffect(() => {
    presetRef.current = preset;
  }, [preset]);
  const enteredRef = useRef(entered);
  useEffect(() => {
    enteredRef.current = entered;
  }, [entered]);

  const syncCurrentLocationUrl = useCallback((): string | null => {
    const engine = engineRef.current;
    if (!engine) return null;
    const url = buildLocationUrl(
      engine.getSeed(),
      engine.getPlayerPose(),
      presetRef.current,
      engine.getWeatherMode()
    );
    try {
      window.history.replaceState(window.history.state, '', url);
    } catch {
      // Ignore history errors in restricted/sandboxed origins.
    }
    setQrUrl(url);
    return url;
  }, []);

  useEffect(() => {
    const save = () => {
      const engine = engineRef.current;
      if (!engine) return;
      const currentSeed = engine.getSeed();
      const pose = engine.getPlayerPose();
      const weatherMode = engine.getWeatherMode();
      writeAutosave({
        seed: currentSeed,
        pose,
        preset: presetRef.current,
        weatherMode,
        fidelityMode: engine.getFidelityMode(),
      });
      if (enteredRef.current) {
        const url = buildLocationUrl(currentSeed, pose, presetRef.current, weatherMode);
        try {
          window.history.replaceState(window.history.state, '', url);
        } catch {
          // Ignore history errors in restricted/sandboxed origins.
        }
        setQrUrl(url);
      }
    };
    const timer = window.setInterval(save, AUTOSAVE_INTERVAL_MS);
    window.addEventListener('pagehide', save);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('pagehide', save);
    };
  }, []);

  // Global HUD shortcuts (H to collapse dock, J to toggle archive, Escape to close modals)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!entered) return;
      if (e.code === 'KeyH' && !activeDossier && !archiveOpen) {
        setDockCollapsed((prev) => !prev);
      } else if (e.code === 'KeyJ' && !activeDossier) {
        setArchiveOpen((prev) => {
          const next = !prev;
          engineRef.current?.setModalPaused(next);
          return next;
        });
      } else if (e.code === 'Escape') {
        if (activeDossier) {
          setActiveDossier(null);
          engineRef.current?.setModalPaused(false);
        } else if (archiveOpen) {
          setArchiveOpen(false);
          engineRef.current?.setModalPaused(false);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [entered, activeDossier, archiveOpen]);

  const handleSeedChange = (newSeed: number) => {
    setSeed(newSeed);
    setDiscoveredEntries([]);
    engineRef.current?.regenerateCity(newSeed);
  };

  const handleEnter = () => {
    setEntered(true);
    enteredRef.current = true;
    if (isTouchDevice || window.innerWidth < 768) {
      setDockCollapsed(true);
    }
    engineRef.current?.enterExploration(!isTouchDevice);
    syncCurrentLocationUrl();
  };

  const handleToggleFlashlight = () => {
    engineRef.current?.toggleFlashlight();
  };

  const handleToggleHighlights = () => {
    engineRef.current?.cycleHighlightsMode();
  };

  const handleChangeFidelity = (mode: FidelityMode) => {
    engineRef.current?.setFidelityMode(mode, true);
  };

  const handleToggleWaterEffects = () => {
    engineRef.current?.cycleWaterShaderMode();
  };

  const handleCycleWeather = () => {
    engineRef.current?.cycleWeatherMode();
  };

  const handleToggleWireframe = () => {
    engineRef.current?.toggleWireframeMode();
  };

  const handleWireframeVerticalChange = useCallback((dir: -1 | 0 | 1) => {
    engineRef.current?.setWireframeVerticalInput(dir);
  }, []);

  const handleToggleZephyr = () => {
    engineRef.current?.toggleZephyrDisabled();
  };

  const handleToggleMute = () => {
    const next = !muted;
    setMuted(next);
    engineRef.current?.audio.setMuted(next);
  };

  const handleChangePreset = (p: AtmospherePreset) => {
    setPreset(p);
    presetRef.current = p;
    engineRef.current?.setAtmospherePreset(p);
  };

  const handleCloseDossier = () => {
    setActiveDossier(null);
    engineRef.current?.setModalPaused(false);
  };

  const handleOpenArchive = () => {
    setArchiveOpen(true);
    engineRef.current?.setModalPaused(true);
  };

  const handleCloseArchive = () => {
    setArchiveOpen(false);
    engineRef.current?.setModalPaused(false);
  };

  const handleTeleportUnionStation = () => {
    engineRef.current?.teleportToUnionStation();
  };

  const handleTeleportHotel = () => {
    engineRef.current?.teleportToNearestHotel();
  };

  const handleToggleVehicleRide = () => {
    engineRef.current?.toggleNearestVehicleRide();
  };

  const handleToggleAirship = () => {
    engineRef.current?.toggleBoardLowAirship();
  };

  const handleTeleportSubway = () => {
    engineRef.current?.teleportToNearestSubway();
  };

  const handleTeleportShip = () => {
    engineRef.current?.teleportToShip();
  };

  const handleNewRandomCity = () => {
    const nextSeed = Math.floor(10000 + Math.random() * 89999);
    handleSeedChange(nextSeed);
  };

  const handleShareLocation = useCallback(async (): Promise<boolean> => {
    const url = syncCurrentLocationUrl();
    if (!url) return false;
    return copyText(url);
  }, [syncCurrentLocationUrl]);

  const handleToggleQr = useCallback(() => {
    setQrVisible((prev) => {
      const next = !prev;
      if (next) {
        syncCurrentLocationUrl();
      }
      return next;
    });
  }, [syncCurrentLocationUrl]);

  const handleTouchMove = useCallback((x: number, y: number) => {
    engineRef.current?.setTouchMove(x, y);
  }, []);

  const handleInspectHovered = useCallback(() => {
    engineRef.current?.inspectHoveredArtifact();
  }, []);

  const handleRidePromptAction = useCallback(() => {
    engineRef.current?.tryToggleVehicleRide();
  }, []);

  const handleToggleTelescopeEyepiece = useCallback(() => {
    engineRef.current?.toggleTelescopeEyepiece();
  }, []);

  const handleAdjustTelescopeZoom = useCallback((dir: -1 | 1) => {
    engineRef.current?.adjustTelescopeZoom(dir);
  }, []);

  return (
    <div className="relative w-full h-full overflow-hidden bg-[#0B0D12] touch-none-viewport">
      {/* Isolated WebGL Viewport Container */}
      <div
        ref={canvasMountRef}
        className="fixed inset-0 w-full h-full touch-none-viewport"
        aria-label="3D Procedural Metropolis Exploration Viewport"
      />

      {contextLost && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-[#0B0D12]/95 px-6 text-center">
          <div className="max-w-md border border-[#B84A39]/40 bg-[#12151E] p-8">
            <h2 className="font-display text-2xl font-bold text-[#F3ECE0]">
              Graphics Context Interrupted
            </h2>
            <p className="mt-3 text-sm text-[#C7BFB0]">
              The WebGL rendering context was suspended by the browser. Reload the page or wait for automatic restoration.
            </p>
          </div>
        </div>
      )}

      {!entered && (
        <TitleOverlay
          seed={seed}
          isTouchDevice={isTouchDevice}
          onChangeSeed={handleSeedChange}
          onEnter={handleEnter}
        />
      )}

      {entered && !activeDossier && !archiveOpen && (
        <ExplorerHud
          telemetry={telemetry}
          preset={preset}
          muted={muted}
          dockCollapsed={dockCollapsed}
          isTouchDevice={isTouchDevice}
          touchControlsVisible={touchControlsVisible}
          qrVisible={qrVisible}
          qrUrl={qrUrl}
          onToggleDock={() => setDockCollapsed((prev) => !prev)}
          onToggleTouchControls={() => setTouchControlsVisible((prev) => !prev)}
          onToggleFlashlight={handleToggleFlashlight}
          onToggleHighlights={handleToggleHighlights}
          onChangeFidelity={handleChangeFidelity}
          onToggleWaterEffects={handleToggleWaterEffects}
          onCycleWeather={handleCycleWeather}
          onToggleWireframe={handleToggleWireframe}
          onWireframeVerticalChange={handleWireframeVerticalChange}
          onToggleZephyr={handleToggleZephyr}
          onToggleMute={handleToggleMute}
          onChangePreset={handleChangePreset}
          onOpenArchive={handleOpenArchive}
          onTeleportUnionStation={handleTeleportUnionStation}
          onTeleportHotel={handleTeleportHotel}
          onToggleAirship={handleToggleAirship}
          onToggleVehicleRide={handleToggleVehicleRide}
          onTeleportSubway={handleTeleportSubway}
          onTeleportShip={handleTeleportShip}
          onNewSeed={handleNewRandomCity}
          onShareLocation={handleShareLocation}
          onToggleQr={handleToggleQr}
          onLockPointer={() => engineRef.current?.requestPointerLock()}
          onTouchMove={handleTouchMove}
          onInspectHovered={handleInspectHovered}
          onRidePromptAction={handleRidePromptAction}
          onToggleTelescopeEyepiece={handleToggleTelescopeEyepiece}
          onAdjustTelescopeZoom={handleAdjustTelescopeZoom}
          onTriggerLadder={() => {
            engineRef.current?.triggerNearbyLadder();
          }}
        />
      )}

      {activeDossier && (
        <ArtifactDossierModal
          entry={activeDossier}
          onClose={handleCloseDossier}
        />
      )}

      {archiveOpen && (
        <ArchiveDrawer
          entries={discoveredEntries}
          onClose={handleCloseArchive}
        />
      )}
    </div>
  );
}
