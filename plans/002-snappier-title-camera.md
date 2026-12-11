# 002 — Make the title camera settle on a ward about twice as fast

- **Status**: DONE (applied 12 Dec 2026)
- **Commit**: b8b7038
- **Severity**: MEDIUM
- **Category**: Easing & duration
- **Estimated scope**: 1 file (`src/diorama.js`), 1 line

## Problem

On the 3D title, swiping/scrolling sideways (or the arrow keys) flies the camera to the next rain cloud. The camera follows its target with exponential damping at rate 2.6 per second, so it takes about **1.15 s to cover 95%** of the move. Players step through several wards in a row; at that speed a quick double swipe feels laggy. The motion is already interruptible (it re-targets every frame), which must stay.

```js
/* src/diorama.js:139 — current */
      const f = snap || reduceMotion ? 1 : 1 - Math.exp(-dt * 2.6); // eases into each ward
```

## Target

Damping rate **5** per second: 95% of the move in about **0.6 s**, still eased out (fast start, soft landing) and still interruptible.

```js
/* target */
      const f = snap || reduceMotion ? 1 : 1 - Math.exp(-dt * 5); // eases into each ward: ~0.6 s to settle, re-targets mid-flight
```

## Repo conventions to follow

- Frame-rate-independent damping `1 - Math.exp(-dt * k)` is the pattern used across the 3D code, e.g. the storm clouds in `src/main.js` (`c.grp.position.x += (c.w.x - c.grp.position.x) * (1 - Math.exp(-dt * 4))`). Keep that form; only change the rate.

## Steps

1. In `src/diorama.js`, in the `update(dt, reduceMotion)` method, change `1 - Math.exp(-dt * 2.6)` to `1 - Math.exp(-dt * 5)` and update the trailing comment as in Target.

## Boundaries

- Do NOT change `snap`, the `reduceMotion` branch, `aim()`, or the slow idle drift (`Math.sin(time * 0.15) * 0.12`).
- Do NOT touch the cloud bobbing or scale easing (`Math.min(1, dt * 6)`).
- If line 139 doesn't match (drift), STOP and report.

## Verification

- **Mechanical**: `cd doodle-monsoon && npm run build` → `✓ built`.
- **Feel check**: `npm run dev`, on the title press → four times quickly, then ← twice.
  - Each move should arrive in well under a second, with no snap or jump when a new press interrupts a move in flight.
  - The move to "Endless" (the camera pulls far back) should still feel smooth, not abrupt.
  - With `prefers-reduced-motion: reduce`, the camera jumps straight to each ward (unchanged).
- **Done when**: stepping between wards settles in ≈ 0.6 s and stays interruptible.
