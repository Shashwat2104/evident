# Evident brag plan

- **What:** Evident answers questions from your own PDFs and shows the page and exact quote, or abstains.
- **Angle:** trust. "An answer you can't check is just a guess."
- **Tone:** deadpan / polished. 120 bpm, 22 s, 1920x1080, 30 fps. Every cut is on a beat (multiples of 0.5 s).
- **Identity:** tokens from `src/app/globals.css` (warm paper, one ember accent, serif headings, mono page numbers).
- **Data:** sample documents and placeholder text only. No real data, no keys.

| Time | Scene |
|---|---|
| 0.0-3.0 | Hook: "An answer you can't check / is just a guess." |
| 3.0-7.0 | Ask in plain language: question typed, Ask pressed |
| 7.0-11.5 | Answer with p. 14 and the exact quote, quote highlighted |
| 11.5-15.0 | Abstain: "Not found in your documents" |
| 15.0-18.0 | Versions stay put; delete removes the document |
| 18.0-22.0 | Outro: Evident. Every answer cites its page. No evidence, no answer. |

Audio: synthesised in `work/audio.mjs` (pad, pluck, soft thump, quiet hat, chimes on the citation and the abstain). All on the beat grid.
Files: `work/compose.html` (frame = pure function of time), `work/audio.mjs`.
