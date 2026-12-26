/**
 * Air, clouds and the light that comes from them. The whole sky is painted into one picture, a few columns at a
 * time, so that it costs little. From it come the surroundings that everything mirrors and the light of the sky.
 */
import { SKY_DIRECTIONS } from '../frame';
import type { Timer } from '../gpu/device';
import { cross, norm, smooth, type Mat4, type Vec3 } from '../gpu/math';
import { HDR, SIZES, type Resources } from '../gpu/resources';
import AIR from '../shaders/air.wgsl?raw';
import MIPS from '../shaders/mips.wgsl?raw';
import SURROUNDINGS from '../shaders/surroundings.wgsl?raw';
import type { Weather } from '../weather';

/** Columns of the sky picture that are painted together. */
const COLUMNS = 64;

export interface SkyState {
  /** Direction to the sun, also at night when it is below the horizon. */
  sun: Vec3;
  /** What throws shadows now, sun or moon, and its light. */
  light: { direction: Vec3; power: Vec3 };
  haze: number;
  night: number;
  moonlight: number;
  weather: Weather;
  /** What lies below the horizon: its colour as a share of the light on it. */
  below: { color: Vec3; water: boolean };
  /** Axes of the focus. */
  focus: Mat4;
  dt: number;
  frame: number;
}

type AirPass = 'transmittance' | 'multiple' | 'volume' | 'panorama' | 'shade';

/** Which bindings of group 0 each entry point of air.wgsl uses. */
const AIR_USES: Record<AirPass, number[]> = {
  transmittance: [0],
  multiple: [0, 1, 2],
  volume: [],
  panorama: [0, 1, 2, 3, 4, 5, 6, 7, 8],
  shade: [0, 1, 4, 5, 6, 7],
};

export class Atmosphere {
  /** The 48 directions of the light of the sky, in the axes of the focus. */
  readonly directions: { right: Vec3; up: Vec3; forward: Vec3 }[] = [];
  private airPipes = {} as Record<AirPass, GPUComputePipeline>;
  private surroundPipes = {} as Record<'surroundings' | 'blur' | 'gather', GPUComputePipeline>;
  private mixPipe: GPURenderPipeline;
  private mixGroup: GPUBindGroup;
  private airSettings: GPUBuffer[];
  private surroundSettings: GPUBuffer[];
  private directionBuffer: GPUBuffer;

  private strip = 0;
  private passNumber = 0;
  private quickPasses = 0;
  private hurry = 0;
  private turn = 0;
  private was: number[] = [9, 9, 9];
  private jumpsSeen = -1;
  private jump = false;
  private since = 9;

  constructor(
    private r: Resources,
    private timer: Timer,
  ) {
    const d = r.device;
    const uniform = GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST;
    this.airSettings = [0, 1, 2].map(() => d.createBuffer({ size: 144, usage: uniform, label: 'air' }));
    this.surroundSettings = Array.from({ length: 7 }, () =>
      d.createBuffer({ size: 128, usage: uniform, label: 'surroundings' }),
    );
    this.directionBuffer = d.createBuffer({ size: SKY_DIRECTIONS * 64, usage: uniform, label: 'directions' });
    const air = r.module('air', AIR);
    for (const entryPoint of Object.keys(AIR_USES) as AirPass[]) {
      this.airPipes[entryPoint] = d.createComputePipeline({
        label: entryPoint,
        layout: 'auto',
        compute: { module: air, entryPoint },
      });
    }
    const surroundings = r.module('surroundings', SURROUNDINGS);
    for (const entryPoint of ['surroundings', 'blur', 'gather'] as const) {
      this.surroundPipes[entryPoint] = d.createComputePipeline({
        label: entryPoint,
        layout: 'auto',
        compute: { module: surroundings, entryPoint },
      });
    }
    this.mixPipe = this.makeMixPipe();
    this.mixGroup = d.createBindGroup({
      layout: this.mixPipe.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: r.textures.skyNew.createView() },
        { binding: 1, resource: r.samplers.linear },
      ],
    });
    this.makeDirections();
  }

  /** Lays new columns over old ones, more or less strongly. */
  private makeMixPipe() {
    const module = this.r.module('mips', MIPS);
    const part = { srcFactor: 'constant', dstFactor: 'one-minus-constant' } as const;
    return this.r.device.createRenderPipeline({
      label: 'mix sky',
      layout: 'auto',
      vertex: { module, entryPoint: 'vs' },
      fragment: { module, entryPoint: 'fs', targets: [{ format: HDR, blend: { color: part, alpha: part } }] },
    });
  }

  /** Spread evenly over the ball; few of them point far down. */
  private makeDirections() {
    const numbers = new Float32Array(SKY_DIRECTIONS * 16);
    for (let i = 0; i < SKY_DIRECTIONS; i++) {
      const y = 1 - (1.72 * (i + 0.5)) / SKY_DIRECTIONS;
      const angle = i * 2.39996323;
      const flat = Math.sqrt(1 - y * y);
      const forward: Vec3 = [flat * Math.cos(angle), y, flat * Math.sin(angle)];
      const right = norm(cross(Math.abs(y) > 0.95 ? [1, 0, 0] : [0, 1, 0], forward));
      const up = cross(forward, right);
      this.directions.push({ right, up, forward });
      numbers.set([...right, 0, ...up, 0, ...forward, 0], i * 16);
    }
    this.r.queue.writeBuffer(this.directionBuffer, 0, numbers);
  }

  /** Noise of the clouds and tables of the air: worked out once. */
  prepare(e: GPUCommandEncoder) {
    const settings = new Float32Array(36);
    settings.set([0, 1, 0, 0, 1, 1, 1]);
    settings[13] = 1; // clear air
    this.r.queue.writeBuffer(this.airSettings[0], 0, settings);
    const t = this.r.textures;
    this.air(e, 'transmittance', 0, t.transmittance, [32, 8, 1]);
    this.air(e, 'volume', 0, t.cloudNoise, [24, 24, 24]);
    this.air(e, 'multiple', 0, t.multiple, [4, 4, 1]);
  }

  private air(e: GPUCommandEncoder, name: AirPass, settings: number, out: GPUTexture, groups: number[]) {
    const { textures: t, samplers: s, device } = this.r;
    const all: GPUBindingResource[] = [
      { buffer: this.airSettings[settings] },
      s.linear,
      t.transmittance.createView(),
      t.multiple.createView(),
      t.cloudNoise.createView(),
      s.repeat,
      t.clouds0.createView(),
      t.clouds1.createView(),
      t.cloudsHigh.createView(),
    ];
    const pipe = this.airPipes[name];
    const pass = e.beginComputePass({ label: name, timestampWrites: this.timer.pass('sky') });
    pass.setPipeline(pipe);
    pass.setBindGroup(
      0,
      device.createBindGroup({
        layout: pipe.getBindGroupLayout(0),
        entries: AIR_USES[name].map((binding) => ({ binding, resource: all[binding] })),
      }),
    );
    pass.setBindGroup(
      1,
      device.createBindGroup({
        layout: pipe.getBindGroupLayout(1),
        entries: [
          {
            binding: name === 'volume' ? 1 : 0,
            resource: out.createView({ baseMipLevel: 0, mipLevelCount: 1 }),
          },
        ],
      }),
    );
    pass.dispatchWorkgroups(groups[0], groups[1], groups[2]);
    pass.end();
  }

  private airNumbers(s: SkyState, strip: number[]): Float32Array<ArrayBuffer> {
    const w = s.weather;
    const [wx, wz] = w.windDirection();
    const power = 5.2;
    return new Float32Array([
      ...[...s.sun, w.keepSunClear && w.cover < 0.8 ? 1 : 0],
      ...[power, power, power, 0],
      ...[w.drift.low[0], w.drift.low[1], 0, 0],
      ...[w.overhead, s.haze, 0, 0],
      ...strip,
      ...[s.night, s.moonlight, 0, this.passNumber % 1024],
      ...[w.drift.map[0], w.drift.map[1], wx, wz],
      ...[w.drift.high[0], w.drift.high[1], wx, wz],
      ...[w.anvilHeight, (1 + SIZES.sky[0] / 2048) / 2, 0, 0],
    ]);
  }

  /** Paints a part of the sky and brings everything that depends on it up to date. */
  update(e: GPUCommandEncoder, s: SkyState) {
    const { textures: t, queue } = this.r;
    const [width, height] = SIZES.sky;
    const strips = width / COLUMNS;
    this.since += Math.max(s.dt, 1 / 120);

    // When time or weather jump, the whole sky is painted at once so that no seam runs through it, but not more
    // often than three times a second. Slow changes are picked up as the columns come round.
    const now = [s.sun[1], s.sun[0], s.weather.cover];
    // near the horizon a small step of the sun changes the light of the sky a lot
    const horizon = 1 + 6 * smooth(0.16, 0.04, Math.abs(now[0] + 0.04));
    const change =
      Math.abs(now[0] - this.was[0]) * horizon +
      Math.abs(now[1] - this.was[1]) +
      Math.abs(now[2] - this.was[2]) * 0.7;
    if (s.weather.jumps !== this.jumpsSeen || change > 0.05) this.jump = true;
    this.jumpsSeen = s.weather.jumps;
    const whole = this.jump && this.since > 0.33;
    if (whole) {
      this.jump = false;
      this.was = now;
      this.since = 0;
      this.quickPasses = 0;
      this.hurry = strips * 2;
    } else if (!this.jump) {
      this.was = this.was.map((v, i) => v + (now[i] - v) * 0.02);
    }
    const quick = whole || this.quickPasses < 4;
    const fine = width > 2048;
    if (quick) this.strip = 0;
    const count = quick ? strips : Math.min(fine ? 8 : this.hurry > 0 ? 2 : 1, strips - this.strip);

    const numbers = this.airNumbers(s, [this.strip * COLUMNS, count * COLUMNS, width, height]);
    queue.writeBuffer(this.airSettings[1], 0, numbers);
    this.air(e, 'panorama', 1, t.skyNew, [(count * COLUMNS) / 8, height / 8, 1]);
    if (quick) this.quickPasses++;
    let share = this.hurry > 0 ? 0.5 : 0.22;
    if (fine) share = Math.max(1 / 16, 1 / (this.passNumber + 1));
    if (quick) share = 1 / this.quickPasses;
    this.mix(e, this.strip * COLUMNS, count * COLUMNS, share);
    this.strip += count;
    if (this.strip >= strips) {
      this.strip = 0;
      this.passNumber++;
    }
    this.hurry = Math.max(0, this.hurry - count);
    if (quick || this.strip % 4 === 0) this.r.mipmaps(e, t.sky);

    if (quick || s.frame % 24 === 0) {
      const side = SIZES.weather;
      queue.writeBuffer(this.airSettings[2], 0, this.airNumbers(s, [0, 0, side, side]));
      this.air(e, 'shade', 2, t.weather, [side / 8, side / 8, 1]);
    }
    this.surround(e, s, quick);
  }

  private mix(e: GPUCommandEncoder, x: number, width: number, share: number) {
    const pass = e.beginRenderPass({
      label: 'mix sky',
      colorAttachments: [
        { view: this.r.textures.sky.createView({ mipLevelCount: 1 }), loadOp: 'load', storeOp: 'store' },
      ],
    });
    pass.setPipeline(this.mixPipe);
    pass.setBindGroup(0, this.mixGroup);
    pass.setBlendConstant([share, share, share, share]);
    pass.setScissorRect(x, 0, width, SIZES.sky[1]);
    pass.draw(3);
    pass.end();
  }

  /** The surroundings, their blurred copies (one per picture) and the light from the 48 directions. */
  private surround(e: GPUCommandEncoder, s: SkyState, quick: boolean) {
    const { textures: t, samplers, device, queue } = this.r;
    const sampler = samplers.sky;
    const level = (m: number) => t.surroundings.createView({ baseMipLevel: m, mipLevelCount: 1 });
    const settings = (i: number, blur: number, share: number) => {
      const numbers = new Float32Array([
        ...[...s.light.direction, 0],
        ...[...s.light.power, 0],
        ...[...s.below.color, s.below.water ? 1 : 0],
        ...[blur, 0, s.night, share],
        ...s.focus,
      ]);
      queue.writeBuffer(this.surroundSettings[i], 0, numbers);
    };
    const run = (
      name: 'surroundings' | 'blur' | 'gather',
      i: number,
      resources: [number, GPUBindingResource][],
      x: number,
      y: number,
    ) => {
      const pipe = this.surroundPipes[name];
      const pass = e.beginComputePass({ label: name, timestampWrites: this.timer.pass('surroundings') });
      pass.setPipeline(pipe);
      const entries = resources.map(([binding, resource]) => ({ binding, resource }));
      entries.unshift({ binding: 0, resource: { buffer: this.surroundSettings[i] } });
      pass.setBindGroup(0, device.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries }));
      pass.dispatchWorkgroups(x, y);
      pass.end();
    };
    const turn = this.turn++ % 6;
    if (quick || turn === 0) {
      settings(0, 0, 1);
      const resources: [number, GPUBindingResource][] = [
        [1, sampler],
        [3, level(0)],
        [4, t.sky.createView()],
      ];
      run('surroundings', 0, resources, 32, 16);
    }
    for (let m = 1; m < 6; m++) {
      if (!quick && turn !== m) continue;
      settings(m, m, 1);
      const resources: [number, GPUBindingResource][] = [
        [1, sampler],
        [2, level(0)],
        [3, level(m)],
      ];
      run('blur', m, resources, Math.ceil((256 >> m) / 8), Math.ceil((128 >> m) / 8));
    }
    settings(6, 0, quick ? 1 : 1 - Math.exp(-Math.max(s.dt, 0.016) * 4));
    run(
      'gather',
      6,
      [
        [1, sampler],
        [2, t.surroundings.createView()],
        [5, { buffer: this.r.domeBuffer }],
        [6, { buffer: this.directionBuffer }],
        [7, t.probe.createView({ dimension: 'cube' })],
        [8, t.weather.createView()],
      ],
      1,
      1,
    );
  }
}
