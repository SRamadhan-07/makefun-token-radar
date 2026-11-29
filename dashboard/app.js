// SONAR-4 dashboard — dense board over window.RADAR (data.js, written by
// main.ts next to this page). No framework, no fetch, no network: every
// number below was computed by the program at build time (meta) or is
// re-counted from its rows on this page. Nothing is typed in by hand.
(function () {
  var D = window.RADAR, rows = D.rows, meta = D.meta;
  var V = meta.validation || { stages: [], range: {}, walk_forward: null };
  var state = { filter: 'all', q: '', cat: '', chain: '', key: 'rank', dir: 1 };
  var $ = function (id) { return document.getElementById(id); };

  // ---------- small helpers ----------
  function money(n) {
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(0) + 'K';
    return '$' + Math.round(n);
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function medianOf(nums) {
    var s = nums.slice().sort(function (a, b) { return a - b; });
    var m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }
  function ageText(days) {
    if (!days) return '—';
    if (days < 365) return days + ' d';
    return (days / 365.25).toFixed(1) + ' yr';
  }
  function stage(id) {
    for (var i = 0; i < V.stages.length; i++) if (V.stages[i].id === id) return V.stages[i];
    return null;
  }

  // ---------- stat tiles ----------
  function tiles() {
    var full = stage('maturity'), wf = V.walk_forward;
    var kept = 0;
    V.stages.forEach(function (s) { if (s.kept) kept++; });
    var live = 0;
    rows.forEach(function (r) {
      if (r.farm.status === 'points-live' || r.farm.status === 'cash-rewards') live++;
    });
    var cells = [
      ['Held-out miss, full waterfall', full ? full.median_pct + '%' : '—',
        'median leave-one-out error over ' + V.peers + ' tokenised peers'],
      ['Walk-forward miss', wf ? wf.median_pct + '%' : '—',
        wf ? 'multiples fitted on ' + wf.train + ' earlier-listed peers, tested on ' + wf.test + ' later-listed' : 'not enough dated peers'],
      ['Range honesty', V.range.inside_pct + '%',
        'of held-out true caps inside the printed p25–p75 range'],
      ['Factors that earn their place', kept + ' of 3',
        'waterfall additions that lower the held-out median miss'],
      ['Live farms on the board', live + ' of ' + meta.rows,
        'rows with a documented live points or cash programme'],
      ['Watchlist ranked', meta.integrity.watchlist_covered + ' / ' + meta.integrity.watchlist_total,
        'every house watchlist protocol carries a rank'],
    ];
    $('tiles').innerHTML = cells.map(function (c) {
      return '<div class="tile"><div class="k">' + esc(c[0]) + '</div><div class="v">' +
        esc(c[1]) + '</div><div class="s">' + esc(c[2]) + '</div></div>';
    }).join('');
    $('formula').innerHTML = '<b>Implied value</b> = TVL × category multiple × 7-day growth factor ' +
      '× maturity factor × 0.85 launch discount. Every multiple is fitted on this snapshot and ' +
      'tested held-out below, before any row asks to be believed.';
  }

  // ---------- protocol accounting + integrity checks ----------
  var ACCT_COL = {
    'ranked-watchlist': '#0b7285', 'ranked-floor': '#3aa3b5', 'ranked-below': '#9fd3dc',
    'out-category': '#d9a441', 'out-version': '#c9cedb', 'out-name': '#b9c2d4',
    'out-exchange': '#aeb8cc', 'token-peer': '#5d6d84', 'token-nocap': '#c3cad6',
  };
  function accounting() {
    var acc = meta.accounting || [];
    var total = acc.reduce(function (s, g) { return s + g.n; }, 0);
    var bar = acc.filter(function (g) { return g.n > 0; }).map(function (g) {
      return '<div style="width:' + (100 * g.n / total) + '%;background:' + ACCT_COL[g.id] +
        '" title="' + esc(g.label) + ': ' + g.n + '"></div>';
    }).join('');
    var leg = acc.map(function (g) {
      return '<span><span class="dot" style="background:' + ACCT_COL[g.id] + '"></span>' +
        esc(g.label) + ' <b>' + g.n + '</b></span>';
    }).join('');
    var g = meta.integrity || {};
    var impliedTotal = rows.reduce(function (s, r) { return s + r.implied_value_usd; }, 0);
    var checks = [
      'accounting covers ' + total + ' of ' + meta.scanned + ' protocols',
      'ranks 1–' + meta.rows + (g.ranks_contiguous ? ' contiguous' : ' BROKEN'),
      'implied values ' + (g.implied_non_increasing ? 'non-increasing' : 'NOT MONOTONIC'),
      'farm-step violations: ' + g.farm_step_violations,
      'watchlist ' + g.watchlist_covered + ' of ' + g.watchlist_total + ' ranked',
      'Σ implied ' + money(impliedTotal) + ' over ' + meta.rows + ' rows, re-summed on this page',
    ];
    $('accounting').innerHTML = '<h3>Protocol accounting <span>all ' + meta.scanned +
      ' snapshot protocols in exactly one group</span></h3><div class="acctbar">' + bar +
      '</div><div class="acctleg">' + leg + '</div><div class="checks">' +
      checks.map(function (t) { return '<span class="ok">' + esc(t) + '</span>'; }).join('') + '</div>';
  }

  // ---------- out-of-sample evidence ----------
  function evidence2() {
    var rowsHtml = V.stages.map(function (s) {
      var verdict = s.kept === null ? '<span class="base">baseline</span>'
        : s.kept ? '<span class="kept">kept</span>' : '<span class="nohelp">no help</span>';
      return '<tr><td>' + esc(s.label) + '</td><td class="num">' + s.median_pct + '%</td>' +
        '<td class="num">' + s.mean_pct + '%</td><td>' + verdict + '</td></tr>';
    }).join('');
    var reading = V.stages.slice(1).map(function (s, i) {
      var prev = V.stages[i];
      return esc(s.label.replace(/^\+ /, '')) + ' moves the median miss ' + prev.median_pct +
        '% → ' + s.median_pct + '%';
    }).join('; ');
    var wf = V.walk_forward;
    var wfHtml = wf ?
      '<table><tbody>' +
      '<tr><td>Fitted on</td><td class="num">' + wf.train + ' peers listed before ' + esc(wf.split_date) + '</td></tr>' +
      '<tr><td>Tested on</td><td class="num">' + wf.test + ' later-listed peers</td></tr>' +
      '<tr><td>Median miss</td><td class="num">' + wf.median_pct + '%</td></tr>' +
      '<tr><td>Mean miss</td><td class="num">' + wf.mean_pct + '%</td></tr>' +
      '<tr><td>Global fallback</td><td class="num">' + wf.global_fallback + ' of ' + wf.test + ' (category unseen in the fitted half)</td></tr>' +
      '</tbody></table>' +
      '<p class="note">Multiples are fitted on the earlier-listed half only. Growth and maturity ' +
      'are snapshot-date features, so this tests whether the multiples travel across listing ' +
      'eras — it is not a point-in-time backtest, and it is not labelled as one.</p>'
      : '<p class="note">Too few dated peers in this snapshot to split honestly.</p>';
    var rangeHtml =
      '<table><tbody>' +
      '<tr><td>True cap inside the printed range</td><td class="num">' + V.range.inside_pct + '%</td></tr>' +
      '<tr><td>True cap within ×3 of the point value</td><td class="num">' + V.range.within_3x_pct + '%</td></tr>' +
      '<tr><td>Held-out cases</td><td class="num">' + V.range.cases + ' peers</td></tr>' +
      '</tbody></table>' +
      '<p class="note">Ranges are the category\'s p25–p75 multiples run through the same ' +
      'waterfall, leave-one-out. A range that contains the truth only about four times in ten ' +
      'is a prior, not a promise — size accordingly.</p>' +
      '<p class="note">No token-odds column exists on this page: the snapshot holds no launch ' +
      'outcomes to fit a probability against, so none is printed.</p>';
    $('evidence2').innerHTML = '<h3>Out-of-sample evidence <span>a factor is kept in the story ' +
      'only if it lowers the held-out miss</span></h3><div class="evcols">' +
      '<div><h4>Value model — factors added in order, leave-one-out</h4>' +
      '<table><thead><tr><th>Factor</th><th class="num">Median</th><th class="num">Mean</th><th>Verdict</th></tr></thead>' +
      '<tbody>' + rowsHtml + '</tbody></table>' +
      '<p class="note">Reading it: ' + reading + '. The waterfall keeps its factors because the ' +
      'board prices momentum and survival, not only a multiple — this table is the cost of that ' +
      'choice, printed rather than hidden.</p></div>' +
      '<div><h4>Walk-forward, by listing date</h4>' + wfHtml + '</div>' +
      '<div><h4>Is the printed range honest?</h4>' + rangeHtml + '</div></div>';
  }

  // ---------- filters, selects, export ----------
  var FILTERS = [
    ['all', 'All'], ['watchlist', 'Watchlist'], ['early', 'Early'],
    ['researched', 'Researched'], ['points-live', 'Points live'],
    ['yield-only', 'Yield only'], ['no-retail-farm', 'No retail farm'],
    ['already-trading', 'Already trading'], ['safety', 'Safety flags'],
  ];
  function passes(r, f) {
    if (f === 'all') return true;
    if (f === 'watchlist') return r.watchlist;
    if (f === 'early') return !r.watchlist;
    if (f === 'researched') return r.farm.source === 'researched';
    if (f === 'safety') return !!r.farm.safety;
    return r.farm.status === f;
  }
  function buildFilters() {
    $('filters').innerHTML = FILTERS.map(function (f) {
      var n = 0;
      rows.forEach(function (r) { if (passes(r, f[0])) n++; });
      return '<button data-f="' + f[0] + '"' + (state.filter === f[0] ? ' class="on"' : '') +
        '>' + f[1] + ' <b>' + n + '</b></button>';
    }).join('');
    Array.prototype.forEach.call($('filters').children, function (b) {
      b.onclick = function () { state.filter = b.getAttribute('data-f'); buildFilters(); render(); };
    });
  }
  function buildSelects() {
    var cats = {}, chains = {};
    rows.forEach(function (r) {
      cats[r.category || '—'] = 1;
      r.chains.forEach(function (c) { chains[c] = 1; });
    });
    $('catsel').innerHTML = '<option value="">All categories</option>' +
      Object.keys(cats).sort().map(function (c) {
        return '<option' + (state.cat === c ? ' selected' : '') + '>' + esc(c) + '</option>';
      }).join('');
    $('chainsel').innerHTML = '<option value="">All chains</option>' +
      Object.keys(chains).sort().map(function (c) {
        return '<option' + (state.chain === c ? ' selected' : '') + '>' + esc(c) + '</option>';
      }).join('');
    $('catsel').onchange = function () { state.cat = $('catsel').value; render(); };
    $('chainsel').onchange = function () { state.chain = $('chainsel').value; render(); };
  }
  function download(name, text, type) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: type }));
    a.download = name;
    a.click();
    URL.revokeObjectURL(a.href);
  }
  function exportCsv() {
    var head = 'rank,name,category,chains,tvl_usd,change_7d,days_tokenless,implied_value_usd,implied_low_usd,implied_high_usd,confidence,farm_status,farm_total_cost\n';
    var body = visible().map(function (r) {
      return [r.rank, r.name, r.category || '', r.chains.join('|'), r.tvl_usd,
        r.change_7d == null ? '' : r.change_7d, r.model.days_listed, r.implied_value_usd,
        r.implied_low_usd, r.implied_high_usd, r.confidence, r.farm.status, r.farm.total_cost]
        .map(function (x) { return '"' + String(x).replace(/"/g, '""') + '"'; }).join(',');
    }).join('\n');
    download('sonar4-board.csv', head + body + '\n', 'text/csv');
  }

  // ---------- board ----------
  function sortVal(r, k) {
    return k === 'age' ? r.model.days_listed : r[k];
  }
  function visible() {
    var q = state.q.toLowerCase();
    var out = rows.filter(function (r) {
      return passes(r, state.filter) &&
        (!state.cat || (r.category || '—') === state.cat) &&
        (!state.chain || r.chains.indexOf(state.chain) >= 0) &&
        (!q || r.name.toLowerCase().indexOf(q) >= 0 || r.slug.indexOf(q) >= 0 ||
          (r.category || '').toLowerCase().indexOf(q) >= 0);
    });
    var k = state.key, d = state.dir;
    out.sort(function (a, b) {
      var x = sortVal(a, k), y = sortVal(b, k);
      if (x == null) return 1; if (y == null) return -1;
      return (typeof x === 'string' ? (x < y ? -1 : x > y ? 1 : 0) : x - y) * d;
    });
    return out;
  }
  function farmCell(r) {
    var f = r.farm;
    var badge = '<span class="badge ' + f.status + (f.safety ? ' safety' : '') + '">' + f.status + '</span>';
    var cost = '<span class="farmcost" title="' + esc(f.total_cost) + ' · ' + esc(f.total_time) + '">' +
      esc(f.total_cost) + '</span>';
    return badge + cost;
  }
  function markSort() {
    Array.prototype.forEach.call(document.querySelectorAll('#board th'), function (th) {
      var base = th.getAttribute('data-label') || th.textContent.replace(/ [▲▼]$/, '');
      th.setAttribute('data-label', base);
      if (th.getAttribute('data-k')) {
        th.textContent = base + (th.getAttribute('data-k') === state.key ? (state.dir === 1 ? ' ▲' : ' ▼') : '');
      }
    });
  }
  function render() {
    var out = visible();
    markSort();
    var implied = out.reduce(function (s, r) { return s + r.implied_value_usd; }, 0);
    $('count').textContent = out.length + ' of ' + rows.length + ' rows · ' + money(implied) + ' implied';
    $('rows').innerHTML = out.map(function (r) {
      var g = r.change_7d == null ? '—' : (r.change_7d >= 0 ? '+' : '') + r.change_7d.toFixed(1) + '%';
      var gcls = r.change_7d == null ? ' class="num"' : (r.change_7d >= 0 ? ' class="num pos"' : ' class="num neg"');
      var sub = esc(r.category || '—') + ' · ' + esc(r.chains[0] || '') +
        (r.chains.length > 1 ? ' +' + (r.chains.length - 1) : '');
      return '<tr data-slug="' + r.slug + '"><td>' + r.rank + '</td><td><span class="pname">' +
        esc(r.name) + '</span>' +
        (r.watchlist ? ' <span class="wl">WATCHLIST</span>' : '') +
        (r.token_status === 'already-trading' ? ' <span class="wl">TOKEN TRADES</span>' : '') +
        '<span class="psub">' + sub + '</span></td><td class="num">' + money(r.tvl_usd) +
        '</td><td' + gcls + '>' + g + '</td><td class="num">' + ageText(r.model.days_listed) +
        '</td><td class="num"><b>' + money(r.implied_value_usd) + '</b></td>' +
        '<td class="num range">' + money(r.implied_low_usd) + '–' + money(r.implied_high_usd) + '</td>' +
        '<td class="conf ' + r.confidence + '">' + r.confidence + '</td><td>' + farmCell(r) + '</td></tr>';
    }).join('');
    Array.prototype.forEach.call($('rows').children, function (tr) {
      tr.onclick = function () { showDetail(tr.getAttribute('data-slug')); };
    });
  }

  // ---------- detail ----------
  function showDetail(slug) {
    var r = null;
    rows.forEach(function (x) { if (x.slug === slug) r = x; });
    if (!r) return;
    var m = r.model, f = r.farm;
    var water = '<div class="water">' +
      '<span class="step">TVL ' + money(r.tvl_usd) + '</span><span class="op">×</span>' +
      '<span class="step">multiple ' + m.multiple.toFixed(3) + ' (peers ' + m.peers + ')</span><span class="op">×</span>' +
      '<span class="step">growth ' + m.growth_factor.toFixed(3) + '</span><span class="op">×</span>' +
      '<span class="step">maturity ' + m.maturity_factor.toFixed(3) + ' (' + m.days_listed + 'd tokenless)</span><span class="op">×</span>' +
      '<span class="step">discount 0.85</span><span class="op">=</span>' +
      '<span class="step final">' + money(r.implied_value_usd) + '</span></div>';
    var tiles = '<div class="costtiles">' +
      '<div class="tile"><div class="k">Sensible capital</div><div class="v">' + esc(f.capital) + '</div></div>' +
      '<div class="tile"><div class="k">Total cost</div><div class="v">' + esc(f.total_cost) + '</div></div>' +
      '<div class="tile"><div class="k">Total time</div><div class="v">' + esc(f.total_time) + '</div></div></div>';
    var prov = '<p><span class="tag">snapshot</span>TVL, 7d change, listed_at, category ' +
      '<span class="tag">derived</span>multiple, factors, range, confidence ' +
      '<span class="tag">' + (f.source === 'researched' ? 'researched' : 'template') + '</span>farm plan</p>';
    var alert = f.safety ? '<p class="alert">SAFETY FLAG — read the verdict and risks before any deposit.</p>' : '';
    var risks = f.risks.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('');
    var steps = r.farm_steps.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('');
    $('detail').innerHTML =
      '<button class="back" id="back">← Board</button>' +
      '<h2>#' + r.rank + ' ' + esc(r.name) + '</h2>' +
      '<div>' + esc(r.category || 'Uncategorised') + ' · ' + esc(r.chains.join(', ')) +
      ' · token status: ' + r.token_status + ' · no-token age ' + ageText(m.days_listed) +
      ' · confidence <span class="conf ' + r.confidence + '">' + r.confidence + '</span></div>' +
      water + prov + alert +
      '<p>Value range (category p25–p75 multiples): ' + money(r.implied_low_usd) + ' – ' + money(r.implied_high_usd) + '</p>' +
      '<div class="cols"><div><h3>Farm plan — ' + f.status + (f.source === 'template' ? ' (template plan)' : '') + '</h3>' +
      '<p>' + esc(f.verdict) + '</p>' + tiles +
      '<p><b>Venue:</b> ' + esc(f.venue) + '</p>' +
      '<ol class="steps">' + steps + '</ol></div>' +
      '<div><h3>Risks</h3><ul class="risks">' + risks + '</ul></div></div>';
    $('detail').hidden = false;
    $('boardwrap').hidden = true;
    $('back').onclick = function () { $('detail').hidden = true; $('boardwrap').hidden = false; };
    window.scrollTo(0, 0);
  }

  // ---------- bottom evidence panel (board composition) ----------
  function evidencePanel() {
    var conf = { A: 0, B: 0, C: 0, D: 0 };
    var widths = [];
    rows.forEach(function (r) {
      conf[r.confidence] = (conf[r.confidence] || 0) + 1;
      if (r.implied_low_usd > 0) widths.push(r.implied_high_usd / r.implied_low_usd);
    });
    var ev = meta.evidence || {};
    var full = stage('maturity'), cat = stage('category');
    var cells = [
      [full ? full.median_pct + '%' : '—', 'median held-out miss of the full board waterfall, ' + V.peers + ' peers'],
      [cat ? cat.median_pct + '%' : '—', 'the same test on the category multiple alone — the figure earlier SONAR versions published'],
      ['×' + medianOf(widths).toFixed(1), 'median width of a row\'s value range (p75 ÷ p25)'],
      [meta.researched_rows + ' / ' + ev.template_rows, 'hand-researched farm plans / labelled templates'],
      [ev.safety_flagged_rows + ' flagged', 'rows carrying a safety flag; ' + ev.already_trading_rows + ' proven already-trading'],
      ['C ' + conf.C + ' · D ' + conf.D, 'confidence grades on this board (A ' + conf.A + ' · B ' + conf.B + ')'],
    ];
    $('evidence').innerHTML = '<h2>Evidence — how this board is composed</h2>' +
      '<p>The top of this page grades the model on protocols whose answer is already known. ' +
      'This panel grades the board itself: where its rows came from, how wide their ranges run, ' +
      'and how much of it is hand research rather than template. A median held-out error near ' +
      '100% means a TVL multiple is a rough prior, not an oracle — which is why every row ' +
      'carries a range and a confidence grade instead of one confident number.</p>' +
      '<div class="evgrid">' + cells.map(function (c) {
        return '<div class="cell"><div class="big">' + esc(c[0]) + '</div><div class="lbl">' + esc(c[1]) + '</div></div>';
      }).join('') + '</div>';
  }

  // ---------- model panel ----------
  function modelPanel() {
    var cats = meta.categories.map(function (c) {
      return '<tr><td>' + esc(c.category) + '</td><td class="num">' + c.peers +
        '</td><td class="num">' + c.multiple.toFixed(3) + '</td><td class="num">' +
        c.multiple_low.toFixed(3) + '–' + c.multiple_high.toFixed(3) + '</td></tr>';
    }).join('');
    $('model').innerHTML = '<h2>The SONAR-4 model</h2>' +
      '<p>Prices come from the snapshot and nowhere else. A protocol that already has a token is a ' +
      'market observation: its market cap divided by its TVL says what a dollar of TVL trades for in ' +
      'its category. Those ratios are winsorised at the snapshot\'s own 90th percentile, and each ' +
      'category\'s median is pulled toward the global median (' + meta.global_multiple.toFixed(3) +
      ') in log space with 5 pseudo-peers of weight, so a thin category borrows the crowd\'s strength ' +
      'instead of faking precision. A tokenless protocol is priced down a waterfall: TVL × category ' +
      'multiple × a damped 7-day growth factor × a slow log maturity factor for time survived with ' +
      'no token recorded × a flat 0.85 launch discount. Rerun the waterfall with the category\'s p25 ' +
      'and p75 multiples and you get the range printed beside every value; grade the row by its ' +
      'category\'s peer count and dispersion and you get the confidence letter. The evidence section ' +
      'at the top of this page takes that waterfall apart factor by factor on held-out peers — ' +
      'read it before the board.</p>' +
      '<p><b>Who is on the board:</b> ' + meta.scanned + ' protocols scanned, ' + meta.records_no_token +
      ' with no token recorded, ' + meta.rows + ' ranked after the launch-eligibility rule removes ' +
      'wrapped, staked, bridged and exchange records of tokens that already trade — the Bridge, ' +
      'Canonical Bridge, Liquid Staking, Liquid Restaking, Restaked BTC and CEX categories, names ' +
      'ending in a version marker, names carrying a whole word wrapped, staked or staking, and names ' +
      'beginning with an exchange\'s name. The accounting bar at the top counts each group.</p>' +
      '<table><thead><tr><th>Category</th><th class="num">Peers</th><th class="num">Multiple</th>' +
      '<th class="num">p25–p75</th></tr></thead><tbody>' + cats + '</tbody></table>';
  }

  // ---------- wiring ----------
  $('headmeta').textContent = 'DefiLlama snapshot ' + meta.as_of + ' · model SONAR-4, refitted in this run · ' +
    meta.rows + ' eligible & ranked · ' + meta.researched_rows + ' hand-researched farm plans';
  $('q').oninput = function () { state.q = $('q').value; render(); };
  document.addEventListener('keydown', function (e) {
    if (e.key === '/' && document.activeElement !== $('q')) { e.preventDefault(); $('q').focus(); }
  });
  $('reset').onclick = function () {
    state = { filter: 'all', q: '', cat: '', chain: '', key: 'rank', dir: 1 };
    $('q').value = ''; buildFilters(); buildSelects(); render();
  };
  $('csv').onclick = exportCsv;
  $('json').onclick = function () {
    download('sonar4-board.json', JSON.stringify(visible(), null, 1) + '\n', 'application/json');
  };
  Array.prototype.forEach.call(document.querySelectorAll('#board th'), function (th) {
    th.onclick = function () {
      var k = th.getAttribute('data-k');
      if (!k) return;
      if (state.key === k) state.dir = -state.dir;
      else { state.key = k; state.dir = k === 'name' ? 1 : -1; }
      if (k === 'rank') state.dir = 1;
      render();
    };
  });
  tiles();
  accounting();
  evidence2();
  buildFilters();
  buildSelects();
  render();
  evidencePanel();
  modelPanel();
})();
