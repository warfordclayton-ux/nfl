// Cloudflare Pages advanced-mode worker.
// /api/data?f=<file>&season=<year>  -> streams one whitelisted nflverse / ffverse file,
// edge-cached for 3 hours, with CORS. Everything else is served from static assets.
// The browser does the parsing and the math, so this stays far under Workers CPU limits.

const NFV = "https://github.com/nflverse/nflverse-data/releases/download";
const SRC = {
  roster: s => NFV + "/rosters/roster_" + s + ".csv",                     // current team + roster status
  stats:  s => NFV + "/stats_player/stats_player_week_" + s + ".csv",     // weekly game logs
  sched:  () => NFV + "/schedules/games.csv",                        // schedule, results, Vegas lines
  inj:    s => NFV + "/injuries/injuries_" + s + ".csv",
  rw:     s => NFV + "/weekly_rosters/roster_weekly_" + s + ".csv",       // roster status by week (injured reserve stints)                  // weekly injury report
  ep:     s => "https://github.com/ffverse/ffopportunity/releases/download/latest-data/ep_weekly_" + s + ".csv", // expected TDs
  ftn:    s => NFV + "/ftn_charting/ftn_charting_" + s + ".csv",          // FTN charting: blitzers, box count per play
  pbp:    s => NFV + "/pbp/play_by_play_" + s + ".csv.gz"                 // play-by-play (gzipped; the browser unzips it)
};
const TYPES = { pbp: "application/gzip" };
const TTL = 3 * 60 * 60;

function json(obj, status) {
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: { "content-type": "application/json", "access-control-allow-origin": "*", "cache-control": "no-store" }
  });
}

async function serveData(request, ctx) {
  const u = new URL(request.url);
  const f = u.searchParams.get("f") || "";
  const season = u.searchParams.get("season") || "";
  if (!SRC[f]) return json({ ok: false, error: "unknown file" }, 400);
  if (f !== "sched" && !/^20\d\d$/.test(season)) return json({ ok: false, error: "bad season" }, 400);

  const cache = caches.default;
  const key = new Request(u.origin + "/__data-cache/" + f + "/" + (f === "sched" ? "all" : season));
  const hit = await cache.match(key);
  if (hit) {
    const h = new Response(hit.body, hit);
    h.headers.set("x-data-cache", "HIT");
    return h;
  }

  const upstream = await fetch(SRC[f](season), { redirect: "follow" });
  if (!upstream.ok) return json({ ok: false, error: f + " " + season + ": upstream " + upstream.status }, upstream.status === 404 ? 404 : 502);

  const res = new Response(upstream.body, {
    headers: {
      "content-type": TYPES[f] || "text/csv; charset=utf-8",
      "cache-control": "public, max-age=" + TTL + ", no-transform",
      "access-control-allow-origin": "*",
      "x-data-fetched": new Date().toISOString(),
      "x-data-cache": "MISS"
    }
  });
  ctx.waitUntil(cache.put(key, res.clone()));
  return res;
}

// /api/wx?lat=..,..&lon=..,..&start=YYYY-MM-DD&end=YYYY-MM-DD -> Open-Meteo hourly forecast (free, no key),
// times in US Eastern, cached at the edge for an hour.
async function serveWx(request, ctx) {
  const u = new URL(request.url);
  const lat = u.searchParams.get("lat") || "", lon = u.searchParams.get("lon") || "";
  const start = u.searchParams.get("start") || "", end = u.searchParams.get("end") || "";
  const coord = /^-?\d{1,3}(\.\d{1,4})?(,-?\d{1,3}(\.\d{1,4})?){0,39}$/, day = /^20\d\d-\d\d-\d\d$/;
  if (!coord.test(lat) || !coord.test(lon) || lat.split(",").length !== lon.split(",").length || !day.test(start) || !day.test(end))
    return json({ ok: false, error: "bad weather request" }, 400);
  const api = "https://api.open-meteo.com/v1/forecast?latitude=" + lat + "&longitude=" + lon
    + "&hourly=temperature_2m,precipitation_probability,wind_speed_10m,wind_gusts_10m,weather_code,snowfall"
    + "&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch&timezone=America%2FNew_York"
    + "&start_date=" + start + "&end_date=" + end;
  const cache = caches.default;
  const key = new Request(u.origin + "/__wx-cache/" + encodeURIComponent(lat + "|" + lon + "|" + start + "|" + end));
  const hit = await cache.match(key);
  if (hit) return hit;
  const up = await fetch(api);
  if (!up.ok) return json({ ok: false, error: "weather upstream " + up.status }, 502);
  const res = new Response(await up.text(), { headers: { "content-type": "application/json",
    "cache-control": "public, max-age=3600", "access-control-allow-origin": "*", "x-data-fetched": new Date().toISOString() } });
  ctx.waitUntil(cache.put(key, res.clone()));
  return res;
}

// /api/scores?season=2026&week=15&type=2 -> which of this week's games are under way or final,
// from ESPN's public scoreboard; cached at the edge for a minute. Returns [{away, home, state, done}].
const ESPN_FIX = { WSH: "WAS", JAC: "JAX", LA: "LAR" };
async function serveScores(request, ctx) {
  const u = new URL(request.url);
  const season = u.searchParams.get("season") || "", week = u.searchParams.get("week") || "", type = u.searchParams.get("type") || "2";
  if (!/^20\d\d$/.test(season) || !/^\d{1,2}$/.test(week) || !/^[1-3]$/.test(type)) return json({ ok: false, error: "bad scores request" }, 400);
  const cache = caches.default;
  const key = new Request(u.origin + "/__scores-cache/" + season + "-" + type + "-" + week);
  const hit = await cache.match(key);
  if (hit) return hit;
  const up = await fetch("https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard?dates=" + season + "&seasontype=" + type + "&week=" + week,
    { headers: { "accept": "application/json" } });
  if (!up.ok) return json({ ok: false, error: "scores upstream " + up.status }, 502);
  const d = await up.json();
  const tm = a => ESPN_FIX[a] || a;
  const games = (d.events || []).map(ev => {
    const c = (ev.competitions || [])[0] || {}, st = (ev.status && ev.status.type) || {};
    const side = h => { const x = (c.competitors || []).find(t => t.homeAway === h); return x && x.team ? tm(String(x.team.abbreviation || "").toUpperCase()) : ""; };
    const sc = h => { const x = (c.competitors || []).find(t => t.homeAway === h); return x && x.score != null ? Number(x.score) : null; };
    const stt = c.status || ev.status || {};
    return { id: String(ev.id || ""), away: side("away"), home: side("home"), state: st.state || "", done: !!st.completed,
      period: stt.period || 0, clock: stt.displayClock || "", detail: st.shortDetail || "", as: sc("away"), hs: sc("home") };
  }).filter(g => g.away && g.home);
  const res = new Response(JSON.stringify({ ok: true, games }), { headers: { "content-type": "application/json",
    "cache-control": "public, max-age=60", "access-control-allow-origin": "*", "x-data-fetched": new Date().toISOString() } });
  ctx.waitUntil(cache.put(key, res.clone()));
  return res;
}

// /api/live?event=<ESPN id> -> one game's box score so far: rushing and receiving lines per player,
// plus quarter, clock and score. Cached at the edge for 30 seconds.
async function serveLive(request, ctx) {
  const u = new URL(request.url);
  const ev = u.searchParams.get("event") || "";
  if (!/^\d{6,12}$/.test(ev)) return json({ ok: false, error: "bad live request" }, 400);
  const cache = caches.default;
  const key = new Request(u.origin + "/__live-cache/" + ev);
  const hit = await cache.match(key);
  if (hit) return hit;
  const up = await fetch("https://site.api.espn.com/apis/site/v2/sports/football/nfl/summary?event=" + ev, { headers: { "accept": "application/json" } });
  if (!up.ok) return json({ ok: false, error: "live upstream " + up.status }, 502);
  const d = await up.json();
  const tm = a => ESPN_FIX[a] || a;
  const comp = ((d.header || {}).competitions || [])[0] || {}, st = comp.status || {};
  const score = {};
  (comp.competitors || []).forEach(t => { if (t.team) score[tm(String(t.team.abbreviation || "").toUpperCase())] = Number(t.score || 0); });
  const players = {};
  (((d.boxscore || {}).players) || []).forEach(side => {
    const team = tm(String(((side.team || {}).abbreviation) || "").toUpperCase());
    (side.statistics || []).forEach(cat => {
      const kind = cat.name; if (kind !== "rushing" && kind !== "receiving" && kind !== "passing") return;
      const keys = (cat.keys || []).map(k => String(k)), labels = (cat.labels || []).map(l => String(l).toUpperCase());
      const col = (k, l) => { let i = keys.indexOf(k); if (i < 0) i = labels.indexOf(l); return i; };
      if (kind === "passing") {
        // passing line for quarterbacks; passing TDs are kept apart because they aren't anytime TDs
        const ca = col("completions/passingAttempts", "C/ATT"), py = col("passingYards", "YDS"), pt = col("passingTouchdowns", "TD"), pi = col("interceptions", "INT");
        (cat.athletes || []).forEach(a => {
          const nm = ((a.athlete || {}).displayName) || ""; if (!nm) return;
          const st = a.stats || [], n = i => { const x = i >= 0 ? parseFloat(st[i]) : 0; return isNaN(x) ? 0 : x; };
          const m = /^(\d+)\/(\d+)$/.exec(ca >= 0 ? String(st[ca] || "") : "");
          const p = players[team + "|" + nm] || (players[team + "|" + nm] = { team, name: nm, car: 0, ru: 0, rec: 0, ry: 0, tgt: 0, td: 0 });
          p.cmp = m ? +m[1] : 0; p.att = m ? +m[2] : 0; p.py = n(py); p.ptd = n(pt); p.pint = n(pi);
        });
        return;
      }
      const ix = kind === "rushing" ? { n: col("rushingAttempts", "CAR"), y: col("rushingYards", "YDS"), t: col("rushingTouchdowns", "TD") }
                                    : { n: col("receptions", "REC"), y: col("receivingYards", "YDS"), t: col("receivingTouchdowns", "TD"), g: col("receivingTargets", "TGTS") };
      (cat.athletes || []).forEach(a => {
        const nm = ((a.athlete || {}).displayName) || ""; if (!nm) return;
        const v = i => { const x = i >= 0 ? parseFloat((a.stats || [])[i]) : 0; return isNaN(x) ? 0 : x; };
        const p = players[team + "|" + nm] || (players[team + "|" + nm] = { team, name: nm, car: 0, ru: 0, rec: 0, ry: 0, tgt: 0, td: 0 });
        if (kind === "rushing") { p.car = v(ix.n); p.ru = v(ix.y); p.td += v(ix.t); }
        else { p.rec = v(ix.n); p.ry = v(ix.y); p.tgt = v(ix.g); p.td += v(ix.t); }
      });
    });
  });
  // game-day injury list from the same summary: skill players only, trimmed to status and body part
  const inj = [];
  (d.injuries || []).forEach(side => {
    const team = tm(String(((side.team || {}).abbreviation) || "").toUpperCase());
    (side.injuries || []).forEach(i => {
      const a = i.athlete || {}, pos = String(((a.position || {}).abbreviation) || "").toUpperCase();
      if (!/^(QB|RB|WR|TE|FB)$/.test(pos) || !a.displayName) return;
      inj.push({ team, name: String(a.displayName).slice(0, 60), pos, status: String(i.status || ((i.type || {}).description) || "").slice(0, 30),
        part: String(((i.details || {}).type) || "").slice(0, 30), date: String(i.date || "").slice(0, 20) });
    });
  });
  const out = { ok: true, state: ((st.type || {}).state) || "", done: !!((st.type || {}).completed), period: st.period || 0,
    clock: st.displayClock || "", detail: ((st.type || {}).shortDetail) || "", score, players: Object.values(players), inj };
  const res = new Response(JSON.stringify(out), { headers: { "content-type": "application/json",
    "cache-control": "public, max-age=30", "access-control-allow-origin": "*", "x-data-fetched": new Date().toISOString() } });
  ctx.waitUntil(cache.put(key, res.clone()));
  return res;
}

// /api/game?event=<ESPN id> -> one game's page: scoreboard (score by quarter), full box score by team,
// team stats and scoring plays, from ESPN's free public game summary. Cached 30 s.
async function serveGame(request, ctx) {
  const u = new URL(request.url);
  const ev = u.searchParams.get("event") || "";
  if (!/^\d{6,12}$/.test(ev)) return json({ ok: false, error: "bad game request" }, 400);
  const cache = caches.default;
  const key = new Request(u.origin + "/__game-cache/" + ev);
  const hit = await cache.match(key);
  if (hit) return hit;
  const up = await fetch("https://site.api.espn.com/apis/site/v2/sports/football/nfl/summary?event=" + ev, { headers: { "accept": "application/json" } });
  if (!up.ok) return json({ ok: false, error: "game upstream " + up.status }, 502);
  const d = await up.json();
  const tm = a => ESPN_FIX[a] || a, ab = t => tm(String(((t || {}).abbreviation) || "").toUpperCase());
  const S = x => String(x == null ? "" : x).slice(0, 80);
  const comp = ((d.header || {}).competitions || [])[0] || {}, st = comp.status || {};
  const teams = (comp.competitors || []).map(c => ({
    abbr: ab(c.team), name: S((c.team || {}).displayName), side: c.homeAway === "home" ? "home" : "away",
    score: c.score == null ? "" : S(c.score), record: S((((c.record || [])[0]) || {}).summary),
    lines: (c.linescores || []).map(l => S(l.displayValue != null ? l.displayValue : l.value)), winner: !!c.winner }))
    .sort((a, b) => (a.side === "away" ? 0 : 1) - (b.side === "away" ? 0 : 1));
  const box = (((d.boxscore || {}).players) || []).map(side => ({
    team: ab(side.team),
    cats: (side.statistics || []).map(cat => ({
      name: S(cat.name), title: S(cat.text || cat.name), labels: (cat.labels || []).map(S),
      rows: (cat.athletes || []).map(a => ({ name: S((a.athlete || {}).displayName), stats: (a.stats || []).map(S) })),
      totals: (cat.totals || []).map(S) })) }));
  const tstats = (((d.boxscore || {}).teams) || []).map(t => ({ team: ab(t.team),
    stats: (t.statistics || []).map(x => ({ label: S(x.label || x.name), value: S(x.displayValue) })) }));
  const scoring = (d.scoringPlays || []).map(sp => ({ team: ab(sp.team), type: S((sp.type || {}).abbreviation || (sp.type || {}).text),
    text: String(sp.text || "").slice(0, 200), period: (sp.period || {}).number || 0, clock: S((sp.clock || {}).displayValue),
    away: sp.awayScore, home: sp.homeScore }));
  const ty = st.type || {};
  const out = { ok: true, state: ty.state || "", done: !!ty.completed, period: st.period || 0, clock: S(st.displayClock),
    detail: S(ty.shortDetail || ty.detail), teams, box, tstats, scoring };
  const res = new Response(JSON.stringify(out), { headers: { "content-type": "application/json",
    "cache-control": "public, max-age=30", "access-control-allow-origin": "*", "x-data-fetched": new Date().toISOString() } });
  ctx.waitUntil(cache.put(key, res.clone()));
  return res;
}

// /api/news -> latest NFL news from ESPN's free public feed (where Adam Schefter publishes), trimmed to
// headline, summary, byline, time and the article's espn.com link. Cached 25 s.
async function serveNews(request, ctx) {
  const u = new URL(request.url);
  const cache = caches.default;
  const key = new Request(u.origin + "/__news-cache/nfl");
  const hit = await cache.match(key);
  if (hit) return hit;
  const up = await fetch("https://site.api.espn.com/apis/site/v2/sports/football/nfl/news?limit=60", { headers: { "accept": "application/json" } });
  if (!up.ok) return json({ ok: false, error: "news upstream " + up.status }, 502);
  const d = await up.json();
  const S = (x, n) => String(x == null ? "" : x).slice(0, n || 200);
  const safe = h => { try { const x = new URL(h); return x.protocol === "https:" && /(^|\.)espn\.com$/.test(x.hostname) ? x.href : ""; } catch (e) { return ""; } };
  const items = (d.articles || []).map(a => ({ h: S(a.headline, 160), d: S(a.description, 300), by: S(a.byline, 60),
    at: S(a.published, 30), type: S(a.type, 20), url: safe((((a.links || {}).web) || {}).href || "") })).filter(a => a.h);
  const res = new Response(JSON.stringify({ ok: true, items }), { headers: { "content-type": "application/json",
    "cache-control": "public, max-age=25", "access-control-allow-origin": "*", "x-data-fetched": new Date().toISOString() } });
  ctx.waitUntil(cache.put(key, res.clone()));
  return res;
}

// TEMP probe: what ESPN's core odds API returns for one game (providers and prop bets)
async function probeProps(request) {
  const u = new URL(request.url), ev = u.searchParams.get("event") || "";
  if (!/^\d{6,12}$/.test(ev)) return json({ ok: false, error: "bad event" }, 400);
  const base = "https://sports.core.api.espn.com/v2/sports/football/leagues/nfl/events/" + ev + "/competitions/" + ev + "/odds";
  const get = async url => { const r = await fetch(url, { headers: { accept: "application/json", "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15" } }); let t = ""; try { t = await r.text(); } catch {} let body = null; try { body = JSON.parse(t); } catch {} return { status: r.status, body, text: body ? "" : t.slice(0, 300) }; };
  const odds = await get(base + "?limit=50");
  const items = ((odds.body && odds.body.items) || []).map(o => ({ id: o.provider && o.provider.id, name: o.provider && o.provider.name, ref: o.$ref }));
  const out = { ok: true, oddsStatus: odds.status, oddsText: odds.text, providers: items, props: {} };
  const s = await get("https://site.api.espn.com/apis/site/v2/sports/football/nfl/summary?event=" + ev);
  out.summaryStatus = s.status; out.summaryKeys = s.body ? Object.keys(s.body) : []; out.pick = s.body && s.body.pickcenter ? s.body.pickcenter.map(x => x.provider) : null;
  for (const it of items.slice(0, 6)) {
    if (!it.id) continue;
    const pb = await get(base + "/" + it.id + "/propBets?limit=1000");
    const b = pb.body || {};
    out.props[it.id] = { status: pb.status, count: b.count, sample: (b.items || []).slice(0, 4) };
  }
  return json(out);
}

export default {
  async fetch(request, env, ctx) {
    const path = new URL(request.url).pathname;
    if (path === "/api/wx") {
      try { return await serveWx(request, ctx); }
      catch (e) { return json({ ok: false, error: String((e && e.message) || e) }, 502); }
    }
    if (path === "/api/scores") {
      try { return await serveScores(request, ctx); }
      catch (e) { return json({ ok: false, error: String((e && e.message) || e) }, 502); }
    }
    if (path === "/api/game") {
      try { return await serveGame(request, ctx); }
      catch (e) { return json({ ok: false, error: String(e && e.message || e) }, 502); }
    }
    if (path === "/api/props-probe") {
      try { return await probeProps(request); }
      catch (e) { return json({ ok: false, error: String((e && e.message) || e) }, 502); }
    }
    if (path.startsWith("/td-plus/")) return json({ ok: false, error: "optional server not set up" }, 404);
    if (path === "/api/news") {
      try { return await serveNews(request, ctx); }
      catch (e) { return json({ ok: false, error: String((e && e.message) || e) }, 502); }
    }
    if (path === "/api/live") {
      try { return await serveLive(request, ctx); }
      catch (e) { return json({ ok: false, error: String((e && e.message) || e) }, 502); }
    }
    if (path === "/api/data") {
      try { return await serveData(request, ctx); }
      catch (e) { return json({ ok: false, error: String((e && e.message) || e) }, 502); }
    }
    const res = await env.ASSETS.fetch(request);
    // pictures have their content hash in the file name, so phones can keep them for a month
    if (path.startsWith("/img/") && res.ok) { const r = new Response(res.body, res); r.headers.set("cache-control", "public, max-age=2592000, immutable"); return r; }
    return res;
  }
};
