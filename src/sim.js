// Grid flood sim: terrain + water depth per cell, water flows to lower neighbours ("virtual pipes" lite).
// Pure JS (no three.js) so it runs in node for the self-test and for the no-action baseline run.

export const N = 64; // cells per side; 1 cell = 1 world unit (about 8 m of real ward)

export function createSim(level) {
  const n = N * N;
  const sim = {
    ground: new Float32Array(n), // terrain height (m)
    block: new Float32Array(n), // walls / sandbags on top of the ground
    water: new Float32Array(n), // depth (m)
    sink: new Float32Array(n), // absorption rate (m/s)
    sinkCap: new Float32Array(n), // remaining absorb capacity (m); Infinity = unlimited (pumps, outlets)
    rainMul: new Float32Array(n).fill(1),
    out: new Float32Array(n * 4),
    bursts: [], // {x, z, r, rate, t}
    rain: 0, // base rain rate (m/s)
    time: 0,
    absorbed: 0,
  };
  for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) sim.ground[z * N + x] = level.height(x, z);
  for (const o of level.outlets || []) addSink(sim, o.x, o.z, o.r, o.rate, Infinity);
  return sim;
}

export const idx = (x, z) => z * N + x;
export const inside = (x, z) => x >= 0 && z >= 0 && x < N && z < N;
export const surface = (sim, i) => sim.ground[i] + sim.block[i] + sim.water[i];

export function addSink(sim, cx, cz, r, rate, cap) {
  forDisc(cx, cz, r, (i) => {
    sim.sink[i] = Math.max(sim.sink[i], rate);
    sim.sinkCap[i] = cap === Infinity ? Infinity : sim.sinkCap[i] + cap;
  });
}

export function addBlock(sim, cells, h) {
  for (const i of cells) {
    sim.block[i] = Math.max(sim.block[i], h);
    // water displaced by the wall moves to the lowest neighbour instead of vanishing
    const w = sim.water[i];
    if (w > 0) {
      sim.water[i] = 0;
      sim.water[lowestNeighbour(sim, i)] += w;
    }
  }
}

export function lowestNeighbour(sim, i) {
  const x = i % N, z = (i / N) | 0;
  let best = i, bh = Infinity;
  for (const [dx, dz] of DIRS) {
    if (!inside(x + dx, z + dz)) continue;
    const j = idx(x + dx, z + dz), h = surface(sim, j);
    if (sim.block[j] === 0 && h < bh) { bh = h; best = j; }
  }
  return best;
}

export function forDisc(cx, cz, r, fn) {
  const r2 = r * r;
  for (let z = Math.max(0, Math.floor(cz - r)); z <= Math.min(N - 1, Math.ceil(cz + r)); z++)
    for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(N - 1, Math.ceil(cx + r)); x++)
      if ((x - cx) ** 2 + (z - cz) ** 2 <= r2) fn(idx(x, z), x, z);
}

const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const FLOW = 0.22; // fraction of a height difference moved per tick; 4 * 0.22 < 1 keeps it stable

// One fixed tick of dt seconds.
export function step(sim, dt) {
  const { ground, block, water, sink, sinkCap, rainMul, out } = sim;
  sim.time += dt;
  // rain + cloudbursts
  for (let i = 0; i < N * N; i++) water[i] += sim.rain * rainMul[i] * dt;
  for (const b of sim.bursts) {
    b.t -= dt;
    forDisc(b.x, b.z, b.r, (i, x, z) => {
      const f = 1 - ((x - b.x) ** 2 + (z - b.z) ** 2) / (b.r * b.r);
      water[i] += b.rate * f * rainMul[i] * dt;
    });
  }
  sim.bursts = sim.bursts.filter((b) => b.t > 0);
  // outflow to each lower neighbour, scaled so a cell never gives more than it has
  for (let z = 0; z < N; z++)
    for (let x = 0; x < N; x++) {
      const i = z * N + x, w = water[i];
      let total = 0;
      for (let d = 0; d < 4; d++) {
        out[i * 4 + d] = 0;
        const nx = x + DIRS[d][0], nz = z + DIRS[d][1];
        if (w <= 0 || nx < 0 || nz < 0 || nx >= N || nz >= N) continue;
        const j = nz * N + nx;
        const dh = ground[i] + block[i] + w - (ground[j] + block[j] + water[j]);
        if (dh > 0) total += out[i * 4 + d] = Math.min(dh, w) * FLOW;
      }
      if (total > w) for (let d = 0; d < 4; d++) out[i * 4 + d] *= w / total;
    }
  for (let z = 0; z < N; z++)
    for (let x = 0; x < N; x++) {
      const i = z * N + x;
      for (let d = 0; d < 4; d++) {
        const f = out[i * 4 + d];
        if (!f) continue;
        water[i] -= f;
        water[(z + DIRS[d][1]) * N + x + DIRS[d][0]] += f;
      }
    }
  // absorption (drains, trees, rain gardens, pumps, outlets)
  for (let i = 0; i < N * N; i++) {
    if (!sink[i] || water[i] <= 0) continue;
    const a = Math.min(water[i], sink[i] * dt, sinkCap[i]);
    water[i] -= a;
    sinkCap[i] -= a;
    sim.absorbed += a;
  }
}

export function depthAt(sim, cx, cz, r = 1.5) {
  let s = 0, k = 0;
  forDisc(cx, cz, r, (i) => { s += sim.water[i]; k++; });
  return k ? s / k : 0;
}

export function totalWater(sim) {
  let s = 0;
  for (let i = 0; i < N * N; i++) s += sim.water[i];
  return s;
}
