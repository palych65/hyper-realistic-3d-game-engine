/** Copies of three.js geometries on the graphics card. A geometry is copied once and again when it changes. */
import type { BufferAttribute, BufferGeometry, InterleavedBufferAttribute } from 'three';
import { bufferOf } from '../gpu/device';

type Attribute = BufferAttribute | InterleavedBufferAttribute;

const VERTEX = GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST;
const INDEX = GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST;

export interface GpuGeometry {
  /** Two when the points move: this picture and the one before, for motion blur. */
  positions: GPUBuffer[];
  now: number;
  past: number;
  normal: GPUBuffer;
  color: GPUBuffer | null;
  uv: GPUBuffer | null;
  index: GPUBuffer | null;
  format: GPUIndexFormat;
  count: number;
  vertices: number;
  versions: { position: number; normal: number; color: number; uv: number };
  indexObject: unknown;
  moved: number;
}

const versionOf = (a: Attribute | undefined): number => (!a ? -1 : 'version' in a ? a.version : a.data.version);

/** Numbers of an attribute as plain floats, whatever way they are stored. */
export function floatsOf(a: Attribute): Float32Array {
  if (!('data' in a) && a.array instanceof Float32Array) return a.array;
  const out = new Float32Array(a.count * a.itemSize);
  for (let i = 0; i < a.count; i++) {
    for (let k = 0; k < a.itemSize; k++) out[i * a.itemSize + k] = a.getComponent(i, k);
  }
  return out;
}

/** Colours may have four parts; the shader wants three. */
function colorsOf(a: Attribute): Float32Array {
  if (a.itemSize === 3) return floatsOf(a);
  const out = new Float32Array(a.count * 3);
  for (let i = 0; i < a.count; i++) out.set([a.getX(i), a.getY(i), a.getZ(i)], i * 3);
  return out;
}

export class GeometryStore {
  private store = new WeakMap<BufferGeometry, GpuGeometry>();
  private spare = 0;
  /** For geometries without colours or uv. */
  ones!: GPUBuffer;
  zeros!: GPUBuffer;

  constructor(private device: GPUDevice) {
    this.grow(4096);
  }

  private grow(vertices: number) {
    if (vertices <= this.spare) return;
    this.spare = Math.ceil(vertices * 1.2);
    this.ones = bufferOf(this.device, new Float32Array(this.spare * 3).fill(1), VERTEX, 'ones');
    this.zeros = bufferOf(this.device, new Float32Array(this.spare * 3), VERTEX, 'zeros');
  }

  get(g: BufferGeometry, frame: number): GpuGeometry | null {
    const { position } = g.attributes;
    if (!position?.count) return null;
    if (!g.attributes.normal) g.computeVertexNormals();
    let e = this.store.get(g);
    if (e && (e.vertices !== position.count || e.indexObject !== g.index)) {
      this.drop(e);
      e = undefined;
    }
    if (!e) return this.add(g);
    this.refresh(e, g, frame);
    return e;
  }

  private add(g: BufferGeometry): GpuGeometry {
    const d = this.device;
    const { position, normal, color, uv } = g.attributes as Record<string, Attribute | undefined>;
    const raw = g.index?.array;
    const index = !raw || raw instanceof Uint16Array || raw instanceof Uint32Array ? raw : new Uint32Array(raw);
    const e: GpuGeometry = {
      positions: [bufferOf(d, floatsOf(position!), VERTEX, 'positions')],
      now: 0,
      past: 0,
      normal: bufferOf(d, floatsOf(normal!), VERTEX, 'normals'),
      color: color ? bufferOf(d, colorsOf(color), VERTEX, 'colours') : null,
      uv: uv ? bufferOf(d, floatsOf(uv), VERTEX, 'uv') : null,
      index: index ? bufferOf(d, index, INDEX, 'index') : null,
      format: index instanceof Uint16Array ? 'uint16' : 'uint32',
      count: index ? index.length : position!.count,
      vertices: position!.count,
      versions: {
        position: versionOf(position),
        normal: versionOf(normal),
        color: versionOf(color),
        uv: versionOf(uv),
      },
      indexObject: g.index,
      moved: -1,
    };
    this.grow(e.vertices);
    this.store.set(g, e);
    const gone = () => {
      g.removeEventListener('dispose', gone);
      if (this.store.get(g) === e) this.store.delete(g);
      this.drop(e);
    };
    g.addEventListener('dispose', gone);
    if (!g.boundingSphere) g.computeBoundingSphere();
    return e;
  }

  private refresh(e: GpuGeometry, g: BufferGeometry, frame: number) {
    const q = this.device.queue;
    const { position, normal, color, uv } = g.attributes as Record<string, Attribute | undefined>;
    if (versionOf(position) !== e.versions.position) {
      e.versions.position = versionOf(position);
      if (e.positions.length < 2) {
        e.positions.push(this.device.createBuffer({ size: e.positions[0].size, usage: VERTEX }));
      }
      e.past = e.now;
      e.now = 1 - e.now;
      q.writeBuffer(e.positions[e.now], 0, floatsOf(position!) as BufferSource);
      e.moved = frame;
      g.computeBoundingSphere();
    } else if (e.moved !== frame) {
      e.past = e.now;
    }
    if (versionOf(normal) !== e.versions.normal) {
      e.versions.normal = versionOf(normal);
      q.writeBuffer(e.normal, 0, floatsOf(normal!) as BufferSource);
    }
    if (e.color && versionOf(color) !== e.versions.color) {
      e.versions.color = versionOf(color);
      q.writeBuffer(e.color, 0, colorsOf(color!) as BufferSource);
    }
    if (e.uv && versionOf(uv) !== e.versions.uv) {
      e.versions.uv = versionOf(uv);
      q.writeBuffer(e.uv, 0, floatsOf(uv!) as BufferSource);
    }
  }

  private drop(e: GpuGeometry) {
    const all = [...e.positions, e.normal, e.color, e.uv, e.index];
    // the last pictures may still be on their way
    setTimeout(() => all.forEach((b) => b?.destroy()), 500);
  }
}
