# Fresh Beatz

**A Spicetify Custom App that keeps a ledger of the music you discover — and turns any day, week or genre into a playlist.**

Fresh Beatz answers one question: *what did I hear for the first time today?* It tracks plays as they
happen, labels them with a genre, and can build or top up the matching Spotify playlist in one click.

![Today dashboard](docs/screenshots/dashboard-today.jpg)

---

## What it does

- **Real-time discovery tracking.** A play counts once you have listened to `min(50 %, 30 s)`; paused time
  does not count, and skipping early does not create a discovery.
- **A discovery happens once.** A track enters the ledger on the day it was first heard and never again —
  replays count as plays, not as new music.
- **Genres** resolved from Spotify, then GraphQL, then a stats.fm fallback, normalised into one vocabulary
  (`UK Garage`, not `Uk Garage` / `Ukg Revival` / `Garage`).
- **Playlists** from templates, 500 tracks per part, kept current by **Sync**.
- **Phone plays** with an optional linked stats.fm profile: streams from any device — including days before
  this app existed — are imported with their real listening time.
- **Honest stats.** Days where replays could not be observed show `—` instead of a made-up 100 %.

![Today dashboard, filtered to UK Garage](docs/screenshots/dashboard-today-uk-garage.jpg)

## Install

Requires [Spicetify](https://spicetify.app) 2.x with a Custom App slot.

```bash
git clone https://github.com/GeeNuTz/freshbeatz.git
cp -r freshbeatz ~/.config/spicetify/CustomApps/freshbeatz
spicetify config custom_apps freshbeatz
spicetify apply
```

Windows: `%appdata%\spicetify\CustomApps\freshbeatz`. Open the folder as a Custom App, restart Spotify,
then pick **Fresh Beatz** in the left sidebar.

## Using it

| Tab | What it is for |
|---|---|
| **Dashboard** | Pick a day (or *Weekly*), optionally a genre. **Create Playlist** builds it; **Sync to Playlist** tops up the mapped one. |
| **Settings** | Playlist naming, automation, stats.fm, local data, about + changelog. Five sub-tabs, one job each. |
| **Diagnostics** | Live log, forced history sweep, copy-all for bug reports. Sits on the right edge on purpose. |

![Generated playlist](docs/screenshots/playlist-uk-garage-today.jpg)

## Settings

### Playlists

| Field | When it is used |
|---|---|
| Daily playlist · all genres | Create / Sync on one day, no genre filter. Default `{date} FreshBeatz`. |
| Daily playlist · one genre | Create / Sync on one day with a genre selected. Default `{date} Fresh {genre} Beatz`. |
| Weekly playlist · all genres | Create / Sync on the Weekly view. Default `All Fresh Weekly`. |
| Weekly playlist · one genre | Weekly view with a genre selected. Default `{genre} Fresh Weekly`. |

Tokens: `{date}` becomes `07/11/26`, `{genre}` becomes the selected genre (or “All”).

![Playlists settings](docs/screenshots/settings-playlists.jpg)

### Automation

- **Auto-create the daily playlist** — off by default. Fires once, when the first new track of the day is
  recorded, and adopts an existing playlist with the same name instead of duplicating it.
- **Sync plays from stats.fm every 10 minutes** — on by default once a profile is linked. Uses the profile
  on the stats.fm tab; what happens while Spotify is closed is caught up on the next launch.

![Automation settings](docs/screenshots/settings-automation.jpg)

### stats.fm

Optional. A **public** profile lets Fresh Beatz import plays from your phone — and days before the app
existed — with their real listening time.

| Action | What it does |
|---|---|
| **Save username** | Validates the profile, stores the display name, links the account. Empty value unlinks. |
| **Sync now** | Imports the last 14 days of streams; each stream is mapped to a Spotify track once. |
| **Rebuild play counts** | Replaces guessed per-day play totals with real stream counts for the last 7 days. Use it once after upgrading. |

Auto-sync reads 2 days every 10 minutes (throttled to one run per 30 minutes); a play only counts if it
passes the same `min(50 %, 30 s)` rule.

![stats.fm settings](docs/screenshots/settings-statsfm.jpg)

### Data

Shows how much is stored locally (`days · tracks · KB`) and the danger zone. Wiping clears the ledger,
playlist mapping, genre cache and settings — Spotify playlists are never touched.

![Data settings](docs/screenshots/settings-data.jpg)

### About

Version, update check against `version.json` in this repository, and the changelog. On a private repo the
check reports **“Update feed unavailable”** instead of pretending — make the repository public to enable it.

![About settings](docs/screenshots/settings-about.jpg)

## Stats, exactly

| Metric | Meaning |
|---|---|
| **Total Time Listened** | Time actually heard for the current selection (`listenedMs`), not the full track lengths. |
| **Fresh Tracks** | Distinct first-time tracks in the selection (follows the genre filter). |
| **Genres** | Distinct genres in the selection (follows the genre filter). |
| **Fresh Rate** | First-time tracks ÷ plays **for the same day/week** — the genre filter never skews it. Shows `—` when replays could not be observed. |
| **Total Plays** | Plays recorded for the day/week, replays included. |
| **Current Streak** | Consecutive days with at least one discovery; an empty today does not break it. |

![Diagnostics](docs/screenshots/diagnostics.jpg)

## Data, privacy, and what leaves the machine

Everything is stored locally with `Spicetify.LocalStorage`. No account, no analytics, no server.

| Outbound request | When | Why |
|---|---|---|
| `api.stats.fm` search | a genre is unknown | anonymous artist lookup |
| `api.stats.fm` streams / tracks | only with a linked profile | import phone plays |
| `raw.githubusercontent.com` | About tab, at most once per 6 h | update check |

## Development

One `index.js` IIFE — Spicetify loads it as a plain script, no bundler. The tests run the real file against
a mocked Spicetify in Node (virtual clock, virtual timers, minimal React renderer), so they need neither
Spotify nor a browser:

```bash
cd test
TARGET=../v12.4.1/index.js SKIP_TIME=1 node audit.test.mjs
TARGET=../v12.4.1/index.js node regression.test.mjs
TARGET=../v12.4.1/index.js node features.test.mjs
TARGET=../v12.4.1/index.js node genres.test.mjs
TARGET=../v12.4.1/index.js node v12.test.mjs
TARGET=../v12.4.1/index.js node freshness.test.mjs
TARGET=../v12.4.1/index.js node v122.test.mjs
```

77 checks across seven suites. The file header documents the data flow, storage keys and invariants.

## Versioning

**v12.4.1 is the base build** — the first version where discovery, play counts, rate, playlist sync and
settings behave consistently. Further work should stay additive and keep the test suites green.
`version.json` mirrors `VERSION` in `index.js`.

## Changelog

See [CHANGELOG.md](CHANGELOG.md), or Settings → About inside the app.

## Credits & thanks

Fresh Beatz bundles no third-party code. It stands on:

- **Spicetify** — custom-app runtime — [spicetify.app](https://spicetify.app)
- **Spotify** — library, playback and playlist APIs — Spotify AB
- **stats.fm** — public new-release and discovery data — [stats.fm](https://stats.fm)

Thanks to the Spicetify maintainers for the custom-app slot, and to stats.fm for keeping discovery
data reachable without an account.

## License

MIT — see [LICENSE](LICENSE).
