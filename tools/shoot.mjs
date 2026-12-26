// Takes pictures of a page of the engine.
//   node tools/shoot.mjs plan.json
//   plan: { "url": "http://localhost:5230/", "width": 1600, "height": 900, "pixels": 1, "out": "shots",
//           "steps": [{ "run": "game.engine.daylight.hour = 19", "seconds": 2, "shot": "evening.jpg" }] }
// `run` is JavaScript in the page; `seconds` lets the game go on that long, on its own clock, not that of the computer.
import fs from 'node:fs';
import path from 'node:path';
import { openBrowser, openGame } from './browser.mjs';

const plan = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const { width = 1600, height = 900, pixels = 1, out = 'shots' } = plan;
const browser = await openBrowser({ width, height, free: true });
try {
  const started = Date.now();
  const { page, problems } = await openGame(browser, plan.url ?? 'http://localhost:5230/', {
    width,
    height,
    pixels,
  });
  console.log(`started after ${((Date.now() - started) / 1000).toFixed(1)} s`);
  await page.evaluate(() => window.game?.loop.takeOver(true));
  for (const step of plan.steps) {
    if (step.run) {
      const result = await page.evaluate(step.run);
      if (step.print) console.log(JSON.stringify(result));
    }
    const pictures = Math.ceil((step.seconds ?? 0) * 30);
    for (let done = 0; done < pictures; done += 10) {
      // a few at a time, so that the page stays awake
      await page.evaluate(
        async (n) => {
          for (let i = 0; i < n; i++) {
            window.game.loop.advance(1 / 30);
            await window.game.engine.gpu.queue.onSubmittedWorkDone();
          }
        },
        Math.min(10, pictures - done),
      );
    }
    if (step.shot) {
      const file = path.resolve(out, step.shot);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const jpeg = file.endsWith('.jpg');
      // the canvas shows only the picture of this moment: draw one more and take it at once
      await page.evaluate(
        () =>
          new Promise((done) => {
            window.game.loop.advance(0.0001);
            requestAnimationFrame(() => requestAnimationFrame(done));
          }),
      );
      await page.screenshot({ path: file, type: jpeg ? 'jpeg' : 'png', ...(jpeg ? { quality: 92 } : {}) });
      console.log(`saved ${file}`);
    }
  }
  for (const p of problems) console.log(`PROBLEM ${p.slice(0, 1500)}`);
  process.exitCode = problems.length ? 1 : 0;
} finally {
  await browser.close();
}
