'use strict';

// Loads a local .env in development; a no-op in the container (config comes from
// the compose environment).
require('dotenv').config();

const path = require('path');

module.exports = {
  PORT: parseInt(process.env.PORT || '3000', 10),
  TRUST_PROXY: process.env.TRUST_PROXY || 'true',
  USER_HEADER: (process.env.USER_HEADER || 'x-forwarded-user').toLowerCase(),
  OWNER_EMAILS: (process.env.OWNER_EMAILS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
  DEV_USER: (process.env.DEV_USER || '').trim().toLowerCase(),
  // Writable volume for the SQLite db + uploaded logo.
  DATA_DIR: process.env.DATA_DIR || path.join(__dirname, '..', 'data'),
  // Seeds settings.source_sheet_id on first run only.
  SHEET_ID: (process.env.SHEET_ID || '').trim(),
  GOOGLE_SA_JSON: process.env.GOOGLE_SA_JSON || '',
  // GOOGLE_APPLICATION_CREDENTIALS is read directly by google-auth if set.
  LOGO_MAX_BYTES: 1024 * 1024, // 1 MB
};
