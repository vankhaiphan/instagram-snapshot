# Design

How InstagramSnapshot works and why it's built this way. Keep this file up to date when a design decision changes; the "Decisions" section at the end is where new ones go.

## Goals

1. **Show who came and who left, and when.** A profile's follower/following lists are captured as snapshots; the UI is built around the differences between them.
2. **Every saved snapshot is correct.** Instagram doesn't return the same list twice (see [Fetching a list](#fetching-a-list)). A run that can't tell who left from who Instagram hid is refused, never guessed. A change can show up late, but never falsely.
3. **Local-only.** No backend, no accounts, no telemetry. All data lives in the browser profile's IndexedDB.
4. **No credentials at rest.** What's needed to talk to Instagram is read from the open, logged-in tab for each snapshot and kept in memory only.

## Architecture

A Manifest V3 extension with four contexts:

| Context | Entry | Role |
|---|---|---|
| Background service worker | `src/background/index.ts` | Event wiring, message routing, scheduled-snapshot alarms, notifications, auto-backup alarm |
| Content script | `src/content/content.ts` | Runs on instagram.com: reads credentials, profile info and lists, takes snapshots, shows a shadow-DOM progress overlay |
| Popup | `src/popup/` | Take a snapshot of the profile in the active tab, toggle its schedule |
| Dashboard | `src/dashboard/` | Tracked profiles, history timeline, chart, schedules, backup, data check |

```
src/
├─ background/      # index (wiring), messageRouter, cronScheduler, cronRunner, notifications
├─ content/         # content (wiring), contentMessageRouter (snapshot orchestration), injector, overlay
├─ popup/
├─ dashboard/       # Dashboard, UserDetails, components/
├─ shared-components/
├─ stores/          # Pinia: app (locks, crons, tracked users), ui (toasts, progress), modal
├─ composables/     # useAnalysis, useCronValidation, useTimeFormat
├─ utils/           # database (Dexie), instagram (API client), schemas (zod), backup, autoBackup,
│                   #   integrity, locks, historySummary, logger, ...
├─ constants/
├─ i18n/            # en (source of truth) + vi
├─ types/
└─ tests/           # mirrors src/, one test file per module
```

Each entry file is thin wiring; the logic lives in separately tested modules (`messageRouter`, `cronRunner`, `contentMessageRouter`, ...). `utils/instagram.ts` never imports the database or browser storage. Tests enforce this, so the API client can't persist anything by accident.

**Permissions:** `storage`, `unlimitedStorage`, `alarms`, `activeTab`, `declarativeNetRequest` (lets extension pages show Instagram CDN avatars despite their `Cross-Origin-Resource-Policy` header), `notifications` (scheduled snapshot due), `downloads` (automatic backups). Host permissions: `instagram.com`, `cdninstagram.com`, `fbcdn.net`.

## Data model

Dexie (IndexedDB), database `InstagramSnapshotDB`:

| Table | Key | Content |
|---|---|---|
| `userMetadata` | `id` | Username, display name and avatar URL of every account seen (tracked profiles and the people on their lists) |
| `snapshots` | `++id` | One row per snapshot: `belongToId`, `timestamp`, `isCheckpoint`, `followers`/`following` as `{ add, rem }` id lists, and `profileCounts` |
| `crons` | `uid` | Schedule per profile: interval, last run, due-since, notified flag, last error |
| `settings` | `key` | Non-secret preferences only (auto-backup on/off and interval) |

**Differential storage.** The first snapshot of a profile, and then every 20th, is a *checkpoint*: the full lists, in `add`. The ones in between are *deltas*: who was added and removed since the previous snapshot. A list is rebuilt by replaying the last checkpoint and the deltas after it. Deleting a snapshot also deletes the deltas that depend on it, up to the next checkpoint, so the chain stays valid; the UI highlights those rows before you confirm.

**Profile counts.** Each row also stores `profileCounts: { followers, following }`, the counts shown on the profile when the snapshot was taken (`null` if unknown). The next snapshot needs them to reconcile its list (see below). The field is optional: rows saved before it existed have none.

**Write safety.**
- A snapshot write (metadata upsert + checkpoint/delta row) happens in one Dexie transaction. A failure leaves zero partial rows, and a test proves it.
- Everything parsed from an Instagram response, and everything passed to the database's public write methods, is validated with zod (`utils/schemas.ts`). Invalid data is logged and rejected, never stored.

## Fetching a list

### Credentials and counts

- **Credentials** (`appId`, `csrfToken`, `wwwClaim`) are read from the page for each snapshot and used right away. They are never written to IndexedDB, `browser.storage`, a log line or a file. There's no encryption module because there's nothing at rest to encrypt.
- **Profile counts** come first from the profile page's `<meta property="og:description">`. This is a pure regex, so it also runs in the service worker. Only exact numbers are accepted: an abbreviated count such as `12.5K` counts as unknown. The description must name the right `(@username)`. Two older endpoints serve as fallbacks.

### Passes

Instagram's follow-list endpoint (`api/v1/friendships/{id}/followers|following/`) ends every *pass* normally (no `next_max_id`) after returning only a subset of the list, and a different subset for each `rank_token`. Neither more passes nor a looser tolerance reliably gives the full list, and on some days the coverage is much lower than on others.

So a list is the **union of several passes**:
- 2 run in parallel when the count is known.
- New passes start until the target is reached, or 2 passes in a row add nobody, or 10 passes have run.
- A failing page stops new passes, because more passes into a throttle only make it worse.

**Throttling:**
- A `429` is retried with `Retry-After`-aware, capped, jittered backoff.
- An HTTP 200 with an HTML body (Instagram's soft throttle) is retried 3 times with exponential backoff (8 s × 2ⁿ).
- A JSON body of the wrong shape is a data problem, so it's rejected, not retried.

### Reconciliation (when a previous snapshot exists)

The profile count includes accounts Instagram never lists, for example deactivated ones: one following list showed 109 people at a count of 114, every time. That gap is taken as stable, so the arithmetic below holds. It isn't always: on 2026-12-20 that same list's gap shifted (one of the unlisted dropped out of the count or showed up) on the day someone still followed was hidden, and the count said nobody was hidden. Hence the lookup in the first row.

```
expected = previous list size + (count now − count at the previous snapshot)
hidden   = expected − listed
missing  = people on the previous list that no pass returned
```

Passes stop as soon as `listed ≥ expected`. Then:

| Case | Meaning | Result |
|---|---|---|
| `hidden ≤ 0` | Nobody is hidden, by the count | The missing are looked up anyway with the two searches below (at most 30); anyone found is kept, the rest left; saved |
| `missing ≤ hidden` | The count leaves room for all of them | They're kept, with their stored name and avatar; saved |
| `missing > hidden` | Some of them left, and the list doesn't say which | Read up to 10 passes, then check the missing people's profile pages (below); refused if that doesn't settle it |

**Settling it with targeted checks.** When some of the missing must have left and `hidden` are still counted, three checks run in order, one request per second, at most 30 people. Each check can only *confirm* someone is still counted, never that they left:

1. **The tracked list, searched by name.** Search the tracked profile's own followers (or following) for each missing person's username, the way the web app's search box does. It finds people the plain list hides, private accounts included. Verified 2026-12-18: 6 of 6 listed followers found (4 private), 0 results for a non-follower.
2. **Their own list.** Search each missing person's own following (or followers, for a following list) for the tracked profile, the way the web app's search box does. Found means they still follow. A private account's list can't be searched and comes back empty, which proves nothing. Verified 2026-12-18: found on a public follower, empty on three private ones.
3. **Their profile page**, for those no search found. A deactivated account stays in the count but is never listed, and its page has no `og:description` (Instagram answers HTTP 200 either way).

If exactly `hidden` are confirmed, those are kept and everyone else is recorded as left, private accounts included: the count leaves no room for them. Any other number refuses. Each check runs a control before and after (someone on today's list: a public one for the search, any for the page), because a throttled answer looks like "not found" too. If the search control fails, only the profile pages are used. Residual risk: someone who renamed their account and also unfollowed looks deactivated. They're kept only if the total still matches exactly.

**Asking the person, as a last resort.** When none of the checks settles it on a manual snapshot, the overlay lists the missing people (at most 50) with a link to each profile and asks which are still there. The person checks in the Instagram app (for followers: open their profile, search their Following list for the tracked account) and ticks them. Whoever the checks already found still there comes ticked and can't be unticked: a check that found too few to settle it is still proof for the ones it found, and dropping that proof made the person re-check people the extension had already confirmed. The answer is held to the same arithmetic: at most `hidden` ticked, at least the checks' finds and at least `hidden` minus the unseen allowance (the unticked rest of `hidden` must be counted people never listed), and every find still ticked. "Save nothing" refuses. A scheduled run has nobody to ask, so it refuses. This trades the "never guessed" rule for "never guessed by the extension": what's saved is what the person checked.

**Also refused:**
- A page failed.
- More than 20% of the count would have to be kept.
- Someone who would be kept has no stored username, so they can't be saved again.
- More than 10% of the count are counted people never listed.

New people the passes didn't return yet appear on a later snapshot: late, not false.

**No recorded previous count** (a row saved before counts were stored): the change in the count is unknown, so nobody missing can be judged. If anyone is missing while fewer than the count are listed, the run is refused. Fix such a row by adding its counts through a backup edit and import.

**First snapshot of a profile** (nothing to reconcile against):
- A list within 2% of the count (at least 1) is saved.
- A list short by up to 10% is saved only if it *converged*: 2 passes in a row added nobody and no page failed.
- Anything else is refused.

**Known limit:** if someone leaves on the same day a new follower is hidden, the count doesn't change and the two can't be told apart. The leaver is kept until a run with nobody hidden shows the gap.

A refusal throws `InstagramFetchError` with kind `incomplete` (`fetched`, `expected`, and the page failure as `cause`, if any). Nothing is saved, and the overlay or the schedule's status shows why.

## Scheduled snapshots

- A 30-minute alarm marks schedules as *due* (`dueSince`). Each due schedule shows a badge and one notification; the `notified` flag is persisted, so this survives service-worker restarts.
- Schedules never open tabs on their own. When a logged-in Instagram tab's content script announces itself (`CONTENT_READY`), all due jobs run one at a time, 5–15 s apart, with the same fetch and reconciliation logic as a manual snapshot. Only one catch-up runs at a time: another tab announcing itself mid-run joins the one under way instead of starting a second, which would snapshot the same profiles twice at once (seen 2026-12-18, likely why Instagram answered with HTML pages that day).
- Failures are classified as `not_logged_in | rate_limited | network | invalid_response | unknown`, plus a message, and shown per schedule in the dashboard.

**Locks:** a snapshot in flight holds a lock keyed by the numeric user id. The popup, content script and cron runner all use the same key. Locks live in `browser.storage.session` with a 10-minute timeout as a stuck-lock safety net, and the popup offers "Force unlock".

## Backup, auto-backup and data check

- **Backup file:** one versioned JSON file (current version 2) with every table, `settings` included. Version 1 files (without settings) are still accepted. The whole file is validated before anything is touched: one invalid row rejects the file.
- **Import** is a full replace. The current data is exported and downloaded as a safety net first. The ordering is enforced by a callback (`importBackupWithSafetyNet`), so a caller can't skip it.
- **Auto-backup:** off by default. When enabled, an alarm saves a timestamped backup to the Downloads folder (`browser.downloads`) at the chosen interval.
- **Data check:** a read-only report per profile, covering snapshot and checkpoint counts, a missing checkpoint, a broken chain (the earliest snapshot isn't a checkpoint) and duplicate timestamps. It never repairs anything.

## UI

- **Tokens:** semantic CSS variables in `src/assets/style.css`:
  - `--flow` means came, `--ebb` means left, `--wave` marks an action.
  - They're declared on `:root, :host`, so the content script's shadow DOM gets them too, with dark values under `prefers-color-scheme`.
  - They're mapped into Tailwind with `@theme inline`. Shared component classes are `@utility` blocks, because Tailwind v4 can't `@apply` classes from `@layer components`.
- **Chromium trap:** Chromium injects an unlayered extension-page stylesheet (`body { font-family: system-ui; font-size: 75% }`) that beats anything in a cascade layer. The body rule in `style.css` is therefore a deliberately unlayered `html body`.
- **Headline counts:** a profile's page shows Instagram's own counts from the newest snapshot that recorded them, since that's the number people compare with the profile page. The saved list is often a few shorter (people Instagram counts but never lists, see Reconciliation), so its size is shown under the count whenever the two differ. Snapshots saved before counts were kept fall back to the list size.
- **Chart:** ECharts is tree-shaken (`echarts/core` plus only the line chart, grid, legend, tooltip and canvas renderer) and lazy-loaded with `defineAsyncComponent`. A new series type or option component must be registered in `UserActivityChart.vue`, or ECharts silently ignores it. ECharts 6 puts the legend at the bottom by default, so `top: 0` is set explicitly. The chart reads its colors from the CSS tokens and redraws when the system theme changes.
- **i18n:** English is the source of truth (`as const`). Vietnamese is typed `satisfies LocaleShape<EnglishLocale>`, which has the same keys with every leaf widened to `string`. vue-i18n reads `@` followed by `{` as its linked-message syntax, so a message never puts a literal `@` directly before an interpolation; the caller passes an `@`-prefixed value instead.

## Build

- **Fixed extension ID:** the manifest carries a public `key`, so the extension ID is `koenddhjjafjnpdnkhdkgcepnfedpadb` in every Chromium-based browser, wherever the folder lives. Without it, moving the folder would orphan the data under the old ID. The private key isn't needed (no `.crx` is packed) and isn't kept.
- **Firefox:** `make build-firefox` runs `firefox-patch.js` after the build. It rewrites `background.service_worker` to `background.scripts`, adds `browser_specific_settings.gecko`, and removes `key`. The bundler's native Firefox option doesn't do either rewrite.
- **Dependencies:** added with `pnpm add` and caret ranges, except `@crxjs/vite-plugin` and `typescript`, which are pinned exact because newer majors broke the build or `typescript-eslint`.
- **Checks:** `make ci` (lint, typecheck, tests, build) is the gate.

## Decisions

- **Correctness over coverage.** Refusing a run beats saving a list that would record people as gone who weren't, or as new who were there all along. This drives the reconciliation rules above.
- **Follow-list search isn't used to verify missing people.** The search hides the same people the passes hide: on a low-coverage day it found 2 of 50 people who were still following.
- **With a previous snapshot, passes stop after 4** once keeping the missing would settle the list. Passes 5–10 of a 564-follower list cost 138 requests and added 10 people.
- **The "who doesn't follow back" analysis** reads the stored lists only; it never calls Instagram.
- **Modals report results through a typed callback prop** (for example `onSave`), not through a store field the opener has to watch.
- **`useCronValidation` is the single interval validator** for the popup and the dashboard.
- **`autoBackup.ts` lives in `utils/`:** its settings and alarm calls work from any extension context, and the dashboard needs them directly. Only the `alarms.onAlarm` dispatch is in the background.
- **No dashboard search or sort** yet.
