// Builds the scores: the full highlight reel, and one short clip per feature for the website.
//   node gen-score.mjs              writes features/*.json (always) and score.json (only if missing)
//   node gen-score.mjs --force      also replaces score.json (the studio's edits to it are lost)
// The studio edits these files directly; this script is for starting over.
import { writeFileSync, existsSync, readFileSync, mkdirSync } from 'node:fs';

// ---------- The sentence (from the handwriting page) and the story.
const SENTENCE = JSON.parse(readFileSync(new URL('./ink/source-layout.json', import.meta.url))).words.map(([t]) => t);
const STORY = {
  // the recognizer reads one word wrong; tapping it offers the right one
  misread: { word: 'lovely', shownAs: 'lonely', choices: ['lovely', 'lively', 'lowly'] },
  // a slip of the pen: a word written twice, struck out with one line
  extra: { word: 'a', before: 'very' },
  // a misread with no right choice on offer, so the word is written again
  rewrite: { word: 'very', shownAs: 'every' },
};

// What's on the page in each video. The feature clips each show just their own fix.
const MODES = {
  reel: { file: 'score.json', misread: true, extra: true, rewrite: true },
  write: { file: 'features/write.json', misread: false, extra: false, rewrite: false },
  fix: { file: 'features/fix.json', misread: true, extra: false, rewrite: false },
  scribble: { file: 'features/scribble.json', misread: false, extra: true, rewrite: false },
  rewrite: { file: 'features/rewrite.json', misread: false, extra: false, rewrite: true },
};

const slug = (text) => text.trim().split('').map((ch) => (/[a-z0-9]/.test(ch) ? ch : /[A-Z]/.test(ch) ? '_U' + ch.toLowerCase() : ch === ' ' ? '-' : '_' + ch.charCodeAt(0))).join('');
function inkLength(text) {
  try {
    const svg = readFileSync(new URL(`./ink/${slug(text)}.svg`, import.meta.url), 'utf8');
    let total = 0;
    for (const [, d] of svg.matchAll(/d="([^"]+)"/g)) {
      const n = d.match(/-?[\d.]+/g).map(Number);
      for (let i = 2; i + 1 < n.length; i += 2) total += Math.hypot(n[i] - n[i - 2], n[i + 1] - n[i - 1]);
    }
    return total;
  } catch { return null; }
}
// Pen speed: brisk. Time comes from each word's traced stroke length.
const writeDur = (text) => { const len = inkLength(text); return Math.round((len ? 0.08 + len / 3900 : 0.18 + 0.03 * text.length) * 100) / 100; };

const STYLE = {
  tempo: 0.92,
  curves: {
    // Calm: long, soft decelerations; springs that barely overshoot.
    'Ease out': { type: 'bezier', v: [0.22, 0.7, 0.3, 1] },
    'Glide': { type: 'bezier', v: [0.55, 0, 0.3, 1] },
    'Drawer': { type: 'bezier', v: [0.3, 0.7, 0.12, 1] },
    'Settle': { type: 'spring', bounce: 0.04 },
    'Soft pop': { type: 'spring', bounce: 0.12 },
    'Pen': { type: 'bezier', v: [0.35, 0.05, 0.65, 0.95] },
    'Lift away': { type: 'bezier', v: [0.4, 0, 0.55, 0.85] },
    'Dolly': { type: 'bezier', v: [0.55, 0, 0.1, 1] },
    'Linear': { type: 'linear' },
  },
  roles: {
    enter: 'Ease out', exit: 'Ease out', move: 'Glide', panel: 'Drawer', land: 'Settle',
    lift: 'Settle', press: 'Ease out', write: 'Pen', tape: 'Soft pop', peel: 'Lift away', camera: 'Dolly',
  },
  params: {
    cameraZoom: 1,
    liftScale: 1.05, liftRise: 2, liftShadow: 0.22, dimOpacity: 0.35,
    landMorph: 0.5, landArc: 0.25, floatBlur: 2, rowStagger: 0.16,
    tapeOpacity: 0.74, fingerSize: 44, inkWeight: 3.6,
  },
};
try { const info = JSON.parse(readFileSync(new URL('./ink/trace-info.json', import.meta.url))); STYLE.params.inkWeight = Math.round(info.penUnits * (84 / 220) * 10) / 10; } catch {}

const WIDE = [201, 437, 1.08], WRITING = [201, 372, 1.5], CLOSE = [201, 250, 2.05];

function build(modeName) {
  const mode = MODES[modeName];
  // ---- the words as written, and which word plays which part
  const written = [...SENTENCE];
  if (mode.extra) written.splice(written.indexOf(STORY.extra.before), 0, STORY.extra.word);
  const find = (t) => written.indexOf(t);
  const iMis = find(STORY.misread.word), iRe = find(STORY.rewrite.word);
  const iScr = mode.extra ? written.indexOf(STORY.extra.before) - 1 : iRe;
  const wid = (i) => 'w' + i, REWRITE_INK = 'ink' + written.length;
  const added = mode.rewrite ? [wid(written.length)] : [];
  const shown = (i) => (mode.misread && i === iMis ? STORY.misread.shownAs : mode.rewrite && i === iRe ? STORY.rewrite.shownAs : written[i]);

  // ---- cue helpers: a cue chains after the previous one unless told otherwise
  const cues = []; let last = null;
  const cue = (c) => { const full = { gap: 0, ...c }; if (!('after' in c) && !('with' in c) && !c.absolute && last) full.after = last; delete full.absolute; cues.push(full); last = full.id; return full.id; };
  const after = (id, gap, c) => cue({ ...c, after: id, gap });
  const withCue = (id, gap, c) => cue({ ...c, with: id, gap });
  // a state that's already true when the clip starts
  const preset = (track, value, scene, label) => cue({ id: 'set-' + track, scene, label, track, from: value, to: value, dur: 0.001, curve: 'Linear', absolute: true, gap: 0 });
  const startPage = (scene) => {
    preset('push', 1, scene, 'Note already open');
    preset('prompt', 0, scene, 'Prompt already gone');
    preset('panel', 0, scene, 'Panel tucked away');
    written.forEach((_, i) => preset('land.' + wid(i), 1, scene, `“${shown(i)}” on the page`));
  };

  // ---- the beats
  const writeAll = (scene, startAfter, startGap) => {
    let prev = startAfter;
    written.forEach((text, i) => {
      const w = cue({ id: 'write' + i, scene, label: `Write “${text}”`, kind: 'write', ink: 'ink' + i, dur: writeDur(text), curve: 'role:write', ...(prev ? { after: prev, gap: i === 0 ? startGap : 0.05 } : { absolute: true, gap: startGap }) });
      const land = after(w, 0.06, { id: 'land' + i, scene, label: `“${shown(i)}” floats up`, track: 'land.' + wid(i), from: 0, to: 1, dur: 0.75, curve: 'role:land' });
      withCue(land, 0, { id: 'inkOut' + i, scene, label: `Ink “${text}” lifts off`, track: 'fade.ink' + i, from: 0, to: 1, dur: 0.32, curve: 'role:exit' });
      if (i === 0) withCue(land, 0, { id: 'promptOut', scene, label: 'Prompt fades', track: 'prompt', from: 1, to: 0, dur: 0.4, curve: 'role:exit' });
      prev = w;
    });
    return 'land' + (written.length - 1);
  };
  const fixWord = (scene, startAfter, gap) => {
    const M = STORY.misread;
    const tap = cue({ id: 'tapSo', scene, label: `Tap “${M.shownAs}”`, kind: 'tap', target: wid(iMis) + '.c', dur: 0.18, curve: 'role:press', ...(startAfter ? { after: startAfter, gap } : { absolute: true, gap }) });
    withCue(tap, 0.08, { id: 'liftUp', scene, label: 'Word lifts', track: 'lift', from: 0, to: 1, dur: 0.6, curve: 'role:lift' });
    withCue(tap, 0.08, { id: 'dimIn', scene, label: 'Other words step back', track: 'dim', from: 0, to: 1, dur: 0.3, curve: 'role:enter' });
    withCue(tap, 0.1, { id: 'menuIn', scene, label: 'Menu opens', track: 'menu', from: 0, to: 1, dur: 0.26, curve: 'role:enter' });
    withCue('menuIn', 0.05, { id: 'rowsIn', scene, label: 'Choices rise in', track: 'rows', from: 0, to: 1, dur: 0.42, curve: 'Linear' });
    after('menuIn', 0.75, { id: 'tapGo', scene, label: `Tap “${M.choices[0]}”`, kind: 'tap', target: 'menu.row0', dur: 0.18, curve: 'role:press' });
    withCue('tapGo', 0.03, { id: 'rowPress', scene, label: 'Row highlights', track: 'pick', from: 0, to: 1, dur: 0.1, curve: 'role:press' });
    after('tapGo', 0, { id: 'menuOut', scene, label: 'Menu closes', track: 'menu', from: 1, to: 0, dur: 0.2, curve: 'role:exit' });
    withCue('menuOut', 0, { id: 'dimOut', scene, label: 'Words come back', track: 'dim', from: 1, to: 0, dur: 0.3, curve: 'role:exit' });
    withCue('menuOut', 0.04, { id: 'swapGo', scene, label: `“${M.shownAs}” becomes “${M.choices[0]}”`, track: 'swap', from: 0, to: 1, dur: 0.4, curve: 'role:enter' });
    return withCue('swapGo', 0.15, { id: 'liftDown', scene, label: 'Word settles', track: 'lift', from: 1, to: 0, dur: 0.55, curve: 'role:lift' });
  };
  const strike = (scene, startAfter, gap) => {
    cue({ id: 'scribble', scene, label: `Strike through the extra “${STORY.extra.word}”`, kind: 'scribble', dur: 0.32, curve: 'role:write', ...(startAfter ? { after: startAfter, gap } : { absolute: true, gap }) });
    after('scribble', 0.12, { id: 'scribbleOut', scene, label: 'Word and line fade', track: 'scribble.fade', from: 0, to: 1, dur: 0.4, curve: 'role:exit' });
    return after('scribbleOut', -0.06, { id: 'closeGap', scene, label: 'Line closes up', track: 'close', from: 0, to: 1, dur: 0.6, curve: 'role:move' });
  };
  const rewrite = (scene, startAfter, gap) => {
    const R = STORY.rewrite;
    cue({ id: 'tapThis', scene, label: `Tap “${R.shownAs}”`, kind: 'tap', target: wid(iRe) + '.c', dur: 0.18, curve: 'role:press', ...(startAfter ? { after: startAfter, gap } : { absolute: true, gap }) });
    withCue('tapThis', 0.08, { id: 'tapeOn', scene, label: 'Tape goes on', track: 'tape.settle', from: 0, to: 1, dur: 0.6, curve: 'role:tape' });
    withCue('tapeOn', 0, { id: 'wordDim', scene, label: 'Word dims under tape', track: 'rewrite.dim', from: 0, to: 1, dur: 0.35, curve: 'role:enter' });
    after('tapeOn', -0.12, { id: 'panelUp', scene, label: 'Panel rises to rewrite', track: 'panel2', from: 0, to: 1, dur: 0.6, curve: 'role:panel' });
    withCue('panelUp', 0.12, { id: 'rewriteUi', scene, label: 'Title and Cancel appear', track: 'rewrite.ui', from: 0, to: 1, dur: 0.35, curve: 'role:enter' });
    after('panelUp', 0.35, { id: 'writeRe', scene, label: `Write “${R.word}”`, kind: 'write', ink: REWRITE_INK, dur: writeDur(R.word) * 1.4, curve: 'role:write' });
    // Like correction tape: the new word lands on top of the tape, then the tape and the old
    // word fade away beneath it, and the line settles around the new word.
    after('writeRe', 0.35, { id: 'landRe0', scene, label: `“${R.word}” floats onto the tape`, track: 'land.' + added[0], from: 0, to: 1, dur: 0.75, curve: 'role:land' });
    withCue('landRe0', 0, { id: 'inkOutRe', scene, label: 'Ink lifts off', track: 'fade.' + REWRITE_INK, from: 0, to: 1, dur: 0.32, curve: 'role:exit' });
    withCue('landRe0', 0.15, { id: 'panelAway', scene, label: 'Panel tucks away', track: 'rewrite.out', from: 0, to: 1, dur: 0.55, curve: 'role:panel' });
    after('landRe0', -0.2, { id: 'underOut', scene, label: `Tape and “${R.shownAs}” fade underneath`, track: 'under', from: 0, to: 1, dur: 0.45, curve: 'role:exit' });
    return after('underOut', -0.1, { id: 'reflow', scene, label: 'Line settles around the new word', track: 'swap2', from: 0, to: 1, dur: 0.5, curve: 'role:move' });
  };
  const camera = (id, scene, ref, how, gap, from, to, dur, label) => cue({ id, scene, label, track: 'cam', from, to, dur, curve: 'role:camera', [how]: ref, gap });

  let scenes;
  if (modeName === 'reel') {
    scenes = [{ id: 'open', name: 'Open a note' }, { id: 'write', name: 'Write' }, { id: 'fix', name: 'Fix a word' }, { id: 'scribble', name: 'Strike out' }, { id: 'rewrite', name: 'Rewrite' }];
    cue({ id: 'tapPencil', scene: 'open', label: 'Tap the pencil', kind: 'tap', target: 'pencil', dur: 0.18, curve: 'role:press', gap: 1.0, absolute: true });
    withCue('tapPencil', 0.08, { id: 'push', scene: 'open', label: 'Note slides in', track: 'push', from: 0, to: 1, dur: 0.7, curve: 'role:panel' });
    const lastLand = writeAll('write', 'push', 0.55);
    after(lastLand, 0.5, { id: 'panelDown', scene: 'fix', label: 'Panel tucks away', track: 'panel', from: 1, to: 0, dur: 0.55, curve: 'role:panel' });
    const settled = fixWord('fix', 'panelDown', 0.55);
    const closed = strike('scribble', settled, 0.7);
    const landed = rewrite('rewrite', closed, 0.7);
    camera('camWrite', 'open', 'push', 'with', 0.25, WIDE, WRITING, 1.7, 'Camera pushes in to the writing');
    camera('camWord', 'fix', 'panelDown', 'after', -0.35, WRITING, CLOSE, 1.5, 'Camera moves close on the words');
    camera('camRewrite', 'rewrite', 'panelUp', 'with', -0.1, CLOSE, WRITING, 1.4, 'Camera frames the rewrite');
    camera('camOut', 'rewrite', landed, 'after', 0.35, WRITING, WIDE, 1.8, 'Camera pulls back');
  } else if (modeName === 'write') {
    scenes = [{ id: 'write', name: 'Write, and words float up' }];
    preset('push', 1, 'write', 'Note already open');
    preset('cam', WRITING, 'write', 'Framed on the writing');
    writeAll('write', null, 0.6);
  } else {
    const name = { fix: 'Tap a misread word', scribble: 'Strike out a word', rewrite: 'Rewrite a word' }[modeName];
    scenes = [{ id: modeName, name }];
    startPage(modeName);
    preset('cam', modeName === 'rewrite' ? WRITING : CLOSE, modeName, 'Camera framing');
    if (modeName === 'fix') fixWord('fix', null, 0.7);
    if (modeName === 'scribble') strike('scribble', null, 0.7);
    if (modeName === 'rewrite') rewrite('rewrite', null, 0.7);
  }

  const zig = [[-40, 7], [40, -7]]; // one angled strike, scaled to the word's width
  return {
    fps: 30, size: 1080, tempo: STYLE.tempo, tail: modeName === 'reel' ? 1.4 : 1.3,
    mode: modeName, scenes, curves: STYLE.curves, roles: STYLE.roles, params: { ...STYLE.params }, cues,
    demo: { misread: wid(iMis), choices: STORY.misread.choices, scribble: wid(iScr), rewrite: wid(iRe), added, rewriteInk: REWRITE_INK },
    words: [
      ...written.map((text, i) => (mode.misread && i === iMis ? { id: wid(i), text: STORY.misread.shownAs, corrected: STORY.misread.choices[0], dotted: true }
        : { id: wid(i), text: shown(i) })),
      ...added.map((id) => ({ id, text: STORY.rewrite.word })),
    ],
    layouts: (() => {
      const A = written.map((_, i) => wid(i));
      const B = mode.extra ? A.filter((id) => id !== wid(iScr)) : A;
      const C = mode.rewrite ? B.flatMap((id) => (id === wid(iRe) ? added : [id])) : B;
      return { A, B, C };
    })(),
    ink: [...written.map((text, i) => ({ id: 'ink' + i, text })), ...(mode.rewrite ? [{ id: REWRITE_INK, text: STORY.rewrite.word }] : [])],
    scribble: { target: wid(iScr) + '.c', points: zig },
  };
}

mkdirSync(new URL('./features/', import.meta.url), { recursive: true });
for (const [name, mode] of Object.entries(MODES)) {
  const out = new URL('./' + mode.file, import.meta.url);
  if (name === 'reel' && existsSync(out) && !process.argv.includes('--force')) { console.log('kept score.json (use --force to replace it)'); continue; }
  const s = build(name);
  writeFileSync(out, JSON.stringify(s, null, 1));
  console.log(`${mode.file}: ${s.cues.length} cues`);
}
