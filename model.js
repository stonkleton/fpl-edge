/* FPL Edge - projection model (pure logic, no DOM)
 * Everything here is deliberately transparent: every number the app shows can be traced
 * back to a formula in this file. Settings (sliders) are passed in as S.
 */
(function (global) {
  'use strict';

  const DEFAULT_SETTINGS = {
    horizon: 5,            // gameweeks to plan over
    discount: 0.92,        // weight of each further-away GW (uncertainty)
    homeAdv: null,         // home team attack multiplier (away team divided by it): null = measured from football-data.co.uk results, see measureHomeAdv
    priorGames: 20,        // a team's starting strength counts like this many games against this season's xG (backtested 2026-09-11: with a market start, 20-40 beats 10 over four past seasons; see data/backtest.js)
    xgWeight: 1.0,         // team strength: weight on xG (rest on actual goals); 1 = expected goals only
    teamPrior: 'market',   // where a team's starting strength comes from: 'market' = fitted to the closing odds of this season's matches so far (see marketRatings), 'lastSeason' = last season's xG with the bottom three for promoted clubs
    marketFixtureWeight: 0.5, // next gameweek only: fixture xG = (1 - w) * our ratings + w * the match-day betting market's expected goals (D.fd.upcoming, inverted by marketLambdas; see buildFixtures). Team news and what else the market knows; the closing market beat the model on RMSE against xG (0.82 vs 0.85, 30 matches, data/backtest.js). The weight itself is unmeasured until a few weeks of these prices are cached
    lookbackSeasons: 3,    // a player's prior pools this many past seasons (1-3), each further back weighted by olderSeasonWeight again
    olderSeasonWeight: 0.75,// weight of each season further back, relative to the one before it (measured: flat between 0.5 and 1, data/lookback_test.js)
    priorShrinkMins: 900,  // the pooled prior is pulled towards the position's average per-90 rate with this many pseudo-minutes (measured optimum ~900; helps top attackers too)
    injuryHistoryWeight: 0.3, // 0 = start chance judged only on games he was fit for; 1 = every missed game counts against him
    priorMins: 900,        // per-90 rates: a Premier League prior counts like this many minutes
    priorMinsForeign: 450, // per-90 rates: a prior from another league counts like this many minutes
    defGoalPriorMult: 4,   // defenders' goal rate: prior counts this many times more (measured ~4+; one tap-in is a season of xG)
    leagueFactorScale: 1.0,// multiply all other-league discount factors (1 = as listed)
    startPriorGames: 1,    // start probability: last-season prior counts like this many games (1 = recent games dominate; a benching or a new starter shows up within a game or two)
    v2: true,              // settings-format marker for one-off migrations in the app
    p60Factor: 0.92,       // P(plays 60+ | starts)
    subMins: 20,           // expected minutes for a sub appearance
    benchWeight: 0.1,      // squad value: a bench point counts this fraction of a starter's point (auto-subs, Bench Boost option)
    bonusWeight: 1.0,
    defconWeight: 1.0,
    dcPossExponent: 0.2,   // defensive actions scale with (opponent's share of possession vs usual)^this; measured ~0.2
    minsOverride: {},      // element id -> minutes when starting, replacing the minutes model
    penPerTeamSeason: null,// penalties awarded per team per season, one rate for everyone (null = measure from last season)
    penConversion: 0.78,   // P(penalty scored): goal for the taker, FPL assist for the player who won it
    priorMinsPens: 2000,   // penalties won are rare: prior counts like this many minutes
    goalCalib: null,       // xG -> goals multiplier (null = measure from last season)
    assistCalib: null,     // xA -> FPL assists multiplier excl. penalties won (null = measure)
    purchase: {},          // element id -> purchase price (in £m, e.g. 5.5) for sell price
    ftOverride: null,
    bankOverride: null,
    excluded: {},          // element id -> true: never suggested as a transfer / draft target
    locked: {},            // element id -> true: never sold by suggestions; every draft must include him
    startOverride: {},     // element id -> start chance in % (0-100) replacing the minutes model
    clubStartCap: true,    // only eleven start: per club the keepers' start chances (times availability) sum to at most 1 and the outfielders' to at most 10, excess scaled away (see capClubStarts; no slider, the app need not know)
    clubStartCapMode: 'logit', // how the excess goes: 'logit' = one shift on the log-odds scale (order kept, nobody zeroed); 'unc' = in proportion to each player's uncertainty q(1-q); 'prop' = one factor for everyone (measured 2026-09-11, see capClubStarts)
    squadSource: 'fpl',    // 'fpl' (picks + visible transfers) or 'manual' (entered in the app)
    manualSquad: null,     // { ids: [15 element ids], bank: £m, ft: n, wc: bool }
    posOverride: {},       // element id -> position he actually plays (1-4); resets his attacking prior to that role's average. His own listing means "new role": same reset, same average
    oopPriorMins: 300,     // an out-of-position prior counts like this many minutes, so this season's numbers take over within a few games; also the 'fast' history dial
    priorWeightOverride: {}, // element id -> 'fast' (his own prior counts oopPriorMins) or 'none' (this season's per-90 rates only); absent = normal. Start chance and minutes are untouched
    chipPlan: { tc: 'auto', bb: 'auto', fh: 'auto' }, // per chip: 'auto' = model picks the week, 'save' = keep it, or a gameweek number to pin it
    chipWaitDiscount: 0.97,// the value of saving a chip for a week beyond the horizon is discounted at this rate per week (injury, rotation, form drift), not at the planning discount
    teamOverride: {},      // team id -> { src: 'market' | 'lastSeason' | 'thisSeason' | 'custom', att, def }: your own starting point for one club (att/def relative to average, 1 = average)
  };

  const FORMATIONS = [[3, 4, 3], [3, 5, 2], [4, 3, 3], [4, 4, 2], [4, 5, 1], [5, 3, 2], [5, 4, 1], [5, 2, 3]];
  const POS = { 1: 'GKP', 2: 'DEF', 3: 'MID', 4: 'FWD' };
  const DEFCON_THRESHOLD = { 1: 999, 2: 10, 3: 12, 4: 12 };
  // Prior strength by stat, as multiples of priorMins / priorMinsForeign. Measured 2026-09-04
  // (data/prior_k_test.js) from game-to-game noise this season against the spread between last season's
  // regulars: a defender's goal rate hardly differs between players but swings wildly match to match, so
  // it needs a far heavier prior than a forward's; bonus is similar; defensive actions are the opposite,
  // a stable trait that this season's own data should take over within a few games.
  const PRIOR_K_MULT = {
    xg90: { 1: 1, 2: null, 3: 1, 4: 1 },   // DEF comes from S.defGoalPriorMult
    xa90: { 1: 1, 2: 1.5, 3: 1, 4: 1 },
    bonus90: 3.5, dc90: 0.4, saves90: 1, yc90: 1,
  };

  // position priors (per 90) used when a player has no usable history anywhere
  const POS_PRIOR = {
    xg90: { 1: 0.0, 2: 0.05, 3: 0.15, 4: 0.35 },
    xa90: { 1: 0.01, 2: 0.06, 3: 0.15, 4: 0.12 },
    bonus90: { 1: 0.15, 2: 0.2, 3: 0.25, 4: 0.3 },
    saves90: { 1: 2.8, 2: 0, 3: 0, 4: 0 },
    dc90: { 1: 0, 2: 8.0, 3: 6.0, 4: 3.0 },
    yc90: { 1: 0.05, 2: 0.15, 3: 0.12, 4: 0.1 },
    pen90: { 1: 0, 2: 0.008, 3: 0.025, 4: 0.035 },
  };
  // Start chance of a player on the position & price prior (no Premier League history worth 450 minutes, no
  // other-league prior): the price line, then a shift by whether FPL has a row for him last season. A row means he was
  // on a Premier League club's books and still played under 450 minutes, a backup or academy player; no row means he is
  // new to the league (a signing, a promoted club's player, a first registration). Price cannot tell these apart: at
  // £4.0 this season's summer signings started 31% of GW1-3 and the backups and academy players 0%. Fitted 2026-12-05
  // on GW1-3 of 2026/27 with the September other-league priors removed (data/prior_value_test.js --fit; --baseline for
  // before/after), objective the start Brier plus points MSE of every player-week on this prior: 'known' -0.10 is the
  // best in both halves of the players (split by id); 'new' is flat from 0 to +0.05 (best +0.03, by 0.0001 Brier) and
  // +0.05 is the largest that leaves the backups no worse on bias, RMSE and Brier. Before -> after, GW1-3: 209
  // signings points bias -0.227 -> -0.209, RMSE 1.995 -> 1.988, start Brier 0.1147 -> 0.1144; 124 backups/academy
  // +0.229 -> +0.205, 0.765 -> 0.764, 0.0269 -> 0.0267; GW4-6 Brier 0.0609 -> 0.0602 on this prior. Small: what is
  // left on new signings is the prior not knowing which of them will start, not its level. Added to the price line
  // after its clamps, to pStart and pApp both (at GW1 the appearance gap, 0.10 either way, was the larger one).
  const GENERIC_START_SHIFT = { new: 0.05, known: -0.10 };

  // youth competitions (Premier League 2, U17-U23 tournaments, UEFA Youth League): never used as a prior, see buildPlayers
  const youthComp = pr => /premier league 2\b|\bu-?(1[7-9]|2[0-3])\b|youth league/i.test((pr && pr.tournament) || '');

  // How much of a player's attacking output in another competition carries over to the PL.
  // Keyed by Fotmob tournament id, with a name fallback. Tunable via leagueFactorScale.
  const LEAGUE_FACTORS = {
    47: 1.0, 87: 0.92, 54: 0.90, 55: 0.92, 53: 0.88, 42: 1.0, 73: 0.88, 48: 0.72, 57: 0.75, 61: 0.78,
    64: 0.70, 40: 0.75, 71: 0.72, 130: 0.65, 268: 0.75, 112: 0.70, 78: 0.85,
  };
  const LEAGUE_NAME_FACTORS = [
    ['premier league', 1.0], ['laliga', 0.92], ['la liga', 0.92], ['bundesliga', 0.90], ['serie a', 0.92],
    ['ligue 1', 0.88], ['champions league', 1.0], ['europa league', 0.88], ['championship', 0.72],
    ['eredivisie', 0.75], ['primeira', 0.78], ['liga portugal', 0.78], ['scottish', 0.70], ['premiership', 0.70],
    ['pro league', 0.75], ['super lig', 0.72], ['süper lig', 0.72], ['mls', 0.65], ['brasileir', 0.75],
    ['argentin', 0.70], ['club world cup', 0.85], ['league one', 0.6], ['2. bundesliga', 0.65], ['serie b', 0.65],
    ['segunda', 0.65], ['ligue 2', 0.65],
  ];
  function leagueFactor(prior) {
    if (!prior) return 0.7;
    if (LEAGUE_FACTORS[prior.tid] != null) return LEAGUE_FACTORS[prior.tid];
    const n = String(prior.tournament || '').toLowerCase();
    for (const [k, v] of LEAGUE_NAME_FACTORS) if (n.includes(k)) return v;
    return 0.72;
  }

  // ---------------------------------------------------------------- maths
  function poissonProbs(lam, kmax) {
    const out = [];
    let p = Math.exp(-lam);
    for (let k = 0; k <= kmax; k++) { out.push(p); p *= lam / (k + 1); }
    return out;
  }
  function expectedHalfFloor(lam) { // E[floor(X/2)] for X ~ Poisson(lam)
    const pr = poissonProbs(lam, 14);
    let e = 0;
    for (let k = 0; k < pr.length; k++) e += pr[k] * Math.floor(k / 2);
    return e;
  }
  // E[floor(X/k)] for X ~ Poisson(lam): FPL's "1 point per k events" scoring (saves per 3, goals conceded per 2).
  // Strictly below lam/k by Jensen: at lam = 3, k = 3 it is 0.665, not 1. Truncated where the Poisson tail is < 1e-12.
  function expFloorDiv(lam, k) {
    if (!(lam > 0) || !(k > 0)) return 0;
    const kmax = Math.ceil(lam + 8 * Math.sqrt(lam + 1) + 8);
    const pr = poissonProbs(lam, kmax);
    let e = 0;
    for (let n = k; n < pr.length; n++) e += pr[n] * Math.floor(n / k);
    return e;
  }
  function poissonTail(thr, lam) { // P(X >= thr)
    if (thr <= 0) return 1;
    const pr = poissonProbs(lam, thr - 1);
    let c = 0;
    for (const p of pr) c += p;
    return Math.max(0, 1 - c);
  }
  function clamp(x, a, b) { return Math.max(a, Math.min(b, x)); }
  function mean(arr) { return arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0; }
  function median(arr) {
    if (!arr.length) return 0;
    const s = [...arr].sort((a, b) => a - b);
    const m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }

  // ---------------------------------------------------------------- points distribution (roadmap item 4, 2026-09-11)
  // The exact distribution of one gameweek's points, built from the same parameters the projection uses (p.dist[gw],
  // one entry per fixture) so its mean equals ep[gw] to rounding. No sampling: every component is an integer-point
  // PMF and they are convolved. Per fixture the appearance is a three-way branch, did not play / played under an
  // hour / played 60+ (probabilities 1 - pPlay, pPlay - p60, p60, worth 0 / 1 / 2 points), and everything else is
  // built conditional on the branch and then mixed:
  //   - goals, assists, bonus and cards are per-minute rates, so their unconditional means are split between the two
  //     playing branches in proportion to the minutes played in each (fHour, computed in buildPlayers); goals and
  //     assists are Poisson capped at 8 with the tail on the cap (under 1e-8 at any realistic rate), a card is
  //     Bernoulli, bonus is 0/1/2/3 (see pmfBonus);
  //   - clean sheet and the goals-conceded deduction exist only in the hour-plus branch and come from ONE draw of
  //     goals against (a clean sheet is the zero of the same Poisson, floor(GC/2) is taken off keepers and defenders);
  //   - saves (floor(S/3)) and the defensive-contribution threshold apply whenever he plays, as in the projection.
  // Goals, assists and goals against are treated as independent of each other: a side that scores three concedes
  // less often, so the true spread is a little different, the mean is not. A double gameweek convolves its fixtures.
  // A PMF is { off, p }: p[i] is the probability of off + i points.
  const PMF_ONE = { off: 0, p: [1] };
  function pmfTrim(x) { // drop empty ends (mass below 1e-12), keeping the offset right
    let lo = 0, hi = x.p.length - 1;
    while (lo < hi && x.p[lo] < 1e-12) lo++;
    while (hi > lo && x.p[hi] < 1e-12) hi--;
    return lo === 0 && hi === x.p.length - 1 ? x : { off: x.off + lo, p: x.p.slice(lo, hi + 1) };
  }
  function pmfConv(a, b) {
    if (b.p.length === 1) return { off: a.off + b.off, p: a.p.slice() };
    const out = new Array(a.p.length + b.p.length - 1).fill(0);
    for (let i = 0; i < a.p.length; i++) { const ai = a.p[i]; if (ai === 0) continue; for (let j = 0; j < b.p.length; j++) out[i + j] += ai * b.p[j]; }
    return pmfTrim({ off: a.off + b.off, p: out });
  }
  function pmfCount(lam, kmax, pts) { // Poisson(lam) events worth pts each, tail mass on kmax
    if (!(lam > 0) || pts === 0) return PMF_ONE;
    const pr = poissonProbs(lam, kmax);
    let s = 0; for (const v of pr) s += v; pr[kmax] += Math.max(0, 1 - s);
    const p = new Array(kmax * pts + 1).fill(0);
    pr.forEach((v, k) => { p[k * pts] = v; });
    return { off: 0, p };
  }
  function pmfBern(prob, pts) { // 0 or pts
    const q = clamp(prob, 0, 1);
    if (pts === 0 || q === 0) return PMF_ONE;
    const p = new Array(Math.abs(pts) + 1).fill(0);
    if (pts > 0) { p[0] = 1 - q; p[pts] = q; return { off: 0, p }; }
    p[0] = q; p[-pts] = 1 - q; return { off: pts, p };
  }
  // bonus 0/1/2/3: a fixed shape P(1):P(2):P(3) = 3:2:2 (roughly how the bonus a regular collects splits between
  // thirds, seconds and firsts) scaled so the mean is mu, with P(0) taking the rest; that works up to mu = 13/7.
  // Above it P(0) is zero, 1s and 2s keep the 3:2 shape and the 3s take the remainder, still at mean mu; 3 is the cap
  function pmfBonus(mu) {
    if (!(mu > 0)) return PMF_ONE;
    if (mu >= 3) return { off: 0, p: [0, 0, 0, 1] };
    if (mu <= 13 / 7) { const q = mu / 13; return { off: 0, p: [1 - 7 * q, 3 * q, 2 * q, 2 * q] }; }
    const t = (3 - mu) / 8; return { off: 0, p: [0, 3 * t, 2 * t, 1 - 5 * t] };
  }
  // goals against in the hour-plus branch: zero pays the clean sheet, k >= 1 costs floor(k/2) to keepers and defenders.
  // Carried far enough that the tail is below 1e-12 (expectedHalfFloor stops at 14, a difference of under 1e-6 points)
  function pmfDefence(lamAg, csPts, gcDed) {
    if (csPts === 0 && !gcDed) return PMF_ONE;
    const lam = Math.max(0, lamAg), kmax = Math.max(14, Math.ceil(lam + 8 * Math.sqrt(lam + 1) + 8));
    const pr = poissonProbs(lam, kmax);
    const lo = gcDed ? -Math.floor(kmax / 2) : 0, p = new Array(Math.max(csPts, 0) - lo + 1).fill(0);
    pr.forEach((v, k) => { p[(k === 0 ? csPts : gcDed ? -Math.floor(k / 2) : 0) - lo] += v; });
    return pmfTrim({ off: lo, p });
  }
  // floor(S / k) for S ~ Poisson(lam), truncated exactly as expFloorDiv is (the tail beyond it counts as zero there too)
  function pmfFloorDiv(lam, k) {
    if (!(lam > 0)) return PMF_ONE;
    const kmax = Math.ceil(lam + 8 * Math.sqrt(lam + 1) + 8);
    const pr = poissonProbs(lam, kmax);
    const p = new Array(Math.floor(kmax / k) + 1).fill(0);
    let s = 0;
    pr.forEach((v, n) => { p[Math.floor(n / k)] += v; s += v; });
    p[0] += Math.max(0, 1 - s);
    return pmfTrim({ off: 0, p });
  }
  function pmfMix(parts) { // [{ w, pmf }] with the weights summing to one
    let lo = Infinity, hi = -Infinity;
    parts.forEach(x => { if (x.w > 0) { lo = Math.min(lo, x.pmf.off); hi = Math.max(hi, x.pmf.off + x.pmf.p.length - 1); } });
    if (!(lo <= hi)) return PMF_ONE;
    const p = new Array(hi - lo + 1).fill(0);
    parts.forEach(x => { if (x.w > 0) x.pmf.p.forEach((v, i) => { p[x.pmf.off + i - lo] += x.w * v; }); });
    return pmfTrim({ off: lo, p });
  }
  function pmfSummary(pmf) {
    let mean = 0, m2 = 0, p10 = 0, p2 = 0;
    pmf.p.forEach((v, i) => { const x = pmf.off + i; mean += v * x; m2 += v * x * x; if (x >= 10) p10 += v; if (x <= 2) p2 += v; });
    return { mean, sd: Math.sqrt(Math.max(0, m2 - mean * mean)), p10, p2, pmf };
  }
  function fixturePmf(d, K) { // one fixture's points from its p.dist entry and the position's point values
    const pNone = Math.max(0, 1 - d.pHour - d.pUnder);
    const branch = (pBr, share, hour) => {
      if (!(pBr > 0)) return null;
      let x = { off: hour ? 2 : 1, p: [1] }; // appearance
      x = pmfConv(x, pmfCount(d.goals * share / pBr, 8, K.goal));
      x = pmfConv(x, pmfCount(d.assists * share / pBr, 8, K.assist));
      if (hour) x = pmfConv(x, pmfDefence(d.lamAg, K.cs, K.gcDed));
      if (d.lamSaves > 0) x = pmfConv(x, pmfFloorDiv(d.lamSaves, 3));
      if (d.pDC > 0 && K.dc > 0) x = pmfConv(x, pmfBern(d.pDC, K.dc));
      x = pmfConv(x, pmfBonus(d.bonus * share / pBr));
      x = pmfConv(x, pmfBern(d.yc * share / pBr, -1));
      return x;
    };
    return pmfMix([{ w: d.pHour, pmf: branch(d.pHour, d.fHour, true) }, { w: d.pUnder, pmf: branch(d.pUnder, 1 - d.fHour, false) }, { w: pNone, pmf: PMF_ONE }]);
  }
  // { mean, sd, p10 = P(10+ points), p2 = P(2 or fewer), pmf } for a player's gameweek; cached on the player per build
  function pointsDist(p, gw) {
    const cache = p.distCache || (p.distCache = {});
    if (cache[gw]) return cache[gw];
    let pmf = PMF_ONE;
    ((p.dist && p.dist[gw]) || []).forEach(d => { pmf = pmfConv(pmf, fixturePmf(d, p.distPts)); });
    return (cache[gw] = pmfSummary(pmf));
  }
  // the same for k times his points: captain (2) or Triple Captain (3). Mean and SD scale by k; P(10+) and P(2 or
  // fewer) are read off the scaled distribution, so a captain reaches 10 with 5 of his own
  function pointsDistScaled(p, gw, k) {
    const d = pointsDist(p, gw);
    k = Math.max(1, Math.round(k || 1));
    if (k === 1) return d;
    const p2 = new Array((d.pmf.p.length - 1) * k + 1).fill(0);
    d.pmf.p.forEach((v, i) => { p2[i * k] = v; });
    return pmfSummary({ off: d.pmf.off * k, p: p2 });
  }

  // ---------------------------------------------------------------- captaincy against the field (roadmap item 4)
  // The field's captain for a gameweek. FPL publishes most_captained per event only once its deadline has passed, so
  // the coming week's is null until then and the latest published one stands in (the crowd's captain rarely changes
  // from one week to the next); with nothing published at all (pre-season) the guess is the highest-owned of the
  // week's top five by ep, which needs the players map (optional third argument; without it the guess is skipped).
  // Ownership is overall selected_by_percent as a fraction: FPL publishes neither the captaincy share nor the
  // top-10k picks, so overall ownership stands in for effective ownership everywhere below.
  // Returns { id, source: 'fpl gw N' | 'model guess', srcGw, ownership } or null.
  function crowdCaptain(D, gw, players) {
    const fpl = D.fpl || {};
    const els = {};
    (fpl.elements || []).forEach(e => { els[e.id] = e; });
    const own = id => (els[id] ? (parseFloat(els[id].selected_by_percent) || 0) / 100 : 0);
    const valid = id => id != null && els[id] && (!players || players[id]);
    const events = (fpl.events || []).filter(e => e.id <= gw && valid(e.most_captained)).sort((a, b) => b.id - a.id);
    if (events.length) return { id: events[0].most_captained, source: 'fpl gw ' + events[0].id, srcGw: events[0].id, ownership: own(events[0].most_captained) };
    if (!players) return null;
    const top = Object.values(players).filter(p => (p.ep && p.ep[gw]) > 0).sort((a, b) => b.ep[gw] - a.ep[gw]).slice(0, 5)
      .sort((a, b) => own(b.id) - own(a.id))[0];
    return top ? { id: top.id, source: 'model guess', srcGw: null, ownership: own(top.id) } : null;
  }
  // P(A > B) and P(A = B) for two independent integer PMFs ({ off, p } as above): exact, B's CDF walked once per
  // value of A. { gt, eq, lt }
  function pBeats(pmfA, pmfB) {
    const cdfB = []; // cdfB[j] = P(B <= pmfB.off + j)
    let s = 0; pmfB.p.forEach((v, j) => { s += v; cdfB.push(s); });
    const below = x => { const j = x - 1 - pmfB.off; return j < 0 ? 0 : j >= cdfB.length ? 1 : cdfB[j]; }; // P(B < x)
    const at = x => { const j = x - pmfB.off; return j < 0 || j >= pmfB.p.length ? 0 : pmfB.p[j]; };
    let gt = 0, eq = 0;
    pmfA.p.forEach((v, i) => { if (v === 0) return; const x = pmfA.off + i; gt += v * below(x); eq += v * at(x); });
    return { gt, eq, lt: Math.max(0, 1 - gt - eq) };
  }
  // Captain (and Triple Captain) candidates framed against the field's captain K: the roadmap's rough formula for the
  // expected points gained on the field is EP(C) - EO * EP(K), the choice's points less what the field collects
  // through K, with EO his effective ownership. Approximations, all stated in the returned note: EO is overall
  // ownership only (the captaincy share is not published, so a 70%-owned player captained by half his owners is
  // counted at 70%, which overstates the field's stake); the field's other captains are ignored (only K counts,
  // as if everyone not on K had a blank armband); C and K are taken as independent, though they may share a fixture
  // or a team; and top-10k ownership is not available, so overall ownership is used for the rank framing.
  // Per candidate: ep and epK are the 1x points, gainVsField is on the captain's extra points (1x), gainVsField3 and
  // cost3 are the same on Triple Captain's tripled multiples; pBeat and pTie are exact from the two PMFs and do not
  // change with the multiple. label is 'safe' for K himself (pBeat 0, pTie 1: the same points) and 'differential'
  // otherwise; cost is the expected points given up for the differential, max(0, epK - ep), zero when C is ahead.
  function captainFraming(R, D, gw, candidateIds) {
    const P = R.players || (R.P && R.P.players) || {};
    const K = crowdCaptain(D, gw, P);
    const k = K ? P[K.id] : null;
    const dK = k ? pointsDist(k, gw) : null;
    const epK = k ? (k.ep[gw] || 0) : 0, eoK = K ? K.ownership : 0;
    const rows = (candidateIds || []).filter(id => P[id]).map(id => {
      const c = P[id], ep = c.ep[gw] || 0, same = !!k && c.id === k.id;
      const b = same ? { gt: 0, eq: 1 } : dK ? pBeats(pointsDist(c, gw).pmf, dK.pmf) : { gt: null, eq: null };
      const cost = Math.max(0, epK - ep);
      return { id, ep, epK, eoK, gainVsField: ep - eoK * epK, gainVsField3: 3 * ep - eoK * 3 * epK,
        pBeat: b.gt, pTie: b.eq, label: same ? 'safe' : 'differential', cost, cost3: 3 * cost };
    });
    return { crowd: K, rows, note: 'Effective ownership is overall ownership only: FPL publishes neither the captaincy share nor top-10k ownership. The field\'s other captains are ignored, and the candidate and the crowd captain are taken as independent even when they share a fixture.' };
  }

  // ---------------------------------------------------------------- home advantage (league-wide)
  // One factor for the whole league, measured from football-data.co.uk results: the last three finished
  // seasons pooled with this season's matches (home goals / away goals, square-rooted because the home side
  // is multiplied by it and the away side divided). Tested 2026-09-11 over five seasons (data/ha_test.js):
  // the league factor drifts between seasons (1.03 to 1.16) but club-specific home advantage has no
  // year-to-year persistence at all (r = -0.12 pooled, +0.13 attack-only, both within noise), so there is
  // deliberately no per-club split. S.homeAdv = null means measured; a number overrides it.
  function measureHomeAdv(D, S) {
    const fd = D.fd || {};
    const seasons = Object.keys(fd.seasons || {}).sort().slice(-4);
    let hg = 0, ag = 0, n = 0;
    const perSeason = {};
    seasons.forEach(s => {
      let h = 0, a = 0, k = 0;
      (fd.seasons[s] || []).forEach(r => { if (r.hg == null || r.ag == null) return; h += r.hg; a += r.ag; k++; });
      if (k) { perSeason[s] = { n: k, factor: a > 0 ? Math.sqrt(h / a) : null }; hg += h; ag += a; n += k; }
    });
    const measured = n >= 100 && ag > 0 ? Math.sqrt(hg / ag) : 1.12;
    const override = S.homeAdv != null && S.homeAdv !== '' && !isNaN(Number(S.homeAdv)) ? Number(S.homeAdv) : null;
    return { factor: override != null ? override : measured, measured, override, perSeason, matches: n };
  }
  function venueSplit(rows) { // this season's results by venue, for display only
    const v = { homeN: 0, awayN: 0, xgHN: 0, xgAN: 0, xgForH: 0, xgForA: 0, xgAgH: 0, xgAgA: 0, gForH: 0, gForA: 0, gAgH: 0, gAgA: 0 };
    rows.forEach(r => {
      if (r.home) { v.homeN++; v.gForH += r.gf; v.gAgH += r.ga; if (r.xgf != null) { v.xgHN++; v.xgForH += r.xgf; v.xgAgH += r.xga; } }
      else { v.awayN++; v.gForA += r.gf; v.gAgA += r.ga; if (r.xgf != null) { v.xgAN++; v.xgForA += r.xgf; v.xgAgA += r.xga; } }
    });
    return v;
  }

  // ---------------------------------------------------------------- betting market: expected goals and implied ratings
  // Closing 1X2 and over/under 2.5 prices with the overround removed, inverted through independent Poissons: the
  // total from the over/under price, the supremacy from P(home win) - P(away win).
  function marketLambdas(o) {
    if (!o || !o.h || !o.d || !o.a) return null;
    const ih = 1 / o.h, id = 1 / o.d, ia = 1 / o.a, s = ih + id + ia;
    const pH = ih / s, pA = ia / s;
    let T = 2.7;
    if (o.o25 && o.u25) {
      const pO = (1 / o.o25) / (1 / o.o25 + 1 / o.u25);
      let lo = 0.5, hi = 6; // P(total >= 3) under Poisson(T) rises with T
      for (let i = 0; i < 60; i++) { const mid = (lo + hi) / 2; const p = 1 - Math.exp(-mid) * (1 + mid + mid * mid / 2); if (p < pO) lo = mid; else hi = mid; }
      T = (lo + hi) / 2;
    }
    const supremacy = d => { // P(home win) - P(away win) for lamH = (T+d)/2, lamA = (T-d)/2
      const ph = poissonProbs((T + d) / 2, 12), pa = poissonProbs((T - d) / 2, 12);
      let w = 0, l = 0;
      for (let i = 0; i <= 12; i++) for (let j = 0; j <= 12; j++) { if (i > j) w += ph[i] * pa[j]; else if (j > i) l += ph[i] * pa[j]; }
      return w - l;
    };
    let lo = -T + 0.05, hi = T - 0.05;
    for (let i = 0; i < 60; i++) { const mid = (lo + hi) / 2; if (supremacy(mid) < pH - pA) lo = mid; else hi = mid; }
    const d = (lo + hi) / 2;
    return { h: (T + d) / 2, a: (T - d) / 2 };
  }
  // Attack and defence ratings fitted to the market's expected goals for every match of the season that has closing
  // odds: log(lam) = c + att(team) + def(opponent) +/- log(home factor), solved by alternating least squares on the
  // logs with the model's own home factor held fixed so the result sits on the model's scale. Market expectations
  // carry no sampling noise, so three matches a side already pin a team down; this is the starting point the
  // model's own xG then updates (S.teamPrior = 'market'). Returns per-game figures against an average opponent
  // at a neutral venue, the market's league mean and, for information, the home factor the market itself implies.
  function marketRatings(rows, hf, key) { // key(row) -> [homeId, awayId]; default FPL team ids
    const ms = [];
    const kf = key || (r => [r.h, r.a]);
    (rows || []).forEach(r => { const [h, a] = kf(r); if (h == null || a == null) return; const l = marketLambdas(r.o); if (l) ms.push({ h, a, lh: Math.log(l.h), la: Math.log(l.a) }); });
    if (!ms.length) return null;
    const lhf = Math.log(hf);
    const att = {}, def = {}, n = {};
    ms.forEach(m => { att[m.h] = 0; att[m.a] = 0; def[m.h] = 0; def[m.a] = 0; n[m.h] = (n[m.h] || 0) + 1; n[m.a] = (n[m.a] || 0) + 1; });
    const ids = Object.keys(att);
    let c = mean(ms.flatMap(m => [m.lh - lhf, m.la + lhf]));
    for (let it = 0; it < 80; it++) {
      const sa = {}, sd = {};
      ids.forEach(id => { sa[id] = []; sd[id] = []; });
      ms.forEach(m => { sa[m.h].push(m.lh - c - def[m.a] - lhf); sa[m.a].push(m.la - c - def[m.h] + lhf); });
      ids.forEach(id => { att[id] = mean(sa[id]); });
      ms.forEach(m => { sd[m.a].push(m.lh - c - att[m.h] - lhf); sd[m.h].push(m.la - c - att[m.a] + lhf); });
      ids.forEach(id => { def[id] = mean(sd[id]); });
      const ma = mean(ids.map(id => att[id])), md = mean(ids.map(id => def[id]));
      ids.forEach(id => { att[id] -= ma; def[id] -= md; });
      c += ma + md;
    }
    const out = { n: ms.length, c: Math.exp(c), att: {}, def: {}, matches: n };
    ids.forEach(id => { out.att[id] = Math.exp(c + att[id]); out.def[id] = Math.exp(c + def[id]); });
    out.homeFactor = Math.exp(mean(ms.map(m => (m.lh - m.la - (att[m.h] - att[m.a]) - (def[m.a] - def[m.h])) / 2)));
    return out;
  }
  function fdCurrentRows(D) { // this season's football-data.co.uk rows (the highest season code)
    const fd = D.fd || {};
    const codes = Object.keys(fd.seasons || {}).sort();
    return codes.length ? (fd.seasons[codes[codes.length - 1]] || []) : [];
  }
  // the football-data.co.uk rows of the FPL season in the file ('2627' = 2026/27, from the first deadline), so a
  // missing current-season file can never lend last season's matches to this season's fixtures; [] if absent
  function fdSeasonRows(D) {
    const ev = ((D.fpl || {}).events || []).find(e => e && e.deadline_time);
    const t = ev ? new Date(ev.deadline_time) : null;
    if (!t || isNaN(t.getTime())) return fdCurrentRows(D);
    const y = t.getUTCMonth() >= 6 ? t.getUTCFullYear() : t.getUTCFullYear() - 1;
    return (((D.fd || {}).seasons || {})[String(y).slice(2) + String(y + 1).slice(2)]) || [];
  }

  // ---------------------------------------------------------------- team strength
  function buildTeams(D, S) {
    const fpl = D.fpl, fm = D.fotmob || {};
    const teams = {};
    fpl.teams.forEach(t => { teams[t.id] = Object.assign({}, t, {}); });
    const teamMap = fm.team_map || {};            // fpl id -> fm id
    const fmToFpl = {};
    Object.keys(teamMap).forEach(k => { fmToFpl[teamMap[k]] = Number(k); });

    const prevAtt = {}, prevDef = {}, prevG = {}, prevGc = {};
    // Fotmob blocks are read wherever present, not on fm.ok: since Fotmob went off (2026-12-04, HTTP 401) the data
    // file carries last season's leaderboards and the maps from a snapshot (refresh.py FM_SNAPSHOT) with ok false
    // and no matches. A file written while Fotmob was on has every block, so it builds exactly as before
    if (fm.stats_prev && fm.stats_prev.teams) {
      const tp = fm.stats_prev.teams;
      const perGame = (r) => (r.v > 12 ? r.v / (r.mp || 38) : r.v);
      (tp.expected_goals_team || []).forEach(r => { const id = fmToFpl[r.team_id]; if (id) prevAtt[id] = r.v / (r.mp || 38); });
      (tp.expected_goals_conceded_team || []).forEach(r => { const id = fmToFpl[r.team_id]; if (id) prevDef[id] = r.v / (r.mp || 38); });
      (tp.goals_team_match || []).forEach(r => { const id = fmToFpl[r.team_id]; if (id) prevG[id] = perGame(r); });
      (tp.goals_conceded_team_match || []).forEach(r => { const id = fmToFpl[r.team_id]; if (id) prevGc[id] = perGame(r); });
    }
    const w = S.xgWeight;
    const priorAtt = {}, priorDef = {};
    const haveAtt = Object.values(prevAtt);
    const haveDef = Object.values(prevDef);
    const promotedAtt = haveAtt.length ? mean([...haveAtt].sort((a, b) => a - b).slice(0, 3)) : 1.1;
    const promotedDef = haveDef.length ? mean([...haveDef].sort((a, b) => b - a).slice(0, 3)) : 1.7;
    const sAtt = fpl.teams.map(t => (t.strength_attack_home + t.strength_attack_away) / 2);
    const sDef = fpl.teams.map(t => (t.strength_defence_home + t.strength_defence_away) / 2);
    const mAtt = mean(sAtt) || 1, mDef = mean(sDef) || 1;
    const fplStrengthOk = mAtt > 1 && mDef > 1; // FPL sometimes publishes zeros early in the season
    const fplAtt = t => (fplStrengthOk ? 1.4 * Math.pow(((t.strength_attack_home + t.strength_attack_away) / 2) / mAtt, 2.5) : 1.4);
    const fplDef = t => (fplStrengthOk ? 1.4 * Math.pow(mDef / ((t.strength_defence_home + t.strength_defence_away) / 2), 2.5) : 1.4);
    fpl.teams.forEach(t => {
      if (prevAtt[t.id] != null) {
        const g = prevG[t.id] != null ? prevG[t.id] : prevAtt[t.id];
        priorAtt[t.id] = w * prevAtt[t.id] + (1 - w) * g;
      } else if (haveAtt.length) priorAtt[t.id] = promotedAtt * 0.97;
      else priorAtt[t.id] = fplAtt(t);
      if (prevDef[t.id] != null) {
        const g = prevGc[t.id] != null ? prevGc[t.id] : prevDef[t.id];
        priorDef[t.id] = w * prevDef[t.id] + (1 - w) * g;
      } else if (haveDef.length) priorDef[t.id] = promotedDef * 1.03;
      else priorDef[t.id] = fplDef(t);
    });
    const HA = measureHomeAdv(D, S);
    const hf = HA.factor;
    // starting point from the betting market: ratings fitted to the closing odds of this season's matches so far
    // replace the last-season / promoted prior for every side the market has priced. The market has seen the
    // squads, the transfers and the managers; last season's xG has not, and the promoted preset knows nothing.
    const lastAtt = Object.assign({}, priorAtt), lastDef = Object.assign({}, priorDef), lastSrc = {};
    fpl.teams.forEach(t => { lastSrc[t.id] = prevAtt[t.id] != null ? 'last season xG' : (haveAtt.length ? 'promoted preset' : 'FPL strength'); });
    const mktAll = marketRatings(fdCurrentRows(D), hf);
    const mkt = S.teamPrior !== 'lastSeason' ? mktAll : null;
    // your own beliefs, club by club (S.teamOverride): start a club from the market, from last season's xG, from this
    // season's xG alone (no prior at all), or from ratings you type in; this season's xG then updates it as usual
    const ov = S.teamOverride || {};
    const Lp = mktAll ? mktAll.c : (haveAtt.length ? mean(haveAtt) : 1.4); // league mean the custom ratings are relative to
    const priorSrc = {}, priorK = {};
    fpl.teams.forEach(t => {
      priorSrc[t.id] = lastSrc[t.id]; priorK[t.id] = S.priorGames;
      if (mkt && mkt.att[t.id] != null) { priorAtt[t.id] = mkt.att[t.id]; priorDef[t.id] = mkt.def[t.id]; priorSrc[t.id] = 'market (' + mkt.matches[t.id] + ' matches)'; }
      const o = ov[t.id];
      if (!o || !o.src) return;
      if (o.src === 'market' && mktAll && mktAll.att[t.id] != null) { priorAtt[t.id] = mktAll.att[t.id]; priorDef[t.id] = mktAll.def[t.id]; priorSrc[t.id] = 'market (' + mktAll.matches[t.id] + ' matches), your choice'; }
      else if (o.src === 'lastSeason') { priorAtt[t.id] = lastAtt[t.id]; priorDef[t.id] = lastDef[t.id]; priorSrc[t.id] = lastSrc[t.id] + ', your choice'; }
      else if (o.src === 'thisSeason') { priorK[t.id] = 0; priorSrc[t.id] = "this season's xG only, your choice"; }
      else if (o.src === 'custom') {
        const a = clamp(Number(o.att) || 1, 0.3, 3), d = clamp(Number(o.def) || 1, 0.3, 3);
        priorAtt[t.id] = Lp * a; priorDef[t.id] = Lp * d; priorSrc[t.id] = 'your rating (attack ' + a.toFixed(2) + ', defence ' + d.toFixed(2) + ')';
      }
    });

    // this season's matches, venue-adjusted: a home side's figure is divided by the home factor and an away
    // side's multiplied by it, so a team that has played an extra home game is not flattered.
    // Match xG: Fotmob's match data where the file has it (files from before 2026-12-04), else football-data.co.uk's
    // HxG / AxG for the same home and away club this season. Both are Opta's figures: on the 30 matches both had
    // (GW1-3) r 0.997, mean absolute difference 0.023, football-data / Fotmob 0.991 on average (measured
    // 2026-12-04). A match with neither falls back to goals. The source is kept per row (src) and per club (xgSrc)
    const cur = {};
    fpl.teams.forEach(t => { cur[t.id] = { n: 0, forSum: 0, agSum: 0, xgFor: 0, xgAg: 0, gFor: 0, gAg: 0, rows: [], src: { fotmob: 0, fd: 0, goals: 0 } }; });
    const fmMatchByPair = {};
    (fm.matches || []).forEach(m => {
      const h = fmToFpl[m.home], a = fmToFpl[m.away];
      if (h && a) fmMatchByPair[h + '-' + a] = m;
    });
    const fdXgByPair = {};
    fdSeasonRows(D).forEach(r => { if (r.h != null && r.a != null && r.hxg != null && r.axg != null) fdXgByPair[r.h + '-' + r.a] = r; });
    fpl.fixtures.forEach(f => {
      if (!f.finished) return;
      const m = fmMatchByPair[f.team_h + '-' + f.team_a];
      let xgH = m && m.team_stats && m.team_stats.h && m.team_stats.h.xg != null ? m.team_stats.h.xg : null;
      let xgA = m && m.team_stats && m.team_stats.a && m.team_stats.a.xg != null ? m.team_stats.a.xg : null;
      let src = xgH != null || xgA != null ? 'fotmob' : null;
      if (xgH == null && xgA == null) {
        const r = fdXgByPair[f.team_h + '-' + f.team_a];
        if (r) { xgH = r.hxg; xgA = r.axg; src = 'fd'; }
      }
      const gH = f.team_h_score, gA = f.team_a_score;
      const forH = xgH != null ? w * xgH + (1 - w) * gH : gH;
      const forA = xgA != null ? w * xgA + (1 - w) * gA : gA;
      const H = cur[f.team_h], A = cur[f.team_a];
      H.n++; H.forSum += forH / hf; H.agSum += forA * hf; H.gFor += gH; H.gAg += gA; if (xgH != null) { H.xgFor += xgH; H.xgAg += xgA; }
      A.n++; A.forSum += forA * hf; A.agSum += forH / hf; A.gFor += gA; A.gAg += gH; if (xgA != null) { A.xgFor += xgA; A.xgAg += xgH; }
      H.src[src || 'goals']++; A.src[src || 'goals']++;
      H.rows.push({ gw: f.event, opp: f.team_a, home: true, gf: gH, ga: gA, xgf: xgH, xga: xgA, src });
      A.rows.push({ gw: f.event, opp: f.team_h, home: false, gf: gA, ga: gH, xgf: xgA, xga: xgH, src });
    });
    const xgSrcOf = s => { const parts = [['Fotmob', s.fotmob], ['football-data.co.uk', s.fd], ['goals (no xG)', s.goals]].filter(x => x[1] > 0);
      return parts.length === 1 ? parts[0][0] : parts.length ? parts.map(x => x[0] + ' ' + x[1]).join(', ') : null; };
    const K = S.priorGames;
    const attRaw = {}, defRaw = {};
    fpl.teams.forEach(t => {
      const c = cur[t.id], Kt = priorK[t.id];
      attRaw[t.id] = c.n + Kt > 0 ? (c.forSum + priorAtt[t.id] * Kt) / (c.n + Kt) : priorAtt[t.id];
      defRaw[t.id] = c.n + Kt > 0 ? (c.agSum + priorDef[t.id] * Kt) / (c.n + Kt) : priorDef[t.id];
    });
    const L = (mean(Object.values(attRaw)) + mean(Object.values(defRaw))) / 2;
    // possession (team style): last season blended with this season's matches, same prior weight as strength
    const prevPoss = {};
    if (fm.stats_prev && fm.stats_prev.teams) (fm.stats_prev.teams.possession_percentage_team || []).forEach(r => { const id = fmToFpl[r.team_id]; if (id) prevPoss[id] = r.v; });
    const havePoss = Object.values(prevPoss);
    const promotedPoss = havePoss.length ? mean([...havePoss].sort((a, b) => a - b).slice(0, 3)) : 47;
    const possSum = {}, possN = {};
    (fm.matches || []).forEach(m => {
      [['h', fmToFpl[m.home]], ['a', fmToFpl[m.away]]].forEach(([side, id]) => {
        const v = m.team_stats && m.team_stats[side] ? m.team_stats[side].poss : null;
        if (id && typeof v === 'number') { possSum[id] = (possSum[id] || 0) + v; possN[id] = (possN[id] || 0) + 1; }
      });
    });
    fpl.teams.forEach(t => {
      const c = cur[t.id];
      const possPrior = prevPoss[t.id] != null ? prevPoss[t.id] : (havePoss.length ? promotedPoss : 50);
      Object.assign(teams[t.id], {
        poss: ((possSum[t.id] || 0) + possPrior * K) / ((possN[t.id] || 0) + K), prevPoss: prevPoss[t.id] != null ? prevPoss[t.id] : null,
        att: attRaw[t.id] / L, def: defRaw[t.id] / L, attPg: attRaw[t.id], defPg: defRaw[t.id],
        priorAtt: priorAtt[t.id], priorDef: priorDef[t.id], priorSrc: priorSrc[t.id], priorK: priorK[t.id], override: ov[t.id] || null,
        mktAtt: mktAll && mktAll.att[t.id] != null ? mktAll.att[t.id] / mktAll.c : null, mktDef: mktAll && mktAll.def[t.id] != null ? mktAll.def[t.id] / mktAll.c : null,
        lastAttRel: lastAtt[t.id] / Lp, lastDefRel: lastDef[t.id] / Lp, lastSrc: lastSrc[t.id],
        prevXg: prevAtt[t.id] != null ? prevAtt[t.id] : null, prevXgc: prevDef[t.id] != null ? prevDef[t.id] : null,
        promoted: prevAtt[t.id] == null && haveAtt.length > 0, played: c.n,
        xgFor: c.xgFor, xgAg: c.xgAg, gFor: c.gFor, gAg: c.gAg, results: c.rows, xgSrc: xgSrcOf(c.src), xgSrcN: c.src, fmId: teamMap[t.id] || null,
        venue: venueSplit(c.rows),
      });
    });
    return { teams, L, fmToFpl, homeAdv: HA, market: mkt };
  }

  // ---------------------------------------------------------------- fixtures with expected goals
  function nextGameweek(fpl) { return fpl.next_event || ((fpl.current_event || 0) + 1); }
  // Fixture xG is Maher/Dixon-Coles multiplicative (league mean x attack x opponent's defence, times or divided by the
  // home factor). For the next gameweek only, the match-day betting market is blended in: football-data.co.uk's
  // fixtures file gives the current 1X2 and over/under 2.5 prices for the coming round (D.fd.upcoming, same row shape
  // as results), marketLambdas inverts them into expected goals, and lam = (1 - w) * model + w * market with
  // w = S.marketFixtureWeight. The point is team news and whatever else the market knows that our xG ratings do not,
  // which is why it stops at the next round: a price for a match three weeks out says nothing about who will be fit
  // for it. The closing market beat the model against the xG that followed (RMSE 0.82 vs 0.85, 30 matches,
  // data/backtest.js); the weight itself is unmeasured until a few weeks of these rows are cached
  // (data/cache/fd_upcoming_<gw>.json). The blend happens before anything is derived from the lambdas, so the
  // attack/defence scales, clean-sheet chance and goals-conceded floor all use the blended value; the model's own
  // and the market's figures stay on the fixture as lamHModel/lamAModel and lamHMarket/lamAMarket (null when
  // unpriced), with marketW the weight actually applied (0 when unpriced). The backtest scores finished matches
  // only and this blend never touches a finished fixture, so it cannot leak the market into that comparison.
  //
  // Midweek flags (roadmap item 3, phase 1): each club's competitive non-PL fixtures are read from D.fotmob.schedules
  // where a data file has them. Only files written by older versions of refresh.py do: it no longer downloads them,
  // so the list is empty and no flags are set. For every PL fixture and each of its two clubs, the nearest such game
  // within MIDWEEK_DAYS before kickoff and within MIDWEEK_DAYS after it is attached (midweekBefore / midweekAfter on
  // the club's own entry, oppMidweekBefore / oppMidweekAfter for the opponent's, midweekH / midweekA on the shared
  // fixture), each { comp, kind, opp, home, days, utc } with kind
  // 'europe' (Champions, Europa, Conference League, UEFA Super Cup) or 'cup' (EFL Cup, FA Cup, Community Shield).
  // Club Friendlies are skipped: not competitive, nobody rotates around them. Games after count as well as before
  // because managers rest players ahead of a big European night. These are flags only: nothing in the projection
  // reads them until the rotation hazard is measured (phase 2). F.schedules is the per-club list with kind added,
  // for the Teams screen to count from.
  const MIDWEEK_DAYS = 4.5;
  const midweekKind = comp => (/champions league|europa league|conference league|uefa/i.test(comp || '') ? 'europe' : 'cup');
  function buildFixtures(D, S, T) {
    const fpl = D.fpl, teams = T.teams, L = T.L, HA = T.homeAdv.factor;
    const nextGw = nextGameweek(fpl);
    const w = clamp(Number(S.marketFixtureWeight) || 0, 0, 1);
    const mktByPair = {}; // 'homeId-awayId' -> { h, a } expected goals from the match-day prices
    ((D.fd || {}).upcoming || []).forEach(r => { if (r.h != null && r.a != null) { const l = marketLambdas(r.o); if (l) mktByPair[r.h + '-' + r.a] = l; } });
    let nextN = 0, priced = 0;
    const byTeam = {};
    fpl.teams.forEach(t => { byTeam[t.id] = []; });
    // per club once: competitive non-PL fixtures sorted by kickoff (a dozen rows per club, so a linear scan per fixture costs nothing)
    const schedules = {};
    const rawSched = (D.fotmob || {}).schedules || {};
    fpl.teams.forEach(t => {
      schedules[t.id] = (rawSched[t.id] || [])
        .filter(r => r && r.utc && !/friendl/i.test(r.comp || ''))
        .map(r => ({ comp: r.comp, kind: midweekKind(r.comp), opp: r.opp, home: !!r.home, utc: r.utc, finished: !!r.finished, t: Date.parse(r.utc) }))
        .filter(r => isFinite(r.t)).sort((x, y) => x.t - y.t);
    });
    const flagOf = (r, days) => ({ comp: r.comp, kind: r.kind, opp: r.opp, home: r.home, days: Math.round(days * 10) / 10, utc: r.utc });
    const midweek = (teamId, kickoff) => {
      const out = { before: null, after: null };
      const t0 = Date.parse(kickoff || '');
      if (!isFinite(t0)) return out;
      let dB = Infinity, dA = Infinity;
      for (const r of schedules[teamId] || []) {
        const d = (t0 - r.t) / 864e5; // positive = the non-PL game is before this kickoff
        if (d > MIDWEEK_DAYS) continue;
        if (-d > MIDWEEK_DAYS) break;
        if (d >= 0 && d < dB) { dB = d; out.before = flagOf(r, d); }
        else if (d < 0 && -d < dA) { dA = -d; out.after = flagOf(r, -d); }
      }
      return out;
    };
    const all = [];
    fpl.fixtures.forEach(f => {
      const h = teams[f.team_h], a = teams[f.team_a];
      const lamHModel = L * h.att * a.def * HA;
      const lamAModel = L * a.att * h.def / HA;
      const isNext = f.event === nextGw && !f.finished;
      const mkt = isNext ? (mktByPair[f.team_h + '-' + f.team_a] || null) : null;
      if (isNext) nextN++;
      if (mkt) priced++;
      const marketW = mkt ? w : 0;
      const lamH = mkt ? (1 - w) * lamHModel + w * mkt.h : lamHModel;
      const lamA = mkt ? (1 - w) * lamAModel + w * mkt.a : lamAModel;
      const mwH = midweek(f.team_h, f.kickoff_time), mwA = midweek(f.team_a, f.kickoff_time);
      const base = { id: f.id, gw: f.event, kickoff: f.kickoff_time, finished: f.finished, started: f.started, teamH: f.team_h, teamA: f.team_a,
        hs: f.team_h_score, as: f.team_a_score, lamH, lamA, lamHModel, lamAModel, lamHMarket: mkt ? mkt.h : null, lamAMarket: mkt ? mkt.a : null, marketW,
        fdrH: f.team_h_difficulty, fdrA: f.team_a_difficulty, midweekH: mwH, midweekA: mwA };
      all.push(base);
      // defensive actions: how much of the ball the opponent takes in this fixture vs what this team usually faces
      const dcScale = (me, opp) => (opp.poss / (me.poss + opp.poss)) / (50 / (me.poss + 50));
      byTeam[f.team_h].push(Object.assign({}, base, { team: f.team_h, opp: f.team_a, home: true, lamFor: lamH, lamAg: lamA,
        lamForModel: lamHModel, lamAgModel: lamAModel, lamForMarket: base.lamHMarket, lamAgMarket: base.lamAMarket,
        pCS: Math.exp(-lamA), eGcHalf: expectedHalfFloor(lamA), attScale: lamH / (L * h.att), defScale: lamA / (L * h.def), dcScale: dcScale(h, a),
        midweekBefore: mwH.before, midweekAfter: mwH.after, oppMidweekBefore: mwA.before, oppMidweekAfter: mwA.after }));
      byTeam[f.team_a].push(Object.assign({}, base, { team: f.team_a, opp: f.team_h, home: false, lamFor: lamA, lamAg: lamH,
        lamForModel: lamAModel, lamAgModel: lamHModel, lamForMarket: base.lamAMarket, lamAgMarket: base.lamHMarket,
        pCS: Math.exp(-lamH), eGcHalf: expectedHalfFloor(lamH), attScale: lamA / (L * a.att), defScale: lamH / (L * a.def), dcScale: dcScale(a, h),
        midweekBefore: mwA.before, midweekAfter: mwA.after, oppMidweekBefore: mwH.before, oppMidweekAfter: mwH.after }));
    });
    Object.values(byTeam).forEach(arr => arr.sort((x, y) => (x.gw || 99) - (y.gw || 99) || (x.kickoff || '').localeCompare(y.kickoff || '')));
    return { byTeam, all, market: { gw: nextGw, w, priced, of: nextN }, schedules, midweekDays: MIDWEEK_DAYS };
  }

  // ---------------------------------------------------------------- Fotmob per-player aggregation
  function buildFotmob(D, T) {
    const fm = D.fotmob || {};
    // every block is read where present (see buildTeams): this season's matches and leaderboards only exist in files
    // from before 2026-12-04, last season's leaderboards, the player map, the priors and the PL season npxG also
    // come from the snapshot. penwCur: this season's penalties-won leaderboard is in the file (players missing from
    // it won none); without it this season's penalties won are unknown, not zero (see buildPlayers)
    const sp = (fm.stats || {}).players || {};
    const out = { agg: {}, prev: {}, teamAgg: {}, teamPrev: {}, teamCur: {}, priors: {}, plSeasons: {}, ok: !!fm.ok, penwCur: Array.isArray(sp.penalty_won) };
    const map = fm.player_map || {};
    const fmToFpl = T.fmToFpl;
    const SUM_KEYS = ['min', 'g', 'a', 'xg', 'npxg', 'xgot', 'xa', 'sh', 'sot', 'cc', 'bcc', 'bcm', 'touch', 'tib', 'drb',
      'fouled', 'fouls', 'defact', 'tkl', 'int', 'clr', 'blk', 'rec', 'dw', 'adw', 'saves', 'gprev', 'fpts', 'start', 'dist', 'sprints', 'og', 'err'];
    (fm.matches || []).forEach(m => {
      const hT = fmToFpl[m.home], aT = fmToFpl[m.away];
      Object.keys(m.players || {}).forEach(pid => {
        const fid = map[pid];
        if (!fid) return;
        const row = m.players[pid];
        const played = (row.min || 0) > 0 || row.start === 1 || row.on != null;
        if (!played) return;
        const a = out.agg[fid] || (out.agg[fid] = { n: 0, rating: 0, ratingN: 0, matches: [] });
        a.n++;
        SUM_KEYS.forEach(k => { if (typeof row[k] === 'number') a[k] = (a[k] || 0) + row[k]; });
        if (typeof row.rating === 'number') { a.rating += row.rating; a.ratingN++; }
        const isHome = row.team_id === m.home;
        a.matches.push(Object.assign({ round: m.round, opp: isHome ? aT : hT, home: isHome, hs: m.hs, as: m.as, mid: m.id }, row));
      });
      [['h', hT], ['a', aT]].forEach(([side, tid]) => {
        if (!tid) return;
        const ts = (m.team_stats || {})[side] || {};
        const os = (m.team_stats || {})[side === 'h' ? 'a' : 'h'] || {};
        const t = out.teamAgg[tid] || (out.teamAgg[tid] = { n: 0 });
        t.n++;
        ['xg', 'npxg', 'xgot', 'sh', 'sot', 'bc', 'bcm', 'tib', 'corners', 'xg_sp', 'poss'].forEach(k => {
          if (typeof ts[k] === 'number') t[k] = (t[k] || 0) + ts[k];
          if (typeof os[k] === 'number') t[k + 'Ag'] = (t[k + 'Ag'] || 0) + os[k];
        });
      });
      (m.events || []).forEach(ev => {
        if (ev.type === 'Goal' && ev.pen && ev.pid != null) {
          const fid = map[String(ev.pid)];
          if (fid && out.agg[fid]) out.agg[fid].penGoals = (out.agg[fid].penGoals || 0) + 1;
        }
      });
    });
    Object.values(out.agg).forEach(a => { a.ratingAvg = a.ratingN ? a.rating / a.ratingN : null; });
    const addLb = (file, key) => {
      (sp[file] || []).forEach(r => { const fid = map[String(r.pid)]; if (fid) { const a = out.agg[fid] || (out.agg[fid] = { n: 0, matches: [] }); a[key] = r.v; if (key === 'penw') a.fouled90 = r.sub; } });
    };
    addLb('penalty_won', 'penw');
    addLb('penalty_conceded', 'penc');
    const pp = (fm.stats_prev || {}).players || {};
    const prevFiles = { expected_goals: 'xg', expected_assists: 'xa', mins_played: 'min', penalty_won: 'penw',
      big_chance_created: 'bcc', big_chance_missed: 'bcm', expected_goalsontarget: 'xgot', goals: 'g', goal_assist: 'a',
      rating: 'rating', defensive_contributions: 'defact90', clean_sheet: 'cs', saves: 'saves90', _goals_prevented: 'gprev',
      total_scoring_att: 'sh90', won_contest: 'drb90' };
    Object.keys(prevFiles).forEach(file => {
      (pp[file] || []).forEach(r => {
        const fid = map[String(r.pid)];
        if (!fid) return;
        const a = out.prev[fid] || (out.prev[fid] = {});
        a[prevFiles[file]] = r.v;
        if (file === 'mins_played') a.mp = r.mp;
        if (file === 'penalty_won') a.fouled90 = r.sub;
      });
    });
    const tFiles = { penalty_won_team: 'penw', penalty_conceded_team: 'penc', big_chance_team: 'bc', _set_piece_goals_team: 'spg',
      _set_piece_goals_conceded_team: 'spgc', touches_in_opp_box_team: 'tib', corner_taken_team: 'corners', clean_sheet_team: 'cs' };
    const tp = (fm.stats_prev || {}).teams || {};
    Object.keys(tFiles).forEach(file => {
      (tp[file] || []).forEach(r => { const id = fmToFpl[r.team_id]; if (id) { const t = out.teamPrev[id] || (out.teamPrev[id] = {}); t[tFiles[file]] = r.v; t.mp = r.mp; } });
    });
    const tc = (fm.stats || {}).teams || {};
    Object.keys(tFiles).forEach(file => {
      (tc[file] || []).forEach(r => { const id = fmToFpl[r.team_id]; if (id) { const t = out.teamCur[id] || (out.teamCur[id] = {}); t[tFiles[file]] = r.v; t.mp = r.mp; } });
    });
    out.priors = fm.priors || {};
    out.plSeasons = fm.pl_seasons || {};
    return out;
  }

  // ---------------------------------------------------------------- calibration from last season
  function calibrate(D, FM, prevSeason) {
    const fpl = D.fpl;
    let g = 0, xg = 0, a = 0, xa = 0;
    Object.values(fpl.summaries || {}).forEach(s => (s.past || []).forEach(p => {
      if (p.season !== prevSeason) return;
      g += p.g || 0; xg += p.xg || 0; a += p.a || 0; xa += p.xa || 0;
    }));
    let pensWon = 0;
    Object.values(FM.prev || {}).forEach(r => { pensWon += r.penw || 0; });
    if (!pensWon) pensWon = 90; // typical PL season if Fotmob data is missing
    const penAssists = pensWon * 0.78 * 0.8; // scored, and not taken by the player who won it
    const teamPens = Object.values(FM.teamPrev || {}).map(t => t.penw).filter(v => v != null);
    return {
      goalCalib: xg > 50 ? g / xg : 1.0,
      assistCalib: xa > 50 ? Math.max(0.8, (a - penAssists) / xa) : 1.05,
      penPerTeamSeason: teamPens.length >= 10 ? mean(teamPens) : 4.8,
      totals: { g, xg, a, xa, pensWon },
    };
  }

  // ---------------------------------------------------------------- players
  // ---------------------------------------------------------------- club start cap
  // Only eleven players start a match, so per club the goalkeepers' start chances must sum to at most 1 and the
  // outfielders' to at most 10. Added 2026-09-11 after the player backtest (data/player_backtest.js, GW1-3) put the
  // model's whole +0.5 pts per player-week over-projection down to minutes (62 expected vs 48 played among xMins>30),
  // every start-chance bin too high (0.7-0.9: mean 0.82, started 0.60): the other-league prior gives every full-season
  // regular abroad about 0.95, so a club's new signings and incumbents can add up to two starters for one slot.
  // The cap works on the effective start chance q = avail * pStart (an injured player takes no slot), only ever lowers,
  // and holds a user's start override fixed (if the fixed ones alone fill the cap the rest go to zero). Three ways to
  // remove the excess (S.clubStartCapMode): 'prop' scales every uncapped player by one factor; 'unc' takes it in
  // proportion to each player's uncertainty q(1-q), clamped at zero and iterated until the cap holds; 'logit' shifts
  // everyone by one amount on the log-odds scale (bisection), which keeps the order, zeroes nobody and moves a nailed
  // 0.97 less than a coin-flip in absolute terms. The sub-appearance part (pApp - pStart) is kept as it was.
  // Measured 2026-09-11 on GW1-3 (1,890 player-weeks; `node data/player_backtest.js --set clubStartCapMode=...`),
  // off / prop / unc / logit: Brier of start vs avail*pStart 0.185 / 0.159 / 0.153 / 0.150; calibration gap
  // (n-weighted over bins) 0.171 / 0.078 / 0.034 / 0.021; bias per player-week +0.42 / -0.14 / -0.13 / -0.13, RMSE
  // 2.23 / 2.23 / 2.19 / 2.20; on the fixed set the uncapped model had at 30+ minutes (n 1,204) bias +0.49 / -0.32 /
  // -0.21 / -0.25, RMSE 2.74 / 2.74 / 2.70 / 2.70, Spearman 0.45 / 0.49 / 0.47 / 0.48; player-weeks capped under 0.1
  // that started 0 / 1 / 39 / 15; raw 0.9+ capped under 0.8: 0 / 255 / 32 / 92. Rule: lowest Brier, ties within
  // 0.003 go to fewer under-0.1 starters, then the simpler: logit (0.150 vs unc 0.153 is a tie; 15 vs 39). prop is
  // the football-eye failure (Haaland 0.97 -> 0.77 in GW4; logit 0.93), unc zeroes GW1 coin-flips (James 0.60 -> 0.07;
  // logit 0.18).
  // rows: [{ team, pos, avail, pStart, pApp, fixed }], edited in place.
  function capClubStarts(rows, S) {
    const groups = {};
    rows.forEach(r => { const k = r.team + (r.pos === 1 ? ':gk' : ':out'); (groups[k] = groups[k] || []).push(r); });
    Object.keys(groups).forEach(k => {
      const g = groups[k], cap = k.endsWith(':gk') ? 1 : 10;
      const eff = r => r.avail * r.pStart;
      const room = Math.max(0, cap - g.filter(r => r.fixed).reduce((s, r) => s + eff(r), 0));
      const free = g.filter(r => !r.fixed && eff(r) > 0);
      const q = free.map(eff);
      const sum = a => a.reduce((s, v) => s + v, 0);
      if (sum(q) <= room + 1e-9) return;
      if (S.clubStartCapMode === 'unc') {
        for (let it = 0; it < 100; it++) { // each round either removes the whole excess or clamps someone at zero
          const excess = sum(q) - room;
          if (excess <= 1e-9) break;
          const u = q.map(v => v * (1 - v)), su = sum(u), sq = sum(q);
          q.forEach((v, i) => { q[i] = Math.max(0, v - excess * (su > 1e-12 ? u[i] / su : v / sq)); });
        }
      } else if (S.clubStartCapMode === 'logit') {
        // one shift d on the log-odds scale, found by bisection so the effective sum meets the cap: order-preserving,
        // nobody reaches zero, a nailed 0.97 moves less than a coin-flip in absolute terms
        const lo = free.map(r => { const v = clamp(r.pStart, 1e-4, 1 - 1e-4); return Math.log(v / (1 - v)); });
        const sumAt = d => free.reduce((s, r, i) => s + r.avail / (1 + Math.exp(d - lo[i])), 0);
        let a = 0, b = 1;
        while (sumAt(b) > room && b < 64) b *= 2;
        for (let it = 0; it < 60; it++) { const m = (a + b) / 2; if (sumAt(m) > room) a = m; else b = m; }
        free.forEach((r, i) => { q[i] = r.avail / (1 + Math.exp(b - lo[i])); });
      } else {
        const f = room / sum(q);
        q.forEach((v, i) => { q[i] = v * f; });
      }
      free.forEach((r, i) => {
        const ps = Math.min(r.pStart, q[i] / r.avail); // avail > 0 here; never raise
        r.pApp = clamp(ps + (r.pApp - r.pStart), 0, 1);
        r.pStart = ps;
      });
    });
  }

  function buildPlayers(D, S, T, F, FM) {
    const fpl = D.fpl;
    const scoring = fpl.scoring || {};
    const GOAL = scoring.goals_scored || { GKP: 10, DEF: 6, MID: 5, FWD: 4 };
    const CS = scoring.clean_sheets || { GKP: 4, DEF: 4, MID: 1, FWD: 0 };
    const ASSIST = scoring.assists != null ? scoring.assists : 3;
    const DC = scoring.defensive_contribution || { GKP: 0, DEF: 2, MID: 2, FWD: 2 };
    const nextGw = nextGameweek(fpl);
    const GWS = [];
    for (let g = nextGw; g < nextGw + 8 && g <= 38; g++) GWS.push(g);
    // projections also run to the end of the current chip window (GW19 in the first half, GW38 in the second),
    // so chip timing can see every week a chip could still be played in; the planning horizon itself stays at 8
    const chipStops = (fpl.chips || []).filter(c => c.start_event <= nextGw && c.stop_event >= nextGw).map(c => c.stop_event);
    const chipDeadline = chipStops.length ? Math.max(...chipStops) : GWS[GWS.length - 1];
    const GWSX = [];
    for (let g = nextGw; g <= Math.min(38, Math.max(chipDeadline, GWS[GWS.length - 1])); g++) GWSX.push(g);

    let prevSeason = null;
    Object.values(fpl.summaries || {}).forEach(s => (s.past || []).forEach(p => { if (!prevSeason || p.season > prevSeason) prevSeason = p.season; }));
    const cal = calibrate(D, FM, prevSeason);
    const goalCalib = S.goalCalib != null && S.goalCalib !== '' ? Number(S.goalCalib) : cal.goalCalib;
    const assistCalib = S.assistCalib != null && S.assistCalib !== '' ? Number(S.assistCalib) : cal.assistCalib;
    const penPerTeamSeason = S.penPerTeamSeason != null && S.penPerTeamSeason !== '' ? Number(S.penPerTeamSeason) : cal.penPerTeamSeason;
    const PEN_SHARE = { 1: 0.9, 2: 0.08, 3: 0.02 }; // share of the team's penalties by taker order, when on the pitch
    const penPerGame = penPerTeamSeason / 38;

    const medPrice = {};
    [1, 2, 3, 4].forEach(pos => { medPrice[pos] = median(fpl.elements.filter(p => p.element_type === pos).map(p => p.now_cost)); });

    // FPL adds a zero-minute history row for every player as soon as a gameweek's first match kicks off,
    // so a row for a fixture that has not finished is not evidence of anything: drop it unless he has minutes in it
    const doneFix = new Set((fpl.fixtures || []).filter(f => f.finished || f.finished_provisional).map(f => f.id));
    // position average per-90 rates of last season's regulars (900+ minutes): the target a pooled prior is pulled towards
    const posMean = {};
    [1, 2, 3, 4].forEach(pos => {
      const acc = { min: 0, xg: 0, xa: 0, bonus: 0 };
      fpl.elements.forEach(p => {
        if (p.element_type !== pos) return;
        const past = ((((fpl.summaries || {})[p.id] || {}).past) || []).find(x => x.season === prevSeason);
        if (!past || (past.min || 0) < 900) return;
        acc.min += past.min; acc.xg += Math.max(0, (past.xg != null ? past.xg : (past.g || 0) * 0.85) - 0.79 * (past.pm || 0));
        acc.xa += past.xa != null ? past.xa : (past.a || 0) * 0.8; acc.bonus += past.bonus || 0;
      });
      posMean[pos] = acc.min > 0 ? { xg90: acc.xg / acc.min * 90, xa90: acc.xa / acc.min * 90, bonus90: acc.bonus / acc.min * 90 } : null;
    });
    const players = {};
    // Two passes: the first works out each player's rates and start chance and stashes them; the club start cap then
    // sees every club whole; the second pass carries on from there (override, minutes, projections)
    const stage = [];
    fpl.elements.forEach(p => {
      const pos = p.element_type, posName = POS[pos];
      const roleSet = S.posOverride && S.posOverride[p.id] >= 1 && S.posOverride[p.id] <= 4 ? Number(S.posOverride[p.id]) : null;
      const rolePos = roleSet || pos;
      // plays-as (your override): scoring follows FPL's listing, priors follow the role. Choosing his own listing means
      // "new role in the same position" (a box-to-box midfielder moved to the wing): the same reset to the role average
      const oop = roleSet != null;
      const hd = S.priorWeightOverride && S.priorWeightOverride[p.id];
      const histOverride = hd === 'fast' || hd === 'none' ? hd : null; // your history dial: how much his prior counts against this season
      const s = (fpl.summaries || {})[p.id] || { h: [], past: [] };
      const hist = [...(s.h || [])].filter(h => (h.min || 0) > 0 || h.fix == null || doneFix.has(h.fix)).sort((a, b) => a.gw - b.gw);
      const past = (s.past || []).find(x => x.season === prevSeason) || null;
      const priceFactor = clamp(Math.pow(p.now_cost / (medPrice[pos] || p.now_cost), 1.5), 0.5, 2.5);
      const per90 = (v, m) => (m > 0 ? (v || 0) / m * 90 : 0);

      // ---- multi-season prior: last season plus up to two more, each season further back weighted by
      // olderSeasonWeight again. Measured 2026-09-11 (data/lookback_test.js): three seasons beat two beat one for
      // xG, xA and bonus, and the weight is flat between 0.5 and 1. A season needs 450+ minutes to count; a season
      // with fewer is skipped over but still costs a step of decay.
      const seasonYear = x => parseInt(String(x.season).slice(0, 4), 10);
      const seasonBefore = x => (s.past || []).find(y => seasonYear(x) - seasonYear(y) === 1) || null;
      const pooled = []; // [{x, w}], last season first at weight 1
      if (past) {
        pooled.push({ x: past, w: 1 });
        let cur = past, w = 1;
        for (let k = 2; k <= (S.lookbackSeasons || 1); k++) {
          const cand = seasonBefore(cur); if (!cand) break;
          w *= S.olderSeasonWeight; cur = cand;
          if ((cand.min || 0) >= 450 && w > 0) pooled.push({ x: cand, w });
        }
      }
      const past2 = pooled[1] ? pooled[1].x : null, past3 = pooled[2] ? pooled[2].x : null;
      const val = (x, key, fb) => (x[key] == null ? fb(x) : x[key]);
      const pool = (key, fb) => pooled.reduce((acc, q) => acc + q.w * val(q.x, key, fb), 0);
      const subAppsOf = x => Math.max(0, (x.min || 0) - 85 * (x.starts || 0)) / 20; // rough count of sub appearances
      // non-penalty xG for a past season: Fotmob deep stats where the file has them (snapshot), else xG minus missed pens
      const plS = FM.plSeasons[String(p.id)] || {};
      const npxgOf = x => (plS[x.season] && plS[x.season].npxg != null) ? plS[x.season].npxg
        : Math.max(0, (x.xg != null ? x.xg : (x.g || 0) * 0.85) - 0.79 * (x.pm || 0));
      const npxgExact = x => !!(plS[x.season] && plS[x.season].npxg != null);
      let PM = null;
      if (past) {
        const sumW = f => pooled.reduce((acc, q) => acc + q.w * f(q.x), 0);
        PM = {
          min: sumW(x => x.min || 0), games: sumW(() => 38),
          xg: sumW(npxgOf), npxgExact: pooled.every(q => npxgExact(q.x)),
          xa: pool('xa', x => (x.a || 0) * 0.8),
          bonus: pool('bonus', () => 0), sv: pool('sv', () => 0), yc: pool('yc', () => 0), starts: pool('starts', () => 0),
          subApps: sumW(subAppsOf), dc: 0, dcMin: 0, seasons: pooled.map(q => ({ season: q.x.season, min: q.x.min || 0, w: q.w })),
        };
        // defensive actions only exist from 2025/26, so pool them only from seasons that have them
        pooled.forEach(({ x, w }) => {
          const d = (x.cbi || 0) + (x.tkl || 0) + (pos >= 3 ? (x.rec || 0) : 0);
          if (x.cbi != null && d > 0) { PM.dc += w * d; PM.dcMin += w * x.min; }
        });
      }
      // start chance from history: "when fit" rate blended with the all-games rate by the injury-history dial
      const startPrior = (starts, games, subApps) => {
        const fit = starts / Math.max(1, starts + subApps);
        const raw = starts / Math.max(1, games);
        const iw = S.injuryHistoryWeight;
        return { pStart: clamp((1 - iw) * fit + iw * raw, 0.02, 0.98), pApp: clamp((1 - iw) * Math.min(1, fit + 0.1) + iw * Math.min(1, raw + 0.12), 0.05, 1) };
      };

      // this season totals (defensive contribution rule: DEF = CBI+T, MID/FWD add recoveries)
      const T0 = { min: 0, starts: 0, apps: 0, xg: 0, xa: 0, bonus: 0, sv: 0, dc: 0, yc: 0, g: 0, a: 0, bps: 0, pts: 0, cs: 0, startMins: 0, dcHits: 0, g60: 0, pm: 0 };
      const thr = DEFCON_THRESHOLD[pos];
      hist.forEach(h => {
        T0.min += h.min || 0; T0.starts += h.starts || 0; T0.apps += (h.min > 0 ? 1 : 0); T0.pm += h.pm || 0;
        T0.xg += h.xg || 0; T0.xa += h.xa || 0; T0.bonus += h.bonus || 0; T0.sv += h.sv || 0;
        const dc = (h.cbi || 0) + (h.tkl || 0) + (pos >= 3 ? (h.rec || 0) : 0);
        T0.dc += dc; if ((h.min || 0) >= 60) { T0.g60++; if (dc >= thr) T0.dcHits++; }
        T0.yc += h.yc || 0; T0.g += h.g || 0; T0.a += h.a || 0; T0.bps += h.bps || 0; T0.pts += h.pts || 0; T0.cs += h.cs || 0;
        if (h.starts) T0.startMins += h.min || 0;
      });

      // ---- prior selection: PL last season > other league last season (Fotmob) > position/price
      const fmPriorObj = FM.priors[String(p.id)] || null;
      // a youth-competition season (Premier League 2, U21 / U20 tournaments) is not a prior: Fotmob has no xG or xA for
      // them, so the attacking prior was zero at 450 minutes' weight, and the start rate is an academy side's (PL2 was
      // also read as factor 1.0 by leagueFactor's 'premier league' name fallback). Measured 2026-12-05 with the player
      // backtest, GW1-12: 31 players on such a season (29 PL2), 7 played Premier League minutes (14 starts in 362
      // player-weeks). Dropping it (they fall to the generic prior): GW1-3 start chance 0.240 -> 0.056 (started
      // 0.036), points bias +0.48 -> +0.15, RMSE 0.69 -> 0.41, start Brier 0.081 -> 0.022; all players GW1-12 start
      // Brier 0.1000 -> 0.0991, GW1-3 points RMSE 2.211 -> 2.207.
      const fmPr = fmPriorObj && fmPriorObj.primary && fmPriorObj.primary.min >= 450 && !youthComp(fmPriorObj.primary) ? fmPriorObj.primary : null;
      // a Premier League prior needs 450 pooled minutes; a player who barely played here last season but has a full
      // season elsewhere (loan, transfer) keeps the more recent other-league prior instead of an old PL season
      const hasPast = !!(PM && PM.min >= 450) && !(past && (past.min || 0) < 450 && fmPr);
      const fmPrevPL = FM.prev[p.id] || null;
      let prior, K, priorSrc, lf = 1;
      if (hasPast) {
        K = S.priorMins;
        priorSrc = 'Premier League ' + PM.seasons.map(q => q.season + (q.w < 1 ? ' ×' + q.w.toFixed(2) : '')).join(' + ') + ' (' + PM.seasons.map(q => q.min).join(' + ') + ' min)';
        const sp = startPrior(PM.starts, PM.games, PM.subApps);
        prior = {
          xg90: per90(PM.xg, PM.min), xa90: per90(PM.xa, PM.min), bonus90: per90(PM.bonus, PM.min),
          saves90: per90(PM.sv, PM.min),
          dc90: PM.dcMin > 0 ? per90(PM.dc, PM.dcMin) : POS_PRIOR.dc90[pos],
          yc90: per90(PM.yc, PM.min),
          pen90: fmPrevPL && fmPrevPL.min ? per90(fmPrevPL.penw || 0, fmPrevPL.min) : POS_PRIOR.pen90[pos],
          pStart: sp.pStart, pApp: sp.pApp,
          mps: PM.starts > 0 ? clamp((PM.min - PM.subApps * 20) / PM.starts, 60, 90) : 84,
        };
      } else if (fmPr) {
        lf = leagueFactor(fmPr) * S.leagueFactorScale;
        K = S.priorMinsForeign; priorSrc = fmPr.tournament + ' ' + fmPr.season + ' (' + Math.round(fmPr.min) + ' min, x' + lf.toFixed(2) + ')';
        const m = fmPr.min;
        prior = {
          xg90: per90(fmPr.npxg != null ? fmPr.npxg : fmPr.xg, m) * lf, xa90: per90(fmPr.xa, m) * lf,
          bonus90: POS_PRIOR.bonus90[pos] * priceFactor,
          saves90: pos === 1 ? per90(fmPr.saves, m) : 0,
          // Fotmob's season "Defensive actions" follows the FPL rule for Premier League seasons, but for other
          // competitions it is tackles + interceptions + blocks + clearances only, so MID/FWD need recoveries added
          dc90: fmPr.defact != null ? per90(pos >= 3 && fmPr.tid !== 47 ? fmPr.defact + (fmPr.rec || 0) : fmPr.defact, m) : POS_PRIOR.dc90[pos],
          yc90: per90(fmPr.yc, m), pen90: per90(fmPr.penw, m) * lf,
          pStart: clamp((1 - S.injuryHistoryWeight) * (fmPr.starts || 0) / Math.max(1, fmPr.mp || 0) + S.injuryHistoryWeight * (fmPr.starts || 0) / Math.max(fmPr.mp || 0, 34), 0.05, 0.95),
          pApp: clamp((1 - S.injuryHistoryWeight) * 0.95 + S.injuryHistoryWeight * ((fmPr.mp || 0) / Math.max(fmPr.mp || 0, 34) + 0.05), 0.1, 1),
          mps: fmPr.starts > 0 ? clamp(m / fmPr.starts, 60, 90) : 84,
        };
      } else {
        K = S.priorMins;
        priorSrc = 'position & price prior (' + (past ? 'under 450 Premier League minutes, on a club\'s books last season' : 'new to the league: no past-season data found') + ')';
        const priceRatio = p.now_cost / (medPrice[pos] || p.now_cost);
        const shift = past ? GENERIC_START_SHIFT.known : GENERIC_START_SHIFT.new;
        prior = {
          xg90: POS_PRIOR.xg90[pos] * priceFactor, xa90: POS_PRIOR.xa90[pos] * priceFactor, bonus90: POS_PRIOR.bonus90[pos] * priceFactor,
          saves90: POS_PRIOR.saves90[pos], dc90: POS_PRIOR.dc90[pos], yc90: POS_PRIOR.yc90[pos], pen90: POS_PRIOR.pen90[pos],
          pStart: clamp(clamp(0.25 + 0.5 * (priceRatio - 0.8), 0.15, 0.85) + shift, 0.02, 0.95),
          pApp: clamp(clamp(0.4 + 0.5 * (priceRatio - 0.8), 0.25, 1) + shift, 0.05, 1), mps: 84,
        };
      }
      // ---- out of position (your override): a defender playing as a winger, say. His history is for a different job,
      // so the attacking prior is reset to the average of the role he actually plays (scaled by price) and counts for
      // only S.oopPriorMins, so this season's numbers take over within a few games. Start chance, minutes, cards and
      // defensive actions keep his own history; FPL scoring still follows his listed position.
      if (oop) {
        K = S.oopPriorMins;
        const pfRole = clamp(Math.pow(p.now_cost / (medPrice[rolePos] || p.now_cost), 1.5), 0.5, 2.5);
        const base = posMean[rolePos] || { xg90: POS_PRIOR.xg90[rolePos], xa90: POS_PRIOR.xa90[rolePos], bonus90: POS_PRIOR.bonus90[rolePos] };
        prior = Object.assign({}, prior, { xg90: base.xg90 * pfRole, xa90: base.xa90 * pfRole, bonus90: base.bonus90 * pfRole, saves90: rolePos === 1 ? prior.saves90 : 0 });
        priorSrc = 'plays as ' + POS[rolePos] + (rolePos === pos ? ', new role' : '') + ' (your override): ' + POS[rolePos] + ' average rates scaled by price, counting ' + K + ' minutes against this season; was ' + priorSrc;
      }
      // ---- history dial (your override): plays-as decides what the prior is, this decides how much it counts.
      // 'fast' = his own prior at S.oopPriorMins, so this season takes over within a few games; 'none' = this season's
      // per-90 rates only (noisy, your call). Start chance and minutes already reset within three games and are not
      // touched; penalties won keep their own prior strength. With no minutes this season 'none' has nothing to use,
      // so the normal prior stays and histFallback says so.
      let histFallback = false;
      if (histOverride === 'fast') {
        K = S.oopPriorMins;
        priorSrc = priorSrc + ' [history: fast, counting ' + K + ' minutes against this season]';
      } else if (histOverride === 'none') {
        if (T0.min > 0) { K = 0; priorSrc = priorSrc + " [history: none, this season's rates only]"; }
        else { histFallback = true; priorSrc = priorSrc + ' [history: none, but no minutes this season yet, so the prior stands]'; }
      }
      prior.xg90 = clamp(prior.xg90, 0, 1.2); prior.xa90 = clamp(prior.xa90, 0, 0.8);
      // the pooled Premier League prior is pulled towards the position's average rate (Marcel-style regression to
      // the mean): measured on two seasons of FPL data, 900 pseudo-minutes cuts the next-season error for xG, xA and
      // bonus, for top attackers as much as anyone, because a player picked out for a high rate was on average a
      // little lucky. A 3,000-minute regular moves about 20%, a 900-minute squad player 50%.
      if (hasPast && !oop && S.priorShrinkMins > 0 && posMean[pos]) {
        const km = S.priorShrinkMins / 90, pmn = PM.min / 90;
        ['xg90', 'xa90', 'bonus90'].forEach(k => { prior[k] = (prior[k] * pmn + posMean[pos][k] * km) / (pmn + km); });
      }
      // penalties won are rare: shrink the prior itself towards the position rate
      const penPriorMins = hasPast ? (fmPrevPL && fmPrevPL.min ? fmPrevPL.min : 0) : (fmPr ? fmPr.min : 0);
      prior.pen90 = (prior.pen90 * penPriorMins / 90 + POS_PRIOR.pen90[pos] * S.priorMinsPens / 90) / (penPriorMins / 90 + S.priorMinsPens / 90);

      const shrink = (v, pr, k) => (v + pr * k / 90) / (T0.min / 90 + k / 90);
      const agg = FM.agg[p.id] || null;
      const penwThis = agg && agg.penw ? agg.penw : 0;
      const penTaker = p.penalties_order === 1;
      const penShare = pos === 1 ? 0 : (PEN_SHARE[p.penalties_order] || 0);
      // this season's non-penalty xG: Fotmob match data when it covers his minutes, else FPL's xG (which includes
      // about 0.79 per penalty taken) minus 0.79 x the penalties he is likely to have taken. FPL records missed
      // penalties but not scored ones, so the count is the larger of what his taker order and minutes imply
      // (penShare x penPerGame x minutes / 90, the same rate the projection adds back as penG) and what is known
      // (penalties scored per Fotmob, where the file has match events, plus missed). Before 2026-12-04 the fallback
      // took off known penalties only, which without Fotmob was the misses alone: a regular taker's penalties were
      // in his npxG rate and added again through penShare. Measured 2026-12-04 on GW14 (goals-based team ratings in
      // both): the 13 first-choice takers expected to play came down 0.05 to 0.33 EP, mean 0.18 (Fernandes 0.33)
      const aggCovers = agg && agg.npxg != null && Math.abs((agg.min || 0) - T0.min) <= 0.15 * T0.min + 10;
      const pensExp = penShare * penPerGame * T0.min / 90, pensKnown = ((agg && agg.penGoals) || 0) + T0.pm;
      const pensOff = Math.max(pensExp, pensKnown);
      T0.npxg = aggCovers ? agg.npxg : Math.max(0, T0.xg - 0.79 * pensOff);
      T0.pensOff = aggCovers ? null : pensOff;
      T0.npxgSrc = aggCovers ? 'Fotmob' : pensOff > 0
        ? 'xG minus ' + pensOff.toFixed(1) + ' pens, ' + (pensExp >= pensKnown ? 'expected for his taker order' : (agg && agg.penGoals ? 'scored and missed' : 'missed'))
        : 'xG, no pens';
      const kFor = key => { const mlt = PRIOR_K_MULT[key]; const f = typeof mlt === 'object' ? (mlt[rolePos] == null ? S.defGoalPriorMult : mlt[rolePos]) : mlt; return K * f; };
      // penalties won: this season's count only exists with Fotmob's leaderboard (FM.penwCur). Without it, shrinking
      // towards zero minutes-worth of "none won" would pull every rate to zero as minutes pile up, so the prior
      // stands alone (weight 1) until there is data again
      const rates = {
        xg90: shrink(T0.npxg, prior.xg90, kFor('xg90')), xa90: shrink(T0.xa, prior.xa90, kFor('xa90')), bonus90: shrink(T0.bonus, prior.bonus90, kFor('bonus90')),
        saves90: shrink(T0.sv, prior.saves90, kFor('saves90')), dc90: shrink(T0.dc, prior.dc90, kFor('dc90')), yc90: shrink(T0.yc, prior.yc90, kFor('yc90')),
        pen90: FM.penwCur ? shrink(penwThis, prior.pen90, S.priorMinsPens) : prior.pen90,
      };
      const wOf = k => (k / 90) / (T0.min / 90 + k / 90);
      const priorWeights = {}; ['xg90', 'xa90', 'bonus90', 'saves90', 'dc90', 'yc90'].forEach(k => { priorWeights[k] = wOf(kFor(k)); });
      priorWeights.pen90 = FM.penwCur ? wOf(S.priorMinsPens) : 1;
      const priorWeight = priorWeights.xg90; // share of the blended goal rate still coming from the prior

      // ---- minutes model, part 1: the start chance (the club cap below may still lower it)
      const recent = hist.slice(-3);
      const wts = [0.2, 0.3, 0.5].slice(3 - recent.length);
      const wsum = wts.reduce((a, b) => a + b, 0) || 1;
      let pStartThis = 0, pAppThis = 0;
      // a start hooked before the hour counts as 0.8 of a start: the manager sees him as the one to take off
      recent.forEach((h, i) => { pStartThis += wts[i] / wsum * (h.starts ? (h.min >= 60 ? 1 : 0.8) : 0); pAppThis += wts[i] / wsum * (h.min > 0 ? 1 : 0); });
      const nThis = hist.length;
      const wS = nThis / (nThis + S.startPriorGames);
      const pStart = wS * pStartThis + (1 - wS) * prior.pStart;
      const pApp = Math.max(pStart, wS * pAppThis + (1 - wS) * prior.pApp);
      const so = S.startOverride && S.startOverride[p.id];
      const startOverride = (so != null && so !== '' && !isNaN(Number(so))) ? clamp(Number(so) / 100, 0, 1) : null;
      // availability from FPL's flag: it multiplies everything downstream, so the club cap works on avail * pStart
      const chance = p.chance_of_playing_next_round;
      let avail;
      if (p.status === 'a') avail = chance == null ? 1 : chance / 100;
      else if (p.status === 'd') avail = chance == null ? 0.75 : chance / 100;
      else if (p.status === 'u') avail = 0;
      else avail = chance == null ? 0 : chance / 100;
      // everything the second pass needs; pStart and pApp may still be lowered by the club cap
      stage.push({ p, pos, posName, rolePos, oop, histOverride, histFallback, hist, past, past2, past3, PM, T0, prior, priorSrc, priorWeight, priorWeights, K, lf, fmPriorObj, fmPriorUsed: !hasPast && !!fmPr, fmPrevPL, rates, penTaker, penShare,
        team: p.team, avail, startOverride, fixed: startOverride != null, pStartRaw: pStart, pStart, pApp });
    });

    // ---- club start cap: only eleven start (see capClubStarts). Your start overrides are held fixed; nobody is raised
    if (S.clubStartCap) capClubStarts(stage, S);

    // ---- second pass: your start override, minutes, then the per-gameweek projections
    stage.forEach(st => {
      const { p, pos, posName, rolePos, oop, histOverride, histFallback, hist, past, past2, past3, PM, T0, prior, priorSrc, priorWeight, priorWeights, K, lf, fmPriorObj, fmPriorUsed, fmPrevPL, rates, penTaker, penShare, avail, startOverride, pStartRaw } = st;
      const thr = DEFCON_THRESHOLD[pos];
      const pStartModel = st.pStart; // the model's start chance after the club cap, before your override
      let pStart = st.pStart, pApp = st.pApp;
      if (startOverride != null) { pStart = startOverride; pApp = startOverride === 0 ? 0 : Math.max(pStart, pApp); }
      const excluded = !!(S.excluded && S.excluded[p.id]);
      const locked = !!(S.locked && S.locked[p.id]);
      // minutes when starting and the chance of an hour: the last three starts weighted 20/30/50%, blended with last
      // season at the same light weight as the start rate (minutes belong to the manager and squad, not the player)
      const starts3 = hist.filter(h => h.starts).slice(-3);
      const sw = [0.2, 0.3, 0.5].slice(3 - starts3.length), swsum = sw.reduce((a, b) => a + b, 0) || 1;
      let mpsThis = 0, p60This = 0;
      starts3.forEach((h, i) => { mpsThis += sw[i] / swsum * h.min; p60This += sw[i] / swsum * (h.min >= 60 ? 1 : 0); });
      const wM = starts3.length / (starts3.length + S.startPriorGames);
      const mpsModel = starts3.length ? wM * mpsThis + (1 - wM) * prior.mps : prior.mps;
      const p60Prior = clamp((prior.mps - 40) / 25, 0, 1);
      // p60Factor stays as the ceiling: injuries and red cards cut short even a nailed player's starts
      const p60Model = S.p60Factor * (starts3.length ? wM * p60This + (1 - wM) * p60Prior : p60Prior);
      const mo = S.minsOverride && S.minsOverride[p.id];
      const minsOverride = (mo != null && mo !== '' && !isNaN(Number(mo))) ? clamp(Number(mo), 1, 90) : null;
      const mps = minsOverride != null ? minsOverride : mpsModel;
      // chance of 60+ given a start: measured from his starts this season; an override replaces it with the ramp
      const p60cond = minsOverride != null ? S.p60Factor * clamp((mps - 40) / 25, 0, 1) : p60Model;
      const pSub = Math.max(0, pApp - pStart);
      const expMins = avail * (pStart * mps + pSub * S.subMins);
      const expMinsIfPlays = pApp > 0 ? (pStart * mps + pSub * S.subMins) / pApp : 0;
      const pPlay = avail * pApp;
      const p60 = avail * pStart * p60cond;
      // points distribution (see pointsDist): the share of his playing minutes that fall in the hour-plus branch, so
      // the per-minute components (goals, assists, bonus, cards) can be split between "played 60+" and "played under
      // an hour" in proportion to minutes. The hour-plus branch plays max(mps, 60) minutes; the short branch (a sub
      // appearance or a start hooked early) gets whatever makes the total expMins, held between 5 and 59
      const pUnder = Math.max(0, pPlay - p60);
      const mHour = clamp(mps, 60, 90) * p60;
      const mUnder = pUnder > 0 ? clamp((expMins - mHour) / pUnder, 5, 59) * pUnder : 0;
      const fHour = mHour + mUnder > 0 ? mHour / (mHour + mUnder) : 0;

      // ---- per-GW projections
      const ep = {}, comp = {}, fixByGw = {}, dist = {};
      const tfix = F.byTeam[p.team] || [];
      GWSX.forEach(gw => {
        const fx = tfix.filter(f => f.gw === gw);
        fixByGw[gw] = fx;
        let tot = 0;
        const c = { app: 0, goals: 0, penG: 0, assists: 0, penA: 0, cs: 0, gc: 0, saves: 0, dc: 0, bonus: 0, cards: 0, xMins: 0, pGoal: 0, pAssist: 0, pCS: 0, n: fx.length, xG: 0, xA: 0, pDC: 0, dcLam: 0 };
        const dp = [];
        fx.forEach(f => {
          const m = expMins / 90;
          const xG = rates.xg90 * m * f.attScale;                 // non-penalty
          const xA = rates.xa90 * m * f.attScale;
          const penG = penShare * penPerGame * m * S.penConversion; // penalties: one league-wide rate, by taker order
          const goals = xG * goalCalib + penG;
          const assistsOpen = xA * assistCalib;
          const penA = penTaker ? 0 : rates.pen90 * m * f.attScale * S.penConversion;
          const assists = assistsOpen + penA;
          const csPts = p60 * f.pCS * (CS[posName] || 0);
          const gcPts = (pos <= 2) ? -p60 * f.eGcHalf : 0;
          // saves pay floor(S/3): pPlay times the exact Poisson E[floor(S/3)] with S at his rate for the minutes he plays
          // when he plays, scaled by the opponent (a keeper plays the whole match or not at all). The linear E[S]/3 was
          // twice the mark: player backtest GW1-3 had keepers at 0.67 save points per game projected vs 0.34 actual.
          const lamSaves = pos === 1 ? rates.saves90 * (expMinsIfPlays / 90) * f.defScale : 0;
          const savePts = pos === 1 ? pPlay * expFloorDiv(lamSaves, 3) : 0;
          let dcPts = 0, pHit = 0;
          if (pos > 1 && (DC[posName] || 0) > 0) {
            const fixFactor = Math.pow(f.dcScale || 1, S.dcPossExponent);
            const lam = rates.dc90 * (expMinsIfPlays / 90) * fixFactor;
            pHit = 0.5 * poissonTail(thr, lam * 0.85) + 0.5 * poissonTail(thr, lam * 1.15);
            dcPts = (DC[posName] || 2) * pPlay * pHit * S.defconWeight;
            c.pDC = 1 - (1 - c.pDC) * (1 - pHit); c.dcLam += lam; c.dcFix = fixFactor;
          }
          const bonus = rates.bonus90 * m * Math.sqrt(f.attScale) * S.bonusWeight;
          const cards = -rates.yc90 * m;
          const app = 2 * p60 + 1 * Math.max(0, pPlay - p60);
          const total = app + goals * (GOAL[posName] || 4) + assists * ASSIST + csPts + gcPts + savePts + dcPts + bonus + cards;
          tot += total;
          c.app += app; c.goals += goals; c.penG += penG; c.assists += assists; c.penA += penA; c.cs += csPts; c.gc += gcPts; c.saves += savePts; c.dc += dcPts;
          c.bonus += bonus; c.cards += cards; c.xMins += expMins; c.xG += xG; c.xA += xA;
          c.pGoal = 1 - (1 - c.pGoal) * Math.exp(-goals);
          c.pAssist = 1 - (1 - c.pAssist) * Math.exp(-assists);
          c.pCS = Math.max(c.pCS, f.pCS);
          // the same numbers, kept for the points distribution: unconditional means for the per-minute components,
          // the fixture's goals-against rate, and the per-appearance rates for saves and the defensive threshold.
          // defconWeight scales the hit probability here (the projection scales the points): same mean below 1 / pHit
          dp.push({ pHour: p60, pUnder: Math.max(0, pPlay - p60), fHour, goals, assists, lamAg: f.lamAg, lamSaves,
            pDC: pHit > 0 ? clamp(pHit * S.defconWeight, 0, 1) : 0, bonus, yc: rates.yc90 * m });
        });
        ep[gw] = tot;
        comp[gw] = c;
        dist[gw] = dp;
      });
      let hEp = 0;
      for (let i = 0; i < S.horizon && i < GWS.length; i++) hEp += (ep[GWS[i]] || 0) * Math.pow(S.discount, i);
      players[p.id] = Object.assign({}, p, {
        pos, posName, rolePos, rolePosName: POS[rolePos], oop, histOverride, histFallback, hist, past, past2, past3, pastPool: PM, prevSeason, tot: T0, prior, priorSrc, priorWeight, priorWeights, priorK: K, leagueFactor: lf, fmPrior: fmPriorObj, fmPriorUsed, rates, penTaker,
        pStart, pStartModel, pStartRaw, pApp, pPlay, p60, p60cond, avail, mps, mpsModel, minsOverride, expMins, expMinsIfPlays, startOverride, excluded, locked,
        starts3: starts3.length, hour3: starts3.filter(h => h.min >= 60).length,
        ep, comp, fixByGw, hEp, epNext: ep[nextGw] || 0,
        dist, distPts: { goal: GOAL[posName] || 4, assist: ASSIST, cs: CS[posName] || 0, dc: pos > 1 && (DC[posName] || 0) > 0 ? DC[posName] : 0, gcDed: pos <= 2 },
        price: p.now_cost / 10, own: parseFloat(p.selected_by_percent) || 0,
        fm: FM.agg[p.id] || null, fmPrev: fmPrevPL,
        xg90This: T0.min > 0 ? T0.npxg / T0.min * 90 : null, xa90This: T0.min > 0 ? T0.xa / T0.min * 90 : null,
        xgRaw90This: T0.min > 0 ? T0.xg / T0.min * 90 : null, penShare, penPerGame,
        valueH: hEp / (p.now_cost / 10),
      });
      // next week's spread for every player with a fixture (the Database and captain columns); other weeks on demand
      const pl = players[p.id];
      pl.distNext = (fixByGw[nextGw] || []).length ? (d => ({ mean: d.mean, sd: d.sd, p10: d.p10, p2: d.p2 }))(pointsDist(pl, nextGw)) : null;
    });
    return { players, GWS, GWSX, chipDeadline, nextGw, prevSeason, GOAL, CS, ASSIST, DC, medPrice, calib: { goalCalib, assistCalib, penPerTeamSeason, measured: cal } };
  }

  // ---------------------------------------------------------------- squad
  function sellPrice(purchase, now) {
    if (purchase == null || purchase >= now) return now;
    return purchase + Math.floor((now - purchase) / 2);
  }
  // What the manager paid, from the public FPL feed (tenths): the latest transfer that brought him in; with none, he
  // has been held since the manager's first gameweek, so his price that week. For a GW1 start that is now_cost -
  // cost_change_start, which matched every player's GW1 price row on 2026-12-05 (610 of 610); a later start reads the
  // price row for that week. null when the transfer list is missing (sell price then falls back to the current price).
  function fplPurchase(D, entry, id) {
    if (!entry || !Array.isArray(entry.transfers)) return null;
    const t = entry.transfers.filter(x => x.element_in === id).sort((a, b) => b.time.localeCompare(a.time))[0];
    if (t) return t.element_in_cost;
    const first = ((entry.history || {}).current || [])[0];
    const el = (D.fpl.elements || []).find(e => e.id === id);
    if (!first || !el) return null;
    if (first.event <= 1 && el.cost_change_start != null) return el.now_cost - el.cost_change_start;
    const row = ((((D.fpl.summaries || {})[id] || {}).h) || []).find(r => r.gw >= first.event);
    return row && row.val != null ? row.val : null;
  }
  // the FPL feed's squad as it stands: last published picks plus any transfers FPL shows after them
  function fplFeedIds(entry) {
    if (!entry || entry.error || !entry.picks) return [];
    const ids = (entry.picks.picks || []).map(x => x.element);
    (entry.transfers || []).filter(t => t.event > entry.picks_event).sort((a, b) => a.time.localeCompare(b.time))
      .forEach(t => { const i = ids.indexOf(t.element_out); if (i >= 0) ids[i] = t.element_in; });
    return ids;
  }
  const userPurchase = (S, id) => (S.purchase && S.purchase[id] != null && S.purchase[id] !== '' ? Math.round(Number(S.purchase[id]) * 10) : null);

  // A manual squad (typed in, built from moves applied in the app, or a wildcard draft) carries its own bank and free
  // transfers, so the Settings bank / free-transfer overrides (which correct the FPL feed) do not apply to it: moves
  // start from the overridden bank and then move it. Purchase prices: yours from Settings, else the price paid for a
  // player bought in the app (ms.bought, tenths), else the FPL feed's for a player you hold there, else the current price.
  function buildManualSquad(D, S, P, entry) {
    const fpl = D.fpl, ms = S.manualSquad, nextGw = P.nextGw;
    const ids = ms.ids.slice();
    const bank = Math.round(Number(ms.bank || 0) * 10);
    const feed = fplFeedIds(entry);
    const purchase = {}, purchaseFpl = {}, sell = {};
    ids.forEach(id => {
      const bought = ms.bought && ms.bought[id] != null ? Number(ms.bought[id]) : null;
      purchaseFpl[id] = bought != null ? bought : feed.includes(id) ? fplPurchase(D, entry, id) : null;
      const u = userPurchase(S, id);
      purchase[id] = u != null ? u : purchaseFpl[id];
      sell[id] = sellPrice(purchase[id], P.players[id].now_cost);
    });
    const ok = entry && !entry.error;
    const hist = (ok && entry.history) || { current: [], chips: [] };
    const chipsUsed = (hist.chips || []).map(c => ({ name: c.name, event: c.event }));
    if (ms.wc && !chipsUsed.some(c => c.name === 'wildcard' && c.event === nextGw)) chipsUsed.push({ name: 'wildcard', event: nextGw });
    const chipDefs = fpl.chips || [];
    const chipsLeft = chipDefs.filter(c => c.stop_event >= nextGw && !chipsUsed.some(u => u.name === c.name && u.event >= c.start_event && u.event <= c.stop_event))
      .map(c => ({ name: c.name, start: c.start_event, stop: c.stop_event }));
    const ftRemaining = ms.wc ? 99 : Number(ms.ft != null && ms.ft !== '' ? ms.ft : 1);
    return {
      ids, picks: null, picksEvent: null, captain: null, vice: null, bank, bankComputed: bank, ftComputed: ftRemaining, purchase, purchaseFpl, sell,
      value: ids.reduce((a, id) => a + P.players[id].now_cost, 0), sellValue: ids.reduce((a, id) => a + sell[id], 0),
      ftAvail: ftRemaining, madeNow: 0, ftRemaining, chipsUsed, chipsLeft, later: [],
      info: ok ? entry.info : null, history: hist, activeChip: ms.wc ? 'wildcard' : null, teamCounts: countTeams(ids, P),
      manual: true, wcActive: !!ms.wc,
    };
  }

  function buildSquad(D, S, P) {
    const fpl = D.fpl, entry = fpl.entry;
    const ms = S.manualSquad;
    if (S.squadSource === 'manual' && ms && Array.isArray(ms.ids) && ms.ids.length === 15 && ms.ids.every(id => P.players[id])) return buildManualSquad(D, S, P, entry);
    if (!entry || entry.error || !entry.picks) return null;
    const picks = entry.picks.picks || [];
    const picksEvent = entry.picks_event;
    const nextGw = P.nextGw;
    const ids = picks.map(x => x.element);
    const capt = (picks.find(x => x.is_captain) || {}).element;
    const vice = (picks.find(x => x.is_vice_captain) || {}).element;
    const later = (entry.transfers || []).filter(t => t.event > picksEvent).sort((a, b) => a.time.localeCompare(b.time));
    let bankAdj = 0;
    later.forEach(t => {
      const i = ids.indexOf(t.element_out);
      if (i >= 0) ids[i] = t.element_in;
      bankAdj += (t.element_out_cost - t.element_in_cost);
    });
    const hist = entry.history || { current: [], chips: [] };
    const lastRow = (hist.current || []).slice(-1)[0] || {};
    const bankComputed = (lastRow.bank != null ? lastRow.bank : 0) + bankAdj;
    const bankOverridden = S.bankOverride != null && S.bankOverride !== '';
    const bank = bankOverridden ? Math.round(Number(S.bankOverride) * 10) : bankComputed;
    const purchase = {}, purchaseFpl = {};
    ids.forEach(id => {
      purchaseFpl[id] = fplPurchase(D, entry, id);
      const u = userPurchase(S, id);
      purchase[id] = u != null ? u : purchaseFpl[id];
    });
    const sell = {};
    ids.forEach(id => { sell[id] = sellPrice(purchase[id], P.players[id].now_cost); });
    const chipsBy = {};
    (hist.chips || []).forEach(c => { chipsBy[c.event] = c.name; });
    const byEvent = {};
    (hist.current || []).forEach(r => { byEvent[r.event] = r; });
    let avail = 1;
    for (let g = 2; g < nextGw; g++) {
      const used = (byEvent[g] || {}).event_transfers || 0;
      const chip = chipsBy[g];
      if (chip === 'wildcard' || chip === 'freehit') continue;
      avail = Math.min(5, Math.max(0, avail - used) + 1);
    }
    if (nextGw <= 1) avail = 99;
    const madeNow = later.filter(t => t.event === nextGw).length;
    const ftComputed = avail - madeNow;
    const ftOverridden = S.ftOverride != null && S.ftOverride !== '';
    const ftRemaining = ftOverridden ? Number(S.ftOverride) : ftComputed;
    const chipsUsed = (hist.chips || []).map(c => ({ name: c.name, event: c.event }));
    const chipDefs = fpl.chips || [];
    const chipsLeft = chipDefs.filter(c => c.stop_event >= nextGw && !chipsUsed.some(u => u.name === c.name && u.event >= c.start_event && u.event <= c.stop_event))
      .map(c => ({ name: c.name, start: c.start_event, stop: c.stop_event }));
    const value = ids.reduce((a, id) => a + P.players[id].now_cost, 0);
    const sellValue = ids.reduce((a, id) => a + sell[id], 0);
    return {
      ids, picks, picksEvent, captain: capt, vice, bank, bankComputed, bankOverridden, ftComputed, ftOverridden, purchase, purchaseFpl, sell, value, sellValue,
      ftAvail: avail, madeNow, ftRemaining, chipsUsed, chipsLeft, later,
      info: entry.info, history: hist, activeChip: entry.picks.active_chip, teamCounts: countTeams(ids, P),
    };
  }

  function countTeams(ids, P) {
    const c = {};
    ids.forEach(id => { const t = P.players[id].team; c[t] = (c[t] || 0) + 1; });
    return c;
  }

  // ---------------------------------------------------------------- XI selection & squad value
  function bestXI(ids, gw, P, opts) {
    opts = opts || {};
    const byPos = { 1: [], 2: [], 3: [], 4: [] };
    ids.forEach(id => { const p = P.players[id]; byPos[p.pos].push({ id, ep: p.ep[gw] || 0 }); });
    [1, 2, 3, 4].forEach(k => byPos[k].sort((a, b) => b.ep - a.ep));
    let best = null;
    FORMATIONS.forEach(([d, m, f]) => {
      if (byPos[2].length < d || byPos[3].length < m || byPos[4].length < f || byPos[1].length < 1) return;
      const xi = [byPos[1][0], ...byPos[2].slice(0, d), ...byPos[3].slice(0, m), ...byPos[4].slice(0, f)];
      const sum = xi.reduce((a, x) => a + x.ep, 0);
      if (!best || sum > best.sum) best = { xi, sum, formation: [d, m, f] };
    });
    if (!best) return { xi: [], bench: ids.slice(), sum: 0, total: 0, captain: null, capEp: 0, formation: null, benchSum: 0 };
    const cap = best.xi.reduce((a, x) => (x.ep > a.ep ? x : a), best.xi[0]);
    const xiIds = best.xi.map(x => x.id);
    const benchGk = byPos[1].slice(1).map(x => x.id);
    const benchOut = ids.filter(id => !xiIds.includes(id) && P.players[id].pos !== 1).sort((a, b) => (P.players[b].ep[gw] || 0) - (P.players[a].ep[gw] || 0));
    const bench = [...benchGk, ...benchOut];
    const benchSum = bench.reduce((a, id) => a + (P.players[id].ep[gw] || 0), 0);
    const capMult = opts.tripleCaptain ? 3 : 2;
    return { xi: xiIds, bench, sum: best.sum, total: best.sum + cap.ep * (capMult - 1) + (opts.benchBoost ? benchSum : 0),
      captain: cap.id, capEp: cap.ep, formation: best.formation, benchSum };
  }

  function squadValue(ids, P, S, gws) {
    const d = S && S.discount != null ? S.discount : DEFAULT_SETTINGS.discount;
    const bw = S && S.benchWeight != null ? S.benchWeight : DEFAULT_SETTINGS.benchWeight;
    let v = 0;
    const per = [];
    for (let i = 0; i < gws.length; i++) {
      const b = bestXI(ids, gws[i], P);
      per.push(b);
      // bench keeper only matters if the starting keeper misses out; outfield bench gets the dial's weight
      const gkMiss = b.xi.length ? 1 - P.players[b.xi[0]].pPlay : 1;
      let bench = 0;
      b.bench.forEach(id => { const p = P.players[id]; bench += (p.ep[gws[i]] || 0) * (p.pos === 1 ? Math.min(bw, gkMiss) + gkMiss * 0.5 : bw); });
      v += (b.total + bench) * Math.pow(d, i);
    }
    if (P.chipCtx) { const cp = chipPlan(ids, P, S, gws, per); if (cp) v += cp.total; }
    return v;
  }

  // ---------------------------------------------------------------- chips inside the squad valuation
  // Once the app attaches P.chipCtx (chip availability, deadlines, the Free Hit ceiling per week and the value of
  // saving each chip beyond the horizon), the squad value becomes chip-aware: for any squad the best week for each
  // available chip is solved inside the valuation, so transfer suggestions, wildcard drafts and the cost-of-switching
  // table all carry their own chip plan. Triple Captain adds the captain's points again in its week, Bench Boost the
  // bench's points (less the share the bench dial already counts), and a Free Hit replaces the squad's XI that week
  // with the best XI anyone could field within the budget (the ceiling, which does not depend on the squad). A chip
  // can be pinned to a week or saved (S.chipPlan); saving is worth the best week beyond the horizon for the current
  // squad. One chip per week. Chip weeks carry the same weekly discount as the XI values so the objective stays
  // coherent, which means the discount dial also decides how eager the model is to play a chip now rather than later.
  function chipPlan(ids, P, S, gws, per) {
    const ctx = P.chipCtx; if (!ctx || !ctx.avail) return null;
    const d = S && S.discount != null ? S.discount : DEFAULT_SETTINGS.discount;
    const bw = S && S.benchWeight != null ? S.benchWeight : DEFAULT_SETTINGS.benchWeight;
    const plan = (S && S.chipPlan) || {};
    const weeks = gws.map((gw, i) => ({ gw, i, b: per ? per[i] : bestXI(ids, gw, P), w: Math.pow(d, i) }));
    const within = (k, gw) => ctx.deadline[k] == null || gw <= ctx.deadline[k];
    const cand = {
      tc: weeks.filter(x => within('tc', x.gw)).map(x => ({ gw: x.gw, raw: x.b.capEp, v: x.b.capEp * x.w, id: x.b.captain })),
      bb: weeks.filter(x => within('bb', x.gw)).map(x => ({ gw: x.gw, raw: x.b.benchSum, v: x.b.benchSum * (1 - bw) * x.w })),
      fh: weeks.filter(x => within('fh', x.gw)).map(x => { const c = ctx.fhCeiling ? ctx.fhCeiling[x.gw] : null; return { gw: x.gw, raw: c != null ? c - x.b.total : null, v: c != null ? (c - x.b.total) * x.w : -Infinity, ceiling: c }; }),
    };
    const out = { total: 0, tc: null, bb: null, fh: null };
    const taken = new Set();
    const bestOf = k => cand[k].filter(x => !taken.has(x.gw) && x.v > -Infinity).sort((a, b) => b.v - a.v)[0] || null;
    const keys = ['tc', 'bb', 'fh'].filter(k => ctx.avail[k]);
    keys.sort((a, b) => ((bestOf(b) || { v: 0 }).v) - ((bestOf(a) || { v: 0 }).v)); // biggest chip first, so a week clash costs least
    keys.forEach(k => {
      const pin = plan[k], sv = (ctx.saveValue && ctx.saveValue[k]) || 0;
      let c = null;
      if (pin === 'save') c = { gw: null, v: sv, raw: null, saved: true };
      else if (typeof pin === 'number' && pin >= gws[0]) { // a pin to a week already gone counts as "model decides"
        if (gws.includes(pin) && !taken.has(pin)) { const f = cand[k].find(x => x.gw === pin); if (f) c = Object.assign({}, f, { pinned: true }); }
        else if (!gws.includes(pin)) c = { gw: pin, v: (ctx.beyond && ctx.beyond[k] && ctx.beyond[k][pin]) || 0, raw: null, saved: true, pinned: true };
      }
      if (!c) { const b = bestOf(k); c = b && b.v >= sv ? Object.assign({}, b) : { gw: null, v: sv, raw: null, saved: true }; }
      if (c.gw != null && gws.includes(c.gw)) taken.add(c.gw);
      out[k] = c; out.total += c.v;
    });
    return out;
  }
  // the Free Hit ceiling: the best XI anyone could field in each week within a budget (exclusions and locks respected)
  function fhCeilings(P, S, gws, budget) {
    const out = {};
    const saved = P.chipCtx; P.chipCtx = null; // the ceiling itself is chip-free
    try {
      gws.forEach(gw => { const o = optimiseSquadMulti(null, budget, P, S, [gw], { singleGw: gw, restarts: 2 })[0]; out[gw] = o ? bestXI(o.ids, gw, P).total : null; });
    } finally { P.chipCtx = saved; }
    return out;
  }
  // what the app attaches as P.chipCtx: which chips are playable now and until when, the ceilings, and for the
  // current squad the value of each chip in every week beyond the horizon (the value of waiting). Those later weeks
  // are discounted at S.chipWaitDiscount rather than the planning discount: the planning discount exists because
  // today's transfer matters less for a week you can still re-plan, but a chip you are holding can be timed for
  // exactly that week, so only the chance of the plan falling through (injury, rotation, form) should count.
  function chipContext(R, S, fhCeiling) {
    const SQ = R.SQ; if (!SQ) return null;
    const names = { '3xc': 'tc', bboost: 'bb', freehit: 'fh' };
    const avail = {}, deadline = {};
    (SQ.chipsLeft || []).forEach(c => { const k = names[c.name]; if (k && c.start <= R.nextGw) { avail[k] = true; deadline[k] = c.stop; } });
    const d = S.chipWaitDiscount != null ? S.chipWaitDiscount : DEFAULT_SETTINGS.chipWaitDiscount, bw = S.benchWeight != null ? S.benchWeight : DEFAULT_SETTINGS.benchWeight;
    const H = R.horizonGws, X = R.GWSX;
    const beyond = { tc: {}, bb: {}, fh: {} }, saveValue = { tc: 0, bb: 0, fh: 0 };
    X.forEach((gw, i) => {
      if (i < H.length) return;
      const b = bestXI(SQ.ids, gw, R.P), w = Math.pow(d, i);
      beyond.tc[gw] = b.capEp * w; beyond.bb[gw] = b.benchSum * (1 - bw) * w;
      const c = fhCeiling ? fhCeiling[gw] : null; beyond.fh[gw] = c != null ? (c - b.total) * w : 0;
      ['tc', 'bb', 'fh'].forEach(k => { if (deadline[k] == null || gw <= deadline[k]) saveValue[k] = Math.max(saveValue[k], beyond[k][gw]); });
    });
    return { avail, deadline, fhCeiling: fhCeiling || {}, beyond, saveValue, horizon: H.slice(), gwsX: X.slice() };
  }

  function feasibleTeams(ids, P) {
    const c = countTeams(ids, P);
    return Object.values(c).every(n => n <= 3);
  }

  // ---------------------------------------------------------------- transfer suggestions
  function candidatePool(P, pos, excludeIds, maxPrice, n) {
    return Object.values(P.players)
      .filter(p => p.pos === pos && !excludeIds.includes(p.id) && p.now_cost <= maxPrice && p.avail > 0.25 && p.status !== 'u' && !p.excluded)
      .sort((a, b) => b.hEp - a.hEp)
      .slice(0, n);
  }

  function suggestSingles(SQ, P, S, gws, limit) {
    const base = squadValue(SQ.ids, P, S, gws);
    const baseNext = bestXI(SQ.ids, gws[0], P).total;
    const hit = SQ.ftRemaining >= 1 ? 0 : 4;
    const res = [];
    SQ.ids.forEach(out => {
      const po = P.players[out];
      if (po.locked) return;
      const budget = SQ.sell[out] + SQ.bank;
      const pool = candidatePool(P, po.pos, SQ.ids, budget, 45);
      pool.forEach(pin => {
        const ids = SQ.ids.map(id => (id === out ? pin.id : id));
        if (!feasibleTeams(ids, P)) return;
        const v = squadValue(ids, P, S, gws);
        const vNext = bestXI(ids, gws[0], P).total;
        res.push({ out, in: pin.id, gain: v - base, gainNext: vNext - baseNext, hit, net: v - base - hit, bankAfter: budget - pin.now_cost });
      });
    });
    res.sort((a, b) => b.net - a.net);
    return { base, baseNext, hit, list: res.slice(0, limit || 20) };
  }

  function suggestDoubles(SQ, P, S, gws, limit) {
    const base = squadValue(SQ.ids, P, S, gws);
    const baseNext = bestXI(SQ.ids, gws[0], P).total;
    const hit = Math.max(0, 2 - Math.max(0, SQ.ftRemaining)) * 4;
    const res = [];
    const ids0 = SQ.ids;
    const poolCache = {};
    const poolFor = (pos, budget) => {
      const key = pos + ':' + budget;
      if (!poolCache[key]) poolCache[key] = candidatePool(P, pos, ids0, budget, 22);
      return poolCache[key];
    };
    for (let i = 0; i < ids0.length; i++) {
      for (let j = i + 1; j < ids0.length; j++) {
        const o1 = ids0[i], o2 = ids0[j];
        const p1 = P.players[o1], p2 = P.players[o2];
        if (p1.locked || p2.locked) continue;
        const budget = SQ.sell[o1] + SQ.sell[o2] + SQ.bank;
        const pool1 = poolFor(p1.pos, budget), pool2 = poolFor(p2.pos, budget);
        for (const a of pool1) {
          for (const b of pool2) {
            if (a.id === b.id) continue;
            if (a.now_cost + b.now_cost > budget) continue;
            const ids = ids0.map(id => (id === o1 ? a.id : id === o2 ? b.id : id));
            if (!feasibleTeams(ids, P)) continue;
            const v = squadValue(ids, P, S, gws);
            const gain = v - base;
            if (res.length >= 400 && gain - hit <= res[res.length - 1].net) continue;
            const vNext = bestXI(ids, gws[0], P).total;
            res.push({ out: [o1, o2], in: [a.id, b.id], gain, gainNext: vNext - baseNext, hit, net: gain - hit, bankAfter: budget - a.now_cost - b.now_cost });
            if (res.length > 800) { res.sort((x, y) => y.net - x.net); res.length = 400; }
          }
        }
      }
    }
    res.sort((x, y) => y.net - x.net);
    const seen = new Set(); const out = [];
    for (const r of res) { const k = [...r.out].sort().join() + '|' + [...r.in].sort().join(); if (seen.has(k)) continue; seen.add(k); out.push(r); if (out.length >= (limit || 20)) break; }
    return { base, baseNext, hit, list: out };
  }

  // best replacements for one specific player in the squad
  function suggestReplacements(SQ, P, S, gws, outId, limit) {
    const base = squadValue(SQ.ids, P, S, gws);
    const baseNext = bestXI(SQ.ids, gws[0], P).total;
    const hit = SQ.ftRemaining >= 1 ? 0 : 4;
    const po = P.players[outId];
    const budget = SQ.sell[outId] + SQ.bank;
    const pool = candidatePool(P, po.pos, SQ.ids, budget, 60);
    const res = [];
    pool.forEach(pin => {
      const ids = SQ.ids.map(id => (id === outId ? pin.id : id));
      if (!feasibleTeams(ids, P)) return;
      const v = squadValue(ids, P, S, gws);
      const vNext = bestXI(ids, gws[0], P).total;
      res.push({ out: outId, in: pin.id, gain: v - base, gainNext: vNext - baseNext, hit, net: v - base - hit, bankAfter: budget - pin.now_cost, feasible: true, teamsOk: true });
    });
    res.sort((a, b) => b.net - a.net);
    return { base, baseNext, hit, list: res.slice(0, limit || 10) };
  }

  // which squad player to sell to bring in one specific target
  function suggestSells(SQ, P, S, gws, inId) {
    const pin = P.players[inId];
    const base = squadValue(SQ.ids, P, S, gws);
    const baseNext = bestXI(SQ.ids, gws[0], P).total;
    const hit = SQ.ftRemaining >= 1 ? 0 : 4;
    const res = [];
    SQ.ids.forEach(out => {
      const po = P.players[out];
      if (po.pos !== pin.pos || po.locked) return;
      const budget = SQ.sell[out] + SQ.bank;
      const ids = SQ.ids.map(id => (id === out ? inId : id));
      const teamsOk = feasibleTeams(ids, P);
      const v = squadValue(ids, P, S, gws);
      const vNext = bestXI(ids, gws[0], P).total;
      res.push({ out, in: inId, gain: v - base, gainNext: vNext - baseNext, hit, net: v - base - hit, bankAfter: budget - pin.now_cost,
        feasible: teamsOk && pin.now_cost <= budget, teamsOk });
    });
    res.sort((a, b) => b.net - a.net);
    return { base, baseNext, hit, list: res };
  }

  function evaluateTransfer(SQ, P, S, gws, outs, ins) {
    const base = squadValue(SQ.ids, P, S, gws);
    const baseNext = bestXI(SQ.ids, gws[0], P).total;
    let ids = SQ.ids.slice();
    let budget = SQ.bank;
    outs.forEach((o, i) => { const k = ids.indexOf(o); if (k >= 0) { ids[k] = ins[i]; budget += SQ.sell[o] - P.players[ins[i]].now_cost; } });
    const hit = Math.max(0, outs.length - Math.max(0, SQ.ftRemaining)) * 4;
    const v = squadValue(ids, P, S, gws);
    const vNext = bestXI(ids, gws[0], P).total;
    return { ids, gain: v - base, gainNext: vNext - baseNext, hit, net: v - base - hit, bankAfter: budget,
      feasible: feasibleTeams(ids, P) && budget >= 0, teamsOk: feasibleTeams(ids, P) };
  }

  // hill-climbing squad optimiser (wildcard / free hit)
  function optimiseSquad(startIds, budget, P, S, gws, opts) {
    opts = opts || {};
    const objective = (ids) => (opts.singleGw != null ? bestXI(ids, opts.singleGw, P, opts.xiOpts).total : squadValue(ids, P, S, gws));
    const ids = startIds.slice();
    const pools = {};
    const epKey = opts.singleGw != null ? (p => p.ep[opts.singleGw] || 0) : (p => p.hEp);
    [1, 2, 3, 4].forEach(pos => {
      const all = Object.values(P.players).filter(p => p.pos === pos && p.avail > 0.25 && p.status !== 'u' && !p.excluded);
      const byEp = [...all].sort((a, b) => epKey(b) - epKey(a)).slice(0, pos === 1 ? 20 : 45);
      const cheap = [...all].filter(p => p.expMins > 45).sort((a, b) => a.now_cost - b.now_cost || epKey(b) - epKey(a)).slice(0, 12);
      const map = {};
      [...byEp, ...cheap].forEach(p => { map[p.id] = p; });
      pools[pos] = Object.values(map);
    });
    let cur = objective(ids);
    let curCost = ids.reduce((a, id) => a + P.players[id].now_cost, 0);
    for (let iter = 0; iter < 80; iter++) {
      let bestSwap = null;
      for (let i = 0; i < ids.length; i++) {
        const out = ids[i]; const po = P.players[out];
        for (const pin of pools[po.pos]) {
          if (ids.includes(pin.id)) continue;
          const cost = curCost - po.now_cost + pin.now_cost;
          if (cost > budget) continue;
          const trial = ids.slice(); trial[i] = pin.id;
          if (!feasibleTeams(trial, P)) continue;
          const v = objective(trial);
          const gain = v - cur;
          if (gain > 1e-6 && (!bestSwap || gain > bestSwap.gain)) bestSwap = { i, pin: pin.id, gain, cost, v };
        }
      }
      if (!bestSwap) break;
      ids[bestSwap.i] = bestSwap.pin; cur = bestSwap.v; curCost = bestSwap.cost;
    }
    return { ids, value: cur, cost: curCost };
  }

  // ---- stronger optimiser: single + pair swaps, several starts, deterministic restarts ----
  function seededRng(seed) {
    let a = seed >>> 0;
    return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  function buildPools(P, epKey, detailed) {
    const pools = {}, small = {};
    [1, 2, 3, 4].forEach(pos => {
      const all = Object.values(P.players).filter(p => p.pos === pos && p.avail > 0.25 && p.status !== 'u' && !p.excluded);
      const byEp = [...all].sort((a, b) => epKey(b) - epKey(a));
      // cheapest options whether or not they play (bench fodder), plus the cheapest who do play (auto-sub cover)
      const cheapest = [...all].sort((a, b) => a.now_cost - b.now_cost || epKey(b) - epKey(a));
      const cheapPlaying = cheapest.filter(p => p.expMins > 45);
      const map = {};
      [...byEp.slice(0, pos === 1 ? 20 : (detailed ? 60 : 45)), ...cheapest.slice(0, 10), ...cheapPlaying.slice(0, 10)].forEach(p => { map[p.id] = p; });
      pools[pos] = Object.values(map);
      const m2 = {};
      const nTop = detailed ? (pos === 1 ? 7 : 13) : (pos === 1 ? 5 : 9);
      [...byEp.slice(0, nTop), ...cheapest.slice(0, detailed ? 3 : 2), ...cheapPlaying.slice(0, detailed ? 3 : 2)].forEach(p => { m2[p.id] = p; });
      small[pos] = Object.values(m2);
    });
    return { pools, small };
  }
  // simulated annealing: random single swaps, occasionally accepting a worse squad, to walk off local peaks
  function anneal(startIds, budget, P, objective, pools, rng, iters, T0, T1) {
    const cur = startIds.slice();
    let curV = objective(cur), curCost = squadCost(cur, P);
    let best = cur.slice(), bestV = curV;
    for (let it = 0; it < iters; it++) {
      const T = T0 * Math.pow(T1 / T0, it / iters);
      const i = Math.floor(rng() * cur.length);
      const po = P.players[cur[i]];
      if (po.locked) continue;
      const pool = pools[po.pos];
      const pin = pool[Math.floor(rng() * pool.length)];
      if (cur.includes(pin.id)) continue;
      const cost = curCost - po.now_cost + pin.now_cost;
      if (cost > budget) continue;
      const prev = cur[i]; cur[i] = pin.id;
      if (!feasibleTeams(cur, P)) { cur[i] = prev; continue; }
      const v = objective(cur);
      const d = v - curV;
      if (d >= 0 || rng() < Math.exp(d / T)) { curV = v; curCost = cost; if (v > bestV) { bestV = v; best = cur.slice(); } }
      else cur[i] = prev;
    }
    return best;
  }
  function squadCost(ids, P) { return ids.reduce((a, id) => a + P.players[id].now_cost, 0); }
  // make sure every locked player is in the squad (replacing the weakest unlocked player of his position)
  function enforceLocks(ids, P) {
    Object.values(P.players).filter(p => p.locked && !ids.includes(p.id)).forEach(lp => {
      let worst = -1, worstEp = Infinity;
      for (let i = 0; i < ids.length; i++) {
        const q = P.players[ids[i]];
        if (q.pos !== lp.pos || q.locked) continue;
        if (q.hEp < worstEp) { worstEp = q.hEp; worst = i; }
      }
      if (worst >= 0) ids[worst] = lp.id;
    });
    return ids;
  }
  function repair(ids, budget, P, pools) {
    // fix club limits and budget by swapping in cheap players
    for (let guard = 0; guard < 30; guard++) {
      const counts = countTeams(ids, P);
      const badTeam = Object.keys(counts).find(t => counts[t] > 3);
      const over = squadCost(ids, P) > budget;
      if (!badTeam && !over) return true;
      let bestI = -1, bestPin = null, bestScore = -Infinity;
      for (let i = 0; i < ids.length; i++) {
        const po = P.players[ids[i]];
        if (po.locked) continue;
        if (badTeam && po.team !== Number(badTeam)) continue;
        for (const pin of pools[po.pos]) {
          if (ids.includes(pin.id)) continue;
          if (badTeam && pin.team === Number(badTeam)) continue;
          const trial = ids.slice(); trial[i] = pin.id;
          if (!badTeam && !feasibleTeams(trial, P)) continue;
          if (badTeam && (countTeams(trial, P)[pin.team] || 0) > 3) continue;
          const saving = po.now_cost - pin.now_cost;
          const score = over ? saving : -(pin.now_cost) ; // when over budget prefer biggest saving, else cheapest legal swap
          if (score > bestScore) { bestScore = score; bestI = i; bestPin = pin.id; }
        }
      }
      if (bestI < 0) return false;
      ids[bestI] = bestPin;
    }
    return squadCost(ids, P) <= budget && feasibleTeams(ids, P);
  }
  function climb(startIds, budget, P, objective, pools, small, usePairs) {
    const ids = startIds.slice();
    let cur = objective(ids);
    let curCost = squadCost(ids, P);
    let pairPasses = 0;
    for (let iter = 0; iter < 150; iter++) {
      let best = null;
      for (let i = 0; i < ids.length; i++) {
        const po = P.players[ids[i]];
        if (po.locked) continue;
        for (const pin of pools[po.pos]) {
          if (ids.includes(pin.id)) continue;
          const cost = curCost - po.now_cost + pin.now_cost;
          if (cost > budget) continue;
          const trial = ids.slice(); trial[i] = pin.id;
          if (!feasibleTeams(trial, P)) continue;
          const v = objective(trial);
          if (v - cur > 1e-6 && (!best || v > best.v)) best = { trial, v, cost };
        }
      }
      if (!best && usePairs && pairPasses < 3) {
        pairPasses++;
        for (let i = 0; i < ids.length; i++) {
          for (let j = i + 1; j < ids.length; j++) {
            const pi = P.players[ids[i]], pj = P.players[ids[j]];
            if (pi.locked || pj.locked) continue;
            for (const a of small[pi.pos]) {
              if (ids.includes(a.id)) continue;
              for (const b of small[pj.pos]) {
                if (a.id === b.id || ids.includes(b.id)) continue;
                const cost = curCost - pi.now_cost - pj.now_cost + a.now_cost + b.now_cost;
                if (cost > budget) continue;
                const trial = ids.slice(); trial[i] = a.id; trial[j] = b.id;
                if (!feasibleTeams(trial, P)) continue;
                const v = objective(trial);
                if (v - cur > 1e-6 && (!best || v > best.v)) best = { trial, v, cost };
              }
            }
          }
        }
      }
      if (!best) break;
      for (let k = 0; k < 15; k++) ids[k] = best.trial[k];
      cur = best.v; curCost = best.cost;
    }
    return { ids, value: cur, cost: curCost };
  }
  function greedyValueStart(P, budget, epKey, pools) {
    // fill quotas by EP per £ then let the climber upgrade
    const quota = { 1: 2, 2: 5, 3: 5, 4: 3 };
    const ids = [], cnt = {};
    let cost = 0;
    const cand = [].concat(pools[1], pools[2], pools[3], pools[4]).sort((a, b) => epKey(b) / b.now_cost - epKey(a) / a.now_cost);
    const need = Object.assign({}, quota);
    for (const p of cand) {
      if (need[p.pos] <= 0 || (cnt[p.team] || 0) >= 3 || ids.includes(p.id)) continue;
      ids.push(p.id); cnt[p.team] = (cnt[p.team] || 0) + 1; need[p.pos]--; cost += p.now_cost;
    }
    repair(ids, budget, P, pools);
    return ids;
  }
  function optimiseSquadMulti(startIds, budget, P, S, gws, opts) {
    opts = opts || {};
    const objective = (ids) => (opts.singleGw != null ? bestXI(ids, opts.singleGw, P, opts.xiOpts).total : squadValue(ids, P, S, gws));
    const epKey = opts.singleGw != null ? (p => p.ep[opts.singleGw] || 0) : (p => p.hEp);
    const detailed = !!opts.detailed;
    const { pools, small } = buildPools(P, epKey, detailed);
    const results = [], seen = new Set();
    const valid = ids => Array.isArray(ids) && ids.length === 15 && ids.every(id => P.players[id]);
    const run = (ids) => {
      const s = enforceLocks(ids.slice(), P);
      if (!repair(s, budget, P, pools)) return null;
      const r = climb(s, budget, P, objective, pools, small, opts.pairs !== false);
      const key = [...r.ids].sort((a, b) => a - b).join(',');
      if (!seen.has(key)) { seen.add(key); results.push(r); }
      return r;
    };
    if (valid(startIds)) run(startIds);
    (opts.extraStarts || []).forEach(s => { if (valid(s)) run(s); }); // warm starts: previous drafts, locked drafts, etc.
    run(cheapStart(P));
    run(greedyValueStart(P, budget, epKey, pools));
    const rng = seededRng(20260904);
    const perturb = (n) => {
      for (let k = 0; k < n; k++) {
        results.sort((a, b) => b.value - a.value);
        const base = results[Math.min(k % 2, results.length - 1)].ids.slice(); // alternate between the top two
        for (let m = 0; m < (detailed ? 4 : 3); m++) {
          const i = Math.floor(rng() * 15);
          if (P.players[base[i]].locked) continue;
          const pool = pools[P.players[base[i]].pos];
          const pick = pool[Math.floor(rng() * pool.length)];
          if (!base.includes(pick.id)) base[i] = pick.id;
        }
        run(base);
      }
    };
    perturb(opts.restarts != null ? opts.restarts : 5);
    if (detailed) {
      results.sort((a, b) => b.value - a.value);
      const seeds = [results[0].ids, (results[1] || results[0]).ids, cheapStart(P), greedyValueStart(P, budget, epKey, pools), (results[2] || results[0]).ids];
      seeds.forEach(seed => {
        const s = enforceLocks(seed.slice(), P);
        if (!repair(s, budget, P, pools)) return;
        run(anneal(s, budget, P, objective, pools, rng, opts.annealIters || 20000, 1.5, 0.05));
      });
      perturb(10);
    }
    results.sort((a, b) => b.value - a.value);
    return results;
  }
  // for each player in a draft: the best alternative and what the draft loses by switching
  function draftAlternatives(ids, budget, P, S, gws) {
    const objective = (x) => squadValue(x, P, S, gws);
    const base = objective(ids);
    const cost = squadCost(ids, P);
    const { pools } = buildPools(P, p => p.hEp);
    const xiPerGw = gws.map(gw => bestXI(ids, gw, P).xi);
    return ids.map((id, i) => {
      const po = P.players[id];
      const xiWeeks = xiPerGw.filter(xi => xi.includes(id)).length;
      if (po.locked) return { id, alt: null, loss: null, xiWeeks, weeks: gws.length, locked: true };
      let best = null;
      for (const pin of pools[po.pos]) {
        if (ids.includes(pin.id)) continue;
        if (cost - po.now_cost + pin.now_cost > budget) continue;
        const trial = ids.slice(); trial[i] = pin.id;
        if (!feasibleTeams(trial, P)) continue;
        const v = objective(trial);
        if (!best || v > best.v) best = { id: pin.id, v };
      }
      return { id, alt: best ? best.id : null, loss: best ? base - best.v : null, xiWeeks, weeks: gws.length };
    });
  }

  function cheapStart(P) {
    const quota = { 1: 2, 2: 5, 3: 5, 4: 3 };
    const ids = [];
    const cnt = {};
    [1, 2, 3, 4].forEach(pos => {
      const cheap = Object.values(P.players).filter(p => p.pos === pos && p.avail > 0.25 && p.status !== 'u' && !p.excluded && p.expMins > 45).sort((a, b) => a.now_cost - b.now_cost || b.hEp - a.hEp);
      let need = quota[pos];
      for (const p of cheap) { if (need <= 0) break; if ((cnt[p.team] || 0) >= 3) continue; ids.push(p.id); cnt[p.team] = (cnt[p.team] || 0) + 1; need--; }
    });
    return ids;
  }

  // ---------------------------------------------------------------- entry point
  function build(D, settings) {
    const S = Object.assign({}, DEFAULT_SETTINGS, settings || {});
    const T = buildTeams(D, S);
    const F = buildFixtures(D, S, T);
    const FM = buildFotmob(D, T);
    const P = buildPlayers(D, S, T, F, FM);
    const SQ = buildSquad(D, S, P);
    return { S, T, F, FM, P, SQ, teams: T.teams, players: P.players, GWS: P.GWS, nextGw: P.nextGw,
      horizonGws: P.GWS.slice(0, S.horizon), GWSX: P.GWSX, chipDeadline: P.chipDeadline, calib: P.calib, L: T.L, homeAdv: T.homeAdv, market: T.market };
  }

  global.FPLModel = { build, DEFAULT_SETTINGS, POS, FORMATIONS, bestXI, squadValue, suggestSingles, suggestDoubles,
    evaluateTransfer, suggestReplacements, suggestSells, optimiseSquad, optimiseSquadMulti, draftAlternatives, enforceLocks, cheapStart, sellPrice, poissonProbs, expectedHalfFloor, expFloorDiv, poissonTail, DEFCON_THRESHOLD,
    leagueFactor, youthComp, LEAGUE_FACTORS, PRIOR_K_MULT, GENERIC_START_SHIFT, marketLambdas, marketRatings, chipPlan, fhCeilings, chipContext, pointsDist, pointsDistScaled,
    crowdCaptain, pBeats, captainFraming };
})(typeof window !== 'undefined' ? window : globalThis);
