// How many past seasons should a player's prior remember, and at what weight?   node data/lookback_test.js
//
// For every player with 900+ minutes in a target season and in the season before it, the target season's
// per-90 xG, xA and bonus are predicted from (a) the previous season alone, (b) the previous two seasons pooled
// with the older one at weight w, (c) three seasons with weights 1, w, w^2. Pooling is by minutes: rate =
// (x1 + w*x2 + w^2*x3) / (m1 + w*m2 + w^2*m3), which is what model.js does. The error is the minutes-weighted
// RMSE of the per-90 rate (weighting by the target season's minutes, so a 3,000-minute regular counts more than
// a 900-minute squad player). Also tested: shrinking the pooled prior towards the position mean with k pseudo
// minutes (Marcel-style), in case a raw two-season average is still too noisy.
// FPL's xG and xA exist from 2022/23, so the targets are 2024/25 and 2025/26 (and 2025/26 alone for three seasons).
const fs = require('fs');
const path = require('path');
const D = JSON.parse(fs.readFileSync(path.join(__dirname, 'fpl_data.json'), 'utf8'));
const POS = { 1: 'GK', 2: 'DEF', 3: 'MID', 4: 'FWD' };
const prevOf = s => { const y = parseInt(s.slice(0, 4), 10); return `${y - 1}/${String(y).slice(2)}`; };
const rows = []; // one per player-season with the seasons before it attached
D.fpl.elements.forEach(p => {
  const s = D.fpl.summaries[p.id]; if (!s || !s.past) return;
  const by = {}; s.past.forEach(x => { if (x.season >= '2022/23' && (x.min || 0) > 0) by[x.season] = x; });
  ['2024/25', '2025/26'].forEach(t => {
    const x0 = by[t], x1 = by[prevOf(t)], x2 = by[prevOf(prevOf(t))], x3 = by[prevOf(prevOf(prevOf(t)))];
    if (!x0 || !x1 || x0.min < 900 || x1.min < 900) return;
    rows.push({ id: p.id, name: p.web_name, pos: p.element_type, t, x0, x1, x2: x2 && x2.min >= 450 ? x2 : null, x3: x3 && x3.min >= 450 ? x3 : null });
  });
});
const STATS = [['xg', 'xG/90'], ['xa', 'xA/90'], ['bonus', 'bonus/90']];
const per90 = (x, k) => (x[k] || 0) / x.min * 90;
const f3 = v => (v == null ? '   -  ' : v.toFixed(3));
const pad = (s, n) => String(s).padEnd(n);
function posMeans(list, k) { // minutes-weighted per-90 by position, from the predictor seasons only (no peeking)
  const acc = {};
  list.forEach(r => { const a = acc[r.pos] = acc[r.pos] || { x: 0, m: 0 }; a.x += r.x1[k] || 0; a.m += r.x1.min; });
  const out = {}; Object.keys(acc).forEach(p => { out[p] = acc[p].x / acc[p].m * 90; });
  return out;
}
function evaluate(list, k, seasons, w, shrinkMins) {
  const pm = posMeans(list, k);
  let se = 0, ae = 0, mw = 0;
  list.forEach(r => {
    let x = r.x1[k] || 0, m = r.x1.min;
    if (seasons >= 2 && r.x2) { x += w * (r.x2[k] || 0); m += w * r.x2.min; }
    if (seasons >= 3 && r.x3) { x += w * w * (r.x3[k] || 0); m += w * w * r.x3.min; }
    const pred = (x + pm[r.pos] * shrinkMins / 90) / (m + shrinkMins) * 90;
    const act = per90(r.x0, k), wt = r.x0.min;
    se += wt * (pred - act) ** 2; ae += wt * Math.abs(pred - act); mw += wt;
  });
  return { rmse: Math.sqrt(se / mw), mae: ae / mw };
}
console.log(`${rows.length} player-seasons with 900+ minutes in both the target and the previous season (targets 2024/25 and 2025/26)`);
const with2 = rows.filter(r => r.x2), with3 = rows.filter(r => r.x3);
console.log(`${with2.length} of them also have 450+ minutes two seasons back, ${with3.length} three seasons back\n`);
const Ws = [0, 0.25, 0.5, 0.75, 1.0];
STATS.forEach(([k, label]) => {
  console.log(`${label}: minutes-weighted RMSE of the per-90 prediction (lower is better)`);
  console.log(pad('', 34) + Ws.map(w => pad('w=' + w, 9)).join(''));
  [[2, with2, 0], [2, with2, 450], [2, with2, 900], [3, with3, 0], [3, with3, 450]].forEach(([n, list, sh]) => {
    const line = pad(`${n} seasons${sh ? ', shrink ' + sh + ' min' : ''} (n=${list.length})`, 34);
    console.log(line + Ws.map(w => pad(f3(evaluate(list, k, n, w, sh).rmse), 9)).join(''));
  });
  console.log('');
});
// fair comparison of two vs three seasons on the players who have three
console.log('Same players (three seasons available): 2 vs 3 seasons, xG/90 RMSE at w = 0.5 / 0.75 / 1.0');
console.log('  2 seasons: ' + [0.5, 0.75, 1].map(w => f3(evaluate(with3, 'xg', 2, w, 0).rmse)).join(' / ') + '   3 seasons: ' + [0.5, 0.75, 1].map(w => f3(evaluate(with3, 'xg', 3, w, 0).rmse)).join(' / '));
console.log('  xA 2 seasons: ' + [0.5, 0.75, 1].map(w => f3(evaluate(with3, 'xa', 2, w, 0).rmse)).join(' / ') + '   3 seasons: ' + [0.5, 0.75, 1].map(w => f3(evaluate(with3, 'xa', 3, w, 0).rmse)).join(' / ') + '\n');
// shrink target: position mean vs price-scaled position mean (FPL price at the start of the target season)
function evaluatePrice(list, k, w, shrinkMins, power) {
  const pm = posMeans(list, k);
  const medCost = {}; [1, 2, 3, 4].forEach(p => { const cs = list.filter(r => r.pos === p).map(r => r.x0.start_cost).sort((a, b) => a - b); medCost[p] = cs.length ? cs[Math.floor(cs.length / 2)] : 50; });
  let se = 0, mw = 0;
  list.forEach(r => {
    let x = r.x1[k] || 0, m = r.x1.min;
    if (r.x2) { x += w * (r.x2[k] || 0); m += w * r.x2.min; }
    const pf = Math.max(0.5, Math.min(2.5, Math.pow(r.x0.start_cost / medCost[r.pos], power)));
    const pred = (x + pm[r.pos] * pf * shrinkMins / 90) / (m + shrinkMins) * 90;
    const act = per90(r.x0, k), wt = r.x0.min;
    se += wt * (pred - act) ** 2; mw += wt;
  });
  return Math.sqrt(se / mw);
}
console.log('Shrink target, two seasons at w = 0.75: position mean vs price-scaled position mean (price^1.5, as the no-history prior uses)');
STATS.forEach(([k, label]) => {
  console.log(`  ${pad(label, 10)} ` + [0, 450, 900, 1800].map(sh => `k=${pad(sh, 5)} pos ${f3(evaluate(with2, k, 2, 0.75, sh).rmse)} price ${f3(evaluatePrice(with2, k, 0.75, sh, 1.5))}`).join('  |  '));
});
// the top end: attackers whose previous-season xG/90 was 0.35 or more (the players FPL decisions are about)
const top = with2.filter(r => r.pos >= 3 && per90(r.x1, 'xg') >= 0.35);
console.log(`\nTop attackers only (MID/FWD with 0.35+ xG/90 the season before, n=${top.length}), xG/90 RMSE:`);
console.log('  one season ' + f3(evaluate(top, 'xg', 1, 0, 0).rmse) + '   two seasons w=0.75 ' + f3(evaluate(top, 'xg', 2, 0.75, 0).rmse)
  + '   + shrink 450 pos ' + f3(evaluate(top, 'xg', 2, 0.75, 450).rmse) + ' / price ' + f3(evaluatePrice(top, 'xg', 0.75, 450, 1.5))
  + '   + shrink 900 pos ' + f3(evaluate(top, 'xg', 2, 0.75, 900).rmse) + ' / price ' + f3(evaluatePrice(top, 'xg', 0.75, 900, 1.5)));
const bias = (list, fn) => { let s = 0, mw = 0; list.forEach(r => { s += r.x0.min * (fn(r) - per90(r.x0, 'xg')); mw += r.x0.min; }); return s / mw; };
const pmTop = posMeans(top, 'xg');
console.log('  mean bias (prediction - actual): one season ' + f3(bias(top, r => per90(r.x1, 'xg'))) + '   two seasons ' + f3(bias(top, r => ((r.x1.xg || 0) + 0.75 * (r.x2.xg || 0)) / (r.x1.min + 0.75 * r.x2.min) * 90))
  + '   two + shrink 900 pos ' + f3(bias(top, r => ((r.x1.xg || 0) + 0.75 * (r.x2.xg || 0) + pmTop[r.pos] * 10) / (r.x1.min + 0.75 * r.x2.min + 900) * 90)) + '\n');
// by position, two seasons, best w
console.log('Two seasons by position, RMSE at w = 0 / 0.5 / 1.0 (xG/90):');
[1, 2, 3, 4].forEach(pos => {
  const list = with2.filter(r => r.pos === pos); if (list.length < 15) return;
  console.log(`  ${pad(POS[pos], 4)} n=${pad(list.length, 4)} ` + [0, 0.5, 1].map(w => f3(evaluate(list, 'xg', 2, w, 0).rmse)).join(' / ') + '   xA: ' + [0, 0.5, 1].map(w => f3(evaluate(list, 'xa', 2, w, 0).rmse)).join(' / '));
});
// the Palmer case: players whose last season was well below their two-season average
console.log('\nBiggest gaps between last season alone and the two-season pool (xG/90, 2025/26 predictors, w = 1):');
rows.filter(r => r.t === '2025/26' && r.x2).map(r => ({ r, one: per90(r.x1, 'xg'), two: ((r.x1.xg || 0) + (r.x2.xg || 0)) / (r.x1.min + r.x2.min) * 90 }))
  .sort((a, b) => Math.abs(b.two - b.one) - Math.abs(a.two - a.one)).slice(0, 8)
  .forEach(({ r, one, two }) => console.log(`  ${pad(r.name, 16)} last ${f3(one)}  pooled ${f3(two)}  actual this target season ${f3(per90(r.x0, 'xg'))}`));
