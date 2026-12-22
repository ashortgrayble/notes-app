// Renders a score through index.html.
//   node render.mjs [out.mp4]                                -> the full reel (score.json)
//   node render.mjs --score features/fix.json out.mp4        -> a feature clip
//   node render.mjs --all                                    -> the reel and every feature clip
//   node render.mjs [--score file] --frames 1,5,9            -> PNG stills at those seconds (./stills)
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import { mkdirSync, readdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

let args = process.argv.slice(2);
const take = (flag) => { const i = args.indexOf(flag); if (i < 0) return null; const v = args[i + 1]; args.splice(i, 2); return v; };
const score = take('--score') || 'score.json';
const frames = take('--frames');
const all = args.includes('--all'); args = args.filter((a) => a !== '--all');

const browser = await puppeteer.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  args: ['--allow-file-access-from-files', '--force-color-profile=srgb'],
  defaultViewport: { width: 1080, height: 1080, deviceScaleFactor: 1 },
});
// seek, then wait for Chrome to actually paint that frame before the screenshot
const paint = (t) => { window.seek(t); return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); };

async function open(file) {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.error('page error:', e.message));
  await page.goto(pathToFileURL(path.resolve('index.html')).href + '?score=' + encodeURIComponent(file));
  return [page, await page.evaluate(() => window.ready)];
}

async function render(file, out) {
  const [page, info] = await open(file);
  const ff = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(info.fps), '-i', '-',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '14', '-preset', 'slow', '-movflags', '+faststart', out], { stdio: ['pipe', 'inherit', 'inherit'] });
  const n = Math.round(info.duration * info.fps);
  for (let i = 0; i < n; i++) {
    await page.evaluate(paint, i / info.fps);
    const png = await page.screenshot({ type: 'png' });
    if (!ff.stdin.write(png)) await new Promise((r) => ff.stdin.once('drain', r));
  }
  ff.stdin.end(); await new Promise((r) => ff.on('close', r));
  await page.close();
  console.log(`wrote ${out} (${info.duration.toFixed(1)}s)`);
}

if (frames) {
  const [page] = await open(score);
  mkdirSync('stills', { recursive: true });
  for (const s of frames.split(',').map(Number)) {
    await page.evaluate(paint, s);
    await page.screenshot({ path: `stills/t${String(s).replace('.', '_')}.png` });
  }
} else if (all) {
  await render('score.json', 'longhand-reel.mp4');
  for (const f of readdirSync('features').filter((f) => f.endsWith('.json')).sort()) {
    await render('features/' + f, 'features/longhand-' + f.replace('.json', '.mp4'));
  }
} else {
  await render(score, args[0] || (score === 'score.json' ? 'longhand-reel.mp4' : score.replace('.json', '.mp4')));
}
await browser.close();
