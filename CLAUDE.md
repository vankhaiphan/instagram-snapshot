# CLAUDE.md — working conventions for this repo

For any agent (or human) working on `instagram-snapshot`. Read `docs/DESIGN.md` first for how it works and why; this file is the short, operational version: the stack, the layout, and the rules that must not be broken.

## What this is

A local-only Manifest V3 browser extension that tracks Instagram follower/following lists over time and shows who came and who left. Single user, single machine, no backend, no accounts server.

## Stack

Vue 3 (Composition API, `<script setup>`) + TypeScript (`strict: true`) + Vite + `@crxjs/vite-plugin` + Pinia + Dexie (IndexedDB) + Tailwind CSS 4 + ECharts + `webextension-polyfill` + `zod` (validation) + Vitest/happy-dom/`@testing-library/vue`/`fake-indexeddb` + pnpm.

## Folder structure

```
src/
├─ background/     # service worker entry + message router + cron scheduler/runner + notifications
├─ content/        # injected into instagram.com: page scraping, snapshot orchestration, shadow-DOM overlay
├─ popup/          # extension toolbar popup (manual snapshot trigger)
├─ dashboard/      # full-page UI: tracked users, history, charts, cron management, backup/integrity panels
├─ shared-components/
├─ stores/         # Pinia: app state (locks/crons/tracked users), UI (toasts/progress), modal
├─ composables/    # useAnalysis, useCronValidation, useTimeFormat
├─ utils/          # database (Dexie), instagram (API client), schemas (zod), backup, integrity, logger, etc.
├─ constants/
├─ i18n/           # en (source of truth) + vi, vi type-checked against en
├─ types/
└─ tests/          # mirrors src/, one test file per module
```

## Make commands

```
make dev             # vite dev server (HMR for popup/dashboard only)
make build           # production build -> dist/
make build-firefox   # production build, Firefox-patched -> dist/
make lint / lint-fix
make typecheck       # vue-tsc --noEmit
make test            # single run
make test-watch      # watch mode
make test-coverage
make ci              # lint + typecheck + test + build — run this before saying work is done
```

## Key rules (non-negotiable)

1. **Credentials are in-memory only, ever.** `appId`/`csrfToken`/`wwwClaim` (or whatever a future Instagram API needs) are re-derived from the live, logged-in Instagram tab for each snapshot and used immediately. They must never be written to IndexedDB, `browser.storage`, a log line, or a file. There is no encryption module because there is nothing at rest to encrypt. If you find yourself adding one, stop.
2. **Every saved snapshot must be correct.** Never accept a list that could record someone as gone who wasn't (or new who was there all along). When a run can't tell, it refuses (`InstagramFetchError` kind `incomplete`). A change may show up late, never falsely. See `docs/DESIGN.md`, "Reconciliation".
3. **Run `make ci` before saying work is done.** Lint, typecheck, tests and build must all be green. If something in the stack doesn't cooperate, fix it and note the deviation; don't skip the gate.
4. **No floating dependency versions.** Every new dependency goes in via `pnpm add` (real resolution, not hand-typed versions) with a normal caret range, **except** packages that have caused pin-related pain (currently `@crxjs/vite-plugin`, `typescript`), which are pinned exact (`--save-exact`). Ask before adding any new dependency.
5. **`no-console` is enforced unconditionally.** Use `createLogger(scope)` from `utils/logger.ts` everywhere. The only files allowed to touch `console.*` directly are `utils/logger.ts` and the Node build script `firefox-patch.js`, both carved out in `eslint.config.js`.
6. **Validate at the boundary.** Anything parsed from an Instagram API response, or written through the database's public write methods, goes through a `zod` schema (`utils/schemas.ts`). Invalid data is logged and rejected, never stored.
7. **Snapshot writes are atomic.** Any write that touches more than one row/table for a single logical snapshot happens inside one Dexie transaction. A failing write must leave zero partial rows; this needs a test, not just an implementation.
8. **Keep `docs/DESIGN.md` current.** A new design decision or a change to an existing one goes into it (its "Decisions" section, or the section it changes), not only into a commit message.
9. **No real account data in the repo.** Tests, comments and docs use placeholder usernames and ids, never real Instagram accounts. Real-world test notes stay in `.scratch/`, which is gitignored.

## Agent skills

### Issue tracker

Issues live as local markdown files under `.scratch/<feature-slug>/` (gitignored, never pushed). See `docs/agents/issue-tracker.md`.

### Triage labels

The five default roles, each label named after its role (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`), recorded as a `Status:` line in each issue file. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the repo root, created only when a term or decision is settled. See `docs/agents/domain.md`.
