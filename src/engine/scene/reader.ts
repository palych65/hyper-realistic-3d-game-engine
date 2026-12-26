/**
 * Reads a three.js scene once per picture and lists what has to be drawn. three.js itself draws nothing: it is
 * used for its scene graph, its geometries, its materials and its loaders.
 */
import type {
  Camera,
  InstancedMesh,
  Line,
  Material,
  Mesh,
  MeshPhysicalMaterial,
  Object3D,
  Points,
  PointsMaterial,
  PointLight,
  SkinnedMesh,
  SpotLight,
  Sprite,
} from 'three';
import type { Resources } from '../gpu/resources';
import { KINDS, type Surface } from '../materials';
import type { FoamTrail } from './foamTrail';
import { GeometryStore } from './geometry';
import type { Particles } from './particles';
import { Skinning } from './skinning';
import { TextureStore, type Maps } from './textures';

/** Floats per object, as in the struct Object of shaders/surface.wgsl. */
const OBJECT = 64;
/** Floats per small thing (particle, line, glow), as in the struct Dot of shaders/sky.wgsl. */
const DOT = 12;
const MOST_DOTS = 9000;
const STORAGE = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST;
const VERTEX = GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST;

/** Bits of Object.maps.x */
const FLAG = {
  exterior: 1,
  mirror: 2,
  colorMap: 4,
  normalMap: 8,
  ormMap: 16,
  emissiveMap: 32,
  skinned: 64,
  clamp: 128,
  occlusion: 256,
};

/** What a small thing looks like, the same numbers as in shaders/sky.wgsl. */
const DOT_KIND = { line: 0, spray: 1, smoke: 2, glow: 3 };

export interface Draw {
  clear: boolean;
  instanced: boolean;
  position: GPUBuffer;
  past: GPUBuffer;
  normal: GPUBuffer;
  color: GPUBuffer;
  uv: GPUBuffer;
  /** Place on the object before bones bend it: the fine structure sticks to it. */
  rest: GPUBuffer;
  index: GPUBuffer | null;
  format: GPUIndexFormat;
  first: number;
  count: number;
  instances: number;
  id: number;
  maps: GPUBindGroup;
  /** Middle (from the origin of this picture) and radius. */
  center: [number, number, number];
  radius: number;
  casts: boolean;
  seen: boolean;
  /** Large ground takes shadows of the sky but throws none, else it would shade itself. */
  ground: boolean;
  dry: boolean;
  /** Part of the object in focus. */
  own: boolean;
  /** Shows in the mirror picture. */
  mirrored: boolean;
  /** Metres from the camera to its nearest side. */
  distance: number;
}

export interface LampInfo {
  place: [number, number, number];
  reach: number;
  color: [number, number, number];
  aim: [number, number, number];
  inner: number;
  outer: number;
}

export interface TrailDraw {
  buffer: GPUBuffer;
  corners: number;
}

interface InstanceData {
  buffer: GPUBuffer;
  capacity: number;
  matrixVersion: number;
  colorVersion: number;
  group: GPUBindGroup;
}

type AnyMaterial = MeshPhysicalMaterial;

export class SceneReader {
  readonly textures: TextureStore;
  readonly skinning: Skinning;
  objects = new Float32Array(OBJECT * 512);
  objectBuffer: GPUBuffer;
  objectCount = 0;
  draws: Draw[] = [];
  lamps: LampInfo[] = [];
  trails: TrailDraw[] = [];
  readonly dots = new Float32Array(DOT * MOST_DOTS);
  readonly dotBuffer: GPUBuffer;
  dotCount = 0;
  triangles = 0;
  /** Height of the plane that mirrors, set by the engine. */
  mirrorHeight = 0;

  private geometries: GeometryStore;
  private past = new WeakMap<object, { matrix: Float64Array; frame: number }>();
  private instances = new WeakMap<InstancedMesh, InstanceData>();
  private trailBuffers = new WeakMap<FoamTrail, GPUBuffer>();
  private warned = new Set<string>();
  private frame = 0;
  private origin: [number, number] = [0, 0];

  constructor(private r: Resources) {
    this.textures = new TextureStore(r);
    this.skinning = new Skinning(r);
    this.geometries = new GeometryStore(r.device);
    this.objectBuffer = r.device.createBuffer({
      size: this.objects.byteLength,
      usage: STORAGE,
      label: 'objects',
    });
    this.dotBuffer = r.device.createBuffer({ size: this.dots.byteLength, usage: STORAGE, label: 'dots' });
  }

  /**
   * planes: the sides of the view (from the origin). origin: the place in the world that is (0, 0) on the
   * graphics card, so that numbers stay small and exact far from the start.
   */
  read(scene: Object3D, camera: Camera, planes: number[][], origin: [number, number], focus: Object3D | null) {
    this.frame++;
    this.origin = origin;
    this.objectCount = this.dotCount = this.triangles = 0;
    this.draws = [];
    this.lamps = [];
    this.trails = [];
    const eye = camera.matrixWorld.elements;
    const viewer: [number, number, number] = [eye[12] - origin[0], eye[13], eye[14] - origin[1]];
    this.walk(scene, false, focus, planes, viewer);
    // near things first: what they hide costs nothing. Clear things the other way round: they lie on top.
    this.draws.sort((a, b) => {
      if (a.clear !== b.clear) return a.clear ? 1 : -1;
      return a.clear ? b.distance - a.distance : a.distance - b.distance;
    });
    this.upload();
  }

  private upload() {
    const q = this.r.queue;
    if (this.objects.byteLength > this.objectBuffer.size) {
      this.objectBuffer.destroy();
      this.objectBuffer = this.r.device.createBuffer({
        size: this.objects.byteLength,
        usage: STORAGE,
        label: 'objects',
      });
    }
    if (this.objectCount) {
      q.writeBuffer(this.objectBuffer, 0, this.objects as BufferSource, 0, this.objectCount * OBJECT);
    }
    if (this.dotCount) q.writeBuffer(this.dotBuffer, 0, this.dots as BufferSource, 0, this.dotCount * DOT);
  }

  private walk(
    o: Object3D,
    own: boolean,
    focus: Object3D | null,
    planes: number[][],
    eye: [number, number, number],
  ) {
    if (!o.visible) return;
    own ||= o === focus;
    const x = o as Partial<
      Mesh & InstancedMesh & SkinnedMesh & Points & Line & Sprite & PointLight & SpotLight
    >;
    if (x.isMesh) this.mesh(o as Mesh, own, planes, eye);
    else if (x.isPoints) this.points(o as Points);
    else if (x.isLine) this.line(o as Line);
    else if (x.isSprite) this.sprite(o as Sprite);
    else if (x.isPointLight || x.isSpotLight) this.lamp(o as PointLight | SpotLight);
    else if ('isParticles' in o) this.particles(o as Particles);
    else if ('isFoamTrail' in o) this.trail(o as FoamTrail);
    else if ((o as { isLight?: boolean }).isLight) {
      this.warn(`${o.type} is left out: the engine has its own sun and sky. Use PointLight and SpotLight.`);
    }
    for (const child of o.children) this.walk(child, own, focus, planes, eye);
  }

  private warn(text: string) {
    if (this.warned.has(text)) return;
    this.warned.add(text);
    console.warn(`Engine: ${text}`);
  }

  // ------------------------------------------------------------------ meshes

  private mesh(o: Mesh, own: boolean, planes: number[][], eye: [number, number, number]) {
    if (!Array.isArray(o.material)) {
      this.part(o, o.material, own, planes, eye);
      return;
    }
    for (const group of o.geometry.groups) {
      const material = o.material[group.materialIndex ?? 0];
      if (material) this.part(o, material, own, planes, eye, group);
    }
  }

  private part(
    o: Mesh,
    material: Material,
    own: boolean,
    planes: number[][],
    eye: [number, number, number],
    group?: { start: number; count: number },
  ) {
    if (!material.visible || !material.colorWrite) return;
    const m = material as AnyMaterial;
    if (!m.color) {
      this.warn(`a ${material.type} is left out: only materials with a colour can be drawn.`);
      return;
    }
    const many = (o as InstancedMesh).isInstancedMesh ? (o as InstancedMesh) : null;
    const skinned = (o as SkinnedMesh).isSkinnedMesh ? (o as SkinnedMesh) : null;
    if (many && !many.count) return;
    const g = this.geometries.get(o.geometry, this.frame);
    if (!g) return;
    if (o.morphTargetInfluences?.length) this.warn('morph targets are not supported.');

    const { center, radius } = this.sphere(o, !o.frustumCulled || skinned !== null || g.positions.length > 1);
    const inView = (y: number) =>
      planes.every((p) => p[0] * center[0] + p[1] * y + p[2] * center[2] + p[3] > -radius);
    let seen = inView(center[1]);
    const distance = Math.hypot(center[0] - eye[0], center[1] - eye[1], center[2] - eye[2]);
    if (radius / Math.max(distance, 0.01) < 0.0006) seen = false;
    // simple versions for far away, and small things that are left out there
    const { drawFrom, drawTo } = o.userData as { drawFrom?: number; drawTo?: number };
    if ((drawFrom !== undefined && distance < drawFrom) || (drawTo !== undefined && distance >= drawTo)) return;

    const surface: Surface = (m.userData.surface as Surface) ?? { kind: 'standard' };
    const id = this.object(o, m, surface, skinned !== null);
    let first = 0;
    let { count } = g;
    if (o.geometry.drawRange.count !== Infinity) {
      first = o.geometry.drawRange.start;
      count = Math.min(o.geometry.drawRange.count, g.count - first);
    }
    if (group) {
      first = group.start;
      count = Math.min(group.count, g.count - first);
    }
    if (count <= 0) return;

    const maps = this.mapsOf(m);
    const skin = skinned ? this.skinning.add(skinned) : null;
    this.draws.push({
      clear: m.transparent,
      instanced: many !== null,
      position: skin ? skin.positions[skin.now] : g.positions[g.now],
      past: skin ? skin.positions[1 - skin.now] : g.positions[g.past],
      normal: skin ? skin.normal : g.normal,
      color: g.color && m.vertexColors ? g.color : this.geometries.ones,
      uv: g.uv ?? this.geometries.zeros,
      rest: g.positions[0],
      index: g.index,
      format: g.format,
      first,
      count,
      instances: many ? many.count : 1,
      id,
      maps: many ? this.instanceGroup(many, id, maps) : this.textures.group(maps),
      center,
      radius,
      casts: !m.transparent && surface.kind !== 'glow' && o.userData.noShadow !== true,
      seen,
      ground: surface.kind === 'ground' || surface.kind === 'asphalt' || o.userData.ground === true,
      dry: o.userData.keepsWaterOut === true,
      own,
      // the mirror shows what the camera would see of the scene turned upside down
      mirrored:
        o.userData.noMirror !== true && radius / distance > 0.002 && inView(2 * this.mirrorHeight - center[1]),
      distance: distance - radius,
    });
    if (seen) this.triangles += (count / 3) * (many ? many.count : 1);
  }

  /** The ball round a mesh. Without one (`open`) the mesh is always drawn. */
  private sphere(o: Mesh, open: boolean): { center: [number, number, number]; radius: number } {
    const w = o.matrixWorld.elements;
    const many = o as InstancedMesh;
    if (many.isInstancedMesh && !many.boundingSphere) many.computeBoundingSphere();
    const s = many.isInstancedMesh ? many.boundingSphere : o.geometry.boundingSphere;
    if (open || !s || !(s.radius > 0)) {
      return { center: [w[12] - this.origin[0], w[13], w[14] - this.origin[1]], radius: 1e9 };
    }
    const { x, y, z } = s.center;
    const scale = Math.max(
      Math.hypot(w[0], w[1], w[2]),
      Math.hypot(w[4], w[5], w[6]),
      Math.hypot(w[8], w[9], w[10]),
    );
    return {
      center: [
        w[0] * x + w[4] * y + w[8] * z + w[12] - this.origin[0],
        w[1] * x + w[5] * y + w[9] * z + w[13],
        w[2] * x + w[6] * y + w[10] * z + w[14] - this.origin[1],
      ],
      radius: s.radius * scale,
    };
  }

  private mapsOf(m: AnyMaterial): Maps {
    return {
      color: m.map ?? null,
      normal: m.normalMap ?? null,
      orm: m.roughnessMap ?? m.metalnessMap ?? m.aoMap ?? null,
      emissive: m.emissiveMap ?? null,
    };
  }

  /** Writes the record of an object and returns its number. */
  private object(o: Mesh, m: AnyMaterial, s: Surface, skinned: boolean): number {
    const id = this.objectCount++;
    const at = id * OBJECT;
    if (at + OBJECT > this.objects.length) {
      const larger = new Float32Array(this.objects.length * 2);
      larger.set(this.objects);
      this.objects = larger;
    }
    const a = this.objects;
    const now = o.matrixWorld.elements;
    let past = this.past.get(o);
    if (!past) this.past.set(o, (past = { matrix: Float64Array.from(now), frame: this.frame }));
    // an object that was hidden a moment ago has not moved, it has appeared
    const known = past.frame >= this.frame - 1;
    const before = known ? past.matrix : now;
    for (let i = 0; i < 16; i++) {
      const shift = i === 12 ? this.origin[0] : i === 14 ? this.origin[1] : 0;
      a[at + i] = now[i] - shift;
      a[at + 16 + i] = before[i] - shift;
    }
    this.remember.push([past, now]);

    const e = m.emissive;
    const glowing = e ? (m.emissiveIntensity ?? 1) : 0;
    const special = s.special ?? [];
    const { map } = m;
    let flags = 0;
    if (s.exterior) flags |= FLAG.exterior;
    if (s.mirror) flags |= FLAG.mirror;
    if (map) flags |= FLAG.colorMap;
    if (m.normalMap) flags |= FLAG.normalMap;
    if (m.roughnessMap || m.metalnessMap) flags |= FLAG.ormMap;
    if (m.aoMap && m.aoMap === (m.roughnessMap ?? m.metalnessMap ?? m.aoMap)) flags |= FLAG.occlusion;
    if (m.emissiveMap) flags |= FLAG.emissiveMap;
    if (skinned) flags |= FLAG.skinned;
    if (map && map.wrapS === 1001) flags |= FLAG.clamp;
    const basic = m.type === 'MeshBasicMaterial';
    const kind = basic ? KINDS.indexOf('glow') : KINDS.indexOf(s.kind);
    a.set(
      [
        ...[m.color.r, m.color.g, m.color.b, m.transparent ? m.opacity : 1],
        ...(basic
          ? [m.color.r, m.color.g, m.color.b, 0]
          : [(e?.r ?? 0) * glowing, (e?.g ?? 0) * glowing, (e?.b ?? 0) * glowing, m.normalScale?.x ?? 1]),
        ...[m.roughness ?? 0.8, m.metalness ?? 0, m.clearcoat ?? 0, m.clearcoatRoughness ?? 0.1],
        ...[kind, s.scale ?? 1, s.wear ?? 0, s.dirt ?? 0],
        ...[m.sheen ?? 0, s.translucency ?? 0, s.soak ?? 0, s.wet ?? 0],
        ...[special[0] ?? 0, special[1] ?? 0, special[2] ?? 0, special[3] ?? 0],
        ...[flags, m.alphaTest ?? 0, m.aoMapIntensity ?? 1, m.ior ?? 1.5],
        ...[map?.repeat.x ?? 1, map?.repeat.y ?? 1, map?.offset.x ?? 0, map?.offset.y ?? 0],
      ],
      at + 32,
    );
    return id;
  }

  private remember: [{ matrix: Float64Array; frame: number }, ArrayLike<number>][] = [];
  /** After the picture: what is now is the past of the next one. */
  finish() {
    for (const [past, now] of this.remember) {
      past.matrix.set(now);
      past.frame = this.frame;
    }
    this.remember = [];
  }

  private instanceGroup(o: InstancedMesh, id: number, maps: Maps): GPUBindGroup {
    const capacity = o.instanceMatrix.count;
    let e = this.instances.get(o);
    if (!e || e.capacity < capacity) {
      const buffer = this.r.device.createBuffer({
        size: 16 + capacity * 80,
        usage: STORAGE,
        label: 'instances',
      });
      e = { buffer, capacity, matrixVersion: -1, colorVersion: -1, group: this.textures.group(maps, buffer) };
      this.instances.set(o, e);
      const mine = e;
      o.addEventListener('dispose', () => mine.buffer.destroy());
    }
    const colors = o.instanceColor;
    if (e.matrixVersion !== o.instanceMatrix.version || e.colorVersion !== (colors?.version ?? 0)) {
      e.matrixVersion = o.instanceMatrix.version;
      e.colorVersion = colors?.version ?? 0;
      const all = new Float32Array(o.count * 20);
      for (let i = 0; i < o.count; i++) {
        all.set((o.instanceMatrix.array as Float32Array).subarray(i * 16, i * 16 + 16), i * 20);
        all.set(colors ? [colors.getX(i), colors.getY(i), colors.getZ(i)] : [1, 1, 1], i * 20 + 16);
      }
      this.r.queue.writeBuffer(e.buffer, 16, all as BufferSource);
    }
    this.r.queue.writeBuffer(e.buffer, 0, new Uint32Array([id, 0, 0, 0]));
    return e.group;
  }

  // ------------------------------------------------------------------ lamps and small things

  private lamp(o: PointLight | SpotLight) {
    if (o.intensity <= 0) return;
    const w = o.matrixWorld.elements;
    const { color, intensity } = o;
    const lamp: LampInfo = {
      place: [w[12] - this.origin[0], w[13], w[14] - this.origin[1]],
      reach: o.distance || Math.sqrt(intensity / 0.004),
      color: [color.r * intensity, color.g * intensity, color.b * intensity],
      aim: [0, -1, 0],
      inner: -1,
      outer: -2,
    };
    if ((o as SpotLight).isSpotLight) {
      const spot = o as SpotLight;
      spot.target.updateWorldMatrix(true, false);
      const t = spot.target.matrixWorld.elements;
      const d = [t[12] - w[12], t[13] - w[13], t[14] - w[14]];
      const l = Math.hypot(d[0], d[1], d[2]) || 1;
      lamp.aim = [d[0] / l, d[1] / l, d[2] / l];
      lamp.outer = Math.cos(spot.angle);
      lamp.inner = Math.cos(spot.angle * (1 - spot.penumbra));
    }
    this.lamps.push(lamp);
  }

  /** x, y, z in world axes; the width is half of the size. */
  private dot(
    x: number,
    y: number,
    z: number,
    width: number,
    kind: number,
    color: { r: number; g: number; b: number },
    strength: number,
    to: [number, number, number] = [0, 0, 0],
  ) {
    if (this.dotCount >= MOST_DOTS || strength <= 0.002) return;
    const at = this.dotCount++ * DOT;
    const [ox, oz] = this.origin;
    this.dots.set([x - ox, y, z - oz, width, to[0] - ox, to[1], to[2] - oz, kind], at);
    this.dots.set([color.r, color.g, color.b, strength], at + 8);
  }

  private particles(o: Particles) {
    const s = o.state;
    for (let i = 0, k = 0; i < s.length; i += 8, k++) {
      const age = s[i + 3];
      const life = s[i + 7];
      if (age >= life) continue;
      const t = age / life;
      const fade = Math.min(1, t * 8) * (1 - t) ** 1.4;
      const size = o.sizes[k] * (1 + (o.growth - 1) * t);
      this.dot(s[i], s[i + 1], s[i + 2], size / 2, DOT_KIND[o.kind], o.color, o.strength * fade);
    }
  }

  private points(o: Points) {
    const m = o.material as PointsMaterial;
    const { position, color } = o.geometry.attributes;
    const w = o.matrixWorld.elements;
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i);
      const y = position.getY(i);
      const z = position.getZ(i);
      this.dot(
        w[0] * x + w[4] * y + w[8] * z + w[12],
        w[1] * x + w[5] * y + w[9] * z + w[13],
        w[2] * x + w[6] * y + w[10] * z + w[14],
        m.size / 2,
        DOT_KIND.glow,
        color ? { r: color.getX(i), g: color.getY(i), b: color.getZ(i) } : m.color,
        m.opacity,
      );
    }
  }

  private line(o: Line) {
    const m = o.material as unknown as { color: { r: number; g: number; b: number }; opacity: number };
    const { position } = o.geometry.attributes;
    const w = o.matrixWorld.elements;
    const at = (i: number): [number, number, number] => {
      const x = position.getX(i);
      const y = position.getY(i);
      const z = position.getZ(i);
      return [
        w[0] * x + w[4] * y + w[8] * z + w[12],
        w[1] * x + w[5] * y + w[9] * z + w[13],
        w[2] * x + w[6] * y + w[10] * z + w[14],
      ];
    };
    const step = (o as { isLineSegments?: boolean }).isLineSegments ? 2 : 1;
    const half = (o.userData.width ?? 0.008) / 2;
    for (let i = 0; i + 1 < position.count; i += step) {
      const a = at(i);
      this.dot(a[0], a[1], a[2], half, DOT_KIND.line, m.color, m.opacity, at(i + 1));
    }
  }

  private sprite(o: Sprite) {
    const w = o.matrixWorld.elements;
    const size = Math.hypot(w[0], w[1], w[2]);
    this.dot(w[12], w[13], w[14], size / 2, DOT_KIND.glow, o.material.color, o.material.opacity);
  }

  private trail(o: FoamTrail) {
    if (o.count < 4) return;
    let buffer = this.trailBuffers.get(o);
    if (!buffer) {
      buffer = this.r.device.createBuffer({ size: (o.max + 1) * 2 * 24, usage: VERTEX, label: 'foam trail' });
      this.trailBuffers.set(o, buffer);
    }
    const n = Math.min(o.count, o.max * 2);
    const corners = o.corners.slice(0, n * 6);
    for (let i = 0; i < n; i++) {
      corners[i * 6] -= this.origin[0];
      corners[i * 6 + 2] -= this.origin[1];
    }
    this.r.queue.writeBuffer(buffer, 0, corners as BufferSource);
    this.trails.push({ buffer, corners: n });
  }
}
