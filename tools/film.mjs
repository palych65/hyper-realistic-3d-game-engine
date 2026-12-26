// Records a page of the engine picture by picture. The clock of the game stands still while a picture is drawn, so
// the film is smooth however slow the computer is. Needs ffmpeg. The idea comes from the film tool of RallyBench (MIT).
//   node tools/film.mjs plan.json [--check]        --check: only the first picture of every shot, as a PNG
//   plan: { "url", "width", "height", "pixels", "fps", "out",
//           "shots": [{ "name", "run", "settle", "each", "seconds", "display" }] }
//     pixels    1 = the film is as large as the page, 2 = twice as large
//     run       JavaScript once before the shot. settle: seconds of play before the recording starts
//     each      "(t, seconds) => { ... }" before every picture: t runs from 0 to 1. Move cameras and things here
//     display   true = the whole page with its buttons, else only the picture of the engine
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { openBrowser, openGame } from './browser.mjs';

const plan = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const check = process.argv.includes('--check');
const { width = 1920, height = 1080, pixels = 1, fps = 60, out = 'films' } = plan;
fs.mkdirSync(out, { recursive: true });

// the page sends every picture here as raw pixels
let encoder = null;
const server = http.createServer((request, response) => {
  response.setHeader('Access-Control-Allow-Origin', '*');
  const parts = [];
  request.on('data', (part) => parts.push(part));
  request.on('end', () => {
    const picture = Buffer.concat(parts);
    if (!encoder || !picture.length || encoder.stdin.write(picture)) response.end('ok');
    else encoder.stdin.once('drain', () => response.end('ok'));
  });
});
await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
const address = `http://127.0.0.1:${server.address().port}/`;

const QUALITY =
  process.platform === 'darwin'
    ? ['-c:v', 'hevc_videotoolbox', '-b:v', '60M', '-tag:v', 'hvc1']
    : ['-c:v', 'libx264', '-preset', 'medium', '-crf', '14'];
const COLOURS = [
  '-colorspace',
  'bt709',
  '-color_primaries',
  'bt709',
  '-color_trc',
  'bt709',
  '-color_range',
  'tv',
];
const FILTER = ['-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p'];

function startEncoder(file, size, wholePage) {
  const input = wholePage
    ? ['-f', 'image2pipe', '-c:v', 'png', '-framerate', String(fps)]
    : ['-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', size.join('x'), '-r', String(fps)];
  const output = check
    ? ['-frames:v', '1', '-update', '1']
    : [...FILTER, ...COLOURS, ...QUALITY, '-movflags', '+faststart'];
  const process_ = spawn('ffmpeg', ['-y', '-loglevel', 'error', ...input, '-i', '-', ...output, file], {
    stdio: ['pipe', 'inherit', 'inherit'],
  });
  process_.stdin.on('error', () => {});
  return process_;
}

async function record(page, shot) {
  if (shot.run) await page.evaluate(shot.run);
  await page.evaluate((each) => {
    window.eachPicture = each ? (0, eval)(`(${each})`) : null;
  }, shot.each);
  const draw = (t, seconds, send) =>
    page.evaluate(
      async (t, seconds, dt, send) => {
        const { game } = window;
        window.eachPicture?.(t, seconds);
        game.loop.advance(dt);
        if (!send) {
          await game.engine.gpu.queue.onSubmittedWorkDone();
          return;
        }
        // the canvas holds its picture only until this task ends: copy it at once
        const { canvas } = game.engine;
        const copy = (window.filmCopy ??= new OffscreenCanvas(1, 1).getContext('2d', {
          willReadFrequently: true,
        }));
        if (copy.canvas.width !== canvas.width || copy.canvas.height !== canvas.height) {
          Object.assign(copy.canvas, { width: canvas.width, height: canvas.height });
        }
        copy.drawImage(canvas, 0, 0);
        const { data } = copy.getImageData(0, 0, canvas.width, canvas.height);
        await fetch(send, { method: 'POST', body: data });
      },
      t,
      seconds,
      1 / fps,
      send,
    );
  for (let i = Math.round((shot.settle ?? 1.5) * 30); i > 0; i--) await draw(0, 0, '');
  const size = await page.evaluate(() => [window.game.engine.canvas.width, window.game.engine.canvas.height]);
  const file = path.join(out, `${shot.name}.${check ? 'png' : 'mp4'}`);
  encoder = startEncoder(file, size, shot.display);
  const count = check ? 1 : Math.round((shot.seconds ?? 5) * fps);
  for (let i = 0; i < count; i++) {
    await draw(count > 1 ? i / (count - 1) : 0, i / fps, shot.display ? '' : address);
    if (shot.display) {
      const picture = await page.screenshot({ type: 'png', optimizeForSpeed: true });
      if (!encoder.stdin.write(picture)) await new Promise((ready) => encoder.stdin.once('drain', ready));
    }
  }
  const done = encoder;
  encoder = null;
  await new Promise((closed) => {
    done.on('close', closed);
    done.stdin.end();
  });
  console.log(
    `saved ${file}, ${shot.display ? `${width * pixels} x ${height * pixels}` : size.join(' x ')}, ${count} pictures`,
  );
}

let faults = 0;
for (const shot of plan.shots) {
  // a new browser for every shot: one fault costs one shot and not the film
  const browser = await openBrowser({ width, height, free: true });
  try {
    const { page, problems } = await openGame(browser, plan.url ?? 'http://localhost:5230/', {
      width,
      height,
      pixels,
    });
    await page.evaluate(() => {
      const { loop, engine } = window.game;
      loop.takeOver(true);
      engine.quality.scale = 1;
    });
    await record(page, shot);
    faults += problems.length;
    for (const p of problems) console.log(`PROBLEM ${shot.name}: ${p.slice(0, 600)}`);
  } catch (error) {
    faults++;
    console.log(`FAILED ${shot.name}: ${error.stack}`);
  } finally {
    await browser.close();
  }
}
server.close();
process.exit(faults ? 1 : 0);
