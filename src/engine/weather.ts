/**
 * The weather: a handful of numbers that a game sets, and three small maps made from them that the sky is
 * drawn from. The near maps reach 150 km (low clouds, storm clouds, rain, gusts), the far one 800 km (high
 * clouds). They are fine in the middle and coarse at the edge.
 */
import { clamp, mix, smooth } from './gpu/math';
import type { Resources } from './gpu/resources';

export interface WeatherState {
  /** Share of the sky that low clouds cover, 0..1 */
  cover: number;
  /** 0 = heaps with flat bases, 1 = a closed sheet */
  sheet: number;
  /** Height of the low clouds in metres, 300..2500 */
  base: number;
  /** Thin feathers high up, 0..1 */
  cirrus: number;
  /** A milky veil high up that puts a ring round the sun, 0..1 */
  veil: number;
  /** A grey sheet at 4 km that the sun shines through like through ground glass, 0..1 */
  grey: number;
  /** Rows of small clouds at 4 km, 0..1 */
  mackerel: number;
  /** Thick rain cloud over everything, 0..1 */
  rainCloud: number;
  /** 0..1 */
  rain: number;
  /** How far one can see, in kilometres */
  visibility: number;
  /** m/s, measured 10 m up */
  wind: number;
  /** Where the wind comes from, degrees: 0 = north (-z), 90 = east (+x) */
  windFrom: number;
  /** 0 = steady, 1 = strong gusts */
  gusts: number;
}

/** A single shower or thunderstorm, for example one that a player sees coming. */
export interface Storm {
  /** Place in the world, metres */
  x: number;
  z: number;
  /** Radius in metres, about 3000 to 8000 */
  radius: number;
  /** Height of its top in metres, 3000..11800 */
  top: number;
  /** 0..1 */
  strength: number;
  /** m/s; without it the storm moves with the wind up there */
  velocity?: { x: number; z: number };
}

const CLEAR: WeatherState = {
  cover: 0,
  sheet: 0,
  base: 1200,
  cirrus: 0.1,
  veil: 0,
  grey: 0,
  mackerel: 0,
  rainCloud: 0,
  rain: 0,
  visibility: 40,
  wind: 4,
  windFrom: 250,
  gusts: 0.15,
};

/** Ready-made weather for `engine.weather.set('fair')`. */
export const WEATHERS = {
  clear: CLEAR,
  fair: { ...CLEAR, cover: 0.32, cirrus: 0.35, wind: 5, gusts: 0.25 },
  broken: { ...CLEAR, cover: 0.62, base: 1000, cirrus: 0.4, veil: 0.1, wind: 8, gusts: 0.4 },
  feathers: { ...CLEAR, cover: 0.06, cirrus: 0.85, veil: 0.25, wind: 3 },
  mackerel: { ...CLEAR, cover: 0.05, cirrus: 0.5, mackerel: 0.9, veil: 0.1, wind: 3 },
  veiled: { ...CLEAR, cover: 0.1, cirrus: 0.5, veil: 0.85, grey: 0.25, visibility: 25 },
  overcast: { ...CLEAR, cover: 0.95, sheet: 0.85, base: 700, grey: 0.6, visibility: 18, wind: 7 },
  rain: {
    ...CLEAR,
    cover: 0.95,
    sheet: 0.6,
    base: 600,
    grey: 0.8,
    rainCloud: 0.75,
    rain: 0.7,
    visibility: 7,
    wind: 9,
    gusts: 0.5,
  },
  storm: {
    ...CLEAR,
    cover: 0.9,
    sheet: 0.4,
    base: 550,
    grey: 0.5,
    rainCloud: 0.9,
    rain: 0.95,
    visibility: 5,
    wind: 17,
    gusts: 0.9,
  },
  haze: { ...CLEAR, cover: 0.08, cirrus: 0.3, veil: 0.3, visibility: 6, wind: 2 },
} satisfies Record<string, WeatherState>;

export type WeatherName = keyof typeof WEATHERS;

const NEAR = { side: 128, reach: 150 };
const FAR = { side: 48, reach: 800 };

/** Kilometres from the middle of the map of cell i: fine in the middle, coarse at the edge. */
function placeOf(i: number, map: { side: number; reach: number }) {
  const u = ((i + 0.5) / map.side) * 2 - 1;
  return Math.sign(u) * u * u * map.reach;
}

export class Weather implements WeatherState {
  cover!: number;
  sheet!: number;
  base!: number;
  cirrus!: number;
  veil!: number;
  grey!: number;
  mackerel!: number;
  rainCloud!: number;
  rain!: number;
  visibility!: number;
  wind!: number;
  windFrom!: number;
  gusts!: number;
  /** Showers and thunderstorms, each at its place. */
  storms: Storm[] = [];
  /** Leaves a hole in the low clouds before the sun, so that the scene stays in the light. */
  keepSunClear = true;

  /** How far the clouds have moved over the camera, in kilometres. Read by the sky. */
  readonly drift = { low: [0, 0], high: [0, 0], map: [0, 0] };
  /** How dark the clouds over the camera are, 0..1 */
  overhead = 0;
  /** Goes up when the whole sky has to be painted anew at once. */
  jumps = 0;

  private goal: { state: WeatherState; from: WeatherState; time: number; length: number } | null = null;
  private key = '';
  private middle: [number, number] | null = null;
  private last: [number, number] | null = null;
  private wait = 0;

  constructor(name: WeatherName = 'fair') {
    Object.assign(this, WEATHERS[name]);
  }

  /** Changes the weather, at once or over some seconds. */
  set(next: WeatherName | Partial<WeatherState>, seconds = 0) {
    const state = typeof next === 'string' ? WEATHERS[next] : { ...this.state(), ...next };
    if (seconds > 0) {
      this.goal = { state, from: this.state(), time: 0, length: seconds };
    } else {
      this.goal = null;
      Object.assign(this, state);
      this.jumps++;
    }
  }

  /** The numbers as they are now. */
  state(): WeatherState {
    const s = {} as WeatherState;
    for (const k of Object.keys(CLEAR) as (keyof WeatherState)[]) s[k] = this[k];
    return s;
  }

  /** Direction the wind blows to, x and z. */
  windDirection(): [number, number] {
    const a = (this.windFrom * Math.PI) / 180;
    return [-Math.sin(a), Math.cos(a)];
  }

  /** Rain and gusts at a place, 0..1: that of the weather and that of the storms. */
  at(x: number, z: number): { rain: number; gusts: number } {
    let { rain } = this;
    let { gusts } = this;
    for (const s of this.storms) {
      const far = Math.hypot(x - s.x, z - s.z);
      rain = Math.max(rain, s.strength * Math.exp(-((far / (s.radius * 0.7)) ** 2.8)));
      gusts = Math.max(gusts, s.strength * Math.exp(-(((far - s.radius * 1.5) / (s.radius * 0.35)) ** 2)));
    }
    return { rain, gusts };
  }

  /** Moves the clouds along and fills the maps when something has changed. x, z: place of the camera. */
  update(r: Resources, x: number, z: number, dt: number) {
    if (this.goal) {
      const g = this.goal;
      g.time += dt;
      const t = smooth(0, 1, g.time / g.length);
      for (const k of Object.keys(CLEAR) as (keyof WeatherState)[]) this[k] = mix(g.from[k], g.state[k], t);
      if (g.time >= g.length) this.goal = null;
    }
    const [wx, wz] = this.windDirection();
    const here = [x / 1000, z / 1000];
    let go = this.last ? [here[0] - this.last[0], here[1] - this.last[1]] : [0, 0];
    this.last = [here[0], here[1]];
    if (Math.hypot(go[0], go[1]) > 2) {
      this.jumps++;
      go = [0, 0];
    }
    const low = ((this.wind * 1.3 + 2) / 1000) * dt;
    const high = ((this.wind * 1.5 + 18) / 1000) * dt;
    const steer = (s: Storm) => s.velocity ?? { x: wx * (this.wind + 4), z: wz * (this.wind + 4) };
    for (const [i, w] of [wx, wz].entries()) {
      this.drift.low[i] += go[i] - w * low;
      this.drift.high[i] += go[i] - w * high;
    }
    for (const s of this.storms) {
      const v = steer(s);
      s.x += v.x * dt;
      s.z += v.z * dt;
    }

    this.wait -= dt;
    const key = [...Object.values(this.state()), ...this.storms.flatMap((s) => [s.strength, s.radius, s.top])]
      .map((v) => v.toFixed(2))
      .join();
    const moved = this.middle ? Math.hypot(here[0] - this.middle[0], here[1] - this.middle[1]) : 99;
    const due = this.storms.length > 0 && this.wait <= 0;
    if (key !== this.key || moved > 4 || due) {
      this.key = key;
      this.middle = [here[0], here[1]];
      this.wait = 1;
      this.fill(r);
    }
    this.drift.map = [here[0] - this.middle![0], here[1] - this.middle![1]];
  }

  private fill(r: Resources) {
    const byte = (v: number) => Math.round(clamp(v) * 255);
    const { side } = NEAR;
    const m0 = new Uint8Array(side * side * 4);
    const m1 = new Uint8Array(side * side * 4);
    const [mx, mz] = this.middle!;
    const sheet = clamp(Math.max(this.sheet, smooth(0.8, 1, this.cover) * 0.7));
    const sky = { deep: 0.86 * this.rainCloud, top: 5600, base: this.base / 1000 };
    for (let j = 0; j < side; j++) {
      for (let i = 0; i < side; i++) {
        const x = placeOf(i, NEAR);
        const z = placeOf(j, NEAR);
        let { deep, top, base } = sky;
        let low = this.cover;
        let { rain } = this;
        let anvil = 0;
        let gusts = 0;
        for (const s of this.storms) {
          const dx = x + mx - s.x / 1000;
          const dz = z + mz - s.z / 1000;
          const far = Math.hypot(dx, dz);
          const radius = s.radius / 1000;
          const body = Math.min(1, 0.55 + 0.6 * s.strength) * Math.exp(-((far / radius) ** 2.6));
          if (body > deep) {
            deep = body;
            top = s.top;
          }
          if (body > 0.03) base = Math.max(base, 1);
          // the air sinks round a storm and the small clouds go
          low *=
            1 - 0.72 * s.strength * (1 - smooth(radius * 2.4, radius * 4.2, far)) * (far > radius ? 1 : 0.5);
          rain = Math.max(rain, s.strength * Math.exp(-((far / (radius * 0.7)) ** 2.8)));
          gusts = Math.max(gusts, s.strength * Math.exp(-(((far - radius * 1.5) / (radius * 0.2)) ** 2)));
          if (s.top > 6400) anvil = Math.max(anvil, s.strength * (1 - smooth(radius, radius * 3, far)));
        }
        const p = (j * side + i) * 4;
        m0.set([byte(low), byte(sheet), byte(deep), byte(top / 12000)], p);
        m1.set([byte(rain), Math.max(23, byte(base / 2.5)), byte(anvil), byte(gusts)], p);
      }
    }
    const high = new Uint8Array(FAR.side * FAR.side * 4);
    const grey = Math.max(this.grey, 0.9 * this.rainCloud);
    for (let p = 0; p < high.length; p += 4) {
      high.set([byte(this.cirrus), byte(this.veil), byte(grey), byte(this.mackerel)], p);
    }
    r.fill('clouds0', m0, side);
    r.fill('clouds1', m1, side);
    r.fill('cloudsHigh', high, FAR.side);
    const mid = (side / 2) * side + side / 2;
    this.overhead = clamp(Math.max(m0[mid * 4 + 2] / 255, smooth(0.55, 1, this.cover), this.grey * 0.8));
  }

  /** Height in kilometres of the anvils that storm clouds spread out into. */
  get anvilHeight() {
    return this.storms.length ? Math.max(6600, ...this.storms.map((s) => s.top)) / 1000 - 0.7 : 9;
  }

  /** Share of the sun that the high clouds let through (the low ones throw real shadows). */
  sunThroughHighClouds() {
    const grey = Math.max(this.grey, 0.9 * this.rainCloud);
    return Math.exp(-0.22 * this.veil - 0.12 * this.cirrus - 3.4 * grey ** 1.6);
  }
}
