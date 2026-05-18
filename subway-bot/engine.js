/**
 * engine.js
 * --------------------------------------------------------------
 * Decision Engine.
 *
 * Translates the structured analysis returned by `vision.js` into
 * concrete keyboard actions on the BrowserController.
 *
 * Rules implemented:
 *   - Map decision strings to keyboard methods.
 *   - Add a randomized human-like delay before pressing (50-150ms).
 *   - Never press the same key twice in a row (within a short window).
 *   - Prioritize "jump" over lane changes when an obstacle is detected.
 *   - Log every decision with timestamps for later analysis.
 * --------------------------------------------------------------
 */

'use strict';

const logger = require('./logger');

// Cool-down (ms) during which the engine will not repeat the exact same key.
const SAME_KEY_COOLDOWN_MS = 250;

// Human-like delay window before executing an action.
const MIN_HUMAN_DELAY_MS = 50;
const MAX_HUMAN_DELAY_MS = 150;

// Map a decision string -> BrowserController method name.
const ACTION_TO_METHOD = Object.freeze({
  left:  'pressLeft',
  right: 'pressRight',
  jump:  'pressUp',
  roll:  'pressDown',
});

class DecisionEngine {
  /**
   * @param {object} browser  An initialized BrowserController instance.
   * @param {object} [stats]  Optional Stats instance from logger.js.
   */
  constructor(browser, stats = null) {
    this.browser = browser;
    this.stats = stats;
    this.lastAction = null;
    this.lastActionAt = 0;
  }

  /**
   * Execute the best move suggested by the vision analyzer.
   *
   * @param {object} decision  Output of VisionAnalyzer.analyze().
   * @returns {Promise<{action: string, executed: boolean, reason?: string}>}
   */
  async execute(decision) {
    if (!decision || typeof decision !== 'object') {
      return { action: 'none', executed: false, reason: 'invalid-decision' };
    }

    // Resolve the chosen action with the priority rule:
    //   if there's an obstacle directly ahead, prefer "jump" unless the
    //   model already decided to dodge sideways or roll.
    let action = decision.bestMove || 'none';
    if (decision.obstacle && action === 'none') {
      action = 'jump';
    }

    if (action === 'none') {
      logger.debug('[engine] no-op decision');
      return { action: 'none', executed: false };
    }

    // Skip if we just pressed the same key.
    const now = Date.now();
    if (
      action === this.lastAction &&
      now - this.lastActionAt < SAME_KEY_COOLDOWN_MS
    ) {
      logger.debug(`[engine] suppressing repeat key "${action}"`);
      return { action, executed: false, reason: 'repeat-suppressed' };
    }

    const method = ACTION_TO_METHOD[action];
    if (!method || typeof this.browser[method] !== 'function') {
      logger.warn(`[engine] unknown action "${action}"`);
      return { action, executed: false, reason: 'unknown-action' };
    }

    // Human-like pre-action delay.
    const delay = this._randomDelay();
    await this._sleep(delay);

    const start = Date.now();
    try {
      await this.browser[method]();
    } catch (err) {
      logger.error(`[engine] action "${action}" failed: ${err.message}`);
      return { action, executed: false, reason: 'press-failed' };
    }
    const responseMs = Date.now() - start + delay;

    this.lastAction = action;
    this.lastActionAt = Date.now();

    if (this.stats) {
      this.stats.recordAction(action, responseMs);
    }

    logger.info(
      `[engine] ${new Date().toISOString()}  action=${action}  ` +
        `lane=${decision.playerLane}  obstacle=${decision.obstacle}  ` +
        `delay=${delay}ms`
    );

    return { action, executed: true };
  }

  /**
   * Reset cooldown state, e.g. after a game-over restart.
   */
  reset() {
    this.lastAction = null;
    this.lastActionAt = 0;
  }

  // ---- helpers --------------------------------------------------------

  _randomDelay() {
    const span = MAX_HUMAN_DELAY_MS - MIN_HUMAN_DELAY_MS;
    return Math.floor(MIN_HUMAN_DELAY_MS + Math.random() * span);
  }

  _sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}

module.exports = DecisionEngine;
