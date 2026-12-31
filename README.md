# FH Helical Gearbox — Assembly Planner

A static website (no server, no database) for planning in-house assembly of FH 25 / 30 / 35 / 40 gearboxes.

## What it does
- **Part lookup**: choose size, ratio and frame to see the pinion and gear for each pair. A matrix shows every ratio × frame combination that can be built.
- **Build plan**: upload an Excel (Size, Ratio, Frame, Qty) or add rows on screen. The top row has the highest priority.
- **Stock check**: upload an Excel (Part No / Material Number and Qty). Raw ERP names are mapped automatically; see Stock name mapping. You get:
  - buildable quantity for each row, with stock given to higher rows first;
  - a shortage list;
  - a results download with three sheets: plan results, parts required, and the parts list for each row.
- **What can I build?**: after you upload stock, it lists every size × ratio × frame combination (317 in all) and how many of each you could build if you built only that one. It shows the part that limits each one, or the parts that are missing. You can filter by size or frame, search by part or ratio, sort by "closest to buildable", add any row to the build plan, and download the list to Excel.
- **Best mix**: upload the FH sales file (SKU, Movement, 12-month units, ideally one column per month). Current stock is shared out to cover each SKU's 3-month demand, in this order: Runners, Repeaters, Strangers, then Not in scope (optional), biggest sellers first. It shows what you can build now, what's short and which part limits it, and how many more of each SKU still fit. "Send mix to build plan" copies the result into the Build plan tab.
- **3-month purchase**: set the most you can order per part number (default 300). The dashboard uses stock first and then buys complete sets only, in the same priority order, never more than the cap on any part. It lists the parts to buy and the 3-month cover for each SKU, and you can download it to Excel. SKUs on a motor frame the gear sheet doesn't cover are flagged, because their 1st-pair part numbers are needed.
- 3-month demand = the higher of the best 3 consecutive months in the last 12, and 3 × the monthly average.
- **Gear data**: data checks, a searchable parts master, and an option to load a revised gear sheet.

## Rules used
- 3-stage ratio: 1st + 2nd + 3rd pair. 2-stage ratio: 1st + 3rd pair only.
- Only the 1st pair depends on frame size. A blank frame cell in the sheet means that combination can't be built.
- When the tooth table and the part number disagree, the part number is used. These cases are listed under Gear data → Data checks.
- Suffix variants (R1, R2, L1, -S) are separate stock items. Accessories such as the PCA017 ring are not included.
- If an uploaded ratio isn't an exact nominal ratio (for example 15), the nearest one is used (14.8) and the row is flagged.
- The plan, stock and any loaded gear sheet are saved only in your own browser (localStorage). Nothing is uploaded to GitHub.

## Stock name mapping (aliases.js)
You can upload the raw ERP stock export, e.g. the "Material Number / QTY" file; it doesn't need cleaning first. Each row is matched in this order:
1. **Verified name**: an exact ERP description already confirmed (from the data_48 clean-up, 74 names).
2. **Code matched**: a JKG code is found anywhere in the text and is in the FH 25–40 reference. Spaces, capitals, ".KG…" typos and odd dashes are handled.
3. **Confirmed alias**: a code listed under `byCode`, for example `"JKGD07767R2": "JKGD07767R"`.

Rows that aren't counted, all shown in the **Stock mapping** panel:
- *Needs confirmation*: a suggested alias in `pending`. To confirm it, move the line from `pending` to `byCode` in aliases.js and commit.
- *Unclear code*: codes that don't follow the JKG pattern.
- *Gear — other FH size*: FH 50 and larger.
- *Not a gear/pinion*: bearings, keys, circlips and so on, which are ignored.

## Put it on GitHub Pages
1. Create a new repository, for example `fh-gearbox-planner`.
2. Upload **all files in this folder**, keeping the `vendor/` and `templates/` folders.
3. Go to Settings → Pages → Source: *Deploy from a branch* → Branch `main`, folder `/ (root)` → Save.
4. After about a minute the site is live at `https://<your-username>.github.io/fh-gearbox-planner/`.

## When the gear data sheet changes
- **Quick (one browser only):** Gear data tab → *Load revised gear sheet*.
- **For everyone:** run `npm i xlsx` and then `node build-data.js "<new sheet>.xlsx"`. This regenerates `data.js`. Commit the new `data.js`.

The sheet layout must stay the same: one tab per size ("FH 25"…), the tooth table on the left, and the part-number table on the right. The right table has frame columns under "1st Pair", then "2nd Pair" and "3rd Pair" columns. Each part cell holds the pinion on the first line and the gear on the second.
