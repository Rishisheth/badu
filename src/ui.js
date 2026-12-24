/** Menus, the top bar and the title card. Plain page elements over the canvas. */
(function (root) {
  "use strict";

  const SCREENS = ["menu", "lobby", "win", "finale", "notice"];
  const PORTRAIT_SCALE = 1.1;
  const SECONDS_PER_MINUTE = 60;
  const FPS = 60;
  const TWO_DIGITS = 10;
  const COPIED_MS = 1500;

  /** Look up a page element by id. */
  function el(id) {
    return document.getElementById(id);
  }

  /** Show one full-screen panel, or none when name is null. */
  function show(name) {
    SCREENS.forEach((screen) => {
      el(screen).classList.toggle("hidden", screen !== name);
    });
  }

  /** Show or hide a single element. */
  function toggle(id, visible) {
    el(id).classList.toggle("hidden", !visible);
  }

  /** Run fn when a button is clicked. */
  function onClick(id, fn) {
    el(id).addEventListener("click", fn);
  }

  /** Frames of play as minutes and seconds, like 1:07. */
  function clock(frames) {
    const total = Math.floor(frames / FPS);
    const seconds = total % SECONDS_PER_MINUTE;
    const pad = seconds < TWO_DIGITS ? "0" : "";
    return `${Math.floor(total / SECONDS_PER_MINUTE)}:${pad}${seconds}`;
  }

  /** How many of their cups a player has picked up, like 2/3. */
  function cups(s, who) {
    const mine = s.L.gems.map((gem, i) => ({ gem, got: s.gems[i] }));
    const own = mine.filter((entry) => entry.gem.who === who);
    return `${own.filter((entry) => entry.got).length}/${own.length}`;
  }

  /** Fill the menu: names, level picker and the two portraits. */
  function initMenu(levels, names) {
    [0, 1].forEach((who) => {
      el("name" + who).value = names[who];
      root.Render.portrait(el("portrait" + who), who, PORTRAIT_SCALE);
      root.Render.portrait(el("finale" + who), who, PORTRAIT_SCALE);
    });
    levels.forEach((level, i) => {
      const option = document.createElement("option");
      option.value = String(i);
      option.textContent = `${i + 1}. ${level.name}`;
      el("start-level").appendChild(option);
    });
  }

  /** What the menu currently says: both names and the starting level. */
  function menuChoice(fallback) {
    return {
      names: [0, 1].map((who) => el("name" + who).value.trim() || fallback[who]),
      level: Number(el("start-level").value),
    };
  }

  /** The waiting room. Hosts see the link; guests only see the status. */
  function lobby(info) {
    show("lobby");
    toggle("lobby-host", info.host);
    el("lobby-title").textContent = info.host ? "Invite by link" : "Joining";
    el("lobby-link").value = info.link || "";
    el("lobby-status").textContent = info.status;
    [0, 1].forEach((who) => {
      el("btn-as" + who).textContent = info.names[who];
      el("btn-as" + who).classList.toggle("on", info.me === who);
    });
  }

  /** Change only the status line of the waiting room. */
  function lobbyStatus(text) {
    el("lobby-status").textContent = text;
  }

  /** Copy the invite link and flash the button. */
  function copyLink() {
    const button = el("btn-copy");
    el("lobby-link").select();
    navigator.clipboard.writeText(el("lobby-link").value).then(() => {
      button.textContent = "Copied";
      setTimeout(() => {
        button.textContent = "Copy";
      }, COPIED_MS);
    });
  }

  /** The title card that fades in at the start of a level. */
  function card(step, level, hint) {
    const box = el("card");
    el("card-step").textContent = step;
    el("card-title").textContent = level.name;
    el("card-sub").textContent = level.sub;
    el("card-hint").textContent = hint;
    box.classList.add("hidden");
    box.getBoundingClientRect();
    box.classList.remove("hidden");
  }

  /** Top bar: names, level, clock and cup counts. */
  function hud(s, names) {
    el("hud-level").textContent = s.L.name;
    el("hud-time").textContent = clock(s.time);
    [0, 1].forEach((who) => {
      el("hud-name" + who).textContent = names[who];
      el("hud-cups" + who).textContent = cups(s, who);
    });
  }

  /** The level-complete panel. */
  function win(s, nextLabel) {
    const total = s.gems.filter(Boolean).length;
    el("win-title").textContent = s.L.name;
    el("win-stats").textContent =
      `${clock(s.time)}  ·  ${total} of ${s.gems.length} cups`;
    el("btn-next").textContent = nextLabel;
    show("win");
  }

  /** The ending panel. */
  function finale(text) {
    el("finale-text").textContent = text;
    show("finale");
  }

  /** A message with a single way out, used when the connection drops. */
  function notice(text) {
    el("notice-text").textContent = text;
    show("notice");
  }

  root.UI = {
    show,
    toggle,
    onClick,
    initMenu,
    menuChoice,
    lobby,
    lobbyStatus,
    copyLink,
    card,
    hud,
    win,
    finale,
    notice,
  };
})(window);
