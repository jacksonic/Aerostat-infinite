import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  Building2,
  Car,
  Check,
  ChevronDown,
  ChevronUp,
  CloudLightning,
  CloudRain,
  Eye,
  Flashlight,
  Gamepad2,
  Grid3x3,
  Landmark,
  Link2,
  Monitor,
  Moon,
  MousePointerClick,
  Navigation,
  QrCode,
  RefreshCw,
  Ship,
  Sparkles,
  Sun,
  TrainFront,
  Volume2,
  VolumeX,
  Waves,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  AtmospherePreset,
  ExplorerTelemetry,
  FidelityMode,
  isDaytimePreset,
} from '../types/world';
import { encodeQrCode, qrMatrixToSvgPath } from '../utils/qrCode';
import { TouchControls } from './TouchControls';

function isRidePromptActionable(prompt: string | null | undefined): boolean {
  if (!prompt) return false;
  return /\b(?:Press E|E Exit)\b/.test(prompt);
}

function formatRidePromptForTouch(prompt: string): string {
  return prompt
    .replace(/\s*·\s*WASD Slew\s*·\s*Scroll Zoom\s*·\s*Space Seat\s*·\s*E Exit\b/, ' · Tap to Exit')
    .replace(/\s*·\s*WASD Slew\s*·\s*Space Eyepiece\s*·\s*E Exit\b/, ' · Tap to Exit')
    .replace(/\bWalk In or Press E to\b/g, 'Walk In or Tap to')
    .replace(/\bWalk On or Press E to\b/g, 'Walk On or Tap to')
    .replace(/\bWalk Out or Press E to\b/g, 'Walk Out or Tap to')
    .replace(/\bWalk Out or Press E at Station\b/g, 'Walk Out or Tap at Station')
    .replace(/\bWalk Out or Press E\b/g, 'Walk Out or Tap to Exit')
    .replace(/\bPress E to\b/g, 'Tap to')
    .replace(/\bE Exit\b/g, 'Tap to Exit');
}

interface ExplorerHudProps {
  telemetry: ExplorerTelemetry;
  preset: AtmospherePreset;
  muted: boolean;
  dockCollapsed: boolean;
  isTouchDevice: boolean;
  touchControlsVisible: boolean;
  qrVisible: boolean;
  qrUrl: string;
  onToggleDock: () => void;
  onToggleTouchControls: () => void;
  onToggleFlashlight: () => void;
  onToggleHighlights: () => void;
  onChangeFidelity: (mode: FidelityMode) => void;
  onToggleWaterEffects: () => void;
  onCycleWeather: () => void;
  onToggleWireframe: () => void;
  onWireframeVerticalChange: (dir: -1 | 0 | 1) => void;
  onToggleZephyr: () => void;
  onToggleMute: () => void;
  onChangePreset: (p: AtmospherePreset) => void;
  onOpenArchive: () => void;
  onTeleportUnionStation: () => void;
  onTeleportHotel: () => void;
  onToggleAirship: () => void;
  onToggleVehicleRide: () => void;
  onTeleportSubway: () => void;
  onTeleportShip: () => void;
  onNewSeed: () => void;
  onShareLocation: () => Promise<boolean>;
  onToggleQr: () => void;
  onLockPointer: () => void;
  onTouchMove: (x: number, y: number) => void;
  onInspectHovered: () => void;
  onRidePromptAction: () => void;
  onToggleTelescopeEyepiece: () => void;
  onAdjustTelescopeZoom: (dir: -1 | 1) => void;
  onTriggerLadder: () => void;
}

export const ExplorerHud: React.FC<ExplorerHudProps> = ({
  telemetry,
  preset,
  muted,
  dockCollapsed,
  isTouchDevice,
  touchControlsVisible,
  qrVisible,
  qrUrl,
  onToggleDock,
  onToggleTouchControls,
  onToggleFlashlight,
  onToggleHighlights,
  onChangeFidelity,
  onToggleWaterEffects,
  onCycleWeather,
  onToggleWireframe,
  onWireframeVerticalChange,
  onToggleZephyr,
  onToggleMute,
  onChangePreset,
  onOpenArchive,
  onTeleportUnionStation,
  onTeleportHotel,
  onToggleAirship,
  onToggleVehicleRide,
  onTeleportSubway,
  onTeleportShip,
  onNewSeed,
  onShareLocation,
  onToggleQr,
  onLockPointer,
  onTouchMove,
  onInspectHovered,
  onRidePromptAction,
  onToggleTelescopeEyepiece,
  onAdjustTelescopeZoom,
  onTriggerLadder,
}) => {
  const hovered = telemetry.hoveredArtifact;
  const ladderPrompt = telemetry.ladderPrompt ?? null;
  const [shareState, setShareState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [activeVertDir, setActiveVertDir] = useState<-1 | 0 | 1>(0);
  const shareResetTimer = useRef<number | null>(null);
  const qrSvg = useMemo(() => {
    if (!qrVisible || !qrUrl) return null;
    try {
      const quietZone = 4;
      const matrix = encodeQrCode(qrUrl, 'M');
      return {
        viewBoxSize: matrix.size + quietZone * 2,
        path: qrMatrixToSvgPath(matrix, quietZone),
      };
    } catch {
      return null;
    }
  }, [qrVisible, qrUrl]);
  useEffect(
    () => () => {
      if (shareResetTimer.current !== null) window.clearTimeout(shareResetTimer.current);
      onWireframeVerticalChange(0);
    },
    [onWireframeVerticalChange]
  );
  useEffect(() => {
    if (!telemetry.wireframeMode) {
      setActiveVertDir(0);
      onWireframeVerticalChange(0);
    }
  }, [telemetry.wireframeMode, onWireframeVerticalChange]);
  const handleVerticalPress = (dir: -1 | 1) => {
    setActiveVertDir(dir);
    onWireframeVerticalChange(dir);
  };
  const handleVerticalRelease = () => {
    setActiveVertDir(0);
    onWireframeVerticalChange(0);
  };
  const handleShareClick = async () => {
    const ok = await onShareLocation();
    setShareState(ok ? 'copied' : 'failed');
    if (shareResetTimer.current !== null) window.clearTimeout(shareResetTimer.current);
    shareResetTimer.current = window.setTimeout(() => setShareState('idle'), 2000);
  };
  const triLabel =
    telemetry.renderTriangles >= 1000
      ? `${(telemetry.renderTriangles / 1000).toFixed(1)}k tris`
      : `${telemetry.renderTriangles} tris`;
  const waterModeLabel =
    telemetry.waterShaderMode === 'specular'
      ? 'Specular'
      : telemetry.waterShaderMode === 'flat'
        ? 'Flat'
        : 'Waves';
  const weatherModeLabel =
    telemetry.weatherMode === 'storm'
      ? 'Storm'
      : telemetry.weatherMode === 'rain'
        ? 'Rain'
        : 'Clear';
  const highlightsModeLabel =
    telemetry.highlightsMode === 'on'
      ? 'On'
      : telemetry.highlightsMode === 'off'
        ? 'Off'
        : 'Auto';
  const highlightsStatusText =
    telemetry.highlightsMode === 'auto'
      ? telemetry.highlightsEnabled
        ? 'Auto (On)'
        : 'Auto (Off)'
      : telemetry.highlightsMode === 'on'
        ? 'On'
        : 'Off';

  return (
    <>
      {/* Top-Left Clean Unboxed Location Readout */}
      <div className="pointer-events-none fixed top-4 left-4 sm:top-5 sm:left-6 z-10 max-w-[75vw] sm:max-w-md select-none">
        <div className="font-display text-base sm:text-lg font-semibold tracking-tight text-[#F3ECE0] drop-shadow truncate">
          {telemetry.nearestLandmark}
        </div>
        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 sm:gap-2 text-[11px] sm:text-xs text-[#C7BFB0] font-mono-tabular drop-shadow">
          <span>{telemetry.intersection}</span>
          <span aria-hidden="true">·</span>
          <span>{telemetry.bearingLabel}</span>
          <span aria-hidden="true">·</span>
          <span>Union {telemetry.unionStationDist}m</span>
        </div>
        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] sm:text-[11px] text-[#9A9284] font-mono-tabular drop-shadow">
          <span
            className={
              telemetry.fps < 30
                ? 'text-[#D96B52]'
                : telemetry.fps >= 60
                  ? 'text-[#A8C99A]'
                  : 'text-[#C89B54]'
            }
          >
            {telemetry.fps} FPS ({telemetry.frameTimeMs.toFixed(1)}ms)
          </span>
          <span aria-hidden="true">·</span>
          <span>{telemetry.renderCalls} calls</span>
          <span aria-hidden="true">·</span>
          <span>{triLabel}</span>
          <span aria-hidden="true">·</span>
          <span className={!telemetry.highlightsEnabled ? 'text-[#D96B52]' : undefined}>
            Highlights: {highlightsStatusText}
          </span>
        </div>
      </div>

      {/* Subtle Pointer Lock Hint when unlocked on desktop */}
      {!isTouchDevice && !telemetry.isPointerLocked && (
        <div className="fixed top-5 right-6 z-10">
          <button
            type="button"
            onClick={onLockPointer}
            className="inline-flex items-center gap-2 border border-white/15 bg-[#0B0D12]/88 px-3.5 py-2 text-xs font-medium text-[#E6E0D4] hover:border-[#C89B54]/60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <MousePointerClick className="w-3.5 h-3.5 text-[#C89B54]" />
            <span>Lock Mouse Look</span>
          </button>
        </div>
      )}

      {/* Subtle Diegetic Brass Optical Ocular Aperture when Peering Through Observatory Telescope */}
      {telemetry.telescopeEyepieceActive && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-[5] select-none"
          style={{
            background:
              'radial-gradient(circle at 50% 50%, transparent 0%, transparent min(41vh, 41vw), rgba(14, 11, 8, 0.28) min(43.2vh, 43.2vw), rgba(5, 6, 9, 0.96) min(45.5vh, 45.5vw), rgba(3, 4, 6, 0.995) 100%)',
          }}
        >
          <div
            className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-[#C89B54]/45 shadow-[inset_0_0_24px_rgba(0,0,0,0.65)]"
            style={{
              width: 'min(87vh, 87vw)',
              height: 'min(87vh, 87vw)',
            }}
          />
        </div>
      )}

      {/* Center Artifact, Ladder & Ride Prompt */}
      {(() => {
        const rawRidePrompt = telemetry.ridePrompt ?? null;
        const rideActionable = isRidePromptActionable(rawRidePrompt);
        const displayRidePrompt =
          rawRidePrompt && touchControlsVisible
            ? formatRidePromptForTouch(rawRidePrompt)
            : rawRidePrompt;
        const showBottomLeftPrompt = Boolean(
          rawRidePrompt &&
            (telemetry.ridingVehicle ||
              telemetry.ridingSpruceGoose ||
              telemetry.ridingTelescope ||
              rawRidePrompt.includes('Spruce Goose'))
        );

        return (
          <>
            <div className="pointer-events-none fixed inset-0 z-10 flex items-center justify-center select-none">
              <div className="relative flex flex-col items-center">
                {hovered ? (
                  <div className="mt-4 border border-[#C89B54]/40 bg-[#0B0D12]/90 px-3.5 py-1.5 text-center max-w-[260px]">
                    <div className="text-xs font-medium text-[#F3ECE0] truncate">
                      {hovered.template.title}
                    </div>
                    <div className="mt-0.5 text-[11px] text-[#C89B54] font-mono-tabular">
                      {touchControlsVisible
                        ? 'Tap Relic or Examine'
                        : 'Press E or Click to Examine'}
                    </div>
                  </div>
                ) : ladderPrompt ? (
                  ladderPrompt.climbing ? (
                    <div className="mt-6 border border-[#C89B54]/55 bg-[#0B0D12]/92 px-4 py-2.5 text-center min-w-[230px] max-w-[300px] shadow-lg">
                      <div className="inline-flex items-center justify-center gap-2 text-xs font-medium text-[#F3ECE0]">
                        {ladderPrompt.action === 'ascend' ? (
                          <ArrowUp className="w-3.5 h-3.5 text-[#C89B54]" />
                        ) : (
                          <ArrowDown className="w-3.5 h-3.5 text-[#C89B54]" />
                        )}
                        <span>
                          {ladderPrompt.action === 'ascend' ? 'Ascending' : 'Descending'} {ladderPrompt.label}
                        </span>
                      </div>
                      <div className="mt-2 h-1 w-full bg-white/12 overflow-hidden">
                        <div
                          className="h-full bg-[#C89B54] transition-[width] duration-75"
                          style={{ width: `${Math.round(ladderPrompt.progress * 100)}%` }}
                        />
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onTriggerLadder();
                      }}
                      onMouseDown={(e) => e.stopPropagation()}
                      onTouchStart={(e) => e.stopPropagation()}
                      className="pointer-events-auto mt-6 inline-flex items-center gap-3 border border-[#C89B54]/60 bg-[#0B0D12]/92 px-4 py-2.5 text-left shadow-lg hover:border-[#C89B54] hover:bg-[#141822]/95 transition-colors cursor-pointer touch-manipulation"
                    >
                      <span className="flex h-8 w-8 items-center justify-center border border-[#C89B54]/50 bg-[#C89B54]/15 text-[#E8C078] shrink-0">
                        {ladderPrompt.action === 'ascend' ? (
                          <ArrowUp className="w-4 h-4" />
                        ) : (
                          <ArrowDown className="w-4 h-4" />
                        )}
                      </span>
                      <span className="flex flex-col">
                        <span className="text-xs font-semibold text-[#F3ECE0]">
                          {ladderPrompt.action === 'ascend' ? 'Climb Up Ladder' : 'Climb Down Ladder'} · {ladderPrompt.label}
                        </span>
                        <span className="mt-0.5 text-[11px] text-[#C89B54] font-mono-tabular">
                          {touchControlsVisible
                            ? ladderPrompt.action === 'ascend'
                              ? 'Tap to Ascend'
                              : 'Tap to Descend'
                            : ladderPrompt.action === 'ascend'
                              ? 'Press E or Click to Ascend'
                              : 'Press E or Click to Descend'}
                        </span>
                      </span>
                    </button>
                  )
                ) : displayRidePrompt && !showBottomLeftPrompt ? (
                  touchControlsVisible && rideActionable ? (
                    <button
                      type="button"
                      onTouchStart={(e) => e.stopPropagation()}
                      onMouseDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        onRidePromptAction();
                      }}
                      className="pointer-events-auto mt-4 min-h-[44px] border border-[#C89B54]/80 bg-[#0B0D12]/92 px-4 py-2 text-center max-w-[min(320px,84vw)] shadow-xl active:scale-[0.97] active:bg-[#C89B54]/20 transition-all cursor-pointer touch-manipulation"
                    >
                      <div className="text-xs font-medium text-[#F3E2BE] font-mono-tabular">
                        {displayRidePrompt}
                      </div>
                    </button>
                  ) : (
                    <div className="mt-4 border border-[#C89B54]/35 bg-[#0B0D12]/88 px-3.5 py-1.5 text-center max-w-[300px]">
                      <div className="text-[11px] text-[#E6D5B3] font-mono-tabular">
                        {displayRidePrompt}
                      </div>
                    </div>
                  )
                ) : null}
              </div>
            </div>

            {/* Bottom-Left Active Vehicle / Spruce Goose / Observatory Telescope Info Notification */}
            {displayRidePrompt && showBottomLeftPrompt && (
              <div
                className={`fixed left-4 sm:left-6 z-20 select-none transition-[bottom] duration-200 ${
                  touchControlsVisible && rideActionable
                    ? 'pointer-events-auto'
                    : 'pointer-events-none'
                } ${
                  touchControlsVisible
                    ? dockCollapsed
                      ? 'bottom-44'
                      : 'bottom-60 sm:bottom-56'
                    : dockCollapsed
                      ? 'bottom-4 sm:bottom-5'
                      : 'bottom-28 sm:bottom-24 min-[1720px]:bottom-5'
                }`}
              >
                {touchControlsVisible && rideActionable ? (
                  <button
                    type="button"
                    onTouchStart={(e) => e.stopPropagation()}
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      onRidePromptAction();
                    }}
                    className="min-h-[44px] border border-[#C89B54]/80 bg-[#0B0D12]/92 px-3.5 py-2 text-left shadow-xl max-w-[min(440px,88vw)] active:scale-[0.98] active:bg-[#C89B54]/20 transition-all cursor-pointer touch-manipulation"
                  >
                    <div className="text-[11px] sm:text-xs font-medium text-[#F3E2BE] font-mono-tabular">
                      {displayRidePrompt}
                    </div>
                  </button>
                ) : (
                  <div className="border border-[#C89B54]/40 bg-[#0B0D12]/90 px-3.5 py-2 shadow-lg max-w-[min(440px,88vw)]">
                    <div className="text-[11px] sm:text-xs text-[#E6D5B3] font-mono-tabular">
                      {displayRidePrompt}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Right-Thumb Touch Eyepiece & Zoom Controls while Riding Observatory Telescope */}
            {touchControlsVisible && telemetry.ridingTelescope && (
              <div
                className={`fixed right-4 sm:right-6 z-20 flex flex-col items-end gap-2 select-none transition-[bottom] duration-200 ${
                  dockCollapsed ? 'bottom-12' : 'bottom-28 sm:bottom-24'
                }`}
                style={{ touchAction: 'none' }}
                onTouchStart={(e) => e.stopPropagation()}
                onMouseDown={(e) => e.stopPropagation()}
              >
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleTelescopeEyepiece();
                  }}
                  className={`min-h-[48px] min-w-[116px] inline-flex items-center justify-center gap-1.5 border px-4 py-2 text-xs font-semibold shadow-xl active:scale-[0.97] transition-all cursor-pointer touch-manipulation ${
                    telemetry.telescopeEyepieceActive
                      ? 'border-[#C89B54] bg-[#C89B54] text-[#0B0D12]'
                      : 'border-[#C89B54]/75 bg-[#0B0D12]/92 text-[#F3ECE0]'
                  }`}
                >
                  <Eye className="w-4 h-4" />
                  <span>{telemetry.telescopeEyepieceActive ? 'Seat View' : 'Eyepiece'}</span>
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    aria-label="Zoom out telescope"
                    onClick={(e) => {
                      e.stopPropagation();
                      onAdjustTelescopeZoom(-1);
                    }}
                    className="min-h-[44px] min-w-[54px] inline-flex items-center justify-center border border-[#C89B54]/60 bg-[#0B0D12]/92 px-3 py-2 text-[#F3ECE0] shadow-lg active:scale-[0.96] active:bg-[#C89B54]/20 transition-all cursor-pointer touch-manipulation"
                  >
                    <ZoomOut className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    aria-label="Zoom in telescope"
                    onClick={(e) => {
                      e.stopPropagation();
                      onAdjustTelescopeZoom(1);
                    }}
                    className="min-h-[44px] min-w-[54px] inline-flex items-center justify-center border border-[#C89B54]/60 bg-[#0B0D12]/92 px-3 py-2 text-[#F3ECE0] shadow-lg active:scale-[0.96] active:bg-[#C89B54]/20 transition-all cursor-pointer touch-manipulation"
                  >
                    <ZoomIn className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}
          </>
        );
      })()}

      {/* Wireframe Noclip Height Controls (Up / Down) */}
      {telemetry.wireframeMode && (
        <div
          className="fixed right-4 sm:right-6 top-1/2 -translate-y-1/2 z-20 flex flex-col gap-2 select-none"
          style={{ touchAction: 'none' }}
          onTouchStart={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            aria-label="Move up"
            title="Ascend (Hold or Space)"
            onPointerDown={(e) => {
              e.stopPropagation();
              handleVerticalPress(1);
            }}
            onPointerUp={(e) => {
              e.stopPropagation();
              handleVerticalRelease();
            }}
            onPointerLeave={handleVerticalRelease}
            onPointerCancel={handleVerticalRelease}
            className={`min-w-[64px] min-h-[52px] inline-flex flex-col items-center justify-center gap-0.5 border px-3 py-2 text-xs font-medium transition-colors cursor-pointer touch-none ${
              activeVertDir === 1
                ? 'border-[#C89B54] bg-[#C89B54] text-[#0B0D12]'
                : 'border-[#C89B54]/45 bg-[#0B0D12]/88 text-[#F3ECE0] hover:border-[#C89B54]'
            }`}
          >
            <ArrowUp className="w-4 h-4" />
            <span>Up</span>
          </button>
          <button
            type="button"
            aria-label="Move down"
            title="Descend (Hold or C / Q)"
            onPointerDown={(e) => {
              e.stopPropagation();
              handleVerticalPress(-1);
            }}
            onPointerUp={(e) => {
              e.stopPropagation();
              handleVerticalRelease();
            }}
            onPointerLeave={handleVerticalRelease}
            onPointerCancel={handleVerticalRelease}
            className={`min-w-[64px] min-h-[52px] inline-flex flex-col items-center justify-center gap-0.5 border px-3 py-2 text-xs font-medium transition-colors cursor-pointer touch-none ${
              activeVertDir === -1
                ? 'border-[#C89B54] bg-[#C89B54] text-[#0B0D12]'
                : 'border-[#C89B54]/45 bg-[#0B0D12]/88 text-[#F3ECE0] hover:border-[#C89B54]'
            }`}
          >
            <ArrowDown className="w-4 h-4" />
            <span>Down</span>
          </button>
        </div>
      )}

      {/* Multi-Touch Virtual Joystick & Examine Button */}
      {touchControlsVisible && (
        <TouchControls
          dockCollapsed={dockCollapsed}
          hoveredArtifact={hovered}
          onMoveVector={onTouchMove}
          onInspect={onInspectHovered}
        />
      )}

      {/* Collapsible Bottom Control Dock (Zero Viewport Occlusion) */}
      <div
        className={`fixed bottom-2 sm:bottom-5 left-1/2 z-10 -translate-x-1/2 flex flex-col items-center transition-transform duration-200 ease-out ${
          dockCollapsed ? 'translate-y-[calc(100%-36px)]' : 'translate-y-0'
        }`}
        style={{ maxWidth: 'min(1080px, 95vw)' }}
      >
        <button
          type="button"
          onClick={onToggleDock}
          className="min-h-[36px] inline-flex items-center gap-1.5 border border-b-0 border-white/15 bg-[#0B0D12]/90 px-3.5 py-1 text-[11px] font-medium text-[#C7BFB0] hover:text-[#F3ECE0] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          {dockCollapsed ? (
            <>
              <ChevronUp className="w-3.5 h-3.5" />
              <span>Controls</span>
            </>
          ) : (
            <>
              <ChevronDown className="w-3.5 h-3.5" />
              <span>Hide Controls</span>
            </>
          )}
        </button>

        <div className="flex flex-wrap items-center justify-center gap-1.5 sm:gap-2 border border-white/15 bg-[#0B0D12]/94 px-2.5 sm:px-3.5 py-2 shadow-2xl">
          {/* Flashlight Toggle */}
          <button
            type="button"
            onClick={onToggleFlashlight}
            className={`min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              telemetry.flashlightOn
                ? 'bg-[#C89B54] text-[#0B0D12]'
                : 'bg-[#171B24] text-[#C7BFB0] hover:text-[#F3ECE0]'
            }`}
          >
            <Flashlight className="w-3.5 h-3.5" />
            <span>{isTouchDevice ? 'Lamp' : 'Lamp (F)'}</span>
          </button>

          {/* Highlights (Specular & Fancy Shaders) Tri-State Cycler */}
          <button
            type="button"
            onClick={onToggleHighlights}
            title="Cycle highlights (specular & fancy shaders): Off → On → Auto (<30 / >60 FPS) (V)"
            className={`min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              telemetry.highlightsMode === 'off'
                ? 'bg-[#171B24] text-[#C7BFB0] hover:text-[#F3ECE0]'
                : telemetry.highlightsMode === 'on'
                  ? 'bg-[#262C3B] text-[#F3ECE0] border border-[#C89B54]/60'
                  : telemetry.highlightsEnabled
                    ? 'bg-[#262C3B] text-[#F3ECE0] border border-[#C89B54]/45'
                    : 'bg-[#1B1E28] text-[#C7BFB0] border border-[#D96B52]/45'
            }`}
          >
            <Sparkles
              className={`w-3.5 h-3.5 ${
                telemetry.highlightsMode === 'off'
                  ? 'text-[#9A9284]'
                  : telemetry.highlightsEnabled
                    ? 'text-[#C89B54]'
                    : 'text-[#D96B52]'
              }`}
            />
            <span>
              {isTouchDevice
                ? `Highlights: ${highlightsModeLabel}`
                : `Highlights: ${highlightsModeLabel} (V)`}
            </span>
          </button>

          {/* Fidelity Segmented Control (Auto / Low / High) */}
          <div
            role="group"
            aria-label="Fidelity"
            title={
              telemetry.fidelityMode === 'auto'
                ? `Fidelity: Auto (currently ${
                    telemetry.fidelityLevel === 'low'
                      ? 'Low · 50% resolution'
                      : 'High · default resolution'
                  })`
                : telemetry.fidelityMode === 'low'
                  ? 'Fidelity: Low (50% screen resolution)'
                  : 'Fidelity: High (default rendering settings)'
            }
            className="min-h-[40px] flex items-center gap-1 bg-[#141821] px-1.5 py-0.5 border border-white/10 shrink-0"
          >
            <span className="inline-flex items-center gap-1.5 pl-1.5 pr-1 text-xs font-medium text-[#C7BFB0] whitespace-nowrap select-none">
              <Monitor
                className={`w-3.5 h-3.5 ${
                  telemetry.fidelityLevel === 'low'
                    ? telemetry.fidelityMode === 'auto'
                      ? 'text-[#D96B52]'
                      : 'text-[#9A9284]'
                    : 'text-[#C89B54]'
                }`}
              />
              <span>Fidelity</span>
            </span>
            {(['auto', 'low', 'high'] as FidelityMode[]).map((mode) => {
              const active = telemetry.fidelityMode === mode;
              const autoLow = active && mode === 'auto' && telemetry.fidelityLevel === 'low';
              return (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={active}
                  onClick={(e) => {
                    onChangeFidelity(mode);
                    e.currentTarget.blur();
                  }}
                  className={`min-h-[34px] px-2.5 py-1 text-xs font-medium capitalize transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? autoLow
                        ? 'bg-[#262C3B] text-[#F3ECE0] border border-[#D96B52]/55'
                        : 'bg-[#262C3B] text-[#F3ECE0] border border-[#C89B54]/55'
                      : 'text-[#9A9284] hover:text-[#E6E0D4] border border-transparent'
                  }`}
                >
                  {mode}
                </button>
              );
            })}
          </div>

          {/* Water Shader Mode Cycler */}
          <button
            type="button"
            onClick={onToggleWaterEffects}
            title="Cycle water shader: Waves (diffuse) → Specular (moonlit) → Flat (O)"
            className={`min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              telemetry.waterShaderMode === 'flat'
                ? 'bg-[#171B24] text-[#C7BFB0] hover:text-[#F3ECE0]'
                : 'bg-[#262C3B] text-[#F3ECE0] border border-[#C89B54]/45'
            }`}
          >
            <Waves
              className={`w-3.5 h-3.5 ${
                telemetry.waterShaderMode === 'flat' ? 'text-[#9A9284]' : 'text-[#C89B54]'
              }`}
            />
            <span>
              {isTouchDevice ? `Water: ${waterModeLabel}` : `Water: ${waterModeLabel} (O)`}
            </span>
          </button>

          {/* Weather Mode Cycler (Clear → Rain → Storm) */}
          <button
            type="button"
            onClick={(e) => {
              onCycleWeather();
              e.currentTarget.blur();
            }}
            title="Cycle weather: Clear → Rain (overcast) → Storm (P)"
            className={`min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              telemetry.weatherMode === 'clear'
                ? 'bg-[#171B24] text-[#C7BFB0] hover:text-[#F3ECE0]'
                : telemetry.weatherMode === 'storm'
                  ? 'bg-[#262C3B] text-[#F3ECE0] border border-[#8AB4E8]/70'
                  : 'bg-[#262C3B] text-[#F3ECE0] border border-[#C89B54]/55'
            }`}
          >
            {telemetry.weatherMode === 'storm' ? (
              <CloudLightning className="w-3.5 h-3.5 text-[#8AB4E8]" />
            ) : telemetry.weatherMode === 'rain' ? (
              <CloudRain className="w-3.5 h-3.5 text-[#8AB4E8]" />
            ) : isDaytimePreset(preset) ? (
              <Sun className="w-3.5 h-3.5 text-[#E8B86B]" />
            ) : (
              <Moon className="w-3.5 h-3.5 text-[#9A9284]" />
            )}
            <span>
              {isTouchDevice ? `Weather: ${weatherModeLabel}` : `Weather: ${weatherModeLabel} (P)`}
            </span>
          </button>

          {/* Wireframe Noclip Mode Toggle */}
          <button
            type="button"
            onClick={(e) => {
              onToggleWireframe();
              e.currentTarget.blur();
            }}
            title="Toggle wireframe noclip mode (free flight with Up/Down height controls)"
            className={`min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              telemetry.wireframeMode
                ? 'bg-[#C89B54] text-[#0B0D12]'
                : 'bg-[#171B24] text-[#C7BFB0] hover:text-[#F3ECE0]'
            }`}
          >
            <Grid3x3 className="w-3.5 h-3.5" />
            <span>Wireframe: {telemetry.wireframeMode ? 'On' : 'Off'}</span>
          </button>

          {/* Disable Silver Zephyr (West Line Trains) Toggle */}
          <button
            type="button"
            onClick={(e) => {
              onToggleZephyr();
              e.currentTarget.blur();
            }}
            title="Toggle rendering of all West Line Silver Zephyr trains"
            className={`min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              telemetry.zephyrDisabled
                ? 'bg-[#C89B54] text-[#0B0D12]'
                : 'bg-[#171B24] text-[#C7BFB0] hover:text-[#F3ECE0]'
            }`}
          >
            <TrainFront className="w-3.5 h-3.5" />
            <span>{telemetry.zephyrDisabled ? 'Enable Zephyr' : 'Disable Zephyr'}</span>
          </button>

          {/* Audio Toggle */}
          <button
            type="button"
            onClick={onToggleMute}
            className="min-h-[40px] inline-flex items-center gap-1.5 bg-[#171B24] px-3 py-1.5 text-xs font-medium text-[#C7BFB0] hover:text-[#F3ECE0] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {muted ? (
              <VolumeX className="w-3.5 h-3.5 text-[#B84A39]" />
            ) : (
              <Volume2 className="w-3.5 h-3.5 text-[#C89B54]" />
            )}
            <span>{muted ? 'Muted' : 'Audio'}</span>
          </button>

          {/* Touch Pad Toggle */}
          <button
            type="button"
            onClick={onToggleTouchControls}
            className={`min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              touchControlsVisible
                ? 'bg-[#262C3B] text-[#F3ECE0] border border-[#C89B54]/40'
                : 'bg-[#171B24] text-[#C7BFB0] hover:text-[#F3ECE0]'
            }`}
          >
            <Gamepad2 className="w-3.5 h-3.5 text-[#C89B54]" />
            <span>Touch Pad</span>
          </button>

          <div className="hidden md:block h-5 w-px bg-white/10" aria-hidden="true" />

          {/* Atmosphere Segmented Switch */}
          <div className="flex items-center gap-1 bg-[#141821] p-0.5">
            {(['dusk', 'midnight', 'dawn'] as AtmospherePreset[]).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => onChangePreset(p)}
                className={`min-h-[36px] px-2.5 py-1 text-xs font-medium capitalize transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  preset === p
                    ? 'bg-[#262C3B] text-[#F3ECE0]'
                    : 'text-[#9A9284] hover:text-[#E6E0D4]'
                }`}
              >
                {p}
              </button>
            ))}
          </div>

          <div className="hidden md:block h-5 w-px bg-white/10" aria-hidden="true" />

          {/* Archive Journal */}
          <button
            type="button"
            onClick={onOpenArchive}
            className="min-h-[40px] inline-flex items-center gap-1.5 bg-[#171B24] px-3 py-1.5 text-xs font-medium text-[#E6E0D4] hover:bg-[#222836] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <BookOpen className="w-3.5 h-3.5 text-[#C89B54]" />
            <span>Archive</span>
            <span className="font-mono-tabular text-[#C89B54]">
              ({telemetry.discoveredCount})
            </span>
          </button>

          {/* Union Station */}
          <button
            type="button"
            onClick={onTeleportUnionStation}
            title="Jump to Union Station Grand Clock Gallery"
            className="min-h-[40px] inline-flex items-center gap-1.5 bg-[#171B24] px-3 py-1.5 text-xs font-medium text-[#C7BFB0] hover:text-[#F3ECE0] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Landmark className="w-3.5 h-3.5 text-[#C89B54]" />
            <span>Union Station</span>
          </button>

          {/* Nearest Hotel */}
          <button
            type="button"
            onClick={onTeleportHotel}
            className="min-h-[40px] inline-flex items-center gap-1.5 bg-[#171B24] px-3 py-1.5 text-xs font-medium text-[#C7BFB0] hover:text-[#F3ECE0] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Building2 className="w-3.5 h-3.5" />
            <span>Hotel</span>
          </button>

          {/* Ride Nearest Car / Truck (or Exit Vehicle) */}
          <button
            type="button"
            onClick={onToggleVehicleRide}
            aria-pressed={!!telemetry.ridingVehicle}
            title={
              telemetry.ridingVehicle
                ? 'Exit the vehicle (E)'
                : 'Hop into the nearest car or truck'
            }
            className={`min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              telemetry.ridingVehicle
                ? 'bg-[#C89B54] text-[#0B0D12]'
                : 'bg-[#171B24] text-[#C7BFB0] hover:text-[#F3ECE0]'
            }`}
          >
            <Car
              className={`w-3.5 h-3.5 ${
                telemetry.ridingVehicle ? 'text-[#0B0D12]' : 'text-[#C89B54]'
              }`}
            />
            <span>
              {telemetry.ridingVehicle
                ? isTouchDevice
                  ? 'Exit Vehicle'
                  : 'Exit Vehicle (E)'
                : 'Ride Car'}
            </span>
          </button>

          {/* Board / Disembark Low Airship */}
          <button
            type="button"
            onClick={onToggleAirship}
            aria-pressed={telemetry.ridingAirship}
            title="Board or disembark the low flagship airship (B)"
            className={`min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              telemetry.ridingAirship
                ? 'bg-[#C89B54] text-[#0B0D12]'
                : 'bg-[#171B24] text-[#C7BFB0] hover:text-[#F3ECE0]'
            }`}
          >
            <Navigation
              className={`w-3.5 h-3.5 ${
                telemetry.ridingAirship ? 'text-[#0B0D12]' : 'text-[#C89B54]'
              }`}
            />
            <span>
              {telemetry.ridingAirship
                ? isTouchDevice
                  ? 'Disembark'
                  : 'Disembark (B)'
                : isTouchDevice
                  ? 'Airship'
                  : 'Airship (B)'}
            </span>
          </button>

          {/* Nearest Subway */}
          <button
            type="button"
            onClick={onTeleportSubway}
            className="min-h-[40px] inline-flex items-center gap-1.5 bg-[#171B24] px-3 py-1.5 text-xs font-medium text-[#C7BFB0] hover:text-[#F3ECE0] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <TrainFront className="w-3.5 h-3.5 text-[#58A67D]" />
            <span>Subway</span>
          </button>

          {/* RMS Titanic Ship */}
          <button
            type="button"
            onClick={onTeleportShip}
            title="Jump to Pier 54 & RMS Titanic boarding gangway"
            className="min-h-[40px] inline-flex items-center gap-1.5 bg-[#171B24] px-3 py-1.5 text-xs font-medium text-[#C7BFB0] hover:text-[#F3ECE0] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Ship className="w-3.5 h-3.5 text-[#C89B54]" />
            <span>Ship</span>
          </button>

          {/* New Seed */}
          <button
            type="button"
            onClick={onNewSeed}
            className="min-h-[40px] inline-flex items-center gap-1.5 bg-[#171B24] px-3 py-1.5 text-xs font-medium text-[#C7BFB0] hover:text-[#F3ECE0] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>New City</span>
          </button>

          {/* Share Location Link */}
          <button
            type="button"
            onClick={handleShareClick}
            title="Save your location, view angle, weather, world time, and city seed to the URL and copy the link"
            className="min-h-[40px] inline-flex items-center gap-1.5 bg-[#171B24] px-3 py-1.5 text-xs font-medium text-[#C7BFB0] hover:text-[#F3ECE0] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {shareState === 'copied' ? (
              <Check className="w-3.5 h-3.5 text-[#58A67D]" />
            ) : (
              <Link2 className="w-3.5 h-3.5 text-[#C89B54]" />
            )}
            <span aria-live="polite">
              {shareState === 'copied'
                ? 'Link Copied'
                : shareState === 'failed'
                  ? 'Link in URL'
                  : 'Copy Link'}
            </span>
          </button>

          {/* Bottom-Right QR Code Toggle */}
          <button
            type="button"
            onClick={(e) => {
              onToggleQr();
              e.currentTarget.blur();
            }}
            aria-pressed={qrVisible}
            title="Show or hide a bottom-right QR code for the current URL (updated on autosave)"
            className={`min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              qrVisible
                ? 'bg-[#C89B54] text-[#0B0D12]'
                : 'bg-[#171B24] text-[#C7BFB0] hover:text-[#F3ECE0]'
            }`}
          >
            <QrCode
              className={`w-3.5 h-3.5 ${qrVisible ? 'text-[#0B0D12]' : 'text-[#C89B54]'}`}
            />
            <span>QR Code</span>
          </button>
        </div>
      </div>

      {/* Bottom-Right QR Code for Current URL (Updated on Autosave) */}
      {qrVisible && qrSvg && (
        <div
          aria-label="QR code for current location URL"
          className={`pointer-events-none fixed right-4 sm:right-6 z-20 select-none transition-[bottom] duration-200 ${
            touchControlsVisible
              ? telemetry.ridingTelescope
                ? dockCollapsed
                  ? 'bottom-44'
                  : 'bottom-60 sm:bottom-56'
                : hovered
                  ? dockCollapsed
                    ? 'bottom-28'
                    : 'bottom-44 sm:bottom-40'
                  : dockCollapsed
                    ? 'bottom-12'
                    : 'bottom-28 sm:bottom-24'
              : dockCollapsed
                ? 'bottom-4 sm:bottom-5'
                : 'bottom-28 sm:bottom-24 min-[1720px]:bottom-5'
          }`}
        >
          <div className="border border-[#C89B54]/45 bg-[#0B0D12]/92 p-2 shadow-2xl">
            <div className="bg-white p-1">
              <svg
                viewBox={`0 0 ${qrSvg.viewBoxSize} ${qrSvg.viewBoxSize}`}
                className="block w-28 h-28 sm:w-32 sm:h-32"
                shapeRendering="crispEdges"
                role="img"
                aria-label="QR code linking to current city location, view angle, weather, and world time"
              >
                <rect width={qrSvg.viewBoxSize} height={qrSvg.viewBoxSize} fill="#FFFFFF" />
                <path d={qrSvg.path} fill="#0B0D12" />
              </svg>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
