/**
 * Ties everything together: the game loop, the menus and keeping the two
 * players in sync.
 *
 * Online, the host decides the world (lifts, levers, cups, deaths, wins) and
 * each player moves their own character. Both sides send their state many
 * times a second.
 */
(function (root) {
  "use strict";

  const { Sim, Render, Input, Net, UI, Sound } = root;
  const FPS = 60;
  const STEP_MS = 1000 / FPS;
  const MAX_STEPS = 5;
  const NET_EVERY = 8;
  const REMOTE_SMOOTH = 0.3;
  const REMOTE_SNAP = 80;
  const DEATH_BURST = 26;
  const CUP_BURST = 12;
  const DUST_COUNT = 4;
  const DUST_COLOR = "#e9dcc6";
  const HALF = 0.5;
  const STORE_KEY = "badu.names";
  const DEFAULT_NAMES = ["Rishi", "Avni"];
  const PLAYERS = [0, 1];
  const ROOM_PARAM = "room";
  const RELAY_PARAM = "relay";
  const WAITING = "Waiting for the link to be opened…";

  let levels = null;
  let art = null;
  const session = {
    mode: null,
    me: 0,
    names: DEFAULT_NAMES.slice(),
    state: null,
    epoch: 0,
    running: false,
    paused: false,
    finale: false,
    winShown: false,
    view: [],
    seen: null,
    ticks: 0,
    acc: 0,
    last: 0,
    link: "",
    wish: null,
    lastWish: 0,
  };

  /** True when this side decides the world. */
  function isAuth() {
    return session.mode !== "guest";
  }

  /** Which players this side moves. */
  function localFlags() {
    if (session.mode === "local") return [true, true];
    return PLAYERS.map((who) => who === session.me);
  }

  /** The player on the other end of the link. */
  function other() {
    return 1 - session.me;
  }

  /** Names typed last time, if any. */
  function loadNames() {
    try {
      const saved = JSON.parse(root.localStorage.getItem(STORE_KEY));
      return Array.isArray(saved) ? saved : DEFAULT_NAMES.slice();
    } catch (err) {
      return DEFAULT_NAMES.slice();
    }
  }

  /** Remember the names for next time. */
  function saveNames() {
    try {
      root.localStorage.setItem(STORE_KEY, JSON.stringify(session.names));
    } catch (err) {
      session.link = session.link || "";
    }
  }

  /** The level hint with both names filled in. */
  function hintFor(level) {
    return level.hint
      .replace("{0}", session.names[0])
      .replace("{1}", session.names[1]);
  }

  /** Put a level on screen for a given attempt number. */
  function loadLevel(idx, attempt, announce) {
    const s = Sim.createState(levels, idx, attempt);
    session.state = s;
    session.winShown = false;
    session.view = s.players.map((p) => ({ x: p.x, y: p.y }));
    session.seen = {
      gems: s.gems.slice(),
      levers: s.levers.slice(),
      dead: [false, false],
    };
    Render.setLevel(s);
    UI.show(null);
    UI.toggle("hud", true);
    UI.toggle("touch", Input.isTouch());
    if (announce) {
      const step = `Stop ${idx + 1} of ${levels.length}`;
      UI.card(step, s.L, hintFor(s.L));
    }
  }

  /** Begin a level from the top. */
  function startLevel(idx) {
    session.epoch++;
    session.finale = false;
    session.running = true;
    loadLevel(idx, session.epoch, true);
  }

  /** Try the same level again. */
  function restart() {
    session.epoch++;
    loadLevel(session.state.idx, session.epoch, false);
  }

  /** Show the ending. */
  function showFinale() {
    const text = `${session.names[0]} and ${session.names[1]} made it to dinner.`;
    UI.toggle("hud", false);
    UI.toggle("touch", false);
    UI.finale(text);
  }

  /** Move on after a win: next level, or the ending after the last one. */
  function advance() {
    const next = session.state.idx + 1;
    if (next < levels.length) {
      startLevel(next);
      return;
    }
    session.finale = true;
    showFinale();
  }

  /** Carry out a request. Only the deciding side runs this. */
  function perform(what) {
    if (!session.running) return;
    if (what === "next" && session.state.phase === "win") advance();
    else if (what === "restart" && !session.finale) restart();
    else if (what === "replay") startLevel(session.state.idx);
    else if (what === "again") startLevel(0);
  }

  /**
   * Ask for something to happen. A guest's request rides along with every
   * update until the host confirms it, so a dropped message cannot lose it.
   */
  function ask(what) {
    if (isAuth()) perform(what);
    else session.wish = { id: Date.now(), what };
  }

  /** The fields of a player that travel over the link. */
  function pack(p) {
    return {
      x: p.x,
      y: p.y,
      vx: p.vx,
      vy: p.vy,
      g: p.grounded,
      f: p.face,
      d: p.dead,
      w: p.walk,
      wd: p.wading,
    };
  }

  /** Apply the other player's fields to our copy of them. */
  function unpack(p, data) {
    p.x = data.x;
    p.y = data.y;
    p.vx = data.vx;
    p.vy = data.vy;
    p.grounded = data.g;
    p.face = data.f;
    p.dead = data.d;
    p.walk = data.w;
    p.wading = data.wd;
  }

  /** Send our side of the game to the other player. */
  function sendState() {
    const s = session.state;
    const mine = pack(s.players[session.me]);
    if (session.mode === "guest") {
      Net.send({ k: "p", ep: s.attempt, p: mine, wish: session.wish });
      return;
    }
    Net.send({
      k: "s",
      lv: s.idx,
      ep: s.attempt,
      ph: s.phase,
      tm: s.time,
      fin: session.finale,
      ack: session.lastWish,
      pl: s.plats.map((pl) => [pl.x, pl.y]),
      lev: s.levers,
      gem: s.gems,
      p: mine,
    });
  }

  /** Guest: take the host's word for the state of the world. */
  function applySnapshot(msg) {
    const stale = !session.running || !session.state;
    const s0 = session.state;
    if (stale || msg.lv !== s0.idx || msg.ep !== s0.attempt) {
      session.running = true;
      loadLevel(msg.lv, msg.ep, true);
    }
    const s = session.state;
    s.phase = msg.ph;
    s.time = msg.tm;
    s.levers = msg.lev;
    s.gems = msg.gem;
    msg.pl.forEach((pos, i) => {
      s.plats[i].nx = pos[0];
      s.plats[i].ny = pos[1];
    });
    unpack(s.players[other()], msg.p);
    if (session.wish && msg.ack === session.wish.id) session.wish = null;
    if (msg.fin && !session.finale) showFinale();
    session.finale = msg.fin;
  }

  /** Guest: the host's welcome, saying who plays whom. */
  function applyConfig(msg) {
    session.names = msg.names;
    session.me = 1 - msg.hostIs;
  }

  /** Handle a message from the other player. */
  function onData(msg) {
    if (session.mode === "guest") {
      if (msg.k === "cfg") applyConfig(msg);
      else if (msg.k === "s") applySnapshot(msg);
      return;
    }
    if (msg.k !== "p") return;
    if (msg.wish && msg.wish.id !== session.lastWish) {
      session.lastWish = msg.wish.id;
      perform(msg.wish.what);
    }
    const s = session.state;
    if (session.running && msg.ep === s.attempt) {
      unpack(s.players[other()], msg.p);
    }
  }

  /** Puffs of colour when a cup is collected or someone is lost. */
  function effects() {
    const s = session.state;
    s.gems.forEach((got, i) => {
      if (!got || session.seen.gems[i]) return;
      const gem = s.L.gems[i];
      const color = art.players[gem.who].color;
      Render.burst(gem.x * Sim.T, gem.y * Sim.T, color, CUP_BURST);
      Sound.sfx("cup");
    });
    if (s.levers.some((pos, i) => pos !== session.seen.levers[i])) {
      Sound.sfx("lever");
    }
    session.seen.levers = s.levers.slice();
    session.seen.gems = s.gems.slice();
    s.players.forEach((p, who) => {
      if (p.dead && !session.seen.dead[who]) {
        Render.burst(p.x, p.y, art.players[who].color, DEATH_BURST);
        Sound.sfx("die");
      }
      session.seen.dead[who] = p.dead;
    });
  }

  /** A hop sound and a puff of dust when a local player jumps or lands. */
  function footsteps() {
    const s = session.state;
    s.events.forEach((event) => {
      if (event.type !== "jump" && event.type !== "land") return;
      const p = s.players[event.i];
      Sound.sfx(event.type);
      Render.burst(p.x + Sim.PW * HALF, p.y + Sim.PH, DUST_COLOR, DUST_COUNT);
    });
  }

  /** Keys for both players this frame. */
  function readInputs() {
    if (session.mode === "local") {
      return [Input.read("arrows"), Input.read("wasd")];
    }
    const inputs = [null, null];
    inputs[session.me] = Input.read("any");
    return inputs;
  }

  /** The label of the button on the level-complete panel. */
  function nextLabel() {
    const next = levels[session.state.idx + 1];
    return next ? `Next stop: ${next.name}` : "Sit down to dinner";
  }

  /**
   * Between updates, keep the other player moving the way they were going,
   * so they glide instead of hopping from report to report.
   */
  function coast() {
    if (session.mode === "local") return;
    const p = session.state.players[other()];
    if (p.dead) return;
    p.x += p.vx;
    if (!p.grounded) p.y += p.vy;
  }

  /** Advance the game by one frame. */
  function tick() {
    const s = session.state;
    if (!session.running || !s) return;
    session.ticks++;
    coast();
    Sim.step(s, readInputs(), { auth: isAuth(), local: localFlags() });
    footsteps();
    effects();
    if (isAuth() && s.phase === "restart") restart();
    if (session.state.phase === "win" && !session.winShown) {
      session.winShown = true;
      Sound.sfx("win");
      UI.win(session.state, nextLabel());
    }
    const online = session.mode !== "local";
    if (online && session.ticks % NET_EVERY === 0) sendState();
  }

  /** Ease the other player toward their latest reported position. */
  function smoothView() {
    const local = localFlags();
    session.state.players.forEach((p, who) => {
      const v = session.view[who];
      const far = Math.abs(p.x - v.x) + Math.abs(p.y - v.y) > REMOTE_SNAP;
      const ease = local[who] || far ? 1 : REMOTE_SMOOTH;
      v.x += (p.x - v.x) * ease;
      v.y += (p.y - v.y) * ease;
    });
  }

  /** One screen refresh: catch the game up, then draw. */
  function frame(now) {
    root.requestAnimationFrame(frame);
    session.acc += Math.min(now - session.last, STEP_MS * MAX_STEPS);
    session.last = now;
    while (session.acc >= STEP_MS) {
      tick();
      session.acc -= STEP_MS;
    }
    if (!session.state) return;
    smoothView();
    Render.draw(session.state, { pos: session.view, names: session.names });
    if (session.running) UI.hud(session.state, session.names);
  }

  /** Read the menu into the session. Returns the level to start at. */
  function readMenu() {
    const choice = UI.menuChoice(DEFAULT_NAMES);
    session.names = choice.names;
    saveNames();
    return choice.level;
  }

  /** Back to the front page, with level one as the backdrop. */
  function toMenu() {
    Net.close();
    session.mode = null;
    session.running = false;
    session.paused = false;
    session.finale = false;
    loadLevel(0, 0, false);
    UI.toggle("hud", false);
    UI.toggle("touch", false);
    UI.toggle("card", false);
    UI.show("menu");
  }

  /** Redraw the waiting room for the host. */
  function showHostLobby(status) {
    UI.lobby({
      host: true,
      link: session.link,
      status,
      me: session.me,
      names: session.names,
    });
  }

  /** Host: open a room and show the link to send. */
  function hostGame() {
    const level = readMenu();
    const code = Net.makeCode();
    const here = root.location;
    const base = `${here.origin}${here.pathname}?${ROOM_PARAM}=${code}`;
    session.mode = "host";
    session.link = "";
    showHostLobby("Opening the room…");
    Net.on("ready", (relay) => {
      session.link = `${base}&${RELAY_PARAM}=${relay}`;
      showHostLobby(WAITING);
    });
    Net.on("open", () => {
      Net.send({ k: "cfg", names: session.names, hostIs: session.me });
      if (!session.running && !session.paused) startLevel(level);
    });
    Net.host(code);
  }

  /** Guest: join the room named in the link. */
  function joinGame(code, relay) {
    session.mode = "guest";
    UI.lobby({ host: false, status: "Connecting…", names: session.names });
    Net.on("ready", () => UI.lobbyStatus("Knocking…"));
    Net.on("open", () => UI.lobbyStatus("Connected. Starting…"));
    Net.join(code, relay);
  }

  /** Both players on one keyboard. */
  function localGame() {
    const level = readMenu();
    session.mode = "local";
    startLevel(level);
  }

  /** Host picks which character they play. */
  function playAs(who) {
    session.me = who;
    showHostLobby(session.link ? WAITING : "Opening the room…");
  }

  /** The other player went quiet, or the relay could not be reached. */
  function lostLink(text) {
    if (session.mode === null || session.mode === "local") return;
    session.paused = session.running;
    session.running = false;
    UI.toggle("hud", false);
    UI.toggle("touch", false);
    UI.notice(text);
  }

  /** The other player is back: carry on where we were. */
  function resume() {
    if (!session.paused) return;
    session.paused = false;
    session.running = true;
    session.winShown = false;
    UI.show(null);
    if (session.finale) showFinale();
    else UI.toggle("hud", true);
  }

  /** Leave a broken game and clear the room from the address bar. */
  function leave() {
    root.history.replaceState(null, "", root.location.pathname);
    toMenu();
  }

  /** Mute or unmute, and show which on the corner button. */
  function toggleSound() {
    const muted = Sound.toggle();
    document.getElementById("btn-mute").classList.toggle("off", muted);
  }

  /** Keys that are not movement. */
  function onKey(code) {
    Sound.unlock();
    if (!session.running) return;
    if (code === "KeyM") toggleSound();
    if (code === "KeyR") ask("restart");
    if (code === "Enter") ask("next");
  }

  /** Wire the buttons and start the loop. */
  function boot() {
    Render.init(document.getElementById("game"), art);
    Input.init(document.getElementById("touch"), onKey);
    session.names = loadNames();
    UI.initMenu(levels, session.names);
    UI.onClick("btn-mute", toggleSound);
    root.addEventListener("pointerdown", Sound.unlock);
    UI.onClick("btn-local", localGame);
    UI.onClick("btn-online", hostGame);
    UI.onClick("btn-copy", UI.copyLink);
    UI.onClick("btn-back", toMenu);
    UI.onClick("btn-notice", leave);
    UI.onClick("btn-next", () => ask("next"));
    UI.onClick("btn-replay", () => ask("replay"));
    UI.onClick("btn-again", () => ask("again"));
    PLAYERS.forEach((who) => UI.onClick("btn-as" + who, () => playAs(who)));
    Net.on("data", onData);
    Net.on("quiet", () => lostLink("Waiting for the other player…"));
    Net.on("back", resume);
    Net.on("error", () => lostLink("Could not connect. Try again."));
    toMenu();
    const query = new URLSearchParams(root.location.search);
    if (query.get(ROOM_PARAM)) {
      joinGame(query.get(ROOM_PARAM), query.get(RELAY_PARAM));
    }
    root.requestAnimationFrame(frame);
  }

  /** Fetch a JSON file that sits next to the page. */
  function loadJson(path) {
    return root.fetch(path).then((response) => response.json());
  }

  const FILES = ["src/levels.json", "src/art.json", "src/music.json"];
  Promise.all(FILES.map(loadJson)).then((files) => {
    levels = files[0];
    art = files[1];
    Sound.init(files[2]);
    boot();
  });

  /** Handles for tests and for poking at the game from the console. */
  root.Badu = { session, tick, startLevel, ask };
})(window);
