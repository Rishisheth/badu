/**
 * Proves every level can be finished by two players, and that the hazards
 * really block the wrong player. Run with: node test/solve.js
 *
 * Scripts live in solutions.json. Each step is one of:
 *   ["walk", player, column]            walk until centred on a column
 *   ["jump", player, takeoff, column]   run, jump at takeoff, land on column
 *   ["wait", frames]
 *   ["up" | "down" | "left", lift, tile] wait until a lift passes a tile line
 *   ["place", player, column]           move a player (test setup only)
 */
"use strict";
const Sim = require("../src/sim.js");
const LEVELS = require("../src/levels.json");
const CASES = require("./solutions.json");

const { T, PW, ROWS, COLS } = Sim;
const OPT = { auth: true, local: [true, true] };
const FPS = 60;
const ARRIVE_TOL = 3;
const WALK_TIMEOUT = 900;
const AIR_TIMEOUT = 300;
const WAIT_TIMEOUT = 600;
const SETTLE_FRAMES = 8;
const MIN_AIR_FRAMES = 4;
const WIN_WAIT = 120;
const RESTART_WAIT = 200;
const CUPS_EACH = 3;
const IDLE = { l: false, r: false, j: true, jp: false };

/** Build a bot that can play one level from a script. */
function makeRunner(idx) {
  const s = Sim.createState(LEVELS, idx, 1);
  const label = `level ${idx + 1}`;

  /** Centre of a player, in pixels. */
  function cx(p) {
    return s.players[p].x + PW / 2;
  }

  /** Advance one frame with one player pressing keys. */
  function tick(p, inp) {
    const inputs = [null, null];
    if (p !== undefined) inputs[p] = inp;
    Sim.step(s, inputs, OPT);
    if (s.phase === "dead") throw new Error(`${label}: someone died`);
  }

  /** Keys that move a player toward a pixel position. */
  function steer(p, tx) {
    const x = cx(p);
    if (Math.abs(x - tx) < ARRIVE_TOL) return IDLE;
    return { l: x > tx, r: x < tx, j: true, jp: false };
  }

  /** Walk until centred on a column, then let the player settle. */
  function walk(p, col) {
    const tx = col * T;
    for (let n = 0; Math.abs(cx(p) - tx) >= ARRIVE_TOL; n++) {
      if (n > WALK_TIMEOUT) {
        const at = (cx(p) / T).toFixed(2);
        throw new Error(`${label}: stuck at ${at} walking to ${col}`);
      }
      tick(p, steer(p, tx));
    }
    for (let n = 0; n < SETTLE_FRAMES; n++) tick();
  }

  /** Run toward a column, jump at the takeoff column, steer to land. */
  function jump(p, takeoff, col) {
    const tx = col * T;
    const dir = tx > cx(p) ? 1 : -1;
    const keys = { l: dir < 0, r: dir > 0, j: true, jp: false };
    const before = () => (dir > 0 ? cx(p) < takeoff * T : cx(p) > takeoff * T);
    for (let n = 0; before(); n++) {
      if (n > WALK_TIMEOUT) throw new Error(`${label}: run-up to ${takeoff}`);
      tick(p, keys);
    }
    tick(p, { l: keys.l, r: keys.r, j: true, jp: true });
    for (let n = 0; n < MIN_AIR_FRAMES || !s.players[p].grounded; n++) {
      if (n > AIR_TIMEOUT) throw new Error(`${label}: never landed`);
      tick(p, steer(p, tx));
    }
    walk(p, col);
  }

  /** Wait until a condition on the state holds. */
  function until(test, what) {
    for (let n = 0; !test(); n++) {
      if (n > WAIT_TIMEOUT) throw new Error(`${label}: never happened: ${what}`);
      tick();
    }
  }

  const ops = {
    walk: (op) => walk(op[1], op[2]),
    jump: (op) => jump(op[1], op[2], op[3]),
    wait: (op) => until(() => s.frame >= op.startFrame + op[1], "wait"),
    up: (op) => until(() => s.plats[op[1]].y <= op[2] * T, op.join(" ")),
    down: (op) => until(() => s.plats[op[1]].y >= op[2] * T, op.join(" ")),
    left: (op) => until(() => s.plats[op[1]].x <= op[2] * T, op.join(" ")),
    place: (op) => {
      s.players[op[1]].x = op[2] * T - PW / 2;
    },
  };

  /** Play a whole script. Throws if anyone dies or gets stuck. */
  function run(script) {
    script.forEach((step) => {
      const op = step.slice();
      op.startFrame = s.frame;
      ops[op[0]](op);
    });
  }

  return { s, tick, run };
}

let failed = 0;

/** Run one named check and print the result. */
function check(name, fn) {
  try {
    fn();
    console.log("PASS  " + name);
  } catch (e) {
    failed++;
    console.log("FAIL  " + name + "\n      " + e.message);
  }
}

/** Where both players ended up, for a failure message. */
function describePlayers(s) {
  return s.players
    .map((p) => {
      const col = ((p.x + PW / 2) / T).toFixed(1);
      const row = ((p.y + Sim.PH) / T).toFixed(1);
      return `(${col}, ${row}) atDoor=${p.atDoor}`;
    })
    .join(" and ");
}

/** The script for a case, with an optional head start from the solution. */
function fullScript(c) {
  const head = CASES.solutions[c.level].slice(0, c.prefix || 0);
  return head.concat(c.script);
}

LEVELS.forEach((L, i) => {
  check(`level ${i + 1} is well formed`, () => {
    if (L.map.length !== ROWS) throw new Error(`${L.map.length} rows`);
    L.map.forEach((row, k) => {
      if (row.length !== COLS) throw new Error(`row ${k}: ${row.length} wide`);
    });
    const s = Sim.createState(LEVELS, i, 1);
    L.plats.forEach((p) => {
      p.trig.forEach((token) => {
        const parts = token.split(":");
        const known = s.ix[parts[0]] && s.ix[parts[0]][parts[1]] !== undefined;
        if (!known) throw new Error("unknown trigger " + token);
      });
    });
    [0, 1].forEach((who) => {
      const cups = L.gems.filter((g) => g.who === who).length;
      if (cups !== CUPS_EACH) throw new Error(`player ${who}: ${cups} cups`);
    });
  });

  check(`level ${i + 1} "${L.name}" can be finished`, () => {
    const r = makeRunner(i);
    r.run(CASES.solutions[i]);
    for (let n = 0; n < WIN_WAIT && r.s.phase !== "win"; n++) r.tick();
    if (r.s.phase !== "win") {
      throw new Error("no win; players at " + describePlayers(r.s));
    }
    console.log(`      solved in ${(r.s.time / FPS).toFixed(1)} s of play`);
  });
});

CASES.blocked.forEach((c) => {
  check(c.name, () => {
    let stopped = false;
    try {
      makeRunner(c.level).run(fullScript(c));
    } catch (e) {
      stopped = true;
    }
    if (!stopped) throw new Error("the player got through");
  });
});

CASES.allowed.forEach((c) => {
  check(c.name, () => makeRunner(c.level).run(fullScript(c)));
});

check("a death restarts the level after a pause", () => {
  const r = makeRunner(0);
  try {
    r.run(CASES.blocked[0].script);
  } catch (e) {
    r.s.events.length = 0;
  }
  for (let n = 0; n < RESTART_WAIT && r.s.phase !== "restart"; n++) {
    Sim.step(r.s, [null, null], OPT);
  }
  if (r.s.phase !== "restart") throw new Error("phase is " + r.s.phase);
});

console.log(failed ? `\n${failed} FAILED` : "\nall passed");
process.exit(failed ? 1 : 0);
