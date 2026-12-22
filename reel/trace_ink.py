"""Turn a photo of handwriting on paper into per-word stroke SVGs for the reel.

    .venv/bin/python trace_ink.py ink/source-page.jpg --words "It is a lovely ..."   # writes ink/*.svg
    .venv/bin/python trace_ink.py ink/source-page.jpg --debug                         # labeled overlay only

Paper has no stroke order or timing, so each word's center line is traced and its strokes are
ordered the way a hand usually writes: left to right, starting each from its upper-left end.
SVGs share one scale and baseline (the same space as capture.html: x-height 62 units, baseline
at y 200, window y 40-260), so words line up in the reel.
"""
import argparse, json, math, os, sys
import numpy as np
from PIL import Image, ImageDraw
from skimage import filters, measure, morphology

ap = argparse.ArgumentParser()
ap.add_argument('image')
ap.add_argument('--words', help='the sentence, in reading order')
ap.add_argument('--debug', action='store_true')
ap.add_argument('--out', default='ink')
ap.add_argument('--extra', default='', help='comma-separated phrases to assemble from traced words, e.g. "very long"')
ap.add_argument('--layout', help='JSON of word boxes in reading order (overrides the automatic grouping)')
a = ap.parse_args()

img = Image.open(a.image).convert('L')
g = np.asarray(img, dtype=np.float32) / 255.0
# Flatten uneven light, then keep only the dark marker ink.
bg = filters.gaussian(g, sigma=40)
norm = np.clip(g / np.maximum(bg, 1e-3), 0, 1.5)
ink = norm < 0.55
ink = morphology.remove_small_objects(ink, min_size=120)      # the paper's dot grid
ink = morphology.binary_closing(ink, morphology.disk(2))
lab = measure.label(ink)
H, W = ink.shape
comps = []
for r in measure.regionprops(lab):
    y0, x0, y1, x1 = r.bbox
    if y0 < 4 or x0 < 4 or y1 > H - 4 or x1 > W - 4:           # paper edges, creases at the border
        continue
    comps.append({'label': r.label, 'bbox': [x0, y0, x1, y1], 'area': r.area, 'cy': (y0 + y1) / 2})

# Lines: group by vertical overlap of each component's middle band.
comps.sort(key=lambda c: c['cy'])
heights = sorted(c['bbox'][3] - c['bbox'][1] for c in comps)
med_h = heights[len(heights) // 2]
lines = []
for c in comps:
    for ln in lines:
        if abs(ln['cy'] - c['cy']) < med_h * 0.9:
            ln['items'].append(c); ln['cy'] = sum(i['cy'] * i['area'] for i in ln['items']) / sum(i['area'] for i in ln['items']); break
    else:
        lines.append({'cy': c['cy'], 'items': [c]})
lines.sort(key=lambda l: l['cy'])

# Words: within a line, join pieces whose horizontal gap is small next to the writing's size.
words = []
for ln in lines:
    items = sorted(ln['items'], key=lambda c: c['bbox'][0])
    cur = None
    for c in items:
        if cur and c['bbox'][0] - cur['bbox'][2] < med_h * 0.55:
            cur['labels'].append(c['label'])
            cur['bbox'] = [min(cur['bbox'][0], c['bbox'][0]), min(cur['bbox'][1], c['bbox'][1]), max(cur['bbox'][2], c['bbox'][2]), max(cur['bbox'][3], c['bbox'][3])]
        else:
            cur = {'labels': [c['label']], 'bbox': list(c['bbox'])}; words.append(cur)
        cur['line'] = len([l for l in lines if l['cy'] < ln['cy']])

print(f'{len(lines)} lines, {len(words)} words found (median piece height {med_h}px)')

layout_texts = None
if a.layout:
    spec = json.load(open(a.layout))['words']
    layout_texts, words = [t for t, _ in spec], []
    for i, (t, (bx0, by0, bx1, by1)) in enumerate(spec):
        mine = [c for c in comps if bx0 <= (c['bbox'][0] + c['bbox'][2]) / 2 <= bx1 and by0 <= c['cy'] <= by1]
        if not mine: sys.exit(f'No ink found in the box for word {i} "{t}"')
        bb = [min(c['bbox'][0] for c in mine), min(c['bbox'][1] for c in mine), max(c['bbox'][2] for c in mine), max(c['bbox'][3] for c in mine)]
        m = np.isin(lab[bb[1]:bb[3], bb[0]:bb[2]], [c['label'] for c in mine])
        # baseline: the typical lowest ink in each column (descenders are a minority of columns)
        bottoms = [bb[1] + np.nonzero(col)[0][-1] for col in m.T if col.any()]
        words.append({'labels': [c['label'] for c in mine], 'bbox': bb, 'line': i, 'base': float(np.percentile(bottoms, 45))})

if a.debug:
    over = Image.open(a.image).convert('RGB'); d = ImageDraw.Draw(over)
    mask = Image.fromarray((ink * 255).astype(np.uint8))
    over.paste(Image.new('RGB', over.size, (0, 140, 255)), mask=mask)
    for i, w in enumerate(words):
        x0, y0, x1, y1 = w['bbox']; d.rectangle([x0 - 4, y0 - 4, x1 + 4, y1 + 4], outline=(230, 40, 40), width=4)
        d.text((x0, y0 - 28), str(i), fill=(230, 40, 40))
    over.thumbnail((1000, 1000)); over.save(os.path.join(a.out, 'debug-words.png'))
    for i, w in enumerate(words): print(i, 'line', w['line'], 'bbox', w['bbox'])
    sys.exit()

texts = layout_texts or a.words.split()
if len(texts) != len(words):
    sys.exit(f'Found {len(words)} words on the page but the sentence has {len(texts)}. Run with --debug to see the split.')

# ---------- tracing
def neighbors(sk, y, x):
    out = []
    for dy in (-1, 0, 1):
        for dx in (-1, 0, 1):
            if (dy or dx) and 0 <= y + dy < sk.shape[0] and 0 <= x + dx < sk.shape[1] and sk[y + dy, x + dx]:
                out.append((y + dy, x + dx))
    return out

def trace(sk):
    """Walk the 1-px skeleton into polylines, ends first, then any loops."""
    sk = sk.copy(); paths = []
    pts = list(zip(*np.nonzero(sk)))
    def walk(start):
        path = [start]; sk[start] = False; cur = start
        while True:
            nb = neighbors(sk, *cur)
            if not nb: break
            # prefer continuing straight
            if len(path) > 1:
                py, px = path[-2]; dy, dx = cur[0] - py, cur[1] - px
                nb.sort(key=lambda p: -((p[0] - cur[0]) * dy + (p[1] - cur[1]) * dx))
            cur = nb[0]; sk[cur] = False; path.append(cur)
        return path
    while True:
        rest = list(zip(*np.nonzero(sk)))
        if not rest: break
        ends = [p for p in rest if len(neighbors(sk, *p)) == 1]
        # start from the upper-left-most end (how a pen usually starts a stroke)
        start = min(ends or rest, key=lambda p: p[1] + p[0] * 0.6)
        path = walk(start)
        if len(path) >= 4: paths.append(path)
    return paths

def simplify(pts, eps=1.2):
    if len(pts) < 3: return pts
    (y0, x0), (y1, x1) = pts[0], pts[-1]
    dx, dy = x1 - x0, y1 - y0; n = math.hypot(dx, dy) or 1
    dmax, idx = 0, 0
    for i in range(1, len(pts) - 1):
        d = abs(dy * pts[i][1] - dx * pts[i][0] + x1 * y0 - y1 * x0) / n
        if d > dmax: dmax, idx = d, i
    if dmax > eps: return simplify(pts[: idx + 1], eps)[:-1] + simplify(pts[idx:], eps)
    return [pts[0], pts[-1]]

def merge_paths(paths, gap):
    """Rejoin pieces the skeleton split at junctions when one ends where the next begins."""
    merged = True
    while merged:
        merged = False
        for i in range(len(paths)):
            for j in range(len(paths)):
                if i == j: continue
                a_, b_ = paths[i], paths[j]
                if math.dist(a_[-1], b_[0]) <= gap: paths[i] = a_ + b_; paths.pop(j); merged = True; break
                if math.dist(a_[-1], b_[-1]) <= gap: paths[i] = a_ + b_[::-1]; paths.pop(j); merged = True; break
            if merged: break
    return paths

# shared scale: the x-height of the writing maps to 62 units
def body_height(mask):
    rows = np.nonzero(mask.sum(1) > mask.shape[1] * 0.12)[0]
    return (rows[-1] - rows[0]) if len(rows) else mask.shape[0]
small = [w for w, t in zip(words, texts) if t.strip('.,!?').lower() in ('a', 'is', 'in', 'say', 'very', 'anything', 'lovely', 'it')]
xh = np.median([body_height(np.isin(lab[w['bbox'][1]:w['bbox'][3], w['bbox'][0]:w['bbox'][2]], w['labels'])) for w in (small or words)])
scale = 62.0 / max(xh * 0.62, 1)
dist = morphology.medial_axis(ink, return_distance=True)[1]
thick = float(np.median(dist[morphology.skeletonize(ink)]) * 2)
print(f'x-height ≈ {xh:.0f}px, pen ≈ {thick:.1f}px → {thick * scale:.1f} units, scale {scale:.3f}')

# per line baseline: the median bottom of the line's words
line_base = {}
for w in words: line_base.setdefault(w['line'], []).append(w['bbox'][3])
line_base = {k: float(np.median(v)) for k, v in line_base.items()}

os.makedirs(a.out, exist_ok=True)
slug = lambda t: ''.join(('_U' + ch.lower()) if ch.isascii() and ch.isupper() else ch if ch.isascii() and ch.isalnum() else '-' if ch == ' ' else f'_{ord(ch)}' for ch in t.strip().replace('’', "'"))  # same rule as Score.inkSlug
traced = {}
for w, text in zip(words, texts):
    x0, y0, x1, y1 = w['bbox']; pad = 6
    crop = np.isin(lab[y0 - pad:y1 + pad, x0 - pad:x1 + pad], w['labels'])
    sk = morphology.skeletonize(crop)
    paths = [simplify(p) for p in merge_paths(trace(sk), gap=2.5)]
    paths.sort(key=lambda p: min(q[1] for q in p))                       # strokes left to right
    base = w.get('base', line_base[w['line']]) - (y0 - pad)
    to = lambda p: (round(p[1] * scale, 1), round(200 + (p[0] - base) * scale, 1))
    strokes = [[to(p) for p in path] for path in paths]
    xs = [p[0] for s in strokes for p in s]; xmin, xmax = min(xs) - 12, max(xs) + 12
    strokes = [[(round(x - xmin, 1), y) for x, y in s] for s in strokes]
    traced[text] = strokes
    d = '\n'.join('<path d="M' + ' L'.join(f'{x} {y}' for x, y in s) + '"/>' for s in strokes)
    svg = f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 40 {round(xmax - xmin, 1)} 220">\n{d}\n</svg>\n'
    with open(os.path.join(a.out, slug(text) + '.svg'), 'w') as f: f.write(svg)
    print(f'{text:>10}: {len(strokes)} strokes')

# phrases built from traced words, set side by side with a word space
for phrase in [p.strip() for p in a.extra.split(',') if p.strip()]:
    xoff, parts = 0, []
    for t in phrase.split():
        s = traced.get(t) or sys.exit(f'"{t}" is not one of the traced words')
        parts += [[(round(x + xoff, 1), y) for x, y in st] for st in s]
        xoff = max(x for st in parts for x, _ in st) + 34
    d = '\n'.join('<path d="M' + ' L'.join(f'{x} {y}' for x, y in s) + '"/>' for s in parts)
    with open(os.path.join(a.out, slug(phrase) + '.svg'), 'w') as f:
        f.write(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 40 {round(xoff - 22, 1)} 220">\n{d}\n</svg>\n')
    print(f'{phrase:>10}: assembled')

with open(os.path.join(a.out, 'trace-info.json'), 'w') as f:
    json.dump({'penUnits': round(thick * scale, 1), 'scale': scale}, f)
