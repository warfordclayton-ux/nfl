var W_DEFAULT={ rz:0.55, vol:0.15, def:0.6, tot:1.0, form:0.30, sch:1.0 };
var CFG = {
  base:{ wr:0.35, rb:0.47, te:0.28, qb:0.15 },
  avg:{
    wr:{ vol:6.7, rz:0.35, form:0.36, defTd:0.89 },
    te:{ vol:4.9, rz:0.27, form:0.29, defTd:0.43 },
    rb:{ vol:13.5, rz:0.44, form:0.50, defTd:0.91 },
    qb:{ vol:5.0, rz:0.13, form:0.15, defTd:0.16 }
  },
  avgTotal:22.5, lgRz:0.55,
  w:{ rz:W_DEFAULT.rz, vol:W_DEFAULT.vol, def:W_DEFAULT.def, tot:W_DEFAULT.tot, form:W_DEFAULT.form, sch:W_DEFAULT.sch }
};

var TEAMS=["ARI","ATL","BAL","BUF","CAR","CHI","CIN","CLE","DAL","DEN","DET","GB",
"HOU","IND","JAX","KC","LV","LAC","LAR","MIA","MIN","NE","NO","NYG","NYJ","PHI",
"PIT","SF","SEA","TB","TEN","WAS"];
function seed(i,n){ var x=Math.sin(i*12.9898+n*78.233)*43758.5453; return ((x%1)+1)%1; }
var DEF_SAMPLE = TEAMS.map(function(t,i){
  return [t,(0.60+seed(i,1)*0.60).toFixed(2),(0.60+seed(i,2)*0.60).toFixed(2),
    (0.25+seed(i,3)*0.40).toFixed(2),"0.60",(seed(i,5)*2-1).toFixed(2)].join(",");
}).join("\n");
var SAMPLE={
  wr:["Sample WR A,LAR,SF,10.8,0.70,0.72,26.5,1","Sample WR B,MIA,BUF,9.6,0.45,0.41,24.0,1",
      "Sample WR C,CIN,BAL,9.2,0.55,0.58,25.5,Q","Sample WR D,PHI,DAL,8.4,0.40,0.35,27.0,1"].join("\n"),
  te:["Sample TE A,KC,LV,7.2,0.50,0.52,27.5,1","Sample TE B,BAL,CIN,6.1,0.40,0.45,26.0,1"].join("\n"),
  rb:["Sample RB A,BAL,CIN,16.5,0.90,2.1,0.85,26.0,1","Sample RB B,PHI,DAL,17.2,0.80,3.4,0.78,27.0,1",
      "Sample RB C,DET,GB,15.8,0.70,3.9,0.74,28.5,OUT"].join("\n"),
  qb:["Sample QB A,BUF,MIA,7.2,0.40,0,0.45,27.0,1","Sample QB B,PHI,DAL,5.1,0.25,0,0.20,26.0,1"].join("\n")
};
var SCHEMA={
  wr:"Columns: name, team, opp, targets/g, xTD/g (red-zone role), TD/g, teamTotal, status (1 / Q / D / OUT)",
  te:"Columns: name, team, opp, targets/g, xTD/g (red-zone role), TD/g, teamTotal, status (1 / Q / D / OUT)",
  rb:"Columns: name, team, opp, carries/g, xTD/g (red-zone role), targets/g, TD/g, teamTotal, status (1 / Q / D / OUT)",
  qb:"Columns: name, team, opp, carries/g, rushing xTD/g, targets/g, rushing+receiving TD/g, teamTotal, status (1 / Q / D / OUT). Passing TDs don't count."
};

var posFilter=(function(){ try{ var v=localStorage.getItem("tdPos"); return /^(wr|rb|te|qb)$/.test(v)?v:"all"; }catch(e){ return "all"; } })();
var POS=["qb","wr","rb","te"], dataPos="wr", CSV={wr:"",rb:"",te:"",qb:""}, DEFQB={}, sortMode="game", onlyActive=true, query="";
var defMap={}, LIVE=null, SCH=null, LIVE_F=null, statusParts={main:"",scheme:""};
var openSet={};   // keep dropdowns open across re-renders

function parseDef(txt){
  var m={};
  txt.trim().split(/\n+/).forEach(function(l){
    var p=l.split(",").map(function(s){return s.trim();});
    if(p.length<6) return;
    m[p[0].toUpperCase()]={ wr:+p[1], rb:+p[2], te:+p[3], rz:+p[4], funnel:+p[5],
      blitz:p[6]!==undefined&&p[6]!==""?+p[6]:null, light:p[7]!==undefined&&p[7]!==""?+p[7]:null };
  });
  return m;
}
function fnum(x,d){ x=parseFloat(x); return isNaN(x)?d:x; }
function isAct(x){ if(x===undefined||x==="") return true; return !(/^(0|n|no|out|d|doubtful|ir)$/i.test((""+x).trim())); }
function injTag(x){ x=(""+(x||"")).trim().toUpperCase(); if(x==="Q"||x==="QUESTIONABLE") return "Q"; if(x==="D"||x==="DOUBTFUL") return "D"; if(/^(0|N|NO|OUT|IR)$/.test(x)) return "OUT"; return ""; }

function parsePlayers(txt,pos){
  var out=[];
  txt.trim().split(/\n+/).forEach(function(l){
    var p=l.split(",").map(function(s){return s.trim();});
    if(pos==="rb"||pos==="qb"){
      if(p.length<8) return;
      out.push({name:p[0],team:p[1],opp:(p[2]||"").toUpperCase(),cpg:fnum(p[3],0),
        rzCpg:fnum(p[4],0),tpg:fnum(p[5],0),tdRate:fnum(p[6],0),total:fnum(p[7],CFG.avgTotal),
        active:isAct(p[8]),tag:injTag(p[8])});
    } else {
      if(p.length<7) return;
      out.push({name:p[0],team:p[1],opp:(p[2]||"").toUpperCase(),tpg:fnum(p[3],0),
        rzTpg:fnum(p[4],0),tdRate:fnum(p[5],0),total:fnum(p[6],CFG.avgTotal),active:isAct(p[7]),tag:injTag(p[7])});
    }
  });
  return out;
}

function factor(r,w){ return Math.pow(Math.max(0.05,r),w); }
function compute(pl,pos,info){
  var a=CFG.avg[pos], w=CFG.w;
  var d=defMap[pl.opp]||{wr:a.defTd,rb:a.defTd,te:a.defTd,rz:CFG.lgRz,funnel:0};
  var volRaw,rzRaw;
  if(pos==="rb"){ volRaw=(pl.cpg+pl.tpg*0.6)/a.vol; rzRaw=pl.rzCpg/a.rz; }
  else if(pos==="qb"){ volRaw=pl.cpg/a.vol; rzRaw=pl.rzCpg/a.rz; }   // QBs: only rushing (and the odd catch) counts
  else { volRaw=pl.tpg/a.vol; rzRaw=pl.rzTpg/a.rz; }
  var volMult=factor(volRaw,w.vol), rzMult=factor(rzRaw,w.rz), formMult=factor(pl.tdRate/a.form,w.form);
  var oppMult=volMult*rzMult*formMult;
  var defAllow=pos==="qb"? (DEFQB[pl.opp]!=null?DEFQB[pl.opp]:a.defTd) : d[pos];
  var tdMult=factor(defAllow/a.defTd,w.def);
  var sign=(pos==="rb"||pos==="qb")?-1:1;
  var funMult=(1+0.15*sign*(d.funnel||0)*Math.min(1,w.def+0.2));
  var rzDef=(d.rz>0?d.rz:CFG.lgRz), rzMultD=factor(rzDef/CFG.lgRz,w.def*0.5);
  var defMult=tdMult*funMult*rzMultD;
  var totMult=factor(pl.total/CFG.avgTotal,w.tot);
  // scheme fit: the player's own splits vs what this defense does most
  var sf=null;
  if(SCH && info && info.id && pos!=="qb"){
    var role=pos==="rb"? (pl.cpg/((pl.cpg+pl.tpg)||1)) : null;
    sf=SCHEME.fit(SCH,info.id,pos,pl.opp,role);
  }
  var schMult=sf?factor(sf.fit,w.sch):1;
  var core=CFG.base[pos]*oppMult*defMult*totMult;
  var lam=Math.max(0.02,Math.min(2.0,core*schMult));
  var lam0=Math.max(0.02,Math.min(2.0,core));
  return {lam:lam,prob:1-Math.exp(-lam),prob0:1-Math.exp(-lam0),oppMult:oppMult,defMult:defMult,totMult:totMult,
    volMult:volMult,rzMult:rzMult,formMult:formMult,defAllow:defAllow,funnel:d.funnel||0,rzDef:rzDef,
    tdMult:tdMult,funMult:funMult,rzMultD:rzMultD,schMult:schMult,sf:sf};
}
function american(p){ if(p<=0)return"—"; if(p>=0.999)return"cashed"; return p>=0.5?"-"+Math.round(p/(1-p)*100):"+"+Math.round((1-p)/p*100); }
function probColor(p){ return p>=0.45?"var(--accent)":p>=0.33?"var(--sky)":p>=0.22?"var(--gold)":"var(--mut)"; }
function matchup(dm){
  if(dm>=1.15) return {l:"SMASH matchup",c:"t-teal"};
  if(dm>=1.05) return {l:"GOOD matchup",c:"t-sky"};
  if(dm>=0.95) return {l:"NEUTRAL",c:"t-slate"};
  return {l:"TOUGH matchup",c:"t-rose"};
}
function schemeTag(sf,w){
  if(!sf) return "";
  var pct=Math.round((Math.pow(sf.fit,w)-1)*100);
  if(pct>=4) return '<span class="tg t-teal">SCHEME +'+pct+'%</span>';
  if(pct<=-4) return '<span class="tg t-rose">SCHEME '+pct+'%</span>';
  return "";
}
// a player who has scored shows a check and the model's pregame TD % instead of 100%
function hit(p){ return !!(p&&p._live&&p._live.st.td>0); }
function pctTxt(p){ var c=p._c; return hit(p)? '✓ '+Math.round((c.preProb!=null?c.preProb:c.prob)*100)+'%' : Math.round(c.prob*100)+'%'; }
function pctCol(p){ return hit(p)? 'var(--hit)' : probColor(p._c.prob); }
function oddsTxt(p){ return hit(p)? 'pregame' : american(p._c.prob); }
function pctS(x){ return Math.round(x*100)+"%"; }
function ord(n){ var s=["th","st","nd","rd"], v=n%100; return n+(s[(v-20)%10]||s[v]||s[0]); }
function esc(s){ return (""+(s==null?"":s)).replace(/[&<>"]/g,function(c){return{"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c];}); }
// kickoff time ("13:00", Eastern) to a UTC timestamp; checks EST vs EDT for that date
function kickoffMs(day,time){
  if(!day) return null; var m=/^(\d{1,2}):(\d{2})/.exec(time||""); if(!m) return null;
  var y=+day.slice(0,4), mo=+day.slice(5,7)-1, d=+day.slice(8,10), h=+m[1], mi=+m[2];
  for(var off=5;off>=4;off--){ var t=Date.UTC(y,mo,d,h+off,mi);
    try{ var hh=+new Date(t).toLocaleString("en-US",{timeZone:"America/New_York",hour:"numeric",hour12:false})%24; if(hh===h) return t; }catch(e){ return Date.UTC(y,mo,d,h+5,mi); } }
  return Date.UTC(y,mo,d,h+5,mi);
}
function fmtKick(time){ var m=/^(\d{1,2}):(\d{2})/.exec(time||""); if(!m) return time||""; var h=+m[1]; return ((h%12)||12)+':'+m[2]+' '+(h<12?'AM':'PM'); }
function fmtDay(d){ if(!d) return ""; var t=new Date(d+"T12:00:00"); return isNaN(t)?d:t.toLocaleDateString("en-US",{weekday:"short",month:"short",day:"numeric"}); }
function cell(k,v,sub){ return '<div class="cell"><div class="k">'+k+'</div><div class="v">'+v+(sub?' <small>'+sub+'</small>':'')+'</div></div>'; }

function dropdown(p,c,x){
  var h="", pos=p.pos;
  // this week
  var mg=matchup(c.defMult);
  var inj = p.tag==="OUT"?'<span class="tg t-rose">OUT</span>':p.tag==="D"?'<span class="tg t-rose">DOUBTFUL</span>':p.tag==="Q"?'<span class="tg t-gold">'+(x.ina?'INACTIVE LAST GAME':'QUESTIONABLE')+'</span>':"";
  if(x.missed && x.lastWk) inj+='<span class="tg t-gold">LAST PLAYED WK '+x.lastWk+'</span>';
  h+='<div class="tags ddtags"><span class="tg '+mg.c+'">'+mg.l+'</span>'+schemeTag(c.sf,CFG.w.sch)+inj+'</div>';
  var wxo=WX[gameKeyFor(p,x)], wtx=(wxo&&!wxo.err)?wxText(wxo):"";
  h+='<div class="blk"><h4>This week</h4><div class="grid">'
    +cell("Opponent",(x.ha||"vs")+" "+esc(p.opp),x.day?fmtDay(x.day):"")
    +(wtx?cell("Kickoff weather",(WX[gameKeyFor(p,x)].indoor?"🏟️":WX[gameKeyFor(p,x)].icon||"")+" "+(WX[gameKeyFor(p,x)].temp!=null?WX[gameKeyFor(p,x)].temp+"°F":""),esc(wtx)):"")
    +cell("Team total",p.total,"Vegas")
    +cell("Status",p.tag==="OUT"?"Out":p.tag==="D"?"Doubtful":p.tag==="Q"?"Questionable":"Active")
    +cell("Fair odds",american(c.prob),(c.prob>=0.999?"he scored":(1/c.prob).toFixed(2)+" dec"))
    +'</div></div>';
  if(p._live){ var L=p._live, st=L.st;
    var lg=pos==="qb"? cell("Passing",(st.cmp||0)+"/"+(st.att||0),(st.py||0)+" yds")+cell("Pass TD",st.ptd||0,(st.pint||0)+" INT")+cell("Carries",st.car)+cell("Rush yds",st.ru)+cell("Rush/rec TDs",st.td)
      : (pos==="rb"?cell("Carries",st.car)+cell("Rush yds",st.ru):'')+cell("Catches",st.rec,st.tgt?"of "+st.tgt+" targets":"")+cell("Rec yds",st.ry)+cell("TDs",st.td)
      +cell("Game left",Math.round(L.left*100)+"%",esc(qtrLabel(L.box)))+cell("TD odds at kickoff",pctS(c.preProb));
    h+='<div class="blk"><h4>Live so far</h4><div class="grid">'+lg+'</div><p class="note">From ESPN\'s live box score, refreshed every minute. '
      +(st.td?'He has scored, so his anytime TD has cashed.':'His TD odds now count only the time left: kickoff expected TDs × '+Math.round(L.left*100)+'% of the game left.')
      +' Projections are what he has so far plus his pre-game projection for the time left.</p></div>'; }
  var pr=project(p,x);
  if(pr){
    var pg=pos==="qb"? cell("Pass yds",Math.round(pr.py),"avg "+Math.round(x.pypg||0))+cell("Pass TD",f1(pr.ptd),"avg "+f1(x.ptdpg||0))+cell("Rush yds",Math.round(pr.ru),"avg "+Math.round(x.rupg))
          : pos==="rb"? cell("Rush yds",Math.round(pr.ru),"avg "+Math.round(x.rupg))+cell("Receptions",f1(pr.rec),"avg "+f1(x.recpg))+cell("Rec yds",Math.round(pr.ry),"avg "+Math.round(x.rypg))
                     : cell("Receptions",f1(pr.rec),"avg "+f1(x.recpg))+cell("Rec yds",Math.round(pr.ry),"avg "+Math.round(x.rypg));
    if(pos==="qb") pg+=cell("Opp run yds allowed","×"+x.dRush.toFixed(2),"vs league");
    pg+=cell("Opp yards allowed",(pos==="rb"?"run ×"+x.dRush.toFixed(2):"pass ×"+x.dRec.toFixed(2)),"vs league");
    pg+=cell("Weather",(pos==="rb"?"run ×"+pr.we.run.toFixed(2):"pass ×"+pr.we.pass.toFixed(2)),esc(pr.we.note||"no forecast yet"));
    pg+=cell("Team total ×",pr.tot.toFixed(2),"Vegas")+cell("Scheme ×",pr.sch.toFixed(2),"half strength");
    h+='<div class="blk"><h4>Stat projection</h4><div class="grid">'+pg+'</div>'
      +'<p class="note">Season and last-4-game averages (half each), scaled by how many yards '+esc(p.opp)+' allows against the pass or run, the Vegas team total, his scheme fit and the kickoff weather.</p></div>';
  }
  // data
  var g='';
  if(pos==="qb"){ g+=cell("Pass att / g",f1(x.attpg||0),f1(x.cmppg||0)+" comp")+cell("Pass yds / g",Math.round(x.pypg||0),f1(x.ptdpg||0)+" TD · "+f1(x.intpg||0)+" INT")+cell("Carries / g",p.cpg)+cell("Expected rush TD / g",p.rzCpg); }
  else if(pos==="rb"){ g+=cell("Carries / g",p.cpg)+cell("Targets / g",p.tpg)+cell("Expected TD / g",p.rzCpg); }
  else { g+=cell("Targets / g",p.tpg)+cell("Expected TD / g",p.rzTpg); }
  g+=cell("TD / g",p.tdRate,x.g?x.tds+" in "+x.g+" G":"");
  g+=cell("vs "+esc(p.opp)+(x.yrs>1?" ("+x.yrs+" yrs)":""),x.vs?x.vs.td+" TD":"—",x.vs?"in "+x.vs.g+" G":"no games");
  h+='<div class="blk"><h4>Season data</h4><div class="grid">'+g+'</div>'+(pos==="qb"?'<p class="note">For a quarterback, anytime TD means he runs or catches a touchdown himself. Touchdown passes don\'t count, so his odds come from his rushing.</p>':'')+'</div>';
  // game logs: last 3 against this opponent, then last 5 games
  h+='<div class="blk"><h4>Last 3 vs '+esc(p.opp)+'</h4>'+gameTable(x.vs3,false,"No games against "+esc(p.opp)+" in the last "+(x.yrs||1)+" seasons.",pos==='rb'?true:pos==='qb'?'qb':false)+'</div>';
  h+='<div class="blk"><h4>Last 5 games</h4>'+gameTable(x.last5,true,"No game logs yet.",pos==='rb'?true:pos==='qb'?'qb':false)+'</div>';
  // scheme
  var d=defMap[p.opp]||{};
  h+='<div class="blk"><h4>'+esc(p.opp)+' defensive scheme</h4>';
  if(SCH && SCH.def[p.opp]){
    var sd=SCH.def[p.opp], L=SCH.lg, sg='';
    sg+=cell("Blitz rate",pctS(sd.blitz),ord(sd.blitzRank)+" · lg "+pctS(L.blitz));
    if(pos==="rb") sg+=cell("Light boxes",pctS(sd.light),ord(sd.lightRank)+" · lg "+pctS(L.light));
    sg+=cell("Red-zone TD% allowed",pctS(sd.rzRaw),ord(sd.rzRank)+" · "+sd.trips+" trips");
    sg+=cell("Leans",(d.funnel||0)>0.15?"Pass funnel":(d.funnel||0)<-0.15?"Run funnel":"Balanced","by yards allowed");
    h+='<div class="grid">'+sg+'</div>';
    var sf=c.sf;
    if(sf){
      var lines=[];
      if(sf.rec && (sf.rec.tb+sf.rec.tn)>0) lines.push('He draws <b>'+pctS(sf.rec.sb)+'</b> of targets on blitzes ('+sf.rec.tb+') and <b>'+pctS(sf.rec.sn)+'</b> without one ('+sf.rec.tn+').');
      if(sf.rush) lines.push('He averages <b>'+(sf.rush.ypcL==null?"—":sf.rush.ypcL.toFixed(1))+'</b> yards a carry vs light boxes ('+sf.rush.cl+') and <b>'+(sf.rush.ypcS==null?"—":sf.rush.ypcS.toFixed(1))+'</b> vs 7+ in the box ('+sf.rush.cs+'). League: '+L.ypcLight.toFixed(1)+' and '+L.ypcLoaded.toFixed(1)+'.');
      var pct=Math.round((c.schMult-1)*100);
      lines.push('Scheme fit <b>×'+c.schMult.toFixed(2)+'</b>: '+(pct===0?"no change":(pct>0?"+":"")+pct+"%")+' to his TD odds. Without it: <b>'+(c.prob0*100).toFixed(1)+'%</b>.');
      h+='<p class="note">'+lines.join(' ')+'</p>';
    } else h+='<p class="note">Not enough charted snaps for his own splits, so scheme stays neutral.</p>';
  } else h+='<p class="note">'+(SCH?"No charting for this defense yet.":"Scheme data still loading…")+'</p>';
  h+='</div>';
  // injury history this season
  h+='<div class="blk"><h4>Injury history ('+(LIVE&&LIVE.meta?LIVE.meta.season:"")+')</h4>'+injuryBlock(x)+'</div>';
  // values / math
  h+='<div class="blk"><h4>Values</h4><div class="math">'
    +'λ expected TDs <b>'+c.lam.toFixed(3)+'</b> → <b>'+(c.prob*100).toFixed(1)+'%</b><br>'
    +'base <b>'+CFG.base[pos].toFixed(3)+'</b><br>'
    +'× opportunity <b>'+c.oppMult.toFixed(2)+'</b> (red zone '+c.rzMult.toFixed(2)+' · volume '+c.volMult.toFixed(2)+' · TD rate '+c.formMult.toFixed(2)+')<br>'
    +'× matchup <b>'+c.defMult.toFixed(2)+'</b> (TDs allowed '+c.defAllow.toFixed(2)+'/g '+c.tdMult.toFixed(2)+' · funnel '+c.funMult.toFixed(2)+' · red zone '+c.rzMultD.toFixed(2)+')<br>'
    +'× scheme fit <b>'+c.schMult.toFixed(2)+'</b><br>'
    +'× team total <b>'+c.totMult.toFixed(2)+'</b>'
    +'</div></div>';
  return h;
}

function wkDay(w,d){ return "Wk "+w+(d?" ("+fmtDay(d).replace(/^\w+, /,"")+")":""); }
function injuryBlock(x){
  var H=x.injHist;
  if(!H) return '<p class="note">Injury history still loading…</p>';
  var lines=H.map(function(e){
    var t;
    if(e.part){
      t='<b>'+esc(e.part.charAt(0).toUpperCase()+e.part.slice(1))+'</b>: ';
      if(e.res && e.res.from<e.from) t+='on the '+esc(e.res.label)+' from '+wkDay(e.res.from,e.res.fromDay)+'; first on the injury report '+wkDay(e.from,e.fromDay);
      else t+='first on the injury report '+wkDay(e.from,e.fromDay);
      if(e.worst) t+=', listed as high as '+esc(e.worst);
      t+='.';
      if(e.res && e.res.from>=e.from) t+=' Placed on '+esc(e.res.label)+' '+wkDay(e.res.from,e.res.fromDay)+'.';
    } else {
      t='<b>'+esc(e.res.label.charAt(0).toUpperCase()+e.res.label.slice(1))+'</b> from '+wkDay(e.res.from,e.res.fromDay)+' (injury not listed).';
    }
    if(e.res) t+=' '+(e.res.back? (e.res.active?'Activated back to the roster ':'Came off the list ')+wkDay(e.res.back,e.res.backDay)+'.' : 'Still on it.');
    if(!e.res || e.res.active) t+=' '+(e.missed?'Missed '+e.missed+(e.missed===1?' game':' games'):'Missed no games')+'.';
    if(e.missed && (!e.res || e.res.back)) t+= e.back? ' Back in a game '+wkDay(e.back,e.backDay)+'.' : ' Hasn\'t played since.';
    return '<li>'+t+'</li>';
  });
  var note=x.hasRw?'':' Injured reserve dates weren\'t available this time, so only the weekly injury report is shown.';
  if(!lines.length) return '<p class="note">Not on this season\'s injury report or injured reserve.'+note+'</p>';
  return '<ul class="inj">'+lines.join("")+'</ul><p class="note">From the weekly NFL injury reports and roster status by week. Dates are his team\'s game that week.'+note+'</p>';
}
function gameLabel(gm){
  var cur=LIVE&&LIVE.meta?+LIVE.meta.season:0;
  return (gm.s!==cur?"'"+String(gm.s).slice(2)+" ":"")+(gm.post?"Playoff ":"Wk ")+gm.wk;
}
function gameTable(list,showOpp,empty,rb){
  if(!list||!list.length) return '<p class="note">'+empty+'</p>';
  var head='<tr><th>Game</th>'+(showOpp?'<th>Opp</th>':'')
    +(rb==='qb'?'<th>Cmp/Att</th><th>Pass</th><th>Pass TD</th><th>Car</th><th>Rush</th>':rb?'<th>Car</th><th>Rush</th><th>Rec</th><th>Rec yds</th>':'<th>Tgt</th><th>Rec</th><th>Yds</th>')+'<th>'+(rb==='qb'?'Rush TD':'TD')+'</th></tr>';
  var body=list.map(function(gm){
    var td=gm.rtd+gm.utd;
    return '<tr><td>'+gameLabel(gm)+'</td>'+(showOpp?'<td>'+esc(gm.opp)+'</td>':'')
      +(rb==='qb'?'<td>'+(gm.cmp||0)+'/'+(gm.att||0)+'</td><td>'+(gm.py||0)+'</td><td>'+(gm.ptd||0)+'</td><td>'+gm.car+'</td><td>'+gm.ru+'</td>':rb?'<td>'+gm.car+'</td><td>'+gm.ru+'</td><td>'+gm.rec+'</td><td>'+gm.ry+'</td>':'<td>'+gm.tgt+'</td><td>'+gm.rec+'</td><td>'+gm.ry+'</td>')
      +'<td class="'+(td>0?'td':'')+'">'+td+'</td></tr>';
  }).join("");
  return '<div class="gt"><table>'+head+body+'</table></div>';
}

// stat projection: season and last-4 averages, scaled by the opponent's yards allowed and the Vegas team total
// weather at kickoff: wind, rain or snow and cold cut passing; bad weather leans teams toward the run
function wxEffect(w){
  if(!w || w.indoor || w.err || w.temp==null) return {pass:1,run:1,note:w&&w.indoor?"indoors, no effect":""};
  var pass=1, run=1, why=[];
  if(w.wind>10){ var cut=Math.min(0.18,(w.wind-10)*0.008); pass-=cut; run+=cut*0.4; why.push("wind "+w.wind+" mph"); }
  if(w.pop>=50){ if(w.snow){ pass-=0.08; run+=0.03; why.push("snow likely"); } else { pass-=0.04; run+=0.02; why.push("rain likely"); } }
  if(w.temp<=25){ pass-=0.03; why.push(w.temp+"°F"); }
  if(w.retract){ pass=1-(1-pass)/2; run=1+(run-1)/2; }   // roof may close: count half
  return {pass:pass,run:run,note:why.length?why.join(", ")+(w.retract?" (roof may close, half weight)":""):"no weather effect"};
}
// live game status from the scoreboard feed: SCORES[away|home] = {state:"pre"|"in"|"post", done}
var SCORES=null, scoreTimer=null;
function loadScores(){
  if(!LIVE||!LIVE.meta) return;
  var type=((LIVE.games&&LIVE.games[0]&&LIVE.games[0].type)||"REG")==="REG"?2:3;
  fetch("/api/scores?season="+LIVE.meta.season+"&week="+LIVE.meta.week+"&type="+type)
    .then(function(r){ return r.ok?r.json():null; })
    .then(function(d){ if(!d||!d.ok) return null; var m={}; d.games.forEach(function(g){ m[g.away+"|"+g.home]=g; }); SCORES=m;
      var live=d.games.filter(function(g){ return g.state==="in" && g.id; });
      Object.keys(LIVEBOX).forEach(function(k){ if(!live.some(function(g){ return g.away+"|"+g.home===k; })) delete LIVEBOX[k]; });
      return Promise.all(live.map(function(g){
        return fetch("/api/live?event="+g.id).then(function(r){ return r.ok?r.json():null; })
          .then(function(b){ if(b&&b.ok) LIVEBOX[g.away+"|"+g.home]=liveBox(b,g); }).catch(function(){});
      })).then(function(){ return live.length; });
    })
    .then(function(n){ render(); clearTimeout(scoreTimer); scoreTimer=setTimeout(loadScores,n?60000:120000); })
    .catch(function(){ clearTimeout(scoreTimer); scoreTimer=setTimeout(loadScores,120000); });
}
// live box score for one game: stats so far by player, and the share of the game left (0 to 1)
var LIVEBOX={};
function normName(n){ return (""+n).toLowerCase().replace(/\b(jr|sr|ii|iii|iv|v)\b\.?/g,"").replace(/[^a-z]/g,""); }
function liveBox(b,g){
  var per=b.period||g.period||0, m=/^(\d+):(\d\d)/.exec(b.clock||g.clock||""), clk=m?(+m[1])+(+m[2])/60:0;
  var left=per<=0?60: per<=4? (4-per)*15+clk : clk;   // minutes left in the game (overtime counts only its own clock)
  var ps={}; (b.players||[]).forEach(function(x){ ps[normName(x.name)+"|"+x.team]=x; ps["*"+normName(x.name)]=x; });
  return { period:per, clock:b.clock||g.clock||"", detail:b.detail||g.detail||"", score:b.score||{}, players:ps, left:Math.max(0,Math.min(1,left/60)) };
}
function liveFor(p,x){
  if(!x||!x.day) return null; var k=gameKeyFor(p,x).split("|"), lb=LIVEBOX[k[1]+"|"+k[2]]; if(!lb) return null;
  var st=lb.players[normName(p.name)+"|"+p.team]||lb.players["*"+normName(p.name)]||{car:0,ru:0,rec:0,ry:0,tgt:0,td:0,cmp:0,att:0,py:0,ptd:0,pint:0};
  return { st:st, left:lb.left, box:lb };
}
function qtrLabel(lb){ if(/half/i.test(lb.detail)) return "Halftime"; if(lb.period>4) return "OT "+lb.clock; return "Q"+lb.period+" "+lb.clock; }
// where a game stands: "final" (off the board), "live" (bottom of the list) or "" (still to come)
var FINAL_CUTOFF=4.5*3600e3;   // used only if the scoreboard feed can't be read
function gameState(day,away,home,time){
  var sc=SCORES&&SCORES[away+"|"+home];
  if(sc){ if(sc.done||sc.state==="post") return "final"; if(sc.state==="in") return "live"; return ""; }
  var ko=kickoffMs(day,time); if(ko==null) return "";
  var since=Date.now()-ko; return since>=FINAL_CUTOFF?"final":since>=0?"live":"";
}
function gameKeyFor(p,x){ var home=x.ha==="@"?p.opp:p.team, away=x.ha==="@"?p.team:p.opp; return (x.day||"")+"|"+away+"|"+home; }
function project(p,x){
  if(!x||x.recpg==null) return null;
  var tot=Math.pow(Math.max(0.5,(p.total||CFG.avgTotal)/CFG.avgTotal),0.5);
  var we=wxEffect(WX[gameKeyFor(p,x)]);
  var sch=(p._c&&p._c.schMult)?Math.pow(p._c.schMult,0.5):1;   // scheme fit, at half strength for yards
  var pass=Math.pow(x.dRec||1,0.6)*tot*we.pass*sch, run=Math.pow(x.dRush||1,0.6)*tot*we.run*sch;
  var out={ rec:x.recpg*(1+(pass-1)*0.6), ry:x.rypg*pass, ru:x.rupg*run, we:we, tot:tot, sch:sch };
  if(p.pos==="qb"){ out.py=(x.pypg||0)*pass; out.ptd=(x.ptdpg||0)*Math.pow(x.dRec||1,0.3)*tot*we.pass; out.att=x.attpg||0; }
  if(p._live){ var L=p._live, st=L.st; out.pre={rec:out.rec,ry:out.ry,ru:out.ru,py:out.py};
    out.rec=st.rec+out.rec*L.left; out.ry=st.ry+out.ry*L.left; out.ru=st.ru+out.ru*L.left; out.live=true;
    if(p.pos==="qb"){ out.py=(st.py||0)+out.py*L.left; out.ptd=(st.ptd||0)+out.ptd*L.left; } }
  return out;
}
function f1(v){ return (Math.round(v*10)/10).toFixed(1); }
function projLine(p,x){
  var pr=project(p,x); if(!pr) return "";
  if(p.pos==="qb"){
    if(p._live){ var sq=p._live.st;
      return '<div class="proj lvline"><b>Live</b> '+(sq.cmp||0)+'/'+(sq.att||0)+' · '+(sq.py||0)+' pass yds · '+sq.ru+' rush'+(sq.td?' · <b>'+sq.td+' TD</b>':'')+' <span class="arr">→</span> '+Math.round(pr.py)+' pass · '+Math.round(pr.ru)+' rush</div>'; }
    return '<div class="proj">Proj: '+Math.round(pr.py)+' pass yds · '+f1(pr.ptd)+' pass TD · '+Math.round(pr.ru)+' rush yds</div>';
  }
  var parts = p.pos==="rb" ? [Math.round(pr.ru)+' rush yds', f1(pr.rec)+' rec', Math.round(pr.ry)+' rec yds']
                           : [f1(pr.rec)+' rec', Math.round(pr.ry)+' yds'];
  if(p._live){ var st=p._live.st;
    var now = p.pos==="rb" ? [st.ru+' rush', st.rec+' rec', st.ry+' yds'] : [st.rec+' rec', st.ry+' yds'];
    var fin = p.pos==="rb" ? [Math.round(pr.ru)+' rush', f1(pr.rec)+' rec'] : [f1(pr.rec)+' rec', Math.round(pr.ry)+' yds'];
    return '<div class="proj lvline"><b>Live</b> '+now.join(' · ')+(st.td?' · <b>'+st.td+' TD</b>':'')+' <span class="arr">→</span> '+fin.join(' · ')+'</div>'; }
  return '<div class="proj">Proj: '+parts.join(' · ')+'</div>';
}
// round headshot with a ring; initials when the roster has no photo
function avatar(p,x,sz){ sz=sz||96;
  var ini=esc(p.name.split(/\s+/).filter(function(w){ return /^[A-Za-z]/.test(w) && !/^(Jr|Sr|II|III|IV)\.?$/.test(w); }).slice(0,2).map(function(w){ return w.charAt(0); }).join("").toUpperCase());
  return '<span class="av" data-i="'+ini+'">'+(x.hs?'<img src="'+esc(x.hs.replace("/f_auto,q_auto/","/f_auto,q_auto,w_"+sz+",h_"+sz+",c_thumb,g_face/"))+'" alt="" loading="lazy" onerror="this.remove()">':'')+'</span>';
}
function row(p,i,info){
  var c=p._c, x=info[p.name+"|"+p.team]||{}, mg=matchup(c.defMult), key=p.pos+"|"+p.name+"|"+p.team;
  var inj = p.tag==="OUT"?'<span class="tg t-rose">OUT</span>':p.tag==="D"?'<span class="tg t-rose">DOUBTFUL</span>':p.tag==="Q"?'<span class="tg t-gold">'+(x.ina?'INACTIVE LAST GAME':'Q')+'</span>':"";
  if(x.missed && x.lastWk) inj+='<span class="tg t-gold">LAST PLAYED WK '+x.lastWk+'</span>';
  if(p._live && p._live.st.td) inj='<span class="tg t-scored">SCORED</span>'+inj;
  // slim card: name with position and status, one projection line; matchup, scheme and injury details live in the dropdown
  var flag = p._live&&p._live.st.td ? '<span class="tg t-scored">SCORED</span>' : p.tag==="OUT"?'<span class="fl fl-r">OUT</span>':p.tag==="D"?'<span class="fl fl-r">D</span>':p.tag==="Q"?'<span class="fl fl-g">Q</span>':"";
  return '<details class="pc'+(i<15?' top15':'')+'" data-k="'+esc(key)+'"'+(openSet[key]?' open':'')+'>'
    +'<summary><span class="rank">'+(i+1)+'</span>'+avatar(p,x)
    +'<div class="mid"><div class="nm"><span class="nmt">'+esc(p.name)+'</span><span class="ps">'+p.pos.toUpperCase()+'</span>'+flag+'</div>'
    +(sortMode!=="game"?'<div class="sub">'+esc(p.team)+' '+(x.ha||"vs")+' '+esc(p.opp)+(x.day?' · '+fmtDay(x.day):'')+'</div>':'')
    +projLine(p,x)+'</div>'
    +'<div class="pr'+(hit(p)?' hitpr':'')+'"><div class="pv" style="color:'+pctCol(p)+'">'+pctTxt(p)+'</div><div class="po">'+oddsTxt(p)+'</div></div>'
    +'<span class="chev">›</span></summary>'
    +'<div class="dd" data-lazy="1"></div></details>';
}

// short projection for a card in a swipe row
function cardProj(p,x){
  var pr=project(p,x); if(!pr) return "";
  if(p._live){ var st=p._live.st;
    return '<span class="cpl"><b>Now</b> '+(p.pos==="qb"? (st.py||0)+' pass · '+st.ru+' rush' : p.pos==="rb"? st.ru+' rush · '+st.rec+' rec' : st.rec+' rec · '+st.ry+' yds')+'</span>'; }
  return '<span class="cpj">'+(p.pos==="qb"? Math.round(pr.py)+' pass · '+Math.round(pr.ru)+' rush' : p.pos==="rb"? Math.round(pr.ru)+' rush · '+f1(pr.rec)+' rec' : f1(pr.rec)+' rec · '+Math.round(pr.ry)+' yds')+'</span>';
}
function flagOf(p){ return p._live&&p._live.st.td ? '<span class="fl fl-s">SCORED</span>' : p.tag==="OUT"?'<span class="fl fl-r">OUT</span>':p.tag==="D"?'<span class="fl fl-r">D</span>':p.tag==="Q"?'<span class="fl fl-g">Q</span>':""; }
function pcard(p,i,info){
  var c=p._c, x=info[p.name+"|"+p.team]||{}, key=p.pos+"|"+p.name+"|"+p.team;
  return '<button type="button" class="pcard opensheet'+(i<3?' hot':'')+(p._live&&p._live.st.td?' scored':'')+'" data-k="'+esc(key)+'" aria-label="'+esc(p.name+(hit(p)?', scored, pregame '+pctTxt(p).replace('✓ ',''):', '+pctTxt(p)+' to score')+'. Open details')+'">'
    +'<span class="rk">'+(i+1)+'</span>'+avatar(p,x,160)
    +'<span class="cn">'+esc(p.name)+'</span>'
    +'<span class="cm"><span class="ps">'+p.pos.toUpperCase()+'</span>'+esc(p.team)+flagOf(p)+'</span>'
    +'<span class="cp" style="color:'+pctCol(p)+'">'+pctTxt(p)+'</span>'
    +'<span class="co">'+oddsTxt(p)+'</span>'
    +cardProj(p,x)+'</button>';
}
// featured game: the live game if one is on, otherwise the next kickoff
function heroHtml(g,info){
  var sc=g.lb? g.away+' '+(g.lb.score[g.away]||0)+'  ·  '+g.home+' '+(g.lb.score[g.home]||0) : '';
  var lab=g.past? '<span class="hlive"><i class="dot"></i>Live now</span>'+(g.lb?'<span class="hq">'+esc(qtrLabel(g.lb))+'</span>':'')
                : '<span class="hnext">Next up</span><span class="hq">'+esc((g.day?fmtDay(g.day):'')+(g.time?' · '+fmtKick(g.time)+' ET':''))+'</span>';
  var picks=g.ps.slice(0,3).map(function(p){ var x=info[p.name+"|"+p.team]||{};
    return '<button type="button" class="hp opensheet" data-k="'+esc(p.pos+"|"+p.name+"|"+p.team)+'">'+avatar(p,x,160)
      +'<span class="hpn">'+esc(p.name.replace(/^(\S)\S*\s+/,"$1. "))+'</span><span class="hpp" style="color:'+pctCol(p)+'">'+pctTxt(p)+'</span>'+(hit(p)?'<span class="hpx">pregame</span>':'')+'</button>'; }).join("");
  return '<section class="hero'+(g.past?' live':'')+'" data-g="'+esc(g.k)+'">'
    +'<div class="hlab">'+lab+'</div>'
    +'<div class="hm" role="button" data-game="'+esc(g.k)+'">'+esc(g.away)+' <i>@</i> '+esc(g.home)+'<span class="hgo">Game page ›</span></div>'
    +(sc?'<div class="hs">'+esc(sc)+'</div>':'')
    +'<div class="hw">'+wxChip(WX[g.k])+'<span>Top picks</span></div>'
    +'<div class="hps">'+picks+'</div></section>';
}

var CUR=[];  // current sorted list, for lazy dropdowns
function render(){
  defMap=parseDef(document.getElementById("defCsv").value);
  var info=(LIVE&&LIVE.info)||{};
  var players=[];
  POS.forEach(function(ps){
    parsePlayers(CSV[ps]||"",ps).forEach(function(p){ p.pos=ps; players.push(p); });
  });
  if(onlyActive) players=players.filter(function(p){return p.active;});
  if(posFilter!=="all") players=players.filter(function(p){ return p.pos===posFilter; });
  // finished games come off the board
  var KOT={}; ((LIVE&&LIVE.games)||[]).forEach(function(gm){ KOT[gm.k]=gm.time||""; });
  players=players.filter(function(p){ var x=info[p.name+"|"+p.team]; if(!x||!x.day) return true;
    var k=gameKeyFor(p,x), pr=k.split("|"); return gameState(pr[0],pr[1],pr[2],KOT[k])!=="final"; });
  players.forEach(function(p){ var x=info[p.name+"|"+p.team]; p._c=compute(p,p.pos,x);
    // in a live game: a player who has scored is 100%; otherwise his expected TDs shrink with the time left
    p._live=liveFor(p,x);
    if(p._live){ var c=p._c; c.preProb=c.prob;
      c.prob = p._live.st.td>0 ? 1 : 1-Math.exp(Math.log(Math.max(1e-6,1-c.prob))*p._live.left); }
  });
  players.sort(function(a,b){
    if(sortMode==="matchup") return b._c.defMult-a._c.defMult || b._c.prob-a._c.prob;
    if(sortMode==="scheme") return b._c.schMult-a._c.schMult || b._c.prob-a._c.prob;
    return b._c.prob-a._c.prob;
  });
  players.forEach(function(p,i){ p._rank=i; });
  CUR=players;
  var el=document.getElementById("list");
  if(!players.length){ el.innerHTML='<div class="list"><div class="empty">No players parsed. Check the data panel or turn off “Active only”.</div></div>'; return; }
  var q=query.trim().toLowerCase(), html="";
  if(sortMode==="game"){
    var shown=q?players.filter(function(p){ return (p.name+" "+p.team+" "+p.opp).toLowerCase().indexOf(q)>=0; }):players;
    var keep={}; [].forEach.call(el.querySelectorAll(".rail"),function(r){ if(r.scrollLeft) keep[r.dataset.g]=r.scrollLeft; });
    el.innerHTML=gamesView(shown,info,q);
    [].forEach.call(el.querySelectorAll(".rail"),function(r){ if(keep[r.dataset.g]) r.scrollLeft=keep[r.dataset.g]; });
    refreshSheet();
    return;
  }
  if(q){
    var hits=players.filter(function(p){ return (p.name+" "+p.team+" "+p.opp).toLowerCase().indexOf(q)>=0; });
    html+='<div class="sec"><span>Matches</span><small>'+hits.length+' of '+players.length+'</small></div>';
    html+=hits.length?'<div class="list">'+hits.map(function(p){ return row(p,p._rank,info); }).join("")+'</div>':'<div class="list"><div class="empty">No players match “'+esc(query)+'”.</div></div>';
  } else {
    var label={prob:"Top 15 TD picks",matchup:"Top 15 matchups",scheme:"Top 15 scheme fits"}[sortMode];
    html+='<div class="sec"><span>'+label+'</span><small>tap a player for data and values</small></div>';
    html+='<div class="list">'+players.slice(0,15).map(function(p){ return row(p,p._rank,info); }).join("")+'</div>';
    if(players.length>15){
      html+='<div class="sec"><span>All other players</span><small>'+(players.length-15)+' more</small></div>';
      html+='<div class="list">'+players.slice(15).map(function(p){ return row(p,p._rank,info); }).join("")+'</div>';
    }
  }
  el.innerHTML=html;
  el.querySelectorAll("details.pc[open]").forEach(fillDD);
  refreshSheet();
}
// every game on one screen: games ordered by their best TD projection, players best first
var openGames={}, GAME_TOP=6;
// shrunk games: remembered on this device. def = collapse-all state, keys = games tapped since
// def null = default view: live games and the next kickoff open, the rest folded. Collapse all / Expand all set it to true / false.
var SHUT=(function(){ try{ var s=JSON.parse(localStorage.getItem("tdShut2")||"null"); if(s&&typeof s==="object") return {def:s.def===true||s.def===false?s.def:null,keys:s.keys||{}}; }catch(e){} return {def:null,keys:{}}; })();
function saveShut(){ try{ localStorage.setItem("tdShut2",JSON.stringify(SHUT)); }catch(e){} }
var OPEN_BY_DEFAULT={};
function isShut(k){ if(Object.prototype.hasOwnProperty.call(SHUT.keys,k)) return !!SHUT.keys[k]; return SHUT.def===null? !OPEN_BY_DEFAULT[k] : SHUT.def; }
function gamesView(list,info,q){
  if(!list.length) return '<div class="list"><div class="empty">No players match “'+esc(query)+'”.</div></div>';
  var G={};
  list.forEach(function(p){
    var x=info[p.name+"|"+p.team]||{}, home=x.ha==="@"?p.opp:p.team, away=x.ha==="@"?p.team:p.opp;
    var k=(x.day||"")+"|"+away+"|"+home;
    var g=G[k]||(G[k]={k:k,day:x.day||"",home:home,away:away,tot:{},ps:[]});
    g.ps.push(p); if(!g.tot[p.team]) g.tot[p.team]=p.total;
  });
  var games=Object.keys(G).map(function(k){ var g=G[k]; g.ps.sort(function(a,b){ return b._c.prob-a._c.prob; }); return g; });
  // next kickoff first; games already under way or over drop to the bottom
  var KO={}; ((LIVE&&LIVE.games)||[]).forEach(function(gm){ KO[gm.k]=gm.time||""; });
  var now=Date.now();
  games.forEach(function(g){ g.time=KO[g.k]||""; g.ko=kickoffMs(g.day,g.time); g.past=gameState(g.day,g.away,g.home,g.time)==="live"; g.lb=LIVEBOX[g.away+"|"+g.home]; });
  games.sort(function(a,b){
    if(a.past!==b.past) return a.past?-1:1;   // live games first, in their own section
    var ka=a.ko==null?Infinity:a.ko, kb=b.ko==null?Infinity:b.ko;
    return (ka-kb) || (b.ps[0]._c.prob-a.ps[0]._c.prob);
  });
  OPEN_BY_DEFAULT={}; var firstNext=null;
  games.forEach(function(g){ if(g.past) OPEN_BY_DEFAULT[g.k]=1; else if(!firstNext) firstNext=g; });
  if(firstNext) OPEN_BY_DEFAULT[firstNext.k]=1;
  var allShut=games.every(function(g){ return isShut(g.k); });
  var nLive=games.filter(function(g){ return g.past; }).length, nNext=games.length-nLive;
  var html='<div class="sec"><span>'+games.length+(games.length===1?' game':' games')+(nLive?' · '+nLive+' live':'')+'</span>'
    +(q?'<small>tap a player for data and values</small>':'<button class="allbtn" id="allBtn" type="button" data-all="'+(allShut?'open':'shut')+'">'+(allShut?'Expand all':'Collapse all')+'</button>')+'</div>';
  if(!q && games.length) html=heroHtml(games[0],info)+html;
  games.forEach(function(g,gi){
    if(gi===0 && g.past) html+='<div class="sec livesec"><span><i class="dot"></i>Live</span><small>odds and projections update with the game</small></div>';
    if(!g.past && (gi===0 || games[gi-1].past)) html+=(nLive?'<div class="sec"><span>Up next · next kickoff first</span><small>'+nNext+(nNext===1?' game':' games')+'</small></div>':'');
    var top=g.ps[0], gk=g.k;
    var tt=[g.away,g.home].map(function(t){ return g.tot[t]?t+' '+g.tot[t]:''; }).filter(Boolean).join(' · ');
    var sc=g.lb? g.away+' '+(g.lb.score[g.away]||0)+' · '+g.home+' '+(g.lb.score[g.home]||0)+' · '+qtrLabel(g.lb) : '';
    html+='<div class="gcard'+(g.past?' live':'')+(!q&&isShut(gk)?' shut':'')+'" data-g="'+esc(gk)+'"><div class="ghead" data-g="'+esc(gk)+'" role="button" aria-label="Shrink or expand this game"><div class="mid"><div class="nm">'+esc(g.away)+' <i>@</i> '+esc(g.home)+wxChip(WX[gk])+'<span class="gtag">'+g.ps.length+' players</span></div>'
      +(sc?'<div class="sub scline">'+esc(sc)+'</div>':'')
      +'<div class="sub">'+(g.past&&!sc?'<b class="kicked">In progress</b> · ':'')+(g.day?fmtDay(g.day):'')+(g.time?' · '+fmtKick(g.time)+' ET':'')+(tt?' · '+tt:'')+'</div>'
      +'<div class="sub tp">'+(g.past&&sc?'':(g.time?fmtKick(g.time)+' ET · ':''))+'Top pick: <b>'+esc(top.name)+'</b> '+top.pos.toUpperCase()+' · '+pctTxt(top)+(hit(top)?' pregame':'')+'</div></div>'
      +'<div class="best" style="color:'+pctCol(top)+'">'+pctTxt(top)+'</div><button type="button" class="gpb" data-game="'+esc(gk)+'" aria-label="Open the game page and box score">›</button></div>'
      +'<div class="rail" data-g="'+esc(gk)+'">'+g.ps.map(function(p,i){ return pcard(p,i,info); }).join("")+'<span class="rail-end" aria-hidden="true"></span></div>';
    html+='</div>';
  });
  return html;
}
function fillDD(det){
  var dd=det.querySelector(".dd"); if(!dd || !dd.dataset.lazy) return;
  var k=det.dataset.k, info=(LIVE&&LIVE.info)||{};
  var p=CUR.filter(function(x){ return x.pos+"|"+x.name+"|"+x.team===k; })[0]; if(!p) return;
  dd.innerHTML=dropdown(p,p._c,info[p.name+"|"+p.team]||{}); delete dd.dataset.lazy;
}
// ===== game page: scoreboard, box score and the game's TD picks; #g=<game> in the address so Back works =====
var GAME=null, gameTimer=null, homeY=0, cameFromHome=false;
function gameKeyHash(){ var m=/^#g=(.+)$/.exec(location.hash||""); return m?decodeURIComponent(m[1]):null; }
function openGame(k){ if(!k) return; homeY=window.scrollY||0; cameFromHome=true; location.hash="g="+encodeURIComponent(k); }
function goHome(){ if(cameFromHome&&gameKeyHash()){ history.back(); } else { location.hash=""; } }
function route(){
  var k=gameKeyHash(), gv=document.getElementById("gameView"), html=document.documentElement;
  clearTimeout(gameTimer);
  if(!k){ if(html.classList.contains("game-open")){ html.classList.remove("game-open"); gv.hidden=true; GAME=null; window.scrollTo(0,homeY); } return; }
  if(!GAME||GAME.k!==k){ GAME={k:k,data:null,err:"",loading:true}; window.scrollTo(0,0); }
  html.classList.add("game-open"); gv.hidden=false; closeSheet();
  renderGame(); loadGame();
}
function gameParts(k){ var pr=(k||"").split("|"); return {day:pr[0]||"",away:pr[1]||"",home:pr[2]||""}; }
function loadGame(){
  if(!GAME) return; var g=gameParts(GAME.k), sc=SCORES&&SCORES[g.away+"|"+g.home], k=GAME.k;
  clearTimeout(gameTimer);
  if(!sc||!sc.id){ GAME.loading=!SCORES; if(SCORES) GAME.err="ESPN's scoreboard doesn't list this game yet."; renderGame(); if(!SCORES) gameTimer=setTimeout(loadGame,3000); return; }
  fetch("/api/game?event="+sc.id).then(function(r){ return r.ok?r.json():null; }).then(function(d){
    if(!GAME||GAME.k!==k) return;
    GAME.loading=false; if(d&&d.ok){ GAME.data=d; GAME.err=""; } else if(!GAME.data) GAME.err="Couldn't load the box score from ESPN. It will try again.";
    renderGame(); gameTimer=setTimeout(loadGame,(d&&d.state==="in")?30000:120000);
  }).catch(function(){ if(!GAME||GAME.k!==k) return; GAME.loading=false; if(!GAME.data) GAME.err="Couldn't load the box score from ESPN. It will try again."; renderGame(); gameTimer=setTimeout(loadGame,60000); });
}
function gamePlayers(k){ var info=(LIVE&&LIVE.info)||{};
  return CUR.filter(function(p){ var x=info[p.name+"|"+p.team]; return x&&x.day&&gameKeyFor(p,x)===k; }).sort(function(a,b){ return b._c.prob-a._c.prob; }); }
var BOX_MAIN={passing:1,rushing:1,receiving:1};
function boxTable(cat){
  var head='<tr><th>'+esc(cat.title)+'</th>'+cat.labels.map(function(l){ return '<th>'+esc(l)+'</th>'; }).join("")+'</tr>';
  var rows=cat.rows.map(function(r){ return '<tr><td>'+esc(r.name)+'</td>'+r.stats.map(function(v){ return '<td>'+esc(v)+'</td>'; }).join("")+'</tr>'; }).join("");
  var tot=cat.totals&&cat.totals.some(function(v){ return v!==""; })?'<tr class="tot"><td>Team</td>'+cat.totals.map(function(v){ return '<td>'+esc(v)+'</td>'; }).join("")+'</tr>':'';
  return '<div class="gt bx"><table>'+head+rows+tot+'</table></div>';
}
var BOX_SIDE={};
function renderGame(){
  var gv=document.getElementById("gameView"); if(!gv||!GAME) return;
  var k=GAME.k, g=gameParts(k), d=GAME.data, info=(LIVE&&LIVE.info)||{};
  var KO={}; ((LIVE&&LIVE.games)||[]).forEach(function(gm){ KO[gm.k]=gm.time||""; }); var time=KO[k]||"";
  var ps=gamePlayers(k), tot={}; ps.forEach(function(p){ if(!tot[p.team]) tot[p.team]=p.total; });
  var T={}; (d&&d.teams||[]).forEach(function(t){ T[t.side]=t; });
  var away=T.away||{abbr:g.away,score:"",lines:[],record:""}, home=T.home||{abbr:g.home,score:"",lines:[],record:""};
  var state=d?d.state:(SCORES&&SCORES[g.away+"|"+g.home]||{}).state||"";
  var status= state==="in" ? '<span class="hlive"><i class="dot"></i>Live</span> '+esc(d&&d.detail||"")
            : state==="post" ? '<b>Final</b>'+(d&&/OT/.test(d.detail||"")?' / OT':'')
            : esc((g.day?fmtDay(g.day):'')+(time?' · '+fmtKick(time)+' ET':''));
  var showScore = state==="in"||state==="post";
  var nq=Math.max(4,away.lines.length,home.lines.length), qh=[]; for(var i=1;i<=nq;i++) qh.push(i<=4?String(i):(nq>5?'OT'+(i-4):'OT'));
  var line=function(t){ var c=[]; for(var i=0;i<nq;i++) c.push('<td>'+esc(t.lines[i]!=null?t.lines[i]:'')+'</td>'); return '<tr'+(t.winner?' class="win"':'')+'><td>'+esc(t.abbr)+'</td>'+c.join("")+'<td class="t">'+esc(t.score)+'</td></tr>'; };
  var h='<div class="gbar"><button type="button" class="back" id="backBtn">‹ Home</button><span class="gbt">'+esc(g.away)+' @ '+esc(g.home)+'</span></div>';
  h+='<section class="sb hero'+(state==="in"?' live':'')+'"><div class="sbst">'+status+'</div><div class="sbrow">'
    +'<div class="sbt"><div class="sba">'+esc(away.abbr)+'</div><div class="sbr">'+esc(away.record||(tot[away.abbr]?'Total '+tot[away.abbr]:''))+'</div></div>'
    +'<div class="sbs">'+(showScore?'<span'+(away.winner?' class="w"':'')+'>'+esc(away.score)+'</span><i>–</i><span'+(home.winner?' class="w"':'')+'>'+esc(home.score)+'</span>':'<i>@</i>')+'</div>'
    +'<div class="sbt r"><div class="sba">'+esc(home.abbr)+'</div><div class="sbr">'+esc(home.record||(tot[home.abbr]?'Total '+tot[home.abbr]:''))+'</div></div></div>'
    +(showScore?'<div class="gt ls"><table><tr><th></th>'+qh.map(function(q){ return '<th>'+q+'</th>'; }).join("")+'<th>T</th></tr>'+line(away)+line(home)+'</table></div>':'')
    +'<div class="hw">'+wxChip(WX[k])+(tot[g.away]&&tot[g.home]?'<span>Vegas '+esc(g.away)+' '+tot[g.away]+' · '+esc(g.home)+' '+tot[g.home]+'</span>':'')+'</div></section>';
  h+='<div class="fdw">'+fdLink('Anytime TD bets for '+g.away+' @ '+g.home+' on FanDuel','Opens FanDuel. Pick this game, then the touchdown scorer tab.')+'</div>';
  if(ps.length) h+='<div class="sec"><span>TD picks</span><small>tap a player for details</small></div><div class="rail gp">'+ps.map(function(p,i){ return pcard(p,i,info); }).join("")+'<span class="rail-end"></span></div>';
  if(GAME.loading&&!d) h+='<div class="empty">Loading the box score…</div>';
  else if(GAME.err&&!d) h+='<div class="empty">'+esc(GAME.err)+'</div>';
  if(d){
    if(d.scoring&&d.scoring.length){
      h+='<div class="sec"><span>Scoring plays</span></div><div class="scp">'+d.scoring.map(function(sp){
        return '<div class="sp"><span class="spq">'+(sp.period>4?'OT':'Q'+sp.period)+' '+esc(sp.clock)+'</span><span class="spt"><b>'+esc(sp.team)+' '+esc(sp.type)+'</b> '+esc(sp.text)+'</span><span class="sps">'+esc(sp.away)+'–'+esc(sp.home)+'</span></div>'; }).join("")+'</div>';
    }
    if(d.box&&d.box.length){
      var side=BOX_SIDE[k]||d.box[0].team, sideBox=d.box.filter(function(b){ return b.team===side; })[0]||d.box[0];
      h+='<div class="sec"><span>Box score</span></div><div class="seg" id="boxSeg">'+d.box.map(function(b){ return '<button type="button" data-t="'+esc(b.team)+'" class="'+(b.team===sideBox.team?'on':'')+'">'+esc(b.team)+'</button>'; }).join("")+'</div>';
      sideBox.cats.forEach(function(c){ if(!c.rows.length) return;
        h+= BOX_MAIN[c.name] ? '<div class="bxc">'+boxTable(c)+'</div>' : '<details class="bxc more2"><summary>'+esc(c.title)+'</summary>'+boxTable(c)+'</details>'; });
    } else if(state==="pre"||!state) h+='<div class="empty">The box score starts at kickoff.</div>';
    if(state!=="pre"&&d.tstats&&d.tstats.length===2&&d.tstats[0].stats.length){
      var a=d.tstats[0], b=d.tstats[1];
      h+='<details class="bxc more2"><summary>Team stats</summary><div class="gt bx ts"><table><tr><th></th><th>'+esc(a.team)+'</th><th>'+esc(b.team)+'</th></tr>'
        +a.stats.map(function(x,i){ return '<tr><td>'+esc(x.label)+'</td><td>'+esc(x.value)+'</td><td>'+esc((b.stats[i]||{}).value||'')+'</td></tr>'; }).join("")+'</table></div></details>';
    }
  }
  h+='<p class="foot">Scores and box score from ESPN'+(state==="in"?', updated every 30 seconds':'')+'.</p>';
  var openD={}; [].forEach.call(gv.querySelectorAll("details.bxc[open]"),function(x){ openD[x.querySelector("summary").textContent]=1; });
  var rl=gv.querySelector(".rail"), rx=rl?rl.scrollLeft:0;
  gv.innerHTML=h;
  [].forEach.call(gv.querySelectorAll("details.bxc"),function(x){ if(openD[x.querySelector("summary").textContent]) x.open=true; });
  rl=gv.querySelector(".rail"); if(rl&&rx) rl.scrollLeft=rx;
}
(function(){
  var gv=document.getElementById("gameView"); if(!gv) return;
  gv.addEventListener("click",function(e){
    var oc=e.target.closest&&e.target.closest(".opensheet"); if(oc){ openSheet(oc.dataset.k); return; }
    if(e.target.closest&&e.target.closest("#backBtn")){ goHome(); return; }
    var sb=e.target.closest&&e.target.closest("#boxSeg button"); if(sb&&GAME){ BOX_SIDE[GAME.k]=sb.dataset.t; renderGame(); }
  });
  window.addEventListener("hashchange",route);
})();

// FanDuel link-out: opens FanDuel's NFL page (the app opens instead if it's installed); the bet is placed there by the user
var FD_URL="https://sportsbook.fanduel.com/navigation/nfl";
function fdLink(label,hint){ return '<a class="fdl" href="'+FD_URL+'" target="_blank" rel="noopener noreferrer">'+esc(label)+' <span aria-hidden="true">↗</span></a>'+(hint?'<div class="fdh">'+esc(hint)+'</div>':''); }

// player sheet: slides up from the bottom with the full details
var sheetKey=null, lastFocus=null;
function sheetHtml(p){
  var x=((LIVE&&LIVE.info)||{})[p.name+"|"+p.team]||{}, c=p._c;
  return '<div class="shd">'+avatar(p,x,200)+'<div class="mid"><div class="nm"><span class="nmt">'+esc(p.name)+'</span>'+flagOf(p)+'</div>'
    +'<div class="sub">'+p.pos.toUpperCase()+' · '+esc(p.team)+' '+(x.ha||"vs")+' '+esc(p.opp)+(x.day?' · '+fmtDay(x.day):'')+'</div>'+projLine(p,x)+'</div>'
    +'<div class="pr'+(hit(p)?' hitpr':'')+'"><div class="pv" style="color:'+pctCol(p)+'">'+pctTxt(p)+'</div><div class="po">'+oddsTxt(p)+'</div></div></div>'
    +'<div class="fdw">'+fdLink('Bet '+p.name+' anytime TD on FanDuel','Opens FanDuel. Pick '+(x.ha==="@"?p.team+' @ '+p.opp:p.opp+' @ '+p.team)+', then the touchdown scorer tab.')+'</div>'
    +'<div class="sdd">'+dropdown(p,c,x)+'</div>';
}
function findCur(k){ return CUR.filter(function(x){ return x.pos+"|"+x.name+"|"+x.team===k; })[0]; }
function openSheet(k){
  var p=findCur(k); if(!p) return;
  var sh=document.getElementById("sheet"), body=sh.querySelector(".sbody");
  sheetKey=k; lastFocus=document.activeElement;
  body.innerHTML=sheetHtml(p); body.scrollTop=0;
  sh.hidden=false; document.documentElement.classList.add("sheet-open");
  requestAnimationFrame(function(){ sh.classList.add("on"); });
  var cb=sh.querySelector(".sx"); if(cb&&cb.focus) cb.focus({preventScroll:true});
}
function closeSheet(){
  var sh=document.getElementById("sheet"); if(sh.hidden) return;
  sheetKey=null; sh.classList.remove("on"); document.documentElement.classList.remove("sheet-open");
  setTimeout(function(){ if(!sheetKey) sh.hidden=true; },260);
  if(lastFocus&&lastFocus.focus) lastFocus.focus({preventScroll:true});
}
function refreshSheet(){
  if(GAME&&document.documentElement.classList.contains("game-open")) renderGame();
  if(!sheetKey) return; var p=findCur(sheetKey);
  if(!p){ closeSheet(); return; }
  var body=document.getElementById("sheet").querySelector(".sbody"), y=body.scrollTop;
  body.innerHTML=sheetHtml(p); body.scrollTop=y;
}
(function(){
  var sh=document.getElementById("sheet"); if(!sh) return;
  sh.querySelector(".sbk").addEventListener("click",closeSheet);
  sh.querySelector(".sx").addEventListener("click",closeSheet);
  document.addEventListener("keydown",function(e){ if(e.key==="Escape") closeSheet(); });
  // drag the handle or the header down to close
  var y0=null, pan=sh.querySelector(".spanel");
  pan.addEventListener("touchstart",function(e){ var b=sh.querySelector(".sbody"); y0=(b.scrollTop<=0)?e.touches[0].clientY:null; },{passive:true});
  pan.addEventListener("touchmove",function(e){ if(y0==null) return; var d=e.touches[0].clientY-y0; if(d>0) pan.style.transform="translateY("+d+"px)"; },{passive:true});
  pan.addEventListener("touchend",function(e){ if(y0==null) return; var d=(e.changedTouches[0].clientY-y0); y0=null; pan.style.transform=""; if(d>90) closeSheet(); });
})();
document.getElementById("list").addEventListener("click",function(e){
  var oc=e.target.closest&&e.target.closest(".opensheet");
  if(oc){ openSheet(oc.dataset.k); return; }
  var all=e.target.closest&&e.target.closest("#allBtn");
  if(all){ SHUT={def:all.dataset.all==="shut",keys:{}}; saveShut(); render(); return; }
  var gp=e.target.closest&&e.target.closest("[data-game]");   // the arrow (and the banner's matchup) open the game page
  if(gp){ openGame(gp.dataset.game); return; }
  var fb=e.target.closest&&e.target.closest(".ghead"); if(!fb) return;   // tapping the game's box folds or opens its row
  var k=fb.dataset.g, card=fb.closest(".gcard");
  if(query.trim()) return;                       // while searching every match stays open
  SHUT.keys[k]=!isShut(k); saveShut();
  card.classList.toggle("shut",isShut(k));
  var btn=document.getElementById("allBtn");
  if(btn){ var cards=[].slice.call(document.querySelectorAll("#list .gcard")), allShut=cards.every(function(c){ return c.classList.contains("shut"); });
    btn.dataset.all=allShut?"open":"shut"; btn.textContent=allShut?"Expand all":"Collapse all"; }
});
document.getElementById("list").addEventListener("toggle",function(e){
  var det=e.target; if(!det.classList) return;
  if(det.classList.contains("more")){ if(det.open) openGames[det.dataset.g]=1; else delete openGames[det.dataset.g]; return; }
  if(!det.classList.contains("pc")) return;
  if(det.open){ openSet[det.dataset.k]=1; fillDD(det); } else delete openSet[det.dataset.k];
},true);

function showDataPanel(){
  document.getElementById("dataPos").value=dataPos;
  document.getElementById("schema").textContent=SCHEMA[dataPos];
  document.getElementById("playerCsv").value=CSV[dataPos];
}
function loadData(){
  POS.forEach(function(ps){ CSV[ps]=(LIVE&&LIVE[ps])?LIVE[ps]:SAMPLE[ps]; });
  showDataPanel(); render();
}
document.getElementById("dataPos").addEventListener("change",function(){ dataPos=this.value; showDataPanel(); });
document.getElementById("playerCsv").addEventListener("input",function(){ CSV[dataPos]=this.value; });

// light / dark mode: follows the phone until a choice is made, then remembers it
function curTheme(){ return document.documentElement.getAttribute("data-theme")==="light"?"light":"dark"; }
function applyTheme(t){
  document.documentElement.setAttribute("data-theme",t);
  var b=document.getElementById("themeBtn"); if(b){ b.textContent=t==="light"?"☀":"☾"; b.title=t==="light"?"Light mode (tap for dark)":"Dark mode (tap for light)"; }
  var m=document.querySelector('meta[name="theme-color"]'); if(m) m.setAttribute("content",t==="light"?"#f3f5fa":"#0b1220");
}
function savedTheme(){ try{ var t=localStorage.getItem("tdTheme"); return t==="light"||t==="dark"?t:null; }catch(e){ return null; } }
applyTheme(curTheme());
document.getElementById("themeBtn").addEventListener("click",function(){
  var t=curTheme()==="light"?"dark":"light"; applyTheme(t); try{ localStorage.setItem("tdTheme",t); }catch(e){}
});
function syncTabs(){ [].forEach.call(document.querySelectorAll("#tabs button"),function(b){ var on=b.getAttribute("data-s")===sortMode; b.classList.toggle("on",on); b.setAttribute("aria-pressed",on?"true":"false"); });
  var sl=document.getElementById("sortLbl"); if(sl) sl.textContent={game:"sorted by game",prob:"sorted by TD odds",matchup:"sorted by matchup",scheme:"sorted by scheme fit"}[sortMode]||""; }
document.getElementById("sort").addEventListener("change",function(){ sortMode=this.value; syncTabs(); render(); });
document.getElementById("tabs").addEventListener("click",function(e){ var b=e.target.closest("button[data-s]"); if(!b) return;
  var sel=document.getElementById("sort"); sel.value=b.getAttribute("data-s"); sel.dispatchEvent(new Event("change")); });
syncTabs();
function syncChips(){ [].forEach.call(document.querySelectorAll("#chips button"),function(b){ var on=b.getAttribute("data-p")===posFilter; b.classList.toggle("on",on); b.setAttribute("aria-pressed",on?"true":"false"); }); }
document.getElementById("chips").addEventListener("click",function(e){ var b=e.target.closest("button[data-p]"); if(!b) return;
  posFilter=b.getAttribute("data-p"); try{ localStorage.setItem("tdPos",posFilter); }catch(_){} syncChips(); render(); });
syncChips();
// (1) tools behind the gear button
document.getElementById("gearBtn").addEventListener("click",function(){ var t=document.getElementById("toolsBox"), open=t.hidden; t.hidden=!open;
  this.classList.toggle("on",open); this.setAttribute("aria-expanded",open?"true":"false"); if(open&&t.scrollIntoView) t.scrollIntoView({behavior:"smooth",block:"start"}); });
var qt=null;
document.getElementById("q").addEventListener("input",function(){ var v=this.value; clearTimeout(qt); qt=setTimeout(function(){ query=v; render(); },120); });
document.getElementById("activeToggle").addEventListener("click",function(){
  onlyActive=!onlyActive; this.classList.toggle("on",onlyActive);
  this.textContent=onlyActive?"Active only":"Showing all"; render();
});

var W_IDS={wRz:"rz",wVol:"vol",wDef:"def",wTot:"tot",wForm:"form",wSch:"sch"};
function bindW(id,key){
  var el=document.getElementById(id), out=document.getElementById(id+"v");
  el.addEventListener("input",function(){ CFG.w[key]=+el.value; out.textContent=(+el.value).toFixed(2); render(); });
  out.textContent=(+el.value).toFixed(2);
}
Object.keys(W_IDS).forEach(function(id){ bindW(id,W_IDS[id]); });
document.getElementById("resetW").addEventListener("click",function(e){
  e.preventDefault();
  Object.keys(W_IDS).forEach(function(id){ var k=W_IDS[id]; CFG.w[k]=W_DEFAULT[k];
    document.getElementById(id).value=W_DEFAULT[k]; document.getElementById(id+"v").textContent=W_DEFAULT[k].toFixed(2); });
  render();
});
document.getElementById("recompute").addEventListener("click",render);
document.getElementById("recompute2").addEventListener("click",render);
function dl(n,t){ var a=document.createElement("a"); a.href=URL.createObjectURL(new Blob([t],{type:"text/csv"})); a.download=n; a.click(); }
document.getElementById("exportPlayers").addEventListener("click",function(){ dl(dataPos+"_players.csv",CSV[dataPos]); });
document.getElementById("exportDef").addEventListener("click",function(){ dl("defenses.csv",document.getElementById("defCsv").value); });

// ---------- live pull ----------
function setPill(t,cls){ var p=document.getElementById("pill"); p.textContent=t; p.className="pill"+(cls?" "+cls:""); }
function showStatus(){
  document.getElementById("statusText").innerHTML=statusParts.main+(statusParts.scheme?' '+statusParts.scheme:'');
}
function todayET(){ return new Date().toLocaleDateString("en-CA",{timeZone:"America/New_York"}); }
function seasonFor(d){ var y=+d.slice(0,4), m=+d.slice(5,7); return m<=2? y-1 : y; }
function dataUrl(f,season){ return "/api/data?f="+f+(season?"&season="+season:""); }
function getRaw(f,season){
  return fetch(dataUrl(f,season)).then(function(r){ if(!r.ok) throw new Error(f+" HTTP "+r.status); return r; });
}
// small files: give up after 30s and try once more, so one stalled download can't freeze the board
function getFile(f,season,tries){
  if(tries==null) tries=1;
  var ctl=typeof AbortController!=="undefined"?new AbortController():null;
  var timer=ctl?setTimeout(function(){ ctl.abort(); },30000):null;
  return fetch(dataUrl(f,season),ctl?{signal:ctl.signal}:undefined)
    .then(function(r){ if(!r.ok) throw new Error(f+" HTTP "+r.status); return r.text(); })
    .then(function(t){ clearTimeout(timer); return t; },
          function(e){ clearTimeout(timer); if(tries>0) return getFile(f,season,tries-1); throw e; });
}
function pullSeason(season,onStep){
  var files={roster:true,stats:true,sched:false,inj:true,ep:true}, optional={inj:1,ep:1};
  var done=0, keys=Object.keys(files), F={};
  return Promise.all(keys.map(function(k){
    return getFile(k, files[k]?season:null)
      .then(function(t){ F[k]=t; })
      .catch(function(e){ if(!optional[k]) throw e; F[k]=null; })
      .then(function(){ done++; onStep(done,keys.length); });
  })).then(function(){ return F; });
}

function applyScheme(S){
  SCH=S; CFG.lgRz=S.lg.rz;
  var base=(LIVE&&LIVE.def)||document.getElementById("defCsv").value;
  document.getElementById("defCsv").value=base.trim().split(/\n+/).map(function(l){
    var p=l.split(","), d=S.def[(p[0]||"").trim().toUpperCase()]; if(!d) return l;
    p[4]=d.rz.toFixed(3); p.length=6; p.push(d.blitz.toFixed(3), d.light.toFixed(3)); return p.join(",");
  }).join("\n");
}
function loadScheme(season){
  statusParts.scheme='<span id="schSt">· Loading defensive scheme data…</span>'; showStatus();
  return getFile("ftn",season).then(function(ftn){
    var acc=new SCHEME.Acc(ftn,BUILD.parseCSV);
    return getRaw("pbp",season).then(function(r){
      var total=+r.headers.get("content-length")||0;
      return SCHEME.stream(r,acc,function(){ var s=document.getElementById("schSt"); if(s) s.textContent="· Reading play-by-play for scheme data…"; });
    });
  }).then(function(acc){
    var S=acc.finish(); if(!S.teams) throw new Error("no charted plays");
    applyScheme(S);
    statusParts.scheme='· Scheme: FTN charting through week <b>'+S.ftnWeek+'</b>.'; showStatus();
    render();
  }).catch(function(e){
    statusParts.scheme='· Scheme data unavailable ('+esc(e.message)+'), so scheme fit stays neutral.'; showStatus();
  });
}

// ---------- game-time weather (Open-Meteo via /api/wx) ----------
var WX={};   // "day|away|home" -> {indoor, label, ...}
var STAD={ ATL97:[33.7554,-84.4008],BAL00:[39.278,-76.6227],BOS00:[42.0909,-71.2643],BUF00:[42.7738,-78.787],CAR00:[35.2258,-80.8528],
  CHI98:[41.8623,-87.6167],CIN00:[39.0954,-84.516],CLE00:[41.5061,-81.6995],DAL00:[32.7473,-97.0945],DEN00:[39.7439,-105.0201],
  DET00:[42.34,-83.0456],GNB00:[44.5013,-88.0622],HOU00:[29.6847,-95.4107],IND00:[39.7601,-86.1639],JAX00:[30.3239,-81.6373],
  KAN00:[39.0489,-94.4839],LAX01:[33.9535,-118.3392],MIA00:[25.958,-80.2389],MIN01:[44.9737,-93.2577],NAS00:[36.1665,-86.7713],
  NOR00:[29.9511,-90.0812],NYC01:[40.8128,-74.0742],PHI00:[39.9008,-75.1675],PHO00:[33.5276,-112.2626],PIT00:[40.4468,-80.0158],
  SEA00:[47.5952,-122.3316],SFO01:[37.403,-121.97],TAM00:[27.9759,-82.5033],VEG00:[36.0909,-115.1833],WAS00:[38.9076,-76.8645],
  LON00:[51.556,-0.2796],LON02:[51.6043,-0.0664],MAD01:[40.4531,-3.6883],MEX00:[19.3029,-99.1505],MUN01:[48.2188,11.6247],
  PAR00:[48.9245,2.3601],RIO00:[-22.9121,-43.2302],MEL00:[-37.82,144.9834] };
var RETRACT={ATL97:1,DAL00:1,HOU00:1,IND00:1,PHO00:1};
function wxIcon(code,snow){
  if(snow||(code>=71&&code<=77)||code===85||code===86) return "❄️";
  if(code>=95) return "⛈️";
  if((code>=51&&code<=67)||(code>=80&&code<=82)) return "🌧️";
  if(code===45||code===48) return "🌫️";
  if(code===3) return "☁️";
  if(code===1||code===2) return "⛅";
  return "☀️";
}
function wxText(w){
  if(!w) return "";
  if(w.indoor) return 'Indoors ('+w.why+')';
  if(w.err) return 'Weather: '+w.err;
  return w.temp+'°F · wind '+w.wind+' mph'+(w.gust>=w.wind+8?' (gusts '+w.gust+')':'')+' · '+(w.snow?'Snow ':'Rain ')+w.pop+'%'+(w.retract?' · retractable roof, may close':'');
}
// game header weather: a small icon and temp (wind flag when it's strong); the full forecast is in the tooltip and each player's details
function wxChip(w){
  if(!w||w.err) return "";
  if(w.indoor) return '<span class="wxc" title="'+esc(wxText(w))+'">🏟️ Dome</span>';
  return '<span class="wxc" title="'+esc(wxText(w))+'">'+w.icon+' '+w.temp+'°'+(w.wind>=15?' · 💨 '+w.wind:'')+(w.snow||w.pop>=50?' · '+(w.snow?'❄️':'💧')+w.pop+'%':'')+'</span>';
}
function wxLine(w){ var t=wxText(w); return t?'<div class="sub wx">'+esc(t)+'</div>':""; }
function loadWeather(games){
  WX={};
  if(!games||!games.length) return Promise.resolve();
  var outside=[];
  games.forEach(function(g){
    if(g.roof==="dome"||g.roof==="closed"){ WX[g.k]={indoor:true,why:g.roof==="dome"?"dome":"roof closed"}; return; }
    var c=STAD[g.sid]; if(!c){ WX[g.k]={err:"stadium location unknown"}; return; }
    outside.push({g:g,c:c});
  });
  if(!outside.length){ render(); return Promise.resolve(); }
  var days=outside.map(function(o){ return o.g.day; }).sort();
  var url="/api/wx?lat="+outside.map(function(o){ return o.c[0]; }).join(",")+"&lon="+outside.map(function(o){ return o.c[1]; }).join(",")
    +"&start="+days[0]+"&end="+days[days.length-1];
  return fetch(url).then(function(r){ if(!r.ok) throw new Error("HTTP "+r.status); return r.json(); }).then(function(j){
    var arr=Array.isArray(j)?j:[j];
    outside.forEach(function(o,i){
      var h=arr[i]&&arr[i].hourly; if(!h){ WX[o.g.k]={err:"no forecast yet"}; return; }
      var hh=(o.g.time||"13:00").slice(0,2), at=o.g.day+"T"+hh+":00", ix=h.time.indexOf(at);
      if(ix<0){ WX[o.g.k]={err:"no forecast yet"}; return; }
      var pop=0, snow=0;
      for(var k=ix;k<Math.min(ix+3,h.time.length);k++){ pop=Math.max(pop,h.precipitation_probability[k]||0); snow+=h.snowfall[k]||0; }
      WX[o.g.k]={ temp:Math.round(h.temperature_2m[ix]), wind:Math.round(h.wind_speed_10m[ix]), gust:Math.round(h.wind_gusts_10m[ix]||0),
        pop:Math.round(pop), snow:snow>0, icon:wxIcon(h.weather_code[ix],snow>0), retract:!!RETRACT[o.g.sid] };
    });
    render();
  }).catch(function(e){
    outside.forEach(function(o){ WX[o.g.k]={err:"forecast unavailable"}; }); render();
  });
}

// title follows the board's week: "NFL WEEK 15", or the playoff round
function setTitle(week,type){
  var round={WC:"WILD CARD",DIV:"DIVISIONAL",CON:"CONFERENCE TITLE",SB:"SUPER BOWL"}[type];
  var label=round||("WEEK "+week);
  if(!week && !round) return;
  document.getElementById("title").innerHTML='NFL <span>'+esc(label)+'</span>';
  var wt=document.getElementById("wkTile"); if(wt){ wt.innerHTML='<small>\u2019'+String(seasonFor(todayET())).slice(2)+'</small>'+esc(round?type:String(week)); wt.hidden=false; }
  var wl=document.getElementById("wkLine"); if(wl) wl.firstChild.textContent=seasonFor(todayET())+' \u00b7 '+label+' \u00b7 ';
  document.title="NFL "+(round?round.charAt(0)+round.slice(1).toLowerCase():"Week "+week)+" · Anytime TD Board";
}

function fetchLive(){
  setPill("Loading…"); statusParts={main:"Loading live NFL data…",scheme:""}; showStatus();
  var today=todayET(), season=seasonFor(today), usedSeason=season, F_CUR;
  var step=function(d,n){ statusParts.main="Loading live NFL data… "+d+"/"+n+" files"; showStatus(); };
  pullSeason(season,step)
    .catch(function(){ usedSeason=season-1; return pullSeason(season-1,step); })
    .then(function(F){
      F_CUR=F; statusParts.main="Crunching "+usedSeason+" stats…"; showStatus();
      return new Promise(function(res){ setTimeout(function(){ res(BUILD.build(F,today)); },20); });
    })
    .then(function(d){
      if(!d.ok || !d.wr) throw new Error("no players built");
      LIVE=d; LIVE_F=F_CUR;
      ["wr","rb","te","qb"].forEach(function(k){ if(d.avg[k]){ CFG.avg[k]=d.avg[k]; CFG.base[k]=d.base[k]; } });
      DEFQB=d.defQb||{};
      CFG.avgTotal=d.avgTotal;
      document.getElementById("defCsv").value=d.def;
      var m=d.meta;
      setPill("LIVE ↻","live");
      statusParts.main='<b>'+m.season+'</b> rosters · stats through week <b>'+m.statsThrough+'</b> (last game '+fmtDay(m.lastGame)+') · next games from week <b>'+m.week+'</b>'
        +(m.hasEp?'':' · expected-TD feed unavailable, using TD rate')
        +' · pulled '+new Date().toLocaleTimeString("en-US",{hour:"numeric",minute:"2-digit"});
      showStatus();
      loadData();
      setTitle(m.week,(d.games&&d.games[0]&&d.games[0].type)||"REG");
      loadWeather(d.games);
      loadScores();
      if(gameKeyHash()) route();
      // second pass: the two seasons before (game logs and history vs this opponent), then scheme data
      var rwP=fetch(dataUrl("rw",m.season)).then(function(r){ if(!r.ok) throw new Error("rw "+r.status); return r.text(); }).catch(function(){ return null; });
      Promise.all([(+m.season)-1,(+m.season)-2].map(function(y){ return getFile("stats",y).catch(function(){ return null; }); }).concat([rwP]))
        .then(function(t){
          LIVE_F.prev=t[0]; LIVE_F.prev2=t[1]; LIVE_F.rw=t[2];
          var d2=BUILD.build(LIVE_F,today); if(d2.ok){ LIVE.info=d2.info; render(); }
        }).catch(function(){}).then(function(){ return loadScheme(m.season); });
    })
    .catch(function(e){
      LIVE=null;
      document.getElementById("defCsv").value=DEF_SAMPLE;
      setPill("Sample ↻","bad");
      statusParts={main:"Live pull unavailable ("+esc(e.message)+"). Showing sample data, not real players. Tap the pill to try again.",scheme:""}; showStatus();
      loadData();
    });
}
document.getElementById("pill").addEventListener("click",fetchLive);
document.getElementById("defCsv").value=DEF_SAMPLE;
fetchLive();
