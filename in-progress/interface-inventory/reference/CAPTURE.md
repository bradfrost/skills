# Capturing an interface inventory

How to get screenshots out of each kind of source, from the most automated
option down to the most manual. Use the best option you actually have, say
which one you used, and drop down the list when a tool isn't there.

## Live sites, apps, and Storybooks

### Option A: the capture script (best)

`scripts/capture.mjs` does a full automated pass. It needs Node 18+ and
Playwright:

```bash
npm i -D playwright && npx playwright install chromium
```

(If Chrome is already installed, the script will use it when Playwright's
own browser isn't there.)

Write a config file next to the user's project:

```json
{
  "out": "interface-inventory/2026-12-07",
  "categories": ["all"],
  "viewports": [{ "name": "desktop", "width": 1280, "height": 800 }],
  "maxPagesPerSource": 15,
  "sources": [
    { "name": "Marketing site", "urls": ["https://example.com/"], "crawl": 10 },
    { "name": "Local build", "urls": ["http://localhost:8080/"], "publicUrl": "https://staging.example.com/" },
    { "name": "Checkout", "urls": ["https://example.com/cart", "https://example.com/checkout"] },
    { "name": "Design system", "storybook": "https://storybook.example.com" },
    { "name": "Admin", "urls": ["https://admin.example.com/"], "storageState": "admin-session.json" }
  ]
}
```

- `urls` lists pages to visit; `crawl` follows that many same-site links
  from the first one.
- `storybook` reads the Storybook's `index.json` and visits every story.
- `storageState` is a saved Playwright session for logged-in areas (the
  user can create one with `npx playwright codegen --save-storage=admin-session.json <url>`
  and sign in themselves).
- `publicUrl` is optional. When you capture a local or staging build, it
  tells the board where the same pages live publicly, so the links on the
  board work for everyone.
- `scale` (default `2`) is the screenshot pixel density. 2x keeps the
  screenshots crisp when people zoom in on the board.
- `maxVariantsPerSource` (default `60`) and `maxVariants` (default `400`)
  cap how many distinct variants each category keeps, per source and
  overall. The per-source cap is what makes sure a big product early in the
  list can't crowd out the design system later in the list. If a category
  hits either cap, the script says so loudly at the end and in
  `summary-data.md`; tell the user, and raise the cap if it matters.
- Pages that redirect to another site (usually a sign-in page) are
  skipped and listed under problems, so nobody's login form ends up in
  the inventory.
- `categories` takes ids from `CATEGORIES.md`, such as `["forms", "buttons"]`.
- Add `{ "name": "mobile", "width": 390, "height": 844 }` to `viewports`
  for a responsive pass.

Run it:

```bash
node <skill>/scripts/capture.mjs --config inventory.config.json
```

What it does, so you can describe it honestly:

- **Finds candidates** per category with selectors and class-name tokens
  (including inside web components' shadow DOM), skipping invisible ones.
- **Fingerprints** each candidate by the computed styles that matter for
  its category (a button's fill, border, radius, padding, and type; a form
  field's type and borders), and keeps one screenshot per fingerprint across
  every source. Instance counts, pages, and class names are recorded for each.
- **Color & Style:** tallies every color, radius, shadow, and font family
  per source and renders a swatch sheet.
- **Motion:** records every transition and animation (property, duration,
  easing), hovers the first example of each, and saves a frame strip.
  It also counts `prefers-reduced-motion` rules it can read.
- **States & Focus:** tabs through each page and records what visibly
  changes on focus, including when nothing does.
- Writes `inventory.json`, `summary-data.md` (counts and what varies), and
  `index.html` (a contact sheet).

What it can't do:

- It only sees what's on the page without interaction. Overlays,
  validation messages, and menus are usually listed as "hidden until
  interaction" rather than captured.
- Fingerprints are computed styles, so it can split one pattern into two
  when a container changes an inherited value, and it can merge two patterns
  that differ only in an icon or image. Look at the contact sheet before you
  trust a count, and merge or split by hand when it's wrong (say so in the
  summary).
- Its selectors are heuristics. An empty category may mean the product has
  none, or that the markup uses names the script doesn't know. Check before
  you report "none."
- Motion frames are approximate, and it doesn't record scroll-triggered or
  page-transition animation.
- It never logs in on its own.

### Option B: your own browser tools

With a browser tool but no script, work category by category on each page:
find the candidates, compare them against what you've already captured,
and screenshot only new variants, cropped to the element. Read computed
styles (through the page's JavaScript, if your tool can run it) so your
"what varies" notes cite real values. For motion, record a short screen
capture or a sequence of screenshots during a hover, and read
`transition` and `animation` values from the CSS. For focus, press Tab and
screenshot what changes.

### Option C: no browser at all

Ask the user for screenshots or a screen recording, or for them to run the
capture script themselves and share the folder. Tag anything you didn't
capture yourself as reported by the user.

## Interactions worth doing by hand

Automation misses the stuff behind interactions, which is exactly where
inconsistency piles up. On a second pass, try to:

- open menus, dropdowns, modals, drawers, and tooltips it found hidden;
- submit forms empty and with bad input to see validation;
- trigger empty states (search for nonsense, empty a cart);
- visit a URL that doesn't exist to see the 404;
- resize to a phone width and open the mobile nav.

## Design files

Use whatever Figma connection the user has; `FIGMA-ACCESS.md` says what each
one can reach. The useful moves:

- **Component libraries:** list the components and their variant
  properties, then screenshot each component set. Every variant property
  value is a candidate variant; collapse the ones that look identical.
- **Product design files:** screenshot the frames the user points you at,
  then crop or screenshot individual layers that are new patterns. Note
  detached instances and local one-off components, since they're often the
  most interesting variants.
- Record the layer and component names you find; they feed the naming
  comparison in the summary.

With a node-at-a-time connection, ask the user for links to the pages or
frames that matter rather than guessing. Without any connection, ask for
exports (PNG or PDF) of the relevant pages.

## Code libraries

If the library has a Storybook or a demo site, run it and treat it as a live
source. That's by far the best route, because you capture what actually
renders. If you can only read the code, list components and their variants
from the source (props, modifiers, CSS classes), say there are no
screenshots for that source, and use the names in the naming comparison.

## Naming files

Keep everything in one folder per inventory, one subfolder per category id,
files named `NN-<source>.png` in the order you found them. Add hand-captured
screenshots the same way and add a line for each to the summary, so the
board and summary stay in sync.
