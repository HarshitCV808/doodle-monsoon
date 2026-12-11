# 001 — Make the page turn between screens take about half a second

- **Status**: DONE (applied 12 Dec 2026)
- **Commit**: b8b7038
- **Severity**: HIGH
- **Category**: Easing & duration (also Purpose & frequency)
- **Estimated scope**: 1 file (`src/main.js`), ~4 changed lines

## Problem

Every screen change (Play, Retry, Next ward, Back to the title, the end of a ward) runs `turnPage`: a notebook page falls over the screen, the screen swaps underneath, then the page turns away. Today that takes **1160 ms**: 380 ms down, a **260 ms pause**, then 520 ms away. A player does this tens of times per session (every retry), so the game feels sluggish exactly when they want to try again. The curve is also a weak ease-in-out instead of the strong one.

```js
/* src/main.js:888-894 — current */
  const ease = 'cubic-bezier(0.65, 0, 0.35, 1)';
  const anim = (frames, ms, delay = 0) =>
    page.animate(reduceMotion ? frames.map(({ opacity }) => ({ opacity })) : frames, { duration: reduceMotion ? 160 : ms, delay, easing: ease, fill: 'both' });
  anim([{ transform: lifted, opacity: 0.4 }, { transform: flat, opacity: 1 }], 380).finished.then(() => {
    swap();
    swapped = true;
    return anim([{ transform: flat, opacity: 1 }, { transform: lifted, opacity: 0.4 }], 520, 260).finished;
```

## Target

- Down: **240 ms**. Away: **300 ms**. No pause between them (delay `0`). Total ≈ 540 ms.
- Curve: the strong ease-in-out for on-screen movement, `cubic-bezier(0.77, 0, 0.175, 1)`.
- Reduced motion: unchanged (opacity only, 160 ms each way).

```js
/* target */
  const ease = 'cubic-bezier(0.77, 0, 0.175, 1)'; // strong ease-in-out: the page moves across the whole screen
  ...
  anim([{ transform: lifted, opacity: 0.4 }, { transform: flat, opacity: 1 }], 240).finished.then(() => {
    swap();
    swapped = true;
    return anim([{ transform: flat, opacity: 1 }, { transform: lifted, opacity: 0.4 }], 300).finished;
```

## Repo conventions to follow

- UI motion in this repo is WAAPI (`element.animate`) with the curve passed as a string, e.g. `src/main.js:27` (`motion()` helper). Keep using `page.animate` here.
- The strong ease-in-out curve is already used for the ink flight at `src/main.js:418`: `easing: 'cubic-bezier(0.77, 0, 0.175, 1)'`.

## Steps

1. In `src/main.js`, inside `function turnPage(label, swap)` (around line 876), change `const ease = 'cubic-bezier(0.65, 0, 0.35, 1)';` to `const ease = 'cubic-bezier(0.77, 0, 0.175, 1)'; // strong ease-in-out: the page moves across the whole screen`.
2. In the same function, change the first `anim(...)` duration from `380` to `240`.
3. In the same function, change `return anim([{ transform: flat, opacity: 1 }, { transform: lifted, opacity: 0.4 }], 520, 260).finished;` to `return anim([{ transform: flat, opacity: 1 }, { transform: lifted, opacity: 0.4 }], 300).finished;`.

## Boundaries

- Do NOT change the `turning` / `swapped` / `queued` logic: it guards double clicks and queues clicks made while the page turns away.
- Do NOT change the frames (transforms/opacity), the `sfx.page()` call, or the reduced-motion branch.
- Do NOT touch any other animation.
- If the code at the cited lines doesn't match (drift since b8b7038), STOP and report.

## Verification

- **Mechanical**: `cd doodle-monsoon && npm test && npm run build` → `sim ok` and `✓ built`.
- **Feel check**: `npm run dev`, then click a ward's Play; finish or quit a ward; click Retry on the result screen.
  - The page should cover the screen fast and leave fast, with no visible hold in the middle.
  - Click Retry twice quickly right after the result appears: the ward should start once (the queue still works).
  - In DevTools → Animations panel at 10% speed: the page should accelerate and decelerate strongly (no linear middle), and the "away" phase should start right when the "down" phase ends.
  - Turn on `prefers-reduced-motion: reduce` (DevTools → Rendering): only a fade, no rotation.
- **Done when**: a screen change takes ≈ 0.54 s end to end (measure with the Animations panel), and double/queued clicks behave as before.
