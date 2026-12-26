/** Small bright or misty things that are drawn as flat pictures facing the camera: spray, smoke, sparks. */
import { Color, type ColorRepresentation, Object3D, type Vector3 } from 'three';

export type ParticleKind = 'spray' | 'smoke' | 'glow';

export interface ParticleOptions {
  kind?: ParticleKind;
  /** The most that live at the same time. */
  max?: number;
  color?: ColorRepresentation;
  /** m/s² downwards. */
  gravity?: number;
  /** How quickly the air slows them down, per second. */
  drag?: number;
  /** How many times larger they get during their life. */
  growth?: number;
  strength?: number;
}

export class Particles extends Object3D {
  readonly isParticles = true;
  readonly kind: ParticleKind;
  readonly color: Color;
  readonly max: number;
  gravity: number;
  drag: number;
  growth: number;
  strength: number;
  /** Eight numbers each: place, age; speed, life. */
  readonly state: Float32Array;
  readonly sizes: Float32Array;
  private next = 0;

  constructor(o: ParticleOptions = {}) {
    super();
    this.kind = o.kind ?? 'spray';
    this.max = o.max ?? 600;
    this.color = new Color(o.color ?? '#ffffff');
    this.gravity = o.gravity ?? 9.81;
    this.drag = o.drag ?? 0.6;
    this.growth = o.growth ?? 2;
    this.strength = o.strength ?? 0.6;
    this.state = new Float32Array(this.max * 8);
    this.sizes = new Float32Array(this.max);
  }

  /** Sends one off. Places and speeds are in world axes, size in metres, life in seconds. */
  emit(place: Vector3, speed: Vector3, size: number, life: number) {
    const i = this.next * 8;
    this.state.set([place.x, place.y, place.z, 0, speed.x, speed.y, speed.z, life], i);
    this.sizes[this.next] = size;
    this.next = (this.next + 1) % this.max;
  }

  update(dt: number) {
    const s = this.state;
    const slow = Math.exp(-this.drag * dt);
    for (let i = 0; i < s.length; i += 8) {
      if (s[i + 3] >= s[i + 7]) continue;
      s[i + 3] += dt;
      s[i + 5] -= this.gravity * dt;
      for (let k = 0; k < 3; k++) {
        s[i + 4 + k] *= slow;
        s[i + k] += s[i + 4 + k] * dt;
      }
    }
  }
}
