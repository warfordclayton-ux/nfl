// Daily seed refresh for the TD Board.
// Runs the page's own builder (the <script id="builder"> block in index.html) with free nflverse data and writes the
// result into index.html's embedded <script id="board-data">, so a first visit shows the current week right away
// instead of an old snapshot while the browser rebuilds. The browser still rebuilds and updates on its own.
// Run: node tools/seed/refresh.js          (Node 20+, no packages, no keys)
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '../..'), PAGE = path.join(ROOT, 'index.html');
const NFV = 'https://github.com/nflverse/nflverse-data/releases/download';
const SRC = {
  roster: s => NFV + '/rosters/roster_' + s + '.csv', stats: s => NFV + '/stats_player/stats_player_week_' + s + '.csv',
  sched: () => NFV + '/schedules/games.csv', inj: s => NFV + '/injuries/injuries_' + s + '.csv',
  rw: s => NFV + '/weekly_rosters/roster_weekly_' + s + '.csv',
  ep: s => 'https://github.com/ffverse/ffopportunity/releases/download/latest-data/ep_weekly_' + s + '.csv',
  ftn: s => NFV + '/ftn_charting/ftn_charting_' + s + '.csv', pbp: s => NFV + '/pbp/play_by_play_' + s + '.csv.gz'
};
const etDay = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
async function upstream(u) {
  for (let i = 0; ; i++) {
    try { const r = await fetch(u, { redirect: 'follow', signal: AbortSignal.timeout(240000) }); return r; }
    catch (e) { if (i === 2) throw e; await new Promise(r => setTimeout(r, 3000)); }
  }
}
(async () => {
  const html = fs.readFileSync(PAGE, 'utf8');
  const b0 = html.indexOf('<script id="builder"'), b1 = html.indexOf('>', b0) + 1, b2 = html.indexOf('</script>', b1);
  const code = html.slice(b1, b2);
  const BASE = 'https://seed.invalid/api/';
  // The builder asks BASE+'data?f=..&season=..'; answer straight from nflverse.
  const fakeFetch = async (url, opt) => {
    const u = new URL(url);
    if (u.origin + '/api/' !== BASE || u.pathname !== '/api/data') throw Error('unexpected fetch ' + url);
    const f = u.searchParams.get('f'), s = u.searchParams.get('season');
    if (!SRC[f]) return new Response('no', { status: 404 });
    const r = await upstream(SRC[f](s));
    console.log('fetched', f, s || '', r.status);
    return r;
  };
  let result = null, steps = [];
  const self = { postMessage: m => { if (m.step) steps.push(m.step); else result = m; } };
  const run = new Function('self', 'postMessage', 'fetch', code + '\n;return self.onmessage;');
  const onmessage = run(self, self.postMessage, fakeFetch);
  const today = etDay(), season = Number(today.slice(0, 4)) - (Number(today.slice(5, 7)) < 3 ? 1 : 0);
  await onmessage({ data: { base: BASE, season, day: today } });
  if (!result || result.error || !result.payload) { console.error('build failed', result && result.error, steps); process.exit(1); }
  const { d, S, at } = result.payload;
  if (!d || !d.games || !d.games.length || !d.wr || !d.rb) { console.error('empty build'); process.exit(1); }
  // keep the old seed's saved pregame ledger (archive); drop old scores, which belong to an earlier moment
  const s0 = html.indexOf('<script id="board-data" type="application/json">'), s1 = html.indexOf('>', s0) + 1, s2 = html.indexOf('</script>', s1);
  const old = JSON.parse(html.slice(s1, s2));
  if (old.d && old.d.meta && old.d.meta.week === d.meta.week && old.d.meta.season === d.meta.season && old.at > at - 6 * 3600e3) {
    console.log('seed already current for week', d.meta.week); return;
  }
  const seed = { d, S: S || old.S || null, at, archive: old.archive || {}, wx: {}, scores: [], boxes: {}, scoreAt: 0 };
  const json = JSON.stringify(seed).replace(/</g, '\\u003c');
  fs.writeFileSync(PAGE, html.slice(0, s1) + json + html.slice(s2));
  console.log('seed updated: season', d.meta.season, 'week', d.meta.week, 'games', d.games.length, 'scheme', !!S);
})().catch(e => { console.error(e); process.exit(1); });
