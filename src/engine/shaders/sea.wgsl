// The water. Eleven long waves are worked out on the processor as well (water.ts), so that games can float
// things
// on them. Everything smaller comes from four patches of waves made in ocean.wgsl. What is too fine for a pixel
// is
// not lost: it makes the surface rougher, so the path of the sun gets wide far away.
@group(1) @binding(0) var tRandom: texture_2d<f32>;

/** Corners of the grid across and away from the camera, the same as in passes/water.ts. */
const ACROSS = 220.;
const AWAY = 280.;
/** Size in metres of the largest patch of waves. */
const LARGE = 233.;

struct SeaPoint {
  @builtin(position) clip: vec4f,
  @location(0) world: vec3f,
  @location(1) q: vec2f,  // the place before the waves moved it
  @location(2) now: vec3f,
  @location(3) before: vec3f,
}

// ------------------------------------------------------------------ where which wave counts

/** Four smooth noises that do not know of each other, one feature per unit. */
fn noise4(u: vec2f) -> vec4f {
  let b = floor(u);
  var f = u - b;
  f = f * f * f * (f * (f * 6 - 15) + 10);
  return textureSampleLevel(tRandom, sRepeat, (b + f + .5) / 64, 0);
}

/** Gusts run over the water as dark patches, -1..1.4 */
fn gust(p: vec2f) -> f32 {
  let a = (p + F.pattern.xy - F.wind.xy * F.time.x * F.sea.z * .6) / 90;
  let g = 1.15 * (noise4(a * .45).r * 2 - 1) + .55 * (noise4(a * 1.3 + vec2f(7.5, 3.5)).g * 2 - 1);
  return clamp(g * (.5 + F.wind.z * 3.5) + F.wind.w * .7, -1., 1.4);
}

/** A place in the pattern that stays with the water, however far the scene has moved. */
fn afloat(q: vec2f) -> vec2f {
  return q + F.pattern.xy;
}

/**
 * A real sea has short crests: each train of waves swells and fades in groups (x), and its crests bend and break
 * off (y, added to the phase). Close to the focus all waves stay as water.ts knows them.
 */
fn group(q: vec2f, k: f32, j: i32) -> vec2f {
  let size = select(select(8., 4., k > 2.2), 30., k < .75);
  let n = noise4(afloat(q) / size + f32(j) * vec2f(11.3, 23.7));
  let d = length(q - F.focusState.xy);
  let a = smoothstep(.12, .88, n.r);
  let bend = (n.g - .5) * 4.5;
  if (k < .75) {
    return vec2f(mix(1., mix(.30, 1.65, a), smoothstep(12., 45., d)), bend * smoothstep(14., 70., d));
  }
  let away = smoothstep(4., 24., d);
  return vec2f(mix(1., mix(.10, 1.95, a), away), bend * away);
}

/** Away from the focus the large patch takes over from the few long waves: x = share of these, y = of the patch. */
fn far_share(q: vec2f) -> vec2f {
  let a = mix(1., .34, smoothstep(12., 70., length(q - F.focusState.xy)));
  return vec2f(a, sqrt(1 - a * a));
}

/** Every patch is laid on twice, turned and in another size, so that its repeats never line up. */
fn large_turned(w: vec2f) -> vec2f {
  return vec2f(.9511 * w.x - .3090 * w.y, .3090 * w.x + .9511 * w.y) * .77 / LARGE;
}
fn large_back(v: vec2f) -> vec2f {
  return vec2f(.9511 * v.x + .3090 * v.y, -.3090 * v.x + .9511 * v.y);
}
fn large_share(w: vec2f) -> vec2f {
  let m = smoothstep(.36, .64, noise4(w / 83. + 5.5).a);
  return vec2f(1 - m, m) / sqrt((1 - m) * (1 - m) + m * m);
}
const TURN = array<vec4f, 3>(vec4f(.9455, .3256, .79, 0), vec4f(.8912, -.4536, 1.23, 0),
    vec4f(.8776, .4794, 1.31, 0));
fn small_turned(q: vec2f, l: i32) -> vec2f {
  let t = TURN[l];
  return vec2f(t.x * q.x - t.y * q.y, t.y * q.x + t.x * q.y) * t.z * F.patches[l].z;
}
fn small_back(v: vec2f, l: i32) -> vec2f {
  let t = TURN[l];
  return vec2f(t.x * v.x + t.y * v.y, -t.y * v.x + t.x * v.y);
}
fn small_share(q: vec2f, l: i32) -> vec2f {
  let m = smoothstep(.34, .66, noise4(afloat(q) * F.patches[l].z * 1.7 + f32(l) * 9.1).b);
  return vec2f(1 - m, m) / sqrt((1 - m) * (1 - m) + m * m);
}

/** Depth of the water in metres. */
fn water_depth(p: vec2f) -> f32 {
  return textureSampleLevel(tBed, sLinear, (p - F.bed.xy) * F.bed.zw, 0).r;
}

/** Waves get lower where the water is shallow. The same line is in water.ts. */
fn shoaling(depth: f32) -> f32 {
  return smoothstep(-.1, 1., depth / (1.6 * F.sea.y + .5));
}

// ------------------------------------------------------------------ the grid

@vertex fn vs(@builtin(vertex_index) i: u32) -> SeaPoint {
  let ix = f32(i % u32(ACROSS + 1));
  let iy = f32(i / u32(ACROSS + 1));
  // rows get farther apart with the distance, so that each has about the same height in the picture
  let a = F.fan.x + (ix / ACROSS * 2 - 1) * F.fan.y;
  let grow = exp(iy / AWAY * F.fan.w);
  let r = F.fan.z * (grow - 1);
  let step = max(F.fan.z * grow * F.fan.w / AWAY, r * F.fan.y * 2 / ACROSS);
  let q = F.camera.xz + r * vec2f(sin(a), -cos(a));
  let share = far_share(q);
  var shift = vec3f(0);
  for (var j = 0; j < 11; j++) {
    let w = F.waves[j];
    let fade = 1 - smoothstep(.45, 1.5, w.z * step);
    if (w.w == 0 || fade <= 0) {
      continue;
    }
    let g = group(q, w.z, j);
    let phase = w.z * dot(w.xy, q) + F.phases[j / 4][j % 4] + g.y;
    let size = w.w * g.x * fade * select(share.x, 1., w.z < .1);
    shift += vec3f(w.x * cos(phase) * .55, sin(phase), w.y * cos(phase) * .55) * size;
  }
  let largeFade = sat(1.35 - step / 2.4) * share.y;
  if (largeFade > .01) {
    let w = afloat(q);
    let m = large_share(w);
    let d = textureSampleLevel(tWaveShift, sRepeat, w / LARGE, 3, 0).xyz * m.x;
    let e = textureSampleLevel(tWaveShift, sRepeat, large_turned(w), 3, 0).xyz * m.y / .77;
    let back = large_back(e.xz);
    shift += (d + vec3f(back.x, e.y, back.y)) * largeFade;
  }
  for (var l = 0; l < 2; l++) {
    let fade = sat(1.25 - step / select(.75, .14, l == 1));
    if (fade > 0) {
      let m = small_share(q, l);
      let d = textureSampleLevel(tWaveShift, sRepeat, q * F.patches[l].z + F.patches[l].xy, l, 0).xyz * m.x;
      let e = textureSampleLevel(tWaveShift, sRepeat, small_turned(afloat(q), l), l, 0).xyz * m.y / TURN[l].z;
      let back = small_back(e.xz, l);
      shift += (d + vec3f(back.x, e.y, back.y)) * fade;
    }
  }
  let p = vec3f(q.x, 0, q.y) + shift * shoaling(water_depth(q));
  var o: SeaPoint;
  o.world = p;
  o.q = q;
  o.clip = F.viewProj * vec4f(p, 1);
  o.now = (F.viewProjStill * vec4f(p, 1)).xyw;
  o.before = (F.viewProjPast * vec4f(p, 1)).xyw;
  return o;
}

/** 1 = this place is inside of something that keeps water out. */
fn kept_dry(p: vec3f, shift: vec2f) -> f32 {
  if (F.dry.x <= 0) {
    return 0;
  }
  let b = (F.focusInverse * vec4f(p, 1)).xyz;
  let uv = vec2f((b.x + shift.x) / F.dry.y, (b.z + shift.y) / F.dry.x) * .5 + .5;
  if (any(uv < vec2f(0)) || any(uv > vec2f(1))) {
    return 0;
  }
  return 1 - textureSampleCompareLevel(tDry, sCompare, uv, 0, (F.dry.z + F.dry.w - b.y) / F.dry.w);
}

// ------------------------------------------------------------------ the picture of the water

struct SeaPixel {
  @location(0) color: vec4f,
  @location(1) motion: vec2f,
}

/** What the slopes of all waves add up to. */
struct Slopes {
  slope: vec2f,
  lost: f32,  // slopes too fine for the pixel, as a variance
  crest: f32,  // how sharp the crest is here
  behind: f32,  // the same just behind the crest, where old foam lies
  white: f32,  // foam that the large patch carries
  foam: f32,  // foam of the small patches
}

fn gather_slopes(q: vec2f, qx: vec2f, qy: vec2f, distance: f32, ripple: f32) -> Slopes {
  var o = Slopes(vec2f(0), 0, 0, 0, 0, 0);
  let pixel = max(length(qx), length(qy));
  let share = far_share(q);
  for (var j = 0; j < 11; j++) {
    let w = F.waves[j];
    if (w.w == 0) {
      continue;
    }
    let g = group(q, w.z, j);
    let phase = w.z * dot(w.xy, q) + F.phases[j / 4][j % 4] + g.y;
    let steep = w.w * w.z * g.x * select(share.x, 1., w.z < .1);
    let kept = exp(-w.z * w.z * pixel * pixel * .35);
    o.slope += w.xy * steep * cos(phase) * kept;
    o.lost += steep * steep * .5 * (1 - kept * kept);
    let near = exp(-distance * w.z * .011);
    o.crest += steep * sin(phase) * near;
    o.behind += steep * sin(phase + 1.05) * near;
  }
  {
    let w = afloat(q);
    let m = large_share(w);
    let a = textureSampleGrad(tWaveSlope, sRepeat, w / LARGE, 3, qx / LARGE, qy / LARGE);
    let b = textureSampleGrad(tWaveSlope, sRepeat, large_turned(w), 3, large_turned(qx), large_turned(qy));
    let s = (a.xy * m.x + large_back(b.xy) * m.y) * share.y;
    let m2 = m * m;
    let sum = m2.x + m2.y;
    o.slope += s;
    o.lost += max((a.w * m2.x + b.w * m2.y) / sum * share.y * share.y - dot(s, s), 0.) * .5;
    o.white = mix(a.z, b.z, m2.y / sum) * share.y;
  }
  let calmer = mix(1., .55, smoothstep(600., 6000., distance));
  for (var l = 0; l < 3; l++) {
    let s = F.patches[l].z;
    let g0 = textureSampleGrad(tWaveSlope, sRepeat, q * s + F.patches[l].xy, l, qx * s, qy * s);
    var g = g0;
    if (l < 2) {
      let m = small_share(q, l);
      let g1 = textureSampleGrad(tWaveSlope, sRepeat, small_turned(afloat(q), l), l, small_turned(qx, l),
          small_turned(qy, l));
      let m2 = m * m;
      g = vec4f(g0.xy * m.x + small_back(g1.xy, l) * m.y, (g0.zw * m2.x + g1.zw * m2.y) / (m2.x + m2.y));
    }
    let k = ripple * select(1., .85, l == 0);
    let c = select(1., calmer, l == 0);
    o.slope += g.xy * k * c;
    o.lost += max(g.w - dot(g.xy, g.xy) * c * c, 0.) * k * k;
    o.foam += g.z * array<f32, 3>(1., .55, .0)[l];
  }
  if (distance < 60) {
    let s = 1.7 * F.patches[2].z;
    let g = textureSampleGrad(tWaveSlope, sRepeat, q.yx * vec2f(1, -1) * s + F.patches[2].yx, 2, qx.yx * s,
        qy.yx * s);
    o.slope += vec2f(-g.y, g.x) * ripple * .4 * sat(1 - distance / 60);
  }
  return o;
}

/** Rings where drops fall. */
fn rain_rings(q: vec2f, distance: f32) -> vec2f {
  var slope = vec2f(0);
  if (F.air.w < .02 || distance > 40) {
    return slope;
  }
  let t = F.time.x * 1.7;
  for (var r = 0; r < 2; r++) {
    let c = afloat(q) * (5. + 2 * f32(r)) + f32(r) * 7.3;
    let id = floor(c);
    let rn = vec2f(hash1(dot(id, vec2f(1.7, 9.2)) % 1013.), hash1(dot(id, vec2f(4.1, 3.3)) % 1013.));
    let age = fract(t + rn.x * 7);
    let d = fract(c) - .5 - (rn - .5) * .5;
    let far = length(d);
    let ring = sin((far - age * .45) * 60) * exp(-abs(far - age * .45) * 26);
    slope += d / max(far, .02) * ring * (1 - age) * step(rn.y, F.air.w) * .5 * sat(1 - distance / 40);
  }
  return slope;
}

/** The sand under shallow water with the bright net of light on it, as seen through the water. */
fn sea_floor(p: vec3f, v: vec3f, n: vec3f, depth: f32, sun: vec3f, skyLight: vec3f) -> vec3f {
  let b = afloat(p.xz) - v.xz / max(v.y, .28) * depth * .7 + n.xz * depth * .45;
  let blur = clamp(log2(1 + depth * 2), 0., 6.);
  let large = textureSampleLevel(tDetail, sRepeat, b / 13.7, SOIL, blur).xz;
  let small = textureSampleLevel(tDetail, sRepeat, b.yx / 2.9, SOIL, blur * .7).x;
  let sand = vec3f(.40, .325, .225) * mix(.72, 1.16, large.x) * mix(.82, 1.12, small);
  let t = F.time.x;
  let level = 1 + depth * .5;
  let web1 = textureSampleLevel(tDetail, sRepeat, b / 2.3 + vec2f(t * .021, t * .013), FOAM, level).x;
  let web2 = textureSampleLevel(tDetail, sRepeat, b.yx / 3.1 - vec2f(t * .017, t * -.019), FOAM, level).x;
  let net = pow(min(web1, web2) * 1.65, 4.) * smoothstep(.05, .7, depth) * exp(-depth * .22);
  return sand / PI * (sun * (.62 + net) + skyLight);
}

@fragment fn fs(i: SeaPoint) -> SeaPixel {
  let p = i.world;
  let q = i.q;
  let toCamera = F.camera.xyz - p;
  let distance = length(toCamera);
  let v = toCamera / distance;
  let qx = dpdx(q);
  let qy = dpdy(q);
  let inside = kept_dry(p, vec2f(0));
  if (inside > .5) {
    discard;
  }
  let depth = water_depth(p.xz);
  if (depth < -1.5) {
    discard;
  }
  let calm = shoaling(depth);
  let here = weather_at(p.xz);  // rain in y, gusts in z
  let squall = gust(p.xz) + 1.35 * here.z * smoothstep(0., .25, here.z);

  // foam trails: the water is flattened and full of bubbles
  var trail = vec4f(0);
  let trailUv = (p.xz - F.wake.xy) * F.wake.z + .5;
  if (all(trailUv > vec2f(0)) && all(trailUv < vec2f(1))) {
    let w = afloat(q);
    let a = textureSampleLevel(tDetail, sRepeat, w / 2.7, FOAM, 0.).xy;
    let b = textureSampleLevel(tDetail, sRepeat, w.yx / 9.1, FOAM, 0.).xy;
    trail = textureSampleLevel(tWake, sLinear, trailUv + ((a - .5) * .35 + (b - .5) * .7) * F.wake.z, 0);
  }

  let ripple = F.sea.x * (1 + .75 * squall) * (1 - .45 * sat(trail.g)) * (1 - .35 * here.y);
  let w = gather_slopes(q, qx, qy, distance, ripple);
  let slope = w.slope * mix(.30, 1., calm) + rain_rings(q, distance);
  let lost = w.lost * mix(.3, 1., calm) + .010 * here.y;

  var n = normalize(vec3f(-slope.x, 1, -slope.y));
  let away = dot(n, v);
  if (away < .02) {
    n = normalize(n + v * (.02 - away) * 1.05);
  }
  let nv = max(dot(n, v), .015);
  let variance = clamp(lost + .00035, .0003, .12);
  let sigma = sqrt(variance);
  // mirrored share of rough water (Bruneton 2010)
  let fresnel = .02 + .98 * pow(1 - nv, 5 * exp(-2.69 * sigma)) / (1 + 22.7 * pow(sigma, 1.5));

  // mirrored sky: for a rough surface the mean mirrored ray points higher than that of a flat mirror
  var r = reflect(-v, n);
  r = normalize(vec3f(r.x, abs(r.y) + sigma * 1.1 * pow(1 - nv, 2.) + .004, r.z));
  var reflection = sky(r, clamp(log2(1 + sigma * 42), 0., 6.)).rgb;
  if (F.mirror.y > .5 && abs(F.mirror.x) < .01 && distance < 600) {
    let m = p + r * (2.5 + distance * .22);
    let c = F.viewProjStill * vec4f(m.x, -m.y, m.z, 1);
    let uv = to_uv(c.xy / max(c.w, .1));
    let edge = min(min(uv.x, 1 - uv.x), min(uv.y, 1 - uv.y));
    if (c.w > .1 && edge > -.02) {
      let t = textureSampleLevel(tMirror, sLinear, clamp(uv, vec2f(.002), vec2f(.998)),
          clamp(sigma * 12, 0., 3.));
      reflection = reflection * (1 - t.a) + t.rgb;
    }
  }

  // the water itself: light that comes back from it, and from the sand where it is shallow
  let shade = sun_shadow(p, vec3f(0, 1, 0), i.clip.xy, 4);
  let clouds = cloud_shade(p);
  let sun = F.sunLight.rgb * clouds * shade;
  let skyLight = surroundings(vec3f(0, 1, 0), 5) * PI;
  let down = skyLight + sun * max(F.sun.y, 0.) * .96;
  let murk = F.waterColor.w;
  let deep = mix(max(depth, .02), 40., smoothstep(400., 2500., distance));
  let absorbed = vec3f(.46, .085, .062) * (1 + murk * 7);
  let seen = exp(-deep * (1 + 1 / max(v.y * .6 + .45, .5)) * absorbed);
  var body = F.waterColor.rgb * down;
  body = mix(body, vec3f(.030, .034, .035) * down, .55 * here.y);
  if (deep < 14) {
    body = mix(body, sea_floor(p, v, n, deep, sun * max(F.sun.y, 0.), skyLight), seen);
  }
  // light that shines through the thin crests of waves
  let crest = sat(p.y / (F.sea.y + .12) * .55 + .25);
  let against = pow(sat(dot(v, -normalize(vec3f(F.sun.x, -.25, F.sun.z)))), 3.);
  let glow = crest * crest * (against * .75 + .06) * sat(F.sun.y * 3) * mix(.4, 1., shade) * (.4 + .6 * nv);
  body += F.waterColor.rgb * vec3f(5, 6, 4) * F.sunLight.rgb * clouds * glow;
  var c = body * (1 - fresnel) + reflection * fresnel;

  // the glitter of the sun
  let l = F.sun.xyz;
  if (l.y > -.01) {
    let h = normalize(l + v);
    let nh = max(dot(n, h), 1e-3);
    let a = sqrt(2 * variance);
    let tan2 = (1 - nh * nh) / (nh * nh);
    let lobe = exp(-tan2 / (a * a)) / (PI * a * a * nh * nh * nh * nh);
    let hidden = 1 / (1 + .5 * a * (sqrt(1 - nv * nv) / nv));
    let f = .02 + .98 * pow(1 - sat(dot(v, h)), 5.);
    c += min(sun * lobe * f * hidden / (4 * max(nv, .05)), vec3f(260.)) * step(1e-4, dot(n, l));
  }
  // lamps on the water
  for (var k = 0; k < 8; k++) {
    let lamp = F.lamps[k];
    if (lamp.place.w <= 0) {
      break;
    }
    let way = lamp.place.xyz - p;
    let far2 = dot(way, way);
    if (far2 > lamp.place.w * lamp.place.w) {
      continue;
    }
    let toLamp = way / sqrt(far2);
    let cone = smoothstep(lamp.aim.w, max(lamp.color.w, lamp.aim.w + 1e-3), dot(-toLamp, lamp.aim.xyz));
    let h = normalize(toLamp + v);
    let nh = max(dot(n, h), 1e-3);
    let a = sqrt(2 * variance) + .02;
    let lobe = exp(-(1 - nh * nh) / (nh * nh) / (a * a)) / (PI * a * a * nh * nh * nh * nh);
    let edge = sat(1 - far2 / (lamp.place.w * lamp.place.w));
    let f = .02 + .98 * pow(1 - sat(dot(v, h)), 5.);
    let E = lamp.color.rgb * cone * edge * edge / (far2 + .02);
    c += min(E * lobe * f / (4 * max(nv, .05)), vec3f(40.)) + E * max(toLamp.y, 0.) * F.waterColor.rgb / PI;
  }

  // foam: breaking crests, trails, round things that float, on the beach
  let spot = afloat(q);
  let f1 = textureSampleGrad(tDetail, sRepeat, spot / 3.1, FOAM, qx / 3.1, qy / 3.1);
  let f2 = textureSampleGrad(tDetail, sRepeat, spot.yx / .83, FOAM, qx.yx / .83, qy.yx / .83);
  let f3 = textureSampleGrad(tDetail, sRepeat, spot / 17., FOAM, qx / 17., qy / 17.);
  let cover = foam_cover(p, q, w, squall, depth, distance, inside, trail, f1, f2, f3);
  let pattern = f1.x * .55 + f2.x * .45 + .10 * (f1.z - .5);
  let k = sat(cover);
  let solid = k * smoothstep(1 - k * 1.05, 1.22 - k * .75, pattern + k * .16);
  let thin = sat(trail.g * .35 + w.foam * .12) * f1.y * .22;
  let foam = sat(solid + thin);
  if (foam > .003) {
    let fn_ = normalize(n + vec3f(f1.x - .5, 0, f2.x - .5) * .7);
    let white = vec3f(.80, .83, .84) * mix(.62, 1.03, f2.z) / PI
        * (sun * max(dot(fn_, l), 0.) + skyLight * .95);
    c = mix(c, white, foam * .94);
  }

  let step = (i.now.xy / i.now.z - i.before.xy / max(i.before.z, 1e-3)) * vec2f(.5, -.5);
  return SeaPixel(vec4f(through_air(c, p), 1), step);
}

/** How much of the water is white here. */
fn foam_cover(p: vec3f, q: vec2f, w: Slopes, squall: f32, depth: f32, distance: f32, inside: f32, trail: vec4f,
    f1: vec4f, f2: vec4f, f3: vec4f) -> f32 {
  let spot = afloat(q);
  let speed = F.sea.z;
  let share = far_share(q);
  // Breaking crests, no two alike. Large and small noise decides which crest breaks and how wide. The crest
  // itself
  // is dense and torn at the edge; behind it the foam thins out into a net and fades.
  let r1 = noise4(spot / 7.3 + 3.1);
  let r2 = noise4(spot / 31. + 17.7);
  let luck = (r1.r - .5) + (r1.b - .5) * .5 + (r2.g - .5) * 1.5;
  let scale = 1 / (.125 + .02 * F.sea.y);
  let push = squall * .45 + (speed - 9) * .075 + luck;
  let blow = smoothstep(5., 9., speed);
  let active_ = smoothstep(.95, 1.55, w.crest * scale + push) * blow;
  let old = smoothstep(.70, 1.9, w.behind * scale + push) * blow * (1 - active_);
  let torn = f3.y * .34 + f1.y * .30 + f2.y * .20 + r1.a * .16;
  let near = active_ * .80 * smoothstep(.40 - .16 * active_, .62, torn)
      + old * .40 * smoothstep(.44, .72, torn);
  // farther out the foam is born where a crest of the large patch is squeezed, stays on the water and thins out
  let white = w.white * blow;
  let tears = mix(smoothstep(.42, .70, torn), smoothstep(.22, .55, torn), smoothstep(.45, 1., white));
  let far = smoothstep(.06, .70, white) * tears * .84;
  var cover = max(near * (1 - share.y * .8), far) + sat(w.foam) * F.sea.w * (.35 + 1.1 * r1.g * r2.r);

  // from about force 6 the foam is drawn out into streaks along the wind
  if (speed > 10.5) {
    let d = F.wind.xy;
    let side = vec2f(-d.y, d.x);
    let m = vec2f(1 / 46., 1 / 5.2);
    let bent = spot + side * (r2.a - .5) * 6.;
    let t = textureSampleLevel(tDetail, sRepeat, vec2f(dot(bent, d), dot(bent, side)) * m, FOAM,
        log2(1 + distance * .02));
    let streak = smoothstep(.52, .80, t.y + (r2.b - .5) * .35) * smoothstep(10.5, 19., speed);
    cover = max(cover, streak * .42 * smoothstep(.30, .62, torn));
  }
  // small waves that run up the beach: lines of foam that come and go
  if (depth < 1.6) {
    let run = f32(F.time.x) * .11 + noise4(spot / 23.).r * 2.2;
    let line = pow(.5 + .5 * sin((depth * 2.4 + run) * 2 * PI), 5.);
    let edge = smoothstep(.22, .02, depth);
    let strength = mix(.35, 1., sat(F.sea.y * 1.4)) * mix(1., .2, smoothstep(900., 5000., distance));
    cover += (line * smoothstep(1.5, .15, depth) * .55 + edge * .55) * strength
        * smoothstep(.34, .60, f1.y * .5 + f3.y * .5);
  }
  // round things that float and move
  if (F.dry.x > 0 && (inside > 0 || distance < 60)) {
    var hug = 0.;
    for (var k = 0; k < 6; k++) {
      let a = f32(k) * 1.0472 + .5;
      hug = max(hug, kept_dry(p, vec2f(cos(a), sin(a)) * (.10 + .20 * f2.y)));
    }
    let run = sat(F.focusState.w / 3.2);
    cover += hug * run * .62 * smoothstep(.30, .60, f2.y + .25 * run);
  }
  return max(cover, trail.r * .80);
}

// ------------------------------------------------------------------ foam trails, seen from above

struct TrailCorner {
  @location(0) position: vec3f,
  @location(1) across: vec3f,  // -1..1 across the trail, way along it, strength
}
struct TrailPoint {
  @builtin(position) clip: vec4f,
  @location(0) across: vec3f,
  @location(1) world: vec2f,
}

@vertex fn vs_trail(v: TrailCorner) -> TrailPoint {
  let u = (v.position.xz - F.wake.xy) * F.wake.z * 2;
  return TrailPoint(vec4f(u.x, -u.y, .5, 1), v.across, v.position.xz);
}

@fragment fn fs_trail(i: TrailPoint) -> @location(0) vec4f {
  let side = abs(i.across.x);
  let strength = i.across.z;
  let q = afloat(i.world);
  let n = textureSampleLevel(tDetail, sRepeat, q / 4.3, FOAM, 0.).y * .6
      + textureSampleLevel(tDetail, sRepeat, q / 1.3, FOAM, 0.).y * .4;
  let edge = smoothstep(1., .80, side) * (.45 + .70 * smoothstep(.40, .86, side));
  let foam = strength * edge * smoothstep(.36, .62, n + .20 * strength);
  return vec4f(foam * 1.15, strength * smoothstep(1., .55, side), 0, 1);
}
