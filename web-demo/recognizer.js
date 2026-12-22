// Handwriting recognition that runs entirely in the visitor's browser.
//
// TrOCR (small, handwritten) through transformers.js: downloaded once, then cached by the
// browser. No ink ever leaves the device. TrOCR was trained on whole scanned lines, so on a
// single word it tends to invent numbers and punctuation. Instead of letting it write freely,
// we ask it how likely each real English word is, given the ink, and take the best.
import { pipeline, env, Tensor, RawImage } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2';

env.allowLocalModels = false;

const MODEL = 'Xenova/trocr-small-handwritten';
/** The same ink is drawn a few ways and the model's opinions are averaged. */
export const VIEWS = [{ aspect: 2 }, { aspect: 2, weight: 1.6 }];
export const SETTINGS = {
  beam: 6,
  // How much a word's commonness counts, one entry per tier in words.json (rarest are penalized).
  prior: [0, -1.2, -2, -3, -3.6, -4.2, -1.2],
  capital: -2.2,          // mid-sentence capitals are unusual...
  capitalFirst: -0.2,     // ...but not at the start
  alternativeWithin: 4.5, // log-probability gap that still counts as "could also be"
};

let reader = null;
let trie = null;
let loading = null;
let defaultViews = [{ aspect: 2 }];
let stops = [];

/** Starts the download. `onProgress(0..1)` reports bytes loaded across the model files. */
export function loadModel(onProgress = () => {}) {
  if (loading) return loading;
  const files = new Map();
  let expected = 6.4e7; // bytes: the CPU version, or 8.4e7 for the GPU one
  const report = (e) => {
    if (e.status === 'progress' && e.total) files.set(e.file, [e.loaded, e.total]);
    let l = 0, t = 0;
    for (const [a, b] of files.values()) { l += a; t += b; }
    // The small config files arrive first; don't report them as nearly done.
    if (t > 5e6) onProgress(Math.min(0.99, l / Math.max(t, expected)));
  };
  const make = (device, dtype) => pipeline('image-to-text', MODEL, { device, dtype, progress_callback: report });
  loading = (async () => {
    const words = fetch(new URL('./words.json', import.meta.url)).then((r) => {
      if (!r.ok) throw new Error('words.json: ' + r.status);
      return r.json();
    });
    // On the GPU a word takes a fraction of a second; the CPU works everywhere but is slower,
    // so there it looks at the ink one way instead of several.
    const adapter = await navigator.gpu?.requestAdapter().catch(() => null);
    if (adapter?.features.has('shader-f16')) {
      try {
        expected = 8.4e7;
        reader = await make('webgpu', { encoder_model: 'fp16', decoder_model_merged: 'q8' });
        defaultViews = VIEWS;
      } catch (err) { console.warn('WebGPU failed, using the CPU instead', err); files.clear(); expected = 6.4e7; }
    }
    reader ??= await make('wasm', 'q8');
    trie = buildTrie(await words);
    stops = [2, reader.tokenizer.encode('.')[1]]; // a word ends, or the model adds its habitual full stop
    await recognize([[{ x: 0, y: 0 }, { x: 40, y: 40 }]]); // warm up, so the first real word is quick
    onProgress(1);
  })();
  loading.catch(() => { loading = null; });
  return loading;
}

// ---- Words the model may answer with ---------------------------------------

function buildTrie({ tiers, proper }) {
  // `best` is the kindest prior of any word below a node, so common words aren't pruned early.
  const make = () => ({ next: new Map(), words: [], best: -Infinity });
  const root = make();
  const add = (text, prior, capital) => {
    const ids = reader.tokenizer.encode(text).slice(1, -1); // without the start and end markers
    let node = root;
    for (const id of ids) {
      if (!node.next.has(id)) node.next.set(id, make());
      node = node.next.get(id);
      node.best = Math.max(node.best, prior + (capital ? SETTINGS.capital : 0));
    }
    node.words.push({ text, prior, capital });
  };
  tiers.forEach((tier, i) => tier.forEach((w) => {
    add(w, SETTINGS.prior[i], false);
    add(w[0].toUpperCase() + w.slice(1), SETTINGS.prior[i], true);
  }));
  // Contractions need an apostrophe, which is easy to imagine and rarely written.
  proper.forEach((w) => add(w, w.includes("'") ? -4 : w === 'I' ? -1.5 : -1.2, false));
  return root;
}

// ---- Ink to image ----------------------------------------------------------

export function bounds(strokes) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const s of strokes) for (const p of s) {
    x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** Draws a word black on white, padded out to at least `aspect` times as wide as it is tall. */
export function renderInk(strokes, { height = 96, weight = 1, aspect = 2, pad = 0.3 } = {}) {
  const b = bounds(strokes);
  const scale = Math.min(height / Math.max(b.h, 1), (height * 8) / Math.max(b.w, 1));
  const inkW = b.w * scale, inkH = b.h * scale, m = height * pad;
  const c = typeof document === 'undefined' ? new OffscreenCanvas(1, 1) : document.createElement('canvas');
  c.height = Math.ceil(height + m * 2);
  c.width = Math.ceil(Math.max(inkW + m * 2, c.height * aspect));
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  g.strokeStyle = '#000'; g.lineCap = g.lineJoin = 'round';
  g.lineWidth = height * 0.065 * weight;
  const ox = (c.width - inkW) / 2, oy = (c.height - inkH) / 2;
  for (const s of strokes) {
    g.beginPath();
    s.forEach((p, i) => g[i ? 'lineTo' : 'moveTo'](ox + (p.x - b.x) * scale, oy + (p.y - b.y) * scale));
    if (s.length === 1) g.lineTo(ox + (s[0].x - b.x) * scale + 0.1, oy + (s[0].y - b.y) * scale);
    g.stroke();
  }
  return c;
}

// ---- Scoring ---------------------------------------------------------------

/** Next-token log-probabilities for each prefix, averaged over the views of the ink. */
async function nextLogProbs(encoded, prefixes) {
  const [views, len, dim] = encoded.dims;
  const n = prefixes.length, steps = prefixes[0].length;
  const hidden = new Float32Array(views * n * len * dim);
  const ids = new BigInt64Array(views * n * steps);
  for (let v = 0; v < views; v++) for (let i = 0; i < n; i++) {
    hidden.set(encoded.data.subarray(v * len * dim, (v + 1) * len * dim), (v * n + i) * len * dim);
    prefixes[i].forEach((id, k) => { ids[(v * n + i) * steps + k] = BigInt(id); });
  }
  const { logits } = await reader.model({
    encoder_outputs: new Tensor('float32', hidden, [views * n, len, dim]),
    decoder_input_ids: new Tensor('int64', ids, [views * n, steps]),
  });
  const vocab = logits.dims[2], T = logits.dims[1];
  return prefixes.map((_, i) => {
    const mean = new Float32Array(vocab);
    for (let v = 0; v < views; v++) {
      const at = ((v * n + i) * T + T - 1) * vocab;
      const row = logits.data.subarray(at, at + vocab);
      let max = -Infinity, sum = 0;
      for (const x of row) if (x > max) max = x;
      for (const x of row) sum += Math.exp(x - max);
      const z = max + Math.log(sum);
      for (let k = 0; k < vocab; k++) mean[k] += (row[k] - z) / views;
    }
    return mean;
  });
}

/**
 * Reads one word of ink. Returns { text, alternatives }, or null if there's nothing to read.
 * `first` says whether the word starts a sentence.
 */
export async function recognize(strokes, { first = false, views = defaultViews } = {}) {
  // One upright stroke gives the model nothing to go on, but people know it's an "I".
  const b = bounds(strokes);
  if (strokes.length === 1 && b.h > 14 && b.w < b.h * 0.3) return { text: 'I', alternatives: [] };

  const images = await Promise.all(views.map((v) => RawImage.fromCanvas(renderInk(strokes, v))));
  const { pixel_values } = await reader.processor(images);
  const encoded = (await reader.model.sessions.model.run({ pixel_values: pixel_values.ort_tensor })).last_hidden_state;

  const EOS = 2;
  let beams = [{ ids: [EOS], node: trie, score: 0 }];
  const done = [];
  for (let depth = 0; depth < 7 && beams.length; depth++) {
    const probs = await nextLogProbs(encoded, beams.map((b) => b.ids));
    const grown = [];
    beams.forEach((b, i) => {
      const end = Math.log(stops.reduce((sum, id) => sum + Math.exp(probs[i][id]), 0));
      for (const w of b.node.words) {
        const caps = w.capital ? (first ? SETTINGS.capitalFirst : SETTINGS.capital) : 0;
        done.push({ text: w.text, score: b.score + end + w.prior + caps });
      }
      for (const [id, node] of b.node.next) grown.push({ ids: [...b.ids, id], node, score: b.score + probs[i][id] });
    });
    const hope = (b) => b.score + b.node.best;
    grown.sort((a, b) => hope(b) - hope(a));
    const best = done.reduce((m, d) => Math.max(m, d.score), -Infinity);
    beams = grown.slice(0, SETTINGS.beam).filter((b) => hope(b) > Math.max(best, hope(grown[0])) - SETTINGS.alternativeWithin);
  }
  if (!done.length) return null;

  done.sort((a, b) => b.score - a.score);
  const [best] = done;
  const seen = new Set([best.text.toLowerCase()]);
  const alternatives = [];
  for (const d of done) {
    if (d.score < best.score - SETTINGS.alternativeWithin || alternatives.length === 3) break;
    const key = d.text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    alternatives.push(d.text);
  }
  return { text: best.text, alternatives, score: best.score, ranked: done.slice(0, 5) };
}
