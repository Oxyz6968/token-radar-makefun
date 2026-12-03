// Token Launch Radar — the page. Renders window.RADAR (written by main.ts beside this page)
// into four views routed by the hash: the board (#/), a protocol's detail (#/p/<slug>), the
// live-token peer set (#/live) and the model (#/model). No network, no framework: the board is
// a table a reader can sort and filter, and every number on it is the model's own output.

'use strict';

const R = window.RADAR;
const app = document.getElementById('app');

/* ---------------- formatting ---------------- */

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function fmtUsd(n) {
  if (n === null || n === undefined) return '—';
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(1)}K`;
  return `$${n}`;
}

function fmtPct(n) {
  if (n === null || n === undefined) return '<span class="flat">n/a</span>';
  const cls = n > 0.05 ? 'pos' : n < -0.05 ? 'neg' : 'flat';
  return `<span class="${cls}">${n > 0 ? '+' : ''}${n.toFixed(1)}%</span>`;
}

function fmtAge(days) {
  if (days === null || days === undefined) return 'unknown';
  if (days >= 730) return `${(days / 365.25).toFixed(1)} yrs`;
  if (days >= 60) return `${Math.round(days / 30.4)} mo`;
  return `${days} d`;
}

const gradeClass = (g) => `grade g-${g[0].toLowerCase()}`;

/* ---------------- chrome: masthead, stats, tabs ---------------- */

function masthead(active) {
  const c = R.counts;
  const totalIv = R.rows.reduce((s, r) => s + r.implied_value_usd, 0);
  const tab = (href, label) => `<a href="${href}"${active === href ? ' class="on"' : ''}>${label}</a>`;
  return `
  <header class="masthead">
    <div class="scope" aria-hidden="true"></div>
    <div>
      <h1>Token Launch <span class="thin">Radar</span></h1>
      <p>Protocols that <b>record no token yet</b>, ranked by what a token would be worth if the market
      priced them like their live peers — and a concrete plan to farm each one. Snapshot: <b>${esc(R.as_of)}</b>,
      DefiLlama via the sealed competition input.</p>
    </div>
  </header>
  <section class="stats" aria-label="Radar summary">
    <div class="stat"><span>Protocols scanned</span><b>${c.protocols}</b></div>
    <div class="stat"><span>Record no token</span><b>${c.pre_token}</b></div>
    <div class="stat"><span>On the board</span><b>${c.board} <em>(${c.watchlist} watchlist + ${c.early} early)</em></b></div>
    <div class="stat"><span>Board implied value</span><b>${fmtUsd(totalIv)}</b></div>
    <div class="stat"><span>Peer multiple (all markets)</span><b>${R.global_multiple.toFixed(2)}&times; TVL</b></div>
  </section>
  <nav class="tabs">
    ${tab('#/', 'The board')}
    ${tab('#/live', 'Already trading')}
    ${tab('#/model', 'The model')}
  </nav>`;
}

const footer = `
  <footer>
    <b>How to read this board:</b> the rank is the model's implied value, nothing else. The farm score is a
    separate farming judgement (value, momentum, track record, size, chain reach). An implied value is a
    conditional claim — what a token would be worth if it were priced like its category's live peers today —
    never a promise that a token will exist. Model <b>${esc(R.model_version)}</b>, stated in full under The model.
  </footer>`;

/* ---------------- the board ---------------- */

function boardParams() {
  const hash = location.hash;
  const q = hash.includes('?') ? new URLSearchParams(hash.slice(hash.indexOf('?') + 1)) : new URLSearchParams();
  return {
    q: q.get('q') ?? '',
    cat: q.get('cat') ?? '',
    chain: q.get('chain') ?? '',
    grade: q.get('grade') ?? '',
    min: q.get('min') ?? '0',
    watch: q.get('watch') === '1',
    sort: q.get('sort') ?? 'rank',
  };
}

function boardHref(p) {
  const q = new URLSearchParams();
  if (p.q) q.set('q', p.q);
  if (p.cat) q.set('cat', p.cat);
  if (p.chain) q.set('chain', p.chain);
  if (p.grade) q.set('grade', p.grade);
  if (p.min !== '0') q.set('min', p.min);
  if (p.watch) q.set('watch', '1');
  if (p.sort !== 'rank') q.set('sort', p.sort);
  const s = q.toString();
  return s ? `#/?${s}` : '#/';
}

function filteredRows(p) {
  let rows = R.rows.filter((r) => {
    if (p.watch && !r.on_watchlist) return false;
    if (p.cat && (r.category ?? '') !== p.cat) return false;
    if (p.chain && !r.chains.includes(p.chain)) return false;
    if (p.grade && r.farm_grade !== p.grade) return false;
    if (r.tvl_usd < Number(p.min)) return false;
    if (p.q) {
      const hay = `${r.name} ${r.slug} ${r.category ?? ''}`.toLowerCase();
      if (!hay.includes(p.q.toLowerCase())) return false;
    }
    return true;
  });
  const by = {
    rank: (a, b) => a.rank - b.rank,
    tvl: (a, b) => b.tvl_usd - a.tvl_usd,
    growth: (a, b) => (b.change_7d ?? -Infinity) - (a.change_7d ?? -Infinity),
    age: (a, b) => (b.age_days ?? -1) - (a.age_days ?? -1),
    score: (a, b) => b.farm_score - a.farm_score || a.rank - b.rank,
  };
  rows = [...rows].sort(by[p.sort] ?? by.rank);
  return rows;
}

function boardView() {
  const p = boardParams();
  const rows = filteredRows(p);
  const cats = [...new Set(R.rows.map((r) => r.category).filter(Boolean))].sort();
  const chains = [...new Set(R.rows.flatMap((r) => r.chains))].sort();
  const opt = (v, cur, label) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(label ?? v)}</option>`;
  const trs = rows
    .map(
      (r) => `<tr data-slug="${esc(r.slug)}">
      <td class="n rank">#${r.rank}</td>
      <td class="who"><b>${esc(r.name)}${r.on_watchlist ? '<span class="tag">Watchlist</span>' : '<span class="tag early">Early</span>'}</b><span>${esc(r.category ?? 'Uncategorised')}</span></td>
      <td>${esc(r.chains.slice(0, 2).join(', '))}${r.chains.length > 2 ? ` +${r.chains.length - 2}` : ''}</td>
      <td class="n num">${fmtUsd(r.tvl_usd)}</td>
      <td class="n num">${fmtPct(r.change_7d)}</td>
      <td class="n">${fmtAge(r.age_days)}</td>
      <td class="n num">${r.peer_multiple.toFixed(2)}&times;</td>
      <td class="n iv num">${fmtUsd(r.implied_value_usd)}</td>
      <td><span class="${gradeClass(r.farm_grade)}">${esc(r.farm_grade)}</span><div class="scorebar"><i style="width:${r.farm_score}%"></i></div></td>
      <td class="n num">~$${r.farm_cost_usd} · ${r.farm_weeks} wk</td>
      <td><a class="planlink" href="#/p/${esc(r.slug)}">Farm plan →</a></td>
    </tr>`,
    )
    .join('');
  app.innerHTML = `
  ${masthead('#/')}
  <form class="controls" id="controls">
    <label>Search<input type="search" name="q" value="${esc(p.q)}" placeholder="Name, slug, category"></label>
    <label>Category<select name="cat">${opt('', p.cat, 'All categories')}${cats.map((c) => opt(c, p.cat)).join('')}</select></label>
    <label>Chain<select name="chain">${opt('', p.chain, 'All chains')}${chains.map((c) => opt(c, p.chain)).join('')}</select></label>
    <label>Grade<select name="grade">${opt('', p.grade, 'All grades')}${['A+', 'A', 'B+', 'B', 'C+', 'C', 'D'].map((g) => opt(g, p.grade)).join('')}</select></label>
    <label>Min TVL<select name="min">${[['0', 'Any size'], ['10000000', '$10M+'], ['50000000', '$50M+'], ['250000000', '$250M+'], ['1000000000', '$1B+']].map(([v, l]) => opt(v, p.min, l)).join('')}</select></label>
    <label>Sort by<select name="sort">${[['rank', 'Implied value'], ['tvl', 'TVL'], ['growth', '7d growth'], ['age', 'Track record'], ['score', 'Farm score']].map(([v, l]) => opt(v, p.sort, l)).join('')}</select></label>
    <label class="check"><input type="checkbox" name="watch"${p.watch ? ' checked' : ''}> Watchlist only</label>
  </form>
  <p class="count">Showing <b>${rows.length}</b> of ${R.rows.length} ranked protocols — click any row for its detail and farm plan.</p>
  <div class="boardwrap"><table class="board">
    <thead><tr>
      <th class="n">Rank</th><th>Protocol</th><th>Chains</th><th class="n">TVL</th><th class="n">7d</th>
      <th class="n">Pre-token for</th><th class="n">Peer &times;</th><th class="n">Implied value</th><th>Farm score</th>
      <th class="n">Plan cost</th><th></th>
    </tr></thead>
    <tbody>${trs || '<tr><td colspan="11" class="empty">No protocol matches those filters. Loosen one and sweep again.</td></tr>'}</tbody>
  </table></div>
  ${footer}`;
  const form = document.getElementById('controls');
  form.addEventListener('change', () => {
    const f = new FormData(form);
    location.hash = boardHref({
      q: String(f.get('q') ?? '').trim(),
      cat: String(f.get('cat') ?? ''),
      chain: String(f.get('chain') ?? ''),
      grade: String(f.get('grade') ?? ''),
      min: String(f.get('min') ?? '0'),
      watch: f.get('watch') === 'on',
      sort: String(f.get('sort') ?? 'rank'),
    });
  });
  form.addEventListener('submit', (e) => e.preventDefault());
  app.querySelectorAll('tbody tr[data-slug]').forEach((tr) => {
    tr.addEventListener('click', (e) => {
      if (e.target.closest('a')) return;
      location.hash = `#/p/${tr.dataset.slug}`;
    });
  });
  app.setAttribute('aria-busy', 'false');
}

/* ---------------- detail ---------------- */

function detailView(slug) {
  const r = R.rows.find((x) => x.slug === slug);
  if (!r) {
    app.innerHTML = `${masthead('#/')}<p class="empty">That protocol is not on the board. <a class="back" href="#/">Back to the board</a></p>`;
    return;
  }
  const steps = r.farm_steps.map((s) => `<li>${esc(s)}</li>`).join('');
  app.innerHTML = `
  ${masthead('#/')}
  <a class="back" href="#/">← Back to the board</a>
  <div class="detail-head">
    <span class="rankbadge">Rank #${r.rank}</span>
    <h2>${esc(r.name)}</h2>
    ${r.on_watchlist ? '<span class="tag">Watchlist</span>' : '<span class="tag early">Early — below the $50M floor</span>'}
    <p class="sub">${esc(r.category ?? 'Uncategorised')} · records no token in the snapshot · tracked by DefiLlama since ${esc(r.listed_at ?? 'an unrecorded date')}</p>
  </div>
  <section class="grid">
    <div class="cell"><span>Implied value</span><b class="num" style="color:var(--gold)">${fmtUsd(r.implied_value_usd)}</b></div>
    <div class="cell"><span>TVL</span><b class="num">${fmtUsd(r.tvl_usd)}</b></div>
    <div class="cell"><span>7-day TVL change</span><b class="num">${fmtPct(r.change_7d)}</b></div>
    <div class="cell"><span>Pre-token for</span><b>${fmtAge(r.age_days)}</b></div>
    <div class="cell"><span>Farm score</span><b><span class="${gradeClass(r.farm_grade)}">${esc(r.farm_grade)}</span> <span class="num">${r.farm_score}/100</span></b></div>
    <div class="cell"><span>Chains</span><b style="font-size:14.5px">${esc(r.chains.join(', ') || '—')}</b></div>
  </section>
  <section class="panel">
    <h3>How this implied value is built</h3>
    <table class="factors">
      <tr><th>Factor</th><th>What it is</th><th class="n">Value</th></tr>
      <tr><td>TVL</td><td>The protocol's own locked value in the snapshot</td><td class="n num">${fmtUsd(r.tvl_usd)}</td></tr>
      <tr><td>Peer multiple</td><td>Median market cap / TVL of ${esc(r.category ?? 'its category')}'s live-token protocols (${r.peer_count} peers), shrunk toward the all-market median</td><td class="n num">&times; ${r.peer_multiple.toFixed(2)}</td></tr>
      <tr><td>Growth factor</td><td>Its 7-day TVL change, clamped to [-50%, +100%] and weighted 0.6</td><td class="n num">&times; ${r.growth_factor.toFixed(2)}</td></tr>
      <tr><td>Maturity factor</td><td>How long it has run with no token, against a 3-year yardstick</td><td class="n num">&times; ${r.maturity_factor.toFixed(2)}</td></tr>
      <tr class="total"><td colspan="2">Implied value if a token were priced like its peers today</td><td class="n iv num">${fmtUsd(r.implied_value_usd)}</td></tr>
    </table>
  </section>
  <section class="panel">
    <h3>The farm plan</h3>
    <div class="chips">
      <span class="chip">Out-of-pocket <b>~$${r.farm_cost_usd}</b> (gas and fees)</span>
      <span class="chip">Runs <b>${r.farm_weeks} weeks</b></span>
      <span class="chip">Capital works inside the steps — it is not spent</span>
    </div>
    <ol class="steps">${steps}</ol>
    <p class="risk"><b>Standing risk:</b> ${esc(r.risk)}</p>
  </section>
  ${footer}`;
  app.setAttribute('aria-busy', 'false');
  window.scrollTo(0, 0);
}

/* ---------------- live tokens ---------------- */

function liveView() {
  const trs = R.live
    .map(
      (p, i) => `<tr>
      <td class="n rank">${i + 1}</td>
      <td class="who"><b>${esc(p.name)}${p.symbol ? ` <span style="color:var(--dim)">${esc(p.symbol)}</span>` : ''}</b><span>${esc(p.category ?? 'Uncategorised')}</span></td>
      <td class="n num">${fmtUsd(p.tvl_usd)}</td>
      <td class="n num">${fmtUsd(p.mcap_usd)}</td>
      <td class="n num">${p.ratio === null ? '—' : `${p.ratio.toFixed(2)}&times;`}</td>
      <td class="n num">${fmtPct(p.change_7d)}</td>
    </tr>`,
    )
    .join('');
  app.innerHTML = `
  ${masthead('#/live')}
  <p class="count">These protocols' tokens <b>already trade</b>, so the board never ranks them — the market has
  already given its answer. They are shown for one reason: their market cap / TVL ratios are the peer
  evidence the model prices the pre-token board with. The largest ${R.live.length} by market cap:</p>
  <div class="boardwrap"><table class="board" style="min-width:760px">
    <thead><tr><th class="n">#</th><th>Protocol</th><th class="n">TVL</th><th class="n">Market cap</th><th class="n">Cap / TVL</th><th class="n">7d</th></tr></thead>
    <tbody>${trs}</tbody>
  </table></div>
  ${footer}`;
  app.setAttribute('aria-busy', 'false');
}

/* ---------------- the model ---------------- */

function modelView() {
  const m = R.model;
  const cats = R.categories
    .map((c) => `<tr><td>${esc(c.category)}</td><td class="n num">${c.peers}</td><td class="n num">${c.raw_median.toFixed(2)}&times;</td><td class="n num"><b>${c.multiple.toFixed(2)}&times;</b></td></tr>`)
    .join('');
  app.innerHTML = `
  ${masthead('#/model')}
  <section class="panel">
    <h3>What the radar claims — and what it does not</h3>
    <p>An implied value here is a <b>conditional</b> claim: if this protocol issued a token today and the market
    priced it the way it prices comparable protocols whose tokens already trade, this is what that token would
    be worth. It is <b>not</b> a prediction that a token will be issued, or when. Every figure comes from the
    sealed snapshot's own fields — TVL, 7-day TVL change, the day DefiLlama began tracking the protocol, and
    the market caps of live-token protocols. No protocol name is special-cased anywhere in the model.</p>
    <div class="formula">implied = TVL &times; peer multiple(category) &times; growth factor &times; maturity factor</div>
    <p><b>Peer multiple.</b> For each category, the median market cap / TVL across its live-token protocols
    (TVL at least $1M; exchange tokens excluded — an exchange token prices an exchange, not a protocol).
    The median is shrunk toward the all-market median of <b>${R.global_multiple.toFixed(2)}&times;</b> by the
    category's peer count, (n &times; category + ${m.shrink_k} &times; global) / (n + ${m.shrink_k}), and clamped
    to [${m.multiple_min}&times;, ${m.multiple_max}&times;] — so a category priced by one wild peer cannot
    dominate the board, and the dashboard shows each category's peer count beside its multiple.</p>
    <p><b>Growth factor.</b> 1 + clamp(7-day change, ${m.growth_floor_pct}%, +${m.growth_cap_pct}%) &times; ${m.growth_weight}.
    A hot week lifts a value; it never makes one. <b>Maturity factor.</b> ${m.maturity_base} +
    ${m.maturity_span} &times; min(age, ${m.maturity_days} days) / ${m.maturity_days}: a protocol that has held
    real TVL for years with no token has proved something a three-week-old one has not. An unrecorded listing
    date is treated as ${m.unknown_age_days} days.</p>
    <p><b>Who is on the board.</b> Every protocol on the snapshot's watchlist, without exception — that is the
    floor. Below it, the radar adds every other protocol that records no token and is not a wrapped, staked,
    bridged or exchange product of a token that already trades (the watchlist's own exclusions, applied at
    every size): those are the early rows. Protocols whose token already trades are never ranked; they are
    the peer set, shown under Already trading at the market's own prices.</p>
    <p><b>The farm score</b> (0–100, graded A+ to D) is a separate farming judgement: implied value 35,
    7-day momentum 20, pre-token track record 20, size 15, chain reach 10. It never changes the rank.</p>
  </section>
  <section class="panel">
    <h3>The peer multiples this snapshot produced</h3>
    <table class="cats">
      <thead><tr><th>Category</th><th class="n">Live peers</th><th class="n">Raw median</th><th class="n">Multiple used</th></tr></thead>
      <tbody>${cats}</tbody>
    </table>
  </section>
  ${footer}`;
  app.setAttribute('aria-busy', 'false');
}

/* ---------------- router ---------------- */

function route() {
  const hash = location.hash || '#/';
  if (hash.startsWith('#/p/')) return detailView(decodeURIComponent(hash.slice(4).split('?')[0]));
  if (hash.startsWith('#/live')) return liveView();
  if (hash.startsWith('#/model')) return modelView();
  return boardView();
}

window.addEventListener('hashchange', route);
route();
