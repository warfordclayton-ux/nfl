// Cloudflare Pages Function  ->  route: /api/players
// Fetches nflverse data server-side (no CORS), returns ready-to-use CSVs.
// Query params (all optional):
//   ?week=1            override current week
//   ?statsSeason=2025  which season's game logs to use as the prior
//   ?rosterSeason=2026 which season's active roster to use
//   ?minTgt=2 &minCar=4 &cap=40   volume floor + max players per position

const BASE = "https://github.com/nflverse/nflverse-data/releases/download";
const RZ_TGT_FACTOR = { WR: 0.16, TE: 0.19 };   // est. share of targets in red zone
const RZ_CAR_FACTOR = 0.17;                       // est. share of carries in red zone

function parseCSV(text){
  const rows=[]; let i=0, f="", row=[], q=false;
  while(i<text.length){
    const c=text[i];
    if(q){
      if(c==='"'){ if(text[i+1]==='"'){f+='"';i+=2;continue;} q=false;i++;continue; }
      f+=c;i++;continue;
    }
    if(c==='"'){q=true;i++;continue;}
    if(c===','){row.push(f);f="";i++;continue;}
    if(c==='\n'){row.push(f);rows.push(row);row=[];f="";i++;continue;}
    if(c==='\r'){i++;continue;}
    f+=c;i++;
  }
  if(f.length||row.length){row.push(f);rows.push(row);}
  return rows;
}
function indexer(header){ const h={}; header.forEach((n,i)=>h[n.trim()]=i); return (row,name)=> (h[name]!=null? row[h[name]] : undefined); }
async function getCSV(url){ const r=await fetch(url,{cf:{cacheTtl:21600,cacheEverything:true}}); if(!r.ok) throw new Error("fetch "+url+" -> "+r.status); return parseCSV(await r.text()); }
async function firstOk(urls){ for(const u of urls){ try{ const r=await fetch(u,{method:"GET",cf:{cacheTtl:21600,cacheEverything:true}}); if(r.ok) return {url:u,text:await r.text()}; }catch(e){} } return null; }
const num = x => { const v=parseFloat(x); return isNaN(v)?0:v; };
const clean = s => (s||"").replace(/,/g," ").trim();
const r2 = x => Math.round(x*100)/100;

export async function onRequest(context){
  const url = new URL(context.request.url);
  const qp = url.searchParams;
  const statsSeason  = qp.get("statsSeason")  || "2025";
  const rosterTry    = qp.get("rosterSeason") ? [qp.get("rosterSeason")] : ["2026","2025"];
  const minTgt = num(qp.get("minTgt")||"2");
  const minCar = num(qp.get("minCar")||"4");
  const cap    = parseInt(qp.get("cap")||"40",10);

  try{
    // ---- roster (current actives) ----
    const rosRes = await firstOk(rosterTry.map(y=>`${BASE}/rosters/roster_${y}.csv`));
    if(!rosRes) throw new Error("no roster file reachable");
    const rosterSeason = rosRes.url.match(/roster_(\d+)\.csv/)[1];
    const ros = parseCSV(rosRes.text); const rg = indexer(ros[0]);
    const actives = {}; // gsis_id -> {name,team,pos}
    for(let i=1;i<ros.length;i++){
      const row=ros[i];
      if(rg(row,"status")!=="ACT") continue;
      const pos=(rg(row,"position")||"").toUpperCase();
      if(!["WR","RB","TE"].includes(pos)) continue;
      const id=rg(row,"gsis_id"); if(!id) continue;
      actives[id]={ name:clean(rg(row,"full_name")), team:(rg(row,"team")||"").toUpperCase(), pos };
    }

    // ---- weekly stats (opportunity + TD rates + defense splits) ----
    const stats = await getCSV(`${BASE}/stats_player/stats_player_week_${statsSeason}.csv`);
    const sg = indexer(stats[0]);
    const agg = {};       // gsis_id -> sums
    const defAllow = {};  // team -> {WR:{td},RB:{td},TE:{td}}
    const defWeeks = {};  // team -> Set(week) as proxy for games played
    for(let i=1;i<stats.length;i++){
      const row=stats[i];
      if((sg(row,"season_type")||"REG")!=="REG") continue;
      const id=sg(row,"player_id");
      const pg=(sg(row,"position_group")||sg(row,"position")||"").toUpperCase();
      const recTd=num(sg(row,"receiving_tds")), rushTd=num(sg(row,"rushing_tds"));
      // player aggregation
      if(id){
        const a = agg[id] || (agg[id]={g:0,tgt:0,car:0,td:0,ts:0});
        a.g++; a.tgt+=num(sg(row,"targets")); a.car+=num(sg(row,"carries"));
        a.td+=recTd+rushTd; a.ts+=num(sg(row,"target_share"));
      }
      // defense: TDs allowed to each position group, by opponent
      const opp=(sg(row,"opponent_team")||"").toUpperCase(); const wk=sg(row,"week");
      if(opp){
        (defWeeks[opp] = defWeeks[opp] || new Set()).add(wk);
        const d = defAllow[opp] || (defAllow[opp]={WR:0,RB:0,TE:0});
        if(pg==="WR") d.WR+=recTd; else if(pg==="TE") d.TE+=recTd; else if(pg==="RB") d.RB+=recTd+rushTd;
      }
    }

    // ---- schedule (current-week opponent + implied totals) ----
    let week = qp.get("week");
    const sched = await getCSV(`${BASE}/schedules/games.csv`).catch(()=>null);
    const oppOf={}, totOf={};
    if(sched){
      const gg=indexer(sched[0]); const today=new Date().toISOString().slice(0,10);
      const seasonRows=sched.slice(1).filter(r=> (gg(r,"season")||"")===rosterSeason && (gg(r,"game_type")||"REG")==="REG");
      if(!week){ // earliest week with a game today-or-later
        let best=null;
        for(const r of seasonRows){ const gd=gg(r,"gameday")||""; const w=parseInt(gg(r,"week"),10);
          if(gd>=today && (best==null || w<best)) best=w; }
        week = String(best || Math.max(...seasonRows.map(r=>parseInt(gg(r,"week"),10)||1)));
      }
      for(const r of seasonRows){
        if(String(gg(r,"week"))!==String(week)) continue;
        const home=(gg(r,"home_team")||"").toUpperCase(), away=(gg(r,"away_team")||"").toUpperCase();
        const T=num(gg(r,"total_line")), S=num(gg(r,"spread_line"));
        oppOf[home]=away; oppOf[away]=home;
        if(T>0){ totOf[home]=r2(T/2 + S/2); totOf[away]=r2(T/2 - S/2); }
      }
    }
    if(!week) week="1";

    // ---- defense CSV ----
    const teams = Object.keys(defAllow).sort();
    const defCsv = teams.map(t=>{
      const g=(defWeeks[t]?defWeeks[t].size:1)||1; const d=defAllow[t];
      return [t, r2(d.WR/g), r2(d.RB/g), r2(d.TE/g), 0.55, 0].join(",");
    }).join("\n");

    // ---- build per-position player CSVs ----
    const buckets={WR:[],RB:[],TE:[]};
    for(const id in actives){
      const p=actives[id]; const a=agg[id]; if(!a || a.g===0) continue;
      const g=a.g;
      const tpg=a.tgt/g, cpg=a.car/g, tdRate=a.td/g;
      const opp=oppOf[p.team]||"", total=totOf[p.team]||23;
      if(p.pos==="RB"){
        if(cpg<minCar && tpg<minTgt) continue;
        const rzCpg=cpg*RZ_CAR_FACTOR;
        buckets.RB.push({sortv:cpg+tpg*0.6+tdRate*3,
          line:[p.name,p.team,opp,r2(cpg),r2(rzCpg),r2(tpg),r2(tdRate),total,1].join(",")});
      } else {
        if(tpg<minTgt) continue;
        const rzTpg=tpg*(RZ_TGT_FACTOR[p.pos]||0.16);
        buckets[p.pos].push({sortv:tpg+tdRate*4,
          line:[p.name,p.team,opp,r2(tpg),r2(rzTpg),r2(tdRate),total,1].join(",")});
      }
    }
    const top = arr => arr.sort((a,b)=>b.sortv-a.sortv).slice(0,cap).map(x=>x.line).join("\n");

    const body = {
      ok:true,
      meta:{ rosterSeason, statsSeason, week, generated:new Date().toISOString().slice(0,16).replace("T"," ")+"Z",
             note:"rzTgt/rzCar are estimates; teamTotal defaults to 23 until Vegas lines post; funnel defaults to 0." },
      wr: top(buckets.WR), rb: top(buckets.RB), te: top(buckets.TE), def: defCsv
    };
    return new Response(JSON.stringify(body), {
      headers:{ "content-type":"application/json",
                "cache-control":"public, max-age=21600",
                "access-control-allow-origin":"*" }
    });
  }catch(err){
    return new Response(JSON.stringify({ok:false,error:String(err.message||err)}),
      {status:502, headers:{"content-type":"application/json"}});
  }
}
