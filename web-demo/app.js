// Longhand, as a web page: a port of the iOS app's note editor.

const $ = (s) => document.querySelector(s);
const screen = $('#screen'), note = $('#note'), content = $('#content'), wordsEl = $('#words');
const canvas = $('#canvas'), ink = $('#ink'), scratch = $('#scratch');
const NS = 'http://www.w3.org/2000/svg';
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const TUNING = {
  pause: { touch: 450, pen: 450, mouse: 650 }, // how long the pen rests before the ink is read
  gapFactor: 0.5, gapMin: 40, gapMax: 80,      // sideways space that starts a new word
  float: { duration: 520, easing: 'cubic-bezier(.22,1,.36,1)' },
  whiteoutHold: 500,
};

// ---- The reader, in a worker -------------------------------------------------

let worker = null, calls = new Map(), nextCall = 0;
function call(message, onProgress) {
  if (!worker) {
    worker = new Worker(new URL('./recognizer-worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }) => {
      const c = calls.get(data.id);
      if (data.progress !== undefined) return c?.onProgress?.(data.progress);
      calls.delete(data.id);
      data.error ? c?.reject(new Error(data.error)) : c?.resolve(data.result);
    };
    // The worker itself couldn't start (say, offline): fail what's waiting, and allow another try.
    worker.onerror = () => { calls.forEach((c) => c.reject(new Error('The reader stopped'))); calls.clear(); worker.terminate(); worker = null; };
  }
  return new Promise((resolve, reject) => {
    calls.set(++nextCall, { resolve, reject, onProgress });
    worker.postMessage({ ...message, id: nextCall });
  });
}

function bounds(strokes) {
  const p = strokes.flat(), xs = p.map((q) => q.x), ys = p.map((q) => q.y);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

// ---- State -----------------------------------------------------------------

let words = [];          // { text, alternatives, el }
let rewriting = null;    // the word being written again
let choosing = null;     // { word, menu }
let dismissed = null;    // { word, at }: so the tap that closes a menu doesn't reopen it
let pending = 0;
let tail = Promise.resolve();

// ---- Fit the phone to the page ---------------------------------------------

let scale = 1;
function fit() {
  // Judged by the device, not the window: embedded in an iframe the window is always narrow.
  const bare = window.screen.width <= 480;
  document.body.classList.toggle('bare', bare);
  scale = bare ? 1 : Math.min(1, (innerHeight - 8) / 894, (innerWidth - 8) / 422);
  $('#fit').style.transform = `scale(${scale})`;
}
addEventListener('resize', fit);
fit();

/** A pointer event's position inside `el`, in the phone's own points. */
function local(e, el) {
  const r = el.getBoundingClientRect();
  return { x: (e.clientX - r.left) / scale, y: (e.clientY - r.top) / scale };
}
function frameIn(el, root) {
  const a = el.getBoundingClientRect(), b = root.getBoundingClientRect();
  return { x: (a.left - b.left) / scale, y: (a.top - b.top) / scale, w: a.width / scale, h: a.height / scale };
}

// ---- Words -----------------------------------------------------------------

const capitalize = (t) => t.charAt(0).toUpperCase() + t.slice(1);
const startsSentence = (i) => i <= 0 || /[.!?]$/.test(words[i - 1].text);

function makeWord(text, alternatives) {
  const el = document.createElement('button');
  el.className = 'word';
  el.innerHTML = '<span class="txt"></span>';
  const word = { text, alternatives, el };
  el.onclick = () => tapWord(word);
  return word;
}

function render() {
  for (const w of words) {
    w.el.firstChild.textContent = w.text;
    w.el.classList.toggle('unsure', w.alternatives.length > 0);
    w.el.classList.toggle('focus', choosing?.word === w);
    w.el.classList.toggle('dim', !!choosing && choosing.word !== w);
    w.el.classList.toggle('rewriting', rewriting === w);
    w.el.setAttribute('aria-label', w.text + (rewriting === w ? ', cancel rewriting' : ''));
  }
  $('#erase').disabled = $('#trash').disabled = !words.length;
  $('#prompt').classList.toggle('off', words.length > 0);
  screen.classList.toggle('busy', pending > 0);
}

/** Changes the note, then lets the words that moved settle into their new places. */
function reflow(change) {
  const before = new Map(words.map((w) => [w, [w.el.offsetLeft, w.el.offsetTop]]));
  change();
  words.forEach((w, i) => { if (wordsEl.children[i] !== w.el) wordsEl.insertBefore(w.el, wordsEl.children[i] ?? null); });
  while (wordsEl.children.length > words.length) wordsEl.lastChild.remove();
  render();
  for (const w of words) {
    const old = before.get(w);
    if (!old || calm.matches) continue;
    const dx = old[0] - w.el.offsetLeft, dy = old[1] - w.el.offsetTop;
    // Along its line a word slides; onto another line it fades, so it never cuts across the text.
    if (dy) w.el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 260, easing: 'ease-out' });
    else if (dx) w.el.animate([{ transform: `translateX(${dx}px)` }, { transform: 'none' }], { duration: 260, easing: 'cubic-bezier(.45,0,.55,1)' });
  }
}

/** A new word starts small and soft where it was written, and floats up into the note. */
function floatFrom(word, launch) {
  word.el.scrollIntoView({ block: 'nearest', behavior: 'instant' });
  if (calm.matches) return word.el.animate([{ opacity: 0 }, { opacity: 1 }], 150);
  const f = frameIn(word.el, screen);
  const dx = launch.x - (f.x + f.w / 2), dy = launch.y - (f.y + f.h / 2);
  // The note clips its contents, so the word travels in a layer above and is swapped in on landing.
  const flyer = document.createElement('div');
  flyer.className = 'serif';
  flyer.textContent = word.text;
  flyer.style.cssText = `position:absolute;left:${f.x}px;top:${f.y}px;font-size:26px;line-height:31px;white-space:nowrap`;
  $('#menuLayer').append(flyer);
  word.el.style.visibility = 'hidden';
  flyer.animate([
    { transform: `translate(${dx}px,${dy}px) scale(.95)`, filter: 'blur(2px)', opacity: 0 },
    { opacity: 1, offset: 0.3 },
    { transform: 'none', filter: 'blur(0)', opacity: 1 },
  ], TUNING.float).finished.finally(() => { flyer.remove(); word.el.style.visibility = ''; });
}

function removeWords(gone) {
  gone.forEach((w) => w.el.classList.add('gone'));
  setTimeout(() => {
    if (gone.includes(rewriting)) setRewriting(null);
    reflow(() => { words = words.filter((w) => !gone.includes(w)); });
  }, 260);
}

function tapWord(word) {
  if (justStruck) return;
  if (rewriting === word) { setRewriting(null); return; }
  if (dismissed?.word === word && performance.now() - dismissed.at < 600) { dismissed = null; return; }
  if (!screen.classList.contains('ready')) return;
  word.alternatives.length ? openMenu(word) : setRewriting(word);
}

// ---- The menu of other readings --------------------------------------------

function openMenu(word) {
  closeMenu();
  const menu = document.createElement('div');
  menu.className = 'menu serif';
  const row = (label, action) => {
    const b = document.createElement('button');
    b.append(label);
    b.onclick = action;
    menu.append(b);
    return b;
  };
  word.alternatives.forEach((alt) => {
    const s = document.createElement('span');
    s.textContent = alt;
    row(s, () => {
      closeMenu();
      reflow(() => { word.alternatives = word.alternatives.map((a) => (a === alt ? word.text : a)); word.text = alt; });
    });
  });
  const again = document.createElement('span');
  again.textContent = 'Write it again';
  const b = row($('#rewriting svg').cloneNode(true), () => { closeMenu(); setRewriting(word); });
  b.className = 'again';
  b.append(again);

  const f = frameIn(word.el, screen), h = word.alternatives.length * 46 + 46;
  let y = f.y + f.h + 6;
  const limit = frameIn($('#panel'), screen).y - 8;
  if (y + h > limit && f.y - h - 6 > 50) y = f.y - h - 6;
  menu.style.left = Math.min(Math.max(f.x, 16), screen.clientWidth - 226) + 'px';
  menu.style.top = y + 'px';
  $('#menuLayer').append(menu);
  menu.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 120, easing: 'ease-out' });
  // Rows rise in one after another once the card has faded in.
  [...menu.children].forEach((r, i) => r.animate(
    [{ opacity: 0, transform: calm.matches ? 'none' : 'translateY(8px)' }, { opacity: 1, transform: 'none' }],
    { duration: 220, delay: 80 + i * 45, easing: 'ease-out', fill: 'backwards' }));
  choosing = { word, menu };
  render();
  if (word.el.matches(':focus-visible')) menu.firstChild.focus();
}

function closeMenu() {
  if (!choosing) return;
  const { menu } = choosing;
  menu.classList.add('out');
  setTimeout(() => menu.remove(), 150);
  choosing = null;
  render();
}

addEventListener('pointerdown', (e) => {
  if (choosing && !choosing.menu.contains(e.target)) {
    dismissed = { word: choosing.word, at: performance.now() };
    closeMenu();
  }
}, true);
addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (choosing) { const { el } = choosing.word; closeMenu(); el.focus(); } else if (rewriting) setRewriting(null);
});

// ---- Tape ------------------------------------------------------------------

/** Masking tape with torn ends. `settle` 0..1 presses the free right end down; `peel` 0..1 lifts it off. */
function tapePath(w, h, settle, peel) {
  const lift = 1 - settle, front = w * (1 - peel), steps = 16, tear = 2.5;
  const bent = (x) => {
    const t = x / w;
    let dx = lift * 10 * t * t, dy = -lift * 18 * t ** 2.2;
    if (x > front) { const s = ((x - front) / w) ** 1.6; dy -= 30 * s; dx += 14 * s; }
    return [x - dx, dy];
  };
  const p = [];
  for (let i = 0; i <= steps; i++) p.push(bent((w * i) / steps));
  const end = bent(w);
  [0.18, 0.36, 0.54, 0.72, 1].forEach((y, i) => p.push([end[0] - (i % 2 ? 0 : tear), end[1] + h * y]));
  for (let i = steps - 1; i >= 0; i--) { const [x, y] = bent((w * i) / steps); p.push([x, y + h]); }
  [0.82, 0.64, 0.46, 0.28, 0.12].forEach((y, i) => p.push([i % 2 ? 0 : tear, h * y]));
  return 'M' + p.map(([x, y]) => x.toFixed(1) + ' ' + y.toFixed(1)).join('L') + 'Z';
}
function makeTape(width) {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', 'tape');
  svg.append(document.createElementNS(NS, 'path'));
  svg.draw = (settle, peel) => svg.firstChild.setAttribute('d', tapePath(width + 24, 24, settle, peel));
  svg.draw(1, 0);
  return svg;
}
function run(ms, step) {
  return new Promise((done) => {
    const t0 = performance.now();
    const tick = (now) => { const t = Math.min(1, Math.max(0, now - t0) / ms); step(t); t < 1 ? requestAnimationFrame(tick) : done(); };
    requestAnimationFrame(tick);
  });
}
function stickTape(word) {
  const tape = makeTape(word.el.offsetWidth);
  word.el.append(tape);
  if (calm.matches) return;
  tape.draw(0, 0);
  // A spring: response 0.42s, damping 0.68, like the app's.
  const w0 = (2 * Math.PI) / 0.42, z = 0.68, wd = w0 * Math.sqrt(1 - z * z);
  run(700, (t) => {
    if (tape.peeling) return;
    const s = t * 0.7;
    tape.draw(t === 1 ? 1 : 1 - Math.exp(-z * w0 * s) * (Math.cos(wd * s) + ((z * w0) / wd) * Math.sin(wd * s)), 0);
  });
}
function peelTape(word) {
  const tape = word.el.querySelector('.tape');
  if (!tape) return;
  if (calm.matches) return tape.remove();
  tape.peeling = true;
  run(260, (t) => { tape.draw(1, t * t); tape.style.opacity = 1 - Math.max(0, (t - 0.6) / 0.4); }).then(() => tape.remove());
}

/** After a rewrite, the taped old word stays under the new one until it lands, then fades. */
async function leaveWhiteout(word) {
  const el = document.createElement('div');
  el.className = 'whiteout serif';
  el.style.left = wordsEl.offsetLeft + word.el.offsetLeft + 'px';
  el.style.top = wordsEl.offsetTop + word.el.offsetTop + 'px';
  const old = document.createElement('span');
  old.textContent = word.text;
  el.append(old, makeTape(word.el.offsetWidth));
  $('#whiteouts').append(el);
  await wait(calm.matches ? 0 : TUNING.whiteoutHold);
  el.style.opacity = 0;
  await wait(450);
  el.remove();
}

function setRewriting(word) {
  if (rewriting && rewriting !== word) peelTape(rewriting);
  if (word && rewriting !== word) stickTape(word);
  rewriting = word;
  screen.classList.toggle('rewrite', !!word);
  $('#cancel').tabIndex = word ? 0 : -1;
  if (word) {
    setReading(false);
    const b = document.createElement('b');
    b.textContent = `“${word.text}”`;
    $('#rewriting span').replaceChildren('Rewriting ', b);
    word.el.scrollIntoView({ block: 'nearest', behavior: calm.matches ? 'instant' : 'smooth' });
  }
  render();
}

// ---- Striking words out ----------------------------------------------------

let strike = null, justStruck = false;
const isStrike = (b, min) => b.w >= min && b.h <= 44 && b.w >= b.h * 1.4;

note.addEventListener('pointerdown', (e) => {
  if (e.button || strike) return;
  justStruck = false;
  strike = { id: e.pointerId, points: [local(e, content)] };
  scratch.classList.remove('on', 'fade');
});
addEventListener('pointermove', (e) => {
  if (strike?.id !== e.pointerId) return;
  strike.points.push(local(e, content));
  scratch.firstChild.setAttribute('d', 'M' + strike.points.map((p) => `${p.x} ${p.y}`).join('L'));
  scratch.classList.toggle('on', isStrike(bounds([strike.points]), 12));
});
addEventListener('pointerup', (e) => {
  if (strike?.id !== e.pointerId) return;
  const b = bounds([strike.points]), moved = Math.hypot(b.w, b.h) > 10;
  strike = null;
  if (!moved) {
    if (!e.target.closest?.('.word')) setReading(true); // a tap on the page puts the strip away
    return;
  }
  justStruck = true;
  setTimeout(() => { justStruck = false; }, 50);
  scratch.classList.add('fade');
  if (!isStrike(b, 28)) return;
  const mid = b.y + b.h / 2;
  const hit = words.filter((w) => {
    const f = frameIn(w.el, content);
    return mid >= f.y - 4 && mid <= f.y + f.h + 4 && Math.min(b.x + b.w, f.x + f.w) - Math.max(b.x, f.x) >= f.w * 0.5;
  });
  if (hit.length) removeWords(hit);
});
addEventListener('pointercancel', (e) => {
  if (strike?.id === e.pointerId) { strike = null; scratch.classList.remove('on'); }
});

// ---- Writing ---------------------------------------------------------------

let current = null; // { strokes, g }: the word being written
let stroke = null;  // { id, points, path }
let timer = 0;

function strokePath(pts) {
  if (pts.length === 1) return `M${pts[0].x} ${pts[0].y}l.01 0`;
  let d = `M${pts[0].x} ${pts[0].y}`;
  for (let i = 1; i < pts.length - 1; i++) d += `Q${pts[i].x} ${pts[i].y} ${(pts[i].x + pts[i + 1].x) / 2} ${(pts[i].y + pts[i + 1].y) / 2}`;
  const last = pts[pts.length - 1];
  return d + `L${last.x} ${last.y}`;
}

/** Letters, i-dots and t-bars sit close to their word; a real gap means a new word. */
function belongs(s, w) {
  const limit = Math.min(Math.max(Math.max(w.h, s.h) * TUNING.gapFactor, TUNING.gapMin), TUNING.gapMax);
  const dx = Math.max(0, s.x - (w.x + w.w), w.x - (s.x + s.w));
  const dy = Math.max(0, s.y - (w.y + w.h), w.y - (s.y + s.h));
  return dx <= limit && dy <= Math.max(w.h * 0.6, 20);
}

canvas.addEventListener('pointerdown', (e) => {
  if (e.button || stroke || !screen.classList.contains('ready')) return;
  e.preventDefault();
  clearTimeout(timer);
  canvas.setPointerCapture(e.pointerId);
  const path = document.createElementNS(NS, 'path');
  stroke = { id: e.pointerId, points: [local(e, canvas)], path };
  path.setAttribute('d', strokePath(stroke.points));
  ink.append(path);
});
canvas.addEventListener('pointermove', (e) => {
  if (stroke?.id !== e.pointerId) return;
  const events = e.getCoalescedEvents?.() ?? [];
  for (const m of events.length ? events : [e]) stroke.points.push(local(m, canvas));
  stroke.path.setAttribute('d', strokePath(stroke.points));
});
function endStroke(e) {
  if (stroke?.id !== e.pointerId) return;
  const { points, path } = stroke;
  stroke = null;
  // Starting a new word means the one before it is done.
  if (current && !rewriting && !belongs(bounds([points]), bounds(current.strokes))) commit();
  if (!current) { current = { strokes: [], g: document.createElementNS(NS, 'g') }; ink.append(current.g); }
  current.strokes.push(points);
  current.g.append(path);
  clearTimeout(timer);
  timer = setTimeout(commit, TUNING.pause[e.pointerType] ?? 650);
}
canvas.addEventListener('pointerup', endStroke);
canvas.addEventListener('pointercancel', endStroke);

/** Takes a word's ink off the strip and reads it. Words land in the order they were written. */
function commit() {
  if (!current) return;
  const { strokes, g } = current;
  current = null;
  const b = bounds(strokes), at = frameIn(canvas, screen);
  const launch = { x: at.x + b.x + b.w / 2, y: at.y + b.y + b.h / 2 };
  const target = rewriting;
  closeMenu();
  pending++;
  render();
  tail = tail.then(async () => {
    try {
      // A lone dot is a full stop for the word before it.
      if (Math.max(b.w, b.h) < 9) {
        const last = words.at(-1);
        if (last && !target && !/[.!?]$/.test(last.text)) reflow(() => { last.text += '.'; });
        return;
      }
      const index = target ? words.indexOf(target) : words.length;
      if (index < 0) return; // the word was deleted while it was being rewritten
      const first = startsSentence(index);
      const reading = await call({ type: 'read', strokes, first });
      if (reading) land(reading, target, launch);
    } catch (err) {
      console.error('Could not read that word', err);
    } finally {
      pending--;
      g.style.opacity = 0;
      setTimeout(() => g.remove(), 320);
      render();
    }
  });
}

function land({ text, alternatives }, target, launch) {
  const index = target ? words.indexOf(target) : words.length;
  if (index < 0) return;
  const cased = startsSentence(index) ? capitalize : (t) => t;
  const stop = target && /\.$/.test(target.text) ? '.' : '';
  const word = makeWord(cased(text) + stop, alternatives.map((a) => cased(a) + stop));
  if (target) leaveWhiteout(target);
  if (target && rewriting === target) {
    target.el.querySelector('.tape')?.remove(); // the whiteout's copy takes over
    rewriting = null;
    setRewriting(null);
  }
  reflow(() => { words = target ? words.map((w) => (w === target ? word : w)) : [...words, word]; });
  floatFrom(word, launch);
}

// ---- The panel -------------------------------------------------------------

function setReading(on) {
  if (!screen.classList.contains('ready') || on === screen.classList.contains('reading')) return;
  clearTimeout(timer);
  if (on) { commit(); setRewriting(null); }
  screen.classList.toggle('reading', on);
  $('#collapsed').tabIndex = on ? 0 : -1;
}
$('#collapsed').onclick = () => setReading(false);
$('#cancel').onclick = () => setRewriting(null);
$('#erase').onclick = () => { if (words.length) removeWords([words.at(-1)]); };
$('#trash').onclick = () => removeWords([...words]);

let grab = null;
$('#handle').onpointerdown = (e) => { grab = e.clientY; e.currentTarget.setPointerCapture(e.pointerId); };
$('#handle').onclick = (e) => {
  const dy = grab === null || !e.detail ? 0 : e.clientY - grab;
  grab = null;
  setReading(Math.abs(dy) > 16 ? dy > 0 : !screen.classList.contains('reading'));
};

// ---- Loading the reader (only when asked) ----------------------------------

const remember = { get: () => { try { return localStorage.getItem('longhand.loaded'); } catch { return null; } },
                   set: () => { try { localStorage.setItem('longhand.loaded', '1'); } catch { /* private window */ } } };

async function start() {
  screen.classList.add('loading');
  $('#status').textContent = 'Getting the handwriting reader ready…';
  let shown = 0;
  try {
    await call({ type: 'load' }, (p) => {
      shown = Math.max(shown, p);
      $('#progress i').style.transform = `scaleX(${shown})`;
      $('#progress').setAttribute('aria-valuenow', Math.round(shown * 100));
    });
    remember.set();
    screen.classList.add('ready');
  } catch (err) {
    console.error(err);
    $('#start').textContent = 'Try again';
    $('#status').textContent = 'The handwriting reader couldn’t load. Check your connection and try again.';
  }
  screen.classList.remove('loading');
}
$('#start').onclick = start;
if (remember.get()) start(); // already downloaded on an earlier visit
