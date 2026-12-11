# 003 — Slide the ward card in from the direction you swiped

- **Status**: DONE (applied 12 Dec 2026)
- **Commit**: b8b7038
- **Severity**: MEDIUM
- **Category**: Missed opportunities (state change that teleports) / Physicality
- **Estimated scope**: 1 file (`src/main.js`), ~8 lines

## Problem

On the 3D title, when you move to another ward the camera glides to its cloud, but the ward card at the bottom (`#ward-card`) swaps its text instantly. The world moves; the card jumps. A short slide in the direction of travel ties the card to the camera move and tells the player which way they went.

```js
/* src/main.js:940-949 — current */
function pickWard(k, instant) {
  picked = k;
  diorama.setFocus(k, instant);
  const p = titlePages[k];
  $('ward-card').innerHTML = `...`;
  $('ward-card').querySelector('.play').onclick = playPicked;
  [...$('cloud-tags').children].forEach((b, n) => b.setAttribute('aria-current', String(n === k)));
}
...
/* src/main.js:955 */
const stepWard = (d) => pickWard((picked + d + titlePages.length) % titlePages.length);
```

## Target

- When the picked ward changes (and not on the first, `instant` render), animate `#ward-card` **in** over **180 ms** with the strong ease-out `cubic-bezier(0.23, 1, 0.32, 1)`:
  `[{ opacity: 0, transform: 'translateX(<dir * 24>px)' }, { opacity: 1, transform: 'none' }]`, where `dir` is `+1` for the next ward (content comes from the right) and `-1` for the previous ward.
- Clicking a cloud or a label (not a step) uses `dir = k > previous ? 1 : -1`.
- Under reduced motion, only the opacity part plays (the repo's `motion()` helper already does this).
- No exit animation: the old content is replaced immediately (a 180 ms entrance is enough and keeps fast swiping responsive; WAAPI animations on the same element replace each other, so rapid swipes never stack).

```js
/* target */
function pickWard(k, instant, dir = k > picked ? 1 : -1) {
  const changed = k !== picked;
  picked = k;
  diorama.setFocus(k, instant);
  const p = titlePages[k];
  $('ward-card').innerHTML = `...unchanged...`;
  $('ward-card').querySelector('.play').onclick = playPicked;
  [...$('cloud-tags').children].forEach((b, n) => b.setAttribute('aria-current', String(n === k)));
  // the card arrives from the side you moved toward, in step with the camera
  if (changed && !instant) motion($('ward-card'), [{ opacity: 0, transform: `translateX(${dir * 24}px)` }, { opacity: 1, transform: 'none' }], 180);
}
...
const stepWard = (d) => pickWard((picked + d + titlePages.length) % titlePages.length, false, d);
```

## Repo conventions to follow

- Use the existing `motion(el, frames, ms)` helper defined at `src/main.js:26-27`: WAAPI, strong ease-out, interruptible, and opacity-only under reduced motion. Exemplar: the pause card entrance at `src/main.js:148` — `motion($('pause').firstElementChild, [{ opacity: 0, transform: 'translateY(12px) scale(0.97)' }, { opacity: 1, transform: 'none' }], 240);`.

## Steps

1. In `src/main.js`, change the signature `function pickWard(k, instant) {` to `function pickWard(k, instant, dir = k > picked ? 1 : -1) {` and add `const changed = k !== picked;` as its first line (before `picked = k;`).
2. At the end of `pickWard`, after the `aria-current` loop, add the comment and `if (changed && !instant) motion(...)` line exactly as in Target.
3. Change `const stepWard = (d) => pickWard((picked + d + titlePages.length) % titlePages.length);` to pass `false, d` as the 2nd and 3rd arguments, as in Target. (Wrapping from the last ward to the first still slides from the right for "next", because `d` is the direction pressed.)

## Boundaries

- Do NOT change the card's markup, `playPicked`, `diorama.setFocus`, or the cloud labels.
- Do NOT animate `#cloud-tags` or the camera here (plan 002 covers the camera).
- Do NOT add an exit animation or a `setTimeout`.
- If `pickWard`/`stepWard` don't match the current code (drift), STOP and report.

## Verification

- **Mechanical**: `cd doodle-monsoon && npm run build` → `✓ built`.
- **Feel check**: `npm run dev`, on the title:
  - Press → : the card content enters from the right; press ← : from the left. From Endless, → wraps to Practice and still enters from the right.
  - Click a cloud to the left of the current one: the card enters from the left.
  - Hold → (key repeat): the card never flickers or stacks; each new ward simply restarts a short entrance.
  - The first title render after loading does NOT animate the card.
  - DevTools Animations at 10%: the card's opacity and translate start fast and settle softly (ease-out), 180 ms.
  - With reduced motion: a fade only, no sideways movement.
- **Done when**: every ward change on the title shows a 180 ms directional entrance, and the first render doesn't.
