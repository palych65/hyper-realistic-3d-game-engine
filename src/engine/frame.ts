/** The numbers that every pass of a picture shares, and the slots for side pictures (shadow, mirror ...). */
import { UniformBlock } from './gpu/uniforms';

export const LAMPS = 8;
/** Waves that are worked out on the processor as well, so that games can float things on them. */
export const WAVES = 11;
/** Directions from which the light of the sky is gathered, each with a small shadow map of its own. */
export const SKY_DIRECTIONS = 48;

export const FRAME = new UniformBlock('Frame', {
  // camera: with the sub-pixel shift of this picture, without it, without it one picture ago, back to the world
  viewProj: 'mat4x4f',
  viewProjStill: 'mat4x4f',
  viewProjPast: 'mat4x4f',
  viewProjInverse: 'mat4x4f',
  // the object in focus: its axes to the world and back
  focus: 'mat4x4f',
  focusInverse: 'mat4x4f',
  // the scene as the sun sees it: near the focus, around the camera, far
  sunView: 'array<mat4x4f, 3>',
  camera: 'vec4f', // place, near plane
  forward: 'vec4f', // direction, tangent of half the angle of view
  size: 'vec4f', // width, height, 1 / width, 1 / height
  jitter: 'vec4f', // sub-pixel shift in uv
  sun: 'vec4f', // direction of the sun, or of the moon at night
  sunLight: 'vec4f', // its light on a plate, without clouds
  moon: 'vec4f', // direction, night 0..1
  time: 'vec4f', // seconds, step, number of the picture (0 = nothing before it), moonlight
  sea: 'vec4f', // strength of the ripples, height of the waves, wind m/s, foam
  focusState: 'vec4f', // place of the focus (x, z), wetness of all surfaces, speed m/s
  wind: 'vec4f', // where it blows to (x, z), gusts, storm
  air: 'vec4f', // haze per metre, -, cloud, rain
  waterColor: 'vec4f', // colour of deep water, how murky
  weatherCenter: 'vec4f', // middle of the map of cloud shadows (x, z)
  patches: 'array<vec4f, 3>', // small waves: offset in tiles, 1 / size, size
  fan: 'vec4f', // the grid of the sea: middle, half width, first radius, growth
  dome: 'vec4f', // light of the sky near the focus: half size, depth, directions
  domeCenter: 'vec4f',
  waves: `array<vec4f, ${WAVES}>`, // direction x, z, wave number, height
  phases: 'array<vec4f, 3>',
  bed: 'vec4f', // map of the water depth: corner x, z, 1 / size
  wake: 'vec4f', // map of the foam trails: middle x, z, 1 / size
  dry: 'vec4f', // map of what keeps water out: half length, half width, lowest point, height
  probe: 'vec4f', // reflections near the focus: place in its axes, 1 = ready
  probeBox: 'vec4f', // half size of the space they are true for
  shadow: 'vec4f', // width and depth of the first shadow map, scale of the focus
  pattern: 'vec4f', // offset of the patterns that stay with the water
  mirror: 'vec4f', // height of the mirror plane, 1 = a mirror picture was drawn, 1 = land and not sea to the horizon
  mode: 'vec4f', // 0 main, 1 reflections near the focus, 2 mirror; 1 = seen in a mirror; strength of glowing things; test view
  lamps: `array<Lamp, ${LAMPS}>`,
});

/** Bytes between two slots: the block, rounded up to the 256 the graphics card asks for. */
export const SLOT_BYTES = Math.ceil((FRAME.length * 4) / 256) * 256;

/** Every side picture has a slot of its own with its own camera. */
export const SLOT = { main: 0, mirror: 1, probe: 2, sun: 3, dry: 6, dome: 7 } as const;
export const DOME_SLOTS = 6;
export const SLOTS = SLOT.dome + DOME_SLOTS;

export type FrameField = Parameters<typeof FRAME.set>[1];

/** The frame block of all slots in memory, with short ways to fill it. */
export class FrameData {
  readonly numbers = new Float32Array((SLOT_BYTES / 4) * SLOTS);

  set(field: FrameField, ...values: number[]) {
    FRAME.set(this.numbers, field, values);
  }
  setAt(field: FrameField, index: number, values: ArrayLike<number>) {
    FRAME.set(this.numbers, field, values, index);
  }
  matrix(field: FrameField, m: ArrayLike<number>, index = 0) {
    FRAME.set(this.numbers, field, m, index * 16);
  }
  /** Copies the main slot to another one and changes some fields there. */
  slot(slot: number, changes: Partial<Record<FrameField, ArrayLike<number>>>) {
    const base = (slot * SLOT_BYTES) / 4;
    this.numbers.copyWithin(base, 0, FRAME.length);
    for (const [field, values] of Object.entries(changes)) {
      FRAME.set(this.numbers, field as FrameField, values as ArrayLike<number>, 0, base);
    }
  }
  clear() {
    this.numbers.fill(0, 0, FRAME.length);
  }
}
