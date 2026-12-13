// Rain, thunder and splashes are CC0 recordings (public/sounds, see CREDITS.txt); the small UI sounds
// (pencil, build, chimes, ticks) are made here with Web Audio. If a recording fails to load or decode,
// its code-made version plays instead. Browsers only allow sound after a click or key press,
// so nothing plays until unlock() runs from one.
let ctx = null, out = null, noise = null, rainNow = -1;
const rain = {}; // light and heavy loops, cross-faded by storm strength
const clips = {}; // decoded recordings by name
const THUNDER_AT = 20.8, THUNDER_LEN = 12; // where the long rumble sits inside thunder.ogg (seconds)
let muted = false;
try { muted = localStorage.getItem('dm-muted') === '1'; } catch {} // storage blocked (or tests in Node): start unmuted
const listeners = new Set();

export const isMuted = () => muted;
export function onMuteChange(fn) { listeners.add(fn); fn(muted); }
export function setMuted(m) {
  muted = m;
  try { localStorage.setItem('dm-muted', m ? '1' : '0'); } catch {}
  if (out) out.gain.setTargetAtTime(m ? 0 : 0.8, ctx.currentTime, 0.05);
  listeners.forEach((fn) => fn(m));
}

const load = (name, file) =>
  fetch(import.meta.env.BASE_URL + 'sounds/' + file)
    .then((r) => r.arrayBuffer())
    .then((b) => new Promise((ok, no) => ctx.decodeAudioData(b, ok, no))) // callback form: older Safari
    .then((buf) => (clips[name] = buf))
    .catch(() => {}); // stays code-made

export function unlock() {
  if (ctx) return void (ctx.state === 'suspended' && ctx.resume());
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  ctx = new AC();
  out = ctx.createGain();
  out.gain.value = muted ? 0 : 0.8;
  out.connect(ctx.destination);
  noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const d = noise.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  for (const k of ['light', 'heavy'])
    load(k, `rain-${k}.m4a`).then((buf) => {
      if (!buf) return;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      rain[k] = ctx.createGain();
      rain[k].gain.value = 0;
      src.connect(rain[k]).connect(out);
      src.start();
      rainNow = -1; // apply the current level to the new loop
    });
  load('thunder', 'thunder.ogg');
  load('splash', 'splash.ogg');
}

// play a decoded recording (or part of it); false if it is not loaded
function play(name, { gain = 1, rate = 1, from = 0, len, delay = 0 } = {}) {
  const buf = clips[name];
  if (!buf || !ctx || muted) return !!buf;
  const t = ctx.currentTime + delay, src = ctx.createBufferSource(), g = ctx.createGain();
  src.buffer = buf;
  src.playbackRate.value = rate;
  g.gain.value = gain;
  if (len) g.gain.setTargetAtTime(0, t + len - 1.5, 0.5); // fade the cut-out part
  src.connect(g).connect(out);
  src.start(t, from, len);
  return true;
}

function filter(type, freq, Q = 0.7) {
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  f.Q.value = Q;
  return f;
}

// a burst of filtered noise with an attack/decay envelope
function burst({ type = 'bandpass', freq = 1000, to = freq, Q = 1, gain = 0.3, attack = 0.005, decay = 0.2, delay = 0 }) {
  if (!ctx || muted) return;
  const t = ctx.currentTime + delay;
  const src = ctx.createBufferSource();
  src.buffer = noise;
  src.playbackRate.value = 0.5 + Math.random();
  const f = filter(type, freq, Q);
  f.frequency.setValueAtTime(freq, t);
  f.frequency.exponentialRampToValueAtTime(to, t + attack + decay);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(gain, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  src.connect(f).connect(g).connect(out);
  src.start(t, Math.random());
  src.stop(t + attack + decay + 0.05);
}

// a short tone
function tone({ freq, to = freq, type = 'triangle', gain = 0.15, decay = 0.25, delay = 0 }) {
  if (!ctx || muted) return;
  const t = ctx.currentTime + delay;
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  o.frequency.exponentialRampToValueAtTime(to, t + decay);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(gain, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
  o.connect(g).connect(out);
  o.start(t);
  o.stop(t + decay + 0.05);
}

// 0..1, called every frame; only touches the audio graph when it changes
export const loaded = () => Object.keys(clips); // for checks
export function setRain(amount) {
  if (!rain.light || Math.abs(amount - rainNow) < 0.02) return;
  rainNow = amount;
  rain.light.gain.setTargetAtTime(0.25 + 0.35 * (1 - amount), ctx.currentTime, 0.8);
  rain.heavy?.gain.setTargetAtTime(amount * 0.9, ctx.currentTime, 0.8);
}

// A looping sound at a place in the world (a live wire's buzz, a manhole's gurgle, rushing water), made here
// so it costs no download. set(volume 0..1, pan -1..1) each frame; the nodes are built on first use.
const LOOPS = {
  buzz(dst) {
    // mains hum (two saws) through a crackle: a fast random gate
    const f = filter('bandpass', 700, 1.2), gate = ctx.createGain();
    for (const hz of [100, 150]) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = hz;
      o.connect(f);
      o.start();
      this.push(o);
    }
    f.connect(gate).connect(dst);
    const crackle = setInterval(() => ctx && gate.gain.setTargetAtTime(Math.random() < 0.3 ? 1.2 : 0.35, ctx.currentTime, 0.01), 70);
    this.push({ stop: () => clearInterval(crackle) });
  },
  gurgle(dst) {
    // low noise with a wobbling centre: water glugging down a hole
    const n = ctx.createBufferSource(), f = filter('bandpass', 320, 5), lfo = ctx.createOscillator(), depth = ctx.createGain();
    n.buffer = noise;
    n.loop = true;
    lfo.frequency.value = 3.2;
    depth.gain.value = 160;
    lfo.connect(depth).connect(f.frequency);
    n.connect(f).connect(dst);
    n.start();
    lfo.start();
    this.push(n, lfo);
  },
  rush(dst) {
    const n = ctx.createBufferSource(), f = filter('bandpass', 1100, 0.6);
    n.buffer = noise;
    n.loop = true;
    n.connect(f).connect(dst);
    n.start();
    this.push(n);
  },
};
export function placed(kind, gain = 0.35) {
  let g = null, p = null, last = -1;
  const nodes = [];
  return {
    set(vol, pan = 0) {
      if (!ctx || Math.abs(vol - last) < 0.01) return;
      if (!g) {
        g = ctx.createGain();
        g.gain.value = 0;
        p = ctx.createStereoPanner ? ctx.createStereoPanner() : null; // older Safari: no panner, still audible
        g.connect(p || out);
        p?.connect(out);
        LOOPS[kind].call(nodes, g);
      }
      last = vol;
      g.gain.setTargetAtTime(vol * gain, ctx.currentTime, 0.08);
      p?.pan.setTargetAtTime(Math.max(-1, Math.min(1, pan)), ctx.currentTime, 0.08);
    },
    stop() {
      nodes.forEach((n) => { try { n.stop(); } catch {} });
      nodes.length = 0;
      g?.disconnect();
      g = null;
      last = -1;
    },
  };
}

export const sfx = {
  thunder: (s = 1, delay = 0) => {
    if (play('thunder', { gain: s, rate: 0.9 + Math.random() * 0.2, from: THUNDER_AT, len: THUNDER_LEN, delay })) return;
    burst({ type: 'lowpass', freq: 900, to: 90, gain: 0.55 * s, attack: 0.03, decay: 2.6, delay });
    burst({ type: 'lowpass', freq: 300, to: 60, gain: 0.4 * s, attack: 0.2, decay: 3.2, delay: delay + 0.15 });
  },
  pencil: () => burst({ freq: 3200, Q: 2, gain: 0.05, decay: 0.06 }),
  build: () => (tone({ freq: 180, to: 90, type: 'sine', gain: 0.25, decay: 0.18 }), burst({ freq: 700, to: 300, gain: 0.12, decay: 0.18 })),
  splash: () => play('splash', { gain: 0.7, rate: 0.85 + Math.random() * 0.3 }) || burst({ freq: 1400, to: 500, Q: 0.8, gain: 0.25, attack: 0.01, decay: 0.35 }),
  saved: () => [523, 659, 784].forEach((f, k) => tone({ freq: f, gain: 0.12, decay: 0.35, delay: k * 0.09 })),
  combo: () => [659, 784, 988, 1319].forEach((f, k) => tone({ freq: f, gain: 0.1, decay: 0.3, delay: k * 0.07 })),
  trapped: () => [880, 698, 880, 698].forEach((f, k) => tone({ freq: f, type: 'square', gain: 0.05, decay: 0.12, delay: k * 0.15 })),
  lost: () => [392, 330, 262].forEach((f, k) => tone({ freq: f, gain: 0.1, decay: 0.4, delay: k * 0.18 })),
  warn: () => tone({ freq: 110, to: 70, type: 'sawtooth', gain: 0.08, decay: 0.9 }),
  powerDown: () => tone({ freq: 440, to: 40, type: 'sawtooth', gain: 0.12, decay: 1.2 }),
  tick: (go) => tone({ freq: go ? 880 : 520, type: 'sine', gain: 0.12, decay: go ? 0.3 : 0.12 }),
  page: () => burst({ freq: 500, to: 2500, Q: 0.6, gain: 0.12, attack: 0.08, decay: 0.3 }),
  hover: () => tone({ freq: 1320, type: 'sine', gain: 0.035, decay: 0.07 }), // soft: plays on every new cloud under the pointer
  select: () => tone({ freq: 660, to: 990, type: 'triangle', gain: 0.08, decay: 0.14 }),
  locked: () => [233, 196].forEach((f, k) => tone({ freq: f, type: 'triangle', gain: 0.07, decay: 0.16, delay: k * 0.09 })), // a soft 'nope'
  // a footstep: a scuff on dry ground, a splash that gets heavier and lower as the water deepens
  step: (depth) =>
    depth < 0.04
      ? burst({ type: 'highpass', freq: 1800, Q: 0.7, gain: 0.03, attack: 0.002, decay: 0.05 })
      : play('splash', { gain: Math.min(0.5, 0.12 + depth * 0.6), rate: Math.max(0.7, 1.7 - depth * 1.4), len: 0.6 }) || burst({ freq: 900 - depth * 400, Q: 0.8, gain: 0.08 + depth * 0.2, attack: 0.005, decay: 0.18 }),
  horn: () => [0, 0.55].forEach((d) => [233, 294].forEach((f) => tone({ freq: f, type: 'sawtooth', gain: 0.06, decay: 0.45, delay: d }))),
  confirm: () => [784, 1175].forEach((f, k) => tone({ freq: f, type: 'triangle', gain: 0.09, decay: 0.22, delay: k * 0.07 })),
};
