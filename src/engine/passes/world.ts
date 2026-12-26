/** Everything that is drawn with triangles: pipelines, depth pictures for shadows, side pictures and the world itself. */
import { SLOT_BYTES } from '../frame';
import type { Timer } from '../gpu/device';
import { DEPTH, HDR, type Resources } from '../gpu/resources';
import { SHADERS } from '../shaders';
import type { Draw, SceneReader } from '../scene/reader';
import type { Ocean } from './ocean';

const MOTION: GPUTextureFormat = 'rg16float';
const VERTEX = GPUShaderStage.VERTEX;
const FRAGMENT = GPUShaderStage.FRAGMENT;
/** Streaks of rain round the camera when it rains as hard as it can. */
const RAIN = 5200;

type Pipes = Record<string, GPURenderPipeline>;

const overlay: GPUBlendState = {
  color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
  alpha: { srcFactor: 'zero', dstFactor: 'one' },
};
const depthTest = (write = true, depthCompare: GPUCompareFunction = 'greater'): GPUDepthStencilState => ({
  format: DEPTH,
  depthWriteEnabled: write,
  depthCompare,
});

export interface WorldTargets {
  color: GPUTexture;
  motion: GPUTexture;
  depth: GPUTexture;
}

export class World {
  private pipes: Pipes = {};
  private objectLayout: GPUBindGroupLayout;
  private objectGroup: GPUBindGroup | null = null;
  private objectBuffer: GPUBuffer | null = null;
  private dotGroup: GPUBindGroup;
  private gustGroup: GPUBindGroup;

  constructor(
    private r: Resources,
    private reader: SceneReader,
    private timer: Timer,
  ) {
    const d = r.device;
    const storage: GPUBufferBindingLayout = { type: 'read-only-storage' };
    const list = (label: string) =>
      d.createBindGroupLayout({
        label,
        entries: [{ binding: 0, visibility: VERTEX | FRAGMENT, buffer: storage }],
      });
    this.objectLayout = list('objects');
    const dots = list('dots');
    const gusts = d.createBindGroupLayout({
      label: 'gusts',
      entries: [{ binding: 0, visibility: VERTEX | FRAGMENT, texture: {} }],
    });
    this.dotGroup = d.createBindGroup({
      layout: dots,
      entries: [{ binding: 0, resource: { buffer: reader.dotBuffer } }],
    });
    this.gustGroup = d.createBindGroup({
      layout: gusts,
      entries: [{ binding: 0, resource: r.textures.gusts.createView() }],
    });
    this.surfacePipes();
    this.seaPipes(gusts);
    this.skyPipes(dots);
  }

  private layout(...bindGroupLayouts: GPUBindGroupLayout[]) {
    return this.r.device.createPipelineLayout({ bindGroupLayouts });
  }

  /** Solid and clear things, one by one and as many copies, for the main picture, side pictures and depth. */
  private surfacePipes() {
    const { device: d, frameLayout, depthLayout } = this.r;
    const module = this.r.module('surface', SHADERS.surface);
    const maps = this.reader.textures.layout;
    const three: GPUVertexFormat = 'float32x3';
    const formats: GPUVertexFormat[] = [three, three, three, three, 'float32x2', three];
    const buffers = formats.map((format, shaderLocation) => ({
      arrayStride: format === three ? 12 : 8,
      attributes: [{ shaderLocation, offset: 0, format }],
    }));
    const layout = this.layout(frameLayout, this.objectLayout, maps);
    for (const many of ['', '_many']) {
      const vertex = { module, entryPoint: `vs${many}`, buffers };
      this.pipes[`solid${many}`] = d.createRenderPipeline({
        label: `solid${many}`,
        layout,
        vertex,
        fragment: { module, entryPoint: 'fs', targets: [{ format: HDR }, { format: MOTION }] },
        depthStencil: depthTest(),
      });
      this.pipes[`side${many}`] = d.createRenderPipeline({
        label: `side${many}`,
        layout,
        vertex,
        fragment: { module, entryPoint: 'fs', constants: { SIDE: 1 }, targets: [{ format: HDR }] },
        depthStencil: depthTest(),
      });
      this.pipes[`clear${many}`] = d.createRenderPipeline({
        label: `clear${many}`,
        layout,
        vertex,
        fragment: {
          module,
          entryPoint: 'fs_clear',
          targets: [
            { format: HDR, blend: overlay },
            { format: MOTION, writeMask: 0 },
          ],
        },
        depthStencil: depthTest(false),
      });
      for (const format of [DEPTH, 'depth16unorm'] as GPUTextureFormat[]) {
        this.pipes[`${format}${many}`] = d.createRenderPipeline({
          label: `${format}${many}`,
          layout: many
            ? this.layout(depthLayout, this.objectLayout, maps)
            : this.layout(depthLayout, this.objectLayout),
          vertex: { module, entryPoint: `depth${many}`, buffers: buffers.slice(0, 1) },
          depthStencil: { ...depthTest(), format },
        });
      }
    }
  }

  private seaPipes(gusts: GPUBindGroupLayout) {
    const { device: d, frameLayout } = this.r;
    const module = this.r.module('sea', SHADERS.sea);
    this.pipes.sea = d.createRenderPipeline({
      label: 'sea',
      layout: this.layout(frameLayout, gusts),
      vertex: { module, entryPoint: 'vs' },
      fragment: { module, entryPoint: 'fs', targets: [{ format: HDR }, { format: MOTION }] },
      depthStencil: depthTest(),
    });
    const brightest = { srcFactor: 'one', dstFactor: 'one', operation: 'max' } as const;
    this.pipes.trail = d.createRenderPipeline({
      label: 'foam trails',
      layout: this.layout(frameLayout),
      vertex: {
        module,
        entryPoint: 'vs_trail',
        buffers: [
          {
            arrayStride: 24,
            attributes: [
              { shaderLocation: 0, offset: 0, format: 'float32x3' },
              { shaderLocation: 1, offset: 12, format: 'float32x3' },
            ],
          },
        ],
      },
      fragment: {
        module,
        entryPoint: 'fs_trail',
        targets: [{ format: HDR, blend: { color: brightest, alpha: brightest } }],
      },
      primitive: { topology: 'triangle-strip' },
    });
  }

  private skyPipes(dots: GPUBindGroupLayout) {
    const { device: d, frameLayout } = this.r;
    const module = this.r.module('sky', SHADERS.sky);
    const over: GPUColorTargetState[] = [
      { format: HDR, blend: overlay },
      { format: MOTION, writeMask: 0 },
    ];
    this.pipes.sky = d.createRenderPipeline({
      label: 'sky',
      layout: this.layout(frameLayout),
      vertex: { module, entryPoint: 'vs_sky' },
      fragment: { module, entryPoint: 'fs_sky', targets: [{ format: HDR }, { format: MOTION }] },
      depthStencil: depthTest(false, 'equal'),
    });
    this.pipes.dots = d.createRenderPipeline({
      label: 'dots',
      layout: this.layout(frameLayout, dots),
      vertex: { module, entryPoint: 'vs_dot' },
      fragment: { module, entryPoint: 'fs_dot', targets: over },
      depthStencil: depthTest(false),
    });
    this.pipes.rain = d.createRenderPipeline({
      label: 'rain',
      layout: this.layout(frameLayout),
      vertex: { module, entryPoint: 'vs_rain' },
      fragment: { module, entryPoint: 'fs_rain', targets: over },
      depthStencil: depthTest(false),
    });
  }

  /** Has to be called after the scene was read and before anything is drawn. */
  begin() {
    if (this.objectBuffer === this.reader.objectBuffer) return;
    this.objectBuffer = this.reader.objectBuffer;
    this.objectGroup = this.r.device.createBindGroup({
      layout: this.objectLayout,
      entries: [{ binding: 0, resource: { buffer: this.objectBuffer } }],
    });
  }

  private one(pass: GPURenderPassEncoder, x: Draw) {
    // instanced meshes read their number from the list of instances instead
    const id = x.instanced ? 0 : x.id;
    if (x.index) {
      pass.setIndexBuffer(x.index, x.format);
      pass.drawIndexed(x.count, x.instances, x.first, 0, id);
    } else {
      pass.draw(x.count, x.instances, x.first, id);
    }
  }

  private shaded(pass: GPURenderPassEncoder, list: Draw[], pipe: string) {
    let current = '';
    let maps: GPUBindGroup | null = null;
    for (const x of list) {
      const name = pipe + (x.instanced ? '_many' : '');
      if (name !== current) {
        current = name;
        pass.setPipeline(this.pipes[name]);
      }
      if (x.maps !== maps) {
        maps = x.maps;
        pass.setBindGroup(2, maps);
      }
      [x.position, x.normal, x.past, x.color, x.uv, x.rest].forEach((b, i) => pass.setVertexBuffer(i, b));
      this.one(pass, x);
    }
  }

  /** Depth only: shadow maps and the map of what keeps water out. */
  depth(e: GPUCommandEncoder, label: string, texture: GPUTexture, layer: number, slot: number, list: Draw[]) {
    const pass = e.beginRenderPass({
      label,
      colorAttachments: [],
      depthStencilAttachment: {
        view: texture.createView({ dimension: '2d', baseArrayLayer: layer, arrayLayerCount: 1 }),
        depthLoadOp: 'clear',
        depthStoreOp: 'store',
        depthClearValue: 0,
      },
      timestampWrites: this.timer.pass(label),
    });
    pass.setBindGroup(0, this.r.depthGroup, [slot * SLOT_BYTES]);
    pass.setBindGroup(1, this.objectGroup!);
    let current = '';
    for (const x of list) {
      const name = texture.format + (x.instanced ? '_many' : '');
      if (name !== current) {
        current = name;
        pass.setPipeline(this.pipes[name]);
      }
      if (x.instanced) pass.setBindGroup(2, x.maps);
      pass.setVertexBuffer(0, x.position);
      this.one(pass, x);
    }
    pass.end();
  }

  /** A side picture: the scene in a mirror, or one side of the surroundings of the focus. */
  side(
    e: GPUCommandEncoder,
    label: string,
    view: GPUTextureView,
    depth: GPUTexture,
    slot: number,
    frame: GPUBindGroup,
    list: Draw[],
  ) {
    const pass = e.beginRenderPass({
      label,
      colorAttachments: [{ view, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }],
      depthStencilAttachment: {
        view: depth.createView(),
        depthLoadOp: 'clear',
        depthStoreOp: 'discard',
        depthClearValue: 0,
      },
      timestampWrites: this.timer.pass(label),
    });
    pass.setBindGroup(0, frame, [slot * SLOT_BYTES]);
    pass.setBindGroup(1, this.objectGroup!);
    this.shaded(pass, list, 'side');
    pass.end();
  }

  /** The trails of foam, seen from above. */
  trails(e: GPUCommandEncoder) {
    const pass = e.beginRenderPass({
      label: 'foam trails',
      colorAttachments: [
        {
          view: this.r.textures.wake.createView(),
          loadOp: 'clear',
          storeOp: 'store',
          clearValue: [0, 0, 0, 0],
        },
      ],
      timestampWrites: this.timer.pass('trails'),
    });
    pass.setPipeline(this.pipes.trail);
    pass.setBindGroup(0, this.r.views.wake, [0]);
    for (const t of this.reader.trails) {
      pass.setVertexBuffer(0, t.buffer);
      pass.draw(t.corners);
    }
    pass.end();
  }

  /** The main picture. */
  draw(e: GPUCommandEncoder, targets: WorldTargets, frame: GPUBindGroup, ocean: Ocean | null, rain: number) {
    const store = { loadOp: 'clear', storeOp: 'store' } as const;
    const pass = e.beginRenderPass({
      label: 'world',
      colorAttachments: [
        { view: targets.color.createView(), ...store, clearValue: [0, 0, 0, 1] },
        { view: targets.motion.createView(), ...store, clearValue: [0, 0, 0, 0] },
      ],
      depthStencilAttachment: {
        view: targets.depth.createView(),
        depthLoadOp: 'clear',
        depthStoreOp: 'store',
        depthClearValue: 0,
      },
      timestampWrites: this.timer.pass('world'),
    });
    const seen = this.reader.draws.filter((x) => x.seen);
    pass.setBindGroup(0, frame, [0]);
    pass.setBindGroup(1, this.objectGroup!);
    this.shaded(
      pass,
      seen.filter((x) => !x.clear),
      'solid',
    );
    if (ocean) {
      pass.setPipeline(this.pipes.sea);
      pass.setBindGroup(1, this.gustGroup);
      pass.setIndexBuffer(ocean.grid, 'uint32');
      pass.drawIndexed(ocean.corners);
    }
    pass.setPipeline(this.pipes.sky);
    pass.draw(3);
    const clear = seen.filter((x) => x.clear);
    if (clear.length) {
      pass.setBindGroup(1, this.objectGroup!);
      this.shaded(pass, clear, 'clear');
    }
    if (this.reader.dotCount) {
      pass.setPipeline(this.pipes.dots);
      pass.setBindGroup(1, this.dotGroup);
      pass.draw(6, this.reader.dotCount);
    }
    if (rain > 0.02) {
      pass.setPipeline(this.pipes.rain);
      pass.draw(6, Math.round(RAIN * Math.min(1, rain)));
    }
    pass.end();
  }
}
