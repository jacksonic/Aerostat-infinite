export interface PianoBarNote {
  beat: number;
  midi: number;
  vel: number;
  dur: number;
  hand: 'L' | 'R';
}

const PIANO_BEAT_SEC = 60 / 66; // Slow ~66 BPM late-night ballroom ballad
const PIANO_BAR_BEATS = 4;

// 16-bar Lonely C-Minor 1930s Piano Bar Ballad (pitch classes strictly in C minor: C, D, Eb, F, G, Ab, Bb, B)
export const PIANO_BAR_BARS: ReadonlyArray<ReadonlyArray<PianoBarNote>> = [
  // Bar 0: Cm9
  [
    { beat: 0.0, midi: 36, vel: 0.56, dur: 3.4, hand: 'L' },
    { beat: 0.04, midi: 43, vel: 0.44, dur: 3.2, hand: 'L' },
    { beat: 1.0, midi: 51, vel: 0.42, dur: 2.3, hand: 'L' },
    { beat: 1.03, midi: 55, vel: 0.40, dur: 2.3, hand: 'L' },
    { beat: 1.06, midi: 62, vel: 0.38, dur: 2.2, hand: 'L' },
    { beat: 0.5, midi: 67, vel: 0.58, dur: 1.4, hand: 'R' },
    { beat: 1.5, midi: 72, vel: 0.66, dur: 1.5, hand: 'R' },
    { beat: 2.5, midi: 75, vel: 0.72, dur: 1.5, hand: 'R' },
    { beat: 3.5, midi: 74, vel: 0.54, dur: 1.1, hand: 'R' },
  ],
  // Bar 1: Cm7/Bb
  [
    { beat: 0.0, midi: 34, vel: 0.54, dur: 3.4, hand: 'L' },
    { beat: 0.04, midi: 43, vel: 0.42, dur: 3.1, hand: 'L' },
    { beat: 1.0, midi: 51, vel: 0.40, dur: 2.2, hand: 'L' },
    { beat: 1.04, midi: 58, vel: 0.40, dur: 2.2, hand: 'L' },
    { beat: 0.0, midi: 72, vel: 0.62, dur: 2.8, hand: 'R' },
    { beat: 3.0, midi: 67, vel: 0.42, dur: 1.4, hand: 'R' },
  ],
  // Bar 2: Abmaj7
  [
    { beat: 0.0, midi: 32, vel: 0.56, dur: 3.4, hand: 'L' },
    { beat: 0.04, midi: 39, vel: 0.44, dur: 3.2, hand: 'L' },
    { beat: 1.0, midi: 48, vel: 0.42, dur: 2.3, hand: 'L' },
    { beat: 1.03, midi: 55, vel: 0.40, dur: 2.3, hand: 'L' },
    { beat: 1.06, midi: 63, vel: 0.36, dur: 2.2, hand: 'L' },
    { beat: 0.5, midi: 68, vel: 0.58, dur: 1.5, hand: 'R' },
    { beat: 1.75, midi: 70, vel: 0.54, dur: 1.1, hand: 'R' },
    { beat: 2.5, midi: 72, vel: 0.68, dur: 1.5, hand: 'R' },
    { beat: 3.5, midi: 67, vel: 0.50, dur: 1.0, hand: 'R' },
  ],
  // Bar 3: G7b9
  [
    { beat: 0.0, midi: 31, vel: 0.56, dur: 3.4, hand: 'L' },
    { beat: 0.04, midi: 38, vel: 0.42, dur: 3.1, hand: 'L' },
    { beat: 1.0, midi: 53, vel: 0.42, dur: 2.3, hand: 'L' },
    { beat: 1.04, midi: 59, vel: 0.44, dur: 2.3, hand: 'L' },
    { beat: 1.08, midi: 68, vel: 0.40, dur: 2.0, hand: 'L' },
    { beat: 0.0, midi: 65, vel: 0.56, dur: 1.6, hand: 'R' },
    { beat: 1.5, midi: 63, vel: 0.52, dur: 1.3, hand: 'R' },
    { beat: 2.5, midi: 62, vel: 0.48, dur: 2.1, hand: 'R' },
  ],
  // Bar 4: Cm(add9)
  [
    { beat: 0.0, midi: 36, vel: 0.54, dur: 3.3, hand: 'L' },
    { beat: 0.04, midi: 43, vel: 0.42, dur: 3.1, hand: 'L' },
    { beat: 1.0, midi: 50, vel: 0.40, dur: 2.3, hand: 'L' },
    { beat: 1.03, midi: 51, vel: 0.40, dur: 2.3, hand: 'L' },
    { beat: 1.06, midi: 55, vel: 0.38, dur: 2.2, hand: 'L' },
    { beat: 0.5, midi: 67, vel: 0.56, dur: 1.2, hand: 'R' },
    { beat: 1.5, midi: 72, vel: 0.64, dur: 1.3, hand: 'R' },
    { beat: 2.5, midi: 74, vel: 0.68, dur: 1.2, hand: 'R' },
    { beat: 3.5, midi: 75, vel: 0.72, dur: 1.2, hand: 'R' },
  ],
  // Bar 5: Fm9/C
  [
    { beat: 0.0, midi: 41, vel: 0.54, dur: 3.4, hand: 'L' },
    { beat: 0.04, midi: 48, vel: 0.42, dur: 3.1, hand: 'L' },
    { beat: 1.0, midi: 51, vel: 0.40, dur: 2.3, hand: 'L' },
    { beat: 1.04, midi: 56, vel: 0.42, dur: 2.3, hand: 'L' },
    { beat: 1.08, midi: 62, vel: 0.36, dur: 2.1, hand: 'L' },
    { beat: 0.5, midi: 77, vel: 0.70, dur: 1.8, hand: 'R' },
    { beat: 2.0, midi: 75, vel: 0.62, dur: 1.5, hand: 'R' },
    { beat: 3.25, midi: 72, vel: 0.54, dur: 1.3, hand: 'R' },
  ],
  // Bar 6: Dm7b5
  [
    { beat: 0.0, midi: 38, vel: 0.55, dur: 3.4, hand: 'L' },
    { beat: 0.04, midi: 44, vel: 0.44, dur: 3.1, hand: 'L' },
    { beat: 1.0, midi: 48, vel: 0.40, dur: 2.3, hand: 'L' },
    { beat: 1.04, midi: 53, vel: 0.42, dur: 2.3, hand: 'L' },
    { beat: 1.08, midi: 60, vel: 0.36, dur: 2.1, hand: 'L' },
    { beat: 0.0, midi: 74, vel: 0.64, dur: 1.7, hand: 'R' },
    { beat: 1.5, midi: 72, vel: 0.58, dur: 1.5, hand: 'R' },
    { beat: 2.75, midi: 68, vel: 0.50, dur: 1.8, hand: 'R' },
  ],
  // Bar 7: G7alt
  [
    { beat: 0.0, midi: 31, vel: 0.58, dur: 3.5, hand: 'L' },
    { beat: 0.04, midi: 41, vel: 0.44, dur: 3.2, hand: 'L' },
    { beat: 1.0, midi: 47, vel: 0.44, dur: 2.3, hand: 'L' },
    { beat: 1.04, midi: 51, vel: 0.40, dur: 2.3, hand: 'L' },
    { beat: 1.08, midi: 56, vel: 0.38, dur: 2.1, hand: 'L' },
    { beat: 0.0, midi: 67, vel: 0.54, dur: 2.2, hand: 'R' },
    { beat: 2.0, midi: 71, vel: 0.58, dur: 1.3, hand: 'R' },
    { beat: 3.0, midi: 74, vel: 0.52, dur: 1.5, hand: 'R' },
  ],
  // Bar 8: Fm9
  [
    { beat: 0.0, midi: 41, vel: 0.54, dur: 3.4, hand: 'L' },
    { beat: 0.04, midi: 48, vel: 0.42, dur: 3.1, hand: 'L' },
    { beat: 1.0, midi: 55, vel: 0.40, dur: 2.3, hand: 'L' },
    { beat: 1.04, midi: 56, vel: 0.40, dur: 2.3, hand: 'L' },
    { beat: 1.08, midi: 63, vel: 0.38, dur: 2.1, hand: 'L' },
    { beat: 0.5, midi: 72, vel: 0.64, dur: 1.4, hand: 'R' },
    { beat: 1.5, midi: 70, vel: 0.58, dur: 1.2, hand: 'R' },
    { beat: 2.5, midi: 68, vel: 0.56, dur: 1.2, hand: 'R' },
    { beat: 3.5, midi: 67, vel: 0.48, dur: 1.1, hand: 'R' },
  ],
  // Bar 9: Bb13
  [
    { beat: 0.0, midi: 34, vel: 0.54, dur: 3.4, hand: 'L' },
    { beat: 0.04, midi: 41, vel: 0.42, dur: 3.1, hand: 'L' },
    { beat: 1.0, midi: 44, vel: 0.40, dur: 2.3, hand: 'L' },
    { beat: 1.04, midi: 50, vel: 0.42, dur: 2.3, hand: 'L' },
    { beat: 1.08, midi: 55, vel: 0.38, dur: 2.1, hand: 'L' },
    { beat: 0.5, midi: 65, vel: 0.54, dur: 1.3, hand: 'R' },
    { beat: 1.5, midi: 67, vel: 0.56, dur: 1.2, hand: 'R' },
    { beat: 2.5, midi: 68, vel: 0.58, dur: 1.2, hand: 'R' },
    { beat: 3.5, midi: 70, vel: 0.60, dur: 1.1, hand: 'R' },
  ],
  // Bar 10: Ebmaj7
  [
    { beat: 0.0, midi: 39, vel: 0.54, dur: 3.4, hand: 'L' },
    { beat: 0.04, midi: 46, vel: 0.42, dur: 3.1, hand: 'L' },
    { beat: 1.0, midi: 55, vel: 0.40, dur: 2.3, hand: 'L' },
    { beat: 1.04, midi: 62, vel: 0.38, dur: 2.2, hand: 'L' },
    { beat: 0.5, midi: 67, vel: 0.60, dur: 1.5, hand: 'R' },
    { beat: 1.75, midi: 70, vel: 0.62, dur: 1.3, hand: 'R' },
    { beat: 2.75, midi: 75, vel: 0.72, dur: 1.9, hand: 'R' },
  ],
  // Bar 11: Abmaj7
  [
    { beat: 0.0, midi: 32, vel: 0.54, dur: 3.4, hand: 'L' },
    { beat: 0.04, midi: 39, vel: 0.42, dur: 3.1, hand: 'L' },
    { beat: 1.0, midi: 48, vel: 0.40, dur: 2.3, hand: 'L' },
    { beat: 1.04, midi: 55, vel: 0.38, dur: 2.2, hand: 'L' },
    { beat: 0.0, midi: 74, vel: 0.64, dur: 1.7, hand: 'R' },
    { beat: 1.5, midi: 72, vel: 0.60, dur: 1.4, hand: 'R' },
    { beat: 2.75, midi: 70, vel: 0.52, dur: 1.0, hand: 'R' },
    { beat: 3.5, midi: 68, vel: 0.48, dur: 1.1, hand: 'R' },
  ],
  // Bar 12: Dm7b5
  [
    { beat: 0.0, midi: 38, vel: 0.54, dur: 3.4, hand: 'L' },
    { beat: 0.04, midi: 44, vel: 0.42, dur: 3.1, hand: 'L' },
    { beat: 1.0, midi: 48, vel: 0.40, dur: 2.3, hand: 'L' },
    { beat: 1.04, midi: 53, vel: 0.40, dur: 2.2, hand: 'L' },
    { beat: 0.5, midi: 65, vel: 0.56, dur: 1.3, hand: 'R' },
    { beat: 1.5, midi: 68, vel: 0.60, dur: 1.3, hand: 'R' },
    { beat: 2.5, midi: 72, vel: 0.64, dur: 2.0, hand: 'R' },
  ],
  // Bar 13: G7b9
  [
    { beat: 0.0, midi: 31, vel: 0.56, dur: 3.4, hand: 'L' },
    { beat: 0.04, midi: 38, vel: 0.42, dur: 3.1, hand: 'L' },
    { beat: 1.0, midi: 53, vel: 0.40, dur: 2.3, hand: 'L' },
    { beat: 1.04, midi: 56, vel: 0.38, dur: 2.2, hand: 'L' },
    { beat: 1.08, midi: 59, vel: 0.42, dur: 2.1, hand: 'L' },
    { beat: 0.25, midi: 71, vel: 0.62, dur: 1.4, hand: 'R' },
    { beat: 1.5, midi: 72, vel: 0.64, dur: 1.2, hand: 'R' },
    { beat: 2.5, midi: 71, vel: 0.54, dur: 1.0, hand: 'R' },
    { beat: 3.25, midi: 67, vel: 0.46, dur: 1.2, hand: 'R' },
  ],
  // Bar 14: Cm(add9)
  [
    { beat: 0.0, midi: 36, vel: 0.56, dur: 3.6, hand: 'L' },
    { beat: 0.04, midi: 43, vel: 0.42, dur: 3.3, hand: 'L' },
    { beat: 1.0, midi: 51, vel: 0.40, dur: 2.4, hand: 'L' },
    { beat: 1.04, midi: 55, vel: 0.38, dur: 2.4, hand: 'L' },
    { beat: 1.08, midi: 62, vel: 0.36, dur: 2.3, hand: 'L' },
    { beat: 0.5, midi: 63, vel: 0.56, dur: 1.7, hand: 'R' },
    { beat: 2.0, midi: 62, vel: 0.48, dur: 1.4, hand: 'R' },
    { beat: 3.0, midi: 60, vel: 0.44, dur: 1.8, hand: 'R' },
  ],
  // Bar 15: G7sus4 -> G7b9 lingering turnaround
  [
    { beat: 0.0, midi: 31, vel: 0.54, dur: 3.5, hand: 'L' },
    { beat: 0.04, midi: 38, vel: 0.40, dur: 3.2, hand: 'L' },
    { beat: 1.0, midi: 48, vel: 0.36, dur: 1.2, hand: 'L' },
    { beat: 2.25, midi: 47, vel: 0.40, dur: 1.6, hand: 'L' },
    { beat: 2.29, midi: 53, vel: 0.38, dur: 1.6, hand: 'L' },
    { beat: 2.33, midi: 56, vel: 0.34, dur: 1.5, hand: 'L' },
    { beat: 1.0, midi: 62, vel: 0.48, dur: 1.6, hand: 'R' },
    { beat: 2.5, midi: 67, vel: 0.44, dur: 1.8, hand: 'R' },
  ],
];

interface OrganChordSpec {
  readonly notes: readonly [number, number, number, number]; // SATB [Bass, Tenor, Alto, Soprano]
  readonly ornament: number; // Mid-bar liturgical soprano passing note
}

// Reverent G Major sacred chorale played while the church sanctuary is lit
const CHURCH_ORGAN_MAJOR_CHORDS: readonly OrganChordSpec[] = [
  { notes: [43, 55, 59, 62], ornament: 64 }, // G major (E4 passing)
  { notes: [48, 55, 60, 64], ornament: 67 }, // C major (G4 passing)
  { notes: [50, 57, 62, 66], ornament: 69 }, // D major (A4 passing)
  { notes: [43, 55, 59, 67], ornament: 66 }, // G major (F#4 passing)
  { notes: [48, 52, 60, 67], ornament: 64 }, // C major (E4 passing)
  { notes: [47, 55, 59, 62], ornament: 67 }, // G/B     (G4 passing)
  { notes: [50, 57, 60, 66], ornament: 69 }, // D7      (A4 passing)
  { notes: [43, 50, 59, 67], ornament: 62 }, // G major (D4 resolution)
];

// Haunting parallel G Minor gothic chorale played whenever the church lights flicker out
const CHURCH_ORGAN_MINOR_CHORDS: readonly OrganChordSpec[] = [
  { notes: [43, 55, 58, 62], ornament: 63 }, // G minor (Eb4 passing)
  { notes: [48, 55, 60, 63], ornament: 67 }, // C minor (G4 passing)
  { notes: [50, 57, 62, 65], ornament: 69 }, // D minor (A4 passing)
  { notes: [43, 55, 58, 67], ornament: 66 }, // G minor (F#4 harmonic minor)
  { notes: [48, 51, 60, 67], ornament: 63 }, // C minor (Eb4 passing)
  { notes: [46, 55, 58, 62], ornament: 63 }, // Gm/Bb   (Eb4 passing)
  { notes: [50, 57, 60, 63], ornament: 66 }, // D7b9    (F#4 tension)
  { notes: [43, 50, 58, 67], ornament: 62 }, // G minor (D4 dark resolution)
];

const CHURCH_ORGAN_CHORD_SEC = 2.5;

interface ActiveOrganVoice {
  oscs: OscillatorNode[];
  releaseGain: GainNode;
  endTime: number;
  released: boolean;
}

interface ParamSmoothState {
  target: number;
  time: number;
}

const SCHEDULE_LOOKAHEAD_SEC = 0.02;

export class AtmosphericAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private masterLimiter: DynamicsCompressorNode | null = null;
  private musicGain: GainNode | null = null;
  private ambienceGain: GainNode | null = null;
  private paramStates = new WeakMap<AudioParam, ParamSmoothState>();
  private isResuming = false;
  private hasTriggeredInitialPad = false;
  private lastShatterScheduledAt = 0;
  private lastHeadSqueakScheduledAt = 0;

  // Zeppelin spatial rumble nodes
  private zeppGain: GainNode | null = null;
  private zeppFilter: BiquadFilterNode | null = null;
  private zeppPanner: StereoPannerNode | null = null;

  // Wind filter modulation
  private windFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;

  // Procedural rain ambience nodes
  private rainGain: GainNode | null = null;
  private rainHighFilter: BiquadFilterNode | null = null;

  // Observatory dome & alt-azimuth gear-motor hum nodes
  private telescopeMotorGain: GainNode | null = null;
  private telescopeMotorOsc: OscillatorNode | null = null;
  private telescopeMotorFilter: BiquadFilterNode | null = null;

  // Subway train rumble & rail-clack nodes
  private trainGain: GainNode | null = null;
  private trainFilter: BiquadFilterNode | null = null;
  private trainPanner: StereoPannerNode | null = null;
  private clackAccum = 0;

  // Curve squealing & heavy flange-grinding synthesizer nodes
  private grindGain: GainNode | null = null;
  private grindLowFilter: BiquadFilterNode | null = null;
  private grindMidFilter: BiquadFilterNode | null = null;
  private squealGain: GainNode | null = null;
  private squealNoiseFilter: BiquadFilterNode | null = null;
  private squealToneFilter: BiquadFilterNode | null = null;
  private squealOscA: OscillatorNode | null = null;
  private squealOscB: OscillatorNode | null = null;
  private curvePanner: StereoPannerNode | null = null;
  private curveModPhase = 0;

  // Underpowered 1920s freight truck engine chug & rough brake squeal nodes
  private truckEnginePanner: StereoPannerNode | null = null;
  private truckEngineGain: GainNode | null = null;
  private truckEngineFilter: BiquadFilterNode | null = null;
  private truckEngineOscA: OscillatorNode | null = null;
  private truckEngineOscB: OscillatorNode | null = null;
  private truckChugLfo: OscillatorNode | null = null;
  private truckBrakePanner: StereoPannerNode | null = null;
  private truckBrakeGain: GainNode | null = null;
  private truckBrakeNoiseFilter: BiquadFilterNode | null = null;
  private truckBrakeOsc: OscillatorNode | null = null;
  private lastTruckEngineIntensity = 0;
  private lastTruckBrakeSqueal = 0;

  // Hughes H-4 Hercules ("Spruce Goose") 8-engine radial prop roar & harbor water wake nodes
  private sprucePanner: StereoPannerNode | null = null;
  private spruceEngineGain: GainNode | null = null;
  private spruceEngineFilter: BiquadFilterNode | null = null;
  private spruceOscA: OscillatorNode | null = null;
  private spruceOscB: OscillatorNode | null = null;
  private spruceOscSub: OscillatorNode | null = null;
  private spruceBladeLfo: OscillatorNode | null = null;
  private spruceWakeGain: GainNode | null = null;
  private spruceWakeFilter: BiquadFilterNode | null = null;

  // Titanic lonely minor-key piano bar nodes & sequencer state
  private pianoBusGain: GainNode | null = null;
  private pianoFilter: BiquadFilterNode | null = null;
  private pianoPanner: StereoPannerNode | null = null;
  private pianoMasterGain: GainNode | null = null;
  private pianoProximity = 0;
  private pianoPan = 0;
  private pianoBarActive = false;
  private pianoBarIndex = 0;
  private pianoCycleCount = 0;
  private pianoBeatClock = 0;
  private pianoAwayTimer = 0;

  // Country Church religious pipe organ nodes & harmonic state (shifts to minor when lights go out!)
  private organBusGain: GainNode | null = null;
  private organFilter: BiquadFilterNode | null = null;
  private organPanner: StereoPannerNode | null = null;
  private organMasterGain: GainNode | null = null;
  private organProximity = 0;
  private organPan = 0;
  private organActive = false;
  private organMinorMode = false;
  private organModeSwitchCooldown = 0;
  private organChordIndex = 0;
  private organChordClock = 0;
  private organOrnamentPlayed = false;
  private organAwayTimer = 0;
  private activeOrganVoices: ActiveOrganVoice[] = [];

  private musicTimer: number | null = null;
  private padTimer: number | null = null;
  private stepAccum = 0;
  private stepToggle = false;
  private started = false;
  private muted = false;
  private volume = 0.72;
  private shatterNoiseBuffer: AudioBuffer | null = null;

  private chordIndex = 0;

  // Melancholic 1930s noir progressions (D minor9, Bb maj7, G minor9, A7alt)
  private readonly chords: number[][] = [
    [146.83, 174.61, 220.0, 261.63, 329.63], // Dm9
    [116.54, 174.61, 220.0, 293.66, 349.23], // Bbmaj7
    [98.0, 146.83, 174.61, 233.08, 293.66],  // Gm9
    [110.0, 164.81, 207.65, 261.63, 329.63], // A7#9
  ];

  /**
   * Generates a truly seamless looping AudioBuffer by running a warmup period,
   * synthesizing an extra crossfade tail past the loop length, blending that
   * tail into the start with an equal-power sin/cos window (so out[N-1] flows
   * continuously into out[0] with zero sample jump or RMS dip), and removing DC offset.
   */
  private createSeamlessLoopBuffer(
    ctx: AudioContext,
    durationSec: number,
    sampleFn: (sampleIndex: number) => number,
    warmupSec = 0.08,
    fadeSec = 0.15
  ): AudioBuffer {
    const sampleRate = ctx.sampleRate;
    const loopSamples = Math.max(256, Math.floor(sampleRate * durationSec));
    const fadeSamples = Math.min(Math.floor(sampleRate * fadeSec), Math.floor(loopSamples / 4));
    const warmupSamples = Math.floor(sampleRate * warmupSec);

    for (let i = 0; i < warmupSamples; i++) {
      sampleFn(-warmupSamples + i);
    }

    const totalSamples = loopSamples + fadeSamples;
    const raw = new Float32Array(totalSamples);
    for (let i = 0; i < totalSamples; i++) {
      raw[i] = sampleFn(i);
    }

    const buffer = ctx.createBuffer(1, loopSamples, sampleRate);
    const out = buffer.getChannelData(0);

    for (let i = 0; i < fadeSamples; i++) {
      const u = i / fadeSamples;
      const wTail = Math.cos(u * Math.PI * 0.5);
      const wHead = Math.sin(u * Math.PI * 0.5);
      out[i] = raw[loopSamples + i] * wTail + raw[i] * wHead;
    }
    for (let i = fadeSamples; i < loopSamples; i++) {
      out[i] = raw[i];
    }

    // Remove residual DC offset so gain ramps never produce a DC thump
    let sum = 0;
    for (let i = 0; i < loopSamples; i++) {
      sum += out[i];
    }
    const mean = sum / loopSamples;
    if (Math.abs(mean) > 1e-6) {
      for (let i = 0; i < loopSamples; i++) {
        out[i] -= mean;
      }
    }

    return buffer;
  }

  /**
   * Schedules a clickless exponential parameter transition while skipping redundant
   * or over-frequent AudioParam timeline writes that contend with the audio thread.
   */
  private smoothParam(
    param: AudioParam,
    target: number,
    now: number,
    timeConstant: number,
    epsilon = 1e-4,
    minIntervalSec = 0.025
  ): void {
    if (!Number.isFinite(target)) return;
    const prev = this.paramStates.get(param);
    if (prev) {
      const delta = Math.abs(target - prev.target);
      if (delta <= epsilon) return;
      if (now - prev.time < minIntervalSec && delta < epsilon * 20) return;
    }
    const safeTime = prev ? Math.max(now, prev.time + 0.001) : now;
    param.setTargetAtTime(target, safeTime, timeConstant);
    this.paramStates.set(param, { target, time: safeTime });
  }

  private disconnectOnEnded(source: AudioScheduledSourceNode, nodes: AudioNode[]): void {
    source.onended = () => {
      for (let i = 0; i < nodes.length; i++) {
        try {
          nodes[i].disconnect();
        } catch {
          // Ignore already-disconnected nodes
        }
      }
    };
  }

  private isAudioRunning(): boolean {
    return Boolean(this.ctx && this.ctx.state === 'running');
  }

  public initAndStart(): void {
    if (this.started) {
      if (this.ctx && this.ctx.state === 'suspended' && !this.isResuming) {
        const ctx = this.ctx;
        this.isResuming = true;
        if (this.masterGain) {
          const now = ctx.currentTime;
          const target = this.muted ? 0 : this.volume;
          this.masterGain.gain.setValueAtTime(0, now);
          this.masterGain.gain.setTargetAtTime(target, now + 0.01, 0.025);
          this.paramStates.set(this.masterGain.gain, { target, time: now + 0.01 });
        }
        void ctx.resume().finally(() => {
          this.isResuming = false;
          if (!this.hasTriggeredInitialPad && this.isAudioRunning()) {
            this.hasTriggeredInitialPad = true;
            this.triggerPadChord();
          }
        });
      }
      return;
    }

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    try {
      let ctx: AudioContext;
      try {
        ctx = new AudioCtx({ latencyHint: 'playback' });
      } catch {
        ctx = new AudioCtx();
      }
      this.ctx = ctx;

      const now = ctx.currentTime;
      const master = ctx.createGain();
      const targetMaster = this.muted ? 0 : this.volume;
      // Start at exact zero and smoothly approach target so startup produces zero DC pop
      master.gain.value = 0;
      master.gain.setValueAtTime(0, now);
      master.gain.setTargetAtTime(targetMaster, now + 0.01, 0.025);
      this.paramStates.set(master.gain, { target: targetMaster, time: now + 0.01 });

      // Protective soft-limiter before destination prevents hard digital clipping pops when layers stack
      if (typeof ctx.createDynamicsCompressor === 'function') {
        const limiter = ctx.createDynamicsCompressor();
        limiter.threshold.value = -4;
        limiter.knee.value = 8;
        limiter.ratio.value = 12;
        limiter.attack.value = 0.004;
        limiter.release.value = 0.14;
        master.connect(limiter);
        limiter.connect(ctx.destination);
        this.masterLimiter = limiter;
      } else {
        master.connect(ctx.destination);
      }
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
      this.setupRainAmbience(ctx, ambienceGain);
      this.setupZeppelinRumble(ctx, ambienceGain);
      this.setupSubwayRumble(ctx, ambienceGain);
      this.setupCurveSquealAndGrind(ctx, ambienceGain);
      this.setupTruckAudio(ctx, ambienceGain);
      this.setupSpruceGooseAudio(ctx, ambienceGain);
      this.setupTelescopeDriveAudio(ctx, ambienceGain);
      this.setupTitanicPiano(ctx, master);
      this.setupChurchOrgan(ctx, master);
      this.startSoundtrackLoops();

      ctx.onstatechange = () => {
        if (!this.hasTriggeredInitialPad && this.isAudioRunning()) {
          this.hasTriggeredInitialPad = true;
          this.triggerPadChord();
        }
      };

      this.started = true;
    } catch {
      // Ignore if autoplay blocked until next interaction
    }
  }

  private setupWindAndVinyl(ctx: AudioContext, dest: AudioNode): void {
    // 3-second seamless pink noise buffer for swirling canyon wind
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    const buffer = this.createSeamlessLoopBuffer(ctx, 3, () => {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      const sample = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.04;
      b6 = white * 0.115926;
      return sample;
    });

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

    const now = ctx.currentTime;
    const windGain = ctx.createGain();
    windGain.gain.value = 0;
    windGain.gain.setValueAtTime(0, now);
    windGain.gain.setTargetAtTime(0.42, now + 0.01, 0.04);
    this.paramStates.set(windGain.gain, { target: 0.42, time: now + 0.01 });
    this.windGain = windGain;

    windSrc.connect(windFilter);
    windFilter.connect(windGain);
    windGain.connect(dest);

    windSrc.start();
    lfo.start();
  }

  private setupRainAmbience(ctx: AudioContext, dest: AudioNode): void {
    // 4-second seamless broadband rain wash with soft Hann-windowed droplet micro-grains
    let b0 = 0, b1 = 0, b2 = 0;
    let dropRemain = 0;
    let dropLen = 1;
    let dropAmp = 0;
    const sampleRate = ctx.sampleRate;
    const buffer = this.createSeamlessLoopBuffer(ctx, 4, () => {
      const white = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + white * 0.03;
      b1 = 0.985 * b1 + white * 0.055;
      b2 = 0.945 * b2 + white * 0.11;
      // Soft multi-sample raindrop patter (avoids harsh 1-sample Dirac pop spikes)
      if (dropRemain <= 0 && Math.random() < 0.0009) {
        dropLen = Math.max(24, Math.floor(sampleRate * (0.0018 + Math.random() * 0.0018)));
        dropRemain = dropLen;
        dropAmp = 0.032 + Math.random() * 0.034;
      }
      let patter = 0;
      if (dropRemain > 0) {
        const p = 1 - dropRemain / dropLen;
        patter = (Math.random() * 2 - 1) * dropAmp * Math.sin(p * Math.PI);
        dropRemain--;
      }
      return (b0 + b1 + b2 + white * 0.24) * 0.22 + patter;
    });

    const rainSrc = ctx.createBufferSource();
    rainSrc.buffer = buffer;
    rainSrc.loop = true;

    const rainHighFilter = ctx.createBiquadFilter();
    rainHighFilter.type = 'lowpass';
    rainHighFilter.frequency.value = 3200;
    rainHighFilter.Q.value = 0.65;
    this.rainHighFilter = rainHighFilter;

    const rainLowCut = ctx.createBiquadFilter();
    rainLowCut.type = 'highpass';
    rainLowCut.frequency.value = 260;

    const now = ctx.currentTime;
    const rainGain = ctx.createGain();
    rainGain.gain.value = 0;
    rainGain.gain.setValueAtTime(0, now);
    this.paramStates.set(rainGain.gain, { target: 0, time: now });
    this.rainGain = rainGain;

    rainSrc.connect(rainLowCut);
    rainLowCut.connect(rainHighFilter);
    rainHighFilter.connect(rainGain);
    rainGain.connect(dest);

    rainSrc.start();
  }

  public updateRainAmbience(rainIntensity: number, openAirFactor: number, sheltered: boolean): void {
    if (!this.isAudioRunning() || !this.ctx || !this.rainGain || !this.rainHighFilter) return;
    const now = this.ctx.currentTime;
    const clampedRain = Math.max(0, Math.min(1, rainIntensity));
    const clampedOpen = Math.max(0, Math.min(1, openAirFactor));
    // Indoors/under roof hears a warm muffled roof rain patter; underground fades out cleanly
    const shelterGainScale = sheltered ? 0.36 : 1.0;
    const targetGain =
      clampedRain <= 0.005 || clampedOpen <= 0.005
        ? 0
        : clampedRain * 0.48 * clampedOpen * shelterGainScale;
    const targetCutoff = sheltered
      ? 680 + clampedRain * 380
      : 2200 + clampedRain * 2200;
    this.smoothParam(this.rainGain.gain, targetGain, now, 0.18, 2e-4);
    this.smoothParam(this.rainHighFilter.frequency, targetCutoff, now, 0.2, 2.0);
  }

  private setupTelescopeDriveAudio(ctx: AudioContext, dest: AudioNode): void {
    // Low warm 1930s electric worm-gear & steel dome-roller rumble
    let last = 0;
    const buffer = this.createSeamlessLoopBuffer(ctx, 2, () => {
      const white = Math.random() * 2 - 1;
      last = (last + 0.04 * white) / 1.04;
      return last * 1.9;
    });

    const rollerSrc = ctx.createBufferSource();
    rollerSrc.buffer = buffer;
    rollerSrc.loop = true;

    const motorOsc = ctx.createOscillator();
    motorOsc.type = 'sawtooth';
    motorOsc.frequency.value = 58;
    this.telescopeMotorOsc = motorOsc;

    const motorSub = ctx.createOscillator();
    motorSub.type = 'triangle';
    motorSub.frequency.value = 87;

    const motorFilter = ctx.createBiquadFilter();
    motorFilter.type = 'lowpass';
    motorFilter.frequency.value = 185;
    motorFilter.Q.value = 1.1;
    this.telescopeMotorFilter = motorFilter;

    const oscMix = ctx.createGain();
    oscMix.gain.value = 0.22;

    const now = ctx.currentTime;
    const motorGain = ctx.createGain();
    motorGain.gain.value = 0;
    motorGain.gain.setValueAtTime(0, now);
    this.paramStates.set(motorGain.gain, { target: 0, time: now });
    this.telescopeMotorGain = motorGain;

    rollerSrc.connect(motorFilter);
    motorOsc.connect(oscMix);
    motorSub.connect(oscMix);
    oscMix.connect(motorFilter);
    motorFilter.connect(motorGain);
    motorGain.connect(dest);

    rollerSrc.start();
    motorOsc.start();
    motorSub.start();
  }

  public updateTelescopeMotor(slewNorm: number): void {
    if (
      !this.isAudioRunning() ||
      !this.ctx ||
      !this.telescopeMotorGain ||
      !this.telescopeMotorOsc ||
      !this.telescopeMotorFilter
    ) {
      return;
    }
    const now = this.ctx.currentTime;
    const clamped = Math.max(0, Math.min(1, slewNorm));
    const targetGain = clamped <= 0.01 ? 0 : 0.018 + clamped * 0.095;
    const targetFreq = 54 + clamped * 22;
    const targetCutoff = 140 + clamped * 190;
    this.smoothParam(this.telescopeMotorGain.gain, targetGain, now, 0.12, 2e-4);
    this.smoothParam(this.telescopeMotorOsc.frequency, targetFreq, now, 0.12, 0.15);
    this.smoothParam(this.telescopeMotorFilter.frequency, targetCutoff, now, 0.12, 0.5);
  }

  private setupSubwayRumble(ctx: AudioContext, dest: AudioNode): void {
    // Filtered rumble noise + sub-bass rail vibration (44 Hz + 66 Hz)
    let last = 0;
    const buffer = this.createSeamlessLoopBuffer(ctx, 2, () => {
      const white = Math.random() * 2 - 1;
      last = (last + 0.06 * white) / 1.06;
      return last * 2.2;
    });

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

    const now = ctx.currentTime;
    const trainGain = ctx.createGain();
    trainGain.gain.value = 0;
    trainGain.gain.setValueAtTime(0, now);
    this.paramStates.set(trainGain.gain, { target: 0, time: now });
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

  private setupCurveSquealAndGrind(ctx: AudioContext, dest: AudioNode): void {
    // Gritty metallic noise buffer with subtle chatter modulation for flange-on-rail contact
    const buffer = this.createSeamlessLoopBuffer(
      ctx,
      3,
      (i) => (Math.random() * 2 - 1) * (0.78 + 0.22 * Math.sin(i * 0.041)),
      0
    );

    const noiseSrc = ctx.createBufferSource();
    noiseSrc.buffer = buffer;
    noiseSrc.loop = true;

    const panner = ctx.createStereoPanner();
    panner.pan.value = 0;
    panner.connect(dest);
    this.curvePanner = panner;

    const now = ctx.currentTime;

    // 1. Heavy Flange Grinding Branch (340 Hz low churn + 1080 Hz metallic scrape)
    const grindGain = ctx.createGain();
    grindGain.gain.value = 0;
    grindGain.gain.setValueAtTime(0, now);
    this.paramStates.set(grindGain.gain, { target: 0, time: now });
    grindGain.connect(panner);
    this.grindGain = grindGain;

    const grindLowFilter = ctx.createBiquadFilter();
    grindLowFilter.type = 'bandpass';
    grindLowFilter.frequency.value = 340;
    grindLowFilter.Q.value = 2.6;
    this.grindLowFilter = grindLowFilter;

    const grindMidFilter = ctx.createBiquadFilter();
    grindMidFilter.type = 'bandpass';
    grindMidFilter.frequency.value = 1080;
    grindMidFilter.Q.value = 4.2;
    this.grindMidFilter = grindMidFilter;

    const grindMidMix = ctx.createGain();
    grindMidMix.gain.value = 0.65;

    const grindLfo = ctx.createOscillator();
    grindLfo.type = 'sine';
    grindLfo.frequency.value = 3.3;
    const grindLfoGain = ctx.createGain();
    grindLfoGain.gain.value = 65;
    grindLfo.connect(grindLfoGain);
    grindLfoGain.connect(grindLowFilter.frequency);

    noiseSrc.connect(grindLowFilter);
    noiseSrc.connect(grindMidFilter);
    grindLowFilter.connect(grindGain);
    grindMidFilter.connect(grindMidMix);
    grindMidMix.connect(grindGain);

    // 2. High-Pitched Wheel-Flange Squealing Branch (resonant noise band + inharmonic steel bending modes)
    const squealGain = ctx.createGain();
    squealGain.gain.value = 0;
    squealGain.gain.setValueAtTime(0, now);
    this.paramStates.set(squealGain.gain, { target: 0, time: now });
    squealGain.connect(panner);
    this.squealGain = squealGain;

    const squealNoiseFilter = ctx.createBiquadFilter();
    squealNoiseFilter.type = 'bandpass';
    squealNoiseFilter.frequency.value = 2250;
    squealNoiseFilter.Q.value = 12;
    this.squealNoiseFilter = squealNoiseFilter;

    const squealNoiseMix = ctx.createGain();
    squealNoiseMix.gain.value = 0.55;

    const squealToneFilter = ctx.createBiquadFilter();
    squealToneFilter.type = 'bandpass';
    squealToneFilter.frequency.value = 2350;
    squealToneFilter.Q.value = 1.9;
    this.squealToneFilter = squealToneFilter;

    const squealOscA = ctx.createOscillator();
    squealOscA.type = 'triangle';
    squealOscA.frequency.value = 2080;
    this.squealOscA = squealOscA;

    const squealOscB = ctx.createOscillator();
    squealOscB.type = 'sine';
    squealOscB.frequency.value = 3050;
    this.squealOscB = squealOscB;

    const oscAMix = ctx.createGain();
    oscAMix.gain.value = 0.18;
    const oscBMix = ctx.createGain();
    oscBMix.gain.value = 0.11;

    const slipLfo = ctx.createOscillator();
    slipLfo.type = 'sine';
    slipLfo.frequency.value = 17.5;
    const slipGainA = ctx.createGain();
    slipGainA.gain.value = 26;
    const slipGainB = ctx.createGain();
    slipGainB.gain.value = 34;
    slipLfo.connect(slipGainA);
    slipLfo.connect(slipGainB);
    slipGainA.connect(squealOscA.frequency);
    slipGainB.connect(squealOscB.frequency);

    noiseSrc.connect(squealNoiseFilter);
    squealNoiseFilter.connect(squealNoiseMix);
    squealNoiseMix.connect(squealGain);

    squealOscA.connect(oscAMix);
    squealOscB.connect(oscBMix);
    oscAMix.connect(squealToneFilter);
    oscBMix.connect(squealToneFilter);
    squealToneFilter.connect(squealGain);

    noiseSrc.start();
    grindLfo.start();
    squealOscA.start();
    squealOscB.start();
    slipLfo.start();
  }

  private setupTruckAudio(ctx: AudioContext, dest: AudioNode): void {
    const now = ctx.currentTime;

    // 1. Underpowered 1920s 4-cylinder chugging engine (low sawtooth + harmonic triangle + cylinder-chug AM)
    const engPanner = ctx.createStereoPanner();
    engPanner.pan.value = 0;
    engPanner.connect(dest);
    this.truckEnginePanner = engPanner;

    const engGain = ctx.createGain();
    engGain.gain.value = 0;
    engGain.gain.setValueAtTime(0, now);
    this.paramStates.set(engGain.gain, { target: 0, time: now });
    engGain.connect(engPanner);
    this.truckEngineGain = engGain;

    const engFilter = ctx.createBiquadFilter();
    engFilter.type = 'lowpass';
    engFilter.frequency.value = 180;
    engFilter.Q.value = 1.6;
    engFilter.connect(engGain);
    this.truckEngineFilter = engFilter;

    const oscA = ctx.createOscillator();
    oscA.type = 'sawtooth';
    oscA.frequency.value = 38;
    const oscAMix = ctx.createGain();
    oscAMix.gain.value = 0.45;
    oscA.connect(oscAMix);
    oscAMix.connect(engFilter);
    this.truckEngineOscA = oscA;

    const oscB = ctx.createOscillator();
    oscB.type = 'triangle';
    oscB.frequency.value = 76;
    const oscBMix = ctx.createGain();
    oscBMix.gain.value = 0.35;
    oscB.connect(oscBMix);
    oscBMix.connect(engFilter);
    this.truckEngineOscB = oscB;

    const chugLfo = ctx.createOscillator();
    chugLfo.type = 'sine';
    chugLfo.frequency.value = 10.5;
    const chugDepth = ctx.createGain();
    chugDepth.gain.value = 65;
    chugLfo.connect(chugDepth);
    chugDepth.connect(engFilter.frequency);
    this.truckChugLfo = chugLfo;

    oscA.start();
    oscB.start();
    chugLfo.start();

    // 2. Rough mechanical drum brake squeal (gritty filtered chatter noise + resonant dry-shoe tone)
    const brkBuffer = this.createSeamlessLoopBuffer(
      ctx,
      2,
      (i) => (Math.random() * 2 - 1) * (0.65 + 0.35 * Math.sin(i * 0.068)),
      0
    );
    const brkNoiseSrc = ctx.createBufferSource();
    brkNoiseSrc.buffer = brkBuffer;
    brkNoiseSrc.loop = true;

    const brkPanner = ctx.createStereoPanner();
    brkPanner.pan.value = 0;
    brkPanner.connect(dest);
    this.truckBrakePanner = brkPanner;

    const brkGain = ctx.createGain();
    brkGain.gain.value = 0;
    brkGain.gain.setValueAtTime(0, now);
    this.paramStates.set(brkGain.gain, { target: 0, time: now });
    brkGain.connect(brkPanner);
    this.truckBrakeGain = brkGain;

    const brkNoiseFilter = ctx.createBiquadFilter();
    brkNoiseFilter.type = 'bandpass';
    brkNoiseFilter.frequency.value = 1780;
    brkNoiseFilter.Q.value = 10;
    this.truckBrakeNoiseFilter = brkNoiseFilter;

    const brkOsc = ctx.createOscillator();
    brkOsc.type = 'triangle';
    brkOsc.frequency.value = 1650;
    this.truckBrakeOsc = brkOsc;

    const brkChatterLfo = ctx.createOscillator();
    brkChatterLfo.type = 'sine';
    brkChatterLfo.frequency.value = 23.0;
    const brkChatterGain = ctx.createGain();
    brkChatterGain.gain.value = 48;
    brkChatterLfo.connect(brkChatterGain);
    brkChatterGain.connect(brkOsc.frequency);

    const brkNoiseMix = ctx.createGain();
    brkNoiseMix.gain.value = 0.42;
    const brkOscMix = ctx.createGain();
    brkOscMix.gain.value = 0.12;

    brkNoiseSrc.connect(brkNoiseFilter);
    brkNoiseFilter.connect(brkNoiseMix);
    brkNoiseMix.connect(brkGain);
    brkOsc.connect(brkOscMix);
    brkOscMix.connect(brkGain);

    brkNoiseSrc.start();
    brkOsc.start();
    brkChatterLfo.start();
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

    const now = ctx.currentTime;
    const zeppGain = ctx.createGain();
    zeppGain.gain.value = 0;
    zeppGain.gain.setValueAtTime(0, now);
    zeppGain.gain.setTargetAtTime(0.05, now + 0.01, 0.04);
    this.paramStates.set(zeppGain.gain, { target: 0.05, time: now + 0.01 });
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

  private setupSpruceGooseAudio(ctx: AudioContext, dest: AudioNode): void {
    const now = ctx.currentTime;
    const panner = ctx.createStereoPanner();
    panner.pan.value = 0;
    panner.connect(dest);
    this.sprucePanner = panner;

    // 8-engine Pratt & Whitney R-4360 Wasp Major radial roar (beating twin sawtooth + deep sub + blade-pass chop)
    const oscA = ctx.createOscillator();
    oscA.type = 'sawtooth';
    oscA.frequency.value = 42;
    this.spruceOscA = oscA;

    const oscB = ctx.createOscillator();
    oscB.type = 'triangle';
    oscB.frequency.value = 64.5; // slight detune creates authentic multi-engine syncopated prop beat
    this.spruceOscB = oscB;

    const oscSub = ctx.createOscillator();
    oscSub.type = 'sine';
    oscSub.frequency.value = 28;
    this.spruceOscSub = oscSub;

    const engFilter = ctx.createBiquadFilter();
    engFilter.type = 'lowpass';
    engFilter.frequency.value = 110;
    engFilter.Q.value = 1.4;
    this.spruceEngineFilter = engFilter;

    const bladeLfo = ctx.createOscillator();
    bladeLfo.frequency.value = 7.5;
    const bladeDepth = ctx.createGain();
    bladeDepth.gain.value = 34;
    bladeLfo.connect(bladeDepth);
    bladeDepth.connect(engFilter.frequency);
    this.spruceBladeLfo = bladeLfo;

    const engGain = ctx.createGain();
    engGain.gain.value = 0;
    engGain.gain.setValueAtTime(0, now);
    this.paramStates.set(engGain.gain, { target: 0, time: now });
    this.spruceEngineGain = engGain;

    oscA.connect(engFilter);
    oscB.connect(engFilter);
    oscSub.connect(engFilter);
    engFilter.connect(engGain);
    engGain.connect(panner);

    oscA.start();
    oscB.start();
    oscSub.start();
    bladeLfo.start();

    // Harbor water planing spray & foaming wake noise (seamless crossfaded buffer)
    let last = 0;
    const wakeBuf = this.createSeamlessLoopBuffer(ctx, 2, () => {
      const w = Math.random() * 2 - 1;
      last = last * 0.68 + w * 0.32;
      return last * 0.35;
    });

    const wakeSrc = ctx.createBufferSource();
    wakeSrc.buffer = wakeBuf;
    wakeSrc.loop = true;

    const wakeFilter = ctx.createBiquadFilter();
    wakeFilter.type = 'bandpass';
    wakeFilter.frequency.value = 640;
    wakeFilter.Q.value = 0.85;
    this.spruceWakeFilter = wakeFilter;

    const wakeGain = ctx.createGain();
    wakeGain.gain.value = 0;
    wakeGain.gain.setValueAtTime(0, now);
    this.paramStates.set(wakeGain.gain, { target: 0, time: now });
    this.spruceWakeGain = wakeGain;

    wakeSrc.connect(wakeFilter);
    wakeFilter.connect(wakeGain);
    wakeGain.connect(panner);
    wakeSrc.start();
  }

  private startSoundtrackLoops(): void {
    if (this.isAudioRunning()) {
      this.hasTriggeredInitialPad = true;
      this.triggerPadChord();
    }
    this.padTimer = window.setInterval(() => {
      if (this.isAudioRunning()) {
        this.hasTriggeredInitialPad = true;
        this.triggerPadChord();
      }
    }, 8200);

    this.musicTimer = window.setInterval(() => {
      if (this.isAudioRunning() && Math.random() > 0.28) {
        this.triggerMelodicNote();
      }
    }, 1850);
  }

  private triggerPadChord(): void {
    if (!this.isAudioRunning() || !this.ctx || !this.musicGain || this.muted) return;
    const startTime = this.ctx.currentTime + SCHEDULE_LOOKAHEAD_SEC;
    const chord = this.chords[this.chordIndex % this.chords.length];
    this.chordIndex++;

    // Pick 3 soft voices from the chord for a warm vinyl-filtered pad swell
    const picks = [chord[0], chord[1], chord[3]];
    picks.forEach((freq, i) => {
      if (!this.ctx || !this.musicGain) return;
      const osc = this.ctx.createOscillator();
      osc.type = i === 0 ? 'triangle' : 'sine';
      const targetFreq = freq * 0.5;
      const detune = (Math.random() - 0.5) * 8;
      osc.frequency.value = targetFreq;
      osc.frequency.setValueAtTime(targetFreq, startTime);
      // Slight vintage tape drift
      osc.detune.value = detune;
      osc.detune.setValueAtTime(detune, startTime);

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 460;

      const env = this.ctx.createGain();
      env.gain.value = 0;
      env.gain.setValueAtTime(0, startTime);
      env.gain.linearRampToValueAtTime(0.085, startTime + 2.6);
      env.gain.linearRampToValueAtTime(0.06, startTime + 5.8);
      env.gain.exponentialRampToValueAtTime(0.0001, startTime + 8.6);
      env.gain.linearRampToValueAtTime(0, startTime + 8.63);

      osc.connect(filter);
      filter.connect(env);
      env.connect(this.musicGain);

      this.disconnectOnEnded(osc, [osc, filter, env]);
      osc.start(startTime);
      osc.stop(startTime + 8.75);
    });
  }

  private triggerMelodicNote(): void {
    if (!this.isAudioRunning() || !this.ctx || !this.musicGain || this.muted) return;
    const startTime = this.ctx.currentTime + SCHEDULE_LOOKAHEAD_SEC;
    const chord = this.chords[(this.chordIndex - 1 + this.chords.length) % this.chords.length];
    const freq = chord[Math.floor(Math.random() * chord.length)] * (Math.random() > 0.65 ? 2 : 1);

    // Muffled upright piano / celesta harmonic tone
    const osc1 = this.ctx.createOscillator();
    osc1.type = 'triangle';
    osc1.frequency.value = freq;
    osc1.frequency.setValueAtTime(freq, startTime);

    const osc2 = this.ctx.createOscillator();
    osc2.type = 'sine';
    osc2.frequency.value = freq * 2;
    osc2.frequency.setValueAtTime(freq * 2, startTime);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 1150;
    filter.frequency.setValueAtTime(1150, startTime);
    filter.frequency.exponentialRampToValueAtTime(320, startTime + 2.4);

    const env = this.ctx.createGain();
    env.gain.value = 0;
    env.gain.setValueAtTime(0, startTime);
    env.gain.linearRampToValueAtTime(0.075, startTime + 0.035);
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + 3.2);
    env.gain.linearRampToValueAtTime(0, startTime + 3.225);

    const hGain = this.ctx.createGain();
    hGain.gain.value = 0.25;

    osc1.connect(filter);
    osc2.connect(hGain);
    hGain.connect(filter);
    filter.connect(env);
    env.connect(this.musicGain);

    this.disconnectOnEnded(osc1, [osc1, osc2, hGain, filter, env]);
    osc1.start(startTime);
    osc2.start(startTime);
    osc1.stop(startTime + 3.35);
    osc2.stop(startTime + 3.35);
  }

  private setupTitanicPiano(ctx: AudioContext, master: GainNode): void {
    const now = ctx.currentTime;
    const bus = ctx.createGain();
    bus.gain.value = 1.0;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 1800;
    filter.Q.value = 0.65;

    const panner = ctx.createStereoPanner();
    panner.pan.value = 0;

    const pianoMaster = ctx.createGain();
    pianoMaster.gain.value = 0;
    pianoMaster.gain.setValueAtTime(0, now);
    this.paramStates.set(pianoMaster.gain, { target: 0, time: now });

    bus.connect(filter);
    filter.connect(panner);
    panner.connect(pianoMaster);
    pianoMaster.connect(master);

    // Subtle smoky lounge tape-slap ambience inside the Titanic ballroom / A-Deck bar
    if (typeof ctx.createDelay === 'function') {
      const delay = ctx.createDelay(1.0);
      delay.delayTime.value = 0.28;

      const delayFilter = ctx.createBiquadFilter();
      delayFilter.type = 'lowpass';
      delayFilter.frequency.value = 1450;

      const delayFb = ctx.createGain();
      delayFb.gain.value = 0.24;

      const delayWet = ctx.createGain();
      delayWet.gain.value = 0.26;

      bus.connect(delay);
      delay.connect(delayFilter);
      delayFilter.connect(delayFb);
      delayFb.connect(delay);
      delayFilter.connect(delayWet);
      delayWet.connect(filter);
    }

    this.pianoBusGain = bus;
    this.pianoFilter = filter;
    this.pianoPanner = panner;
    this.pianoMasterGain = pianoMaster;
  }

  private triggerPianoBarNote(note: PianoBarNote, delaySec = 0): void {
    if (!this.isAudioRunning() || !this.ctx || !this.pianoBusGain || this.muted) return;
    const startTime = this.ctx.currentTime + SCHEDULE_LOOKAHEAD_SEC + Math.max(0, delaySec);
    const freq = 440 * Math.pow(2, (note.midi - 69) / 12);
    const durSec = Math.max(0.45, note.dur * PIANO_BEAT_SEC);

    const osc1 = this.ctx.createOscillator();
    osc1.type = 'triangle';
    const detune = (note.hand === 'L' ? -2.2 : 1.8) + (Math.random() - 0.5) * 3.5;
    osc1.frequency.value = freq;
    osc1.frequency.setValueAtTime(freq, startTime);
    osc1.detune.value = detune;
    osc1.detune.setValueAtTime(detune, startTime);

    const osc2 = this.ctx.createOscillator();
    osc2.type = 'sine';
    osc2.frequency.value = freq * 2;
    osc2.frequency.setValueAtTime(freq * 2, startTime);

    const osc3 = this.ctx.createOscillator();
    osc3.type = 'sine';
    osc3.frequency.value = freq * 3;
    osc3.frequency.setValueAtTime(freq * 3, startTime);

    const h2Gain = this.ctx.createGain();
    h2Gain.gain.value = 0.22 + note.vel * 0.14;

    const h3Gain = this.ctx.createGain();
    h3Gain.gain.value = 0.08 * note.vel;

    const noteFilter = this.ctx.createBiquadFilter();
    noteFilter.type = 'lowpass';
    const peakCutoff = Math.min(4800, freq * (3.0 + note.vel * 2.4));
    const tailCutoff = Math.max(260, freq * 1.35);
    noteFilter.frequency.value = peakCutoff;
    noteFilter.frequency.setValueAtTime(peakCutoff, startTime);
    noteFilter.frequency.exponentialRampToValueAtTime(
      tailCutoff,
      startTime + durSec * 0.72
    );

    const peakGain = (note.hand === 'L' ? 0.13 : 0.16) * note.vel;
    const env = this.ctx.createGain();
    env.gain.value = 0;
    env.gain.setValueAtTime(0, startTime);
    env.gain.linearRampToValueAtTime(peakGain, startTime + 0.018);
    env.gain.linearRampToValueAtTime(
      peakGain * 0.54,
      startTime + Math.min(0.24, durSec * 0.35)
    );
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + durSec);
    env.gain.linearRampToValueAtTime(0, startTime + durSec + 0.02);

    osc1.connect(noteFilter);
    osc2.connect(h2Gain);
    h2Gain.connect(noteFilter);
    osc3.connect(h3Gain);
    h3Gain.connect(noteFilter);
    noteFilter.connect(env);
    env.connect(this.pianoBusGain);

    const stopTime = startTime + durSec + 0.08;
    this.disconnectOnEnded(osc1, [osc1, osc2, osc3, h2Gain, h3Gain, noteFilter, env]);
    osc1.start(startTime);
    osc2.start(startTime);
    osc3.start(startTime);
    osc1.stop(stopTime);
    osc2.stop(stopTime);
    osc3.stop(stopTime);
  }

  private schedulePianoBarBar(barIdx: number, beatOffsetSec = 0): void {
    const bar = PIANO_BAR_BARS[barIdx % PIANO_BAR_BARS.length];
    if (!bar) return;
    for (const note of bar) {
      const delaySec = Math.max(0, note.beat * PIANO_BEAT_SEC - beatOffsetSec);
      this.triggerPianoBarNote(note, delaySec);
    }
  }

  public getTitanicPianoState(): {
    active: boolean;
    barIndex: number;
    cycleCount: number;
    beatClock: number;
    awayTimer: number;
    proximity: number;
    pan: number;
    masterGain: number;
    filterCutoff: number;
  } {
    return {
      active: this.pianoBarActive,
      barIndex: this.pianoBarIndex,
      cycleCount: this.pianoCycleCount,
      beatClock: this.pianoBeatClock,
      awayTimer: this.pianoAwayTimer,
      proximity: this.pianoProximity,
      pan: this.pianoPan,
      masterGain: this.pianoMasterGain?.gain.value ?? 0,
      filterCutoff: this.pianoFilter?.frequency.value ?? 0,
    };
  }

  private setupChurchOrgan(ctx: AudioContext, master: GainNode): void {
    const now = ctx.currentTime;
    const bus = ctx.createGain();
    bus.gain.value = 1.0;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 2200;
    filter.Q.value = 0.7;

    const panner = ctx.createStereoPanner();
    panner.pan.value = 0;

    const organMaster = ctx.createGain();
    organMaster.gain.value = 0;
    organMaster.gain.setValueAtTime(0, now);
    this.paramStates.set(organMaster.gain, { target: 0, time: now });

    bus.connect(filter);
    filter.connect(panner);
    panner.connect(organMaster);
    organMaster.connect(master);

    // Dual-tap damped sanctuary reverb simulating the vaulted timber & plaster church acoustics
    if (typeof ctx.createDelay === 'function') {
      const tapConfigs = [
        { time: 0.19, cutoff: 1650, fb: 0.36, wet: 0.30 },
        { time: 0.33, cutoff: 1220, fb: 0.34, wet: 0.28 },
      ];
      for (const cfg of tapConfigs) {
        const delay = ctx.createDelay(1.0);
        delay.delayTime.value = cfg.time;

        const dFilter = ctx.createBiquadFilter();
        dFilter.type = 'lowpass';
        dFilter.frequency.value = cfg.cutoff;

        const dFb = ctx.createGain();
        dFb.gain.value = cfg.fb;

        const dWet = ctx.createGain();
        dWet.gain.value = cfg.wet;

        bus.connect(delay);
        delay.connect(dFilter);
        dFilter.connect(dFb);
        dFb.connect(delay);
        dFilter.connect(dWet);
        dWet.connect(filter);
      }
    }

    this.organBusGain = bus;
    this.organFilter = filter;
    this.organPanner = panner;
    this.organMasterGain = organMaster;
  }

  private releaseActiveOrganVoices(fadeSec = 0.18): void {
    if (!this.ctx || this.activeOrganVoices.length === 0) return;
    const now = this.ctx.currentTime;
    const releaseStart = now + 0.01;
    const safeFade = Math.max(0.02, fadeSec);
    for (let i = 0; i < this.activeOrganVoices.length; i++) {
      const v = this.activeOrganVoices[i];
      if (v.released || v.endTime <= releaseStart) continue;
      v.released = true;
      try {
        // Dedicated releaseGain has no prior automation events, so ramping 1 -> 0 is click-free on every browser
        v.releaseGain.gain.setValueAtTime(1.0, releaseStart);
        v.releaseGain.gain.linearRampToValueAtTime(0, releaseStart + safeFade);
        const stopAt = Math.min(v.endTime, releaseStart + safeFade + 0.04);
        for (let oi = 0; oi < v.oscs.length; oi++) {
          v.oscs[oi].stop(stopAt);
        }
      } catch {
        // Ignore already-stopped oscillators
      }
    }
    this.activeOrganVoices.length = 0;
  }

  private triggerChurchOrganChord(chordIdx: number, minorMode: boolean): void {
    if (!this.isAudioRunning() || !this.ctx || !this.organBusGain || this.muted) return;
    const startTime = this.ctx.currentTime + SCHEDULE_LOOKAHEAD_SEC;

    // Cleanly crossfade out any still-sounding pipes so chords switch like real wind-chests
    this.releaseActiveOrganVoices(0.16);

    const table = minorMode ? CHURCH_ORGAN_MINOR_CHORDS : CHURCH_ORGAN_MAJOR_CHORDS;
    const spec = table[chordIdx % table.length];
    if (!spec) return;

    const holdSec = CHURCH_ORGAN_CHORD_SEC + 0.18;
    const attackSec = 0.14;
    const releaseSec = 0.36;
    const endTime = startTime + holdSec + releaseSec + 0.08;

    const voiceGains = [0.16, 0.11, 0.11, 0.13]; // [Bass, Tenor, Alto, Soprano]

    for (let vi = 0; vi < spec.notes.length; vi++) {
      const midi = spec.notes[vi];
      const freq = 440 * Math.pow(2, (midi - 69) / 12);

      // 8' Principal (warm sawtooth) + 8' Gedackt Flute (detuned triangle) + 16' Bourdon (bass) / 4' Octave (upper)
      const oscPrincipal = this.ctx.createOscillator();
      oscPrincipal.type = 'sawtooth';
      const pDetune = vi % 2 === 0 ? -2.1 : 2.1;
      oscPrincipal.frequency.value = freq;
      oscPrincipal.frequency.setValueAtTime(freq, startTime);
      oscPrincipal.detune.value = pDetune;
      oscPrincipal.detune.setValueAtTime(pDetune, startTime);

      const oscFlute = this.ctx.createOscillator();
      oscFlute.type = 'triangle';
      const fDetune = vi % 2 === 0 ? 2.6 : -2.6;
      oscFlute.frequency.value = freq;
      oscFlute.frequency.setValueAtTime(freq, startTime);
      oscFlute.detune.value = fDetune;
      oscFlute.detune.setValueAtTime(fDetune, startTime);

      const oscRank = this.ctx.createOscillator();
      oscRank.type = 'sine';
      const rankFreq = vi === 0 ? freq * 0.5 : freq * 2.0;
      oscRank.frequency.value = rankFreq;
      oscRank.frequency.setValueAtTime(rankFreq, startTime);

      const principalGain = this.ctx.createGain();
      principalGain.gain.value = minorMode ? 0.52 : 0.60;

      const fluteGain = this.ctx.createGain();
      fluteGain.gain.value = 0.55;

      const rankGain = this.ctx.createGain();
      rankGain.gain.value = vi === 0 ? (minorMode ? 0.62 : 0.45) : (minorMode ? 0.20 : 0.32);

      const voiceFilter = this.ctx.createBiquadFilter();
      voiceFilter.type = 'lowpass';
      const cutoffMult = minorMode ? 2.3 : 3.3;
      const cutoffHz = Math.min(3400, Math.max(360, freq * cutoffMult));
      voiceFilter.frequency.value = cutoffHz;
      voiceFilter.frequency.setValueAtTime(cutoffHz, startTime);
      voiceFilter.Q.value = 0.7;

      const peak = voiceGains[vi];
      const env = this.ctx.createGain();
      env.gain.value = 0;
      env.gain.setValueAtTime(0, startTime);
      env.gain.linearRampToValueAtTime(peak, startTime + attackSec);
      env.gain.linearRampToValueAtTime(peak * 0.94, startTime + holdSec);
      env.gain.exponentialRampToValueAtTime(0.0001, startTime + holdSec + releaseSec);
      env.gain.linearRampToValueAtTime(0, startTime + holdSec + releaseSec + 0.02);

      const releaseGain = this.ctx.createGain();
      releaseGain.gain.value = 1.0;

      oscPrincipal.connect(principalGain);
      principalGain.connect(voiceFilter);
      oscFlute.connect(fluteGain);
      fluteGain.connect(voiceFilter);
      oscRank.connect(rankGain);
      rankGain.connect(voiceFilter);
      voiceFilter.connect(env);
      env.connect(releaseGain);
      releaseGain.connect(this.organBusGain);

      this.disconnectOnEnded(oscPrincipal, [
        oscPrincipal,
        oscFlute,
        oscRank,
        principalGain,
        fluteGain,
        rankGain,
        voiceFilter,
        env,
        releaseGain,
      ]);

      oscPrincipal.start(startTime);
      oscFlute.start(startTime);
      oscRank.start(startTime);
      oscPrincipal.stop(endTime);
      oscFlute.stop(endTime);
      oscRank.stop(endTime);

      this.activeOrganVoices.push({
        oscs: [oscPrincipal, oscFlute, oscRank],
        releaseGain,
        endTime,
        released: false,
      });
    }
  }

  private triggerChurchOrganMelodyNote(midi: number, minorMode: boolean): void {
    if (!this.isAudioRunning() || !this.ctx || !this.organBusGain || this.muted) return;
    const startTime = this.ctx.currentTime + SCHEDULE_LOOKAHEAD_SEC;
    const freq = 440 * Math.pow(2, (midi - 69) / 12);
    const durSec = CHURCH_ORGAN_CHORD_SEC * 0.48;
    const endTime = startTime + durSec + 0.36;

    const osc1 = this.ctx.createOscillator();
    osc1.type = 'triangle';
    osc1.frequency.value = freq;
    osc1.frequency.setValueAtTime(freq, startTime);

    const osc2 = this.ctx.createOscillator();
    osc2.type = 'sine';
    osc2.frequency.value = freq * 2.0;
    osc2.frequency.setValueAtTime(freq * 2.0, startTime);

    const h2Gain = this.ctx.createGain();
    h2Gain.gain.value = minorMode ? 0.24 : 0.36;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    const cutoffHz = minorMode ? 1500 : 2400;
    filter.frequency.value = cutoffHz;
    filter.frequency.setValueAtTime(cutoffHz, startTime);

    const env = this.ctx.createGain();
    env.gain.value = 0;
    env.gain.setValueAtTime(0, startTime);
    env.gain.linearRampToValueAtTime(0.095, startTime + 0.11);
    env.gain.linearRampToValueAtTime(0.085, startTime + durSec);
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + durSec + 0.28);
    env.gain.linearRampToValueAtTime(0, startTime + durSec + 0.30);

    const releaseGain = this.ctx.createGain();
    releaseGain.gain.value = 1.0;

    osc1.connect(filter);
    osc2.connect(h2Gain);
    h2Gain.connect(filter);
    filter.connect(env);
    env.connect(releaseGain);
    releaseGain.connect(this.organBusGain);

    this.disconnectOnEnded(osc1, [osc1, osc2, h2Gain, filter, env, releaseGain]);
    osc1.start(startTime);
    osc2.start(startTime);
    osc1.stop(endTime);
    osc2.stop(endTime);

    this.activeOrganVoices.push({
      oscs: [osc1, osc2],
      releaseGain,
      endTime,
      released: false,
    });
  }

  public getChurchOrganState(): {
    active: boolean;
    minorMode: boolean;
    chordIndex: number;
    proximity: number;
    pan: number;
    masterGain: number;
  } {
    return {
      active: this.organActive,
      minorMode: this.organMinorMode,
      chordIndex: this.organChordIndex,
      proximity: this.organProximity,
      pan: this.organPan,
      masterGain: this.organMasterGain?.gain.value ?? 0,
    };
  }

  public updateSpatial(
    elevationFactor: number,
    pan: number,
    speed: number,
    delta: number,
    undergroundFactor = 0,
    trainIntensity = 0,
    trainPan = 0,
    clackIntensity = 0,
    isNearestElevated = false,
    curveSqueal = 0,
    curveGrind = 0,
    curvePan = 0,
    curvePitchFactor = 0.5,
    curveIsElevated = false,
    pianoProximity = 0,
    pianoPan = 0,
    organProximity = 0,
    organPan = 0,
    organLightsOut = false,
    organInsideChurch = false
  ): void {
    if (!this.isAudioRunning() || !this.ctx || !this.started) return;
    if (!this.hasTriggeredInitialPad) {
      this.hasTriggeredInitialPad = true;
      this.triggerPadChord();
    }
    const now = this.ctx.currentTime;
    const safeDelta = Math.min(Math.max(delta, 0), 0.25);

    const surfaceScale = 1 - undergroundFactor * 0.82;

    const clampedProx = Math.min(1, Math.max(0, pianoProximity));
    const clampedPianoPan = Math.min(1, Math.max(-1, pianoPan));
    this.pianoProximity = clampedProx;
    this.pianoPan = clampedPianoPan;

    const clampedOrganProx = Math.min(1, Math.max(0, organProximity));
    const clampedOrganPan = Math.min(1, Math.max(-1, organPan));
    this.organProximity = clampedOrganProx;
    this.organPan = clampedOrganPan;

    if (this.musicGain) {
      const duckFactor = Math.max(clampedProx * 0.78, clampedOrganProx * 0.92);
      const targetMusicGain = 0.48 * (1 - duckFactor);
      this.smoothParam(this.musicGain.gain, targetMusicGain, now, 0.35, 3e-4);
    }

    if (this.pianoMasterGain && this.pianoFilter && this.pianoPanner) {
      const easedProx = clampedProx * (0.45 + 0.55 * clampedProx);
      const targetPianoGain = clampedProx > 0.005 ? easedProx * 0.62 : 0;
      const targetCutoff = 520 + clampedProx * 3900;
      this.smoothParam(this.pianoMasterGain.gain, targetPianoGain, now, 0.22, 2e-4);
      this.smoothParam(this.pianoFilter.frequency, targetCutoff, now, 0.25, 2.0);
      this.smoothParam(this.pianoPanner.pan, clampedPianoPan, now, 0.14, 0.005);
    }

    if (clampedProx > 0.02) {
      this.pianoAwayTimer = 0;
      if (!this.pianoBarActive) {
        this.pianoBarActive = true;
        this.pianoBeatClock = 0;
        this.schedulePianoBarBar(this.pianoBarIndex, 0);
      } else {
        this.pianoBeatClock += safeDelta / PIANO_BEAT_SEC;
        while (this.pianoBeatClock >= PIANO_BAR_BEATS) {
          this.pianoBeatClock -= PIANO_BAR_BEATS;
          this.pianoBarIndex = (this.pianoBarIndex + 1) % PIANO_BAR_BARS.length;
          if (this.pianoBarIndex === 0) {
            this.pianoCycleCount += 1;
          }
          this.schedulePianoBarBar(this.pianoBarIndex, 0);
        }
      }
    } else if (this.pianoBarActive) {
      this.pianoAwayTimer += safeDelta;
      if (this.pianoAwayTimer >= 8.0) {
        this.pianoBarActive = false;
        this.pianoBarIndex = 0;
        this.pianoCycleCount = 0;
        this.pianoBeatClock = 0;
        this.pianoAwayTimer = 0;
      }
    }

    // Spatial Country Church Pipe Organ (sacred major hymn when lit -> haunting minor chords when lights go out!)
    if (this.organModeSwitchCooldown > 0) {
      this.organModeSwitchCooldown = Math.max(0, this.organModeSwitchCooldown - safeDelta);
    }
    if (this.organMasterGain && this.organFilter && this.organPanner) {
      const easedOrganProx = clampedOrganProx * (0.45 + 0.55 * clampedOrganProx);
      const targetOrganGain = clampedOrganProx > 0.005 ? easedOrganProx * 0.68 : 0;
      const baseCutoff = organInsideChurch
        ? (this.organMinorMode ? 1480 : 2650)
        : 420 + clampedOrganProx * 1250;
      this.smoothParam(this.organMasterGain.gain, targetOrganGain, now, 0.20, 2e-4);
      this.smoothParam(this.organFilter.frequency, baseCutoff, now, 0.18, 2.0);
      this.smoothParam(this.organPanner.pan, clampedOrganPan, now, 0.14, 0.005);
    }

    if (clampedOrganProx > 0.015) {
      this.organAwayTimer = 0;
      if (!this.organActive) {
        this.organActive = true;
        this.organMinorMode = organLightsOut;
        this.organModeSwitchCooldown = 0.75;
        this.organChordClock = 0;
        this.organOrnamentPlayed = false;
        this.triggerChurchOrganChord(this.organChordIndex, this.organMinorMode);
      } else if (organLightsOut !== this.organMinorMode && this.organModeSwitchCooldown <= 0) {
        // Immediate harmonic shift on blackout onset/recovery, debounced across the 0.65s sputter window
        this.organMinorMode = organLightsOut;
        this.organModeSwitchCooldown = 0.75;
        this.organChordClock = 0;
        this.organOrnamentPlayed = false;
        this.triggerChurchOrganChord(this.organChordIndex, this.organMinorMode);
      } else {
        this.organChordClock += safeDelta;
        if (!this.organOrnamentPlayed && this.organChordClock >= CHURCH_ORGAN_CHORD_SEC * 0.5) {
          this.organOrnamentPlayed = true;
          const table = this.organMinorMode ? CHURCH_ORGAN_MINOR_CHORDS : CHURCH_ORGAN_MAJOR_CHORDS;
          const spec = table[this.organChordIndex % table.length];
          if (spec) {
            this.triggerChurchOrganMelodyNote(spec.ornament, this.organMinorMode);
          }
        }
        if (this.organChordClock >= CHURCH_ORGAN_CHORD_SEC) {
          this.organChordClock -= CHURCH_ORGAN_CHORD_SEC;
          this.organChordIndex = (this.organChordIndex + 1) % CHURCH_ORGAN_MAJOR_CHORDS.length;
          this.organOrnamentPlayed = false;
          this.triggerChurchOrganChord(this.organChordIndex, this.organMinorMode);
        }
      }
    } else if (this.organActive) {
      this.organAwayTimer += safeDelta;
      if (this.organAwayTimer >= 1.2) {
        this.releaseActiveOrganVoices(0.35);
      }
      if (this.organAwayTimer >= 5.0) {
        this.organActive = false;
        this.organModeSwitchCooldown = 0;
        this.organChordIndex = 0;
        this.organChordClock = 0;
        this.organOrnamentPlayed = false;
        this.organAwayTimer = 0;
      }
    }

    if (this.zeppGain && this.zeppFilter && this.zeppPanner) {
      const targetGain = (0.04 + elevationFactor * 0.28) * surfaceScale;
      const targetCutoff = 72 + elevationFactor * 115;
      this.smoothParam(this.zeppGain.gain, targetGain, now, 0.25, 2e-4);
      this.smoothParam(this.zeppFilter.frequency, targetCutoff, now, 0.25, 0.4);
      this.smoothParam(this.zeppPanner.pan, Math.min(1, Math.max(-1, pan)), now, 0.2, 0.005);
    }

    if (this.windFilter && this.windGain) {
      // Subtle wind rush increase while briskly walking, dampened underground
      this.smoothParam(this.windFilter.Q, 1.5 + Math.min(speed / 8, 1.0), now, 0.3, 0.01);
      this.smoothParam(this.windGain.gain, 0.42 * surfaceScale, now, 0.25, 3e-4);
    }

    const trainOpenness = isNearestElevated
      ? 1 - undergroundFactor * 0.8
      : 0.14 + undergroundFactor * 0.86;

    if (this.trainGain && this.trainFilter && this.trainPanner) {
      // Same-altitude trains roar vividly; through-earth/street separations hear muffled subterranean bass
      const targetTrainGain =
        trainIntensity > 0.003 ? trainIntensity * (0.12 + trainOpenness * 0.36) : 0;
      const targetTrainCutoff = 115 + trainIntensity * (85 + trainOpenness * 680);
      this.smoothParam(this.trainGain.gain, targetTrainGain, now, 0.12, 2e-4);
      this.smoothParam(this.trainFilter.frequency, targetTrainCutoff, now, 0.14, 1.0);
      this.smoothParam(this.trainPanner.pan, Math.min(1, Math.max(-1, trainPan)), now, 0.1, 0.005);
    }

    // Rhythmic steel rail-joint clack-clack when a train passes nearby in the same acoustic space
    if (clackIntensity > 0.15 && trainOpenness > 0.45) {
      this.clackAccum += safeDelta * (4.4 + clackIntensity * 2.2);
      if (this.clackAccum >= 1) {
        this.clackAccum = 0;
        this.playRailClack(clackIntensity, trainPan);
      }
    } else {
      this.clackAccum = 0.5;
    }

    // Steel wheel-flange squealing & grinding on curved/loop subway and elevated monorail tracks
    this.curveModPhase += safeDelta;
    const tMod = this.curveModPhase;
    const rawSlip =
      0.52 +
      0.32 * Math.sin(tMod * 2.3) +
      0.24 * Math.sin(tMod * 6.1) +
      0.16 * Math.cos(tMod * 11.7);
    const slipWave = 0.42 + 0.58 * Math.min(1, Math.max(0, rawSlip));
    const pitchDrift = Math.sin(tMod * 1.4) * 55 + Math.sin(tMod * 4.3) * 24;

    const curveOpenness = curveIsElevated
      ? 1 - undergroundFactor * 0.85
      : 0.14 + undergroundFactor * 0.86;
    const squealOpenness = curveIsElevated
      ? 1 - undergroundFactor * 0.92
      : 0.05 + undergroundFactor * 0.95;

    if (this.grindGain && this.grindLowFilter && this.grindMidFilter && this.curvePanner) {
      const targetGrindGain = curveGrind > 0.003 ? curveGrind * 0.24 * curveOpenness : 0;
      this.smoothParam(this.grindGain.gain, targetGrindGain, now, 0.08, 2e-4);
      if (targetGrindGain > 0 || curveSqueal > 0.003) {
        this.smoothParam(this.grindLowFilter.frequency, 290 + curvePitchFactor * 170, now, 0.1, 1.0);
        this.smoothParam(
          this.grindMidFilter.frequency,
          (860 + curvePitchFactor * 540) * (0.35 + 0.65 * curveOpenness),
          now,
          0.1,
          2.0
        );
        this.smoothParam(this.curvePanner.pan, Math.min(1, Math.max(-1, curvePan)), now, 0.09, 0.005);
      }
    }

    if (
      this.squealGain &&
      this.squealNoiseFilter &&
      this.squealToneFilter &&
      this.squealOscA &&
      this.squealOscB
    ) {
      const targetSquealGain =
        curveSqueal > 0.003 ? curveSqueal * 0.085 * squealOpenness * slipWave : 0;
      this.smoothParam(this.squealGain.gain, targetSquealGain, now, 0.06, 1.5e-4);
      if (targetSquealGain > 0) {
        const baseNoiseFreq = 1850 + curvePitchFactor * 980 + pitchDrift;
        const baseOscFreq = 1880 + curvePitchFactor * 680 + pitchDrift;
        this.smoothParam(this.squealNoiseFilter.frequency, baseNoiseFreq, now, 0.08, 3.0);
        this.smoothParam(this.squealToneFilter.frequency, baseNoiseFreq + 90, now, 0.08, 3.0);
        this.smoothParam(this.squealOscA.frequency, baseOscFreq, now, 0.08, 2.0);
        this.smoothParam(
          this.squealOscB.frequency,
          (1880 + curvePitchFactor * 680) * 1.465 - pitchDrift * 0.6,
          now,
          0.08,
          2.0
        );
      }
    }

    // Footstep cadence synced with movement speed
    if (speed > 0.8) {
      this.stepAccum += safeDelta * (speed * 0.36);
      if (this.stepAccum >= 1) {
        this.stepAccum = 0;
        this.playFootstep();
      }
    } else {
      this.stepAccum = 0.65;
    }
  }

  public updateTruckAudio(
    engineIntensity: number,
    engineRpm: number,
    engineLurch: number,
    enginePan: number,
    brakeSqueal: number,
    brakePan: number,
    undergroundFactor = 0
  ): void {
    const surfaceScale = Math.max(0.05, 1 - undergroundFactor * 0.88);
    const clampedEng = Math.min(1, Math.max(0, engineIntensity)) * surfaceScale;
    const clampedRpm = Math.min(1, Math.max(0, engineRpm));
    const clampedLurch = Math.min(1, Math.max(0, engineLurch));
    const clampedBrk = Math.min(1, Math.max(0, brakeSqueal)) * surfaceScale;
    this.lastTruckEngineIntensity = clampedEng;
    this.lastTruckBrakeSqueal = clampedBrk;

    if (!this.isAudioRunning() || !this.ctx || !this.started) return;
    const now = this.ctx.currentTime;

    if (
      this.truckEngineGain &&
      this.truckEngineFilter &&
      this.truckEngineOscA &&
      this.truckEngineOscB &&
      this.truckChugLfo &&
      this.truckEnginePanner
    ) {
      const targetGain =
        clampedEng > 0.003 ? clampedEng * 0.24 * (0.75 + clampedLurch * 0.45) : 0;
      this.smoothParam(this.truckEngineGain.gain, targetGain, now, 0.08, 2e-4);
      if (targetGain > 0) {
        const baseHz = 34 + clampedRpm * 46 - clampedLurch * 6;
        this.smoothParam(
          this.truckEngineFilter.frequency,
          135 + clampedRpm * 240 + clampedLurch * 90,
          now,
          0.09,
          1.0
        );
        this.smoothParam(this.truckEngineOscA.frequency, baseHz, now, 0.06, 0.2);
        this.smoothParam(this.truckEngineOscB.frequency, baseHz * 2.0, now, 0.06, 0.3);
        this.smoothParam(this.truckChugLfo.frequency, 8.0 + clampedRpm * 11.5, now, 0.1, 0.1);
        this.smoothParam(
          this.truckEnginePanner.pan,
          Math.min(1, Math.max(-1, enginePan)),
          now,
          0.08,
          0.005
        );
      }
    }

    if (
      this.truckBrakeGain &&
      this.truckBrakeNoiseFilter &&
      this.truckBrakeOsc &&
      this.truckBrakePanner
    ) {
      const brkGainVal = clampedBrk > 0.003 ? clampedBrk * 0.095 : 0;
      this.smoothParam(this.truckBrakeGain.gain, brkGainVal, now, 0.045, 1.5e-4);
      if (brkGainVal > 0) {
        const jitter = Math.sin(this.curveModPhase * 17.5) * 90;
        this.smoothParam(
          this.truckBrakeNoiseFilter.frequency,
          1650 + clampedBrk * 520 + jitter,
          now,
          0.08,
          3.0
        );
        this.smoothParam(
          this.truckBrakeOsc.frequency,
          1520 + clampedBrk * 380 - jitter * 0.4,
          now,
          0.08,
          2.0
        );
        this.smoothParam(
          this.truckBrakePanner.pan,
          Math.min(1, Math.max(-1, brakePan)),
          now,
          0.07,
          0.005
        );
      }
    }
  }

  public getTruckAudioDebugState(): { engineIntensity: number; brakeSqueal: number } {
    return {
      engineIntensity: this.lastTruckEngineIntensity,
      brakeSqueal: this.lastTruckBrakeSqueal,
    };
  }

  public updateSpruceGooseAudio(
    proximity: number,
    engineRpm: number,
    powerLoad: number,
    waterSplash: number,
    pan: number,
    playerAboard = false,
    undergroundFactor = 0
  ): void {
    if (!this.isAudioRunning() || !this.ctx || !this.started) return;
    const now = this.ctx.currentTime;
    const surfaceScale = playerAboard ? 1.0 : Math.max(0.04, 1 - undergroundFactor * 0.9);
    const prox = Math.min(1, Math.max(0, proximity)) * surfaceScale;
    const rpm = Math.min(1, Math.max(0, engineRpm));
    const load = Math.min(1, Math.max(0, powerLoad));
    const splash = Math.min(1, Math.max(0, waterSplash));

    if (
      this.spruceEngineGain &&
      this.spruceEngineFilter &&
      this.spruceOscA &&
      this.spruceOscB &&
      this.spruceOscSub &&
      this.spruceBladeLfo &&
      this.sprucePanner
    ) {
      // Aboard the cabin: rich muted bass resonance through birch hull; outside: brighter open-air prop roar
      const engLevel = rpm > 0.01 && prox > 0.003 ? prox * (0.04 + rpm * 0.14 + load * 0.11) : 0;
      const targetGain = engLevel * (playerAboard ? 0.78 : 1.0);
      this.smoothParam(this.spruceEngineGain.gain, targetGain, now, 0.14, 2e-4);
      if (targetGain > 0 || prox * splash > 0.003) {
        const baseHz = 28 + rpm * 44 + load * 12;
        const cutoff = playerAboard
          ? 110 + rpm * 160 + load * 95
          : 150 + rpm * 290 + load * 165;
        this.smoothParam(this.spruceEngineFilter.frequency, cutoff, now, 0.14, 1.0);
        this.smoothParam(this.spruceOscA.frequency, baseHz, now, 0.1, 0.2);
        this.smoothParam(this.spruceOscB.frequency, baseHz * 1.515, now, 0.1, 0.25);
        this.smoothParam(this.spruceOscSub.frequency, baseHz * 0.5, now, 0.12, 0.15);
        this.smoothParam(this.spruceBladeLfo.frequency, 5.5 + rpm * 14.0, now, 0.12, 0.1);
        this.smoothParam(
          this.sprucePanner.pan,
          playerAboard ? 0 : Math.min(1, Math.max(-1, pan)),
          now,
          0.1,
          0.005
        );
      }
    }

    if (this.spruceWakeGain && this.spruceWakeFilter) {
      const wakeTarget =
        prox * splash > 0.003 ? prox * splash * (playerAboard ? 0.14 : 0.18) : 0;
      this.smoothParam(this.spruceWakeGain.gain, wakeTarget, now, 0.14, 2e-4);
      if (wakeTarget > 0) {
        this.smoothParam(this.spruceWakeFilter.frequency, 420 + splash * 780, now, 0.14, 2.0);
      }
    }
  }

  private playRailClack(intensity: number, pan: number): void {
    if (!this.isAudioRunning() || !this.ctx || !this.ambienceGain || this.muted) return;
    const baseTime = this.ctx.currentTime + SCHEDULE_LOOKAHEAD_SEC;
    const panner = this.ctx.createStereoPanner();
    panner.pan.value = Math.min(1, Math.max(-1, pan));
    panner.connect(this.ambienceGain);

    // Classic double-axle wheel-over-rail-joint clack-clack (0ms and +85ms)
    for (let k = 0; k < 2; k++) {
      const t = baseTime + k * 0.085;
      const startFreq = k === 0 ? 158 : 142;
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.value = startFreq;
      osc.frequency.setValueAtTime(startFreq, t);
      osc.frequency.exponentialRampToValueAtTime(52, t + 0.055);

      const env = this.ctx.createGain();
      env.gain.value = 0;
      env.gain.setValueAtTime(0, t);
      env.gain.linearRampToValueAtTime(0.085 * intensity, t + 0.008);
      env.gain.exponentialRampToValueAtTime(0.0001, t + 0.075);
      env.gain.linearRampToValueAtTime(0, t + 0.088);

      osc.connect(env);
      env.connect(panner);
      this.disconnectOnEnded(osc, k === 1 ? [osc, env, panner] : [osc, env]);
      osc.start(t);
      osc.stop(t + 0.115);
    }
  }

  private playFootstep(): void {
    if (!this.isAudioRunning() || !this.ctx || !this.ambienceGain || this.muted) return;
    const startTime = this.ctx.currentTime + SCHEDULE_LOOKAHEAD_SEC;
    this.stepToggle = !this.stepToggle;

    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    const baseFreq = this.stepToggle ? 92 : 84;
    osc.frequency.value = baseFreq;
    osc.frequency.setValueAtTime(baseFreq, startTime);
    osc.frequency.exponentialRampToValueAtTime(34, startTime + 0.085);

    const env = this.ctx.createGain();
    env.gain.value = 0;
    env.gain.setValueAtTime(0, startTime);
    env.gain.linearRampToValueAtTime(0.07, startTime + 0.012);
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.11);
    env.gain.linearRampToValueAtTime(0, startTime + 0.125);

    osc.connect(env);
    env.connect(this.ambienceGain);
    this.disconnectOnEnded(osc, [osc, env]);
    osc.start(startTime);
    osc.stop(startTime + 0.155);
  }

  public playDiscoveryChime(): void {
    this.initAndStart();
    if (!this.isAudioRunning() || !this.ctx || !this.masterGain || this.muted) return;
    const baseTime = this.ctx.currentTime + SCHEDULE_LOOKAHEAD_SEC;
    const notes = [440, 523.25, 659.25, 880]; // Warm A minor7 archival chime

    notes.forEach((freq, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const t = baseTime + idx * 0.075;
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = freq;
      osc.frequency.setValueAtTime(freq, t);

      const env = this.ctx.createGain();
      env.gain.value = 0;
      env.gain.setValueAtTime(0, t);
      env.gain.linearRampToValueAtTime(0.09, t + 0.02);
      env.gain.exponentialRampToValueAtTime(0.0001, t + 1.9);
      env.gain.linearRampToValueAtTime(0, t + 1.92);

      osc.connect(env);
      env.connect(this.masterGain);
      this.disconnectOnEnded(osc, [osc, env]);
      osc.start(t);
      osc.stop(t + 2.02);
    });
  }

  public playFlashlightClick(): void {
    if (!this.isAudioRunning() || !this.ctx || !this.masterGain || this.muted) return;
    const startTime = this.ctx.currentTime + 0.015;
    const osc = this.ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.value = 920;
    osc.frequency.setValueAtTime(920, startTime);
    osc.frequency.exponentialRampToValueAtTime(240, startTime + 0.03);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 3200;

    const env = this.ctx.createGain();
    env.gain.value = 0;
    env.gain.setValueAtTime(0, startTime);
    env.gain.linearRampToValueAtTime(0.05, startTime + 0.008);
    env.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.038);
    env.gain.linearRampToValueAtTime(0, startTime + 0.05);

    osc.connect(filter);
    filter.connect(env);
    env.connect(this.masterGain);
    this.disconnectOnEnded(osc, [osc, filter, env]);
    osc.start(startTime);
    osc.stop(startTime + 0.075);
  }

  /**
   * Plays a crisp hollow porcelain/plaster mannequin impact burst followed by staggered
   * tumbling clatters on the pavement, scaled by impact speed and stereo panned.
   */
  public playMannequinShatter(impactSpeed = 4.5, pan = 0): void {
    this.initAndStart();
    if (!this.isAudioRunning() || !this.ctx || !this.masterGain || this.muted) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    // Stagger simultaneous multi-mannequin collisions slightly to avoid phase-stacked clipping pops
    const minStart = now + SCHEDULE_LOOKAHEAD_SEC;
    if (this.lastShatterScheduledAt - now > 0.12) return;
    const startTime = Math.max(minStart, this.lastShatterScheduledAt + 0.022);
    this.lastShatterScheduledAt = startTime;

    if (!this.shatterNoiseBuffer) {
      const len = Math.floor(ctx.sampleRate * 0.35);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const ch = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        ch[i] = Math.random() * 2 - 1;
      }
      this.shatterNoiseBuffer = buf;
    }

    const strength = Math.max(0.5, Math.min(1.25, 0.48 + impactSpeed * 0.085));
    const panVal = Math.max(-0.85, Math.min(0.85, pan));
    const panner = ctx.createStereoPanner();
    panner.pan.value = panVal;
    panner.pan.setValueAtTime(panVal, startTime);
    panner.connect(this.masterGain);

    // 1. Hollow body thud at impact
    const thudOsc = ctx.createOscillator();
    thudOsc.type = 'triangle';
    thudOsc.frequency.value = 185;
    thudOsc.frequency.setValueAtTime(185, startTime);
    thudOsc.frequency.exponentialRampToValueAtTime(72, startTime + 0.095);
    const thudGain = ctx.createGain();
    thudGain.gain.value = 0;
    thudGain.gain.setValueAtTime(0, startTime);
    thudGain.gain.linearRampToValueAtTime(0.16 * strength, startTime + 0.008);
    thudGain.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.115);
    thudGain.gain.linearRampToValueAtTime(0, startTime + 0.128);
    thudOsc.connect(thudGain);
    thudGain.connect(panner);
    this.disconnectOnEnded(thudOsc, [thudOsc, thudGain]);
    thudOsc.start(startTime);
    thudOsc.stop(startTime + 0.155);

    // 2. Crisp porcelain fracture crack transient
    const crackSrc = ctx.createBufferSource();
    crackSrc.buffer = this.shatterNoiseBuffer;
    const crackFilter = ctx.createBiquadFilter();
    crackFilter.type = 'bandpass';
    crackFilter.frequency.value = 1920;
    crackFilter.frequency.setValueAtTime(1920, startTime);
    crackFilter.Q.value = 1.7;
    crackFilter.Q.setValueAtTime(1.7, startTime);
    const crackGain = ctx.createGain();
    crackGain.gain.value = 0;
    crackGain.gain.setValueAtTime(0, startTime);
    crackGain.gain.linearRampToValueAtTime(0.22 * strength, startTime + 0.008);
    crackGain.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.085);
    crackGain.gain.linearRampToValueAtTime(0, startTime + 0.098);
    crackSrc.connect(crackFilter);
    crackFilter.connect(crackGain);
    crackGain.connect(panner);
    this.disconnectOnEnded(crackSrc, [crackSrc, crackFilter, crackGain]);
    crackSrc.start(startTime, 0, 0.125);

    // 3. Staggered hollow ceramic piece bounces & settling clatters
    const clatters: ReadonlyArray<{ delay: number; freq: number; gain: number; dur: number }> = [
      { delay: 0.16, freq: 620, gain: 0.1, dur: 0.068 },
      { delay: 0.27, freq: 960, gain: 0.095, dur: 0.06 },
      { delay: 0.39, freq: 490, gain: 0.085, dur: 0.064 },
      { delay: 0.52, freq: 1180, gain: 0.072, dur: 0.052 },
      { delay: 0.67, freq: 760, gain: 0.055, dur: 0.048 },
    ];

    for (let i = 0; i < clatters.length; i++) {
      const c = clatters[i];
      const t = startTime + c.delay + (Math.random() - 0.5) * 0.025;
      const pitchJitter = 0.92 + Math.random() * 0.16;
      const isLast = i === clatters.length - 1;

      // Damped hollow ceramic modal ping
      const pingFreq = c.freq * pitchJitter;
      const pingOsc = ctx.createOscillator();
      pingOsc.type = 'sine';
      pingOsc.frequency.value = pingFreq;
      pingOsc.frequency.setValueAtTime(pingFreq, t);
      pingOsc.frequency.exponentialRampToValueAtTime(pingFreq * 0.86, t + c.dur);
      const pingGain = ctx.createGain();
      pingGain.gain.value = 0;
      pingGain.gain.setValueAtTime(0, t);
      pingGain.gain.linearRampToValueAtTime(c.gain * 0.62 * strength, t + 0.006);
      pingGain.gain.exponentialRampToValueAtTime(0.0001, t + c.dur);
      pingGain.gain.linearRampToValueAtTime(0, t + c.dur + 0.012);
      pingOsc.connect(pingGain);
      pingGain.connect(panner);
      this.disconnectOnEnded(pingOsc, isLast ? [pingOsc, pingGain, panner] : [pingOsc, pingGain]);
      pingOsc.start(t);
      pingOsc.stop(t + c.dur + 0.035);

      // Short pavement knock noise
      const knockSrc = ctx.createBufferSource();
      knockSrc.buffer = this.shatterNoiseBuffer;
      const knockFilter = ctx.createBiquadFilter();
      knockFilter.type = 'bandpass';
      const knockFreq = c.freq * 1.45 * pitchJitter;
      knockFilter.frequency.value = knockFreq;
      knockFilter.frequency.setValueAtTime(knockFreq, t);
      knockFilter.Q.value = 2.6;
      knockFilter.Q.setValueAtTime(2.6, t);
      const knockGain = ctx.createGain();
      knockGain.gain.value = 0;
      knockGain.gain.setValueAtTime(0, t);
      knockGain.gain.linearRampToValueAtTime(c.gain * strength, t + 0.006);
      knockGain.gain.exponentialRampToValueAtTime(0.0001, t + c.dur * 0.85);
      knockGain.gain.linearRampToValueAtTime(0, t + c.dur * 0.85 + 0.012);
      knockSrc.connect(knockFilter);
      knockFilter.connect(knockGain);
      knockGain.connect(panner);
      this.disconnectOnEnded(knockSrc, [knockSrc, knockFilter, knockGain]);
      knockSrc.start(t, (i * 0.05) % 0.2, c.dur + 0.025);
    }
  }

  /**
   * Plays a low-pitched, hollow stick-slip creaking sound as a standing mannequin
   * slowly turns its head toward a motionless nearby player.
   */
  public playMannequinHeadCreak(durationSec = 0.85, intensity = 1.0, pan = 0): void {
    this.initAndStart();
    if (!this.isAudioRunning() || !this.ctx || !this.masterGain || this.muted) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const minStart = now + SCHEDULE_LOOKAHEAD_SEC;
    if (this.lastHeadSqueakScheduledAt - now > 0.25) return;
    const startTime = Math.max(minStart, this.lastHeadSqueakScheduledAt + 0.045);
    this.lastHeadSqueakScheduledAt = startTime;

    if (!this.shatterNoiseBuffer) {
      const len = Math.floor(ctx.sampleRate * 0.35);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const ch = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        ch[i] = Math.random() * 2 - 1;
      }
      this.shatterNoiseBuffer = buf;
    }

    const totalDur = Math.max(0.48, Math.min(1.25, durationSec));
    const gainScale = Math.max(0.22, Math.min(1.1, intensity));
    const pitchJitter = 0.9 + Math.random() * 0.2;
    const panVal = Math.max(-0.85, Math.min(0.85, pan));

    const panner = ctx.createStereoPanner();
    panner.pan.value = panVal;
    panner.pan.setValueAtTime(panVal, startTime);
    panner.connect(this.masterGain);

    // Three staggered low-rate stick-slip creak swells:
    // low impulse rate (12–30 Hz) excites hollow low-mid cavity resonances (175 / 385 / 780 Hz)
    const pulses: ReadonlyArray<{
      offsetFrac: number;
      durFrac: number;
      rateStart: number;
      rateMid: number;
      rateEnd: number;
      formantLow: number;
      formantMid: number;
      amp: number;
      wobbleHz: number;
      wobbleDepth: number;
    }> = [
      {
        offsetFrac: 0.0,
        durFrac: 0.24,
        rateStart: 15,
        rateMid: 24,
        rateEnd: 17,
        formantLow: 175,
        formantMid: 370,
        amp: 0.34,
        wobbleHz: 9,
        wobbleDepth: 3.2,
      },
      {
        offsetFrac: 0.23,
        durFrac: 0.48,
        rateStart: 20,
        rateMid: 31,
        rateEnd: 14,
        formantLow: 192,
        formantMid: 405,
        amp: 0.44,
        wobbleHz: 7.5,
        wobbleDepth: 4.5,
      },
      {
        offsetFrac: 0.72,
        durFrac: 0.27,
        rateStart: 19,
        rateMid: 15,
        rateEnd: 11,
        formantLow: 162,
        formantMid: 335,
        amp: 0.3,
        wobbleHz: 6.2,
        wobbleDepth: 2.6,
      },
    ];

    for (let i = 0; i < pulses.length; i++) {
      const p = pulses[i];
      const t0 = startTime + p.offsetFrac * totalDur;
      const dur = Math.max(0.11, p.durFrac * totalDur);
      const tMid = t0 + dur * 0.44;
      const tEnd = t0 + dur;
      const isLast = i === pulses.length - 1;

      // Low-rate sawtooth stick-slip impulse train (individual dry catches at 11–31 Hz)
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      const r0 = p.rateStart * pitchJitter;
      const r1 = p.rateMid * pitchJitter;
      const r2 = p.rateEnd * pitchJitter;
      osc.frequency.value = r0;
      osc.frequency.setValueAtTime(r0, t0);
      osc.frequency.exponentialRampToValueAtTime(r1, tMid);
      osc.frequency.exponentialRampToValueAtTime(r2, tEnd);

      // Irregular tension wobble modulating the stick-slip rate
      const wobbleOsc = ctx.createOscillator();
      wobbleOsc.type = 'sine';
      wobbleOsc.frequency.value = p.wobbleHz * (0.9 + Math.random() * 0.2);
      const wobbleGain = ctx.createGain();
      wobbleGain.gain.value = p.wobbleDepth;
      wobbleOsc.connect(wobbleGain);
      wobbleGain.connect(osc.frequency);

      // Primary deep hollow cavity groan resonance (~160–215 Hz)
      const formant1 = ctx.createBiquadFilter();
      formant1.type = 'bandpass';
      const fLow = p.formantLow * pitchJitter;
      formant1.frequency.value = fLow;
      formant1.frequency.setValueAtTime(fLow * 0.94, t0);
      formant1.frequency.exponentialRampToValueAtTime(fLow * 1.08, tMid);
      formant1.frequency.exponentialRampToValueAtTime(fLow * 0.88, tEnd);
      formant1.Q.value = 5.4;

      // Secondary low-mid creaking body formant (~330–430 Hz)
      const formant2 = ctx.createBiquadFilter();
      formant2.type = 'bandpass';
      const fMid = p.formantMid * pitchJitter;
      formant2.frequency.value = fMid;
      formant2.frequency.setValueAtTime(fMid * 0.95, t0);
      formant2.frequency.exponentialRampToValueAtTime(fMid * 1.1, tMid);
      formant2.frequency.exponentialRampToValueAtTime(fMid * 0.86, tEnd);
      formant2.Q.value = 6.8;

      const f2Gain = ctx.createGain();
      f2Gain.gain.value = 0.88;

      // Subtle dry mid-range joint grain (~760 Hz) so the creak reads as tactile friction
      const formant3 = ctx.createBiquadFilter();
      formant3.type = 'bandpass';
      formant3.frequency.value = 760 * pitchJitter;
      formant3.Q.value = 4.4;

      const f3Gain = ctx.createGain();
      f3Gain.gain.value = 0.34;

      const pulseGain = ctx.createGain();
      pulseGain.gain.value = 0;
      pulseGain.gain.setValueAtTime(0, t0);
      pulseGain.gain.linearRampToValueAtTime(p.amp * gainScale, t0 + 0.016);
      pulseGain.gain.linearRampToValueAtTime(p.amp * 0.9 * gainScale, tMid);
      pulseGain.gain.linearRampToValueAtTime(
        p.amp * 0.34 * gainScale,
        Math.max(tMid + 0.012, tEnd - 0.022)
      );
      pulseGain.gain.linearRampToValueAtTime(0, tEnd);

      osc.connect(formant1);
      osc.connect(formant2);
      osc.connect(formant3);
      formant1.connect(pulseGain);
      formant2.connect(f2Gain);
      f2Gain.connect(pulseGain);
      formant3.connect(f3Gain);
      f3Gain.connect(pulseGain);
      pulseGain.connect(panner);

      // Warm low-mid dry friction rub bed beneath the creak
      const rubSrc = ctx.createBufferSource();
      rubSrc.buffer = this.shatterNoiseBuffer;
      rubSrc.loop = true;
      const rubFilter = ctx.createBiquadFilter();
      rubFilter.type = 'bandpass';
      rubFilter.frequency.value = 490 * pitchJitter;
      rubFilter.Q.value = 2.4;
      const rubGain = ctx.createGain();
      rubGain.gain.value = 0;
      rubGain.gain.setValueAtTime(0, t0);
      rubGain.gain.linearRampToValueAtTime(p.amp * 0.14 * gainScale, t0 + 0.016);
      rubGain.gain.linearRampToValueAtTime(
        p.amp * 0.06 * gainScale,
        Math.max(t0 + 0.03, tEnd - 0.02)
      );
      rubGain.gain.linearRampToValueAtTime(0, tEnd);
      rubSrc.connect(rubFilter);
      rubFilter.connect(rubGain);
      rubGain.connect(panner);

      const cleanupNodes: AudioNode[] = [
        osc,
        wobbleOsc,
        wobbleGain,
        formant1,
        formant2,
        f2Gain,
        formant3,
        f3Gain,
        pulseGain,
        rubSrc,
        rubFilter,
        rubGain,
      ];
      if (isLast) cleanupNodes.push(panner);
      this.disconnectOnEnded(osc, cleanupNodes);

      osc.start(t0);
      wobbleOsc.start(t0);
      rubSrc.start(t0, (i * 0.09) % 0.22);
      osc.stop(tEnd + 0.03);
      wobbleOsc.stop(tEnd + 0.03);
      rubSrc.stop(tEnd + 0.03);
    }
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      const now = this.ctx.currentTime;
      const target = muted ? 0 : this.volume;
      this.masterGain.gain.setTargetAtTime(target, now, 0.05);
      this.paramStates.set(this.masterGain.gain, { target, time: now });
    }
  }

  public setVolume(vol: number): void {
    this.volume = vol;
    if (this.masterGain && this.ctx && !this.muted) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.setTargetAtTime(vol, now, 0.05);
      this.paramStates.set(this.masterGain.gain, { target: vol, time: now });
    }
  }

  public dispose(): void {
    if (this.musicTimer !== null) clearInterval(this.musicTimer);
    if (this.padTimer !== null) clearInterval(this.padTimer);
    this.shatterNoiseBuffer = null;
    this.activeOrganVoices.length = 0;
    if (this.ctx) {
      const ctxToClose = this.ctx;
      const master = this.masterGain;
      const limiter = this.masterLimiter;
      ctxToClose.onstatechange = null;
      this.ctx = null;
      this.masterGain = null;
      this.masterLimiter = null;
      if (master && ctxToClose.state === 'running') {
        const now = ctxToClose.currentTime;
        // Exponential fade-out requires no cancelScheduledValues and finishes cleanly before playback buffers drain
        master.gain.setTargetAtTime(0, now, 0.014);
        window.setTimeout(() => {
          try {
            limiter?.disconnect();
          } catch {
            // Ignore disconnect errors on shutdown
          }
          void ctxToClose.close();
        }, 110);
      } else {
        try {
          limiter?.disconnect();
        } catch {
          // Ignore disconnect errors on shutdown
        }
        void ctxToClose.close();
      }
    }
  }
}
