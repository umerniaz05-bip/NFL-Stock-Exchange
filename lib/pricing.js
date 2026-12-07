// Performance-based pricing.
//
// The NFL statistics are REAL (from nflverse). The stock prices are
// SIMULATED: they are produced by the simple formulas below.
//
// Each week:
//   1. Turn the player's real stats into "performance points" using a
//      formula for the player's position (QB, RB, WR or TE).
//   2. Compare those points to PAR, a typical weekly score for a starter
//      at that position. Beating par raises the price, missing it lowers it.
//   3. Cap the move at +/- MAX_WEEKLY_CHANGE percent so one game can't
//      cause an extreme swing, and never let a price fall below MIN_PRICE.
//   4. A player with no stats that week (bye, injury, inactive) keeps the
//      same price. We never invent numbers for missing data.

const MAX_WEEKLY_CHANGE = 10; // percent, in either direction
const MIN_PRICE = 1.0;        // dollars; prices always stay positive
const SENSITIVITY = 10;       // % change when a player scores double par (before the cap)

// Typical weekly points for a starter at each position.
const PAR = { QB: 18, RB: 12, WR: 12, TE: 9 };

function num(value) {
    const n = Number(value);
    return Number.isFinite(n) ? n : 0;
}

// Position-specific performance formulas (one point per 25 passing yards,
// 10 rushing/receiving yards, etc.)
function performancePoints(position, s) {
    const fumbles = num(s.fumbles_lost_total) * -2;
    const rushing = num(s.rushing_yards) * 0.1 + num(s.rushing_tds) * 6;
    const receiving = num(s.receiving_yards) * 0.1 + num(s.receiving_tds) * 6;

    let points;
    switch (position) {
        case "QB":
            points = num(s.passing_yards) * 0.04 +
                num(s.passing_tds) * 4 -
                num(s.passing_interceptions) * 2 +
                rushing + fumbles;
            break;
        case "RB":
            points = rushing + receiving + num(s.receptions) * 0.5 + fumbles;
            break;
        case "WR":
        case "TE":
            points = receiving + num(s.receptions) * 1 + rushing + fumbles;
            break;
        default:
            throw new Error(`No pricing formula for position ${position}`);
    }

    return Math.round(points * 100) / 100;
}

function round(value, decimals) {
    const factor = 10 ** decimals;
    return Math.round(value * factor) / factor;
}

// Percent change from points, capped to +/- MAX_WEEKLY_CHANGE.
function changePercent(position, points) {
    const par = PAR[position];
    const raw = ((points - par) / par) * SENSITIVITY;
    const capped = Math.max(-MAX_WEEKLY_CHANGE, Math.min(MAX_WEEKLY_CHANGE, raw));
    return round(capped, 1);
}

// Apply a percent change to a price, keeping it positive.
function applyChange(oldPrice, percent) {
    return Math.max(MIN_PRICE, round(Number(oldPrice) * (1 + percent / 100), 2));
}

// Price one player for one week.
//   statsRow: the player's nflverse row for that week, or null if none.
//   noStatsStatus: "bye" or "no_stats" (used when statsRow is null).
function priceWeek(player, statsRow, noStatsStatus = "no_stats") {
    const oldPrice = Number(player.price);

    if (!statsRow) {
        return {
            status: noStatsStatus,
            points: null,
            changePercent: 0,
            oldPrice,
            newPrice: oldPrice
        };
    }

    const points = performancePoints(player.position, statsRow);
    const percent = changePercent(player.position, points);
    const newPrice = applyChange(oldPrice, percent);

    return {
        status: "played",
        points,
        // Report the change that actually happened (matters only if the floor kicked in)
        changePercent: round(((newPrice - oldPrice) / oldPrice) * 100, 1),
        oldPrice,
        newPrice
    };
}

module.exports = {
    MAX_WEEKLY_CHANGE,
    MIN_PRICE,
    SENSITIVITY,
    PAR,
    performancePoints,
    changePercent,
    applyChange,
    priceWeek
};
