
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
const pagination = document.getElementById("market-pagination");

const PAGE_SIZE = 20;
let currentPage = 1;

// Populate team dropdown
const teams = [...new Set(
    playerCards.map(card => card.dataset.team)
)].sort();

teams.forEach(team => {
    const option = document.createElement("option");
    option.value = team;
    option.textContent = team;
    teamFilter.appendChild(option);
});

function getMatchingPlayers() {
    const search = searchInput.value.trim().toLowerCase();
    const position = positionFilter.value;
    const team = teamFilter.value;
    const sort = sortFilter.value;

    const matches = playerCards.filter(card => {
        const matchesSearch =
            card.dataset.name.toLowerCase().includes(search);

        const matchesPosition =
            position === "all" ||
            card.dataset.position === position;

        const matchesTeam =
            team === "all" ||
            card.dataset.team === team;

        return matchesSearch && matchesPosition && matchesTeam;
    });

    matches.sort((a, b) => {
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

    return matches;
}

function addPageButton(label, page, disabled, active = false) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.disabled = disabled;

    if (active) {
        button.classList.add("active-page");
    }

    button.addEventListener("click", () => {
        currentPage = page;
        updateMarket();
    });

    pagination.appendChild(button);
}

function updateMarket() {
    const matches = getMatchingPlayers();
    const totalPages = Math.ceil(matches.length / PAGE_SIZE);

    currentPage = Math.max(
        1,
        Math.min(currentPage, totalPages || 1)
    );

    const start = (currentPage - 1) * PAGE_SIZE;
    const visiblePlayers = matches.slice(
        start,
        start + PAGE_SIZE
    );

    // Hide all cards, then display the current page
    playerCards.forEach(card => {
        card.hidden = true;
    });

    visiblePlayers.forEach(card => {
        card.hidden = false;
        playerList.appendChild(card);
    });

    const first = matches.length ? start + 1 : 0;
    const last = Math.min(start + PAGE_SIZE, matches.length);

    playerCount.textContent =
        `Showing ${first}-${last} of ${matches.length} matching players`;

    noPlayers.hidden = matches.length !== 0;

    // Rebuild pagination buttons
    pagination.innerHTML = "";

    if (totalPages <= 1) return;

    addPageButton("Previous", currentPage - 1, currentPage === 1);

    for (let page = 1; page <= totalPages; page++) {
        addPageButton(
            String(page),
            page,
            false,
            page === currentPage
        );
    }

    addPageButton(
        "Next",
        currentPage + 1,
        currentPage === totalPages
    );
}

// Search/filter changes return to first page
[searchInput, positionFilter, teamFilter, sortFilter].forEach(input => {
    input.addEventListener("input", () => {
        currentPage = 1;
        updateMarket();
    });
});

updateMarket();

