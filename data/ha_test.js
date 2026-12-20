// Does a club's home advantage persist from one season to the next?   node data/ha_test.js
//
// For every club-season in the football-data.co.uk results, the home/away swing is measured as
//   attack swing  = log(goals for at home per game / goals for away per game)  - log(league home/away goal ratio)
//   defence swing = log(goals against away per game / goals against at home)  - log(league home/away goal ratio)
//   club factor   = the average of the two (the Clarke & Norman 1995 single home-advantage-per-club model,
//                   in multiplicative form; a club plays every opponent once at home and once away, so the
//                   opponents cancel and the swing is the club's own).
// Then the correlation between consecutive seasons over every club that stayed up. If club home advantage were
// a real, stable trait, the correlation would be clearly positive and K = n(1-r)/r (n = 38 matches) would give
// the empirical-Bayes prior weight. Measured 2026-09-11 over 2021/22 to 2025/26: r = -0.12 pooled, +0.13 attack
// only, +0.04 defence only (standard error about 0.12), and the spread of one-season estimates (0.19) equals
// the spread Poisson noise alone would produce (0.19). So the model uses one league-wide home factor and no
// club splits. Re-run after each season to see whether that changes.
const fs = require('fs');
const path = require('path');
const D = JSON.parse(fs.readFileSync(path.join(__dirname, 'fpl_data.json'), 'utf8'));
const fd = D.fd || {};
if (!fd.ok) { console.log('No football-data.co.uk data in fpl_data.json: run refresh.py first.'); process.exit(1); }

const codes = Object.keys(fd.seasons).sort().filter(c => fd.seasons[c].length >= 300);
const label = c => c.slice(0, 2) + '/' + c.slice(2);
const mean = a => a.reduce((s, v) => s + v, 0) / a.length;
const sd = a => { const m = mean(a); return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / (a.length - 1)); };
function corr(x, y) {
  const mx = mean(x), my = mean(y);
  let sxy = 0, sxx = 0, syy = 0;
  x.forEach((a, i) => { sxy += (a - mx) * (y[i] - my); sxx += (a - mx) ** 2; syy += (y[i] - my) ** 2; });
  return sxy / Math.sqrt(sxx * syy);
}
function clubSwings(rows) {
  const t = {};
  let hg = 0, ag = 0;
  rows.forEach(r => {
    hg += r.hg; ag += r.ag;
    t[r.hn] = t[r.hn] || { gfh: 0, gah: 0, nh: 0, gfa: 0, gaa: 0, na: 0 };
    t[r.an] = t[r.an] || { gfh: 0, gah: 0, nh: 0, gfa: 0, gaa: 0, na: 0 };
    t[r.hn].gfh += r.hg; t[r.hn].gah += r.ag; t[r.hn].nh++;
    t[r.an].gfa += r.ag; t[r.an].gaa += r.hg; t[r.an].na++;
  });
  const H2 = hg / ag, out = {};
  Object.entries(t).forEach(([k, v]) => {
    const att = Math.log((v.gfh + 0.5) / v.nh) - Math.log((v.gfa + 0.5) / v.na) - Math.log(H2);
    const def = Math.log((v.gaa + 0.5) / v.na) - Math.log((v.gah + 0.5) / v.nh) - Math.log(H2);
    out[k] = { att, def, h: (att + def) / 2 };
  });
  return { out, H: Math.sqrt(H2), n: rows.length };
}
const S = {};
codes.forEach(c => { S[c] = clubSwings(fd.seasons[c]); console.log(`${label(c)}: ${S[c].n} matches, league home factor ${S[c].H.toFixed(3)}`); });
if (codes.length < 2) { console.log('Need at least two finished seasons.'); process.exit(0); }
console.log('\nConsecutive-season persistence, all club pairs pooled (K = n(1-r)/r with n = 38 matches):');
[['h', 'club factor (att+def)'], ['att', 'attack swing'], ['def', 'defence swing']].forEach(([key, name]) => {
  const xs = [], ys = [], per = [];
  for (let i = 1; i < codes.length; i++) {
    const a = S[codes[i - 1]].out, b = S[codes[i]].out;
    const cm = Object.keys(a).filter(k => b[k]);
    const x = cm.map(k => a[k][key]), y = cm.map(k => b[k][key]);
    per.push(`${label(codes[i - 1])}->${label(codes[i])} ${corr(x, y) >= 0 ? '+' : ''}${corr(x, y).toFixed(2)}`);
    xs.push(...x); ys.push(...y);
  }
  const r = corr(xs, ys), K = r > 0 ? 38 * (1 - r) / r : Infinity;
  console.log(`  ${name.padEnd(22)} r = ${r >= 0 ? '+' : ''}${r.toFixed(3)} (se ~${(1 / Math.sqrt(xs.length - 3)).toFixed(2)}, ${xs.length} pairs)  spread of estimates ${sd(xs).toFixed(3)}  K = ${isFinite(K) ? Math.round(K) + ' matches' : 'infinite'}   ${per.join(', ')}`);
});
console.log(`  pure Poisson noise would give a spread of about ${(0.5 * Math.sqrt(4 / (1.45 * 19))).toFixed(3)} for the club factor`);
const last = codes[codes.length - 1];
console.log(`\nRaw club factors, ${label(last)} (exp of the swing; 1.10 = 10% better at home than the league's own home effect), unshrunk:`);
Object.entries(S[last].out).sort((a, b) => b[1].h - a[1].h).forEach(([k, v]) => console.log(`  ${k.padEnd(16)} ${Math.exp(v.h).toFixed(2)}   attack ${Math.exp(v.att).toFixed(2)}  defence ${Math.exp(v.def).toFixed(2)}`));
