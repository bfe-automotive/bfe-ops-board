'use strict';

const { google } = require('googleapis');
const cfg = require('./config');

function makeAuth() {
  const scopes = ['https://www.googleapis.com/auth/spreadsheets'];
  if (cfg.GOOGLE_SA_JSON) return new google.auth.GoogleAuth({ credentials: JSON.parse(cfg.GOOGLE_SA_JSON), scopes });
  return new google.auth.GoogleAuth({ scopes });
}
let _api = null;
function api() { if (!_api) _api = google.sheets({ version: 'v4', auth: makeAuth() }); return _api; }

async function getValues(sheetId, range) {
  const r = await api().spreadsheets.values.get({ spreadsheetId: sheetId, range });
  return r.data.values || [];
}
async function setCell(sheetId, range, value) {
  await api().spreadsheets.values.update({ spreadsheetId: sheetId, range, valueInputOption: 'RAW', requestBody: { values: [[value]] } });
}

// Read the five tabs into raw row arrays.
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

module.exports = { getValues, setCell, loadRaw };
