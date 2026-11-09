// v11.2.0 features: honest listening time, plays from sweeps, auto-create, quota safety,
// genre queue robustness.
import { createHarness, flatText, findAll } from "./harness.mjs";

const SRC = process.env.TARGET || new URL("../v11.2.0/index.js", import.meta.url).pathname;
const base = new Date("2026-11-09T10:00:00+01:00").getTime();
const TODAY = "2026-11-09";

const results = [];
function check(name, actual, expected, note = "") {
    const pass = JSON.stringify(actual) === JSON.stringify(expected);
    results.push({ name, pass });
    console.log(`${pass ? "PASS" : "FAIL"}  ${name}${note ? "\n      ↳ " + note : ""}`);
    if (!pass) console.log(`      actual=${JSON.stringify(actual)} expected=${JSON.stringify(expected)}`);
}
const flush = async (h, rounds = 40, step = 100) => {
    for (let i = 0; i < rounds; i++) { await new Promise(r => setImmediate(r)); h.clock.advance(step); }
};
const item = (id, name, artist, ms = 240000) => ({
    uri: `spotify:track:${id}`, name,
    artists: [{ name: artist, uri: `spotify:artist:${artist}` }],
    album: { name: `${name} LP`, uri: `spotify:album:${id}`, images: [] },
    duration: { milliseconds: ms }, metadata: {},
});
const log = (h) => JSON.parse(h.store.get("freshbeatz:dailyLog:v1") || "{}");
const plays = (h) => JSON.parse(h.store.get("freshbeatz:allPlays:v1") || "{}");
const button = (tree, label) => findAll(tree, n => n.type === "button" && flatText(n).includes(label))[0];

// 1. listening time is real, not the track length
{
    const h = createHarness(SRC, { startTime: base, history: [] });
    await flush(h); h.render();
    h.setNowPlaying(item("t1", "Ten Minutes", "A", 600000));
    h.dispatch("songchange");
    h.clock.advance(90000);
    h.dispatch("onprogress", { data: 90000 });
    await flush(h);
    const rec = (log(h)[TODAY] || [])[0] || {};
    check("listenedMs is the ~90 s actually heard", rec.listenedMs >= 90000 && rec.listenedMs < 95000, true,
        `stored ${rec.listenedMs} for a 600 s track`);
    const tree = h.render();
    const card = findAll(tree, n => n.props?.className === "fb-card").map(flatText).find(t => t.includes("Total Time"));
    check("Total Time shows the listened minute, not 10 minutes", /1\s*m/.test(card || ""), true, card);
}
// 2. sweep counts plays
{
    const history = [
        { uri: "spotify:track:h1", name: "H1", artists: [{ name: "A", uri: "spotify:artist:a" }], album: { name: "x", images: [] }, duration: { milliseconds: 200000 }, playedAt: new Date(base - 60000).toISOString() },
        { uri: "spotify:track:h2", name: "H2", artists: [{ name: "A", uri: "spotify:artist:a" }], album: { name: "x", images: [] }, duration: { milliseconds: 200000 }, playedAt: new Date(base - 120000).toISOString() },
    ];
    const h = createHarness(SRC, { startTime: base, history });
    await flush(h); h.render(); await flush(h);
    check("history sweep increments Total Plays", plays(h)[TODAY], 2);
}
// 3. auto-create is off by default
{
    const h = createHarness(SRC, { startTime: base, history: [] });
    await flush(h); h.render();
    h.setNowPlaying(item("a1", "New", "A"));
    h.dispatch("songchange");
    h.clock.advance(31000); h.dispatch("onprogress", { data: 31000 });
    await flush(h, 60, 400);
    check("auto-create off: no playlist is created", h.calls.createPlaylist.length, 0);
}
// 4. auto-create on: one playlist holding the day's tracks
{
    const h = createHarness(SRC, { startTime: base, history: [], cosmosFails: true, storage: { "freshbeatz:autoCreate:v1": "1" } });
    await flush(h); h.render();
    h.setNowPlaying(item("a2", "New Track", "A"));
    h.dispatch("songchange");
    h.clock.advance(31000); h.dispatch("onprogress", { data: 31000 });
    await flush(h, 80, 400);
    check("auto-create makes today's playlist once", h.calls.createPlaylist.map(c => c.name), ["09/11/26 FreshBeatz"]);
    check("auto-create seeds it with today's tracks",
        h.calls.add.flatMap(a => a.uris), ["spotify:track:a2"]);
    const map = JSON.parse(h.store.get("freshbeatz:playlistMap:v2") || "{}");
    check("auto-create records the mapping", Array.isArray(map[TODAY]?.all) && map[TODAY].all.length, 1);
}
// 5. quota overflow prunes instead of losing writes
{
    const old = {};
    for (let i = 0; i < 800; i++) old[`2024-${String(1 + (i % 12)).padStart(2, "0")}-${String(1 + (i % 28)).padStart(2, "0")}`] = [{ uri: `spotify:track:o${i}`, name: "O", artistName: "A", artistUri: "", albumName: "", albumUri: "", image: "", duration: 200000, playedAt: base }];
    const size = JSON.stringify(old).length;
    const h = createHarness(SRC, { startTime: base, history: [], quotaBytes: size + 100, storage: { "freshbeatz:dailyLog:v1": JSON.stringify(old) } });
    await flush(h); h.render();
    h.setNowPlaying(item("q1", "Q", "A"));
    h.dispatch("songchange");
    h.clock.advance(31000); h.dispatch("onprogress", { data: 31000 });
    await flush(h);
    const after = log(h);
    const keys = Object.keys(after);
    check("quota overflow keeps the newest day", keys.includes(TODAY), true, `${keys.length} days left`);
    const cutoff = new Date(base - 730 * 86400000).toISOString().slice(0, 10);
    check("quota overflow trims days older than the retention window", keys.filter(k => k < cutoff).length, 0,
        `cutoff ${cutoff}, ${keys.length} days kept`);
}
// 6. interrupted genre lookups do not stay "Fetching..."
{
    const h = createHarness(SRC, {
        startTime: base, history: [], genres: {},
        storage: { "freshbeatz:dailyLog:v1": JSON.stringify({ [TODAY]: [{ uri: "spotify:track:g1", name: "G", artistName: "Ghost", artistUri: "spotify:artist:ghost", albumName: "", albumUri: "", image: "", duration: 200000, playedAt: base }] }) },
    });
    await flush(h); h.render(); await flush(h, 60, 200);
    const cache = JSON.parse(h.store.get("freshbeatz:genreCache:v2") || "{}");
    check("failed lookup resolves to Unknown, not Fetching...", cache["Ghost"], "Unknown");
}
// 7. a lookup started mid-batch still completes (queue)
{
    const track = (id, artist) => ({ uri: `spotify:track:${id}`, name: id, artistName: artist, artistUri: `spotify:artist:${artist}`, albumName: "", albumUri: "", image: "", duration: 200000, playedAt: base });
    const h = createHarness(SRC, {
        startTime: base, history: [], genresDelay: 60000,
        genres: { "spotify:artist:Slow": "house", "spotify:artist:Fast": "techno" },
        storage: { "freshbeatz:dailyLog:v1": JSON.stringify({ [TODAY]: [track("s1", "Slow")] }) },
    });
    await flush(h, 4, 50); h.render(); await flush(h, 2, 50); // Slow is mid-flight, 60 s api delay
    h.setNowPlaying(item("f1", "Fast", "Fast", 200000));
    h.dispatch("songchange");
    h.clock.advance(31000); h.dispatch("onprogress", { data: 31000 }); // records while Slow still in flight
    await flush(h, 200, 500);
    const cache = JSON.parse(h.store.get("freshbeatz:genreCache:v2") || "{}");
    check("artist queued during an active fetch is resolved", cache["Fast"], "Techno", JSON.stringify(cache));
}

// 8. legacy days get a sane play count
{
    const h = createHarness(SRC, {
        startTime: base, history: [],
        storage: { "freshbeatz:dailyLog:v1": JSON.stringify({ [TODAY]: [
            { uri: "spotify:track:l1", name: "L1", artistName: "A", artistUri: "", albumName: "", albumUri: "", image: "", duration: 200000, playedAt: base },
            { uri: "spotify:track:l2", name: "L2", artistName: "A", artistUri: "", albumName: "", albumUri: "", image: "", duration: 200000, playedAt: base },
        ] }) },
    });
    await flush(h); h.render(); await flush(h);
    check("legacy ledger backfills Total Plays", plays(h)[TODAY], 2);
}

// 9. dead stats.fm control removed
{
    const h = createHarness(SRC, { startTime: base, history: [] });
    await flush(h); h.render();
    const tree = h.render();
    findAll(tree, n => n.type === "button" && flatText(n) === "Settings")[0].props.onClick();
    await flush(h);
    const text = flatText(h.render());
    check("settings offers section sub-tabs", /Playlists/.test(text) && /Automation/.test(text) && /About/.test(text), true);
}

const failed = results.filter(r => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} feature checks passed`);
process.exitCode = failed.length ? 1 : 0;
