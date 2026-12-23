/* Matching and routing for the Trader Joe's route sorter.
   Pure functions: loaded by sort.cjs and test.cjs through require(). */
(function (root) {
  "use strict";

  // ---------------------------------------------------------------- words

  const STOP = new Set(["of", "the", "and", "for", "with", "some", "tj", "tjs", "trader", "joe", "joes", "from", "in", "or", "a", "an", "any", "kind", "type", "our", "more", "please", "pls", "get", "need", "if", "they", "have", "it", "them", "is", "are", "good", "ones", "one", "that", "like", "we", "i", "you", "me", "extra", "maybe", "please", "something", "whatever"]);
  // Words that describe a quantity or a quality. They help a match but are never required.
  const SOFT = new Set(["organic", "fresh", "large", "small", "big", "medium", "lb", "lbs", "pound", "oz", "ounce", "gallon", "gal", "quart", "pint", "bag", "box", "can", "jar", "bottle", "pack", "package", "bunch", "carton", "dozen", "loaf", "head", "container", "tub", "stick", "piece", "ripe", "regular", "plain", "whole", "half", "each", "couple", "few", "two", "three", "four", "five", "six", "frozen"]);
  // Ways people write things that the shelf labels spell differently.
  const ALIASES = [
    [/\bhalf\s*(?:and|&|n)\s*half\b/g, "halfandhalf"],
    [/\boat\s+milk\b/g, "oatmilk"],
    [/\b(?:skim|non-fat|fat[- ]free)\b/g, "nonfat"],
    [/\btp\b/g, "toilet paper"],
    [/\bseltzers?\b/g, "sparkling water"],
    [/\boj\b/g, "orange juice"],
    [/\bevoo\b/g, "extra virgin olive oil"],
    [/\bpb\b/g, "peanut butter"],
    [/\bscallions?\b/g, "green onions"],
    [/\bmac\s*(?:and|&|n)\s*cheese\b/g, "macaroni cheese"],
    [/\bcold cuts\b/g, "deli meat"],
    [/\bveggies\b/g, "vegetables"],
    [/\bparm\b/g, "parmesan"],
    [/\bmozz\b/g, "mozzarella"],
    [/\bzucchinis?\b/g, "zucchini"],
  ];

  const NO_STEM = new Set(["greens", "hummus", "asparagus", "couscous", "molasses", "swiss", "citrus", "lentils", "oats"]);
  function stem(w) {
    if (NO_STEM.has(w)) return w;
    if (w.length > 4 && w.endsWith("ies")) return w.slice(0, -3) + "y";
    if (w.length > 4 && w.endsWith("oes")) return w.slice(0, -2);
    if (w.length > 4 && /(ch|sh|x|ss)es$/.test(w)) return w.slice(0, -2);
    if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss")) return w.slice(0, -1);
    return w;
  }

  function tokens(s) {
    s = s.toLowerCase();
    for (const [re, to] of ALIASES) s = s.replace(re, to);
    return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .replace(/['’]/g, "").replace(/[^a-z0-9]+/g, " ").trim().split(" ")
      .filter(Boolean).map(stem);
  }

  // ---------------------------------------------------------------- the list

  /* Split pasted text into list lines. One item per line; a line with commas holds several. */
  function parseList(text) {
    const out = [];
    for (const line of String(text).split(/\r?\n/)) {
      const flat = line.replace(/\([^)]*\)/g, m => m.replace(/[,;]/g, " "));
      const parts = flat.split((flat.match(/,/g) || []).length > 1 ? /[,;]/ : /;/);
      for (let part of parts) {
        part = part.replace(/^\s*(?:[-*•–·▢☐✓]+|\[[ xX]?\]|\d+[.)](?=\s))\s*/, "").trim();
        if (part && /[a-z]/i.test(part)) out.push(part);
      }
    }
    return out;
  }

  /* The words to search for in one list line, without the amount. */
  function queryOf(line) {
    let s = line.toLowerCase().replace(/\([^)]*\)/g, " ");
    s = s.replace(/^\s*\d+(?:[.,/]\d+)?\s*(?:x\b|×)?/, " ").replace(/(?:\bx|×)\s*\d+\s*$/, " ").replace(/[-:]\s*\d+\s*$/, " ");
    const all = tokens(s).filter(t => !STOP.has(t) && !/^\d+$/.test(t));
    let need = all.filter(t => !SOFT.has(t));
    let soft = all.filter(t => SOFT.has(t));
    if (!need.length) { need = soft; soft = []; }
    return { need, soft, frozen: all.includes("frozen") };
  }

  // ---------------------------------------------------------------- matching

  const KIND_SCORE = { 0: 1.0, 3: 1.0, 1: 0.8, 2: 0.5, 4: -0.3, 5: 0.6, "-1": -1.5 };
  const SEC_NOISE = new Set(["cooler", "shelving", "rack", "island", "endcap", "area", "wall", "not", "filmed", "close", "up", "above", "front", "window", "floor", "display", "centre", "table", "crate", "peg", "seasonal", "holiday", "new", "item", "shelf", "stable"]);

  // Everyday words for a section that its name on the map does not use.
  const SEC_WORDS = {
    "Seafood, pork": "fish shrimp",
    "Fresh chicken": "chicken",
    "Bagged salad": "greens lettuce arugula kale",
    "Fresh vegetable": "veggies vegetables mushrooms herbs",
    "Centre produce": "fruit produce potatoes",
    "Dairy cooler": "cream creamer",
    "Cheese cooler": "cheeses",
    "Beef cooler": "steak",
    "Snack wall": "chips snacks crackers popcorn",
    "Nuts & trail": "almonds cashews",
    "Refrigerated juice": "juices smoothie",
    "Flower Market": "flowers bouquet",
    "Sliced bread": "bread wraps",
    "Fresh pasta": "tofu",
    "Baking": "flour sugar",
  };

  function createMatcher(items, secs) {
    // items: [name, sec, note, kind, inStock]. Section names join as kind 5.
    const cands = [];
    const add = (name, sec, note, kind, inStock) => {
      const main = tokens(name.replace(/\([^)]*\)/g, " ")).filter(t => !STOP.has(t));
      const extra = tokens((name.match(/\([^)]*\)/g) || []).join(" "));
      cands.push({ name, sec, note, kind, inStock, main, extra, set: new Set(main.concat(extra)) });
    };
    items.forEach(i => { if (!i[0].includes("…")) add(i[0], i[1], i[2], i[3], i[4]); });   // "…" marks a label the camera only half read
    // How often a word is the last word of a mapped product, and of one the map does not cover.
    const headOn = new Map(), headOff = new Map();
    cands.forEach(c => { const h = c.main[c.main.length - 1], m = c.sec >= 0 ? headOn : headOff; if (h) m.set(h, (m.get(h) || 0) + 1); });
    secs.forEach((name, i) => {
      const more = Object.keys(SEC_WORDS).filter(k => name.startsWith(k)).map(k => SEC_WORDS[k]).join(" ");
      const main = tokens(name + " " + more).filter(t => !STOP.has(t) && !SEC_NOISE.has(t));
      cands.push({ name, sec: i, note: "", kind: 5, inStock: 1, main, extra: [], set: new Set(main), isSec: true });
    });
    const frozenSec = secs.map(s => s.startsWith("Frozen"));

    const byToken = new Map();
    cands.forEach((c, i) => c.set.forEach(t => { if (!byToken.has(t)) byToken.set(t, []); byToken.get(t).push(i); }));

    function score(c, q) {
      const hit = q.need.filter(t => c.set.has(t)).length;
      if (!hit || !q.need.some(t => c.main.includes(t))) return null;
      const cover = hit / q.need.length;
      const wanted = new Set(q.need.concat(q.soft));
      const last = c.main[c.main.length - 1], first = c.main[0];
      let s = cover * 4 + (KIND_SCORE[c.kind] || 0);
      if (c.isSec) s += cover === 1 ? 2.2 : 0;
      else {
        if (wanted.has(last)) s += 2;
        if (wanted.has(first)) s += 1.2;
        const spare = c.main.filter(t => !wanted.has(t)).length;
        if (!spare && cover === 1) s += 1;
        s -= Math.min(2.5, 0.35 * spare);
      }
      s += 0.4 * q.soft.filter(t => t !== "frozen" && c.set.has(t)).length;
      if (!c.inStock) s -= 0.3;
      if (c.sec >= 0) {
        if (q.frozen) s += frozenSec[c.sec] ? 2 : -1;
        else if (frozenSec[c.sec] && c.extra.includes("frozen")) s -= 0.6;
      }
      return { c, s, cover };
    }

    function match(line) {
      const q = queryOf(line);
      const none = { line, sec: -1, name: "", note: "", kind: -2, alts: [] };
      if (!q.need.length) return none;
      const pool = new Set();
      q.need.forEach(t => (byToken.get(t) || []).forEach(i => pool.add(i)));
      let scored = [];
      pool.forEach(i => { const r = score(cands[i], q); if (r) scored.push(r); });
      if (!scored.length) return none;
      const full = scored.filter(r => r.cover === 1);
      const head = q.need[q.need.length - 1];
      const off = scored.filter(r => r.c.sec < 0 && r.cover === 1).sort((a, b) => b.s - a.s)[0];
      const notMapped = { line, sec: -1, name: off ? off.c.name : "", note: "", kind: -1, alts: [] };
      // A whole kind of product the walkthrough never filmed (coffee, paper goods).
      if (q.need.length === 1 && (headOff.get(head) || 0) >= 3 && (headOff.get(head) || 0) > 3 * (headOn.get(head) || 0)) return notMapped;
      if (full.some(r => r.c.sec >= 0)) scored = full;
      else scored = scored.filter(r => r.c.sec >= 0 && r.cover >= 0.6 && r.c.main.includes(head));
      if (!scored.length) return off ? notMapped : none;
      scored.sort((a, b) => b.s - a.s || a.c.name.length - b.c.name.length);

      // Let nearby candidates vote, so a generic word lands where most of its products are.
      const best = scored[0].s, floor = best - 1.5;
      const votes = new Map();
      const mapped = scored.filter(r => r.c.sec >= 0);
      mapped.slice(0, 12).forEach(r => { if (r.s >= floor) votes.set(r.c.sec, (votes.get(r.c.sec) || 0) + ((r.s - floor) + 0.25) * (r.c.kind === 4 ? 0.4 : 1)); });
      let pick = scored[0];
      if (mapped.length) {
        let top = -1, topV = -1;
        votes.forEach((v, sec) => { if (v > topV) { topV = v; top = sec; } });
        const exact = mapped[0].s === best && mapped[0].c.main.every(t => q.need.includes(t) || q.soft.includes(t));
        pick = exact || top < 0 ? mapped[0] : mapped.find(r => r.c.sec === top);
      }
      const alts = [], seen = new Set();
      for (const r of scored) {
        const key = r.c.sec + "|" + r.c.name;
        if (r.c.sec < 0 || seen.has(key)) continue;
        seen.add(key);
        alts.push({ name: r.c.name, sec: r.c.sec, note: r.c.note, kind: r.c.kind });
        if (alts.length >= 6) break;
      }
      const c = pick.c;
      const wanted = new Set(q.need.concat(q.soft));
      const spare = c.main.filter(t => !wanted.has(t)).length;
      const unsure = pick.cover < 1 || (!c.isSec && ((!wanted.has(c.main[0]) && !wanted.has(c.main[c.main.length - 1])) || (c.kind === 4 && spare >= 3)));
      return { line, sec: c.sec, name: c.name, note: c.note, kind: c.kind, inStock: c.inStock, partial: pick.cover < 1, unsure, alts };
    }

    /* One list line can name two things ("broth & rice"). Split it when the whole line
       matches nothing well and each half matches something. */
    function matchLine(line) {
      const whole = match(line);
      const parts = line.replace(/\([^)]*\)/g, " ").split(/\s+(?:&|and|\+)\s+|\s*,\s*/i).map(p => p.trim()).filter(Boolean);
      if (parts.length < 2 || (whole.sec >= 0 && !whole.partial)) return [whole];
      const lead = /^\s*frozen\b/i.test(parts[0]) ? "frozen " : "";
      const each = parts.map((p, i) => match(i ? lead + p : p));
      return each.every(r => r.sec >= 0) ? each : [whole];
    }
    return { match, matchLine };
  }

  // ---------------------------------------------------------------- floor grid

  const CELL = 5;

  function inPoly(pts, x, y) {
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i], [xj, yj] = pts[j];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }

  function createRouter(store) {
    const [vx, vy, vw, vh] = store.viewBox;
    const cols = Math.ceil(vw / CELL), rows = Math.ceil(vh / CELL);
    const open = new Uint8Array(cols * rows);
    const fx = store.fixtures.map(f => {
      const a = f.rot * Math.PI / 180;
      return Object.assign({ cos: Math.cos(a), sin: Math.sin(a) }, f);
    });
    const inFixture = (f, x, y, pad) => {
      const dx = x - f.x, dy = y - f.y;
      const lx = dx * f.cos + dy * f.sin, ly = -dx * f.sin + dy * f.cos;
      return Math.abs(lx) <= f.w / 2 + pad && Math.abs(ly) <= f.h / 2 + pad;
    };
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const x = vx + (c + 0.5) * CELL, y = vy + (r + 0.5) * CELL;
      if (!inPoly(store.wall, x, y) || inPoly(store.off, x, y)) continue;
      if (fx.some(f => inFixture(f, x, y, 1.5))) continue;
      open[r * cols + c] = 1;
    }
    const cellOf = (x, y) => {
      const c0 = Math.floor((x - vx) / CELL), r0 = Math.floor((y - vy) / CELL);
      for (let rad = 0; rad <= 8; rad++) {
        let bestI = -1, bestD = Infinity;
        for (let r = r0 - rad; r <= r0 + rad; r++) for (let c = c0 - rad; c <= c0 + rad; c++) {
          if (r < 0 || c < 0 || r >= rows || c >= cols || !open[r * cols + c]) continue;
          const d = (r - r0) * (r - r0) + (c - c0) * (c - c0);
          if (d < bestD) { bestD = d; bestI = r * cols + c; }
        }
        if (bestI >= 0) return bestI;
      }
      return -1;
    };
    const xyOf = i => [vx + (i % cols + 0.5) * CELL, vy + (Math.floor(i / cols) + 0.5) * CELL];

    // Where you stand to reach a fixture: the middle of each long side that faces open floor.
    function accessCells(f) {
      const out = [];
      for (const side of [1, -1]) {
        const d = f.h / 2 + 9;
        const x = f.x - f.sin * d * side, y = f.y + f.cos * d * side;
        const c0 = Math.floor((x - vx) / CELL), r0 = Math.floor((y - vy) / CELL);
        if (r0 >= 0 && c0 >= 0 && r0 < rows && c0 < cols && open[r0 * cols + c0]) out.push(r0 * cols + c0);
      }
      if (!out.length) { const i = cellOf(f.x, f.y); if (i >= 0) out.push(i); }
      return out;
    }

    // One stop per section: the fixture nearest the middle of that section's fixtures.
    const secFixture = store.secs.map((_, s) => {
      const fs = fx.filter(f => f.sec === s);
      if (!fs.length) return null;
      let sw = 0, cx = 0, cy = 0;
      fs.forEach(f => { const a = f.w * f.h; sw += a; cx += f.x * a; cy += f.y * a; });
      cx /= sw; cy /= sw;
      return fs.reduce((b, f) => Math.hypot(f.x - cx, f.y - cy) < Math.hypot(b.x - cx, b.y - cy) ? f : b);
    });

    const N8 = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];
    function dijkstra(src) {
      const dist = new Float64Array(cols * rows).fill(Infinity), prev = new Int32Array(cols * rows).fill(-1);
      const heap = [[0, src]]; dist[src] = 0;
      const push = e => { let i = heap.push(e) - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
      const pop = () => {
        const top = heap[0], last = heap.pop();
        if (heap.length) { heap[0] = last; let i = 0; for (;;) { let m = i; const l = 2 * i + 1, r = l + 1; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } }
        return top;
      };
      while (heap.length) {
        const [d, u] = pop();
        if (d > dist[u]) continue;
        const uc = u % cols, ur = (u - uc) / cols;
        for (const [dc, dr, w] of N8) {
          const c = uc + dc, r = ur + dr;
          if (c < 0 || r < 0 || c >= cols || r >= rows) continue;
          const v = r * cols + c;
          if (!open[v]) continue;
          if (dc && dr && (!open[ur * cols + c] || !open[r * cols + uc])) continue; // no cutting corners
          const nd = d + w;
          if (nd < dist[v]) { dist[v] = nd; prev[v] = u; push([nd, v]); }
        }
      }
      return { dist, prev };
    }

    function clear(a, b) {
      const [x0, y0] = xyOf(a), [x1, y1] = xyOf(b);
      const n = Math.ceil(Math.hypot(x1 - x0, y1 - y0) / (CELL / 2));
      for (let i = 1; i < n; i++) {
        const x = x0 + (x1 - x0) * i / n, y = y0 + (y1 - y0) * i / n;
        for (const [ox, oy] of [[0, 0], [3, 0], [-3, 0], [0, 3], [0, -3]]) {
          const c = Math.floor((x + ox - vx) / CELL), r = Math.floor((y + oy - vy) / CELL);
          if (c < 0 || r < 0 || c >= cols || r >= rows || !open[r * cols + c]) return false;
        }
      }
      return true;
    }
    function straighten(path) {
      // Keep only the cells where the walk turns, then drop every turn that a straight line can skip.
      const cells = path.filter((c, i) => i === 0 || i === path.length - 1 || path[i + 1] - c !== c - path[i - 1]);
      const out = [cells[0]];
      let i = 0;
      while (i < cells.length - 1) {
        let j = cells.length - 1;
        while (j > i + 1 && !clear(cells[i], cells[j])) j--;
        out.push(cells[j]); i = j;
      }
      return out;
    }

    /* Order the sections for the shortest walk from the entrance to the registers.
       Returns the visiting order, the walked line for each leg, and the length in metres. */
    function route(secList) {
      const stops = [...new Set(secList)].filter(s => secFixture[s]);
      const nodes = [{ cells: [cellOf(...store.entrance)] }]
        .concat(stops.map(s => ({ sec: s, cells: accessCells(secFixture[s]) })))
        .concat([{ cells: [cellOf(...store.checkout)] }]);
      const n = nodes.length, END = n - 1;
      const fields = nodes.map(nd => nd.cells.map(dijkstra));
      const D = [], via = [];
      for (let i = 0; i < n; i++) {
        D.push(new Float64Array(n)); via.push([]);
        for (let j = 0; j < n; j++) {
          let best = Infinity, bi = 0, bj = 0;
          fields[i].forEach((f, a) => nodes[j].cells.forEach((cell, b) => { if (f.dist[cell] < best) { best = f.dist[cell]; bi = a; bj = b; } }));
          D[i][j] = i === j ? 0 : best; via[i].push([bi, bj]);
        }
      }
      const m = stops.length;
      let order = [];
      if (m && m <= 15) {
        // Exact: best cost to have visited a set of stops and be standing at one of them.
        const full = 1 << m, cost = new Float64Array(full * m).fill(Infinity), from = new Int8Array(full * m).fill(-1);
        for (let j = 0; j < m; j++) cost[(1 << j) * m + j] = D[0][j + 1];
        for (let mask = 1; mask < full; mask++) for (let j = 0; j < m; j++) {
          const cj = cost[mask * m + j];
          if (!(mask & (1 << j)) || cj === Infinity) continue;
          for (let k = 0; k < m; k++) {
            if (mask & (1 << k)) continue;
            const nm = mask | (1 << k), v = cj + D[j + 1][k + 1];
            if (v < cost[nm * m + k]) { cost[nm * m + k] = v; from[nm * m + k] = j; }
          }
        }
        let bestJ = 0, best = Infinity;
        for (let j = 0; j < m; j++) { const v = cost[(full - 1) * m + j] + D[j + 1][END]; if (v < best) { best = v; bestJ = j; } }
        for (let mask = full - 1, j = bestJ; j >= 0;) { order.unshift(j + 1); const p = from[mask * m + j]; mask ^= 1 << j; j = p; }
      } else if (m) {
        // Too many stops to try every order: start with nearest-next, then improve until nothing helps.
        const left = new Set(stops.map((_, i) => i + 1));
        let at = 0;
        while (left.size) { let b = -1; left.forEach(j => { if (b < 0 || D[at][j] < D[at][b]) b = j; }); order.push(b); left.delete(b); at = b; }
        const len = o => { let t = D[0][o[0]]; for (let i = 1; i < o.length; i++) t += D[o[i - 1]][o[i]]; return t + D[o[o.length - 1]][END]; };
        const improve = o => {
          let cur = len(o), better = true;
          while (better) {
            better = false;
            for (let i = 0; i < m; i++) for (let j = i + 1; j < m; j++) {       // reverse a stretch
              const t = o.slice(0, i).concat(o.slice(i, j + 1).reverse(), o.slice(j + 1)), l = len(t);
              if (l < cur - 1e-9) { o = t; cur = l; better = true; }
            }
            for (let size = 1; size <= 3; size++) for (let i = 0; i + size <= m; i++) {   // move a run of 1 to 3 stops
              const rest = o.slice(0, i).concat(o.slice(i + size)), run = o.slice(i, i + size);
              for (let j = 0; j <= rest.length; j++) for (const r of size > 1 ? [run, run.slice().reverse()] : [run]) {
                const t = rest.slice(0, j).concat(r, rest.slice(j)), l = len(t);
                if (l < cur - 1e-9) { o = t; cur = l; better = true; }
              }
            }
          }
          return [o, cur];
        };
        let [bestO, bestL] = improve(order);
        // Shake the best order and improve again, for a fixed number of tries (same list, same answer).
        let seed = 12345;
        const rnd = k => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % k; };
        const until = Date.now() + 350;
        for (let tries = 0; tries < 60 && Date.now() < until; tries++) {
          const cut = [rnd(m + 1), rnd(m + 1), rnd(m + 1)].sort((x, y) => x - y);
          const shaken = bestO.slice(0, cut[0]).concat(bestO.slice(cut[1], cut[2]), bestO.slice(cut[0], cut[1]), bestO.slice(cut[2]));
          const [o, l] = improve(shaken);
          if (l < bestL - 1e-9) { bestO = o; bestL = l; }
        }
        order = bestO;
      }
      const seq = [0].concat(order, [END]);
      const legs = [];
      let total = 0;
      for (let i = 1; i < seq.length; i++) {
        const a = seq[i - 1], b = seq[i], [ai, bi] = via[a][b];
        const f = fields[a][ai], target = nodes[b].cells[bi];
        const cells = [];
        for (let c = target; c >= 0; c = f.prev[c]) cells.unshift(c);
        legs.push(straighten(cells).map(xyOf));
        total += D[a][b];
      }
      return {
        order: order.map(i => nodes[i].sec),
        legs,
        meters: total * CELL / 20,          // the plan draws 200 units to 10 m
        fixtureOf: s => secFixture[s],
        skipped: [...new Set(secList)].filter(s => !secFixture[s]),
      };
    }
    return { route, secFixture };
  }

  const TJ = { parseList, queryOf, createMatcher, createRouter, tokens };
  if (typeof module !== "undefined" && module.exports) module.exports = TJ; else root.TJ = TJ;
})(typeof self !== "undefined" ? self : this);
