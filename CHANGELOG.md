# Changelog

## 12.0.0 — 2026-11-09

- Settings rebuilt with sub-tabs: **Playlists**, **Automation**, **stats.fm**, **Data**, **About**.
- **Diagnostics** moved to the right edge of the tab bar.
- **stats.fm sync**: imports phone plays (and pre-install history) with real `playedMs`.
- **In-app changelog** and an optional GitHub update check.
- Stats now follow the genre filter — no more "26 genres" while one track is shown.
- Full in-code documentation of the data flow and storage keys.

## 11.2.2 — 2026-11-09

- Removed the unused stats.fm account field; the anonymous genre lookup stayed.
- Genre matches are verified by Spotify artist id, so a same-name artist cannot poison the cache.

## 11.2.0 — 2026-11-09

- **Total Time** uses real listened time instead of full track lengths.
- History sweeps count toward **Total Plays**; legacy days are backfilled.
- Split-playlist sync no longer duplicates tracks into every part.
- Create recognises existing `(Pt. n)` playlists.
- UK Garage family merged; genre lookups are queued and recover from interruptions.
- Optional **auto-create** of the daily playlist.
- Quota-safe persistence with a 730-day trim.

## 11.0.0 — 2026-11-08

- Weekly view, genre filter, playlist naming templates.
- Real-time tracking and history reconciliation.
