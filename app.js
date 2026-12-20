/* FPL Edge - screens. Data comes from data/fpl_data.js, maths from model.js */
(function () {
  'use strict';
  const D = window.FPL_DATA;
  const M = window.FPLModel;
  const view = document.getElementById('view');
  if (!D || !D.fpl) {
    view.innerHTML = '<div class="empty">No data found. Double-click <b>refresh.bat</b> first, then open this page again.</div>';
    return;
  }
  const LS = 'fpl-edge-settings-v2';
  const state = {
    tab: 'team', sub: 'lineup', tables: {}, limits: {},
    db: { q: '', pos: 0, team: 0, maxPrice: 0, minMins: 0, groups: { basic: true, model: true, attack: true, fotmob: true, defence: false, market: false } },
    transfers: { singles: null, doubles: null, custom: { out1: '', in1: '', out2: '', in2: '', result: null } },
    planner: { fh: null, wc: null }, chipCache: null, teamsView: 'attack', prices: { mine: false, dir: 'up' },
    modal: { pid: null, inText: '', result: null },
  };
  let S = loadSettings();
  let R = null;

  function loadSettings() {
    let s = {};
    try { s = JSON.parse(localStorage.getItem(LS) || '{}'); } catch (e) { s = {}; }
    if (!s.v2 && s.startPriorGames === 3) s.startPriorGames = 1; // one-off: the old default, moved to recency-heavy on 2026-09-05
    if (s.homeAdv === 1.12) s.homeAdv = null; // one-off 2026-09-11: the fixed default became a measured value (blank = automatic)
    if (s.xgWeight === 0.8) s.xgWeight = 1; // one-off 2026-09-11: team strength moved to expected goals only
    if (s.priorGames === 10 && s.teamPrior == null) s.priorGames = 20; // one-off 2026-09-11: the old default, re-measured with the market starting point
    if (s.lookbackMinMins != null) { delete s.lookbackMinMins; if (s.olderSeasonWeight === 0.7) delete s.olderSeasonWeight; } // one-off 2026-09-11: the player prior now always pools three seasons
    return Object.assign({}, M.DEFAULT_SETTINGS, s);
  }
  function saveSettings() { try { localStorage.setItem(LS, JSON.stringify(S)); } catch (e) { /* ignore */ } }
  function rebuild() {
    R = M.build(D, S);
    attachChips(false);
    state.transfers.singles = null; state.transfers.doubles = null; state.transfers.custom.result = null;
    state.planner.fh = null; state.planner.wc = null;
  }
  // Free Hit ceilings (best XI anyone could field each week within the budget) take a couple of seconds, so they
  // are cached and only redone when the data, the budget, the chip window, the exclusions/locks or the market
  // weight on next week's fixtures change (the other model dials leave the cache alone; Recompute ceilings refreshes it)
  function attachChips(force) {
    const SQ = R.SQ; if (!SQ) { R.P.chipCtx = null; return; }
    const budget = SQ.sellValue + SQ.bank;
    const key = [D.generated_at, Math.round(budget / 5), R.GWSX.join(','), S.squadSource, Object.keys(S.excluded || {}).join(','), Object.keys(S.locked || {}).join(','), S.marketFixtureWeight].join('|');
    if (force || !state.chipCache || state.chipCache.key !== key) state.chipCache = { key, fh: M.fhCeilings(R.P, S, R.GWSX, budget), at: Date.now() };
    R.P.chipCtx = M.chipContext(R, S, state.chipCache.fh);
  }
  const CHIP_NAME = { tc: 'Triple Captain', bb: 'Bench Boost', fh: 'Free Hit' };
  function planLabel(ids) { // "TC GW7 Haaland · FH GW10" for any 15, '' when no chip is placed in the horizon
    const cp = R.P.chipCtx ? M.chipPlan(ids, R.P, S, R.horizonGws) : null;
    if (!cp) return '';
    return ['tc', 'bb', 'fh'].filter(k => cp[k] && cp[k].gw != null && !cp[k].saved).map(k => k.toUpperCase() + ' GW' + cp[k].gw + (k === 'tc' && cp[k].id ? ' ' + PL(cp[k].id).web_name : '')).join(' · ');
  }

  // ------------------------------------------------------------ helpers
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const f1 = x => (x == null || isNaN(x)) ? '–' : Number(x).toFixed(1);
  const f2 = x => (x == null || isNaN(x)) ? '–' : Number(x).toFixed(2);
  const fi = x => (x == null || isNaN(x)) ? '–' : String(Math.round(x));
  const money = t => (t == null || isNaN(t)) ? '–' : '£' + (t / 10).toFixed(1) + 'm';
  const pct = x => (x == null || isNaN(x)) ? '–' : Math.round(x * 100) + '%';
  const sgn = x => (x == null || isNaN(x)) ? '–' : (x > 0 ? '+' : '') + Number(x).toFixed(1);
  const sgnCls = x => (x > 0.05 ? 'pos' : x < -0.05 ? 'neg' : '');
  const TS = id => (R.teams[id] ? R.teams[id].short_name : '?');
  const TN = id => (R.teams[id] ? R.teams[id].name : '?');
  const PL = id => R.players[id];
  const CHIP = { wildcard: 'Wildcard', freehit: 'Free Hit', bboost: 'Bench Boost', '3xc': 'Triple Captain' };
  // the field's captain for a gameweek as text (roadmap item 4, model.js crowdCaptain): who, his overall ownership and
  // where the pick came from. FPL publishes most_captained only after a deadline, so the coming week borrows the latest
  const crowdText = (K, gw) => {
    if (!K) return 'none: FPL has not published a most-captained player yet and there is no week to guess from';
    const src = K.source === 'model guess' ? 'model guess, the highest-owned of the week\'s top five by EP; FPL has not published a most-captained player yet'
      : K.srcGw === gw ? `FPL GW${gw} most captained` : `FPL GW${K.srcGw} most captained; GW${gw}'s is not published until its deadline`;
    return `${esc(PL(K.id).web_name)}, ${pct(K.ownership)} owned (${src})`;
  };
  const CROWD_CAVEAT = 'Top-10k ownership is not available without an external source and the captaincy share is not published, so overall ownership stands in for effective ownership.';
  const GAIN_TIP = 'Expected points gained on the field, roughly EP(choice) - EO x EP(field captain) with EO the field captain\'s effective ownership (here his overall ownership). Ignores the field\'s other captains and takes the two players as independent.';
  function epColor(ep) {
    const t = Math.max(0, Math.min(1, (ep - 1) / 6));
    return `hsl(${Math.round(120 * t)}, 55%, ${Math.round(28 + 8 * t)}%)`;
  }
  const epSpan = ep => `<span class="ep" style="background:${epColor(ep)}">${f1(ep)}</span>`;
  // midweek flags (roadmap item 3, phase 1): a superscript E (European game) or C (domestic cup game) before the fixture
  // text when the club plays a competitive non-PL game in the 4.5 days before kickoff, after it when the game follows;
  // hover for the competition, opponent and gap. Flags only, no projection reads them yet. The markup lives here alone:
  // every ticker cell and fixture label goes through mwWrap, so a design change is one edit
  const MW_LETTER = { europe: 'E', cup: 'C' };
  const mwTitle = (m, side) => `${m.comp} v ${m.opp} (${m.home ? 'H' : 'A'}), ${m.days.toFixed(1)} days ${side}`;
  const mwSup = (m, side) => (m ? `<sup class="mw ${m.kind}" title="${esc(mwTitle(m, side))}">${MW_LETTER[m.kind] || 'C'}</sup>` : '');
  const mwWrap = (f, text) => mwSup(f.midweekBefore, 'before') + text + mwSup(f.midweekAfter, 'after');
  function fixHtml(p, gw) {
    const fx = p.fixByGw[gw] || [];
    if (!fx.length) return '<span class="blank">BLANK</span>';
    return fx.map(f => mwWrap(f, `${TS(f.opp)} (${f.home ? 'H' : 'A'})`)).join(', ');
  }
  function statusBadge(p) {
    const c = p.chance_of_playing_next_round;
    if (p.status === 'a' && (c == null || c >= 100)) return '';
    const cls = (c != null && c >= 75) ? 'warn' : (c != null && c > 0) ? 'bad' : 'out';
    return `<span class="badge ${cls}" title="${esc(p.news || '')}">${c == null ? (p.status === 'u' ? 'LEFT' : 'OUT') : c + '%'}</span>`;
  }
  function priceTrend(p) {
    const v = parseFloat(p.price_change_percent);
    if (isNaN(v)) return '';
    if (v >= 85) return ' <span class="up" title="Price rise likely soon">▲</span>';
    if (v <= -85) return ' <span class="down" title="Price fall likely soon">▼</span>';
    return '';
  }
  // one hot game should not pass unnoticed: flag when a small sample this season lifts the attacking rate
  function sampleInfo(p) {
    const pr = p.prior.xg90 + p.prior.xa90, rt = p.rates.xg90 + p.rates.xa90;
    if (!(p.tot.min > 0 && p.tot.min < 450) || pr < 0.02) return null;
    const lift = rt / pr - 1;
    if (lift < 0.2) return null;
    return { lift, thisR: (p.tot.npxg + p.tot.xa) / p.tot.min * 90, pr, rt };
  }
  function sampleBadge(p) {
    const s = sampleInfo(p);
    return s ? `<span class="badge warn" title="Small sample: ${f2(s.thisR)} npxG+xA per 90 from ${p.tot.min} minutes this season against a prior of ${f2(s.pr)}. The blended rate is ${f2(s.rt)}, ${Math.round(s.lift * 100)}% above the prior.">HOT</span>` : '';
  }
  // where a player's projected points come from over the horizon
  const SRC = [['att', 'Goals & assists', '#f5a04a'], ['cs', 'Clean sheets net of conceded', '#5ac8fa'], ['dc', 'Defensive contribution', '#37d67a'], ['saves', 'Saves', '#9ad0ff'], ['bonus', 'Bonus', '#c792ea'], ['app', 'Appearance & cards', '#5b6b7b']];
  function pointsSource(p) {
    const o = { att: 0, cs: 0, dc: 0, saves: 0, bonus: 0, app: 0, total: 0 };
    R.horizonGws.forEach((g, i) => {
      const c = p.comp[g]; if (!c) return; const w = Math.pow(S.discount, i);
      o.att += w * ((c.goals || 0) * R.P.GOAL[p.posName] + (c.assists || 0) * 3); o.cs += w * ((c.cs || 0) + (c.gc || 0)); o.dc += w * (c.dc || 0);
      o.saves += w * (c.saves || 0); o.bonus += w * (c.bonus || 0); o.app += w * ((c.app || 0) + (c.cards || 0));
    });
    o.total = o.att + o.cs + o.dc + o.saves + o.bonus + o.app;
    return o;
  }
  function sourceBar(p, small) {
    const o = pointsSource(p); if (o.total <= 0) return '';
    const parts = SRC.filter(([k]) => o[k] > 0.001);
    const tip = parts.map(([k, l]) => `${l} ${Math.round(o[k] / o.total * 100)}%`).join(' · ');
    return `<div class="srcbar ${small ? 'sm' : ''}" title="Where the next ${R.horizonGws.length} GWs' points come from: ${tip}">${parts.map(([k, l, col]) => `<i style="width:${Math.max(0, o[k] / o.total * 100).toFixed(1)}%;background:${col}"></i>`).join('')}</div>`;
  }
  function nameCell(p, opts) {
    opts = opts || {};
    return `<a class="pl" data-pid="${p.id}">${esc(p.web_name)}</a> <span class="muted small">${TS(p.team)} ${p.posName}</span>` +
      (opts.noBadges ? '' : statusBadge(p) + (p.penTaker ? '<span class="badge pen" title="First-choice penalty taker">P</span>' : '') + priceTrend(p) + sampleBadge(p) +
        (p.excluded ? '<span class="badge out" title="Excluded from suggestions (your override)">X</span>' : '') +
        (p.locked ? '<span class="badge cap" title="Locked: never sold by suggestions, always in drafts">LOCK</span>' : '') +
        (p.startOverride != null ? `<span class="badge chip" title="Start chance overridden by you">S ${Math.round(p.startOverride * 100)}%</span>` : '') +
        (p.minsOverride != null ? `<span class="badge chip" title="Minutes when starting overridden by you">M ${Math.round(p.minsOverride)}</span>` : '') +
        (p.oop ? `<span class="badge chip" title="Plays as ${p.rolePosName}${p.rolePos === p.pos ? ', new role' : ''} (your override): attacking prior reset to that role's average, this season's numbers take over after ${S.oopPriorMins} minutes">OOP ${p.rolePosName}</span>` : '') +
        (p.histOverride ? `<span class="badge chip" title="History ${p.histOverride} (your override): ${p.histOverride === 'fast' ? 'his prior counts only ' + S.oopPriorMins + ' minutes against this season' : p.histFallback ? 'this season only, but he has no minutes yet so the prior stands' : "this season's per-90 rates only, no prior"}">H!</span>` : ''));
  }
  const playerLabel = p => `${p.web_name} (${TS(p.team)} ${p.posName} £${p.price.toFixed(1)}) #${p.id}`;
  function playerDatalist(id) {
    return `<datalist id="${id || 'all-players'}">${Object.values(R.players).sort((a, b) => a.web_name.localeCompare(b.web_name)).map(p => `<option value="${esc(playerLabel(p))}"></option>`).join('')}</datalist>`;
  }
  function inSquad(id) { return !!(R.SQ && R.SQ.ids.includes(id)); }
  function fmtDate(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    return d.toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  }
  function fmtDay(iso) { // '12 Sep'; a bare date is read at midday UTC so no timezone moves it to the day before
    if (!iso) return '';
    const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso + 'T12:00:00Z' : iso);
    return isNaN(d.getTime()) ? String(iso) : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  }
  function countdown(iso) {
    const ms = new Date(iso) - Date.now();
    if (ms < 0) return 'passed';
    const h = Math.floor(ms / 3.6e6), m = Math.floor((ms % 3.6e6) / 6e4);
    return h >= 48 ? Math.floor(h / 24) + 'd ' + (h % 24) + 'h' : h + 'h ' + m + 'm';
  }

  // ------------------------------------------------------------ generic sortable table
  function table(id, cols, rows, opts) {
    opts = opts || {};
    const st = state.tables[id] || (state.tables[id] = { key: opts.defaultSort || cols[0].k, dir: opts.defaultDir || -1 });
    const col = cols.find(c => c.k === st.key) || cols[0];
    const sv = r => (col.sortVal ? col.sortVal(r) : col.get(r));
    const sorted = [...rows].sort((a, b) => {
      let va = sv(a), vb = sv(b);
      if (typeof va === 'string' || typeof vb === 'string') return String(va || '').localeCompare(String(vb || '')) * -st.dir;
      va = (va == null || isNaN(va)) ? -Infinity : va; vb = (vb == null || isNaN(vb)) ? -Infinity : vb;
      return (va - vb) * st.dir;
    });
    const limit = state.limits[id] || opts.limit || sorted.length;
    const head = cols.map(c => `<th class="${c.num ? 'num' : ''} sortable ${c.k === st.key ? 'sorted' : ''}" data-sort="${c.k}" title="${esc(c.tip || '')}">${c.label}${c.k === st.key ? (st.dir > 0 ? ' ▲' : ' ▼') : ''}</th>`).join('');
    const body = sorted.slice(0, limit).map(r => `<tr class="${opts.rowClass ? opts.rowClass(r) : ''}">` +
      cols.map(c => { const v = c.get(r); return `<td class="${c.num ? 'num' : ''} ${c.cls ? c.cls(v, r) : ''}" ${c.style ? `style="${c.style(v, r)}"` : ''}>${c.fmt ? c.fmt(v, r) : esc(v)}</td>`; }).join('') + '</tr>').join('');
    return `<div class="tbl-wrap"><table class="tbl" data-tid="${id}"><thead><tr>${head}</tr></thead><tbody>${body || '<tr><td colspan="' + cols.length + '" class="muted">Nothing to show</td></tr>'}</tbody></table></div>` +
      (sorted.length > limit ? `<div class="more"><button class="btn sec" data-more="${id}">Show more (${sorted.length - limit} hidden)</button></div>` : '');
  }

  // ------------------------------------------------------------ column registry for player tables
  function COLS() {
    const g = R.nextGw;
    const fm = p => p.fm || {};
    const per90 = (v, m) => (m > 0 && v != null ? v / m * 90 : null);
    return {
      name: { k: 'name', label: 'Player', get: p => p.web_name, fmt: (v, p) => nameCell(p) },
      price: { k: 'price', label: '£', num: true, get: p => p.price, fmt: v => v.toFixed(1) },
      own: { k: 'own', label: 'Own%', num: true, get: p => p.own, fmt: v => v.toFixed(1) },
      pts: { k: 'pts', label: 'Pts', num: true, get: p => p.total_points, tip: 'FPL points this season' },
      ppg: { k: 'ppg', label: 'PPG', num: true, get: p => parseFloat(p.points_per_game), fmt: f1 },
      form: { k: 'form', label: 'Form', num: true, get: p => parseFloat(p.form), fmt: f1 },
      mins: { k: 'mins', label: 'Min', num: true, get: p => p.minutes },
      starts: { k: 'starts', label: 'St', num: true, get: p => p.starts, tip: 'Starts' },
      nextFix: { k: 'nextFix', label: 'GW' + g, get: p => fixHtml(p, g), fmt: v => v, sortVal: p => ((p.fixByGw[g] || [])[0] || {}).attScale || 0 },
      epNext: { k: 'epNext', label: 'EP GW' + g, num: true, get: p => p.epNext, fmt: v => epSpan(v), tip: 'Projected points next gameweek' },
      // roadmap item 4: the spread of next week's points from the exact distribution (model.js pointsDist); blank on a blank gameweek
      sd: { k: 'sd', label: 'SD', num: true, get: p => (p.distNext ? p.distNext.sd : null), fmt: f1, tip: 'Spread of next gameweek\'s points: standard deviation of the exact points distribution built from the same projection (minutes, goals, assists, clean sheet, bonus). Captain doubles it, Triple Captain triples it. Goals, assists and clean sheets are taken as independent, so the true spread is a little different' },
      p10: { k: 'p10', label: 'P(10+)', num: true, get: p => (p.distNext ? p.distNext.p10 : null), fmt: pct, tip: 'Chance of a haul: 10 or more points next gameweek, from the same distribution as SD' },
      hEp: { k: 'hEp', label: 'EP ' + S.horizon + 'GW', num: true, get: p => p.hEp, fmt: f1, tip: 'Projected points over the planning horizon (discounted)' },
      valueH: { k: 'valueH', label: 'EP/£m', num: true, get: p => p.valueH, fmt: f2, tip: 'Horizon EP per £m of price' },
      xMins: { k: 'xMins', label: 'xMin', num: true, get: p => p.expMins, fmt: fi, tip: 'Expected minutes next match' },
      pStart: { k: 'pStart', label: 'Start%', num: true, get: p => p.pStart * p.avail, fmt: pct },
      pGoal: { k: 'pGoal', label: 'P(G)', num: true, get: p => (p.comp[g] || {}).pGoal, fmt: pct, tip: 'Chance of at least one goal next GW' },
      pAssist: { k: 'pAssist', label: 'P(A)', num: true, get: p => (p.comp[g] || {}).pAssist, fmt: pct },
      pCS: { k: 'pCS', label: 'P(CS)', num: true, get: p => (p.comp[g] || {}).pCS, fmt: pct, tip: 'Team clean sheet probability next GW' },
      g: { k: 'g', label: 'G', num: true, get: p => p.goals_scored },
      a: { k: 'a', label: 'A', num: true, get: p => p.assists },
      xg: { k: 'xg', label: 'xG', num: true, get: p => parseFloat(p.expected_goals), fmt: f2 },
      xa: { k: 'xa', label: 'xA', num: true, get: p => parseFloat(p.expected_assists), fmt: f2 },
      xgi: { k: 'xgi', label: 'xGI', num: true, get: p => parseFloat(p.expected_goal_involvements), fmt: f2 },
      xg90: { k: 'xg90', label: 'npxG/90*', num: true, get: p => p.rates.xg90, fmt: f2, tip: 'Model rate, non-penalty: this season blended with prior' },
      xa90: { k: 'xa90', label: 'xA/90*', num: true, get: p => p.rates.xa90, fmt: f2, tip: 'Model rate: this season blended with prior' },
      xg90This: { k: 'xg90This', label: 'npxG/90', num: true, get: p => p.xg90This, fmt: f2, tip: 'This season only, non-penalty' },
      xa90This: { k: 'xa90This', label: 'xA/90', num: true, get: p => p.xa90This, fmt: f2, tip: 'This season only' },
      src: { k: 'src', label: 'Source', get: p => { const o = pointsSource(p); return o.total > 0 ? o.att / o.total : 0; }, fmt: (v, p) => sourceBar(p), tip: 'Where the horizon points come from: orange goals & assists, blue clean sheets, green defensive contribution, purple bonus, grey appearance. Sorts by the goals & assists share.' },
      attShare: { k: 'attShare', label: 'Att%', num: true, get: p => { const o = pointsSource(p); return o.total > 0 ? o.att / o.total : 0; }, fmt: pct, tip: 'Share of horizon points from goals and assists' },
      priorSrc: { k: 'priorSrc', label: 'Prior', get: p => p.priorSrc, fmt: v => `<span class="muted small">${esc(v)}</span>` },
      npxg: { k: 'npxg', label: 'npxG', num: true, get: p => fm(p).npxg, fmt: f2, tip: 'Fotmob non-penalty xG' },
      xgot: { k: 'xgot', label: 'xGOT', num: true, get: p => fm(p).xgot, fmt: f2, tip: 'Fotmob xG on target (shot quality after the shot)' },
      sh: { k: 'sh', label: 'Sh', num: true, get: p => fm(p).sh, tip: 'Shots (Fotmob)' },
      sot: { k: 'sot', label: 'SoT', num: true, get: p => fm(p).sot },
      bcc: { k: 'bcc', label: 'BCC', num: true, get: p => fm(p).bcc, tip: 'Big chances created' },
      bcm: { k: 'bcm', label: 'BCM', num: true, get: p => fm(p).bcm, tip: 'Big chances missed' },
      cc: { k: 'cc', label: 'CC', num: true, get: p => fm(p).cc, tip: 'Chances created' },
      tib: { k: 'tib', label: 'TiB', num: true, get: p => fm(p).tib, tip: 'Touches in opposition box' },
      fouled: { k: 'fouled', label: 'Fouled', num: true, get: p => fm(p).fouled, tip: 'Fouls won' },
      penw: { k: 'penw', label: 'PenW', num: true, get: p => fm(p).penw, tip: 'Penalties won' },
      pen90: { k: 'pen90', label: 'PenW/90*', num: true, get: p => p.rates.pen90, fmt: v => (v * 100).toFixed(1) + '%', tip: 'Model rate of winning a penalty per 90' },
      rating: { k: 'rating', label: 'FM rtg', num: true, get: p => fm(p).ratingAvg, fmt: f2, tip: 'Fotmob average rating' },
      fpts: { k: 'fpts', label: 'FM fpts', num: true, get: p => fm(p).fpts, tip: 'Fantasy points per Fotmob' },
      cs: { k: 'cs', label: 'CS', num: true, get: p => p.clean_sheets },
      gc: { k: 'gc', label: 'GC', num: true, get: p => p.goals_conceded },
      xgc: { k: 'xgc', label: 'xGC', num: true, get: p => parseFloat(p.expected_goals_conceded), fmt: f2 },
      dc: { k: 'dc', label: 'DefCon', num: true, get: p => p.tot.dc, tip: 'Qualifying defensive actions this season' },
      dc90: { k: 'dc90', label: 'DC/90*', num: true, get: p => p.rates.dc90, fmt: f1, tip: 'Model rate of defensive actions per 90' },
      dcHit: { k: 'dcHit', label: 'DC hit%', num: true, get: p => (p.tot.g60 ? p.tot.dcHits / p.tot.g60 : null), fmt: pct, tip: 'Share of 60+ min games reaching the 2-point threshold' },
      pDC: { k: 'pDC', label: 'P(DC)', num: true, get: p => (p.comp[g] || {}).pDC, fmt: pct, tip: 'Chance of reaching the defensive contribution threshold next GW, given he plays' },
      dcEp: { k: 'dcEp', label: 'DC EP', num: true, get: p => (p.comp[g] || {}).dc, fmt: f2, tip: 'Expected defensive contribution points next GW' },
      tkl: { k: 'tkl', label: 'Tkl', num: true, get: p => p.tackles },
      cbi: { k: 'cbi', label: 'CBI', num: true, get: p => p.clearances_blocks_interceptions },
      rec: { k: 'rec', label: 'Rec', num: true, get: p => p.recoveries },
      saves: { k: 'saves', label: 'Sv', num: true, get: p => p.saves },
      gprev: { k: 'gprev', label: 'GPrev', num: true, get: p => fm(p).gprev, fmt: f2, tip: 'Goals prevented (Fotmob)' },
      bonus: { k: 'bonus', label: 'Bon', num: true, get: p => p.bonus },
      bps: { k: 'bps', label: 'BPS', num: true, get: p => p.bps },
      tin: { k: 'tin', label: 'In (GW)', num: true, get: p => p.transfers_in_event, fmt: v => (v || 0).toLocaleString() },
      tout: { k: 'tout', label: 'Out (GW)', num: true, get: p => p.transfers_out_event, fmt: v => (v || 0).toLocaleString() },
      pcp: { k: 'pcp', label: 'Price %', num: true, get: p => parseFloat(p.price_change_percent), fmt: v => isNaN(v) ? '–' : fi(v) + '%', tip: 'Progress towards a price change (100 = about to rise, -100 = about to fall)' },
      penOrder: { k: 'penOrder', label: 'Pen#', num: true, get: p => p.penalties_order, fmt: v => v || '' },
      ckOrder: { k: 'ckOrder', label: 'CK#', num: true, get: p => p.corners_and_indirect_freekicks_order, fmt: v => v || '', tip: 'Corner / indirect free kick order' },
      fkOrder: { k: 'fkOrder', label: 'FK#', num: true, get: p => p.direct_freekicks_order, fmt: v => v || '', tip: 'Direct free kick order' },
      sell: { k: 'sell', label: 'Sell', num: true, get: p => (R.SQ ? R.SQ.sell[p.id] : null), fmt: money },
    };
  }

  // ------------------------------------------------------------ header / tabs
  const TABS = [['team', 'My Team'], ['prices', 'Prices'], ['db', 'Database'], ['teams', 'Teams'], ['settings', 'Settings']];
  function renderHeader() {
    document.getElementById('tabs').innerHTML = TABS.map(([k, l]) => `<button data-tab="${k}" class="${state.tab === k ? 'active' : ''}">${l}</button>`).join('');
    const ev = D.fpl.events.find(e => e.id === R.nextGw);
    const fm = D.fotmob || {}, fd = D.fd || {};
    const fmTxt = fm.ok ? '<span class="up">on</span>' : '<span class="down">off</span>' + (fm.snapshot_from ? ` (past seasons from the ${fmtDay(fm.snapshot_from)} snapshot)` : '');
    const fdTxt = fd.stale ? ` · football-data <span class="down">stale</span>${fd.as_of ? ' (' + fmtDay(fd.as_of) + ')' : ''}` : '';
    document.getElementById('meta').innerHTML =
      `Data refreshed ${fmtDate(D.generated_at)} · Fotmob ${fmTxt}${fdTxt}<br>` +
      (ev ? `GW${ev.id} deadline ${fmtDate(ev.deadline_time)} (${countdown(ev.deadline_time)})` : '');
  }

  // ------------------------------------------------------------ My Team
  function noSquadPanel() {
    const e = D.fpl.entry;
    return `<div class="panel"><h2>Your team is not loaded yet</h2>
      ${e && e.error ? `<div class="warnbox">FPL returned an error for team ID ${esc(e.id)}: ${esc(e.error)}</div>` : ''}
      <p>To load your squad, bank and transfers automatically:</p>
      <ol><li>Open fantasy.premierleague.com, click <b>Points</b> and read the number in the address bar, e.g. <code>fantasy.premierleague.com/entry/1234567/event/3</code> → your ID is <code>1234567</code>.</li>
      <li>Double-click <b>refresh.bat</b>. It asks for the ID the first time and remembers it in <code>config.json</code>.</li></ol>
      <p class="muted">Until then the Database and Teams tabs work fully, and the Planner shows league-wide picks.</p></div>`;
  }

  function pitch(ids, gw, capId, viceId, benchIds, opts) {
    opts = opts || {};
    const hl = opts.highlight || [];
    const rows = [1, 2, 3, 4].map(pos => ids.filter(id => PL(id).pos === pos));
    const card = (id, bench) => {
      const p = PL(id);
      const isHl = hl.includes(id);
      return `<div class="pcard ${bench ? 'bench' : ''} ${isHl ? (opts.hlClass || 'hl') : ''}" data-pid="${id}">
        ${isHl ? `<span class="badge cb ${opts.hlClass === 'hl-out' ? 'bad' : 'cap'}" style="right:auto;left:-6px">${opts.hlLabel || 'NEW'}</span>` : ''}
        ${id === capId ? '<span class="badge cap cb">C</span>' : id === viceId ? '<span class="badge vc cb">V</span>' : ''}
        <div class="n">${esc(p.web_name)}</div><div class="o">${TS(p.team)} · ${fixHtml(p, gw)}</div>
        <div class="e">${f1(p.ep[gw] || 0)} pts</div>${sourceBar(p, true)}${statusBadge(p)}${sampleBadge(p)}</div>`;
    };
    return `<div class="pitch">${rows.map(r => `<div class="line">${r.map(id => card(id, false)).join('')}</div>`).join('')}
      ${benchIds && benchIds.length ? `<div class="line bench-line">${benchIds.map(id => card(id, true)).join('')}</div>` : ''}</div>`;
  }

  // ---- manual squad editor -------------------------------------------------
  const SLOTS = [1, 1, 2, 2, 2, 2, 2, 3, 3, 3, 3, 3, 4, 4, 4];
  function fplSquadIds() {
    const R2 = M.build(D, Object.assign({}, S, { squadSource: 'fpl' }));
    return R2.SQ ? { ids: R2.SQ.ids, bank: R2.SQ.bank / 10, ft: R2.SQ.ftRemaining } : null;
  }
  function initMsq(forceFpl) {
    const ms = S.manualSquad;
    const names = new Array(15).fill('');
    let bank = 0, ft = 1, wc = false;
    let ids = null;
    if (!forceFpl && ms && Array.isArray(ms.ids) && ms.ids.length === 15) { ids = ms.ids; bank = ms.bank; ft = ms.ft; wc = !!ms.wc; }
    else { const f = fplSquadIds(); if (f) { ids = f.ids; bank = f.bank; ft = f.ft; } }
    if (ids) {
      const byPos = { 1: [], 2: [], 3: [], 4: [] };
      ids.forEach(id => { if (PL(id)) byPos[PL(id).pos].push(id); });
      SLOTS.forEach((pos, i) => { const id = byPos[pos].shift(); names[i] = id ? playerLabel(PL(id)) : ''; });
    }
    return { names, bank: bank == null ? '' : bank, ft: ft == null ? '' : ft, wc, msg: null };
  }
  function squadSourcePanel() {
    const src = S.squadSource || 'fpl';
    const e = D.fpl.entry;
    const fplAvail = !!(e && !e.error && e.picks);
    const msq = state.msq || (state.msq = initMsq());
    const open = state.msqOpen || (src === 'manual' && !S.manualSquad);
    const groups = [['Goalkeepers', [0, 1]], ['Defenders', [2, 3, 4, 5, 6]], ['Midfielders', [7, 8, 9, 10, 11]], ['Forwards', [12, 13, 14]]];
    const editor = `<div style="margin-top:10px"><div class="row">${groups.map(([label, idx]) => `<div><div class="muted small" style="margin-bottom:4px">${label}</div>${idx.map(i => `<input list="all-players" data-slot="${i}" value="${esc(msq.names[i])}" placeholder="Player" style="width:100%;margin-bottom:4px">`).join('')}</div>`).join('')}</div>
      <div class="row" style="margin-top:8px;align-items:flex-end">
        <div style="flex:0 0 140px"><label class="muted small">Bank £m<br><input type="number" step="0.1" data-msq="bank" value="${esc(msq.bank)}" style="width:100%"></label></div>
        <div style="flex:0 0 140px"><label class="muted small">Free transfers<br><input type="number" step="1" data-msq="ft" value="${esc(msq.ft)}" style="width:100%" ${msq.wc ? 'disabled' : ''}></label></div>
        <div style="flex:0 0 auto"><label class="chk"><input type="checkbox" data-msq="wc" ${msq.wc ? 'checked' : ''}> Wildcard active this gameweek</label></div>
        <div style="flex:0 0 auto"><button class="btn" data-action="msq-save">Save and use this squad</button> <button class="btn sec" data-action="msq-copy" ${fplAvail ? '' : 'disabled'}>Copy from FPL feed</button></div>
      </div>
      ${msq.msg ? `<div class="${msq.msg.ok ? 'note' : 'warnbox'}">${esc(msq.msg.text)}</div>` : ''}
      <div class="muted small" style="margin-top:6px">Type a few letters and pick from the list. Purchase prices for sell values are set in Settings.</div></div>`;
    return `<div class="panel"><div class="row" style="align-items:center">
        <div style="flex:0 0 auto"><b>Squad source</b></div>
        <label class="chk" style="flex:0 0 auto"><input type="radio" name="sqsrc" data-sqsrc="fpl" ${src === 'fpl' ? 'checked' : ''} ${fplAvail ? '' : 'disabled'}> FPL feed${fplAvail ? ` (GW${e.picks_event} picks + published transfers)` : ' (no team loaded)'}</label>
        <label class="chk" style="flex:0 0 auto"><input type="radio" name="sqsrc" data-sqsrc="manual" ${src === 'manual' ? 'checked' : ''} ${S.manualSquad ? '' : 'disabled'}> Manual squad${S.manualSquad ? '' : ' (save one first)'}</label>
        <button class="btn sec" style="flex:0 0 auto" data-action="msq-toggle">${open ? 'Hide editor' : 'Edit manual squad'}</button>
        <div class="muted small">FPL hides this gameweek's picks and transfers until the deadline. After a wildcard or transfers made this week, enter your squad here. Once the deadline has passed and you refresh, the app goes back to the FPL feed by itself.</div>
      </div>${(state.weekNotes || []).map(t => `<div class="note">${esc(t)}</div>`).join('')}${open ? editor : ''}${playerDatalist()}</div>`;
  }
  function saveManualSquad() {
    const msq = state.msq;
    const ids = [], errs = [];
    msq.names.forEach((v, i) => {
      const id = parsePlayerInput(v);
      if (!id) { errs.push(`Slot ${i + 1}: no player recognised.`); return; }
      if (PL(id).pos !== SLOTS[i]) { errs.push(`${PL(id).web_name} is a ${PL(id).posName}, not a ${M.POS[SLOTS[i]]}.`); return; }
      if (ids.includes(id)) { errs.push(`${PL(id).web_name} is listed twice.`); return; }
      ids.push(id);
    });
    if (!errs.length) {
      const cnt = {};
      ids.forEach(id => { cnt[PL(id).team] = (cnt[PL(id).team] || 0) + 1; });
      Object.keys(cnt).forEach(t => { if (cnt[t] > 3) errs.push(`${TN(Number(t))}: ${cnt[t]} players (max 3).`); });
    }
    if (errs.length) { msq.msg = { ok: false, text: errs.join(' ') }; return; }
    S.manualSquad = { ids, bank: Number(msq.bank) || 0, ft: msq.ft === '' ? 1 : Number(msq.ft), wc: !!msq.wc, gw: R.nextGw };
    S.squadSource = 'manual';
    saveSettings(); rebuild();
    msq.msg = { ok: true, text: `Saved. Squad value ${money(R.SQ.value)}, bank ${money(R.SQ.bank)}.` };
  }

  // ------------------------------------------------------------ My Team hub
  const SUBTABS = [['lineup', 'Lineup'], ['transfers', 'Transfers'], ['chips', 'Wildcard & Free Hit'], ['planner', 'Planner']];
  function subTabBar() {
    return `<div class="subtabs">${SUBTABS.map(([k, l]) => `<button data-sub="${k}" class="${state.sub === k ? 'active' : ''}">${l}</button>`).join('')}</div>`;
  }
  function summaryCards(SQ) {
    const g = R.nextGw; const info = SQ.info || {};
    const last = ((SQ.history || {}).current || []).slice(-1)[0] || {};
    const ev = D.fpl.events.find(e => e.id === g);
    return `<div class="cards">
        <div class="card"><div class="lbl">Team</div><div class="val">${esc(info.name || (SQ.manual ? 'Manual squad' : ''))}</div><div class="sub">${esc((info.player_first_name || '') + ' ' + (info.player_last_name || ''))}${SQ.manual ? ' <span class="badge chip">manual</span>' : ''}</div></div>
        <div class="card"><div class="lbl">Overall</div><div class="val">${(info.summary_overall_points || 0).toLocaleString()} pts</div><div class="sub">Rank ${(info.summary_overall_rank || 0).toLocaleString()}</div></div>
        <div class="card"><div class="lbl">Last GW${last.event || ''}</div><div class="val">${last.points != null ? last.points : '–'} pts</div><div class="sub">GW rank ${(last.rank || 0).toLocaleString()} · bench ${last.points_on_bench || 0}</div></div>
        <div class="card"><div class="lbl">Value / Bank</div><div class="val">${money(SQ.value)}</div><div class="sub">Bank ${money(SQ.bank)}${SQ.bankOverridden ? ` <span class="badge warn" title="Set in Settings → Overrides; FPL's figure is ${money(SQ.bankComputed)}. Cleared automatically after the GW${g} deadline.">your override</span>` : ''} · sell value ${money(SQ.sellValue)}</div></div>
        <div class="card"><div class="lbl">Free transfers</div><div class="val">${SQ.wcActive ? '∞' : SQ.ftRemaining}</div><div class="sub">${SQ.wcActive ? 'wildcard active this gameweek' : SQ.manual ? 'as entered in the manual squad' : SQ.ftOverridden ? `<span class="badge warn" title="Set in Settings → Overrides. Cleared automatically after the GW${g} deadline.">your override</span> FPL's count: ${SQ.ftComputed}` : `${SQ.ftAvail} available for GW${g}${SQ.madeNow ? ', ' + SQ.madeNow + ' used' : ''}`}</div></div>
        <div class="card"><div class="lbl">Chips left</div><div class="val" style="font-size:14px">${SQ.chipsLeft.map(c => `<span class="badge chip" title="GW${c.start}-${c.stop}">${CHIP[c.name] || c.name}</span>`).join(' ') || 'none'}</div><div class="sub">Used: ${SQ.chipsUsed.map(c => (CHIP[c.name] || c.name) + ' GW' + c.event).join(', ') || 'none'}</div></div>
        <div class="card"><div class="lbl">GW${g} deadline</div><div class="val">${ev ? countdown(ev.deadline_time) : '–'}</div><div class="sub">${ev ? fmtDate(ev.deadline_time) : ''}</div></div>
      </div>`;
  }
  function renderTeam() {
    const SQ = R.SQ;
    let html = squadSourcePanel();
    html += SQ ? summaryCards(SQ) : noSquadPanel();
    html += subTabBar();
    const need = '<div class="muted" style="padding:10px 0">Load your team or save a manual squad first.</div>';
    if (state.sub === 'transfers') html += SQ ? transfersSection(SQ) : need;
    else if (state.sub === 'chips') html += SQ ? chipsSection(SQ) : need;
    else if (state.sub === 'planner') html += plannerSection(SQ);
    else html += SQ ? lineupSection(SQ) : '';
    return html;
  }

  // ---- week-bound state ---------------------------------------------------------
  // A manual squad (typed in, moves applied here, a wildcard draft) and the Settings bank / free-transfer overrides
  // describe one gameweek (tagged .gw / S.overrideGw). Once a refresh after that deadline moves the data on, FPL's own
  // squad and figures are current, so the app drops them and says so once. Untagged ones (saved before 2026-12-05)
  // count as this week's. Chip pins to a week already gone go back to "model decides"; purchase prices typed for a
  // player you no longer hold go (FPL resets the price when you buy him again).
  const NEXT_GW = D.fpl.next_event || ((D.fpl.current_event || 0) + 1);
  function expireWeekState() {
    const notes = [];
    const e = D.fpl.entry, feedOk = !!(e && !e.error && e.picks);
    const ms = S.manualSquad;
    if (ms && ms.gw == null) ms.gw = NEXT_GW;
    if (ms && ms.gw < NEXT_GW && feedOk && e.picks_event >= ms.gw) {
      const wasManual = S.squadSource === 'manual';
      if (ms.origin === 'fpl') S.manualSquad = null;
      S.squadSource = 'fpl';
      if (wasManual) notes.push(`GW${ms.gw}'s deadline has passed and this refresh has your real squad, so the app is back on the FPL feed${ms.origin === 'fpl' ? ' (the moves you tried in the app for GW' + ms.gw + ' are cleared)' : ' (your manual squad is still saved)'}.`);
    }
    const hasOv = k => S[k] != null && S[k] !== '';
    if ((hasOv('bankOverride') || hasOv('ftOverride')) && S.overrideGw == null) S.overrideGw = NEXT_GW;
    if (S.overrideGw != null && S.overrideGw < NEXT_GW) {
      if (hasOv('bankOverride') || hasOv('ftOverride')) notes.push(`Your GW${S.overrideGw} ${[hasOv('bankOverride') ? 'bank (£' + Number(S.bankOverride).toFixed(1) + 'm)' : '', hasOv('ftOverride') ? 'free transfers (' + S.ftOverride + ')' : ''].filter(Boolean).join(' and ')} override${hasOv('bankOverride') && hasOv('ftOverride') ? 's are' : ' is'} cleared: FPL's own figures are current again.`);
      S.bankOverride = null; S.ftOverride = null; S.overrideGw = null;
    }
    if (S.chipPlan) Object.keys(S.chipPlan).forEach(k => { if (typeof S.chipPlan[k] === 'number' && S.chipPlan[k] < NEXT_GW) S.chipPlan[k] = 'auto'; });
    if (S.purchase && feedOk) {
      const held = new Set([...(e.picks.picks || []).map(x => String(x.element)), ...(e.transfers || []).filter(t => t.event > e.picks_event).map(t => String(t.element_in)), ...((S.manualSquad && S.manualSquad.ids) || []).map(String)]);
      Object.keys(S.purchase).forEach(id => { if (!held.has(id)) delete S.purchase[id]; });
    }
    state.weekNotes = notes;
    saveSettings();
  }

  // ---- moves applied inside the app (they live in the manual squad) ----------
  function applyMoves(outs, ins) {
    const SQ = R.SQ; if (!SQ) return;
    const ids = SQ.ids.slice(); let bank = SQ.bank;
    const prev = (S.squadSource === 'manual' && S.manualSquad) ? S.manualSquad : null;
    const moves = prev && prev.moves ? prev.moves.slice() : [];
    const bought = Object.assign({}, prev && prev.bought); // what a player bought here cost (tenths), for his sell price
    for (let i = 0; i < outs.length; i++) {
      const k = ids.indexOf(outs[i]); if (k < 0 || ids.includes(ins[i])) continue;
      const delta = SQ.sell[outs[i]] - PL(ins[i]).now_cost;
      ids[k] = ins[i]; bank += delta; moves.push({ out: outs[i], in: ins[i], delta }); bought[ins[i]] = PL(ins[i]).now_cost;
    }
    const ftStart = prev && prev.ftStart != null ? prev.ftStart : (SQ.wcActive ? 99 : SQ.ftRemaining);
    const wc = !!SQ.wcActive;
    S.manualSquad = { ids, bank: bank / 10, ft: wc ? 1 : Math.max(0, ftStart - moves.length), wc, moves, ftStart, bought, gw: R.nextGw, origin: prev ? (prev.origin || 'manual') : 'fpl' };
    S.squadSource = 'manual'; state.msq = null; saveSettings(); rebuild(); state.sub = 'lineup'; render();
  }
  function undoMoves(all) {
    const ms = S.manualSquad; if (!ms || !ms.moves || !ms.moves.length) return;
    const ids = ms.ids.slice(); let bank = Math.round(Number(ms.bank) * 10);
    const n = all ? ms.moves.length : 1;
    for (let i = 0; i < n; i++) { const m = ms.moves.pop(); const k = ids.indexOf(m.in); if (k >= 0) ids[k] = m.out; bank -= m.delta; }
    ms.ids = ids; ms.bank = bank / 10; ms.ft = ms.wc ? ms.ft : Math.max(0, (ms.ftStart != null ? ms.ftStart : 1) - ms.moves.length);
    if (!ms.moves.length && ms.origin === 'fpl') { S.manualSquad = null; S.squadSource = 'fpl'; }
    state.msq = null; saveSettings(); rebuild(); render();
  }
  function movesPanel() {
    const ms = S.squadSource === 'manual' ? S.manualSquad : null;
    if (!ms || !ms.moves || !ms.moves.length) return '';
    const hits = ms.wc ? 0 : Math.max(0, ms.moves.length - (ms.ftStart != null ? ms.ftStart : 0)) * 4;
    return `<div class="panel"><b>Moves applied in the app this week</b> <span class="muted small">${ms.moves.length} transfer${ms.moves.length > 1 ? 's' : ''} · ${ms.wc ? 'wildcard active, no hits' : 'hit cost ' + hits + ' pts'}</span>
      <div style="margin-top:6px">${ms.moves.map(m => `<div>${nameCell(PL(m.out), { noBadges: true })} → ${nameCell(PL(m.in))} <span class="muted small">(${m.delta >= 0 ? '+' : ''}${(m.delta / 10).toFixed(1)}m)</span></div>`).join('')}</div>
      <div style="margin-top:8px"><button class="btn sec" data-action="undo-move">Undo last move</button> <button class="btn sec" data-action="undo-all">Undo all moves</button></div>
      <div class="muted small" style="margin-top:6px">These only exist in the app. Make the real transfers on fantasy.premierleague.com.</div></div>`;
  }

  // ---- Lineup -------------------------------------------------------------
  function lineupSection(SQ) {
    const g = R.nextGw;
    const best = M.bestXI(SQ.ids, g, R.P);
    const hasPicks = !!SQ.picks;
    const curXi = hasPicks ? SQ.picks.filter(x => x.position <= 11).map(x => x.element) : [];
    const curBench = hasPicks ? SQ.picks.filter(x => x.position > 11).sort((a, b) => a.position - b.position).map(x => x.element) : [];
    const curCap = SQ.captain, sugCap = best.captain;
    const changes = [];
    const outOfXi = curXi.filter(id => !best.xi.includes(id) && SQ.ids.includes(id));
    const intoXi = best.xi.filter(id => !curXi.includes(id));
    if (SQ.later.length) changes.push(`You have already made ${SQ.later.length} transfer(s) for GW${g}: ${SQ.later.map(t => esc(PL(t.element_out).web_name) + ' → ' + esc(PL(t.element_in).web_name)).join(', ')}.`);
    if (hasPicks && curCap && sugCap !== curCap) changes.push(`Captain: model prefers <b>${esc(PL(sugCap).web_name)}</b> (${f1(PL(sugCap).ep[g])}) over your current <b>${esc(PL(curCap).web_name)}</b> (${f1((PL(curCap) || {}).ep ? PL(curCap).ep[g] : 0)}).`);
    if (hasPicks && (outOfXi.length || intoXi.length)) changes.push(`Lineup: bench ${outOfXi.map(id => `<b>${esc(PL(id).web_name)}</b> (${f1(PL(id).ep[g])})`).join(', ') || 'nobody'}; start ${intoXi.map(id => `<b>${esc(PL(id).web_name)}</b> (${f1(PL(id).ep[g])})`).join(', ') || 'nobody'}.`);
    const cp = R.P.chipCtx ? M.chipPlan(SQ.ids, R.P, S, R.horizonGws) : null;
    if (cp) ['tc', 'bb', 'fh'].forEach(k => { const c = cp[k]; if (c && c.gw === g && !c.saved) changes.push(`Chip: the plan plays <b>${CHIP_NAME[k]}</b> this week${k === 'tc' && c.id ? ' on <b>' + esc(PL(c.id).web_name) + '</b>' : ''} (+${f1(c.raw)}). Details and pins on the Planner sub-tab.`); });
    const curTotal = curXi.reduce((a, id) => a + (PL(id).ep[g] || 0), 0) + (curCap && PL(curCap) ? PL(curCap).ep[g] || 0 : 0);
    const C = COLS();
    const cols = [C.name, C.price, C.sell, C.nextFix, C.epNext, C.hEp, C.xMins, C.pStart, C.pGoal, C.pAssist, C.pCS, C.src, C.own, C.pcp];
    const rows = SQ.ids.map(id => PL(id));
    // captain options (roadmap item 4): the five best of the suggested XI with the spread of their week from the exact
    // points distribution; the Triple Captain columns are the tripled points (mean and SD), computed on demand
    const vice = viceOf(best);
    const capIds = best.xi.map(id => PL(id)).sort((a, b) => (b.ep[g] || 0) - (a.ep[g] || 0)).slice(0, 5).map(p => p.id);
    // ... and framed against the field's captain (model.js captainFraming): P(beats him) from the two exact
    // distributions, the rough gain on the field EP(C) - EO x EP(K), and safe (he is the field's captain) or differential
    const fr = M.captainFraming(R, D, g, capIds), frBy = {}; fr.rows.forEach(r => { frBy[r.id] = r; });
    const capRows = capIds.map(id => PL(id)).map(p => {
      const d = M.pointsDist(p, g), t = M.pointsDistScaled(p, g, 3), r = frBy[p.id];
      const tag = r ? `<span class="badge chip" style="margin:0" title="${r.label === 'safe' ? esc('The field\'s captain: you move with the ' + pct(r.eoK) + ' of the field who own him; the gain shown is what his points earn against the rest') : esc(r.cost > 0 ? 'Gives up ' + f1(r.cost) + ' expected points for the differential: the field captain projects higher' : 'No expected cost for the differential: he projects at least as high as the field captain')}">${r.label}</span>` : '';
      return `<tr><td>${nameCell(p)}${p.id === best.captain ? ' <span class="badge cap">C</span>' : p.id === vice ? ' <span class="badge vc">V</span>' : ''}</td><td>${fixHtml(p, g)}</td><td class="num">${epSpan(p.ep[g] || 0)}</td><td class="num">${f1(d.sd)}</td><td class="num">${pct(d.p10)}</td><td class="num">${pct(d.p2)}</td><td class="num">${f1(t.mean)}</td><td class="num">${f1(t.sd)}</td><td class="num" title="${r && fr.crowd ? (r.label === 'safe' ? 'He is the field captain: no comparison' : esc('P(his points > ' + PL(fr.crowd.id).web_name + '\'s), ties ' + pct(r.pTie))) : ''}">${r && r.pBeat != null && r.label !== 'safe' ? pct(r.pBeat) : '–'}</td><td class="num" title="${esc(GAIN_TIP)}${r ? esc(' Here ' + f1(r.ep) + ' - ' + pct(r.eoK) + ' x ' + f1(r.epK) + '.') : ''}">${r ? sgn(r.gainVsField) : '–'}</td><td>${tag}</td></tr>`;
    }).join('');
    const capTable = `<h2>Captain options for GW${g}</h2>
      <div class="muted small" style="margin-bottom:4px">The best five of the suggested XI. SD and the two probabilities come from the exact distribution of each player's points this week (his own points, before any captaincy); doubling as captain doubles both the points and the SD. The Triple Captain columns are the tripled points: mean and SD. Goals, assists and clean sheets are taken as independent, so the true spread is a little different.</div>
      <div class="muted small" style="margin-bottom:4px">Field captain: ${crowdText(fr.crowd, g)}. P(beats crowd) is the chance his points beat the field captain's, from the two distributions; gain vs field is the rough EP(choice) - EO × EP(field captain), on the captain's extra points; safe = he is the field captain, differential = anyone else, with the expected cost in the hover. ${CROWD_CAVEAT}</div>
      <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Player</th><th>GW${g}</th><th class="num" title="Projected points, his own">EP</th><th class="num" title="Standard deviation of his points this week">SD</th><th class="num" title="Chance of 10 or more points">P(10+)</th><th class="num" title="Chance of 2 points or fewer">P(2 or less)</th><th class="num" title="Triple Captain: three times his points">TC EP</th><th class="num" title="Triple Captain: standard deviation of the tripled points">TC SD</th><th class="num" title="Chance his points beat the field captain's this week (exact, the two taken as independent)">P(beats crowd)</th><th class="num" title="${esc(GAIN_TIP)}">Gain vs field</th><th title="Safe = the field's captain; differential = anyone else. Each tag's tooltip gives the expected cost">Crowd</th></tr></thead><tbody>${capRows}</tbody></table></div>`;
    return movesPanel() + `
      <div class="row">
        <div><h2>Suggested lineup for GW${g} <span class="muted small">${best.formation ? best.formation.join('-') : ''} · ${f1(best.total)} pts incl. captain</span></h2>
          ${pitch(best.xi, g, best.captain, viceOf(best), best.bench)}
        </div>
        ${hasPicks ? `<div><h2>Your current lineup <span class="muted small">${f1(curTotal)} pts incl. captain</span></h2>
          ${pitch(curXi, g, curCap, SQ.vice, curBench)}
          ${changes.length ? `<div class="note">${changes.map(c => '<div>' + c + '</div>').join('')}</div>` : '<div class="note">Your lineup and captain already match the model.</div>'}
        </div>` : `<div><h2>Your current lineup</h2><div class="note">Manual squad: FPL has not published a lineup for this squad yet, so there is nothing to compare against. Use the suggested lineup on the left.</div></div>`}
      </div>
      ${capTable}
      <h2>Squad detail</h2>
      ${table('squad', cols, rows, { defaultSort: 'epNext' })}`;
  }
  function viceOf(best) {
    const rest = best.xi.filter(id => id !== best.captain);
    return rest.sort((a, b) => (PL(b).ep[R.nextGw] || 0) - (PL(a).ep[R.nextGw] || 0))[0] || null;
  }

  // ---- Transfers ----------------------------------------------------------
  function transfersSection(SQ) {
    const g = R.nextGw, gws = R.horizonGws;
    if (!state.transfers.singles) state.transfers.singles = M.suggestSingles(SQ, R.P, S, gws, 25);
    const sg = state.transfers.singles;
    const basePlan = planLabel(SQ.ids);
    const applyBtn = (outs, ins) => `<button class="btn sec" data-action="apply-tr" data-out="${outs.join(',')}" data-in="${ins.join(',')}" title="Apply to your squad in the app">Apply</button>`;
    const pairCols = [
      { k: 'out', label: 'Out', get: r => PL(r.out).web_name, fmt: (v, r) => nameCell(PL(r.out)) },
      { k: 'in', label: 'In', get: r => PL(r.in).web_name, fmt: (v, r) => nameCell(PL(r.in)) },
      { k: 'cost', label: '£ in', num: true, get: r => PL(r.in).price, fmt: v => v.toFixed(1) },
      { k: 'bank', label: 'Bank after', num: true, get: r => r.bankAfter, fmt: money },
      { k: 'fix', label: 'Next fixtures (in)', get: r => R.horizonGws.map(gw => fixHtml(PL(r.in), gw)).join(' · '), fmt: v => `<span class="small">${v}</span>`, sortVal: r => r.gain },
      { k: 'gainNext', label: 'Gain GW' + g, num: true, get: r => r.gainNext, fmt: v => `<span class="${sgnCls(v)}">${sgn(v)}</span>` },
      { k: 'gain', label: 'Gain ' + gws.length + 'GW', num: true, get: r => r.gain, fmt: v => `<span class="${sgnCls(v)}">${sgn(v)}</span>` },
      { k: 'hit', label: 'Hit', num: true, get: r => -r.hit, fmt: v => v ? String(v) : '0' },
      { k: 'net', label: 'Net', num: true, get: r => r.net, fmt: v => `<b class="${sgnCls(v)}">${sgn(v)}</b>` },
      { k: 'chips', label: 'Chip plan', get: r => planLabel(SQ.ids.map(id => (id === r.out ? r.in : id))), fmt: v => (v === basePlan ? '<span class="muted small">as now</span>' : `<span class="small">${esc(v) || 'none'}</span>`), tip: 'The chip plan the model would follow with this squad; "as now" = the same as for your current squad' },
      { k: 'apply', label: '', get: r => r.net, fmt: (v, r) => applyBtn([r.out], [r.in]) },
    ];
    const dbl = state.transfers.doubles;
    const dblCols = [
      { k: 'out', label: 'Out', get: r => r.out.map(id => PL(id).web_name).join(', '), fmt: (v, r) => r.out.map(id => nameCell(PL(id), { noBadges: true })).join('<br>') },
      { k: 'in', label: 'In', get: r => r.in.map(id => PL(id).web_name).join(', '), fmt: (v, r) => r.in.map(id => nameCell(PL(id))).join('<br>') },
      { k: 'cost', label: '£ in', num: true, get: r => r.in.reduce((a, id) => a + PL(id).price, 0), fmt: v => v.toFixed(1) },
      { k: 'bank', label: 'Bank after', num: true, get: r => r.bankAfter, fmt: money },
      { k: 'gainNext', label: 'Gain GW' + g, num: true, get: r => r.gainNext, fmt: v => `<span class="${sgnCls(v)}">${sgn(v)}</span>` },
      { k: 'gain', label: 'Gain ' + gws.length + 'GW', num: true, get: r => r.gain, fmt: v => `<span class="${sgnCls(v)}">${sgn(v)}</span>` },
      { k: 'hit', label: 'Hit', num: true, get: r => -r.hit, fmt: v => v ? String(v) : '0' },
      { k: 'net', label: 'Net', num: true, get: r => r.net, fmt: v => `<b class="${sgnCls(v)}">${sgn(v)}</b>` },
      { k: 'chips', label: 'Chip plan', get: r => planLabel(SQ.ids.map(id => { const k = r.out.indexOf(id); return k >= 0 ? r.in[k] : id; })), fmt: v => (v === basePlan ? '<span class="muted small">as now</span>' : `<span class="small">${esc(v) || 'none'}</span>`) },
      { k: 'apply', label: '', get: r => r.net, fmt: (v, r) => applyBtn(r.out, r.in) },
    ];
    const cu = state.transfers.custom;
    const squadOpts = sel => `<option value="">– none –</option>` + SQ.ids.map(id => `<option value="${id}" ${String(sel) === String(id) ? 'selected' : ''}>${esc(PL(id).web_name)} (${PL(id).posName} £${PL(id).price.toFixed(1)}, sells ${money(SQ.sell[id])})</option>`).join('');
    let custom = '';
    if (cu.result) {
      const r = cu.result;
      custom = r.error ? `<div class="warnbox">${esc(r.error)}</div>` :
        `<div class="note">Gain GW${g}: <b class="${sgnCls(r.gainNext)}">${sgn(r.gainNext)}</b> · Gain over ${gws.length} GWs: <b class="${sgnCls(r.gain)}">${sgn(r.gain)}</b> · Hit: ${r.hit ? -r.hit : 0} · <b>Net: <span class="${sgnCls(r.net)}">${sgn(r.net)}</span></b> · Bank after: ${money(r.bankAfter)}
         ${!r.teamsOk ? '<div class="down">Breaks the 3-per-club rule.</div>' : ''}${r.bankAfter < 0 ? '<div class="down">Not affordable.</div>' : ''}
         ${r.feasible ? '<div style="margin-top:6px">' + applyBtn(r.outs, r.ins) + '</div>' : ''}</div>`;
    }
    return `
      <div class="note">Current squad projects <b>${f1(sg.base)}</b> pts over GW${gws[0]}–GW${gws[gws.length - 1]} (best XI, captain doubled, discount ${S.discount}/week${R.P.chipCtx ? `, chips included: <b>${esc(basePlan) || 'none placed in the horizon'}</b>` : ''}). "Gain" is the improvement after the transfer, with the chip plan re-solved for the new squad; a hit is worth it when Net stays clearly positive over a few weeks. <b>Apply</b> makes the move in the app so the Lineup and Planner reflect it; undo any time.</div>
      <h2>Best single transfers</h2>
      ${sg.list.length && sg.list[0].gain <= 0.05 ? '<div class="note">No single transfer improves this squad over the horizon. The rows below are the least-bad options.</div>' : ''}
      ${table('singles', pairCols, sg.list, { defaultSort: 'net' })}
      <h2>Best pairs of transfers <button class="btn sec" data-action="doubles">${dbl ? 'Recompute' : 'Compute (takes a few seconds)'}</button></h2>
      ${dbl ? table('doubles', dblCols, dbl.list, { defaultSort: 'net' }) : '<div class="muted small">Not computed yet.</div>'}
      <h2>Try your own</h2>
      <div class="panel"><div class="row">
        <div><label class="muted small">Out 1</label><br><select id="cu-out1" style="width:100%">${squadOpts(cu.out1)}</select></div>
        <div><label class="muted small">In 1 (type to search)</label><br><input id="cu-in1" list="all-players" style="width:100%" value="${esc(cu.in1)}" placeholder="Player name"></div>
        <div><label class="muted small">Out 2</label><br><select id="cu-out2" style="width:100%">${squadOpts(cu.out2)}</select></div>
        <div><label class="muted small">In 2</label><br><input id="cu-in2" list="all-players" style="width:100%" value="${esc(cu.in2)}" placeholder="Player name"></div>
        <div style="flex:0 0 auto;align-self:flex-end"><button class="btn" data-action="evalcustom">Evaluate</button></div>
      </div>${custom}</div>`;
  }
  function parsePlayerInput(v) {
    const m = /#(\d+)\s*$/.exec(v || '');
    if (m) return Number(m[1]);
    const n = (v || '').trim().toLowerCase();
    if (!n) return null;
    const hit = Object.values(R.players).find(p => p.web_name.toLowerCase() === n) || Object.values(R.players).find(p => p.web_name.toLowerCase().startsWith(n));
    return hit ? hit.id : null;
  }
  function evalCustom() {
    const cu = state.transfers.custom;
    cu.out1 = document.getElementById('cu-out1').value; cu.in1 = document.getElementById('cu-in1').value;
    cu.out2 = document.getElementById('cu-out2').value; cu.in2 = document.getElementById('cu-in2').value;
    const outs = [], ins = [];
    cu.result = null;
    [[cu.out1, cu.in1], [cu.out2, cu.in2]].forEach(([o, i]) => {
      if (!o && !i) return;
      const oid = Number(o), iid = parsePlayerInput(i);
      if (!oid || !iid) { cu.result = { error: 'Pick both an Out and an In player for each transfer.' }; return; }
      if (PL(oid).pos !== PL(iid).pos) { cu.result = { error: `${PL(oid).web_name} and ${PL(iid).web_name} play different positions.` }; return; }
      if (R.SQ.ids.includes(iid) || ins.includes(iid)) { cu.result = { error: `${PL(iid).web_name} is already in the squad.` }; return; }
      outs.push(oid); ins.push(iid);
    });
    if (cu.result && cu.result.error) return;
    if (!outs.length) { cu.result = { error: 'Nothing to evaluate.' }; return; }
    cu.result = Object.assign(M.evaluateTransfer(R.SQ, R.P, S, R.horizonGws, outs, ins), { outs, ins });
  }

  // ---- Wildcard & Free Hit --------------------------------------------------
  function chipsSection(SQ) {
    const gws = R.GWS, g = R.nextGw;
    const has = name => SQ.chipsLeft.some(c => c.name === name && c.start <= g);
    const blank = gws.filter(gw => SQ.ids.filter(id => (PL(id).fixByGw[gw] || []).length === 0).length >= 4);
    const fh = state.planner.fh, wc = state.planner.wc;
    let wcHtml = '<div class="muted small">Not computed yet. The optimiser starts from your current squad and from scratch, and keeps the better result. It respects your excluded players, the 3-per-club rule and your budget (sell value + bank).</div>';
    if (wc) {
      const drafts = wcDrafts(wc);
      const sel = Math.min(wc.sel || 0, drafts.length - 1);
      const draft = drafts[sel];
      const dIds = draft.ids;
      const draftName = draft.unlocked ? 'Unlocked draft' : 'Draft ' + (sel + 1);
      const lockCost = wc.unlocked ? wc.unlocked.value - wc.results[0].value : null;
      const cur = M.bestXI(SQ.ids, g, R.P), dr = M.bestXI(dIds, g, R.P);
      const outs = SQ.ids.filter(id => !dIds.includes(id)), ins = dIds.filter(id => !SQ.ids.includes(id));
      const perGw = gws.map(gw => ({ gw, a: M.bestXI(SQ.ids, gw, R.P).total, b: M.bestXI(dIds, gw, R.P).total }));
      const plist = ids => ids.sort((a, b) => PL(a).pos - PL(b).pos || PL(b).hEp - PL(a).hEp).map(id => `<div>${nameCell(PL(id))} <span class="muted small">£${PL(id).price.toFixed(1)} · ${f1(PL(id).hEp)} pts over ${R.horizonGws.length} GWs</span></div>`).join('') || '<div class="muted small">none</div>';
      const best = wc.results[0];
      const picker = drafts.length > 1 ? `<div class="filters" style="margin:8px 0">${drafts.map((r, i) => {
        const diffIn = r.ids.filter(id => !best.ids.includes(id)).map(id => PL(id).web_name).join(', ');
        if (r.unlocked) return `<label class="chk"><input type="radio" name="wcsel" data-wcsel="${i}" ${i === sel ? 'checked' : ''}> Unlocked draft: <b>${f1(r.value)}</b> <span class="muted small">(ignores your locks, ${sgn(r.value - best.value)}; ${esc(diffIn) || 'same players'})</span></label>`;
        return `<label class="chk"><input type="radio" name="wcsel" data-wcsel="${i}" ${i === sel ? 'checked' : ''}> Draft ${i + 1}: <b>${f1(r.value)}</b>${i > 0 ? ` <span class="muted small">(${sgn(r.value - best.value)}; ${esc(diffIn)} instead)</span>` : ' <span class="muted small">(best found)</span>'}</label>`;
      }).join('')}</div>` : '';
      const lockNote = lockCost != null ? `<div class="note">Locks: ${Object.values(R.players).filter(p => p.locked).map(p => esc(p.web_name)).join(', ')}. Best draft with your locks <b>${f1(best.value)}</b> vs <b>${f1(wc.unlocked.value)}</b> without them, so the locks cost <b class="${lockCost > 2 ? 'neg' : ''}">${f1(Math.max(0, lockCost))}</b> pts over ${R.horizonGws.length} GWs. Select "Unlocked draft" below to see what the solver would do on its own.</div>` : '';
      const alts = M.draftAlternatives(dIds, wc.budget, R.P, S, R.horizonGws).sort((a, b) => (a.loss == null ? 99 : a.loss) - (b.loss == null ? 99 : b.loss));
      const altRows = alts.map(a => `<tr><td>${nameCell(PL(a.id))}</td><td class="num">${PL(a.id).price.toFixed(1)}</td><td class="num">${f1(PL(a.id).hEp)}</td><td class="num">${a.xiWeeks}/${a.weeks}${a.xiWeeks === 0 && !a.locked ? ' <span class="muted small">price-only pick</span>' : ''}</td><td>${a.locked ? '<span class="muted">locked by you</span>' : a.alt ? nameCell(PL(a.alt)) : '<span class="muted">none affordable</span>'}</td><td class="num">${a.alt ? PL(a.alt).price.toFixed(1) : ''}</td><td class="num">${a.alt ? f1(PL(a.alt).hEp) : ''}</td><td class="num"><b class="${a.loss != null && a.loss > 2 ? 'pos' : ''}">${a.loss != null ? (a.loss < 0.05 ? '0.0' : '−' + f1(a.loss)) : ''}</b></td></tr>`).join('');
      wcHtml = `<div>Over the next ${R.horizonGws.length} GWs: current <b>${f1(wc.base)}</b> · draft <b>${f1(draft.value)}</b> · gain <b class="${sgnCls(draft.value - wc.base)}">${sgn(draft.value - wc.base)}</b> · ${outs.length} changes · draft costs ${money(draft.cost)} of your ${money(wc.budget)}</div>
        <div class="muted small">A wildcard usually needs a gain of 15+ over the horizon, or a squad with several injured or fixture-poor players, to be worth it now rather than later. The solver runs from several starting points with single and double swaps and keeps every distinct squad it finds.</div>
        ${lockNote}
        ${picker}
        <div class="row">
          <div><h3 style="margin-top:4px">Current squad <span class="muted small">GW${g} best XI ${f1(cur.total)} pts</span></h3>${pitch(cur.xi, g, cur.captain, null, cur.bench, { highlight: outs, hlLabel: 'OUT', hlClass: 'hl-out' })}</div>
          <div><h3 style="margin-top:4px">${draftName} <span class="muted small">GW${g} best XI ${f1(dr.total)} pts</span></h3>${pitch(dr.xi, g, dr.captain, null, dr.bench, { highlight: ins, hlLabel: 'NEW' })}</div>
        </div>
        <div class="tbl-wrap" style="margin-top:10px"><table class="tbl"><thead><tr><th>Best XI + captain</th>${perGw.map(x => `<th class="num">GW${x.gw}</th>`).join('')}<th class="num">Next ${R.horizonGws.length} (discounted)</th></tr></thead><tbody>
          <tr><td>Current squad</td>${perGw.map(x => `<td class="num">${f1(x.a)}</td>`).join('')}<td class="num"><b>${f1(wc.base)}</b></td></tr>
          <tr><td>Draft</td>${perGw.map(x => `<td class="num">${f1(x.b)}</td>`).join('')}<td class="num"><b>${f1(draft.value)}</b></td></tr>
          <tr><td>Difference</td>${perGw.map(x => `<td class="num ${sgnCls(x.b - x.a)}">${sgn(x.b - x.a)}</td>`).join('')}<td class="num"><b class="${sgnCls(draft.value - wc.base)}">${sgn(draft.value - wc.base)}</b></td></tr>
        </tbody></table></div>
        <div class="row" style="margin-top:10px"><div><b>Out</b>${plist(outs)}</div><div><b>In</b>${plist(ins)}</div></div>
        <h3>${draftName} week by week</h3>
        <div class="muted small" style="margin-bottom:4px">This is what the draft's value is made of: the lineup, bench and captain the solver assumes each week. Your current squad's version is on the Planner sub-tab.</div>
        ${squadTicker(dIds, gws)}
        <h3>Why these players: cost of switching each one</h3>
        <div class="muted small" style="margin-bottom:6px">For every drafted player: how many of the ${R.horizonGws.length} horizon weeks he starts under the best lineup, the best affordable alternative in the same position, and how many points the draft loses if you switch. A player who starts 0 weeks is there for his price (and a little auto-sub cover, weighted by the bench-value dial in Settings), so any cheaper legal option is as good.</div>
        <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Drafted</th><th class="num">£</th><th class="num">EP ${R.horizonGws.length}GW</th><th class="num">Starts</th><th>Best alternative</th><th class="num">£</th><th class="num">EP ${R.horizonGws.length}GW</th><th class="num">Cost of switching</th></tr></thead><tbody>${altRows}</tbody></table></div>
        <div style="margin-top:10px"><button class="btn" data-action="use-wc">Use ${draftName.toLowerCase()} as my squad</button> <span class="muted small">Loads it into the manual squad with the wildcard marked active, so Lineup, Transfers and Planner all work from it. You can then tinker further from any player's popup.</span></div>`;
    }
    return `<div class="panel"><h3>Wildcard ${has('wildcard') ? '' : '<span class="badge out">not available</span>'} <button class="btn sec" data-action="wc">${wc ? 'Recompute' : 'Draft optimal squads (a few seconds)'}</button> <button class="btn sec" data-action="wc-detailed" title="Simulated annealing from several seeds, bigger swap pools, more restarts. Use when you suspect the quick solver is stuck on a local peak.">${wc && wc.detailed ? 'Recompute thoroughly' : 'Draft thoroughly (15-40 s)'}</button>${wc ? `<span class="muted small" style="margin-left:8px">${wc.detailed ? 'thorough search' : 'quick search'}</span>` : ''}</h3>${wcHtml}</div>
        <div class="panel"><h3>Free Hit ${has('freehit') ? '' : '<span class="badge out">not available</span>'} <button class="btn sec" data-action="fh">${fh ? 'Recompute' : 'Evaluate each GW (a few seconds)'}</button></h3>
          ${fh ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>GW</th><th class="num">Your XI</th><th class="num">Best XI</th><th class="num">Gain</th><th>Free Hit XI</th></tr></thead><tbody>
            ${fh.map(r => `<tr><td>GW${r.gw}</td><td class="num">${f1(r.mine)}</td><td class="num">${f1(r.best)}</td><td class="num"><b class="${sgnCls(r.gain)}">${sgn(r.gain)}</b></td><td class="small" style="white-space:normal">${r.xi.map(id => `<a class="pl" data-pid="${id}">${esc(PL(id).web_name)}</a>`).join(', ')}</td></tr>`).join('')}
          </tbody></table></div><div class="muted small">Gain is the best XI anyone could field that week within your budget minus your projected XI. ${blank.length ? 'Blank gameweeks in view: ' + blank.map(x => 'GW' + x).join(', ') + '. ' : ''}When to play it is decided on the Planner sub-tab against the value of waiting; the old rule of thumb of a 12-point gain dates from the one-chip era, when the Free Hit waited for the big blank.</div>` : '<div class="muted small">Not computed yet.</div>'}</div>`;
  }
  function pitchList(ids, curIds) {
    const byPos = [1, 2, 3, 4].map(pos => ids.filter(id => PL(id).pos === pos).sort((a, b) => PL(b).hEp - PL(a).hEp));
    return `<div class="kv" style="margin-top:8px">${byPos.map((arr, i) => `<div><span>${M.POS[i + 1]}</span>${arr.map(id => `<div class="${curIds.includes(id) ? 'muted' : ''}"><a class="pl" data-pid="${id}">${esc(PL(id).web_name)}</a> <span class="small muted">£${PL(id).price.toFixed(1)} · ${f1(PL(id).hEp)}</span>${curIds.includes(id) ? '' : ' <span class="up">new</span>'}</div>`).join('')}</div>`).join('')}</div>`;
  }
  function computeFH() {
    const SQ = R.SQ; const budget = SQ.sellValue + SQ.bank;
    state.planner.fh = R.GWS.map(gw => {
      const mine = M.bestXI(SQ.ids, gw, R.P).total;
      const opt = M.optimiseSquadMulti(null, budget, R.P, S, R.horizonGws, { singleGw: gw, restarts: 2 })[0];
      const xi = M.bestXI(opt.ids, gw, R.P);
      return { gw, mine, best: xi.total, gain: xi.total - mine, xi: xi.xi.slice().sort((a, b) => (PL(b).ep[gw] || 0) - (PL(a).ep[gw] || 0)) };
    });
  }
  function computeWC(detailed) {
    const SQ = R.SQ; const budget = SQ.sellValue + SQ.bank;
    const base = M.squadValue(SQ.ids, R.P, S, R.horizonGws);
    // warm starts: every draft found before (locked or not) is a candidate starting point
    const prev = state.planner.wcSeeds || [];
    const opts = { restarts: detailed ? 12 : 6, detailed: !!detailed, extraStarts: prev };
    const results = M.optimiseSquadMulti(SQ.ids, budget, R.P, S, R.horizonGws, opts).slice(0, 5);
    // with locks in place, also solve ignoring them (seeded from the locked drafts, so it can never be worse)
    let unlocked = null;
    if (Object.values(R.players).some(p => p.locked)) {
      const R0 = M.build(D, Object.assign({}, S, { locked: {} }));
      const r0 = M.optimiseSquadMulti(SQ.ids, budget, R0.P, R0.S, R0.horizonGws, Object.assign({}, opts, { extraStarts: [...prev, ...results.map(r => r.ids)] }))[0];
      unlocked = { ids: r0.ids, value: M.squadValue(r0.ids, R.P, S, R.horizonGws), cost: r0.cost, unlocked: true };
    }
    state.planner.wcSeeds = [...results.map(r => r.ids), ...(unlocked ? [unlocked.ids] : [])];
    state.planner.wc = { results, sel: 0, base, budget, unlocked, detailed: !!detailed };
  }
  function wcDrafts(wc) { return wc.unlocked ? [...wc.results, wc.unlocked] : wc.results; }
  function useWildcardDraft() {
    const wc = state.planner.wc; if (!wc) return;
    const drafts = wcDrafts(wc);
    const draft = drafts[Math.min(wc.sel || 0, drafts.length - 1)];
    const prevBought = (S.squadSource === 'manual' && S.manualSquad && S.manualSquad.bought) || {};
    const bought = {}; // new arrivals are bought at today's price; players kept from the current squad keep theirs
    draft.ids.forEach(id => { if (!R.SQ.ids.includes(id)) bought[id] = PL(id).now_cost; else if (prevBought[id] != null) bought[id] = prevBought[id]; });
    // bank after the wildcard as FPL counts it: sell prices of the players who go, today's prices of those who come in
    // (the draft's own cost prices kept players at today's price, which understates the bank when they have risen)
    const cur = R.SQ, goes = cur.ids.filter(id => !draft.ids.includes(id)), comes = draft.ids.filter(id => !cur.ids.includes(id));
    const bankAfter = cur.bank + goes.reduce((a, id) => a + cur.sell[id], 0) - comes.reduce((a, id) => a + PL(id).now_cost, 0);
    S.manualSquad = { ids: draft.ids.slice(), bank: bankAfter / 10, ft: 1, wc: true, moves: [], ftStart: 99, bought, gw: R.nextGw, origin: 'draft' };
    S.squadSource = 'manual'; state.msq = null; saveSettings(); rebuild(); state.sub = 'lineup'; render();
  }

  // ---- week-by-week ticker for any 15: who starts, who is benched, who is captain ----
  function squadTicker(ids, gws) {
    const sorted = [...ids].sort((a, b) => PL(a).pos - PL(b).pos || PL(b).hEp - PL(a).hEp);
    const perGw = gws.map(gw => M.bestXI(ids, gw, R.P));
    const cell = (p, gw, b) => {
      const fx = p.fixByGw[gw] || [];
      const starter = b.xi.includes(p.id), cap = b.captain === p.id;
      return `<td class="cell ${starter ? '' : 'benched'}" style="background:${epColor(p.ep[gw] || 0)}">${cap ? '<span class="badge cap" style="margin:0">C</span> ' : ''}${fx.length ? fx.map(f => mwWrap(f, TS(f.opp) + (f.home ? ' H' : ' A'))).join('<br>') : '<span class="blank">–</span>'}<b>${f1(p.ep[gw] || 0)}${starter ? '' : ' <span style="font-weight:400">bench</span>'}</b></td>`;
    };
    return `<div class="muted small" style="margin-bottom:4px">Faded cells = on the bench that week under the best lineup; C = captain that week. Totals assume the best formation and captain are picked fresh each week.</div>
      <div class="tbl-wrap"><table class="tbl ticker"><thead><tr><th>Player</th><th class="num">£</th>${gws.map(gw => `<th style="text-align:center">GW${gw}</th>`).join('')}<th class="num">Total</th></tr></thead><tbody>
      ${sorted.map(id => { const p = PL(id); return `<tr><td>${nameCell(p)}</td><td class="num">${p.price.toFixed(1)}</td>${gws.map((gw, i) => cell(p, gw, perGw[i])).join('')}<td class="num"><b>${f1(gws.reduce((a, gw) => a + (p.ep[gw] || 0), 0))}</b></td></tr>`; }).join('')}
      <tr><td><b>Formation</b></td><td></td>${perGw.map(b => `<td class="cell">${b.formation ? b.formation.join('-') : ''}</td>`).join('')}<td></td></tr>
      <tr><td><b>Best XI + captain</b></td><td></td>${perGw.map(b => `<td class="cell"><b>${f1(b.total)}</b></td>`).join('')}<td class="num"><b>${f1(perGw.reduce((a, b) => a + b.total, 0))}</b></td></tr>
      <tr><td><b>Bench</b> <span class="muted small">(Bench Boost value)</span></td><td></td>${perGw.map(b => `<td class="cell"><b>${f1(b.benchSum)}</b></td>`).join('')}<td></td></tr>
      <tr><td><b>Captain</b> <span class="muted small">(Triple Captain adds this again)</span></td><td></td>${perGw.map(b => `<td class="cell">${b.captain ? esc(PL(b.captain).web_name) : ''}<b>${f1(b.capEp)}</b></td>`).join('')}<td></td></tr>
      </tbody></table></div>`;
  }

  // ---- Planner ------------------------------------------------------------
  function plannerSection(SQ) {
    const gws = R.GWS, g = R.nextGw;
    let html = '';
    if (SQ) {
      const perGw = gws.map(gw => M.bestXI(SQ.ids, gw, R.P));
      html += `<h2>Your squad, next ${gws.length} gameweeks</h2>${squadTicker(SQ.ids, gws)}`;
      const ctx = R.P.chipCtx || null;
      const plan = ctx ? M.chipPlan(SQ.ids, R.P, S, R.horizonGws) : null;
      const X = R.GWSX, H = R.horizonGws.length;
      const dgw = X.filter(gw => SQ.ids.some(id => (PL(id).fixByGw[gw] || []).length > 1));
      const pinOf = k => (S.chipPlan && S.chipPlan[k] != null ? S.chipPlan[k] : 'auto');
      const pinSel = k => `<select data-chippin="${k}"><option value="auto" ${pinOf(k) === 'auto' ? 'selected' : ''}>model decides</option><option value="save" ${pinOf(k) === 'save' ? 'selected' : ''}>save it</option>${X.filter(gw => !ctx || ctx.deadline[k] == null || gw <= ctx.deadline[k]).map(gw => `<option value="${gw}" ${pinOf(k) === gw ? 'selected' : ''}>GW${gw}</option>`).join('')}</select>`;
      // Triple Captain spread (roadmap item 4): the SD of the captain's tripled points that week, from the exact distribution
      const tcSd = (id, gw) => (id ? M.pointsDistScaled(PL(id), gw, 3).sd : null);
      // ... and against the field's captain that week, on the tripled multiples (model.js captainFraming)
      const tcVs = (id, gw) => {
        const f = M.captainFraming(R, D, gw, [id]), r = f.rows[0];
        if (!f.crowd || !r || r.pBeat == null) return '';
        const gain3 = `<span title="${esc(GAIN_TIP + ' Tripled: 3 x ' + f1(r.ep) + ' - ' + pct(r.eoK) + ' x 3 x ' + f1(r.epK) + '.')}">${sgn(r.gainVsField3)}</span>`;
        if (r.label === 'safe') return ` · he is the field's captain too (${pct(f.crowd.ownership)} owned): safe, moves with the crowd; the tripled points earn ${gain3} against the rest of the field`;
        return ` · vs the field's captain ${esc(PL(f.crowd.id).web_name)} (${pct(f.crowd.ownership)} owned): P(beats) ${pct(r.pBeat)}, gain vs field ${gain3} on the tripled points (differential${r.cost3 > 0 ? ', gives up ' + f1(r.cost3) + ' expected' : ''})`;
      };
      const verdict = k => {
        if (!ctx || !ctx.avail[k]) return '<span class="muted">not available in this chip window</span>';
        const c = plan && plan[k]; if (!c) return '';
        if (c.gw == null) return `<b>save it</b> <span class="muted small">(no week in the horizon beats waiting: the best later week for this squad is worth ${f1(ctx.saveValue[k])} after discount)</span>`;
        if (c.saved) return `<b>GW${c.gw}</b> <span class="muted small">(pinned beyond the horizon, worth ${f1(c.v)} after discount)</span>`;
        return `<b>GW${c.gw}</b>${k === 'tc' && c.id ? ' on <b>' + esc(PL(c.id).web_name) + '</b>' : ''}, worth <b>+${f1(c.raw)}</b> that week (${f1(c.v)} after discount)${c.pinned ? ' <span class="badge chip">pinned</span>' : ''}${k === 'tc' && c.id ? ` <span class="muted small">· SD of the tripled points ${f1(tcSd(c.id, c.gw))}${tcVs(c.id, c.gw)}</span>` : ''}`;
      };
      const rows = X.map((gw, i) => { const b = M.bestXI(SQ.ids, gw, R.P); const c = ctx && ctx.fhCeiling ? ctx.fhCeiling[gw] : null; return { gw, i, b, c }; });
      const mark = (k, gw) => (plan && plan[k] && plan[k].gw === gw ? `<span class="badge cap" style="margin:0 4px 0 0">${k.toUpperCase()}</span>` : '');
      html += `<h2>Chips</h2><div class="panel">
        <div class="muted small" style="margin-bottom:8px">The model places each chip in the week that adds most, inside the same valuation the transfer and wildcard tools use, so every suggestion elsewhere already assumes this plan and re-solves it for each candidate squad. "Save it" keeps a chip for after the ${H}-week horizon; that is worth the best later week for your current squad, held as it is, discounted at ${S.chipWaitDiscount} per week of waiting. Chip weeks inside the horizon carry the planning discount like everything else (${S.discount} per week); both are in Settings and between them decide now against later. Pin a week or save a chip to overrule the model; the suggestions then plan around your choice.</div>
        <div class="grid2">${['tc', 'bb', 'fh'].map(k => `<div><div><b>${CHIP_NAME[k]}</b>${ctx && ctx.avail[k] ? ` <span class="muted small">playable until GW${ctx.deadline[k]}</span>` : ''}</div><div>${verdict(k)}</div>${ctx && ctx.avail[k] ? `<div style="margin-top:4px">${pinSel(k)}</div>` : ''}</div>`).join('')}</div>
        ${dgw.length ? `<div class="muted small" style="margin-top:6px">Double gameweeks in view: ${dgw.map(x => 'GW' + x).join(', ')}.</div>` : ''}
        <h3>Week by week to the chip deadline (GW${R.chipDeadline})</h3>
        <div class="tbl-wrap"><table class="tbl"><thead><tr><th>GW</th><th class="num">Your XI</th><th>Captain</th><th class="num">TC adds</th><th class="num" title="Triple Captain: standard deviation of the captain's tripled points that week">TC SD (3×)</th><th class="num">Bench (BB adds)</th><th class="num">Free Hit ceiling</th><th class="num">FH gain</th></tr></thead><tbody>
        ${rows.map(r => `<tr class="${r.i >= H ? 'muted' : ''}"><td>${mark('tc', r.gw)}${mark('bb', r.gw)}${mark('fh', r.gw)}GW${r.gw}${r.i >= H ? ' <span class="small">beyond horizon</span>' : ''}</td><td class="num">${f1(r.b.total)}</td><td>${r.b.captain ? esc(PL(r.b.captain).web_name) : ''}</td><td class="num">${f1(r.b.capEp)}</td><td class="num">${r.b.captain ? f1(tcSd(r.b.captain, r.gw)) : '–'}</td><td class="num">${f1(r.b.benchSum)}</td><td class="num">${r.c != null ? f1(r.c) : '–'}</td><td class="num">${r.c != null ? sgn(r.c - r.b.total) : '–'}</td></tr>`).join('')}
        </tbody></table></div>
        <div class="muted small" style="margin-top:4px">Beyond the horizon the squad is held as it is, so those rows are a guide to the value of waiting, not a plan. The Free Hit ceiling is the best XI anyone could field that week within your budget of ${money(SQ.sellValue + SQ.bank)}, respecting your exclusions and locks. <button class="btn sec" data-action="chips-recompute">Recompute ceilings</button>${state.chipCache ? ` <span class="muted small">last computed ${new Date(state.chipCache.at).toLocaleTimeString()}</span>` : ''}</div>
      </div>`;
    }
    const C = COLS();
    const top = pos => Object.values(R.players).filter(p => p.pos === pos).sort((a, b) => b.hEp - a.hEp).slice(0, 8);
    html += `<h2>Best projected players by position (next ${R.horizonGws.length} GWs)</h2><div class="grid2">` +
      [1, 2, 3, 4].map(pos => `<div>${table('top' + pos, [C.name, C.price, C.own, C.epNext, C.hEp, C.valueH, C.xMins], top(pos), { defaultSort: 'hEp' })}</div>`).join('') + '</div>';
    return html;
  }


  // ------------------------------------------------------------ Prices
  function renderPrices() {
    const C = COLS();
    const pr = state.prices;
    const proj = (p, off) => { const x = (p.price_change_projections || []).find(q => q.offset === off); return x ? parseFloat(x.projected_percent) : null; };
    const cols = [C.name, C.price, C.own, C.hEp, C.tin, C.tout,
      { k: 'net', label: 'Net (GW)', num: true, get: p => (p.transfers_in_event || 0) - (p.transfers_out_event || 0), fmt: v => v.toLocaleString() },
      C.pcp,
      { k: 'rate', label: 'Per hour', num: true, get: p => p.price_change_hourly_rate, fmt: v => v == null ? '–' : v.toLocaleString(), tip: 'Net transfers per hour' },
      { k: 'p0', label: 'Tonight', num: true, get: p => proj(p, 0), fmt: v => v == null ? '–' : fi(v) + '%', cls: v => (v >= 100 ? 'up' : v <= -100 ? 'down' : '') },
      { k: 'p1', label: '+1 day', num: true, get: p => proj(p, 1), fmt: v => v == null ? '–' : fi(v) + '%', cls: v => (v >= 100 ? 'up' : v <= -100 ? 'down' : '') },
      { k: 'p2', label: '+2 days', num: true, get: p => proj(p, 2), fmt: v => v == null ? '–' : fi(v) + '%', cls: v => (v >= 100 ? 'up' : v <= -100 ? 'down' : '') },
    ];
    let rows = Object.values(R.players).filter(p => !isNaN(parseFloat(p.price_change_percent)));
    if (pr.mine && R.SQ) rows = rows.filter(p => R.SQ.ids.includes(p.id));
    const risers = rows.filter(p => parseFloat(p.price_change_percent) > 0).sort((a, b) => parseFloat(b.price_change_percent) - parseFloat(a.price_change_percent)).slice(0, pr.mine ? 99 : 40);
    const fallers = rows.filter(p => parseFloat(p.price_change_percent) < 0).sort((a, b) => parseFloat(a.price_change_percent) - parseFloat(b.price_change_percent)).slice(0, pr.mine ? 99 : 40);
    const dl = (D.fpl.price_change_deadlines || []).map(x => fmtDate(x)).join(', ');
    return `<div class="note">FPL publishes its own price-change progress: 100% means a rise is due at the next price update, -100% a fall. "Tonight / +1 day / +2 days" are FPL's projections. Next price updates: ${dl || 'unknown'}.</div>
      <div class="filters"><label class="chk"><input type="checkbox" data-prices="mine" ${pr.mine ? 'checked' : ''}> Only my players</label></div>
      <h2>Rising</h2>${table('risers', cols, risers, { defaultSort: 'pcp', rowClass: p => (inSquad(p.id) ? 'mine' : '') })}
      <h2>Falling</h2>${table('fallers', cols, fallers, { defaultSort: 'pcp', defaultDir: 1, rowClass: p => (inSquad(p.id) ? 'mine' : '') })}`;
  }

  // ------------------------------------------------------------ Database
  const GROUPS = {
    basic: ['price', 'own', 'pts', 'ppg', 'form', 'mins', 'starts'],
    model: ['nextFix', 'epNext', 'sd', 'p10', 'hEp', 'valueH', 'xMins', 'pStart', 'pGoal', 'pAssist', 'pCS', 'src', 'attShare', 'priorSrc'],
    attack: ['g', 'a', 'xg', 'xa', 'xgi', 'xg90', 'xa90', 'penOrder', 'ckOrder', 'fkOrder'],
    fotmob: ['npxg', 'xgot', 'sh', 'sot', 'bcc', 'bcm', 'cc', 'tib', 'fouled', 'penw', 'pen90', 'rating'],
    defence: ['cs', 'gc', 'xgc', 'dc', 'dc90', 'dcHit', 'pDC', 'dcEp', 'tkl', 'cbi', 'rec', 'saves', 'gprev', 'bonus', 'bps'],
    market: ['tin', 'tout', 'pcp'],
  };
  const GROUP_LABELS = { basic: 'Basics', model: 'Model', attack: 'Attack (FPL)', fotmob: 'Fotmob', defence: 'Defence & bonus', market: 'Market' };
  // without this season's Fotmob match data (off since 2026-12-04) its columns would be blank: keep the model's
  // penalties-won rate only, under a plain label
  const fmLive = () => !!(D.fotmob && D.fotmob.ok);
  const groupCols = gk => (gk === 'fotmob' && !fmLive() ? ['pen90'] : GROUPS[gk]);
  const groupLabel = gk => (gk === 'fotmob' && !fmLive() ? 'Penalties won' : GROUP_LABELS[gk]);
  function renderDb() {
    const C = COLS(); const db = state.db;
    const cols = [C.name];
    Object.keys(GROUPS).forEach(gk => { if (db.groups[gk]) groupCols(gk).forEach(k => cols.push(C[k])); });
    let rows = Object.values(R.players);
    if (db.q) { const q = db.q.toLowerCase(); rows = rows.filter(p => p.web_name.toLowerCase().includes(q) || (p.first_name + ' ' + p.second_name).toLowerCase().includes(q)); }
    if (db.pos) rows = rows.filter(p => p.pos === Number(db.pos));
    if (db.team) rows = rows.filter(p => p.team === Number(db.team));
    if (db.maxPrice) rows = rows.filter(p => p.price <= Number(db.maxPrice));
    if (db.minMins) rows = rows.filter(p => p.minutes >= Number(db.minMins));
    const teams = Object.values(R.teams).sort((a, b) => a.name.localeCompare(b.name));
    return `<div class="filters">
        <label>Search<input data-db="q" value="${esc(db.q)}" placeholder="name"></label>
        <label>Position<select data-db="pos"><option value="0">All</option>${[1, 2, 3, 4].map(k => `<option value="${k}" ${db.pos == k ? 'selected' : ''}>${M.POS[k]}</option>`).join('')}</select></label>
        <label>Team<select data-db="team"><option value="0">All</option>${teams.map(t => `<option value="${t.id}" ${db.team == t.id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select></label>
        <label>Max price<input data-db="maxPrice" type="number" step="0.1" value="${db.maxPrice || ''}" style="width:80px"></label>
        <label>Min minutes<input data-db="minMins" type="number" step="10" value="${db.minMins || ''}" style="width:80px"></label>
        ${Object.keys(GROUPS).map(gk => `<label class="chk"><input type="checkbox" data-dbgroup="${gk}" ${db.groups[gk] ? 'checked' : ''}>${groupLabel(gk)}</label>`).join('')}
      </div>
      <div class="muted small" style="margin-bottom:6px">${rows.length} players · click a column to sort, click a name for full detail. Columns marked * are model rates (this season blended with the prior).</div>
      ${table('db', cols, rows, { defaultSort: 'hEp', limit: 100, rowClass: p => (inSquad(p.id) ? 'mine' : '') })}`;
  }

  // ------------------------------------------------------------ Teams
  function renderTeams() {
    const gws = R.GWS;
    const teams = Object.values(R.teams).sort((a, b) => b.att - a.att);
    const fmT = R.FM.teamAgg || {}, fmP = R.FM.teamPrev || {};
    const nOv = Object.keys(S.teamOverride || {}).filter(id => S.teamOverride[id] && S.teamOverride[id].src && R.teams[Number(id)]).length;
    const R0 = nOv ? M.build(D, Object.assign({}, S, { teamOverride: {} })) : null; // the same model with every club on the market start, for comparison
    // midweek count: the club's competitive non-PL games (F.schedules, friendlies already dropped) from now to the last kickoff of the ticker's last week
    const lastGw = gws[gws.length - 1], now = Date.now();
    const lastKo = Math.max(...D.fpl.fixtures.filter(f => f.event === lastGw && f.kickoff_time).map(f => Date.parse(f.kickoff_time)));
    const winEnd = isFinite(lastKo) ? lastKo : now + 56 * 864e5;
    const mwList = t => (R.F.schedules[t.id] || []).filter(r => r.t >= now && r.t <= winEnd);
    // no club schedules since Fotmob went off (2026-12-04): hide the column rather than show a 0 for every club
    const haveSched = Object.values(R.F.schedules || {}).some(a => a && a.length);
    const cols = [
      { k: 'name', label: 'Team', get: t => t.name, fmt: (v, t) => `<b>${esc(v)}</b>${t.promoted ? ' <span class="badge chip">promoted</span>' : ''}` },
      { k: 'att', label: 'Attack', num: true, get: t => t.att, fmt: f2, tip: 'Relative attack rating (1 = league average)' },
      { k: 'def', label: 'Defence', num: true, get: t => t.def, fmt: f2, tip: 'Relative goals conceded rating (lower is better)' },
      ...(haveSched ? [{ k: 'midweek', label: 'Midweek', num: true, get: t => mwList(t).length, fmt: (v, t) => (v ? `<span style="cursor:help" title="${esc(mwList(t).map(r => `${r.comp}, ${fmtDate(r.utc)}, v ${r.opp} (${r.home ? 'H' : 'A'})`).join('\n'))}">${v}</span>` : '<span class="muted">0</span>'), tip: `Competitive non-PL games (European and domestic cup, no friendlies) between now and the end of GW${lastGw}, the last week in the ticker below; hover a count for the list. From Fotmob, which lists only fixtures already drawn, so the count is complete about eight weeks out. The E and C markers in the tickers are the same games; flags only, no projection moves yet` }] : []),
      { k: 'start', label: 'Start from', get: t => (t.override && t.override.src) || 'market', fmt: (v, t) => `<select data-teamsrc="${t.id}">${[['market', 'market'], ['lastSeason', t.promoted ? 'promoted preset' : 'last season xG'], ['thisSeason', 'this season xG only'], ['custom', 'my rating']].map(([k, l]) => `<option value="${k}" ${v === k ? 'selected' : ''}>${l}</option>`).join('')}</select>${v === 'custom' ? `<br><input type="number" step="0.05" min="0.3" max="3" data-teamatt="${t.id}" value="${t.override.att != null ? t.override.att : 1}" style="width:58px" title="Attack, 1 = league average"> <input type="number" step="0.05" min="0.3" max="3" data-teamdef="${t.id}" value="${t.override.def != null ? t.override.def : 1}" style="width:58px" title="Defence, 1 = league average, lower is better">` : ''}`, tip: "Where this club's rating starts before this season's xG is added. Market = the closing odds; last season xG = the old prior; this season xG only = no prior at all (noisy early on); my rating = attack and defence you type in, 1 = average, then updated by this season's xG like the others" },
      { k: 'mktAtt', label: 'Market att', num: true, get: t => t.mktAtt, fmt: f2, tip: "The betting market's attack rating (1 = average), fitted to the closing odds of this season's matches" },
      { k: 'mktDef', label: 'Market def', num: true, get: t => t.mktDef, fmt: f2, tip: "The betting market's defence rating (lower is better)" },
      { k: 'lastAtt', label: 'Last-season att', num: true, get: t => t.lastAttRel, fmt: f2, tip: "Last season's xG as a rating (1 = average); the promoted preset for promoted clubs" },
      { k: 'lastDef', label: 'Last-season def', num: true, get: t => t.lastDefRel, fmt: f2 },
      ...(R0 ? [{ k: 'dMkt', label: 'Δ vs market start', get: t => (t.att - R0.teams[t.id].att) - (t.def - R0.teams[t.id].def), fmt: (v, t) => { const da = t.att - R0.teams[t.id].att, dd = t.def - R0.teams[t.id].def; const s2 = x => (x > 0 ? '+' : '') + x.toFixed(2); return Math.abs(da) < 0.005 && Math.abs(dd) < 0.005 ? '<span class="muted">–</span>' : `att <b class="${sgnCls(da)}">${s2(da)}</b> · def <b class="${sgnCls(-dd)}">${s2(dd)}</b>`; }, tip: 'How far your choice moves this club from the market starting point (attack up is good, defence down is good)' }] : []),
      { k: 'attPg', label: 'xG/game*', num: true, get: t => t.attPg, fmt: f2, tip: 'Blended expected goals per game' },
      { k: 'defPg', label: 'xGC/game*', num: true, get: t => t.defPg, fmt: f2 },
      { k: 'xgFor', label: 'xG (this)', num: true, get: t => (t.played ? t.xgFor / t.played : null), fmt: f2, tip: 'This season per game (Opta xG: Fotmob match data where held, else football-data.co.uk)' },
      { k: 'xgAg', label: 'xGC (this)', num: true, get: t => (t.played ? t.xgAg / t.played : null), fmt: f2 },
      { k: 'venue', label: 'H/A played', get: t => (t.venue ? t.venue.homeN + '/' + t.venue.awayN : ''), fmt: v => v, tip: 'Home/away matches so far. Ratings are venue-adjusted, so an extra home game does not flatter a team' },
      { k: 'xgH', label: 'xG home', num: true, get: t => (t.venue && t.venue.xgHN ? t.venue.xgForH / t.venue.xgHN : null), fmt: f2, tip: 'This season, xG per game at home and away. For information only: club-specific home advantage tested as pure noise over five seasons' },
      { k: 'xgA', label: 'xG away', num: true, get: t => (t.venue && t.venue.xgAN ? t.venue.xgForA / t.venue.xgAN : null), fmt: f2 },
      { k: 'gFor', label: 'G (this)', num: true, get: t => (t.played ? t.gFor / t.played : null), fmt: f2 },
      { k: 'gAg', label: 'GC (this)', num: true, get: t => (t.played ? t.gAg / t.played : null), fmt: f2 },
      { k: 'poss', label: 'Poss %*', num: true, get: t => t.poss, fmt: f1, tip: 'Blended possession share (team style); drives defensive-action projections' },
      { k: 'prevXg', label: 'xG (last)', num: true, get: t => t.prevXg, fmt: f2, tip: 'Last season per game' },
      { k: 'prevXgc', label: 'xGC (last)', num: true, get: t => t.prevXgc, fmt: f2 },
      { k: 'bc', label: 'Big ch.', num: true, get: t => (fmT[t.id] && fmT[t.id].n ? fmT[t.id].bc / fmT[t.id].n : null), fmt: f1, tip: 'Big chances per game this season' },
      { k: 'bcAg', label: 'Big ch. ag.', num: true, get: t => (fmT[t.id] && fmT[t.id].n ? fmT[t.id].bcAg / fmT[t.id].n : null), fmt: f1 },
      { k: 'penw', label: 'Pens won (last)', num: true, get: t => (fmP[t.id] || {}).penw },
      { k: 'penc', label: 'Pens conc. (last)', num: true, get: t => (fmP[t.id] || {}).penc },
      { k: 'spg', label: 'SP goals (last)', num: true, get: t => (fmP[t.id] || {}).spg, tip: 'Set-piece goals last season' },
    ];
    if (teams.some(t => (t.strength_attack_home || 0) > 0)) {
      cols.push({ k: 'sa', label: 'FPL att', num: true, get: t => (t.strength_attack_home + t.strength_attack_away) / 2, fmt: fi, tip: "FPL's own attack rating" });
      cols.push({ k: 'sd', label: 'FPL def', num: true, get: t => (t.strength_defence_home + t.strength_defence_away) / 2, fmt: fi });
    }
    const v = state.teamsView;
    const cell = (t, gw) => {
      const fx = (R.F.byTeam[t.id] || []).filter(f => f.gw === gw);
      if (!fx.length) return '<td class="cell"><span class="blank">–</span></td>';
      // next week's cell shows the model and the match-day market under the blended figure when the fixture is priced
      // width:0 + min-width:100% keeps this line out of the table's column-width calculation (auto layout would hand
      // next week's column twice the width of the others); the text still renders across the cell
      const mkLine = f => (f.lamForMarket == null ? '' : `<span class="muted" style="display:block;width:0;min-width:100%;font-size:10px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${v === 'attack' ? 'model ' + f2(f.lamForModel) + ' · market ' + f2(f.lamForMarket) : 'model ' + pct(Math.exp(-f.lamAgModel)) + ' · market ' + pct(Math.exp(-f.lamAgMarket))}</span>`);
      const mkTitle = fx[0].lamForMarket == null ? '' : ` title="Match-day market blended at weight ${fx[0].marketW}. xG for: model ${f2(fx[0].lamForModel)}, market ${f2(fx[0].lamForMarket)}; against: model ${f2(fx[0].lamAgModel)}, market ${f2(fx[0].lamAgMarket)} (clean sheet ${pct(Math.exp(-fx[0].lamAgModel))} / ${pct(Math.exp(-fx[0].lamAgMarket))})"`;
      return '<td class="cell" style="background:' + (v === 'attack' ? epColor(1 + fx[0].lamFor * 3.2) : epColor(1 + fx[0].pCS * 12)) + '"' + mkTitle + '>' +
        fx.map(f => `${mwWrap(f, `${TS(f.opp)} ${f.home ? 'H' : 'A'}`)}<b>${v === 'attack' ? f2(f.lamFor) + ' xG' : pct(f.pCS) + ' CS'}</b>${mkLine(f)}`).join('<br>') + '</td>';
    };
    const order = [...teams].sort((a, b) => { const sa = gws.reduce((s, gw) => s + ((R.F.byTeam[a.id] || []).filter(f => f.gw === gw)[0] || {})[v === 'attack' ? 'lamFor' : 'pCS'] || 0, 0); const sb = gws.reduce((s, gw) => s + ((R.F.byTeam[b.id] || []).filter(f => f.gw === gw)[0] || {})[v === 'attack' ? 'lamFor' : 'pCS'] || 0, 0); return sb - sa; });
    return `<h2>Team strength <span class="muted small">league average xG per team per game: ${f2(R.L)}</span></h2>
      <div class="note">Every club's rating starts from the betting market and is then moved by this season's xG (Settings: team prior weight). Where you disagree with the market, change <b>Start from</b> for that club: last season's xG, this season's xG alone, or ratings you type in (1 = average; attack 1.10 scores 10% more than average, defence 0.90 concedes 10% less). Your choice feeds every projection, and the "Δ vs market start" column shows how far it moves the club. ${nOv ? `<b>${nOv} club${nOv > 1 ? 's' : ''} on your own start.</b> <button class="btn sec" data-action="clear-teams">Back to the market for all</button>` : ''}</div>
      ${table('teams', cols, teams, { defaultSort: 'att' })}
      <h2>Fixture ticker <span class="muted small">next ${gws.length} GWs</span></h2>
      <div class="filters"><label class="chk"><input type="radio" name="tv" data-teamsview="attack" ${v === 'attack' ? 'checked' : ''}> Attack view (expected goals scored)</label>
      <label class="chk"><input type="radio" name="tv" data-teamsview="defence" ${v === 'defence' ? 'checked' : ''}> Defence view (clean sheet chance)</label></div>
      <div class="tbl-wrap"><table class="tbl ticker"><thead><tr><th>Team</th>${gws.map(gw => `<th style="text-align:center">GW${gw}</th>`).join('')}</tr></thead><tbody>
      ${order.map(t => `<tr><td><b>${esc(t.short_name)}</b> <span class="muted small">${esc(t.name)}</span></td>${gws.map(gw => cell(t, gw)).join('')}</tr>`).join('')}</tbody></table></div>`;
  }

  // ------------------------------------------------------------ Settings
  const SETTINGS_DEF = [
    { k: 'horizon', label: 'Planning horizon (GWs)', min: 1, max: 8, step: 1, help: 'How many gameweeks transfers and chips are judged over.' },
    { k: 'discount', label: 'Discount per week', min: 0.7, max: 1, step: 0.01, help: 'Weight of each further-away gameweek. 0.92 means GW+3 counts about 78% of next week. Chip weeks carry the same weight, so this also decides how eager the model is to play a chip now rather than in a better week later.' },
    { k: 'priorGames', label: 'Team prior weight (games)', min: 0, max: 60, step: 1, help: "How many games a team's starting strength counts as against this season's xG. The starting point is the betting market's view (see below), so this is how fast our own xG read overrides the market: at 20, three matches are 13% ours, twenty are 50%, a full season 65%. Backtested over four past seasons (node data/backtest.js): the market's ratings are hard to beat with results alone, so anything under about 15 costs accuracy early in the season." },
    { k: 'xgWeight', label: 'Team strength: xG vs goals', min: 0, max: 1, step: 0.05, help: '1 = only expected goals, 0 = only actual goals. Backtested as no worse than a blend, and goals add noise.' },
    { k: 'marketFixtureWeight', label: "Next week's fixtures: market weight", min: 0, max: 1, step: 0.05, help: "How much of next gameweek's fixture xG comes from the betting market's match-day prices (football-data.co.uk's fixtures file, downloaded at refresh, inverted into expected goals the same way as the closing odds) rather than from our own ratings: 0.5 is half and half, 0 is ratings only, 1 is the market as it stands. Next week only, because the point is what the market knows that our xG ratings cannot: team news, a rested first XI, a new manager. A price for a match three weeks out carries none of that, so later weeks stay on the ratings. The closing market beat the model against the xG that followed (RMSE 0.82 vs 0.85 over 30 matches, node data/backtest.js), which earns it a large say; the weight itself is not yet backtested, that needs a few weeks of these prices, which every refresh caches. The player popup and the Teams ticker show both numbers for a priced fixture; an unpriced fixture is unchanged. The prices file is often empty until the morning of the first match, so refresh then." },
    { k: 'lookbackSeasons', label: 'Player prior: seasons pooled', min: 1, max: 3, step: 1, help: "How many past Premier League seasons a player's prior pools. Measured over two seasons of FPL data (node data/lookback_test.js): three beat two beat one for xG, xA and bonus, with a season needing 450+ minutes to count." },
    { k: 'olderSeasonWeight', label: 'Older season weight', min: 0, max: 1, step: 0.05, help: 'Each season further back counts this much of the one before it (0.75: last season 100%, then 75%, then 56%). Measured as flat between 0.5 and 1.' },
    { k: 'priorShrinkMins', label: 'Player prior: pull to position average (minutes)', min: 0, max: 1800, step: 150, help: "The pooled prior is regressed towards the position's average per-90 rate with this many pseudo-minutes. Measured optimum about 900; it helps top attackers as much as anyone, because a player picked out for a high rate was on average a little lucky. 0 = raw pooled rates." },
    { k: 'chipWaitDiscount', label: 'Chip: discount per week for waiting', min: 0.8, max: 1, step: 0.01, help: 'What a chip week beyond the planning horizon is worth, per week of waiting. The planning discount above exists because a transfer today matters less for a week you can still re-plan; a chip you are holding can be timed for exactly that week, so only the chance of the plan falling through (injury, rotation, form drift) should count. 0.97 means a week twelve gameweeks out keeps about 70% of its value. Within the horizon, chip weeks use the planning discount like everything else.' },
    { k: 'oopPriorMins', label: 'Out-of-position prior weight (minutes)', min: 0, max: 900, step: 50, help: 'For a player you have marked as playing out of position or in a new role (in his popup): his goal, assist and bonus priors are reset to the average for the role he actually plays and count for this many minutes against this season, instead of the usual 900. 300 means three games of his new role already outweigh the prior. The same number is what the "fast" history setting in a popup counts his own prior as.' },
    { k: 'injuryHistoryWeight', label: 'Injury history weight', min: 0, max: 1, step: 0.05, help: 'Start chance prior: 0 judges a player only on games he was available for (a returning injured star is assumed nailed), 1 counts every missed game against him.' },
    { k: 'priorMins', label: 'Player prior weight, PL (minutes)', min: 0, max: 3000, step: 50, help: "How many minutes a player's Premier League history counts as against this season. 900 = ten matches." },
    { k: 'priorMinsForeign', label: 'Player prior weight, other league (minutes)', min: 0, max: 3000, step: 50, help: 'Same, for players whose prior comes from another league. Lower = decays faster once PL data arrives.' },
    { k: 'defGoalPriorMult', label: 'Defender goal-rate prior multiplier', min: 1, max: 8, step: 0.5, help: "Defenders' goal rates get this many times the prior weight above. Measured from this season's game-to-game noise against how much regular defenders really differ from each other: a centre-back's tap-in is worth a whole season of his xG, so one game should barely move him. Fixed multipliers for the other rates: bonus 3.5×, defenders' assists 1.5×, defensive actions 0.4× (a stable trait, so this season's data takes over within a few games)." },
    { k: 'leagueFactorScale', label: 'Other-league discount scale', min: 0.5, max: 1.3, step: 0.01, help: 'Multiplies the league factors (LaLiga 0.92, Bundesliga 0.90, Championship 0.72, ...) applied to xG/xA from other leagues.' },
    { k: 'startPriorGames', label: 'Start-rate prior weight (games)', min: 0, max: 10, step: 1, help: "How many games last season's start rate counts as against the last three matches (weighted 20/30/50%, most recent heaviest). At 1, two starts this season already outweigh last season two to one, so lineup changes show within a game or two; the cost is more false positives from players who started twice by chance, which you can exclude. A sub appearance counts as not starting. 0 = ignore last season entirely once he has played a game." },
    { k: 'p60Factor', label: 'P(60+ min | starts)', min: 0.7, max: 1, step: 0.01, help: 'Chance a starter plays an hour, which unlocks clean-sheet and the 2nd appearance point.' },
    { k: 'subMins', label: 'Minutes for a sub appearance', min: 5, max: 45, step: 1 },
    { k: 'penConversion', label: 'Penalty conversion', min: 0.6, max: 0.95, step: 0.01, help: 'Chance a penalty is scored: a goal for the taker, an FPL assist for the player who won it.' },
    { k: 'priorMinsPens', label: 'Penalties-won prior weight (minutes)', min: 500, max: 5000, step: 100, help: 'Penalties won are rare; a high value keeps individual rates close to the position average.' },
    { k: 'benchWeight', label: 'Bench value weight', min: 0, max: 0.5, step: 0.05, help: 'How much a bench player\'s projected points count in squad value and transfer gains. Bench points only materialise through auto-subs or a Bench Boost, so 0.1 means a bench point is worth a tenth of a starter\'s. At 0 the solver fills the bench with the cheapest legal players.' },
    { k: 'bonusWeight', label: 'Bonus weight', min: 0, max: 2, step: 0.05 },
    { k: 'defconWeight', label: 'Defensive contribution weight', min: 0, max: 2, step: 0.05 },
    { k: 'dcPossExponent', label: 'Defensive actions vs opponent possession', min: 0, max: 1, step: 0.05, help: "Tested on this season's data: a player's defensive actions move with how much of the ball the opponent takes, not with the opponent's attacking quality. Measured elasticity about 0.2, so facing a side that takes 10% more of the ball than usual adds roughly 2% actions. 0 = same rate every week." },
  ];
  function renderSettings() {
    const SQ = R.SQ;
    const cal = R.calib;
    const fm = D.fotmob || {};
    const fd = D.fd || {};
    const ha = R.homeAdv || { factor: 1.12, measured: 1.12, perSeason: {}, matches: 0 };
    const haSeasons = Object.entries(ha.perSeason).map(([s, v]) => `${s.slice(0, 2)}/${s.slice(2)} ${v.factor.toFixed(2)} (${v.n} games)`).join(', ');
    const sl = SETTINGS_DEF.map(d => `<div class="setting"><div class="lbl">${d.label}</div>
      <input type="range" data-setting="${d.k}" min="${d.min}" max="${d.max}" step="${d.step}" value="${S[d.k]}">
      <div class="v" id="sv-${d.k}">${S[d.k]}</div>${d.help ? `<div class="help">${d.help}</div>` : ''}</div>`).join('');
    const pf = id => (SQ.purchaseFpl && SQ.purchaseFpl[id] != null ? (SQ.purchaseFpl[id] / 10).toFixed(1) : '');
    const purch = SQ ? `<h3>Purchase prices (for sell values)</h3><div class="muted small">Worked out from your FPL transfer history: the price of the transfer that brought each player in, or his GW1 price if he has been in your squad since the start (a player bought in the app counts at the price he was bought at). The grey figure is what is used; type a price only to correct it. A price you type is dropped once you no longer own the player.</div>
      <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Player</th><th class="num">Now</th><th class="num">Bought at (£m)</th><th class="num">Sell</th></tr></thead><tbody>
      ${SQ.ids.map(id => { const p = PL(id); return `<tr><td>${esc(p.web_name)}</td><td class="num">${p.price.toFixed(1)}</td><td class="num"><input type="number" step="0.1" style="width:80px" data-purchase="${id}" placeholder="${pf(id)}" value="${S.purchase && S.purchase[id] != null ? S.purchase[id] : ''}"></td><td class="num">${money(SQ.sell[id])}</td></tr>`; }).join('')}
      </tbody></table></div>
      <h3>Overrides for GW${R.nextGw}</h3>
      ${SQ.manual ? `<div class="muted small">You are using a manual squad, which carries its own bank (${money(SQ.bank)}) and free transfers (${SQ.wcActive ? 'wildcard' : SQ.ftRemaining}): change them in the manual squad editor on My Team. These boxes correct the FPL feed only.</div>` : `<div class="muted small">Only if FPL's figure is wrong. Moves you apply in the app start from it and change it, and it is cleared by itself once the GW${R.nextGw} deadline has passed and you refresh.</div>`}
      <div class="row"><label class="muted small">Free transfers (FPL: ${SQ.manual ? '–' : SQ.ftComputed})<br><input type="number" step="1" data-override="ftOverride" value="${S.ftOverride == null ? '' : S.ftOverride}" style="width:100px" ${SQ.manual ? 'disabled' : ''}></label>
      <label class="muted small">Bank £m (FPL: ${SQ.manual ? '–' : (SQ.bankComputed / 10).toFixed(1)})<br><input type="number" step="0.1" data-override="bankOverride" value="${S.bankOverride == null ? '' : S.bankOverride}" style="width:100px" ${SQ.manual ? 'disabled' : ''}></label>
      ${S.bankOverride != null || S.ftOverride != null ? '<button class="btn sec" data-action="clear-sqover" style="align-self:flex-end">Clear both</button>' : ''}</div>` : '';
    return `<div class="row">
      <div class="panel"><h3>Model dials</h3>${sl}
        <div class="setting"><div class="lbl">xG → goals calibration</div><input type="number" step="0.01" data-override="goalCalib" value="${S.goalCalib == null ? '' : S.goalCalib}" placeholder="auto ${cal.measured.goalCalib.toFixed(3)}"><div class="v">${cal.goalCalib.toFixed(3)}</div><div class="help">Measured from last season: ${cal.measured.totals.g} goals / ${cal.measured.totals.xg.toFixed(0)} xG. Blank = automatic.</div></div>
        <div class="setting"><div class="lbl">xA → assists calibration</div><input type="number" step="0.01" data-override="assistCalib" value="${S.assistCalib == null ? '' : S.assistCalib}" placeholder="auto ${cal.measured.assistCalib.toFixed(3)}"><div class="v">${cal.assistCalib.toFixed(3)}</div><div class="help">FPL assists include deflections, rebounds and penalties won. Measured: ${cal.measured.totals.a} assists (minus ~${Math.round(cal.measured.totals.pensWon * 0.78 * 0.8)} from penalties won, counted separately) / ${cal.measured.totals.xa.toFixed(0)} xA.</div></div>
        <div class="setting"><div class="lbl">Penalties per team per season</div><input type="number" step="0.1" data-override="penPerTeamSeason" value="${S.penPerTeamSeason == null ? '' : S.penPerTeamSeason}" placeholder="auto ${cal.measured.penPerTeamSeason.toFixed(1)}"><div class="v">${cal.penPerTeamSeason.toFixed(1)}</div><div class="help">One league-wide rate for every team, measured from last season's penalties awarded. Goal rates use non-penalty xG, then the first-choice taker gets 90% of his team's penalties while on the pitch, second choice 8%, third 2%. Blank = automatic.</div></div>
        <div class="setting"><div class="lbl">Home advantage</div><input type="number" step="0.01" data-override="homeAdv" value="${S.homeAdv == null ? '' : S.homeAdv}" placeholder="auto ${ha.measured.toFixed(3)}"><div class="v">${ha.factor.toFixed(3)}</div><div class="help">Home side attack multiplier; the away side is divided by it, so ${ha.factor.toFixed(2)} means home teams score about ${Math.round((ha.factor * ha.factor - 1) * 100)}% more than away teams. ${ha.matches ? `Measured from ${ha.matches} results (football-data.co.uk), by season: ${haSeasons}.` : 'No football-data.co.uk results loaded, so the 1.12 default is used.'} Club-by-club home advantage was tested over five seasons (node data/ha_test.js) and has no year-to-year persistence, so one league-wide factor is used and this season's team ratings are venue-adjusted instead. Blank = automatic.</div></div>
        <div class="setting"><div class="lbl">Team strength starting point</div><select data-choice="teamPrior"><option value="market" ${S.teamPrior !== 'lastSeason' ? 'selected' : ''}>Betting market (closing odds this season)</option><option value="lastSeason" ${S.teamPrior === 'lastSeason' ? 'selected' : ''}>Last season's xG (promoted clubs: bottom three)</option></select><div class="v">${R.market ? R.market.n + ' matches' : 'no odds'}</div><div class="help">Where each team's attack and defence rating starts before this season's xG is added. The market option fits ratings to the closing 1X2 and over/under prices of every match played so far (football-data.co.uk), which prices in transfers, managers and, for promoted clubs, the actual squad rather than a preset. Our own xG then overrides it at the rate set by the team prior weight above. ${R.market ? `Right now: ${R.market.n} matches priced, and the market's own home factor this season is ${R.market.homeFactor.toFixed(3)}.` : 'No closing odds for this season yet, so last season\'s xG is used until there are.'} Checked out of sample with node data/backtest.js.</div></div>
        <div style="margin-top:10px"><button class="btn sec" data-action="reset">Reset all dials to defaults</button></div>
        <h3>Player overrides</h3>${overridesHtml()}
      </div>
      <div class="panel"><h3>Data</h3>
        <div class="kv">
          <div><span>Refreshed</span>${fmtDate(D.generated_at)}</div>
          <div><span>Team ID</span>${D.team_id || 'not set'}</div>
          <div><span>Players</span>${D.fpl.elements.length}</div>
          <div><span>Per-player history</span>${Object.keys(D.fpl.summaries || {}).length}</div>
          <div><span>Fotmob</span>${fm.ok ? 'OK, ' + (fm.matches || []).length + ' matches parsed' : fm.snapshot_from ? `off: Fotmob refuses automated requests and its terms forbid scraping. Past-season data (other-league priors, Premier League npxG, last season's team and player stats) from the ${fmtDay(fm.snapshot_from)} snapshot; this season's team xG from football-data.co.uk` : 'off'}</div>
          <div><span>Fotmob players linked</span>${fm.map_stats ? fm.map_stats.opta + fm.map_stats.name : Object.keys(fm.player_map || {}).length}${!fm.ok && fm.snapshot_from ? ' (snapshot)' : ''}</div>
          <div><span>Other-league priors</span>${Object.keys(fm.priors || {}).length} players${!fm.ok && fm.snapshot_from ? ' (snapshot)' : ''}</div>
          <div><span>Fotmob warnings</span>${(fm.errors || []).length}</div>
          <div><span>football-data.co.uk</span>${fd.ok ? Object.keys(fd.seasons || {}).length + ' seasons of results, team xG and closing odds' + (fd.stale ? ` · <span class="down">stale</span>: not readable at the last refresh, so the block from ${fd.as_of ? fmtDate(fd.as_of) : 'an earlier refresh'} is in use` : '') : 'off'}</div>
          <div><span>Team strength start</span>${R.market ? 'betting market, ' + R.market.n + ' matches priced this season (market home factor ' + R.market.homeFactor.toFixed(3) + ')' : "last season's xG (no closing odds yet this season)"}</div>
          <div><span>Next week's prices</span>${R.F.market && R.F.market.of ? `${R.F.market.priced} of ${R.F.market.of} GW${R.F.market.gw} fixtures priced` + (R.F.market.priced ? `, blended at weight ${R.F.market.w}` : ' (the file is usually empty until the morning of the first match: refresh then)') : 'no fixtures in the next gameweek'}</div>
          <div><span>Crowd captain</span>${crowdText(M.crowdCaptain(D, R.nextGw, R.players), R.nextGw)}. Used by the captain options, the chip panel and the popup to frame a pick as safe or differential. ${CROWD_CAVEAT}</div>
        </div>
        ${(fm.errors || []).length ? `<div class="warnbox small">${fm.errors.slice(0, 5).map(esc).join('<br>')}</div>` : ''}
        <div class="note">To refresh: double-click <b>refresh.bat</b>. Settings on this page are kept in this browser.</div>
        ${purch}
      </div></div>`;
  }

  function overridesHtml() {
    const ex = Object.keys(S.excluded || {}).filter(id => S.excluded[id] && PL(Number(id)));
    const so = Object.keys(S.startOverride || {}).filter(id => S.startOverride[id] != null && S.startOverride[id] !== '' && PL(Number(id)));
    const mo = Object.keys(S.minsOverride || {}).filter(id => S.minsOverride[id] != null && S.minsOverride[id] !== '' && PL(Number(id)));
    const lk = Object.keys(S.locked || {}).filter(id => S.locked[id] && PL(Number(id)));
    const po = Object.keys(S.posOverride || {}).filter(id => S.posOverride[id] >= 1 && S.posOverride[id] <= 4 && PL(Number(id)));
    const ho = Object.keys(S.priorWeightOverride || {}).filter(id => (S.priorWeightOverride[id] === 'fast' || S.priorWeightOverride[id] === 'none') && PL(Number(id)));
    const to = Object.keys(S.teamOverride || {}).filter(id => S.teamOverride[id] && S.teamOverride[id].src && R.teams[Number(id)]);
    if (!ex.length && !so.length && !mo.length && !lk.length && !po.length && !ho.length && !to.length) return '<div class="muted small">None. Open any player and tick "Lock" or "Exclude", set a start chance or minutes when starting, mark him as playing a new role, or turn his history down. Club beliefs are set on the Teams screen.</div>';
    const TSRC = { market: 'the market', lastSeason: "last season's xG", thisSeason: "this season's xG only", custom: 'your rating' };
    const HLBL = { fast: `History fast: his own prior counts only ${S.oopPriorMins} minutes against this season`, none: "History none: this season's per-90 rates only" };
    return `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Player</th><th>Override</th><th></th></tr></thead><tbody>
      ${to.map(id => { const o = S.teamOverride[id]; return `<tr><td><b>${esc(R.teams[Number(id)].name)}</b></td><td>Starts from ${TSRC[o.src] || o.src}${o.src === 'custom' ? ` (attack ${Number(o.att).toFixed(2)}, defence ${Number(o.def).toFixed(2)})` : ''}; change it on the Teams screen</td><td><button class="btn sec" data-action="clearover" data-kind="teamOverride" data-id="${id}">Clear</button></td></tr>`; }).join('')}
      ${lk.map(id => `<tr><td>${nameCell(PL(Number(id)), { noBadges: true })}</td><td>Locked into squad and drafts</td><td><button class="btn sec" data-action="clearover" data-kind="locked" data-id="${id}">Clear</button></td></tr>`).join('')}
      ${po.map(id => `<tr><td>${nameCell(PL(Number(id)), { noBadges: true })}</td><td>Plays as ${M.POS[S.posOverride[id]]}${Number(S.posOverride[id]) === PL(Number(id)).pos ? ', new role (prior reset to the position average)' : ` (listed ${PL(Number(id)).posName})`}</td><td><button class="btn sec" data-action="clearover" data-kind="posOverride" data-id="${id}">Clear</button></td></tr>`).join('')}
      ${ho.map(id => `<tr><td>${nameCell(PL(Number(id)), { noBadges: true })}</td><td>${HLBL[S.priorWeightOverride[id]]}</td><td><button class="btn sec" data-action="clearover" data-kind="priorWeightOverride" data-id="${id}">Clear</button></td></tr>`).join('')}
      ${ex.map(id => `<tr><td>${nameCell(PL(Number(id)), { noBadges: true })}</td><td>Excluded from suggestions</td><td><button class="btn sec" data-action="clearover" data-kind="excluded" data-id="${id}">Clear</button></td></tr>`).join('')}
      ${so.map(id => `<tr><td>${nameCell(PL(Number(id)), { noBadges: true })}</td><td>Start chance ${S.startOverride[id]}%</td><td><button class="btn sec" data-action="clearover" data-kind="startOverride" data-id="${id}">Clear</button></td></tr>`).join('')}
      ${mo.map(id => `<tr><td>${nameCell(PL(Number(id)), { noBadges: true })}</td><td>${S.minsOverride[id]} minutes when starting</td><td><button class="btn sec" data-action="clearover" data-kind="minsOverride" data-id="${id}">Clear</button></td></tr>`).join('')}
      </tbody></table></div><div style="margin-top:6px"><button class="btn sec" data-action="clearall-over">Clear all overrides</button></div>`;
  }

  // ------------------------------------------------------------ player modal
  function transferPanelFor(p) {
    const SQ = R.SQ; if (!SQ) return '';
    const g = R.nextGw, gws = R.horizonGws;
    if (state.modal.pid !== p.id) state.modal = { pid: p.id, inText: '', result: null };
    const st = state.modal;
    const applyBtn = (outs, ins) => `<button class="btn" data-action="apply-tr" data-out="${outs.join(',')}" data-in="${ins.join(',')}">Apply</button>`;
    const head = (first, second) => `<thead><tr><th>${first}</th><th class="num">${second}</th><th class="num">Bank after</th><th class="num">Gain GW${g}</th><th class="num">Gain ${gws.length}GW</th><th class="num">Hit</th><th class="num">Net</th><th></th></tr></thead>`;
    const row = (r, who) => `<tr><td>${nameCell(PL(who === 'in' ? r.in : r.out))}</td><td class="num">${who === 'in' ? PL(r.in).price.toFixed(1) : money(SQ.sell[r.out])}</td><td class="num">${money(r.bankAfter)}</td><td class="num"><span class="${sgnCls(r.gainNext)}">${sgn(r.gainNext)}</span></td><td class="num"><span class="${sgnCls(r.gain)}">${sgn(r.gain)}</span></td><td class="num">${r.hit ? -r.hit : 0}</td><td class="num"><b class="${sgnCls(r.net)}">${sgn(r.net)}</b></td><td>${r.feasible === false ? `<span class="down small">${r.teamsOk ? 'not affordable' : 'breaks 3-per-club'}</span>` : applyBtn([r.out], [r.in])}</td></tr>`;
    if (SQ.ids.includes(p.id) && p.locked) {
      return `<div class="panel" style="margin:8px 0;padding:8px 12px"><b>Locked</b> <span class="muted small">${esc(p.web_name)} is locked, so no sale is offered and every draft keeps him. Untick Lock above to see replacements.</span></div>`;
    }
    if (SQ.ids.includes(p.id)) {
      const rep = M.suggestReplacements(SQ, R.P, S, gws, p.id, 8);
      let res = '';
      if (st.result) {
        const r = st.result;
        res = r.error ? `<div class="warnbox">${esc(r.error)}</div>` : `<div class="tbl-wrap" style="margin-top:6px"><table class="tbl">${head('In', '£')}<tbody>${row(Object.assign({}, r, { in: r.ins[0], out: p.id }), 'in')}</tbody></table></div>`;
      }
      return `<div class="panel" style="margin:8px 0;padding:8px 12px"><b>Transfer ${esc(p.web_name)} out</b> <span class="muted small">sells for ${money(SQ.sell[p.id])}, so up to ${money(SQ.sell[p.id] + SQ.bank)} to spend${SQ.wcActive ? ', wildcard active (no hits)' : SQ.ftRemaining >= 1 ? ', ' + SQ.ftRemaining + ' free transfer' + (SQ.ftRemaining > 1 ? 's' : '') + ' left' : ', no free transfers left (-4 each)'}</span>
        <div class="tbl-wrap" style="margin-top:6px"><table class="tbl">${head('Best replacements', '£')}<tbody>${rep.list.map(r => row(r, 'in')).join('') || '<tr><td colspan="8" class="muted">Nothing affordable improves the squad.</td></tr>'}</tbody></table></div>
        <div class="row" style="margin-top:8px;align-items:flex-end"><div><label class="muted small">Or anyone else (type to search, Enter to evaluate)<br><input id="tr-in" list="all-players-modal" value="${esc(st.inText)}" style="width:100%" placeholder="Player name"></label></div><div style="flex:0 0 auto"><button class="btn sec" data-action="modal-eval">Evaluate</button></div></div>${res}
        ${playerDatalist('all-players-modal')}</div>`;
    }
    const sells = M.suggestSells(SQ, R.P, S, gws, p.id);
    if (!sells.list.length) return `<div class="panel" style="margin:8px 0;padding:8px 12px"><b>Bring in</b> <span class="muted small">you have no ${p.posName} to swap him for</span></div>`;
    return `<div class="panel" style="margin:8px 0;padding:8px 12px"><b>Bring ${esc(p.web_name)} in</b> <span class="muted small">costs £${p.price.toFixed(1)}m; pick who goes out</span>
      <div class="tbl-wrap" style="margin-top:6px"><table class="tbl">${head('Out', 'Sells')}<tbody>${sells.list.map(r => row(r, 'out')).join('')}</tbody></table></div></div>`;
  }
  function modalEvaluate() {
    const st = state.modal; if (!st.pid || !R.SQ) return;
    st.inText = (document.getElementById('tr-in') || {}).value || '';
    const iid = parsePlayerInput(st.inText);
    if (!iid) st.result = { error: 'No player recognised. Type a few letters and pick from the list.' };
    else if (PL(iid).pos !== PL(st.pid).pos) st.result = { error: `${PL(iid).web_name} is a ${PL(iid).posName}, ${PL(st.pid).web_name} is a ${PL(st.pid).posName}.` };
    else if (R.SQ.ids.includes(iid)) st.result = { error: `${PL(iid).web_name} is already in your squad.` };
    else st.result = Object.assign(M.evaluateTransfer(R.SQ, R.P, S, R.horizonGws, [st.pid], [iid]), { outs: [st.pid], ins: [iid] });
    openModal(st.pid);
  }
  function renderPlayer(id) {
    const p = PL(id); const g = R.nextGw; const c = p.comp[g] || {};
    const t = R.teams[p.team];
    const rateRow = (label, key, thisVal) => `<tr><td>${label}</td><td class="num">${thisVal == null ? '–' : f2(thisVal)}</td><td class="num">${f2(p.prior[key])}</td><td class="num muted">${pct(p.priorWeights[key])}</td><td class="num"><b>${f2(p.rates[key])}</b></td></tr>`;
    const compRows = [['Appearance', c.app], ['Goals excl. penalties (' + f2(c.goals - (c.penG || 0)) + ' × ' + R.P.GOAL[p.posName] + ')', (c.goals - (c.penG || 0)) * R.P.GOAL[p.posName]],
      ['Penalty goals (' + f2(c.penG || 0) + ' × ' + R.P.GOAL[p.posName] + (p.penShare ? ', taker #' + p.penalties_order : '') + ')', (c.penG || 0) * R.P.GOAL[p.posName]],
      ['Assists (' + f2(c.assists) + ' × 3, incl. ' + f2(c.penA) + ' from pens won)', c.assists * 3],
      ['Clean sheet', c.cs], ['Goals conceded', c.gc], ['Saves', c.saves],
      ['Defensive contribution (' + f1(c.dcLam) + ' expected actions, threshold ' + M.DEFCON_THRESHOLD[p.pos] + ')', c.dc],
      ['Bonus', c.bonus], ['Cards', c.cards]].filter(x => Math.abs(x[1] || 0) > 0.001 || x[0] === 'Appearance');
    // next week's fixture carries the match-day market when it is priced: both numbers under the blended one, for and against
    const fx = R.GWS.map(gw => { const f = p.fixByGw[gw] || []; const mk = f.length && f[0].lamForMarket != null ? f[0] : null; return `<tr><td>GW${gw}</td><td>${fixHtml(p, gw)}</td><td class="num">${f.length ? f2(f[0].lamFor) : '–'}${mk ? `<br><span class="muted small">model ${f2(mk.lamForModel)} · market ${f2(mk.lamForMarket)}</span>` : ''}</td><td class="num">${f.length ? pct(f[0].pCS) : '–'}${mk ? `<br><span class="muted small">xGC model ${f2(mk.lamAgModel)} · market ${f2(mk.lamAgMarket)}</span>` : ''}</td><td class="num">${epSpan(p.ep[gw] || 0)}</td></tr>`; }).join('');
    const hist = [...p.hist].reverse().map(h => `<tr><td>GW${h.gw}</td><td>${TS(h.opp)} (${h.home ? 'H' : 'A'}) ${h.hs != null ? h.hs + '-' + h.as : ''}</td><td class="num">${h.min}</td><td class="num"><b>${h.pts}</b></td><td class="num">${h.g}</td><td class="num">${h.a}</td><td class="num">${f2(h.xg)}</td><td class="num">${f2(h.xa)}</td><td class="num">${h.cs}</td><td class="num">${h.gc}</td><td class="num">${(h.cbi || 0) + (h.tkl || 0) + (p.pos >= 3 ? (h.rec || 0) : 0)}</td><td class="num">${h.bonus}</td><td class="num">${h.bps}</td><td class="num">${h.sv || 0}</td><td class="num">${h.yc}</td></tr>`).join('');
    const fmRows = p.fm && p.fm.matches ? [...p.fm.matches].reverse().map(m => `<tr><td>R${fi(m.round)}</td><td>${TS(m.opp)} (${m.home ? 'H' : 'A'})</td><td class="num">${m.min || 0}</td><td class="num">${f2(m.rating)}</td><td class="num">${f2(m.xg)}</td><td class="num">${f2(m.npxg)}</td><td class="num">${f2(m.xgot)}</td><td class="num">${f2(m.xa)}</td><td class="num">${m.sh || 0}</td><td class="num">${m.sot || 0}</td><td class="num">${m.bcc || 0}</td><td class="num">${m.bcm || 0}</td><td class="num">${m.cc || 0}</td><td class="num">${m.tib || 0}</td><td class="num">${m.fouled || 0}</td><td class="num">${m.defact || 0}</td><td class="num">${m.rec || 0}</td><td class="num">${m.saves != null ? m.saves : ''}</td></tr>`).join('') : '';
    const past = p.past;
    const fp = p.fmPrior && p.fmPrior.primary;
    const src = pointsSource(p), smp = sampleInfo(p);
    const srcPanel = src.total > 0 ? `<div class="panel" style="margin:10px 0;padding:8px 12px"><b>Where the next ${R.horizonGws.length} GWs' points come from</b>
        <div style="margin:6px 0">${sourceBar(p)}</div>
        <div class="srclegend small">${SRC.filter(([k]) => src[k] > 0.001).map(([k, l, col]) => `<span><b style="background:${col}"></b>${l} ${Math.round(src[k] / src.total * 100)}%</span>`).join('')}</div>
        ${smp ? `<div class="warnbox" style="margin-bottom:0">Small sample: ${f2(smp.thisR)} npxG+xA per 90 from only ${p.tot.min} minutes this season, against a prior of ${f2(smp.pr)}. The blended rate is ${f2(smp.rt)}, ${Math.round(smp.lift * 100)}% above the prior; the prior still carries ${pct(p.priorWeights.xg90)} of the goal rate.</div>` : ''}</div>` : '';
    return `<h2 style="margin-top:0">${esc(p.first_name + ' ' + p.second_name)} <span class="muted">${esc(t.name)} · ${p.posName} · £${p.price.toFixed(1)}m · ${p.own}% owned</span> ${statusBadge(p)} ${p.penTaker ? '<span class="badge pen">PEN</span>' : ''}</h2>
      ${p.news ? `<div class="warnbox">${esc(p.news)}</div>` : ''}
      <div class="panel" style="margin:8px 0;padding:8px 12px"><div class="row" style="align-items:center">
        <div style="flex:0 0 auto"><b>Your overrides</b></div>
        <label class="chk" style="flex:0 0 auto"><input type="checkbox" data-lock="${p.id}" ${p.locked ? 'checked' : ''}> Lock into squad</label>
        <label class="chk" style="flex:0 0 auto"><input type="checkbox" data-exclude="${p.id}" ${p.excluded ? 'checked' : ''}> Exclude from transfer and draft suggestions</label>
        <label class="chk" style="flex:0 0 auto">Start chance
          <select data-startover="${p.id}"><option value="">model (${pct(p.pStartModel)})</option>${[0, 10, 25, 50, 75, 90, 100].map(v => `<option value="${v}" ${p.startOverride != null && Math.round(p.startOverride * 100) === v ? 'selected' : ''}>${v}%</option>`).join('')}</select></label>
        <label class="chk" style="flex:0 0 auto">Minutes when starting
          <select data-minsover="${p.id}"><option value="">model (${fi(p.mpsModel)})</option>${[45, 55, 65, 75, 85, 90].map(v => `<option value="${v}" ${p.minsOverride != null && Math.round(p.minsOverride) === v ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
        <label class="chk" style="flex:0 0 auto">Plays as
          <select data-posover="${p.id}"><option value="">${p.posName} (as listed)</option>${[1, 2, 3, 4].map(k => `<option value="${k}" ${p.oop && p.rolePos === k ? 'selected' : ''}>${M.POS[k]}${k === p.pos ? ', new role' : ''}</option>`).join('')}</select></label>
        <label class="chk" style="flex:0 0 auto">History
          <select data-histover="${p.id}"><option value="" ${!p.histOverride ? 'selected' : ''}>normal</option><option value="fast" ${p.histOverride === 'fast' ? 'selected' : ''}>fast (${S.oopPriorMins} min)</option><option value="none" ${p.histOverride === 'none' ? 'selected' : ''}>none (this season only)</option></select></label>
        <div class="muted small">Lock = transfer suggestions never sell him and every wildcard or free-hit draft must include him (lock someone you don't own and the drafts bring him in). Use start chance and minutes when you know something the numbers do not yet: a player dropped to the bench, or a starter who keeps getting hooked early. The model already reads his last three starts for both; an override replaces that reading. Below 65 minutes the chance of the 60-minute bonus falls away. Plays as = he is used in a different role from his FPL listing (a defender at left wing), or "${p.posName}, new role" for a new job in the same position (box-to-box to the wing): his goal, assist and bonus priors are reset to that role's average and count for only ${S.oopPriorMins} minutes, so this season's numbers take over within a few games; FPL scoring still follows the listing. History = how much his past seasons count against this one for the per-90 rates: fast keeps his own prior but at ${S.oopPriorMins} minutes instead of ${S.priorMins}, none uses this season's rates alone (noisy, your call). With both set, plays as picks the prior and history picks its weight. Neither touches start chance or minutes, which already follow his last three games. All stay until cleared here or in Settings.</div>
      </div></div>
      ${transferPanelFor(p)}
      <div class="kv">
        <div><span>EP GW${g}</span>${epSpan(p.epNext)}</div><div><span>EP ${R.horizonGws.length} GWs</span><b>${f1(p.hEp)}</b></div>
        <div><span>Expected minutes</span>${fi(p.expMins)} (start ${pct(p.pStart * p.avail)} × ${fi(p.mps)} min, avail ${pct(p.avail)}, P(60+) ${pct(p.p60)})${p.starts3 ? ` · played the hour in ${p.hour3} of his last ${p.starts3} start${p.starts3 > 1 ? 's' : ''}` : ''}</div>
        <div><span>P(goal) / P(assist) / P(CS) / P(DefCon)</span>${pct(c.pGoal)} / ${pct(c.pAssist)} / ${pct(c.pCS)} / ${p.pos === 1 ? '–' : pct(c.pDC)}</div>
        <div><span>Prior</span>${esc(p.priorSrc)} · still ${pct(p.priorWeight)} of the goal rate (each rate in the table below)</div>
        <div><span>Set pieces</span>Pen #${p.penalties_order || '–'} · CK #${p.corners_and_indirect_freekicks_order || '–'} · FK #${p.direct_freekicks_order || '–'}</div>
      </div>
      ${srcPanel}
      <div class="grid2" style="margin-top:12px">
        <div><h3>Points breakdown, GW${g} (${fixHtml(p, g)})</h3><div class="tbl-wrap"><table class="tbl"><tbody>${compRows.map(x => `<tr><td>${x[0]}</td><td class="num">${f2(x[1])}</td></tr>`).join('')}<tr><td><b>Total</b></td><td class="num"><b>${f2(p.epNext)}</b></td></tr></tbody></table></div>
          ${p.distNext ? `<div class="muted small" style="margin-top:4px">Spread: SD ${f1(p.distNext.sd)}, P(10+) ${pct(p.distNext.p10)}, P(2 or less) ${pct(p.distNext.p2)}. Exact distribution of the components above (captain doubles the SD, Triple Captain triples it to ${f1(3 * p.distNext.sd)}); goals, assists and clean sheet taken as independent.</div>${crowdLine(p, g)}` : ''}</div>
        <div><h3>Rates per 90</h3><div class="tbl-wrap"><table class="tbl"><thead><tr><th></th><th class="num">This season</th><th class="num">Prior</th><th class="num" title="Share of the model rate still coming from the prior">Prior wt</th><th class="num">Model</th></tr></thead><tbody>
          ${rateRow('npxG (this season via ' + (p.tot.npxgSrc || 'xG') + ')', 'xg90', p.xg90This)}${rateRow('xA', 'xa90', p.xa90This)}${rateRow('Bonus', 'bonus90', p.tot.min ? p.tot.bonus / p.tot.min * 90 : null)}
          ${p.pos === 1 ? rateRow('Saves', 'saves90', p.tot.min ? p.tot.sv / p.tot.min * 90 : null) : rateRow('Defensive actions', 'dc90', p.tot.min ? p.tot.dc / p.tot.min * 90 : null)}
          ${rateRow('Yellow cards', 'yc90', p.tot.min ? p.tot.yc / p.tot.min * 90 : null)}
          <tr><td>Penalties won</td><td class="num">${R.FM.penwCur ? (p.fm && p.fm.penw ? p.fm.penw : 0) : '<span class="muted" title="No source for this season\'s penalties won since Fotmob went off: the prior stands alone">–</span>'}</td><td class="num">${(p.prior.pen90 * 100).toFixed(1)}%</td><td class="num muted">${pct(p.priorWeights.pen90)}</td><td class="num"><b>${(p.rates.pen90 * 100).toFixed(1)}%</b></td></tr>
        </tbody></table></div></div>
      </div>
      <h3>Upcoming fixtures</h3><div class="tbl-wrap"><table class="tbl"><thead><tr><th>GW</th><th>Opponent</th><th class="num">Team xG</th><th class="num">P(CS)</th><th class="num">EP</th></tr></thead><tbody>${fx}</tbody></table></div>
      <h3>This season (FPL)</h3><div class="tbl-wrap"><table class="tbl"><thead><tr><th>GW</th><th>Opp</th><th class="num">Min</th><th class="num">Pts</th><th class="num">G</th><th class="num">A</th><th class="num">xG</th><th class="num">xA</th><th class="num">CS</th><th class="num">GC</th><th class="num">DefCon</th><th class="num">Bon</th><th class="num">BPS</th><th class="num">Sv</th><th class="num">YC</th></tr></thead><tbody>${hist || '<tr><td colspan="15" class="muted">No matches yet</td></tr>'}</tbody></table></div>
      ${fmRows ? `<h3>This season (Fotmob)</h3><div class="tbl-wrap"><table class="tbl"><thead><tr><th>R</th><th>Opp</th><th class="num">Min</th><th class="num">Rtg</th><th class="num">xG</th><th class="num">npxG</th><th class="num">xGOT</th><th class="num">xA</th><th class="num">Sh</th><th class="num">SoT</th><th class="num">BCC</th><th class="num">BCM</th><th class="num">CC</th><th class="num">TiB</th><th class="num">Fouled</th><th class="num">DefAct</th><th class="num">Rec</th><th class="num">Sv</th></tr></thead><tbody>${fmRows}</tbody></table></div>` : ''}
      ${p.pastPool && p.pastPool.seasons && p.pastPool.seasons.length > 1 ? `<h3>Earlier seasons pooled into the prior</h3><div class="muted small" style="margin-bottom:4px">${p.pastPool.seasons.slice(1).map(q => `FPL ${esc(q.season)}: ${q.min} min at weight ${q.w.toFixed(2)}`).join(' · ')}. Each season further back counts ${Math.round(S.olderSeasonWeight * 100)}% of the one before it, and the pooled rates are pulled towards the position average with ${S.priorShrinkMins} pseudo-minutes (both measured, see Settings).</div>${[p.past2, p.past3].filter(Boolean).map(x => `<div class="kv"><div><span>${esc(x.season)} minutes / starts</span>${x.min} / ${x.starts}</div><div><span>Points</span>${x.pts}</div><div><span>G / A</span>${x.g} / ${x.a}</div><div><span>xG / xA</span>${f2(x.xg)} / ${f2(x.xa)}</div><div><span>CS / GC</span>${x.cs} / ${x.gc}</div><div><span>Bonus</span>${x.bonus}</div></div>`).join('')}` : ''}
      ${past ? `<h3>Last season (FPL ${esc(past.season)})</h3><div class="kv"><div><span>Minutes / starts</span>${past.min} / ${past.starts}</div><div><span>Points</span>${past.pts}</div><div><span>G / A</span>${past.g} / ${past.a}</div><div><span>xG / xA</span>${f2(past.xg)} / ${f2(past.xa)}</div><div><span>CS / GC</span>${past.cs} / ${past.gc}</div><div><span>Bonus / BPS</span>${past.bonus} / ${past.bps}</div><div><span>Def actions</span>${(past.cbi || 0) + (past.tkl || 0) + (p.pos >= 3 ? (past.rec || 0) : 0)}</div><div><span>Price</span>${money(past.start_cost)} → ${money(past.end_cost)}</div></div>` : ''}
      ${p.fmPrev ? `<h3>Last season (Fotmob, Premier League)</h3><div class="kv"><div><span>Minutes</span>${p.fmPrev.min || '–'}</div><div><span>xG / xA</span>${f2(p.fmPrev.xg)} / ${f2(p.fmPrev.xa)}</div><div><span>xGOT</span>${f2(p.fmPrev.xgot)}</div><div><span>Big chances created / missed</span>${p.fmPrev.bcc || 0} / ${p.fmPrev.bcm || 0}</div><div><span>Penalties won</span>${p.fmPrev.penw || 0}</div><div><span>Fouled per 90</span>${f2(p.fmPrev.fouled90)}</div><div><span>Rating</span>${f2(p.fmPrev.rating)}</div></div>` : ''}
      ${fp ? `<h3>Last season (Fotmob, ${esc(fp.tournament)} ${esc(fp.season)}) <span class="muted small">${p.fmPriorUsed ? `league factor ×${p.leagueFactor.toFixed(2)}` : fp.min < 450 ? 'not used as his prior: under 450 minutes' : M.youthComp(fp) ?'not used as his prior: a youth competition, no xG' : 'not used as his prior: his Premier League seasons are'}</span></h3><div class="kv"><div><span>Minutes / starts</span>${fi(fp.min)} / ${fi(fp.starts)}</div><div><span>G / A</span>${fi(fp.g)} / ${fi(fp.a)}</div><div><span>xG / npxG / xA</span>${f2(fp.xg)} / ${f2(fp.npxg)} / ${f2(fp.xa)}</div><div><span>Shots / on target</span>${fi(fp.sh)} / ${fi(fp.sot)}</div><div><span>Penalties won / fouls won</span>${fi(fp.penw)} / ${fi(fp.foulsw)}</div><div><span>Def actions / recoveries</span>${fi(fp.defact)} / ${fi(fp.rec)}</div>${p.pos === 1 ? `<div><span>Saves / goals prevented</span>${fi(fp.saves)} / ${f2(fp.gprev)}</div>` : ''}<div><span>Yellow cards</span>${fi(fp.yc)}</div></div>
        ${p.fmPrior.all.length > 1 ? `<div class="muted small">Other competitions: ${p.fmPrior.all.slice(1).map(x => esc(x.tournament) + ' (' + fi(x.min) + ' min)').join(', ')}</div>` : ''}` : ''}`;
  }
  // the popup's one line against the field's captain (roadmap item 4, model.js captainFraming), on the captain's 1x extra points
  function crowdLine(p, g) {
    const f = M.captainFraming(R, D, g, [p.id]), r = f.rows[0];
    if (!f.crowd || !r || r.pBeat == null) return '';
    return `<div class="muted small" style="margin-top:4px" title="${esc(GAIN_TIP + ' ' + CROWD_CAVEAT)}">${r.label === 'safe' ? `As captain: he is the crowd's captain (${pct(f.crowd.ownership)} owned, ${f.crowd.source === 'model guess' ? 'model guess' : 'FPL GW' + f.crowd.srcGw}), the safe pick; his points earn ${sgn(r.gainVsField)} against the rest of the field.` : `As captain vs the crowd's ${esc(PL(f.crowd.id).web_name)} (${pct(f.crowd.ownership)} owned, ${f.crowd.source === 'model guess' ? 'model guess' : 'FPL GW' + f.crowd.srcGw}): P(beats) ${pct(r.pBeat)}, gain vs field ${sgn(r.gainVsField)} (differential${r.cost > 0 ? ', gives up ' + f1(r.cost) + ' expected' : ''}).`}</div>`;
  }
  function openModal(id) {
    const m = document.getElementById('modal');
    document.getElementById('modal-body').innerHTML = renderPlayer(id);
    m.hidden = false;
    m.scrollTop = 0;
  }
  function closeModal() { document.getElementById('modal').hidden = true; }

  // ------------------------------------------------------------ render loop
  function render() {
    renderHeader();
    const fn = { team: renderTeam, prices: renderPrices, db: renderDb, teams: renderTeams, settings: renderSettings }[state.tab] || renderTeam;
    try { view.innerHTML = fn(); }
    catch (e) { view.innerHTML = `<div class="warnbox">Something went wrong drawing this page: ${esc(e.message)}</div>`; console.error(e); }
    window.scrollTo(0, 0);
  }
  function busy(msg, fn) {
    view.innerHTML = `<div class="empty">${msg}</div>`;
    setTimeout(() => { try { fn(); } catch (e) { console.error(e); } render(); }, 30);
  }

  document.addEventListener('click', e => {
    const t = e.target.closest('[data-tab],[data-sub],[data-sort],[data-pid],[data-close],[data-more],[data-action]');
    if (e.target.id === 'modal') { closeModal(); return; }
    if (!t) return;
    if (t.dataset.tab) { state.tab = t.dataset.tab; render(); return; }
    if (t.dataset.sub) { state.sub = t.dataset.sub; const bar = document.querySelector('.subtabs'); const y = bar ? bar.getBoundingClientRect().top + window.scrollY - 60 : 0; render(); window.scrollTo(0, Math.max(0, y)); return; }
    if (t.dataset.sort) {
      const tid = t.closest('table').dataset.tid; const st = state.tables[tid];
      if (st) { if (st.key === t.dataset.sort) st.dir = -st.dir; else { st.key = t.dataset.sort; st.dir = -1; } }
      const y = window.scrollY; render(); window.scrollTo(0, y); return;
    }
    if (t.dataset.pid) { openModal(Number(t.dataset.pid)); return; }
    if (t.hasAttribute('data-close')) { closeModal(); return; }
    if (t.dataset.more) { state.limits[t.dataset.more] = (state.limits[t.dataset.more] || 100) + 200; const y = window.scrollY; render(); window.scrollTo(0, y); return; }
    const a = t.dataset.action;
    if (a === 'doubles') busy('Evaluating pairs of transfers…', () => { state.transfers.doubles = M.suggestDoubles(R.SQ, R.P, S, R.horizonGws, 25); });
    if (a === 'fh') busy('Evaluating a Free Hit squad for each gameweek…', computeFH);
    if (a === 'wc') busy('Drafting a wildcard squad…', () => computeWC(false));
    if (a === 'wc-detailed') busy('Drafting thoroughly: annealing from several seeds, this takes a while…', () => computeWC(true));
    if (a === 'evalcustom') { evalCustom(); render(); }
    if (a === 'reset') { const keep = { purchase: S.purchase, excluded: S.excluded, locked: S.locked, startOverride: S.startOverride, minsOverride: S.minsOverride, posOverride: S.posOverride, priorWeightOverride: S.priorWeightOverride, chipPlan: S.chipPlan, teamOverride: S.teamOverride, squadSource: S.squadSource, manualSquad: S.manualSquad }; S = Object.assign({}, M.DEFAULT_SETTINGS, keep); saveSettings(); rebuild(); render(); }
    if (a === 'clear-teams') { S.teamOverride = {}; saveSettings(); rebuild(); render(); }
    if (a === 'chips-recompute') busy('Pricing the Free Hit ceiling for every week to the chip deadline…', () => { attachChips(true); state.transfers.singles = null; state.transfers.doubles = null; state.transfers.custom.result = null; state.planner.wc = null; });
    if (a === 'msq-toggle') { state.msqOpen = !state.msqOpen; render(); }
    if (a === 'msq-copy') { const keepWc = state.msq && state.msq.wc; state.msq = initMsq(true); state.msq.wc = !!keepWc; state.msq.msg = { ok: true, text: 'Copied the FPL feed squad into the editor. Adjust it, then save.' }; state.msqOpen = true; render(); }
    if (a === 'msq-save') { saveManualSquad(); state.msqOpen = true; render(); }
    if (a === 'apply-tr') { if (t.closest('#modal')) closeModal(); state.tab = 'team'; applyMoves(t.dataset.out.split(',').map(Number), t.dataset.in.split(',').map(Number)); }
    if (a === 'modal-eval') modalEvaluate();
    if (a === 'undo-move') undoMoves(false);
    if (a === 'undo-all') undoMoves(true);
    if (a === 'use-wc') useWildcardDraft();
    if (a === 'clearover') { const k = t.dataset.kind, id = t.dataset.id; if (S[k]) delete S[k][id]; saveSettings(); rebuild(); render(); }
    if (a === 'clearall-over') { S.excluded = {}; S.locked = {}; S.startOverride = {}; S.minsOverride = {}; S.posOverride = {}; S.priorWeightOverride = {}; S.teamOverride = {}; saveSettings(); rebuild(); render(); }
    if (a === 'clear-sqover') { S.bankOverride = null; S.ftOverride = null; S.overrideGw = null; saveSettings(); rebuild(); render(); }
  });
  document.addEventListener('input', e => {
    const el = e.target;
    if (el.dataset.setting) { const v = document.getElementById('sv-' + el.dataset.setting); if (v) v.textContent = el.value; }
    if (el.dataset.slot != null && state.msq) { state.msq.names[Number(el.dataset.slot)] = el.value; return; }
    if (el.dataset.msq && state.msq && el.type !== 'checkbox') { state.msq[el.dataset.msq] = el.value; return; }
    if (el.dataset.db != null) { state.db[el.dataset.db] = el.value; if (el.dataset.db === 'q') { clearTimeout(state._dbT); state._dbT = setTimeout(() => { const y = window.scrollY; render(); window.scrollTo(0, y); const q = document.querySelector('[data-db="q"]'); if (q) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); } }, 250); } }
  });
  document.addEventListener('change', e => {
    const el = e.target;
    if (el.dataset.setting) { S[el.dataset.setting] = Number(el.value); saveSettings(); rebuild(); render(); return; }
    if (el.dataset.msq === 'wc' && state.msq) { state.msq.wc = el.checked; render(); return; }
    if (el.dataset.msq && state.msq) { state.msq[el.dataset.msq] = el.value; return; }
    if (el.dataset.sqsrc) { S.squadSource = el.dataset.sqsrc; if (S.squadSource === 'manual' && S.manualSquad) S.manualSquad.gw = R.nextGw; saveSettings(); rebuild(); render(); return; }
    if (el.dataset.exclude) { S.excluded = S.excluded || {}; if (el.checked) S.excluded[el.dataset.exclude] = true; else delete S.excluded[el.dataset.exclude]; saveSettings(); rebuild(); render(); openModal(Number(el.dataset.exclude)); return; }
    if (el.dataset.lock) { S.locked = S.locked || {}; if (el.checked) { S.locked[el.dataset.lock] = true; if (S.excluded) delete S.excluded[el.dataset.lock]; } else delete S.locked[el.dataset.lock]; saveSettings(); rebuild(); render(); openModal(Number(el.dataset.lock)); return; }
    if (el.dataset.startover) { S.startOverride = S.startOverride || {}; if (el.value === '') delete S.startOverride[el.dataset.startover]; else S.startOverride[el.dataset.startover] = Number(el.value); saveSettings(); rebuild(); render(); openModal(Number(el.dataset.startover)); return; }
    if (el.dataset.minsover) { S.minsOverride = S.minsOverride || {}; if (el.value === '') delete S.minsOverride[el.dataset.minsover]; else S.minsOverride[el.dataset.minsover] = Number(el.value); saveSettings(); rebuild(); render(); openModal(Number(el.dataset.minsover)); return; }
    if (el.dataset.posover) { S.posOverride = S.posOverride || {}; if (el.value === '') delete S.posOverride[el.dataset.posover]; else S.posOverride[el.dataset.posover] = Number(el.value); saveSettings(); rebuild(); render(); openModal(Number(el.dataset.posover)); return; }
    if (el.dataset.histover) { S.priorWeightOverride = S.priorWeightOverride || {}; if (el.value === 'fast' || el.value === 'none') S.priorWeightOverride[el.dataset.histover] = el.value; else delete S.priorWeightOverride[el.dataset.histover]; saveSettings(); rebuild(); render(); openModal(Number(el.dataset.histover)); return; }
    if (el.dataset.chippin) { S.chipPlan = Object.assign({ tc: 'auto', bb: 'auto', fh: 'auto' }, S.chipPlan || {}); const v = el.value; S.chipPlan[el.dataset.chippin] = v === 'auto' || v === 'save' ? v : Number(v); saveSettings(); rebuild(); render(); return; }
    if (el.dataset.override) { S[el.dataset.override] = el.value === '' ? null : Number(el.value); if ((el.dataset.override === 'bankOverride' || el.dataset.override === 'ftOverride') && el.value !== '') S.overrideGw = R.nextGw; saveSettings(); rebuild(); render(); return; }
    if (el.dataset.choice) { S[el.dataset.choice] = el.value; saveSettings(); rebuild(); render(); return; }
    if (el.dataset.purchase) { S.purchase = S.purchase || {}; if (el.value === '') delete S.purchase[el.dataset.purchase]; else S.purchase[el.dataset.purchase] = Number(el.value); saveSettings(); rebuild(); render(); return; }
    if (el.dataset.db != null && el.dataset.db !== 'q') { state.db[el.dataset.db] = el.value; render(); return; }
    if (el.dataset.dbgroup) { state.db.groups[el.dataset.dbgroup] = el.checked; render(); return; }
    if (el.dataset.prices) { state.prices[el.dataset.prices] = el.checked; render(); return; }
    if (el.dataset.teamsview) { state.teamsView = el.dataset.teamsview; render(); return; }
    if (el.dataset.teamsrc) { S.teamOverride = S.teamOverride || {}; const id = el.dataset.teamsrc, cur = S.teamOverride[id] || {}; if (el.value === 'market' && S.teamPrior !== 'lastSeason') delete S.teamOverride[id]; else S.teamOverride[id] = { src: el.value, att: cur.att != null ? cur.att : 1, def: cur.def != null ? cur.def : 1 }; saveSettings(); rebuild(); const y = window.scrollY; render(); window.scrollTo(0, y); return; }
    if (el.dataset.teamatt || el.dataset.teamdef) { const id = el.dataset.teamatt || el.dataset.teamdef; S.teamOverride = S.teamOverride || {}; const o = S.teamOverride[id] || { src: 'custom', att: 1, def: 1 }; o[el.dataset.teamatt ? 'att' : 'def'] = Math.max(0.3, Math.min(3, Number(el.value) || 1)); o.src = 'custom'; S.teamOverride[id] = o; saveSettings(); rebuild(); const y = window.scrollY; render(); window.scrollTo(0, y); return; }
    if (el.dataset.wcsel != null && state.planner.wc) { state.planner.wc.sel = Number(el.dataset.wcsel); const y = window.scrollY; render(); window.scrollTo(0, y); return; }
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') closeModal();
    if (e.key === 'Enter' && e.target && e.target.id === 'tr-in') { e.preventDefault(); modalEvaluate(); }
  });

  view.innerHTML = '<div class="empty">Building projections and pricing the chip weeks…</div>';
  setTimeout(() => { expireWeekState(); rebuild(); render(); }, 30);
})();
