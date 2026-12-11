# 006 — Remove the transition from the meter and ink bars

- **Status**: DONE (applied 12 Dec 2026)
- **Commit**: b8b7038
- **Severity**: LOW
- **Category**: Performance / Purpose & frequency
- **Estimated scope**: 1 file (`src/style.css`), 1 line

## Problem

The hospital-water meter and the ink bar fill via `transform: scaleX(...)`. `showStatus()` in `src/hud.js:111-118` writes those transforms **every frame** while a ward is playing. The CSS also gives the bars a 200 ms linear transition, so each frame starts a new transition from wherever the last one had reached. The result: the bars never settle and always trail the real value by about 0.2 s, and the browser runs a fresh transition on every frame for nothing. The game loop already makes the values move smoothly, so the transition adds nothing.

```css
/* src/style.css:69 — current */
.bar span { display: block; height: 100%; width: 100%; background: var(--hud-text); transform: scaleX(0); transform-origin: left; transition: transform 200ms linear; }
```

```js
/* src/hud.js:113, 118 — current (called every frame from frame() in src/main.js) */
  $('hospital-bar').style.transform = `scaleX(${g.hospital / 100})`;
  $('ink-bar').style.transform = `scaleX(${g.ink / 100})`;
```

## Target

Delete the transition; the per-frame updates are the animation.

```css
/* target */
.bar span { display: block; height: 100%; width: 100%; background: var(--hud-text); transform: scaleX(0); transform-origin: left; } /* updated every frame by showStatus(): no transition needed */
```

## Repo conventions to follow

- The storm clock bar (`.clock span`, `src/style.css` near line 59) is updated the same way and already has no transition: use it as the exemplar.

## Steps

1. In `src/style.css` line 69, remove `transition: transform 200ms linear;` from the `.bar span` rule and add the trailing comment from Target.

## Boundaries

- Do NOT change `src/hud.js`.
- Do NOT touch `#guesses .conf span` (the AI-confidence bars): those are set once per drawing, so their 260 ms ease-out transition is correct.
- `.bar` is used only by the hospital-water meter and the ink meter in `index.html` (both updated every frame). If you find another `.bar` that is set only once, not every frame, STOP and report rather than removing its animation.

## Verification

- **Mechanical**: `cd doodle-monsoon && npm run build` → `✓ built`.
- **Feel check**: `npm run dev`, play a ward.
  - Place a 30-ink tool: the ink bar drops straight to its new level and then refills smoothly.
  - As water reaches the hospital, the hospital meter rises smoothly with no stepping.
  - DevTools → Performance, record 5 s of play: no "Transition" events on `.bar span` elements.
- **Done when**: the bars track their values with no lag and no per-frame transitions.
