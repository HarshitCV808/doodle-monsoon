---
name: doodle-monsoon
description: Project guide for Doodle Monsoon (doodle-monsoon/), the CMRIT x Intel Game for Good 2026 entry where players draw flood defences that an on-device sketch model turns into 3D objects in a Bengaluru ward. Use it for any change to this game: adding or tuning a drawable, a ward/level, the flood sim or the monsoon director, retraining the sketch model, the HUD or perf panel, deploying to GitHub Pages, testing on the Intel Windows laptop, or planning the trailer and finals demo. Read it before editing files in doodle-monsoon/ even for small fixes.
---

# Doodle Monsoon

Live: https://harshitcv808.github.io/doodle-monsoon/ (repo HarshitCV808/doodle-monsoon, the game is served from the `gh-pages` branch).
Judged out of 10: Creativity & Gameplay 3, Intel tech 3, Real-world relevance 2, Execution & measurable demo 2. Judges play from the link, so everything must work with no install. The local OpenVINO server is an upgrade, never a requirement.

For the browser-AI plumbing (ONNX Runtime Web, the OpenVINO WebSocket protocol, the perf panel, offline support), use the `on-device-ai-web` skill. This skill covers what's specific to this game.

## Code map
- `src/sim.js`: 64×64 grid flood sim. Arrays: `ground`, `block` (walls), `water`, `sink`/`sinkCap`, `rainMul`. Pure JS, no three.js. Flow is 4-way, so line objects must be 8-connected to be watertight (`lineCells` in game.js).
- `src/levels.js`: wards built with `ward({shape, roads, canals, outlets, hospital, houses, bursts})`. `paint()` colours the ground from the same road and canal segments that cut the height.
- `src/storm.js`: scripted rain, damage in ₹, `runBaseline()` (the same storm plus the director, with no player). `src/director.js`: picks the weakest target, aims uphill of it, gives a reason, and scales intensity with how well the player is doing.
- `src/game.js`: a level in play: the families' states (`home → stranded → safe | caught`, with `waiting` at the end), the hospital meter, ink, and `build()` with what each object does to the sim.
- `src/world.js` (scene, water shader, rain) and `src/objects.js` (meshes): built-in shapes only.
- `src/pad.js`, `src/raster.js` (strokes → 28×28, framed like Quick Draw), `src/ai.js` (backends and timing).
- `src/hud.js`, `src/main.js` (flow, tutorial, ink flight, results, kiosk idle reset), `src/style.css`.
- `server/`: optional OpenVINO backend (`start-openvino.bat`). `scripts/`: training, sim self-test, deploy.

## Drawables (src/drawables.js)
Quick Draw has no drain, pump, wall or rain-garden class, so each object accepts the classes people actually draw:

| Object | Classes | Placed by | Effect |
|---|---|---|---|
| Sandbag wall | fence, The Great Wall of China | drag | `block` +1.1 m along the line |
| Storm drain | river, squiggle | drag | lowers ground along the line, sink at the low end |
| Rescue boat | canoe, sailboat, speedboat | click | sails to the nearest trapped family, then to high ground |
| Ladder | ladder, stairs | click | family within 5 cells climbs to the roof |
| Tree | tree, palm tree | click | small capped sink, 40% less rain around it |
| Pump | garden hose, bucket, fire hydrant | click | strong sink for 25 s |
| Footbridge | bridge | click | family within 10 cells walks to high ground |
| Rain garden | garden, flower, house plant, pond | click | sink that fills up (cap) |

The other 11 model classes (cat, duck, fish, umbrella, helicopter, car, house, sun, star, smiley face, cloud) are honest decoys: the player's own ink becomes a floating paper cut-out that does nothing. A top guess under 50% builds the object wobbly at half strength. The player can pick the 2nd or 3rd guess instead.

To add an object: add the entry and classes in `drawables.js`, a mesh in `objects.js`, and a branch in `build()` in `game.js`. If it needs a new Quick Draw class, add it to `CLASSES` in `scripts/train_sketch.py`, which must stay in the same order as `public/models/labels.json`, then retrain.

## Retraining the sketch model
1. Download bitmaps with range requests from `https://storage.googleapis.com/quickdraw_dataset/full/numpy_bitmap/<class>.npy` (spaces as `%20`). **The npy header is 80 bytes**: train = bytes `0..80+784*7000-1`, val = bytes `80+784*20000 .. 80+784*21000-1`. The first training run assumed 128 bytes: every image was shifted and wrapped, yet validation still reported ~88% (validation was shifted the same way). Only the real-stroke test exposed it.
2. `python -u scripts/train_sketch.py <data_dir> <out_dir>` (torch on Apple MPS takes ~5 min; it heats the Mac, which is normal). Copy `sketch.onnx` and `labels.json` into `public/models/`. The offline worker serves `/models/`, `/sounds/` and `/fonts/` from its cache with no refresh, so a changed file needs a new name (e.g. `sketch-v2.onnx`, and update `src/ai.js`) to reach players who visited before.
3. On the dev server, open `/test.html`. It runs 1,200 held-out **real strokes** (`scripts/fixtures-strokes.json`) through the game's own rasterizer. The last result was 85.5% per class and 88.2% per game object, ~1 ms on CPU. River is the weakest class (that's why squiggle counts as a drain).

## Tuning the flood
- `node scripts/sim.test.mjs --tune` prints, for each ward, the idle damage, end depths and the mean water depth every 5 s.
- In the dev server, `window.__dm` (dev only) exposes `g`, `build(key, a, b, strength, strokes)`, `play(i)` and `update(dt)` for scripted playtests. Fast-forward with `for (...) __dm.update(0.25)`. Boats only move in the render loop.
- Targets: idle, the first family is trapped at ~15–20 s and everyone ends up trapped or the hospital floods. With sensible play, the first trap comes ~10 s later, damage falls to about a third, and rescues save the rest. Koramangala should be winnable and Bellandur hard.
- The no-action baseline includes the director, so "damage avoided" is fair. ₹ rates are illustrative; the UI says "estimate".

## Game flow (main.js)
- Monsoon AI learns: `remember()` in main.js counts which side of the hospital you build defences on (`dm-habits` in localStorage; not rescues, the practice or the demo). `g.dir.habits` makes `directorStep` favour sides you leave open (`habitBias`, `favouriteSide`, `sideOf` in director.js, tested in scripts/input.test.mjs); the ward taunt says what it remembers. The no-action baseline has no habits.
- Demo mode (`runDemo` in main.js, title button): Ward 1 plays itself in ~30 s using the real AI on traced shapes (`traceStrokes` + `pad.play`): drain, wall, then a ladder for the first trapped family; captions in `#demo-caption`; any real key/tap hands the ward to the player.
- Intel showcase: `showAIProof()` benchmarks the player's last sketch on every loaded engine (20 runs each) on every result screen (`#result-ai`) and from the title's 'Test the AI'; it says 'Intel GPU' only when the WebGPU device is Intel. Result screens also show 'What Bengaluru can do' (BBMP helpline 1533, lakes, rainwater harvesting, flood safety).
- Badges (src/badges.js, 8 rules on the finished-ward report, tested in scripts/input.test.mjs): awarded in `showResult` (`awardBadges`, stored in `dm-badges`), shown on the result screen and on the title's 'Badges n/8' shelf.
- Trailer camera: press T during a ward to hide the HUD and slowly orbit the camera (`setTrailer`, `orbit`); T again restores. For recording trailer shots.
- Flood replay: `record()` stores the water once a second as bytes (1/80 m steps) in `g.rec`; 'Watch the flood replay' on the result screen plays it back in ~10 s with builds appearing at their `at` time (set in game.js `build`), then restores the final water. Any key or tap skips.
- Title: one click on a cloud or its label opens that ward (`openWard`). The labels need `pointer-events: auto` because `#title` has `pointer-events: none` and `all: unset` inherits it.
- Title swipes: `createSwipe()` in src/input.js (one swipe = one ward, incl. coasting); guess picking: `chooseGuess()` (same file). Both tested by scripts/input.test.mjs, which `npm test` runs.
- Phones, both ways (style.css end): held upright (`max-aspect-ratio: 9/10`) the notebook is a bottom sheet (pad left, guesses right), the perf panel hides, coach and toast go to the top, the Monsoon AI message sits above the sheet; held sideways (`max-height: 520px`) the notebook is compact and the status bar stacks on the left. Both cameras step back on narrow screens instead of widening the lens (`world.resize`, diorama `aim`), and the ward camera lifts above the sheet with `setViewOffset`. The HUD is hidden behind the result screen.
- `turnPage` ignores a second click while the page comes down (double click) but queues a click made while it turns away.
- Title: a low-poly 3D Bengaluru diorama (`src/diorama.js`: slab, ORR, lakes, instanced buildings/trees) drawn with the game renderer only while `mode === 'title'` (`titleFrame` in main.js; the ward world is not built or drawn behind the title). Each level is a rain cloud over its place (`SPOTS`; darker = harder; Endless is a storm with lightning) with a ground ring; labels (`#cloud-tags`) follow the clouds. Horizontal scrolling (wheel/trackpad, drag, arrow keys, ‹ › buttons) flies the camera between clouds (`stepWard`); the picked ward's card (`#ward-card`) has Play. The canvas is out of Tab order on the title.
- Loading page: the screen floods as the AI downloads (`#boot .flood`, height from `--p`, which main.js sets). Every moving part is an HTML box animated with transform/opacity so it stays smooth while the main thread is busy; `frame()` doesn't draw the 3D city until `#boot` is `.ready`.
- Drawing help: the chips under the pad (`renderTraceBar`, one per ward tool) show a dotted outline (`TRACE` in main.js) behind the transparent canvas; the AI never sees it. While tracing, the traced tool wins if it is in the AI's top 8, and is built at full strength. Without tracing, a usable tool at 15%+ in the top 3 beats a 'won't help' top guess. The tutorial shows each step's outline by itself (in `coach()`).
- Sound (`audio.js`): rain (light/heavy loops cross-faded by `setRain(0..1)`), thunder (`THUNDER_AT`/`THUNDER_LEN` slice of thunder.ogg) and splash are CC0 recordings in `public/sounds` (sources in CREDITS.txt); a recording that fails to load falls back to its code-made version. Pencil, build, chimes (rescue cheer), ticks, page turn stay code-made. Unlocked on the first pointer/key press. Mute: HUD button, title button, M key; saved in `dm-muted`.
- Models (`models.js`): people, autos, cars and the BMTC bus are merged geometries with vertex colours on one `MODEL_MAT`. Trapped people bob (main.js tag loop). The job card hides the countdown digit until "Got it".
- Practice has all 8 tools, but during the tutorial `tutorialWants()` only lets the step's tool be placed ('none' while watching). The last card offers free play (`freePlay`: every tool, a cloudburst, real family timers); `practiceOver` shows a way out when the 600 s clock ends.
- `levelAt(-1)` is the practice ward (`PRACTICE` in levels.js); `startTutorial` swaps `g.events` so families report to `tutorialStep`. `dm-practised` in localStorage skips it next time.
- Wards list only `unlocks`; `LEVELS` adds up `tools` and `newTools`. Rescue tools carry `rescue: true` in drawables.js. Each ward has `goal {text, check(r)}` and a Monsoon AI `taunt`; stars = [hospital open, nobody left behind, goal], best kept in `dm-stars-<id>`.
- Real wards open with a 3-2-1 countdown (`g.paused` until it ends; drawing still works). Esc opens the pause menu (it saves and restores `g.paused`, sets `#hud` inert); Delete clears the pad.
- `runBaseline` is cached per ward id; `buildLevel` disposes the old ward's geometry (check `renderer.info.memory.geometries` stays flat when touching world building).
- Ward jobs (levels.js): Koramangala `substation` (powerCut if > 0.35 m; a drain ending beside it saves it, walls trap rain), Silk Board `route` (footbridge within 4.5 of the red road cells covers them), Bellandur `towers` (boats deliver medicine once no family needs them). `jobStatus(g)` feeds the goal line. sim.test.mjs checks each job fails when idle and Koramangala's is winnable.
- `twists` fire from `stormStep` (bursts, `surge` raises lake inflow, `clog` cuts the outlet to 5% until `clearFoam`). The director skips uphill spots behind a wall (`walled`), and a burst landing on a wobbly wall (strength < 1) knocks it down.
- Family states: home → stranded → (ladder) roof → rising if depth > `roofRisk` → boat → safe. `SAFE` = home/safe/roof. The bus is boat-only.
- `COMBOS` in game.js: wall+drain, tree+drain, pump+garden, fired in `build` when the pair is within `r`.
- `ENDLESS` (levelAt(3)): Koramangala with all tools, `rainGrowth`, no baseline; result shows time held, best in `dm-best-endless`. Unlocked on the title after Bellandur is played.
- First visit per ward shows a job card (`dm-seen-<id>`) that holds the countdown.
- scenery.js: landmarks, autos, street lights (dark in a power cut), palms and tanks as InstancedMeshes. `keepClear` boxes in levels.js keep scatter out from under them.
- Screens change through `turnPage(label, swap)` (one at a time); `introTitle` runs once after the loading page.
- Dev hook: `window.__dm` = { world, g (getter), build(key, a, b, strength, strokes), play(i), update(dt), step(what, c) }. Note update takes dt only.

- HUD layout: `world.resize` (world.js) measures `world.free` (the map area under the status bar, left of the notebook, above the phone sheet) and `--nb-shrink` (shrinks the notebook on short laptop screens so it never reaches the buttons and meters). Map tags go through `place3` and are laid out together in `layTags()` (main.js): trapped first, no overlaps, inside `world.free`. The Monsoon AI note sits under `--status-h`; on laptops both notes centre on the map, left of the notebook.
- Builds: walls are one merged bag stack per cell (`bagStack`, shared per height) so outlines are built once; drains get `rim` (street height before digging) and draw water to it with dark kerbs above.
- Touch: `@media (pointer: coarse)` makes every ward control 44 px. Paper screens (title, pause, notebook, result, coach) use the ink focus ring, not yellow.

## Secret ward: Survive the Flood (src/survive.js)
- On foot, no pad or AI. Ward index 4 (`__dm.play(4)`), unlocks with Endless (finish Ward 3); dev unlock `?dev=1&unlock=secret` on localhost. `?dev=1` shows a debug overlay. Stars key `dm-stars-survive`; does not add to people-saved totals or badges.
- Level data is `SURVIVE` in levels.js (houses, terrace + stairs, boat `at: 90`, manholes, wire, underpass, checkpoints, bursts). Retune the flood with timings in `scripts/survive.test.mjs` (they must keep passing): the low street and underpass are over 0.9 m by 65 s, the high road stays under 0.3 m.
- Water rules live in one tested function, `waterRules(depth, flow)`; `flowAt` uses `FLOW_CAL`. Units are game scale: 1 cell is about 8 m across, but heights are metres; walk 1.1, run 1.85 cells/s.
- Collision: boxes in `g.solids` (`STEP` 0.55 is the step-up height, needed by the stairs). The camera also avoids `world.canopies` (tree crowns). In this ward cars are parked (solid, they rock as water lifts them), not moving.
- Sounds are synthesised or reuse the existing splash (footsteps pitch by depth); no new audio files.
- Playtest helper: steer with `g.input.stick` relative to `g.cam.yaw`; a fixed route wins with 3 stars in about 65 s. Never loop in `page.evaluate` without advancing time: it hangs the renderer.

## Title screen, loading page, offline (gotchas)
- Unlock rule: Endless and the secret ward need Ward 3 won with 1+ star (`wonWard`); a save without that drops `dm-secret-seen`.
- Diorama clouds: ward clouds float 2.4 behind their landmark (`cloudZ`); the Endless and secret storms sit over the island's edge. A hidden cloud must start with `c.hidden = true` or `setSecret(true)` returns early. Three.js raycasts hit invisible meshes, so filter by `!c.hidden`.
- Framing fits the island's real outline (not a box) and is held while the ward card (`#enter`) is open. Labels are spread by `spreadLabels` in diorama.js (tested), 44 px tall on touch screens.
- Loading page: an inline script in index.html sets `--fh` (water stops under the card's subtitle) and `--bx` / `.park` (the boat goes in a side margin, or parked below the card on phones). To hold it open in Playwright, route `/\.wasm|sketch\.onnx/` and keep the routes; the tool sandbox has no `setTimeout`.
- AI: the model is fetched once (the GPU engine reuses the bytes); the WebGPU engine (asyncify wasm) loads only via `ensureGPU()`: the GPU button or a benchmark.
- Offline: the page hands its resource list to sw.js after the AI has loaded; the worker reports back what it cached and "Runs offline" shows only when the page, model and wasm are cached.
- Measuring draws: `renderer.info.render.calls` resets per render pass; for per-frame numbers set `info.autoReset = false`, reset, count frames.

## Running and deploying
- Dev: the "doodle-dev" launch config (Vite on :5195). The preview pane can't read Desktop files from `vite preview`, so for the production build run `npm run build`, copy `dist/` to `<scratchpad>/site/doodle-monsoon/`, and use the "doodle-dist" config (python http.server on :5196 → `/doodle-monsoon/`).
- Deploy: `npm run deploy` (sim test, build, then copy `dist/` **on top of** the gh-pages branch). Never force-replace gh-pages: Pages caches HTML for ~10 min, and a cached page pointing at a deleted hashed script loads blank. Live about 1 min after the push.
- Commit attribution follows the session's instructions. The gh token lacks the `workflow` scope, so there's no GitHub Actions.

## Windows Intel laptop
Target: Intel Core i5-13420H, Intel UHD (Xe) graphics, no NPU. The full checklist is in `docs/windows-test.md`; teammates follow it. Numbers from it (ms per backend, fps) go into the submission form and the pitch.

## Trailer (≤ 1.5 min, ≤ 100 MB; made by the user and Claude)
Record on the Intel laptop at 1080p (Xbox Game Bar: Win+Alt+R), no voice-over needed, captions on screen:
1. 0–6 s: title over the rain. Caption: "Bengaluru floods every monsoon."
2. 6–20 s: draw a fence, the top-3 guesses appear with %, drag it onto the map, and the ink flies in and becomes sandbags. Caption: "Draw it. An AI on this laptop recognises it."
3. 20–35 s: water rises and stops at the wall; a family shows "Trapped"; draw a boat and it rescues them.
4. 35–45 s: the Monsoon AI warning ("aiming a cloudburst at the hospital: nothing is protecting it yet").
5. 45–60 s: the perf panel: switch CPU → Intel GPU → OpenVINO, then Compare backends. Caption: "1 ms per drawing. Offline. Nothing leaves the laptop."
6. 60–80 s: draw a cat and it floats uselessly (the honest AI moment); then a river becomes a drain.
7. 80–90 s: the result screen: people safe, ₹ avoided, the graph, a real-city fact. End card with the link.
