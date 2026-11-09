// Regression suite: core behaviour that must not change between v11.0.0 and v11.1.0.
import { createHarness, flatText, findAll } from "./harness.mjs";

const SRC = process.env.TARGET || new URL("../current/index.js", import.meta.url).pathname;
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
const button = (tree, label) => findAll(tree, n => n.type === "button" && flatText(n).includes(label))[0];
const log = (h) => JSON.parse(h.store.get("freshbeatz:dailyLog:v1") || "{}");

// 1. real-time: 31 s of a fresh track records it
{
    const h = createHarness(SRC, { startTime: base, history: [] });
    await flush(h);
    h.render();
    h.setNowPlaying(item("r1", "Fresh One", "ArtistA"));
    h.dispatch("songchange");
    h.clock.advance(31000);
    h.dispatch("onprogress", { data: 31000 });
    await flush(h);
    check("31 s play records the track", (log(h)[TODAY] || []).map(t => t.uri), ["spotify:track:r1"]);
}
// 2. skipping after 10 s does not record
{
    const h = createHarness(SRC, { startTime: base, history: [] });
    await flush(h);
    h.render();
    h.setNowPlaying(item("r2", "Skipped", "ArtistA"));
    h.dispatch("songchange");
    h.clock.advance(10000);
    h.dispatch("onprogress", { data: 10000 });
    h.setNowPlaying(item("r3", "Next", "ArtistB"));
    h.dispatch("songchange");
    await flush(h);
    const uris = Object.values(log(h)).flat().map(t => t.uri);
    check("10 s skip is not recorded", uris.includes("spotify:track:r2"), false);
}
// 3. history sweep adds once, second sweep is a no-op
{
    const history = [
        { uri: "spotify:track:s1", name: "S1", artists: [{ name: "A", uri: "spotify:artist:a" }], album: { name: "x", images: [] }, duration: { milliseconds: 200000 }, playedAt: new Date(base - 30000).toISOString() },
    ];
    const h = createHarness(SRC, { startTime: base, history });
    await flush(h);
    h.render();
    await flush(h);
    const first = Object.values(log(h)).flat().length;
    h.clock.advance(11 * 60000); // fire the 10-minute interval
    await flush(h);
    const second = Object.values(log(h)).flat().length;
    check("repeated sweeps do not duplicate tracks", [first, second], [1, 1]);
}
// 4. create names parts and chunks at 500
{
    const tracks = Array.from({ length: 600 }, (_, i) => ({
        uri: `spotify:track:c${i}`, name: `C${i}`, artistName: "A", artistUri: "spotify:artist:a",
        albumName: "x", albumUri: "", image: "", duration: 180000, playedAt: base,
    }));
    const h = createHarness(SRC, {
        startTime: base, history: [], cosmosFails: true,
        storage: { "freshbeatz:dailyLog:v1": JSON.stringify({ [TODAY]: tracks }) },
    });
    await flush(h);
    const tree = h.render();
    button(tree, "Create Playlist").props.onClick();
    await flush(h, 120, 500);
    check("600 tracks split into two parts", h.calls.createPlaylist.map(c => c.name),
        ["09/11/26 FreshBeatz (Pt. 1)", "09/11/26 FreshBeatz (Pt. 2)"]);
    check("parts hold 500 + 100", h.calls.add.map(a => a.uris.length).sort((a, b) => b - a), [500, 100]);
}
// 5. weekly create name
{
    const h = createHarness(SRC, {
        startTime: base, history: [], cosmosFails: true,
        storage: { "freshbeatz:dailyLog:v1": JSON.stringify({ [TODAY]: [{ uri: "spotify:track:w", name: "W", artistName: "A", artistUri: "spotify:artist:a", albumName: "x", albumUri: "", image: "", duration: 180000, playedAt: base }] }) },
    });
    await flush(h);
    const tree = h.render();
    findAll(tree, n => n.type === "select")[0].props.onChange({ target: { value: "weekly" } });
    await flush(h);
    const tree2 = h.render();
    button(tree2, "Create Playlist").props.onClick();
    await flush(h, 60, 300);
    check("weekly all-genres playlist name", h.calls.createPlaylist.map(c => c.name), ["All Fresh Weekly"]);
}
// 6. wipe clears everything
{
    const h = createHarness(SRC, {
        startTime: base, history: [],
        storage: { "freshbeatz:dailyLog:v1": JSON.stringify({ [TODAY]: [{ uri: "spotify:track:w", name: "W", artistName: "A", artistUri: "spotify:artist:a", albumName: "x", albumUri: "", image: "", duration: 180000, playedAt: base }] }) },
    });
    await flush(h);
    const tree = h.render();
    findAll(tree, n => n.type === "button" && flatText(n) === "Settings")[0].props.onClick();
    await flush(h);
    const tree2 = h.render();
    button(tree2, "Data").props.onClick();
    await flush(h);
    const tree3 = h.render();
    button(tree3, "Wipe all data").props.onClick();
    await flush(h);
    check("wipe empties the daily log", h.store.get("freshbeatz:dailyLog:v1"), "");
}
// 7. genre cached after first fetch
{
    const h = createHarness(SRC, {
        startTime: base, history: [], genres: { "spotify:artist:a": "house" },
        storage: { "freshbeatz:dailyLog:v1": JSON.stringify({ [TODAY]: [{ uri: "spotify:track:g", name: "G", artistName: "ArtistA", artistUri: "spotify:artist:a", albumName: "x", albumUri: "", image: "", duration: 180000, playedAt: base }] }) },
    });
    await flush(h);
    h.render();
    await flush(h);
    const cache = JSON.parse(h.store.get("freshbeatz:genreCache:v2") || "{}");
    check("artist genre is cached as House", cache["ArtistA"], "House");
}
// 8. render survives a large library
{
    const tracks = Array.from({ length: 400 }, (_, i) => ({ uri: `spotify:track:l${i}`, name: `L${i}`, artistName: `Art${i % 20}`, artistUri: "", albumName: "x", albumUri: "", image: "", duration: 200000, playedAt: base }));
    const h = createHarness(SRC, { startTime: base, history: [], storage: { "freshbeatz:dailyLog:v1": JSON.stringify({ [TODAY]: tracks }) } });
    await flush(h);
    let ok = true;
    try { h.render(); } catch (e) { ok = false; }
    check("dashboard renders 400 tracks", ok, true);
}

// 9. boot still sweeps history while a track is already playing
{
    const history = [{ uri: "spotify:track:pb", name: "PB", artists: [{ name: "A", uri: "spotify:artist:a" }], album: { name: "x", images: [] }, duration: { milliseconds: 200000 }, playedAt: new Date(base - 200000).toISOString() }];
    const h = createHarness(SRC, { startTime: base, history, nowPlaying: item("np", "Now Playing", "ArtistA") });
    await flush(h);
    check("boot sweeps history even with a track playing", h.calls.getContents.length >= 1, true);
}

const failed = results.filter(r => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} regression checks passed`);
process.exitCode = failed.length ? 1 : 0;
