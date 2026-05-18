/**
 * vision.js
 * --------------------------------------------------------------
 * Sends a base64 screenshot of the Poki Subway Surfers game to
 * Google's Gemini API and returns a structured decision object.
 *
 * - Model: gemini-2.0-flash (configurable via GEMINI_MODEL).
 * - Endpoint: https://generativelanguage.googleapis.com/v1beta
 * - Auth:    `?key=GEMINI_API_KEY` query parameter.
 *
 * The model is asked to reply with raw JSON (responseMimeType is
 * also set so Gemini stays in JSON mode). We additionally strip
 * markdown fences before parsing in case it slips up.
 *
 * Debug mode (DEBUG=true) prints the raw model response and the
 * parsed decision to the console for every frame so you can see
 * exactly what Gemini is producing.
 * --------------------------------------------------------------
 */

'use strict';

const axios = require('axios');
const { logError } = require('./errors');

const DEFAULT_MODEL = process.env.GEMINI_MODEL || 'gemini-2.0-flash';
const API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const REQUEST_TIMEOUT_MS = 20_000;

// More structured prompt: avoids the slash-separated enum (which
// confuses the model into emitting the literal string "left/right/...")
// and clearly defines what counts as the start screen / game-over.
const PROMPT = `You are looking at a screenshot of the Subway Surfers game.

Respond with ONLY raw JSON (no prose, no markdown, no code fences) in this
exact shape and with these allowed values:

{
  "bestMove":    "left" | "right" | "jump" | "roll" | "none",
  "gameOver":    true | false,
  "startScreen": true | false,
  "obstacle":    true | false
}

Rules for choosing values:

- "startScreen" = true if the screen shows ANY of:
    * a "Tap to play" / "Press to play" / "Play" button
    * the Subway Surfers title / character pose / loading splash
    * a "Start" or "Continue" prompt before gameplay
- "gameOver" = true if the screen shows ANY of:
    * "Game Over", "Save Me", "Revive", "Continue?" with a timer
    * the post-run results / score summary screen
- "obstacle" = true if there is a clear obstacle (train, barrier,
  light pole, jump-pad sign) in the player's lane within roughly
  the next ~2 seconds of running.
- "bestMove":
    * "jump"  if an obstacle directly ahead can be cleared by jumping
              (small barrier, low train, jump-pad).
    * "roll"  if an obstacle ahead is a low ceiling / overhead
              barrier that needs sliding under.
    * "left"  if the safe lane is to the player's left.
    * "right" if the safe lane is to the player's right.
    * "none"  ONLY if no action is needed AND it is NOT the start
              screen. If startScreen=true, still set bestMove="none".

If you are uncertain between two moves, prefer "jump" over a lane change.

Output a single JSON object. Do not wrap it in any other text.`;

const SAFE_DEFAULT = Object.freeze({
  bestMove: 'none',
  gameOver: false,
  startScreen: false,
  obstacle: false,
});

class VisionAnalyzer {
  /**
   * @param {object} [options]
   * @param {string} [options.apiKey]  Defaults to env GEMINI_API_KEY.
   * @param {string} [options.model]   Defaults to env GEMINI_MODEL.
   * @param {boolean} [options.debug]  Defaults to env DEBUG.
   */
  constructor(options = {}) {
    this.apiKey = options.apiKey || process.env.GEMINI_API_KEY;
    if (!this.apiKey) {
      throw new Error('GEMINI_API_KEY is not set. Add it to your .env file.');
    }
    this.model = options.model || DEFAULT_MODEL;
    this.endpoint = `${API_BASE}/${this.model}:generateContent`;
    this.debug = options.debug ?? (process.env.DEBUG === 'true');
  }

  /**
   * Analyze a base64-encoded PNG screenshot.
   * @param {string} base64Png
   */
  async analyze(base64Png) {
    if (!base64Png || typeof base64Png !== 'string') {
      return { ...SAFE_DEFAULT };
    }

    const body = {
      contents: [
        {
          role: 'user',
          parts: [
            {
              inline_data: {
                mime_type: 'image/png',
                data: base64Png,
              },
            },
            { text: PROMPT },
          ],
        },
      ],
      generationConfig: {
        temperature: 0,
        maxOutputTokens: 128,
        responseMimeType: 'application/json',
      },
    };

    const start = Date.now();
    try {
      const res = await axios.post(this.endpoint, body, {
        params: { key: this.apiKey },
        timeout: REQUEST_TIMEOUT_MS,
        headers: { 'Content-Type': 'application/json' },
      });
      const elapsed = Date.now() - start;
      const text = this._extractText(res.data);

      if (this.debug) {
        console.log(`[vision] DEBUG raw (${elapsed}ms): ${text.slice(0, 300)}`);
      }

      const parsed = this._parseJson(text);
      const decision = this._normalize(parsed);
      decision._latencyMs = elapsed;
      decision._raw = text;

      if (this.debug) {
        console.log(
          `[vision] DEBUG parsed: bestMove=${decision.bestMove} ` +
            `obstacle=${decision.obstacle} startScreen=${decision.startScreen} ` +
            `gameOver=${decision.gameOver}`
        );
      }
      return decision;
    } catch (err) {
      logError(
        'vision.analyze',
        err && err.response
          ? new Error(
              `${err.message} :: status=${err.response.status} body=${JSON.stringify(
                err.response.data
              ).slice(0, 500)}`
            )
          : err
      );
      return { ...SAFE_DEFAULT };
    }
  }

  // ---- helpers ----------------------------------------------------

  _extractText(data) {
    try {
      const cand = data && data.candidates && data.candidates[0];
      if (!cand) return '';
      const parts = cand.content && cand.content.parts;
      if (!parts || !parts.length) return '';
      return parts.map((p) => p.text || '').join('').trim();
    } catch {
      return '';
    }
  }

  _parseJson(text) {
    if (!text) return null;
    let cleaned = text.trim();

    if (cleaned.startsWith('```')) {
      cleaned = cleaned
        .replace(/^```(?:json)?/i, '')
        .replace(/```$/, '')
        .trim();
    }

    const first = cleaned.indexOf('{');
    const last = cleaned.lastIndexOf('}');
    if (first !== -1 && last !== -1 && last > first) {
      cleaned = cleaned.slice(first, last + 1);
    }

    try {
      return JSON.parse(cleaned);
    } catch (err) {
      logError(
        'vision.parseJson',
        new Error(`${err.message} :: ${text.slice(0, 200)}`)
      );
      return null;
    }
  }

  _normalize(raw) {
    if (!raw || typeof raw !== 'object') return { ...SAFE_DEFAULT };

    const toBool = (v) => {
      if (typeof v === 'boolean') return v;
      if (typeof v === 'string') return /^(true|yes|y|1)$/i.test(v.trim());
      return false;
    };

    const moves = ['left', 'right', 'jump', 'roll', 'none'];
    const move = String(raw.bestMove || '').toLowerCase().trim();

    return {
      bestMove: moves.includes(move) ? move : 'none',
      gameOver: toBool(raw.gameOver),
      startScreen: toBool(raw.startScreen),
      obstacle: toBool(raw.obstacle),
    };
  }
}

module.exports = VisionAnalyzer;
module.exports.SAFE_DEFAULT = SAFE_DEFAULT;
module.exports.PROMPT = PROMPT;
