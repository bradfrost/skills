# Inventory intake

Three questions, then an access check. Ask them conversationally, one at a
time, and keep it quick; the user should be capturing within a few minutes.
Write the answers to `interface-inventory/INVENTORY.md`.

## The three questions

**1. Which UIs should we include?**

> What should this inventory cover? You can mix and match: live websites or
> apps (URLs), design files (Figma links), code libraries (a repo or a
> Storybook), and product design files. The wider you go, the better the
> cross-section, so feel free to include the weird corners: the help center,
> the admin tools, the campaign microsite from three years ago.

For each source, note its name (the one the team uses), how to reach it,
and whether it needs a login. If a source needs a login, ask whether there's
a test account or a saved browser session you can use; never ask for
someone's personal password.

**2. Which categories should we round up?**

> Do you want all 18 categories, or a focused pass? For example, "just forms
> across the whole product ecosystem" or "buttons, typography, and color."

Show the list from `reference/CATEGORIES.md` with one line each. Default:
all of them.

**3. Anything else to consider?**

> Anything else I should know? For example, what you're hoping to get out of
> this, things to watch out for, areas to skip, screen sizes that matter, or
> a deadline.

Listen for the goal, because it shapes the summary. "Selling a design system
to leadership" wants the variety front and center; "scoping our forms
refactor" wants exhaustive coverage of one category; "seeing how well teams
adopted the system" wants a clear split between system and non-system
patterns.

## The access check

Before planning, check what you can actually reach. Don't assume; look at
your own tools and make one test call where you can.

| Source | What you need | Check |
|---|---|---|
| Live site or app | A browser you can drive (Playwright, a browser automation tool, or a browser extension) | Load one page and take one screenshot |
| Storybook | The same, plus its `index.json` | Fetch `<storybook>/index.json` |
| Figma design file | A Figma connection | Read one frame from the file the user gave you (see `reference/FIGMA-ACCESS.md`) |
| Code library | File access, ideally a running Storybook or demo | Find the components directory |
| FigJam output | A Figma connection that can create or edit FigJam boards | Note it; you'll test it when you build the board |
| Automated capture | Node 18+ and Playwright | `node --version`, then try `node scripts/capture.mjs` with a one-page config |

Record each source's access as **live** (you captured from it),
**partial** (you can reach some of it, such as one Figma node at a time), or
**none** (you'll need screenshots or exports from the user). Tell the user
plainly what's missing and what it would take, then carry on with what you
have.

## INVENTORY.md

```markdown
# Interface inventory

Date: <date>
Goal: <in the user's words>
Categories: <all, or the list>
Screen sizes: <default: desktop 1280px; add mobile 390px if asked>
Watch-outs: <anything from question 3>

## Sources

| Source | Kind | How to reach it | Login | Access |
|---|---|---|---|---|
| <name> | live site / Storybook / Figma / code | <url, file, or path> | <none, test account, saved session> | live / partial / none |

## Not covered

- <what's out of reach, and what would unlock it>
```
