// Does opponent attack quality or team style drive defensive actions? Tests on the data we already have.
// Historical study, not runnable from a fresh checkout: it needs per-match Fotmob data (fotmob.matches) and the
// Fotmob cache files under data/cache, which refresh.py no longer downloads and this repository does not include.
const fs = require('fs'), path = require('path');
const D = JSON.parse(fs.readFileSync(path.join(__dirname, 'fpl_data.json'), 'utf8'));
require(path.join(__dirname, '..', 'model.js'));
const M = globalThis.FPLModel; const R = M.build(D, {});
const fm = D.fotmob, fmToFpl = R.T.fmToFpl, teamMap = fm.team_map;
const TS = id => R.teams[id].short_name;
const mean = a => a.reduce((x, y) => x + y, 0) / a.length;
const corr = (xs, ys) => { const mx = mean(xs), my = mean(ys); let sxy = 0, sxx = 0, syy = 0; for (let i = 0; i < xs.length; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; syy += (ys[i] - my) ** 2; } return sxy / Math.sqrt(sxx * syy); };
const slope0 = (xs, ys) => { let sxy = 0, sxx = 0; for (let i = 0; i < xs.length; i++) { sxy += xs[i] * ys[i]; sxx += xs[i] * xs[i]; } return sxy / sxx; }; // through origin
const ols = (xs, ys) => { const mx = mean(xs), my = mean(ys); let sxy = 0, sxx = 0; for (let i = 0; i < xs.length; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; } const b = sxy / sxx; return { b, a: my - b * mx }; };
const fmt = x => (x >= 0 ? '+' : '') + x.toFixed(2);

// ---------- match lookup: fpl team, gw -> fotmob match + own/opp stats
const matchFor = (team, gw) => {
  const fmId = teamMap[team];
  const m = fm.matches.find(x => x.round === gw && (x.home === fmId || x.away === fmId));
  if (!m) return null;
  const home = m.home === fmId;
  const own = m.team_stats[home ? 'h' : 'a'], opp = m.team_stats[home ? 'a' : 'h'];
  return { m, home, own, opp, oppTeam: fmToFpl[home ? m.away : m.home] };
};

// ---------- TEST A: within-player, GW1 vs GW2 (both 60+ minutes)
console.log('TEST A. Same player, two games: does his defensive-action rate move with the opponent?');
const rows = [];
Object.values(R.players).forEach(p => {
  const h = p.hist.filter(x => x.min >= 60);
  if (h.length !== 2 || p.pos === 1) return;
  const r = h.map(x => {
    const dc = (x.cbi || 0) + (x.tkl || 0) + (p.pos >= 3 ? (x.rec || 0) : 0);
    const mf = matchFor(p.team, x.gw); if (!mf) return null;
    const fx = (R.F.byTeam[p.team] || []).find(f => f.gw === x.gw);
    return { dc90: dc / x.min * 90, defScale: fx.defScale, oppAtt: R.teams[mf.oppTeam].att, oppPoss: mf.opp.poss, ownPoss: mf.own.poss, oppSh: mf.opp.sh, oppXg: mf.opp.xg, oppTib: mf.opp.tib, home: mf.home };
  });
  if (r.some(x => !x)) return;
  const L = (a, b) => Math.log((a + 0.5) / (b + 0.5));
  rows.push({ name: p.web_name, pos: p.posName,
    dDc: L(r[1].dc90, r[0].dc90), dDef: Math.log(r[1].defScale / r[0].defScale), dAtt: Math.log(r[1].oppAtt / r[0].oppAtt),
    dOppPoss: Math.log(r[1].oppPoss / r[0].oppPoss), dOppSh: L(r[1].oppSh, r[0].oppSh), dOppXg: Math.log((r[1].oppXg + 0.2) / (r[0].oppXg + 0.2)), dOppTib: L(r[1].oppTib, r[0].oppTib), dHome: (r[1].home ? 1 : 0) - (r[0].home ? 1 : 0) });
});
console.log('  players with two 60+ minute games:', rows.length);
const dDc = rows.map(r => r.dDc);
[['opponent expected-goals scale (what the model uses, pre-match)', 'dDef'], ['opponent attack rating (pre-match)', 'dAtt'], ['opponent possession % in the match', 'dOppPoss'],
 ['opponent shots in the match', 'dOppSh'], ['opponent xG in the match', 'dOppXg'], ['opponent touches in box in the match', 'dOppTib'], ['home (1) vs away (0)', 'dHome']].forEach(([label, k]) => {
  const xs = rows.map(r => r[k]);
  console.log(`  ${label.padEnd(64)} corr ${fmt(corr(xs, dDc))}   elasticity ${fmt(slope0(xs, dDc))}`);
});
console.log('  (elasticity = % change in a player\'s actions per 1% change in the factor; the model assumes 0.50 on the expected-goals scale)');

// ---------- TEST B: last season, team level (full season)
console.log('\nTEST B. Last season, 20 teams: total defensive actions per game vs style and vs attacks faced');
const prev = fm.stats_prev.players.defensive_contributions || [];
const teamDc = {};
prev.forEach(r => { const t = fmToFpl[r.team_id]; if (!t || !r.min) return; teamDc[t] = (teamDc[t] || 0) + r.v * r.min / 90; });
const poss = JSON.parse(fs.readFileSync(path.join(__dirname, 'cache', 'fm_stat_27110_possession_percentage_team.json'), 'utf8')).TopLists[0].StatList;
const possBy = {}; poss.forEach(r => { const t = fmToFpl[r.TeamId]; if (t) possBy[t] = r.StatValue; });
const xgc = {}; (fm.stats_prev.teams.expected_goals_conceded_team || []).forEach(r => { const t = fmToFpl[r.team_id]; if (t) xgc[t] = r.v / (r.mp || 38); });
const xgf = {}; (fm.stats_prev.teams.expected_goals_team || []).forEach(r => { const t = fmToFpl[r.team_id]; if (t) xgf[t] = r.v / (r.mp || 38); });
const teams = Object.keys(teamDc).map(Number).filter(t => possBy[t] != null && xgc[t] != null);
const tDc = teams.map(t => teamDc[t] / 38), tPoss = teams.map(t => possBy[t]), tXgc = teams.map(t => xgc[t]), tXgf = teams.map(t => xgf[t]);
console.log('  teams:', teams.length, '| team defensive actions per game: min', Math.min(...tDc).toFixed(0), 'max', Math.max(...tDc).toFixed(0));
console.log('  corr with own possession %      ', fmt(corr(tPoss, tDc)), ' slope', ols(tPoss, tDc).b.toFixed(2), 'actions per 1% possession');
console.log('  corr with xG conceded per game  ', fmt(corr(tXgc, tDc)), ' slope', ols(tXgc, tDc).b.toFixed(1), 'actions per 1 xG conceded');
console.log('  corr with own xG per game       ', fmt(corr(tXgf, tDc)));
console.log('  possession vs xG conceded corr  ', fmt(corr(tPoss, tXgc)), '(the two are entangled)');
teams.map(t => ({ t, dc: teamDc[t] / 38, poss: possBy[t], xgc: xgc[t] })).sort((a, b) => b.dc - a.dc).forEach(x => console.log(`    ${TS(x.t).padEnd(4)} actions/game ${x.dc.toFixed(1)}  possession ${x.poss}%  xGC/game ${x.xgc.toFixed(2)}`));

// ---------- TEST C: this season, team-match level (40 rows): actions vs own possession & attacks faced in that match
console.log('\nTEST C. This season, 40 team-matches: team defensive actions in the match vs possession and attacks faced in that match');
const tm = [];
fm.matches.forEach(m => {
  ['h', 'a'].forEach(side => {
    const t = fmToFpl[side === 'h' ? m.home : m.away]; if (!t) return;
    const own = m.team_stats[side], opp = m.team_stats[side === 'h' ? 'a' : 'h'];
    let dc = 0;
    Object.values(R.players).filter(p => p.team === t).forEach(p => { const h = p.hist.find(x => x.gw === m.round); if (h) dc += (h.cbi || 0) + (h.tkl || 0) + (p.pos >= 3 ? (h.rec || 0) : 0); });
    tm.push({ t, gw: m.round, dc, poss: own.poss, oppSh: opp.sh, oppXg: opp.xg, oppTib: opp.tib, home: side === 'h' });
  });
});
const c = tm.map(x => x.dc);
console.log('  team actions per match: mean', mean(c).toFixed(1), 'min', Math.min(...c), 'max', Math.max(...c));
console.log('  corr with own possession %        ', fmt(corr(tm.map(x => x.poss), c)));
console.log('  corr with opponent shots          ', fmt(corr(tm.map(x => x.oppSh), c)));
console.log('  corr with opponent xG             ', fmt(corr(tm.map(x => x.oppXg), c)));
console.log('  corr with opponent touches in box ', fmt(corr(tm.map(x => x.oppTib), c)));
console.log('  home vs away mean actions         ', mean(tm.filter(x => x.home).map(x => x.dc)).toFixed(1), 'vs', mean(tm.filter(x => !x.home).map(x => x.dc)).toFixed(1));
// within-team GW1 -> GW2 change
const byT = {}; tm.forEach(x => { (byT[x.t] = byT[x.t] || []).push(x); });
const wd = Object.values(byT).filter(a => a.length === 2).map(a => ({ dDc: Math.log(a[1].dc / a[0].dc), dPoss: Math.log(a[1].poss / a[0].poss), dSh: Math.log((a[1].oppSh + 0.5) / (a[0].oppSh + 0.5)), dXg: Math.log((a[1].oppXg + 0.2) / (a[0].oppXg + 0.2)) }));
console.log('  same team, GW1 -> GW2 (', wd.length, 'teams): elasticity of actions to own possession', fmt(slope0(wd.map(x => x.dPoss), wd.map(x => x.dDc))), '| to opponent shots', fmt(slope0(wd.map(x => x.dSh), wd.map(x => x.dDc))), '| to opponent xG', fmt(slope0(wd.map(x => x.dXg), wd.map(x => x.dDc))));
