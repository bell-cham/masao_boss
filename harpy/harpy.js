(() => {
  "use strict";

  const maxHP = 8;
  const wigAttack = 7;
  const wigRelease = 23;
  const quakeAttack = 6;
  const blockAttack = 5;
  const blockSize = 32;
  const blueBlock = 21;
  const snowFeathers = 8;
  const grenadeWig = 9;
  const shorterPause = 4;
  const blockResetLimit = 10;
  const quakeDropTime = 11;
  const rightStayFrames = 31;
  const interceptTravel = 16;
  const interceptDelay = 10;
  const lightningStrike = 34;
  const windStart = 16;
  const windEnd = 72;
  const chargeStart = 30;
  const chargeEnd = 74;
  const attacks = [
    { name: "羽弾攻撃", duration: 67 },
    { name: "激しい羽弾攻撃", duration: 84 },
    { name: "青い雷", duration: 67 },
    { name: "向かい風", duration: 91 },
    { name: "体当たり", duration: 96 },
    { name: "落下ブロック", duration: 100 },
    { name: "ヒップドロップ地震" },
    { name: "ウィッグブーメラン" },
    { name: "雪結晶の羽弾", duration: 96 },
    { name: "グレネードウィッグ" }
  ];
  const health = document.getElementById("boss-hp");
  const healthFill = health.querySelector(".boss-hp__fill");
  const healthText = health.querySelector(".boss-hp__value");
  const params = {
    filename_pattern: "assets/g_ice.png",
    filename_haikei: "assets/sky.png",
    filename_title: "assets/t_g_i.png",
    filename_ending: "assets/clear.webp",
    filename_gameover: "assets/gameover.png",
    mcs_haikei_visible: "1",
    gazou_scroll: "1",
    boss_name: "HARPY",
    boss2_name: "HARPY",
    boss2_type: "7",
    boss_destroy_type: "2",
    boss_destroy: "2",
    boss_hp_max: String(maxHP),
    j_fire_equip: "1",
    j_tail_hf: "2",
    j_tail_type: "1",
    time_max: "0",
    pause_switch: "2",
    game_speed: "42",
    scorecolor_red: "231",
    scorecolor_green: "225",
    scorecolor_blue: "255",
    se_switch: "2",
    stage_max: "1"
  };

  // A は主人公、T は MasaoJSS から操作するボス、c は黒い床。
  for (let row = 0; row < 30; row++) {
    const tiles = Array(180).fill(".");
    if (row === 27) {
      tiles[4] = "A";
      tiles[13] = "T";
    }
    if (row >= 28) tiles.fill("c");
    for (let section = 0; section < 3; section++) {
      params[`map${section}-${row}`] = tiles.slice(section * 60, section * 60 + 60).join("");
    }
  }

  const spriteNames = [
    "1", "2", "s1", "s2", "sh", "sh2", "hage1", "hage2", "wig",
    "drop", "impact", "throw", "wind", "spread", "lightning", "tuck"
  ];
  const blockAtlas = new Image();
  blockAtlas.src = params.filename_pattern;
  let sprites;
  let feather;
  let invisible;
  let battle;
  let game;
  let engine;
  function startBattle(api) {
    api.setMyMaxHP(4);
    api.showMyHP("HP");
    const { maps, sl_wy: fixedY } = engine.mp;
    api.setScrollAreaReal(maps.wx_mini, fixedY, maps.wx_max, fixedY);
    maps.wy = fixedY;
    // 接触だけを差し替え、ボスの移動・描画・HPゲージはエンジンを利用する。
    engine.mp.co_b.checkCollision = () => {};
    engine.mp.co_b.showBossHPGauge = () => {};
    return {
      frame: 0, attack: null, tick: 0, deck: [], attacksUntilWig: 2, nextBlockDrop: 48, wig: null, quake: null,
      center: null, floor: api.getBossYReal() + 16, target: 0, feathers: [], blocks: [], impacts: [],
      hazardHit: false, defeat: 0, previousFeet: null, contactCooldown: 0, stompCooldown: 0,
      stacks: new Map(), previousPlayer: null, carriedBy: null, pose: null, entryPose: null, flightCeiling: Infinity, featherBursts: [],
      sweep: null, escape: null, landedBlocks: 0, finalPhase: false, lightningImpact: null, clusters: [], grenades: [], rightStay: 0, intercept: null
    };
  }

  function nextAttack(state, hp, playerOnRight) {
    if (!state.finalPhase && hp <= 3) {
      state.finalPhase = true;
      // 解禁した技は残りの抽選枠に混ぜ、現在の技には割り込ませない。
      for (const attack of [snowFeathers, grenadeWig]) {
        state.deck.splice(Math.floor(Math.random() * (state.deck.length + 1)), 0, attack);
      }
    }
    state.entryPose = state.pose;
    state.flightCeiling = Infinity;
    if (state.attacksUntilWig === 0) {
      state.attack = wigAttack;
      state.attacksUntilWig = 2;
    } else {
      if (playerOnRight) state.deck = state.deck.filter(index => index !== 4);
      if (!state.deck.length) {
        state.deck = attacks.map((_, index) => index).filter(index =>
          index !== wigAttack && (!playerOnRight || index !== 4) && (index < wigAttack || state.finalPhase));
        for (let i = state.deck.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [state.deck[i], state.deck[j]] = [state.deck[j], state.deck[i]];
        }
        if (state.deck.at(-1) === state.attack) {
          [state.deck[0], state.deck[state.deck.length - 1]] =
            [state.deck[state.deck.length - 1], state.deck[0]];
        }
      }
      state.attack = state.deck.pop();
      state.attacksUntilWig--;
    }
    state.tick = 0;
    state.hazardHit = false;
    state.lightningImpact = null;
    state.wig = null;
    state.quake = null;
    state.intercept = null;
  }

  function isWigAttack(attack) {
    return attack === wigAttack || attack === grenadeWig;
  }

  function wigIsOff(state) {
    return isWigAttack(state.attack) && state.wig !== null && state.tick < state.wig.end;
  }

  function fireFeathers(state, x, y, dx, dy, fierce) {
    const angle = Math.atan2(dy, dx);
    if (!fierce) {
      const formation = { x, y, vx: dx < 0 ? -5.4 : 5.4, vy: Math.max(-1.7, Math.min(1.1, Math.sin(angle) * 4.5)) };
      // 12頂点の外周と内周を交互につないだ六芒のロゼット。
      for (let i = 0; i < 12; i++) {
        state.feathers.push({
          x, y, life: 108, vx: formation.vx, vy: formation.vy, formation,
          phase: Math.PI * i / 6, radius: i % 2 === 0 ? 45 : 23,
          age: 0, trail: []
        });
      }
      return;
    }
    for (const offset of [-0.56, -0.37, -0.18, 0, 0.18, 0.37, 0.56]) {
      const speed = 5.6;
      state.feathers.push({
        x, y, life: 75,
        vx: Math.cos(angle + offset) * speed,
        vy: Math.sin(angle + offset) * speed
      });
    }
  }

  function touches(playerX, playerY, x, y, halfWidth, halfHeight) {
    return Math.abs(playerX - x) < halfWidth && Math.abs(playerY - y) < halfHeight;
  }

  function updateBoss(api, state, playerX, playerY, viewX) {
    const { frame, attack, tick, center, floor } = state;
    const animation = Math.floor(frame / 5) % 2;
    let x = center + Math.sin(frame / 21) * 13;
    // 地面は floor + blockSize、スプライトの足元は y + 48。
    const hoverY = floor - 48;
    let y = hoverY;
    let pose = ["1", "2"][animation];
    let facesRight = playerX > x + 16;

    if (attack === 2) {
      if (tick === 0) state.target = playerX;
      if (tick <= lightningStrike + 6) pose = "lightning";
    }
    if (attack === 3 && tick >= windStart - 7 && tick < windEnd) pose = "wind";
    if ((attack === 0 || attack === 1 || attack === snowFeathers) && tick >= 8 && tick <= 42) {
      pose = "spread";
    }
    if (attack === blockAttack && tick >= 8 && tick < 42) pose = "tuck";

    if (attack === 4) {
      if (tick === 0) {
        state.target = Math.max(viewX + 130, Math.min(center + 40, playerX - 16));
      }
      if (tick < chargeStart) {
        y -= 27 * tick / chargeStart;
        pose = ["s1", "s2"][animation];
      } else if (tick < chargeEnd) {
        const progress = (tick - chargeStart) / (chargeEnd - chargeStart);
        const arc = Math.sin(Math.PI * progress);
        x = center + (state.target - center) * arc;
        y = floor - 42 + 42 * arc;
        pose = ["sh", "sh2"][animation];
      }
      facesRight = (state.target > center) === (tick < (chargeStart + chargeEnd) / 2);
    }

    if (attack === quakeAttack) {
      if (!state.quake) {
        state.quake = { x: center, direction: playerX < center + 16 ? -1 : 1, previousGap: null,
          crossings: 0, armed: true, dropTick: null, startY: floor - 154 };
      }
      const quake = state.quake;
      if (state.intercept && tick < interceptTravel + interceptDelay) {
        const { startX, startY } = state.intercept;
        const progress = Math.min(1, tick / interceptTravel);
        const eased = progress * progress * (3 - 2 * progress);
        x = startX + (quake.x - startX) * eased;
        y = startY + (quake.startY - startY) * eased;
        pose = ["s1", "s2"][animation];
      } else if (quake.dropTick === null) {
        const ascent = Math.min(1, tick / 19);
        const highY = floor - 152 + 17 * Math.sin(tick / 10) + 8 * Math.cos(tick / 4);
        y = floor - 15 + (highY - floor + 15) * ascent;
        if (ascent === 1) {
          const left = viewX - 16;
          const right = viewX + 482;
          quake.x += quake.direction * (8.8 + 1.4 * Math.sin(tick / 13));
          if (quake.x <= left || quake.x >= right) {
            quake.x = Math.max(left, Math.min(right, quake.x));
            quake.direction *= -1;
          }
          const gap = quake.x + 16 - playerX;
          const crossed = quake.previousGap !== null && quake.previousGap * gap <= 0;
          if (quake.armed && (crossed || Math.abs(gap) <= 4)) {
            quake.crossings++;
            quake.armed = false;
            if (quake.crossings === 2) {
              quake.dropTick = tick;
              quake.x = playerX - 16;
              quake.startY = state.pose?.y ?? y;
            }
          } else if (Math.abs(gap) > 27) {
            quake.armed = true;
          }
          quake.previousGap = gap;
        }
        x = quake.x;
        pose = ["s1", "s2"][animation];
        facesRight = quake.direction > 0;
      } else {
        const elapsed = tick - quake.dropTick;
        const drop = Math.min(1, elapsed / quakeDropTime);
        const surface = Math.min(terrainSurface(api, state, quake.x + 5),
          terrainSurface(api, state, quake.x + 26));
        const landingY = surface - 48;
        const airY = Math.min(floor - 155, landingY - 62);
        x = quake.x;
        y = quake.startY + (landingY - quake.startY) * drop ** 2;
        if (elapsed < 30) {
          pose = elapsed < quakeDropTime ? "drop" : "impact";
          facesRight = false;
        } else {
          pose = ["s1", "s2"][animation];
        }
        if (elapsed >= 30 && elapsed < 43) y = landingY + (airY - landingY) * (elapsed - 30) / 13;
        if (elapsed >= 43) {
          const returnProgress = Math.min(1, (elapsed - 43) / 19);
          x += (center - quake.x) * returnProgress;
          y = airY + (floor - 22 - airY) * Math.max(0, (elapsed - 54) / 8);
        }
      }
    }

    if (isWigAttack(state.attack)) {
      x = center - 56 + Math.sin(frame / 12) * 19;
      y = hoverY;
      if (tick < wigRelease) {
        const windup = Math.sin(Math.PI * tick / wigRelease);
        x += (facesRight ? -1 : 1) * 14 * windup;
        y -= 17 * windup;
        if (tick > 4) pose = "throw";
      }
      if (wigIsOff(state)) pose = ["hage1", "hage2"][animation];
    }

    if (state.entryPose && tick < 13) {
      const part = tick / 13;
      const weight = part * part * (3 - 2 * part);
      x = state.entryPose.x + (x - state.entryPose.x) * weight;
      y = state.entryPose.y + (y - state.entryPose.y) * weight;
    }
    const landing = attack === quakeAttack && state.quake.dropTick !== null && tick - state.quake.dropTick < 30;
    if (!landing) y = Math.min(y, flightCeiling(api, state, viewX));

    const previous = state.pose;
    if (previous) {
      x = previous.x + Math.max(-13, Math.min(13, x - previous.x));
      y = previous.y + Math.max(-17, Math.min(23, y - previous.y));
    }
    const groundLimit = Math.min(terrainSurface(api, state, x + 5),
      terrainSurface(api, state, x + 26)) - 48;
    y = Math.min(groundLimit, y);
    state.pose = { x, y };
    if (state.intercept && tick === state.quake.dropTick - 1) state.quake.startY = y;
    if (isWigAttack(state.attack) && tick === wigRelease) {
      const fromX = x + 16;
      const fromY = y - 3;
      const distance = Math.hypot(playerX - fromX, playerY - fromY);
      const outbound = Math.max(15, Math.ceil(distance / 8));
      const inbound = Math.max(38, Math.ceil(distance / 6));
      state.wig = { fromX, fromY, aimX: playerX, aimY: playerY,
        turn: tick + outbound, end: tick + outbound + inbound, hit: false };
      pose = ["hage1", "hage2"][animation];
    }
    api.setBossXReal(Math.round(x));
    api.setBossYReal(Math.round(y));
    api.setBossObjectImage(sprites[pose][facesRight ? 1 : 0], -16, -16);
    if ((attack === 0 && tick === 18) || (attack === 1 && [13, 25, 37].includes(tick))) {
      // スプライトと同じ最終座標を使い、向いている側の翼から発射する。
      const fromX = api.getBossXReal() + (facesRight ? 28 : 4);
      const fromY = api.getBossYReal() + 15;
      fireFeathers(state, fromX, fromY, playerX - fromX, playerY - fromY, attack === 1);
    }
  }

  function checkRightSide(api, state, playerX, viewX) {
    const bossX = api.getBossXReal() + 16;
    const hovering = !isWigAttack(state.attack) && state.attack !== quakeAttack && state.attack !== 4;
    if (!hovering || bossX < viewX + 512 * .64 || playerX <= bossX) {
      state.rightStay = 0;
      return;
    }
    if (++state.rightStay < rightStayFrames) return;

    const x = playerX - 16;
    const startY = Math.min(state.floor - 159, terrainSurface(api, state, playerX) - 110);
    state.rightStay = 0;
    state.intercept = { startX: api.getBossXReal(), startY: api.getBossYReal() };
    state.attack = quakeAttack;
    state.tick = 0;
    state.entryPose = null;
    state.flightCeiling = Infinity;
    state.hazardHit = false;
    state.quake = { x, startY, dropTick: interceptTravel + interceptDelay, crossings: 2 };
  }

  function flightCeiling(api, state, viewX) {
    const { attack, center, target, entryPose, tick } = state;
    let left = center - 13;
    let right = center + 13;
    if (isWigAttack(attack)) {
      left = center - 75;
      right = center - 37;
    } else if (attack === 4) {
      left = Math.min(left, target);
      right = Math.max(right, target);
    } else if (attack === quakeAttack) {
      left = viewX - 16;
      right = viewX + 482;
    }
    if (entryPose && tick < 13) {
      left = Math.min(left, entryPose.x);
      right = Math.max(right, entryPose.x);
    }

    // 飛ぶ範囲の最も高い足場を基準にし、攻撃の途中では高度を下げない。
    const firstColumn = Math.floor((left + 5) / blockSize);
    const lastColumn = Math.floor((right + 26) / blockSize);
    let clearance = Infinity;
    const hoverGap = attack === 4 || attack === quakeAttack ? 0 : blockSize;
    for (let column = firstColumn; column <= lastColumn; column++) {
      const x = column * blockSize + 16;
      const surface = terrainSurface(api, state, x);
      clearance = Math.min(clearance, surface - 48 - hoverGap);
      const approaching = state.blocks.find(block => block.x === column * blockSize &&
        surface - block.count * blockSize - block.y < 92);
      if (approaching) clearance = Math.min(clearance, surface - approaching.count * blockSize - 48 - hoverGap);
    }
    state.flightCeiling = Math.min(state.flightCeiling, clearance);
    return state.flightCeiling;
  }

  function drawWig(api, state, playerX, playerY, viewX, viewY) {
    if (!wigIsOff(state)) return;
    const bossX = api.getBossXReal() + 16;
    const bossY = api.getBossYReal() - 3;
    const wig = state.wig;
    const outbound = state.tick <= wig.turn;
    const part = outbound ? (state.tick - wigRelease) / (wig.turn - wigRelease) :
      (state.tick - wig.turn) / (wig.end - wig.turn);
    const eased = part * part * (3 - 2 * part);
    const fromX = outbound ? wig.fromX : wig.aimX;
    const toX = outbound ? wig.aimX : bossX;
    const fromY = outbound ? wig.fromY : wig.aimY;
    const toY = outbound ? wig.aimY : bossY;
    const x = fromX + (toX - fromX) * eased;
    const y = fromY + (toY - fromY) * eased - (outbound ? 26 : 67) * Math.sin(eased * Math.PI);
    const top = y - 18;
    const feet = playerY + 16;
    const landed = wig.previousTop !== undefined && state.previousFeet !== null &&
      state.previousFeet <= wig.previousTop + 5 && feet >= top && feet <= top + 21 &&
      Math.abs(playerX - x) < 25 && api.getMyVY() > 0;
    wig.previousTop = top;
    if (api.getMyHP() > 0 && landed) {
      api.setMyYReal(top - 32);
      api.setMyVY(-205);
      wig.safeUntil = state.frame + 9;
    } else if (!wig.hit && state.frame >= (wig.safeUntil ?? 0) && touches(playerX, playerY, x, y, 21, 21)) {
      wig.hit = api.setMyHPDamage(1);
    }
    if (api.getMyHP() > 0 && state.attack === grenadeWig && outbound && (state.tick - wigRelease) % 3 === 0) {
      state.grenades.push({ x: x - 5, y: y + 15, vx: -.55, vy: 1, color: "#95edff", age: 0 },
        { x: x + 5, y: y + 15, vx: .55, vy: 1.8, color: "#3475ff", age: 0 });
    }
    api.drawImageScale(sprites.wig[0], Math.round(x - viewX - 32), Math.round(y - viewY - 22), 100, 100);
  }

  function drawLightning(ctx, api, state, playerX, playerY, viewX, viewY, tick) {
    const x = state.target - viewX;
    const column = Math.floor(state.target / blockSize) - 1;
    if (tick === lightningStrike) {
      state.lightningImpact = terrainSurface(api, state, state.target);
      const row = state.lightningImpact / blockSize - 10;
      if (api.getMapchip(column, row) === blueBlock && api.setMapchip(column, row, 0)) {
        const height = state.stacks.get(column) ?? 0;
        if (height > 1) state.stacks.set(column, height - 1);
        else state.stacks.delete(column);
        state.landedBlocks = Math.max(0, state.landedBlocks - 1);
        state.impacts.push({ x: (column + 1) * blockSize + 16, y: state.lightningImpact + 14, age: 0, shattered: true });
        state.lightningImpact = terrainSurface(api, state, state.target);
      }
    }
    const surface = state.lightningImpact ?? terrainSurface(api, state, state.target);
    const floorY = surface - viewY;
    ctx.save();
    if (tick < lightningStrike) {
      ctx.fillStyle = "rgba(62, 157, 255, .18)";
      ctx.fillRect(x - 22, 0, 44, floorY);
      ctx.fillStyle = tick % 8 < 4 ? "#a2e6ff" : "#4383ff";
      ctx.fillRect(x - 22, floorY - 5, 44, 5);
    } else if (tick < lightningStrike + 10) {
      if (!state.hazardHit && playerY - 14 < surface && Math.abs(playerX - state.target) < 28) {
        state.hazardHit = api.setMyHPDamage(1);
      }
      ctx.shadowColor = "#368bff";
      ctx.shadowBlur = 20;
      ctx.fillStyle = "rgba(73, 145, 255, .45)";
      ctx.fillRect(x - 12, 0, 24, floorY);
      ctx.fillStyle = "#459dff";
      ctx.fillRect(x - 5, 0, 10, floorY);
      ctx.fillStyle = "#effcff";
      ctx.fillRect(x - 2, 0, 4, floorY);
      if (tick < lightningStrike + 3) {
        ctx.fillStyle = "rgba(157, 209, 255, .15)";
        ctx.fillRect(0, 0, 512, Math.max(0, floorY));
      }
    }
    ctx.restore();
  }

  function strikesTerrain(api, state, x, y) {
    const contains = block => x >= block.x && x < block.x + blockSize &&
      y >= block.y && y < block.y + block.count * blockSize;
    return y >= terrainSurface(api, state, x) || state.blocks.some(contains) ||
      (state.sweep?.tiles.some(contains) ?? false);
  }

  function scatterSnowflake(state, x, y) {
    for (let i = 0; i < 6; i++) {
      const angle = Math.PI * i / 3 - Math.PI / 2;
      const ux = Math.cos(angle);
      const uy = Math.sin(angle);
      for (const speed of [3.2, 5.9, 8.8]) {
        state.feathers.push({ x, y, vx: ux * speed, vy: uy * speed, life: 105, snow: true, gravity: .18 });
      }
      for (const side of [-1, 1]) {
        state.feathers.push({ x, y, vx: ux * 5.4 - uy * side * 2.2,
          vy: uy * 5.4 + ux * side * 2.2, life: 105, snow: true, gravity: .18 });
      }
    }
    state.featherBursts.push({ x, y, age: 0 });
  }

  function drawSnowClusters(ctx, api, state, playerX, playerY, viewX, viewY) {
    if (api.getMyHP() > 0 && state.attack === snowFeathers && state.tick === 19) {
      const x = api.getBossXReal() + 16;
      const y = api.getBossYReal() + 14;
      const angle = Math.atan2(playerY - y, playerX - x);
      state.clusters.push({ x, y, vx: Math.cos(angle) * 19, vy: Math.sin(angle) * 19, age: 0 });
    }
    state.clusters = state.clusters.filter(cluster => {
      cluster.vy += .42;
      if (++cluster.age > 90 || cluster.x < viewX - 80 || cluster.x > viewX + 592) return false;
      const steps = Math.ceil(Math.hypot(cluster.vx, cluster.vy) / 4);
      for (let i = 0; i < steps; i++) {
        cluster.x += cluster.vx / steps;
        cluster.y += cluster.vy / steps;
        if (strikesTerrain(api, state, cluster.x, cluster.y + 5)) {
          scatterSnowflake(state, cluster.x, cluster.y);
          return false;
        }
      }
      if (!cluster.hit && touches(playerX, playerY, cluster.x, cluster.y, 17, 18)) {
        cluster.hit = api.setMyHPDamage(1);
      }
      const angle = Math.atan2(cluster.vy, cluster.vx);
      for (let i = 0; i < 5; i++) {
        api.drawImageRotate(feather, Math.round(cluster.x - viewX - 10 - Math.cos(angle) * i * 5),
          Math.round(cluster.y - viewY - 7 - Math.sin(angle) * i * 5 + (i % 2 ? -4 : 4)),
          Math.round((angle - Math.PI) * 180 / Math.PI));
      }
      return true;
    });
  }

  function drawGrenades(ctx, api, state, playerX, playerY, viewX, viewY) {
    state.grenades = state.grenades.filter(grenade => {
      if (!grenade.blast) {
        grenade.vy = Math.min(11, grenade.vy + .55);
        grenade.x += grenade.vx;
        grenade.y += grenade.vy;
        if (strikesTerrain(api, state, grenade.x, grenade.y + 5) ||
            touches(playerX, playerY, grenade.x, grenade.y, 10, 15)) grenade.blast = 1;
      }
      if (grenade.blast) {
        const age = grenade.blast++;
        const radius = Math.round(10 + 36 * (1 - (1 - Math.min(age / 12, 1)) ** 2));
        const dx = Math.max(0, Math.abs(playerX - grenade.x) - 11);
        const dy = Math.max(0, Math.abs(playerY - grenade.y) - 13);
        if (!grenade.hit && Math.hypot(dx, dy) <= radius) grenade.hit = api.setMyHPDamage(1);

        const x = Math.round(grenade.x - viewX);
        const y = Math.round(grenade.y - viewY);
        ctx.save();
        ctx.globalAlpha = 1 - age / 23;
        // ピクセル単位の塗り分けで、見える爆風と判定を同じ半径にする。
        for (let ry = -radius; ry <= radius; ry += 2) {
          const span = Math.floor(Math.sqrt(radius ** 2 - ry ** 2));
          ctx.fillStyle = grenade.color;
          ctx.fillRect(x - span, y + ry, span * 2 + 1, 2);
          const inner = Math.floor(span * .68);
          ctx.fillStyle = age < 8 ? "#dffbff" : "#79cdff";
          ctx.fillRect(x - inner, y + ry, inner * 2 + 1, 2);
        }
        for (let i = 0; i < 24; i++) {
          const angle = i * 2.39996 + age * .05;
          const distance = radius * (.26 + (i % 7) * .10);
          ctx.fillStyle = i % 2 ? "#f3fdff" : "#397cff";
          const size = 2 + i % 4;
          ctx.fillRect(Math.round(x + Math.cos(angle) * distance) - 1,
            Math.round(y + Math.sin(angle) * distance) - 1, size, size);
        }
        ctx.restore();
        return age < 22;
      }
      const x = Math.round(grenade.x - viewX);
      const y = Math.round(grenade.y - viewY);
      ctx.fillStyle = "#e4f8ff";
      ctx.fillRect(x - 2, y - 7, 4, 2);
      ctx.fillStyle = grenade.color;
      ctx.fillRect(x - 4, y - 4, 8, 8);
      ctx.fillStyle = "#12356c";
      ctx.fillRect(x - 2, y + 3, 6, 2);
      return ++grenade.age < 90;
    });
  }

  function drawWind(ctx, api, state, playerX, viewX, viewY) {
    if (state.tick < windStart || state.tick >= windEnd) return;
    const bossX = (state.escape?.x ?? api.getBossXReal()) + 16;
    const away = playerX < bossX ? -1 : 1;
    const velocity = api.getMyVX();
    if (velocity !== -9999) {
      const runningTowardBoss = away < 0 ? api.isPressRightKey() : api.isPressLeftKey();
      const runningAway = away < 0 ? api.isPressLeftKey() : api.isPressRightKey();
      if (runningTowardBoss) api.setMyVX(-away * Math.max(21, Math.min(43, -away * velocity)));
      else if (!runningAway) api.setMyVX(away * Math.min(62, Math.max(0, away * velocity) + 10));
    }

    if (api.getMyHP() > 0 && (state.tick - windStart) % 7 === 0) {
      const index = (state.tick - windStart) / 7;
      state.feathers.push({ x: bossX + away * 12, y: api.getBossYReal() + 21 - (index % 3) * 15,
        vx: away * (8 + (index % 3) * .8), vy: (index % 3 - 1) * .65, life: 70, windborne: true });
    }

    ctx.save();
    const floorY = state.floor - viewY + 26;
    for (let i = 0; i < 38; i++) {
      const side = i < 31 ? -1 : 1;
      const speed = 9 + (i % 7);
      const distance = (i * 71 + state.tick * speed) % 530;
      const x = bossX - viewX + side * distance;
      const y = floorY - (i * 23 % 144) + 7 * Math.sin(distance / 46 + i);
      const length = 16 + (i * 13 % 58);
      const trail = ctx.createLinearGradient(x - side * length, y + 5, x, y);
      trail.addColorStop(0, "rgba(106, 151, 207, 0)");
      trail.addColorStop(.64, "rgba(193, 224, 242, .13)");
      trail.addColorStop(.88, "rgba(228, 245, 250, .52)");
      trail.addColorStop(1, "rgba(215, 238, 255, 0)");
      ctx.strokeStyle = trail;
      ctx.lineWidth = i % 9 === 0 ? 3 : 1;
      ctx.beginPath();
      ctx.moveTo(x - side * length, y + 5);
      ctx.bezierCurveTo(x - side * length * .62, y - 7, x - side * length * .33, y + 4, x, y);
      ctx.stroke();
      if (i % 3 === 0) {
        ctx.fillStyle = "rgba(225, 239, 255, .42)";
        ctx.fillRect(x + side * 6, floorY - i % 22, 2, 1);
      }
    }
    ctx.restore();
  }

  function terrainSurface(api, state, x) {
    const column = Math.floor(x / blockSize) - 1;
    const row = state.floor / blockSize - 10;
    let height = 0;
    while (height <= row && api.getMapchip(column, row - height) === blueBlock) height++;
    return state.floor + blockSize - height * blockSize;
  }

  function settleBlock(api, state, block) {
    const groundRow = state.floor / blockSize - 10;
    const previousHeight = state.stacks.get(block.column) ?? 0;
    for (let i = 0; i < block.count; i++) api.setMapchip(block.column, groundRow - previousHeight - i, blueBlock);
    state.stacks.set(block.column, previousHeight + block.count);
    state.landedBlocks += block.count;
    state.impacts.push({ x: block.x + 16, y: block.y + block.count * blockSize, age: 0 });
  }

  function resetBlocks(api, state) {
    if (state.landedBlocks <= blockResetLimit) return;
    const tiles = [];
    const row = state.floor / blockSize - 10;
    for (const [column, height] of state.stacks) {
      for (let i = 0; i < height; i++) api.setMapchip(column, row - i, 0);
      tiles.push({ x: (column + 1) * blockSize, y: state.floor - (height - 1) * blockSize, count: height });
    }
    for (const block of state.blocks) {
      tiles.push({ x: block.x, y: block.y, count: block.count });
    }
    state.sweep = { tiles, age: 0 };
    state.stacks.clear();
    state.blocks = [];
    state.carriedBy = null;
    state.landedBlocks = 0;
  }

  function resolveBlock(api, state, block, oldY, player) {
    if (api.getMyHP() <= 0) return;
    const prev = state.previousPlayer ?? player;
    const halfWidth = 16;
    const height = block.count * blockSize;
    const overlap = Math.min(player.x + halfWidth, block.x + blockSize) -
      Math.max(player.x - halfWidth, block.x);
    // 体の中心が列に入るまでは、最大16pxの食い込みを許す。
    if (overlap <= halfWidth) return;
    const riding = state.carriedBy === block && api.getMyVY() >= 0;
    if (riding || (prev.y + 32 <= oldY + 4 && player.y + 32 >= block.y && api.getMyVY() >= 0)) {
      player.y = block.y - 32;
      api.setMyYReal(player.y);
      api.setMyVY(0);
      engine.mp.co_j.jimen_f = true;
      state.nextCarriedBy = block;
      if ((api.isPressZKey() || api.isPressSpaceKey()) && !state.platformJumpHeld) {
        api.setMyVY(-250);
        state.nextCarriedBy = null;
      }
      return;
    }
    if (player.y >= block.y + height || player.y + 32 <= block.y) return;

    const fromAbove = oldY + height <= prev.y + 7;
    if (fromAbove || (prev.y >= oldY + height - 10 && Math.abs(player.x - block.x - 16) < 20)) {
      const ceiling = block.y + height;
      const ground = Math.min(terrainSurface(api, state, player.x - 8), terrainSurface(api, state, player.x + 8));
      if (ceiling + 32 > ground) {
        api.setMyMiss(3);
        block.crushedPlayer = true;
      }
      else {
        player.y = ceiling;
        api.setMyYReal(player.y);
        api.setMyVY(Math.max(0, api.getMyVY()));
      }
      return;
    }

    const left = prev.x <= block.x + 16;
    player.x = left ? block.x : block.x + blockSize + 1;
    api.setMyXReal(player.x - 16);
    api.setMyVX(0);
  }

  function updateBlocks(ctx, api, state, playerX, playerY, viewX, viewY, active = true) {
    const regularDrop = state.frame >= state.nextBlockDrop;
    if (regularDrop) state.nextBlockDrop = state.frame + 95 + Math.floor(Math.random() * 65);
    if (active && api.getMyHP() > 0 && !state.sweep && (regularDrop || (state.attack === blockAttack && [0, 23].includes(state.tick)))) {
      const columns = Array.from({ length: 10 }, (_, index) => (viewX + 64) / blockSize - 1 + index);
      const available = columns.filter(column => !state.blocks.some(block => block.column === column));
      if (available.length) {
        const column = available[Math.floor(Math.random() * available.length)];
        const x = (column + 1) * blockSize;
        const surface = terrainSurface(api, state, x + 16);
        state.blocks.push({ column, x, y: Math.min(viewY - 32, surface - 110), count: 1, speed: 2 });
      }
    }

    const player = { x: playerX, y: playerY - 16 };
    state.nextCarriedBy = null;
    state.blocks.sort((a, b) => (b.y + b.count * blockSize) - (a.y + a.count * blockSize));
    state.blocks = state.blocks.filter(block => {
      const oldY = block.y;
      const height = block.count * blockSize;
      const support = state.blocks.find(other => other !== block && !other.settled &&
        other.column === block.column && other.y >= oldY + height - 1);
      const landingY = (support?.y ?? terrainSurface(api, state, block.x + 16)) - height;
      block.speed = Math.min(13, block.speed + .65);
      block.y = Math.min(landingY, block.y + block.speed);
      resolveBlock(api, state, block, oldY, player);
      if (block.crushedPlayer && !support) block.y = landingY;
      if (!support && block.y >= landingY) {
        block.settled = true;
        settleBlock(api, state, block);
        return false;
      }
      if (blockAtlas.complete && blockAtlas.naturalWidth) {
        for (let i = 0; i < block.count; i++) {
          ctx.drawImage(blockAtlas, 32, 64, 32, 32, block.x - viewX, block.y - viewY + i * 32, 32, 32);
        }
      }
      return true;
    });
    if (state.sweep) {
      const surface = state.floor + blockSize;
      const speed = Math.min(8, 1.8 + state.sweep.age * .41);
      state.sweep.tiles = state.sweep.tiles.filter(tile => {
        const oldY = tile.y;
        tile.y = Math.min(surface, tile.y + speed);
        if (tile.y >= surface) return false;
        resolveBlock(api, state, tile, oldY, player);
        return true;
      });
    }
    if (state.nextCarriedBy && !state.blocks.includes(state.nextCarriedBy) &&
        !state.sweep?.tiles.includes(state.nextCarriedBy)) state.nextCarriedBy = null;
    state.carriedBy = state.nextCarriedBy;
    state.platformJumpHeld = api.isPressZKey() || api.isPressSpaceKey();
    state.previousPlayer = player;
    if (active && api.getMyHP() > 0 && !state.sweep) resetBlocks(api, state);
  }

  function drawBlockSweep(ctx, state, viewX, viewY) {
    if (!state.sweep) return;
    const { tiles, age } = state.sweep;
    const surface = state.floor + blockSize - viewY;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, 512, surface);
    ctx.clip();
    if (blockAtlas.complete && blockAtlas.naturalWidth) {
      for (const tile of tiles) {
        for (let i = 0; i < tile.count; i++) {
          ctx.drawImage(blockAtlas, 32, 64, 32, 32, tile.x - viewX, tile.y - viewY + i * 32, 32, 32);
        }
      }
    }
    for (const tile of tiles) {
      const edge = Math.min(surface - 2, tile.y + tile.count * blockSize - viewY);
      for (let i = 0; i < 10; i++) {
        const x = tile.x - viewX + ((i * 13 + age * 3) % 33);
        const rise = (age * (1 + i % 3) + i * 5) % 19;
        ctx.fillStyle = i % 3 === 0 ? "#dff7ff" : "#4289d9";
        ctx.fillRect(Math.round(x), Math.round(edge - rise), i % 2 + 1, 1);
      }
    }
    ctx.restore();
    if (!tiles.length) state.sweep = null;
    else state.sweep.age++;
  }

  function drawQuake(ctx, api, state, playerY, viewX, viewY) {
    if (state.quake?.dropTick == null) return;
    const sinceImpact = state.tick - state.quake.dropTick - quakeDropTime;
    if (sinceImpact < 0 || sinceImpact > 20) return;
    if (sinceImpact === 0 && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      game.__canvas.animate([
        { transform: "translateY(0)" },
        { transform: "translateY(10px)" },
        { transform: "translateY(-7px)" },
        { transform: "translateY(5px)" },
        { transform: "translateY(-3px)" },
        { transform: "translateY(0)" }
      ], { duration: 360, easing: "ease-out" });
    }
    const surface = Math.min(terrainSurface(api, state, state.quake.x + 5),
      terrainSurface(api, state, state.quake.x + 26));
    if (!state.hazardHit && sinceImpact < 7 &&
        playerY + 16 >= terrainSurface(api, state, api.getMyXReal() + 16) - 3) {
      state.hazardHit = api.setMyHPDamage(1);
    }
    const x = state.quake.x + 16 - viewX;
    const y = surface - 2 - viewY;
    ctx.save();
    ctx.strokeStyle = `rgba(232, 205, 166, ${(21 - sinceImpact) / 28})`;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.ellipse(x, y, 16 + sinceImpact * 14, 3 + sinceImpact / 4, 0, 0, 2 * Math.PI);
    ctx.stroke();
    ctx.fillStyle = ctx.strokeStyle;
    for (let i = 0; i < 16; i++) {
      const dx = (2 * (i % 2) - 1) * (i * 4 + sinceImpact * (2 + i % 5));
      const rise = Math.max(0, sinceImpact * (2 + i % 4) - sinceImpact * sinceImpact / 4);
      ctx.fillRect(x + dx, y - rise, 4, 3);
    }
    ctx.restore();
  }

  function drawHazards(ctx, api, state, playerX, playerY, viewX, viewY) {
    state.feathers = state.feathers.filter((shot) => {
      if (shot.formation) {
        const origin = shot.formation;
        const age = ++shot.age;
        const angle = shot.phase + age * .095;
        const radius = shot.radius * Math.min(1, age / 20) * (1 + .13 * Math.sin(age / 8));
        shot.trail.push({ x: shot.x, y: shot.y });
        if (shot.trail.length > 7) shot.trail.shift();
        const x = origin.x + origin.vx * age + Math.cos(angle) * radius;
        const y = origin.y + origin.vy * age + Math.sin(angle) * radius;
        shot.vx = x - shot.x;
        shot.vy = y - shot.y;
        shot.x = x;
        shot.y = y;
      } else {
        if (shot.windborne && (state.attack !== 3 || state.tick >= windEnd)) {
          shot.windborne = false;
          shot.gravity = .18;
        }
        shot.x += shot.vx;
        shot.y += shot.vy;
        shot.vy += shot.gravity ?? 0;
      }
      if (--shot.life <= 0 || shot.y > state.floor + (shot.snow ? 92 : 31) || shot.x < viewX || shot.x > viewX + 512) return false;
      if (api.getMyHP() > 0 && api.attackTail(shot.x - 9, shot.y - 6, 18, 12) === 1) {
        state.featherBursts.push({ x: shot.x, y: shot.y, age: 0 });
        return false;
      }
      if (touches(playerX, playerY, shot.x, shot.y, 13, 16)) {
        api.setMyHPDamage(1);
        return false;
      }
      if (shot.trail) {
        ctx.save();
        ctx.fillStyle = shot.radius > 30 ? "#c5eaff" : "#dbc3ff";
        for (const [i, point] of shot.trail.entries()) {
          ctx.globalAlpha = (i + 1) * .085;
          ctx.fillRect(Math.round(point.x - viewX), Math.round(point.y - viewY), 2, 2);
        }
        ctx.restore();
      }
      api.drawImageRotate(feather, Math.round(shot.x - viewX - 10), Math.round(shot.y - viewY - 7),
        Math.round((Math.atan2(shot.vy, shot.vx) - Math.PI) * 180 / Math.PI));
      return true;
    });
    state.featherBursts = state.featherBursts.filter(burst => {
      const age = burst.age++;
      if (age >= 13) return false;
      ctx.save();
      ctx.globalAlpha = 1 - age / 13;
      for (let i = 0; i < 8; i++) {
        const angle = Math.PI * i / 4;
        const radius = 3 + age * 2;
        const x = burst.x - viewX + Math.cos(angle) * radius;
        const y = burst.y - viewY + Math.sin(angle) * radius;
        ctx.fillStyle = i % 2 ? "#a7e2ff" : "#fff3bd";
        ctx.fillRect(Math.round(x), Math.round(y), age < 6 ? 3 : 2, 2);
      }
      ctx.restore();
      return true;
    });
  }

  function drawImpacts(ctx, state, viewX, viewY) {
    state.impacts = state.impacts.filter(impact => {
      const age = impact.age++;
      if (age >= 17) return false;
      ctx.save();
      ctx.globalAlpha = 1 - age / 17;
      if (impact.stomp) {
        const x = impact.x - viewX;
        const y = impact.y - viewY;
        const radius = 5 + age * 1.85;
        ctx.fillStyle = "#fff7c3";
        for (let i = 0; i < 8; i++) {
          const angle = i * Math.PI / 4;
          const px = Math.round(x + Math.cos(angle) * radius);
          const py = Math.round(y + Math.sin(angle) * radius);
          ctx.fillRect(px - 3, py, 7, 2);
          ctx.fillRect(px, py - 3, 2, 7);
        }
        if (age < 4) {
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(x - 8, y - 2, 17, 4);
          ctx.fillRect(x - 2, y - 8, 4, 17);
        }
        ctx.restore();
        return true;
      }
      for (let i = 0; i < 12; i++) {
        const vx = i * 1.05 - 5.8;
        const vy = 1.5 + (i % 4);
        ctx.fillStyle = impact.shattered ? ["#e0f9ff", "#69bbff", "#295fca"][i % 3] : "#d1eeff";
        const size = impact.shattered && i % 3 === 0 ? 5 : 3;
        ctx.fillRect(impact.x - viewX + vx * age, impact.y - viewY - Math.max(0, vy * age - .23 * age * age), size, size - 1);
      }
      ctx.restore();
      return true;
    });
  }

  function checkStomp(api, state, playerX, playerY) {
    const bossX = api.getBossXReal() + 16;
    const bossTop = api.getBossYReal() + 1;
    const feet = playerY + 16;
    const above = state.previousFeet !== null && state.previousFeet <= bossTop + 9;
    state.previousFeet = feet;
    if (api.getMyHP() <= 0) return;
    if (Math.abs(playerX - bossX) > 27 || feet < bossTop || playerY - 16 > bossTop + 42) return;
    if (!wigIsOff(state)) {
      api.setMyMiss(2);
      return;
    }
    if (state.stompCooldown > 0) return;
    if (above && api.getMyVY() > 0 && feet <= bossTop + 25) {
      state.impacts.push({ x: playerX, y: bossTop, age: 0, stomp: true });
      const hp = api.getBossHP() - 1;
      if (hp > 0) api.setBossHP(hp);
      else {
        state.defeat = 1;

      }
      // 縦方向の小さな反動だけを与え、横方向はプレイヤーの入力に任せる。
      api.setMyYReal(bossTop - 32);
      api.setMyVY(-155);
      state.previousFeet = null;
      state.stompCooldown = 8;
      state.contactCooldown = 14;
    } else if (state.contactCooldown === 0) {
      api.setMyHPDamage(1);
      state.contactCooldown = 24;
    }
  }

  function drawAttackEffects(ctx, api, state, playerX, playerY, viewX, viewY) {
    if (state.attack === 2) drawLightning(ctx, api, state, playerX, playerY, viewX, viewY, state.tick);
    drawSnowClusters(ctx, api, state, playerX, playerY, viewX, viewY);
    drawGrenades(ctx, api, state, playerX, playerY, viewX, viewY);
    if (state.attack === 3) drawWind(ctx, api, state, playerX, viewX, viewY);
    if (state.attack === quakeAttack) drawQuake(ctx, api, state, playerY, viewX, viewY);
    drawWig(api, state, playerX, playerY, viewX, viewY);
    drawHazards(ctx, api, state, playerX, playerY, viewX, viewY);
  }

  function flyAway(api, state, viewX, viewY) {
    if (!state.escape) {
      state.escape = { x: api.getBossXReal(), y: api.getBossYReal(), age: 0 };
    }
    const escape = state.escape;
    const age = escape.age++;
    const distance = age * (6 + age * .28);
    const x = escape.x + distance;
    const y = escape.y - distance * .83;
    api.setBossXReal(x);
    api.setBossYReal(y);
    api.setBossObjectImage(x > viewX + 560 || y + 48 < viewY ? invisible : sprites[Math.floor(age / 3) % 2 ? "s2" : "s1"][1], -16, -16);
  }

  function updateHealth(hp) {
    const value = String(hp);
    health.hidden = false;
    health.setAttribute("aria-valuenow", value);
    if (healthText.textContent !== value) {
      healthText.textContent = value;
      healthFill.style.width = `${100 * hp / maxHP}%`;
      health.classList.toggle("boss-hp--low", hp <= 3);
    }
  }

  function playFrame(graphics, mode, viewX, viewY, api) {
    if (!sprites) {
      sprites = Object.fromEntries(spriteNames.map((name) => [
        name, [api.newImageOnLoad(`assets/hp_${name}.png`), api.newImageOnLoad(`assets/hp_${name}-right.png`)]
      ]));
      feather = api.newImageOnLoad("assets/feather.png");
      invisible = api.newImageOnLoad("assets/invisible.png");
    }

    // ポーズ中は弾や地形の状態も保持する。
    if (engine.mp.ml_mode === 110) return;
    if (mode !== 101 && mode !== 150) {
      battle = undefined;
      health.hidden = true;
      return;
    }
    if (!battle && api.getMyHP() > 0) battle = startBattle(api);
    if (!battle) return;
    const state = battle;
    const ctx = graphics._ctx;

    if (api.getMyHP() <= 0 && !state.defeat) {
      drawAttackEffects(ctx, api, state, -1000, -1000, viewX, viewY);
      updateBlocks(ctx, api, state, 0, 0, viewX, viewY);
      drawBlockSweep(ctx, state, viewX, viewY);
      drawImpacts(ctx, state, viewX, viewY);
      flyAway(api, state, viewX, viewY);
      state.tick++;
      return;
    }

    if (state.center === null) {
      api.setBossYReal(state.floor - 48);
      api.setBossObjectImage(sprites["1"][0], -16, -16);
      if (!api.isBossAttackMode()) return;
      state.center = api.getBossXReal();
      nextAttack(state, api.getBossHP(), api.getMyXReal() > api.getBossXReal());
    }

    const playerX = api.getMyXReal() + 16;
    const playerY = api.getMyYReal() + 16;
    updateHealth(state.defeat ? 0 : api.getBossHP());
    if (state.defeat) {
      updateBlocks(ctx, api, state, playerX, playerY, viewX, viewY, false);
      drawBlockSweep(ctx, state, viewX, viewY);
      drawImpacts(ctx, state, viewX, viewY);
      api.setBossObjectImage(Math.floor(state.defeat / 4) % 2 ? invisible : sprites.hage1[0], -16, -16);
      if (++state.defeat >= 37) {
        api.setBossObjectImage(invisible, 0, 0);
        if (state.defeat === 37) api.setBossHP(0);
      }
      return;
    }

    if (state.contactCooldown > 0) state.contactCooldown--;
    if (state.stompCooldown > 0) state.stompCooldown--;
    if (state.attack === 4 && state.tick <= chargeStart && playerX > api.getBossXReal() + 16) {
      nextAttack(state, api.getBossHP(), true);
    }
    checkRightSide(api, state, playerX, viewX);
    updateBoss(api, state, playerX, playerY, viewX);
    drawAttackEffects(ctx, api, state, playerX, playerY, viewX, viewY);
    checkStomp(api, state, playerX, playerY);
    updateBlocks(ctx, api, state, api.getMyXReal() + 16, api.getMyYReal() + 16, viewX, viewY, !state.defeat);
    drawBlockSweep(ctx, state, viewX, viewY);
    drawImpacts(ctx, state, viewX, viewY);
    if (api.getMyHP() === 0 && !state.defeat) {
      api.setMyMiss(2);
      flyAway(api, state, viewX, viewY);
      return;
    }
    state.frame++;
    state.tick++;
    const finished = state.attack === quakeAttack
      ? state.quake.dropTick !== null && state.tick >= state.quake.dropTick + 62 - shorterPause
      : isWigAttack(state.attack)
        ? state.wig !== null && state.tick >= state.wig.end + 19 - shorterPause
        : state.tick >= attacks[state.attack].duration - shorterPause;
    if (finished) {
      nextAttack(state, api.getBossHP(), api.getMyXReal() > api.getBossXReal());
    }
  }

  game = new CanvasMasao.Game(params, "game", {
    extensions: [{ inject(instance) { engine = instance; } }],
    userJSCallback: playFrame
  });
  // テンキーに加え、キーボード上段の4・6も同じ入力として扱う。
  const digitKeys = { Digit4: 100, Digit6: 102 };
  for (const eventName of ["keydown", "keyup"]) {
    document.addEventListener(eventName, event => {
      const keyCode = digitKeys[event.code];
      if (!keyCode || !CanvasMasao.Game.focus.hasFocus(engine) || !engine.gk) return;
      const input = { keyCode, preventDefault: () => event.preventDefault() };
      if (eventName === "keydown") engine.gk.keyPressed(input);
      else engine.gk.keyReleased(input);
    });
  }
  document.getElementById("game").addEventListener("click", event => {
    if (event.target === game.__canvas && engine.mp?.ml_mode === 60) engine.mp.start_game_f = true;
  });
})();
