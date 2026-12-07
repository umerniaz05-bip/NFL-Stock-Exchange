// Builds the list of price changes for one NFL week.
// Pure function (no network, no database) so it is easy to test.

const { priceWeek } = require("./pricing");
const { fromNflverseTeam } = require("./matching");

// Only a few real stats are kept with each price-history row (for display).
const KEPT_STATS = [
    "team", "opponent_team",
    "completions", "attempts", "passing_yards", "passing_tds", "passing_interceptions",
    "carries", "rushing_yards", "rushing_tds",
    "receptions", "targets", "receiving_yards", "receiving_tds",
    "fumbles_lost_total"
];

function pickStats(row) {
    const kept = {};
    for (const key of KEPT_STATS) {
        const value = row[key];
        kept[key] = key.endsWith("team") ? value : Number(value);
    }
    return kept;
}

// players:      current players from Supabase (id, name, position, team, price, gsis_id)
// seasonStats:  every nflverse REG row for the season
// completeness: result of weekCompleteness() for this week
function buildWeekChanges(players, seasonStats, completeness) {
    const week = completeness.week;

    // gsis_id -> stats row for this week
    const thisWeek = new Map();
    // gsis_id -> most recent team seen on or before this week
    const lastTeam = new Map();
    for (const row of seasonStats) {
        const w = Number(row.week);
        if (w === week) thisWeek.set(row.player_id, row);
        if (w <= week) {
            const prev = lastTeam.get(row.player_id);
            if (!prev || prev.week < w) lastTeam.set(row.player_id, { week: w, team: row.team });
        }
    }

    return players.map(player => {
        if (!player.gsis_id) {
            // Unmatched player: leave price alone, never invent stats.
            return {
                player_id: player.id,
                name: player.name,
                status: "unmatched",
                points: null,
                change_percent: 0,
                old_price: Number(player.price),
                new_price: Number(player.price),
                team: null,
                stats: null
            };
        }

        const row = thisWeek.get(player.gsis_id) || null;

        // No stats row: was it a bye, or did the player just not play (injury/inactive)?
        // Only call it a bye when we KNOW the player's team this season and it had no game.
        const known = lastTeam.get(player.gsis_id);
        const noStatsStatus =
            known && !completeness.teamsPlaying.has(known.team) ? "bye" : "no_stats";

        const result = priceWeek(player, row, noStatsStatus);

        return {
            player_id: player.id,
            name: player.name,
            status: result.status,
            points: result.points,
            change_percent: result.changePercent,
            old_price: result.oldPrice,
            new_price: result.newPrice,
            // Keep teams current when a player is traded/signs elsewhere
            team: row ? fromNflverseTeam(row.team) : null,
            stats: row ? pickStats(row) : null
        };
    });
}

module.exports = { buildWeekChanges, KEPT_STATS };
