/* Game Royale – Glücksrad für den Spieleabend
   Lokal (ein Gerät, offline) oder live mit Gruppe (Handys + Anzeige auf TV/Tablet).
   Party-Modus: Glück-/Pechfelder mit Ereigniskarten, Minispiele, Items, Bonus-Sterne, Finale Wendung. */
'use strict';
{
const D=window.GR_DATA;
const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const TAU=Math.PI*2;
const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
const KEY='spieleabend-v1',LKEY='spieleabend-listen',PKEY='gr-local',BKEY='gr-board';
// Kartensymbole + Farbe; \uFE0E erzwingt Text- statt Emoji-Darstellung, damit die Farbe greift
const AV=[['♠','#d4af37'],['♥','#e0303c'],['♦','#f0d78a'],['♣','#3fae6e'],['♛','#5b9be6'],['★','#c77dff'],['♞','#f08a3c'],['✦','#35c4bc'],['♜','#e6e0cf'],['⚜','#ff6fa8'],['♚','#9ccf4a'],['☘','#4fc3f7']].map(([s,c])=>[s+'\uFE0E',c]);
const ITEM_SYM={shield:'⛨',dbl:'×2',respin:'↻'};
const ALPH='ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const uid=()=>Math.random().toString(36).slice(2,10);
const clone=o=>JSON.parse(JSON.stringify(o));
const pick=a=>a[Math.floor(Math.random()*a.length)];

const PTS0={d1:2,d2:1,star:3,lucky:1,robin:2,allinWin:3,allinLose:2,twist:5};
const PRESET={
  classic:{mode:'classic',events:'off',duelAuto:0,itemsDuel:false,itemsBox:false,stars:false,twist:false},
  party:{mode:'party',events:'few',duelAuto:2,itemsDuel:true,itemsBox:true,stars:true,twist:true},
};
const cfg0=()=>({...PRESET.party,deckOff:{},mgOff:{},custom:[],pts:{...PTS0}});
const fresh=()=>({phase:'setup',
  setup:{players:['Anna','Ben','Chris','Dana'],av:[0,1,2,3],games:['Catan','Uno','Codenames','Wizard','Skat'],rounds:4,doubleFinal:true,turnMode:'round',cfg:cfg0()},
  players:[],rounds:0,doubleFinal:true,turnMode:'round',cfg:cfg0(),remaining:[],history:[],
  current:null,ranking:null,jokerPick:false,jokerPicker:null,viaJoker:false,card:null,mg:null,twist:null,twistDone:false,
  mod:{},items:{},claims:{},used:{},stats:{jokers:{}},stars:null,rot:0,spin:null,started:0,eveningId:''});

let S=null;
let P={sound:true,group:'',me:{},device:'phone',dev:uid(),seenIntro:false};
let V='home';                  // home | app | group | board | tv
let srv=false,ws=null,live=false,ver=0,presence={tv:0,phones:0},cloudBoard=[],retry=0;
let sent=new Map(),draft=null,setupTimer=0;
let anim=null,dispRot=0,lastSpinId=null,drag=null,pdrag=null,dragW=null,pendingRender=false,whoAsked='',tvAudioOk=false,lastTurnKey='',armed={};
let storyB=null,storyURL='',storyFile=null,dlNS=null,run=null,mgView=null,lastCardKey='';

/* ---------- Speichern ---------- */
const store={get(k){try{return JSON.parse(localStorage.getItem(k))}catch(e){return null}},set(k,v){try{localStorage.setItem(k,JSON.stringify(v));return true}catch(e){return false}}};
const savePrefs=()=>store.set(PKEY,P);
const saveLocal=()=>{if(!P.group)store.set(KEY,S)};
function normCfg(c){c=c||{};return{...cfg0(),...c,deckOff:{...(c.deckOff||{})},mgOff:{...(c.mgOff||{})},custom:[...(c.custom||[])],pts:{...PTS0,...(c.pts||{})}}}
function freeAv(used){for(let i=0;i<AV.length;i++)if(!used.includes(i))return i;return used.length%AV.length}
function normalize(st){
  const f=fresh(),s={...f,...(st||{})};
  s.setup={...f.setup,...((st&&st.setup)||{})};s.setup.cfg=normCfg(s.setup.cfg);s.cfg=normCfg(s.cfg);
  s.setup.players=s.setup.players||[];s.setup.games=s.setup.games||[];
  if(!Array.isArray(s.setup.av))s.setup.av=[];
  s.setup.players.forEach((_,i)=>{if(typeof s.setup.av[i]!=='number')s.setup.av[i]=freeAv(s.setup.av.slice(0,i))});
  s.setup.av.length=s.setup.players.length;
  s.players=(s.players||[]).map((p,i)=>({sym:AV[i%AV.length][0],col:AV[i%AV.length][1],...p}));
  s.history=(s.history||[]).map(h=>h.type?h:{type:'game',...h});s.history.forEach(h=>{if(h.type==='game'&&!h.mult)h.mult=1});
  ['mod','items','claims','used'].forEach(k=>{s[k]=s[k]||{}});s.stats=s.stats||{jokers:{}};s.stats.jokers=s.stats.jokers||{};
  return s;
}

/* ---------- Spiellogik ---------- */
const clean=a=>{const seen=new Set();return a.map(s=>String(s).trim()).filter(s=>s&&!seen.has(s.toLowerCase())&&seen.add(s.toLowerCase()))};
const actives=(s=S)=>s.players.filter(p=>!p.out);
const player=(id,s=S)=>s.players.find(p=>p.id===id)||{id,name:'?',sym:'?',col:'#888'};
const nm=(id,s=S)=>player(id,s).name;
const gamesPlayed=(s=S)=>s.history.filter(h=>h.type==='game').length;
const isFinal=(s=S)=>gamesPlayed(s)+1===s.rounds;
const gameMult=(s=S)=>Math.max(1,isFinal(s)&&s.doubleFinal?2:1,s.mod.nextMult||1,isFinal(s)?(s.mod.finalMult||1):1);
function calc(order,tie,mult=1){const n=order.length,out=[];order.forEach((id,i)=>{const rank=i&&tie[i]?out[i-1].rank:i+1;out.push({id,rank,pts:(n-rank)*mult})});return out}
function totals(s=S){const t={};s.players.forEach(p=>t[p.id]=0);
  s.history.forEach(h=>{(h.res||[]).forEach(r=>{if(r.id in t)t[r.id]+=r.pts});Object.entries(h.delta||{}).forEach(([k,v])=>{if(k in t)t[k]+=v})});return t}
function standings(s=S){const t=totals(s),list=actives(s).map(p=>({...p,total:t[p.id]})).sort((a,b)=>b.total-a.total);
  list.forEach((p,i)=>p.rank=i&&p.total===list[i-1].total?list[i-1].rank:i+1);return list}
function spinner(s=S){
  const a=actives(s);if(!a.length)return{id:'',name:'',sym:'',col:''};
  const r=gamesPlayed(s);
  if(s.turnMode==='last'&&r>0){const t=totals(s),min=Math.min(...a.map(p=>t[p.id])),low=a.filter(p=>t[p.id]===min);return low[r%low.length]}
  return a[r%a.length];
}
const lastPlayer=(s=S)=>{const st=standings(s);return st[st.length-1]};
const leader=(s=S)=>{const st=standings(s);return st[0]&&st[0].total>0?st[0]:null};
const avHtml=(p,cls='')=>`<span class="av ${cls}" style="--c:${esc(p.col||'#d4af37')}" aria-hidden="true">${esc(p.sym||'')}</span>`;
const meId=(s=S)=>{const n=((P.me||{})[P.group]||'').toLowerCase();if(!n)return null;const p=actives(s).find(x=>x.name.toLowerCase()===n);return p?p.id:null};
const canSpinBase=(s=S)=>s.phase==='play'&&!s.current&&!s.jokerPick&&!s.card&&!s.mg&&!s.twist&&!anim&&s.remaining.length>0;
const myTurn=()=>!live||meId()===spinner().id;
const fill=(t,s,by)=>{const L=leader(s),Z=lastPlayer(s),p=s.cfg.pts;
  return t.replace(/\{(\w+)\}/g,(m,k)=>k==='spinner'?nm(by,s):k==='leader'?(L?L.name:'Der Führende'):k==='last'?(Z?Z.name:'Der Letzte'):(k in p?p[k]:m))};

/* Rad-Felder: Spiele, dazwischen Glück/Pech gleichmäßig verteilt, Joker immer zuletzt */
function wheelItems(games,cfg){
  if(!games.length)return[];
  const k={off:0,few:1,many:2}[cfg.events]||0,sp=[];for(let i=0;i<k;i++)sp.push('luck','bad');
  const buckets=sp.length+1,out=[];let gi=0;
  for(let b=0;b<buckets;b++){const size=Math.floor(games.length/buckets)+(b<games.length%buckets?1:0);
    for(let j=0;j<size;j++){out.push({t:'game',name:games[gi],gi});gi++}
    if(b<sp.length)out.push({t:sp[b]})}
  out.push({t:'joker'});return out;
}
const curItems=(s=S)=>wheelItems(s.remaining,s.cfg);

/* Ereigniskarten */
function deckCards(s,deck){return[...D[deck],...s.cfg.custom.filter(c=>c.deck===deck).map(c=>({...c,kind:'custom'}))].filter(c=>!s.cfg.deckOff[c.id])}
function feasible(s,c){
  switch(c.kind){
    case 'veto':return s.remaining.length>s.rounds-gamesPlayed(s);
    case 'robin':{const L=leader(s),Z=lastPlayer(s);return!!L&&Z&&Z.id!==L.id}
    case 'swap':return actives(s).length>=2;
    case 'duel':return mgTypes(s).length>0;
    case 'itembox':return s.cfg.itemsBox;
    default:return true;
  }
}
function pickCard(s,deck){
  let pool=deckCards(s,deck).filter(c=>feasible(s,c));if(!pool.length)return null;
  let fresh_=pool.filter(c=>!s.used[c.id]);if(!fresh_.length){pool.forEach(c=>delete s.used[c.id]);fresh_=pool}
  return pick(fresh_).id;
}
function makeCard(s,deck,id,by){
  const c=deckCards(s,deck).find(x=>x.id===id);if(!c)return null;s.used[id]=true;
  return{deck,id,title:c.title,text:fill(c.text,s,by),kind:c.kind,by,need:c.kind==='swap'?'target':c.kind==='veto'?'game':null,pts:c.pts|0,target:c.target||'spinner'};
}
function useShield(s,pid){if(s.items[pid]==='shield'){delete s.items[pid];return true}return false}
function giveItem(s,pid){const it=pick(Object.keys(D.items));s.items[pid]=it;return it}
function applyCard(s,c,arg){
  const by=c.by,p=s.cfg.pts,e={type:'event',deck:c.deck,card:c.id,title:c.title,text:c.text,by,delta:{}};
  switch(c.kind){
    case 'double':s.mod.nextMult=2;break;
    case 'lucky':e.delta[by]=p.lucky;break;
    case 'revjoker':{const Z=lastPlayer(s);s.jokerPick=true;s.jokerPicker=Z.id;break}
    case 'veto':if(!s.remaining.includes(arg))return false;s.remaining=s.remaining.filter(g=>g!==arg);e.text=`${nm(by,s)} streicht „${arg}“ vom Rad.`;break;
    case 'itembox':{const it=giveItem(s,by);e.text=`${nm(by,s)} bekommt das Item „${D.items[it].name}“.`;break}
    case 'duel':s.mg=newMg(s,'card');break;
    case 'robin':{const L=leader(s),Z=lastPlayer(s);if(!L||!Z||L.id===Z.id)break;
      if(useShield(s,L.id))e.text=`Robin Hood – aber ${L.name} hat ein Schutzschild!`;else{e.delta[L.id]=-p.robin;e.delta[Z.id]=p.robin;e.text=`${L.name} gibt ${p.robin} Punkte an ${Z.name}.`}break}
    case 'swap':{if(!arg||arg===by)return false;const t=totals(s),a=t[by],b=t[arg];
      if(a<b&&useShield(s,arg))e.text=`${nm(arg,s)} wehrt den Platztausch mit dem Schutzschild ab!`;else{e.delta[by]=b-a;e.delta[arg]=a-b;e.text=`${nm(by,s)} tauscht die Punkte mit ${nm(arg,s)} (${a} ↔ ${b}).`}break}
    case 'allin':s.mod.allin=by;break;
    case 'custom':if(c.pts){const ids=c.target==='all'?actives(s).map(x=>x.id):c.target==='spinner'?[by]:[];
      ids.forEach(id=>{if(c.pts<0&&c.deck==='bad'&&useShield(s,id))return;e.delta[id]=c.pts})}break;
  }
  s.history.push(e);s.card=null;
}

/* Minispiele */
const claimedActive=s=>actives(s).filter(p=>s.claims[p.id]).map(p=>p.id);
function mgTypes(s){
  return Object.keys(D.minigames).filter(k=>!s.cfg.mgOff[k]).filter(k=>D.minigames[k].digital?(live?claimedActive(s).length>=2:actives(s).length>=2):actives(s).length>=2);
}
function newMg(s,source){
  const types=mgTypes(s);if(!types.length)return null;
  const type=pick(types),data={};
  if(type==='list'){const pool=D.categories.filter(c=>!s.used['cat:'+c]);data.cat=pick(pool.length?pool:D.categories);s.used['cat:'+data.cat]=true}
  if(type==='buzz')data.delay=2000+Math.round(Math.random()*3000);
  if(type==='time')data.target=10+Math.floor(Math.random()*11);
  if(type==='math'){const a=3+Math.floor(Math.random()*10),b=3+Math.floor(Math.random()*10),c=2+Math.floor(Math.random()*29),ans=a*b+c,opts=new Set([ans]);
    while(opts.size<4){const d=ans+(Math.floor(Math.random()*21)-10);if(d>0)opts.add(d)}data.q=`${a} × ${b} + ${c}`;data.ans=ans;data.opts=[...opts].sort(()=>Math.random()-.5)}
  if(type==='est'){const pool=D.estimates.filter(e=>!s.used['est:'+e.q]);const e=pick(pool.length?pool:D.estimates);s.used['est:'+e.q]=true;Object.assign(data,e)}
  const digital=D.minigames[type].digital;
  return{id:uid(),type,source,data,players:digital&&live?claimedActive(s):actives(s).map(p=>p.id),phase:'intro',results:{},pick:[],rank:null};
}
function finalizeMg(s){
  const m=s.mg;if(!m||m.phase==='result')return;const r=m.results,p=s.cfg.pts;let ordered=[];
  if(m.type==='list')ordered=m.pick.map((id,i)=>({id,score:i}));
  else{const val=id=>{const v=r[id];if(v==null)return null;
      if(m.type==='buzz'||m.type==='math')return v>=0?v:null;
      if(m.type==='time')return Math.abs(v-m.data.target*1000);
      if(m.type==='est')return Math.abs(v-m.data.a);return null};
    ordered=m.players.map(id=>({id,score:val(id)})).filter(x=>x.score!=null).sort((a,b)=>a.score-b.score)}
  const res=[];ordered.forEach((x,i)=>{const rank=i&&x.score===ordered[i-1].score?res[i-1].rank:i+1;if(rank<=2)res.push({id:x.id,rank,pts:rank===1?p.d1:p.d2})});
  m.rank=res;m.phase='result';
  if(s.cfg.itemsDuel)m.items=res.filter(x=>x.rank===1).map(x=>({id:x.id,item:giveItem(s,x.id)}));
  s.history.push({type:'duel',mg:m.type,title:D.minigames[m.type].name+(m.type==='list'?`: ${m.data.cat}`:''),res});
}

/* Ablauf nach Runden, Wendung, Bonus-Sterne */
function nextStep(s){
  const gp=gamesPlayed(s);
  if(gp>=s.rounds||!s.remaining.length)return finishEvening(s);
  if(s.cfg.twist&&!s.twistDone&&gp===s.rounds-1){const tw=pick(D.twists);s.twist={id:tw.id,title:tw.title,text:fill(tw.text,s,spinner(s).id)}}
}
function finishEvening(s){
  if(s.cfg.stars){const list=computeStars(s);if(list.length){s.phase='stars';s.stars={list,idx:0};return}}
  s.phase='done';
}
function computeStars(s){
  const ids=actives(s).map(p=>p.id),cnt=f=>{const c={};ids.forEach(id=>c[id]=0);s.history.forEach(h=>f(h,c));return c};
  const defs=[
    {key:'mg',title:'Minispiel-Star',desc:'meiste Minispiele gewonnen',c:cnt((h,c)=>{if(h.type==='duel')h.res.filter(r=>r.rank===1).forEach(r=>{if(r.id in c)c[r.id]++})})},
    {key:'bad',title:'Pechvogel-Star',desc:'die meisten Pechkarten abbekommen',c:cnt((h,c)=>{if(h.type==='event'&&h.deck==='bad'&&h.card!=='allin_res'&&h.by in c)c[h.by]++})},
    {key:'joker',title:'Joker-Star',desc:'am häufigsten den Joker gedreht',c:(()=>{const c={};ids.forEach(id=>c[id]=s.stats.jokers[id]||0);return c})()},
  ];
  return defs.map(d=>{const max=Math.max(0,...Object.values(d.c));return{key:d.key,title:d.title,desc:d.desc,count:max,winners:max>0?ids.filter(id=>d.c[id]===max):[]}}).filter(d=>d.winners.length);
}

/* ---------- Ton ---------- */
let ac=null,master=null,noise=null;
function aud(){
  try{if(!ac){ac=new (window.AudioContext||window.webkitAudioContext)();master=ac.createGain();master.gain.value=.9;master.connect(ac.destination);
      noise=ac.createBuffer(1,ac.sampleRate,ac.sampleRate);const d=noise.getChannelData(0);for(let i=0;i<d.length;i++)d[i]=Math.random()*2-1}
    if(ac.state==='suspended')ac.resume();return ac}catch(e){return null}
}
function env(g,t,peak,att,dec){g.gain.setValueAtTime(.0001,t);g.gain.exponentialRampToValueAtTime(peak,t+att);g.gain.exponentialRampToValueAtTime(.0001,t+att+dec)}
function tone(f0,f1,peak,att,dec,lp,t,type='sine'){const a=aud();if(!a)return;t=t??a.currentTime;const o=a.createOscillator(),g=a.createGain(),f=a.createBiquadFilter();
  o.type=type;o.frequency.setValueAtTime(f0,t);if(f1)o.frequency.exponentialRampToValueAtTime(f1,t+att+dec*.6);
  f.type='lowpass';f.frequency.value=lp||8000;env(g,t,peak,att,dec);o.connect(f).connect(g).connect(master);o.start(t);o.stop(t+att+dec+.05)}
function burst(freq,q,peak,dec,t){const a=aud();if(!a)return;t=t??a.currentTime;const s=a.createBufferSource(),f=a.createBiquadFilter(),g=a.createGain();
  s.buffer=noise;f.type='bandpass';f.frequency.value=freq;f.Q.value=q;env(g,t,peak,.002,dec);s.connect(f).connect(g).connect(master);s.start(t,Math.random()*.5);s.stop(t+dec+.05)}
const tick=()=>{burst(1000,3,.28,.028);tone(190,120,.12,.002,.04,600)};          // Glücksrad-Ratsche
const bell=(f,t,v)=>[[1,v],[2.76,v*.28],[5.4,v*.1]].forEach(([m,vv])=>tone(f*m,0,vv,.005,1.4,2500,t));
function chime(big){const a=aud();if(!a)return;const t=a.currentTime;if(big)[196,261.63,329.63,392].forEach((f,i)=>bell(f,t+i*.16,.16));else[0,.22].forEach(d=>bell(261.63,t+d,.18))}
const beep=()=>tone(440,0,.18,.005,.18,1500);
const buzzer=()=>tone(110,90,.3,.01,.45,700,undefined,'square');
function drumroll(){const a=aud();if(!a)return;const t=a.currentTime;for(let i=0;i<24;i++)burst(300,1.5,.12+i*.006,.05,t+i*.055)}
function soundHere(mine){if(!P.sound)return false;if(!live||V==='tv')return true;if(presence.tv>0)return false;return mine}

/* ---------- Konfetti ---------- */
const cf=$('#confetti');let parts=[],cfRun=false;
function confetti(n,spots=[.5]){
  if(reduced)return;const W=innerWidth,H=innerHeight,d=devicePixelRatio||1;if(!cfRun){cf.width=W*d;cf.height=H*d}
  const cols=['#f6e3a1','#d4af37','#9a7522','#f3ead2','#111','#111'];
  spots.forEach(sx=>{for(let i=0;i<n;i++)parts.push({x:W*sx+(Math.random()-.5)*60,y:H*.32,vx:(Math.random()-.5)*16,vy:-Math.random()*15-5,r:Math.random()*TAU,vr:(Math.random()-.5)*.35,s:7+Math.random()*8,chip:Math.random()<.22,c:cols[Math.floor(Math.random()*cols.length)]})});
  if(!cfRun){cfRun=true;requestAnimationFrame(cfStep)}
}
function cfStep(){const x=cf.getContext('2d'),d=devicePixelRatio||1,H=innerHeight;x.setTransform(d,0,0,d,0,0);x.clearRect(0,0,innerWidth,H);parts=parts.filter(p=>p.y<H+40);
  for(const p of parts){p.vy+=.34;p.vx*=.985;p.x+=p.vx;p.y+=p.vy;p.r+=p.vr;x.save();x.translate(p.x,p.y);x.rotate(p.r);
    if(p.chip){x.scale(1,Math.abs(Math.cos(p.r*1.3))+.15);x.beginPath();x.arc(0,0,p.s*.8,0,TAU);x.fillStyle='#111';x.fill();x.lineWidth=3;x.strokeStyle='#d4af37';x.stroke()}
    else{x.scale(Math.cos(p.r*2),1);x.fillStyle=p.c;x.fillRect(-p.s/2,-p.s/4,p.s,p.s/2)}x.restore()}
  if(parts.length)requestAnimationFrame(cfStep);else{cfRun=false;x.clearRect(0,0,innerWidth,H)}}

/* ---------- Rad zeichnen ---------- */
const SYMF='"Segoe UI Symbol","Apple Symbols","DejaVu Sans",sans-serif';
function jesterHat(x,s,col){
  x.save();x.scale(s,s);x.fillStyle=col;x.strokeStyle='#3a0508';x.lineWidth=.05;
  x.beginPath();x.moveTo(-.5,.15);x.quadraticCurveTo(-.55,-.25,-.88,-.32);x.quadraticCurveTo(-.4,-.18,-.12,.15);x.closePath();x.fill();x.stroke();
  x.beginPath();x.moveTo(.5,.15);x.quadraticCurveTo(.55,-.25,.88,-.32);x.quadraticCurveTo(.4,-.18,.12,.15);x.closePath();x.fill();x.stroke();
  x.beginPath();x.moveTo(-.26,.15);x.quadraticCurveTo(-.1,-.35,0,-.6);x.quadraticCurveTo(.1,-.35,.26,.15);x.closePath();x.fill();x.stroke();
  x.beginPath();x.rect(-.55,.12,1.1,.22);x.fill();x.stroke();
  [[-.88,-.32],[0,-.6],[.88,-.32]].forEach(([a,b])=>{x.beginPath();x.arc(a,b,.1,0,TAU);x.fill();x.stroke()});x.restore();
}
function drawWheel(c,size,items,rot,hubTxt){
  if(!c)return;const dpr=devicePixelRatio||1;
  if(c.width!==Math.round(size*dpr)){c.width=Math.round(size*dpr);c.height=Math.round(size*dpr);c.style.width=c.style.height=size+'px'}
  const x=c.getContext('2d');x.setTransform(dpr,0,0,dpr,0,0);x.clearRect(0,0,size,size);
  const cx=size/2,cy=size/2,r=size/2-16,n=items.length;
  const rim=x.createLinearGradient(0,0,size,size);rim.addColorStop(0,'#f6e3a1');rim.addColorStop(.5,'#b8902c');rim.addColorStop(1,'#f0d78a');
  x.beginPath();x.arc(cx,cy,r+12,0,TAU);x.fillStyle=rim;x.fill();x.beginPath();x.arc(cx,cy,r+4,0,TAU);x.fillStyle='#050505';x.fill();
  if(!n){x.beginPath();x.arc(cx,cy,r,0,TAU);x.fillStyle='#0c0c0c';x.fill()}
  const seg=TAU/Math.max(n,1);
  items.forEach((it,i)=>{
    const a=-Math.PI/2+rot+i*seg;let fillS,txt,tc;
    if(it.t==='joker'){const g=x.createRadialGradient(cx,cy,r*.2,cx,cy,r);g.addColorStop(0,'#7d0a12');g.addColorStop(1,'#d01f2c');fillS=g;txt='JOKER';tc='#f6e3a1'}
    else if(it.t==='luck'){const g=x.createRadialGradient(cx,cy,r*.2,cx,cy,r);g.addColorStop(0,'#9a7522');g.addColorStop(1,'#f6e3a1');fillS=g;txt='GLÜCK';tc='#16110a'}
    else if(it.t==='bad'){const g=x.createRadialGradient(cx,cy,r*.2,cx,cy,r);g.addColorStop(0,'#050505');g.addColorStop(1,'#5c0a10');fillS=g;txt='PECH';tc='#ff8a8a'}
    else{fillS=it.gi%2?'#0c0c0c':'#c9a13b';txt=it.name;tc=it.gi%2?'#f0d78a':'#111'}
    x.beginPath();x.moveTo(cx,cy);x.arc(cx,cy,r,a,a+seg);x.closePath();x.fillStyle=fillS;x.fill();x.strokeStyle='#d4af37';x.lineWidth=1.5;x.stroke();
    x.save();x.translate(cx,cy);x.rotate(a+seg/2);
    const fs=Math.max(11,Math.min(r*.1,r*seg*.38,30));x.font=`700 ${fs}px Cinzel,Georgia,serif`;x.fillStyle=tc;x.textAlign='right';x.textBaseline='middle';
    const special=it.t!=='game',max=special?r*.48:r*.64;let t=txt;
    if(x.measureText(t).width>max){while(t.length>1&&x.measureText(t+'…').width>max)t=t.slice(0,-1);t+='…'}
    x.fillText(t,r-16,0);
    if(special){const hs=Math.min(r*.16,r*seg*.4);x.translate(r*.34,0);x.rotate(Math.PI/2);
      if(it.t==='joker')jesterHat(x,hs,'#f0d78a');
      else{x.font=`${hs*1.5}px ${SYMF}`;x.textAlign='center';x.fillStyle=it.t==='luck'?'#16110a':'#f0d78a';x.fillText(it.t==='luck'?'★\uFE0E':'☠\uFE0E',0,0)}}
    x.restore();
  });
  x.beginPath();x.arc(cx,cy,r,0,TAU);x.lineWidth=2;x.strokeStyle='#f0d78a';x.stroke();
  for(let i=0;i<32;i++){const a=i/32*TAU;x.beginPath();x.arc(cx+Math.cos(a)*(r+8),cy+Math.sin(a)*(r+8),Math.max(1.6,size/240),0,TAU);x.fillStyle=i%2?'#fff6d8':'#5a4413';x.fill()}
  const hr=r*.18,hub=x.createRadialGradient(cx-hr*.3,cy-hr*.3,2,cx,cy,hr);hub.addColorStop(0,'#2a2418');hub.addColorStop(1,'#050505');
  x.beginPath();x.arc(cx,cy,hr,0,TAU);x.fillStyle=hub;x.fill();x.lineWidth=4;x.strokeStyle=rim;x.stroke();
  x.beginPath();x.arc(cx,cy,hr-8,0,TAU);x.lineWidth=1;x.strokeStyle='rgba(212,175,55,.6)';x.stroke();
  x.fillStyle='#f0d78a';x.font=`700 ${Math.max(13,r*.07)}px Cinzel,Georgia,serif`;x.textAlign='center';x.textBaseline='middle';x.fillText(hubTxt,cx,cy+1);
  const pw=Math.max(17,size/30);x.beginPath();x.moveTo(cx-pw,3);x.lineTo(cx+pw,3);x.lineTo(cx,cy-r+pw*1.4);x.closePath();x.fillStyle=rim;x.fill();x.lineWidth=2;x.strokeStyle='#050505';x.stroke();
}
const wheelSize=()=>{const w=$('#wrap').clientWidth||400;return Math.max(240,Math.min(w,560,innerHeight*.62))};
const tvWheelSize=()=>Math.max(240,Math.min(innerHeight*.74,innerWidth*.5));
function drawCurrent(){
  const items=curItems(),hub=S.remaining.length?'DREH':'–';
  if(V==='tv')drawWheel($('#tvWheel'),tvWheelSize(),items,dispRot,hub);
  else if(V==='app'&&S.phase==='play')drawWheel($('#wheel'),wheelSize(),items,dispRot,hub);
}
const ptrIdx=(rot,n)=>Math.floor((((-rot)%TAU+TAU)%TAU)/(TAU/n))%n;
const itemLabel=it=>it?(it.t==='game'?it.name:{joker:'JOKER',luck:'GLÜCK',bad:'PECH'}[it.t]):'';

/* ---------- Drehen ---------- */
function startSpin(dir=1,turns=7,force=false){
  if(!canSpinBase()||(!force&&!myTurn()))return;
  aud();
  const items=curItems(),n=items.length,t=Math.floor(Math.random()*n),f=.15+Math.random()*.7,it=items[t];
  const rot=((-(t+f)*(TAU/n))%TAU+TAU)%TAU,dur=reduced?600:Math.round(Math.min(7500,Math.max(4000,3000+turns*450)));
  const id=uid(),by=spinner().id,cardId=it.t==='luck'||it.t==='bad'?pickCard(clone(S),it.t):null;
  doAct(s=>{
    if(!canSpinBase(s))return false;
    s.rot=rot;s.spin={id,dir:dir<0?-1:1,turns,dur};s.viaJoker=false;
    if(it.t==='game')s.current=it.name;
    else if(it.t==='joker'){s.jokerPick=true;s.jokerPicker=by;s.stats.jokers[by]=(s.stats.jokers[by]||0)+1}
    else{s.card=cardId?makeCard(s,it.t,cardId,by):null}
  },{then:()=>{lastSpinId=id;animateSpin(S.spin,true)}});
}
function animateSpin(sp,mine){
  if(anim)cancelAnimationFrame(anim.raf);
  const items=curItems(),n=items.length,from=dispRot,base=S.rot,min=Math.max(2,sp.turns)*TAU;
  const to=sp.dir>=0?base+Math.ceil((from+min-base)/TAU)*TAU:base-Math.ceil((base-(from-min))/TAU)*TAU;
  const snd=soundHere(mine),t0=performance.now();let last=ptrIdx(from,n);
  anim={id:sp.id,raf:0};
  const step=now=>{
    const p=Math.min(1,(now-t0)/sp.dur),e=1-(1-p)**4;dispRot=from+(to-from)*e;drawCurrent();
    const k=ptrIdx(dispRot,n);if(k!==last){last=k;if(snd&&!reduced)tick()}
    const lab=V==='tv'?$('#tvLive'):$('#live');if(lab)lab.textContent=itemLabel(items[k]);
    if(p<1)anim.raf=requestAnimationFrame(step);
    else{dispRot=((to%TAU)+TAU)%TAU;anim=null;const big=S.jokerPick||!!S.card;if(snd)chime(big);confetti(big?90:60);render()}
  };
  anim.raf=requestAnimationFrame(step);
}
const wheelEl=$('#wheel');
wheelEl.addEventListener('pointerdown',e=>{
  if(!canSpinBase())return;if(!myTurn()){toast(`${spinner().name} ist am Rad dran.`);return}
  aud();const r=wheelEl.getBoundingClientRect(),cx=r.left+r.width/2,cy=r.top+r.height/2;
  dragW={cx,cy,a:Math.atan2(e.clientY-cy,e.clientX-cx),acc:0,moved:0,samples:[[performance.now(),0]]};wheelEl.setPointerCapture(e.pointerId);e.preventDefault();
});
wheelEl.addEventListener('pointermove',e=>{
  if(!dragW)return;const a=Math.atan2(e.clientY-dragW.cy,e.clientX-dragW.cx);let d=a-dragW.a;if(d>Math.PI)d-=TAU;if(d<-Math.PI)d+=TAU;
  dragW.a=a;dragW.acc+=d;dragW.moved+=Math.abs(d);dispRot+=d;drawCurrent();
  const now=performance.now();dragW.samples.push([now,dragW.acc]);while(dragW.samples.length>2&&now-dragW.samples[0][0]>120)dragW.samples.shift();
});
wheelEl.addEventListener('pointerup',()=>{
  if(!dragW)return;const s=dragW.samples,f=s[0],l=s[s.length-1],w=(l[1]-f[1])/Math.max(1,l[0]-f[0]),moved=dragW.moved;dragW=null;
  if(Math.abs(w)>.003)startSpin(Math.sign(w),Math.min(11,Math.max(3,Math.abs(w)*900)));else if(moved<.08)startSpin(1,6+Math.random()*2);
});
wheelEl.addEventListener('pointercancel',()=>{dragW=null});

/* ---------- Aktionen & Synchronisation ----------
   Jede Änderung ist eine Funktion. Lehnt der Server sie ab, weil jemand schneller war,
   wird sie auf den neuen Stand erneut angewendet (oder verworfen, wenn sie nicht mehr passt). */
function doAct(fn,opt={}){
  const prev=S.phase;
  if(fn(S)===false){render();return false}
  if(P.group){
    if(live&&ws&&ws.readyState===1){const id=uid();sent.set(id,fn);ws.send(JSON.stringify({type:'set',id,state:S,version:ver}));ver++}
    else toast('Keine Verbindung zur Gruppe – Änderung nicht gespeichert.');
  }else saveLocal();
  if(prev!=='done'&&S.phase==='done')onFinished();
  if(opt.then)opt.then();
  render();return true;
}
function onFinished(){boardUpsert(eveningSummary());if(soundHere(true))chime(true);confetti(110,[.2,.5,.8])}
function commitSetupSoon(){
  draft=clone(S.setup);if(!P.group){saveLocal();return}
  clearTimeout(setupTimer);setupTimer=setTimeout(()=>{const d=clone(draft);doAct(s=>{if(s.phase!=='setup')return false;s.setup=d});draft=null},700);
}

/* ---------- Bestenliste ---------- */
const localBoard=()=>store.get(BKEY)||[];
const boardData=()=>P.group?cloudBoard:localBoard();
function eveningSummary(){
  const st=standings();
  return{id:S.eveningId||String(S.started||Date.now()),date:S.started||Date.now(),rounds:gamesPlayed(),
    players:st.map(p=>({name:p.name,sym:p.sym,col:p.col,total:p.total,rank:p.rank})),
    games:S.history.filter(h=>h.type==='game').map(h=>({game:h.game,joker:!!h.joker,mult:h.mult||1})),
    events:S.history.filter(h=>h.type!=='game').map(h=>({type:h.type,title:h.title,text:h.text||'',by:h.by?nm(h.by):''}))};
}
function boardUpsert(e){if(P.group){if(live&&ws)ws.send(JSON.stringify({type:'board-upsert',evening:e}));return}const b=localBoard().filter(x=>x.id!==e.id);b.push(e);store.set(BKEY,b.slice(-300))}
function boardRemove(id){if(P.group){if(live&&ws)ws.send(JSON.stringify({type:'board-remove',id}));return}store.set(BKEY,localBoard().filter(x=>x.id!==id))}
function aggregate(b){
  const m=new Map();
  b.forEach(e=>e.players.forEach(p=>{const k=p.name.toLowerCase();const a=m.get(k)||{name:p.name,sym:p.sym,col:p.col,ev:0,wins:0,pod:0,pts:0,rankSum:0};
    Object.assign(a,{name:p.name,sym:p.sym,col:p.col});a.ev++;a.pts+=p.total;a.rankSum+=p.rank;if(p.rank===1)a.wins++;if(p.rank<=3)a.pod++;m.set(k,a)}));
  return[...m.values()].sort((x,y)=>y.wins-x.wins||y.pts-x.pts||x.rankSum/x.ev-y.rankSum/y.ev);
}

/* ---------- Spielelisten ---------- */
function storeOk(){try{localStorage.setItem('gr-t','1');localStorage.removeItem('gr-t');return true}catch(e){return false}}
function renderLists(){
  if(!storeOk()){$('#lists').hidden=true;return}const ls=store.get(LKEY)||{},names=Object.keys(ls).sort((a,b)=>a.localeCompare(b,'de'));
  $('#chips').innerHTML=names.length?names.map(n=>`<span class="chip"><button data-load="${esc(n)}" title="Liste laden">${esc(n)} (${ls[n].length})</button><button class="del" data-dellist="${esc(n)}" aria-label="Liste ${esc(n)} löschen">×</button></span>`).join(''):'<span class="hint">Noch keine Liste gespeichert.</span>';
}
function saveList(){const name=$('#lname').value.trim(),games=clean(S.setup.games),l=store.get(LKEY)||{};
  if(!name)return $('#lmsg').textContent='Bitte einen Namen für die Liste eingeben.';if(!games.length)return $('#lmsg').textContent='Es sind noch keine Spiele eingetragen.';
  l[name]=games;$('#lmsg').textContent=store.set(LKEY,l)?`„${name}“ gespeichert (${games.length} Spiele).`:'Speichern ist in diesem Browser nicht möglich.';$('#lname').value='';renderLists()}

/* ---------- Ansichten ---------- */
function render(){
  if(drag||pdrag){pendingRender=true;return}
  const app=V==='app'||V==='group'||V==='board',tv=V==='tv';
  $('#home').hidden=V!=='home';$('#chrome').hidden=!app;$('#main').hidden=!app;
  $('#tvBtns').hidden=!tv;$('#tvSound').hidden=!tv||tvAudioOk;if(!tv){$('#tv').hidden=true;$('#tvSetup').hidden=true}
  ['setup','play','done'].forEach(p=>$('#'+p).hidden=!(V==='app'&&(S.phase===p||(p==='play'&&S.phase==='stars'))));
  $('#groupView').hidden=V!=='group';$('#boardView').hidden=V!=='board';
  renderPill();
  if(V==='home')renderHome();
  if(V==='app'){if(S.phase==='setup')renderSetup();if(S.phase==='play'||S.phase==='stars')renderPlay();if(S.phase==='done')renderDone()}
  if(V==='group')renderGroup();if(V==='board')renderBoard();if(tv)renderTV();
  renderMgOverlay();turnSignal();
}
function renderPill(){const p=$('#livePill');if(!P.group){p.hidden=true;return}p.hidden=false;p.className='pill'+(live?'':' off');
  p.innerHTML=live?`<i></i>Live · ${esc(P.group)} · ${presence.phones} Handy${presence.phones===1?'':'s'}${presence.tv?' · Anzeige':''}`:`<i></i>Verbinde mit ${esc(P.group)} …`}
function turnSignal(){
  if(!live||V==='tv'||!S.players.length)return;const me=meId();if(!me)return;
  const mine=(canSpinBase()&&spinner().id===me)||(S.jokerPick&&(S.jokerPicker||spinner().id)===me);
  const key=`${S.eveningId}:${S.history.length}:${S.jokerPick}:${S.remaining.length}`;
  if(mine&&key!==lastTurnKey){lastTurnKey=key;try{navigator.vibrate&&navigator.vibrate([120,60,120])}catch(e){}if(P.sound)bell(392,undefined,.12);toast('Du bist dran!')}
}

/* Startseite */
let homeRot=0,homeRaf=0,homeLast=0;
const homeSize=()=>{const w=$('#homeWrap').clientWidth||360;return Math.max(220,Math.min(w,innerHeight*.44,520))};
function drawHome(){const g=clean(S.setup.games);drawWheel($('#homeWheel'),homeSize(),wheelItems(g.length>1?g:['Game','Royale','Game','Royale'],S.setup.cfg),homeRot,'♠\uFE0E')}
function homeLoop(t){if(V!=='home'){homeRaf=0;return}homeRot+=(homeLast?t-homeLast:16)*.00022;homeLast=t;drawHome();homeRaf=requestAnimationFrame(homeLoop)}
function renderHome(){
  const run=S.phase==='play'||S.phase==='stars',done=S.phase==='done';
  $('#contBtn').hidden=!(run||done);$('#contBtn').textContent=done?'Ergebnis ansehen':'Weiterspielen';
  $('#newBtn').className='wide'+(run||done?'':' btn-gold');
  $('#liveBtn').hidden=!srv;$('#liveBtn').textContent=P.group?`Gruppe ${P.group}`:'Live mit Gruppe';
  const lead=()=>standings().filter(p=>p.rank===1).map(p=>esc(p.name)).join(' &amp; ');
  let info=run?`${P.group?'Live-Abend':'Laufender Abend'} · Runde ${Math.min(gamesPlayed()+1,S.rounds)} von ${S.rounds}${gamesPlayed()?` · <b>${lead()}</b> führt`:''}`:done?`Letzter Abend: <b>${lead()}</b> hat gewonnen`:'';
  if(P.group&&!run&&!done)info=`Gruppe <b>${esc(P.group)}</b> ${live?'verbunden':'– verbinde …'}`;
  $('#homeInfo').innerHTML=info;
  if(reduced)drawHome();else if(!homeRaf){homeLast=0;homeRaf=requestAnimationFrame(homeLoop)}
}

/* Vorbereitung */
function renderSetup(force){
  $('#status').textContent=P.group?'Vorbereitung – alle in der Gruppe sehen mit':'Vorbereitung';
  const typing=document.activeElement&&document.activeElement.closest&&document.activeElement.closest('#setup')&&document.activeElement.matches('input,select');
  const c=S.setup.cfg;
  if(!typing||force){
    $('#pList').innerHTML=S.setup.players.map((v,i)=>{const a=AV[S.setup.av[i]]||AV[0];return`<div class="row prow" data-i="${i}"><span class="grip pgrip" aria-hidden="true" title="Ziehen zum Sortieren">⠿</span><button class="av" data-avi="${i}" style="--c:${a[1]}" aria-label="Symbol von Spieler ${i+1} ändern">${a[0]}</button><input id="p${i}" value="${esc(v)}" placeholder="Spieler ${i+1}" data-k="players" data-i="${i}" autocomplete="off"><button class="x" data-del="players" data-i="${i}" aria-label="Spieler ${i+1} entfernen">×</button></div>`}).join('');
    $('#gList').innerHTML=S.setup.games.map((v,i)=>`<div class="row"><input id="g${i}" value="${esc(v)}" placeholder="Spiel ${i+1}" data-k="games" data-i="${i}" autocomplete="off"><button class="x" data-del="games" data-i="${i}" aria-label="Spiel ${i+1} entfernen">×</button></div>`).join('');
    $('#rounds').value=S.setup.rounds;$('#dbl').checked=!!S.setup.doubleFinal;$(S.setup.turnMode==='last'?'#turnLast':'#turnRound').checked=true;
    renderAdvanced();
  }
  $('#modeClassic').setAttribute('aria-pressed',String(c.mode==='classic'));$('#modeParty').setAttribute('aria-pressed',String(c.mode==='party'));
  $('#modeHint').textContent=c.mode==='classic'?'Nur Rad und Joker – wie früher.':c.mode==='party'?'Glück- & Pechfelder, Minispiele, Items, Bonus-Sterne und Finale Wendung.':'Eigene Einstellungen (siehe Erweitert).';
  // Spieler aus früheren Abenden
  const have=new Set(S.setup.players.map(n=>String(n).trim().toLowerCase())),prev=aggregate(boardData()).filter(a=>!have.has(a.name.toLowerCase())).slice(0,12);
  $('#prevPlayers').innerHTML=prev.length?`<p class="hint" style="margin:0 0 6px">Aus früheren Abenden – antippen zum Hinzufügen:</p>${prev.map(a=>`<button class="pchip" data-addprev="${esc(a.name)}" data-sym="${esc(a.sym)}">${avHtml(a)}${esc(a.name)}</button>`).join('')}`:'';
  $('#sampleNote').hidden=!!P.group;renderLists();setupHints();
}
function renderAdvanced(){
  const c=S.setup.cfg,sel=(id,val,opts)=>`<select id="${id}">${opts.map(([v,l])=>`<option value="${v}"${String(val)===String(v)?' selected':''}>${l}</option>`).join('')}</select>`;
  const cb=(id,val,label)=>`<label><input type="checkbox" data-cfg="${id}"${val?' checked':''}> ${label}</label>`;
  const deck=d=>D[d].map(x=>`<label><input type="checkbox" data-deck="${x.id}"${c.deckOff[x.id]?'':' checked'}> ${esc(x.title)}</label>`).join('');
  const num=(k,l)=>`<label class="num">${l}<input type="number" min="0" max="20" data-pts="${k}" value="${c.pts[k]}"></label>`;
  $('#adv').innerHTML=`
    <div class="advsec"><h3>Ablauf</h3><div class="advgrid">
      <label class="selrow">Glück- & Pechfelder ${sel('cfgEvents',c.events,[['off','Aus'],['few','Wenig (je 1)'],['many','Viel (je 2)']])}</label>
      <label class="selrow">Automatisches Minispiel ${sel('cfgDuel',c.duelAuto,[['0','Aus'],['1','Nach jedem Spiel'],['2','Nach jedem 2. Spiel']])}</label>
      ${cb('itemsDuel',c.itemsDuel,'Minispiel-Sieger bekommt ein Item')}
      ${cb('itemsBox',c.itemsBox,'Item-Box als Glückskarte')}
      ${cb('stars',c.stars,'Bonus-Sterne am Ende')}
      ${cb('twist',c.twist,'Finale Wendung vor der letzten Runde')}
    </div>
    <h3>Minispiele</h3><div class="checks">${Object.entries(D.minigames).map(([k,m])=>`<label><input type="checkbox" data-mg="${k}"${c.mgOff[k]?'':' checked'}> ${m.name}${m.digital?' <span class="hint">(Handys oder ein Gerät)</span>':''}</label>`).join('')}</div></div>
    <div class="advsec"><h3>Glückskarten</h3><div class="checks">${deck('luck')}</div></div>
    <div class="advsec"><h3>Pechkarten</h3><div class="checks">${deck('bad')}</div></div>
    <div class="advsec"><h3>Eigene Karten</h3>
    <div class="custom">${c.custom.map((x,i)=>`<div class="crow"><span class="tagc ${x.deck}">${x.deck==='luck'?'Glück':'Pech'}</span><span>${esc(x.text)}${x.pts?` <b>(${x.pts>0?'+':''}${x.pts} ${x.target==='all'?'alle':'Dreher'})</b>`:''}</span><button class="x" data-delcustom="${i}" aria-label="Karte löschen">×</button></div>`).join('')||'<p class="hint">Noch keine eigenen Karten.</p>'}</div>
    <div class="cform"><input id="cText" placeholder="Text, z. B. „Dreher macht 10 Liegestütze“" autocomplete="off"><select id="cDeck" aria-label="Stapel"><option value="luck">Glück</option><option value="bad">Pech</option></select><input id="cPts" type="number" min="-10" max="10" value="0" aria-label="Punkte"><select id="cTarget" aria-label="Für wen"><option value="spinner">für Dreher</option><option value="all">für alle</option></select><button data-act="addCustom" aria-label="Karte hinzufügen">+</button></div>
    <p class="hint">Zahl = Punkte (0 = nur Aufgabe, negativ = Abzug).</p></div>
    <div class="advsec"><h3>Punkte</h3>
    <div class="nums">${num('d1','Minispiel Platz 1')}${num('d2','Minispiel Platz 2')}${num('star','Bonus-Stern')}${num('lucky','Glückspilz')}${num('robin','Robin Hood')}${num('allinWin','All In Gewinn')}${num('allinLose','All In Verlust')}${num('twist','Aufholjagd')}</div>
    <p class="hint">Platzierung pro Spiel: Bei n Spielern gibt es n−1 Punkte für Platz 1, dann je einen weniger.</p></div>`;
}
function setupHints(){
  const g=clean(S.setup.games).length,n=Math.max(clean(S.setup.players).length,2);
  $('#rHint').textContent=`${g} Spiel${g===1?'':'e'} auf dem Rad – maximal ${g} Runde${g===1?'':'n'}.`;
  $('#ptHint').textContent=`Punkte bei ${n} Spielern: `+Array.from({length:n},(_,i)=>`${i+1}. Platz ${n-1-i}`).join(' · ')+(S.setup.doubleFinal?' – in der Finalrunde doppelt.':'.');
}
function setCfg(f){const c=S.setup.cfg;f(c);if(!['events','duelAuto','itemsDuel','itemsBox','stars','twist'].every(k=>c[k]===PRESET[c.mode]?.[k]))c.mode='custom';commitSetupSoon()}
function startGame(){
  const raw=S.setup.players.map((n,i)=>({n:String(n).trim(),a:S.setup.av[i]})).filter(x=>x.n);
  const names=clean(raw.map(x=>x.n)),gs=clean(S.setup.games),r=Math.floor(+S.setup.rounds),err=$('#err');
  if(names.length<2)return err.textContent='Bitte mindestens 2 Spieler eintragen.';
  if(names.length!==raw.length)return err.textContent='Zwei Spieler haben den gleichen Namen.';
  if(!gs.length)return err.textContent='Bitte mindestens ein Spiel eintragen.';
  if(!(r>=1))return err.textContent='Bitte mindestens 1 Runde wählen.';
  if(r>gs.length)return err.textContent=`Es gibt nur ${gs.length} Spiele – also höchstens ${gs.length} Runden.`;
  err.textContent='';clearTimeout(setupTimer);const setup=clone(S.setup),rot=Math.random()*TAU,eid=uid();
  doAct(s=>{if(s.phase!=='setup')return false;s.setup=setup;
    Object.assign(s,{phase:'play',players:raw.map((x,i)=>{const a=AV[x.a]||AV[i%AV.length];return{id:'p'+i,name:x.n,sym:a[0],col:a[1]}}),rounds:r,doubleFinal:!!setup.doubleFinal,turnMode:setup.turnMode,cfg:normCfg(setup.cfg),
      remaining:gs,history:[],current:null,ranking:null,jokerPick:false,jokerPicker:null,viaJoker:false,card:null,mg:null,twist:null,twistDone:false,mod:{},items:{},used:{},stats:{jokers:{}},stars:null,spin:null,rot,started:Date.now(),eveningId:eid});
    const mine=meId(s);s.claims=mine?{[mine]:P.dev}:{};
  },{then:()=>{dispRot=rot;whoAsked=''}});
  checkWho();
}

/* Spielphase – die Karte "Jetzt" ist für Handy und Tablet-Anzeige dieselbe */
function nowHTML(tv){
  const cur=gamesPlayed()+1,fin=isFinal(),sp=spinner(),badge=S.phase==='play'&&gameMult()>1?`<span class="final">${fin&&gameMult()===3?'Finale · dreifache Punkte':fin?'Finalrunde · doppelte Punkte':'Double Down · doppelte Punkte'}</span>`:'';
  const card=(cls,inner)=>`<div class="card nowcard ${cls}">${inner}</div>`;
  if(S.phase==='stars'){const st=S.stars,shown=st.list.slice(0,st.idx);
    return card('starcard',`<p class="drawn">Der Abend ist vorbei – jetzt kommen die</p><p class="gname disp">Bonus-Sterne</p>
      <div class="stars">${shown.map(x=>`<div class="star"><b>★ ${esc(x.title)}</b><span>${x.winners.map(id=>esc(nm(id))).join(' & ')} – ${esc(x.desc)} (${x.count}) · +${S.cfg.pts.star}</span></div>`).join('')}</div>
      <div class="acts"><button class="btn-gold" data-act="${st.idx<st.list.length?'starNext':'starDone'}">${st.idx<st.list.length?'Nächsten Stern enthüllen':'Zum Endergebnis'}</button></div>`)}
  if(anim)return'';
  if(S.mg)return mgCardHTML(tv);
  if(S.card){const c=S.card,dk=c.deck==='luck';
    let act=`<button class="btn-gold" data-act="cardOk">${c.kind==='duel'?'Minispiel starten':c.kind==='revjoker'?'Weiter':'Okay'}</button>`;
    if(c.need==='target')act=`<p style="margin:0 0 8px">${esc(nm(c.by))} wählt:</p><div class="picks">${actives().filter(p=>p.id!==c.by).map(p=>`<button data-target="${p.id}">${avHtml(p)} ${esc(p.name)}${S.items[p.id]==='shield'?' ⛨':''}</button>`).join('')}</div>`;
    if(c.need==='game')act=`<p style="margin:0 0 8px">${esc(nm(c.by))} streicht:</p><div class="picks">${S.remaining.map(g=>`<button data-vetog="${esc(g)}">${esc(g)}</button>`).join('')}</div>`;
    return card(`evcard ${dk?'luck':'bad'} flip`,`<p class="drawn">${dk?'★ Glückskarte':'☠ Pechkarte'} für ${esc(nm(c.by))}</p><p class="gname disp">${esc(c.title)}</p><p class="evtext">${esc(c.text)}</p>${act}`)}
  if(S.twist)return card('evcard luck flip',`<p class="drawn">Vor der letzten Runde – die</p><p class="gname disp">Finale Wendung</p><p class="evtext"><b>${esc(S.twist.title)}:</b> ${esc(S.twist.text)}</p><button class="btn-gold" data-act="twistOk">Okay</button>`);
  if(S.jokerPick){const pk=player(S.jokerPicker||sp.id);
    return card('jcard',`<p class="drawn">Runde ${cur}</p>${badge}<p class="gname disp jtitle">Joker!</p><p style="margin:0 0 12px"><b>${esc(pk.name)}</b> darf das nächste Spiel aussuchen:</p>
      <div class="picks">${S.remaining.map((g,i)=>`<button data-pick="${i}">${esc(g)}</button>`).join('')}</div><div class="acts" style="margin-top:12px"><button data-act="jokerCancel">Doch lieber drehen</button></div>`)}
  if(S.current&&S.ranking)return card('',`<p class="drawn">Runde ${cur} · ${esc(S.current)}</p>${badge}<h2 style="margin-top:10px">Platzierung</h2>
      <p class="hint">Namen in die richtige Reihenfolge ziehen. „= oben“ setzt einen Gleichstand.</p><ul class="rank">${rankHTML()}</ul>
      <div class="acts"><button class="btn-gold" data-act="submit">Punkte vergeben</button><button data-act="cancelRank">Zurück</button></div>`);
  if(S.current){const holder=Object.keys(S.items).find(id=>S.items[id]==='respin'&&id===sp.id);
    return card('',`<p class="drawn">Runde ${cur} – das Rad hat entschieden:</p>${badge}<p class="gname disp">${esc(S.current)}</p>${S.viaJoker?`<p class="hint" style="margin:-8px 0 14px">Per Joker ausgesucht</p>`:''}
      <div class="acts"><button class="btn-gold" data-act="played">Gespielt – Platzierung eintragen</button>${holder&&(!live||holder===meId())?`<button data-act="useRespin">↻ Item: Nochmal drehen</button>`:''}</div>`)}
  return'';
}
function rankHTML(){
  const R=S.ranking,res=calc(R.order,R.tie,gameMult()),n=R.order.length;
  return R.order.map((id,i)=>{const p=player(id);return`<li data-id="${esc(id)}" class="${i&&R.tie[i]?'tied':''}"><span class="grip" aria-hidden="true">⠿</span><span class="pl">${res[i].rank}.</span>${avHtml(p)}<span class="nm">${esc(p.name)}${S.mod.dbl&&S.mod.dbl[id]?' <small>×2</small>':''}</span>
    ${i?`<button class="tie" data-tie="${i}" aria-pressed="${!!R.tie[i]}" title="Gleicher Platz wie der Spieler darüber">= oben</button>`:''}<span class="pts">+${res[i].pts*(S.mod.dbl&&S.mod.dbl[id]?2:1)}</span>
    <span class="mv"><button data-up="${i}" aria-label="${esc(p.name)} nach oben" ${i?'':'disabled'}>▲</button><button data-dn="${i}" aria-label="${esc(p.name)} nach unten" ${i<n-1?'':'disabled'}>▼</button></span></li>`}).join('');
}
function mgCardHTML(tv){
  const m=S.mg,def=D.minigames[m.type],src=m.source==='auto'?'Minispiel-Zeit!':'Minispiel';
  const who=m.players.map(id=>player(id));let body='',acts='';
  const info={list:`Kategorie: <b>${esc(m.data.cat)}</b>`,buzz:'Gleich erscheint „JETZT!“',time:`Tippen nach genau <b>${m.data.target} Sekunden</b>`,math:'Die schnellste richtige Antwort gewinnt',est:`<b>${esc(m.data.q)}</b>`}[m.type];
  if(m.phase==='intro'){
    body=`<p class="evtext">${def.desc}</p><p class="evtext">${info}</p>${def.digital&&live&&m.players.length<actives().length?`<p class="hint">Es spielen alle mit, die ihr Handy in der Gruppe haben: ${who.map(p=>esc(p.name)).join(', ')}.</p>`:''}`;
    acts=`<button class="btn-gold" data-act="mgStart">${m.type==='list'?'Los geht\'s – danach Sieger eintragen':'Minispiel starten'}</button>`;
  }else if(m.phase==='pick'){
    body=`<p class="evtext">${info}</p><p style="margin:0 0 8px">Wer hat gewonnen? Erst Platz 1, dann Platz 2 antippen.</p><div class="picks">${who.map(p=>{const i=m.pick.indexOf(p.id);return`<button data-mgpick="${p.id}" class="${i>=0?'sel':''}">${i>=0?`<b>${i+1}.</b> `:''}${avHtml(p)} ${esc(p.name)}</button>`}).join('')}</div>`;
    acts=`<button class="btn-gold" data-act="mgEval" ${m.pick.length?'':'disabled'}>Punkte vergeben</button>`;
  }else if(m.phase==='run'){
    const done=Object.keys(m.results).length;
    body=`<p class="evtext">${info}</p><p class="evtext">Läuft auf den Handys … <b>${done} von ${m.players.length}</b> fertig.</p>`;
    acts=`<button data-act="mgEval">Jetzt auswerten</button>`;
  }else{
    const fmt=id=>{const v=m.results[id];if(v==null)return'';if(m.type==='buzz')return v<0?'zu früh':`${v} ms`;if(m.type==='time')return`${(v/1000).toFixed(2).replace('.',',')} s`;if(m.type==='math')return v<0?'falsch':`${(v/1000).toFixed(1).replace('.',',')} s`;if(m.type==='est')return`${v.toLocaleString('de-DE')}${m.data.unit?' '+m.data.unit:''}`;return''};
    body=`${m.type==='est'?`<p class="evtext">Richtig: <b>${m.data.a.toLocaleString('de-DE')}${m.data.unit?' '+esc(m.data.unit):''}</b></p>`:m.type==='math'?`<p class="evtext">${esc(m.data.q)} = <b>${m.data.ans}</b></p>`:''}
      <div class="mgres">${m.rank.length?m.rank.map(r=>`<div><b>${r.rank}.</b> ${avHtml(player(r.id))} ${esc(nm(r.id))} <span>${fmt(r.id)}</span> <b>+${r.pts}</b></div>`).join(''):'<p class="hint">Keiner hat gewonnen.</p>'}</div>
      ${(m.items||[]).map(x=>`<p class="hint">${esc(nm(x.id))} bekommt das Item „${esc(D.items[x.item].name)}“.</p>`).join('')}`;
    acts=`<button class="btn-gold" data-act="mgNext">Weiter</button>`;
  }
  return`<div class="card nowcard mgcard flip"><p class="drawn">${src}</p><p class="gname disp">${def.name}</p>${body}<div class="acts">${acts}</div></div>`;
}
function renderPlay(){
  const cur=gamesPlayed()+1,sp=spinner(),busy=!!anim;
  $('#status').innerHTML=S.phase==='stars'?'Bonus-Sterne':`Runde ${Math.min(cur,S.rounds)} von ${S.rounds} · ${S.remaining.length} Spiele auf dem Rad${gameMult()>1?` · <b>${gameMult()}-fache Punkte</b>`:''}`;
  const mine=live&&meId()===sp.id;
  $('#turn').innerHTML=S.phase==='stars'?'':`${mine?'Du bist dran':'Am Rad'}${S.turnMode==='last'&&gamesPlayed()?' (Letztplatzierter)':''}:<b>${avHtml(sp,'lg')}${esc(sp.name)}</b>`;
  if(!busy){if(!dragW)drawCurrent();$('#live').textContent=''}
  const can=canSpinBase(),ok=can&&myTurn();
  $('#spin').disabled=!ok;$('#spin').hidden=S.phase==='stars';
  $('#spin').textContent=busy?'Das Rad dreht …':!can?'Erst Runde abschließen':ok?'Rad drehen':`${sp.name} dreht`;
  $('#wheel').classList.toggle('wait',!ok);
  $('#spinHint').textContent=!can?'':live?(mine?'Wisch das Rad mit dem Finger an – je schneller, desto mehr Schwung!':`${sp.name} dreht auf dem eigenen Handy.`):'Tipp: Rad mit dem Finger anwischen.';
  $('#spinFor').hidden=!(can&&live&&!mine);$('#spinFor').textContent=`Für ${sp.name} drehen`;
  const key=JSON.stringify([S.card&&S.card.id,S.mg&&S.mg.id,S.mg&&S.mg.phase,S.twist&&S.twist.id]);
  const html=nowHTML(false);$('#now').innerHTML=html;
  if(key!==lastCardKey){lastCardKey=key}else $('#now').querySelectorAll('.flip').forEach(e=>e.classList.remove('flip'));
  // Punktestand
  const st=standings(),max=Math.max(1,...st.map(p=>Math.max(0,p.total)));
  $('#board').innerHTML=st.map(p=>`<li><span class="bpos">${p.rank}.</span>${avHtml(p)}<span class="bname">${esc(p.name)}${S.items[p.id]?` <span class="item" title="${esc(D.items[S.items[p.id]].name)}">${ITEM_SYM[S.items[p.id]]}</span>`:''}</span><span class="btot">${p.total}</span><span class="bar"><i style="width:${Math.max(0,p.total)/max*100}%"></i></span></li>`).join('');
  // Items
  const its=actives().filter(p=>S.items[p.id]);
  $('#itemsCard').hidden=!its.length||S.phase!=='play';
  $('#itemList').innerHTML=its.map(p=>{const it=S.items[p.id],mineOk=!live||p.id===meId(),usable=it==='dbl'&&mineOk&&!(S.mod.dbl&&S.mod.dbl[p.id]);
    return`<div class="itemrow">${avHtml(p)}<span><b>${esc(p.name)}</b>: ${ITEM_SYM[it]} ${esc(D.items[it].name)}<br><small>${esc(D.items[it].desc)}</small></span>${usable?`<button data-useitem="${p.id}">Einsetzen</button>`:''}</div>`}).join('')+
    Object.keys(S.mod.dbl||{}).map(id=>`<p class="hint">${esc(nm(id))}: Doppelpunkte aktiv fürs nächste Spiel.</p>`).join('');
  // Verlauf
  const H=S.history;
  $('#hist').innerHTML=H.map(h=>{
    if(h.type==='game')return`<li><b>${esc(h.game)}</b>${h.joker?' <span>(Joker)</span>':''}${h.mult>1?` <span>(×${h.mult})</span>`:''}<br><span>${h.res.map(r=>`${esc(player(r.id).sym)} ${esc(nm(r.id))} +${r.pts}`).join(' · ')}</span></li>`;
    if(h.type==='duel')return`<li class="hev">🏁 <b>${esc(h.title)}</b><br><span>${h.res.map(r=>`${esc(nm(r.id))} +${r.pts}`).join(' · ')||'kein Sieger'}</span></li>`;
    const d=Object.entries(h.delta||{}).filter(([,v])=>v).map(([k,v])=>`${esc(nm(k))} ${v>0?'+':''}${v}`).join(' · ');
    return`<li class="hev ${h.deck||''}">${h.type==='star'?'★':h.deck==='luck'?'★':h.deck==='bad'?'☠':h.type==='adj'?'⚖':'↯'} <b>${esc(h.title)}</b><br><span>${esc(h.text||'')}${d?` (${d})`:''}</span></li>`}).join('');
  $('#hist').hidden=!H.length;$('#noHist').hidden=!!H.length;$('#undo').disabled=!H.length;$('#shareMid').disabled=!gamesPlayed();
}
function submitRound(){
  doAct(s=>{
    if(!s.current||!s.ranking)return false;const p=s.cfg.pts,mult=gameMult(s);
    let res=calc(s.ranking.order.filter(id=>actives(s).some(a=>a.id===id)),s.ranking.tie,mult).map(r=>s.mod.dbl&&s.mod.dbl[r.id]?{...r,pts:r.pts*2,dbl:true}:r);
    s.history.push({type:'game',game:s.current,joker:!!s.viaJoker,mult,res});
    if(s.mod.allin){const id=s.mod.allin,r=res.find(x=>x.id===id),win=r&&r.rank===1;let d=win?p.allinWin:-p.allinLose,txt=win?`${nm(id,s)} gewinnt die Wette: +${p.allinWin}`:`${nm(id,s)} verliert die Wette: −${p.allinLose}`;
      if(!win&&useShield(s,id)){d=0;txt=`${nm(id,s)} verliert die Wette, aber das Schutzschild rettet!`}
      s.history.push({type:'event',deck:'bad',card:'allin_res',title:'All In',text:txt,by:id,delta:{[id]:d}})}
    s.mod={finalMult:s.mod.finalMult};if(!s.mod.finalMult)delete s.mod.finalMult;
    s.remaining=s.remaining.filter(g=>g!==s.current);s.current=null;s.ranking=null;s.viaJoker=false;
    const gp=gamesPlayed(s),end=gp>=s.rounds||!s.remaining.length;
    if(!end&&s.cfg.duelAuto&&gp%s.cfg.duelAuto===0){const m=newMg(s,'auto');if(m){s.mg=m;return}}
    nextStep(s);
  });
}

/* Ende */
function renderDone(){
  $('#status').textContent=`${gamesPlayed()} Runden gespielt`;
  const st=standings(),top=st.filter(p=>p.rank===1);
  $('#win').innerHTML=`<p>${top.length>1?'GLEICHSTAND AN DER SPITZE':'SIEGER DES ABENDS'}</p><div class="disp">${top.map(p=>esc(p.sym+' '+p.name)).join(' &amp; ')}</div><p>${top[0]?top[0].total:0} Punkte</p>`;
  const pod=[st[1],st[0],st[2]],h=[110,150,80];
  $('#podium').innerHTML=pod.map((p,i)=>p?`<div class="pod">${avHtml(p,'lg')}<b>${esc(p.name)}</b><span>${p.total} Punkte</span><div style="height:${h[i]}px">${p.rank}</div></div>`:'<div></div>').join('');
  const ids=st.map(p=>p.id),rows=S.history.filter(h=>h.type==='game'||h.res||Object.keys(h.delta||{}).length);
  const cell=(h,id)=>{let v=0;(h.res||[]).forEach(r=>{if(r.id===id)v+=r.pts});v+=(h.delta||{})[id]||0;return v?(v>0?v:`<span style="color:#ff8a8a">${v}</span>`):'·'};
  $('#matrix').innerHTML=`<thead><tr><th>Runde</th>${st.map(p=>`<th><span class="who">${avHtml(p)}${esc(p.name)}</span></th>`).join('')}</tr></thead>
    <tbody>${rows.map(h=>`<tr><td>${h.type==='game'?esc(h.game)+(h.joker?' <small>Joker</small>':'')+(h.mult>1?` <small>×${h.mult}</small>`:''):`<span class="hint">${h.type==='star'?'★ ':h.type==='duel'?'🏁 ':''}${esc(h.title)}</span>`}</td>${ids.map(id=>`<td>${cell(h,id)}</td>`).join('')}</tr>`).join('')}</tbody>
    <tfoot><tr><td>Gesamt</td>${st.map(p=>`<td>${p.total}</td>`).join('')}</tr></tfoot>`;
}

/* Gruppe */
const joinURL=()=>`${location.origin}/?g=${P.group}`;
function qrSvg(text){try{const q=qrcode(0,'M');q.addData(text);q.make();return q.createSvgTag({cellSize:4,margin:2,scalable:true})}catch(e){return''}}
function renderGroup(){
  $('#status').textContent='Live mit Gruppe';const el=$('#groupView');
  if(!srv){el.innerHTML=`<div class="card"><h2>Live mit Gruppe</h2><p class="hint">Der Live-Modus funktioniert nur in der Online-Version von Game Royale (auf Cloudflare) und mit Internet.</p><div class="acts" style="margin-top:14px"><button data-act="home">Zurück</button></div></div>`;return}
  if(!P.group){el.innerHTML=`<div class="card"><h2>Live mit Gruppe</h2>
      <p class="hint">Mit einem Gruppencode seid ihr verbunden: Jeder dreht und spielt Minispiele auf dem eigenen Handy, ein Fernseher oder Tablet zeigt das große Rad, und alle Abende landen in eurer gemeinsamen Bestenliste. Nehmt jedes Mal denselben Code.</p>
      <div class="joinrow"><input class="codein" id="codeIn" maxlength="12" placeholder="CODE" autocomplete="off" aria-label="Gruppencode"><button class="btn-gold" data-act="join">Beitreten</button></div><p class="hint" id="codeErr"></p>
      <div class="acts" style="margin-top:14px"><button data-act="newGroup">Neue Gruppe erstellen</button><button data-act="home">Zurück</button></div></div>`;return}
  const me=(P.me||{})[P.group];
  el.innerHTML=`<div class="card" style="text-align:center"><h2>Gruppe</h2><div class="gcode">${esc(P.group)}</div><div class="qr">${qrSvg(joinURL())}</div><p class="link">${esc(joinURL())}</p>
      <p class="hint">Freunde scannen den QR-Code oder geben den Code auf der Startseite unter „Live mit Gruppe“ ein.</p>
      <p class="hint">${live?`Verbunden: ${presence.phones} Handy${presence.phones===1?'':'s'}${presence.tv?' und eine Anzeige':''}`:'Verbinde …'}</p></div>
    <div class="card"><h2>Anzeige (TV oder Tablet)</h2><ol class="steps"><li>Auf dem Fernseher, Tablet oder Laptop diese Adresse öffnen: <b style="color:var(--gold2)">${esc(joinURL())}&amp;tv</b></li><li>Oder hier unten „Einstellungen → Dieses Gerät“ auf „Anzeige“ stellen.</li></ol></div>
    <div class="card"><h2>Ich bin …</h2><p class="hint">${me?`Dieses Handy gehört zu <b style="color:var(--gold2)">${esc(me)}</b>.`:'Noch nicht ausgewählt – du wirst gefragt, sobald der Abend läuft.'}</p>
      <div class="acts" style="margin-top:14px"><button data-act="whoChange" ${S.players.length?'':'disabled'}>Ändern</button><button data-act="leave">Gruppe verlassen</button><button class="btn-gold" data-act="continue">Zum Spiel</button></div></div>`;
}
function joinGroup(code){code=String(code||'').toUpperCase().replace(/[^A-Z0-9]/g,'');if(code.length<4){const e=$('#codeErr');if(e)e.textContent='Der Code hat mindestens 4 Zeichen.';return false}
  P.group=code;savePrefs();live=false;ver=0;cloudBoard=[];sent.clear();connect();render();return true}
function leaveGroup(){P.group='';savePrefs();if(ws){ws.onclose=null;ws.close()}ws=null;live=false;cloudBoard=[];S=normalize(store.get(KEY));dispRot=S.rot;render()}
const newCode=()=>Array.from({length:6},()=>ALPH[Math.floor(Math.random()*ALPH.length)]).join('');

/* Bestenliste */
function renderBoard(){
  $('#status').textContent='Bestenliste';const b=boardData(),agg=aggregate(b),el=$('#boardView');
  const src=P.group?`Gemeinsame Bestenliste der Gruppe <b style="color:var(--gold2)">${esc(P.group)}</b>${live?'':' (verbinde …)'}`:'Bestenliste auf diesem Gerät. Mit einer Gruppe teilt ihr sie über alle Handys.';
  if(!b.length){el.innerHTML=`<div class="card"><h2>Bestenliste</h2><p class="hint">${src}</p><p class="empty">Noch kein Abend beendet.</p><div class="acts"><button data-act="home">Zurück</button></div></div>`;return}
  const king=agg[0],games={};b.forEach(e=>e.games.forEach(g=>games[g.game]=(games[g.game]||0)+1));const fav=Object.entries(games).sort((a,c)=>c[1]-a[1])[0];
  el.innerHTML=`<div class="card"><h2>Bestenliste</h2><p class="hint">${src}</p>
      <div class="stats" style="margin-top:14px"><div class="stat"><b>${b.length}</b><span>Abende</span></div><div class="stat"><b>${esc(king.sym)} ${esc(king.name)}</b><span>meiste Siege (${king.wins})</span></div><div class="stat"><b>${esc(fav?fav[0]:'–')}</b><span>meistgespieltes Spiel</span></div></div></div>
    <div class="card"><h2>Rangliste</h2><div class="scroll" style="margin-top:10px"><table><thead><tr><th>Spieler</th><th>Siege</th><th>Podest</th><th>Abende</th><th>Punkte</th><th>Ø Platz</th></tr></thead>
      <tbody>${agg.map((a,i)=>`<tr><td><span class="who"><b style="color:var(--gold);font-family:Cinzel,serif">${i+1}.</b>${avHtml(a)}${esc(a.name)}</span></td><td>${a.wins}</td><td>${a.pod}</td><td>${a.ev}</td><td>${a.pts}</td><td>${(a.rankSum/a.ev).toFixed(1).replace('.',',')}</td></tr>`).join('')}</tbody></table></div></div>
    <div class="card"><h2>Letzte Abende</h2>${b.slice().reverse().slice(0,15).map(e=>{const w=e.players.filter(p=>p.rank===1);return`<div class="ev2"><b>${new Date(e.date).toLocaleDateString('de-DE',{weekday:'short',day:'2-digit',month:'2-digit',year:'numeric'})} · ${w.map(p=>esc(p.sym+' '+p.name)).join(' & ')} gewinnt</b><span>${e.games.map(g=>esc(g.game)+(g.joker?' (Joker)':'')).join(' · ')}</span>${(e.events||[]).length?`<details><summary>${e.events.length} Ereignisse</summary><span>${e.events.map(x=>esc(x.title+(x.text?': '+x.text:''))).join('<br>')}</span></details>`:''}</div>`}).join('')}
      <div class="acts" style="margin-top:14px"><button data-act="home">Zurück</button></div></div>`;
}

/* Anzeige (TV oder Tablet) */
function renderTV(){
  const set=$('#tvSetup'),main=$('#tv'),show=w=>{set.hidden=w!=='set';main.hidden=w!=='main'};
  $('#tvTouchBtn').textContent=P.device==='touch'?'Touch: an':'Touch: aus';
  if(!srv){show('set');set.innerHTML=`<div><h1>Game Royale</h1><p>Die Anzeige funktioniert nur in der Online-Version mit Internet.</p></div>`;return}
  if(!P.group){show('set');set.innerHTML=`<div style="width:min(90vw,640px)"><h1>Game Royale</h1><p>Gruppencode eingeben, um diese Anzeige zu verbinden:</p>
    <div class="joinrow"><input class="codein" id="codeIn" maxlength="12" placeholder="CODE" autocomplete="off" aria-label="Gruppencode" style="height:64px;font-size:32px"><button class="btn-gold" data-act="join" style="min-height:64px;font-size:22px">Verbinden</button></div><p class="hint" id="codeErr"></p>
    <div class="acts" style="margin-top:16px;justify-content:center"><button data-act="newGroup">Neue Gruppe erstellen</button></div></div>`;return}
  if(!live){show('set');set.innerHTML=`<div><h1>Game Royale</h1><p>Verbinde mit Gruppe ${esc(P.group)} …</p></div>`;return}
  const qr=qrSvg(joinURL());
  if(S.phase==='setup'||!S.players.length){show('set');
    const ps=S.setup.players.map((n,i)=>({name:String(n).trim(),sym:(AV[S.setup.av[i]]||AV[0])[0],col:(AV[S.setup.av[i]]||AV[0])[1]})).filter(p=>p.name);
    set.innerHTML=`<div><h1>Game Royale</h1><p>Zum Mitspielen QR-Code scannen</p><div class="qr">${qr}</div><div class="gcode">${esc(P.group)}</div>
      <p>${presence.phones} Handy${presence.phones===1?'':'s'} verbunden · Warte auf den Start …</p><div id="tvPlayers">${ps.map(p=>`<span>${avHtml(p)}${esc(p.name)}</span>`).join('')}</div></div>`;return}
  show('main');
  const sp=spinner(),cur=gamesPlayed()+1,st=standings();
  $('#tvTurn').innerHTML=S.phase==='done'?'Der Abend ist vorbei':S.phase==='stars'?'Bonus-Sterne':`Am Rad<b>${avHtml(sp)}${esc(sp.name)}</b>`;
  $('#tvInfo').innerHTML=S.phase==='done'||S.phase==='stars'?`${gamesPlayed()} Runden gespielt`:`Runde ${Math.min(cur,S.rounds)} von ${S.rounds} · ${S.remaining.length} Spiele auf dem Rad${gameMult()>1?` · <b>${gameMult()}-fache Punkte</b>`:''}`;
  if(!anim){drawCurrent();$('#tvLive').textContent=''}
  let card='';
  if(P.device==='touch'&&S.phase!=='done')card=nowHTML(true);
  if(!card){
    if(S.phase==='done'){const top=st.filter(p=>p.rank===1);card=`<div class="tvcard"><p class="lab">${top.length>1?'Gleichstand an der Spitze':'Sieger des Abends'}</p><div class="big">${top.map(p=>esc(p.sym+' '+p.name)).join(' & ')}</div><p>${top[0]?top[0].total:0} Punkte</p></div>`}
    else if(S.phase==='stars'){const shown=S.stars.list.slice(0,S.stars.idx);card=`<div class="tvcard"><p class="lab">Bonus-Sterne</p>${shown.length?shown.map(x=>`<p style="font-size:3.2vh;margin:.6vh 0"><b style="color:var(--gold2)">★ ${esc(x.title)}</b> – ${x.winners.map(id=>esc(nm(id))).join(' & ')} (+${S.cfg.pts.star})</p>`).join(''):'<div class="big" style="font-size:5vh">Gleich geht\'s los …</div>'}</div>`}
    else if(anim)card=`<div class="tvcard"><p class="lab">Runde ${cur}</p><div class="big">Das Rad dreht …</div></div>`;
    else if(S.mg){const m=S.mg,def=D.minigames[m.type];
      const txt={intro:'Gleich geht\'s los',pick:'Sieger wird eingetragen …',run:`Läuft … ${Object.keys(m.results).length} von ${m.players.length} fertig`,result:m.rank&&m.rank.length?m.rank.map(r=>`${r.rank}. ${nm(r.id)} +${r.pts}`).join(' · '):'Kein Sieger'}[m.phase];
      const extra={list:`Kategorie: <b>${esc(m.data.cat)}</b>`,time:`Tippen nach <b>${m.data.target} Sekunden</b>`,est:esc(m.data.q),math:m.phase==='result'?`${esc(m.data.q)} = ${m.data.ans}`:'Kopfrechnen auf den Handys',buzz:'<span id="tvGo">Achtung …</span>'}[m.type];
      card=`<div class="tvcard mg flip"><p class="lab">Minispiel</p><div class="big">${def.name}</div><p>${extra}</p><p class="lab" style="margin-top:1vh">${esc(txt)}</p></div>`;
      if(m.type==='buzz'&&m.phase==='run')tvBuzz(m);}
    else if(S.card){const c=S.card;card=`<div class="tvcard ${c.deck==='bad'?'j':''} flip"><p class="lab">${c.deck==='luck'?'★ Glückskarte':'☠ Pechkarte'} für ${esc(nm(c.by))}</p><div class="big">${esc(c.title)}</div><p>${esc(c.text)}</p></div>`}
    else if(S.twist)card=`<div class="tvcard flip"><p class="lab">Finale Wendung</p><div class="big">${esc(S.twist.title)}</div><p>${esc(S.twist.text)}</p></div>`;
    else if(S.jokerPick)card=`<div class="tvcard j"><p class="lab">Runde ${cur}</p><div class="big">Joker!</div><p>${esc(nm(S.jokerPicker||sp.id))} sucht das nächste Spiel aus …</p></div>`;
    else if(S.current&&S.ranking)card=`<div class="tvcard"><p class="lab">Runde ${cur} · Platzierung wird eingetragen</p><div class="big">${esc(S.current)}</div></div>`;
    else if(S.current)card=`<div class="tvcard"><p class="lab">Runde ${cur} – jetzt wird gespielt${S.viaJoker?' (per Joker)':''}</p><div class="big">${esc(S.current)}</div></div>`;
    else card=`<div class="tvcard"><p class="lab">Runde ${cur}</p><div class="big" style="font-size:5vh">${esc(sp.name)} ist dran</div><p>Auf dem Handy das Rad anwischen</p></div>`;
  }
  const key=JSON.stringify([S.card&&S.card.id,S.mg&&S.mg.id,S.mg&&S.mg.phase,S.twist&&S.twist.id,S.phase,S.stars&&S.stars.idx]);
  $('#tvNow').innerHTML=card;if(key===mgView)$('#tvNow').querySelectorAll('.flip').forEach(e=>e.classList.remove('flip'));else{
    if(mgView!==null&&P.sound&&tvAudioOk){if(S.card||S.twist)chime(true);else if(S.phase==='stars'&&S.stars.idx>0)chime(true);else if(S.mg&&S.mg.phase==='intro')beep()}mgView=key}
  $('#tvBoard').innerHTML=st.map(p=>`<li><span class="p">${p.rank}.</span>${avHtml(p)}<span>${esc(p.name)}${S.items[p.id]?` <span class="item">${ITEM_SYM[S.items[p.id]]}</span>`:''}</span><span class="t">${p.total}</span></li>`).join('');
  $('#tvJoin').innerHTML=`<div class="qr">${qr}</div><div>Mitspielen mit Code<br><b>${esc(P.group)}</b></div>`;
}
let tvBuzzId=null;
function tvBuzz(m){if(tvBuzzId===m.id)return;tvBuzzId=m.id;setTimeout(()=>{const el=$('#tvGo');if(el&&S.mg&&S.mg.id===m.id&&S.mg.phase==='run'){el.textContent='JETZT!';el.style.cssText='color:#ff6b6b;font-size:8vh;font-weight:900';if(P.sound&&tvAudioOk)buzzer()}},m.data.delay)}

/* ---------- Minispiel-Overlay: Handy (live) oder ein Gerät (Felder pro Spieler) ---------- */
function renderMgOverlay(){
  const ov=$('#mgOverlay'),m=S.mg;
  if(run&&(!m||m.id!==run.id)){run=null}
  if(run){ov.hidden=false;return}           // lokales Minispiel läuft
  if(!m||m.phase!=='run'||!live||V==='tv'){if(!run)ov.hidden=true;return}
  const me=meId();if(!me||!m.players.includes(me)){ov.hidden=true;return}
  const done=me in m.results,key=`${m.id}|${done}`;
  if(ov.dataset.key===key){ov.hidden=false;return}
  ov.dataset.key=key;ov.hidden=false;
  if(done){ov.innerHTML=`<div class="ovbox"><p class="gname disp">${D.minigames[m.type].name}</p><p class="evtext">Abgeschickt! Warte auf die anderen …</p></div>`;return}
  phoneGame(m,me,ov);
}
function phoneGame(m,me,ov){
  const t0=performance.now(),submit=v=>{ov.dataset.key='';doAct(s=>{const x=s.mg;if(!x||x.id!==m.id||x.phase!=='run'||!x.players.includes(me)||(me in x.results))return false;x.results[me]=v;if(x.players.every(id=>id in x.results))finalizeMg(s)})};
  const title=`<p class="drawn">${D.minigames[m.type].name}</p>`;
  if(m.type==='buzz'){
    let early=false,go=false;ov.innerHTML=`<div class="ovbox">${title}<button class="bigtap" id="tap">Warte …</button><p class="hint">Erst tippen, wenn „JETZT!“ erscheint.</p></div>`;
    const tap=$('#tap'),tm=setTimeout(()=>{go=true;tap.textContent='JETZT!';tap.classList.add('go');if(P.sound&&!presence.tv)buzzer()},m.data.delay);
    tap.addEventListener('pointerdown',e=>{e.preventDefault();if(early)return;if(!go){early=true;clearTimeout(tm);tap.textContent='Zu früh!';tap.classList.add('bad');submit(-1);return}submit(Math.round(performance.now()-t0-m.data.delay))});
  }else if(m.type==='time'){
    ov.innerHTML=`<div class="ovbox">${title}<p class="evtext">Tippe nach genau <b>${m.data.target} Sekunden</b>.</p><button class="bigtap" id="tap">Los geht's in 3 …</button></div>`;
    const tap=$('#tap');let start=0,cd=3;const iv=setInterval(()=>{cd--;if(cd>0){tap.textContent=`Los geht's in ${cd} …`;if(P.sound)beep()}else{clearInterval(iv);start=performance.now();tap.textContent='Läuft – tippen!';tap.classList.add('go');if(P.sound)beep()}},1000);
    tap.addEventListener('pointerdown',e=>{e.preventDefault();if(!start)return;submit(Math.round(performance.now()-start))});
  }else if(m.type==='math'){
    ov.innerHTML=`<div class="ovbox">${title}<p class="gname disp" style="font-size:44px">${esc(m.data.q)} = ?</p><div class="opts">${m.data.opts.map(o=>`<button class="mopt" data-v="${o}">${o}</button>`).join('')}</div></div>`;
    ov.querySelectorAll('.mopt').forEach(b=>b.addEventListener('click',()=>submit(+b.dataset.v===m.data.ans?Math.round(performance.now()-t0):-1)));
  }else if(m.type==='est'){
    ov.innerHTML=`<div class="ovbox">${title}<p class="evtext"><b>${esc(m.data.q)}</b></p><div class="joinrow"><input id="estIn" class="codein" type="number" inputmode="numeric" placeholder="Deine Schätzung" style="letter-spacing:0"><button class="btn-gold" id="estOk">Abschicken</button></div></div>`;
    const go=()=>{const v=parseFloat($('#estIn').value);if(isFinite(v))submit(v)};$('#estOk').addEventListener('click',go);$('#estIn').addEventListener('keydown',e=>{if(e.key==='Enter')go()});setTimeout(()=>$('#estIn')?.focus(),50);
  }
}
/* Ein Gerät für alle: Bildschirm in Felder pro Spieler teilen (Buzzer, Zeitgefühl, Kopfrechnen) oder reihum (Schätzfrage) */
function localGame(m){
  const ov=$('#mgOverlay'),ps=m.players.map(id=>player(id));run={id:m.id,res:{}};ov.hidden=false;ov.dataset.key='local';
  const finish=()=>{const res=run.res;run=null;ov.hidden=true;doAct(s=>{if(!s.mg||s.mg.id!==m.id)return false;s.mg.results=res;finalizeMg(s)})};
  const zones=(head,onTap)=>{ov.innerHTML=`<div class="zonehead">${head}</div><div class="zones" style="--n:${ps.length}">${ps.map(p=>`<button class="zone" data-z="${p.id}" style="--c:${p.col}">${avHtml(p,'lg')}<b>${esc(p.name)}</b><span class="zs"></span></button>`).join('')}</div><button class="zcancel" id="zEval">Auswerten</button>`;
    ov.querySelectorAll('.zone').forEach(z=>z.addEventListener('pointerdown',e=>{e.preventDefault();onTap(z.dataset.z,z)}));$('#zEval').addEventListener('click',finish)};
  const zs=(id,t)=>{const z=ov.querySelector(`[data-z="${id}"] .zs`);if(z)z.textContent=t};
  if(m.type==='buzz'){
    let go=false,goAt=0;zones(`<b>Buzzer</b> – jeder legt einen Finger auf sein Feld. Erst bei „JETZT!“ tippen!`,(id,z)=>{if(id in run.res)return;
      if(!go){run.res[id]=-1;z.classList.add('bad');zs(id,'zu früh');}else{run.res[id]=Math.round(performance.now()-goAt);z.classList.add('ok');zs(id,`${run.res[id]} ms`)}
      if(ps.every(p=>p.id in run.res))setTimeout(finish,900)});
    setTimeout(()=>{if(!run)return;go=true;goAt=performance.now();ov.querySelector('.zonehead').innerHTML='<b class="goTxt">JETZT!</b>';if(P.sound)buzzer();setTimeout(()=>{if(run&&run.id===m.id)finish()},4000)},m.data.delay);
  }else if(m.type==='time'){
    let start=0;zones(`<b>Zeitgefühl</b> – tippt auf euer Feld nach genau <b>${m.data.target} Sekunden</b>. Start in 3 …`,(id,z)=>{if(!start||id in run.res)return;run.res[id]=Math.round(performance.now()-start);z.classList.add('ok');zs(id,'✓');if(ps.every(p=>p.id in run.res))setTimeout(finish,600)});
    let cd=3;const iv=setInterval(()=>{cd--;const h=ov.querySelector('.zonehead');if(!run){clearInterval(iv);return}if(cd>0){h.innerHTML=`<b>Zeitgefühl</b> – ${m.data.target} Sekunden. Start in ${cd} …`;if(P.sound)beep()}else{clearInterval(iv);start=performance.now();h.innerHTML=`<b>Läuft!</b> Tippen nach ${m.data.target} Sekunden.`;if(P.sound)beep()}},1000);
  }else if(m.type==='math'){
    let busy=false;const out=new Set();
    zones(`<b>Kopfrechnen:</b> <span class="mq">${esc(m.data.q)} = ?</span> – wer es weiß, tippt auf sein Feld und sagt die Antwort.`,(id)=>{if(busy||out.has(id))return;busy=true;
      const box=document.createElement('div');box.className='judge';box.innerHTML=`<p><b>${esc(nm(id))}</b> antwortet … Lösung: <b>${m.data.ans}</b></p><div class="acts"><button class="btn-gold" id="jy">Richtig</button><button id="jn">Falsch</button></div>`;ov.appendChild(box);
      box.querySelector('#jy').onclick=()=>{run.res[id]=0;out.forEach(o=>run.res[o]=-1);finish()};
      box.querySelector('#jn').onclick=()=>{out.add(id);run.res[id]=-1;box.remove();busy=false;ov.querySelector(`[data-z="${id}"]`).classList.add('bad');zs(id,'falsch');if(out.size>=ps.length)finish()}});
  }else if(m.type==='est'){
    let i=0;const ask=()=>{if(i>=ps.length)return finish();const p=ps[i];
      ov.innerHTML=`<div class="ovbox"><p class="drawn">Schätzfrage – reihum</p><p class="evtext"><b>${esc(m.data.q)}</b></p><p>Gib das Gerät an <b>${esc(p.name)}</b>. Die anderen schauen weg!</p><div class="joinrow"><input id="estIn" class="codein" type="number" inputmode="numeric" placeholder="Schätzung von ${esc(p.name)}" style="letter-spacing:0"><button class="btn-gold" id="estOk">Weiter</button></div><p class="hint">${i+1} von ${ps.length}</p></div>`;
      const go=()=>{const v=parseFloat($('#estIn').value);if(!isFinite(v))return;run.res[p.id]=v;i++;ask()};$('#estOk').onclick=go;$('#estIn').onkeydown=e=>{if(e.key==='Enter')go()};setTimeout(()=>$('#estIn')?.focus(),50)};
    ask();
  }
}

/* ---------- Teilen ---------- */
const dateStr=()=>{const d=S.started?new Date(S.started):new Date();return d.toLocaleDateString('de-DE',{day:'2-digit',month:'2-digit',year:'numeric'})};
const fname=()=>`Game Royale ${dateStr().replace(/\./g,'-')}.png`;
function shareText(){const st=standings(),fin=S.phase==='done',top=st.filter(p=>p.rank===1),games=S.history.filter(h=>h.type==='game');
  return[`🎲 Game Royale – ${dateStr()}`,fin?`🏆 ${top.length>1?'Sieger (Gleichstand)':'Sieger'}: ${top.map(p=>p.name).join(' & ')} (${top[0].total} Punkte)`:`Zwischenstand nach Runde ${games.length} von ${S.rounds}`,
    '',fin?'Endstand:':'Stand:',...st.map(p=>`${p.rank}. ${p.sym} ${p.name} – ${p.total}`),'','Gespielt: '+games.map(h=>h.game+(h.joker?' (Joker)':'')+(h.mult>1?` (×${h.mult})`:'')).join(', ')].join('\n')}
function fit(x,text,font,size,max){let s=size;do{x.font=font.replace('#',s)}while(x.measureText(text).width>max&&(s-=4)>18);return s}
function wrapText(x,text,cx,y,max,lh){const words=text.split(' ');let line='',lines=[];for(const w of words){const t=line?line+' '+w:w;if(x.measureText(t).width>max&&line){lines.push(line);line=w}else line=t}if(line)lines.push(line);lines.slice(0,3).forEach((l,i)=>x.fillText(l,cx,y+i*lh))}
async function makeStory(){
  try{await Promise.all([document.fonts.load('700 90px Cinzel'),document.fonts.load('900 90px Cinzel'),document.fonts.load('500 40px "DM Sans"'),document.fonts.load('700 40px "DM Sans"')])}catch(e){}
  const W=1080,H=1920,c=document.createElement('canvas');c.width=W;c.height=H;const x=c.getContext('2d');const st=standings(),fin=S.phase==='done',top=st.filter(p=>p.rank===1);
  const gold=x.createLinearGradient(0,0,0,H);gold.addColorStop(0,'#f6e3a1');gold.addColorStop(.5,'#d4af37');gold.addColorStop(1,'#b8902c');
  x.fillStyle='#070707';x.fillRect(0,0,W,H);const glow=x.createRadialGradient(540,560,40,540,560,900);glow.addColorStop(0,'rgba(212,175,55,.22)');glow.addColorStop(1,'rgba(212,175,55,0)');x.fillStyle=glow;x.fillRect(0,0,W,H);
  x.strokeStyle='#d4af37';x.lineWidth=4;x.strokeRect(48,48,W-96,H-96);x.lineWidth=1.5;x.strokeRect(68,68,W-136,H-136);
  [[68,68],[W-68,68],[68,H-68],[W-68,H-68]].forEach(([a,b])=>{x.save();x.translate(a,b);x.rotate(Math.PI/4);x.fillStyle='#d4af37';x.fillRect(-11,-11,22,22);x.restore()});
  x.textAlign='center';x.fillStyle=gold;x.font='700 92px Cinzel';x.fillText('GAME ROYALE',540,230);
  x.fillStyle='#a89f88';x.font='500 38px "DM Sans"';x.fillText(fin?dateStr():`${dateStr()} · Zwischenstand nach Runde ${gamesPlayed()}`,540,296);
  x.strokeStyle='#d4af37';x.lineWidth=2;x.beginPath();x.moveTo(200,350);x.lineTo(500,350);x.moveTo(580,350);x.lineTo(880,350);x.stroke();x.save();x.translate(540,350);x.rotate(Math.PI/4);x.strokeRect(-10,-10,20,20);x.restore();
  x.fillStyle='#a89f88';x.font='500 40px "DM Sans"';x.fillText(fin?(top.length>1?'GLEICHSTAND AN DER SPITZE':'SIEGER DES ABENDS'):'AKTUELL VORNE',540,460);
  const wn=top.map(p=>p.name).join(' & ');fit(x,wn,'900 #px Cinzel',140,900);x.fillStyle=gold;x.fillText(wn,540,610);x.fillStyle='#f3ead2';x.font='700 52px "DM Sans"';x.fillText(`${top[0].total} Punkte`,540,690);
  const base=1270;[[1,260,220],[0,540,300],[2,820,160]].forEach(([i,cx,h])=>{const p=st[i];if(!p)return;x.fillStyle=gold;x.fillRect(cx-125,base-h,250,h);x.fillStyle='#16110a';x.font='900 96px Cinzel';x.fillText(p.rank,cx,base-h+110);
    x.fillStyle=p.col;x.font=`56px ${SYMF}`;x.fillText(p.sym,cx,base-h-112);x.fillStyle='#f3ead2';fit(x,p.name,'700 #px "DM Sans"',44,240);x.fillText(p.name,cx,base-h-58);x.fillStyle='#a89f88';x.font='500 32px "DM Sans"';x.fillText(`${p.total} P.`,cx,base-h-18)});
  x.fillStyle='#d4af37';x.fillRect(110,base,860,4);
  let y=base+90;st.slice(3,7).forEach(p=>{x.textAlign='left';x.fillStyle='#d4af37';x.font='700 40px Cinzel';x.fillText(p.rank+'.',170,y);x.fillStyle=p.col;x.font=`40px ${SYMF}`;x.fillText(p.sym,240,y);
    x.fillStyle='#f3ead2';fit(x,p.name,'500 #px "DM Sans"',40,480);x.fillText(p.name,300,y);x.textAlign='right';x.fillStyle='#f0d78a';x.font='700 40px "DM Sans"';x.fillText(p.total,900,y);y+=62});
  x.textAlign='center';x.fillStyle='#a89f88';x.font='500 34px "DM Sans"';x.fillText('GESPIELT',540,1630);
  x.fillStyle='#f3ead2';x.font='500 38px "DM Sans"';wrapText(x,S.history.filter(h=>h.type==='game').map(h=>h.game+(h.joker?' (Joker)':'')+(h.mult>1?` ×${h.mult}`:'')).join('  ·  '),540,1690,860,50);
  x.fillStyle='#8f8670';x.font='500 28px "DM Sans"';x.fillText('Der Spieleabend',540,1820);
  return new Promise(r=>c.toBlob(r,'image/png'));
}
async function openShare(){
  $('#modal').hidden=false;msg('Bild wird erstellt …');$('#mText').value=shareText();storyB=await makeStory();if(storyURL)URL.revokeObjectURL(storyURL);storyURL=storyB?URL.createObjectURL(storyB):'';$('#story').src=storyURL;
  storyFile=storyB&&window.File?new File([storyB],fname(),{type:'image/png'}):null;
  $('#shNative').hidden=!(storyFile&&navigator.canShare&&navigator.canShare({files:[storyFile]}));$('#dl').hidden=!storyB||!(dlNS||!window.claude);
  $('#cpImg').hidden=!(window.ClipboardItem&&navigator.clipboard&&navigator.clipboard.write&&storyB);
  msg(!$('#shNative').hidden?'Für Instagram: „Teilen“ antippen und Instagram wählen – oder Bild speichern.':'Für Instagram: Bild speichern und in der Story einfügen.');
}
const msg=t=>{$('#mMsg').textContent=t};
let toastT=0;function toast(t){const el=$('#toast');el.textContent=t;el.hidden=false;clearTimeout(toastT);toastT=setTimeout(()=>{el.hidden=true},3200)}

/* ---------- Dialoge: Wer bin ich, Einstellungen, Regeln, Einführung, Abend verwalten ---------- */
function checkWho(force){
  if(!live||V==='tv'||!S.players.length||S.phase==='setup')return;
  if(!force&&(meId()||whoAsked===S.eveningId))return;
  $('#whoList').innerHTML=actives().map(p=>`<button data-me="${esc(p.name)}" data-mid="${p.id}">${avHtml(p,'lg')}${esc(p.name)}</button>`).join('');$('#whoModal').hidden=false;
}
function openSettings(){
  $('#setBody').innerHTML=`<fieldset class="opt"><legend>Dieses Gerät ist …</legend>
    ${[['phone','Handy','Zum Mitspielen: drehen, Minispiele, Eintragen'],['tv','Anzeige (Fernseher)','Zeigt nur an: großes Rad, Karten, Punktestand'],['touch','Anzeige mit Touch (Tablet)','Zeigt an und lässt Platzierung, Karten und Minispiel-Sieger direkt antippen']].map(([v,l,h])=>`<label><input type="radio" name="dev" value="${v}"${(P.device||'phone')===v?' checked':''}> <span><b>${l}</b><br><small class="hint">${h}</small></span></label>`).join('')}</fieldset>
    <fieldset class="opt"><legend>Ton</legend><label><input type="checkbox" id="setSound"${P.sound?' checked':''}> Ton an</label></fieldset>
    ${srv?'':'<p class="hint">Anzeige-Geräte brauchen die Online-Version mit Gruppe.</p>'}`;
  $('#settings').hidden=false;
}
function applyDevice(dev){
  P.device=dev;savePrefs();const toTV=dev!=='phone';
  if(toTV&&V!=='tv'){V='tv';history.replaceState(null,'','/?tv')}else if(!toTV&&V==='tv'){V='home';tvAudioOk=false;history.replaceState(null,'','/')}
  if(ws){ws.onclose=null;ws.close();ws=null;live=false}connect();render();
}
function openRules(){
  const c=(S.phase==='setup'?S.setup.cfg:S.cfg),p=c.pts,li=a=>a.map(x=>`<li><b>${esc(x.title)}:</b> ${esc(x.text.replace(/\{(\w+)\}/g,(m,k)=>({spinner:'der Dreher',leader:'der Führende',last:'der Letzte'}[k]||p[k]||m)))}</li>`).join('');
  $('#rulesBody').innerHTML=`<h3>Ablauf</h3><p>Wer dran ist, dreht das Rad (Finger anwischen oder antippen). Landet es auf einem Spiel, wird es gespielt und die Platzierung eingetragen. Bei n Spielern gibt Platz 1 n−1 Punkte, Platz 2 einen weniger usw.</p>
    <h3>Sonderfelder</h3><ul><li><b>Joker (rot):</b> Der Dreher sucht das nächste Spiel selbst aus.</li><li><b>Glück (gold ★):</b> Eine Glückskarte wird gezogen, danach dreht derselbe Spieler nochmal.</li><li><b>Pech (schwarz-rot ☠):</b> Eine Pechkarte wird gezogen, danach wird nochmal gedreht.</li></ul>
    <h3>Glückskarten</h3><ul>${li(D.luck)}</ul><h3>Pechkarten</h3><ul>${li(D.bad)}</ul>
    <h3>Minispiele</h3><ul>${Object.values(D.minigames).map(m=>`<li><b>${m.name}:</b> ${m.desc}</li>`).join('')}</ul><p>Platz 1 bekommt +${p.d1}, Platz 2 +${p.d2}${c.itemsDuel?', der Sieger zusätzlich ein Item':''}.</p>
    <h3>Items</h3><ul>${Object.values(D.items).map(i=>`<li><b>${i.name}:</b> ${i.desc}</li>`).join('')}</ul><p>Jeder kann ein Item halten.</p>
    <h3>Finale & Bonus-Sterne</h3><p>Vor der letzten Runde kommt eine Finale Wendung. Am Ende gibt es Bonus-Sterne (je +${p.star}): Minispiel-Star, Pechvogel-Star und Joker-Star.</p>`;
  $('#rules').hidden=false;
}
let introStep=0;const INTRO=[
  ['Spieler & Spiele','Tragt eure Namen und die Spiele des Abends ein. Jeder bekommt ein Kartensymbol – antippen zum Ändern.'],
  ['Rad anwischen','Wer dran ist, wischt das Rad mit dem Finger an. Joker, Glück und Pech sorgen für Überraschungen, Minispiele für Action zwischendurch.'],
  ['Zusammen spielen','Mit „Live mit Gruppe“ spielt jeder auf dem eigenen Handy, ein Fernseher oder Tablet zeigt das große Rad. Alle Abende landen in der Bestenliste.']];
function showIntro(){$('#introTitle').textContent=INTRO[introStep][0];$('#introText').textContent=INTRO[introStep][1];$('#introDots').innerHTML=INTRO.map((_,i)=>`<i class="${i===introStep?'on':''}"></i>`).join('');$('#introNext').textContent=introStep<INTRO.length-1?'Weiter':'Los geht\'s';$('#intro').hidden=false}
let adj={};
function openManage(){
  $('#manageBody').innerHTML=`<h3>Spieler</h3>${actives().map(p=>`<div class="mrow">${avHtml(p)}<span>${esc(p.name)}</span><span class="adj"><button data-adj="${p.id}" data-d="-1" aria-label="Punkt abziehen">−</button><b id="adj_${p.id}">${adj[p.id]?(adj[p.id]>0?'+':'')+adj[p.id]:'±0'}</b><button data-adj="${p.id}" data-d="1" aria-label="Punkt dazu">+</button></span><button class="x" data-rmplayer="${p.id}" aria-label="${esc(p.name)} entfernen">×</button></div>`).join('')}
    <div class="acts" style="margin:8px 0 0"><button data-act="applyAdj">Punkte korrigieren (Schiedsrichter)</button></div>
    <div class="joinrow"><input id="addPlayerIn" placeholder="Spieler kommt dazu – Name" autocomplete="off"><button data-act="addPlayer">Hinzufügen</button></div>
    <h3>Spiele auf dem Rad</h3><p class="hint">${S.remaining.map(esc).join(' · ')||'–'}</p>
    <div class="joinrow"><input id="addGameIn" placeholder="Spiel nachträglich aufs Rad" autocomplete="off"><button data-act="addGame">Hinzufügen</button></div>
    <h3>Abend</h3><div class="acts"><button data-act="reset">Abend beenden / neuer Abend</button></div>`;
  $('#manage').hidden=false;
}

/* ---------- Netzwerk ---------- */
async function detectServer(){if(window.claude||location.protocol==='file:')return false;try{const r=await fetch('/api/ping',{cache:'no-store'});if(!r.ok)return false;const j=await r.json();return!!(j&&j.ok)}catch(e){return false}}
function connect(){
  if(!P.group||!srv||(ws&&ws.readyState<2))return;const role=V==='tv'?'tv':'phone';
  try{ws=new WebSocket(`${location.protocol==='https:'?'wss':'ws'}://${location.host}/api/g/${encodeURIComponent(P.group)}/ws?role=${role}`)}catch(e){return}
  ws.onopen=()=>{retry=0};ws.onmessage=e=>{let m;try{m=JSON.parse(e.data)}catch(x){return}onMsg(m)};
  ws.onclose=()=>{const was=live;live=false;ws=null;sent.clear();if(was)render();if(P.group)setTimeout(connect,Math.min(10000,800*2**retry++))};
}
function onMsg(m){
  if(m.type==='hello'){ver=m.version;cloudBoard=m.board||[];live=true;sent.clear();
    if(m.state)applyRemote(m.state,false);else{const loc=normalize(store.get(KEY));S=normalize({setup:loc.setup});doAct(()=>{})}
    checkWho();render();
  }else if(m.type==='state'){
    ver=m.version;
    if(m.rejected){
      if(!sent.has(m.id))return;                     // veraltete Ablehnung – schon neu gesendet
      const ops=[...sent.values()];sent.clear();applyRemote(m.state,false);
      const ok=ops.map(fn=>fn(S)!==false).some(Boolean);
      if(ok){const id=uid();sent.set(id,s=>{ops.forEach(fn=>fn(s))});ws.send(JSON.stringify({type:'set',id,state:S,version:ver}));ver++;render()}
    }else applyRemote(m.state,true);
  }else if(m.type==='ack'){sent.delete(m.id);ver=Math.max(ver,m.version)}
  else if(m.type==='board'){cloudBoard=m.board||[];if(V==='board'||V==='app')render()}
  else if(m.type==='presence'){presence={tv:m.tv|0,phones:m.phones|0};renderPill();if(V==='tv'||V==='group'||V==='home')render()}
}
function applyRemote(st,animate){
  const wasPhase=S.phase;S=normalize(st);
  if(draft&&S.phase==='setup')S.setup=clone(draft);
  if(anim&&(!S.spin||S.spin.id!==anim.id)){cancelAnimationFrame(anim.raf);anim=null;dispRot=S.rot}
  if(S.spin&&S.spin.id!==lastSpinId){lastSpinId=S.spin.id;if(animate)animateSpin(S.spin,false);else dispRot=S.rot}
  if(!S.spin&&!anim)dispRot=S.rot;
  if(animate&&wasPhase!=='done'&&S.phase==='done'){confetti(110,[.2,.5,.8]);if(V==='tv'&&P.sound)chime(true)}
  checkWho();render();
}
setInterval(()=>{if(ws&&ws.readyState===1)ws.send('{"type":"ping"}')},25000);
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&P.group&&!ws)connect();if(document.visibilityState==='visible')keepAwake()});
async function keepAwake(){try{if(S&&(S.phase==='play'||V==='tv'))await navigator.wakeLock?.request('screen')}catch(e){}}

/* ---------- Eingaben ---------- */
document.addEventListener('input',e=>{const el=e.target;
  if(el.dataset.k){S.setup[el.dataset.k][+el.dataset.i]=el.value;setupHints();commitSetupSoon()}
  if(el.id==='rounds'){S.setup.rounds=el.value;commitSetupSoon()}
  if(el.dataset.pts){const v=parseInt(el.value,10);if(isFinite(v)){setCfg(c=>{c.pts[el.dataset.pts]=v})}}});
document.addEventListener('change',e=>{const el=e.target;
  if(el.id==='dbl'){S.setup.doubleFinal=el.checked;setupHints();commitSetupSoon()}
  if(el.name==='turn'){S.setup.turnMode=el.value;commitSetupSoon()}
  if(el.id==='cfgEvents')setCfg(c=>{c.events=el.value});
  if(el.id==='cfgDuel')setCfg(c=>{c.duelAuto=+el.value});
  if(el.dataset.cfg)setCfg(c=>{c[el.dataset.cfg]=el.checked});
  if(el.dataset.deck)setCfg(c=>{if(el.checked)delete c.deckOff[el.dataset.deck];else c.deckOff[el.dataset.deck]=true});
  if(el.dataset.mg)setCfg(c=>{if(el.checked)delete c.mgOff[el.dataset.mg];else c.mgOff[el.dataset.mg]=true});
  if(el.name==='dev')applyDevice(el.value);
  if(el.id==='setSound'){P.sound=el.checked;savePrefs();if(P.sound)aud()}
  if(el.dataset.k||el.dataset.cfg||el.dataset.deck||el.dataset.mg||el.id==='cfgEvents'||el.id==='cfgDuel'){if(S.phase==='setup'){renderSetup(true)}}});
document.addEventListener('keydown',e=>{
  if(e.key==='Enter'&&e.target.dataset.k){e.preventDefault();addRow(e.target.dataset.k)}
  if(e.key==='Enter'&&e.target.id==='lname'){e.preventDefault();saveList()}
  if(e.key==='Enter'&&e.target.id==='codeIn'){e.preventDefault();joinGroup(e.target.value)}
  if(e.key==='Escape')['modal','settings','rules','manage'].forEach(id=>$('#'+id).hidden=true)});
document.addEventListener('paste',e=>{const el=e.target;if(el.dataset&&el.dataset.k==='games'){const t=(e.clipboardData||window.clipboardData).getData('text');const lines=t.split(/\r?\n|;|,(?=\s*\S)/).map(x=>x.replace(/^[\s\-•*\d.)]+/,'').trim()).filter(Boolean);
  if(lines.length>1){e.preventDefault();const i=+el.dataset.i;S.setup.games.splice(i,1,...lines);renderSetup(true);commitSetupSoon();toast(`${lines.length} Spiele eingefügt`)}}});
function addRow(k){S.setup[k].push('');if(k==='players')S.setup.av.push(freeAv(S.setup.av));renderSetup(true);commitSetupSoon();$('#'+k[0]+(S.setup[k].length-1)).focus()}
function setRounds(v){S.setup.rounds=v;$('#rounds').value=v;commitSetupSoon()}

document.addEventListener('click',async e=>{
  const b=e.target.closest('button,[data-act]');
  if(!b){if(e.target.classList&&e.target.classList.contains('modal'))e.target.hidden=true;return}
  const d=b.dataset,act=d.act;
  if(d.avi!==undefined){const i=+d.avi,used=S.setup.av.filter((_,j)=>j!==i);let n=S.setup.av[i];do{n=(n+1)%AV.length}while(used.includes(n)&&used.length<AV.length);S.setup.av[i]=n;renderSetup(true);commitSetupSoon();return}
  if(d.del){const k=d.del,i=+d.i,min=k==='players'?2:1;if(S.setup[k].length>min){S.setup[k].splice(i,1);if(k==='players')S.setup.av.splice(i,1)}else S.setup[k][i]='';renderSetup(true);commitSetupSoon();return}
  if(d.addprev){const emptyI=S.setup.players.findIndex(x=>!String(x).trim()),ai=AV.findIndex(a=>a[0]===d.sym);const used=S.setup.av;const av=ai>=0&&!used.includes(ai)?ai:freeAv(used);
    if(emptyI>=0){S.setup.players[emptyI]=d.addprev;S.setup.av[emptyI]=av}else{S.setup.players.push(d.addprev);S.setup.av.push(av)}renderSetup(true);commitSetupSoon();return}
  if(d.load){const l=store.get(LKEY)||{},g=l[d.load];if(g){S.setup.games=[...g];S.setup.rounds=Math.min(Math.max(1,+S.setup.rounds||1),g.length);renderSetup(true);commitSetupSoon();$('#lmsg').textContent=`„${d.load}“ geladen.`}return}
  if(d.dellist){const l=store.get(LKEY)||{};delete l[d.dellist];store.set(LKEY,l);renderLists();return}
  if(d.delcustom!==undefined){setCfg(c=>{c.custom.splice(+d.delcustom,1)});renderSetup(true);return}
  if(d.pick){const g=S.remaining[+d.pick];doAct(s=>{if(!s.jokerPick||!s.remaining.includes(g))return false;s.current=g;s.viaJoker=true;s.jokerPick=false;s.jokerPicker=null});return}
  if(d.target){const cid=S.card&&S.card.id,t=d.target;doAct(s=>{if(!s.card||s.card.id!==cid)return false;return applyCard(s,s.card,t)});return}
  if(d.vetog){const cid=S.card&&S.card.id,g=d.vetog;doAct(s=>{if(!s.card||s.card.id!==cid)return false;return applyCard(s,s.card,g)});return}
  if(d.mgpick){const id=d.mgpick,mid=S.mg&&S.mg.id;doAct(s=>{const m=s.mg;if(!m||m.id!==mid||m.phase!=='pick')return false;const i=m.pick.indexOf(id);if(i>=0)m.pick.splice(i,1);else if(m.pick.length<2)m.pick.push(id);else return false});return}
  if(d.tie){const i=+d.tie;doAct(s=>{if(!s.ranking)return false;s.ranking.tie[i]=!s.ranking.tie[i]});return}
  if(d.up||d.dn){const up=!!d.up,i=+(d.up||d.dn),j=up?i-1:i+1;doAct(s=>{if(!s.ranking)return false;const o=s.ranking.order;if(!o[i]||!o[j])return false;[o[i],o[j]]=[o[j],o[i]]});return}
  if(d.me){P.me=P.me||{};P.me[P.group]=d.me;savePrefs();whoAsked=S.eveningId;$('#whoModal').hidden=true;const pid=d.mid,dev=P.dev;
    doAct(s=>{Object.keys(s.claims).forEach(k=>{if(s.claims[k]===dev)delete s.claims[k]});s.claims[pid]=dev});return}
  if(d.useitem){const id=d.useitem;doAct(s=>{if(s.items[id]!=='dbl')return false;delete s.items[id];s.mod.dbl={...(s.mod.dbl||{}),[id]:true}});toast('Doppelpunkte aktiv fürs nächste Spiel');return}
  if(d.adj){adj[d.adj]=(adj[d.adj]||0)+(+d.d);const el=$('#adj_'+d.adj);if(el)el.textContent=adj[d.adj]?(adj[d.adj]>0?'+':'')+adj[d.adj]:'±0';return}
  if(d.rmplayer){const id=d.rmplayer;if(armed[id]&&Date.now()-armed[id]<3000){delete armed[id];doAct(s=>{const p=s.players.find(x=>x.id===id);if(!p||actives(s).length<=2)return false;p.out=true;delete s.items[id];if(s.ranking){const k=s.ranking.order.indexOf(id);if(k>=0){s.ranking.order.splice(k,1);s.ranking.tie.splice(k,1)}}});openManage()}else{armed[id]=Date.now();toast('Nochmal tippen zum Entfernen')}return}
  const running=S.phase==='play'&&(S.history.length||S.current);
  switch(act){
    case 'home':V=P.device==='phone'||!P.device?'home':V;['manage','rules','settings'].forEach(id=>$('#'+id).hidden=true);return render();
    case 'continue':V='app';return render();
    case 'board':V='board';return render();
    case 'group':V='group';return render();
    case 'settings':return openSettings();
    case 'rules':return openRules();
    case 'manage':adj={};return openManage();
    case 'closeDlg':b.closest('.modal').hidden=true;return;
    case 'modeClassic':case 'modePreset':case 'modeParty':{const k=act==='modeClassic'?'classic':'party';Object.assign(S.setup.cfg,PRESET[k]);renderSetup(true);commitSetupSoon();return}
    case 'introNext':if(introStep<INTRO.length-1){introStep++;showIntro()}else{$('#intro').hidden=true;P.seenIntro=true;savePrefs()}return;
    case 'introSkip':$('#intro').hidden=true;P.seenIntro=true;savePrefs();return;
    case 'newEvening':case 'reset':
      if(running&&Date.now()-(armed.reset||0)>3000){armed.reset=Date.now();const old=b.textContent;b.textContent=P.group?'Abend für alle beenden? Nochmal tippen':'Laufenden Abend verwerfen? Nochmal tippen';setTimeout(()=>{b.textContent=old},3000);return}
      armed.reset=0;V='app';$('#manage').hidden=true;doAct(s=>{Object.assign(s,{phase:'setup',history:[],current:null,ranking:null,jokerPick:false,viaJoker:false,card:null,mg:null,twist:null,spin:null,stars:null})});return;
    case 'addP':return addRow('players');
    case 'addG':return addRow('games');
    case 'saveList':return saveList();
    case 'addCustom':{const text=$('#cText').value.trim();if(!text)return toast('Bitte einen Text für die Karte eingeben.');const pts=parseInt($('#cPts').value,10)||0,deck=$('#cDeck').value,target=$('#cTarget').value;
      setCfg(c=>{c.custom.push({id:'c_'+uid(),deck,title:deck==='luck'?'Glückskarte':'Pechkarte',text,pts,target})});renderSetup(true);return}
    case 'rMinus':return setRounds(Math.max(1,(+S.setup.rounds||1)-1));
    case 'rPlus':return setRounds(Math.min(Math.max(1,clean(S.setup.games).length),(+S.setup.rounds||0)+1));
    case 'start':return startGame();
    case 'spin':return startSpin(1,6+Math.random()*2);
    case 'spinFor':return startSpin(1,6+Math.random()*2,true);
    case 'useRespin':{const id=spinner().id;if(!doAct(s=>{if(s.items[id]!=='respin'||!s.current||s.ranking)return false;delete s.items[id];s.current=null;s.viaJoker=false}))return;return startSpin(1,6+Math.random()*2,true)}
    case 'jokerCancel':if(!doAct(s=>{if(!s.jokerPick)return false;s.jokerPick=false;s.jokerPicker=null}))return;return startSpin(1,6+Math.random()*2,true);
    case 'played':doAct(s=>{if(!s.current||s.ranking)return false;s.ranking={order:actives(s).map(p=>p.id),tie:actives(s).map(()=>false)}});return;
    case 'cancelRank':doAct(s=>{s.ranking=null});return;
    case 'submit':return submitRound();
    case 'cardOk':{const cid=S.card&&S.card.id;doAct(s=>{if(!s.card||s.card.id!==cid||s.card.need)return false;return applyCard(s,s.card)});return}
    case 'twistOk':doAct(s=>{const tw=s.twist;if(!tw)return false;const Z=lastPlayer(s),e={type:'event',deck:'twist',card:tw.id,title:'Finale Wendung: '+tw.title,text:tw.text,by:Z.id,delta:{}};
      if(tw.id==='lastBonus')e.delta[Z.id]=s.cfg.pts.twist;if(tw.id==='triple')s.mod.finalMult=3;if(tw.id==='lastPicks'){s.jokerPick=true;s.jokerPicker=Z.id}
      s.history.push(e);s.twist=null;s.twistDone=true});return;
    case 'mgStart':{const m=S.mg;if(!m)return;
      if(D.minigames[m.type].digital&&!live){localGame(m);return}
      doAct(s=>{if(!s.mg||s.mg.id!==m.id||s.mg.phase!=='intro')return false;s.mg.phase=s.mg.type==='list'?'pick':'run'});return}
    case 'mgEval':{const mid=S.mg&&S.mg.id;doAct(s=>{if(!s.mg||s.mg.id!==mid||s.mg.phase==='result'||s.mg.phase==='intro')return false;finalizeMg(s)});return}
    case 'mgNext':{const mid=S.mg&&S.mg.id;doAct(s=>{if(!s.mg||s.mg.id!==mid||s.mg.phase!=='result')return false;const src=s.mg.source;s.mg=null;if(src==='auto')nextStep(s)});return}
    case 'starNext':doAct(s=>{if(s.phase!=='stars')return false;const x=s.stars.list[s.stars.idx];if(!x)return false;const delta={};x.winners.forEach(id=>delta[id]=s.cfg.pts.star);
      s.history.push({type:'star',title:x.title,text:`${x.winners.map(id=>nm(id,s)).join(' & ')} – ${x.desc}`,delta});s.stars.idx++},{then:()=>{if(soundHere(true)){drumroll();setTimeout(()=>chime(true),1300)}confetti(50)}});return;
    case 'starDone':doAct(s=>{if(s.phase!=='stars')return false;s.phase='done'});return;
    case 'undo':{if(!S.history.length)return;if(S.phase==='done')boardRemove(eveningSummary().id);
      doAct(s=>{while(s.history.length&&s.history[s.history.length-1].type==='star')s.history.pop();const h=s.history.pop();if(!h)return false;
        if(h.type==='game')s.remaining.push(h.game);if(h.type==='event'&&h.card==='veto'){const g=(h.text.match(/„(.+)“/)||[])[1];if(g&&!s.remaining.includes(g))s.remaining.push(g)}
        Object.assign(s,{current:null,ranking:null,jokerPick:false,jokerPicker:null,viaJoker:false,card:null,mg:null,twist:null,stars:null,phase:'play'});if(h.type==='event'&&h.deck==='twist')s.twistDone=false},{then:()=>{V='app'}});return}
    case 'again':V='app';doAct(s=>{s.phase='setup'});return;
    case 'share':return openShare();
    case 'close':$('#modal').hidden=true;return;
    case 'join':return joinGroup($('#codeIn')?.value);
    case 'newGroup':joinGroup(newCode());if(V!=='tv')V='group';return render();
    case 'leave':return leaveGroup();
    case 'whoChange':whoAsked='';return checkWho(true);
    case 'whoSkip':whoAsked=S.eveningId;$('#whoModal').hidden=true;return;
    case 'tvMode':return applyDevice('tv');
    case 'tvExit':return applyDevice('phone');
    case 'tvTouch':P.device=P.device==='touch'?'tv':'touch';savePrefs();return render();
    case 'tvSoundOn':tvAudioOk=true;aud();keepAwake();return render();
    case 'fullscreen':try{document.fullscreenElement?await document.exitFullscreen():await document.documentElement.requestFullscreen()}catch(x){}return;
    case 'applyAdj':{const delta={};Object.entries(adj).forEach(([k,v])=>{if(v)delta[k]=v});if(!Object.keys(delta).length)return toast('Erst mit − / + Punkte ändern.');adj={};
      doAct(s=>{s.history.push({type:'adj',title:'Schiedsrichter',text:'Punkte korrigiert',delta})});$('#manage').hidden=true;toast('Punkte korrigiert');return}
    case 'addPlayer':{const n=$('#addPlayerIn').value.trim();if(!n)return;if(S.players.some(p=>p.name.toLowerCase()===n.toLowerCase()&&!p.out))return toast('Den Namen gibt es schon.');
      doAct(s=>{const back=s.players.find(p=>p.name.toLowerCase()===n.toLowerCase());if(back){back.out=false;return}const used=s.players.map(p=>AV.findIndex(a=>a[0]===p.sym)),a=AV[freeAv(used)];s.players.push({id:'p'+uid(),name:n,sym:a[0],col:a[1]})});openManage();toast(`${n} spielt mit`);return}
    case 'addGame':{const g=$('#addGameIn').value.trim();if(!g)return;doAct(s=>{if(s.remaining.some(x=>x.toLowerCase()===g.toLowerCase()))return false;s.remaining.push(g);s.rounds=Math.max(s.rounds,0)});openManage();toast(`„${g}“ ist auf dem Rad`);return}
    case 'copyTxt':try{await navigator.clipboard.writeText(shareText());msg('Text kopiert – jetzt in WhatsApp einfügen.')}catch(err){msg('Kopieren nicht möglich – unter „Text anzeigen“ markieren und kopieren.');$('#modal details').open=true}return;
    case 'copyImg':try{await navigator.clipboard.write([new ClipboardItem({'image/png':storyB})]);msg('Bild kopiert.')}catch(err){msg('Bild kopieren klappt hier nicht – bitte speichern.')}return;
    case 'shareNative':try{await navigator.share({files:[storyFile],title:'Game Royale',text:shareText()})}catch(err){if(err&&err.name!=='AbortError')msg('Teilen klappt hier nicht – bitte Bild speichern.')}return;
    case 'dl':if(!storyB)return;
      if(!dlNS){const a=document.createElement('a');a.href=storyURL;a.download=fname();document.body.appendChild(a);a.click();a.remove();msg('Bild gespeichert – jetzt in der Insta-Story einfügen.');return}
      try{await dlNS.save({filename:fname(),data:storyB});msg('Bild gespeichert – jetzt in der Insta-Story einfügen.')}catch(err){msg(err&&err.code==='declined'?'Speichern abgebrochen.':'Speichern geht hier nicht – Bild gedrückt halten bzw. Rechtsklick → „Bild speichern“.')}return;
  }
});

/* Drag & Drop: Platzierung und Spielerreihenfolge */
document.addEventListener('pointerdown',e=>{
  const li=e.target.closest('.rank li');if(li&&!e.target.closest('button')){e.preventDefault();drag=li;li.classList.add('drag');return}
  const g=e.target.closest('.pgrip');if(g){e.preventDefault();pdrag=g.closest('.prow');pdrag.classList.add('drag')}
});
document.addEventListener('pointermove',e=>{
  const el=drag||pdrag;if(!el)return;const ul=el.parentNode,items=[...ul.children];
  for(const it of items){if(it===el)continue;const r=it.getBoundingClientRect();
    if(e.clientY>r.top&&e.clientY<r.bottom){if(items.indexOf(it)<items.indexOf(el))ul.insertBefore(el,it);else ul.insertBefore(el,it.nextSibling);
      if(drag&&S.ranking){const order=[...ul.children].map(l=>l.dataset.id),res=calc(order,S.ranking.tie,gameMult());[...ul.children].forEach((l,i)=>{l.querySelector('.pl').textContent=res[i].rank+'.'})}break}}
});
const endDrag=()=>{
  if(drag){const order=[...drag.parentNode.children].map(l=>l.dataset.id);drag=null;pendingRender=false;doAct(s=>{if(!s.ranking)return false;s.ranking.order=order.filter(id=>s.ranking.order.includes(id))});return}
  if(pdrag){const idx=[...pdrag.parentNode.children].map(r=>+r.dataset.i);pdrag=null;pendingRender=false;
    S.setup.players=idx.map(i=>S.setup.players[i]);S.setup.av=idx.map(i=>S.setup.av[i]);renderSetup(true);commitSetupSoon()}
};
document.addEventListener('pointerup',endDrag);document.addEventListener('pointercancel',endDrag);

const ro=new ResizeObserver(()=>{if(!S)return;if(V==='home')drawHome();else if(!anim)drawCurrent()});ro.observe($('#wrap'));ro.observe($('#homeWrap'));
addEventListener('resize',()=>{if(S&&V==='tv'&&!anim)drawCurrent()});
document.fonts?.ready.then(()=>{if(!S)return;if(V==='home')drawHome();else drawCurrent()});

/* ---------- Start ---------- */
async function boot(){
  P={...P,...(store.get(PKEY)||{})};P.me=P.me||{};if(!P.dev)P.dev=uid();savePrefs();
  S=normalize(store.get(KEY));dispRot=S.rot;
  const q=new URLSearchParams(location.search);
  if(q.has('tv')){V='tv';if(P.device==='phone'||!P.device){P.device='tv';savePrefs()}}else if(P.device&&P.device!=='phone')V='tv';
  if(q.get('g')){P.group=q.get('g').toUpperCase().replace(/[^A-Z0-9]/g,'');savePrefs();if(V!=='tv')V='app'}
  if(q.has('g'))history.replaceState(null,'',V==='tv'?'/?tv':'/');
  render();
  if(!P.seenIntro&&V!=='tv'){introStep=0;showIntro()}
  srv=await detectServer();if(P.group&&srv)connect();render();
  if('serviceWorker' in navigator&&!window.claude&&window.isSecureContext)navigator.serviceWorker.register('sw.js').catch(()=>{});
}
Promise.resolve(window.claude?.use?.('downloads')).then(ns=>{dlNS=ns||null}).catch(()=>{});
boot();
}
