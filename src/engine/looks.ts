/** How the camera is set: lens, film and print. The numbers are explained in post/looks.ts. */
import { HERO, OUTSIDE, type FilmLook } from './post/looks';

export const LOOKS = {
  /** For views from outside: open landscape, water, vehicles. */
  outside: {
    ...OUTSIDE,
    ev: 0.15,
    key: -2.1,
    auto: 0.45,
    contrast: 1.34,
    sat: 0.98,
    temp: 0.04,
    tint: 0,
    open: 0.1,
    clarity: 0.12,
    bloom: 0.03,
    veil: 0.004,
    flare: 0.8,
    flareFrom: 26,
    vignette: 0.26,
  },
  /** For views from a cockpit or close to things: a little harder and brighter in the dark parts. */
  inside: {
    ...HERO,
    ev: 0.22,
    key: -2.2,
    auto: 0.5,
    contrast: 1.38,
    sat: 0.98,
    temp: 0.05,
    tint: -0.02,
    window: 0,
    open: 0.12,
    bloom: 0.034,
    veil: 0.005,
    flare: 0.9,
    flareFrom: 26,
    vignette: 0.26,
  },
  /** Even and quiet, for showing materials and products. */
  studio: {
    ...OUTSIDE,
    ev: 0.1,
    key: -2.1,
    auto: 0.6,
    contrast: 1.18,
    sat: 1,
    temp: 0.02,
    tint: 0,
    open: 0.12,
    clarity: 0.08,
    bloom: 0.018,
    veil: 0.002,
    flare: 0.35,
    flareFrom: 30,
    vignette: 0.14,
    grain: 0.02,
  },
} satisfies Record<string, FilmLook>;

export type LookName = keyof typeof LOOKS;
