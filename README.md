# Fresh Beatz

**A Spicetify Custom App that keeps a ledger of the music you discover — and turns any day, week or genre into a playlist.**

Fresh Beatz answers one question: *what did I hear for the first time today?* It tracks plays locally as they
happen, labels them with a genre, and can build or update the matching Spotify playlist in one click.

![Dashboard — all genres](docs/screenshots/dashboard-all-genres.jpg)

---

## What it does

- **Real-time discovery tracking.** A play counts once you have listened to `min(50 %, 30 s)`. Paused time
  doesn't count, and skipping away early doesn't create a "discovery".
- **Daily ledger.** Every first-time track is filed under its local date. Replays never re-enter the list —
  "fresh" means new to you, not recently played.
- **Genres** resolved from Spotify, then GraphQL, then a stats.fm fallback, normalised into one vocabulary
  (`UK Garage`, not `Uk Garage` / `Ukg Revival` / `Garage`).
- **Playlists** from templates: `{date} FreshBeatz`, `{date} Fresh {genre} Beatz`, `All Fresh Weekly`,
  `{genre} Fresh Weekly`. 500 tracks per part, then kept current by **Sync**.
- **Phone plays.** With an optional linked [stats.fm](https://stats.fm) profile, streams from any device
  — including days before this app existed — are imported with their real listening time.

![Dashboard — genre filter](docs/screenshots/dashboard-uk-garage.jpg)

## Install

Requires [Spicetify](https://spicetify.app) 2.x with a Custom App slot.

```bash
git clone https://github.com/GeeNuTz/freshbeatz.git
cp -r freshbeatz ~/.config/spicetify/CustomApps/freshbeatz
spicetify config custom_apps freshbeatz
spicetify apply
```

On Windows the folder is `%appdata%\spicetify\CustomApps\freshbeatz`.

Restart Spotify and pick **Fresh Beatz** in the left sidebar.

## Using it

| Area | What you do |
|---|---|
| **Dashboard** | Pick a day (or *Weekly*), optionally a genre. **Create Playlist** builds it; **Sync to Playlist** tops up the one already mapped to that slice. |
| **Settings** | Playlist name templates, automation, stats.fm sync, local data, changelog. |
| **Diagnostics** | Live log, forced history sweep, copy-all for bug reports. |

![Generated playlist](docs/screenshots/playlist-daily-genre.jpg)

## Stats and what they mean

- **Total Time Listened** — the time you actually heard the tracks in the current selection, not their full
  lengths. Phone imports use stats.fm's `playedMs`; older entries fall back to the track length.
- **Fresh Tracks** — distinct first-time tracks in the selection.
- **Genres** — distinct genres in the selection (follows the genre filter).
- **Fresh Rate** — fresh tracks ÷ plays for the period. Replays count as plays, so it drops below 100 %
  as soon as you play something you already knew. A track is a discovery exactly once: the day you first
  heard it. Days from before replay tracking show `—` until you run **Rebuild play counts**
  (Settings → stats.fm), which replaces guessed totals with real stream counts for the last 7 days.
- **Current Streak** — consecutive days with at least one discovery; today being empty doesn't break it.

## Data, privacy, and what leaves the machine

Everything is stored locally with `Spicetify.LocalStorage`. No account, no analytics, no server.

| Outbound request | When | Why |
|---|---|---|
| `api.stats.fm` search | a genre is unknown | anonymous artist lookup |
| `api.stats.fm` streams/tracks | only if you link a profile | import phone plays |
| `raw.githubusercontent.com` | About tab, max once per 6 h | update check |

Wiping data (Settings → Data) clears the ledger, playlist mapping, genre cache and settings. Spotify
playlists are never deleted.

## stats.fm sync (optional)

1. Settings → **stats.fm** → enter your username → **Save**.
2. **Sync now** imports up to 14 days; the automation toggle imports the last 2 days every 10 minutes
   while Spotify is open.
3. Each stream is mapped to its Spotify track once and cached; a play only counts if it passes the same
   `min(50 %, 30 s)` rule.

Requires a **public** stats.fm profile (private profiles need OAuth, which a Spicetify app can't do).

## Update check

Settings → About reads `version.json` from this repository. It works when the repository is public; on a
private repo it reports *"Update feed unavailable"* instead of pretending.

## Development

The app is a single `index.js` IIFE — Spicetify loads it as a plain script, no bundler. The tests run the
real file against a mocked Spicetify in Node (virtual clock, virtual timers, a minimal React renderer), so
they need neither Spotify nor a browser:

```bash
cd test
TARGET=../v12.0.0/index.js SKIP_TIME=1 node audit.test.mjs
TARGET=../v12.0.0/index.js node regression.test.mjs
TARGET=../v12.0.0/index.js node features.test.mjs
TARGET=../v12.0.0/index.js node genres.test.mjs
TARGET=../v12.0.0/index.js node v12.test.mjs
```

The file header documents the data flow, the storage keys and the invariants to preserve.

## Changelog

See [CHANGELOG.md](CHANGELOG.md) or Settings → About inside the app.

## License

MIT — see [LICENSE](LICENSE).
