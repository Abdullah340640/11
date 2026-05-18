/**
 * browser.js
 * --------------------------------------------------------------
 * Playwright-based browser controller for the Poki version of
 * Subway Surfers (https://poki.com/en/g/subway-surfers).
 *
 * Poki specifics:
 *   - The game runs inside a nested <iframe> (sometimes two levels
 *     deep behind a "Play" wrapper).
 *   - We dispatch synthetic KeyboardEvents inside the iframe's
 *     document because the focused canvas listens to those events
 *     directly.
 *   - We click into the iframe area first to make sure it owns
 *     keyboard focus before we start spamming keys.
 * --------------------------------------------------------------
 */

'use strict';

const { chromium } = require('playwright');
const { logError } = require('./errors');

// ------------------------------------------------------------------
// Helpers
// ------------------------------------------------------------------

/**
 * Map our high-level key names to a (key, code) pair compatible with
 * the KeyboardEvent constructor inside the page.
 */
const KEY_MAP = Object.freeze({
  ArrowLeft:  { key: 'ArrowLeft',  code: 'ArrowLeft',  keyCode: 37 },
  ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', keyCode: 39 },
  ArrowUp:    { key: 'ArrowUp',    code: 'ArrowUp',    keyCode: 38 },
  ArrowDown:  { key: 'ArrowDown',  code: 'ArrowDown',  keyCode: 40 },
  Space:      { key: ' ',          code: 'Space',      keyCode: 32 },
});

const sleep = (ms) => new Promise((res) => setTimeout(res, ms));

// ------------------------------------------------------------------
// BrowserController
// ------------------------------------------------------------------

class BrowserController {
  constructor(options = {}) {
    this.url = options.url || process.env.GAME_URL || 'https://poki.com/en/g/subway-surfers';
    this.headless = options.headless ?? (process.env.HEADLESS === 'true');
    this.width = options.width || 1280;
    this.height = options.height || 720;

    this.browser = null;
    this.context = null;
    this.page = null;

    // The Frame object that actually contains the game canvas. We
    // re-resolve this lazily because Poki sometimes swaps iframes
    // when it shows ads.
    this._gameFrame = null;
  }

  /**
   * Launch Chromium, load the Poki page, and wait until the game
   * iframe is ready.
   */
  async start() {
    console.log(`[browser] launching chromium (headless=${this.headless})`);

    this.browser = await chromium.launch({
      headless: this.headless,
      args: [
        '--disable-web-security',
        '--disable-features=IsolateOrigins,site-per-process',
        '--no-sandbox',
        '--disable-dev-shm-usage',
        '--autoplay-policy=no-user-gesture-required',
        '--mute-audio',
      ],
    });

    this.context = await this.browser.newContext({
      viewport: { width: this.width, height: this.height },
      userAgent:
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
        '(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    });

    this.page = await this.context.newPage();

    this.page.on('crash', () => {
      console.error('[browser] page crashed - main loop will trigger reload');
    });
    this.page.on('pageerror', (err) => {
      console.warn(`[browser] page JS error: ${err.message}`);
    });

    await this._navigate();
    return this;
  }

  // ---- Navigation ---------------------------------------------------

  async _navigate() {
    console.log(`[browser] navigating to ${this.url}`);
    try {
      await this.page.goto(this.url, {
        waitUntil: 'domcontentloaded',
        timeout: 60_000,
      });

      // Poki is ad-heavy; wait until the network truly settles.
      await this.page
        .waitForLoadState('networkidle', { timeout: 45_000 })
        .catch(() => {
          console.warn('[browser] networkidle not reached within 45s, continuing');
        });
    } catch (err) {
      logError('browser.navigate', err);
      console.warn(`[browser] navigation warning: ${err.message}`);
    }

    // Best-effort cookie / consent dismissal. These selectors may vary
    // by region, so failures are non-fatal.
    await this._dismissOverlays();

    // Resolve the game iframe and click into it so it owns keyboard focus.
    await this.resolveGameFrame({ retries: 30 });
    await this.focusGame();
  }

  /**
   * Try to dismiss common Poki cookie / consent overlays.
   */
  async _dismissOverlays() {
    const candidates = [
      'button:has-text("Accept all")',
      'button:has-text("Accept All")',
      'button:has-text("I agree")',
      'button:has-text("AGREE")',
      'button[aria-label="Consent"]',
      'button:has-text("Got it")',
    ];
    for (const sel of candidates) {
      try {
        const el = await this.page.$(sel);
        if (el) {
          await el.click({ timeout: 2000 }).catch(() => {});
          console.log(`[browser] dismissed overlay (${sel})`);
          await sleep(500);
        }
      } catch {
        /* non-fatal */
      }
    }
  }

  /**
   * Locate the iframe that hosts the game canvas. Poki sometimes
   * nests an outer "play" iframe + an inner game iframe, so we look
   * recursively for the deepest frame that contains a <canvas>.
   *
   * @param {object} [opts]
   * @param {number} [opts.retries=30]   Attempts before giving up.
   * @param {number} [opts.intervalMs=1000]
   */
  async resolveGameFrame({ retries = 30, intervalMs = 1000 } = {}) {
    for (let attempt = 1; attempt <= retries; attempt++) {
      try {
        const frames = this.page.frames();
        // Prefer frames that contain a canvas element.
        for (const frame of frames) {
          const hasCanvas = await frame
            .evaluate(() => !!document.querySelector('canvas'))
            .catch(() => false);
          if (hasCanvas) {
            this._gameFrame = frame;
            console.log(`[browser] game iframe ready (url=${frame.url()})`);
            return frame;
          }
        }
      } catch (err) {
        // page may not be ready yet
      }
      if (attempt === 1) {
        console.log('[browser] waiting for game iframe...');
      }
      await sleep(intervalMs);
    }

    console.warn('[browser] could not find a frame with <canvas>; using main page');
    this._gameFrame = this.page.mainFrame();
    return this._gameFrame;
  }

  /**
   * Click the center of the game iframe so it captures keyboard input.
   */
  async focusGame() {
    try {
      // Try locating the canvas (or the iframe element itself) and clicking it.
      const iframeHandle = await this.page
        .$('iframe')
        .catch(() => null);
      if (iframeHandle) {
        const box = await iframeHandle.boundingBox().catch(() => null);
        if (box) {
          await this.page.mouse.click(
            box.x + box.width / 2,
            box.y + box.height / 2
          );
          return;
        }
      }
      // Fallback: click viewport center.
      await this.page.mouse.click(this.width / 2, this.height / 2);
    } catch (err) {
      logError('browser.focusGame', err);
    }
  }

  // ---- Public API ---------------------------------------------------

  /**
   * Capture a full-page screenshot of the current viewport and return
   * it as base64 PNG (no `data:` prefix). The screenshot intentionally
   * covers the entire page so the iframe contents are included.
   *
   * @returns {Promise<string>} base64 PNG
   */
  async getScreenshot() {
    if (!this.page || this.page.isClosed()) {
      throw new Error('browser page is not available');
    }
    const buf = await this.page.screenshot({
      type: 'png',
      fullPage: false, // viewport is enough; the iframe is in-viewport
      timeout: 8_000,
    });
    return buf.toString('base64');
  }

  /**
   * Dispatch a synthetic KeyboardEvent (keydown + keyup) inside the
   * game iframe's document. Using dispatchEvent rather than the
   * Playwright keyboard ensures the iframe receives the event even
   * if focus has drifted.
   *
   * @param {string} key  One of ArrowLeft|ArrowRight|ArrowUp|ArrowDown|Space
   */
  async pressKey(key) {
    const def = KEY_MAP[key];
    if (!def) {
      throw new Error(`pressKey: unknown key "${key}"`);
    }

    // Make sure we still have a usable game frame.
    if (!this._gameFrame || this._gameFrame.isDetached()) {
      await this.resolveGameFrame({ retries: 5, intervalMs: 500 });
    }
    const frame = this._gameFrame || this.page.mainFrame();

    // Dispatch into the iframe's document AND also use Playwright's
    // own keyboard as a belt-and-suspenders fallback. This works for
    // games that listen on either window or document, with or without
    // the canvas being focused.
    try {
      await frame.evaluate(
        ({ key, code, keyCode }) => {
          const target = document;
          const opts = {
            key,
            code,
            keyCode,
            which: keyCode,
            bubbles: true,
            cancelable: true,
            composed: true,
          };
          target.dispatchEvent(new KeyboardEvent('keydown', opts));
          target.dispatchEvent(new KeyboardEvent('keyup', opts));
        },
        def
      );
    } catch (err) {
      logError('browser.pressKey.dispatch', err);
    }

    try {
      await this.page.keyboard.press(def.code);
    } catch (err) {
      // Page may have been closed mid-press; let the main loop handle it.
      logError('browser.pressKey.playwright', err);
    }
  }

  /**
   * Click the center of the game area. Useful for waking up the iframe
   * after an ad or for triggering Poki's "Play" overlay.
   */
  async clickCenter() {
    try {
      await this.page.mouse.click(this.width / 2, this.height / 2);
    } catch (err) {
      logError('browser.clickCenter', err);
    }
  }

  async reload() {
    console.log('[browser] reloading page');
    try {
      await this.page.reload({ waitUntil: 'domcontentloaded', timeout: 60_000 });
      await this.page
        .waitForLoadState('networkidle', { timeout: 30_000 })
        .catch(() => {});
      await this.resolveGameFrame({ retries: 30 });
      await this.focusGame();
    } catch (err) {
      logError('browser.reload', err);
    }
  }

  async stop() {
    console.log('[browser] shutting down');
    try { if (this.context) await this.context.close(); } catch {}
    try { if (this.browser) await this.browser.close(); } catch {}
    this.page = null;
    this.context = null;
    this.browser = null;
    this._gameFrame = null;
  }

  // Expose the resolved frame for any caller that wants direct access.
  get gameFrame() {
    return this._gameFrame;
  }
}

module.exports = BrowserController;
module.exports.KEY_MAP = KEY_MAP;
