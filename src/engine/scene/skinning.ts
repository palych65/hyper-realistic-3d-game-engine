/** Bends skinned meshes on the graphics card: every point follows up to four bones. */
import { Matrix4, type SkinnedMesh } from 'three';
import { bufferOf } from '../gpu/device';
import type { Resources } from '../gpu/resources';
import { floatsOf } from './geometry';
import SKIN from '../shaders/skin.wgsl?raw';

const STORAGE = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST;

export interface Skin {
  positions: GPUBuffer[];
  normal: GPUBuffer;
  now: number;
  fresh: boolean;
  vertices: number;
  bones: GPUBuffer;
  matrices: Float32Array;
  groups: GPUBindGroup[];
}

export class Skinning {
  private pipeline: GPUComputePipeline;
  private skins = new WeakMap<SkinnedMesh, Skin>();
  private jobs: { group: GPUBindGroup; vertices: number }[] = [];
  private step = new Matrix4();
  private bone = new Matrix4();

  constructor(private r: Resources) {
    this.pipeline = r.device.createComputePipeline({
      label: 'skinning',
      layout: 'auto',
      compute: { module: r.module('skin', SKIN), entryPoint: 'skin' },
    });
  }

  /** Puts the mesh on the list for this picture and says where its bent points will be. */
  add(mesh: SkinnedMesh): Skin {
    let s = this.skins.get(mesh);
    if (!s) this.skins.set(mesh, (s = this.make(mesh)));
    const { skeleton, bindMatrix, bindMatrixInverse } = mesh;
    skeleton.update();
    const all = skeleton.boneMatrices as Float32Array;
    for (let i = 0; i < skeleton.bones.length; i++) {
      this.bone.fromArray(all, i * 16);
      this.step.multiplyMatrices(bindMatrixInverse, this.bone).multiply(bindMatrix);
      this.step.toArray(s.matrices, i * 16);
    }
    this.r.queue.writeBuffer(s.bones, 0, s.matrices as BufferSource);
    s.now = 1 - s.now;
    this.jobs.push({ group: s.groups[s.now], vertices: s.vertices });
    if (s.fresh) this.jobs.push({ group: s.groups[1 - s.now], vertices: s.vertices });
    s.fresh = false;
    return s;
  }

  private make(mesh: SkinnedMesh): Skin {
    const d = this.r.device;
    const { position, normal, skinIndex, skinWeight } = mesh.geometry.attributes;
    const n = position.count;
    // four bones and four shares per point, one byte each
    const weights = new Uint32Array(n * 2);
    const bytes = new Uint8Array(weights.buffer);
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < 4; k++) {
        bytes[i * 8 + k] = skinIndex.getComponent(i, k);
        bytes[i * 8 + 4 + k] = Math.round(skinWeight.getComponent(i, k) * 255);
      }
    }
    const count = mesh.skeleton.bones.length;
    if (count > 255) console.warn('Skinning: more than 255 bones are not supported.');
    const output = () =>
      d.createBuffer({ size: n * 12, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.STORAGE });
    const positions = [output(), output()];
    const bent = output();
    const rest = bufferOf(d, floatsOf(position), STORAGE);
    const restNormal = bufferOf(d, floatsOf(normal), STORAGE);
    const weightBuffer = bufferOf(d, weights, STORAGE);
    const bones = d.createBuffer({ size: count * 64, usage: STORAGE });
    const groups = positions.map((p) =>
      d.createBindGroup({
        layout: this.pipeline.getBindGroupLayout(0),
        entries: [rest, restNormal, weightBuffer, bones, p, bent].map((buffer, binding) => ({
          binding,
          resource: { buffer },
        })),
      }),
    );
    return {
      positions,
      normal: bent,
      now: 0,
      fresh: true,
      vertices: n,
      bones,
      matrices: new Float32Array(count * 16),
      groups,
    };
  }

  run(pass: GPUComputePassEncoder) {
    if (!this.jobs.length) return;
    pass.setPipeline(this.pipeline);
    for (const j of this.jobs) {
      pass.setBindGroup(0, j.group);
      pass.dispatchWorkgroups(Math.ceil(j.vertices / 64));
    }
    this.jobs = [];
  }
}
