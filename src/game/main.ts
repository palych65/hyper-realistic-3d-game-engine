/**
 * The starter game. Read this file first: it shows how the engine and the kit fit together.
 *
 *   engine   draws the picture
 *   kit      loop, input, cameras, shapes, sound
 *   game     what is special to this game: craft, lagoon, lanterns, driving, display
 */
import { Euler, MathUtils, Scene, Vector3 } from 'three';
import { Engine, FoamTrail, Particles } from '../engine';
import { CameraRig, type CameraMode } from '../kit/cameras';
import { Input } from '../kit/input';
import { GameLoop } from '../kit/loop';
import { Sound } from '../kit/sound';
import { Craft } from './craft';
import { apologise, clock, Display } from './display';
import { Driving } from './driving';
import { Lagoon } from './lagoon';
import { makeLanterns, REACH } from './lanterns';

const BEST = 'lantern-run-best';
/** Cameras in the order of the C key. */
const CAMERAS: CameraMode[] = ['chase', 'cockpit', 'orbit', 'free'];
/** The game begins in the late afternoon; four minutes later the sun is gone. */
const FIRST_HOUR = 18.3;
const HOURS_PER_SECOND = 1.5 / 240;

async function start() {
  const canvas = document.getElementById('view') as HTMLCanvasElement;
  const engine = await Engine.create({ canvas, assets: './assets' });
  engine.daylight.latitude = 40;
  engine.daylight.hour = FIRST_HOUR;
  engine.daylight.moonDirection = [0.45, 0.42, -0.7];
  engine.weather.set('fair');
  engine.weather.wind = 3.5;
  engine.water.waveHeight = 0.16;
  engine.water.fetch = 0.7;

  // ---- the world
  const scene = new Scene();
  const lagoon = new Lagoon();
  engine.water.setBed(lagoon.depths());
  const craft = new Craft();
  const lanterns = makeLanterns();
  const trail = new FoamTrail({ life: 11, spread: 0.3 });
  const spray = new Particles({ kind: 'spray', max: 700, strength: 0.42, growth: 3, drag: 1.4 });
  scene.add(lagoon, craft, ...lanterns, trail, spray);
  engine.focus = craft;
  engine.probePlace = new Vector3(-0.36, 1.5, 0.3);

  const water = (x: number, z: number) => engine.water.heightAt(x, z);
  const surface = (x: number, z: number) => Math.max(water(x, z), lagoon.heightAt(x, z));
  const driving = new Driving({
    surface,
    isWater: (x, z) => lagoon.heightAt(x, z) < 0.05,
    obstacles: lagoon.obstacles,
  });

  // ---- cameras and controls
  const rig = new CameraRig({
    orbit: { distance: 9.5, turn: 35, height: 10, look: new Vector3(0, 1, 0), nearest: 0.5 },
    chase: { place: new Vector3(0, 2.9, 8.6), look: new Vector3(0, 1.3, -5) },
    cockpit: { eyes: craft.eyes, down: 9 },
    floor: surface,
  });
  rig.target = craft;
  rig.onCut(() => engine.cut());
  const input = new Input(
    {
      actions: {
        brake: { keys: ['Space'], buttons: [1] },
        camera: { keys: ['KeyC'], buttons: [3] },
        lights: { keys: ['KeyL'], buttons: [2] },
        again: { keys: ['KeyR'], buttons: [8] },
        start: { keys: ['Enter'], buttons: [0, 9] },
      },
      axes: {
        steer: { minus: ['KeyA', 'ArrowLeft'], plus: ['KeyD', 'ArrowRight'], stick: 0 },
        throttle: { minus: ['KeyS', 'ArrowDown'], plus: ['KeyW', 'ArrowUp'], minusButton: 6, plusButton: 7 },
        lookX: { stick: 2 },
        lookY: { stick: 3 },
        rise: { minus: ['KeyQ'], plus: ['KeyE'] },
      },
    },
    canvas,
  );
  const sound = new Sound();

  // ---- the rules
  let playing = false;
  let finished = false;
  let seconds = 0;
  let lightsByHand: boolean | null = null;

  const begin = () => {
    finished = false;
    seconds = 0;
    lightsByHand = null;
    engine.daylight.hour = FIRST_HOUR;
    engine.daylight.speed = HOURS_PER_SECOND;
    for (const l of lanterns) Object.assign(l, { lit: false, glow: 0 });
    driving.place(lagoon.start.x, lagoon.start.z, lagoon.start.heading);
    trail.clear();
    engine.cut();
  };

  const nextLantern = () => {
    let best: { distance: number; bearing: number } | null = null;
    for (const l of lanterns) {
      if (l.lit) continue;
      const dx = l.home.x - driving.x;
      const dz = l.home.z - driving.z;
      const distance = Math.hypot(dx, dz);
      if (best && best.distance < distance) continue;
      const turn = MathUtils.radToDeg(Math.atan2(dx, -dz) - driving.heading);
      best = { distance, bearing: MathUtils.euclideanModulo(turn + 180, 360) - 180 };
    }
    return best;
  };

  const light = (index: number) => {
    const lantern = lanterns[index];
    lantern.lit = true;
    const found = lanterns.filter((l) => l.lit).length;
    sound.bell([0, 2, 4, 7, 9, 12, 14, 16, 19][found - 1] ?? 0);
    if (found < lanterns.length) return;
    finished = true;
    const best = readBest();
    const record = best === null || seconds < best;
    if (record) writeBest(seconds);
    display.say(`All lanterns lit in ${clock(seconds)}${record ? '. Best time!' : ''}`, 9);
  };

  const play = () => {
    playing = true;
    sound.start();
    display.play();
    rig.mode = 'chase';
    begin();
    display.say('Follow the arrow to the first lantern', 4);
  };
  const nextCamera = () => {
    rig.mode = CAMERAS[(CAMERAS.indexOf(rig.mode) + 1) % CAMERAS.length];
  };
  const switchLights = () => {
    lightsByHand = !craft.state.lights;
  };
  const display = new Display(engine, {
    start: play,
    camera: nextCamera,
    lights: switchLights,
    sound: () => {
      sound.muted = !sound.muted;
      return !sound.muted;
    },
    axis: (name, value) => input.set(name, value),
  });

  // ---- one step of the rules, always equally long
  const step = (dt: number) => {
    const idle = !playing || rig.mode === 'free';
    const controls = {
      steer: idle ? 0 : input.axis('steer'),
      throttle: idle ? 0 : input.axis('throttle'),
      brake: !idle && input.down('brake'),
    };
    driving.step(dt, controls);
    craft.state.steer = controls.steer;
    if (!playing) return;
    if (!finished) seconds += dt;
    lanterns.forEach((l, i) => {
      if (!l.lit && Math.hypot(l.home.x - driving.x, l.home.z - driving.z) < REACH) light(i);
    });
  };

  // ---- everything that is only for the eye, once per picture
  const draw = (dt: number) => {
    if (input.hit('camera')) nextCamera();
    if (input.hit('lights')) switchLights();
    if (input.hit('again') && playing) begin();
    if (input.hit('start') && !playing) play();
    const dark = MathUtils.smoothstep(-engine.daylight.sun()[1], -0.1, 0.06);
    const s = craft.state;
    s.lights = lightsByHand ?? dark > 0.35;

    craft.position.set(driving.x, driving.y, driving.z);
    craft.quaternion.setFromEuler(new Euler(driving.pitch, -driving.heading, driving.roll, 'YXZ'));
    s.speed = driving.speed;
    s.throttle = driving.thrust;
    s.heading = MathUtils.radToDeg(driving.heading);
    s.next = nextLantern();
    s.found = lanterns.filter((l) => l.lit).length;
    s.total = lanterns.length;
    craft.update(dt, dark);
    craft.updateMatrixWorld();
    lagoon.update(dark);
    for (const l of lanterns) l.update(loop.time, dt, water, dark);
    foam(dt);

    rig.steer(
      input.drag.x + input.axis('lookX') * 500 * dt,
      input.drag.y + input.axis('lookY') * 400 * dt,
      input.wheel,
    );
    if (rig.mode === 'free') rig.fly(input.axis('steer'), input.axis('rise'), input.axis('throttle'), dt);
    rig.shake = Math.min(1, driving.speed / 70 + driving.bump * 0.08);
    driving.bump *= Math.exp(-dt * 5);
    rig.update(dt);
    engine.look = rig.mode === 'cockpit' ? 'inside' : 'outside';
    engine.render(scene, rig.camera, dt);

    sound.drive(Math.abs(driving.thrust), driving.speed);
    display.text('found', String(s.found));
    display.text('total', `/ ${s.total} lanterns`);
    display.text('time', clock(seconds));
    const best = readBest();
    display.text('best', best === null ? '' : `best ${clock(best)}`);
    display.text('speed', String(Math.round(driving.speed * 3.6)));
    display.text('camera', `Camera: ${rig.mode}`);
    display.lights(s.lights);
    // the arrow counts from where the camera looks, not from the bow
    const e = rig.camera.matrixWorld.elements;
    const looks = MathUtils.radToDeg(Math.atan2(-e[8], e[10]));
    display.next(playing && s.next ? { ...s.next, bearing: s.next.bearing + s.heading - looks } : null);
    display.update(dt);
    input.endPicture();
  };

  // ---- water that flies from under the skirt
  const place = new Vector3();
  const speed = new Vector3();
  let due = 0;
  const foam = (dt: number) => {
    const wet = lagoon.heightAt(driving.x, driving.z) < -0.05;
    const fast = Math.min(1, driving.speed / 16);
    trail.push(driving.x, driving.z, 2.5, wet ? 0.25 + 0.6 * fast : 0, dt);
    due += wet ? dt * (12 + 260 * fast) : 0;
    for (; due >= 1; due--) {
      const side = Math.random() < 0.5 ? -1 : 1;
      place
        .set(side * (1.15 + Math.random() * 0.2), 0.06, 2.6 - Math.random() * 4.6)
        .applyMatrix4(craft.matrixWorld);
      speed.set(side * (0.8 + Math.random() * 1.8), 0.35 + Math.random() * 1.1, 0.8).multiplyScalar(0.5 + fast);
      speed.transformDirection(craft.matrixWorld).multiplyScalar((0.7 + Math.random()) * (0.6 + 1.6 * fast));
      speed.x += driving.vx * 0.55;
      speed.z += driving.vz * 0.55;
      spray.emit(place, speed, 0.05 + Math.random() * 0.12, 0.35 + Math.random() * 0.5);
    }
    spray.update(dt);
  };

  const loop = new GameLoop({ step, draw });
  begin();
  engine.daylight.speed = 0;
  rig.orbit.turn = 205;
  // tools/ and tests/ drive the game through this
  Object.assign(window, {
    game: { engine, scene, rig, loop, input, craft, driving, lagoon, lanterns, play, ready: true },
  });
  loop.start();
  display.ready();
}

function readBest(): number | null {
  try {
    const v = Number(localStorage.getItem(BEST));
    return v > 0 ? v : null;
  } catch {
    return null;
  }
}
function writeBest(seconds: number) {
  try {
    localStorage.setItem(BEST, seconds.toFixed(1));
  } catch {
    // private windows may not keep anything
  }
}

start().catch((error) => {
  console.error(error);
  Object.assign(window, { failed: String(error?.stack ?? error) });
  apologise(error);
});
