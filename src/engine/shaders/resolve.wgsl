// After RallyBench: anti-aliasing over time with upscaling (taa), and the motion blur of a film camera (blur).
@group(1) @binding(0) var color: texture_2d<f32>;
@group(1) @binding(1) var steps: texture_2d<f32>;
@group(1) @binding(2) var depth: texture_depth_2d;
@group(1) @binding(3) var history: texture_2d<f32>;
struct T {
  reset: f32,
  sharp: f32,
  out: vec2f,
}
@group(1) @binding(4) var<uniform> P: T;
struct FsOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
}
@vertex fn full(@builtin(vertex_index) i: u32) -> FsOut {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return FsOut(vec4f(p.x * 2 - 1, 1 - p.y * 2, 0, 1), p);
}
fn squash(c: vec3f) -> vec3f {
  return c / (1 + 1.5 * max(c.r, max(c.g, c.b)));
}
fn unsquash(c: vec3f) -> vec3f {
  return c / max(1 - 1.5 * max(c.r, max(c.g, c.b)), 1e-3);
}
fn ycc(c: vec3f) -> vec3f {
  return vec3f(dot(c, vec3f(.25, .5, .25)), c.r - c.b, dot(c, vec3f(-.5, 1, -.5)));
}
fn rgb(c: vec3f) -> vec3f {
  let t = c.x - c.z * .5;
  return vec3f(t + c.y * .5, c.x + c.z * .5, t - c.y * .5);
}
fn history_at(uv: vec2f, size: vec2f) -> vec4f {
  let p = uv * size;
  let c = floor(p - .5) + .5;
  let f = p - c;
  let w0 = f * (-.5 + f * (1 - .5 * f));
  let w1 = 1 + f * f * (-2.5 + 1.5 * f);
  let w2 = f * (.5 + f * (2 - 1.5 * f));
  let w3 = f * f * (-.5 + .5 * f);
  let w12 = w1 + w2;
  let t0 = (c - 1) / size;
  let t3 = (c + 2) / size;
  let t12 = (c + w2 / w12) / size;
  var s = textureSampleLevel(history, sLinear, vec2f(t12.x, t0.y), 0) * (w12.x * w0.y);
  s += textureSampleLevel(history, sLinear, vec2f(t0.x, t12.y), 0) * (w0.x * w12.y);
  s += textureSampleLevel(history, sLinear, t12, 0) * (w12.x * w12.y);
  s += textureSampleLevel(history, sLinear, vec2f(t3.x, t12.y), 0) * (w3.x * w12.y);
  s += textureSampleLevel(history, sLinear, vec2f(t12.x, t3.y), 0) * (w12.x * w3.y);
  return s / (w12.x * w0.y + w0.x * w12.y + w12.x * w12.y + w3.x * w12.y + w12.x * w3.y);
}
struct Out {
  @location(0) color: vec4f,
  @location(1) motion: vec4f,
}  // motion: way since the last picture in uv, distance
@fragment fn taa(i: FsOut) -> Out {
  let size = F.size.xy;
  let at = (i.uv + F.jitter.xy) * size;
  let base = vec2i(floor(at));
  let hi = vec2i(size) - 1;
  var sum = vec3f(0);
  var ws = 0.;
  var m1 = vec3f(0);
  var m2 = vec3f(0);
  var zn = -1.;
  var zp = base;
  var lo = vec3f(1e9);
  var up = vec3f(-1e9);
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) {
      let p = clamp(base + vec2i(x, y), vec2i(0), hi);
      let c = textureLoad(color, p, 0);
      let q = ycc(squash(clamp(c.rgb, vec3f(0), vec3f(3000))));
      let d = vec2f(p) + .5 - at;
      let w = exp(-dot(d, d) * P.sharp);
      sum += q * w;
      ws += w;
      m1 += q;
      m2 += q * q;
      lo = min(lo, q);
      up = max(up, q);
      let z = textureLoad(depth, p, 0);
      if (z > zn) {
        zn = z;
        zp = p;
      }
    }
  }
  let now = sum / max(ws, 1e-5);
  let mean = m1 / 9;
  let dev = sqrt(max(m2 / 9 - mean * mean, vec3f(0)));
  let step = textureLoad(steps, zp, 0).xy;
  var o: Out;
  o.motion = vec4f(step, F.camera.w / max(zn, 1e-7), 1);
  let back = i.uv - step;
  var h = now;
  var a = 1.;
  if (P.reset < .5 && all(back > vec2f(0)) && all(back < vec2f(1))) {
    let old = history_at(back, P.out);
    let px = length(step * P.out);
    let g = mix(1.4, 1.0, sat(px / 24));
    let q = ycc(squash(max(old.rgb, vec3f(0))));
    let e = max(dev * g, vec3f(1e-4));
    let r = (q - mean) / e;
    let k = max(abs(r.x), max(abs(r.y), abs(r.z)));
    h = select(q, mean + (q - mean) / k, k > 1);
    h = clamp(h, lo, up);
    a = mix(.07, .18, sat(px / 40));
  }
  o.color = vec4f(max(unsquash(rgb(mix(h, now, a))), vec3f(0)), 1);
  return o;
}
