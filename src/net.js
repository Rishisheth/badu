/**
 * The link between the two players. Messages travel through a public relay
 * (an MQTT broker reached over a normal secure web connection), so it works
 * on networks that block direct browser-to-browser links.
 *
 * The host opens a room; the guest joins it by code. Each side listens on its
 * own channel and writes to the other's.
 */
(function (root) {
  "use strict";

  const RELAYS = [
    "wss://broker.emqx.io:8084/mqtt",
    "wss://broker.hivemq.com:8884/mqtt",
  ];
  const TOPIC_ROOT = "badu/v1/";
  const CODE_LENGTH = 8;
  const CODE_LETTERS = "abcdefghjkmnpqrstuvwxyz23456789";
  const CONNECT_TIMEOUT_MS = 6000;
  const RECONNECT_MS = 2000;
  const BEAT_MS = 1000;
  const QUIET_MS = 6000;

  let client = null;
  let role = null;
  let room = "";
  let linked = false;
  let quiet = false;
  let lastHeard = 0;
  let beat = null;
  const handlers = {
    ready() {},
    open() {},
    data() {},
    quiet() {},
    back() {},
    error() {},
  };

  /** A random room code that is hard to guess. */
  function makeCode() {
    let code = "";
    for (let n = 0; n < CODE_LENGTH; n++) {
      const pick = Math.floor(Math.random() * CODE_LETTERS.length);
      code += CODE_LETTERS[pick];
    }
    return code;
  }

  /** The channel a role listens on. */
  function topic(listener) {
    return TOPIC_ROOT + room + "/" + listener;
  }

  /** The role on the other end. */
  function otherRole() {
    return role === "host" ? "guest" : "host";
  }

  /** Publish one message to the other side. */
  function publish(message) {
    if (!client || !client.connected) return;
    client.publish(topic(otherRole()), JSON.stringify(message));
  }

  /** Send a game message, once the other player is there. */
  function send(message) {
    if (linked) publish(message);
  }

  /** Note that the other side is alive, and say so if it had gone quiet. */
  function heard() {
    lastHeard = Date.now();
    if (!quiet) return;
    quiet = false;
    handlers.back();
  }

  /** Handle one incoming message. */
  function receive(raw) {
    const message = JSON.parse(raw.toString());
    heard();
    const firstContact = !linked || message.k === "hello";
    linked = true;
    if (firstContact) handlers.open();
    if (message.k !== "hello" && message.k !== "beat") handlers.data(message);
  }

  /** Once a second: knock, keep the link warm, and notice silence. */
  function heartbeat() {
    if (!linked) {
      if (role === "guest") publish({ k: "hello" });
      return;
    }
    publish({ k: "beat" });
    if (!quiet && Date.now() - lastHeard > QUIET_MS) {
      quiet = true;
      handlers.quiet();
    }
  }

  /** Connect to one relay; if it does not answer in time, try the next. */
  function connect(index) {
    if (index >= RELAYS.length) {
      handlers.error();
      return;
    }
    const attempt = root.mqtt.connect(RELAYS[index], {
      connectTimeout: CONNECT_TIMEOUT_MS,
      reconnectPeriod: RECONNECT_MS,
    });
    client = attempt;
    const giveUp = setTimeout(() => {
      if (client !== attempt || attempt.connected) return;
      attempt.end(true);
      connect(role === "host" ? index + 1 : RELAYS.length);
    }, CONNECT_TIMEOUT_MS);
    attempt.once("connect", () => {
      clearTimeout(giveUp);
      attempt.subscribe(topic(role), () => handlers.ready(index));
    });
    attempt.on("message", (name, raw) => receive(raw));
  }

  /** Start a session as host or guest. */
  function begin(asRole, code, index) {
    close();
    role = asRole;
    room = code;
    beat = setInterval(heartbeat, BEAT_MS);
    connect(index);
  }

  /** Open a room and wait for the other player. */
  function host(code) {
    begin("host", code, 0);
  }

  /** Join a room, on the relay the host's link names. */
  function join(code, relayIndex) {
    const index = Number(relayIndex) || 0;
    begin("guest", code, Math.min(Math.max(index, 0), RELAYS.length - 1));
  }

  /** Set the handler for ready, open, data, quiet, back or error. */
  function on(name, fn) {
    handlers[name] = fn;
  }

  /** Hang up and forget the room. */
  function close() {
    if (beat) clearInterval(beat);
    if (client) client.end(true);
    beat = null;
    client = null;
    linked = false;
    quiet = false;
  }

  root.Net = { makeCode, host, join, send, on, close };
})(window);
