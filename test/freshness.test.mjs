// Freshness semantics: a track is a discovery exactly once; replays still count as plays.
import { createHarness, flatText, findAll } from "./harness.mjs";

const SRC = process.env.TARGET || new URL("../v12.1.0/index.js", import.meta.url).pathname;
const base = new Date("2026-11-09T10:00:00+01:00").getTime();
const DAY = 86400000;
const TODAY = (() => { const d = new Date(base); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; })();
const DAY_AGO = new Date(base - DAY);
const YDAY = `${DAY_AGO.getFullYear()}-${String(DAY_AGO.getMonth() + 1).padStart(2, "0")}-${String(DAY_AGO.getDate()).padStart(2, "0")}`;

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
const item = (id, name, artist) => ({
    uri: `spotify:track:${id}`, name,
    artists: [{ name: artist, uri: `spotify:artist:${artist}` }],
    album: { name: "LP", uri: "", images: [] },
    duration: { milliseconds: 240000 }, metadata: {},
});
const log = (h) => JSON.parse(h.store.get("freshbeatz:dailyLog:v1") || "{}");
const plays = (h) => JSON.parse(h.store.get("freshbeatz:allPlays:v1") || "{}");
const seen = (h) => JSON.parse(h.store.get("freshbeatz:seenTracks:v1") || "{}");
const pattern = (tree, label) => {
    const boxes = findAll(tree, n => n.props && n.props.className === "fb-pattern-box");
    for (const b of boxes) if (flatText(b).includes(label)) return flatText(b.children[0]);
    return null;
};
const playFor = async (h, id, name, artist, ms = 31000) => {
    h.setNowPlaying(item(id, name, artist));
    h.dispatch("songchange");
    h.clock.advance(ms);
    h.dispatch("onprogress", { data: ms });
    await flush(h, 8, 100);
};

// 1. replaying a known track is a play, not a discovery
{
    const h = createHarness(SRC, {
        startTime: base, history: [],
        storage: { "freshbeatz:seenTracks:v1": JSON.stringify({ old1: base - 30 * DAY }) },
    });
    await flush(h); h.render(); await flush(h);
    await playFor(h, "old1", "Old Favourite", "Someone");
    check("known track does not re-enter the ledger", (log(h)[TODAY] || []).length, 0);
    check("known track still counts as a play", plays(h)[TODAY], 1);
}
// 2. first-heard timestamp is never overwritten
{
    const first = base - 30 * DAY;
    const h = createHarness(SRC, {
        startTime: base, history: [],
        storage: { "freshbeatz:seenTracks:v1": JSON.stringify({ old2: first }) },
    });
    await flush(h); h.render(); await flush(h);
    await playFor(h, "old2", "Old Two", "Someone");
    check("first heard timestamp is preserved", seen(h)["old2"], first);
}
// 3. fresh rate reflects replays
{
    const h = createHarness(SRC, {
        startTime: base, history: [],
        storage: { "freshbeatz:seenTracks:v1": JSON.stringify({ old3: base - 10 * DAY }) },
    });
    await flush(h); h.render(); await flush(h);
    await playFor(h, "new3", "Brand New", "A");
    await playFor(h, "old3", "Old Three", "B");
    const tree = h.render();
    check("one discovery + one replay = 50% fresh", pattern(tree, "Fresh Rate"), "50%",
        `fresh=${(log(h)[TODAY] || []).length} plays=${plays(h)[TODAY]}`);
}
// 4. historical duplicates are collapsed to the earliest day
{
    const t = { uri: "spotify:track:dup", name: "Dup", artistName: "A", artistUri: "", albumName: "", albumUri: "", image: "", duration: 200000, playedAt: base - DAY };
    const h = createHarness(SRC, {
        startTime: base, history: [],
        storage: {
            "freshbeatz:dailyLog:v1": JSON.stringify({ [YDAY]: [t], [TODAY]: [Object.assign({}, t, { playedAt: base })] }),
            // the old bug overwrote the first-heard timestamp with the replay time
            "freshbeatz:seenTracks:v1": JSON.stringify({ dup: base }),
        },
    });
    await flush(h); h.render(); await flush(h);
    const lg = log(h);
    check("duplicate discovery is removed from the later day", (lg[TODAY] || []).length, 0, JSON.stringify(Object.keys(lg)));
    check("earliest day keeps the discovery", (lg[YDAY] || []).length, 1);
    check("seen timestamp snaps back to the discovery", seen(h)["dup"], base - DAY);
}
// 5. sync counts a replay of a known track, without filing it as new
{
    const streams = [{ id: "stream-1", endTime: new Date(base).toISOString(), trackId: 7, playedMs: 200000 }];
    const fm = (url) => {
        if (url.includes("/streams")) return { ok: true, status: 200, json: async () => ({ items: streams }) };
        if (url.includes("/tracks/")) return { ok: true, status: 200, json: async () => ({ item: { id: 7, name: "Known", durationMs: 240000, externalIds: { spotify: ["k7"] }, artists: [{ id: 1, name: "A" }], albums: [{ name: "LP", image: "" }] } }) };
        return { ok: true, status: 200, json: async () => ({ item: { id: "u1", customId: "geenutz" } }) };
    };
    const h = createHarness(SRC, {
        startTime: base, history: [],
        storage: {
            "freshbeatz:statsFmUser:v1": "geenutz",
            "freshbeatz:seenTracks:v1": JSON.stringify({ k7: base - 5 * DAY }),
        },
        fetchImpl: fm,
    });
    await flush(h, 60, 300); h.render(); await flush(h, 40, 300);
    check("phone replay is not a discovery", (log(h)[TODAY] || []).length, 0);
    check("phone replay counts as a play", plays(h)[TODAY], 1);
}
// 6. a play this client just recorded is not counted again by the sync
{
    const streams = [{ id: "stream-9", endTime: new Date(base + 240000).toISOString(), trackId: 9, playedMs: 240000 }];
    const fm = (url) => {
        if (url.includes("/streams")) return { ok: true, status: 200, json: async () => ({ items: streams }) };
        if (url.includes("/tracks/")) return { ok: true, status: 200, json: async () => ({ item: { id: 9, name: "Local", durationMs: 240000, externalIds: { spotify: ["l9"] }, artists: [{ id: 1, name: "A" }], albums: [{ name: "LP", image: "" }] } }) };
        return { ok: true, status: 200, json: async () => ({ item: { id: "u1", customId: "geenutz" } }) };
    };
    const h = createHarness(SRC, {
        startTime: base, history: [],
        storage: { "freshbeatz:statsFmUser:v1": "geenutz", "freshbeatz:autoSync:v1": "0" },
        fetchImpl: fm,
    });
    await flush(h, 20, 100); h.render(); await flush(h, 10, 100);
    h.setNowPlaying(item("l9", "Local Play", "A"));
    h.dispatch("songchange");
    h.clock.advance(31000); h.dispatch("onprogress", { data: 31000 });
    await flush(h, 10, 100);
    const before = plays(h)[TODAY];
    btnClick(h, "Settings"); btnClick(h, "stats.fm"); btnClick(h, "Sync now");
    await flush(h, 60, 300);
    check("the same play is not counted twice", plays(h)[TODAY], before, `plays stayed ${before}`);
}

function btnClick(h, label) {
    const tree = h.render();
    const b = findAll(tree, n => n.type === "button" && flatText(n) === label)[0];
    if (!b) throw new Error("button not found: " + label);
    b.props.onClick();
}

const failed = results.filter(r => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} freshness checks passed`);
process.exitCode = failed.length ? 1 : 0;
