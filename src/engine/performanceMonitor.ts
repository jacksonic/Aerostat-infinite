import { HighlightsMode } from '../types/world';

export interface PerformanceMonitorOptions {
  /** FPS threshold below which highlights are disabled in 'auto' mode (default: 30) */
  disableBelowFps?: number;
  /** FPS threshold above which highlights are re-enabled in 'auto' mode (default: 60) */
  enableAboveFps?: number;
  /** Sustained duration below disable threshold before toggling off (seconds, default: 1.0) */
  lowFpsHoldSeconds?: number;
  /** Sustained duration above enable threshold before toggling back on (seconds, default: 1.5) */
  highFpsHoldSeconds?: number;
  /** Grace period after startup or mode switch before automatic adjustments run (seconds) */
  warmupSeconds?: number;
}

export interface PerformanceSampleResult {
  fps: number;
  frameTimeMs: number;
  highlightsMode: HighlightsMode;
  highlightsEnabled: boolean;
  highlightsChanged: boolean;
}

const HIGHLIGHTS_CYCLE_ORDER: readonly HighlightsMode[] = ['off', 'on', 'auto'];

/**
 * Monitors real-time frame rate and manages tri-state highlights ('off' | 'on' | 'auto').
 * In 'auto' mode, disables highlights when smoothed FPS stays below 30 and re-enables them when FPS stays above 60.
 */
export class PerformanceMonitor {
  private readonly disableBelowFps: number;
  private readonly enableAboveFps: number;
  private readonly lowFpsHoldSeconds: number;
  private readonly highFpsHoldSeconds: number;
  private readonly warmupSeconds: number;

  private smoothedFps = 60;
  private smoothedFrameTimeMs = 1000 / 60;
  private highlightsMode: HighlightsMode = 'auto';
  private highlightsEnabled = true;

  private warmupRemaining: number;
  private lowFpsTimer = 0;
  private highFpsTimer = 0;

  constructor(options: PerformanceMonitorOptions = {}) {
    this.disableBelowFps = options.disableBelowFps ?? 30;
    this.enableAboveFps = options.enableAboveFps ?? 60;
    this.lowFpsHoldSeconds = options.lowFpsHoldSeconds ?? 1.0;
    this.highFpsHoldSeconds = options.highFpsHoldSeconds ?? 1.5;
    this.warmupSeconds = options.warmupSeconds ?? 1.5;
    this.warmupRemaining = this.warmupSeconds;
  }

  public sample(rawDelta: number): PerformanceSampleResult {
    let highlightsChanged = false;

    // Ignore bogus / background-tab deltas so resuming a paused tab doesn't pollute FPS
    if (rawDelta > 0.0005 && rawDelta < 0.5) {
      const instFps = 1 / rawDelta;
      const alpha = 0.12;
      this.smoothedFps = this.smoothedFps * (1 - alpha) + instFps * alpha;
      this.smoothedFrameTimeMs =
        this.smoothedFrameTimeMs * (1 - alpha) + rawDelta * 1000 * alpha;

      if (this.highlightsMode === 'auto') {
        if (this.warmupRemaining > 0) {
          this.warmupRemaining = Math.max(0, this.warmupRemaining - rawDelta);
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
    }

    return {
      fps: this.smoothedFps,
      frameTimeMs: this.smoothedFrameTimeMs,
      highlightsMode: this.highlightsMode,
      highlightsEnabled: this.highlightsEnabled,
      highlightsChanged,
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

  public resetWarmup(): void {
    this.warmupRemaining = this.warmupSeconds;
    this.lowFpsTimer = 0;
    this.highFpsTimer = 0;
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
}
