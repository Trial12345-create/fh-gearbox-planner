# FH Helical Gearbox — Assembly Planner

A static website (no server, no database) for planning in-house assembly of FH 25 / 30 / 35 / 40 gearboxes.

## What it does
- **Part lookup**: choose size, ratio and frame to see the pinion and gear for each pair. A matrix shows every ratio × frame combination that can be built.
- **Build plan**: upload an Excel (Size, Ratio, Frame, Qty) or add rows on screen. The top row has the highest priority.
- **Stock check**: upload an Excel (Part No, Qty). You get:
  - buildable quantity for each row, with stock given to higher rows first;
  - a shortage list;
  - a results download with three sheets: plan results, parts required, and the parts list for each row.
- **Gear data**: data checks, a searchable parts master, and an option to load a revised gear sheet.

## Rules used
- 3-stage ratio: 1st + 2nd + 3rd pair. 2-stage ratio: 1st + 3rd pair only.
- Only the 1st pair depends on frame size. A blank frame cell in the sheet means that combination can't be built.
- When the tooth table and the part number disagree, the part number is used. These cases are listed under Gear data → Data checks.
- Suffix variants (R1, R2, L1, -S) are separate stock items. Accessories such as the PCA017 ring are not included.
- If an uploaded ratio isn't an exact nominal ratio (for example 15), the nearest one is used (14.8) and the row is flagged.
- The plan, stock and any loaded gear sheet are saved only in your own browser (localStorage). Nothing is uploaded to GitHub.

## Put it on GitHub Pages
1. Create a new repository, for example `fh-gearbox-planner`.
2. Upload **all files in this folder**, keeping the `vendor/` and `templates/` folders.
3. Go to Settings → Pages → Source: *Deploy from a branch* → Branch `main`, folder `/ (root)` → Save.
4. After about a minute the site is live at `https://<your-username>.github.io/fh-gearbox-planner/`.

## When the gear data sheet changes
- **Quick (one browser only):** Gear data tab → *Load revised gear sheet*.
- **For everyone:** run `npm i xlsx` and then `node build-data.js "<new sheet>.xlsx"`. This regenerates `data.js`. Commit the new `data.js`.

The sheet layout must stay the same: one tab per size ("FH 25"…), the tooth table on the left, and the part-number table on the right. The right table has frame columns under "1st Pair", then "2nd Pair" and "3rd Pair" columns. Each part cell holds the pinion on the first line and the gear on the second.
