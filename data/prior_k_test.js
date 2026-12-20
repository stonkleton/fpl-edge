// Prior-strength test: node data/prior_k_test.js
// Empirical-Bayes prior strength per stat and position.
// within-player noise: from this season's per-GW pairs (per-90 values, games with >= 60 min)
// between-player spread: variance of last season's per-90 rates among regulars (>= 1800 min)
// K_games = within_var / between_var ; K_minutes = 90 * K_games
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const D = JSON.parse(fs.readFileSync(path.join(root, 'data/fpl_data.json'), 'utf8'));
require(path.join(root, 'model.js'));
const R = globalThis.FPLModel.build(D, {});
const pl = Object.values(R.players);
const dcOf = (h, pos) => (h.cbi || 0) + (h.tkl || 0) + (pos >= 3 ? (h.rec || 0) : 0);
const STATS = { xg: h => h.xg || 0, xa: h => h.xa || 0, bonus: h => h.bonus || 0, dc: null };
const mean = a => a.reduce((x, y) => x + y, 0) / a.length;
const variance = a => { const m = mean(a); return mean(a.map(x => (x - m) * (x - m))); };
for (const pos of [1, 2, 3, 4]) {
  const P = pl.filter(p => p.pos === pos);
  const out = [];
  for (const st of ['xg', 'xa', 'bonus', 'dc']) {
    const f = st === 'dc' ? h => dcOf(h, pos) : STATS[st];
    // within: pairs of full games this season
    const diffs = [];
    P.forEach(p => { const gs = p.hist.filter(h => (h.min || 0) >= 60); if (gs.length >= 2) { const a = f(gs[0]) / gs[0].min * 90, b = f(gs[1]) / gs[1].min * 90; diffs.push((a - b) * (a - b) / 2); } });
    const within = diffs.length ? mean(diffs) : NaN;
    // between: last season per-90 among regulars
    const rates = P.filter(p => p.past && p.past.min >= 1800).map(p => {
      const x = p.past; const v = st === 'xg' ? x.xg : st === 'xa' ? x.xa : st === 'bonus' ? x.bonus : ((x.cbi || 0) + (x.tkl || 0) + (pos >= 3 ? (x.rec || 0) : 0));
      return (v || 0) / x.min * 90; });
    if (rates.length < 5) { out.push(`${st}: n/a`); continue; }
    const btw = variance(rates) - within / 30; // remove the noise a 30-game season still carries
    const Kg = within / Math.max(btw, 1e-6);
    out.push(`${st}: within sd/game ${Math.sqrt(within).toFixed(3)} (n=${diffs.length}), between sd ${Math.sqrt(Math.max(btw, 0)).toFixed(3)} mean ${mean(rates).toFixed(3)} (n=${rates.length}) -> K = ${Kg.toFixed(1)} games = ${Math.round(Kg * 90)} min`);
  }
  console.log('POS', pos, R.P.POS_NAMES ? R.P.POS_NAMES[pos] : '', '\n  ' + out.join('\n  '));
}
// what Guéhi's blended xG90 would be at various K
const g = pl.find(p => p.web_name === 'Guéhi');
console.log('\nGuéhi: this season xG', g.tot.xg.toFixed(2), 'in', g.tot.min, 'min; prior xG90', g.prior.xg90.toFixed(3));
[900, 1800, 2700, 3600, 5400].forEach(K => console.log('  K', K, '-> xG90', ((g.tot.npxg + g.prior.xg90 * K / 90) / (g.tot.min / 90 + K / 90)).toFixed(3)));
