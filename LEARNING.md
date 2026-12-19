# Learning log

## 2026-12-19: Nonpareil, an interactive marbling homepage

### Concepts

- **Inverse mapping.** Don't push ink forwards; ask each pixel "where did you come from?" and undo the moves in reverse order, like popping a stack. No holes, no blur, sharp at any zoom. `js/pattern.js:33`, with the undo functions in `js/moves.js:8`, `:27` and `:43`.
- **Double buffering.** A shader can't read the texture it is writing, so each simulation step reads A, writes B, then swaps. This is what lets 262,144 grains update at the same time. `js/gl.js:85`, used at `js/powder.js:417`.
- **Verlet integration and constraints.** Store the current and previous position instead of a velocity. Move every point, then repeatedly nudge linked points back to their proper distance. Cloth: `js/line.js:407`. The navigation string: `js/rope.js`.
- **Data layout in a hot loop.** Flat typed arrays plus precomputed lengths took the cloth from 10.3 ms to 3.5 ms a frame with the same algorithm. `js/line.js:29`, `:188`, `:442`.
- **Linear-time distance transform.** The distance from every pixel to the nearest letter edge, done as two passes of a 1-D problem. `js/lettering.js:144`.
- **Time slicing with a generator.** `yield` pauses a long job so it can run in idle moments without freezing a frame. `js/shapes.js:284`, driven by `js/powder.js:331`.

### Decisions

- **Raw WebGL2, no libraries.** The simulations are the point of the page, and Three.js would not have supplied them. The cost is more set-up code (`js/gl.js`).
- **The recipe sheet is never stored as an image.** That keeps the loupe exact, but every redraw is expensive, so it is drawn coarser while scrolling and sharpened at rest (`js/recipe.js:73`).
- **Only visible scenes run** (`js/ticker.js`), and quality drops by itself when frames are missed (`whenSlow` in `js/main.js`).

### Performance: what was slow and what fixed it

Measured at 1440 × 900 on a Retina screen.

| Where | Before | After | Fix |
|---|---|---|---|
| Scrolling the whole page | 38 fps | 57 fps | Draw the recipe coarser while it moves, sharp at rest (`js/recipe.js:73`) |
| Opening, worst second | 37 fps | 54 fps | Ask "is any drop near?" once per pixel, not once per sample (`js/bath.shaders.js:62`) |
| Pulling a print | 49 fps | 59 fps | Build the soft shadow in a quarter-size texture (`js/sheet.js:212`) |
| Cloth, time per frame | 10.3 ms | 3.5 ms | Flat typed arrays and precomputed lengths (`js/line.js:442`) |

### Bugs worth remembering

- **Cloth flung over the washing line.** Raw mouse movement was added as a force on every physics step, so a fast flick meant a huge push. Fix: pull the paper towards the hand's speed, and cap that speed. Sign to look for: a simulation that behaves when you move slowly and explodes when you move fast.
- **The stutter wasn't where it showed.** The powder section dropped frames, but the cost was the cloth next door, still running because it touched the edge of the screen. Timing each part separately found it.
- **"60 fps" measured at rest hid a 38 fps scroll.** Measure while doing what a visitor does.
- **A fix that changed nothing was still useful.** Making each drop's maths cheaper left the opening at 37 fps, which showed the cost was the number of loop steps (25 drops × 4 samples × 5 million pixels), not the work inside each one.
