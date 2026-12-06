/* FH gearbox logic: bill of materials, plan-row matching, stock allocation. No DOM. */
(function (root) {
  const normPart = (s) => String(s == null ? '' : s).replace(/\*/g, '').replace(/\s+/g, '').toUpperCase();

  function getRatio(data, size, id) {
    const s = data.sizes[size];
    return s ? s.ratios.find((r) => r.id === id) : null;
  }
  function framesFor(ratio) {
    return Object.keys(ratio.first).map(Number).sort((a, b) => a - b);
  }
  // parts for one gearbox: [{pair, role, part}]
  function bom(ratio, frame) {
    const f = ratio && ratio.first[frame];
    if (!f) return null;
    const out = [
      { pair: '1st', role: 'Pinion', part: f.pinion, teeth: ratio.teeth['1P'] },
      { pair: '1st', role: 'Gear', part: f.gear, teeth: ratio.teeth['1G'] },
    ];
    if (ratio.stages === 3 && ratio.pair2) {
      out.push({ pair: '2nd', role: 'Pinion', part: ratio.pair2.pinion, teeth: ratio.teeth['2P'] });
      out.push({ pair: '2nd', role: 'Gear', part: ratio.pair2.gear, teeth: ratio.teeth['2G'] });
    }
    if (ratio.pair3) {
      out.push({ pair: '3rd', role: 'Pinion', part: ratio.pair3.pinion, teeth: ratio.teeth['3P'] });
      out.push({ pair: '3rd', role: 'Gear', part: ratio.pair3.gear, teeth: ratio.teeth['3G'] });
    }
    return out.filter((x) => x.part);
  }
  // part -> qty per gearbox
  function bomCounts(ratio, frame) {
    const b = bom(ratio, frame);
    if (!b) return null;
    const m = {};
    b.forEach((x) => { const p = normPart(x.part); m[p] = (m[p] || 0) + 1; });
    return m;
  }

  // Match free-typed size / ratio / frame (from an uploaded plan) to the data.
  function matchRow(data, sizeIn, ratioIn, frameIn) {
    const res = { ok: false, note: '' };
    const sm = /(\d+)/.exec(String(sizeIn == null ? '' : sizeIn));
    const size = sm ? sm[1] : null;
    if (!size || !data.sizes[size]) { res.note = `Size "${sizeIn ?? ''}" not in gear data`; return res; }
    res.size = size;
    const r = Number(String(ratioIn == null ? '' : ratioIn).replace(/[^\d.]/g, ''));
    if (!r) { res.note = `Ratio "${ratioIn ?? ''}" not readable`; return res; }
    const list = data.sizes[size].ratios;
    let best = null, bd = Infinity;
    list.forEach((x) => {
      const d = Math.min(Math.abs(x.nominal - r), Math.abs((x.actual || x.nominal) - r));
      if (d < bd) { bd = d; best = x; }
    });
    if (!best || bd / r > 0.06) { res.note = `No FH ${size} ratio near ${r}`; return res; }
    res.ratioId = best.id;
    if (bd > 0.051) res.note = `Ratio ${r} → nearest ${best.nominal}`;
    const frame = Number(String(frameIn == null ? '' : frameIn).replace(/[^\d]/g, ''));
    res.frame = frame || null;
    if (!frame) { res.note = (res.note ? res.note + '; ' : '') + 'Frame missing'; return res; }
    if (!best.first[frame]) {
      res.note = (res.note ? res.note + '; ' : '') + `Frame ${frame} not available for ratio ${best.nominal} (available: ${framesFor(best).join(', ')})`;
      return res;
    }
    res.ok = true;
    return res;
  }

  /* Allocate stock to plan rows in priority (list) order.
     plan: [{size, ratioId, frame, qty}]  stock: {PART: qty}
     Returns per-row results + per-part summary. */
  function allocate(data, plan, stock) {
    const avail = {}, stockN = {};
    Object.keys(stock || {}).forEach((p) => { const k = normPart(p); stockN[k] = (stockN[k] || 0) + (Number(stock[p]) || 0); });
    Object.assign(avail, stockN);
    const required = {}, allocated = {}, rowsOut = [];
    plan.forEach((row, i) => {
      const ratio = getRatio(data, row.size, row.ratioId);
      const counts = ratio ? bomCounts(ratio, row.frame) : null;
      const qty = Math.max(0, Math.floor(Number(row.qty) || 0));
      if (!counts) { rowsOut.push({ i, valid: false, qty, buildable: 0, short: [] }); return; }
      Object.keys(counts).forEach((p) => { required[p] = (required[p] || 0) + counts[p] * qty; });
      let can = qty;
      Object.keys(counts).forEach((p) => { can = Math.min(can, Math.floor((avail[p] || 0) / counts[p])); });
      const short = [];
      Object.keys(counts).forEach((p) => {
        const need = counts[p] * qty, have = avail[p] || 0;
        if (have < need) short.push({ part: p, need, have, short: need - have });
      });
      Object.keys(counts).forEach((p) => {
        const use = counts[p] * can;
        avail[p] = (avail[p] || 0) - use;
        allocated[p] = (allocated[p] || 0) + use;
      });
      rowsOut.push({ i, valid: true, qty, buildable: can, short });
    });
    const parts = Object.keys(required).sort().map((p) => {
      const inStock = stockN[p] || 0;
      return { part: p, required: required[p], stock: inStock, allocated: allocated[p] || 0,
        shortage: Math.max(0, required[p] - inStock), leftover: Math.max(0, inStock - required[p]) };
    });
    return { rows: rowsOut, parts };
  }
  // every distinct part in the data with where-used count
  function partsMaster(data) {
    const m = {};
    const add = (p, pos, size, label) => {
      if (!p) return;
      p = normPart(p);
      if (!m[p]) m[p] = { part: p, pos, uses: new Set(), sizes: new Set() };
      m[p].uses.add(label); m[p].sizes.add('FH ' + size);
    };
    Object.values(data.sizes).forEach((s) => s.ratios.forEach((r) => {
      Object.entries(r.first).forEach(([f, x]) => { const l = `FH ${s.size} · ${r.nominal}`; add(x.pinion, '1P', s.size, l); add(x.gear, '1G', s.size, l); });
      const all = `FH ${s.size} · ${r.nominal}`;
      if (r.stages === 3 && r.pair2) { add(r.pair2.pinion, '2P', s.size, all); add(r.pair2.gear, '2G', s.size, all); }
      if (r.pair3) { add(r.pair3.pinion, '3P', s.size, all); add(r.pair3.gear, '3G', s.size, all); }
    }));
    return Object.values(m).map((x) => ({ part: x.part, pos: x.pos, sizes: [...x.sizes].join(', '), uses: x.uses.size }))
      .sort((a, b) => a.part.localeCompare(b.part));
  }

  const api = { normPart, getRatio, framesFor, bom, bomCounts, matchRow, allocate, partsMaster };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FHEngine = api;
})(typeof window !== 'undefined' ? window : this);
