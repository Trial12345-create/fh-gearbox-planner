/* FH gear data sheet parser — shared by the website (browser) and build script (node).
   Input: a SheetJS workbook. Output: { sizes: {...}, warnings: [...], source, parsedAt } */
(function (root) {
  // Known typos in the source sheet -> corrected part number
  const PART_FIXES = {
    'JKGB006752L-S': 'JKGB06752L-S',
  };
  const POS = { A: '1P', B: '1G', C: '2P', D: '2G', E: '3P', F: '3G' };

  function cleanPart(s) {
    if (s == null) return '';
    let p = String(s).replace(/\*/g, '').replace(/\s+/g, '').toUpperCase();
    return PART_FIXES[p] || p;
  }
  // JKG + position letter + code + 2-digit tooth count + hand (R/L) + optional suffix
  function partInfo(p) {
    const m = /^JKG([A-F])(SS|\d+?)(\d{2})([RL])(.*)$/.exec(p);
    if (!m) return null;
    return { pos: POS[m[1]], teeth: parseInt(m[3], 10), hand: m[4] };
  }
  function splitCell(v) {
    if (v == null || String(v).trim() === '') return null;
    const parts = String(v).split(/\r?\n/).map(cleanPart).filter(Boolean);
    return parts;
  }
  const num = (v) => (v === null || v === undefined || v === '' || isNaN(Number(v)) ? null : Number(v));

  function parseSheet(name, grid, warnings) {
    const sizeMatch = /FH\s*(\d+)/i.exec(name);
    if (!sizeMatch) return null;
    const size = sizeMatch[1];
    const w = (msg, nominal) => {
      const item = { size: 'FH ' + size, ratio: nominal == null ? '' : nominal, msg };
      if (!warnings.some((x) => x.size === item.size && x.ratio === item.ratio && x.msg === item.msg)) warnings.push(item);
    };

    // header row = first row whose first cell mentions "Nominal"
    const hr = grid.findIndex((r) => r && /nominal/i.test(String(r[0] || '')));
    if (hr < 0) { w('Header row with "Nominal Ratio" not found — sheet skipped'); return null; }
    const H = grid[hr] || [], S = grid[hr + 1] || [];
    // right-hand (part number) table starts at the 2nd "Nominal" header
    let rc = -1;
    for (let c = 1; c < H.length; c++) if (/nominal/i.test(String(H[c] || ''))) { rc = c; break; }
    if (rc < 0) { w('Part-number table not found — sheet skipped'); return null; }

    // left table tooth columns by sub-header label
    const tcol = {};
    for (let c = 0; c < rc; c++) {
      const lab = String(S[c] || '').trim().toUpperCase();
      if (/^[123][PG]$/.test(lab)) tcol[lab] = c;
    }
    // right table: frame columns (numeric sub-header), 2nd and 3rd pair columns
    const frameCols = [];
    let c2 = -1, c3 = -1;
    for (let c = rc + 1; c < Math.max(H.length, S.length); c++) {
      const h = String(H[c] || '');
      if (/2nd/i.test(h)) { c2 = c; continue; }
      if (/3rd/i.test(h)) { c3 = c; continue; }
      const f = num(S[c]);
      if (f && c2 < 0) frameCols.push({ c, frame: f });
    }
    const frames = frameCols.map((x) => x.frame);

    const ratios = [];
    for (let r = hr + 2; r < grid.length; r++) {
      const row = grid[r] || [];
      const nominal = num(row[0]);
      if (nominal === null) continue;
      const actual = num(row[1]);
      const tab = {};
      for (const k in tcol) tab[k] = num(row[tcol[k]]);

      const firstByFrame = {};
      frameCols.forEach(({ c, frame }) => {
        const parts = splitCell(row[c]);
        if (!parts) return;
        if (parts.length !== 2) w(`Frame ${frame}: expected pinion + gear, found ${parts.length} part(s)`, nominal);
        firstByFrame[frame] = { pinion: parts[0] || '', gear: parts[1] || '' };
      });
      const p2 = c2 >= 0 ? splitCell(row[c2]) : null;
      const p3 = c3 >= 0 ? splitCell(row[c3]) : null;
      const pair2 = p2 ? { pinion: p2[0] || '', gear: p2[1] || '' } : null;
      const pair3 = p3 ? { pinion: p3[0] || '', gear: p3[1] || '' } : null;

      const stages = (tab['2P'] || pair2) ? 3 : 2;
      if (stages === 3 && !pair2) w('3-stage ratio but 2nd pair part numbers are missing', nominal);
      if (!pair3) w('3rd pair part numbers are missing', nominal);
      if (!Object.keys(firstByFrame).length) w('No frame size has 1st pair parts', nominal);

      // teeth: trust the part number; flag disagreements with the tooth table
      const teeth = {};
      const check = (part, key) => {
        if (!part) return;
        const info = partInfo(part);
        if (!info) { w(`Part number not recognised: ${part}`, nominal); return; }
        if (info.pos !== key) w(`${part} is coded as ${info.pos} but sits in the ${key} position`, nominal);
        if (teeth[key] == null) teeth[key] = info.teeth;
        if (tab[key] != null && tab[key] !== info.teeth)
          w(`${part}: part number says ${info.teeth} teeth, tooth table says ${tab[key]} (using part number)`, nominal);
      };
      Object.values(firstByFrame).forEach((p) => { check(p.pinion, '1P'); check(p.gear, '1G'); });
      if (pair2) { check(pair2.pinion, '2P'); check(pair2.gear, '2G'); }
      if (pair3) { check(pair3.pinion, '3P'); check(pair3.gear, '3G'); }
      for (const k in tab) if (teeth[k] == null && tab[k] != null) teeth[k] = tab[k];

      ratios.push({
        id: `${size}|${nominal}|${stages}`,
        nominal, actual, stages, teeth,
        first: firstByFrame, pair2, pair3,
      });
    }
    return { size, frames, ratios };
  }

  function parseWorkbook(XLSX, wb, sourceName) {
    const warnings = [];
    const sizes = {};
    wb.SheetNames.forEach((name) => {
      const grid = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, defval: null, raw: true });
      const s = parseSheet(name, grid, warnings);
      if (s && s.ratios.length) sizes[s.size] = s;
    });
    return { sizes, warnings, source: sourceName || '', parsedAt: new Date().toISOString() };
  }

  const api = { parseWorkbook, cleanPart, partInfo };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FHParser = api;
})(typeof window !== 'undefined' ? window : this);
