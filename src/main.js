import { createWorld, render, syncWater, pick, toScreen, groundAt, THREE } from './world.js';
import { LEVELS } from './levels.js';
import { startLevel, update, build, inkCost, lineCells } from './game.js';
import { createPad } from './pad.js';
import { rasterize } from './raster.js';
import { ai, initAI, classify, benchmark } from './ai.js';
import { DRAWABLES, interpret, SURE } from './drawables.js';
import * as hud from './hud.js';

const { $ } = hud;
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const IDLE_PLAY = 90, IDLE_RESULT = 45; // kiosk: back to the title when nobody touches it

const world = createWorld($('scene'));
let g = null, levelIndex = 0, mode = 'title', choice = null, tutorial = null, idle = 0, aiReady = false;
const totals = { safe: 0, total: 0, saved: 0, drawings: 0, ms: 0 };

// ---- AI -------------------------------------------------------------------------------------

const refreshBackends = () => hud.renderBackends((k) => { ai.active = k; refreshBackends(); });
initAI(refreshBackends)
  .then(() => {
    aiReady = true;
    $('ai-status').textContent = 'Sketch model ready. It runs on this computer, no internet needed.';
    $('start').disabled = false;
  })
  .catch((e) => {
    $('ai-status').textContent = `The sketch model could not load: ${e.message}. Reload the page to try again.`;
  });
$('start').disabled = true;

$('bench').onclick = async () => {
  const x = rasterize(pad.empty ? [[[0, 0], [50, 50]], [[50, 0], [0, 50]]] : pad.strokes);
  $('bench').disabled = true;
  $('bench').textContent = 'Comparing…';
  hud.showBenchmark(await benchmark(x));
  $('bench').disabled = false;
  $('bench').textContent = 'Compare again';
};

// ---- sketch pad -----------------------------------------------------------------------------

const pad = createPad($('pad'), { onStrokesChanged: recognise });
$('clear').onclick = () => pad.clear();
addEventListener('keydown', (e) => {
  if (mode !== 'play') return;
  if (e.key === 'Escape') pad.clear();
  if ((e.ctrlKey || e.metaKey) && e.key === 'z') pad.undo();
});

async function recognise(strokes) {
  choice = null;
  kbFrom = null;
  ghostLine.visible = false;
  if (!strokes.length) return showGuesses(null);
  if (!aiReady) return;
  const x = rasterize(strokes);
  const res = await classify(x);
  if (pad.strokes !== strokes) return; // pad changed while we were thinking
  totals.drawings++;
  totals.ms += res.ms;
  hud.showInference(res.ms);
  refreshBackends();
  showGuesses(res.ranked.slice(0, 3));
}

function describe(r) {
  const key = interpret([r]).key;
  return key ? { key, html: `<b>${DRAWABLES[key].name}</b> <span>(${r.label})</span>` } : { key: 'decoy', html: `a ${r.label}` };
}

function showGuesses(top) {
  const list = $('guesses');
  if (!top) {
    list.innerHTML = '<li class="empty">The AI\'s guesses appear here.</li>';
    $('build-hint').textContent = '';
    return;
  }
  list.replaceChildren(
    ...top.map((r, i) => {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      const d = describe(r);
      btn.innerHTML = `<span class="what">${d.html}</span><span class="conf"><span style="transform:scaleX(${r.p})"></span></span>`;
      btn.setAttribute('aria-label', `${d.key === 'decoy' ? r.label : DRAWABLES[d.key].name}, ${Math.round(r.p * 100)} percent. Choose this.`);
      btn.onclick = () => select(top, i);
      const pct = document.createElement('span');
      pct.className = 'pct';
      pct.textContent = `${Math.round(r.p * 100)}%`;
      li.append(btn, pct);
      return li;
    }),
  );
  select(top, 0);
}

function select(top, i) {
  const r = top[i];
  const { key } = describe(r);
  choice = { key, label: r.label, p: r.p, strength: r.p >= SURE ? 1 : 0.5, strokes: pad.strokes.map((s) => s.map((p) => [...p])) };
  [...$('guesses').children].forEach((li, k) => li.classList.toggle('picked', k === i));
  const hint = $('build-hint');
  const cost = inkCost(key);
  if (key === 'decoy') {
    hint.innerHTML = `The AI sees a <strong>${r.label}</strong>. That won't stop water, but you can drop it in anyway (${cost} ink). Or draw again.`;
  } else {
    const d = DRAWABLES[key];
    const how = d.shape === 'line' ? 'Drag on the map' : 'Click the map';
    const unsure = choice.strength < 1 ? ` The AI is only ${Math.round(r.p * 100)}% sure, so it will be built wobbly at half strength.` : '';
    hint.innerHTML = `<strong>${how}</strong> to build it. ${d.does} ${cost} ink.${unsure}`;
  }
  if (g && g.ink < cost) hint.innerHTML += ' <strong>Wait for ink to refill.</strong>';
  $('scene').classList.toggle('placing', true);
  tutorialStep('recognised', choice);
}

// ---- placing on the map ---------------------------------------------------------------------

const ghost = new THREE.Mesh(new THREE.RingGeometry(0.9, 1.3, 32).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#f2c230', transparent: true, opacity: 0.85, depthTest: false }));
ghost.renderOrder = 5;
ghost.visible = false;
world.scene.add(ghost);
const ghostLine = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: '#f2c230', depthTest: false }));
ghostLine.renderOrder = 5;
world.scene.add(ghostLine);
let dragFrom = null;

const scene = $('scene');
scene.addEventListener('pointermove', (e) => {
  if (mode !== 'play' || !choice) return (ghost.visible = false);
  const p = pick(world, e.clientX, e.clientY);
  ghost.visible = !!p;
  if (p) ghost.position.set(p.x, p.y + 0.15, p.z);
  if (dragFrom && p) drawGhostLine(dragFrom, p);
});
scene.addEventListener('pointerdown', (e) => {
  if (mode !== 'play' || !choice || e.button > 0) return;
  const p = pick(world, e.clientX, e.clientY);
  if (!p) return;
  if (g.ink < inkCost(choice.key)) return hud.toast('Not enough ink yet. It refills every second.');
  scene.setPointerCapture(e.pointerId);
  dragFrom = p;
});
scene.addEventListener('pointerup', (e) => {
  if (!dragFrom) return;
  const a = dragFrom;
  dragFrom = null;
  ghostLine.visible = false;
  let b = pick(world, e.clientX, e.clientY) || a;
  const isLine = choice.key !== 'decoy' && DRAWABLES[choice.key].shape === 'line';
  if (isLine && Math.hypot(b.x - a.x, b.z - a.z) < 2) b = { x: a.x + 6, z: a.z, y: a.y }; // a click lays a short east-west line
  place(a, isLine ? b : null, e);
});

// keyboard placement: arrows move the ring (starting at the hospital), Enter places; lines take two Enters
let kbAt = null, kbFrom = null;
scene.addEventListener('keydown', (e) => {
  if (mode !== 'play' || !choice) return;
  const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (!d && e.key !== 'Enter' && e.key !== ' ') return;
  e.preventDefault();
  kbAt ||= { x: g.level.hospital.x, z: g.level.hospital.z };
  if (d) {
    kbAt = { x: Math.min(62, Math.max(1, kbAt.x + d[0])), z: Math.min(62, Math.max(1, kbAt.z + d[1])) };
  } else {
    if (g.ink < inkCost(choice.key)) return hud.toast('Not enough ink yet. It refills every second.');
    if (!ghost.visible) return showKbCursor(); // first show where it will go
    let p = { ...kbAt, y: groundAt(g.sim, kbAt.x, kbAt.z) };
    const isLine = choice.key !== 'decoy' && DRAWABLES[choice.key].shape === 'line';
    if (isLine && !kbFrom) return (kbFrom = p, hud.toast('Now move to where the line ends and press Enter.'));
    if (isLine && p.x === kbFrom.x && p.z === kbFrom.z) p = { ...p, x: Math.min(62, p.x + 6) }; // like a click: a short east-west line
    const at = toScreen(world, p.x, p.y, p.z);
    place(isLine ? kbFrom : p, isLine ? p : null, { clientX: at.x, clientY: at.y });
    kbFrom = null;
    ghostLine.visible = false;
    return;
  }
  showKbCursor();
});
function showKbCursor() {
  const y = groundAt(g.sim, kbAt.x, kbAt.z);
  ghost.visible = true;
  ghost.position.set(kbAt.x, y + 0.15, kbAt.z);
  if (kbFrom) drawGhostLine(kbFrom, { ...kbAt, y });
}

function drawGhostLine(a, b) {
  if (!choice || choice.key === 'decoy' || DRAWABLES[choice.key].shape !== 'line') return;
  const pts = lineCells(a, b).map((c) => new THREE.Vector3(c.x, groundAt(g.sim, c.x, c.z) + 0.3, c.z));
  ghostLine.geometry.setFromPoints(pts);
  ghostLine.visible = true;
}

function place(a, b, e) {
  const c = choice;
  const { mesh, note } = build(g, c.key, a, b, c.strength, c.strokes);
  const name = c.key === 'decoy' ? `Your ${c.label}` : DRAWABLES[c.key].name;
  hud.toast(`<b>${name}</b>: ${note}.`);
  flyInk(e.clientX, e.clientY, mesh);
  pad.clear();
  choice = null;
  kbFrom = null;
  ghost.visible = false;
  scene.classList.remove('placing');
  tutorialStep('placed');
}

// The drawing lifts off the notebook and lands where it was placed, then the 3D object grows out of it.
function flyInk(tx, ty, mesh) {
  const grow = () => {
    if (reduceMotion) return;
    const s = mesh.scale.clone();
    let t = 0;
    mesh.scale.multiplyScalar(0.3); // starts about the size the ink card lands at
    world.objects.push({
      update: (dt) => {
        if (t >= 1) return;
        t = Math.min(1, t + dt / 0.42);
        const k = 0.3 + 0.7 * (1 + 2.2 * (t - 1) ** 3 + 1.2 * (t - 1) ** 2); // ease-out-back from 0.3: a small overshoot then settle
        mesh.scale.set(s.x * k, s.y * k, s.z * k);
      },
    });
  };
  if (reduceMotion) return grow();
  const r = $('pad').getBoundingClientRect();
  const img = new Image();
  img.src = pad.snapshot();
  img.className = 'flight';
  Object.assign(img.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
  document.body.append(img);
  const dx = tx - (r.left + r.width / 2), dy = ty - (r.top + r.height / 2);
  img
    .animate(
      [
        { transform: 'translate(0,0) scale(1) rotate(-1.2deg)', opacity: 1 },
        { transform: `translate(${dx}px,${dy}px) scale(0.12) rotate(8deg)`, opacity: 0 },
      ],
      { duration: 340, easing: 'cubic-bezier(0.77, 0, 0.175, 1)' }, // moves across the screen: strong ease-in-out
    )
    .finished.then(() => img.remove());
  setTimeout(grow, 280);
}

// ---- tutorial (first ward only) -------------------------------------------------------------

function startTutorial() {
  tutorial = { step: 0, t: 0 };
  g.paused = true;
  $('coach').hidden = false;
  $('coach-text').innerHTML = 'Rain is about to fill this bowl of houses. Draw a <b>fence</b> on the notebook.';
}
function tutorialStep(what, c) {
  if (!tutorial) return;
  if (what === 'recognised' && tutorial.step === 0) {
    tutorial.step = 1;
    const how = c.key !== 'decoy' && DRAWABLES[c.key].shape === 'line' ? '<b>Drag on the map</b> between the water and the houses' : '<b>Click the map</b> to place it';
    $('coach-text').innerHTML = `The AI thinks it's a <b>${c.label}</b> (${Math.round(c.p * 100)}% sure). ${how}.`;
  } else if (what === 'placed') endTutorial('Here comes the storm. Keep the families and the hospital dry.');
}
function endTutorial(msg) {
  if (!tutorial) return;
  tutorial = null;
  g.paused = false;
  $('coach-text').textContent = msg;
  $('coach-skip').hidden = true;
  setTimeout(() => { $('coach').hidden = true; $('coach-skip').hidden = false; }, 3500);
}
$('coach-skip').onclick = () => endTutorial('Here comes the storm.');

// ---- game flow ------------------------------------------------------------------------------

const clouds = [];
const events = {
  director(ev) {
    if (ev.warn) {
      const w = ev.warn;
      hud.directorMsg(`<strong>Monsoon AI</strong> is aiming a cloudburst at ${w.target}: ${w.reason}.`);
      clouds.push(makeCloud(w));
    } else if (ev.land && !reduceMotion) world.flash = 0.6;
  },
  family(f, what) {
    if (what === 'stranded') hud.toast(`<b>${f.n} people are trapped</b> by water at their door. Send a boat, a ladder or a bridge.`);
    if (what === 'caught') hud.toast(`<b>${f.n} people waited too long.</b> Rescue teams will reach them after the storm.`);
  },
  over: (r) => setTimeout(() => showResult(r), 600),
};

function makeCloud(w) {
  const grp = new THREE.Group();
  const mat = new THREE.MeshLambertMaterial({ color: '#3a4650', transparent: true, opacity: 0.75, flatShading: true });
  for (let i = 0; i < 6; i++) {
    const s = new THREE.Mesh(new THREE.IcosahedronGeometry(1.2 + (i % 3) * 0.5, 0), mat);
    s.position.set(Math.cos(i * 2.1) * 2.2, (i % 2) * 0.8, Math.sin(i * 2.1) * 1.6);
    grp.add(s);
  }
  // a ring on the ground marks where the burst will land; the cloud sits high so it doesn't hide the houses
  const ring = new THREE.Mesh(new THREE.RingGeometry(w.r - 0.4, w.r, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#f2c230', transparent: true, opacity: 0.7, depthTest: false }));
  ring.position.set(0, groundAt(g.sim, w.x, w.z) + 0.3 - 22, 0);
  ring.renderOrder = 4;
  grp.add(ring);
  grp.position.set(w.x - 20, 22, w.z);
  world.scene.add(grp);
  return { grp, w, life: 3 + w.len };
}

function begin(i) {
  levelIndex = i;
  clouds.splice(0).forEach((c) => world.scene.remove(c.grp));
  hud.clearTags();
  g = startLevel(world, LEVELS[i], events);
  $('ward-name').textContent = LEVELS[i].name;
  pad.clear();
  hud.toast(LEVELS[i].blurb, 6000);
}

function play(i) {
  mode = 'play';
  kbAt = kbFrom = null;
  $('title').hidden = $('result').hidden = true;
  $('hud').hidden = false;
  world.resize();
  begin(i);
  pad.fit();
  if (i === 0 && !sessionStorage.getItem('dm-tutorial')) {
    try { sessionStorage.setItem('dm-tutorial', '1'); } catch { /* private mode: show it again next time */ }
    startTutorial();
  }
}

function showResult(r) {
  mode = 'result';
  hud.clearTags();
  idle = 0;
  totals.safe += r.safe;
  totals.total += r.total;
  totals.saved += r.saved;
  const last = levelIndex === LEVELS.length - 1;
  $('result-title').textContent =
    r.why === 'hospital' ? 'The hospital flooded' : r.safe === r.total ? `${r.level.name} came through` : `${r.safe} of ${r.total} people kept safe`;
  $('result-sub').textContent =
    r.why === 'hospital'
      ? 'Patients had to be moved out in the rain. Protect the hospital first: walls and drains upstream of it work best.'
      : last
        ? `Across all three wards you kept ${totals.safe} of ${totals.total} people safe and avoided about ${hud.rupees(totals.saved)} of damage.`
        : r.level.blurb;
  const avg = totals.drawings ? totals.ms / totals.drawings : 0;
  $('result-stats').innerHTML = [
    [`${r.safe} of ${r.total}`, 'people safe'],
    [hud.rupees(r.saved), `damage avoided (estimate; ${hud.rupees(r.baselineDamage)} if nobody acted)`],
    ...(totals.drawings ? [[`${avg.toFixed(1)} ms`, `per drawing, on ${ai.backends[ai.active]?.device || 'this computer'}`]] : []),
  ].map(([a, b]) => `<div class="stat"><strong>${a}</strong><span>${b}</span></div>`).join('');
  $('learned').innerHTML = r.used.length
    ? `<p><b>In the real city</b></p>${r.used.map((k) => `<p><b>${DRAWABLES[k].name}.</b> ${DRAWABLES[k].fact}</p>`).join('')}`
    : '<p>Next time, try drawing a fence in front of the houses, or a river to dig a drain.</p>';
  $('next').textContent = last ? 'Play again from the start' : `Next ward: ${LEVELS[levelIndex + 1].name}`;
  $('result').hidden = false;
  hud.drawChart(r.series, r.baseline, r.level.duration);
  $('next').focus();
}
$('next').onclick = () => {
  if (levelIndex === LEVELS.length - 1) {
    Object.assign(totals, { safe: 0, total: 0, saved: 0 });
    play(0);
  } else play(levelIndex + 1);
};
$('retry').onclick = () => play(levelIndex);
$('start').onclick = () => play(0);

function toTitle() {
  mode = 'title';
  tutorial = null;
  Object.assign(totals, { safe: 0, total: 0, saved: 0 });
  $('hud').hidden = $('result').hidden = $('coach').hidden = true;
  $('title').hidden = false;
  world.resize();
  begin(0);
  g.events = {}; // attract mode: the storm plays out silently behind the title
  try { sessionStorage.removeItem('dm-tutorial'); } catch { /* ignore */ }
}

for (const ev of ['pointerdown', 'keydown', 'pointermove']) addEventListener(ev, () => (idle = 0), { passive: true });

// ---- loop -----------------------------------------------------------------------------------

let last = performance.now(), slow = 0;
function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  // integrated GPUs: if we stay under ~40 fps for 3 s, render at 1x pixel ratio
  if (mode === 'play' && !document.hidden) slow = dt > 1 / 40 ? slow + dt : Math.max(0, slow - dt);
  if (slow > 3 && world.renderer.getPixelRatio() > 1) {
    world.renderer.setPixelRatio(1);
    world.resize();
  }
  idle += dt;
  if (mode === 'title' && g.over) begin(0), (g.events = {});
  update(g, dt);
  syncWater(world, g.sim, dt);
  if (mode === 'play') {
    hud.showStatus(g);
    for (const f of g.groups) {
      // every family carries a tag, so players always know who they are protecting
      const k = `fam${f.house.x},${f.house.z}`;
      const [text, cls] = {
        home: [`${f.n} people`, ''],
        stranded: [`Trapped, ${Math.ceil(f.wait)}s`, 'trapped'],
        safe: [`${f.n} safe`, 'safe'],
        caught: ['Waiting for rescue teams', 'caught'],
      }[f.state] || ['', ''];
      const el = hud.tag(k, text, cls);
      const p = toScreen(world, f.house.x + 1.5, groundAt(g.sim, f.house.x, f.house.z) + 4.2, f.house.z + 1.5);
      el.style.transform = `translate(${p.x}px, ${p.y}px) translate(-50%, -100%)`;
    }
    if (idle > IDLE_PLAY) toTitle();
  } else if (mode === 'result' && idle > IDLE_RESULT) toTitle();
  for (const c of clouds) {
    c.life -= dt;
    c.grp.position.x += (c.w.x - c.grp.position.x) * (1 - Math.exp(-dt * 4)); // eases in to a stop
    c.grp.visible = c.life > 0;
  }
  render(world, dt, mode === 'title' ? 0.7 : g.paused ? 0.25 : Math.min(1, g.sim.rain / 0.004));
  hud.tickPerf(dt);
  requestAnimationFrame(frame);
}

toTitle();
showGuesses(null);
requestAnimationFrame(frame);

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  navigator.serviceWorker
    .register(`${import.meta.env.BASE_URL}sw.js`)
    .then(() => navigator.serviceWorker.ready)
    .then((reg) => {
      // files fetched before the worker took over: hand them over so the next visit works offline
      const urls = performance.getEntriesByType('resource').map((r) => r.name).filter((u) => u.startsWith(location.origin));
      reg.active.postMessage({ cache: [location.pathname, ...urls] });
      $('offline').hidden = false;
    })
    .catch(() => {});
}

// dev-only handle for playtests and trailer capture (stripped from production builds)
if (import.meta.env.DEV) window.__dm = { world, get g() { return g; }, build: (...a) => build(g, ...a), play, update: (dt) => update(g, dt) };
