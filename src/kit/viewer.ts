/** What the example pages share: engine, camera that can be turned by hand, loop, and a small panel for the light. */
import { Scene } from 'three';
import { Engine, type EngineOptions, WEATHERS, type WeatherName } from '../engine';
import { CameraRig, type CameraRigOptions } from './cameras';
import { Input } from './input';
import { GameLoop } from './loop';

export interface Viewer {
  engine: Engine;
  scene: Scene;
  rig: CameraRig;
  input: Input;
  loop: GameLoop;
}

export interface ViewerOptions {
  title: string;
  text: string;
  camera?: CameraRigOptions;
  engine?: Partial<EngineOptions>;
  /** Builds the scene. What it returns is called once per picture. */
  build: (v: Viewer) => ((dt: number) => void) | void;
}

export async function openViewer(o: ViewerOptions): Promise<void> {
  const canvas = document.createElement('canvas');
  canvas.className = 'view';
  document.body.prepend(canvas);
  const page = document.createElement('main');
  page.innerHTML = `<h1></h1><p></p><nav><a href="../index.html">Starter game</a> <a href="./materials.html">Materials</a> <a href="./coast.html">Coast</a> <a href="./yard.html">Yard</a></nav>
    <label>Height of the sun <input name="sun" type="range" min="-20" max="70" step="0.5"></label>
    <label>Direction of the sun <input name="turn" type="range" min="0" max="360" step="1"></label>
    <label>Weather <select name="weather"></select></label>
    <p class="credit"><a href="https://github.com/palych65/hyper-realistic-3d-game-engine">Source code</a>. Film look from <a href="https://github.com/matthewthedude/rallybench">RallyBench</a> by @matthewabides, <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>. <a href="../licences.txt">All licences</a></p>`;
  page.querySelector('h1')!.textContent = o.title;
  page.querySelector('p')!.textContent = o.text;
  document.body.append(page);
  try {
    // the examples lie one folder below the assets
    const engine = await Engine.create({ canvas, assets: '../assets', ...o.engine });
    const scene = new Scene();
    const rig = new CameraRig(o.camera);
    rig.handheld = 0.35;
    rig.onCut(() => engine.cut());
    const input = new Input(
      {
        actions: { hide: { keys: ['KeyH'] } },
        axes: {
          right: { minus: ['KeyA', 'ArrowLeft'], plus: ['KeyD', 'ArrowRight'], stick: 0 },
          ahead: { minus: ['KeyS', 'ArrowDown'], plus: ['KeyW', 'ArrowUp'] },
          rise: { minus: ['KeyQ'], plus: ['KeyE'] },
        },
      },
      canvas,
    );
    let each: ((dt: number) => void) | void = undefined;
    const loop = new GameLoop({
      draw: (dt) => {
        if (input.hit('hide')) page.hidden = !page.hidden;
        const [x, y, z] = [input.axis('right'), input.axis('rise'), input.axis('ahead')];
        if ((x || y || z) && rig.mode === 'orbit') rig.mode = 'free';
        rig.steer(input.drag.x, input.drag.y, input.wheel);
        rig.fly(x, y, z, dt);
        each?.(dt);
        rig.update(dt);
        engine.render(scene, rig.camera, dt);
        input.endPicture();
      },
    });
    const viewer: Viewer = { engine, scene, rig, input, loop };
    each = o.build(viewer);
    lightPanel(page, engine);
    Object.assign(window, { game: { ...viewer, page, ready: true } });
    loop.start();
  } catch (error) {
    console.error(error);
    Object.assign(window, { failed: String((error as Error)?.stack ?? error) });
    page.querySelector('p')!.textContent = error instanceof Error ? error.message : String(error);
  }
}

function lightPanel(page: HTMLElement, engine: Engine) {
  const get = <T extends HTMLElement>(name: string) => page.querySelector<T>(`[name="${name}"]`)!;
  const height = get<HTMLInputElement>('sun');
  const turn = get<HTMLInputElement>('turn');
  const sky = get<HTMLSelectElement>('weather');
  const sun = engine.daylight.sun();
  height.value = String((Math.asin(sun[1]) * 180) / Math.PI);
  turn.value = String(((Math.atan2(sun[0], -sun[2]) * 180) / Math.PI + 360) % 360);
  const move = () => engine.daylight.setSun(Number(turn.value), Number(height.value));
  height.addEventListener('input', move);
  turn.addEventListener('input', move);
  for (const name of Object.keys(WEATHERS)) sky.add(new Option(name[0].toUpperCase() + name.slice(1), name));
  sky.value = 'fair';
  sky.addEventListener('change', () => engine.weather.set(sky.value as WeatherName, 3));
}
