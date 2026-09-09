# Anytime TD Board

A self-contained web tool that ranks the best anytime-touchdown bets by position
(WR / RB / TE), using real matchup and opportunity data. No build step, no
dependencies — a static page plus one Cloudflare Pages Function.

## What it does

- **Auto-pulls active players by position** from nflverse rosters (`status = ACT`).
- Uses prior-season **game logs** for each player's per-game targets/carries and TD rate.
- Builds a **defense TDs-allowed-by-position** table and each team's **current-week
  opponent** from the schedule.
- Scores each player with a transparent model — `λ = base × opportunity × matchup ×
  team-total`, anytime prob = `1 − e^(−λ)` — and shows a clean **Board** (names +
  matchup grade + tier) with a **Values** view for the full math.
- Tunable weight sliders; manual CSV override for any position or the defense table.

## Structure

```
.
├── index.html                 # the whole front end
└── functions/
    └── api/
        └── players.js         # Cloudflare Pages Function: fetches nflverse, returns CSVs
```

## Deploy (Cloudflare Pages)

1. Push this repo to GitHub (see below).
2. Cloudflare dashboard → **Pages → Create → Connect to Git** → pick this repo.
3. **Framework preset:** None · **Build command:** *(leave empty)* · **Build output
   directory:** `/`
4. Deploy. The `functions/` folder is auto-detected and served at `/api/players`.

Opening `index.html` directly from disk shows sample data (the function only runs on
Pages). That's expected.

## Data

Player, roster, schedule and stats data come from the
[nflverse](https://github.com/nflverse/nflverse-data) project. That data belongs to
its respective owners and is governed by their terms of use. This project just reads
the public release files.

## Known limitations

- Red-zone targets/carries are **estimated** from total volume (nflverse's basic stats
  file has no RZ splits — those live in play-by-play).
- Team totals default to 23 until Vegas lines post for the week.
- Defense "funnel"/scheme is neutral by default; only TDs-allowed is measured.

## Disclaimer

For research and entertainment only. No guarantee of accuracy. If you bet, bet
responsibly.
