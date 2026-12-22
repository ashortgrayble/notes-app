// Local server for the reel.
//   node serve.mjs         -> http://127.0.0.1:5182/reel/studio.html   (this Mac only)
//   node serve.mjs --lan   -> also reachable from your iPad on the same Wi-Fi, for capture.html
// Serves only reel/ and the app's fonts. Other devices (in --lan mode) may only open the capture
// page and save handwriting; saving the score and rendering stay limited to this Mac.
import http from 'node:http';
import os from 'node:os';
import { readFile, writeFile, copyFile, stat, readdir, mkdir } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const inkDir = path.join(here, 'ink');
const lan = process.argv.includes('--lan');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.ttf': 'font/ttf', '.mp4': 'video/mp4', '.css': 'text/css', '.md': 'text/plain' };
const allowed = (p) => (p.startsWith('/reel/') && !p.includes('node_modules')) || p.startsWith('/Inkwell/Resources/Fonts/');
const remoteOK = (p) => ['/reel/capture.html', '/reel/score.js', '/reel/score.json', '/reel/api/ink'].includes(p) || p.startsWith('/Inkwell/Resources/Fonts/');
const isLocal = (req) => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
let job = { state: 'idle', log: '' };

const body = (req, limit = 5e6) => new Promise((res, rej) => {
  let b = ''; req.on('data', (c) => { b += c; if (b.length > limit) { rej(new Error('too large')); req.destroy(); } }); req.on('end', () => res(b));
});
// same rule as Score.inkSlug in score.js
const inkSlug = (text) => text.trim().replace(/’/g, "'").split('').map((ch) => (/[a-z0-9]/.test(ch) ? ch : /[A-Z]/.test(ch) ? '_U' + ch.toLowerCase() : ch === ' ' ? '-' : '_' + ch.charCodeAt(0))).join('');

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = decodeURIComponent(url.pathname);
  try {
    if (!isLocal(req) && !remoteOK(p)) { res.statusCode = 403; return res.end('Only the capture page is available from other devices.'); }

    if (p === '/reel/api/ink' && req.method === 'GET') {
      const files = await readdir(inkDir).catch(() => []);
      return res.end(JSON.stringify(files.filter((f) => f.endsWith('.svg')).map((f) => f.slice(0, -4))));
    }
    if (p === '/reel/api/ink' && req.method === 'POST') {
      const { text, svg, strokes, space } = JSON.parse(await body(req));
      if (typeof text !== 'string' || !text.trim() || text.length > 60) { res.statusCode = 400; return res.end('bad word'); }
      if (typeof svg !== 'string' || !svg.startsWith('<svg') || /<script|on\w+=/i.test(svg)) { res.statusCode = 400; return res.end('bad svg'); }
      await mkdir(inkDir, { recursive: true });
      const slug = inkSlug(text);
      await writeFile(path.join(inkDir, slug + '.svg'), svg);
      await writeFile(path.join(inkDir, slug + '.json'), JSON.stringify({ text, space, strokes }));
      return res.end(JSON.stringify({ ok: true, slug }));
    }
    // which score: the reel (score.json) or a feature clip (features/<name>.json)
    const scoreFile = url.searchParams.get('score') || 'score.json';
    if (!/^(score|features\/[a-z0-9-]+)\.json$/.test(scoreFile)) { res.statusCode = 400; return res.end('bad score name'); }
    if (req.method === 'POST' && p === '/reel/api/save') {
      const data = JSON.parse(await body(req));
      const file = path.join(here, scoreFile);
      await copyFile(file, file.replace(/\.json$/, '.backup.json')).catch(() => {});
      await writeFile(file, JSON.stringify(data, null, 1));
      return res.end('{"ok":true}');
    }
    if (req.method === 'POST' && p === '/reel/api/export') {
      if (job.state === 'running') return res.end(JSON.stringify(job));
      job = { state: 'running', log: '', started: Date.now() };
      const out = scoreFile === 'score.json' ? 'longhand-reel.mp4' : scoreFile.replace(/^features\/(.*)\.json$/, 'features/longhand-$1.mp4');
      const child = spawn('node', ['render.mjs', '--score', scoreFile, out], { cwd: here });
      child.stderr.on('data', (d) => { job.log = (job.log + d).slice(-800); });
      child.on('close', (code) => { job = { state: code === 0 ? 'done' : 'failed', log: job.log, file: out }; });
      return res.end(JSON.stringify(job));
    }
    if (p === '/reel/api/job') return res.end(JSON.stringify(job));
    if (!allowed(p)) { res.statusCode = 404; return res.end('not found'); }
    const file = path.join(root, p);
    if (!file.startsWith(root)) { res.statusCode = 403; return res.end(); }
    const s = await stat(file);
    if (!s.isFile()) throw new Error('nf');
    res.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream');
    res.setHeader('Cache-Control', 'no-store');
    res.end(await readFile(file));
  } catch (e) { res.statusCode = 404; res.end('not found'); }
}).listen(5182, lan ? '0.0.0.0' : '127.0.0.1', () => {
  console.log('Studio:      http://127.0.0.1:5182/reel/studio.html');
  console.log('Handwriting: http://127.0.0.1:5182/reel/capture.html');
  if (lan) {
    const ips = Object.values(os.networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => i.address);
    ips.forEach((ip) => console.log(`On your iPad: http://${ip}:5182/reel/capture.html`));
  }
});
