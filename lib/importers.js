'use strict';

const XLSX = require('xlsx');

// Workbook (.xlsx) buffer -> raw tab rows, reading the five named tabs.
function rawFromWorkbook(buf) {
  const wb = XLSX.read(buf, { type: 'buffer' });
  const raw = { proj: [], fu: [], ship: [], admin: [], orders: [] };
  const want = { Projects: 'proj', 'Follow-ups': 'fu', Shipments: 'ship', Admin: 'admin', Orders: 'orders' };
  for (const [tab, key] of Object.entries(want)) {
    const ws = wb.Sheets[tab];
    if (!ws) continue;
    const all = XLSX.utils.sheet_to_json(ws, { header: 1, blankrows: false, defval: '' });
    raw[key] = all.slice(1); // drop header row
  }
  return raw;
}

// CSV buffer -> the data rows (header dropped) of its single table.
function rowsFromCsv(buf) {
  const wb = XLSX.read(buf, { type: 'buffer' });
  const ws = wb.Sheets[wb.SheetNames[0]];
  if (!ws) return [];
  const all = XLSX.utils.sheet_to_json(ws, { header: 1, blankrows: false, defval: '' });
  return all.slice(1);
}

module.exports = { rawFromWorkbook, rowsFromCsv };
