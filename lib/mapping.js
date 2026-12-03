'use strict';

// Converts raw tab rows (arrays of cells) into normalized lane items.
// Shared by the sheets-live adapter and the importer. The column layout matches
// the Project Register tabs:
//   Projects:   A Code, B Name, C Kind, D Status, ... H Board Stage
//   Follow-ups: A Date, B Company, C Channel, D Re, E Status, F Next, G Updated, H Stage
//   Shipments:  Item, Source, Detail, Status, Updated
//   Admin:      Item, Detail, Status, Updated
//   Orders:     Order, Customer, Items, Status, Placed
// `rowNum` is the sheet row (for sheets-live write-back); importers ignore it.

function pipelineFrom(rows) {
  return rows
    .map((r, i) => ({ rowNum: i + 2, code: (r[0] || '').trim(), name: r[1] || '', note: r[3] || '', stage: (r[7] || '').trim() }))
    .filter((p) => /^P\d/i.test(p.code));
}
function followupsFrom(rows) {
  return rows
    .map((r, i) => ({ rowNum: i + 2, company: r[1] || '', re: r[3] || '', status: r[4] || '', next: r[5] || '', updated: r[6] || '', stage: (r[7] || '').trim() || 'Waiting' }))
    .filter((f) => f.company);
}
function shipmentsFrom(rows) {
  return rows.filter((r) => r[0]).map((r) => ({ item: r[0] || '', source: r[1] || '', detail: r[2] || '', status: r[3] || '', updated: r[4] || '' }));
}
function adminFrom(rows) {
  return rows.filter((r) => r[0]).map((r) => ({ item: r[0] || '', detail: r[1] || '', status: r[2] || '', updated: r[3] || '' }));
}
function ordersFrom(rows) {
  return rows.filter((r) => r[0]).map((r) => ({ order: r[0] || '', customer: r[1] || '', items: r[2] || '', status: r[3] || '', placed: r[4] || '' }));
}

// Assemble the normalized board from the five tabs' raw rows.
function assembleBoard(raw) {
  return {
    pipeline: pipelineFrom(raw.proj || []),
    followups: followupsFrom(raw.fu || []),
    shipments: shipmentsFrom(raw.ship || []),
    orders: ordersFrom(raw.orders || []),
    admin: adminFrom(raw.admin || []),
  };
}

// Tab name -> which parser. Used by the file importer (xlsx/csv sheets).
const TAB_PARSERS = {
  Projects: 'pipeline',
  'Follow-ups': 'followups',
  Shipments: 'shipments',
  Admin: 'admin',
  Orders: 'orders',
};

module.exports = { pipelineFrom, followupsFrom, shipmentsFrom, adminFrom, ordersFrom, assembleBoard, TAB_PARSERS };
