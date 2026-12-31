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
    if (typeof XLSX === 'undefined') {
      toast('Cannot read files: the Excel library (vendor/xlsx.full.min.js) is missing from the website. Upload the vendor folder to GitHub.');
      return Promise.reject(new Error('XLSX missing'));
    }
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
  function downloadXlsx(filename, sheets, fallbackUrl) {
    if (typeof XLSX === 'undefined') {
      toast('The Excel library did not load. Check that vendor/xlsx.full.min.js was uploaded to GitHub.');
      if (fallbackUrl) window.location.href = fallbackUrl;
      return;
    }
    try {
      const wb = XLSX.utils.book_new();
      sheets.forEach(({ name, rows, widths }) => {
        const ws = XLSX.utils.aoa_to_sheet(rows);
        if (widths) ws['!cols'] = widths.map((w) => ({ wch: w }));
        XLSX.utils.book_append_sheet(wb, ws, name);
      });
      const blob = new Blob([XLSX.write(wb, { bookType: 'xlsx', type: 'array' })],
        { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = filename; a.rel = 'noopener';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      toast('Downloading ' + filename);
    } catch (err) {
      console.error(err);
      if (fallbackUrl) { window.location.href = fallbackUrl; return; }
      toast('Download failed in this browser. Try Chrome or Edge on a computer.');
    }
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
    } catch (err) { console.error(err); if (typeof XLSX !== 'undefined') toast('Could not read that file. Save it as a normal .xlsx (not password-protected, not .xlsb) and try again.'); }
  });
  $('#plan-tpl').addEventListener('click', () => downloadXlsx('FH_build_plan_template.xlsx', [{
    name: 'Build plan', widths: [10, 10, 10, 8, 30],
    rows: [['Size', 'Ratio', 'Frame', 'Qty', 'Remarks (optional)'], ['FH 40', 14.8, 100, 5, 'example — delete'], ['FH 30', 40.1, 80, 10, 'Rows are built in this order (top = priority)']],
  }], 'FH_build_plan_template.xlsx'));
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
      const map = {}, report = [];
      rows.forEach((r) => {
        if (r.part == null || String(r.part).trim() === '') return;
        const q = Number(r.qty) || 0;
        const m = E.mapStockName(DATA, window.FH_ALIASES, r.part);
        report.push({ name: String(r.part), qty: q, part: m.part || '', method: m.method, code: m.code || '', note: m.note || '' });
        if (m.part) map[m.part] = (map[m.part] || 0) + q;
      });
      const mappedRows = report.filter((x) => x.part).length;
      stock = { map, report, name: f.name, at: new Date().toISOString(), count: Object.keys(map).length, rows: report.length, mappedRows };
      store.set('fh_stock', stock); renderPlan(); renderPM(); renderPossible(); renderDemandTabs();
      toast(`Stock loaded: ${mappedRows} of ${report.length} rows mapped to ${stock.count} FH part numbers`);
    } catch (err) { console.error(err); if (typeof XLSX !== 'undefined') toast('Could not read that file. Save it as a normal .xlsx (not password-protected, not .xlsb) and try again.'); }
  });
  $('#stock-tpl').addEventListener('click', () => {
    const rows = [['Part No', 'Qty']].concat(E.partsMaster(DATA).map((p) => [p.part, null]));
    downloadXlsx('FH_stock_template.xlsx', [{ name: 'Stock', rows, widths: [18, 8] }], 'FH_stock_template.xlsx');
  });
  $('#stock-clear').addEventListener('click', () => { stock = null; store.del('fh_stock'); renderPlan(); renderPM(); renderPossible(); renderDemandTabs(); });

  // =====================================================================
  // RENDER PLAN + RESULTS
  // =====================================================================
  function renderPlan() {
    const name = store.get('fh_plan_name', null);
    $('#plan-meta').innerHTML = plan.length ? `${plan.length} row(s)${name ? ` · from <b>${esc(name)}</b>` : ''} · edit any cell below` : 'Columns: Size · Ratio · Frame · Qty';
    $('#stock-meta').innerHTML = stock
      ? `<b>${esc(stock.name)}</b> · ${stock.rows != null ? `${stock.rows} rows → ` : ''}${stock.count} FH part numbers · loaded ${new Date(stock.at).toLocaleString('en-IN')}`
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
    renderMapping();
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

  const METHOD = {
    saved: ['Verified name', 'good'], code: ['Code matched', 'good'], alias: ['Confirmed alias', 'good'],
    pending: ['Needs confirmation', 'warn'], unclear: ['Unclear code', 'crit'],
    'other-size': ['Gear — other FH size', 'na'], 'not-gear': ['Not a gear/pinion', 'na'],
  };
  function renderMapping() {
    const card = $('#map-card');
    if (!stock || !stock.report) { card.style.display = 'none'; return; }
    card.style.display = 'block';
    const rep = stock.report, cnt = {}, qty = {};
    rep.forEach((r) => { cnt[r.method] = (cnt[r.method] || 0) + 1; qty[r.method] = (qty[r.method] || 0) + r.qty; });
    const mapped = rep.filter((r) => r.part);
    const chip = (label, n, q) => `<span class="chip"><b>${fmt(n)}</b>${label}${q != null ? ` · ${fmt(q)} pcs` : ''}</span>`;
    $('#map-chips').innerHTML =
      chip('rows mapped to FH parts', mapped.length, mapped.reduce((a, r) => a + r.qty, 0)) +
      (cnt.pending ? chip('need confirmation', cnt.pending, qty.pending) : '') +
      (cnt.unclear ? chip('unclear codes', cnt.unclear, qty.unclear) : '') +
      chip('gears of other sizes', cnt['other-size'] || 0, qty['other-size'] || 0) +
      chip('non-gear items ignored', cnt['not-gear'] || 0);
    const row = (r) => `<tr><td>${esc(r.name)}</td><td class="n">${fmt(r.qty)}</td><td class="pn">${esc(r.code)}</td><td><span class="status ${METHOD[r.method][1]}">${METHOD[r.method][0]}</span></td><td class="hint">${esc(r.note)}</td></tr>`;
    const head = `<thead><tr><th>Name in stock file</th><th class="n">Qty</th><th>Code</th><th>Status</th><th>Note</th></tr></thead>`;
    const attn = rep.filter((r) => r.method === 'pending' || r.method === 'unclear');
    const other = rep.filter((r) => r.method === 'other-size');
    $('#map-table').innerHTML = attn.length ? head + '<tbody>' + attn.map(row).join('') + '</tbody>' : '';
    $('#map-other').innerHTML = other.length
      ? `<details><summary>${other.length} gear rows belong to other FH sizes (not counted) — show</summary><div class="table-wrap"><table class="tbl">${head}<tbody>${other.map(row).join('')}</tbody></table></div></details>` : '';
    $('#map-note').textContent = attn.length ? 'Rows above are NOT counted in stock until their alias is confirmed in aliases.js (see README).' : '✓ Every gear row in this file is mapped or belongs to another size.';
  }
  $('#map-dl').addEventListener('click', () => {
    if (!stock || !stock.report) return;
    downloadXlsx(`FH_stock_mapping_${today()}.xlsx`, [{
      name: 'Mapping', widths: [48, 8, 16, 16, 22, 50],
      rows: [['Name in stock file', 'Qty', 'Code found', 'Mapped to', 'Status', 'Note']].concat(stock.report.map((r) => [r.name, r.qty, r.code, r.part, METHOD[r.method][0], r.note])),
    }]);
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
    const AL = window.FH_ALIASES || {};
    $('#src-info').innerHTML += `<br>Stock name mapping: ${Object.keys(AL.byName || {}).length} verified ERP names · ${Object.keys(AL.byCode || {}).length} confirmed code aliases · ${Object.keys(AL.pending || {}).length} awaiting confirmation (${Object.keys(AL.pending || {}).join(', ')})`;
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

  // =====================================================================
  // WHAT CAN I BUILD
  // =====================================================================
  let posRows = [];
  function fillPossibleFilters() {
    const sz = $('#pos-size'), keep = sz.value;
    sz.innerHTML = '<option value="">All sizes</option>' + sizesList().map((s) => `<option value="${s}">FH ${s}</option>`).join('');
    sz.value = keep;
    const frames = [...new Set(Object.values(DATA.sizes).flatMap((s) => s.frames))].sort((x, y) => x - y);
    const fr = $('#pos-frame'), keepF = fr.value;
    fr.innerHTML = '<option value="">All frames</option>' + frames.map((f) => `<option value="${f}">${f}</option>`).join('');
    fr.value = keepF;
  }
  function renderPossible() {
    fillPossibleFilters();
    const hasStock = !!stock;
    posRows = E.possibleAll(DATA, hasStock ? stock.map : {});
    const tile = (k, v, s) => `<div class="tile"><div class="k">${k}</div><div class="v">${v}</div><div class="s">${s || ''}</div></div>`;
    const can = posRows.filter((r) => r.max > 0);
    const one = posRows.filter((r) => r.max === 0 && r.missing.length === 1);
    const bySize = sizesList().map((s) => `FH ${s}: ${can.filter((r) => r.size === s).length}`).join(' · ');
    $('#pos-kpis').innerHTML = hasStock
      ? tile('Combinations buildable', fmt(can.length), `of ${posRows.length} possible`) +
        tile('Buildable by size', sizesList().map((s) => can.filter((r) => r.size === s).length).join(' · '), sizesList().map((s) => 'FH ' + s).join(' · ')) +
        tile('Highest single combination', fmt(Math.max(0, ...can.map((r) => r.max))), can.length ? (() => { const b = can.slice().sort((x, y) => y.max - x.max)[0]; return `FH ${b.size} · ${b.nominal} · frame ${b.frame}`; })() : '') +
        tile('One part away', fmt(one.length), 'missing just 1 part number')
      : '';
    $('#pos-note').innerHTML = hasStock
      ? `Based on <b>${esc(stock.name)}</b>. Each number assumes you build <b>only that combination</b>. Many combinations share parts, so the numbers can't be added together. To check several at once, add them to the Build plan.`
      : '';
    const size = $('#pos-size').value, show = $('#pos-status').value, frame = Number($('#pos-frame').value) || null;
    const q = ($('#pos-q').value || '').trim().toUpperCase();
    let list = posRows.filter((r) =>
      (!size || r.size === size) && (!frame || r.frame === frame) &&
      (show === 'all' || (show === 'yes' ? r.max > 0 : r.max === 0)) &&
      (!q || String(r.nominal).includes(q) || r.parts.some((p) => p.part.includes(q))));
    const sort = $('#pos-sort').value;
    if (sort === 'max') list.sort((a, b) => b.max - a.max || a.size - b.size || b.nominal - a.nominal);
    else if (sort === 'near') list.sort((a, b) => a.missing.length - b.missing.length || b.max - a.max || a.size - b.size);
    else list.sort((a, b) => a.size - b.size || b.nominal - a.nominal || a.frame - b.frame);
    const tbl = $('#pos-table'), empty = $('#pos-empty');
    if (!hasStock) { tbl.innerHTML = ''; empty.style.display = 'block'; empty.textContent = 'Upload a stock file on the “Build plan & stock check” tab to see what you can build.'; return; }
    if (!list.length) { tbl.innerHTML = ''; empty.style.display = 'block'; empty.textContent = 'No combinations match these filters.'; return; }
    empty.style.display = 'none';
    tbl.innerHTML = `<thead><tr><th>Size</th><th class="n">Ratio</th><th>Stages</th><th class="n">Frame</th><th class="n">Can build</th><th>Status</th><th>Parts (stock)</th><th>Why</th><th></th></tr></thead><tbody>` +
      list.map((r, i) => {
        const status = r.max >= 10 ? '<span class="status good">✓ Buildable</span>' : r.max > 0 ? '<span class="status warn">◐ Low (1–9)</span>' : '<span class="status crit">✕ Not buildable</span>';
        const parts = r.parts.map((p) => `<span class="${r.limiting.includes(p.part) ? 'lim' : ''}">${p.pos} <span class="pn">${esc(p.part)}</span> <span class="${p.stock === 0 ? 'z' : ''}">(${fmt(p.stock)})</span></span>`).join('<br>');
        const why = r.max > 0
          ? `All ${r.parts.length} parts in stock. Limited to ${fmt(r.max)} by ${r.limiting.join(', ')}.`
          : `Missing ${r.missing.length} of ${r.parts.length} parts: ${r.missing.join(', ')}.`;
        return `<tr><td>FH ${r.size}</td><td class="n">${r.nominal}</td><td>${r.stages}-stage</td><td class="n">${r.frame}</td><td class="n bignum">${fmt(r.max)}</td><td>${status}</td><td class="partlist">${parts}</td><td class="why">${esc(why)}</td>
          <td><button class="btn icon" data-add="${esc(r.ratioId)}|${r.frame}|${r.size}" title="Add to build plan">+ Plan</button></td></tr>`;
      }).join('') + '</tbody>';
  }
  ['#pos-size', '#pos-status', '#pos-frame', '#pos-sort'].forEach((s) => $(s).addEventListener('change', renderPossible));
  $('#pos-q').addEventListener('input', renderPossible);
  $('#pos-table').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-add]'); if (!b) return;
    const [id, frame, size] = (() => { const p = b.dataset.add.split('|'); return [p.slice(0, 3).join('|'), Number(p[3]), p[4]]; })();
    const r = posRows.find((x) => x.ratioId === id && x.frame === frame);
    plan.push({ size: r.size, ratioId: id, frame, qty: Math.max(1, r.max) });
    savePlan(); renderPlan();
    toast(`Added FH ${r.size} · ${r.nominal} · frame ${frame} (qty ${Math.max(1, r.max)}) to build plan`);
  });
  $('#pos-dl').addEventListener('click', () => {
    if (!stock) { toast('Upload stock first'); return; }
    const rows = [['Size', 'Nominal ratio', 'Actual ratio', 'Stages', 'Frame', 'Can build (alone)', 'Status', '1P', '1G', '2P', '2G', '3P', '3G', 'Limiting part(s)', 'Missing part(s)', 'Why']];
    posRows.slice().sort((a, b) => b.max - a.max || a.size - b.size || b.nominal - a.nominal).forEach((r) => {
      const by = {}; r.parts.forEach((p) => { by[p.pos] = `${p.part} (${p.stock})`; });
      rows.push(['FH ' + r.size, r.nominal, r.actual ? Number(r.actual.toFixed(2)) : '', r.stages, r.frame, r.max,
        r.max >= 10 ? 'Buildable' : r.max > 0 ? 'Low (1-9)' : 'Not buildable',
        by['1P'] || '', by['1G'] || '', by['2P'] || '', by['2G'] || '', by['3P'] || '', by['3G'] || '',
        r.limiting.join(', '), r.missing.join(', '),
        r.max > 0 ? `All parts in stock; limited to ${r.max} by ${r.limiting.join(', ')}` : `Missing ${r.missing.length} of ${r.parts.length}: ${r.missing.join(', ')}`]);
    });
    downloadXlsx(`FH_what_can_I_build_${today()}.xlsx`, [{ name: 'What can I build', rows, widths: [8, 10, 10, 7, 7, 12, 13, 18, 18, 18, 18, 18, 18, 24, 34, 60] }]);
  });

  // =====================================================================
  // SALES FILE (shared by Best mix and 3-month purchase)
  // =====================================================================
  let sales = store.get('fh_sales', null);   // {name, at, rows:[{name,movement,units12,monthly}]}
  let groups = store.get('fh_groups', ['Runner', 'Repeater', 'Stranger']);
  const POSNAME = { A: '1st pinion', B: '1st gear', C: '2nd pinion', D: '2nd gear', E: '3rd pinion', F: '3rd gear' };
  const posOf = (p) => POSNAME[p[3]] || '';

  function salesSkus() {
    if (!sales) return [];
    return sales.rows.map((e) => {
      const p = E.parseSku(DATA, e.name);
      const d = E.threeMonthDemand(e.units12, e.monthly);
      return Object.assign(p, { movement: e.movement || 'Unclassified', units12: e.units12 || 0, demand: d.demand, method: d.method, peak: d.peak, avg3: d.avg3 });
    }).filter((s) => groups.includes(s.movement) || (s.movement === 'Unclassified' && groups.includes('Repeater')));
  }
  function renderSalesCards() {
    document.querySelectorAll('.grp').forEach((c) => { c.checked = groups.includes(c.value); });
    const all = sales ? sales.rows : [];
    const cnt = {}; all.forEach((r) => { const m = r.movement || 'Unclassified'; cnt[m] = (cnt[m] || 0) + 1; });
    const noMonthly = all.filter((r) => !r.monthly).length;
    const txt = sales
      ? `<b>${esc(sales.name)}</b> · ${all.length} FH SKUs (${Object.entries(cnt).map(([k, v]) => `${v} ${k}`).join(', ')}) · loaded ${new Date(sales.at).toLocaleString('en-IN')}` +
        (noMonthly ? ` · ${noMonthly} SKUs have no monthly sales, so they use 3 × average` : '') +
        (stock ? '' : ' · <b>Upload a stock file on the Build plan tab too.</b>')
      : 'Upload the FH sales file: either the sales template (SKU, Movement, 12-month units, one column per month) or a raw sales export with one row per invoice line (date, SKU, quantity). Different spellings of the same gearbox are merged automatically. 3-month demand = the higher of the best 3 consecutive months and 3 × the monthly average.';
    let mapHtml = '';
    if (sales) {
      const merged = all.filter((r) => (r.variants || []).length > 1);
      const nVar = all.reduce((n, r) => n + (r.variants || [r.name]).length, 0);
      const bad = all.map((r) => ({ r, p: E.parseSku(DATA, r.name) })).filter((x) => !x.p.ok);
      const computed = all.filter((r) => r.movementSource && r.movementSource !== 'file').length;
      const rowsHtml = all.map((r) => {
        const p = E.parseSku(DATA, r.name);
        const st = p.ok ? (p.missing && p.missing.length ? '<span class="status warn">1st pair unknown</span>' : '<span class="status good">✓ Matched</span>') : '<span class="status crit">✕ Not matched</span>';
        return `<tr><td><b>${esc(r.name)}</b></td><td class="hint">${(r.variants || [r.name]).map(esc).join('<br>')}</td><td>${esc(r.movement || 'Unclassified')}${r.movementSource && r.movementSource !== 'file' ? `<div class="note">${esc(r.movementSource)}</div>` : ''}</td><td>${p.ok ? `FH ${p.size} · ${p.nominal} · frame ${p.frame}` : esc(p.note)}</td><td>${st}</td></tr>`;
      }).join('');
      mapHtml = `<details><summary>Name mapping: ${nVar} name(s) in the file → ${all.length} SKUs` +
        (merged.length ? ` · ${merged.length} SKU(s) had more than one spelling and were merged` : '') +
        (bad.length ? ` · ${bad.length} not matched to the gear data` : '') +
        (computed ? ` · movement worked out for ${computed} SKU(s)` : '') + ` — show</summary>` +
        `<div class="table-wrap"><table class="tbl"><thead><tr><th>Display name (used in the dashboard)</th><th>Names found in your file</th><th>Movement</th><th>Gear combination</th><th>Status</th></tr></thead><tbody>${rowsHtml}</tbody></table></div></details>`;
    }
    document.querySelectorAll('.sales-meta').forEach((el) => { el.innerHTML = txt + mapHtml; });
  }
  document.querySelectorAll('.sales-file').forEach((inp) => inp.addEventListener('change', async (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    try {
      const wb = await readWorkbook(f);
      const rows = E.parseSales(XLSX, wb, DATA);
      if (!rows.length) { toast('No FH SKUs found in that file (needs an SKU column with names like “FH 25 R 19.95 FOOT 80B5”)'); return; }
      sales = { name: f.name, at: new Date().toISOString(), rows };
      store.set('fh_sales', sales); renderDemandTabs();
      toast(`Sales loaded: ${rows.length} FH SKUs`);
    } catch (err) { console.error(err); if (typeof XLSX !== 'undefined') toast('Could not read that file. Save it as a normal .xlsx (not password-protected, not .xlsb) and try again.'); }
  }));
  document.querySelectorAll('.grp').forEach((c) => c.addEventListener('change', () => {
    groups = [...new Set([...document.querySelectorAll('.grp')].filter((x) => x.checked && x.closest('.panel').classList.contains('active')).map((x) => x.value))];
    store.set('fh_groups', groups); renderDemandTabs();
  }));
  const skuLabel = (s) => (s.ok ? `FH ${s.size} · ${s.nominal} · frame ${s.frame}` : '—');
  const tile = (k, v, s) => `<div class="tile"><div class="k">${k}</div><div class="v">${v}</div><div class="s">${s || ''}</div></div>`;
  function needsBoth(el, emptyEl, label) {
    if (!sales || !stock) {
      el.innerHTML = ''; emptyEl.style.display = 'block';
      emptyEl.textContent = !sales && !stock ? `Upload a sales file here and a stock file on the Build plan tab to see ${label}.`
        : !sales ? `Upload a sales file above to see ${label}.` : `Upload a stock file on the “Build plan & stock check” tab to see ${label}.`;
      return false;
    }
    emptyEl.style.display = 'none'; return true;
  }

  // =====================================================================
  // BEST MIX — cover each SKU's 3-month demand from stock, top sellers first
  // =====================================================================
  let lastMix = null;
  function renderMix() {
    const tbl = $('#mix-table');
    if (!needsBoth(tbl, $('#mix-empty'), 'the best mix')) { $('#mix-kpis').innerHTML = ''; $('#mix-note').textContent = ''; lastMix = null; return; }
    const skus = salesSkus();
    const res = E.serveDemand(skus, stock.map, 0, { completeOnly: true });
    lastMix = res;
    const dem = res.rows.reduce((a, r) => a + (r.sku.demand || 0), 0), made = res.rows.reduce((a, r) => a + r.made, 0);
    const full = res.rows.filter((r) => r.sku.demand > 0 && r.short === 0).length, withDem = res.rows.filter((r) => r.sku.demand > 0).length;
    $('#mix-kpis').innerHTML = tile('SKUs in the mix', fmt(res.rows.length), groups.join(', ')) +
      tile('3-month demand', fmt(dem), 'gearboxes') +
      tile('Buildable together now', fmt(made), dem ? `${Math.round(made / dem * 100)}% of demand` : '') +
      tile('SKUs fully covered', `${fmt(full)} / ${fmt(withDem)}`, 'with demand > 0');
    $('#mix-note').innerHTML = 'Stock is shared out in priority order: Runners, Repeaters, Strangers, then Not in scope; within each, the biggest 12-month sellers first. Each SKU gets complete gearboxes up to its 3-month demand. <b>Can still add</b> = how many more of that SKU fit in the stock left after the whole mix.';
    tbl.innerHTML = `<thead><tr><th>#</th><th>SKU</th><th>Movement</th><th>Gear combination</th><th class="n">3-month demand</th><th class="n">Build now</th><th class="n">Short</th><th>Status</th><th>Limited by</th><th class="n">Can still add</th></tr></thead><tbody>` +
      res.rows.map((r, i) => {
        const s = r.sku;
        const st = !s.ok ? '<span class="status crit">✕ Not matched</span>' : r.incomplete ? '<span class="status na">? Parts unknown</span>' : !s.demand ? '<span class="status na">– No demand</span>'
          : r.short === 0 ? '<span class="status good">✓ Covered</span>' : r.made > 0 ? '<span class="status warn">◐ Partial</span>' : '<span class="status crit">✕ Blocked</span>';
        const note = s.note ? `<div class="note">${esc(s.note)}</div>` : '';
        return `<tr><td class="prio">${i + 1}</td><td>${esc(s.name)}${note}</td><td>${esc(s.movement)}</td><td>${skuLabel(s)}</td><td class="n">${fmt(s.demand)}</td><td class="n bignum">${fmt(r.made)}</td><td class="n ${r.short ? 'short' : ''}">${fmt(r.short)}</td><td>${st}</td><td class="shortcell">${r.limiting.map((p) => `<span class="pn">${esc(p)}</span>`).join(', ')}</td><td class="n">${s.ok ? fmt(r.canAdd) : '—'}</td></tr>`;
      }).join('') + '</tbody>';
  }
  $('#mix-toplan').addEventListener('click', () => {
    if (!lastMix) { toast('Upload sales and stock first'); return; }
    const rows = lastMix.rows.filter((r) => r.sku.ok && r.made > 0 && r.sku.counts && !(r.sku.missing || []).length);
    if (!rows.length) { toast('Nothing buildable to send'); return; }
    if (plan.length && !confirm(`Replace the current build plan (${plan.length} rows) with this mix (${rows.length} rows)?\nCancel = add below.`)) {
      plan = plan.concat(rows.map((r) => ({ size: r.sku.size, ratioId: r.sku.ratioId, frame: r.sku.frame, qty: r.made })));
    } else plan = rows.map((r) => ({ size: r.sku.size, ratioId: r.sku.ratioId, frame: r.sku.frame, qty: r.made }));
    store.set('fh_plan_name', 'Best mix'); savePlan(); renderPlan();
    toast(`Sent ${rows.length} rows to the build plan`);
  });
  $('#mix-dl').addEventListener('click', () => {
    if (!lastMix) { toast('Upload sales and stock first'); return; }
    downloadXlsx(`FH_best_mix_${today()}.xlsx`, [{ name: 'Best mix', widths: [6, 34, 12, 26, 12, 10, 8, 30, 12, 70],
      rows: [['Priority', 'SKU', 'Movement', 'Gear combination', '3-month demand', 'Build now', 'Short', 'Limited by', 'Can still add', 'Note']].concat(
        lastMix.rows.map((r, i) => [i + 1, r.sku.name, r.sku.movement, skuLabel(r.sku), r.sku.demand, r.made, r.short, r.limiting.join(', '), r.sku.ok ? r.canAdd : '', r.sku.note || ''])) }]);
  });

  // =====================================================================
  // 3-MONTH PURCHASE — buy to cover demand, capped per part number
  // =====================================================================
  let lastBuy = null;
  const capVal = () => Math.max(0, Math.floor(Number($('#buy-cap').value) || 0));
  $('#buy-cap').value = store.get('fh_cap', 300);
  $('#buy-cap').addEventListener('input', () => { store.set('fh_cap', capVal()); renderBuy(); });
  $('#buy-all').addEventListener('change', () => renderBuy());
  function renderBuy() {
    const tbl = $('#buy-table');
    if (!needsBoth(tbl, $('#buy-empty'), 'the purchase plan')) { $('#buy-kpis').innerHTML = ''; $('#buy-sku').innerHTML = ''; $('#buy-note').textContent = ''; lastBuy = null; return; }
    const cap = capVal(), skus = salesSkus();
    const res = E.serveDemand(skus, stock.map, cap);
    const uncapped = E.serveDemand(skus, stock.map, 1e9);
    lastBuy = { res, cap, skus };
    const usedBy = {}; skus.forEach((s) => Object.keys(s.counts || {}).forEach((p) => { (usedBy[p] = usedBy[p] || []).push(s); }));
    const dem = res.rows.reduce((a, r) => a + (r.sku.demand || 0), 0), made = res.rows.reduce((a, r) => a + r.made, 0);
    const buyPcs = res.parts.reduce((a, p) => a + p.buy, 0), buyN = res.parts.filter((p) => p.buy > 0).length;
    const capped = res.parts.filter((p) => p.buy >= cap && cap > 0 && p.unmet > 0).length;
    const fullBuy = uncapped.parts.reduce((a, p) => a + p.buy, 0);
    $('#buy-kpis').innerHTML = tile('3-month demand', fmt(dem), `${res.rows.length} SKUs · gearboxes`) +
      tile('Covered after buying', fmt(made), dem ? `${Math.round(made / dem * 100)}% of demand` : '') +
      tile('Part numbers to buy', fmt(buyN), `of ${res.parts.length} used`) +
      tile('Pieces to buy', fmt(buyPcs), fullBuy > buyPcs ? `${fmt(fullBuy)} needed with no cap` : 'cap not limiting') +
      tile('Parts held back by the cap', fmt(capped), capped ? `at ${fmt(cap)} pcs each` : 'none');
    const missing = res.rows.filter((r) => r.sku.ok && (r.sku.missing || []).length && r.sku.demand > 0);
    $('#buy-note').innerHTML = `Buys only complete sets: stock is used first, then up to <b>${fmt(cap)}</b> pieces of each part number, serving Runners, then Repeaters, then Strangers, then Not in scope, biggest sellers first.` +
      ' Highlighted parts reached the cap. <b>Not covered</b> = pieces for gearboxes that could not be completed because one of their parts hit the cap.' + (missing.length ? ` <b>${missing.length} SKU(s) run on a frame the gear sheet doesn't cover</b> (${missing.map((r) => esc(r.sku.name)).join('; ')}): their 1st-pair pinion and gear need part numbers and are not in this list.` : '');
    const showAll = $('#buy-all').checked;
    const list = res.parts.filter((p) => showAll || p.buy > 0 || p.unmet > 0).sort((a, b) => b.buy - a.buy || b.unmet - a.unmet || a.part.localeCompare(b.part));
    $('#buy-empty').style.display = list.length ? 'none' : 'block';
    $('#buy-empty').textContent = list.length ? '' : '✓ Current stock already covers 3 months of demand. Nothing to buy.';
    tbl.innerHTML = list.length ? `<thead><tr><th>Part No</th><th>Position</th><th>Used by</th><th class="n">Needed (3 months)</th><th class="n">From stock</th><th class="n">To buy</th><th class="n" title="Pieces for gearboxes that could not be completed because a part reached the cap">Not covered</th><th class="n">Cap left</th></tr></thead><tbody>` +
      list.map((p) => {
        const by = (usedBy[p.part] || []).map((s) => `FH ${s.size} ${s.nominal} (${s.frame})`);
        return `<tr class="${p.capLeft === 0 && p.unmet > 0 ? 'capped' : ''}"><td class="pn">${esc(p.part)}</td><td>${posOf(p.part)}</td><td class="hint" title="${esc(by.join(', '))}">${by.length > 3 ? esc(by.slice(0, 3).join(', ')) + ` +${by.length - 3}` : esc(by.join(', '))}</td><td class="n">${fmt(p.need)}</td><td class="n">${fmt(p.fromStock)}</td><td class="n bignum">${fmt(p.buy)}</td><td class="n ${p.unmet ? 'short' : 'dim'}">${fmt(p.unmet)}</td><td class="n">${fmt(p.capLeft)}</td></tr>`;
      }).join('') + '</tbody>' : '';
    $('#buy-sku').innerHTML = `<thead><tr><th>#</th><th>SKU</th><th>Movement</th><th>Gear combination</th><th class="n">12-month units</th><th>Demand method</th><th class="n">3-month demand</th><th class="n">From stock</th><th class="n">Covered after buying</th><th class="n">Still short</th><th>Limited by (cap reached)</th></tr></thead><tbody>` +
      res.rows.map((r, i) => {
        const s = r.sku;
        return `<tr><td class="prio">${i + 1}</td><td>${esc(s.name)}${s.note ? `<div class="note">${esc(s.note)}</div>` : ''}</td><td>${esc(s.movement)}</td><td>${skuLabel(s)}</td><td class="n">${fmt(s.units12)}</td><td class="hint">${esc(s.method)}</td><td class="n">${fmt(s.demand)}</td><td class="n">${fmt(r.fromStock)}</td><td class="n bignum">${fmt(r.made)}</td><td class="n ${r.short ? 'short' : 'dim'}">${fmt(r.short)}</td><td class="shortcell">${r.limiting.map((p) => `<span class="pn">${esc(p)}</span>`).join(', ')}</td></tr>`;
      }).join('') + '</tbody>';
  }
  $('#buy-dl').addEventListener('click', () => {
    if (!lastBuy) { toast('Upload sales and stock first'); return; }
    const { res, cap, skus } = lastBuy;
    const usedBy = {}; skus.forEach((s) => Object.keys(s.counts || {}).forEach((p) => { (usedBy[p] = usedBy[p] || []).push(`FH ${s.size} ${s.nominal} (${s.frame})`); }));
    const missing = res.rows.filter((r) => r.sku.ok && (r.sku.missing || []).length);
    downloadXlsx(`FH_3_month_purchase_cap${cap}_${today()}.xlsx`, [
      { name: 'Parts to buy', widths: [16, 12, 10, 12, 10, 10, 10, 10, 60],
        rows: [['Part No', 'Position', 'Needed (3 months)', 'From stock', 'To buy', 'Not covered', 'Cap per part', 'Cap left', 'Used by']].concat(
          res.parts.slice().sort((a, b) => b.buy - a.buy || a.part.localeCompare(b.part)).map((p) => [p.part, posOf(p.part), p.need, p.fromStock, p.buy, p.unmet, cap, p.capLeft, (usedBy[p.part] || []).join(', ')])) },
      { name: 'Cover by SKU', widths: [6, 34, 12, 26, 10, 26, 10, 10, 12, 10, 30, 70],
        rows: [['Priority', 'SKU', 'Movement', 'Gear combination', '12-month units', 'Demand method', '3-month demand', 'From stock', 'Covered after buying', 'Still short', 'Limited by', 'Note']].concat(
          res.rows.map((r, i) => [i + 1, r.sku.name, r.sku.movement, skuLabel(r.sku), r.sku.units12, r.sku.method, r.sku.demand, r.fromStock, r.made, r.short, r.limiting.join(', '), r.sku.note || ''])) },
      { name: 'Part numbers needed', widths: [34, 8, 26, 12, 70],
        rows: [['SKU', 'Frame', 'Missing', 'Sets needed', 'Note']].concat(missing.map((r) => [r.sku.name, r.sku.frame, r.sku.missing.join(', '), r.sku.demand, r.sku.note])) },
    ]);
  });

  function renderDemandTabs() { renderSalesCards(); renderMix(); renderBuy(); }

  if (typeof XLSX === 'undefined') setTimeout(() => toast('Warning: vendor/xlsx.full.min.js did not load, so uploads and downloads will not work. Upload the vendor folder to GitHub.'), 600);

  function refreshAll() { fillLookup(); renderPlan(); renderData(); renderPossible(); renderDemandTabs(); }
  refreshAll();
})();
