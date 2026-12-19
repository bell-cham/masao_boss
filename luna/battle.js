(() => {
"use strict";

const TILE = 32, COLS = 30, WIDTH = COLS * TILE;
const TOP_ROW = 20, FLOOR_ROW = 29, FLOOR = 288, ORIGIN = 960, LEFT = 32;
const DT = .042, PLAYER_HP = 10, BOSS_HP = 20, LATE_HP = 6, HOME = 900;
const IRON_SPEED = 16, IRON_RANGE = 2 * TILE;
const FIRE_RANGE = 10 * TILE, DRINK_LIMIT = 3, DRINK_BREAK = 2, DEFEAT_BLINK = .88;
const BREATH_TIME = .86;
const CYAN = "#82eaff", WHITE = "#dcfbff", BLUE = "#4f8eff";
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const mix = (a, b, t) => a + (b - a) * t;
const ceilingRow = col => col >= 28 ? 24 : col >= 26 ? 23 : col >= 23 ? 22 : col >= 19 ? 21 : 20;
const roof = x => TILE * (ceilingRow(Math.floor(clamp(x, 0, WIDTH - 1) / TILE)) - TOP_ROW + 1);
const safeRoof = x => Math.max(roof(x - 12), roof(x + 12));
const sprites = {};
for (const name of ["idle", "walk-a", "walk-b", "walk-c", "walk-d", "dash-a", "dash-b", "dash-c", "dash-d", "fly-a", "fly-b", "fly-c", "fly-d", "drink", "late-idle", "late-drink", "late-unmask", "late-gaze", "medusa", "unmask", "exit-a", "exit-b", "exit-c", "exit-d"]) {
  sprites[name] = new Image();
  sprites[name].src = "assets/" + name + ".png";
}
const hud = document.querySelector("#battle-hud");
const hpText = document.querySelector("#player-hp");
const bossText = document.querySelector("#boss-hp");
const meter = document.querySelector("#boss-meter");
const cue = document.querySelector("#status");

const normalMoves = ["lift", "drink", "hammer", "gaze", "breath", "bats", "dive", "comet", "ricochet"];
const lateMoves = ["quake", "columns", "firewall", "collapse", "rings", "glide", "counter"];
const moves = {
  lift: ["念動浮揚", .52, 2.0],
  drink: ["酒瓶", .46, 1.06],
  hammer: ["ピコピコハンマー", .59, .62],
  gaze: ["石化の眼光", 1.12, .46],
  breath: ["蒼炎の松明", .54, 1.46],
  bats: ["コウモリ召喚", .61, .56],
  quake: ["洞床鳴動", .65, 1.04],
  columns: ["追跡する光柱", .70, .80],
  firewall: ["双炎の障壁", .65, 1.44],
  collapse: ["天蓋崩落", .55, 1.55],
  glide: ["蒼翼の弾雨", .48, 2.35],
  dive: ["飛翔急襲", .42, 1.83],
  rings: ["蒼光の連環", .50, 1.10],
  comet: ["双尾彗星", .60, .84],
  ricochet: ["反響する光球", .46, .76]
};

let engine, api, invisible, battle, ctx;
function start() {
  battle = {
    time: 0, cooldown: 1.0, deck: [], extraDeck: [], action: null, shots: [], bats: [], fields: [], sparks: [],
    player: { x: 80, y: FLOOR, previousY: FLOOR, dir: 1 },
    boss: { x: 496, y: FLOOR, hp: BOSS_HP, dir: -1, vx: 0, stride: 0, drinks: 0, inv: 0, late: false },
    lift: null, stone: null, result: null, retreat: 0, resultSent: false, drinkBreak: null, cameraX: LEFT, dodge: null, dodgeDeck: [], dodgeCooldown: 0, landingSpeed: 0, groundHits: 0, groundShots: new Set(), counter: null
  };
  api.setMyMaxHP(PLAYER_HP);
  api.setFireRange(IRON_RANGE / IRON_SPEED);
  hud.hidden = false;
}

function installNativeHooks(mp) {
  if (mp.jmSet.caveHook) return;
  const fire = mp.jmSet;
  mp.jmSet = function (...args) {
    if (battle?.stone || battle?.result) return;
    const slot = this.co_jm.slice(0, 2).find(shot => shot.c <= 0);
    fire.apply(this, args);
    if (slot && (slot.c === 101 || slot.c === 106)) {
      slot.vx = Math.sign(slot.vx) * IRON_SPEED;
      if (!battle) return;
      if (battle.groundShots.delete(slot)) battle.groundHits = 0;
      if (playerOnGround()) battle.groundShots.add(slot);
    }
  };
  mp.jmSet.caveHook = true;
  const moveView = mp.moveViewPosition;
  mp.moveViewPosition = function (...args) {
    moveView.apply(this, args);
    if (!battle || battle.result === "lose") return;
    const width = this.gg.di.width;
    const player = this.co_j.x + 16;
    const boss = LEFT + battle.boss.x;
    const maxX = LEFT + WIDTH - width;
    const margin = 45;
    const minPlayerX = clamp(player - width + margin, LEFT, maxX);
    const maxPlayerX = clamp(player - margin, LEFT, maxX);
    const minBothX = Math.max(minPlayerX, boss - width + margin);
    const maxBothX = Math.min(maxPlayerX, boss - margin);
    let target;
    if (battle.drinkBreak || battle.counter) {
      target = clamp(battle.cameraX, minPlayerX, maxPlayerX);
    } else if (minBothX <= maxBothX) {
      target = clamp(battle.cameraX, minBothX, maxBothX);
    } else {
      const offset = player >= boss ? .76 : .24;
      target = clamp(player - width * offset, minPlayerX, maxPlayerX);
    }
    const scroll = clamp((target - battle.cameraX) * .18, -8, 8);
    battle.cameraX = clamp(battle.cameraX + scroll, minPlayerX, maxPlayerX);
    this.maps.wx = Math.round(battle.cameraX);
    this.co_j.wx = this.co_j.x - this.maps.wx;
  };
  const die = mp.jShinu;
  mp.jShinu = function (type) {
    // 標準の下向きトゲを使い、接触時だけ即死を1ダメージに置き換える。
    if (type === 1 && battle && this.maps.getBGCode(this.co_j.x + 15, this.co_j.y + 15) === 6) {
      if (battle.result === "win") return;
      if (!battle.result) this.setMyHPDamage(1);
      battle.lift = null;
      this.co_j.y = Math.min(ORIGIN + FLOOR - TILE, this.co_j.y + TILE);
      this.co_j.vy = 42;
      if (api.getMyHP() > 0 || battle.result) return;
      type = 2;
    }
    die.call(this, type);
  };
}

function burst(x, y, count = 16, color = CYAN) {
  for (let i = 0; i < count; i++) {
    const angle = Math.random() * Math.PI * 2, speed = 20 + Math.random() * 185;
    battle.sparks.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 30,
      life: .29 + Math.random() * .48, color, size: i % 4 === 0 ? 3 : 2 });
  }
}
function damagePlayer(knockback = 0, amount = 1) {
  if (battle.result || api.getMyHP() <= 0) return;
  const hp = api.getMyHP();
  api.setMyHPDamage(amount);
  if (api.getMyHP() < hp) {
    burst(battle.player.x, battle.player.y - 16, 12);
    if (knockback && api.getMyHP() > 0) {
      if (battle.stone) battle.stone.push = knockback * 130;
      else {
        api.setMyVX(knockback * 115);
        api.setMyVY(-122);
      }
    }
  }
  if (api.getMyHP() <= 0) api.setMyMiss(2);
}
function hitBoss() {
  const b = battle.boss;
  if (b.inv > 0 || battle.result || battle.counter || battle.drinkBreak) return false;
  b.hp--;
  b.inv = .39;
  burst(b.x, b.y - 29, 22, WHITE);
  if (!b.late && b.hp <= LATE_HP) {
    b.late = true;
    battle.deck = [];
    burst(b.x, b.y - 37, 62);
  }
  if (!b.hp) {
    engine.mp.j_muteki_c = 0;
    end("win");
  }
  else api.setBossHP(b.hp);
  return true;
}
function end(result) {
  if (battle.result) return;
  battle.result = result;
  battle.action = null;
  battle.lift = null;
  battle.stone = null;
  battle.drinkBreak = null;
  battle.dodge = null;
  if (battle.counter) {
    const b = battle.boss;
    b.x = battle.counter.origin;
    burst(b.x, b.y - 28, 34, CYAN);
    battle.counter = null;
  }
}
function pickMove() {
  const b = battle.boss;
  const deck = b.hp <= LATE_HP && (battle.turn = (battle.turn ?? 0) + 1) % 2 ? battle.extraDeck : battle.deck;
  const pool = deck === battle.extraDeck ? lateMoves : normalMoves;
  if (!deck.length) {
    deck.push(...pool);
    for (let i = deck.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [deck[i], deck[j]] = [deck[j], deck[i]];
    }
  }
  return deck.pop();
}
function beginMove(key) {
  if (key === "counter") {
    if (battle.boss.hp <= LATE_HP) beginCounter();
    return;
  }
  const b = battle.boss, p = battle.player;
  const [label, wind, active] = moves[key];
  b.dir = Math.sign(p.x - b.x) || b.dir;
  battle.action = { key, label, wind, active, t: 0, target: p.x, dir: b.dir, started: false, thrown: false };
}

function projectile(kind, x, y, vx, vy, life, gravity = 0) {
  battle.shots.push({ kind, x, y, vx, vy, life, gravity, angle: 0 });
}
function aimOffset(perDrink) {
  return (Math.random() * 2 - 1) * battle.boss.drinks * perDrink;
}

function aimed(kind, speed, lift = 0, gravity = 0) {
  const b = battle.boss, p = battle.player, x = b.x + b.dir * 20, y = b.y - 39;
  const angle = Math.atan2(p.y - 15 - y, p.x - x) + aimOffset(.049);
  projectile(kind, x, y, Math.cos(angle) * speed, Math.sin(angle) * speed - lift, 3.5, gravity);
}
const flyingMoves = new Set(["glide", "dive"]);
const orbMoves = new Set(["rings", "comet", "ricochet"]);
const radii = { orb: 9, comet: 16, bounce: 10, shard: 5, thrownHammer: 10, counterOrb: 10 };

function fan(kind, x, y, angle, count, spacing, speed, life = 2.8) {
  for (let i = 0; i < count; i++) {
    const aimedAngle = angle + (i - (count - 1) / 2) * spacing;
    projectile(kind, x, y, Math.cos(aimedAngle) * speed, Math.sin(aimedAngle) * speed, life);
  }
}

function fly(a, t) {
  const b = battle.boss, p = battle.player;
  const dive = a.key === "dive";
  const rise = .45;
  const landing = dive ? 1.15 : a.active - .43;
  if (t < landing) {
    if (dive && t < .83) a.target = p.x + a.aimOffset;
    walkBoss(dive ? a.target : a.flightTarget, dive ? 253 : 160, 0);
  }
  const clearance = x => FLOOR - safeRoof(x) - 69;
  const ahead = b.x + b.dir * 52;
  const height = Math.min(dive ? 132 : 112, clearance(b.x), mix(clearance(b.x), clearance(ahead), .75));
  const altitude = clamp(Math.min(t / rise, (landing + .37 - t) / .37), 0, 1);
  const desiredY = FLOOR - Math.max(0, height) * altitude;
  b.y = Math.max(safeRoof(b.x) + 64, mix(b.y, desiredY, .48));
  if (altitude > 0) {
    burst(b.x - b.dir * 18, b.y - 35, 3);
    if (!dive && t > rise && t < landing && t >= (a.volley ?? 0)) {
      a.volley = t + .30;
      const angle = clamp(Math.atan2(p.y - b.y + 18, p.x - b.x) + aimOffset(.049), .19, Math.PI - .19);
      fan("orb", b.x, b.y - 18, angle, 3, .24, 185);
    }
  }
  if (dive && !a.landed && t >= landing + .47) {
    a.landed = true;
    burst(b.x, FLOOR - 5, 64);
    battle.fields.push({ kind: "shatter", x: b.x, y: FLOOR - 5, life: .7, max: .7 });
    for (const dir of [-1, 1]) projectile("wave", b.x, FLOOR - 11, dir * 295, 0, 2.4);
  }
}

function breathLength(b, dir, elapsed) {
  const progress = clamp(elapsed / .49, 0, 1);
  const wallDistance = dir > 0 ? WIDTH - TILE - b.x : b.x;
  return Math.min(FIRE_RANGE * progress, wallDistance);
}

function breathe(a, elapsed) {
  const b = battle.boss, p = battle.player, delta = (p.x - b.x) * a.dir;
  const length = breathLength(b, a.dir, elapsed);
  const tip = clamp((1 - delta / Math.max(1, length)) * 3, 0, 1);
  if (delta > 4 && delta < length &&
      Math.abs((p.y - 16) - (b.y - 26)) < 12 + 12 * tip) damagePlayer();
}
function runHammer(a) {
  const b = battle.boss, p = battle.player;
  const dx = p.x - b.x;
  a.hammerPhase ??= "approach";

  if (a.hammerPhase === "approach") {
    if (Math.abs(dx) <= 39) {
      a.dir = b.dir = Math.sign(dx) || a.dir;
      a.hammerPhase = "swing";
      a.t = 0;
    } else if (a.t < 2.25) {
      a.dir = Math.sign(dx);
      walkBoss(p.x, 257 + Math.min(110, b.drinks * 20), 37);
    } else {
      a.hammerPhase = "swing";
      a.t = 0;
    }
  } else if (a.hammerPhase === "swing") {
    if (a.t >= .13 && !a.impact) {
      const inFront = dx * a.dir >= 0 && Math.abs(dx) <= 58 && p.y >= b.y - 46 && p.y <= b.y + 30;
      if (!inFront) {
        a.thrown = true;
        b.dir = Math.sign(dx) || a.dir;
        a.hammerPhase = "recover";
        a.t = 0;
        const y = b.y - 42;
        const angle = Math.atan2(p.y - 16 - y, dx) + aimOffset(.049);
        projectile("thrownHammer", b.x, y, 315 * Math.cos(angle), 315 * Math.sin(angle), 1.2, 155);
        burst(b.x, y, 16);
        return;
      }
      a.impact = true;
      const x = b.x + a.dir * 38;
      battle.fields.push({ kind: "hammer", x, y: b.y - 12, life: .26, max: .26 });
      burst(x, b.y - 17, 22);
    }
    if (a.impact && a.t < .28 && !a.connected && dx * a.dir > 0 &&
        Math.abs(dx) < 63 && p.y >= b.y - 46) {
      a.connected = true;
      damagePlayer(a.dir);
    }
    if (a.t >= .30) {
      a.hammerPhase = "recover";
      a.t = 0;
    }
  } else if (a.t >= .34) {
    battle.action = null;
    battle.cooldown = b.late ? .57 : .86;
  }
}

function runMove(a) {
  const b = battle.boss, p = battle.player;
  a.t += DT;
  if (a.key === "hammer") {
    runHammer(a);
    return;
  }
  const t = a.t - a.wind;
  if (t < 0) return;
  if (!a.started) {
    a.started = true;
    const x = b.x + a.dir * 18, y = b.y - 37;
    burst(x, y, a.key === "drink" ? 8 : 28);
    switch (a.key) {
      case "lift":
        if (!battle.stone) battle.lift = { age: 0, from: p.y };
        break;
      case "gaze":
        if ((p.x - b.x) * a.dir > 0 && p.dir === -a.dir) {
          battle.lift = null;
          battle.stone = { time: 5, x: p.x, y: p.y, frame: clamp(engine.mp.co_j.pt, 100, 109), dir: p.dir };
          burst(p.x, p.y - 15, 38, "#c0e6ed");
        }
        break;
      case "bats":
        for (const offset of [-1, 0, 1]) {
          battle.bats.push({ x: b.x + offset * 24, y: b.y - 55 - Math.abs(offset) * 14,
            vx: offset * 43, vy: -32, life: 8, phase: offset * 2 });
        }
        break;
      case "glide":
      case "dive":
        a.aimOffset = a.key === "dive" ? aimOffset(9) : 0;
        a.flightTarget = clamp(b.x + a.dir * 275, 34, HOME - 22);
        break;
      case "rings":
        a.volley = 0;
        break;
      case "comet":
        aimed("comet", 210);
        break;
      case "ricochet":
        fan("bounce", x, y, Math.atan2(p.y - 18 - y, p.x - x) - .08 + aimOffset(.049), 3, .24, 182, 3.6);
        break;
      case "quake":
        battle.fields.push({ kind: "quake", x: b.x, y: FLOOR, life: 1.13, max: 1.13, delay: .43 });
        break;
      case "firewall":
        for (const dir of [-1, 1]) {
          battle.fields.push({ kind: "firewall", x: b.x, y: FLOOR, dir, life: 1.48, max: 1.48, delay: .29 });
        }
        break;
      case "collapse": {
        const target = a.target + aimOffset(10);
        const used = new Set(battle.fields.filter(f => f.kind === "collapse").map(f => f.col));
        for (const [offset, delay, height] of [[0, .43, 40], [-32, .51, 30], [32, .54, 34],
          [-128, .76, 35], [-96, .82, 28], [96, .79, 28], [128, .87, 36]]) {
          const col = clamp(Math.floor((target + offset) / TILE), 1, COLS - 2);
          if (used.has(col)) continue;
          used.add(col);
          const x = col * TILE + 16, top = roof(x);
          battle.fields.push({ kind: "collapse", col, x, top, y: top, height,
            phase: "warning", vy: 0, delay, life: 3.2, max: 3.2 });
        }
        break;
      }
      case "columns": {
        const target = a.target + aimOffset(10);
        for (const offset of [-144, -72, 0, 72, 144]) {
          battle.fields.push({ kind: "column", x: clamp(target + offset, 32, WIDTH - 64), y: FLOOR,
            life: 1.45, max: 1.45, delay: .34 + Math.abs(offset) / 560 });
        }
        break;
      }
    }
  }
  if (flyingMoves.has(a.key)) fly(a, t);
  if (a.key === "rings" && t >= a.volley && t < .78) {
    a.volley += .23;
    const angle = Math.atan2(p.y - b.y + 14, p.x - b.x) + aimOffset(.049);
    fan("orb", b.x + a.dir * 18, b.y - 32, angle, 7, .22, 150 + a.volley * 90);
  }
  if (a.key === "breath" && t < BREATH_TIME) breathe(a, t);
  if (!a.thrown && ((a.key === "drink" && t >= .67) || (a.key === "breath" && t >= BREATH_TIME))) {
    a.thrown = true;
    if (a.key === "drink") {
      b.drinks++;
      aimed("bottle", 205 + Math.min(76, b.drinks * 8), 101, 425);
    } else aimed("torch", 210, 82, 385);
  }
  if (t >= a.active) {
    b.y = FLOOR;
    battle.action = null;
    battle.cooldown = b.late ? .57 : .86;
    if (a.key === "drink" && b.drinks >= DRINK_LIMIT) {
      battle.drinkBreak = {
        phase: "leave", x: Math.max(-40, Math.min(b.x - 42, engine.mp.maps.wx - LEFT - 38)), remaining: DRINK_BREAK
      };
    }
  }
}

function walkBoss(target, speed, stop, leftLimit = 32) {
  const b = battle.boss, delta = target - b.x;
  if (!battle.result && !battle.drinkBreak) speed *= .83 + b.drinks * .055;
  if (Math.abs(delta) <= stop) return;
  b.dir = Math.sign(delta);
  const limit = b.dir > 0 ? HOME : leftLimit;
  const gap = Math.abs(delta) - stop;
  const remaining = Math.min(gap, Math.abs(limit - b.x));
  const eased = Math.min(speed, Math.max(42, remaining * 8));
  const previous = b.vx * b.dir;
  const pace = mix(Math.max(0, previous), eased, .56);
  const before = b.x;
  b.x = clamp(b.x + b.dir * Math.min(pace * DT, gap), leftLimit, HOME);
  b.stride += Math.abs(b.x - before);
}

function playerMotion() {
  const p = battle.player;
  p.previousY = p.y;
  p.x = clamp(api.getMyXReal() + 16 - LEFT, 16, WIDTH - 48);
  p.y = api.getMyYReal() + TILE - ORIGIN;
  p.dir = engine.mp.co_j.muki === 1 ? 1 : -1;
  if (battle.stone) {
    const stone = battle.stone;
    stone.time -= DT;
    if (stone.push) {
      stone.x = clamp(stone.x + stone.push * DT, 16, WIDTH - 49);
      stone.push *= .76;
      if (Math.abs(stone.push) < 5) stone.push = 0;
    }
    p.x = stone.x;
    p.y = stone.y;
    api.setMyXReal(LEFT + p.x - 16);
    api.setMyYReal(ORIGIN + p.y - TILE);
    api.setMyVX(0);
    api.setMyVY(0);
    if (stone.time <= 0) {
      burst(p.x, p.y - 14, 19);
      battle.stone = null;
    }
  } else if (battle.lift) {
    const lift = battle.lift;
    lift.age += DT;
    const ratio = clamp(lift.age / 1.35, 0, 1);
    const y = lift.from - 3 * TILE * ratio * ratio * (3 - 2 * ratio);
    p.y = Math.max(safeRoof(p.x) + TILE, y);
    api.setMyYReal(ORIGIN + p.y - TILE);
    api.setMyVY(0);
    if (lift.age >= 1.72) battle.lift = null;
  }
}
function playerOnGround() {
  return !battle.lift && api.getMyYReal() + TILE - ORIGIN >= FLOOR - 1 && api.getMyVY() === 0;
}

function beginCounter() {
  const b = battle.boss;
  battle.groundHits = 0;
  battle.groundShots.clear();
  battle.action = null;
  battle.dodge = null;
  battle.counter = { origin: b.x, age: 0, wave: 0, beams: [], gates: [] };
  burst(b.x, b.y - 33, 85, CYAN);
  burst(b.x, b.y - 24, 45, WHITE);
}

const COUNTER_END = 3.52;
const COUNTER_WAVES = [.30, .81, 1.32, 1.83, 2.34];
const COUNTER_FLASH = .34;

function advanceCounter() {
  const c = battle.counter, p = battle.player, b = battle.boss;
  c.age += DT;
  if (c.age >= COUNTER_WAVES[c.wave]) {
    const target = clamp(p.x, 48, WIDTH - 69);
    c.beams.push({ x: target, age: 0 });
    c.wave++;
  }
  for (const beam of c.beams) {
    beam.age += DT;
    if (!beam.fired && beam.age >= COUNTER_FLASH) {
      beam.fired = true;
      burst(beam.x, FLOOR - 8, 40, CYAN);
      burst(beam.x, roof(beam.x) + 19, 28, WHITE);
      fan("counterOrb", beam.x, FLOOR - 24, -Math.PI / 2, 11, .24, 278, .78);
      if (c.wave >= 3) {
        const dir = beam.x > WIDTH / 2 ? -1 : 1;
        c.gates.push({ x: beam.x, dir, age: 0 });
      }
    }
    if (beam.fired && beam.age < COUNTER_FLASH + .23 && Math.abs(p.x - beam.x) < 45) {
      damagePlayer(p.x < beam.x ? -1 : 1);
    }
  }
  c.beams = c.beams.filter(beam => beam.age < COUNTER_FLASH + .38);
  for (const gate of c.gates) {
    gate.age += DT;
    gate.x += gate.dir * 295 * DT;
    if (Math.abs(p.x - gate.x) < 23 && p.y >= FLOOR - 44) damagePlayer(gate.dir);
  }
  c.gates = c.gates.filter(gate => gate.age < .57);
  if (c.age >= COUNTER_END) {
    const candidates = [c.origin - 224, c.origin + 224].map(x => clamp(x, 50, HOME - 16))
      .filter(x => Math.abs(x - c.origin) > 100);
    b.x = candidates.reduce((best, x) => Math.abs(x - p.x) > Math.abs(best - p.x) ? x : best);
    b.y = FLOOR;
    b.dir = Math.sign(p.x - b.x) || b.dir;
    b.inv = .30;
    battle.cooldown = .46;
    battle.counter = null;
    battle.shots = battle.shots.filter(shot => shot.kind !== "counterOrb");
    burst(b.x, b.y - 32, 76, CYAN);
  }
}

function checkPlayerAttacks() {
  const b = battle.boss, mp = engine.mp;
  if (!playerOnGround() || battle.drinkBreak || battle.counter) {
    battle.groundHits = 0;
    battle.groundShots.clear();
  }
  for (const shot of battle.groundShots) {
    if (shot.c === 101 || shot.c === 106) continue;
    battle.groundShots.delete(shot);
    battle.groundHits = 0;
  }
  for (const shot of mp.co_jm) {
    if (shot.c !== 101 && shot.c !== 106) continue;
    const x = shot.x + 15 - LEFT, y = shot.y + 15 - ORIGIN;
    const intersects = (tx, ty, w, h) =>
      Math.max(x, x - shot.vx) >= tx - w && Math.min(x, x - shot.vx) <= tx + w && Math.abs(y - ty) < h;
    const bat = battle.bats.find(target => target.life > 0 && intersects(target.x, target.y, 13, 13));
    if (bat) {
      bat.life = 0;
      burst(bat.x, bat.y, 16);
      if (battle.groundShots.delete(shot)) battle.groundHits = 0;
    } else if (!battle.counter && (!battle.drinkBreak || battle.drinkBreak.phase === "return") &&
        intersects(b.x, b.y - 29, 19, 28)) {
      const groundedShot = battle.groundShots.delete(shot);
      if (battle.drinkBreak?.phase === "return") burst(x, y, 12, "#a2f2ff");
      else if (hitBoss() && groundedShot && !battle.result && ++battle.groundHits === 3) beginLongDodge();
    } else continue;
    shot.c = 0;
    mp.jm_kazu = Math.max(0, mp.jm_kazu - 1);
  }
}

function updateCollapse(f, age, p) {
  const map = engine.mp.maps, row = ceilingRow(f.col) + 11;
  if (f.phase === "warning") {
    if (age < f.delay) return;
    f.phase = "fall";
    f.removedTile = map.getBGCode(f.x + LEFT, ORIGIN + f.top + 12) === 6;
    if (f.removedTile) map.putBGCode(f.col + 1, row, 0);
  }
  const oldY = f.y;
  if (f.phase === "fall") {
    f.vy += 1800 * DT;
    f.y = Math.min(FLOOR - f.height, f.y + f.vy * DT);
    if (f.y + f.height >= FLOOR) {
      f.phase = "planted";
      f.life = 1.22;
      burst(f.x, FLOOR - 5, 23, "#9cc8fa");
      burst(f.x, FLOOR - 2, 9, "#63709c");
    }
  }
  if (Math.abs(p.x - f.x) < 23 && p.y > Math.min(oldY, f.y) + 2 && p.y - TILE < f.y + f.height) damagePlayer();
  if (f.life <= 0 && f.removedTile) map.putBGCode(f.col + 1, row, 6);
}

function updateHazards() {
  const p = battle.player;
  for (const shot of battle.shots) {
    shot.life -= DT;
    shot.x += shot.vx * DT;
    shot.y += shot.vy * DT;
    shot.vy += shot.gravity * DT;
    shot.angle += DT * shot.vx * .021;
    const radius = radii[shot.kind] ?? 0;
    if (shot.kind === "bounce" && shot.x > 12 && shot.x < WIDTH - TILE - 12) {
      const ceiling = safeRoof(shot.x) + 12;
      if (shot.y < ceiling || shot.y > FLOOR - 12) {
        shot.y = clamp(shot.y, ceiling, FLOOR - 12);
        shot.vy = shot.y === ceiling ? Math.max(92, Math.abs(shot.vy)) : -Math.max(92, Math.abs(shot.vy));
        burst(shot.x, shot.y, 9);
      }
    }
    if (shot.kind === "comet" && (shot.life <= 1.84 || shot.y >= FLOOR - 12 || shot.y <= roof(shot.x) + 10)) {
      shot.life = 0;
      const y = clamp(shot.y, roof(shot.x) + 13, FLOOR - 13);
      fan("shard", shot.x, y, 0, 10, Math.PI / 5, 207);
      burst(shot.x, y, 53, WHITE);
      battle.fields.push({kind: "shatter", x: shot.x, y, life: .5, max: .5});
      continue;
    }
    if (radius > 0 && shot.y > FLOOR + radius) shot.life = 0;
    if (shot.x < 0 || shot.x >= WIDTH - TILE || shot.y < roof(shot.x)) {
      shot.life = 0;
      burst(shot.x, shot.y, 7);
      continue;
    }
    if (shot.y >= FLOOR - 4 && shot.gravity) {
      shot.life = 0;
      if (shot.kind === "glass") continue;
      burst(shot.x, FLOOR - 5, shot.kind === "bottle" ? 65 : 20, shot.kind === "bottle" ? "#b2f4ee" : CYAN);
      if (shot.kind === "bottle") {
        for (let i = -9; i <= 9; i++) {
          projectile("glass", shot.x, FLOOR - 10, i * 25, -118 - Math.random() * 151, .88, 510);
        }
        battle.fields.push({ kind: "shatter", x: shot.x, y: FLOOR - 7, life: .46, max: .46 });
      }
      if (shot.kind === "torch") battle.fields.push({ kind: "fire", x: shot.x, y: FLOOR, life: 2.65, max: 2.65 });
      continue;
    }
    if (shot.life > 0 && Math.abs(p.x - shot.x) < 12 + radius && Math.abs(p.y - 15 - shot.y) < 16 + radius) {
      damagePlayer(shot.kind === "thrownHammer" ? Math.sign(shot.vx) : 0);
      // 松明と酒瓶は自機をかすめても床まで進み、着地演出を起こす。
      if (shot.kind !== "bottle" && shot.kind !== "torch" && !battle.result) shot.life = 0;
    }
  }
  battle.shots = battle.shots.filter(s => s.life > 0);
  for (const bat of battle.bats) {
    bat.life -= DT;
    if (bat.life <= 0) continue;
    const top = bat.y - 8, dx = p.x - bat.x, dy = p.y - 17 - bat.y;
    if (!battle.result && !battle.stone && !battle.lift && api.getMyVY() > 0 &&
        p.previousY <= top && p.y >= top && Math.abs(dx) < 17) {
      bat.life = 0;
      burst(bat.x, bat.y, 20, WHITE);
      api.setMyPress(1);
      continue;
    }
    const len = Math.hypot(dx, dy) || 1;
    bat.vx = mix(bat.vx, dx / len * 106, .10);
    bat.vy = mix(bat.vy, dy / len * 93, .10);
    bat.x = clamp(bat.x + bat.vx * DT, 13, WIDTH - 49);
    bat.y = clamp(bat.y + bat.vy * DT, roof(bat.x) + 9, FLOOR - 10);
    if (Math.abs(dx) < 13 && Math.abs(dy) < 14) damagePlayer();
  }
  battle.bats = battle.bats.filter(bat => bat.life > 0);
  for (const f of battle.fields) {
    f.life -= DT;
    const age = f.max - f.life;
    if (f.kind === "quake" && age >= f.delay && age < f.delay + .26 && p.y > FLOOR - 24) damagePlayer();
    if (f.kind === "firewall" && age >= f.delay) {
      f.x += f.dir * 278 * DT;
      if (Math.abs(p.x - f.x) < 30 && p.y > FLOOR - 61) damagePlayer(f.dir);
    }
    if (f.kind === "collapse") updateCollapse(f, age, p);
    if (f.kind === "fire" && Math.abs(p.x - f.x) < 27 && p.y > FLOOR - 59) damagePlayer();
    if (f.kind === "column" && f.max - f.life >= f.delay && Math.abs(p.x - f.x) < 26) damagePlayer();
  }
  battle.fields = battle.fields.filter(f => f.life > 0);
  for (const f of battle.sparks) {
    f.x += f.vx * DT; f.y += f.vy * DT; f.vy += 170 * DT; f.life -= DT;
  }
  battle.sparks = battle.sparks.filter(f => f.life > 0);
}

function updateDrinkBreak() {
  const pause = battle.drinkBreak, b = battle.boss;
  if (pause.phase === "leave") {
    walkBoss(pause.x, 465, 0, -40);
    if (Math.abs(b.vx) > 260 && Math.floor(battle.time / DT) % 2 === 0) {
      burst(b.x + 18, b.y - 6, 4, "#8896ab");
    }
    if (b.x <= pause.x) {
      pause.phase = "wait";
      api.showMessage(Math.ceil(DRINK_BREAK / DT), "ルナ", "飲みすぎた・・", "", "");
    }
  } else if (pause.phase === "wait") {
    pause.remaining -= DT;
    if (pause.remaining <= 0) {
      b.drinks = 0;
      pause.phase = "return";
      burst(b.x, b.y - 32, 36, CYAN);
      pause.target = clamp(battle.player.x - 105, pause.x + 142, HOME - 45);
    }
  } else {
    walkBoss(pause.target, 72, 0, -40);
    if (Math.abs(b.x - pause.target) < .5) {
      battle.drinkBreak = null;
      battle.cooldown = .65;
    }
  }
}

const dodgeModes = ["run", "jump", "fly"];

function beginLongDodge() {
  const b = battle.boss, p = battle.player;
  const left = clamp(b.x - 242, 42, HOME - 12);
  const right = clamp(b.x + 242, 42, HOME - 12);
  const target = Math.abs(p.x - left) > Math.abs(p.x - right) ? left : right;
  battle.groundHits = 0;
  battle.groundShots.clear();
  battle.action = null;
  battle.dodge = { kind: "jump", target, duration: .92, age: 0, startX: b.x, startY: b.y };
  burst(b.x, b.y - 5, 25, "#93b9e3");
}

function beginDodge() {
  const b = battle.boss, p = battle.player;
  const away = -(Math.sign(p.x - b.x) || b.dir);
  const room = away > 0 ? HOME - b.x : b.x - 32;
  if (!battle.dodgeDeck.length) {
    battle.dodgeDeck = dodgeModes.slice();
    for (let i = battle.dodgeDeck.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [battle.dodgeDeck[i], battle.dodgeDeck[j]] = [battle.dodgeDeck[j], battle.dodgeDeck[i]];
    }
  }
  const kind = room < 54 ? "jump" : battle.dodgeDeck.pop();
  const distance = { run: 113, jump: 103, fly: 148 }[kind];
  const target = clamp(b.x + away * distance, 32, HOME);
  const duration = { run: .48, jump: .62, fly: .86 }[kind];
  battle.dodge = { kind, target, duration, age: 0 };
}

function advanceDodge() {
  const b = battle.boss, d = battle.dodge;
  d.age = Math.min(d.age + DT, d.duration);
  const ratio = d.age / d.duration;
  if (d.startX !== undefined) {
    const previous = b.x;
    b.x = mix(d.startX, d.target, ratio * ratio * (3 - 2 * ratio));
    b.dir = Math.sign(d.target - d.startX) || b.dir;
    b.stride += Math.abs(b.x - previous);
    const height = Math.min(FLOOR - safeRoof(b.x) - 64,
      (FLOOR - d.startY) * (1 - ratio) + 115 * 4 * ratio * (1 - ratio));
    b.y = FLOOR - Math.max(0, height);
    if (ratio === 1) burst(b.x, FLOOR - 4, 19, "#9ec4ea");
  } else walkBoss(d.target, d.kind === "fly" ? 205 : 245, 0);
  if (d.startX === undefined && (d.kind === "jump" || d.kind === "fly")) {
    const clearance = Math.max(0, FLOOR - safeRoof(b.x) - 64);
    const arc = d.kind === "jump" ? 4 * ratio * (1 - ratio) : clamp(Math.min(ratio, 1 - ratio) / .24, 0, 1);
    b.y = FLOOR - Math.min(clearance, d.kind === "jump" ? 68 : 106) * arc;
  }
  if (ratio >= 1) {
    b.y = FLOOR;
    battle.dodge = null;
    battle.dodgeCooldown = 1.05;
    battle.cooldown = Math.min(battle.cooldown, .35);
  }
}

function retreatBoss() {
  const b = battle.boss;
  if (b.y < FLOOR) {
    battle.landingSpeed += 570 * DT;
    b.y = Math.min(FLOOR, b.y + battle.landingSpeed * DT);
    if (b.y === FLOOR) burst(b.x, FLOOR - 4, 14);
    return;
  }
  walkBoss(HOME, 172, 0);
  if (HOME - b.x < .5) b.x = HOME;
}

function update() {
  const b = battle.boss;
  battle.time += DT;
  b.inv = Math.max(0, b.inv - DT);
  const before = b.x;
  if (!battle.result && (api.getMyHP() <= 0 || engine.mp.co_j.c >= 200)) end("lose");
  if (battle.result) {
    battle.retreat += DT;
    if (battle.result === "lose") retreatBoss();
  } else {
    playerMotion();
    checkPlayerAttacks();
    if (battle.drinkBreak) updateDrinkBreak();
    else if (battle.counter) advanceCounter();
    else if (!battle.result) {
      battle.dodgeCooldown = Math.max(0, battle.dodgeCooldown - DT);
      if (battle.action) runMove(battle.action);
      else if (battle.dodge) advanceDodge();
      else {
        const p = battle.player;
        if (!battle.dodgeCooldown && Math.abs(p.x - b.x) < 111 && Math.abs(p.y - b.y) < 107) {
          beginDodge();
          advanceDodge();
        } else {
          walkBoss(p.x, 66 + b.drinks * 19, 156);
          battle.cooldown -= DT;
          if (battle.cooldown <= 0) beginMove(pickMove());
        }
      }
      const p = battle.player;
      if (Math.abs(p.x - b.x) < 23 && p.y >= b.y - 54 && p.y - TILE < b.y - 3) {
        damagePlayer(Math.sign(p.x - b.x) || b.dir);
      }
    }
  }
  b.vx = Math.abs(b.x - before) < 45 ? (b.x - before) / DT : 0;
  updateHazards();
}

function box(x, y, w, h, color) {
  ctx.fillStyle = color;
  ctx.fillRect(Math.round(x), Math.round(y), w, h);
}
function polygon(points, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  for (const [i, point] of points.entries()) {
    const x = Math.round(point[0]), y = Math.round(point[1]);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fill();
}
function ring(x, y, radius, color, flat = .58, count = 44) {
  for (let i = 0; i < count; i++) {
    const angle = i * Math.PI * 2 / count + battle.time * 1.4;
    box(x + Math.cos(angle) * radius, y + Math.sin(angle) * radius * flat, 2, i % 4 ? 2 : 3, color);
  }
}
const warmFire = ["#68232f", "#a73430", "#e6532c", "#ff963e", "#ffd069", "#fff3bd"];
const coldFire = ["#153c69", "#205890", "#2c88b9", "#53bfea", "#9beaff", "#e4ffff"];

function flameTongue(x, y, h, w, lean, curl, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x - w, y);
  ctx.bezierCurveTo(x - w * 1.9, y - h * .37, x + lean * .75 - w * .35, y - h * .58, x + lean, y - h);
  ctx.bezierCurveTo(x + lean + curl, y - h * .64, x + w * 1.55, y - h * .45, x + w, y - h * .22);
  ctx.quadraticCurveTo(x + w * .65, y - h * .05, x + w * .62, y);
  ctx.closePath();
  ctx.fill();
}

function drawFlame(x, y, height, width, warm = false) {
  const palette = warm ? warmFire : coldFire;
  const t = battle.time;
  ctx.save();
  ctx.globalAlpha = .2;
  flameTongue(x, y, height * .94, width * .5, 0, width * .2, palette[1]);
  ctx.restore();
  for (let i = 0; i < 9; i++) {
    const u = (i - 4) / 4;
    const flicker = .5 + .5 * Math.sin(t * (20 + i * .8) + i * 2.4);
    const base = x + u * width * .37;
    const h = height * (1 - .32 * Math.abs(u)) * (.42 + .58 * flicker);
    const lean = Math.sin(t * 18 + i * 1.58) * width * .19;
    for (let layer = 0; layer < palette.length; layer++) {
      flameTongue(base + lean * layer * .033, y, h * (1 - layer * .145),
        Math.max(.8, width * (.179 - layer * .023)), lean * (1 - layer * .1),
        width * (.26 - layer * .022) * Math.sin(t * 11 + i), palette[layer]);
    }
  }
  for (let i = 0; i < 15; i++) {
    const age = (t * (1 + i * .033) + i * .379) % 1;
    const sx = x + Math.sin(i * 5.73 + age * 3.1) * width * (.18 + age * .42);
    const sy = y - height * (.19 + age * 1.24);
    ctx.globalAlpha = (1 - age) * .85;
    box(sx, sy, age < .28 ? 2 : 1, 1 + (i % 4 === 0 ? 2 : 0), palette[3 + i % 3]);
  }
  ctx.globalAlpha = 1;
}
function drawBottle(x, y, angle, torch = false) {
  ctx.save();
  ctx.translate(Math.round(x), Math.round(y));
  ctx.rotate(angle);
  if (torch) {
    box(-2, -7, 4, 17, "#926d48");
    box(-4, -9, 8, 6, "#dcc48c");
    drawFlame(0, -8, 22, 13, true);
  } else {
    polygon([[-4, 8], [-5, -1], [-2, -4], [-2, -9], [2, -9], [2, -4], [5, -1], [4, 8]], "#5b4036");
    box(-4, 0, 8, 5, "#d4b692");
    box(-3, -2, 1, 9, "#a87556");
    box(-2, -9, 4, 2, "#d6a76f");
  }
  ctx.restore();
}
function drawHammer(x, y, angle, dir) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(dir, 1);
  ctx.rotate(angle);
  box(-2, -3, 25, 5, "#abbbe7");
  box(12, -15, 20, 28, "#2c7caa");
  box(14, -16, 15, 29, "#8de7ff");
  box(16, -12, 9, 16, "#d8faff");
  box(28, -14, 6, 26, "#4bb1e0");
  ctx.restore();
}
function drawFireBreath(b, dir, elapsed) {
  const range = breathLength(b, dir, elapsed);
  if (range < 7) return;
  const baseY = b.y - 27;
  const phase = battle.time * 28;
  for (const [scale, color] of [[1, "#123762"], [.83, "#205681"], [.66, "#267eae"], [.46, "#43b2d8"], [.25, "#83dff7"]]) {
    const upper = [], lower = [];
    for (let i = 0; i <= 54; i++) {
      const u = i / 54, x = b.x + dir * u * range;
      const taper = Math.pow(1 - u, .65);
      const center = baseY + 7 * Math.sin(u * 8 - phase * .28) * u;
      const radius = (4 + 28 * Math.sin(u * Math.PI * .87)) * taper * scale;
      const flicker = (Math.sin(u * 86 - phase) * .24 + Math.sin(u * 146 - phase * 1.47) * .10) * radius;
      upper.push([x, center - radius + flicker]);
      lower.push([x, center + radius * .72 + flicker * .54]);
    }
    polygon([...upper, ...lower.reverse()], color);
  }
  ctx.save();
  ctx.translate(b.x, baseY);
  ctx.scale(dir, 1);
  for (let i = 0; i < 21; i++) {
    const u = (i * .173 + elapsed * (1.22 + i * .012)) % 1;
    const x = u * range, reach = Math.min(range - x, 7 + 32 * (1 - u));
    const h = (5 + 16 * Math.sin(u * Math.PI)) * (1 - u) ** .5;
    const sign = i % 3 ? -1 : 1;
    const y = sign * (2 + 7 * Math.sin(u * Math.PI));
    ctx.globalAlpha = .25 + .42 * (1 - u);
    ctx.fillStyle = i % 4 ? "#92eaff" : "#d4f7ff";
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + reach * .32, y + sign * h * 1.48, x + reach, y + sign * h);
    ctx.quadraticCurveTo(x + reach * .48, y + sign * h * .72, x + reach * .35, y + sign * h * .24);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
  for (let i = 0; i < 42; i++) {
    const u = (i * .137 + battle.time * (1.8 + i * .036)) % 1;
    const spread = Math.sin(u * Math.PI) * 17;
    ctx.globalAlpha = (1 - u) * .73;
    const x = b.x + dir * u * range, y = baseY + Math.sin(i * 7 + phase) * spread;
    box(x, y, i % 4 ? 2 : 4, 1, i % 3 ? CYAN : WHITE);
    if (i % 5 === 0) box(x - dir * 5, y + .8, 4, 1, "#65b9e4");
  }
  ctx.globalAlpha = 1;
}

function drawCounter() {
  const c = battle.counter;
  if (!c) return;
  if (c.age < .52) {
    ring(c.origin, battle.boss.y - 31, 18 + 134 * c.age, BLUE, .88, 52);
    ring(c.origin, battle.boss.y - 31, 9 + 171 * c.age, CYAN, 1.04, 36);
  }
  for (const beam of c.beams) {
    const top = roof(beam.x);
    if (!beam.fired) {
      box(beam.x - 40, top, 80, FLOOR - top, "#5798ed39");
      box(beam.x - 40, top, 2, FLOOR - top, CYAN);
      box(beam.x + 38, top, 2, FLOOR - top, CYAN);
      ring(beam.x, FLOOR - 6, 10 + beam.age * 105, CYAN, .28, 35);
      continue;
    }
    const fade = clamp(1 - (beam.age - COUNTER_FLASH) / .38, 0, 1);
    ctx.save();
    ctx.globalAlpha = fade;
    box(beam.x - 40, top, 80, FLOOR - top, "#395be1bd");
    for (let y = top; y < FLOOR; y += 8) {
      const x = beam.x + 14 * Math.sin(y * .11 + battle.time * 38);
      box(x - 32, y, 64, 8, "#438ef8");
      box(x - 19, y, 38, 8, CYAN);
      box(x - 7, y, 14, 8, WHITE);
    }
    ring(beam.x, FLOOR - 7, 43 + (1 - fade) * 93, WHITE, .36, 53);
    ctx.restore();
  }
  for (const gate of c.gates) {
    ring(gate.x, FLOOR - 17, 27, CYAN, .72, 32);
    for (let j = 0; j < 5; j++) {
      box(gate.x - gate.dir * j * 9, FLOOR - 36 + j * 6, 7, 21 - j * 3, j % 2 ? BLUE : WHITE);
    }
  }
}

function drawCollapse(f, age) {
  if (f.phase === "warning") {
    const pulse = .45 + .32 * Math.sin(battle.time * 28 + f.col);
    ctx.save();
    ctx.globalAlpha = pulse;
    box(f.x - 13, f.top, 26, 3, "#acf0ff");
    for (let i = 0; i < 4; i++) {
      box(f.x - 12 + i * 7, f.top + 6 + (age * (29 + i * 4)) % 20, 2, 2, i % 2 ? WHITE : CYAN);
    }
    ctx.restore();
    return;
  }
  ctx.save();
  const planted = f.phase === "planted";
  if (planted) ctx.globalAlpha = Math.min(1, f.life / .22);
  ctx.translate(Math.round(f.x), Math.round(planted ? FLOOR : f.y));
  if (planted) ctx.scale(1, -1);
  const h = f.height;
  polygon([[-15, 0], [-8, 3], [-2, 0], [5, 5], [13, 0], [10, h * .38],
    [3, h * .78], [-1, h], [-7, h * .63]], "#243e78");
  polygon([[-13, 1], [-8, 3], [-3, 1], [0, h * .40], [-1, h], [-7, h * .59]], "#73aee0");
  polygon([[-3, 1], [5, 5], [13, 0], [8, h * .44], [-1, h], [0, h * .40]], "#487db8");
  polygon([[-9, 7], [-5, 6], [-3, h * .48], [-1, h * .86], [-5, h * .53]], "#c4f3fd");
  if (!planted) {
    box(-9, -9, 2, 5, "#73aee0");
    box(6, -12, 2, 8, "#a6dcfa");
  }
  ctx.restore();
}

function drawEffects() {
  const b = battle.boss, a = battle.action, p = battle.player;
  for (const s of battle.shots) {
    if (s.kind === "thrownHammer") drawHammer(s.x, s.y, s.angle * 1.6, Math.sign(s.vx));
    else if (s.kind === "bottle" || s.kind === "torch") drawBottle(s.x, s.y, s.angle, s.kind === "torch");
    else if (radii[s.kind]) {
      const r = radii[s.kind];
      const speed = Math.hypot(s.vx, s.vy) || 1;
      for (let i = 1; i <= 7; i++) {
        const offset = i * (s.kind === "comet" ? 7 : 4);
        const sx = s.x - s.vx / speed * offset;
        const sy = s.y - s.vy / speed * offset;
        ring(sx, sy, Math.max(2, r - i), i % 2 ? BLUE : CYAN, .79, 12);
      }
      box(s.x - r * .45, s.y - r * .45, r * .9, r * .9, WHITE);
      ring(s.x, s.y, r, CYAN, .85, 26);
      ring(s.x, s.y, r + 4, BLUE, 1.07, 16);
    } else if (s.kind === "wave") {
      const d = Math.sign(s.vx);
      for (let i = 0; i < 17; i++) {
        const h = 3 + (17 - i) * (.24 + .21 * Math.sin(i + battle.time * 31));
        box(s.x - d * i * 3, FLOOR - h, 4, h, i < 5 ? WHITE : CYAN);
      }
    } else {
      ctx.save();
      ctx.translate(s.x, s.y);
      ctx.rotate(Math.atan2(s.vy, s.vx));
      const size = s.kind === "glass" ? 4 : 9;
      polygon([[size, 0], [0, size / 2], [-size * 1.5, 0], [0, -size / 2]], CYAN);
      polygon([[size, 0], [0, size / 3], [-3, 0]], WHITE);
      ctx.restore();
    }
  }
  for (const bat of battle.bats) {
    const wing = Math.sin(battle.time * 38 + bat.phase) * 7;
    const x = bat.x, y = bat.y;
    polygon([[x, y], [x - 17, y - 6 - wing], [x - 12, y + 6], [x - 7, y + 3],
      [x, y + 8], [x + 7, y + 3], [x + 12, y + 6], [x + 17, y - 6 - wing]], "#253952");
    polygon([[x - 15, y - 5 - wing], [x, y], [x + 15, y - 5 - wing], [x, y + 3]], CYAN);
    box(x - 4, y - 5, 8, 10, "#243041");
    box(x - 3, y - 2, 2, 2, WHITE); box(x + 1, y - 2, 2, 2, WHITE);
  }
  for (const f of battle.fields) {
    if (f.kind === "fire") drawFlame(f.x, FLOOR, 60 * Math.min(1, f.life / .35), 42, true);
    const age = f.max - f.life;
    if (f.kind === "quake") {
      for (let x = 24; x < WIDTH - TILE; x += 23) {
        const peak = age >= f.delay ? 13 + 14 * Math.sin(x * .2 + battle.time * 37) ** 2 : 4;
        polygon([[x - 10, FLOOR], [x - 3, FLOOR - peak], [x + 2, FLOOR - peak * .32], [x + 12, FLOOR]],
          age >= f.delay ? CYAN : BLUE);
      }
    }
    if (f.kind === "firewall") {
      drawFlame(f.x, FLOOR, age >= f.delay ? 70 : 20 + age * 90, 53);
    }
    if (f.kind === "collapse") drawCollapse(f, age);
    if (f.kind === "shatter") {
      const age = 1 - f.life / f.max;
      ctx.save();
      ctx.globalAlpha = 1 - age;
      ring(f.x, f.y, 9 + age * 50, WHITE, .42, 39);
      ring(f.x, f.y, 5 + age * 29, CYAN, .73, 29);
      ctx.restore();
    }
    if (f.kind === "hammer") {
      ring(f.x, f.y, 10 + 45 * (1 - f.life / f.max), WHITE, .52);
      ring(f.x, f.y, 4 + 35 * (1 - f.life / f.max), BLUE, .7);
    }
    if (f.kind === "column") {
      const live = f.max - f.life >= f.delay, top = roof(f.x);
      box(f.x - (live ? 11 : 2), top, live ? 22 : 4, FLOOR - top, live ? "#72d9fa85" : "#7dc8ff59");
      if (live) {
        for (let y = top; y < FLOOR; y += 8) {
          const offset = Math.round(Math.sin(y * .22 + battle.time * 42) * 9);
          box(f.x - 17 + offset, y, 34, 6, "#3b9bd580");
          box(f.x - 6 + offset, y, 12, 8, CYAN);
          box(f.x - 2 + offset, y, 5, 8, WHITE);
        }
      }
      ring(f.x, f.y - 4, live ? 24 : 17, CYAN);
    }
  }
  if (battle.lift) {
    for (let i = 0; i < 4; i++) ring(p.x, p.y - 4 - i * 10, 18 + 4 * Math.sin(battle.time * 9 + i), i % 2 ? WHITE : CYAN);
    ctx.save();
    ctx.globalAlpha = .36;
    polygon([[b.x, b.y - 40], [p.x - 14, p.y - 28], [p.x + 14, p.y], [b.x, b.y - 32]], CYAN);
    ctx.restore();
  }
  if (a) {
    const t = a.t - a.wind, x = b.x + b.dir * 23, y = b.y - 36;
    if (t < 0 && (["lift", "bats", "quake", "firewall", "collapse"].includes(a.key) || orbMoves.has(a.key) || flyingMoves.has(a.key))) {
      ring(x, y, 8 + (1 - a.t / a.wind) * 35, CYAN, .92);
      ring(x, y, 6 + Math.sin(a.t * 20) * 3, WHITE, .82, 18);
    }
    if (a.key === "gaze") {
      const strength = clamp(a.t / a.wind, 0, 1);
      ctx.save();
      ctx.globalAlpha = .18 + .82 * strength;
      ring(b.x + b.dir * 12, b.y - 47, 5 + strength * 23, CYAN, .8, 24);
      box(b.x + b.dir * 9 - 3, b.y - 49, 6, 3, t >= 0 ? WHITE : "#81eaff");
      ctx.restore();
      if (t >= 0) {
        ctx.save(); ctx.globalAlpha = Math.max(0, .46 - t);
        polygon([[x, y - 9], [x + a.dir * 260, y - 68], [x + a.dir * 260, y + 48]], CYAN);
        ctx.restore();
      }
    }
    if (a.key === "hammer" && !a.thrown) {
      const swing = a.hammerPhase === "swing" ? clamp(a.t / .15, 0, 1) : a.impact ? 1 : 0;
      drawHammer(b.x + b.dir * 14, b.y - 29, mix(-1.05, .36, swing), b.dir);
    }
    if (a.key === "drink" && a.t < a.wind && !a.thrown) drawBottle(b.x + b.dir * 13, b.y - 38, t < 0 ? -.3 : b.dir * 1.17);
    if (a.key === "breath" && !a.thrown) {
      drawBottle(x, y - 5, b.dir * .14, true);
      if (t >= 0 && t < BREATH_TIME) {
        drawFireBreath(b, a.dir, t);
      }
    }
  }
  for (const f of battle.sparks) {
    ctx.globalAlpha = Math.min(1, f.life * 3);
    box(f.x, f.y, f.size, f.size, f.color);
  }
  ctx.globalAlpha = 1;
}

const pattern = new Image();
pattern.src = "assets/g_ice.png";
function drawPlayerStone() {
  const p = battle.player, stone = battle.stone;
  if (!stone) return;
  const image = engine.mp.co_j;
  ctx.save();
  ctx.translate(Math.round(p.x), Math.round(p.y));
  ctx.scale(stone.dir === 1 ? -1 : 1, 1);
  if (pattern.complete && pattern.naturalWidth) {
    const frame = stone.frame;
    ctx.filter = "grayscale(1) brightness(.81) contrast(1.12)";
    ctx.drawImage(pattern, frame % 10 * 32, Math.floor(frame / 10) * 32, 32, 32, -16, -32, 32, 32);
    ctx.filter = "none";
  }
  box(-9, -27, 2, 5, "#e2faff");
  box(-6, -23, 2, 4, "#8cb1bf");
  box(3, -16, 2, 6, "#b9d4de");
  // 表示位置は固定した座標を使い、標準スプライトにも同じコマを保つ。
  image.pt = stone.frame;
  ctx.restore();
}
function drawBoss() {
  const b = battle.boss, a = battle.action;
  if (battle.counter || battle.drinkBreak?.phase === "wait") return;
  if (battle.result === "win" && (battle.retreat >= DEFEAT_BLINK || Math.floor(battle.retreat / .105) % 2)) return;
  let pose = b.late ? "late-idle" : "idle";
  const speed = Math.abs(b.vx);
  if (b.y < FLOOR - 4 && battle.dodge?.kind === "jump") {
    pose = "walk-b";
  } else if (b.y < FLOOR - 4) {
    pose = "fly-" + "abcd"[Math.floor(battle.time * 13) % 4];
  } else if (speed >= 154) {
    pose = "dash-" + "abcd"[Math.floor(b.stride / 14) % 4];
  } else if (speed > 10) {
    pose = "walk-" + "abcd"[Math.floor(b.stride / 8) % 4];
  }
  if (a?.key === "drink" && !a.thrown) {
    if (a.t >= a.wind) pose = b.late ? "late-drink" : "drink";
    else if (a.t >= a.wind * .44) pose = b.late ? "late-unmask" : "unmask";
  }
  if (battle.result === "lose" && b.y >= FLOOR) pose = "exit-" + "abcd"[Math.floor(b.stride / 9) % 4];
  if (a?.key === "gaze") pose = b.late ? "late-gaze" : "medusa";
  const img = sprites[pose]?.naturalWidth ? sprites[pose] : sprites.idle;
  const retreatAlpha = battle.result === "lose" && b.y >= FLOOR ? clamp((HOME - b.x) / 27, 0, 1) : 1;
  ctx.save();
  ctx.translate(Math.round(b.x), Math.round(b.y));
  const sourceFacesRight = pose === "idle" || pose.startsWith("late-") || pose.startsWith("walk-") || pose.startsWith("dash-") || pose.startsWith("fly-") || pose.startsWith("exit-");
  ctx.scale(b.dir === (sourceFacesRight ? 1 : -1) ? 1 : -1, 1);
  ctx.globalAlpha = retreatAlpha;
  if (img.complete && img.naturalWidth) {
    ctx.drawImage(img, -32, -64, 64, 64);
    if (b.inv > .29 && !battle.result) {
      ctx.fillStyle = "#98dfff";
      ctx.fillRect(-17, -30, 3, 2);
      ctx.fillRect(16, -43, 2, 3);
    }
  }
  ctx.restore();
}

const params = {
  filename_pattern: "assets/g_ice.png", filename_haikei: "assets/cave.webp",
  mcs_haikei_visible: "1", gazou_scroll: "11", gazou_scroll_x: "0", gazou_scroll_y: String(ORIGIN-320), backcolor_red: "16", backcolor_green: "24", backcolor_blue: "38",
  filename_title: "assets/title.png", filename_ending: "assets/clear.webp", filename_gameover: "assets/gameover.png",
  layer_mode: "1", score_v: "2", boss_name: "ルナ", boss2_name: "ルナ", boss2_type: "7",
  boss_destroy_type: "2", boss_destroy: "2", boss_hp_max: String(BOSS_HP),
  j_tokugi: "1", j_tail_hf: "1", j_fire_equip: "2", j_fire_type: "3",
  time_max: "0", pause_switch: "2", game_speed: String(Math.round(DT * 1000)), stage_max: "1", se_switch: "2"
};
for (let row = 0; row < 30; row++) {
  const tiles = Array(180).fill(".");
  if (row >= TOP_ROW) for (let col = 0; col < COLS; col++) {
    const ceiling = ceilingRow(col);
    if (row <= ceiling || row === FLOOR_ROW || col === COLS - 1) tiles[col] = "c";
    else if (row === ceiling + 1) tiles[col] = "6";
  }
  if (row === FLOOR_ROW - 1) {
    tiles[2] = "A";
    tiles[15] = "T";
  }
  for (let part = 0; part < 3; part++) params[`map${part}-${row}`] = tiles.slice(part * 60, part * 60 + 60).join("");
}

function playFrame(graphics, mode, viewX, viewY, jss) {
  api = jss;
  const mp = engine.mp;
  if (mp.ml_mode === 110) return;
  if (mode !== 101 && mode !== 150) {
    battle = null;
    hud.hidden = true;
    return;
  }
  if (!battle) {
    start();
    installNativeHooks(mp);
    mp.score_v = false;
    mp.sl_step = 0;
    api.setScrollAreaReal(LEFT, ORIGIN, LEFT + WIDTH - graphics._ctx.canvas.width, ORIGIN);
    mp.maps.wy = ORIGIN;
    mp.co_b.c = 210;
    mp.co_b.checkCollision = () => {};
    mp.co_b.showBossHPGauge = () => {};
    invisible ||= api.newImageOnLoad("assets/invisible.png");
  }
  api.setBossObjectImage(invisible, 0, 0);
  update();
  const b = battle.boss;
  if (!battle.result) {
    api.setBossXReal(Math.round(b.x - 16 + LEFT));
    api.setBossYReal(Math.round(ORIGIN + b.y - TILE));
  } else {
    if (battle.result === "lose") {
      const viewWidth = graphics._ctx.canvas.width;
      const desired = clamp(b.x + LEFT - viewWidth * .63, LEFT, LEFT + WIDTH - viewWidth);
      const cameraX = Math.round(mix(viewX, desired, .12));
      api.setScrollAreaReal(cameraX, ORIGIN, cameraX, ORIGIN);
      mp.maps.wx = cameraX;
    }
    if (battle.result === "win") mp.j_muteki_c = 0;
    const finished = battle.result === "win" ? battle.retreat >= DEFEAT_BLINK : b.y >= FLOOR && b.x >= HOME && battle.retreat > .95;
    if (battle.result === "win" && finished && !battle.resultSent) {
      battle.resultSent = true;
      mp.co_b.c = 0;
      api.setStageClear();
    }
    if (battle.result === "lose" && !finished && mp.co_j.c === 210 && mp.co_j.c1 >= 15) mp.co_j.c1 = 15;
  }

  hpText.textContent = Math.max(0, api.getMyHP()) + " / " + PLAYER_HP;
  bossText.textContent = b.hp + " / " + BOSS_HP;
  meter.value = b.hp;
  cue.textContent = battle.stone ? "石化　" + Math.ceil(battle.stone.time) + "秒"
    : battle.result === "lose" ? "洞窟の奥へ…" : battle.counter ? "蒼雷の報復" : battle.action?.label ?? "";

  ctx = graphics._ctx;
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.translate(LEFT - viewX, ORIGIN - viewY);
  drawBoss();
  if (battle.drinkBreak?.phase === "return") {
    const pulse = .5 + .5 * Math.sin(battle.time * 12);
    ctx.save();
    ctx.globalAlpha = .44 + pulse * .42;
    ring(b.x, b.y - 32, 23 + pulse * 5, CYAN, 1.21, 35);
    ring(b.x, b.y - 3, 24, WHITE, .23, 29);
    ctx.restore();
  }
  drawCounter();
  drawEffects();
  drawPlayerStone();
  ctx.restore();
}

const game = new CanvasMasao.Game(params, "game", {
  extensions: [{ inject(instance) { engine = instance; } }],
  userJSCallback: playFrame
});
const digitKeys = { Digit4: 100, Digit6: 102 };
for (const name of ["keydown", "keyup"]) document.addEventListener(name, event => {
  const keyCode = digitKeys[event.code];
  if (!keyCode || !CanvasMasao.Game.focus.hasFocus(engine) || !engine.gk) return;
  const input = { keyCode, preventDefault: () => event.preventDefault() };
  if (name === "keydown") engine.gk.keyPressed(input);
  else engine.gk.keyReleased(input);
});
document.querySelector("#game").addEventListener("click", event => {
  if (event.target === game.__canvas && engine.mp?.ml_mode === 60) engine.mp.start_game_f = true;
});
})();
