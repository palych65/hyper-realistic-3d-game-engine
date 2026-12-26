/**
 * Cameras: orbit, chase, cockpit and free. All of them can be held by hand: the picture breathes, sways and
 * shakes a little, as if somebody stood there with a film camera.
 */
import { Euler, MathUtils, type Object3D, PerspectiveCamera, Quaternion, Vector3 } from 'three';

export type CameraMode = 'orbit' | 'chase' | 'cockpit' | 'free';

export interface CameraRigOptions {
  /** Orbit: distance in metres, turn and height in degrees, and the point to look at in the axes of the target. */
  orbit?: {
    distance?: number;
    turn?: number;
    height?: number;
    look?: Vector3;
    nearest?: number;
    farthest?: number;
  };
  /** Chase: place behind the target and the point to look at, both in its axes (x right, y up, -z ahead). */
  chase?: { place?: Vector3; look?: Vector3; stiffness?: number };
  /** Cockpit: the eyes in the axes of the target, and how far down they look, in degrees. */
  cockpit?: { eyes?: Vector3; down?: number };
  /** Angles of view in degrees, from top to bottom. */
  view?: Partial<Record<CameraMode, number>>;
  /** Height of the ground or water under a place: outside cameras stay above it. */
  floor?: (x: number, z: number) => number;
}

/** Smooth noise -1..1 */
function sway(t: number, seed: number) {
  const hash = (n: number) => {
    const s = Math.sin(n * 127.1 + seed * 311.7) * 43758.5453;
    return (s - Math.floor(s)) * 2 - 1;
  };
  const i = Math.floor(t);
  const f = t - i;
  const u = f * f * (3 - 2 * f);
  return hash(i) * (1 - u) + hash(i + 1) * u;
}

const LOWEST = 0.35;

export class CameraRig {
  readonly camera = new PerspectiveCamera(40, 16 / 9, 0.05, 20000);
  target: Object3D | null = null;
  /** Strength of the handheld movement, 0 = on a tripod, 1 = as in a film */
  handheld = 0.6;
  /** Shaking from the vehicle, set by the game, 0..1 */
  shake = 0;
  readonly orbit: {
    distance: number;
    turn: number;
    height: number;
    look: Vector3;
    nearest: number;
    farthest: number;
  };
  readonly chase: { place: Vector3; look: Vector3; stiffness: number };
  readonly cockpit: { eyes: Vector3; down: number };
  readonly view: Record<CameraMode, number>;
  /** Where the eyes look in the cockpit, in degrees: turn (+ = right) and up. */
  readonly gaze = { turn: 0, up: 0 };
  /** Free camera: place and direction. */
  readonly free = { place: new Vector3(0, 2, 6), turn: 0, up: 0, speed: 6 };
  floor: (x: number, z: number) => number;
  private current: CameraMode = 'orbit';
  private time = 0;
  private behind = new Vector3();
  private lookAt = new Vector3();
  private fresh = true;
  private calls = new Set<() => void>();

  constructor(o: CameraRigOptions = {}) {
    this.orbit = {
      distance: o.orbit?.distance ?? 8,
      turn: o.orbit?.turn ?? 35,
      height: o.orbit?.height ?? 14,
      look: o.orbit?.look ?? new Vector3(0, 0.8, 0),
      nearest: o.orbit?.nearest ?? 0.6,
      farthest: o.orbit?.farthest ?? 120,
    };
    this.chase = {
      place: o.chase?.place ?? new Vector3(0, 2.4, 7.5),
      look: o.chase?.look ?? new Vector3(0, 1, -4),
      stiffness: o.chase?.stiffness ?? 5,
    };
    this.cockpit = { eyes: o.cockpit?.eyes ?? new Vector3(0, 1.4, 0), down: o.cockpit?.down ?? 6 };
    this.view = { orbit: 34, chase: 46, cockpit: 58, free: 40, ...o.view };
    this.floor = o.floor ?? (() => -Infinity);
  }

  get mode() {
    return this.current;
  }
  set mode(mode: CameraMode) {
    if (mode === this.current) return;
    if (mode === 'free') this.leaveFrom();
    this.current = mode;
    this.fresh = true;
    for (const call of this.calls) call();
  }

  /** Calls you when the picture jumps to another place. Give it `engine.cut`. */
  onCut(call: () => void) {
    this.calls.add(call);
  }

  /** The free camera starts where the last one was. */
  private leaveFrom() {
    this.free.place.copy(this.camera.position);
    const e = new Euler().setFromQuaternion(this.camera.quaternion, 'YXZ');
    this.free.turn = -MathUtils.radToDeg(e.y);
    this.free.up = MathUtils.radToDeg(e.x);
  }

  /** Mouse or finger, in CSS pixels; wheel: + = away. */
  steer(dx: number, dy: number, wheel = 0) {
    if (this.current === 'orbit' || this.current === 'chase') {
      const { orbit: o } = this;
      o.turn -= dx * 0.28;
      o.height = MathUtils.clamp(o.height + dy * 0.22, -12, 88);
      o.distance = MathUtils.clamp(o.distance * 1.09 ** wheel, o.nearest, o.farthest);
      return;
    }
    const to = this.current === 'cockpit' ? this.gaze : this.free;
    to.turn += dx * 0.16;
    to.up = MathUtils.clamp(to.up - dy * 0.14, -80, 80);
    if (this.current === 'cockpit') {
      to.turn = MathUtils.clamp(to.turn, -150, 150);
      this.view.cockpit = MathUtils.clamp(this.view.cockpit + wheel * 2, 22, 80);
    } else {
      this.free.speed = MathUtils.clamp(this.free.speed * 0.9 ** wheel, 0.3, 400);
    }
  }

  /** Moves the free camera: right, up and ahead, each -1..1 */
  fly(right: number, up: number, ahead: number, dt: number) {
    const q = this.freeTurn();
    const way = new Vector3(right, 0, -ahead).applyQuaternion(q);
    way.y += up;
    this.free.place.addScaledVector(way, this.free.speed * dt);
  }

  private freeTurn() {
    const { turn, up } = this.free;
    return new Quaternion().setFromEuler(
      new Euler(MathUtils.degToRad(up), -MathUtils.degToRad(turn), 0, 'YXZ'),
    );
  }

  update(dt: number) {
    this.time += dt;
    const { camera, target } = this;
    const m = target?.matrixWorld;
    target?.updateWorldMatrix(true, false);
    if (this.current === 'free') {
      camera.position.copy(this.free.place);
      camera.quaternion.copy(this.freeTurn());
    } else if (this.current === 'cockpit' && m) {
      this.sit(target!);
    } else if (this.current === 'chase' && m) {
      this.follow(target!, dt);
    } else {
      this.circle(target);
    }
    if (this.current !== 'cockpit') {
      const lowest = this.floor(camera.position.x, camera.position.z) + LOWEST;
      if (camera.position.y < lowest) camera.position.y = lowest;
      if (this.current !== 'free') camera.lookAt(this.lookAt);
    }
    this.hold();
    camera.fov = this.view[this.current];
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    this.fresh = false;
  }

  private circle(target: Object3D | null) {
    const { turn, height, distance, look } = this.orbit;
    this.lookAt.copy(look);
    if (target) this.lookAt.applyMatrix4(target.matrixWorld);
    const a = MathUtils.degToRad(turn);
    const h = MathUtils.degToRad(height);
    this.camera.position.set(
      this.lookAt.x + Math.sin(a) * Math.cos(h) * distance,
      this.lookAt.y + Math.sin(h) * distance,
      this.lookAt.z + Math.cos(a) * Math.cos(h) * distance,
    );
  }

  /** Behind the target, a little late, and without its rolling. */
  private follow(target: Object3D, dt: number) {
    const ahead = new Vector3(0, 0, -1).transformDirection(target.matrixWorld);
    const turn = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.atan2(-ahead.x, -ahead.z));
    const at = new Vector3().setFromMatrixPosition(target.matrixWorld);
    const place = this.chase.place.clone().applyQuaternion(turn);
    const k = this.fresh ? 1 : 1 - Math.exp(-this.chase.stiffness * dt);
    this.behind.lerp(place, k);
    this.camera.position.copy(at).add(this.behind);
    this.lookAt.copy(this.chase.look).applyQuaternion(turn).add(at);
  }

  private sit(target: Object3D) {
    const { camera } = this;
    camera.position.copy(this.cockpit.eyes).applyMatrix4(target.matrixWorld);
    const { turn, up } = this.gaze;
    const head = new Euler(MathUtils.degToRad(up - this.cockpit.down), -MathUtils.degToRad(turn), 0, 'YXZ');
    camera.quaternion.setFromRotationMatrix(target.matrixWorld).multiply(new Quaternion().setFromEuler(head));
    // the head keeps itself more upright than the vehicle
    const e = new Euler().setFromQuaternion(camera.quaternion, 'YXZ');
    e.z *= 0.6;
    camera.quaternion.setFromEuler(e);
  }

  /** Hands that are never quite still, and jolts from the vehicle. */
  private hold() {
    const h = this.handheld * (this.current === 'cockpit' ? 0.5 : 1);
    const t = this.time;
    const s = this.shake;
    if (h <= 0 && s <= 0) return;
    const zoom = this.view[this.current] / 40;
    const degrees = (seed: number) =>
      (h * (0.42 * sway(t * 0.45, seed) + 0.13 * sway(t * 1.9, seed + 7)) +
        s * 0.35 * sway(t * 11, seed + 13)) *
      zoom;
    const e = new Euler(
      MathUtils.degToRad(degrees(1)),
      MathUtils.degToRad(degrees(2)),
      MathUtils.degToRad(degrees(3) * 0.7),
      'YXZ',
    );
    this.camera.quaternion.multiply(new Quaternion().setFromEuler(e));
    const by = h * 0.012 + s * 0.02;
    this.camera.position.x += by * sway(t * 0.7, 21);
    this.camera.position.y += by * sway(t * 0.8 + s * t, 22);
  }
}
