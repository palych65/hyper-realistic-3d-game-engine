/** Everything a game needs from the engine. */
export { Engine, type EngineOptions, type Quality, type Stats } from './engine';
export { Unsupported } from './gpu/device';
export { Daylight, SUN_POWER } from './daylight';
export { Weather, WEATHERS, type Storm, type WeatherName, type WeatherState } from './weather';
export { Water, type WaterDepths } from './water';
export { LOOKS, type LookName } from './looks';
export type { FilmLook } from './post/looks';
export * as materials from './materials';
export { tuneSurface, type Kind, type Surface } from './materials';
export { Particles, type ParticleKind, type ParticleOptions } from './scene/particles';
export { FoamTrail, type FoamTrailOptions } from './scene/foamTrail';
