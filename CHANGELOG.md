# Changelog

## [12.7.0] - 2026-12-10

### 🚀 Upgrades & New Features
- **Settings follow the sectioned layout:** a section list on the left (Playlists, Automation, stats.fm, Data, About)
  and one page on the right, each with its own title and description.
- **Checkboxes render as switches** in Settings, matching the reference dialog.

### 🐛 Bug Fixes & Corrections
- None in this release.

### 🔌 Addons & Extensions
- Nothing new.

### 🛠️ Maintenance & Refactoring
- Every existing control and handler is unchanged; only the container and the row alignment moved.

### 🤝 Credits & Acknowledgments
- **Listening Stats (Xndr2)** — the settings layout this follows.

## [12.6.0] - 2026-12-10

### 🚀 Upgrades & New Features
- **The update dialog now follows the Listening Stats pattern.** Release notes are rendered from the changelog with
  their headings and bullets, the terminal command sits in a copyable block, "Open the release on GitHub" is a link
  at the bottom, and *Later* snoozes the prompt for three days.
- Esc, the ✕ button, and a click outside the dialog all dismiss it.

### 🐛 Bug Fixes & Corrections
- Release-note extraction used a hand-built regular expression that never matched a bracketed heading; it now scans
  the changelog for the heading containing the version.

### 🔌 Addons & Extensions
- Nothing new.

### 🛠️ Maintenance & Refactoring
- The Command/Copy helper uses `Spicetify.Platform.ClipboardAPI` when present, with the clipboard API as fallback.

### 🤝 Credits & Acknowledgments
- **Listening Stats (Xndr2)** — the dialog structure, the command-with-Copy block and the snooze behaviour are taken
  from its updater, which is the pattern this project now follows.

## [12.5.1] - 2026-12-10

### 🐛 Bug Fixes & Corrections
- **The update check no longer runs outside a browser.** It now returns immediately when `document.body` does not
  exist, which is the case in the test harness — the genre test that asserts "no network call when Spotify already
  knows the genre" was failing in CI because of one stray fetch.

### 🚀 Upgrades & New Features
- None in this release.

### 🔌 Addons & Extensions
- Nothing new.

### 🛠️ Maintenance & Refactoring
- Guard added in one place per file, before any scheduling.

### 🤝 Credits & Acknowledgments
- **GitHub Actions** — caught it on the first run after 1.2.0 / 1.4.0 shipped.

## [12.5.0] - 2026-12-10

### 🚀 Upgrades & New Features
- **Update card for the custom app.** Checks the repository for a newer build on start and every six hours, shows
  the changelog highlights, and offers **Update now** / **Later** / release page. The daily updater installs all
  three app files together, so the next launch is current either way.

### 🐛 Bug Fixes & Corrections
- None in this release.

### 🔌 Addons & Extensions
- Nothing new.

### 🛠️ Maintenance & Refactoring
- The updater treats the app as a file set (`index.js`, `manifest.json`, `style.css`) instead of a single script.
- Repository is public, so the app can read its own version and changelog without a token.

### 🤝 Credits & Acknowledgments
- **Spicetify** — custom-app API.
- **Listening Stats** — the update-card pattern this follows.

## [12.4.2] - 2026-11-29

- **Changed:** README screenshots refreshed against the current UI — the Today dashboard (all genres and
  filtered to UK Garage), a generated playlist, and the Playlists/Automation settings tabs. The old
  weekly-view images no longer matched what the app shows.
- **Fixed:** the `v12.4.1` release asset was built from a stale `index.js` (41,524 B) while the tagged
  file is 75,446 B. `freshbeatz-12.4.2.zip` is built from the tag's tree and is the correct file; the
  v12.4.1 release carries a note pointing here rather than being rewritten.
- No code path changed; `index.js` is byte-identical to `v12.4.1` (75,446 B).

## 12.4.1 — 2026-11-09 · base build

- **Fixed:** the sync log line still referenced a `pages` variable that pagination removal deleted, so a
  successful stats.fm sync reported `ReferenceError: pages is not defined` after saving its data.
- Added a regression check that a sync completes with no runtime errors.

## [12.4.0] - 2026-11-09

- **Fixed scope mismatch:** the Fresh Rate used the genre-filtered track count over the day's play
  count (28 garage tracks ÷ 79 plays = 35 %). Plays and rate now always describe the same day/week;
  the Patterns sub-label says "of the day's plays were new".
- The list, Fresh Tracks card and Genres card still follow the genre filter — only the rate is period-scoped.
- Marked as the **base build**: discovery, play counts, rate, playlist sync and settings are consistent.

## [12.3.0] - 2026-11-09

- **Fixed rebuild:** stats.fm ignores `before=` pagination, so v12.2 read only the newest page and then
  treated every older day as "no plays" — `max(0, fresh)` recreated the fake 100 %. The rebuild now reads
  one large page (1500 streams), requires the page to reach past the window, and refuses to mark a day
  verified without coverage.
- **Cleared stale marks:** days verified by the broken v12.2 rebuild are reset once, so they show `—`
  until a correct rebuild runs.
- Empty stream lists are an error, never a silent fake.
- Periodic sync reads 300 streams (1000 on manual sync) in one request.

## [12.2.0] - 2026-11-09

- **Days without replay data no longer claim 100 %.** A rate is only shown when replays were
  observable (v12.1+ tracking, or a day rebuilt from stats.fm); otherwise the card shows `—`.
- **Rebuild play counts** (Settings → stats.fm) replaces guessed totals with real stream counts for the
  last 7 days, so older days get an honest Fresh Rate.
- **Weekly Fresh Rate** is only shown when every day in the window has replay data.

## [12.1.0] - 2026-11-09

- **Fixed:** replaying a track you already knew no longer files it as a new discovery. `recordPlay` now
  consults `seenTracks` before touching the daily ledger.
- **Fixed:** the first-heard timestamp is never overwritten by a later replay.
- **Fixed:** stats.fm imports count every stream as a play — including replays — so Fresh Rate is real.
- **Fixed:** a play this client recorded is not counted twice when the same play shows up as a stream.
- **One-time repair:** tracks that appeared as "fresh" on several days are collapsed to their earliest day,
  and their seen-timestamp is corrected.
- Fresh Rate now falls below 100 % as soon as you replay known music.

## [12.0.0] - 2026-11-09

- Settings rebuilt with sub-tabs: **Playlists**, **Automation**, **stats.fm**, **Data**, **About**.
- **Diagnostics** moved to the right edge of the tab bar.
- **stats.fm sync**: imports phone plays (and pre-install history) with real `playedMs`.
- **In-app changelog** and an optional GitHub update check.
- Stats now follow the genre filter — no more "26 genres" while one track is shown.
- Full in-code documentation of the data flow and storage keys.

## [11.2.2] - 2026-11-09

- Removed the unused stats.fm account field; the anonymous genre lookup stayed.
- Genre matches are verified by Spotify artist id, so a same-name artist cannot poison the cache.

## [11.2.0] - 2026-11-09

- **Total Time** uses real listened time instead of full track lengths.
- History sweeps count toward **Total Plays**; legacy days are backfilled.
- Split-playlist sync no longer duplicates tracks into every part.
- Create recognises existing `(Pt. n)` playlists.
- UK Garage family merged; genre lookups are queued and recover from interruptions.
- Optional **auto-create** of the daily playlist.
- Quota-safe persistence with a 730-day trim.

## [11.0.0] - 2026-11-08

- Weekly view, genre filter, playlist naming templates.
- Real-time tracking and history reconciliation.
