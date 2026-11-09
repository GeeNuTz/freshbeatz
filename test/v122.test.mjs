// v12.2.0: days without replay data must not claim 100%; rebuild replaces guessed totals.
import { createHarness, flatText, findAll } from "./harness.mjs";

const SRC = process.env.TARGET || new URL("../v12.2.0/index.js", import.meta.url).pathname;
const base = new Date("2026-11-09T10:00:00+01:00").getTime();
const DAY = 86400000;
const dayKey = (ts) => { const d = new Date(ts); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const TODAY = dayKey(base);
const YDAY = dayKey(base - DAY);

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
const btn = (h, label) => {
    const tree = h.render();
    const b = findAll(tree, n => n.type === "button" && flatText(n) === label)[0];
    if (!b) throw new Error("no button " + label);
    b.props.onClick();
};
const pattern = (tree, label) => {
    const boxes = findAll(tree, n => n.props && n.props.className === "fb-pattern-box");
    for (const b of boxes) if (flatText(b).includes(label)) return { value: flatText(b.children[0]), text: flatText(b) };
    return { value: null, text: "" };
};
const tracks = (n) => Array.from({ length: n }, (_, i) => ({
    uri: `spotify:track:old${i}`, name: `Old ${i}`, artistName: "A", artistUri: "",
    albumName: "", albumUri: "", image: "", duration: 200000, playedAt: base - DAY,
}));
const streams = (count, dayOffset) => Array.from({ length: count }, (_, i) => ({
    id: `s-${dayOffset}-${i}`,
    endTime: new Date(base - dayOffset * DAY - i * 60000).toISOString(),
    playedMs: 200000, trackId: 1000 + i,
}));
const fm = (items) => (url) => {
    if (url.includes("/streams")) {
        const before = new URL(url).searchParams.get("before");
        const page = items.filter(x => !before || Date.parse(x.endTime) < Date.parse(before));
        return { ok: true, status: 200, json: async () => ({ items: page.slice(0, 100) }) };
    }
    if (url.includes("/tracks/")) return { ok: false, status: 404, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => ({ item: { id: "u1", customId: "geenutz" } }) };
};

// 1. a pre-tracking day shows — instead of a fake 100%
{
    const h = createHarness(SRC, {
        startTime: base, history: [],
        storage: {
            "freshbeatz:dailyLog:v1": JSON.stringify({ [YDAY]: tracks(4) }),
            "freshbeatz:allPlays:v1": JSON.stringify({ [YDAY]: 4 }),
        },
    });
    await flush(h); h.render(); await flush(h);
    findAll(h.render(), n => n.type === "select")[0].props.onChange({ target: { value: YDAY } });
    await flush(h);
    const rate = pattern(h.render(), "Fresh Rate");
    check("day without replay data shows —", rate.value, "—");
    check("it explains why", /sync stats\.fm to measure replays/.test(rate.text), true);
}
// 2. rebuild replaces guessed totals with real streams
{
    const items = [...streams(10, 1), ...streams(3, 2)]; // 10 plays yesterday, 3 two days ago
    const h = createHarness(SRC, {
        startTime: base, history: [],
        storage: {
            "freshbeatz:dailyLog:v1": JSON.stringify({ [YDAY]: tracks(4) }),
            "freshbeatz:allPlays:v1": JSON.stringify({ [YDAY]: 4 }),
            "freshbeatz:statsFmUser:v1": "geenutz",
            "freshbeatz:autoSync:v1": "0",
        },
        fetchImpl: fm(items),
    });
    await flush(h); h.render(); await flush(h);
    btn(h, "Settings"); await flush(h, 5, 100);
    btn(h, "stats.fm"); await flush(h, 5, 100);
    btn(h, "Rebuild play counts");
    await flush(h, 60, 300);
    btn(h, "Dashboard"); await flush(h, 5, 100);

    const plays = JSON.parse(h.store.get("freshbeatz:allPlays:v1") || "{}");
    check("rebuild sets the real play count", plays[YDAY], 10, `stored ${plays[YDAY]}`);
    check("rebuild marks the day verified", JSON.parse(h.store.get("freshbeatz:playsVerified:v1") || "{}")[YDAY], 1);

    findAll(h.render(), n => n.type === "select")[0].props.onChange({ target: { value: YDAY } });
    await flush(h);
    check("rate is now measurable", pattern(h.render(), "Fresh Rate").value, "40%", "4 fresh / 10 plays");
}
// 3. weekly stays — while any day in the window lacks data
{
    const h = createHarness(SRC, {
        startTime: base, history: [],
        storage: {
            "freshbeatz:dailyLog:v1": JSON.stringify({ [YDAY]: tracks(4) }),
            "freshbeatz:statsFmUser:v1": "geenutz",
            "freshbeatz:autoSync:v1": "0",
        },
        // an old stream proves the page reached past the 7-day window
        fetchImpl: fm([...streams(10, 1), ...streams(3, 2), ...streams(1, 8)]),
    });
    await flush(h); h.render(); await flush(h);
    findAll(h.render(), n => n.type === "select")[0].props.onChange({ target: { value: "weekly" } });
    await flush(h);
    check("weekly is — while days are unmeasured", pattern(h.render(), "Fresh Rate").value, "—");

    btn(h, "Settings"); await flush(h, 5, 100);
    btn(h, "stats.fm"); await flush(h, 5, 100);
    btn(h, "Rebuild play counts");
    await flush(h, 60, 300);
    btn(h, "Dashboard"); await flush(h, 5, 100);

    findAll(h.render(), n => n.type === "select")[0].props.onChange({ target: { value: "weekly" } });
    await flush(h);
    const rate = pattern(h.render(), "Fresh Rate");
    check("weekly becomes measurable after rebuild", rate.value !== "—", true, rate.text);
}
// 4. today is never overwritten by a rebuild
{
    const h = createHarness(SRC, {
        startTime: base, history: [],
        storage: {
            "freshbeatz:statsFmUser:v1": "geenutz",
            "freshbeatz:autoSync:v1": "0",
            "freshbeatz:migrated:v11": "1",
            "freshbeatz:allPlays:v1": JSON.stringify({ [TODAY]: 7 }),
        },
        fetchImpl: fm(streams(50, 0)),
    });
    await flush(h); h.render(); await flush(h);
    btn(h, "Settings"); await flush(h, 5, 100);
    btn(h, "stats.fm"); await flush(h, 5, 100);
    btn(h, "Rebuild play counts");
    await flush(h, 60, 300);
    const plays = JSON.parse(h.store.get("freshbeatz:allPlays:v1") || "{}");
    check("today's live count is left alone", plays[TODAY], 7);
}

// 5. an incomplete page must not certify old days
{
    const h = createHarness(SRC, {
        startTime: base, history: [],
        storage: {
            "freshbeatz:dailyLog:v1": JSON.stringify({ [YDAY]: tracks(4) }),
            "freshbeatz:statsFmUser:v1": "geenutz",
            "freshbeatz:autoSync:v1": "0",
        },
        fetchImpl: fm([...streams(10, 1)]), // only reaches back one day
    });
    await flush(h); h.render(); await flush(h);
    btn(h, "Settings"); await flush(h, 5, 100);
    btn(h, "stats.fm"); await flush(h, 5, 100);
    btn(h, "Rebuild play counts");
    await flush(h, 60, 300);
    const verified = JSON.parse(h.store.get("freshbeatz:playsVerified:v1") || "{}");
    check("incomplete coverage verifies nothing older", Object.keys(verified).length, 0, JSON.stringify(verified));
    btn(h, "Dashboard"); await flush(h, 5, 100);
    findAll(h.render(), n => n.type === "select")[0].props.onChange({ target: { value: YDAY } });
    await flush(h);
    check("the day stays unmeasured", pattern(h.render(), "Fresh Rate").value, "—");
}
// 6. an empty stream list is an error, not a silent fake
{
    const h = createHarness(SRC, {
        startTime: base, history: [],
        storage: {
            "freshbeatz:dailyLog:v1": JSON.stringify({ [YDAY]: tracks(4) }),
            "freshbeatz:allPlays:v1": JSON.stringify({ [YDAY]: 4 }),
            "freshbeatz:statsFmUser:v1": "geenutz",
            "freshbeatz:autoSync:v1": "0",
        },
        fetchImpl: fm([]),
    });
    await flush(h); h.render(); await flush(h);
    btn(h, "Settings"); await flush(h, 5, 100);
    btn(h, "stats.fm"); await flush(h, 5, 100);
    btn(h, "Rebuild play counts");
    await flush(h, 60, 300);
    check("empty streams raise an error toast", h.calls.notify.some(n => n.isErr), true, JSON.stringify(h.calls.notify));
    const verified = JSON.parse(h.store.get("freshbeatz:playsVerified:v1") || "{}");
    check("empty streams verify nothing", Object.keys(verified).length, 0);
}

// 7. marks written by the broken v12.2 rebuild are discarded once
{
    const h = createHarness(SRC, {
        startTime: base, history: [],
        storage: {
            "freshbeatz:dailyLog:v1": JSON.stringify({ [YDAY]: tracks(4) }),
            "freshbeatz:allPlays:v1": JSON.stringify({ [YDAY]: 79 }),
            "freshbeatz:playsVerified:v1": JSON.stringify({ [YDAY]: 1 }),
        },
    });
    await flush(h); h.render(); await flush(h);
    check("stale verified marks are cleared", JSON.parse(h.store.get("freshbeatz:playsVerified:v1") || "{}"), {});
    findAll(h.render(), n => n.type === "select")[0].props.onChange({ target: { value: YDAY } });
    await flush(h);
    check("the day is unmeasured again", pattern(h.render(), "Fresh Rate").value, "—");
}

const failed = results.filter(r => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} replay-data checks passed`);
process.exitCode = failed.length ? 1 : 0;
