// Manual weekly market update.
//
// Downloads REAL NFL weekly stats from nflverse, prices every player with the
// formulas in lib/pricing.js, and saves each completed NFL week to Supabase
// in ONE atomic database call (apply_market_update).
//
//   npm run market:update -- --dry-run          preview only, writes nothing
//   npm run market:update                       apply every new completed week
//   npm run market:update -- --through 12       apply new weeks up to week 12
//   npm run market:update -- --season 2026      choose the season (default 2026)
//
// Rules:
//   * Only COMPLETE weeks are applied (every game final + in the stats file).
//   * A week that was already applied is skipped (and the database refuses it).
//   * Weeks are applied in order, stopping at the first incomplete week.
//   * Never runs automatically; the web server does not call this file.
//   * Separate from finish_week (the portfolio reset).

const supabase = require("../database");
const nflverse = require("../lib/nflverse");
const { buildWeekChanges } = require("../lib/marketUpdate");
const { matchPlayers } = require("../lib/matching");

function parseArgs(argv) {
    const args = { dryRun: false, season: 2026, through: null };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === "--dry-run") args.dryRun = true;
        else if (a === "--season") args.season = Number(argv[++i]);
        else if (a === "--through") args.through = Number(argv[++i]);
        else throw new Error(`Unknown option: ${a}`);
    }
    if (!Number.isInteger(args.season)) throw new Error("--season must be a year");
    if (args.through !== null && !Number.isInteger(args.through)) {
        throw new Error("--through must be a week number");
    }
    return args;
}

const isMissingSchema = error =>
    error && /does not exist|schema cache|PGRST20[0-9]|42703|42P01/.test(
        `${error.code} ${error.message}`);

async function loadPlayers(args) {
    const { data, error } = await supabase
        .from("players")
        .select("id, name, team, position, price, gsis_id")
        .order("id");

    if (!error) return data;

    // Before migration 001 the gsis_id column doesn't exist. A dry run can
    // still preview by matching ids in memory.
    if (args.dryRun && isMissingSchema(error)) {
        console.log("(gsis_id column not found - dry run will match player ids in memory)");
        const { data: plain, error: e2 } = await supabase
            .from("players").select("id, name, team, position, price").order("id");
        if (e2) throw e2;
        const directory = await nflverse.fetchPlayerDirectory();
        return matchPlayers(plain, directory, args.season)
            .map(r => ({ ...r.player, gsis_id: r.gsisId }));
    }
    throw error;
}

async function loadAppliedWeeks(args) {
    const { data, error } = await supabase
        .from("market_updates").select("week").eq("season", args.season);
    if (!error) return new Set(data.map(r => r.week));
    if (args.dryRun && isMissingSchema(error)) return new Set();
    throw error;
}

function printWeek(week, changes) {
    const count = s => changes.filter(c => c.status === s).length;
    console.log(`\n=== Week ${week}: ${count("played")} played, ${count("bye")} bye, ` +
        `${count("no_stats")} no stats (injured/inactive), ${count("unmatched")} unmatched ===`);

    const played = changes.filter(c => c.status === "played")
        .sort((a, b) => b.change_percent - a.change_percent);
    const show = list => list.forEach(c => console.log(
        `  ${c.name.padEnd(22)} ${String(c.points).padStart(6)} pts  ` +
        `${(c.change_percent >= 0 ? "+" : "") + c.change_percent.toFixed(1)}%`.padEnd(8) +
        `  $${c.old_price.toFixed(2)} -> $${c.new_price.toFixed(2)}`));

    console.log("  Top gainers:"); show(played.slice(0, 3));
    console.log("  Top losers:");  show(played.slice(-3).reverse());
}

async function main() {
    const args = parseArgs(process.argv.slice(2));
    console.log(`NFL market update - season ${args.season}` + (args.dryRun ? " (DRY RUN: nothing is saved)" : ""));
    console.log(`Source: ${nflverse.statsUrl(args.season)}`);

    const [stats, schedule, updatedAt] = await Promise.all([
        nflverse.fetchWeeklyStats(args.season),
        nflverse.fetchSchedule(args.season),
        nflverse.statsLastUpdated(args.season)
    ]);
    console.log(`Downloaded ${stats.length} stat rows; nflverse file updated ${updatedAt || "(unknown)"}`);

    let players = await loadPlayers(args);
    const applied = await loadAppliedWeeks(args);
    const lastApplied = applied.size ? Math.max(...applied) : 0;
    const lastScheduled = Math.max(...schedule.map(g => Number(g.week)));
    const through = Math.min(args.through ?? lastScheduled, lastScheduled);

    const unmatched = players.filter(p => !p.gsis_id).map(p => p.name);
    if (unmatched.length) console.log(`Unmatched players (prices stay the same): ${unmatched.join(", ")}`);
    console.log(`Already applied: ${applied.size ? [...applied].sort((a, b) => a - b).join(", ") : "none"}`);

    let appliedNow = 0;
    for (let week = lastApplied + 1; week <= through; week++) {
        const status = nflverse.weekCompleteness(schedule, stats, week);
        if (!status.complete) {
            console.log(`\nWeek ${week} is not complete yet - stopping here.`);
            if (status.unfinished.length) console.log(`  Games not final: ${status.unfinished.join(", ")}`);
            if (status.missingStats.length) console.log(`  Final but not in stats file yet: ${status.missingStats.join(", ")}`);
            break;
        }

        const changes = buildWeekChanges(players, stats, status);
        printWeek(week, changes);

        if (!args.dryRun) {
            const { data, error } = await supabase.rpc("apply_market_update", {
                p_season: args.season,
                p_week: week,
                p_source: nflverse.statsUrl(args.season),
                p_source_updated_at: updatedAt,
                p_changes: changes.map(({ name, ...c }) => c)
            });
            if (error) throw new Error(`Week ${week} was NOT applied: ${error.message}`);
            console.log(`  Saved: ${data} players updated in one transaction.`);
            players = await loadPlayers(args);
        } else {
            // Carry prices forward in memory so later weeks preview correctly
            const byId = new Map(changes.map(c => [c.player_id, c]));
            players = players.map(p => ({
                ...p,
                price: byId.get(p.id).new_price,
                team: byId.get(p.id).team || p.team
            }));
        }
        appliedNow++;
    }

    console.log(appliedNow
        ? `\n${args.dryRun ? "Would apply" : "Applied"} ${appliedNow} week(s).`
        : "\nNothing to update: no new completed weeks.");
}

if (require.main === module) {
    main().catch(err => {
        console.error("\nMarket update failed:", err.message);
        process.exit(1);
    });
}

module.exports = { parseArgs };
