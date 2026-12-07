# NFL Stock Exchange

## [Live Website](https://nfl-stock-exchange.onrender.com/) | [Demo Video](https://www.youtube.com/watch?v=iFxfEZxIfe0)

A virtual NFL stock market powered by real NFL player statistics.

---

NFL Stock Exchange is a full-stack web application where users can create accounts, receive **$10,000 in virtual cash**, buy and sell shares of NFL players, and track their portfolios.

Player stock prices change each week based on **real NFL performances**, combining football analytics with a simulated stock market so users can make investment decisions based on how players actually play.

The NFL statistics are real. The stock prices are simulated and have no real monetary value.

---

## Features

### User Accounts
- Create an account using email and password.
- Log in and log out securely.
- Every new user starts with **$10,000 in virtual money**.
- Each user has a separate portfolio that is saved in the database.

### NFL Player Market
- Browse **100 NFL players** from across the league.
- View current stock prices and weekly percentage changes.
- Search for players by name.
- Filter by position (QB, RB, WR, TE) and NFL team.
- Sort by price, biggest gainers, biggest losers, or player name.
- Browse players using pagination.

### Virtual Stock Trading
- Buy and sell shares of NFL players.
- Track cash balance, holdings, and portfolio value.
- Calculate profit/loss and percentage returns.
- Prevent purchases with insufficient funds and sales of shares users don't own.
- Save transactions and holdings in Supabase.

### Real NFL Statistics
- Retrieve actual weekly NFL player statistics from **[nflverse](https://github.com/nflverse/nflverse-data)**.
- Use passing, rushing, receiving, touchdown, and other performance statistics.
- Match player statistics to database records using official NFL player IDs.
- Handle bye weeks, inactive players, and missing data.
- Use only completed NFL weeks to update stock prices.

### Performance-Based Stock Pricing
NFL Stock Exchange uses a custom pricing algorithm to simulate changes in player stock values.

- Each position has a different performance-based scoring formula.
- Weekly performance is compared with an expected score for that position.
- Strong performances increase stock value; poor performances decrease it.
- Weekly price changes are limited to **±10%**.
- Player prices cannot fall below **$1**.

### Data Visualization
- Interactive player stock-price history charts using Chart.js.
- Weekly player performance statistics.
- Portfolio performance history.
- Historical stock prices stored in Supabase.

---

## Technologies Used

| Technology | Purpose |
|---|---|
| Node.js | Server-side JavaScript |
| Express.js | Backend routes and web server |
| Handlebars | Dynamic HTML templates |
| HTML, CSS, JavaScript | Frontend interface |
| Supabase PostgreSQL | Database and persistent storage |
| Supabase Auth | User authentication |
| Chart.js | Interactive data visualizations |
| nflverse | Real NFL player statistics |
| Git & GitHub | Version control |
| Render | Cloud deployment |

---

## How It Works

1. Users register and receive **$10,000** in virtual cash.
2. Users browse the NFL player stock market.
3. Users purchase shares of players they believe will perform well.
4. The application retrieves actual weekly statistics from nflverse.
5. The pricing algorithm calculates simulated stock-price changes based on performance.
6. The updated stock prices affect the value of users' holdings.
7. Users can sell shares, track returns, and review historical performance.

Market updates are currently run manually after the relevant NFL week's data becomes available.

---

## Installation and Setup

### Prerequisites
- [Node.js](https://nodejs.org/) 20 or later
- npm
- A [Supabase](https://supabase.com/) project

### 1. Clone the repository
```bash
git clone https://github.com/umerniaz05-bip/NFL-Stock-Exchange.git
cd NFL-Stock-Exchange
```

### 2. Install dependencies
```bash
npm install
```

### 3. Configure environment variables
Create a `.env` file in the project root:

```env
SUPABASE_URL=your_supabase_project_url
SUPABASE_SECRET_KEY=your_supabase_server_secret_key
SESSION_SECRET=your_random_session_secret
```

Generate a strong `SESSION_SECRET` (at least 32 characters) with:

```bash
openssl rand -hex 32
```

Never commit `.env` or expose secret keys in frontend code.

### 4. Set up the database
Run the SQL migrations in `sql/migrations/` in the Supabase SQL Editor, **in order**:

1. `001_real_nfl_stats.sql`
2. `002_player_ids.sql`
3. `003_user_accounts.sql`

### 5. Start the application
```bash
npm start
```

Then open **http://localhost:3000**.

### 6. Update NFL stock prices
Preview the changes without modifying the database:

```bash
npm run market:update -- --dry-run
```

Apply the latest eligible weekly updates:

```bash
npm run market:update
```

The application only applies **completed, previously unprocessed** weeks.

---

## Testing

The project includes automated tests for its main functionality, including:

- NFL player statistics processing and player matching.
- Performance-based pricing calculations.
- User authentication and portfolio separation.
- Stock trading and transaction validation.
- Weekly market updates.
- Chart data and page rendering.

Run application tests:

```bash
npm test
```

Run live NFL data integration tests:

```bash
npm run test:live
```

SQL rollback tests are also available in `sql/tests/` to validate database operations without permanently changing portfolio data.

---

## Project Structure

```text
NFL-Stock-Exchange/
├── app.js              # Express server and routes
├── database.js         # Supabase client
├── lib/                # Auth, pricing, player matching, nflverse data
├── scripts/            # Market update and player-matching commands
├── public/
│   ├── js/             # Market filters and Chart.js charts
│   └── style.css
├── views/
│   ├── partials/       # Shared header and data-source notice
│   └── *.hbs           # Page templates
├── sql/
│   ├── migrations/     # Database setup (run in order)
│   └── tests/          # Rollback-only SQL tests
├── test/               # Automated tests
├── package.json
└── README.md
```

---

## Demonstration Video

**Video coming soon.**

This section will contain a walkthrough demonstrating user registration, player searching, buying and selling shares, portfolio tracking, real NFL statistics, and stock-price history charts.

---

## Future Improvements

- Automatic weekly stock-price updates.
- More advanced player-performance prediction models.
- Portfolio leaderboards.
- Expanded player statistics and analytics.
- Additional trading features and market insights.

---

## Disclaimer

NFL Stock Exchange is an educational project and is **not affiliated with the NFL or its teams**. Player statistics are sourced from [nflverse](https://github.com/nflverse/nflverse-data). All stock prices, transactions, profits, and balances are simulated and do not represent real financial assets.

---

**Developed as a full-stack web development final project.**
