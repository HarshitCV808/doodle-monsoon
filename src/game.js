// One level of play: storm, director, families, hospital, ink, and what each drawing does to the water.
import { createSim, addBlock, addSink, forDisc, depthAt, idx, inside, N } from './sim.js';
import { stormStep, freshLevel, damageTick, runBaseline, meanAssetDepth, targetsOf, unclog, TICK, PLINTH, STRANDED } from './storm.js';
import { createDirector, directorStep } from './director.js';
import { buildLevel, groundAt, syncTerrain, THREE } from './world.js';
import * as O from './objects.js';
import { inkAll } from './look.js';
import { DRAWABLES, DECOY_INK } from './drawables.js';

const reduceMotion = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export const INK = { start: 60, max: 100, regen: 3.5 };
const RESCUE_WAIT = 22; // seconds a trapped family can wait before the flood catches them
const ROOF_WAIT = 25; // seconds on a roof once the water reaches the ward's roofRisk depth
const LINE_MAX = 14; // cells
const PUMP_ON = 0.05; // m of water under a pump before it switches on
const SUBSTATION_DEEP = 0.35; // m: the transformers short out
export const SUB_RING = 5; // m: a drain with an end this close to the substation protects it (shown as a ring in Ward 1)
const ROAD_DEEP = 0.45; // m: deeper than an ambulance can drive through
export { unclog };

export function startLevel(world, level, events) {
  const lv = freshLevel(level);
  const sim = createSim(lv);
  buildLevel(world, lv, sim);
  if (lv.hospitalDrain) addSink(sim, lv.hospital.x, lv.hospital.z, 3.5, lv.hospitalDrain, Infinity); // its own yard drains
  const g = {
    level: lv, sim, world, events,
    baseline: lv.practice || lv.endless ? { damage: 0, series: [], cum: [0] } : runBaseline(level),
    dir: lv.practice ? null : createDirector(lv),
    acc: 0, damage: 0, series: [], ink: INK.start, hospital: 0, over: false, paused: false,
    built: [], pumps: [], boats: [],
    powerCut: false,
    combos: [],
    route: lv.route ? lv.route.slice(1).flatMap((p, k) => lineCells({ x: lv.route[k][0], z: lv.route[k][1] }, { x: p[0], z: p[1] }, 99)) : [],
    covered: new Set(), // route cells a footbridge carries over the water
    flooded: [], // route cells too deep for an ambulance right now
    towers: (lv.towers || []).map((t) => ({ ...t, done: false })),
    groups: lv.houses.map((h, k) => ({ house: h, n: h.people, state: 'home', wait: 0, mesh: world.houses[k].people, roof: world.houses[k].group.userData.roof })),
  };
  g.highGround = highestCell(sim);
  return g;
}

function highestCell(sim) {
  let best = 0;
  for (let i = 0; i < N * N; i++) if (sim.ground[i] > sim.ground[best]) best = i;
  return { x: best % N, z: (best / N) | 0 };
}

const defendedBy = (g) => (x, z) => g.built.some((b) => b.key !== 'decoy' && Math.hypot(b.x - x, b.z - z) < 7);

export function update(g, dt) {
  if (g.over || g.paused) return;
  g.acc += Math.min(dt, 0.25); // a background tab must not fast-forward the storm
  while (g.acc >= TICK && !g.over) {
    g.acc -= TICK;
    tick(g);
  }
  if (g.forecast) {
    const r = g.forecast.it.next();
    if (r.done) {
      g.forecast = null;
      // the ring hides once any drain is enough; a later flood still counts against it
      const d = g.built.findLast((b) => b.key === 'drain' && b.nearSub);
      if (d) d.guards = r.value.dry;
      if (!g.powerCut) g.events.forecast?.(r.value);
    }
  }
}

function tick(g) {
  const { sim, level } = g;
  for (const tw of stormStep(sim, level)) g.events.twist?.(tw);
  const ev = g.dir && directorStep(g.dir, sim, targetsOf(level, g.groups, defendedBy(g)));
  if (ev) g.events.director?.(ev);
  // a cloudburst landing on a wobbly (unsure) wall knocks it down
  if (ev?.land)
    for (const b of g.built) {
      if (b.key !== 'wall' || b.strength >= 1 || b.broken || Math.hypot(b.x - ev.land.x, b.z - ev.land.z) > ev.land.r + 3) continue;
      b.broken = true;
      for (const i of b.cells) sim.block[i] = 0;
      b.mesh.scale.y = 0.25;
      g.events.broke?.(b);
    }

  for (const p of g.pumps) {
    // float switch: a pump waits, without burning fuel, until there is water to lift
    p.on = p.left > 0 && depthAt(sim, p.x, p.z, 2.5) > PUMP_ON;
    if (!p.on) continue;
    p.left -= TICK;
    forDisc(p.x, p.z, 2.5, (i) => { sim.water[i] -= Math.min(sim.water[i], p.rate * TICK); });
  }

  for (const fam of g.groups) {
    // a first ward traps one family at a time at the start, so a new player is never asked for four rescues at once
    // (and after that, no two within `trapGap` seconds)
    const queued = (g.sim.time < (level.oneAtATime || 0) && g.groups.some((o) => o.state === 'stranded')) || g.sim.time - (g.lastTrap ?? -1e9) < (level.trapGap || 0)
      || g.groups.filter((o) => o.state === 'stranded' || o.state === 'rising').length >= (level.maxTrapped ?? Infinity);
    const ev = familyTick(fam, depthAt(sim, fam.house.x, fam.house.z), level, queued);
    if (ev === 'stranded') g.lastTrap = g.sim.time;
    if (ev) g.events.family?.(fam, ev);
  }

  const s = level.substation;
  if (s && !g.powerCut && depthAt(sim, s.x, s.z) > SUBSTATION_DEEP) {
    g.powerCut = true;
    g.events.site?.('powercut', s);
  }
  if (g.route.length && Math.round(sim.time / TICK) % 10 === 0) g.flooded = floodedRoad(g);

  const hd = depthAt(sim, level.hospital.x, level.hospital.z, 3.5), was = g.hospital;
  g.hospital = Math.min(100, g.hospital + Math.max(0, hd - PLINTH) * 55 * TICK);
  if (g.hospital > was) {
    g.hospitalRiseAt = sim.time; // the HUD bar flashes while this is recent
    if (Math.round(sim.time / TICK) % 10 === 0 || !g.inflow) g.inflow = inflowAt(sim, level.hospital); // where the water comes from
    if (was < 3 && g.hospital >= 3) g.events.hospital?.('rising');
  } else if (sim.time - (g.hospitalRiseAt ?? -1e9) > 3) g.inflow = null;
  if (g.hospital >= 100 && !g.hospitalFlooded) {
    // a flooded hospital costs the first star, not the ward: the storm goes on and families still need you
    g.hospitalFlooded = true;
    g.inflow = null;
    g.events.hospital?.('flooded');
  }

  g.damage += damageTick(sim, level);
  g.ink = Math.min(INK.max, g.ink + INK.regen * TICK);
  if (Math.round(sim.time / TICK) % 20 === 0) g.series.push(meanAssetDepth(sim, level));

  if (level.endless && g.hospital >= 100) finish(g, 'hospital'); // the endless storm is "how long the hospital holds"
  else if (sim.time >= level.duration) finish(g, g.hospitalFlooded ? 'hospital' : 'time');
}

const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

// Run the rest of the storm on a copy of the ward (same director, families as they are now) and report whether the
// substation would flood: { dry } or { dry: false, at, burst } (when, and the cloudburst that landed before it).
// Ward 1 is 60 s, so this is at most 1200 sim steps, a few ms.
export function forecastSub(g) {
  const it = forecastRun(g);
  for (;;) { const r = it.next(); if (r.done) return r.value; }
}
export const forecastText = (f) => f.dry ? '<b>Good: this drain keeps the substation dry.</b>'
  : `<b>Not enough yet:</b> this drain is too small for the ${f.burst != null ? `cloudburst at ${clock(f.burst)}` : `rain at ${clock(f.at)}`}. Add a wall uphill of the substation, or a second drain.`;
function* forecastRun(g) {
  const s = g.level.substation, src = g.sim;
  const sim = { ...src, bursts: src.bursts.map((b) => ({ ...b })) };
  for (const k of ['ground', 'block', 'water', 'sink', 'sinkCap', 'rainMul', 'out']) sim[k] = src[k].slice();
  if (src.inflow) sim.inflow = sim.bursts[src.bursts.indexOf(src.inflow)];
  const lv = { ...g.level, bursts: g.level.bursts.map((b) => ({ ...b })), twists: (g.level.twists || []).map((t) => ({ ...t })) };
  const dir = g.dir && { ...g.dir, pending: g.dir.pending && { ...g.dir.pending }, level: lv };
  const targets = targetsOf(lv, g.groups, defendedBy(g));
  let burst = null;
  for (let k = 0; sim.time < lv.duration && k < 4000; k++) {
    for (const b of lv.bursts) if (!b.fired && sim.time >= b.at) burst = b.at;
    if (stormStep(sim, lv).some((tw) => tw.bursts?.length)) burst = sim.time; // stormStep also moves the water one tick
    if (dir && directorStep(dir, sim, targets)?.land) burst = sim.time;
    if (depthAt(sim, s.x, s.z) > SUBSTATION_DEEP) return { dry: false, at: sim.time, burst };
    if (k % 20 === 19) yield; // about 4 ms of work a frame on a laptop
  }
  return { dry: true };
}

function finish(g, why) {
  g.over = true;
  for (const f of g.groups) if (f.state === 'stranded' || f.state === 'rising') f.state = 'waiting';
  const safe = g.groups.filter((f) => SAFE.includes(f.state)).reduce((s, f) => s + f.n, 0);
  const total = g.groups.reduce((s, f) => s + f.n, 0);
  // a flooded hospital ends the level early: charge the rest of the storm as the no-action run had it
  const sec = Math.min(g.baseline.cum.length - 1, Math.floor(g.sim.time));
  const damage = g.damage + g.baseline.damage - g.baseline.cum[sec];
  const r = {
    why, safe, total, damage, baselineDamage: g.baseline.damage, hospital: g.hospital, groups: g.groups,
    saved: Math.max(0, g.baseline.damage - damage),
    series: g.series, baseline: g.baseline.series,
    used: [...new Set(g.built.map((b) => b.key).filter((k) => k !== 'decoy'))],
    level: g.level,
    time: g.sim.time,
    combos: g.combos,
    powerCut: g.powerCut,
    subDrain: g.built.some((b) => b.key === 'drain' && b.nearSub), // a drain by the substation that wasn't enough
    routeOpen: !floodedRoad(g).length,
    delivered: g.towers.filter((t) => t.done).length,
  };
  r.stars = wardStars({ hospitalOpen: !g.hospitalFlooded && g.hospital < 100, safe, total, caught: g.groups.some((f) => !SAFE.includes(f.state)), goalMet: !!g.level.goal?.check(r) });
  g.events.over?.(r);
}

// You vs the Monsoon AI. The first star: the hospital stayed open and at least half the people are safe. Any one
// star counts as doing the ward. The other two (nobody left behind, the ward's own job) each count on their own, as long as at least
// half the people are safe (so doing nothing never earns a star): a flooded hospital costs only the first.
export function wardStars({ hospitalOpen, safe, total, caught, goalMet }) {
  const half = safe * 2 >= total;
  return [hospitalOpen && half, half && !caught, half && goalMet];
}

// the high-water side of the hospital: of the points on a ring around it, the one with the highest water surface
// (water runs downhill, so that is where it comes from)
function inflowAt(sim, h) {
  let best = null;
  for (let k = 0; k < 24; k++) {
    const a = (k / 24) * Math.PI * 2, x = Math.round(h.x + Math.cos(a) * 6), z = Math.round(h.z + Math.sin(a) * 6);
    if (!inside(x, z)) continue;
    const i = idx(x, z);
    if (sim.water[i] < 0.05) continue;
    const top = sim.ground[i] + sim.water[i];
    if (!best || top > best.top) best = { x, z, top };
  }
  return best;
}

// the three goals while the storm is still on, each on its own (the final stars also need the win), for the HUD
export function liveGoals(g) {
  const safe = g.groups.filter((f) => SAFE.includes(f.state)).reduce((s, f) => s + f.n, 0);
  const total = g.groups.reduce((s, f) => s + f.n, 0);
  const facts = { powerCut: g.powerCut, routeOpen: !floodedRoad(g).length, delivered: g.towers.filter((t) => t.done).length };
  return [g.hospital < 100 && safe * 2 >= total, !g.groups.some((f) => f.state === 'caught'), !!g.level.goal?.check(facts)]; // shown live, each on its own
}

// Two tools that work better side by side. Placing the second within reach of the first triggers it.
export const COMBOS = [
  { a: 'wall', b: 'drain', r: 9, name: 'Hold and drain', text: 'the wall holds the water and the drain carries it off, 50% faster',
    apply: (g, w, d) => addSink(g.sim, d.end.x, d.end.z, 1.5, 0.35 * d.strength * 1.5, Infinity) },
  { a: 'tree', b: 'drain', r: 6, name: 'Green channel', text: 'tree roots along the drain soak up twice as much',
    apply: (g, t) => addSink(g.sim, t.x, t.z, 2, 0.03 * t.strength, 0.6 * t.strength) },
  { a: 'pump', b: 'garden', r: 7, name: 'Pump and store', text: 'the rain garden holds what the pump lifts, so it runs 15 s longer',
    apply: (g, p) => (p.pump.left += 15) },
];

// one tick of a family's state as the water at its door (d, m) changes; returns the event to announce, if any.
// home -> stranded -> (rescued, dry again, or caught); roof -> rising (needs a boat) -> roof again or caught
export function familyTick(fam, d, level, queued = false) {
  if (fam.state === 'home' && d > STRANDED && !queued) {
    fam.state = 'stranded';
    fam.wait = fam.house.wait ?? level.rescueWait ?? RESCUE_WAIT;
    return 'stranded';
  }
  if (fam.state === 'stranded') {
    fam.wait -= TICK;
    if (d < STRANDED * 0.6) return (fam.state = 'home'), 'dry';
    if (fam.wait <= 0) return (fam.state = 'caught'), 'caught';
  } else if (fam.state === 'roof' && d > (level.roofRisk ?? Infinity)) {
    // a ladder only buys time: if the water keeps climbing, the family needs a boat
    fam.state = 'rising';
    fam.wait = ROOF_WAIT;
    return 'rising';
  } else if (fam.state === 'rising') {
    fam.wait -= TICK;
    if (d < level.roofRisk * 0.85) fam.state = 'roof';
    else if (fam.wait <= 0) return (fam.state = 'caught'), 'caught';
  }
  return null;
}
export const SAFE = ['home', 'safe', 'roof']; // a family riding out the storm on its roof counts as safe

function floodedRoad(g) {
  return g.route.filter((c, k) => !g.covered.has(k) && depthAt(g.sim, c.x, c.z, 0.5) >= ROAD_DEEP);
}

// one line of the ward's job, for the HUD
export function jobStatus(g) {
  const { level } = g;
  if (level.endless) return `held for ${Math.floor(g.sim.time)} s`;
  // only what the goal's own words don't already say ("Keep the substation dry (substation dry)" said it twice)
  if (level.substation) return g.powerCut ? 'power cut: the substation flooded' : '';
  if (level.route) return g.flooded.length ? 'road flooded: lay a footbridge over the striped part' : '';
  if (level.towers) return `${g.towers.filter((t) => t.done).length} of ${g.towers.length} towers have medicine`;
  return '';
}

// the player clicks the foam blocking the drain
export function clearFoam(g, p) {
  const c = g.sim.clog;
  if (!c || Math.hypot(p.x - c.x, p.z - c.z) > 6) return false;
  unclog(g.sim, g.sim.time);
  g.events.site?.('unclog', { ...c, more: g.level.twists?.some((t) => t.clog && !t.fired) });
  return true;
}

// ---- building things ------------------------------------------------------------------------

export const inkCost = (key) => (key === 'decoy' ? DECOY_INK : DRAWABLES[key].ink);

export function lineCells(a, b, max = LINE_MAX) {
  // 8-connected Bresenham: watertight against the sim's 4-way flow
  let x0 = Math.round(a.x), z0 = Math.round(a.z);
  const x1 = Math.round(b.x), z1 = Math.round(b.z);
  const dx = Math.abs(x1 - x0), dz = -Math.abs(z1 - z0), sx = x0 < x1 ? 1 : -1, sz = z0 < z1 ? 1 : -1;
  let err = dx + dz;
  const out = [];
  for (;;) {
    if (inside(x0, z0)) out.push({ x: x0, z: z0 });
    if ((x0 === x1 && z0 === z1) || out.length >= max) break;
    const e2 = 2 * err;
    if (e2 >= dz) { err += dz; x0 += sx; }
    if (e2 <= dx) { err += dx; z0 += sz; }
  }
  return out;
}

// Build `key` at a (and b for line objects). strength 1, or 0.5 when the AI wasn't sure.
// Returns { mesh, note }: note says what happened in plain words.
export function build(g, key, a, b, strength, strokes) {
  const { sim, world } = g;
  g.ink -= inkCost(key);
  const before = snapshot(g); // for undo
  const y = (x, z) => groundAt(sim, x, z);
  let mesh, note;
  const extra = {}; // per-tool details that combos need later

  if (key === 'wall') {
    // a wall drawn in the hospital's zone is laid as a half ring around that side of the hospital, and starts its yard
    // drains: walled in, the rain that falls inside is pumped out instead of filling the yard
    const hw = hospitalWall(g, a, b);
    const segs = hw ? hw.pts.slice(1).map((p, k) => [hw.pts[k], p]) : [[a, b]];
    const cells = [], seen = new Set(), meshCells = [];
    for (const [p, q] of segs) {
      const ang = Math.atan2(-(q.z - p.z), q.x - p.x);
      for (const c of lineCells(p, q)) if (!seen.has(idx(c.x, c.z))) { seen.add(idx(c.x, c.z)); cells.push(c); meshCells.push({ ...c, y: y(c.x, c.z), angle: ang }); }
    }
    const h = 1.1 * strength;
    extra.cells = cells.map((c) => idx(c.x, c.z));
    addBlock(sim, extra.cells, h);
    mesh = O.wallMesh(meshCells, h);
    if (hw) {
      const hp = g.level.hospital, sump = Math.min(HOSP_SUMP * strength, HOSP_SUMP_MAX - (g.sump || 0));
      if (sump > 0) (g.sump = (g.sump || 0) + sump), (extra.sump = sump), addSink(sim, hp.x, hp.z, 3.5, sump, Infinity);
      extra.hospital = hw.side;
      note = `${cells.length} m of sandbags round the ${hw.side} side of the hospital: it blocks water from that side, and the hospital's yard drains pump out the rain inside`;
    } else note = `${cells.length} m of sandbags, ${h.toFixed(1)} m high`;
  } else if (key === 'drain') {
    const cells = lineCells(a, b);
    const first = cells[0], last = cells[cells.length - 1];
    if (y(first.x, first.z) < y(last.x, last.z)) cells.reverse(); // dig towards the lower end
    const rims = cells.map((c) => y(c.x, c.z)); // the street before digging: the channel's water and kerbs are drawn to it
    const bed = Math.min(...rims) - 0.5;
    cells.forEach((c, k) => {
      const i = idx(c.x, c.z);
      sim.ground[i] = Math.min(sim.ground[i], bed - k * 0.05);
    });
    const end = (extra.end = cells[cells.length - 1]);
    addSink(sim, end.x, end.z, 1.5, 0.35 * strength, Infinity);
    // Ward 1's job: a drain with either end in the circle beside the substation takes water away from it (the game
    // picks the lower end as the outlet by itself, so "which end" must not matter to the player)
    const sub = g.level.substation, near = sub && [cells[0], end].find((c) => Math.hypot(c.x - sub.x, c.z - sub.z) <= SUB_RING);
    if (near && near !== end) addSink(sim, near.x, near.z, 2, 0.35 * strength, Infinity);
    extra.nearSub = !!near;
    syncTerrain(world, sim);
    mesh = O.drainMesh(cells.map((c, k) => ({ ...c, y: sim.ground[idx(c.x, c.z)], rim: rims[k] })));
    note = near && !g.powerCut ? 'carries water into the city drain. Checking it against the coming cloudbursts…' : 'carries water into the city drain';
    // praise only what will hold: the storm is run ahead on a copy, a few steps a frame (see update), and the verdict
    // arrives as events.forecast about a second later; until then the blue ring stays up
    if (near && !g.powerCut) g.forecast = { it: forecastRun(g) };
  } else if (key === 'tree') {
    addSink(sim, a.x, a.z, 2, 0.015 * strength, 0.6 * strength);
    forDisc(a.x, a.z, 3, (i) => { sim.rainMul[i] *= 1 - 0.4 * strength; });
    mesh = O.treeMesh();
    note = 'catches rain under its leaves';
  } else if (key === 'garden') {
    addSink(sim, a.x, a.z, 3, 0.04 * strength, 1.0 * strength);
    mesh = O.gardenMesh(3);
    note = 'soaks up water until it is full';
  } else if (key === 'pump') {
    const p = (extra.pump = { x: a.x, z: a.z, rate: 0.16 * strength, left: 25 });
    g.pumps.push(p);
    mesh = O.pumpMesh();
    mesh.userData.update = (m, t) => { m.userData.spray.visible = p.on && Math.sin(t * 20) > -0.6; };
    note = 'switches on when water reaches it, then pumps for 25 seconds';
  } else if (key === 'ladder') {
    const near = nearestFamily(g, a, 5);
    const fam = near?.house.kind === 'bus' ? null : near;
    mesh = O.ladderMesh(fam ? fam.roof : 2);
    if (fam) rescue(g, fam, 'roof');
    note = near && !fam ? 'a ladder cannot reach a bus in the underpass: only a boat can'
      : !fam ? 'no family is close enough to use it'
      : `${fam.n} people climb to the roof${(g.level.roofRisk ?? Infinity) < Infinity ? '. If the water keeps rising they will need a boat' : ''}`;
  } else if (key === 'bridge') {
    // laid like a wall: it spans exactly from where the drag started to where it ended. Over the ambulance road it
    // carries every road cell under it; elsewhere it walks a family at either end out to dry ground.
    const cs = lineCells(a, b || a), s0 = cs[0], e = cs.at(-1); // the same cells (and 14 m limit) the preview line shows
    const len = Math.max(2, Math.hypot(e.x - s0.x, e.z - s0.z) + 1);
    extra.span = { x: (s0.x + e.x) / 2, z: (s0.z + e.z) / 2 };
    const onRoad = g.route.map((c, k) => ({ k, d: segDist(c, s0, e) })).filter((r) => r.d < 1.6);
    const fam = onRoad.length ? null : nearestFamily(g, s0, 8, ['home', 'stranded', 'roof', 'rising']) || nearestFamily(g, e, 8, ['home', 'stranded', 'roof', 'rising']);
    mesh = O.bridgeMesh(len);
    mesh.rotation.y = Math.atan2(-(e.z - s0.z), e.x - s0.x);
    if (onRoad.length) {
      onRoad.forEach((r) => g.covered.add(r.k));
      g.flooded = floodedRoad(g);
      note = g.flooded.length ? 'ambulances can drive over the water here. More of the road is still flooded' : 'ambulances can drive over the water here';
    } else if (fam && fam.house.kind !== 'bus') {
      rescue(g, fam, 'walk');
      note = `${fam.n} people cross to dry ground`;
    } else note = fam ? 'only a boat can reach the bus' : 'no family or road is close enough to use it';
  } else if (key === 'boat') {
    mesh = O.boatMesh();
    const job = a.job || null; // clicked on a family or a tower: that one first
    const boat = { mesh, x: a.x, z: a.z, job, state: job ? 'go' : 'search', life: 40, strength };
    g.boats.push(boat);
    mesh.userData.update = (m, t, dt) => sail(g, boat, dt);
    note = g.towers.length ? 'picks up trapped families first, then carries medicine to the towers' : 'goes to the nearest trapped family';
  } else {
    mesh = O.doodleMesh(strokes);
    mesh.userData.update = (m, t) => {
      const bob = reduceMotion ? 0 : 1;
      m.userData.card.rotation.y = Math.sin(t * 0.8) * 0.5 * bob;
      m.position.y = surfaceY(g, a.x, a.z) + Math.sin(t * 2) * 0.15 * bob;
    };
    note = 'it floats, but it will not stop water';
  }

  const line = key === 'wall' || key === 'drain';
  const at = extra.span || (b ? { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 } : a); // a footbridge sits on the middle of its span
  if (!line) mesh.position.set(at.x, y(at.x, at.z), at.z);
  else {
    // line meshes are built in world space: re-centre them so wobble and the grow pivot on the object, not the map corner
    const c = new THREE.Box3().setFromObject(mesh).getCenter(new THREE.Vector3());
    c.y = Math.min(...mesh.children.map((ch) => ch.position.y)); // pivot at the base so it grows up from the ground
    for (const ch of mesh.children) ch.position.sub(c);
    mesh.position.copy(c);
  }
  // a thicker, wobblier, hand-drawn line than the city's: the dark ink edge (5.5:1 on grass) is what makes a light
  // crayon fill readable, since no light colour reaches 3:1 against the mid-green grass
  inkAll(mesh, { width: 3, wobble: 0.7 });
  world.layer.add(mesh);
  const self = { key, x: at.x, z: at.z, mesh, strength, at: g.sim.time, ...extra }; // at: for the flood replay
  for (const c of COMBOS) {
    const other = c.a === key ? c.b : c.b === key ? c.a : null;
    const mate = other && g.built.find((o) => o.key === other && !o.broken && Math.hypot(o.x - self.x, o.z - self.z) < c.r);
    if (!mate) continue;
    c.apply(g, ...(key === c.a ? [self, mate] : [mate, self]));
    g.combos.push(c.name);
    note += `. <b>Combo! ${c.name}:</b> ${c.text}`;
  }
  self.undo = changes(g, before);
  g.built.push(self);
  world.objects.push({ update: (dt, t) => mesh.userData.update?.(mesh, t, dt) });
  if (strength < 1) wobble(world, mesh);
  return { mesh, note };
}

// ---- undo the last build ----
// What a build changed: the cells of the flood map it touched (ground, walls, drains and soak-up), the route cells a
// footbridge covers, the families it moved and the combos it made. Undo puts the map back and refunds the ink; it is
// refused once a build has moved people (a ladder, a bridge or a boat that picked someone up): they stay safe.
const MAPS = ['ground', 'block', 'sink', 'sinkCap', 'rainMul'];
export const UNDO_WINDOW = 10; // seconds: undo is for a misplaced build, not for getting a used one's ink back
export function snapshot(g) {
  return { clog: g.sim.clog, maps: MAPS.map((k) => g.sim[k].slice()), fams: g.groups.map((f) => f.state), covered: new Set(g.covered), combos: g.combos.length, lefts: g.pumps.map((p) => p.left) };
}
export function changes(g, b) {
  const cells = [];
  for (let i = 0; i < N * N; i++) {
    if (!MAPS.some((k, m) => g.sim[k][i] !== b.maps[m][i])) continue;
    const after = MAPS.map((k) => g.sim[k][i]), was = MAPS.map((k, m) => b.maps[m][i]);
    cells.push({ i, was, capAdded: after[3] - was[3] });
  }
  const bonus = g.pumps.map((p, k) => [p, p.left - (b.lefts[k] ?? p.left)]).filter(([, d]) => d > 0); // pump-and-store adds 15 s to a pump
  return { cells, clog: b.clog, covered: b.covered, combos: b.combos, bonus, moved: g.groups.some((f, k) => f.state !== b.fams[k]) };
}
export function undoLast(g) {
  const o = g.built.at(-1);
  if (!o || g.over) return { ok: false, why: 'Nothing to undo yet.' };
  const u = o.undo;
  if (g.sim.time - o.at > UNDO_WINDOW) return { ok: false, why: `Too late to take it back: undo works for ${UNDO_WINDOW} seconds after you build.` };
  if (o.nearSub) g.forecast = null; // its verdict no longer applies
  if (o.broken) return { ok: false, why: 'The storm already knocked it down.' };
  if (g.sim.clog !== u.clog) return { ok: false, why: 'Foam has blocked the drains since, so it stays.' };
  if (u.moved || (o.key === 'boat' && g.boats.find((b) => b.mesh === o.mesh)?.used))
    return { ok: false, why: 'People already moved because of it, so it stays.' };
  const { sim } = g;
  for (const c of u.cells) {
    const [ground, block, sink, cap, rain] = c.was;
    sim.ground[c.i] = ground;
    sim.block[c.i] = block;
    sim.sink[c.i] = sink;
    // capacity used up since the build stays used: take back only what the build added (all of it if unlimited)
    sim.sinkCap[c.i] = Number.isFinite(c.capAdded) ? Math.max(0, sim.sinkCap[c.i] - c.capAdded) : cap;
    sim.rainMul[c.i] = rain;
  }
  g.covered = u.covered;
  if (g.route.length) g.flooded = floodedRoad(g);
  g.combos.length = u.combos;
  for (const [p, d] of u.bonus) p.left -= d;
  if (o.pump) g.pumps.splice(g.pumps.indexOf(o.pump), 1);
  if (o.sump) g.sump -= o.sump;
  if (o.key === 'boat') g.boats.splice(g.boats.findIndex((b) => b.mesh === o.mesh), 1);
  g.built.pop();
  o.mesh.userData.update = null; // a removed boat must not sail on
  g.world.layer.remove(o.mesh);
  if (o.key === 'drain' && u.cells.length) syncTerrain(g.world, sim);
  g.ink = Math.min(INK.max, g.ink + inkCost(o.key));
  return { ok: true, key: o.key };
}

function surfaceY(g, x, z) {
  const i = idx(Math.round(Math.max(0, Math.min(N - 1, x))), Math.round(Math.max(0, Math.min(N - 1, z))));
  return g.sim.ground[i] + g.sim.water[i];
}

// distance from point c to the segment a-b
function segDist(c, a, b) {
  const dx = b.x - a.x, dz = b.z - a.z, l2 = dx * dx + dz * dz;
  const t = l2 ? Math.max(0, Math.min(1, ((c.x - a.x) * dx + (c.z - a.z) * dz) / l2)) : 0;
  return Math.hypot(c.x - a.x - t * dx, c.z - a.z - t * dz);
}

// ---- the hospital's zone: a wall drawn 3-10 m from the hospital guards that whole side ----
export const HOSP_ZONE = [3, 10]; // m from the hospital's centre
export const HOSP_R = 6; // m: the half ring's radius, just outside the building
const HOSP_SUMP = 0.03, HOSP_SUMP_MAX = 0.06; // m/s of yard drains per hospital wall, and at most
const SIDES = ['east', 'south-east', 'south', 'south-west', 'west', 'north-west', 'north', 'north-east'];
export const sideName = (ang) => SIDES[((Math.round(ang / (Math.PI / 4)) % 8) + 8) % 8]; // +x is east, +z is south on the map
export function hospitalWall(g, a, b) {
  const hp = g.level?.hospital;
  if (!hp) return null;
  const m = b ? { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 } : a, d = Math.hypot(m.x - hp.x, m.z - hp.z);
  if (d < HOSP_ZONE[0] || d > HOSP_ZONE[1]) return null;
  const mid = Math.atan2(m.z - hp.z, m.x - hp.x), n = 6;
  const pts = Array.from({ length: n + 1 }, (_, k) => {
    const t = mid - Math.PI / 2 + (Math.PI * k) / n;
    return { x: Math.min(N - 2, Math.max(1, Math.round(hp.x + Math.cos(t) * HOSP_R))), z: Math.min(N - 2, Math.max(1, Math.round(hp.z + Math.sin(t) * HOSP_R))) };
  });
  return { pts, side: sideName(mid), angle: mid };
}

// what a building stands on, so a line can't cut through one
function buildingAt(g, c) {
  const hp = g.level.hospital;
  if (hp && Math.abs(c.x - hp.x) <= hp.w / 2 && Math.abs(c.z - hp.z) <= hp.d / 2) return 'the hospital';
  if (g.towers.some((t) => Math.hypot(c.x - t.x, c.z - t.z) < 2)) return 'an apartment tower';
  if (g.groups.some((f) => f.house.kind !== 'bus' && Math.hypot(c.x - f.house.x, c.z - f.house.z) < 1.3)) return 'a house';
  return null;
}

// Where a tool would go and whether it will work there, before any ink is spent: the placing ghost shows it green or
// red with the reason, and a click on a red spot builds nothing. a: the point under the pointer (or a line's start),
// b: a line's end (null while choosing the start). Returns { ok, why, a, b, ...extras for the preview }.
export function check(g, key, a, b = null) {
  const sim = g.sim, hp = g.level.hospital;
  const line = key === 'wall' || key === 'drain' || key === 'bridge';
  if (key === 'decoy') return { ok: true, why: 'it floats, but it will not stop water', a };
  if (line) {
    if (key === 'wall') {
      const hw = hospitalWall(g, a, b);
      if (hw) return { ok: true, why: `guards the ${hw.side} side of the hospital`, a, b, arc: hw.pts };
    }
    if (key === 'bridge' && g.route.length) {
      // snap each end onto the ambulance road when it is near, so the span lies along it
      const snap = (p) => { let best = null, bd = 3; for (const c of g.route) { const d = Math.hypot(c.x - p.x, c.z - p.z); if (d < bd) (bd = d), (best = c); } return best ? { ...best } : p; };
      a = snap(a);
      if (b) b = snap(b);
    }
    const cells = b ? lineCells(a, b) : [a];
    const hit = cells.map((c) => buildingAt(g, c)).find(Boolean);
    if (hit) return { ok: false, why: `${key === 'drain' ? 'A drain' : key === 'wall' ? 'A wall' : 'A footbridge'} would cross ${hit}`, a, b };
    if (key === 'drain' && b) {
      const lowEnd = groundAt(sim, a.x, a.z) < groundAt(sim, b.x, b.z) ? a : b;
      const sub = g.level.substation, near = sub && [a, b].some((c) => Math.hypot(c.x - sub.x, c.z - sub.z) <= SUB_RING);
      return { ok: true, why: near ? 'takes water away from the substation' : 'water runs to the lower end', a, b, flow: { from: lowEnd === a ? b : a, to: lowEnd } };
    }
    if (key === 'bridge') {
      const cs = cells, s0 = cs[0], e = cs.at(-1);
      const onRoad = g.route.some((c) => segDist(c, s0, e) < 1.6);
      const fam = nearestFamily(g, s0, 8, ['home', 'stranded', 'roof', 'rising']) || nearestFamily(g, e, 8, ['home', 'stranded', 'roof', 'rising']);
      if (onRoad) return { ok: true, why: 'carries the ambulance road over the water', a, b };
      if (fam && fam.house.kind !== 'bus') return { ok: true, why: `${fam.house.family} can walk out over it`, a, b, fam };
      return { ok: false, why: fam ? 'Only a boat can reach the bus' : g.route.length ? 'Not on the ambulance road or next to a family' : 'No family close enough to use it', a, b };
    }
    if (key === 'wall' && hp && g.inflow && b) {
      const m = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
      if (Math.hypot(m.x - hp.x, m.z - hp.z) > HOSP_ZONE[1]) return { ok: true, why: 'too far from the hospital to protect it: draw it next to the flashing sign', a, b, far: true };
    }
    return { ok: true, why: key === 'wall' ? 'water can\'t cross it' : 'water runs to the lower end', a, b };
  }
  const hit = buildingAt(g, a);
  if (key === 'ladder') {
    const near = nearestFamily(g, a, 5);
    if (near?.house.kind === 'bus') return { ok: false, why: 'A ladder can\'t reach the bus: send a boat', a };
    if (!near) return { ok: false, why: 'No family close enough: point at a family\'s house or tag', a };
    return { ok: true, why: `${near.house.family} climb to the roof`, a: { x: near.house.x, z: near.house.z }, fam: near };
  }
  if (key === 'boat') {
    const fam = nearestFamily(g, a, 4, ['stranded', 'rising', 'roof']), tower = g.towers.find((t) => !t.done && Math.hypot(t.x - a.x, t.z - a.z) < 5);
    const job = fam || tower || boatJob(g, a);
    return { ok: true, why: job ? `goes to ${job.house ? job.house.family : job.name}` : 'waits for someone to need it', a, job };
  }
  if (hit) return { ok: false, why: `Not on ${hit}`, a };
  if (key === 'pump' || key === 'garden') {
    // the nearest low spot with water, within a few metres
    let best = null, bw = 0.05;
    for (let dz = -5; dz <= 5; dz++) for (let dx = -5; dx <= 5; dx++) {
      const x = Math.round(a.x) + dx, z = Math.round(a.z) + dz;
      if (!inside(x, z) || dx * dx + dz * dz > 25 || buildingAt(g, { x, z })) continue;
      const w = sim.water[idx(x, z)] - Math.hypot(dx, dz) * 0.01; // the deepest water, nearer wins a tie
      if (w > bw) (bw = w), (best = { x, z });
    }
    if (best) return { ok: true, why: key === 'pump' ? 'pumps this water out' : 'soaks up this water', a: best };
    if (key === 'garden') return { ok: true, why: 'soaks up the rain that falls here', a };
    // no water yet: fine in a dip where water will gather, not on a rise
    let sum = 0, n = 0;
    forDisc(a.x, a.z, 4, (i) => { sum += sim.ground[i]; n++; });
    return sim.ground[idx(Math.round(a.x), Math.round(a.z))] < sum / n + 0.02
      ? { ok: true, why: 'a low spot: it switches on when water reaches it', a }
      : { ok: false, why: 'Too high: water won\'t reach it. Put it in a low spot', a };
  }
  if (key === 'tree' && depthAt(sim, a.x, a.z) > 0.5) return { ok: false, why: 'Too deep for a tree to grow', a };
  return { ok: true, why: key === 'tree' ? 'catches the rain under its leaves' : DRAWABLES[key]?.does || '', a };
}

function nearestFamily(g, p, reach, states = ['home', 'stranded']) {
  let best = null, bd = reach;
  for (const f of g.groups) {
    if (!states.includes(f.state)) continue;
    const d = Math.hypot(f.house.x - p.x, f.house.z - p.z);
    if (d < bd) { bd = d; best = f; }
  }
  return best;
}

function rescue(g, fam, how) {
  const m = fam.mesh;
  if (how === 'roof') {
    fam.state = 'roof';
    m.position.y += fam.roof;
    return g.events.family?.(fam, 'roof');
  }
  if (fam.state === 'roof' || fam.state === 'rising') m.position.y -= fam.roof;
  fam.state = 'safe';
  g.events.family?.(fam, 'safe');
  if (how === 'boat') m.visible = false;
  if (how === 'walk') {
    const from = m.position.clone();
    const to = new THREE.Vector3(g.highGround.x, groundAt(g.sim, g.highGround.x, g.highGround.z), g.highGround.z);
    let t = 0;
    g.world.objects.push({ update: (dt) => { if (t < 1) { t = Math.min(1, t + dt / 4); m.position.lerpVectors(from, to, t); } } });
  }
}

// what a boat does next: people in danger, then families waiting on roofs, then medicine for the towers
const needsBoat = (f) => f.state === 'stranded' || f.state === 'rising' || f.state === 'roof';
function boatJob(g, at) {
  const tower = g.towers.filter((t) => !t.done).sort((p, q) => Math.hypot(p.x - at.x, p.z - at.z) - Math.hypot(q.x - at.x, q.z - at.z))[0];
  return nearestFamily(g, at, 80, ['stranded', 'rising']) || nearestFamily(g, at, 80, ['roof']) || tower || null;
}

function sail(g, boat, dt) {
  const m = boat.mesh;
  if (boat.state === 'done' || g.paused || g.over) return; // boats wait out the pause menu and the countdown
  boat.life -= dt;
  if (boat.state === 'go' && !(boat.job.house ? needsBoat(boat.job) : !boat.job.done)) boat.state = 'search'; // someone else got there
  if (boat.state === 'search') {
    boat.job = boatJob(g, boat);
    if (boat.job) boat.state = 'go';
    else if (boat.life <= 0) return void ((boat.state = 'done'), (m.visible = false));
  }
  const goal = boat.state === 'go' ? boat.job.house || boat.job : boat.state === 'back' ? g.highGround : null;
  if (goal) {
    const dx = goal.x - boat.x, dz = goal.z - boat.z, d = Math.hypot(dx, dz);
    const s = Math.min(d, 9 * boat.strength * dt);
    boat.x += (dx / (d || 1)) * s;
    boat.z += (dz / (d || 1)) * s;
    if (d > 0.1) m.rotation.y = Math.atan2(-dz, dx);
    if (boat.state === 'back' && d < 1.5) {
      boat.state = boat.life > 0 ? 'search' : 'done';
      m.visible = boat.state !== 'done';
    } else if (boat.state === 'go' && boat.job.house && d < 1.5) {
      rescue(g, boat.job, 'boat');
      boat.used = true;
      boat.state = 'back';
    } else if (boat.state === 'go' && !boat.job.house && d < 3) {
      boat.job.done = true;
      boat.used = true;
      g.events.site?.('delivered', boat.job);
      boat.state = 'search';
    }
  }
  m.position.set(boat.x, surfaceY(g, boat.x, boat.z) + 0.05, boat.z);
}

function wobble(world, mesh) {
  const base = mesh.rotation.z;
  if (reduceMotion) return void (mesh.rotation.z = base + 0.08); // a still tilt keeps the "unsure" signal
  world.objects.push({ update: (dt, t) => { mesh.rotation.z = base + Math.sin(t * 5) * 0.08; } });
}
