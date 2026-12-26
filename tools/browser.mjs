// Opens the installed Chrome without a window, with WebGPU switched on. After the tool of the same name in RallyBench (MIT).
import puppeteer from 'puppeteer-core';

const CHROME =
  process.env.CHROME ??
  {
    darwin: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    win32: `${process.env.ProgramFiles}/Google/Chrome/Application/chrome.exe`,
    linux: '/usr/bin/google-chrome',
  }[process.platform];

const FLAGS = [
  '--enable-unsafe-webgpu',
  '--enable-gpu',
  '--enable-webgpu-developer-features',
  '--no-first-run',
  '--mute-audio',
  '--autoplay-policy=no-user-gesture-required',
];

/** free = do not wait for the display: for films and for measuring the speed. */
export async function openBrowser({ width = 1600, height = 900, free = false } = {}) {
  const args = [...FLAGS, `--window-size=${width},${height}`];
  if (free) args.push('--disable-frame-rate-limit', '--disable-gpu-vsync');
  return puppeteer.launch({ executablePath: CHROME, headless: true, protocolTimeout: 180000, args });
}

/** Opens a page of the engine and waits until its game has started. Collects what goes wrong on the way. */
export async function openGame(browser, url, { width = 1600, height = 900, pixels = 1, wait = 60000 } = {}) {
  const page = await browser.newPage();
  await page.setViewport({ width, height, deviceScaleFactor: pixels });
  const problems = [];
  page.on('console', (m) => {
    if (m.type() !== 'error' && m.type() !== 'warn') return;
    const text = m.text();
    if (/favicon|\[vite\]/.test(text) || problems.includes(text)) return;
    problems.push(text);
  });
  page.on('pageerror', (e) => problems.push(e.stack ?? e.message));
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: wait });
  try {
    await page.waitForFunction('window.game?.ready || window.failed', { timeout: wait, polling: 100 });
  } catch {
    problems.push('The game did not start in time.');
  }
  const failed = await page.evaluate(() => window.failed ?? null);
  if (failed) problems.push(failed);
  return { page, problems };
}
