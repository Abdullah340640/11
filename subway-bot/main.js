/**
 * main.js
 * --------------------------------------------------------------
 * Entry point and orchestration loop for the Subway Surfers bot.
 *
 * Flow:
 *   1. Load env, build Browser/Vision/Engine/Stats.
 *   2. Launch the browser and navigate to the game.
 *   3. Detect the start screen and press Space to start the run.
 *   4. Every LOOP_INTERVAL_MS:
 *        - take a screenshot
 *        - ask Claude what to do
 *        - feed the answer to the decision engine
 *   5. On game over: wait, click center to restart, resume.
 *   6. Print live stats every 10 seconds.
 *   7. Stop after MAX_SESSION_MINUTES (0 = unlimited) or Ctrl-C.
 * --------------------------------------------------------------
 */

'use strict';

require('dotenv').config();

const BrowserController = require('./browser');
const VisionAnalyzer = require('./vision');
const DecisionEngine = require('./engine');
const logger = require('./logger');
const { Stats } = logger;

// ---- Config ---------------------------------------------------------------

const LOOP_INTERVAL_MS = parseInt(process.env.LOOP_INTERVAL_MS || '150', 10);
const MAX_SESSION_MINUTES = parseInt(
  process.env.MAX_SESSION_MINUTES || '30',
  10
);
const STATS_PRINT_INTERVAL_MS = 10_000;
const GAME_OVER_WAIT_MS = 2_000;

// ---- Helpers --------------------------------------------------------------

const sleep = (ms) => new Promise((res) => setTimeout(res, ms));

// ---- Main -----------------------------------------------------------------

async function main() {
  logger.info('[main] booting subway-surfers-bot');

  const stats = new Stats();
  const browser = new BrowserController();
  const vision = new VisionAnalyzer();
  const engine = new DecisionEngine(browser, stats);

  // Graceful shutdown handlers.
  let stopping = false;
  const stop = async (code = 0) => {
    if (stopping) return;
    stopping = true;
    logger.info('[main] shutting down...');
    stats.print();
    await browser.stop();
    process.exit(code);
  };
  process.on('SIGINT', () => stop(0));
  process.on('SIGTERM', () => stop(0));
  process.on('uncaughtException', (err) => {
    logger.error(`[main] uncaughtException: ${err.stack || err.message}`);
    stats.recordError();
  });
  process.on('unhandledRejection', (err) => {
    logger.error(`[main] unhandledRejection: ${err && err.message}`);
    stats.recordError();
  });

  // Launch the browser & navigate to the game.
  try {
    await browser.start();
  } catch (err) {
    logger.error(`[main] failed to start browser: ${err.message}`);
    return stop(1);
  }

  // Periodic stats dashboard.
  const statsTimer = setInterval(() => stats.print(), STATS_PRINT_INTERVAL_MS);

  const sessionDeadline =
    MAX_SESSION_MINUTES > 0
      ? Date.now() + MAX_SESSION_MINUTES * 60 * 1000
      : null;

  // Whether we've already nudged the game to start this session/life.
  let runStarted = false;

  // ---- Main loop ----------------------------------------------------------
  while (!stopping) {
    if (sessionDeadline && Date.now() > sessionDeadline) {
      logger.info(
        `[main] reached MAX_SESSION_MINUTES=${MAX_SESSION_MINUTES}, exiting`
      );
      break;
    }

    const tickStart = Date.now();

    let decision;
    try {
      const shot = await browser.screenshot();
      stats.recordFrame();
      decision = await vision.analyze(shot);
      if (decision._latencyMs) stats.recordVisionLatency(decision._latencyMs);
    } catch (err) {
      logger.error(`[main] capture/analyze error: ${err.message}`);
      stats.recordError();
      // If the page died, try to bring it back.
      if (/closed|crash/i.test(err.message)) {
        await safeReload(browser);
      }
      await sleep(LOOP_INTERVAL_MS);
      continue;
    }

    // ---- High-level state handling --------------------------------------
    if (decision.gameOver) {
      logger.warn('[main] game over detected');
      stats.recordGameOver();
      runStarted = false;
      await sleep(GAME_OVER_WAIT_MS);
      // Try restart by clicking center, then pressing Space.
      try {
        await browser.clickCenter();
        await sleep(200);
        await browser.pressSpace();
      } catch (err) {
        logger.warn(`[main] restart attempt failed: ${err.message}`);
      }
      engine.reset();
      await sleep(LOOP_INTERVAL_MS);
      continue;
    }

    if (decision.startScreen) {
      if (!runStarted) {
        logger.info('[main] start screen detected, pressing Space');
        try {
          await browser.clickCenter();
          await sleep(120);
          await browser.pressSpace();
          runStarted = true;
        } catch (err) {
          logger.warn(`[main] could not press start: ${err.message}`);
        }
      }
      await sleep(LOOP_INTERVAL_MS);
      continue;
    }

    // We're mid-run: hand the decision to the engine.
    runStarted = true;
    try {
      await engine.execute(decision);
    } catch (err) {
      logger.error(`[main] engine error: ${err.message}`);
      stats.recordError();
    }

    // Pace the loop so we don't hammer the API.
    const elapsed = Date.now() - tickStart;
    const remaining = LOOP_INTERVAL_MS - elapsed;
    if (remaining > 0) await sleep(remaining);
  }

  clearInterval(statsTimer);
  await stop(0);
}

/**
 * Attempt to recover from a crashed page.
 */
async function safeReload(browser) {
  try {
    await browser.reload();
  } catch (err) {
    logger.error(`[main] safeReload failed: ${err.message}`);
  }
}

// ---- Bootstrap ------------------------------------------------------------

main().catch((err) => {
  logger.error(`[main] fatal: ${err && err.stack ? err.stack : err}`);
  process.exit(1);
});
