# NFL-Stock-Exchange
A virtual stock market where users invest in NFL players based on their weekly performance.

**The NFL statistics are real. The stock prices are simulated.** Each week, real
player stats from [nflverse](https://github.com/nflverse/nflverse-data/releases/tag/stats_player)
are turned into price changes by a simple formula (see `lib/pricing.js`).

## Setup
```bash
npm install
# .env needs SUPABASE_URL, SUPABASE_SECRET_KEY and SESSION_SECRET
#   SESSION_SECRET: 32+ random characters, e.g. `openssl rand -hex 32`
npm start            # http://localhost:3000
```

## User accounts
- Sign up / log in with email and password (Supabase Auth). New accounts get **$10,000**.
- The server keeps a signed, HTTP-only session cookie (7 days) holding only the
  Supabase user id. Every trade, portfolio and history query uses that id;
  a user id sent by the browser is never trusted.
- `trade_player`, `finish_week` and `apply_market_update` can only be run with
  the server's secret key. Row Level Security limits normal users to reading
  their own rows.
- The original demo user (id 1) and its history are kept but have no login.

## Deploying to Render
- Build command `npm install`, start command `npm start`.
- Environment variables: `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `SESSION_SECRET`, `NODE_ENV=production`.
- Run SQL migrations 001-003 in Supabase first. Weekly market updates are run
  manually from your own computer (`npm run market:update`), never by the web app.

## Real NFL data
| What | Where it comes from |
|---|---|
| Weekly player stats | nflverse `stats_player_week_<season>.csv.gz` |
| Final scores (is the week finished?) | nflverse `nfldata/data/games.csv` |
| Official player ids (`gsis_id`) | nflverse `players.csv` |

Players are matched by official NFL id, not by name (`lib/matching.js`).

## Pricing (simulated)
1. Real stats become "performance points" with a formula per position (QB, RB, WR, TE).
2. Points are compared with a typical weekly score (par): QB 18, RB 12, WR 12, TE 9.
3. Price change = `(points - par) / par * 10%`, capped at **±10% per week**; prices never go below $1.
4. Bye week, injury or inactive (no stats): **price unchanged**. Stats are never invented.

## Weekly market update (manual)
```bash
npm run market:update -- --dry-run   # preview, saves nothing
npm run market:update                # apply every new COMPLETED week
```
- Only weeks where every game is final and in the stats file are applied.
- Each week is saved in one database transaction (`apply_market_update`).
- A week can never be applied twice.
- Never runs automatically, and is separate from the weekly portfolio reset.

## First-time activation
1. Supabase SQL Editor: run `sql/migrations/001_real_nfl_stats.sql`, `002_player_ids.sql`, then `003_user_accounts.sql`.
2. Optional: run `sql/tests/4_market_update_test_rollback.sql` (changes nothing), then `ROLLBACK;`.
3. `npm run market:update -- --dry-run`, then `npm run market:update`.

## Tests
```bash
npm test             # unit tests (no network, no database)
npm run test:live    # downloads real nflverse data, reads Supabase (never writes)
```
