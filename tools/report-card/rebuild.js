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
    w.__noTune = 1; w.matchMedia = () => ({ matches: false, addEventListener() {} }); w.fetch = () => Promise.reject(Error('offline')); w.Worker = undefined; } });
  const win = dom.window; win.scrollTo = () => {};
  await new Promise(r => setTimeout(r, 1500));
  const col = (f, c) => idx(f, c);
  const FX = [];
  const out = { made: new Date().toISOString(), season: +SEASON, calFrom: 6, fix: 'learned', weeks: {} };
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
      const row = [p.name, p.team, p.opp, p.pos.toUpperCase(), pr, id && id in act ? act[id] : -1, null]; P.push(row);
      FX.push({ w, pos: p.pos, row, y: row[5] > 0 ? 1 : 0, f: p._c.fx }); }
    out.weeks[w] = { day, games: d.games.length, players: P };
    console.log('week', w, P.length, 'picks');
  }
  // Weekly learning: refit the weights, a scale per position and the calibration on every graded week
  // (recent weeks count more). Each week from 6 on is also graded with a fit made only from the weeks
  // before it, so the report card's "with learning" view never sees the answers.
  const { learn, predict, score } = require('./learn.js');
  const CAL = [[0,0],[0.026,0.059],[0.072,0.123],[0.146,0.151],[0.247,0.237],[0.344,0.283],[0.444,0.34],[0.571,0.506],[0.744,0.662],[1,0.97]];
  const ap = p => { for (let i = 1; i < CAL.length; i++) if (p <= CAL[i][0]) { const [a, b] = CAL[i - 1], [c, d] = CAL[i]; return b + (d - b) * (p - a) / (c - a); } return 0.97; };
  const rows = FX.map(r => ({ w: r.w, pos: r.pos, y: r.y, f: r.f, row: r.row })), history = [];
  for (const w of Object.keys(out.weeks).map(Number).filter(w => w >= 6)) {
    const t = learn(rows, w), te = rows.filter(r => r.w === w);
    for (const r of te) r.row[6] = Math.round(predict(t, r) * 1000);
    const a = score(te, r => predict(t, r)), b = score(te, r => ap(r.row[4] / 1000));
    history.push({ week: w, n: te.length, learned: +a.ll.toFixed(4), before: +b.ll.toFixed(4), w: t.w, k: t.k });
  }
  const tune = learn(rows), recent = history.slice(-4);
  const better = recent.reduce((s, h) => s + (h.before - h.learned) * h.n, 0) > 0;   // only switch it on while it beats the old fix
  const TUNE = better ? { w: tune.w, k: tune.k, cal: tune.cal, through: tune.through, made: out.made } : null;
  fs.writeFileSync(path.join(ROOT, 'model-tune.json'), JSON.stringify({ made: out.made, season: out.season, on: better, through: tune.through,
    tune: { w: tune.w, k: tune.k, cal: tune.cal }, defaults: require('./learn.js').W0, history }, null, 1));
  const page = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8'), t0 = page.indexOf('/*TUNE-START*/'), t1 = page.indexOf('/*TUNE-END*/');
  if (t0 > 0 && t1 > t0) fs.writeFileSync(path.join(ROOT, 'index.html'), page.slice(0, t0) + '/*TUNE-START*/var TUNE=' + JSON.stringify(TUNE) + ';' + page.slice(t1));
  console.log('learning', better ? 'on' : 'off (not beating the old fix lately)', JSON.stringify(tune));
  for (const w in out.weeks) out.weeks[w].players.sort((a, b) => b[4] - a[4]);
  if (process.env.DUMP) fs.writeFileSync(process.env.DUMP, JSON.stringify(FX.map(r => ({ w: r.w, pos: r.pos, y: r.y, p: r.row[4] / 1000, f: r.f }))));
  fs.writeFileSync(OUT, JSON.stringify(out));
  console.log('wrote', OUT, Math.round(fs.statSync(OUT).size / 1024) + ' KB, weeks', Object.keys(out.weeks).join(','));
  win.close(); process.exit(0);   // the page keeps live-score timers running, so stop here
})().catch(e => { console.error(e); process.exit(1); });
