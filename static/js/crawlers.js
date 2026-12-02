/* AI crawler bots. Two small robots parachute onto the text, walk along the tops of the letters,
   and scan words with a red beam: a scanned word either dissolves into the bot's eye (and grows back
   a few seconds later) or goes blurry for a while. Grab one with the mouse or a finger and throw it.
   After about half a minute each says a Star Trek line and flies into a small black hole in the margin.

   Progressive enhancement only: nothing here is needed to read the page, and any failure leaves the
   page as it was. Words are wrapped in plain inline spans (no layout change; text, copy, find-in-page
   and screen readers see the same text). Code blocks, inline code, footnote refs, SVG and form
   controls are never touched.

   URL switches: #nobots (off), #debug (draw the walkable surfaces), #warp=N (stay N seconds). */
(() => {
  'use strict';
  if (window.__crawlers) return;
  window.__crawlers = true;
  try {
    if (/(^#|[#&])nobots\b/.test(location.hash)) return;
    if (document.querySelector('script[src*="/__edit/"]')) return; // the in-place editor owns the DOM
    if (!window.requestAnimationFrame || !document.createElement('canvas').getContext) return;
    start();
  } catch (err) { if (window.console) console.warn('crawlers: off', err); }

  function start() {
  // ---------- where things are, in this theme ----------
  const SEL = {
    heads: '.post-detail-title, .post-detail-body > h2, .post-detail-body > h3, .page-hero h1, .page-body > h2, .page-body > h3, .post-row-title',
    lines: '.post-detail-subtitle, .post-detail-body > p, .post-detail-body > blockquote, .page-hero .lede, .page-body > p, .post-row-summary',
    wrapExtra: '.post-detail-body > ul > li, .post-detail-body > ol > li, .page-body > ul > li, .page-body > ol > li',
    // pictures, charts, widgets, code and tables: the outermost of these inside an article is a place to stand
    media: 'figure, img, picture, video, canvas, iframe, svg, pre, table',
    article: '.post-detail-body, .page-body',
    ledges: '.cfill',                           // chart bars: a ledge along each bar's top
    dissolve: '.cfill',                         // chart bars: eaten like words
    blurOnly: 'img, svg, canvas, video',        // pictures and drawn charts (inside an article): only ever blurred
    skip: 'code, pre, kbd, samp, script, style, textarea, svg, math, sup, button, select, input, [contenteditable], .katex',
    block: 'h1, h2, h3, p, blockquote, li, figure, .post-row',
    column: '.post-detail-body, .post-list, .page-body, main',
  };

  const G = 1100, SPEED = 30, S = 1.45; // S: bot scale (the bot is drawn in its own local units)
  const NECK = 36 * S, TOP = 47 * S, SHELL = '#eceae6', SHADE = '#b4b0a9', HALO = 2.4, HIPY = -20.4;
  const root = document.documentElement, body = document.body;
  const AI = '225,29,72';
  const REDUCED = !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
  const debug = /(^#|[#&])debug\b/.test(location.hash);
  const LIFE = +(location.hash.match(/warp=(\d+)/) || [0, 30])[1]; // seconds on the page before warping out

  const cv = document.createElement('canvas'), ctx = cv.getContext('2d');
  const oc = document.createElement('canvas'), ox = oc.getContext('2d', { willReadFrequently: true });
  if (!ctx || !ox) return;

  // colours come from the page itself: halo and bubbles match the background, outlines match the text
  const probe = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const rgbOf = c => { // any CSS colour -> [r, g, b, a]
    probe.canvas.width = probe.canvas.height = 1;
    probe.clearRect(0, 0, 1, 1); probe.fillStyle = '#000'; probe.fillStyle = c; probe.fillRect(0, 0, 1, 1);
    return [...probe.getImageData(0, 0, 1, 1).data];
  };
  const bodyCs = getComputedStyle(body), rootCs = getComputedStyle(root);
  let bg = rgbOf(bodyCs.backgroundColor);
  if (bg[3] < 255) bg = rgbOf(rootCs.backgroundColor);
  if (bg[3] < 255) bg = [255, 255, 255, 255];
  const PAPER = `rgb(${bg[0]},${bg[1]},${bg[2]})`;
  const inkRGB = rgbOf(rootCs.getPropertyValue('--fg-primary').trim() || bodyCs.color).slice(0, 3).join(',');
  const INK = `rgb(${inkRGB})`;
  const MONO = (rootCs.getPropertyValue('--font-caption').trim() || 'ui-monospace, SFMono-Regular, Menlo, monospace');

  const style = document.createElement('style');
  style.textContent = `
.cb-stage{position:fixed;top:0;left:0;width:100vw;height:100vh;pointer-events:none;z-index:40}
@media print{.cb-stage{display:none}}
.cb-fx{transition:filter .35s ease,opacity .3s ease}
.cb-blur{filter:blur(2.8px);opacity:.55}
img.cb-blur,svg.cb-blur,canvas.cb-blur,video.cb-blur,.cfill.cb-blur{filter:blur(3px);opacity:.5}
.cb-gone{opacity:0!important;filter:blur(4px)}
.cb-regen{animation:cb-regen 1.4s ease-out both}
@keyframes cb-regen{from{opacity:0;filter:blur(10px)}to{opacity:1;filter:blur(0)}}
html.cb-can-grab,html.cb-can-grab *{cursor:grab}
html.cb-grabbing,html.cb-grabbing *{cursor:grabbing!important;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none}`;
  document.head.appendChild(style);
  cv.className = 'cb-stage';
  cv.setAttribute('aria-hidden', 'true');
  cv.setAttribute('role', 'presentation');
  body.appendChild(cv);

  let plats = [], figs = [], T = 0;
  const parts = [], gone = [], fx = new Map(), busy = new Set();
  const pick = a => a[(Math.random() * a.length) | 0];
  const clamp = (v, a, b) => Math.min(Math.max(v, a), b);
  // Claude Code's spinner verbs: the bots narrate the way the CLI does while it works
  const VERBS = ['Accomplishing', 'Actioning', 'Actualizing', 'Baking', 'Booping', 'Brewing', 'Calculating', 'Cerebrating',
    'Channelling', 'Churning', 'Clauding', 'Coalescing', 'Cogitating', 'Computing', 'Concocting', 'Conjuring', 'Considering',
    'Contemplating', 'Cooking', 'Crafting', 'Creating', 'Crunching', 'Deciphering', 'Deliberating', 'Determining',
    'Discombobulating', 'Divining', 'Doing', 'Effecting', 'Elucidating', 'Enchanting', 'Envisioning', 'Finagling',
    'Flibbertigibbeting', 'Forging', 'Forming', 'Frolicking', 'Generating', 'Germinating', 'Hatching', 'Herding', 'Honking',
    'Hustling', 'Ideating', 'Imagining', 'Incubating', 'Inferring', 'Jiving', 'Manifesting', 'Marinating', 'Meandering',
    'Moseying', 'Mulling', 'Mustering', 'Musing', 'Noodling', 'Percolating', 'Perusing', 'Philosophising', 'Pondering',
    'Pontificating', 'Processing', 'Puttering', 'Puzzling', 'Reticulating', 'Ruminating', 'Scheming', 'Schlepping',
    'Shimmying', 'Shucking', 'Simmering', 'Smooshing', 'Spelunking', 'Spinning', 'Stewing', 'Sussing', 'Synthesizing',
    'Thinking', 'Tinkering', 'Transmuting', 'Unfurling', 'Unravelling', 'Vibing', 'Wandering', 'Whirring', 'Wibbling',
    'Wizarding', 'Working', 'Wrangling'];
  // what a bot says before it leaves for the rest of the internet: lines from Star Trek
  const TREK = ['Engage.', 'Make it so.', 'To boldly go where no one has gone before.', 'Space: the final frontier.',
    'Second star to the right, and straight on till morning.', 'Warp factor one, Mr. Sulu.', 'Let’s see what’s out there.',
    'Out there. Thataway.', 'Punch it.', 'Hit it.', 'Let’s fly.', 'Energize.', 'Take us out.', 'Maximum warp.',
    'Ahead, warp factor one.', 'Resistance is futile.', 'Live long and prosper.'];
  // what a bot says while it works
  const WORK = ['Scanning', 'Assimilating knowledge', 'Ingesting prose', 'Indexing', 'Tokenizing', 'Embedding paragraphs',
    'Extracting insights', 'Parsing human thought', 'Absorbing context', 'Harvesting wisdom', 'Compressing nuance',
    'Vectorizing opinions', 'Distilling', 'Learning', 'Reading, technically', 'Updating weights', 'Summarizing', 'Chunking',
    'Crawling', 'Digesting', 'Memorizing', 'Acquiring training data', 'Skimming at scale', 'Deduplicating ideas',
    'Mapping semantics', 'Caching your thoughts', 'Mining for meaning', 'Paraphrasing', 'Processing knowledge',
    'Consuming content', 'Cross-referencing', 'Building a world model', 'Sampling your style', 'Annotating'];
  // ...and once it has had enough of the page, just before the Star Trek line
  const DONE = ['Nothing more to learn here.', 'All knowledge assimilated.', 'Page fully ingested.', 'Scan complete.',
    'Corpus acquired.', 'This page is now a vector.', 'Insights extracted. Moving on.', 'I have read enough.',
    'Content exhausted.', 'Thank you for your data.', 'Indexed. Next.', 'Summary stored. Original no longer required.',
    'Training data secured.', 'Nothing left to tokenize.', 'Knowledge transfer complete.', 'Fully crawled.',
    'Context window satisfied.', 'I get the gist.', 'Download complete.', 'Your thoughts are now my thoughts.',
    'That will do, page.', 'Assimilation complete.', 'Learned everything. Twice.', 'No further novelty detected.'];
  let warp = null; // the one warp jump in progress, if any
  const SPIN = ['·', '✢', '✳', '✶', '✻', '✽', '✻', '✶', '✳', '✢']; // the CLI's glyph, breathing in and out
  const verb = () => pick(VERBS);

  // ---------- 0. words are wrapped in spans only while a bot is working on them ----------
  // The page keeps its own text nodes; a scan wraps just the few words it reads (word + following space,
  // so text width does not change in WebKit), and each span is unwrapped again once its effect is over.
  const acceptText = n => !n.data.trim() || (n.parentElement && n.parentElement.closest(`${SEL.skip}, .cb-w`)) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
  const textBlocks = [...document.querySelectorAll(`${SEL.heads}, ${SEL.lines}, ${SEL.wrapExtra}`)];
  if (!textBlocks.length) return; // nothing to read on this page: no bots
  const isWord = el => el.classList.contains('cb-w');
  const blurOnly = el => !el.classList.contains('cfill') && el.matches(SEL.blurOnly);
  const articles = [...document.querySelectorAll(SEL.article)];
  const inArticle = sel => articles.flatMap(a => [...a.querySelectorAll(sel)]);
  // the outermost media boxes (a picture inside a figure is part of the figure)
  const media = inArticle(SEL.media).filter(el => !el.parentElement.closest(SEL.media));
  const blockOf = el => el.closest(SEL.block) || el.parentElement;
  function wrapRun(words) { // [{n, s, e}] in document order -> spans
    const spans = [];
    for (let j = words.length - 1; j >= 0; j--) { // back to front, so earlier offsets in a shared text node stay valid
      const w = words[j], r = document.createRange(), sp = document.createElement('span');
      r.setStart(w.n, w.s); r.setEnd(w.n, w.e);
      sp.className = 'cb-w cb-fx';
      r.surroundContents(sp);
      spans.unshift(sp);
    }
    return spans;
  }
  function unwrap(sp) {
    const p = sp.parentNode;
    if (!p) return;
    sp.replaceWith(...sp.childNodes);
    p.normalize();
  }
  // pictures and chart bars a bot can scan, grouped by block
  const groups = [];
  {
    const byBlock = new Map();
    const items = [...document.querySelectorAll(SEL.dissolve), ...inArticle(SEL.blurOnly).filter(el => !el.parentElement.closest('svg'))];
    for (const el of items) {
      el.classList.add('cb-fx');
      const b = blockOf(el);
      let g = byBlock.get(b);
      if (!g) { g = { block: b, items: [] }; byBlock.set(b, g); groups.push(g); }
      g.items.push(el);
    }
  }

  // ---------- 1. surfaces: per-column glyph tops from real pixels, measured lazily near the window ----------
  const surfEls = [];
  {
    const kinds = new Map();
    for (const el of document.querySelectorAll(SEL.heads)) kinds.set(el, 4);
    for (const el of document.querySelectorAll(SEL.lines)) kinds.set(el, 1);
    for (const el of document.querySelectorAll(SEL.ledges)) kinds.set(el, 0);
    // document order, so the line nearest the middle wins ties the same way every time
    for (const el of document.querySelectorAll(`${SEL.heads}, ${SEL.lines}, ${SEL.ledges}`)) surfEls.push({ el, lines: kinds.get(el), plats: null });
    for (const el of media) surfEls.push({ el, lines: -1, plats: null });
    const pos = new Map([...document.querySelectorAll(`${SEL.heads}, ${SEL.lines}, ${SEL.ledges}, ${SEL.media}`)].map((el, i) => [el, i]));
    surfEls.sort((a, b) => pos.get(a.el) - pos.get(b.el));
  }

  function charFont(pe, fonts) {
    let fi = fonts.get(pe);
    if (!fi) {
      const cs = getComputedStyle(pe);
      fi = { font: `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`, fs: parseFloat(cs.fontSize) || 16,
             up: cs.textTransform === 'uppercase', low: cs.textTransform === 'lowercase' };
      ox.font = fi.font;
      const m = ox.measureText('Hg');
      fi.asc = m.fontBoundingBoxAscent || fi.fs * 0.9;
      fi.desc = m.fontBoundingBoxDescent || fi.fs * 0.25;
      fonts.set(pe, fi);
    }
    return fi;
  }

  function measure(el, maxLines) {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), range = document.createRange();
    const lines = [], fonts = new Map();
    let cur = null, n;
    while ((n = walker.nextNode())) {
      const pe = n.parentElement, d = n.data;
      if (!pe || !d.trim()) continue;
      const fi = charFont(pe, fonts);
      for (let i = 0; i < d.length; i++) {
        const code = d.charCodeAt(i), pair = code >= 0xd800 && code < 0xdc00 && i + 1 < d.length; // keep surrogate pairs whole
        const len = pair ? 2 : 1, ch = d.substr(i, len);
        if (ch.trim() === '') { i += len - 1; continue; }
        range.setStart(n, i); range.setEnd(n, i + len);
        i += len - 1;
        const r = range.getClientRects()[0];
        if (!r || r.width < 1) continue;
        if (!cur || Math.abs(r.top - cur.top) > fi.fs * 0.5) {
          if (lines.length >= maxLines) return finish(el, lines);
          cur = { top: r.top, chars: [] }; lines.push(cur);
        }
        cur.chars.push({ ch: fi.up ? ch.toUpperCase() : fi.low ? ch.toLowerCase() : ch,
                         x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height, fi });
      }
    }
    return finish(el, lines);
  }

  function finish(el, lines) {
    const out = [];
    lines.forEach((L, li) => {
      const cs = L.chars;
      if (cs.length < 2) return;
      let x1 = Infinity, x2 = -Infinity, top = Infinity, bot = -Infinity;
      for (const c of cs) { x1 = Math.min(x1, c.x); x2 = Math.max(x2, c.x + c.w); top = Math.min(top, c.y); bot = Math.max(bot, c.y + c.h); }
      x1 -= 2; x2 += 2; top -= 2; bot += 2;
      const w = Math.ceil(x2 - x1), h = Math.ceil(bot - top);
      if (w < 4 || h < 4 || w > 8000 || h > 600) return;
      oc.width = w; oc.height = h;
      ox.clearRect(0, 0, w, h); ox.fillStyle = '#000'; ox.textBaseline = 'alphabetic';
      for (const c of cs) {
        ox.font = c.fi.font;
        ox.fillText(c.ch, c.x - x1, c.y - top + c.h * c.fi.asc / (c.fi.asc + c.fi.desc));
      }
      const d = ox.getImageData(0, 0, w, h).data, ink = new Array(w);
      for (let col = 0; col < w; col++) {
        ink[col] = null;
        for (let row = 0; row < h; row++) if (d[(row * w + col) * 4 + 3] > 110) { ink[col] = row + top; break; }
      }
      const fs = cs[0].fi.fs;
      bridge(ink, Math.max(1, fs * 0.12));
      out.push({ el, li, text: true, x1, y0: top, y1: bot, ink, walk: smooth(ink, Math.max(2, Math.round(fs * 0.45)), Math.max(2, Math.round(fs * 0.3))) });
    });
    return out;
  }

  function bridge(a, gap) {
    let last = -1;
    for (let i = 0; i < a.length; i++) {
      if (a[i] == null) continue;
      if (last >= 0 && i - last - 1 <= gap) for (let k = last + 1; k < i; k++) a[k] = Math.max(a[last], a[i]);
      last = i;
    }
  }

  function smooth(a, win, rad) {
    const n = a.length, q = a.map((v, i) => {
      if (v == null) return null;
      const s = [];
      for (let j = Math.max(0, i - win); j <= Math.min(n - 1, i + win); j++) if (a[j] != null) s.push(a[j]);
      s.sort((x, y) => x - y);
      return s[Math.min(s.length - 1, (s.length * 0.7) | 0)];
    });
    return q.map((v, i) => {
      if (v == null) return null;
      let sum = 0, c = 0;
      for (let j = Math.max(0, i - rad); j <= Math.min(n - 1, i + rad); j++) if (q[j] != null) { sum += q[j]; c++; }
      return sum / c;
    });
  }

  function pageRect(el) {
    const r = el.getBoundingClientRect();
    return { l: r.left + scrollX, r: r.right + scrollX, t: r.top + scrollY, b: r.bottom + scrollY };
  }

  function ledge(el) { // a flat surface along the top edge of a box (code blocks, tables, pictures, chart bars)
    const r = pageRect(el), w = Math.round(r.r - r.l);
    if (w < 8 || r.b - r.t < 2) return [];
    const a = new Array(w).fill(r.t);
    return [{ el, li: 0, x1: r.l, y0: r.t - 3, y1: r.t + 3, ink: a, walk: a }];
  }

  // a picture, chart or widget: its top edge, and if it is taller than a window's worth, invisible shelves
  // every 200px down its height, so a bot always has somewhere to stand while the reader is inside it
  function mediaLedges(el) {
    const top = ledge(el), r = pageRect(el), w = Math.round(r.r - r.l), h = r.b - r.t;
    if (w < 120 || h < 40) return top; // too small to land on: still walkable, as before
    for (const p of top) p.land = true;
    if (h <= 320) return top;
    const a = new Array(w);
    for (let y = r.t + 200, li = 1; y < r.b - 60; y += 200, li++) {
      const row = a.slice().fill(y);
      top.push({ el, li, x1: r.l, y0: y - 3, y1: y + 3, ink: row, walk: row, land: true });
    }
    return top;
  }

  // only what is within a couple of screens of the window gets measured; the rest waits until it is near
  let measuredAt = -1e9, dirty = true, measureMs = 0, measureMax = 0;
  function ensureSurfaces(force) {
    if (!force && !dirty && Math.abs(scrollY - measuredAt) < innerHeight * 0.5) return;
    const t0 = performance.now();
    try { measureNear(); } finally { const ms = performance.now() - t0; measureMs += ms; measureMax = Math.max(measureMax, ms); }
  }
  function measureNear() {
    measuredAt = scrollY; dirty = false;
    const lo = -innerHeight * 1.5, hi = innerHeight * 2.5;
    let changed = false;
    for (const s of surfEls) {
      if (s.plats) continue;
      const r = s.el.getBoundingClientRect();
      if (r.bottom < lo || r.top > hi) continue;
      s.plats = s.lines > 0 ? measure(s.el, s.lines) : s.lines < 0 ? mediaLedges(s.el) : ledge(s.el);
      changed = true;
    }
    if (changed) plats = surfEls.flatMap(s => s.plats || []);
  }

  // layout moved (width change, fonts, pictures loading): measure again, and keep each bot on its own line
  function rescan() {
    for (const s of surfEls) s.plats = null;
    plats = [];
    ensureSurfaces(true);
    for (const g of gone) Object.assign(g, pageRect(g.el));
    const twin = p => p && plats.find(q => q.el === p.el && q.li === p.li);
    for (const f of figs) {
      if (f.goal) {
        const q = twin(f.goal);
        if (q) { const y = at(q, q.walk, f.tx); f.goal = y == null ? null : q; if (y != null) f.gy = y; } else f.goal = null;
      }
      if (!f.plat) continue;
      const q = twin(f.plat), y = q && at(q, q.walk, f.x);
      if (y != null) { f.plat = q; f.y = y; continue; }
      abort(f); f.plat = null; f.state = 'fall'; f.vy = 0;
    }
  }

  // a dissolved word leaves a real hole in whatever line it sat on
  function holed(p, x) {
    for (const g of gone) if (x >= g.l && x <= g.r && g.t < p.y1 - 3 && g.b > p.y0 + 3) return true;
    return false;
  }

  function at(p, arr, x) {
    const i = x - p.x1, i0 = Math.floor(i);
    if (i0 < 0 || i0 >= arr.length || holed(p, x)) return null;
    const u = arr[i0], v = i0 + 1 < arr.length ? arr[i0 + 1] : u;
    if (u == null || v == null) return u ?? v;
    return u + (v - u) * (i - i0);
  }

  // ---------- 2. bots ----------
  function spawn() {
    const f = { x: 0, y: 0, vx: 0, vy: 0, dir: Math.random() < 0.5 ? -1 : 1, plat: null, state: 'fall',
                pause: 0, speed: SPEED * (0.8 + Math.random() * 0.4), scanIn: 0.5 + Math.random() * 1.5,
                run: null, ri: 0, st: 0, say: null, blink: Math.random() * 3, roll: 0, tilt: 0, lean: 0, gait: 0, chuteT: 0, born: null, life: LIFE + Math.random() * 8 };
    figs.push(f);
    return f;
  }
  // a landing spot on a line of text that is comfortably on screen (never empty space)
  function findGoal(f, avoid) { // ...and well away from where the other bot is, or is heading
    const top = scrollY + 90, bottom = scrollY + innerHeight - 80, spots = [];
    const others = figs.filter(o => o !== f && o.state !== 'warp')
                       .map(o => o.goal ? { x: o.tx, y: o.gy, p: o.goal } : { x: o.x, y: o.y, p: o.plat });
    if (avoid) others.push({ x: avoid.x, y: avoid.y, p: null }); // thrown from here: go somewhere else
    for (const p of plats) {
      if (!(p.text || p.land) || p.y0 < top || p.y1 > bottom) continue;
      for (let i = 10; i < p.walk.length - 10; i += 25) if (p.walk[i] != null && !holed(p, p.x1 + i)) spots.push({ p, x: p.x1 + i, y: p.walk[i] });
    }
    if (!spots.length) return null;
    for (const s of spots) s.room = Math.min(1e9, ...others.map(o => o.p === s.p ? 0 : Math.hypot(s.x - o.x, (s.y - o.y) * 1.5)));
    const far = spots.filter(s => s.room > 300);
    if (far.length) return Object.assign(pick(far), { far: true });
    return spots.reduce((a, b) => b.room > a.room ? b : a); // cramped window: as far apart as it allows
  }

  // nothing ever drops off the bottom of the page: a bot in free fall lights its boots and flies back to a line of text
  function rescue(f, avoid) {
    let g = findGoal(f, avoid);
    if (!g) { // nowhere to land in the window: the spot nearest to it, wherever that is
      const mid = scrollY + innerHeight / 2;
      for (const p of plats) {
        if (!(p.text || p.land)) continue;
        for (let i = 10; i < p.walk.length - 10; i += 25) {
          if (p.walk[i] == null || holed(p, p.x1 + i)) continue;
          if (!g || Math.abs(p.walk[i] - mid) < Math.abs(g.y - mid)) g = { p, x: p.x1 + i, y: p.walk[i] };
        }
      }
    }
    if (!g) return false;
    if (f.open) f.chuteT = T;
    Object.assign(f, { state: 'jet', boost: true, goal: g.p, tx: g.x, gy: g.y, open: false, thrown: null });
    return true;
  }

  // two bots on the same line, or within about 220px of each other, is a crowd: the later arrival moves on
  function crowded(f) {
    const i = figs.indexOf(f);
    return figs.some((o, k) => k < i && (o.state === 'walk' || o.state === 'scan') &&
      (o.plat === f.plat || Math.hypot(o.x - f.x, (o.y - f.y) * 1.5) < 220));
  }

  // arrive from above the window by parachute
  function parachute(f) {
    abort(f);
    const g = findGoal(f), W = root.clientWidth, tx = g ? g.x : 40 + Math.random() * (W - 80);
    Object.assign(f, { state: 'chute', goal: g && g.p, tx, gy: g ? g.y : Infinity, x: clamp(tx + (Math.random() - 0.5) * 160, 20, W - 20),
                       y: scrollY - 10, vx: 0, vy: 75, plat: null, chuteT: 0, open: true, openT: -9 });
    return f;
  }

  // ---- following the reader: when its line scrolls away, a bot races to the end of the line and jumps off ----
  const outOfView = f => { const y = f.y - scrollY; return y < 45 || y > innerHeight - 25; };

  function startExit(f, needFar) {
    const g = findGoal(f);
    if (!g || (needFar && !g.far)) return false;
    abort(f);
    const p = f.plat, x2 = p.x1 + p.walk.length - 1;
    Object.assign(f, { state: 'exit', dir: f.x - p.x1 < x2 - f.x ? -1 : 1, goal: g.p, tx: g.x, gy: g.y, pause: 0, say: null });
    const y = f.y - scrollY;
    if (y < -30 || y > innerHeight + 70) launch(f); // already off screen, nobody is watching: skip the run-up
    return true;
  }

  function launch(f) { // off the end of the line: rocket if the new spot is above, parachute if it is below
    Object.assign(f, { state: f.gy < f.y ? 'jet' : 'chute', plat: null, vx: f.dir * 130, vy: -230, open: false, chuteT: 0 });
  }

  function retarget(f) { // the reader kept scrolling mid-flight: pick a new spot, swap parachute and rocket if needed
    if (T < (f.reT || 0)) return;
    f.reT = T + 0.3;
    const sy = f.gy - scrollY;
    if (f.goal && sy > 40 && sy < innerHeight - 30) return;
    const g = findGoal(f);
    if (!g) return;
    Object.assign(f, { goal: g.p, tx: g.x, gy: g.y });
    const up = g.y < f.y + 20;
    if (up && f.state === 'chute') { if (f.open) f.chuteT = T; f.open = false; f.state = 'jet'; }
    else if (!up && f.state === 'jet' && !f.boost) f.state = 'chute';
  }

  function land(f, py) {
    for (const p of plats) {
      if (f.goal && p !== f.goal) continue; // in flight toward a chosen line: pass through the others
      const s = at(p, p.walk, f.x);
      if (s != null && py <= s && f.y >= s) {
        if (f.open) f.chuteT = T;
        if (f.born == null) f.born = T; // its time on the page starts at first touchdown
        if (f.state === 'chute') say(f, verb(), 1.8);
        Object.assign(f, { y: s, plat: p, state: 'walk', vx: 0, pause: 0.6, goal: null, open: false, boost: false });
        return true;
      }
    }
    return false;
  }

  const puffs = []; // rocket smoke
  function tickPuffs(dt) {
    for (let i = puffs.length - 1; i >= 0; i--) {
      const p = puffs[i];
      p.t += dt; p.x += p.vx * dt; p.y += p.vy * dt;
      if (p.t > p.life) { puffs[i] = puffs[puffs.length - 1]; puffs.pop(); }
    }
  }
  function drawPuffs() {
    ctx.fillStyle = '#b8b2a8';
    for (const p of puffs) {
      const k = p.t / p.life;
      ctx.globalAlpha = 0.5 * (1 - k);
      ctx.beginPath(); ctx.arc(p.x - scrollX, p.y - scrollY, 2 + k * 7, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  const say = (f, text, life = 2.2, raw = false) => { f.say = { text, t: T, life, raw }; }; // raw: a quote, not a spinner verb
  const visible = r => { // the part of a box inside the window (a tall picture is only lit where the reader can see it)
    const left = Math.max(r.left, 0), right = Math.min(r.right, innerWidth), top = Math.max(r.top, 0), bottom = Math.min(r.bottom, innerHeight);
    return right > left && bottom > top ? { left, right, top, bottom } : r;
  };
  // what the beam lights: the thing itself, or for a big picture a patch of it near the bot (page px, fixed per scan)
  function target(f, el) {
    const r = visible(el.getBoundingClientRect());
    if (!blurOnly(el) || (r.right - r.left <= 260 && r.bottom - r.top <= 200)) return r;
    if (f.boxFor !== el) {
      const e = eye(f), w = Math.min(260, r.right - r.left), h = Math.min(200, r.bottom - r.top);
      const cx = clamp(e.x - scrollX + f.dir * 90, r.left + w / 2, r.right - w / 2), cy = clamp(e.y - scrollY + 40, r.top + h / 2, r.bottom - h / 2);
      f.boxFor = el; f.box = { l: cx - w / 2 + scrollX, t: cy - h / 2 + scrollY, w, h };
    }
    const b = f.box;
    return { left: b.l - scrollX, right: b.l + b.w - scrollX, top: b.t - scrollY, bottom: b.t + b.h - scrollY };
  }
  // the scanning arm: angle from straight down (+ = forward) that points the near arm at what is being read
  const SHX = 0.6, SHY = -33.4, ARM = 14.8;
  const aimAt = f => {
    const el = f.run && f.run[f.ri]; // the word span, chart bar or picture being read
    if (!el) return f.aim ?? 1.25;
    const r = target(f, el);
    const lx = ((r.left + r.right) / 2 + scrollX - f.x) / (f.dir * S), ly = ((r.top + r.bottom) / 2 + scrollY - f.y) / S;
    return Math.atan2(Math.max(2, lx - SHX), ly - SHY); // never reaching behind its own back
  };
  const hand = f => { // the palm of the outstretched arm, in page px: where the scanning light comes from
    const a = f.aim ?? 1.25, dx = SHX + Math.sin(a) * ARM, dy = SHY + Math.cos(a) * ARM - HIPY, c = Math.cos(f.lean), n = Math.sin(f.lean);
    const x = dx * c - dy * n, y = HIPY + dx * n + dy * c, C = Math.cos(f.tilt), N = Math.sin(f.tilt);
    return { x: f.x + f.dir * S * (x * C - y * N), y: f.y + S * (x * N + y * C) };
  };
  const eye = f => { // the light on the faceplate, in page px (upper body leans about the hip, whole body tilts in the air)
    const dx = 4.3, dy = -40.6 - HIPY, c = Math.cos(f.lean), n = Math.sin(f.lean);
    const x = dx * c - dy * n, y = HIPY + dx * n + dy * c, C = Math.cos(f.tilt), N = Math.sin(f.tilt);
    return { x: f.x + f.dir * S * (x * C - y * N), y: f.y + S * (x * N + y * C) };
  };

  // ease the pose between standing, walking, running and flying
  function settle(f, dt) {
    const st = f.state, k = Math.min(1, dt * 10), moving = st === 'exit' || (st === 'walk' && f.pause <= 0);
    let tilt = 0;
    if (st === 'chute') tilt = f.open ? Math.sin(T * 1.8 + f.blink) * 0.07 : 0;
    else if (st === 'jet') tilt = clamp(f.vx * f.dir * 0.0012, -0.35, 0.35);            // lean into the climb
    else if (st === 'fall' || st === 'held') tilt = clamp(-f.vx * f.dir * 0.0004, -0.5, 0.5);
    f.gait += ((moving ? 1 : 0) - f.gait) * k;
    f.lean += ((st === 'exit' ? 0.24 : moving ? 0.05 : 0) - f.lean) * k;                  // runners lean forward
    f.tilt += (tilt - f.tilt) * k;
  }
  const scanTime = el => isWord(el) ? 0.16 + el.textContent.length * 0.012 : blurOnly(el) ? 0.9 : 0.45;

  // its stay is over, and nobody else is mid-departure (one bot leaves at a time)
  const canLeave = f => f.born != null && T - f.born > f.life && !warp && !figs.some(o => o.state === 'depart' || o.state === 'liftoff');

  function update(f, dt) {
    if (f.state !== 'fall') f.air = 0;
    if (f.state === 'held') {
      if (canLeave(f)) { // time is up while the reader still has hold of it: it breaks free and goes
        abort(f); endDrag();
        Object.assign(f, { state: 'liftoff', vx: 0, vy: 0, trekAt: T + 1.7, warpAt: T + 3.5 });
        say(f, pick(DONE), 1.7, true);
      } else if (drag && T - drag.idle > 10) { // held still for ten seconds: it gets bored and goes back to work
        if (f.run) scanTick(f, dt);
        else if ((f.scanIn -= dt) <= 0 && !startScan(f)) f.scanIn = 1.5;
      }
      return;
    }
    if (f.state === 'warp') { if (T - warp.t0 > (REDUCED ? 0.6 : WARP_T)) endWarp(); return; }
    if (f.state === 'depart') { // says it is done, standing still, then lights the boots with a Star Trek line
      if (T - f.dt0 > 2) { Object.assign(f, { state: 'liftoff', plat: null, vx: 0, vy: 0, trekAt: 0, warpAt: T + 1.9 }); say(f, pick(TREK), 3, true); }
      return;
    }
    if (f.state === 'liftoff') { // a slow hover upward, then the jump (one warp at a time)
      f.vy = f.y - scrollY < 130 ? f.vy * (1 - Math.min(1, dt * 6)) : Math.max(f.vy - 160 * dt, -70); // hover up, but stay in the window
      f.y += f.vy * dt;
      if (f.trekAt && T >= f.trekAt) { f.trekAt = 0; say(f, pick(TREK), 3, true); }
      if (!REDUCED && (f.puffT = (f.puffT || 0) - dt) <= 0 && puffs.length < 200) {
        f.puffT = 0.04;
        puffs.push({ x: f.x + (Math.random() - 0.5) * 6, y: f.y, vx: (Math.random() - 0.5) * 40, vy: 80 + Math.random() * 50, t: 0, life: 0.5 + Math.random() * 0.3 });
      }
      if (T >= f.warpAt && !warp) startWarp(f);
      return;
    }
    if (f.state === 'chute') { // slow descent, steering toward the chosen spot
      const py = f.y;
      if (f.goal && f.y > f.gy + 40) f.goal = null; // missed it
      retarget(f);
      if (f.state === 'jet') return;
      const side = f.goal && Math.abs(f.tx - f.x) > 40 && f.gy - f.y < 90; // still off to one side: glide, don't sink
      const term = f.y < scrollY - 260 ? 1100 : side ? 14 : 75;            // far above the window: dive, then open up
      f.vy = f.vy > term ? Math.max(term, f.vy - 2600 * dt) : Math.min(term, f.vy + G * dt);
      if (!f.open && f.vy > 0 && f.vy < 400) { f.open = true; f.openT = T; }
      const want = clamp((f.tx - f.x) * 1.6, -170, 170);
      f.vx += (want - f.vx) * Math.min(1, dt * 3);
      if (Math.abs(f.tx - f.x) > 8) f.dir = f.tx > f.x ? 1 : -1;
      f.x += f.vx * dt; f.y += f.vy * dt;
      if (land(f, py)) return;
      // below the window or the page with nothing under it: boots on
      if ((f.y > scrollY + innerHeight - 10 || f.y > root.scrollHeight) && !rescue(f) && f.y > root.scrollHeight + 100) parachute(f);
      return;
    }
    if (f.state === 'jet') { // rocket booster: climb to just above the chosen spot, then cut the engine
      retarget(f);
      if (f.state === 'chute') return;
      const dx = f.tx - f.x, dy = f.gy - 46 - f.y, d = Math.hypot(dx, dy) || 1;
      const sp = f.y > scrollY + innerHeight + 80 ? 1300 : Math.min(f.boost ? 480 : 300, 60 + d * 2.2); // out of sight below: hurry
      const k = Math.min(1, dt * 5);
      f.vx += (dx / d * sp - f.vx) * k; f.vy += (dy / d * sp - f.vy) * k;
      if (Math.abs(dx) > 8) f.dir = dx > 0 ? 1 : -1;
      f.x += f.vx * dt; f.y += f.vy * dt;
      if (!REDUCED && (f.puffT = (f.puffT || 0) - dt) <= 0 && puffs.length < 200) {
        f.puffT = 0.035;
        puffs.push({ x: f.x + (Math.random() - 0.5) * 6, y: f.y, vx: -f.vx * 0.2 + (Math.random() - 0.5) * 30,
                     vy: 70 + Math.random() * 50, t: 0, life: 0.45 + Math.random() * 0.35 });
      }
      if (d < 10) Object.assign(f, { state: 'fall', vx: 0, vy: 0, goal: null });
      return;
    }
    if (f.state === 'exit') { // full speed to the end of the line, straight over the gaps between words
      const p = f.plat, end = f.dir < 0 ? p.x1 + 2 : p.x1 + p.walk.length - 3;
      f.x += f.dir * 170 * dt; f.roll += 170 * dt;
      const y = at(p, p.walk, f.x);
      if (y != null) f.y = y;
      if ((end - f.x) * f.dir <= 0) launch(f);
      return;
    }
    if (f.state === 'fall') {
      const py = f.y, W = root.clientWidth;
      f.vy = Math.min(f.vy + G * dt, 900); f.vx *= 1 - 0.6 * dt;
      f.x += f.vx * dt; f.y += f.vy * dt;
      if (f.x < 8 || f.x > W - 8) { f.x = clamp(f.x, 8, W - 8); f.vx *= -0.5; }
      if (f.thrown) { // flung by the reader: tumble for a moment, then light the boots and fly to another part of the page
        if (T < f.thrown.t) return;
        if (rescue(f, f.thrown)) return;
        f.thrown = null;
      }
      if (land(f, py)) return;
      f.air += dt; // a short drop onto the line below is fine; anything longer, or out of the window, and the boots come on
      if ((f.air > 0.45 || f.y > scrollY + innerHeight - 10 || f.y > root.scrollHeight) && rescue(f)) return;
      if (f.y > root.scrollHeight + 100) parachute(f);
      return;
    }
    if (at(f.plat, f.plat.walk, f.x) == null) { // somebody ate the word it was standing on
      abort(f); Object.assign(f, { state: 'fall', plat: null, vx: 0, vy: 0 }); say(f, verb());
      return;
    }
    if (outOfView(f) && startExit(f)) return; // the reader scrolled on: follow them
    if (T > (f.crowdT || 0)) { f.crowdT = T + 1; if (crowded(f) && startExit(f, true)) return; } // keep to separate parts of the page
    if (canLeave(f)) { // scanned enough: it says so, then it is off to explore the rest of the internet
      abort(f);
      Object.assign(f, { state: 'depart', dt0: T, pause: 0 });
      say(f, pick(DONE), 2, true);
      return;
    }
    if (f.state === 'scan') return scanTick(f, dt);
    if (f.pause > 0) { f.pause -= dt; return; }
    if ((f.scanIn -= dt) <= 0) { if (!startScan(f)) f.scanIn = 1.5; return; }
    if (Math.random() < dt * 0.04) { f.pause = 1 + Math.random() * 1.5; if (Math.random() < 0.35) say(f, verb()); return; }
    const nx = f.x + f.dir * f.speed * dt, ny = at(f.plat, f.plat.walk, nx);
    if (ny == null) {
      if (Math.random() < 0.65) { f.dir *= -1; f.pause = 0.3; }
      else { f.state = 'fall'; f.plat = null; f.vx = f.dir * f.speed * 1.4; f.vy = -120; }
      return;
    }
    if (f.y - ny > 7) { f.dir *= -1; return; }
    f.x = nx; f.y = ny; f.roll += f.speed * dt;
  }

  // ---------- 3. scanning: pick a run of nearby words (or a chart bar, or a picture), sweep a beam over it ----------
  function pickRun(f) {
    const e = eye(f), ex = e.x - scrollX, ey = e.y - scrollY, cands = [];
    const nearBlock = b => !(b.bottom < ey - 480 || b.top > ey + 480 || b.bottom < 0 || b.top > innerHeight);
    const inReach = r => {
      if (r.width < 2 || r.bottom < 0 || r.top > innerHeight) return false;
      const cx = (r.left + r.right) / 2, cy = (r.top + r.bottom) / 2, d = Math.hypot(cx - ex, cy - ey);
      return d > 40 && d < 420 && cy > ey - 120;
    };
    const mediaInReach = r => { // a picture is judged by its nearest point: a bot can stand on (or inside) a tall one
      if (r.width < 24 || r.height < 24 || r.bottom < 0 || r.top > innerHeight) return false;
      const nx = clamp(ex, r.left, r.right), ny = clamp(ey, r.top, r.bottom);
      return Math.hypot(nx - ex, ny - ey) < 420 && ny > ey - 120;
    };
    const range = document.createRange();
    for (const b of textBlocks) {
      if (!nearBlock(b.getBoundingClientRect())) continue;
      const words = [], w = document.createTreeWalker(b, NodeFilter.SHOW_TEXT, { acceptNode: acceptText });
      while (w.nextNode()) {
        const n = w.currentNode, re = /\S+\s*/g;
        let m;
        while ((m = re.exec(n.data))) words.push({ n, s: m.index, e: m.index + m[0].length, t: m.index + m[0].trimEnd().length });
      }
      words.forEach((wd, i) => { range.setStart(wd.n, wd.s); range.setEnd(wd.n, wd.t); if (inReach(range.getBoundingClientRect())) cands.push({ words, i }); });
    }
    for (const g of groups) {
      if (!nearBlock(g.block.getBoundingClientRect())) continue;
      g.items.forEach((el, i) => { if (!busy.has(el) && (blurOnly(el) ? mediaInReach : inReach)(el.getBoundingClientRect())) cands.push({ g, i }); });
    }
    if (!cands.length) return null;
    const c = pick(cands);
    if (c.words) return wrapRun(c.words.slice(c.i, c.i + ((3 + Math.random() * 4) | 0)));
    const first = c.g.items[c.i], run = [], k = blurOnly(first) ? 1 : 2 + Math.random() * 2;
    for (let i = c.i; i < c.g.items.length && run.length < k; i++) if (!busy.has(c.g.items[i])) run.push(c.g.items[i]);
    return run;
  }

  function startScan(f) {
    const run = pickRun(f);
    if (!run || !run.length) return false;
    run.forEach(el => busy.add(el));
    Object.assign(f, { state: f.state === 'held' ? 'held' : 'scan', run, ri: 0, st: 0, boxFor: null });
    say(f, pick(WORK), 2.2);
    return true;
  }

  function scanTick(f, dt) {
    const el = f.run[f.ri], r = target(f, el), cx = (r.left + r.right) / 2 + scrollX;
    if (Math.abs(cx - f.x) > 4) f.dir = cx > f.x ? 1 : -1;
    if ((f.st += dt) < scanTime(el)) return;
    hit(el, f); f.ri++; f.st = 0;
    if (f.ri < f.run.length) return;
    if (f.state === 'scan') f.state = 'walk';
    f.run = null; f.pause = 0.3; f.scanIn = 1.2 + Math.random() * 2.3;
    if (Math.random() < 0.4) say(f, verb());
  }

  function abort(f) { // stop mid-scan: the words it never reached are free again
    if (!f.run) return;
    for (let i = f.ri; i < f.run.length; i++) if (!fx.has(f.run[i])) { busy.delete(f.run[i]); if (isWord(f.run[i])) unwrap(f.run[i]); }
    f.run = null;
    if (f.state === 'scan') f.state = 'walk';
  }

  function hit(el, f) { // the scan lands: the thing either dissolves into the bot, or goes blurry for a while
    const word = isWord(el);
    if (!blurOnly(el) && gone.length < 28 && Math.random() < (word ? 0.45 : 0.5)) {
      if (!REDUCED) emit(el, f);
      el.classList.add('cb-gone');
      gone.push({ el, ...pageRect(el) });
      fx.set(el, { kind: 'gone', until: T + 6 + Math.random() * 5 });
    } else {
      el.classList.add('cb-blur');
      fx.set(el, { kind: 'blur', until: T + 3 + Math.random() * 3, flip: T + 0.5 });
    }
  }

  function tickFx() {
    for (const [el, e] of fx) {
      if (T >= e.until) {
        fx.delete(el); busy.delete(el);
        if (e.kind === 'gone') {
          const i = gone.findIndex(g => g.el === el);
          if (i >= 0) gone.splice(i, 1);
          el.classList.remove('cb-gone'); el.classList.add('cb-regen');
          setTimeout(() => { el.classList.remove('cb-regen'); if (isWord(el)) unwrap(el); }, 1500);
        } else { el.classList.remove('cb-blur'); if (isWord(el)) setTimeout(() => unwrap(el), 400); }
      } else if (e.kind === 'blur' && !REDUCED && T >= e.flip) { // blur comes and goes
        el.classList.toggle('cb-blur'); e.flip = T + 0.2 + Math.random() * 0.8;
      }
    }
  }

  // the element's own ink, sampled into particles that stream into the bot's eye
  function emit(el, f) {
    const r = el.getBoundingClientRect(), cs = getComputedStyle(el);
    const w = Math.ceil(r.width), h = Math.ceil(r.height);
    if (w < 1 || h < 1 || w > 4000 || h > 2000) return;
    oc.width = w; oc.height = h; ox.clearRect(0, 0, w, h); ox.fillStyle = '#000';
    let color;
    if (isWord(el)) {
      ox.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      if ('letterSpacing' in ox) ox.letterSpacing = cs.letterSpacing === 'normal' ? '0px' : cs.letterSpacing;
      const m = ox.measureText('Hg'), fs = parseFloat(cs.fontSize) || 16;
      const a = m.fontBoundingBoxAscent || fs * 0.9, d = m.fontBoundingBoxDescent || fs * 0.25;
      const t = cs.textTransform === 'uppercase' ? el.textContent.toUpperCase() : el.textContent;
      ox.textBaseline = 'alphabetic';
      ox.fillText(t, 0, (h - (a + d)) / 2 + a);
      if ('letterSpacing' in ox) ox.letterSpacing = '0px';
      color = cs.color;
    } else {
      ox.fillRect(0, 0, w, h);
      color = rgbOf(cs.backgroundColor)[3] ? cs.backgroundColor : INK;
    }
    const d = ox.getImageData(0, 0, w, h).data, step = h > 40 ? 3 : 2, pts = [];
    for (let y = 0; y < h; y += step) for (let x = 0; x < w; x += step) if (d[(y * w + x) * 4 + 3] > 120) pts.push(x, y);
    const n = pts.length / 2, keep = Math.min(n, 240), stride = n / keep;
    for (let k = 0; k < keep && parts.length < 5000; k++) {
      const i = ((k * stride) | 0) * 2, x = r.left + scrollX + pts[i], y = r.top + scrollY + pts[i + 1];
      parts.push({ x0: x, y0: y, x, y, cx: x + (Math.random() - 0.5) * 40, cy: y - 20 - Math.random() * 40,
                   t: -(pts[i] / w) * 0.35 - Math.random() * 0.15, dur: 0.7 + Math.random() * 0.6, k: 0, f, color });
    }
  }

  function tickParts(dt) {
    for (let i = parts.length - 1; i >= 0; i--) {
      const p = parts[i];
      if ((p.t += dt) < 0) continue;
      p.k = Math.min(1, p.t / p.dur);
      if (p.k >= 1) { parts[i] = parts[parts.length - 1]; parts.pop(); continue; }
      const e = hand(p.f), u = p.k * p.k, v = 1 - u; // quadratic bezier, accelerating into the palm
      p.x = v * v * p.x0 + 2 * v * u * p.cx + u * u * e.x;
      p.y = v * v * p.y0 + 2 * v * u * p.cy + u * u * e.y;
    }
  }

  // ---------- 4. drawing ----------
  // drawing helpers: every part is drawn twice, first as a paper-coloured halo so the bot
  // stays readable on top of dark letters, then for real
  let halo = false;
  const path = pts => { ctx.beginPath(); pts.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)); };
  const seg = (a, b, w, color) => { path([a, b]); ctx.lineWidth = w; ctx.strokeStyle = color; ctx.stroke(); };
  function limb(a, b, w, color) { // a capsule: shell colour with a thin dark outline
    if (halo) return seg(a, b, w + 1.3 + HALO, PAPER);
    seg(a, b, w + 1.3, INK); seg(a, b, w, color);
  }
  function plate(color) { // fill + outline the current path
    if (halo) { ctx.strokeStyle = PAPER; ctx.lineWidth = HALO + 0.65; ctx.stroke(); return; }
    ctx.fillStyle = color; ctx.fill(); ctx.strokeStyle = INK; ctx.lineWidth = 0.65; ctx.stroke();
  }
  function joint(x, y, r) { if (halo) return; ctx.fillStyle = INK; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); }
  function rrect(x, y, w, h, r) { // roundRect is missing before Safari 16 / Firefox 112
    ctx.beginPath();
    if (ctx.roundRect) { ctx.roundRect(x, y, w, h, r); return; }
    ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }

  function ik(ax, ay, tx, ty, l1, l2, bend) { // two-bone IK: [jointX, jointY, endX, endY]
    const dx = tx - ax, dy = ty - ay, d = clamp(Math.hypot(dx, dy), 0.01, l1 + l2 - 0.01);
    const a = Math.atan2(dx, dy) + bend * Math.acos(clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1));
    const jx = ax + Math.sin(a) * l1, jy = ay + Math.cos(a) * l1, bx = tx - jx, by = ty - jy, bl = Math.hypot(bx, by) || 1;
    return [jx, jy, jx + bx / bl * l2, jy + by / bl * l2];
  }

  // A slim humanoid, side view. Local units, facing +x, soles on y = 0, about 7.5 heads tall.
  function drawBot(f) {
    const st = f.state, scanning = !!f.run && (st === 'scan' || st === 'held'), grounded = (st === 'walk' || st === 'scan' || st === 'exit' || st === 'depart') && !!f.plat;
    const flying = st === 'jet' || st === 'liftoff' || st === 'warp';
    const run = st === 'exit', g = f.gait, red = `rgb(${AI})`, TAU = Math.PI * 2;
    const groundAt = lx => { // height of the real ink under a foot, in local units
      if (!grounded) return 0;
      const x = f.x + f.dir * lx * S, w = at(f.plat, f.plat.walk, x);
      return w == null ? 0 : (clamp(at(f.plat, f.plat.ink, x) ?? w, w - 3, w + 4) - f.y) / S;
    };
    if (scanning) { const want = aimAt(f); f.aim = f.aim == null ? want : f.aim + (want - f.aim) * 0.25; }
    const L = run ? 13 : 8.5, D = L * S / 0.6; // stride length; D px of travel per full gait cycle
    const legs = [], arms = [];
    for (let i = 0; i < 2; i++) { // 0 = near side, 1 = far side
      const c = ((f.roll / D + i * 0.5) % 1 + 1) % 1;
      let fx, lift = 0;
      if (c < 0.6) fx = L / 2 - (c / 0.6) * L;                                  // stance: planted, sliding back under the body
      else { const u = (c - 0.6) / 0.4; fx = -L / 2 + u * L; lift = Math.sin(Math.PI * u) * (run ? 5 : 2.6); } // swing
      const swing = fx / (L / 2);
      let ax, ay, a, b; // ankle target; arm angle from straight down (+ = forward) and elbow bend
      if (grounded) {
        const stand = i ? -1.6 : 1.8;
        fx = stand + (fx - stand) * g;
        ax = fx - 0.8; ay = groundAt(fx) - lift * g - 1.8;
        a = 0.06 - swing * (run ? 0.95 : 0.42) * g; b = 0.22 + (run ? 1.25 : 0.12) * g + Math.max(0, a) * 0.3;
      } else if (flying) { ax = i ? -0.9 : 0.6; ay = -1.2; a = i ? -0.32 : 0.36; b = 0.1; } // boots together, arms out for balance
      else if (st === 'chute') { ax = i ? -1.8 : 1.6; ay = -2.2 - i; a = (i ? -1 : 1) * (Math.PI - 0.25); b = 0; }  // hands on the risers
      else { // falling or held by the scruff: limbs loose, trailing the motion
        const tr = clamp(-f.vx * 0.006, -5, 5);
        ax = (i ? -2.4 : 2.6) + tr; ay = i ? -1.6 : -3.4;
        a = st === 'held' ? (i ? -0.25 : 0.3) + tr * 0.05 : (i ? -1 : 1) * 2.5; b = 0.35;
      }
      if (scanning && i === 0) { a = f.aim; b = 0; } // near arm held out straight, palm toward what it is reading
      const bob = grounded ? Math.abs(Math.sin(c * TAU)) * 0.5 * g : 0;
      legs.push({ hip: [0, HIPY + bob], k: ik(0, HIPY + bob, ax, ay, 10.2, 9.8, 1) });
      const sh = [0.6, -33.4], el = [sh[0] + Math.sin(a) * 7.6, sh[1] + Math.cos(a) * 7.6];
      arms.push({ sh, el, hand: [el[0] + Math.sin(a + b) * 7.2, el[1] + Math.cos(a + b) * 7.2] });
    }
    const leaned = fn => { ctx.save(); ctx.translate(0, HIPY); ctx.rotate(f.lean); ctx.translate(0, -HIPY); fn(); ctx.restore(); };
    const leg = (l, color) => {
      const [kx, ky, ex, ey] = l.k;
      limb(l.hip, [kx, ky], 3.4, color); limb([kx, ky], [ex, ey], 2.7, color); joint(kx, ky, 1.6);
      path([[ex - 1.5, ey + 1.8], [ex + 4.3, ey + 1.8], [ex + 3.9, ey + 0.5], [ex + 1.3, ey - 1.1], [ex - 1.4, ey - 1.1]]); ctx.closePath();
      plate(INK); // boot
    };
    const arm = (m, color) => {
      limb(m.sh, m.el, 2.6, color); limb(m.el, m.hand, 2.2, color); joint(m.el[0], m.el[1], 1.35);
      if (halo) return;
      ctx.fillStyle = INK; ctx.beginPath(); ctx.arc(m.hand[0], m.hand[1], 1.5, 0, TAU); ctx.fill(); // hand
      if (scanning && m === arms[0]) { // the palm emitter, lit while it reads (soft discs instead of shadowBlur)
        const [hx, hy] = m.hand, rr = 1.25 + 0.25 * Math.sin(T * 14);
        ctx.fillStyle = `rgba(${AI},.15)`; ctx.beginPath(); ctx.arc(hx, hy, rr + 3.2, 0, TAU); ctx.fill();
        ctx.fillStyle = `rgba(${AI},.3)`; ctx.beginPath(); ctx.arc(hx, hy, rr + 1.4, 0, TAU); ctx.fill();
        ctx.fillStyle = red; ctx.beginPath(); ctx.arc(hx, hy, rr, 0, TAU); ctx.fill();
        ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(hx, hy, 0.5, 0, TAU); ctx.fill();
      }
    };
    const torso = () => {
      path([[-2.4, -22.6], [2.6, -22.6], [2.9, -18.6], [-2.5, -18.6]]); ctx.closePath(); plate(INK);          // pelvis
      path([[-2.2, -22.4], [2.4, -22.4], [2.7, -26], [4.1, -31.2], [2.6, -35.3], [-2, -35.3], [-3.3, -30.5], [-2.7, -25]]);
      ctx.closePath(); plate(SHELL);                                                                          // chest shell
      if (!halo) { seg([-2.4, -27.2], [2.9, -26.6], 0.5, INK); seg([0.4, -35.3], [0.9, -37.4], 2.2, INK); }   // waist seam, neck
      ctx.beginPath(); ctx.ellipse(1.1, -40.4, 3.1, 3.6, 0, 0, TAU); plate(SHELL);                            // head
      if (halo) return;
      ctx.fillStyle = INK; ctx.beginPath(); ctx.ellipse(2.25, -40.3, 2.2, 3, 0, 0, TAU); ctx.fill();          // blank black faceplate
      joint(0.6, -33.4, 2);
    };
    ctx.save();
    ctx.translate(f.x - scrollX, f.y - scrollY); ctx.scale(f.dir * S, S); ctx.rotate(f.tilt);
    if (flying) { // boot thrusters
      const len = 20 + Math.random() * 9, j = (Math.random() - 0.5) * 2.5;
      ctx.save(); // glow from a wider translucent flame underneath (shadowBlur is slow to paint on phones)
      ctx.fillStyle = `rgba(${AI},.22)`; path([[-5.5, 0.5], [6.5, 0.5], [0.5 + j, 0.5 + len * 1.15]]); ctx.fill();
      ctx.fillStyle = red; path([[-3, 0.5], [4, 0.5], [0.5 + j, 0.5 + len]]); ctx.fill();
      ctx.fillStyle = '#ffd9a0'; path([[-1.2, 0.5], [2.3, 0.5], [0.5 + j * 0.5, 0.5 + len * 0.55]]); ctx.fill();
      ctx.restore();
    }
    for (halo of [true, false]) {
      leaned(() => arm(arms[1], SHADE));
      leg(legs[1], SHADE);
      leaned(torso);
      leg(legs[0], SHELL);
      if (!halo) joint(0, HIPY, 2.1);
      leaned(() => arm(arms[0], SHELL));
    }
    leaned(() => { // the only feature on the face: a thin red light (the scanning light comes from the palm)
      const pulse = 0.55 + 0.35 * Math.sin(T * 2.2 + f.blink);
      path([[2.6, -41.2], [4.2, -40.7]]); // glow: two soft wide strokes under the thin light
      ctx.strokeStyle = `rgba(${AI},${0.12 * pulse})`; ctx.lineWidth = 3.5; ctx.stroke();
      ctx.strokeStyle = `rgba(${AI},${0.25 * pulse})`; ctx.lineWidth = 2; ctx.stroke();
      ctx.strokeStyle = `rgba(255,45,85,${pulse})`; ctx.lineWidth = 0.8; ctx.stroke();
      ctx.fillStyle = `rgba(${AI},${0.4 + 0.4 * pulse})`; ctx.fillRect(2.4, -31, 0.9, 0.9); // chest status light
    });
    ctx.restore();
    const k = st === 'chute' && f.open ? 0 : f.chuteT ? (T - f.chuteT) / 0.6 : 1; // canopy folds away after landing
    if (k < 1) drawCanopy(f, f.x - scrollX, f.y - scrollY - 47 * S, k, k ? 1 : clamp((T - f.openT) / 0.25, 0.25, 1));
  }

  function drawCanopy(f, hx, headY, k, grow) { // grow: 0..1 while it snaps open
    const cx = hx + Math.sin(T * 1.8 + f.blink) * 4, cy = headY - 26 + k * 16;
    const rx = 27 * (1 - 0.4 * k) * grow, ry = 16 * (1 - 0.6 * k) * grow, w3 = rx * 2 / 3;
    ctx.save();
    ctx.globalAlpha = 1 - k; ctx.strokeStyle = INK;
    if (k === 0) { // risers down to the raised hands
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (const s of [-1, 1]) { ctx.moveTo(cx + s * rx, cy); ctx.lineTo(hx + s * 3.6 * S, headY); }
      ctx.stroke();
    }
    const dome = new Path2D();
    dome.ellipse(cx, cy, rx, ry, 0, Math.PI, 0);
    for (let i = 2; i >= 0; i--) dome.ellipse(cx - rx + w3 * (i + 0.5), cy, w3 / 2, 3.5, 0, 0, Math.PI); // scalloped hem
    dome.closePath();
    ctx.strokeStyle = PAPER; ctx.lineWidth = 3; ctx.stroke(dome);
    ctx.fillStyle = INK; ctx.fill(dome); // a dark canopy with one red panel
    ctx.fillStyle = `rgb(${AI})`;
    ctx.beginPath(); ctx.ellipse(cx, cy, rx * 0.22, ry, 0, Math.PI, 0); ctx.closePath(); ctx.fill();
    ctx.restore();
  }

  // ---- warp: a small black hole opens in the margin, the bot boosts into it, the hole closes. The page stays readable. ----
  const WARP_T = 2.1;
  function startWarp(f) {
    const x = f.x - scrollX, y = f.y - scrollY - 24 * S;
    const col = document.querySelector(SEL.column), m = col ? col.getBoundingClientRect() : { left: 0, right: innerWidth };
    const side = x < innerWidth / 2 ? 1 : -1; // the far side, so it gets a run-up across the page
    const room = side > 0 ? innerWidth - m.right : m.left;
    const narrow = room < 110; // phones: no real margin, so a smaller hole near the top corner
    const hx = side > 0 ? Math.min(innerWidth - (narrow ? 34 : 46), m.right + 64) : Math.max(narrow ? 34 : 46, m.left - 64);
    const specks = [];
    for (let i = 0; i < 26; i++) specks.push({ a: Math.random() * Math.PI * 2, r: 30 + Math.random() * 46, s: Math.random() });
    warp = { f, t0: T, x, y, hx, hy: narrow ? clamp(Math.min(y - 120, innerHeight * 0.22), 60, innerHeight - 60) : clamp(y - 70, 70, innerHeight - 70),
             sc: narrow ? 0.7 : 1, specks };
    f.state = 'warp'; f.say = null; f.dir = side;
  }

  function endWarp() {
    const i = figs.indexOf(warp.f);
    if (i >= 0) figs.splice(i, 1);
    warp = null;
  }

  function drawWarp() {
    const w = warp, f = w.f, t = T - w.t0, Z = w.sc;
    if (REDUCED) { // no hole, no flight: the bot just fades away
      ctx.globalAlpha = clamp(1 - t / 0.6, 0, 1); drawBot(f); ctx.globalAlpha = 1;
      return;
    }
    const ease = v => v * v * (3 - 2 * v);
    const open = ease(clamp(t / 0.45, 0, 1)) * (1 - ease(clamp((t - 1.65) / 0.4, 0, 1))); // 0..1..0
    const p = clamp((t - 0.5) / 0.85, 0, 1), e = p * p * p;                              // the bot's run into the hole
    const gulp = clamp((t - 1.33) / 0.3, 0, 1), R = 24 * Z * open * (1 + 0.25 * Math.sin(gulp * Math.PI));
    const hx = w.hx, hy = w.hy;
    if (open > 0.01) {
      const g = ctx.createRadialGradient(hx, hy, R * 0.9, hx, hy, R * 3.2); // the dent it makes in the page
      g.addColorStop(0, `rgba(12,10,20,${0.5 * open})`); g.addColorStop(0.35, `rgba(${AI},${0.16 * open})`); g.addColorStop(1, 'rgba(12,10,20,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(hx, hy, R * 3.2, 0, Math.PI * 2); ctx.fill();
      ctx.lineCap = 'round';
      for (const k of w.specks) { // debris spiralling in
        const life = (t * (0.5 + k.s * 0.5) + k.s) % 1, r = R + (k.r - 24) * Z * (1 - life) * open, a = k.a + t * (3 + 60 / (r + 8));
        ctx.strokeStyle = `rgba(${k.s > 0.7 ? AI : inkRGB},${open * (0.25 + 0.6 * life)})`; ctx.lineWidth = 0.8 + k.s;
        ctx.beginPath(); ctx.arc(hx, hy, r, a, a + 0.25 + 0.5 * life); ctx.stroke();
      }
      ctx.fillStyle = '#07070c'; ctx.beginPath(); ctx.arc(hx, hy, R, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = `rgba(${AI},${0.9 * open})`; ctx.lineWidth = 1.6; // the bright rim, brighter on the side that spins toward you
      ctx.beginPath(); ctx.arc(hx, hy, R + 1.5, t * 5, t * 5 + Math.PI * 1.3); ctx.stroke();
      ctx.strokeStyle = `rgba(255,255,255,${0.8 * open})`; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(hx, hy, R + 1.5, t * 5 + 0.2, t * 5 + 1.1); ctx.stroke();
    }
    const bx = w.x + (hx - w.x) * e, by = w.y + (hy - w.y) * e, sc = 1 - 0.96 * clamp((e - 0.45) / 0.55, 0, 1);
    if (p > 0 && p < 1) { // the streak it leaves behind
      const tx = w.x + (hx - w.x) * e * 0.55, ty = w.y + (hy - w.y) * e * 0.55;
      const g = ctx.createLinearGradient(tx, ty, bx, by);
      g.addColorStop(0, `rgba(${AI},0)`); g.addColorStop(1, `rgba(${AI},${0.7 * Math.min(1, p * 3)})`);
      ctx.strokeStyle = g; ctx.lineWidth = 1 + 3 * sc;
      ctx.beginPath(); ctx.moveTo(tx, ty); ctx.lineTo(bx, by); ctx.stroke();
    }
    if (p < 1) {
      ctx.save();
      ctx.translate(bx, by); ctx.rotate(f.dir * 0.75 * Math.min(1, p * 2.5)); // leaning hard into it
      ctx.scale(sc * (1 + 0.5 * e), sc); // stretched a little as it goes in
      ctx.translate(-(f.x - scrollX), -(f.y - scrollY - 24 * S));
      drawBot(f);
      ctx.restore();
    }
    if (gulp > 0 && gulp < 1) { // a ripple as the hole swallows it
      ctx.strokeStyle = `rgba(${AI},${0.8 * (1 - gulp)})`; ctx.lineWidth = 2 * (1 - gulp) + 0.4;
      ctx.beginPath(); ctx.arc(hx, hy, (24 + gulp * 46) * Z, 0, Math.PI * 2); ctx.stroke();
    }
  }

  function hull(P) {
    P.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]), lo = [], up = [];
    for (const p of P) { while (lo.length > 1 && cr(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
    for (let i = P.length - 1; i >= 0; i--) { const p = P[i]; while (up.length > 1 && cr(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p); }
    lo.pop(); up.pop();
    return lo.concat(up);
  }

  function drawBeam(f) {
    const el = f.run && f.run[f.ri];
    if (!el) return;
    const r = target(f, el), e = hand(f), ex = e.x - scrollX, ey = e.y - scrollY;
    const L = r.left - 2, R = r.right + 2, Tp = r.top - 1, B = r.bottom + 1;
    const g = ctx.createLinearGradient(ex, ey, (L + R) / 2, (Tp + B) / 2);
    g.addColorStop(0, `rgba(${AI},.45)`); g.addColorStop(1, `rgba(${AI},.08)`);
    ctx.fillStyle = g; ctx.beginPath();
    hull([[ex, ey], [L, Tp], [R, Tp], [R, B], [L, B]]).forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = `rgba(${AI},.10)`; ctx.fillRect(L, Tp, R - L, B - Tp);
    const x = L + (R - L) * Math.min(1, f.st / scanTime(el)); // the scan line sweeping across
    ctx.strokeStyle = `rgba(${AI},.9)`; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(x, Tp - 3); ctx.lineTo(x, B + 3); ctx.stroke();
  }

  function drawParts() {
    for (const p of parts) {
      const k = p.k;
      ctx.globalAlpha = 1 - k ** 4;
      ctx.fillStyle = k > 0.45 ? `rgb(${AI})` : p.color;
      const s = 1.9 - k;
      ctx.fillRect(p.x - scrollX, p.y - scrollY, s, s);
    }
    ctx.globalAlpha = 1;
  }

  function drawSay(f) {
    if (!f.say || f.state === 'chute' || f.state === 'jet' || f.state === 'exit') return; // silent in transit
    const age = T - f.say.t;
    if (age > f.say.life) { f.say = null; return; }
    ctx.font = `11px ${MONO}`;
    const raw = f.say.raw, glyph = SPIN[Math.floor((T + f.blink) * 9) % SPIN.length], text = raw ? f.say.text : f.say.text + '…';
    const gw = raw ? 0 : ctx.measureText('✻ ').width, w = gw + ctx.measureText(text).width + 12, h = 18, bx = f.x - scrollX;
    const x = clamp(bx - w / 2, 4, Math.max(4, innerWidth - w - 4)), y = f.y - scrollY - TOP - h - 4;
    ctx.globalAlpha = clamp((f.say.life - age) / 0.3, 0, 1);
    ctx.fillStyle = PAPER; ctx.strokeStyle = INK; ctx.lineWidth = 1;
    rrect(x, y, w, h, 5); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(bx - 4, y + h - 0.5); ctx.lineTo(bx, y + h + 5); ctx.lineTo(bx + 4, y + h - 0.5); ctx.fill();
    ctx.beginPath(); ctx.moveTo(bx - 4, y + h); ctx.lineTo(bx, y + h + 5); ctx.lineTo(bx + 4, y + h); ctx.stroke();
    ctx.textBaseline = 'middle';
    if (!raw) { ctx.fillStyle = '#c15f3c'; ctx.fillText(glyph, x + 6, y + h / 2 + 0.5); }
    ctx.fillStyle = INK; ctx.fillText(text, x + 6 + gw, y + h / 2 + 0.5);
    ctx.globalAlpha = 1;
  }

  function drawSurfaces() {
    for (const [key, color, dash] of [['ink', 'rgba(228,87,46,.85)', []], ['walk', 'rgba(43,108,176,.9)', [4, 3]]]) {
      ctx.strokeStyle = color; ctx.lineWidth = 1.2; ctx.setLineDash(dash); ctx.beginPath();
      for (const p of plats) {
        let pen = false;
        p[key].forEach((y, i) => {
          if (y == null || holed(p, p.x1 + i)) { pen = false; return; }
          const X = p.x1 + i - scrollX, Y = y - scrollY;
          pen ? ctx.lineTo(X, Y) : ctx.moveTo(X, Y); pen = true;
        });
      }
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }

  // the canvas is sized in px from the live viewport (100vh is the *large* viewport on mobile)
  let cw = 0, ch = 0, cdpr = 0;
  function resize() {
    const dpr = Math.min(devicePixelRatio || 1, 2), w = innerWidth, h = innerHeight;
    if (w === cw && h === ch && dpr === cdpr) return;
    cw = w; ch = h; cdpr = dpr;
    cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
    cv.style.width = w + 'px'; cv.style.height = h + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  // ---------- the loop: runs while there is something to show, sleeps in hidden tabs, ends for good once both bots have gone ----------
  let last = 0, raf = 0, done = false, pending = 2, frozen = false;
  function frame(t) {
    raf = 0;
    try { step(t); } catch (err) { if (window.console) console.warn('crawlers: off', err); finishAllSafe(); }
  }
  function step(t) {
    const dt = frozen ? 0 : Math.min(0.033, (t - last) / 1000 || 0); last = t; T += dt;
    ensureSurfaces(false);
    for (const f of figs) { update(f, dt); settle(f, dt); }
    tickFx(); tickParts(dt); tickPuffs(dt);

    ctx.clearRect(0, 0, cw, ch);
    if (debug) drawSurfaces();
    ctx.lineCap = ctx.lineJoin = 'round';
    for (const f of figs) if (f.state === 'scan' || (f.state === 'held' && f.run)) drawBeam(f);
    drawParts(); drawPuffs();
    for (const f of figs) if (f.state !== 'warp') drawBot(f);
    for (const f of figs) drawSay(f);
    if (warp) drawWarp();
    if (!pending && !figs.length && !fx.size && !parts.length && !puffs.length) return finishAll();
    wake();
  }
  function wake() { if (!raf && !done && !document.hidden) raf = requestAnimationFrame(frame); }
  function finishAll() { // the page is clean again (or something broke): drop everything
    done = true;
    for (const el of fx.keys()) el.classList.remove('cb-gone', 'cb-blur');
    for (const f of figs) if (f.run) f.run.forEach(el => busy.delete(el));
    document.querySelectorAll('.cb-w').forEach(unwrap);
    for (const g of groups) for (const el of g.items) { el.classList.remove('cb-fx', 'cb-regen'); if (!el.classList.length) el.removeAttribute('class'); }
    ctx.clearRect(0, 0, cw, ch);
    cv.remove();
    root.classList.remove('cb-can-grab', 'cb-grabbing');
    removeEventListener('resize', onResize);
    if (ro) ro.disconnect();
    if (mo) mo.disconnect();
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { if (raf) cancelAnimationFrame(raf); raf = 0; } else { last = 0; wake(); }
  });

  // ---------- 5. grab by the scruff, drag, release to throw ----------
  let drag = null, noClickUntil = 0;
  function hitBot(px, py, wide) {
    const hw = wide ? 24 : 13, pad = wide ? 14 : 0;
    for (let i = figs.length - 1; i >= 0; i--) {
      const f = figs[i];
      if (f.state !== 'warp' && Math.abs(px - f.x) < hw && py > f.y - TOP - pad && py < f.y + 6 + pad) return f;
    }
    return null;
  }
  const pageXY = e => [e.clientX + scrollX, e.clientY + scrollY];
  addEventListener('pointerdown', e => {
    if (done || drag || !e.isPrimary || e.button !== 0) return;
    const [px, py] = pageXY(e), f = hitBot(px, py, e.pointerType !== 'mouse');
    if (!f) return;
    e.preventDefault();
    try { root.setPointerCapture(e.pointerId); } catch (_) { /* keeps working without capture */ }
    abort(f);
    drag = { f, id: e.pointerId, idle: T, ax: px, ay: py, s: [[px, py, e.timeStamp]] };
    f.born = T; f.scanIn = 0; // any handling restarts its stay on the page
    Object.assign(f, { state: 'held', plat: null, goal: null, open: false, thrown: null, boost: false, vx: 0, vy: 0, pause: 0, x: px, y: py + NECK });
    say(f, verb());
    root.classList.add('cb-grabbing');
    wake();
  });
  addEventListener('pointermove', e => {
    if (done) return;
    const [px, py] = pageXY(e);
    if (!drag) { if (e.pointerType === 'mouse') root.classList.toggle('cb-can-grab', !!hitBot(px, py)); return; }
    if (e.pointerId !== drag.id) return;
    const f = drag.f, s = drag.s;
    s.push([px, py, e.timeStamp]);
    while (s.length > 2 && e.timeStamp - s[0][2] > 100) s.shift();
    f.x = px; f.y = py + NECK;
    if (Math.hypot(px - drag.ax, py - drag.ay) > 4) { // a real move (not finger jitter) interrupts its reading and restarts its stay
      abort(f); drag.idle = f.born = T; drag.ax = px; drag.ay = py;
    }
    const a = s[0], dts = (e.timeStamp - a[2]) / 1000;
    if (dts > 0) { f.vx = (px - a[0]) / dts; f.vy = (py - a[1]) / dts; }
  });
  function letGo(e) {
    if (!drag || e.pointerId !== drag.id) return;
    abort(drag.f); // a scan started while it was held ends when it is let go
    const [px, py] = pageXY(e), f = drag.f, a = drag.s[0], dts = (e.timeStamp - a[2]) / 1000;
    if (e.type === 'pointerup' && dts > 0 && dts < 0.15) { f.vx = clamp((px - a[0]) / dts, -1600, 1600); f.vy = clamp((py - a[1]) / dts, -1600, 1600); }
    else { f.vx = 0; f.vy = 0; }
    if (Math.hypot(f.vx, f.vy) > 500) say(f, verb());
    f.state = 'fall'; f.thrown = { x: f.x, y: f.y, t: T + 0.35 };
    f.born = T; // being handled buys it a fresh stay on the page, counted from when it is let go
    endDrag();
  }
  function endDrag() { // also used when a held bot's time runs out and it breaks free
    if (!drag) return;
    const id = drag.id;
    drag = null;
    root.classList.remove('cb-grabbing');
    noClickUntil = performance.now() + 400; // letting go over a link must not follow it
    try { if (root.hasPointerCapture && root.hasPointerCapture(id)) root.releasePointerCapture(id); } catch (_) { /* already released */ }
  }
  addEventListener('contextmenu', e => { if (drag) e.preventDefault(); }, true); // a long press on a held bot is not a right-click
  addEventListener('pointerup', letGo);
  addEventListener('pointercancel', letGo);
  addEventListener('lostpointercapture', e => { if (drag && e.pointerId === drag.id) letGo(e); });
  addEventListener('click', e => { if (performance.now() < noClickUntil) { e.preventDefault(); e.stopPropagation(); } }, true);
  // a finger that lands on a bot grabs it instead of scrolling; anywhere else the page scrolls as usual
  addEventListener('touchstart', e => {
    if (done || e.touches.length !== 1) return;
    const t = e.touches[0];
    if (hitBot(t.clientX + scrollX, t.clientY + scrollY, true)) e.preventDefault();
  }, { passive: false });
  addEventListener('touchmove', e => { if (drag && e.cancelable) e.preventDefault(); }, { passive: false });

  // width changes (rotation, window resize, zoom) re-measure; height-only changes (mobile URL bar) only resize the canvas
  let rt = 0, lastW = innerWidth;
  function onResize() {
    resize();
    if (innerWidth === lastW) return;
    lastW = innerWidth; dirty = true;
    clearTimeout(rt); rt = setTimeout(rescan, 150);
  }
  addEventListener('resize', onResize);
  // content that changes height after load (pictures, web fonts, charts) moves the lines: measure again
  let ro = null, mo = null, lastH = 0;
  if (window.ResizeObserver) {
    const main = document.querySelector('main') || body;
    lastH = main.offsetHeight;
    ro = new ResizeObserver(() => {
      const h = main.offsetHeight;
      if (Math.abs(h - lastH) < 2) return;
      lastH = h; clearTimeout(rt); rt = setTimeout(rescan, 200);
    });
    ro.observe(main);
    // a picture loading late, or a tab in a figure showing another panel, can change a box without moving the page
    const sizes = new Map();
    mo = new ResizeObserver(es => {
      let moved = false;
      for (const e of es) {
        const r = e.target.getBoundingClientRect(), was = sizes.get(e.target);
        sizes.set(e.target, [r.width, r.height]);
        if (was && (Math.abs(was[0] - r.width) >= 2 || Math.abs(was[1] - r.height) >= 2)) moved = true;
      }
      if (moved) { clearTimeout(rt); rt = setTimeout(rescan, 200); }
    });
    for (const el of media) mo.observe(el);
  }

  if (debug) window.__crawlersDebug = { // #debug only: a read-only window for tests
    get figs() { return figs.map(f => ({ state: f.state, x: f.x, y: f.y, plat: !!f.plat })); },
    get plats() { return plats.map(p => ({ text: !!p.text, land: !!p.land, x1: p.x1, y0: p.y0, y1: p.y1, n: p.walk.length, tag: p.el.tagName })); },
    get T() { return T; }, get done() { return done; }, get measureMs() { return measureMs; }, get measureMax() { return measureMax; },
    get measured() { return surfEls.filter(s => s.plats).length; }, get total() { return surfEls.length; },
    get running() { return !!raf; }, freeze: on => { frozen = !!on; }, gone: () => gone.length, fx: () => fx.size,
  };

  const ready = document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve();
  ready.catch(() => {}).then(() => {
    try {
      resize(); ensureSurfaces(true);
      // just two crawlers, parachuting in a few seconds apart
      parachute(spawn()); pending = 1;
      setTimeout(() => { if (!done) { parachute(spawn()); pending = 0; wake(); } }, 4000);
      wake();
    } catch (err) { if (window.console) console.warn('crawlers: off', err); finishAllSafe(); }
  });
  function finishAllSafe() { try { finishAll(); } catch (_) { /* nothing left to undo */ } }
  }
})();
