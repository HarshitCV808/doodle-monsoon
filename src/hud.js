// DOM HUD: status bar, perf panel, messages, floating tags, end-of-ward chart.
import { ai, LOCAL, gpuPossible } from './ai.js';
import { SAFE } from './game.js';

export const $ = (id) => document.getElementById(id);
const NS = 'http://www.w3.org/2000/svg';
const svgEl = (tag, attrs) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
};

export const rupees = (v) => {
  if (v >= 1e7) return `₹${(v / 1e7).toFixed(2)} crore`;
  if (v >= 1e5) return `₹${(v / 1e5).toFixed(1)} lakh`;
  return `₹${Math.round(v).toLocaleString('en-IN')}`;
};

// ---- perf panel -----------------------------------------------------------------------------

const BACKENDS = [
  { key: 'cpu', label: 'CPU', why: 'Loading…' },
  { key: 'gpu', label: 'Intel GPU', why: 'WebGPU is not available in this browser' },
  { key: 'openvino', label: 'OpenVINO', why: LOCAL ? 'Start the local OpenVINO server to enable this' : 'Run the OpenVINO server from the Windows ZIP and play from the page it opens' },
];

export function renderBackends(onPick) {
  const seg = $('backend-seg');
  seg.replaceChildren(
    ...BACKENDS.map((b) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.setAttribute('role', 'radio');
      const on = !!ai.backends[b.key], later = b.key === 'gpu' && !on && gpuPossible(); // loads on first click
      btn.disabled = !on && !later;
      btn.setAttribute('aria-checked', String(ai.active === b.key));
      // say GPU honestly when it isn't Intel (e.g. testing on a Mac)
      btn.textContent = b.key === 'gpu' && on && !/intel/i.test(ai.backends.gpu.vendor) ? 'GPU' : b.label;
      btn.title = on ? ai.backends[b.key].device : later ? 'Loads the WebGPU engine (about 7 MB) the first time' : b.key === 'gpu' && ai.gpuError ? ai.gpuError : b.why;
      btn.onclick = () => onPick(b.key);
      return btn;
    }),
  );
  const dev = ai.backends[ai.active]?.device;
  let d = $('perf').querySelector('.device');
  if (!d) {
    d = document.createElement('span');
    d.className = 'device';
    $('backend-seg').after(d);
  }
  d.textContent = dev ? `Using ${dev}` : '';
  activeLabel = seg.querySelector('[aria-checked="true"]')?.textContent || 'CPU';
  perfSummary();
}

// the collapsed panel is one line: backend, last drawing, frame rate
let activeLabel = 'CPU';
const perfSummary = () => ($('perf-sum').textContent = [activeLabel, $('perf-ms').textContent, $('perf-fps').textContent].filter((t) => t !== '–').join(' · '));
$('perf-toggle').onclick = () => $('perf-toggle').setAttribute('aria-expanded', $('perf').classList.toggle('open'));

let fpsFrames = 0, fpsT = 0;
export function tickPerf(dt) {
  fpsFrames++;
  fpsT += dt;
  if (fpsT >= 0.5) {
    $('perf-fps').textContent = `${Math.round(fpsFrames / fpsT)} fps`;
    fpsFrames = fpsT = 0;
    perfSummary();
  }
}

export function showInference(ms) {
  $('perf-ms').textContent = `${ms < 10 ? ms.toFixed(1) : Math.round(ms)} ms`;
  perfSummary();
  // sparkline: recent inference times, shared 0..max scale, newest at the right
  const h = ai.history, svg = $('spark');
  const max = Math.max(5, ...h);
  const pts = h.map((v, i) => `${(i / 39) * 160},${27 - (v / max) * 24}`).join(' ');
  svg.replaceChildren(
    svgEl('line', { x1: 0, y1: 27.5, x2: 160, y2: 27.5, stroke: 'rgba(243,246,242,0.25)', 'stroke-width': 1 }),
    svgEl('polyline', { points: pts, fill: 'none', stroke: '#f3f6f2', 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round', 'vector-effect': 'non-scaling-stroke' }),
  );
  svg.setAttribute('aria-label', `Last ${h.length} drawings took up to ${max.toFixed(1)} ms`);
}

// benchmark: { name: {median, p95, device} } -> horizontal bars, value at the tip
export function showBenchmark(res, box = $('bench-out'), ink = '#f3f6f2') {
  const rows = Object.entries(res);
  const max = Math.max(...rows.map(([, r]) => r.median));
  const W = 240, rowH = 26;
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${rows.length * rowH}`, role: 'img', 'aria-label': 'Median time per drawing by backend' });
  rows.forEach(([name, r], i) => {
    const y = i * rowH;
    // say 'Intel GPU' only when it really is one (a judge's own laptop may not be)
    const label = name === 'gpu' && !/intel/i.test(r.device) ? 'GPU' : BACKENDS.find((b) => b.key === name)?.label || name;
    const w = Math.max(4, (r.median / max) * (W - 130));
    const t = svgEl('text', { x: 0, y: y + 16, fill: ink, 'font-size': 12 });
    t.textContent = label;
    const bar = svgEl('path', { d: `M72 ${y + 6} h${w - 4} a4 4 0 0 1 4 4 v6 a4 4 0 0 1 -4 4 h${-(w - 4)} z`, fill: ink });
    const v = svgEl('text', { x: 72 + w + 6, y: y + 16, fill: ink, 'font-size': 12, 'font-weight': 700 });
    v.textContent = `${r.median.toFixed(2)} ms`;
    const tip = svgEl('title', {});
    tip.textContent = `${r.device}: median ${r.median.toFixed(2)} ms, 95th percentile ${r.p95.toFixed(2)} ms`;
    bar.append(tip);
    svg.append(t, bar, v);
  });
  box.replaceChildren(svg);
}

// ---- status + messages ----------------------------------------------------------------------

export function showStatus(g) {
  $('clock-bar').style.transform = `scaleX(${Math.max(0, 1 - g.sim.time / g.level.duration)})`;
  $('hospital-bar').style.transform = `scaleX(${g.hospital / 100})`;
  $('hospital-meter').classList.toggle('danger', g.hospital > 50);
  $('hospital-meter').classList.toggle('rising', !g.over && g.sim.time - (g.hospitalRiseAt ?? -1e9) < 1.5); // flashes while water gets in
  const safe = g.groups.filter((f) => SAFE.includes(f.state)).reduce((s, f) => s + f.n, 0);
  const total = g.groups.reduce((s, f) => s + f.n, 0);
  const people = `${safe} of ${total}`;
  if ($('people-count').textContent !== people) $('people-count').textContent = people; // a same-text write still dirties the layout
  $('ink-bar').style.transform = `scaleX(${g.ink / 100})`;
  $('hospital-progress').setAttribute('aria-valuenow', Math.round(g.hospital));
  $('ink-progress').setAttribute('aria-valuenow', Math.round(g.ink));
}

// on a touch screen you tap: every message that says "click" says "tap" there (and drops mouse-only advice)
const TOUCH = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
export const tapWords = (s) => (TOUCH ? s.replace(/ ?Esc or right-click cancels\./g, '').replace(/\bClick/g, 'Tap').replace(/\bclick/g, 'tap') : s);

let toastTimer, dirTimer;
export function toast(html, ms = 3600) {
  const t = $('toast');
  t.innerHTML = tapWords(html);
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), ms);
}
export function hideMessages() {
  clearTimeout(toastTimer);
  clearTimeout(dirTimer);
  $('toast').hidden = $('director').hidden = true;
}
let dirAbout = null; // what the Monsoon AI's message is about (a family), so it can go as soon as it no longer applies
export function directorMsg(html, ms = 4200, about = null) {
  const t = $('director');
  t.innerHTML = `<span>${tapWords(html)}</span>`; // one flex item, so the strip keeps the spaces round its bold words
  t.hidden = false;
  dirAbout = about;
  clearTimeout(dirTimer);
  dirTimer = setTimeout(() => (t.hidden = true), ms);
}
export function dropDirector(about) {
  if (dirAbout !== about || $('director').hidden) return;
  clearTimeout(dirTimer);
  $('director').hidden = true;
}

// floating tags that follow a 3D point
export const tags = new Map();
export function tag(key, text, cls = '') {
  let el = tags.get(key);
  if (!el) {
    el = document.createElement('div');
    $('labels').append(el);
    tags.set(key, el);
  }
  if (el.dataset.text !== text) {
    el.className = `tag ${cls}`;
    el.textContent = tapWords((el.dataset.text = text));
    el.half = el.hh = 0; // main.js re-measures the size
  }
  return el;
}
export function untag(key) {
  tags.get(key)?.remove();
  tags.delete(key);
}
export function clearTags() {
  tags.forEach((el) => el.remove());
  tags.clear();
}

// ---- end-of-ward chart ----------------------------------------------------------------------

export function drawChart(you, none, seconds) {
  const svg = $('chart');
  const W = svg.clientWidth || 640, H = 160, L = 34, R = 96, T = 10, B = 24;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  const max = Math.max(0.5, ...you, ...none);
  const ymax = Math.ceil(max * 4) / 4;
  const n = Math.max(you.length, none.length);
  const x = (i) => L + (i / Math.max(1, n - 1)) * (W - L - R);
  const y = (v) => T + (1 - v / ymax) * (H - T - B);
  const kids = [];
  for (let k = 0; k <= 4; k++) {
    const v = (ymax * k) / 4;
    kids.push(svgEl('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), stroke: '#c9d8d2', 'stroke-width': 1 }));
    const t = svgEl('text', { x: L - 6, y: y(v) + 4, 'text-anchor': 'end', 'font-size': 11, fill: '#5a6b68' });
    t.textContent = String(+v.toFixed(2));
    kids.push(t);
  }
  for (const s of [0, Math.round(seconds / 2), seconds]) {
    const t = svgEl('text', { x: x((s / seconds) * (n - 1)), y: H - 6, 'text-anchor': 'middle', 'font-size': 11, fill: '#5a6b68' });
    t.textContent = `${s}s`;
    kids.push(t);
  }
  const line = (arr, color, dash) =>
    svgEl('polyline', { points: arr.map((v, i) => `${x(i)},${y(v)}`).join(' '), fill: 'none', stroke: color, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round', ...(dash ? { 'stroke-dasharray': '6 5' } : {}) });
  kids.push(line(none, '#c0661a', true), line(you, '#3557c8'));
  // end labels, nudged apart if they collide
  const ends = [
    { v: none[none.length - 1] ?? 0, i: none.length - 1, text: 'If nobody acted', color: '#c0661a' },
    { v: you[you.length - 1] ?? 0, i: you.length - 1, text: 'Your fixes', color: '#3557c8' },
  ].map((e) => ({ ...e, ly: y(e.v) }));
  if (Math.abs(ends[0].ly - ends[1].ly) < 14) {
    const [hi, lo] = ends[0].ly < ends[1].ly ? ends : [ends[1], ends[0]];
    hi.ly -= 7; lo.ly += 7;
  }
  for (const e of ends) {
    if (e.i < 0) continue; // the endless storm has no "nobody acted" run
    kids.push(svgEl('circle', { cx: x(e.i), cy: y(e.v), r: 4, fill: e.color, stroke: '#eef3ec', 'stroke-width': 2 }));
    const t = svgEl('text', { x: x(e.i) + 9, y: e.ly + 4, 'font-size': 12, fill: '#24324a', 'font-weight': 700 });
    t.textContent = e.text;
    kids.push(t);
  }
  const cross = svgEl('line', { y1: T, y2: H - B, stroke: '#24324a', 'stroke-width': 1, visibility: 'hidden' });
  kids.push(cross);
  svg.replaceChildren(...kids);
  document.querySelector('.legend .none').hidden = !none.length;
  svg.setAttribute('aria-label', `Average water depth over ${seconds} seconds. With your fixes it ended at ${ends[1].v.toFixed(2)} m; if nobody acted, ${ends[0].v.toFixed(2)} m.`);

  // crosshair + tooltip
  const tip = $('chart-tip');
  svg.onpointermove = (ev) => {
    const r = svg.getBoundingClientRect();
    const px = ((ev.clientX - r.left) / r.width) * W;
    const i = Math.max(0, Math.min(n - 1, Math.round(((px - L) / (W - L - R)) * (n - 1))));
    cross.setAttribute('x1', x(i));
    cross.setAttribute('x2', x(i));
    cross.setAttribute('visibility', 'visible');
    tip.hidden = false;
    tip.style.left = `${(x(i) / W) * 100}%`;
    tip.textContent = `${Math.round((i / Math.max(1, n - 1)) * seconds)}s: you ${(you[i] ?? 0).toFixed(2)} m${none.length ? `, nobody ${(none[i] ?? 0).toFixed(2)} m` : ''}`;
  };
  svg.onpointerleave = () => { cross.setAttribute('visibility', 'hidden'); tip.hidden = true; };

  // the same numbers as a table for screen readers
  const rows = none.map((v, i) => `<tr><td>${Math.round((i / Math.max(1, n - 1)) * seconds)}</td><td>${(you[i] ?? 0).toFixed(2)}</td><td>${v.toFixed(2)}</td></tr>`).filter((_, i) => i % 5 === 0);
  $('chart-table').innerHTML = `<caption>Average water depth (m)</caption><tr><th>Second</th><th>With your fixes</th><th>If nobody acted</th></tr>${rows.join('')}`;
}
