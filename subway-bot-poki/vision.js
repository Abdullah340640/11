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
 * The model is asked to reply with raw JSON. Even when it cooperates
 * it occasionally wraps the answer in ```json fences, so we strip
 * those defensively before parsing.
 * --------------------------------------------------------------
 */

'use strict';

const axios = require('axios');
const { logError } = require('./errors');

const DEFAULT_MODEL = process.env.GEMINI_MODEL || 'gemini-2.0-flash';
const API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const REQUEST_TIMEOUT_MS = 20_000;

const PROMPT = `Analyze this Subway Surfers screenshot.
Return ONLY raw JSON no markdown:
{
  bestMove: left/right/jump/roll/none,
  gameOver: true/false,
  startScreen: true/false,
  obstacle: true/false
}
Rules:
- Obstacle directly ahead = jump
- Obstacle on left = right
- Obstacle on right = left
- Game over screen = gameOver true
- Press to play screen = startScreen true`;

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
   * @param {string} [options.model]   Defaults to env GEMINI_MODEL or gemini-2.0-flash.
   */
  constructor(options = {}) {
    this.apiKey = options.apiKey || process.env.GEMINI_API_KEY;
    if (!this.apiKey) {
      throw new Error('GEMINI_API_KEY is not set. Add it to your .env file.');
    }
    this.model = options.model || DEFAULT_MODEL;
    this.endpoint = `${API_BASE}/${this.model}:generateContent`;
  }

  /**
   * Analyze a base64-encoded PNG screenshot.
   * @param {string} base64Png
   * @returns {Promise<{
   *   bestMove: 'left'|'right'|'jump'|'roll'|'none',
   *   gameOver: boolean,
   *   startScreen: boolean,
   *   obstacle: boolean,
   *   _latencyMs?: number
   * }>}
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
        // Ask Gemini directly for JSON when the model supports it.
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
      const parsed = this._parseJson(text);
      const decision = this._normalize(parsed);
      decision._latencyMs = elapsed;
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
      // Per spec: on error, return the safe default and keep the loop going.
      return { ...SAFE_DEFAULT };
    }
  }

  // ---- helpers ----------------------------------------------------

  /** Pull the first text part out of a Gemini response. */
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

  /**
   * Strip ```json fences / surrounding prose and parse JSON.
   */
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
      logError('vision.parseJson', new Error(`${err.message} :: ${text.slice(0, 200)}`));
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
    const move = String(raw.bestMove || '').toLowerCase();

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
