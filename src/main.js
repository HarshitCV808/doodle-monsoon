import { createWorld, render, syncWater, pick, toScreen, groundAt, THREE } from './world.js';
import { LEVELS, PRACTICE, ENDLESS, SURVIVE, wonWard } from './levels.js';
import { startSurvive, updateSurvive, aimCamera, attachInput, stopSurvive, lagging, SLIP, STAR_LINES, safeTarget, bearing } from './survive.js';
import { idx } from './sim.js';
import { startLevel, update, build, undoLast, UNDO_WINDOW, SUB_RING, inkCost, lineCells, jobStatus, liveGoals, clearFoam, COMBOS, INK, forecastText, SAFE, check, HOSP_ZONE, HOSP_R, hospitalWall, sideName } from './game.js';
import * as O from './objects.js';
import { createPad } from './pad.js';
import { rasterize } from './raster.js';
import { ai, initAI, classify, benchmark, ensureGPU, LOCAL } from './ai.js';
import { DRAWABLES, interpret, SURE } from './drawables.js';
import * as hud from './hud.js';
import { unlock, setRain, sfx, setMuted, isMuted, onMuteChange } from './audio.js';
import { createDiorama, spreadLabels } from './diorama.js';
import { tickLook, OLD, toon, outline, cloudGeometry } from './look.js';
import { nextLook } from './quality.js';
import { createSwipe, chooseGuess, mergeByTool } from './input.js';
import { sideOf, favouriteSide } from './director.js';
import { BADGES, newBadges } from './badges.js';
import { animatePerson } from './models.js';

const { $ } = hud;
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
// the two curves every animation uses; the same values as --ease-out / --ease-in-out in style.css
const EASE = { out: 'cubic-bezier(0.23, 1, 0.32, 1)', inOut: 'cubic-bezier(0.77, 0, 0.175, 1)' };
const IDLE_PLAY = 90, IDLE_RESULT = 45; // kiosk: back to the title when nobody touches it

const world = createWorld($('scene'));
document.documentElement.classList.toggle('style-old', OLD); // ?style=old: no grain either
const diorama = createDiorama(world.renderer, ['practice', 'koramangala', 'silkboard', 'bellandur', 'endless', 'survive']); // the title's 3D city
let g = null, levelIndex = 0, mode = 'title', choice = null, tutorial = null, idle = 0, aiReady = false;
const SECRET = LEVELS.length + 1; // the secret ward's index, after the endless storm
const levelAt = (i) => (i === SECRET ? SURVIVE : i < 0 ? PRACTICE : LEVELS[i] || ENDLESS); // -1 is the practice ward, 3 the endless storm
// one rule everywhere (result text, map stickers, 'next', unlocks): a ward is done with at least one star, any star
const wardWon = (id) => wonWard(store.get(`dm-stars-${id}`));
// winning the last ward opens both the endless storm and the secret ward
const wardsDone = () => wardWon(LEVELS.at(-1).id);
// dev only: ?dev=1&unlock=secret on localhost opens the secret ward without finishing Ward 3
const DEV = ['localhost', '127.0.0.1'].includes(location.hostname) && new URLSearchParams(location.search).get('dev') === '1';
const secretOpen = () => wardsDone() || (DEV && new URLSearchParams(location.search).get('unlock') === 'secret');
// no drawing in the secret ward, so no practice offer there
const firstTime = (i) => i >= 0 && i !== SECRET && !store.get('dm-practised');
const starText = (n) => '★'.repeat(n) + '☆'.repeat(3 - n);
// grammar for data we don't control: AI labels ('umbrella') and the bus ('Bus 500D is trapped')
const withA = (label) => (/^the /i.test(label) ? label : `${/^[aeiou]/i.test(label) ? 'an' : 'a'} ${label}`);
const isAre = (name) => (/^the /i.test(name) ? 'are' : 'is');
// UI motion through WAAPI: interruptible, and under reduced motion only the opacity part plays
const motion = (el, frames, ms) =>
  el.animate(reduceMotion ? frames.map(({ opacity }) => ({ opacity })) : frames, { duration: ms, easing: EASE.out, fill: 'none' });
const orList = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} or ${xs.at(-1)}` : xs[0]);
const toolNames = (keys) => keys.map((k) => DRAWABLES[k].name.toLowerCase());
const rescuersIn = (lv) => toolNames(lv.tools.filter((k) => DRAWABLES[k].rescue)).map((n) => `a ${n}`).join(' or ');
const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode: nothing is remembered */ } },
};
// old saves opened both after a lost Ward 3 (0 stars): lock them again, and replay the reveal when it is really won
if (!wardsDone()) try { localStorage.removeItem('dm-secret-seen'); } catch { /* private mode */ }
const totals = { drawings: 0, ms: 0 }, wardResults = {};

// ---- AI -------------------------------------------------------------------------------------

const refreshBackends = () => hud.renderBackends((k) => {
  if (k === 'gpu' && !ai.backends.gpu) return ensureGPU().then(() => (ai.backends.gpu && (ai.active = 'gpu'), refreshBackends())); // first use: load it
  ai.active = k;
  refreshBackends();
});
window.__dmStarted = true; // the loading page's 15 s "script never started" message stands down

// ---- loading page: the pencil drawing follows the download --------------------------------------
const FACTS = [
  "Bengaluru's old storm-water canals are called <i>rajakaluves</i>. Many have been built over, so the rain has nowhere to go.",
  "Bellandur is Bengaluru's biggest lake. Sewage in it whips up thick white foam that has blown onto nearby roads.",
  'In September 2022, people on the Outer Ring Road were carried to safety on tractors and boats after a night of heavy rain.',
  "Silk Board is one of the city's busiest junctions, and one of the first places to flood in a heavy downpour.",
  'Trees and rain gardens let water soak into the soil, so less of it runs down the roads into homes.',
];
// a new fact every 6 s, with a soft fade out and in
let factAt = 0;
const factTimer = setInterval(() => {
  factAt = (factAt + 1) % FACTS.length;
  motion($('boot-fact'), [{ opacity: 1 }, { opacity: 0 }], 250).finished.then(() => {
    $('boot-fact').innerHTML = `<b>Did you know?</b> ${FACTS[factAt]}`;
    motion($('boot-fact'), [{ opacity: 0 }, { opacity: 1 }], 350);
  }, () => {});
}, 6000);
const bootText = (t) => ($('boot-text').textContent = t);

// doodle while you wait: a little notebook on the loading page. Strokes work at once; the AI guesses as soon as it is
// ready. Touching it stops the automatic hand-off, so nobody is pulled away mid-drawing.
let bootTouched = false, bootAuto = 0;
const bootPad = createPad($('boot-pad'), { onStrokesChanged: bootGuess });
// anyone drawing, or about to (a touch or click anywhere on the card, a key), keeps the page until they press Enter the city
const bootStay = () => ((bootTouched = true), clearTimeout(bootAuto));
$('boot-pad').addEventListener('inkstart', bootStay);
$('boot').addEventListener('pointerdown', bootStay);
$('boot').addEventListener('keydown', bootStay);
$('boot-clear').onclick = () => bootPad.clear();
async function bootGuess(strokes) {
  const list = $('boot-guesses');
  if (!strokes.length) return void (list.innerHTML = '<li class="boot-wait">Draw anything you like.</li>');
  if (!aiReady) return void (list.innerHTML = '<li class="boot-wait">The AI is still waking up…</li>');
  let res;
  const n = strokes.length;
  try {
    res = await classify(rasterize(strokes));
  } catch {
    return void (list.innerHTML = '<li class="boot-wait">The AI could not read that one. Try again.</li>');
  }
  if (bootPad.strokes !== strokes || strokes.length !== n) return; // cleared or drawn on again meanwhile
  list.innerHTML = res.ranked.slice(0, 3).filter((r, k) => k === 0 || r.p >= 0.01).map((r) => { // a 0% guess is just noise
    const key = interpret([r]).key;
    return `<li><b>${key ? DRAWABLES[key].name : withA(r.label)}</b>${key ? ` (${r.label})` : ''}<span class="pct">${Math.round(r.p * 100)}%</span></li>`;
  }).join('');
}

let bootStep = -1, bootAsap = false;
// pressed while it loads: go straight in the moment the AI is ready, even if you were drawing
$('boot-asap').onclick = (e) => {
  bootAsap = !bootAsap;
  e.currentTarget.setAttribute('aria-pressed', bootAsap);
  e.currentTarget.textContent = bootAsap ? 'Entering when ready (tap to stay)' : "Enter as soon as it's ready";
};
initAI(refreshBackends, (p) => {
  $('boot').style.setProperty('--p', p);
  // the status is a live region: announce every 10%, not every 1%, so screen readers aren't flooded
  if (Math.floor(p * 10) !== bootStep) bootText(`Downloading the sketch AI… ${(bootStep = Math.floor(p * 10)) * 10}%`);
})
  .then(() => {
    aiReady = true;
    handOver(); // the engine and the model have finished downloading: now they can go into the offline cache
    $('boot').style.setProperty('--p', 1);
    $('boot').classList.add('ready');
    bootText('Ready');
    renderTitle();
    bootGuess(bootPad.strokes); // guess whatever was drawn while it loaded
    $('boot-go').hidden = false;
    $('boot-go').onclick = leaveBoot;
    if (bootAsap) return leaveBoot(); // 'Enter as soon as it's ready' was pressed while it loaded
    if (!bootTouched && !bootPad.strokes.length) bootAuto = setTimeout(leaveBoot, 2500); // nobody drawing: carry on by itself
  })
  .catch((e) => {
    bootText(`The sketch AI did not load: ${e.message}.`);
    const b = document.createElement('button');
    b.textContent = 'Reload and try again';
    b.onclick = () => location.reload();
    $('boot-text').after(b);
  });

// The title's one entrance, the first time it shows: the name is written in, then each how-to doodle draws itself.
function introTitle() {
  const card = document.querySelector('.title-card');
  const at = (el, frames, ms, delay) => el.animate(reduceMotion ? frames.map(({ opacity }) => ({ opacity: opacity ?? 1 })) : frames, { duration: ms, delay, easing: EASE.out, fill: 'backwards' });
  at(card.querySelector('h1'), [{ clipPath: 'inset(0 100% 0 0)', opacity: 1 }, { clipPath: 'inset(0 0 0 0)', opacity: 1 }], 900, 250);
  at(card.querySelector('.tagline'), [{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], 300, 900);
  at(card.querySelector('.lede'), [{ opacity: 0 }, { opacity: 1 }], 300, 1050);
  at(card.querySelector('.title-actions'), [{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], 300, 1150);
  // the map appears, then the ward cards are pinned on it one after another
  at(card.querySelector('.ward-pick'), [{ opacity: 0, transform: 'translateY(16px)' }, { opacity: 1, transform: 'none' }], 400, 800);
  at($('cloud-tags'), [{ opacity: 0 }, { opacity: 1 }], 400, 1000);
}

// The hand-off (about 1.2 s): the paper boat sails off to the right while the loading page zooms gently and fades into
// the same paper underneath, and the 3D island rises out of it. A click or key skips it; reduced motion crossfades.
function leaveBoot() {
  const boot = $('boot');
  if (!boot || boot.dataset.leaving) return;
  boot.dataset.leaving = '1';
  const hadFocus = boot.contains(document.activeElement); // e.g. on 'Enter the city', which is about to disappear
  clearInterval(factTimer);
  clearTimeout(bootAuto);
  boot.style.pointerEvents = 'none';
  const anims = reduceMotion ? [motion(boot, [{ opacity: 1 }, { opacity: 0 }], 400)] : [
    boot.querySelector('.boat').animate([{ transform: 'none' }, { transform: `translateX(${innerWidth}px) rotate(4deg)` }], { duration: 1000, easing: 'cubic-bezier(0.55, 0, 0.75, 0.3)', fill: 'forwards' }),
    boot.animate([{ opacity: 1, transform: 'scale(1)' }, { opacity: 0, transform: 'scale(1.06)' }], { duration: 1000, delay: 200, easing: EASE.inOut, fill: 'forwards' }),
  ];
  diorama.rise(reduceMotion);
  const done = () => {
    removeEventListener('pointerdown', skip, true);
    removeEventListener('keydown', skip, true);
    boot.remove();
    revealSecret();
    if (hadFocus) document.querySelector('.title-card h1').focus({ preventScroll: true }); // keyboard and screen-reader users land on the title
  };
  const skip = () => (anims.forEach((a) => a.finish()), diorama.rise(true));
  addEventListener('pointerdown', skip, true);
  addEventListener('keydown', skip, true);
  Promise.all(anims.map((a) => a.finished)).then(done, done);
  introTitle();
}

$('bench').onclick = async () => {
  const x = rasterize(pad.empty ? [[[0, 0], [50, 50]], [[50, 0], [0, 50]]] : pad.strokes);
  $('bench').disabled = true;
  $('bench').textContent = 'Comparing…';
  hud.showBenchmark(await benchmark(x));
  $('bench').disabled = false;
  $('bench').textContent = 'Compare again';
};

// ---- badges: earned on the result screen, collected on the title -------------------------------------------
const myBadges = () => { try { return JSON.parse(store.get('dm-badges')) || []; } catch { return []; } };
const LOCK = '<svg viewBox="0 0 16 16"><rect x="3" y="7" width="10" height="7" rx="1.5"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/></svg>';
const badgeChip = (b, have = true) => `<span class="badge${have ? '' : ' locked'}"><i aria-hidden="true">${have ? '★' : LOCK}</i><span><b>${b.name}</b>${have ? '' : `<small><span class="sr-only">Locked. </span>${b.how}</small>`}</span></span>`;
function awardBadges(r) {
  const have = myBadges(), got = newBadges(r, have);
  store.set('dm-badges', JSON.stringify([...have, ...got.map((b) => b.id)]));
  $('result-badges').innerHTML = got.map((b, k) => badgeChip(b).replace('class="badge"', `class="badge" style="--d:${700 + k * 120}ms"`)).join('');
  if (got.length) $('result-badges').insertAdjacentHTML('afterbegin', '<span class="sr-only">New badges: </span>');
  renderBadgeCount();
}
function renderBadgeCount() {
  $('badges-btn').querySelector('.lbl').textContent = `Badges ${myBadges().length}/${BADGES.length}`;
}
// the title's two pop-up panels float over the island (it stays put); one at a time, Esc or a click outside closes them
const PANELS = [['title-ai', 'ai-test'], ['title-badges', 'badges-btn']];
function closeTitlePanels(keep) {
  let closedOne = false;
  for (const [panel, btn] of PANELS) {
    if (panel === keep || $(panel).hidden) continue;
    $(panel).hidden = true;
    $(btn).setAttribute('aria-expanded', 'false');
    closedOne = true;
  }
  return closedOne;
}
addEventListener('pointerdown', (e) => mode === 'title' && !e.target.closest?.('#title-ai, #title-badges, #ai-test, #badges-btn') && closeTitlePanels());
// a visible way out of each panel (a click outside and Esc also close it)
const CLOSE_X = '<button class="panel-close" type="button" aria-label="Close"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg></button>';
for (const [panel, btn] of PANELS) $(panel).addEventListener('click', (e) => e.target.closest('.panel-close') && (closeTitlePanels(), $(btn).focus()));
$('badges-btn').onclick = () => {
  closeTitlePanels('title-badges');
  const shelf = $('title-badges'), open = shelf.hidden;
  $('badges-btn').setAttribute('aria-expanded', String(open));
  shelf.hidden = !open;
  if (!open) return;
  const have = myBadges();
  shelf.innerHTML = `${CLOSE_X}<h2>Your badges: ${have.length} of ${BADGES.length}</h2><ul>${BADGES.map((b) => `<li>${badgeChip(b, have.includes(b.id))}</li>`).join('')}</ul>`;
};
renderBadgeCount();

// The Intel showcase: the same sketch through every AI engine this laptop has, side by side.
// Used on every result screen and by the title's 'Test the AI' button.
async function showAIProof(box, sketch) {
  box.hidden = false;
  box.innerHTML = '<h2>Where your drawings ran</h2><div></div><p>Timing the sketch AI on this laptop…</p>';
  const n = 20, res = await benchmark(rasterize(sketch?.length ? sketch : [[[0, 0], [50, 50]], [[50, 0], [0, 50]]]), n);
  hud.showBenchmark(res, box.querySelector('div'), '#24324a');
  const missing = [
    ['gpu', 'Intel GPU (WebGPU)', 'not available in this browser'],
    ['openvino', 'OpenVINO', LOCAL ? 'start the OpenVINO server to add it' : 'run the OpenVINO server from the Windows download to add it'],
  ].filter(([k]) => !res[k]).map(([, name, why]) => `${name}: ${why}.`);
  box.querySelector('p').textContent = `The same sketch, ${n} times on each engine (middle time shown). No drawing ever leaves this computer.${missing.length ? ` ${missing.join(' ')}` : ''}`;
}
// 'Test the AI': draw anything and watch it guess live, with the time each guess took on this laptop; the speed
// test across engines is one button below, and times your own drawing
let tryPad = null;
function openTryAI(box) {
  box.hidden = false;
  if (tryPad) return;
  box.innerHTML = `${CLOSE_X}<h2>Draw anything: the AI guesses</h2>
    <div class="try-ai"><canvas id="try-pad" aria-label="Draw here with the mouse or your finger; the AI guesses what it is"></canvas>
    <div><ol id="try-guesses" aria-live="polite"><li class="muted">Try a fence, a river, a boat… or a cat.</li></ol>
    <p id="try-ms" class="try-ms"></p><button id="try-clear" class="ghost small" type="button">Clear</button></div></div>
    <button id="try-bench" class="ghost small" type="button">Time it on every engine</button><div id="try-proof"></div>`;
  tryPad = createPad($('try-pad'), { onStrokesChanged: tryGuess });
  $('try-clear').onclick = () => tryPad.clear();
  $('try-bench').onclick = () => showAIProof($('try-proof'), tryPad.strokes);
}
async function tryGuess(strokes) {
  const list = $('try-guesses');
  if (!strokes.length) return void ((list.innerHTML = '<li class="muted">Try a fence, a river, a boat… or a cat.</li>'), ($('try-ms').textContent = ''));
  const n = strokes.length, res = await classify(rasterize(strokes));
  if (tryPad.strokes !== strokes || strokes.length !== n) return; // cleared or drawn on again meanwhile
  list.innerHTML = res.ranked.slice(0, 3).map((r) => {
    const k = interpret([r]).key;
    return `<li><b>${r.label}</b>${k ? ` <span class="muted">→ ${DRAWABLES[k].name.toLowerCase()}</span>` : ''} <span class="pct">${Math.round(r.p * 100)}%</span></li>`;
  }).join('');
  $('try-ms').textContent = `${res.ms < 10 ? res.ms.toFixed(1) : Math.round(res.ms)} ms on ${ai.backends[res.backend].device}`;
}
$('ai-test').onclick = () => {
  closeTitlePanels('title-ai');
  const open = $('title-ai').hidden;
  $('ai-test').setAttribute('aria-expanded', String(open));
  if (!open) return void ($('title-ai').hidden = true);
  if (!aiReady) return void (($('title-ai').hidden = false), ($('title-ai').textContent = 'The sketch AI is still loading.'));
  openTryAI($('title-ai'));
};

// ---- camera orbit, shared by the trailer camera and the flood replay ----
let orbitR = 0, orbitH = 0, orbitA = 0;
function startOrbit() {
  world.resize(); // no notebook offset: the HUD is hidden
  const d = world.camera.position.clone().sub(world.target);
  [orbitR, orbitH, orbitA] = [Math.hypot(d.x, d.z), d.y * 0.75, Math.atan2(d.x, d.z)]; // a little lower than play: more cinematic
}
function orbit(dt) {
  if (!reduceMotion) orbitA += dt * 0.12;
  const c = world.camera, t = world.target;
  c.position.set(t.x + Math.sin(orbitA) * orbitR, orbitH, t.z + Math.cos(orbitA) * orbitR);
  c.lookAt(t);
}

// trailer camera: T hides the HUD and slowly circles the ward, for recording clean shots; T again brings it back
let trailer = false;
function setTrailer(on) {
  trailer = on;
  $('hud').hidden = on;
  if (on) startOrbit();
  else world.resize();
}
addEventListener('keydown', (e) => (e.key === 't' || e.key === 'T') && mode === 'play' && !e.ctrlKey && !e.metaKey && !e.altKey && setTrailer(!trailer));

// flood replay: the ward's water once a second, played back in ~10 s, with your builds appearing when you placed them
const DEPTH_STEP = 80; // stored as bytes in 1/80 m steps (up to 3.2 m): 4 KB a second, so even a long endless storm stays small
function record() {
  const s = Math.floor(g.sim.time);
  if (g.recAt === s) return;
  g.recAt = s;
  const w = new Uint8Array(g.sim.water.length);
  for (let i = 0; i < w.length; i++) w[i] = Math.min(255, Math.round(g.sim.water[i] * DEPTH_STEP));
  (g.rec ||= []).push(w);
}
let replay = null, subRing = null;
const DEMO_HINT = $('demo-caption').querySelector('small').textContent;
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
function startReplay() {
  if (!(g.rec?.length > 2)) return;
  replay = { t: 0, len: 10, final: g.sim.water.slice() };
  mode = 'replay';
  $('result').hidden = true;
  startOrbit();
  $('demo-caption').hidden = false;
  $('demo-caption').classList.add('replaying');
  $('demo-caption').querySelector('small').textContent = 'Press any key or tap to go back to the results';
}
function replayFrame(dt) {
  replay.t += dt;
  const last = g.rec.length - 1, k = Math.min(1, replay.t / replay.len) * last, i = Math.floor(k), f = k - i;
  const a = g.rec[i], b = g.rec[Math.min(i + 1, last)];
  for (let j = 0; j < a.length; j++) g.sim.water[j] = (a[j] + (b[j] - a[j]) * f) / DEPTH_STEP;
  for (const o of g.built) if (o.mesh) o.mesh.visible = o.at <= k;
  $('demo-caption').querySelector('span').textContent = `Flood replay: ${clock(k)} of ${clock(last)}`;
  if (replay.t > replay.len + 1.2) endReplay(); // hold the last frame a moment
}
function endReplay() {
  if (!replay) return;
  g.sim.water.set(replay.final);
  for (const o of g.built) if (o.mesh) o.mesh.visible = true;
  replay = null;
  mode = 'result';
  idle = 0;
  $('demo-caption').hidden = true;
  $('demo-caption').querySelector('small').textContent = DEMO_HINT;
  $('demo-caption').classList.remove('replaying');
  world.resize();
  $('result').hidden = false;
  $('result').scrollTop = 0; // open on the headline and stars, whatever was scrolled last time
  $('replay-btn').focus({ preventScroll: true });
}
$('replay-btn').onclick = startReplay;

// ---- the 30-second demo: Ward 1 plays itself, drawing on the notebook and building with the real AI ----------------
let demo = null;
// a tool's trace outline as strokes in notebook pixels, so the demo draws the same shape a player would trace
function traceStrokes(key) {
  setTrace(key, true);
  const box = $('pad').getBoundingClientRect().width, NS = 'http://www.w3.org/2000/svg';
  const at = (x, y) => [(0.06 + (x / 100) * 0.88) * box, (0.06 + (y / 100) * 0.88) * box];
  const out = [];
  for (const el of [...$('trace').children]) {
    if (el.tagName === 'circle') {
      const cx = +el.getAttribute('cx'), cy = +el.getAttribute('cy'), r = +el.getAttribute('r');
      out.push(Array.from({ length: 25 }, (_, k) => at(cx + r * Math.cos((k / 24) * 2 * Math.PI), cy + r * Math.sin((k / 24) * 2 * Math.PI))));
      continue;
    }
    for (const part of el.getAttribute('d').split(/(?=M)/)) {
      const p = document.createElementNS(NS, 'path');
      p.setAttribute('d', part.trim());
      $('trace').append(p);
      const len = p.getTotalLength(), n = Math.max(2, Math.round(len / 3));
      out.push(Array.from({ length: n + 1 }, (_, k) => { const q = p.getPointAtLength((len * k) / n); return at(q.x, q.y); }));
      p.remove();
    }
  }
  return out;
}
async function runDemo() {
  if (!aiReady || demo) return;
  const d = (demo = { stop: false });
  const live = () => demo === d && !d.stop;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (ok, ms) => { const t0 = performance.now(); while (live() && !ok() && performance.now() - t0 < ms) await wait(100); return live() && ok(); };
  const say = (text) => { $('demo-caption').hidden = false; $('demo-caption').querySelector('span').textContent = text; };
  // draw a tool on the notebook, let the AI name it, then build it on the map from a to b
  const build = async (key, a, b, text) => {
    say(text);
    if (!(await pad.play(traceStrokes(key), 1300, () => !live()))) return false;
    if (!(await until(() => choice?.key === key, 3000))) return false;
    await until(() => g.ink >= inkCost(key), 8000);
    await wait(900);
    if (!live()) return false;
    const y = (p) => ({ ...p, y: groundAt(g.sim, p.x, p.z) });
    const mid = b ? { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 } : a, at = toScreen(world, mid.x, groundAt(g.sim, mid.x, mid.z), mid.z);
    place(y(a), b ? y(b) : null, { clientX: at.x, clientY: at.y });
    await wait(1600);
    return live();
  };
  await new Promise((r) => turnPage('Demo: Koramangala 6th Block', () => (play(0), r())));
  await wait(700);
  const ok =
    (await build('drain', { x: 38, z: 32 }, { x: 51, z: 32 }, 'The power substation sits in a bowl. Draw a river: the AI turns it into a storm drain to the canal.')) &&
    (await build('wall', { x: 36, z: 35 }, { x: 48, z: 35 }, 'Draw a fence: sandbags keep the water away from the hospital.'));
  if (ok) {
    say('Rain is filling the low park. Watch the families…');
    if (!(await until(() => g.groups.some((f) => f.state === 'stranded'), 9000)) && live()) {
      // nobody trapped yet: a cloudburst over the lowest house shows the rescue (the first one could sit high and dry)
      const h = g.groups.filter((f) => f.state === 'home' && f.house.kind !== 'bus').map((f) => f.house).sort((a, b) => groundAt(g.sim, a.x, a.z) - groundAt(g.sim, b.x, b.z))[0] || g.groups[0].house;
      burst({ x: h.x, z: h.z, r: 4, rate: 0.1, len: 8 });
      // wait in storm time, not clock time: a slow laptop runs the storm below real time (the water needs ~8-15 s)
      const t0 = g.sim.time;
      await until(() => g.groups.some((f) => f.state === 'stranded') || g.sim.time > t0 + 20, 60000);
    }
    const f = g.groups.find((x) => x.state === 'stranded');
    if (f && live()) await build('ladder', { x: f.house.x + 2, z: f.house.z + 1 }, null, `${f.house.family} are trapped. Draw a ladder: they climb to the roof.`);
    if (live()) {
      say("That's Doodle Monsoon: draw it, the AI on this laptop builds it, the rain tests it. Your turn!");
      await wait(3500);
    }
  }
  if (demo === d && !d.stop) endDemo(false);
}
// Esc or 'Exit demo' goes back to the title; any other key or a tap starts Ward 1 afresh for the player, from its
// intro (not the demo's half-built ward)
function endDemo(takeOver) {
  if (!demo) return;
  demo.stop = true;
  demo = null;
  $('demo-caption').hidden = true;
  pad.clear();
  turnPage(takeOver ? g.level.name : 'Doodle Monsoon', takeOver ? () => play(0) : toTitle);
}
for (const ev of ['pointerdown', 'keydown'])
  addEventListener(ev, (e) => {
    if (!e.isTrusted || !(demo || replay)) return;
    if (replay) return endReplay();
    if (e.type === 'keydown' && (e.ctrlKey || e.metaKey || e.altKey || /^(Shift|Control|Alt|Meta|F\d+)$/.test(e.key))) return; // browser shortcuts (F11, reload) still work
    e.preventDefault();
    e.stopPropagation(); // the same key or tap must not also draw, build or open a menu in the fresh ward
    endDemo(!(e.key === 'Escape' || e.target.closest?.('#demo-exit')));
  }, { capture: true });
$('demo').onclick = runDemo;

// ---- sketch pad -----------------------------------------------------------------------------

const pad = createPad($('pad'), { onStrokesChanged: recognise, onLeave: (e) => startDrag(e, true) });
$('clear').onclick = () => pad.clear();
// A phone folds the notebook to one bar while you place what you drew, so the map gets the screen. Not at once: the AI
// names a drawing after every stroke, so it waits until you have stopped drawing for 1.5 s. 'Draw more' unfolds it.
let foldTimer = 0;
const unfold = () => (clearTimeout(foldTimer), document.body.classList.remove('folded'));
const foldSoon = () => (unfold(), (foldTimer = setTimeout(foldNow, 1500)));
const foldNow = () => (clearTimeout(foldTimer), document.body.classList.add('folded'));
// the sheet only folds on an upright phone (the CSS for .folded sits under the same media query)
const upright = matchMedia('(max-aspect-ratio: 9 / 10)');
$('pad').addEventListener('inkstart', unfold);
$('unfold').onclick = unfold;
// undo the last build: the map goes back and the ink comes back (not in the practice or the demo, whose steps expect each build)
function undoBuild() {
  if (mode !== 'play' || tutorial || demo) return;
  const r = undoLast(g);
  if (!r.ok) return hud.toast(r.why);
  sfx.build();
  hud.toast(`<b>${r.key === 'decoy' ? 'Your doodle' : DRAWABLES[r.key].name}</b> taken back. Its ink is back too.`);
}
$('undo-build').onclick = undoBuild;
// sound: starts on the first click or key press (browser rule), muted state remembered
for (const ev of ['pointerdown', 'keydown']) addEventListener(ev, unlock, { capture: true });
onMuteChange((m) => {
  $('mute').setAttribute('aria-pressed', String(m));
  $('mute-title').setAttribute('aria-pressed', String(m));
  $('mute-title').querySelector('.lbl').textContent = m ? 'Sound off' : 'Sound on';
});
$('mute').onclick = $('mute-title').onclick = () => setMuted(!isMuted());
let lastScratch = 0;
$('pad').addEventListener('pointermove', (e) => {
  if (e.buttons && performance.now() - lastScratch > 70) (lastScratch = performance.now()), sfx.pencil();
});

addEventListener('keydown', (e) => {
  if ((e.key === 'm' || e.key === 'M') && !e.ctrlKey && !e.metaKey && !e.target.closest?.('input, textarea')) setMuted(!isMuted());
  if (e.key === 'Escape' && !closed($('enter'))) return closeEnter();
  if (e.key === 'Escape' && mode === 'title') {
    const from = PANELS.find(([panel]) => !$(panel).hidden && $(panel).contains(document.activeElement));
    if (closeTitlePanels()) return from && $(from[1]).focus(); // focus goes back to the button that opened it
  }
  if (e.key === 'Escape' && titleUp() && picked >= 0) return deselect();
  if (e.key === 'Escape' && mode === 'play' && !paused && cancelLine()) return; // Esc first drops a half-placed line
  if (e.key === 'Escape' && (mode === 'play' || mode === 'survive' || paused)) return paused ? resume() : pause();
  if (mode !== 'play' || paused) return;
  if (!e.ctrlKey && !e.metaKey && !e.altKey && !e.target.closest?.('input, textarea')) {
    if (e.key === 'q' || e.key === 'Q') turnBy(Math.PI / 4);
    if (e.key === 'e' || e.key === 'E') turnBy(-Math.PI / 4);
    if (e.key === '+' || e.key === '=') zoomAt(world.view.zoom * 1.25);
    if (e.key === '-' || e.key === '_') zoomAt(world.view.zoom / 1.25);
    if (e.key === '0') resetView();
  }
  if (e.key === 'Delete' || e.key === 'Backspace') pad.clear();
  if ((e.ctrlKey || e.metaKey) && e.key === 'z') pad.empty ? undoBuild() : pad.undo();
});

// ---- pause menu -----------------------------------------------------------------------------

let paused = false, wasPaused = false, focusBefore = null;
function pause() {
  if ((mode !== 'play' && mode !== 'survive') || paused || g.over) return;
  paused = true;
  $('hud').inert = true; // a real modal: Tab can't reach the notebook behind it
  wasPaused = g.paused; // the tutorial and the countdown pause the storm too; put back what they had
  g.paused = true;
  focusBefore = document.activeElement;
  $('pause').classList.toggle('survive', mode === 'survive'); // its own controls, not the notebook's
  $('practice-done').hidden = tutorial?.step !== 'free'; // free practice: the way on to the first real ward
  $('pause').hidden = false;
  motion($('pause'), [{ opacity: 0 }, { opacity: 1 }], 180);
  motion($('pause').firstElementChild, [{ opacity: 0, transform: 'translateY(12px) scale(0.97)' }, { opacity: 1, transform: 'none' }], 240);
  ($('practice-done').hidden ? $('resume') : $('practice-done')).focus();
}
function closePause() {
  paused = false;
  $('hud').inert = false;
  if ($('pause').hidden) return;
  // leave faster than it arrived; the click already happened, so this only fades away
  motion($('pause'), [{ opacity: 1 }, { opacity: 0 }], 140).finished.then(() => !paused && ($('pause').hidden = true), () => {});
}
function resume() {
  if (!paused) return;
  closePause();
  g.paused = wasPaused;
  focusBefore?.focus?.();
}
$('pause-btn').onclick = pause;
$('resume').onclick = resume;
$('restart').onclick = () => (closePause(), go(levelIndex));
$('practice-done').onclick = () => (closePause(), endTutorial());
$('quit').onclick = () => (closePause(), turnPage('Doodle Monsoon', toTitle));

// shapes to trace over, one per tool: what to draw, and a faint outline of it (viewBox 0 0 100 100)
const TRACE = {
  wall: ['fence', '<path d="M8 40 H92 M8 62 H92 M18 26 V76 M39 26 V76 M60 26 V76 M81 26 V76"/>'],
  drain: ['river', '<path d="M6 58 C20 34 34 80 50 56 S80 32 94 56"/>'],
  boat: ['boat', '<path d="M12 64 H88 L74 82 H26 Z M50 64 V16 L78 56 H50"/>'],
  ladder: ['ladder', '<path d="M34 8 V92 M66 8 V92 M34 22 H66 M34 40 H66 M34 58 H66 M34 76 H66"/>'],
  tree: ['tree', '<circle cx="50" cy="38" r="26"/><path d="M50 64 V92 M42 92 H58"/>'],
  pump: ['bucket', '<path d="M26 36 H74 L66 88 H34 Z M26 36 Q50 6 74 36"/>'],
  bridge: ['bridge', '<path d="M6 46 H94 M14 46 Q50 8 86 46 M14 46 V82 M86 46 V82 M32 46 V30 M50 46 V24 M68 46 V30"/>'],
  garden: ['flower', '<circle cx="50" cy="34" r="7"/><circle cx="50" cy="19" r="8"/><circle cx="64" cy="29" r="8"/><circle cx="59" cy="46" r="8"/><circle cx="41" cy="46" r="8"/><circle cx="36" cy="29" r="8"/><path d="M50 54 V92 M50 74 Q62 64 68 72"/>'],
};
let trace = null;
function setTrace(key, force) {
  trace = force ? key : key === trace ? null : key;
  $('trace').innerHTML = trace ? TRACE[trace][1] : '';
  [...$('trace-bar').children].forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.key === trace)));
}
function renderTraceBar(tools) {
  $('trace-bar').replaceChildren(
    ...tools.map((k) => {
      const b = Object.assign(document.createElement('button'), { type: 'button', textContent: TRACE[k][0], onclick: () => setTrace(k) });
      b.dataset.key = k;
      return b;
    }),
  );
  setTrace(null, true);
}

let lastSketch = null; // the player's last drawing: the benchmark times a real one
async function recognise(strokes) {
  choice = null;
  kbFrom = lineFrom = null;
  hidePreview();
  $('scene').classList.remove('placing'); // nothing to place until the AI names the new drawing
  unfold();
  if (!strokes.length) return showGuesses(null);
  if (!aiReady || !g?.level?.tools) return; // no drawing ward yet (still loading, or the on-foot ward)
  const x = rasterize(strokes);
  lastSketch = strokes.map((st) => st.map((p) => [...p]));
  const n = strokes.length, res = await classify(x);
  if (pad.strokes !== strokes || strokes.length !== n || !g?.level?.tools) return; // cleared or drawn on again while we were thinking, or the ward was left
  totals.drawings++;
  totals.ms += res.ms;
  hud.showInference(res.ms);
  refreshBackends();
  // forgiving: while you trace a tool, it wins if the AI lists it anywhere near the top
  // a tool from a later ward is left out of the list: naming it here only to say "locked" confused players
  const ranked = mergeByTool(res.ranked.filter((r) => { const k = interpret([r]).key; return !k || !unlocksAt(k); }), (r) => interpret([r]).key);
  let top = ranked.slice(0, 3);
  const traced = trace && ranked.slice(0, 8).find((r) => interpret([r]).key === trace);
  if (traced && !top.includes(traced)) top = [traced, ...top.slice(0, 2)];
  showGuesses(top, traced ? top.indexOf(traced) : -1);
}

// a tool from a later ward: recognised and named, but it can't be built here yet
const unlocksAt = (key) => (key !== 'decoy' && !g.level.tools.includes(key) ? LEVELS.find((l) => l.tools.includes(key)) : null);

function describe(r) {
  const key = interpret([r]).key;
  if (!key) return { key: 'decoy', html: `${withA(r.label)} <span>(won't help)</span>` };
  const later = unlocksAt(key);
  return { key, later, html: `<b>${DRAWABLES[key].name}</b> <span>(${later ? 'locked' : r.label})</span>` };
}

function showGuesses(top, prefer = -1) {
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
      // a phone shows the short name ('Wall 97%'); the full one stays for screen readers and wider screens
      const short = d.key === 'decoy' ? r.label : DRAWABLES[d.key].name === 'Footbridge' ? 'Bridge' : DRAWABLES[d.key].name.split(' ').at(-1);
      btn.innerHTML = `<span class="what"><span class="long">${d.html}</span><span class="short" aria-hidden="true">${short[0].toUpperCase() + short.slice(1)}</span></span><span class="conf"><span style="transform:scaleX(${r.p})"></span></span>`;
      btn.title = d.key === 'decoy' ? r.label : `${DRAWABLES[d.key].name} (${d.later ? `unlocks at ${d.later.name}` : r.label})`; // the row may be cut off
      btn.setAttribute('aria-label', `${d.key === 'decoy' ? r.label : DRAWABLES[d.key].name}, ${Math.round(r.p * 100)} percent. Choose this.`);
      btn.onclick = () => (select(top, i), choice && foldNow()); // picking a guess yourself means "now place it": fold at once
      const pct = document.createElement('span');
      pct.className = 'pct';
      pct.textContent = `${Math.round(r.p * 100)}%`;
      li.append(btn, pct);
      return li;
    }),
  );
  // the picking rule lives in input.js (and is tested there)
  select(top, chooseGuess(top, { traced: prefer, sure: SURE, info: (r) => { const d = describe(r); return { usable: d.key !== 'decoy' && !d.later, later: !!d.later }; } }));
}

function select(top, i) {
  const r = top[i];
  const { key, later } = describe(r);
  [...$('guesses').children].forEach((li, k) => li.classList.toggle('picked', k === i));
  if (later) {
    choice = null;
    $('build-hint').innerHTML = `<strong>${DRAWABLES[key].name}s unlock at ${later.name}.</strong> Here you have: ${toolNames(g.level.tools).join(', ')}. Draw one of those.`;
    $('scene').classList.remove('placing');
    return tutorialStep('recognised', { key, label: r.label, p: r.p });
  }
  const want = tutorialWants();
  if (want && key !== want) {
    // the tutorial teaches one tool per step; anything else waits for free play after it
    choice = null;
    $('build-hint').innerHTML = want === 'none' ? '<strong>Watch the water for a moment.</strong> The next step tells you what to draw.' : `<strong>This step needs ${withA(DRAWABLES[want].name.toLowerCase())}.</strong> Every other tool opens after ${intro ? 'this step' : 'the practice'}.`;
    $('scene').classList.remove('placing');
    return tutorialStep('recognised', { key, label: r.label, p: r.p });
  }
  // a traced shape is built at full strength: the outline did the job a steady hand would
  choice = { key, label: r.label, p: r.p, strength: r.p >= SURE || key === trace ? 1 : 0.5, strokes: pad.strokes.map((s) => s.map((p) => [...p])) };
  const hint = $('build-hint');
  const cost = inkCost(key);
  if (key === 'decoy') {
    // the AI only knows 30 things, so a scribble still gets its closest guess: say plainly that this one won't help
    hint.innerHTML = `<strong>Not a flood tool.</strong> The AI thinks this is ${withA(r.label)}${r.p < SURE ? ` (only ${Math.round(r.p * 100)}% sure)` : ''}. It would just float on the water. Draw ${orList(toolNames(g.level.tools).map(withA))} instead, or drop it in for fun (${cost} ink).`;
  } else {
    const d = DRAWABLES[key];
    const how = hud.tapWords(d.shape === 'line' ? LINE_HOW : 'Drag your drawing onto the map');
    const unsure = choice.strength < 1 ? ` <strong>Only ${Math.round(r.p * 100)}% sure:</strong> it will be built wobbly at half strength. Redraw it more clearly for a solid one.` : '';
    hint.innerHTML = `<strong>${how}</strong> to build it. ${d.does} ${cost} ink.${unsure}`;
  }
  if (g && g.ink < cost) hint.innerHTML += ' <strong>Wait for ink to refill.</strong>';
  $('scene').classList.toggle('placing', true);
  foldSoon();
  tutorialStep('recognised', choice);
}

// ---- placing on the map ---------------------------------------------------------------------

// ---- the placing preview: before a click spends ink, a ghost shows where the tool goes, what it reaches, and in green
// or red whether it will work there (game.js check), with the reason in one line beside it -----------------------
const OK_COL = new THREE.Color('#2fbf5f'), BAD_COL = new THREE.Color('#e5484d');
const flat = (geo) => geo.rotateX(-Math.PI / 2);
const overlay = (geo, opacity, order) => Object.assign(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: OK_COL, transparent: true, opacity, depthTest: false, depthWrite: false })), { renderOrder: order, frustumCulled: false });
// the cursor ring with a dark ink edge (readable on grass, road and water), and the tool's reach as a soft disc
const ghost = overlay(flat(new THREE.RingGeometry(0.8, 1.2, 40)), 1, 7);
ghost.add(Object.assign(new THREE.Mesh(flat(new THREE.RingGeometry(1.2, 1.45, 40)), new THREE.MeshBasicMaterial({ color: '#1f2a44', depthTest: false })), { renderOrder: 6 }));
const reach = overlay(flat(new THREE.CircleGeometry(1, 48)), 0.22, 4), reachEdge = overlay(flat(new THREE.RingGeometry(0.96, 1, 64)), 0.9, 5);
ghost.visible = reach.visible = reachEdge.visible = false;
world.scene.add(ghost, reach, reachEdge);
const REACH = { ladder: 5, pump: 2.5, garden: 3, tree: 3, boat: 4, decoy: 1 }; // m: how far each one works (game.js)
// a line's cells, one flat tile each: exactly the cells the wall, drain or footbridge will take
const GHOST_MAX = 128, tileAt = new THREE.Object3D();
const ghostLine = new THREE.InstancedMesh(flat(new THREE.PlaneGeometry(0.9, 0.9)), new THREE.MeshBasicMaterial({ color: OK_COL, transparent: true, opacity: 0.8, depthTest: false, depthWrite: false }), GHOST_MAX);
ghostLine.frustumCulled = false;
ghostLine.renderOrder = 5;
ghostLine.visible = false;
// a drain's flow arrow (towards its lower end) and a boat's route (to who it will fetch)
const flowArrow = overlay(new THREE.ConeGeometry(0.7, 1.8, 12).rotateZ(-Math.PI / 2), 0.95, 8);
const routePos = new THREE.BufferAttribute(new Float32Array(6), 3);
const routeLine = new THREE.Line(new THREE.BufferGeometry().setAttribute('position', routePos), new THREE.LineDashedMaterial({ color: '#f3f6f2', dashSize: 0.8, gapSize: 0.5, depthTest: false }));
routeLine.frustumCulled = false;
routeLine.renderOrder = 8;
const snapPos = new THREE.BufferAttribute(new Float32Array(6), 3);
const snapLine = new THREE.Line(new THREE.BufferGeometry().setAttribute('position', snapPos), new THREE.LineDashedMaterial({ color: '#1f2a44', dashSize: 0.35, gapSize: 0.35, depthTest: false }));
snapLine.frustumCulled = false;
snapLine.renderOrder = 8;
flowArrow.visible = routeLine.visible = snapLine.visible = false;
world.scene.add(ghostLine, flowArrow, routeLine, snapLine);
// the hospital side the water comes from (shown while it floods), and the zone where a wall guards that side
const zone = overlay(flat(new THREE.RingGeometry(HOSP_ZONE[0], HOSP_ZONE[1], 32, 1, -Math.PI / 2, Math.PI)), 0.16, 3);
const zoneEdge = overlay(flat(new THREE.RingGeometry(HOSP_R - 0.35, HOSP_R + 0.35, 32, 1, -Math.PI / 2, Math.PI)), 0.85, 4);
zone.material.color.set('#f2c230');
zoneEdge.material.color.set('#e5484d');
zone.visible = zoneEdge.visible = false;
world.scene.add(zone, zoneEdge);
// the tool itself, see-through, at its real size
let ghostModel = null, ghostKey = null;
function modelFor(key) {
  if (ghostKey === key) return ghostModel;
  if (ghostModel) world.scene.remove(ghostModel);
  ghostKey = key;
  const make = { tree: O.treeMesh, garden: () => O.gardenMesh(3), pump: O.pumpMesh, ladder: () => O.ladderMesh(2.5), boat: O.boatMesh }[key];
  ghostModel = make ? make() : null;
  ghostModel?.traverse((m) => {
    if (!m.material) return;
    m.material = m.material.clone(); // the built ones keep their solid colours
    Object.assign(m.material, { transparent: true, opacity: 0.55, depthWrite: false });
    m.renderOrder = 6;
  });
  if (ghostModel) world.scene.add(ghostModel);
  return ghostModel;
}
const whyTag = Object.assign(document.createElement('div'), { className: 'place-why' });
whyTag.setAttribute('aria-live', 'polite');
whyTag.hidden = true;
const lineLen = Object.assign(document.createElement('div'), { className: 'line-len' });
lineLen.hidden = true;
$('labels').append(lineLen, whyTag);
let shown = null; // the last preview: { ok, why, a, b, ... } from check(), in map cells
function hideLine() {
  ghostLine.visible = flowArrow.visible = routeLine.visible = snapLine.visible = false;
  lineLen.hidden = true;
}
function hidePreview() {
  hideLine();
  ghost.visible = reach.visible = reachEdge.visible = false;
  if (ghostModel) ghostModel.visible = false;
  whyTag.hidden = true;
  shown = null;
}
const yAt = (p) => groundAt(g.sim, p.x, p.z);
// p: the map point under the pointer (or the keyboard ring); from: a line's start, if one is set. sx, sy: where the
// pointer is on screen, for the reason tag (above a finger, so the finger never hides it)
function preview(p, from, sx, sy, lift = 26) {
  if (!choice || !p) return hidePreview();
  const key = choice.key, line = isLineTool();
  let c = check(g, key, from || p, from ? p : null);
  // a bad spot shows where it would really go: the ghost there in green, a dotted line to it, and the reason
  const near = !c.ok && key !== 'decoy' && (!line || from) ? snapFor(key, from || p, from ? p : null) : null;
  if (near) {
    c = { ...near[2], a: near[0], b: near[1], snapped: true };
    if (lastSnap?.key !== key || lastSnap.x !== near[0].x || lastSnap.z !== near[0].z) lastSnap = { key, x: near[0].x, z: near[0].z, t: performance.now() };
  }
  shown = c;
  const col = c.ok ? OK_COL : BAD_COL;
  for (const m of [ghost, reach, reachEdge, ghostLine, flowArrow]) m.material.color.copy(col);
  const at = c.a && !line ? c.a : p;
  ghost.visible = true;
  ghost.position.set(at.x, yAt(at) + 0.2, at.z);
  const r = REACH[key];
  reach.visible = reachEdge.visible = !!r;
  if (r) for (const m of [reach, reachEdge]) (m.position.set(at.x, yAt(at) + 0.15, at.z), m.scale.setScalar(r));
  const model = line ? null : modelFor(key);
  if (model) (model.visible = true), model.position.set(at.x, yAt(at), at.z);
  if (line && (from || c.arc)) drawGhostLine(c);
  else hideLine();
  if (key === 'boat' && c.job) {
    const t = c.job.house || c.job;
    routePos.setXYZ(0, at.x, yAt(at) + 0.4, at.z);
    routePos.setXYZ(1, t.x, yAt(t) + 0.4, t.z);
    routePos.needsUpdate = true;
    routeLine.computeLineDistances();
    routeLine.visible = true;
  }
  whyTag.className = `place-why ${c.ok ? 'ok' : 'bad'}`;
  // a hospital wall's length and ink go in the verdict: one tag, not two, over the flashing sign
  const len = c.arc && !lineLen.hidden ? ` (${lineLen.textContent})` : '';
  if (c.arc) lineLen.hidden = true;
  if (c.snapped) {
    // from the pointer (a line's middle) to where it goes
    const o = from ? { x: (from.x + p.x) / 2, z: (from.z + p.z) / 2 } : p, t = line && c.b ? { x: (c.a.x + c.b.x) / 2, z: (c.a.z + c.b.z) / 2 } : at;
    snapPos.setXYZ(0, o.x, yAt(o) + 0.3, o.z);
    snapPos.setXYZ(1, t.x, yAt(t) + 0.3, t.z);
    snapPos.needsUpdate = true;
    snapLine.computeLineDistances();
    snapLine.visible = true;
  }
  const why = c.snapped ? `Goes to the green spot: ${c.why || 'it works there'}` : c.why;
  whyTag.textContent = why ? `${c.ok ? '✓' : '✗'} ${why[0].toUpperCase()}${why.slice(1)}${len}` : '';
  whyTag.hidden = !why;
  // kept on the map: below the status bar and the buttons, inside the sides
  const f = world.free || { left: 0, top: 0, right: innerWidth }, w = whyTag.offsetWidth / 2;
  // no room above (a phone's tall status bar): under the drop point instead, never pushed down onto the drawing
  const h = whyTag.offsetHeight, tx = Math.min(f.right - w - 4, Math.max(f.left + w + 4, sx)), ty = sy - lift >= f.top + h + 6 ? sy - lift : sy + 16 + h;
  whyTag.style.transform = `translate(${tx}px, ${ty}px) translate(-50%, -100%)`;
}
// suggested spots: soft rings where the picked tool would help most. A click or tap on one (or Enter) places it there.
const marks = Array.from({ length: 4 }, () => {
  const m = overlay(flat(new THREE.RingGeometry(1.5, 2.1, 40)), 0.55, 4);
  m.material.color.set('#f3f6f2');
  m.visible = false;
  world.scene.add(m);
  return m;
});
function suggestions(key) {
  const hp = g.level.hospital, s = g.level.substation, out = [];
  const trapped = g.groups.filter((f) => f.state === 'stranded' || f.state === 'rising').sort((a, b) => a.wait - b.wait);
  if (key === 'wall' && hp && g.inflow) {
    const a = Math.atan2(g.inflow.z - hp.z, g.inflow.x - hp.x);
    out.push({ x: Math.round(hp.x + Math.cos(a) * HOSP_R), z: Math.round(hp.z + Math.sin(a) * HOSP_R) });
  }
  if (key === 'drain' && s && !g.powerCut && !g.built.some((o) => o.guards)) out.push({ x: s.x, z: s.z });
  if (key === 'ladder') for (const f of trapped) if (f.state === 'stranded' && f.house.kind !== 'bus') out.push({ x: f.house.x, z: f.house.z });
  if (key === 'boat') {
    for (const f of trapped) out.push({ x: f.house.x, z: f.house.z });
    if (!out.length) for (const t of g.towers) if (!t.done) out.push({ x: t.x, z: t.z });
  }
  if (key === 'bridge' && g.flooded?.length) { const c = g.route[g.flooded[0]]; if (c) out.push({ x: c.x, z: c.z }); }
  if ((key === 'pump' || key === 'garden') && g.inflow) out.push({ x: g.inflow.x, z: g.inflow.z });
  return out.slice(0, marks.length);
}
let markAt = [];
function showMarks(t) {
  markAt = mode === 'play' && choice && choice.key !== 'decoy' && !g.over ? suggestions(choice.key) : [];
  marks.forEach((m, k) => {
    const p = markAt[k];
    m.visible = !!p;
    if (!p) return;
    m.position.set(p.x, groundAt(g.sim, p.x, p.z) + 0.12, p.z);
    m.scale.setScalar(reduceMotion ? 1 : 1 + 0.12 * Math.sin(t * 4));
  });
}
const markNear = (e) => markAt.find((p) => { const s = toScreen(world, p.x, groundAt(g.sim, p.x, p.z), p.z); return Math.hypot(s.x - e.clientX, s.y - e.clientY) < 34; });

// lines (walls, drains, bridges) are built from a start to an end: drag, or click the start and then the end.
// lineFrom: the start, after the first click. dragFrom: where the pointer went down. lastPick: the last map point
// under the pointer while it is down, used when it is released off the map (over the notebook, off the canvas).
let dragFrom = null, lineFrom = null, lastPick = null, secondClick = false;
const isLineTool = () => !!choice && choice.key !== 'decoy' && DRAWABLES[choice.key].shape === 'line';
const LINE_HOW = 'Drag your drawing to where it starts, then click where it ends';
function cancelLine() {
  const dragging = dragFrom && isLineTool(); // Esc in the middle of a drag drops it too
  if (!lineFrom && !kbFrom && !dragging) return false;
  lineFrom = kbFrom = dragFrom = null;
  hideLine();
  hud.toast(hud.tapWords('Line cancelled. Drag your drawing to where it starts, or drag along the map.'));
  return true;
}

const scene = $('scene');
const onMap = (e) => document.elementFromPoint(e.clientX, e.clientY) === scene; // not over the notebook or a card
scene.addEventListener('pointermove', (e) => {
  if (turn) {
    const dx = e.clientX - turn.x;
    turn.moved ||= Math.abs(dx) > 4;
    world.view.yaw = world.view.yawTo = turn.yaw + dx * 0.008;
    return world.aim();
  }
  if (touches.has(e.pointerId)) touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pinch && touches.size === 2) {
    const [a, b] = [...touches.values()], d = Math.hypot(b.x - a.x, b.y - a.y);
    world.view.yaw = world.view.yawTo = pinch.yaw - (Math.atan2(b.y - a.y, b.x - a.x) - pinch.a);
    return zoomAt(pinch.zoom * (d / pinch.d), (a.x + b.x) / 2, (a.y + b.y) / 2);
  }
  if (mode === 'play' && !dragFrom && e.pointerType === 'mouse') hoverDoodle(e);
  if (mode !== 'play' || !choice) return hidePreview();
  const p = onMap(e) ? pickFor(e) : null;
  if (p && dragFrom) lastPick = p;
  const from = isLineTool() ? (dragFrom && !secondClick ? dragFrom : lineFrom) : null;
  if (!p) return lineFrom || dragFrom ? null : hidePreview(); // off the map: keep a half-drawn line where it was
  preview(p, from, e.clientX, e.clientY, e.pointerType === 'touch' ? 78 : 26);
});
// ---- turning and zooming the ward: right-drag or two fingers turn, the wheel or a pinch zooms (at the pointer),
// Q / E turn by 45 degrees, + / - zoom, 0 resets; the three view buttons do the same for touch and keyboard ----------
const touches = new Map();
let turn = null, pinch = null, taps = 0;
// a touch hint waits a moment: if a second finger lands (a pinch), it was not a tap on the map
function hint(e, msg) {
  if (e.pointerType !== 'touch') return hud.toast(msg);
  const id = taps;
  setTimeout(() => id === taps && mode === 'play' && hud.toast(msg), 250);
}
function zoomAt(z, x, y) {
  const v = world.view, z0 = v.zoom, z1 = Math.min(2.6, Math.max(1, z));
  const p = x != null && pick(world, x, y); // keep the point under the pointer where it is
  if (p) {
    const k = 1 - z0 / z1, t = world.target;
    v.x += (p.x - (t.x + v.x)) * k;
    v.z += (p.z - (t.z + v.z)) * k;
  }
  v.zoom = z1;
  world.aim();
}
const turnBy = (a) => (world.view.yawTo += a);
const resetView = () => { world.resetView(); world.aim(); };
$('view-left').onclick = () => turnBy(Math.PI / 4);
$('view-right').onclick = () => turnBy(-Math.PI / 4);
$('view-reset').onclick = resetView;
scene.addEventListener('wheel', (e) => {
  if (mode !== 'play') return;
  e.preventDefault();
  zoomAt(world.view.zoom * Math.exp(-e.deltaY * 0.0015), e.clientX, e.clientY);
}, { passive: false });
// a ladder is for a family: a click on their tag or right by their house means that house, even when the map point
// under the pointer is a few metres away (a tag floats above its house). Not the footbridge: on the road it must go
// exactly where it was put.
// Only families a ladder can still help count (a family already on its roof or safe has a tag and a house too, and
// snapping to it said "no family is close enough"), and a trapped family wins over a dry one.
function familyAt(e) {
  if (choice?.key !== 'ladder') return null;
  const can = g.groups.filter((f) => (f.state === 'stranded' || f.state === 'home') && f.house.kind !== 'bus').sort((a, b) => (b.state === 'stranded') - (a.state === 'stranded'));
  for (const f of can) {
    const t = hud.tags.get(f.house.family);
    const r = t && !t.hidden && t.getBoundingClientRect();
    if (r?.width && e.clientX >= r.left - 6 && e.clientX <= r.right + 6 && e.clientY >= r.top - 6 && e.clientY <= r.bottom + 6) return f;
  }
  let best = null, bd = 64; // px from the house
  for (const f of can) {
    const h = toScreen(world, f.house.x, groundAt(g.sim, f.house.x, f.house.z) + 1, f.house.z), d = Math.hypot(h.x - e.clientX, h.y - e.clientY) - (f.state === 'stranded' ? 16 : 0);
    if (d < bd) (bd = d), (best = f);
  }
  return best;
}
// the practice's guide pins stand about 4 m tall: a click anywhere on one (its head hits the ground behind it, and
// after a Q/E turn that lands off to the side) means its foot
function postAt(e) {
  if (!tutorial || !posts?.visible || !choice) return null; // a click anywhere on a pin means its foot
  for (const m of posts.userData.pins) {
    const foot = groundAt(g.sim, m.position.x, m.position.z);
    const a = toScreen(world, m.position.x, foot, m.position.z), b = toScreen(world, m.position.x, foot + 4.4, m.position.z);
    const dx = b.x - a.x, dy = b.y - a.y, t = Math.max(0, Math.min(1, ((e.clientX - a.x) * dx + (e.clientY - a.y) * dy) / (dx * dx + dy * dy || 1)));
    if (Math.hypot(e.clientX - a.x - t * dx, e.clientY - a.y - t * dy) < 28) return { x: m.position.x, z: m.position.z, y: foot };
  }
  return null;
}
const pickFor = (e) => {
  const m = !lineFrom && markNear(e);
  if (m) return { ...m, y: groundAt(g.sim, m.x, m.z) };
  const f = familyAt(e);
  return f ? { x: f.house.x, z: f.house.z, y: groundAt(g.sim, f.house.x, f.house.z) } : postAt(e) || pick(world, e.clientX, e.clientY);
};
// a pointer can be gone before we capture it (a very fast tap); that must not throw out of the handler
const capture = (e) => { try { scene.setPointerCapture(e.pointerId); } catch {} };
scene.addEventListener('pointerdown', (e) => {
  if (mode !== 'play') return;
  if (e.pointerType === 'touch') {
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    capture(e); // a finger that slides over the notebook still reports its lift, so none is left behind
    taps++;
    if (touches.size === 2) {
      // a second finger: this is a pinch or a twist, not a build
      dragFrom = null;
      hidePreview();
      const [a, b] = [...touches.values()];
      pinch = { d: Math.hypot(b.x - a.x, b.y - a.y), a: Math.atan2(b.y - a.y, b.x - a.x), zoom: world.view.zoom, yaw: world.view.yaw };
      return;
    }
  }
  if (e.button === 2) {
    capture(e);
    return (turn = { x: e.clientX, yaw: world.view.yaw, moved: false });
  }
  if (e.button > 0) return;
  // an upright phone with the sheet still open: the first tap on the map only folds it and shows the map; building
  // starts with the next tap
  if (upright.matches && choice && !document.body.classList.contains('folded') && !lineFrom) return foldNow();
  const p = pickFor(e);
  if (!p || (g.sim.clog && clearFoam(g, p))) return; // clicking the foam clears the drain, whatever tool is picked
  if (!choice) return hint(e, noToolHint()); // never a silent click
  if (g.ink < inkCost(choice.key)) return hint(e, 'Not enough ink yet. It refills every second.');
  capture(e);
  secondClick = !!lineFrom && isLineTool();
  dragFrom = lastPick = p;
  preview(p, isLineTool() ? (secondClick ? lineFrom : p) : null, e.clientX, e.clientY, e.pointerType === 'touch' ? 78 : 26); // a tap shows the ghost too
});
scene.addEventListener('contextmenu', (e) => mode === 'play' && e.preventDefault()); // right-click cancels a line instead
const endTouch = (e) => {
  touches.delete(e.pointerId);
  if (touches.size < 2) pinch = null;
};
scene.addEventListener('pointerup', (e) => {
  endTouch(e);
  if (turn && e.button === 2) {
    if (!turn.moved) cancelLine(); // a right-click without a drag still cancels a half-placed line
    turn = null;
    return;
  }
  if (!dragFrom) return;
  const down = dragFrom;
  dragFrom = null;
  const b = (onMap(e) && pickFor(e)) || lastPick || down;
  if (!isLineTool()) return tryPlace(down, null, e);
  const a = secondClick ? lineFrom : down;
  if (Math.hypot(b.x - a.x, b.z - a.z) < 1.5) {
    // a click, not a drag: this is the start. The preview follows the pointer until the second click. A wall clicked
    // in the hospital's zone needs no end: it is laid round that side at once.
    if (!secondClick && check(g, choice.key, a, a).arc) return tryPlace(a, a, e);
    if (!secondClick) {
      lineFrom = a;
      hud.toast('Now click where it ends. Esc or right-click cancels.');
    }
    return;
  }
  lineFrom = null;
  if (!tryPlace(a, b, e)) hidePreview();
});

scene.addEventListener('lostpointercapture', (e) => e.pointerType === 'touch' && endTouch(e));
scene.addEventListener('pointercancel', (e) => (endTouch(e), (turn = null), (dragFrom = null), lineFrom || hidePreview())); // a touch taken over by the browser drops the drag
scene.addEventListener('pointerleave', (e) => e.pointerType === 'mouse' && !dragFrom && !lineFrom && hidePreview());

// keyboard placement: arrows move the ring (starting at the hospital), Enter places; lines take two Enters
let kbAt = null, kbFrom = null;
scene.addEventListener('keydown', (e) => {
  if (mode !== 'play' || !choice) return;
  const d = screenStep(e.key); // the arrows move the ring the way they point on screen, whatever the camera angle
  if (!d && e.key !== 'Enter' && e.key !== ' ') return;
  e.preventDefault();
  kbAt ||= { x: g.level.hospital.x, z: g.level.hospital.z };
  if (d) {
    kbAt = { x: Math.min(62, Math.max(1, kbAt.x + d[0])), z: Math.min(62, Math.max(1, kbAt.z + d[1])) };
  } else {
    if (g.ink < inkCost(choice.key)) return hud.toast('Not enough ink yet. It refills every second.');
    if (!ghost.visible && !kbFrom && markAt[0]) {
      // Enter at once: the best suggested spot (a wall there is laid round the hospital in one go)
      kbAt = { ...markAt[0] };
      const p = { ...kbAt, y: groundAt(g.sim, kbAt.x, kbAt.z) }, at = toScreen(world, p.x, p.y, p.z);
      if (!isLineTool() || check(g, choice.key, p, p).arc) return void tryPlace(p, isLineTool() ? p : null, { clientX: at.x, clientY: at.y });
      return (kbFrom = p), showKbCursor(), hud.toast('Now move to where the line ends and press Enter.');
    }
    if (!ghost.visible) return showKbCursor(); // first show where it will go
    let p = { ...kbAt, y: groundAt(g.sim, kbAt.x, kbAt.z) };
    const isLine = isLineTool();
    if (isLine && !kbFrom && !check(g, choice.key, p, p).arc) return (kbFrom = p, hud.toast('Now move to where the line ends and press Enter.'));
    if (isLine && kbFrom && Math.hypot(p.x - kbFrom.x, p.z - kbFrom.z) < 1.5) return hud.toast('Move the ring with the arrow keys to where the line ends, then press Enter. Esc cancels.');
    const at = toScreen(world, p.x, p.y, p.z);
    if (tryPlace(isLine ? kbFrom || p : p, isLine ? p : null, { clientX: at.x, clientY: at.y }) === true) kbFrom = null;
    return;
  }
  showKbCursor();
});
// an arrow key as one grid step in the direction it points on screen (up = away from the camera)
const camDir = new THREE.Vector3();
function screenStep(key) {
  const k = { ArrowUp: [0, 1], ArrowDown: [0, -1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[key];
  if (!k) return null;
  world.camera.getWorldDirection(camDir);
  const f = Math.hypot(camDir.x, camDir.z) || 1, fx = camDir.x / f, fz = camDir.z / f; // forward on the ground
  const x = k[1] * fx - k[0] * fz, z = k[1] * fz + k[0] * fx; // right = (-fz, fx)
  return [Math.round(x), Math.round(z)];
}
function showKbCursor() {
  const p = { ...kbAt, y: groundAt(g.sim, kbAt.x, kbAt.z) }, at = toScreen(world, p.x, p.y, p.z);
  preview(p, isLineTool() ? kbFrom : null, at.x, at.y);
}

function drawGhostLine(c) {
  const segs = c.arc ? c.arc.slice(1).map((q, k) => [c.arc[k], q]) : [[c.a, c.b || c.a]];
  const seen = new Set(), cells = [];
  for (const [p, q] of segs) for (const cell of lineCells(p, q)) if (!seen.has(`${cell.x},${cell.z}`) && cells.length < GHOST_MAX) (seen.add(`${cell.x},${cell.z}`), cells.push(cell));
  cells.forEach((cell, k) => {
    tileAt.position.set(cell.x, groundAt(g.sim, cell.x, cell.z) + 0.25, cell.z);
    tileAt.updateMatrix();
    ghostLine.setMatrixAt(k, tileAt.matrix);
  });
  ghostLine.count = cells.length;
  ghostLine.instanceMatrix.needsUpdate = true;
  ghostLine.visible = true;
  // a drain: an arrow on its middle, pointing the way the water will run
  flowArrow.visible = !!c.flow;
  if (c.flow) {
    const { from, to } = c.flow, mx = (from.x + to.x) / 2, mz = (from.z + to.z) / 2;
    flowArrow.position.set(mx, groundAt(g.sim, mx, mz) + 1, mz);
    flowArrow.rotation.set(0, Math.atan2(-(to.z - from.z), to.x - from.x), 0);
  }
  // its length (one cell, one metre, as the build message says) and its ink cost, by the line's end
  const end = cells.at(-1), at = toScreen(world, end.x, groundAt(g.sim, end.x, end.z) + 1.2, end.z);
  lineLen.textContent = `${cells.length} m, ${inkCost(choice.key)} ink`;
  lineLen.style.transform = `translate(${at.x}px, ${Math.max((world.free?.top ?? 0) + 30, at.y)}px) translate(-50%, -100%)`;
  lineLen.hidden = false;
}

// the Monsoon AI remembers which side of the hospital you defend, across games (see director.js)
const habits = () => { try { return JSON.parse(store.get('dm-habits')) || {}; } catch { return {}; } };
function remember(key, at) {
  if (['ladder', 'boat', 'decoy'].includes(key) || g.level.practice || demo) return; // rescues, the practice and the demo don't count
  const h = habits(), hs = g.level.hospital, side = sideOf(at.x - hs.x, at.z - hs.z);
  h[side] = (h[side] || 0) + 1;
  store.set('dm-habits', JSON.stringify(h));
  if (g.dir) g.dir.habits = h;
}
// The nearest spot to a, within 12 m, where the tool works (game.js check); else the closest suggested spot anywhere (a
// trapped family for a ladder or boat). A line keeps its length and direction and slides sideways. [a, b, verdict] or null.
// nearestGood for the preview, once per map cell (it tries up to ~190 spots)
let snapMemo = null, lastSnap = null; // lastSnap: the green spot last shown, so a build only moves where it was seen
function snapFor(key, a, b) {
  const id = `${key} ${a.x} ${a.z} ${b?.x} ${b?.z} ${g.built.length} ${Math.floor(g.sim.time / 2)}`;
  if (snapMemo?.id !== id) snapMemo = { id, r: nearestGood(key, a, b) };
  return snapMemo.r;
}
function nearestGood(key, a, b) {
  const ok = (p, q) => { const v = check(g, key, p, q); return v.ok ? [v.a ? { ...p, ...v.a } : p, q && v.b ? { ...q, ...v.b } : q, v] : null; };
  const inMap = (p) => p.x >= 1 && p.z >= 1 && p.x <= 62 && p.z <= 62;
  if (b) {
    const dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot(dx, dz) || 1, nx = -dz / l, nz = dx / l;
    for (let k = 1; k <= 6; k++) for (const sgn of [1, -1]) {
      const o = { x: Math.round(nx * k * sgn), z: Math.round(nz * k * sgn) };
      const p = { x: a.x + o.x, z: a.z + o.z }, q = { x: b.x + o.x, z: b.z + o.z };
      if (inMap(p) && inMap(q)) { const r = ok({ ...p, y: groundAt(g.sim, p.x, p.z) }, { ...q, y: groundAt(g.sim, q.x, q.z) }); if (r) return r; }
    }
  } else {
    for (let r = 1; r <= 12; r++) {
      let best = null, bd = Infinity;
      for (let k = 0; k < 16; k++) {
        const t = (k / 16) * Math.PI * 2, p = { x: Math.round(a.x + Math.cos(t) * r), z: Math.round(a.z + Math.sin(t) * r) };
        if (!inMap(p)) continue;
        const v = ok({ ...p, y: groundAt(g.sim, p.x, p.z) }, null), d = v && Math.hypot(v[0].x - a.x, v[0].z - a.z);
        if (v && d < bd) (bd = d), (best = v);
      }
      if (best) return best;
    }
  }
  // nothing near: the closest suggested spot, and for a ladder or footbridge with nobody trapped, the closest family
  const fams = key === 'ladder' || key === 'bridge' ? g.groups.filter((f) => (f.state === 'home' || f.state === 'stranded') && f.house.kind !== 'bus').map((f) => ({ x: f.house.x, z: f.house.z })) : [];
  const far = [...suggestions(key), ...fams].sort((p, q) => Math.hypot(p.x - a.x, p.z - a.z) - Math.hypot(q.x - a.x, q.z - a.z))[0];
  return far ? ok({ ...far, y: groundAt(g.sim, far.x, far.z) }, b ? { ...far, y: groundAt(g.sim, far.x, far.z) } : null) : null;
}

// ---- drag the drawing onto the map: once the AI names it, drag the drawing itself off the pad (the stroke that left
// the pad is taken back, so the guess stays as it was), or drag the small card under the pad. A copy follows the
// pointer; over the map the ghost shows where it will go (moved to a spot where it works, if need be, with a dotted
// line to it), and lifting the pointer builds it there. A press on the card builds it on the best suggested spot.
// Clicking the map, the keyboard and the suggested rings still work. ----------------------------------------------
const sticker = Object.assign(document.createElement('button'), { type: 'button', className: 'drag-sticker off', tabIndex: -1 });
sticker.innerHTML = '<img alt="" draggable="false"><span>Drag me onto the map</span>';
sticker.setAttribute('aria-label', 'Your drawing: drag it onto the map, or press to build it on the best spot');
document.querySelector('#notebook .pad-wrap').after(sticker);
const floater = Object.assign(document.createElement('img'), { className: 'drag-float', alt: '', hidden: true, draggable: false });
document.body.append(floater);
let stickFor = null, dragging = null; // the choice shown; the drag in progress { id, lift, moved, x, y, at }
function parkSticker() {
  const live = mode === 'play' && !!choice && !g?.over && !paused;
  if (live && stickFor !== choice) {
    stickFor = choice;
    sticker.querySelector('img').src = floater.src = choice.strokes?.length ? cropInk(choice.strokes) : pad.snapshot();
  }
  // the card hides on a folded phone sheet (placing there is a drag from the sheet or a tap on the map) and during a drag
  const off = !live || !!dragging;
  if (sticker.classList.contains('off') !== off) (sticker.classList.toggle('off', off), (sticker.tabIndex = off ? -1 : 0));
}
const pointOn = (x, y) => document.elementsFromPoint(x, y).find((el) => el !== floater && !el.classList.contains('place-why'));
function startDrag(e, moved) {
  if (e.button > 0 || !choice || dragging || mode !== 'play' || paused || g?.over) return false;
  dragging = { id: e.pointerId, lift: e.pointerType === 'touch' ? 64 : 0, moved: false, x: e.clientX, y: e.clientY };
  if (moved) moveDrag(e, true);
  return true;
}
function moveDrag(e, force) {
  if (!dragging || e.pointerId !== dragging.id) return;
  if (!dragging.moved && !force && Math.hypot(e.clientX - dragging.x, e.clientY - dragging.y) < 6) return;
  if (!dragging.moved) {
    dragging.moved = true;
    floater.hidden = false;
    sticker.classList.add('off');
    if (upright.matches) foldNow(); // the map, not the sheet
  }
  // the drop point is the copy's bottom tip, above a finger so the finger never hides it
  const x = e.clientX, y = e.clientY - dragging.lift;
  floater.style.transform = `translate(${x}px, ${y}px) translate(-50%, -100%)`;
  const p = pointOn(x, y) === scene ? pickFor({ clientX: x, clientY: y, pointerType: e.pointerType }) : null;
  dragging.at = p && { x, y, p };
  if (p) preview(p, null, x, y, 70);
  else hidePreview();
}
function endDrag(e, cancel) {
  if (!dragging || e.pointerId !== dragging.id) return;
  const d = dragging;
  dragging = null;
  floater.hidden = true;
  if (cancel || !choice) return hidePreview(), parkSticker();
  if (!d.moved) return parkSticker(), placeBest();
  if (!d.at) return hidePreview(), parkSticker(), hud.toast('Drop it on the map.');
  if (g.ink < inkCost(choice.key)) return hidePreview(), parkSticker(), hud.toast('Not enough ink yet. It refills every second.');
  const { p, x, y } = d.at, ev = { clientX: x, clientY: y };
  if (g.sim.clog && clearFoam(g, p)) return hidePreview(), parkSticker();
  if (!isLineTool() || check(g, choice.key, p, p).arc) return void (tryPlace(p, isLineTool() ? p : null, ev) || parkSticker());
  // a wall, drain or footbridge: the drop is where it starts; it follows the pointer until the click where it ends
  lineFrom = p;
  secondClick = false;
  parkSticker();
  hud.toast(hud.tapWords('Now click where it ends. Esc or right-click cancels.'));
}
sticker.addEventListener('pointerdown', (e) => {
  if (!startDrag(e)) return;
  e.preventDefault();
  try { sticker.setPointerCapture(e.pointerId); } catch {}
});
// the pad holds pointer capture while drawing, so its moves and lifts carry on the drag of the drawing
for (const el of [sticker, $('pad')]) {
  el.addEventListener('pointermove', moveDrag);
  el.addEventListener('pointerup', (e) => endDrag(e, false));
  el.addEventListener('pointercancel', (e) => endDrag(e, true));
}
// a press without a drag (or Enter / Space on it): build it on the best suggested spot, if the ward has one for this tool
function placeBest() {
  const m = markAt[0];
  if (!m) return hud.toast(hud.tapWords('Drag your drawing onto the map, or click the map where it should go.'));
  if (g.ink < inkCost(choice.key)) return hud.toast('Not enough ink yet. It refills every second.');
  const p = { ...m, y: groundAt(g.sim, m.x, m.z) }, at = toScreen(world, p.x, p.y, p.z);
  let end = isLineTool() ? p : null;
  if (choice.key === 'drain') {
    // a drain from the spot to the lowest ground 8 m away, so the water has somewhere to go
    let low = Infinity;
    for (let k = 0; k < 16; k++) {
      const t = (k / 16) * Math.PI * 2, q = { x: Math.round(p.x + Math.cos(t) * 8), z: Math.round(p.z + Math.sin(t) * 8) };
      if (q.x < 1 || q.z < 1 || q.x > 62 || q.z > 62) continue;
      const y = groundAt(g.sim, q.x, q.z);
      if (y < low && check(g, 'drain', p, q).ok) (low = y), (end = { ...q, y });
    }
  }
  tryPlace(p, end, { clientX: at.x, clientY: at.y });
}
sticker.addEventListener('click', (e) => e.detail === 0 && choice && placeBest()); // keyboard only: a pointer press is handled on pointerup

// a click on a red spot moves to the nearest good spot; with none anywhere it builds nothing, spends no ink, and says why
function tryPlace(a, b, e) {
  const c = choice;
  let v = check(g, c.key, a, b);
  if (!v.ok) {
    // a bad spot moves to the nearest one where it works (said in the build message); only with none anywhere is it refused
    const near = snapFor(c.key, a, b);
    if (!near) {
      hud.toast(`${v.why}.`, 3500);
      return false;
    }
    // never build somewhere the player was not shown: show the green spot first, and build on the next click or tap
    // (a quick tap shows it on the press: it needs a second tap)
    if (lastSnap?.key !== c.key || lastSnap.x !== near[0].x || lastSnap.z !== near[0].z || performance.now() - lastSnap.t < 400) {
      preview(b || a, b && b !== a ? a : null, e.clientX, e.clientY, 78);
      if (b && b !== a) lineFrom = a; // the next click is this line's end again
      hud.toast(hud.tapWords('It works at the green spot instead. Click again to build it there.'));
      return 'shown';
    }
    [a, b, v] = near;
    v = { ...v, moved: true };
  }
  if (v.a) a = { ...a, ...v.a }; // snapped: to a family's house, the water, the road
  if (b && v.b) b = { ...b, ...v.b };
  if (v.job) a = { ...a, job: v.job };
  place(a, b, e, v);
  return true;
}
function place(a, b, e, v = {}) {
  const c = choice;
  const miss = practiceMiss(c.key, a, b);
  if (miss) return (kbFrom = null), hud.toast(miss, 5000); // nothing is built, so no ink is spent: place it again
  remember(c.key, b ? { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 } : a);
  const { mesh, note } = build(g, c.key, a, b, c.strength, c.strokes);
  note.includes('Combo!') ? sfx.combo() : c.key === 'boat' || c.key === 'drain' ? sfx.splash() : sfx.build();
  const name = c.key === 'decoy' ? `Your ${c.label}` : DRAWABLES[c.key].name;
  hud.toast(`${v.moved ? '<b>Moved to the nearest spot where it works.</b> ' : ''}<b>${name}</b>: ${note}${/[.…]$/.test(note) ? "" : "."}${v.far ? ' <b>It is too far from the hospital to protect it:</b> to guard it, draw a wall inside the yellow zone next to the flashing sign.' : ''}`);
  flyInk(e.clientX, e.clientY, mesh, pad.snapshot());
  stickOn(g.built.at(-1), c.strokes?.length ? cropInk(c.strokes) : pad.snapshot());
  pad.clear();
  choice = null;
  kbFrom = lineFrom = null;
  hidePreview();
  scene.classList.remove('placing');
  tutorialStep('placed', c);
  if (intro?.key === c.key) intro.next();
}

// The drawing lifts off the notebook and lands where it was placed, then the 3D object draws itself in (0.4 s):
// a wall or a drain appears piece by piece along your stroke; anything else rises up out of the ground.
function flyInk(tx, ty, mesh, src) {
  const grow = () => {
    if (reduceMotion) return;
    const parts = mesh.children.filter((ch) => ch.isMesh || ch.isGroup), along = parts.length > 4;
    const s = mesh.scale.clone();
    let t = 0;
    if (along) parts.forEach((p) => (p.visible = false));
    else mesh.scale.set(s.x * 0.7, s.y * 0.02, s.z * 0.7);
    world.objects.push({
      update: (dt) => {
        if (t >= 1) return;
        t = Math.min(1, t + dt / 0.4);
        if (along) return parts.forEach((p, k) => (p.visible = k < Math.ceil(t * parts.length)));
        const k = Math.max(0.02, 1 + 2.2 * (t - 1) ** 3 + 1.2 * (t - 1) ** 2); // ease-out-back: a small overshoot then settle
        mesh.scale.set(s.x * (0.7 + 0.3 * k), s.y * k, s.z * (0.7 + 0.3 * k));
      },
    });
  };
  if (reduceMotion) return grow();
  const r = $('pad').getBoundingClientRect();
  const img = new Image();
  img.src = src;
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
      { duration: 340, easing: EASE.inOut }, // moves across the screen: strong ease-in-out
    )
    .finished.then(() => img.remove());
  setTimeout(grow, 280);
}

// Your drawing rides on what it built: a sticker above it for 3 s, then a tiny tag when you point at the object.
const stickers = [];
const doodleTag = Object.assign(new Image(), { className: 'doodle-sticker tag', alt: '', hidden: true });
doodleTag.setAttribute('aria-hidden', 'true');
document.body.append(doodleTag);
// the strokes alone, scaled to fill a small square (the whole notebook page would make the drawing a speck)
function cropInk(strokes) {
  const size = 96, cv = document.createElement('canvas'), cx = cv.getContext('2d');
  cv.width = cv.height = size;
  const pts = strokes.flat(), xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(...xs) - x0, h = Math.max(...ys) - y0;
  const k = (size * 0.8) / Math.max(w, h, 1), ox = (size - w * k) / 2, oy = (size - h * k) / 2;
  cx.strokeStyle = '#1f3fae';
  cx.lineWidth = 4;
  cx.lineCap = cx.lineJoin = 'round';
  for (const s of strokes) {
    cx.beginPath();
    s.forEach(([x, y], i) => cx[i ? 'lineTo' : 'moveTo'](ox + (x - x0) * k, oy + (y - y0) * k));
    cx.stroke();
  }
  return cv.toDataURL();
}
function stickOn(obj, src) {
  if (!obj) return;
  obj.doodle = src;
  const el = Object.assign(new Image(), { src, className: 'doodle-sticker', alt: '' });
  el.setAttribute('aria-hidden', 'true');
  document.body.append(el);
  stickers.push({ el, obj, until: performance.now() + 2300 }); // seen for 2 s, then it fades: it never sits over a tag for long
}
function tickStickers() {
  const now = performance.now();
  if (mode !== 'play') doodleTag.hidden = true;
  for (let k = stickers.length - 1; k >= 0; k--) {
    const s = stickers[k];
    if (now > s.until || mode !== 'play' || !g?.built.includes(s.obj)) {
      s.el.remove();
      stickers.splice(k, 1);
      continue;
    }
    const p = toScreen(world, s.obj.x, s.obj.mesh.position.y + 2.6, s.obj.z);
    // never over a family's tag (a pump beside a house covered the Bhats' 'help!'): step sideways off it, the shorter way
    for (const t of hud.tags.values()) {
      const r = !t.hidden && t.getBoundingClientRect();
      if (r?.width && p.x + 32 > r.left - 4 && p.x - 32 < r.right + 4 && p.y > r.top - 4 && p.y - 64 < r.bottom + 4)
        p.x = p.x - r.left < r.right - p.x ? r.left - 38 : r.right + 38;
    }
    const f = world.free; // never over the status bar or the buttons (the sticker hangs 64 px above its point)
    if (f) (p.y = Math.min(f.bottom, Math.max(f.top + 68, p.y))), (p.x = Math.min(f.right - 34, Math.max(f.left + 34, p.x)));
    s.el.style.transform = `translate(${p.x}px, ${p.y}px)`;
  }
}
const tagRay = new THREE.Raycaster(), tagAt = new THREE.Vector2();
function hoverDoodle(e) {
  const r = scene.getBoundingClientRect();
  tagAt.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  tagRay.setFromCamera(tagAt, world.camera);
  const mine = g.built.filter((o) => o.doodle && !o.broken && !stickers.some((s) => s.obj === o));
  const hit = mine.length ? tagRay.intersectObjects(mine.map((o) => o.mesh), true)[0] : null;
  const obj = hit && mine.find((o) => { let n = hit.object; while (n && n !== o.mesh) n = n.parent; return n; });
  doodleTag.hidden = !obj;
  if (!obj) return;
  if (doodleTag.src !== obj.doodle) doodleTag.src = obj.doodle;
  doodleTag.style.transform = `translate(${e.clientX + 22}px, ${e.clientY - 6}px)`;
}

// ---- practice ward: a tutorial that waits for you to do each thing -----------------------------

let posts = null;
function coach(html, spot, go, alt) {
  if (tutorial && tutorial.step !== 'free') setTrace(STEP_TOOL[tutorial.step] || null, true); // each tutorial step shows its shape to trace
  $('coach').hidden = false;
  $('coach-text').innerHTML = hud.tapWords(html);
  clearSpot();
  if (spot) $(spot).classList.add('spotlight');
  $('coach-go').hidden = !go;
  $('coach-skip').hidden = !!go && !alt; // the last card has its own buttons
  $('coach-skip').textContent = alt?.label || 'Skip practice';
  $('coach-skip').onclick = alt?.run || endTutorial;
  $('coach-go').classList.toggle('start', !!go?.big); // the button that starts the storm is big and gold: hard to miss
  if (go) { $('coach-go').textContent = go.label; $('coach-go').onclick = go.run; $('coach-go').focus(); }
}

const clearSpot = () => document.querySelectorAll('.spotlight').forEach((e) => e.classList.remove('spotlight'));
// guide pins: a map pin in a ring on the ground, inked like the stickers, joined by a dotted path. Drawn over the
// water (no depth test), so the pin standing in a pool still shows
const PIN = new THREE.MeshBasicMaterial({ color: '#f2c230', depthTest: false, transparent: true });
const PIN_INK = new THREE.MeshBasicMaterial({ color: '#1f2a44', depthTest: false, transparent: true, side: THREE.BackSide });
const PIN_GEO = { head: new THREE.SphereGeometry(0.45, 16, 12), tip: new THREE.ConeGeometry(0.3, 1.2, 12).rotateX(Math.PI).translate(0, 0.6, 0), ring: new THREE.RingGeometry(0.75, 1.0, 28).rotateX(-Math.PI / 2) };
function makePin() {
  const pin = new THREE.Group(), head = new THREE.Group();
  const part = (geo, mat, order, scale = 1) => { const m = new THREE.Mesh(geo, mat); m.renderOrder = order; m.scale.setScalar(scale); return m; };
  head.add(part(PIN_GEO.tip, PIN_INK, 4, 1.12), part(PIN_GEO.tip, PIN, 5), part(PIN_GEO.head, PIN_INK, 4, 1.15), part(PIN_GEO.head, PIN, 5));
  head.children[2].position.y = head.children[3].position.y = 1.5;
  const ring = part(PIN_GEO.ring, PIN, 3);
  ring.position.y = 0.06;
  pin.add(ring, head);
  pin.userData.head = head;
  pin.scale.setScalar(1.8); // readable from the default camera
  return pin;
}

function startTutorial() {
  tutorial = { step: 'draw' };
  g.paused = true;
  // the practice ward reports to the tutorial instead of the usual toasts and result screen
  g.events = { ...events, family: (f, what) => (familySound(what), tutorialStep(what, f)), over: practiceOver };
  // two yellow pins show where the wall should go
  posts = new THREE.Group();
  const path = new THREE.Line(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(6, 3)), new THREE.LineDashedMaterial({ color: '#1f2a44', dashSize: 0.5, gapSize: 0.35, depthTest: false }));
  path.renderOrder = 3;
  path.frustumCulled = false;
  posts.userData = { pins: [makePin(), makePin()], path };
  posts.add(...posts.userData.pins, path);
  world.layer.add(posts);
  showPosts(g.level.guide);
  coach('Rain is about to pour down this valley onto <b>the Lees</b>. Draw a <b>fence</b> on the notebook: two long lines across and a few posts. (About 2 minutes: wall, drain, ladder, boat.)', 'pad');
}

// what to tell someone who clicks the map with nothing to build
function noToolHint() {
  const want = tutorialWants();
  if (want === 'none') return 'Watch the water for a moment. The next step tells you what to draw.';
  if (want) return `${DRAWABLES[want].hint} on the notebook first, then drag it onto the map.`; // 'Draw a fence': what to draw, not what it becomes
  return 'Draw something on the notebook first. When the AI names it, drag your drawing onto the map.';
}

// which tool the current tutorial step allows ('none' while you watch); null outside the tutorial and in free play
const STEP_TOOL = { draw: 'wall', place: 'wall', drain: 'drain', ladder: 'ladder', boat: 'boat' };
const tutorialWants = () => intro?.key || (tutorial && tutorial.step !== 'free' ? STEP_TOOL[tutorial.step] || 'none' : null);

function tutorialStep(what, c) {
  const t = tutorial;
  if (!t) return;
  const later = (ms, fn) => {
    const run = () => tutorial === t && (paused ? (t.timer = setTimeout(run, 500)) : fn()); // wait for the pause menu to close
    t.timer = setTimeout(run, ms);
  };
  if (what === 'recognised') {
    const want = STEP_TOOL[t.step];
    if (!want) return;
    if (c.key !== want) {
      const tip = { wall: 'two long lines across and a few short posts', drain: 'one long wavy line, like a river', ladder: 'two tall lines with rungs between them', boat: 'a curved hull with a sail on top' }[want];
      return coach(`The AI thinks that's ${withA(c.label)}. Press <b>Clear</b> and try again: ${tip}.`, 'pad');
    }
    const sure = `${Math.round(c.p * 100)}% sure`;
    // the trace outline lets a shaky tool win from low on the list; a scribble that the AI barely sees as one doesn't
    if (c.p < 0.1) {
      choice = null;
      $('build-hint').textContent = '';
      $('scene').classList.remove('placing');
      const thing = { wall: 'a fence', drain: 'a river', ladder: 'a ladder', boat: 'a boat' }[want];
      return coach(`That doesn't look like ${thing} yet. Press <b>Clear</b> and trace the grey outline on the notebook.`, 'pad');
    }
    if (want === 'ladder') return coach(`A <b>ladder</b>, ${sure}. Now <b>drag your drawing onto the trapped house</b> (or click next to it).`);
    if (want === 'boat') return coach(`A <b>boat</b>, ${sure}. <b>Drag your drawing onto the water</b> to launch it. It finds the family by itself.`);
    if (want === 'drain') return coach(`A <b>river</b>, ${sure}, so it becomes a <b>storm drain</b>. Start at the <b>blue post in the pool</b> behind your wall and drag out to the <b>blue post on the valley side</b>: the water runs along it, away from the houses.`);
    t.step = 'place';
    coach(`The AI is <b>${sure}</b> that's a fence, so it becomes a <b>sandbag wall</b>. Its other guesses are listed too: click one to use it instead. Now <b>drag from one yellow post to the other, or click one post and then the other</b>.`, 'guesses');
  } else if (what === 'placed' && t.step === 'place') {
    t.step = 'watch';
    posts.visible = false;
    g.paused = false;
    burst(g.level.flood);
    coach('Here comes the water. Watch what your wall does.');
    later(8000, () => {
      t.step = 'drain';
      g.paused = true;
      showPosts(g.level.drainGuide, '#3d8fd6');
      const lees = g.groups[0].house, held = g.sim.water[idx(Math.round(lees.x), Math.round(lees.z))] < 0.15;
      coach(`${held ? 'Your wall held and <b>the Lees</b> stay dry.' : 'Some water got round your wall: in a real ward, build it right across the water\'s path, between the posts.'} The water is piling up behind it. Give it somewhere to go: draw a <b>river</b> (one long wavy line) to dig a <b>storm drain</b> between the two blue posts.`, 'pad');
    });
  } else if (what === 'placed' && t.step === 'drain' && c.key === 'drain') {
    t.step = 'watch2';
    posts.visible = false;
    g.paused = false;
    coach("Bengaluru's old storm drains, the <b>rajakaluves</b>, did exactly this. Many are built over now. Meanwhile, rain is filling the hollow where <b>the Patils</b> live…");
    later(4000, () => burst(g.level.hollow));
  } else if (what === 'stranded' && t.step === 'watch2') {
    t.step = 'ladder';
    t.trapped = c.house;
    g.paused = true; // no countdown while you learn
    coach(`<b>${c.house.family} are trapped</b> by water at their door. Draw a <b>ladder</b>, then drag it onto their house: they'll climb to the roof.`, 'pad');
  } else if (what === 'roof' && t.step === 'ladder') {
    t.step = 'boat';
    coach(`${c.house.family} are on their roof. But <b>a ladder only buys time</b>: in the real wards the water can keep rising, and a family on a roof still needs a <b>boat</b>. Draw one now.`, 'pad');
  } else if (what === 'placed' && t.step === 'boat' && c.key === 'boat') {
    g.paused = false;
  } else if (what === 'safe' && t.step === 'boat') {
    t.step = 'done';
    g.paused = true;
    coach(
      `You've got it. <b>Ink</b> (bottom of the notebook) refills every second. In the real wards the <b>Monsoon AI</b> aims cloudbursts at your weakest spot, and every ward has its own job to do. There are 4 more tools: ${orList(toolNames(EXTRA_TOOLS)).replace(/ or (?=[^,]*$)/, ' and ')}. Try them here first if you like.`,
      null,
      { label: 'Start the first ward', big: true, run: endTutorial },
      { label: 'Try the other tools', run: freePlay },
    );
  }
}

// Practice checks each tool goes where it helps before building it: the wall right across the valley, the drain
// from the pool out over the valley side (not down onto the Lees), the ladder by the trapped house.
function practiceMiss(key, a, b) {
  const t = tutorial;
  if (!t || t.step === 'free') return null;
  if (key === 'wall' && t.step === 'place') {
    const cells = lineCells(a, b), { from, to } = g.level.guide, cx = Math.round((from.x + to.x) / 2), cz = (from.z + to.z) / 2;
    const xs = cells.map((c) => c.x), floor = cells.find((c) => c.x === cx); // where it crosses the valley floor
    if (Math.min(...xs) <= cx - 4 && Math.max(...xs) >= cx + 4 && floor && Math.abs(floor.z - cz) <= 5) return null;
    return 'Close. Drag from one yellow post to the other, so the wall crosses the whole valley.';
  }
  if (key === 'drain' && t.step === 'drain') {
    const cells = lineCells(a, b), pool = g.level.drainGuide.from, ends = [cells[0], cells.at(-1)];
    const d = (c) => Math.hypot(c.x - pool.x, c.z - pool.z), [inPool, out] = d(ends[0]) < d(ends[1]) ? ends : [ends[1], ends[0]];
    if (d(inPool) <= 6 && Math.abs(out.x - pool.x) >= 7 && out.z < g.level.guide.from.z) return null;
    return 'Close. Start at the blue post in the pool behind your wall and drag out to the blue post on the valley side.';
  }
  if (key === 'ladder' && t.step === 'ladder' && t.trapped) {
    if (Math.hypot(a.x - t.trapped.x, a.z - t.trapped.z) <= 5) return null; // as close as a ladder reaches (game.js)
    return `Close. Click right next to ${t.trapped.family.replace(/^The /, 'the ')}' house, by their pink tag.`;
  }
  return null;
}

function showPosts(guide, color = '#f2c230') {
  PIN.color.set(color); // yellow for the wall, blue for the drain: each step has its own markers
  const { pins, path } = posts.userData, pos = path.geometry.attributes.position;
  pins.forEach((m, k) => {
    const p = k ? guide.to : guide.from;
    m.position.set(p.x, groundAt(g.sim, p.x, p.z), p.z);
    pos.setXYZ(k, p.x, m.position.y + 0.15, p.z);
  });
  pos.needsUpdate = true;
  path.computeLineDistances();
  posts.visible = true;
}

// a scripted cloudburst, with the same cloud the Monsoon AI uses so the rain shaft has a source
function burst(b) {
  g.sim.bursts.push({ ...b, t: b.len });
  clouds.push(makeCloud(b));
}

function stopTutorial() {
  clearTimeout(tutorial?.timer); // also stops free play's interval (timeouts and intervals share ids)
  tutorial = intro = null;
  $('coach').hidden = true;
  $('coach').style.cssText = ''; // a ward-start card may have moved it
  clearSpot();
}

// after the tutorial: the practice ward stays open with every tool and some rain to test them on
const EXTRA_TOOLS = ['tree', 'pump', 'bridge', 'garden'];
function freePlay() {
  store.set('dm-practised', '1');
  tutorial.step = 'free';
  $('coach').hidden = true;
  clearSpot();
  g.events = { ...events, over: practiceOver }; // families report as in a real ward
  g.paused = false;
  burst(g.level.flood);
  // a cloudburst every 20 s, taking turns over the valley and the hollow, so every tool has water to work on
  let n = 0;
  tutorial.timer = setInterval(() => !paused && !g.over && burst(++n % 2 ? g.level.hollow : g.level.flood), 20000);
  coach(
    `<b>Free practice.</b> Every tool works here, and a cloudburst arrives every 20 seconds.</p><ul class="coach-tools">${EXTRA_TOOLS.map((k) => `<li><b>${DRAWABLES[k].name}</b> (${DRAWABLES[k].hint.toLowerCase()}): ${DRAWABLES[k].does}</li>`).join('')}</ul><p>When you're done, start the first real ward (also in the Esc menu).`,
    null,
    { label: 'Keep practising', run: () => (($('coach').hidden = true), clearSpot()) },
    { label: 'Done: start Ward 1', run: endTutorial },
  );
}

// the practice ward has no result screen; when its clock runs out, say so and offer the way on
function practiceOver() {
  coach('Practice time is up. Ready for a real storm?', null, { label: 'Start the first ward', big: true, run: endTutorial }, { label: 'Back to the title', run: () => (store.set('dm-practised', '1'), turnPage('Doodle Monsoon', toTitle)) });
}

function endTutorial() {
  store.set('dm-practised', '1');
  go(0); // play() stops the tutorial
}
$('coach-skip').onclick = endTutorial;

// ---- game flow ------------------------------------------------------------------------------

const clouds = [];
function familySound(what) {
  if (what === 'stranded' || what === 'rising') sfx.trapped();
  if (what === 'safe' || what === 'roof') sfx.saved();
  if (what === 'caught') sfx.lost();
}
const events = {
  director(ev) {
    if (ev.warn) {
      const w = ev.warn;
      hud.directorMsg(`<strong>Monsoon AI</strong> is aiming a cloudburst at ${w.target}: ${w.reason}.`);
      clouds.push(makeCloud(w));
      sfx.warn();
    } else if (ev.land) {
      if (!reduceMotion) world.flash = 0.6;
      sfx.thunder(1);
    }
  },
  family(f, what) {
    familySound(what);
    if (what === 'stranded') {
      hud.toast(`<b>${f.house.family} ${isAre(f.house.family)} trapped.</b> ${f.house.note}${f.house.kind === 'bus' ? '' : ` Send ${rescuersIn(g.level)}.`}`, 5000);
      // the Monsoon AI names the one thing to do next, in its own voice
      const k = f.house.kind === 'bus' ? 'boat' : g.level.tools.find((t) => DRAWABLES[t].rescue);
      if (k) hud.directorMsg(`<strong>Monsoon AI:</strong> “${f.house.family} ${isAre(f.house.family) === 'are' ? 'need' : 'needs'} ${withA(DRAWABLES[k].name.toLowerCase())}. Draw one before my water reaches the roof.”`, 6000, f);
    } else hud.dropDirector(f); // they are on the roof, safe, dry again or gone: the call for help no longer applies
    if (what === 'caught') hud.toast(`<b>${f.house.family} waited too long.</b> Rescue teams will reach them after the storm.`);
    if (what === 'safe') hud.toast(`<b>${f.house.family} ${isAre(f.house.family)} safe.</b>`);
    if (what === 'roof') hud.toast(`<b>${f.house.family} climbed onto their roof.</b>${g.level.roofRisk ? ' If the water keeps rising, send a boat.' : ''}`);
    if (what === 'rising') hud.toast(`<b>The water is reaching ${f.house.family}'s roof.</b> Send a rescue boat.`, 5000);
  },
  hospital(what) {
    if (what === 'rising') {
      sfx.warn();
      hud.directorMsg('<strong>Monsoon AI:</strong> “The hospital is flooding: wall it off or drain it.” The flashing hospital sign shows where the water gets in.', 7000);
    } else {
      if (!reduceMotion) world.flash = 0.6;
      sfx.lost();
      hud.toast('<b>The hospital flooded.</b> Patients are being moved out, so the first star is lost. The storm goes on: keep saving families.', 6000);
    }
  },
  forecast(f) {
    hud.toast(forecastText(f), 6000);
    if (f.dry) sfx.saved();
  },
  broke() {
    hud.toast('<b>The Monsoon AI knocked down your wobbly wall.</b> Walls the AI is sure about stand firm: draw them clearly.', 5000);
  },
  twist(tw) {
    hud.directorMsg(`<strong>${tw.who}:</strong> ${tw.text}`, 6000);
    if (!reduceMotion) world.flash = 0.8;
    sfx.thunder(1.2);
    for (const b of tw.bursts || []) clouds.push(makeCloud(b));
    if (tw.clog) showFoam(true);
  },
  site(what, s) {
    if (what === 'powercut') {
      world.dark = 1;
      sfx.powerDown();
      hud.toast('<b>Power cut.</b> The substation flooded and the ward has gone dark. Hospitals run on backup diesel; homes do not.', 6000);
    }
    if (what === 'unclog') { showFoam(false); showTodo(); hud.toast(`<b>Drain cleared.</b> The water can flow out again.${s.more ? ' More foam is coming: keep an eye on the drain.' : ''}`); }
    if (what === 'delivered') sfx.saved(), hud.toast(`<b>Medicine delivered to ${s.name}.</b>`), showGoals(); // the goal count moves with the tower's tag
  },
  over: (r) => {
    const ward = g; // only if the player is still on this ward (not restarted or back at the title)
    setTimeout(() => {
      if (g !== ward || mode !== 'play') return;
      const go = () => turnPage(r.level.endless && r.why === 'hospital' ? 'The hospital flooded' : 'The rain stops', () => showResult(r));
      const tip = r.level.id === LEVELS[0].id && !demo && wentWrong(r); // Ward 1: one line on the main mistake first
      tip ? showTip(tip, r, go) : go();
    }, 600);
  },
};

const CLOUD_MAT = new THREE.MeshLambertMaterial({ color: '#3a4650', transparent: true, opacity: 0.75, flatShading: true });
const PUFFS = [0, 1, 2].map((k) => new THREE.IcosahedronGeometry(1.2 + k * 0.5, 0));
const RING_MAT = new THREE.MeshBasicMaterial({ color: '#f2c230', transparent: true, opacity: 0.7, depthTest: false });

const STORM_CLOUD = OLD ? null : [cloudGeometry(1.6), toon('#6b7781', { vertexColors: true })]; // one puffy marker cloud
function makeCloud(w) {
  const grp = new THREE.Group();
  if (STORM_CLOUD) outline(grp.add(new THREE.Mesh(...STORM_CLOUD)).children[0], { width: 2 });
  else for (let i = 0; i < 6; i++) {
    const s = new THREE.Mesh(PUFFS[i % 3], CLOUD_MAT);
    s.position.set(Math.cos(i * 2.1) * 2.2, (i % 2) * 0.8, Math.sin(i * 2.1) * 1.6);
    grp.add(s);
  }
  // a ring on the ground marks where the burst will land; the cloud sits high so it doesn't hide the houses
  const ring = new THREE.Mesh(new THREE.RingGeometry(w.r - 0.4, w.r, 40).rotateX(-Math.PI / 2), RING_MAT);
  ring.position.set(0, groundAt(g.sim, w.x, w.z) + 0.3 - 22, 0);
  ring.renderOrder = 4;
  grp.add(ring);
  grp.position.set(w.x - 20, 22, w.z);
  world.scene.add(grp);
  return { grp, w, life: 3 + w.len };
}

function begin(i) {
  levelIndex = i;
  hud.hideMessages(); // nothing carries over from the last ward or the title
  for (const c of clouds.splice(0)) {
    world.scene.remove(c.grp);
    c.grp.children.at(-1).geometry.dispose(); // the ring is the only per-cloud geometry
  }
  hud.clearTags();
  const lv = levelAt(i);
  world.resetView(); // every ward starts on the whole-ward view
  $('tip').hidden = true;
  $('hud').inert = false;
  g = startLevel(world, lv, events);
  if (lv.substation) {
    // where a drain must start or end to protect the substation (game.js SUB_RING); it goes once one does
    subRing = new THREE.Mesh(new THREE.RingGeometry(SUB_RING - 0.6, SUB_RING, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#3d8fd6', transparent: true, opacity: 0.85, depthTest: false }));
    subRing.renderOrder = 4;
    subRing.position.set(lv.substation.x, groundAt(g.sim, lv.substation.x, lv.substation.z) + 0.3, lv.substation.z);
    world.layer.add(subRing);
  } else subRing = null;
  $('ward-name').textContent = lv.name;
  goalText = '';
  $('goal').textContent = lv.goal ? `Ward goal: ${lv.goal.text}` : '';
  $('goal').hidden = !lv.goal;
  pad.clear();
  renderTraceBar(lv.tools);
  buildRoute();
  showFoam(false);
  if (g.dir) g.dir.habits = habits();
  const fav = g.dir && favouriteSide(g.dir.habits);
  return fav ? ` I remember you: you always build to the ${fav} of the hospital. I'll come from the sides you leave open.` : '';
}

function play(i) {
  if (levelAt(i).survive) return playSurvive(i);
  mode = 'play';
  trailer = false;
  $('scene').style.cursor = ''; // the title's grab/pointer cursor stays on the title
  $('scene').tabIndex = 0;
  $('scene').setAttribute('aria-label', '3D map of the ward. Click or drag here to place what you drew, or use the arrow keys and Enter.');
  kbAt = kbFrom = lineFrom = null;
  hidePreview();
  $('title').hidden = $('result').hidden = true;
  $('paper').hidden = $('doodles').hidden = true; // the wards paint their own stormy sky
  $('hud').hidden = false;
  world.resize();
  const remembers = begin(i);
  pad.fit();
  stopTutorial();
  closePause();
  countdown = 0;
  if (i < 0) startTutorial();
  else if (demo) {
    g.paused = false; // the demo starts the storm at once: no cards, no countdown
    if (levelAt(i).taunt) hud.directorMsg(`<strong>Monsoon AI:</strong> “${levelAt(i).taunt}”`, 5000);
  } else startCards(levelAt(i), remembers);
}

// Ward start: one message at a time, in one card placed clear of the hospital and the family tags: the Monsoon AI's
// taunt, the job (first visit only), then the ward's story. The storm's countdown starts when the last one is closed.
function startCards(lv, remembers) {
  const first = !store.get(`dm-seen-${lv.id}`);
  store.set(`dm-seen-${lv.id}`, '1');
  const cards = [
    lv.taunt && `<b>Monsoon AI:</b> “${lv.taunt}${remembers}”`,
    first && jobHtml(lv),
    lv.twists?.some((t) => t.clog) && '<b>Lake foam blocks drains.</b> When white foam piles up on the drain, <b>click it</b> to clear it, or the water has nowhere to go.',
    lv.blurb && `${lv.blurb}${!first && lv.newTools?.length ? ` <b>New here: ${toolNames(lv.newTools).join(' and ')}.</b>` : ''}${!first && lv.goal ? ` <b>Your job here:</b> ${lv.goal.text.replace(/^./, (c) => c.toLowerCase())}, and keep the hospital dry.` : ''}`,
  ].filter(Boolean);
  g.paused = true;
  const guided = first ? (lv.newTools || []).filter((k) => GUIDED.includes(k)) : [];
  const show = (k) => {
    if (k === cards.length) return ($('coach').hidden = true), clearSpot(), fitCoach(true), introTool(guided, startCountdown);
    coach(cards[k], null, { label: k === cards.length - 1 ? 'Start the storm' : 'Next', big: k === cards.length - 1, run: () => show(k + 1) });
    requestAnimationFrame(() => fitCoach()); // after the tags have been placed for this frame
  };
  show(0);
}

// Put the coach card where it covers the least of the hospital and the family tags (not on phones: there it sits
// full width under the status bar).
function fitCoach(reset) {
  const el = $('coach');
  el.style.cssText = '';
  if (reset || innerWidth <= 720 || !g) return;
  const top = $('hud').querySelector('.status').getBoundingClientRect().bottom + 8;
  const hs = g.level.hospital, h = toScreen(world, hs.x, groundAt(g.sim, hs.x, hs.z) + 2, hs.z);
  const avoid = [...$('labels').children].filter((t) => !t.hidden).map((t) => t.getBoundingClientRect())
    .concat({ left: h.x - 70, right: h.x + 70, top: h.y - 60, bottom: h.y + 60 });
  const spots = ['', 'left: 16px; right: auto;', `top: ${top}px; bottom: auto;`, `left: 16px; right: auto; top: ${top}px; bottom: auto;`];
  const cost = (css) => {
    el.style.cssText = css;
    const r = el.getBoundingClientRect();
    if (r.top < 0 || r.bottom > innerHeight) return Infinity; // a short sideways phone: never push the card off the screen
    return avoid.reduce((s, a) => s + Math.max(0, Math.min(r.right, a.right) - Math.max(r.left, a.left)) * Math.max(0, Math.min(r.bottom, a.bottom) - Math.max(r.top, a.top)), 0);
  };
  const best = spots.map((css) => [cost(css), css]).sort((a, b) => a[0] - b[0])[0][1];
  el.style.cssText = best;
}

// A ward that brings in tools nobody has tried yet (Ward 3's pump and rain garden) teaches each in a short guided
// step, as the practice does: the storm waits while you draw it and place it once. Skippable.
const GUIDED = ['pump', 'garden'];
let intro = null; // { key, next }: the tool this step waits for
function introTool(keys, done) {
  if (!keys.length) {
    intro = null;
    $('coach').hidden = true; // the countdown waits while a card is open
    clearSpot();
    setTrace(null, true);
    return done();
  }
  const k = keys[0], d = DRAWABLES[k], next = () => introTool(keys.slice(1), done);
  intro = { key: k, next };
  g.ink = INK.max; // a free one, to learn it
  setTrace(k, true);
  coach(`<b>New tool: ${d.name.toLowerCase()}.</b> ${d.does} ${d.hint} on the notebook (trace the grey outline), then drag it onto the map. The storm waits.`, 'pad', null, { label: 'Skip', run: () => ((intro = null), next()) });
}

// The first time you play a ward: what its job is, and what any new tool does.
function jobHtml(lv) {
  const tools = (lv.newTools || []).map((k) => `<li><b>${DRAWABLES[k].name}</b> (${DRAWABLES[k].hint.toLowerCase()}): ${DRAWABLES[k].does}</li>`).join('');
  const combo = COMBOS.find((c) => (lv.newTools || []).some((k) => k === c.a || k === c.b) && lv.tools.includes(c.a) && lv.tools.includes(c.b));
  const name = (k) => DRAWABLES[k].name.toLowerCase();
  return `<b>Your job here:</b> ${lv.goal.text.replace(/^./, (c) => c.toLowerCase())}, and keep the hospital dry. ${lv.goal.hint}${tools ? `</p><p><b>New here:</b></p><ul class="coach-tools">${tools}</ul><p>` : ''}${combo ? ` <b>Combo to try:</b> a ${name(combo.a)} next to a ${name(combo.b)}.` : ''}`;
}

// ---- ward jobs on the map: the ambulance road, the clogging foam --------------------------------

// both transparent so they draw after the water (with no depth test they write no depth, so the water would cover them)
const ROAD_GEO = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
const ROAD_OK = new THREE.MeshBasicMaterial({ color: '#f2c230', transparent: true, depthTest: false, toneMapped: false });
// flooded road: red and white diagonal stripes (a road-works barrier), tiling across cells, so it reads apart from
// the hospital's flashing sign
const ROAD_BAD = new THREE.MeshBasicMaterial({ map: (() => {
  const c = document.createElement('canvas'), x = c.getContext('2d');
  c.width = c.height = 32;
  x.fillStyle = '#f4f6f2'; x.fillRect(0, 0, 32, 32);
  x.fillStyle = '#d8323c';
  for (let k = -32; k < 64; k += 16) { x.beginPath(); x.moveTo(k, 0); x.lineTo(k + 8, 0); x.lineTo(k + 8 - 32, 32); x.lineTo(k - 32, 32); x.fill(); }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
})(), transparent: true, depthTest: false, toneMapped: false });
let road = [];
function buildRoute() {
  road = g.route.map((c, k) => {
    const m = new THREE.Mesh(ROAD_GEO, ROAD_OK);
    m.position.set(c.x, groundAt(g.sim, c.x, c.z) + 0.1, c.z);
    m.renderOrder = 3;
    m.visible = k % 2 === 0; // dashes
    world.layer.add(m);
    return m;
  });
}
function syncRoute() {
  const bad = new Set(g.flooded);
  g.route.forEach((c, k) => {
    const m = road[k];
    m.material = bad.has(c) ? ROAD_BAD : ROAD_OK;
    m.visible = bad.has(c) || k % 2 === 0; // flooded parts show solid red
    m.position.y = g.sim.ground[idx(c.x, c.z)] + g.sim.water[idx(c.x, c.z)] + 0.1; // rides on top of the water
  });
}

const FOAM_MAT = toon('#f4f6f2', { flatShading: true });
const FOAM_GEO = new THREE.IcosahedronGeometry(0.9, 0);
const foam = new THREE.Group();
for (let k = 0; k < 7; k++) {
  const m = new THREE.Mesh(FOAM_GEO, FOAM_MAT);
  m.position.set(Math.cos(k * 2.4) * 1.6, 0.3 + (k % 3) * 0.35, Math.sin(k * 2.4) * 1.6);
  m.scale.setScalar(0.7 + (k % 3) * 0.3);
  foam.add(m);
}
world.scene.add(foam);
function showFoam(on) {
  const o = g.level.outlets?.[0];
  foam.visible = on && !!o;
  if (foam.visible) foam.position.set(o.x, groundAt(g.sim, o.x, o.z) + 0.4, Math.min(o.z, 61));
  if (!on) hud.untag('foam');
}

// 3-2-1 before the rain starts: time to read the goal and the Monsoon AI's taunt (you can already draw)
let countdown = 0;
function startCountdown() {
  countdown = 5;
  g.paused = true;
  showCount('5');
}
// the countdown digit goes where nothing needs reading: the first of a few spots clear of the hospital, the substation
// and every family tag (in the middle it sat on the hospital at the start of a ward)
const COUNT_SPOTS = [[0.5, 0.42], [0.25, 0.4], [0.75, 0.4], [0.5, 0.68], [0.25, 0.68], [0.75, 0.68]];
// a spot on the map (never the notebook, the status bar or the Monsoon AI strip), as screen x, y
function countSpot() {
  const f = world.free || { left: 0, top: 0, right: innerWidth, bottom: innerHeight }, at = ([fx, fy]) => [f.left + fx * (f.right - f.left), f.top + fy * (f.bottom - f.top)];
  if (!g || mode !== 'play') return at(COUNT_SPOTS[0]);
  const pts = [g.level.hospital, g.level.substation].filter(Boolean).map((o) => toScreen(world, o.x, groundAt(g.sim, o.x, o.z) + 1.5, o.z));
  for (const t of hud.tags.values()) { const r = !t.hidden && t.getBoundingClientRect(); if (r?.width) pts.push({ x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 }); }
  return COUNT_SPOTS.map(at).find(([x, y]) => pts.every((q) => Math.abs(q.x - x) > 110 || Math.abs(q.y - y) > 100)) || at(COUNT_SPOTS[0]);
}
function showCount(text) {
  const el = $('countdown');
  el.hidden = !text;
  el.textContent = text;
  if (text) { const [x, y] = countSpot(); el.style.left = `${x}px`; el.style.top = `${y}px`; }
  el.classList.remove('tick');
  void el.offsetWidth; // restart the pop for each number
  el.classList.add('tick');
}
function tickCountdown(dt) {
  if (!countdown || paused) return;
  if (!$('coach').hidden) return void ($('countdown').hidden = true); // the first-visit job card holds the countdown, out of sight
  const shown = Math.ceil(countdown);
  countdown = Math.max(0, countdown - dt);
  if (!countdown) {
    showCount('Go!');
    sfx.tick(true);
    setTimeout(() => !countdown && $('countdown').textContent === 'Go!' && showCount(''), 700);
    g.paused = false;
  } else if (Math.ceil(countdown) !== shown) showCount(String(Math.ceil(countdown))), sfx.tick();
}

// the one thing that cost the most in a ward, in a line (null for a three-star ward)
function wentWrong(r) {
  const lost = r.groups.find((f) => f.state === 'caught'), waiting = r.groups.find((f) => f.state === 'waiting');
  const name = (f) => f.house.family;
  if (r.why === 'hospital') return 'Water got into the hospital, so the first star was lost. When its meter flashes, wall off or drain the side the flashing hospital sign points from.';
  if (lost) return `${name(lost)} waited too long. When a tag turns pink, draw a ladder and click right by their house straight away.`;
  if (!r.stars[0]) return 'Fewer than half the people stayed safe. Send a ladder as soon as a family\'s tag turns pink.';
  if (r.powerCut) return r.subDrain ? 'The substation flooded: your drain beside it was too small for the cloudbursts. Add a wall uphill of the substation, or a second drain in the blue circle.'
    : 'The substation flooded. Draw a river that starts or ends in the blue circle beside it, before the cloudburst at 0:28.';
  if (waiting) return `${name(waiting)} were still waiting for help when the rain stopped. Send a ladder the moment a tag turns pink.`;
  return null;
}
function showTip(text, r, go) {
  hud.hideMessages();
  $('tip-text').textContent = hud.tapWords(text);
  $('tip-replay').hidden = !(g.rec?.length > 2);
  $('tip').hidden = false;
  $('hud').inert = true; // a real modal, like the pause card: Tab can't reach Restart behind it
  const close = () => (($('tip').hidden = true), ($('hud').inert = false));
  $('tip-go').onclick = () => (close(), go());
  $('tip-replay').onclick = () => (close(), showResult(r), startReplay());
  $('tip').onkeydown = (e) => e.key === 'Escape' && (e.stopPropagation(), close(), go());
  $('tip-go').focus({ preventScroll: true });
}

function showResult(r) {
  mode = 'result';
  $('result').classList.remove('survive');
  awardBadges(r);
  $('hud').hidden = true; // the notebook and meters don't belong behind the results (they peek out under the card on phones)
  countdown = 0;
  showCount('');
  hud.hideMessages();
  hud.clearTags();
  idle = 0;
  if (r.level.endless) return showEndless(r);
  wardResults[r.level.id] = r; // this session's latest result per ward: the campaign line sums all three, once each
  const last = levelIndex === LEVELS.length - 1;
  const all = LEVELS.map((lv) => wardResults[lv.id]);
  const campaign = last && all.every(Boolean) ? all.reduce((t, x) => ({ safe: t.safe + x.safe, total: t.total + x.total, saved: t.saved + x.saved }), { safe: 0, total: 0, saved: 0 }) : null;
  const got = r.stars.filter(Boolean).length;
  const key = `dm-stars-${r.level.id}`;
  const best = got > (+store.get(key) || 0); // read before it is overwritten
  store.set(key, Math.max(got, +store.get(key) || 0));
  // one rule everywhere: home, rescued or on a roof is safe (the people count, the star and the list agree); anyone the
  // water caught, or still waiting for help when the storm ended, was left behind
  const caughtN = r.groups.filter((f) => !SAFE.includes(f.state)).length, under = r.safe * 2 < r.total;
  const starLines = [
    r.why === 'hospital' ? 'The hospital stayed open (it flooded)' : 'The hospital stayed open and half the people were safe',
    // say why the cross is there, so "everyone safe" and "left behind" never seem to disagree
    caughtN ? `Nobody was left behind (${caughtN} ${caughtN > 1 ? 'families were' : 'family was'} not reached in time)` : under ? 'Nobody was left behind (needs half the people safe)' : 'Nobody was left behind',
    r.stars[2] || !under ? r.level.goal.text : `${r.level.goal.text} (needs half the people safe)`,
  ];
  const starSpans = [0, 1, 2].map((k) => `<span class="star${r.stars[k] ? ' got' : ''}" style="--d:${200 + k * 140}ms">${r.stars[k] ? '★' : '☆'}</span>`).join('');
  $('result-stars').innerHTML = `<span aria-hidden="true">${starSpans}</span><span class="sr-only">${got} of 3 stars.</span>
    <small>You vs the Monsoon AI: ${r.stars.map((ok, k) => `${ok ? '✓' : '✗'} ${starLines[k]}`).join(' · ')}</small>`;
  $('result-stars').classList.toggle('best', best);
  const fate = { home: 'stayed dry (safe)', safe: 'rescued (safe)', roof: 'on their roof (safe, not yet rescued)', waiting: 'still waiting for help when the storm ended (not safe)', caught: 'caught by the water (not safe)' };
  $('result-families').innerHTML = r.groups
    .map((f) => `<li class="${SAFE.includes(f.state) ? '' : 'lost'}"><b>${f.house.family}</b>: ${fate[f.state] || f.state}</li>`)
    .join('');
  $('result-title').textContent =
    r.why === 'hospital' ? `${r.safe} of ${r.total} people safe, but the hospital flooded` : r.safe === r.total ? `${r.level.name} came through` : `${r.safe} of ${r.total} people kept safe`;
  // what each missing star needs, in the player's words
  const needs = [
    r.why === 'hospital' ? 'keep the hospital dry (when its meter flashes, wall off or drain the side the flashing hospital sign marks)' : `keep half the people safe (when a tag turns pink, send ${rescuersIn(r.level)})`,
    `leave nobody behind (send ${rescuersIn(r.level)} as soon as a tag turns pink)`,
    r.level.goal.text.replace(/^./, (c) => c.toLowerCase()),
  ].filter((t, k) => !r.stars[k]);
  $('result-sub').textContent =
    !got ? `No stars yet. To earn one: ${needs[0]}.`
      : got === 3 ? (campaign ? `Across all three wards you kept ${campaign.safe} of ${campaign.total} people safe and avoided about ${hud.rupees(campaign.saved)} of damage.` : 'Three stars: you beat the Monsoon AI in this ward.')
      : `${needs.length > 1 ? 'Two more stars' : 'One more star'}: ${needs.join(', and ')}.`; // the stars above already say how many
  const avg = totals.drawings ? totals.ms / totals.drawings : 0;
  $('result-stats').innerHTML = [
    [`${r.safe} of ${r.total}`, 'people safe'],
    [hud.rupees(r.saved), `damage avoided (estimate; ${hud.rupees(r.baselineDamage)} if nobody acted)`],
    ...(totals.drawings ? [[`${avg.toFixed(1)} ms`, `per drawing, on ${ai.backends[ai.active]?.device || 'this computer'}`]] : []),
  ].map(([a, b]) => `<div class="stat"><strong>${a}</strong><span>${b}</span></div>`).join('');
  $('learned').innerHTML = r.used.length
    ? `<p><b>In the real city</b></p>${r.used.map((k) => `<p><b>${DRAWABLES[k].name}.</b> ${DRAWABLES[k].fact}</p>`).join('')}`
    : '<p>Next time, try drawing a fence in front of the houses, or a river to dig a drain.</p>';
  $('next').textContent = last ? 'Try the endless storm' : `Next ward: ${LEVELS[levelIndex + 1].name}`;
  $('next').hidden = last && !wardsDone(); // the endless storm stays locked until Ward 3 is won, as the map says
  $('to-map').hidden = false;
  $('result-ai-fold').hidden = false;
  closeAIFold();
  $('result').hidden = false;
  $('result').scrollTop = 0; // open on the headline and stars, whatever was scrolled last time
  $('replay-btn').hidden = !(g.rec?.length > 2);
  hud.drawChart(r.series, r.baseline, r.level.duration);
  // a rough ward (or a run with no star): offer the replay first
  const retryFirst = !got || (got <= 1 && !last) || $('next').hidden; // no star this time: play it again comes first, even with an older best
  $('retry').className = retryFirst ? 'primary' : 'ghost';
  $('next').className = retryFirst ? 'ghost' : 'primary';
  $('result-actions').prepend(retryFirst ? $('retry') : $('next'));
  (retryFirst ? $('retry') : $('next')).focus({ preventScroll: true });
}
$('next').onclick = () => {
  if (levelIndex === SECRET) return turnPage('Doodle Monsoon', toTitle);
  if (levelIndex === LEVELS.length) {
      go(0);
  } else go(levelIndex + 1);
};

// the endless storm has no stars: just how long the hospital held, against your best
function showEndless(r) {
  const secs = Math.floor(r.time), best = +store.get('dm-best-endless') || 0;
  store.set('dm-best-endless', Math.max(secs, best));
  $('result-title').textContent = `The hospital held for ${clock(secs)}`;
  $('result-stars').innerHTML = `<small>${secs > best ? (best ? `A new best. Your old best was ${clock(best)}.` : 'Your first endless storm.') : `Your best is ${clock(best)}.`}</small>`;
  $('result-sub').textContent = r.combos.length
    ? `You found ${r.combos.length} combo${r.combos.length > 1 ? 's' : ''}. Tools placed side by side work harder against heavier rain.`
    : 'Wall the hospital in, keep pumps running beside it, and try combos: a wall next to a drain, a pump beside a rain garden.';
  $('result-families').innerHTML = r.groups.map((f) => `<li class="${f.state === 'caught' ? 'lost' : ''}"><b>${f.house.family}</b>: ${f.state === 'caught' ? 'had to be rescued after the storm' : 'safe'}</li>`).join('');
  $('result-stats').innerHTML = [[clock(secs), 'the hospital stayed open'], [`${r.safe} of ${r.total}`, 'people safe']]
    .map(([a, b]) => `<div class="stat"><strong>${a}</strong><span>${b}</span></div>`).join('');
  $('learned').innerHTML = '';
  $('next').textContent = 'Start over from Ward 1';
  $('next').hidden = false;
  $('to-map').hidden = false;
  $('result-ai-fold').hidden = false;
  closeAIFold();
  $('result').hidden = false;
  $('result').scrollTop = 0; // open on the headline and stars, whatever was scrolled last time
  $('replay-btn').hidden = !(g.rec?.length > 2);
  hud.drawChart(r.series, [], Math.max(1, secs));
  $('result-actions').prepend($('retry'));
  $('retry').className = 'primary';
  $('next').className = 'ghost';
  $('retry').focus({ preventScroll: true });
}
$('retry').onclick = () => go(levelIndex);
$('to-map').onclick = () => turnPage('Doodle Monsoon', toTitle);
// the speed test is for the curious (and the judges): folded away, and only run when opened
const closeAIFold = () => ($('result-ai-fold').open = false);
$('result-ai-fold').addEventListener('toggle', () => $('result-ai-fold').open && showAIProof($('result-ai'), lastSketch));

// ---- moving between screens: a notebook page falls over the screen, names the next one, and turns away ----
let turning = false;
let swapped = false, queued = null;
function turnPage(label, swap) {
  // while the page is still coming down, a second click is a double click: ignore it. Once the new screen is up
  // (the page is turning away), a click on it is real: run it right after this turn ends.
  if (turning) return void (swapped && (queued = [label, swap]));
  turning = true;
  swapped = false;
  sfx.page();
  const page = $('page');
  $('page-label').textContent = label;
  page.hidden = false;
  const flat = 'perspective(1600px) rotateY(0deg)', lifted = 'perspective(1600px) rotateY(-100deg)';
  const ease = EASE.inOut; // strong ease-in-out: the page moves across the whole screen
  const anim = (frames, ms, delay = 0) =>
    page.animate(reduceMotion ? frames.map(({ opacity }) => ({ opacity })) : frames, { duration: reduceMotion ? 160 : ms, delay, easing: ease, fill: 'both' });
  anim([{ transform: lifted, opacity: 0.4 }, { transform: flat, opacity: 1 }], 240).finished.then(() => {
    swap();
    swapped = true;
    return anim([{ transform: flat, opacity: 1 }, { transform: lifted, opacity: 0.4 }], 300).finished;
  }).finally(() => {
    page.hidden = true;
    page.getAnimations().forEach((a) => a.cancel());
    turning = false;
    const q = queued;
    queued = null;
    if (q) turnPage(...q);
  });
}
const go = (i) => turnPage(levelAt(i).name, () => play(i));

// the title: a 3D Bengaluru (diorama.js) with a rain cloud over each ward. Scroll sideways to fly from cloud to cloud.
const DOODLES = {
  practice: '<path d="M30 30h140M30 50h140M50 18v46M80 18v46M110 18v46M140 18v46"/><path class="water" d="M20 66c12-5 20 5 32 0s20 5 32 0"/>',
  koramangala: '<rect x="62" y="22" width="76" height="40" rx="3"/><path class="warm" d="M104 14l-14 24h14l-10 22"/><path class="water" d="M30 66c14-5 24 5 38 0s24 5 38 0 24 5 38 0"/>',
  silkboard: '<rect x="40" y="20" width="110" height="34" rx="6"/><path d="M50 30h20M80 30h20M110 30h20"/><circle cx="62" cy="58" r="6"/><circle cx="128" cy="58" r="6"/><path class="water" d="M20 66c14-5 24 5 38 0s24 5 38 0 24 5 38 0 24 5 30 0"/>',
  bellandur: '<path d="M40 64V14h26v50M78 64V24h24v40M114 64V30h22v34"/><path d="M48 24h10M48 36h10M86 34h8M120 40h10"/><path class="water" d="M20 68c14-5 24 5 38 0s24 5 38 0 24 5 38 0 24 5 30 0"/><circle class="water" cx="160" cy="58" r="5"/>',
  survive: '<path d="M40 64V30h20v34M118 64V18h30v46"/><path d="M124 28h6M136 28h6M124 40h6M136 40h6"/><circle cx="86" cy="34" r="5"/><path d="M86 39v14l-6 10M86 53l6 10M86 44l-8 6M86 44l9-4"/><path class="water" d="M20 62c14-5 24 5 38 0s24 5 38 0 24 5 38 0 24 5 30 0"/>',
  endless: '<path d="M54 40c-14 0-14-20 2-18 4-14 26-14 30 0 14-6 26 6 18 18z"/><path class="water" d="M62 50l-6 14M80 50l-6 14M98 50l-6 14M116 50l-6 14M134 44l-6 14"/>',
};
let picked = -1, titlePages = [], titleRec = 0; // -1: nothing selected
function renderTitle() {
  const endlessOpen = wardsDone();
  const best = +store.get('dm-best-endless') || 0;
  // the secret ward is not on the map at all until it is unlocked: no cloud, no label, no padlock
  titlePages = [[-1, PRACTICE], ...LEVELS.map((lv, i) => [i, lv]), [LEVELS.length, ENDLESS], ...(secretOpen() ? [[SECRET, SURVIVE]] : [])].map(([i, lv]) => {
    const locked = lv.endless && !endlessOpen, stars = +store.get(`dm-stars-${lv.id}`) || 0;
    if (lv.survive) {
      const played = !!store.get('dm-survive-played');
      return {
        i, lv, locked: false, stars, done: store.get(`dm-stars-${lv.id}`) != null,
        kicker: 'Secret ward', label: played ? lv.name : '???', name: lv.name, goal: lv.goal.text,
        foot: `<span class="ward-stars" aria-label="${stars} of 3 stars">${starText(stars)}</span>`,
      };
    }
    return {
      i, lv, locked, stars,
      done: i < 0 ? !!store.get('dm-practised') : !lv.endless && store.get(`dm-stars-${lv.id}`) != null,
      kicker: i < 0 ? 'Practice' : lv.endless ? 'Endless' : `Ward ${i + 1}`,
      name: i < 0 ? 'Practice ward' : lv.name,
      goal: locked ? `Locked: earn at least 1 star in Ward ${LEVELS.length} to unlock the storm that never stops.` : i < 0 ? 'Learn the wall, drain, ladder and boat. About 2 minutes.' : lv.goal.text,
      foot: i < 0 ? `<span class="ward-note">${store.get('dm-practised') ? 'done before' : 'start here'}</span>`
        : lv.endless ? `<span class="ward-note">${best ? `best ${Math.floor(best / 60)}:${String(best % 60).padStart(2, '0')}` : ''}</span>`
        : `<span class="ward-stars" aria-label="${stars} of 3 stars">${starText(stars)}</span>`,
    };
  });
  titleRec = recommended();
  diorama.setDone(titlePages.map((p) => p.done && (p.i < 0 || p.lv.endless || wardWon(p.lv.id)))); // won wards are dry and sunny on the map; a lost one stays rainy
  diorama.setSecret(secretOpen() && !!store.get('dm-secret-seen')); // a first unlock is revealed by revealSecret()
  // one label per cloud; clicking a label selects that ward and asks to enter it. A locked one shows a padlock and why.
  // Stickers show progress: 'try again' on a ward played but not won, the stars a ward earned, a tick on the practice,
  // and 'next' on the one to play now.
  const lost = (p) => p.done && p.i >= 0 && !p.lv.endless && !p.lv.survive && !wardWon(p.lv.id); // played, no star yet
  const sticker = (p, k) => lost(p) ? '<span class="sticker retry" aria-hidden="true">try again</span>'
    : k === titleRec ? '<span class="sticker next" aria-hidden="true">next</span>'
    : p.done && p.i >= 0 ? `<span class="sticker stars" aria-hidden="true">${starText(p.stars)}</span>`
    : p.done ? '<span class="sticker stars" aria-hidden="true">✓</span>'
    : p.lv.endless && best ? `<span class="sticker stars" aria-hidden="true">${Math.floor(best / 60)}:${String(best % 60).padStart(2, '0')}</span>` : '';
  const LOCK = '<svg class="lock" viewBox="0 0 12 12" aria-hidden="true"><rect x="2" y="5.5" width="8" height="5.5" rx="1"/><path d="M4 5.5V4a2 2 0 0 1 4 0v1.5"/></svg>';
  $('cloud-tags').replaceChildren(
    ...titlePages.map((p, k) => {
      const b = Object.assign(document.createElement('button'), { type: 'button', onclick: () => openWard(k) });
      b.innerHTML = p.locked ? `${LOCK}${p.kicker}<span class="lock-tip">Earn at least 1 star in Ward ${LEVELS.length} to unlock it.</span>` : (p.label ?? p.kicker) + sticker(p, k);
      if (p.lv.survive) b.classList.add('secret');
      b.classList.toggle('locked', !!p.locked); // !!: undefined would flip the class instead of removing it
      const progress = lost(p) ? ', no stars yet: try again' : k === titleRec ? ', play this next' : p.done && p.i >= 0 ? `, ${p.stars} of 3 stars` : p.done ? ', done' : '';
      b.setAttribute('aria-label', p.locked ? `${p.kicker}: locked. Earn at least 1 star in Ward ${LEVELS.length} to unlock it.` : `${p.kicker}: ${p.label === '???' ? 'not played yet' : p.name}${progress}`);
      b.onpointerenter = () => (tagHover = k);
      b.onpointerleave = () => tagHover === k && (tagHover = -1);
      return b;
    }),
  );
  // nothing is selected at first; the cloud a player most likely wants pulses gently
  diorama.setPulse(titleRec);
  deselect(true);
}
// practice first time, then the first ward without 3 stars
const recommended = () => (!store.get('dm-practised') ? 0 : 1 + Math.max(0, LEVELS.findIndex((lv) => !wardWon(lv.id)))); // the first ward with no star yet
function pickWard(k, instant, dir = k > picked ? 1 : -1) {
  const changed = k !== picked, fromNone = picked < 0;
  picked = k;
  diorama.setFocus(k);
  const p = titlePages[k];
  $('ward-card').innerHTML = `<svg viewBox="0 0 190 76" aria-hidden="true">${DOODLES[p.lv.id]}</svg>
    <span class="kicker">${p.kicker}<small>${p.name}</small></span><span class="ward-goal">${p.goal}</span>
    <span class="ward-foot">${p.foot}<button class="play${p.locked ? ' locked' : ''}" type="button" ${aiReady && !p.locked ? '' : 'disabled'}>${p.locked ? 'Locked' : 'Play'}</button></span>`;
  $('ward-card').querySelector('.play').onclick = () => openWard(picked); // Play asks first: only 'Enter ward' starts a level
  [...$('cloud-tags').children].forEach((b, n) => b.setAttribute('aria-current', String(n === k)));
  $('ward-card').closest('.ward-pick').classList.remove('none');
  if (fromNone) showCard(instant);
  // the card arrives from the side you moved toward
  else if (changed && !instant) motion($('ward-card'), [{ opacity: 0, transform: `translateX(${dir * 24}px)` }, { opacity: 1, transform: 'none' }], 180);
}
// nothing selected: no card, no highlighted cloud, just the hint and the arrows
function deselect(instant) {
  picked = -1;
  diorama.setFocus(-1);
  [...$('cloud-tags').children].forEach((b) => b.setAttribute('aria-current', 'false'));
  $('ward-card').closest('.ward-pick').classList.add('none');
  hideCard(instant);
}
// the small card fades and slides instead of vanishing; it keeps its space so the camera framing never jumps
let cardShown = true;
function showCard(instant) {
  cardShown = true;
  $('ward-card').classList.remove('gone');
  $('ward-card').removeAttribute('aria-hidden');
  $('ward-card').querySelector('.play')?.removeAttribute('tabindex');
  if (!instant) motion($('ward-card'), [{ opacity: 0, transform: 'translateY(12px)' }, { opacity: 1, transform: 'none' }], 200);
}
function hideCard(instant) {
  cardShown = false;
  $('ward-card').setAttribute('aria-hidden', 'true');
  $('ward-card').querySelector('.play')?.setAttribute('tabindex', '-1');
  const gone = () => !cardShown && $('ward-card').classList.add('gone');
  if (instant) return gone();
  motion($('ward-card'), [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(12px)' }], 160).finished.then(gone, () => {});
}
// a locked ward: select it, shake the card and the label, a soft 'nope', and no confirm card
function lockedNudge(k) {
  sfx.locked();
  if (reduceMotion) return;
  const shake = [{ transform: 'translateX(0)' }, { transform: 'translateX(-7px)' }, { transform: 'translateX(6px)' }, { transform: 'translateX(-4px)' }, { transform: 'translateX(0)' }];
  $('ward-card').animate(shake, { duration: 320, easing: 'ease-out' });
  $('cloud-tags').children[k]?.animate(shake, { duration: 320, easing: 'ease-out', composite: 'add' });
}
// clicking a cloud or its label selects that ward and opens the confirm card (a locked one just shows why)
function openWard(k) {
  if (k !== picked) pickWard(k);
  if (titlePages[k].locked) return lockedNudge(k);
  sfx.select();
  if (aiReady) openEnter(k);
}

// the confirm card: name, goal, your best, the tools; Enter/Space on 'Enter ward' confirms, Esc or Cancel goes back
let enterFor = 0;
function openEnter(k) {
  const p = titlePages[k], lv = p.lv;
  enterFor = k;
  $('enter-doodle').innerHTML = DOODLES[lv.id];
  $('enter-kicker').textContent = p.kicker;
  $('enter-title').textContent = p.name;
  $('enter-goal').textContent = p.goal;
  $('enter-best').innerHTML = p.foot;
  $('enter-tools-label').textContent = lv.survive ? 'Controls' : 'Tools';
  $('enter-tools').textContent = !lv.survive ? toolNames(lv.tools).join(', ').replace(/^./, (c) => c.toUpperCase())
    : matchMedia('(pointer: coarse)').matches ? 'Joystick to move, buttons to climb and help'
    : 'WASD / arrow keys to move, Shift to run, Space to climb, E to help';
  // a first-timer picking a ward gets the practice offer on this same card: one card, one decision
  const first = firstTime(p.i);
  $('enter-first').hidden = $('enter-skip').hidden = !first;
  // the practice teaches four tools: name the ward's others too, so the card never seems to leave any out
  const taught = ['wall', 'drain', 'ladder', 'boat'], more = lv.tools ? lv.tools.filter((t) => !taught.includes(t)) : [];
  $('enter-first').innerHTML = `<b>First time?</b> Try the 2-minute practice: it teaches the wall, drain, ladder and boat that save people.${more.length ? ` This ward also has the ${orList(toolNames(more)).replace(/ or (?=[^,]*$)/, ' and ')}.` : ''}`;
  $('enter-skip').textContent = `Skip to ${p.i === LEVELS.length ? 'the endless storm' : `Ward ${p.i + 1}`}`;
  $('enter-go').textContent = first ? 'Play the practice' : p.i < 0 ? 'Start the practice' : 'Enter ward';
  $('title').inert = true; // Tab stays in the card (and the keydown below wraps it)
  hideCard(); // the small card steps aside while the confirm card is open
  clearHover();
  $('enter').hidden = $('enter').inert = false;
  motion($('enter'), [{ opacity: 0 }, { opacity: 1 }], 180);
  motion($('enter').firstElementChild, [{ opacity: 0, transform: 'translateY(12px) scale(0.97)' }, { opacity: 1, transform: 'none' }], 240);
  $('enter-go').focus();
}
function closeEnter(then) {
  $('title').inert = false;
  clearHover();
  $('enter').inert = true; // closed now (keys and clicks go back to the map); the fade below is only the look
  motion($('enter'), [{ opacity: 1 }, { opacity: 0 }], 140).finished.then(() => $('enter').inert && ($('enter').hidden = true), () => {});
  $('cloud-tags').children[enterFor]?.focus({ preventScroll: true }); // back to the cloud it came from
  if (then) return then();
  showCard(); // cancelled: the same ward is still selected
}
$('enter').addEventListener('click', (e) => e.target === $('enter') && closeEnter()); // the dimmed backdrop = Cancel
$('enter').addEventListener('keydown', (e) => {
  if (e.key !== 'Tab') return; // keep Tab inside the card
  const [first, last] = [$('enter-go'), $('enter-cancel')];
  if (e.shiftKey ? document.activeElement === first : document.activeElement === last) (e.preventDefault(), (e.shiftKey ? last : first).focus());
});
$('enter-go').onclick = () => closeEnter(() => (sfx.confirm(), playPicked()));
$('enter-skip').onclick = () => closeEnter(() => (sfx.confirm(), store.set('dm-practised', '1'), playPicked()));
$('enter-cancel').onclick = () => closeEnter();
function playPicked() {
  if (picked < 0) return;
  const { i, locked } = titlePages[picked];
  if (locked || !aiReady) return;
  go(firstTime(i) ? -1 : i);
}
// with nothing selected, the first step of any kind picks the recommended ward; after that they cycle
const stepWard = (d) => (picked < 0 ? pickWard(recommended(), false, d) : pickWard((picked + d + titlePages.length) % titlePages.length, false, d));
$('ward-prev').onclick = () => stepWard(-1);
$('ward-next').onclick = () => stepWard(1);
const closed = (el) => el.hidden || el.inert; // a closing dialog is closed at once, not after its fade
const titleUp = () => mode === 'title' && closed($('enter')) && !turning;
addEventListener('keydown', (e) => {
  if (!titleUp()) return;
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') return e.preventDefault(), stepWard(e.key === 'ArrowLeft' ? -1 : 1);
  // Enter on a selected ward asks to enter it (a focused button handles its own Enter)
  if (e.key === 'Enter' && picked >= 0 && !(document.activeElement instanceof HTMLButtonElement)) return e.preventDefault(), openWard(picked);
});
// horizontal scrolling: one sideways swipe on a trackpad (or one mouse-wheel notch) = one ward (rule in input.js)
const swipe = createSwipe();
let wheelQuiet = 0;
addEventListener('wheel', (e) => {
  if (!titleUp() || e.ctrlKey) return; // a pinch or Ctrl+wheel zooms the page as usual
  e.preventDefault();
  const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? innerHeight : 1; // Firefox reports a mouse wheel in lines
  clearTimeout(wheelQuiet);
  wheelQuiet = setTimeout(swipe.quiet, 160); // the swipe and its coasting have stopped
  const step = swipe.feed((Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) * unit);
  if (step) stepWard(step);
}, { passive: false });
// on the 3D city: drag sideways to fly to the next cloud, click a cloud to open its ward
let titleDown = null;
$('scene').addEventListener('pointerdown', (e) => titleUp() && (titleDown = e.clientX));
$('scene').addEventListener('pointerup', (e) => {
  if (!titleUp() || titleDown == null) return;
  const dx = e.clientX - titleDown;
  titleDown = null;
  if (Math.abs(dx) > 40) return stepWard(dx < 0 ? 1 : -1);
  const k = diorama.pick(e.clientX, e.clientY);
  if (k >= 0) openWard(k);
  else if (picked >= 0) deselect(); // empty map: put everything back
});
// hover: pointermove only notes where the pointer is; the 3D pick runs at most once a frame, in titleFrame
let tagHover = -1, cloudHover = -1, hoverAt = null, hovered = -1;
const clearHover = () => ((tagHover = cloudHover = -1), (hoverAt = null)); // hover never sticks across the confirm card
$('scene').addEventListener('pointermove', (e) => titleUp() && e.pointerType === 'mouse' && (hoverAt = [e.clientX, e.clientY]));
$('scene').addEventListener('pointerleave', () => ((hoverAt = null), (cloudHover = -1), (doodleTag.hidden = true), ($('scene').style.cursor = '')));
function updateHover() {
  if (hoverAt) {
    cloudHover = diorama.pick(...hoverAt);
    $('scene').style.cursor = cloudHover >= 0 ? 'pointer' : 'grab';
    hoverAt = null;
  }
  // a label under the pointer wins, then a cloud under it, then the label keyboard focus is on
  const tags = [...$('cloud-tags').children], focused = document.activeElement?.matches(':focus-visible') ? tags.indexOf(document.activeElement) : -1; // keyboard focus only: a click's focus mustn't stick as hover
  const k = !titleUp() ? -1 : tagHover >= 0 ? tagHover : cloudHover >= 0 ? cloudHover : focused;
  if (k === hovered) return;
  hovered = k;
  diorama.setHover(k);
  tags.forEach((b, n) => b.classList.toggle('hover', n === k));
  if (k >= 0 && (tagHover >= 0 || cloudHover >= 0)) sfx.hover(); // pointer hover only: Tab already has its own focus feedback
}
// Margin doodles (behind the canvas): each one takes the first of its spots that stays clear of the island (+24 px),
// the cloud labels, the title and the ward card, or hides. Only re-placed when something on screen moved.
const DOODLE_SPOTS = [[[0.035, 0.32]], [[0.035, 0.46]], [[0.035, 0.6]], [[0.035, 0.74]], [[0.95, 0.36]], [[0.95, 0.58]], [[0.9, 0.86], [0.1, 0.87], [0.93, 0.66]]];
const DOODLE_SIZE = [[14, 20], [14, 20], [14, 20], [14, 20], [14, 20], [14, 20], [80, 50]];
let doodleKey = '';
function placeDoodles(island, labels, top, bottom) {
  const start = picked < 0 ? labels[titleRec] : null;
  const key = [island.left, island.top, island.right, island.bottom, innerWidth, innerHeight, top, bottom, start?.x, start?.y].map((n) => Math.round((n ?? -1) / 8)).join();
  if (key === doodleKey) return;
  doodleKey = key;
  const keepOut = [
    { left: island.left - 24, top: island.top - 24, right: island.right + 24, bottom: island.bottom + 24 },
    { left: 0, top: 0, right: innerWidth, bottom: top + 4 }, // the title and its buttons
    { left: 0, top: bottom - 4, right: innerWidth, bottom: innerHeight }, // the ward card and arrows
    ...labels.filter(Boolean).map((l) => ({ left: l.x - l.w / 2 - 8, top: l.y - l.h - 8, right: l.x + l.w / 2 + 8, bottom: l.y + 8 })),
  ];
  const clear = (r) => r.left >= 0 && r.right <= innerWidth && keepOut.every((k) => r.right < k.left || r.left > k.right || r.bottom < k.top || r.top > k.bottom);
  const els = [...$('doodles').children];
  els.slice(0, DOODLE_SPOTS.length).forEach((el, n) => {
    const [w, h] = DOODLE_SIZE[n];
    const at = DOODLE_SPOTS[n].map(([fx, fy]) => ({ left: fx * innerWidth - w / 2, top: fy * innerHeight - h / 2, right: fx * innerWidth + w / 2, bottom: fy * innerHeight + h / 2 })).find(clear);
    el.toggleAttribute('hidden', !at); // the attribute: SVG elements have no .hidden property
    if (at) el.style.transform = `translate(${at.left}px, ${at.top}px)`;
  });
  // 'start here' with an arrow, to the left of the recommended cloud's label, while nothing is selected
  const arrow = els.at(-1), r = start && { left: start.x - start.w / 2 - 126, top: start.y - start.h / 2 - 24, right: start.x - start.w / 2 - 16, bottom: start.y - start.h / 2 + 24 };
  arrow.toggleAttribute('hidden', !(r && clear(r)));
  if (!arrow.hasAttribute('hidden')) arrow.style.transform = `translate(${r.left}px, ${r.top}px)`;
}
// lightning, notebook style: a doodled zig-zag bolt, and in a ward a quick paper-white flash of the whole page
function bolt(x, y, page) {
  const el = $('flash');
  el.hidden = false;
  el.classList.toggle('page', !!page);
  el.querySelector('svg').style.transform = `translate(${x - 28}px, ${y}px) rotate(${Math.random() * 16 - 8}deg)`;
  el.getAnimations().forEach((a) => a.cancel());
  el.animate([{ opacity: 0 }, { opacity: 1, offset: 0.15 }, { opacity: 0.4, offset: 0.35 }, { opacity: 0.9, offset: 0.5 }, { opacity: 0 }], { duration: 420, easing: 'linear' })
    .finished.then(() => (el.hidden = true), () => {});
}
// in-game lightning: drawn in the sky below the status bar and the compass, off to one side of the middle column
// where the pills sit. A phone's top third is all HUD: there only the scene flashes.
function skyBolt() {
  const y = Math.max(0, ...['#hud .status', '#sv-compass'].map((q) => document.querySelector(q)).filter((e) => e?.getClientRects().length).map((e) => e.getBoundingClientRect().bottom)) + 8;
  if (y + 168 > innerHeight * 0.45) return;
  const r = Math.random(), x = scene.clientWidth * (r < 0.5 ? 0.1 + r * 0.4 : 0.7 + (r - 0.5) * 0.4); // the map's width: never over the notebook
  bolt(x, y, true);
}
function titleFrame(dt) {
  updateHover();
  const struck = diorama.update(dt, reduceMotion);
  diorama.render();
  // read the layout once, then write: a read after a write would force a layout per label
  const top = $('title').querySelector('.title-head').getBoundingClientRect().bottom, bottom = $('title').querySelector('.ward-pick').getBoundingClientRect().top;
  const rect = world.renderer.domElement.getBoundingClientRect(), tags = [...$('cloud-tags').children];
  // a label and its sticker (★★★, 'next', a best time) are spread as one box: [width, height, centre offset]. The
  // sticker hangs off the top-right corner and can be wider than a short label such as '???'
  const sizes = tags.map((b) => {
    const st = b.querySelector('.sticker'), bw = b.offsetWidth, bh = b.offsetHeight;
    if (!st) return [bw, bh, 0];
    const l = Math.min(0, st.offsetLeft), r = Math.max(bw, st.offsetLeft + st.offsetWidth), t = Math.min(0, st.offsetTop);
    return [r - l + 6, bh - t + 4, (l + r) / 2 - bw / 2];
  });
  if (closed($('enter'))) diorama.setBand(top + 44, bottom - 10); // the camera frames every cloud and label in this strip (held still while the card is open, so the island stays put behind it)
  // never off screen or under the title: clamp with a small margin (labels hang above their point)
  const spots = tags.map((_, k) => {
    const at = diorama.labelAt(k, rect), [w, h, dx] = sizes[k];
    return at && { x: Math.min(innerWidth - w / 2 - 8, Math.max(w / 2 + 8, at.x + dx)), y: Math.min(innerHeight - 8, Math.max(top + h + 4, at.y)), w, h, dx };
  });
  // labels never cover each other: two that overlap are pushed apart, half each, along the shorter overlap
  // (sideways when they sit side by side, up and down when stacked), then kept on screen. A few passes settle six.
  spreadLabels(spots.filter(Boolean), 4, innerWidth - 4, top + 4, innerHeight - 4);
  tags.forEach((b, k) => {
    const at = spots[k];
    b.hidden = !at || (titlePages[k]?.lv.survive && diorama.revealing); // behind the camera, or the secret cloud still rolling in
    if (at) b.style.transform = `translate(${at.x - at.dx}px, ${at.y}px)`;
  });
  placeDoodles(diorama.islandRect(rect), spots, top, bottom);
  const base = struck >= 0 && !OLD && diorama.labelAt(struck, rect, -1.1);
  if (base) bolt(base.x, base.y); // the bolt leaves from under the storm cloud
}

renderTitle();

function toTitle() {
  $('tip').hidden = true;
  mode = 'title';
  stopTutorial();
  closePause();
  countdown = 0;
  showCount('');
  $('hud').hidden = $('result').hidden = $('coach').hidden = true;
  $('title').hidden = false;
  $('paper').hidden = $('doodles').hidden = false;
  world.resize();
  if (g) g.events = {}; // the last ward stays parked (unseen) until the next one is built; the title draws the diorama
  hud.hideMessages();
  // the canvas shows the 3D city here: it is not a map to place things on, so keep it out of Tab order and say what it is
  $('scene').tabIndex = -1;
  $('scene').setAttribute('aria-label', '3D city of Bengaluru: each rain cloud is a level');
  world.follow = false;
  $('hud').classList.remove('survive');
  $('sv-hud').hidden = $('sv-slip').hidden = $('sv-debug').hidden = $('sv-touch').hidden = $('sv-prompt').hidden = true;
  detachSurvive();
  renderTitle();
  if (!$('boot')) revealSecret();
}

// The first time the map shows after the secret ward unlocks: thunder, a dark storm with a purple edge rolls in at the
// island's edge (about 3 s; a click or key skips it), and a note says so. Once only.
function revealSecret() {
  if (!secretOpen() || store.get('dm-secret-seen')) return;
  store.set('dm-secret-seen', '1');
  diorama.setSecret(true, true);
  sfx.thunder(0.9, 0.2);
  const note = Object.assign(document.createElement('p'), { className: 'secret-note', textContent: 'Secret ward unlocked' });
  note.setAttribute('role', 'status');
  $('title').append(note);
  setTimeout(() => note.remove(), 4200);
  const skip = (e) => {
    if (!diorama.revealing) return stop();
    e.preventDefault();
    e.stopPropagation(); // the click that skips the reveal does not also pick a ward
    diorama.skipReveal();
    stop();
  };
  const stop = () => (removeEventListener('pointerdown', skip, true), removeEventListener('keydown', skip, true));
  addEventListener('pointerdown', skip, true);
  addEventListener('keydown', skip, true);
  setTimeout(stop, 3200);
}

// ---- the secret ward: on foot, no drawing (survive.js) ------------------------------------------
function playSurvive(i) {
  mode = 'survive';
  levelIndex = i;
  trailer = false;
  store.set('dm-survive-played', '1'); // its map label stops being '???'
  $('scene').style.cursor = '';
  $('scene').tabIndex = 0;
  $('scene').setAttribute('aria-label', 'The flooding street, seen from behind you. Move with WASD or the arrow keys.');
  $('title').hidden = $('result').hidden = true;
  $('paper').hidden = $('doodles').hidden = true;
  $('hud').hidden = false;
  $('hud').classList.add('survive'); // no notebook, ink or meters here
  world.follow = true;
  world.resize();
  hud.hideMessages();
  hud.clearTags();
  for (const c of clouds.splice(0)) world.scene.remove(c.grp);
  stopTutorial();
  closePause();
  detachSurvive();
  g = startSurvive(world, SURVIVE, {
    over: showSurvive,
    slip: (s) => ($('sv-tip').textContent = s.tip),
    checkpoint: (c) => hud.toast(`Checkpoint: <b>${c.name}</b>. A rescuer will bring you back here.`, 3000),
    notice: (kind, html) => hud.toast(html, 4500),
    joined: (n, k) => (hud.toast(`<b>${n.name}</b> is with you (${k} of 3). Lead the way.`, 3500), sfx.saved()),
    boat: () => (hud.toast('The <b>rescue boat</b> is here, at the top of the main road.', 4500), sfx.horn()),
    arrived: (waiting) => hud.toast(`<b>You're safe!</b>${waiting ? ' Waiting for your neighbours to catch up…' : ''}`, 4000),
    notHere: (s) => hud.toast(`The rescue boat is not here yet. It arrives in <b>${s} s</b>. Wait, or climb to the roof.`, 4000),
  });
  $('sv-hud').hidden = false;
  $('sv-debug').hidden = !DEV;
  svBand = '';
  svBursts = 0;
  const touchUI = matchMedia('(pointer: coarse)').matches;
  $('sv-touch').hidden = !touchUI;
  const sv = g, offInput = attachInput(g, $('scene'), { stick: $('sv-stick'), knob: $('sv-stick').firstElementChild, climb: $('sv-climb'), help: $('sv-help') });
  detachSurvive = () => (offInput(), stopSurvive(sv));
  $('scene').focus({ preventScroll: true }); // keys go to the street, not to a button that Space would press
  $('ward-name').textContent = SURVIVE.name;
  $('goal').textContent = `Goal: ${SURVIVE.goal.text}`;
  $('goal').hidden = false;
  hud.directorMsg(`<strong>Monsoon AI:</strong> “${SURVIVE.taunt}”`, 5000);
  countdown = 0;
  startCountdown();
}
let detachSurvive = () => {}, svBand = '', svBursts = 0;
// A neighbour waving off screen, or right at its edge, shows as a small named arrow on the edge of the view
// instead of a big 'Help!' bubble cut in half.
const EDGE_V = new THREE.Vector3();
function edgeArrows(g) {
  const box = $('sv-edges'), W = innerWidth, H = innerHeight, cx = W / 2, cy = H / 2;
  // the free part of the screen: below the goal line and any pills along the top (phones), left of the
  // gauge and pills on the right (desktop), 60 px in from the other edges
  const pills = ['sv-gauge', 'sv-nb', 'sv-boat', 'sv-compass', 'director', 'sv-prompt'].map((id) => $(id).getBoundingClientRect()).filter((r) => r.width); // the Monsoon AI strip too
  const top = pills.filter((r) => r.bottom < H / 4), side = pills.filter((r) => r.bottom >= H / 4 && r.left > cx);
  // a phone pins them to the very edges (60 px in would put them mid-screen there), and above the stick and buttons
  const inset = W < 600 ? 8 : 60, pad = $('sv-touch').hidden ? null : $('sv-stick').getBoundingClientRect();
  const fr = { l: inset, r: Math.min(W - inset, ...side.map((r) => r.left - 12)), t: Math.max(inset, $('hud').querySelector('.status').getBoundingClientRect().bottom + 24, ...top.map((r) => r.bottom + 12)), b: pad ? pad.top - 8 : H - inset };
  const shown = [];
  g.neighbours.forEach((n, k) => {
    const el = box.children[k] || box.appendChild(Object.assign(document.createElement('span'), { className: 'sv-edge', innerHTML: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 10h12M10 4l6 6-6 6"/></svg><b></b>' }));
    const v = EDGE_V.copy(n.bubble.position).project(g.world.camera), behind = v.z > 1;
    let dx = (behind ? -v.x : v.x) * cx, dy = -(behind ? -v.y : v.y) * cy; // from the middle of the screen, in px
    if (behind && Math.hypot(dx, dy) < 1) dy = 1; // straight behind: point down
    const s = Math.max(dx > 0 ? dx / (fr.r - cx) : dx / (fr.l - cx), dy > 0 ? dy / (fr.b - cy) : dy / (fr.t - cy));
    // someone you can see on the screen (their body, not only their bubble) needs no arrow
    const body = EDGE_V.set(n.x, n.y + 0.8, n.z).project(g.world.camera), seen = body.z < 1 && Math.abs(body.x) < 0.98 && Math.abs(body.y) < 0.98;
    const off = n.state === 'waiting' && !g.over && !seen && (behind || s > 1);
    el.hidden = !off;
    if (n.state === 'waiting' && !g.over) n.bubble.visible = !off;
    if (!off) return;
    if (el.lastChild.textContent !== n.name) el.lastChild.textContent = n.name;
    const w = el.offsetWidth, h = el.offsetHeight; // the whole arrow inside the frame, not just its middle
    const at = { x: Math.min(fr.r - w / 2, Math.max(fr.l + (inset > 8 ? -40 : 0) + w / 2, cx + dx / s)), y: Math.min(fr.b - h / 2, Math.max(fr.t + h / 2, cy + dy / s)), w, h };
    // never on the gauge or a pill: step sideways off it (a phone keeps the gauge on the left edge)
    for (const r of pills) if (Math.abs(r.left + r.width / 2 - at.x) < (r.width + w) / 2 + 4 && Math.abs(r.top + r.height / 2 - at.y) < (r.height + h) / 2 + 4) {
      // a wide strip (the Monsoon AI line) can't be stepped round sideways: go below it
      if (r.width > W / 3) at.y = r.bottom + h / 2 + 8;
      else at.x = r.left + r.width / 2 < cx ? r.right + w / 2 + 8 : r.left - w / 2 - 8;
    }
    // never on top of another arrow: step down (or up, at the bottom) until clear
    for (let i = 0; i < 4 && shown.some((o) => Math.abs(o.x - at.x) < (o.w + at.w) / 2 && Math.abs(o.y - at.y) < (o.h + at.h) / 2 + 4); i++) at.y += at.y > H - 100 ? -(at.h + 6) : at.h + 6;
    shown.push(at);
    el.style.transform = `translate(${at.x}px, ${at.y}px) translate(-50%, -50%)`;
    el.firstChild.style.transform = `rotate(${Math.atan2(dy, dx)}rad)`;
  });
}
const BAND_SAY = { dry: 'Dry ground', ankle: 'Water at your ankles', knee: 'Water at your knees: slow down, no running', waist: 'Water at your waist: the current pushes you', danger: 'Too deep: turn back' };
function surviveFrame(dt) {
  tickCountdown(dt);
  updateSurvive(g, dt);
  aimCamera(g, dt, reduceMotion);
  edgeArrows(g);
  // compass: the doodled arrow turns towards the nearest safe place, as seen from the camera
  const tgt = safeTarget(g);
  $('sv-arrow').style.transform = `rotate(${bearing(g.player, tgt, g.cam.yaw)}rad)`;
  const where = `${tgt.name}: ${Math.max(1, Math.round(tgt.m))} m`;
  if ($('sv-target').textContent !== where) $('sv-target').textContent = where;
  // depth gauge: the fill shows the depth, the current band is marked with an arrow (not colour alone)
  const w = g.water, band = w.depth > 0.9 ? 'danger' : w.depth < 0.03 ? 'dry' : w.rules.band;
  $('sv-fill').style.transform = `scaleY(${Math.min(1, w.depth / 1.2)})`;
  if (band !== svBand) {
    svBand = band;
    $('sv-gauge').querySelectorAll('li').forEach((li) => li.classList.toggle('on', li.dataset.band === band));
    $('sv-gauge').setAttribute('aria-valuetext', BAND_SAY[band]);
    if (!g.slip) $('sv-live').textContent = BAND_SAY[band];
  }
  $('sv-gauge').setAttribute('aria-valuenow', w.depth.toFixed(2));
  $('sv-warn').hidden = !w.rules.fastWarn;
  const left = Math.max(0, g.level.duration - g.sim.time);
  $('sv-time').textContent = clock(Math.ceil(left));
  const behind = lagging(g), nb = `${g.followers.length}/3${behind ? ` (${behind} far behind)` : ''}`;
  if ($('sv-nb-n').textContent !== nb) $('sv-nb-n').textContent = nb;
  const b = g.boat;
  $('sv-boat-t').textContent = b.here ? 'is here' : `in ${clock(Math.ceil(b.at - g.sim.time))}`; // after 'Rescue boat ' (hidden on phones)
  $('sv-boat').classList.toggle('here', b.here);
  const prompt = g.near && !g.slip ? `${matchMedia('(pointer: coarse)').matches ? 'Tap Help' : 'Press E'} to help ${g.near.name}` : '';
  if ($('sv-prompt').textContent !== prompt) ($('sv-prompt').textContent = prompt), ($('sv-prompt').hidden = !prompt);
  // a slip: a short freeze, the page turns paper-white, a rescuer brings you back, the page clears (about 3 s)
  const s = g.slip;
  $('sv-slip').hidden = !s;
  if (s) $('sv-slip').style.opacity = s.t < 0.3 ? 0 : s.t < SLIP.white ? (s.t - 0.3) / (SLIP.white - 0.3) : s.t < 2.4 ? 1 : Math.max(0, (SLIP.back - s.t) / 0.6);
  if (DEV) $('sv-debug').textContent = `depth ${w.depth.toFixed(2)} m  flow ${w.flow.toFixed(2)} m/s  ${band}${w.rules.slip ? ` slip:${w.rules.slip}` : ''}\ncheckpoint ${g.checkpoint.name}  slips ${g.slips}\nfollowers ${(g.followers || []).length}/3  time ${g.sim.time.toFixed(1)} s\nxz ${g.player.x.toFixed(1)}, ${g.player.z.toFixed(1)}`;
  // lightning: a distant strike about every 14 s, and a close one (louder, sooner thunder) as each cloudburst starts
  if (!g.paused && !g.over) {
    const opened = g.level.bursts.filter((b) => b.at <= g.sim.time).length, close = opened > svBursts;
    svBursts = opened;
    if (close || Math.random() < dt / 14) {
      if (!reduceMotion) (world.flash = close ? 0.9 : 0.5), OLD || skyBolt();
      sfx.thunder(close ? 0.9 : 0.45, close ? 0.2 : 0.5 + Math.random());
    }
  }
  syncWater(world, g.sim, dt);
  $('clock-bar').style.transform = `scaleX(${Math.max(0, 1 - g.sim.time / g.level.duration)})`;
  if (g.input.stick || g.player.moving > 0.1) idle = 0; // a held stick sends no events, but it is someone playing
  if (idle > IDLE_PLAY) toTitle();
}
function showSurvive(r) {
  mode = 'result';
  detachSurvive();
  $('sv-hud').hidden = $('sv-slip').hidden = $('sv-debug').hidden = $('sv-prompt').hidden = true;
  $('hud').hidden = true;
  countdown = 0;
  showCount('');
  hud.hideMessages();
  idle = 0;
  const got = r.stars.filter(Boolean).length, key = `dm-stars-${r.level.id}`;
  store.set(key, Math.max(got, +store.get(key) || 0));
  $('result').classList.add('survive'); // no flood chart or AI panel here: this ward has no drawing
  $('result-badges').replaceChildren(); // no badges here: never leave the last ward's on show
  $('result-title').textContent = !r.reached ? 'The rescue team reached you' : r.where === 'boat' ? 'You made it to the rescue boat' : 'You made it to the roof';
  $('result-sub').textContent = !r.reached
    ? 'They found you before the water got worse. Next time, take the high road early and skip the short cuts.'
    : `${r.saved ? `${r.saved} of 3 neighbours made it with you` : 'You came alone; your neighbours waited for rescue teams'}${r.slips ? `, after ${r.slips} safety slip${r.slips > 1 ? 's' : ''}` : ''}.`;
  const starSpans = [0, 1, 2].map((k) => `<span class="star${r.stars[k] ? ' got' : ''}" style="--d:${200 + k * 140}ms">${r.stars[k] ? '★' : '☆'}</span>`).join('');
  $('result-stars').innerHTML = `<span aria-hidden="true">${starSpans}</span><span class="sr-only">${got} of 3 stars.</span>
    <small>${r.stars.map((ok, k) => `${ok ? '✓' : '✗'} ${STAR_LINES[k]}${!ok && k && !r.reached ? ' (you need to reach safety for this star)' : ''}`).join(' · ')}</small>`;
  $('result-stars').classList.remove('best');
  $('result-families').innerHTML = r.people.map((n) => `<li class="${n.with ? '' : 'lost'}"><b>${n.name}</b>: ${n.with ? 'made it with you' : n.joined ? 'fell behind; rescue teams brought them out' : 'waited for rescue teams'}</li>`).join('');
  $('result-stats').innerHTML = '';
  $('learned').innerHTML = r.tips.length
    ? `<p><b>Safety tips you learned</b></p>${r.tips.map((t) => `<p>${t}</p>`).join('')}`
    : `<p><b>No slips${r.reached ? '' : ', but you need to reach safety for that star'}.</b> The rule you followed: never walk through moving water, and go up, not through.</p>`;
  $('next').textContent = 'Back to the map';
  $('next').hidden = false;
  $('to-map').hidden = true; // "Back to the map" is already the next button here
  closeAIFold();
  $('result-ai-fold').hidden = true; // no sketch AI on foot
  $('result').hidden = false;
  $('result').scrollTop = 0; // open on the headline and stars, whatever was scrolled last time
  $('replay-btn').hidden = true;
  // a timeout puts Play again first; a win puts the way back first
  const [first, second] = r.reached ? [$('next'), $('retry')] : [$('retry'), $('next')];
  $('result-actions').prepend(first);
  first.className = 'primary';
  second.className = 'ghost';
  if (r.reached) sfx.combo();
  first.focus({ preventScroll: true });
}

for (const ev of ['pointerdown', 'keydown', 'pointermove']) addEventListener(ev, () => (idle = 0), { passive: true });

// ---- loop -----------------------------------------------------------------------------------

let last = performance.now();

// Graphics quality. The ink outlines are the game's look, so they stay on at every level.
// High: sharp (up to 1.5x pixels) and line boil. Medium: 1x pixels. Low: 1x pixels and half the rain.
// Auto starts at High. It steps down after three slow 2-second windows in a row (most frames under 45 fps) and back
// up after 10 s of fast frames (55 fps or more), at most twice a minute. Nothing is measured while the page loads or
// for 3 s after a hand-off, a ward loading, a card or a page turn: those frames are always slow.
const LOOKS = ['high', 'medium', 'low'];
let quality = LOOKS.includes(store.get('dm-quality')) ? store.get('dm-quality') : 'auto', look = quality === 'auto' ? 'high' : quality;
const watch = { sum: 0, n: 0, slow: 0, notFast: 0, slowRun: 0, fastRun: 0, settle: 3, mode: '', changes: [], lastUp: -1e9, noUp: false };
function applyLook(next) {
  look = next;
  world.renderer.setPixelRatio(look === 'high' ? Math.min(devicePixelRatio, 1.5) : 1);
  world.rain.geometry.setDrawRange(0, look === 'low' ? 5000 : Infinity); // two vertices a drop: half of them
  world.resize();
  renderQuality();
}
function watchFrames(dt) {
  if (quality !== 'auto') return;
  const busy = document.hidden || turning || paused || g?.paused || countdown > 0 || !closed($('enter')) || !!$('boot') || mode !== watch.mode || !['play', 'title', 'survive'].includes(mode);
  watch.mode = mode;
  if (busy) return void Object.assign(watch, { sum: 0, n: 0, slow: 0, notFast: 0, settle: 3 });
  if (watch.settle > 0) return void (watch.settle -= dt);
  watch.sum += dt;
  watch.n++;
  if (dt > 1 / 45) watch.slow++;
  if (dt > 1 / 55) watch.notFast++;
  if (watch.sum < 2) return;
  // most frames, not the mean: a stray hitch must not count as a slow GPU
  const next = nextLook(watch, LOOKS.indexOf(look), performance.now());
  Object.assign(watch, { sum: 0, n: 0, slow: 0, notFast: 0 });
  if (next !== LOOKS.indexOf(look)) applyLook(LOOKS[next]);
}
function renderQuality() {
  const names = { auto: `Auto (${look[0].toUpperCase() + look.slice(1)})`, high: 'High', medium: 'Medium', low: 'Low' };
  for (const seg of document.querySelectorAll('.quality-seg')) {
    const hadFocus = seg.contains(document.activeElement);
    seg.replaceChildren(...['auto', ...LOOKS].map((q) => {
      const b = Object.assign(document.createElement('button'), { type: 'button', textContent: q === 'auto' && quality === 'auto' ? names.auto : names[q] });
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', String(q === quality));
      b.onclick = () => setQuality(q);
      return b;
    }));
    if (hadFocus) seg.querySelector('[aria-checked="true"]').focus(); // rebuilding the buttons must not drop keyboard focus
  }
  $('quality-title').querySelector('.lbl').textContent = `Graphics: ${quality === 'auto' ? names.auto : names[quality]}`;
}
function setQuality(q) {
  quality = q;
  store.set('dm-quality', q);
  Object.assign(watch, { sum: 0, n: 0, slow: 0, notFast: 0, slowRun: 0, fastRun: 0, changes: [], noUp: false });
  applyLook(q === 'auto' ? 'high' : q);
}
$('quality-title').onclick = () => setQuality(['auto', ...LOOKS][(['auto', ...LOOKS].indexOf(quality) + 1) % 4]); // one small button on the title: each click picks the next
applyLook(look);
const TAG_CLASS = { home: '', stranded: 'trapped', rising: 'trapped', safe: 'safe', roof: 'safe' };
// map tags are collected each frame, then laid out together: trapped families first, nearest their house; the rest step
// up (or down) until they no longer cover one another, and all stay on the visible map (world.free, set in world.resize)
const tagsNow = [];
const place3 = (el, x, y, z, pri = el.classList.contains('trapped') ? 2 : 0) => {
  el.half ||= el.offsetWidth / 2 + 6; // measured once per text (hud.tag resets it), not every frame
  el.hh ||= el.offsetHeight;
  tagsNow.push({ el, pri, ...toScreen(world, x, y, z) });
};
const leaders = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
leaders.id = 'tag-leaders';
leaders.innerHTML = '<path/>';
$('labels').prepend(leaders);
function layTags() {
  const f = world.free || { left: 0, top: 0, right: innerWidth, bottom: innerHeight }, done = [];
  let d = '';
  tagsNow.sort((a, b) => b.pri - a.pri);
  for (const t of tagsNow) {
    const { half, hh: h } = t.el, lo = f.top + h + 4, hi = f.bottom - 4; // y is the tag's bottom edge, x its middle
    const x0 = Math.min(f.right - half, Math.max(f.left + half, t.x)), y0 = Math.min(hi, Math.max(lo, t.y));
    // the nearest spot clear of every tag already laid: straight above or below the house first, then a little to the side
    const free = (x, y) => y >= lo && y <= hi && x >= f.left + half && x <= f.right - half && !done.some((o) => Math.abs(o.x - x) < o.half + half - 4 && Math.abs(o.y - y) < Math.max(o.h, h) + 2);
    let x = x0, y = y0;
    search: for (let k = 1; k <= 12 && !free(x, y); k++)
      for (const [dx, dy] of [[0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1], [-1, 0], [1, 0]]) {
        const cx = x0 + dx * k * half * 0.6, cy = y0 + dy * k * (h + 3);
        if (free(cx, cy)) { x = cx; y = cy; break search; }
      }
    done.push({ x, y, half, h });
    t.el.style.transform = `translate(${x}px, ${y}px) translate(-50%, -100%)`;
    // a tag moved off its house keeps a thin line back to it, so it always reads as that house's
    if (Math.hypot(x - t.x, y - t.y) > 12) d += `M${x.toFixed(0)} ${(y - 2).toFixed(0)}L${t.x.toFixed(0)} ${t.y.toFixed(0)}`;
  }
  if (leaders.firstChild.getAttribute('d') !== d) leaders.firstChild.setAttribute('d', d);
  tagsNow.length = 0;
}
let goalText = '';
$('goal-more').onclick = () => {
  const open = $('goal').classList.toggle('open');
  $('goal-more').setAttribute('aria-expanded', String(open));
  $('goal-more').textContent = open ? 'Fewer' : '3 goals';
};
// the three stars as goals during play, each filled while it is being met (the endless storm has its one goal)
const GOAL_LINES = ['Hospital open, half the people safe', 'Nobody left behind'];
// a short to-do list at the top of the notebook, most urgent first: who needs help now, the hospital, the foam, the job
let todoText = '';
function showTodo() {
  const items = [], rescue = (k) => g.level.tools.includes(k);
  for (const f of g.groups.filter((o) => o.state === 'stranded' || o.state === 'rising').sort((a, b) => a.wait - b.wait)) {
    const tools = f.state === 'rising' || f.house.kind === 'bus' ? ['boat'] : ['ladder', 'boat', 'bridge'].filter(rescue);
    items.push(`<b>${f.house.family}</b> ${isAre(f.house.family) === 'are' ? 'need' : 'needs'} ${orList(tools.map((k) => withA(DRAWABLES[k].name.toLowerCase())))} <span class="secs">${Math.ceil(f.wait)} s</span>`);
  }
  if (g.inflow && g.hospital > 0 && !g.over) items.push('<b>Hospital:</b> wall off or drain the side with the flashing sign');
  if (g.sim.clog) items.push('<b>Foam</b> is blocking the drain: click it');
  const s = g.level.substation;
  if (s && !g.powerCut && !g.built.some((o) => o.guards)) items.push('<b>Substation:</b> draw a drain that starts or ends in its blue circle');
  if (g.flooded.length && g.level.route) items.push('<b>Ambulance road:</b> lay a footbridge over the striped part');
  const tower = g.towers.find((t) => !t.done);
  if (tower) items.push(`<b>Medicine</b> to ${tower.name}: draw a boat`);
  const html = items.slice(0, 3).map((t) => `<li>${t}</li>`).join('');
  if (html === todoText) return;
  todoText = html;
  $('todo').innerHTML = html;
  $('todo').hidden = !html;
}
function showGoals() {
  const job = jobStatus(g), stars = g.level.endless ? null : liveGoals(g);
  const lines = stars ? [...GOAL_LINES, `${g.level.goal.text}${job ? ` (${job})` : ''}`].map((t, k) => [t, stars[k]]) : [[`${g.level.goal.text} (${job})`, true]];
  // on a phone only one line shows (the first goal not yet met, else the ward's own job); '3 goals' opens the rest
  const miss = lines.findIndex(([, ok]) => !ok), lead = miss >= 0 ? miss : lines.length - 1;
  const html = lines.map(([t, ok], k) => `<span class="${ok ? 'ok' : ''}${k === lead ? ' lead' : ''}"><i aria-hidden="true">${ok ? '★' : '☆'}</i> ${t}</span>`).join('');
  if (html === goalText) return;
  $('goal').innerHTML = goalText = html;
  $('goal-more').hidden = lines.length < 2;
  $('goal').setAttribute('aria-label', `Goals: ${lines.map(([t, ok]) => `${t}, ${ok ? 'on track' : 'not yet'}`).join('; ')}`);
}
function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  // while the loading page covers the screen, don't draw the hidden city: the download and AI setup get the whole machine.
  // Drawing starts again once the AI is ready, so shaders compile while the boat is docked, before the page turns.
  if ($('boot') && !$('boot').classList.contains('ready')) return requestAnimationFrame(frame);
  parkSticker(); // shown only while a named drawing waits to be placed
  tickLook(world.renderer, dt, !reduceMotion && look === 'high'); // outline size and the 8-per-second line boil
  watchFrames(dt);
  idle += dt;
  if (mode === 'survive' || (mode === 'result' && g?.level.survive)) {
    if (mode === 'survive') surviveFrame(dt);
    else if (idle > IDLE_RESULT) toTitle();
    setRain(g.paused || paused ? 0.2 : Math.min(1, g.sim.rain / 0.005));
    render(world, dt, g.paused ? 0.25 : Math.min(1, g.sim.rain / 0.004));
    hud.tickPerf(dt);
    return requestAnimationFrame(frame);
  }
  if (mode === 'title') {
    titleFrame(dt);
    tickStickers(); // clears any sticker or tag left from the ward
    setRain(0.5);
    hud.tickPerf(dt);
    return requestAnimationFrame(frame);
  }
  tickCountdown(dt);
  const v = world.view; // a turn from the buttons or Q / E eases round (a drag sets yaw and yawTo together)
  if (mode === 'play' && !trailer && v.yaw !== v.yawTo) {
    v.yaw = reduceMotion || Math.abs(v.yawTo - v.yaw) < 0.003 ? v.yawTo : v.yaw + (v.yawTo - v.yaw) * Math.min(1, dt * 10);
    world.aim();
  }
  update(g, dt);
  if (mode === 'play' && !g.over) record();
  if (mode === 'replay') replayFrame(dt);
  syncWater(world, g.sim, dt);
  tickStickers();
  if (posts?.visible && !reduceMotion) for (const m of posts.userData.pins) m.userData.head.position.y = 0.12 * Math.sin(performance.now() / 320); // the pins bob gently
  if (mode === 'play') {
    hud.showStatus(g);
    const canUndo = !tutorial && !demo && !g.over && g.built.length > 0 && g.sim.time - g.built.at(-1).at <= UNDO_WINDOW;
    if ($('undo-build').hidden === canUndo) $('undo-build').hidden = !canUndo;
    const small = innerWidth < 600; // a phone: short tags
    for (const f of g.groups) {
      // every family carries a tag, so players always know who they are protecting
      const name = f.house.family, nm = small ? name.replace(/^The /, '') : name, c = small ? '' : ':';
      const text =
        f.state === 'home' ? (small ? `${nm} ${f.n}` : `${name} (${f.n})`)
        : f.state === 'stranded' ? `${nm}${c} help!${tutorial && tutorial.step !== 'free' ? '' : ` ${Math.ceil(f.wait)}s`}`
        : f.state === 'rising' ? `${nm}${c} boat! ${Math.ceil(f.wait)}s`
        : f.state === 'roof' ? `${nm}${c} on ${small ? '' : 'the '}roof`
        : f.state === 'safe' ? `${nm}${c} safe`
        : `${nm}${c} waiting`;
      // trapped people jump and wave so the eye finds them; everyone else stands still
      const help = !reduceMotion && (f.state === 'stranded' || f.state === 'rising');
      f.mesh.children.forEach((p, k) => {
        p.position.y = help ? Math.abs(Math.sin(world.time * 6 + k * 1.3)) * 0.3 : 0;
        if (!reduceMotion) animatePerson(p, world.time, help ? 'help' : 'idle'); // waving arms say 'help' without the tag
      });
      // a calm family is a small icon with its head count; the full tag (name and countdown) only while they need help,
      // so the tags that matter never sit under a pile of calm ones
      const calm = f.state !== 'stranded' && f.state !== 'rising';
      const el = hud.tag(name, calm ? String(f.n) : text, `${TAG_CLASS[f.state] || 'caught'}${calm ? ' icon' : ''}`);
      if (calm && el.getAttribute('aria-label') !== text) el.setAttribute('aria-label', text);
      else if (!calm && el.hasAttribute('aria-label')) el.removeAttribute('aria-label');
      place3(el, f.house.x + 1.5, groundAt(g.sim, f.house.x, f.house.z) + 4.2, f.house.z + 1.5);
    }
    // the ward's job, on the map and in the goal line
    const s = g.level.substation;
    if (subRing) subRing.visible = !g.powerCut && !g.built.some((o) => o.guards);
    if (s) place3(hud.tag('sub', g.powerCut ? 'Substation flooded' : 'Substation', g.powerCut ? 'caught' : ''), s.x + 1, groundAt(g.sim, s.x, s.z) + 0.3, s.z + 3); // below the yard, clear of the family tags above
    for (const t of g.towers) place3(hud.tag(t.name, t.done ? `${t.name}: medicine in` : `${t.name}: needs medicine`, t.done ? 'safe' : 'trapped'), t.x, groundAt(g.sim, t.x, t.z) + 8.6, t.z);
    if (g.inflow && !g.over) {
      // its own look (a flashing hospital sign with an arrow pointing the way the water runs in), never the red of the road
      const el = hud.tag('inflow', 'Water gets in here', 'inflow'), hp = g.level.hospital, iy = groundAt(g.sim, g.inflow.x, g.inflow.z);
      const from = toScreen(world, g.inflow.x, iy, g.inflow.z), to = toScreen(world, hp.x, groundAt(g.sim, hp.x, hp.z), hp.z);
      el.style.setProperty('--a', `${Math.atan2(to.y - from.y, to.x - from.x).toFixed(2)}rad`);
      place3(el, g.inflow.x, iy + 1.2, g.inflow.z, 3);
      // the side the water comes in from, outlined, and the zone where a wall guards it
      const ang = Math.atan2(g.inflow.z - hp.z, g.inflow.x - hp.x), hy = groundAt(g.sim, hp.x, hp.z) + 0.1;
      for (const m of [zone, zoneEdge]) (m.visible = true), m.position.set(hp.x, hy, hp.z), (m.rotation.y = -ang);
    } else {
      hud.untag('inflow');
      zone.visible = zoneEdge.visible = false;
    }
    showMarks(now / 1000);
    if (g.sim.clog) {
      const c = g.sim.clog;
      place3(hud.tag('foam', 'Foam! Click to clear', 'trapped'), c.x, groundAt(g.sim, c.x, c.z) + 2.4, Math.min(c.z, 61));
    }
    layTags();
    if (road.length) syncRoute();
    if (g.level.goal) showGoals();
    if (!tutorial && !g.level.practice) showTodo();
    else if (todoText) ((todoText = ''), ($('todo').hidden = true));
    if (idle > IDLE_PLAY) toTitle();
  } else if (mode === 'result' && idle > IDLE_RESULT) toTitle();
  for (const c of clouds) {
    c.life -= dt;
    c.grp.position.x += (c.w.x - c.grp.position.x) * (1 - Math.exp(-dt * 4)); // eases in to a stop
    c.grp.visible = c.life > 0;
  }
  if (mode === 'play' && !g.paused && Math.random() < dt / 14) {
    if (!reduceMotion) (world.flash = 0.5), OLD || skyBolt(); // distant lightning, about every 14 s
    sfx.thunder(0.45, 0.5 + Math.random()); // its thunder arrives a moment later
  }
  setRain(mode === 'title' ? 0.5 : g.paused || paused ? 0.2 : Math.min(1, g.sim.rain / 0.006));
  if (tutorial && g.paused && !paused) g.ink = Math.min(INK.max, g.ink + INK.regen * dt); // the tutorial stops the clock, not the ink
  if ((trailer && mode === 'play') || mode === 'replay') orbit(dt);
  render(world, dt, mode === 'title' ? 0.7 : g.paused ? 0.25 : Math.min(1, g.sim.rain / 0.004));
  hud.tickPerf(dt);
  requestAnimationFrame(frame);
}

toTitle();
showGuesses(null);
requestAnimationFrame(frame);

// offline: register the worker now; hand it the files once the AI has loaded (a 15 MB engine still downloading
// is not yet in the page's resource list, so an earlier hand-over missed it)
// Chrome's 'An unknown error occurred when fetching the script' is the worker's own download failing: it is
// registered after the page has loaded (not while the 15 MB AI engine is still coming in), skips the HTTP cache, and a
// failure gets three more tries, 2, 6 and 15 s later.
const swRegister = (tries = [2000, 6000, 15000]) => navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`, { updateViaCache: 'none' })
  .catch((e) => (tries.length ? new Promise((r) => setTimeout(r, tries[0])).then(() => swRegister(tries.slice(1))) : Promise.reject(e)));
const loaded = () => (document.readyState === 'complete' ? Promise.resolve() : new Promise((r) => addEventListener('load', r, { once: true })));
const swReady = import.meta.env.PROD && 'serviceWorker' in navigator ? loaded().then(() => swRegister()).then(() => navigator.serviceWorker.ready) : null;
swReady?.catch((e) => console.info('Offline mode is not available here:', e.message)); // the game still runs online
function handOver() {
  swReady
    ?.then((reg) => {
      // files fetched before the worker took over: hand them over so the next visit works offline.
      // The badge shows only once the worker says the page, the model and the AI engine are really in its cache.
      const urls = performance.getEntriesByType('resource').map((r) => r.name).filter((u) => u.startsWith(location.origin));
      const ch = new MessageChannel();
      ch.port1.onmessage = ({ data }) => {
        const ok = ['sketch.onnx', '.wasm', location.pathname].every((n) => data.cached.some((u) => u.endsWith(n) || u.includes(`${n}?`)));
        $('offline').hidden = !ok;
        document.querySelector('.offline-badge').hidden = !ok; // the title's 'Runs offline' only once it is true
      };
      reg.active.postMessage({ cache: [location.pathname, ...urls] }, [ch.port2]);
    })
    .catch(() => {}); // reported once above
}

// dev-only handle for playtests and trailer capture (stripped from production builds)
if (import.meta.env.DEV) window.__dm = { world, pad, diorama, pickAt: (x, y) => pick(world, x, y), get look() { return look; }, get quality() { return quality; }, bolt: (...a) => bolt(...a), get g() { return g; }, get tutorial() { return tutorial; }, build: (...a) => build(g, ...a), play, update: (dt) => update(g, dt), step: (...a) => tutorialStep(...a), pick: (label, p = 0.9) => select([{ label, p }], 0), get choice() { return choice; }, safeTarget: () => safeTarget(g), screen: (p) => toScreen(world, p.x, groundAt(g.sim, p.x, p.z), p.z) };
