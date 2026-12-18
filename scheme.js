/*SCHEME-START*/
// ---------- defensive scheme: FTN charting (blitzers, box count) joined to play-by-play ----------
var SCHEME = (function(){
  function tm(t){ t=(t||"").toUpperCase(); return t==="LA"?"LAR":t; }
  // pull the wanted columns out of one CSV line without building the whole row
  function pick(line, idx, maxIdx, out){
    var col=0, i=0, n=line.length, start=0;
    while(i<=n && col<=maxIdx){
      var v;
      if(line.charCodeAt(i)===34){                       // quoted field
        var j=i+1, s="";
        while(j<n){ var q=line.indexOf('"',j); if(q<0){ q=n; } s+=line.slice(j,q);
          if(line.charCodeAt(q+1)===34){ s+='"'; j=q+2; continue; } j=q+1; break; }
        v=s; i=j+1;                                       // skip the comma
      } else {
        var c=line.indexOf(",",i); if(c<0) c=n;
        v=line.slice(i,c); i=c+1;
      }
      var k=idx[col]; if(k!==undefined) out[k]=v;
      col++;
    }
    return out;
  }
  var COLS=["play_id","game_id","season_type","week","posteam","defteam","yardline_100","qb_dropback",
            "qb_scramble","rush_attempt","pass_attempt","two_point_attempt","receiver_player_id","rusher_player_id",
            "yards_gained","fixed_drive","fixed_drive_result"];

  function Acc(ftnText, parseCSV){
    // FTN: game|play -> [blitzers, box]
    var R=parseCSV(ftnText), h={}; (R[0]||[]).forEach(function(c,i){ h[c.trim()]=i; });
    var ftn={}, wk=0;
    for(var i=1;i<R.length;i++){
      var r=R[i]; if(!r[h.nflverse_game_id]) continue;
      if(+r[h.week]>wk) wk=+r[h.week];
      ftn[r[h.nflverse_game_id]+"|"+r[h.nflverse_play_id]]=[+r[h.n_blitzers]||0, +r[h.n_defense_box]||0];
    }
    this.ftn=ftn; this.ftnWeek=wk; this.idx=null; this.max=0; this.row={};
    this.def={}; this.teamDb={}; this.pl={}; this.drives={}; this.rows=0; this.matched=0;
  }
  Acc.prototype.header=function(line){
    var cols=line.split(","), idx={}, max=0;
    COLS.forEach(function(c){ var i=cols.indexOf(c); if(i>=0){ idx[i]=c; if(i>max) max=i; } });
    this.idx=idx; this.max=max;
  };
  Acc.prototype.line=function(line){
    if(!line) return;
    if(!this.idx){ this.header(line); return; }
    var x=pick(line,this.idx,this.max,this.row);
    var st=x.season_type; if(st!=="REG"&&st!=="POST") return;
    var dt=tm(x.defteam), pt=tm(x.posteam); if(!dt||!pt) return;
    this.rows++;
    var yl=x.yardline_100===""||x.yardline_100==="NA"?-1:+x.yardline_100;
    // red-zone trips allowed (drive reached the 20) and how they ended
    if(yl>=0 && yl<=20 && x.fixed_drive){
      var dk=x.game_id+"|"+x.fixed_drive;
      if(!this.drives[dk]) this.drives[dk]={def:dt, td:x.fixed_drive_result==="Touchdown"};
    }
    if(x.two_point_attempt==="1") return;
    var f=this.ftn[x.game_id+"|"+x.play_id]; if(!f) return;
    this.matched++;
    var d=this.def[dt]||(this.def[dt]={db:0,bl:0,run:0,light:0});
    if(x.qb_dropback==="1"){
      var b=f[0]>0?1:0;
      d.db++; d.bl+=b;
      var tk=pt+"|"+x.week, td=this.teamDb[tk]||(this.teamDb[tk]=[0,0]); td[b?0:1]++;
      var rid=x.receiver_player_id;
      if(rid && rid!=="NA" && x.pass_attempt==="1"){
        var p=this.pl[rid]||(this.pl[rid]={tb:0,tn:0,cl:0,cs:0,yl:0,ys:0,wk:{}});
        if(b) p.tb++; else p.tn++; p.wk[x.week]=pt;
      }
    } else if(x.rush_attempt==="1" && x.qb_scramble!=="1" && f[1]>0 && yl>10){
      var light=f[1]<=6?1:0;
      d.run++; d.light+=light;
      var rr=x.rusher_player_id;
      if(rr && rr!=="NA"){
        var q=this.pl[rr]||(this.pl[rr]={tb:0,tn:0,cl:0,cs:0,yl:0,ys:0,wk:{}});
        var yd=+x.yards_gained||0;
        if(light){ q.cl++; q.yl+=yd; } else { q.cs++; q.ys+=yd; }
        q.wk[x.week]=pt;
      }
    }
  };
  Acc.prototype.finish=function(){
    var def=this.def, lg={db:0,bl:0,run:0,light:0,trips:0,rztd:0}, self=this;
    Object.keys(this.drives).forEach(function(k){
      var v=self.drives[k], d=def[v.def]; if(!d) return;
      d.trips=(d.trips||0)+1; d.rztd=(d.rztd||0)+(v.td?1:0);
    });
    Object.keys(def).forEach(function(t){ var d=def[t]; ["db","bl","run","light","trips","rztd"].forEach(function(k){ lg[k]+=d[k]||0; }); });
    var L={ blitz:lg.bl/(lg.db||1), light:lg.light/(lg.run||1), rz:lg.rztd/(lg.trips||1) };
    // league yards per carry vs light (6 or fewer) and loaded (7+) boxes
    var cl=0,cs=0,yl=0,ys=0;
    Object.keys(this.pl).forEach(function(id){ var p=self.pl[id]; cl+=p.cl; cs+=p.cs; yl+=p.yl; ys+=p.ys; });
    L.ypcLight=yl/(cl||1); L.ypcLoaded=ys/(cs||1); L.ypc=(yl+ys)/((cl+cs)||1);
    var teams=Object.keys(def), out={};
    var rank=function(key){ var s=teams.slice().sort(function(a,b){ return out[b][key]-out[a][key]; }); s.forEach(function(t,i){ out[t][key+"Rank"]=i+1; }); };
    teams.forEach(function(t){
      var d=def[t], K=8;
      out[t]={ blitz:d.bl/(d.db||1), light:d.light/(d.run||1),
               rz:((d.rztd||0)+K*L.rz)/((d.trips||0)+K),       // regressed red-zone TD rate allowed
               rzRaw:(d.rztd||0)/((d.trips||1)), trips:d.trips||0, db:d.db, run:d.run };
    });
    rank("blitz"); rank("light"); rank("rz");
    return { def:out, lg:L, ftnWeek:this.ftnWeek, pl:this.pl, teamDb:this.teamDb, rows:this.rows, matched:this.matched, teams:teams.length };
  };

  // how a player's own splits meet the next defense's scheme. Returns {fit, ...detail}
  function fit(S, id, pos, opp, role){
    var p=S.pl[id], d=S.def[opp], L=S.lg;
    if(!p||!d) return null;
    // receiving: share of team dropbacks targeted, vs blitz and vs a standard rush (weeks he played)
    var B=0,N=0; Object.keys(p.wk).forEach(function(w){ var t=S.teamDb[p.wk[w]+"|"+w]; if(t){ B+=t[0]; N+=t[1]; } });
    var rec=null;
    if(B+N>0 && p.tb+p.tn>0){
      var all=(p.tb+p.tn)/(B+N), K=60;
      var sb=(p.tb+K*all)/(B+K), sn=(p.tn+K*all)/(N+K);
      var mix=function(b){ return b*sb+(1-b)*sn; };
      rec={ fit:mix(d.blitz)/mix(L.blitz), sb:p.tb/(B||1), sn:p.tn/(N||1), tb:p.tb, tn:p.tn };
    }
    var rush=null;
    if(pos==="rb" && p.cl+p.cs>0){
      var Kc=30, rAll=Math.max(0.5,Math.min(1.5,((p.yl+p.ys)/(p.cl+p.cs))/L.ypc));
      var rl=((p.yl+Kc*L.ypcLight*rAll)/(p.cl+Kc))/L.ypcLight, rs=((p.ys+Kc*L.ypcLoaded*rAll)/(p.cs+Kc))/L.ypcLoaded;
      var eff=function(l){ return l*L.ypcLight*rl+(1-l)*L.ypcLoaded*rs; };
      rush={ fit:eff(d.light)/eff(L.light), ypcL:p.cl?p.yl/p.cl:null, ypcS:p.cs?p.ys/p.cs:null, cl:p.cl, cs:p.cs };
    }
    var f;
    if(pos==="rb"){
      var w=role==null?0.75:role;
      f=(rush?rush.fit:1)*w+(rec?rec.fit:1)*(1-w);
    } else f=rec?rec.fit:1;
    if(!isFinite(f)) f=1;
    f=Math.max(0.8,Math.min(1.25,f));
    return { fit:f, rec:rec, rush:rush, d:d };
  }

  // stream a gzipped CSV from fetch() through the accumulator, line by line
  function stream(resp, acc, onProgress){
    if(typeof DecompressionStream==="undefined") return Promise.reject(new Error("this browser can't unzip"));
    var reader=resp.body.pipeThrough(new DecompressionStream("gzip")).pipeThrough(new TextDecoderStream()).getReader();
    var buf="", bytes=0;
    function pump(){
      return reader.read().then(function(r){
        if(r.done){ if(buf) acc.line(buf); return acc; }
        buf+=r.value; bytes+=r.value.length;
        var cut=buf.lastIndexOf("\n");
        if(cut>=0){
          var chunk=buf.slice(0,cut); buf=buf.slice(cut+1);
          var a=0, b;
          while((b=chunk.indexOf("\n",a))>=0){ acc.line(chunk.charCodeAt(b-1)===13?chunk.slice(a,b-1):chunk.slice(a,b)); a=b+1; }
          acc.line(chunk.charCodeAt(chunk.length-1)===13?chunk.slice(a,-1):chunk.slice(a));
        }
        if(onProgress) onProgress(bytes);
        return pump();
      });
    }
    return pump();
  }
  return { Acc:Acc, fit:fit, stream:stream };
})();
/*SCHEME-END*/
