(() => {
'use strict';

const TILE=32, WIDTH=24*TILE, TOP_ROW=20, FLOOR_ROW=29;
const ORIGIN=(TOP_ROW+10)*TILE, LEFT=TILE, FLOOR=(FLOOR_ROW-TOP_ROW)*TILE;
const FRAME=.058, MAX_HP=12, PLAYER_HP=5, IRON_SPEED=16;
// Canvas正男の通常地上入力と惰性は1フレームで速度を1.5pxと0.5pxずつ変える。
const GROUND_ACCEL=1.5/(FRAME*FRAME), GROUND_DRAG=.5/(FRAME*FRAME);
const AIR_ACCEL=GROUND_ACCEL*.5;
const GRAVITY=875, FLIGHT_HP=3, DISSOLVE_TIME=1.30;
const STOMP_LIMIT=3, TELEPORT_HEIGHT=5*TILE;
const COUNTER_SHOTS=6, COUNTER_INTERVAL=.16, FRAGMENT_COUNT=12;
const HEAL_WINDUP=1.2, HEAL_AMOUNT=4;
const BUTTERFLY_ASCENT=.58, BUTTERFLY_ATTACK=2.26, BUTTERFLY_DESCENT=.69;
const BUTTERFLY_COUNT=72, BUTTERFLY_PREVIEW=.25, BUTTERFLY_FADE=.48;
const CLOSE_IRON_RANGE=2*TILE, CLOSE_IRON_LIMIT=3;
const STAR_RADIUS=TILE, BEAM_HALF_WIDTH=1.5*TILE, STAR_TRAVEL=.83, STAR_GRAVITY=430;
const VICTORY_BLINK=.76;
const lateMoves=new Set(['flight','heal','ceilingFlame']);
const ease=t=>t*t*(3-2*t);
const moves={
  shot: {name:'直線弾', wind:.20, recovery:.32, min:44, max:225, color:'#d9adff'},
  fan: {name:'三方向弾', wind:.32, recovery:.44, min:60, max:240, color:'#c989ff'},
  jumpShot: {name:'ジャンプ射撃', wind:.22, recovery:.51, min:40, max:200, color:'#e2b9ff'},
  dash: {name:'踏み込み斬り', wind:.33, recovery:.44, min:32, max:120, color:'#df9bff'},
  wave: {name:'床走りの闇炎', wind:.35, recovery:.48, min:55, max:235, color:'#bd64ff'},
  bomb: {name:'山なり爆弾', wind:.33, recovery:.53, min:70, max:235, color:'#c87cff'},
  counter: {name:'引き撃ち', wind:.30, recovery:.41, min:20, max:110, color:'#e2b1ff'},
  dive: {name:'飛び込みキック', wind:.27, recovery:.57, min:38, max:135, color:'#d591ff'},
  eruption: {name:'暗黒の火柱', wind:.55, recovery:.74, min:45, max:245, color:'#d694ff'},
  spiral: {name:'渦巻く闇弾', wind:.49, recovery:.86, min:55, max:215, color:'#edbaff'},
  flight: {name:'闇翼の流星', wind:.38, recovery:BUTTERFLY_ASCENT+BUTTERFLY_ATTACK+BUTTERFLY_DESCENT, min:0, max:WIDTH, color:'#ebb2ff'},
  heal: {name:'闇の再生',wind:HEAL_WINDUP,recovery:.38,min:0,max:180,color:'#c48bff'},
  ceilingFlame: {name:'逆巻く暗黒の火柱',wind:.62,recovery:1.20,min:38,max:WIDTH,color:'#ecbaff'},
  stompCounter: {name:'転移・闇弾連射',wind:.20,recovery:1.12,color:'#e9adff'}
};

const sheet=new Image();
sheet.src='assets/rival.webp';
const scores=document.querySelector('#scores');
const scoreValue=document.querySelector('#score-value');
const highValue=document.querySelector('#high-value');
let engine, api, invisible, ctx, duel;
const clamp=(n,min,max)=>Math.max(min,Math.min(max,n));
const approach=(n,target,step)=>n+clamp(target-n,-step,step);

function begin(){
  duel={
    boss:{x:410,y:FLOOR,vx:0,vy:0,dir:-1,hp:MAX_HP,inv:0,ground:true,travel:0,stride:0},
    player:null, action:null, lastMove:null, deck:[], time:0,
    cooldown:.8, dodgeCooldown:.7, planTime:0, goal:0,
    shots:[], effects:[], rings:[], pillars:[], impactBeams:[], stompCount:0, closeIronHits:0, escapeJump:false, result:null, defeatAt:null, winAt:null, victorySent:false, finishedWings:null, flightUnlocked:false
  };
}
function burst(x,y,color,count=10){
  for(let i=0;i<count;i++){
    const angle=i*Math.PI*2/count;
    const speed=38+Math.random()*100;
    duel.effects.push({x,y,vx:Math.cos(angle)*speed,vy:Math.sin(angle)*speed,color,life:.24+Math.random()*.20});
  }
}
function hitPlayer(x, stompRecoil=false){
  const p=duel.player;
  if(duel.result||(p.inv>0&&!stompRecoil))return;
  p.hp=Math.max(0,p.hp-1);
  p.inv=.92;
  api.setMyHP(p.hp);
  burst(p.x,p.y-15,'#bc70ff',12);
  if(p.hp===0){
    startDissolve();
    api.setMyMiss(2);
  }else{
    api.setMyVX((Math.sign(p.x-x)||1)*(stompRecoil?225:100));
    api.setMyVY(stompRecoil?-285:-100);
  }
}
function startDissolve(){
  if(duel.result)return;
  duel.result='lose';
  duel.defeatAt=duel.time;
  finishBossAction();
}
function finishBossAction(){
  if(duel.action?.wings){
    duel.finishedWings={time:duel.action.wingTime,x:duel.boss.x,y:duel.boss.y};
  }
  duel.action=null;
}
function hasReleasedAttacks(){
  return duel.shots.length>0||duel.pillars.length>0||
    duel.impactBeams.length>0||duel.finishedWings!==null;
}
function jump(b){
  if(!b.ground)return;
  // 通常の立ちジャンプと、助走をつけたときの高さを使い分ける。
  const height=Math.abs(b.vx)>=95?110:52;
  b.vy=-Math.sqrt(2*GRAVITY*height);
}
function hitBoss(x,y,stomp=false){
  const b=duel.boss;
  if(duel.result||b.inv>0)return false;
  b.hp--;
  if(stomp)duel.stompCount++;
  if(b.hp>0)api.setBossHP(b.hp);
  b.inv=.40;
  burst(x,y,'#ecd0ff',15);
  if(b.hp===FLIGHT_HP){
    duel.deck=[];
    duel.flightUnlocked=true;
    burst(b.x,b.y-17,'#960fff',22);
  }
  if(b.hp===0){
    duel.result='win';
    duel.winAt=duel.time;
    finishBossAction();
  }
  else if(stomp&&duel.stompCount>=STOMP_LIMIT)startStompCounter();
  return true;
}
function pulseRing(x,y,radius,color,life=.40){
  duel.rings.push({x,y,radius,color,age:0,life});
}
function startStompCounter(){
  const {boss:b,player:p}=duel;
  duel.stompCount=0;
  burst(b.x,b.y-16,'#af50ff',28);
  pulseRing(b.x,b.y-16,51,'#a934ff');
  b.y=Math.max(TILE+32,b.y-TELEPORT_HEIGHT);
  b.vx=0;
  b.vy=0;
  b.ground=false;
  b.dir=Math.sign(p.x-b.x)||b.dir;
  duel.action={key:'stompCounter',t:0,used:false,dir:b.dir,target:p.x,emitted:0};
  burst(b.x,b.y-16,'#e5b1ff',22);
  pulseRing(b.x,b.y-16,43,'#e3adff');
}
function prepareIronShots(){
  const mp=engine.mp;
  api.setFireRange(4);
  if(mp.jmSet.duelIron)return;
  const original=mp.jmSet;
  mp.jmSet=function(x,y,kind){
    if(duel?.result)return;
    const slot=this.co_jm.slice(0,2).find(shot=>shot.c<=0);
    original.call(this,x,y,kind);
    if(slot&&(slot.c===101||slot.c===106))slot.vx=Math.sign(slot.vx)*IRON_SPEED;
  };
  mp.jmSet.duelIron=true;
}
function playerIronShots(){
  return engine.mp.co_jm.filter(shot=>shot.c===101||shot.c===106);
}
function checkPlayerAttacks(){
  const {boss:b,player:p}=duel;
  if(p.y>=FLOOR&&p.vy>=0)duel.stompCount=0;
  if(Math.abs(p.x-b.x)>CLOSE_IRON_RANGE+TILE)duel.closeIronHits=0;
  for(const shot of playerIronShots()){
    const x=shot.x+15-LEFT, y=shot.y+15-ORIGIN;
    const from=x-shot.vx;
    if(Math.min(x,from)-5>b.x+12||Math.max(x,from)+5<b.x-12||y+5<b.y-28||y-5>b.y)continue;
    if(duel.action?.key==='heal'&&!duel.action.used){
      duel.action=null;
      duel.cooldown=.65;
      b.inv=0;
      burst(b.x,b.y-18,'#d18aff',27);
      pulseRing(b.x,b.y-15,42,'#d592ff',.32);
    }
    if(hitBoss(x,y)&&!duel.result){
      if(Math.abs(p.x-b.x)<=CLOSE_IRON_RANGE&&Math.abs(p.y-b.y)<40){
        duel.closeIronHits++;
        if(duel.closeIronHits>=CLOSE_IRON_LIMIT){
          duel.closeIronHits=0;
          duel.escapeJump=true;
        }
      }else duel.closeIronHits=0;
    }
    shot.c=0;
    engine.mp.jm_kazu=Math.max(0,engine.mp.jm_kazu-1);
  }
  if(p.vy>0&&p.previousY<=b.y-25&&p.y>=b.y-25&&p.y<b.y-4&&Math.abs(p.x-b.x)<22){
    const stompY=b.y;
    if(duel.action?.key==='heal'&&!duel.action.used){
      hitPlayer(b.x,true);
      if(duel.result)return;
    }else{
      hitBoss(p.x,stompY-26,true);
      api.setMyVY(-210);
    }
    p.y=stompY-27;
    api.setMyYReal(p.y+ORIGIN-32);
  }
}
function queueMove(distance){
  const {boss:b,player:p}=duel;
  if(duel.flightUnlocked){
    duel.flightUnlocked=false;
    duel.action={key:'flight',t:0,used:false,dir:Math.sign(p.x-b.x)||b.dir,target:p.x};
    duel.lastMove='flight';
    return;
  }
  if(!duel.deck.length){
    duel.deck=Object.keys(moves).filter(key=>key!=='stompCounter'&&(!lateMoves.has(key)||b.hp<=FLIGHT_HP));
    for(let i=duel.deck.length-1;i>0;i--){
      const j=Math.floor(Math.random()*(i+1));
      [duel.deck[i],duel.deck[j]]=[duel.deck[j],duel.deck[i]];
    }
  }
  const index=duel.deck.findIndex(key=>(duel.deck.length===1||key!==duel.lastMove)&&distance>=moves[key].min&&distance<=moves[key].max);
  if(index<0){
    const upcoming=moves[duel.deck.find(key=>key!==duel.lastMove)??duel.deck[0]];
    const direction=Math.sign(p.x-b.x)||b.dir;
    duel.goal=distance<upcoming.min?-direction*105:direction*150;
    return;
  }
  const [key]=duel.deck.splice(index,1);
  duel.action={key,t:0,used:false,dir:Math.sign(p.x-b.x)||b.dir,target:p.x};
  duel.lastMove=key;
}
function shoot(kind,x,y,vx,vy=0){
  const radius={iron:5,ember:5,wave:9,bomb:8,orb:8,meteor:10,abyssStar:STAR_RADIUS,stompOrb:9,fragment:5}[kind];
  duel.shots.push({kind,x,y,vx,vy,radius,life:2.5});
}
function runMove(dt){
  const {action:a,boss:b,player:p}=duel;
  const move=moves[a.key];
  a.t+=dt;
  const elapsed=a.t-move.wind;
  const direction=a.dir;
  let targetVx=0;
  if(elapsed<0){
    if(a.key==='counter')targetVx=-direction*190;
    if(a.key==='dive')jump(b);
    if(a.key==='jumpShot'&&a.t>=move.wind*.44)jump(b);
  }else if(!a.used){
    a.used=true;
    switch(a.key){
      case 'shot': shoot('iron',b.x+direction*15,b.y-16,direction*180); break;
      case 'fan':
        for(const vy of [-105,-44,15])shoot('ember',b.x+direction*15,b.y-16,direction*160,vy);
        break;
      case 'jumpShot': {
        jump(b);
        const dx=p.x-b.x;
        const dy=p.y-b.y+8;
        const length=Math.max(1,Math.hypot(dx,dy));
        shoot('iron',b.x+direction*15,b.y-24,dx/length*205,dy/length*205);
        break;
      }
      case 'wave': shoot('wave',b.x+direction*15,FLOOR-8,direction*210); break;
      case 'bomb': shoot('bomb',b.x+direction*15,b.y-22,clamp((a.target-b.x)/.82,-245,245),-250); break;
      case 'counter': {
        const towards=Math.sign(p.x-b.x)||direction;
        b.dir=towards;
        shoot('iron',b.x+towards*15,b.y-15,towards*205);
        break;
      }
      case 'dive': b.vy=330; break;
      case 'eruption':
        for(const [i,dx] of [-74,0,74].entries()){
          duel.pillars.push({x:clamp(a.target+dx,24,WIDTH-24),age:0,delay:.38+i*.12});
        }
        break;
      case 'spiral':
        burst(b.x,b.y-18,'#b752ff',25);
        a.emitted=0;
        break;
      case 'heal':
        b.hp=Math.min(MAX_HP,b.hp+HEAL_AMOUNT);
        api.setBossHP(b.hp);
        duel.deck=[];
        duel.flightUnlocked=false;
        for(const [i,y] of [b.y-5,b.y-28,b.y-52,b.y-77].entries()){
          burst(b.x,y,i%2?'#f2fdff':'#80e7ff',25);
          pulseRing(b.x,y,108+i*12,i%2?'#d1f7ff':'#7ae7ff',.78+i*.08);
        }
        break;
      case 'ceilingFlame':
        for(const [i,dx] of [-74,0,74].entries()){
          const x=clamp(a.target,98,WIDTH-98)+dx;
          duel.pillars.push({x,age:0,delay:.46+i*.14,height:192,ceiling:true});
        }
        break;
    }
  }
  if(a.key==='stompCounter'){
    while(a.emitted<COUNTER_SHOTS&&elapsed>=a.emitted*COUNTER_INTERVAL){
      const y=b.y-14;
      b.dir=Math.sign(p.x-b.x)||b.dir;
      const x=b.x+b.dir*11;
      const dx=p.x-x,dy=p.y-14-y;
      const length=Math.max(1,Math.hypot(dx,dy));
      shoot('stompOrb',x,y,dx/length*255,dy/length*255);
      pulseRing(x,y,18,'#dc9aff',.22);
      burst(x,y,'#a547ff',9);
      a.emitted++;
    }
  }
  if(a.used&&a.key==='spiral'){
    while(a.emitted<12&&elapsed>=a.emitted*.055){
      const angle=(a.emitted%6)*Math.PI/3+.32*Math.floor(a.emitted/6);
      shoot('orb',b.x,b.y-23,Math.cos(angle)*151,Math.sin(angle)*151);
      a.emitted++;
    }
  }
  if(a.key==='heal'){
    b.vx=0;
    b.y=FLOOR;
    b.vy=0;
  }
  if(a.used&&a.key==='flight'){
    const lift=ease(clamp(elapsed/BUTTERFLY_ASCENT,0,1));
    const descentTime=elapsed-BUTTERFLY_ASCENT-BUTTERFLY_ATTACK;
    const descent=ease(clamp(descentTime/BUTTERFLY_DESCENT,0,1));
    b.y=FLOOR-131*(lift-descent);
    b.vy=0;
    if(elapsed>=BUTTERFLY_ASCENT&&descentTime<0){
      const wingTime=elapsed-BUTTERFLY_ASCENT;
      if(a.strikes===undefined)a.strikes=0;
      const strikeTimes=[.14,.73,1.32,1.91];
      while(a.strikes<strikeTimes.length&&wingTime>=strikeTimes[a.strikes]){
        const x=b.x,y=b.y-20;
        const destination=clamp(p.x,16,WIDTH-16);
        const vx=(destination-x)/STAR_TRAVEL;
        const vy=(FLOOR-STAR_RADIUS-y)/STAR_TRAVEL-STAR_GRAVITY*STAR_TRAVEL/2;
        shoot('abyssStar',x,y,vx,vy);
        pulseRing(x,y,59,'#e691ff',.28);
        a.strikes++;
      }
      if(!a.wings)pulseRing(b.x,b.y-16,66,'#ce7eff',.48);
      a.wingTime=wingTime;
      const formation=butterflyShape(b.x,b.y,wingTime);
      a.wingOpacity=formation.wingOpacity;
      a.wings=formation.wings;
      if(wingTime>=BUTTERFLY_PREVIEW&&a.wingOpacity>.30){
        for(const orb of a.wings){
          if(orb.y>=TILE&&orb.y<=FLOOR&&hurtBox(orb.x,orb.y,7))hitPlayer(orb.x);
        }
      }
    }else{
      a.wings=null;
    }
  }
  if(elapsed>=0&&a.key==='dash'&&elapsed<.24)targetVx=direction*315;
  if(a.key==='dive'&&(!b.ground||elapsed<0))targetVx=direction*162;
  if(a.key==='jumpShot'&&elapsed>=0&&!b.ground)targetVx=direction*105;
  const attackAccel=targetVx===0?GROUND_DRAG:900;
  b.vx=approach(b.vx,targetVx,attackAccel*dt);
  if(elapsed>=move.recovery&&(a.key!=='dive'||b.ground)){
    duel.action=null;
    duel.cooldown=.43+Math.random()*.35;
  }
}
function butterflyShape(x,y,time){
  const grow=clamp((time-BUTTERFLY_PREVIEW)/(BUTTERFLY_ATTACK-BUTTERFLY_PREVIEW),0,1);
  const expansion=20+118*ease(grow);
  const wingOpacity=clamp((BUTTERFLY_ATTACK-time)/BUTTERFLY_FADE,0,1);
  const wings=Array.from({length:BUTTERFLY_COUNT},(_,i)=>{
    const t=i*Math.PI*2/BUTTERFLY_COUNT+time*.55;
    const r=Math.exp(Math.cos(t))-2*Math.cos(4*t)+Math.sin(t/12)**5;
    return {x:x+Math.sin(t)*r*expansion,y:y-16-Math.cos(t)*r*expansion*.82};
  });
  return {wings,wingOpacity};
}
function runFootwork(dt){
  const {boss:b,player:p}=duel;
  const dx=p.x-b.x;
  const distance=Math.abs(dx);
  const direction=Math.sign(dx)||b.dir;
  b.dir=direction;
  duel.cooldown-=dt;
  duel.dodgeCooldown-=dt;
  duel.planTime-=dt;
  if(duel.planTime<=0){
    duel.planTime=.16+Math.random()*.18;
    duel.goal=distance>106?direction*177:distance<40?-direction*126:direction*49;
    if((b.x<48||b.x>WIDTH-48)&&distance<84){
      duel.goal=direction*150;
      if(b.ground&&duel.dodgeCooldown<=0){
        jump(b);
        duel.dodgeCooldown=1.25;
      }
    }
    if(b.ground&&duel.dodgeCooldown<=0){
      const threatened=playerIronShots().some(shot=>{
        const offset=b.x-(shot.x+15-LEFT);
        return offset*shot.vx>0&&Math.abs(offset)<47&&Math.abs(shot.y+15-ORIGIN-(b.y-16))<19;
      });
      if(threatened&&Math.random()<.58){
        jump(b);
        duel.dodgeCooldown=1.30;
      }else if(distance>40&&distance<105&&p.vy<0&&Math.random()<.30){
        jump(b);
        duel.dodgeCooldown=1.18;
      }
    }
  }
  const acceleration=duel.goal===0?GROUND_DRAG:b.ground?GROUND_ACCEL:AIR_ACCEL;
  b.vx=approach(b.vx,duel.goal,acceleration*dt);
  if(duel.cooldown<=0&&b.ground)queueMove(distance);
}
function hurtBox(x,y,r){
  const p=duel.player;
  return Math.abs(p.x-x)<r+9&&y+r>p.y-27&&y-r<p.y;
}
function updateShots(dt){
  for(const shot of [...duel.shots]){
    shot.life-=dt;
    const fromX=shot.x,fromY=shot.y;
    shot.x+=shot.vx*dt;
    shot.y+=shot.vy*dt;
    if(shot.kind==='abyssStar'){
      shot.y+=STAR_GRAVITY*dt*dt/2;
      shot.vy+=STAR_GRAVITY*dt;
      if(shot.y>=FLOOR-STAR_RADIUS){
        const fraction=clamp((FLOOR-STAR_RADIUS-fromY)/(shot.y-fromY),0,1);
        const x=fromX+(shot.x-fromX)*fraction;
        shot.life=0;
        duel.impactBeams.push({x,t:0});
        burst(x,FLOOR-11,'#ce64ff',38);
        pulseRing(x,FLOOR-13,86,'#f4a9ff',.52);
      }
    }
    if(shot.kind==='stompOrb'){
      shot.vy+=495*dt;
      shot.x=clamp(shot.x,8,WIDTH-8);
      if(shot.y<TILE+shot.radius){
        shot.y=TILE+shot.radius;
        shot.vy=Math.abs(shot.vy)*.42;
      }
      if(shot.y>=FLOOR-shot.radius){
        shot.life=0;
        burst(shot.x,FLOOR-12,'#be64ff',32);
        pulseRing(shot.x,FLOOR-12,59,'#cf8aff',.47);
        for(let i=0;i<FRAGMENT_COUNT;i++){
          const angle=i*Math.PI*2/FRAGMENT_COUNT;
          shoot('fragment',shot.x,FLOOR-13,Math.cos(angle)*163,Math.sin(angle)*163);
        }
      }
    }
    if(shot.kind==='bomb'||shot.kind==='meteor'){
      shot.vy+=(shot.kind==='meteor'?410:660)*dt;
      if(shot.y>=FLOOR-shot.radius){
        shot.life=0;
        burst(shot.x,FLOOR-8,'#a447fa',26);
        if(shot.kind==='meteor'){
          duel.pillars.push({x:clamp(shot.x,18,WIDTH-18),age:0,delay:.18});
        }else if(hurtBox(shot.x,FLOOR-12,27))hitPlayer(shot.x);
      }
    }
    if(!duel.result&&shot.life>0&&hurtBox(shot.x,shot.y,shot.radius)){
      hitPlayer(shot.x);
      if(shot.kind!=='stompOrb'&&shot.kind!=='abyssStar')shot.life=0;
    }
  }
  duel.shots=duel.shots.filter(shot=>shot.life>0&&shot.x>-24&&shot.x<WIDTH+24&&shot.y>TILE-14&&shot.y<FLOOR+16);
}
function reactToCloseIron(){
  const {boss:b,player:p}=duel;
  if(!duel.escapeJump||!b.ground)return false;
  duel.escapeJump=false;
  duel.action=null;
  duel.cooldown=.66;
  duel.dodgeCooldown=1.15;
  duel.planTime=.33;
  const away=Math.sign(b.x-p.x)||-b.dir;
  const canRetreat=b.x+away*75>14&&b.x+away*75<WIDTH-14;
  duel.goal=(canRetreat?away:-away)*167;
  b.vy=-Math.sqrt(2*GRAVITY*105);
  burst(b.x,FLOOR-3,'#b956ff',15);
  pulseRing(b.x,FLOOR-5,23,'#d496ff',.3);
  return true;
}
function updateTargetedAttacks(dt){
  const p=duel.player;
  for(const beam of duel.impactBeams){
    beam.t+=dt;
    if(!duel.result&&beam.t<.22&&Math.abs(p.x-beam.x)<BEAM_HALF_WIDTH+9)hitPlayer(beam.x);
  }
  duel.impactBeams=duel.impactBeams.filter(beam=>beam.t<.49);

}
function update(dt){
  duel.time+=dt;
  const {boss:b,player:p}=duel;
  for(const effect of duel.effects){
    effect.life-=dt;
    effect.x+=effect.vx*dt;
    effect.y+=effect.vy*dt;
    effect.vy+=240*dt;
  }
  duel.effects=duel.effects.filter(effect=>effect.life>0);
  for(const ring of duel.rings)ring.age+=dt;
  duel.rings=duel.rings.filter(ring=>ring.age<ring.life);
  b.inv=Math.max(0,b.inv-dt);
  if(duel.result){
    if(duel.finishedWings){
      duel.finishedWings.time+=dt;
      if(duel.finishedWings.time>=BUTTERFLY_ATTACK)duel.finishedWings=null;
    }
    updateReleasedAttacks(dt);
    return;
  }
  p.inv=Math.max(0,p.inv-dt);
  if(!reactToCloseIron()){
    if(duel.action)runMove(dt);
    else runFootwork(dt);
  }
  const wasOnGround=b.ground;
  const nextX=b.x+b.vx*dt;
  b.x=clamp(nextX,14,WIDTH-14);
  if(nextX!==b.x)b.vx=0;
  if(duel.action?.key!=='stompCounter'&&(duel.action?.key!=='flight'||!duel.action.used)){
    b.vy+=GRAVITY*dt;
    b.y=Math.min(FLOOR,b.y+b.vy*dt);
  }
  b.ground=b.y>=FLOOR;
  if(b.ground)b.vy=0;
  const a=duel.action;
  if(a?.key==='dive'&&b.ground&&!wasOnGround&&a.used)burst(b.x,FLOOR-2,'#b269ff',15);
  if(a?.key==='dash'&&a.used&&a.t-moves.dash.wind<.24&&hurtBox(b.x+a.dir*19,b.y-15,18)){
    hitPlayer(b.x);
  }
  if(a?.key==='dive'&&a.used&&hurtBox(b.x,b.y-5,15))hitPlayer(b.x);
  if(!a&&b.vy>45&&b.y<=p.y-13&&hurtBox(b.x,b.y-2,10)){
    hitPlayer(b.x);
    b.vy=-155;
  }
  updateReleasedAttacks(dt);
}
function updateReleasedAttacks(dt){
  const p=duel.player;
  updateTargetedAttacks(dt);
  updateShots(dt);
  for(const pillar of duel.pillars){
    pillar.age+=dt;
    const height=pillar.ceiling?pillarHeight(pillar):pillar.height??107;
    const intersects=pillar.ceiling?p.y>TILE&&p.y-27<TILE+height:p.y>=FLOOR-height;
    if(!duel.result&&pillar.age>=pillar.delay&&pillar.age<pillar.delay+.28&&
      Math.abs(p.x-pillar.x)<(pillar.width??32)/2+9&&intersects)hitPlayer(pillar.x);
  }
  duel.pillars=duel.pillars.filter(pillar=>pillar.age<pillar.delay+.45);
}
function box(x,y,w,h,color){
  ctx.fillStyle=color;
  ctx.fillRect(Math.round(x),Math.round(y),w,h);
}
function drawBoss(){
  const b=duel.boss;
  if(!sheet.complete||!sheet.naturalWidth)return;
  const a=duel.action;
  const dissolve=duel.defeatAt===null?0:(duel.time-duel.defeatAt)/DISSOLVE_TIME;
  if(dissolve>=1)return;
  const flash=b.inv>0&&Math.floor(b.inv*25)%2===0;
  if(duel.result==='win'){
    const elapsed=duel.time-duel.winAt;
    if(elapsed>=VICTORY_BLINK||Math.floor(elapsed/.105)%2===1)return;
  }
  const moving=Math.abs(b.travel)>.05;
  const running=moving&&b.ground&&Math.abs(b.travel)>=1.5;
  let frame=0;
  if(!b.ground)frame=b.vy<0?2:3;
  else if(running)frame=Math.floor(b.stride/11)%2?1:3;
  else if(a?.used)frame=a.key==='dive'?7:5;


  // 放つ技の向きと、画面上で実際に動いた向きは別に扱う。
  const facing=moving?Math.sign(b.travel):a?.key==='counter'&&a.used?b.dir:a?.dir??b.dir;
  ctx.save();
  ctx.translate(Math.round(b.x),Math.round(b.y));
  // 元画像は左向き。右を向く場合だけ左右を反転する。
  ctx.scale(facing===1?-1:1,1);
  ctx.globalAlpha=(flash ? .45 : 1)*(1-ease(dissolve));
  if(dissolve>0){
    ctx.translate(0,-dissolve*14);
    const shrink=1-.83*ease(dissolve);
    ctx.translate(0,-15);
    ctx.scale(shrink,shrink);
    ctx.translate(0,15);
  }
  if(running)ctx.transform(1,0,.10,1,0,0);
  ctx.drawImage(sheet,(frame%5)*32,Math.floor(frame/5)*32,32,32,-16,-32,32,32);
  ctx.restore();
  if(a&&a.t<moves[a.key].wind){
    const ratio=a.t/moves[a.key].wind;
    for(let i=0;i<7;i++){
      const angle=i*Math.PI*2/7+duel.time*8;
      const radius=22-7*ratio;
      box(b.x+Math.cos(angle)*radius,b.y-16+Math.sin(angle)*radius,2,2,i%2?'#8800ff':'#ce8aff');
    }
    box(b.x-10,b.y-40,20,2,'#41245c');
    box(b.x-10,b.y-40,Math.max(1,Math.floor(20*ratio)),2,moves[a.key].color);
    if(a.key==='dash'||a.key==='dive'){
      box(b.x+a.dir*17-2,b.y-19,4,2,moves[a.key].color);
      box(b.x+a.dir*21-1,b.y-17,3,2,moves[a.key].color);
    }
  }
}
function pillarHeight(pillar){
  const t=clamp((pillar.age-pillar.delay)/.45,0,1);
  return Math.sin(Math.PI*t)*(pillar.height??115);
}
function drawPillars(){
  for(const pillar of duel.pillars){
    const {x,age,delay}=pillar;
    const widthScale=(pillar.width??32)/32;
    ctx.save();
    if(pillar.ceiling){
      ctx.translate(0,TILE+FLOOR);
      ctx.scale(1,-1);
    }
    if(age<delay){
      box(x-17*widthScale,FLOOR-3,34*widthScale,3,'#581196');
      for(let i=-15;i<=15;i+=5)box(x+i,FLOOR-5,3,2,'#d28aff');
      ctx.restore();
      continue;
    }
    const height=pillarHeight(pillar);
    for(let y=0;y<height;y+=3){
      const drift=Math.sin(y*.29+duel.time*35)*5;
      const width=(22*(1-y/(height+4))+5)*widthScale;
      box(x+drift-width*.5,FLOOR-y-3,width,3,'#8800ff');
      box(x+drift-width*.17,FLOOR-y-3,Math.max(2,width*.34),2,'#e6acff');
      if(y%9===0){
        box(x+drift+width*.75,FLOOR-y-3,3,2,'#c572ff');
        box(x-drift-width*.77,FLOOR-y-2,2,1,'#9600ff');
      }
      if(y%6===0)box(x+drift-1,FLOOR-y-3,3,2,'#fff2ff');
    }
    ctx.restore();
  }
}
function drawAbyssStar(shot){
  const {x,y,radius:r}=shot;
  const clock=duel.time;
  for(let angle=0;angle<Math.PI*2;angle+=Math.PI/15){
    const phase=angle+clock*3.0;
    const outer=r-5+4*Math.sin(angle*7+clock*13);
    box(x+Math.cos(phase)*outer-2,y+Math.sin(phase)*outer-2,4,4,'#c34bff');
    box(x+Math.cos(phase)*(outer-5),y+Math.sin(phase)*(outer-5),2,2,'#efadff');
  }
  for(let row=-r+7;row<=r-7;row+=2){
    const half=Math.sqrt((r-6)**2-row*row);
    box(x-half,y+row,half*2,2,'#190a28');
    const lane=Math.sin(row*.19+clock*17);
    const width=Math.max(1,half*(.22+Math.abs(lane)*.39));
    box(x+lane*half*.50-width*.5,y+row,width,2,'#791dc4');
    if(row%4===0)box(x+lane*half*.50,y+row,3,2,'#d07bff');
  }
  box(x-11,y-3,22,6,'#a53ef2');
  box(x-4,y-6,8,12,'#edb4ff');
  box(x-2,y-3,4,6,'#fff1ff');
}
function drawExitVortex(x,y){
  const t=(duel.time-duel.defeatAt)/DISSOLVE_TIME;
  if(t>=1)return;
  const open=ease(clamp(t/.25,0,1));
  const close=ease(clamp((t-.65)/.35,0,1));
  const power=open*(1-close);
  const radius=10+90*power;
  const centerY=y-16-t*14;
  const rotation=t*17+t*t*10;
  ctx.save();
  ctx.globalAlpha=power;
  const opening=radius*.26;
  ctx.beginPath();
  ctx.rect(x-radius*1.35,centerY-radius*1.35,radius*2.70,radius*2.70);
  ctx.ellipse(x,centerY,opening,opening*.79,0,0,Math.PI*2);
  ctx.clip('evenodd');
  // 渦の腕と火花を中心の外側に描き、穴から奥が見えるようにする。
  for(let arm=0;arm<4;arm++){
    for(let i=63;i>=0;i--){
      const phase=i/63;
      const angle=rotation+arm*Math.PI/2+phase*Math.PI*2.32;
      const r=radius*(.27+phase*.73);
      const px=x+Math.cos(angle)*r;
      const py=centerY+Math.sin(angle)*r*.79;
      const belt=(2+Math.sin(Math.PI*phase)*7)*power;
      box(px-belt/2,py-belt/2,belt+4,belt+4,'#341052');
      box(px-belt/2,py-belt/2,belt,belt,'#8800ff');
      if(i<52)box(px,py,Math.max(1,belt*.43),Math.max(1,belt*.43),'#c367ff');
      if(i%5===0&&i<39)box(px,py,2,2,'#f3c3ff');
    }
  }
  for(let i=0;i<38;i++){
    const phase=(i/38+t*.88)%1;
    const angle=i*2.39996+rotation;
    const r=radius*(.31+(1-phase)*.88);
    const px=x+Math.cos(angle)*r;
    const py=centerY+Math.sin(angle)*r*.81;
    box(px,py,i%5===0?3:1,i%5===0?2:1,i%3===0?'#ffdfff':'#af46ff');
  }
  ctx.restore();
}
function drawRoundShot(shot){
  const {x,y,radius:r,kind}=shot;
  const body=kind==='iron'?'#80669f':'#7b16c4';
  const shine=kind==='iron'?'#bc98ce':'#c16cff';
  for(let row=-r;row<=r;row++){
    const half=Math.floor(Math.sqrt(r*r-row*row));
    box(x-half,y+row,half*2+1,1,row>r*.40?'#40106d':body);
    if(row<0&&half>1)box(x-half+1,y+row,Math.max(1,Math.floor(half*.9)),1,shine);
  }
  const highlight=Math.max(1,Math.floor(r*.29));
  box(x-highlight,y-highlight-1,highlight+1,highlight,'#f1d6ff');
  box(x+highlight,y+highlight,1,1,'#b85bff');
}
function drawEffects(){
  drawPillars();
  for(const beam of duel.impactBeams){
    ctx.globalAlpha=clamp(1-beam.t/.49,0,1);
    box(beam.x-BEAM_HALF_WIDTH,TILE,BEAM_HALF_WIDTH*2,FLOOR-TILE,'#6514b6');
    box(beam.x-33,TILE,66,FLOOR-TILE,'#a137ed');
    box(beam.x-14,TILE,28,FLOOR-TILE,'#d77eff');
    for(let y=TILE;y<FLOOR;y+=3){
      const shift=Math.sin(y*.16+duel.time*44)*6;
      box(beam.x+shift-4,y,9,3,'#fff1ff');
      box(beam.x+shift+29,y,3,1,'#f1b1ff');
      box(beam.x-shift-36,y+1,3,1,'#ce80ff');
    }
    ctx.globalAlpha=1;
  }
  for(const ring of duel.rings){
    const t=ring.age/ring.life;
    const distance=3+ring.radius*(1-(1-t)**2);
    ctx.globalAlpha=1-t;
    for(let i=0;i<36;i++){
      const angle=i*Math.PI/18;
      const x=ring.x+Math.cos(angle)*distance;
      const y=ring.y+Math.sin(angle)*distance*.74;
      box(x-1,y-1,i%3===0?4:2,2,ring.color);
      if(i%3===0)box(x,y,1,1,'#fff1ff');
    }
  }
  ctx.globalAlpha=1;
  const {action:a,boss:b}=duel;
  if(a?.key==='heal'&&!a.used){
    const ratio=clamp(a.t/HEAL_WINDUP,0,1);
    for(let i=0;i<56;i++){
      const angle=i*Math.PI/28+duel.time*2;
      const radius=29+9*ratio;
      const x=b.x+Math.cos(angle)*radius,y=FLOOR-6+Math.sin(angle)*radius*.27;
      box(x,y,i%4===0?4:2,2,i%4===0?'#f2c7ff':'#9827ec');
      if(i%4===0)box(x,y-12*ratio,2,2,'#cb7bff');
    }
  }
  const residual=duel.finishedWings;
  const formation=residual?butterflyShape(residual.x,residual.y,residual.time):a;
  if(formation?.wings){
    ctx.save();
    ctx.beginPath();
    ctx.rect(0,TILE,WIDTH,FLOOR-TILE);
    ctx.clip();
    ctx.globalAlpha=formation.wingOpacity;
    ctx.strokeStyle='#a749eb';
    ctx.lineWidth=1;
    ctx.beginPath();
    for(const [i,orb] of formation.wings.entries()){
      if(i===0)ctx.moveTo(Math.round(orb.x),Math.round(orb.y));
      else ctx.lineTo(Math.round(orb.x),Math.round(orb.y));
    }
    ctx.closePath();
    ctx.stroke();
    for(const [i,orb] of formation.wings.entries()){
      const bright=i%4===Math.floor(duel.time*20)%4;
      box(orb.x-7,orb.y-5,15,11,bright?'#9e24fbc0':'#5a168ba0');
      box(orb.x-5,orb.y-5,11,11,'#8724db');
      box(orb.x-3,orb.y-3,7,7,bright?'#fff0fe':'#d593ff');
      box(orb.x-1,orb.y-1,3,3,'#fffaff');
    }
    ctx.restore();
  }
  if(a?.key==='flight'&&a.used&&!b.ground){
    for(let i=0;i<16;i++){
      const depth=(duel.time*116+i*4)%52;
      const sign=i%2?1:-1;
      box(b.x+sign*(12+depth*.58),b.y-15+depth,depth<17?3:2,2,
        depth<19?'#e8b0ff':'#8800ff');
    }
  }
  if(duel.defeatAt!==null)drawExitVortex(b.x,b.y);
  if(a?.used&&(a.key==='dash'||a.key==='dive')&&Math.abs(b.vx)>60){
    const direction=Math.sign(b.vx);
    for(let i=1;i<=7;i++){
      const y=b.y-17+Math.sin(duel.time*29+i*2.1)*11;
      box(b.x-direction*(10+i*4),y,i<4?4:2,1,i<4?'#ce8aff':'#8800ff');
    }
  }
  for(const shot of duel.shots){
    const {x,y,radius:r}=shot;
    const tail=Math.sign(shot.vx)||1;
    if(shot.kind==='abyssStar'){
      drawAbyssStar(shot);
      continue;
    }
    for(let i=1;i<=6;i++){
      const width=Math.max(1,Math.floor(r*(1-i/8)));
      const tx=x-shot.vx*i*.023,ty=y-shot.vy*i*.023;
      box(tx-width/2,ty-width/2,width,width,i<=2?'#cb7bff':i<=4?'#8800ff':'#561686');
    }
    if(shot.kind==='stompOrb'||shot.kind==='meteor'||shot.kind==='orb'){
      for(let i=0;i<8;i++){
        const angle=i*Math.PI/4+duel.time*6;
        const distance=r+4+(i%2)*3;
        box(x+Math.cos(angle)*distance,y+Math.sin(angle)*distance,2,2,i%3?'#9b25ff':'#efbfff');
      }
    }
    if(shot.kind==='wave'){
      for(let i=0;i<5;i++){
        box(x-tail*i*4,FLOOR-3-i%3*3,4,2,i<2?'#e4afff':'#8800ff');
      }
    }
    drawRoundShot(shot);
  }
  for(const f of duel.effects){
    ctx.globalAlpha=clamp(f.life*3,0,1);
    box(f.x,f.y,2,2,f.color);
  }
  ctx.globalAlpha=1;
}

const params={
  filename_pattern:'assets/g_vol.png',filename_haikei:'assets/abyss.webp',
  mcs_haikei_visible:'1',gazou_scroll:'11',gazou_scroll_x:'0',gazou_scroll_y:String(ORIGIN-320),backcolor_red:'22',backcolor_green:'16',backcolor_blue:'23',
  filename_title:'assets/ogre-title.webp',filename_ending:'assets/clear.webp',
  filename_gameover:'assets/gameover.png',layer_mode:'1',score_v:'2',
  boss_name:'OGRE',boss2_name:'OGRE',boss2_type:'7',boss_destroy_type:'2',
  boss_destroy:'2',boss_hp_max:String(MAX_HP),
  j_tokugi:'1',j_tail_hf:'1',j_fire_equip:'2',j_fire_type:'3',
  time_max:'0',pause_switch:'2',game_speed:String(FRAME*1000|0),stage_max:'1',
  se_switch:'2',scorecolor_red:'225',scorecolor_green:'226',scorecolor_blue:'242'
};
for(let row=0;row<30;row++){
  const tiles=Array(180).fill('.');
  if(row===TOP_ROW||row===FLOOR_ROW)tiles.fill('b',0,25);
  if(row>TOP_ROW&&row<FLOOR_ROW)tiles[24]='c';
  if(row===FLOOR_ROW-1){tiles[2]='A';tiles[14]='T'}
  for(let part=0;part<3;part++){
    params['map'+part+'-'+row]=tiles.slice(part*60,part*60+60).join('');
  }
}
function playFrame(graphics,mode,viewX,viewY,jss){
  api=jss;
  const mp=engine.mp;
  if(mp.ml_mode===110)return;
  if(mode!==101&&mode!==150){
    duel=null;
    scores.hidden=true;
    return;
  }
  if(!duel){
    begin();
    prepareIronShots();
    scores.hidden=false;
    api.setMyMaxHP(PLAYER_HP);
    api.showMyHP('HP');
    mp.score_v=false;
    mp.sl_step=0;
    api.setScrollAreaReal(LEFT,ORIGIN,LEFT+WIDTH-graphics._ctx.canvas.width,ORIGIN);
    mp.maps.wy=ORIGIN;
    mp.co_b.c=210;
    mp.co_b.checkCollision=()=>{};
    mp.co_b.showBossHPGauge=()=>{};
    invisible=invisible||api.newImageOnLoad('assets/invisible.png');
  }
  api.setBossObjectImage(invisible,0,0);
  if(!duel.result){
    const previous=duel.player;
    const x=clamp(api.getMyXReal()+16-LEFT,14,WIDTH-14);
    if(x!==api.getMyXReal()+16-LEFT){
      api.setMyXReal(x-16+LEFT);
      api.setMyVX(0);
    }
    const y=api.getMyYReal()+32-ORIGIN;
    duel.player={x,y,previousY:previous?.y??y,hp:api.getMyHP(),inv:previous?.inv??0,vy:api.getMyVY()};
    if(duel.player.hp<=0||mp.co_j.c>=200)startDissolve();
    else checkPlayerAttacks();
  }
  const previousBossX=duel.boss.x;
  for(let step=0;step<4;step++)update(FRAME/4);
  // 決着後も残弾を進め、最後の攻撃が消えてから結果画面に切り替える。
  if(duel.result==='win'&&!duel.victorySent&&!hasReleasedAttacks()&&duel.time-duel.winAt>=VICTORY_BLINK){
    duel.victorySent=true;
    api.setBossHP(0);
  }
  if(duel.result==='lose'&&mp.co_j.c===210&&mp.co_j.c1>=15&&
     (hasReleasedAttacks()||duel.time-duel.defeatAt<DISSOLVE_TIME)){
    mp.co_j.c1=15;
  }
  duel.boss.travel=duel.boss.x-previousBossX;
  duel.boss.stride+=Math.abs(duel.boss.travel);
  if(!duel.result){
    api.setBossXReal(duel.boss.x-16+LEFT);
    api.setBossYReal(ORIGIN+duel.boss.y-32);
  }
  scoreValue.textContent=api.getScore();
  highValue.textContent=Math.max(api.getHighscore(),api.getScore());
  ctx=graphics._ctx;
  ctx.save();
  ctx.imageSmoothingEnabled=false;
  ctx.translate(LEFT-viewX,ORIGIN-viewY);
  ctx.beginPath();
  ctx.rect(0,0,WIDTH,FLOOR+TILE);
  ctx.clip();
  drawBoss();
  drawEffects();
  ctx.restore();
  box(299,10,201,25,'#23142f');
  ctx.fillStyle='#f1dfff';
  ctx.font='11px sans-serif';
  ctx.textAlign='left';
  ctx.fillText('オーガ',306,27);
  for(let i=0;i<MAX_HP;i++)box(377+i*10,18,8,8,i<duel.boss.hp?'#ac62ee':'#4b305a');
}
const game=new CanvasMasao.Game(params,'game',{
  extensions:[{inject(instance){engine=instance}}],
  userJSCallback:playFrame
});
const digitKeys={Digit4:100,Digit6:102};
for(const eventName of ['keydown','keyup']){
  document.addEventListener(eventName,event=>{
    const keyCode=digitKeys[event.code];
    if(!keyCode||!CanvasMasao.Game.focus.hasFocus(engine)||!engine.gk)return;
    const input={keyCode,preventDefault:()=>event.preventDefault()};
    if(eventName==='keydown')engine.gk.keyPressed(input);
    else engine.gk.keyReleased(input);
  });
}
document.getElementById('game').addEventListener('click',event=>{
  if(event.target===game.__canvas&&engine.mp?.ml_mode===60)engine.mp.start_game_f=true;
});
})();
