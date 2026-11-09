// v12.0.0: tab layout, settings sub-tabs, stats.fm stream import, update check, filtered stats.
import fs from "node:fs";
import { createHarness, flatText, findAll } from "./harness.mjs";

const SRC = process.env.TARGET || new URL("../v12.0.0/index.js", import.meta.url).pathname;
const base = new Date("2026-11-09T10:00:00+01:00").getTime();
const DAY = 86400000;
const localDay = (ts) => {
    const d = new Date(ts);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const TODAY = localDay(base);
const BUILD_VERSION = /const VERSION = "([^"]+)"/.exec(fs.readFileSync(SRC, "utf8"))[1];

const results = [];
function check(name, actual, expected, note = "") {
    const pass = JSON.stringify(actual) === JSON.stringify(expected);
    results.push({ name, pass });
    console.log(`${pass ? "PASS" : "FAIL"}  ${name}${note ? "\n      ↳ " + note : ""}`);
    if (!pass) console.log(`      actual=${JSON.stringify(actual)} expected=${JSON.stringify(expected)}`);
}
const flush = async (h, rounds = 40, step = 200) => {
    for (let i = 0; i < rounds; i++) { await new Promise(r => setImmediate(r)); h.clock.advance(step); }
};
const btn = (tree, label) => findAll(tree, n => n.type === "button" && flatText(n) === label)[0];
const log = (h) => JSON.parse(h.store.get("freshbeatz:dailyLog:v1") || "{}");
const plays = (h) => JSON.parse(h.store.get("freshbeatz:allPlays:v1") || "{}");

const FM = {
    profile: (url) => url.includes("/users/") && !url.includes("/streams")
        ? { ok: true, status: 200, json: async () => ({ item: { id: "u1", customId: "geenutz", displayName: "Gee NutZ" } }) }
        : null,
    track: (id) => ({
        ok: true, status: 200, json: async () => ({
            item: {
                id, name: "Phone Hit", durationMs: 240000,
                externalIds: { spotify: ["sp" + id] },
                artists: [{ id: 9, name: "Phone Artist" }],
                albums: [{ name: "Phone LP", image: "http://img/p" }],
            },
        }),
    }),
    stream: (id, ms, ts) => ({ endTime: new Date(ts).toISOString(), trackId: id, playedMs: ms }),
};
const fmFetch = (streams, extra) => (url) => {
    if (extra && extra(url)) return extra(url);
    const p = FM.profile(url);
    if (p) return p;
    if (url.includes("/streams")) return { ok: true, status: 200, json: async () => ({ items: streams }) };
    if (url.includes("/tracks/")) return FM.track(url.split("/tracks/")[1].split("?")[0]);
    return { ok: false, status: 404, json: async () => ({}) };
};

// 1. tab order: Diagnostics at the far right
{
    const h = createHarness(SRC, { startTime: base, history: [] });
    await flush(h); h.render(); await flush(h);
    const tree = h.render();
    const tabs = findAll(tree, n => n.props && n.props.className === "fb-tabs")[0];
    const order = tabs.children.map(c => (c.props && c.props.className === "fb-tabs-spacer") ? "[spacer]" : flatText(c));
    check("tab order is Dashboard, Settings, spacer, Diagnostics", order, ["Dashboard", "Settings", "[spacer]", "Diagnostics"]);
}
// 2. settings sub-tabs render their own sections
{
    const h = createHarness(SRC, { startTime: base, history: [] });
    await flush(h); h.render(); await flush(h);
    btn(h.render(), "Settings").props.onClick();
    await flush(h);
    let text = flatText(h.render());
    check("Playlists tab shows name templates", /Daily playlist · all genres/.test(text), true);
    btn(h.render(), "Automation").props.onClick();
    await flush(h);
    text = flatText(h.render());
    check("Automation tab shows the toggles", /Auto-create the daily playlist/.test(text), true);
    btn(h.render(), "Data").props.onClick();
    await flush(h);
    text = flatText(h.render());
    check("Data tab shows local data + danger zone", /Local data/.test(text) && /Danger zone/.test(text), true);
}
// 3. About: changelog + version
{
    const h = createHarness(SRC, {
        startTime: base, history: [],
        fetchImpl: () => ({ ok: false, status: 404, json: async () => ({}) }),
    });
    await flush(h); h.render(); await flush(h);
    btn(h.render(), "Settings").props.onClick();
    await flush(h);
    btn(h.render(), "About").props.onClick();
    await flush(h, 10);
    h.render();
    await flush(h, 30);
    const text = flatText(h.render());
    check("About shows the current version", text.includes(`Fresh Beatz v${BUILD_VERSION}`), true, `v${BUILD_VERSION}`);
    check("About renders the changelog", /Changelog/.test(text) && /v11\.2\.0/.test(text), true);
    check("unreachable feed is reported honestly", /Update feed unavailable/.test(text), true, text.match(/Update[^.]{0,80}/)?.[0]);
}
// 4. stats.fm auto-sync at boot imports a phone play with real time
{
    const streams = [FM.stream(1, 200000, base - 60000)];
    const h = createHarness(SRC, {
        startTime: base, history: [],
        storage: { "freshbeatz:statsFmUser:v1": "geenutz", "freshbeatz:statsFmName:v1": "Gee NutZ" },
        fetchImpl: fmFetch(streams),
    });
    await flush(h, 60, 300);
    h.render();
    await flush(h, 40, 300);
    const entry = (log(h)[TODAY] || []).find(t => t.uri === "spotify:track:sp1");
    check("phone play is imported into today", !!entry, true);
    check("imported play keeps its listened time", entry && entry.listenedMs, 200000);
    check("imported play counts once", plays(h)[TODAY], 1);
    check("imported play is marked as a stats.fm source", entry && entry.source, "statsfm");
    check("sync finishes without runtime errors", h.logs.join("\n").includes("ReferenceError"), false,
        h.logs.filter(l => l.includes("stats.fm")).join(" | "));
}
// 5. a stream shorter than the threshold is ignored
{
    const h = createHarness(SRC, {
        startTime: base, history: [],
        storage: { "freshbeatz:statsFmUser:v1": "geenutz" },
        fetchImpl: fmFetch([FM.stream(2, 4000, base - 30000)]),
    });
    await flush(h, 60, 300); h.render(); await flush(h, 40, 300);
    check("4-second phone tap is not a discovery", (log(h)[TODAY] || []).length, 0);
}
// 6. manual sync reaches back further than auto
{
    const ts = base - 3 * DAY;
    const h = createHarness(SRC, {
        startTime: base, history: [],
        storage: { "freshbeatz:statsFmUser:v1": "geenutz", "freshbeatz:autoSync:v1": "0" },
        fetchImpl: fmFetch([FM.stream(3, 180000, ts)]),
    });
    await flush(h, 30, 200);
    btn(h.render(), "Settings").props.onClick();
    await flush(h, 10, 100);
    btn(h.render(), "stats.fm").props.onClick();
    await flush(h, 10, 100);
    const before = flatText(h.render());
    btn(h.render(), "Sync now").props.onClick();
    await flush(h, 60, 300);
    const entry = (log(h)[localDay(ts)] || []).find(t => t.uri === "spotify:track:sp3");
    check("manual sync imports an older day", !!entry, true, before.slice(0, 60));
}
// 7. sync fills listenedMs on entries the history sweep logged blind
{
    const seeded = {
        "freshbeatz:statsFmUser:v1": "geenutz",
        "freshbeatz:dailyLog:v1": JSON.stringify({ [TODAY]: [{ uri: "spotify:track:sp4", name: "Phone Hit", artistName: "Phone Artist", artistUri: "", albumName: "", albumUri: "", image: "", duration: 240000, listenedMs: null, playedAt: base }] }),
    };
    const h = createHarness(SRC, {
        startTime: base, history: [], storage: seeded,
        fetchImpl: fmFetch([FM.stream(4, 210000, base - 60000)]),
    });
    await flush(h, 60, 300); h.render(); await flush(h, 40, 300);
    const entry = (log(h)[TODAY] || []).find(t => t.uri === "spotify:track:sp4");
    check("sync replaces an unknown listened time", entry && entry.listenedMs, 210000);
    check("enriched entry is not counted twice", plays(h)[TODAY], 1);
}
// 8b. the rate keeps the date scope when a genre filter is applied
{
    const h = createHarness(SRC, {
        startTime: base, history: [],
        storage: {
            "freshbeatz:migrated:v11": "1",
            "freshbeatz:dailyLog:v1": JSON.stringify({ [TODAY]: [
                { uri: "spotify:track:f1", name: "H", artistName: "A", artistUri: "spotify:artist:a", albumName: "", albumUri: "", image: "", duration: 200000, playedAt: base },
                { uri: "spotify:track:f2", name: "T", artistName: "B", artistUri: "spotify:artist:b", albumName: "", albumUri: "", image: "", duration: 200000, playedAt: base },
            ] }),
            "freshbeatz:allPlays:v1": JSON.stringify({ [TODAY]: 8 }),
            "freshbeatz:replayFrom:v1": TODAY,
        },
        genres: { "spotify:artist:a": "house", "spotify:artist:b": "techno" },
    });
    await flush(h); h.render(); await flush(h, 30, 200);
    const tree0 = h.render();
    findAll(tree0, n => n.type === "select")[1].props.onChange({ target: { value: "House" } });
    await flush(h);
    const tree = h.render();
    const boxes = findAll(tree, n => n.props?.className === "fb-pattern-box");
    const rate = boxes.map(flatText).find(t => t.includes("Fresh Rate"));
    check("rate stays day-scoped under a genre filter", /25%/.test(rate || ""), true, `2 fresh / 8 plays -> ${rate}`);
}

// 8. genre filter now drives the Genres card
{
    const h = createHarness(SRC, {
        startTime: base, history: [],
        genres: { "spotify:artist:a": "house", "spotify:artist:b": "techno" },
        storage: { "freshbeatz:dailyLog:v1": JSON.stringify({ [TODAY]: [
            { uri: "spotify:track:f1", name: "H", artistName: "A", artistUri: "spotify:artist:a", albumName: "", albumUri: "", image: "", duration: 200000, playedAt: base },
            { uri: "spotify:track:f2", name: "T", artistName: "B", artistUri: "spotify:artist:b", albumName: "", albumUri: "", image: "", duration: 200000, playedAt: base },
        ] }) },
    });
    await flush(h); h.render(); await flush(h, 40, 300);
    let tree = h.render();
    const selects = findAll(tree, n => n.type === "select");
    selects[1].props.onChange({ target: { value: "House" } });
    await flush(h);
    tree = h.render();
    const card = findAll(tree, n => n.props?.className === "fb-card").map(flatText).find(t => /Genres/.test(t) && /^\d/.test(t.trim()));
    check("Genres card follows the genre filter", /^1\b/.test((card || "").trim()), true, card);
}

const failed = results.filter(r => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} v12 checks passed`);
process.exitCode = failed.length ? 1 : 0;
