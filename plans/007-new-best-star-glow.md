# 007 — Glow the result stars when the player beats their best

- **Status**: DONE (applied 12 Dec 2026)
- **Commit**: b8b7038
- **Severity**: LOW
- **Category**: Missed opportunities (rare, high-emotion moment)
- **Estimated scope**: 2 files (`src/main.js`, `src/style.css`), ~6 lines

## Problem

Beating your best star count in a ward is the game's biggest reward moment, but it looks exactly like any other result: the earned stars pop in with the usual 300 ms `star-in` animation and nothing marks it as a personal best. This happens a few times per player, so it may spend some of the "delight budget".

```js
/* src/main.js:800-804 — current (inside showResult) */
  const key = `dm-stars-${r.level.id}`;
  store.set(key, Math.max(got, +store.get(key) || 0));
  const starLines = ['The hospital stayed open', 'Nobody was left behind', r.level.goal.text];
  const starSpans = [0, 1, 2].map((k) => `<span class="star${k < got ? ' got' : ''}" style="animation-delay:${200 + k * 140}ms">${k < got ? '★' : '☆'}</span>`).join('');
```

```css
/* src/style.css:326-328 — current */
.stars .star { display: inline-block; }
.stars .star.got { animation: star-in 300ms var(--ease-out) backwards; }
@keyframes star-in { from { opacity: 0; transform: scale(0.6) rotate(-12deg); } }
```

## Target

- When `got` is greater than the stored best (before it is overwritten), add class `best` to `#result-stars`; otherwise remove it.
- For `.stars.best .star.got`, after each star pops in, play a one-off warm glow: **700 ms**, `ease-out`, a `text-shadow` that blooms to `0 0 14px rgba(242, 194, 48, 0.9)` at 40% and fades to none. It starts when the star's `star-in` ends (each star's own delay + 300 ms).
- The glow is paint-only (no layout); it runs once, on a rare screen. Reduced motion: the global rule at the end of `src/style.css` already shortens animations to 0.01 ms, which hides the glow; that is fine.

```js
/* target, inside showResult */
  const key = `dm-stars-${r.level.id}`;
  const best = got > (+store.get(key) || 0); // read before it is overwritten
  store.set(key, Math.max(got, +store.get(key) || 0));
  ...
  const starSpans = [0, 1, 2].map((k) => `<span class="star${k < got ? ' got' : ''}" style="--d:${200 + k * 140}ms">${k < got ? '★' : '☆'}</span>`).join('');
  $('result-stars').classList.toggle('best', best);
```

```css
/* target */
.stars .star.got { animation: star-in 300ms var(--ease-out) var(--d, 0ms) backwards; }
.stars.best .star.got { animation: star-in 300ms var(--ease-out) var(--d, 0ms) backwards, star-glow 700ms ease-out calc(var(--d, 0ms) + 300ms) both; }
@keyframes star-glow { 40% { text-shadow: 0 0 14px rgba(242, 194, 48, 0.9); } to { text-shadow: none; } }
```

## Repo conventions to follow

- Result-screen motion is CSS keyframes with per-element delays: the existing `star-in`.
- Colors: the yellow `--auto` (`#f2c230`) is the game's highlight; `rgba(242, 194, 48, 0.9)` is that color.

## Steps

1. In `src/main.js` inside `showResult`, insert `const best = got > (+store.get(key) || 0); // read before it is overwritten` between `const key = ...` and `store.set(key, ...)`.
2. In the `starSpans` template, replace `style="animation-delay:${200 + k * 140}ms"` with `style="--d:${200 + k * 140}ms"`.
3. Right after the line that sets `$('result-stars').innerHTML = ...`, add `$('result-stars').classList.toggle('best', best);`.
4. In `src/style.css`, replace the `.stars .star.got` rule and add the `.stars.best .star.got` rule and `@keyframes star-glow` as in Target (keep `@keyframes star-in` unchanged).

## Boundaries

- Do NOT change `showEndless` (the endless storm has its own "new best" line and no stars).
- Do NOT change the star characters, their order, or the screen-reader text (`.sr-only` "N of 3 stars").
- Keep the glow on `text-shadow` only; do not animate size or layout.

## Verification

- **Mechanical**: `cd doodle-monsoon && npm run build` → `✓ built`.
- **Feel check**: `npm run dev`. In DevTools → Application → Local Storage, delete `dm-stars-koramangala`, play Ward 1 and earn at least one star:
  - The stars pop in one after another as before, and each earned star then glows yellow once and fades.
  - Replay with the same or fewer stars: no glow.
  - DevTools Animations at 10%: each glow begins right as its star finishes popping in.
  - With reduced motion: the stars appear without movement or glow.
- **Done when**: the glow shows only on a new best and never otherwise.
