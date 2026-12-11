# 005 — Use one set of easing curves in the JS animations

- **Status**: DONE (applied 12 Dec 2026)
- **Commit**: b8b7038
- **Severity**: LOW
- **Category**: Cohesion & tokens
- **Estimated scope**: 2 files (`src/main.js`, `src/style.css`), ~6 lines

## Problem

The CSS has one easing token (`--ease-out`), but the JS animations type their curves by hand in four places. Two copy `--ease-out`, one is the strong ease-in-out, and one (the page turn) is a weaker, different ease-in-out. Hand-typed curves drift apart; a future edit changes one and not the others.

```js
/* src/main.js:27 — current (motion helper) */
  el.animate(reduceMotion ? frames.map(({ opacity }) => ({ opacity })) : frames, { duration: ms, easing: 'cubic-bezier(0.23, 1, 0.32, 1)', fill: 'none' });

/* src/main.js:79 — current (title intro) */
  const at = (el, frames, ms, delay) => el.animate(reduceMotion ? ... : frames, { duration: ms, delay, easing: 'cubic-bezier(0.23, 1, 0.32, 1)', fill: 'backwards' });

/* src/main.js:418 — current (ink flight) */
      { duration: 340, easing: 'cubic-bezier(0.77, 0, 0.175, 1)' }, // moves across the screen: strong ease-in-out

/* src/main.js:888 — current (page turn; plan 001 changes this to the strong ease-in-out) */
  const ease = 'cubic-bezier(0.65, 0, 0.35, 1)';

/* src/style.css:22 — current */
  --ease-out: cubic-bezier(0.23, 1, 0.32, 1);
```

## Target

- One JS constant near the top of `src/main.js`, matching the CSS tokens exactly:

```js
/* target, src/main.js (after the `reduceMotion` line) */
// the two curves every animation uses; the same values as --ease-out / --ease-in-out in style.css
const EASE = { out: 'cubic-bezier(0.23, 1, 0.32, 1)', inOut: 'cubic-bezier(0.77, 0, 0.175, 1)' };
```

- The four sites use `EASE.out` (motion helper, title intro) and `EASE.inOut` (ink flight, page turn).
- Add the matching CSS token next to `--ease-out`:

```css
/* target, src/style.css :root */
  --ease-out: cubic-bezier(0.23, 1, 0.32, 1);
  --ease-in-out: cubic-bezier(0.77, 0, 0.175, 1); /* on-screen movement */
```

## Repo conventions to follow

- Module-level constants sit near the top of `src/main.js`, e.g. `const IDLE_PLAY = 90, IDLE_RESULT = 45;` right after `const reduceMotion = ...`.
- CSS tokens live in `:root` at the top of `src/style.css` (see `--ease-out` at line 22).

## Steps

1. In `src/main.js`, after the line `const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;`, add the comment and `const EASE = {...}` from Target.
2. Line 27 (`motion` helper): replace `easing: 'cubic-bezier(0.23, 1, 0.32, 1)'` with `easing: EASE.out`.
3. Line 79 (`at` in `introTitle`): replace `easing: 'cubic-bezier(0.23, 1, 0.32, 1)'` with `easing: EASE.out`.
4. Line 418 (`flyInk`): replace `easing: 'cubic-bezier(0.77, 0, 0.175, 1)'` with `easing: EASE.inOut`.
5. In `turnPage`: replace the `const ease = '...'` value with `EASE.inOut` (whether or not plan 001 has run: after plan 001 it already holds the same curve).
6. In `src/style.css` `:root`, add `--ease-in-out: cubic-bezier(0.77, 0, 0.175, 1); /* on-screen movement */` right after `--ease-out`.

## Boundaries

- Do NOT change any duration, frame, or delay; only the curve sources (plus the page-turn curve becoming the strong ease-in-out, which is plan 001's target value).
- Do NOT touch `src/diorama.js` (its camera uses exponential damping, not a CSS curve).
- If any cited line doesn't match (drift), STOP and report.

## Verification

- **Mechanical**: `cd doodle-monsoon && npm run build` → `✓ built`; `grep -n "cubic-bezier" src/main.js` shows only the `EASE` line.
- **Feel check**: `npm run dev`; open and close the pause menu (Esc), place a tool (the ink flies to the map), go between screens. Everything should look exactly as before (and the page turn as in plan 001).
- **Done when**: `src/main.js` has a single definition of each curve and `src/style.css` defines both tokens.
