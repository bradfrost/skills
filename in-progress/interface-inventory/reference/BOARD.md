# Laying out the board

The board is where the team actually meets the inventory, so it's worth
getting right. There's one section per category, with the category's description at the
top so nobody has to guess what belongs there, and the screenshots grouped
into subcategories underneath.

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

This reads `inventory.json` and writes a handful of small scripts to
`<inventory>/figjam/`, Plugin API code that builds the whole board. Each one
stays under the 50KB a single `use_figma` call accepts, so a big inventory
never has to be split by hand.

The board has two pages:

- **Inventory,** the working page:
  - **Start here:** the title, how to use the board, and an "Assets used in
    this inventory" list that links every page and story the capture looked
    at, grouped by source.
  - **One section per category,** with its description and counts.
  - **Subcategories as columns.** Categories stack top to bottom, and
    inside each one the subcategories sit side by side, so checkboxes get
    a column and text fields get a column, the way a good Storybook groups
    its stories. Read across to compare subcategories; read down a column
    to see every variant of one thing. The rules live in `categories.json`
    under `subcategories`; anything they don't catch lands in "Other".
  - **A card for every variant,** with the screenshot on top and two
    things underneath: a title saying where it was found and how often, and
    its class names as code. The title links to the asset itself (the page
    for web work, the Figma frame for Figma, the document for anything
    static), quietly, with a small arrow instead of a big blue underline.
    Both are set small on purpose so the screenshot leads.
    The CSS isn't spelled out; the link is one click away and the list of
    properties was mostly noise. Typography and Motion are the exceptions,
    because there the properties ARE the variant (every font property, the
    duration and easing). Each column is as wide as its widest screenshot
    (within limits), and the image keeps every captured pixel, so zooming
    in stays sharp.
  - **Color & Style as real swatches,** not pictures of swatches: every
    color from every source in one place, clustered by hue (neutrals first,
    sorted light to dark), with use counts, the sources that use it, and
    near-duplicates called out. Radii, shadows, and font families per
    source sit underneath.
  - **Focus states next to their components.** A button's focus ring sits
    in Buttons and a field's in Forms; States & Focus keeps the most common
    focus treatment across everything, plus any focus states that don't
    belong to a component.
- **At a glance,** the same categories and subcategory columns with nothing
  but the previews. No labels, no specs, no code. It's there for the gut
  reaction ("we have HOW many text fields?!"), which is usually where the
  best conversations start.

It also writes `uploads.json` (the screenshots, in frame order) and copies
the screenshots, untouched, to `img/`. Screenshots are shown one board unit
per captured pixel, so a 2x capture stays sharp.

### 2. Build it

Create a new FigJam file, then run the scripts with `use_figma` in the order
the plan prints: `00-start.js`, then each section script (`01-color-style.js`,
`02-…`), then the layout script, which arranges the sections on both pages
and returns `frameIds`, one per screenshot, in the same order as
`uploads.json`. Each empty frame on the Inventory page is also named
`img:<category>--NN` after its screenshot. Run `zz-mirror.js` last, after
the images are in (step 3).

### 3. Fill the frames

Call the Figma MCP's `upload_assets` tool with `count` set to the number of
screenshots (at most 60 per call), `nodeIds` set to the frame IDs, and
`scaleMode: "FIT"`. It hands back one upload URL per frame. POST each file
in `uploads.json` to its URL, in order:

```bash
curl -s -X POST -H "Content-Type: image/png" --data-binary @figjam/img/buttons--01.png "<upload url>"
```

Then run `zz-mirror.js`, which copies every image onto its twin on the At a
glance page, so you only upload each screenshot once.

It's important to know that this step needs a machine that can reach
Figma's upload URLs. Some sandboxes and cloud environments can't. If yours
can't, you have two choices:

- **`--embed`:** rerun the plan with `--embed` and run the `images-01.js`,
  `images-02.js`... scripts it writes, then `zz-mirror.js`. That works
  anywhere, but every image travels through your context, so keep it to
  small inventories (a dozen or two screenshots).
- **Leave the frames empty** and say so plainly. Each frame is sized to
  its screenshot and named after it (`img:buttons--01`), in the same order
  as `uploads.json`, so a person (or an agent on their own machine, where the
  upload step usually works fine) can fill them in later.

### 4. Check it

Take a screenshot of both pages and look at them. Every section should have
its description, every card should have its info, the At a glance page
should match the Inventory page image for image, and nothing should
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
