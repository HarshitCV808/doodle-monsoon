// Self-check for the flood sim. Run: node scripts/sim.test.mjs  (add --tune to print per-level curves)
import assert from 'node:assert/strict';
import { createSim, step, totalWater, addBlock, idx, N, depthAt } from '../src/sim.js';
import { LEVELS, PRACTICE, ENDLESS } from '../src/levels.js';
import { runBaseline, freshLevel, stormStep, unclog, addSink, TICK, FOAM_GAP } from '../src/storm.js';
import { lineCells, wardStars, familyTick, snapshot, changes, undoLast, forecastSub, update, hospitalWall, check } from '../src/game.js';
import { createDirector, directorStep } from '../src/director.js';

// 1. Flow conserves water (no rain, no sinks).
const flat = createSim({ height: (x) => x * 0.01 });
flat.water[idx(10, 10)] = 5;
for (let i = 0; i < 500; i++) step(flat, 0.05);
assert.ok(Math.abs(totalWater(flat) - 5) < 1e-3, 'water is conserved');
assert.ok(flat.water[idx(0, 10)] > flat.water[idx(30, 10)], 'water collects downhill');
assert.ok(Math.min(...flat.water) >= 0, 'no negative depth');

// 2. A wall holds water back.
const walled = createSim({ height: () => 0 });
const wall = [];
for (let z = 0; z < N; z++) wall.push(idx(20, z));
addBlock(walled, wall, 2);
for (let z = 0; z < N; z++) walled.water[idx(5, z)] = 1;
for (let i = 0; i < 2000; i++) step(walled, 0.05);
assert.ok(walled.water[idx(40, 30)] === 0, 'nothing passes a 2 m wall');
assert.ok(walled.water[idx(10, 30)] > 0.04, 'water pools behind the wall');

// 2b. A diagonal wall laid by dragging is watertight too (8-connected line vs 4-way flow).
const diag = createSim({ height: () => 0 });
const cells = [];
for (let k = 0; k < 5; k++) cells.push(...lineCells({ x: k * 13, z: 63 - k * 13 }, { x: (k + 1) * 13, z: 63 - (k + 1) * 13 }));
cells.push(...lineCells({ x: 63, z: 0 }, { x: 63, z: 0 }));
addBlock(diag, cells.map((c) => idx(c.x, c.z)), 2);
diag.water[idx(2, 2)] = 20;
for (let i = 0; i < 3000; i++) step(diag, 0.05);
assert.ok(diag.water[idx(60, 60)] === 0, 'a diagonal wall does not leak');

// 3. Every level floods something if the player does nothing, but not instantly.
for (const lv of LEVELS) {
  const b = runBaseline(lv);
  assert.ok(b.damage > 0, `${lv.id} causes damage when idle`);
  assert.ok(b.series[5] < b.series[b.series.length - 1], `${lv.id} water rises over time`);
  if (process.argv.includes('--tune')) {
    const h = lv.hospital;
    console.log(lv.id, 'damage ₹', Math.round(b.damage).toLocaleString('en-IN'),
      '| hospital depth end', depthAt(b.sim, h.x, h.z, 3.5).toFixed(2),
      '| houses', lv.houses.map((o) => depthAt(b.sim, o.x, o.z).toFixed(2)).join(' '),
      '\n  mean asset depth / 5s:', b.series.filter((_, i) => i % 5 === 0).map((v) => v.toFixed(2)).join(' '));
  }
}
// the cumulative no-action damage ends at the total, so an early finish never invents savings
for (const lv of LEVELS) {
  const b = runBaseline(lv);
  assert.ok(b.cum.at(-1) <= b.damage, `${lv.id}: the per-second total never passes the full total`);
  assert.ok(b.cum.every((v, i) => i === 0 || v >= b.cum[i - 1]), `${lv.id}: damage only grows`);
}

// practice: the guided wall keeps the Lees dry; without it they get trapped
{
  const lees = (wall) => {
    const lv = freshLevel(PRACTICE);
    const sim = createSim(lv);
    if (wall) addBlock(sim, lineCells(lv.guide.from, lv.guide.to).map((c) => idx(c.x, c.z)), 1.1);
    sim.bursts.push({ ...lv.flood, t: lv.flood.len });
    let max = 0;
    for (let k = 0; k < 20 * 30; k++) { stormStep(sim, lv); max = Math.max(max, depthAt(sim, lv.houses[0].x, lv.houses[0].z)); }
    return max;
  };
  assert.ok(lees(false) > 0.35, 'practice: no wall should trap the Lees');
  assert.ok(lees(true) < 0.35, 'practice: the guided wall should keep the Lees dry');
}

// each ward's star goal
{
  const [kor, silk, bel] = LEVELS;
  assert.ok(kor.goal.check({ powerCut: false }) && !kor.goal.check({ powerCut: true }));
  assert.ok(silk.goal.check({ routeOpen: true }) && !silk.goal.check({ routeOpen: false }));
  assert.ok(bel.goal.check({ delivered: 3 }) && !bel.goal.check({ delivered: 2 }));
  assert.deepEqual(silk.newTools, ['boat', 'bridge']);
  assert.ok(bel.tools.includes('wall') && bel.tools.includes('garden'), 'later wards keep earlier tools');
}

// each ward's job really fails if nobody acts (so the star means something), and the twists fire
{
  const run = (L, probe) => {
    const lv = freshLevel(L), sim = createSim(lv);
    let worst = 0, twists = 0;
    for (let k = 0; k < L.duration / TICK; k++) {
      twists += stormStep(sim, lv).length;
      worst = Math.max(worst, probe(sim));
    }
    return { worst, twists, sim };
  };
  const [kor, silk, bel] = LEVELS;
  const k = run(kor, (sim) => depthAt(sim, kor.substation.x, kor.substation.z));
  assert.ok(k.worst > 0.35 && k.twists === 1, `the substation floods when idle (${k.worst.toFixed(2)} m)`);
  // ...and a storm drain ending beside the substation saves it (the hint the job card gives)
  {
    const lv = freshLevel(kor), sim = createSim(lv), s = kor.substation;
    addSink(sim, s.x, s.z + 3, 1.5, 0.35, Infinity);
    let worst = 0;
    for (let t = 0; t < kor.duration / TICK; t++) { stormStep(sim, lv); worst = Math.max(worst, depthAt(sim, s.x, s.z)); }
    assert.ok(worst < 0.35, `a drain keeps the substation dry (${worst.toFixed(2)} m)`);
  }
  const road = (sim) => Math.max(...[10, 14, 18, 22].map((x) => depthAt(sim, x, 32, 0.5)));
  const s = run(silk, road);
  assert.ok(s.worst > 0.45, `the ambulance road floods when idle (${s.worst.toFixed(2)} m)`);
  const b = run(bel, () => 0);
  assert.ok(b.twists === 2 && b.sim.clog, 'Bellandur clogs its drain and surges (no second pile while the first is still there)');
  // foam cleared just before the second pile is due: the next one waits at least FOAM_GAP seconds
  for (const clearAt of [40, 70]) {
    const lv = freshLevel(bel), sim = createSim(lv);
    let piled = null;
    for (let k = 0; k < bel.duration / TICK; k++) {
      if (sim.clog && sim.time >= clearAt && sim.time < clearAt + TICK) unclog(sim, sim.time);
      const had = !!sim.clog;
      stormStep(sim, lv);
      if (!had && sim.clog && sim.time > 30) piled ??= sim.time;
    }
    const due = Math.max(72, clearAt + FOAM_GAP);
    assert.ok(piled >= due - TICK && piled < due + 1, `cleared at ${clearAt} s: the next pile comes at ${piled?.toFixed(1)} s, not before ${due} s`);
  }
  unclog(b.sim);
  assert.ok(!b.sim.clog && b.sim.sink[idx(bel.outlets[0].x, bel.outlets[0].z)] > 0.5, 'clearing the foam restores the outlet');
}

// the Monsoon AI goes around a wall instead of through it
{
  const L = LEVELS[0], sim = createSim(L);
  const target = [{ name: 'the Reddys', x: 16, z: 36, weight: 0, defended: false }];
  const first = directorStep(createDirector(L, 0), sim, target).warn;
  const wall = [];
  for (let k = -4; k <= 4; k++) wall.push(idx(Math.round((first.x + 16) / 2) + (first.z === 36 ? 0 : k), Math.round((first.z + 36) / 2) + (first.z === 36 ? k : 0)));
  addBlock(sim, wall, 1.1);
  const second = directorStep(createDirector(L, 0), sim, target).warn;
  assert.ok(second.x !== first.x || second.z !== first.z, 'it picks another side');
  assert.equal(second.reason, 'it found a way around your wall');
}

// a family on its roof needs a boat once the water passes the ward's roofRisk, and is caught if none comes
{
  const lv = { roofRisk: 0.5 }, fam = { state: 'roof', house: {} };
  assert.equal(familyTick(fam, 0.4, lv), null, 'shallow: stays on the roof');
  assert.equal(familyTick(fam, 0.6, lv), 'rising', 'deep: needs a boat');
  familyTick(fam, 0.3, lv);
  assert.equal(fam.state, 'roof', 'the water drops back: safe on the roof again');
  familyTick(fam, 0.6, lv);
  let ev = null;
  for (let k = 0; k < 2000 && !ev; k++) ev = familyTick(fam, 0.6, lv);
  assert.equal(ev, 'caught', 'no boat in time');
  const ward1 = { state: 'roof', house: {} };
  assert.equal(familyTick(ward1, 5, {}), null, 'no roofRisk: a roof is safe for good');
}

// Undo: a wall plus a drain's sink go back exactly, the ink comes back, and a build that moved people stays.
{
  const sim = createSim({ height: () => 0 });
  const fam = { state: 'stranded' };
  const g = { sim: Object.assign(sim, { time: 0 }), ink: 10, over: false, route: [], covered: new Set(), combos: [], pumps: [], boats: [], groups: [fam], world: { layer: { remove() {} } }, built: [] };
  const before = snapshot(g);
  const ground = sim.ground.slice(), sinkCap = sim.sinkCap.slice();
  addBlock(sim, [idx(5, 5), idx(6, 5)], 0.6);
  addSink(sim, 20, 20, 2, 0.1, 0.5);
  g.built.push({ key: 'wall', at: 0, mesh: { userData: {} }, undo: changes(g, before) });
  sim.sinkCap[idx(20, 20)] -= 0.2; // the sink soaked some up before the undo: that stays used
  assert.deepEqual(undoLast(g), { ok: true, key: 'wall' });
  assert.equal(sim.block[idx(5, 5)], 0);
  assert.equal(sim.sink[idx(20, 20)], 0);
  assert.equal(sim.sinkCap[idx(20, 20)], 0); // never negative
  assert.deepEqual([...sim.ground], [...ground]);
  assert.ok(g.ink > 10 && g.built.length === 0);
  const b2 = snapshot(g);
  fam.state = 'roof'; // a ladder rescued them
  g.built.push({ key: 'ladder', at: 0, mesh: { userData: {} }, undo: changes(g, b2) });
  assert.equal(undoLast(g).ok, false);
  assert.equal(g.built.length, 1);
  fam.state = 'stranded';
  g.built[0].undo.moved = false;
  sim.time = 11; // past the undo window
  assert.match(undoLast(g).why, /Too late/);
}

// Endless: the hospital's yard drains are what make a wall ring around it worth building (without them, the rain
// trapped inside floods it sooner than no wall at all).
{
  const h = ENDLESS.hospital, dryFor = (ring, drains) => {
    const lv = freshLevel(ENDLESS), sim = createSim(lv);
    if (drains) addSink(sim, h.x, h.z, 3.5, ENDLESS.hospitalDrain, Infinity);
    if (ring) {
      const cells = [];
      for (let k = -5; k <= 5; k++) cells.push(idx(h.x + k, h.z - 5), idx(h.x + k, h.z + 5), idx(h.x - 5, h.z + k), idx(h.x + 5, h.z + k));
      addBlock(sim, cells, 1.1);
    }
    while (sim.time < 300 && depthAt(sim, h.x, h.z, 3.5) < 0.12) { stormStep(sim, lv); step(sim, TICK); }
    return sim.time;
  };
  const open = dryFor(false, true), walled = dryFor(true, true), noDrains = dryFor(true, false);
  if (process.argv.includes("--tune")) console.log({ open, walled, noDrains });
  assert.ok(walled > open + 20, `a wall ring keeps the endless hospital dry longer (${walled.toFixed(0)} s vs ${open.toFixed(0)} s)`);
  assert.ok(walled > noDrains + 20, `the yard drains matter (${walled.toFixed(0)} s vs ${noDrains.toFixed(0)} s)`);
}

// 3c. The Ward 1 drain forecast agrees with the real storm, and leaves the live game untouched.
{
  const lv = freshLevel(LEVELS[0]), sim = createSim(lv), s = lv.substation;
  const mk = () => ({ level: lv, sim, dir: createDirector(lv), events: {}, pumps: [], built: [], boats: [], combos: [], route: [], covered: new Set(), flooded: [], towers: [], hospital: 0, ink: 0, damage: 0, series: [], acc: 0, powerCut: false, baseline: { damage: 0, cum: [0], series: [] }, groups: lv.houses.map((h) => ({ house: h, n: h.people, state: 'home', wait: 0 })) });
  const g = mk();
  for (let i = 0; i < 40; i++) update(g, 0.05); // 2 s in
  const water = g.sim.water.slice(), t = g.sim.time;
  const f = forecastSub(g);
  assert.ok(g.sim.time === t && g.sim.water.every((w, i) => w === water[i]) && !lv.bursts.some((b) => b.fired && b.at > t), 'the forecast runs on a copy');
  while (!g.over && !g.powerCut) update(g, 0.05);
  assert.equal(f.dry, !g.powerCut, 'forecast and storm agree on the substation');
  if (!f.dry) assert.ok(Math.abs(f.at - g.sim.time) < 0.2, `same flood time (${f.at.toFixed(1)} vs ${g.sim.time.toFixed(1)})`);
  // a big outlet right on the substation keeps it dry, and the forecast says so
  const g2 = mk(); g2.sim = createSim(lv); g2.level = freshLevel(LEVELS[0]);
  addSink(g2.sim, s.x, s.z, 3, 2, Infinity);
  assert.ok(forecastSub(g2).dry, 'an outlet on the substation keeps it dry');
}

// 3d. Ward 3 paces its calls for help: never more than two families in danger at once, new calls 8 s apart.
{
  const lv = freshLevel(LEVELS[2]), sim = createSim(lv);
  const g = { level: lv, sim, dir: createDirector(lv), events: {}, pumps: [], built: [], boats: [], combos: [], route: [], covered: new Set(), flooded: [], towers: (lv.towers || []).map((t) => ({ ...t, done: false })), hospital: 0, ink: 0, damage: 0, series: [], acc: 0, powerCut: false, baseline: { damage: 0, cum: [0], series: [] }, groups: lv.houses.map((h) => ({ house: h, n: h.people, state: 'home', wait: 0 })) };
  const calls = [];
  let most = 0;
  g.events.family = (f, ev) => ev === 'stranded' && calls.push(g.sim.time);
  while (!g.over) {
    update(g, 0.05);
    most = Math.max(most, g.groups.filter((f) => f.state === 'stranded' || f.state === 'rising').length);
  }
  assert.ok(calls.length >= 2, `Ward 3 still asks for help (${calls.length} calls)`);
  assert.ok(most <= 2, `at most two families in danger at once (${most})`);
  assert.ok(calls.every((t, k) => !k || t - calls[k - 1] >= 8 - 1e-6), `calls at least 8 s apart (${calls.map((t) => t.toFixed(0)).join(', ')})`);
}

// 3e. A wall drawn next to the hospital guards that whole side (a half ring, plus the yard drains): reacting to the
// flashing sign with such walls keeps the Ward 2 and Ward 3 hospitals open, while doing nothing floods them.
for (const L of [LEVELS[1], LEVELS[2]]) {
  const mk = () => { const lv = freshLevel(L); return { level: lv, sim: createSim(lv), dir: createDirector(lv), events: {}, pumps: [], built: [], boats: [], combos: [], route: [], covered: new Set(), flooded: [], towers: (lv.towers || []).map((t) => ({ ...t, done: false })), hospital: 0, ink: 0, damage: 0, series: [], acc: 0, powerCut: false, baseline: { damage: 0, cum: [0], series: [] }, groups: lv.houses.map((h) => ({ house: h, n: h.people, state: 'home', wait: 0 })) }; };
  const idle = mk();
  while (!idle.over) update(idle, 0.05);
  assert.ok(idle.hospital >= 100, `${L.id}: doing nothing floods the hospital`);
  const g = mk(), hp = L.hospital, sides = [];
  while (!g.over) {
    update(g, 0.05);
    if (!g.inflow || g.hospital <= 0 || sides.length >= 3) continue;
    const at = { x: g.inflow.x, z: g.inflow.z }, hw = hospitalWall(g, at, null); // a wall drawn on the sign
    assert.ok(hw && check(g, 'wall', at, at).arc, `${L.id}: a wall at the sign snaps round the hospital`);
    if (sides.includes(hw.side)) continue;
    sides.push(hw.side);
    const cells = hw.pts.slice(1).flatMap((p, k) => lineCells(hw.pts[k], p)).map((c) => idx(c.x, c.z));
    addBlock(g.sim, cells, 1.1);
    if (sides.length <= 2) addSink(g.sim, hp.x, hp.z, 3.5, 0.03, Infinity); // what build() adds for a hospital wall (two at most)
  }
  assert.ok(g.hospital < 50, `${L.id}: walling the flashing side keeps the hospital open (meter ${g.hospital.toFixed(0)}, walls ${sides.join(', ')})`);
}

console.log('sim ok');

await import('./input.test.mjs'); // the input rules too, so npm test and every build check them

// Stars: a ward is won only with the hospital open and at least half the people safe; the other stars need the win.
assert.deepEqual(wardStars({ hospitalOpen: true, safe: 0, total: 20, caught: false, goalMet: true }), [false, false, false], 'nobody safe: no stars, even with the job done');
assert.deepEqual(wardStars({ hospitalOpen: true, safe: 10, total: 20, caught: false, goalMet: true }), [true, true, true]);
assert.deepEqual(wardStars({ hospitalOpen: true, safe: 9, total: 20, caught: false, goalMet: true }), [false, false, false], 'under half');
assert.deepEqual(wardStars({ hospitalOpen: false, safe: 20, total: 20, caught: false, goalMet: true }), [false, true, true], 'hospital flooded: only the first star is lost');
assert.deepEqual(wardStars({ hospitalOpen: true, safe: 15, total: 20, caught: true, goalMet: false }), [true, false, false]);
console.log('stars ok');
