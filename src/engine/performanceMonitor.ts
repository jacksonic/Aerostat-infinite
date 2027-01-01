import { FidelityLevel, FidelityMode } from '../types/world';

export interface PerformanceMonitorOptions {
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
  fidelityMode: FidelityMode;
  fidelityLevel: FidelityLevel;
  fidelityChanged: boolean;
  fountainParticleScale: number;
  fountainParticleScaleChanged: boolean;
}

const FIDELITY_CYCLE_ORDER: readonly FidelityMode[] = ['auto', 'low', 'high'];

const clampNum = (v: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, v));

/**
 * Monitors real-time frame rate, manages tri-state fidelity ('auto' | 'low' | 'high'),
 * and dynamically scales fountain particle density within [minScale, maxScale] to sustain 30-60 FPS.
 */
export class PerformanceMonitor {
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
  private fidelityMode: FidelityMode = 'auto';
  private fidelityLevel: FidelityLevel = 'high';
  private fountainParticleScale = 1.0;
  private lastEmittedParticleScale = 1.0;

  private warmupRemaining: number;
  private fidelityLowFpsTimer = 0;
  private fidelityHighFpsTimer = 0;
  private fidelityRecentlyRaised = false;
  private fidelityTimeSinceRaise = 0;
  private fidelityBounceCount = 0;

  constructor(options: PerformanceMonitorOptions = {}) {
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
      fidelityMode: this.fidelityMode,
      fidelityLevel: this.fidelityLevel,
      fidelityChanged,
      fountainParticleScale: this.fountainParticleScale,
      fountainParticleScaleChanged,
    };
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
