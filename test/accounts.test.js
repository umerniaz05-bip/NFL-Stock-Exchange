// End-to-end account tests: real Express app, real cookies, real routes.
// Supabase is replaced by a small in-memory fake, so nothing touches the
// live database.
const test = require("node:test");
const assert = require("node:assert");
const path = require("path");
const crypto = require("crypto");

// Fake value (deliberately NOT shaped like a real Supabase key, so secret scanners ignore it)
const SECRET_KEY = "fake-test-only-key-THIS-MUST-NEVER-REACH-A-BROWSER";
process.env.SUPABASE_SECRET_KEY = SECRET_KEY;
process.env.SESSION_SECRET = "test-session-secret-at-least-32-characters-long";
delete process.env.NODE_ENV;

// ---------- in-memory fake Supabase ----------
const db = {
    users: [{ id: 1, username: "demo", balance: 9803.88, auth_user_id: null }],
    players: [
        { id: 1, name: "Lamar Jackson", team: "BAL", position: "QB", price: 50, change_percent: 0 },
        { id: 2, name: "Ja'Marr Chase", team: "CIN", position: "WR", price: 40, change_percent: 0 }
    ],
    holdings: [{ id: 1, user_id: 1, player_id: 2, shares: 5 }],
    weekly_results: [{ id: 1, user_id: 1, week_number: 14, season: 2026, final_value: 10007.6, profit_loss: 7.6 }],
    market_updates: [],
    price_history: []
};
const authUsers = [];
const rpcCalls = [];

function query(table) {
    const q = { filters: [], cols: "*", order: [], mode: "many" };
    const builder = {
        select(cols) { q.cols = cols || "*"; return builder; },
        eq(col, val) { q.filters.push([col, val]); return builder; },
        order(col, opts = {}) { q.order.push([col, opts.ascending !== false]); return builder; },
        limit(n) { q.limit = n; return builder; },
        single() { q.mode = "single"; return builder; },
        maybeSingle() { q.mode = "maybe"; return builder; },
        then(resolve, reject) {
            try {
                let rows = (db[table] || []).filter(r => q.filters.every(([c, v]) => r[c] === v));
                if (table === "holdings" && q.cols.includes("players(")) {
                    rows = rows.map(r => ({ ...r, players: db.players.find(p => p.id === r.player_id) }));
                }
                for (const [c, asc] of [...q.order].reverse()) {
                    rows = [...rows].sort((a, b) => (a[c] > b[c] ? 1 : -1) * (asc ? 1 : -1));
                }
                if (q.limit) rows = rows.slice(0, q.limit);
                let result = { data: rows, error: null };
                if (q.mode === "single") {
                    result = rows.length === 1 ? { data: rows[0], error: null }
                                               : { data: null, error: { message: "not exactly one row" } };
                } else if (q.mode === "maybe") {
                    result = { data: rows[0] || null, error: null };
                }
                resolve(result);
            } catch (e) { reject(e); }
        }
    };
    return builder;
}

// Same rules as the SQL trade_player(auth_user_id, player, shares, action)
function tradePlayer({ p_auth_user_id, p_player_id, p_shares, p_action }) {
    const fail = message => ({ data: null, error: { message } });
    const user = db.users.find(u => u.auth_user_id === p_auth_user_id && p_auth_user_id);
    if (!user) return fail("No portfolio for this account");
    const player = db.players.find(p => p.id === p_player_id);
    const holding = db.holdings.find(h => h.user_id === user.id && h.player_id === p_player_id);
    const owned = holding ? holding.shares : 0;
    if (p_action === "buy") {
        if (user.balance < player.price * p_shares) return fail("Not enough money");
        user.balance -= player.price * p_shares;
        if (holding) holding.shares += p_shares;
        else db.holdings.push({ id: db.holdings.length + 10, user_id: user.id, player_id: p_player_id, shares: p_shares });
    } else {
        if (owned < p_shares) return fail("Not enough shares");
        user.balance += player.price * p_shares;
        holding.shares -= p_shares;
        if (holding.shares === 0) db.holdings.splice(db.holdings.indexOf(holding), 1);
    }
    return { data: null, error: null };
}

const fakeSupabase = {
    from: query,
    async rpc(name, args) {
        rpcCalls.push({ name, args });
        return name === "trade_player" ? tradePlayer(args) : { data: null, error: { message: "unknown rpc" } };
    },
    auth: {
        admin: {
            async createUser({ email, password }) {
                if (authUsers.some(u => u.email === email)) {
                    return { data: null, error: { message: "A user with this email address has already been registered" } };
                }
                const user = { id: crypto.randomUUID(), email, password };
                authUsers.push(user);
                // what the on_auth_user_created trigger does
                db.users.push({ id: db.users.length + 1, username: email, balance: 10000, auth_user_id: user.id });
                return { data: { user: { id: user.id } }, error: null };
            }
        }
    }
};

require.cache[require.resolve("../database")] = {
    id: "fake", filename: require.resolve("../database"), loaded: true, exports: fakeSupabase
};
const auth = require("../lib/auth");
auth.deps.createAuthClient = () => ({
    auth: {
        async signInWithPassword({ email, password }) {
            const u = authUsers.find(x => x.email === email && x.password === password);
            return u ? { data: { user: { id: u.id } }, error: null }
                     : { data: { user: null }, error: { message: "Invalid login credentials" } };
        }
    }
});
const app = require(path.join(__dirname, "..", "app"));

// ---------- tiny browser: keeps cookies, doesn't follow redirects ----------
let server, base;
test.before(() => new Promise(resolve => {
    server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; resolve(); });
}));
test.after(() => server.close());

function browser() {
    const jar = new Map();
    const b = {
        jar,
        lastSetCookie: [],
        async request(method, url, form) {
            const res = await fetch(base + url, {
                method,
                redirect: "manual",
                headers: {
                    cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; "),
                    ...(form ? { "content-type": "application/x-www-form-urlencoded" } : {})
                },
                body: form ? new URLSearchParams(form).toString() : undefined
            });
            b.lastSetCookie = res.headers.getSetCookie();
            for (const c of b.lastSetCookie) {
                const [pair] = c.split(";");
                const i = pair.indexOf("=");               // values may contain "="
                const k = pair.slice(0, i), v = pair.slice(i + 1);
                if (v === "" || /expires=Thu, 01 Jan 1970/i.test(c)) jar.delete(k); else jar.set(k, v);
            }
            return { status: res.status, location: res.headers.get("location"), body: await res.text() };
        },
        get: url => b.request("GET", url),
        post: (url, form) => b.request("POST", url, form)
    };
    return b;
}

const alice = browser();
const bob = browser();
const visitor = browser();
const userFor = email => db.users.find(u => u.username === email);

// ---------- tests ----------
test("logged-out visitors can browse but not trade or see portfolios", async () => {
    const home = await visitor.get("/");
    assert.strictEqual(home.status, 200);
    assert.match(home.body, /Log in to buy/);
    assert.doesNotMatch(home.body, /action="\/buy\//);
    assert.doesNotMatch(home.body, /Your Dashboard/);

    for (const url of ["/portfolio", "/history"]) {
        const r = await visitor.get(url);
        assert.strictEqual(r.status, 302, url);
        assert.strictEqual(r.location, "/login");
    }
    const before = rpcCalls.length;
    const buy = await visitor.post("/buy/1", { shares: "1" });
    const sell = await visitor.post("/sell/2", { shares: "1" });
    assert.strictEqual(buy.location, "/login");
    assert.strictEqual(sell.location, "/login");
    assert.strictEqual(rpcCalls.length, before, "anonymous trade reached the database");
});

test("signup validates input", async () => {
    const v = browser();
    assert.strictEqual((await v.post("/signup", { email: "not-an-email", password: "longenough" })).status, 400);
    const short = await v.post("/signup", { email: "x@example.com", password: "short" });
    assert.strictEqual(short.status, 400);
    assert.match(short.body, /8-72 characters/);
    assert.strictEqual(v.jar.size, 0);
});

test("signup creates a $10,000 portfolio and a secure session cookie", async () => {
    const r = await alice.post("/signup", { email: "Alice@Example.com", password: "alice-password" });
    assert.strictEqual(r.status, 302);
    const cookie = alice.lastSetCookie.find(c => c.startsWith("nflse_session="));
    assert.match(cookie, /httponly/i);
    assert.match(cookie, /samesite=lax/i);
    assert.match(cookie, /expires=/i);                       // persistent login
    assert.ok(alice.jar.has("nflse_session.sig"), "cookie is signed");
    assert.strictEqual(userFor("alice@example.com").balance, 10000);

    const home = await alice.get("/");
    assert.match(home.body, /Your Dashboard/);
    assert.match(home.body, /\$10,000\.00/);
    assert.match(home.body, /alice@example.com/);
    assert.match(home.body, /action="\/logout"/);
});

test("duplicate email is rejected", async () => {
    const r = await browser().post("/signup", { email: "alice@example.com", password: "another-password" });
    assert.strictEqual(r.status, 400);
    assert.match(r.body, /already exists/);
});

test("two users have separate balances and holdings", async () => {
    await bob.post("/signup", { email: "bob@example.com", password: "bob-password" });

    const buy = await alice.post("/buy/1", { shares: "3" });
    assert.strictEqual(buy.location, "/portfolio");

    const a = await alice.get("/portfolio");
    const b = await bob.get("/portfolio");
    assert.match(a.body, /\$9,850\.00/);
    assert.match(a.body, /Lamar Jackson/);
    assert.match(b.body, /\$10,000\.00/);
    assert.match(b.body, /haven't purchased any players/);
    assert.doesNotMatch(b.body, /Lamar Jackson/);
    // Demo user's holding never shows up for anyone
    assert.doesNotMatch(a.body, /Chase/);
    assert.doesNotMatch(b.body, /Chase/);
    assert.strictEqual(userFor("bob@example.com").balance, 10000);
});

test("the trading user comes from the session, never from the form", async () => {
    const bobRow = userFor("bob@example.com");
    await alice.post("/buy/2", { shares: "1", user_id: String(bobRow.id), p_auth_user_id: bobRow.auth_user_id });
    const call = rpcCalls.at(-1);
    assert.strictEqual(call.args.p_auth_user_id, userFor("alice@example.com").auth_user_id);
    assert.strictEqual(bobRow.balance, 10000);
});

test("a user cannot sell another user's shares", async () => {
    const r = await bob.post("/sell/1", { shares: "1" });
    assert.strictEqual(r.location, "/portfolio?error=notenough");
    assert.strictEqual(db.holdings.find(h => h.user_id === userFor("alice@example.com").id && h.player_id === 1).shares, 3);
});

test("weekly history is per user (demo results stay with the demo user)", async () => {
    const r = await alice.get("/history");
    assert.strictEqual(r.status, 200);
    assert.match(r.body, /No completed weeks yet/);
    assert.doesNotMatch(r.body, /Week 14/);
});

test("a tampered cookie is ignored", async () => {
    const forged = browser();
    forged.jar.set("nflse_session", Buffer.from(JSON.stringify({ uid: userFor("bob@example.com").auth_user_id })).toString("base64"));
    forged.jar.set("nflse_session.sig", alice.jar.get("nflse_session.sig"));
    const r = await forged.get("/portfolio");
    assert.strictEqual(r.status, 302);
    assert.strictEqual(r.location, "/login");
});

test("logout ends the session", async () => {
    const r = await bob.post("/logout");
    assert.strictEqual(r.location, "/");
    const after = await bob.get("/portfolio");
    assert.strictEqual(after.location, "/login");
});

test("login: wrong password rejected, right password restores the portfolio", async () => {
    const bad = await bob.post("/login", { email: "bob@example.com", password: "wrong-password" });
    assert.strictEqual(bad.status, 401);
    assert.match(bad.body, /Invalid email or password/);
    assert.strictEqual(bob.jar.size, 0);

    const good = await bob.post("/login", { email: "BOB@example.com", password: "bob-password" });
    assert.strictEqual(good.location, "/");
    const p = await bob.get("/portfolio");
    assert.strictEqual(p.status, 200);
    assert.match(p.body, /\$10,000\.00/);
});

test("the Supabase secret key never appears in any page or script", async () => {
    const pages = ["/", "/login", "/signup", "/player/1", "/js/market.js", "/js/history-chart.js", "/style.css"];
    for (const url of pages) {
        assert.ok(!(await alice.get(url)).body.includes(SECRET_KEY), url);
    }
    for (const url of ["/portfolio", "/history"]) {
        assert.ok(!(await alice.get(url)).body.includes(SECRET_KEY), url);
    }
});
