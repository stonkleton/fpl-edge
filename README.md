# FPL Edge

> Published as a clean snapshot; the original repository contains personal keys and identifiers.

A Fantasy Premier League projection model and dashboard. It pulls the official FPL data plus results, team xG
and closing odds from football-data.co.uk, projects points for every player over the next gameweeks, and
suggests transfers, captains and chip timing. It has no build step, no framework and no dependencies: a
standard-library Python script downloads the data, and a static page (`index.html`, `model.js`, `app.js`)
does the rest in the browser.

The point of the project is the model, and the habit of measuring each of its constants. Every formula lives in
`model.js` with a comment saying where its constant was measured, and each measurement has a script in `data/`.

## The model in brief

- **Fixture xG.** The standard multiplicative model (Maher 1982, Dixon and Coles 1997): a team's expected goals
  are the league average times its attack rating times the opponent's defence rating, multiplied by a home factor
  for the home side and divided by it for the away side. The home factor is measured from football-data.co.uk
  results (pooled over three finished seasons plus this one), not assumed.
- **Team ratings** are expected goals only, no actual goals. They start from ratings fitted to the closing
  1X2 and over/under 2.5 prices of this season's matches, and are updated by this season's venue-adjusted xG at a
  prior weight of 20 games.
- **Betting-market blend.** For the coming gameweek only, the match-day prices are inverted into expected goals
  and each priced fixture's xG is half the model's and half the market's (adjustable).
- **Player rates.** A player's xG, xA and bonus rates scale with the opponent's defence and the venue. This
  season's rate is shrunk towards a **multi-season prior** pooled from three past seasons (weights 1, 0.75, 0.56;
  450+ minutes to count) and pulled towards the position average with 900 pseudo-minutes. Prior strength differs
  by stat (a defender's goal rate is shrunk about four times harder than a forward's).
- **Counts.** Goals and assists are Poisson counts, clean sheets and goals conceded come from one draw of the
  opponent's goals, and bonus is 0 to 3. The same components give the exact distribution of a week's points, so
  the app shows the standard deviation, P(10+) and P(blank) next to every expected-points figure.
- **Start chance and minutes** are recency-heavy (last three games, 20/30/50%), with each club capped at one
  goalkeeper and ten outfielders in the expected XI.
- **Squad value** is the discounted sum of the best weekly XIs, with the chip plan (Triple Captain, Bench Boost,
  Free Hit) solved inside the same valuation.

## Running it

You need Python 3 (standard library only) and a browser. Node.js is needed only for the backtest and test scripts.

1. Double-click `refresh.bat` (Windows), or run `python refresh.py` from a terminal in this folder.
2. The first time, it asks for your FPL team ID. Find it on fantasy.premierleague.com: click **Points**, then
   look at the web address, e.g. `fantasy.premierleague.com/entry/1234567/event/3` means your ID is `1234567`.
   It is saved in `config.json`, which is git-ignored, so you enter it once. Press Enter to skip it: everything
   except the My Team screens works without an ID.
3. It downloads the data, writes `data/fpl_data.js` and `data/fpl_data.json`, and (from `refresh.bat`) opens
   `index.html`. The first run fetches per-player history for the whole player pool and takes a few minutes;
   later runs are faster because finished seasons are cached in `data/cache/`.

No API keys or accounts are needed: the FPL API and football-data.co.uk are public. Refresh after a gameweek's
matches have finished and again shortly before the deadline for injury news and price changes.

```
python refresh.py --team 1234567   # set or change the team ID
python refresh.py --quick          # skip per-player history (faster, less accurate priors)
```

If the FPL API cannot be read, `refresh.py` writes nothing and the last good data file stays. If football-data.co.uk
cannot be read, the previous file's block is reused and the app says "stale".

## Data that is not included

The repository holds code only. These are generated or third-party and are git-ignored:

| Path | What it is |
|---|---|
| `config.json` | Your FPL team ID, written on first run |
| `data/fpl_data.js`, `data/fpl_data.json` | The generated dataset (about 6 MB each); rebuild with `refresh.py` |
| `data/cache/` | Cached football-data.co.uk results and the weekly upcoming-odds files |
| `data/fotmob_snapshot.json` | Optional: a local copy of past-season Fotmob statistics, read if present. Third-party data, not redistributed |

### What changes without the Fotmob snapshot

`refresh.py` downloads from the FPL API and football-data.co.uk only; it contains no Fotmob client and requests
nothing from Fotmob. A few past-season blocks the model can use are read from `data/fotmob_snapshot.json` when
that local file exists, and it is not part of this repository. Without it those blocks are empty, and the model
falls back as follows (the code reads every block only where present):

- **Players new to the league** (summer signings from abroad) no longer get a prior from their previous league's
  xG and xA. They fall to the position-and-price prior, with a small start-chance shift depending on whether FPL
  listed them last season. Start chances for such players are less informed until they have Premier League minutes.
- **Last season's team xG and xGC** are absent, so a club's pre-season starting point is FPL's own strength
  ratings (and a preset for promoted clubs is not used). Once this season's matches are priced by the market,
  the market-fitted ratings replace it, so the effect fades after the first gameweeks. The Teams screen's
  "last season" columns and the "start from last season's xG" option are empty or fall back to FPL strength.
- **Premier League non-penalty xG for past seasons** falls back to FPL's xG minus an estimate of penalties, and
  last season's penalties won fall back to the position average.
- **This season's penalties won, possession, cup and European fixtures** have no free source either way, so
  the player's penalty rate is its prior alone, and the midweek flags (E and C markers, the Midweek column) do not
  appear.
- The Database's Fotmob columns (xGOT, shots, big chances, ratings) and the per-match Fotmob table show nothing.
- `data/prior_value_test.js` measures the value of the other-league priors and has nothing to compare without them.

The core of the app is unaffected: fixture xG, team ratings, the market blend, FPL-based player rates, start
chances, transfers, captain, chips and the backtests all run from FPL and football-data.co.uk alone.

## Files

| File | What it is |
|---|---|
| `refresh.bat` | Windows launcher: runs `refresh.py`, then opens the dashboard |
| `refresh.py` | Downloads data from FPL and football-data.co.uk and writes `data/fpl_data.js` and `.json` |
| `index.html` | The dashboard shell and styles. Open it any time, it reads the last downloaded data |
| `model.js` | The projection model. Every formula the app uses lives here |
| `app.js` | The screens |
| `data/test_model.js` | Headless smoke test of the model (`node data/test_model.js`) |
| `data/backtest.js` | Fixture xG against the closing market, out of sample; part 2 sweeps the team prior weight over past seasons |
| `data/player_backtest.js` | Player-level backtest, see below |
| `data/ha_test.js`, `data/lookback_test.js`, `data/prior_k_test.js` | The studies behind the home factor, the three-season player prior and the per-stat prior multipliers |
| `data/prior_value_test.js` | What other-league priors were worth for new signings compared with the price-based prior (needs the snapshot) |
| `data/dc_test.js` | A historical study of defensive actions; it needs per-match Fotmob data and cannot be run from this repository |

The test and backtest scripts read `data/fpl_data.json`, so run `refresh.py` first.

## Backtests

- `node data/backtest.js` scores the fixture xG out of sample. For every finished match this season it rebuilds
  the model from what was known before that gameweek and compares its expected goals with the closing market's
  (market-average closing 1X2 and over/under 2.5 prices, inverted through Poisson), with the goals and xG that
  followed, and with a no-ratings baseline. Part 2 sweeps the team prior weight over past seasons with a
  goals-only version of the rating: the market start beat last season's at every prior weight.
- `node data/player_backtest.js` rebuilds the projections as they stood at each past deadline and scores them
  against the FPL points that followed: bias and RMSE per position and per component (minutes, goals, assists,
  clean sheets, defensive contribution, bonus), start-chance calibration, and captain and XI decisions. Options:
  `--gw N` for one week, `--set key=value[,key=value]` to override settings, `--const NAME.key=v` to overwrite
  model constants for sweeps, `--no-foreign-priors` to drop the other-league priors, `--dump file.json` to write
  every player-week. Players signed after a deadline are left out of that week. It grows by a week per refresh.
- `node data/ha_test.js` checks whether a club's home/away swing in one season predicts the next. Over five
  seasons it does not (correlation -0.12 pooled, +0.13 for attack only, both within noise), so the model has a
  league-wide home factor and no club-by-club one.
- `node data/lookback_test.js` predicts each of the last two seasons from the seasons before it: three seasons
  beat two beat one for xG, xA and bonus, and the pull towards the position average helps top attackers as much
  as anyone, because a player picked out for a high rate was on average a little lucky.
- `node data/prior_k_test.js` measures the per-stat prior multipliers.

## Layout

Everything about your squad lives on **My Team**, under four sub-tabs (this needs a team ID, or a squad typed in):

| Sub-tab | What it does |
|---|---|
| Lineup | Suggested XI, captain and bench next to your actual lineup, plus the squad table |
| Transfers | Best single and paired transfers, a box to test your own, and **Apply** buttons |
| Wildcard & Free Hit | Draft an optimal 15 within your budget, or see the best XI for each week |
| Planner | Eight-week fixture and points ticker, and the chip plan: which week to play each chip, with pins |

The other tabs are Prices, Database (every player, sortable), Teams (ratings, home and away xG, tickers) and
Settings (every model constant, with the measurement behind it).

**Apply** on a transfer, or **Use this draft** on a wildcard, makes the move inside the app only: the squad
becomes a manual squad, the Lineup and Planner update, the bank and hit cost are tracked, and you can undo. The
real transfers still have to be made on fantasy.premierleague.com.

**Bank and sell prices.** The bank comes from FPL. Sell prices use what you paid: the transfer that brought each
player in, or his GW1 price if you have held him since the start. A player bought in the app counts at the price
he was bought at. Settings lists every purchase price; type one only to correct it. Settings, **Overrides for
GWn**, corrects FPL's bank or free transfers for this gameweek only.

The quickest way to tinker is through the player popup. Click one of your own players and the popup lists the
best replacements, each with an Apply button, plus a search box to test anyone else.

## Wildcards and transfers made this week

FPL hides your picks and transfers for the current gameweek until its deadline, so a wildcard or transfers made
this week do not show up in the feed yet. On **My Team**, click **Edit manual squad**, press **Copy from FPL
feed**, change the players, set your bank and free transfers, tick **Wildcard active** if you played it, and
save. The app then uses that squad everywhere. Once the deadline has passed and you refresh, the app switches
back to the **FPL feed** by itself and says so.

## Chips

The Planner's **Chips** panel is not a separate calculation: the value of any squad includes the best week for
each chip you still hold, solved inside the same valuation the transfer, wildcard and cost-of-switching tools
use. Triple Captain adds the captain's points again in its week, Bench Boost the bench's, and a Free Hit swaps
the squad's XI that week for the best XI anyone could field within your budget (the "ceiling", computed once per
refresh for every week to the chip deadline). So a transfer suggestion is judged with its own chip plan, and a
squad that the Free Hit is planned around no longer has to cover that week. One chip per gameweek.

The model proposes the week; you overrule it with the pins (**model decides / save it / GWn**). "Save it" is
worth the best week beyond the eight-week horizon for your current squad, discounted at the chip-wait rate in
Settings (0.97 per week). The first-half chips expire after GW19 and the second set opens at GW20.

## Overriding the model for a player

Open any player and use the **Your overrides** box: tick **Lock** to keep him in every draft, tick **Exclude**
to keep him out of transfer and wildcard suggestions, or set a **start chance** or **minutes when starting**
when you know more than the numbers do. **Plays as** marks a player used in a different role from his FPL
listing, a defender at left wing for instance: his goal, assist and bonus priors are reset to the average for the
role he actually plays and count for only 300 minutes, so three games in the new role already outweigh the
prior; scoring still follows the listing. **History** says how much his past seasons count against this one for
the per-90 rates: *normal* is the usual 900 minutes, *fast* counts the prior as 300 minutes, *none* uses this
season's rates alone. Overrides are listed in Settings, where they can be cleared. Per club, the Teams screen's
**Start from** column lets you disagree with the market's starting rating: start from last season's xG, from this
season's xG alone, or from attack and defence ratings you type in.

## Reading a projection

Every player card and table row carries a thin **source bar**: orange is goals and assists, blue clean sheets,
green defensive contribution, purple bonus, grey appearance. A **HOT** badge means a small sample this season
(under 450 minutes) has lifted his attacking rate at least 20% above his prior. The popup's rates table shows how
much of each rate still comes from the prior.

Start chance and minutes belong to the manager and the squad, not the player, so the model reads the last three
games this season (weighted 20/30/50%, most recent heaviest) and lets last season count as a single game. A sub
appearance counts as not starting; a start hooked before the hour counts as 0.8 of a start.

Next to next week's EP the Database, the captain options and the popup show the **spread** of that projection:
**SD** is the standard deviation of the week's points and **P(10+)** the chance of a haul of ten or more. They
come from the exact distribution of the same components the EP is made of, not from history. One caveat: goals,
assists and clean sheets are treated as independent of each other, and a side that scores three concedes less
often, so the true spread is a little different. Captaincy doubles the SD, Triple Captain triples it.

The captain options also frame a pick against the **field's captain**, the player FPL reports as most captained:
a pick is **safe** when he is that player and a **differential** otherwise. **P(beats crowd)** is the exact
chance his points beat the field captain's, and **gain vs field** is the rough expected points gained on the
field, EP(choice) - EO x EP(field captain). FPL does not publish captaincy share or top-10k ownership, so the
field captain's overall ownership stands in for his effective ownership.

## Fixture xG, home advantage and the betting-market check

Team ratings are expected goals only, and they start from the betting market. Before every refresh the closing
1X2 and over/under 2.5 prices of each match played this season are inverted into expected goals and fitted to an
attack and defence rating per club; that is where each team's rating begins, and this season's xG
(football-data.co.uk's Opta figures) then overrides it at the rate set by the team prior weight (20 games by
default, so three matches are 13% ours and a full season 65%). The market has seen the squads, the transfers and
the managers, which last season's xG has not. The Teams screen shows the market's ratings next to the model's,
and Settings can switch back to last season's xG as the starting point.

For the coming gameweek only, the fixture xG also blends in the market's match-day prices. `refresh.py`
downloads football-data.co.uk's fixtures file (the current prices for the next round), and each priced fixture's
xG is half ours and half the market's (Settings: next week's fixtures, market weight, 0 to 1). The market knows
things our ratings cannot: team news, a rested first XI, a new manager; and the closing market beat the model
against the xG that followed (RMSE 0.82 vs 0.85, 30 matches). Later weeks stay on our ratings, because a price
quoted three weeks out carries none of that. The prices file is often empty until the morning of the first
match. The blend weight itself is not yet backtested: that needs a few weeks of these prices, which every
refresh caches under `data/cache`.

The home factor moves between seasons (1.03 in 2024/25, 1.12 in 2025/26), so Settings shows the per-season
values and lets you override it. This season's team ratings are venue-adjusted, so a side that has played an
extra home game is not flattered.

## Data sources and limits

- The official FPL API (`fantasy.premierleague.com/api`): players, fixtures, history, and your team's picks.
- football-data.co.uk: results, closing odds, team xG and upcoming-fixture prices. Please be considerate with
  how often you refresh.
- Fotmob: nothing is downloaded from it; only the optional local snapshot described above is read.

This project is not affiliated with the Premier League, the FPL game or any data provider, and the model is a
research tool, not betting or financial advice.
