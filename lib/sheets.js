'use strict';

const { google } = require('googleapis');
const cfg = require('./config');

// spreadsheets: read/write cells. drive.file: create a new spreadsheet and share
// the files this app creates (needed by "Create Google Sheet").
const SCOPES = ['https://www.googleapis.com/auth/spreadsheets', 'https://www.googleapis.com/auth/drive.file'];

function makeAuth() {
  if (cfg.GOOGLE_SA_JSON) return new google.auth.GoogleAuth({ credentials: JSON.parse(cfg.GOOGLE_SA_JSON), scopes: SCOPES });
  return new google.auth.GoogleAuth({ scopes: SCOPES });
}
let _auth = null;
function auth() { if (!_auth) _auth = makeAuth(); return _auth; }
let _api = null;
function api() { if (!_api) _api = google.sheets({ version: 'v4', auth: auth() }); return _api; }

async function getValues(sheetId, range) {
  const r = await api().spreadsheets.values.get({ spreadsheetId: sheetId, range });
  return r.data.values || [];
}
async function setCell(sheetId, range, value) {
  await api().spreadsheets.values.update({ spreadsheetId: sheetId, range, valueInputOption: 'RAW', requestBody: { values: [[value]] } });
}
async function loadRaw(sheetId) {
  const [proj, fu, ship, admin, orders] = await Promise.all([
    getValues(sheetId, 'Projects!A2:H'),
    getValues(sheetId, "'Follow-ups'!A2:H"),
    getValues(sheetId, 'Shipments!A2:E'),
    getValues(sheetId, 'Admin!A2:D'),
    getValues(sheetId, 'Orders!A2:E'),
  ]);
  return { proj, fu, ship, admin, orders };
}

// Create a new, properly-formatted spreadsheet (the five lane tabs + Access),
// write header rows, and share it with the owner emails. Returns { sheetId, url }.
async function createFormattedSheet(title, ownerEmails) {
  const res = await api().spreadsheets.create({
    requestBody: {
      properties: { title: title || 'Ops Board Data' },
      sheets: ['Projects', 'Follow-ups', 'Shipments', 'Admin', 'Orders', 'Access'].map((t) => ({ properties: { title: t, gridProperties: { frozenRowCount: 1 } } })),
    },
  });
  const sheetId = res.data.spreadsheetId;
  await api().spreadsheets.values.batchUpdate({
    spreadsheetId: sheetId,
    requestBody: {
      valueInputOption: 'RAW',
      data: [
        { range: 'Projects!A1:H1', values: [['Code', 'Name', 'Kind', 'Status', 'Start date', 'Description', 'Notes', 'Board Stage']] },
        { range: "'Follow-ups'!A1:H1", values: [['Date opened', 'Company / Contact', 'Email / Channel', 'Re', 'Status', 'Next action', 'Last update', 'Stage']] },
        { range: 'Shipments!A1:E1', values: [['Item', 'Source', 'Detail', 'Status', 'Updated']] },
        { range: 'Admin!A1:D1', values: [['Item', 'Detail', 'Status', 'Updated']] },
        { range: 'Orders!A1:E1', values: [['Order', 'Customer', 'Items', 'Status', 'Placed']] },
        { range: 'Access!A1:C1', values: [['Email', 'Role', 'Note']] },
      ],
    },
  });
  const drive = google.drive({ version: 'v3', auth: auth() });
  for (const em of (ownerEmails || [])) {
    try { await drive.permissions.create({ fileId: sheetId, sendNotificationEmail: false, requestBody: { type: 'user', role: 'writer', emailAddress: em } }); } catch (e) { /* continue */ }
  }
  return { sheetId, url: `https://docs.google.com/spreadsheets/d/${sheetId}/edit` };
}

module.exports = { getValues, setCell, loadRaw, createFormattedSheet };
