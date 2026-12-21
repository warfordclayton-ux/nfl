// Weekly report card rebuild for the TD Board.
// Rebuilds each finished week's pregame TD odds using only the data that existed before that week,
// grades them against what happened, and writes ../../report-card.json (read by Insights > Report card).
// Run: cd tools/report-card && npm install && node rebuild.js            (free public nflverse data, no keys)
const fs = require('fs'), path = require('path'), { JSDOM, VirtualConsole } = require('jsdom');
const ROOT = path.resolve(__dirname, '../..'), OUT = path.join(ROOT, 'report-card.json');
const NFV = 'https://github.com/nflverse/nflverse-data/releases/download';
const now = new Date(), SEASON = String(now.getUTCFullYear() - (now.getUTCMonth() < 2 ? 1 : 0));
const URLS = {
  stats: NFV + '/stats_player/stats_player_week_' + SEASON + '.csv',
  prev: NFV + '/stats_player/stats_player_week_' + (SEASON - 1) + '.csv',
  sched: NFV + '/schedules/games.csv',
  inj: NFV + '/injuries/injuries_' + SEASON + '.csv',
  rw: NFV + '/weekly_rosters/roster_weekly_' + SEASON + '.csv',
  ep: 'https://github.com/ffverse/ffopportunity/releases/download/latest-data/ep_weekly_' + SEASON + '.csv'
};
async function get(u, optional) {
  let r;
  for (let i = 0; i < 3; i++) { try { r = await fetch(u, { redirect: 'follow', signal: AbortSignal.timeout(120000) }); break; } catch (e) { if (i === 2) throw e; } }
  if (!r.ok) { if (optional) return ''; throw Error('download failed ' + r.status + ' ' + u); }
  return r.text();
}
(async () => {
  const raw = {};
  for (const [k, u] of Object.entries(URLS)) { raw[k] = await get(u, k === 'ep' || k === 'inj'); console.log('downloaded', k, raw[k].length); }
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const b0 = html.indexOf('<script id="builder"'), b1 = html.indexOf('>', b0) + 1, b2 = html.indexOf('self.onmessage', b1);
  const BUILD = new Function(html.slice(b1, b2) + '; return BUILD;')();
  const tab = {}; for (const f in raw) { const r = raw[f] ? BUILD.parseCSV(raw[f]) : [[]]; tab[f] = { h: r[0], rows: r.slice(1) }; }
  const idx = (f, c) => tab[f].h.indexOf(c);
  const csv = (h, rows) => [h, ...rows].map(r => r.map(v => /[",\n]/.test(v) ? '"' + String(v).replace(/"/g, '""') + '"' : v).join(',')).join('\n');
  const filt = (f, pred) => raw[f] ? csv(tab[f].h, tab[f].rows.filter(pred)) : '';
  const S = idx('sched', 'season'), W = idx('sched', 'week'), H = idx('sched', 'home_score'), A = idx('sched', 'away_score'), G = idx('sched', 'gameday'), T = idx('sched', 'game_type');
  const reg = tab.sched.rows.filter(r => r[S] === SEASON && r[T] === 'REG');
  // finished weeks: every game has a score and the weekly stats file has that week
  const statWeeks = new Set(tab.stats.rows.filter(r => r[idx('stats', 'season')] === SEASON).map(r => +r[idx('stats', 'week')]));
  const weeks = [...new Set(reg.map(r => +r[W]))].sort((a, b) => a - b).filter(w => w >= 2 && statWeeks.has(w) && reg.filter(r => +r[W] === w).every(r => r[H] !== '' && r[H] !== 'NA'));
  if (!weeks.length) { console.log('no finished weeks yet'); return; }
  const schedFor = w => csv(tab.sched.h, tab.sched.rows.map(r => { if (r[S] === SEASON && +r[W] >= w) { r = r.slice(); r[H] = ''; r[A] = ''; } return r; }));
  const firstDay = w => reg.filter(r => +r[W] === w).map(r => r[G]).sort()[0];
  const actual = w => { const m = {}, I = idx('stats', 'player_id'); for (const r of tab.stats.rows) if (r[idx('stats', 'season')] === SEASON && +r[idx('stats', 'week')] === w && r[idx('stats', 'season_type')] === 'REG') m[r[I]] = (+r[idx('stats', 'rushing_tds')] || 0) + (+r[idx('stats', 'receiving_tds')] || 0); return m; };
  const vc = new VirtualConsole(); vc.on('jsdomError', e => { if (!/fetch|network|Not implemented/i.test(e.message)) console.log('page error', e.message); });
  const dom = new JSDOM(html, { url: 'https://example.test/', runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole: vc, beforeParse(w) {
    w.matchMedia = () => ({ matches: false, addEventListener() {} }); w.fetch = () => Promise.reject(Error('offline')); w.Worker = undefined; } });
  const win = dom.window; win.scrollTo = () => {};
  await new Promise(r => setTimeout(r, 1500));
  const col = (f, c) => idx(f, c);
  const out = { made: new Date().toISOString(), season: +SEASON, calFrom: 6, weeks: {} };
  for (const w of weeks) {
    const F = { roster: filt('rw', r => r[col('rw', 'season')] === SEASON && +r[col('rw', 'week')] === w),
      stats: filt('stats', r => r[col('stats', 'season')] === SEASON && +r[col('stats', 'week')] < w), prev: raw.prev, sched: schedFor(w),
      inj: filt('inj', r => r[col('inj', 'season')] === SEASON && +r[col('inj', 'week')] <= w),
      ep: filt('ep', r => r[col('ep', 'season')] === SEASON && +r[col('ep', 'week')] < w),
      rw: filt('rw', r => r[col('rw', 'season')] === SEASON && +r[col('rw', 'week')] <= w) };
    const day = firstDay(w), d = BUILD.build(F, day); d.meta.hasInj = !!raw.inj;
    if (d.meta.week !== w) { console.log('skip week', w); continue; }
    win.__p = { d, S: null, at: Date.parse(day + 'T12:00:00Z'), wx: {}, scores: [] };
    win.eval('ingest(window.__p);SCORES={};LIVEBOX={};FINALBOX={};rebuild();');
    const act = actual(w), P = [];
    for (const p of win.eval('allPlayers')) { if (!p.active) continue; const id = p.x && p.x.id, pr = Math.round((p._c.raw ?? p._c.prob) * 1000);
      P.push([p.name, p.team, p.opp, p.pos.toUpperCase(), pr, id && id in act ? act[id] : -1, null]); }
    out.weeks[w] = { day, games: d.games.length, players: P };
    console.log('week', w, P.length, 'picks');
  }
  // the fix, fitted only on earlier weeks, graded on each week from 6 on (same method as the live board's correction)
  const K = [0, .05, .1, .15, .2, .3, .4, .5, .65, 1], n0 = 60;
  const fit = R => { let pts = []; for (let i = 0; i < K.length - 1; i++) { const a = R.filter(r => r.p >= K[i] && r.p < (i === K.length - 2 ? 1.01 : K[i + 1])); if (!a.length) continue;
      const x = a.reduce((s, r) => s + r.p, 0) / a.length, y = (a.reduce((s, r) => s + r.y, 0) + n0 * x) / (a.length + n0); pts.push({ x, y, n: a.length + n0 }); }
    let st = []; for (const p of pts) { st.push({ ...p }); while (st.length > 1 && st.at(-2).y > st.at(-1).y) { const b = st.pop(), a = st.pop(); st.push({ x: (a.x * a.n + b.x * b.n) / (a.n + b.n), y: (a.y * a.n + b.y * b.n) / (a.n + b.n), n: a.n + b.n }); } }
    return [[0, 0], ...st.map(p => [p.x, p.y]), [1, Math.max(st.at(-1).y, .97)]]; };
  const ap = (m, p) => { for (let i = 1; i < m.length; i++) if (p <= m[i][0]) { const [a, b] = m[i - 1], [c, d] = m[i]; return b + (d - b) * (p - a) / (c - a || 1); } return m.at(-1)[1]; };
  const all = []; for (const w in out.weeks) for (const p of out.weeks[w].players) all.push({ w: +w, p: p[4] / 1000, y: p[5] > 0 ? 1 : 0 });
  for (const w in out.weeks) if (+w >= 6) { const m = fit(all.filter(r => r.w < +w)); for (const p of out.weeks[w].players) p[6] = Math.round(ap(m, p[4] / 1000) * 1000); }
  for (const w in out.weeks) out.weeks[w].players.sort((a, b) => b[4] - a[4]);
  fs.writeFileSync(OUT, JSON.stringify(out));
  console.log('wrote', OUT, Math.round(fs.statSync(OUT).size / 1024) + ' KB, weeks', Object.keys(out.weeks).join(','));
  win.close(); process.exit(0);   // the page keeps live-score timers running, so stop here
})().catch(e => { console.error(e); process.exit(1); });
