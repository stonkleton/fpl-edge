// Headless smoke test for model.js: node data/test_model.js
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const D = JSON.parse(fs.readFileSync(path.join(__dirname, 'fpl_data.json'), 'utf8'));
require(path.join(root, 'model.js'));
const M = globalThis.FPLModel;
const t0 = Date.now();
const R = M.build(D, {});
console.log('build ms', Date.now() - t0, '| next GW', R.nextGw, '| horizon', R.horizonGws.join(','), '| L', R.L.toFixed(3));
console.log('calibration', R.calib.goalCalib.toFixed(3), R.calib.assistCalib.toFixed(3), R.calib.measured.totals);
const TS = id => R.teams[id].short_name;
console.log('\nTEAMS att/def:');
Object.values(R.teams).sort((a, b) => b.att - a.att).forEach(t => console.log(' ', t.short_name.padEnd(4), 'att', t.att.toFixed(2), 'def', t.def.toFixed(2), 'played', t.played, 'prevXg', t.prevXg && t.prevXg.toFixed(2), t.promoted ? 'PROMOTED' : ''));
const pl = Object.values(R.players);
console.log('\nTOP 15 by EP next GW:');
pl.sort((a, b) => b.epNext - a.epNext).slice(0, 15).forEach(p => {
  const c = p.comp[R.nextGw];
  console.log(' ', p.web_name.padEnd(16), TS(p.team), p.posName, '£' + p.price, 'EP', p.epNext.toFixed(2), 'h', p.hEp.toFixed(1), 'xMin', Math.round(p.expMins), 'xG90', p.rates.xg90.toFixed(2), 'xA90', p.rates.xa90.toFixed(2), 'pen90', (p.rates.pen90 * 100).toFixed(1) + '%', 'comp', Object.fromEntries(Object.entries(c).filter(([k]) => ['app', 'goals', 'assists', 'penA', 'cs', 'gc', 'saves', 'dc', 'bonus', 'cards'].includes(k)).map(([k, v]) => [k, +v.toFixed(2)])), '|', p.priorSrc);
});
console.log('\nTOP GK:'); pl.filter(p => p.pos === 1).sort((a, b) => b.epNext - a.epNext).slice(0, 5).forEach(p => console.log(' ', p.web_name, TS(p.team), p.epNext.toFixed(2), 'saves90', p.rates.saves90.toFixed(2), 'pCS', (p.comp[R.nextGw].pCS * 100).toFixed(0) + '%'));
console.log('\nTOP DEF:'); pl.filter(p => p.pos === 2).sort((a, b) => b.epNext - a.epNext).slice(0, 6).forEach(p => console.log(' ', p.web_name, TS(p.team), p.epNext.toFixed(2), 'dc90', p.rates.dc90.toFixed(1), 'dcPts', p.comp[R.nextGw].dc.toFixed(2), 'cs', p.comp[R.nextGw].cs.toFixed(2)));
console.log('\nFOREIGN PRIOR players (sample):');
pl.filter(p => p.priorSrc && !p.priorSrc.startsWith('Premier') && !p.priorSrc.startsWith('position') && p.expMins > 30).sort((a, b) => b.hEp - a.hEp).slice(0, 8).forEach(p => console.log(' ', p.web_name.padEnd(14), TS(p.team), p.posName, 'EP', p.epNext.toFixed(2), 'xG90', p.rates.xg90.toFixed(2), 'xA90', p.rates.xa90.toFixed(2), '|', p.priorSrc, '| priorW', (p.priorWeight * 100).toFixed(0) + '%'));
console.log('\nPOSITION prior players with minutes (sample):');
pl.filter(p => p.priorSrc.startsWith('position') && p.tot.min > 60).sort((a, b) => b.hEp - a.hEp).slice(0, 6).forEach(p => console.log(' ', p.web_name.padEnd(14), TS(p.team), p.posName, '£' + p.price, 'EP', p.epNext.toFixed(2), 'min', p.tot.min));
const SQ = R.SQ;
if (SQ) {
  console.log('\nSQUAD', SQ.info.name, 'bank', SQ.bank, 'value', SQ.value, 'ftAvail', SQ.ftAvail, 'madeNow', SQ.madeNow, 'ftRemaining', SQ.ftRemaining, 'chipsLeft', SQ.chipsLeft.map(c => c.name + c.start).join(','), 'used', JSON.stringify(SQ.chipsUsed));
  const xi = M.bestXI(SQ.ids, R.nextGw, R.P);
  console.log('bestXI', xi.formation, 'total', xi.total.toFixed(1), 'cap', R.players[xi.captain].web_name, 'bench', xi.benchSum.toFixed(1));
  let t = Date.now(); const sg = M.suggestSingles(SQ, R.P, {}, R.horizonGws, 5); console.log('singles ms', Date.now() - t, 'base', sg.base.toFixed(1));
  sg.list.forEach(r => console.log('  ', R.players[r.out].web_name, '->', R.players[r.in].web_name, 'gain', r.gain.toFixed(1), 'next', r.gainNext.toFixed(1), 'hit', r.hit, 'net', r.net.toFixed(1)));
  t = Date.now(); const db = M.suggestDoubles(SQ, R.P, {}, R.horizonGws, 5); console.log('doubles ms', Date.now() - t);
  db.list.forEach(r => console.log('  ', r.out.map(i => R.players[i].web_name).join('+'), '->', r.in.map(i => R.players[i].web_name).join('+'), 'gain', r.gain.toFixed(1), 'hit', r.hit, 'net', r.net.toFixed(1)));
  t = Date.now(); const wc = M.optimiseSquad(SQ.ids, SQ.sellValue + SQ.bank, R.P, R.S, R.horizonGws, {}); console.log('wildcard ms', Date.now() - t, 'value', wc.value.toFixed(1), 'cost', wc.cost, 'budget', SQ.sellValue + SQ.bank);
  console.log('  ', wc.ids.map(i => R.players[i].web_name + '(' + R.players[i].price + ')').join(', '));
  t = Date.now(); const fh = M.optimiseSquad(M.cheapStart(R.P), SQ.sellValue + SQ.bank, R.P, R.S, R.horizonGws, { singleGw: R.nextGw }); console.log('freehit ms', Date.now() - t, 'value', fh.value.toFixed(1), 'cost', fh.cost);
}
// sanity checks
const bad = pl.filter(p => !isFinite(p.epNext) || !isFinite(p.hEp));
console.log('\nnon-finite EP count:', bad.length, bad.slice(0, 5).map(p => p.web_name));
const neg = pl.filter(p => p.epNext < -0.5);
console.log('very negative EP:', neg.length);
console.log('avg EP next among xMin>60:', (pl.filter(p => p.expMins > 60).reduce((a, p) => a + p.epNext, 0) / pl.filter(p => p.expMins > 60).length).toFixed(2));
// plays-as "new role" and the per-player history dial (roadmap item 0, 2026-09-11): pick a midfielder with a PL prior
// and 200+ minutes this season; his own position as plays-as must reset the prior at oopPriorMins, 'fast' must keep his
// prior at the same weight, 'none' must leave this season's rates alone, and none of them may move start chance or minutes
const cand = pl.find(p => p.pos === 3 && p.tot.min >= 200 && p.priorSrc.startsWith('Premier') && p.tot.xa > 0);
if (cand) {
  const K0 = M.DEFAULT_SETTINGS.oopPriorMins, wK = K0 / (K0 + cand.tot.min);
  const own = M.build(D, { posOverride: { [cand.id]: 3 } }).players[cand.id];
  const fast = M.build(D, { priorWeightOverride: { [cand.id]: 'fast' } }).players[cand.id];
  const none = M.build(D, { priorWeightOverride: { [cand.id]: 'none' } }).players[cand.id];
  const near = (a, b, tol) => Math.abs(a - b) <= tol;
  const ok = own.oop && own.rolePos === 3 && own.priorK === K0 && near(own.priorWeights.xa90, wK, 1e-9)
    && fast.priorK === K0 && near(fast.priorWeights.xa90, wK, 1e-9) && near(fast.prior.xa90, cand.prior.xa90, 1e-9)
    && none.priorK === 0 && none.priorWeights.xa90 === 0 && near(none.rates.xa90, cand.xa90This, 1e-9)
    && [own, fast, none].every(q => q.pStart === cand.pStart && q.expMins === cand.expMins && q.mps === cand.mps);
  console.log('\nplays-as new role / history dial on', cand.web_name, TS(cand.team), 'min', cand.tot.min, '| xA90 base', cand.rates.xa90.toFixed(3), 'own-role', own.rates.xa90.toFixed(3), 'fast', fast.rates.xa90.toFixed(3), 'none', none.rates.xa90.toFixed(3), 'this season', cand.xa90This.toFixed(3), '| prior wt', (cand.priorWeights.xa90 * 100).toFixed(0) + '%', (own.priorWeights.xa90 * 100).toFixed(0) + '%', (fast.priorWeights.xa90 * 100).toFixed(0) + '%', (none.priorWeights.xa90 * 100).toFixed(0) + '%', '|', ok ? 'OK' : 'FAIL');
  if (!ok) process.exitCode = 1;
}
// save points are floor(saves/3) (2026-09-11): the starting keeper with the most expected saves must project strictly
// below E[saves]/3 and above zero, and the helper must give the exact Poisson E[floor(S/3)] at lambda 3, which is 0.665
{
  const eSaves = p => { const f = p.fixByGw[R.nextGw][0]; return f ? p.rates.saves90 * p.expMins / 90 * f.defScale : 0; };
  const gk = pl.filter(p => p.pos === 1 && p.expMins > 45).sort((a, b) => eSaves(b) - eSaves(a))[0];
  const sv = gk ? gk.comp[R.nextGw].saves : 0, lin = gk ? eSaves(gk) / 3 : 0;
  const h = M.expFloorDiv(3, 3);
  const ok = !!gk && sv > 0 && sv < lin && Math.abs(h - 0.665) < 5e-4;
  console.log('save points floor(S/3) on', gk && gk.web_name, gk && TS(gk.team), '| E[saves]', gk && eSaves(gk).toFixed(2), 'E[S]/3', lin.toFixed(3), 'savePts', sv.toFixed(3), '| expFloorDiv(3,3)', h.toFixed(4), '|', ok ? 'OK' : 'FAIL');
  if (!ok) process.exitCode = 1;
}
// club start cap (2026-09-11): only eleven start, so per club the keepers' effective start chances (avail * pStart) must
// sum to at most 1 and the outfielders' to at most 10, nobody may be raised, and with the cap off at least one club
// should exceed a cap (else say so)
{
  const sums = P => { const s = {}; Object.values(P).forEach(p => { const k = p.team + (p.pos === 1 ? ':gk' : ':out'); s[k] = (s[k] || 0) + p.avail * p.pStart; }); return s; };
  const over = s => Object.keys(s).filter(k => s[k] > (k.endsWith(':gk') ? 1.0001 : 10.0001));
  const onOver = over(sums(R.players));
  const off = M.build(D, { clubStartCap: false }).players;
  const offSums = sums(off), offOver = over(offSums).sort((a, b) => offSums[b] - offSums[a]);
  const raised = pl.filter(p => p.pStart > off[p.id].pStart + 1e-9).length;
  const ok = onOver.length === 0 && raised === 0;
  console.log('club start cap: clubs over a cap with it on', onOver.length, '| cap off', offOver.length, offOver.length ? '(' + offOver.slice(0, 5).map(k => TS(Number(k.split(':')[0])) + ' ' + k.split(':')[1] + ' ' + offSums[k].toFixed(2)).join(', ') + ')' : '(no club exceeds a cap today)', '| players raised by the cap', raised, '|', ok ? 'OK' : 'FAIL');
  if (!ok) process.exitCode = 1;
}
// match-day market blend (roadmap item 2, 2026-09-11): in the next gameweek every fixture with an upcoming odds row must
// carry the market's lambdas and sit at the blend at the default weight, an unpriced one must equal the model; a later
// gameweek must be untouched (market null, lam = model); weight 0 must reproduce the model lambdas exactly
{
  const w = M.DEFAULT_SETTINGS.marketFixtureWeight, near = (a, b) => Math.abs(a - b) < 1e-9;
  const up = ((D.fd || {}).upcoming || []).filter(r => M.marketLambdas(r.o));
  // rows dated before the next deadline belong to a week already under way (football-data.co.uk can lag a few days
  // in replacing fixtures.csv, as on 2026-12-04 with GW13's midweek games still listed): they cannot price next week
  const nextDl = (((D.fpl.events || []).find(e => e.id === R.nextGw) || {}).deadline_time || '').slice(0, 10);
  const upNext = up.filter(r => !r.d || !nextDl || r.d >= nextDl);
  const hasOdds = f => up.some(r => r.h === f.teamH && r.a === f.teamA);
  const next = R.F.all.filter(f => f.gw === R.nextGw), later = R.F.all.filter(f => f.gw === R.nextGw + 1);
  const priced = next.filter(hasOdds);
  const okNext = next.every(f => (hasOdds(f) && !f.finished)
    ? (f.lamHMarket != null && f.lamAMarket != null && f.marketW === w && near(f.lamH, (1 - w) * f.lamHModel + w * f.lamHMarket) && near(f.lamA, (1 - w) * f.lamAModel + w * f.lamAMarket))
    : (f.lamHMarket == null && f.marketW === 0 && near(f.lamH, f.lamHModel) && near(f.lamA, f.lamAModel)));
  const okLater = (later.length > 0 || R.nextGw >= 38) && later.every(f => f.lamHMarket == null && f.marketW === 0 && near(f.lamH, f.lamHModel) && near(f.lamA, f.lamAModel));
  const F0 = M.build(D, { marketFixtureWeight: 0 }).F.all;
  const okZero = F0.length === R.F.all.length && F0.every((f, i) => f.marketW === 0 && near(f.lamH, f.lamHModel) && near(f.lamA, f.lamAModel) && near(f.lamH, R.F.all[i].lamHModel) && near(f.lamA, R.F.all[i].lamAModel));
  const okDerived = priced.every(f => { const t = R.F.byTeam[f.teamH].find(x => x.id === f.id); return t && near(t.lamFor, f.lamH) && near(t.pCS, Math.exp(-f.lamA)) && near(t.attScale * R.L * R.teams[f.teamH].att, f.lamH); });
  const ok = okNext && okLater && okZero && okDerived && (priced.length > 0 || upNext.length === 0);
  const eg = priced[0];
  console.log('market blend GW' + R.nextGw + ':', priced.length, 'of', next.length, 'fixtures priced at weight', w, eg ? '(e.g. ' + TS(eg.teamH) + '-' + TS(eg.teamA) + ' home xG model ' + eg.lamHModel.toFixed(2) + ' market ' + eg.lamHMarket.toFixed(2) + ' blended ' + eg.lamH.toFixed(2) + ')' : '(no upcoming odds rows for GW' + R.nextGw + ' today' + (up.length > upNext.length ? ', ' + (up.length - upNext.length) + ' for games before its deadline' : '') + ')', '| GW' + (R.nextGw + 1) + ' untouched', okLater ? 'yes' : 'NO', '| weight 0 = model', okZero ? 'yes' : 'NO', '| derived figures follow the blend', okDerived ? 'yes' : 'NO', '|', ok ? 'OK' : 'FAIL');
  if (!ok) process.exitCode = 1;
}
// midweek flags (roadmap item 3 phase 1, 2026-09-11): over the next eight gameweeks every club with a European game in its
// Fotmob schedule must have at least one flagged PL fixture, every flag must sit within 0 and 4.5 days of kickoff and come
// from a competitive game (no friendlies), and the flags must be flags only: the same data with the schedules deleted must
// give every player exactly the same ep in every week (on the 2026-09-11 data: 51 of 80 fixtures flagged, avg EP 3.32 either way)
{
  const gws = R.GWS.slice(0, 8);
  const hasSched = Object.values(R.F.schedules).some(l => l.length > 0);
  const euro = Object.values(R.teams).filter(t => (R.F.schedules[t.id] || []).some(r => r.kind === 'europe'));
  const flagsOf = f => [f.midweekBefore, f.midweekAfter].filter(Boolean);
  const inWin = t => (R.F.byTeam[t.id] || []).filter(f => gws.includes(f.gw));
  const allFlags = Object.values(R.teams).flatMap(t => inWin(t).flatMap(flagsOf));
  const okEuro = !hasSched || (euro.length > 0 && euro.every(t => inWin(t).some(f => flagsOf(f).length > 0)));
  const okRange = allFlags.every(m => m.days >= 0 && m.days <= 4.5 && !/friendl/i.test(m.comp) && (m.kind === 'europe' || m.kind === 'cup'))
    && Object.values(R.F.schedules).every(l => l.every(r => !/friendl/i.test(r.comp)));
  const D2 = JSON.parse(JSON.stringify(D)); delete D2.fotmob.schedules;
  const R2 = M.build(D2, {});
  const moved = pl.filter(p => { const q = R2.players[p.id]; return !q || q.epNext !== p.epNext || q.hEp !== p.hEp || R.GWSX.some(g => (q.ep[g] || 0) !== (p.ep[g] || 0)); }).length;
  const win = R.F.all.filter(f => gws.includes(f.gw));
  const flagged = win.filter(f => f.midweekH.before || f.midweekH.after || f.midweekA.before || f.midweekA.after).length;
  const ok = okEuro && okRange && moved === 0;
  console.log('midweek flags GW' + gws[0] + '-' + gws[gws.length - 1] + ':', flagged, 'of', win.length, 'PL fixtures flagged (' + allFlags.length + ' club-side flags) |', hasSched ? euro.length + ' European clubs all flagged ' + (okEuro ? 'yes' : 'NO') : 'no schedules in the data today', '| every flag within 0..4.5 days and competitive', okRange ? 'yes' : 'NO', '| players whose ep moves without schedules', moved, '|', ok ? 'OK' : 'FAIL');
  if (!ok) process.exitCode = 1;
}
// points distribution (roadmap item 4, 2026-09-11): for every player with a fixture next week the exact distribution's
// mean must equal his ep within 0.02, the SD must be positive for anyone with expMins > 30, the PMF must sum to one,
// and the top captain's tripled SD must be plausible (on the 2026-09-11 data Palmer at 7.0 EP has SD 4.7, tripled 14.0;
// a week's points for a premium attacker spread about 4-5 either side, so the tripled figure lives between 6 and 18)
{
  const g = R.nextGw, withFix = pl.filter(p => (p.fixByGw[g] || []).length);
  let maxDiff = 0, offMass = 0;
  withFix.forEach(p => { const d = M.pointsDist(p, g); maxDiff = Math.max(maxDiff, Math.abs(d.mean - p.ep[g])); if (Math.abs(d.pmf.p.reduce((a, b) => a + b, 0) - 1) > 1e-9) offMass++; });
  const noSd = withFix.filter(p => p.expMins > 30 && !(M.pointsDist(p, g).sd > 0)).length;
  const cap = withFix.sort((a, b) => b.epNext - a.epNext)[0];
  const d1 = cap ? M.pointsDist(cap, g) : null, d3 = cap ? M.pointsDistScaled(cap, g, 3) : null;
  const okScale = !!cap && Math.abs(d3.sd - 3 * d1.sd) < 1e-9 && Math.abs(d3.mean - 3 * d1.mean) < 1e-9;
  const ok = withFix.length > 0 && maxDiff < 0.02 && offMass === 0 && noSd === 0 && okScale && d3.sd > 6 && d3.sd < 18;
  console.log('points distribution GW' + g + ':', withFix.length, 'players with a fixture | max |mean - ep|', maxDiff.toExponential(1), '| PMFs not summing to one', offMass, '| expMins > 30 with SD <= 0', noSd, '| top captain', cap && cap.web_name, 'EP', cap && cap.epNext.toFixed(2), 'SD', d1 && d1.sd.toFixed(2), 'P(10+)', d1 && (d1.p10 * 100).toFixed(0) + '%', 'P(2 or less)', d1 && (d1.p2 * 100).toFixed(0) + '%', 'tripled SD', d3 && d3.sd.toFixed(2), '|', ok ? 'OK' : 'FAIL');
  if (!ok) process.exitCode = 1;
}
// captain framing against the field (roadmap item 4 second half, 2026-09-11): crowdCaptain for the next gameweek must
// return an id with a source string; for the top five by ep every pBeat must lie strictly inside (0, 1) with
// pBeat + pTie <= 1; the field captain's own row, if he is among them, is 'safe' with pBeat 0 and pTie 1, otherwise
// every row is 'differential'; and the framing must not touch anyone's ep (on the 2026-09-11 data: Haaland from FPL
// GW3, 71% owned, Palmer beats him 55% of the time for a gain vs field of +3.1)
{
  const g = R.nextGw, K = M.crowdCaptain(D, g, R.players);
  const five = pl.filter(p => (p.fixByGw[g] || []).length).sort((a, b) => b.epNext - a.epNext).slice(0, 5).map(p => p.id);
  const F = M.captainFraming(R, D, g, five), rows = F.rows;
  const own = rows.find(r => K && r.id === K.id), others = rows.filter(r => !K || r.id !== K.id);
  const okK = !!K && typeof K.id === 'number' && typeof K.source === 'string' && K.source.length > 0 && K.ownership >= 0 && K.ownership <= 1;
  const okP = rows.length === five.length && others.every(r => r.pBeat > 0 && r.pBeat < 1 && r.pBeat + r.pTie <= 1 + 1e-9 && r.label === 'differential');
  const okOwn = own ? (own.label === 'safe' && own.pBeat === 0 && own.pTie === 1) : others.every(r => r.label === 'differential');
  const okEp = rows.every(r => r.ep === R.players[r.id].ep[g] && Math.abs(r.gainVsField - (r.ep - r.eoK * r.epK)) < 1e-9);
  const ok = okK && okP && okOwn && okEp && typeof F.note === 'string';
  console.log('captain framing GW' + g + ':', 'field captain', K && R.players[K.id].web_name, K && K.source, K && (K.ownership * 100).toFixed(0) + '% owned', '|', rows.map(r => R.players[r.id].web_name + ' ' + r.label + ' P(beats) ' + (r.pBeat * 100).toFixed(0) + '% gain ' + r.gainVsField.toFixed(1)).join(', '), '|', ok ? 'OK' : 'FAIL');
  if (!ok) process.exitCode = 1;
}
