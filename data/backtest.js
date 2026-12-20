// Backtest of the fixture xG model against the closing betting market and against what happened.
//   node data/backtest.js
//
// Part 1, this season, out of sample: for every finished Premier League match the model's expected goals for
// each side are rebuilt from data available BEFORE that gameweek (earlier fixtures, Fotmob match xG, results)
// and scored against the goals and the Opta xG that followed, next to the closing market's implied expected
// goals (football-data.co.uk market-average closing 1X2 and over/under 2.5 prices, overround removed, inverted
// through independent Poissons) and a no-ratings baseline (league average with the home factor only).
//
// Part 2, past seasons, goals only: where a team's starting strength should come from and how many games it
// should count for. A goals-only version of the same rating (updated match by match, venue-adjusted) is run
// through each finished season for a range of prior weights and scored by Poisson log-likelihood per match,
// once with last season's goals as the starting point (promoted clubs get the bottom three) and once with the
// betting market's ratings, refitted before every matchday to the closing odds of the season's earlier matches.
// Goals are noisier than xG, so the best weight here is an upper bound for the xG-based model.
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const D = JSON.parse(fs.readFileSync(path.join(__dirname, 'fpl_data.json'), 'utf8'));
require(path.join(root, 'model.js'));
const M = globalThis.FPLModel;
const fd = D.fd || {};
if (!fd.ok) { console.log('No football-data.co.uk data in fpl_data.json: run refresh.py first.'); process.exit(1); }

const pad = (s, n) => String(s).padEnd(n);
const f2 = x => (x == null ? '–' : x.toFixed(2));
const f3 = x => (x == null ? '–' : x.toFixed(3));
const mean = a => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : null);
function logPois(k, lam) { lam = Math.max(lam, 0.02); let s = -lam + k * Math.log(lam); for (let i = 2; i <= k; i++) s -= Math.log(i); return s; }

// ---- market-implied expected goals from 1X2 and over/under 2.5 prices (independent Poissons), from model.js
const marketLambdas = M.marketLambdas;

// =============================================================== Part 1: this season, out of sample
const codes = Object.keys(fd.seasons).sort();
const curCode = codes[codes.length - 1];
const curRows = fd.seasons[curCode] || [];
const rowByPair = {};
curRows.forEach(r => { if (r.h && r.a) rowByPair[r.h + '-' + r.a] = r; });
const finished = D.fpl.fixtures.filter(f => f.finished && f.event);
const gws = [...new Set(finished.map(f => f.event))].sort((a, b) => a - b);
const TS = id => (D.fpl.teams.find(t => t.id === id) || {}).short_name || id;

function asOf(gw) { // the data file as it would have looked before this gameweek kicked off
  const firstKo = D.fpl.fixtures.filter(f => f.event === gw).map(f => f.kickoff_time).sort()[0] || '9999';
  const cutoff = firstKo.slice(0, 10);
  return Object.assign({}, D, {
    fpl: Object.assign({}, D.fpl, { fixtures: D.fpl.fixtures.map(f => (f.event >= gw ? Object.assign({}, f, { finished: false, finished_provisional: false, started: false, team_h_score: null, team_a_score: null }) : f)) }),
    fotmob: Object.assign({}, D.fotmob || {}, { matches: ((D.fotmob || {}).matches || []).filter(m => (m.utc || '').slice(0, 10) < cutoff) }),
    fd: Object.assign({}, fd, { seasons: Object.assign({}, fd.seasons, { [curCode]: curRows.filter(r => r.d && r.d < cutoff) }) }),
  });
}

const variants = [
  { name: 'model, defaults', S: {} }, // market start, xG only, prior worth 10 games
  { name: 'old: last-season start, xG 0.8', S: { teamPrior: 'lastSeason', xgWeight: 0.8 } },
  { name: 'last-season start, xG only', S: { teamPrior: 'lastSeason' } },
  { name: 'market start, 5 games', S: { priorGames: 5 } },
  { name: 'market start, 20 games', S: { priorGames: 20 } },
  { name: 'market start, 40 games', S: { priorGames: 40 } },
  { name: 'market start only (1000)', S: { priorGames: 1000 } },
  { name: 'xG weight 0.8', S: { xgWeight: 0.8 } },
  { name: 'home factor fixed 1.12', S: { homeAdv: 1.12 } },
];
const records = []; // one per match: actuals, market, baseline, each variant's lambdas
console.log(`PART 1: this season (${curCode.slice(0, 2)}/${curCode.slice(2)}), ${finished.length} finished matches over GW ${gws.join(', ')}; every projection uses only data from before that gameweek\n`);
gws.forEach(gw => {
  const D2 = asOf(gw);
  const builds = variants.map(v => M.build(D2, v.S));
  const base = builds[0];
  finished.filter(f => f.event === gw).forEach(f => {
    const row = rowByPair[f.team_h + '-' + f.team_a];
    const rec = { gw, h: f.team_h, a: f.team_a, hg: f.team_h_score, ag: f.team_a_score, hxg: row && row.hxg != null ? row.hxg : null, axg: row && row.axg != null ? row.axg : null,
      mkt: row ? marketLambdas(row.o) : null, base: { h: base.L * base.homeAdv.factor, a: base.L / base.homeAdv.factor }, v: [] };
    builds.forEach(B => { const fx = B.F.all.find(x => x.id === f.id); rec.v.push(fx ? { h: fx.lamH, a: fx.lamA } : null); });
    records.push(rec);
  });
});

function score(getLam) { // getLam(rec) -> {h, a} or null
  const ll = [], se = [], dm = [];
  records.forEach(r => {
    const l = getLam(r); if (!l) return;
    ll.push(logPois(r.hg, l.h) + logPois(r.ag, l.a));
    if (r.hxg != null) { se.push((l.h - r.hxg) ** 2, (l.a - r.axg) ** 2); }
    if (r.mkt) dm.push(Math.abs(l.h - r.mkt.h), Math.abs(l.a - r.mkt.a));
  });
  return { n: ll.length, ll: mean(ll), rmse: se.length ? Math.sqrt(mean(se)) : null, dmkt: mean(dm) };
}
console.log(pad('projection', 28) + pad('n', 4) + pad('LL/match', 10) + pad('RMSE vs xG', 12) + 'mean |diff| vs market');
const lines = [
  ['closing market', score(r => r.mkt)],
  ['league avg + home factor', score(r => r.base)],
  ...variants.map((v, i) => [v.name, score(r => r.v[i])]),
];
lines.forEach(([name, s]) => console.log(pad(name, 28) + pad(s.n, 4) + pad(f3(s.ll), 10) + pad(f3(s.rmse), 12) + f3(s.dmkt)));
console.log('\nLL/match: mean log-likelihood of the actual scoreline (higher is better; the market is the bar).');
console.log('RMSE vs xG: root mean square error of each side\'s expected goals against the Opta xG the match produced.');
console.log('\nMatch by match (model = defaults):');
console.log(pad('GW', 4) + pad('fixture', 12) + pad('score', 7) + pad('xG', 12) + pad('model', 12) + pad('market', 12) + 'model - market');
records.forEach(r => {
  const m = r.v[0], k = r.mkt;
  console.log(pad(r.gw, 4) + pad(TS(r.h) + ' v ' + TS(r.a), 12) + pad(r.hg + '-' + r.ag, 7) + pad(r.hxg != null ? f2(r.hxg) + ' ' + f2(r.axg) : '–', 12)
    + pad(m ? f2(m.h) + ' ' + f2(m.a) : '–', 12) + pad(k ? f2(k.h) + ' ' + f2(k.a) : '–', 12) + (m && k ? (m.h - k.h >= 0 ? '+' : '') + f2(m.h - k.h) + ' ' + (m.a - k.a >= 0 ? '+' : '') + f2(m.a - k.a) : '–'));
});

// =============================================================== Part 2: past seasons, goals only, prior weight sweep
console.log('\n\nPART 2: team prior weight, goals-only rating over past seasons (log-likelihood per match, higher is better)\n');
const full = codes.filter(c => (fd.seasons[c] || []).length >= 300);
function clubTotals(rows) {
  const t = {};
  const add = (k, gf, ga) => { t[k] = t[k] || { n: 0, gf: 0, ga: 0 }; t[k].n++; t[k].gf += gf; t[k].ga += ga; };
  rows.forEach(r => { add(r.hn, r.hg, r.ag); add(r.an, r.ag, r.hg); });
  return t;
}
function homeFactor(rowsList) { let h = 0, a = 0; rowsList.forEach(rows => rows.forEach(r => { h += r.hg; a += r.ag; })); return a > 0 ? Math.sqrt(h / a) : 1.1; }
const fitCache = {};
function goalsOnly(prevRows, rows, K, H, mode, code) { // mode 'lastSeason' or 'market'
  const prev = clubTotals(prevRows);
  const teams = [...new Set(rows.flatMap(r => [r.hn, r.an]))];
  const known = teams.filter(t => prev[t]);
  const attSorted = known.map(t => prev[t].gf / prev[t].n).sort((x, y) => x - y);
  const defSorted = known.map(t => prev[t].ga / prev[t].n).sort((x, y) => y - x);
  const promAtt = mean(attSorted.slice(0, 3)) * 0.97, promDef = mean(defSorted.slice(0, 3)) * 1.03;
  const attL = {}, defL = {}, cur = {};
  teams.forEach(t => { attL[t] = prev[t] ? prev[t].gf / prev[t].n : promAtt; defL[t] = prev[t] ? prev[t].ga / prev[t].n : promDef; cur[t] = { n: 0, f: 0, a: 0 }; });
  const sorted = [...rows].sort((x, y) => (x.d || '').localeCompare(y.d || ''));
  let ll = 0, n = 0, llM = 0, nM = 0, i = 0;
  while (i < sorted.length) { // matches on the same day do not see each other
    let j = i; while (j < sorted.length && sorted[j].d === sorted[i].d) j++;
    const grp = sorted.slice(i, j);
    let attP = attL, defP = defL;
    if (mode === 'market' && i > 0) { // the market's ratings, refitted to the closing odds of the season's earlier matches
      const key = code + ':' + i;
      const mk = fitCache[key] || (fitCache[key] = M.marketRatings(sorted.slice(0, i), H, r => [r.hn, r.an]));
      if (mk) { attP = {}; defP = {}; teams.forEach(t => { attP[t] = mk.att[t] != null ? mk.att[t] : attL[t]; defP[t] = mk.def[t] != null ? mk.def[t] : defL[t]; }); }
    }
    const L = (mean(Object.values(attP)) + mean(Object.values(defP))) / 2;
    grp.forEach(r => {
      const att = t => (cur[t].f + attP[t] * K) / (cur[t].n + K), def = t => (cur[t].a + defP[t] * K) / (cur[t].n + K);
      const lh = att(r.hn) * def(r.an) / L * H, la = att(r.an) * def(r.hn) / L / H;
      ll += logPois(r.hg, lh) + logPois(r.ag, la); n++;
      const mk = marketLambdas(r.o); if (mk) { llM += logPois(r.hg, mk.h) + logPois(r.ag, mk.a); nM++; }
    });
    grp.forEach(r => { cur[r.hn].n++; cur[r.hn].f += r.hg / H; cur[r.hn].a += r.ag * H; cur[r.an].n++; cur[r.an].f += r.ag * H; cur[r.an].a += r.hg / H; });
    i = j;
  }
  return { ll: ll / n, n, llM: nM ? llM / nM : null };
}
const Ks = [2, 4, 6, 8, 10, 12, 15, 20, 25, 30, 40, 60, 100, 1000];
const targets = full.slice(1);
const totals = {};
[['lastSeason', "starting point: last season's goals (promoted clubs: bottom three)"], ['market', "starting point: the market's ratings, refitted before every matchday"]].forEach(([mode, title]) => {
  console.log(title);
  console.log(pad('prior (games)', 18) + targets.map(c => pad(c.slice(0, 2) + '/' + c.slice(2), 10)).join('') + 'all seasons');
  Ks.forEach(K => {
    let line = pad(K === 1000 ? 'prior only' : K, 18), sumLL = 0, sumN = 0;
    targets.forEach((c, idx) => {
      const prevCodes = full.slice(Math.max(0, idx - 2), idx + 1); // the three seasons before the target, for the home factor
      const H = homeFactor(prevCodes.map(p => fd.seasons[p]));
      const r = goalsOnly(fd.seasons[full[idx]], fd.seasons[c], K, H, mode, c);
      line += pad(f3(r.ll), 10); sumLL += r.ll * r.n; sumN += r.n;
      totals[c] = totals[c] || r.llM;
    });
    line += f3(sumLL / sumN);
    console.log(line);
  });
  console.log('');
});
let mline = pad('closing market', 18), mSum = 0, mN = 0;
targets.forEach(c => { const v = totals[c]; mline += pad(f3(v), 10); if (v != null) { mSum += v * fd.seasons[c].length; mN += fd.seasons[c].length; } });
console.log(mline + f3(mN ? mSum / mN : null));
console.log('\nEach season is scored match by match with ratings that only know earlier matches of that season plus the starting');
console.log('point. In the market table the starting point for a matchday is fitted to the closing odds of the matches already');
console.log('played that season (the first matchday falls back to last season). "Prior only" ignores the goals entirely. The');
console.log('market row is the closing market on the same matches. A Dixon-Coles one-year half-life on goals is about 25 games.');
