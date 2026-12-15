// Scripted part of each level's storm, shared by the live game and the "no action" baseline run.
import { createSim, step, depthAt, addSink, forDisc } from './sim.js';
import { createDirector, directorStep } from './director.js';

export const TICK = 1 / 20;
// Illustrative repair + contents cost per second per metre of water above the plinth (₹), not survey data.
const DAMAGE = { house: 25000, hospital: 120000 };
export const PLINTH = 0.12; // m of water a building shrugs off
export const STRANDED = 0.35; // m at a house door that traps people

export function stormStep(sim, level) {
  const t = sim.time;
  // a calm start (Ward 1): light rain for the first `calm` seconds, then 4 s up to full
  const start = level.calm ? (t < level.calm ? 0.3 : Math.min(1, 0.3 + (0.7 * (t - level.calm)) / 4)) : Math.min(1, t / 4);
  sim.rain = level.rain * start * (1 + t * (level.rainGrowth || 0));
  for (const b of level.bursts) {
    if (!b.fired && t >= b.at) {
      b.fired = true;
      sim.bursts.push({ x: b.x, z: b.z, r: b.r, rate: b.rate, t: b.len });
    }
  }
  if (level.lakeInflow && !sim.inflow) {
    sim.inflow = { ...level.lakeInflow, t: 1e9 };
    sim.bursts.push(sim.inflow);
  }
  // mid-storm twists: extra cloudbursts, a lake surge, foam clogging the drain. Returned so the game can announce them.
  const fired = [];
  for (const tw of level.twists || []) {
    if (tw.fired || t < tw.at) continue;
    if (tw.clog && sim.clog) { tw.fired = true; continue; } // still there: no new pile to announce
    if (tw.clog && t - (sim.clearedAt ?? -1e9) < FOAM_GAP) continue; // never right after one is cleared: it waits
    tw.fired = true;
    for (const b of tw.bursts || []) sim.bursts.push({ ...b, t: b.len });
    if (tw.surge && sim.inflow) sim.inflow.rate = tw.surge;
    if (tw.clog) clog(sim, level.outlets[0]);
    fired.push(tw);
  }
  step(sim, TICK);
  return fired;
}

// foam blocks the ward's outlet: it drains at 5% until the player clears it
export function clog(sim, o) {
  if (sim.clog) return;
  const cells = [];
  forDisc(o.x, o.z, o.r, (i) => {
    cells.push([i, sim.sink[i]]);
    sim.sink[i] *= 0.05;
  });
  sim.clog = { x: o.x, z: o.z, cells };
}
export const FOAM_GAP = 10; // s: at least this long between clearing foam and the next pile
export function unclog(sim, t) {
  for (const [i, s] of sim.clog?.cells || []) sim.sink[i] = s;
  sim.clog = null;
  sim.clearedAt = t;
}

export function freshLevel(level) {
  return { ...level, bursts: level.bursts.map((b) => ({ ...b })), twists: (level.twists || []).map((t) => ({ ...t })) };
}

// Damage (₹) accrued this tick, given asset depths.
export function damageTick(sim, level) {
  let d = 0;
  const h = level.hospital;
  d += Math.max(0, depthAt(sim, h.x, h.z, 3.5) - PLINTH) * DAMAGE.hospital * TICK;
  for (const house of level.houses) d += Math.max(0, depthAt(sim, house.x, house.z) - PLINTH) * DAMAGE.house * TICK;
  return d;
}

// What happens if the player does nothing: damage and the hospital-depth curve (sampled every second).
// Deterministic, so each ward is simulated once per page (it costs 100-160 ms).
const baselines = new Map();
export function runBaseline(level) {
  if (!baselines.has(level.id)) baselines.set(level.id, simulateBaseline(level));
  return baselines.get(level.id);
}

function simulateBaseline(level) {
  const lv = freshLevel(level);
  const sim = createSim(lv);
  const dir = createDirector(lv);
  let damage = 0;
  const series = [], cum = [];
  for (let k = 0; k < level.duration / TICK; k++) {
    stormStep(sim, lv);
    directorStep(dir, sim, targetsOf(lv));
    damage += damageTick(sim, lv);
    if (k % 20 === 0) {
      series.push(meanAssetDepth(sim, lv));
      cum.push(damage); // damage so far, each second: lets an early finish charge the rest of the storm fairly
    }
  }
  return { damage, series, cum, sim };
}

export function meanAssetDepth(sim, level) {
  let s = depthAt(sim, level.hospital.x, level.hospital.z, 3.5);
  for (const h of level.houses) s += depthAt(sim, h.x, h.z);
  return s / (level.houses.length + 1);
}

// Places the director can aim at. In the live game, rescued families drop out of the list.
export function targetsOf(level, groups, defended = () => false) {
  const h = level.hospital;
  const t = [{ name: 'the hospital', x: h.x, z: h.z, weight: 0.1, defended: defended(h.x, h.z) }];
  const s = level.substation;
  if (s) t.push({ name: 'the power substation', x: s.x, z: s.z, weight: 0.12, defended: defended(s.x, s.z) });
  level.houses.forEach((o, k) => {
    if (!groups || groups[k].state === 'home' || groups[k].state === 'stranded')
      t.push({ name: o.family?.replace(/^The /, 'the ') || `the family at house ${k + 1}`, x: o.x, z: o.z, weight: 0, defended: defended(o.x, o.z) });
  });
  return t;
}

export { addSink };
