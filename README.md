# Ops Board

A generic, self-hosted operations board (Kanban). Un-branded and configurable:
name, logo, theme, data source, and access are all set at runtime. Built for a
single container behind a reverse proxy with forward-auth.

- **Stack:** Node.js + Express + SortableJS, SQLite (better-sqlite3), served as one container.
- **Data modes (set in Settings):**
  - **Sheets-live** — reads/writes a Google Sheet directly (edits reflect in the sheet).
  - **Database** — import a Google Sheet / Excel / CSV into SQLite; the board runs on the DB.
- **Store:** SQLite at `DATA_DIR/opsboard.db` holds settings, access, section order,
  logo metadata, and (in database mode) the card data. Uploaded logo lives beside it.
- **Auth:** none built in. Put Google auth in front via your reverse proxy; the app
  reads the signed-in user from a header and maps it to a role.

## First-run setup (v2.2+)

A brand-new install (no data, no `OWNER_EMAILS`) opens a **setup wizard**: the first
person to sign in through the proxy claims **owner**, names the board, picks a theme,
chooses a data source (blank DB, import, connect a Google Sheet, or create one), and
optionally turns on scheduled backups. Existing installs (data present, a configured
sheet, or `OWNER_EMAILS` set) skip the wizard automatically on upgrade.

## Roles

- **Owners** are always editors and the only accounts that can open **Settings**
  (General, Data source, Access, Backups). Owners come from `OWNER_EMAILS` (env,
  optional) **and/or** are claimed/added in-app (Settings → Access). At least one
  in-app owner must always remain.
- **Editors / viewers** are managed in Settings → Access (stored in SQLite). Default
  is viewer. Add a whole domain as `@example.com`. Enforced server-side.

## Lanes

Fixed set: **pipeline**, **follow-ups**, **shipments**, **orders**, **admin**.
Pipeline and follow-ups are editable (drag to change stage, writes to the source);
the rest are read-only. Editors can drag whole **sections** to reorder them (persists).
Owners can rename sections and hide the ones they don't use (Settings → General → Sections,
v2.3+). Hidden sections keep their cards; at least one section stays visible.

### Update-age badges (v2.4+)

Cards on the dated lanes (**follow-ups**, **shipments**, **admin**, **orders**) show an
**age badge** ("9d ago") derived from their date field — "Last update" for follow-ups /
shipments / admin, "Placed" for orders. It's color-coded: green under 7 days, amber at
7+, red at 14+. The date is parsed from the cell text (a leading `YYYY-MM-DD:` is ideal;
an `M/D` elsewhere in the note also works; cells with no date show no badge). Hover shows
the exact date.

When an editor drags a **follow-up** to a new stage, the board asks whether to mark it
updated today; on yes it prepends `YYYY-MM-DD: → <stage>` to the "Last update" cell
(keeping the old note), which resets the age badge. Move endpoint: `POST /api/followup/stamp`.

## Settings (owner-only, in-app)

- **General:** board name, logo upload (png/jpg/svg/webp, ≤1 MB — also the browser tab
  favicon; without a logo the favicon is an auto-generated accent-colored badge), default theme,
  and **Sections** (rename or hide each lane; a blank name resets it to the default).
- **Data source:** a single chooser to set/switch the source — Database (blank), Database
  (import from Google Sheet link/ID, Excel, or CSV), connect an existing Google Sheet, or
  create a new one. Import replaces the DB data. Accepts a full Sheets URL or a bare ID.
- **Access:** manage owners (add/remove in-app owners) and editors/viewers.
- **Backups:** scheduled daily backups with a daily/weekly/monthly (GFS) retention policy,
  "Back up now", a list of on-disk backups with download, restore from a backup file
  (a safety backup is taken first), and export the current DB. Backups live in
  `DATA_DIR/backups/` (on the mounted volume).

Themes include two BFE Automotive brand themes (**BFE Light**, **BFE Dark**).

## Local development (your PC)

```
npm install
copy .env.example .env
npm start
```

Edit `.env` (set `DEV_USER` to your email), put the service-account key at
`credentials/bfe-sa.json`. Open http://localhost:3000. `DEV_USER` stands in for the
signed-in user locally (no auth proxy). SQLite + logo land in `./data`.

Test the container image before pushing (PowerShell):

```
docker build -t ops-board:dev .
docker run --rm -p 3000:3000 --env-file .env -e DATA_DIR=/data -e GOOGLE_APPLICATION_CREDENTIALS=/run/secrets/sa.json -v ${PWD}/data:/data -v ${PWD}/credentials/bfe-sa.json:/run/secrets/sa.json:ro ops-board:dev
```

## Release (PC -> GitHub -> GHCR)

Bump `version` in `package.json`, then:

```
git add .
git commit -m "..."
git tag v2.0.0
git push && git push --tags
```

Actions builds and pushes `ghcr.io/bfe-automotive/bfe-ops-board:<version>` + `:latest`.

## Deploy (udms)

Pulls from GHCR; never builds on udms. Service file: `compose/udms/bfe-ops-board.yml`.
Needs a **writable volume** (`$DOCKERDIR/appdata/bfe-ops-board:/data`) and the
service-account **secret** (`bfe_ops_board_sa`). Env in `~/Docker/.env`:

```
BFE_OPS_BOARD_SHEET_ID=1a0tvY_6xiNrxELm1MSDszlrboTfdTGuOAH96DNdUMOI
BFE_OPS_BOARD_PORT=3000
BFE_OPS_BOARD_OWNERS=jesse@bfeautomotive.com
BFE_OPS_BOARD_VERSION=2.0.0
```

Deploy a version: set `BFE_OPS_BOARD_VERSION`, then `dcpull && dcup`.

## Environment variables

| Var | Purpose |
|---|---|
| `PORT` | Listen port (default 3000). |
| `DATA_DIR` | Writable dir for SQLite + logo (`/data` in the container). |
| `TRUST_PROXY` | Trust `X-Forwarded-*` (true). |
| `USER_HEADER` | Header carrying the signed-in email (`x-forwarded-user`). |
| `OWNER_EMAILS` | Comma list of owners. |
| `SHEET_ID` | Seeds the data source on first run only. |
| `GOOGLE_APPLICATION_CREDENTIALS` | Service-account key path (Sheets modes). |
| `DEV_USER` | Local dev only — stands in for the signed-in user. |

## First-run / migration

On first start with an empty `DATA_DIR`: creates `opsboard.db`, seeds settings from
env (`SHEET_ID` -> source, `sheets-live` mode), seeds default lane order, and imports
any existing **Access** tab rows from the sheet into the DB. In sheets-live mode the
board then behaves exactly as before — just de-branded and configurable.

## Sheet layout (sheets-live mode and Google/Excel import)

Tabs: `Projects` (A Code … H Board Stage), `Follow-ups` (… H Stage), `Shipments`,
`Admin`, `Orders`. CSV import targets one lane you pick.
