# Timely

A minimal, dark-mode time tracker. React + Mantine Dates/Schedule, bundled with Vite. A small Node server stores your data in SQLite and protects the whole app with one password.

## Run locally

Use Node 22.13+ (Timely uses the built-in `node:sqlite`).

```sh
npm ci
cp .env.example .env.local   # then set TIMELY_PASSWORD
npm run dev
```

Development data is stored in `data/timely.dev.db`.

`npm test` checks the time, restore, auth, API and sync logic. For browser tests, run `npx playwright install chromium` once, then `npm run test:e2e` (or set `CHROMIUM_PATH` to an existing Chromium executable). `npm run build` creates `dist/`; `npm start` serves it with the production server (set `TIMELY_INSECURE_COOKIES=true` only for plain-HTTP local testing).

## Three screens

- **Timer:** A large clock and one round play/stop toggle, with a small optional Project selector below the clock. Search existing projects or type a name and choose Create. Projects, their colors and the current selection are saved on the server. Changing the project while a timer is running assigns that whole session to the new project; completed sessions keep their assignments. The start timestamp persists, including across reloads, closed tabs and device sleep. The running session appears in the calendar after the first minute and grows once per elapsed minute; stopping finalizes one span. Reports and CSV exports include completed sessions.
- **Calendar:** Day, week and month views; Week is the default on desktop and phones, and all seven days fit an iPhone XR. Day and week rows adapt to screen height to show all 24 hours. Drag empty slots to create a span, drag spans to move them, resize their edges in 15-minute steps, or tap one to edit exact start/end, assign or clear its Project, and delete. Older entries can also be assigned a project. Each project's entries share its Mantine color. The Add time button also works without dragging and starts with the timer's selected project. Overlaps are rejected.
- **Reports:** A Mantine MatrixChart activity grid with daily, weekly and monthly resolution. Daily cells follow Monday–Sunday rows and week columns; weekly cells are grouped by month with week-of-month rows; monthly cells show one value per month. Hover for exact Bogotá dates and decimal hours. Select a year to view older data. Daily totals round to the nearest quarter-hour before being summed into weeks/months. No chart legend or month labels. Backup and restore remain below the grid.

All dates are interpreted in America/Bogota even if your device uses another timezone. Reports show decimal hours: 4.5 h means 4 h 30 min.

## Data, password and backups

The server's SQLite database is the source of truth, so every signed-in device sees the same data. Edits appear immediately and save in the background. If the connection drops, unsaved work is kept on that device and retried. If two devices change data before syncing, Timely asks which copy to keep.

`TIMELY_PASSWORD` is required, and the server refuses to start without it. Signed-out visitors only reach the password page. Sessions last 30 days, and changing the password signs out every device.

**Export CSV** on Reports downloads all completed spans from the server with `id,start,end,project` columns. Unassigned projects are blank. Timestamps are ISO 8601 UTC. A running timer is not included; stop it first. Older three-column CSVs still restore.

**Restore backup** uploads the CSV to the server, which validates it and shows what will change before anything is replaced. Full restore replaces all completed spans. Date-range restore replaces whole spans intersecting the selected Bogotá dates and keeps everything else. Confirming applies the change in one database transaction for all devices and discards any running timer. Invalid files never replace existing data.

## Deployment

Timely runs at <https://t.0kb.co> on the same droplet as Budgety and Wordcord. Every push to `main` runs GitHub Actions, which tests, builds and uploads a small release over SSH as the dedicated `timely` user. `deploy/activate-release.sh` switches the `current` symlink, restarts the `timely` service and checks its health. If that fails, the previous release is restored. The last five releases are kept.

Caddy proxies `t.0kb.co` to `127.0.0.1:3210`. The password (`.env`) and database (`timely.db`) live in `/var/www/timely/shared`, outside releases.

`deploy/setup-server.sh` prepares a server once and is safe to re-run. The workflow needs the `SSH_HOST`, `SSH_PORT`, `SSH_PRIVATE_KEY` and `SSH_KNOWN_HOSTS` repository secrets.

To change the password, edit `/var/www/timely/shared/.env` and run `sudo systemctl restart timely`. This signs out every device.

On iPhone, open the site in Safari and choose **Share → Add to Home Screen** for a full-screen app.

Use **Export CSV** regularly. For a full database copy, use SQLite's `.backup` command on `timely.db`.
