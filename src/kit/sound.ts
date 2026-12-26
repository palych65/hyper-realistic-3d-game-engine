/** Sounds made in code: a motor with a fan, wind, and soft bells. No sound files are needed. */
export class Sound {
  private context: AudioContext | null = null;
  private out!: GainNode;
  private motor!: {
    low: OscillatorNode;
    high: OscillatorNode;
    level: GainNode;
    air: GainNode;
    filter: BiquadFilterNode;
  };
  private silent = false;

  /** Browsers allow sound only after a click or a key: call it from there. Calling it again does nothing. */
  start() {
    if (this.context) return;
    const c = new AudioContext();
    this.context = c;
    this.out = c.createGain();
    this.out.gain.value = this.silent ? 0 : 0.5;
    this.out.connect(c.destination);
    // one second of noise, played over and over
    const buffer = c.createBuffer(1, c.sampleRate, c.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    const noise = new AudioBufferSourceNode(c, { buffer, loop: true });
    const filter = new BiquadFilterNode(c, { type: 'bandpass', frequency: 300, Q: 0.6 });
    const air = new GainNode(c, { gain: 0 });
    noise.connect(filter).connect(air).connect(this.out);
    const level = new GainNode(c, { gain: 0 });
    const dull = new BiquadFilterNode(c, { type: 'lowpass', frequency: 420 });
    const low = new OscillatorNode(c, { type: 'sawtooth', frequency: 40 });
    const high = new OscillatorNode(c, { type: 'triangle', frequency: 81 });
    low.connect(dull);
    high.connect(dull);
    dull.connect(level).connect(this.out);
    for (const s of [noise, low, high]) s.start();
    this.motor = { low, high, level, air, filter };
  }

  get muted() {
    return this.silent;
  }
  set muted(silent: boolean) {
    this.silent = silent;
    if (this.context) this.out.gain.setTargetAtTime(silent ? 0 : 0.5, this.context.currentTime, 0.05);
  }

  /** power 0..1, speed in m/s */
  drive(power: number, speed: number) {
    if (!this.context) return;
    const now = this.context.currentTime;
    const { low, high, level, air, filter } = this.motor;
    low.frequency.setTargetAtTime(38 + power * 46, now, 0.1);
    high.frequency.setTargetAtTime(77 + power * 94, now, 0.1);
    level.gain.setTargetAtTime(0.05 + power * 0.1, now, 0.1);
    air.gain.setTargetAtTime(0.03 + power * 0.13 + speed * 0.004, now, 0.15);
    filter.frequency.setTargetAtTime(240 + power * 420 + speed * 18, now, 0.15);
  }

  /** A soft bell. note = steps of a half tone above the middle A */
  bell(note: number, loud = 0.3) {
    if (!this.context) return;
    const c = this.context;
    for (const [times, share] of [
      [1, 1],
      [2.01, 0.35],
      [3.02, 0.12],
    ]) {
      const tone = new OscillatorNode(c, { frequency: 440 * 2 ** (note / 12) * times });
      const level = new GainNode(c, { gain: 0 });
      level.gain.setValueAtTime(0, c.currentTime);
      level.gain.linearRampToValueAtTime(loud * share, c.currentTime + 0.01);
      level.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + 2.4 / times);
      tone.connect(level).connect(this.out);
      tone.start();
      tone.stop(c.currentTime + 2.5);
    }
  }
}
