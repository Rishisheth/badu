/**
 * Game rules and physics. No drawing and no network, so the same file runs in
 * the browser and in the node tests.
 */
(function (root) {
  "use strict";

  /** Tile size in pixels, and the size of the map in tiles. */
  const T = 32;
  const COLS = 30;
  const ROWS = 18;
  const W = COLS * T;
  const H = ROWS * T;

  /** Player hitbox in pixels. */
  const PW = 20;
  const PH = 38;
  const PLAYER_COUNT = 2;

  /** Movement, in pixels per frame at 60 frames a second. */
  const GRAV = 0.42;
  const JUMP = -8.7;
  const JUMP_CUT = -3.2;
  const SPEED = 3.6;
  const MAXFALL = 12;
  const ACCEL = 0.4;
  const MIN_SPEED = 0.05;
  const JUMP_BUFFER = 6;
  const COYOTE = 4;

  /** Lifts and bridges. */
  const PLAT_SPEED = 1.5;
  const DEFAULT_PLAT_H = 0.5;
  const GUEST_PLAT_SPEED = 3;
  const GUEST_PLAT_SNAP = 60;
  const STAND_TOL = 1.01;
  const STEP_UP = 6;

  /** Hitboxes of the things players touch, in pixels. */
  const EDGE = 0.01;
  const BUTTON_INSET = 4;
  const BUTTON_H = 10;
  const LEVER_INSET = 8;
  const LEVER_MIN_SPEED = 0.5;
  const GEM_HALF = 10;
  const DOOR_W = 1.2;
  const DOOR_TOL = 3;

  /** Timing, in frames. */
  const DOOR_HOLD = 40;
  const DEAD_HOLD = 80;
  const FALL_OUT_MARGIN = 60;
  const WALK_MIN_SPEED = 0.3;
  const WALK_CYCLE_RATE = 0.09;

  /** Lever positions. */
  const LEFT = -1;
  const RIGHT = 1;

  /**
   * Which pool letters kill which player. Player 0 drinks espresso, player 1
   * drinks matcha, and the third rail gets everyone.
   */
  const HOSTILE = [
    { m: true, x: true },
    { e: true, x: true },
  ];
  const NO_INPUT = { l: false, r: false, j: true, jp: false };
  const AIR = ".";
  const WALL = "#";

  /** Letter of the tile at a column and row; outside the map counts as wall. */
  function tile(s, c, r) {
    if (c < 0 || c >= COLS || r < 0) return WALL;
    if (r >= ROWS) return AIR;
    return s.L.map[r][c];
  }

  /** True when two rectangles overlap. */
  function overlap(ax, ay, aw, ah, bx, by, bw, bh) {
    return ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by;
  }

  /** Move v toward target by at most step. */
  function approach(v, target, step) {
    if (v < target) return Math.min(target, v + step);
    return Math.max(target, v - step);
  }

  /** True when the player is standing on top of the platform. */
  function onPlat(p, pl) {
    const feet = p.y + PH;
    const above = p.x + PW > pl.x && p.x < pl.x + pl.w;
    return p.vy >= 0 && above && Math.abs(feet - pl.y) <= STAND_TOL;
  }

  /** Lever position a level asks for at the start. */
  function leverStart(def) {
    return def.init === "R" ? RIGHT : LEFT;
  }

  /** New player standing on a spawn tile. */
  function createPlayer(spawn, index) {
    return {
      x: spawn[0] * T + (T - PW) / 2,
      y: (spawn[1] + 1) * T - PH,
      vx: 0,
      vy: 0,
      grounded: true,
      face: index === 0 ? RIGHT : LEFT,
      dead: false,
      atDoor: false,
      coyote: 0,
      jbuf: 0,
      walk: 0,
      wading: null,
      hopping: false,
    };
  }

  /** New lift or bridge resting at its start position. */
  function createPlat(def) {
    const ax = def.x * T;
    const ay = def.y * T;
    return {
      x: ax,
      y: ay,
      w: def.w * T,
      h: (def.h || DEFAULT_PLAT_H) * T,
      ax,
      ay,
      bx: ax + (def.dx || 0) * T,
      by: ay + (def.dy || 0) * T,
      nx: ax,
      ny: ay,
      active: false,
      latched: false,
      occupied: false,
    };
  }

  /** Map each id in a list of level objects to its position in the list. */
  function indexById(list) {
    const out = {};
    list.forEach((item, i) => {
      out[item.id] = i;
    });
    return out;
  }

  /** Fresh state for one attempt at a level. */
  function createState(levels, idx, attempt) {
    const L = levels[idx];
    return {
      idx,
      L,
      ix: {
        b: indexById(L.buttons),
        l: indexById(L.levers),
        on: indexById(L.plats),
      },
      attempt: attempt || 0,
      frame: 0,
      time: 0,
      phase: "play",
      phaseT: 0,
      doorT: 0,
      events: [],
      players: L.spawns.map(createPlayer),
      plats: L.plats.map(createPlat),
      levers: L.levers.map(leverStart),
      buttons: L.buttons.map(() => false),
      gems: L.gems.map(() => false),
    };
  }

  /** True when lever i has been pushed away from where it started. */
  function leverActive(s, i) {
    return s.levers[i] !== leverStart(s.L.levers[i]);
  }

  /** Read one trigger such as "b:b1", "l:l1" or "on:lift". */
  function readTrigger(s, token) {
    const parts = token.split(":");
    const i = s.ix[parts[0]][parts[1]];
    if (parts[0] === "b") return s.buttons[i];
    if (parts[0] === "l") return leverActive(s, i);
    return s.plats[i].occupied;
  }

  /** Should this lift be at its far end right now? */
  function evalTrig(s, def) {
    const vals = def.trig.map((token) => Boolean(readTrigger(s, token)));
    if (def.mode === "and") return vals.every(Boolean);
    if (def.mode === "xor") return vals.reduce((a, v) => a !== v, false);
    return vals.some(Boolean);
  }

  /** Mark a player dead and announce it. */
  function die(s, i) {
    const p = s.players[i];
    if (p.dead) return;
    p.dead = true;
    s.events.push({ type: "die", i });
  }

  /** True when any tile in a column, between two rows, is solid. */
  function columnBlocked(s, c, r0, r1) {
    for (let r = r0; r <= r1; r++) {
      if (tile(s, c, r) !== AIR) return true;
    }
    return false;
  }

  /** True when any tile in a row, between two columns, is solid. */
  function rowBlocked(s, r, c0, c1) {
    for (let c = c0; c <= c1; c++) {
      if (tile(s, c, r) !== AIR) return true;
    }
    return false;
  }

  /**
   * Turn the keys held into speed, facing and a jump. Letting go of jump
   * early cuts the hop short, so taps make small hops.
   */
  function applyInput(s, i, inp) {
    const p = s.players[i];
    const dir = (inp.r ? 1 : 0) - (inp.l ? 1 : 0);
    p.vx += (dir * SPEED - p.vx) * ACCEL;
    if (Math.abs(p.vx) < MIN_SPEED) p.vx = 0;
    if (dir) p.face = dir;
    p.jbuf = inp.jp ? JUMP_BUFFER : Math.max(0, p.jbuf - 1);
    p.coyote = p.grounded ? COYOTE : Math.max(0, p.coyote - 1);
    if (p.jbuf > 0 && p.coyote > 0) {
      p.vy = JUMP;
      p.jbuf = 0;
      p.coyote = 0;
      p.grounded = false;
      p.hopping = true;
      s.events.push({ type: "jump", i });
    }
    if (p.vy >= 0) p.hopping = false;
    if (p.hopping && !inp.j && p.vy < JUMP_CUT) p.vy = JUMP_CUT;
  }

  /** Move sideways and stop at walls. Lifts never block sideways. */
  function moveX(s, p) {
    p.x += p.vx;
    const r0 = Math.floor(p.y / T);
    const r1 = Math.floor((p.y + PH - EDGE) / T);
    if (p.vx > 0) {
      const c = Math.floor((p.x + PW - EDGE) / T);
      if (columnBlocked(s, c, r0, r1)) {
        p.x = c * T - PW;
        p.vx = 0;
      }
    } else if (p.vx < 0) {
      const c = Math.floor(p.x / T);
      if (columnBlocked(s, c, r0, r1)) {
        p.x = (c + 1) * T;
        p.vx = 0;
      }
    }
  }

  /**
   * Fall or rise, stopping at floors, ceilings and the tops of lifts.
   * Returns "tile", "plat" or null for what the player landed on.
   */
  function moveY(s, p) {
    const prevFeet = p.y + PH;
    p.vy = Math.min(p.vy + GRAV, MAXFALL);
    const falling = p.vy >= 0;
    p.y += p.vy;
    let landed = null;
    const c0 = Math.floor(p.x / T);
    const c1 = Math.floor((p.x + PW - EDGE) / T);
    if (p.vy > 0) {
      const r = Math.floor((p.y + PH - EDGE) / T);
      if (rowBlocked(s, r, c0, c1)) {
        p.y = r * T - PH;
        p.vy = 0;
        landed = "tile";
      }
    } else if (p.vy < 0) {
      const r = Math.floor(p.y / T);
      if (rowBlocked(s, r, c0, c1)) {
        p.y = (r + 1) * T;
        p.vy = 0;
      }
    }
    if (!falling) return landed;
    s.plats.forEach((pl) => {
      const above = p.x + PW > pl.x && p.x < pl.x + pl.w;
      const wasOver = prevFeet <= pl.y + STEP_UP;
      if (above && wasOver && p.y + PH >= pl.y) {
        p.y = pl.y - PH;
        p.vy = 0;
        landed = landed || "plat";
      }
    });
    return landed;
  }

  /** Kill the player if they stand in the wrong pool or fall out. */
  function checkHazards(s, i, landed) {
    const p = s.players[i];
    p.wading = null;
    if (landed === "tile") {
      const c = Math.floor((p.x + PW / 2) / T);
      const r = Math.floor((p.y + PH + 1) / T);
      const ch = tile(s, c, r);
      if (HOSTILE[i][ch]) die(s, i);
      else if (ch !== WALL) p.wading = ch;
    }
    if (p.y > H + FALL_OUT_MARGIN) die(s, i);
  }

  /** Advance one player by one frame. */
  function stepPlayer(s, i, inp) {
    const p = s.players[i];
    if (p.dead) return;
    applyInput(s, i, inp);
    moveX(s, p);
    const landed = moveY(s, p);
    if (landed && !p.grounded) s.events.push({ type: "land", i });
    p.grounded = Boolean(landed);
    checkHazards(s, i, landed);
    if (p.grounded && Math.abs(p.vx) > WALK_MIN_SPEED) {
      p.walk += Math.abs(p.vx) * WALK_CYCLE_RATE;
    }
  }

  /** Buttons are down while anyone stands on them. */
  function stepButtons(s) {
    s.L.buttons.forEach((b, i) => {
      const bx = b.x * T + BUTTON_INSET;
      const by = (b.y + 1) * T - BUTTON_H;
      const bw = T - BUTTON_INSET * 2;
      s.buttons[i] = s.players.some(
        (p) => !p.dead && overlap(p.x, p.y, PW, PH, bx, by, bw, BUTTON_H),
      );
    });
  }

  /** Walking through a lever pushes it the way you are going. */
  function stepLevers(s) {
    s.L.levers.forEach((l, i) => {
      const lx = l.x * T + LEVER_INSET;
      const lw = T - LEVER_INSET * 2;
      s.players.forEach((p) => {
        if (p.dead || Math.abs(p.vx) < LEVER_MIN_SPEED) return;
        if (!overlap(p.x, p.y, PW, PH, lx, l.y * T, lw, T)) return;
        const pos = p.vx > 0 ? RIGHT : LEFT;
        if (s.levers[i] === pos) return;
        s.levers[i] = pos;
        s.events.push({ type: "lever", i });
      });
    });
  }

  /** Where lift i is heading, and how fast, on this side of the connection. */
  function platTarget(s, i, opt) {
    const pl = s.plats[i];
    if (!opt.auth) {
      const gap = Math.abs(pl.nx - pl.x) + Math.abs(pl.ny - pl.y);
      const speed = gap > GUEST_PLAT_SNAP ? Infinity : GUEST_PLAT_SPEED;
      return { x: pl.nx, y: pl.ny, speed };
    }
    const def = s.L.plats[i];
    let active = evalTrig(s, def);
    if (def.latch) {
      pl.latched = pl.latched || active;
      active = pl.latched;
    }
    pl.active = active;
    return {
      x: active ? pl.bx : pl.ax,
      y: active ? pl.by : pl.ay,
      speed: PLAT_SPEED,
    };
  }

  /** Move every lift and carry whoever stands on it. */
  function stepPlats(s, opt) {
    s.plats.forEach((pl) => {
      pl.occupied = s.players.some((p) => !p.dead && onPlat(p, pl));
    });
    s.plats.forEach((pl, i) => {
      const target = platTarget(s, i, opt);
      const nx = approach(pl.x, target.x, target.speed);
      const ny = approach(pl.y, target.y, target.speed);
      const dx = nx - pl.x;
      const dy = ny - pl.y;
      if (!dx && !dy) return;
      s.players.forEach((p, k) => {
        if (!opt.local[k] || p.dead || !onPlat(p, pl)) return;
        p.x += dx;
        p.y += dy;
      });
      pl.x = nx;
      pl.y = ny;
    });
  }

  /** Each player picks up only their own cups. */
  function stepGems(s) {
    s.L.gems.forEach((g, i) => {
      if (s.gems[i]) return;
      const p = s.players[g.who];
      const gx = g.x * T - GEM_HALF;
      const gy = g.y * T - GEM_HALF;
      const size = GEM_HALF * 2;
      if (p.dead || !overlap(p.x, p.y, PW, PH, gx, gy, size, size)) return;
      s.gems[i] = true;
      s.events.push({ type: "gem", i });
    });
  }

  /** Note which players are standing in front of their own door. */
  function stepDoors(s) {
    s.players.forEach((p, k) => {
      const d = s.L.doors.find((door) => door.who === k);
      const cx = p.x + PW / 2;
      const inFrame = cx > d.x * T && cx < (d.x + DOOR_W) * T;
      const onSill = Math.abs(p.y + PH - d.y * T) < DOOR_TOL;
      p.atDoor = !p.dead && p.grounded && inFrame && onSill;
    });
  }

  /** Decide deaths, restarts and wins. Only the deciding side runs this. */
  function stepRules(s) {
    const P = s.players;
    if (s.phase === "dead") {
      s.phaseT++;
      if (s.phaseT >= DEAD_HOLD) s.phase = "restart";
      return;
    }
    s.time++;
    if (P.some((p) => p.dead)) {
      s.phase = "dead";
      s.phaseT = 0;
      return;
    }
    if (!P.every((p) => p.atDoor)) {
      s.doorT = 0;
      return;
    }
    s.doorT++;
    if (s.doorT >= DOOR_HOLD) {
      s.phase = "win";
      s.events.push({ type: "win" });
    }
  }

  /**
   * Advance one frame (1/60 s).
   * opt.auth: this side decides levers, cups, deaths and wins (the host, or
   * same-keyboard play).
   * opt.local[k]: this side moves player k.
   */
  function step(s, inputs, opt) {
    s.events.length = 0;
    if (s.phase === "win" || s.phase === "restart") return;
    stepButtons(s);
    if (opt.auth) stepLevers(s);
    stepPlats(s, opt);
    if (opt.auth) stepGems(s);
    stepDoors(s);
    for (let k = 0; k < PLAYER_COUNT; k++) {
      if (!opt.local[k]) continue;
      const live = s.phase === "play" && inputs[k];
      stepPlayer(s, k, live || NO_INPUT);
    }
    if (opt.auth) stepRules(s);
    s.frame++;
  }

  const Sim = {
    T,
    COLS,
    ROWS,
    W,
    H,
    PW,
    PH,
    DOOR_W,
    DOOR_HOLD,
    createState,
    step,
    tile,
    leverActive,
    onPlat,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = Sim;
  else root.Sim = Sim;
})(typeof window !== "undefined" ? window : globalThis);
