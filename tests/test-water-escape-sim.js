// WATER_ESCAPE_SIM_V1: voxel physics sim + strategy executor mirroring bot.js escapeWater.
// Physics approximations (vanilla): sprint swim 2.2m/s, jump climb bank<=1.05 above feet at surface,
// oxygen 15s submerged then damage, underwater dig x5 (floating extra), pillar place+climb.
const DT=0.1
function makeWorld(fill){const m=new Map();const key=(x,y,z)=>x+','+y+','+z;
 return{get(x,y,z){return m.get(key(x,y,z))||fill(x,y,z)},set(x,y,z,v){m.set(key(x,y,z),v)}}}
const SOLID=b=>b&&b!=='air'&&b!=='water'
function runScenario(sc,opts={}){
 const W=sc.world; let p={...sc.start}; let vy=0,o2=sc.oxygen??15,hp=20,t=0,log=[];
 const mats=sc.mats??16, hasPick=sc.pick??true; let matLeft=mats;
 const blockAt=(x,y,z)=>W.get(Math.floor(x),Math.floor(y),Math.floor(z));
 const inWater=()=>blockAt(p.x,p.y+0.2,p.z)==='water'||blockAt(p.x,p.y+1.0,p.z)==='water';
 const eyeWater=()=>blockAt(p.x,p.y+1.62,p.z)==='water';
 const onGround=()=>SOLID(blockAt(p.x,p.y-0.1,p.z));
 const surfaceY=()=>{let y=Math.floor(p.y);while(blockAt(p.x,y,p.z)==='water')y++;return y}; // top water block+1
 function tick(move,jump){
  t+=DT; if(eyeWater()){o2-=DT; if(o2<0){hp-=2*DT*2;}} else o2=Math.min(15,o2+DT*5);
  const iw=inWater();
  if(iw){ // buoyancy: float so eye near surface when jump, else slow sink
    const sy=surfaceY(); const targetY=sy-1.0; // feet when floating (eye above)
    vy+= ((jump?2.2:(move?Math.max(-0.6,Math.min(1.2,(targetY-p.y)*2)):-0.6))-vy)*0.3; p.y+=vy*DT;
    if(jump&&p.y>targetY+0.4)p.y=targetY+0.4; // bobbing cap: feet max ~0.55 above float line
    if(!jump&&p.y<targetY-2)p.y+=0; 
  } else { vy-=22*DT; if(jump&&onGround())vy=8.5; p.y+=vy*DT;
    const gy=Math.floor(p.y-0.1)+1; if(SOLID(blockAt(p.x,p.y-0.1,p.z))&&vy<=0){p.y=gy;vy=0} }
  if(move){const sp=iw?2.2:4.3; const nx=p.x+move.x*sp*DT,nz=p.z+move.z*sp*DT;
    // collision: solid at feet/head in next cell
    const cellSolid=(x,z)=>{let top=0;for(const dy of[0.2,1.0,1.7])if(SOLID(blockAt(x,p.y+dy,z)))top=Math.max(top,Math.floor(p.y+dy)+1);return top};
    const top=cellSolid(nx,nz);
    if(!top){p.x=nx;p.z=nz}
    else if(jump&&top-p.y<=1.25&&iw){p.y=top;p.x=nx;p.z=nz;vy=0;log.push(`climb@${t.toFixed(1)}`)} // swim-jump onto 1-block bank
    else if(jump&&top-p.y<=1.25&&!iw){p.y=top;p.x=nx;p.z=nz}
    // else blocked, slide: try axis-separated
    else { if(!cellSolid(nx,p.z))p.x=nx; else if(!cellSolid(p.x,nz))p.z=nz; }
  }
  if(p.y<sc.floorY-2)p.y=sc.floorY-2;
 }
 const dry=()=>!inWater()&&onGround();
 function swimTo(tx,tz,secs,jump=true){const d0=Math.hypot(tx-p.x,tz-p.z);let last={...p},lt=t;
  while(t< (swimTo.deadline||1e9)&&secs>0&&hp>0){secs-=DT;const dx=tx-p.x,dz=tz-p.z,l=Math.hypot(dx,dz)||1;
   tick({x:dx/l,z:dz/l},jump&&!SOLID(blockAt(p.x,p.y+2.2,p.z))); if(dry())break;
   if(t-lt>=2){if(Math.hypot(p.x-last.x,p.z-last.z)<0.6)break;last={...p};lt=t}}
  return d0-Math.hypot(tx-p.x,tz-p.z)}
 function surface(secs=3){while(secs>0&&eyeWater()&&hp>0){secs-=DT;tick(null,true)}return !eyeWater()}
 // --- land scan: NEW algorithm (surface-relative, step1 near) vs OLD (feet+-3, step2)
 function findLands(old){
  const out=[];const baseY=old?Math.floor(p.y):surfaceY();
  for(let r=0;r<=32;r+=old?2:1){for(let dx=-r;dx<=r;dx+=old?2:1)for(let dz=-r;dz<=r;dz+=old?2:1){
    if(Math.max(Math.abs(dx),Math.abs(dz))!==r)continue;
    const x=Math.floor(p.x)+dx,z=Math.floor(p.z)+dz;
    for(let dy=3;dy>=-4;dy--){const y=baseY+dy;const b=W.get(x,y,z);
      if(SOLID(b)&&!SOLID(W.get(x,y+1,z))&&W.get(x,y+1,z)!=='water'&&!SOLID(W.get(x,y+2,z))){out.push({x:x+0.5,y:y+1,z:z+0.5,top:y+1});break}}}
   if(out.length>=8)break}
  const sy=surfaceY();
  return out.sort((a,b)=>(Math.hypot(a.x-p.x,a.z-p.z)+Math.max(0,a.top-(sy+1))*4)-(Math.hypot(b.x-p.x,b.z-p.z)+Math.max(0,b.top-(sy+1))*4)).slice(0,8)}
 function digTime(b){const base={dirt:0.75,grass_block:0.9,sand:0.75,gravel:0.9,stone:hasPick?1.5:7.5,cobblestone:hasPick?2:10}[b]??2;
  return inWater()?base*(onGround()?5:25):base}
 function digBlock(x,y,z){const b=W.get(x,y,z);if(!SOLID(b))return false;const dt2=digTime(b);
  if(eyeWater()&&dt2>Math.max(3,(o2-3))) {log.push('dig-o2-ban');return false}
  let e=0;while(e<dt2&&hp>0){e+=DT;tick(null,true)} W.set(x,y,z,'air');log.push(`dig ${b}@${t.toFixed(1)}`);return true}
 function digShoreStep(land){const dx=Math.sign(Math.round(land.x-p.x)),dz=Math.sign(Math.round(land.z-p.z));
  for(const dy of[2,1,0]){const x=Math.floor(p.x)+dx,y=Math.floor(p.y)+dy,z=Math.floor(p.z)+dz;const b=W.get(x,y,z);
   if(['dirt','grass_block','sand','gravel','clay','sandstone'].includes(b)||(hasPick&&['stone','cobblestone'].includes(b))){if(o2<4)return false;return digBlock(x,y,z)}}
  return false}
 function pillar(){if(matLeft<2)return false;surface(2);
  for(let i=0;i<4&&matLeft>0;i++){const x=Math.floor(p.x),z=Math.floor(p.z);const y=Math.floor(p.y);
   // place beside at feet level then climb
   let placed=false;
   for(const[dx,dz]of[[1,0],[-1,0],[0,1],[0,-1]]){const tx=x+dx,tz=z+dz;
     if(!SOLID(W.get(tx,y,tz))&&!SOLID(W.get(tx,y+1,tz))){W.set(tx,y,tz,'cobblestone');matLeft--;placed=true;
       swimTo(tx+0.5,tz+0.5,2.5);break}}
   if(dry())return true; if(!placed)break}
  return dry()}
 function pillarSelf(){if(matLeft<4)return false;let placed=0;
  for(let i=0;i<16&&matLeft>0&&hp>0;i++){let w=0;while(p.y<surfaceY()-1.05&&w<30){tick(null,true);w++}const x=Math.floor(p.x),z=Math.floor(p.z),y=Math.floor(p.y);
   if(SOLID(W.get(x,y+2,z))){if(!digBlock(x,y+2,z))break}
   W.set(x,y,z,'cobblestone');matLeft--;placed++;p.y=y+1;vy=0;tick(null,false);
   if(dry()&&p.y>sc.start.y+1)return true}
  return dry()}
 function digStair(){ // dig toward nearest wall soft-first, step up
  for(let step=0;step<10&&hp>0;step++){if(dry())return true;
   let best=null;
   for(const[dx,dz]of[[1,0],[-1,0],[0,1],[0,-1]]){const x=Math.floor(p.x)+dx,z=Math.floor(p.z)+dz;
     const head=W.get(x,Math.floor(p.y)+1,z),above=W.get(x,Math.floor(p.y)+2,z);
     if(SOLID(head)&&head!=='bedrock'){const score=(['dirt','grass_block','sand','gravel'].includes(head)?0:10)+(SOLID(above)?5:0);
       if(!best||score<best.score)best={dx,dz,score}}}
   if(!best)return false;const{dx,dz}=best;const x=Math.floor(p.x)+dx,z=Math.floor(p.z)+dz;
   const above=W.get(x,Math.floor(p.y)+2,z),head=W.get(x,Math.floor(p.y)+1,z);
   if(SOLID(above)&&!digBlock(x,Math.floor(p.y)+2,z))return false;
   if(SOLID(head)&&!digBlock(x,Math.floor(p.y)+1,z))return false;
   swimTo(x+0.5,z+0.5,2); if(o2<3)surface(2)}
  return dry()}
 function openWater(){ // scan clear column (air above water) within 12, surface-relative
  const sy=surfaceY();let best=null;
  for(let dx=-12;dx<=12;dx++)for(let dz=-12;dz<=12;dz++){const x=Math.floor(p.x)+dx,z=Math.floor(p.z)+dz;
   if(W.get(x,sy,z)==='air'&&W.get(x,sy+1,z)==='air'&&W.get(x,sy-1,z)==='water'){
     const d=Math.hypot(dx,dz);if(!best||d<best.d)best={x:x+0.5,z:z+0.5,d}}}
  if(!best)return false;const ceil=SOLID(blockAt(p.x,p.y+2,p.z));swimTo(best.x,best.z,Math.max(4,best.d/1.8),!ceil);return surface(2)}
 // --- executor: NEW order
 const old=opts.old;
 const tried=new Set();let fails=0;
 const budget=sc.budget??180;
 while(t<budget&&hp>0&&!dry()){
  if(SOLID(blockAt(p.x,p.y+2.2,p.z))&&eyeWater()){openWater();if(dry())break}
  if(eyeWater()||o2<11){ // overhead blocked?
    if(SOLID(blockAt(p.x,p.y+2,p.z))){ const hb=blockAt(p.x,p.y+2,p.z); if(digTime(hb)>4){for(let k=0;k<3&&SOLID(blockAt(p.x,p.y+2,p.z));k++)openWater()} else if(!digBlock(Math.floor(p.x),Math.floor(p.y)+2,Math.floor(p.z))) openWater(); }
    surface(3); if(eyeWater())openWater(); }
  if(dry())break;
  const lands=findLands(old).filter(l=>!tried.has(l.x+','+l.y+','+l.z));
  const sy=surfaceY();
  const climbable=lands.filter(l=>l.top<=sy+1);
  let progressed=false;
  const hostile=sc.hostile; // {x,z} on shore: avoid lands within 6
  const pool=(old?lands:(climbable.length?climbable:lands)).filter(l=>!hostile||Math.hypot(l.x-hostile.x,l.z-hostile.z)>6||old);
  if(process.env.DEBUG)console.log('round t',t.toFixed(1),'pos',p,'o2',o2.toFixed(1),'lands',lands.length,'pool',pool.map(l=>[l.x,l.y,l.z]));
  for(const land of pool.slice(0,3)){
    const prog=swimTo(land.x,land.z,o2<4?2.5:5);
    if(dry()){progressed=true;break}
    if(prog>1.2){progressed=true;break}
    tried.add(land.x+','+land.y+','+land.z);
    if(prog<=0.5){ if(matLeft>=1&&pillar()){progressed=true;break} for(let k=0;k<4;k++){if(!digShoreStep(land))break;const p2=swimTo(land.x,land.z,4);if(dry()||p2>0.5){progressed=true;break}surface(2)}if(progressed)break;
      if(o2<5){surface(2.5);break} }
    if(eyeWater()){openWater();if(!eyeWater()){progressed=true;break}}
    surface(2);
  }
  if(dry())break;
  if(!progressed){fails++;
    if(hostile&&!pool.length&&lands.length){const dirz=p.z>=hostile.z?1:-1;swimTo(p.x+2,p.z+dirz*10,5);surface(2);continue}
    if(matLeft>=2&&pillarSelf())break;
    if(dry())break;
    if(o2>6&&digStair())break;
    if(dry())break;
    if(pillar())break;
    if(dry())break;
    // directional swim rotate
    const dirs=[[1,0],[-1,0],[0,1],[0,-1],[1,1],[-1,1],[1,-1],[-1,-1]];
    const[dx,dz]=dirs[fails%8]; swimTo(p.x+dx*12,p.z+dz*12,4); surface(2);
  }
 }
 return{ok:dry()&&hp>0,t:+t.toFixed(1),hp:+hp.toFixed(1),o2:+o2.toFixed(1),pos:[+p.x.toFixed(1),+p.y.toFixed(1),+p.z.toFixed(1)],log:log.slice(0,12)}
}
// scenario builders: water surface top y=63 (water blocks y<=62), shore top varies
function shoreWorld(shoreTop,shoreX=6,soft='grass_block'){return makeWorld((x,y,z)=>{
 if(x>=shoreX)return y<shoreTop?(y===shoreTop-1?soft:'dirt'):'air';
 return y<=62?'water':(y<58?'stone':'air')})}
const SCB=[
 {name:'陡岸1格',world:()=>shoreWorld(63),start:{x:0.5,y:60,z:0.5},floorY:58},
 {name:'陡岸2格軟土',world:()=>shoreWorld(64),start:{x:0.5,y:60,z:0.5},floorY:58},
 {name:'崖下水柱(頭頂懸崖+遠低岸)',world:()=>makeWorld((x,y,z)=>{
   if(x>=14)return y<63?'grass_block':'air';
   if(x>=-2&&x<=8&&y>=64)return'stone'; // overhang
   return y<=62?'water':'air'}),start:{x:0.5,y:59,z:0.5},floorY:55},
 {name:'淺水溝1格深',world:()=>makeWorld((x,y,z)=>{ if(Math.abs(x)<=1)return y===62?'water':(y<62?'dirt':'air');
   return y<63?'grass_block':'air'}),start:{x:0.5,y:62,z:0.5},floorY:61},
 {name:'深水橫游20格',world:()=>shoreWorld(63,20),start:{x:0.5,y:58,z:0.5},floorY:50},
 {name:'夜間水岸(上岸即封洞另驗)',world:()=>shoreWorld(63),start:{x:0.5,y:60,z:0.5},floorY:58},
 {name:'敵對在岸邊',world:()=>makeWorld((x,y,z)=>{ if(x>=6&&z>=-3)return y<63?'grass_block':'air';
   if(x>=6&&z<-3)return y<63?'grass_block':'air'; return y<=62?'water':'air'}),
   start:{x:0.5,y:60,z:0.5},floorY:58,hostile:{x:7,z:0}},
 {name:'低氧深水',world:()=>shoreWorld(63,10),start:{x:0.5,y:57,z:0.5},floorY:50,oxygen:6},
 {name:'封閉水坑無岸',world:()=>makeWorld((x,y,z)=>{ if(Math.abs(x)<=2&&Math.abs(z)<=2)return y<=62?'water':'air';
   return y<66?'dirt':'air'}),start:{x:0.5,y:60,z:0.5},floorY:58},
 {name:'空背包陡岸2格',world:()=>shoreWorld(64),start:{x:0.5,y:60,z:0.5},floorY:58,mats:0,pick:false},
]
let _fail=0
for(const mode of['new']){
 console.log('===',mode,'===');
 for(const b of SCB){ const sc={...b,world:b.world()}; const r=runScenario(sc,{old:mode==='old'}); console.log(sc.name, r.ok?'OK':'FAIL', r.t+'s hp'+r.hp, r.pos.join(','), r.log.join(' ')); if(!r.ok)_fail++}}

// randomized variants
let seed=42; const rnd=()=>{seed=(seed*1103515245+12345)%2147483648;return seed/2147483648}
let ok=0,n=200,times=[],fails=[]
for(let i=0;i<n;i++){const dist=4+Math.floor(rnd()*20),top=63+Math.floor(rnd()*3),mats=rnd()<0.5?0:16,o2=5+rnd()*10,depth=57+rnd()*5;
 const sc={name:'rand',world:shoreWorld(top,dist,rnd()<0.5?'grass_block':'stone'),start:{x:0.5,y:depth,z:0.5},floorY:50,mats,pick:rnd()<0.7,oxygen:o2};
 const r=runScenario(sc,{}); if(r.ok){ok++;times.push(r.t)}else fails.push({dist,top,mats,o2:+o2.toFixed(1),depth:+depth.toFixed(1),t:r.t,hp:r.hp})}
times.sort((a,b)=>a-b)
console.log('RAND new',ok+'/'+n,'median',times[Math.floor(times.length/2)]+'s','p90',times[Math.floor(times.length*0.9)]+'s','fails',JSON.stringify(fails.slice(0,10)))

if(_fail||ok<190){console.error('WATER_SIM FAIL scenarios',_fail,'rand',ok);process.exit(1)}
console.log('test-water-escape-sim PASS')
