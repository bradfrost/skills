#!/usr/bin/env node
// Interface inventory capture: rips through live pages (and Storybooks),
// keeps one screenshot per DISTINCT variant in each category, and writes a
// folder of screenshots, inventory.json, summary-data.md, and index.html.
//
//   node capture.mjs --config inventory.config.json
//
// Needs Playwright (`npm i -D playwright` or a global install) and a
// Chromium-family browser (`npx playwright install chromium`, or an installed
// Chrome). See ../reference/CAPTURE.md for the config format and what this
// script can and can't see.

import { readFile, writeFile, mkdir } from "node:fs/promises";
import { execSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));

async function loadPlaywright() {
  try {
    return await import("playwright");
  } catch {}
  try {
    const root = execSync("npm root -g", { encoding: "utf8" }).trim();
    return await import(pathToFileURL(path.join(root, "playwright", "index.mjs")).href);
  } catch {}
  console.error(
    "Playwright isn't installed. Run `npm i -D playwright && npx playwright install chromium`, " +
      "or capture by hand with your agent's browser tools (see reference/CAPTURE.md)."
  );
  process.exit(2);
}

async function launch(chromium) {
  try {
    return await chromium.launch();
  } catch (first) {
    try {
      return await chromium.launch({ channel: "chrome" });
    } catch {
      throw first;
    }
  }
}

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => {
    if (a.startsWith("--")) acc.push([a.slice(2), all[i + 1]?.startsWith("--") ? true : all[i + 1] ?? true]);
    return acc;
  }, [])
);
if (!args.config) {
  console.error("Usage: node capture.mjs --config inventory.config.json");
  process.exit(1);
}

const config = JSON.parse(await readFile(args.config, "utf8"));
const catalog = JSON.parse(await readFile(path.join(HERE, "categories.json"), "utf8")).categories;
const wanted = !config.categories || config.categories.includes("all") ? catalog.map((c) => c.id) : config.categories;
const categories = catalog.filter((c) => wanted.includes(c.id));
const unknown = wanted.filter((id) => !catalog.some((c) => c.id === id));
if (unknown.length) console.warn(`Unknown categories skipped: ${unknown.join(", ")}`);

const OUT = path.resolve(config.out || `interface-inventory/${new Date().toISOString().slice(0, 10)}`);
// Caps are per category. The per-source cap keeps one big source from
// using up a category before later sources (often the design system itself)
// get a turn; the overall cap is a safety net. Hitting either is reported
// loudly at the end, never silently.
const MAX_VARIANTS = config.maxVariants ?? 400;
const MAX_PER_SOURCE = config.maxVariantsPerSource ?? 60;
const perSource = new Map();
const MAX_PAGES = config.maxPagesPerSource ?? 15;
const MAX_TABS = config.maxTabsPerPage ?? 40;
const MAX_MOTION_STRIPS = config.maxMotionStrips ?? 16;
const VIEWPORTS = config.viewports ?? [{ name: "desktop", width: 1280, height: 800 }];
// Screenshots are taken at 2x by default so they stay crisp on a board.
const SCALE = config.scale ?? 2;
// Focus states get filed under the component they belong to (a button's
// focus ring sits with the buttons); anything else stays in States & Focus.
const FOCUS_HOMES = ["buttons", "forms", "navigation", "interactive", "overlays", "lists", "data-display", "media", "blocks", "messaging"];

const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "x";
const pad = (n) => String(n).padStart(2, "0");

// ---------- in-page helpers (serialized into the page) ----------

const PAGE_HELPERS = `
window.__ii = (() => {
  const roots = () => {
    const out = [document];
    const walk = (r) => r.querySelectorAll('*').forEach((e) => { if (e.shadowRoot) { out.push(e.shadowRoot); walk(e.shadowRoot); } });
    walk(document);
    return out;
  };
  const deepAll = (sel, rs) => {
    const seen = new Set();
    for (const r of rs) { try { r.querySelectorAll(sel).forEach((e) => seen.add(e)); } catch {} }
    return [...seen];
  };
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none' && parseFloat(cs.opacity) > 0.05;
  };
  // Skip the tool's own chrome (Storybook's preview wrapper, our marks).
  const ignored = (el) => {
    let n = el;
    while (n) { if (n.closest && n.closest('[data-ii-ignore]')) return true; n = n.getRootNode && n.getRootNode().host; }
    return false;
  };
  function ignoreChrome() {
    const root = document.querySelector('#storybook-root, #root');
    if (!root || !document.querySelector('#storybook-root')) return;
    for (const el of document.body.children) if (!el.contains(root) && el.id !== 'storybook-docs') el.setAttribute('data-ii-ignore', '');
  }
  const hosts = (el) => {
    const out = [];
    let n = el.getRootNode();
    while (n && n.host) { out.push(n.host.tagName.toLowerCase()); n = n.host.getRootNode(); }
    return out;
  };
  const describe = (el) => ({
    tag: el.tagName.toLowerCase(),
    classes: (typeof el.className === 'string' ? el.className : el.getAttribute('class') || '').trim().slice(0, 80),
    hosts: hosts(el),
    role: el.getAttribute('role') || '',
    label: (el.getAttribute('aria-label') || '').slice(0, 60),
    text: (el.innerText || el.value || el.getAttribute('alt') || '').replace(/\\s+/g, ' ').trim().slice(0, 50),
  });
  const bucket = (v, steps) => { for (const s of steps) if (v <= s) return '<=' + s; return '>' + steps[steps.length - 1]; };
  const special = (el, prop, r) => {
    const cs = getComputedStyle(el);
    const first = (sel) => el.querySelector(sel);
    switch (prop) {
      case '@aspect': { const a = r.width / r.height; const named = [[16/9,'16:9'],[4/3,'4:3'],[1,'1:1'],[3/2,'3:2'],[21/9,'21:9'],[3/4,'3:4'],[9/16,'9:16']]; for (const [v, n] of named) if (Math.abs(a - v) < 0.04) return n; return a.toFixed(1); }
      case '@sizeBucket': return bucket(r.width, [32, 64, 160, 320, 640, 1000]) + 'x' + bucket(r.height, [32, 64, 160, 320, 640]);
      case '@heightBucket': return String(Math.round(r.height / 4) * 4);
      case '@inputType': return el.tagName.toLowerCase() + ':' + (el.getAttribute('type') || el.getAttribute('role') || '');
      case '@tag': return el.tagName.toLowerCase();
      case '@host': { try { return new URL(el.src || el.getAttribute('src') || '', location.href).host; } catch { return ''; } }
      case '@hasImage': return String(!!first('img,picture,svg,video,[style*=background-image]'));
      case '@headingSize': { const h = first('h1,h2,h3,h4,h5,h6,[class*=title],[class*=heading]'); return h ? getComputedStyle(h).fontSize : 'none'; }
      case '@itemBorder': { const li = first(':scope > li, :scope > dt'); if (!li) return ''; const c = getComputedStyle(li); return c.borderBottomWidth + ' ' + c.borderBottomStyle; }
      case '@itemSpacing': { const li = first(':scope > li, :scope > dd'); if (!li) return ''; const c = getComputedStyle(li); return c.marginBottom + '/' + c.paddingBottom; }
      case '@linkColor': case '@linkSize': case '@linkWeight': case '@linkDecoration': {
        const a = first('a'); if (!a) return 'none'; const c = getComputedStyle(a);
        return { '@linkColor': c.color, '@linkSize': c.fontSize, '@linkWeight': c.fontWeight, '@linkDecoration': c.textDecorationLine }[prop];
      }
      case '@rowStripe': { const rows = el.querySelectorAll('tr'); if (rows.length < 3) return 'n/a'; return String(getComputedStyle(rows[1]).backgroundColor !== getComputedStyle(rows[2]).backgroundColor); }
      case '@cellPadding': { const td = first('td,th'); return td ? getComputedStyle(td).padding : 'n/a'; }
      default: return cs.getPropertyValue(prop);
    }
  };
  let tmp = 0;
  const tag = (el) => { const id = 'ii' + (++tmp); el.setAttribute('data-ii-tmp', id); return id; };

  function collect(cat) {
    const rs = roots();
    const out = [];
    const hidden = [];
    const candidates = new Set(deepAll(cat.selectors.join(','), rs));
    if (cat.classTokens) {
      const want = cat.classTokens;
      const hit = (t) => !t.includes('__') && want.some((w) => t === w || t.startsWith(w + '-') || t.endsWith('-' + w));
      for (const r of rs) for (const el of r.querySelectorAll('[class]')) {
        const cls = typeof el.className === 'string' ? el.className : el.getAttribute('class') || '';
        if (cls.split(/\s+/).some(hit)) candidates.add(el);
      }
    }
    // A custom element that hosts the real thing (in its shadow root or as a
    // child) isn't a variant of its own; capture what it renders instead.
    const list = [...candidates];
    const isWrapper = (el) => el.tagName.includes('-') && (el.shadowRoot || list.some((c) => c !== el && (el.contains(c) || c.getRootNode().host === el)));
    for (const el of list) {
      if (isWrapper(el)) continue;
      if (ignored(el)) continue;
      if (cat.excludeInside && cat.excludeInside.some((s) => el.closest(s))) continue;
      const r = el.getBoundingClientRect();
      if (!visible(el)) { if (cat.recordHidden) hidden.push(describe(el)); continue; }
      if (cat.minSize && Math.max(r.width, r.height) < cat.minSize) continue;
      if (cat.maxSize && Math.max(r.width, r.height) > cat.maxSize) continue;
      if (cat.minText && !(el.innerText || '').trim()) continue;
      const values = {};
      for (const p of cat.props) values[p] = special(el, p, r);
      out.push({ id: tag(el), values, name: describe(el), w: Math.round(r.width), h: Math.round(r.height) });
    }
    return { found: out, hidden };
  }

  function palette() {
    const counts = { colors: {}, radii: {}, shadows: {}, fonts: {} };
    const add = (bag, k) => { if (!k) return; bag[k] = (bag[k] || 0) + 1; };
    const transparent = (c) => !c || c === 'transparent' || /rgba\\(.*,\\s*0\\)$/.test(c);
    for (const r of roots()) for (const el of r.querySelectorAll('*')) {
      if (!visible(el) || ignored(el)) continue;
      const cs = getComputedStyle(el);
      if ((el.innerText || '').trim() && el.children.length === 0) add(counts.colors, cs.color);
      if (!transparent(cs.backgroundColor)) add(counts.colors, cs.backgroundColor);
      for (const side of ['Top', 'Right', 'Bottom', 'Left'])
        if (parseFloat(cs['border' + side + 'Width']) > 0 && cs['border' + side + 'Style'] !== 'none' && !transparent(cs['border' + side + 'Color'])) add(counts.colors, cs['border' + side + 'Color']);
      if (el instanceof SVGElement && cs.fill && cs.fill !== 'none' && !cs.fill.startsWith('url')) add(counts.colors, cs.fill);
      if (cs.borderRadius && cs.borderRadius !== '0px') add(counts.radii, cs.borderRadius);
      if (cs.boxShadow && cs.boxShadow !== 'none') add(counts.shadows, cs.boxShadow);
      add(counts.fonts, cs.fontFamily.split(',')[0].replace(/["']/g, '').trim());
    }
    return counts;
  }

  function motion() {
    const out = [];
    for (const r of roots()) for (const el of r.querySelectorAll('*')) {
      if (!visible(el) || ignored(el)) continue;
      const cs = getComputedStyle(el);
      const hasT = cs.transitionDuration.split(',').some((d) => parseFloat(d) > 0);
      const hasA = cs.animationName && cs.animationName !== 'none';
      if (!hasT && !hasA) continue;
      const values = hasA
        ? { kind: 'animation', name: cs.animationName, duration: cs.animationDuration, easing: cs.animationTimingFunction, iterations: cs.animationIterationCount }
        : { kind: 'transition', property: cs.transitionProperty, duration: cs.transitionDuration, easing: cs.transitionTimingFunction, delay: cs.transitionDelay };
      const rr = el.getBoundingClientRect();
      out.push({ id: tag(el), values, name: describe(el), w: Math.round(rr.width), h: Math.round(rr.height) });
    }
    let reduced = 0, unreadable = 0;
    const walkRules = (rules) => { for (const rule of rules) { if (rule.conditionText && /prefers-reduced-motion/.test(rule.conditionText)) reduced++; if (rule.cssRules) walkRules(rule.cssRules); } };
    const sheets = [...document.styleSheets];
    for (const r of roots()) if (r.adoptedStyleSheets) sheets.push(...r.adoptedStyleSheets);
    for (const r of roots()) if (r !== document) r.querySelectorAll('style').forEach((s) => s.sheet && sheets.push(s.sheet));
    for (const s of sheets) { try { walkRules(s.cssRules); } catch { unreadable++; } }
    return { found: out, reducedMotionRules: reduced, unreadableSheets: unreadable };
  }

  const FOCUS_PROPS = ['outline-style', 'outline-width', 'outline-color', 'outline-offset', 'box-shadow', 'border-top-color', 'background-color', 'color', 'text-decoration-line'];
  const base = new WeakMap();
  function snapshotFocusables() {
    for (const r of roots()) for (const el of r.querySelectorAll('a[href],button,input,select,textarea,[tabindex],summary,[contenteditable=true]')) {
      const cs = getComputedStyle(el);
      base.set(el, Object.fromEntries(FOCUS_PROPS.map((p) => [p, cs.getPropertyValue(p)])));
    }
  }
  const ownerOf = (el, homes) => {
    const hit = (h, e) => { try { if (h.selectors.length && e.matches(h.selectors.join(','))) return true; } catch {}
      const cls = (typeof e.className === 'string' ? e.className : '').split(/\s+/);
      return (h.classTokens || []).some((w) => cls.some((t) => !t.includes('__') && (t === w || t.startsWith(w + '-') || t.endsWith('-' + w)))); };
    for (const h of homes) if (hit(h, el)) return h.id;
    // Otherwise the highest-priority home it sits inside (a link in a nav's
    // list belongs to the navigation, not the list).
    for (const h of homes)
      for (let n = el.parentElement || (el.getRootNode() && el.getRootNode().host); n; n = n.parentElement || (n.getRootNode() && n.getRootNode().host))
        if (hit(h, n)) return h.id;
    return '';
  };
  function focused(homes) {
    let el = document.activeElement;
    while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
    if (!el || el === document.body || ignored(el)) return null;
    const cs = getComputedStyle(el);
    const now = Object.fromEntries(FOCUS_PROPS.map((p) => [p, cs.getPropertyValue(p)]));
    const before = base.get(el) || {};
    const changed = FOCUS_PROPS.filter((p) => before[p] !== undefined && before[p] !== now[p]);
    const values = { kind: el.tagName.toLowerCase() === 'a' ? 'link' : /input|select|textarea/.test(el.tagName.toLowerCase()) ? 'field' : 'control', component: ownerOf(el, homes || []) };
    for (const p of changed) values[p] = now[p];
    if (now['outline-style'] !== 'none' && !changed.includes('outline-style')) Object.assign(values, { 'outline-style': now['outline-style'], 'outline-width': now['outline-width'], 'outline-color': now['outline-color'] });
    if (Object.keys(values).length === 2) values.visibleChange = 'none detected';
    const r = el.getBoundingClientRect();
    return { id: tag(el), values, name: describe(el), w: Math.round(r.width), h: Math.round(r.height) };
  }
  return { collect, palette, motion, snapshotFocusables, focused, ignoreChrome };
})();
`;

// ---------- run ----------

const pw = await loadPlaywright();
const browser = await launch(pw.chromium);
const inventory = {
  generated: new Date().toISOString(),
  tool: "interface-inventory/scripts/capture.mjs",
  sources: [],
  viewports: VIEWPORTS,
  pages: [],
  categories: Object.fromEntries(categories.map((c) => [c.id, { name: c.name, variants: [], hidden: [], instances: 0, truncated: false }])),
  palette: {},
  motionMeta: {},
  errors: [],
};
const fingerprints = new Map(); // `${cat}|${json}` -> variant

async function pagesFor(source, page) {
  if (source.storybook) {
    const base = source.storybook.replace(/\/$/, "");
    for (const indexPath of ["/index.json", "/stories.json"]) {
      try {
        const res = await page.request.get(base + indexPath);
        if (!res.ok()) continue;
        const data = await res.json();
        const entries = Object.values(data.entries || data.stories || {}).filter((e) => (e.type || "story") === "story");
        return entries.slice(0, source.maxPages ?? MAX_PAGES).map((e) => ({ url: `${base}/iframe.html?id=${e.id}&viewMode=story`, label: e.title + " / " + e.name }));
      } catch {}
    }
    inventory.errors.push(`${source.name}: couldn't read a Storybook index at ${base}`);
    return [];
  }
  const urls = [...(source.urls || [])];
  const limit = source.maxPages ?? MAX_PAGES;
  if (source.crawl && urls.length) {
    try {
      await page.goto(urls[0], { waitUntil: "networkidle", timeout: 30000 });
      const origin = new URL(urls[0]).origin;
      const links = await page.$$eval("a[href]", (as) => as.map((a) => a.href));
      for (const l of links) {
        const u = new URL(l);
        u.hash = "";
        if (u.origin === origin && !urls.includes(u.href) && !/\.(pdf|zip|png|jpe?g|gif|svg|mp4)$/i.test(u.pathname)) urls.push(u.href);
        if (urls.length >= Math.min(limit, 1 + source.crawl)) break;
      }
    } catch (e) {
      inventory.errors.push(`${source.name}: crawl failed (${e.message.split("\n")[0]})`);
    }
  }
  return urls.slice(0, limit).map((url) => ({ url, label: url }));
}

function recordVariant(catId, found, ctx) {
  const key = `${catId}|${JSON.stringify(found.values)}`;
  const cat = inventory.categories[catId];
  cat.instances++;
  let v = fingerprints.get(key);
  if (v) {
    v.instances++;
    v.sources[ctx.source] = (v.sources[ctx.source] || 0) + 1;
    if (!v.pages.includes(ctx.page) && v.pages.length < 8) { v.pages.push(ctx.page); v.urls.push(ctx.url); }
    const nameKey = [found.name.tag, found.name.classes, found.name.hosts[0] || ""].join(" ");
    if (!v.names.includes(nameKey) && v.names.length < 6) v.names.push(nameKey);
    return null;
  }
  const psKey = `${catId}|${ctx.source}`;
  const psCount = perSource.get(psKey) || 0;
  if (cat.variants.length >= MAX_VARIANTS || psCount >= MAX_PER_SOURCE) {
    cat.truncated = true;
    (cat.cappedSources ||= []).includes(ctx.source) || cat.cappedSources.push(ctx.source);
    return null;
  }
  perSource.set(psKey, psCount + 1);
  v = {
    n: cat.variants.length + 1,
    file: null,
    values: found.values,
    example: found.name,
    size: [found.w, found.h],
    instances: 1,
    sources: { [ctx.source]: 1 },
    pages: [ctx.page],
    urls: [ctx.url],
    names: [[found.name.tag, found.name.classes, found.name.hosts[0] || ""].join(" ")],
    firstSeen: { source: ctx.source, page: ctx.page, url: ctx.url, viewport: ctx.viewport },
  };
  fingerprints.set(key, v);
  cat.variants.push(v);
  return v;
}

async function shoot(page, catId, v, tmpId, ctx, { padding = 0 } = {}) {
  const dir = path.join(OUT, catId);
  await mkdir(dir, { recursive: true });
  const file = `${pad(v.n)}-${slug(ctx.source)}.png`;
  try {
    const loc = page.locator(`[data-ii-tmp="${tmpId}"]`).first();
    await loc.scrollIntoViewIfNeeded({ timeout: 3000 });
    const box = await loc.boundingBox();
    if (!box) throw new Error("no box");
    if (box.height > 2400) throw new Error("taller than 2400px; see the page itself");
    if (padding) {
      await page.screenshot({
        path: path.join(dir, file),
        clip: { x: Math.max(0, box.x - padding), y: Math.max(0, box.y - padding), width: box.width + padding * 2, height: box.height + padding * 2 },
      });
    } else {
      await loc.screenshot({ path: path.join(dir, file), timeout: 5000 });
    }
    v.file = `${catId}/${file}`;
  } catch (e) {
    v.screenshotError = e.message.split("\n")[0];
  }
}

async function motionStrip(page, cdp, v, tmpId, ctx) {
  const dir = path.join(OUT, "motion");
  await mkdir(dir, { recursive: true });
  const loc = page.locator(`[data-ii-tmp="${tmpId}"]`).first();
  const frames = [];
  try {
    await loc.scrollIntoViewIfNeeded({ timeout: 3000 });
    const durMs = Math.min(1500, Math.max(...String(v.values.duration).split(",").map((d) => parseFloat(d) * (d.includes("ms") ? 1 : 1000)), 200));
    const rate = cdp ? 0.1 : 1;
    if (cdp) await cdp.send("Animation.setPlaybackRate", { playbackRate: rate });
    frames.push({ label: "rest", buf: await loc.screenshot({ timeout: 3000 }) });
    if (v.values.kind === "transition") await loc.hover({ timeout: 3000, force: true });
    const start = Date.now();
    for (const f of [0.25, 0.5, 0.75, 1.1]) {
      const due = (durMs * f) / rate - (Date.now() - start);
      if (due > 0) await page.waitForTimeout(due);
      frames.push({ label: `~${Math.round(((Date.now() - start) * rate))}ms`, buf: await loc.screenshot({ timeout: 3000 }) });
    }
    if (cdp) await cdp.send("Animation.setPlaybackRate", { playbackRate: 1 });
    await page.mouse.move(0, 0);
  } catch (e) {
    v.screenshotError = e.message.split("\n")[0];
    if (!frames.length) return;
  }
  const strip = await browser.newPage({ deviceScaleFactor: SCALE });
  const cells = frames
    .map((f) => `<figure><img style="width:${Math.min(360, v.size[0])}px" src="data:image/png;base64,${f.buf.toString("base64")}"><figcaption>${f.label}</figcaption></figure>`)
    .join("");
  await strip.setContent(
    `<style>body{margin:0;font:12px system-ui;background:#fff}main{display:flex;gap:12px;padding:12px;align-items:flex-end}figure{margin:0;text-align:center}img{max-width:360px;border:1px dashed #ccc}</style><main>${cells}</main>`
  );
  const file = `${pad(v.n)}-${slug(ctx.source)}.png`;
  await strip.locator("main").screenshot({ path: path.join(dir, file) });
  await strip.close();
  v.file = `motion/${file}`;
  v.frameTiming = cdp ? "approximate (animations slowed 10x while capturing)" : "approximate";
}

let motionStrips = 0;
const focusHomes = catalog.filter((c) => FOCUS_HOMES.includes(c.id)).sort((a, b) => FOCUS_HOMES.indexOf(a.id) - FOCUS_HOMES.indexOf(b.id)).map((c) => ({ id: c.id, selectors: c.selectors || [], classTokens: c.classTokens || [] }));
for (const source of config.sources) {
  inventory.sources.push({ name: source.name, kind: source.storybook ? "storybook" : "pages", ...(source.publicUrl ? { publicUrl: source.publicUrl } : {}) });
  inventory.palette[source.name] = { colors: {}, radii: {}, shadows: {}, fonts: {} };
  inventory.motionMeta[source.name] = { reducedMotionRules: 0, pagesWithUnreadableSheets: 0 };
  for (const vp of VIEWPORTS) {
    const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: SCALE, ...(source.storageState ? { storageState: source.storageState } : {}) });
    const page = await context.newPage();
    await page.addInitScript(PAGE_HELPERS);
    let cdp = null;
    try {
      cdp = await context.newCDPSession(page);
      await cdp.send("Animation.enable");
    } catch {
      cdp = null;
    }
    const targets = await pagesFor(source, page);
    for (const target of targets) {
      const ctx = { source: source.name, page: target.label, url: target.url, viewport: vp.name };
      try {
        const res = await page.goto(target.url, { waitUntil: "networkidle", timeout: 45000 });
        if (res && (!res.ok() || !/html/.test(res.headers()["content-type"] || ""))) {
          inventory.errors.push(`${source.name}: skipped ${target.url} (${res.status()} ${res.headers()["content-type"] || ""})`);
          continue;
        }
        if (new URL(page.url()).origin !== new URL(target.url).origin) {
          inventory.errors.push(`${source.name}: skipped ${target.url} (redirected off-site to ${new URL(page.url()).origin}, probably a sign-in)`);
          continue;
        }
        await page.waitForTimeout(source.settleMs ?? 500);
        await page.evaluate(PAGE_HELPERS);
        await page.evaluate(() => window.__ii.ignoreChrome());
      } catch (e) {
        inventory.errors.push(`${source.name}: ${target.url} didn't load (${e.message.split("\n")[0]})`);
        continue;
      }
      inventory.pages.push({ ...ctx });
      for (const cat of categories) {
        try {
          if (cat.special === "palette") {
            const p = await page.evaluate(() => window.__ii.palette());
            const bag = inventory.palette[source.name];
            for (const k of Object.keys(p)) for (const [val, n] of Object.entries(p[k])) bag[k][val] = (bag[k][val] || 0) + n;
            continue;
          }
          if (cat.special === "motion") {
            const m = await page.evaluate(() => window.__ii.motion());
            inventory.motionMeta[source.name].reducedMotionRules = Math.max(inventory.motionMeta[source.name].reducedMotionRules, m.reducedMotionRules);
            if (m.unreadableSheets) inventory.motionMeta[source.name].pagesWithUnreadableSheets++;
            for (const f of m.found) {
              const v = recordVariant("motion", f, ctx);
              if (v && motionStrips < MAX_MOTION_STRIPS) {
                motionStrips++;
                await motionStrip(page, cdp, v, f.id, ctx);
              }
            }
            continue;
          }
          if (cat.special === "focus") {
            // Let focus transitions finish instantly so we read the settled style.
            if (cdp) await cdp.send("Animation.setPlaybackRate", { playbackRate: 1000 }).catch(() => {});
            await page.evaluate(() => window.__ii.snapshotFocusables());
            await page.mouse.click(1, 1).catch(() => {});
            for (let i = 0; i < MAX_TABS; i++) {
              await page.keyboard.press("Tab");
              let f = null;
              for (let tries = 0, last = ""; tries < 5; tries++) {
                await page.waitForTimeout(cdp && tries === 0 ? 30 : 150);
                f = await page.evaluate((homes) => window.__ii.focused(homes), focusHomes);
                const now = JSON.stringify(f?.values);
                if (now === last) break;
                last = now;
              }
              if (!f) continue;
              const v = recordVariant("states-focus", f, ctx);
              if (v) await shoot(page, "states-focus", v, f.id, ctx, { padding: 10 });
            }
            if (cdp) await cdp.send("Animation.setPlaybackRate", { playbackRate: 1 }).catch(() => {});
            continue;
          }
          const { found, hidden } = await page.evaluate((c) => window.__ii.collect(c), cat);
          for (const f of found) {
            const v = recordVariant(cat.id, f, ctx);
            if (v) await shoot(page, cat.id, v, f.id, ctx);
          }
          const h = inventory.categories[cat.id].hidden;
          for (const name of hidden) if (h.length < 20) h.push({ ...name, source: source.name, page: target.label });
        } catch (e) {
          inventory.errors.push(`${source.name}: ${cat.id} on ${target.label} (${e.message.split("\n")[0]})`);
        }
      }
    }
    await context.close();
  }
}

// ---------- palette sheets ----------

if (inventory.categories["color-style"]) {
  const cat = inventory.categories["color-style"];
  await mkdir(path.join(OUT, "color-style"), { recursive: true });
  for (const [i, [source, p]] of Object.entries(inventory.palette).entries()) {
    const top = (bag, n) => Object.entries(bag).sort((a, b) => b[1] - a[1]).slice(0, n);
    const sheet = await browser.newPage({ viewport: { width: 1200, height: 800 }, deviceScaleFactor: SCALE });
    const sw = top(p.colors, 60).map(([c, n]) => `<div class=s><i style="background:${c}"></i><b>${c}</b><span>${n}×</span></div>`).join("");
    const rad = top(p.radii, 16).map(([r, n]) => `<div class=r><i style="border-radius:${r}"></i><b>${r}</b><span>${n}×</span></div>`).join("");
    const sh = top(p.shadows, 12).map(([s, n]) => `<div class=r><i style="box-shadow:${s}"></i><b>${s.slice(0, 60)}</b><span>${n}×</span></div>`).join("");
    const fonts = top(p.fonts, 12).map(([f, n]) => `<div class=f style="font-family:'${f}'">${f} <span>${n}×</span></div>`).join("");
    await sheet.setContent(`<style>body{font:13px system-ui;margin:24px;color:#222}h2{font-size:16px;margin:20px 0 8px}main>div{display:flex;flex-wrap:wrap;gap:10px}
      .s,.r{width:130px}.s i{display:block;height:48px;border:1px solid #ddd}.r i{display:block;width:72px;height:48px;background:#eef;border:1px solid #99a;margin:8px}
      b{display:block;font:11px ui-monospace,monospace;word-break:break-all}span{color:#777;font-size:11px}.f{font-size:20px;width:100%}</style>
      <h1 style="font-size:20px">${source}: color &amp; style</h1>
      <main><h2>Colors (${Object.keys(p.colors).length} distinct)</h2><div>${sw}</div>
      <h2>Corner radii (${Object.keys(p.radii).length})</h2><div>${rad}</div>
      <h2>Shadows (${Object.keys(p.shadows).length})</h2><div>${sh}</div>
      <h2>Font families (${Object.keys(p.fonts).length})</h2><div>${fonts}</div></main>`);
    const file = `${pad(i + 1)}-${slug(source)}.png`;
    await sheet.screenshot({ path: path.join(OUT, "color-style", file), fullPage: true });
    await sheet.close();
    cat.variants.push({
      n: i + 1,
      file: `color-style/${file}`,
      values: { colors: Object.keys(p.colors).length, radii: Object.keys(p.radii).length, shadows: Object.keys(p.shadows).length, fonts: Object.keys(p.fonts).length },
      sources: { [source]: 1 },
      instances: 1,
      pages: [],
      names: [],
    });
  }
}
await browser.close();

// ---------- color clusters (every source together, grouped by hue) ----------

function parseColor(c) {
  const m = String(c).match(/rgba?\(([^)]+)\)/);
  if (!m) return null;
  const [r, g, b, a = 1] = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
  return { r, g, b, a };
}
const hex = ({ r, g, b, a }) => "#" + [r, g, b, ...(a < 1 ? [Math.round(a * 255)] : [])].map((n) => n.toString(16).padStart(2, "0")).join("").toUpperCase();
function oklch({ r, g, b }) {
  const lin = (u) => ((u /= 255) <= 0.04045 ? u / 12.92 : ((u + 0.055) / 1.055) ** 2.4);
  const [R, G, B] = [lin(r), lin(g), lin(b)];
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const Bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return { L, C: Math.hypot(A, Bb), H: ((Math.atan2(Bb, A) * 180) / Math.PI + 360) % 360, A, B: Bb };
}
const HUES = [["Reds", 0, 30], ["Oranges", 30, 70], ["Yellows", 70, 110], ["Greens", 110, 165], ["Teals", 165, 215], ["Blues", 215, 280], ["Purples", 280, 320], ["Pinks", 320, 350], ["Reds", 350, 361]];
if (inventory.categories["color-style"]) {
  const all = {};
  for (const [source, p] of Object.entries(inventory.palette))
    for (const [c, n] of Object.entries(p.colors)) {
      const rgb = parseColor(c);
      if (!rgb) continue;
      const key = hex(rgb);
      const e = (all[key] ||= { hex: key, css: c, rgb, uses: 0, sources: {} });
      e.uses += n;
      e.sources[source] = (e.sources[source] || 0) + n;
    }
  const clusters = {};
  for (const e of Object.values(all)) {
    e.ok = oklch(e.rgb);
    const name = e.rgb.a < 1 ? "Translucent" : e.ok.C < 0.035 ? "Neutrals" : HUES.find(([, lo, hi]) => e.ok.H >= lo && e.ok.H < hi)[0];
    (clusters[name] ||= []).push(e);
  }
  const order = ["Neutrals", ...new Set(HUES.map((h) => h[0])), "Translucent"];
  inventory.colorClusters = order
    .filter((n) => clusters[n])
    .map((name) => {
      const colors = clusters[name].sort((a, b) => b.ok.L - a.ok.L);
      // Near-duplicates: colors a person would struggle to tell apart.
      const near = [];
      for (let i = 0; i < colors.length; i++)
        for (let j = i + 1; j < colors.length; j++) {
          const [x, y] = [colors[i].ok, colors[j].ok];
          if (Math.hypot(x.L - y.L, x.A - y.A, x.B - y.B) < 0.03) near.push([colors[i].hex, colors[j].hex]);
        }
      return { name, colors: colors.map(({ hex, css, uses, sources }) => ({ hex, css, uses, sources })), nearDuplicates: near };
    });
}

// ---------- summary data (descriptive, no judgments) ----------

function varyingProps(variants) {
  const props = {};
  for (const v of variants) for (const [k, val] of Object.entries(v.values)) (props[k] ||= new Set()).add(String(val));
  return Object.entries(props)
    .filter(([, s]) => s.size > 1)
    .sort((a, b) => b[1].size - a[1].size)
    .map(([k, s]) => ({ prop: k, distinct: s.size, values: [...s].slice(0, 8) }));
}

const sourceNames = inventory.sources.map((s) => s.name);
let md = `# Interface inventory: capture data\n\nGenerated ${inventory.generated} by capture.mjs. This file is raw material for the written summary; it counts and describes, it doesn't judge.\n\n`;
md += `Pages visited: ${inventory.pages.length} across ${sourceNames.length} source(s) at ${VIEWPORTS.map((v) => `${v.name} ${v.width}px`).join(", ")}.\n\n`;
md += `| Category | Distinct variants | Instances seen | ${sourceNames.map((s) => `Variants first seen in ${s}`).join(" | ")} |\n|---|---|---|${sourceNames.map(() => "---").join("|")}|\n`;
for (const [id, c] of Object.entries(inventory.categories)) {
  if (id === "color-style") continue;
  const per = sourceNames.map((s) => c.variants.filter((v) => v.firstSeen?.source === s).length);
  md += `| ${c.name} | ${c.variants.length}${c.truncated ? `+ (capped: ${(c.cappedSources || []).join(", ")})` : ""} | ${c.instances} | ${per.join(" | ")} |\n`;
}
for (const [id, c] of Object.entries(inventory.categories)) {
  md += `\n## ${c.name}\n\n`;
  if (id === "color-style") {
    for (const v of c.variants) md += `- **${Object.keys(v.sources)[0]}**: ${v.values.colors} colors, ${v.values.radii} corner radii, ${v.values.shadows} shadows, ${v.values.fonts} font families ([sheet](${v.file}))\n`;
    if (inventory.colorClusters?.length) {
      md += `\nAll sources together, clustered by hue:\n\n`;
      for (const k of inventory.colorClusters)
        md += `- **${k.name}** (${k.colors.length}): ${k.colors.map((x) => `\`${x.hex}\``).join(", ")}${k.nearDuplicates.length ? `; near-duplicates: ${k.nearDuplicates.map(([a, b]) => `${a} & ${b}`).join(", ")}` : ""}\n`;
    }
    continue;
  }
  if (!c.variants.length) {
    md += `Nothing captured${c.hidden.length ? `; ${c.hidden.length} hidden candidate(s) found in the DOM (they need interaction to appear)` : ""}.\n`;
    continue;
  }
  const shared = c.variants.filter((v) => Object.keys(v.sources).length > 1).length;
  md += `${c.variants.length} distinct variant(s) from ${c.instances} instance(s); ${shared} appear in more than one source.\n\n`;
  const vary = varyingProps(c.variants).slice(0, 6);
  if (vary.length) md += `What varies:\n\n${vary.map((p) => `- \`${p.prop}\`: ${p.distinct} values (${p.values.join(", ")}${p.distinct > 8 ? ", …" : ""})`).join("\n")}\n\n`;
  const names = [...new Set(c.variants.flatMap((v) => v.names))].slice(0, 12);
  if (names.length) md += `Names found in markup: ${names.map((n) => `\`${n.trim()}\``).join(", ")}\n\n`;
  if (c.hidden.length) md += `Hidden until interaction: ${c.hidden.length} candidate(s), e.g. ${c.hidden.slice(0, 4).map((h) => `\`${h.tag}${h.classes ? "." + h.classes.split(/\s+/)[0] : ""}\``).join(", ")}.\n\n`;
  if (id === "motion") for (const [s, m] of Object.entries(inventory.motionMeta)) md += `- ${s}: ${m.reducedMotionRules} \`prefers-reduced-motion\` rule(s) found${m.pagesWithUnreadableSheets ? ` (${m.pagesWithUnreadableSheets} page(s) had cross-origin stylesheets this couldn't read)` : ""}.\n`;
}
if (inventory.errors.length) md += `\n## What didn't work\n\n${inventory.errors.map((e) => `- ${e}`).join("\n")}\n`;

// ---------- contact sheet ----------

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
let html = `<!doctype html><html lang="en"><meta charset="utf-8"><title>Interface inventory</title>
<style>body{font:14px/1.4 system-ui,sans-serif;margin:2rem;color:#1a1a1a}section{margin:2rem 0;border-top:2px solid #1a1a1a;padding-top:1rem}
.grid{display:flex;flex-wrap:wrap;gap:1rem;align-items:flex-start}figure{margin:0;max-width:420px;border:1px solid #ddd;padding:.5rem}
figure img{max-width:100%;display:block;background:repeating-conic-gradient(#f3f3f3 0% 25%,#fff 0% 50%) 50%/16px 16px}figcaption{font-size:12px;color:#444;margin-top:.25rem}code{font-size:11px}</style>
<h1>Interface inventory</h1><p>${inventory.pages.length} pages across ${sourceNames.map(esc).join(", ")}. Generated ${esc(inventory.generated)}.</p>`;
for (const [id, c] of Object.entries(inventory.categories)) {
  html += `<section id="${id}"><h2>${esc(c.name)} <small>(${c.variants.length} distinct${c.truncated ? ", capped" : ""})</small></h2><div class="grid">`;
  for (const v of c.variants) {
    const where = Object.entries(v.sources).map(([s, n]) => `${esc(s)} ×${n}`).join(", ");
    html += `<figure>${v.file ? `<img src="${esc(v.file)}" alt="${esc(c.name)} variant ${v.n}${v.example?.text ? `: ${esc(v.example.text)}` : ""}" loading="lazy">` : `<p>No screenshot (${esc(v.screenshotError || "n/a")})</p>`}
      <figcaption><b>#${v.n}</b> · ${where}${v.names?.[0] ? `<br><code>${esc(v.names[0])}</code>` : ""}</figcaption></figure>`;
  }
  html += `</div></section>`;
}
await mkdir(OUT, { recursive: true });
await writeFile(path.join(OUT, "inventory.json"), JSON.stringify(inventory, null, 1));
await writeFile(path.join(OUT, "summary-data.md"), md);
await writeFile(path.join(OUT, "index.html"), html);
console.log(`Done: ${inventory.pages.length} pages, ${Object.values(inventory.categories).reduce((n, c) => n + c.variants.length, 0)} variants → ${OUT}`);
if (inventory.errors.length) console.log(`${inventory.errors.length} problem(s); see summary-data.md`);
for (const c of Object.values(inventory.categories)) {
  if (c.truncated) console.warn(`⚠ ${c.name} hit its variant cap${c.cappedSources?.length ? ` (${c.cappedSources.join(", ")})` : ""}. Some variants were NOT captured. Raise maxVariants or maxVariantsPerSource in the config and run it again.`);
}
