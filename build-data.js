// node build-data.js <sheet.xlsx>  -> writes site/data.js
const XLSX = require('xlsx');
const fs = require('fs');
const path = require('path');
const { parseWorkbook } = require('./parser.js');
const file = process.argv[2];
const wb = XLSX.readFile(file);
const data = parseWorkbook(XLSX, wb, 'Fh_revised.xlsx');
fs.writeFileSync(path.join(__dirname, 'data.js'),
  '/* Embedded FH gear data — generated from ' + data.source + ' */\nwindow.FH_DATA = ' + JSON.stringify(data) + ';\n');
for (const s in data.sizes) console.log('FH', s, 'frames', data.sizes[s].frames.join(','), 'ratios', data.sizes[s].ratios.length);
console.log('warnings:'); data.warnings.forEach((w) => console.log(' ', w.size, w.ratio, w.msg));
