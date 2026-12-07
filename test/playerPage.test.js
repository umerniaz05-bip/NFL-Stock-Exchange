// Renders views/player.hbs and runs public/js/history-chart.js with a fake
// Chart.js, so the chart wiring is tested without a browser or database.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const hbs = require("hbs");

const root = path.join(__dirname, "..");
const handlebars = hbs.handlebars;
const template = handlebars.compile(fs.readFileSync(path.join(root, "views/player.hbs"), "utf8"));

const weeks = [
    { label: "Start - 2026", price: 95 },
    { label: "Week 1 - 2026", price: 104.5 }
];

function render(extra = {}) {
    return template({
        player: { id: 1, name: "Lamar Jackson", team: "BAL", position: "QB" },
        priceText: "104.50", changeText: "+10.0%", positive: true,
        weeks: [{ label: "Week 1 - 2026", priceText: "104.50", changeText: "+10.0%", positive: true,
                  points: "30.0", result: "vs CIN: 20/30, 300 pass yds" }],
        chartData: JSON.stringify(weeks.map(w => ({ label: w.label, value: w.price }))),
        marketInfo: { week: 12, season: 2026, sourceUpdated: "Dec 7, 2026", applied: "Dec 7, 2026" },
        ...extra
    });
}

// Register partials exactly like app.js does (hbs turns "-" into "_" in names)
test.before(() => new Promise(resolve =>
    hbs.registerPartials(path.join(root, "views", "partials"), resolve)));

test("player page shows real-data source, simulated-price note and history", () => {
    const html = render();
    assert.match(html, /through Week 12 of 2026/);
    assert.match(html, /source updated Dec 7, 2026/);
    assert.match(html, /Stock prices are simulated/);
    assert.match(html, /<canvas id="weeklyChart" data-label="Stock Price">/);
    assert.match(html, /vs CIN: 20\/30, 300 pass yds/);
    assert.match(html, /src="\/js\/chart.umd.js"/);   // local Chart.js copy
});

test("player page without history or market update shows fallbacks", () => {
    const html = render({ weeks: [], marketInfo: null, chartData: "[]" });
    assert.match(html, /No price history yet/);
    assert.match(html, /not applied yet/);
    assert.doesNotMatch(html, /<canvas/);
});

test("history-chart.js builds a Stock Price line chart from the JSON", () => {
    let config;
    const canvas = { dataset: { label: "Stock Price" } };
    const dataEl = { textContent: JSON.stringify(weeks.map(w => ({ label: w.label, value: w.price }))) };
    vm.runInNewContext(fs.readFileSync(path.join(root, "public/js/history-chart.js"), "utf8"), {
        document: { getElementById: id => (id === "weeklyChart" ? canvas : dataEl) },
        Chart: function (el, cfg) { assert.strictEqual(el, canvas); config = cfg; }
    });
    assert.strictEqual(config.type, "line");
    assert.strictEqual(config.data.datasets[0].label, "Stock Price");
    assert.deepStrictEqual([...config.data.labels], ["Start - 2026", "Week 1 - 2026"]);
    assert.deepStrictEqual([...config.data.datasets[0].data], [95, 104.5]);
});

test("portfolio history page still defaults to Portfolio Value", () => {
    let config;
    vm.runInNewContext(fs.readFileSync(path.join(root, "public/js/history-chart.js"), "utf8"), {
        document: { getElementById: id => (id === "weeklyChart" ? { dataset: {} } : { textContent: "[]" }) },
        Chart: function (el, cfg) { config = cfg; }
    });
    assert.strictEqual(config.data.datasets[0].label, "Portfolio Value");
});
