// Air and clouds. Lengths in kilometres. Air after Hillaire 2020: two small tables, then the light of the sky
// is
// added up along each ray. Clouds are marched through a volume of noise; maps from weather.ts say what stands
// where.

struct Settings {
  sun: vec4f,  // direction, 1 = keep a hole in the clouds before the sun
  sunAbove: vec4f,  // light of the sun above the air
  low: vec4f,  // way that the low clouds have gone (x, z)
  cover: vec4f,  // how grey the whole sky is, haze, storm, direction of the storm
  strip: vec4f,  // part of the picture to work out: first column, columns; its width and height
  night: vec4f,  // night 0..1, light of the moon, -, number of the pass (moves the grain)
  map: vec4f,  // place in the maps (x, z), lean of the rain
  high: vec4f,  // way that the high clouds have gone (x, z), their direction
  more: vec4f,  // height of the anvils of storm clouds, how many times more samples
}
@group(0) @binding(0) var<uniform> U: Settings;
@group(0) @binding(1) var sLinear: sampler;
@group(0) @binding(2) var tTransmittance: texture_2d<f32>;
@group(0) @binding(3) var tMultiple: texture_2d<f32>;
@group(0) @binding(4) var tNoise: texture_3d<f32>;
@group(0) @binding(5) var sRepeat: sampler;
@group(0) @binding(6) var tClouds0: texture_2d<f32>;
@group(0) @binding(7) var tClouds1: texture_2d<f32>;
@group(0) @binding(8) var tCloudsHigh: texture_2d<f32>;
@group(1) @binding(0) var picture: texture_storage_2d<rgba16float, write>;
@group(1) @binding(1) var volumeOut: texture_storage_3d<rgba8unorm, write>;
const PI = 3.14159265;
const GROUND_RADIUS = 6360.;
const AIR_RADIUS = 6460.;
const RAYLEIGH = vec3f(5.802e-3, 13.558e-3, 33.1e-3);
const OZONE = vec3f(.650e-3, 1.881e-3, .085e-3);
fn sat(x: f32) -> f32 {
  return clamp(x, 0., 1.);
}
fn mie() -> f32 {
  return 3.996e-3 * U.cover.y;
}
struct Medium {
  r: vec3f,
  m: f32,
  ext: vec3f,
}
fn medium(h: f32) -> Medium {
  let r = RAYLEIGH * exp(-h / 8.);
  let m = mie() * exp(-h / 1.2);
  return Medium(r, m, r + m * 1.11 + OZONE * max(0., 1 - abs(h - 25) / 15));
}
fn hit(r: f32, mu: f32, R: f32) -> f32 {
  let d = r * r * (mu * mu - 1) + R * R;
  if (d < 0) {
    return -1;
  }
  let s = sqrt(d);
  let a = -r * mu - s;
  let b = -r * mu + s;
  if (R < r + 1e-4 && R == GROUND_RADIUS) {
    return select(-1., a, a > 0);
  }
  return b;
}
fn sun_through(h: f32, mu: f32) -> vec3f {
  let c = clamp(mu, -.25, 1.);
  return textureSampleLevel(tTransmittance, sLinear, vec2f((c + .25) / 1.25, sqrt(sat(h / 100))), 0).rgb;
}

@compute @workgroup_size(8, 8) fn transmittance(@builtin(global_invocation_id) g: vec3u) {
  let uv = (vec2f(g.xy) + .5) / vec2f(256, 64);
  let mu = uv.x * 1.25 - .25;
  let h = uv.y * uv.y * 100;
  let r = GROUND_RADIUS + h;
  if (hit(r, mu, GROUND_RADIUS) > 0) {
    let edge = smoothstep(-.02, 0., mu + sqrt(max(0., 1 - GROUND_RADIUS * GROUND_RADIUS / (r * r))));
    if (edge <= 0) {
      textureStore(picture, g.xy, vec4f(0));
      return;
    }
  }
  let L = hit(r, mu, AIR_RADIUS);
  var t = vec3f(0);
  for (var i = 0.; i < 60; i += 1) {
    let s = (i + .5) / 60;
    let x = s * s * L;
    let q = sqrt(r * r + x * x + 2 * r * x * mu);
    t += medium(max(q - GROUND_RADIUS, 0.)).ext * 2 * s / 60 * L;
  }
  textureStore(picture, g.xy, vec4f(exp(-t), 1));
}
@compute @workgroup_size(8, 8) fn multiple(@builtin(global_invocation_id) g: vec3u) {
  let uv = (vec2f(g.xy) + .5) / 32;
  let mus = uv.x * 2 - 1;
  let r = GROUND_RADIUS + uv.y * uv.y * 100 + .01;
  let s = vec3f(sqrt(max(0., 1 - mus * mus)), mus, 0);
  var L = vec3f(0);
  var f = vec3f(0);
  for (var k = 0.; k < 64; k += 1) {
    let y = 1 - 2 * (k + .5) / 64;
    let a = k * 2.39996;
    let d = vec3f(sqrt(1 - y * y) * cos(a), y, sqrt(1 - y * y) * sin(a));
    let gr = hit(r, d.y, GROUND_RADIUS);
    let len = select(hit(r, d.y, AIR_RADIUS), gr, gr > 0);
    var T = vec3f(1);
    let n = 20.;
    for (var i = 0.; i < n; i += 1) {
      let x = (i + .5) / n * len;
      let p = vec3f(0, r, 0) + d * x;
      let q = length(p);
      let m = medium(max(q - GROUND_RADIUS, 0.));
      let st = exp(-m.ext * len / n);
      let sc = m.r + m.m;
      let c = dot(p / q, s);
      let S = sun_through(q - GROUND_RADIUS, c) * sc / (4 * PI);
      let I = (1 - st) / max(m.ext, vec3f(1e-9));
      L += T * S * I;
      f += T * sc * I / (4 * PI) * 1.;
      T *= st;
    }
    if (gr > 0) {
      let p = vec3f(0, r, 0) + d * gr;
      let c = dot(normalize(p), s);
      L += T * sun_through(0, c) * max(c, 0.) * .06 / PI;
    }
  }
  L /= 64;
  f *= 4 * PI / 64;
  textureStore(picture, g.xy, vec4f(L / (1 - min(f, vec3f(.95))), 1));
}

// ---------------------------------------------------------------- noise of the clouds
fn h33(p: vec3f) -> vec3f {
  var q = fract(p * vec3f(.1031, .1030, .0973));
  q += dot(q, q.yxz + 33.33);
  return fract((q.xxy + q.yxx) * q.zyx);
}
fn wrap(p: vec3f, m: f32) -> vec3f {
  return p - floor(p / m) * m;
}
fn worley(p: vec3f, m: f32) -> f32 {
  let i = floor(p);
  let f = fract(p);
  var d = 9.;
  for (var z = -1; z <= 1; z++) {
    for (var y = -1; y <= 1; y++) {
      for (var x = -1; x <= 1; x++) {
        let o = vec3f(f32(x), f32(y), f32(z));
        let v = o + h33(wrap(i + o, m) + 3.1) - f;
        d = min(d, dot(v, v));
      }
    }
  }
  return 1 - sqrt(d);
}
fn grad(p: vec3f, m: f32) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * f * (f * (f * 6 - 15) + 10);
  var g: array<f32, 8>;
  for (var k = 0; k < 8; k++) {
    let o = vec3f(f32(k & 1), f32((k >> 1) & 1), f32(k >> 2));
    g[k] = dot(h33(wrap(i + o, m) + 9.7) * 2 - 1, f - o);
  }
  return mix(mix(mix(g[0], g[1], u.x), mix(g[2], g[3], u.x), u.y),
      mix(mix(g[4], g[5], u.x), mix(g[6], g[7], u.x), u.y), u.z);
}
@compute @workgroup_size(4, 4, 4) fn volume(@builtin(global_invocation_id) g: vec3u) {
  let p = (vec3f(g) + .5) / 96;
  var a = 0.;
  var w = .55;
  for (var f = 4.; f < 40; f *= 2) {
    a += w * grad(p * f, f);
    w *= .5;
  }
  let w1 = worley(p * 4, 4) * .625 + worley(p * 8, 8) * .25 + worley(p * 16, 16) * .125;
  let w2 = worley(p * 12, 12) * .625 + worley(p * 24, 24) * .25 + worley(p * 40, 40) * .125;
  let pe = sat(a * .9 + .5);
  textureStore(volumeOut, g, vec4f(sat((pe - (w1 - 1)) / (2 - w1) * 1.0), w1, w2, pe));
}

// ---------------------------------------------------------------- clouds
// Two maps say what stands where. m0: low cover, 0 heaps .. 1 sheet, towers and rain clouds, their top / 12 km.
// m1: rain, base / 2.5 km, anvil, gusts. They reach 150 km, finest in the middle.
fn near(q: vec2f) -> vec2f {
  let r = (q + U.map.xy) / 150.;
  return sign(r) * sqrt(min(abs(r), vec2f(1))) * .5 + .5;
}
fn away(q: vec2f) -> vec2f {
  let r = (q + U.map.xy) / 800.;
  return sign(r) * sqrt(min(abs(r), vec2f(1))) * .5 + .5;
}
fn noise(p: vec3f) -> vec4f {
  return textureSampleLevel(tNoise, sRepeat, p, 0);
}
fn turn(q: vec2f) -> vec2f {
  return vec2f(q.x * .826 - q.y * .563, q.x * .563 + q.y * .826);
}
fn cover_at(q: vec2f) -> f32 {
  let a = noise(vec3f(q * .021, .37)).a;
  let b = noise(vec3f(turn(q) * .0063 + .2, .71)).a;
  return sat((a * .55 + b * .75 - .65) * 1.6 + .5);
}
/** Thickness of the cloud at a place, and how much of the light of the sky comes through to it. */
fn density(p: vec3f, fine: bool) -> vec2f {
  let m0 = textureSampleLevel(tClouds0, sLinear, near(p.xz), 0);
  let m1 = textureSampleLevel(tClouds1, sLinear, near(p.xz), 0);
  let base = m1.y * 2.5;
  if (p.y < base - .32 || (m0.z < .012 && m1.z < .012 && p.y > base + 1.7)) {
    return vec2f(0, 1);
  }
  let q = p + vec3f(U.low.x, 0, U.low.y);
  let r = turn(q.xz);
  let n = noise(q * vec3f(.145, .19, .145));
  let n2 = noise(vec3f(r.x, q.y * 1.2, r.y) * .0531 + .13);
  let c = m0.x;
  let ty = m0.y;
  var d = 0.;
  var am = 1.;
  let reg = cover_at(q.xz);
  let thick = mix(mix(.55, 1.45, reg * (.6 + .6 * c)), .42 + .25 * n2.a, ty);
  let h = (p.y - base) / thick;
  if (h > 0 && h < 1) {
    let g = smoothstep(0., .08, h) * (1 - smoothstep(.45, 1., h));
    let need = 1 - (c * .80 + .06) * mix(.50, 1.20, reg);
    let heap = sat((n.r * .80 + n2.r * .24 - need) / max(1 - need, .05));
    let sheet = sat((n.r * .45 + n2.a * .62 - (1.02 - c * .92)) * 2.6 + smoothstep(.86, 1., c) * .5);
    d = mix(heap, sheet, ty) * g;
    am = mix(.52, 1., h) * mix(1., .50 + 1.0 * noise(vec3f(r.x * .031, .3, r.y * .047)).a * (.6 + .8 * n.a),
        ty * .85);
  }
  let ns = m0.z;
  if (ns > .012) {
    let top = m0.w * 12;
    let H = max(top - base, .6);
    let h2 = (p.y - base) / H;
    if (h2 > 0 && h2 < 1.06) {
      let b = noise(q * vec3f(.062, .070, .062) + .31);
      let lump = b.g * .62 + n.g * .38;
      let thr = .30 + .08 * smoothstep(0., .30, h2) + .62 * smoothstep(.72, 1.06, h2);
      let dd = sat((ns - thr + (lump - .52) * mix(.95, .62, smoothstep(0., .25, h2))) * 4.5)
          * smoothstep(0., .02, h2) * smoothstep(.07, .20, ns);
      if (dd > d) {
        d = dd;
      }
      am = min(am, mix(.30 + .34 * smoothstep(.5, .8, ns) * smoothstep(.95, .7, ns), 1.,
          exp(-max(top - p.y, 0.) * .50 * smoothstep(.1, .5, ns)))
          * mix(1., .46 + 1.08 * n2.a * (.6 + .8 * n.a), .85));
    } else if (h2 <= 0) {
      let bits = noise(vec3f(r.x * .33, q.y * .55, r.y * .33) + .4);
      let f = sat((bits.r * .75 + n2.g * .40 - .60) * 3.4) * smoothstep(.25, .8, ns)
          * smoothstep(-.32, -.16, p.y - base) * smoothstep(.30, .62, n2.a + .12);
      d = max(d, f * .75);
      am = min(am, .34);
    }
  }
  if (m1.z > .012) {
    let z = U.more.x;
    let hh = (p.y - (z - .75)) / 1.5;
    if (hh > 0 && hh < 1) {
      let e = U.high.zw;
      let u = dot(q.xz, e);
      let v = dot(q.xz, vec2f(-e.y, e.x));
      let f = noise(vec3f(u * .020, q.y * .11, v * .085)).a;
      d = max(d, sat(m1.z * 1.5 - .35 - abs(hh - .5) * .7 + (f - .5) * 1.1) * .42);
    }
  }
  if (d <= 0) {
    return vec2f(0, 1);
  }
  if (fine) {
    let e = noise(vec3f(r.x, q.y, r.y) * .83 + n.g * .15);
    let w = mix(e.b, 1 - e.b, sat(h * 5));
    let k = .34 * (1 - .45 * ty * step(ns, .1));
    d = sat((d - w * k) / (1 - w * k));
  }
  return vec2f(d * mix(.6, 1.5, sat(h)), am);
}
fn hole(d: vec3f) -> f32 {
  let open = smoothstep(.02, .46, acos(clamp(dot(d, U.sun.xyz), -1, 1)));
  return mix(1., open * open * open, U.sun.w);
}
fn span(dy: f32, h: f32) -> f32 {
  return sqrt(GROUND_RADIUS * GROUND_RADIUS * dy * dy + 2 * GROUND_RADIUS * h) - GROUND_RADIUS * dy;
}  // how far along the ray until it is h above the ground
fn hg(c: f32, g: f32) -> f32 {
  return (1 - g * g) / (4 * PI * pow(1 + g * g - 2 * g * c, 1.5));
}
struct Sky {
  c: vec3f,
  t: vec3f,
}
fn clear_sky(d0: vec3f) -> Sky {
  let d = normalize(vec3f(d0.x, max(d0.y, .0008), d0.z));
  let r = GROUND_RADIUS + .02;
  let len = hit(r, d.y, AIR_RADIUS);
  let s = U.sun.xyz;
  let c = dot(d, s);
  let pr = 3 / (16 * PI) * (1 + c * c);
  let pm = mix(hg(c, .8), hg(c, .45), .35);
  var T = vec3f(1);
  var L = vec3f(0);
  var last = 0.;
  let n = 32.;
  for (var i = 0.; i < n; i += 1) {
    let t1 = (i + 1) / n;
    let x1 = len * t1 * t1;
    let dx = x1 - last;
    let x = last + dx * .5;
    last = x1;
    let p = vec3f(0, r, 0) + d * x;
    let q = length(p);
    let h = max(q - GROUND_RADIUS, 0.);
    let m = medium(h);
    let st = exp(-m.ext * dx);
    let mu = dot(p / q, s);
    let ms = textureSampleLevel(tMultiple, sLinear, vec2f(mu * .5 + .5, sqrt(sat(h / 100))), 0).rgb;
    let S = sun_through(h, mu)
        * smoothstep(-.02, .0, mu + sqrt(max(0., 1 - GROUND_RADIUS * GROUND_RADIUS / (q * q))))
        * (m.r * pr + m.m * pm) + ms * (m.r + m.m);
    L += T * S * (1 - st) / max(m.ext, vec3f(1e-9));
    T *= st;
  }
  return Sky(L * U.sunAbove.rgb, T);
}
@compute @workgroup_size(8, 8) fn panorama(@builtin(global_invocation_id) g: vec3u) {
  let px = vec2f(f32(g.x) + U.strip.x, f32(g.y));
  if (px.x >= U.strip.z || f32(g.x) >= U.strip.y) {
    return;
  }
  let uv = (px + .5) / U.strip.zw;
  let el = (1 - uv.y) * (1 - uv.y) * PI * .5;
  let az = (uv.x - .5) * 2 * PI;
  let d = vec3f(sin(az) * cos(el), sin(el), -cos(az) * cos(el));
  let S = clear_sky(d);
  var c = S.c;
  let s = U.sun.xyz;
  let mu = dot(d, s);
  let night = U.night.x;
  let sq = U.cover.z * smoothstep(.0, .75, dot(normalize(d.xz + 1e-4), vec2f(sin(U.cover.w), -cos(U.cover.w)))
      * .5 + .5);
  c += vec3f(.00052, .00072, .00115) * night * (.35 + U.night.y) * (1 + 1.6 * exp(-d.y * 5));  // air glow, moon
  var tr = 1.;
  let zen = clear_sky(vec3f(0, 1, 0)).c;
  let side = clear_sky(normalize(vec3f(-s.x, .35, -s.z))).c;
  let sunC = U.sunAbove.rgb * sun_through(1.5, max(s.y, -.02)) * smoothstep(-.06, .02, s.y);
  let amb = mix(zen, side, .45) * 1.25 + vec3f(.0005, .0007, .001) * night * (.4 + U.night.y);
  let lum = dot(amb, vec3f(.25, .6, .15));
  // the light inside and under thick cloud: grey, not blue
  let dull = mix(amb, vec3f(.985, 1., 1.03) * lum, .90) + U.sunAbove.rgb * max(s.y, 0.) * .040;
  let r = GROUND_RADIUS;
  let ang = acos(clamp(mu, -1, 1)) * 57.2958;
  let j = fract(52.9829189 * fract(.06711056 * px.x + .00583715 * px.y) + U.night.w * .61803399);
  if (d.y > .0015) {
    // ---- high up: cirrus and the veil at 8.5 km, the grey sheet and the mackerel sky at 3.8 km
    let e = U.high.zw;
    {
      let x = span(d.y, 8.5);
      let g0 = d.xz * x;
      let m = textureSampleLevel(tCloudsHigh, sLinear, away(g0), 0);
      let q = g0 + U.high.xy;
      let u = dot(q, e);
      let v = dot(q, vec2f(-e.y, e.x));
      let hz = exp(-x * .0075 * U.cover.y);
      let a = noise(vec3f(u * .0048, v * .013, .21)).a;
      let a2 = noise(vec3f(turn(q) * .0113, .47)).a;
      let bend = (a2 - .5) * 17 + (a - .5) * 12;
      let b = noise(vec3f((u + v * .25) * .0125, (v + bend) * .041, .63)).a;
      let f = noise(vec3f((u + bend * .6) * .031, (v + bend) * .118, .83 + a * .2)).a;
      let f2 = noise(vec3f(u * .083, (v + bend) * .31, .11 + a2 * .3)).a;
      let pat = a * .40 + a2 * .22 + b * .34 + f * .24 + f2 * .13 - .16;
      let ci = smoothstep(.86 - .42 * m.x, 1.10 - .30 * m.x, pat) * smoothstep(.02, .25, m.x) * hz;
      c = c * (1 - ci * .42) + (sunC * (hg(mu, .6) * .46 + .040) + amb * .26) * ci * .62;
      tr *= 1 - ci * .35;
      let cs = m.y * (.72 + .5 * a) * hz;
      let ring = smoothstep(21.2, 22.1, ang) * exp(-max(ang - 22.1, 0.) / 3.4);
      let col = vec3f(smoothstep(21.1, 21.7, ang), smoothstep(21.4, 22.0, ang), smoothstep(21.7, 22.4, ang));
      c = c * (1 - cs * .34) + (sunC * (hg(mu, .72) * .22 + .030) + amb * .34) * cs
          + sunC * col * ring * .034 * cs * smoothstep(.25, .6, m.y) * (1 - smoothstep(.15, .5, m.z));
      tr *= 1 - cs * .30;
    }
    {
      let x = span(d.y, 3.8);
      let g0 = d.xz * x;
      let m = textureSampleLevel(tCloudsHigh, sLinear, away(g0), 0);
      let q = g0 + U.high.xy * .55;
      let hz = exp(-x * .014 * U.cover.y);
      let w = noise(vec3f(q * .013, .4)).a;
      let w2 = noise(vec3f(turn(q) * .047, .9)).a;
      let am = m.w * smoothstep(.40, .62, w + m.w * .16);
      if (am > .01) {
        let k = noise(vec3f(turn(q + (w - .5) * 9) * .40, .17)).g;
        let k2 = noise(vec3f(q * .98, .57)).g;
        let row = .5 + .5 * sin(dot(q, vec2f(e.x, e.y)) * 2.3 + w * 26);
        let cell = smoothstep(.40, .74, k * .72 + k2 * .18 + row * .20) * am * hz * smoothstep(0., .05, d.y);
        c = c * (1 - cell * .72) + (sunC * (hg(mu, .55) * .55 + .052 - .020 * smoothstep(.6, .9, k))
            + amb * .42) * cell * .80;
        tr *= 1 - cell * .7;
      }
      let as1 = m.z;
      if (as1 > .01) {
        let tau = as1 * as1 * 5.2 * (.55 + .9 * mix(w, w2, .4));
        let T = exp(-tau * mix(1., .55, exp(-tau)));
        let glass = exp(-ang * ang / 9.) * 2.4 + exp(-ang / 6.5) * .42 + exp(-ang / 24.) * .06;
        let grey = dull * mix(.95, .42, sat(tau / 5)) + sunC * (.012 + .022 * max(s.y, 0.)) * exp(-tau * .16)
            + sunC * glass * exp(-tau * .72);
        c = mix(mix(c, dull * .95, as1 * .8), c * T + grey * (1 - T), hz);
        tr *= mix(1., exp(-tau), hz);
      }
    }
    // ---- low cloud, towers and rain cloud
    let y0 = .17;
    let a0 = span(d.y, y0);
    let far = min(span(d.y, 11.9), 135.);
    let n = 76. * max(1., U.more.y);
    let kk = pow(far / a0, 1 / n);
    var T = 1.;
    var L = vec3f(0);
    var dist = 0.;
    var dw = 0.;
    let hl = hole(d);
    var x = a0 * pow(kk, j - 1.);
    if (a0 < 120 && hl > .001) {
      for (var i = 0.; i < n; i += 1) {
        x *= kk;
        let dt = x * (kk - 1);
        let p = vec3f(d.x * x, d.y * x + x * x * (1 - d.y * d.y) / (2 * r), d.z * x);
        let D2 = density(p, true);
        let de = D2.x * hl;
        if (de <= .002) {
          continue;
        }
        var od = 0.;
        var step = .055;
        var q = p;
        for (var k = 0; k < 6; k++) {
          q += s * step;
          od += density(q, k < 2).x * step;
          step *= 1.85;
        }
        let sg = 30.;
        var li = 0.;
        var am = 1.;
        var ex = 1.;
        var g0 = .78;
        for (var k = 0; k < 3; k++) {
          li += am * exp(-od * sg * ex) * mix(hg(mu, g0), hg(mu, -.22 * am), .28);
          am *= .60;
          ex *= .30;
          g0 *= .5;
        }
        let powder = 1 - .75 * exp(-de * sg * .16) * sat(.6 - mu * .5);
        let S2 = sunC * li * powder * 1.05
            + mix(dull, amb + sunC * max(s.y, 0.) * .010,
            smoothstep(.2, .95, D2.y) * .8 * (1 - .9 * U.cover.x)) * D2.y * .80 * mix(1., .74, U.cover.x);
        let st = exp(-de * sg * dt);
        L += T * S2 * (1 - st);
        dist += T * (1 - st) * x;
        dw += T * (1 - st);
        T *= st;
        if (T < .012) {
          T = 0;
          break;
        }
      }
    }
    if (dw > 0) {
      let q = dist / dw;
      let hz = exp(-q * .017 * U.cover.y);
      c = mix(mix(c, dull * .92, U.cover.x), L + c * T, hz);
      tr *= mix(1., T, sat(hz * 1.6));
    }
    // ---- rain below the clouds: grey-blue shafts that trail behind the cloud, and streaks that dry up before
    // they reach the ground
    {
      let nr = 22. * max(1., U.more.y);
      let x0 = .30;
      let x1 = min(span(d.y, 1.9), 95.);
      let k1 = pow(x1 / x0, 1 / nr);
      var x = x0 * pow(k1, j - 1.);
      var t = 1.;
      var hzR = 0.;
      var wR = 0.;
      for (var i = 0.; i < nr; i += 1) {
        x *= k1;
        let dx = x * (k1 - 1);
        let y = d.y * x + x * x * (1 - d.y * d.y) / (2 * r);
        let g = d.xz * x;
        let m0 = textureSampleLevel(tClouds1, sLinear, near(g), 0);
        let b = m0.y * 2.5;
        if (y > b) {
          continue;
        }
        let q = g + U.map.zw * (b - y) * .75;
        let ra = textureSampleLevel(tClouds1, sLinear, near(q), 0).x;
        if (ra < .02) {
          continue;
        }
        let s1 = noise(vec3f((q.x + U.low.x) * .34, y * .035, (q.y + U.low.y) * .34)).a;
        let s2 = noise(vec3f((q.x + U.low.x) * .061, .5, (q.y + U.low.y) * .061)).a;
        let dry = smoothstep(.0, .75, y / b + ra * 2.6 - .12);
        let s3 = noise(vec3f((q.x + U.low.x) * 1.3, y * .05, (q.y + U.low.y) * 1.3)).a;
        let k = 5.5 * mix(.10, 1., smoothstep(.8, 8., x)) * pow(ra, 1.5)
            * smoothstep(.24, .66, s1 * .40 + s2 * .60 + s3 * .22 + ra * .20 - .06) * dry;
        let st = exp(-k * dx);
        wR += t * (1 - st);
        hzR += t * (1 - st) * x;
        t *= st;
      }
      if (wR > .001) {
        let hz = exp(-hzR / wR * .0060 * U.cover.y);
        let col = mix(dull, amb, .40 * (1 - U.cover.x)) * mix(.15, .92, U.cover.x)
            + sunC * (.001 + hg(mu, .72) * .016) * (1 - .8 * U.cover.x);
        c = mix(mix(c, dull * .92, U.cover.x), c * t + col * (1 - t), hz);
        tr *= t;
      }
    }
  }
  c *= mix(vec3f(1), vec3f(.26, .32, .36), sq * (1 - .45 * d.y));
  let y = el / (PI * .5);
  c = mix(c, vec3f(dot(c, vec3f(.3, .6, .1))), .18 * U.cover.x * U.cover.x);
  textureStore(picture, vec2u(px), vec4f(max(c, vec3f(0)), tr));
}
/** What stands over 24 x 24 km round the camera: light of the sun that comes through, rain, gusts. */
@compute @workgroup_size(8, 8) fn shade(@builtin(global_invocation_id) g: vec3u) {
  let uv = (vec2f(g.xy) + .5) / U.strip.zw;
  let q = (uv - .5) * 24.;
  let s = normalize(vec3f(U.sun.x, max(U.sun.y, .10), U.sun.z));
  var od = 0.;
  let n = 22.;
  let hl = mix(1., smoothstep(.05, 1.2, length(q)), U.sun.w);
  let kk = pow(11. / .25, 1 / n);
  var y = .25;
  for (var i = 0.; i < n; i += 1) {
    let dy = y * (kk - 1);
    let p = vec3f(q.x, 0, q.y) + s * ((y + dy * .5) / s.y);
    od += density(p, false).x * dy / s.y;
    y *= kk;
  }
  let m = textureSampleLevel(tClouds1, sLinear, near(q), 0);
  textureStore(picture, g.xy,
      vec4f(mix(exp(-od * 30 * .45) * .88 + .12 * exp(-od), 1., 0.) * hl + 1 - hl, m.x, m.w, 1));
}
