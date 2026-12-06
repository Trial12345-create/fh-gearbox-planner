/* FH Gearbox Assembly Planner — UI */
(function () {
  const E = window.FHEngine;
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const fmt = (n) => (n == null ? '—' : Number(n).toLocaleString('en-IN'));
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage unavailable */ } },
    del(k) { try { localStorage.removeItem(k); } catch (e) {} },
  };

  // ---------- state ----------
  let DATA = store.get('fh_gear', null) || window.FH_DATA;
  let usingCustom = !!store.get('fh_gear', null);
  let plan = store.get('fh_plan', []);          // [{size, ratioId, frame, qty, note}]
  let stock = store.get('fh_stock', null);      // {map:{PART:qty}, name, at, unknown}
  let lastAlloc = null;

  const sizesList = () => Object.keys(DATA.sizes).sort((a, b) => a - b);
  const ratiosSorted = (size) => (DATA.sizes[size] ? DATA.sizes[size].ratios.slice().sort((a, b) => b.nominal - a.nominal || b.stages - a.stages) : []);
  const ratioLabel = (r) => `${r.nominal}  ·  ${r.stages}-stage`;

  function toast(msg) {
    const t = $('#toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), 2600);
  }

  // ---------- tabs ----------
  document.querySelectorAll('.tab').forEach((b) => b.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((x) => x.classList.toggle('active', x === b));
    document.querySelectorAll('.panel').forEach((p) => p.classList.toggle('active', p.id === 'tab-' + b.dataset.tab));
  }));

  // =====================================================================
  // PART LOOKUP
  // =====================================================================
  const lk = { size: null, ratioId: null, frame: null };

  function fillLookup() {
    const sizes = sizesList();
    if (!lk.size || !DATA.sizes[lk.size]) lk.size = sizes[0];
    $('#lk-size').innerHTML = sizes.map((s) => `<option value="${s}" ${s === lk.size ? 'selected' : ''}>FH ${s}</option>`).join('');
    const rs = ratiosSorted(lk.size);
    if (!rs.find((r) => r.id === lk.ratioId)) lk.ratioId = rs[0] && rs[0].id;
    $('#lk-ratio').innerHTML = rs.map((r) => `<option value="${esc(r.id)}" ${r.id === lk.ratioId ? 'selected' : ''}>${ratioLabel(r)}</option>`).join('');
    const ratio = E.getRatio(DATA, lk.size, lk.ratioId);
    const frames = ratio ? E.framesFor(ratio) : [];
    if (!frames.includes(Number(lk.frame))) lk.frame = frames[0];
    $('#lk-frame').innerHTML = frames.map((f) => `<option value="${f}" ${f === Number(lk.frame) ? 'selected' : ''}>${f}</option>`).join('');
    renderLookup(); renderMatrix();
  }
  $('#lk-size').addEventListener('change', (e) => { lk.size = e.target.value; lk.ratioId = null; fillLookup(); });
  $('#lk-ratio').addEventListener('change', (e) => { lk.ratioId = e.target.value; fillLookup(); });
  $('#lk-frame').addEventListener('change', (e) => { lk.frame = Number(e.target.value); renderLookup(); renderMatrix(); });
  $('#lk-add').addEventListener('click', () => {
    if (!lk.ratioId || !lk.frame) return;
    plan.push({ size: lk.size, ratioId: lk.ratioId, frame: Number(lk.frame), qty: 1 });
    savePlan(); renderPlan();
    const r = E.getRatio(DATA, lk.size, lk.ratioId);
    toast(`Added FH ${lk.size} · ratio ${r.nominal} · frame ${lk.frame} to build plan`);
  });

  function renderLookup() {
    const ratio = E.getRatio(DATA, lk.size, lk.ratioId);
    const el = $('#lk-result');
    if (!ratio) { el.innerHTML = ''; return; }
    const b = E.bom(ratio, lk.frame) || [];
    const by = (pair) => b.filter((x) => x.pair === pair);
    const pairCard = (name, pair) => {
      const rows = by(pair);
      if (!rows.length) return `<div class="pair skip"><h3>${name} pair</h3><div>Not used — ${ratio.stages}-stage ratio</div></div>`;
      const t = rows.map((x) => x.teeth).join(' / ');
      return `<div class="pair"><h3>${name} pair <span class="lbl">· ${t} teeth</span></h3>` +
        rows.map((x) => `<div class="row"><span class="lbl">${x.role}</span><span class="pn copy" title="Click to copy">${esc(x.part)}</span></div>`).join('') + `</div>`;
    };
    const frames = E.framesFor(ratio);
    el.innerHTML = `<div class="result">
      <div class="result-head">
        <span class="big">FH ${lk.size} · i = ${ratio.nominal} · frame ${lk.frame}</span>
        <span class="pill">${ratio.stages}-stage · ${b.length} parts</span>
        <span class="hint">Actual ratio ${ratio.actual ? ratio.actual.toFixed(2) : '—'} · Frames available: ${frames.join(', ')}</span>
      </div>
      <div class="pairs">${pairCard('1st', '1st')}${pairCard('2nd', '2nd')}${pairCard('3rd', '3rd')}</div>
      ${frames.length > 1 ? `<p class="meta">Only the 1st pair changes with frame size — the 2nd and 3rd pairs are the same for every frame of this ratio.</p>` : ''}
    </div>`;
    el.querySelectorAll('.copy').forEach((c) => c.addEventListener('click', () => {
      try { navigator.clipboard.writeText(c.textContent); toast('Copied ' + c.textContent); } catch (e) {}
    }));
  }

  function renderMatrix() {
    const s = DATA.sizes[lk.size];
    if (!s) return;
    $('#mx-title').textContent = `FH ${lk.size} — ratio × frame availability`;
    const rs = ratiosSorted(lk.size);
    let prevStage = null;
    const rows = rs.map((r) => {
      const sep = prevStage !== null && prevStage !== r.stages ? ' sep' : ''; prevStage = r.stages;
      const cells = s.frames.map((f) => {
        if (!r.first[f]) return `<td class="none">·</td>`;
        const sel = r.id === lk.ratioId && f === Number(lk.frame) ? ' sel' : '';
        return `<td class="cell${sel}" data-id="${esc(r.id)}" data-f="${f}" title="FH ${s.size} · ratio ${r.nominal} · frame ${f}&#10;1st pair: ${esc(r.first[f].pinion)} / ${esc(r.first[f].gear)}"><span class="dot"></span></td>`;
      }).join('');
      return `<tr class="${r.id === lk.ratioId ? 'selrow' : ''}${sep}"><td class="r">${r.nominal}</td><td class="st">${r.stages}-st</td>${cells}</tr>`;
    }).join('');
    $('#lk-matrix').innerHTML = `<table class="matrix"><thead><tr><th>Ratio</th><th>Stage</th>${s.frames.map((f) => `<th>${f}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table>`;
    $('#lk-matrix').querySelectorAll('td.cell').forEach((td) => td.addEventListener('click', () => {
      lk.ratioId = td.dataset.id; lk.frame = Number(td.dataset.f); fillLookup();
      $('#lk-result').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }));
  }

  // =====================================================================
  // FILE HELPERS
  // =====================================================================
  function readWorkbook(file) {
    return new Promise((res, rej) => {
      const fr = new FileReader();
      fr.onload = (e) => { try { res(XLSX.read(new Uint8Array(e.target.result), { type: 'array' })); } catch (err) { rej(err); } };
      fr.onerror = rej; fr.readAsArrayBuffer(file);
    });
  }
  // find a header row containing all required column patterns; return array of row objects keyed by role
  function readTable(wb, roles) {
    for (const name of wb.SheetNames) {
      const grid = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, defval: null, raw: true });
      for (let h = 0; h < Math.min(grid.length, 15); h++) {
        const row = (grid[h] || []).map((x) => String(x == null ? '' : x).trim().toLowerCase());
        const idx = {};
        let ok = true;
        for (const k in roles) {
          const c = row.findIndex((v) => roles[k].test(v));
          if (c < 0 && !roles[k].optional) { ok = false; break; }
          idx[k] = c;
        }
        if (!ok) continue;
        const out = [];
        for (let r = h + 1; r < grid.length; r++) {
          const g = grid[r] || [];
          if (g.every((v) => v == null || String(v).trim() === '')) continue;
          const o = {}; for (const k in idx) o[k] = idx[k] >= 0 ? g[idx[k]] : null;
          out.push(o);
        }
        return out;
      }
    }
    return null;
  }
  function downloadXlsx(filename, sheets) {
    const wb = XLSX.utils.book_new();
    sheets.forEach(({ name, rows, widths }) => {
      const ws = XLSX.utils.aoa_to_sheet(rows);
      if (widths) ws['!cols'] = widths.map((w) => ({ wch: w }));
      XLSX.utils.book_append_sheet(wb, ws, name);
    });
    XLSX.writeFile(wb, filename);
  }
  const today = () => new Date().toISOString().slice(0, 10);

  // =====================================================================
  // BUILD PLAN
  // =====================================================================
  const savePlan = () => store.set('fh_plan', plan);

  $('#plan-file').addEventListener('change', async (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    try {
      const wb = await readWorkbook(f);
      const rows = readTable(wb, { size: /size|model|box|type/, ratio: /ratio/, frame: /frame|motor|flange/, qty: /qty|quantity|nos|units/ });
      if (!rows) { toast('Could not find columns Size, Ratio, Frame, Qty in that file'); return; }
      const newPlan = [];
      rows.forEach((r) => {
        if (r.size == null && r.ratio == null) return;
        const m = E.matchRow(DATA, r.size, r.ratio, r.frame);
        newPlan.push({ size: m.size || null, ratioId: m.ratioId || null, frame: m.frame || null, qty: Number(r.qty) || 0,
          note: m.note || '', raw: `${r.size ?? ''} / ${r.ratio ?? ''} / ${r.frame ?? ''}` });
      });
      if (plan.length && !confirm(`Replace the current plan (${plan.length} rows) with ${newPlan.length} rows from ${f.name}?\nCancel = add them below the current plan.`)) plan = plan.concat(newPlan);
      else plan = newPlan;
      store.set('fh_plan_name', f.name);
      savePlan(); renderPlan();
      const bad = newPlan.filter((p) => !isValidRow(p)).length;
      toast(`${newPlan.length} rows loaded${bad ? ` · ${bad} need attention` : ''}`);
    } catch (err) { console.error(err); toast('Could not read that file'); }
  });
  $('#plan-tpl').addEventListener('click', () => downloadXlsx('FH_build_plan_template.xlsx', [{
    name: 'Build plan', widths: [10, 10, 10, 8, 30],
    rows: [['Size', 'Ratio', 'Frame', 'Qty', 'Remarks (optional)'], ['FH 40', 14.8, 100, 5, 'example — delete'], ['FH 30', 40.1, 80, 10, 'Rows are built in this order (top = priority)']],
  }]));
  $('#plan-addrow').addEventListener('click', () => {
    const last = plan[plan.length - 1];
    plan.push(last ? { size: last.size, ratioId: null, frame: null, qty: 1 } : { size: sizesList()[0], ratioId: null, frame: null, qty: 1 });
    savePlan(); renderPlan();
  });
  $('#plan-clear').addEventListener('click', () => { if (plan.length && confirm('Clear all build plan rows?')) { plan = []; store.del('fh_plan_name'); savePlan(); renderPlan(); } });

  function isValidRow(p) {
    const r = p.size && p.ratioId && E.getRatio(DATA, p.size, p.ratioId);
    return !!(r && r.first[p.frame]);
  }

  // =====================================================================
  // STOCK
  // =====================================================================
  $('#stock-file').addEventListener('change', async (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    try {
      const wb = await readWorkbook(f);
      const rows = readTable(wb, { part: /part|item|code|material|sku/, qty: /qty|quantity|stock|on ?hand|balance|nos/ });
      if (!rows) { toast('Could not find columns Part No and Qty in that file'); return; }
      const map = {};
      rows.forEach((r) => {
        const p = E.normPart(r.part); if (!p) return;
        map[p] = (map[p] || 0) + (Number(r.qty) || 0);
      });
      const known = new Set(E.partsMaster(DATA).map((x) => x.part));
      const unknown = Object.keys(map).filter((p) => !known.has(p)).length;
      stock = { map, name: f.name, at: new Date().toISOString(), count: Object.keys(map).length, unknown };
      store.set('fh_stock', stock); renderPlan(); renderPM();
      toast(`Stock loaded: ${stock.count} part numbers`);
    } catch (err) { console.error(err); toast('Could not read that file'); }
  });
  $('#stock-tpl').addEventListener('click', () => {
    const rows = [['Part No', 'Qty']].concat(E.partsMaster(DATA).map((p) => [p.part, null]));
    downloadXlsx('FH_stock_template.xlsx', [{ name: 'Stock', rows, widths: [18, 8] }]);
  });
  $('#stock-clear').addEventListener('click', () => { stock = null; store.del('fh_stock'); renderPlan(); renderPM(); });

  // =====================================================================
  // RENDER PLAN + RESULTS
  // =====================================================================
  function renderPlan() {
    const name = store.get('fh_plan_name', null);
    $('#plan-meta').innerHTML = plan.length ? `${plan.length} row(s)${name ? ` · from <b>${esc(name)}</b>` : ''} · edit any cell below` : 'Columns: Size · Ratio · Frame · Qty';
    $('#stock-meta').innerHTML = stock
      ? `<b>${esc(stock.name)}</b> · ${stock.count} part numbers · loaded ${new Date(stock.at).toLocaleString('en-IN')}${stock.unknown ? ` · ${stock.unknown} not used in FH gear data` : ''}`
      : 'No stock loaded — buildable quantities need a stock file. Columns: Part No · Qty';

    const valid = plan.map((p) => (isValidRow(p) ? p : { ...p, frame: null }));
    lastAlloc = E.allocate(DATA, valid, stock ? stock.map : {});
    const hasStock = !!stock;

    // table
    const tbl = $('#plan-table');
    $('#plan-empty').style.display = plan.length ? 'none' : 'block';
    if (!plan.length) { tbl.innerHTML = ''; }
    else {
      const head = `<thead><tr><th>#</th><th>Size</th><th>Ratio</th><th>Frame</th><th class="n">Qty</th><th class="n">Buildable</th><th>Status</th><th>Short parts (after higher-priority rows)</th><th></th></tr></thead>`;
      const body = plan.map((p, i) => {
        const res = lastAlloc.rows[i];
        const rs = p.size ? ratiosSorted(p.size) : [];
        const ratio = p.ratioId ? E.getRatio(DATA, p.size, p.ratioId) : null;
        const frames = ratio ? E.framesFor(ratio) : [];
        const ok = isValidRow(p);
        let status, shortHtml = '';
        if (!ok) status = `<span class="status crit">✕ Fix row</span>`;
        else if (!hasStock) status = `<span class="status na">– No stock</span>`;
        else if (res.buildable >= res.qty) status = `<span class="status good">✓ Buildable</span>`;
        else if (res.buildable > 0) status = `<span class="status warn">◐ Partial</span>`;
        else status = `<span class="status crit">✕ Blocked</span>`;
        if (ok && hasStock && res.short.length) shortHtml = res.short.map((s) => `<span class="pn">${esc(s.part)}</span> −${fmt(s.short)}`).join(', ');
        const note = p.note || (!ok && p.raw ? `From file: ${p.raw}` : '');
        return `<tr class="${ok ? '' : 'invalid'}" data-i="${i}">
          <td class="prio">${i + 1}</td>
          <td><select data-k="size"><option value="">—</option>${sizesList().map((s) => `<option value="${s}" ${s === p.size ? 'selected' : ''}>FH ${s}</option>`).join('')}</select></td>
          <td><select data-k="ratioId"><option value="">— select —</option>${rs.map((r) => `<option value="${esc(r.id)}" ${r.id === p.ratioId ? 'selected' : ''}>${ratioLabel(r)}</option>`).join('')}</select>${note ? `<div class="note">${esc(note)}</div>` : ''}</td>
          <td><select data-k="frame"><option value="">—</option>${frames.map((f) => `<option value="${f}" ${f === Number(p.frame) ? 'selected' : ''}>${f}</option>`).join('')}</select></td>
          <td class="n"><input type="number" min="0" step="1" data-k="qty" value="${p.qty ?? 0}"></td>
          <td class="n"><b>${ok && hasStock ? fmt(res.buildable) : '—'}</b></td>
          <td>${status}</td>
          <td class="shortcell">${shortHtml}</td>
          <td style="white-space:nowrap"><button class="btn icon" data-act="up" title="Move up (higher priority)">↑</button><button class="btn icon" data-act="down" title="Move down">↓</button><button class="btn icon ghost" data-act="del" title="Remove row">✕</button></td>
        </tr>`;
      }).join('');
      tbl.innerHTML = head + '<tbody>' + body + '</tbody>';
    }
    renderKpis(hasStock);
    renderShortage(hasStock);
  }

  $('#plan-table').addEventListener('change', (e) => {
    const tr = e.target.closest('tr'); if (!tr) return;
    const i = Number(tr.dataset.i), k = e.target.dataset.k, p = plan[i];
    if (k === 'size') { p.size = e.target.value || null; p.ratioId = null; p.frame = null; }
    if (k === 'ratioId') {
      p.ratioId = e.target.value || null;
      const r = p.ratioId && E.getRatio(DATA, p.size, p.ratioId);
      if (r && !r.first[p.frame]) { const fr = E.framesFor(r); p.frame = fr.length === 1 ? fr[0] : null; }
    }
    if (k === 'frame') p.frame = e.target.value ? Number(e.target.value) : null;
    if (k === 'qty') p.qty = Math.max(0, Math.floor(Number(e.target.value) || 0));
    if (k !== 'qty') p.note = '';
    savePlan(); renderPlan();
  });
  $('#plan-table').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-act]'); if (!b) return;
    const i = Number(b.closest('tr').dataset.i), act = b.dataset.act;
    if (act === 'del') plan.splice(i, 1);
    if (act === 'up' && i > 0) [plan[i - 1], plan[i]] = [plan[i], plan[i - 1]];
    if (act === 'down' && i < plan.length - 1) [plan[i + 1], plan[i]] = [plan[i], plan[i + 1]];
    savePlan(); renderPlan();
  });

  function renderKpis(hasStock) {
    const rows = lastAlloc.rows.filter((r) => r.valid);
    const planned = rows.reduce((a, r) => a + r.qty, 0);
    const buildable = rows.reduce((a, r) => a + r.buildable, 0);
    const full = rows.filter((r) => r.qty > 0 && r.buildable >= r.qty).length;
    const partial = rows.filter((r) => r.buildable > 0 && r.buildable < r.qty).length;
    const blocked = rows.filter((r) => r.qty > 0 && r.buildable === 0).length;
    const short = lastAlloc.parts.filter((p) => p.shortage > 0);
    const invalid = plan.length - rows.length;
    const tile = (k, v, s) => `<div class="tile"><div class="k">${k}</div><div class="v">${v}</div><div class="s">${s || ''}</div></div>`;
    $('#kpis').innerHTML =
      tile('Gearboxes planned', fmt(planned), `${rows.length} valid row(s)${invalid ? ` · ${invalid} to fix` : ''}`) +
      tile('Buildable now', hasStock ? fmt(buildable) : '—', hasStock && planned ? `${Math.round((buildable / planned) * 100)}% of plan` : 'upload stock') +
      tile('Rows fully buildable', hasStock ? fmt(full) : '—', hasStock ? `${partial} partial · ${blocked} blocked` : '') +
      tile('Parts required', fmt(lastAlloc.parts.length), `${fmt(lastAlloc.parts.reduce((a, p) => a + p.required, 0))} pcs in total`) +
      tile('Part numbers short', hasStock ? fmt(short.length) : '—', hasStock ? `${fmt(short.reduce((a, p) => a + p.shortage, 0))} pcs short` : '');
  }

  function renderShortage(hasStock) {
    const all = $('#show-all-parts').checked || !hasStock;
    const list = lastAlloc.parts.filter((p) => all || p.shortage > 0).sort((a, b) => b.shortage - a.shortage || a.part.localeCompare(b.part));
    $('#short-title').textContent = all ? 'Parts required for the plan' : 'Shortage list';
    const tbl = $('#short-table');
    if (!list.length) {
      tbl.innerHTML = '';
      $('#short-empty').style.display = 'block';
      $('#short-empty').textContent = !plan.length ? 'Add rows to the build plan to see required parts.' : '✓ No shortages — every part for the full plan is in stock.';
      return;
    }
    $('#short-empty').style.display = 'none';
    const pos = {}; E.partsMaster(DATA).forEach((p) => { pos[p.part] = p.pos; });
    tbl.innerHTML = `<thead><tr><th>Part No</th><th>Position</th><th class="n">Required (full plan)</th><th class="n">In stock</th><th class="n">Shortage</th><th class="n">Used by buildable qty</th><th class="n">Left after full plan</th></tr></thead><tbody>` +
      list.map((p) => `<tr><td class="pn">${esc(p.part)}</td><td>${pos[p.part] || ''}</td><td class="n">${fmt(p.required)}</td><td class="n">${hasStock ? fmt(p.stock) : '—'}</td>
        <td class="n ${p.shortage && hasStock ? 'short' : ''}">${hasStock ? (p.shortage ? fmt(p.shortage) : '0') : '—'}</td><td class="n">${hasStock ? fmt(p.allocated) : '—'}</td><td class="n">${hasStock ? fmt(p.leftover) : '—'}</td></tr>`).join('') + '</tbody>';
  }
  $('#show-all-parts').addEventListener('change', () => renderShortage(!!stock));

  function planRowsForExport() {
    return plan.map((p, i) => {
      const r = p.ratioId ? E.getRatio(DATA, p.size, p.ratioId) : null;
      const res = lastAlloc.rows[i];
      const ok = isValidRow(p);
      const status = !ok ? 'Fix row' : !stock ? 'No stock' : res.buildable >= res.qty ? 'Buildable' : res.buildable > 0 ? 'Partial' : 'Blocked';
      return [i + 1, p.size ? 'FH ' + p.size : '', r ? r.nominal : '', r ? r.stages : '', p.frame || '', p.qty, ok && stock ? res.buildable : '', status,
        ok && stock ? res.short.map((s) => `${s.part} (-${s.short})`).join(', ') : (p.note || '')];
    });
  }
  $('#short-dl').addEventListener('click', () => {
    if (!plan.length) { toast('Build plan is empty'); return; }
    const pos = {}; E.partsMaster(DATA).forEach((p) => { pos[p.part] = p.pos; });
    const list = lastAlloc.parts.filter((p) => !stock || p.shortage > 0);
    downloadXlsx(`FH_shortage_list_${today()}.xlsx`, [{ name: 'Shortage', widths: [18, 9, 14, 10, 10],
      rows: [['Part No', 'Position', 'Required', 'In stock', 'Shortage']].concat(list.map((p) => [p.part, pos[p.part] || '', p.required, stock ? p.stock : '', stock ? p.shortage : ''])) }]);
  });
  $('#results-dl').addEventListener('click', () => {
    if (!plan.length) { toast('Build plan is empty'); return; }
    const pos = {}; E.partsMaster(DATA).forEach((p) => { pos[p.part] = p.pos; });
    const bomRows = [['Priority', 'Size', 'Ratio', 'Frame', 'Qty', 'Pair', 'Role', 'Part No', 'Qty needed']];
    plan.forEach((p, i) => {
      if (!isValidRow(p)) return;
      const r = E.getRatio(DATA, p.size, p.ratioId);
      E.bom(r, p.frame).forEach((b) => bomRows.push([i + 1, 'FH ' + p.size, r.nominal, p.frame, p.qty, b.pair, b.role, b.part, p.qty]));
    });
    downloadXlsx(`FH_build_plan_results_${today()}.xlsx`, [
      { name: 'Plan results', widths: [8, 8, 8, 7, 7, 7, 10, 10, 60], rows: [['Priority', 'Size', 'Ratio', 'Stages', 'Frame', 'Qty', 'Buildable', 'Status', 'Short parts / note']].concat(planRowsForExport()) },
      { name: 'Parts required', widths: [18, 9, 10, 10, 10, 12, 12], rows: [['Part No', 'Position', 'Required', 'In stock', 'Shortage', 'Allocated', 'Left over']].concat(lastAlloc.parts.map((p) => [p.part, pos[p.part] || '', p.required, stock ? p.stock : '', stock ? p.shortage : '', stock ? p.allocated : '', stock ? p.leftover : ''])) },
      { name: 'BOM by row', widths: [8, 8, 8, 7, 6, 6, 8, 16, 10], rows: bomRows },
    ]);
  });

  // =====================================================================
  // GEAR DATA TAB
  // =====================================================================
  function renderData() {
    const nR = Object.values(DATA.sizes).reduce((a, s) => a + s.ratios.length, 0);
    $('#src-info').innerHTML = `${usingCustom ? 'Loaded from' : 'Built-in data from'} <b>${esc(DATA.source || 'gear data sheet')}</b> · ` +
      sizesList().map((s) => `FH ${s}: ${DATA.sizes[s].ratios.length} ratios`).join(' · ') + ` · ${nR} ratios in total`;
    const w = DATA.warnings || [];
    $('#warn-list').innerHTML = w.length
      ? `<p class="meta" style="margin:0 0 6px">${w.length} item(s) where the sheet disagrees with itself. Part numbers are used as the source of truth.</p>` +
        w.map((x) => `<div class="warn-item"><span class="tag">${esc(x.size)}${x.ratio !== '' ? ' · ' + esc(x.ratio) : ''}</span><span>${esc(x.msg)}</span></div>`).join('')
      : '<p class="meta">✓ No inconsistencies found.</p>';
    renderPM();
  }
  function renderPM() {
    const q = ($('#pm-search').value || '').trim().toUpperCase();
    const list = E.partsMaster(DATA).filter((p) => !q || p.part.includes(q));
    const st = stock ? stock.map : null;
    $('#pm-table').innerHTML = `<thead><tr><th>Part No</th><th>Position</th><th>Used in</th><th class="n">Ratios using it</th>${st ? '<th class="n">In stock</th>' : ''}</tr></thead><tbody>` +
      list.map((p) => `<tr><td class="pn">${esc(p.part)}</td><td>${p.pos}</td><td>${esc(p.sizes)}</td><td class="n">${p.uses}</td>${st ? `<td class="n">${fmt(st[p.part] || 0)}</td>` : ''}</tr>`).join('') + '</tbody>';
  }
  $('#pm-search').addEventListener('input', renderPM);
  $('#gear-file').addEventListener('change', async (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    try {
      const wb = await readWorkbook(f);
      const d = FHParser.parseWorkbook(XLSX, wb, f.name);
      if (!Object.keys(d.sizes).length) { toast('No FH sheets found in that file'); return; }
      DATA = d; usingCustom = true; store.set('fh_gear', d);
      refreshAll(); toast(`Gear data loaded from ${f.name}`);
    } catch (err) { console.error(err); toast('Could not read that gear sheet'); }
  });
  $('#gear-reset').addEventListener('click', () => {
    DATA = window.FH_DATA; usingCustom = false; store.del('fh_gear'); refreshAll(); toast('Using built-in gear data');
  });

  function refreshAll() { fillLookup(); renderPlan(); renderData(); }
  refreshAll();
})();
