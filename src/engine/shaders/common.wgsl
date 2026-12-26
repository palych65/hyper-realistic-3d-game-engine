// What every pass of the picture shares: textures, noise, light and shadow. The struct `Frame` is put in front
// of this file by frame.ts, `Lamp` and the diagnostic line by shaders.ts.
// World axes: x east, y up, z south, metres. Water stands at y = 0.

// A direction of the light of the sky, in the axes of the focus. L: what shines from there. The w of r, u and
// f:
// what the things round the focus throw back from there.
struct SkyDirection {
  r: vec4f,
  u: vec4f,
  f: vec4f,
  L: vec4f,
}
struct SkyLight {
  sun: vec4f,  // light of the sun behind the clouds, share that comes through
  mean: vec4f,
  directions: array<SkyDirection,
  48>,
}

@group(0) @binding(0) var<uniform> F: Frame;
@group(0) @binding(1) var sLinear: sampler;
@group(0) @binding(2) var sRepeat: sampler;
@group(0) @binding(3) var sCompare: sampler_comparison;
@group(0) @binding(4) var sSky: sampler;
@group(0) @binding(5) var tNoise: texture_2d<f32>;
@group(0) @binding(6) var tDetail: texture_2d_array<f32>;
@group(0) @binding(7) var tSky: texture_2d<f32>;
@group(0) @binding(8) var tSurroundings: texture_2d<f32>;
@group(0) @binding(9) var tShadow: texture_depth_2d_array;
@group(0) @binding(10) var tDome: texture_depth_2d_array;
@group(0) @binding(11) var<storage, read> S: SkyLight;
@group(0) @binding(12) var tWaveShift: texture_2d_array<f32>;
@group(0) @binding(13) var tWaveSlope: texture_2d_array<f32>;
@group(0) @binding(14) var tWake: texture_2d<f32>;
@group(0) @binding(15) var tProbe: texture_cube<f32>;
@group(0) @binding(16) var tDry: texture_depth_2d_array;
@group(0) @binding(17) var tBed: texture_2d<f32>;
@group(0) @binding(18) var tWeather: texture_2d<f32>;
@group(0) @binding(19) var tPastDepth: texture_depth_2d;
@group(0) @binding(20) var tMirror: texture_2d<f32>;

const PI = 3.14159265;

// ------------------------------------------------------------------ small helpers

fn sat(x: f32) -> f32 {
  return clamp(x, 0., 1.);
}

fn luminance(c: vec3f) -> f32 {
  return dot(c, vec3f(.2126, .7152, .0722));
}

/** Turns a direction by a matrix, without moving it. */
fn rotate(m: mat4x4f, v: vec3f) -> vec3f {
  return m[0].xyz * v.x + m[1].xyz * v.y + m[2].xyz * v.z;
}

/** Four random numbers per pixel that change from picture to picture and have no visible clumps. */
fn blue_noise(pixel: vec2f) -> vec4f {
  let t = textureLoad(tNoise, vec2i(pixel) & vec2i(127), 0);
  return fract(t + f32(u32(F.time.z) & 63u) * vec4f(.61803399, .75487767, .56984029, .81917251));
}

fn hash1(n: f32) -> f32 {
  return fract(sin(n * 12.9898) * 43758.5453);
}

fn hash3(p: vec3f) -> f32 {
  var q = fract(p * .3183099 + .1);
  q *= 17.;
  return fract(q.x * q.y * q.z * (q.x + q.y + q.z));
}

/** Smooth noise 0..1, one feature per unit. */
fn value_noise(x: vec3f) -> f32 {
  let i = floor(x);
  var f = fract(x);
  f = f * f * (3 - 2 * f);
  let a = mix(hash3(i), hash3(i + vec3f(1, 0, 0)), f.x);
  let b = mix(hash3(i + vec3f(0, 1, 0)), hash3(i + vec3f(1, 1, 0)), f.x);
  let c = mix(hash3(i + vec3f(0, 0, 1)), hash3(i + vec3f(1, 0, 1)), f.x);
  let d = mix(hash3(i + vec3f(0, 1, 1)), hash3(i + vec3f(1, 1, 1)), f.x);
  return mix(mix(a, b, f.y), mix(c, d, f.y), f.z);
}

/** Point i of n, spread evenly over a disc. */
fn vogel(i: f32, n: f32, turn: f32) -> vec2f {
  let a = i * 2.39996323 + turn * 2 * PI;
  return sqrt((i + .5) / n) * vec2f(cos(a), sin(a));
}

/** From the picture of a camera (-1..1, y up) to a texture (0..1, y down). */
fn to_uv(ndc: vec2f) -> vec2f {
  return ndc * vec2f(.5, -.5) + .5;
}

// ------------------------------------------------------------------ sky and surroundings

/** What shines from a direction. level 0 = sharp, 5 = light on a plate that faces there. */
fn surroundings(d: vec3f, level: f32) -> vec3f {
  let uv = vec2f(atan2(d.x, -d.z) / (2 * PI) + .5, acos(clamp(d.y, -1, 1)) / PI);
  return textureSampleLevel(tSurroundings, sSky, uv, level).rgb;
}

/** Sky with clouds; a = share of the light of the sun that comes through there. */
fn sky(direction: vec3f, level: f32) -> vec4f {
  let d = normalize(vec3f(direction.x, max(direction.y, 1e-4), direction.z));
  let uv = vec2f(atan2(d.x, -d.z) / (2 * PI) + .5, 1 - sqrt(asin(clamp(d.y, 0, 1)) / (PI * .5)));
  let finer = log2(f32(textureDimensions(tSky).x) / 2048);
  return textureSampleLevel(tSky, sSky, uv, level + min(level, 1.) * finer);
}

/** The map of the weather reaches 12 km: share of the sun (r), rain (g), gusts (b). */
fn weather_at(q: vec2f) -> vec4f {
  let uv = clamp((q - F.weatherCenter.xy) / 24000 + .5, vec2f(0), vec2f(1));
  return textureSampleLevel(tWeather, sLinear, uv, 0);
}

/** Share of the sun that the clouds let through at a place. */
fn cloud_shade(p: vec3f) -> f32 {
  return weather_at(p.xz - F.sun.xz / max(F.sun.y, .12) * p.y).r;
}

/** Adds the haze and the rain between the camera and a place. */
fn through_air(c: vec3f, p: vec3f) -> vec3f {
  let way = p - F.camera.xyz;
  let far = length(way);
  let d = way / max(far, 1e-3);
  let thin = mix(1., .55, sat(max(p.y, F.camera.y) / 400));
  var clear = exp(-far * F.air.x * thin);
  if (far > 700) {
    var rain = 0.;
    for (var i = .5; i < 5; i += 1) {
      rain += pow(weather_at(F.camera.xz + way.xz * i / 5).g, 1.5);
    }
    clear *= exp(-min(rain / 5 * far * .0009, 9.));
  }
  let toward = pow(max(dot(d, F.sun.xyz), 0.), 8.) * .10;
  let haze = sky(vec3f(d.x, max(d.y, .012), d.z), 3.).rgb + S.sun.rgb * toward;
  return mix(haze, c, clear);
}

// ------------------------------------------------------------------ shadow of the sun

fn outside_map(uv: vec2f, z: f32, edge: f32) -> bool {
  return any(uv < vec2f(edge)) || any(uv > vec2f(1 - edge)) || z < .001 || z > .999;
}

/** Shadow from one of the two wide maps, or -1 where it does not reach. */
fn wide_shadow(p: vec3f, n: vec3f, pixel: vec2f, map: i32, lift: f32) -> f32 {
  let q = F.sunView[map] * vec4f(p + n * lift, 1);
  let uv = to_uv(q.xy);
  if (outside_map(uv, q.z, .01)) {
    return -1;
  }
  let r = blue_noise(pixel).z;
  var s = 0.;
  for (var i = 0.; i < 4; i += 1) {
    s += textureSampleCompareLevel(tShadow, sCompare, uv + vogel(i, 4, r) * .0009, map, q.z + .0004);
  }
  return s * .25;
}

/** Hills far away that hide a low sun from what is near. The object in focus is not in that map. */
fn hills(p: vec3f, n: vec3f, pixel: vec2f) -> f32 {
  if (F.sun.y > .45) {
    return 1;
  }
  let s = wide_shadow(p, n, pixel, 2, .6);
  return select(s, 1., s < 0);
}

/** Share of the sun that reaches a place, 0..1. Near the focus the edge is softer the farther away the thing is that throws the shadow. */
fn sun_shadow(p: vec3f, n: vec3f, pixel: vec2f, taps: f32) -> f32 {
  let facing = max(dot(n, F.sun.xyz), 0.);
  let q = F.sunView[0] * vec4f(p + n * (.006 + .018 * (1 - facing)) * F.shadow.z, 1);
  let uv = to_uv(q.xy);
  if (outside_map(uv, q.z, .004)) {
    let s = wide_shadow(p, n, pixel, 1, .09);
    let far = hills(p, n, pixel);
    if (s < 0) {
      let wide = wide_shadow(p, n, pixel, 2, .6);
      return select(wide, 1., wide < 0);
    }
    return min(s, far);
  }
  let r = blue_noise(pixel).x;
  let size = vec2f(textureDimensions(tShadow));
  let wide = .30 / F.shadow.x;
  var sum = 0.;
  var hits = 0.;
  for (var i = 0.; i < 8; i += 1) {
    let z = textureLoad(tShadow, vec2i((uv + vogel(i, 8, r) * wide) * size), 0, 0);
    if (z > q.z + .0012) {
      sum += z;
      hits += 1;
    }
  }
  if (hits < .5) {
    return hills(p, n, pixel);
  }
  let gap = max((sum / hits - q.z) * F.shadow.y, 0.);
  let radius = clamp(gap * .0052 + .0035 * F.shadow.z, .003, .30) / F.shadow.x;
  var s = 0.;
  for (var i = 0.; i < taps; i += 1) {
    s += textureSampleCompareLevel(tShadow, sCompare, uv + vogel(i, taps, r) * radius, 0, q.z + .0004);
  }
  return min(s / taps, hills(p, n, pixel));
}

// ------------------------------------------------------------------ light of the sky

/** Is direction i free, seen from place b (axes of the focus)? */
fn sees_sky(i: i32, b: vec3f, shift: vec2f) -> f32 {
  let d = &S.directions[i];
  let q = b - F.domeCenter.xyz;
  let uv = vec2f(dot(q, (*d).r.xyz), -dot(q, (*d).u.xyz)) / F.dome.x * .5 + .5;
  if (any(uv < vec2f(0)) || any(uv > vec2f(1))) {
    return 1;
  }
  let z = .5 + dot(q, (*d).f.xyz) / F.dome.y;
  return textureSampleCompareLevel(tDome, sCompare, uv + shift, i, z + .0012);
}

/**
 * Light on a plate from the sky, the ground and the things near by (irradiance / pi); a = open share.
 * It comes from 48 directions, each with a small shadow map. every = use only every n-th direction.
 */
fn sky_light(p: vec3f, n: vec3f, pixel: vec2f, every: i32) -> vec4f {
  let b = (F.focusInverse * vec4f(p + n * .035 * F.shadow.z, 1)).xyz;
  let away = abs(b - F.domeCenter.xyz);
  let reach = max(away.x, max(away.y, away.z)) / F.dome.x;
  let open = vec4f(surroundings(n, 5), 1);
  if (reach > 1.35) {
    return open;
  }
  let nb = normalize(rotate(F.focusInverse, n));
  let r = blue_noise(pixel);
  let soft = .0425 / F.dome.x * F.shadow.z;
  var light = vec3f(0);
  var free = 0.;
  var weight = 0.;
  for (var i = i32(r.w * f32(every)); i < 48; i += every) {
    let d = &S.directions[i];
    let c = dot(nb, (*d).f.xyz);
    if (c <= .01) {
      continue;
    }
    let v = sees_sky(i, b, vogel(f32(i % 7), 7, r.x + f32(i) * .137) * soft);
    light += c * mix(vec3f((*d).r.w, (*d).u.w, (*d).f.w), (*d).L.rgb, v);
    free += c * v;
    weight += c;
  }
  let near = vec4f(light, free) / max(weight, 1e-3);
  return mix(near, open, smoothstep(1.1, 1.35, reach));
}

/** Small corners, too fine for the maps above: looks at the depth of the last picture. */
fn corners(p: vec3f, n: vec3f, pixel: vec2f) -> f32 {
  let far = distance(p, F.camera.xyz);
  if (F.time.z < 2 || far > 40 || F.mode.x > .5) {
    return 1;
  }
  let r = blue_noise(pixel + 37);
  let radius = clamp(.09 * sqrt(max(far, .4)), .05, .55);
  let start = p + n * (.004 + far * .0012);
  let up = select(vec3f(0, 1, 0), vec3f(1, 0, 0), abs(n.y) > .8);
  let t = normalize(cross(up, n));
  let b = cross(n, t);
  var hidden = 0.;
  var weight = 0.;
  for (var i = 0.; i < 6; i += 1) {
    let a = (i + r.x) * 2.39996323;
    let u = (i + r.y) / 6;
    let flat = sqrt(1 - u * .85);
    let way = t * cos(a) * flat + b * sin(a) * flat + n * sqrt(u * .85 + .02);
    let q = F.viewProjPast * vec4f(start + way * radius * mix(.15, 1., fract(r.z + i * .618)), 1);
    if (q.w < .05) {
      continue;
    }
    let uv = to_uv(q.xy / q.w);
    if (any(uv < vec2f(0)) || any(uv > vec2f(1))) {
      continue;
    }
    let z = textureLoad(tPastDepth, vec2i(uv * F.size.xy), 0);
    let behind = q.w - F.camera.w / max(z, 1e-7);
    weight += 1;
    if (behind > .003 + far * .001) {
      hidden += 1 - smoothstep(radius * .8, radius * 2.2, behind);
    }
  }
  return 1 - .85 * hidden / max(weight, 1.);
}

// ------------------------------------------------------------------ surfaces

struct Surface {
  albedo: vec3f,
  normal: vec3f,
  rough: f32,
  metal: f32,
  f0: f32,  // mirrored share seen straight on, .04 for most things
  coat: f32,  // clear coat on top
  coatRough: f32,
  coatNormal: vec3f,
  emission: vec3f,
  through: vec3f,  // light that comes through from behind
  sheen: f32,  // the soft edge of cloth
  cavity: f32,  // 0 in small pits, 1 on top
  mirror: f32,  // 1 = a flat floor that uses the mirror picture
}

fn plain(albedo: vec3f, normal: vec3f, rough: f32, metal: f32) -> Surface {
  return Surface(albedo, normal, rough, metal, .04, 0, .1, normal, vec3f(0), vec3f(0), 0, 1, 0);
}

fn ggx(nh: f32, a: f32) -> f32 {
  let a2 = a * a;
  let d = nh * nh * (a2 - 1) + 1;
  return a2 / (PI * d * d);
}

fn smith(nl: f32, nv: f32, a: f32) -> f32 {
  let k = a * .5;
  return .25 / ((nl * (1 - k) + k) * (nv * (1 - k) + k));
}

/** Mirrored share of light that comes from everywhere (fit by Karis). */
fn split_sum(f0: vec3f, r: f32, nv: f32) -> vec3f {
  let q = r * vec4f(-1, -.0275, -.572, .022) + vec4f(1, .0425, 1.04, -.04);
  let a = min(q.x * q.x, exp2(-9.28 * nv)) * q.x + q.y;
  let b = vec2f(-1.04, 1.04) * a + q.zw;
  return f0 * b.x + b.y;
}

/** The outside of the object in focus does not see what is inside of it. */
var<private> EXTERIOR: bool = false;

/** What is seen along a mirrored ray: first the mirror picture (floors), then the things near the focus, then the sky. */
fn mirrored(p: vec3f, r: vec3f, rough: f32, floor_: f32) -> vec3f {
  let far = surroundings(r, rough * 5.);
  if (floor_ > .5 && F.mirror.y > .5 && F.mode.x < .5) {
    let m = p + r * (1. + distance(p, F.camera.xyz) * .2);
    let q = F.viewProjStill * vec4f(m.x, 2 * F.mirror.x - m.y, m.z, 1);
    if (q.w > .1) {
      let uv = to_uv(q.xy / q.w);
      let c = textureSampleLevel(tMirror, sLinear, clamp(uv, vec2f(.002), vec2f(.998)), min(rough * 7, 3.));
      return far * (1 - c.a) + c.rgb;
    }
  }
  if (EXTERIOR || F.probe.w < .5) {
    return far;
  }
  let own = (F.focusInverse * vec4f(p, 1)).xyz;
  let q = own - F.probe.xyz;
  let box = F.probeBox.xyz;
  // only the focus itself sees them, not the ground round it
  let away = abs(own - F.domeCenter.xyz) / box;
  let share = smoothstep(1.25, 1.02, max(away.x, max(away.y, away.z)));
  if (share <= 0) {
    return far;
  }
  let d = rotate(F.focusInverse, r);
  let t3 = (sign(d) * box - q) / select(d, vec3f(1e-4), abs(d) < vec3f(1e-4));
  let t = max(min(t3.x, min(t3.y, t3.z)), .2);
  let look = normalize(mix(d, normalize(q + d * t), .8));
  let c = textureSampleLevel(tProbe, sLinear, look, rough * 5.);
  return mix(far, c.rgb + far * (1 - c.a), share);
}

/** Light from one direction. E = its strength on a plate that faces it. */
fn direct(s: Surface, v: vec3f, E: vec3f, l: vec3f) -> vec3f {
  let nl = dot(s.normal, l);
  let h = normalize(v + l);
  let nv = max(dot(s.normal, v), .02);
  let vh = sat(dot(v, h));
  let f0 = mix(vec3f(s.f0), s.albedo, s.metal);
  var o = vec3f(0);
  if (nl > 0) {
    let a = max(s.rough * s.rough, .0025);
    let nh = sat(dot(s.normal, h));
    let f = f0 + (1 - f0) * pow(1 - vh, 5.);
    let diffuse = (1 - f) * (1 - s.metal) * s.albedo / PI;
    o += E * nl * (diffuse + min(ggx(nh, a) * smith(nl, nv, a), 900.) * f);
    o += E * nl * s.sheen * s.albedo * pow(1 - nh, 3.) * .35;
  } else {
    o += E * -nl * s.through / PI;
  }
  let cl = dot(s.coatNormal, l);
  if (s.coat > 0 && cl > 0) {
    let a = max(s.coatRough * s.coatRough, .0015);
    let f = .04 + .96 * pow(1 - vh, 5.);
    let shine = ggx(sat(dot(s.coatNormal, h)), a) * smith(cl, max(dot(s.coatNormal, v), .02), a);
    o = o * (1 - f * s.coat) + E * cl * s.coat * f * min(shine, 2500.);
  }
  return o;
}

/** How much of a mirrored lobe is hidden, from the open share of the half sphere (Lagarde). */
fn mirrored_open(nv: f32, open: f32, rough: f32) -> f32 {
  return sat(pow(nv + open, exp2(-16 * rough - 1)) - 1 + open);
}

/** All light on a surface. around: light of the surroundings on it, a = open share. sun: share of the sun. */
fn light(p: vec3f, s: Surface, v: vec3f, around: vec4f, sun: f32) -> vec3f {
  let nv = max(dot(s.normal, v), .02);
  let f0 = mix(vec3f(s.f0), s.albedo, s.metal);
  let open = around.a * s.cavity;
  var o = direct(s, v, S.sun.rgb * sun, F.sun.xyz);
  // light that bounces inside of a dent takes on more of its colour
  let bounced = s.albedo * (1 + .35 * s.albedo * (1 - open));
  o += bounced * (1 - s.metal) * around.rgb * s.cavity;
  o += s.through * surroundings(-s.normal, 5) * .8 * mix(.5, 1., around.a);
  let shine = mirrored(p, reflect(-v, s.normal), s.rough, s.mirror);
  o += split_sum(f0, s.rough, nv) * shine * mix(mirrored_open(nv, open, s.rough), 1., .15);
  o += s.albedo * around.rgb * s.sheen * pow(1 - nv, 3.) * .6;
  if (s.coat > 0) {
    let cv = max(dot(s.coatNormal, v), .02);
    let f = (.04 + .96 * pow(1 - cv, 5.)) * s.coat;
    let top = mirrored(p, reflect(-v, s.coatNormal), s.coatRough, s.mirror);
    o = o * (1 - f) + f * top * mix(mirrored_open(cv, open, s.coatRough), 1., .2);
  }
  for (var i = 0; i < 8; i++) {
    let lamp = &F.lamps[i];
    let reach = (*lamp).place.w;
    if (reach <= 0) {
      break;
    }
    let way = (*lamp).place.xyz - p;
    let far2 = dot(way, way);
    if (far2 > reach * reach) {
      continue;
    }
    let l = way / sqrt(far2);
    let cone = smoothstep((*lamp).aim.w, max((*lamp).color.w, (*lamp).aim.w + 1e-3), dot(-l, (*lamp).aim.xyz));
    if (cone <= 0) {
      continue;
    }
    let edge = sat(1 - far2 / (reach * reach));
    o += direct(s, v, (*lamp).color.rgb * cone * edge * edge / (far2 + .02), l);
  }
  return o + s.emission;
}

// ------------------------------------------------------------------ fine detail

// Layers of the texture array that detail.wgsl fills.
const SMOOTH = 0;
const GRIP = 1;
const CARBON = 2;
const BRUSHED = 3;
const WEAVE = 4;
const LEATHER = 5;
const FILM = 6;
const BRAID = 7;
const WOOD = 8;
const SKIN = 9;
const FOLDS = 10;
const GRIME = 11;
const FOAM = 12;
const DROPS = 13;
const SOIL = 14;
const ROCK = 15;
const PEBBLES = 16;
const SAND = 17;

struct Fine {
  normal: vec3f,
  height: f32,
  mask: f32,
}

/**
 * Detail laid on from three sides, so that no uv are needed. n: normal in the axes of p, it is bent by the
 * detail. dx, dy: how p changes from pixel to pixel. tile: size of the pattern in metres.
 */
fn three_sided(layer: i32, p: vec3f, n: vec3f, dx: vec3f, dy: vec3f, tile: f32, strength: f32) -> Fine {
  var w = pow(abs(n), vec3f(6));
  w /= w.x + w.y + w.z;
  let s = 1 / tile;
  var bend = vec3f(0);
  var height = 0.;
  var mask = 0.;
  if (w.x > .02) {
    let t = textureSampleGrad(tDetail, sRepeat, p.zy * s, layer, dx.zy * s, dy.zy * s);
    let m = (t.xy * 2 - 1) * strength;
    bend += w.x * vec3f(0, m.y, m.x);
    height += w.x * t.z;
    mask += w.x * t.w;
  }
  if (w.y > .02) {
    let t = textureSampleGrad(tDetail, sRepeat, p.xz * s, layer, dx.xz * s, dy.xz * s);
    let m = (t.xy * 2 - 1) * strength;
    bend += w.y * vec3f(m.x, 0, m.y);
    height += w.y * t.z;
    mask += w.y * t.w;
  }
  if (w.z > .02) {
    let t = textureSampleGrad(tDetail, sRepeat, p.xy * s, layer, dx.xy * s, dy.xy * s);
    let m = (t.xy * 2 - 1) * strength;
    bend += w.z * vec3f(m.x, m.y, 0);
    height += w.z * t.z;
    mask += w.z * t.w;
  }
  return Fine(normalize(n + bend), height, mask);
}

/** The four numbers of a layer as they are, laid on from three sides. */
fn three_sided_raw(layer: i32, p: vec3f, n: vec3f, dx: vec3f, dy: vec3f, tile: f32) -> vec4f {
  var w = pow(abs(n), vec3f(4));
  w /= w.x + w.y + w.z;
  let s = 1 / tile;
  return w.x * textureSampleGrad(tDetail, sRepeat, p.zy * s, layer, dx.zy * s, dy.zy * s)
      + w.y * textureSampleGrad(tDetail, sRepeat, p.xz * s, layer, dx.xz * s, dy.xz * s)
      + w.z * textureSampleGrad(tDetail, sRepeat, p.xy * s, layer, dx.xy * s, dy.xy * s);
}
