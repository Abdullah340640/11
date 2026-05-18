/**
 * main.js
 * --------------------------------------------------------------
 * Entry point for the Poki Subway Surfers bot.
 *
 * Lifecycle:
 *   1. Load .env, build BrowserController, VisionAnalyzer, Engine.
 *   2. Launch Chromium, navigate to the Poki game URL, dismiss
 *      common consent overlays, find the game iframe.
 *   3. Wait 5 seconds for ads to settle.
 *   4. If startScreen detected -> press Space to begin.
 *   5. Game loop every 150 ms:
 *        screenshot -> Gemini -> decision -> key press
 *   6. On game over -> wait 3 s -> press Space -> resume.
 *   7. Print a stats line (runtime / actions / deaths) every 10 s.
 *   8. On any uncaught crash, restart the browser and continue.
 * --------------------------------------------------------------
 */

'use strict';

require('dotenv').config();

const BrowserController = require('./browser');
const VisionAnalyzer = require('./vision');
const DecisionEngine = require('./engine');
const { logError } = require('./errors');

// ---- Config ---------------------------------------------------------------

const LOOP_INTERVAL_MS = parseInt(process.env.LOOP_INTERVAL_MS || '150', 10);
const MAX_SESSION_MINUTES = parseInt(process.env.MAX_SESSION_MINUTES || '30', 10);
const STATS_PRINT_INTERVAL_MS = 10_000;
const AD_GRACE_PERIOD_MS = 5_000;
const GAME_OVER_WAIT_MS = 3_000;

const sleep = (ms) => new Promise((res) => setTimeout(res, ms));

// ---- Stats ----------------------------------------------------------------

class Stats {
  constructor() {
    this.startedAt = Date.now();
    this.actions = 0;
    this.deaths = 0;
    this.frames = 0;
    this.errors = 0;
    this.actionsByType = { left: 0, right: 0, jump: 0, roll: 0, none: 0 };
  }
  recordAction(type) {
    this.actions += 1;
    if (type in this.actionsByType) this.actionsByType[type] += 1;
  }
  recordDeath() { this.deaths += 1; }
  recordFrame() { this.frames += 1; }
  recordError() { this.errors += 1; }
  print() {
    const sec = Math.floor((Date.now() - this.startedAt) / 1000);
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    const runtime = `${m}m${String(s).padStart(2, '0')}s`;
    console.log(
      '────────── Subway Surfers (Poki) Bot ──────────\n' +
        `runtime : ${runtime}\n` +
        `actions : ${this.actions} ` +
        `(left=${this.actionsByType.left} right=${this.actionsByType.right} ` +
        `jump=${this.actionsByType.jump} roll=${this.actionsByType.roll})\n` +
        `deaths  : ${this.deaths}\n` +
        `frames  : ${this.frames}\n` +
        `errors  : ${this.errors}\n` +
        '────────────────────────────────────────────────'
    );
  }
}

// ---- Main -----------------------------------------------------------------

async function main() {
  console.log('[main] booting subway-bot-poki');

  const stats = new Stats();
  const vision = new VisionAnalyzer();

  // Track whether we've already nudged the current run to start.
  let runStarted = false;
  let stopping = false;

  // Allow `Ctrl-C` to clean up.
  let activeBrowser = null;
  const stop = async (code = 0) => {
    if (stopping) return;
    stopping = true;
    console.log('[main] shutting down');
    stats.print();
    if (activeBrowser) {
      try { await activeBrowser.stop(); } catch {}
    }
    process.exit(code);
  };
  process.on('SIGINT', () => stop(0));
  process.on('SIGTERM', () => stop(0));

  process.on('uncaughtException', (err) => {
    logError('main.uncaughtException', err);
    stats.recordError();
  });
  process.on('unhandledRejection', (err) => {
    logError('main.unhandledRejection', err instanceof Error ? err : new Error(String(err)));
    stats.recordError();
  });

  // Stats dashboard.
  const statsTimer = setInterval(() => stats.print(), STATS_PRINT_INTERVAL_MS);

  const sessionDeadline =
    MAX_SESSION_MINUTES > 0
      ? Date.now() + MAX_SESSION_MINUTES * 60 * 1000
      : null;

  // ---- Outer "supervisor" loop: restart browser on hard failure -------
  while (!stopping) {
    if (sessionDeadline && Date.now() > sessionDeadline) {
      console.log(`[main] reached MAX_SESSION_MINUTES=${MAX_SESSION_MINUTES}, exiting`);
      break;
    }

    const browser = new BrowserController();
    activeBrowser = browser;
    const engine = new DecisionEngine(browser, stats);

    try {
      await browser.start();

      console.log(`[main] waiting ${AD_GRACE_PERIOD_MS}ms for ads to settle`);
      await sleep(AD_GRACE_PERIOD_MS);

      // ---- Inner game loop --------------------------------------------
      await runGameLoop({
        browser,
        vision,
        engine,
        stats,
        getRunStarted: () => runStarted,
        setRunStarted: (v) => { runStarted = v; },
        sessionDeadline,
        isStopping: () => stopping,
      });
    } catch (err) {
      logError('main.gameLoop', err);
      stats.recordError();
      console.error(`[main] inner loop crashed: ${err.message} - restarting browser`);
      runStarted = false;
    } finally {
      try { await browser.stop(); } catch {}
      activeBrowser = null;
    }

    if (!stopping) {
      // Brief pause before relaunching to avoid a tight crash loop.
      await sleep(1500);
    }
  }

  clearInterval(statsTimer);
  await stop(0);
}

/**
 * Inner async game loop. Each iteration:
 *   - Take a screenshot.
 *   - Ask Gemini what to do.
 *   - React to startScreen / gameOver / movement.
 */
async function runGameLoop({
  browser,
  vision,
  engine,
  stats,
  getRunStarted,
  setRunStarted,
  sessionDeadline,
  isStopping,
}) {
  while (!isStopping()) {
    if (sessionDeadline && Date.now() > sessionDeadline) return;

    const tickStart = Date.now();

    let decision;
    try {
      const shot = await browser.getScreenshot();
      stats.recordFrame();
      decision = await vision.analyze(shot);
    } catch (err) {
      logError('main.frame', err);
      stats.recordError();
      // If the page died, bubble up to the supervisor for a fresh browser.
      if (/closed|crash|Target/i.test(err.message)) throw err;
      await sleep(LOOP_INTERVAL_MS);
      continue;
    }

    // ---- High-level state machine ----------------------------------
    if (decision.gameOver) {
      console.warn('[main] game over detected');
      stats.recordDeath();
      setRunStarted(false);
      await sleep(GAME_OVER_WAIT_MS);
      try {
        await browser.clickCenter();
        await sleep(150);
        await browser.pressKey('Space');
      } catch (err) {
        logError('main.restart', err);
      }
      engine.reset();
      await sleep(LOOP_INTERVAL_MS);
      continue;
    }

    if (decision.startScreen) {
      if (!getRunStarted()) {
        console.log('[main] start screen detected, pressing Space');
        try {
          await browser.clickCenter();
          await sleep(120);
          await browser.pressKey('Space');
          setRunStarted(true);
        } catch (err) {
          logError('main.startPress', err);
        }
      }
      await sleep(LOOP_INTERVAL_MS);
      continue;
    }

    // Mid-run: act on the decision.
    setRunStarted(true);
    try {
      await engine.execute(decision);
    } catch (err) {
      logError('main.engine', err);
      stats.recordError();
    }

    const elapsed = Date.now() - tickStart;
    const remaining = LOOP_INTERVAL_MS - elapsed;
    if (remaining > 0) await sleep(remaining);
  }
}

// ---- Bootstrap ------------------------------------------------------------

main().catch((err) => {
  logError('main.fatal', err);
  console.error(`[main] fatal: ${err && err.stack ? err.stack : err}`);
  process.exit(1);
});
