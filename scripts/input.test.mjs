// Checks for src/input.js: the title's swipe rule and the guess-picking rule (both had bugs once).
import assert from 'node:assert/strict';
import { createSwipe, chooseGuess, mergeByTool } from '../src/input.js';
import { sideOf, habitBias, favouriteSide } from '../src/director.js';
import { newBadges } from '../src/badges.js';

// a trackpad swipe: a short rise, then coasting that decays; `stop` cuts the coasting (a finger touching again)
const swipe = (peak, decay, coastFrames = 200) => {
  const ds = [0.1, 0.3, 0.7, 1, 1].map((k) => peak * k);
  for (let v = peak * 0.9, n = 0; v > 0.5 && n < coastFrames; v *= decay, n++) ds.push(v);
  return ds;
};
const steps = (s, ds) => ds.reduce((n, d) => n + Math.abs(s.feed(d)), 0);

{
  const s = createSwipe();
  assert.equal(steps(s, swipe(40, 0.93)), 1, 'one swipe, coasting included, moves one ward');
  s.quiet();
  assert.equal(steps(s, swipe(110, 0.975)), 1, 'a hard flick with long, strong coasting still moves one ward');
  s.quiet();
  assert.equal(steps(s, swipe(40, 0.93)) + (s.quiet(), steps(s, swipe(40, 0.93))), 2, 'two swipes with a pause between: two wards');
  s.quiet();
  // a new swipe while the first is still coasting (the OS stops the coasting when the fingers land)
  assert.equal(steps(s, [...swipe(60, 0.975, 40), ...swipe(50, 0.95)]), 2, 'a new swipe during coasting counts');
  s.quiet();
  assert.equal(steps(s, [...swipe(60, 0.975, 30), ...swipe(-50, 0.95)]), 2, 'so does a swipe back the other way');
  s.quiet();
  const back = createSwipe();
  assert.equal(back.feed(-100), -1, 'a backwards mouse notch moves back');
  // separate mouse-wheel notches (the stream goes quiet between them)
  const m = createSwipe();
  assert.equal([100, 100, 100].reduce((n, d) => (m.quiet(), n + Math.abs(m.feed(d))), 0), 3, 'each wheel notch is one ward');
  assert.equal(createSwipe().feed(3 * 16), 1, 'a Firefox line-mode notch (3 lines x 16 px) is enough');
}

{
  const info = (r) => ({ usable: r.tool && !r.later, later: !!r.later });
  const cat = { label: 'cat', p: 0.62 }, tree = { label: 'tree', p: 0.16, tool: true };
  assert.equal(chooseGuess([cat, tree], { sure: 0.5, info }), 0, 'a confident decoy stays the decoy');
  const merged = mergeByTool([{ label: 'fence', p: 0.97 }, { label: 'cat', p: 0.01 }, { label: 'The Great Wall of China', p: 0.01 }], (r) => (r.label === 'cat' ? null : 'wall'));
  assert.deepEqual(merged.map((r) => [r.label, +r.p.toFixed(2)]), [['fence', 0.98], ['cat', 0.01]], 'one row per tool, shares added');
  const re = mergeByTool([{ label: 'stairs', p: 0.19 }, { label: 'river', p: 0.2 }, { label: 'line', p: 0.09 }], (r) => (r.label === 'stairs' ? 'ladder' : 'drain'));
  assert.deepEqual(re.map((r) => r.label), ['river', 'stairs'], 'a merged tool moves above a lower guess');
  assert.equal(chooseGuess(re.map((r) => ({ ...r, tool: true })), { sure: 0.5, info }), 0, 'the highest-scoring tool is the one used');
  assert.equal(chooseGuess([{ label: 'cat', p: 0.4 }, tree], { sure: 0.5, info }), 1, 'an unsure decoy loses to a 15% tool');
  assert.equal(chooseGuess([{ label: 'cat', p: 0.4 }, { label: 'tree', p: 0.1, tool: true }], { sure: 0.5, info }), 0, 'below 15% the tool does not win');
  assert.equal(chooseGuess([{ label: 'bridge', p: 0.7, tool: true, later: true }, tree], { sure: 0.5, info }), 1, 'a later-ward tool is never auto-picked');
  assert.equal(chooseGuess([cat, tree], { traced: 1, sure: 0.5, info }), 1, 'the traced tool always wins');
}

{
  assert.equal(sideOf(0, -1), 'north');
  assert.equal(sideOf(1, 0.2), 'east');
  assert.equal(habitBias({ north: 2, south: 1 }, 'west'), 0, 'fewer than 4 builds: the plain storm');
  const h = { north: 8, east: 1, south: 1, west: 0 };
  assert.ok(habitBias(h, 'west') > 0 && habitBias(h, 'north') < 0, 'favours your open side, avoids your favourite');
  assert.equal(favouriteSide(h), 'north');
  assert.equal(favouriteSide({ north: 2, east: 2, south: 2, west: 2 }), null, 'no favourite when builds are spread out');
}

{
  const ward = (id, extra = {}) => ({ level: { id }, groups: [{ state: 'home' }], stars: [true, true, false], combos: [], time: 60, powerCut: false, routeOpen: true, delivered: 0, ...extra });
  const ids = (r, have = []) => newBadges(r, have).map((b) => b.id);
  assert.deepEqual(ids(ward('koramangala', { stars: [true, true, true] })), ['nobody', 'master', 'lights'], 'a dry substation and nobody caught');
  assert.deepEqual(ids(ward('koramangala'), ['nobody']), [], 'badges are earned once');
  assert.ok(!ids(ward('bellandur', { stars: [false, true, false], delivered: 3 })).includes('medicine'), 'a ward-job badge needs its star (no badge while the star shows a cross)');
  assert.ok(ids(ward('silkboard', { groups: [{ state: 'roof' }], combos: [{}] })).includes('lifeline'), 'a family on a roof counts as a rescue');
  assert.ok(!ids(ward('koramangala', { routeOpen: true })).includes('corridor'), 'Green corridor is only for Silk Board');
  assert.ok(ids(ward('bellandur', { stars: [true, true, true], delivered: 3 })).includes('master'));
  assert.ok(!ids({ ...ward('endless', { stars: [true, true, true], time: 130 }), level: { id: 'endless', endless: true } }).includes('master'), 'the endless storm has no stars to master');
  assert.ok(ids({ ...ward('endless', { time: 130 }), level: { id: 'endless', endless: true } }).includes('chaser'));
}

console.log('input ok');
