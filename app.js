
const express = require("express");
const supabase = require("./database");

const app = express();
const PORT = process.env.PORT || 3000;

// Express setup
app.set("view engine", "hbs");
app.use(express.static("public"));
app.use(express.urlencoded({ extended: true }));

// Demo user (we'll add separate accounts later)
const USER_ID = 1;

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

// Homepage - load players and balance from Supabase
app.get("/", async (req, res) => {
    try {
        const { data: players, error: playersError } = await supabase
            .from("players")
            .select("*")
            .order("id");

        const { data: user, error: userError } = await supabase
            .from("users")
            .select("balance")
            .eq("id", USER_ID)
            .single();


            const { data: holdingsData, error: holdingsError } = await supabase
                .from("holdings")
                .select("shares, players(price)")
                .eq("user_id", USER_ID);


        
if (playersError || userError || holdingsError) {
    throw playersError || userError || holdingsError;
}

const investedValue = holdingsData.reduce((total, holding) => {
    return total +
        Number(holding.players.price) * holding.shares;
}, 0);

const portfolioValue = Number(user.balance) + investedValue;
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
            players: marketPlayers,
            balance: formatMoney(user.balance),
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
app.post("/buy/:id", async (req, res) => {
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
        const { error } = await supabase.rpc("trade_player", {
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
app.get("/portfolio", async (req, res) => {
    try {
        const { data: user, error: userError } = await supabase
            .from("users")
            .select("balance")
            .eq("id", USER_ID)
            .single();

        const { data: holdingsData, error: holdingsError } = await supabase
            .from("holdings")
            .select("shares, player_id, players(id, name, team, position, price)")
            .eq("user_id", USER_ID);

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
app.post("/sell/:id", async (req, res) => {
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
        const { error } = await supabase.rpc("trade_player", {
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

app.get("/history", async (req, res) => {
    const { data, error } = await supabase
        .from("weekly_results")
        .select("*")
        .eq("user_id", USER_ID)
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
    chartData: JSON.stringify(chartData)
        .replace(/</g, "\\u003c")
        .replace(/>/g, "\\u003e")
        .replace(/&/g, "\\u0026")
});
});

app.listen(PORT, () => {
    console.log(`NFL Stock Exchange running on port ${PORT}`);
});
