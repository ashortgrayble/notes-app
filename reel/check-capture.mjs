// Smoke test for capture.html: draws a word with a simulated pen, saves it, and checks the
// reel draws it from the saved strokes.   node check-capture.mjs  (needs serve.mjs running)
import puppeteer from 'puppeteer-core';

const word = process.argv[2] || 'zz-test';
const b = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', defaultViewport: { width: 1200, height: 900 } });
const p = await b.newPage();
p.on('pageerror', (e) => console.log('PAGE ERROR', e.message));
await p.goto('http://127.0.0.1:5182/reel/capture.html');
await new Promise((r) => setTimeout(r, 800));
await p.evaluate((w) => { document.querySelector('#sentence').value = w; document.querySelector('#extra').value = ''; document.querySelector('#use').click(); }, word);

const box = await (await p.$('#cv')).boundingBox();
const at = (x, y) => [box.x + (x / 1000) * box.width, box.y + (y / 300) * box.height];
async function stroke(pts) {
  await p.mouse.move(...at(...pts[0])); await p.mouse.down();
  for (const pt of pts.slice(1)) await p.mouse.move(...at(...pt), { steps: 4 });
  await p.mouse.up();
}
await stroke([[300, 140], [300, 200]]);                       // a down stroke
await stroke([[340, 200], [360, 160], [380, 150], [400, 200]]); // a hump
await p.click('#save');
await new Promise((r) => setTimeout(r, 500));
console.log('status:', await p.$eval('#status', (e) => e.textContent));
const list = await (await fetch('http://127.0.0.1:5182/reel/api/ink')).json();
console.log('ink files:', list.join(', '));
const svg = await (await fetch(`http://127.0.0.1:5182/reel/ink/${list.find((s) => s.startsWith(word.toLowerCase().slice(0, 2)))}.svg`)).text();
console.log('svg paths:', (svg.match(/<path/g) || []).length, '| viewBox', svg.match(/viewBox="([^"]+)"/)[1]);
await b.close();
