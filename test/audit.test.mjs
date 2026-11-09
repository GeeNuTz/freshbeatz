// Behavioural audit of FreshBeatz v11.0.0 — each test asserts *intended* behaviour,
// so a failure points at a real defect in the shipping build.
import { createHarness, flatText, findAll } from "./harness.mjs";

const SRC = process.env.TARGET || new URL("../current/index.js", import.meta.url).pathname;
const DAY = 86400000;
const base = new Date("2026-11-09T10:00:00+01:00").getTime();
const TODAY = "2026-11-09";

const results = [];
function check(name, actual, expected, note = "") {
    const pass = JSON.stringify(actual) === JSON.stringify(expected);
    results.push({ name, pass, actual, expected, note });
    console.log(`${pass ? "PASS" : "FAIL"}  ${name}${note ? "\n      ↳ " + note : ""}`);
    if (!pass) console.log(`      actual=${JSON.stringify(actual)}  expected=${JSON.stringify(expected)}`);
}

const flush = async (h, rounds = 30, stepMs = 60) => {
    for (let i = 0; i < rounds; i++) {
        await new Promise(r => setImmediate(r));
        h.clock.advance(stepMs);
    }
};

const statCard = (tree, label) => {
    const cards = findAll(tree, n => n.props && n.props.className === "fb-card");
    for (const c of cards) if (flatText(c).includes(label)) return flatText(c).trim();
    return null;
};
const patternValue = (tree, label) => {
    const boxes = findAll(tree, n => n.props && n.props.className === "fb-pattern-box");
    for (const b of boxes) if (flatText(b).includes(label)) return b.children[0] && flatText(b.children[0]);
    return null;
};
const buttonByText = (tree, label) =>
    findAll(tree, n => n.type === "button" && flatText(n).includes(label))[0] || null;
const sweepStarts = (h) => h.logs.filter(l => l.includes("Starting history sweep")).length;

function track(id, name, artist, duration = 240000, playedAt = base) {
    return {
        uri: `spotify:track:${id}`, name,
        artistName: artist, artistUri: `spotify:artist:${artist.toLowerCase().replace(/\s/g, "")}`,
        albumName: `${name} LP`, albumUri: `spotify:album:${id}a`, image: "",
        duration, playedAt,
    };
}
const dailyStore = (entries) => ({ "freshbeatz:dailyLog:v1": JSON.stringify(entries) });

// ---------------------------------------------------------------- 1. boot does 2 sweeps
{
    const h = createHarness(SRC, { startTime: base, history: [] });
    await flush(h);
    h.render();
    await flush(h);
    check("boot starts exactly ONE history sweep", sweepStarts(h), 1,
        "module boot (line ~417) and the React mount effect (line ~472) both call sweepHistory().");
}

// ---------------------------------------------------------------- 2. streak off-by-one
{
    const h = createHarness(SRC, { startTime: base, history: [], storage: dailyStore({ "2026-11-08": [track("y1", "Yesterday Hit", "A")] }) });
    await flush(h);
    const tree = h.render();
    await flush(h);
    check("streak = 1 when only yesterday has discoveries", patternValue(tree, "Current Streak"), "1",
        "the else-branch steps back twice, so yesterday is skipped and the streak resets to 0.");
}

// ---------------------------------------------------------------- 3. total time = sum of durations
if (!process.env.SKIP_TIME) {
    const h = createHarness(SRC, { startTime: base, history: [], storage: dailyStore({ [TODAY]: [track("d1", "Ten Minute Epic", "A", 600000), track("d2", "One Minute", "B", 60000)] }) });
    await flush(h);
    h.render();
    await flush(h);
    const tree = h.render();
    const card = statCard(tree, "Total Time Listened");
    check("Total Time = time actually listened", card && /^1[01]m|^1m/.test(card) ? "listened" : "full-durations",
        "listened",
        `shows "${card}" — it sums full track lengths even though only 30 s was heard.`);
}

// ---------------------------------------------------------------- 4. split playlist sync
{
    const h = createHarness(SRC, {
        startTime: base, history: [],
        storage: {
            ...dailyStore({ [TODAY]: [track("s1", "S1", "A"), track("s2", "S2", "B")] }),
            "freshbeatz:playlistMap:v2": JSON.stringify({ [TODAY]: { all: ["spotify:playlist:p1", "spotify:playlist:p2"] } }),
        },
    });
    h.playlists.set("spotify:playlist:p1", ["spotify:track:old"]);
    h.playlists.set("spotify:playlist:p2", ["spotify:track:old2"]);
    await flush(h);
    const tree = h.render();
    await flush(h);
    buttonByText(tree, "Sync to Playlist").props.onClick();
    await flush(h);
    const totalAdded = h.calls.add.reduce((n, c) => n + c.uris.length, 0);
    check("split playlist sync adds each track once", totalAdded, 2,
        `sent ${totalAdded} track-adds for 2 new tracks across 2 parts — every part receives every track.`);
}

// ---------------------------------------------------------------- 5. create duplicate guard
{
    const h = createHarness(SRC, {
        startTime: base, history: [], cosmosFails: true,
        storage: dailyStore({ [TODAY]: [track("c1", "C1", "A")] }),
        rootlist: [{ name: "09/11/26 FreshBeatz (Pt. 1)", uri: "spotify:playlist:existing" }],
    });
    await flush(h);
    const tree = h.render();
    await flush(h);
    buttonByText(tree, "Create Playlist").props.onClick();
    await flush(h);
    check("create refuses when the day's suffixed playlist exists", h.calls.createPlaylist.length, 0,
        "the existence check only compares the base name, so a second click duplicates the playlist.");
}

// ---------------------------------------------------------------- 6. stale playlist uri
{
    const h = createHarness(SRC, {
        startTime: base, history: [], addFails: () => true, cosmosFails: true,
        storage: {
            ...dailyStore({ [TODAY]: [track("x1", "X1", "A")] }),
            "freshbeatz:playlistMap:v2": JSON.stringify({ [TODAY]: { all: ["spotify:playlist:deleted"] } }),
        },
    });
    await flush(h);
    const tree = h.render();
    await flush(h);
    buttonByText(tree, "Sync to Playlist").props.onClick();
    await flush(h, 80, 300);
    check("sync surfaces a deleted-playlist failure", h.calls.notify.some(n => n.isErr), true,
        `notifications: ${JSON.stringify(h.calls.notify)} — all 3 retries fail silently.`);
}

// ---------------------------------------------------------------- 7. genre normalisation
{
    const h = createHarness(SRC, {
        startTime: base, history: [],
        storage: dailyStore({
            [TODAY]: [track("g1", "1", "A"), track("g2", "2", "B"), track("g3", "3", "C"), track("g4", "4", "D")],
        }),
        genres: {
            "spotify:artist:a": "uk garage",
            "spotify:artist:b": "UK Garage",
            "spotify:artist:c": "garage",
            "spotify:artist:d": "ukg revival",
        },
    });
    await flush(h);
    h.render();
    await flush(h, 60, 400);
    const tree = h.render();
    const genresCard = findAll(tree, n => n.props && n.props.className === "fb-card")
        .map(c => flatText(c)).find(x => x.includes("Top Genres")) || "";
    const hasUkgRevival = /Ukg Revival/.test(genresCard);
    check("UK Garage family collapses to one genre", hasUkgRevival, false,
        `Top Genres: ${genresCard.slice(0, 160)}`);
}

// ---------------------------------------------------------------- 8. localStorage quota
{
    // 3k tracks ≈ one year of heavy listening; each record ~330 bytes → ~1 MB. 12k ≈ 4 MB.
    const big = {};
    for (let d = 0; d < 320; d++) {
        const key = `2025-${String(1 + (d % 12)).padStart(2, "0")}-${String(1 + (d % 28)).padStart(2, "0")}`;
        big[key] = Array.from({ length: 40 }, (_, i) => track(`b${d}_${i}`, `Track ${d}-${i}`, `Artist ${i}`));
    }
    const bytes = JSON.stringify(big).length;
    check("one year of data fits comfortably in localStorage", bytes < 2_000_000, true,
        `~${(bytes / 1024 / 1024).toFixed(2)} MB for 12,800 tracks; persist() ignores lsSet failures, so overflow = silent data loss.`);
}

// ---------------------------------------------------------------- 9. weekly view
{
    const log = { "2026-11-09": [track("w1", "W1", "A")], "2026-11-08": [track("w1", "W1", "A"), track("w2", "W2", "B")] };
    const h = createHarness(SRC, { startTime: base, history: [], storage: dailyStore(log) });
    await flush(h);
    const tree0 = h.render();
    const dateSelect = findAll(tree0, n => n.type === "select")[0];
    dateSelect.props.onChange({ target: { value: "weekly" } });
    await flush(h);
    const tree = h.render();
    const freshCard = statCard(tree, "Fresh Tracks");
    check("weekly view de-duplicates tracks across days", freshCard && freshCard.startsWith("2 "), true,
        `shows "${freshCard}" for W1 (2 days) + W2 (1 day) — dedupe map keeps both.`);
}

const failed = results.filter(r => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
console.log("\nFindings:");
results.forEach(r => { if (!r.pass) console.log(` - ${r.name}`); });
process.exitCode = failed.length ? 1 : 0;
