// Survive the Flood: the safety rules, the flow estimate, and the level's timing. Run: npm test
import assert from 'node:assert/strict';
import { createSim, N } from '../src/sim.js';
import { SURVIVE } from '../src/levels.js';
import { freshLevel, stormStep, TICK } from '../src/storm.js';
import { waterRules, flowAt, surfaceAt, heightAt, hazardAt, MANHOLE_R, starsFor, aroundTerrace } from '../src/survive.js';

// ---- the water rules: depth (m) and flow (m/s) -> how you may move
const r = waterRules;
assert.deepEqual([r(0, 0).band, r(0, 0).speed, r(0, 0).run], ['ankle', 1, true]);
assert.equal(r(0.149, 2).slip, null, 'ankle-deep water never knocks you over, however fast');
assert.deepEqual([r(0.15, 0).band, r(0.15, 0).speed, r(0.15, 0).run], ['knee', 0.6, false]);
assert.deepEqual([r(0.5, 0).band, r(0.5, 0).speed, r(0.5, 0).run, r(0.5, 0).push > 0], ['waist', 0.35, false, true]);
assert.equal(r(0.3, 0).push, 0, 'the current only pushes you from waist deep');
assert.equal(r(0.9, 0).slip, null, '0.9 m is the limit, not over it');
assert.equal(r(0.91, 0).slip, 'deep');
assert.equal(r(0.2, 0.61).slip, 'fast', 'fast water at knee depth knocks you over');
assert.equal(r(0.2, 0.6).slip, null);
assert.equal(r(0.2, 0.4).fastWarn, true, 'the warning comes before the danger');
assert.equal(r(0.2, 0.7).fastWarn, false, 'no warning once it is a slip');
assert.equal(r(0.05, 0.7).fastWarn, false);

// ---- flowAt: a still pond reads 0; water moving +x reads +x
{
  const lv = freshLevel(SURVIVE), sim = createSim(lv), i = 20 * N + 20;
  sim.water.fill(0);
  sim.out.fill(0);
  sim.water[i] = 0.4;
  assert.equal(flowAt(sim, 20, 20).speed, 0);
  sim.out[i * 4] = 0.01; // leaving towards +x
  const f = flowAt(sim, 20, 20);
  assert.ok(f.vx > 0 && f.vz === 0 && f.speed > 0, 'flow points the way the water left');
  sim.water[i] = 0.01;
  assert.equal(flowAt(sim, 20, 20).speed, 0, 'a film of water has no current');
}

// ---- the level: the low street goes first, the underpass floods by about 60 s, the high road stays walkable
{
  const lv = freshLevel(SURVIVE), sim = createSim(lv);
  const depth = (x, z) => Math.max(0, surfaceAt(sim, x, z) - heightAt(sim, x, z));
  const at = {};
  while (sim.time < lv.duration - 1e-6) {
    stormStep(sim, lv);
    const t = Math.round(sim.time / TICK) * TICK;
    if ([20, 65, 120, 179].some((s) => Math.abs(t - s) < 1e-6))
      at[Math.round(t)] = { low: depth(30, 50), under: depth(30, 32), high: Math.max(depth(11, 40), depth(10.5, 30), depth(25, 19), depth(40, 18)), start: depth(SURVIVE.start.x, SURVIVE.start.z) };
  }
  assert.ok(at[20].under < 0.9, 'the underpass is not yet a trap at 20 s');
  assert.ok(at[65].low > 0.9, `the low street is impassable by about 60 s (${at[65].low.toFixed(2)})`);
  assert.ok(at[65].under > 0.9, `the underpass is flooded by about 60 s (${at[65].under.toFixed(2)})`);
  assert.ok(at[120].high < 0.3, `the high road stays at most knee-deep (${at[120].high.toFixed(2)})`);
  assert.ok(at[20].start < 0.15, 'you start dry-footed');
}
// ---- hazards: the hit areas
{
  const m = SURVIVE.manholes[0], w = SURVIVE.wire;
  assert.equal(hazardAt(SURVIVE, m.x, m.z), 'manhole');
  assert.equal(hazardAt(SURVIVE, m.x + MANHOLE_R * 0.9, m.z), 'manhole');
  assert.equal(hazardAt(SURVIVE, m.x + MANHOLE_R * 1.1, m.z), null, 'you can step round a manhole');
  assert.equal(hazardAt(SURVIVE, w.x, w.z + w.r - 0.05), 'wire');
  assert.equal(hazardAt(SURVIVE, w.x, w.z + w.r + 0.05), null);
  assert.equal(hazardAt(SURVIVE, SURVIVE.underpass.x, SURVIVE.underpass.z), null, 'the underpass is a depth danger, not a hit area');
  assert.equal(hazardAt(SURVIVE, SURVIVE.start.x, SURVIVE.start.z), null, 'you do not start in a hazard');
}
// ---- stars: safety first, then neighbours, then no slips; nothing without reaching safety
assert.deepEqual(starsFor({ reached: true, saved: 3, slips: 0 }), [true, true, true]);
assert.deepEqual(starsFor({ reached: true, saved: 0, slips: 0 }), [true, false, true], 'a win with no neighbours');
assert.deepEqual(starsFor({ reached: true, saved: 3, slips: 2 }), [true, true, false]);
assert.deepEqual(starsFor({ reached: false, saved: 3, slips: 0 }), [false, false, false], 'a timeout earns nothing');
console.log('survive ok');

// the unlock rule: a saved best of 0 stars (a lost Ward 3) must not open Endless or the secret ward
{
  const { wonWard } = await import('../src/levels.js');
  assert(!wonWard(null) && !wonWard('0') && !wonWard(undefined), 'a loss or no save stays locked');
  assert(wonWard('1') && wonWard('3') && wonWard(2), 'a win unlocks');
}

// the compass: straight ahead is 0, to the right is +90°, whatever way the camera faces
{
  const { bearing } = await import('../src/survive.js');
  const p = { x: 10, z: 10 }, near = (a, b) => Math.abs(a - b) < 1e-9;
  assert(near(bearing(p, { x: 10, z: 5 }, 0), 0), 'camera south of you, target north: ahead');
  assert(near(bearing(p, { x: 15, z: 10 }, 0), Math.PI / 2), 'target east: to the right');
  assert(near(Math.abs(bearing(p, { x: 5, z: 10 }, -Math.PI / 2)), Math.PI), 'camera west of you looking east: a target to the west is behind');
  assert(near(bearing(p, { x: 15, z: 10 }, -Math.PI / 2), 0), 'and one to the east is ahead');
}

// title labels: five piled-up labels end apart and on screen
{
  const { spreadLabels } = await import('../src/diorama.js');
  const s = spreadLabels([[130, 431], [172, 457], [201, 483], [252, 449], [80, 377]].map(([x, y]) => ({ x, y, w: 70, h: 44 })), 4, 386, 100, 840);
  for (const a of s) {
    assert.ok(a.x - a.w / 2 >= 4 && a.x + a.w / 2 <= 386 && a.y - a.h >= 100 && a.y <= 840, 'label on screen');
    for (const b of s) if (a !== b) assert.ok(Math.abs(a.x - b.x) >= (a.w + b.w) / 2 || Math.abs(a.y - b.y) >= Math.min(a.h, b.h), 'labels apart');
  }
}

// auto graphics: three slow windows step down, five fast ones step back up, at most two changes a minute
{
  const { nextLook } = await import('../src/quality.js');
  const w = { slowRun: 0, fastRun: 0, changes: [], lastUp: -1e9, noUp: false }, slow = { n: 60, slow: 50, notFast: 60 }, fast = { n: 120, slow: 0, notFast: 2 };
  let k = 0, now = 0;
  const win = (kind) => (k = nextLook(Object.assign(w, kind), k, (now += 2000)));
  win(slow); win(slow);
  assert.equal(k, 0, 'two slow windows are not enough');
  win(fast); win(slow); win(slow);
  assert.equal(k, 0, 'a fast window in between resets the count');
  win(slow);
  assert.equal(k, 1, 'three slow windows in a row step down');
  for (let i = 0; i < 4; i++) win(fast);
  assert.equal(k, 1, '8 s of fast frames is not enough');
  win(fast);
  assert.equal(k, 0, '10 s of fast frames step back up');
  for (let i = 0; i < 6; i++) win(slow);
  assert.equal(k, 0, 'no third change inside a minute');
  now += 60000;
  for (let i = 0; i < 3; i++) win(slow);
  assert.equal(k, 1, 'steps down again once the minute has passed');
}

// the route arrow goes round the apartment block to the foot of its stairs, never into the wall, and the distance it
// shows only shrinks as you walk that way
{
  const g = { terrace: { x: 52, z: 12, foot: { x: 48.4, z: 16.2 }, landing: { x: 48.4, z: 9.4 } }, solids: [{ x: 52, z: 12, hw: 3, hd: 3 }] };
  const foot = g.terrace.foot;
  const open = aroundTerrace(g, { x: 44, z: 20 }, foot);
  assert.ok(open.x === foot.x && open.z === foot.z && Math.abs(open.m - Math.hypot(4.4, 3.8)) < 1e-9, 'clear view: straight to the foot');
  const behind = aroundTerrace(g, { x: 58, z: 6 }, foot); // north-east of the block: the foot is on the far side
  assert.ok(behind.x > 55 && behind.z > 15, `round the east side, got ${JSON.stringify(behind)}`);
  let p = { x: 58, z: 6 }, last = Infinity;
  for (let k = 0; k < 200; k++) {
    const w = aroundTerrace(g, p, foot);
    assert.ok(w.m <= last + 1e-9, 'the distance never grows while you follow the arrow');
    last = w.m;
    const d = Math.hypot(w.x - p.x, w.z - p.z);
    if (d < 0.3) { if (w.x === foot.x && w.z === foot.z) break; p = { x: w.x, z: w.z }; continue; }
    p = { x: p.x + ((w.x - p.x) / d) * 0.3, z: p.z + ((w.z - p.z) / d) * 0.3 };
  }
  assert.ok(Math.hypot(p.x - foot.x, p.z - foot.z) < 0.5, 'following the arrow reaches the foot of the stairs');
  console.log('ok - route arrow goes round the apartment block');
}
