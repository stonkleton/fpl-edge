// Prior-value test: what the other-league priors (Fotmob, September 2026 snapshot) are worth, and how the generic
// position & price prior does on the players who land on it once they are gone (January signings, every summer from
// 2027/28). Runs data/player_backtest.js with and without fotmob.priors, every player-week dumped, and compares groups.
//   node data/prior_value_test.js              both runs with today's model (~6 s)
//   node data/prior_value_test.js --baseline   also both runs with GENERIC_START_SHIFT zeroed: the generic prior before/after
//   node data/prior_value_test.js --fit        the grid behind GENERIC_START_SHIFT (30 runs without the priors, ~40 s)
//   node data/prior_value_test.js --keep A.json B.json   reuse dumps (with, without) instead of running
// Groups are fixed by the data, not by a run, so they do not move when the model changes:
//   signings  a usable other-league prior in the snapshot (primary season 450+ min) and not on a Premier League pool
//             in the run with priors (209 this season: summer signings, promoted clubs' players, 31 on a youth season)
//   backups   on the generic prior in both runs, not a signing (124: academy players, backups)
//   generic   every player-week on the generic prior in the run without priors: the future population of that prior
// Start Brier = mean (avail x pStart - started)^2 over all rows. "either 30+" = expected 30+ minutes in either run.
//
// Measured 2026-12-05 (GW1-12, data refreshed 2026-12-04; backtest cut with later signings dropped). Numbers before
// GENERIC_START_SHIFT and the youth-season rule unless said:
//  - The "-0.5 a week" of 2026-12-04 was mostly selection: it was measured on player-weeks where either run expected
//    30+ minutes, and the run with priors picks out the signings who did start (that cut, GW1-3, reads +0.09 with,
//    -0.54 without on the old backtest cut, +0.11 / -0.60 on the new). On all player-weeks the generic prior has the
//    209 signings at GW1-3 -0.23 (with the priors +0.16), GW1 alone -0.49; the 124 backups +0.23; the generic
//    population as a whole -0.09 with its start chance level (0.177 projected vs 0.179 started); established players
//    -0.06 (with the priors -0.24: the other-league start chances, 0.42 at GW1 vs 0.275 started, take their starts
//    through the club start cap).
//  - Price does not separate signings from backups (mean £4.8 vs £4.6; at £4.0 the signings started 31% of GW1-3,
//    the backups 0%), so no price-dependent level helps one group without hurting the other; raising every new
//    player also takes starts from established team-mates through the club start cap.
//  - What does separate them a little: an FPL row for last season (on a PL club's books, under 450 minutes) vs none.
//    GW1, generic population: no row 0.223 start chance vs 0.266 started, appearances 0.357 vs 0.454; row 0.125 vs
//    0.070, 0.246 vs 0.149. --fit: known -0.10 best in both id halves; new flat 0..+0.05 on Brier, +0.05 chosen.
//    Before -> after, run without priors, GW1-3: signings bias -0.227 -> -0.209, RMSE 1.995 -> 1.988, Brier 0.1147
//    -> 0.1144; backups +0.229 -> +0.205, 0.765 -> 0.764, 0.0269 -> 0.0267; generic Brier 0.0797 -> 0.0794.
//  - Youth seasons (29 Premier League 2, 2 U21/U20): Fotmob has no xG/xA for them (attacking prior zero) and the
//    start chance came from academy starts: GW1-3 0.240 vs 0.036 started, bias +0.48, RMSE 0.69, Brier 0.081. Since
//    2026-12-05 such a season is not a prior (model.js, youthComp): 0.056, +0.15, 0.41, 0.022.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const D = JSON.parse(fs.readFileSync(path.join(__dirname, 'fpl_data.json'), 'utf8'));
const BT = path.join(__dirname, 'player_backtest.js');
const args = process.argv.slice(2);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'prior_value_'));
function run(name, extra) {
  const out = path.join(tmp, name + '.json');
  execFileSync(process.execPath, [BT, '--dump', out].concat(extra), { stdio: ['ignore', 'ignore', 'inherit'] });
  return JSON.parse(fs.readFileSync(out, 'utf8'));
}
const ZERO = ['--const', 'GENERIC_START_SHIFT.new=0,GENERIC_START_SHIFT.known=0'];
let A, B;
if (args.includes('--keep')) { const i = args.indexOf('--keep'); A = JSON.parse(fs.readFileSync(args[i + 1], 'utf8')); B = JSON.parse(fs.readFileSync(args[i + 2], 'utf8')); }
else { A = run('with', []); B = run('without', ['--no-foreign-priors']); }

const key = r => r.gw + ':' + r.id;
const isGeneric = s => /^position & price prior/.test(s || '');
const pri = (D.fotmob || {}).priors || {};
const usable = id => { const o = pri[String(id)]; return !!(o && o.primary && o.primary.min >= 450); };
// the model takes the other-league prior over a Premier League pool unless he played 450+ PL minutes last season
let prevSeason = null;
Object.values(D.fpl.summaries || {}).forEach(s => (s.past || []).forEach(x => { if (!prevSeason || x.season > prevSeason) prevSeason = x.season; }));
const lastMin = id => { const x = ((D.fpl.summaries[id] || {}).past || []).find(y => y.season === prevSeason); return x ? x.min || 0 : 0; };
const sign = new Set(A.filter(r => usable(r.id) && lastMin(r.id) < 450).map(r => r.id));
const bSrc = new Map(B.map(r => [key(r), r.priorSrc]));
const backups = new Set(A.filter(r => !sign.has(r.id) && isGeneric(r.priorSrc) && isGeneric(bSrc.get(key(r)))).map(r => r.id));
const genericB = new Set(B.filter(r => isGeneric(r.priorSrc)).map(key));
const GROUPS = [['signings', r => sign.has(r.id)], ['backups', r => backups.has(r.id)], ['generic', r => genericB.has(key(r))], ['all', () => true]];
const RANGES = [[1, 1], [1, 3], [4, 6], [1, 12]];

const mean = v => (v.length ? v.reduce((s, x) => s + x, 0) / v.length : NaN);
const rmse = v => Math.sqrt(mean(v.map(x => x * x)));
function ranks(v) { const idx = v.map((x, i) => [x, i]).sort((a, b) => a[0] - b[0]); const r = new Array(v.length); let i = 0; while (i < idx.length) { let j = i; while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++; for (let k = i; k <= j; k++) r[idx[k][1]] = (i + j) / 2 + 1; i = j + 1; } return r; }
function spearman(x, y) { if (x.length < 3) return NaN; const rx = ranks(x), ry = ranks(y), mx = mean(rx), my = mean(ry); let a = 0, b = 0, c = 0; rx.forEach((v, i) => { a += (v - mx) * (ry[i] - my); b += (v - mx) ** 2; c += (ry[i] - my) ** 2; }); return b > 0 && c > 0 ? a / Math.sqrt(b * c) : NaN; }
const stats = rs => ({ n: rs.length, act: mean(rs.map(r => r.ac.total)), bias: mean(rs.map(r => r.pc.total - r.ac.total)), rmse: rmse(rs.map(r => r.pc.total - r.ac.total)),
  rho: spearman(rs.map(r => r.pc.total), rs.map(r => r.ac.total)), mins: mean(rs.map(r => r.pc.mins - r.ac.mins)),
  brier: mean(rs.map(r => (r.avail * r.pStart - r.started) ** 2)), ps: mean(rs.map(r => r.avail * r.pStart)), st: mean(rs.map(r => r.started)) });
const sg = (x, d) => (isNaN(x) ? '–' : (x >= 0 ? '+' : '') + x.toFixed(d));
const fx = (x, d) => (isNaN(x) ? '–' : x.toFixed(d));
const P = (s, n) => String(s).padStart(n);
// rows of run X for a group and week range, restricted to the player-weeks scored in every run compared
const pick = (X, g, lo, hi, keys) => X.filter(r => r.gw >= lo && r.gw <= hi && g(r) && keys.has(key(r)));

function table(title, runs) { // runs: [[label, dump]]
  const keys = new Set(runs[0][1].map(key)); runs.slice(1).forEach(([, X]) => { const s = new Set(X.map(key)); [...keys].forEach(k => { if (!s.has(k)) keys.delete(k); }); });
  const L = runs.map(r => r[0]).join(' / ');
  console.log('\n' + title + '\n' + 'group      GWs       n  actual | bias ' + L + ' | RMSE | Spearman | mins bias | start p (started) | start Brier');
  GROUPS.forEach(([gn, g]) => RANGES.forEach(([lo, hi]) => {
    const S = runs.map(([, X]) => stats(pick(X, g, lo, hi, keys)));
    if (!S[0].n) return;
    console.log(gn.padEnd(10) + ' ' + ('GW' + lo + (hi > lo ? '-' + hi : '')).padEnd(8) + P(S[0].n, 5) + P(fx(S[0].act, 2), 8) + ' | '
      + S.map(s => sg(s.bias, 3)).join(' ') + ' | ' + S.map(s => fx(s.rmse, 3)).join(' ') + ' | ' + S.map(s => fx(s.rho, 2)).join(' ') + ' | '
      + S.map(s => sg(s.mins, 1)).join(' ') + ' | ' + S.map(s => fx(s.ps, 3)).join(' ') + ' (' + fx(S[0].st, 3) + ') | ' + S.map(s => fx(s.brier, 4)).join(' '));
  }));
}

console.log('PRIOR VALUE: player backtest with the other-league priors (with) and without them (generic), ' + sign.size + ' signings, ' + backups.size + ' backups');
table('With the other-league priors vs without them (all player-weeks)', [['with', A], ['without', B]]);
// the 2026-12-04 measurement: selected on expected 30+ minutes in either run
const bMap = new Map(B.map(r => [key(r), r]));
const sel = A.filter(r => sign.has(r.id) && r.gw <= 3 && bMap.has(key(r)) && (r.expMins > 30 || bMap.get(key(r)).expMins > 30));
const sA = stats(sel), sB = stats(sel.map(r => bMap.get(key(r))));
console.log('\nsignings GW1-3, either 30+ (the 2026-12-04 cut, selected on the run with priors expecting a start): n ' + sA.n + ', bias with ' + sg(sA.bias, 2) + ' without ' + sg(sB.bias, 2)
  + ', RMSE ' + fx(sA.rmse, 2) + ' / ' + fx(sB.rmse, 2) + ', Spearman ' + fx(sA.rho, 2) + ' / ' + fx(sB.rho, 2) + ', mins bias ' + sg(sA.mins, 1) + ' / ' + sg(sB.mins, 1));

if (args.includes('--baseline')) {
  const A0 = run('with_zero', ZERO), B0 = run('without_zero', ['--no-foreign-priors'].concat(ZERO));
  table('Generic prior before (GENERIC_START_SHIFT zeroed) vs after, run without the other-league priors', [['before', B0], ['after', B]]);
  table('Same, run with the other-league priors (today\'s default; only the backups and other generic players move)', [['before', A0], ['after', A]]);
}

if (args.includes('--fit')) {
  // grid over the two shifts, run without priors. Objective: generic population GW1-3 start Brier + points MSE / 100,
  // per half of the players (id parity) and pooled; "backup-safe" = backups' GW1-3 |bias|, MSE and Brier no worse than
  // with both shifts at zero
  const NEW = [0, 0.03, 0.05, 0.08, 0.1, 0.15], KNOWN = [0, -0.05, -0.1, -0.15, -0.2];
  const HALF = [['h0', r => r.id % 2 === 0], ['h1', r => r.id % 2 === 1], ['all', () => true]];
  const res = [];
  NEW.forEach(n => KNOWN.forEach(k => {
    const X = run('fit_' + n + '_' + k, ['--no-foreign-priors', '--const', 'GENERIC_START_SHIFT.new=' + n + ',GENERIC_START_SHIFT.known=' + k]);
    const o = { n, k };
    HALF.forEach(([h, hf]) => {
      const c = f => X.filter(r => r.gw <= 3 && hf(r) && f(r));
      o[h] = { gen: stats(c(r => isGeneric(r.priorSrc))), sign: stats(c(r => sign.has(r.id))), back: stats(c(r => backups.has(r.id))) };
    });
    o.gen46 = stats(X.filter(r => r.gw >= 4 && r.gw <= 6 && isGeneric(r.priorSrc)));
    res.push(o);
  }));
  const base = res.find(o => o.n === 0 && o.k === 0);
  const obj = (o, h) => o[h].gen.brier + o[h].gen.rmse ** 2 / 100;
  const safe = (o, h) => Math.abs(o[h].back.bias) <= Math.abs(base[h].back.bias) + 1e-9 && o[h].back.rmse <= base[h].back.rmse + 1e-9 && o[h].back.brier <= base[h].back.brier + 1e-9;
  console.log('\nFIT: GENERIC_START_SHIFT grid, run without priors, GW1-3 (generic = generic population; Brier, RMSE per half h0 / h1; signings and backups pooled)');
  console.log('  new   known | generic Brier h0 / h1   RMSE h0 / h1   | signings bias  RMSE  Brier  | backups bias  RMSE  Brier | generic GW4-6 Brier');
  res.forEach(o => console.log('  ' + String(o.n).padEnd(5) + ' ' + String(o.k).padEnd(6) + '| ' + fx(o.h0.gen.brier, 4) + ' / ' + fx(o.h1.gen.brier, 4) + '   ' + fx(o.h0.gen.rmse, 3) + ' / ' + fx(o.h1.gen.rmse, 3)
    + '   | ' + sg(o.all.sign.bias, 3) + ' ' + fx(o.all.sign.rmse, 3) + ' ' + fx(o.all.sign.brier, 4) + ' | ' + sg(o.all.back.bias, 3) + ' ' + fx(o.all.back.rmse, 3) + ' ' + fx(o.all.back.brier, 4)
    + (safe(o, 'all') ? ' safe' : '     ') + ' | ' + fx(o.gen46.brier, 4)));
  HALF.forEach(([h]) => {
    const bestOf = list => list.reduce((b, o) => (!b || obj(o, h) < obj(b, h) ? o : b), null);
    const free = bestOf(res), ok = bestOf(res.filter(o => safe(o, h)));
    console.log('  ' + h.padEnd(4) + 'best: new ' + free.n + ' known ' + free.k + (ok ? ' | backup-safe best: new ' + ok.n + ' known ' + ok.k : ''));
  });
}
fs.rmSync(tmp, { recursive: true, force: true });
