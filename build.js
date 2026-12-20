/*BUILD-START*/
// ---------- live data builder: nflverse CSVs -> board rows ----------
var BUILD = (function(){
  function parseCSV(text){
    var rows=[], row=[], f="", q=false, i=0, n=text.length, c;
    while(i<n){
      c=text.charCodeAt(i);
      if(q){
        if(c===34){ if(text.charCodeAt(i+1)===34){ f+='"'; i+=2; continue; } q=false; i++; continue; }
        var j=text.indexOf('"',i); if(j<0) j=n; f+=text.slice(i,j); i=j; continue;
      }
      if(c===34){ q=true; i++; continue; }
      if(c===44){ row.push(f); f=""; i++; continue; }
      if(c===10){ row.push(f); rows.push(row); row=[]; f=""; i++; continue; }
      if(c===13){ i++; continue; }
      var k=i; while(k<n){ var d=text.charCodeAt(k); if(d===44||d===10||d===13||d===34) break; k++; }
      f+=text.slice(i,k); i=k;
    }
    if(f.length||row.length){ row.push(f); rows.push(row); }
    return rows;
  }
  function hdr(rows){ var h={}; (rows[0]||[]).forEach(function(nm,i){ h[nm.trim()]=i; }); return h; }
  function num(x){ var v=parseFloat(x); return isNaN(v)?0:v; }
  function tm(t){ t=(t||"").toUpperCase(); return t==="LA"?"LAR":t; }
  function r2(x){ return Math.round(x*100)/100; }
  function clean(s){ return (s||"").replace(/,/g," ").trim(); }
  function mean(a){ return a.length? a.reduce(function(s,x){return s+x;},0)/a.length : 0; }

  // F = {roster, stats, sched, inj, ep} CSV text; today = "YYYY-MM-DD" (Eastern)
  function build(F, today, opt){
    opt=opt||{};
    var minTgt=opt.minTgt||3, minCar=opt.minCar||5, cap=opt.cap||60, recentGames=opt.recentGames||4;

    // ---- roster: current team + status ----
    var R=parseCSV(F.roster), rh=hdr(R), season=(R[1]||[])[rh.season];
    var rosWeek=0, ros={};
    for(var i=1;i<R.length;i++){
      var r=R[i], pos=(r[rh.position]||"").toUpperCase();
      if(pos!=="WR"&&pos!=="RB"&&pos!=="TE"&&pos!=="QB") continue;
      var id=r[rh.gsis_id]; if(!id) continue;
      rosWeek=Math.max(rosWeek, num(r[rh.week]));
      var hs=r[rh.headshot_url]||""; if(!/^https:\/\/static\.www\.nfl\.com\//.test(hs)) hs="";
      ros[id]={ name:clean(r[rh.full_name]), team:tm(r[rh.team]), pos:pos, status:r[rh.status], hs:hs };
    }

    // ---- schedule: next unplayed game per team + Vegas implied totals ----
    var G=parseCSV(F.sched), gh=hdr(G), next={}, lastPlayed="", totals=[];
    var teamDay={};
    for(var i=1;i<G.length;i++){
      var g=G[i]; if(g[gh.season]!==season) continue;
      [tm(g[gh.home_team]),tm(g[gh.away_team])].forEach(function(t){ (teamDay[t]=teamDay[t]||{})[+g[gh.week]]=g[gh.gameday]||""; });
      var played = g[gh.home_score]!=="" && g[gh.home_score]!=null;
      var day=g[gh.gameday]||"";
      if(played){ if(day>lastPlayed) lastPlayed=day; continue; }
      if(day<today) continue;
      var home=tm(g[gh.home_team]), away=tm(g[gh.away_team]);
      var T=num(g[gh.total_line]), S=num(g[gh.spread_line]);
      var sortk=day+" "+(g[gh.gametime]||"");
      var info={ week:+g[gh.week], day:day, type:g[gh.game_type], k:sortk };
      var gm={ type:g[gh.game_type]||"REG", away:away, home:home, day:day, time:g[gh.gametime]||"", roof:(g[gh.roof]||"").toLowerCase(), sid:g[gh.stadium_id]||"", stadium:clean(g[gh.stadium]), week:info.week };
      [[home,away,T>0?T/2+S/2:0,"vs"],[away,home,T>0?T/2-S/2:0,"@"]].forEach(function(x){
        if(!next[x[0]] || sortk<next[x[0]].k){
          next[x[0]]={ opp:x[1], total:r2(x[2]), ha:x[3], week:info.week, day:info.day, type:info.type, k:sortk, gm:gm };
        }
      });
    }
    var weeks=Object.keys(next).map(function(t){ return next[t].week; });
    var boardWeek=weeks.length? Math.min.apply(null,weeks) : 0;
    var weekGames=[], seenG={};
    Object.keys(next).forEach(function(t){ var gm=next[t].gm; if(next[t].week!==boardWeek) return;
      var gk=gm.day+"|"+gm.away+"|"+gm.home; if(seenG[gk]) return; seenG[gk]=1; gm.k=gk; weekGames.push(gm); });
    Object.keys(next).forEach(function(t){ if(next[t].total>0) totals.push(next[t].total); });
    var avgTotal=totals.length? r2(mean(totals)) : 22.5;

    // ---- injury report: gsis|week -> status ----
    var inj={}, injLog={};
    if(F.inj){
      var I=parseCSV(F.inj), ih=hdr(I);
      for(var i=1;i<I.length;i++){
        var x=I[i]; if(x[ih.season]!==season) continue;
        inj[x[ih.gsis_id]+"|"+x[ih.week]]=x[ih.report_status]||"";
        var part=x[ih.report_primary_injury]||x[ih.practice_primary_injury]||"";
        if(part||x[ih.report_status]) (injLog[x[ih.gsis_id]]=injLog[x[ih.gsis_id]]||[]).push({ wk:+x[ih.week], part:clean(part), st:x[ih.report_status]||"" });
      }
    }

    // ---- weekly roster status (optional): injured reserve / PUP / NFI stints ----
    var resWeeks={}, hasRw=false;
    var RES_LABEL={R01:"injured reserve",R48:"injured reserve",R04:"PUP list",R05:"non-football injury list"};
    if(F.rw){
      var W=parseCSV(F.rw), wh=hdr(W);
      for(var i=1;i<W.length;i++){
        var x=W[i]; if(x[wh.season]!==season) continue;
        var ps=(x[wh.position]||"").toUpperCase(); if(ps!=="WR"&&ps!=="RB"&&ps!=="TE"&&ps!=="QB") continue;
        hasRw=true;
        (resWeeks[x[wh.gsis_id]]=resWeeks[x[wh.gsis_id]]||{})[+x[wh.week]]={ st:x[wh.status], code:x[wh.status_description_abbr]||"", team:tm(x[wh.team]) };
      }
    }
    var injuryHistory=function(id, logs, team){
      var played={}; (logs||[]).forEach(function(l){ played[l.wk]=1; });
      var tw=teamDay[team]||{}, lastWk=lastStatWeekAll;
      var miss=function(a,b){ var n=0; for(var k=a;k<=b&&k<=lastWk;k++){ if(tw[k]&&tw[k]<=lastPlayed&&!played[k]) n++; } return n; };
      var out=[];
      // injury report episodes: consecutive report weeks with the same body part
      var L=(injLog[id]||[]).slice().sort(function(a,b){ return a.wk-b.wk; }), ep=null;
      var rank={Out:3,Doubtful:2,Questionable:1};
      L.forEach(function(r){
        var part=r.part||"not listed";
        if(ep && r.wk<=ep.to+1 && ep.part===part){ ep.to=r.wk; if((rank[r.st]||0)>(rank[ep.worst]||0)) ep.worst=r.st; }
        else { ep={ part:part, from:r.wk, to:r.wk, worst:r.st }; out.push(ep); }
      });
      // reserve stints from the weekly roster
      var R=resWeeks[id]||{}, wks=Object.keys(R).map(Number).sort(function(a,b){return a-b;}), stint=null, stints=[];
      wks.forEach(function(k){
        var s=R[k], lab=s.st==="RES"?RES_LABEL[s.code]:null;
        if(lab){ if(stint && k<=stint.to+1 && stint.label===lab) stint.to=k; else { stint={label:lab,from:k,to:k,back:null}; stints.push(stint); } }
        else if(stint && stint.back==null && k>stint.to){ stint.back=k; stint.active=(s.st==="ACT"||s.st==="INA"); }
      });
      stints.forEach(function(s){
        if(s.back==null){ var nx2=wks.filter(function(k){ return k>s.to; })[0]; if(nx2!=null){ s.back=nx2; s.active=(R[nx2].st==="ACT"||R[nx2].st==="INA"); } }
      });
      stints.forEach(function(s){
        // attach to the injury episode that ran into it, if any
        var host=null; out.forEach(function(e){ if(!host && !e.res && e.part && e.from<=s.to+1 && e.to>=s.from-3) host=e; });
        if(!host){ host={ part:"", from:s.from, to:s.from, worst:"" }; out.push(host); }
        host.res=s; host.to=Math.max(host.to, s.back?s.back-1:s.to);
      });
      out.forEach(function(e){
        var start=e.res? Math.min(e.from,e.res.from) : e.from;
        e.missed=(e.res&&e.res.back&&!e.res.active)? 0 : miss(start, e.res&&!e.res.back? lastWk : e.to);
        var back=null; for(var k=e.to+1;k<=lastWk;k++){ if(played[k]){ back=k; break; } }
        e.back=back; e.fromDay=tw[e.from]||""; e.backDay=back?tw[back]||"":"";
        if(e.res){ e.res.fromDay=tw[e.res.from]||""; e.res.backDay=e.res.back?tw[e.res.back]||"":""; }
      });
      out.sort(function(a,b){ return Math.min(b.from,b.res?b.res.from:99)-Math.min(a.from,a.res?a.res.from:99); });   // newest first
      return out;
    };

    // ---- weekly stats: player logs + defense TDs/yards allowed ----
    var S=parseCSV(F.stats), sh=hdr(S), logs={}, def={}, teamWeeks={}, lastStatWeek=0;
    for(var i=1;i<S.length;i++){
      var s=S[i]; if(s[sh.season]!==season) continue;
      var st=s[sh.season_type]||"REG"; if(st!=="REG"&&st!=="POST") continue;
      var wk=num(s[sh.week]); lastStatWeek=Math.max(lastStatWeek,wk);
      var pg=(s[sh.position_group]||s[sh.position]||"").toUpperCase();
      var recTd=num(s[sh.receiving_tds]), rushTd=num(s[sh.rushing_tds]);
      var team=tm(s[sh.team]), opp=tm(s[sh.opponent_team]);
      (teamWeeks[team]=teamWeeks[team]||{})[wk]=1;
      var id=s[sh.player_id];
      if(id){ (logs[id]=logs[id]||[]).push({ wk:wk, tgt:num(s[sh.targets]), car:num(s[sh.carries]), td:recTd+rushTd, team:team, opp:opp,
        rec:num(s[sh.receptions]), ry:num(s[sh.receiving_yards]), ru:num(s[sh.rushing_yards]),
        cmp:num(s[sh.completions]), att:num(s[sh.attempts]), py:num(s[sh.passing_yards]), ptd:num(s[sh.passing_tds]), pint:num(s[sh.passing_interceptions]) }); }
      if(opp){
        var d=def[opp]||(def[opp]={games:{},WR:0,RB:0,TE:0,QB:0,recYds:0,rushYds:0});
        d.games[s[sh.game_id]||wk]=1;
        if(pg==="WR") d.WR+=recTd; else if(pg==="TE") d.TE+=recTd; else if(pg==="RB") d.RB+=recTd+rushTd; else if(pg==="QB") d.QB+=recTd+rushTd;   // QBs: rushing/receiving TDs only (passing TDs aren't anytime TDs)
        d.recYds+=num(s[sh.receiving_yards]); d.rushYds+=num(s[sh.rushing_yards]);
      }
    }

    var lastStatWeekAll=lastStatWeek;
    // ---- every game log we have (this season + up to two before) for game tables + history vs opponent ----
    var games={}, seasonsSeen={};
    var addGames=function(text){
      if(!text) return;
      var P=parseCSV(text), ph=hdr(P);
      for(var i=1;i<P.length;i++){
        var s=P[i], st=s[ph.season_type]||"REG"; if(st!=="REG"&&st!=="POST") continue;
        var id=s[ph.player_id], opp=tm(s[ph.opponent_team]); if(!id||!opp) continue;
        var yr=+s[ph.season]; seasonsSeen[yr]=1;
        (games[id]=games[id]||[]).push({ s:yr, wk:num(s[ph.week]), post:st==="POST", team:tm(s[ph.team]), opp:opp,
          tgt:num(s[ph.targets]), rec:num(s[ph.receptions]), ry:num(s[ph.receiving_yards]), rtd:num(s[ph.receiving_tds]),
          car:num(s[ph.carries]), ru:num(s[ph.rushing_yards]), utd:num(s[ph.rushing_tds]),
          cmp:num(s[ph.completions]), att:num(s[ph.attempts]), py:num(s[ph.passing_yards]), ptd:num(s[ph.passing_tds]), pint:num(s[ph.passing_interceptions]) });
      }
    };
    addGames(F.stats); addGames(F.prev); addGames(F.prev2);
    var hist={};
    Object.keys(games).forEach(function(id){
      games[id].sort(function(a,b){ return (b.s*100+b.wk)-(a.s*100+a.wk); });   // newest first
      var h=hist[id]={};
      games[id].forEach(function(x){ var o=h[x.opp]||(h[x.opp]={g:0,td:0}); o.g++; o.td+=x.rtd+x.utd; });
    });
    var histYears=Object.keys(seasonsSeen).length;

    // ---- expected TDs (usage + field position) from ffopportunity ----
    var xtd={}, hasEp=false;
    if(F.ep){
      var E=parseCSV(F.ep), eh=hdr(E);
      for(var i=1;i<E.length;i++){
        var e=E[i]; if(e[eh.season]!==season) continue;
        var id=e[eh.player_id]; if(!id) continue;
        var a=xtd[id]||(xtd[id]={g:0,x:0,wk:{}});
        var wk=e[eh.week]; if(!a.wk[wk]){ a.wk[wk]=1; a.g++; }
        a.x+=num(e[eh.rec_touchdown_exp])+num(e[eh.rush_touchdown_exp]);
        hasEp=true;
      }
    }

    // ---- defenses (regressed toward league average) ----
    var dteams=Object.keys(def), lg={WR:0,RB:0,TE:0,QB:0,g:0,rec:0,rush:0};
    dteams.forEach(function(t){ var d=def[t], g=Object.keys(d.games).length; d.g=g;
      lg.WR+=d.WR; lg.RB+=d.RB; lg.TE+=d.TE; lg.QB+=d.QB; lg.g+=g; lg.rec+=d.recYds; lg.rush+=d.rushYds; });
    var lgPer={ WR:lg.WR/(lg.g||1), RB:lg.RB/(lg.g||1), TE:lg.TE/(lg.g||1), QB:lg.QB/(lg.g||1) }, lgPass=lg.rec/((lg.rec+lg.rush)||1);
    var lgRecPg=lg.rec/(lg.g||1), lgRushPg=lg.rush/(lg.g||1);
    var K=4, defLines=[], defQb={};
    dteams.sort().forEach(function(t){
      var d=def[t], g=d.g||1;
      var reg=function(p){ return r2((d[p]+K*lgPer[p])/(g+K)); };
      var pass=d.recYds/((d.recYds+d.rushYds)||1);
      var funnel=Math.max(-1,Math.min(1,(pass-lgPass)/0.06));
      defLines.push([t,reg("WR"),reg("RB"),reg("TE"),0.55,r2(funnel)].join(","));
      defQb[t]=reg("QB");
    });

    // ---- team's most recent game weeks (to drop players who haven't been playing) ----
    var recentTeamWeeks={};
    Object.keys(teamWeeks).forEach(function(t){
      recentTeamWeeks[t]=Object.keys(teamWeeks[t]).map(Number).sort(function(a,b){return b-a;}).slice(0,3);
    });

    // ---- players ----
    var pool={WR:[],RB:[],TE:[],QB:[]};
    Object.keys(ros).forEach(function(id){
      // ACT = on the active roster; INA = game-day inactive last week (can play this week, so keep him, flagged)
      var p=ros[id]; if(p.status!=="ACT" && p.status!=="INA") return;
      var L=logs[id]; if(!L||!L.length) return;
      var nx=next[p.team]; if(!nx) return;                   // bye / no game left
      if(nx.week!==boardWeek) return;                        // only this NFL week's games (teams already done or on bye wait for next week)
      L.sort(function(a,b){return a.wk-b.wk;});
      // players who missed the team's last 3 games stay on the board, flagged with the week they last played
      var rw=recentTeamWeeks[p.team]||[], playedRecent=L.some(function(x){ return rw.indexOf(x.wk)>=0; });
      var lastWk=L[L.length-1].wk;
      var hist2=injuryHistory(id, L, p.team);
      var g=L.length, rec=L.slice(-recentGames);
      var sum=function(arr,k){ return arr.reduce(function(s,x){return s+x[k];},0); };
      var tpg=0.5*sum(L,"tgt")/g + 0.5*sum(rec,"tgt")/rec.length;
      var cpg=0.5*sum(L,"car")/g + 0.5*sum(rec,"car")/rec.length;
      var tdRate=sum(L,"td")/g;
      var blend=function(k){ return 0.5*sum(L,k)/g + 0.5*sum(rec,k)/rec.length; };   // season and last 4, half each
      var dd=def[nx.opp], dg=(dd&&dd.g)||0;
      var adj=function(v,lgv){ return (dd&&lgv>0)? Math.max(0.75,Math.min(1.3,((v+4*lgv)/(dg+4))/lgv)) : 1; };   // regressed yards allowed vs league
      var xa=xtd[id], xpg=(xa&&xa.g)? xa.x/xa.g : null;
      var injury=inj[id+"|"+nx.week]||"";
      var act = /^(out|doubtful)$/i.test(injury)? (injury.toLowerCase()==="out"?"OUT":"D") : (/^questionable$/i.test(injury)||p.status==="INA"?"Q":"1");
      var o={ id:id, name:p.name, team:p.team, opp:nx.opp, ha:nx.ha, day:nx.day, total:nx.total||avgTotal, tpg:tpg, cpg:cpg,
              td:tdRate, x:xpg, g:g, tds:sum(L,"td"), act:act, pos:p.pos, vs:(hist[id]&&hist[id][nx.opp])||null,
              lastWk:lastWk, missed:!playedRecent, ina:p.status==="INA", injHist:hist2,
              recpg:blend("rec"), rypg:blend("ry"), rupg:blend("ru"),
              dRec:adj(dd?dd.recYds:0,lgRecPg), dRush:adj(dd?dd.rushYds:0,lgRushPg) };
      if(p.pos==="QB"){ var lw=L.filter(function(x){ return x.wk===rw[0]; })[0]; o.lastAtt=lw?lw.att:0; o.cmppg=blend("cmp"); o.attpg=blend("att"); o.pypg=blend("py"); o.ptdpg=blend("ptd"); o.intpg=blend("pint"); }
      // every active WR, RB and TE with a game this season is kept; low-usage players just rank low
      o.sortv = p.pos==="RB" ? cpg+tpg*0.6+tdRate*3 : p.pos==="QB" ? o.attpg+cpg*2 : tpg+tdRate*4;   // QBs: starters (pass attempts) first
      if(!playedRecent) o.sortv-=100;   // keep league averages built from players who are playing
      pool[p.pos].push(o);
    });

    // quarterbacks: keep each team's starter (most pass attempts in its latest game), plus anyone else who threw 10+ that game;
    // if the starter is listed Out, his backup with the most attempts this season stays instead
    (function(){
      var byTeam={}; pool.QB.forEach(function(o){ (byTeam[o.team]=byTeam[o.team]||[]).push(o); });
      var keep=[];
      Object.keys(byTeam).forEach(function(t){
        var a=byTeam[t].slice().sort(function(x,y){ return (y.lastAtt-x.lastAtt) || (y.attpg-x.attpg); });
        var st=a[0]; keep.push(st);
        a.slice(1).forEach(function(o){ if(o.lastAtt>=10) keep.push(o); });
        if(st.act==="OUT"){ var nb=a.slice(1).filter(function(o){ return keep.indexOf(o)<0 && o.act!=="OUT"; }).sort(function(x,y){ return y.attpg-x.attpg; })[0]; if(nb) keep.push(nb); }
      });
      pool.QB=keep;
    })();

    // league averages for each position (the "1.0" of every multiplier)
    var avg={}, base={};
    ["WR","RB","TE","QB"].forEach(function(P){
      pool[P].sort(function(a,b){return b.sortv-a.sortv;});
      pool[P].forEach(function(o){ if(o.x==null) o.x=o.td; });   // no expected-TD row: fall back to actual TD rate
      var arr=pool[P].slice(0,P==="QB"?32:cap);                // QB averages come from the starters                              // league averages come from the regular top group
      var key=P.toLowerCase();
      avg[key]={ vol: r2(mean(arr.map(function(o){ return P==="RB"? o.cpg+o.tpg*0.6 : P==="QB"? o.cpg : o.tpg; }))),
                 rz:  Math.round(mean(arr.map(function(o){return o.x;}))*1000)/1000,
                 form:Math.round(mean(arr.map(function(o){return o.td;}))*1000)/1000,
                 defTd:r2(lgPer[P]) };
      // base = average anytime-TD rate (lambda) of the pool
      base[key]=Math.round(mean(arr.map(function(o){ return 0.5*o.td+0.5*o.x; }))*1000)/1000;
    });

    var line=function(o,P){
      var x=Math.round(o.x*1000)/1000, td=Math.round(o.td*1000)/1000;
      return (P==="RB"||P==="QB") ? [o.name,o.team,o.opp,r2(o.cpg),x,r2(o.tpg),td,o.total,o.act].join(",")
                      : [o.name,o.team,o.opp,r2(o.tpg),x,td,o.total,o.act].join(",");
    };
    var info={};
    ["WR","RB","TE","QB"].forEach(function(P){ pool[P].forEach(function(o){ var G=games[o.id]||[];
      info[o.name+"|"+o.team]={id:o.id,hs:(ros[o.id]&&ros[o.id].hs)||"",g:o.g,tds:o.tds,day:o.day,ha:o.ha,vs:o.vs,cpg:o.cpg,tpg:o.tpg,yrs:histYears,
        lastWk:o.lastWk,missed:o.missed,ina:o.ina,injHist:o.injHist,hasRw:hasRw,recpg:o.recpg,rypg:o.rypg,rupg:o.rupg,dRec:o.dRec,dRush:o.dRush,
        cmppg:o.cmppg,attpg:o.attpg,pypg:o.pypg,ptdpg:o.ptdpg,intpg:o.intpg,
        last5:G.slice(0,5), vs3:G.filter(function(x){ return x.opp===o.opp; }).slice(0,3)}; }); });

    return {
      ok:true,
      wr:pool.WR.map(function(o){return line(o,"WR");}).join("\n"),
      rb:pool.RB.map(function(o){return line(o,"RB");}).join("\n"),
      te:pool.TE.map(function(o){return line(o,"TE");}).join("\n"),
      qb:pool.QB.map(function(o){return line(o,"QB");}).join("\n"), defQb:defQb,
      def:defLines.join("\n"),
      avg:avg, base:base, avgTotal:avgTotal, info:info, games:weekGames,
      meta:{ season:season, hasPrev:!!F.prev, rosterWeek:rosWeek, statsThrough:lastStatWeek, lastGame:lastPlayed, week:boardWeek, hasEp:hasEp,
             counts:{wr:pool.WR.length,rb:pool.RB.length,te:pool.TE.length,qb:pool.QB.length} }
    };
  }
  return { build:build, parseCSV:parseCSV };
})();
/*BUILD-END*/
