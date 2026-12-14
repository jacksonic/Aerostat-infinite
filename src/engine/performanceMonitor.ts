export interface PerformanceMonitorOptions {
  /** FPS threshold below which highlights (specular & fancy shaders) are disabled (default: 20) */
  disableBelowFps?: number;
  /** Sustained duration below disable threshold before toggling off (seconds, default: 1.0) */
  lowFpsHoldSeconds?: number;
  /** Grace period after startup or manual re-enable before automatic adjustments run (seconds) */
  warmupSeconds?: number;
}

export interface PerformanceSampleResult {
  fps: number;
  frameTimeMs: number;
  highlightsEnabled: boolean;
  highlightsChanged: boolean;
  autoDisabled: boolean;
}

/**
 * Monitors real-time frame rate and automatically disables highlights (specular and fancy shaders)
 * when FPS drops below 20 for 1 second. Once disabled, highlights remain off until the user manually re-enables them.
 */
export class PerformanceMonitor {
  private readonly disableBelowFps: number;
  private readonly lowFpsHoldSeconds: number;
  private readonly warmupSeconds: number;

  private smoothedFps = 60;
  private smoothedFrameTimeMs = 1000 / 60;
  private highlightsEnabled = true;
  private autoDisabled = false;

  private warmupRemaining: number;
  private lowFpsTimer = 0;

  constructor(options: PerformanceMonitorOptions = {}) {
    this.disableBelowFps = options.disableBelowFps ?? 20;
    this.lowFpsHoldSeconds = options.lowFpsHoldSeconds ?? 1.0;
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

      if (this.warmupRemaining > 0) {
        this.warmupRemaining = Math.max(0, this.warmupRemaining - rawDelta);
        this.lowFpsTimer = 0;
      } else if (this.highlightsEnabled) {
        if (this.smoothedFps < this.disableBelowFps) {
          this.lowFpsTimer += rawDelta;
          if (this.lowFpsTimer >= this.lowFpsHoldSeconds) {
            this.highlightsEnabled = false;
            this.autoDisabled = true;
            this.lowFpsTimer = 0;
            highlightsChanged = true;
          }
        } else {
          this.lowFpsTimer = 0;
        }
      }
    }

    return {
      fps: this.smoothedFps,
      frameTimeMs: this.smoothedFrameTimeMs,
      highlightsEnabled: this.highlightsEnabled,
      highlightsChanged,
      autoDisabled: this.autoDisabled,
    };
  }

  public setHighlightsEnabled(enabled: boolean): void {
    this.highlightsEnabled = enabled;
    this.autoDisabled = false;
    this.lowFpsTimer = 0;
    if (enabled) {
      // Give shader recompilation a brief grace period so the toggle spike does not immediately re-trip < 20 FPS
      this.warmupRemaining = Math.max(this.warmupSeconds, 2.0);
    }
  }

  public resetWarmup(): void {
    this.warmupRemaining = this.warmupSeconds;
    this.lowFpsTimer = 0;
  }

  public getFps(): number {
    return this.smoothedFps;
  }

  public getFrameTimeMs(): number {
    return this.smoothedFrameTimeMs;
  }

  public isHighlightsEnabled(): boolean {
    return this.highlightsEnabled;
  }

  public isAutoDisabled(): boolean {
    return this.autoDisabled;
  }
}
