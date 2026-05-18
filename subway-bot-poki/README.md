# Subway Surfers Bot (Poki + Gemini)

An autonomous browser bot that plays
[Subway Surfers on Poki](https://poki.com/en/g/subway-surfers) using
**Playwright** to drive Chromium and **Google Gemini Vision**
(`gemini-2.0-flash`) to decide what to press.

This is a self-contained variant of the bot designed specifically for
Poki's iframe-embedded version of the game.

---

## How it works

```
 ┌────────────┐  PNG (full viewport,    ┌──────────────┐  JSON  ┌──────────────┐
 │ Playwright │  including iframe)      │ Gemini 2.0   │ ─────▶ │ Decision     │
 │ Chromium   │ ──────────────────────▶ │ Flash        │        │ Engine       │
 └────────────┘                         └──────────────┘        └──────┬───────┘
        ▲                                                              │ keys via
        └──────────────────────────────────────────────────────────────┘ dispatchEvent
```

Every ~150 ms `main.js`:

1. Captures a viewport screenshot (the iframe is in-viewport).
2. POSTs it to
   `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=...`
   with this exact prompt and asks for raw JSON:

   ```
   bestMove   : left|right|jump|roll|none
   gameOver   : true|false
   startScreen: true|false
   obstacle   : true|false
   ```

3. The Decision Engine maps that into an arrow-key press
   (`jump=ArrowUp`, `roll=ArrowDown`, …) with an 80–150 ms human-like
   delay, suppressing immediate duplicates.
4. Keys are delivered to the **iframe** in two ways for reliability:
   - `frame.evaluate(...) -> document.dispatchEvent(new KeyboardEvent(...))`
   - `page.keyboard.press(code)` as a fallback.
5. On `gameOver = true` the bot waits 3 s, presses Space, and resumes.
6. Stats (runtime, actions, deaths) print every 10 s.
7. If the browser crashes, the outer supervisor loop relaunches it
   automatically.

All caught errors are appended to `errors.log` next to the source files.

---

## File layout

```
subway-bot-poki/
├── main.js          # Game loop + supervisor + stats
├── browser.js       # Playwright controller + iframe handling
├── vision.js        # Gemini Vision wrapper (axios)
├── engine.js        # Decision -> key mapping with human delay
├── errors.js        # Shared logError() -> errors.log
├── package.json     # axios + playwright + dotenv
├── .env.example     # All env vars documented
├── .gitignore
└── README.md        # This file
```

---

## Setup

### Prerequisites

- Node.js **18 or newer**
- A Google AI Studio Gemini API key:
  <https://aistudio.google.com/app/apikey>

### Install

```bash
cd subway-bot-poki
npm install
npx playwright install chromium
```

### Configure

```bash
cp .env.example .env
# then edit .env and set GEMINI_API_KEY
```

| Variable              | Default                                  | Purpose                              |
|-----------------------|------------------------------------------|--------------------------------------|
| `GEMINI_API_KEY`      | _(required)_                             | Gemini API key                       |
| `GAME_URL`            | `https://poki.com/en/g/subway-surfers`   | Page to load                         |
| `GEMINI_MODEL`        | `gemini-2.0-flash`                       | Vision-capable Gemini model          |
| `HEADLESS`            | `false`                                  | Run Chromium without a visible window|
| `LOOP_INTERVAL_MS`    | `150`                                    | Time between vision calls            |
| `MAX_SESSION_MINUTES` | `30`                                     | Auto-stop after N minutes (0 = off)  |
| `LOG_LEVEL`           | `info`                                   | Reserved for future use              |

---

## Run

```bash
npm start
```

Stop with **Ctrl-C**. The bot will print a final stats summary on exit.

Sample dashboard line printed every 10 s:

```
────────── Subway Surfers (Poki) Bot ──────────
runtime : 1m20s
actions : 142 (left=33 right=29 jump=58 roll=22)
deaths  : 1
frames  : 510
errors  : 0
────────────────────────────────────────────────
```

---

## Notes on the Poki integration

- `browser.js` waits for `networkidle`, then calls
  `resolveGameFrame()`, which iterates `page.frames()` and picks the
  one whose document has a `<canvas>` element. This avoids hard-coding
  iframe URLs (which Poki rotates) and tolerates the brief moment when
  Poki's outer wrapper iframe is loaded but the inner game iframe is
  not yet attached.
- A center-click on the iframe is performed on startup and after every
  game-over to ensure keyboard focus is inside the game, which is what
  the canvas listens to.
- Cookie / consent dialogs (`Accept all`, `I agree`, `Got it`, …) are
  best-effort dismissed before the game loop starts.
- A 5-second grace period after navigation gives Poki's pre-roll ad
  time to finish or be skipped before we start sending keys.

---

## Troubleshooting

| Symptom                                | Likely cause / fix                                                       |
|----------------------------------------|--------------------------------------------------------------------------|
| `GEMINI_API_KEY is not set`            | Add it to `.env`                                                         |
| Stuck on "waiting for game iframe"     | Ad blocker or region overlay; raise `MAX_SESSION_MINUTES` and re-run     |
| Keys not registering                   | Click into the Chromium window once after launch, or set `HEADLESS=false`|
| Vision keeps returning `none`          | Game not visible (ad covering it). Wait, or refresh Poki's tab           |
| Frequent 429 errors                    | Increase `LOOP_INTERVAL_MS` (Gemini free tier rate limit)                |
| Bot runs but doesn't react             | Check `errors.log` - if the iframe URL changed, restart the bot          |

---

## Disclaimer

This is an engineering demo. Use it only on game pages where automated
play is allowed; do not use it to disrupt services or evade anti-bot
protections.
