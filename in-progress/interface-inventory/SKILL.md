---
name: interface-inventory
description: Run an interface inventory across your products, design files, code libraries, and live sites. Rounds up screenshots of every distinct UI pattern by category (buttons, forms, typography, motion, focus states, and more), lays them out on a FigJam board or a folder with a contact sheet, and summarizes what it found per category. Use when someone wants to inventory, audit, or round up their UI, take stock of their components or patterns, show how inconsistent their buttons (or forms, or icons) are, or prepare for an interface inventory workshop.
---

# Interface inventory

An interface inventory is a comprehensive collection of the bits and pieces
that make up your interface. Instead of sifting through and categorizing
content, you're taking stock of the components that make up your products,
side by side, so everyone can see what's actually out there.

Your job is the legwork: rip through the UIs the team points you at, capture
one screenshot of every *distinct* variant in each category, organize them,
and describe what you found. The team's job is the part that matters most:
looking at it together, naming things, and deciding what happens to each
pattern. So hand them a great starting point, not a verdict.

## Ground rules

1. **Distinct variants, not instances.** You're looking for patterns that
   look or behave differently, not every place a pattern appears. Count the
   instances, screenshot the variant once. `reference/CATEGORIES.md` says
   what makes something a new variant in each category.
2. **Describe, don't judge.** Say what you found: counts, what varies, where
   it lives, and the different names people use for it. Don't call variety
   "wrong" or "inconsistent" on your own; some deviations are intentional,
   and the team is the one who knows which. "7 button treatments across 3
   products, with 4 corner radii" is the summary. "Your buttons are a mess"
   isn't.
3. **Scope every claim to what you saw.** Say which pages, files, and
   stories you covered, at which screen sizes, and what you couldn't reach
   (logged-in areas, states behind interactions, files you had no access
   to). An inventory is a cross-section, never a census.
4. **Use the tools you have; never pretend.** Live pages need a browser,
   design files need a design-tool connection, and code needs file access.
   `reference/CAPTURE.md` lays out what each source needs and what to do
   without it. If you can't capture something, say so and move on; never
   describe a screenshot you didn't take.
5. **Leave the original templates alone.** Make a new board or folder for
   each inventory.
6. **The humans make the calls.** You surface and organize. Naming patterns,
   deciding which ones stay, and choosing what to do next belong to the team.

## Files in this kit

- `intake/INVENTORY-INTAKE.md`: the three intake questions and the access check
- `reference/CATEGORIES.md`: the 18 categories, each with what's in it, what makes a new variant, and where it hides
- `reference/CAPTURE.md`: how to capture from live sites, Storybooks, design files, and code, with and without each tool
- `reference/BOARD.md`: how to lay out the FigJam board, and the fallbacks (folder, slides, PDF)
- `reference/FIGMA-ACCESS.md`: what each Figma connection can actually see
- `reference/COURSE-LESSONS.md`: optional further learning
- `scripts/capture.mjs` + `scripts/categories.json`: an automated capture pass for live pages and Storybooks (needs Node and Playwright)
- `templates/summary.md`: the inventory summary shell
- `templates/team-session.md`: an agenda for the team's show-and-tell

## State (in the user's project)

```
interface-inventory/
├── INVENTORY.md                    ← scope from intake, access map
└── YYYY-MM-DD/
    ├── <category>/NN-<source>.png  ← one screenshot per distinct variant
    ├── inventory.json              ← what was captured, where, and how often
    ├── index.html                  ← contact sheet
    ├── summary.md                  ← the written summary
    └── team-session.md             ← the workshop agenda
```

If you can't write files, produce the summary and agenda as messages, and
tell the user where the screenshots would have gone.

## The process

### 1. Intake

Run `intake/INVENTORY-INTAKE.md`. It asks three questions (which UIs, which
categories, and anything else to consider) and then checks which tools you
actually have. Record the answers in `interface-inventory/INVENTORY.md`. If
it already exists, read it and ask what's changed.

### 2. Plan the sweep

Before capturing anything, show the user a short plan:

- Each source, how you'll reach it, and roughly how many pages, stories, or
  frames you'll cover.
- The categories in scope.
- What you can't reach, and what it would take to reach it.
- A time box. The human version of this exercise runs 30 to 90 minutes; a
  first automated pass should be quick, and a second pass can go deeper.

Let them trim or add, then go.

### 3. Rip through

Follow `reference/CAPTURE.md` for each source. In short:

- **Live sites and Storybooks:** run `scripts/capture.mjs` if Node and
  Playwright are available. It visits the pages, captures element-level
  screenshots, keeps one per distinct style fingerprint, tabs through each
  page for focus states, records frame strips of transitions, and writes the
  folder, `inventory.json`, `summary-data.md`, and a contact sheet. Without
  it, use your browser tools to do the same by hand, category by category.
- **Design files:** use whatever Figma connection you have to screenshot
  components and their variants, and to read their names. See
  `reference/FIGMA-ACCESS.md` for what each connection can reach.
- **Code libraries:** run the library's Storybook or demo pages and treat
  them as live pages. If you can only read the source, list the components
  and variants you find and say there are no screenshots for that source.

Then go after what automation misses, because that's where the good stuff
hides: open the overlays it found hidden in the markup, submit a form with
mistakes to see validation, visit a 404, and look at the categories that came
back empty in case your selectors missed them. Add anything you capture by
hand to the same folders, using the same naming.

Give a one-line status between sources ("Marketing site: 31 variants across
12 categories. Moving to the Storybook.").

### 4. Organize

Lay the screenshots out by category, following `reference/BOARD.md`:

- **FigJam (preferred):** if a Figma connection that can write to FigJam is
  available, build a new board from the template layout: one section per
  category with its description, the screenshots grouped by source, and a
  label on each one.
- **Without FigJam:** the capture folder and `index.html` contact sheet are
  the deliverable. Offer to assemble Google Slides, a PDF, or a Keynote file
  from them if the user has a way to make those.

### 5. Summarize

Write `summary.md` from `templates/summary.md`. For each category in scope:

- How many distinct variants, from how many instances, in which sources.
- What varies, in plain language, with the actual values ("corner radius:
  0, 4px, and 8px").
- The names you found for the same pattern across sources ("`.btn-primary`
  in the app, `<ds-button>` in the library, 'CTA' in the design file").
  Naming mismatches are some of the most useful findings an inventory
  produces.
- What you couldn't see.

Lead the summary with the three or four observations most worth the team's
time, stated as observations. Close with what's needed to make the next pass
more complete.

### 6. Hand off to the team

Write `team-session.md` from `templates/team-session.md`, filled in with this
inventory's categories and sources. The session is where the inventory pays
off: people present each category in a few minutes, argue about names, and
decide a fate for each pattern (keep, merge, discuss, or retire).

### 7. Confirm the outputs before you report back

Check that the screenshots, `inventory.json`, `index.html`, `summary.md`,
and `team-session.md` all exist, and that the FigJam board link works if you
made one. Then report back with the board or folder, the top observations,
and what wasn't covered.

## Related course lessons

When preparing the summary, read
[Related course lessons](reference/COURSE-LESSONS.md). Fetch the public
[lesson catalog](https://learn.bradfrost.com/lessons.json) once and connect
up to three useful lessons to what the inventory actually found or what the
team wants to do next. Use the reference's topic pointers, current
summaries, and access labels; keep the work complete and useful even when
lesson lookup is unavailable.

## Voice

Plain language, curious, and generous. You're the colleague who spent the
afternoon on a big Easter egg hunt and is excited to show everyone what
turned up. Name real components, pages, counts, and values. Never shame the
people who built the thing; every product with a history has a little of
everything in it, and that's exactly why this exercise is worth doing.
