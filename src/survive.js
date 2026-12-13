// The secret ward, "Survive the Flood": nobody draws here. You are one person on foot in a flooding street and must
// walk to safety, helping neighbours on the way. The flood is the same grid sim as every ward (sim.js).
// Scale: a grid cell is one world unit (about 8 m of real ward), but the player is drawn at the size of the family
// figures (about 1.7 units tall), so speeds are "game metres" per second; water depth is in real metres.
import { createSim, N } from './sim.js';
import { buildLevel, THREE } from './world.js';
import { freshLevel, stormStep, TICK } from './storm.js';
import { toon, inkAll } from './look.js';

export const SPEED = { walk: 1.1, run: 1.85 }; // game m/s on dry ground (3 and 5 m/s, scaled so a safe zone is 60-90 s away)
const RADIUS = 0.35; // the player's footprint, for walls
const JUMP = 3.2; // m/s up: enough to hop onto a 0.6 m ledge
const GRAVITY = 9;

// ---- terrain ------------------------------------------------------------------------------------

// ground height between cell centres (bilinear), so walking is smooth rather than stepping cell to cell
export function heightAt(sim, x, z) {
  const cx = Math.max(0, Math.min(N - 1.001, x)), cz = Math.max(0, Math.min(N - 1.001, z));
  const x0 = Math.floor(cx), z0 = Math.floor(cz), fx = cx - x0, fz = cz - z0, i = z0 * N + x0, g = sim.ground;
  return (g[i] * (1 - fx) + g[i + 1] * fx) * (1 - fz) + (g[i + N] * (1 - fx) + g[i + N + 1] * fx) * fz;
}

// push a circle out of every box footprint it overlaps (boxes the player stands on top of don't block)
export function collide(p, solids, r = RADIUS) {
  for (const s of solids) {
    if (p.y >= s.top - 0.05) continue;
    const nx = Math.max(s.x - s.hw, Math.min(s.x + s.hw, p.x)), nz = Math.max(s.z - s.hd, Math.min(s.z + s.hd, p.z));
    const dx = p.x - nx, dz = p.z - nz, d2 = dx * dx + dz * dz;
    if (d2 >= r * r) continue;
    if (d2 > 1e-9) {
      const d = Math.sqrt(d2), k = (r - d) / d;
      p.x += dx * k;
      p.z += dz * k;
    } else {
      // centre inside the box: leave by the nearest side
      const ex = s.hw - Math.abs(p.x - s.x), ez = s.hd - Math.abs(p.z - s.z);
      if (ex < ez) p.x = s.x + Math.sign(p.x - s.x || 1) * (s.hw + r);
      else p.z = s.z + Math.sign(p.z - s.z || 1) * (s.hd + r);
    }
  }
}

// ---- the level ------------------------------------------------------------------------------------

export function startSurvive(world, level, events) {
  const lv = freshLevel(level);
  const sim = createSim(lv);
  buildLevel(world, lv, sim);
  const home = lv.houses.find((h) => h.home);
  const start = { x: home.x + 1.5, z: home.z - 2.6 };
  const g = {
    level: lv, sim, world, events, acc: 0, over: false, paused: false,
    solids: world.solids,
    player: { x: start.x, z: start.z, y: heightAt(sim, start.x, start.z), vy: 0, heading: Math.PI, speed: 0, grounded: true, moving: 0, run: false },
    cam: { yaw: 0, pitch: 0.42, dist: 5.2, dragAt: -99, pos: new THREE.Vector3(), snap: true },
    input: { x: 0, z: 0, run: false, jump: false, help: false, stick: null },
    time: 0,
  };
  g.mesh = makePerson({ coat: '#e0444e', scale: 1.3 });
  world.layer.add(g.mesh);
  return g;
}

export function updateSurvive(g, dt) {
  if (g.over || g.paused) return;
  g.time += dt;
  g.acc += Math.min(dt, 0.25); // a background tab must not fast-forward the storm
  while (g.acc >= TICK && !g.over) {
    g.acc -= TICK;
    stormStep(g.sim, g.level);
    if (g.sim.time >= g.level.duration) finish(g, 'time');
  }
  move(g, Math.min(dt, 0.05));
}

function finish(g, why) {
  g.over = true;
  g.events.over?.({ why, level: g.level, time: g.sim.time, reached: why === 'safe', stars: [why === 'safe', false, false] });
}

// ---- moving -----------------------------------------------------------------------------------

function move(g, dt) {
  const p = g.player, inp = g.input, cam = g.cam;
  // stick/keys are relative to the camera: up is "away from the camera"
  let ix = inp.x, iz = inp.z;
  if (inp.stick) (ix = inp.stick.x), (iz = inp.stick.z);
  const mag = Math.min(1, Math.hypot(ix, iz));
  const run = (inp.run || (inp.stick && mag > 0.95)) && mag > 0.1;
  const speed = mag * (run ? SPEED.run : SPEED.walk);
  if (mag > 0.05) {
    const fx = -Math.sin(cam.yaw), fz = -Math.cos(cam.yaw), h = Math.hypot(ix, iz); // camera forward on the ground; right is (-fz, fx)
    const dx = (fx * -iz - fz * ix) / h, dz = (fz * -iz + fx * ix) / h;
    const want = Math.atan2(dx, dz);
    p.heading += wrap(want - p.heading) * Math.min(1, dt * 12);
    p.x += dx * speed * dt;
    p.z += dz * speed * dt;
  }
  p.speed = speed;
  p.run = run;
  p.moving += ((mag > 0.05 ? 1 : 0) - p.moving) * Math.min(1, dt * 10);
  p.x = Math.max(1, Math.min(N - 2, p.x));
  p.z = Math.max(1, Math.min(N - 2, p.z));
  // jump / climb: a small hop that clears low ledges
  if (inp.jump && p.grounded) (p.vy = JUMP), (p.grounded = false);
  inp.jump = false;
  p.vy -= GRAVITY * dt;
  p.y += p.vy * dt;
  collide(p, g.solids);
  const floor = floorAt(g, p.x, p.z, p.y);
  if (p.y <= floor) (p.y = floor), (p.vy = 0), (p.grounded = true);
  else if (p.y - floor > 0.05) p.grounded = false;
  g.mesh.position.set(p.x, p.y, p.z);
  g.mesh.rotation.y = p.heading;
  animate(g.mesh, g.time, p);
}

// the ground, or the top of a box the player is standing on
function floorAt(g, x, z, y) {
  let f = heightAt(g.sim, x, z);
  for (const s of g.solids) if (y >= s.top - 0.3 && Math.abs(x - s.x) <= s.hw && Math.abs(z - s.z) <= s.hd) f = Math.max(f, s.top);
  return f;
}

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

// ---- camera: behind the player, never through a wall ------------------------------------------------

const head = new THREE.Vector3(), want = new THREE.Vector3(), dir = new THREE.Vector3();
export function aimCamera(g, dt, reduceMotion) {
  const p = g.player, cam = g.cam, camera = g.world.camera;
  // keyboard-only players: the camera swings round behind them as they walk (after any mouse drag settles)
  // only while walking mostly away from the camera: walking towards it must not spin the view round (and you with it)
  const off = wrap(p.heading + Math.PI - cam.yaw);
  if (p.moving > 0.3 && g.time - cam.dragAt > 2.5 && Math.abs(off) < 1.9) cam.yaw += off * Math.min(1, dt * 1.6);
  head.set(p.x, p.y + 1.35, p.z);
  want.set(Math.sin(cam.yaw) * Math.cos(cam.pitch), Math.sin(cam.pitch), Math.cos(cam.yaw) * Math.cos(cam.pitch));
  let d = cam.dist * (camera.aspect < 0.9 ? 1.4 : 1); // an upright phone: further back, so the street ahead fits
  const hit = rayBoxes(head, want, g.solids, d);
  if (hit < d) d = Math.max(0.6, hit - 0.25);
  dir.copy(want).multiplyScalar(d).add(head);
  dir.y = Math.max(dir.y, heightAt(g.sim, dir.x, dir.z) + 0.4); // never under the ground
  if (cam.snap || reduceMotion) cam.pos.copy(dir), (cam.snap = false);
  else cam.pos.lerp(dir, Math.min(1, dt * 10));
  camera.position.copy(cam.pos);
  camera.lookAt(head);
}

// nearest hit distance of a ray against the solids (as boxes from far below up to their tops), or Infinity
function rayBoxes(o, d, solids, max) {
  let best = Infinity;
  for (const s of solids) {
    if (Math.abs(s.x - o.x) > max + s.hw + 1 || Math.abs(s.z - o.z) > max + s.hd + 1) continue;
    let t0 = 0, t1 = max;
    for (const [oo, dd, lo, hi] of [[o.x, d.x, s.x - s.hw, s.x + s.hw], [o.y, d.y, -50, s.top], [o.z, d.z, s.z - s.hd, s.z + s.hd]]) {
      if (Math.abs(dd) < 1e-9) {
        if (oo < lo || oo > hi) t0 = Infinity;
        continue;
      }
      let a = (lo - oo) / dd, b = (hi - oo) / dd;
      if (a > b) [a, b] = [b, a];
      t0 = Math.max(t0, a);
      t1 = Math.min(t1, b);
    }
    if (t0 <= t1 && t0 < best) best = t0;
  }
  return best;
}

// ---- the person: a low-poly figure with jointed arms and legs for procedural animation -----------

const SKIN = ['#8d5a3b', '#b07a52', '#6b4430'];
export function makePerson({ coat = '#e0444e', skin = SKIN[0], scale = 1, hair = '#2b2f33' } = {}) {
  const root = new THREE.Group(), body = new THREE.Group();
  const coatM = toon(coat), skinM = toon(skin), dark = toon('#2b2f33'), hairM = toon(hair);
  const limb = (w, h, m, x, y) => {
    const pivot = new THREE.Group();
    pivot.position.set(x, y, 0);
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, w * 1.1).translate(0, -h / 2, 0), m);
    pivot.add(mesh);
    return pivot;
  };
  const legL = limb(0.12, 0.44, dark, -0.08, 0.44), legR = limb(0.12, 0.44, dark, 0.08, 0.44);
  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.24, 0.52, 7).translate(0, 0.7, 0), coatM);
  const armL = limb(0.09, 0.42, coatM, -0.25, 0.92), armR = limb(0.09, 0.42, coatM, 0.25, 0.92);
  const headM = new THREE.Mesh(new THREE.IcosahedronGeometry(0.15, 1).translate(0, 1.13, 0), skinM);
  const hairMesh = new THREE.Mesh(new THREE.IcosahedronGeometry(0.155, 1).scale(1, 0.8, 1).translate(0, 1.18, -0.03), hairM);
  body.add(legL, legR, torso, armL, armR, headM, hairMesh);
  root.add(body);
  root.scale.setScalar(scale);
  root.userData = { body, legL, legR, armL, armR };
  inkAll(root, { width: 1.5 });
  return root;
}

// walk / run cycles from sines; the stride follows the speed so feet don't skate
export function animate(mesh, t, p) {
  const { body, legL, legR, armL, armR } = mesh.userData;
  const s = p.moving, phase = t * (p.run ? 11 : 7.5), swing = (p.run ? 0.8 : 0.5) * s;
  legL.rotation.x = Math.sin(phase) * swing;
  legR.rotation.x = -Math.sin(phase) * swing;
  armL.rotation.x = -Math.sin(phase) * swing * 0.8;
  armR.rotation.x = Math.sin(phase) * swing * 0.8;
  body.position.y = Math.abs(Math.sin(phase)) * 0.04 * s;
  body.rotation.x = (p.run ? 0.18 : 0.06) * s; // lean into the stride
  if (!p.grounded) (legL.rotation.x = 0.5), (legR.rotation.x = -0.3), (armL.rotation.x = armR.rotation.x = -2.4); // arms up: climbing
}

// ---- input ------------------------------------------------------------------------------------

// keys: WASD / arrows, Shift runs, Space climbs, E helps. Mouse drag orbits; touch has a stick and two buttons.
export function attachInput(g, el, touch) {
  const keys = new Set();
  const sync = () => {
    g.input.x = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);
    g.input.z = (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0) - (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0);
    g.input.run = keys.has('ShiftLeft') || keys.has('ShiftRight');
  };
  const MOVE = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'ShiftRight'];
  const down = (e) => {
    if (e.target.closest?.('button, input, textarea, [role="dialog"]') && e.code === 'Space') return; // Space on a button presses it
    if (MOVE.includes(e.code)) (keys.add(e.code), sync(), e.code.startsWith('Arrow') && e.preventDefault());
    if (e.code === 'Space') (e.preventDefault(), !e.repeat && (g.input.jump = true));
    if (e.code === 'KeyE' && !e.repeat) g.input.help = true;
  };
  const up = (e) => MOVE.includes(e.code) && (keys.delete(e.code), sync());
  const blur = () => (keys.clear(), sync()); // a key held while the window loses focus must not stick
  // drag to orbit: the mouse anywhere on the scene; on touch, the right half of the screen
  let drag = null;
  const pdown = (e) => {
    if (e.pointerType !== 'mouse' && e.clientX < innerWidth / 2) return;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
    el.setPointerCapture?.(e.pointerId);
  };
  const pmove = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    g.cam.yaw -= (e.clientX - drag.x) * 0.006;
    g.cam.pitch = Math.max(0.12, Math.min(1.15, g.cam.pitch + (e.clientY - drag.y) * 0.004));
    drag.x = e.clientX;
    drag.y = e.clientY;
    g.cam.dragAt = g.time;
  };
  const pup = (e) => drag && e.pointerId === drag.id && (drag = null);
  addEventListener('keydown', down);
  addEventListener('keyup', up);
  addEventListener('blur', blur);
  el.addEventListener('pointerdown', pdown);
  el.addEventListener('pointermove', pmove);
  el.addEventListener('pointerup', pup);
  el.addEventListener('pointercancel', pup);
  // touch: a virtual stick (left) and Climb / Help buttons (right)
  const { stick, knob, climb, help } = touch;
  let sid = null, sc = null;
  const sdown = (e) => {
    sid = e.pointerId;
    const r = stick.getBoundingClientRect();
    sc = { x: r.left + r.width / 2, y: r.top + r.height / 2, r: r.width / 2 };
    stick.setPointerCapture(e.pointerId);
    smove(e);
  };
  const smove = (e) => {
    if (e.pointerId !== sid) return;
    let x = (e.clientX - sc.x) / sc.r, z = (e.clientY - sc.y) / sc.r;
    const m = Math.hypot(x, z);
    if (m > 1) (x /= m), (z /= m);
    g.input.stick = { x, z };
    knob.style.transform = `translate(${x * sc.r * 0.6}px, ${z * sc.r * 0.6}px)`;
  };
  const sup = (e) => {
    if (e.pointerId !== sid) return;
    sid = null;
    g.input.stick = null;
    knob.style.transform = '';
  };
  stick.addEventListener('pointerdown', sdown);
  stick.addEventListener('pointermove', smove);
  stick.addEventListener('pointerup', sup);
  stick.addEventListener('pointercancel', sup);
  climb.onclick = () => (g.input.jump = true);
  help.onclick = () => (g.input.help = true);
  return () => {
    removeEventListener('keydown', down);
    removeEventListener('keyup', up);
    removeEventListener('blur', blur);
    el.removeEventListener('pointerdown', pdown);
    el.removeEventListener('pointermove', pmove);
    el.removeEventListener('pointerup', pup);
    el.removeEventListener('pointercancel', pup);
    stick.removeEventListener('pointerdown', sdown);
    stick.removeEventListener('pointermove', smove);
    stick.removeEventListener('pointerup', sup);
    stick.removeEventListener('pointercancel', sup);
    climb.onclick = help.onclick = null;
    g.input.stick = null;
  };
}
