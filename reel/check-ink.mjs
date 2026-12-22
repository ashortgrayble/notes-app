// Contact sheet of every traced word, drawn the way the reel draws them, with stroke order
// shown by shade (first strokes darkest).   node check-ink.mjs out.png   (needs serve.mjs running)
import puppeteer from 'puppeteer-core';

const out = process.argv[2] || 'ink-sheet.png';
const names = await (await fetch('http://127.0.0.1:5182/reel/api/ink')).json();
const b = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', defaultViewport: { width: 1400, height: 900 } });
const p = await b.newPage();
await p.goto('http://127.0.0.1:5182/reel/capture.html');
await p.evaluate(async (names) => {
  document.body.innerHTML = '<div id="g" style="display:flex;flex-wrap:wrap;gap:14px;padding:20px;background:#ebebeb"></div>';
  for (const n of names) {
    const txt = await (await fetch(`/reel/ink/${n}.svg`)).text();
    const box = document.createElement('div');
    box.style.cssText = 'background:#fff;border-radius:14px;padding:6px 10px;font:11px -apple-system;color:#999';
    box.innerHTML = txt + `<div>${n}</div>`;
    const svg = box.querySelector('svg'); svg.style.height = '84px'; svg.style.width = 'auto'; svg.style.overflow = 'visible';
    const paths = [...svg.querySelectorAll('path')];
    paths.forEach((q, i) => { q.setAttribute('fill', 'none'); q.setAttribute('stroke', `hsl(250 60% ${20 + (45 * i) / Math.max(1, paths.length - 1)}%)`); q.setAttribute('stroke-width', '9'); q.setAttribute('stroke-linecap', 'round'); q.setAttribute('stroke-linejoin', 'round'); });
    document.querySelector('#g').appendChild(box);
  }
}, names);
await new Promise((r) => setTimeout(r, 300));
await (await p.$('#g')).screenshot({ path: out });
await b.close();
console.log('wrote', out);
