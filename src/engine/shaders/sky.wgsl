// The sky behind everything with sun, moon and stars, and the small things that face the camera: lines, spray,
// smoke, glowing points and rain.

struct SkyPoint {
  @builtin(position) clip: vec4f,
  @location(0) uv: vec2f,
}
struct SkyPixel {
  @location(0) color: vec4f,
  @location(1) motion: vec2f,
}

@vertex fn vs_sky(@builtin(vertex_index) i: u32) -> SkyPoint {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return SkyPoint(vec4f(p.x * 2 - 1, 1 - p.y * 2, 0, 1), p);
}

fn stars(d: vec3f, night: f32, pixel: f32) -> vec3f {
  let q = d * 180;
  let id = floor(q);
  let r = hash3(id + 3.7);
  if (r < .975) {
    return vec3f(0);
  }
  let r2 = hash3(id + 11.3);
  let shift = fract(vec3f(r * 40, r2 * 9, r2 * 37)) - .5;
  let away = length(fract(q) - .5 - shift * .6);
  let color = mix(vec3f(1, .82, .66), vec3f(.75, .86, 1), r2);
  let bright = .010 + .20 * pow(r2, 9.);
  return color * smoothstep(max(.13, pixel * .95), 0., away) * bright * night * smoothstep(0., .2, d.y);
}

@fragment fn fs_sky(i: SkyPoint) -> SkyPixel {
  let ndc = vec2f(i.uv.x * 2 - 1, 1 - i.uv.y * 2);
  let h = F.viewProjInverse * vec4f(ndc, 1, 1);
  let d = normalize(h.xyz / h.w - F.camera.xyz);
  let s = sky(d, 0);
  var c = s.rgb;
  let night = F.moon.w;
  let angle = acos(clamp(dot(d, F.sun.xyz), -1, 1));
  if (F.sun.w > .5) {
    let R = .00465;
    let limb = sqrt(max(1 - angle * angle / (R * R), 0.));
    c += F.sunLight.rgb * smoothstep(R * 1.06, R * .94, angle) * (.4 + .6 * limb) * 900 * pow(s.a, 3.)
        * step(-.002, d.y);
  }
  let pixel = length(fwidth(d)) * 180;
  if (night > .15 && d.y > 0) {
    c += stars(d, smoothstep(.4, .95, night), pixel) * s.a;
    let m = acos(clamp(dot(d, F.moon.xyz), -1, 1));
    let disc = smoothstep(.0050, .0044, m) * .8 + .0012 * exp(-m * 26);
    c += vec3f(.9, .92, 1.) * F.time.w * disc * s.a * night;
  }
  if (F.mirror.z > .5 && d.y < 0) {
    // no sea: plain land as far as the horizon
    let way = min(max(F.camera.y, 1.) / -d.y, 20000.);
    c = through_air(surroundings(normalize(vec3f(d.x, min(d.y, -.4), d.z)), 4), F.camera.xyz + d * way);
  }
  let now = F.viewProjStill * vec4f(d, 0);
  let before = F.viewProjPast * vec4f(d, 0);
  let motion = (now.xy / now.w - before.xy / max(before.w, 1e-3)) * vec2f(.5, -.5);
  return SkyPixel(vec4f(c, 1), motion);
}

// ------------------------------------------------------------------ small things

struct Dot {
  place: vec4f,  // where it is, half of its width
  to: vec4f,  // lines: the other end; kind
  color: vec4f,  // colour, strength
}
@group(1) @binding(0) var<storage, read> dots: array<Dot>;

const LINE = 0;
const SPRAY = 1;
const SMOKE = 2;
const GLOW = 3;

struct DotPoint {
  @builtin(position) clip: vec4f,
  @location(0) uv: vec2f,
  @location(1) @interpolate(flat) id: u32,
  @location(2) world: vec3f,
  @location(3) thin: f32,  // share of a pixel that a thin line covers
}

fn square(i: u32) -> vec2f {
  return array<vec2f, 6>(vec2f(-1, -1), vec2f(1, -1), vec2f(-1, 1), vec2f(-1, 1), vec2f(1, -1), vec2f(1, 1))[i];
}

/** Size of a pixel in metres at a distance. */
fn pixel_size(distance: f32) -> f32 {
  return distance * F.forward.w * 2 * F.size.w;
}

/** Corner of a line from a to b that always faces the camera; w = share of a pixel it covers. */
fn line_corner(a: vec3f, b: vec3f, half: f32, c: vec2f) -> vec4f {
  let p = select(a, b, c.y > 0);
  let side = normalize(cross(b - a, p - F.camera.xyz) + vec3f(1e-9));
  let width = max(half, pixel_size(distance(p, F.camera.xyz)) * .7);
  return vec4f(p + side * c.x * width, half / width);
}

@vertex fn vs_dot(@builtin(vertex_index) v: u32, @builtin(instance_index) id: u32) -> DotPoint {
  let b = dots[id];
  let c = square(v);
  var o: DotPoint;
  o.uv = c;
  o.id = id;
  o.thin = 1;
  if (i32(b.to.w) == LINE) {
    let p = line_corner(b.place.xyz, b.to.xyz, b.place.w, c);
    o.world = p.xyz;
    o.thin = p.w;
    o.clip = F.viewProj * vec4f(o.world, 1);
    return o;
  }
  let f = F.forward.xyz;
  let right = normalize(cross(f, vec3f(0, 1, 0)) + vec3f(1e-5, 0, 0));
  let up = cross(right, f);
  let far = dot(b.place.xyz - F.camera.xyz, f);
  // glowing points never get smaller than about two pixels, but fainter
  let half = max(b.place.w, select(0., pixel_size(max(far, .05)) * 1.2, i32(b.to.w) == GLOW));
  o.thin = b.place.w / max(half, 1e-6);
  o.world = b.place.xyz + (right * c.x + up * c.y) * half;
  o.clip = F.viewProj * vec4f(o.world, 1);
  if (far < .06) {
    o.clip = vec4f(2, 2, 2, 1);
  }
  return o;
}

/** Light on something thin and white that floats in the air. */
fn light_on_mist(world: vec3f) -> vec3f {
  let against = pow(sat(dot(normalize(world - F.camera.xyz), F.sun.xyz)), 4.);
  var c = S.sun.rgb * (.55 + 1.6 * against) + surroundings(vec3f(0, 1, 0), 5) * PI;
  for (var i = 0; i < 8; i++) {
    let lamp = &F.lamps[i];
    let reach = (*lamp).place.w;
    if (reach <= 0) {
      break;
    }
    let way = (*lamp).place.xyz - world;
    let far2 = dot(way, way);
    let l = way / sqrt(max(far2, 1e-6));
    let cone = smoothstep((*lamp).aim.w, max((*lamp).color.w, (*lamp).aim.w + 1e-3), dot(-l, (*lamp).aim.xyz));
    let edge = sat(1 - far2 / (reach * reach));
    c += (*lamp).color.rgb * cone * edge * edge / (far2 + .3) * .5;
  }
  return c / PI;
}

@fragment fn fs_dot(i: DotPoint) -> @location(0) vec4f {
  let b = dots[i.id];
  let r = length(i.uv);
  let strength = b.color.w;
  let turn = f32(i.id % 61u) * .37;
  let q = i.uv * .5 + turn;
  switch (i32(b.to.w)) {
    case LINE: {
      let a = i.thin * smoothstep(1., .7, abs(i.uv.x)) * strength;
      let c = b.color.rgb / PI * (S.sun.rgb * .6 + surroundings(vec3f(0, 1, 0), 5) * PI);
      return vec4f(c * a, a);
    }
    case SPRAY: {
      let fine = textureSample(tDetail, sRepeat, q * .55 + turn, FOAM);
      let large = textureSample(tDetail, sRepeat, q * .16 + turn * 1.7, FOAM);
      let m = sat(1 - r + (large.y - .55) * .9);
      let mist = m * m * .30 * smoothstep(.25, .8, large.x);
      let drops = smoothstep(.60, .74, fine.x * .5 + fine.z * .5) * smoothstep(.02, .55, m);
      let a = strength * sat(mist + drops * .85);
      return vec4f(b.color.rgb * .85 * light_on_mist(i.world) * a, a);
    }
    case SMOKE: {
      let n = textureSample(tDetail, sRepeat, q * .21 + turn * 1.3, GRIME);
      let n2 = textureSample(tDetail, sRepeat, q * .47 + turn, GRIME);
      let m = sat(1 - r * r + (n.x - .5) * 1.3 + (n2.z - .5) * .6);
      let a = strength * m * m * smoothstep(1., .55, r);
      return vec4f(b.color.rgb * light_on_mist(i.world) * a, a);
    }
    default: {
      let heart = smoothstep(.42, .12, r);
      let halo = pow(max(0., 1 - r), 2.6);
      let c = mix(b.color.rgb, vec3f(1), .38) * heart + b.color.rgb * halo * .30;
      return vec4f(c * strength * F.mode.z * i.thin * i.thin * 4, 0);
    }
  }
}

// ------------------------------------------------------------------ rain round the camera, made without any
// list

struct RainPoint {
  @builtin(position) clip: vec4f,
  @location(0) uv: vec2f,
  @location(1) @interpolate(flat) strength: f32,
}
const RAIN_BOX = vec3f(16, 10, 16);

@vertex fn vs_rain(@builtin(vertex_index) v: u32, @builtin(instance_index) id: u32) -> RainPoint {
  let n = f32(id);
  let r = vec3f(hash1(n * .731 + .3), hash1(n * .517 + 7.1), hash1(n * .377 + 3.9));
  let fall = vec3f(F.wind.x * F.sea.z * .75, -(7.5 + 2.5 * r.y), F.wind.y * F.sea.z * .75);
  // a box of drops that repeats itself moves along with the camera. x and z of the pattern stay with the world
  let world = F.camera.xyz + vec3f(F.pattern.x, 0, F.pattern.y);
  let p = r * RAIN_BOX + fall * F.time.x;
  let inBox = p - world - floor((p - world) / RAIN_BOX) * RAIN_BOX - RAIN_BOX * .5;
  let a = F.camera.xyz + inBox;
  let c = square(v);
  let q = line_corner(a, a + fall * .022, .0016, c);
  var o: RainPoint;
  o.uv = c;
  o.clip = F.viewProj * vec4f(q.xyz, 1);
  let d = length(inBox);
  o.strength = q.w * smoothstep(.5, 1.4, d) * smoothstep(8., 4., d);
  if (a.y < 0) {
    o.strength = 0;
  }
  return o;
}

@fragment fn fs_rain(i: RainPoint) -> @location(0) vec4f {
  let a = i.strength * .8 * smoothstep(1., .2, abs(i.uv.x)) * (1 - abs(i.uv.y));
  let c = surroundings(vec3f(0, 1, 0), 5) * 1.3 + S.sun.rgb * .06;
  return vec4f(c * a, a);
}
