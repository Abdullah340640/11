/**
 * engine.js
 * --------------------------------------------------------------
 * Decision Engine.
 *
 * Maps the structured JSON returned by `vision.js` into actual key
 * presses on the BrowserController, while applying a few quality
 * rules that make the bot feel less robotic and more reliable:
 *
 *   - Random human-like delay (80-150 ms) before pressing.
 *   - Never press the same key twice in a row within a short window.
 *   - Console-log every action with a timestamp for observability.
 * --------------------------------------------------------------
 */

'use strict';

const { logError } = require('./errors');

// Cool-down (ms) during which the engine refuses to repeat the exact same key.
const SAME_KEY_COOLDOWN_MS = 250;

const MIN_HUMAN_DELAY_MS = 80;
const MAX_HUMAN_DELAY_MS = 150;

// Map decision string -> Playwright key name.
const ACTION_TO_KEY = Object.freeze({
  jump:  'ArrowUp',
  roll:  'ArrowDown',
  left:  'ArrowLeft',
  right: 'ArrowRight',
});

class DecisionEngine {
  /**
   * @param {object} browser  Initialized BrowserController.
   * @param {object} [stats]  Optional stats object (see main.js).
   */
  constructor(browser, stats = null) {
    this.browser = browser;
    this.stats = stats;
    this.lastKey = null;
    this.lastKeyAt = 0;
  }

  /**
   * Execute the action recommended by the vision analyzer.
   * @param {object} decision
   */
  async execute(decision) {
    if (!decision || typeof decision !== 'object') return;

    const action = decision.bestMove || 'none';

    if (action === 'none') {
      this._log('none', decision, 0);
      return;
    }

    const key = ACTION_TO_KEY[action];
    if (!key) {
      this._log(`unknown:${action}`, decision, 0);
      return;
    }

    // Suppress immediate duplicates.
    const now = Date.now();
    if (key === this.lastKey && now - this.lastKeyAt < SAME_KEY_COOLDOWN_MS) {
      this._log(`${action} (suppressed-repeat)`, decision, 0);
      return;
    }

    // Human-like delay before press.
    const delay = this._randomDelay();
    await this._sleep(delay);

    try {
      await this.browser.pressKey(key);
      this.lastKey = key;
      this.lastKeyAt = Date.now();
      if (this.stats) this.stats.recordAction(action);
      this._log(action, decision, delay);
    } catch (err) {
      logError('engine.execute', err);
      this._log(`${action} (failed)`, decision, delay);
    }
  }

  /** Reset cool-downs (e.g. after a game-over restart). */
  reset() {
    this.lastKey = null;
    this.lastKeyAt = 0;
  }

  // ---- helpers ----------------------------------------------------

  _log(action, decision, delay) {
    const ts = new Date().toISOString();
    console.log(
      `[engine] ${ts}  action=${action}  delay=${delay}ms  ` +
        `obstacle=${!!decision.obstacle}  ` +
        `startScreen=${!!decision.startScreen}  gameOver=${!!decision.gameOver}`
    );
  }

  _randomDelay() {
    const span = MAX_HUMAN_DELAY_MS - MIN_HUMAN_DELAY_MS;
    return Math.floor(MIN_HUMAN_DELAY_MS + Math.random() * span);
  }

  _sleep(ms) {
    return new Promise((res) => setTimeout(res, ms));
  }
}

module.exports = DecisionEngine;
module.exports.ACTION_TO_KEY = ACTION_TO_KEY;
