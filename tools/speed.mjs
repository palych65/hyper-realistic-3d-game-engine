// Measures how fast a page of the engine runs on this computer, without waiting for the display.
//   node tools/speed.mjs [address] [width] [height] [scale of the inner picture, or auto] [JavaScript to run first]
import { openBrowser, openGame } from './browser.mjs';

const [url = 'http://localhost:5230/', width = '1920', height = '1080', scale = '1', first = ''] =
  process.argv.slice(2);
const size = { width: Number(width), height: Number(height) };
const WARM_UP = 2.5;
const MEASURE = 5;
const browser = await openBrowser({ ...size, free: true });
try {
  const { page, problems } = await openGame(browser, url, size);
  await page.evaluate((s) => {
    const { game } = window;
    game.loop.takeOver(true);
    game.engine.quality.scale = s === 'auto' ? 'auto' : Number(s);
    game.play?.();
  }, scale);
  if (first) await page.evaluate(first);
  const result = await page.evaluate(
    async (warmUp, seconds) => {
      const { loop, engine } = window.game;
      const times = [];
      const start = performance.now();
      let last = start;
      let before = Promise.resolve();
      while (performance.now() < start + (warmUp + seconds) * 1000) {
        loop.advance(Math.min(0.1, (performance.now() - last) / 1000));
        // one picture may wait while the next one is prepared, as with a real display
        await before;
        before = engine.gpu.queue.onSubmittedWorkDone();
        const now = performance.now();
        if (now > start + warmUp * 1000) times.push(now - last);
        last = now;
      }
      const count = times.length;
      times.sort((x, y) => x - y);
      return { count, median: times[count >> 1], slow: times[Math.floor(count * 0.95)], stats: engine.stats };
    },
    WARM_UP,
    MEASURE,
  );
  const { stats } = result;
  console.log(`${width} x ${height}, inner picture ${stats.size[0]} x ${stats.size[1]}`);
  console.log(
    `${(result.count / MEASURE).toFixed(1)} pictures per second; one takes ${result.median.toFixed(1)} ms, 95 % take less than ${result.slow.toFixed(1)} ms`,
  );
  console.log(
    `processor ${stats.cpu.toFixed(1)} ms, ${stats.draws} draws, ${(stats.triangles / 1e6).toFixed(2)} million triangles`,
  );
  const parts = Object.entries(stats.gpu).sort((a, b) => b[1] - a[1]);
  console.log(parts.map(([name, ms]) => `${name} ${ms.toFixed(1)}`).join(', '));
  for (const p of problems) console.log(`PROBLEM ${p.slice(0, 600)}`);
} finally {
  await browser.close();
}
