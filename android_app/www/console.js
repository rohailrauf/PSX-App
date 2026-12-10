const BUILD="3.0";const LOGS=[];const LOGMAX=3000;
const ENG=(typeof window!=="undefined"&&window.Engine)||(typeof require!=="undefined"?require("./indicators.js"):null);
function LG(lvl,msg){const t=new Date().toLocaleTimeString("en-GB",{timeZone:"Asia/Karachi",hour12:false});LOGS.push(t+" "+lvl.padEnd(5)+" "+msg);if(LOGS.length>LOGMAX)LOGS.shift()}
const $=s=>document.querySelector(s),sleep=ms=>new Promise(r=>setTimeout(r,ms)),num=t=>parseFloat(String(t).replace(/,/g,""));
const BASE="https://dps.psx.com.pk",SM=1.5,TM=2.5,HOLD=10,IS=.5,COST=.004,K=15,MAXROWS=1300,NP=300;
let token=null,tokAt=0,rows=[],busy=false,ALL=[],IX=null,LIVE={},FUND={},ANN=[],DIAG=[],lastFull=0,lastSlow=0,HOLDINGS=loadHold(),HROWS=[];
const NEG=/suspen|default|halt|delist|show.?cause|penalt|fraud|winding|insolven|qualified (opinion|conclusion)|disqualif|SECP.*(action|order)/i;
const EVT=/board meeting|book closure|financial result|corporate briefing|material information|dividend|bonus|right (issue|share)|merger|acquisition|amalgamation|EOGM|AGM/i;
function loadHold(){try{return JSON.parse(localStorage.getItem("psx_hold")||"null")||{stamp:"",items:[]}}catch(e){return{stamp:"",items:[]}}}

/* ---------- network ---------- */
const psxHeaders=()=>((typeof window!=="undefined"&&window.Capacitor&&window.Capacitor.isNativePlatform&&window.Capacitor.isNativePlatform())?{"Referer":"https://dps.psx.com.pk/","Origin":"https://dps.psx.com.pk"}:{});
async function getToken(force){if(!force&&token&&Date.now()-tokAt<200000)return token;
  const h=await(await fetch(BASE+"/",{credentials:"include",headers:psxHeaders()})).text(),m=h.match(/window\.__ps\s*=\s*(\{[\s\S]*?\})\s*(?:;|<\/script>)/);
  if(m){try{token=JSON.parse(m[1])._k}catch(e){}}tokAt=Date.now();return token}
async function req(path,opt={},fast){let last;for(let i=0;i<4;i++){try{const k=await getToken(i>0),t0=performance.now(),ctl=new AbortController(),to=setTimeout(()=>ctl.abort(),25000);
  let r;try{r=await fetch(BASE+path,{...opt,signal:ctl.signal,credentials:"include",headers:{...psxHeaders(),...(opt.headers||{}),"X-Req-Id":k||"","X-Requested-With":"XMLHttpRequest"}})}finally{clearTimeout(to)}
  const ms=Math.round(performance.now()-t0),m=(opt.method||"GET");
  if(r.ok){const txt=await r.text();LG("INFO",m+" "+path+" -> "+r.status+" "+ms+"ms, "+txt.length+" chars, token "+(k?"yes":"MISSING"));return txt}
  let snip="";try{snip=(await r.text()).replace(/\s+/g," ").slice(0,140)}catch(x){}
  LG("WARN",m+" "+path+" -> "+r.status+" "+ms+"ms, token "+(k?"yes":"MISSING")+(snip?" | body: "+snip:""));
  last=new Error("HTTP "+r.status);last.status=r.status;if(fast&&r.status===404)throw last;
  if(![403,404,429,502,503,504].includes(r.status))throw last}catch(e){last=e;LG("ERROR",(opt.method||"GET")+" "+path+": "+e.message+(/Failed to fetch|NetworkError|Load failed/.test(e.message)?" (network blocked, offline, or the site refused the request)":""));if(e.status===404&&fast)throw e}await sleep(1200*(i+1))}throw last||new Error("request failed: "+path)}
function tbls(html){return[...new DOMParser().parseFromString(html,"text/html").querySelectorAll("table")].map(t=>{let th=[...t.querySelectorAll("thead th")];if(!th.length&&t.rows[0])th=[...t.rows[0].cells];
  return{hs:th.map(x=>x.textContent.trim().toUpperCase()),rows:[...t.querySelectorAll("tbody tr")].map(tr=>[...tr.children].map(x=>x.textContent.trim()))}})}
const tbl=html=>tbls(html)[0]||{hs:[],rows:[]};
const dkey=ms=>{const d=new Date(ms);return d.getFullYear()+"-"+String(d.getMonth()+1).padStart(2,"0")+"-"+String(d.getDate()).padStart(2,"0")};
async function universe(N){const ix=tbl(await req("/indices/KSE100"));
  const iS=ix.hs.findIndex(h=>h.includes("SYMBOL")),iM=ix.hs.findIndex(h=>h.includes("MARKET CAP"));if(iS<0||iM<0)throw new Error("KSE-100 table columns not found: "+ix.hs.join("|"));
  const u=/\(B\)/.test(ix.hs[iM])?1e9:/\(K\)|000/.test(ix.hs[iM])?1e3:1e6;
  return ix.rows.map(r=>[r[iS].split(/\s+/)[0],num(r[iM])*u]).filter(x=>x[0]&&x[1]>0).sort((a,b)=>b[1]-a[1]).slice(0,N)}
const SKIP_LOW=150;
async function allUniverse(){const t=tbl(await req("/screener"));const iS=t.hs.findIndex(h=>h.includes("SYMBOL")),iM=t.hs.findIndex(h=>h.includes("MARKET CAP"));if(iS<0)throw new Error("screener columns not found: "+t.hs.join("|"));
  const out=t.rows.map(r=>[r[iS].split(/\s+/)[0],num(r[iM])]).filter(x=>/^[A-Z][A-Z0-9]{1,9}$/.test(x[0])&&x[1]>0).sort((a,b)=>b[1]-a[1]);
  const kept=out.slice(0,Math.max(0,out.length-SKIP_LOW));LG("INFO","full PSX list: "+out.length+" symbols; skipping lowest "+SKIP_LOW+" by market cap; "+kept.length+" kept");
  DIAG.push("full market universe: "+out.length+" symbols from screener (ETFs included if the screener lists them)");return kept}
async function history(sym){const html=await req("/historical",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:"symbol="+sym});const t=tbl(html);if(!t.hs.length)LG("WARN","history "+sym+": no table in response");
  const ix=n=>t.hs.findIndex(h=>h.includes(n)),iD=Math.max(ix("TIME"),ix("DATE")),iC=ix("CLOSE"),iO=ix("OPEN"),iH=ix("HIGH"),iL=ix("LOW"),iV=ix("VOLUME");
  if(iD<0||iC<0)throw new Error("columns: "+t.hs.join("|"));const mp=new Map();
  t.rows.forEach(r=>{const d=Date.parse(r[iD]),c=num(r[iC]);if(d&&c>0)mp.set(d,{c,o:iO<0?c:(num(r[iO])||c),h:iH<0?c:(num(r[iH])||c),l:iL<0?c:(num(r[iL])||c),v:iV<0?0:(num(r[iV])||0)})});
  const a=[...mp.entries()].sort((x,y)=>x[0]-y[0]).slice(-MAXROWS);
  return{t:a.map(x=>dkey(x[0])),c:a.map(x=>x[1].c),o:a.map(x=>x[1].o),h:a.map(x=>x[1].h),l:a.map(x=>x[1].l),v:a.map(x=>x[1].v)}}
async function liveBoard(){LIVE={};try{const T=tbls(await req("/trading-board/REG/main",{},true));let hd="";
  T.forEach(t=>{const iS=t.hs.findIndex(h=>h.includes("SYMBOL")),iC=t.hs.findIndex(h=>h.startsWith("CURRENT")),iP=t.hs.findIndex(h=>/CHANGE.*%/.test(h));hd=hd||t.hs.join("|");if(iS<0||iC<0)return;
    t.rows.forEach(r=>{const px=num(r[iC]);if(px>0)LIVE[r[iS].split(/\s+/)[0]]={px,chg:iP<0?null:num(r[iP])}})});DIAG.push("live board: "+Object.keys(LIVE).length+" symbols from "+T.length+" tables"+(Object.keys(LIVE).length?"":" | headers: "+hd))}catch(e){DIAG.push("live board failed: "+e.message)}}
async function fundamentals(){FUND={};try{const t=tbl(await req("/screener")),iS=t.hs.findIndex(h=>h.includes("SYMBOL")),iP=t.hs.findIndex(h=>h.startsWith("PE")),iD=t.hs.findIndex(h=>h.startsWith("DIVIDEND"));
  const iSec=t.hs.findIndex(h=>h.includes("SECTOR"));t.rows.forEach(r=>FUND[r[iS].split(/\s+/)[0]]={pe:iP<0?null:num(r[iP]),dy:iD<0?null:num(r[iD]),sector:iSec<0?"":r[iSec]});DIAG.push("screener: "+Object.keys(FUND).length+" rows")}catch(e){DIAG.push("screener failed: "+e.message)}}
const DATE_RE=/\d{1,2}[ ,\/-]+[A-Za-z]{3,9}[ ,\/-]+\d{4}|[A-Za-z]{3,9} \d{1,2},? \d{4}|\d{4}-\d{2}-\d{2}/;
function parseAnn(html,syms){const d=new DOMParser().parseFromString(html,"text/html"),out=[];
  d.querySelectorAll("tr").forEach(tr=>{const c=[...tr.children].map(x=>x.textContent.replace(/\s+/g," ").trim());if(c.length<2)return;
    const sym=c.map(x=>x.split(" ")[0].toUpperCase()).find(x=>syms.has(x));if(!sym)return;
    const dc=c.find(x=>DATE_RE.test(x)),ts=dc?Date.parse(dc.match(DATE_RE)[0]):NaN,title=c.filter(x=>x!==dc&&x.split(" ")[0].toUpperCase()!==sym).sort((a,b)=>b.length-a.length)[0]||"";
    out.push({sym,ts,title})});return out}
async function announcements(syms){ANN=[];const tries=[["POST","/announcements",{type:"C",symbol:"",count:"300",offset:"0"}],["GET","/announcements/companies",null],["GET","/announcements",null]];
  for(const[m,p,b]of tries){try{const o=m==="GET"?{}:{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams(b).toString()};
      const html=await req(p,o,true),a=parseAnn(html,syms);DIAG.push(`announcements ${m} ${p}: ${a.length} rows matched`);if(a.length){ANN=a;return}}
    catch(e){DIAG.push(`announcements ${m} ${p}: ${e.message}`)}}}
const newsFor=sym=>{const it=ANN.filter(a=>a.sym===sym&&(isNaN(a.ts)||Date.now()-a.ts<7*864e5));return{n:it.length,neg:it.some(a=>NEG.test(a.title)),evt:it.some(a=>EVT.test(a.title)),list:it.slice(0,5).map(a=>a.title)}};

/* ---------- portfolio PDF (parsed in your browser only) ---------- */
async function parsePortfolio(lib,buf){const doc=await lib.getDocument({data:buf}).promise,out=[];
  for(let p=1;p<=doc.numPages;p++){const tc=await(await doc.getPage(p)).getTextContent(),lines=[];
    tc.items.forEach(it=>{if(!it.str.trim())return;const y=Math.round(it.transform[5]/3),x=it.transform[4];let L=lines.find(l=>Math.abs(l.y-y)<=1);if(!L)lines.push(L={y,items:[]});L.items.push([x,it.str.trim()])});
    lines.forEach(L=>{const toks=L.items.sort((a,b)=>a[0]-b[0]).map(i=>i[1]).join(" ").split(/\s+/),sym=toks[0];if(!/^[A-Z][A-Z0-9]{1,7}$/.test(sym))return;
      const nums=toks.filter(t=>/^-?[\d,]*\.?\d+$/.test(t)).map(t=>parseFloat(t.replace(/,/g,"")));if(nums.length<5)return;const[,,net,px,amt]=nums.slice(-5);
      if(net>0&&px>0&&Math.abs(net*px-amt)/amt<.01)out.push({sym,qty:net,px})})}return out}

/* ---------- indicators (delegated to Engine in indicators.js) ---------- */
const smaA=(a,k)=>ENG.smaA(a,k);
function proxySeries(st){const cnt=new Map();st.forEach(s=>s.D.t.forEach(d=>cnt.set(d,(cnt.get(d)||0)+1)));
  const need=Math.max(3,Math.floor(st.length*.6)),dates=[...cnt].filter(x=>x[1]>=need).map(x=>x[0]).sort(),maps=st.map(s=>new Map(s.D.t.map((d,i)=>[d,s.D.c[i]]))),last=st.map(()=>null);
  let lvl=100;const L=[];dates.forEach(d=>{let w=0,r=0;st.forEach((s,j)=>{const c=maps[j].get(d);if(c!=null){if(last[j]!=null){const x=c/last[j]-1;if(Math.abs(x)<.12){w+=s.mc;r+=s.mc*x}}last[j]=c}});lvl*=1+(w?r/w:0);L.push(lvl)});return{dates,L}}
const rsiArr=c=>ENG.wilderRsi(c,14);
const wkKey=ds=>{const d=new Date(ds+"T00:00:00");d.setDate(d.getDate()-((d.getDay()+6)%7));return d.getFullYear()+"-"+d.getMonth()+"-"+d.getDate()};
function makeIndex(dates,L,source,st){const n=L.length,R=L.map((x,i)=>i?x/L[i-1]-1:0),d20=smaA(L,20),d50=smaA(L,50),d200=smaA(L,200),dr=rsiArr(L),reg=new Map(),wc=[],mean=a=>a.length?a.reduce((x,y)=>x+y,0)/a.length:0;
  let ck=null,lc=null,det=null;const avg=(a,k)=>a.length>=k?a.slice(-k).reduce((x,y)=>x+y,0)/k:null;
  dates.forEach((d,i)=>{const k=wkKey(d);if(ck!==null&&k!==ck)wc.push(lc);ck=k;lc=L[i];const arr=[...wc.slice(-60),L[i]],w10=avg(arr,10),w20=avg(arr,20),w40=avg(arr,40),wr=arr.length>=15?rsiArr(arr)[arr.length-1]:null;
    const ok=[d50[i],d200[i],dr[i],w20,w40,wr].every(x=>x!=null),c=ok?[L[i]>d50[i],d20[i]>d50[i],L[i]>d200[i],dr[i]>50,L[i]>w20,w10>w20,L[i]>w40,wr>50]:[],pts=c.filter(Boolean).length;
    reg.set(d,!ok?"NEUTRAL":pts>=6?"BULL":pts>=4?"NEUTRAL":"WEAK");
    if(i===n-1)det={pts,dr:dr[i],wr,d20:d20[i],d50:d50[i],d200:d200[i],w10,w20,w40,c}});
  const rm={BULL:[],NEUTRAL:[],WEAK:[]};dates.forEach((d,i)=>{if(i>0)rm[reg.get(dates[i-1])].push(R[i])});
  const ab50=st.filter(s=>{const c=s.D.c,m=smaA(c,50);return m[c.length-1]&&c[c.length-1]>m[c.length-1]}).length;
  const ab20=st.filter(s=>{const c=s.D.c,m=smaA(c,20);return m[c.length-1]&&c[c.length-1]>m[c.length-1]}).length;
  const ab200=st.filter(s=>{const c=s.D.c,m=smaA(c,200);return m[c.length-1]&&c[c.length-1]>m[c.length-1]}).length;
  const l20=L.slice(-20),bm=mean(l20),bs=Math.sqrt(mean(l20.map(x=>(x-bm)**2)));
  return{dates,L,R,source,reg,rmap:new Map(dates.map((d,i)=>[d,R[i]])),state:reg.get(dates[n-1]),r20:L[n-1]/L[n-21]-1,r63:L[n-1]/L[n-64]-1,vs50:L[n-1]/d50[n-1]-1,breadth:ab50/st.length,breadth20:ab20/st.length,breadth200:ab200/st.length,
    regMean:{BULL:mean(rm.BULL),NEUTRAL:mean(rm.NEUTRAL),WEAK:mean(rm.WEAK)},det,bb:{l:bm-2*bs,m:bm,u:bm+2*bs}}}
async function officialIndex(){const tries=[async()=>await history("KSE100"),async()=>{const j=JSON.parse(await req("/timeseries/eod/KSE100",{},true)),d=(j.data||[]).slice().sort((x,y)=>x[0]-y[0]);return{t:d.map(x=>dkey(x[0]>1e11?x[0]:x[0]*1000)),c:d.map(x=>+x[1])}}];
  for(let k=0;k<tries.length;k++){try{const D=await tries[k]();if(D.c.length>=260&&D.c[D.c.length-1]>1000){DIAG.push(`official KSE-100 history: method ${k+1}, ${D.c.length} days, last ${D.c[D.c.length-1]}`);return D}DIAG.push(`KSE-100 history method ${k+1}: only ${D.c.length} rows`)}catch(e){DIAG.push(`KSE-100 history method ${k+1}: ${e.message}`)}}return null}
const MINTV=5e6; // minimum 20-day average traded value, PKR. Liquidity floor for every call. Tune to your broker's view.
const PSX_CFG={minTV:MINTV,currencyLabel:"PKR",SM,TM,HOLD,IS,COST,requireVolume:true,adxMinBrk:20,adxMinPb:18};
const prep=(D,ix)=>ENG.prepSeries(D,ix.reg);
const setupChecks=(P,i)=>ENG.setupChecksGeneric(P,i,PSX_CFG);
const allPass=ENG.allPass;
const setup=(P,i)=>ENG.setup(P,i,PSX_CFG);
const iday=(P,i)=>ENG.iday(P,i,PSX_CFG);
const bearish=(P,i)=>ENG.bearish(P,i,PSX_CFG);
const backtest=P=>ENG.backtestGeneric(P,PSX_CFG);
const sum=ENG.sum;
const shrink=(list,pool)=>ENG.shrinkStats(list,pool,true,K);
function analyse(sym,mc,D,ix,extra){const dq=ENG.dataQualityCheck(D,{minBars:260,maxStaleDays:12,checkVolume:true});if(D.c.length<260)throw new Error("short history");const P=prep(D,ix),n=P.n,sr=[],xr=[];
  for(let i=Math.max(1,n-120);i<n;i++){const r=ix.rmap.get(P.t[i]);if(r!=null){sr.push(P.c[i]/P.c[i-1]-1);xr.push(r)}}
  const mean=a=>a.reduce((x,y)=>x+y,0)/(a.length||1),ms=mean(sr),mx=mean(xr);let cv=0,vx=0,vs=0;sr.forEach((s,i)=>{cv+=(s-ms)*(xr[i]-mx);vx+=(xr[i]-mx)**2;vs+=(s-ms)**2});
  return{sym,mc,extra,dq,P,bt:backtest(P),today:setup(P,n-1),todayI:iday(P,n-1),bear:bearish(P,n-1),corr:vx&&vs?cv/Math.sqrt(vx*vs):null,beta:vx?cv/vx:null}}

/* ---------- five projection scenarios (600-path intraday-aware Monte Carlo) ---------- */
const simulate=(a,e,drift)=>ENG.simulateMC(a.P,a.sym,e,drift,{SM,TM,HOLD,COST,NP:600});
const SCEN=[["History repeats","How often this exact setup made money on this stock (market-filtered, blended with all stocks)",.30],["Random walk","Neutral: no trend, stock keeps its normal daily swings",.15],["Momentum continues","Recent 20-day drift continues at half strength",.20],["Market-led","Stock follows the KSE-100 regime (beta × typical index drift in the current regime)",.20],["Mean reversion","Price is pulled back toward the Bollinger middle band",.15]];
function scenarios(a,e,hist){const P=a.P,n=P.n,i=n-1,r20=(P.c[i]/P.c[i-20]-1)/20,mid=P.s20[i],beta=clamp(a.beta??1,.3,1.5),rg=IX.regMean[IX.state]||0;
  const s=[hist,simulate(a,e,()=>0),simulate(a,e,()=>clamp(.5*r20,-.01,.01)),simulate(a,e,()=>clamp(beta*rg,-.01,.01)),simulate(a,e,p=>clamp(.08*(mid-p)/p,-.01,.01))];
  const w=SCEN.map(x=>x[2]);return{s,win:s.reduce((t,x,k)=>t+x.win*w[k],0),ev:s.reduce((t,x,k)=>t+x.ev*w[k],0),drop:s.slice(1).reduce((t,x)=>t+x.drop,0)/4}}

/* ---------- scoring, calls, holdings ---------- */
const rd=x=>Math.round(x*100)/100;
function levels(a,px,prim,last){const P=a.P,i=P.n-1,at=P.atr[i],up=P.c[i]>P.s50[i]&&P.s50[i]>P.s200[i];let lo,hi,sm=SM,tm=TM,kind,note="";
  const mk=()=>{const E=rd((lo+hi)/2);return{kind,note,lo:rd(lo),hi:rd(hi),E,stop:rd(E-sm*at),target:rd(E+tm*at)}};
  if(prim==="BRK"){lo=last;hi=last+.25*at;kind="Breakout candle completed: buy next session inside this zone";if(px>hi+.25*at)note="Price has already run above the zone: do not chase, wait for a pullback into it.";return mk()}
  if(prim==="PB"){lo=last-.25*at;hi=last+.1*at;kind="Pullback bounce confirmed: buy inside this zone";if(px>hi+.5*at)note="Price is above the zone: wait for a dip back into it.";return mk()}
  if(prim==="IDAY"){lo=last;hi=last+.25*at;sm=tm=IS;kind="Intraday candidate: buy near the open inside this zone (stop and target are ½ ATR)";return mk()}
  if(!up)return{kind:"No buy zone: price is not in a long uptrend (needs price > 50-day > 200-day average)"};
  lo=P.s20[i];hi=P.s20[i]+.5*at;let st="dip";if(px<=hi){if(px>=P.s50[i]){st="bounce";lo=px-.25*at;hi=px+.1*at}else{st="below50";lo=P.s50[i];hi=P.s50[i]+.25*at}}
  const pb=mk();pb.state=st;pb.s50=rd(P.s50[i]);lo=P.hh[i];hi=P.hh[i]+.25*at;const br=mk();
  return{kind:"watch",brk:br,pb,note:"Wait for one of the two triggers."}}
const th=()=>({strict:{p:.5,e:.1,n:15},balanced:{p:.46,e:.05,n:12},aggressive:{p:.42,e:0,n:10}})[$("#sg").value]||{p:.5,e:.1,n:15};
const pct=(arr,x)=>arr.filter(y=>y<=x).length/arr.length,clamp=(x,a,b)=>Math.min(b,Math.max(a,x));
const fmtPKR=x=>"PKR "+Math.round(x).toLocaleString();
const scaleCfg=()=>({maxPct:25,tranchePct:10,dipPct:5,sellPct:25,maxLossPct:3,...((typeof UI!=="undefined"&&UI.settings&&UI.settings.scale)||{})});
const riskPctNow=()=>(typeof UI!=="undefined"&&UI.settings&&UI.settings.riskPct)||1.5;
// shares = the smaller of: capital share (bp% of budget) and risk share (riskPct% of budget at the stop)
const sizeShares=(cap,bp,E,stop)=>{const byCap=Math.floor(cap*bp/100/E),byRisk=E>stop?Math.floor(cap*riskPctNow()/100/(E-stop)):0;return Math.max(0,Math.min(byCap,byRisk))};
function planFor(r,cap){const L=r.lvl||{},held=r.held,buyish=r.buyish,px=r.price,avg=held&&held.avg>0?held.avg:null,q=held?held.qty:0,sz=r.size||0;
  const bp=sz>=1?20:sz>=.6?15:sz>0?10:0;   // base position size as % of budget
  if(!held){
    if(buyish&&bp&&L.E){const sh=sizeShares(cap,bp,L.E,L.stop),amt=sh*L.E,rk=sh*(L.E-L.stop);return{short:`BUY ${bp}%`,tone:"up",text:`BUY up to ${bp}% of budget: ${sh.toLocaleString()} shares = ${fmtPKR(amt)} at ${f(L.lo,2)}–${f(L.hi,2)}. Stop ${f(L.stop,2)} risks ${fmtPKR(rk)} (${(rk/cap*100).toFixed(2)}% of budget; limit ${riskPctNow()}%). Target ${f(L.target,2)}. Do not buy above the zone.`}}
    if(/WATCH/.test(r.call))return{short:"WAIT",tone:"",text:`No position yet. When the trigger fires, buy ${bp||20}% of budget. ${L.kind==="watch"?"Triggers: close above "+f(L.brk.lo,2)+" or the pullback zone.":""}`};
    return{short:"–",tone:"",text:"No position. Stay out until a buy call appears."}}
  const qs=n=>Math.max(1,Math.round(n));
  if(r.action==="EXIT"){const pl=avg?` Your cost ${f(avg,2)}; the price is ${px>=avg?"up":"down"} ${f(Math.abs(px/avg-1)*100,1)}% from it.`:"";
    const half=qs(q*.5),rest=q-half,below=px<=r.chand;
    const keep=below?`The trailing stop ${f(r.chand,2)} is already above the price, so it cannot protect the rest now. Hold the other ${rest.toLocaleString()} shares and sell them on a bounce back to the 20-day average ${f(r.s20,2)}, or if the price closes higher on a day after weakness.`:`Keep the other ${rest.toLocaleString()} shares with a stop at ${f(r.chand,2)}; sell them if a day closes below it, or into a bounce to the 20-day average ${f(r.s20,2)}.`;
    return{short:"SELL 50%",tone:"dn",text:`SELL 50% = about ${half.toLocaleString()} shares, not everything at once. The trend has broken, so reduce exposure now.${pl} ${keep}`}}
  if(r.action==="REDUCE (take profit)")return{short:"SELL 25%",tone:"dn",text:`SELL 25% = about ${qs(q*.25).toLocaleString()} shares. The stock is stretched (RSI or upper band); keep the rest with trailing stop ${f(r.chand,2)}.`};
  if(r.action==="REDUCE")return{short:"SELL 30%",tone:"dn",text:`SELL 30% = about ${qs(q*.3).toLocaleString()} shares. Warning signs are building. Keep the rest and use the trailing stop ${f(r.chand,2)}.`};
  if(avg&&px>=avg*1.15)return{short:"SELL 25%",tone:"dn",text:`Up ${f((px/avg-1)*100,0)}% from your cost ${f(avg,2)}. Take 25% profit (about ${qs(q*.25).toLocaleString()} shares) and trail the rest.`};
  // Scale-in / scale-out plan (user method, with hard limits)
  const SC=scaleCfg(),exp=avg?q*avg/cap*100:0,bullish=r.score>=60&&px>r.s20&&(r.rs||0)>0;
  if(avg&&px<r.s200)return{short:"NO ADD",tone:"dn",text:`Price is below the 200-day average ${f(r.s200,2)}. Do not buy more. Your position is ${exp.toFixed(1)}% of budget at cost ${f(avg,2)}. Sell 50% if the index is weak, and keep the rest for a recovery.`};
  if(avg&&bullish&&px>=avg*(1-SC.maxLossPct/100)){const sell=qs(q*SC.sellPct/100);return{short:`SELL ${SC.sellPct}%`,tone:"dn",text:`Bullish strength: sell ${SC.sellPct}% = about ${sell.toLocaleString()} shares. The price is ${f(Math.abs(px/avg-1)*100,1)}% ${px>=avg?"above":"below"} your cost ${f(avg,2)}, within your ${SC.maxLossPct}% limit for taking profit or a small loss. This lowers your average cost for the next dip.`}}
  if(!avg&&buyish&&bp&&L.E&&px<=L.hi)return{short:"ENTER COST",tone:"",text:`Enter your average cost in the portfolio table. Without it the program cannot check your ${SC.maxPct}% position cap, so it will not suggest adding.`};
  if(buyish&&bp&&L.E&&px<=L.hi&&(!avg||px<=avg*(1-SC.dipPct/100))){
    const room=SC.maxPct-exp;if(room<=0.5)return{short:"AT CAP",tone:"",text:`Position is ${exp.toFixed(1)}% of budget, at your ${SC.maxPct}% cap. No more buying. Wait for strength to sell.`};
    const add=Math.min(SC.tranchePct,room),sh=sizeShares(cap,add,L.E,L.stop);
    return{short:`ADD ${add.toFixed(0)}%`,tone:"up",text:`Dip buy: add ${add.toFixed(1)}% of budget = ${sh.toLocaleString()} shares = ${fmtPKR(sh*L.E)} inside ${f(L.lo,2)}–${f(L.hi,2)}. Position goes from ${exp.toFixed(1)}% to about ${(exp+add).toFixed(1)}% of budget (cap ${SC.maxPct}%).`}}
  if(avg&&px<=avg*.92&&r.s200!=null&&px>r.s200)return{short:"HOLD (dip)",tone:"",text:`Down ${f((1-px/avg)*100,0)}% from your cost but still above the 200-day average. Add 20–30% only when the price returns to a buy zone and a day closes up. Do not average down blindly.`};
  if(avg&&px<=avg*.92)return{short:"HOLD (weak)",tone:"dn",text:`Down ${f((1-px/avg)*100,0)}% from your cost and below the 200-day average. Do not add. Consider cutting the position at the trailing stop ${f(r.chand,2)}.`};
  return{short:"HOLD",tone:"",text:`No action. Keep ${q.toLocaleString()} shares. Trailing stop ${f(r.chand,2)}.`}}
function compute(){const pool={BRK:[],PB:[],IDAY:[]};ALL.forEach(a=>{for(const k in pool)pool[k].push(...a.bt[k])});
  let w=0,c=0;ALL.forEach(a=>{const l=LIVE[a.sym];if(l&&l.chg!=null&&!a.extra){w+=a.mc;c+=a.mc*l.chg}});IX.day=w?c/w:null;
  const out=ALL.map(a=>{const P=a.P,i=P.n-1,last=P.c[i],lv=LIVE[a.sym],px=lv?lv.px:last,pc=k=>last/P.c[i-k]-1,prim=a.today||(a.todayI?"IDAY":null);
    const st=prim?shrink(a.bt[prim],pool[prim]):shrink([...a.bt.BRK,...a.bt.PB],[...pool.BRK,...pool.PB]);
    const sc=scenarios(a,px,{win:st.wr,ev:st.ev,drop:0}),pw=prim==="IDAY"?st.wr:sc.win,ev=prim==="IDAY"?st.ev:sc.ev;
    const rs=pc(63)-IX.r63,nw=newsFor(a.sym),fd=FUND[a.sym]||{},held=HOLDINGS.items.find(h=>h.sym===a.sym);
    const T=th(),edgeOK=prim&&(prim==="IDAY"?st.ev>.05&&st.n>=30&&pw>=.5:pw>=T.p&&ev>T.e&&st.n>=T.n);let call="–",size=1;
    if(edgeOK){if(nw.neg){call="BLOCKED: news";size=0}else if(a.dq&&(!a.dq.ok||a.dq.stale)){call="BLOCKED: stale/illiquid";size=0}else{size=IX.state==="BULL"?1:IX.state==="NEUTRAL"?0.7:0.4;call=IX.state==="WEAK"?"BUY (index weak)":IX.state==="NEUTRAL"?"BUY (reduced)":"BUY";if(nw.evt){call="BUY (news caution)";size*=.5}}}
    if(/^BUY/.test(call)&&sc.s[4].win<.4){call='WATCH: conflicting scenarios';size=0}
    if(call==='–'&&prim&&!nw.neg)call='WATCH: weak edge';const lvl=levels(a,px,prim,last);
    return{sym:a.sym,a,lvl,vr:P.va[i]?P.v[i]/P.va[i]:null,tv:P.va[i]?P.va[i]*P.c[i]/1e6:null,mc:a.mc,extra:a.extra,dq:a.dq,held,price:px,last,day:lv&&lv.chg!=null?lv.chg:(last/P.c[i-1]-1)*100,r1:pc(21),r3:pc(63),r6:pc(126),rsi:P.rsi[i],adx:P.adx?P.adx[i]:null,pdi:P.pdi?P.pdi[i]:null,mdi:P.mdi?P.mdi[i]:null,s20:P.s20[i],s50:P.s50[i],s200:P.s200[i],atr:P.atr[i],bbl:P.bbl[i],bbm:P.s20[i],bbu:P.bbu[i],
      corr:a.corr,beta:a.beta,rs,type:a.today?(a.todayI?"SWING+INTRA":"SWING"):a.todayI?"INTRADAY":"–",prim,n:st.n,wr:pw,ev,drop:sc.drop,sc,st,call,size,pe:fd.pe,dy:fd.dy,news:nw}});
  const m=out.map(r=>.2*r.r1+.4*r.r3+.4*r.r6);
  out.forEach((r,k)=>{const adxPts=r.adx>=25?5:r.adx>=18?2.5:0;r.score=Math.round(20*pct(m,m[k])+(r.price>r.s50?7.5:0)+(r.price>r.s200?7.5:0)+30*clamp((r.ev+.3)/.9,0,1)+(r.prim?10:0)+(r.rsi>=45&&r.rsi<=70?5:0)+adxPts+15*clamp((r.rs+.05)/.2,0,1));r.mom=r.price>r.s50&&r.r3>0&&r.score>=55});
  const CAP=+$("#cap").value||0;out.forEach(r=>{r.buyish=/^BUY/.test(r.call)});
  out.forEach(r=>{const P=r.a.P,i=P.n-1,why=[];let wk=0;const add=(p,t)=>{wk+=p;why.push(t)};
    if(r.price<r.s50)add(2,"price is below the 50-day average (trend broken)");if(r.price<r.s20)add(1,"price is below the 20-day average");if(r.s20<r.s50)add(1,"20-day average is below the 50-day average");
    const chand=P.h22[i]-3*r.atr;r.chand=chand;if(r.price<chand)add(2,"price is below the trailing stop (22-day high minus 3×ATR)");
    if(r.a.bear)add(3,"breakdown: close below the 20-day low on heavy volume");if(r.news.neg)add(3,"negative announcement keywords (suspension / default / halt etc.)");
    if(r.rsi<40)add(1,"RSI is below 40 (weak momentum)");if(r.drop>.5)add(1,"scenarios show over 50% chance of a 1.5×ATR drop in 10 days");
    const over=r.rsi>75||(r.rsi>68&&r.price>r.bbu);r.weak=wk;r.whyWeak=why;r.over=over;
    r.action=wk>=5?"EXIT":wk>=3?"REDUCE":over?"REDUCE (take profit)":/^BUY/.test(r.call)?"ADD":"HOLD";
    if(r.call==='–'&&!r.held&&r.score>=60&&r.price>r.s50&&r.s50>r.s200)r.call='WATCH: wait for trigger';
    if(!r.held&&r.a.bear)r.call="AVOID: breakdown";if(r.held)r.call=r.action==="HOLD"?(r.buyish?r.call:"HOLD"):r.action;r.plan=planFor(r,CAP);});
  out.forEach(r=>r.star=/^BUY/.test(r.call)&&r.size>0&&!r.held);return out}

/* ---------- UI ---------- */
const f=(x,d=1)=>x==null||isNaN(x)?"–":x.toFixed(d),cl=x=>x>=0?"up":"dn",esc=s=>String(s).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const COLS=["#","Symbol","Mkt cap (PKR bn)","Price","Day %","RSI","BB lower","BB middle","BB upper","Corr idx","RS vs idx %","Score","Type","Call","Plan","Win prob","Edge (R)","Trades","Buy zone / Stop / Target","Shares","P/E","Div %","News"];
$("#hd").innerHTML=COLS.map(c=>`<th>${c}</th>`).join("");
const callCls=c=>/^BUY|^ADD/.test(c)?"up":/BLOCK|WAIT|EXIT|REDUCE|AVOID/.test(c)?"dn":"";
function banner(){if(!IX)return;const d=IX.det,cls={BULL:"up",WEAK:"dn",NEUTRAL:""}[IX.state];
  $("#rg").innerHTML=`KSE-100 (${esc(IX.source)}): <b class="${cls}">${IX.state}</b> · ${d?d.pts:"–"}/8 bullish checks · daily RSI <b>${f(d&&d.dr,0)}</b> · weekly RSI <b>${f(d&&d.wr,0)}</b> · 20-day ${f(IX.r20*100)}%${IX.day!=null?` · today ${f(IX.day,2)}%`:""} <span class="note">(click the KSE-100 row for the checklist)</span><br><span class="note">${{BULL:"Index is strong.",NEUTRAL:"Index is mixed.",WEAK:"Index is weak: buy calls are NOT blocked. Check each stock's RS vs idx % for strength."}[IX.state]} Based on the index's own daily and weekly RSI and moving averages. Breadth: ${f(IX.breadth*100,0)}% of stocks above their 50-day average (information only).</span>`}
function idxRow(){if(!IX||!IX.det)return"";const d=IX.det,c=IX.state,L=IX.L[IX.L.length-1];const cc={BULL:"up",WEAK:"dn",NEUTRAL:""}[c];
  return`<tr data-s="KSE100" class="idx" style="cursor:pointer"><td>IDX</td><td><b>KSE-100</b></td><td>–</td><td>${f(L,0)}</td><td class="${IX.day==null?"":cl(IX.day)}">${f(IX.day,1)}</td><td>${f(d.dr,0)}</td><td>${f(IX.bb.l,0)}</td><td>${f(IX.bb.m,0)}</td><td>${f(IX.bb.u,0)}</td><td>1.00</td><td>–</td><td><b>${d.pts}/8</b></td><td><span class="tag">INDEX</span></td><td class="${cc}"><b>MARKET: ${c}</b></td><td>–</td><td>–</td><td>–</td><td>–</td><td class="note">weekly RSI ${f(d.wr,0)}</td><td>–</td><td>–</td><td>–</td><td>–</td></tr>`}
function indexDetails(){const d=IX.det,L=IX.L[IX.L.length-1],T=[`Daily: index ${f(L,0)} above its 50-day average ${f(d.d50,0)}`,`Daily: 20-day average ${f(d.d20,0)} above the 50-day ${f(d.d50,0)}`,`Daily: index above its 200-day average ${f(d.d200,0)}`,`Daily RSI ${f(d.dr,0)} above 50`,`Weekly: index above its 20-week average ${f(d.w20,0)}`,`Weekly: 10-week average ${f(d.w10,0)} above the 20-week ${f(d.w20,0)}`,`Weekly: index above its 40-week average ${f(d.w40,0)}`,`Weekly RSI ${f(d.wr,0)} above 50`];
  $("#mb").innerHTML=`<h2>KSE-100 — <span class="${{BULL:"up",WEAK:"dn",NEUTRAL:""}[IX.state]}">${IX.state}</span> <span class="note">${d.pts} of 8 bullish checks</span></h2><p class="note">Data source: ${esc(IX.source)}.${/proxy/.test(IX.source)?" <b>This is not the official index. It is rebuilt from the 100 stocks weighted by market cap, so its RSI and averages can differ from PSX's published KSE-100.</b>":""}</p>
  <ul>${T.map((t,k)=>ck(d.c[k],t)).join("")}</ul><p><b>Information only.</b> The index state does not block or resize buy calls. Use it to judge the market, and use RS vs idx % to see whether a stock is beating it.</p>
  <p class="note">Bollinger (20,2) on the index: lower ${f(IX.bb.l,0)} · middle ${f(IX.bb.m,0)} · upper ${f(IX.bb.u,0)}. 20-day change ${f(IX.r20*100)}%, 3-month change ${f(IX.r63*100)}%. Breadth (${f(IX.breadth*100,0)}% of stocks above their 50-day average) is shown for information only and does not drive the filter. Past trades taken while the market was WEAK are excluded from every win rate.</p>`;$("#md").hidden=false}
function drawPortfolio(){const H=rows.filter(r=>r.held);if(!HOLDINGS.items.length){$("#pf").innerHTML=`<b>My portfolio</b> — attach your broker statement PDF to get sell / reduce / add calls for what you hold.`;return}
  let tot=0;const body=H.map(r=>{const q=r.held.qty,val=q*r.price,sellq=/^EXIT/.test(r.action)?q:/^REDUCE/.test(r.action)?Math.max(1,Math.round(q/3/10)*10||Math.round(q/3)):0;tot+=val;
    return`<tr data-s="${r.sym}"><td><b>${r.sym}</b></td><td>${q}</td><td>${f(r.price,2)}</td><td>${Math.round(val).toLocaleString()}</td><td><input type="number" step="0.01" class="avg" data-s="${r.sym}" value="${r.held.avg||""}" placeholder="enter" style="width:90px"></td><td class="${cl(r.day)}">${f(r.day,1)}</td><td class="${callCls(r.action)}"><b>${r.action}</b></td><td><b>${r.plan?r.plan.short:"–"}</b></td><td>${f(r.drop*100,0)}%</td><td>${f(r.wr*100,0)}%</td><td>${f(r.chand,2)}</td><td>${r.score}</td><td>${r.news.neg?"⛔":r.news.evt?"⚠":"–"}</td></tr>`}).join("");
  const missing=HOLDINGS.items.filter(h=>!H.find(r=>r.sym===h.sym)).map(h=>h.sym),weak=H.slice().sort((a,b)=>a.score-b.score).slice(0,Math.max(0,H.length-5)).map(r=>r.sym);
  $("#pf").innerHTML=`<b>My portfolio</b> <span class="note">(statement ${esc(HOLDINGS.stamp)} · value at live prices ≈ PKR ${Math.round(tot).toLocaleString()})</span><div class="wrap" style="margin-top:8px"><table style="min-width:760px"><thead><tr><th>Symbol</th><th>Qty</th><th>Price</th><th>Value</th><th>Your avg cost</th><th>Day %</th><th>Action</th><th>Plan</th><th>Drop risk (10d)</th><th>Win prob if added</th><th>Trailing stop</th><th>Score</th><th>News</th></tr></thead><tbody>${body}</tbody></table></div>`+
   (H.length>5?`<div class="note">You hold ${H.length} stocks; your rule is max 5. Weakest by score: <b>${weak.join(", ")}</b> are the first candidates to sell or consolidate.</div>`:"")+(missing.length?`<div class="note">No data for: ${missing.join(", ")}</div>`:"")+`<div class="note">Click any row for the full reasoning. Drop risk = chance of a 1.5×ATR fall within 10 trading days across the scenarios.</div>`}
function draw(){const a=rows.filter(r=>!$("#mo").checked||r.mom||r.star||/^BUY/.test(r.call)||r.held),byMc=rows.filter(r=>!r.extra).sort((x,y)=>y.mc-x.mc).map(r=>r.sym),k=$("#so").value,cap=+$("#cap").value||0;
  a.sort((x,y)=>(y[k]??-1e9)-(x[k]??-1e9));$("#cnt").textContent=`Showing ${a.length} of ${rows.length} stocks · click a row for full details`;
  $("#tb").innerHTML=idxRow()+a.map(r=>{const L=r.lvl,buy=/^BUY/.test(r.call),sd=L&&L.E?L.E-L.stop:0,sh=buy&&r.size&&sd>0?Math.max(0,Math.min(Math.floor(cap*.015*r.size/sd),Math.floor(cap*.2*r.size/L.E))):0;
   const nw=r.news,nb=nw.neg?`<span class="dn" title="${esc(nw.list.join(" | "))}">⛔ ${nw.n}</span>`:nw.evt?`<span title="${esc(nw.list.join(" | "))}">⚠ ${nw.n}</span>`:nw.n?`<span title="${esc(nw.list.join(" | "))}">${nw.n}</span>`:"–";
   return`<tr data-s="${r.sym}" class="${r.star?"top":r.held?"held":""}" style="cursor:pointer"><td>${r.extra?"–":byMc.indexOf(r.sym)+1}</td><td><b>${r.star?"⭐ ":""}${r.held?"● ":""}${r.sym}</b></td><td>${r.extra?"–":f(r.mc/1e9,0)}</td><td>${f(r.price,2)}</td><td class="${cl(r.day)}">${f(r.day,1)}</td><td>${f(r.rsi,0)}</td>
   <td>${f(r.bbl,2)}</td><td>${f(r.bbm,2)}</td><td>${f(r.bbu,2)}</td><td>${f(r.corr,2)}</td><td class="${cl(r.rs)}">${f(r.rs*100)}</td><td><b>${r.score}</b></td><td>${r.type==="–"?"–":`<span class="tag">${r.type}</span>`}</td><td class="${callCls(r.call)}"><b>${r.call}</b></td><td class="${r.plan?(r.plan.tone==="up"?"up":r.plan.tone==="dn"?"dn":""):""}"><b>${r.plan?r.plan.short:"–"}</b></td>
   <td class="${r.wr>=.5?"up":"dn"}"><b>${f(r.wr*100,0)}%</b></td><td class="${cl(r.ev)}">${f(r.ev,2)}</td><td>${r.n}</td><td>${buy?`${f(L.lo,2)}–${f(L.hi,2)} / ${f(L.stop,2)} / ${f(L.target,2)}`:L&&L.kind==="watch"?`<span class="note">Watch: close &gt; ${f(L.brk.lo,2)} or ${L.pb.state==="dip"?"dip "+f(L.pb.lo,2)+"–"+f(L.pb.hi,2):L.pb.state==="bounce"?"up-day above 50d "+f(L.pb.s50,2):"reclaim 50d "+f(L.pb.s50,2)}</span>`:"–"}</td><td>${sh?sh.toLocaleString():"–"}</td><td>${f(r.pe,1)}</td><td>${f(r.dy,1)}</td><td>${nb}</td></tr>`}).join("")||`<tr><td colspan="23">No stocks match.</td></tr>`;drawPortfolio()}
function levelsHtml(r){const L=r.lvl,d=x=>`${f((x/r.price-1)*100,1)}% from the current price ${f(r.price,2)}`,z=(Z,t)=>`<li><b>${t}</b>: buy zone <b>${f(Z.lo,2)}–${f(Z.hi,2)}</b> (${d((Z.lo+Z.hi)/2)}) · stop <b>${f(Z.stop,2)}</b> · target <b>${f(Z.target,2)}</b></li>`;
  if(!L)return"";if(L.kind==="watch")return`<ul>${z(L.brk,"Trigger 1 — breakout: buy only after a day closes above "+f(L.brk.lo,2)+" on at least 1.3× normal volume")}${z(L.pb,L.pb.state==="dip"?"Trigger 2 — pullback: buy on a dip into the zone when RSI is 58 or lower and a day closes higher":L.pb.state==="bounce"?"Trigger 2 — bounce: price is already under the 20-day average; buy after a day that closes higher than the day before, while price stays above the 50-day average ("+f(L.pb.s50,2)+") and RSI is 38 or more":"Trigger 2 — recovery: price is below the 50-day average; wait for a close back above "+f(L.pb.s50,2)+", then a bounce day")}</ul><p class="note">Levels are for the next session and are recalculated after each close. The current price is not a buy level.</p>`;
  if(!L.E)return`<p>${L.kind}.</p>`;return`<p>${L.kind}.${L.note?" <b>"+L.note+"</b>":""}</p><ul>${z(L,"Plan")}</ul><p class="note">Risk per share ${f(L.E-L.stop,2)} (${f((L.E-L.stop)/L.E*100,1)}%). Do not buy above the zone; if price is above it, skip or wait.</p>`}
function ck(ok,t){return`<li>${ok?"✅":"⬜"} ${t}</li>`}
function details(sym){if(sym==="KSE100")return indexDetails();const r=rows.find(x=>x.sym===sym);if(!r)return;const a=r.a,P=a.P,i=P.n-1,c=r.last,intra=r.prim==="IDAY",sd=(intra?IS:SM)*r.atr,vr=P.v[i]/P.va[i],H=r.held;
  const up=c>r.s50&&r.s50>r.s200,hh=P.hh[i],rr=r.rsi;
  const swing=`<li><b>Breakout setup</b> (all four needed)</li>${ck(up,`Long uptrend: last close ${f(c,2)} > 50-day ${f(r.s50,2)} > 200-day ${f(r.s200,2)}`)}${ck(c>=hh,`Close at or above the 20-day high ${f(hh,2)}`)}${ck(vr>=1.3,`Volume ${f(vr,1)}× the 20-day average (needs ≥1.3×)`)}${ck(rr<78,`RSI ${f(rr,0)} below 78`)}
  <li><b>Pullback setup</b> (all five needed)</li>${ck(r.s20>r.s50&&r.s50>r.s200,`20-day ${f(r.s20,2)} > 50-day ${f(r.s50,2)} > 200-day ${f(r.s200,2)}`)}${ck(c>=r.s50,`Close ${f(c,2)} not below the 50-day average ${f(r.s50,2)}`)}${ck(c<=r.s20+.5*r.atr,`Close not more than ½ ATR above the 20-day average (limit ${f(r.s20+.5*r.atr,2)})`)}${ck(rr>=38&&rr<=58,`RSI ${f(rr,0)} between 38 and 58`)}${ck(c>P.c[i-1],`Up day: close ${f(c,2)} above the previous close ${f(P.c[i-1],2)}`)}
  <li class="note">Signals read the last completed daily candle (${P.t[i]}), not the live price.</li>`;
  const sc=r.sc.s.map((x,k)=>`<tr><td>${SCEN[k][0]}<div class="note">${SCEN[k][1]}</div></td><td>${SCEN[k][2]*100}%</td><td class="${x.win>=.5?"up":"dn"}"><b>${f(x.win*100,0)}%</b></td><td class="${cl(x.ev)}">${f(x.ev,2)}</td></tr>`).join("");
  const sell=r.whyWeak.length?`<ul>${r.whyWeak.map(t=>`<li>⚠ ${t}</li>`).join("")}</ul>`:"<p>No warning signs triggered.</p>";
  $("#mb").innerHTML=`<h2>${r.sym} — <span class="${callCls(r.call)}">${esc(r.call)}</span> <span class="note">score ${r.score} · ${r.type}</span></h2>
  <p>${H?`You hold <b>${H.qty}</b> shares. Suggested action: <b class="${callCls(r.action)}">${r.action}</b>.`:"Not in your portfolio."} Price ${f(r.price,2)} (${f(r.day,1)}% today). Market: <b>${IX.state}</b>.</p>
  <h3>Why ${/^BUY|ADD/.test(r.call)?"buy":/EXIT|REDUCE|SELL|AVOID/.test(r.call)?"sell / avoid":"no action"}</h3>
  <p><b>Buy conditions</b></p><ul>${swing}${ck(intra||a.todayI,`Intraday: close in top 25% of the day's range with volume ≥1.2× and price above the 20-day average`)}${ck(IX.state!=="WEAK",`Index not weak (now ${IX.state})`)}${ck(!r.news.neg,"No negative announcement keywords")}${ck(r.wr>=th().p&&r.ev>th().e,`Win probability ${f(r.wr*100,0)}% (needs ≥${f(th().p*100,0)}%) and edge ${f(r.ev,2)}R (needs >${th().e})`)}${ck(r.n>=th().n,`Enough history: ${r.n} past trades of this setup (needs ≥${th().n})`)}</ul>
  <p><b>Sell / weakness conditions</b> (weakness points ${r.weak}; 3–4 = reduce, 5+ = exit)</p>${sell}${r.over?"<p>⚠ Overextended (RSI high / above upper Bollinger band): taking part profit is reasonable.</p>":""}
  <h3>Five scenarios (10 trading days, "win" = ends in profit after 0.4% costs)</h3><div class="wrap"><table style="min-width:520px"><thead><tr><th>Scenario</th><th>Weight</th><th>Win prob</th><th>Edge (R)</th></tr></thead><tbody>${sc}<tr><td><b>Combined win probability</b></td><td>100%</td><td><b>${f(r.sc.win*100,0)}%</b></td><td>${f(r.sc.ev,2)}</td></tr></tbody></table></div>
  <p class="note">Chance of a 1.5×ATR drop within 10 days: <b>${f(r.drop*100,0)}%</b>. Scenarios use this stock's own last 250 daily moves; they are statistics, not predictions.${intra?" For intraday calls the probability is the historical hit rate of that setup (daily bars only).":""}</p>
  <h3>Position plan</h3><p><b>${r.plan?r.plan.short:"–"}</b>: ${r.plan?esc(r.plan.text):""}</p><h3>Levels</h3>${levelsHtml(r)}<ul><li>Bollinger (20,2): lower ${f(r.bbl,2)} · middle ${f(r.bbm,2)} · upper ${f(r.bbu,2)}</li><li>Trailing stop for holders: ${f(r.chand,2)} · ATR (normal daily range) ${f(r.atr,2)}</li><li>RSI ${f(r.rsi,0)} · correlation with index ${f(r.corr,2)} · beta ${f(r.beta,2)} · strength vs index ${f(r.rs*100)}% (3 months)</li><li>P/E ${f(r.pe,1)} · dividend yield ${f(r.dy,1)}%</li></ul>
  <h3>Announcements (last 7 days)</h3>${r.news.list.length?`<ul>${r.news.list.map(t=>`<li>${esc(t)}</li>`).join("")}</ul><p class="note">Keyword-based only; open the original announcement.</p>`:"<p>None found.</p>"}
  <p class="note">Educational statistics, not financial advice.</p>`;$("#md").hidden=false}
document.addEventListener("click",e=>{const tr=e.target.closest&&e.target.closest("tr[data-s]");if(tr)return details(tr.dataset.s);if(e.target.id==="mx"||e.target.id==="md")$("#md").hidden=true});
["#mo","#so","#cap"].forEach(s=>$(s).onchange=()=>rows.length&&draw());$("#sg").onchange=()=>{if(rows.length){rows=compute();draw()}};
async function loadExtra(){const have=new Set(ALL.map(a=>a.sym));for(const h of HOLDINGS.items){if(have.has(h.sym))continue;try{ALL.push(analyse(h.sym,0,await history(h.sym),IX,true))}catch(e){DIAG.push("holding "+h.sym+": "+e.message)}}}
async function refreshLight(){const slow=Date.now()-lastSlow>15*60e3;DIAG=DIAG.filter(x=>!/^(live)/.test(x)&&!(slow&&/^(screener|announcements)/.test(x)));
  await Promise.all([liveBoard(),...(slow?[fundamentals(),announcements(new Set(ALL.map(a=>a.sym)))]:[])]);if(slow)lastSlow=Date.now();rows=compute();banner();draw()}
const isPsxTab=()=>typeof UI==="undefined"||UI.tab==="psx";
const setPsxSt=(txt,isHtml)=>{if(!isPsxTab())return;if(isHtml)$("#st").innerHTML=txt;else $("#st").textContent=txt};
async function scan(){if(busy)return;busy=true;$("#go").disabled=true;DIAG=[];
  try{
    // Stage 1: KSE-100 (about 100 stocks) — shown as soon as it loads
    setPsxSt("Loading KSE-100 stocks…");
    LG("INFO","scan start: build "+BUILD);const u=await universe(100);LG("INFO","KSE-100 list: "+u.length+" stocks, first "+(u[0]||[""])[0]);const q=u.map(x=>[...x]),ld=[],seen=new Set(u.map(x=>x[0]));let done=0,fail=0;
    HOLDINGS.items.forEach(h=>{if(!seen.has(h.sym)){q.push([h.sym,0,true]);seen.add(h.sym)}});
    const total=q.length;
    await Promise.all([0,1,2].map(async()=>{while(q.length){const[s,mc,ex]=q.shift();try{ld.push({sym:s,mc,extra:!!ex,D:await history(s)})}catch(e){fail++;DIAG.push("history "+s+": "+e.message)}
      setPsxSt(`Loaded ${++done}/${total} KSE-100 stocks…`);await sleep(300)}}));
    LG(ld.length<10?"ERROR":"INFO","KSE-100 history loaded: "+ld.length+" of "+total+" (failures: "+fail+")");if(ld.length<10)throw new Error("only "+ld.length+" of "+total+" KSE-100 stocks loaded. Press Diagnostics, then Copy log, and send me the log.");
    const ex=ld.filter(s=>!s.extra),off=await officialIndex();const top=ex.slice().sort((x,y)=>y.mc-x.mc).slice(0,100);
    IX=off?makeIndex(off.t,off.c,"official KSE-100 history",ex):(p=>makeIndex(p.dates,p.L,"proxy built from the 100 largest stocks (official index history not available)",top))(proxySeries(top));
    ALL=[];ld.forEach(s=>{try{ALL.push(analyse(s.sym,s.mc,s.D,IX,s.extra))}catch(e){fail++}});
    setPsxSt("Checking live prices, fundamentals and announcements…");
    await Promise.all([liveBoard(),fundamentals(),announcements(new Set(ALL.map(a=>a.sym)))]);lastSlow=Date.now();
    rows=compute();lastFull=Date.now();banner();if(isPsxTab())draw();
    setPsxSt(`KSE-100 shown: ${rows.length} stocks. Loading other PSX stocks in the background…`);
    // Stage 2: rest of PSX, added to the same table as it loads
    let others=[];try{others=(await allUniverse()).filter(x=>!seen.has(x[0]))}catch(e){DIAG.push("full PSX list failed: "+e.message)}
    const pool=others.slice();let n2=0,f2=0;
    const worker=async()=>{while(pool.length){const[s,mc]=pool.shift();let D=null;
        for(let t=0;t<2&&!D;t++){try{D=await history(s)}catch(e){DIAG.push("history "+s+": "+e.message);await sleep(1500)}}
        if(!D){f2++;}else{try{ALL.push(analyse(s,mc,D,IX,false));seen.add(s);n2++}catch(e){f2++}}
        if(n2%20===0&&n2>0){rows=compute();if(isPsxTab())draw()}
        setPsxSt(`KSE-100 shown. Other PSX stocks: ${n2} added, ${f2} skipped, ${pool.length} left…`);await sleep(250)}};
    await Promise.all([worker(),worker()]);
    rows=compute();banner();if(isPsxTab())draw();
    setPsxSt(`Updated ${new Date().toLocaleString()} · ${rows.length} stocks (${others.length?n2+" of "+others.length+" other PSX stocks added":"no additional PSX stocks in the list (or the list failed, see log)"}${f2?`, ${f2} skipped`:""}) · ${rows.filter(r=>r.star).length} BUY calls`+(ANN.length?` · ${ANN.length} announcements read`:" · announcements unavailable (see Diagnostics)"));
  }
  catch(e){LG("ERROR","scan failed: "+e.message+" | "+String(e.stack||"").split("\n").slice(1,3).join(" / "));setPsxSt(`<span class="dn">Scan failed: ${esc(e.message)}. Open Diagnostics → Copy log and send it to me.</span>`,true)}
  sched();lastRef=Date.now();busy=false;$("#go").disabled=false}
let nextAt=Infinity,lastRef=0;const sched=()=>{nextAt=$("#au").checked?Date.now()+(+$("#iv").value)*60e3:Infinity};
function mktNote(){try{const p=Object.fromEntries(new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Karachi",weekday:"short",hour:"2-digit",minute:"2-digit",hour12:false}).formatToParts(new Date()).map(x=>[x.type,x.value])),m=+p.hour*60+ +p.minute,wk=!["Sat","Sun"].includes(p.weekday);
  return wk&&m>=555&&m<=930?"PSX hours (approx. 09:15–15:30 PKT)":wk?"outside PSX hours: prices will not move":"weekend: prices will not move"}catch(e){return""}}
async function tick(force){if(busy||!ALL.length)return;if(Date.now()-lastFull>6*3600e3)return scan();busy=true;
  try{await refreshLight();lastRef=Date.now();const n=Object.keys(LIVE).length;setPsxSt(`Prices refreshed ${new Date().toLocaleTimeString()} · live prices ${n?n+" stocks":'<span class="dn">unavailable (see Diagnostics)</span>'} · ${rows.filter(r=>r.star).length} BUY calls`,true)}
  catch(e){setPsxSt(`<span class="dn">Refresh failed at ${new Date().toLocaleTimeString()}: ${esc(e.message)}. Will retry next cycle.</span>`,true)}
  sched();busy=false}
function clock(){const left=nextAt-Date.now();if(left<=0&&!busy&&ALL.length)tick();
  if(!isPsxTab()){$("#cd").textContent="";return}
  const mm=Math.max(0,Math.floor(left/60e3)),ss=Math.max(0,Math.floor(left%60e3/1000));
  $("#cd").textContent=(lastRef?"Last price refresh "+new Date(lastRef).toLocaleTimeString()+" · ":"")+(nextAt===Infinity?"auto-refresh off":busy?"refreshing…":`next in ${mm}:${String(ss).padStart(2,"0")}`)+" · "+mktNote()}
$("#go").onclick=scan;$("#rf").onclick=()=>tick(true);$("#au").onchange=sched;$("#iv").onchange=sched;sched();setInterval(clock,1000);document.addEventListener("visibilitychange",clock);
function showLog(){
  if(typeof UI!=="undefined"&&UI.tab==="crypto"&&window.CryptoMarket){const d=window.CryptoMarket.diag||[];$("#dp").textContent=d.length?d.join("\n"):"Crypto log is empty.";return}
  if(typeof UI!=="undefined"&&UI.tab==="commodities"&&window.CommoditiesMarket){const d=window.CommoditiesMarket.diag||[];$("#dp").textContent=d.length?d.join("\n"):"Commodities log is empty.";return}
  $("#dp").textContent=LOGS.length?LOGS.slice(-600).join("\n"):"Log is empty.";
}
async function connTest(){LG("INFO","=== connection test start (build "+BUILD+", ui.js "+(window.UI_OK?"loaded":"NOT loaded")+")");
  const steps=[["home page (token)",()=>req("/")],["KSE-100 index page",()=>req("/indices/KSE100")],["OGDC history",()=>req("/historical",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:"symbol=OGDC"})],["screener",()=>req("/screener")]];
  for(const[n,fn]of steps){try{await fn();LG("INFO","test OK: "+n)}catch(e){LG("ERROR","test FAILED: "+n+": "+e.message)}}
  LG("INFO","=== connection test end");showLog()}
$("#dg").onclick=()=>{const open=$("#dp").hidden;$("#dpb").hidden=!open;$("#dp").hidden=!open;if(open)showLog()};
$("#lt").onclick=()=>{$("#dpb").hidden=false;$("#dp").hidden=false;connTest()};
$("#lcp").onclick=async()=>{const txt=LOGS.join("\n")||"Log is empty.";try{await navigator.clipboard.writeText(txt);$("#lcp").textContent="Copied ✓"}catch(e){$("#dp").hidden=false;$("#dp").textContent=txt;$("#st").textContent="Clipboard blocked: select the text in the log box and copy it."}setTimeout(()=>$("#lcp").textContent="Copy log",2000)};
$("#ldl").onclick=()=>{const blob=new Blob([`PSX console build ${BUILD}\n`+(window.UI_OK?"ui.js loaded":"ui.js NOT loaded")+"\n"+LOGS.join("\n")],{type:"text/plain"}),a=document.createElement("a");a.href=URL.createObjectURL(blob);a.download="psx_log_"+new Date().toISOString().slice(0,16).replace(/[:T]/g,"-")+".txt";a.click()};
$("#lclr").onclick=()=>{LOGS.length=0;showLog()};
setTimeout(()=>{$("#build").textContent="Build "+BUILD+(window.UI_OK?"":" · WARNING: ui.js did not load. Remove the extension and load the whole folder again.");LG(window.UI_OK?"INFO":"ERROR","started: build "+BUILD+", ui.js "+(window.UI_OK?"loaded":"NOT loaded"))},1500);
$("#pb").onclick=()=>$("#pf_in").click();
document.addEventListener("change",e=>{if(!e.target.classList.contains("avg"))return;const h=HOLDINGS.items.find(x=>x.sym===e.target.dataset.s);if(!h)return;h.avg=+e.target.value||0;try{localStorage.setItem("psx_hold",JSON.stringify(HOLDINGS))}catch(x){}rows=compute();draw()});
$("#pf_in").onchange=async e=>{const file=e.target.files[0];if(!file)return;try{if(typeof pdfjsLib!=="undefined"&&pdfjsLib.GlobalWorkerOptions)pdfjsLib.GlobalWorkerOptions.workerSrc="pdf.worker.min.js";
  const items=await parsePortfolio(pdfjsLib,new Uint8Array(await file.arrayBuffer()));if(!items.length)throw new Error("no holdings found in this PDF");
  HOLDINGS={stamp:new Date().toLocaleDateString(),items};try{localStorage.setItem("psx_hold",JSON.stringify(HOLDINGS))}catch(x){}
  if(ALL.length){busy=true;$("#st").textContent="Loading your holdings…";await loadExtra();busy=false;rows=compute();draw();$("#st").textContent="Portfolio attached: "+items.map(x=>x.sym).join(", ")}else $("#st").textContent="Portfolio attached ("+items.length+" stocks). It will appear when the scan finishes."}
  catch(err){busy=false;$("#st").innerHTML=`<span class="dn">Could not read the PDF: ${esc(err.message)}</span>`}e.target.value=""};
$("#pc").onclick=()=>{if(HOLDINGS.items.length&&!confirm("Clear your saved portfolio holdings?"))return;HOLDINGS={stamp:"",items:[]};localStorage.removeItem("psx_hold");rows.forEach(r=>r.held=null);if(ALL.length){rows=compute();draw()}else drawPortfolio()};
if(typeof module==="undefined")scan();
