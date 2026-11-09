// FreshBeatz test harness: runs index.js against mocked Spicetify APIs.
// No Spotify, no network: virtual clock + virtual timers + tiny React.
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const RealDate = Date;

export class Clock {
    constructor(start = new RealDate("2026-11-09T10:00:00+01:00").getTime()) {
        this.now = start;
        this.timers = [];
        this.seq = 0;
    }
    setTimeout(fn, ms, ...args) {
        const id = ++this.seq;
        this.timers.push({ id, at: this.now + Math.max(0, ms || 0), fn, args, interval: null });
        return id;
    }
    setInterval(fn, ms, ...args) {
        const id = ++this.seq;
        this.timers.push({ id, at: this.now + Math.max(1, ms || 1), fn, args, interval: Math.max(1, ms || 1) });
        return id;
    }
    clear(id) { this.timers = this.timers.filter(t => t.id !== id); }
    advance(ms) {
        const target = this.now + ms;
        let guard = 0;
        while (true) {
            if (++guard > 100000) throw new Error("timer storm");
            const due = this.timers.filter(t => t.at <= target).sort((a, b) => a.at - b.at || a.id - b.id)[0];
            if (!due) break;
            this.now = due.at;
            if (due.interval) { due.at = this.now + due.interval; }
            else this.timers = this.timers.filter(t => t !== due);
            due.fn(...due.args);
        }
        this.now = target;
    }
}

// ---------- tiny React ----------
function makeReact(rt) {
    const comp = () => rt.comps[rt.cur];
    return {
        createElement(type, props, ...children) {
            const flat = [];
            const push = (c) => {
                if (Array.isArray(c)) c.forEach(push);
                else if (c !== null && c !== undefined && c !== false && c !== true) flat.push(c);
            };
            push(children);
            return { type, props: props || {}, children: flat };
        },
        useState(initial) {
            const c = comp();
            const i = c.cursor++;
            const h = c.hooks[i] || (c.hooks[i] = { state: typeof initial === "function" ? initial() : initial });
            if (!h.set) h.set = (v) => {
                h.state = typeof v === "function" ? v(h.state) : v;
                rt.dirty = true;
            };
            return [h.state, h.set];
        },
        useEffect(fn, deps) {
            const c = comp();
            const i = c.cursor++;
            const h = c.hooks[i] || (c.hooks[i] = {});
            const prev = h.deps;
            const changed = !prev || !deps || deps.length !== prev.length || deps.some((d, k) => d !== prev[k]);
            if (changed) {
                h.deps = deps;
                h.effect = fn;
                rt.pendingEffects.push(h);
            }
        },
        useRef(initial) {
            const c = comp();
            const i = c.cursor++;
            const h = c.hooks[i] || (c.hooks[i] = { ref: { current: initial } });
            return h.ref;
        },
        useMemo(fn) { return fn(); },
        useCallback(fn) { return fn; },
    };
}

// ---------- tree helpers ----------
export function textOf(node) {
    if (node === null || node === undefined || node === false) return [];
    if (typeof node === "string" || typeof node === "number") return [String(node)];
    if (Array.isArray(node)) return node.flatMap(textOf);
    return textOf(node.children);
}
export function flatText(node) { return textOf(node).join(" "); }
export function findAll(node, pred, out = []) {
    if (!node || typeof node !== "object") return out;
    if (Array.isArray(node)) { node.forEach(n => findAll(n, pred, out)); return out; }
    if (pred(node)) out.push(node);
    node.children.forEach(c => findAll(c, pred, out));
    return out;
}
export function findText(node, needle) {
    return findAll(node, n => flatText(n).includes(needle));
}

// ---------- harness ----------
export function createHarness(sourcePath, opts = {}) {
    const clock = new Clock(opts.startTime);
    const store = new Map(Object.entries(opts.storage || {}));
    const counters = { artist: 0, playlist: 0, fetch: [] };
    const storeSize = () => [...store].reduce((n, [k, v]) => n + k.length + String(v).length, 0);
    const putItem = (k, v) => {
        const s = String(v);
        const prev = store.get(k);
        const nextSize = storeSize() - k.length - (prev ? String(prev).length : 0) + k.length + s.length;
        if (opts.quotaBytes && nextSize > opts.quotaBytes) {
            const err = new Error("QuotaExceededError: exceeded local storage quota");
            err.name = "QuotaExceededError";
            throw err;
        }
        store.set(k, s);
        return true;
    };
    const calls = { notify: [], add: [], createPlaylist: [], getContents: [] };
    const listeners = {};
    const logs = [];

    const track = (id, name, artist, extra = {}) => ({
        uri: `spotify:track:${id}`,
        name,
        artists: [{ name: artist, uri: `spotify:artist:${artist.toLowerCase().replace(/\s+/g, "")}` }],
        album: { name: `${name} LP`, uri: `spotify:album:${id}a`, images: [{ url: `http://img/${id}` }] },
        duration: { milliseconds: extra.duration || 240000 },
        metadata: {},
        ...extra,
    });

    const history = opts.history || [];
    const playlists = new Map(); // uri -> [trackUri]

    const Spicetify = {
        React: null,
        showNotification: (msg, isErr) => calls.notify.push({ msg, isErr: !!isErr }),
        LocalStorage: {
            get: (k) => (store.has(k) ? store.get(k) : null),
            set: (k, v) => { putItem(k, v); return true; },
            remove: (k) => store.delete(k),
        },
        Player: {
            data: { item: opts.nowPlaying || null },
            isPaused: () => !!opts.paused,
            getProgress: () => 0,
            playUri: () => { },
            addEventListener: (ev, fn) => { (listeners[ev] = listeners[ev] || []).push(fn); },
            dispatch: (ev, data) => (listeners[ev] || []).forEach(fn => fn(data)),
        },
        Platform: null,
        CosmosAsync: { post: async () => { if (opts.cosmosFails) throw new Error("cosmos down"); return { uri: "spotify:playlist:mockcosmos" }; } },
        GraphQL: {
            Definitions: { queryArtistOverview: {} },
            Request: async () => ({ data: { artistUnion: { profile: { genres: { items: [] } } } } }),
        },
    };

    Spicetify.Platform = {
        UserAPI: { getUser: async () => ({ username: "geenutz" }) },
        ArtistAPI: {
            getArtist: async (uri) => {
                counters.artist++;
                if (opts.genresDelay) await new Promise(r => clock.setTimeout(r, opts.genresDelay));
                return { genres: opts.genres && opts.genres[uri] ? [opts.genres[uri]] : [] };
            },
        },
        PlayHistoryAPI: {
            getContents: async (o) => { calls.getContents.push(o); return { items: history.slice(0, (o && o.limit) || 100) }; },
        },
        PlaylistAPI: {
            add: async (uri, uris, o) => {
                if (opts.addFails && opts.addFails(uri)) throw new Error("404 playlist not found");
                calls.add.push({ uri, uris: uris.slice(), opts: o });
                const arr = playlists.get(uri) || [];
                arr.push(...uris);
                playlists.set(uri, arr);
            },
            getContents: async (uri) => ({ items: (playlists.get(uri) || []).map(u => ({ uri: u })) }),
        },
        RootlistAPI: {
            getContents: async () => ({ items: (opts.rootlist || []).map(p => ({ name: p.name, uri: p.uri })) }),
            createPlaylist: async (name) => {
                const uri = `spotify:playlist:created${calls.createPlaylist.length + 1}`;
                calls.createPlaylist.push({ name, uri });
                playlists.set(uri, []);
                return uri;
            },
        },
    };

    const rt = { comps: [], cur: -1, cursor: 0, pendingEffects: [], dirty: false };
    Spicetify.React = makeReact(rt);

    class FakeDate extends RealDate {
        constructor(...args) {
            if (args.length === 0) super(clock.now);
            else super(...args);
        }
        static now() { return clock.now; }
    }

    const win = {
        addEventListener: (ev, fn) => { (listeners["win:" + ev] = listeners["win:" + ev] || []).push(fn); },
        removeEventListener: (ev, fn) => { listeners["win:" + ev] = (listeners["win:" + ev] || []).filter(f => f !== fn); },
        dispatchEvent: (e) => (listeners["win:" + e.type] || []).forEach(fn => fn(e)),
    };

    const ctx = {
        Spicetify,
        window: win,
        document: { getElementById: () => null },
        console: { log: (...a) => logs.push(a.map(String).join(" ")), error: () => { }, warn: () => { }, info: () => { } },
        setTimeout: (fn, ms, ...a) => clock.setTimeout(fn, ms, ...a),
        clearTimeout: (id) => clock.clear(id),
        setInterval: (fn, ms, ...a) => clock.setInterval(fn, ms, ...a),
        clearInterval: (id) => clock.clear(id),
        Date: FakeDate,
        CustomEvent: class { constructor(type) { this.type = type; } },
        fetch: (url, init) => {
            counters.fetch.push(String(url));
            if (opts.fetchImpl) return opts.fetchImpl(String(url), init);
            return Promise.resolve({ ok: false, status: 404, json: async () => ({}) });
        },
        navigator: { clipboard: { writeText: async () => { } } },
        confirm: () => true,
        localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => putItem(k, v), removeItem: (k) => store.delete(k) },
        parseInt,
        JSON,
        Math,
        Object,
        Array,
        Map,
        Set,
        String,
        Number,
        isNaN,
        encodeURIComponent,
        Promise,
    };
    ctx.globalThis = ctx;
    vm.createContext(ctx);

    const src = fs.readFileSync(sourcePath, "utf8");
    vm.runInContext(src, ctx, { filename: path.basename(sourcePath) });

    const runEffects = () => {
        const pending = rt.pendingEffects.splice(0);
        pending.forEach(h => {
            try {
                if (h.cleanup) h.cleanup();
                h.cleanup = h.effect() || (() => { });
            } catch (e) { logs.push("EFFECT ERROR " + (e && e.stack || e)); }
        });
    };

    function resolve(node) {
        if (node === null || node === undefined || node === false || node === true) return null;
        if (typeof node === "string" || typeof node === "number") return node;
        if (Array.isArray(node)) return node.map(resolve).filter(n => n !== null);
        if (typeof node.type === "function") {
            const id = rt.cursor++;
            const c = rt.comps[id] || (rt.comps[id] = { hooks: [] });
            c.cursor = 0;
            const prev = rt.cur;
            rt.cur = id;
            let out;
            try { out = node.type(node.props); } finally { rt.cur = prev; }
            return resolve(out);
        }
        return { type: node.type, props: node.props, children: node.children.map(resolve).filter(n => n !== null) };
    }

    function render() {
        let guard = 0;
        let tree;
        do {
            rt.dirty = false;
            rt.cursor = 0;
            rt.pendingEffects = [];
            try {
                tree = resolve(win.render());
            } catch (e) {
                throw new Error("render failed: " + (e && e.stack || e));
            }
            guard++;
        } while (rt.dirty && guard < 50);
        runEffects();
        return tree;
    }

    return {
        clock, store, calls, counters, listeners, logs, Spicetify, playlists, track,
        render,
        dispatch: (ev, data) => Spicetify.Player.dispatch(ev, data),
        setNowPlaying(item) { Spicetify.Player.data.item = item; },
        setPaused(v) { opts.paused = v; },
        logText: () => logs.join("\n"),
    };
}

export { RealDate };
