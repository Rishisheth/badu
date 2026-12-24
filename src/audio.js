/**
 * Sound: chip-style effects and the looping background tune. All notes live
 * in music.json; this file only knows how to play them.
 */
(function (root) {
  "use strict";

  const A4_HZ = 440;
  const A4_MIDI = 69;
  const SEMITONES = 12;
  const C_OCTAVE_OFFSET = 1;
  const STEP_OF = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  const ATTACK_S = 0.012;
  const SILENT = 0.0001;
  const LOOKAHEAD_S = 0.4;
  const SCHEDULE_MS = 120;
  const START_DELAY_S = 0.1;
  const NOTE_FILL = 0.92;

  let score = null;
  let ctx = null;
  let master = null;
  let muted = false;
  let voices = [];

  /** Frequency of a note name such as "Ab4" or "C#5". */
  function hz(name) {
    const flat = name[1] === "b" ? -1 : 0;
    const sharp = name[1] === "#" ? 1 : 0;
    const octave = Number(name.slice(flat || sharp ? 2 : 1));
    const midi =
      (octave + C_OCTAVE_OFFSET) * SEMITONES + STEP_OF[name[0]] + flat + sharp;
    return A4_HZ * Math.pow(2, (midi - A4_MIDI) / SEMITONES);
  }

  /** Play one beep with a soft start and a fade. */
  function tone(name, start, length, wave, gain) {
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();
    osc.type = wave;
    osc.frequency.value = hz(name);
    amp.gain.setValueAtTime(SILENT, start);
    amp.gain.linearRampToValueAtTime(gain, start + ATTACK_S);
    amp.gain.exponentialRampToValueAtTime(SILENT, start + length);
    osc.connect(amp);
    amp.connect(master);
    osc.start(start);
    osc.stop(start + length);
  }

  /** Queue up the notes of every track that fall due soon. */
  function schedule() {
    if (!ctx) return;
    const horizon = ctx.currentTime + LOOKAHEAD_S;
    voices.forEach((voice) => {
      while (voice.next < horizon) {
        const note = voice.track.notes[voice.index];
        const length = note[1] * score.unit;
        if (note[0]) {
          const held = length * NOTE_FILL;
          tone(note[0], voice.next, held, voice.track.wave, voice.track.gain);
        }
        voice.next += length;
        voice.index = (voice.index + 1) % voice.track.notes.length;
      }
    });
  }

  /**
   * Browsers only allow sound after a click or key press, so call this from
   * one. It starts the tune the first time and is harmless after that.
   */
  function unlock() {
    if (ctx || !score) return;
    const Maker = root.AudioContext || root.webkitAudioContext;
    if (!Maker) return;
    ctx = new Maker();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 1;
    master.connect(ctx.destination);
    const start = ctx.currentTime + START_DELAY_S;
    voices = score.tracks.map((track) => ({ track, index: 0, next: start }));
    setInterval(schedule, SCHEDULE_MS);
  }

  /** Play a named effect from music.json. */
  function sfx(name) {
    if (!ctx || muted) return;
    const effect = score.sfx[name];
    let at = ctx.currentTime;
    effect.notes.forEach((note) => {
      tone(note[0], at, note[1], effect.wave, effect.gain);
      at += note[1];
    });
  }

  /** Turn all sound on or off. Returns true when muted. */
  function toggle() {
    muted = !muted;
    if (master) master.gain.value = muted ? 0 : 1;
    return muted;
  }

  /** Load the score. */
  function init(data) {
    score = data;
  }

  root.Sound = { init, unlock, sfx, toggle };
})(window);
