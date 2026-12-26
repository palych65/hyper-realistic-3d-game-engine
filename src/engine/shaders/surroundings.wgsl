// The surroundings as a light source: a small map of the sky and of what lies below the horizon, with blurred
// copies for rough mirrors, and the light from 48 directions for the shadows of the sky.

struct Settings {
  sun: vec4f,  // direction
  sunLight: vec4f,  // light of the sun above the clouds
  below: vec4f,  // what comes back from water or land, as a share of the light on it; 1 = water, 0 = land
  blur: vec4f,  // level of the copy, -, -, how much of the new light to take
  focus: mat4x4f,
}
@group(0) @binding(0) var<uniform> U: Settings;
@group(0) @binding(1) var sSky: sampler;
@group(0) @binding(2) var tSource: texture_2d<f32>;
@group(0) @binding(3) var picture: texture_storage_2d<rgba16float, write>;
@group(0) @binding(4) var tSky: texture_2d<f32>;
const PI = 3.14159265;
fn sky_uv(d: vec3f) -> vec2f {
  return vec2f(atan2(d.x, -d.z) / (2 * PI) + .5, 1 - sqrt(asin(clamp(d.y, 0, 1)) / (PI * .5)));
}
fn dir_uv(d: vec3f) -> vec2f {
  return vec2f(atan2(d.x, -d.z) / (2 * PI) + .5, acos(clamp(d.y, -1, 1)) / PI);
}
fn uv_dir(uv: vec2f) -> vec3f {
  let a = (uv.x - .5) * 2 * PI;
  let t = uv.y * PI;
  return vec3f(sin(a) * sin(t), cos(t), -cos(a) * sin(t));
}
fn sky(d: vec3f, lod: f32) -> vec3f {
  return textureSampleLevel(tSky, sSky, sky_uv(normalize(vec3f(d.x, max(d.y, 1e-4), d.z))), lod
      + min(lod, 1.) * log2(f32(textureDimensions(tSky).x) / 2048)).rgb;
}
@compute @workgroup_size(8, 8) fn surroundings(@builtin(global_invocation_id) g: vec3u) {
  let d = uv_dir((vec2f(g.xy) + .5) / vec2f(256, 128));
  if (d.y >= 0) {
    textureStore(picture, g.xy, vec4f(sky(d, 3), 1));
    return;
  }
  let c = -d.y;
  let up = sky(vec3f(0, 1, 0), 6) * .5 + sky(normalize(vec3f(d.x, .5, d.z)), 6) * .5;
  var o = U.below.rgb * (up * PI + U.sunLight.rgb * max(U.sun.y, 0.));
  if (U.below.w > .5) {
    // water mirrors the sky and the sun
    let f = .02 + .98 * pow(1 - c, 5.) / (1 + 3 * pow(1 - c, 3.));
    o += sky(normalize(vec3f(d.x, -d.y + .16, d.z)), 5) * f;
    let h = normalize(U.sun.xyz - d);
    let s2 = .032;
    let t2 = (1 - h.y * h.y) / max(h.y * h.y, 1e-3);
    let glitter = exp(-t2 / s2) / (4 * PI * s2 * pow(max(h.y, .05), 4.) * max(c, .1));
    o += U.sunLight.rgb * glitter * .035 * step(0., U.sun.y);
  }
  textureStore(picture, g.xy, vec4f(o, 1));
}
fn hammersley(i: u32, n: u32) -> vec2f {
  return vec2f((f32(i) + .5) / f32(n), f32(reverseBits(i)) * 2.3283064365386963e-10);
}
@compute @workgroup_size(8, 8) fn blur(@builtin(global_invocation_id) g: vec3u) {
  let size = vec2f(textureDimensions(picture));
  if (any(vec2f(g.xy) >= size)) {
    return;
  }
  let n = uv_dir((vec2f(g.xy) + .5) / size);
  let up = select(vec3f(0, 1, 0), vec3f(1, 0, 0), abs(n.y) > .9);
  let t = normalize(cross(up, n));
  let b = cross(n, t);
  let r = U.blur.x / 5;
  let a = r * r;
  var c = vec3f(0);
  var w = 0.;
  let k = 96u;
  for (var i = 0u; i < k; i++) {
    let x = hammersley(i, k);
    if (U.blur.x > 4.5) {
      let s = sqrt(x.x);
      let l = t * s * cos(x.y * 2 * PI) + b * s * sin(x.y * 2 * PI) + n * sqrt(1 - x.x);
      c += min(textureSampleLevel(tSource, sSky, dir_uv(l), 0).rgb, vec3f(40));
      w += 1;
      continue;
    }
    let ct = sqrt((1 - x.x) / (1 + (a * a - 1) * x.x));
    let st = sqrt(max(0., 1 - ct * ct));
    let h = t * st * cos(x.y * 2 * PI) + b * st * sin(x.y * 2 * PI) + n * ct;
    let l = 2 * dot(n, h) * h - n;
    let nl = dot(n, l);
    if (nl > 0) {
      c += min(textureSampleLevel(tSource, sSky, dir_uv(l), 0).rgb, vec3f(40)) * nl;
      w += nl;
    }
  }
  textureStore(picture, g.xy, vec4f(c / max(w, 1e-4), 1));
}
struct Direction {
  r: vec4f,
  u: vec4f,
  f: vec4f,
  L: vec4f,
}
struct SkyLight {
  sun: vec4f,
  mean: vec4f,
  directions: array<Direction,
  48>,
}
@group(0) @binding(5) var<storage, read_write> S: SkyLight;
@group(0) @binding(6) var<uniform> directions: array<Direction, 48>;
@group(0) @binding(7) var tProbe: texture_cube<f32>;
@group(0) @binding(8) var tWeather: texture_2d<f32>;

/** Light from each direction, and what the things near the focus throw back from there. Changes slowly. */
@compute @workgroup_size(1) fn gather() {
  let k = U.blur.w;
  let shade = textureSampleLevel(tWeather, sSky, vec2f(.5), 0).r;
  let sun = U.sunLight.rgb * mix(1., shade, .85);
  S.sun = vec4f(mix(S.sun.rgb, sun, k), shade);
  var mean = vec3f(0);
  for (var i = 0; i < 48; i++) {
    let f = directions[i].f.xyz;
    let d = normalize(U.focus[0].xyz * f.x + U.focus[1].xyz * f.y + U.focus[2].xyz * f.z);
    let L = textureSampleLevel(tSource, sSky, dir_uv(d), 2.4).rgb;
    S.directions[i].L = vec4f(mix(S.directions[i].L.rgb, L, k), 0);
    mean += L / 48;
  }
  // where nothing was drawn yet: the light of a grey room
  let guess = mean * .38 + sun * max(U.sun.y, 0.) * .055;
  S.mean = vec4f(mix(S.mean.rgb, guess, k), 0);
  for (var i = 0; i < 48; i++) {
    let near = textureSampleLevel(tProbe, sSky, directions[i].f.xyz, 4.);
    let c = near.rgb + guess * (1 - near.a);
    let old = vec3f(S.directions[i].r.w, S.directions[i].u.w, S.directions[i].f.w);
    let v = mix(old, min(c, sun + mean * 4), k * .5);
    S.directions[i].r = vec4f(directions[i].r.xyz, v.x);
    S.directions[i].u = vec4f(directions[i].u.xyz, v.y);
    S.directions[i].f = vec4f(directions[i].f.xyz, v.z);
  }
}
