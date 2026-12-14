export interface PerformanceMonitorOptions {
  /** FPS threshold below which all specular lighting is disabled (default: 30) */
  disableBelowFps?: number;
  /** FPS threshold above which specular lighting is re-enabled (default: 50) */
  enableAboveFps?: number;
  /** Sustained duration below disable threshold before toggling off (seconds) */
  lowFpsHoldSeconds?: number;
  /** Sustained duration above enable threshold before toggling on (seconds) */
  highFpsHoldSeconds?: number;
  /** Grace period after startup or reset before automatic adjustments run (seconds) */
  warmupSeconds?: number;
  /** Minimum delay after a state change before another toggle can occur (seconds) */
  cooldownSeconds?: number;
}

export interface PerformanceSampleResult {
  fps: number;
  frameTimeMs: number;
  specularEnabled: boolean;
  specularChanged: boolean;
}

/**
 * Monitors real-time frame rate and automatically disables ocean specular lighting
 * when FPS drops below 30, re-enabling it once FPS recovers above 50.
 */
export class PerformanceMonitor {
  private readonly disableBelowFps: number;
  private readonly enableAboveFps: number;
  private readonly lowFpsHoldSeconds: number;
  private readonly highFpsHoldSeconds: number;
  private readonly warmupSeconds: number;
  private readonly cooldownSeconds: number;

  private smoothedFps = 60;
  private smoothedFrameTimeMs = 1000 / 60;
  private specularEnabled = true;

  private warmupRemaining: number;
  private cooldownRemaining = 0;
  private lowFpsTimer = 0;
  private highFpsTimer = 0;

  constructor(options: PerformanceMonitorOptions = {}) {
    this.disableBelowFps = options.disableBelowFps ?? 30;
    this.enableAboveFps = options.enableAboveFps ?? 50;
    this.lowFpsHoldSeconds = options.lowFpsHoldSeconds ?? 0.5;
    this.highFpsHoldSeconds = options.highFpsHoldSeconds ?? 0.75;
    this.warmupSeconds = options.warmupSeconds ?? 1.0;
    this.cooldownSeconds = options.cooldownSeconds ?? 1.0;
    this.warmupRemaining = this.warmupSeconds;
  }

  public sample(rawDelta: number): PerformanceSampleResult {
    let specularChanged = false;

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
        this.highFpsTimer = 0;
      } else if (this.cooldownRemaining > 0) {
        this.cooldownRemaining = Math.max(0, this.cooldownRemaining - rawDelta);
        this.lowFpsTimer = 0;
        this.highFpsTimer = 0;
      } else if (this.specularEnabled) {
        if (this.smoothedFps < this.disableBelowFps) {
          this.lowFpsTimer += rawDelta;
          this.highFpsTimer = 0;
          if (this.lowFpsTimer >= this.lowFpsHoldSeconds) {
            this.specularEnabled = false;
            this.lowFpsTimer = 0;
            this.cooldownRemaining = this.cooldownSeconds;
            specularChanged = true;
          }
        } else {
          this.lowFpsTimer = 0;
        }
      } else {
        if (this.smoothedFps > this.enableAboveFps) {
          this.highFpsTimer += rawDelta;
          this.lowFpsTimer = 0;
          if (this.highFpsTimer >= this.highFpsHoldSeconds) {
            this.specularEnabled = true;
            this.highFpsTimer = 0;
            this.cooldownRemaining = this.cooldownSeconds;
            specularChanged = true;
          }
        } else {
          this.highFpsTimer = 0;
        }
      }
    }

    return {
      fps: this.smoothedFps,
      frameTimeMs: this.smoothedFrameTimeMs,
      specularEnabled: this.specularEnabled,
      specularChanged,
    };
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

  public isSpecularEnabled(): boolean {
    return this.specularEnabled;
  }
}
