# Badu

A two-player co-op puzzle platformer: a date night across New York for Rishi
and Avni. Four stops: East Village, 1 Av Station, Verci, Piccola Strada.

- Rishi runs on espresso, Avni runs on matcha. Each can wade through their own
  drink; the other's is deadly. The third rail gets everyone.
- Buttons hold lifts up while someone stands on them. Levers stay where you
  push them. Both players must reach their own door.

## Play

- **Online:** open the page, choose _Invite by link_, send the link. The game
  starts when it is opened.
- **Same keyboard:** Rishi uses the arrow keys, Avni uses A / D / W.
- R restarts the level, M mutes.

## Run locally

```bash
python3 -m http.server 8765
```

Then open <http://127.0.0.1:8765>.

## Test

```bash
node test/solve.js
```

A bot plays every level to the end and checks that the hazards block the
wrong player.

## How it is built

| File | What it does |
| --- | --- |
| `src/sim.js` | Rules and physics. No drawing, no network. |
| `src/levels.json` | The four levels. |
| `src/art.json` | Every character, prop and backdrop, as shape lists. |
| `src/render.js` | Paints the shape lists, small, then scales up for the pixel look. |
| `src/net.js` | The link between the two players, through a public relay. |
| `src/audio.js`, `src/music.json` | Sound effects and the chiptune (opening of Clair de Lune). |
| `src/game.js`, `src/ui.js`, `src/input.js` | Loop, menus, keys and touch. |

Online, the host decides the world and each player moves their own character.
Messages go through a free public MQTT relay, paced to stay under its limit.
