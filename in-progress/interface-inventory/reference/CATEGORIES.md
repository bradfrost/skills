# Interface inventory categories

These are the 18 buckets an interface inventory rounds up. They're a
starting point, not a law; rename, merge, or add categories when your
product calls for it. Keep the ids in sync with `scripts/categories.json`.

Every category answers the same three questions:

- **What's in it.** The kinds of things that belong here.
- **What makes it a new variant.** The whole point of an interface
  inventory is to find *distinct* patterns, not yet another instance of the
  same thing. If two things would look and behave the same to a user, they're
  one variant, no matter how many times they show up or what they're called
  in the code.
- **Where it hides.** The spots people tend to miss.

Interaction states (hover, focus, active, disabled, loading) show up in two
places: capture a state inside its own category when it's visible on the page
(a disabled button is a button variant), and use **States & Focus** for the
states you have to *do* something to see. On the board, a component's focus
state sits with that component (a button's focus ring in Buttons), and
States & Focus keeps the global picture: the most common focus treatment
and anything that doesn't belong to one component.

---

### 1. Color & Style (`color-style`)

**What's in it:** every unique color, plus the other visual ingredients that
make a UI feel like itself: corner radii, shadows, borders, and font families.

**What makes it a new variant:** a different value. Five nearly identical
grays are five colors, and that's usually the story worth telling.

**Where it hides:** borders, focus rings, disabled states, chart colors,
and the one-off hex value somebody typed into a single page. For a deeper
pass on styles, pair this with a style roundup using a tool like CSS Stats.

### 2. Typography (`typography`)

**What's in it:** headings (h1 through h6), body text passages, links, lead
paragraphs, eyebrows and kickers, blockquotes, captions, and small print.

**What makes it a new variant:** a different combination of font family,
size, weight, line height, letter spacing, case, or color. An `h2` that looks
exactly like an `h3` is one variant (and a great thing to talk about).

**Where it hides:** card titles, table headers, form labels, footers, and
legal pages. Lots of things that are styled like headings aren't marked up
as headings, and vice versa.

### 3. Icons (`icons`)

**What's in it:** magnifying glasses, hamburgers, carets and arrows, social
icons, spinners, close buttons, favicons, and every other interface icon.

**What makes it a new variant:** a different drawing style (outline vs.
filled, stroke weight, corner style), size, or color treatment. Three
different right-facing arrows are three variants.

**Where it hides:** inside buttons and links, in form fields (search, date,
password reveal), in footers, and in 3rd-party widgets.

### 4. Image Types (`image-types`)

**What's in it:** logos, hero images, avatars, thumbnails, product shots,
illustrations, background images, and any other image pattern.

**What makes it a new variant:** a different shape or crop (aspect ratio,
circle vs. square), treatment (rounded corners, borders, shadows,
overlays), or role. This category is one of the hardest to round up, so be
generous with what counts.

**Where it hides:** CSS background images, which never show up as `<img>`,
and images inside cards and lists.

### 5. Buttons (`buttons`)

**What's in it:** the quintessential UI element: primary, secondary,
tertiary, ghost, icon-only, big, small, destructive, disabled, loading,
and links styled to look like buttons.

**What makes it a new variant:** a different fill, border, radius, size,
type treatment, or icon placement. A link styled as a button and a
`<button>` that look the same are one variant (with a markup difference
worth noting).

**Where it hides:** modals, cookie banners, forms at the bottom of long
pages, checkout flows, and error pages.

### 6. Forms (`forms`)

**What's in it:** text inputs, text areas, select menus, checkboxes,
radios, switches, sliders, date pickers, file uploads, search fields, labels,
help text, and fieldsets.

**What makes it a new variant:** a different control type, or the same
control with a different border, height, radius, label position, or
validation treatment.

**Where it hides:** login and signup, settings, search, checkout, contact
pages, newsletter signups in the footer, and admin tools.

### 7. Lists (`lists`)

**What's in it:** unordered, ordered, and description lists; bulleted,
numbered, lined, striped, and icon lists. Any collection presented as a list.

**What makes it a new variant:** a different marker, spacing, divider, or
layout (stacked vs. inline vs. grid).

**Where it hides:** feature lists on marketing pages, footers, search
results, and settings screens. (Navigation lists belong in Navigation.)

### 8. Navigation (`navigation`)

**What's in it:** primary nav, secondary and utility nav, footer nav,
breadcrumbs, pagination, tabs used as navigation, skip links, and
in-page tables of contents.

**What makes it a new variant:** a different layout, link treatment (color,
weight, underline), active-state treatment, or mobile behavior.

**Where it hides:** the utility bar above the header (which everybody calls
something different), account menus, and the footer links that lead to
pages nobody's looked at in years.

### 9. Messaging & Status (`messaging`)

**What's in it:** alerts, success and error messages, warnings, inline
validation, banners, badges, tags, pills, status indicators, loading
indicators and skeletons, empty states, and 404 pages.

**What makes it a new variant:** a different color treatment, icon, shape,
placement, or tone of voice.

**Where it hides:** almost always behind an action. Submit a form with
mistakes, search for nonsense, visit a page that doesn't exist, empty your
cart. This category is challenging and ESSENTIAL to get right.

### 10. Overlays (`overlays`)

**What's in it:** modals and dialogs, drawers and sheets, popovers,
tooltips, dropdown menus, toasts, and lightboxes. Anything that sits on top
of the page.

**What makes it a new variant:** a different size, position, backdrop,
shadow, corner radius, close treatment, or entrance motion.

**Where it hides:** behind clicks and hovers. Capture tools usually find
these in the markup but can't see them until someone opens them, so the
inventory lists what it found hidden and asks a human (or a scripted click)
to open it.

### 11. Interactive Components (`interactive`)

**What's in it:** accordions, tabs, carousels, sliders, disclosures,
steppers, and other components with moving parts.

**What makes it a new variant:** a different control treatment (chevron vs.
plus sign, tab underline vs. pill), layout, or behavior.

**Where it hides:** FAQs, product detail pages, and settings.

### 12. Blocks (`blocks`)

**What's in it:** cards, media objects, heroes, teasers, promos, tiles, and
other reusable clusters of image, heading, and text.

**What makes it a new variant:** a different arrangement (image left vs.
image top), container treatment (border, shadow, background), or type
hierarchy inside.

**Where it hides:** search results, related content, dashboards, and
marketing pages built by a different team.

### 13. Data Display (`data-display`)

**What's in it:** tables, charts and graphs, key-value pairs, stats and
metrics, progress bars, and meters.

**What makes it a new variant:** a different table treatment (striping,
borders, density, header style), chart style, or number formatting.

**Where it hides:** account and billing pages, dashboards, admin tools, and
PDFs and emails that live outside the main product.

### 14. Media (`media`)

**What's in it:** video players, audio players, embedded podcasts, and
other rich media.

**What makes it a new variant:** a different player, control treatment, or
aspect ratio.

**Where it hides:** help centers, onboarding, and marketing pages.

### 15. Global & Layout (`global-layout`)

**What's in it:** headers, footers, page shells, sidebars, containers, and
the grids that hold everything together.

**What makes it a new variant:** a different header or footer design, a
different container width, or a different grid.

**Where it hides:** microsites, campaign pages, logged-in vs. logged-out
experiences, and checkout flows that drop the main header.

### 16. 3rd Party & Advertising (`third-party`)

**What's in it:** cookie banners, chat widgets, embedded social posts, maps,
iframes, ads, sponsored content, and anything else that isn't hosted on
your own domain.

**What makes it a new variant:** a different vendor or a different
treatment. These are worth capturing even when you can't change them,
because they sit right next to your own UI.

**Where it hides:** first visits (cookie banners), the bottom-right corner
(chat), and pages that load slowly.

### 17. Motion (`motion`)

**What's in it:** transitions and animations: hover and focus transitions,
menus and drawers opening, page transitions, loading animations, scroll
effects, and carousel movement.

**What makes it a new variant:** a different duration, easing curve, or
choreography. Two hover fades at 0.2s and 0.15s are two variants, and that
difference is usually invisible until you put them side by side.

**Where it hides:** everywhere, which is why it used to be so hard to
inventory. Capture it as short screen recordings or frame strips, and read
the actual durations and easings from the CSS. Also note whether the UI
respects `prefers-reduced-motion`.

### 18. States & Focus (`states-focus`)

**What's in it:** focus indicators, plus hover, active, selected, and
pressed states that you only see while interacting.

**What makes it a new variant:** a different visible change. A thick custom
focus ring, the browser's default ring, and NO visible change at all are
three variants, and the last one is worth knowing about.

**Where it hides:** keyboard users find these immediately; everyone else
rarely sees them. Tab through every page.
