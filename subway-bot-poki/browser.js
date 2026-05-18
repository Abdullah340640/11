/**
 * browser.js
 * --------------------------------------------------------------
 * Playwright-based browser controller for the Poki version of
 * Subway Surfers (https://poki.com/en/g/subway-surfers).
 *
 * Poki specifics:
 *   - The game runs inside one or more nested <iframe>s. We resolve
 *     the deepest frame whose document contains a <canvas>.
 *   - We dispatch synthetic KeyboardEvents inside that iframe's
 *     document because the canvas listens to those events directly.
 *   - getScreenshot() crops the screenshot to the bounding box of
 *     the canvas itself so Gemini sees the actual game and not the
 *     surrounding Poki page (banners, sidebar, ads, etc.).
 *   - Optional debug mode dumps the most recent screenshot to
 *     `debug.png` every N frames so a human can verify what the
 *     vision model is seeing.
 * --------------------------------------------------------------
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { logError } = require('./errors');

// ------------------------------------------------------------------
// Helpers
// ------------------------------------------------------------------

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

    // Debug toggles. When DEBUG is on, every Nth screenshot is also
    // written to `debug.png` next to this file.
    this.debug = options.debug ?? (process.env.DEBUG === 'true');
    this.debugEveryNFrames = parseInt(
      options.debugEveryNFrames || process.env.DEBUG_EVERY_N_FRAMES || '10',
      10
    );
    this.debugPath = options.debugPath || path.join(__dirname, 'debug.png');
    this._screenshotCount = 0;

    this.browser = null;
    this.context = null;
    this.page = null;

    // The Frame object that actually contains the game canvas. We
    // re-resolve this lazily because Poki sometimes swaps iframes.
    this._gameFrame = null;
  }

  /**
   * Launch Chromium, load the Poki page, and wait until the game
   * iframe is ready.
   */
  async start() {
    console.log(
      `[browser] launching chromium (headless=${this.headless}, debug=${this.debug})`
    );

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

    // Best-effort cookie / consent dismissal.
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
   * recursively for a frame that contains a meaningful <canvas>.
   *
   * "Meaningful" = canvas with non-zero dimensions, to avoid picking
   * up tiny tracking-pixel canvases.
   *
   * @param {object} [opts]
   * @param {number} [opts.retries=30]
   * @param {number} [opts.intervalMs=1000]
   */
  async resolveGameFrame({ retries = 30, intervalMs = 1000 } = {}) {
    for (let attempt = 1; attempt <= retries; attempt++) {
      try {
        const frames = this.page.frames();
        let bestFrame = null;
        let bestArea = 0;
        for (const frame of frames) {
          const area = await frame
            .evaluate(() => {
              const canvases = Array.from(document.querySelectorAll('canvas'));
              if (!canvases.length) return 0;
              return canvases.reduce((max, c) => {
                const r = c.getBoundingClientRect();
                return Math.max(max, r.width * r.height);
              }, 0);
            })
            .catch(() => 0);
          if (area > bestArea) {
            bestArea = area;
            bestFrame = frame;
          }
        }
        // 50_000 px^2 ~ a 224x224 canvas. Anything smaller is almost
        // certainly an analytics / placeholder canvas.
        if (bestFrame && bestArea > 50_000) {
          this._gameFrame = bestFrame;
          console.log(
            `[browser] game iframe ready (url=${bestFrame.url()}, canvas=${Math.round(
              Math.sqrt(bestArea)
            )}px)`
          );
          return bestFrame;
        }
      } catch {
        // page may not be ready yet
      }
      if (attempt === 1) {
        console.log('[browser] waiting for game iframe...');
      }
      await sleep(intervalMs);
    }

    console.warn('[browser] could not find a frame with a real <canvas>; using main page');
    this._gameFrame = this.page.mainFrame();
    return this._gameFrame;
  }

  /**
   * Click the center of the game canvas (or iframe) so it captures
   * keyboard input. This also acts as a "user gesture", which many
   * HTML5 games (Subway Surfers included) require before they react
   * to keys at all.
   */
  async focusGame() {
    try {
      const box = await this._canvasViewportBox();
      if (box) {
        await this.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
        return;
      }
      // Fallback: click iframe element center.
      const iframeHandle = await this.page.$('iframe').catch(() => null);
      if (iframeHandle) {
        const ibox = await iframeHandle.boundingBox().catch(() => null);
        if (ibox) {
          await this.page.mouse.click(
            ibox.x + ibox.width / 2,
            ibox.y + ibox.height / 2
          );
          return;
        }
      }
      // Last resort: viewport center.
      await this.page.mouse.click(this.width / 2, this.height / 2);
    } catch (err) {
      logError('browser.focusGame', err);
    }
  }

  // ---- Public API ---------------------------------------------------

  /**
   * Capture a screenshot of the actual game canvas (cropped to its
   * bounding box in the page viewport) and return it as base64 PNG.
   *
   * Falls back to a full-viewport screenshot if the canvas can't be
   * located.
   *
   * @returns {Promise<string>} base64 PNG (no data: prefix)
   */
  async getScreenshot() {
    if (!this.page || this.page.isClosed()) {
      throw new Error('browser page is not available');
    }

    const clip = await this._canvasViewportBox();
    let buf;
    try {
      buf = await this.page.screenshot({
        type: 'png',
        timeout: 8_000,
        ...(clip ? { clip } : { fullPage: false }),
      });
    } catch (err) {
      // Sometimes the clip rect goes off-screen (e.g. ad pushed the
      // canvas down). Retry with an unclipped viewport screenshot.
      logError('browser.getScreenshot.clip', err);
      buf = await this.page.screenshot({
        type: 'png',
        fullPage: false,
        timeout: 8_000,
      });
    }

    // Optional debug dump.
    this._screenshotCount += 1;
    if (this.debug && this._screenshotCount % this.debugEveryNFrames === 0) {
      try {
        fs.writeFileSync(this.debugPath, buf);
        console.log(
          `[browser] DEBUG saved screenshot #${this._screenshotCount} -> ${this.debugPath}`
        );
      } catch (err) {
        logError('browser.getScreenshot.debugWrite', err);
      }
    }

    return buf.toString('base64');
  }

  /**
   * Compute the bounding box of the largest visible <canvas> in the
   * resolved game frame, expressed in **page viewport** coordinates
   * (i.e. ready to pass to page.screenshot({ clip })).
   *
   * Returns null if we can't find one.
   */
  async _canvasViewportBox() {
    if (!this._gameFrame || this._gameFrame.isDetached()) return null;

    try {
      // 1. Get the canvas rect inside its own document.
      const canvasRect = await this._gameFrame
        .evaluate(() => {
          const canvases = Array.from(document.querySelectorAll('canvas'));
          if (!canvases.length) return null;
          let best = null;
          let bestArea = 0;
          for (const c of canvases) {
            const r = c.getBoundingClientRect();
            const a = r.width * r.height;
            if (a > bestArea) {
              bestArea = a;
              best = { x: r.x, y: r.y, width: r.width, height: r.height };
            }
          }
          return best;
        })
        .catch(() => null);

      if (!canvasRect || canvasRect.width < 50 || canvasRect.height < 50) {
        return null;
      }

      // 2. Translate the canvas rect through every parent frame back to
      //    the top-level page so the screenshot clip is in page coords.
      let xOffset = 0;
      let yOffset = 0;
      let frame = this._gameFrame;
      while (frame.parentFrame()) {
        const parent = frame.parentFrame();
        const handle = await frame.frameElement().catch(() => null);
        if (!handle) break;
        const box = await handle.boundingBox().catch(() => null);
        if (!box) break;
        xOffset += box.x;
        yOffset += box.y;
        frame = parent;
      }

      const clip = {
        x: Math.max(0, Math.round(canvasRect.x + xOffset)),
        y: Math.max(0, Math.round(canvasRect.y + yOffset)),
        width: Math.round(canvasRect.width),
        height: Math.round(canvasRect.height),
      };

      // Keep the clip inside the viewport.
      if (clip.x + clip.width > this.width) clip.width = this.width - clip.x;
      if (clip.y + clip.height > this.height) clip.height = this.height - clip.y;
      if (clip.width < 50 || clip.height < 50) return null;

      return clip;
    } catch (err) {
      logError('browser.canvasViewportBox', err);
      return null;
    }
  }

  /**
   * Dispatch a synthetic KeyboardEvent (keydown + keyup) inside the
   * game iframe's document. Also uses Playwright's keyboard as a
   * belt-and-suspenders fallback.
   *
   * @param {string} key  ArrowLeft|ArrowRight|ArrowUp|ArrowDown|Space
   */
  async pressKey(key) {
    const def = KEY_MAP[key];
    if (!def) {
      throw new Error(`pressKey: unknown key "${key}"`);
    }

    if (!this._gameFrame || this._gameFrame.isDetached()) {
      await this.resolveGameFrame({ retries: 5, intervalMs: 500 });
    }
    const frame = this._gameFrame || this.page.mainFrame();

    try {
      await frame.evaluate(
        ({ key, code, keyCode }) => {
          const opts = {
            key,
            code,
            keyCode,
            which: keyCode,
            bubbles: true,
            cancelable: true,
            composed: true,
          };
          // Dispatch on document AND window so games listening on
          // either receive it.
          document.dispatchEvent(new KeyboardEvent('keydown', opts));
          window.dispatchEvent(new KeyboardEvent('keydown', opts));
          document.dispatchEvent(new KeyboardEvent('keyup', opts));
          window.dispatchEvent(new KeyboardEvent('keyup', opts));
        },
        def
      );
    } catch (err) {
      logError('browser.pressKey.dispatch', err);
    }

    try {
      await this.page.keyboard.press(def.code);
    } catch (err) {
      logError('browser.pressKey.playwright', err);
    }
  }

  /**
   * Click the center of the game canvas. Useful as a "user gesture"
   * to trigger Poki's "Play" overlay or to wake the iframe up after
   * an ad. Subway Surfers in particular often won't react to keys
   * until you've clicked into the canvas at least once.
   */
  async clickCenter() {
    try {
      const box = await this._canvasViewportBox();
      if (box) {
        await this.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
        return;
      }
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

  get gameFrame() {
    return this._gameFrame;
  }
}

module.exports = BrowserController;
module.exports.KEY_MAP = KEY_MAP;
