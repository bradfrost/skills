#!/usr/bin/env node
// Turns a capture folder into ready-to-run FigJam scripts for a Figma MCP's
// `use_figma` tool (Figma Plugin API code).
//
//   node figjam-plan.mjs --inventory interface-inventory/2026-12-07 \
//     [--title "Interface Inventory: Acme"] \
//     [--public-url "Marketing site=https://www.example.com"] [--embed]
//
// Writes <inventory>/figjam/00-board.js. Run it against a NEW FigJam file.
// It builds:
//   - a "Start here" header that links every page and story the inventory
//     looked at (the assets behind the evaluation),
//   - one section per category with its description and counts,
//   - Color & Style as native swatches, clustered by hue across every source,
//   - every other variant as a captioned card: where it was found, its class
//     names as code, the properties that make it distinct (all of them, for
//     typography), and a link to the page it came from,
//   - focus states next to the component they belong to, with only the
//     global focus ring and unclaimed focus states left in States & Focus.
// It returns `frameIds`, one per screenshot, in the same order as
// figjam/uploads.json. Fill them with the Figma MCP's upload_assets tool
// (nodeIds = frameIds, scaleMode FIT) and POST each file to its URL.
//
// Pages captured on localhost can't be opened by anyone else. Pass
// --public-url "<source name>=<origin>" (or `publicUrl` on the source in the
// capture config) to point a source's links at its public address.
//
// --embed also writes 01-images.js, 02-images.js... that carry the images
// inside the scripts, for machines that can't reach Figma's upload URLs.
// Every image travels through the agent's context that way, so keep it for
// small inventories. See ../reference/BOARD.md.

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
const MAX_W = 1792, MAX_H = 1100, MIN_CARD = 360;

// ---------- build the plan ----------
const cats = inventory.categories;
const inScope = new Set(Object.keys(cats));
const focusVariants = cats["states-focus"]?.variants || [];
const homeOf = (v) => (v.values?.component && inScope.has(v.values.component) && v.values.component !== "states-focus" ? v.values.component : "");

const uploads = []; // {file, name}
async function card(catId, v, specKeys) {
  if (!v.file) return null;
  const buf = await readFile(path.join(DIR, v.file)).catch(() => null);
  if (!buf) return null;
  const [pw, ph] = pngSize(buf);
  // One board unit per captured pixel: 2x captures show at twice their CSS size,
  // which keeps small things legible and everything crisp.
  const s = Math.min(1, MAX_W / pw, MAX_H / ph);
  const w = Math.max(8, Math.round(pw * s)), h = Math.max(8, Math.round(ph * s));
  const name = `img:${catId}--${String(v.n).padStart(2, "0")}`;
  await mkdir(path.join(DIR, "figjam", "img"), { recursive: true });
  const rel = path.join("figjam", "img", `${catId}--${String(v.n).padStart(2, "0")}.png`);
  await copyFile(path.join(DIR, v.file), path.join(DIR, rel));
  uploads.push({ file: rel, name, b64: EMBED ? buf.toString("base64") : null });
  const specs = specKeys
    .filter((k) => v.values?.[k] !== undefined && v.values[k] !== "")
    .map((k) => `${friendly(k)}: ${String(v.values[k]).replace(/\s+/g, " ")}`);
  const first = v.firstSeen || {};
  return {
    img: { w, h, name },
    title: `#${v.n} · ${where(v)}`,
    code: selector(v.example),
    specs,
    link: link(first.source, first.url || v.urls?.[0], first.page),
    timing: v.frameTiming || null,
  };
}

const TYPE_PROPS = ["font-family", "font-size", "font-weight", "line-height", "letter-spacing", "font-style", "text-transform", "color"];
const FOCUS_SKIP = new Set(["kind", "component"]);
const sections = [];
for (const [id, c] of Object.entries(cats)) {
  const sec = { id, title: c.name, desc: describe[id] || {}, groups: [] };
  if (id === "color-style") {
    const clusters = inventory.colorClusters || [];
    const total = clusters.reduce((n, k) => n + k.colors.length, 0);
    sec.stats = `${total} distinct colors across ${inventory.sources.length} sources, clustered by hue`;
    const abbrev = Object.fromEntries(inventory.sources.map((s) => [s.name, s.name]));
    for (const k of clusters)
      sec.groups.push({
        label: `${k.name} (${k.colors.length})`,
        note: k.nearDuplicates.length ? `Near-duplicates: ${k.nearDuplicates.map(([a, b]) => `${a} & ${b}`).join(", ")}` : "",
        swatches: k.colors.map((x) => ({ hex: x.hex, rgba: x.css, uses: x.uses, sources: Object.keys(x.sources).map((s) => abbrev[s]) })),
      });
    const top = (bag, n) => Object.entries(bag).sort((a, b) => b[1] - a[1]).slice(0, n);
    sec.groups.push({
      label: "Radii, shadows, and font families by source",
      table: Object.entries(inventory.palette).map(([s, p]) => ({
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
    const all = focusVariants;
    const instances = all.reduce((n, v) => n + v.instances, 0);
    const homed = all.filter(homeOf);
    const homes = [...new Set(homed.map(homeOf))].map((h) => cats[h].name);
    sec.stats = `${all.length} focus treatments from ${instances} focusable elements${homed.length ? `; ${homed.length} shown with their components (${homes.join(", ")})` : ""}`;
    const ring = [...all].sort((a, b) => b.instances - a.instances)[0];
    if (ring) {
      const vals = Object.entries(ring.values).filter(([k]) => !FOCUS_SKIP.has(k)).map(([k, v]) => `${k}: ${v}`).join("; ");
      sec.notes = [`Most common focus treatment: ${vals}. Seen on ${ring.instances} of ${instances} focusable elements, in ${Object.keys(ring.sources).length} of ${inventory.sources.length} sources.`];
    }
    const rest = all.filter((v) => !homeOf(v));
    const items = [];
    for (const v of rest) {
      const it = await card(id, v, Object.keys(v.values).filter((k) => !FOCUS_SKIP.has(k)));
      if (it) items.push(it);
    }
    if (items.length) sec.groups.push({ label: "Not tied to a component", items });
    sections.push(sec);
    continue;
  }
  const keys = id === "typography" ? TYPE_PROPS : varying(c.variants);
  const extra = id === "motion" ? ["property", "duration", "easing", "delay", "name", "iterations"] : [];
  const items = [];
  for (const v of c.variants) {
    const it = await card(id, v, [...new Set([...keys, ...extra])]);
    if (it) items.push(it);
  }
  const shared = c.variants.filter((v) => Object.keys(v.sources).length > 1).length;
  sec.stats = c.variants.length
    ? `${c.variants.length} distinct variant${c.variants.length === 1 ? "" : "s"} from ${c.instances} instance${c.instances === 1 ? "" : "s"}; ${shared} appear in more than one source${c.truncated ? " (capped)" : ""}${c.hidden?.length ? `; ${c.hidden.length} more hidden behind interactions` : ""}`
    : `Nothing captured${c.hidden?.length ? `; ${c.hidden.length} candidates hidden behind interactions` : ""}. Worth a look by hand.`;
  if (items.length) sec.groups.push({ label: id === "motion" ? "Frame strips (slowed down to capture)" : "Variants", items });
  const focus = [];
  for (const v of focusVariants.filter((f) => homeOf(f) === id)) {
    const it = await card("states-focus", v, Object.keys(v.values).filter((k) => !FOCUS_SKIP.has(k)));
    if (it) focus.push(it);
  }
  if (focus.length) sec.groups.push({ label: "Focus states", items: focus });
  sections.push(sec);
}

// ---------- assets used ----------
const assets = inventory.sources.map((s) => {
  const pages = inventory.pages.filter((p) => p.source === s.name);
  return { source: s.name, public: publicUrl[s.name] || "", pages: pages.map((p) => link(s.name, p.url, p.page)) };
});
const anyLocal = assets.some((a) => a.pages.some((p) => p.local));

// ---------- the board script ----------
const W = 1920;
const sources = inventory.sources.map((s) => s.name).join(", ");
const DATA = {
  W, COLS: 6, GAP: 160,
  title: TITLE,
  intro: `${inventory.pages.length} pages and stories from ${sources}, captured ${inventory.generated.slice(0, 10)}. One screenshot per distinct variant. Each card says where it was found and how often, shows its class names, lists the properties that make it distinct, and links the page it came from. Use Keep, Merge, Discuss, and Retire stickies to decide each pattern's fate, and write the names people use for each one next to it.`,
  assetsNote: `Every page and story this inventory looked at.${anyLocal ? " Links marked (local) point at a server on the machine that ran the capture." : ""} Full-resolution screenshots, inventory.json, and the contact sheet live in the capture folder (${path.basename(DIR)}).`,
  assets,
  sections: sections.map((s, i) => ({ ...s, name: `${String(i + 1).padStart(2, "0")} · ${s.title}` })),
};

const PRELUDE = `const h = (r, g, b) => ({ r: r / 255, g: g / 255, b: b / 255 });
const INK = h(0x1e, 0x1e, 0x1e), MUTED = h(0x55, 0x5a, 0x64), LINK = h(0x0b, 0x57, 0xd0), CHIP = h(0xee, 0xee, 0xf2), CODE = h(0x6b, 0x21, 0xa8);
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
function stack(dir, gap, { pad = 0, fill = null, radius = 0, wrap = false, width = null } = {}) {
  const f = figma.createFrame();
  f.layoutMode = dir; f.itemSpacing = gap; f.counterAxisSpacing = gap;
  f.paddingTop = f.paddingBottom = f.paddingLeft = f.paddingRight = pad;
  f.fills = fill ? [{ type: 'SOLID', color: fill }] : []; f.cornerRadius = radius; f.clipsContent = false;
  if (wrap) f.layoutWrap = 'WRAP';
  f.primaryAxisSizingMode = 'AUTO'; f.counterAxisSizingMode = 'AUTO';
  if (width) { if (dir === 'HORIZONTAL') { f.primaryAxisSizingMode = 'FIXED'; } else { f.counterAxisSizingMode = 'FIXED'; } f.resize(width, f.height || 10); }
  return f;
}
function add(parent, child, fixedWidth = false) { parent.appendChild(child); if (fixedWidth) child.layoutSizingHorizontal = 'FIXED'; return child; }
function chip(chars, width) {
  const c = stack('HORIZONTAL', 0, { pad: 8, fill: CHIP, radius: 6 });
  c.paddingLeft = c.paddingRight = 10;
  add(c, txt(chars, { size: 14, mono: true, color: CODE, width: width - 20 }), true);
  return c;
}
`;

const BOARD = `${PRELUDE}
const D = ${JSON.stringify(DATA)};
const frameIds = {};
const head = figma.createSection(); head.name = 'Start here'; head.x = 0; head.y = 0;
head.fills = [{ type: 'SOLID', color: h(0xFF, 0xFF, 0xFF) }];
const hw = Math.min(D.sections.length, D.COLS) * (D.W + D.GAP) - D.GAP;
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

const built = [];
for (const s of D.sections) {
  const sec = figma.createSection(); sec.name = s.name;
  sec.fills = [{ type: 'SOLID', color: h(0xF7, 0xF8, 0xFA) }];
  const col = stack('VERTICAL', 32, { width: D.W - 128 }); sec.appendChild(col); col.x = 64; col.y = 64;
  add(col, txt(s.title, { size: 96, bold: true }));
  add(col, txt(s.stats, { size: 32, bold: true, width: D.W - 128 }), true);
  const d = [s.desc.what && "What's in it: " + s.desc.what, s.desc.variant && 'New variant when: ' + s.desc.variant].filter(Boolean).join('\\n');
  if (d) add(col, txt(d, { size: 24, color: MUTED, width: D.W - 128 }), true);
  for (const n of s.notes || []) add(col, chip(n, D.W - 128), true);
  for (const g of s.groups) {
    add(col, txt(g.label, { size: 40, bold: true }));
    if (g.note) add(col, chip(g.note, D.W - 128), true);
    const grid = add(col, stack('HORIZONTAL', 48, { wrap: true, width: D.W - 128 }), true);
    for (const sw of g.swatches || []) {
      const c = add(grid, stack('VERTICAL', 6, { width: 200 }), true);
      const r = figma.createRectangle(); r.resize(200, 120); r.cornerRadius = 8;
      const m = sw.rgba.match(/[\\d.]+/g).map(Number);
      r.fills = [{ type: 'SOLID', color: h(m[0], m[1], m[2]), opacity: m[3] ?? 1 }];
      r.strokes = [{ type: 'SOLID', color: h(0xD0, 0xD0, 0xD6) }]; c.appendChild(r);
      add(c, txt(sw.hex, { size: 18, mono: true, color: INK }));
      add(c, txt(sw.uses + ' uses', { size: 14, color: MUTED }));
      add(c, txt(sw.sources.join(', '), { size: 14, color: MUTED, width: 200 }), true);
    }
    for (const t of g.table || []) {
      const c = add(grid, stack('VERTICAL', 8, { width: 860, pad: 20, fill: h(0xFF, 0xFF, 0xFF), radius: 12 }), true);
      add(c, txt(t.source, { size: 22, bold: true }));
      for (const l of t.lines) add(c, txt(l, { size: 15, mono: true, color: INK, width: 820 }), true);
    }
    for (const it of g.items || []) {
      const cw = Math.max(it.img.w, ${MIN_CARD});
      const c = add(grid, stack('VERTICAL', 10, { width: cw }), true);
      const r = figma.createRectangle(); r.resize(it.img.w, it.img.h); r.name = it.img.name;
      r.fills = [{ type: 'SOLID', color: h(0xFF, 0xFF, 0xFF) }];
      r.strokes = [{ type: 'SOLID', color: h(0xC4, 0xC4, 0xCC) }]; r.dashPattern = [6, 6];
      c.appendChild(r); frameIds[it.img.name] = r.id;
      add(c, txt(it.title, { size: 18, bold: true, width: cw }), true);
      if (it.code) add(c, chip(it.code, cw), true);
      if (it.specs.length) add(c, txt(it.specs.join('\\n'), { size: 14, mono: true, color: MUTED, width: cw }), true);
      if (it.timing) add(c, txt('Frame timing ' + it.timing, { size: 13, color: MUTED, width: cw }), true);
      if (it.link) add(c, txt('Found on ' + it.link.label + (it.link.local ? '  (local)' : ''), { size: 14, mono: true, url: it.link.url, width: cw }), true);
    }
  }
  sec.resizeWithoutConstraints(D.W, Math.max(900, col.height + 128));
  built.push(sec);
}
// Lay the sections out in rows of equal height.
let top = head.height + D.GAP;
for (let i = 0; i < built.length; i += D.COLS) {
  const row = built.slice(i, i + D.COLS);
  const rh = Math.max(...row.map((s) => s.height));
  row.forEach((s, j) => { s.x = j * (D.W + D.GAP); s.y = top; s.resizeWithoutConstraints(D.W, rh); });
  top += rh + D.GAP;
}
const ORDER = ${JSON.stringify(uploads.map((u) => u.name))};
return { sections: built.length, frameIds: ORDER.map((n) => frameIds[n]), missing: ORDER.filter((n) => !frameIds[n]) };
`;

await mkdir(path.join(DIR, "figjam"), { recursive: true });
await writeFile(path.join(DIR, "figjam", "00-board.js"), BOARD);
await writeFile(path.join(DIR, "figjam", "uploads.json"), JSON.stringify(uploads.map((u) => u.file), null, 1));
console.log(`FigJam plan: ${sections.length} sections, ${uploads.length} screenshots → ${path.join(DIR, "figjam", "00-board.js")} (${Math.round(BOARD.length / 1024)} KB); upload order in uploads.json`);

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
const missing = [];
for (const it of ITEMS) {
  const r = figma.currentPage.findOne((n) => n.type === 'RECTANGLE' && n.name === it.name);
  if (!r) { missing.push(it.name); continue; }
  r.fills = [{ type: 'IMAGE', imageHash: figma.createImage(figma.base64Decode(it.b64)).hash, scaleMode: 'FIT' }];
}
return { placed: ITEMS.length - missing.length, missing };
`;
    await writeFile(path.join(DIR, "figjam", `${String(i + 1).padStart(2, "0")}-images.js`), js);
  }
  console.log(`--embed: ${batches.length} image batch script(s) written`);
}
