// Opens every page in Chrome and looks for errors, plays the game to its end and checks that the pictures are not empty.
//   node tests/pages.mjs            starts its own server for the files in this folder
//   node tests/pages.mjs --built    checks dist/ after npm run build
//   node tests/pages.mjs https://example.com/game/    checks pages that are online
import { createServer, preview } from 'vite';
import { openBrowser, openGame } from '../tools/browser.mjs';

const PORT = 5231;
const built = process.argv.includes('--built');
const online = process.argv.find((word) => /^https?:/.test(word));
const server = online
  ? null
  : built
    ? await preview({ preview: { port: PORT }, logLevel: 'error' })
    : await createServer({ server: { port: PORT }, logLevel: 'error' });
if (server && !built) await server.listen();
const address = online ?? server.resolvedUrls.local[0];

let faults = 0;
const check = (name, ok, more = '') => {
  if (!ok) faults++;
  console.log(`${ok ? 'ok   ' : 'FAIL '} ${name}${more ? `: ${more}` : ''}`);
};

/** Draws some pictures and says how bright and how varied the last one is, 0..255. */
const look = (page) =>
  page.evaluate(async () => {
    const { loop, engine } = window.game;
    loop.takeOver(true);
    for (let i = 0; i < 24; i++) {
      loop.advance(1 / 30);
      await engine.gpu.queue.onSubmittedWorkDone();
    }
    loop.advance(1 / 30);
    const copy = new OffscreenCanvas(160, 90).getContext('2d');
    copy.drawImage(engine.canvas, 0, 0, 160, 90);
    const { data } = copy.getImageData(0, 0, 160, 90);
    let sum = 0;
    let squares = 0;
    for (let i = 0; i < data.length; i += 4) {
      const v = (data[i] + data[i + 1] + data[i + 2]) / 3;
      sum += v;
      squares += v * v;
    }
    const n = data.length / 4;
    return { mean: sum / n, spread: Math.sqrt(squares / n - (sum / n) ** 2) };
  });

/** Steers by itself from lantern to lantern, without drawing. Returns the seconds it took, or null. */
const playToTheEnd = (page) =>
  page.evaluate(() => {
    const { game } = window;
    game.loop.takeOver(true);
    game.play();
    for (let t = 0; t < 600; t += 0.1) {
      const left = game.lanterns.filter((l) => !l.lit);
      if (!left.length) return t;
      const d = game.driving;
      const way = (l) => Math.hypot(l.home.x - d.x, l.home.z - d.z);
      const goal = left.reduce((a, b) => (way(a) < way(b) ? a : b));
      // aim a little against the sideways slide
      let turn = Math.atan2(goal.home.x - d.x - d.vx * 1.1, -(goal.home.z - d.z - d.vz * 1.1)) - d.heading;
      turn = Math.atan2(Math.sin(turn), Math.cos(turn));
      game.input.set('steer', Math.max(-1, Math.min(1, turn * 1.6)));
      game.input.set('throttle', Math.abs(turn) > 1.2 ? 0.15 : 0.65);
      game.loop.skip(0.1);
    }
    return null;
  });

const browser = await openBrowser({ width: 1280, height: 720, free: true });
try {
  const sizes = [
    [1280, 720],
    [400, 800],
  ];
  for (const name of ['index.html', 'examples/materials.html', 'examples/coast.html', 'examples/yard.html']) {
    for (const [width, height] of sizes) {
      const { page, problems } = await openGame(browser, address + name, { width, height, wait: 40000 });
      const started = await page.evaluate(() => Boolean(window.game?.ready));
      check(`${name} starts at ${width} x ${height}`, started);
      if (started) {
        const { mean, spread } = await look(page);
        const text = `brightness ${mean.toFixed(0)}, spread ${spread.toFixed(0)}`;
        check(`${name} shows a picture`, mean > 20 && mean < 235 && spread > 12, text);
        const wide = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
        check(`${name} fits into the window`, wide);
      }
      if (started && name === 'index.html' && width === 1280) {
        const seconds = await playToTheEnd(page);
        check(
          'the game can be won',
          seconds !== null,
          seconds === null ? '' : `the test driver needs ${seconds.toFixed(0)} s`,
        );
      }
      check(`${name} has no errors`, problems.length === 0, problems.join('\n').slice(0, 1500));
      await page.close();
    }
  }
} finally {
  await browser.close();
  await server?.close?.();
}
process.exit(faults ? 1 : 0);
