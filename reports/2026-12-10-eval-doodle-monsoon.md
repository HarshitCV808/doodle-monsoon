# Evaluation: Doodle Monsoon (10 Dec 2026)

Skill: game-trend-skills / evaluating-game-ideas. Adapted: this is a 5-day hackathon entry judged on a fixed rubric, not a store launch, so "Monetization" and "Trend timing" are scored but weighed lightly, and the hackathon rubric is scored separately below.

## 1. Verdict: **GO (sharpened)**
The core verb, "draw it and it becomes real", is the AI itself: judges see on-device inference every few seconds, and the flood setting maps straight onto PS01.

## 2. Core loop
Water rises from low spots → the player sketches an object on the pad and clicks a spot → the on-device model names it (top-3 + confidence) → a working 3D object spawns and changes how the water flows → keep people and the hospital dry until the storm ends; fail if the hospital floods or too many people are caught.

## 3. Scorecard (game-trend rubric, 7 × 5)

| Criterion | Score | Reason |
|---|---|---|
| Simplicity | 3 | One scene and one mechanic, but 3D plus a water simulation plus ML in 5 days. Kept in check with a grid heightfield for the water and built-in shapes for the art. |
| Content cost | 4 | 3 levels are terrain heightmaps plus storm scripts. The AI director makes each run different. |
| Virality | 4 | A muted clip of a doodle turning into a sandbag wall that blocks a wave reads in 3 seconds. Scribblenauts and Google's own *Quick, Draw!* show the hook works. |
| Monetization | 1 | N/A for a hackathon. Ignored for the verdict. |
| Competition gap | 4 | Draw-to-solve games (Draw to Save / "save the doge" line games, Brain It On) are 2D physics puzzles. None pairs real sketch recognition with a city flood. |
| Trend timing | 4 | On-device AI on AI PCs is exactly what the organiser (Intel) is pushing. Bengaluru floods (Silk Board, Bellandur) return every monsoon. |
| Creator fit | 4 | The user ships fast web games (Lag Through Time, Room 404, Kshema). Art is the weak skill, covered by low-poly shapes and CC0 packs. |
| **Total** | **24/35** | GO threshold met. The only 1 is monetization, which doesn't apply here. |

### Hackathon rubric (/10), projected
| Criterion | Max | Projected | Why |
|---|---|---|---|
| Creativity & Gameplay | 3 | 2.5 | Drawing as the controller is unusual. The risk is a shallow loop, so the AI director and 3 levels add pressure. |
| Meaningful Intel Tech Integration | 3 | 2.5 | The model is core to play, not a gimmick. It runs on-device through WebGPU on the Intel iGPU, WASM on the CPU, or OpenVINO locally, with live ms readings. |
| Real-World Relevance | 2 | 2 | Each object is a real flood fix (stormwater drains, restored keres/lakes, rain gardens, sandbags, pumps). |
| Technical Execution & Demo | 2 | 1.5 | A measurable panel (ms per drawing, FPS, backend, offline). The risk is 3D performance on an i5 iGPU. |

## 4. Comparables (from memory, not checked live; see Assumptions)
| Title | Publisher | Launch | Position | Model | Complaints |
|---|---|---|---|---|---|
| Scribblenauts series | 5th Cell / WB | 2009– | Classic, dormant | Premium | Objects feel interchangeable; puzzles solved by one overpowered word |
| Quick, Draw! | Google Creative Lab | 2016 | Web toy, huge reach | Free | No goal; just a guessing game |
| Draw to Save / "Save the Doge" | Various hyper-casual | 2022– | Saturated in charts | Ads | Ads, same level repeated, line physics only |
| Brain It On! | Orbital Nine | 2015 | Long tail | Ads + IAP | Hard level spikes |
| Cities: Skylines flood scenarios | Paradox | 2015 | PC hit | Premium | Not about the player's actions in the moment |

## 5. Gaps to exploit
1. Draw-to-solve games ignore *what* you drew, only the line. Real recognition is the twist.
2. Quick, Draw! has no stakes. Here every guess has consequences.
3. City-builder floods are slow and abstract. Here it's 4 minutes of panic.

## 6. Sharpen (the single biggest lever)
**Make the AI's guess matter on screen.** Show the top-3 guesses with confidence bars next to the ink, and turn a low-confidence or wrong guess into a visible, funny result (a wobbly sandbag, a drawn "cat" that just floats). That makes the model's quality part of the gameplay and the Intel story, rather than a hidden step.

Scope cuts that protect the deadline: water is a 2D grid flow sim rendered as one displaced plane (no fluid solver). Objects are built from simple shapes. The AI director is a scoring rule (the lowest dry margin gets the next cloudburst), not a learned model.

## 7. Kill switch (for the build, not the market)
- End of day 1: if the in-browser classifier is below 80% top-1 on held-out Quick Draw samples for the game classes, or above 30 ms per drawing on WASM → fall back to fewer, more distinct classes.
- End of day 3: if the build is below 30 FPS on the Intel i5 laptop at 1080p → drop shadows, lower the water grid resolution and cap the pixel ratio at 1.
- Any day: if the Windows laptop isn't available by 13 Dec → that's a rules risk; the user must escalate.

## 8. Assumptions & unknowns
- Comparables come from general knowledge; there was no live chart check (no game-trend profile or recent report existed, and this isn't a store launch).
- The exact i5 model is unknown (due ~11 Dec). WebGPU on older Intel iGPUs (pre-Xe) may be blocklisted in Chrome, so WASM is the guaranteed path.
- Quick Draw has no "drain", "pump", "wall", "sandbag" or "rain garden" class. They're mapped to nearby classes (see `src/drawables.js`).
