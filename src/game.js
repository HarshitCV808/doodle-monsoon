// One level of play: storm, director, families, hospital, ink, and what each drawing does to the water.
import { createSim, addBlock, addSink, forDisc, depthAt, idx, inside, N } from './sim.js';
import { stormStep, freshLevel, damageTick, runBaseline, meanAssetDepth, targetsOf, TICK, PLINTH, STRANDED } from './storm.js';
import { createDirector, directorStep } from './director.js';
import { buildLevel, groundAt, syncTerrain, THREE } from './world.js';
import * as O from './objects.js';
import { DRAWABLES, DECOY_INK } from './drawables.js';

const reduceMotion = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export const INK = { start: 60, max: 100, regen: 3.5 };
const RESCUE_WAIT = 22; // seconds a trapped family can wait before the flood catches them
const LINE_MAX = 14; // cells

export function startLevel(world, level, events) {
  const lv = freshLevel(level);
  const sim = createSim(lv);
  buildLevel(world, lv, sim);
  const g = {
    level: lv, sim, world, events,
    baseline: lv.practice ? { damage: 0, series: [] } : runBaseline(level),
    dir: lv.practice ? null : createDirector(lv),
    acc: 0, damage: 0, series: [], ink: INK.start, hospital: 0, over: false, paused: false,
    built: [], pumps: [], boats: [],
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
}

function tick(g) {
  const { sim, level } = g;
  stormStep(sim, level);
  const ev = g.dir && directorStep(g.dir, sim, targetsOf(level, g.groups, defendedBy(g)));
  if (ev) g.events.director?.(ev);

  for (const p of g.pumps) {
    if (p.left <= 0) continue;
    p.left -= TICK;
    forDisc(p.x, p.z, 2.5, (i) => { sim.water[i] -= Math.min(sim.water[i], p.rate * TICK); });
  }

  for (const fam of g.groups) {
    if (fam.state !== 'home' && fam.state !== 'stranded') continue;
    const d = depthAt(sim, fam.house.x, fam.house.z);
    if (fam.state === 'home' && d > STRANDED) {
      fam.state = 'stranded';
      fam.wait = fam.house.wait ?? RESCUE_WAIT;
      g.events.family?.(fam, 'stranded');
    } else if (fam.state === 'stranded') {
      fam.wait -= TICK;
      if (d < STRANDED * 0.6) { fam.state = 'home'; g.events.family?.(fam, 'dry'); }
      else if (fam.wait <= 0) { fam.state = 'caught'; g.events.family?.(fam, 'caught'); }
    }
  }

  const hd = depthAt(sim, level.hospital.x, level.hospital.z, 3.5);
  g.hospital = Math.min(100, g.hospital + Math.max(0, hd - PLINTH) * 55 * TICK);

  g.damage += damageTick(sim, level);
  g.ink = Math.min(INK.max, g.ink + INK.regen * TICK);
  if (Math.round(sim.time / TICK) % 20 === 0) g.series.push(meanAssetDepth(sim, level));

  if (g.hospital >= 100) finish(g, 'hospital');
  else if (sim.time >= level.duration) finish(g, 'time');
}

function finish(g, why) {
  g.over = true;
  for (const f of g.groups) if (f.state === 'stranded') f.state = 'waiting';
  const safe = g.groups.filter((f) => f.state === 'home' || f.state === 'safe').reduce((s, f) => s + f.n, 0);
  const total = g.groups.reduce((s, f) => s + f.n, 0);
  // a flooded hospital ends the level early: charge the rest of the storm as the no-action run had it
  const sec = Math.min(g.baseline.cum?.length - 1, Math.floor(g.sim.time));
  const damage = g.damage + (sec >= 0 ? g.baseline.damage - g.baseline.cum[sec] : 0);
  const r = {
    why, safe, total, damage, baselineDamage: g.baseline.damage, hospital: g.hospital, groups: g.groups,
    saved: Math.max(0, g.baseline.damage - damage),
    series: g.series, baseline: g.baseline.series,
    used: [...new Set(g.built.map((b) => b.key).filter((k) => k !== 'decoy'))],
    level: g.level,
  };
  // You vs the Monsoon AI: one star each for the hospital, for losing nobody, and for the ward's own goal
  r.stars = [why === 'time', !g.groups.some((f) => f.state === 'caught'), !!g.level.goal?.check(r)];
  g.events.over?.(r);
}

// ---- building things ------------------------------------------------------------------------

export const inkCost = (key) => (key === 'decoy' ? DECOY_INK : DRAWABLES[key].ink);

export function lineCells(a, b) {
  // 8-connected Bresenham: watertight against the sim's 4-way flow
  let x0 = Math.round(a.x), z0 = Math.round(a.z);
  const x1 = Math.round(b.x), z1 = Math.round(b.z);
  const dx = Math.abs(x1 - x0), dz = -Math.abs(z1 - z0), sx = x0 < x1 ? 1 : -1, sz = z0 < z1 ? 1 : -1;
  let err = dx + dz;
  const out = [];
  for (;;) {
    if (inside(x0, z0)) out.push({ x: x0, z: z0 });
    if ((x0 === x1 && z0 === z1) || out.length >= LINE_MAX) break;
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
  const y = (x, z) => groundAt(sim, x, z);
  let mesh, note;

  if (key === 'wall') {
    const cells = lineCells(a, b);
    const h = 1.1 * strength;
    addBlock(sim, cells.map((c) => idx(c.x, c.z)), h);
    const ang = Math.atan2(-(b.z - a.z), b.x - a.x);
    mesh = O.wallMesh(cells.map((c) => ({ ...c, y: y(c.x, c.z), angle: ang })), h);
    note = `${cells.length} m of sandbags, ${h.toFixed(1)} m high`;
  } else if (key === 'drain') {
    const cells = lineCells(a, b);
    const first = cells[0], last = cells[cells.length - 1];
    if (y(first.x, first.z) < y(last.x, last.z)) cells.reverse(); // dig towards the lower end
    const bed = Math.min(...cells.map((c) => y(c.x, c.z))) - 0.5;
    cells.forEach((c, k) => {
      const i = idx(c.x, c.z);
      sim.ground[i] = Math.min(sim.ground[i], bed - k * 0.05);
    });
    const end = cells[cells.length - 1];
    addSink(sim, end.x, end.z, 1.5, 0.35 * strength, Infinity);
    syncTerrain(world, sim);
    mesh = O.drainMesh(cells.map((c) => ({ ...c, y: sim.ground[idx(c.x, c.z)] })));
    note = 'carries water into the city drain';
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
    const p = { x: a.x, z: a.z, rate: 0.16 * strength, left: 25 };
    g.pumps.push(p);
    mesh = O.pumpMesh();
    mesh.userData.update = (m, t) => { m.userData.spray.visible = p.left > 0 && Math.sin(t * 20) > -0.6; };
    note = 'pumps for 25 seconds';
  } else if (key === 'ladder' || key === 'bridge') {
    const fam = nearestFamily(g, a, key === 'ladder' ? 5 : 10);
    if (key === 'ladder') {
      mesh = O.ladderMesh(fam ? fam.roof : 2);
      if (fam) rescue(g, fam, 'roof');
    } else {
      mesh = O.bridgeMesh(6);
      if (fam) {
        mesh.rotation.y = Math.atan2(-(g.highGround.z - fam.house.z), g.highGround.x - fam.house.x);
        rescue(g, fam, 'walk');
      }
    }
    note = !fam ? 'no family is close enough to use it' : key === 'ladder' ? `${fam.n} people climb to the roof` : `${fam.n} people cross to dry ground`;
  } else if (key === 'boat') {
    mesh = O.boatMesh();
    const boat = { mesh, x: a.x, z: a.z, fam: null, state: 'search', life: 30, strength };
    g.boats.push(boat);
    mesh.userData.update = (m, t, dt) => sail(g, boat, dt);
    note = 'goes to the nearest trapped family';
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
  if (!line) mesh.position.set(a.x, y(a.x, a.z), a.z);
  else {
    // line meshes are built in world space: re-centre them so wobble and the grow pivot on the object, not the map corner
    const c = new THREE.Box3().setFromObject(mesh).getCenter(new THREE.Vector3());
    c.y = Math.min(...mesh.children.map((ch) => ch.position.y)); // pivot at the base so it grows up from the ground
    for (const ch of mesh.children) ch.position.sub(c);
    mesh.position.copy(c);
  }
  world.layer.add(mesh);
  g.built.push({ key, x: line ? (a.x + b.x) / 2 : a.x, z: line ? (a.z + b.z) / 2 : a.z, mesh, strength });
  world.objects.push({ update: (dt, t) => mesh.userData.update?.(mesh, t, dt) });
  if (strength < 1) wobble(world, mesh);
  return { mesh, note };
}

function surfaceY(g, x, z) {
  const i = idx(Math.round(Math.max(0, Math.min(N - 1, x))), Math.round(Math.max(0, Math.min(N - 1, z))));
  return g.sim.ground[i] + g.sim.water[i];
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
  fam.state = 'safe';
  g.events.family?.(fam, 'safe');
  const m = fam.mesh;
  if (how === 'roof') m.position.y += fam.roof;
  if (how === 'boat') m.visible = false;
  if (how === 'walk') {
    const from = m.position.clone();
    const to = new THREE.Vector3(g.highGround.x, groundAt(g.sim, g.highGround.x, g.highGround.z), g.highGround.z);
    let t = 0;
    g.world.objects.push({ update: (dt) => { if (t < 1) { t = Math.min(1, t + dt / 4); m.position.lerpVectors(from, to, t); } } });
  }
}

function sail(g, boat, dt) {
  const m = boat.mesh;
  if (boat.state === 'done') return;
  boat.life -= dt;
  if (boat.state === 'search') {
    const fam = nearestFamily(g, boat, 60, ['stranded']);
    if (fam) { boat.fam = fam; boat.state = 'go'; }
    else if (boat.life <= 0) { boat.state = 'done'; m.visible = false; return; }
  }
  if (boat.state === 'go' && boat.fam.state !== 'stranded') boat.state = 'search'; // someone else got them
  const goal = boat.state === 'go' ? boat.fam.house : boat.state === 'back' ? g.highGround : null;
  if (goal) {
    const dx = goal.x - boat.x, dz = goal.z - boat.z, d = Math.hypot(dx, dz);
    const s = Math.min(d, 9 * boat.strength * dt);
    boat.x += (dx / (d || 1)) * s;
    boat.z += (dz / (d || 1)) * s;
    if (d > 0.1) m.rotation.y = Math.atan2(-dz, dx);
    if (d < 1.5 && boat.state === 'go') { rescue(g, boat.fam, 'boat'); boat.state = 'back'; }
    else if (d < 1.5) { boat.state = 'done'; m.visible = false; }
  }
  m.position.set(boat.x, surfaceY(g, boat.x, boat.z) + 0.05, boat.z);
}

function wobble(world, mesh) {
  const base = mesh.rotation.z;
  if (reduceMotion) return void (mesh.rotation.z = base + 0.08); // a still tilt keeps the "unsure" signal
  world.objects.push({ update: (dt, t) => { mesh.rotation.z = base + Math.sin(t * 5) * 0.08; } });
}
