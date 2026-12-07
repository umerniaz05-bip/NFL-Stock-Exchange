
const express = require("express");
const app = express();
const supabase = require("./database");

app.set("view engine", "hbs");
app.use(express.static("public"));
app.use(express.urlencoded({ extended: true }));

const players = [
    { id: 1, name: "Lamar Jackson", team: "BAL", position: "QB", price: 87.40, change: 6.2 },
    { id: 2, name: "Ja'Marr Chase", team: "CIN", position: "WR", price: 74.10, change: 3.8 },
    { id: 3, name: "Patrick Mahomes", team: "KC", position: "QB", price: 93.20, change: -1.4 },
    { id: 4, name: "Bijan Robinson", team: "ATL", position: "RB", price: 69.75, change: 8.1 }
];


app.get("/", async (req, res) => {
    const { data, error } = await supabase
        .from("players")
        .select("*")
        .order("id");

    if (error) {
        console.error(error.message);
        return res.status(500).send("Unable to load players");
    }

    const marketPlayers = data.map(player => ({
        ...player,
        priceText: Number(player.price).toFixed(2),
        changeText: (Number(player.change_percent) > 0 ? "+" : "") +
                    Number(player.change_percent).toFixed(1) + "%",
        positive: Number(player.change_percent) >= 0
    }));

   


    res.render("home", {
        players: marketPlayers,
        balance: balance.toLocaleString("en-US", {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2
        }),
        error: req.query.error === "notenough"
            ? "You don't have enough money to buy those shares."
            : null
    });
});

let balance = 10000;
const portfolio = [];


app.post("/buy/:id", (req, res) => {
    const player = players.find(p => p.id === Number(req.params.id));
    const shares = Number(req.body.shares);

    if (!player || !Number.isSafeInteger(shares) || shares <= 0) {
        return res.status(400).send("Invalid purchase");
    }

    const cost = Math.round(player.price * 100) * shares / 100;

    if (cost > balance) {
        return res.redirect("/?error=notenough");
    }

    balance = Math.round((balance - cost) * 100) / 100;

    const holding = portfolio.find(p => p.playerId === player.id);

    if (holding) {
        holding.shares += shares;
    } else {
        portfolio.push({ playerId: player.id, shares });
    }

    res.redirect("/");
});



app.get("/portfolio", (req, res) => {
    const holdings = portfolio.map(holding => {
        const player = players.find(p => p.id === holding.playerId);

        return {
            ...player,
            shares: holding.shares,
            value: (player.price * holding.shares).toFixed(2)
        };
    });

    const investmentsValue = holdings.reduce(
        (total, holding) => total + Number(holding.value),
        0
    );

    const totalValue = balance + investmentsValue;

    res.render("portfolio", {
        holdings,
        balance: balance.toLocaleString("en-US", {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2
        }),
        totalValue: totalValue.toLocaleString("en-US", {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2
        })
    });
});



app.post("/sell/:id", (req, res) => {
    const player = players.find(p => p.id === Number(req.params.id));
    const shares = Number(req.body.shares);

    if (!player || !Number.isSafeInteger(shares) || shares <= 0) {
        return res.status(400).send("Invalid sale");
    }

    const holding = portfolio.find(p => p.playerId === player.id);

    if (!holding || holding.shares < shares) {
        return res.status(400).send("Not enough shares to sell");
    }

    const saleAmount = Math.round(player.price * 100) * shares / 100;

    balance = Math.round((balance + saleAmount) * 100) / 100;
    holding.shares -= shares;

    if (holding.shares === 0) {
        const index = portfolio.indexOf(holding);
        portfolio.splice(index, 1);
    }

    res.redirect("/portfolio");
});

   

app.listen(process.env.PORT || 3000, () => {
    console.log("NFL Stock Exchange server running");
});
