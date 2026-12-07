
const express = require("express");
const app = express();

app.set("view engine", "hbs");
app.use(express.static("public"));

const players = [
    { id: 1, name: "Lamar Jackson", team: "BAL", position: "QB", price: 87.40, change: 6.2 },
    { id: 2, name: "Ja'Marr Chase", team: "CIN", position: "WR", price: 74.10, change: 3.8 },
    { id: 3, name: "Patrick Mahomes", team: "KC", position: "QB", price: 93.20, change: -1.4 },
    { id: 4, name: "Bijan Robinson", team: "ATL", position: "RB", price: 69.75, change: 8.1 }
];

app.get("/", (req, res) => {
    const marketPlayers = players.map(player => ({
        ...player,
        priceText: player.price.toFixed(2),
        changeText: (player.change > 0 ? "+" : "") +
                    player.change.toFixed(1) + "%",
        positive: player.change >= 0
    }));

    res.render("home", {
        players: marketPlayers,
        balance: "10,000.00"
    });
});

app.listen(process.env.PORT || 3000, () => {
    console.log("NFL Stock Exchange server running");
});
