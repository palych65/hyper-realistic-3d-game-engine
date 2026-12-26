/**
 * The engine: give it a canvas, then a three.js scene and camera for every picture.
 *
 *   const engine = await Engine.create({ canvas });
 *   engine.focus = car;                    // what matters most: it gets the finest shadows and reflections
 *   engine.daylight.hour = 19.5;
 *   engine.weather.set('fair');
 *   engine.render(scene, camera, dt);      // once per picture
 *
 * docs/HOW-IT-WORKS.md explains the order of the passes.
 */
import { Box3, Matrix4, type Object3D, type PerspectiveCamera, type Scene, Vector3 } from 'three';
import { axesFor, Daylight, hazeOf, SUN_POWER } from './daylight';
import { DOME_SLOTS, FrameData, LAMPS, SKY_DIRECTIONS, SLOT, WAVES } from './frame';
import { initGpu, Timer, type Gpu } from './gpu/device';
import {
  clamp,
  DEG,
  dot,
  halton,
  mat4,
  mix,
  norm,
  smooth,
  transformPoint,
  type Mat4,
  type Vec3,
} from './gpu/math';
import { DEPTH, HDR, Resources, SIZES } from './gpu/resources';
import { LOOKS, type LookName } from './looks';
import { Atmosphere } from './passes/atmosphere';
import { Ocean, PATCHES } from './passes/ocean';
import { Resolve } from './passes/resolve';
import { World } from './passes/world';
import { FilmPost } from './post/film';
import { mixLooks, type FilmLook } from './post/looks';
import { SceneReader, type Draw } from './scene/reader';
import DETAIL from './shaders/detail.wgsl?raw';
import { Water } from './water';
import { Weather } from './weather';

export interface EngineOptions {
  canvas: HTMLCanvasElement;
  /** Folder that holds grade/film.pack. */
  assets?: string;
  /** How many times finer the sky is painted, 1 to 4. More than 1 is for films and photos: too slow to play. */
  skyDetail?: number;
}

export interface Quality {
  /** Size of the inner picture as a share of the canvas, 0.4..1. 'auto' keeps the game fluent on slower computers. */
  scale: number | 'auto';
  /** Most pixels per CSS pixel. */
  pixelRatio: number;
  /** 0 = none, 1 = like a film camera */
  motionBlur: number;
  /** Side pictures of the focus drawn anew per picture for the light of the sky, 1..6 */
  skyShadows: number;
  /** Mirror picture of the scene in water and wet floors. */
  mirror: boolean;
  /** Pictures per second that 'auto' aims for. */
  target: number;
}

export interface Stats {
  draws: number;
  /** Triangles in the view, without those of the shadows and the mirrors. */
  triangles: number;
  /** Inner and outer size of the picture in pixels. */
  size: [number, number, number, number];
  /** Milliseconds per pass on the graphics card, if the browser tells. '(gpu)' = all of them. */
  gpu: Record<string, number>;
  /** Milliseconds that the processor spent on the last picture. */
  cpu: number;
  /** Exposure in stops. */
  exposure: number;
}

/** Metres round the focus that the map of the foam trails covers. */
const TRAIL_REACH = 120;
/** Half sizes in metres of the two wide shadow maps, and how many pictures pass until they are drawn again. */
const WIDE_SHADOWS = [
  { half: 55, depth: 340, every: 3 },
  { half: 420, depth: 2600, every: 11 },
];

interface FocusFrame {
  matrix: Mat4;
  inverse: Mat4;
  /** Middle and half size of the box round the focus, in its own axes. */
  middle: Vec3;
  half: Vec3;
  radius: number;
  real: boolean;
}

export class Engine {
  readonly daylight = new Daylight();
  readonly weather = new Weather();
  readonly water = new Water();
  readonly quality: Quality = {
    scale: 'auto',
    pixelRatio: 2,
    motionBlur: 1,
    skyShadows: 2,
    mirror: true,
    target: 45,
  };
  readonly stats: Stats = { draws: 0, triangles: 0, size: [0, 0, 0, 0], gpu: {}, cpu: 0, exposure: 0 };
  /**
   * The object that matters most, for example the vehicle of the player or the room one stands in. It gets the
   * finest shadows, soft light from the sky and mirrors itself.
   */
  focus: Object3D | null = null;
  /**
   * Where the reflections near the focus are taken from, in its axes: the place of the driver in a cockpit, the
   * middle of a room. Without it: just above the focus.
   */
  probePlace: Vector3 | null = null;
  /** Lens and film: a name, numbers of your own, or a mix: { from: 'outside', to: 'inside', share: 0.4 }. */
  look: LookName | FilmLook | { from: LookName; to: LookName; share: number } = 'outside';
  /** Stops brighter (+) or darker (-). */
  exposure = 0;
  /** Wetness of all surfaces, 0..1. 'auto' = as the rain makes them; they dry slowly. */
  wetness: number | 'auto' = 'auto';
  /** Colour of the land below the horizon, seen in reflections when there is no water. */
  readonly groundColor: Vec3 = [0.09, 0.085, 0.07];
  /** Height of the flat floor that mirrors the scene. null = the water. */
  mirrorHeight: number | null = null;
  /** Brightness of screens and glowing things. 'auto' = a little more at night. */
  glow: number | 'auto' = 'auto';
  /** For looking at one part of the light: 0 = the picture as it is. */
  testView = 0;

  private timer: Timer;
  private r: Resources;
  private reader: SceneReader;
  private world: World;
  private ocean: Ocean;
  private atmosphere: Atmosphere;
  private resolve: Resolve;
  private context: GPUCanvasContext;
  private numbers = new FrameData();

  private targets: Record<string, GPUTexture> = {};
  private inner: [number, number] = [0, 0];
  private outer: [number, number] = [0, 0];

  private frame = 0;
  private time = 0;
  private lastCall = 0;
  private cutNow = true;
  private origin: [number, number] = [0, 0];
  /** View of the last picture in world places: exact, however far away from the start. */
  private pastView: Mat4 = mat4.create();
  private pastEye: Vec3 = [0, 0, 0];
  private pastForward: Vec3 = [0, 0, -1];
  private pastFocus: Vec3 | null = null;
  private focusSpeed = 0;
  private box: { of: Object3D; min: Vector3; max: Vector3 } | null = null;
  private wideViews: Mat4[] = WIDE_SHADOWS.map(() => mat4.create());
  private wideMiddles: Vec3[] = WIDE_SHADOWS.map((): Vec3 => [1e9, 0, 0]);
  private wideLight: Vec3 = [0, 0, 0];
  private domeAt = 0;
  private domeLeft = SKY_DIRECTIONS;
  private dryKey = '';
  private wet = 0;
  private autoScale = 0.72;
  private paceWait = 0;
  private settle = 6;
  private frameTime = 1 / 60;

  /** Makes an engine. Throws `Unsupported` where the browser or the graphics card cannot do it. */
  static async create(o: EngineOptions): Promise<Engine> {
    const gpu = await initGpu((reason) => console.error(`Engine: the graphics card was lost. ${reason}`));
    const base = o.assets ?? './assets';
    const film = await FilmPost.create(gpu.device, base, gpu.canvasFormat);
    return new Engine(gpu, o.canvas, film, clamp(Math.round(o.skyDetail ?? 1), 1, 4));
  }

  private constructor(
    readonly gpu: Gpu,
    readonly canvas: HTMLCanvasElement,
    private film: FilmPost,
    skyDetail: number,
  ) {
    const context = canvas.getContext('webgpu');
    if (!context) throw new Error('The canvas is already used by something else.');
    this.context = context;
    context.configure({ device: gpu.device, format: gpu.canvasFormat, alphaMode: 'opaque' });
    this.timer = new Timer(gpu, 80);
    this.r = new Resources(gpu, skyDetail);
    this.reader = new SceneReader(this.r);
    this.world = new World(this.r, this.reader, this.timer);
    this.ocean = new Ocean(this.r, this.timer);
    this.atmosphere = new Atmosphere(this.r, this.timer);
    this.resolve = new Resolve(this.r, this.timer);
    this.paintDetail();
  }

  /** Fine structure of all materials, tables of the air and noise of the clouds. */
  private paintDetail() {
    const { device: d } = this.gpu;
    const e = d.createCommandEncoder();
    const module = this.r.module('detail', DETAIL);
    const pipe = d.createRenderPipeline({
      label: 'detail',
      layout: 'auto',
      vertex: { module, entryPoint: 'vs' },
      fragment: { module, entryPoint: 'fs', targets: [{ format: 'rgba8unorm' }] },
    });
    for (let layer = 0; layer < SIZES.detailLayers; layer++) {
      const buffer = d.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      d.queue.writeBuffer(buffer, 0, new Float32Array([layer, SIZES.detail, 0, 0]));
      const view = this.r.textures.detail.createView({
        dimension: '2d',
        baseArrayLayer: layer,
        arrayLayerCount: 1,
        mipLevelCount: 1,
      });
      const pass = e.beginRenderPass({ colorAttachments: [{ view, loadOp: 'clear', storeOp: 'store' }] });
      pass.setPipeline(pipe);
      const entries = [{ binding: 0, resource: { buffer } }];
      pass.setBindGroup(0, d.createBindGroup({ layout: pipe.getBindGroupLayout(0), entries }));
      pass.draw(3);
      pass.end();
    }
    this.r.mipmaps(e, this.r.textures.detail);
    this.atmosphere.prepare(e);
    d.queue.submit([e.finish()]);
  }

  /** Tells the engine that the next picture has nothing to do with the last one: another place or camera. */
  cut() {
    this.cutNow = true;
  }

  /** Measures the focus again after parts were added to it. */
  measureFocus() {
    this.box = null;
    this.dryKey = '';
    this.domeLeft = SKY_DIRECTIONS;
  }

  // ------------------------------------------------------------------ sizes

  private resize() {
    const ratio = Math.min(window.devicePixelRatio || 1, this.quality.pixelRatio);
    const W = Math.max(16, Math.round((this.canvas.clientWidth || this.canvas.width) * ratio));
    const H = Math.max(16, Math.round((this.canvas.clientHeight || this.canvas.height) * ratio));
    const scale = this.quality.scale === 'auto' ? this.autoScale : this.quality.scale;
    const w = Math.max(16, Math.round(W * scale));
    const h = Math.max(16, Math.round(H * scale));
    const outer = W !== this.outer[0] || H !== this.outer[1];
    if (!outer && w === this.inner[0] && h === this.inner[1]) return;
    this.outer = [W, H];
    this.inner = [w, h];
    const make = (name: string, width: number, height: number, format: GPUTextureFormat, mipLevelCount = 1) => {
      this.targets[name]?.destroy();
      this.targets[name] = this.gpu.device.createTexture({
        size: [Math.max(1, width), Math.max(1, height)],
        format,
        mipLevelCount,
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
        label: name,
      });
    };
    make('color', w, h, HDR);
    make('motion', w, h, 'rg16float');
    make('depthEven', w, h, DEPTH);
    make('depthOdd', w, h, DEPTH);
    make('mirror', w >> 1, h >> 1, HDR, 4);
    make('mirrorDepth', w >> 1, h >> 1, DEPTH);
    this.resolve.forget();
    if (outer) {
      this.canvas.width = W;
      this.canvas.height = H;
      this.resolve.resize(W, H);
      this.film.resize(W, H, W, H);
      this.cutNow = true;
    }
    this.makeViews();
    this.settle = 6;
  }

  private makeViews() {
    this.r.makeViews(this.targets.depthEven, this.targets.depthOdd, this.targets.mirror);
  }

  /** Makes the inner picture smaller when the graphics card is too slow, and larger when it has time left. */
  private pace(dt: number) {
    if (this.quality.scale !== 'auto' || document.hidden) return;
    if (this.settle > 0) {
      this.settle--;
      return;
    }
    this.frameTime += (Math.min(dt, 0.2) * 1000 - this.frameTime) * 0.08;
    this.paceWait += dt;
    if (this.paceWait < 1.5) return;
    const budget = 1000 / this.quality.target;
    const gpu = this.timer.ms['(gpu)'];
    // without a clock on the graphics card only the time between two pictures is known
    const slow = gpu ? gpu > budget * 1.15 : this.frameTime > budget * 1.25;
    const idle = gpu ? gpu < budget * 0.75 : this.frameTime < budget * 0.8;
    const old = this.autoScale;
    if (slow) this.autoScale = Math.max(0.45, old * 0.9);
    else if (idle) this.autoScale = Math.min(1, old * 1.07);
    if (this.autoScale !== old) this.paceWait = 0;
  }

  // ------------------------------------------------------------------ one picture

  /** Draws a picture. dt: seconds since the last one; without it the engine looks at the clock. */
  render(scene: Scene | Object3D, camera: PerspectiveCamera, dt?: number) {
    const start = performance.now();
    const measured = this.lastCall ? (start - this.lastCall) / 1000 : 1 / 60;
    this.lastCall = start;
    const step = clamp(dt ?? measured, 0, 0.1);
    this.time += step;
    this.pace(measured);
    this.resize();
    this.timer.begin();

    scene.updateMatrixWorld();
    camera.updateMatrixWorld();
    this.daylight.update(step);
    const world = camera.matrixWorld.elements;
    this.moveOrigin(world[12], world[14]);
    this.weather.update(this.r, world[12], world[14], step);
    const windTo = this.weather.windDirection();
    if (this.water.update(this.r, this.weather.wind, windTo, step)) this.makeViews();

    const view = this.cameraFrame(camera, step);
    const focus = this.focusFrame(view.eye, view.forward, step);
    this.reader.mirrorHeight = this.mirrorHeight ?? 0;
    this.reader.read(scene, camera, view.planes, this.origin, this.focus);
    this.world.begin();

    const cover = this.weather.cover;
    const haze = hazeOf(this.weather.visibility);
    const light = this.daylight.light(haze, cover);
    const high = light.isSun ? this.weather.sunThroughHighClouds() : 1;
    light.power = light.power.map((v) => v * high) as Vec3;
    const here = this.weather.at(world[12], world[14]);
    this.dampen(here.rain, step);
    const mirrorAt = this.mirrorHeight ?? (this.water.on ? 0 : null);
    const mirrorOn = this.quality.mirror && mirrorAt !== null && view.eye[1] > mirrorAt;
    this.fillNumbers({ view, focus, light, haze, here, windTo, mirrorAt: mirrorOn ? mirrorAt : null, step });

    const e = this.gpu.device.createCommandEncoder();
    const shadows = this.placeShadows(view, focus, light.direction);
    this.placeSides(view, focus, mirrorAt ?? 0);
    const dome = this.placeDome(focus);
    this.placeDry(focus);
    this.r.queue.writeBuffer(this.r.frameBuffer, 0, this.numbers.numbers);

    const skin = e.beginComputePass({ label: 'skinning', timestampWrites: this.timer.pass('skinning') });
    this.reader.skinning.run(skin);
    skin.end();
    if (this.water.on) {
      this.ocean.update(e, this.water, this.weather.wind, windTo, this.time % 3600, step);
      this.world.trails(e);
    }
    const water = this.water.color;
    this.atmosphere.update(e, {
      sun: this.daylight.sun(),
      light,
      haze,
      night: this.daylight.night(),
      moonlight: light.moonlight,
      weather: this.weather,
      below: this.water.on
        ? { color: [water.r, water.g, water.b], water: true }
        : { color: this.groundColor.map((v) => v / Math.PI) as Vec3, water: false },
      focus: focus.matrix,
      dt: step,
      frame: this.frame,
    });

    this.drawDepths(e, focus, shadows, dome);
    this.drawSides(e, focus, mirrorOn);
    const odd = (this.frame & 1) === 1;
    const { color, motion } = this.targets;
    const depth = odd ? this.targets.depthOdd : this.targets.depthEven;
    const views = odd ? this.r.views.odd : this.r.views.even;
    this.world.draw(e, { color, motion, depth }, views, this.water.on ? this.ocean : null, here.rain);

    let picture = this.resolve.accumulate(e, views, { color, motion, depth }, odd, this.cutNow, 1.6);
    if (this.quality.motionBlur > 0 && !this.cutNow && step > 0) {
      // the shutter stays open for a fiftieth of a second, or for the whole picture
      const open = clamp(1 / 50 / Math.max(step, 1 / 240)) * this.quality.motionBlur;
      picture = this.resolve.motionBlur(e, views, picture, open);
    }
    this.develop(e, picture, step);
    const after = this.timer.end(e);
    this.r.queue.submit([e.finish()]);
    after();

    this.reader.finish();
    mat4.copy(this.pastView, view.stillWorld);
    this.frame++;
    this.cutNow = false;
    const s = this.stats;
    s.draws = this.reader.draws.length;
    s.triangles = Math.round(this.reader.triangles);
    s.size = [...this.inner, ...this.outer];
    s.gpu = this.timer.ms;
    s.exposure = this.film.ev;
    s.cpu = performance.now() - start;
  }

  /**
   * Numbers on the graphics card have only seven digits. So places are counted from a point near the camera,
   * which moves in large steps.
   */
  private moveOrigin(x: number, z: number) {
    if (Math.hypot(x - this.origin[0], z - this.origin[1]) < 1500) return;
    this.origin = [Math.round(x / 1024) * 1024, Math.round(z / 1024) * 1024];
    // the depth of the last picture and the wide shadows still fit: their matrices are kept in world places
  }

  private cameraFrame(camera: PerspectiveCamera, step: number) {
    const world = camera.matrixWorld.elements;
    const forward: Vec3 = norm([-world[8], -world[9], -world[10]]);
    const worldEye: Vec3 = [world[12], world[13], world[14]];
    const eye: Vec3 = [worldEye[0] - this.origin[0], worldEye[1], worldEye[2] - this.origin[1]];
    const [w, h] = this.inner;
    const tanY = Math.tan((camera.fov * DEG) / 2) / camera.zoom;
    const tanX = (tanY * this.outer[0]) / this.outer[1];
    const near = Math.max(camera.near, 0.01);

    const moved = Math.hypot(...worldEye.map((v, i) => v - this.pastEye[i]));
    if (moved > Math.max(4, step * 160) || dot(forward, this.pastForward) < 0.5) this.cutNow = true;
    this.pastEye = worldEye;
    this.pastForward = forward;

    const lens = mat4.perspective(mat4.create(), tanX, tanY, near);
    const toWorld = mat4.copy(mat4.create(), world);
    const stillWorld = mat4.mul(mat4.create(), lens, mat4.invRigid(mat4.create(), toWorld));
    toWorld[12] = eye[0];
    toWorld[14] = eye[2];
    const back = mat4.invRigid(mat4.create(), toWorld);
    const still = mat4.mul(mat4.create(), lens, back);
    // a sub-pixel shift, another one for every picture: over time it smooths all edges
    const i = (this.frame % 16) + 1;
    const jitter = [(halton(i, 2) - 0.5) / w, (halton(i, 3) - 0.5) / h];
    const shifted = mat4.perspective(mat4.create(), tanX, tanY, near, jitter[0] * 2, -jitter[1] * 2);
    if (this.cutNow) mat4.copy(this.pastView, stillWorld);
    const toOrigin = mat4.translation(mat4.create(), this.origin[0], 0, this.origin[1]);
    const sides: [number, number][] = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ];
    const planes = sides.map(([a, b]) => {
      const p = [0, 1, 2, 3].map((j) => still[j * 4 + 3] + a * still[j * 4] + b * still[j * 4 + 1]);
      const l = Math.hypot(p[0], p[1], p[2]);
      return p.map((v) => v / l);
    });
    return {
      eye,
      forward,
      near,
      tanX,
      tanY,
      jitter,
      still,
      stillWorld,
      viewProj: mat4.mul(mat4.create(), shifted, back),
      past: mat4.mul(mat4.create(), this.pastView, toOrigin),
      planes,
    };
  }

  /** Box round the focus in its own axes. Things with userData.outsideFocus do not count. */
  private measure(o: Object3D) {
    if (this.box?.of === o) return this.box;
    const box = new Box3();
    const back = new Matrix4().copy(o.matrixWorld).invert();
    const m = new Matrix4();
    const part = new Box3();
    const visit = (x: Object3D) => {
      if (x.userData.outsideFocus) return;
      const { geometry } = x as { geometry?: { boundingBox: Box3 | null; computeBoundingBox(): void } };
      if (geometry && !('isParticles' in x) && !('isFoamTrail' in x)) {
        if (!geometry.boundingBox) geometry.computeBoundingBox();
        if (geometry.boundingBox) {
          part.copy(geometry.boundingBox).applyMatrix4(m.multiplyMatrices(back, x.matrixWorld));
          box.union(part);
        }
      }
      x.children.forEach(visit);
    };
    visit(o);
    if (box.isEmpty()) box.set(new Vector3(-1, -1, -1), new Vector3(1, 1, 1));
    this.box = { of: o, min: box.min, max: box.max };
    this.dryKey = '';
    this.domeLeft = SKY_DIRECTIONS;
    return this.box;
  }

  private focusFrame(eye: Vec3, forward: Vec3, step: number): FocusFrame {
    const o = this.focus;
    if (!o) {
      // nothing is in focus: fine sun shadows follow the camera, the light of the sky is that of open land
      const matrix = mat4.create();
      const at = eye.map((v, i) => v + forward[i] * 7);
      mat4.translation(matrix, Math.round(at[0]), Math.round(Math.max(at[1], 0)), Math.round(at[2]));
      this.pastFocus = null;
      return {
        matrix,
        inverse: mat4.invRigid(mat4.create(), matrix),
        middle: [0, 0, 0],
        half: [10, 4, 10],
        radius: 11,
        real: false,
      };
    }
    const box = this.measure(o);
    const matrix = mat4.copy(mat4.create(), o.matrixWorld.elements);
    const place: Vec3 = [matrix[12], matrix[13], matrix[14]];
    if (this.pastFocus && step > 0) {
      const way = Math.hypot(place[0] - this.pastFocus[0], place[2] - this.pastFocus[2]);
      this.focusSpeed = way > 20 ? 0 : mix(this.focusSpeed, way / step, 0.3);
    }
    this.pastFocus = place;
    matrix[12] -= this.origin[0];
    matrix[14] -= this.origin[1];
    const middle: Vec3 = [
      (box.min.x + box.max.x) / 2,
      (box.min.y + box.max.y) / 2,
      (box.min.z + box.max.z) / 2,
    ];
    const half: Vec3 = [(box.max.x - box.min.x) / 2, (box.max.y - box.min.y) / 2, (box.max.z - box.min.z) / 2];
    return {
      matrix,
      inverse: mat4.invert(mat4.create(), matrix),
      middle,
      half,
      radius: Math.max(0.3, Math.hypot(...half)),
      real: true,
    };
  }

  /** Rain makes everything wet within seconds, it dries within minutes. */
  private dampen(rain: number, step: number) {
    if (this.wetness !== 'auto') {
      this.wet = this.wetness;
      return;
    }
    const goal = clamp(rain * 1.3);
    this.wet += (goal - this.wet) * (1 - Math.exp(-step * (goal > this.wet ? 0.3 : 0.015)));
  }

  private fillNumbers(o: {
    view: ReturnType<Engine['cameraFrame']>;
    focus: FocusFrame;
    light: ReturnType<Daylight['light']>;
    haze: number;
    here: { rain: number; gusts: number };
    windTo: [number, number];
    mirrorAt: number | null;
    step: number;
  }) {
    const { view, focus, light, here } = o;
    const n = this.numbers;
    const [ox, oz] = this.origin;
    const [w, h] = this.inner;
    const { weather, water } = this;
    const night = this.daylight.night();
    n.clear();
    n.matrix('viewProj', view.viewProj);
    n.matrix('viewProjStill', view.still);
    n.matrix('viewProjPast', view.past);
    n.matrix('viewProjInverse', mat4.invert(mat4.create(), view.viewProj));
    n.matrix('focus', focus.matrix);
    n.matrix('focusInverse', focus.inverse);
    n.set('camera', ...view.eye, view.near);
    n.set('forward', ...view.forward, view.tanY);
    n.set('size', w, h, 1 / w, 1 / h);
    n.set('jitter', view.jitter[0], view.jitter[1], 0, 0);
    n.set('sun', ...light.direction, light.isSun ? 1 : 0);
    n.set('sunLight', ...light.power, 0);
    n.set('moon', ...norm(this.daylight.moonDirection), night);
    n.set('time', this.time % 3600, o.step, this.cutNow ? 0 : (this.frame % 65536) + 1, light.moonlight);
    n.set('sea', water.ripples, water.now.height, weather.wind, water.foam);
    const at: Vec3 = focus.real ? [focus.matrix[12], 0, focus.matrix[14]] : [view.eye[0], 0, view.eye[2]];
    n.set('focusState', at[0], at[2], this.wet, focus.real ? this.focusSpeed : 0);
    n.set('wind', ...o.windTo, weather.gusts, here.gusts > 0.7 ? here.gusts : 0);
    // share of the light that gets lost per metre; the eye still sees 5 % at the visibility
    n.set('air', (3 / (weather.visibility * 1000)) * 1.05, 0, weather.cover, here.rain);
    n.set('waterColor', water.color.r, water.color.g, water.color.b, water.murky);
    n.set('weatherCenter', view.eye[0], view.eye[2], 0, 0);
    PATCHES.forEach((size, i) => n.setAt('patches', i * 4, [part(ox / size), part(oz / size), 1 / size, size]));
    n.set('fan', ...this.fan(view));
    const half = focus.radius * 1.25;
    n.set('dome', focus.real ? half : 0.001, half * 2.9, SKY_DIRECTIONS, 0);
    n.set('domeCenter', ...focus.middle, 0);
    for (let i = 0; i < WAVES; i++) {
      const wave = water.waves[i];
      n.setAt('waves', i * 4, [wave.x, wave.z, wave.k, wave.height]);
      n.setAt('phases', i, [water.phase(i, ox, oz)]);
    }
    n.set('bed', ...water.bedFrame(ox, oz));
    const texel = TRAIL_REACH / SIZES.wake;
    n.set('wake', Math.round(at[0] / texel) * texel, Math.round(at[2] / texel) * texel, 1 / TRAIL_REACH, 0);
    const probe = this.probe(focus);
    n.set('probe', ...probe, focus.real && this.frame > 8 ? 1 : 0);
    n.set('probeBox', ...(focus.half.map((v) => Math.max(v, 0.4) * 1.05) as Vec3), 0);
    n.set('shadow', focus.radius * 2.2, focus.radius * 14, clamp(focus.radius / 7, 0.04, 4), 0);
    n.set('pattern', wrapped(ox), wrapped(oz), 0, 0);
    n.set('mirror', o.mirrorAt ?? 0, o.mirrorAt === null ? 0 : 1, this.water.on ? 0 : 1, 0);
    n.set('mode', 0, 0, this.glow === 'auto' ? mix(0.9, 1.35, night) : this.glow, this.testView);
    // the brightest lamps, judged from the focus
    const strength = (l: { place: Vec3; color: Vec3 }) => {
      const far = Math.hypot(l.place[0] - at[0], l.place[1] - at[1], l.place[2] - at[2]);
      return (l.color[0] + l.color[1] + l.color[2]) / (30 + far * far);
    };
    this.reader.lamps
      .sort((a, b) => strength(b) - strength(a))
      .slice(0, LAMPS)
      .forEach((l, i) =>
        n.setAt('lamps', i * 12, [...l.place, l.reach, ...l.color, l.inner, ...l.aim, l.outer]),
      );
  }

  private probe(focus: FocusFrame): Vec3 {
    const p = this.probePlace;
    if (p) return [p.x, p.y, p.z];
    // the middle may lie inside of something solid, a place just above it never does
    return [focus.middle[0], focus.middle[1] + focus.half[1] * 1.1 + 0.05, focus.middle[2]];
  }

  /** The grid of the sea: a fan before the camera, or all round when it looks up or down steeply. */
  private fan(view: {
    eye: Vec3;
    forward: Vec3;
    tanX: number;
    tanY: number;
  }): [number, number, number, number] {
    const { eye, forward: f, tanX, tanY } = view;
    const steep = Math.abs(f[1]) > 0.55 || eye[1] < 0;
    const flat = Math.max(0.3, Math.sqrt(1 - f[1] * f[1]) - Math.abs(f[1]) * tanY);
    const wide = steep ? Math.PI : Math.min(Math.PI, Math.atan(tanX / flat) + 0.22);
    const first = clamp(Math.abs(eye[1]) * 0.22, 0.25, 6);
    return [Math.atan2(f[0], -f[2]), wide, first, Math.log(16000 / first + 1)];
  }

  // ------------------------------------------------------------------ side pictures: where they look from

  /** The scene as the sun sees it. Depth: 1 next to the sun. */
  private sunView(middle: Vec3, light: Vec3, half: number, deep: number): Mat4 {
    const l: Vec3 = light[1] < 0.04 ? norm([light[0], 0.04, light[2]]) : light;
    const { right, up } = axesFor(l);
    const m = mat4.create();
    for (let i = 0; i < 3; i++) {
      m[i * 4] = right[i] / half;
      m[i * 4 + 1] = up[i] / half;
      m[i * 4 + 2] = l[i] / deep;
    }
    m[12] = -dot(middle, right) / half;
    m[13] = -dot(middle, up) / half;
    m[14] = 0.35 - dot(middle, l) / deep;
    return m;
  }

  /** Sets the matrices of the three shadow maps and says which ones have to be drawn now. */
  private placeShadows(view: { eye: Vec3; forward: Vec3 }, focus: FocusFrame, light: Vec3): boolean[] {
    const n = this.numbers;
    const middle = transformPoint(focus.matrix, focus.middle);
    const near = this.sunView(middle, light, focus.radius * 1.1, focus.radius * 14);
    n.matrix('sunView', near, 0);
    n.slot(SLOT.sun, { viewProj: near });
    const turned = dot(this.wideLight, light) < 0.99995;
    const toOrigin = mat4.translation(mat4.create(), this.origin[0], 0, this.origin[1]);
    const draw = WIDE_SHADOWS.map((s, i) => {
      const at: Vec3 = [
        view.eye[0] + view.forward[0] * s.half * 0.5 + this.origin[0],
        clamp(view.eye[1], 0, 60),
        view.eye[2] + view.forward[2] * s.half * 0.5 + this.origin[1],
      ];
      const away = Math.hypot(...at.map((v, k) => v - this.wideMiddles[i][k]));
      const due = (this.frame + i) % s.every === 0;
      const now =
        this.cutNow || this.frame < 3 || away > s.half * 0.35 || (due && (i === 0 || turned || away > 8));
      if (now) {
        this.wideMiddles[i] = at;
        this.wideViews[i] = this.sunView(at, light, s.half, s.depth);
      }
      const m = mat4.mul(mat4.create(), this.wideViews[i], toOrigin);
      n.matrix('sunView', m, i + 1);
      n.slot(SLOT.sun + i + 1, { viewProj: m });
      return now;
    });
    if (draw[1]) this.wideLight = light;
    return [true, ...draw];
  }

  private placeSides(view: { eye: Vec3; still: Mat4 }, focus: FocusFrame, height: number) {
    const flip = mat4.create();
    flip[5] = -1;
    flip[13] = 2 * height;
    const [w, h] = this.inner;
    this.numbers.slot(SLOT.mirror, {
      viewProj: mat4.mul(mat4.create(), view.still, flip),
      camera: [view.eye[0], 2 * height - view.eye[1], view.eye[2]],
      size: [w >> 1, h >> 1],
      mode: [2, 1],
    });
    const place = this.probe(focus);
    const face = cubeFace(this.frame % 6, place, 0.05);
    this.numbers.slot(SLOT.probe, {
      viewProj: mat4.mul(mat4.create(), face, focus.inverse),
      camera: transformPoint(focus.matrix, place),
      mode: [1, 1],
    });
  }

  /** The next few of the 48 directions that the light of the sky comes from. Returns their numbers. */
  private placeDome(focus: FocusFrame): number[] {
    if (!focus.real) return [];
    const count = this.domeLeft > 0 ? DOME_SLOTS : clamp(Math.round(this.quality.skyShadows), 1, DOME_SLOTS);
    // 29 has no factor in common with 48: directions that follow each other are far apart
    const list = Array.from(
      { length: count },
      (_, i) => (((this.domeAt + i) % SKY_DIRECTIONS) * 29) % SKY_DIRECTIONS,
    );
    this.domeAt = (this.domeAt + count) % SKY_DIRECTIONS;
    this.domeLeft = Math.max(0, this.domeLeft - count);
    const half = focus.radius * 1.25;
    const deep = half * 2.9;
    list.forEach((direction, slot) => {
      const { right, up, forward } = this.atmosphere.directions[direction];
      const m = mat4.create();
      for (let j = 0; j < 3; j++) {
        m[j * 4] = right[j] / half;
        m[j * 4 + 1] = up[j] / half;
        m[j * 4 + 2] = forward[j] / deep;
      }
      m[12] = -dot(focus.middle, right) / half;
      m[13] = -dot(focus.middle, up) / half;
      m[14] = 0.5 - dot(focus.middle, forward) / deep;
      this.numbers.slot(SLOT.dome + slot, { viewProj: mat4.mul(mat4.create(), m, focus.inverse) });
    });
    return list;
  }

  /** Looks at the focus from below: the water must not stand inside of it. */
  private placeDry(focus: FocusFrame) {
    const dry = this.dryBox(focus);
    this.numbers.set('dry', ...dry);
    const [halfLength, halfWidth, lowest, height] = dry;
    if (!halfLength) return;
    const m = mat4.create();
    m[0] = 1 / halfWidth;
    m[5] = 0;
    m[10] = 0;
    m[9] = -1 / halfLength;
    m[6] = -1 / height;
    m[14] = (lowest + height) / height;
    this.numbers.slot(SLOT.dry, { viewProj: mat4.mul(mat4.create(), m, focus.inverse) });
    // the side pictures and the main one need the size of the map too
    this.numbers.set('dry', ...dry);
  }

  private dryBox(focus: FocusFrame): [number, number, number, number] {
    if (!focus.real || !this.water.on || !this.reader.draws.some((x) => x.dry && x.own)) return [0, 0, 0, 0];
    const { middle: c, half: h } = focus;
    return [Math.abs(c[2]) + h[2] + 0.2, Math.abs(c[0]) + h[0] + 0.2, c[1] - h[1] - 0.3, 2 * h[1] + 0.6];
  }

  // ------------------------------------------------------------------ side pictures: drawing them

  private drawDepths(e: GPUCommandEncoder, focus: FocusFrame, shadows: boolean[], dome: number[]) {
    const { draws } = this.reader;
    const casts = draws.filter((x) => x.casts);
    const middle = transformPoint(focus.matrix, focus.middle);
    const { textures: t } = this.r;
    const near = (x: Draw, at: Vec3, reach: number) =>
      Math.hypot(x.center[0] - at[0], x.center[1] - at[1], x.center[2] - at[2]) < x.radius + reach;
    const smallest = focus.radius * 0.0015;
    this.world.depth(
      e,
      'sun near',
      t.shadow,
      0,
      SLOT.sun,
      // things farther away can still throw a long shadow over the focus
      casts.filter((x) => x.radius > smallest && near(x, middle, focus.radius * 9)),
    );
    WIDE_SHADOWS.forEach((s, i) => {
      if (!shadows[i + 1]) return;
      const at = this.wideMiddles[i].map((v, k) => v - [this.origin[0], 0, this.origin[1]][k]) as Vec3;
      const list = casts.filter(
        (x) => (i === 0 ? x.radius > 0.05 : x.radius > 1.2 && !x.own) && near(x, at, s.half * 2.2),
      );
      this.world.depth(e, 'sun wide', t.shadow, i + 1, SLOT.sun + i + 1, list);
    });
    const round = casts.filter(
      (x) => !x.ground && x.radius > focus.radius * 0.006 && near(x, middle, focus.radius * 1.6),
    );
    dome.forEach((direction, slot) =>
      this.world.depth(e, 'sky shadows', t.dome, direction, SLOT.dome + slot, round),
    );
    const dry = draws.filter((x) => x.dry && x.own);
    const key = dry.map((x) => x.count).join();
    if (dry.length && key !== this.dryKey) {
      this.dryKey = key;
      this.world.depth(e, 'dry', t.dry, 0, SLOT.dry, dry);
    }
  }

  private drawSides(e: GPUCommandEncoder, focus: FocusFrame, mirrorOn: boolean) {
    const { draws } = this.reader;
    const { textures: t, views } = this.r;
    const solid = draws.filter((x) => !x.clear);
    if (focus.real) {
      const at = transformPoint(focus.matrix, focus.middle);
      const list = solid.filter((x) => {
        const far = Math.hypot(x.center[0] - at[0], x.center[1] - at[1], x.center[2] - at[2]);
        return x.radius > focus.radius * 0.006 && (x.own || far - x.radius < focus.radius * 3);
      });
      const face = this.frame % 6;
      const view = t.probe.createView({
        dimension: '2d',
        baseArrayLayer: face,
        arrayLayerCount: 1,
        mipLevelCount: 1,
      });
      this.world.side(e, 'probe', view, t.probeDepth, SLOT.probe, views.probe, list);
      this.r.mipmaps(e, t.probe, face);
    }
    if (!mirrorOn) return;
    const odd = (this.frame & 1) === 1;
    const { mirror, mirrorDepth } = this.targets;
    const view = mirror.createView({ mipLevelCount: 1 });
    this.world.side(
      e,
      'mirror',
      view,
      mirrorDepth,
      SLOT.mirror,
      odd ? views.mirrorOdd : views.mirrorEven,
      solid.filter((x) => x.radius > 0.02 && x.mirrored),
    );
    this.r.mipmaps(e, mirror);
  }

  // ------------------------------------------------------------------ film

  private lookNow(): FilmLook {
    if (typeof this.look === 'string') return { ...LOOKS[this.look] };
    if ('share' in this.look)
      return mixLooks(LOOKS[this.look.from], LOOKS[this.look.to], clamp(this.look.share));
    return { ...this.look };
  }

  private develop(e: GPUCommandEncoder, picture: GPUTexture, step: number) {
    const look = this.lookNow();
    const night = this.daylight.night();
    const sun = this.daylight.sun();
    const { moonlight } = this.daylight.light(1, 0);
    // a camera is opened wider at night, and a little under a dark sky; dusk still has to look like dusk
    look.ev +=
      this.exposure +
      night * 3.5 * (1 - 0.2 * moonlight) +
      smooth(0.1, -0.1, sun[1]) * (1 - night) * 0.9 +
      smooth(0, -0.06, sun[1]) * smooth(-0.22, -0.08, sun[1]) * 1.8 +
      (1 - night) * 0.85 * this.weather.overhead;
    look.auto = mix(look.auto, 0.2, night);
    look.grain = mix(look.grain * 0.65, look.grain * 1.75, night);
    if (this.cutNow) this.film.cut();
    this.film.render(e, picture.createView(), this.context.getCurrentTexture().createView(), {
      ...look,
      time: this.time,
      frame: this.frame,
      dt: Math.max(step, 1 / 240),
      exposureRange: 2.2,
    });
  }

  /** Milliseconds per pass on the graphics card. */
  get timings(): Readonly<Record<string, number>> {
    return this.timer.ms;
  }

  /** Light of the sun on a plate above the air. Intensities of lamps are measured against it. */
  static readonly sunPower = SUN_POWER;

  dispose() {
    this.film.destroy();
    this.gpu.device.destroy();
  }
}

const part = (x: number) => x - Math.floor(x);
/** Offset of the patterns on the water: repeats after 16 km so that it stays exact. */
const wrapped = (x: number) => ((x % 16384) + 16384) % 16384;

/** One side of a cube map seen from c: axes as the sampler of the graphics card wants them. */
function cubeFace(i: number, c: Vec3, near: number): Mat4 {
  const sides: [Vec3, Vec3, Vec3][] = [
    [
      [0, 0, -1],
      [0, 1, 0],
      [1, 0, 0],
    ],
    [
      [0, 0, 1],
      [0, 1, 0],
      [-1, 0, 0],
    ],
    [
      [1, 0, 0],
      [0, 0, -1],
      [0, 1, 0],
    ],
    [
      [1, 0, 0],
      [0, 0, 1],
      [0, -1, 0],
    ],
    [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ],
    [
      [-1, 0, 0],
      [0, 1, 0],
      [0, 0, -1],
    ],
  ];
  const [x, y, forward] = sides[i];
  const m = mat4.create();
  for (let j = 0; j < 3; j++) {
    m[j * 4] = x[j];
    m[j * 4 + 1] = y[j];
    m[j * 4 + 2] = 0;
    m[j * 4 + 3] = forward[j];
  }
  m[12] = -dot(c, x);
  m[13] = -dot(c, y);
  m[14] = near;
  m[15] = -dot(c, forward);
  return m;
}
