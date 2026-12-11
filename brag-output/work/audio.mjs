// Synthesises the soundtrack: 120 bpm, A minor, soft pad + pluck + sparse chimes. Every sound sits on the 0.25s grid.
// Usage: node audio.mjs out.wav
import { writeFileSync } from "node:fs";

const SR = 44100, DUR = 22, BEAT = 0.5;
const L = new Float32Array(SR * DUR), R = new Float32Array(SR * DUR);
const hz = (m) => 440 * 2 ** ((m - 69) / 12);

function add(t0, len, fn, gain, pan = 0) {
  const s0 = Math.floor(t0 * SR), n = Math.floor(len * SR);
  for (let i = 0; i < n && s0 + i < L.length; i++) {
    const v = fn(i / SR, i / n) * gain;
    L[s0 + i] += v * (1 - Math.max(0, pan));
    R[s0 + i] += v * (1 + Math.min(0, pan));
  }
}
const tone = (f) => (t, k) => Math.sin(2 * Math.PI * f * t) + 0.3 * Math.sin(4 * Math.PI * f * t) * (1 - k);
const adsr = (k, a, d) => (k < a ? k / a : Math.exp(-(k - a) * d));

// Pad: Am, F, C, G, 4s each.
const chords = [[45, 52, 57, 60], [41, 48, 53, 57], [48, 55, 60, 64], [43, 50, 55, 59]];
for (let c = 0; c * 4 < DUR; c++) {
  for (const m of chords[c % 4]) {
    add(c * 4, 4.2, (t, k) => Math.sin(2 * Math.PI * hz(m) * t) * Math.min(k / 0.2, 1) * Math.min((1 - k) / 0.25, 1), 0.05);
  }
}
// Pluck arpeggio on 8th notes.
const scale = [69, 72, 74, 76, 79, 81];
for (let i = 0; i * 0.25 < DUR - 1; i++) {
  const note = scale[[0, 2, 4, 3, 1, 3, 5, 2][i % 8]];
  add(i * 0.25, 0.4, (t, k) => tone(hz(note))(t, k) * adsr(k, 0.01, 9), i % 2 ? 0.035 : 0.055, (i % 4 - 1.5) * 0.15);
}
// Soft thump on beats 1 and 3 of each bar.
for (let b = 0; b * BEAT < DUR - 1; b += 2) {
  add(b * BEAT, 0.35, (t, k) => Math.sin(2 * Math.PI * (52 + 40 * Math.exp(-t * 30)) * t) * adsr(k, 0.005, 9), 0.22);
}
// Quiet hat on off-beats (low-passed noise by running average).
let prev = 0;
for (let b = 0; b * BEAT < DUR - 1; b++) {
  add(b * BEAT + 0.25, 0.08, (t, k) => { const n = Math.random() * 2 - 1; prev = 0.6 * prev + 0.4 * n; return (n - prev) * (1 - k) ** 2; }, 0.03);
}
// Cut ticks at scene changes, chimes at the citation and the abstain, a thud at delete.
for (const t of [3, 7, 11.5, 15, 18]) add(t, 0.15, (tt, k) => Math.sin(2 * Math.PI * 1318 * tt) * (1 - k) ** 3, 0.05);
for (const t of [7.5, 13.5]) for (const m of [88, 95]) add(t, 1.4, (tt, k) => tone(hz(m))(tt, k) * adsr(k, 0.005, 4), 0.05);
add(16.5, 0.3, (t, k) => Math.sin(2 * Math.PI * 70 * t) * adsr(k, 0.003, 12), 0.25);
add(18.2, 3.6, (t, k) => [57, 64, 69].reduce((s, m) => s + Math.sin(2 * Math.PI * hz(m) * t), 0) * adsr(k, 0.02, 1.2), 0.05);

// Fade in 0.1s and out 1.2s, then peak-normalise to -3 dB.
let peak = 0;
for (let i = 0; i < L.length; i++) {
  const t = i / SR, f = Math.min(1, t / 0.1) * Math.min(1, (DUR - t) / 1.2);
  L[i] *= f; R[i] *= f; peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
}
const norm = 0.707 / peak;
const buf = Buffer.alloc(44 + L.length * 4);
buf.write("RIFF", 0); buf.writeUInt32LE(36 + L.length * 4, 4); buf.write("WAVEfmt ", 8);
buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22); buf.writeUInt32LE(SR, 24);
buf.writeUInt32LE(SR * 4, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34); buf.write("data", 36); buf.writeUInt32LE(L.length * 4, 40);
for (let i = 0; i < L.length; i++) {
  buf.writeInt16LE(Math.round(L[i] * norm * 32767), 44 + i * 4);
  buf.writeInt16LE(Math.round(R[i] * norm * 32767), 46 + i * 4);
}
writeFileSync(process.argv[2], buf);
console.log("wrote", process.argv[2], "peak", peak.toFixed(3));
