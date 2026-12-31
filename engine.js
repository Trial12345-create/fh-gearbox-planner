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

  /* ---------- stock-name mapping (ERP names -> reference parts) ---------- */
  const normName = (s) => String(s == null ? '' : s)
    .replace(/[\u2010\u2011\u2012\u2013\u2014\u2212]/g, '-').replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ').trim().toUpperCase();
  // pull a JKG code out of free text; tolerates ".KG…" for "JKG…" and odd dashes
  function extractCode(name) {
    const s = normName(name);
    const m = /(?:J|\.)?KG(?:ASS|[A-F])[0-9A-Z]*(?:-S)?/.exec(s);
    if (!m) return null;
    let c = m[0];
    if (c[0] === '.') c = 'J' + c.slice(1);
    else if (c[0] !== 'J') c = 'J' + c;
    return c;
  }
  let _refSet = null, _refData = null;
  function refSet(data) {
    if (_refData !== data) { _refSet = new Set(partsMaster(data).map((p) => p.part)); _refData = data; }
    return _refSet;
  }
  /* returns {part, method, code, note}; part null when not mapped.
     methods: saved (verified ERP name) · code (code matches reference) · alias (confirmed alias)
              pending (suggested alias, not applied) · other-size · unclear · not-gear */
  function mapStockName(data, aliases, name) {
    aliases = aliases || {};
    const ref = refSet(data);
    const key = normName(name);
    const byName = aliases.byName || {}, byCode = aliases.byCode || {}, pending = aliases.pending || {};
    if (byName[key] && ref.has(byName[key])) return { part: byName[key], method: 'saved', code: byName[key] };
    const code = extractCode(name);
    if (!code) {
      const n = normPart(name);
      if (ref.has(n)) return { part: n, method: 'code', code: n };
      return { part: null, method: 'not-gear', code: '' };
    }
    if (ref.has(code)) return { part: code, method: 'code', code };
    if (byCode[code] && ref.has(byCode[code])) return { part: byCode[code], method: 'alias', code, note: `${code} → ${byCode[code]}` };
    if ((aliases.unclear || []).includes(code)) return { part: null, method: 'unclear', code, note: 'Code does not follow the JKG pattern — check the item master' };
    if (pending[code]) return { part: null, method: 'pending', code, note: `Suggested ${pending[code]} — not applied until confirmed` };
    const m = /^JKG([A-F])(SS|\d+?)(\d{2})([RL])/.exec(code);
    if (!m) return { part: null, method: 'unclear', code, note: 'Code does not follow the JKG pattern' };
    const sc = m[2];
    const note = /^08/.test(sc) ? 'FH 50 part' : (sc.length >= 3 ? `Size code ${sc} — not FH 25–40` : `Pinion code A${sc} — not in FH 25–40 gear data`);
    return { part: null, method: 'other-size', code, note };
  }

  /* Every size·ratio·frame combination with how many could be built from stock
     if it were the ONLY gearbox built (combinations share parts). */
  function possibleAll(data, stockMap) {
    const st = {};
    Object.keys(stockMap || {}).forEach((p) => { st[normPart(p)] = (st[normPart(p)] || 0) + (Number(stockMap[p]) || 0); });
    const out = [];
    Object.keys(data.sizes).sort((a, b) => a - b).forEach((size) => {
      data.sizes[size].ratios.forEach((r) => {
        framesFor(r).forEach((frame) => {
          const counts = bomCounts(r, frame);
          const parts = bom(r, frame);
          let max = Infinity;
          Object.keys(counts).forEach((p) => { max = Math.min(max, Math.floor((st[p] || 0) / counts[p])); });
          if (max === Infinity) max = 0;
          const limiting = max > 0 ? Object.keys(counts).filter((p) => Math.floor((st[p] || 0) / counts[p]) === max) : [];
          const missing = Object.keys(counts).filter((p) => (st[p] || 0) < counts[p]);
          out.push({ size, ratioId: r.id, nominal: r.nominal, actual: r.actual, stages: r.stages, frame,
            parts: parts.map((x) => ({ pos: x.pair[0] + (x.role === 'Pinion' ? 'P' : 'G'), part: normPart(x.part), stock: st[normPart(x.part)] || 0 })),
            max, limiting, missing });
        });
      });
    });
    return out;
  }

  /* ---------- sales SKUs → gear combinations ---------- */
  // "FH 25 R 19.95 FOOT 80B5 1HP" → size 25, actual ratio 19.95, frame 80
  const HP_FRAME = { '1/4': 63, '0.25': 63, '.25': 63, '1/2': 71, '0.5': 71, '.5': 71, '1': 80, '2': 90, '3': 100, '5': 112, '7.5': 132, '10': 132 };
  const FRAME_HP = { 63: '1/4HP', 71: '1/2HP', 80: '1HP', 90: '2HP', 100: '3HP', 112: '5HP', 132: '7.5HP' };
  // read size, ratio and motor frame from any spelling of an FH SKU name
  function readSkuName(name) {
    const s = normName(name).replace(/\u00a0/g, ' ');
    const ms = /(?:FH|HF)\s*-?\s*(\d{2})(?!\d)/.exec(s);
    if (!ms) return null;
    const rest = s.slice(ms.index + ms[0].length);
    let mr = /\bR\s*[-:]?\s*(\d+(?:\.\d+)?)/.exec(rest) || /(\d+\.\d+)/.exec(rest);
    if (!mr) return null;
    let frame = null;
    const mf = /(\d{2,3})\s*B\s*5/.exec(rest);
    if (mf) frame = Number(mf[1]);
    else {
      const mh = /(\d+(?:\.\d+)?|\d+\/\d+|\.\d+)\s*-?\s*H\.?P/.exec(rest);
      if (mh && HP_FRAME[mh[1]]) frame = HP_FRAME[mh[1]];
    }
    return { size: ms[1], ratio: Number(mr[1]), frame, frameFromHp: !mf && !!frame };
  }
  function parseSku(data, name) {
    const res = { name: String(name).replace(/\s+/g, ' ').trim(), ok: false, note: '' };
    const rd = readSkuName(name);
    if (!rd || !rd.frame) { res.note = rd ? 'Could not read the motor frame (e.g. 80B5 or 1HP) from the SKU name' : 'Could not read size / ratio from the SKU name'; return res; }
    const size = rd.size, rat = rd.ratio, frame = rd.frame;
    Object.assign(res, { size, ratioIn: rat, frame });
    res.key = `${size}|${rat}|${frame}`;
    res.display = `FH ${size} R ${rat.toFixed(2)} FOOT ${frame}B5 ${FRAME_HP[frame] || ''}`.trim();
    const sz = data.sizes[size];
    if (!sz) { res.note = `FH ${size} is not in the gear data`; return res; }
    let best = null, bd = Infinity;
    sz.ratios.forEach((r) => { const d = Math.abs((r.actual || r.nominal) - rat); if (d < bd) { bd = d; best = r; } });
    if (!best || bd / rat > 0.01) { res.note = `Ratio ${rat} is not in the FH ${size} gear sheet`; return res; }
    res.ratioId = best.id; res.nominal = best.nominal; res.stages = best.stages;
    res.key = `${size}|${best.id}|${frame}`;
    const counts = {}, missing = [];
    const add = (p) => { p = normPart(p); counts[p] = (counts[p] || 0) + 1; };
    const f = best.first[frame];
    if (f) { add(f.pinion); add(f.gear); }
    else missing.push(`1st pair for frame ${frame}`);
    if (best.stages === 3 && best.pair2) { add(best.pair2.pinion); add(best.pair2.gear); }
    if (best.pair3) { add(best.pair3.pinion); add(best.pair3.gear); }
    res.counts = counts; res.missing = missing; res.ok = true;
    if (missing.length) res.note = `Gear sheet has no frame-${frame} 1st pair (frames ${framesFor(best).join(', ')}): its pinion and gear need part numbers and are not counted`;
    return res;
  }

  /* 3-month demand = max(best 3 consecutive months, ceil(3 × monthly average)) */
  function threeMonthDemand(units12, monthly) {
    let peak = 0;
    if (monthly && monthly.length >= 3) {
      const m = monthly.slice(-12);
      for (let i = 0; i + 3 <= m.length; i++) peak = Math.max(peak, (m[i] || 0) + (m[i + 1] || 0) + (m[i + 2] || 0));
    }
    const avg3 = Math.ceil(Math.max(0, Number(units12) || 0) / 12 * 3);
    return { demand: Math.max(0, peak, avg3), peak: Math.max(0, peak), avg3, method: !monthly ? '3 × average (no monthly data)' : (peak >= avg3 ? 'Peak 3 months' : '3 × average') };
  }

  const MOVE_ORDER = { 'Runner': 0, 'Repeater': 1, 'Stranger': 2, 'Not in scope': 3 };
  function sortByPriority(skus) {
    return skus.slice().sort((a, b) => (MOVE_ORDER[a.movement] ?? 9) - (MOVE_ORDER[b.movement] ?? 9) || (b.units12 || 0) - (a.units12 || 0));
  }

  /* Serve SKUs in priority order. Each gets complete gearboxes up to its demand from
     remaining stock, plus purchases up to `cap` pieces per part number (cap 0 = stock only).
     Returns per-SKU results, per-part totals and the stock left over. */
  function serveDemand(skus, stockMap, cap, opts) {
    opts = opts || {};
    const stockRem = {}, capRem = {}, used = {}, bought = {}, need = {};
    Object.keys(stockMap || {}).forEach((p) => { const k = normPart(p); stockRem[k] = (stockRem[k] || 0) + (Number(stockMap[p]) || 0); });
    const capOf = (p) => (capRem[p] == null ? (capRem[p] = Math.max(0, Number(cap) || 0)) : capRem[p]);
    const rows = sortByPriority(skus).map((s) => {
      const out = { sku: s, made: 0, fromStock: 0, short: 0, limiting: [] };
      if (!s.ok || !s.demand) { out.short = s.ok ? 0 : s.demand || 0; return out; }
      if (opts.completeOnly && (s.missing || []).length) { out.short = s.demand; out.limiting = ['1st-pair part numbers missing']; out.incomplete = true; return out; }
      const parts = Object.keys(s.counts);
      parts.forEach((p) => { need[p] = (need[p] || 0) + s.counts[p] * s.demand; });
      let can = s.demand;
      parts.forEach((p) => { can = Math.min(can, Math.floor(((stockRem[p] || 0) + capOf(p)) / s.counts[p])); });
      let stockOnly = s.demand;
      parts.forEach((p) => { stockOnly = Math.min(stockOnly, Math.floor((stockRem[p] || 0) / s.counts[p])); });
      parts.forEach((p) => {
        const use = s.counts[p] * can, fs = Math.min(stockRem[p] || 0, use), buy = use - fs;
        stockRem[p] = (stockRem[p] || 0) - fs; capRem[p] = capOf(p) - buy;
        used[p] = (used[p] || 0) + fs; bought[p] = (bought[p] || 0) + buy;
      });
      out.made = can; out.fromStock = Math.min(can, stockOnly); out.short = s.demand - can;
      if (out.short > 0) out.limiting = parts.filter((p) => (stockRem[p] || 0) + capOf(p) < s.counts[p]);
      return out;
    });
    // how many more of each SKU fit with what is left (stock + unused cap), one SKU at a time
    rows.forEach((r) => {
      const s = r.sku;
      if (!s.ok || r.incomplete) { r.canAdd = 0; return; }
      let add = Infinity;
      Object.keys(s.counts).forEach((p) => { add = Math.min(add, Math.floor(((stockRem[p] || 0) + capOf(p)) / s.counts[p])); });
      r.canAdd = add === Infinity ? 0 : add;
    });
    const parts = Object.keys(need).sort().map((p) => ({ part: p, need: need[p], fromStock: used[p] || 0, buy: bought[p] || 0,
      capLeft: capOf(p), stockLeft: stockRem[p] || 0, unmet: Math.max(0, need[p] - (used[p] || 0) - (bought[p] || 0)) }));
    return { rows, parts, stockLeft: stockRem };
  }

  /* Read a sales workbook: any sheet with an SKU column; optional Movement, 12-month units
     and month columns ("Oct 2025", "2025-10", or real dates). Rows for the same SKU merge. */
  const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  function monthKey(h) {
    if (h instanceof Date) return h.getFullYear() * 100 + h.getMonth() + 1;
    const s = String(h == null ? '' : h).trim().toLowerCase();
    let m = /^([a-z]{3})[a-z]*[\s\-'/]*(\d{2,4})$/.exec(s);
    if (m && MON[m[1]]) { let y = Number(m[2]); if (y < 100) y += 2000; return y * 100 + MON[m[1]]; }
    m = /^(\d{4})[-/.](\d{1,2})(?:[-/.]\d{1,2})?(?:[ t].*)?$/.exec(s);
    if (m) return Number(m[1]) * 100 + Number(m[2]);
    m = /^(\d{1,2})[-/.](\d{1,2}|[a-z]{3})[-/.](\d{2,4})(?:[ t].*)?$/.exec(s);
    if (m) { const mo = MON[m[2]] || Number(m[2]); let y = Number(m[3]); if (y < 100) y += 2000; if (mo >= 1 && mo <= 12) return y * 100 + mo; }
    if (typeof h === 'number' && h > 30000 && h < 60000) { const d = new Date(Math.round((h - 25569) * 864e5)); return d.getUTCFullYear() * 100 + d.getUTCMonth() + 1; }
    return null;
  }
  const addMonth = (k, n) => { let y = Math.floor(k / 100), m = k % 100 + n; while (m > 12) { m -= 12; y++; } while (m < 1) { m += 12; y--; } return y * 100 + m; };
  // raw entries: one per spelling found; mmap = {yyyymm: net qty}
  function readSalesEntries(XLSX, wb) {
    const ent = {};
    const get = (raw) => { const k = normName(raw); return ent[k] || (ent[k] = { raw: String(raw).replace(/\s+/g, ' ').trim(), movement: null, units12: null, mmap: null, lines: 0 }); };
    wb.SheetNames.forEach((name) => {
      const grid = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, defval: null, raw: true, cellDates: true });
      for (let h = 0; h < Math.min(grid.length, 15); h++) {
        const row = grid[h] || [];
        const lc = row.map((v) => String(v == null ? '' : v).trim().toLowerCase());
        const cSku = lc.findIndex((v) => /^(sku|item|material|product|description|part)/.test(v));
        if (cSku < 0) continue;
        const cMove = lc.findIndex((v) => /movement|class/.test(v));
        const cUnits = lc.findIndex((v) => /12.?month units|12m units|annual units|units.*12|12.*units/.test(v));
        const months = [];
        row.forEach((v, i) => { if (i !== cSku) { const k = monthKey(v); if (k) months.push({ i, k }); } });
        const cDate = months.length ? -1 : lc.findIndex((v) => /date|period|month|posting/.test(v));
        const cQty = lc.findIndex((v, i) => i !== cUnits && /^(net )?(qty|quantity|units)|sales qty|net qty|quantity/.test(v));
        for (let r = h + 1; r < grid.length; r++) {
          const g = grid[r] || [];
          const sku = g[cSku];
          if (sku == null || !readSkuName(sku)) continue;
          const e = get(sku);
          if (cMove >= 0 && g[cMove]) e.movement = String(g[cMove]).trim();
          if (cUnits >= 0 && g[cUnits] != null && g[cUnits] !== '') e.units12 = Number(g[cUnits]) || 0;
          if (months.length >= 3) {
            if (months.some((m) => g[m.i] != null && g[m.i] !== '')) {
              e.mmap = e.mmap || {};
              months.forEach((m) => { e.mmap[m.k] = Number(g[m.i]) || 0; });
            }
          } else if (cDate >= 0 && cQty >= 0) {            // invoice-line export
            const k = monthKey(g[cDate]);
            if (!k) continue;
            e.mmap = e.mmap || {};
            e.mmap[k] = (e.mmap[k] || 0) + (Number(g[cQty]) || 0); e.lines++;
          }
        }
        break;
      }
    });
    return Object.values(ent);
  }
  const MOVE_RULE = (n) => (n >= 21 ? 'Runner' : n >= 15 ? 'Repeater' : n >= 6 ? 'Stranger' : 'Not in scope');
  /* Merge every spelling of the same gearbox (size · ratio · frame) into one SKU with a clean display name. */
  function parseSales(XLSX, wb, data) {
    const entries = readSalesEntries(XLSX, wb);
    let latest = 0, earliest = 1e9;
    entries.forEach((e) => Object.keys(e.mmap || {}).forEach((k) => { latest = Math.max(latest, +k); earliest = Math.min(earliest, +k); }));
    const last12 = latest ? Array.from({ length: 12 }, (_, i) => addMonth(latest, i - 11)) : [];
    const last24 = latest ? Array.from({ length: 24 }, (_, i) => addMonth(latest, i - 23)) : [];
    const groups = {};
    entries.forEach((e) => {
      const p = data ? parseSku(data, e.raw) : { key: normName(e.raw), display: e.raw };
      const key = p.key || 'raw|' + normName(e.raw);
      const g = groups[key] || (groups[key] = { name: p.display || e.raw, variants: [], movement: null, units12: 0, mmap: null, withMonthly: 0, withoutMonthly: 0 });
      g.variants.push(e.raw);
      if (e.movement && !g.movement) g.movement = e.movement;
      if (e.mmap) { g.mmap = g.mmap || {}; Object.keys(e.mmap).forEach((k) => { g.mmap[k] = (g.mmap[k] || 0) + e.mmap[k]; }); g.withMonthly++; } else g.withoutMonthly++;
      g.units12 += e.units12 != null ? e.units12 : (e.mmap ? last12.reduce((a, k) => a + (e.mmap[k] || 0), 0) : 0);
    });
    const span = latest ? (Math.floor(latest / 100) - Math.floor(earliest / 100)) * 12 + (latest % 100 - earliest % 100) + 1 : 0;
    return Object.values(groups).map((g) => {
      const out = { name: g.name, variants: g.variants, movement: g.movement, movementSource: g.movement ? 'file' : null, units12: g.units12,
        monthly: g.mmap ? last12.map((k) => g.mmap[k] || 0) : null, monthKeys: g.mmap ? last12 : null, partialMonthly: g.withMonthly > 0 && g.withoutMonthly > 0 };
      if (!out.movement && g.mmap) {
        const n = last24.filter((k) => (g.mmap[k] || 0) > 0).length;
        out.movement = MOVE_RULE(n); out.movementSource = `${n} of last ${Math.min(24, span)} months sold`;
      }
      return out;
    }).sort((a, b) => b.units12 - a.units12);
  }

  const api = { readSkuName, parseSales, parseSku, threeMonthDemand, sortByPriority, serveDemand, possibleAll, normName, extractCode, mapStockName, normPart, getRatio, framesFor, bom, bomCounts, matchRow, allocate, partsMaster };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FHEngine = api;
})(typeof window !== 'undefined' ? window : this);
