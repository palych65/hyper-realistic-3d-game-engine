// Smaller copies of a picture, one layer at a time.
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var s: sampler;
struct V {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
}
@vertex fn vs(@builtin(vertex_index) i: u32) -> V {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return V(vec4f(p.x * 2 - 1, 1 - p.y * 2, 0, 1), p);
}
@fragment fn fs(i: V) -> @location(0) vec4f {
  return textureSampleLevel(src, s, i.uv, 0);
}
