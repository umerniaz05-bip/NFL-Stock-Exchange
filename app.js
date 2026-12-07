
const path = require("path");
const express = require("express");
const hbs = require("hbs");
const supabase = require("./database");
const auth = require("./lib/auth");

const app = express();
const PORT = process.env.PORT || 3000;

// Express setup
app.set("view engine", "hbs");
hbs.registerPartials(path.join(__dirname, "views", "partials"));
app.use(express.static("public"));
app.use(express.urlencoded({ extended: true }));

// User accounts (see lib/auth.js)
app.set("trust proxy", 1);          // Render terminates HTTPS in front of the app
app.use(auth.sessionMiddleware());
app.use(auth.loadUser);
app.use(auth.router);
const requireLogin = auth.requireLogin;

// Format dollar amounts
function formatMoney(amount) {
    return Number(amount).toLocaleString("en-US", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
    });
}

// Format profit/loss with its sign first, e.g. +$7.60 or -$125.00
function formatSignedMoney(amount) {
    return (Number(amount) < 0 ? "-" : "+") + "$" +
        formatMoney(Math.abs(Number(amount)));
}

// Safely embed JSON inside a <script> tag
function safeJson(value) {
    return JSON.stringify(value)
        .replace(/</g, "\\u003c")
        .replace(/>/g, "\\u003e")
        .replace(/&/g, "\\u0026");
}

// True when a table hasn't been created yet (before the SQL migration runs)
function isMissingTable(error) {
    return error && (error.code === "PGRST205" || error.code === "42P01");
}

function formatDate(value) {
    return new Date(value).toLocaleDateString("en-US", {
        year: "numeric", month: "short", day: "numeric", timeZone: "UTC"
    });
}

// Latest real-stats market update (shown as "Source / last update")
async function getMarketInfo() {
    const { data, error } = await supabase
        .from("market_updates")
        .select("season, week, source, source_updated_at, applied_at")
        .order("season", { ascending: false })
        .order("week", { ascending: false })
        .limit(1);

    if (error) {
        if (!isMissingTable(error)) console.error("Market info error:", error.message);
        return null;
    }
    if (!data.length) return null;

    const u = data[0];
    return {
        season: u.season,
        week: u.week,
        source: u.source,
        sourceUpdated: u.source_updated_at ? formatDate(u.source_updated_at) : "unknown",
        applied: formatDate(u.applied_at)
    };
}

// One readable line of a player's real stats for a week
function statLine(position, s) {
    if (!s) return "";
    const rushing = `${s.carries} car, ${s.rushing_yards} rush yds, ${s.rushing_tds} TD`;
    const receiving = `${s.receptions}/${s.targets} rec, ${s.receiving_yards} yds, ${s.receiving_tds} TD`;

    if (position === "QB") {
        return `${s.completions}/${s.attempts}, ${s.passing_yards} pass yds, ` +
            `${s.passing_tds} TD, ${s.passing_interceptions} INT; ${rushing}`;
    }
    if (position === "RB") return `${rushing}; ${receiving}`;
    return receiving;
}

const STATUS_TEXT = {
    start: "Starting price",
    bye: "Bye week",
    no_stats: "No stats (injured, inactive or did not play)",
    unmatched: "Not matched to NFL data"
};

// Homepage - load players and balance from Supabase
app.get("/", async (req, res) => {
    try {
        const { data: players, error: playersError } = await supabase
            .from("players")
            .select("*")
            .order("id");

        // Logged-out visitors can browse the market; only users see a dashboard
        let user = null, userError = null, holdingsData = [], holdingsError = null;

        if (req.user) {
            ({ data: user, error: userError } = await supabase
                .from("users")
                .select("balance")
                .eq("id", req.user.id)
                .single());

            ({ data: holdingsData, error: holdingsError } = await supabase
                .from("holdings")
                .select("shares, players(price)")
                .eq("user_id", req.user.id));
        }


        
if (playersError || userError || holdingsError) {
    throw playersError || userError || holdingsError;
}

const investedValue = holdingsData.reduce((total, holding) => {
    return total +
        Number(holding.players.price) * holding.shares;
}, 0);

const portfolioValue = user ? Number(user.balance) + investedValue : 10000;
// Round to cents so floating-point noise doesn't show as a tiny loss
const weeklyProfit = Math.round((portfolioValue - 10000) * 100) / 100;
const weeklyReturn = (weeklyProfit / 10000) * 100;


        const marketPlayers = players.map(player => ({
            ...player,
            priceText: formatMoney(player.price),
            changeText:
                (Number(player.change_percent) >= 0 ? "+" : "") +
                Number(player.change_percent).toFixed(1) + "%",
            positive: Number(player.change_percent) >= 0
        }));

        let errorMessage = null;

        if (req.query.error === "notenough") {
            errorMessage = "You don't have enough money to buy those shares.";
        } else if (req.query.error === "invalid") {
            errorMessage = "Invalid purchase.";
        } else if (req.query.error === "failed") {
            errorMessage = "Unable to complete purchase.";
        }

        res.render("home", {
            marketInfo: await getMarketInfo(),
            players: marketPlayers,
            balance: user ? formatMoney(user.balance) : null,
            error: errorMessage,
            weeklyReturn: weeklyReturn.toFixed(2),
            weeklyProfit: formatMoney(weeklyProfit),
            returnPositive: weeklyProfit >= 0,
            weeklyLoss: formatMoney(Math.abs(weeklyProfit))

        });

    } catch (error) {
        console.error("Homepage error:", error.message);
        res.status(500).send("Unable to load market");
    }
});

// Buy shares
app.post("/buy/:id", requireLogin, async (req, res) => {
    const playerId = Number(req.params.id);
    const shares = Number(req.body?.shares);

    if (
        !Number.isSafeInteger(playerId) ||
        playerId < 1 ||
        !Number.isSafeInteger(shares) ||
        shares < 1 ||
        shares > 100000
    ) {
        return res.redirect("/?error=invalid");
    }

    try {
        // The user comes from the signed session, never from the form
        const { error } = await supabase.rpc("trade_player", {
            p_auth_user_id: req.user.authUserId,
            p_player_id: playerId,
            p_shares: shares,
            p_action: "buy"
        });

        if (error) {
            throw error;
        }

        res.redirect("/portfolio");

    } catch (error) {
        console.error("Buy error:", error.message);

        if (error.message.includes("Not enough money")) {
            return res.redirect("/?error=notenough");
        }

        res.redirect("/?error=failed");
    }
});

// Portfolio page - load saved investments from Supabase
app.get("/portfolio", requireLogin, async (req, res) => {
    try {
        const { data: user, error: userError } = await supabase
            .from("users")
            .select("balance")
            .eq("id", req.user.id)
            .single();

        const { data: holdingsData, error: holdingsError } = await supabase
            .from("holdings")
            .select("shares, player_id, players(id, name, team, position, price)")
            .eq("user_id", req.user.id);

        if (userError || holdingsError) {
            throw userError || holdingsError;
        }

        const holdings = holdingsData.map(holding => {
            const player = holding.players;

            return {
                id: player.id,
                name: player.name,
                team: player.team,
                position: player.position,
                shares: holding.shares,
                value: formatMoney(
                    Number(player.price) * holding.shares
                )
            };
        });

        const investedValue = holdingsData.reduce((total, holding) => {
            return total +
                Number(holding.players.price) * holding.shares;
        }, 0);

        const totalValue = Number(user.balance) + investedValue;
        // Round to cents so floating-point noise doesn't show as a tiny loss
        const profit = Math.round((totalValue - 10000) * 100) / 100;
        const returnPercent = (profit / 10000) * 100;

        let errorMessage = null;

        if (req.query.error === "notenough") {
            errorMessage = "You don't own enough shares to sell.";
        } else if (req.query.error === "invalid") {
            errorMessage = "Invalid sale.";
        } else if (req.query.error === "failed") {
            errorMessage = "Unable to complete sale.";
        }

        res.render("portfolio", {
            holdings,
            balance: formatMoney(user.balance),
            totalValue: formatMoney(totalValue),
            profit: formatSignedMoney(profit),
            returnPercent: returnPercent.toFixed(2),
            positive: profit >= 0,
            error: errorMessage
        });

    } catch (error) {
        console.error("Portfolio error:", error.message);
        res.status(500).send("Unable to load portfolio");
    }
});

// Sell shares
app.post("/sell/:id", requireLogin, async (req, res) => {
    const playerId = Number(req.params.id);
    const shares = Number(req.body?.shares);

    if (
        !Number.isSafeInteger(playerId) ||
        playerId < 1 ||
        !Number.isSafeInteger(shares) ||
        shares < 1 ||
        shares > 100000
    ) {
        return res.redirect("/portfolio?error=invalid");
    }

    try {
        // The user comes from the signed session, never from the form
        const { error } = await supabase.rpc("trade_player", {
            p_auth_user_id: req.user.authUserId,
            p_player_id: playerId,
            p_shares: shares,
            p_action: "sell"
        });

        if (error) {
            throw error;
        }

        res.redirect("/portfolio");

    } catch (error) {
        console.error("Sell error:", error.message);

        if (error.message.includes("Not enough shares")) {
            return res.redirect("/portfolio?error=notenough");
        }

        res.redirect("/portfolio?error=failed");
    }
});

// Start the server

app.get("/history", requireLogin, async (req, res) => {
    const { data, error } = await supabase
        .from("weekly_results")
        .select("*")
        .eq("user_id", req.user.id)
        .order("season", { ascending: false })
        .order("week_number", { ascending: false });

    if (error) {
        console.error("History error:", error.message);
        return res.status(500).send("Unable to load history");
    }

    const results = data.map(week => {
        const profit = Number(week.profit_loss);

        return {
            ...week,
            finalValue: formatMoney(week.final_value),
            profit: formatSignedMoney(profit),
            returnPercent: ((profit / 10000) * 100).toFixed(2),
            positive: profit >= 0
        };
    });

    const chartData = [...results].reverse().map(week => ({
    label: `Week ${week.week_number} - ${week.season}`,
    value: Number(week.final_value)
}));

res.render("history", {
    results,
    chartData: safeJson(chartData)
});
});

// Player detail page - real weekly stats and simulated price history
app.get("/player/:id", async (req, res) => {
    const playerId = Number(req.params.id);

    if (!Number.isSafeInteger(playerId) || playerId < 1) {
        return res.status(404).send("Player not found");
    }

    try {
        const { data: player, error: playerError } = await supabase
            .from("players")
            .select("id, name, team, position, price, change_percent")
            .eq("id", playerId)
            .maybeSingle();

        if (playerError) throw playerError;
        if (!player) return res.status(404).send("Player not found");

        const { data: history, error: historyError } = await supabase
            .from("price_history")
            .select("season, week, price, change_percent, status, points, stats")
            .eq("player_id", playerId)
            .order("season")
            .order("week");

        if (historyError && !isMissingTable(historyError)) throw historyError;

        const weeks = (history || []).map(h => {
            const change = Number(h.change_percent);
            return {
                label: h.week === 0 ? `Start - ${h.season}` : `Week ${h.week} - ${h.season}`,
                price: Number(h.price),
                priceText: formatMoney(h.price),
                changeText: (change >= 0 ? "+" : "") + change.toFixed(1) + "%",
                positive: change >= 0,
                points: h.points === null ? "-" : Number(h.points).toFixed(1),
                result: h.status === "played"
                    ? `vs ${h.stats.opponent_team}: ${statLine(player.position, h.stats)}`
                    : STATUS_TEXT[h.status] || h.status
            };
        });

        const change = Number(player.change_percent);

        res.render("player", {
            player,
            priceText: formatMoney(player.price),
            changeText: (change >= 0 ? "+" : "") + change.toFixed(1) + "%",
            positive: change >= 0,
            weeks: [...weeks].reverse(),          // newest first in the table
            chartData: safeJson(weeks.map(w => ({ label: w.label, value: w.price }))),
            marketInfo: await getMarketInfo()
        });

    } catch (error) {
        console.error("Player page error:", error.message);
        res.status(500).send("Unable to load player");
    }
});

// Start the server (skipped when tests load the app)
if (require.main === module) {
    app.listen(PORT, () => {
        console.log(`NFL Stock Exchange running on port ${PORT}`);
    });
}

module.exports = app;
