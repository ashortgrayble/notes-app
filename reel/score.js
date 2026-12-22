// Shared by the reel (index.html) and the studio. A score is a list of cues: human-sized
// actions ("Menu opens") with a duration, a curve, and a start that is either absolute or
// chained to another cue ("after Tap the word, +0.1s"). Retiming one cue moves everything
// chained to it. compile() turns cues into per-property keyframe tracks for the renderer.
(function () {
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));

  function bezier(x1, y1, x2, y2) {
    const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
    const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
    const X = (t) => ((ax * t + bx) * t + cx) * t, Y = (t) => ((ay * t + by) * t + cy) * t;
    const dX = (t) => (3 * ax * t + 2 * bx) * t + cx;
    return (x) => {
      if (x <= 0) return 0; if (x >= 1) return 1;
      let t = x;
      for (let i = 0; i < 8; i++) { const e = X(t) - x; if (Math.abs(e) < 1e-6) return Y(t); const d = dX(t); if (Math.abs(d) < 1e-6) break; t -= e / d; }
      let lo = 0, hi = 1; t = x;
      for (let i = 0; i < 40; i++) { const v = X(t); if (Math.abs(v - x) < 1e-6) break; if (v < x) lo = t; else hi = t; t = (lo + hi) / 2; }
      return Y(t);
    };
  }

  // A spring squeezed into the cue's duration: it settles exactly at the end.
  // bounce 0 = critically damped (no overshoot), 0.3 ≈ 5% overshoot, 0.5 ≈ 16%.
  function spring(bounce) {
    const z = clamp(1 - bounce, 0.08, 1);
    let f;
    if (z >= 0.999) { const w = 9.2; f = (p) => 1 - Math.exp(-w * p) * (1 + w * p); }
    else { const w = 6.9 / z, wd = w * Math.sqrt(1 - z * z); f = (p) => 1 - Math.exp(-z * w * p) * (Math.cos(wd * p) + (z * w / wd) * Math.sin(wd * p)); }
    const end = f(1);
    return (p) => (p <= 0 ? 0 : p >= 1 ? 1 : f(p) + p * p * (1 - end));
  }

  const fnCache = new Map();
  function curveFn(c) {
    if (!c || c.type === 'linear') return (p) => p;
    const key = JSON.stringify(c);
    if (!fnCache.has(key)) fnCache.set(key, c.type === 'spring' ? spring(c.bounce ?? 0.2) : bezier(...c.v));
    return fnCache.get(key);
  }

  const resolveCurve = (score, name) => {
    if (!name) return 'Linear';
    if (name.startsWith('role:')) return score.roles[name.slice(5)] || 'Linear';
    return score.curves[name] ? name : 'Linear';
  };

  // Absolute start/end (in seconds, before tempo) for every cue.
  function times(score) {
    const byId = Object.fromEntries(score.cues.map((c) => [c.id, c]));
    const out = {}, busy = new Set();
    const resolve = (id) => {
      if (out[id]) return out[id];
      const c = byId[id]; if (!c) return { start: 0, end: 0 };
      if (busy.has(id)) return { start: 0, end: c.dur }; // a loop: treat as absolute
      busy.add(id);
      let start = c.gap || 0;
      if (c.after && byId[c.after]) start = resolve(c.after).end + (c.gap || 0);
      else if (c.with && byId[c.with]) start = resolve(c.with).start + (c.gap || 0);
      busy.delete(id);
      return (out[id] = { start: Math.max(0, start), end: Math.max(0, start) + c.dur });
    };
    score.cues.forEach((c) => resolve(c.id));
    return out;
  }

  function compile(score) {
    const tempo = score.tempo || 1, T = times(score), tracks = {};
    const at = (x) => x / tempo;
    const add = (track, ...keys) => (tracks[track] = tracks[track] || []).push(...keys);
    const cueTimes = {};
    score.cues.forEach((c) => {
      const s = at(T[c.id].start), e = at(T[c.id].end), curve = resolveCurve(score, c.curve);
      cueTimes[c.id] = { start: s, end: e };
      switch (c.kind) {
        case 'tap': {
          const down = Math.min(0.07, (e - s) / 2);
          add('cursor', [s - 0.001, c.target], [e, c.target]);
          add('cursor.press', [s, 0, curve], [s + down, 1, curve], [e, 0]);
          break;
        }
        case 'write':
        case 'scribble': {
          const track = c.kind === 'write' ? 'write.' + c.ink : 'scribble.draw';
          const pen = c.kind === 'write' ? c.ink + '.pen' : 'scribble.pen';
          add(track, [s, 0, curve], [e, 1]);
          add('cursor', [s - 0.001, pen], [e, pen]);
          add('cursor.press', [s - 0.05, 0, 'Linear'], [s, 1], [e, 1, 'Linear'], [e + 0.06, 0]);
          break;
        }
        default:
          add(c.track, [s, c.from, curve], [e, c.to]);
      }
    });
    Object.values(tracks).forEach((k) => k.sort((a, b) => a[0] - b[0]));
    const ends = Object.values(cueTimes).map((x) => x.end);
    const duration = Math.max(...ends) + (score.tail || 1.5);
    // scene ranges: from a little before a scene's first cue to the next scene
    const firsts = score.scenes.map((sc) => Math.min(...score.cues.filter((c) => c.scene === sc.id).map((c) => cueTimes[c.id].start)));
    const scenes = score.scenes.map((sc, i) => ({ ...sc, t0: i === 0 ? 0 : Math.max(0, firsts[i] - 0.35), t1: i < score.scenes.length - 1 ? Math.max(0, firsts[i + 1] - 0.35) : duration }));
    return { tracks, curves: score.curves, duration, scenes, cueTimes, fps: score.fps, params: score.params };
  }

  // Value of a track at time t. `resolve` turns symbolic values (anchors) into numbers.
  function sample(compiled, name, t, resolve = (v) => v) {
    const k = compiled.tracks[name]; if (!k || !k.length) return 0;
    if (t <= k[0][0]) return resolve(k[0][1]);
    const last = k[k.length - 1]; if (t >= last[0]) return resolve(last[1]);
    let i = 0; while (k[i + 1][0] <= t) i++;
    const span = k[i + 1][0] - k[i][0];
    const p = span > 0 ? (t - k[i][0]) / span : 1;
    const e = curveFn(compiled.curves[k[i][2]] || { type: 'linear' })(p);
    const a = resolve(k[i][1]), b = resolve(k[i + 1][1]);
    return Array.isArray(a) ? a.map((x, j) => x + (b[j] - x) * e) : a + (b - a) * e;
  }

  // File name for a word's handwriting: "this." -> "this_46", "It" -> "_Uit" (punctuation and
  // capitals are part of the ink; capitals are spelled out because macOS ignores case in names).
  const inkSlug = (text) => text.trim().replace(/’/g, "'").split('').map((ch) => (/[a-z0-9]/.test(ch) ? ch : /[A-Z]/.test(ch) ? '_U' + ch.toLowerCase() : ch === ' ' ? '-' : '_' + ch.charCodeAt(0))).join('');

  window.Score = { compile, sample, times, curveFn, resolveCurve, bezier, spring, clamp, inkSlug };
})();
