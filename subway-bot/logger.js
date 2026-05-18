/**
 * logger.js
 * --------------------------------------------------------------
 * Two responsibilities:
 *
 *   1. A tiny leveled console logger (debug/info/warn/error).
 *   2. A `Stats` class that tracks runtime metrics for the bot
 *      (action counts, response times, game-over count, etc.).
 *
 * Both are exposed from this single module so other files only
 * depend on `./logger`.
 * --------------------------------------------------------------
 */

'use strict';

// ---- Leveled logger --------------------------------------------------------

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };

function currentLevel() {
  const env = (process.env.LOG_LEVEL || 'info').toLowerCase();
  return LEVELS[env] != null ? LEVELS[env] : LEVELS.info;
}

function fmt(level, msg) {
  const ts = new Date().toISOString();
  return `${ts} [${level.toUpperCase()}] ${msg}`;
}

const logger = {
  debug(msg) {
    if (currentLevel() <= LEVELS.debug) console.log(fmt('debug', msg));
  },
  info(msg) {
    if (currentLevel() <= LEVELS.info) console.log(fmt('info', msg));
  },
  warn(msg) {
    if (currentLevel() <= LEVELS.warn) console.warn(fmt('warn', msg));
  },
  error(msg) {
    if (currentLevel() <= LEVELS.error) console.error(fmt('error', msg));
  },
};

// ---- Stats tracker ---------------------------------------------------------

/**
 * Tracks per-session metrics. The main loop calls `print()` periodically
 * to surface a live dashboard in the console.
 */
class Stats {
  constructor() {
    this.startedAt = Date.now();
    this.totalActions = 0;
    this.actionsByType = { left: 0, right: 0, jump: 0, roll: 0, none: 0 };
    this.gameOverCount = 0;
    this.responseTimes = []; // ms (action execution latency incl. human delay)
    this.visionLatencies = []; // ms (Claude vision response time)
    this.framesProcessed = 0;
    this.errors = 0;
    this.lastPrintAt = 0;
  }

  recordAction(action, responseMs) {
    this.totalActions += 1;
    if (action in this.actionsByType) {
      this.actionsByType[action] += 1;
    }
    if (typeof responseMs === 'number') {
      this.responseTimes.push(responseMs);
      // Keep memory bounded.
      if (this.responseTimes.length > 1000) this.responseTimes.shift();
    }
  }

  recordVisionLatency(ms) {
    if (typeof ms !== 'number') return;
    this.visionLatencies.push(ms);
    if (this.visionLatencies.length > 1000) this.visionLatencies.shift();
  }

  recordFrame() {
    this.framesProcessed += 1;
  }

  recordGameOver() {
    this.gameOverCount += 1;
  }

  recordError() {
    this.errors += 1;
  }

  /** Average of an array of numbers, or 0 if empty. */
  _avg(arr) {
    if (!arr.length) return 0;
    const sum = arr.reduce((a, b) => a + b, 0);
    return Math.round(sum / arr.length);
  }

  /** Human-readable elapsed time. */
  _elapsed() {
    const sec = Math.floor((Date.now() - this.startedAt) / 1000);
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m}m${String(s).padStart(2, '0')}s`;
  }

  /** Print live stats to the console. */
  print() {
    this.lastPrintAt = Date.now();
    const lines = [
      '────────── Subway Surfers Bot Stats ──────────',
      `runtime         : ${this._elapsed()}`,
      `frames analyzed : ${this.framesProcessed}`,
      `total actions   : ${this.totalActions}`,
      `  left=${this.actionsByType.left}  right=${this.actionsByType.right}  ` +
        `jump=${this.actionsByType.jump}  roll=${this.actionsByType.roll}  ` +
        `none=${this.actionsByType.none}`,
      `game overs      : ${this.gameOverCount}`,
      `avg action ms   : ${this._avg(this.responseTimes)}`,
      `avg vision ms   : ${this._avg(this.visionLatencies)}`,
      `errors          : ${this.errors}`,
      '──────────────────────────────────────────────',
    ];
    console.log(lines.join('\n'));
  }

  /** A snapshot object useful for tests / programmatic access. */
  snapshot() {
    return {
      runtimeMs: Date.now() - this.startedAt,
      totalActions: this.totalActions,
      actionsByType: { ...this.actionsByType },
      gameOverCount: this.gameOverCount,
      avgResponseMs: this._avg(this.responseTimes),
      avgVisionMs: this._avg(this.visionLatencies),
      framesProcessed: this.framesProcessed,
      errors: this.errors,
    };
  }
}

module.exports = logger;
module.exports.Stats = Stats;
