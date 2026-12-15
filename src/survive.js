// The secret ward, "Survive the Flood": nobody draws here. You are one person on foot in a flooding street and must
// walk to safety, helping neighbours on the way. The flood is the same grid sim as every ward (sim.js).
// Scale: a grid cell is one world unit (about 8 m of real ward), but the player is drawn at the size of the family
// figures (about 1.7 units tall), so speeds are "game metres" per second; water depth is in real metres.
import { createSim, N } from './sim.js';
import { buildLevel, THREE } from './world.js';
import { freshLevel, stormStep, TICK } from './storm.js';
import { toon, inkAll } from './look.js';
import { placed, sfx } from './audio.js';

export const SPEED = { walk: 1.1, run: 1.85 }; // game m/s on dry ground (3 and 5 m/s, scaled so a safe zone is 60-90 s away)
const RADIUS = 0.35; // the player's footprint, for walls
const JUMP = 3.2; // m/s up: enough to hop onto a 0.6 m ledge
const GRAVITY = 9;
// m: what you walk up without climbing (about knee height): stairs, kerbs, and the roof's edge from the top few steps.
// Cars and walls start at 0.97 m, so they still need a climb.
const STEP = 0.9;

// ---- terrain ------------------------------------------------------------------------------------

// ground height between cell centres (bilinear), so walking is smooth rather than stepping cell to cell
export function heightAt(sim, x, z) {
  const cx = Math.max(0, Math.min(N - 1.001, x)), cz = Math.max(0, Math.min(N - 1.001, z));
  const x0 = Math.floor(cx), z0 = Math.floor(cz), fx = cx - x0, fz = cz - z0, i = z0 * N + x0, g = sim.ground;
  return (g[i] * (1 - fx) + g[i + 1] * fx) * (1 - fz) + (g[i + N] * (1 - fx) + g[i + N + 1] * fx) * fz;
}

// ---- water --------------------------------------------------------------------------------------

export const BANDS = [
  { id: 'ankle', upTo: 0.15, speed: 1, run: true },
  { id: 'knee', upTo: 0.45, speed: 0.6, run: false },
  { id: 'waist', upTo: 0.9, speed: 0.35, run: false },
  { id: 'danger', upTo: Infinity, speed: 0.35, run: false },
];
export const FAST = 0.6; // m/s: faster than this at knee depth or more knocks you over
export const FAST_WARN = 0.35; // m/s: the warning (streaks, rushing sound) comes before the danger point
export const DEEP = 0.9; // m

// The flood-safety rules, in one place: depth (m) and flow speed (m/s) at your feet -> how you can move.
// push: how hard the flow carries you sideways, as a fraction of the flow speed (only from waist deep).
// slip: why you would be knocked off your feet ('deep', 'fast'), or null.
export function waterRules(depth, flow) {
  const band = BANDS.find((b) => depth < b.upTo);
  const wading = depth >= BANDS[0].upTo;
  const slip = depth > DEEP ? 'deep' : wading && flow > FAST ? 'fast' : null;
  return { band: band.id, speed: band.speed, run: band.run, push: band.id === 'waist' ? 0.5 : 0, slip, fastWarn: wading && flow > FAST_WARN && !slip };
}

// Water speed and direction at a point, from how much water the sim moved between neighbouring cells last tick.
// out[i*4+d] is the depth that left cell i towards neighbour d; the net of that across a cell, over its depth, is
// how fast the water crosses it (cells per tick), and a cell is about 8 m.
// The sim's pipes are not real hydraulics, so FLOW_CAL scales its flux to street-flood speeds: sheet flow down a
// slope reads 0.2-0.5 m/s, the run-off from a cloudburst 0.6+. Checked against the level in scripts/survive.test.mjs.
const CELL_M = 8, FLOW_CAL = 0.12;
export function flowAt(sim, x, z, tick = TICK) {
  const cx = Math.round(Math.max(1, Math.min(N - 2, x))), cz = Math.round(Math.max(1, Math.min(N - 2, z)));
  const o = sim.out, i = cz * N + cx, w = i - 1, e = i + 1, n = i - N, s = i + N;
  // DIRS order in sim.js: +x, -x, +z, -z
  const qx = (o[i * 4] + o[w * 4] - o[i * 4 + 1] - o[e * 4 + 1]) / 2;
  const qz = (o[i * 4 + 2] + o[n * 4 + 2] - o[i * 4 + 3] - o[s * 4 + 3]) / 2;
  if (sim.water[i] < 0.02) return { vx: 0, vz: 0, speed: 0 };
  const k = (CELL_M / tick / Math.max(sim.water[i], 0.05)) * FLOW_CAL;
  return { vx: qx * k, vz: qz * k, speed: Math.hypot(qx, qz) * k };
}

// water surface between cell centres (ground + water, bilinear), so depth at your legs changes smoothly
export function surfaceAt(sim, x, z) {
  const cx = Math.max(0, Math.min(N - 1.001, x)), cz = Math.max(0, Math.min(N - 1.001, z));
  const x0 = Math.floor(cx), z0 = Math.floor(cz), fx = cx - x0, fz = cz - z0, i = z0 * N + x0, g = sim.ground, w = sim.water;
  const s = (j) => g[j] + w[j];
  return (s(i) * (1 - fx) + s(i + 1) * fx) * (1 - fz) + (s(i + N) * (1 - fx) + s(i + N + 1) * fx) * fz;
}

// push a circle out of every box footprint it overlaps (boxes the player stands on top of don't block)
export function collide(p, solids, r = RADIUS) {
  for (let pass = 0; pass < 3; pass++) for (const s of solids) {
    if (p.y >= s.top - (s.step || STEP)) continue; // low enough to step onto: floorAt lifts you
    if (s.thin) { // a pole is round: you slide round it instead of catching on a corner
      const dx = p.x - s.x, dz = p.z - s.z, d = Math.hypot(dx, dz), min = r + s.hw;
      if (d < min) d > 1e-6 ? ((p.x = s.x + (dx / d) * min), (p.z = s.z + (dz / d) * min)) : (p.x = s.x + min);
      continue;
    }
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

// ---- safety slips: a rescuer pulls you out, and you learn one real rule ------------------------------

export const TIPS = {
  fast: 'Never walk through moving water. Even 15 cm can knock an adult off their feet.',
  deep: 'If the water is above your knees, stop. Turn back and take the higher road.',
  manhole: 'Floodwater hides open drains and manholes. Walk only where you can see the ground.',
  wire: 'Stay far away from fallen power lines and electric poles in water.',
  underpass: 'Underpasses fill first. Head for higher ground instead.',
};
export const SLIP = { white: 1.2, back: 3 }; // s: the screen is paper-white at 1.2 s, you are back at the checkpoint at 3 s

// ---- hazards: hidden or deadly, each with a warning you can see and hear (never colour alone) ------

export const MANHOLE_R = 0.5;
// which hazard (if any) a point is in. Underpasses are not here: their danger is depth, which waterRules handles.
export function hazardAt(level, x, z) {
  for (const m of level.manholes || []) if (Math.hypot(x - m.x, z - m.z) < MANHOLE_R) return 'manhole';
  const w = level.wire;
  if (w && Math.hypot(x - w.x, z - w.z) < w.r) return 'wire';
  return null;
}
export const NOTICE = {
  manhole: 'Water swirling over the street: an <b>open manhole</b> is under there. Walk round it.',
  wire: 'Sparks and a buzz: a <b>fallen power line</b>. Keep well away.',
  underpass: 'The <b>underpass</b> is the lowest road. It fills first when it pours.',
};

const swirlMat = new THREE.MeshBasicMaterial({ color: '#f4f8ff', transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide });
const streakMat = swirlMat.clone();

function buildHazards(g) {
  const { level: lv, sim, world } = g, L = world.layer;
  const hz = (g.hazards = { manholes: [], wire: null, posts: [], streaks: null, seen: new Set(), t: 0 });
  for (const m of lv.manholes || []) {
    const y = heightAt(sim, m.x, m.z);
    const hole = new THREE.Mesh(new THREE.CircleGeometry(MANHOLE_R, 18).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#0b0d10' }));
    hole.position.set(m.x, y + 0.03, m.z);
    const cover = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.48, 0.06, 14), toon('#62676d'));
    cover.position.set(m.x + 0.8, y + 0.06, m.z - 0.35);
    cover.rotation.z = 0.12;
    // water spiralling down the hole: three arcs that turn, shown while the water hides the hole
    const swirl = new THREE.Group();
    for (let k = 0; k < 3; k++) swirl.add(new THREE.Mesh(new THREE.RingGeometry(0.2 + k * 0.27, 0.31 + k * 0.27, 18, 1, k * 2.1, 3.6).rotateX(-Math.PI / 2), swirlMat));
    swirl.position.set(m.x, y, m.z);
    swirl.visible = false;
    L.add(hole, cover, swirl);
    hz.manholes.push({ ...m, swirl, sound: placed('gurgle', 0.5) });
  }
  if (lv.wire) {
    const w = lv.wire, y = heightAt(sim, w.x, w.z), grp = new THREE.Group();
    // a pole knocked askew, its line down on the road
    const base = { x: w.x - 2.2, z: w.z - 1.1 }, by = heightAt(sim, base.x, base.z);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 4.2, 7).translate(0, 2.1, 0), toon('#7a6a58'));
    pole.position.set(base.x, by, base.z);
    pole.rotation.set(0.2, 0, -0.35);
    pole.updateMatrixWorld();
    const top = new THREE.Vector3(0, 4.1, 0).applyMatrix4(pole.matrixWorld);
    const mid = new THREE.Vector3((top.x + w.x) / 2, (top.y + y) / 2 - 0.6, (top.z + w.z) / 2);
    const end = new THREE.Vector3(w.x, y + 0.05, w.z), coil = new THREE.Vector3(w.x + 0.8, y + 0.05, w.z + 0.4);
    const line = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([top, mid, end, coil]), 24, 0.035, 5), toon('#1d1f22'));
    const sparks = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(30 * 3), 3)), new THREE.PointsMaterial({ color: '#fff7c2', size: 0.16 }));
    sparks.position.copy(end);
    sparks.frustumCulled = false;
    grp.add(pole, line, sparks);
    inkAll(grp);
    L.add(grp);
    hz.wire = { ...w, y, sparks, sound: placed('buzz', 0.45) };
  }
  if (lv.underpass) {
    // depth posts with marked bands at both mouths of the underpass, and a sign: you can read how deep it is
    const u = lv.underpass, road = lv.roads.find((r) => Math.hypot((r.seg[0] + r.seg[2]) / 2 - u.x, (r.seg[1] + r.seg[3]) / 2 - u.z) < 4);
    const [x0, z0, x1, z1] = road.seg, len = Math.hypot(x1 - x0, z1 - z0), ux = (x1 - x0) / len, uz = (z1 - z0) / len;
    for (const s of [-1, 1]) {
      const px = u.x + s * 4.2 * ux + uz * 1.1, pz = u.z + s * 4.2 * uz - ux * 1.1, py = heightAt(sim, px, pz);
      const post = new THREE.Group();
      post.add(new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 2.2, 6).translate(0, 1.1, 0), toon('#f2f2ee')));
      for (let k = 1; k <= 6; k++) post.add(new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.08, 6).translate(0, k * 0.3, 0), toon('#22262b')));
      const sign = new THREE.Mesh(new THREE.PlaneGeometry(1.3, 0.62), new THREE.MeshBasicMaterial({ map: signTexture(), side: THREE.DoubleSide }));
      sign.position.y = 2.25;
      sign.rotation.y = Math.atan2(ux, uz) + (s < 0 ? Math.PI : 0);
      post.add(sign);
      post.position.set(px, py, pz);
      inkAll(post);
      L.add(post);
    }
  }
  // fast water: white streaks that run past your legs the way the water goes
  const streaks = new THREE.Group();
  for (let k = 0; k < 7; k++) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(0.06, 0.7).rotateX(-Math.PI / 2), streakMat);
    m.userData.o = [Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random()];
    streaks.add(m);
  }
  streaks.visible = false;
  L.add(streaks);
  hz.streaks = streaks;
  hz.rush = placed('rush', 0.4);
}

function signTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 122;
  const x = c.getContext('2d');
  x.fillStyle = '#fff';
  x.fillRect(0, 0, 256, 122);
  x.lineWidth = 8;
  x.strokeStyle = '#1b1e22';
  x.strokeRect(4, 4, 248, 114);
  x.fillStyle = '#1b1e22';
  x.textAlign = 'center';
  x.font = 'bold 30px system-ui, sans-serif';
  x.fillText('UNDERPASS', 128, 50);
  x.fillText('FLOODS', 128, 90);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// a sound at (x, z) as heard from the camera: louder near you, panned to the side it is on
function hear(g, s, x, z, range) {
  const p = g.player, d = Math.hypot(x - p.x, z - p.z), cam = g.cam;
  const v = Math.max(0, 1 - d / range) ** 2;
  const dx = x - cam.pos.x, dz = z - cam.pos.z, dd = Math.hypot(dx, dz) || 1;
  s.set(g.paused || g.over ? 0 : v, (dx * Math.cos(cam.yaw) - dz * Math.sin(cam.yaw)) / dd);
}

function tickHazards(g, dt) {
  const hz = g.hazards, sim = g.sim, p = g.player, still = g.paused || g.over;
  if (!still) hz.t += dt;
  for (const m of hz.manholes) {
    const depth = surfaceAt(sim, m.x, m.z) - heightAt(sim, m.x, m.z);
    m.swirl.visible = depth > 0.04;
    if (m.swirl.visible) {
      m.swirl.position.y = heightAt(sim, m.x, m.z) + depth + 0.02;
      m.swirl.rotation.y = -hz.t * 2.4;
    }
    hear(g, m.sound, m.x, m.z, 9);
    notice(g, 'manhole', m, 7, m.swirl.visible);
  }
  const w = hz.wire;
  if (w) {
    const a = w.sparks.geometry.attributes.position;
    for (let k = 0; k < a.count; k++) {
      const live = Math.random() < 0.5; // flicker
      a.setXYZ(k, live ? (Math.random() - 0.5) * 0.9 : 0, live ? Math.random() * 0.7 : -9, live ? (Math.random() - 0.5) * 0.9 : 0);
    }
    a.needsUpdate = true;
    hear(g, w.sound, w.x, w.z, 12);
    notice(g, 'wire', w, 9);
  }
  if (g.level.underpass) notice(g, 'underpass', g.level.underpass, 8);
  // streaks and the rush of fast water round your legs
  const wr = g.water, fast = !still && !g.slip && wr.depth > 0.1 && wr.flow > FAST_WARN;
  hz.streaks.visible = fast;
  if (fast) {
    const ang = Math.atan2(wr.vx, wr.vz), sp = Math.min(3, wr.flow * 3);
    hz.streaks.position.set(p.x, p.y + wr.depth + 0.02, p.z);
    hz.streaks.rotation.y = ang;
    for (const m of hz.streaks.children) {
      const o = m.userData.o;
      o[2] = (o[2] + dt * sp * 0.5) % 1;
      m.position.set(o[0] * 0.9, 0, (o[2] - 0.5) * 2.4);
      m.material.opacity = 0.8;
    }
  }
  hz.rush.set(fast ? Math.min(1, wr.flow) : 0);
}

// the first time a hazard is in view, say what it is (once per kind)
function notice(g, kind, at, r, extra = true) {
  if (g.hazards.seen.has(kind) || g.slip || !extra || Math.hypot(g.player.x - at.x, g.player.z - at.z) > r) return;
  g.hazards.seen.add(kind);
  g.events.notice?.(kind, NOTICE[kind]);
}

export function stopSurvive(g) {
  if (g?.world) (g.world.camera.near = 0.5), g.world.camera.updateProjectionMatrix();
  const hz = g?.hazards;
  if (!hz) return;
  hz.manholes.forEach((m) => m.sound.stop());
  hz.wire?.sound.stop();
  hz.rush.stop();
}

// ---- safe zones, neighbours, stars ----------------------------------------------------------------

export const STAR_LINES = ['You reached safety in time', 'All 3 neighbours made it with you', 'No safety slips'];
// the three stars; nothing counts unless you reached safety
export function starsFor({ reached, saved, slips, total = 3 }) {
  return [reached, reached && saved >= total, reached && slips === 0];
}
const NB = { child: { coat: '#f2b632', scale: 0.85 }, elder: { coat: '#7a5ea8', hair: '#d9d6cf', scale: 1.15 }, adult: { coat: '#3f7fbf', scale: 1.25 } };
// m (game scale): how close you must be to help someone. Porches and walls keep you up to ~3 m off someone who stands in
// a doorway or on a ledge, so 2 m left the prompt unreachable from most sides; the height check keeps it to your floor.
const HELP_R = 4.2, HELP_DY = 1.6; // 4.2: a neighbour by a house corner is ~4 m off from the house side
const FOLLOW_GAP = 1.1; // path distance between people walking in a line

// a speech-bubble sign that floats over a place and shows through buildings (a waypoint). sign.userData.draw(text) repaints it.
const BUB = new THREE.Vector3();
function label(text, w = 3) {
  const c = document.createElement('canvas'), x = c.getContext('2d');
  c.width = 320;
  c.height = 112;
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  const draw = (txt) => {
    x.clearRect(0, 0, 320, 112);
    x.fillStyle = '#fffdf6';
    x.strokeStyle = '#1b1e22';
    x.lineWidth = 8;
    x.beginPath();
    x.roundRect(6, 6, 308, 84, 22);
    x.fill();
    x.stroke();
    x.beginPath(); // the bubble's pointer
    x.moveTo(146, 88);
    x.lineTo(160, 108);
    x.lineTo(174, 88);
    x.fill();
    x.fillStyle = '#1b1e22';
    x.textAlign = 'center';
    x.font = 'bold 40px system-ui, sans-serif';
    x.fillText(txt, 160, 62);
    t.needsUpdate = true;
  };
  draw(text);
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false, transparent: true }));
  s.scale.set(w, w * 0.35, 1);
  s.renderOrder = 10;
  s.userData.draw = draw;
  return s;
}

// a flat glowing ring drawn over everything, for a safe zone's edge
function ring(r) {
  const m = new THREE.Mesh(new THREE.RingGeometry(r - 0.35, r, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#8ff0a8', transparent: true, opacity: 0.85, depthTest: false, depthWrite: false }));
  m.renderOrder = 9;
  return m;
}

function buildSafeZones(g) {
  const { level: lv, sim, world } = g, L = world.layer;
  const t = lv.terrace;
  if (t) {
    // a 3-storey block; its roof is the terrace. Stairs climb its west wall from the south-west corner.
    let lo = Infinity, hi = -Infinity;
    for (let z = t.z - 3; z <= t.z + 3; z++) for (let x = t.x - 3; x <= t.x + 3; x++) (lo = Math.min(lo, heightAt(sim, x, z))), (hi = Math.max(hi, heightAt(sim, x, z)));
    const top = hi + 4.2, block = new THREE.Group();
    const walls = new THREE.Mesh(new THREE.BoxGeometry(6, top - lo + 0.3, 6).translate(0, (top - lo + 0.3) / 2, 0), toon('#d9c9a8'));
    const slab = new THREE.Mesh(new THREE.BoxGeometry(6.3, 0.18, 6.3).translate(0, top - lo + 0.3, 0), toon('#b7a888'));
    block.add(walls, slab);
    for (let k = 0; k < 3; k++)
      for (const s of [-1, 1]) {
        const win = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.7, 0.05), toon('#3b4a5c'));
        win.position.set(s * 1.5, 1.1 + k * 1.45, 3.02);
        block.add(win);
      }
    // parapet: a low wall round the terrace. The west one leaves its gap at the north end, where the stairs arrive.
    for (const [w, d, x, z] of [[6.3, 0.15, 0, 3.1], [6.3, 0.15, 0, -3.1], [0.15, 6.3, 3.1, 0], [0.15, 4.6, -3.1, 0.85]]) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, 0.5, d).translate(0, top - lo + 0.55, 0), toon('#b7a888'));
      m.position.set(x, 0, z);
      block.add(m);
    }
    block.position.set(t.x, lo - 0.3, t.z);
    // step 1.3: from the top five stairs you step straight across onto the roof, even walking slant-wise down the flight
    g.solids.push({ x: t.x, z: t.z, hw: 3, hd: 3, top: top + 0.09, step: 1.3 });
    // the stairs: a straight flight north along the west wall, from the corner to the roof
    const x0 = t.x - 3.6, z0 = t.z + 3.4, z1 = t.z - 2.2, base = heightAt(sim, x0, z0), n = Math.ceil((top + 0.09 - base) / 0.25);
    const stairs = new THREE.Group(), stepM = toon('#9a8f7c'), run = (z0 - z1) / n;
    for (let k = 0; k < n; k++) {
      const stepTop = base + ((k + 1) * (top + 0.09 - base)) / n, sz = z0 - (k + 0.5) * run;
      const h = stepTop - (lo - 0.3);
      const m = new THREE.Mesh(new THREE.BoxGeometry(1.2, h, run + 0.02).translate(0, h / 2, 0), stepM);
      m.position.set(x0, lo - 0.3, sz);
      stairs.add(m);
      g.solids.push({ x: x0, z: sz, hw: 0.6, hd: run / 2, top: stepTop });
    }
    // the landing at the top joins the stairs to the roof
    g.solids.push({ x: x0, z: z1 - 0.4, hw: 0.6, hd: 0.45, top: top + 0.09 });
    const landing = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.15, 0.9), stepM);
    landing.position.set(x0, top + 0.02, z1 - 0.4);
    stairs.add(landing);
    inkAll(block);
    inkAll(stairs);
    L.add(block, stairs);
    g.terrace = { x: t.x, z: t.z, top: top + 0.09, foot: { x: x0, z: z0 + 0.8, y: base }, landing: { x: x0, z: z1 - 0.4 } };
    g.terraceProp = { x: t.x, z: t.z, r: 3.3, mesh: block, top: top + 0.09 }; // fades when it hides you (not while you stand on it)
    // a glowing ring marks the whole safe roof, stairs' top included
    g.terraceRing = ring(3.6);
    g.terraceRing.position.set(t.x - 0.3, top + 0.12, t.z);
    L.add(g.terraceRing);
    g.terraceSign = label('Safe: roof', 3.2);
    g.terraceSign.position.set(t.x, top + 2.2, t.z);
    L.add(g.terraceSign);
  }
  const b = lv.boat;
  if (b) {
    // the rescue team drives in along the main road with an inflatable boat; it stops at the top at b.at seconds
    const truck = new THREE.Group();
    const cab = new THREE.Mesh(new THREE.BoxGeometry(1.5, 1.1, 1.3).translate(0, 1.05, 1.4), toon('#e8e4da'));
    const bed = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.35, 2.6).translate(0, 0.65, -0.5), toon('#4b5560'));
    const boat = new THREE.Mesh(new THREE.CapsuleGeometry(0.42, 1.7, 3, 8).rotateX(Math.PI / 2).scale(1.5, 0.75, 1).translate(0, 1.15, -0.5), toon('#f07a28'));
    truck.add(cab, bed, boat);
    for (const [x, z] of [[-0.75, 1.3], [0.75, 1.3], [-0.75, -1.2], [0.75, -1.2]]) {
      const w = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.25, 10).rotateZ(Math.PI / 2), toon('#22262b'));
      w.position.set(x, 0.32, z);
      truck.add(w);
    }
    const crew = [makePerson({ coat: '#f07a28', scale: 1.25 }), makePerson({ coat: '#f07a28', scale: 1.25 })];
    crew.forEach((c, k) => { c.position.set(k ? 1.4 : -1.4, 0, -1); c.visible = false; truck.add(c); });
    inkAll(truck);
    L.add(truck);
    g.boat = { ...b, truck, crew, here: false, warned: false };
    g.boatRing = ring(2.6); // where to stand for the boat: faint until it is here
    g.boatRing.material.opacity = 0.3;
    g.boatRing.position.set(b.x, surfaceAt(sim, b.x, b.z) + 0.08, b.z);
    L.add(g.boatRing);
    g.boatSign = label('Rescue boat', 3.2);
    L.add(g.boatSign);
    placeTruck(g, 0);
  }
}

// where the truck is at a given time: off the north edge, then down the main road, parked by b.at
function placeTruck(g, t) {
  const b = g.boat, from = 2, k = Math.max(0, Math.min(1, (t - (b.at - 12)) / 12)), e = 1 - (1 - k) ** 3;
  const z = from + (b.z - from) * e, x = b.x + 0.6;
  b.truck.visible = t > b.at - 12;
  b.truck.position.set(x, heightAt(g.sim, x, z), z);
  b.truck.rotation.y = 0;
  b.truck.rotation.x = Math.atan2(heightAt(g.sim, x, z - 1) - heightAt(g.sim, x, z + 1), 2) * 0.8;
  g.boatSign.position.set(b.x, heightAt(g.sim, b.x, b.z) + 3.6, b.z);
}

function buildNeighbours(g) {
  g.neighbours = [];
  g.followers = [];
  g.trail = [];
  g.world.houses.forEach((h, k) => {
    const house = g.level.houses[k];
    if (house.home) return h.people.visible = false;
    h.people.visible = false; // drawn here instead, as people who can walk
    const kind = NB[house.kind] || NB.adult, x = house.x + 1.9, z = house.z + 1.6;
    const mesh = makePerson(kind);
    const bubble = label('Help!', 1.6);
    g.world.layer.add(mesh, bubble);
    const n = { name: house.family, kind: house.kind || 'adult', x, z, y: heightAt(g.sim, x, z), home: { x, z }, mesh, bubble, state: 'waiting', i: 0, moving: 0, heading: 0 };
    mesh.position.set(x, n.y, z);
    g.neighbours.push(n);
  });
}

// your recent safe footsteps: the path neighbours walk, so they never cut through a hazard
function recordTrail(g) {
  const p = g.player, tr = g.trail, last = tr[tr.length - 1];
  if (g.slip || g.danger > 0 || g.water.rules.slip || !p.grounded) return;
  if (!last || Math.hypot(p.x - last.x, p.z - last.z) > 0.3) tr.push({ x: p.x, z: p.z, y: p.y });
  if (tr.length > 400) {
    tr.splice(0, 100);
    for (const f of g.followers) f.i = Math.max(0, f.i - 100);
  }
}

// the trail index that is `gap` metres behind you along the path
function indexBehind(tr, gap) {
  let d = 0;
  for (let k = tr.length - 1; k > 0; k--) {
    d += Math.hypot(tr[k].x - tr[k - 1].x, tr[k].z - tr[k - 1].z);
    if (d >= gap) return k - 1;
  }
  return 0;
}

function tickNeighbours(g, dt) {
  const p = g.player, t = g.time;
  let near = null;
  for (const n of g.neighbours) {
    const d = Math.hypot(n.x - p.x, n.z - p.z);
    if (n.state === 'waiting') {
      n.mesh.userData.armR.rotation.x = -2.6 + Math.sin(t * 6 + n.x) * 0.5; // waving for help
      n.mesh.userData.armR.rotation.z = 0.3;
      n.bubble.visible = !g.over;
      n.bubble.position.set(n.x, n.y + n.mesh.scale.y * 1.4 + 0.5, n.z);
      // from far away a big '!' that stays readable (it shows through houses); 'Help!' once you are close
      const far = d > 10, k = far ? Math.min(3, d / 10) : 1;
      if (far !== n.far) n.bubble.userData.draw((n.far = far) ? '!' : 'Help!');
      n.bubble.scale.set(1.6 * k, 0.56 * k, 1);
      // under the goal line at the top of the screen it fades back, so the two never print over each other
      n.bubble.material.opacity = BUB.copy(n.bubble.position).project(g.world.camera).y > 0.7 ? 0.25 : 1;
      if (d < HELP_R && Math.abs(n.y - p.y) < HELP_DY && !g.slip && !g.over && (!near || d < near.d)) (near = n), (n.d = d);
    }
  }
  g.near = near;
  if (g.input.help && near) join(g, near);
  g.input.help = false;
  recordTrail(g);
  const tr = g.trail;
  const line = [...g.followers].sort((a, b) => b.i - a.i); // place in line: whoever is furthest along goes first
  g.followers.forEach((f, k) => {
    // walk the trail point by point, up to a place in line behind you
    const stop = indexBehind(tr, FOLLOW_GAP * (line.indexOf(f) + 1));
    let goal = f.i <= stop ? tr[f.i] : null;
    if (goal && Math.hypot(goal.x - f.x, goal.z - f.z) < 0.15) (f.i++, (goal = f.i <= stop ? tr[f.i] : null));
    // never into danger: wait while the next step is too deep, too fast or a hazard
    if (goal) {
      const depth = Math.max(0, surfaceAt(g.sim, goal.x, goal.z) - heightAt(g.sim, goal.x, goal.z));
      if (waterRules(depth, flowAt(g.sim, goal.x, goal.z).speed).slip || hazardAt(g.level, goal.x, goal.z)) goal = null;
    }
    f.blocked = !goal && f.i <= stop; // wants to walk on but the next step is dangerous
    f.placed = f.i > stop; // in line behind you
    const myDepth = Math.max(0, surfaceAt(g.sim, f.x, f.z) - f.y);
    const lag = tr.length - 1 - f.i, speed = 0.85 * (lag > 12 ? SPEED.run : SPEED.walk) * waterRules(myDepth, 0).speed;
    if (goal) {
      const dx = goal.x - f.x, dz = goal.z - f.z, d = Math.hypot(dx, dz), s = Math.min(d, speed * dt);
      f.x += (dx / d) * s;
      f.z += (dz / d) * s;
      f.heading += wrap(Math.atan2(dx, dz) - f.heading) * Math.min(1, dt * 10);
      f.y = floorAt(g, f.x, f.z, Math.max(f.y, goal.y)); // up the stairs as your footsteps go up
    }
    f.moving += ((goal ? 1 : 0) - f.moving) * Math.min(1, dt * 8);
    f.mesh.position.set(f.x, f.y, f.z);
    f.mesh.rotation.y = f.heading;
    animate(f.mesh, t + k, { moving: f.moving, run: lag > 12, grounded: true, wade: Math.min(1, Math.max(0, myDepth - 0.1) / 0.5) });
  });
}

function join(g, n) {
  n.state = 'following';
  n.bubble.visible = false;
  n.mesh.userData.armR.rotation.z = 0;
  n.i = g.trail.length; // starts from your next step
  g.trail.push({ x: n.x, z: n.z, y: n.y }, { x: g.player.x, z: g.player.z, y: g.player.y });
  g.followers.push(n);
  setCheckpoint(g, { x: n.x, z: n.z, name: `${n.name}'s house` });
  g.events.joined?.(n, g.followers.length);
}

// after a slip everyone with you is brought back too
function regroup(g) {
  const p = g.player;
  g.trail.length = 0;
  g.trail.push({ x: p.x, z: p.z, y: p.y });
  g.followers.forEach((f, k) => {
    const a = p.heading + Math.PI + (k - 1) * 0.6, x = p.x + Math.sin(a) * 1.1, z = p.z + Math.cos(a) * 1.1;
    Object.assign(f, { x, z, y: heightAt(g.sim, x, z), i: 0 });
  });
}

function tickSafety(g) {
  const p = g.player, b = g.boat, t = g.sim.time;
  // the waypoint signs show through walls; close up you can see the place itself
  if (g.terraceSign) g.terraceSign.visible = Math.hypot(p.x - g.terrace.x, p.z - g.terrace.z) > 6;
  if (b) g.boatSign.visible = Math.hypot(p.x - b.x, p.z - b.z) > 6;
  if (b) {
    placeTruck(g, t);
    if (!b.here && t >= b.at) {
      b.here = true;
      b.crew.forEach((c) => (c.visible = true));
      g.boatSign.userData.draw('Safe: boat');
      g.boatRing.material.opacity = 0.85;
      g.events.boat?.();
    }
    g.boatRing.position.y = surfaceAt(g.sim, b.x, b.z) + 0.08;
    const d = Math.hypot(p.x - b.x, p.z - b.z);
    if (d < 2.6 && !g.slip) {
      if (b.here) return arrive(g, 'boat');
      if (!b.warned) (b.warned = true), g.events.notHere?.(Math.ceil(b.at - t));
    }
  }
  const tz = g.terrace;
  const onTop = tz && p.y > tz.top - 0.15 && ((Math.abs(p.x - tz.x) < 3 && Math.abs(p.z - tz.z) < 3) || (Math.abs(p.x - tz.landing.x) < 0.75 && Math.abs(p.z - tz.landing.z) < 0.6));
  if (onTop && !g.slip) arrive(g, 'terrace'); // the roof or the landing at the top of the stairs
}

// You are safe. Neighbours still walking your path get up to 10 s to catch up before the result
// (they walk at 85% of your speed, so a runner arrives first); the storm and clock keep going.
function arrive(g, where) {
  if (g.arrived) return;
  g.arrived = { where, t: 0 };
  g.events.arrived?.(g.followers.some((f) => !f.placed)); // 'You're safe!', and whether neighbours are still coming
}
function tickArrival(g, dt) {
  const a = g.arrived;
  a.t += dt;
  if (a.t > 10 || g.followers.every((f) => f.placed || f.blocked)) finish(g, 'safe', a.where);
}
// neighbours more than 10 m behind you, for the HUD
export const lagging = (g) => g.followers.filter((f) => Math.hypot(f.x - g.player.x, f.z - g.player.z) > 10).length;

// ---- water you can feel: ripples round your legs, footsteps by depth, floating debris --------------

const RIPPLES = 6, DEBRIS = 14;
function buildFx(g) {
  const L = g.world.layer, fx = (g.fx = { ripples: [], next: 0, debris: null, drift: [] });
  for (let k = 0; k < RIPPLES; k++) {
    const m = new THREE.Mesh(new THREE.RingGeometry(0.3, 0.38, 20).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0, depthWrite: false }));
    m.visible = false;
    m.userData.age = 1;
    L.add(m);
    fx.ripples.push(m);
  }
  // planks, bottles and leaves riding the current: one instanced draw
  const geo = new THREE.BoxGeometry(1, 1, 1), mesh = new THREE.InstancedMesh(geo, toon(), DEBRIS), colours = ['#8a6a48', '#6f8a4a', '#d8d2c0', '#4f7fa8'];
  for (let k = 0; k < DEBRIS; k++) {
    const kind = k % 4, size = [[0.9, 0.06, 0.18], [0.3, 0.03, 0.22], [0.12, 0.12, 0.3], [0.16, 0.16, 0.16]][kind];
    fx.drift.push({ x: 0, z: 0, size, spin: Math.random() * 6, live: false });
    mesh.setColorAt(k, new THREE.Color(colours[kind]));
  }
  mesh.count = DEBRIS;
  mesh.frustumCulled = false;
  L.add(mesh);
  fx.debris = mesh;
}

const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v3 = new THREE.Vector3(), sc3 = new THREE.Vector3();
function tickFx(g, dt) {
  const fx = g.fx, p = g.player, w = g.water, sim = g.sim;
  // ripples: a ring at your legs every few steps while you wade, growing and fading
  fx.next -= dt;
  if (w.depth > 0.04 && p.moving > 0.3 && fx.next <= 0 && !g.slip) {
    fx.next = 0.35;
    const r = fx.ripples.find((m) => m.userData.age >= 1) || fx.ripples[0];
    r.userData.age = 0;
    r.position.set(p.x, p.y + w.depth + 0.015, p.z);
  }
  for (const r of fx.ripples) {
    r.userData.age = Math.min(1, r.userData.age + dt);
    const a = r.userData.age;
    r.visible = a < 1;
    r.scale.setScalar(1 + a * 2.2);
    r.material.opacity = 0.7 * (1 - a);
  }
  // footsteps: one sound per footfall, louder and wetter as the water deepens
  const phase = g.time * (p.run ? 11 : 7.5 - p.wade * 3), foot = Math.floor(phase / Math.PI);
  if (p.moving > 0.5 && p.grounded && !g.slip && foot !== p.step) sfx.step(w.depth);
  p.step = foot;
  // debris: carried by the flow; anything stranded on dry ground reappears in water near you
  fx.drift.forEach((d, k) => {
    const depth = surfaceAt(sim, d.x, d.z) - heightAt(sim, d.x, d.z);
    if (!d.live || depth < 0.06 || Math.hypot(d.x - p.x, d.z - p.z) > 22) {
      d.live = false;
      const x = p.x + (Math.random() - 0.5) * 30, z = p.z + (Math.random() - 0.5) * 30;
      if (x > 1 && z > 1 && x < N - 2 && z < N - 2 && surfaceAt(sim, x, z) - heightAt(sim, x, z) > 0.15) Object.assign(d, { x, z, live: true });
    } else {
      const f = flowAt(sim, d.x, d.z);
      d.x += f.vx * 0.6 * dt;
      d.z += f.vz * 0.6 * dt;
      d.spin += dt * (0.2 + f.speed);
    }
    const y = d.live ? surfaceAt(sim, d.x, d.z) + 0.02 + Math.sin(g.time * 2 + k) * 0.02 : -50;
    fx.debris.setMatrixAt(k, m4.compose(v3.set(d.x, y, d.z), q.setFromEuler(e.set(Math.sin(g.time + k) * 0.15, d.spin, 0)), sc3.set(...d.size)));
  });
  fx.debris.instanceMatrix.needsUpdate = true;
}

// ---- the level ------------------------------------------------------------------------------------

export function startSurvive(world, level, events) {
  const lv = freshLevel(level);
  const sim = createSim(lv);
  buildLevel(world, lv, sim);
  const home = lv.houses.find((h) => h.home);
  const start = lv.start || { x: home.x + 1.5, z: home.z - 2.6 };
  const g = {
    level: lv, sim, world, events, acc: 0, over: false, paused: false,
    solids: world.solids,
    player: { x: start.x, z: start.z, y: heightAt(sim, start.x, start.z), vy: 0, heading: Math.PI, speed: 0, grounded: true, moving: 0, run: false, wade: 0, fall: 0, step: 0 },
    cam: { yaw: 0, pitch: 0.42, dist: 5.2, dragAt: -99, pos: new THREE.Vector3(), snap: true, fwd: 0 },
    input: { x: 0, z: 0, run: false, jump: false, help: false, stick: null },
    time: 0,
    water: { depth: 0, flow: 0, vx: 0, vz: 0, rules: waterRules(0, 0) },
    danger: 0, // s spent in water that would knock you over: a short grace, so one bad sample is not a slip
    slip: null, slips: 0, tips: [],
    checkpoint: { ...start, name: 'your house' },
  };
  g.mesh = makePerson({ coat: '#e0444e', scale: 1.3 });
  world.layer.add(g.mesh);
  // a white line round your legs where the water meets them
  g.waterline = new THREE.Mesh(new THREE.RingGeometry(0.2, 0.3, 18).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.85, depthWrite: false }));
  g.waterline.visible = false;
  world.layer.add(g.waterline);
  buildHazards(g);
  buildSafeZones(g);
  buildNeighbours(g);
  buildFx(g);
  g.props = [...world.props, ...(g.terraceProp ? [g.terraceProp] : []), ...g.neighbours.map((n) => ({ get x() { return n.x; }, get z() { return n.z; }, r: 0.95, mesh: n.mesh }))];
  aimStart(g);
  g.mesh.position.set(g.player.x, g.player.y, g.player.z); // in place for the countdown (move() only runs once it ends)
  g.mesh.rotation.y = g.player.heading;
  pathHint(g);
  world.camera.near = 0.1; // the camera can come close to a wall here; the drawing wards keep 0.5
  world.camera.updateProjectionMatrix();
  g.trail.push({ ...start, y: g.player.y });
  return g;
}

// the safest spot near a point: least water, then nearest, never inside a building
export function safeNear(g, at, r = 5) {
  let best = null, score = Infinity;
  for (let dz = -r; dz <= r; dz += 0.5)
    for (let dx = -r; dx <= r; dx += 0.5) {
      const x = at.x + dx, z = at.z + dz, d = Math.hypot(dx, dz);
      if (d > r || x < 1 || z < 1 || x > N - 2 || z > N - 2) continue;
      if (g.solids.some((s) => Math.abs(x - s.x) < s.hw + RADIUS && Math.abs(z - s.z) < s.hd + RADIUS)) continue;
      const depth = Math.max(0, surfaceAt(g.sim, x, z) - heightAt(g.sim, x, z)), sc = depth * 20 + d * 0.3;
      if (sc < score) (score = sc), (best = { x, z });
    }
  return best || { x: at.x, z: at.z };
}

export function slipOver(g, why) {
  if (g.slip || g.over) return;
  const tip = TIPS[why] || TIPS.fast;
  g.slip = { t: 0, why, tip };
  g.slips++;
  if (!g.tips.includes(tip)) g.tips.push(tip);
  g.danger = 0;
  g.events.slip?.(g.slip);
}

function tickSlip(g, dt) {
  const s = g.slip;
  const before = s.t;
  s.t += dt;
  if (before < SLIP.white && s.t >= SLIP.white) {
    // behind the white page: back to the last checkpoint (or the driest spot next to it, if it has flooded since)
    const at = safeNear(g, g.checkpoint);
    Object.assign(g.player, { x: at.x, z: at.z, y: heightAt(g.sim, at.x, at.z), vy: 0 });
    g.cam.yaw = g.player.heading + Math.PI;
    g.cam.snap = true;
    regroup(g);
    g.events.back?.(at);
  }
  if (s.t >= SLIP.back) g.slip = null;
}

export function updateSurvive(g, dt) {
  tickHazards(g, Math.min(dt, 0.05));
  if (g.over || g.paused) return;
  g.time += dt;
  g.acc += Math.min(dt, 0.25); // a background tab must not fast-forward the storm
  while (g.acc >= TICK && !g.over) {
    g.acc -= TICK;
    stormStep(g.sim, g.level);
    if (g.sim.time >= g.level.duration) finish(g, g.arrived ? 'safe' : 'time', g.arrived?.where); // safe in time, still waiting for neighbours
  }
  if (g.slip) tickSlip(g, dt);
  move(g, Math.min(dt, 0.05));
  if (!g.slip) feelWater(g, Math.min(dt, 0.05));
  tickFx(g, Math.min(dt, 0.05));
  if (g.hint?.visible) (g.hint.material.opacity = 0.9 * Math.min(1, HINT_S - g.time)), (g.hint.visible = g.time < HINT_S);
  if (!g.slip) {
    const h = hazardAt(g.level, g.player.x, g.player.z);
    if (h) slipOver(g, h);
  }
  tickNeighbours(g, Math.min(dt, 0.05));
  if (g.arrived) tickArrival(g, dt);
  else if (!g.over) tickSafety(g);
  for (const c of g.level.checkpoints || [])
    if (g.checkpoint.name !== c.name && Math.hypot(g.player.x - c.x, g.player.z - c.z) < c.r) setCheckpoint(g, c);
}

export function setCheckpoint(g, c) {
  g.checkpoint = { x: c.x, z: c.z, name: c.name };
  g.events.checkpoint?.(g.checkpoint);
}

// depth and flow at your legs -> the rules -> pushed by the current, or knocked over
function feelWater(g, dt) {
  const p = g.player, w = g.water;
  w.depth = Math.max(0, surfaceAt(g.sim, p.x, p.z) - p.y);
  const f = flowAt(g.sim, p.x, p.z);
  w.flow = f.speed;
  w.vx = f.vx;
  w.vz = f.vz;
  w.rules = waterRules(w.depth, w.flow);
  if (w.rules.push) (p.x += f.vx * w.rules.push * dt), (p.z += f.vz * w.rules.push * dt);
  g.danger = w.rules.slip ? g.danger + dt : Math.max(0, g.danger - dt * 2);
  if (g.danger > 0.4) slipOver(g, w.rules.slip === 'deep' && near(p, g.level.underpass, 5) ? 'underpass' : w.rules.slip);
  g.waterline.visible = w.depth > 0.03 && w.depth < 1.6;
  if (g.waterline.visible) g.waterline.position.set(p.x, p.y + w.depth + 0.01, p.z);
}
const near = (p, o, r) => !!o && Math.hypot(p.x - o.x, p.z - o.z) < r;

function finish(g, why, where = null) {
  if (g.over) return;
  g.over = true;
  const p = g.player, reached = why === 'safe';
  // neighbours who made it: the ones walking with you, close behind
  const saved = g.followers.filter((f) => Math.hypot(f.x - p.x, f.z - p.z) < 8).length;
  const people = g.neighbours.map((n) => ({ name: n.name, joined: n.state === 'following', with: n.state === 'following' && Math.hypot(n.x - p.x, n.z - p.z) < 8 }));
  g.events.over?.({ why, where, people, level: g.level, time: g.sim.time, reached, saved, joined: g.followers.length, slips: g.slips, tips: g.tips, stars: starsFor({ reached, saved, slips: g.slips }) });
}

// ---- moving -----------------------------------------------------------------------------------

function move(g, dt) {
  const p = g.player, inp = g.input, cam = g.cam, rules = g.water.rules;
  // stick/keys are relative to the camera: up is "away from the camera"
  let ix = inp.x, iz = inp.z;
  if (inp.stick) (ix = inp.stick.x), (iz = inp.stick.z);
  if (g.slip || g.arrived) ix = iz = 0; // frozen while a rescuer pulls you out, and once you are safe
  const mag = Math.min(1, Math.hypot(ix, iz));
  const run = (inp.run || (inp.stick && mag > 0.95)) && mag > 0.1 && rules.run; // no running in knee-deep water
  const speed = mag * (run ? SPEED.run : SPEED.walk) * rules.speed;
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
  // how strongly the view follows you: only while you walk forward (W, or the stick pushed up). Side-stepping or backing
  // up leaves it where it is, so it never spins round and leaves the arrow behind you.
  cam.fwd = mag > 0.3 && -iz > 0.35 * Math.hypot(ix, iz) ? -iz / Math.hypot(ix, iz) : 0;
  p.x = Math.max(1, Math.min(N - 2, p.x));
  p.z = Math.max(1, Math.min(N - 2, p.z));
  // jump / climb: a small hop that clears low ledges
  if (inp.jump && p.grounded && !g.slip) (p.vy = JUMP), (p.grounded = false);
  inp.jump = false;
  p.vy -= GRAVITY * dt;
  p.y += p.vy * dt;
  collide(p, g.solids);
  const floor = floorAt(g, p.x, p.z, p.y);
  if (p.y <= floor) (p.y = floor), (p.vy = 0), (p.grounded = true);
  else if (p.y - floor > 0.05) p.grounded = false;
  g.mesh.position.set(p.x, p.y, p.z);
  g.mesh.rotation.y = p.heading;
  p.wade += (Math.min(1, Math.max(0, g.water.depth - 0.1) / 0.5) - p.wade) * Math.min(1, dt * 6);
  p.fall = g.slip && g.slip.t < SLIP.white ? Math.min(1, g.slip.t / 0.35) : 0;
  animate(g.mesh, g.time, p);
}

// the ground, or the top of a box the player is standing on
function floorAt(g, x, z, y) {
  let f = heightAt(g.sim, x, z);
  for (const s of g.solids) if (y >= s.top - (s.step || STEP) && Math.abs(x - s.x) <= s.hw && Math.abs(z - s.z) <= s.hd) f = Math.max(f, s.top);
  return f;
}

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

// ---- camera: behind the player, never through a wall ------------------------------------------------

const head = new THREE.Vector3(), want = new THREE.Vector3(), dir = new THREE.Vector3(), CAM_MIN = 3;
export function aimCamera(g, dt, reduceMotion) {
  const p = g.player, cam = g.cam, camera = g.world.camera;
  // While you walk, the view swings round behind you (most of the way in about 1.5 s); backing up (S) never swings
  // it, so it can't whip round and turn your controls with it. A drag holds the view for 1.5 s.
  const off = wrap(p.heading + Math.PI - cam.yaw);
  if (cam.fwd > 0 && g.time - cam.dragAt > 1.5 && Math.abs(off) < 1.9) cam.yaw += off * (1 - Math.exp(-dt * 2 * cam.fwd));
  head.set(p.x, p.y + 1.35, p.z);
  want.set(Math.sin(cam.yaw) * Math.cos(cam.pitch), Math.sin(cam.pitch), Math.cos(cam.yaw) * Math.cos(cam.pitch));
  let d = cam.dist * (camera.aspect < 0.9 ? 1.4 : 1); // an upright phone: further back, so the street ahead fits
  // a wall or tree crown behind you pulls it in, but never closer than 3 m: what is still in the way fades (clearView)
  const hit = Math.min(rayBoxes(head, want, g.solids, d), rayBoxes(head, want, g.world.canopies, d));
  if (hit < d) d = Math.max(CAM_MIN, hit - 0.25);
  dir.copy(want).multiplyScalar(d).add(head);
  dir.y = Math.max(dir.y, heightAt(g.sim, dir.x, dir.z) + 0.4); // never under the ground
  if (cam.snap || reduceMotion) cam.pos.copy(dir), (cam.snap = false);
  else cam.pos.lerp(dir, Math.min(1, dt * 10));
  camera.position.copy(cam.pos);
  camera.lookAt(head);
  clearView(g, head, cam.pos); // cars, poles and people in between fade instead
}

// nearest hit distance of a ray against the solids (as boxes from far below up to their tops), or Infinity
// ---- which way to go ------------------------------------------------------------------------------

// where the compass points: the roof (its stairs first), or the boat once it is here and nearer
// Waypoints: the foot of the stairs, then their top, then the roof. `m` is the walking distance left (metres).
export function safeTarget(g) {
  const p = g.player, tz = g.terrace, f = tz.foot, top = tz.landing, roofAt = { x: tz.x, z: tz.z };
  const far = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
  // on the stairs = inside their footprint (from just below the first step to the landing), not merely near them:
  // from beside the flight the arrow must lead round to its foot, not into its side
  const up = p.y > tz.top - 0.5, onStairs = !up && Math.abs(p.x - f.x) < 0.8 && p.z < f.z + 0.6 && p.z > top.z - 0.6;
  // a leg once reached is kept until you clearly leave it: at a boundary the arrow used to flick between two waypoints
  let leg = up ? 2 : onStairs ? 1 : 0;
  if (leg < (g.leg || 0) && (g.leg === 2 ? p.y > tz.top - 1.2 : Math.abs(p.x - f.x) < 1.6 && p.z < f.z + 1.4 && p.z > top.z - 1.2)) leg = g.leg;
  g.leg = leg;
  // to the foot of the stairs round the building, not into its wall: the first corner of the shortest way round
  const way = leg === 0 ? aroundTerrace(g, p, f) : null;
  const roof = leg === 2 ? { ...roofAt, m: far(p, roofAt) }
    : leg === 1 ? { ...top, m: far(p, top) + far(top, roofAt) }
    : { x: way.x, z: way.z, m: way.m + far(f, top) + far(top, roofAt) };
  roof.name = 'Roof';
  const boat = g.boat?.here && { name: 'Boat', x: g.boat.x, z: g.boat.z, m: far(p, g.boat) };
  return boat && boat.m < roof.m ? boat : roof;
}
// the apartment block and its stair flight as one box (cells), grown by a step so corners are walkable
function terraceBox(g) {
  if (g.terraceBox) return g.terraceBox;
  const tz = g.terrace, b = g.solids.find((o) => Math.abs(o.x - tz.x) < 0.5 && Math.abs(o.z - tz.z) < 0.5 && !o.thin) || { x: tz.x, z: tz.z, hw: 3, hd: 3 };
  const x0 = Math.min(b.x - b.hw, tz.foot.x - 0.6), x1 = Math.max(b.x + b.hw, tz.foot.x + 0.6);
  const z0 = Math.min(b.z - b.hd, tz.landing.z - 0.45), z1 = Math.max(b.z + b.hd, tz.foot.z - 0.75); // the foot stays outside
  return (g.terraceBox = { x0: x0 - 0.5, x1: x1 + 0.5, z0: z0 - 0.5, z1: z1 + 0.5 });
}
// does the segment a-b pass through the box's inside? (slab test, a hair inside so its edges and corners stay free)
function crosses(B, a, b) {
  let t0 = 0, t1 = 1;
  for (const [o, d, lo, hi] of [[a.x, b.x - a.x, B.x0 + 0.05, B.x1 - 0.05], [a.z, b.z - a.z, B.z0 + 0.05, B.z1 - 0.05]]) {
    if (Math.abs(d) < 1e-9) { if (o <= lo || o >= hi) return false; continue; }
    let u = (lo - o) / d, v = (hi - o) / d;
    if (u > v) [u, v] = [v, u];
    t0 = Math.max(t0, u);
    t1 = Math.min(t1, v);
  }
  return t0 < t1;
}
// the next waypoint towards `to` round the box (straight, via one corner, or via two), and the walking distance
export function aroundTerrace(g, p, to) {
  const B = terraceBox(g), d = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
  if (!crosses(B, p, to)) return { x: to.x, z: to.z, m: d(p, to) };
  const cs = [{ x: B.x0, z: B.z0 }, { x: B.x1, z: B.z0 }, { x: B.x1, z: B.z1 }, { x: B.x0, z: B.z1 }];
  let best = null;
  for (const c of cs) {
    if (crosses(B, p, c)) continue;
    if (!crosses(B, c, to)) { const m = d(p, c) + d(c, to); if (!best || m < best.m) best = { x: c.x, z: c.z, m }; continue; }
    for (const c2 of cs) if (c2 !== c && (c2.x === c.x || c2.z === c.z) && !crosses(B, c2, to)) {
      const m = d(p, c) + d(c, c2) + d(c2, to);
      if (!best || m < best.m) best = { x: c.x, z: c.z, m };
    }
  }
  return best || { x: to.x, z: to.z, m: d(p, to) };
}
// the screen angle (clockwise from straight ahead) from the player to a point, for a camera at yaw
export function bearing(p, t, yaw) {
  const dx = t.x - p.x, dz = t.z - p.z;
  return Math.atan2(dx * Math.cos(yaw) - dz * Math.sin(yaw), -dx * Math.sin(yaw) - dz * Math.cos(yaw));
}
// for the first 10 s, a dashed doodle line on the ground from you to the nearest neighbour
const HINT_S = 10;
function pathHint(g) {
  const p = g.player, n = g.neighbours.reduce((a, b) => (Math.hypot(b.x - p.x, b.z - p.z) < Math.hypot(a.x - p.x, a.z - p.z) ? b : a));
  const len = Math.hypot(n.x - p.x, n.z - p.z) - 1.2, steps = Math.max(1, Math.floor(len / 0.8)), ang = Math.atan2(n.x - p.x, n.z - p.z);
  const dash = new THREE.PlaneGeometry(0.14, 0.45).rotateX(-Math.PI / 2).rotateY(ang);
  const mesh = new THREE.InstancedMesh(dash, new THREE.MeshBasicMaterial({ color: '#fffdf6', transparent: true, opacity: 0.9, depthWrite: false }), steps);
  for (let k = 0; k < steps; k++) {
    const t = (k + 0.5) / steps * (len / Math.hypot(n.x - p.x, n.z - p.z)), x = p.x + (n.x - p.x) * t, z = p.z + (n.z - p.z) * t;
    mesh.setMatrixAt(k, new THREE.Matrix4().makeTranslation(x, surfaceAt(g.sim, x, z) + 0.06, z));
  }
  g.world.layer.add(mesh);
  g.hint = mesh;
}

// ---- seeing past things: a parked car or a neighbour in the way turns see-through, a street light steps aside ----

const SEE_THROUGH = new WeakMap(); // material -> its 25% copy, made once
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
function faded(m) {
  let f = SEE_THROUGH.get(m);
  if (!f) SEE_THROUGH.set(m, (f = Object.assign(m.clone(), { transparent: true, opacity: 0.25, depthWrite: false })));
  return f;
}
function setFaded(pr, on) {
  pr.faded = on;
  if (pr.inst) { // one instance of an instanced pole (its outline shares the matrices): hide it while it is in the way
    pr.m ||= pr.inst.map(() => new THREE.Matrix4());
    pr.inst.forEach((im, j) => {
      if (on) im.getMatrixAt(pr.k, pr.m[j]); // remember where it stood
      im.setMatrixAt(pr.k, on ? ZERO : pr.m[j]);
      im.instanceMatrix.needsUpdate = true;
    });
    return;
  }
  pr.mesh.traverse((o) => {
    if (!o.isMesh) return;
    if (o.userData.hull) return void (o.visible = !on); // the ink outline: hidden while see-through
    if (on && !o.userData.solid) (o.userData.solid = o.material), (o.material = faded(o.material));
    else if (!on && o.userData.solid) (o.material = o.userData.solid), (o.userData.solid = null);
  });
}
// 2D distance from a point to the segment a-b
function segDist(x, z, a, b) {
  const dx = b.x - a.x, dz = b.z - a.z, t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(x - a.x - dx * t, z - a.z - dz * t);
}
export function clearView(g, from, to) {
  for (const pr of g.props) {
    const block = segDist(pr.x, pr.z, from, to) < pr.r && !(pr.top && g.player.y > pr.top - 0.5);
    if (block !== !!pr.faded) setFaded(pr, block);
  }
}
// at the start, face open ground: the camera behind you clear of walls, roofs, trees, cars and people (with 3 m to spare),
// and of the clear ways the one that looks most towards the nearest neighbour
function aimStart(g) {
  const p = g.player, n = g.neighbours.reduce((a, b) => (Math.hypot(b.x - p.x, b.z - p.z) < Math.hypot(a.x - p.x, a.z - p.z) ? b : a));
  const toward = Math.atan2(n.x - p.x, n.z - p.z), at = new THREE.Vector3(p.x, p.y + 1.35, p.z), w = new THREE.Vector3();
  for (let k = 0; k < 16; k++) {
    const h = toward + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * (Math.PI / 8), yaw = h + Math.PI;
    w.set(Math.sin(yaw) * Math.cos(g.cam.pitch), Math.sin(g.cam.pitch), Math.cos(yaw) * Math.cos(g.cam.pitch));
    const d = g.cam.dist + 3, end = w.clone().multiplyScalar(d).add(at);
    if (Math.min(rayBoxes(at, w, g.solids, d), rayBoxes(at, w, g.world.canopies, d)) < d) continue;
    if (g.props.some((pr) => segDist(pr.x, pr.z, at, end) < pr.r + 0.5)) continue;
    // nothing tall under the camera's line of sight either (a roof just below it fills the view)
    let open = true;
    for (let t = 0.3; t <= 1 && open; t += 0.1) {
      const x = at.x + (end.x - at.x) * t, z = at.z + (end.z - at.z) * t;
      open = !g.solids.some((s) => !s.thin && Math.abs(x - s.x) < s.hw + 0.6 && Math.abs(z - s.z) < s.hd + 0.6 && s.top > p.y + 0.5);
    }
    if (!open) continue;
    p.heading = h;
    g.cam.yaw = yaw;
    return;
  }
}

function rayBoxes(o, d, solids, max) {
  let best = Infinity;
  for (const s of solids) {
    if (s.thin) continue; // a pole is faded, not a reason to pull the camera in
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
// idle, walk, run, wade (arms out for balance, high slow steps), climb (arms up in the air) and stumble (a fall
// backwards while a rescuer reaches you). p: { moving 0..1, run, grounded, wade 0..1, fall 0..1 }
export function animate(mesh, t, p) {
  const { body, legL, legR, armL, armR } = mesh.userData;
  const wade = p.wade || 0, s = p.moving, phase = t * (p.run ? 11 : 7.5 - wade * 3), swing = (p.run ? 0.8 : 0.5 + wade * 0.35) * s;
  legL.rotation.x = Math.sin(phase) * swing;
  legR.rotation.x = -Math.sin(phase) * swing;
  armL.rotation.x = -Math.sin(phase) * swing * 0.8 * (1 - wade);
  armR.rotation.x = Math.sin(phase) * swing * 0.8 * (1 - wade);
  armL.rotation.z = -0.7 * wade; // wading: arms out to the sides
  armR.rotation.z = 0.7 * wade;
  body.position.y = Math.abs(Math.sin(phase)) * 0.04 * s;
  body.rotation.x = (p.run ? 0.18 : 0.06) * s - 0.1 * wade; // lean into the stride; back against the water
  body.scale.y = 1 + Math.sin(t * 2.2) * 0.012 * (1 - s); // breathing, standing still
  if (!p.grounded) (legL.rotation.x = 0.5), (legR.rotation.x = -0.3), (armL.rotation.x = armR.rotation.x = -2.4); // arms up: climbing
  if (p.fall) {
    body.rotation.x = -1.3 * p.fall; // knocked over backwards
    armL.rotation.x = armR.rotation.x = -2 * p.fall + Math.sin(t * 20) * 0.3 * p.fall;
    legL.rotation.x = 0.6 * p.fall;
    legR.rotation.x = 0.9 * p.fall;
  }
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
    try { el.setPointerCapture(e.pointerId); } catch {} // the pointer can already be gone (a fast tap)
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
    try { stick.setPointerCapture(e.pointerId); } catch {}
    smove(e);
  };
  const smove = (e) => {
    if (e.pointerId !== sid) return;
    let x = (e.clientX - sc.x) / sc.r, z = (e.clientY - sc.y) / sc.r;
    const m = Math.hypot(x, z);
    if (m > 1) (x /= m), (z /= m);
    g.input.stick = { x, z };
    const reach = sc.r - knob.offsetWidth / 2, px = Math.min(m * sc.r, reach) / (Math.hypot(x, z) || 1); // under your thumb, up to the rim
    knob.style.transform = `translate(${x * px}px, ${z * px}px)`;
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
