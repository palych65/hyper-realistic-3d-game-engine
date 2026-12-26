/** Copies of three.js textures on the graphics card, and the bind groups that hold the maps of a material. */
import type { Texture } from 'three';
import type { Resources } from '../gpu/resources';

interface Entry {
  texture: GPUTexture;
  version: number;
}

export interface Maps {
  color: Texture | null;
  normal: Texture | null;
  /** glTF style: occlusion in red, roughness in green, metalness in blue. */
  orm: Texture | null;
  emissive: Texture | null;
}

let ids = 0;

export class TextureStore {
  readonly layout: GPUBindGroupLayout;
  private store = new WeakMap<Texture, Entry>();
  private names = new WeakMap<GPUTexture, number>();
  private groups = new Map<string, GPUBindGroup>();
  private noInstances: GPUBuffer;

  constructor(private r: Resources) {
    const texture = (binding: number): GPUBindGroupLayoutEntry => ({
      binding,
      visibility: GPUShaderStage.FRAGMENT,
      texture: {},
    });
    this.layout = r.device.createBindGroupLayout({
      label: 'maps',
      entries: [
        texture(0),
        { binding: 1, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
        texture(2),
        texture(3),
        texture(4),
      ],
    });
    this.noInstances = r.device.createBuffer({ size: 256, usage: GPUBufferUsage.STORAGE });
  }

  /** The bind group for these maps, with the places of the instances if there are any. */
  group(maps: Maps, instances?: GPUBuffer): GPUBindGroup {
    const t = this.r.textures;
    const color = this.get(maps.color) ?? t.white;
    const normal = this.get(maps.normal) ?? t.flat;
    const orm = this.get(maps.orm) ?? t.white;
    const emissive = this.get(maps.emissive) ?? t.white;
    const key = [color, normal, orm, emissive].map((x) => this.nameOf(x)).join('/');
    if (instances) return this.make(color, normal, orm, emissive, instances);
    let g = this.groups.get(key);
    if (!g) this.groups.set(key, (g = this.make(color, normal, orm, emissive, this.noInstances)));
    return g;
  }

  private nameOf(t: GPUTexture) {
    let n = this.names.get(t);
    if (n === undefined) this.names.set(t, (n = ids++));
    return n;
  }

  private make(
    color: GPUTexture,
    normal: GPUTexture,
    orm: GPUTexture,
    emissive: GPUTexture,
    buffer: GPUBuffer,
  ) {
    return this.r.device.createBindGroup({
      layout: this.layout,
      entries: [
        { binding: 0, resource: color.createView() },
        { binding: 1, resource: { buffer } },
        { binding: 2, resource: normal.createView() },
        { binding: 3, resource: orm.createView() },
        { binding: 4, resource: emissive.createView() },
      ],
    });
  }

  private get(t: Texture | null): GPUTexture | null {
    const image = t?.image as { width?: number; height?: number; data?: ArrayBufferView } | undefined;
    if (!t || !image?.width || !image.height) return null;
    const { width, height } = image;
    let e = this.store.get(t);
    if (e && e.version === t.version) return e.texture;
    const { device, queue } = this.r;
    const format: GPUTextureFormat = t.colorSpace === 'srgb' ? 'rgba8unorm-srgb' : 'rgba8unorm';
    if (!e || e.texture.width !== width || e.texture.height !== height) {
      const texture = device.createTexture({
        size: [width, height],
        format,
        mipLevelCount: Math.floor(Math.log2(Math.max(width, height))) + 1,
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
        label: t.name || 'map',
      });
      e = { texture, version: -1 };
      this.store.set(t, e);
      const gone = () => {
        t.removeEventListener('dispose', gone);
        this.store.delete(t);
        this.groups.clear();
        setTimeout(() => texture.destroy(), 500);
      };
      t.addEventListener('dispose', gone);
    }
    e.version = t.version;
    if (image.data) {
      queue.writeTexture({ texture: e.texture }, image.data as BufferSource, { bytesPerRow: width * 4 }, [
        width,
        height,
      ]);
    } else {
      queue.copyExternalImageToTexture(
        { source: t.image as GPUCopyExternalImageSource, flipY: t.flipY },
        { texture: e.texture, colorSpace: 'srgb' },
        [width, height],
      );
    }
    const encoder = device.createCommandEncoder();
    this.r.mipmaps(encoder, e.texture);
    queue.submit([encoder.finish()]);
    return e.texture;
  }
}
