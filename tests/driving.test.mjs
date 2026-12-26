// The physics of the starter game without a browser: node --test tests/driving.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Driving } from '../src/game/driving.ts';

const flat = { surface: () => 0, isWater: () => true, obstacles: [] };
const DT = 1 / 120;
const run = (d, seconds, controls) => {
  for (let i = 0; i < seconds / DT; i++) d.step(DT, { steer: 0, throttle: 0, brake: false, ...controls });
};

test('speeds up to a top speed and rolls out', () => {
  const d = new Driving(flat);
  d.place(0, 0, 0);
  // not longer: 460 m from the middle a current brings the craft back
  run(d, 16, { throttle: 1 });
  assert.ok(d.speed > 20 && d.speed < 35, `top speed ${d.speed.toFixed(1)} m/s`);
  assert.ok(d.z < -200, 'north is -z');
  run(d, 60);
  assert.ok(d.speed < 1, `still ${d.speed.toFixed(2)} m/s`);
});

test('steers to the right with +1 and slides outwards', () => {
  const d = new Driving(flat);
  d.place(0, 0, 0);
  run(d, 6, { throttle: 1 });
  run(d, 1, { throttle: 1, steer: 1 });
  assert.ok(d.heading > 0.2);
  assert.ok(d.slide < 0, 'the craft slides to the left in a right turn');
});

test('the brake stops it sooner', () => {
  const [a, b] = [new Driving(flat), new Driving(flat)];
  for (const d of [a, b]) run(d, 8, { throttle: 1 });
  run(a, 2);
  run(b, 2, { brake: true });
  assert.ok(b.speed < a.speed * 0.4);
});

test('rides up a beach and slides back down', () => {
  const beach = { ...flat, surface: (_x, z) => Math.max(0, -z * 0.2), isWater: (_x, z) => z > 0 };
  const d = new Driving(beach);
  d.place(0, 0, 0);
  run(d, 3, { throttle: 1 });
  assert.ok(d.y > 0.5);
  run(d, 25);
  assert.ok(d.z > -4, `came back to ${d.z.toFixed(1)}`);
});

test('does not go through a stone', () => {
  const d = new Driving({ ...flat, obstacles: [{ x: 0, z: -40, radius: 2 }] });
  d.place(0, 0, 0);
  for (let i = 0; i < 10 / DT; i++) {
    d.step(DT, { steer: 0, throttle: 1, brake: false });
    assert.ok(Math.hypot(d.x, d.z + 40) > 3.6);
  }
  assert.ok(d.bump > 1);
});

test('gives the same result every time', () => {
  const end = () => {
    const d = new Driving(flat);
    d.place(3, 4, 30);
    run(d, 5, { throttle: 0.7, steer: 0.3 });
    return [d.x, d.z, d.heading];
  };
  assert.deepEqual(end(), end());
});
