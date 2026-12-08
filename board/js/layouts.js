// Layouts: where every node sits in each view (tx, ty, tz targets), plus the decorative dust cloud and the
// world-space captions that go with it. Pure math with no DOM, so the tests can run it. Exposes window.NeuralLayouts.
//
// The dust is thousands of non-interactive points. Every layout writes exactly `count` of them, so the renderer can
// morph one cloud into the next point by point.
(() => {
  const TAU = Math.PI * 2;
  const GOLDEN = 2.399963229728653;
  const BEAD_HUBS = new Set(['hub:skill', 'hub:hook']); // branch kinds still weight sectors in the other layouts
  const APP_HUBS = new Set(['hub:mod', 'hub:mcp', 'hub:agent', 'hub:model']);
  const WHITE = '#fff1e0', RING = '#ff8a3d', BLUE = '#3aa0ff';

  // Small seeded PRNG (mulberry32) so every layout looks the same on every load.
  function rng(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const gauss = (rand) => Math.sqrt(-2 * Math.log(rand() + 1e-9)) * Math.cos(TAU * rand());
  const wrap = (a) => ((a % TAU) + TAU) % TAU;

  // ---------- structure ----------
  // Branch anchors are public `project` nodes and legacy `hub` nodes. Groups follow structure edges
  // (and stable node ids), not the display-only `project` label which may be shared across repos.
  function isBranchAnchor(n) {
    return n && (n.type === 'hub' || n.type === 'project');
  }
  function prepare(nodes, links) {
    const parent = new Map(), kids = new Map(nodes.map((n) => [n.id, []]));
    for (const l of links) {
      if (l.kind !== 'structure' || parent.has(l.target.id)) continue;
      parent.set(l.target.id, l.source);
      kids.get(l.source.id).push(l.target);
    }
    for (const list of kids.values()) list.sort((a, b) => a.type.localeCompare(b.type) || a.label.localeCompare(b.label));

    const core = nodes.find((n) => n.type === 'core') || null;
    const sections = nodes.filter((n) => n.type === 'section');
    const hubs = nodes.filter(isBranchAnchor);
    const seen = new Set([...(core ? [core.id] : []), ...sections.map((n) => n.id), ...hubs.map((n) => n.id)]);
    const depth = new Map();
    const walk = (n, d, out) => {
      for (const c of kids.get(n.id) || []) {
        if (seen.has(c.id) || isBranchAnchor(c)) continue;
        seen.add(c.id); depth.set(c.id, d); out.push(c);
        walk(c, d + 1, out);
      }
    };
    const branches = hubs.map((hub) => {
      const items = [];
      walk(hub, 1, items);
      const kind = BEAD_HUBS.has(hub.id) ? 'bead' : APP_HUBS.has(hub.id) ? 'app' : 'inner';
      return { hub, items, kind, color: hub.color, a0: 0, a1: 0, w: 0 };
    });
    // Global skills (and other non-anchor nodes) hang from core as their own lane/wedge.
    const orphans = nodes.filter((n) => !seen.has(n.id) && !isBranchAnchor(n));
    if (orphans.length) {
      for (const n of orphans) depth.set(n.id, 1);
      branches.push({
        hub: null,
        items: orphans,
        kind: 'inner',
        color: orphans.find((n) => n.color)?.color || WHITE,
        a0: 0,
        a1: 0,
        w: 0,
      });
    }

    // Angular sectors, weighted by the square root of size so one big branch doesn't swallow the circle. Only active
    // items count: parked or unused ones (like the model catalog's fillers) fill a sector without widening it.
    const sectorize = (list) => {
      const size = (b) => b.items.filter((n) => n.active !== false).length;
      const total = list.reduce((s, b) => s + (b.w = (2 + Math.sqrt(size(b) + 1) * 2) * (b.kind === "app" ? 0.4 : 1)), 0);
      let a = -Math.PI / 2;
      for (const b of list) { b.a0 = a; a += (b.w / total) * TAU; b.a1 = a; }
    };
    sectorize(branches);

    const palette = [WHITE, RING, BLUE];
    const colorIndex = (hex) => {
      let i = palette.indexOf(hex);
      if (i < 0) { palette.push(hex); i = palette.length - 1; }
      return i;
    };
    for (const b of branches) colorIndex(b.color);
    const branchOf = new Map();
    for (const b of branches) { if (b.hub) branchOf.set(b.hub.id, b); for (const n of b.items) branchOf.set(n.id, b); }

    const R = 240 + Math.sqrt(nodes.length) * 14;
    return { nodes, core, sections, branches, depth, palette, colorIndex, branchOf, sectorize, R };
  }

  // ---------- dust writer ----------
  function makeDust(count) {
    return { pos: new Float32Array(count * 3), col: new Uint8Array(count), lvl: new Uint8Array(count), n: 0, count };
  }
  function put(d, x, y, z, col, lvl) {
    if (d.n >= d.count) return false;
    const i = d.n++;
    d.pos[i * 3] = x; d.pos[i * 3 + 1] = y; d.pos[i * 3 + 2] = z;
    d.col[i] = col; d.lvl[i] = lvl;
    return true;
  }
  const budget = (d, share) => Math.min(d.count - d.n, Math.round(d.count * share));

  // Rotate a point in the ring plane (y = 0) about the x axis.
  function tiltX(x, y, z, t, out) {
    const c = Math.cos(t), s = Math.sin(t);
    out[0] = x; out[1] = y * c - z * s; out[2] = y * s + z * c;
    return out;
  }
  const at = (n, x, y, z) => { n.tx = x; n.ty = y; n.tz = z; };
  // Branch whose sector holds angle `a`. Sectors in `list` are contiguous, starting at list[0].a0.
  const sectorOf = (list, a) => {
    if (!list.length) return null;
    const base = list[0].a0, w = wrap(a - base);
    for (const b of list) if (w < b.a1 - base) return b;
    return list[list.length - 1];
  };
  function fibSphere(list, r, cx = 0, cy = 0, cz = 0) {
    list.forEach((n, i) => {
      const y = list.length === 1 ? 0 : 1 - ((i + 0.5) / list.length) * 2;
      const q = Math.sqrt(1 - y * y), th = i * GOLDEN;
      at(n, cx + Math.cos(th) * q * r, cy + y * r, cz + Math.sin(th) * q * r);
    });
  }
  function circle(list, r, start = -Math.PI / 2, span = TAU) {
    list.forEach((n, i) => {
      const a = start + ((i + 0.5) / list.length) * span;
      at(n, Math.cos(a) * r, Math.sin(a) * r, 0);
    });
  }

  // ---------- shared by orb and rings: item dots dealt into wedges, hubs on one ring ----------
  // `pts` are lattice points with an angle `a` (radians from `base`). They are sorted by angle and dealt to the
  // branches in order, so each branch owns a wedge (its a0/a1 are set to match, for the dust colors) and sub-folders
  // stay next to their contents. `place(node, point)` writes the target.
  const BASE = -Math.PI / 2;
  function dealWedges(list, pts, place) {
    pts.sort((p, q) => p.a - q.a);
    const N = pts.length;
    let k = 0, prevEnd = 0;
    for (const b of list) {
      const first = k;
      for (const n of b.items) place(n, pts[k++]);
      const lastA = k > first ? pts[k - 1].a : prevEnd, firstA = k > first ? pts[first].a : prevEnd;
      b.a0 = BASE + (first === 0 ? 0 : (prevEnd + firstA) / 2);
      b.a1 = BASE + (k >= N ? TAU : (lastA + pts[k].a) / 2);
      prevEnd = lastA;
    }
    for (let i = 1; i < list.length; i++) list[i].a0 = list[i - 1].a1; // contiguous even when a branch is empty
  }
  // Angles for the hubs: evenly spaced in wedge order, the whole ring turned so each hub sits as close to its wedge as it can.
  function hubAngles(hubs) {
    const even = hubs.map((_, i) => ((i + 0.5) / hubs.length) * TAU);
    let sx = 0, sy = 0;
    hubs.forEach((b, i) => { const dlt = (b.a0 + b.a1) / 2 - BASE - even[i]; sx += Math.cos(dlt); sy += Math.sin(dlt); });
    const turn = Math.atan2(sy, sx);
    return even.map((e) => BASE + e + turn);
  }
  // Items as plain dots (`shell`) and hubs as hex badges (`ring`); the renderer reads both sets.
  function markDotsAndRing(list, out) {
    out.shell = new Set(list.flatMap((b) => b.items.map((n) => n.id)));
    out.ring = new Set(list.filter((b) => b.hub).map((b) => b.hub.id));
  }

  // ---------- 3D: orb ----------
  // Every item (knowledge, skills, hooks, mods, MCP servers, agents) as evenly spread dots on a dotted sphere,
  // instructions in a white cluster at the center, and the category hubs as hex badges on one orbit ring.
  const TB = 0.08; // ring tilts; the camera pitch shows them as ellipses
  function orb(ctx, rand, d, out) {
    const { R, core, sections, branches, palette } = ctx;
    const v = [0, 0, 0];
    ctx.sectorize(branches); // other layouts re-slice the sectors
    if (core) at(core, 0, 0, 0);
    fibSphere(sections, R * 0.16);
    // Real nodes stand in for the shell's dust: every item takes one point of an even Fibonacci lattice over the whole
    // sphere, so they read as the sphere's own dots. Points are dealt out by longitude, so each branch owns a wedge
    // (colored to match in the dust below) and sub-folders stay next to their contents. As more nodes arrive the
    // lattice just gets denser. The branch hubs leave the sphere for the ring, each roughly beside its wedge.
    const inner = branches;
    const N = inner.reduce((s, b) => s + b.items.length, 0);
    if (N) {
      const pts = Array.from({ length: N }, (_, i) => {
        const y = N === 1 ? 0 : 1 - ((i + 0.5) / N) * 2, q = Math.sqrt(1 - y * y), th = i * GOLDEN + BASE;
        return { x: Math.cos(th) * q, y, z: Math.sin(th) * q, a: wrap(th - BASE) };
      });
      dealWedges(inner, pts, (n, p) => at(n, p.x * R, p.y * R, p.z * R));
    }
    const hubs = inner.filter((b) => b.hub);
    hubAngles(hubs).forEach((a, i) => {
      tiltX(Math.cos(a) * R * 1.42, 0, Math.sin(a) * R * 1.42, TB, v);
      at(hubs[i].hub, v[0], v[1], v[2]);
    });
    markDotsAndRing(inner, out);
    out.extent = { w: R * 1.44 + 24, h: R * 1.18 };

    // dust: latitude rows on the shell, colored by sector
    const all = inner.length ? inner : branches;
    const ci = all.map((b) => ctx.colorIndex(b.color));    const shell = budget(d, 0.7), rows = 44;
    const per = (shell * Math.PI) / (2 * rows);
    for (let k = 0; k < rows; k++) {
      const th = ((k + 0.5) / rows) * Math.PI, m = Math.max(3, Math.round(per * Math.sin(th)));
      for (let j = 0; j < m; j++) {
        const lon = (j / m) * TAU + k * 0.37, r = R * (0.995 + rand() * 0.012);
        const b = sectorOf(all, lon);
        const u = rand();
        put(d, r * Math.sin(th) * Math.cos(lon), r * Math.cos(th), r * Math.sin(th) * Math.sin(lon), ci[all.indexOf(b)], u < 0.04 ? 3 : u < 0.18 ? 2 : 1);
      }
    }
    for (let i = budget(d, 0.13); i > 0; i--) { // interior haze, denser toward the shell
      const r = R * (0.3 + 0.62 * Math.sqrt(rand())), y = rand() * 2 - 1, q = Math.sqrt(1 - y * y), lon = rand() * TAU;
      put(d, r * q * Math.cos(lon), r * y, r * q * Math.sin(lon), ci[all.indexOf(sectorOf(all, lon))], 0);
    }
    for (let i = budget(d, 0.06); i > 0; i--) { // white sparkle cluster around the core
      const r = Math.abs(gauss(rand)) * R * 0.1 + R * 0.02, y = rand() * 2 - 1, q = Math.sqrt(1 - y * y), lon = rand() * TAU;
      put(d, r * q * Math.cos(lon), r * y, r * q * Math.sin(lon), 0, rand() < 0.3 ? 3 : 2);
    }
    const ringIdx = palette.indexOf(RING);
    for (let i = budget(d, 0.08); i > 0; i--) { // hub ring
      const a = rand() * TAU, r = R * 1.42 + gauss(rand) * 3.5;
      tiltX(Math.cos(a) * r, gauss(rand) * 1.5, Math.sin(a) * r, TB, v);
      put(d, v[0], v[1], v[2], ringIdx, rand() < 0.2 ? 1 : 0);
    }
    out.haze = (rand2) => { // leftovers land on the shell
      const y = rand2() * 2 - 1, q = Math.sqrt(1 - y * y), lon = rand2() * TAU;
      return [R * q * Math.cos(lon), R * y, R * q * Math.sin(lon), ci[all.indexOf(sectorOf(all, lon))], 0];
    };
  }

  // ---------- 3D: neural (force-directed, physics places the nodes) ----------
  function neural(ctx, rand, d, out) {
    const { R, branches } = ctx;
    const ci = branches.map((b) => ctx.colorIndex(b.color));
    out.extent = null;
    out.haze = (r2) => {
      const r = R * 1.25 * Math.cbrt(r2()), y = r2() * 2 - 1, q = Math.sqrt(1 - y * y), lon = r2() * TAU;
      return [r * q * Math.cos(lon), r * y * 0.8, r * q * Math.sin(lon), r2() < 0.15 ? 0 : ci[(r2() * ci.length) | 0], 0];
    };
  }

  // ---------- 2D: force (physics, flattened) ----------
  function force(ctx, rand, d, out) {
    const { R, branches } = ctx;
    const ci = branches.map((b) => ctx.colorIndex(b.color));
    out.extent = null;
    out.haze = (r2) => {
      const r = R * 1.3 * Math.sqrt(r2()), a = r2() * TAU;
      return [Math.cos(a) * r, Math.sin(a) * r, 0, r2() < 0.15 ? 0 : ci[(r2() * ci.length) | 0], 0];
    };
  }

  // ---------- 2D: circle ----------
  function circleLayout(ctx, rand, d, out) {
    const { R, core, sections, branches } = ctx;
    const Rc = R * 1.1;
    if (core) at(core, 0, 0, 0);
    circle(sections, R * 0.16);
    const slots = branches.reduce((s, b) => s + b.items.length + 1, 0);
    let k = 0;
    const spokes = [];
    for (const b of branches) {
      const first = k;
      for (const n of b.items) {
        const a = -Math.PI / 2 + ((k + 0.5) / slots) * TAU;
        at(n, Math.cos(a) * Rc, Math.sin(a) * Rc, 0);
        k++;
      }
      const am = -Math.PI / 2 + (((first + k) / 2) / slots) * TAU;
      b.a0 = -Math.PI / 2 + (first / slots) * TAU; b.a1 = -Math.PI / 2 + ((k + 1) / slots) * TAU;
      if (b.hub) at(b.hub, Math.cos(am) * R * 0.55, Math.sin(am) * R * 0.55, 0);
      for (const n of b.items) spokes.push([b.hub ? b.hub.tx : 0, b.hub ? b.hub.ty : 0, n.tx, n.ty, ctx.colorIndex(b.color)]);
      k++; // gap between branches
    }
    out.extent = { w: Rc + 40, h: Rc + 40 };

    const ci = (a) => { const b = sectorOf(branches, a); return b ? ctx.colorIndex(b.color) : 0; };
    for (let i = budget(d, 0.34); i > 0; i--) {
      const a = rand() * TAU, r = Rc + gauss(rand) * 3;
      put(d, Math.cos(a) * r, Math.sin(a) * r, 0, ci(a), rand() < 0.25 ? 2 : 1);
    }
    for (let i = budget(d, 0.08); i > 0; i--) {
      const a = rand() * TAU, r = R * 0.55 + gauss(rand) * 2;
      put(d, Math.cos(a) * r, Math.sin(a) * r, 0, ci(a), 0);
    }
    for (let i = budget(d, 0.05); i > 0; i--) {
      const a = rand() * TAU, r = R * 0.16 + gauss(rand) * 2;
      put(d, Math.cos(a) * r, Math.sin(a) * r, 0, 0, 2);
    }
    if (spokes.length) {
      for (let i = budget(d, 0.3); i > 0; i--) {
        const [x0, y0, x1, y1, c] = spokes[(rand() * spokes.length) | 0], t = rand();
        put(d, x0 + (x1 - x0) * t + gauss(rand) * 1.5, y0 + (y1 - y0) * t + gauss(rand) * 1.5, 0, c, 0);
      }
    }
    out.haze = (r2) => { const r = Rc * Math.sqrt(r2()), a = r2() * TAU; return [Math.cos(a) * r, Math.sin(a) * r, 0, ci(a), 0]; };
  }

  // ---------- 2D: hex ----------
  function hexSpiral(count) {
    const dirs = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];
    const cells = [[0, 0]];
    for (let ring = 1; cells.length < count; ring++) {
      let q = -ring, r = ring; // start at direction 4 scaled by ring
      for (let side = 0; side < 6 && cells.length < count; side++) {
        for (let step = 0; step < ring && cells.length < count; step++) {
          cells.push([q, r]);
          q += dirs[side][0]; r += dirs[side][1];
        }
      }
    }
    return cells;
  }
  function hex(ctx, rand, d, out) {
    const { core, sections, branches } = ctx;
    const list = [...(core ? [core] : []), ...sections];
    for (const b of branches) { if (b.hub) list.push(b.hub); list.push(...b.items); }
    const s = 46, cells = hexSpiral(list.length), S3 = Math.sqrt(3);
    let ext = 0;
    list.forEach((n, i) => {
      const [q, r] = cells[i];
      at(n, s * (S3 * q + (S3 / 2) * r), s * 1.5 * r, 0);
      ext = Math.max(ext, Math.abs(n.tx), Math.abs(n.ty));
    });
    out.extent = { w: ext + s, h: ext + s };

    const colOf = (n) => { const b = ctx.branchOf.get(n.id); return b ? ctx.colorIndex(b.color) : 0; };
    const perCell = Math.max(6, Math.floor((d.count * 0.9) / list.length));
    const edge = Math.min(30, Math.floor(perCell * 0.55));
    const hr = s * 0.92; // corner radius of the tile outline
    for (const n of list) {
      const c = colOf(n);
      for (let j = 0; j < edge; j++) { // tile outline
        const side = j % 6, t = (Math.floor(j / 6) + 0.5) / Math.ceil(edge / 6);
        const a0 = -Math.PI / 2 + (side * TAU) / 6, a1 = a0 + TAU / 6;
        put(d, n.tx + hr * (Math.cos(a0) + (Math.cos(a1) - Math.cos(a0)) * t), n.ty + hr * (Math.sin(a0) + (Math.sin(a1) - Math.sin(a0)) * t), 0, c, 1);
      }
      for (let j = edge; j < perCell; j++) { // tile fill
        const a = rand() * TAU, r = hr * 0.8 * Math.sqrt(rand());
        put(d, n.tx + Math.cos(a) * r, n.ty + Math.sin(a) * r, 0, c, 0);
      }
    }
    out.haze = (r2) => {
      const n = list[(r2() * list.length) | 0], a = r2() * TAU, r = hr * 0.8 * Math.sqrt(r2());
      return [n.tx + Math.cos(a) * r, n.ty + Math.sin(a) * r, 0, colOf(n), 0];
    };
  }

  // ---------- 2D: rings ----------
  // The flat twin of the orb: instructions in a white ring at the center, every item as an evenly spread dot in one
  // annulus (slots of the same row lattice as the wedge dust), and the category hubs as hex badges on the outer ring.
  function rings(ctx, rand, d, out) {
    const { R, core, sections, branches } = ctx;
    if (core) at(core, 0, 0, 0);
    circle(sections, R * 0.16);
    const inner = branches;
    const N = inner.reduce((s, b) => s + b.items.length, 0);
    // Wedges keep their usual (square-root weighted) size, so new items fill a wedge instead of widening it.
    ctx.sectorize(inner);
    // One lattice of concentric rows per wedge. Real nodes take evenly spread slots of it and the dust fills the
    // rest, so items read as the grid's own dots and slowly replace the dust as more arrive. Active items take the
    // bright rows; parked or unused ones take the faint outer rim (and spill inward only when the rim is full).
    const FAINT = 0.8; // rows past this fraction of the annulus are the faint rim
    const rowsN = 24, r0 = R * 0.4, r1 = R * 0.92, GAP = 0.04, share = budget(d, 0.64);
    const rowR = (k) => r0 + (k / (rowsN - 1)) * (r1 - r0);
    let L = 0;
    for (const b of inner) for (let k = 0; k < rowsN; k++) L += rowR(k) * Math.max(0, b.a1 - b.a0 - GAP);
    const step0 = L / Math.max(1, share + N);
    const slotsOf = (b, step) => {
      const s = [], span = Math.max(0, b.a1 - b.a0 - GAP);
      for (let k = 0; k < rowsN; k++) {
        const r = rowR(k), m = Math.floor((r * span) / step);
        for (let j = 0; j < m; j++) { const t = b.a0 + GAP / 2 + ((j + 0.5) / m) * span; s.push({ x: Math.cos(t) * r, y: Math.sin(t) * r, fade: k / (rowsN - 1) }); }
      }
      return s;
    };
    const lattice = inner.map((b) => {
      let on = b.items.filter((n) => n.active !== false), off = b.items.filter((n) => n.active === false);
      let step = step0, s, bright, dim;
      const cut = () => { bright = s.filter((p) => p.fade <= FAINT); dim = s.filter((p) => p.fade > FAINT); };
      s = slotsOf(b, step); cut();
      // A crowded wedge gets a finer grid: never fewer slots than items, nor fewer bright slots than active items.
      while ((s.length < b.items.length || bright.length < on.length) && step > 0.5) { s = slotsOf(b, (step *= 0.9)); cut(); }
      if (off.length > dim.length) { on = on.concat(off.slice(dim.length)); off = off.slice(0, dim.length); } // full rim spills inward
      const taken = new Set();
      const spread = (pool, list) => list.forEach((n, i) => {
        const p = pool[Math.min(pool.length - 1, Math.floor(((i + 0.5) / list.length) * pool.length))];
        taken.add(p); at(n, p.x, p.y, 0);
      });
      spread(bright, on); spread(dim, off);
      return s.filter((p) => !taken.has(p));
    });
    const hubs = inner.filter((b) => b.hub);
    hubAngles(hubs).forEach((a, i) => at(hubs[i].hub, Math.cos(a) * R * 1.12, Math.sin(a) * R * 1.12, 0));
    markDotsAndRing(inner, out);
    out.extent = { w: R * 1.12 + 60, h: R * 1.12 + 40 };

    for (let i = budget(d, 0.06); i > 0; i--) { // white center ring
      const a = rand() * TAU, r = R * (0.12 + 0.08 * Math.floor(rand() * 3) / 2);
      put(d, Math.cos(a) * r, Math.sin(a) * r, 0, 0, rand() < 0.4 ? 3 : 2);
    }
    // The free lattice slots become the colored dust sectors.
    inner.forEach((b, i) => {
      const c = ctx.colorIndex(b.color);
      for (const p of lattice[i]) put(d, p.x, p.y, 0, c, p.fade > FAINT ? 0 : rand() < 0.2 ? 2 : 1);
    });
    const ringIdx = ctx.palette.indexOf(RING);
    for (let i = budget(d, 0.1); i > 0; i--) { // hub ring
      const a = rand() * TAU, r = R * 1.12 + gauss(rand) * 2.5;
      put(d, Math.cos(a) * r, Math.sin(a) * r, 0, ringIdx, rand() < 0.2 ? 1 : 0);
    }
    out.haze = (r2) => { const a = r2() * TAU, r = R * (0.95 + 0.5 * r2()); return [Math.cos(a) * r, Math.sin(a) * r, 0, 0, 0]; };
  }

  // ---------- 2D: timeline ----------
  // Pick tick stops for [t0, t1] with unique labels. Uses UTC so narrow windows stay readable.
  function timelineTicks(t0, t1, maxTicks = 6) {
    const span = Math.max(1, t1 - t0);
    const HOUR = 3600e3, DAY = 864e5;
    let step;
    if (span <= 3 * HOUR) step = 30 * 60e3;
    else if (span <= 36 * HOUR) step = 6 * HOUR;
    else if (span <= 14 * DAY) step = DAY;
    else if (span <= 90 * DAY) step = 7 * DAY;
    else if (span <= 800 * DAY) step = 30 * DAY;
    else step = 365 * DAY;

    const pad2 = (n) => String(n).padStart(2, '0');
    const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
    const fmt = (t) => {
      const d = new Date(t);
      const mon = months[d.getUTCMonth()];
      const day = d.getUTCDate();
      const year = d.getUTCFullYear();
      if (span <= 36 * HOUR) {
        return `${mon} ${day} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())} UTC`;
      }
      if (span > 300 * DAY || (new Date(t0).getUTCFullYear() !== new Date(t1).getUTCFullYear())) {
        return `${mon} ${day} ${year}`;
      }
      return `${mon} ${day}`;
    };

    // Align first tick to a nice UTC boundary without inventing skill times.
    let cursor = Math.floor(t0 / step) * step;
    if (cursor < t0 - step * 0.01) cursor += step;
    const raw = [];
    if (cursor > t0 + step * 0.15) raw.push(t0);
    for (let t = cursor; t <= t1 + 1; t += step) {
      if (t >= t0 - 1 && t <= t1 + 1) raw.push(Math.min(t1, Math.max(t0, t)));
      if (raw.length > maxTicks * 3) break;
    }
    if (!raw.length || raw[raw.length - 1] < t1 - step * 0.05) raw.push(t1);

    // Thin to maxTicks while keeping ends; drop consecutive duplicate labels.
    const stride = Math.max(1, Math.ceil((raw.length - 1) / Math.max(1, maxTicks - 1)));
    const picked = [];
    for (let i = 0; i < raw.length; i++) {
      if (i === 0 || i === raw.length - 1 || i % stride === 0) picked.push(raw[i]);
    }
    const out = [];
    let last = '';
    for (const t of picked) {
      const text = fmt(t);
      if (text === last) continue;
      last = text;
      out.push({ t, text });
    }
    if (!out.length) out.push({ t: t0, text: fmt(t0) });
    return out;
  }

  // One lane per repository (or legacy hub). Heads are anchors, not dated events. Global skills get their own lane.
  // Only real file mtimes go on the time axis — never build time, directory dates, or "now".
  function timeline(ctx, rand, d, out) {
    const { R, core, sections, branches, nodes } = ctx;
    const lanes = [];
    if (core || sections.length) lanes.push({ head: core, items: sections, color: '#fff1e0', label: 'CORE' });
    for (const b of branches) {
      if (b.hub) lanes.push({ head: b.hub, items: b.items, color: b.color, label: b.hub.label });
      else if (b.items.length) lanes.push({ head: null, items: b.items, color: b.color || WHITE, label: 'GLOBAL' });
    }
    if (!lanes.length) lanes.push({ head: core, items: [], color: WHITE, label: 'EMPTY' });
    const gap = Math.max(72, Math.min(110, 520 / Math.max(1, lanes.length)));
    const L = R * 1.55;
    const CURVE = 2.2;
    const times = nodes.map((n) => n.mtime).filter((t) => typeof t === 'number' && t > 0);
    const hasDates = times.length > 0;
    let t0 = 0, t1 = 1;
    if (hasDates) {
      t0 = Math.min(...times);
      t1 = Math.max(...times);
      if (t1 - t0 < 864e5) { t0 -= 864e5; t1 += 3600e3; }
    }
    const xOf = (t) => -L + Math.pow(Math.max(0, (t - t0) / (t1 - t0 || 1)), CURVE) * 2 * L;
    const tAt = (f) => t0 + (t1 - t0) * Math.pow(f, 1 / CURVE);
    const laneY = (k) => (k - (lanes.length - 1) / 2) * gap;
    const undatedX = -L - 40;
    lanes.forEach((lane, k) => {
      const y = laneY(k);
      if (lane.head) at(lane.head, -L - (lane.head.type === 'core' ? 200 : 170), y, 0);
      const dated = hasDates
        ? lane.items.filter((n) => n.mtime > 0).sort((a, b) => a.mtime - b.mtime)
        : [];
      const undated = lane.items.filter((n) => !(n.mtime > 0));
      undated.forEach((n, i) => {
        const col = i % 4, row = Math.floor(i / 4);
        at(n, undatedX + col * 28, y + (row ? (row % 2 ? 1 : -1) * Math.ceil(row / 2) * 18 : 0), 0);
      });
      let lastX = -Infinity, stack = 0;
      for (const n of dated) {
        const x = xOf(n.mtime);
        stack = x - lastX < 26 ? stack + 1 : 0;
        if (!stack) lastX = x;
        const off = stack ? (stack % 2 ? 1 : -1) * Math.min(28, Math.ceil(stack / 2) * 14) : 0;
        at(n, x + (stack > 4 ? (stack - 4) * 7 : 0), y + off, 0);
      }
    });
    const top = laneY(0) - gap / 2, bottom = laneY(lanes.length - 1) + gap / 2;
    out.extent = { w: L + 280, h: Math.max(-top, bottom) + 56 };

    if (hasDates) {
      let lastTickX = -Infinity;
      for (const tick of timelineTicks(t0, t1)) {
        const x = xOf(tick.t);
        // Drop ticks that would paint on top of the previous label.
        if (x - lastTickX < 56) continue;
        lastTickX = x;
        out.captions.push({ x, y: bottom + 26, z: 0, text: tick.text, color: '#8a7a6e', kind: 'tick' });
      }
    } else {
      out.captions.push({ x: 0, y: bottom + 26, z: 0, text: 'NO DATED SKILLS', color: '#8a7a6e', kind: 'tick' });
    }
    out.captions.push({ x: -L - 150, y: bottom + 26, z: 0, text: 'LANE', color: '#5c4f46', kind: 'tick' });
    out.captions.push({ x: undatedX + 28, y: top - 18, z: 0, text: 'UNDATED', color: '#8a7a6e', kind: 'tick' });

    const laneShare = budget(d, 0.52), perLane = Math.max(1, Math.floor(laneShare / lanes.length));
    lanes.forEach((lane, k) => {
      const c = ctx.colorIndex(lane.color || WHITE), y = laneY(k);
      for (let j = 0; j < perLane; j++) put(d, -L + ((j + 0.5) / perLane) * 2 * L, y + gauss(rand) * 1.2, 0, c, 0);
    });
    if (hasDates) {
      for (let i = budget(d, 0.14); i > 0; i--) {
        const x = xOf(tAt(((rand() * 7) | 0) / 6));
        put(d, x, top + rand() * (bottom - top), 0, 0, 0);
      }
      const dated = nodes.filter((n) => n.mtime > 0 && n.type !== 'core' && n.type !== 'project' && n.type !== 'hub');
      for (let i = budget(d, 0.24); i > 0 && dated.length; i--) {
        const n = dated[(rand() * dated.length) | 0], b = ctx.branchOf.get(n.id);
        put(d, n.tx + gauss(rand) * 9, n.ty + gauss(rand) * 6, 0, b ? ctx.colorIndex(b.color) : 0, rand() < 0.3 ? 1 : 0);
      }
    }
    out.haze = (r2) => [-L + r2() * 2 * L, top + r2() * (bottom - top), 0, 0, 0];
  }

  const LAYOUTS = { orb, neural, force, circle: circleLayout, hex, rings, timeline };

  // Compute one layout: writes tx/ty/tz on the nodes (except physics layouts) and returns
  // { extent: {w, h} | null, captions: [], dust: { pos, col, lvl, count }, shell: Set of node ids drawn as plain sphere dots | null,
  //   ring: Set of hub ids drawn as hex badges on the orb's ring | null }.
  function build(name, ctx, count, seed = 7) {
    const fn = LAYOUTS[name];
    if (!fn) throw new Error(`unknown layout: ${name}`);
    const rand = rng(seed * 7919 + name.length * 104729 + name.charCodeAt(0));
    const dust = makeDust(count);
    const out = { extent: null, captions: [], dust, haze: null, shell: null, ring: null };
    fn(ctx, rand, dust, out);
    while (dust.n < dust.count) {
      const [x, y, z, c, l] = out.haze(rand);
      put(dust, x, y, z, c, l);
    }
    delete out.haze;
    return out;
  }

  window.NeuralLayouts = {
    prepare, build, timelineTicks,
    names: Object.keys(LAYOUTS),
    PHYSICS: new Set(['neural', 'force']),
    FLAT: new Set(['force', 'circle', 'hex', 'rings', 'timeline']),
  };
})();
