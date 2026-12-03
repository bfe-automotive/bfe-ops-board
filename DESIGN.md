# Ops Board — Design Spec (v2: generic, multi-source, DB-backed)

Status: **DRAFT for approval.** No code is written against this yet.

## 1. Goals

- **Un-branded, reusable.** No hardcoded company name, logo, colors, or sheet. All
  of that is configuration. Default name is "Ops Board".
- **Pluggable data sources.** Google Sheet, Excel (.xlsx), CSV, or an internal
  database populated by importing one of those.
- **SQLite as the operational store** for app config (settings, access, section
  order, logo metadata) and — in database mode — the card data too.
- **In-app Settings** (owner-only): board name, logo upload, data source, default
  theme, section order.
- The six UI changes (logo, click-to-reload, Access OK button, data-source link,
  draggable sections, multiple themes).

### Non-goals (explicitly out of scope for v2)

- Arbitrary user-defined boards/columns. The lane model stays fixed: **pipeline**,
  **follow-ups**, **shipments**, **orders**, **admin**. (Generalizing to arbitrary
  schemas is a future v3 if ever wanted.)
- Multi-tenant / multiple boards per instance. One board per container.

## 2. Architecture

```
Browser (SortableJS UI)
   |  HTTP (behind your reverse proxy + forward-auth)
Express app
   |            |                 |
 Config store   Card store        Source adapters
 (SQLite,       (depends on       - sheets-live  (read+write Google Sheet)
  always)        mode, below)     - import       (Sheet/Excel/CSV -> SQLite)
```

SQLite file lives on a **writable volume**: `/data/opsboard.db`. The uploaded logo
lives at `/data/logo.<ext>`. On udms that volume is
`/home/jbeauc/docker/appdata/bfe-ops-board` -> `/data`.

### Two data-source modes (chosen in Settings)

- **Sheets-live** — the board reads and writes the Google Sheet directly, exactly
  like today ("the sheet is the source of record; drags reflect in the sheet").
  SQLite holds only app config.
- **Database** — you import a Google Sheet / Excel / CSV into SQLite once (re-run
  anytime). The board then reads/writes SQLite. Optional one-way **export back** to
  a Google Sheet if you want the sheet kept in sync. Excel/CSV are import-only
  (no reliable concurrent write-back to a flat file).

This preserves your original live-sheet workflow as one mode, and adds the DB path.

## 3. SQLite schema

```
settings(key TEXT PRIMARY KEY, value TEXT)
access(email TEXT PRIMARY KEY, role TEXT CHECK(role IN ('editor','viewer')), note TEXT)
lanes(key TEXT PRIMARY KEY, title TEXT, position INTEGER, editable INTEGER)   -- section order + labels
cards(
  id INTEGER PRIMARY KEY,
  lane TEXT,                 -- pipeline | followups | shipments | orders | admin
  code TEXT,                 -- e.g. P008 (nullable)
  title TEXT,
  subtitle TEXT,
  stage TEXT,                -- pipeline/followups stage; null for read-only lanes
  position INTEGER,
  data TEXT                  -- JSON for lane-specific extra fields
)
import_log(id INTEGER PRIMARY KEY, source_type TEXT, ran_at TEXT, row_count INTEGER, note TEXT)
```

In **Sheets-live** mode, `cards` is unused (data comes from the sheet); `settings`,
`access`, `lanes` are still used for config.

## 4. Settings (keys in `settings`)

| key | meaning | default |
|---|---|---|
| `board_name` | title shown top-left | `Ops Board` |
| `logo_path` | uploaded logo file on the volume | (none; show text name) |
| `source_mode` | `sheets-live` or `database` | `sheets-live` |
| `source_sheet_id` | Google Sheet id (both modes) | from `SHEET_ID` env on first run |
| `source_link` | URL the data-source label links to | derived from sheet id |
| `default_theme` | starting theme | `system` |
| `lane_order` | JSON array of lane keys | pipeline, followups, shipments, orders, admin |

## 5. Settings & import UI (owner-only)

- **Settings panel** (gear button, like Access): board name, logo upload, default
  theme, data-source mode + source picker, and a "Re-import now" button in DB mode.
- **Import**: owner picks Google Sheet (id) / uploads an .xlsx / uploads a .csv ->
  server parses and populates `cards`. Shows a summary (rows per lane) + writes
  `import_log`.
- Access panel gets an **OK/Close** button (feature #3).

## 6. The six UI features

1. **Logo** — configurable; uploaded image or the board-name text. Neutral default.
2. **Click logo / board name -> reload** the page.
3. **Access panel OK/Close button** instead of toggling the Access button.
4. **Data-source label is a link** to `source_link` (the sheet/source).
5. **Draggable sections** — reorder lanes; persists to `lane_order` (global, owner/editor).
6. **Themes** — a set (e.g. System, Light, Dark, Slate, Midnight, Solarized),
   chosen per-viewer (localStorage) with an owner-set default (`default_theme`).

## 7. API (additions / changes)

```
GET  /api/board            board data + role + settings (name, logo, theme, lane order, source link)
POST /api/pipeline/move    editor; mode-aware (sheet or SQLite)
POST /api/followup/move    editor; mode-aware
GET/POST /api/access       owner (unchanged, now SQLite-backed)
GET/POST /api/settings     owner; read/update settings
POST /api/settings/logo    owner; multipart upload -> /data/logo.*
POST /api/import           owner; body = {source_type, sheet_id | file} -> populate SQLite
GET  /logo                 serves the uploaded logo
```

## 8. Config / env (container)

```
PORT=3000
TRUST_PROXY=true
USER_HEADER=x-forwarded-user
OWNER_EMAILS=...                     # bootstrap owners (always editor, manage settings/access)
GOOGLE_APPLICATION_CREDENTIALS=...   # service account (for Sheets modes)
DATA_DIR=/data                       # SQLite + logo live here (volume)
SHEET_ID=...                         # seeds settings.source_sheet_id on first run only
```

Compose adds one volume: `$DOCKERDIR/appdata/bfe-ops-board:/data`.

## 9. Dependencies added

- `better-sqlite3` (synchronous SQLite, simple + fast for this scale)
- `multer` (logo + file-import uploads)
- `xlsx` (parse .xlsx) and a CSV parse (xlsx handles CSV too, or `csv-parse`)

## 10. Migration from current v1

- First run with an empty `/data`: create `opsboard.db`, seed `settings` from env
  (`SHEET_ID` -> `source_sheet_id`, `source_mode=sheets-live`), seed `lanes` with
  the default order, and import existing **Access** rows from the sheet into the
  `access` table (so your current editors/viewers carry over).
- In `sheets-live` mode nothing about your current sheet changes; the board behaves
  as it does now, just de-branded and configurable.

## 11. Build order (one shipped release, internal sequence)

1. SQLite config store + `/data` volume + env.
2. Adapter interface; refactor current Sheets code into the `sheets-live` adapter.
3. Settings API + Settings panel; de-brand the UI (name/logo/theme from settings).
4. The six UI features.
5. Import adapters (Sheet/Excel/CSV -> SQLite) + `database` mode + the `cards` store.
6. Optional export-back-to-Sheet (DB mode).
7. Docs + version bump + tag.

## 12. Decisions (confirmed 2026-12-03)

- **Both modes kept:** `sheets-live` and `database`.
- **No write-back/sync to the Google Sheet.** Instead, a **DB export/backup**: owners
  can download the SQLite file (`GET /api/export`). Import is one-way (source -> DB).
- **Themes:** System / Light / Dark / Slate / Midnight / Solarized (neutral set).
- **Logo:** max ~1 MB; png / jpg / svg / webp.
- **Access is folded into the Settings panel** — one owner-only panel with sections:
  General, Data source, Access, Backup. No separate Access button.
