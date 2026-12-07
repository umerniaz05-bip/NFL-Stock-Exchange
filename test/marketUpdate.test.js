const test = require("node:test");
const assert = require("node:assert");
const { parseCsv, weekCompleteness } = require("../lib/nflverse");
const { buildWeekChanges } = require("../lib/marketUpdate");

test("parseCsv handles quotes, commas and CRLF", () => {
    const rows = parseCsv('a,b,c\r\n1,"x, ""y""",3\r\n4,,6\n');
    assert.deepStrictEqual(rows, [{ a: "1", b: 'x, "y"', c: "3" }, { a: "4", b: "", c: "6" }]);
});

const schedule = [
    { week: "5", game_id: "2026_05_BAL_KC", home_team: "KC", away_team: "BAL", result: "3", gameday: "2026-10-04" },
    { week: "6", game_id: "2026_06_KC_DEN", home_team: "DEN", away_team: "KC", result: "", gameday: "2026-10-12" }
];
const stats = [
    { player_id: "QB1", week: "4", game_id: "2026_04_BAL_X", team: "BAL", opponent_team: "X", passing_yards: "100" },
    { player_id: "QB1", week: "5", game_id: "2026_05_BAL_KC", team: "BAL", opponent_team: "KC", passing_yards: "450", passing_tds: "5" },
    { player_id: "WR1", week: "4", game_id: "2026_04_LA_Y", team: "LA", opponent_team: "Y", receptions: "3" },
    { player_id: "RB1", week: "4", game_id: "2026_04_KC_Z", team: "KC", opponent_team: "Z", carries: "3" }
];

test("week completeness: final games with stats = complete; unfinished = not", () => {
    assert.strictEqual(weekCompleteness(schedule, stats, 5).complete, true);
    const w6 = weekCompleteness(schedule, stats, 6);
    assert.strictEqual(w6.complete, false);
    assert.deepStrictEqual(w6.unfinished, ["KC @ DEN (2026-10-12)"]);
    // final in schedule but missing from the stats file = not complete
    assert.strictEqual(weekCompleteness(schedule, [], 5).complete, false);
    // week with no games scheduled = not complete
    assert.strictEqual(weekCompleteness(schedule, stats, 9).complete, false);
});

test("buildWeekChanges: played, bye, injured/inactive, unmatched", () => {
    const players = [
        { id: 1, name: "QB", position: "QB", team: "BAL", price: 100, gsis_id: "QB1" },
        { id: 2, name: "WR", position: "WR", team: "LAR", price: 40, gsis_id: "WR1" },  // LA idle in week 5 -> bye
        { id: 3, name: "RB", position: "RB", team: "KC", price: 30, gsis_id: "RB1" },   // KC played, RB didn't -> no_stats
        { id: 4, name: "TE", position: "TE", team: "NYJ", price: 20, gsis_id: null }    // unmatched
    ];
    const changes = buildWeekChanges(players, stats, weekCompleteness(schedule, stats, 5));
    const by = Object.fromEntries(changes.map(c => [c.player_id, c]));

    assert.strictEqual(by[1].status, "played");
    assert.strictEqual(by[1].new_price, 110);
    assert.strictEqual(by[1].team, "BAL");
    assert.strictEqual(by[1].stats.passing_yards, 450);

    for (const [id, status] of [[2, "bye"], [3, "no_stats"], [4, "unmatched"]]) {
        assert.strictEqual(by[id].status, status);
        assert.strictEqual(by[id].new_price, by[id].old_price);
        assert.strictEqual(by[id].points, null);
        assert.strictEqual(by[id].stats, null);
        assert.strictEqual(by[id].team, null);
    }
});
