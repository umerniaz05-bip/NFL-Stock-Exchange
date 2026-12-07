// Downloads REAL NFL data from nflverse (https://github.com/nflverse).
//
//   Weekly player stats : nflverse-data release "stats_player",
//                         file stats_player_week_<season>.csv.gz
//   Schedule / scores   : nflverse/nfldata data/games.csv
//                         (used to check that every game of a week is final)
//   Player directory    : nflverse-data release "players", file players.csv
//                         (official NFL gsis_id for each player)
//
// Uses only Node's built-in fetch and zlib, so no extra npm packages.

const zlib = require("zlib");

const STATS_RELEASE_API =
    "https://api.github.com/repos/nflverse/nflverse-data/releases/tags/stats_player";
const SCHEDULE_URL =
    "https://github.com/nflverse/nfldata/raw/master/data/games.csv";
const PLAYERS_URL =
    "https://github.com/nflverse/nflverse-data/releases/download/players/players.csv";

function statsFileName(season) {
    return `stats_player_week_${season}.csv.gz`;
}

function statsUrl(season) {
    return "https://github.com/nflverse/nflverse-data/releases/download/stats_player/" +
        statsFileName(season);
}

// Minimal CSV parser (handles quoted fields, commas and quotes inside quotes).
// Returns an array of objects keyed by the header row.
function parseCsv(text) {
    const rows = [];
    let row = [];
    let field = "";
    let inQuotes = false;

    for (let i = 0; i < text.length; i++) {
        const ch = text[i];

        if (inQuotes) {
            if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; }
            else if (ch === '"') inQuotes = false;
            else field += ch;
        } else if (ch === '"') {
            inQuotes = true;
        } else if (ch === ",") {
            row.push(field); field = "";
        } else if (ch === "\n" || ch === "\r") {
            if (ch === "\r" && text[i + 1] === "\n") i++;
            row.push(field); field = "";
            rows.push(row); row = [];
        } else {
            field += ch;
        }
    }
    if (field !== "" || row.length) { row.push(field); rows.push(row); }

    const header = rows.shift() || [];
    return rows
        .filter(r => r.length > 1 || r[0] !== "")
        .map(r => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ""])));
}

async function download(url) {
    const response = await fetch(url, {
        headers: { "User-Agent": "nfl-stock-exchange-student-project" }
    });
    if (!response.ok) {
        throw new Error(`Download failed (${response.status}) for ${url}`);
    }
    const buffer = Buffer.from(await response.arrayBuffer());
    return url.endsWith(".gz") ? zlib.gunzipSync(buffer).toString("utf8")
                               : buffer.toString("utf8");
}

// When nflverse last rebuilt the stats file (from the GitHub release).
// Returns null if GitHub's API can't be reached; that's not fatal.
async function statsLastUpdated(season) {
    try {
        const response = await fetch(STATS_RELEASE_API, {
            headers: { "User-Agent": "nfl-stock-exchange-student-project" }
        });
        if (!response.ok) return null;
        const release = await response.json();
        const asset = release.assets.find(a => a.name === statsFileName(season));
        return asset ? asset.updated_at : null;
    } catch {
        return null;
    }
}

async function fetchWeeklyStats(season) {
    const rows = parseCsv(await download(statsUrl(season)));
    // Regular season only; postseason weeks are not priced. A few rows have
    // no player_id (unattributed plays) and can't belong to any player.
    return rows.filter(r =>
        r.season_type === "REG" && Number(r.season) === season && r.player_id !== "");
}

async function fetchSchedule(season) {
    const rows = parseCsv(await download(SCHEDULE_URL));
    return rows.filter(r => r.game_type === "REG" && Number(r.season) === season);
}

async function fetchPlayerDirectory() {
    return parseCsv(await download(PLAYERS_URL));
}

// A week counts as COMPLETE only when every scheduled game has a final score
// AND the stats file already contains every one of those games.
function weekCompleteness(schedule, stats, week) {
    const games = schedule.filter(g => Number(g.week) === week);
    const finished = games.filter(g => g.result !== "");
    const statGameIds = new Set(
        stats.filter(r => Number(r.week) === week).map(r => r.game_id)
    );
    const missingStats = finished.filter(g => !statGameIds.has(g.game_id));
    const unfinished = games.filter(g => g.result === "");

    return {
        week,
        games: games.length,
        finished: finished.length,
        complete: games.length > 0 && unfinished.length === 0 && missingStats.length === 0,
        unfinished: unfinished.map(g => `${g.away_team} @ ${g.home_team} (${g.gameday})`),
        missingStats: missingStats.map(g => g.game_id),
        teamsPlaying: new Set(games.flatMap(g => [g.home_team, g.away_team]))
    };
}

module.exports = {
    SCHEDULE_URL,
    PLAYERS_URL,
    statsUrl,
    statsFileName,
    parseCsv,
    statsLastUpdated,
    fetchWeeklyStats,
    fetchSchedule,
    fetchPlayerDirectory,
    weekCompleteness
};
