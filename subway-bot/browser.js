/**
 * browser.js
 * --------------------------------------------------------------
 * Playwright-based browser controller for the Subway Surfers bot.
 *
 * Responsibilities:
 *   - Launch a Chromium browser (headed by default so you can watch).
 *   - Navigate to the game URL and wait for the canvas to load.
 *   - Expose helpers for taking screenshots and pressing keys.
 *   - Recover gracefully from page crashes / navigation errors.
 * --------------------------------------------------------------
 */

'use strict';

const { chromium } = require('playwright');
const logger = require('./logger');

class BrowserController {
  /**
   * @param {object} options
   * @param {string} [options.url]        Game URL to load.
   * @param {boolean} [options.headless]  Run browser headless.
   * @param {number} [options.width]      Viewport width.
   * @param {number} [options.height]     Viewport height.
   */
  constructor(options = {}) {
    this.url = options.url || process.env.GAME_URL || 'https://subway-surfers.cc/';
    this.headless = options.headless ?? (process.env.HEADLESS === 'true');
    this.width = options.width || 1280;
    this.height = options.height || 720;

    this.browser = null;
    this.context = null;
    this.page = null;

    // Track the last key pressed so the engine can avoid double-presses.
    this.lastKey = null;
    this.lastKeyTime = 0;
  }

  /**
   * Launch Chromium and load the game.
   */
  async start() {
    logger.info(`[browser] launching chromium (headless=${this.headless})`);

    this.browser = await chromium.launch({
      headless: this.headless,
      args: [
        // Disable some web-security features that can interfere with
        // cross-origin iframes some game portals embed.
        '--disable-web-security',
        '--disable-features=IsolateOrigins,site-per-process',
        '--no-sandbox',
        '--disable-dev-shm-usage',
        '--autoplay-policy=no-user-gesture-required',
      ],
    });

    this.context = await this.browser.newContext({
      viewport: { width: this.width, height: this.height },
      // Pretend to be a normal desktop user.
      userAgent:
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
        '(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    });

    this.page = await this.context.newPage();

    // Hook page-level error handlers so we can recover instead of crashing.
    this.page.on('crash', () => {
      logger.error('[browser] page crashed - will attempt to reload');
    });
    this.page.on('pageerror', (err) => {
      logger.warn(`[browser] page JS error: ${err.message}`);
    });

    await this._navigate();
    return this;
  }

  /**
   * Internal: navigate to the game and wait for the canvas to render.
   */
  async _navigate() {
    logger.info(`[browser] navigating to ${this.url}`);
    try {
      await this.page.goto(this.url, {
        waitUntil: 'domcontentloaded',
        timeout: 60_000,
      });
    } catch (err) {
      logger.warn(`[browser] navigation warning: ${err.message}`);
    }

    // Most HTML5 game portals embed the actual game inside an iframe and
    // render to a <canvas>. Wait for *something* canvas-like to appear.
    try {
      await this.page.waitForSelector('canvas, iframe', { timeout: 30_000 });
    } catch {
      logger.warn('[browser] no canvas/iframe detected within 30s, continuing');
    }

    // Click in the middle of the page to give the game keyboard focus.
    await this._focusGame();
  }

  /**
   * Click on the game area to ensure keyboard events are routed to it.
   */
  async _focusGame() {
    try {
      const box = { x: this.width / 2, y: this.height / 2 };
      await this.page.mouse.click(box.x, box.y);
    } catch (err) {
      logger.warn(`[browser] focus click failed: ${err.message}`);
    }
  }

  /**
   * Take a screenshot of the current viewport and return it as base64.
   * @returns {Promise<string>} base64-encoded PNG (no data: prefix)
   */
  async screenshot() {
    if (!this.page || this.page.isClosed()) {
      throw new Error('browser page is not available');
    }
    const buf = await this.page.screenshot({
      type: 'png',
      fullPage: false,
      timeout: 5_000,
    });
    return buf.toString('base64');
  }

  /**
   * Press a key on the keyboard for a short duration.
   * @param {string} key      Playwright key name (e.g. 'ArrowLeft').
   * @param {number} [duration=40] How long to hold the key down (ms).
   */
  async pressKey(key, duration = 40) {
    if (!this.page || this.page.isClosed()) {
      throw new Error('browser page is not available');
    }
    try {
      await this.page.keyboard.down(key);
      await this._sleep(duration);
      await this.page.keyboard.up(key);
      this.lastKey = key;
      this.lastKeyTime = Date.now();
    } catch (err) {
      logger.warn(`[browser] pressKey(${key}) failed: ${err.message}`);
    }
  }

  // ---- Convenience wrappers used by the decision engine ----------------

  pressLeft()  { return this.pressKey('ArrowLeft'); }
  pressRight() { return this.pressKey('ArrowRight'); }
  pressUp()    { return this.pressKey('ArrowUp'); }    // jump
  pressDown()  { return this.pressKey('ArrowDown'); }  // roll
  pressSpace() { return this.pressKey('Space'); }

  /**
   * Click the center of the page. Useful for restart buttons / overlays.
   */
  async clickCenter() {
    try {
      await this.page.mouse.click(this.width / 2, this.height / 2);
    } catch (err) {
      logger.warn(`[browser] clickCenter failed: ${err.message}`);
    }
  }

  /**
   * Reload the page (used when the game crashes).
   */
  async reload() {
    logger.info('[browser] reloading page');
    try {
      await this.page.reload({ waitUntil: 'domcontentloaded', timeout: 60_000 });
      await this._focusGame();
    } catch (err) {
      logger.error(`[browser] reload failed: ${err.message}`);
    }
  }

  /**
   * Cleanly shut down the browser.
   */
  async stop() {
    logger.info('[browser] shutting down');
    try { if (this.context) await this.context.close(); } catch {}
    try { if (this.browser) await this.browser.close(); } catch {}
    this.page = null;
    this.context = null;
    this.browser = null;
  }

  // ---- internals -------------------------------------------------------

  _sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}

module.exports = BrowserController;
