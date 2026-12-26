// Waves: four patches of 256 x 256 points, each the sum of all waves that fit into it (inverse Fourier
// transform on the graphics card). Patches 0 to 2 are the small waves. Patch 3 is the wind sea itself (5 to 60
// m long), drawn away from the focus; near it stand the waves of water.ts that carry things.
struct Settings {
  size: vec4f,
  wind: vec4f,
  amp: vec4f,
  k: vec4f,
  layer: vec4f,
  // size of the three patches; direction, speed, time; slope variance of each patch; limits between the
  // patches;
  // layer, step, foam gain
}
@group(0) @binding(0) var<uniform> U: Settings;
@group(0) @binding(1) var<storage, read_write> H0: array<vec4f>;  // start of each wave and of the opposite one
@group(0) @binding(2) var<storage, read_write> Fields: array<vec2f>;  // three complex fields per point
@group(0) @binding(3) var<storage, read_write> Foam: array<f32>;
@group(0) @binding(4) var oDisp: texture_storage_2d_array<rgba16float, write>;
@group(0) @binding(5) var oGrad: texture_storage_2d_array<rgba16float, write>;
const N = 256u;
const PI = 3.14159265;
fn rnd(p: vec3u) -> vec2f {
  var v = p * 1664525u + 1013904223u;
  v.x += v.y * v.z;
  v.y += v.z * v.x;
  v.z += v.x * v.y;
  v ^= v >> vec3u(16u);
  v.x += v.y * v.z;
  v.y += v.z * v.x;
  return vec2f(v.xy & vec2u(0xffffffu)) / 16777216.;
}
fn wave(g: vec2u) -> vec2f {
  let i = vec2f(g) - select(vec2f(0), vec2f(256), g >= vec2u(128u));
  return i * 2 * PI / U.size[u32(U.layer.x)];
}
fn spectrum(k: vec2f, l: u32) -> f32 {
  let m = length(k);
  if (l == 3u) {
    if (m < U.k.x || m > U.k.y) {
      return 0;
    }
    let c = max(dot(k / m, U.wind.xy), 0.);
    let r = U.k.z / m;
    return U.amp.w * exp(-1.25 * r * r) / (m * m * m * m) * mix(c * c, 1., .06);
  }
  let lo = U.k[l];
  let hi = U.k[l + 1u];
  if (m < lo || m >= hi || m < 1e-4) {
    return 0;
  }
  let c = dot(k / m, U.wind.xy);
  let sp = pow(max(.5 + .5 * c, 0.), 3.) * .85 + .12;
  let dk = 2 * PI / U.size[l];
  return U.amp[l] / (2 * PI * log(hi / lo)) * sp * 2.6 / (m * m * m * m) * dk * dk;
}
@compute @workgroup_size(8, 8, 1) fn seed(@builtin(global_invocation_id) g: vec3u) {
  let l = u32(U.layer.x);
  let r = rnd(vec3u(g.xy, l + 7u));
  let q = sqrt(-2 * log(max(r.x, 1e-6))) * vec2f(cos(6.2831853 * r.y), sin(6.2831853 * r.y));
  let k = wave(g.xy);
  let o = (vec2u(256u) - g.xy) & vec2u(255u);
  let r2 = rnd(vec3u(o, l + 7u));
  let q2 = sqrt(-2 * log(max(r2.x, 1e-6))) * vec2f(cos(6.2831853 * r2.y), sin(6.2831853 * r2.y));
  let k2 = wave(o);
  H0[l * 65536u + g.y * N + g.x] = vec4f(q * sqrt(spectrum(k, l) * .25),
      q2 * sqrt(spectrum(k2, l) * .25) * vec2f(1, -1));
}
fn cmul(a: vec2f, b: vec2f) -> vec2f {
  return vec2f(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x);
}
@compute @workgroup_size(8, 8, 1) fn evolve(@builtin(global_invocation_id) g: vec3u) {
  let l = u32(U.layer.x);
  let i = g.y * N + g.x;
  let k = wave(g.xy);
  let m = max(length(k), 1e-4);
  let w = sqrt(9.81 * m * (1 + m * m / 136900.));
  let t = U.wind.w * w;
  let e = vec2f(cos(t), sin(t));
  let h = H0[l * 65536u + i];
  let c = cmul(h.xy, vec2f(e.x, -e.y)) + cmul(h.zw, e);
  let ic = vec2f(-c.y, c.x);
  let dx = -ic * k.x / m;
  let dz = -ic * k.y / m;
  let sx = ic * k.x;
  let sz = ic * k.y;
  let dv = c * m;  // displaced along the wave; slope; how much the surface is pulled apart
  Fields[i * 3u] = c + vec2f(-dx.y, dx.x);
  Fields[i * 3u + 1u] = dz + vec2f(-sx.y, sx.x);
  Fields[i * 3u + 2u] = sz + vec2f(-dv.y, dv.x);
}
var<workgroup> W: array<vec2f, 768>;
fn fft(li: u32, base: u32, stride: u32) {
  let r = reverseBits(li) >> 24u;
  for (var f = 0u; f < 3u; f++) {
    W[li * 3u + f] = Fields[(base + r * stride) * 3u + f];
  }
  workgroupBarrier();
  for (var s = 1u; s < N; s *= 2u) {
    if (li < 128u) {
      let j = li & (s - 1u);
      let a = ((li & ~(s - 1u)) << 1u) + j;
      let b = a + s;
      let t = PI * f32(j) / f32(s);
      let w = vec2f(cos(t), sin(t));
      for (var f = 0u; f < 3u; f++) {
        let x = W[a * 3u + f];
        let y = cmul(W[b * 3u + f], w);
        W[a * 3u + f] = x + y;
        W[b * 3u + f] = x - y;
      }
    }
    workgroupBarrier();
  }
  for (var f = 0u; f < 3u; f++) {
    Fields[(base + li * stride) * 3u + f] = W[li * 3u + f];
  }
}
@compute @workgroup_size(256) fn rows(@builtin(local_invocation_index) i: u32,
    @builtin(workgroup_id) w: vec3u) {
  fft(i, w.x * N, 1u);
}
@compute @workgroup_size(256) fn cols(@builtin(local_invocation_index) i: u32,
    @builtin(workgroup_id) w: vec3u) {
  fft(i, w.x, N);
}
@compute @workgroup_size(8, 8, 1) fn store(@builtin(global_invocation_id) g: vec3u) {
  let l = u32(U.layer.x);
  let i = g.y * N + g.x;
  let a = Fields[i * 3u];
  let b = Fields[i * 3u + 1u];
  let c = Fields[i * 3u + 2u];
  let q = l * 65536u + i;
  let sl = vec2f(b.y, c.x);
  let up = sat((c.y - U.layer.w) * U.layer.z);
  let f = max(Foam[q] * exp(-U.layer.y * select(select(.45, 1.1, l > 0u), .26, l == 3u)), up);
  Foam[q] = f;
  textureStore(oDisp, g.xy, l, vec4f(a.y, a.x, b.x, c.y));
  textureStore(oGrad, g.xy, l, vec4f(sl, f, dot(sl, sl)));
}
fn sat(x: f32) -> f32 {
  return clamp(x, 0., 1.);
}
