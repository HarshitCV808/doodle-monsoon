// Self-check for the flood sim. Run: node scripts/sim.test.mjs  (add --tune to print per-level curves)
import assert from 'node:assert/strict';
import { createSim, step, totalWater, addBlock, idx, N, depthAt } from '../src/sim.js';
import { LEVELS } from '../src/levels.js';
import { runBaseline } from '../src/storm.js';
import { lineCells } from '../src/game.js';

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
console.log('sim ok');
