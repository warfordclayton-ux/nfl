# Anytime TD Board

A self-contained web tool that ranks the best anytime-touchdown bets by position
(WR / RB / TE), using real matchup and opportunity data. No build step, no
dependencies — a static page plus a tiny Cloudflare Pages `_worker.js` that proxies the data files.

## What it does

- **Auto-pulls active players by position** from the current-season nflverse roster (`status = ACT`), so trades and signings show up.
- Uses **this season's game logs** for per-game targets/carries (season blended with last 4 games) and TD rate.
- Uses **expected TDs per game** from ffverse ffopportunity as the red-zone role.
- Reads the weekly **injury report** (Out/Doubtful hidden, Questionable tagged Q).
- Builds a **defense TDs-allowed-by-position** table (regressed to league average) and each team's **next unplayed
  game** plus Vegas implied team total from the schedule.
- Reads **defensive scheme** from this season's FTN play charting joined to play-by-play: how often each
  defense blitzes, how often it plays light boxes (6 or fewer) against the run, and its red-zone TD rate allowed.
  Each player's own splits (target share vs blitz / no blitz; yards per carry vs light / loaded boxes) give a
  **scheme fit** multiplier. Coverage type (man/zone) isn't publicly charted, so it isn't used.
- Scores each player with a transparent model — `λ = base × opportunity × matchup × scheme fit ×
  team-total`, each factor = (player ÷ league avg)^weight, anytime prob = `1 − e^(−λ)`.
- Lists **every active WR / RB / TE** with a game left (top 15 first), with search and sort by TD odds,
  matchup or scheme fit, or **By game** (tap a game to list its players). Tap a player for a dropdown with his data,
  his last 3 games against this week's opponent, his last 5 games, the opposing defense's scheme and the full math.
- Tunable weight sliders; manual CSV override for any position or the defense table.

## Structure

```
.
├── index.html     # page layout and styles
├── build.js       # parses the nflverse CSVs into board rows, league averages and defense tables
├── scheme.js      # streams play-by-play (gzipped) + FTN charting into defense scheme profiles and player splits
├── app.js         # model, rendering, dropdowns, search and the live data pull
└── _worker.js     # /api/data?f=roster|stats|sched|inj|ep|ftn|pbp&season=YYYY -> streams the file (edge-cached 3h)
```

## Deploy (Cloudflare Pages)

1. Push this repo to GitHub (see below).
2. Cloudflare dashboard → **Pages → Create → Connect to Git** → pick this repo.
3. **Framework preset:** None · **Build command:** *(leave empty)* · **Build output
   directory:** `/`
4. Deploy. `_worker.js` at the root is picked up automatically (Pages advanced mode) and serves `/api/data`.

The worker only streams files (no parsing), so it stays well inside the free-plan CPU limit.
Opening `index.html` directly from disk shows sample data. That's expected.

## Data

Player, roster, schedule and stats data come from the
[nflverse](https://github.com/nflverse/nflverse-data) project. That data belongs to
its respective owners and is governed by their terms of use. This project just reads
the public release files.

## Known limitations

- Team totals fall back to the league average until Vegas lines post for a game.
- FTN charting runs about a week behind game logs; funnel is measured from pass vs rush yards allowed.
- Scheme data needs a browser that can unzip (DecompressionStream: Safari 16.4+, current Chrome). Older browsers keep scheme neutral.
- nflverse updates game logs overnight after games, so Sunday's numbers show up Monday morning.

## Holiday theme

From Dec 24 to Dec 26 (Eastern time) the board dresses up for Christmas on its own: snowfall (the ❄️ button turns it off),
lights under the header, a Christmas Day slate card with a kickoff countdown, Santa's list (nice list, stocking stuffers,
lump of coal), a gift-wrapped top pick and a celebration when a player scores while the page is open. Add `?xmas=1` to the
address to preview it any day, or `?xmas=0` to switch it off. It lives in the `xmas-js` script and the XMAS-START CSS block.

## Daily refresh

`.github/workflows/board-refresh.yml` runs `tools/seed/refresh.js` every morning (11:00 UTC). It runs the page's own builder
on free nflverse data and saves the result as the snapshot inside `index.html`, so a first visit opens on the current week
instead of waiting for the browser to rebuild. The weekly report card job (`report-card.yml`) is unchanged.

## Disclaimer

For research and entertainment only. No guarantee of accuracy. If you bet, bet
responsibly.
