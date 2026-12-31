# Nonpareil

An interactive homepage for an imagined paper-marbling studio. The water, ink, paper, cloth and pigment are all simulated live in the browser with raw WebGL2, using no images, video or libraries.

![The word Nonpareil floating as wet ink on a marbled bath](docs/bath.jpg)

## What you can do

- **Marble a sheet.** Drag a pin, comb or brush through the ink, click to add colour, then pull a print.
- **Scroll through the recipe.** Four moves build a nonpareil pattern as you scroll down, and undo themselves as you scroll back.
- **Push the prints about.** Finished sheets hang on a washing line and move like cloth.
- **Scatter the pigment.** 262,144 grains of powder form the thing each colour comes from, and find their way back when disturbed.
- **Bind a book.** The last sheet you pull becomes the cover of a 3D book you can turn and open.

| | |
| --- | --- |
| ![A combed nonpareil pattern](docs/recipe.jpg) | ![Five marbled sheets on a washing line](docs/line.jpg) |
| ![An indigo plant made of blue powder](docs/pigment.jpg) | ![A book with a marbled cover](docs/book.jpg) |

## How it works

Rather than pushing ink around, each pixel in a pattern works out where it came from by running the marbler's moves backwards. That keeps patterns sharp at any zoom.

The cloth uses Verlet integration: points on a grid move freely, then get nudged back to their proper distance from each other. The powder keeps every grain's position and velocity in textures, so the GPU can update them all at once.

Only the scenes on screen run, and quality drops automatically if frames are missed. [LEARNING.md](LEARNING.md) covers the concepts, performance measurements and bugs in detail.

## Running it

There is no build step, but the page uses JavaScript modules, so it needs a local server and a browser with WebGL2.

```bash
git clone https://github.com/AryanThapa7/nonpareil.git
cd nonpareil
python3 -m http.server 8000
```

Then open <http://localhost:8000>.

## Where things are

| File | Purpose |
| --- | --- |
| `js/main.js` | Starts the page and connects the scenes |
| `js/bath.js`, `js/bath.shaders.js` | The ink bath |
| `js/moves.js`, `js/pattern.js` | Marbling moves and patterns |
| `js/recipe.js` | The scroll-driven recipe |
| `js/line.js` | Prints on the washing line |
| `js/powder.js`, `js/shapes.js` | Pigment powder and the shapes it forms |
| `js/book.js` | The 3D book |
| `js/gl.js` | A thin layer over WebGL2 |
