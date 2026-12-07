// Matches our Supabase players to nflverse's official NFL player IDs (gsis_id).
//
// Names alone aren't safe (e.g. there are two WRs named "Marvin Harrison Jr.",
// and "Josh Allen" is both a QB and a center). The rules, in order:
//   1. Normalized name must match exactly AND position must match.
//   2. If several remain, keep players active in the last two seasons.
//   3. If several still remain, keep the one on the same team.
//   4. If not exactly one candidate is left, the player is NOT matched.
//      We never guess.

// nflverse uses "LA" for the Rams; our database uses "LAR".
const TEAM_TO_NFLVERSE = { LAR: "LA" };
const TEAM_FROM_NFLVERSE = { LA: "LAR" };

function toNflverseTeam(team) {
    return TEAM_TO_NFLVERSE[team] || team;
}

function fromNflverseTeam(team) {
    return TEAM_FROM_NFLVERSE[team] || team;
}

// "Ja'Marr Chase" -> "jamarrchase", "Travis Etienne Jr." -> "travisetienne"
function normalizeName(name) {
    return String(name)
        .toLowerCase()
        .replace(/['’.]/g, "")
        .replace(/\b(jr|sr|ii|iii|iv|v)\b/g, "")
        .replace(/[^a-z]/g, "");
}

function matchPlayer(player, directory, season) {
    const name = normalizeName(player.name);
    let candidates = directory.filter(d =>
        normalizeName(d.display_name) === name && d.position === player.position
    );

    // Tie-breakers only narrow the list; if one removes everybody, the
    // player stays ambiguous (unmatched) rather than becoming a guess.
    const narrow = rule => {
        const kept = candidates.filter(rule);
        if (candidates.length > 1 && kept.length > 0) candidates = kept;
    };
    narrow(d => Number(d.last_season) >= season - 1);
    narrow(d => d.latest_team === toNflverseTeam(player.team));

    if (candidates.length !== 1) {
        return {
            player,
            gsisId: null,
            reason: candidates.length === 0 ? "no candidate" : "ambiguous"
        };
    }

    const match = candidates[0];
    const sameNameOthers = directory.filter(d =>
        normalizeName(d.display_name) === name && d !== match
    ).length;

    return {
        player,
        gsisId: match.gsis_id,
        nflverseName: match.display_name,
        nflverseTeam: fromNflverseTeam(match.latest_team),
        status: match.status,
        sameNameOthers
    };
}

function matchPlayers(players, directory, season) {
    return players.map(p => matchPlayer(p, directory, season));
}

module.exports = {
    normalizeName,
    toNflverseTeam,
    fromNflverseTeam,
    matchPlayer,
    matchPlayers
};
