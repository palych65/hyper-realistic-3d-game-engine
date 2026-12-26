// Fine structure of the materials, computed once while loading. xy = slope, z = height or mask, w = a second
// mask. Layers GRIME, FOAM and SOIL hold four free masks instead.
struct P {
  layer: f32,
  size: f32,
  a: f32,
  b: f32,
}
@group(0) @binding(0) var<uniform> U: P;
struct V {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
}
@vertex fn vs(@builtin(vertex_index) i: u32) -> V {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return V(vec4f(p * vec2f(2, -2) + vec2f(-1, 1), 0, 1), p);
}
fn h2(p: vec2f) -> vec2f {
  var q = fract(vec3f(p.xyx) * vec3f(.1031, .1030, .0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.xx + q.yz) * q.zy);
}
fn h1(p: vec2f) -> f32 {
  return h2(p + 17.3).x;
}
fn wrap(p: vec2f, m: vec2f) -> vec2f {
  return p - floor(p / m) * m;
}
/** Noise that repeats after m cells, -1..1 */
fn pn(p: vec2f, m: vec2f, s: f32) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * f * (f * (f * 6 - 15) + 10);
  var g: array<f32, 4>;
  for (var k = 0; k < 4; k++) {
    let o = vec2f(f32(k & 1), f32(k >> 1));
    let r = h2(wrap(i + o, m) + s) * 6.2832;
    g[k] = dot(vec2f(cos(r.x), sin(r.x)), f - o);
  }
  return mix(mix(g[0], g[1], u.x), mix(g[2], g[3], u.x), u.y) * 1.5;
}
fn fbm(p: vec2f, m: vec2f, s: f32, oct: i32) -> f32 {
  var a = 0.;
  var w = .5;
  var q = p;
  var n = m;
  for (var i = 0; i < oct; i++) {
    a += w * pn(q, n, s + f32(i) * 7.1);
    q *= 2;
    n *= 2;
    w *= .5;
  }
  return a;
}
/** Cells: distance to the nearest and second nearest point, number of the cell */
fn cell(p: vec2f, m: vec2f, s: f32) -> vec3f {
  let i = floor(p);
  let f = fract(p);
  var a = 9.;
  var b = 9.;
  var id = 0.;
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) {
      let o = vec2f(f32(x), f32(y));
      let c = wrap(i + o, m) + s;
      let d = length(o + h2(c) - f);
      if (d < a) {
        b = a;
        a = d;
        id = h1(c);
      } else if (d < b) {
        b = d;
      }
    }
  }
  return vec3f(a, b, id);
}
fn scratches(uv: vec2f, s: f32) -> f32 {
  var o = 0.;
  for (var i = 0.; i < 5; i += 1) {
    let r = array<vec2f, 5>(vec2f(1, 0), vec2f(1, 1), vec2f(1, -1), vec2f(2, 1), vec2f(-1, 2))[i32(i)];
    let q = vec2f(dot(uv, r), dot(uv, vec2f(-r.y, r.x)));
    let l = pn(q * vec2f(3, 170 + 30 * i) , vec2f(3, 170 + 30 * i), s + i * 3);
    let k = pn(q * vec2f(2, 7), vec2f(2, 7), s + 20 + i);
    o += smoothstep(.62, .85, l) * smoothstep(.12, .4, k);
  }
  return o;
}
fn twill(uv: vec2f, n: f32) -> vec3f {
  let p = uv * n;
  let i = floor(p);
  let f = fract(p) - .5;
  let k = i32(i.x + i.y) & 3;
  let up = k < 2;
  let t = select(f.y, f.x, up);
  let along = select(p.x, p.y, up);
  let l = f32(k & 1) + select(f.x, f.y, up);
  return vec3f(1 - 2.6 * t * t - .35 * (l - 1) * (l - 1), select(0., 1., up), t + 0 * along);
}
fn H(uv: vec2f) -> vec2f {  // height in parts of the tile, second mask
  let one = vec2f(1);
  switch (i32(U.layer)) {
    case 0: {
      let w = cell(uv * 26, one * 26, 3);
      let ring = smoothstep(.05, .0, abs(w.x - .22 - .1 * w.z)) * step(.55, w.z);
      return vec2f(.00035 * fbm(uv * 34, one * 34, 1, 3) - .00022 * scratches(uv, 5), .5
          + .28 * fbm(uv * 5, one * 5, 9, 5) + .35 * ring + .25 * scratches(uv, 5));
    }
    case 1: {
      let p = vec2f(uv.x + uv.y, uv.x - uv.y) * 11;
      let f = abs(fract(p) - .5);
      let d = max(f.x, f.y);
      let top = 1 - smoothstep(.26, .40, d);
      let g = cell(uv * 90, one * 90, 2);
      return vec2f(.0062 * top + .0012 * (1 - g.x) * top + .0007 * pn(uv * 60, one * 60, 4), top);
    }
    case 2: {
      let t = twill(uv, 16);
      return vec2f(.0045 * t.x + .0004 * sin(t.z * 60), t.y);
    }
    case 3: {
      let q = pn(uv * vec2f(6, 420), vec2f(6, 420), 1) * .6 + pn(uv * vec2f(12, 200), vec2f(12, 200), 4) * .4;
      return vec2f(.00016 * q - .0004 * scratches(uv, 11), .5 + .4 * fbm(uv * 6, one * 6, 3, 5)
          + .3 * scratches(uv, 11));
    }
    case 4: {
      let p = uv * 36;
      let a = sin(p.x * PI2) * .5 + .5;
      let b = sin(p.y * PI2) * .5 + .5;
      let c = f32((i32(floor(p.x * 2)) + i32(floor(p.y * 2))) & 1);
      let rip = smoothstep(.44, .5, abs(fract(uv.x * 4) - .5)) + smoothstep(.44, .5, abs(fract(uv.y * 4) - .5));
      return vec2f(.0035 * mix(a, b, c) + .003 * rip + .001 * pn(uv * 120, one * 120, 8), .5
          + .5 * pn(uv * 40, one * 40, 2));
    }
    case 5: {
      let w = cell(uv * 34, one * 34, 6);
      return vec2f(.006 * smoothstep(.0, .5, w.y - w.x) + .0015 * pn(uv * 90, one * 90, 1), w.z);
    }
    case 6: {
      var r = 0.;
      for (var i = 0.; i < 4; i += 1) {
        let m = array<vec2f, 4>(vec2f(3, 5), vec2f(7, 4), vec2f(6, 11), vec2f(13, 9))[i32(i)];
        r += pow(1 - abs(pn(uv * m + .13 * pn(uv * 4, one * 4, 3), m, 5 + i)), 14.) * (1 - i * .18);
      }
      let w = sin(uv.x * PI2 * 160) * sin(uv.y * PI2 * 160);
      return vec2f(.0011 * r + .0055 * fbm(uv * 3, one * 3, 2, 3) + .00005 * w, .5
          + .4 * fbm(uv * 8, one * 8, 6, 4));
    }
    case 7: {
      let p = vec2f(uv.x + uv.y, uv.x - uv.y) * 4;
      let i = floor(p);
      let f = fract(p) - .5;
      let k = (i32(i.x + i.y) & 1) == 0;
      let t = select(f.y, f.x, k);
      let l = select(f.x, f.y, k);
      let id = select(h1(vec2f(wrap(i, vec2f(8)).y, 3)), h1(vec2f(wrap(i, vec2f(8)).x, 9)), k);
      return vec2f(.055 * sqrt(max(0., 1 - 3.6 * t * t)) * (1 - .8 * l * l) + .004 * sin(t * 44), id);
    }
    case 8: {
      let q = uv * vec2f(2, 26) + vec2f(0, .8 * pn(uv * vec2f(2, 3), vec2f(2, 3), 2));
      let g = pn(uv * vec2f(4, 190), vec2f(4, 190), 5);
      let r = .5 + .5 * sin((q.y + .6 * pn(uv * vec2f(3, 9), vec2f(3, 9), 7)) * PI2 * .5);
      return vec2f(.0014 * g + .0006 * r, sat01(.5 + .35 * (r - .5) + .35 * g));
    }
    case 9: {
      let w = cell(uv * 46, one * 46, 1);
      return vec2f(.0030 * smoothstep(0., .35, w.x) + .003 * fbm(uv * 16, one * 16, 3, 3), .5
          + .5 * fbm(uv * 7, one * 7, 5, 4));
    }
    case 10: {
      let w = vec2f(pn(uv * 3, one * 3, 1), pn(uv * 3, one * 3, 4)) * .35;
      let q = uv + w * .3;
      let a = 1 - abs(pn(q * vec2f(3, 6), vec2f(3, 6), 2));
      let b = 1 - abs(pn(q * vec2f(7, 9), vec2f(7, 9), 8));
      return vec2f(.028 * a * a + .010 * b * b * b + .004 * fbm(uv * 14, one * 14, 3, 3), a * b);
    }
    case 13: {
      var h = 0.;
      var m = 0.;
      for (var i = 0.; i < 3; i += 1) {
        let n = array<f32, 3>(14., 27., 52.)[i32(i)];
        let w = cell(uv * n, one * n, 11 + i * 5);
        let r = (.12 + .30 * fract(w.z * 7.7)) * step(.45, w.z);
        let q = sat01(1 - w.x / max(r, .001));
        let c = sqrt(max(0., 1 - (1 - q) * (1 - q))) * step(.001, r);
        h = max(h, c * r / n * .8);
        m = max(m, smoothstep(0., .25, q) * step(.001, r));
      }
      return vec2f(h, m);
    }
    case 15: {
      // cracked rock: ridges of three sizes and flat broken faces
      let q = uv + vec2f(fbm(uv * 5, one * 5, 31, 3), fbm(uv * 5, one * 5, 37, 3)) * .12;
      let faces = cell(q * 7, one * 7, 21);
      let chips = cell(q * 19, one * 19, 27);
      let ridge = 1 - abs(pn(q * 6, one * 6, 41));
      let h = .5 * faces.z + .32 * smoothstep(0., .5, faces.y - faces.x) + .18 * chips.z + .35 * ridge * ridge;
      let cracks = smoothstep(0., .10, faces.y - faces.x)
          * (.45 + .55 * smoothstep(0., .12, chips.y - chips.x));
      return vec2f(.030 * h + .008 * fbm(uv * 48, one * 48, 43, 4), cracks);
    }
    case 16: {
      // pebbles and grit of two sizes
      let a = cell(uv * 22, one * 22, 51);
      let b = cell(uv * 57, one * 57, 57);
      let ra = .30 + .22 * a.z;
      let rb = .30 + .22 * b.z;
      let large = sqrt(sat01(1 - (a.x * a.x) / (ra * ra)));
      let small = sqrt(sat01(1 - (b.x * b.x) / (rb * rb)));
      return vec2f(max(.017 * large, .008 * small) + .0015 * pn(uv * 120, one * 120, 59), a.z);
    }
    case 17: {
      // ripples that wind and water leave on sand
      let bend = fbm(uv * vec2f(3, 4), vec2f(3, 4), 61, 4) * .16;
      let r = .5 + .5 * sin((uv.y + bend) * PI2 * 17);
      let patches = smoothstep(-.25, .30, pn(uv * 3, one * 3, 67));
      return vec2f(.0085 * pow(r, 1.6) * mix(.25, 1., patches) + .004 * fbm(uv * 40, one * 40, 71, 4), r);
    }
    default: {
      return vec2f(0);
    }
  }
}
const PI2 = 6.2831853;
fn sat01(x: f32) -> f32 {
  return clamp(x, 0., 1.);
}
@fragment fn fs(i: V) -> @location(0) vec4f {
  let uv = i.uv;
  let one = vec2f(1);
  let l = i32(U.layer);
  if (l == 11) {
    let st = fbm(uv * vec2f(22, 3), vec2f(22, 3), 3, 4);
    return vec4f(.5 + .8 * fbm(uv * 4, one * 4, 1, 6), .5 + .9 * st, .5 + .9 * fbm(uv * 11, one * 11, 8, 5), .5
        + .9 * fbm(uv * 28, one * 28, 5, 4));
  }
  if (l == 12) {
    let w = vec2f(fbm(uv * 4, one * 4, 2, 3), fbm(uv * 4, one * 4, 9, 3)) * .22;
    let q = uv + w;
    let a = cell(q * 9, one * 9, 1);
    let b = cell(q * 24, one * 24, 5);
    let c = cell(uv * 70, one * 70, 7);
    let web = max(1 - smoothstep(.0, .30, a.y - a.x), .75 * (1 - smoothstep(0., .34, b.y - b.x)));
    let n = .5 + .7 * fbm(uv * 6, one * 6, 4, 6);
    return vec4f(sat01(web * .62 + n * .45), n, sat01(.35 + .5 * (1 - c.x) + .3 * pn(uv * 130, one * 130, 1)),
        .5 + .8 * fbm(uv * vec2f(5, 40), vec2f(5, 40), 3, 4));
  }
  if (l == 14) {
    let c = cell(uv * 26, one * 26, 4);
    return vec4f(.5 + .9 * fbm(uv * 5, one * 5, 1, 7), sat01(1 - c.x), .5 + .9 * fbm(uv * 17, one * 17, 6, 5),
        c.z);
  }
  let e = 1 / U.size;
  let h = H(uv);
  let hx = H(uv + vec2f(e, 0)).x;
  let hy = H(uv + vec2f(0, e)).x;
  let s = vec2f(h.x - hx, h.x - hy) / e;
  let n = normalize(vec3f(s, 1));
  let top = array<f32, 18>(.001, .008, .005, .0006, .008, .0075, .009, .06, .002, .006, .045, 1., 1., .012, 1.,
      .042, .019, .0115)[l];
  return vec4f(n.xy * .5 + .5, sat01(h.x / top), sat01(h.y));
}
