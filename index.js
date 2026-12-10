/*!
 * Fresh Beatz — your daily new music discoveries (Spicetify Custom App)
 * v12.7.0 · https://github.com/GeeNuTz/freshbeatz
 *
 * WHAT IT DOES
 *   Keeps a local ledger of tracks you hear for the first time ("fresh"), labels them with a genre,
 *   and turns any day / week / genre slice into a Spotify playlist.
 *
 * HOW IT WORKS
 *   1. Playback: songchange + onprogress accumulate wall-clock listening time; a play is committed
 *      once min(50% of the track, 30s) is reached. Paused time does not count; seeking back >10s
 *      closes the session.
 *   2. Reconciliation: at boot and every 10 minutes PlayHistoryAPI returns the last 100 plays, so
 *      plays made on the phone are folded into their real date.
 *   3. Optional stats.fm sync: with a linked public profile, streams from any device are imported
 *      with their exact playedMs — including days before this app was installed.
 *   4. Genres: ArtistAPI -> GraphQL -> anonymous stats.fm search, normalised and memoised per artist.
 *   5. Playlists: templates ({date}, {genre}), 500 tracks per part, created through the internal
 *      playlist endpoint with a RootlistAPI fallback, then kept current by Sync.
 *
 * STORAGE (Spicetify.LocalStorage — local only; nothing leaves the machine except genre lookups
 * and the optional stats.fm sync)
 *   freshbeatz:seenTracks:v1   { trackId: firstHeardTs }        gates "fresh"
 *   freshbeatz:dailyLog:v1     { "YYYY-MM-DD": Track[] }        the ledger the UI reads
 *   freshbeatz:allPlays:v1     { "YYYY-MM-DD": count }          plays per day
 *   freshbeatz:playlistMap:v2  { date|"weekly": { genre: [uri] } }
 *   freshbeatz:genreCache:v2   { artistName: genre }
 *   freshbeatz:fmTracks:v1     { statsfmTrackId: trackRecord }  sync mapping cache
 *   freshbeatz:statsFm*:v1     linked profile, last sync, display name
 *   freshbeatz:name:*          playlist name templates
 *   freshbeatz:autoCreate:v1   "1" when the daily playlist is created automatically
 *   freshbeatz:autoSync:v1     "0" disables the periodic stats.fm sync
 *   freshbeatz:updateCheck:v1  last update-check timestamp
 *
 * INSTALL
 *   1. Copy this folder (index.js, manifest.json, style.css) to
 *      ~/.config/spicetify/CustomApps/freshbeatz/
 *   2. spicetify config custom_apps freshbeatz && spicetify apply
 *   3. Open Spotify -> "Fresh Beatz" in the left sidebar.
 *
 * USING IT
 *   Dashboard: pick a day (or Weekly), optionally a genre; Create Playlist builds it, Sync tops it up.
 *   Settings: playlist names, automation, stats.fm, data, about + changelog.
 *   Diagnostics: live log, force a history sweep, copy logs for a bug report.
 *
 * NOTES FOR WHOEVER EDITS THIS NEXT
 *   - One IIFE on purpose: Spicetify loads this as a plain script, no bundler.
 *   - Date keys are LOCAL dates ("YYYY-MM-DD"), because "today" means the listener's today.
 *   - dailyLog holds one entry per track per day; allPlays counts plays, so freshRate <= 100%.
 *   - Everything that writes to Spotify is user-triggered, except auto-create (opt-in).
 *   - pytest-free, dependency-free: tests live in test/ and mock Spicetify in Node.
 */
const VERSION = "12.7.0";

// Shown in Settings -> About, and mirrored in CHANGELOG.md in the repo.
const CHANGELOG = [
    {
        version: "12.4.1",
        date: "2026-11-09",
        changes: [
            "Fixed a stale variable in the sync log line that made a successful sync report a ReferenceError.",
        ],
    },
    {
        version: "12.4.0",
        date: "2026-11-09",
        changes: [
            "Fresh Rate now uses the day's (or week's) discovery count, not the genre-filtered one.",
            "Plays and rate always describe the same period, even with a genre filter applied.",
            "The Patterns sub-label names the period instead of saying 'all plays'.",
        ],
    },
    {
        version: "12.3.0",
        date: "2026-11-09",
        changes: [
            "Fixed play-count rebuild: stats.fm does not paginate with before=, so only the newest page was read.",
            "Rebuild now reads a single large page and refuses to mark a day verified without coverage.",
            "A day with discoveries but zero streams is left unmeasured instead of being faked to 100%.",
            "Periodic sync also reads a larger window (300 streams, 1000 on manual sync).",
        ],
    },
    {
        version: "12.2.0",
        date: "2026-11-09",
        changes: [
            "Days without replay data no longer claim a 100% Fresh Rate — they show —.",
            "New 'Rebuild play counts' action replaces guessed totals with real stats.fm streams.",
            "Weekly Fresh Rate is only shown when every day in the window has replay data.",
        ],
    },
    {
        version: "12.1.0",
        date: "2026-11-09",
        changes: [
            "Playing a track you already knew no longer files it as a discovery.",
            "The first-heard timestamp of a track is never overwritten by a replay.",
            "stats.fm imports count every stream as a play, including replays.",
            "One-time cleanup removes tracks that appeared as 'fresh' on several days.",
            "Fresh Rate now falls below 100% when you replay known tracks.",
        ],
    },
    {
        version: "12.0.0",
        date: "2026-11-09",
        changes: [
            "Settings rebuilt with sub-tabs: Playlists, Automation, stats.fm, Data, About.",
            "Diagnostics moved to the right edge of the tab bar.",
            "stats.fm sync: imports phone plays (and pre-install history) with real playedMs.",
            "In-app changelog and an optional GitHub update check.",
            "Stats now follow the genre filter (no more '26 genres' for one track).",
            "Full in-code documentation of data flow and storage.",
        ],
    },
    {
        version: "11.2.2",
        date: "2026-11-09",
        changes: [
            "Removed the unused stats.fm account field; anonymous genre lookup kept.",
            "Genre matches are verified by Spotify artist id.",
        ],
    },
    {
        version: "11.2.0",
        date: "2026-11-09",
        changes: [
            "Total Time uses real listened time instead of full track lengths.",
            "History sweeps count toward Total Plays; legacy days are backfilled.",
            "Split playlist sync no longer duplicates tracks into every part.",
            "Create recognises existing (Pt. n) playlists.",
            "UK Garage genre family merged; genre lookups are queued.",
            "Optional auto-create of the daily playlist.",
            "Quota-safe persistence with a 730-day trim.",
        ],
    },
    {
        version: "11.0.0",
        date: "2026-11-08",
        changes: [
            "Weekly view, genre filter, playlist naming templates.",
            "Real-time tracking and history reconciliation.",
        ],
    },
];

(function FreshBeatz() {
    if (!(Spicetify && Spicetify.React && Spicetify.Platform)) {
        setTimeout(FreshBeatz, 200);
        return;
    }

    const { React } = Spicetify;
    const h = React.createElement;

    const logs = [];
    function logDiag(msg, data) {
        const time = new Date().toLocaleTimeString();
        const line = `[${time}] ${msg} ${data ? JSON.stringify(data) : ''}`;
        logs.push(line);
        if (logs.length > 500) logs.shift();
        console.log("[FreshBeatz]", msg, data);
    }

    const K = {
        seenTracks: "freshbeatz:seenTracks:v1",
 dailyLog: "freshbeatz:dailyLog:v1",
 playlistMap: "freshbeatz:playlistMap:v2",
 lastCheck: "freshbeatz:lastCheck:v1",
 baselineSet: "freshbeatz:baselineSet:v1",
 allPlays: "freshbeatz:allPlays:v1",
 genreCache: "freshbeatz:genreCache:v2",
 statsFmUser: "freshbeatz:statsFmUser:v1",
    statsFmId: "freshbeatz:statsFmId:v1",
    statsFmName: "freshbeatz:statsFmName:v1",
    statsFmSync: "freshbeatz:statsFmSync:v1",
 nameDailyAll: "freshbeatz:name:dailyAll",
 nameDailyGenre: "freshbeatz:name:dailyGenre",
 nameWeeklyAll: "freshbeatz:name:weeklyAll",
 nameWeeklyGenre: "freshbeatz:name:weeklyGenre",
    autoCreate: "freshbeatz:autoCreate:v1",
    autoSync: "freshbeatz:autoSync:v1",
    localPlays: "freshbeatz:localPlays:v1",
    fmPlays: "freshbeatz:fmPlays:v1",
    dedupe: "freshbeatz:dedupe:v121",
    replayFrom: "freshbeatz:replayFrom:v1",
    playsVerified: "freshbeatz:playsVerified:v1",
    verifiedFix: "freshbeatz:verifiedFix:v1",
    fmTracks: "freshbeatz:fmTracks:v1",
    fmLastSync: "freshbeatz:fmLastSync:v1",
    updateCheck: "freshbeatz:updateCheck:v1",
    migration: "freshbeatz:migrated:v11"
    };

    const lsGet = (k) => { try { return Spicetify.LocalStorage.get(k); } catch { return null; } };
    const lsSet = (k, v) => { try { Spicetify.LocalStorage.set(k, v); return true; } catch { return false; } };
    const getJson = (k, def) => { try { const v = lsGet(k); return v ? JSON.parse(v) : def; } catch { return def; } };
    const setJson = (k, v) => lsSet(k, JSON.stringify(v));

    let seenTracks = getJson(K.seenTracks, {});
    let dailyLog = getJson(K.dailyLog, {});
    let playlistMap = getJson(K.playlistMap, {});
    let allPlays = getJson(K.allPlays, {});
    let genreCache = getJson(K.genreCache, {});
    let autoCreate = lsGet(K.autoCreate) === "1";
    let statsFmUser = lsGet(K.statsFmUser) || "";
    let statsFmName = lsGet(K.statsFmName) || "";
    let autoSync = lsGet(K.autoSync) !== "0";
    let fmTracks = getJson(K.fmTracks, {});
    let localPlays = getJson(K.localPlays, []);
    let fmPlays = getJson(K.fmPlays, {});
    let playsVerified = getJson(K.playsVerified, {});
    let replayFrom = lsGet(K.replayFrom) || "";
    let fmBusy = false;
    let fmState = { busy: false, last: parseInt(lsGet(K.fmLastSync) || "0", 10) || 0, added: 0, error: "" };
    const UPDATE_FEED = "https://raw.githubusercontent.com/GeeNuTz/freshbeatz/main/version.json";
    const UPDATE_PAGE = "https://github.com/GeeNuTz/freshbeatz";
    let updateState = { status: "idle", latest: "", url: UPDATE_PAGE, notes: "" };
    let lastCheck = parseInt(lsGet(K.lastCheck) || "0", 10) || 0;

    // ONE-TIME MIGRATION
    if (!lsGet(K.migration)) {
        allPlays = {};
        setJson(K.allPlays, {});
        genreCache = {};
        setJson(K.genreCache, {});
        lsSet(K.migration, "1");
    }

    // Older ledgers never counted plays that arrived through a history sweep. Every logged track
    // was played at least once, so backfill the counter instead of showing 0 plays for a full day.
    let backfilled = false;
    Object.keys(dailyLog).forEach(d => {
        const fresh = (dailyLog[d] || []).length;
        if ((allPlays[d] || 0) < fresh) { allPlays[d] = fresh; backfilled = true; }
    });
    if (backfilled) setJson(K.allPlays, allPlays);

    // Very old builds stored one URI per day instead of { genre: [uris] }; normalise on sight.
    Object.keys(playlistMap).forEach(d => {
        if (typeof playlistMap[d] === "string") playlistMap[d] = { all: [playlistMap[d]] };
    });

    const idOf = (u) => (u || "").split(":").pop();
    const dateKey = (ts) => { const d = new Date(ts || Date.now()); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
    const fmtDate = (dStr) => { const [y, m, d] = dStr.split('-'); return `${d}/${m}/${y.slice(2)}`; };

    // The v12.2 rebuild marked days verified after reading only stats.fm's newest page. Drop those
    // marks once; the days show "—" again until a correct rebuild runs.
    if (!lsGet(K.verifiedFix)) {
        playsVerified = {};
        setJson(K.playsVerified, playsVerified);
        lsSet(K.verifiedFix, "1");
    }

    // Replay-aware counting starts with this version; earlier days only know "at least one play per
    // discovery", so their Fresh Rate is not measurable and the UI says so instead of printing 100%.
    if (!replayFrom) {
        replayFrom = dateKey();
        lsSet(K.replayFrom, replayFrom);
    }

    // One-time repair: before v12.1 a replay of a known track could be filed as a new discovery, so
    // the same track may appear on several days. A track is fresh exactly once - keep the earliest.
    if (!lsGet(K.dedupe)) {
        const firstDay = {};
        Object.keys(dailyLog).sort().forEach(day => {
            const kept = [];
            (dailyLog[day] || []).forEach(t => {
                const id = idOf(t.uri);
                if (firstDay[id]) return;
                firstDay[id] = day;
                kept.push(t);
            });
            if (kept.length) dailyLog[day] = kept; else delete dailyLog[day];
        });
        Object.keys(firstDay).forEach(id => {
            const entry = (dailyLog[firstDay[id]] || []).find(t => idOf(t.uri) === id);
            if (entry && entry.playedAt && (!seenTracks[id] || seenTracks[id] > entry.playedAt)) {
                seenTracks[id] = entry.playedAt;
            }
        });
        setJson(K.dailyLog, dailyLog);
        setJson(K.seenTracks, seenTracks);
        lsSet(K.dedupe, "1");
        logDiag("Deduped historical discoveries");
    }


    function normalizeGenre(g) {
        if (!g) return "Unknown";
        let s = g.toLowerCase();
        if (s.includes("drill")) return "Drill";
        if ((s.includes("uk") && s.includes("garage")) || s === "ukg" || s.startsWith("ukg ") || s.includes("2-step") || s.includes("2 step")) return "UK Garage";
        if (s.includes("garage")) return "Garage";
        if (s.includes("bassline")) return "Bassline";
        if (s.includes("psy") && (s.includes("trance") || s.includes("bient"))) return "Psychedelic Trance";
        if ((s.includes("drum") && s.includes("bass")) || s === "dnb") return "Drum & Bass";
        if (s.includes("rap") || s.includes("hip hop")) return "Hip-Hop/Rap";
        if (s.includes("house")) return "House";
        if (s.includes("techno")) return "Techno";
        if (s.includes("rock")) return "Rock";
        if (s.includes("pop")) return "Pop";
        return g.split(" ").map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
    }

    let quotaWarned = false;

    function writeAll() {
        return [
            setJson(K.seenTracks, seenTracks),
            setJson(K.dailyLog, dailyLog),
            setJson(K.playlistMap, playlistMap),
            setJson(K.allPlays, allPlays),
            setJson(K.genreCache, genreCache),
            lsSet(K.lastCheck, String(lastCheck)),
        ].every(Boolean);
    }

    // Last-resort trim when localStorage rejects a write. 730 days keeps two years of history;
    // tracks older than that can legitimately look "new" again.
    function prune(keepDays) {
        const cutoff = dateKey(Date.now() - keepDays * 86400000);
        Object.keys(dailyLog).forEach(d => { if (d < cutoff) delete dailyLog[d]; });
        Object.keys(allPlays).forEach(d => { if (d < cutoff) delete allPlays[d]; });
        const seenCutoff = Date.now() - keepDays * 86400000;
        Object.keys(seenTracks).forEach(id => { if (seenTracks[id] < seenCutoff) delete seenTracks[id]; });
    }

    function persist() {
        if (writeAll()) return true;
        prune(730);
        if (writeAll()) return true;
        if (!quotaWarned) {
            quotaWarned = true;
            Spicetify.showNotification("Fresh Beatz: local storage is full — older history was trimmed.", true);
        }
        return false;
    }

    // Genre fetcher: queue-based so lookups started while another batch is running are not lost,
    // and interrupted lookups never stay stuck on "Fetching...".
    let isFetchingGenres = false;
    const genreQueue = [];
    const genreRetried = new Set();

    function wantsGenre(name) {
        if (!name) return false;
        const c = genreCache[name];
        if (!c || c === "Fetching...") return true;
        return c === "Unknown" && !genreRetried.has(name);
    }

    function fetchGenres(tracks) {
        let queued = false;
        (tracks || []).forEach(t => {
            if (t && wantsGenre(t.artistName)) { genreQueue.push(t); queued = true; }
        });
        if (queued && !isFetchingGenres) drainGenreQueue();
    }

    async function drainGenreQueue() {
        isFetchingGenres = true;
        try {
            while (genreQueue.length) {
                const batch = genreQueue.splice(0);
                const uniq = new Map();
                batch.forEach(t => { if (t && t.artistName && !uniq.has(t.artistName)) uniq.set(t.artistName, t); });

                for (const [name, track] of uniq) {
                    if (!wantsGenre(name)) continue;
                    genreCache[name] = "Fetching...";
                    window.dispatchEvent(new CustomEvent("freshbeatz:update"));

                    let foundGenre = "Unknown";

                    if (track.artistUri && track.artistUri.startsWith("spotify:artist:")) {
                        try {
                            const artistData = await Spicetify.Platform.ArtistAPI.getArtist(track.artistUri);
                            if (artistData && artistData.genres && artistData.genres.length > 0) {
                                foundGenre = normalizeGenre(artistData.genres[0]);
                            }
                        } catch (e) {}
                    }

                    if (foundGenre === "Unknown" && track.artistUri) {
                        try {
                            const res = await Spicetify.GraphQL.Request(Spicetify.GraphQL.Definitions.queryArtistOverview, { uri: track.artistUri, locale: "", includePrerelease: false });
                            const genres = res.data?.artistUnion?.profile?.genres?.items || [];
                            if (genres.length > 0) foundGenre = normalizeGenre(genres[0].name);
                        } catch (e) {}
                    }

                    if (foundGenre === "Unknown") {
                        try {
                            const res = await fetch(`https://api.stats.fm/api/v1/search/elastic?query=${encodeURIComponent(name)}&type=artist&limit=1`);
                            if (res.ok) {
                                const data = await res.json();
                                const artist = data.items?.artists?.[0];
                                const spotifyIds = artist?.externalIds?.spotify || [];
                                const sameArtist = !track.artistUri || !spotifyIds.length || spotifyIds.includes(idOf(track.artistUri));
                                if (artist && sameArtist && artist.genres && artist.genres.length > 0) {
                                    foundGenre = normalizeGenre(artist.genres[0]);
                                }
                            }
                        } catch (e) {}
                    }

                    if (foundGenre === "Unknown") genreRetried.add(name);
                    genreCache[name] = foundGenre;
                    setJson(K.genreCache, genreCache);
                    window.dispatchEvent(new CustomEvent("freshbeatz:update"));
                    await new Promise(r => setTimeout(r, 300));
                }
            }
        } finally {
            for (const name in genreCache) if (genreCache[name] === "Fetching...") delete genreCache[name];
            isFetchingGenres = false;
            window.dispatchEvent(new CustomEvent("freshbeatz:update"));
        }
    }

    // ---------------------------------------------------------------- stats.fm
    // A linked public profile lets us import streams from every device, including days before this
    // app existed. Track ids are resolved once and cached in fmTracks (one request per new track).
    const FM_API = "https://api.stats.fm/api/v1";
    const FM_LOOKUPS_PER_SYNC = 60;

    async function linkStatsFm(raw) {
        const name = String(raw || "").trim().replace(/^@/, "");
        if (!name) {
            statsFmUser = ""; statsFmName = "";
            lsSet(K.statsFmUser, ""); lsSet(K.statsFmName, "");
            window.dispatchEvent(new CustomEvent("freshbeatz:update"));
            return Spicetify.showNotification("stats.fm profile unlinked");
        }
        try {
            const res = await fetch(`${FM_API}/users/${encodeURIComponent(name)}`);
            if (!res.ok) throw new Error("http " + res.status);
            const item = (await res.json()).item || {};
            if (!item.id) throw new Error("not found");
            statsFmUser = item.customId || name;
            statsFmName = item.displayName || statsFmUser;
            lsSet(K.statsFmUser, statsFmUser);
            lsSet(K.statsFmName, statsFmName);
            window.dispatchEvent(new CustomEvent("freshbeatz:update"));
            Spicetify.showNotification(`Linked stats.fm: ${statsFmName}`);
            await syncStatsFm(true);
        } catch (e) {
            logDiag("stats.fm link failed", String(e));
            Spicetify.showNotification("stats.fm profile not found", true);
        }
    }

    async function resolveFmTrack(trackId) {
        const cached = fmTracks[trackId];
        if (cached && cached.uri) return cached;
        try {
            const res = await fetch(`${FM_API}/tracks/${trackId}`);
            if (!res.ok) return null;
            const item = (await res.json()).item || {};
            const spotifyId = item.externalIds && item.externalIds.spotify && item.externalIds.spotify[0];
            if (!spotifyId) return null;
            const rec = {
                uri: `spotify:track:${spotifyId}`,
                name: item.name || "Unknown",
                artistName: (item.artists && item.artists[0] && item.artists[0].name) || "Unknown",
                artistUri: "",
                albumName: (item.albums && item.albums[0] && item.albums[0].name) || "",
                albumUri: "",
                image: (item.albums && item.albums[0] && item.albums[0].image) || "",
                duration: item.durationMs || 180000,
            };
            fmTracks[trackId] = rec;
            return rec;
        } catch (e) { return null; }
    }

    async function syncStatsFm(manual) {
        if (!statsFmUser || fmBusy) return;
        const now = Date.now();
        if (!manual && fmState.last && now - fmState.last < 30 * 60000) return;
        const cutoff = now - (manual ? 14 : 2) * 86400000;
        // stats.fm's streams endpoint ignores every pagination parameter we tried and returns the
        // newest page only, so ask for one big page instead of paging with before=.
        const limit = manual ? 1000 : 300;

        fmBusy = true; fmState.busy = true; fmState.error = "";
        window.dispatchEvent(new CustomEvent("freshbeatz:update"));

        let added = 0, lookups = 0;
        const fresh = [];
        try {
            const res = await fetch(`${FM_API}/users/${encodeURIComponent(statsFmUser)}/streams?limit=${limit}`);
            if (!res.ok) throw new Error("streams " + res.status);
            const items = (await res.json()).items || [];

            for (const stream of items) {
                const endTs = Date.parse(stream.endTime);
                if (!endTs || endTs < cutoff) break;
                if (lookups >= FM_LOOKUPS_PER_SYNC) break;
                lookups++;

                const rec = await resolveFmTrack(stream.trackId);
                if (!rec) continue;

                const listened = stream.playedMs || rec.duration || 0;
                const startTs = endTs - listened;
                const day = dateKey(startTs);
                const id = idOf(rec.uri);
                if (!dailyLog[day]) dailyLog[day] = [];

                const existing = dailyLog[day].find(x => x.uri === rec.uri);
                const seenBefore = !!seenTracks[id];
                const playedLocally = localPlays.some(p => p.t === id && Math.abs(p.ts - startTs) < 300000);
                const alreadyCounted = playedLocally || (existing && existing.playedAt && Math.abs(existing.playedAt - startTs) < 300000);
                const threshold = Math.min(rec.duration * 0.5, 30000);

                // Count the play even when the track is not new: replays are what make Fresh Rate real.
                const streamKey = stream.id ? "s:" + stream.id : "";
                if (!alreadyCounted && (!streamKey || !fmPlays[streamKey]) && listened >= threshold) {
                    if (streamKey) fmPlays[streamKey] = 1;
                    allPlays[day] = (allPlays[day] || 0) + 1;
                }

                if (existing) {
                    // history sweeps log a play without knowing its length; fill that in
                    if (existing.listenedMs == null && stream.playedMs) {
                        existing.listenedMs = Math.min(rec.duration, stream.playedMs);
                    }
                    continue;
                }
                if (seenBefore) continue; // replay of a known track: counted, not a discovery
                if (listened < threshold) continue;

                const entry = Object.assign({}, rec, {
                    listenedMs: Math.min(rec.duration, listened),
                    playedAt: startTs,
                    source: "statsfm",
                });
                dailyLog[day].push(entry);
                if (!seenTracks[id]) seenTracks[id] = startTs;
                fresh.push(entry);
                added++;
            }

            const fmKeys = Object.keys(fmPlays);
            if (fmKeys.length > 1000) {
                fmKeys.slice(0, fmKeys.length - 1000).forEach(k => delete fmPlays[k]);
            }
            setJson(K.fmPlays, fmPlays);
            persist();
            if (fresh.length) fetchGenres(fresh);
            fmState.last = now;
            fmState.added = added;
            lsSet(K.fmLastSync, String(now));
            setJson(K.fmTracks, fmTracks);
            logDiag(`stats.fm sync: +${added} plays`);
            if (added) Spicetify.showNotification(`✨ Imported ${added} plays from stats.fm`);
        } catch (e) {
            fmState.error = String(e);
            logDiag("stats.fm sync failed", String(e));
            if (manual) Spicetify.showNotification("stats.fm sync failed", true);
        } finally {
            fmBusy = false;
            fmState.busy = false;
            window.dispatchEvent(new CustomEvent("freshbeatz:update"));
        }
    }

    // Replace guessed play totals with real stream counts. Counting needs only endTime + playedMs,
    // so this costs no per-track lookups. stats.fm returns the newest N streams in one page and
    // ignores pagination parameters, so the window size is the limit.
    async function rebuildPlayCounts(span) {
        if (!statsFmUser) return Spicetify.showNotification("Link stats.fm first", true);
        if (fmBusy) return;
        const days = span || 7;
        const cutoff = Date.now() - days * 86400000;

        fmBusy = true; fmState.busy = true; fmState.error = "";
        window.dispatchEvent(new CustomEvent("freshbeatz:update"));
        try {
            const res = await fetch(`${FM_API}/users/${encodeURIComponent(statsFmUser)}/streams?limit=1500`);
            if (!res.ok) throw new Error("streams " + res.status);
            const items = (await res.json()).items || [];
            if (!items.length) throw new Error("no streams returned");

            const counts = {};
            let oldest = Date.now();
            for (const stream of items) {
                const ts = Date.parse(stream.endTime);
                if (!ts) continue;
                oldest = Math.min(oldest, ts);
                if (ts < cutoff) continue;
                if ((stream.playedMs || 0) < 30000) continue;
                const day = dateKey(ts - (stream.playedMs || 0));
                counts[day] = (counts[day] || 0) + 1;
            }

            // Coverage: the page must reach past the window before older days can be trusted.
            const complete = oldest <= cutoff;
            const oldestDay = dateKey(oldest);
            let updated = 0;

            for (let i = 1; i < days; i++) {
                const day = dateKey(Date.now() - i * 86400000);
                if (!complete && day <= oldestDay) continue;

                const fresh = (dailyLog[day] || []).length;
                const counted = counts[day] || 0;
                // Discovery but no stream: stats.fm disagrees with us. Leave the day unmeasured
                // rather than reintroducing a fake 100%.
                if (counted === 0 && fresh > 0) continue;

                allPlays[day] = Math.max(counted, fresh);
                playsVerified[day] = 1;
                updated++;
            }

            persist();
            setJson(K.playsVerified, playsVerified);
            logDiag(`Rebuilt play counts for ${updated} days (complete=${complete})`);
            if (!updated) Spicetify.showNotification("No days could be measured from stats.fm", true);
            else Spicetify.showNotification(`Rebuilt play counts for ${updated} days`);
        } catch (e) {
            fmState.error = String(e);
            logDiag("Rebuild failed", String(e));
            Spicetify.showNotification("Could not rebuild play counts", true);
        } finally {
            fmBusy = false; fmState.busy = false;
            window.dispatchEvent(new CustomEvent("freshbeatz:update"));
        }
    }

    // ---------------------------------------------------------------- update check
    function versionParts(v) {
        return String(v || "").replace(/^v/i, "").split(".").map(n => parseInt(n, 10) || 0);
    }

    function isNewerVersion(candidate, current) {
        const a = versionParts(candidate), b = versionParts(current);
        for (let i = 0; i < Math.max(a.length, b.length); i++) {
            if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0);
        }
        return false;
    }

    async function checkForUpdate(manual) {
        const last = parseInt(lsGet(K.updateCheck) || "0", 10) || 0;
        if (!manual && Date.now() - last < 6 * 3600000) return;
        updateState.status = "checking";
        window.dispatchEvent(new CustomEvent("freshbeatz:update"));
        try {
            const res = await fetch(`${UPDATE_FEED}?t=${Date.now()}`, { cache: "no-store" });
            if (!res.ok) throw new Error("http " + res.status);
            const data = await res.json();
            updateState.latest = data.version || "";
            updateState.url = data.url || UPDATE_PAGE;
            updateState.notes = data.notes || "";
            updateState.status = isNewerVersion(data.version, VERSION) ? "outdated" : "current";
            lsSet(K.updateCheck, String(Date.now()));
        } catch (e) {
            logDiag("Update check failed", String(e));
            updateState.status = "unavailable";
        }
        window.dispatchEvent(new CustomEvent("freshbeatz:update"));
    }

    async function createPlaylistSafe(name) {
        try {
            const user = await Spicetify.Platform.UserAPI.getUser();
            const res = await Spicetify.CosmosAsync.post(
                `https://spclient.wg.spotify.com/playlist/v2/user/${user.username}/playlist`,
                { ops: [{ kind: 6, updateListAttributes: { newAttributes: { values: { name } } } }] }
            );
            if (res && res.uri) return `spotify:playlist:${res.uri.split(':').pop()}`;
        } catch (e) { logDiag("Internal create failed", String(e)); }

        try {
            const pl = await Spicetify.Platform.RootlistAPI.createPlaylist(name, {});
            return typeof pl === 'string' ? pl : pl.uri;
        } catch (e) { logDiag("Rootlist create failed", String(e)); }
        return null;
    }

    async function addTracksWithRetry(playlistUri, trackUris) {
        if (!trackUris.length) return true;
        for (let attempt = 0; attempt < 3; attempt++) {
            try {
                await Spicetify.Platform.PlaylistAPI.add(playlistUri, trackUris, { after: "end" });
                return true;
            } catch (e) {
                logDiag(`Add attempt ${attempt + 1} failed`, String(e));
                await new Promise(r => setTimeout(r, 2000));
            }
        }
        try {
            const id = idOf(playlistUri);
            await Spicetify.CosmosAsync.post(
                `https://spclient.wg.spotify.com/playlist/v2/playlist/${id}/items`,
                { ops: [{ kind: 2, add: { items: trackUris.map(uri => ({ uri })) } }] }
            );
            return true;
        } catch (e) { logDiag("Internal add failed", String(e)); }
        return false;
    }

    let autoCreating = false;
    async function maybeAutoCreate(play) {
        if (!autoCreate || autoCreating) return;
        const date = dateKey(play && play.startedAt);
        if (date !== dateKey()) return; // only the day currently being lived in
        if ((playlistMap[date] || {}).all) return;

        const template = lsGet(K.nameDailyAll) || "{date} FreshBeatz";
        const name = (template.replace(/\{date\}/g, fmtDate(date)).replace(/\{genre\}/g, "All").trim()) || "Fresh Beatz";

        autoCreating = true;
        try {
            const rootlist = await Spicetify.Platform.RootlistAPI.getContents().catch(() => null);
            const found = rootlist?.items?.find(p => p.name === name || p.name.startsWith(name + " (Pt. "));
            if (found) {
                playlistMap[date] = Object.assign({}, playlistMap[date], { all: [found.uri] });
                persist();
                return;
            }
            const uri = await createPlaylistSafe(name);
            if (!uri) return;
            playlistMap[date] = Object.assign({}, playlistMap[date], { all: [uri] });
            persist();
            await addTracksWithRetry(uri, (dailyLog[date] || []).map(t => t.uri));
            Spicetify.showNotification(`✨ Auto-created ${name}`);
        } catch (e) {
            logDiag("Auto-create failed", String(e));
        } finally {
            autoCreating = false;
        }
    }

    // Create or top up the playlist for one slice. `date` is a YYYY-MM-DD key or "weekly";
    // `genre` is "all" or a normalised genre name; `tracks` is the already-filtered selection.
    async function handlePlaylistAction(action, date, genre, tracks) {
        const dailyAll = lsGet(K.nameDailyAll) || "{date} FreshBeatz";
        const dailyGenre = lsGet(K.nameDailyGenre) || "{date} Fresh {genre} Beatz";
        const weeklyAll = lsGet(K.nameWeeklyAll) || "All Fresh Weekly";
        const weeklyGenre = lsGet(K.nameWeeklyGenre) || "{genre} Fresh Weekly";

        let dateStr = date === "weekly" ? "" : fmtDate(date);
        let genreStr = genre === "all" ? "All" : genre;

        let template = "";
        if (date === "weekly") {
            template = genre === "all" ? weeklyAll : weeklyGenre;
        } else {
            template = genre === "all" ? dailyAll : dailyGenre;
        }

        let pBaseName = template.replace(/\{date\}/g, dateStr).replace(/\{genre\}/g, genreStr).trim();
        if (!pBaseName) pBaseName = "Fresh Beatz Playlist";

        if (action === "create") {
            let existing = false;
            try {
                const rootlist = await Spicetify.Platform.RootlistAPI.getContents();
                if (rootlist?.items?.some(p => p.name === pBaseName || p.name.startsWith(pBaseName + " (Pt. "))) existing = true;
            } catch {}
            if (existing) return Spicetify.showNotification("Playlist already exists. Use Sync!", true);
            if (!tracks.length) return Spicetify.showNotification("No tracks found", true);

            const chunks = [];
            for (let i = 0; i < tracks.length; i += 500) chunks.push(tracks.slice(i, i + 500));
            let newUris = [];
            for (let i = 0; i < chunks.length; i++) {
                let pName = pBaseName + (chunks.length > 1 ? ` (Pt. ${i + 1})` : "");
                Spicetify.showNotification(`Creating ${pName}...`);
                let uri = await createPlaylistSafe(pName);
                if (!uri) continue;
                newUris.push(uri);
                await new Promise(r => setTimeout(r, 1500));
                await addTracksWithRetry(uri, chunks[i].map(t => t.uri));
            }
            if (newUris.length) {
                playlistMap[date] = playlistMap[date] || {};
                playlistMap[date][genre] = newUris;
                persist();
                Spicetify.showNotification(`✨ Created ${pBaseName}`);
            }
        } else if (action === "sync") {
            let uris = (playlistMap[date] || {})[genre] || [];
            if (typeof uris === 'string') uris = [uris];

            if (!uris.length) {
                try {
                    const rootlist = await Spicetify.Platform.RootlistAPI.getContents();
                    const found = rootlist?.items?.filter(p => p.name.startsWith(pBaseName));
                    if (found && found.length) {
                        uris = found.map(p => p.uri);
                        playlistMap[date] = playlistMap[date] || {};
                        playlistMap[date][genre] = uris;
                        persist();
                    }
                } catch {}
            }
            if (!uris.length) return Spicetify.showNotification("Playlist not found. Click Create first.", true);
            if (!tracks.length) return Spicetify.showNotification("No tracks to sync", true);

            const existing = new Set();
            const dead = [];
            for (const u of uris) {
                try {
                    const res = await Spicetify.Platform.PlaylistAPI.getContents(u, { limit: 500 });
                    (res?.items || []).forEach(x => existing.add(x.uri));
                } catch (e) { dead.push(u); }
            }

            const live = uris.filter(u => !dead.includes(u));
            if (!live.length) {
                // Could be a deleted playlist or a transient read failure - keep the mapping so a
                // later Sync can recover, and tell the user instead of failing silently.
                return Spicetify.showNotification("Couldn't read the playlist — check your connection or create it again.", true);
            }

            const toAdd = tracks.filter(t => !existing.has(t.uri)).map(t => t.uri);
            if (!toAdd.length) return Spicetify.showNotification("Already up to date!");

            // Spread new tracks over the playlist parts instead of duplicating them into every part.
            let added = 0;
            for (let i = 0, part = 0; i < toAdd.length; i += 500, part = (part + 1) % live.length) {
                const chunk = toAdd.slice(i, i + 500);
                if (await addTracksWithRetry(live[part], chunk)) added += chunk.length;
            }
            if (added) Spicetify.showNotification(`✨ Synced ${added} tracks`);
            else Spicetify.showNotification("Couldn't update the playlist — check Diagnostics.", true);
        }
    }

    // ============================================================
    // REAL-TIME TRACKING
    // ============================================================
    let currentPlay = null;

    function startTracking(item) {
        if (currentPlay) finalizeCurrent();
        if (!item || !item.uri || !item.uri.startsWith("spotify:track:")) return;

        const artist = item.artists?.[0];
        const album = item.album || item.metadata?.album || {};

        currentPlay = {
            uri: item.uri,
 name: item.name || item.metadata?.title || "Unknown",
 artistName: artist?.name || item.metadata?.artist_name || "Unknown",
 artistUri: artist?.uri || item.metadata?.artist_uri || "",
 albumName: album.name || "",
 albumUri: album.uri || "",
 image: album.images?.[0]?.url || item.metadata?.image_url || "",
 duration: item.duration?.milliseconds || 180000,
 startedAt: Date.now(),
 accumulatedMs: 0,
 playStartTime: Spicetify.Player.isPaused?.() ? null : Date.now(),
 recorded: false,
 lastProgress: 0,
        };
        checkThreshold();
    }

    function totalPlayedMs() {
        if (!currentPlay) return 0;
        const running = currentPlay.playStartTime !== null ? Date.now() - currentPlay.playStartTime : 0;
        return currentPlay.accumulatedMs + running;
    }

    function tickProgress(progressMs) {
        if (!currentPlay) return;
        const now = Date.now();
        const paused = Spicetify.Player.isPaused?.() || false;

        if (currentPlay.playStartTime !== null && paused) {
            currentPlay.accumulatedMs += now - currentPlay.playStartTime;
            currentPlay.playStartTime = null;
        } else if (currentPlay.playStartTime === null && !paused) {
            currentPlay.playStartTime = now;
        }

        if (progressMs < currentPlay.lastProgress - 10000) {
            finalizeCurrent();
            return;
        }
        currentPlay.lastProgress = progressMs;
        checkThreshold();
    }

    function checkThreshold() {
        if (!currentPlay || currentPlay.recorded) return;
        const threshold = Math.min(currentPlay.duration * 0.5, 30000);
        if (totalPlayedMs() >= threshold) {
            recordPlay(currentPlay);
            currentPlay.recorded = true;
        }
    }

    // Remember what this client just played, so a stats.fm import does not count the same play twice.
    function rememberLocalPlay(id, ts) {
        localPlays.push({ t: id, ts });
        if (localPlays.length > 120) localPlays = localPlays.slice(-120);
        setJson(K.localPlays, localPlays);
    }

    // Commit one play. Returns early for known tracks: they still count as a play, but a track is a
    // discovery exactly once — the day it was first heard, never again.
    function recordPlay(play) {
        const d = dateKey(play.startedAt);
        const id = idOf(play.uri);

        allPlays[d] = (allPlays[d] || 0) + 1;
        rememberLocalPlay(id, play.startedAt);

        if (seenTracks[id]) { persist(); return; } // replay of something already known

        if (!dailyLog[d]) dailyLog[d] = [];
        if (dailyLog[d].some(x => x.uri === play.uri)) {
            persist();
            return;
        }

        dailyLog[d].push({
            uri: play.uri,
            name: play.name,
            artistName: play.artistName,
            artistUri: play.artistUri,
            albumName: play.albumName,
            albumUri: play.albumUri,
            image: play.image,
            duration: play.duration,
            listenedMs: Math.min(play.duration || 0, Math.round(totalPlayedMs())) || null,
            playedAt: play.startedAt,
        });
        if (!seenTracks[id]) seenTracks[id] = play.startedAt;
        persist();
        maybeAutoCreate(play);
        fetchGenres([play]);
        window.dispatchEvent(new CustomEvent("freshbeatz:update"));
    }

    function finalizeCurrent() {
        if (!currentPlay) return;
        if (!currentPlay.recorded) checkThreshold();
        currentPlay = null;
    }

    // Reconcile with Spotify's own history (last 100 plays) so phone listening is not lost.
    // Idempotent while in flight: boot, the 10-minute timer and the Diagnostics button share one run.
    let sweepInFlight = null;
    function sweepHistory() {
        if (sweepInFlight) return sweepInFlight;
        sweepInFlight = runSweep().finally(() => { sweepInFlight = null; });
        return sweepInFlight;
    }

    async function runSweep() {
        logDiag("Starting history sweep...");
        try {
            const res = await Spicetify.Platform.PlayHistoryAPI.getContents({ limit: 100, offset: 0 });
            const items = res?.items || [];
            const now = Date.now();
            let newCount = 0;
            const newTracksToFetch = [];

            items.forEach((it, i) => {
                if (!it?.uri?.startsWith("spotify:track:")) return;
                const t = idOf(it.uri);
                if (seenTracks[t]) return;
                const ts = it.playedAt ? Date.parse(it.playedAt) : (now - i * 180000);
                const d = dateKey(ts);
                if (!dailyLog[d]) dailyLog[d] = [];
                if (dailyLog[d].some(x => x.uri === it.uri)) return;
                const artist = it.artists?.[0];
                const album = it.album || {};

                const trackObj = {
                    uri: it.uri,
                    name: it.name || "Unknown",
                    artistName: artist?.name || "Unknown",
                    artistUri: artist?.uri || "",
                    albumName: album.name || "",
                    albumUri: album.uri || "",
                    image: album.images?.[0]?.url || "",
                    duration: it.duration?.milliseconds || 180000,
                    listenedMs: null,
                    playedAt: ts,
                };

                dailyLog[d].push(trackObj);
                allPlays[d] = (allPlays[d] || 0) + 1;
                seenTracks[t] = ts;
                newCount++;
                newTracksToFetch.push(trackObj);
            });
            persist();
            fetchGenres(newTracksToFetch);
            logDiag(`Sweep finished. Added ${newCount} new tracks.`);
            window.dispatchEvent(new CustomEvent("freshbeatz:update"));
        } catch (e) { logDiag("Sweep failed", String(e)); }
    }

    const initialItem = Spicetify.Player.data?.item;
    if (initialItem) startTracking(initialItem);

    // One sweep per boot, whether or not something is already playing.
    sweepHistory().then(() => {
        if (lsGet(K.baselineSet) === "1") return;
        seenTracks = getJson(K.seenTracks, {});
        if (!Object.keys(seenTracks).length) {
            return Spicetify.Platform.PlayHistoryAPI.getContents({ limit: 500 }).then(res => {
                (res?.items || []).forEach(it => {
                    if (it?.uri?.startsWith("spotify:track:")) seenTracks[idOf(it.uri)] = Date.now();
                });
                persist();
                lsSet(K.baselineSet, "1");
            });
        }
        lsSet(K.baselineSet, "1");
    });

    Spicetify.Player.addEventListener("songchange", () => startTracking(Spicetify.Player.data?.item));
    Spicetify.Player.addEventListener("onprogress", (e) => {
        const ms = typeof e?.data === "number" ? e.data : (Spicetify.Player.getProgress?.() || 0);
        tickProgress(ms);
    });
    Spicetify.Player.addEventListener("onplaypause", () => { if (currentPlay) checkThreshold(); });
    setInterval(() => { sweepHistory(); if (autoSync) syncStatsFm(false); }, 10 * 60000);
    setTimeout(() => { if (autoSync) syncStatsFm(false); }, 5000);

    // ============================================================
    // REACT APP
    // ============================================================
    function ImageFallback({ src, className, alt, style }) {
        const [error, setError] = React.useState(false);
        if (error || !src) {
            return h("div", { className, style: { ...style, background: 'linear-gradient(135deg, #333 0%, #111 100%)', display: 'flex', alignItems: 'center', justifyContent: 'center' } },
                     h("svg", { width: "24", height: "24", viewBox: "0 0 24 24", fill: "rgba(255,255,255,0.2)" }, h("path", { d: "M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z" }))
            );
        }
        return h("img", { src, className, alt, style, onError: () => setError(true) });
    }

    function App() {
        const [activeTab, setActiveTab] = React.useState("dashboard");
        const [selectedDate, setSelectedDate] = React.useState(dateKey());
        const [selectedGenre, setSelectedGenre] = React.useState("all");
        const [, forceTick] = React.useState(0);
        const [inputUser, setInputUser] = React.useState(statsFmUser);
        const [settingsTab, setSettingsTab] = React.useState("playlists");

        const [names, setNames] = React.useState({
            dailyAll: lsGet(K.nameDailyAll) || "{date} FreshBeatz",
                                                 dailyGenre: lsGet(K.nameDailyGenre) || "{date} Fresh {genre} Beatz",
                                                 weeklyAll: lsGet(K.nameWeeklyAll) || "All Fresh Weekly",
                                                 weeklyGenre: lsGet(K.nameWeeklyGenre) || "{genre} Fresh Weekly"
        });

        React.useEffect(() => {
            const update = () => forceTick(t => t + 1);
            window.addEventListener("freshbeatz:update", update);
            return () => window.removeEventListener("freshbeatz:update", update);
        }, []);

        React.useEffect(() => {
            if (activeTab === "settings" && settingsTab === "about") checkForUpdate(false);
        }, [activeTab, settingsTab]);

        const dates = Object.keys(dailyLog).sort().reverse();
        if (dates.length === 0) dates.push(dateKey());

        let rawTracks = [];
        if (selectedDate === "weekly") {
            const all = Array.from({length: 7}, (_, i) => dateKey(Date.now() - i * 86400000)).flatMap(d => dailyLog[d] || []);
            rawTracks = Array.from(new Map(all.map(t => [t.uri, t])).values()); // Deduplicate identical tracks in weekly view
        } else {
            rawTracks = dailyLog[selectedDate] || [];
        }

        React.useEffect(() => {
            fetchGenres(rawTracks);
        }, [rawTracks]);

        // Dropdown options always describe the whole day/week; the cards below describe the selection.
        const rawGenreCounts = {};
        rawTracks.forEach(t => {
            const g = genreCache[t.artistName];
            if (g && g !== "Unknown" && g !== "Fetching...") {
                rawGenreCounts[g] = (rawGenreCounts[g] || 0) + 1;
            }
        });
        const genreOptions = ["all", ...Object.entries(rawGenreCounts).sort((a, b) => b[1] - a[1]).map(x => x[0])];

        const filteredTracks = selectedGenre === "all"
        ? rawTracks
        : rawTracks.filter(t => (genreCache[t.artistName] || "Unknown") === selectedGenre);

        const genreCounts = {};
        filteredTracks.forEach(t => {
            const g = genreCache[t.artistName];
            if (g && g !== "Unknown" && g !== "Fetching...") {
                genreCounts[g] = (genreCounts[g] || 0) + 1;
            }
        });
        const topGenres = Object.entries(genreCounts).sort((a, b) => b[1] - a[1]);

        const todayRawTracks = dailyLog[dateKey()] || [];
        const todayTracks = selectedGenre === "all" ? todayRawTracks : todayRawTracks.filter(t => (genreCache[t.artistName] || "Unknown") === selectedGenre);

        const totalMs = filteredTracks.reduce((sum, t) => sum + (t.listenedMs ?? t.duration ?? 180000), 0);
        const totalMin = Math.floor(totalMs / 60000);
        const hTime = Math.floor(totalMin / 60);
        const mTime = totalMin % 60;
        const timeStr = hTime > 0 ? `${hTime}` : `${mTime}`;
        const timeSuffix = hTime > 0 ? `h ${mTime}m` : `m`;

        let totalPlaysCount = 0;
        if (selectedDate === "weekly") {
            for(let i=0; i<7; i++) {
                const d = dateKey(Date.now() - i * 86400000);
                totalPlaysCount += (allPlays[d] || 0);
            }
        } else {
            totalPlaysCount = allPlays[selectedDate] || 0;
        }

        const freshTracksCount = filteredTracks.length;   // what the list shows (respects genre filter)
        const periodFreshCount = rawTracks.length;        // what the rate describes (day or week)
        // A rate is only meaningful for days where replays were observable. Older days only know
        // "at least one play per discovery", so they say so instead of pretending to be 100%.
        const hasReplayData = (day) => !!(playsVerified[day] || (replayFrom && day >= replayFrom));
        const rateKnown = selectedDate === "weekly"
            ? Array.from({ length: 7 }, (_, i) => dateKey(Date.now() - i * 86400000)).every(hasReplayData)
            : hasReplayData(selectedDate);
        const safeTotalPlays = totalPlaysCount;
        // Numerator and denominator must cover the same scope: the selected day/week, not the filter.
        const freshRatio = safeTotalPlays > 0 ? Math.min(100, Math.round((periodFreshCount / safeTotalPlays) * 100)) : (periodFreshCount > 0 ? 100 : 0);

        let streak = 0;
        const streakCursor = new Date();
        if (!(dailyLog[dateKey(streakCursor.getTime())] || []).length) {
            streakCursor.setDate(streakCursor.getDate() - 1); // today empty: yesterday can still keep the streak alive
        }
        while ((dailyLog[dateKey(streakCursor.getTime())] || []).length > 0) {
            streak++;
            streakCursor.setDate(streakCursor.getDate() - 1);
        }

        const renderDashboard = () => h("div", null,
                                        h("div", { className: "fb-overview" },
                                          h("div", { className: "fb-card" },
                                            h("div", { className: "fb-big-stat" }, timeStr, h("span", null, timeSuffix)),
                                            h("div", { className: "fb-label" }, "Total Time Listened")
                                          ),
                                          h("div", { className: "fb-card" },
                                            h("div", { className: "fb-big-stat" }, freshTracksCount),
                                            h("div", { className: "fb-label" }, "Fresh Tracks")
                                          ),
                                          h("div", { className: "fb-card" },
                                            h("div", { className: "fb-big-stat" }, Object.keys(genreCounts).length || "0"),
                                            h("div", { className: "fb-label" }, "Genres")
                                          )
                                        ),
                                        h("div", { className: "fb-top-grid" },
                                          h("div", { className: "fb-card" },
                                            h("div", { className: "fb-label", style: { marginBottom: "16px" } }, "Fresh Tracks"),
                                            h("div", { className: "fb-scroll-area" },
                                              filteredTracks.length === 0 ? h("div", { style: { opacity: 0.5 } }, "No tracks found.") :
                                              filteredTracks.map((t, i) => h("div", {
                                                  key: t.uri,
                                                  className: "fb-list-row",
                                                  onClick: () => { try { Spicetify.Player.playUri(t.uri); } catch(e) { console.error(e); } },
                                                                             style: { cursor: "pointer" }
                                              },
                                              h("div", { className: "fb-list-rank" }, i + 1),
                                                                             h(ImageFallback, { src: t.image, className: "fb-list-img" }),
                                                                             h("div", { className: "fb-list-text" },
                                                                               h("div", { className: "fb-list-name" }, t.name),
                                                                               h("div", { className: "fb-list-sub" }, t.artistName + " • " + (genreCache[t.artistName] || "Unknown"))
                                                                             )
                                              ))
                                            )
                                          ),
                                          h("div", { className: "fb-card" },
                                            h("div", { className: "fb-label", style: { marginBottom: "16px" } }, "Top Genres"),
                                            h("div", { className: "fb-scroll-area" },
                                              topGenres.length === 0 ? h("div", { style: { opacity: 0.5 } }, "No data") :
                                              topGenres.map(([g, count], i) => h("div", { key: g, className: "fb-list-row" },
                                                                                 h("div", { className: "fb-list-rank" }, i + 1),
                                                                                 h("div", { className: "fb-list-text" }, h("div", { className: "fb-list-name" }, g)),
                                                                                 h("div", { className: "fb-list-count" }, count + " tracks")
                                              ))
                                            )
                                          ),
                                          h("div", { className: "fb-card" },
                                            h("div", { className: "fb-label", style: { marginBottom: "16px" } }, "Patterns"),
                                            h("div", { className: "fb-pattern-grid" },
                                              h("div", { className: "fb-pattern-box" },
                                                h("div", { className: "fb-pattern-val" }, rateKnown ? freshRatio + "%" : "—"),
                                                h("div", { className: "fb-pattern-lbl" }, "Fresh Rate"),
                                                h("div", { className: "fb-pattern-sub" }, rateKnown
                                                    ? (selectedDate === "weekly" ? "of the week's plays were new" : "of the day's plays were new")
                                                    : "sync stats.fm to measure replays")
                                              ),
                                              h("div", { className: "fb-pattern-box" },
                                                h("div", { className: "fb-pattern-val" }, safeTotalPlays),
                                                h("div", { className: "fb-pattern-lbl" }, "Total Plays"),
                                                h("div", { className: "fb-pattern-sub" }, "tracks played")
                                              ),
                                              h("div", { className: "fb-pattern-box", style: { gridColumn: "span 2" } },
                                                h("div", { className: "fb-pattern-val" }, streak),
                                                h("div", { className: "fb-pattern-lbl" }, "Current Streak"),
                                                h("div", { className: "fb-pattern-sub" }, "consecutive days with discoveries")
                                              )
                                            )
                                          )
                                        ),
                                        todayTracks.length > 0 && h("div", { className: "fb-recent-container" },
                                                                    h("div", { className: "fb-label", style: { marginBottom: "16px" } }, "Recently Played (Today)"),
                                                                    h("div", { className: "fb-recent-scroll" },
                                                                      [...todayTracks].reverse().slice(0, 20).map((t) => h("div", {
                                                                          key: t.uri,
                                                                          className: "fb-recent-item",
                                                                          onClick: () => { try { Spicetify.Player.playUri(t.uri); } catch(e) { console.error(e); } }
                                                                      },
                                                                      h(ImageFallback, { src: t.image, className: "fb-recent-img" }),
                                                                                                                           h("div", { className: "fb-recent-title" }, t.name),
                                                                                                                           h("div", { className: "fb-recent-artist" }, t.artistName)
                                                                      ))
                                                                    )
                                        )
        );

        const wipeAll = () => {
            if (!confirm("Wipe all Fresh Beatz data? This cannot be undone.")) return;
            Object.values(K).forEach(k => lsSet(k, ""));
            seenTracks = {}; dailyLog = {}; playlistMap = {}; allPlays = {}; genreCache = {};
            autoCreate = false; statsFmUser = ""; statsFmName = ""; fmTracks = {}; fmState.last = 0;
            forceTick(t => t + 1);
            Spicetify.showNotification("Data wiped");
        };

        const updateLabel = (st) => {
            if (st.status === "checking") return "Checking GitHub…";
            if (st.status === "current") return `Up to date${st.latest ? ` (v${st.latest})` : ""}.`;
            if (st.status === "outdated") return `Update available: v${st.latest}.`;
            if (st.status === "unavailable") return "Update feed unavailable — the repository may be private, or you are offline.";
            return "Checked at most once every 6 hours while this tab is open.";
        };

        const nameField = (label, value, onChange, hint) => h("div", { className: "fb-settings-row" },
            h("label", null, label),
            h("input", { className: "fb-input", value, onChange }),
            hint ? h("div", { className: "fb-hint" }, hint) : null
        );

        const sectionPlaylists = () => h("div", null,
            h("div", { className: "fb-settings-desc" }, "Tokens: ",
                h("b", null, "{date}"), " becomes 07/11/26 and ",
                h("b", null, "{genre}"), " becomes the selected genre (or “All”)."
            ),
            nameField("Daily playlist · all genres", names.dailyAll,
                (e) => { setNames({ ...names, dailyAll: e.target.value }); lsSet(K.nameDailyAll, e.target.value); },
                "Used by Create / Sync on a single day with no genre filter."),
            nameField("Daily playlist · one genre", names.dailyGenre,
                (e) => { setNames({ ...names, dailyGenre: e.target.value }); lsSet(K.nameDailyGenre, e.target.value); },
                "Used when a genre is selected on a single day."),
            nameField("Weekly playlist · all genres", names.weeklyAll,
                (e) => { setNames({ ...names, weeklyAll: e.target.value }); lsSet(K.nameWeeklyAll, e.target.value); },
                "Used by Create / Sync on the Weekly view."),
            nameField("Weekly playlist · one genre", names.weeklyGenre,
                (e) => { setNames({ ...names, weeklyGenre: e.target.value }); lsSet(K.nameWeeklyGenre, e.target.value); },
                "Used when a genre is selected on the Weekly view.")
        );

        const sectionAutomation = () => h("div", null,
            h("div", { className: "fb-section" },
                h("label", { className: "fb-checkbox-row" },
                    h("input", {
                        type: "checkbox", checked: autoCreate,
                        onChange: (e) => { autoCreate = e.target.checked; lsSet(K.autoCreate, autoCreate ? "1" : ""); forceTick(t => t + 1); }
                    }),
                    h("span", null, "Auto-create the daily playlist")
                ),
                h("div", { className: "fb-hint" }, "Fires once, when the first new track of the day is recorded.")
            ),
            h("div", { className: "fb-section" },
                h("label", { className: "fb-checkbox-row" },
                    h("input", {
                        type: "checkbox", checked: autoSync,
                        onChange: (e) => { autoSync = e.target.checked; lsSet(K.autoSync, autoSync ? "1" : "0"); forceTick(t => t + 1); }
                    }),
                    h("span", null, "Sync plays from stats.fm every 10 minutes")
                ),
                h("div", { className: "fb-hint" }, statsFmUser ? "Uses the linked profile on the stats.fm tab." : "Needs a linked stats.fm profile first.")
            )
        );

        const sectionStatsFm = () => h("div", null,
            h("div", { className: "fb-section" },
                h("div", { className: "fb-settings-desc" }, "Optional. A public stats.fm profile lets Fresh Beatz import plays from your phone — and days before this app existed — with their real listening time."),
                h("div", { className: "fb-settings-row" },
                    h("input", {
                        className: "fb-input", placeholder: "stats.fm username",
                        value: inputUser, onChange: (e) => setInputUser(e.target.value)
                    }),
                    h("div", { className: "fb-btn-row" },
                        h("button", {
                            className: "fb-btn-primary",
                            onClick: async () => { await linkStatsFm(inputUser); setInputUser(statsFmUser); forceTick(t => t + 1); }
                        }, "Save username"),
                        statsFmUser ? h("button", {
                            className: "fb-btn-secondary",
                            disabled: fmState.busy,
                            onClick: () => { syncStatsFm(true); forceTick(t => t + 1); }
                        }, fmState.busy ? "Syncing…" : "Sync now") : null,
                        statsFmUser ? h("button", {
                            className: "fb-btn-secondary",
                            disabled: fmState.busy,
                            onClick: () => { rebuildPlayCounts(7); forceTick(t => t + 1); }
                        }, "Rebuild play counts") : null
                    )
                )
            ),
            h("div", { className: "fb-section" },
                h("div", { className: "fb-status" }, statsFmName ? `Linked as ${statsFmName}` : "Not linked"),
                fmState.last ? h("div", { className: "fb-hint" },
                    `Last sync ${new Date(fmState.last).toLocaleString()}${fmState.added ? ` · +${fmState.added} plays` : ""}`) : null,
                fmState.error ? h("div", { className: "fb-error" }, "Last sync failed — details in Diagnostics.") : null
            )
        );

        const sectionData = () => {
            const days = Object.keys(dailyLog).length;
            const tracks = Object.values(dailyLog).reduce((n, d) => n + d.length, 0);
            const kb = (JSON.stringify(dailyLog).length / 1024).toFixed(0);
            return h("div", null,
                h("div", { className: "fb-section" },
                    h("div", { className: "fb-settings-title" }, "Local data"),
                    h("div", { className: "fb-hint" }, `${days} days · ${tracks} tracks · ${kb} KB in the daily log`),
                    h("div", { className: "fb-hint" }, "Stored with Spicetify.LocalStorage. Trimmed to 730 days only if a write is rejected for size.")
                ),
                h("div", { className: "fb-section fb-danger-zone" },
                    h("div", { className: "fb-settings-title" }, "Danger zone"),
                    h("div", { className: "fb-hint" }, "Deletes the ledger, playlists mapping, genre cache and settings. Spotify playlists are not touched."),
                    h("button", { className: "fb-btn-secondary fb-btn-danger", onClick: wipeAll }, "Wipe all data")
                )
            );
        };

        const sectionAbout = () => h("div", null,
            h("div", { className: "fb-section" },
                h("div", { className: "fb-version-row" },
                    h("div", null,
                        h("div", { className: "fb-settings-title" }, `Fresh Beatz v${VERSION}`),
                        h("div", { className: "fb-hint" }, "Your daily new music discoveries")
                    ),
                    h("button", {
                        className: "fb-btn-secondary",
                        disabled: updateState.status === "checking",
                        onClick: () => checkForUpdate(true)
                    }, updateState.status === "checking" ? "Checking…" : "Check for updates")
                ),
                h("div", { className: updateState.status === "outdated" ? "fb-status fb-status-warn" : "fb-status" },
                    updateLabel(updateState)),
                updateState.status === "outdated" ? h("a", {
                    className: "fb-btn-secondary", href: updateState.url, target: "_blank", rel: "noreferrer"
                }, "Open repository") : null
            ),
            h("div", { className: "fb-section" },
                h("div", { className: "fb-settings-title" }, "Changelog"),
                h("div", { className: "fb-changelog" }, CHANGELOG.map(entry => h("div", { key: entry.version, className: "fb-change-entry" },
                    h("div", { className: "fb-change-head" },
                        h("b", null, `v${entry.version}`),
                        h("span", { className: "fb-hint" }, entry.date)
                    ),
                    h("ul", null, entry.changes.map((c, i) => h("li", { key: i }, c)))
                )))
            )
        );

        // Settings follow the Listening Stats layout: a section list on the left, one page on
        // the right, each page opening with a title and a one-line description.
        const SETTINGS_SECTIONS = [
            ["playlists", "Playlists", "Names, auto-creation and how each list is built."],
            ["automation", "Automation", "What happens without you: sweeps, refreshes and defaults."],
            ["statsfm", "stats.fm", "Your profile, and what is read from it."],
            ["data", "Data", "Exports, imports and what is stored on this device."],
            ["about", "About", "Version, changelog and where the code lives."]
        ];
        const renderSettings = () => {
            const active = SETTINGS_SECTIONS.find(([id]) => id === settingsTab) || SETTINGS_SECTIONS[0];
            return h("div", { className: "fb-settings-page" },
                h("aside", { className: "fb-set-nav" },
                    h("div", { className: "fb-set-nav-title" }, "Settings"),
                    SETTINGS_SECTIONS.map(([id, label]) =>
                        h("button", {
                            key: id,
                            className: `fb-subtab fb-set-nav-item ${settingsTab === id ? "active" : ""}`,
                            onClick: () => setSettingsTab(id)
                        }, label)
                    )
                ),
                h("div", { className: "fb-set-main" },
                    h("h2", { className: "fb-set-heading" }, active[1]),
                    h("p", { className: "fb-set-desc" }, active[2]),
                    settingsTab === "playlists" && sectionPlaylists(),
                    settingsTab === "automation" && sectionAutomation(),
                    settingsTab === "statsfm" && sectionStatsFm(),
                    settingsTab === "data" && sectionData(),
                    settingsTab === "about" && sectionAbout()
                )
            );
        };

        const renderDiagnostics = () => h("div", null,
                                          h("div", { style: { display: "flex", justifyContent: "space-between", marginBottom: "16px" } },
                                            h("div", { className: "fb-label" }, "System Logs"),
                                            h("div", null,
                                              h("button", { className: "fb-btn-secondary", style: { marginRight: "8px" }, onClick: async () => {
                                                  logDiag("Manual sweep triggered");
                                                  forceTick(t => t + 1);
                                                  await sweepHistory();
                                              }}, "Force Refresh"),
                                              h("button", { className: "fb-btn-secondary", style: { marginRight: "8px" }, onClick: () => {
                                                  navigator.clipboard.writeText(logs.join("\n"));
                                                  Spicetify.showNotification("Logs copied!");
                                              }}, "Copy All")
                                            )
                                          ),
                                          h("pre", { className: "fb-diag-box" }, logs.join("\n") || "No logs yet.")
        );

        return h("div", { className: "fb-page" },
                 h("div", { className: "fb-header" },
                   h("div", { className: "fb-title-area" },
                     h("h1", null, "Fresh Beatz"),
                     h("p", null, "Your daily new music discoveries")
                   ),
                   h("div", { className: "fb-actions" },
                     activeTab === "dashboard" && h("select", {
                         className: "fb-select",
                         value: selectedDate,
                         onChange: (e) => { setSelectedDate(e.target.value); setSelectedGenre("all"); }
                     },
                     h("option", { value: "weekly" }, "Weekly (Last 7 Days)"),
                                                    dates.map(d => h("option", { key: d, value: d }, d === dateKey() ? "Today" : fmtDate(d)))
                     ),
                     activeTab === "dashboard" && h("select", {
                         className: "fb-select",
                         value: selectedGenre,
                         onChange: (e) => setSelectedGenre(e.target.value)
                     },
                     genreOptions.map(g => h("option", { key: g, value: g }, g === "all" ? "All Genres" : g))
                     ),
                     activeTab === "dashboard" && h("button", {
                         className: "fb-btn-primary",
                         onClick: () => handlePlaylistAction("create", selectedDate, selectedGenre, filteredTracks)
                     }, "Create Playlist"),
                     activeTab === "dashboard" && h("button", {
                         className: "fb-btn-secondary",
                         disabled: filteredTracks.length === 0,
                         onClick: () => handlePlaylistAction("sync", selectedDate, selectedGenre, filteredTracks)
                     }, "Sync to Playlist")
                   )
                 ),
                 h("div", { className: "fb-tabs" },
                   h("button", { className: `fb-tab ${activeTab === 'dashboard' ? 'active' : ''}`, onClick: () => setActiveTab('dashboard') }, "Dashboard"),
                   h("button", { className: `fb-tab ${activeTab === 'settings' ? 'active' : ''}`, onClick: () => setActiveTab('settings') }, "Settings"),
                   h("div", { className: "fb-tabs-spacer" }),
                   h("button", { className: `fb-tab ${activeTab === 'diagnostics' ? 'active' : ''}`, onClick: () => setActiveTab('diagnostics') }, "Diagnostics")
                 ),
                 activeTab === "dashboard" && renderDashboard(),
                 activeTab === "diagnostics" && renderDiagnostics(),
                 activeTab === "settings" && renderSettings()
        );
    }

    window.render = function() { return h(App); };
    window.unmount = function() {};
  // ---------------------------------------------------------------- update card
  // Same shape as the Listening Stats updater dialog: title, release notes rendered from
  // CHANGELOG.md, the update command with a Copy button, a link to the release, and a
  // snooze ("Later"). "Update now" is this project's addition.
  (function UpdateCard() {
    "use strict";
    const RAW = "https://raw.githubusercontent.com/GeeNuTz/freshbeatz/main/";
    const PAGE = "https://github.com/GeeNuTz/freshbeatz/releases";
    const CHECK_EVERY = 6 * 3600 * 1000;
    const SNOOZE_MS = 3 * 86400000;
    const KEY_SEEN = "freshbeatz:updateCard:seen";
    const KEY_CHECKED = "freshbeatz:updateCard:checked";
    const KEY_SNOOZE = "freshbeatz:updateCard:snooze";
    const CMD = 'for f in index.js manifest.json style.css; do curl -fsSL "https://raw.githubusercontent.com/GeeNuTz/freshbeatz/main/$f" -o ~/.config/spicetify/CustomApps/freshbeatz/$f; done';
    const ls = {
      get(k) { try { return window.Spicetify?.LocalStorage?.get(k) ?? localStorage.getItem(k); } catch { return null; } },
      set(k, v) { try { if (window.Spicetify?.LocalStorage?.set) window.Spicetify.LocalStorage.set(k, v); else localStorage.setItem(k, v); } catch {} },
    };
    const parts = (v) => String(v).split(".").map((n) => parseInt(n, 10) || 0);
    function newer(a, b) {
      const x = parts(a), y = parts(b);
      for (let i = 0; i < Math.max(x.length, y.length); i++) {
        const d = (x[i] || 0) - (y[i] || 0);
        if (d) return d > 0;
      }
      return false;
    }
    async function text(url) {
      const r = await fetch(url, { cache: "no-store" });
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.text();
    }

    // Minimal markdown: headings, bullets, paragraphs, inline code and bold.
    function inline(s) {
      const frag = document.createDocumentFragment();
      const re = /(\*\*[^*]+\*\*|`[^`]+`)/g;
      let last = 0, m;
      while ((m = re.exec(s))) {
        if (m.index > last) frag.appendChild(document.createTextNode(s.slice(last, m.index)));
        const tok = m[0];
        if (tok.startsWith("**")) {
          const b = document.createElement("strong");
          b.textContent = tok.slice(2, -2);
          frag.appendChild(b);
        } else {
          const c = document.createElement("code");
          c.textContent = tok.slice(1, -1);
          frag.appendChild(c);
        }
        last = m.index + tok.length;
      }
      if (last < s.length) frag.appendChild(document.createTextNode(s.slice(last)));
      return frag;
    }
    function renderNotes(md) {
      const host = document.createElement("div");
      host.className = "su-notes";
      for (const rawLine of md.split("\n")) {
        const line = rawLine.trim();
        if (!line) continue;
        const h = line.match(/^(#{2,4})\s+(.*)$/);
        const li = line.match(/^[-*]\s+(.*)$/);
        if (h) {
          const tag = h[1].length >= 4 ? "h4" : "h3";
          const node = document.createElement(tag);
          node.appendChild(inline(h[2]));
          host.appendChild(node);
        } else if (li) {
          let ul = host.lastElementChild;
          if (!ul || ul.tagName !== "UL") { ul = document.createElement("ul"); host.appendChild(ul); }
          const item = document.createElement("li");
          item.appendChild(inline(li[1]));
          ul.appendChild(item);
        } else {
          const p = document.createElement("p");
          p.appendChild(inline(line));
          host.appendChild(p);
        }
      }
      return host;
    }

    function styles() {
      if (document.getElementById("su-card-style")) return;
      const s = document.createElement("style");
      s.id = "su-card-style";
      s.textContent = `
        .su-update{position:fixed;inset:0;margin:auto;width:min(560px,calc(100vw - 48px));max-height:calc(100vh - 64px);
          padding:20px;border:0;border-radius:12px;background:#1b1d24;color:#eef1f6;
          box-shadow:0 24px 64px rgba(0,0,0,.55);display:flex;flex-direction:column;gap:12px;z-index:99999}
        .su-update::backdrop{background:rgba(0,0,0,.55)}
        .su-head{display:flex;justify-content:space-between;align-items:center;gap:12px}
        .su-head h2{margin:0;font-size:20px;letter-spacing:-.02em;color:#5cf2a8}
        .su-close{background:transparent;border:0;color:#cfd6e2;cursor:pointer;font-size:18px;line-height:1;padding:4px 6px;border-radius:6px}
        .su-close:hover{background:rgba(255,255,255,.08)}
        .su-notes{flex:1 1 auto;min-height:0;overflow-y:auto;max-width:70ch;font-size:13px;line-height:1.55;color:#cfd6e2}
        .su-notes h3{margin:10px 0 4px;font-size:14px;color:#eef1f6}
        .su-notes h4{margin:8px 0 4px;font-size:13px;color:#eef1f6}
        .su-notes ul{margin:4px 0 8px;padding-left:18px}
        .su-notes li{margin:2px 0}
        .su-notes code{background:#242732;padding:1px 5px;border-radius:4px;font-size:12px}
        .su-muted{color:#8b93a3;font-size:12px;margin:0}
        .su-foot{display:grid;gap:8px;padding-top:12px;border-top:1px solid rgba(255,255,255,.1)}
        .su-cmd{display:flex;align-items:center;gap:8px;min-width:0}
        .su-cmd code{flex:1;min-width:0;overflow-x:auto;white-space:nowrap;padding:8px 10px;border-radius:6px;background:#242732;font-size:11px}
        .su-btn{border:1px solid rgba(255,255,255,.18);background:transparent;color:#cfd6e2;border-radius:8px;padding:6px 12px;cursor:pointer;font-size:12px}
        .su-btn:hover{background:rgba(255,255,255,.06)}
        .su-primary{border:0;background:#5cf2a8;color:#08120c;font-weight:700}
        .su-actions{display:flex;gap:8px;justify-content:flex-end}
        .su-link{color:#5cf2a8;font-size:12px;text-decoration:none}
      `;
      document.head.appendChild(s);
    }

    function copy(value) {
      try {
        const api = window.Spicetify?.Platform?.ClipboardAPI;
        if (api?.copy) api.copy(value); else navigator.clipboard?.writeText(value);
        window.Spicetify?.showNotification?.("Copied. Paste it in a terminal.", false);
      } catch (e) {}
    }

    function show(version, notes) {
      styles();
      document.querySelector(".su-update")?.remove();
      const dlg = document.createElement("dialog");
      dlg.className = "su-update";

      const head = document.createElement("div");
      head.className = "su-head";
      const h2 = document.createElement("h2");
      h2.textContent = "Fresh Beatz " + version + " is out";
      const close = document.createElement("button");
      close.className = "su-close";
      close.type = "button";
      close.setAttribute("aria-label", "Close");
      close.textContent = "✕";
      head.appendChild(h2); head.appendChild(close);

      const notesEl = notes && notes.trim() ? renderNotes(notes) : document.createElement("div");
      if (!notes || !notes.trim()) notesEl.textContent = "No notes for this release.";

      const foot = document.createElement("div");
      foot.className = "su-foot";
      const hint = document.createElement("p");
      hint.className = "su-muted";
      hint.textContent = "To update, run this in a terminal, then restart Spotify:";
      const cmdRow = document.createElement("div");
      cmdRow.className = "su-cmd";
      const code = document.createElement("code");
      code.textContent = CMD;
      const copyBtn = document.createElement("button");
      copyBtn.className = "su-btn";
      copyBtn.type = "button";
      copyBtn.textContent = "Copy";
      copyBtn.onclick = () => copy(CMD);
      cmdRow.appendChild(code); cmdRow.appendChild(copyBtn);

      const link = document.createElement("a");
      link.className = "su-link";
      link.href = PAGE;
      link.target = "_blank";
      link.rel = "noreferrer noopener";
      link.textContent = "Open the release on GitHub";

      const actions = document.createElement("div");
      actions.className = "su-actions";
      const later = document.createElement("button");
      later.className = "su-btn";
      later.type = "button";
      later.textContent = "Later";
      const now = document.createElement("button");
      now.className = "su-btn su-primary";
      now.type = "button";
      now.textContent = "Update now";

      const dismiss = () => {
        ls.set(KEY_SEEN, version);
        ls.set(KEY_SNOOZE, String(Date.now() + SNOOZE_MS));
        try { dlg.close(); } catch {}
        dlg.remove();
      };
      close.onclick = dismiss;
      later.onclick = dismiss;
      dlg.addEventListener("cancel", (e) => { e.preventDefault(); dismiss(); });
      dlg.addEventListener("click", (e) => {
        const r = dlg.getBoundingClientRect();
        if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dismiss();
      });

      now.onclick = async () => {
        now.disabled = true;
        now.textContent = "Updating…";
        try {
          const src = await text(RAW + "index.js");
          const api = window["FreshBeatz"];
          if (api && typeof api.reload === "function") {
            api.reload();
            (0, eval)(src);
            ls.set(KEY_SEEN, version);
            window.Spicetify?.showNotification?.("Fresh Beatz " + version + " loaded", false);
            dlg.remove();
          } else {
            now.textContent = "Restart Spotify to finish";
            ls.set(KEY_SEEN, version);
            setTimeout(() => { try { dlg.close(); } catch {} dlg.remove(); }, 2200);
          }
        } catch (e) {
          now.textContent = "Update failed — try later";
          setTimeout(() => { now.disabled = false; now.textContent = "Update now"; }, 2500);
        }
      };

      actions.appendChild(later); actions.appendChild(now);
      foot.appendChild(hint); foot.appendChild(cmdRow); foot.appendChild(link); foot.appendChild(actions);
      dlg.appendChild(head); dlg.appendChild(notesEl); dlg.appendChild(foot);
      document.body.appendChild(dlg);
      try { dlg.showModal(); } catch { dlg.setAttribute("open", ""); }
    }

    async function check() {
      if (typeof document === "undefined" || typeof document.createElement !== "function" || !document.body) return;
      const last = parseInt(ls.get(KEY_CHECKED) || "0", 10) || 0;
      if (Date.now() - last < CHECK_EVERY) return;
      ls.set(KEY_CHECKED, String(Date.now()));
      const snoozeUntil = parseInt(ls.get(KEY_SNOOZE) || "0", 10) || 0;
      if (Date.now() < snoozeUntil) return;
      try {
        const src = await text(RAW + "index.js");
        const m = src.match(/VERSION\s*=\s*"([0-9.]+)"/);
        if (!m || !newer(m[1], VERSION)) return;
        if (ls.get(KEY_SEEN) === m[1]) return;
        const md = await text(RAW + "CHANGELOG.md").catch(() => "");
        const lines = md.split("\n");
        const at = lines.findIndex((l) => /^## /.test(l) && l.indexOf(m[1]) !== -1);
        let section = "";
        if (at !== -1) {
          const rest = lines.slice(at + 1);
          const nextAt = rest.findIndex((l) => /^## /.test(l));
          section = (nextAt === -1 ? rest : rest.slice(0, nextAt)).join("\n");
        }
        show(m[1], section);
      } catch (e) {}
    }

    try { window.FreshBeatzUpdateCheck = check; } catch {}
    setTimeout(check, 10000);
    setInterval(check, CHECK_EVERY);
  })();




})();
