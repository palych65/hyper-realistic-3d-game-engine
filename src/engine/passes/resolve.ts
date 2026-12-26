/** Puts the small picture of this moment and those before it together to a large smooth one, then blurs what moves. */
import type { Timer } from '../gpu/device';
import { HDR, type Resources } from '../gpu/resources';
import { SHADERS } from '../shaders';

/** Pixels per tile in which the motion blur looks for the fastest thing. */
const TILE = 16;

const BLURS = ['tile_max', 'tile_reach', 'blur_wide', 'blur_fine'] as const;
type BlurName = (typeof BLURS)[number];

export class Resolve {
  private taaPipe: GPURenderPipeline;
  private blurPipes = {} as Record<BlurName, GPURenderPipeline>;
  private settings: { taa: GPUBuffer; wide: GPUBuffer; fine: GPUBuffer };
  private t: Record<string, GPUTexture> = {};
  private groups = new Map<string, GPUBindGroup>();
  private width = 1;
  private height = 1;

  constructor(
    private r: Resources,
    private timer: Timer,
  ) {
    const d = r.device;
    const uniform = GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST;
    const buffer = (size: number) => d.createBuffer({ size, usage: uniform, label: 'resolve' });
    this.settings = { taa: buffer(16), wide: buffer(64), fine: buffer(64) };
    const visibility = GPUShaderStage.FRAGMENT;
    const picture = (binding: number, sampleType: GPUTextureSampleType = 'float') => ({
      binding,
      visibility,
      texture: { sampleType },
    });
    const numbers = (binding: number) => ({ binding, visibility, buffer: {} });
    const taaLayout = d.createBindGroupLayout({
      label: 'taa',
      entries: [picture(0), picture(1), picture(2, 'depth'), picture(3), numbers(4)],
    });
    const blurLayout = d.createBindGroupLayout({
      label: 'motion blur',
      entries: [picture(0), picture(1), numbers(2), picture(3)],
    });
    const pipe = (module: GPUShaderModule, entryPoint: string, layout: GPUBindGroupLayout, targets: number) =>
      d.createRenderPipeline({
        label: entryPoint,
        layout: d.createPipelineLayout({ bindGroupLayouts: [r.frameLayout, layout] }),
        vertex: { module, entryPoint: 'full' },
        fragment: { module, entryPoint, targets: Array.from({ length: targets }, () => ({ format: HDR })) },
      });
    this.taaPipe = pipe(r.module('resolve', SHADERS.resolve), 'taa', taaLayout, 2);
    const blur = r.module('blur', SHADERS.blur);
    for (const name of BLURS) this.blurPipes[name] = pipe(blur, name, blurLayout, 1);
  }

  /** width, height: of the canvas in pixels. */
  resize(width: number, height: number) {
    this.width = width;
    this.height = height;
    const make = (name: string, w: number, h: number) => {
      this.t[name]?.destroy();
      this.t[name] = this.r.device.createTexture({
        size: [w, h],
        format: HDR,
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
        label: name,
      });
    };
    for (const name of ['even', 'odd', 'motion', 'half', 'sharp']) make(name, width, height);
    const tilesX = Math.ceil(width / TILE);
    const tilesY = Math.ceil(height / TILE);
    make('fastest', tilesX, tilesY);
    make('reach', tilesX, tilesY);
    this.forget();
  }

  /** Has to be called when any picture that goes in was made anew. */
  forget() {
    this.groups.clear();
  }

  private draw(
    e: GPUCommandEncoder,
    pipe: GPURenderPipeline,
    label: string,
    to: GPUTexture[],
    frame: GPUBindGroup,
    key: string,
    resources: () => GPUBindingResource[],
  ) {
    let group = this.groups.get(key);
    if (!group) {
      group = this.r.device.createBindGroup({
        layout: pipe.getBindGroupLayout(1),
        entries: resources().map((resource, binding) => ({ binding, resource })),
      });
      this.groups.set(key, group);
    }
    const pass = e.beginRenderPass({
      label,
      colorAttachments: to.map((t) => ({ view: t.createView(), loadOp: 'clear', storeOp: 'store' })),
      timestampWrites: this.timer.pass(label),
    });
    pass.setPipeline(pipe);
    pass.setBindGroup(0, frame, [0]);
    pass.setBindGroup(1, group);
    pass.draw(3);
    pass.end();
  }

  /** Smooth picture of the size of the canvas. reset = forget the pictures before. */
  accumulate(
    e: GPUCommandEncoder,
    frame: GPUBindGroup,
    from: { color: GPUTexture; motion: GPUTexture; depth: GPUTexture },
    odd: boolean,
    reset: boolean,
    sharpness: number,
  ): GPUTexture {
    const old = odd ? this.t.even : this.t.odd;
    const out = odd ? this.t.odd : this.t.even;
    const numbers = new Float32Array([reset ? 1 : 0, sharpness, this.width, this.height]);
    this.r.queue.writeBuffer(this.settings.taa, 0, numbers);
    this.draw(e, this.taaPipe, 'taa', [out, this.t.motion], frame, `taa ${odd}`, () => [
      from.color.createView(),
      from.motion.createView(),
      from.depth.createView(),
      old.createView(),
      { buffer: this.settings.taa },
    ]);
    return out;
  }

  /** open = share of the time between two pictures that the shutter is open, 0..1 */
  motionBlur(e: GPUCommandEncoder, frame: GPUBindGroup, color: GPUTexture, open: number): GPUTexture {
    const { width: w, height: h } = this;
    const longest = 0.1 * h;
    const reach = Math.ceil(longest / 2 / TILE);
    const numbers = (steps: number) =>
      new Float32Array([
        w,
        h,
        1 / w,
        1 / h,
        w * open,
        h * open,
        longest,
        steps,
        TILE,
        reach,
        1.5,
        1 / 9,
        0,
        0,
        0,
        0,
      ]);
    this.r.queue.writeBuffer(this.settings.wide, 0, numbers(9));
    this.r.queue.writeBuffer(this.settings.fine, 0, numbers(5));
    const run = (name: BlurName, from: GPUTexture, to: GPUTexture, buffer: GPUBuffer, tiles: GPUTexture) =>
      this.draw(e, this.blurPipes[name], 'blur', [to], frame, `${name} ${from.label}`, () => [
        from.createView(),
        this.t.motion.createView(),
        { buffer },
        tiles.createView(),
      ]);
    const { fastest, reach: reached, half, sharp } = this.t;
    const none = this.r.textures.black;
    run('tile_max', color, fastest, this.settings.wide, none);
    run('tile_reach', fastest, reached, this.settings.wide, none);
    run('blur_wide', color, half, this.settings.wide, reached);
    run('blur_fine', half, sharp, this.settings.fine, reached);
    return sharp;
  }
}
