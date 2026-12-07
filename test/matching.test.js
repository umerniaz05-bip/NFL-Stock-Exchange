const test = require("node:test");
const assert = require("node:assert");
const { normalizeName, matchPlayer } = require("../lib/matching");

const dir = [
    { gsis_id: "00-0007024", display_name: "Marvin Harrison", position: "WR", latest_team: "IND", last_season: "2008" },
    { gsis_id: "00-0039849", display_name: "Marvin Harrison Jr.", position: "WR", latest_team: "ARI", last_season: "2026" },
    { gsis_id: "00-0034857", display_name: "Josh Allen", position: "QB", latest_team: "BUF", last_season: "2026" },
    { gsis_id: "00-0099999", display_name: "Josh Allen", position: "C", latest_team: "TB", last_season: "2026" },
    { gsis_id: "00-0039075", display_name: "Puka Nacua", position: "WR", latest_team: "LA", last_season: "2026" },
    { gsis_id: "A", display_name: "Same Name", position: "TE", latest_team: "NYJ", last_season: "2026" },
    { gsis_id: "B", display_name: "Same Name", position: "TE", latest_team: "NYG", last_season: "2026" }
];

test("normalizeName strips punctuation and suffixes", () => {
    assert.strictEqual(normalizeName("Ja'Marr Chase"), "jamarrchase");
    assert.strictEqual(normalizeName("Kenneth Walker III"), "kennethwalker");
    assert.strictEqual(normalizeName("A.J. Brown"), "ajbrown");
});

test("same name, different eras: picks the active player", () => {
    const r = matchPlayer({ name: "Marvin Harrison Jr.", position: "WR", team: "ARI" }, dir, 2026);
    assert.strictEqual(r.gsisId, "00-0039849");
});

test("same name, different positions: position decides", () => {
    const r = matchPlayer({ name: "Josh Allen", position: "QB", team: "BUF" }, dir, 2026);
    assert.strictEqual(r.gsisId, "00-0034857");
});

test("Rams team code LAR is matched to nflverse LA", () => {
    const r = matchPlayer({ name: "Puka Nacua", position: "WR", team: "LAR" }, dir, 2026);
    assert.strictEqual(r.gsisId, "00-0039075");
    assert.strictEqual(r.nflverseTeam, "LAR");
});

test("ambiguity is resolved by team, otherwise NOT matched (no guessing)", () => {
    assert.strictEqual(matchPlayer({ name: "Same Name", position: "TE", team: "NYG" }, dir, 2026).gsisId, "B");
    const r = matchPlayer({ name: "Same Name", position: "TE", team: "DAL" }, dir, 2026);
    assert.strictEqual(r.gsisId, null);
    assert.strictEqual(r.reason, "ambiguous");
    assert.strictEqual(matchPlayer({ name: "Nobody", position: "QB", team: "DAL" }, dir, 2026).reason, "no candidate");
});
