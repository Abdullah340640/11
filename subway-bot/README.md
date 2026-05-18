# Subway Surfers Bot

An autonomous browser bot that plays
[Subway Surfers](https://subway-surfers.cc/) using **Playwright** for browser
control and the **Claude Vision API** to understand the game frame by frame.

It is designed to run as a Kiro (AWS) agent (`agent.yaml`), but it is also a
plain Node.js program you can run locally.

---

## How it works

```
 ┌────────────┐   PNG    ┌──────────────┐   JSON   ┌──────────────┐
 │ Playwright │ ───────▶ │ Claude Vision│ ───────▶ │ Decision     │
 │ Chromium   │          │ (sonnet-4)   │          │ Engine       │
 └────────────┘          └──────────────┘          └──────┬───────┘
        ▲                                                 │ keys
        └─────────────────────────────────────────────────┘
```

Every ~150 ms `main.js`:

1. Captures a screenshot of the game canvas.
2. Sends it to Claude with a prompt asking for a strict JSON decision
   (`obstacle`, `playerLane`, `bestMove`, `gameOver`, `startScreen`).
3. Hands the decision to the Decision Engine, which presses an arrow key
   (with a randomized 50–150 ms human-like delay) on the focused page.
4. Detects game-over screens and auto-restarts the run.
5. Prints live stats every 10 seconds (actions, runtime, latency, etc.).

---

## File layout

```
subway-bot/
├── main.js          # Entry point & game loop
├── browser.js       # Playwright controller
├── vision.js        # Claude Vision analyzer
├── engine.js        # Action mapping + human-like delays
├── logger.js        # Leveled logger + Stats tracker
├── agent.yaml       # Kiro agent configuration
├── package.json     # Dependencies & scripts
├── .env.example     # Required environment variables
└── README.md        # This file
```

---

## Setup

### 1. Prerequisites

- Node.js **18 or newer**
- An [Anthropic API key](https://console.anthropic.com/) with access to the
  `claude-sonnet-4-20250514` model (or any vision-capable Claude model)

### 2. Install dependencies

```bash
cd subway-bot
npm install
npx playwright install chromium
```

### 3. Configure environment

```bash
cp .env.example .env
# then edit .env and set ANTHROPIC_API_KEY
```

Available variables:

| Variable              | Default                          | Purpose                               |
|-----------------------|----------------------------------|---------------------------------------|
| `ANTHROPIC_API_KEY`   | _(required)_                     | Claude API key                        |
| `CLAUDE_MODEL`        | `claude-sonnet-4-20250514`       | Vision-capable Claude model           |
| `GAME_URL`            | `https://subway-surfers.cc/`     | Game URL to load                      |
| `HEADLESS`            | `false`                          | Run Chromium without a window         |
| `LOOP_INTERVAL_MS`    | `150`                            | Time between vision calls             |
| `MAX_SESSION_MINUTES` | `30`                             | Auto-stop after N minutes (0 = off)   |
| `LOG_LEVEL`           | `info`                           | `debug` / `info` / `warn` / `error`   |

---

## Run

```bash
npm start
```

Press **Ctrl-C** to stop. The bot prints a final stats summary on exit.

Sample dashboard:

```
────────── Subway Surfers Bot Stats ──────────
runtime         : 2m37s
frames analyzed : 612
total actions   : 248
  left=63  right=58  jump=89  roll=38  none=0
game overs      : 3
avg action ms   : 94
avg vision ms   : 412
errors          : 0
──────────────────────────────────────────────
```

---

## Running as a Kiro agent

`agent.yaml` registers the program with the Kiro runtime:

- Entry point: `node main.js`
- Tools: `browser_control`, `vision_analysis`, `keyboard_input`
- Loop interval: 150 ms
- Max session: 30 minutes
- Auto-restart on game over: enabled

Deploy by checking this folder into the same repo Kiro is watching, or by
pointing your Kiro deployment at `subway-bot/agent.yaml`.

---

## Tuning tips

- **Latency dominates everything.** Each vision call is the slowest part of
  the loop. If your `avg vision ms` is high, raise `LOOP_INTERVAL_MS` to
  avoid stacking requests, or switch to a faster Claude model.
- **The model occasionally returns prose.** `vision.js` strips markdown
  fences and pulls the first `{...}` block, so most malformed answers still
  parse, but lower `temperature` already keeps the output strict.
- **Keyboard focus.** If keys aren't reaching the game, the page may have
  lost focus. The browser controller clicks the center on start; if a
  pop-up steals focus, the next click-center on a game-over restart usually
  recovers.
- **Headless mode** disables some game audio/canvas optimizations on certain
  portals. Test with `HEADLESS=false` first.

---

## Troubleshooting

| Symptom                                      | Likely cause / fix                                                  |
|----------------------------------------------|---------------------------------------------------------------------|
| `ANTHROPIC_API_KEY is not set`               | Add it to `.env`                                                    |
| `browser is not installed`                   | Run `npx playwright install chromium`                               |
| Game never starts                            | The portal overlay may need a manual click; raise the viewport size |
| `attempt 1/3 failed: 429`                    | Rate limited - increase `LOOP_INTERVAL_MS`                          |
| Vision keeps returning `none`                | Try a different model or ensure the game canvas is visible          |

---

## Disclaimer

This project is an **engineering demo** showing how to combine Playwright
with a vision LLM. Use it on game portals you have permission to automate;
don't use it to harass services or evade anti-bot measures.
