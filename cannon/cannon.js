(() => {
'use strict';
const TILE=32, ARENA_TILES=24, CEILING_ROW=20, FLOOR_ROW=29;
const W=ARENA_TILES*TILE, FLOOR=(FLOOR_ROW-CEILING_ROW)*TILE, CEILING=TILE;
const ORIGIN=(CEILING_ROW+10)*TILE, LEFT=TILE;
const GAME_SPEED=58, FRAME_SECONDS=GAME_SPEED/1000;
const IRON_SPEED=16, IRON_RANGE=2*TILE, ATTACK_EXTRA_PAUSE=.30;
const FIXED_VIEW_Y=ORIGIN;
const GAS_DURATION=.30;
const FLIGHT_ASCENT=.62, FLIGHT_DISTANCE=10*TILE, FLIGHT_DESCENT=.66;
const FLIGHT_HEIGHT=148, FLIGHT_SPEED=172;
const COLUMN_DAMAGE=2;
const RAIN_COUNT=40, RAIN_INTERVAL=.075, BLAST_DIRECTIONS=24;
const GUARD_DASH=1.16, GUARD_JUMP=1.16, GUARD_HEIGHT=152;
const GUARD_AFTERSHOCK=1.08, GUARD_VOLLEYS=[.36,.69];
const GUARD_WAVE_TIME=.96, SHIELD_DURATION=2.6;
const PIKACHU_ELECTRIC=100;
const DASH_SPEED=300, GUARD_DASH_SPEED=390, VOLLEY_SPEED=150;
const CHAIN_DROP=.36, CHAIN_LIFT=1.04;
const CHAIN_HAND_X=8, CHAIN_HAND_HEIGHT=62;
let ctx, api, engine, invisible;
const walkFrames=[
  ['walk-1','walk-2','walk-3','walk-4'],
  ['late-walk-1','late-walk-2','late-walk-3','late-walk-4']
];
const WALK_FRAME_DISTANCE=10;
const fighterFrames={
  ...Object.fromEntries(walkFrames.flat().map(frame=>[frame,'cannon-actions/'+frame+'.png'])),
  idle:'cannon-actions/idle.png', dash:'cannon-actions/dash.png',
  fire:'cannon-actions/fire.png', crouch:'cannon-actions/crouch.png',
  charge:'cannon-actions/charge.png', hover:'cannon-actions/hover.png',
  jump:'cannon-actions/jump.png', chainHold:'cannon-actions/chain-hold.png',
  recoil:'cannon-actions/recoil.png', lateIdle:'cannon-actions/late-idle.png',
  lateDash:'cannon-actions/late-dash.png', lateChain:'cannon-actions/late-chain.png',
  lateFire:'cannon-actions/late-fire.png', lateJump:'cannon-actions/late-jump.png',
  lateCrouch:'cannon-actions/late-crouch.png', lateCharge:'cannon-actions/late-charge.png',
  lateRecoil:'cannon-actions/late-recoil.png'
};
const art={};
for(const [key,name] of Object.entries({
  map:'c_g_ele.webp', boss:'cannon.png',
  body:'cannon-body.png', tank:'cannon-tank.png', chain:'chain.png', bomb:'cannon-bomb.png', ...fighterFrames
})){
  art[key]=new Image();
  art[key].src='assets/'+name;
}
const columns=[104,168,600,664], generator=W/2, MAX_HP=12;
const PLAYER_MAX_HP=5;
const bossStart=Object.entries(stageMap).find(([key,row])=>key.startsWith('map0-')&&row.includes('T'));
const POWER_DELAY=.2, POWER_DURATION=2;
const scoreHud=document.querySelector('#scores');
const scoreValue=document.querySelector('#score-value');
const highValue=document.querySelector('#high-value');
const normal=['volley','gas','turtles','charge','dash','ricochet','mines','fly','wave'];
const late=['rain','overload','chainBomb'];
let state='title', p,b, shots, fx, zones, attack, cooldown, bag, time,electric,powerDelay,genLock,near,guardLock,gas,gasAge,shield,tank,escape,bombs,victorySent,groundHits,groundShots;
const clamp=(x,lo,hi)=>Math.max(lo,Math.min(x,hi));
const between=(a,b)=>a+Math.random()*(b-a);
function start(){
  p={x:62,y:FLOOR,h:29,hp:PLAYER_MAX_HP,vy:0,dir:1,inv:0};
  b={x:bossStart?bossStart[1].indexOf('T')*TILE+25:473,y:FLOOR,h:53,hp:MAX_HP,dir:-1,inv:0,vy:0,generatorStop:0,generatorVisit:false,walking:false,walkDistance:0};
  shots=[];fx=[];zones=[];bag=[];attack=null; tank=null; escape=null; bombs=[];
  time=electric=powerDelay=genLock=near=guardLock=gas=shield=0;cooldown=1;
  gasAge=GAS_DURATION;victorySent=false;groundHits=0;groundShots=new Set();
  state='play';
}
function sparks(x,y,color,count=16){
  for(let k=0;k<count;k++){
    const life=between(.19,.60);
    fx.push({x,y,vx:between(-145,145),vy:between(-170,85),life,max:life,color,size:Math.random()<.24?2:1});
  }
}
function hitPlayer(x,damage=1){
  if(state!=='play'||p.inv>0)return;
  p.hp=Math.max(p.hp-damage,0);
  p.inv=1.05;
  api.setMyHP(p.hp);
  if(p.hp>0){
    api.setMyVX(Math.sign(p.x-x||1)*90);
    api.setMyVY(-85);
  }
  sparks(p.x,p.y-15,'#ff719d');
  if(!p.hp){startEscape();api.setMyMiss(2)}
}
function hitBoss(color,damage=1){
  if(b.inv>0||state!=='play')return false;
  const previousHP=b.hp;
  b.hp=Math.max(0,b.hp-damage);
  if(b.hp>0)api.setBossHP(b.hp);
  b.inv=.56;sparks(b.x,b.y-26,color,24);
  if(previousHP>3&&b.hp<=3){
    tank={x:b.x-b.dir*17,y:b.y-37,vx:-b.dir*126,vy:-163,angle:0};
    sparks(tank.x,tank.y,'#fa70be',33);
    if(attack?.type==='fly'){attack=null;cooldown=.5+ATTACK_EXTRA_PAUSE}
    bag=[];
  }
  if(!b.hp){state='win';attack=null;sparks(b.x,b.y-24,'#fff29c',45)}
  return true;
}
function power(){
  if(genLock>0||powerDelay>0||electric>0)return false;
  powerDelay=POWER_DELAY;
  genLock=POWER_DELAY+POWER_DURATION+.65;
  near=0;
  sparks(generator,FLOOR-24,'#ffdc87',12);
  return true;
}
function overlaps(x,y,h,w,other,ow){
  return Math.abs(x-other.x)<w+ow && y>other.y-other.h && y-h<other.y;
}
function playerOnGround(){
  return api.getMyVY()===0&&api.getMyYReal()+TILE-ORIGIN>=FLOOR-1;
}
function chargeShield(){
  shield=SHIELD_DURATION;
  sparks(b.x,b.y-26,'#fff18e',32);
}
function setupIronShots(){
  const mp=engine.mp;
  api.setFireRange(IRON_RANGE/IRON_SPEED);
  if(mp.jmSet.ironShotConfigured)return;
  const original=mp.jmSet;
  mp.jmSet=function(x,y,kind){
    if(state!=='play')return;
    const slot=this.co_jm.slice(0,2).find(shot=>shot.c<=0);
    original.call(this,x,y,kind);
    if(slot&&(slot.c===101||slot.c===106)){
      slot.vx=Math.sign(slot.vx)*IRON_SPEED;
      if(groundShots.delete(slot))groundHits=0;
      if(playerOnGround())groundShots.add(slot);
    }
  };
  mp.jmSet.ironShotConfigured=true;
}
function checkIronShots(){
  const mp=engine.mp;
  if(!playerOnGround()){
    groundHits=0;
    groundShots.clear();
  }
  for(const shot of groundShots){
    if(shot.c===101||shot.c===106)continue;
    groundShots.delete(shot);
    groundHits=0;
  }
  for(const shot of mp.co_jm){
    if(shot.c!==101&&shot.c!==106)continue;
    const x=shot.x+15-LEFT,y=shot.y+15-ORIGIN;
    const from=x-shot.vx;
    const touches=(center,left,right,top,bottom)=>
      Math.max(from,x)+5>=center-left&&Math.min(from,x)-5<=center+right&&y+5>=top&&y-5<=bottom;
    if(touches(b.x,20,20,b.y-b.h,b.y)){
      const eligible=groundShots.delete(shot);
      if(shield>0){
        if(eligible)groundHits=0;
        const direction=-Math.sign(shot.vx);
        const impactX=b.x+direction*25;
        fire(impactX,y,direction*IRON_SPEED/FRAME_SECONDS,0,'reflected');
        sparks(impactX,y,'#fff4ad',16);
      }else{
        const previousHP=b.hp;
        const hit=hitBoss('#ff92d5');
        if(eligible){
          groundHits=hit ? groundHits+previousHP-b.hp : 0;
          if(state==='play'&&groundHits>=3){
            groundHits=0;
            chargeShield();
          }
        }
      }
    }else if(touches(generator,20,20,FLOOR-37,FLOOR)&&power()){
      if(groundShots.delete(shot))groundHits=0;
      sparks(generator,FLOOR-19,'#ffe6a5',4);
    }else continue;
    shot.c=0;
    mp.jm_kazu=Math.max(0,mp.jm_kazu-1);
    sparks(x,y,'#d5dced',8);
    if(state!=='play')break;
  }
}
function nextAttack(){
  if(!bag.length){
    bag=normal.filter(type=>b.hp>3||type!=='fly');
    if(b.hp<=3)bag.push(...late);
    for(let i=bag.length-1;i>0;i--){const j=Math.floor(between(0,i+1));[bag[i],bag[j]]=[bag[j],bag[i]]}
  }
  begin(bag.pop());
}
function begin(type){
  const data={chainBomb:[.28,2.42],volley:[.32,1.1],gas:[1.22,GAS_DURATION],turtles:[.44,.22],charge:[.33,.25],dash:[.44,.65],guard:[.23,GUARD_DASH+GUARD_JUMP+GUARD_AFTERSHOCK],ricochet:[.38,.68],mines:[.46,.42],fly:[.35,FLIGHT_ASCENT+FLIGHT_DISTANCE/FLIGHT_SPEED+FLIGHT_DESCENT],wave:[.46,.35],rain:[.54,RAIN_COUNT*RAIN_INTERVAL],overload:[.85,1.40]}[type];
  attack={type,t:0,wind:data[0],duration:data[0]+data[1],n:0,target:p.x,dir:Math.sign(p.x-b.x)||1,origin:b.x};
  if(type==='overload')attack.spots=[64,128,304,384,464,640,704];
}
function fire(x,y,vx,vy,kind='iron'){
  shots.push({x,y,vx,vy,kind,life:kind==='bounce'?4:kind==='blast'?.92:3,r:kind==='wave'?12:kind==='blast'?8:6});
}
function aimed(speed,kind='iron'){
  const x=b.x+b.dir*24,y=b.y-31,dx=p.x-x,dy=p.y-16-y,len=Math.hypot(dx,dy)||1;
  fire(x,y,dx/len*speed,dy/len*speed,kind);
}
function interval(a,t,step,count,fn){
  while(a.n<count&&t+1e-6>=a.n*step){fn(a.n);a.n++}
}
function runAttack(dt){
  const a=attack;a.t+=dt;
  const t=a.t-a.wind;
  if(t>=0){
    switch(a.type){
      case 'volley': interval(a,t,.10,10,()=>aimed(VOLLEY_SPEED));break;
      case 'gas': interval(a,t,1,1,()=>{gasAge=0});break;
      case 'chainBomb': {
        const lift=clamp((t-.38)/.56,0,1);
        const descent=clamp((t-1.62)/.78,0,1);
        b.y=FLOOR-148*(ease(lift)-ease(descent));
        if(t>=1.02&&a.n===0){
          a.n=1;
          const dir=Math.sign(p.x-b.x)||b.dir;
          const x=clamp(b.x+dir*43,32,W-32);
          const y=b.y-24;
          bombs.push({
            x,y,vx:(Math.sign(p.x-x)||dir)*clamp(Math.abs(p.x-x)/.68,95,305),vy:-82,
            rotation:0,phase:'fall'
          });
          sparks(x,y+3,'#ffc58e',14);
        }
        break;
      }
      case 'turtles': interval(a,t,1,1,()=>{
        const col=clamp(Math.floor(b.x/TILE),2,ARENA_TILES-3);
        for(const offset of [-1,0,1]){
          api.setEnemy(col+offset,FLOOR_ROW-2,1);
          sparks((col+offset+.5)*TILE,FLOOR-43,'#73d9f2',10);
        }
      });break;
      case 'charge': interval(a,t,1,1,chargeShield);break;
      case 'dash':
        b.x=clamp(b.x+a.dir*DASH_SPEED*dt,30,W-30);
        break;
      case 'guard':
        if(t<GUARD_DASH){
          const stopX=clamp(generator+a.dir*52,30,W-30);
          const distance=Math.max(0,(stopX-b.x)*a.dir);
          b.x+=a.dir*Math.min(distance,GUARD_DASH_SPEED*dt);
        }else{
          const progress=clamp((t-GUARD_DASH)/GUARD_JUMP,0,1);
          b.y=FLOOR-GUARD_HEIGHT*4*progress*(1-progress);
          b.dir=Math.sign(p.x-b.x)||b.dir;
          if(progress>=GUARD_VOLLEYS[a.n]){
            a.n++;
            const muzzleX=LEFT+b.x+b.dir*19;
            const muzzleY=ORIGIN+b.y-34;
            // mSet の電撃は発射した瞬間の自機座標を照準に使う。
            for(const offset of [-1,0,1]){
              engine.mp.mSet(Math.round(muzzleX-15+offset*10),Math.round(muzzleY-15+offset*6),PIKACHU_ELECTRIC);
            }
            sparks(muzzleX-LEFT,muzzleY-ORIGIN,'#caefff',36);
          }
          if(progress===1&&!a.landed){
            a.landed=true;
            const target=clamp(p.x,24,W-24);
            for(const [offset,wind] of [[0,.58],[-142,.71],[142,.71]]){
              const x=target+offset;
              if(x<24||x>W-24)continue;
              zones.push({kind:'guardArc',x,t:0,wind,duration:.20,h:FLOOR-CEILING,w:38});
            }
            sparks(b.x,FLOOR-4,'#c9f6ff',66);
          }
          if(t>=GUARD_DASH+GUARD_JUMP+GUARD_WAVE_TIME&&!a.aftershock){
            a.aftershock=true;
            for(const dir of [-1,1])fire(b.x,FLOOR-7,dir*300,0,'wave');
            sparks(b.x,FLOOR-4,'#e4f6ff',44);
          }
        }
        break;
      case 'ricochet': interval(a,t,.18,3,i=>fire(b.x+b.dir*24,b.y-30,b.dir*(150+i*18),-145+i*22,'bounce'));break;
      case 'mines': interval(a,t,.17,3,i=>zones.push({kind:'mine',x:clamp(a.target+(i-1)*84,45,W-45),t:0,wind:1.05,duration:.40,h:41,w:63}));break;
      case 'fly': {
        const bombingTime=t-FLIGHT_ASCENT;
        if(bombingTime<0){
          b.y=FLOOR-FLIGHT_HEIGHT*ease(t/FLIGHT_ASCENT);
          break;
        }
        if(a.flightEndX===undefined){
          const direction=Math.sign(p.x-b.x);
          if(direction)b.dir=direction;
          a.flightStartX=b.x;
          a.flightEndX=clamp(b.x+direction*FLIGHT_DISTANCE,30,W-30);
          a.flightTravelTime=Math.abs(a.flightEndX-a.flightStartX)/FLIGHT_SPEED;
          a.duration=a.wind+FLIGHT_ASCENT+a.flightTravelTime+FLIGHT_DESCENT;
        }
        const landingTime=bombingTime-a.flightTravelTime;
        if(landingTime<0){
          b.y=FLOOR-FLIGHT_HEIGHT;
          const progress=bombingTime/a.flightTravelTime;
          b.x=a.flightStartX+(a.flightEndX-a.flightStartX)*progress;
          interval(a,bombingTime,.36,5,()=>fire(b.x,b.y-12,0,270,'flightBomb'));
        }else{
          b.x=a.flightEndX;
          b.y=FLOOR-FLIGHT_HEIGHT*(1-ease(clamp(landingTime/FLIGHT_DESCENT,0,1)));
        }
        break;
      }
      case 'wave': interval(a,t,1,1,()=>{for(const dir of [-1,1])fire(b.x,FLOOR-7,dir*310,0,'wave');sparks(b.x,FLOOR-5,'#ffc67d',24)});break;
      case 'rain':
        interval(a,t,RAIN_INTERVAL,RAIN_COUNT,()=>fire(p.x,CEILING+5,0,410,'drop'));
        break;
      case 'overload': interval(a,t,1,1,()=>{
        a.spots.forEach((x,i)=>zones.push({kind:'arc',x,t:0,wind:.12+(i%2)*.31,duration:.60,h:FLOOR-CEILING,w:38}));
        power();
      });break;
    }
  }
  if(attack===a&&a.t>=a.duration){attack=null;cooldown=(b.hp<=3?.57:.80)+ATTACK_EXTRA_PAUSE}
}
function update(dt){
  time+=dt;
  if(tank&&tank.y<FLOOR-13){tank.x=clamp(tank.x+tank.vx*dt,20,W-20);tank.vy+=760*dt;tank.y=Math.min(FLOOR-13,tank.y+tank.vy*dt);tank.angle+=dt*4}
  for(const f of fx){f.life-=dt;f.x+=f.vx*dt;f.y+=f.vy*dt;f.vy+=280*dt}
  fx=fx.filter(f=>f.life>0);
  if(state==='lose')advanceEscape(dt);
  gasAge=Math.min(GAS_DURATION,gasAge+dt);
  gas=50*Math.min(1,gasAge/.10,(GAS_DURATION-gasAge)/.10);
  for(const entity of [p,b])entity.inv=Math.max(0,entity.inv-dt);
  if(powerDelay>0){
    powerDelay-=dt;
    if(powerDelay<=0){
      powerDelay=0;
      electric=POWER_DURATION;
      sparks(generator,FLOOR-24,'#b9fcff',26);
      for(const x of columns)sparks(x,FLOOR-17,'#78dfff',10);
    }
  }else electric=Math.max(0,electric-dt);
  genLock=Math.max(0,genLock-dt);guardLock=Math.max(0,guardLock-dt);shield=Math.max(0,shield-dt);
  if(state==='play')updateBattle(dt);
  updateReleasedAttacks(dt);
}
function updateBattle(dt){
  p.x=clamp(api.getMyXReal()+16-LEFT,16,W-16);
  if(p.x!==api.getMyXReal()+16-LEFT){api.setMyXReal(p.x-16+LEFT);api.setMyVX(0)}
  p.y=api.getMyYReal()+32-ORIGIN;
  p.dir=api.getMyDirection()===1?1:-1;
  p.vy=api.getMyVY();
  p.hp=api.getMyHP();
  if(p.hp<=0||engine.mp.co_j.c>=200){p.hp=0;startEscape();return}
  near=Math.abs(p.x-generator)<66&&p.y>FLOOR-55?near+dt:0;
  if(near>=1.4&&guardLock===0&&b.y>=FLOOR-1){
    near=0;guardLock=4.2;begin('guard');attack.target=generator;
    attack.dir=Math.sign(generator-b.x)||Math.sign(p.x-b.x)||1;
  }
  const priorX=b.x;
  b.walking=false;
  if(b.generatorStop>0){
    b.generatorStop=Math.max(0,b.generatorStop-dt);
  }else if(attack){
    if(attack.type!=='fly')b.dir=['dash','guard','chainBomb'].includes(attack.type)?attack.dir:Math.sign(p.x-b.x)||1;
    runAttack(dt);
  }else{
    b.dir=Math.sign(p.x-b.x)||1;
    if(Math.abs(p.x-b.x)>100){
      const distance=(b.hp<=3?91:69)*dt;
      b.x+=b.dir*distance;
      b.walking=b.y>=FLOOR-1;
      if(b.walking)b.walkDistance+=distance;
    }
    if((cooldown-=dt)<=0)nextAttack();
  }
  checkBossGenerator(priorX);
  if(b.generatorStop>0)b.walking=false;
  if(!attack||!['fly','guard','chainBomb'].includes(attack.type)){b.vy+=850*dt;b.y=Math.min(FLOOR,b.y+b.vy*dt);if(b.y===FLOOR)b.vy=0}
  if(electric>0)for(const x of columns){
    if(Math.abs(p.x-x)<19)hitPlayer(x,COLUMN_DAMAGE);
    if(Math.abs(b.x-x)<24){
      if(!b.electricTouch && hitBoss('#acffff',COLUMN_DAMAGE))b.electricTouch=true;
    }
  }
  if(!electric||!columns.some(x=>Math.abs(b.x-x)<24))b.electricTouch=false;
  if(gas>0&&p.y>FLOOR-gas)hitPlayer(p.x);
  if(overlaps(p.x,p.y,p.h,10,b,20))hitPlayer(b.x);
}
function updateReleasedAttacks(dt){
  updateBombs(dt);
  for(const s of shots){
    s.life-=dt;s.x+=s.vx*dt;s.y+=s.vy*dt;
    if(s.kind==='blast'){
      s.vx*=Math.pow(.68,dt);s.vy*=Math.pow(.68,dt);
    }else if(s.kind==='bounce'){
      s.vy+=490*dt;
      if(s.y>FLOOR-s.r||s.y<CEILING+s.r){s.y=clamp(s.y,CEILING+s.r,FLOOR-s.r);s.vy=-s.vy}
      if(s.x<s.r||s.x>W-s.r){s.x=clamp(s.x,s.r,W-s.r);s.vx=-s.vx}
    }else if((s.kind==='drop'||s.kind==='flightBomb')&&s.y>=FLOOR-4){
      s.life=0;sparks(s.x,FLOOR-4,'#9edfff',9);
      const large=s.kind==='flightBomb';
      zones.push({kind:'mine',x:s.x,t:0,wind:large?0:.10,duration:large?.48:.26,h:large?64:25,w:large?64:32});
    }
    if(s.kind==='reflected'&&engine.mp.maps.getBGCode(s.x+LEFT+Math.sign(s.vx)*s.r,s.y+ORIGIN)>=20){
      s.life=0;
      sparks(s.x,s.y,'#fff4ad',6);
    }
    if(state==='play'&&s.life>0&&s.x+s.r>p.x-10&&s.x-s.r<p.x+10&&s.y+s.r>p.y-p.h&&s.y-s.r<p.y){hitPlayer(s.x);s.life=0}
  }
  shots=shots.filter(s=>s.life>0&&s.x>-20&&s.x<W+20&&s.y>CEILING-8&&s.y<FLOOR+8);
  for(const z of zones){
    z.t+=dt;
    if(z.t<z.wind||z.t>=z.wind+z.duration)continue;
    const y=z.y??FLOOR-z.h/2;
    if(Math.abs(p.x-z.x)<z.w/2+9&&p.y>y-z.h/2&&p.y-p.h<y+z.h/2)hitPlayer(z.x);
  }
  zones=zones.filter(z=>z.t<z.wind+z.duration);
}
function hasReleasedAttacks(){
  const mp=engine.mp;
  return shots.length>0||zones.length>0||bombs.length>0||fx.length>0||
    gasAge<GAS_DURATION||powerDelay>0||electric>0||
    mp.co_m.some(projectile=>projectile.c===PIKACHU_ELECTRIC)||
    mp.co_jm.some(projectile=>projectile.c>0);
}
function ease(t){return t*t*(3-2*t)}
function updateBombs(dt){
  for(const bomb of bombs){
    if(bomb.phase==='burst'){
      bomb.age+=dt;
      continue;
    }
    bomb.x+=bomb.vx*dt;
    if(bomb.x<32||bomb.x>W-32){
      bomb.x=clamp(bomb.x,32,W-32);
      bomb.vx*=-.40;
    }
    bomb.rotation+=bomb.vx*dt/32;
    if(bomb.phase==='roll'){
      bomb.vx*=Math.pow(.12,dt);
      if(Math.abs(bomb.vx)<16){
        bomb.phase='burst';bomb.age=0;
        for(let i=0;i<BLAST_DIRECTIONS;i++){
          const angle=i*2*Math.PI/BLAST_DIRECTIONS;
          fire(bomb.x,bomb.y,Math.cos(angle)*265,Math.sin(angle)*265,'blast');
        }
        sparks(bomb.x,bomb.y,'#ffca77',38);
      }
    }else{
      bomb.vy+=765*dt;
      bomb.y+=bomb.vy*dt;
      if(bomb.y>=FLOOR-32){
        bomb.y=FLOOR-32;
        if(bomb.phase==='fall'){
          bomb.phase='bounce';
          bomb.vy=-132;
          bomb.vx*=.65;
          sparks(bomb.x,FLOOR-2,'#b9aa9b',16);
        }else{
          bomb.phase='roll';
          bomb.vy=0;
          sparks(bomb.x,FLOOR-2,'#b9aa9b',8);
        }
      }
    }
    if(bomb.phase!=='burst'&&Math.abs(p.x-bomb.x)<40&&p.y>bomb.y-32&&p.y-p.h<bomb.y+32){
      hitPlayer(bomb.x);
    }
  }
  bombs=bombs.filter(bomb=>bomb.phase!=='burst'||bomb.age<.42);
}
function startEscape(){
  if(state!=='play')return;
  state='lose';
  p.hp=0;
  near=0;
  attack=null;
  escape={t:0,x:b.x-b.dir*CHAIN_HAND_X,y:b.y,tip:CEILING};
}
function advanceEscape(dt){
  if(!escape)return;
  escape.t+=dt;
  if(escape.t<CHAIN_DROP){
    const progress=escape.t/CHAIN_DROP;
    escape.tip=CEILING+(escape.y-CHAIN_HAND_HEIGHT-CEILING)*progress*progress;
    return;
  }
  const progress=clamp((escape.t-CHAIN_DROP)/CHAIN_LIFT,0,1);
  const eased=progress*progress*(3-2*progress);
  b.y=escape.y+(CEILING-4-escape.y)*eased;
  escape.tip=b.y-CHAIN_HAND_HEIGHT;
}
function drawChain(x,tip){
  const height=Math.round(tip-CEILING);
  if(height<=0)return;
  const first=height%32||32;
  let remaining=height;
  let y=CEILING;
  // Start with the partial tile so the links travel upward with the boss.
  sprite('chain',0,32-first,8,first,x-4,y);
  remaining-=first;y+=first;
  while(remaining>0){
    sprite('chain',0,0,8,32,x-4,y);
    remaining-=32;y+=32;
  }
}
function checkBossGenerator(priorX){
  if(Math.abs(b.x-generator)>36&&Math.abs(priorX-generator)>36)b.generatorVisit=false;
  const crossed=Math.min(priorX,b.x)<=generator+14&&Math.max(priorX,b.x)>=generator-14;
  if(b.generatorVisit||b.y<FLOOR-1||(attack?.type==='fly'||(attack?.type==='guard'&&attack.t>=attack.wind+GUARD_DASH))||!crossed)return;
  b.generatorVisit=true;
  b.generatorStop=.4;
  if(Math.random()<1/3)power();
}
function box(x,y,w,h,color){ctx.fillStyle=color;ctx.fillRect(Math.round(x),Math.round(y),w,h)}
function sprite(key,sx,sy,sw,sh,x,y,w=sw,h=sh){
  const img=art[key];if(img.complete&&img.naturalWidth)ctx.drawImage(img,sx,sy,sw,sh,Math.round(x),Math.round(y),w,h);
}
function line(points,color,width=1){
  for(let i=1;i<points.length;i++){
    let [x,y]=points[i-1].map(Math.round);
    const [endX,endY]=points[i].map(Math.round);
    const dx=Math.abs(endX-x),dy=-Math.abs(endY-y);
    const sx=x<endX?1:-1,sy=y<endY?1:-1;
    let error=dx+dy;
    while(true){
      box(x,y,width,width,color);
      if(x===endX&&y===endY)break;
      const step=2*error;
      if(step>=dy){error+=dy;x+=sx}
      if(step<=dx){error+=dx;y+=sy}
    }
  }
}
function noise(i){const value=Math.sin(i*127.1+31.7)*43758.5453;return value-Math.floor(value)}
function bolt(x,lo,hi,color='#b5fbff'){
  const frame=Math.floor(time*32);
  const points=Array.from({length:19},(_,i)=>[
    x+(i===0||i===18?0:Math.floor(noise(x+i*5+frame*12)*15)-7),lo+(hi-lo)*i/18
  ]);
  line(points,'#2d54896b',4);
  line(points,'#589dff',2);
  line(points,color);
  for(let i=3;i<points.length-1;i+=4){
    const [px,py]=points[i],dx=i%3===0?-1:1;
    line([[px,py],[px+dx*6,py+4],[px+dx*10,py+3]],'#5dd6ff');
    box(px+dx*13,py+7,1,1,'#a7faff');
  }
}
function drawMine(zone){
  const {x,t,wind,duration,w,h}=zone;
  if(t<wind){
    const pulse=Math.floor(t*12)%2;
    sprite('bomb',0,0,64,64,x-7,FLOOR-9,14,9);
    box(x-2,FLOOR-8,4,3,pulse?'#ff8c59':'#ffe3a0');
    for(let i=-Math.floor(w/10);i<=Math.floor(w/10);i++){
      box(x+i*5,FLOOR-1,2,1,pulse?'#b56b51':'#e7a274');
    }
    return;
  }
  const age=clamp((t-wind)/duration,0,1);
  const pulse=Math.sin(Math.PI*Math.sqrt(age));
  const centerY=FLOOR-4;
  for(let i=0;i<12;i++){
    const angle=Math.PI+(i+.5)*Math.PI/12;
    const spread=.3+age*.7;
    const px=x+Math.cos(angle)*w*.48*spread;
    const py=centerY+Math.sin(angle)*h*.93*spread;
    const r=Math.max(1,Math.round((3+noise(i)*7)*pulse));
    for(let row=-r;row<=r;row++){
      const half=Math.round(Math.sqrt(r*r-row*row));
      if(py+row>=FLOOR)continue;
      const color=age<.36?(i%3===0?'#f8a456':'#eb693f'):i%2?'#584d60':'#444253';
      box(px-half,py+row,half*2+1,1,color);
    }
    if(age<.42){
      box(px-1,py-2,3,2,'#fff0b0');
      box(px,py-3,1,1,'#fffbe4');
    }
  }
  for(let i=0;i<24;i++){
    const angle=Math.PI+i*2.39996%Math.PI;
    const spread=(.19+noise(i+50)*.81)*age;
    const px=x+Math.cos(angle)*w*.65*spread;
    const py=centerY+Math.sin(angle)*h*1.2*spread;
    box(px,py,age<.45?2:1,1,age<.55?'#ffe19a':'#9a6758');
  }
}
function text(value,x,y,size=13,color='#f0f1fa',align='left'){
  ctx.font='bold '+size+'px system-ui,sans-serif';ctx.fillStyle=color;ctx.textAlign=align;ctx.fillText(value,x,y);
}
function background(){
  for(const x of columns){
    box(x-5,CEILING,10,FLOOR-CEILING,'#282e3c');
    box(x-3,CEILING,1,FLOOR-CEILING,'#6d7887');
    box(x+3,CEILING,1,FLOOR-CEILING,'#3b4656');
    if(powerDelay>0)for(let y=CEILING+22;y<FLOOR;y+=17)
      box(x+(Math.floor(time*80+y)%5)-2,y,1,1,'#e5da93');
    if(electric>0)bolt(x,CEILING,FLOOR);
  }
  box(generator-22,FLOOR-37,44,36,'#1b2031');
  sprite('map',384,192,32,32,generator-20,FLOOR-36,40,36);
  box(generator-13,FLOOR-27,26,16,'#121626');
  box(generator-9,FLOOR-23,18,8,electric>0?'#9cffff':powerDelay>0?'#fff0a2':genLock>0?'#e9ae59':'#61e6ab');
  if(near>.28&&guardLock===0){box(generator-20,FLOOR-45,40,3,'#3d3f48');box(generator-20,FLOOR-45,40*Math.min(1,near/1.4),3,'#fc83a9')}
  text('発電装置',generator,FLOOR-51,11,'#c7eee7','center');
}
function drawWave(s){
  const direction=Math.sign(s.vx);
  const points=[];
  for(let i=0;i<29;i++){
    const fade=1-i/29;
    const x=s.x-direction*(i-4);
    const height=fade*(4+10*Math.pow(Math.sin(i*.38+time*26),2));
    const y=FLOOR-height;
    points.push([x,y]);
    box(x,FLOOR-2,1,1,'#be704c');
    if(i%2===0)box(x,y+2,1,Math.max(1,Math.round(height*.46)),'#b8755688');
    if(i%4===0)box(x,y-2-noise(i+Math.floor(time*25))*5,1,1,'#dca27b');
  }
  line(points,'#f8b176');
  line(points.slice(0,10),'#fff1bb');
}
function drawBomb(bomb){
  if(bomb.phase==='burst'){
    const t=bomb.age/.42;
    const radius=6+39*t;
    ctx.globalAlpha=1-t;
    for(let i=0;i<52;i++){
      const angle=i*Math.PI*2/52;
      box(bomb.x+Math.cos(angle)*radius,bomb.y+Math.sin(angle)*radius*.86,2,1,
        i%3?'#ff9c62':'#fff0a6');
    }
    ctx.globalAlpha=1;
    return;
  }
  ctx.save();
  ctx.translate(Math.round(bomb.x),Math.round(bomb.y));
  ctx.rotate(bomb.rotation);
  sprite('bomb',0,0,64,64,-32,-32);
  ctx.restore();
}
function drawEffects(){
  if(gas>0){
    const edge=Math.round(FLOOR-gas);
    box(0,edge,W,FLOOR-edge,'#355b3bc9');
    for(let x=0;x<W;x+=2){
      const phase=x*.081+time*11;
      const crest=Math.round((1+Math.sin(phase))*2);
      box(x,edge+crest,2,1,'#9de17b');
      box(x,edge+crest+1,2,2,'#6eb958a6');
    }
    for(let i=0;i<180;i++){
      const x=(noise(i)*W+time*(13+noise(i+1)*36))%W;
      const y=edge+4+noise(i+63)*Math.max(0,gas-6);
      box(x,y,1+(i%4===0),1,i%3===0?'#d2f9a47e':'#86be666c');
    }
  }
  for(const z of zones){
    const live=z.t>=z.wind,y=z.y??FLOOR-z.h/2,left=z.x-z.w/2;
    if(z.kind==='mine'){
      drawMine(z);
      continue;
    }
    if(z.kind==='guardArc'){
      if(live){
        box(left,CEILING,z.w,z.h,'#3d92ea61');
        box(z.x-11,CEILING,22,z.h,'#8ecbf268');
        for(const offset of [-11,0,11])bolt(z.x+offset,CEILING,FLOOR,offset?'#9be5ff':'#f6fcff');
        for(let i=0;i<12;i++){
          const u=(noise(z.x+i)+time*(.6+i*.08))%1;
          box(z.x+(noise(i*7+z.x)-.5)*z.w,CEILING+u*z.h,2,4,'#d4f8ff');
        }
      }else{
        box(left,CEILING,z.w,z.h,'#3870dd33');
        for(const edge of [left,left+z.w-2])box(edge,CEILING,2,z.h,'#9fe6ff9c');
        box(left,FLOOR-5,z.w,4,'#81cfff');
      }
      continue;
    }
    if(live){
      box(left,y-z.h/2,z.w,z.h,'#d9509b36');
    }else{
      for(let x=left;x<left+z.w;x+=6)box(x,y-z.h/2,2,1,'#f47fae8c');
    }
    if(z.kind==='arc'&&live)bolt(z.x,CEILING,FLOOR,'#ffd5f5');

  }
  if(attack&&attack.t<attack.wind){
    if(attack.type==='gas'){
      box(0,FLOOR-5,W,5,'#a1f46877');
      for(let x=0;x<W;x+=32)box(x,FLOOR-7,16,3,'#b0ed69');
    }
    if(attack.type==='rain'||attack.type==='overload'){
      const markers=attack.type==='rain'?[p.x]:attack.spots;
      for(const x of markers){box(x-9,CEILING,18,FLOOR-CEILING,'#ed55a52f');box(x-9,CEILING,18,4,'#ff77b1')}
    }
  }
  for(const s of shots){
    if(s.kind==='wave'){drawWave(s);continue}
    if(s.kind==='flightBomb'){
      sprite('bomb',0,0,64,64,s.x-8,s.y-8,16,16);
      continue;
    }
    if(s.kind==='blast'){
      const points=Array.from({length:8},(_,i)=>[
        s.x-s.vx*i*.007,
        s.y-s.vy*i*.007+Math.sin(i*2+time*43)*i*.46
      ]);
      line(points,'#bc5436',3);
      line(points.slice(0,5),'#ffb369',2);
      box(s.x,s.y,2,2,'#fff4c2');
      continue;
    }
    for(let k=1;k<=5;k++){
      const x=s.x-s.vx*k*.009,y=s.y-s.vy*k*.009;
      box(x,y,k<=2?2:1,1,s.kind==='reflected'?(k<=2?'#fff4ad':'#f5ab55a0'):(k<=2?'#b2efff':'#5e90d2a0'));
    }
    const rows=[5,8,10,10,10,8,5];
    rows.forEach((width,i)=>box(s.x-Math.floor(width/2),s.y+i-3,width,1,i<3?'#728598':'#435369'));
    box(s.x-3,s.y-2,4,1,'#afd2e3');
    box(s.x-3,s.y-1,2,1,'#e8f8ff');
    line([[s.x-7,s.y+1],[s.x-4,s.y-3],[s.x,s.y+2],[s.x+5,s.y-2],[s.x+7,s.y]],s.kind==='reflected'?'#ffe68e':'#9be9ff');

  }
}
const attackFrames={
  volley:'fire', gas:'crouch', turtles:'crouch', charge:'charge',
  dash:'dash', ricochet:'fire', mines:'crouch', fly:'hover',
  wave:'crouch', rain:'charge', overload:'charge'
};
const lateAttackFrames={dash:'lateDash',fire:'lateFire',crouch:'lateCrouch',charge:'lateCharge'};
function fighterFrame(){
  const latePhase=b.hp<=3;
  if(!b.hp)return 'lateRecoil';
  if(escape){
    if(escape.t<CHAIN_DROP)return latePhase?'lateIdle':'idle';
    return latePhase?'lateChain':'chainHold';
  }
  if(b.inv>.32)return latePhase?'lateRecoil':'recoil';
  if(!attack){
    if(b.walking){
      const frames=walkFrames[latePhase?1:0];
      return frames[Math.floor(b.walkDistance/WALK_FRAME_DISTANCE)%frames.length];
    }
    if(shield>0)return latePhase?'lateCharge':'charge';
    return latePhase?'lateIdle':'idle';
  }
  const activeTime=attack.t-attack.wind;
  if(attack.type==='guard'){
    if(activeTime<GUARD_DASH)return latePhase?'lateDash':'dash';
    if(activeTime>=GUARD_DASH+GUARD_JUMP)return latePhase?'lateCrouch':'crouch';
    return latePhase?'lateJump':'jump';
  }
  if(attack.type==='chainBomb'){
    return activeTime<1.02?'lateChain':'lateFire';
  }
  const frame=attack.type==='fly'&&activeTime<0?'crouch':attackFrames[attack.type];
  if(!latePhase)return frame??'idle';
  return lateAttackFrames[frame]??'lateIdle';
}
function drawFighters(){
  if(tank){
    ctx.save();ctx.translate(tank.x,tank.y);ctx.rotate(tank.angle);
    sprite('tank',0,0,18,40,-9,-20);ctx.restore();
  }
  if((b.hp>0||b.inv>0)&&(escape||b.inv<=0||Math.floor(time*23)%3!==0)){
    const active=b.hp>0&&shield>0&&!escape;
    if(active){
      const tick=Math.floor(time*31);
      for(let i=0;i<28;i++){
        const angle=i*2.4+time*1.4;
        const x=b.x+Math.cos(angle)*(19+noise(i+tick)*14);
        const y=b.y-28+Math.sin(angle)*29;
        box(x,y,1+(i%7===0),1,i%3===0?'#fff9b8':'#f1bc6aaa');
      }
      for(let k=0;k<5;k++){
        const x=b.x+Math.sin(k*17+time*12)*31,y=b.y-13-k*9;
        line([[x,y],[x+5,y-3],[x+3,y+4],[x+9,y]],'#fff4a2',1);
      }
    }
    ctx.save();
    if(escape){ctx.beginPath();ctx.rect(0,CEILING,W,FLOOR-CEILING);ctx.clip()}
    ctx.translate(Math.round(b.x),Math.round(b.y));ctx.scale(-b.dir,1);
    const frame=fighterFrame();
    const pose=art[frame].naturalWidth?frame:b.hp>3?'boss':'body';
    sprite(pose,0,0,64,64,-34,-64);ctx.restore();
    if(attack?.type==='fly'&&!escape){
      const tankX=b.x-b.dir*17;
      const tankY=b.y-23;
      const length=Math.min(FLOOR-tankY,56);
      for(let j=0;j<24;j++){
        const drift=(j*7+time*145)%56;
        if(drift>length)continue;
        const x=tankX+(noise(j)-.5)*(7+drift*.51);
        box(x,tankY+drift,drift<15?3:2,1,drift<18?'#d6f5ff':drift<35?'#8bd8ff':'#5882ad');
      }
      line([[tankX-3,tankY],[tankX,tankY+8],[tankX+3,tankY]],'#d6f5ff');
    }
  }
}

const params={
  filename_pattern:'assets/g_ele.png',
  filename_haikei:'assets/invisible.png',
  mcs_haikei_visible:'2',
  backcolor_red:'16',backcolor_green:'20',backcolor_blue:'29',
  filename_mapchip:'assets/c_g_ele.webp',
  filename_title:'assets/t_g_e.png',
  filename_ending:'assets/clear.webp',
  filename_gameover:'assets/gameover.png',
  layer_mode:'2', score_v:'2', boss_name:'CANNON', boss2_name:'CANNON',
  boss2_type:'7', boss_destroy_type:'2', boss_destroy:'2', boss_hp_max:String(MAX_HP),
  j_tokugi:'1', j_tail_hf:'1', j_fire_equip:'2', j_fire_type:'3',
  time_max:'0', pause_switch:'2', game_speed:String(GAME_SPEED),
  stage_max:'1', se_switch:'2', scorecolor_red:'225',scorecolor_green:'226',scorecolor_blue:'242',
  ...stageMap
};
function playFrame(graphics,mode,viewX,viewY,jss){
  api=jss;
  if(engine.mp.ml_mode===110)return;
  if(mode!==101&&mode!==150){state='title';scoreHud.hidden=true;return}
  if(state==='title'){
    start();
    setupIronShots();
    scoreHud.hidden=false;
    api.setMyMaxHP(PLAYER_MAX_HP);
    engine.mp.score_v=false;
    // マップの T が設定したボス戦用のスクロールロックを解除する。
    // 横は通常ステージの追従処理に任せ、縦だけ上下限を同じ値にする。
    engine.mp.sl_step=0;
    const viewWidth=graphics._ctx.canvas.width;
    api.setScrollAreaReal(LEFT,FIXED_VIEW_Y,LEFT+W-viewWidth,FIXED_VIEW_Y);
    engine.mp.maps.wy=FIXED_VIEW_Y;
    const nativeBoss=engine.mp.co_b;
    nativeBoss.c=210; // カイオールの攻撃状態。攻撃内容は boss2_type 7 で停止。
    nativeBoss.checkCollision=()=>{};
    nativeBoss.showBossHPGauge=()=>{};
    if(!invisible)invisible=api.newImageOnLoad('assets/invisible.png');
  }
  api.setBossObjectImage(invisible,0,0);
  if(state==='play'){
    api.setBossXReal(b.x-16+LEFT);
    api.setBossYReal(ORIGIN+b.y-32);
  }
  if(state==='play'&&api.getMyHP()>0&&engine.mp.co_j.c<200)checkIronShots();
  for(let step=0;step<4;step++)update(FRAME_SECONDS/4);
  // 決着後は残弾の着弾や爆発まで描いてから、標準の結果画面に渡す。
  if(state==='win'&&!victorySent){
    engine.mp.j_muteki_c=Math.max(2,engine.mp.j_muteki_c);
    if(!hasReleasedAttacks()){
      victorySent=true;
      api.setBossHP(0);
    }
  }
  const player=engine.mp.co_j;
  if(state==='lose'&&player.c===210&&player.c1>=15&&
     (escape.t<CHAIN_DROP+CHAIN_LIFT||hasReleasedAttacks())){
    player.c1=15;
  }
  scoreValue.textContent=api.getScore();
  highValue.textContent=Math.max(api.getHighscore(),api.getScore());
  ctx=graphics._ctx;
  ctx.save();
  ctx.imageSmoothingEnabled=false;
  ctx.translate(LEFT-viewX,ORIGIN-viewY);
  ctx.beginPath();
  ctx.rect(0,0,W,FLOOR+TILE);
  ctx.clip();
  background();
  drawEffects();
  for(const bomb of bombs)drawBomb(bomb);
  if(escape)drawChain(escape.x,escape.tip);
  if(attack?.type==='chainBomb'&&attack.t>=attack.wind){
    const elapsed=attack.t-attack.wind;
    const drop=ease(clamp(elapsed/.38,0,1));
    const retract=ease(clamp((elapsed-1.02)/.25,0,1));
    const grip=b.y-CHAIN_HAND_HEIGHT;
    drawChain(b.x-b.dir*CHAIN_HAND_X,CEILING+(grip-CEILING)*drop*(1-retract));
  }
  drawFighters();
  for(const f of fx){ctx.globalAlpha=Math.max(0,f.life/f.max);box(f.x,f.y,f.size,f.size,f.color)}
  ctx.restore();
  // 標準のHP表示を、攻撃エフェクトの描画後に重ねます。
  api.showMyHP('HP');
  engine.mp.drawScore();
  engine.mp.j_hp_v=false;
  box(325,11,177,24,'#171b2bee');
  text('キャノン',331,27,11);
  for(let i=0;i<MAX_HP;i++)box(385+i*9,20,7,7,i<b.hp?(b.hp<=3?'#ffbd66':'#ef5b9e'):'#465265');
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
