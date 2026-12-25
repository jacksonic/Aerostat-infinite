import { FidelityLevel, FidelityMode, HighlightsMode } from '../types/world';

export interface PerformanceMonitorOptions {
  /** FPS threshold below which highlights are disabled in 'auto' mode (default: 30) */
  disableBelowFps?: number;
  /** FPS threshold above which highlights are re-enabled in 'auto' mode (default: 60) */
  enableAboveFps?: number;
  /** Sustained duration below disable threshold before toggling off (seconds, default: 1.0) */
  lowFpsHoldSeconds?: number;
  /** Sustained duration above enable threshold before toggling back on (seconds, default: 1.5) */
  highFpsHoldSeconds?: number;
  /** FPS threshold below which fidelity drops to 'low' in 'auto' mode (default: 30) */
  fidelityLowerFps?: number;
  /** FPS threshold above which fidelity recovers to 'high' in 'auto' mode (default: 55) */
  fidelityRaiseAboveFps?: number;
  /** Sustained duration below fidelityLowerFps before dropping to 'low' (seconds, default: 1.5) */
  fidelityLowHoldSeconds?: number;
  /** Base sustained duration above fidelityRaiseAboveFps before recovering to 'high' (seconds, default: 3.0) */
  fidelityHighHoldSeconds?: number;
  /** Grace period after startup or mode switch before automatic adjustments run (seconds) */
  warmupSeconds?: number;
  /** Minimum adaptive fountain particle density multiplier (default: 0.10) */
  particleMinScale?: number;
  /** Maximum adaptive fountain particle density multiplier (default: 1.0) */
  particleMaxScale?: number;
  /** FPS below which fountain particle density gradually steps down (default: 30) */
  particleLowerFps?: number;
  /** FPS above which fountain particle density gradually recovers (default: 54) */
  particleRaiseAboveFps?: number;
}

export interface PerformanceSampleResult {
  fps: number;
  frameTimeMs: number;
  highlightsMode: HighlightsMode;
  highlightsEnabled: boolean;
  highlightsChanged: boolean;
  fidelityMode: FidelityMode;
  fidelityLevel: FidelityLevel;
  fidelityChanged: boolean;
  fountainParticleScale: number;
  fountainParticleScaleChanged: boolean;
}

const HIGHLIGHTS_CYCLE_ORDER: readonly HighlightsMode[] = ['off', 'on', 'auto'];
const FIDELITY_CYCLE_ORDER: readonly FidelityMode[] = ['auto', 'low', 'high'];

const clampNum = (v: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, v));

/**
 * Monitors real-time frame rate, manages tri-state highlights ('off' | 'on' | 'auto')
 * and fidelity ('auto' | 'low' | 'high'), and dynamically scales fountain particle
 * density within [minScale, maxScale] to sustain 30-60 FPS.
 */
export class PerformanceMonitor {
  private readonly disableBelowFps: number;
  private readonly enableAboveFps: number;
  private readonly lowFpsHoldSeconds: number;
  private readonly highFpsHoldSeconds: number;
  private readonly fidelityLowerFps: number;
  private readonly fidelityRaiseAboveFps: number;
  private readonly fidelityLowHoldSeconds: number;
  private readonly fidelityHighHoldSeconds: number;
  private readonly warmupSeconds: number;
  private readonly particleMinScale: number;
  private readonly particleMaxScale: number;
  private readonly particleLowerFps: number;
  private readonly particleRaiseAboveFps: number;

  private smoothedFps = 60;
  private smoothedFrameTimeMs = 1000 / 60;
  private highlightsMode: HighlightsMode = 'on';
  private highlightsEnabled = true;
  private fidelityMode: FidelityMode = 'auto';
  private fidelityLevel: FidelityLevel = 'high';
  private fountainParticleScale = 1.0;
  private lastEmittedParticleScale = 1.0;

  private warmupRemaining: number;
  private lowFpsTimer = 0;
  private highFpsTimer = 0;
  private fidelityLowFpsTimer = 0;
  private fidelityHighFpsTimer = 0;
  private fidelityRecentlyRaised = false;
  private fidelityTimeSinceRaise = 0;
  private fidelityBounceCount = 0;

  constructor(options: PerformanceMonitorOptions = {}) {
    this.disableBelowFps = options.disableBelowFps ?? 30;
    this.enableAboveFps = options.enableAboveFps ?? 60;
    this.lowFpsHoldSeconds = options.lowFpsHoldSeconds ?? 1.0;
    this.highFpsHoldSeconds = options.highFpsHoldSeconds ?? 1.5;
    this.fidelityLowerFps = options.fidelityLowerFps ?? 30;
    this.fidelityRaiseAboveFps = Math.max(
      this.fidelityLowerFps + 10,
      options.fidelityRaiseAboveFps ?? 55
    );
    this.fidelityLowHoldSeconds = options.fidelityLowHoldSeconds ?? 1.5;
    this.fidelityHighHoldSeconds = options.fidelityHighHoldSeconds ?? 3.0;
    this.warmupSeconds = options.warmupSeconds ?? 1.5;
    this.particleMinScale = clampNum(options.particleMinScale ?? 0.1, 0.05, 1.0);
    this.particleMaxScale = clampNum(
      options.particleMaxScale ?? 1.0,
      this.particleMinScale,
      1.0
    );
    this.particleLowerFps = options.particleLowerFps ?? 30;
    this.particleRaiseAboveFps = Math.max(
      this.particleLowerFps + 4,
      options.particleRaiseAboveFps ?? 54
    );
    this.fountainParticleScale = this.particleMaxScale;
    this.lastEmittedParticleScale = this.fountainParticleScale;
    this.warmupRemaining = this.warmupSeconds;
  }

  public sample(rawDelta: number): PerformanceSampleResult {
    let highlightsChanged = false;
    let fidelityChanged = false;
    let fountainParticleScaleChanged = false;

    // Ignore bogus / background-tab deltas so resuming a paused tab doesn't pollute FPS
    if (rawDelta > 0.0005 && rawDelta < 0.5) {
      const instFps = 1 / rawDelta;
      const alpha = 0.12;
      this.smoothedFps = this.smoothedFps * (1 - alpha) + instFps * alpha;
      this.smoothedFrameTimeMs =
        this.smoothedFrameTimeMs * (1 - alpha) + rawDelta * 1000 * alpha;

      const inWarmup = this.warmupRemaining > 0;
      if (inWarmup) {
        this.warmupRemaining = Math.max(0, this.warmupRemaining - rawDelta);
      }

      if (this.highlightsMode === 'auto') {
        if (inWarmup) {
          this.lowFpsTimer = 0;
          this.highFpsTimer = 0;
        } else if (this.highlightsEnabled) {
          this.highFpsTimer = 0;
          if (this.smoothedFps < this.disableBelowFps) {
            this.lowFpsTimer += rawDelta;
            if (this.lowFpsTimer >= this.lowFpsHoldSeconds) {
              this.highlightsEnabled = false;
              this.lowFpsTimer = 0;
              this.warmupRemaining = 1.0;
              highlightsChanged = true;
            }
          } else {
            this.lowFpsTimer = 0;
          }
        } else {
          this.lowFpsTimer = 0;
          if (this.smoothedFps > this.enableAboveFps) {
            this.highFpsTimer += rawDelta;
            if (this.highFpsTimer >= this.highFpsHoldSeconds) {
              this.highlightsEnabled = true;
              this.highFpsTimer = 0;
              this.warmupRemaining = Math.max(this.warmupSeconds, 2.0);
              highlightsChanged = true;
            }
          } else {
            this.highFpsTimer = 0;
          }
        }
      } else {
        this.lowFpsTimer = 0;
        this.highFpsTimer = 0;
      }

      if (this.fidelityMode === 'auto') {
        if (this.fidelityRecentlyRaised && this.fidelityLevel === 'high') {
          this.fidelityTimeSinceRaise += rawDelta;
          if (this.fidelityTimeSinceRaise >= 12.0) {
            this.fidelityRecentlyRaised = false;
            this.fidelityBounceCount = 0;
          }
        }

        if (inWarmup) {
          this.fidelityLowFpsTimer = 0;
          this.fidelityHighFpsTimer = 0;
        } else if (this.fidelityLevel === 'high') {
          this.fidelityHighFpsTimer = 0;
          if (this.smoothedFps < this.fidelityLowerFps) {
            this.fidelityLowFpsTimer += rawDelta;
            if (this.fidelityLowFpsTimer >= this.fidelityLowHoldSeconds) {
              this.fidelityLevel = 'low';
              this.fidelityLowFpsTimer = 0;
              if (this.fidelityRecentlyRaised) {
                this.fidelityBounceCount = Math.min(this.fidelityBounceCount + 1, 4);
                this.fidelityRecentlyRaised = false;
              }
              this.warmupRemaining = Math.max(this.warmupRemaining, 1.5);
              fidelityChanged = true;
            }
          } else {
            this.fidelityLowFpsTimer = 0;
          }
        } else {
          this.fidelityLowFpsTimer = 0;
          const requiredHighHold =
            this.fidelityHighHoldSeconds * Math.pow(2, this.fidelityBounceCount);
          if (this.smoothedFps >= this.fidelityRaiseAboveFps) {
            this.fidelityHighFpsTimer += rawDelta;
            if (this.fidelityHighFpsTimer >= requiredHighHold) {
              this.fidelityLevel = 'high';
              this.fidelityHighFpsTimer = 0;
              this.fidelityRecentlyRaised = true;
              this.fidelityTimeSinceRaise = 0;
              this.warmupRemaining = Math.max(this.warmupSeconds, 2.0);
              fidelityChanged = true;
            }
          } else {
            this.fidelityHighFpsTimer = 0;
          }
        }
      } else {
        this.fidelityLowFpsTimer = 0;
        this.fidelityHighFpsTimer = 0;
      }

      if (!inWarmup) {
        if (this.smoothedFps < this.particleLowerFps) {
          const deficit = clampNum((this.particleLowerFps - this.smoothedFps) / 15, 0.15, 1.5);
          this.fountainParticleScale = Math.max(
            this.particleMinScale,
            this.fountainParticleScale - rawDelta * 0.45 * deficit
          );
        } else if (this.smoothedFps > this.particleRaiseAboveFps) {
          const headroom = clampNum(
            (this.smoothedFps - this.particleRaiseAboveFps) / 8,
            0.2,
            1.2
          );
          this.fountainParticleScale = Math.min(
            this.particleMaxScale,
            this.fountainParticleScale + rawDelta * 0.22 * headroom
          );
        }

        const hitMin =
          this.fountainParticleScale <= this.particleMinScale + 1e-6 &&
          this.lastEmittedParticleScale > this.particleMinScale + 1e-6;
        const hitMax =
          this.fountainParticleScale >= this.particleMaxScale - 1e-6 &&
          this.lastEmittedParticleScale < this.particleMaxScale - 1e-6;
        if (
          hitMin ||
          hitMax ||
          Math.abs(this.fountainParticleScale - this.lastEmittedParticleScale) >= 0.01
        ) {
          this.lastEmittedParticleScale = this.fountainParticleScale;
          fountainParticleScaleChanged = true;
        }
      }
    }

    return {
      fps: this.smoothedFps,
      frameTimeMs: this.smoothedFrameTimeMs,
      highlightsMode: this.highlightsMode,
      highlightsEnabled: this.highlightsEnabled,
      highlightsChanged,
      fidelityMode: this.fidelityMode,
      fidelityLevel: this.fidelityLevel,
      fidelityChanged,
      fountainParticleScale: this.fountainParticleScale,
      fountainParticleScaleChanged,
    };
  }

  public setHighlightsMode(mode: HighlightsMode): {
    mode: HighlightsMode;
    highlightsEnabled: boolean;
    highlightsChanged: boolean;
  } {
    const prevEnabled = this.highlightsEnabled;
    this.highlightsMode = mode;
    this.lowFpsTimer = 0;
    this.highFpsTimer = 0;

    if (mode === 'off') {
      this.highlightsEnabled = false;
    } else if (mode === 'on') {
      this.highlightsEnabled = true;
    } else {
      this.highlightsEnabled = this.smoothedFps >= this.disableBelowFps;
    }

    if ((this.highlightsEnabled && !prevEnabled) || mode === 'auto') {
      // Give shader recompilation / mode switch a brief grace period so toggle spikes do not immediately re-trip < 30 FPS
      this.warmupRemaining = Math.max(this.warmupSeconds, 2.0);
    }

    return {
      mode: this.highlightsMode,
      highlightsEnabled: this.highlightsEnabled,
      highlightsChanged: this.highlightsEnabled !== prevEnabled,
    };
  }

  public cycleHighlightsMode(): {
    mode: HighlightsMode;
    highlightsEnabled: boolean;
    highlightsChanged: boolean;
  } {
    const idx = HIGHLIGHTS_CYCLE_ORDER.indexOf(this.highlightsMode);
    const nextMode = HIGHLIGHTS_CYCLE_ORDER[(idx + 1) % HIGHLIGHTS_CYCLE_ORDER.length];
    return this.setHighlightsMode(nextMode);
  }

  public setFidelityMode(mode: FidelityMode): {
    mode: FidelityMode;
    fidelityLevel: FidelityLevel;
    fidelityChanged: boolean;
  } {
    const prevLevel = this.fidelityLevel;
    this.fidelityMode = mode;
    this.fidelityLowFpsTimer = 0;
    this.fidelityHighFpsTimer = 0;
    this.fidelityRecentlyRaised = false;
    this.fidelityTimeSinceRaise = 0;
    this.fidelityBounceCount = 0;

    if (mode === 'low') {
      this.fidelityLevel = 'low';
    } else if (mode === 'high') {
      this.fidelityLevel = 'high';
    } else {
      this.fidelityLevel = this.smoothedFps < this.fidelityLowerFps ? 'low' : 'high';
    }

    if (this.fidelityLevel !== prevLevel || mode === 'auto') {
      // Give render-target reallocation / mode switch a brief grace period before auto-switching
      this.warmupRemaining = Math.max(this.warmupSeconds, 2.0);
    }

    return {
      mode: this.fidelityMode,
      fidelityLevel: this.fidelityLevel,
      fidelityChanged: this.fidelityLevel !== prevLevel,
    };
  }

  public cycleFidelityMode(): {
    mode: FidelityMode;
    fidelityLevel: FidelityLevel;
    fidelityChanged: boolean;
  } {
    const idx = FIDELITY_CYCLE_ORDER.indexOf(this.fidelityMode);
    const nextMode = FIDELITY_CYCLE_ORDER[(idx + 1) % FIDELITY_CYCLE_ORDER.length];
    return this.setFidelityMode(nextMode);
  }

  public resetWarmup(): void {
    this.warmupRemaining = this.warmupSeconds;
    this.lowFpsTimer = 0;
    this.highFpsTimer = 0;
    this.fidelityLowFpsTimer = 0;
    this.fidelityHighFpsTimer = 0;
    this.fidelityRecentlyRaised = false;
    this.fidelityTimeSinceRaise = 0;
    this.fidelityBounceCount = 0;
  }

  public getFps(): number {
    return this.smoothedFps;
  }

  public getFrameTimeMs(): number {
    return this.smoothedFrameTimeMs;
  }

  public getHighlightsMode(): HighlightsMode {
    return this.highlightsMode;
  }

  public isHighlightsEnabled(): boolean {
    return this.highlightsEnabled;
  }

  public getFidelityMode(): FidelityMode {
    return this.fidelityMode;
  }

  public getFidelityLevel(): FidelityLevel {
    return this.fidelityLevel;
  }

  public getFountainParticleScale(): number {
    return this.fountainParticleScale;
  }
}
