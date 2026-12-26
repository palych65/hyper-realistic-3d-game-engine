// Bends skinned meshes: every point follows up to four bones.
@group(0) @binding(0) var<storage, read> restPosition: array<f32>;
@group(0) @binding(1) var<storage, read> restNormal: array<f32>;
@group(0) @binding(2) var<storage, read> weights: array<vec2u>;  // four bones, four shares, one byte each
@group(0) @binding(3) var<storage, read> bones: array<mat4x4f>;
@group(0) @binding(4) var<storage, read_write> outPosition: array<f32>;
@group(0) @binding(5) var<storage, read_write> outNormal: array<f32>;

@compute @workgroup_size(64) fn skin(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= arrayLength(&weights)) {
    return;
  }
  let which = unpack4xU8(weights[i].x);
  let share = unpack4x8unorm(weights[i].y);
  let m = bones[which.x] * share.x + bones[which.y] * share.y + bones[which.z] * share.z
      + bones[which.w] * share.w;
  let p = m * vec4f(restPosition[i * 3], restPosition[i * 3 + 1], restPosition[i * 3 + 2], 1);
  let n = normalize((m * vec4f(restNormal[i * 3], restNormal[i * 3 + 1], restNormal[i * 3 + 2], 0)).xyz);
  for (var k = 0u; k < 3u; k++) {
    outPosition[i * 3 + k] = p[k];
    outNormal[i * 3 + k] = n[k];
  }
}
