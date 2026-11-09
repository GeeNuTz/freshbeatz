// Genre fallback without any account link: anonymous stats.fm search, matched by Spotify artist id.
import { createHarness, flatText, findAll } from "./harness.mjs";

const SRC = process.env.TARGET || new URL("../v11.2.2/index.js", import.meta.url).pathname;
const base = new Date("2026-11-09T10:00:00+01:00").getTime();
const TODAY = "2026-11-09";

const results = [];
function check(name, actual, expected, note = "") {
    const pass = JSON.stringify(actual) === JSON.stringify(expected);
    results.push({ name, pass });
    console.log(`${pass ? "PASS" : "FAIL"}  ${name}${note ? "\n      ↳ " + note : ""}`);
    if (!pass) console.log(`      actual=${JSON.stringify(actual)} expected=${JSON.stringify(expected)}`);
}
const flush = async (h, rounds = 40, step = 150) => {
    for (let i = 0; i < rounds; i++) { await new Promise(r => setImmediate(r)); h.clock.advance(step); }
};
const seed = (artistUri, artistName) => ({
    "freshbeatz:dailyLog:v1": JSON.stringify({ [TODAY]: [{ uri: "spotify:track:g1", name: "G", artistName, artistUri, albumName: "", albumUri: "", image: "", duration: 200000, playedAt: base }] }),
});
const searchHit = (spotifyId, genre) => ({
    ok: true, status: 200,
    json: async () => ({ items: { artists: [{ name: "Whatever", genres: [genre], externalIds: { spotify: [spotifyId] } }] } }),
});

// 1. anonymous fallback fills the genre
{
    const h = createHarness(SRC, {
        startTime: base, history: [],
        storage: seed("spotify:artist:a1", "Roaming Data"),
        fetchImpl: () => searchHit("a1", "uk garage"),
    });
    await flush(h); h.render(); await flush(h);
    const cache = JSON.parse(h.store.get("freshbeatz:genreCache:v2") || "{}");
    check("stats.fm search fills an unknown artist", cache["Roaming Data"], "UK Garage");
}
// 2. a same-name artist with a different Spotify id is rejected
{
    const h = createHarness(SRC, {
        startTime: base, history: [],
        storage: seed("spotify:artist:a1", "Roaming Data"),
        fetchImpl: () => searchHit("SOMEONE-ELSE", "drill"),
    });
    await flush(h); h.render(); await flush(h);
    const cache = JSON.parse(h.store.get("freshbeatz:genreCache:v2") || "{}");
    check("mismatched artist cannot poison the cache", cache["Roaming Data"], "Unknown");
}
// 3. no external call when Spotify already knows the genre
{
    let calls = 0;
    const h = createHarness(SRC, {
        startTime: base, history: [],
        storage: seed("spotify:artist:a1", "Roaming Data"),
        genres: { "spotify:artist:a1": "techno" },
        fetchImpl: () => { calls++; return searchHit("a1", "uk garage"); },
    });
    await flush(h); h.render(); await flush(h);
    const cache = JSON.parse(h.store.get("freshbeatz:genreCache:v2") || "{}");
    check("Spotify genre wins without a network call", [cache["Roaming Data"], calls], ["Techno", 0]);
}
// 4. no profile field in Settings
{
    const h = createHarness(SRC, { startTime: base, history: [] });
    await flush(h); h.render(); await flush(h);
    const tree = h.render();
    findAll(tree, n => n.type === "button" && flatText(n) === "Settings")[0].props.onClick();
    await flush(h);
    const text = flatText(h.render());
    check("settings has no stats.fm account field", /stats\.fm username/i.test(text), false);
}
// 5. a linked profile is kept (the sync needs it)
{
    const h = createHarness(SRC, {
        startTime: base, history: [],
        storage: { "freshbeatz:statsFmUser:v1": "geenutz", "freshbeatz:statsFmName:v1": "Gee NutZ" },
    });
    await flush(h); h.render(); await flush(h);
    check("linked profile survives a reload", h.store.get("freshbeatz:statsFmUser:v1"), "geenutz");
}
const failed = results.filter(r => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} genre checks passed`);
process.exitCode = failed.length ? 1 : 0;
