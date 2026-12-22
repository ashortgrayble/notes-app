Drop handwriting SVGs here, one per word, named by the ink id used in timeline.json:

  ink0.svg  It's        ink4.svg  alone!
  ink1.svg  dangerous   ink5.svg  Take
  ink2.svg  to          ink6.svg  this.
  ink3.svg  go          ink7.svg  Take this   (the rewrite)

Each file: a viewBox, and one <path> per pen stroke, in the order you drew them.
Fill is ignored; strokes are drawn in order, with timing proportional to length.
Any word without a file falls back to the handwriting font.
