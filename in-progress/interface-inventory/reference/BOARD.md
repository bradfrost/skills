# Laying out the board

The board is where the team actually meets the inventory, so it's worth
getting right. Everything lives on one big canvas: one section per category,
the category's description at the top so nobody has to guess what belongs
there, and the screenshots laid out underneath with a label on each one.

Always build a **new** board. Never write into a template someone shared
with you or into the board a team already uses for other work; make a fresh
file and leave their originals exactly as they were.

## FigJam (preferred)

You need a Figma connection that can write to FigJam (for example, the
Figma MCP server's `use_figma` tool). See `FIGMA-ACCESS.md` for what each
connection can actually do.

### 1. Plan the board

```bash
node scripts/figjam-plan.mjs --inventory interface-inventory/YYYY-MM-DD --title "Interface Inventory: <product>"
```

Add `--public-url "<source name>=<public origin>"` for any source you
captured from a local or staging server, so its links work for everyone.

This reads `inventory.json` and writes `<inventory>/figjam/00-board.js`,
Plugin API code that builds the whole board:

- **Start here:** the title, how to use the board, and an "Assets used in
  this inventory" list that links every page and story the capture looked
  at, grouped by source.
- **One section per category,** with its description and counts.
- **Color & Style as real swatches,** not pictures of swatches: every color
  from every source in one place, clustered by hue (neutrals first, sorted
  light to dark), with use counts, the sources that use it, and
  near-duplicates called out. Radii, shadows, and font families per source
  sit underneath.
- **A card for every other variant:** the screenshot, where it was found
  and how often, its class names as code, the properties that make it
  distinct (every font property, for typography), and a link to the page
  it came from.
- **Focus states next to their components.** A button's focus ring sits in
  Buttons and a field's in Forms; States & Focus keeps the most common
  focus treatment across everything, plus any focus states that don't
  belong to a component.

It also writes `uploads.json` (the screenshots, in frame order) and copies
the screenshots, untouched, to `img/`. Screenshots are shown one board unit
per captured pixel, so a 2x capture stays sharp.

### 2. Build it

Create a new FigJam file, then run `00-board.js` with `use_figma`. It
returns `frameIds`, one per screenshot, in the same order as `uploads.json`.
Each empty frame is also named `img:<category>--NN` after its screenshot.

### 3. Fill the frames

Call the Figma MCP's `upload_assets` tool with `count` set to the number of
screenshots (at most 60 per call), `nodeIds` set to the frame IDs, and
`scaleMode: "FIT"`. It hands back one upload URL per frame. POST each file
in `uploads.json` to its URL, in order:

```bash
curl -s -X POST -H "Content-Type: image/png" --data-binary @figjam/img/buttons--01.png "<upload url>"
```

It's important to know that this step needs a machine that can reach
Figma's upload URLs. Some sandboxes and cloud environments can't. If yours
can't, you have two choices:

- **`--embed`:** rerun the plan with `--embed` and run the `01-images.js`,
  `02-images.js`... scripts it writes. That works anywhere, but every image
  travels through your context, so keep it to small inventories (a dozen or
  two screenshots).
- **Leave the frames empty** and say so plainly. Each frame is sized to
  its screenshot and named after it (`img:buttons--01`), in the same order
  as `uploads.json`, so a person (or an agent on their own machine, where the
  upload step usually works fine) can fill them in later.

### 4. Check it

Take a screenshot of the board and look at it. Every section should have
its description, every frame should have a caption, and nothing should
overlap. Then share the link.

## Without FigJam

The capture folder is a perfectly good deliverable on its own:

- **Folder:** `YYYY-MM-DD/<category>/NN-<source>.png`, plus `index.html`,
  a contact sheet anyone can open in a browser.
- **Slides:** if you can make Google Slides or Keynote files, do one slide
  per category with its description, then the screenshots. If you can't,
  say so and hand over the folder.
- **PDF:** print `index.html` to PDF from a browser.

Whatever the format, keep the category descriptions with the screenshots.
A pile of pictures without the "what belongs here" context is exactly what
the team will end up arguing about instead of the actual patterns.
