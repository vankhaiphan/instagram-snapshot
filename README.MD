# 📸 InstagramSnapshot

A browser extension that tracks an Instagram profile's followers and following over time, and shows you **who came and who left, and when**.

- **Local-only.** No server, no account, no telemetry. Everything stays in your browser's IndexedDB.
- **No stored credentials.** What's needed to talk to Instagram is read from your open, logged-in Instagram tab for each snapshot and kept in memory only.
- **Correct, or nothing.** Instagram doesn't return the same follower list twice. Every snapshot is checked against the profile's counts and the previous snapshot. If it can't tell who really left from who Instagram hid that day, it saves nothing rather than show you fake unfollows.

> Unofficial and not affiliated with Instagram or Meta. It reads the same data the Instagram web app shows you while you're logged in, at a human pace. Use it on your own account, at your own risk, and in line with Instagram's terms.

## Features

- **Snapshots** of any profile you can see: one click from the toolbar popup, or on a schedule.
- **History timeline** per profile: 👋 who started following, 💔 who stopped, ➕/➖ who the profile followed or unfollowed, with an activity chart.
- **Who doesn't follow back**, at any point in the history.
- **Scheduled snapshots** that never open tabs on their own: when one is due you get a notification, and it runs the next time you have Instagram open.
- **Backup & restore** to a JSON file, with an automatic safety-net backup before every import, plus optional automatic backups to your Downloads folder.
- **Data check** that reports problems in the stored history without touching it.
- English and Vietnamese, light and dark.

## Install

There's no store listing yet: build it and load it unpacked.

**Requirements:** Node 24 (see `.nvmrc`) and pnpm (`corepack enable`).

```bash
pnpm install
make build           # -> dist/
```

**Chrome, Brave, Edge and other Chromium browsers**
1. Open `chrome://extensions` (or `brave://extensions`, …) and turn on **Developer mode**.
2. Click **Load unpacked** and select the `dist/` folder.

The extension ID is always `koenddhjjafjnpdnkhdkgcepnfedpadb`, wherever the folder lives, so rebuilding or moving the folder keeps your data. **Removing the extension deletes its data**: export a backup first.

**Firefox**
1. `make build-firefox`
2. Open `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on** → select `dist/manifest.json`.

To update: pull, `make build`, then click ⟳ on the extension's card.

## Use

1. Open a profile on instagram.com while logged in.
2. Click the toolbar icon → **Take snapshot**. A progress overlay shows on the page.
3. Open the **Dashboard** from the popup to see the history.

The first snapshot of a profile is its starting point; changes appear from the second one on.

**When a snapshot is refused.** You'll see "Instagram only returned X/Y … nothing was saved". This is the extension protecting your history, not a bug: Instagram hid part of the list that day, and saving it would have recorded people as gone. Try again later; coverage varies by day and by session.

**Scheduled snapshots.** Turn on "Automatic snapshots" in the popup (or in the dashboard's "Settings & data") and pick an interval in hours. When a schedule is due you get a badge and one notification; the snapshot runs the next time a logged-in Instagram tab is open, one profile at a time.

## Backup & restore

In the dashboard, under "Settings & data":
- **Export** saves everything (profiles, snapshots, schedules, settings) to one JSON file.
- **Import** replaces all local data with a file's contents. Before replacing, it downloads a safety-net backup of what you had. A malformed file is rejected before anything is touched.
- **Automatic backups** (off by default) save a timestamped file to your Downloads folder on an interval.

## Privacy

- No servers, no analytics, no third parties: the extension only talks to instagram.com and its image CDN.
- Credentials (`appId`, CSRF token, session claim) are read from the active Instagram tab for each snapshot, used immediately, and never written anywhere: not IndexedDB, not `browser.storage`, not logs.
- Tracked data lives in this browser profile's IndexedDB only.

## Development

```bash
make dev             # vite dev server with HMR (popup/dashboard; background/content need a reload)
make build           # production build -> dist/
make build-firefox   # production build patched for Firefox -> dist/
make lint            # / make lint-fix
make typecheck
make test            # single run   (make test-watch, make test-coverage)
make ci              # lint + typecheck + test + build
```

- [`docs/DESIGN.md`](docs/DESIGN.md): architecture, data model, how lists are fetched and reconciled, and the decisions behind them.
- [`CLAUDE.md`](CLAUDE.md): working conventions and the rules every change must follow (also read by coding agents).

Stack: Vue 3, TypeScript, Vite + `@crxjs/vite-plugin`, Pinia, Dexie, Tailwind CSS 4, ECharts, zod, Vitest.

## License

[MIT](LICENSE).
