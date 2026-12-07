#!/usr/bin/env node
// Turns a capture folder into ready-to-run FigJam scripts for a Figma MCP's
// `use_figma` tool (Figma Plugin API code).
//
//   node figjam-plan.mjs --inventory interface-inventory/2026-12-07
//
// Writes <inventory>/figjam/00-board.js: the sections, each category's
// description and counts, and an empty, captioned image frame for every
// screenshot. Run it against a NEW FigJam file; it returns the frame ids in
// the same order as figjam/uploads.json. Then fill the frames with the Figma
// MCP's upload_assets tool (pass the ids as nodeIds) and POST each file in
// uploads.json to its upload URL.
//
// If the machine running the agent can't reach Figma's upload URLs, add
// --embed: the screenshots then ride along inside 01-images.js,
// 02-images.js... (batches small enough for one tool call each). That works
// anywhere, but it pushes every image through the agent's context, so use it
// for small inventories only.
//
// Images are resized to their display size first, which needs Playwright
// (same as capture.mjs).
// See ../reference/BOARD.md.

import { readFile, writeFile, mkdir } from "node:fs/promises";
import { execSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const arg = (k, d) => (argv.includes(`--${k}`) ? argv[argv.indexOf(`--${k}`) + 1] : d);
const DIR = path.resolve(arg("inventory", "."));
const TITLE = arg("title", "Interface Inventory");
const BATCH_BYTES = Number(arg("batch-bytes", 80000));
const EMBED = argv.includes("--embed");

const inventory = JSON.parse(await readFile(path.join(DIR, "inventory.json"), "utf8"));

// Category descriptions come from the same reference the skill uses.
const md = await readFile(path.join(HERE, "..", "reference", "CATEGORIES.md"), "utf8");
const describe = {};
for (const block of md.split("\n### ").slice(1)) {
  const id = block.match(/\(`([a-z-]+)`\)/)?.[1];
  const grab = (label) =>
    (block.match(new RegExp(`\\*\\*${label}:\\*\\* ([\\s\\S]+?)(?=\\n\\n|$)`))?.[1] || "").replace(/\s*\n\s*/g, " ").replace(/`/g, "").trim();
  const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);
  if (id) describe[id] = { what: cap(grab("What's in it")), variant: cap(grab("What makes it a new variant")), hides: cap(grab("Where it hides")) };
}

async function loadPlaywright() {
  try {
    return await import("playwright");
  } catch {}
  const root = execSync("npm root -g", { encoding: "utf8" }).trim();
  return import(pathToFileURL(path.join(root, "playwright", "index.mjs")).href);
}

// ---------- layout ----------
const W = 1920, PAD = 64, GAP = 48, COLS = 6, SECTION_GAP = 160, MAX_W = 860, MAX_H = 480, CAPTION_H = 64;
const cats = Object.entries(inventory.categories);
const pw = await loadPlaywright();
let browser;
try { browser = await pw.chromium.launch(); } catch { browser = await pw.chromium.launch({ channel: "chrome" }); }
const page = await browser.newPage();

const placements = []; // {section, x, y, w, h, b64, caption}
const sections = [];
for (const [id, c] of cats) {
  let x = PAD, y = 520, rowH = 0;
  for (const v of c.variants) {
    if (!v.file) continue;
    const file = path.join(DIR, v.file);
    const buf = await readFile(file).catch(() => null);
    if (!buf) continue;
    const dims = await page.evaluate(async (src) => {
      const img = new Image();
      img.src = src;
      await img.decode();
      return [img.naturalWidth, img.naturalHeight];
    }, `data:image/png;base64,${buf.toString("base64")}`);
    const scale = Math.min(1, MAX_W / dims[0], MAX_H / dims[1]);
    const w = Math.max(8, Math.round(dims[0] * scale)), h = Math.max(8, Math.round(dims[1] * scale));
    await page.setViewportSize({ width: w, height: h });
    await page.setContent(`<style>body{margin:0}img{width:${w}px;height:${h}px;display:block}</style><img src="data:image/png;base64,${buf.toString("base64")}">`);
    const small = await page.screenshot({ type: "png", clip: { x: 0, y: 0, width: w, height: h } });
    await mkdir(path.join(DIR, "figjam", "img"), { recursive: true });
    const smallFile = path.join("figjam", "img", `${id}--${String(v.n).padStart(2, "0")}.png`);
    await writeFile(path.join(DIR, smallFile), small);
    if (x + w > W - PAD && x > PAD) { x = PAD; y += rowH + CAPTION_H + GAP; rowH = 0; }
    const where = Object.entries(v.sources).map(([s, n]) => `${s} ×${n}`).join(", ");
    const name = (v.names?.[0] || "").trim();
    placements.push({ section: id, x, y, w, h, file: smallFile, b64: small.toString("base64"), caption: `#${v.n} · ${where}${name ? `\n${name}` : ""}` });
    x += Math.max(w, 220) + GAP;
    rowH = Math.max(rowH, h);
  }
  sections.push({ id, name: c.name, variants: c.variants.length, instances: c.instances, hidden: c.hidden?.length || 0, truncated: c.truncated, height: Math.max(1200, y + rowH + CAPTION_H + PAD * 2), desc: describe[id] || {} });
}
await browser.close();

// Section rows: uniform height per row so the grid stays rectangular.
const rows = [];
sections.forEach((s, i) => (rows[Math.floor(i / COLS)] ||= []).push(s));
let top = 1100;
for (const row of rows) {
  const h = Math.max(...row.map((s) => s.height));
  row.forEach((s, i) => Object.assign(s, { x: i * (W + SECTION_GAP), y: top, height: h }));
  top += h + SECTION_GAP;
}
const sectionName = (s) => `${String(sections.indexOf(s) + 1).padStart(2, "0")} — ${s.name}`;

const PRELUDE = `const h = (r, g, b) => ({ r: r / 255, g: g / 255, b: b / 255 });
const CHAR = h(0x1e, 0x1e, 0x1e);
await Promise.all([{ family: 'Inter', style: 'Medium' }, { family: 'Inter', style: 'Bold' }].map((f) => figma.loadFontAsync(f)));
const created = [];
function txt(parent, chars, { size = 24, bold = false, width = null, x = 0, y = 0 } = {}) {
  const t = figma.createText();
  t.fontName = { family: 'Inter', style: bold ? 'Bold' : 'Medium' };
  t.characters = chars; t.fontSize = size; t.fills = [{ type: 'SOLID', color: CHAR }];
  parent.appendChild(t);
  if (width) { t.textAutoResize = 'HEIGHT'; t.resize(width, t.height); }
  t.x = x; t.y = y; created.push(t.id); return t;
}
`;

const totalW = Math.min(sections.length, COLS) * (W + SECTION_GAP) - SECTION_GAP;
const sources = inventory.sources.map((s) => s.name).join(", ");
const board = `${PRELUDE}
const COLORS = [h(0xF5,0xFB,0xFF),h(0xEB,0xFF,0xEE),h(0xF8,0xF5,0xFF),h(0xFF,0xF7,0xF0),h(0xF1,0xFE,0xFD),h(0xFF,0xF0,0xFA),h(0xFF,0xFB,0xF0),h(0xFF,0xF5,0xF5),h(0xF9,0xF9,0xF9)];
const SECTIONS = ${JSON.stringify(sections.map((s) => ({ id: s.id, name: sectionName(s), title: s.name, x: s.x, y: s.y, height: s.height, desc: s.desc, stats: s.id === "color-style" ? `One swatch sheet per source (${s.variants})` : `${s.variants} distinct variant${s.variants === 1 ? "" : "s"} from ${s.instances} instance${s.instances === 1 ? "" : "s"}${s.truncated ? " (capped)" : ""}${s.hidden ? `; ${s.hidden} more found hidden behind interactions` : ""}` })))};
const head = figma.createSection(); head.name = 'Start here'; head.resize(${totalW}, 900); head.x = 0; head.y = 0;
head.fills = [{ type: 'SOLID', color: h(0xFF, 0xFF, 0xFF) }]; created.push(head.id);
const t1 = txt(head, ${JSON.stringify(TITLE)}, { size: 160, bold: true, x: 96, y: 96 });
txt(head, ${JSON.stringify(`${inventory.pages.length} pages and stories from ${sources}, captured ${inventory.generated.slice(0, 10)}. One screenshot per distinct variant; captions say where each one was found and how many times. Use Keep, Merge, Discuss, and Retire stickies to decide each pattern's fate, and write the names people use for each one next to it.`)}, { size: 40, width: 4000, x: 96, y: t1.y + t1.height + 48 });
for (const s of SECTIONS) {
  const sec = figma.createSection(); sec.name = s.name; sec.resize(${W}, s.height); sec.x = s.x; sec.y = s.y;
  sec.fills = [{ type: 'SOLID', color: COLORS[SECTIONS.indexOf(s) % COLORS.length] }]; created.push(sec.id);
  const t = txt(sec, s.title, { size: 96, bold: true, x: 64, y: 64 });
  const st = txt(sec, s.stats, { size: 32, bold: true, x: 64, y: t.y + t.height + 16 });
  txt(sec, [s.desc.what && "What's in it: " + s.desc.what, s.desc.variant && 'New variant when: ' + s.desc.variant].filter(Boolean).join('\\n'), { size: 24, width: ${W - 128}, x: 64, y: st.y + st.height + 24 });
}
${EMBED ? "" : `const FRAMES = ${JSON.stringify(placements.map((p) => ({ section: sectionName(sections.find((s) => s.id === p.section)), x: p.x, y: p.y, w: p.w, h: p.h, caption: p.caption })))};
const frameIds = [];
for (const f of FRAMES) {
  const sec = figma.currentPage.findChild((n) => n.type === 'SECTION' && n.name === f.section);
  if (!sec) throw new Error('Missing section ' + f.section);
  const r = figma.createRectangle(); sec.appendChild(r);
  r.resize(f.w, f.h); r.x = f.x; r.y = f.y; r.name = f.caption.split('\\n')[0];
  r.fills = [{ type: 'SOLID', color: h(0xF9, 0xF9, 0xF9) }];
  r.strokes = [{ type: 'SOLID', color: h(0xB3, 0xB3, 0xB3) }]; r.dashPattern = [8, 8];
  frameIds.push(r.id);
  txt(sec, f.caption, { size: 16, width: Math.max(f.w, 220), x: f.x, y: f.y + f.h + 8 });
}`}
return { createdCount: created.length, sections: SECTIONS.length${EMBED ? "" : ", frameIds"} };
`;

await mkdir(path.join(DIR, "figjam"), { recursive: true });
await writeFile(path.join(DIR, "figjam", "00-board.js"), board);

await writeFile(path.join(DIR, "figjam", "uploads.json"), JSON.stringify(placements.map((p) => p.file), null, 1));
if (!EMBED) {
  console.log(`FigJam plan: ${sections.length} sections and ${placements.length} image frames → ${path.join(DIR, "figjam", "00-board.js")}; upload order in uploads.json`);
  process.exit(0);
}
// Image batches (--embed)
const batches = [[]];
let size = 0;
for (const p of placements) {
  const cost = p.b64.length + p.caption.length + 300;
  if (size + cost > BATCH_BYTES && batches.at(-1).length) { batches.push([]); size = 0; }
  batches.at(-1).push(p);
  size += cost;
}
for (const [i, batch] of batches.entries()) {
  const js = `${PRELUDE}
const ITEMS = ${JSON.stringify(batch.map((p) => ({ section: sectionName(sections.find((s) => s.id === p.section)), x: p.x, y: p.y, w: p.w, h: p.h, caption: p.caption, b64: p.b64 })))};
const missing = [];
for (const it of ITEMS) {
  const sec = figma.currentPage.findChild((n) => n.type === 'SECTION' && n.name === it.section);
  if (!sec) { missing.push(it.section); continue; }
  const img = figma.createImage(figma.base64Decode(it.b64));
  const r = figma.createRectangle(); sec.appendChild(r);
  r.resize(it.w, it.h); r.x = it.x; r.y = it.y; r.name = it.caption.split('\\n')[0];
  r.fills = [{ type: 'IMAGE', imageHash: img.hash, scaleMode: 'FIT' }];
  r.strokes = [{ type: 'SOLID', color: h(0xB3, 0xB3, 0xB3) }]; r.dashPattern = [8, 8];
  created.push(r.id);
  txt(sec, it.caption, { size: 16, width: Math.max(it.w, 220), x: it.x, y: it.y + it.h + 8 });
}
return { createdCount: created.length, placed: ITEMS.length - missing.length, missing };
`;
  await writeFile(path.join(DIR, "figjam", `${String(i + 1).padStart(2, "0")}-images.js`), js);
}
console.log(`FigJam plan: ${sections.length} sections, ${placements.length} screenshots in ${batches.length} image batch(es) → ${path.join(DIR, "figjam")}`);
