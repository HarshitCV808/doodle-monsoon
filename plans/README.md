# Animation plans

Written by the `improve-animations` audit on 12 Dec 2026, at commit `b8b7038`. Each plan is self-contained: hand one to any agent (or follow it yourself). Plans only change motion; nothing here changes game logic.

| # | Plan | Severity | Status |
|---|---|---|---|
| 001 | [Make the page turn between screens take about half a second](001-faster-page-turn.md) | HIGH | DONE |
| 002 | [Make the title camera settle on a ward about twice as fast](002-snappier-title-camera.md) | MEDIUM | DONE |
| 003 | [Slide the ward card in from the direction you swiped](003-ward-card-slide.md) | MEDIUM | DONE |
| 004 | [Add press feedback to the trace chips and the cloud labels](004-press-feedback-chips-labels.md) | LOW | DONE |
| 005 | [Use one set of easing curves in the JS animations](005-shared-easing-constants.md) | LOW | DONE |
| 006 | [Remove the transition from the meter and ink bars](006-remove-bar-transition.md) | LOW | DONE |
| 007 | [Glow the result stars when the player beats their best](007-new-best-star-glow.md) | LOW | DONE |

## Recommended order

1. **001** first: highest impact, felt on every screen change.
2. **002**, then **003**: both on the title; 003 is easier to feel-check once the camera is quicker.
3. **004**, **006**: one-line CSS changes, any order.
4. **005** after 001 (it replaces the curve that 001 sets in `turnPage`; doing it first is also fine, the result is the same).
5. **007** last: a small extra for the result screen.

## Dependencies

- 005 touches the same line as 001 (`const ease` in `turnPage`). Either order works; whichever runs second just confirms the value.
- 003 uses the `motion()` helper; if 005 has run, that helper uses `EASE.out` (same curve).
- No other plans share lines.

## Already right (not planned)

Pause menu and "First time here?" dialog (180/240 ms in, 140 ms out, strong ease-out), the countdown tick, toasts (`@starting-style`), reduced-motion handling (opacity-only WAAPI helper and the global CSS rule), hover effects gated to mouse users, and the loading page (all compositor-only transforms).
