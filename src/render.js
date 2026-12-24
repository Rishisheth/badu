/**
 * Drawing. Everything on screen is described as plain shape lists in
 * art.json; this file knows how to paint those lists and how to lay out a
 * level from the game state.
 */
(function (root) {
  "use strict";

  const { T, COLS, ROWS, W, H, PW, PH, DOOR_W } = root.Sim;
  const TAU = Math.PI * 2;
  const HALF = 0.5;
  /** Screen pixels per art pixel: the game is drawn small, then blown up. */
  const PIXEL = 2;
  const PARITY = 2;
  const AIR = ".";
  const WALL = "#";
  const RAIL = "x";

  /** Tiles. */
  const CAP_H = 6;
  const CAP_LINE_H = 1;
  const CHECK = 8;
  const CHECK_EVERY = 2;
  const POOL_H = 14;
  const FOAM_H = 4;
  const WAVE_AMP = 1.6;
  const WAVE_FREQ = 0.2;
  const WAVE_SPEED = 0.08;
  const WAVE_STEP = 4;
  const WAVE_BASE = 3;
  const BOLT_STEP = 8;
  const BOLT_AMP = 4;
  const BOLT_SPEED = 0.9;
  const BOLT_GLOW = 10;
  const BOLT_WIDTH = 2;
  const PLANKS = 3;

  /** Lifts, buttons, levers, doors, cups. */
  const PLAT_RADIUS = 5;
  const PLAT_SHINE = "rgba(255,255,255,0.45)";
  const PLAT_SHADE = "rgba(0,0,0,0.28)";
  const PLAT_EDGE = 3;
  const PLAT_LINE = 2;
  const BUTTON_TRAVEL = 4;
  const LEVER_TILT = 0.6;
  const DOOR_SHUT = "#2a1d18";
  const DOOR_OPEN = "#fff1c1";
  const DOOR_ICON_RISE = 30;
  const DOOR_ICON_SCALE = 0.9;
  const CUP_BOB = 2.5;
  const CUP_BOB_SPEED = 0.07;

  /** Characters. */
  const CHAR_SCALE = 1.15;
  const CHAR_RIM = "rgba(255,236,205,0.4)";
  const CHAR_RIM_BLUR = 2;
  const LEG_SWING = 0.7;
  const ARM_RATIO = 0.8;
  const AIR_LEG_A = 0.5;
  const AIR_LEG_B = -0.35;
  const AIR_ARM = -1.1;
  const HAIR_SWAY = 0.05;
  const HAIR_MAX = 0.35;
  const WALK_MIN = 0.3;
  const TAG_RISE = 66;
  const TAG_FONT = "600 13px 'Pixelify Sans', Helvetica, sans-serif";
  const TAG_OUTLINE = 3;
  const TAG_SHADOW = "rgba(0,0,0,0.65)";
  const TAG_COLOR = "#ffffff";

  /** Particles. */
  const PARTICLE_LIFE = 34;
  const PARTICLE_SPEED = 3.2;
  const PARTICLE_GRAV = 0.18;
  const PARTICLE_SIZE = 4;
  const PARTICLE_LIFT = 1.5;
  const SPLASH_EVERY = 6;
  const SPLASH_COUNT = 2;

  let art = null;
  let ctx = null;
  let scene = null;
  let sceneCtx = null;
  let staticLayer = null;
  let pools = [];
  const particles = [];

  /** Resolve "$name" colours against the variables passed with a shape list. */
  function pick(value, vars) {
    const isVar = typeof value === "string" && value[0] === "$";
    return isVar ? vars[value.slice(1)] : value;
  }

  /** Fill and outline the path just traced, as the shape asks. */
  function paint(g, it, vars) {
    if (it.f) {
      g.fillStyle = pick(it.f, vars);
      g.fill();
    }
    if (it.s) {
      g.strokeStyle = pick(it.s, vars);
      g.lineWidth = it.lw || 1;
      g.stroke();
    }
  }

  /** Trace a flat list of x, y pairs. */
  function tracePoints(g, pts) {
    g.moveTo(pts[0], pts[1]);
    pts.forEach((x, i) => {
      if (i > 1 && i % PARITY === 0) g.lineTo(x, pts[i + 1]);
    });
  }

  /** One tracer per simple shape type in art.json. */
  const TRACERS = {
    /** Rectangle, optionally with rounded corners. */
    r(g, it) {
      if (it.rad) g.roundRect(it.x, it.y, it.w, it.h, it.rad);
      else g.rect(it.x, it.y, it.w, it.h);
    },
    /** Circle. */
    c(g, it) {
      g.arc(it.x, it.y, it.r, 0, TAU);
    },
    /** Ellipse. */
    e(g, it) {
      g.ellipse(it.x, it.y, it.rx, it.ry, 0, 0, TAU);
    },
    /** Closed polygon. */
    p(g, it) {
      tracePoints(g, it.pts);
      g.closePath();
    },
    /** Open line through points. */
    l(g, it) {
      tracePoints(g, it.pts);
    },
    /** Arc, closed when it is filled. */
    a(g, it) {
      g.arc(it.x, it.y, it.r, it.a0, it.a1);
      if (it.f) g.closePath();
    },
  };

  /** A group: move, slide and rotate its children together. */
  function drawGroup(g, it, vars) {
    const slideX = it.dx ? vars[it.dx] || 0 : 0;
    const slideY = it.dy ? vars[it.dy] || 0 : 0;
    g.translate((it.x || 0) + slideX, (it.y || 0) + slideY);
    if (it.rot) {
      g.translate(it.px, it.py);
      g.rotate(vars[it.rot] || 0);
      g.translate(-it.px, -it.py);
    }
    drawShapes(g, it.items, vars);
  }

  /** Repeat children n times, stepping by dx and dy. */
  function drawRepeat(g, it, vars) {
    for (let k = 0; k < it.n; k++) {
      g.save();
      g.translate(k * (it.dx || 0), k * (it.dy || 0));
      drawShapes(g, it.items, vars);
      g.restore();
    }
  }

  /** A rectangle filled top to bottom with a gradient. */
  function drawGradient(g, it) {
    const grad = g.createLinearGradient(0, it.y, 0, it.y + it.h);
    it.stops.forEach((stop) => grad.addColorStop(stop[0], stop[1]));
    g.fillStyle = grad;
    g.fillRect(it.x, it.y, it.w, it.h);
  }

  /** A line of text. */
  function drawText(g, it, vars) {
    g.font = it.font;
    g.textAlign = it.align || "left";
    g.fillStyle = pick(it.f, vars);
    g.fillText(it.text, it.x, it.y);
  }

  /** Paint a list of shapes from art.json. */
  function drawShapes(g, items, vars) {
    items.forEach((it) => {
      g.save();
      if (it.al !== undefined) g.globalAlpha *= it.al;
      if (it.glow) {
        g.shadowColor = it.glow[0];
        g.shadowBlur = it.glow[1];
      }
      if (it.t === "g") drawGroup(g, it, vars);
      else if (it.t === "rep") drawRepeat(g, it, vars);
      else if (it.t === "grad") drawGradient(g, it);
      else if (it.t === "txt") drawText(g, it, vars);
      else {
        g.lineCap = "round";
        g.lineJoin = "round";
        g.beginPath();
        TRACERS[it.t](g, it);
        paint(g, it, vars);
      }
      g.restore();
    });
  }

  /** Draw a shape list at a position, optionally scaled. */
  function drawAt(g, items, x, y, vars, scale) {
    g.save();
    g.translate(x, y);
    if (scale) g.scale(scale, scale);
    drawShapes(g, items, vars);
    g.restore();
  }

  /** Mortar lines of one brick tile; odd rows are shifted half a brick. */
  function traceBrick(g, x, y, r) {
    const half = T * HALF;
    const shift = r % PARITY ? half : 0;
    g.moveTo(x, y + half);
    g.lineTo(x + T, y + half);
    g.moveTo(x + shift, y);
    g.lineTo(x + shift, y + half);
    g.moveTo(x + half - shift * HALF, y + half);
    g.lineTo(x + half - shift * HALF, y + T);
  }

  /** Plank lines of one wood tile, with a joint that alternates. */
  function traceWood(g, x, y, c, r) {
    const plank = T / PLANKS;
    for (let k = 1; k < PLANKS; k++) {
      g.moveTo(x, y + k * plank);
      g.lineTo(x + T, y + k * plank);
    }
    const joint = (c + r) % PARITY ? plank : 0;
    g.moveTo(x + T * HALF, y + joint);
    g.lineTo(x + T * HALF, y + joint + plank);
  }

  /** Mortar, slab or plank lines on one tile. */
  function drawPattern(g, look, c, r) {
    const x = c * T;
    const y = r * T;
    g.strokeStyle = look.line;
    g.lineWidth = 1;
    g.beginPath();
    if (look.pattern === "brick") traceBrick(g, x, y, r);
    else if (look.pattern === "wood") traceWood(g, x, y, c, r);
    else g.rect(x, y, T, T);
    g.stroke();
  }

  /** The walkable strip along the top of a floor tile. */
  function drawCap(g, look, c, r) {
    const x = c * T;
    const y = r * T;
    g.fillStyle = look.cap;
    g.fillRect(x, y, T, CAP_H);
    g.fillStyle = look.capLine;
    if (!look.check) {
      g.fillRect(x, y + CAP_H - CAP_LINE_H, T, CAP_LINE_H);
      return;
    }
    for (let k = 0; k < T / CHECK; k += CHECK_EVERY) {
      g.fillRect(x + k * CHECK, y, CHECK, CAP_H);
    }
  }

  /** One solid tile on the static layer. */
  function drawTile(g, s, look, c, r) {
    const ch = root.Sim.tile(s, c, r);
    g.fillStyle = look.base;
    g.fillRect(c * T, r * T, T, T);
    drawPattern(g, look, c, r);
    if (ch !== WALL) {
      g.fillStyle = art.liquids[ch].body;
      g.fillRect(c * T, r * T, T, POOL_H);
      pools.push({ c, r, ch });
    } else if (root.Sim.tile(s, c, r - 1) === AIR) {
      drawCap(g, look, c, r);
    }
  }

  /** A canvas one art pixel per PIXEL screen pixels. */
  function smallCanvas() {
    const canvas = document.createElement("canvas");
    canvas.width = W / PIXEL;
    canvas.height = H / PIXEL;
    return canvas;
  }

  /** Backdrop and tiles never change within a level, so paint them once. */
  function setLevel(s) {
    const look = art.themes[s.L.theme];
    staticLayer = smallCanvas();
    const g = staticLayer.getContext("2d");
    g.scale(1 / PIXEL, 1 / PIXEL);
    pools = [];
    particles.length = 0;
    drawShapes(g, look.bg, {});
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        if (root.Sim.tile(s, c, r) !== AIR) drawTile(g, s, look.tile, c, r);
      }
    }
  }

  /** Rippling surface of an espresso or matcha pool tile. */
  function drawLiquid(g, pool, frame) {
    const look = art.liquids[pool.ch];
    const x0 = pool.c * T;
    const y0 = pool.r * T;
    g.fillStyle = look.top;
    g.beginPath();
    g.moveTo(x0, y0 + WAVE_BASE + FOAM_H);
    for (let dx = 0; dx <= T; dx += WAVE_STEP) {
      const phase = frame * WAVE_SPEED + (x0 + dx) * WAVE_FREQ;
      g.lineTo(x0 + dx, y0 + WAVE_BASE + Math.sin(phase) * WAVE_AMP);
    }
    g.lineTo(x0 + T, y0 + WAVE_BASE + FOAM_H);
    g.closePath();
    g.fill();
  }

  /** Crackling bolt along a third-rail tile; it flickers every other frame. */
  function drawBolt(g, pool, frame) {
    const look = art.liquids[pool.ch];
    const x0 = pool.c * T;
    const y0 = pool.r * T + POOL_H * HALF;
    g.save();
    g.strokeStyle = frame % PARITY ? look.top : look.spark;
    g.shadowColor = look.top;
    g.shadowBlur = BOLT_GLOW;
    g.lineWidth = BOLT_WIDTH;
    g.beginPath();
    g.moveTo(x0, y0);
    for (let dx = BOLT_STEP; dx <= T; dx += BOLT_STEP) {
      const jitter = Math.sin((x0 + dx) * BOLT_SPEED + frame * BOLT_SPEED);
      g.lineTo(x0 + dx, y0 + jitter * BOLT_AMP);
    }
    g.stroke();
    g.restore();
  }

  /** Lifts and bridges, in their link colour. */
  function drawPlats(g, s) {
    s.plats.forEach((pl, i) => {
      const x = pl.x + PLAT_EDGE;
      const w = pl.w - PLAT_EDGE - PLAT_EDGE;
      g.fillStyle = s.L.plats[i].color;
      g.beginPath();
      g.roundRect(pl.x, pl.y, pl.w, pl.h, PLAT_RADIUS);
      g.fill();
      g.fillStyle = PLAT_SHINE;
      g.fillRect(x, pl.y + PLAT_LINE, w, PLAT_LINE);
      g.fillStyle = PLAT_SHADE;
      g.fillRect(x, pl.y + pl.h - PLAT_EDGE, w, PLAT_LINE);
    });
  }

  /** Doors, with each player's cup on their own door. */
  function drawDoors(g, s) {
    s.L.doors.forEach((d) => {
      const look = art.players[d.who];
      const open = s.players[d.who].atDoor;
      const vars = {
        color: look.color,
        dark: look.dark,
        inner: open ? DOOR_OPEN : DOOR_SHUT,
      };
      drawAt(g, art.props.door, d.x * T, d.y * T, vars);
      const iconX = (d.x + DOOR_W * HALF) * T;
      const iconY = d.y * T - DOOR_ICON_RISE;
      drawAt(g, art.props.cups[d.who], iconX, iconY, {}, DOOR_ICON_SCALE);
    });
  }

  /** Buttons, levers and the cups still waiting to be collected. */
  function drawProps(g, s) {
    s.L.buttons.forEach((b, i) => {
      const vars = { color: b.color, press: s.buttons[i] ? BUTTON_TRAVEL : 0 };
      drawAt(g, art.props.button, b.x * T, (b.y + 1) * T, vars);
    });
    s.L.levers.forEach((l, i) => {
      const vars = { color: l.color, tilt: s.levers[i] * LEVER_TILT };
      drawAt(g, art.props.lever, l.x * T, (l.y + 1) * T, vars);
    });
    s.L.gems.forEach((gem, i) => {
      if (s.gems[i]) return;
      const bob = Math.sin(s.frame * CUP_BOB_SPEED + i) * CUP_BOB;
      drawAt(g, art.props.cups[gem.who], gem.x * T, gem.y * T + bob, {});
    });
  }

  /** Limb and hair angles for a character this frame. */
  function poseOf(p) {
    const sway = Math.max(-HAIR_MAX, -Math.abs(p.vx) * HAIR_SWAY);
    if (!p.grounded) {
      return {
        legA: AIR_LEG_A,
        legB: AIR_LEG_B,
        armA: AIR_ARM,
        armB: -AIR_ARM,
        hair: sway,
      };
    }
    const moving = Math.abs(p.vx) > WALK_MIN;
    const swing = moving ? Math.sin(p.walk) * LEG_SWING : 0;
    return {
      legA: swing,
      legB: -swing,
      armA: -swing * ARM_RATIO,
      armB: swing * ARM_RATIO,
      hair: sway,
    };
  }

  /** One character, feet at the bottom centre of their hitbox. */
  function drawChar(g, who, x, y, face, pose) {
    g.save();
    g.translate(x, y);
    g.scale(face * CHAR_SCALE, CHAR_SCALE);
    g.shadowColor = CHAR_RIM;
    g.shadowBlur = CHAR_RIM_BLUR;
    drawShapes(g, art.chars[who], pose);
    g.restore();
  }

  /** Name above a player's head. */
  function drawTag(g, text, x, y) {
    g.font = TAG_FONT;
    g.textAlign = "center";
    g.lineWidth = TAG_OUTLINE;
    g.strokeStyle = TAG_SHADOW;
    g.strokeText(text, x, y);
    g.fillStyle = TAG_COLOR;
    g.fillText(text, x, y);
  }

  /** Both players, where the view says to show them. */
  function drawPlayers(g, s, view) {
    s.players.forEach((p, k) => {
      if (p.dead) return;
      const x = view.pos[k].x + PW * HALF;
      const y = view.pos[k].y + PH;
      drawChar(g, k, x, y, p.face, poseOf(p));
      const moving = Math.abs(p.vx) > WALK_MIN;
      if (p.wading && moving && s.frame % SPLASH_EVERY === 0) {
        burst(x, y, art.liquids[p.wading].top, SPLASH_COUNT);
      }
    });
  }

  /** Name tags, drawn sharp on top of the blown-up scene. */
  function drawTags(g, s, view) {
    s.players.forEach((p, k) => {
      if (p.dead) return;
      const x = view.pos[k].x + PW * HALF;
      drawTag(g, view.names[k], x, view.pos[k].y + PH - TAG_RISE);
    });
  }

  /** Throw a puff of coloured specks from a point. */
  function burst(x, y, color, count) {
    for (let n = 0; n < count; n++) {
      const angle = Math.random() * TAU;
      const speed = Math.random() * PARTICLE_SPEED;
      particles.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - PARTICLE_LIFT,
        life: PARTICLE_LIFE,
        color,
      });
    }
  }

  /** Move and draw the specks, dropping the ones that have faded. */
  function drawParticles(g) {
    for (let n = particles.length - 1; n >= 0; n--) {
      const q = particles[n];
      q.x += q.vx;
      q.y += q.vy;
      q.vy += PARTICLE_GRAV;
      q.life--;
      if (q.life <= 0) {
        particles.splice(n, 1);
        continue;
      }
      g.globalAlpha = q.life / PARTICLE_LIFE;
      g.fillStyle = q.color;
      g.fillRect(q.x, q.y, PARTICLE_SIZE, PARTICLE_SIZE);
    }
    g.globalAlpha = 1;
  }

  /**
   * Draw one frame.
   * view.pos[k]: where to show player k (smoothed for the remote player).
   * view.names[k]: the name tag for player k.
   */
  function draw(s, view) {
    const g = sceneCtx;
    g.drawImage(staticLayer, 0, 0, W, H);
    drawDoors(g, s);
    pools.forEach((pool) => {
      if (pool.ch === RAIL) drawBolt(g, pool, s.frame);
      else drawLiquid(g, pool, s.frame);
    });
    drawPlats(g, s);
    drawProps(g, s);
    drawPlayers(g, s, view);
    drawParticles(g);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(scene, 0, 0, W, H);
    drawTags(ctx, s, view);
  }

  /** Draw a character, large, on a small canvas of its own (for menus). */
  function portrait(canvas, who, scale) {
    const g = canvas.getContext("2d");
    g.clearRect(0, 0, canvas.width, canvas.height);
    const pose = { legA: 0, legB: 0, armA: 0, armB: 0, hair: 0 };
    g.save();
    g.translate(canvas.width * HALF, canvas.height);
    g.scale(scale, scale);
    drawShapes(g, art.chars[who], pose);
    g.restore();
  }

  /** Hook the renderer up to the game canvas and the art file. */
  function init(canvas, artData) {
    art = artData;
    ctx = canvas.getContext("2d");
    scene = smallCanvas();
    sceneCtx = scene.getContext("2d");
    sceneCtx.scale(1 / PIXEL, 1 / PIXEL);
  }

  root.Render = { init, setLevel, draw, burst, portrait };
})(window);
