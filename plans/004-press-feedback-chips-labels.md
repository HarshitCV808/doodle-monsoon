# 004 — Add press feedback to the trace chips and the cloud labels

- **Status**: DONE (applied 12 Dec 2026)
- **Commit**: b8b7038
- **Severity**: LOW
- **Category**: Physicality & origin (press feedback)
- **Estimated scope**: 1 file (`src/style.css`), 3 lines

## Problem

Two pressable controls give no physical response when pressed:

- The **trace chips** under the notebook ("fence", "river", …) — tapped many times per game, especially on phones.
- The **cloud labels** on the 3D title ("Practice", "Ward 1", …).

Every other button in the game shrinks slightly on press (e.g. `.primary`, `.ghost`, `.ward-arrow`), so these feel dead by comparison.

```css
/* src/style.css:102 — current */
.trace-bar button { all: unset; cursor: pointer; font: 700 0.95rem/1 var(--hand); color: var(--ink); padding: 4px 8px; border-radius: 999px; border: 1.5px solid rgba(31, 63, 174, 0.35); transition: background-color 160ms; }

/* src/style.css:227-232 — current */
#cloud-tags button {
  all: unset; position: fixed; left: 0; top: 0; cursor: pointer; white-space: nowrap; font: 700 1.05rem/1 var(--hand); color: var(--ink);
  background: var(--paper); padding: 5px 10px; border-radius: 999px; box-shadow: 0 4px 10px rgba(0, 0, 0, 0.35); translate: -50% -100%;
  transition: background-color 160ms, scale 160ms var(--ease-out);
}
#cloud-tags button[aria-current='true'] { background: var(--auto); scale: 1.12; }
```

## Target

- Press feedback **scale 0.97**, transition **160 ms** with the strong ease-out token `var(--ease-out)` (`cubic-bezier(0.23, 1, 0.32, 1)`).
- Trace chips: add `scale` to the transition and an `:active` rule.
- Cloud labels: they already transition `scale`; add `:active` rules. The picked label is at `scale: 1.12`, so its pressed state is `1.12 × 0.97 ≈ 1.09`.
- Use the `scale` property (not `transform`): the cloud labels' `transform` is written every frame by JS to follow the clouds, so `transform` must not be touched.

```css
/* target */
.trace-bar button { ...unchanged...; transition: background-color 160ms, scale 160ms var(--ease-out); }
.trace-bar button:active { scale: 0.97; }
#cloud-tags button:active { scale: 0.97; }
#cloud-tags button[aria-current='true']:active { scale: 1.09; }
```

## Repo conventions to follow

- Strong ease-out token: `--ease-out: cubic-bezier(0.23, 1, 0.32, 1);` at `src/style.css:22`.
- Exemplar press feedback: `.ward-arrow:active { transform: scale(0.95); }` with `transition: transform 160ms var(--ease-out), …` (around `src/style.css:265-267`). This plan uses `scale` instead of `transform` for the reason above.

## Steps

1. In `src/style.css` line 102, change `transition: background-color 160ms;` (at the end of the `.trace-bar button` rule) to `transition: background-color 160ms, scale 160ms var(--ease-out);`.
2. Directly after the `.trace-bar button[aria-pressed='true']` rule (line 103), add `.trace-bar button:active { scale: 0.97; }`.
3. Directly after the `#cloud-tags button[aria-current='true']` rule (line 232), add:
   `#cloud-tags button:active { scale: 0.97; }` and `#cloud-tags button[aria-current='true']:active { scale: 1.09; }`.

## Boundaries

- Do NOT use `transform` on `#cloud-tags button` (JS sets it every frame in `titleFrame()` in `src/main.js`).
- Do NOT change colors, sizes, or the hover rules (they are already gated behind `@media (hover: hover) and (pointer: fine)`).
- The global reduced-motion rule at the end of `src/style.css` already limits transitions to opacity/color; leave it.

## Verification

- **Mechanical**: `cd doodle-monsoon && npm run build` → `✓ built`.
- **Feel check**: `npm run dev`.
  - In a ward, press and hold a trace chip: it shrinks slightly and springs back on release; release is not slower than the press.
  - On the title, press and hold a cloud label: it shrinks slightly; the yellow picked label shrinks from its enlarged size and never jumps down to normal size.
  - The labels still follow the clouds while pressed (no jump to the top-left corner).
- **Done when**: both controls give a visible 160 ms press response and nothing else changes.
