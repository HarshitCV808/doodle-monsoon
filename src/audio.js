// Every sound is made here with Web Audio (noise and oscillators): rain, thunder, the pencil, building,
// rescues. Nothing to download, works offline. Browsers only allow sound after a click or key press,
// so nothing plays until unlock() runs from one.
let ctx = null, out = null, rainGain = null, noise = null, rainNow = -1;
let muted = localStorage.getItem('dm-muted') === '1';
const listeners = new Set();

export const isMuted = () => muted;
export function onMuteChange(fn) { listeners.add(fn); fn(muted); }
export function setMuted(m) {
  muted = m;
  try { localStorage.setItem('dm-muted', m ? '1' : '0'); } catch {}
  if (out) out.gain.setTargetAtTime(m ? 0 : 0.8, ctx.currentTime, 0.05);
  listeners.forEach((fn) => fn(m));
}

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
  // the rain: looping noise, bright hiss on top and a soft roar underneath
  const src = ctx.createBufferSource();
  src.buffer = noise;
  src.loop = true;
  const hiss = filter('highpass', 900), roar = filter('lowpass', 500);
  rainGain = ctx.createGain();
  rainGain.gain.value = 0;
  src.connect(hiss).connect(rainGain);
  src.connect(roar).connect(rainGain);
  rainGain.connect(out);
  src.start();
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
export function setRain(amount) {
  if (!rainGain || Math.abs(amount - rainNow) < 0.02) return;
  rainNow = amount;
  rainGain.gain.setTargetAtTime(0.04 + amount * 0.3, ctx.currentTime, 0.6);
}

export const sfx = {
  thunder: (s = 1, delay = 0) => {
    burst({ type: 'lowpass', freq: 900, to: 90, gain: 0.55 * s, attack: 0.03, decay: 2.6, delay });
    burst({ type: 'lowpass', freq: 300, to: 60, gain: 0.4 * s, attack: 0.2, decay: 3.2, delay: delay + 0.15 });
  },
  pencil: () => burst({ freq: 3200, Q: 2, gain: 0.05, decay: 0.06 }),
  build: () => (tone({ freq: 180, to: 90, type: 'sine', gain: 0.25, decay: 0.18 }), burst({ freq: 700, to: 300, gain: 0.12, decay: 0.18 })),
  splash: () => burst({ freq: 1400, to: 500, Q: 0.8, gain: 0.25, attack: 0.01, decay: 0.35 }),
  saved: () => [523, 659, 784].forEach((f, k) => tone({ freq: f, gain: 0.12, decay: 0.35, delay: k * 0.09 })),
  combo: () => [659, 784, 988, 1319].forEach((f, k) => tone({ freq: f, gain: 0.1, decay: 0.3, delay: k * 0.07 })),
  trapped: () => [880, 698, 880, 698].forEach((f, k) => tone({ freq: f, type: 'square', gain: 0.05, decay: 0.12, delay: k * 0.15 })),
  lost: () => [392, 330, 262].forEach((f, k) => tone({ freq: f, gain: 0.1, decay: 0.4, delay: k * 0.18 })),
  warn: () => tone({ freq: 110, to: 70, type: 'sawtooth', gain: 0.08, decay: 0.9 }),
  powerDown: () => tone({ freq: 440, to: 40, type: 'sawtooth', gain: 0.12, decay: 1.2 }),
  tick: (go) => tone({ freq: go ? 880 : 520, type: 'sine', gain: 0.12, decay: go ? 0.3 : 0.12 }),
  page: () => burst({ freq: 500, to: 2500, Q: 0.6, gain: 0.12, attack: 0.08, decay: 0.3 }),
};
