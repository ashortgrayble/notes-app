# Longhand reel

A 1080×1080 highlight reel of the app, built as a **score**: a list of cues ("Tap the pencil",
"Menu opens", "Tape peels off"), each with a length, a curve, and a start that's chained to another
cue. `index.html` plays the score; `render.mjs` records it to MP4 with Chrome and ffmpeg.

```bash
cd reel
npm install                 # first time only
node serve.mjs              # then open http://127.0.0.1:5182/reel/studio.html
node render.mjs out.mp4     # render from the command line
```

## The studio

- **Scenes** (left): click one to zoom the timeline to it and loop it.
- **Timeline**: one bar per cue. Drag a bar to move it, and whatever starts after or with it comes
  along. Drag its right edge to change its length. Bars snap to frames and to other cues' edges.
  Double-click a bar to loop just that moment. Drag the timeline's top edge to make it taller.
- **Cue**: what the selected cue is chained to, its offset and length, and its curve.
- **Style**: your motion style. Named curves (bezier or spring, with a live preview), and which curve
  each kind of motion uses (enter, exit, panel, land, lift…). Change "Land" once and every word
  landing follows. Save styles as presets, or copy them as JSON.
- **Feel**: how things look while moving (lift size, morph, blur, tape opacity…).
- **Pace** (left): speeds up or slows down the whole reel.
- Save writes `score.json` (the previous one is kept as `score.backup.json`). Export MP4 saves and renders.
- Keys: Space play/pause · ←/→ one frame (Shift: ten) · L loop · ⌘Z / ⇧⌘Z · ⌘S

`node gen-score.mjs --force` rebuilds `score.json` from scratch, which **discards your edits**.

## Handwriting

Drop SVGs in `ink/` (see `ink/README.md`) and each word is drawn stroke by stroke instead of using the font.
