'use strict';

const cfg = require('./config');
const dbm = require('./db');

// Resolve the caller's role. Owners (env) are always editors. Then the Access
// table: exact email, then an "@domain" entry. Default viewer.
function roleFor(req) {
  const email = String(req.headers[cfg.USER_HEADER] || cfg.DEV_USER || '').trim().toLowerCase();
  // Owner = configured via env OR claimed/added in-app (stored in the access table).
  if (email && (cfg.OWNER_EMAILS.includes(email) || dbm.isOwner(email))) return { email, role: 'editor', owner: true };
  let role = 'viewer';
  if (email) {
    const direct = dbm.getAccessRole(email);
    if (direct === 'editor' || direct === 'viewer') role = direct;
    else {
      const dom = '@' + (email.split('@')[1] || '');
      const byDomain = dbm.getAccessRole(dom);
      if (byDomain === 'editor' || byDomain === 'viewer') role = byDomain;
    }
  }
  return { email, role, owner: false };
}

module.exports = { roleFor };
