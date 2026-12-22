// Smoke test for the studio: node check-studio.mjs [screenshotDir]  (needs serve.mjs running)
import puppeteer from 'puppeteer-core';

const dir = process.argv[2] || '.';
const b = await puppeteer.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', defaultViewport: { width: 1600, height: 1000 } });
const p = await b.newPage();
p.on('pageerror', (e) => console.log('PAGE ERROR', e.message));
await p.goto('http://127.0.0.1:5182/reel/studio.html');
await new Promise((r) => setTimeout(r, 2500));

await p.evaluate(() => { focusScene(2); select('liftUp'); play(false); seek(10.1); });
await new Promise((r) => setTimeout(r, 400));
await p.screenshot({ path: `${dir}/st_focus.png` });

await p.evaluate(() => document.querySelector('.cb[data-id="tapGo"]').scrollIntoView({ block: 'center', inline: 'nearest' }));
const bar = await (await p.$('.cb[data-id="tapGo"]')).boundingBox();
console.log('“Tap go” bar is', Math.round(bar.width), 'px wide when the scene is focused');

const times = () => p.evaluate(() => ['tapGo', 'menuOut', 'scribble'].map((k) => C.cueTimes[k].start.toFixed(2)).join(' '));
console.log('before drag:', await times());
await p.mouse.move(bar.x + 4, bar.y + 9); await p.mouse.down();
await p.mouse.move(bar.x + 64, bar.y + 9, { steps: 6 }); await p.mouse.up();
console.log('after drag: ', await times());
await b.close();
