// Everything that is made of triangles. Each kind of material has a function of its own below; the numbers of
// the
// kinds are the order of KINDS in materials.ts.

struct Object {
  model: mat4x4f,
  past: mat4x4f,
  color: vec4f,  // colour, opacity
  emissive: vec4f,  // light of its own, strength of the normal map
  base: vec4f,  // roughness, metalness, clear coat, roughness of the clear coat
  surface: vec4f,  // kind, size of the detail, wear, dirt
  extra: vec4f,  // sheen, translucency, how much water it takes in, how wet it always is
  special: vec4f,  // numbers of the kind
  maps: vec4f,  // flags, alpha test, strength of the occlusion map, index of refraction
  uvMap: vec4f,  // repeat, offset of the maps
}
struct Instance {
  model: mat4x4f,
  color: vec4f,
}
struct Instances {
  object: vec4u,
  list: array<Instance>,
}
@group(1) @binding(0) var<storage, read> objects: array<Object>;
@group(2) @binding(0) var tColor: texture_2d<f32>;
@group(2) @binding(1) var<storage, read> instances: Instances;
@group(2) @binding(2) var tNormal: texture_2d<f32>;
@group(2) @binding(3) var tOrm: texture_2d<f32>;
@group(2) @binding(4) var tEmissive: texture_2d<f32>;

const FLAG_EXTERIOR = 1u;
const FLAG_MIRROR = 2u;
const FLAG_COLOR_MAP = 4u;
const FLAG_NORMAL_MAP = 8u;
const FLAG_ORM_MAP = 16u;
const FLAG_EMISSIVE_MAP = 32u;
const FLAG_SKINNED = 64u;
const FLAG_CLAMP = 128u;
const FLAG_OCCLUSION = 256u;

/** Side pictures (mirror, reflections near the focus) are drawn with less work. */
override SIDE: bool = false;

// ------------------------------------------------------------------ corners of the triangles

struct Corner {
  @location(0) position: vec3f,
  @location(1) normal: vec3f,
  @location(2) past: vec3f,
  @location(3) color: vec3f,
  @location(4) uv: vec2f,
  @location(5) rest: vec3f,
}
struct Between {
  @builtin(position) clip: vec4f,
  @location(0) world: vec3f,
  @location(1) normal: vec3f,
  @location(2) local: vec3f,  // place on the object in metres: the fine detail sticks to it
  @location(3) localNormal: vec3f,
  @location(4) color: vec3f,
  @location(5) uv: vec2f,
  @location(6) @interpolate(flat) id: u32,
  @location(7) now: vec3f,
  @location(8) before: vec3f,
  @location(9) @interpolate(flat) axisX: vec3f,
  @location(10) @interpolate(flat) axisY: vec3f,
}
struct Pixel {
  @location(0) color: vec4f,
  @location(1) motion: vec2f,
}

/** Turns a normal, also when the object is stretched. */
fn turn_normal(m: mat4x4f, n: vec3f) -> vec3f {
  let a = m[0].xyz;
  let b = m[1].xyz;
  let c = m[2].xyz;
  return cross(b, c) * n.x + cross(c, a) * n.y + cross(a, b) * n.z;
}

fn corner(v: Corner, m: mat4x4f, past: mat4x4f, id: u32, color: vec3f, shift: vec3f) -> Between {
  var o: Between;
  let w = m * vec4f(v.position, 1);
  let size = vec3f(length(m[0].xyz), length(m[1].xyz), length(m[2].xyz));
  o.world = w.xyz;
  o.clip = F.viewProj * w;
  o.normal = turn_normal(m, v.normal);
  o.local = v.rest * size + shift;
  o.localNormal = v.normal / size;
  o.color = v.color * color;
  o.uv = v.uv;
  o.id = id;
  o.now = (F.viewProjStill * w).xyw;
  o.before = (F.viewProjPast * (past * vec4f(v.past, 1))).xyw;
  o.axisX = m[0].xyz / size.x;
  o.axisY = m[1].xyz / size.y;
  return o;
}

@vertex fn vs(v: Corner, @builtin(instance_index) id: u32) -> Between {
  return corner(v, objects[id].model, objects[id].past, id, vec3f(1), vec3f(0));
}

@vertex fn vs_many(v: Corner, @builtin(instance_index) k: u32) -> Between {
  let id = instances.object.x;
  let i = &instances.list[k];
  // every copy gets another part of the pattern
  let shift = vec3f(f32(k % 97u) * 1.7, f32(k % 13u) * .9, f32(k % 89u) * 2.3);
  return corner(v, objects[id].model * (*i).model, objects[id].past * (*i).model, id, (*i).color.rgb, shift);
}

@vertex fn depth(@location(0) p: vec3f, @builtin(instance_index) id: u32) -> @builtin(position) vec4f {
  return F.viewProj * (objects[id].model * vec4f(p, 1));
}

@vertex fn depth_many(@location(0) p: vec3f, @builtin(instance_index) k: u32) -> @builtin(position) vec4f {
  return F.viewProj * (objects[instances.object.x].model * (instances.list[k].model * vec4f(p, 1)));
}

// ------------------------------------------------------------------ the point that is drawn

struct Point {
  world: vec3f,
  view: vec3f,  // to the camera
  normal: vec3f,  // of the triangles, on the side of the camera
  local: vec3f,
  localNormal: vec3f,
  dx: vec3f,  // how `local` changes from pixel to pixel
  dy: vec3f,
  near: f32,  // 1 close up, 0 where millimetres are smaller than a pixel
  distance: f32,
  uv: vec2f,
  coarse: vec4f,  // stains, about 2 m large
  fine: vec4f,  // stains, about 40 cm large
  axisX: vec3f,
  axisY: vec3f,
}
var<private> P: Point;
var<private> flags: u32;

fn has(flag: u32) -> bool {
  return (flags & flag) != 0;
}

/** A normal from the axes of the object to the world. */
fn to_world(n: vec3f) -> vec3f {
  if (!has(FLAG_SKINNED)) {
    return normalize(P.axisX * n.x + P.axisY * n.y + cross(P.axisX, P.axisY) * n.z);
  }
  // bones have bent the object: carry only the change of the normal over, along the surface as it is now
  let d = n - P.localNormal;
  let e = cross(dpdy(P.world), P.normal);
  let h = cross(P.normal, dpdx(P.world));
  let t = e * P.dx.x + h * P.dy.x;
  let b = e * P.dx.y + h * P.dy.y;
  let z = e * P.dx.z + h * P.dy.z;
  let largest = max(dot(t, t), max(dot(b, b), dot(z, z)));
  return normalize(P.normal + (t * d.x + b * d.y + z * d.z) * inverseSqrt(max(largest, 1e-14)));
}

fn detail(layer: i32, tile: f32, strength: f32) -> Fine {
  return three_sided(layer, P.local, P.localNormal, P.dx, P.dy, tile, strength);
}

fn masks(layer: i32, tile: f32) -> vec4f {
  return three_sided_raw(layer, P.local, P.localNormal, P.dx, P.dy, tile);
}

/** Changes the order of the axes so that a pattern runs along another one. */
fn along(v: vec3f, axis: f32) -> vec3f {
  return select(select(v.yxz, v, axis > .5 && axis < 1.5), v.zyx, axis < .5);
}

// ------------------------------------------------------------------ the materials

/** Colour under clear lacquer, with metal flakes if wanted. */
fn paint(s: ptr<function, Surface>, o: Object) {
  let wear = o.surface.z;
  let wave = detail(SMOOTH, .33 * o.surface.y, .8 + wear);
  (*s).coatNormal = to_world(normalize(wave.normal + (P.fine.xyz - .5) * .004));
  let swirl = wave.mask * wave.mask * P.near;
  (*s).coatRough += wear * (.12 * sat(P.coarse.x * 1.1 - .2) + .12 * swirl);
  let flakes = o.special.x;
  if (flakes > 0) {
    let cell = floor(P.local * 1900 / o.surface.y);
    let r = vec3f(hash3(cell), hash3(cell + 17.3), hash3(cell + 41.9)) - .5;
    (*s).normal = normalize((*s).normal + r * .55 * flakes * P.near);
    (*s).metal = flakes * .75;
    (*s).rough = mix((*s).rough, .34, flakes);
    (*s).albedo *= 1 + flakes * .35;
  }
}

fn plastic(s: ptr<function, Surface>, o: Object) {
  let f = detail(LEATHER, .022 * o.surface.y, .5 * o.special.x);
  (*s).normal = to_world(f.normal);
  (*s).albedo *= mix(1., mix(.86, 1.05, f.height), o.special.x);
  (*s).rough += .12 * (P.fine.x - .5) + o.surface.z * .15 * (P.coarse.x - .5);
}

fn wood(s: ptr<function, Surface>, o: Object) {
  let axis = o.special.x;
  let f = three_sided(WOOD, along(P.local, axis), along(P.localNormal, axis), along(P.dx, axis),
      along(P.dy, axis), .42 * o.surface.y, .8);
  // the three cases of along() undo themselves when applied twice
  (*s).normal = to_world(along(f.normal, axis));
  let wear = o.surface.z;
  (*s).albedo *= mix(vec3f(.60, .48, .40), vec3f(1.20, 1.13, 1.05), f.mask);
  // sun and salt turn old wood grey
  let grey = vec3f(luminance((*s).albedo)) * vec3f(1.12, 1.08, 1.02);
  (*s).albedo = mix((*s).albedo, grey, wear * .75 * smoothstep(.2, .8, P.coarse.x + .2));
  (*s).rough += .10 * (f.mask - .5);
  (*s).cavity = mix(1., mix(.72, 1., f.height), P.near);
  if ((*s).coat > 0) {
    (*s).coatNormal = to_world(detail(SMOOTH, .4, 1.4).normal);
    (*s).coatRough += .16 * wear * sat(P.coarse.x * 1.3 - .4);
  }
}

fn metal(s: ptr<function, Surface>, o: Object) {
  let brushed = o.special.x;
  let wear = o.surface.z;
  let f = detail(BRUSHED, .24 * o.surface.y, .2 + 1.2 * brushed);
  (*s).normal = to_world(f.normal);
  (*s).albedo *= mix(.88, 1.03, f.mask);
  (*s).rough += .16 * wear * sat(P.fine.x * 1.3 - .5) + .06 * brushed * f.mask + .10 * wear * P.coarse.x;
  let rust = sat(P.coarse.y * 2.2 - 1.75 + wear) * sat(P.fine.w * 2 - 1.1 + wear * .6)
      * smoothstep(.25, 1., wear);
  (*s).albedo = mix((*s).albedo, vec3f(.26, .115, .045) * mix(.6, 1.3, P.fine.x), rust);
  (*s).metal *= 1 - rust * .85;
  (*s).rough = mix((*s).rough, .85, rust);
}

fn carbon(s: ptr<function, Surface>, o: Object) {
  let f = detail(CARBON, .034 * o.surface.y, .35);
  (*s).albedo = (*s).albedo * mix(.45, 2.4, f.mask * .6 + f.height * .4);
  (*s).normal = to_world(f.normal);
  (*s).coatNormal = to_world(detail(SMOOTH, .4, .9).normal);
  (*s).coatRough += o.surface.z * .12 * P.coarse.x;
}

fn glass(s: ptr<function, Surface>, o: Object) {
  (*s).f0 = .045;
  let smear = sat(P.coarse.x * 1.6 - .55) * .5 + sat(P.fine.w * 2. - 1.2) * P.near;
  (*s).rough += smear * .22 * o.surface.w;
  (*s).albedo = min((*s).albedo, vec3f(.25)) + smear * .012 * o.surface.w;
}

fn cloth(s: ptr<function, Surface>, o: Object) {
  let weave = detail(WEAVE, .045 * o.surface.y, 1.1);
  let folds = detail(FOLDS, .62 * o.surface.y, o.special.x);
  (*s).normal = to_world(normalize(weave.normal + folds.normal - P.localNormal));
  (*s).albedo *= mix(1., mix(.70, 1.12, weave.height), .4 + .6 * P.near) * mix(.9, 1.05, P.coarse.x);
}

fn leather(s: ptr<function, Surface>, o: Object) {
  let f = detail(LEATHER, .075 * o.surface.y, 1.);
  (*s).normal = to_world(f.normal);
  (*s).f0 = .045;
  let rubbed = o.surface.z * sat(P.coarse.x * 1.5 - .4);
  (*s).albedo *= mix(.6, 1.2, f.height) * (1 + rubbed * .45);
  (*s).rough += .20 * (P.fine.x - .5) - rubbed * .12;
}

fn rubber(s: ptr<function, Surface>, o: Object) {
  let f = detail(LEATHER, .05 * o.surface.y, .35);
  (*s).normal = to_world(f.normal);
  (*s).f0 = .035;
  let bloom = o.surface.z * sat(P.coarse.z * 1.4 - .35);  // the grey film of old rubber
  (*s).albedo = mix((*s).albedo * mix(.8, 1.1, f.height), vec3f(.075), bloom * .5);
  (*s).rough += .1 * (P.fine.x - .5);
}

/** uv.x = metres along the rope, uv.y = way round it. */
fn rope(s: ptr<function, Surface>, o: Object) {
  let diameter = max(o.special.x, .003);
  let u = vec2f(P.uv.x / (PI * diameter), P.uv.y);
  let ux = dpdx(u);
  let uy = dpdy(u);
  let t = textureSampleGrad(tDetail, sRepeat, u, BRAID, ux, uy);
  let e = cross(dpdy(P.world), P.normal);
  let h = cross(P.normal, dpdx(P.world));
  let T = e * ux.x + h * uy.x;
  let B = e * ux.y + h * uy.y;
  let largest = inverseSqrt(max(max(dot(T, T), dot(B, B)), 1e-12));
  let near = 1 / (1 + 30 * max(length(ux), length(uy)));
  (*s).normal = normalize(P.normal + (T * (t.x * 2 - 1) + B * (t.y * 2 - 1)) * largest * 1.1 * near);
  let tracer = select(vec3f(.62, .61, .57), vec3f(.03, .035, .05), luminance((*s).albedo) > .30);
  let base = mix((*s).albedo, tracer, step(.90, t.w) * .8 * near);
  (*s).albedo = base * mix(1., mix(.42, 1.12, t.z), near) * mix(.82, 1.05, P.coarse.x);
}

fn skin(s: ptr<function, Surface>, o: Object) {
  let f = detail(SKIN, .055 * o.surface.y, .55);
  (*s).normal = to_world(f.normal);
  (*s).f0 = .028;
  (*s).albedo *= mix(.93, 1.04, f.mask);
  (*s).rough += .10 * (f.mask - .5);
  (*s).through = (*s).albedo * vec3f(1., .36, .20) * o.extra.y;
}

fn concrete(s: ptr<function, Surface>, o: Object) {
  let rough = detail(ROCK, 2.6 * o.surface.y, .10);
  let pores = detail(PEBBLES, .30 * o.surface.y, .16);
  (*s).normal = to_world(normalize(rough.normal + pores.normal - P.localNormal));
  let cloud = mix(.74, 1.14, P.coarse.x) * mix(.90, 1.07, P.fine.x);
  let run = 1 - .28 * o.surface.w * sat(P.coarse.y * 1.8 - .8);
  let pit = smoothstep(.93, .99, P.fine.w) * o.surface.z;
  (*s).albedo *= cloud * run * (1 - pit * .6) * mix(vec3f(1.04, 1., .94), vec3f(.97, 1., 1.03), P.coarse.z);
  (*s).cavity = mix(1., .82 + .18 * pores.height, P.near) * (1 - pit * .4);
  (*s).rough += .10 * (P.fine.y - .5);
}

fn stone(s: ptr<function, Surface>, o: Object) {
  let size = o.surface.y;
  let large = detail(ROCK, 2.3 * size, 1.1);
  let small = detail(ROCK, .37 * size, .8);
  let grain = detail(PEBBLES, .08 * size, .35);
  (*s).normal = to_world(normalize(large.normal + small.normal + grain.normal - 2 * P.localNormal));
  let tone = mix(vec3f(.62, .56, .50), vec3f(1.25, 1.2, 1.12), sat(large.height * .5 + P.coarse.x * .5));
  let crack = mix(.45, 1., smoothstep(.05, .45, large.mask)) * mix(.70, 1., smoothstep(.0, .5, small.mask));
  let up = sat(P.normal.y);
  let lichen = o.surface.w * smoothstep(.60, .74, P.fine.x * .6 + P.coarse.z * .5) * up;
  (*s).albedo *= tone * crack * mix(.85, 1.1, grain.height);
  (*s).albedo = mix((*s).albedo, vec3f(.34, .33, .19), lichen * .55);
  (*s).cavity = mix(.6, 1., small.height * .5 + large.height * .5) * crack;
  (*s).rough += .08 * (P.fine.x - .5);
}

fn asphalt(s: ptr<function, Surface>, o: Object) {
  let size = o.surface.y;
  let f = detail(PEBBLES, .16 * size, .9);
  let large = masks(SOIL, 7.3);
  (*s).normal = to_world(f.normal);
  (*s).albedo *= mix(.55, 1.35, f.height) * mix(.75, 1.15, large.x) * mix(.85, 1.1, P.fine.x);
  (*s).cavity = mix(1., mix(.6, 1., f.height), P.near);
  // water collects in the low places, with a dark wet edge round it
  let low = large.x * .6 + P.coarse.x * .4;
  let share = max(o.special.x, F.air.w * .55);
  let pool = smoothstep(share - .02, share - .10, low - .22) * smoothstep(.94, .985, P.normal.y);
  let damp = smoothstep(share + .16, share - .06, low - .22);
  (*s).albedo *= mix(1., .42, damp);
  (*s).rough = mix((*s).rough, .5, damp);
  (*s).normal = normalize(mix((*s).normal, P.normal, pool));
  (*s).coat = max((*s).coat, pool);
  (*s).coatRough = mix((*s).coatRough, .012, pool);
  (*s).coatNormal = P.normal;
}

/** Land: sand near the water, grass, rock on steep slopes. Patterns of many sizes, so that none can be seen. */
fn ground(s: ptr<function, Surface>, o: Object) {
  let q = P.local.xz;
  let dx = P.dx.xz;
  let dy = P.dy.xz;
  let huge = textureSampleGrad(tDetail, sRepeat, q / 610, SOIL, dx / 610, dy / 610);
  let large = textureSampleGrad(tDetail, sRepeat, q.yx / 97 + .31, SOIL, dx.yx / 97, dy.yx / 97);
  let middle = textureSampleGrad(tDetail, sRepeat, q / 13.7, SOIL, dx / 13.7, dy / 13.7);
  let small = textureSampleGrad(tDetail, sRepeat, q.yx / 2.9, SOIL, dx.yx / 2.9, dy.yx / 2.9);
  let height = P.world.y;
  let steep = P.normal.y;

  let grassColor = (*s).albedo;
  let yellow = vec3f(1.9, 1.35, .75) * luminance(grassColor) * vec3f(1.15, 1., .62);
  var grass = mix(grassColor, yellow,
      sat(o.special.z * (.35 + 1.3 * smoothstep(.40, .62, huge.x * .4 + large.x * .6))));
  grass *= mix(.62, 1.30, large.z) * mix(.72, 1.25, middle.x) * mix(.75, 1.25, small.x);
  grass = mix(grass, vec3f(.125, .088, .052), .75 * smoothstep(.62, .78, middle.z * .6 + small.z * .4));
  let sand = vec3f(.40, .325, .225) * mix(.80, 1.12, middle.z) * mix(.86, 1.10, large.x)
      * mix(.92, 1.07, small.x);
  let rock = mix(vec3f(.15, .140, .128), vec3f(.34, .325, .30), middle.x) * mix(.7, 1.15, large.z);

  let edge = o.special.x + (middle.x - .5) * 1.6 + (large.x - .5) * 1.2 + (small.x - .5) * .5;
  let isGrass = smoothstep(edge - .25, edge + .45, height);
  let isRock = smoothstep(o.special.y + .03, o.special.y - .13, steep + (middle.x - .5) * .16
      + (small.x - .5) * .10);
  var c = mix(mix(sand, grass, isGrass), rock, isRock);

  // bumps: pebbles and ripples on sand, cracks on rock
  let near = sat(1 - P.distance / 160);
  var n = P.localNormal;
  if (near > 0) {
    let ripples = detail(SAND, 2.1, .55);
    let grains = detail(PEBBLES, .42, .22);
    let cracks = detail(ROCK, 5.3, 1.3);
    let chips = detail(ROCK, 1.1, .9);
    let onSand = ripples.normal + grains.normal - 2 * P.localNormal;
    let onRock = cracks.normal + chips.normal - 2 * P.localNormal;
    n += mix(mix(onSand, onSand * .6, isGrass), onRock, isRock) * near;
    c *= mix(1., mix(.80, 1.08, ripples.height) * mix(.88, 1.06, grains.height), near * (1 - isRock));
    c *= mix(1., mix(.5, 1.1, cracks.mask) * mix(.7, 1.1, chips.height), near * isRock);
    (*s).cavity = mix(1., mix(.55, 1., small.x), near * isGrass);
  }
  let coarse = vec3f(large.x - .5, 0, large.z - .5) * .7 + vec3f(middle.x - .5, 0, middle.z - .5) * .5;
  (*s).normal = to_world(normalize(n + coarse * sat(1 - P.distance / 4000) * mix(.35, 1., isGrass)));
  (*s).albedo = c;
  // the wet strip where the waves run up
  let wet = smoothstep(.62, .10, height + (middle.x - .5) * .35 + .05 * sin(F.time.x * .7 + P.world.x * .05));
  (*s).albedo *= mix(1., .48, wet);
  (*s).rough = mix((*s).rough, .38, wet);
  (*s).coat = wet * .8 * smoothstep(.90, .98, steep);
  (*s).coatRough = .10;
  (*s).coatNormal = normalize(mix((*s).normal, P.normal, .8));
}

fn foliage(s: ptr<function, Surface>, o: Object) {
  let tone = P.coarse.x * .6 + P.fine.x * .4;
  (*s).albedo *= mix(vec3f(.62, .66, .55), vec3f(1.35, 1.22, 1.05), tone);
  (*s).through = (*s).albedo * vec3f(1.15, 1.25, .55) * o.extra.y * 2;
  (*s).f0 = .035;
}

/** Thin cloth that light comes through. */
fn canvas(s: ptr<function, Surface>, o: Object) {
  let weave = detail(WEAVE, .03 * o.surface.y, .5);
  let creases = detail(FILM, 1.35 * o.surface.y, .9);
  (*s).normal = to_world(normalize(weave.normal + creases.normal - P.localNormal));
  (*s).albedo *= mix(.90, 1.04, creases.mask);
  let thick = smoothstep(.02, .55, luminance((*s).albedo));
  (*s).through = (*s).albedo * mix(vec3f(1), (*s).albedo, .5) * o.extra.y * mix(.5, 1.3, thick);
  (*s).f0 = .035;
}

/** A lit picture behind glass. */
fn display(s: ptr<function, Surface>, o: Object) {
  (*s).emission = (*s).albedo * o.special.x * F.mode.z * 1.6;
  (*s).albedo *= .02;
  (*s).rough += o.surface.w * .25 * sat(P.fine.x * 1.4 - .6);
}

fn grip(s: ptr<function, Surface>, o: Object) {
  let flat_ = smoothstep(.55, .85, abs(P.localNormal.y));
  let f = detail(GRIP, .165 * o.surface.y, 1.);
  (*s).normal = normalize(mix(P.normal, to_world(f.normal), flat_));
  let dirt = mix(vec3f(.72, .69, .64), vec3f(1), sat(f.height * 1.3));
  (*s).albedo *= mix(vec3f(1), dirt, flat_ * (.3 + .7 * o.surface.w));
  (*s).cavity = mix(1., mix(.62, 1., f.height), flat_ * P.near);
}

// ------------------------------------------------------------------ what all materials share

/** Dust in the corners and thin stains. */
fn grime(s: ptr<function, Surface>, o: Object) {
  let amount = o.surface.w;
  if (amount <= 0) {
    return;
  }
  let stains = sat(P.coarse.z * 1.4 - .55) * .45 + sat(P.fine.w * 1.7 - 1.0) * .35;
  let settled = sat(P.normal.y) * sat(P.coarse.x * 1.4 - .35) * .35;
  let dust = sat((stains + settled) * amount);
  (*s).albedo = mix((*s).albedo, vec3f(.21, .185, .15), dust * .5);
  (*s).rough = mix((*s).rough, .9, dust * .6);
  (*s).metal *= 1 - dust * .4;
  (*s).coatRough = mix((*s).coatRough, .45, dust * .6);
}

/** Rain and spray: a film that smooths, and drops. */
fn wetting(s: ptr<function, Surface>, o: Object) {
  let w = sat(max(F.focusState.z, o.extra.w));
  if (w < .02 || SIDE) {
    return;
  }
  let soak = o.extra.z;
  let drops = masks(DROPS, .16);
  let film = smoothstep(.75 - w * .95, .95 - w * .9, P.fine.x);
  // wood, cloth and concrete drink the drops, paint and glass carry them
  let drop = drops.w * smoothstep(0., .35, w) * (1 - film) * smoothstep(.55, .1, soak);
  (*s).albedo *= mix(1., mix(.93, .50, soak), max(film, w * .6));
  let n = to_world(detail(DROPS, .16, 1.4 * drop).normal);
  if ((*s).coat < .3) {
    (*s).coat = max((*s).coat, max(film * .8, drop));
    (*s).coatRough = .06;
    (*s).coatNormal = normalize(mix((*s).normal, P.normal, .75));
  }
  (*s).coatNormal = normalize(mix((*s).coatNormal, n, drop));
  (*s).coatRough = mix((*s).coatRough, .04, max(film, drop));
}

/** Colour and other maps, as glTF models bring them. */
fn picture_maps(s: ptr<function, Surface>, o: Object) {
  var uv = P.uv * o.uvMap.xy + o.uvMap.zw;
  let ux = dpdx(uv);
  let uy = dpdy(uv);
  if (has(FLAG_CLAMP)) {
    uv = clamp(uv, vec2f(.002), vec2f(.998));
  }
  if (has(FLAG_COLOR_MAP)) {
    let t = textureSampleGrad(tColor, sRepeat, uv, ux, uy);
    if (t.a < o.maps.y) {
      discard;
    }
    (*s).albedo *= t.rgb;
  }
  if (has(FLAG_ORM_MAP)) {
    let t = textureSampleGrad(tOrm, sRepeat, uv, ux, uy);
    (*s).rough *= t.g;
    (*s).metal *= t.b;
    if (has(FLAG_OCCLUSION)) {
      (*s).cavity = mix(1., t.r, o.maps.z);
    }
  }
  if (has(FLAG_EMISSIVE_MAP)) {
    (*s).emission *= textureSampleGrad(tEmissive, sRepeat, uv, ux, uy).rgb;
  }
  if (has(FLAG_NORMAL_MAP)) {
    let m = (textureSampleGrad(tNormal, sRepeat, uv, ux, uy).xyz * 2 - 1)
        * vec3f(o.emissive.w, o.emissive.w, 1);
    let e = cross(dpdy(P.world), P.normal);
    let h = cross(P.normal, dpdx(P.world));
    let T = e * ux.x + h * uy.x;
    let B = e * ux.y + h * uy.y;
    let largest = inverseSqrt(max(max(dot(T, T), dot(B, B)), 1e-14));
    (*s).normal = normalize(T * m.x * largest + B * m.y * largest + P.normal * m.z);
    (*s).coatNormal = P.normal;
  }
}

/** Works out the surface at this pixel, then its light. */
fn shade(i: Between, front: bool) -> vec4f {
  let o = objects[i.id];
  flags = u32(o.maps.x);
  let kind = i32(o.surface.x);
  let toCamera = F.camera.xyz - i.world;
  let v = normalize(toCamera);
  // the side of the triangle that is seen; a mirror turns the sides round
  let side = select(-1., 1., front == (F.mode.y < .5));
  var n = normalize(i.normal) * side;
  if (dot(n, v) < 0) {
    n = normalize(n - v * dot(n, v) * 1.02);
  }
  P.world = i.world;
  P.view = v;
  P.normal = n;
  P.local = i.local;
  P.dx = dpdx(i.local);
  P.dy = dpdy(i.local);
  P.localNormal = normalize(i.localNormal) * side;
  if (has(FLAG_SKINNED)) {
    P.localNormal = normalize(cross(P.dy, P.dx) + vec3f(1e-7));
  }
  P.near = 1 / (1 + length(P.dx) * 180);
  P.distance = length(toCamera);
  P.uv = i.uv;
  P.axisX = i.axisX;
  P.axisY = i.axisY;
  let shifted = i.local + vec3f(3.1, .7, 1.9);
  P.coarse = three_sided_raw(GRIME, shifted, P.localNormal, P.dx, P.dy, 1.9);
  P.fine = three_sided_raw(GRIME, i.local, P.localNormal, P.dx, P.dy, .37);
  EXTERIOR = has(FLAG_EXTERIOR);

  var s = plain(i.color * o.color.rgb, n, o.base.x, o.base.y);
  s.coat = o.base.z;
  s.coatRough = o.base.w;
  s.sheen = o.extra.x;
  s.emission = o.emissive.rgb * F.mode.z;
  s.mirror = select(0., 1., has(FLAG_MIRROR) && n.y > .97 && abs(i.world.y - F.mirror.x) < .06);
  let ior = (o.maps.w - 1) / (o.maps.w + 1);
  s.f0 = ior * ior;
  if ((flags & (FLAG_COLOR_MAP | FLAG_NORMAL_MAP | FLAG_ORM_MAP | FLAG_EMISSIVE_MAP)) != 0) {
    picture_maps(&s, o);
  }

  switch (kind) {
    case 1: {
      paint(&s, o);
    }
    case 2: {
      plastic(&s, o);
    }
    case 3: {
      wood(&s, o);
    }
    case 4: {
      metal(&s, o);
    }
    case 5: {
      carbon(&s, o);
    }
    case 6: {
      glass(&s, o);
    }
    case 7: {
      cloth(&s, o);
    }
    case 8: {
      leather(&s, o);
    }
    case 9: {
      rubber(&s, o);
    }
    case 10: {
      rope(&s, o);
    }
    case 11: {
      skin(&s, o);
    }
    case 12: {
      concrete(&s, o);
    }
    case 13: {
      stone(&s, o);
    }
    case 14: {
      asphalt(&s, o);
    }
    case 15: {
      ground(&s, o);
    }
    case 16: {
      foliage(&s, o);
    }
    case 17: {
      canvas(&s, o);
    }
    case 18: {
      display(&s, o);
    }
    case 19: {
      return vec4f(through_air(s.emission, i.world), o.color.a);
    }
    case 20: {
      grip(&s, o);
    }
    default: {
      s.through = s.albedo * o.extra.y;
    }
  }
  if (kind != 15 && kind != 6) {
    grime(&s, o);
  }
  wetting(&s, o);
  s.rough = clamp(s.rough, .02, 1.);
  s.coatRough = clamp(s.coatRough, .01, 1.);

  let pixel = i.clip.xy;
  var around: vec4f;
  var sun: f32;
  if (SIDE) {
    around = sky_light(i.world, n, pixel, 6);
    sun = sun_shadow(i.world, n, pixel, 3);
  } else {
    around = sky_light(i.world, s.normal, pixel, 3);
    let c = corners(i.world, n, pixel);
    around *= c;
    sun = sun_shadow(i.world, n, pixel, 9) * mix(1., c, .3);
  }
  // S.sun is the light at the camera; farther away other clouds stand before the sun
  let here = (.15 + .85 * cloud_shade(i.world)) / (.15 + .85 * S.sun.w);
  sun *= mix(1., here, smoothstep(40., 400., P.distance));
  let c = light(i.world, s, v, around, sun);
  return vec4f(through_air(c, i.world), o.color.a);
}

fn motion(now: vec3f, before: vec3f) -> vec2f {
  return (now.xy / now.z - before.xy / max(before.z, 1e-3)) * vec2f(.5, -.5);
}

@fragment fn fs(i: Between, @builtin(front_facing) front: bool) -> Pixel {
  // the mirror itself and what lies below it are not seen in it
  if (SIDE && F.mode.x > 1.5
      && (i.world.y < F.mirror.x - .05 || (u32(objects[i.id].maps.x) & FLAG_MIRROR) != 0)) {
    discard;
  }
  return Pixel(vec4f(shade(i, front).rgb, 1), motion(i.now, i.before));
}

/** Things one can look through. The result is laid over the picture: colour already times its share. */
@fragment fn fs_clear(i: Between, @builtin(front_facing) front: bool) -> @location(0) vec4f {
  let c = shade(i, front);
  let isGlass = objects[i.id].surface.x == 6;
  let nv = abs(dot(normalize(i.normal), normalize(F.camera.xyz - i.world)));
  let edge = .04 + .96 * pow(1 - nv, 5.);
  let share = select(c.a, sat(c.a + edge * .8), isGlass);
  return vec4f(c.rgb * select(share, 1., isGlass), share);
}
