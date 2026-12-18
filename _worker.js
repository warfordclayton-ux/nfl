// Cloudflare Pages advanced-mode worker.
// /api/data?f=<file>&season=<year>  -> streams one whitelisted nflverse / ffverse file,
// edge-cached for 3 hours, with CORS. Everything else is served from static assets.
// The browser does the parsing and the math, so this stays far under Workers CPU limits.

const NFV = "https://github.com/nflverse/nflverse-data/releases/download";
const SRC = {
  roster: s => NFV + "/rosters/roster_" + s + ".csv",                     // current team + roster status
  stats:  s => NFV + "/stats_player/stats_player_week_" + s + ".csv",     // weekly game logs
  sched:  () => NFV + "/schedules/games.csv",                        // schedule, results, Vegas lines
  inj:    s => NFV + "/injuries/injuries_" + s + ".csv",                  // weekly injury report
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

export default {
  async fetch(request, env, ctx) {
    const path = new URL(request.url).pathname;
    if (path === "/api/data") {
      try { return await serveData(request, ctx); }
      catch (e) { return json({ ok: false, error: String((e && e.message) || e) }, 502); }
    }
    return env.ASSETS.fetch(request);
  }
};
