export class AtmosphericAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private ambienceGain: GainNode | null = null;

  // Zeppelin spatial rumble nodes
  private zeppGain: GainNode | null = null;
  private zeppFilter: BiquadFilterNode | null = null;
  private zeppPanner: StereoPannerNode | null = null;

  // Wind filter modulation
  private windFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;

  // Subway train rumble & rail-clack nodes
  private trainGain: GainNode | null = null;
  private trainFilter: BiquadFilterNode | null = null;
  private trainPanner: StereoPannerNode | null = null;
  private clackAccum = 0;

  private musicTimer: number | null = null;
  private padTimer: number | null = null;
  private stepAccum = 0;
  private stepToggle = false;
  private started = false;
  private muted = false;
  private volume = 0.72;

  private chordIndex = 0;

  // Melancholic 1930s noir progressions (D minor9, Bb maj7, G minor9, A7alt)
  private readonly chords: number[][] = [
    [146.83, 174.61, 220.0, 261.63, 329.63], // Dm9
    [116.54, 174.61, 220.0, 293.66, 349.23], // Bbmaj7
    [98.0, 146.83, 174.61, 233.08, 293.66],  // Gm9
    [110.0, 164.81, 207.65, 261.63, 329.63], // A7#9
  ];

  public initAndStart(): void {
    if (this.started) {
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    try {
      const ctx = new AudioCtx();
      this.ctx = ctx;

      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : this.volume;
      master.connect(ctx.destination);
      this.masterGain = master;

      const musicGain = ctx.createGain();
      musicGain.gain.value = 0.48;
      musicGain.connect(master);
      this.musicGain = musicGain;

      const ambienceGain = ctx.createGain();
      ambienceGain.gain.value = 0.65;
      ambienceGain.connect(master);
      this.ambienceGain = ambienceGain;

      this.setupWindAndVinyl(ctx, ambienceGain);
      this.setupZeppelinRumble(ctx, ambienceGain);
      this.setupSubwayRumble(ctx, ambienceGain);
      this.startSoundtrackLoops();

      this.started = true;
    } catch {
      // Ignore if autoplay blocked until next interaction
    }
  }

  private setupWindAndVinyl(ctx: AudioContext, dest: AudioNode): void {
    // 3-second pink noise buffer for swirling canyon wind
    const bufferSize = ctx.sampleRate * 3;
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < bufferSize; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.04;
      b6 = white * 0.115926;
    }

    const windSrc = ctx.createBufferSource();
    windSrc.buffer = buffer;
    windSrc.loop = true;

    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 260;
    windFilter.Q.value = 1.6;
    this.windFilter = windFilter;

    // Slow LFO sweeping wind pitch between skyscrapers
    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = 0.08;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 110;
    lfo.connect(lfoGain);
    lfoGain.connect(windFilter.frequency);

    const windGain = ctx.createGain();
    windGain.gain.value = 0.42;
    this.windGain = windGain;

    windSrc.connect(windFilter);
    windFilter.connect(windGain);
    windGain.connect(dest);

    windSrc.start();
    lfo.start();
  }

  private setupSubwayRumble(ctx: AudioContext, dest: AudioNode): void {
    // Filtered rumble noise + sub-bass rail vibration (44 Hz + 66 Hz)
    const bufferSize = ctx.sampleRate * 2;
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < bufferSize; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.06 * white) / 1.06;
      data[i] = last * 2.2;
    }

    const noiseSrc = ctx.createBufferSource();
    noiseSrc.buffer = buffer;
    noiseSrc.loop = true;

    const oscLow = ctx.createOscillator();
    oscLow.type = 'sawtooth';
    oscLow.frequency.value = 44;

    const oscSub = ctx.createOscillator();
    oscSub.type = 'triangle';
    oscSub.frequency.value = 66;

    const oscGain = ctx.createGain();
    oscGain.gain.value = 0.16;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 160;
    filter.Q.value = 1.1;
    this.trainFilter = filter;

    const trainGain = ctx.createGain();
    trainGain.gain.value = 0.0001;
    this.trainGain = trainGain;

    const panner = ctx.createStereoPanner();
    panner.pan.value = 0;
    this.trainPanner = panner;

    noiseSrc.connect(filter);
    oscLow.connect(oscGain);
    oscSub.connect(oscGain);
    oscGain.connect(filter);
    filter.connect(trainGain);
    trainGain.connect(panner);
    panner.connect(dest);

    noiseSrc.start();
    oscLow.start();
    oscSub.start();
  }

  private setupZeppelinRumble(ctx: AudioContext, dest: AudioNode): void {
    // Twin propeller sub-bass beat frequency (38 Hz + 41.5 Hz + lowpass noise)
    const oscA = ctx.createOscillator();
    oscA.type = 'sawtooth';
    oscA.frequency.value = 37;

    const oscB = ctx.createOscillator();
    oscB.type = 'triangle';
    oscB.frequency.value = 55.5;

    const subOsc = ctx.createOscillator();
    subOsc.type = 'sine';
    subOsc.frequency.value = 34;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 95;
    filter.Q.value = 1.2;
    this.zeppFilter = filter;

    // Propeller chug LFO (slow rhythmic blade thrum ~5.5 Hz)
    const chugLfo = ctx.createOscillator();
    chugLfo.frequency.value = 5.5;
    const chugGain = ctx.createGain();
    chugGain.gain.value = 22;
    chugLfo.connect(chugGain);
    chugGain.connect(filter.frequency);

    const zeppGain = ctx.createGain();
    zeppGain.gain.value = 0.05;
    this.zeppGain = zeppGain;

    const panner = ctx.createStereoPanner();
    panner.pan.value = 0;
    this.zeppPanner = panner;

    oscA.connect(filter);
    oscB.connect(filter);
    subOsc.connect(filter);
    filter.connect(zeppGain);
    zeppGain.connect(panner);
    panner.connect(dest);

    oscA.start();
    oscB.start();
    subOsc.start();
    chugLfo.start();
  }

  private startSoundtrackLoops(): void {
    this.triggerPadChord();
    this.padTimer = window.setInterval(() => {
      this.triggerPadChord();
    }, 8200);

    this.musicTimer = window.setInterval(() => {
      if (Math.random() > 0.28) {
        this.triggerMelodicNote();
      }
    }, 1850);
  }

  private triggerPadChord(): void {
    if (!this.ctx || !this.musicGain || this.muted) return;
    const now = this.ctx.currentTime;
    const chord = this.chords[this.chordIndex % this.chords.length];
    this.chordIndex++;

    // Pick 3 soft voices from the chord for a warm vinyl-filtered pad swell
    const picks = [chord[0], chord[1], chord[3]];
    picks.forEach((freq, i) => {
      if (!this.ctx || !this.musicGain) return;
      const osc = this.ctx.createOscillator();
      osc.type = i === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq * 0.5, now);
      // Slight vintage tape drift
      osc.detune.setValueAtTime((Math.random() - 0.5) * 8, now);

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 460;

      const env = this.ctx.createGain();
      env.gain.setValueAtTime(0.0001, now);
      env.gain.linearRampToValueAtTime(0.085, now + 2.6);
      env.gain.linearRampToValueAtTime(0.06, now + 5.8);
      env.gain.exponentialRampToValueAtTime(0.0001, now + 8.6);

      osc.connect(filter);
      filter.connect(env);
      env.connect(this.musicGain);

      osc.start(now);
      osc.stop(now + 8.8);
    });
  }

  private triggerMelodicNote(): void {
    if (!this.ctx || !this.musicGain || this.muted) return;
    const now = this.ctx.currentTime;
    const chord = this.chords[(this.chordIndex - 1 + this.chords.length) % this.chords.length];
    const freq = chord[Math.floor(Math.random() * chord.length)] * (Math.random() > 0.65 ? 2 : 1);

    // Muffled upright piano / celesta harmonic tone
    const osc1 = this.ctx.createOscillator();
    osc1.type = 'triangle';
    osc1.frequency.setValueAtTime(freq, now);

    const osc2 = this.ctx.createOscillator();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(freq * 2, now);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1150, now);
    filter.frequency.exponentialRampToValueAtTime(320, now + 2.4);

    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(0.075, now + 0.035);
    env.gain.exponentialRampToValueAtTime(0.0001, now + 3.2);

    const hGain = this.ctx.createGain();
    hGain.gain.value = 0.25;

    osc1.connect(filter);
    osc2.connect(hGain);
    hGain.connect(filter);
    filter.connect(env);
    env.connect(this.musicGain);

    osc1.start(now);
    osc2.start(now);
    osc1.stop(now + 3.4);
    osc2.stop(now + 3.4);
  }

  public updateSpatial(
    elevationFactor: number,
    pan: number,
    speed: number,
    delta: number,
    undergroundFactor = 0,
    trainIntensity = 0,
    trainPan = 0,
    clackIntensity = 0
  ): void {
    if (!this.ctx || !this.started) return;
    const now = this.ctx.currentTime;

    const surfaceScale = 1 - undergroundFactor * 0.82;

    if (this.zeppGain && this.zeppFilter && this.zeppPanner) {
      const targetGain = (0.04 + elevationFactor * 0.28) * surfaceScale;
      const targetCutoff = 72 + elevationFactor * 115;
      this.zeppGain.gain.setTargetAtTime(targetGain, now, 0.25);
      this.zeppFilter.frequency.setTargetAtTime(targetCutoff, now, 0.25);
      this.zeppPanner.pan.setTargetAtTime(pan, now, 0.2);
    }

    if (this.windFilter && this.windGain) {
      // Subtle wind rush increase while briskly walking, dampened underground
      this.windFilter.Q.setTargetAtTime(1.5 + Math.min(speed / 8, 1.0), now, 0.3);
      this.windGain.gain.setTargetAtTime(0.42 * surfaceScale, now, 0.25);
    }

    if (this.trainGain && this.trainFilter && this.trainPanner) {
      // Underground trains roar vividly; street-level hears deep muffled subterranean bass
      const targetTrainGain =
        trainIntensity * (0.14 + undergroundFactor * 0.34);
      const targetTrainCutoff =
        115 + trainIntensity * (undergroundFactor > 0.4 ? 760 : 85);
      this.trainGain.gain.setTargetAtTime(
        Math.max(0.0001, targetTrainGain),
        now,
        0.12
      );
      this.trainFilter.frequency.setTargetAtTime(targetTrainCutoff, now, 0.14);
      this.trainPanner.pan.setTargetAtTime(trainPan, now, 0.1);
    }

    // Rhythmic steel rail-joint clack-clack when a train passes nearby underground
    if (clackIntensity > 0.15 && undergroundFactor > 0.35) {
      this.clackAccum += delta * (4.4 + clackIntensity * 2.2);
      if (this.clackAccum >= 1) {
        this.clackAccum = 0;
        this.playRailClack(clackIntensity, trainPan);
      }
    } else {
      this.clackAccum = 0.5;
    }

    // Footstep cadence synced with movement speed
    if (speed > 0.8) {
      this.stepAccum += delta * (speed * 0.36);
      if (this.stepAccum >= 1) {
        this.stepAccum = 0;
        this.playFootstep();
      }
    } else {
      this.stepAccum = 0.65;
    }
  }

  private playRailClack(intensity: number, pan: number): void {
    if (!this.ctx || !this.ambienceGain || this.muted) return;
    const now = this.ctx.currentTime;
    const panner = this.ctx.createStereoPanner();
    panner.pan.value = pan;
    panner.connect(this.ambienceGain);

    // Classic double-axle wheel-over-rail-joint clack-clack (0ms and +90ms)
    for (let k = 0; k < 2; k++) {
      const t = now + k * 0.085;
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(k === 0 ? 158 : 142, t);
      osc.frequency.exponentialRampToValueAtTime(52, t + 0.055);

      const env = this.ctx.createGain();
      env.gain.setValueAtTime(0.0001, t);
      env.gain.linearRampToValueAtTime(0.085 * intensity, t + 0.006);
      env.gain.exponentialRampToValueAtTime(0.0001, t + 0.075);

      osc.connect(env);
      env.connect(panner);
      osc.start(t);
      osc.stop(t + 0.08);
    }
  }

  private playFootstep(): void {
    if (!this.ctx || !this.ambienceGain || this.muted) return;
    const now = this.ctx.currentTime;
    this.stepToggle = !this.stepToggle;

    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    const baseFreq = this.stepToggle ? 92 : 84;
    osc.frequency.setValueAtTime(baseFreq, now);
    osc.frequency.exponentialRampToValueAtTime(34, now + 0.085);

    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(0.07, now + 0.01);
    env.gain.exponentialRampToValueAtTime(0.0001, now + 0.11);

    osc.connect(env);
    env.connect(this.ambienceGain);
    osc.start(now);
    osc.stop(now + 0.12);
  }

  public playDiscoveryChime(): void {
    this.initAndStart();
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const notes = [440, 523.25, 659.25, 880]; // Warm A minor7 archival chime

    notes.forEach((freq, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const t = now + idx * 0.075;
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t);

      const env = this.ctx.createGain();
      env.gain.setValueAtTime(0.0001, t);
      env.gain.linearRampToValueAtTime(0.09, t + 0.02);
      env.gain.exponentialRampToValueAtTime(0.0001, t + 1.9);

      osc.connect(env);
      env.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 2.0);
    });
  }

  public playFlashlightClick(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.setValueAtTime(920, now);
    osc.frequency.exponentialRampToValueAtTime(240, now + 0.03);

    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.05, now);
    env.gain.exponentialRampToValueAtTime(0.0001, now + 0.035);

    osc.connect(env);
    env.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.04);
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : this.volume, this.ctx.currentTime, 0.08);
    }
  }

  public setVolume(vol: number): void {
    this.volume = vol;
    if (this.masterGain && this.ctx && !this.muted) {
      this.masterGain.gain.setTargetAtTime(vol, this.ctx.currentTime, 0.08);
    }
  }

  public dispose(): void {
    if (this.musicTimer !== null) clearInterval(this.musicTimer);
    if (this.padTimer !== null) clearInterval(this.padTimer);
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
