// LIVE tests: download real data from nflverse and read (never write)
// our Supabase players. Run with: npm run test:live
const test = require("node:test");
const assert = require("node:assert");
const nflverse = require("../../lib/nflverse");
const { matchPlayers } = require("../../lib/matching");
const { buildWeekChanges } = require("../../lib/marketUpdate");
const pricing = require("../../lib/pricing");

const SEASON = 2026;
let stats, schedule, directory, players;

test.before(async () => {
    const supabase = require("../../database");
    [stats, schedule, directory, { data: players }] = await Promise.all([
        nflverse.fetchWeeklyStats(SEASON),
        nflverse.fetchSchedule(SEASON),
        nflverse.fetchPlayerDirectory(),
        supabase.from("players").select("id, name, team, position, price").order("id")
    ]);
});

test("nflverse 2026 weekly stats file responds with the expected columns", async () => {
    assert.ok(stats.length > 1000, `only ${stats.length} rows`);
    for (const col of ["player_id", "week", "game_id", "team", "passing_yards",
                       "rushing_yards", "receptions", "receiving_yards", "fumbles_lost_total"]) {
        assert.ok(col in stats[0], `missing column ${col}`);
    }
    assert.ok(stats.every(r => /^00-\d{7}$/.test(r.player_id)), "unexpected player_id format");
    const updated = await nflverse.statsLastUpdated(SEASON);
    assert.ok(updated && !Number.isNaN(Date.parse(updated)), "no last-updated date");
});

test("at least one 2026 week is complete, and complete weeks have every game", () => {
    const weeks = [...new Set(schedule.map(g => Number(g.week)))].sort((a, b) => a - b);
    const complete = weeks.filter(w => nflverse.weekCompleteness(schedule, stats, w).complete);
    assert.ok(complete.length > 0);
    console.log(`  complete weeks: ${complete.join(", ")}`);
});

test("every Supabase player matches exactly one unique NFL id", () => {
    assert.strictEqual(players.length, 100);
    const results = matchPlayers(players, directory, SEASON);
    const unmatched = results.filter(r => !r.gsisId).map(r => r.player.name);
    assert.deepStrictEqual(unmatched, []);
    const ids = results.map(r => r.gsisId);
    assert.strictEqual(new Set(ids).size, ids.length, "duplicate NFL id");
    // Positions must agree with nflverse
    const byId = new Map(directory.map(d => [d.gsis_id, d]));
    for (const r of results) assert.strictEqual(byId.get(r.gsisId).position, r.player.position, r.player.name);
});

test("pricing a real week keeps all prices positive and within the cap", () => {
    const matched = matchPlayers(players, directory, SEASON).map(r => ({ ...r.player, gsis_id: r.gsisId }));
    const week = Math.max(...[...new Set(schedule.map(g => Number(g.week)))]
        .filter(w => nflverse.weekCompleteness(schedule, stats, w).complete));
    const changes = buildWeekChanges(matched, stats, nflverse.weekCompleteness(schedule, stats, week));

    assert.strictEqual(changes.length, 100);
    for (const c of changes) {
        assert.ok(c.new_price > 0);
        assert.ok(Math.abs(c.change_percent) <= pricing.MAX_WEEKLY_CHANGE);
        if (c.status !== "played") {
            assert.strictEqual(c.new_price, c.old_price);
            assert.strictEqual(c.stats, null);
        }
    }
    assert.ok(changes.filter(c => c.status === "played").length > 40);
});
