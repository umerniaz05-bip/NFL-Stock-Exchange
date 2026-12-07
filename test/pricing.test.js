const test = require("node:test");
const assert = require("node:assert");
const pricing = require("../lib/pricing");

test("QB points use passing, rushing, turnovers", () => {
    // 300 yds (12) + 3 TD (12) - 1 INT (2) + 20 rush yds (2) = 24
    const pts = pricing.performancePoints("QB", {
        passing_yards: 300, passing_tds: 3, passing_interceptions: 1, rushing_yards: 20
    });
    assert.strictEqual(pts, 24);
});

test("RB, WR and TE formulas", () => {
    // RB: 100 rush (10) + 1 TD (6) + 4 rec (2) + 30 rec yds (3) = 21
    assert.strictEqual(pricing.performancePoints("RB",
        { rushing_yards: 100, rushing_tds: 1, receptions: 4, receiving_yards: 30 }), 21);
    // WR: 8 rec (8) + 120 yds (12) + 1 TD (6) - 1 fumble lost (2) = 24
    assert.strictEqual(pricing.performancePoints("WR",
        { receptions: 8, receiving_yards: 120, receiving_tds: 1, fumbles_lost_total: 1 }), 24);
    assert.strictEqual(pricing.performancePoints("TE", { receptions: 5, receiving_yards: 50 }), 10);
});

test("blank/NA stat values count as 0, unknown position throws", () => {
    assert.strictEqual(pricing.performancePoints("WR", { receptions: "", receiving_yards: "NA" }), 0);
    assert.throws(() => pricing.performancePoints("K", {}));
});

test("change percent: par = 0%, double par = +SENSITIVITY, capped both ways", () => {
    assert.strictEqual(pricing.changePercent("QB", 18), 0);
    assert.strictEqual(pricing.changePercent("RB", 24), pricing.SENSITIVITY);
    assert.strictEqual(pricing.changePercent("RB", 500), pricing.MAX_WEEKLY_CHANGE);
    assert.strictEqual(pricing.changePercent("TE", -50), -pricing.MAX_WEEKLY_CHANGE);
});

test("prices stay positive and are rounded to cents", () => {
    assert.strictEqual(pricing.applyChange(50, 10), 55);
    assert.strictEqual(pricing.applyChange(33.33, -7.5), 30.83);
    assert.strictEqual(pricing.applyChange(1.05, -10), pricing.MIN_PRICE);
    let price = 5;
    for (let i = 0; i < 200; i++) price = pricing.applyChange(price, -10);
    assert.ok(price >= pricing.MIN_PRICE);
});

test("no stats row = price unchanged, no points invented", () => {
    const r = pricing.priceWeek({ position: "WR", price: 40 }, null, "bye");
    assert.deepStrictEqual(r, { status: "bye", points: null, changePercent: 0, oldPrice: 40, newPrice: 40 });
});

test("played week reports the change that actually happened", () => {
    const r = pricing.priceWeek({ position: "QB", price: 100 }, { passing_yards: 450, passing_tds: 5 });
    assert.strictEqual(r.status, "played");
    assert.strictEqual(r.changePercent, pricing.MAX_WEEKLY_CHANGE);
    assert.strictEqual(r.newPrice, 110);
});
