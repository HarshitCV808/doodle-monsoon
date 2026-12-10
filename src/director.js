// The monsoon director: every few seconds it aims a cloudburst at the most exposed place,
// and says why. It is a scoring rule (not a learned model) so its choice is explainable.
// Used by the live game and by the "no action" baseline, so the comparison is fair.
import { depthAt, forDisc, N, idx } from './sim.js';
import { PLINTH } from './storm.js';

const EVERY = 11; // seconds between cloudbursts
const WARN = 3; // seconds of warning before it hits

export function createDirector(level, firstAt = 8) {
  return { next: firstAt, pending: null, level };
}

// targets: [{ name, x, z, defended: bool, weight }] currently worth protecting
// returns an event when a warning starts ({warn}) or a burst lands ({land})
export function directorStep(dir, sim, targets) {
  const t = sim.time;
  if (dir.pending && t >= dir.pending.at) {
    const p = dir.pending;
    dir.pending = null;
    sim.bursts.push({ x: p.x, z: p.z, r: p.r, rate: p.rate, t: p.len });
    return { land: p };
  }
  if (dir.pending || t < dir.next || t > dir.level.duration - 8 || !targets.length) return null;
  dir.next = t + EVERY;

  // weakest spot = deepest water around it, plus a penalty when nothing is defending it
  let best = null;
  for (const tg of targets) {
    const d = depthAt(sim, tg.x, tg.z, 2.5);
    const score = d + (tg.defended ? 0 : 0.25) + tg.weight;
    if (!best || score > best.score) best = { ...tg, d, score };
  }
  // the player doing well (more places dry) gets a heavier storm; struggling players get a lighter one
  const dry = targets.filter((tg) => depthAt(sim, tg.x, tg.z, 2.5) < PLINTH).length / targets.length;
  const intensity = 0.7 + 0.6 * dry;
  // aim uphill of the target so the water runs down onto it, from a side your walls don't cover
  let up = { x: best.x, z: best.z, h: -Infinity }, top = -Infinity;
  for (let k = 0; k < 12; k++) {
    const a = (k / 12) * Math.PI * 2;
    const x = Math.round(best.x + Math.cos(a) * 8), z = Math.round(best.z + Math.sin(a) * 8);
    if (x < 1 || z < 1 || x > N - 2 || z > N - 2) continue;
    let h = 0, n = 0;
    forDisc(x, z, 2, (i) => { h += sim.ground[i]; n++; });
    top = Math.max(top, h / n);
    if (h / n > up.h && !walled(sim, x, z, best)) up = { x, z, h: h / n };
  }
  if (up.h === -Infinity) up = { x: best.x, z: best.z, h: top }; // walled in on every side: drop it right on top
  const around = up.h < top - 0.05; // the best slope was behind a wall, so it went around
  const reason = around ? 'it found a way around your wall'
    : best.d > 0.15
    ? `the water there is already ${best.d.toFixed(1)} m deep`
    : best.defended ? 'it is the lowest ground left' : 'nothing is protecting it yet';
  dir.pending = { at: t + WARN, x: up.x, z: up.z, r: 7, rate: 0.028 * intensity, len: 8, target: best.name, reason, intensity };
  return { warn: dir.pending };
}

// does a wall stand between this point and the target?
function walled(sim, x, z, t) {
  for (let s = 0.2; s < 1; s += 0.1) if (sim.block[idx(Math.round(x + (t.x - x) * s), Math.round(z + (t.z - z) * s))] > 0) return true;
  return false;
}

export { idx };
