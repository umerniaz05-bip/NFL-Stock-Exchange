
const searchInput = document.getElementById("player-search");
const positionFilter = document.getElementById("position-filter");
const teamFilter = document.getElementById("team-filter");
const sortFilter = document.getElementById("sort-filter");

const playerList = document.getElementById("player-list");
const playerCards = Array.from(
    document.querySelectorAll(".market-player")
);

const playerCount = document.getElementById("player-count");
const noPlayers = document.getElementById("no-players");

// Build the team dropdown from the loaded players
const teams = [...new Set(
    playerCards.map(card => card.dataset.team)
)].sort();

teams.forEach(team => {
    const option = document.createElement("option");
    option.value = team;
    option.textContent = team;
    teamFilter.appendChild(option);
});

// Apply search, filters, and sorting
function updateMarket() {
    const search = searchInput.value.trim().toLowerCase();
    const position = positionFilter.value;
    const team = teamFilter.value;
    const sort = sortFilter.value;

    const matchingPlayers = playerCards.filter(card => {
        const name = card.dataset.name.toLowerCase();

        const matchesSearch = name.includes(search);
        const matchesPosition =
            position === "all" ||
            card.dataset.position === position;

        const matchesTeam =
            team === "all" ||
            card.dataset.team === team;

        return matchesSearch && matchesPosition && matchesTeam;
    });

    matchingPlayers.sort((a, b) => {
        const priceA = Number(a.dataset.price);
        const priceB = Number(b.dataset.price);
        const changeA = Number(a.dataset.change);
        const changeB = Number(b.dataset.change);

        if (sort === "price-high") return priceB - priceA;
        if (sort === "price-low") return priceA - priceB;
        if (sort === "change-high") return changeB - changeA;
        if (sort === "change-low") return changeA - changeB;

        if (sort === "name") {
            return a.dataset.name.localeCompare(b.dataset.name);
        }

        return playerCards.indexOf(a) - playerCards.indexOf(b);
    });

    // Hide cards that don't match
    playerCards.forEach(card => {
        card.hidden = true;
    });

    // Show matching cards in the selected order
    matchingPlayers.forEach(card => {
        card.hidden = false;
        playerList.appendChild(card);
    });

    playerCount.textContent =
        `Showing ${matchingPlayers.length} of ${playerCards.length} players`;

    noPlayers.hidden = matchingPlayers.length !== 0;
}

searchInput.addEventListener("input", updateMarket);
positionFilter.addEventListener("change", updateMarket);
teamFilter.addEventListener("change", updateMarket);
sortFilter.addEventListener("change", updateMarket);

updateMarket();
