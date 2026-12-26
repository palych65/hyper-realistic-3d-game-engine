/** Puts the shader files together. */
import { FRAME } from './frame';
import COMMON from './shaders/common.wgsl?raw';
import SURFACE from './shaders/surface.wgsl?raw';
import SEA from './shaders/sea.wgsl?raw';
import SKY from './shaders/sky.wgsl?raw';
import RESOLVE from './shaders/resolve.wgsl?raw';
import BLUR from './shaders/motion_blur.wgsl?raw';

const LAMP = `
struct Lamp {
  place: vec4f,  // where it is, how far it reaches
  color: vec4f,  // light at a distance of one metre, cosine of the cone where it starts to fade
  aim: vec4f,  // direction, cosine of the cone where it ends (-2 = shines everywhere)
}
`;

/** Shared by all passes that see the frame. */
const SHARED = `diagnostic(off, derivative_uniformity);\n${LAMP}\n${FRAME.wgsl}\n${COMMON}`;

export const SHADERS = {
  surface: SHARED + SURFACE,
  sea: SHARED + SEA,
  sky: SHARED + SKY,
  resolve: SHARED + RESOLVE,
  blur: SHARED + BLUR,
};
