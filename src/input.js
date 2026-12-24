/** Keyboard and touch input, read once per game frame. */
(function (root) {
  "use strict";

  /** Which keys drive each control scheme. */
  const SCHEMES = {
    arrows: { l: ["ArrowLeft"], r: ["ArrowRight"], j: ["ArrowUp"] },
    wasd: { l: ["KeyA"], r: ["KeyD"], j: ["KeyW"] },
    any: {
      l: ["ArrowLeft", "KeyA"],
      r: ["ArrowRight", "KeyD"],
      j: ["ArrowUp", "KeyW", "Space"],
    },
  };
  const GAME_KEYS = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Space"];

  const held = new Set();
  const jumpWasHeld = {};

  /** True when the user is typing in a text box. */
  function typing(event) {
    const tag = event.target && event.target.tagName;
    return tag === "INPUT" || tag === "SELECT";
  }

  /** True when any of the listed keys is down. */
  function anyHeld(codes) {
    return codes.some((code) => held.has(code));
  }

  /**
   * Keys for one player this frame: left, right, j while jump is held, and
   * jp, which is true only on the frame the jump key goes down.
   */
  function read(scheme) {
    const keys = SCHEMES[scheme];
    const jumping = anyHeld(keys.j);
    const pressed = jumping && !jumpWasHeld[scheme];
    jumpWasHeld[scheme] = jumping;
    return {
      l: anyHeld(keys.l),
      r: anyHeld(keys.r),
      j: jumping,
      jp: pressed,
    };
  }

  /** Make an on-screen button behave like a held key. */
  function bindTouchButton(button) {
    const code = button.dataset.key;
    button.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      held.add(code);
    });
    ["pointerup", "pointerleave", "pointercancel"].forEach((name) => {
      button.addEventListener(name, () => held.delete(code));
    });
  }

  /** Start listening. onKey is told about every non-typing key press. */
  function init(touchBar, onKey) {
    root.addEventListener("keydown", (event) => {
      if (typing(event)) return;
      if (GAME_KEYS.includes(event.code)) event.preventDefault();
      held.add(event.code);
      if (!event.repeat) onKey(event.code);
    });
    root.addEventListener("keyup", (event) => held.delete(event.code));
    root.addEventListener("blur", () => held.clear());
    touchBar.querySelectorAll("button").forEach(bindTouchButton);
  }

  /** True on phones and tablets, where the touch buttons should show. */
  function isTouch() {
    return root.matchMedia("(pointer: coarse)").matches;
  }

  root.Input = { init, read, isTouch };
})(window);
