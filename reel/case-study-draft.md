# Longhand

*What if you could write by hand and end up with typed notes?*

[ highlight reel: longhand-reel.mp4 ]

Typing on a phone is supposed to be faster than writing by hand. I'm not always convinced. I make a lot of typos, and I spend a good chunk of that saved time fixing them.

I also think we lose something when we type. Every letter on a phone is the same tap. When you write by hand, you have to form each letter and decide where it goes on the page. You're thinking in space, and I believe that helps you work through an idea and remember it later.

But handwritten notes have their own problems. You can't search them, they're a pain to share, and I can't always read mine a week later.

So I made Longhand to see if I could get some of both. You write at the bottom of the screen, and each word floats up into your note as type.

It's an experiment, not a product. I mostly wanted to know how it would feel.

### Try it

[ interactive demo: longhand-demo ]

Write a word in the white area with your finger, a stylus or a mouse. If a word has a dotted line under it, tap it to see other options. To delete a word, draw a line through it.

This is a web version I made so you can try it here. It's worse at reading handwriting than the iPhone app (and it only knows common English words), so you'll probably get to test the corrections too.

### It's going to get words wrong

I thought the hard part would be reading the handwriting. It turned out to be everything that happens after it reads a word wrong. If fixing a mistake is annoying, you'd be better off typing.

So most of the design went into corrections. I kept coming back to what people already do on paper.

### Writing

[ longhand-write.mp4 ]

The app reads each word while you're writing the next one, so you don't have to stop and wait for it. The word floats up from the spot where you wrote it, which makes it easy to follow where it went.

### Fixing a word

[ longhand-fix.mp4 ]

If the app isn't sure about a word, it puts a dotted line under it. Tap the word and you'll see what else it could be. A lot of mistakes are close, like "lonely" instead of "lovely", so you can usually pick the right one and keep going.

I tried a few ways to show which word you'd selected. An underline felt flat and an outline looked off. In the end the word just lifts off the page a little.

### Crossing it out

[ longhand-scribble.mp4 ]

If you want to get rid of a word, cross it out. That's what you'd do on paper, so there's no tool to pick first.

### Writing over it

[ longhand-rewrite.mp4 ]

Sometimes none of the options are right (my handwriting doesn't always help). You can write the word again, and a piece of tape covers the old one while you do. The new word lands on top of the tape, then the tape and the old word fade out.

It's correction tape, basically. If you change your mind, tap the tape and it peels off.

### A few details

I kept everything black, white and gray, and I slowed the animations down until they felt calm. The type is Newsreader.

The handwriting in the videos is mine. My iPad was dead, so I wrote the words on a piece of paper, took a photo and traced them from that.

I built the app with SwiftUI and Claude Code. It uses Apple's handwriting recognition, and your notes stay on your phone. The web demo uses an open model called TrOCR, which runs in your browser.

### Tell me what you think

If you try it, I'd like to know where it got in your way, and whether writing by hand felt any different from typing.

[ link: Reach out ]
