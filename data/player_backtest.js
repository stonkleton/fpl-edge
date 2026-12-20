// Player-level backtest: the projection model rebuilt as of each gameweek's deadline and scored against the FPL
// points that followed.
//   node data/player_backtest.js              every finished gameweek, then everything pooled
//   node data/player_backtest.js --gw 2       one gameweek
//   node data/player_backtest.js --status     keep today's availability flags instead of the as-of rule (see below)
//   node data/player_backtest.js --set clubStartCap=false,priorGames=30   settings merged into M.build (numbers, true/false parsed)
//   node data/player_backtest.js --no-foreign-priors   drop the other-league priors (fotmob.priors) so new signings
//                                                      fall to the generic position & price prior (data/prior_value_test.js)
//   node data/player_backtest.js --dump out.json       also write every scored player-week (gw, id, name, pos, team,
//                                                      cost, priorSrc, expMins, pStart (after the club cap), pStartRaw,
//                                                      pPlay, avail, started, played, pc, ac) to a JSON file; the
//                                                      printed output is unchanged
//   node data/player_backtest.js --const GENERIC_START_SHIFT.new=0,GENERIC_START_SHIFT.known=0
//                                                      overwrite numbers in the model's exported constant tables (sweeps)
//   node data/player_backtest.js --keep-later-signings the pre-2026-12-05 cut: keep players who joined after the deadline
//
// Written 2026-09-11 with GW1-3 finished; it grows by a week per refresh. The first three weeks are a smoke test
// for bias, not tuning evidence. GW1 has no this-season data at all, so that week measures the priors alone.
//
// How the data is cut for a target week (the model is not touched; M.build runs on a deep copy):
//   - fixtures from that week on are marked unfinished with no score; next_event/current_event point at the week
//   - each player's history rows (summaries[id].h) from that week on are dropped, so the minutes model, the
//     this-season rates and the element's this-season totals (recomputed here from the remaining rows) are as of
//     the deadline; his price and club are taken from his row for that week (mid-window transfers, price moves)
//   - Fotmob matches before the deadline only (that covers FM.agg and the team xG update); the this-season Fotmob
//     leaderboards (fotmob.stats: penalties won, team stats) are removed because they are season-to-date totals
//   - football-data rows before the deadline only (market ratings), no upcoming rows
//   - availability: a player's status / chance-of-playing is kept only when the news behind it was posted before
//     the deadline (news_added); otherwise he is treated as fit. Injuries known at the time but since cleared
//     cannot be recovered, so those players are over-projected. --status keeps today's flags (leaks later news).
//   - players not yet in the game (no history row for that week or before: signed later) are dropped. Until
//     2026-12-05 they were kept, as fit, at their new club, where the club start cap gave them starts that belonged
//     to the players actually there (67 such players at GW1, 51 at GW2, 23 at GW3; GW1 all-player bias -0.25 -> -0.15)
//   - picks: refresh.py keeps one week's picks, so the user's XI is compared only for that week
//   Not neutralised: penalties_order (today's taker order, no history) and the position prior's price median.
//
// Columns (all in FPL points except mins): mins = expected minutes vs minutes played; app = appearance points;
// goals / assists / cs = the model's expected goals, assists and clean sheets times the position's points vs the
// actual counts times the same points; gc = goals-conceded deductions (GKP/DEF); saves = save points (GKP);
// dc = defensive-contribution points; bonus; cards = yellow/red deductions; other = own goals, penalty saves and
// misses (actual only, the model does not project them); total = ep vs total_points. Bias = projected minus
// actual (positive = model too high). Spearman = rank correlation of projected and actual points among players
// the model expected to play 30+ minutes. Start chance is binned on pStart for players the model had available.
// Captain = the top-EP player among those who played vs the next one who played.
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const D = JSON.parse(fs.readFileSync(path.join(__dirname, 'fpl_data.json'), 'utf8'));
require(path.join(root, 'model.js'));
const M = globalThis.FPLModel;
const args = process.argv.slice(2);
const KEEP_STATUS = args.includes('--status');
const onlyGw = args.includes('--gw') ? Number(args[args.indexOf('--gw') + 1]) : null;
const DUMP = args.includes('--dump') ? args[args.indexOf('--dump') + 1] : null;
const NO_FOREIGN = args.includes('--no-foreign-priors');
const KEEP_LATER = args.includes('--keep-later-signings');
if (NO_FOREIGN && D.fotmob) D.fotmob.priors = {};
// --const NAME.key=value[,...]: numbers in the model's exported constant tables (e.g. GENERIC_START_SHIFT, PRIOR_K_MULT)
if (args.includes('--const')) (args[args.indexOf('--const') + 1] || '').split(',').filter(Boolean).forEach(kv => {
  const i = kv.indexOf('='), keys = kv.slice(0, i).split('.'), last = keys.pop();
  const obj = keys.reduce((o, k) => (o == null ? o : o[k]), M);
  if (obj == null || typeof obj !== 'object' || !(last in obj)) throw new Error('--const: no model constant ' + kv.slice(0, i));
  obj[last] = Number(kv.slice(i + 1));
});
const SET = {}; // --set key=value[,key=value]: settings merged over the model defaults
if (args.includes('--set')) (args[args.indexOf('--set') + 1] || '').split(',').filter(Boolean).forEach(kv => {
  const i = kv.indexOf('='), k = kv.slice(0, i), v = kv.slice(i + 1);
  SET[k] = v === 'true' ? true : v === 'false' ? false : v !== '' && !isNaN(Number(v)) ? Number(v) : v;
});

const pad = (s, n) => String(s).padEnd(n);
const padL = (s, n) => String(s).padStart(n);
const f2 = x => (x == null || !isFinite(x) ? '–' : x.toFixed(2));
const sgn = x => (x == null || !isFinite(x) ? '–' : (x >= 0 ? '+' : '') + x.toFixed(2));
const pct = x => (x == null || !isFinite(x) ? '–' : (x * 100).toFixed(0) + '%');
const mean = a => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : null);
const rmse = a => (a.length ? Math.sqrt(mean(a.map(d => d * d))) : null);
function ranks(v) { // average ranks for ties
  const idx = v.map((x, i) => [x, i]).sort((a, b) => a[0] - b[0]);
  const r = new Array(v.length);
  let i = 0;
  while (i < idx.length) { let j = i; while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++; const avg = (i + j) / 2 + 1; for (let k = i; k <= j; k++) r[idx[k][1]] = avg; i = j + 1; }
  return r;
}
function pearson(x, y) {
  const mx = mean(x), my = mean(y);
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < x.length; i++) { sxy += (x[i] - mx) * (y[i] - my); sxx += (x[i] - mx) ** 2; syy += (y[i] - my) ** 2; }
  return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : null;
}
const spearman = (x, y) => (x.length < 3 ? null : pearson(ranks(x), ranks(y)));

const fpl = D.fpl;
const POS = { 1: 'GKP', 2: 'DEF', 3: 'MID', 4: 'FWD' };
const sc = fpl.scoring || {};
const GOAL = sc.goals_scored || { GKP: 10, DEF: 6, MID: 5, FWD: 4 };
const CSP = sc.clean_sheets || { GKP: 4, DEF: 4, MID: 1, FWD: 0 };
const ASSIST = sc.assists != null ? sc.assists : 3;
const DCP = sc.defensive_contribution || { GKP: 0, DEF: 2, MID: 2, FWD: 2 };
const THR = M.DEFCON_THRESHOLD;
const TS = id => (fpl.teams.find(t => t.id === id) || {}).short_name || id;
const fixById = {};
fpl.fixtures.forEach(f => { fixById[f.id] = f; });
const finished = fpl.fixtures.filter(f => f.finished && f.event);
let gws = [...new Set(finished.map(f => f.event))].sort((a, b) => a - b);
if (onlyGw) gws = gws.filter(g => g === onlyGw);
if (!gws.length) { console.log('No finished gameweek to score: run refresh.py first.'); process.exit(1); }
const deadlineOf = gw => {
  const e = (fpl.events || []).find(x => x.id === gw);
  if (e && e.deadline_time) return e.deadline_time;
  return fpl.fixtures.filter(f => f.event === gw).map(f => f.kickoff_time).sort()[0] || '9999';
};

// ---------------------------------------------------------------- the data file as it stood at the deadline
const TOT = { min: 'minutes', g: 'goals_scored', a: 'assists', cs: 'clean_sheets', gc: 'goals_conceded', og: 'own_goals', ps: 'penalties_saved',
  pm: 'penalties_missed', yc: 'yellow_cards', rc: 'red_cards', sv: 'saves', bonus: 'bonus', bps: 'bps', starts: 'starts', dc: 'defensive_contribution',
  cbi: 'clearances_blocks_interceptions', rec: 'recoveries', tkl: 'tackles', pts: 'total_points' };
const XTOT = { xg: 'expected_goals', xa: 'expected_assists', xgi: 'expected_goal_involvements', xgc: 'expected_goals_conceded' };
function asOf(gw) {
  const deadline = deadlineOf(gw), cutDate = deadline.slice(0, 10);
  const D2 = JSON.parse(JSON.stringify(D));
  const F2 = D2.fpl;
  F2.next_event = gw; F2.current_event = gw - 1; F2.finished_events = (F2.finished_events || []).filter(g => g < gw);
  (F2.events || []).forEach(e => { e.finished = e.id < gw; e.data_checked = e.id < gw; e.is_previous = e.id === gw - 1; e.is_current = e.id === gw - 1; e.is_next = e.id === gw; });
  F2.fixtures.forEach(f => {
    if (f.event != null && f.event < gw) return;
    f.finished = false; f.finished_provisional = false; f.started = false; f.team_h_score = null; f.team_a_score = null; f.minutes = 0; f.stats = [];
  });
  let rowsKept = 0, statusKept = 0, statusReset = 0;
  const notYet = new Set();
  F2.elements.forEach(p => {
    const s = F2.summaries[p.id];
    const all = s ? (s.h || []) : [];
    const before = all.filter(r => r.gw < gw).sort((a, b) => a.gw - b.gw);
    const row = all.find(r => r.gw === gw) || null;
    if (!before.length && !row) notYet.add(p.id);
    if (s) s.h = before;
    rowsKept += before.length;
    // this-season totals on the element, recomputed from the rows before the deadline
    Object.keys(TOT).forEach(k => { p[TOT[k]] = before.reduce((acc, r) => acc + (r[k] || 0), 0); });
    Object.keys(XTOT).forEach(k => { p[XTOT[k]] = before.reduce((acc, r) => acc + (r[k] || 0), 0).toFixed(2); });
    const apps = before.filter(r => (r.min || 0) > 0).length;
    p.event_points = 0; p.form = '0.0'; p.ep_this = '0.0'; p.ep_next = '0.0';
    p.points_per_game = apps ? (p.total_points / apps).toFixed(1) : '0.0';
    Object.keys(p).forEach(k => { if (k.endsWith('_per_90')) p[k] = 0; });
    // price and club as they were that week
    if (row) {
      if (row.val) p.now_cost = row.val;
      const f = fixById[row.fix];
      if (f) p.team = row.home ? f.team_h : f.team_a;
    }
    // availability: keep the flag only when the news behind it was posted before the deadline
    if (!KEEP_STATUS) {
      const known = !!(p.news_added && p.news_added < deadline);
      if (p.status !== 'a' || p.chance_of_playing_next_round != null) { if (known) statusKept++; else statusReset++; }
      if (!known) { p.status = 'a'; p.chance_of_playing_next_round = null; p.chance_of_playing_this_round = null; p.news = ''; p.news_added = null; }
    }
  });
  // players not yet in the game at the deadline (no row for that week or before: signed later) are dropped, as they
  // were not in FPL's list then; kept, they took starts from their future team-mates under the club start cap
  if (!KEEP_LATER) F2.elements = F2.elements.filter(p => !notYet.has(p.id));
  if (F2.entry && F2.entry.picks_event !== gw) F2.entry = null;
  const fm = D2.fotmob || {};
  fm.matches = (fm.matches || []).filter(m => (m.utc || '') < deadline);
  fm.stats = { players: {}, teams: {} };
  const fd = D2.fd || {};
  let nFd = 0;
  if (fd.seasons) {
    const codes = Object.keys(fd.seasons).sort();
    const cur = codes[codes.length - 1];
    fd.seasons[cur] = (fd.seasons[cur] || []).filter(r => r.d && r.d < cutDate);
    nFd = fd.seasons[cur].length;
  }
  fd.upcoming = [];
  return { D2, deadline, nFix: F2.fixtures.filter(f => f.finished).length, nFm: fm.matches.length, nFd, rowsKept, statusKept, statusReset };
}

// ---------------------------------------------------------------- actual and projected components, in points
const COMP = ['mins', 'app', 'goals', 'assists', 'cs', 'gc', 'saves', 'dc', 'bonus', 'cards', 'other', 'total'];
function actualOf(rows, pos) {
  const pn = POS[pos];
  const a = { min: 0, pts: 0, g: 0, a: 0, cs: 0, gc: 0, og: 0, ps: 0, pm: 0, yc: 0, rc: 0, sv: 0, bonus: 0, dc: 0, started: 0, played: 0, app: 0, gcPts: 0, savePts: 0, dcPts: 0 };
  rows.forEach(r => {
    ['min', 'pts', 'g', 'a', 'cs', 'gc', 'og', 'ps', 'pm', 'yc', 'rc', 'sv', 'bonus', 'dc'].forEach(k => { a[k] += r[k] || 0; });
    if (r.starts) a.started = 1;
    if ((r.min || 0) > 0) a.played = 1;
    a.app += (r.min || 0) >= 60 ? 2 : (r.min || 0) > 0 ? 1 : 0;
    a.gcPts += pos <= 2 ? -Math.floor((r.gc || 0) / 2) : 0;
    a.savePts += pos === 1 ? Math.floor((r.sv || 0) / 3) : 0;
    a.dcPts += pos > 1 && (r.dc || 0) >= THR[pos] ? (DCP[pn] || 0) : 0;
  });
  const ac = { mins: a.min, app: a.app, goals: a.g * (GOAL[pn] || 0), assists: a.a * ASSIST, cs: a.cs * (CSP[pn] || 0), gc: a.gcPts, saves: a.savePts,
    dc: a.dcPts, bonus: a.bonus, cards: -a.yc - 3 * a.rc, other: -2 * a.og + 5 * a.ps - 2 * a.pm, total: a.pts };
  return { a, ac };
}
function projectedOf(p, gw) {
  const c = p.comp[gw], pn = POS[p.pos];
  return { mins: c.xMins, app: c.app, goals: c.goals * (GOAL[pn] || 0), assists: c.assists * ASSIST, cs: c.cs, gc: c.gc, saves: c.saves,
    dc: c.dc, bonus: c.bonus, cards: c.cards, other: 0, total: p.ep[gw] || 0 };
}

// ---------------------------------------------------------------- tables
function stats(rs) {
  const d = rs.map(r => r.pc.total - r.ac.total);
  return { n: rs.length, proj: mean(rs.map(r => r.pc.total)), act: mean(rs.map(r => r.ac.total)), bias: mean(d), rmse: rmse(d), mae: mean(d.map(Math.abs)),
    rho: spearman(rs.map(r => r.pc.total), rs.map(r => r.ac.total)) };
}
function posTable(recs) {
  console.log(pad('pos', 5) + padL('n', 5) + padL('proj', 7) + padL('act', 7) + padL('bias', 7) + padL('RMSE', 7) + padL('MAE', 7) + '   | xMins>30:' + padL('n', 5) + padL('proj', 7) + padL('act', 7) + padL('bias', 7) + padL('RMSE', 7) + padL('MAE', 7) + padL('rho', 7));
  [1, 2, 3, 4, 'ALL'].forEach(pos => {
    const rs = pos === 'ALL' ? recs : recs.filter(r => r.pos === pos);
    const s = stats(rs), s30 = stats(rs.filter(r => r.expMins > 30));
    console.log(pad(pos === 'ALL' ? 'ALL' : POS[pos], 5) + padL(s.n, 5) + padL(f2(s.proj), 7) + padL(f2(s.act), 7) + padL(sgn(s.bias), 7) + padL(f2(s.rmse), 7) + padL(f2(s.mae), 7)
      + '   |          ' + padL(s30.n, 5) + padL(f2(s30.proj), 7) + padL(f2(s30.act), 7) + padL(sgn(s30.bias), 7) + padL(f2(s30.rmse), 7) + padL(f2(s30.mae), 7) + padL(f2(s30.rho), 7));
  });
}
function compHeader(label) { console.log(pad(label, 12) + COMP.map(k => padL(k, 8)).join('')); }
function compRows(rs, label, per90) {
  if (!rs.length) return;
  console.log(pad(label + ' proj', 12) + COMP.map(k => padL(f2(mean(rs.map(r => r.pc[k]))), 8)).join(''));
  console.log(pad(label + ' act', 12) + COMP.map(k => padL(f2(mean(rs.map(r => r.ac[k]))), 8)).join(''));
  console.log(pad(label + ' bias', 12) + COMP.map(k => padL(sgn(mean(rs.map(r => r.pc[k] - r.ac[k]))), 8)).join(''));
  if (!per90) return; // rates given minutes: points per 90 projected minutes vs per 90 minutes actually played
  const sum = f => rs.reduce((s, r) => s + f(r), 0);
  const pm = sum(r => r.pc.mins), am = sum(r => r.ac.mins);
  const p90 = k => (k === 'mins' ? null : pm > 0 ? sum(r => r.pc[k]) / pm * 90 : null);
  const a90 = k => (k === 'mins' ? null : am > 0 ? sum(r => r.ac[k]) / am * 90 : null);
  console.log(pad(label + ' p90 proj', 12) + COMP.map(k => padL(f2(p90(k)), 8)).join(''));
  console.log(pad(label + ' p90 act', 12) + COMP.map(k => padL(f2(a90(k)), 8)).join(''));
  console.log(pad(label + ' p90 bias', 12) + COMP.map(k => padL(k === 'mins' ? '–' : sgn(p90(k) - a90(k)), 8)).join(''));
}
const BINS = [[0, 0.1], [0.1, 0.3], [0.3, 0.5], [0.5, 0.7], [0.7, 0.9], [0.9, 1.001]];
function startTable(recs) {
  const rs = recs.filter(r => r.avail > 0);
  console.log(pad('pStart bin', 12) + padL('n', 6) + padL('mean p', 8) + padL('started', 9) + padL('diff', 7) + padL('mean pPlay', 12) + padL('played', 8));
  BINS.forEach(([lo, hi]) => {
    const b = rs.filter(r => r.pStart >= lo && r.pStart < hi);
    if (!b.length) return;
    const mp = mean(b.map(r => r.pStart)), sr = mean(b.map(r => r.started));
    console.log(pad(lo.toFixed(1) + '-' + Math.min(hi, 1).toFixed(1), 12) + padL(b.length, 6) + padL(f2(mp), 8) + padL(f2(sr), 9) + padL(sgn(mp - sr), 7) + padL(f2(mean(b.map(r => r.pPlay))), 12) + padL(f2(mean(b.map(r => r.played))), 8));
  });
  const mp = mean(rs.map(r => r.pStart)), sr = mean(rs.map(r => r.started));
  console.log(pad('all avail', 12) + padL(rs.length, 6) + padL(f2(mp), 8) + padL(f2(sr), 9) + padL(sgn(mp - sr), 7) + padL(f2(mean(rs.map(r => r.pPlay))), 12) + padL(f2(mean(rs.map(r => r.played))), 8));
}
function captainOf(recs) {
  const sorted = [...recs].sort((a, b) => b.pc.total - a.pc.total);
  const played = sorted.filter(r => r.a.played);
  return { top: sorted.slice(0, 5), cap: played[0] || null, second: played[1] || null, topPlayed: sorted[0] === played[0] };
}
const who = r => r.name + ' ' + TS(r.team) + ' (ep ' + f2(r.pc.total) + ', ' + r.ac.total + ' pts)';

// ---------------------------------------------------------------- run
const tAll = Date.now();
const all = [], weekly = [];
console.log('PLAYER BACKTEST: projections rebuilt as of each deadline vs actual FPL points' + (KEEP_STATUS ? '  [--status: today\'s availability flags kept]' : '') + (NO_FOREIGN ? '  [--no-foreign-priors]' : '') + (KEEP_LATER ? '  [--keep-later-signings]' : '') + (args.includes('--const') ? '  [--const ' + args[args.indexOf('--const') + 1] + ']' : '') + (Object.keys(SET).length ? '  [--set ' + JSON.stringify(SET) + ']' : ''));
console.log('Data: ' + finished.length + ' finished fixtures over GW ' + gws.join(', ') + '; every projection uses only data from before that gameweek\'s deadline.\n');
gws.forEach(gw => {
  const cut = asOf(gw);
  const t0 = Date.now();
  const R = M.build(cut.D2, SET);
  const buildMs = Date.now() - t0;
  if (R.nextGw !== gw) console.log('WARNING: the model built for GW' + R.nextGw + ' instead of GW' + gw);
  const recs = [];
  let notInGame = 0, noFixture = 0, actMismatch = 0, projMismatch = 0;
  fpl.elements.forEach(e => {
    const rows = ((fpl.summaries[e.id] || {}).h || []).filter(r => r.gw === gw);
    if (!rows.length) { notInGame++; return; } // FPL writes a row for every player in the game once the week starts
    const p = R.players[e.id];
    if (!p || !(p.fixByGw[gw] || []).length) { noFixture++; return; }
    const { a, ac } = actualOf(rows, p.pos);
    const pc = projectedOf(p, gw);
    if (COMP.filter(k => k !== 'mins' && k !== 'total').reduce((s, k) => s + ac[k], 0) !== ac.total) actMismatch++;
    if (Math.abs(COMP.filter(k => k !== 'mins' && k !== 'total').reduce((s, k) => s + pc[k], 0) - pc.total) > 0.01) projMismatch++;
    recs.push({ gw, id: e.id, name: p.web_name, team: p.team, pos: p.pos, cost: p.now_cost, priorSrc: p.priorSrc, expMins: p.expMins, pStart: p.pStart, pStartRaw: p.pStartRaw, pPlay: p.pPlay, avail: p.avail, a, ac, pc,
      started: a.started, played: a.played });
  });
  all.push(...recs);
  console.log('=== GW' + gw + ' | deadline ' + cut.deadline + ' | as of: ' + cut.nFix + ' finished fixtures, ' + cut.nFm + ' Fotmob matches, ' + cut.nFd + ' market rows, ' + cut.rowsKept + ' player-week rows'
    + (KEEP_STATUS ? '' : ', availability flags kept ' + cut.statusKept + ' / reset ' + cut.statusReset) + ' | build ' + buildMs + 'ms');
  console.log('players scored ' + recs.length + ' (' + notInGame + ' not yet in the game, ' + noFixture + ' without a fixture); component sums off: actual ' + actMismatch + ', projected ' + projMismatch + '\n');
  posTable(recs);
  console.log('');
  compHeader('components');
  compRows(recs, 'all');
  compRows(recs.filter(r => r.expMins > 30), 'xMins>30');
  console.log('');
  startTable(recs);
  const cp = captainOf(recs);
  console.log('\ntop 5 by EP: ' + cp.top.map(who).join('; '));
  if (cp.cap && cp.second) {
    const d = cp.cap.ac.total - cp.second.ac.total;
    console.log('captain ' + who(cp.cap) + ' vs 2nd ' + who(cp.second) + ': ' + (d > 0 ? 'won by ' + d : d < 0 ? 'lost by ' + -d : 'level') + (cp.topPlayed ? '' : ' | top-EP ' + cp.top[0].name + ' did not play'));
  }
  let xiLine = null;
  const entry = cut.D2.fpl.entry;
  if (R.SQ && entry && entry.picks && entry.picks_event === gw) {
    const byId = {}; recs.forEach(r => { byId[r.id] = r; });
    const actPts = id => (byId[id] ? byId[id].ac.total : 0);
    const nm = id => (R.players[id] || {}).web_name || id;
    const picks = entry.picks.picks || [];
    const userXi = picks.filter(x => x.multiplier > 0);
    const userCap = picks.find(x => x.is_captain);
    const userPts = userXi.reduce((s, x) => s + actPts(x.element) * x.multiplier, 0);
    const mult = entry.picks.active_chip === '3xc' ? 3 : 2;
    const xi = M.bestXI(R.SQ.ids, gw, R.P, { tripleCaptain: mult === 3 });
    const modelPts = xi.xi.reduce((s, id) => s + actPts(id), 0) + actPts(xi.captain) * (mult - 1);
    const fplRow = ((entry.history || {}).current || []).find(r => r.event === gw) || {};
    xiLine = 'your XI ' + userPts + ' pts (captain ' + (userCap ? nm(userCap.element) : '–') + '; FPL scored ' + (fplRow.points != null ? fplRow.points : '–') + ' after auto-subs and hits)'
      + ' vs the model\'s XI from your 15: ' + modelPts + ' pts (captain ' + nm(xi.captain) + ', ' + (xi.formation || []).join('-') + ')';
    console.log('your squad, GW' + gw + ' picks: ' + xiLine);
  } else console.log('your squad: no picks held for GW' + gw + ' (refresh.py keeps one week), skipped');
  console.log('');
  const s = stats(recs), s30 = stats(recs.filter(r => r.expMins > 30));
  weekly.push({ gw, s, s30, cp, xiLine });
});

// ---------------------------------------------------------------- pooled
console.log('=== POOLED over GW ' + gws.join(', ') + ' (' + all.length + ' player-weeks)\n');
posTable(all);
console.log('');
compHeader('components');
compRows(all, 'all');
compRows(all.filter(r => r.expMins > 30), 'xMins>30', true);
console.log('\nby position, players the model expected to play 30+ minutes (p90 = per 90 projected minutes vs per 90 minutes played: the rates with the minutes model taken out):');
compHeader('pos');
[1, 2, 3, 4].forEach(pos => compRows(all.filter(r => r.pos === pos && r.expMins > 30), POS[pos], true));
console.log('');
startTable(all);
console.log('\nper week: bias = projected minus actual points per player; rho = Spearman among xMins>30');
console.log(pad('GW', 4) + padL('n', 5) + padL('bias', 7) + padL('RMSE', 7) + padL('n30', 6) + padL('bias30', 8) + padL('RMSE30', 8) + padL('rho30', 7) + '   captain vs 2nd');
let capWon = 0, capLost = 0, capPts = 0, secPts = 0;
weekly.forEach(w => {
  let cl = '–';
  if (w.cp.cap && w.cp.second) {
    const d = w.cp.cap.ac.total - w.cp.second.ac.total;
    capPts += w.cp.cap.ac.total; secPts += w.cp.second.ac.total;
    if (d > 0) capWon++; else if (d < 0) capLost++;
    cl = w.cp.cap.name + ' ' + w.cp.cap.ac.total + ' v ' + w.cp.second.name + ' ' + w.cp.second.ac.total;
  }
  console.log(pad(w.gw, 4) + padL(w.s.n, 5) + padL(sgn(w.s.bias), 7) + padL(f2(w.s.rmse), 7) + padL(w.s30.n, 6) + padL(sgn(w.s30.bias), 8) + padL(f2(w.s30.rmse), 8) + padL(f2(w.s30.rho), 7) + '   ' + cl);
});
console.log('captain beat the 2nd choice in ' + capWon + ' of ' + weekly.length + ' weeks (lost ' + capLost + '); captain ' + capPts + ' pts vs 2nd ' + secPts + ' pts in total');
weekly.filter(w => w.xiLine).forEach(w => console.log('GW' + w.gw + ' ' + w.xiLine));
const s30 = stats(all.filter(r => r.expMins > 30));
console.log('\npooled among xMins>30: bias ' + sgn(s30.bias) + ' pts per player-week, RMSE ' + f2(s30.rmse) + ', Spearman ' + f2(s30.rho) + ' (n ' + s30.n + ')');
console.log('total runtime ' + ((Date.now() - tAll) / 1000).toFixed(1) + 's');
if (DUMP) fs.writeFileSync(DUMP, JSON.stringify(all.map(r => ({ gw: r.gw, id: r.id, name: r.name, pos: r.pos, team: r.team, cost: r.cost, priorSrc: r.priorSrc,
  expMins: r.expMins, pStart: r.pStart, pStartRaw: r.pStartRaw, pPlay: r.pPlay, avail: r.avail, started: r.started, played: r.played, pc: r.pc, ac: r.ac }))));
