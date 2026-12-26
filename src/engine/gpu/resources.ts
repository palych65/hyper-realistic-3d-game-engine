/** Textures, samplers and bind group layouts that several passes share. */
import { FRAME, SLOTS, SLOT_BYTES, SKY_DIRECTIONS } from '../frame';
import type { Gpu } from './device';
import { shader } from './device';
import MIPS from '../shaders/mips.wgsl?raw';

export const HDR: GPUTextureFormat = 'rgba16float';
export const DEPTH: GPUTextureFormat = 'depth32float';

/** Sizes in pixels of the pictures that are drawn beside the main one. */
export const SIZES = {
  sky: [2048, 640] as [number, number],
  weather: 256,
  shadow: 2048,
  dome: 256,
  probe: 128,
  wake: 1024,
  detail: 512,
  detailLayers: 18,
};

const TEX = GPUTextureUsage;
const SEEN = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT;

/** Pictures that change with every view: which ones the shaders may read while something is drawn. */
export type View = 'even' | 'odd' | 'wake' | 'probe' | 'mirrorEven' | 'mirrorOdd';

export class Resources {
  readonly device: GPUDevice;
  readonly queue: GPUQueue;
  readonly textures: Record<string, GPUTexture> = {};
  readonly samplers: Record<string, GPUSampler> = {};
  readonly frameBuffer: GPUBuffer;
  /** Light of the sky: what gather() in surroundings.wgsl finds out. */
  readonly domeBuffer: GPUBuffer;
  readonly frameLayout: GPUBindGroupLayout;
  /** Only the frame block: enough for passes that draw depth. */
  readonly depthLayout: GPUBindGroupLayout;
  readonly depthGroup: GPUBindGroup;
  views!: Record<View, GPUBindGroup>;
  private modules = new Map<string, GPUShaderModule>();
  private copies = new Map<GPUTextureFormat, GPURenderPipeline>();

  /** skyDetail: how many times finer the painted sky is, 1 to 4. More than 1 is for films and photos. */
  constructor(
    readonly gpu: Gpu,
    skyDetail = 1,
  ) {
    const d = (this.device = gpu.device);
    this.queue = gpu.queue;
    SIZES.sky = [2048 * skyDetail, 640 * skyDetail];
    this.makeSamplers();
    this.makeTextures();
    const uniform = GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST;
    this.frameBuffer = d.createBuffer({ size: SLOT_BYTES * SLOTS, usage: uniform, label: 'frame' });
    this.domeBuffer = d.createBuffer({
      size: 32 + SKY_DIRECTIONS * 64,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      label: 'light of the sky',
    });
    this.frameLayout = this.makeFrameLayout();
    const block: GPUBindGroupLayoutEntry = {
      binding: 0,
      visibility: SEEN,
      buffer: { type: 'uniform', hasDynamicOffset: true, minBindingSize: FRAME.length * 4 },
    };
    this.depthLayout = d.createBindGroupLayout({ entries: [block], label: 'depth only' });
    this.depthGroup = d.createBindGroup({
      layout: this.depthLayout,
      entries: [{ binding: 0, resource: { buffer: this.frameBuffer, size: SLOT_BYTES } }],
    });
  }

  private makeSamplers() {
    const linear: GPUSamplerDescriptor = { minFilter: 'linear', magFilter: 'linear', mipmapFilter: 'linear' };
    const make = (name: string, more: GPUSamplerDescriptor = {}) => {
      this.samplers[name] = this.device.createSampler({ ...linear, ...more });
    };
    make('linear');
    make('repeat', {
      addressModeU: 'repeat',
      addressModeV: 'repeat',
      addressModeW: 'repeat',
      maxAnisotropy: 8,
    });
    make('compare', { compare: 'greater-equal' });
    make('sky', { addressModeU: 'repeat' });
  }

  private makeTextures() {
    const read = TEX.TEXTURE_BINDING;
    const drawn = read | TEX.RENDER_ATTACHMENT;
    const computed = drawn | TEX.STORAGE_BINDING;
    const filled = read | TEX.COPY_DST;
    const make = (
      name: string,
      size: number[],
      format: GPUTextureFormat,
      usage: number,
      mipLevelCount = 1,
      dimension: GPUTextureDimension = '2d',
    ) => {
      this.textures[name] = this.device.createTexture({
        size,
        format,
        usage,
        mipLevelCount,
        dimension,
        label: name,
      });
    };
    const { sky, weather, shadow, dome, probe, wake, detail, detailLayers } = SIZES;
    make('detail', [detail, detail, detailLayers], 'rgba8unorm', drawn, 10);
    make('noise', [128, 128], 'rgba8unorm', filled);
    make('sky', sky, HDR, computed, 8 + Math.ceil(Math.log2(sky[0] / 2048)));
    make('skyNew', sky, HDR, computed);
    make('surroundings', [256, 128], HDR, computed, 6);
    make('transmittance', [256, 64], HDR, computed);
    make('multiple', [32, 32], HDR, computed);
    make('cloudNoise', [96, 96, 96], 'rgba8unorm', read | TEX.STORAGE_BINDING, 1, '3d');
    make('weather', [weather, weather], HDR, computed);
    make('shadow', [shadow, shadow, 3], DEPTH, drawn);
    make('dome', [dome, dome, SKY_DIRECTIONS], 'depth16unorm', drawn);
    make('dry', [256, 1024, 2], DEPTH, drawn);
    make('waveShift', [256, 256, 4], HDR, computed);
    make('waveSlope', [256, 256, 4], HDR, computed, 9);
    make('wake', [wake, wake], HDR, computed);
    make('probe', [probe, probe, 6], HDR, drawn, 7);
    make('probeDepth', [probe, probe], DEPTH, TEX.RENDER_ATTACHMENT);
    make('bed', [1, 1], 'r16float', filled);
    make('gusts', [64, 64], 'rgba8unorm', filled);
    make('clouds0', [128, 128], 'rgba8unorm', filled);
    make('clouds1', [128, 128], 'rgba8unorm', filled);
    make('cloudsHigh', [48, 48], 'rgba8unorm', filled);
    // stand-ins for pictures that must not be read while they are being drawn
    make('white', [1, 1], 'rgba8unorm', filled);
    make('flat', [1, 1], 'rgba8unorm', filled);
    make('black', [1, 1], HDR, drawn);
    make('blackCube', [1, 1, 6], HDR, drawn);
    make('noDepth', [1, 1], DEPTH, drawn);

    this.fill('white', new Uint8Array([255, 255, 255, 255]), 1);
    this.fill('flat', new Uint8Array([128, 128, 255, 255]), 1);
    this.fill('noise', blueNoise(), 128);
    this.fill('gusts', randomBytes(64 * 64 * 4), 64);
    this.setBed(new Float32Array([60]), 1, 1);
  }

  /** Writes bytes into a square rgba8 texture. */
  fill(name: string, bytes: Uint8Array, side: number) {
    this.queue.writeTexture(
      { texture: this.textures[name] },
      bytes as BufferSource,
      { bytesPerRow: side * 4 },
      [side, side],
    );
  }

  /** Depth of the water in metres, row by row. */
  setBed(depths: Float32Array, width: number, height: number) {
    const rowFloats = Math.ceil((width * 2) / 256) * 128;
    const half = new Uint16Array(rowFloats * height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) half[y * rowFloats + x] = toHalf(depths[y * width + x]);
    }
    this.textures.bed?.destroy();
    this.textures.bed = this.device.createTexture({
      size: [width, height],
      format: 'r16float',
      usage: TEX.TEXTURE_BINDING | TEX.COPY_DST,
      label: 'bed',
    });
    this.queue.writeTexture({ texture: this.textures.bed }, half, { bytesPerRow: rowFloats * 2 }, [
      width,
      height,
    ]);
  }

  private makeFrameLayout() {
    const entries: GPUBindGroupLayoutEntry[] = [
      {
        binding: 0,
        visibility: SEEN,
        buffer: { type: 'uniform', hasDynamicOffset: true, minBindingSize: FRAME.length * 4 },
      },
    ];
    const sampler = (binding: number, type: GPUSamplerBindingType) =>
      entries.push({ binding, visibility: SEEN, sampler: { type } });
    const texture = (
      binding: number,
      viewDimension: GPUTextureViewDimension = '2d',
      sampleType: GPUTextureSampleType = 'float',
    ) => entries.push({ binding, visibility: SEEN, texture: { viewDimension, sampleType } });
    sampler(1, 'filtering');
    sampler(2, 'filtering');
    sampler(3, 'comparison');
    sampler(4, 'filtering');
    texture(5);
    texture(6, '2d-array');
    texture(7);
    texture(8);
    texture(9, '2d-array', 'depth');
    texture(10, '2d-array', 'depth');
    entries.push({
      binding: 11,
      visibility: GPUShaderStage.FRAGMENT,
      buffer: { type: 'read-only-storage' },
    });
    texture(12, '2d-array');
    texture(13, '2d-array');
    texture(14);
    texture(15, 'cube');
    texture(16, '2d-array', 'depth');
    texture(17);
    texture(18);
    texture(19, '2d', 'depth');
    texture(20);
    return this.device.createBindGroupLayout({ entries, label: 'frame' });
  }

  /** Bind groups for every kind of picture. Has to be called again when a texture in them is made anew. */
  makeViews(depthEven: GPUTexture, depthOdd: GPUTexture, mirror: GPUTexture) {
    const t = this.textures;
    const s = this.samplers;
    const array = (x: GPUTexture) => x.createView({ dimension: '2d-array' });
    const make = (past: GPUTexture, wake: GPUTexture, probe: GPUTexture, mirrored: GPUTexture) => {
      const resources: GPUBindingResource[] = [
        { buffer: this.frameBuffer, size: SLOT_BYTES },
        s.linear,
        s.repeat,
        s.compare,
        s.sky,
        t.noise.createView(),
        array(t.detail),
        t.sky.createView(),
        t.surroundings.createView(),
        array(t.shadow),
        array(t.dome),
        { buffer: this.domeBuffer },
        array(t.waveShift),
        array(t.waveSlope),
        wake.createView(),
        probe.createView({ dimension: 'cube' }),
        array(t.dry),
        t.bed.createView(),
        t.weather.createView(),
        past.createView(),
        mirrored.createView(),
      ];
      return this.device.createBindGroup({
        layout: this.frameLayout,
        entries: resources.map((resource, binding) => ({ binding, resource })),
      });
    };
    // even pictures write the even depth and look back at the odd one
    this.views = {
      even: make(depthOdd, t.wake, t.probe, mirror),
      odd: make(depthEven, t.wake, t.probe, mirror),
      wake: make(t.noDepth, t.black, t.probe, t.black),
      probe: make(t.noDepth, t.wake, t.blackCube, t.black),
      mirrorEven: make(depthOdd, t.wake, t.probe, t.black),
      mirrorOdd: make(depthEven, t.wake, t.probe, t.black),
    };
  }

  /** Compiles a shader once and keeps it. */
  module(name: string, code: string): GPUShaderModule {
    let m = this.modules.get(name);
    if (!m) this.modules.set(name, (m = shader(this.device, code, name)));
    return m;
  }

  /** Draws one picture into another of the same or another size. */
  private copy(e: GPUCommandEncoder, from: GPUTextureView, to: GPUTextureView, format: GPUTextureFormat) {
    let pipeline = this.copies.get(format);
    if (!pipeline) {
      const module = this.module('mips', MIPS);
      pipeline = this.device.createRenderPipeline({
        label: `copy ${format}`,
        layout: 'auto',
        vertex: { module, entryPoint: 'vs' },
        fragment: { module, entryPoint: 'fs', targets: [{ format }] },
      });
      this.copies.set(format, pipeline);
    }
    const pass = e.beginRenderPass({ colorAttachments: [{ view: to, loadOp: 'clear', storeOp: 'store' }] });
    pass.setPipeline(pipeline);
    pass.setBindGroup(
      0,
      this.device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: from },
          { binding: 1, resource: this.samplers.linear },
        ],
      }),
    );
    pass.draw(3);
    pass.end();
  }

  /** Smaller and smaller copies of a texture. `layer` = only this one. */
  mipmaps(e: GPUCommandEncoder, texture: GPUTexture, layer = -1) {
    const view = (level: number, l: number) =>
      texture.createView({
        dimension: '2d',
        baseMipLevel: level,
        mipLevelCount: 1,
        baseArrayLayer: l,
        arrayLayerCount: 1,
      });
    const from = layer < 0 ? 0 : layer;
    const to = layer < 0 ? texture.depthOrArrayLayers : layer + 1;
    for (let l = from; l < to; l++) {
      for (let m = 1; m < texture.mipLevelCount; m++) {
        this.copy(e, view(m - 1, l), view(m, l), texture.format);
      }
    }
  }
}

const floatBits = new Float32Array(1);
const intBits = new Uint32Array(floatBits.buffer);
/** A number as a 16 bit float. */
function toHalf(v: number): number {
  floatBits[0] = v;
  const x = intBits[0];
  const sign = (x >> 16) & 0x8000;
  const exponent = ((x >> 23) & 255) - 112;
  if (exponent <= 0) return sign;
  if (exponent >= 31) return sign | 0x7bff;
  return sign | (exponent << 10) | ((x >> 13) & 1023);
}

/** The same row of random numbers for every start of the page. */
function random(seed: number) {
  let s = seed;
  return () => {
    s = (Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x9e3779b9) | 0;
    return ((s ^ (s >>> 14)) >>> 0) / 4294967296;
  };
}

function randomBytes(n: number): Uint8Array {
  const next = random(918273645);
  return Uint8Array.from({ length: n }, () => next() * 256);
}

/** Noise without low waves: four independent tiles of 128 x 128, made by sorting (few rounds are enough). */
function blueNoise(): Uint8Array {
  const N = 128;
  const out = new Uint8Array(N * N * 4);
  const next = random(1234567);
  for (let channel = 0; channel < 4; channel++) {
    let values = new Float32Array(N * N).map(() => next());
    for (let round = 0; round < 4; round++) {
      const sharp = new Float32Array(N * N);
      for (let y = 0; y < N; y++) {
        for (let x = 0; x < N; x++) {
          let sum = 0;
          let weight = 0;
          for (let j = -2; j <= 2; j++) {
            for (let i = -2; i <= 2; i++) {
              const g = Math.exp(-(i * i + j * j) / 2.4);
              sum += values[((y + j) & 127) * N + ((x + i) & 127)] * g;
              weight += g;
            }
          }
          sharp[y * N + x] = values[y * N + x] - sum / weight;
        }
      }
      const order = Array.from(sharp.keys()).sort((p, q) => sharp[p] - sharp[q]);
      const ranked = new Float32Array(N * N);
      order.forEach((p, i) => (ranked[p] = i / (N * N)));
      values = ranked;
    }
    for (let i = 0; i < N * N; i++) out[i * 4 + channel] = Math.min(255, Math.floor(values[i] * 256));
  }
  return out;
}
