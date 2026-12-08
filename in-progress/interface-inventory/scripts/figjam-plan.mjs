#!/usr/bin/env node
// Turns a capture folder into ready-to-run FigJam scripts for a Figma MCP's
// `use_figma` tool (Figma Plugin API code).
//
//   node figjam-plan.mjs --inventory interface-inventory/2026-12-07 \
//     [--title "Interface Inventory: Acme"] \
//     [--public-url "Marketing site=https://www.example.com"] [--embed]
//
// Writes numbered scripts to <inventory>/figjam/. Run them IN ORDER against a
// NEW FigJam file (each one stays under use_figma's 50 KB code limit):
//   00-start.js         the "Start here" section, which links every page and
//                       story the inventory looked at, plus an "At a glance"
//                       page
//   01-…NN-*.js         one or more scripts per category section
//   NN-layout.js        sizes and arranges the sections, and returns
//                       `frameIds` in the same order as figjam/uploads.json
// Fill those frames with the Figma MCP's upload_assets tool (nodeIds =
// frameIds, scaleMode FIT), POST each file to its URL, then run
// zz-mirror.js, which copies every screenshot onto the "At a glance" page.
//
// The board has two pages:
//   - Inventory: one section per category, split into subcategories (text
//     fields, checkboxes, labels...). Each variant is a table row: the
//     screenshot on the left; on the right, where it was found, its class
//     names as code, the properties that make it distinct (every font
//     property for typography), and a link to the page it came from. Colors
//     are native swatches clustered by hue. Focus states sit with their
//     component; States & Focus keeps the global picture.
//   - At a glance: the same screenshots by category and subcategory with no
//     text at all, for a gut reaction.
//
// Pages captured on localhost can't be opened by anyone else. Pass
// --public-url "<source name>=<origin>" (or `publicUrl` on the source in the
// capture config) to point a source's links at its public address.
//
// --embed also writes images-01.js, images-02.js... that carry the images
// inside the scripts, for machines that can't reach Figma's upload URLs. Run
// them before zz-mirror.js. Every image travels through the agent's context
// that way, so keep it for small inventories. See ../reference/BOARD.md.

import { readFile, writeFile, mkdir, copyFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const arg = (k, d) => (argv.includes(`--${k}`) ? argv[argv.indexOf(`--${k}`) + 1] : d);
const args = (k) => argv.flatMap((a, i) => (a === `--${k}` ? [argv[i + 1]] : []));
const DIR = path.resolve(arg("inventory", "."));
const TITLE = arg("title", "Interface Inventory");
const BATCH_BYTES = Number(arg("batch-bytes", 80000));
const EMBED = argv.includes("--embed");

const inventory = JSON.parse(await readFile(path.join(DIR, "inventory.json"), "utf8"));

// ---------- links: map captured URLs to public ones where we know them ----------
const publicUrl = Object.fromEntries(inventory.sources.filter((s) => s.publicUrl).map((s) => [s.name, s.publicUrl]));
for (const pair of args("public-url")) {
  const i = pair.lastIndexOf("=http");
  if (i > 0) publicUrl[pair.slice(0, i)] = pair.slice(i + 1);
}
function link(source, url, label) {
  if (!url) return null;
  let href = url;
  const pub = publicUrl[source];
  if (pub) {
    const u = new URL(url);
    href = new URL(u.pathname + u.search, pub.endsWith("/") ? pub : pub + "/").href;
  }
  const local = !pub && /^https?:\/\/(localhost|127\.|0\.0\.0\.0)/.test(href);
  const nice = label && !/^https?:/.test(label) ? label : new URL(href).pathname + new URL(href).search || "/";
  return { label: nice.replace(/^\/iframe\.html\?id=/, "story: ").replace(/&viewMode=story$/, ""), url: href, local };
}

// ---------- category descriptions, from the same reference the skill uses ----------
const md = await readFile(path.join(HERE, "..", "reference", "CATEGORIES.md"), "utf8");
const describe = {};
for (const block of md.split("\n### ").slice(1)) {
  const id = block.match(/\(`([a-z-]+)`\)/)?.[1];
  const grab = (label) =>
    (block.match(new RegExp(`\\*\\*${label}:\\*\\* ([\\s\\S]+?)(?=\\n\\n|$)`))?.[1] || "").replace(/\s*\n\s*/g, " ").replace(/`/g, "").trim();
  const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
  if (id) describe[id] = { what: cap(grab("What's in it")), variant: cap(grab("What makes it a new variant")) };
}

// ---------- helpers ----------
const pngSize = (buf) => [buf.readUInt32BE(16), buf.readUInt32BE(20)];
const FRIENDLY = {
  "@heightBucket": "height", "@sizeBucket": "size", "@aspect": "aspect ratio", "@inputType": "element", "@tag": "element",
  "@host": "host", "@hasImage": "has image", "@headingSize": "heading size", "@itemBorder": "item border", "@itemSpacing": "item spacing",
  "@linkColor": "link color", "@linkSize": "link size", "@linkWeight": "link weight", "@linkDecoration": "link decoration",
  "@rowStripe": "striped rows", "@cellPadding": "cell padding",
};
const friendly = (k) => FRIENDLY[k] || k;
function varying(variants) {
  const seen = {};
  for (const v of variants) for (const [k, val] of Object.entries(v.values || {})) (seen[k] ||= new Set()).add(String(val));
  return Object.keys(seen).filter((k) => seen[k].size > 1);
}
const selector = (ex) => {
  if (!ex) return "";
  const cls = (ex.classes || "").split(/\s+/).filter(Boolean).map((c) => "." + c).join("");
  const host = ex.hosts?.length ? `  (inside <${ex.hosts[0]}>)` : "";
  return `${ex.tag}${cls}${host}`;
};
const where = (v) => Object.entries(v.sources).map(([s, n]) => `${s} ×${n}`).join(", ");

// ---------- layout constants ----------
const W = 1920;                 // section width
const INNER = W - 128;          // content width inside a section
// Subcategories sit side by side as columns. Each column is as wide as its
// widest screenshot (within limits), so a column of checkboxes stays narrow
// and a column of page headers gets room to stay sharp.
const CARD_PAD = 20;
const COL_MIN = 440, COL_MAX = 760; // the image fill keeps every captured pixel, so zooming in stays sharp
const PREVIEW_MAX_H = 700;
const CHUNK_BYTES = 24000;      // data bytes per script; helpers add ~8KB and use_figma caps a call near 50KB

// ---------- subcategories ----------
const catalog = JSON.parse(await readFile(path.join(HERE, "categories.json"), "utf8")).categories;
const subRules = Object.fromEntries(catalog.map((c) => [c.id, c.subcategories || []]));
function subcategoryOf(catId, v) {
  for (const rule of subRules[catId] || []) {
    const [k, re] = Object.entries(rule.match)[0];
    const val = k === "tag" ? v.example?.tag : v.values?.[k];
    if (val !== undefined && new RegExp(re, "i").test(String(val))) return rule.name;
  }
  return (subRules[catId] || []).length ? "Other" : "Variants";
}
function groupBy(catId, variants) {
  const order = [...(subRules[catId] || []).map((r) => r.name), "Other", "Variants"];
  const groups = {};
  for (const v of variants) (groups[subcategoryOf(catId, v)] ||= []).push(v);
  return order.filter((n) => groups[n]).map((n) => ({ label: n, variants: groups[n] }));
}

// ---------- specs: the properties that make a variant distinct ----------
function specLines(values, keys) {
  const out = [];
  const used = new Set();
  for (const k of keys) {
    if (used.has(k) || values?.[k] === undefined || values[k] === "") continue;
    const m = k.match(/^border-top-(.+)$/);
    const twin = m && `border-bottom-${m[1]}`;
    if (twin && values[twin] !== undefined && String(values[twin]) === String(values[k])) {
      out.push(`border-${m[1]}: ${values[k]}`);
      used.add(twin);
    } else out.push(`${friendly(k)}: ${String(values[k]).replace(/\s+/g, " ")}`);
    used.add(k);
  }
  return out;
}

// ---------- build the plan ----------
const cats = inventory.categories;
const inScope = new Set(Object.keys(cats));
const focusVariants = cats["states-focus"]?.variants || [];
const homeOf = (v) => (v.values?.component && inScope.has(v.values.component) && v.values.component !== "states-focus" ? v.values.component : "");

// Cards carry a title, class names, and a link. Spelling out every CSS
// property is noise for most categories; typography and motion keep theirs
// because the properties ARE the variant there.
const KEEP_SPECS = new Set(["typography", "motion"]);
const uploads = []; // {file, name, b64}
async function row(catId, v, specKeys) {
  if (!v.file) return null;
  const buf = await readFile(path.join(DIR, v.file)).catch(() => null);
  if (!buf) return null;
  const [pw, ph] = pngSize(buf);
  if (pw <= 16 && ph <= 16) return null; // hidden elements come out as blank specks
  const id = `${catId}--${String(v.n).padStart(2, "0")}`;
  await mkdir(path.join(DIR, "figjam", "img"), { recursive: true });
  const rel = path.join("figjam", "img", `${id}.png`);
  await copyFile(path.join(DIR, v.file), path.join(DIR, rel));
  uploads.push({ file: rel, name: `img:${id}`, b64: EMBED ? buf.toString("base64") : null });
  const first = v.firstSeen || {};
  return {
    id,
    nat: [pw, ph],
    title: `#${v.n} · ${where(v)}`,
    code: selector(v.example),
    specs: KEEP_SPECS.has(catId) ? specLines(v.values, specKeys) : [],
    link: link(first.source, first.url || v.urls?.[0], first.page),
    timing: v.frameTiming || null,
  };
}

const TYPE_PROPS = ["font-family", "font-size", "font-weight", "line-height", "letter-spacing", "font-style", "text-transform", "color"];
const FOCUS_SKIP = new Set(["kind", "component"]);
const focusKeys = (v) => Object.keys(v.values).filter((k) => !FOCUS_SKIP.has(k));
const sections = [];
for (const [id, c] of Object.entries(cats)) {
  const sec = { id, title: c.name, desc: describe[id] || {}, groups: [] };
  if (id === "color-style") {
    const clusters = inventory.colorClusters || [];
    const total = clusters.reduce((n, k) => n + k.colors.length, 0);
    sec.stats = `${total} distinct colors across ${inventory.sources.length} sources, clustered by hue`;
    for (const k of clusters)
      sec.groups.push({
        label: `${k.name} (${k.colors.length})`,
        note: k.nearDuplicates.length ? `Near-duplicates: ${k.nearDuplicates.map(([a, b]) => `${a} & ${b}`).join(", ")}` : "",
        swatches: k.colors.map((x) => ({ hex: x.hex, rgba: x.css, uses: x.uses, sources: Object.keys(x.sources) })),
      });
    const top = (bag, n) => Object.entries(bag).sort((a, b) => b[1] - a[1]).slice(0, n);
    sec.groups.push({
      label: "Radii, shadows, and font families by source",
      table: Object.entries(inventory.palette || {}).map(([s, p]) => ({
        source: s,
        lines: [
          `colors: ${Object.keys(p.colors).length}`,
          `radii: ${top(p.radii, 6).map(([r, n]) => `${r} ×${n}`).join(", ") || "none"}`,
          `shadows: ${top(p.shadows, 3).map(([r, n]) => `${r.slice(0, 48)} ×${n}`).join("; ") || "none"}`,
          `font families: ${top(p.fonts, 6).map(([f, n]) => `${f} ×${n}`).join(", ") || "none"}`,
        ],
      })),
    });
    sections.push(sec);
    continue;
  }
  if (id === "states-focus") {
    const instances = focusVariants.reduce((n, v) => n + v.instances, 0);
    const homed = focusVariants.filter(homeOf);
    const homes = [...new Set(homed.map(homeOf))].map((h) => cats[h].name);
    sec.stats = `${focusVariants.length} focus treatments from ${instances} focusable elements${homed.length ? `; ${homed.length} shown with their components (${homes.join(", ")})` : ""}`;
    const ring = [...focusVariants].sort((a, b) => b.instances - a.instances)[0];
    if (ring)
      sec.notes = [`Most common focus treatment: ${specLines(ring.values, focusKeys(ring)).join("; ")}. Seen on ${ring.instances} of ${instances} focusable elements, in ${Object.keys(ring.sources).length} of ${inventory.sources.length} sources.`];
    const rows = [];
    for (const v of focusVariants.filter((f) => !homeOf(f))) { const r = await row(id, v, focusKeys(v)); if (r) rows.push(r); }
    if (rows.length) sec.groups.push({ label: "Not tied to a component", rows });
    sections.push(sec);
    continue;
  }
  const keys = id === "typography" ? TYPE_PROPS : varying(c.variants);
  const extra = id === "motion" ? ["property", "duration", "easing", "delay", "name", "iterations"] : [];
  for (const g of groupBy(id, c.variants)) {
    const rows = [];
    for (const v of g.variants) { const r = await row(id, v, [...new Set([...keys, ...extra])]); if (r) rows.push(r); }
    if (rows.length) sec.groups.push({ label: `${g.label} (${rows.length})`, rows });
  }
  const focus = [];
  for (const v of focusVariants.filter((f) => homeOf(f) === id)) { const r = await row("states-focus", v, focusKeys(v)); if (r) focus.push(r); }
  if (focus.length) sec.groups.push({ label: `Focus states (${focus.length})`, rows: focus });
  const shared = c.variants.filter((v) => Object.keys(v.sources).length > 1).length;
  sec.stats = c.variants.length
    ? `${c.variants.length} distinct variant${c.variants.length === 1 ? "" : "s"} from ${c.instances} instance${c.instances === 1 ? "" : "s"}; ${shared} appear in more than one source${c.truncated ? " (capped; raise maxVariants)" : ""}${c.hidden?.length ? `; ${c.hidden.length} more hidden behind interactions` : ""}`
    : `Nothing captured${c.hidden?.length ? `; ${c.hidden.length} candidates hidden behind interactions` : ""}. Worth a look by hand.`;
  sections.push(sec);
}
// Size each subcategory column to its widest screenshot, then fit every
// screenshot in that column.
for (const sec of sections)
  for (const g of sec.groups) {
    if (!g.rows) continue;
    g.colW = Math.min(COL_MAX, Math.max(COL_MIN, Math.max(...g.rows.map((r) => r.nat[0])) + CARD_PAD * 2));
    const mw = g.colW - CARD_PAD * 2;
    for (const r of g.rows) {
      const [pw, ph] = r.nat; const k = Math.min(1, mw / pw, PREVIEW_MAX_H / ph);
      r.img = [Math.max(8, Math.round(pw * k)), Math.max(8, Math.round(ph * k))];
      delete r.nat;
    }
  }
// A category with nothing in it adds noise to a focused pass; keep empty
// sections only when every category was in scope.
const focused = Object.keys(cats).length < catalog.length;
const shown = sections.filter((s) => !focused || s.groups.length || s.id === "states-focus");
shown.forEach((s, i) => (s.name = `${String(i + 1).padStart(2, "0")} · ${s.title}`));

// ---------- assets used ----------
const assets = inventory.sources.map((s) => {
  const pages = inventory.pages.filter((p) => p.source === s.name);
  return { source: s.name, public: publicUrl[s.name] || "", pages: pages.map((p) => link(s.name, p.url, p.page)) };
});
const anyLocal = assets.some((a) => a.pages.some((p) => p.local));
const sourceNames = inventory.sources.map((s) => s.name).join(", ");

// ---------- the scripts ----------
const PRELUDE = `const h = (r, g, b) => ({ r: r / 255, g: g / 255, b: b / 255 });
const INK = h(0x1e, 0x1e, 0x1e), MUTED = h(0x55, 0x5a, 0x64), LINK = h(0x0b, 0x57, 0xd0), CHIP = h(0xee, 0xee, 0xf2), CODE = h(0x6b, 0x21, 0xa8), WHITE = h(0xff, 0xff, 0xff), LINE = h(0xd8, 0xd8, 0xde);
const W = ${W}, INNER = ${INNER}, CARD_PAD = ${CARD_PAD};
await Promise.all([{ family: 'Inter', style: 'Medium' }, { family: 'Inter', style: 'Bold' }].map((f) => figma.loadFontAsync(f)));
let MONO = null;
for (const f of [{ family: 'Roboto Mono', style: 'Regular' }, { family: 'Source Code Pro', style: 'Regular' }, { family: 'Courier New', style: 'Regular' }]) {
  try { await figma.loadFontAsync(f); MONO = f; break; } catch {}
}
if (!MONO) MONO = { family: 'Inter', style: 'Medium' };
function txt(chars, { size = 18, bold = false, mono = false, color = INK, width = null, url = null } = {}) {
  const t = figma.createText();
  t.fontName = mono ? MONO : { family: 'Inter', style: bold ? 'Bold' : 'Medium' };
  t.characters = chars; t.fontSize = size; t.fills = [{ type: 'SOLID', color: url ? LINK : color }];
  if (mono) t.lineHeight = { value: 150, unit: 'PERCENT' };
  if (url) { t.setRangeHyperlink(0, chars.length, { type: 'URL', value: url }); t.textDecoration = 'UNDERLINE'; }
  if (width) { t.textAutoResize = 'HEIGHT'; t.resize(width, t.height); }
  return t;
}
function stack(dir, gap, { pad = 0, fill = null, radius = 0, wrap = false, width = null, name = null } = {}) {
  const f = figma.createFrame();
  if (name) f.name = name;
  f.layoutMode = dir; f.itemSpacing = gap; f.counterAxisSpacing = gap;
  f.paddingTop = f.paddingBottom = f.paddingLeft = f.paddingRight = pad;
  f.fills = fill ? [{ type: 'SOLID', color: fill }] : []; f.cornerRadius = radius; f.clipsContent = false;
  if (wrap) f.layoutWrap = 'WRAP';
  f.primaryAxisSizingMode = 'AUTO'; f.counterAxisSizingMode = 'AUTO';
  if (width) { if (dir === 'HORIZONTAL') { f.primaryAxisSizingMode = 'FIXED'; } else { f.counterAxisSizingMode = 'FIXED'; } f.resize(width, f.height || 10); }
  return f;
}
function add(parent, child, fixedWidth = false) { parent.appendChild(child); if (fixedWidth) child.layoutSizingHorizontal = 'FIXED'; return child; }
// A card's title links to where the variant was found, quietly: ink-colored,
// no underline, with a small arrow so it still reads as a link.
function title(chars, link, width) {
  if (!link) return txt(chars, { size: 12, width });
  const label = chars + (link.local ? '  (local)' : '') + '  ↗';
  const t = txt(label, { size: 12, width });
  t.setRangeHyperlink(0, label.length, { type: 'URL', value: link.url });
  t.setRangeTextDecoration(0, label.length, 'NONE');
  t.setRangeFills(0, label.length, [{ type: 'SOLID', color: INK }]);
  t.setRangeFills(chars.length, label.length, [{ type: 'SOLID', color: MUTED }]);
  return t;
}
function chip(chars, width) {
  const c = stack('HORIZONTAL', 0, { pad: 8, fill: CHIP, radius: 6 });
  c.paddingLeft = c.paddingRight = 10;
  add(c, txt(chars, { size: 14, mono: true, color: CODE, width: width - 20 }), true);
  return c;
}
function shot(name, w, hgt) {
  const r = figma.createRectangle(); r.resize(w, hgt); r.name = name;
  r.fills = [{ type: 'SOLID', color: WHITE }];
  r.strokes = [{ type: 'SOLID', color: h(0xC4, 0xC4, 0xCC) }]; r.dashPattern = [6, 6];
  return r;
}
async function pages() {
  const main = figma.root.children[0];
  let glance = figma.root.children.find((p) => p.name === 'At a glance');
  if (!glance) { glance = figma.createPage(); glance.name = 'At a glance'; }
  if (main.name !== 'Inventory') main.name = 'Inventory';
  await main.loadAsync(); await glance.loadAsync();
  return { main, glance };
}
// Finds a category's section (or makes it) on a page, and returns its column.
function sectionCol(page, s, intro) {
  let sec = page.findChild((n) => n.type === 'SECTION' && n.name === s.name);
  if (sec) return sec.findChild((n) => n.name === 'col');
  sec = figma.createSection(); sec.name = s.name; page.appendChild(sec);
  sec.fills = [{ type: 'SOLID', color: h(0xF7, 0xF8, 0xFA) }];
  const col = stack('VERTICAL', 32, { name: 'col' }); sec.appendChild(col); col.x = 64; col.y = 64;
  add(col, txt(s.title, { size: 96, bold: true }));
  if (intro) {
    add(col, txt(s.stats, { size: 32, bold: true, width: INNER }), true);
    const d = [s.desc.what && "What's in it: " + s.desc.what, s.desc.variant && 'New variant when: ' + s.desc.variant].filter(Boolean).join('\\n');
    if (d) add(col, txt(d, { size: 24, color: MUTED, width: INNER }), true);
    for (const n of s.notes || []) add(col, chip(n, INNER), true);
  }
  return col;
}
// Finds (or makes) a subcategory's column inside a section's column row.
function subCol(col, g, label) {
  let row = col.findChild((n) => n.name === 'subcols');
  if (!row) { row = add(col, stack('HORIZONTAL', 48, { name: 'subcols' })); row.counterAxisAlignItems = 'MIN'; }
  let c = row.findChild((n) => n.name === 'sub:' + g.label);
  if (!c) {
    c = add(row, stack('VERTICAL', 24, { width: g.colW, name: 'sub:' + g.label }), true);
    add(c, txt(label, { size: 36, bold: true, width: g.colW }), true);
  }
  return c;
}
`;

const BUILD = `
const { main, glance } = await pages();
for (const s of PART) {
  const col = sectionCol(main, s, s.first);
  const gcol = s.groups.some((g) => g.rows) ? sectionCol(glance, s, false) : null;
  for (const g of s.groups) {
    if (!g.rows && !g.cont) add(col, txt(g.label, { size: 44, bold: true }));
    if (g.note) add(col, chip(g.note, INNER), true);
    if (g.swatches || g.table) {
      const grid = add(col, stack('HORIZONTAL', 48, { wrap: true, width: INNER }), true);
      for (const sw of g.swatches || []) {
        const c = add(grid, stack('VERTICAL', 6, { width: 200 }), true);
        const r = figma.createRectangle(); r.resize(200, 120); r.cornerRadius = 8;
        const m = sw.rgba.match(/[\\d.]+/g).map(Number);
        r.fills = [{ type: 'SOLID', color: h(m[0], m[1], m[2]), opacity: m[3] ?? 1 }];
        r.strokes = [{ type: 'SOLID', color: LINE }]; c.appendChild(r);
        add(c, txt(sw.hex, { size: 18, mono: true }));
        add(c, txt(sw.uses + ' uses', { size: 14, color: MUTED }));
        add(c, txt(sw.sources.join(', '), { size: 14, color: MUTED, width: 200 }), true);
      }
      for (const t of g.table || []) {
        const c = add(grid, stack('VERTICAL', 8, { width: 860, pad: 20, fill: WHITE, radius: 12 }), true);
        add(c, txt(t.source, { size: 22, bold: true }));
        for (const l of t.lines) add(c, txt(l, { size: 15, mono: true, width: 820 }), true);
      }
    }
    if (g.rows) {
      // A column per subcategory: each card is the screenshot with its details underneath.
      const sc = subCol(col, g, g.label);
      sc.itemSpacing = 16;
      const iw = g.colW - CARD_PAD * 2;
      for (const r of g.rows) {
        // Small type on purpose: the screenshot leads, the words follow.
        const card = add(sc, stack('VERTICAL', 8, { pad: CARD_PAD, width: g.colW, fill: WHITE, radius: 12 }), true);
        card.paddingBottom = 14;
        card.appendChild(shot('img:' + r.id, r.img[0], r.img[1]));
        add(card, title(r.title, r.link, iw), true);
        if (r.code) add(card, txt(r.code, { size: 11, mono: true, color: CODE, width: iw }), true);
        if (r.specs.length) add(card, txt(r.specs.join('\\n'), { size: 14, mono: true, color: MUTED, width: iw }), true);
        if (r.timing) add(card, txt('Frame timing ' + r.timing, { size: 13, color: MUTED, width: iw }), true);
      }
      // At a glance: the same columns and screenshots, no words beyond the column name.
      const gc = subCol(gcol, g, g.label.replace(/ \\(\\d+\\)$/, ''));
      gc.itemSpacing = 32;
      for (const r of g.rows) gc.appendChild(shot('glance:' + r.id, r.img[0], r.img[1]));
    }
  }
}
return { built: PART.map((s) => s.name) };
`;

const LAYOUT = `
const { main, glance } = await pages();
const GAP = 160;
// Categories stack top to bottom; each one is as wide as its row of subcategory columns.
function arrange(page, top) {
  const secs = page.children.filter((n) => n.type === 'SECTION' && n.name !== 'Start here' && n.findChild((c) => c.name === 'col'))
    .sort((a, b) => a.name.localeCompare(b.name));
  for (const s of secs) {
    const col = s.findChild((c) => c.name === 'col');
    s.resizeWithoutConstraints(Math.max(W, col.width + 128), Math.max(600, col.height + 128));
    s.x = 0; s.y = top; top += s.height + GAP;
  }
  return secs.length;
}
const head = main.findChild((n) => n.name === 'Start here');
const n = arrange(main, head ? head.y + head.height + GAP : 0);
const g = arrange(glance, 0);
const ORDER = ORDER_JSON;
const ids = []; const missing = [];
for (const name of ORDER) { const r = main.findOne((x) => x.type === 'RECTANGLE' && x.name === name); if (r) ids.push(r.id); else missing.push(name); }
return { sections: n, glanceSections: g, frameIds: ids, missing };
`;

const START = `
const { main } = await pages();
await figma.setCurrentPageAsync(main);
const D = DATA_JSON;
const old = main.findChild((n) => n.name === 'Start here'); if (old) old.remove();
const head = figma.createSection(); head.name = 'Start here'; main.appendChild(head); head.x = 0; head.y = 0;
head.fills = [{ type: 'SOLID', color: WHITE }];
const hw = 3 * W;
const hc = stack('VERTICAL', 40, { width: hw - 192 }); head.appendChild(hc); hc.x = 96; hc.y = 96;
add(hc, txt(D.title, { size: 160, bold: true }));
add(hc, txt(D.intro, { size: 40, width: Math.min(4000, hw - 192) }), true);
add(hc, txt('Assets used in this inventory', { size: 64, bold: true }));
add(hc, txt(D.assetsNote, { size: 28, color: MUTED, width: Math.min(4000, hw - 192) }), true);
const cols = add(hc, stack('HORIZONTAL', 64, { wrap: true, width: hw - 192 }), true);
for (const a of D.assets) {
  const col = add(cols, stack('VERTICAL', 10, { width: 720 }), true);
  add(col, txt(a.source, { size: 32, bold: true }));
  if (a.public) add(col, txt(a.public, { size: 18, url: a.public }));
  for (const p of a.pages) add(col, txt(p.label + (p.local ? '  (local)' : ''), { size: 18, mono: true, url: p.url, width: 720 }), true);
}
head.resizeWithoutConstraints(hw, hc.height + 192);
return { start: head.id };
`;

const MIRROR = `
const { main, glance } = await pages();
let copied = 0; const empty = [];
for (const r of glance.findAll((n) => n.type === 'RECTANGLE' && n.name.startsWith('glance:'))) {
  const src = main.findOne((n) => n.type === 'RECTANGLE' && n.name === 'img:' + r.name.slice(7));
  const fill = src && src.fills.find((f) => f.type === 'IMAGE');
  if (!fill) { empty.push(r.name); continue; }
  r.fills = [fill]; r.strokes = []; copied++;
}
// The dashed outline only marks an empty frame; drop it once the image is in.
for (const r of main.findAll((n) => n.type === 'RECTANGLE' && n.name.startsWith('img:'))) {
  if (r.fills.some((f) => f.type === 'IMAGE')) r.strokes = [];
}
return { copied, empty };
`;

const startData = {
  count: shown.length,
  title: TITLE,
  intro: `${inventory.pages.length} pages and stories from ${sourceNames}, captured ${inventory.generated.slice(0, 10)}. One screenshot per distinct variant. Categories stack top to bottom, and each category's subcategories sit side by side as columns. Under every screenshot: where it was found and how often (click the title to open the page it came from) and its class names. The "At a glance" page shows the same screenshots with no words at all, for a gut reaction. Use Keep, Merge, Discuss, and Retire stickies to decide each pattern's fate, and write the names people use for each one next to it.`,
  assetsNote: `Every page and story this inventory looked at.${anyLocal ? " Links marked (local) point at a server on the machine that ran the capture." : ""} Full-resolution screenshots, inventory.json, and the contact sheet live in the capture folder (${path.basename(DIR)}).`,
  assets,
};

// Split sections into parts small enough for one use_figma call each.
const parts = [];
for (const s of shown) {
  const base = { name: s.name, title: s.title, stats: s.stats, desc: s.desc, notes: s.notes };
  let cur = { ...base, first: true, groups: [] };
  const flush = () => { parts.push(cur); cur = { ...base, first: false, groups: [] }; };
  if (!s.groups.length) { flush(); continue; }
  for (const g of s.groups) {
    const items = g.rows || [null];
    for (let i = 0; i < items.length; ) {
      const start = i;
      const take = [];
      while (i < items.length) {
        const trial = g.rows ? { ...g, rows: [...take, items[i]] } : g;
        if (take.length && Buffer.byteLength(JSON.stringify({ ...cur, groups: [...cur.groups, trial] })) > CHUNK_BYTES) break;
        take.push(items[i++]);
        if (!g.rows) break;
      }
      const piece = g.rows ? { ...g, rows: take, cont: start > 0 } : g;
      if (cur.groups.length && Buffer.byteLength(JSON.stringify({ ...cur, groups: [...cur.groups, piece] })) > CHUNK_BYTES) flush();
      cur.groups.push(piece);
      if (Buffer.byteLength(JSON.stringify(cur)) > CHUNK_BYTES) flush();
    }
  }
  if (cur.groups.length || cur.first) flush();
}
// A table split across scripts would repeat its header; merge-friendly labels.
const outDir = path.join(DIR, "figjam");
await mkdir(outDir, { recursive: true });
const { readdir, unlink } = await import("node:fs/promises");
for (const f of await readdir(outDir)) if (f.endsWith(".js")) await unlink(path.join(outDir, f));
const files = [];
const write = async (name, body) => { await writeFile(path.join(outDir, name), PRELUDE + body); files.push([name, Buffer.byteLength(PRELUDE + body)]); };
await write("00-start.js", START.replace("DATA_JSON", JSON.stringify(startData)));
let n = 1;
for (const p of parts) await write(`${String(n++).padStart(2, "0")}-${p.name.replace(/^\d+ · /, "").toLowerCase().replace(/[^a-z0-9]+/g, "-")}.js`, `const PART = ${JSON.stringify([p])};\n${BUILD}`);
await write(`${String(n).padStart(2, "0")}-layout.js`, LAYOUT.replace("ORDER_JSON", JSON.stringify(uploads.map((u) => u.name))));
await write("zz-mirror.js", MIRROR);
await writeFile(path.join(outDir, "uploads.json"), JSON.stringify(uploads.map((u) => u.file), null, 1));
const big = files.filter(([, len]) => len > 45000);
console.log(`FigJam plan: ${shown.length} sections, ${uploads.length} screenshots, ${files.length} scripts in ${outDir}`);
console.log(`Run in order: ${files.map(([f]) => f).join(", ")} (zz-mirror.js after the upload)`);
if (big.length) console.warn(`WARNING: over 49 KB: ${big.map(([f, l]) => `${f} (${Math.round(l / 1024)} KB)`).join(", ")}`);

if (EMBED) {
  const batches = [[]];
  let size = 0;
  for (const u of uploads) {
    const cost = u.b64.length + 200;
    if (size + cost > BATCH_BYTES && batches.at(-1).length) { batches.push([]); size = 0; }
    batches.at(-1).push(u);
    size += cost;
  }
  for (const [i, batch] of batches.entries()) {
    const js = `const ITEMS = ${JSON.stringify(batch.map((u) => ({ name: u.name, b64: u.b64 })))};
const main = figma.root.children[0]; await main.loadAsync();
const missing = [];
for (const it of ITEMS) {
  const r = main.findOne((n) => n.type === 'RECTANGLE' && n.name === it.name);
  if (!r) { missing.push(it.name); continue; }
  r.fills = [{ type: 'IMAGE', imageHash: figma.createImage(figma.base64Decode(it.b64)).hash, scaleMode: 'FIT' }];
}
return { placed: ITEMS.length - missing.length, missing };
`;
    await writeFile(path.join(outDir, `images-${String(i + 1).padStart(2, "0")}.js`), js);
  }
  console.log(`--embed: ${batches.length} image batch script(s); run them before zz-mirror.js`);
}
