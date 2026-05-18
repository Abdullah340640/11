/**
 * vision.js
 * --------------------------------------------------------------
 * Sends a screenshot of the game to Claude (vision-enabled model)
 * and asks it for a structured analysis of what is happening.
 *
 * The model is asked to respond with strict JSON so we can route the
 * answer straight into the decision engine without further parsing.
 * --------------------------------------------------------------
 */

'use strict';

const Anthropic = require('@anthropic-ai/sdk');
const logger = require('./logger');

// ---- Constants -------------------------------------------------------------

const DEFAULT_MODEL = process.env.CLAUDE_MODEL || 'claude-sonnet-4-20250514';
const MAX_RETRIES = 3;
const BASE_BACKOFF_MS = 400;

// Prompt asked by the project spec, slightly hardened so the model returns
// strict JSON with no surrounding prose.
const VISION_PROMPT = `This is a screenshot of the Subway Surfers game.
Analyze the game state and tell me:
1. Is there an obstacle directly ahead? (yes/no)
2. Which lane is the player in? (left/center/right)
3. What is the best move? (left/right/jump/roll/none)
4. Is the game over? (yes/no)
5. Is game on start screen? (yes/no)

Respond with ONLY a JSON object, no markdown, no commentary, in this exact shape:
{
  "obstacle": true|false,
  "playerLane": "left"|"center"|"right",
  "bestMove": "left"|"right"|"jump"|"roll"|"none",
  "gameOver": true|false,
  "startScreen": true|false
}`;

// Default value returned when we cannot get a useful answer from the model.
const SAFE_DEFAULT = Object.freeze({
  obstacle: false,
  playerLane: 'center',
  bestMove: 'none',
  gameOver: false,
  startScreen: false,
  _fallback: true,
});

// ---- Implementation --------------------------------------------------------

class VisionAnalyzer {
  /**
   * @param {object} options
   * @param {string} [options.apiKey]  Anthropic API key (defaults to env).
   * @param {string} [options.model]   Claude model name.
   */
  constructor(options = {}) {
    const apiKey = options.apiKey || process.env.ANTHROPIC_API_KEY;
    if (!apiKey) {
      throw new Error(
        'ANTHROPIC_API_KEY is not set. Add it to your .env file.'
      );
    }
    this.model = options.model || DEFAULT_MODEL;
    this.client = new Anthropic({ apiKey });
  }

  /**
   * Analyze a base64-encoded PNG screenshot.
   * @param {string} base64Png
   * @returns {Promise<{
   *   obstacle: boolean,
   *   playerLane: 'left'|'center'|'right',
   *   bestMove: 'left'|'right'|'jump'|'roll'|'none',
   *   gameOver: boolean,
   *   startScreen: boolean
   * }>}
   */
  async analyze(base64Png) {
    if (!base64Png || typeof base64Png !== 'string') {
      logger.warn('[vision] invalid screenshot, returning safe default');
      return { ...SAFE_DEFAULT };
    }

    let lastError;
    for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
      try {
        const start = Date.now();
        const response = await this.client.messages.create({
          model: this.model,
          max_tokens: 256,
          // Low temperature -> deterministic, fast structured answers.
          temperature: 0,
          messages: [
            {
              role: 'user',
              content: [
                {
                  type: 'image',
                  source: {
                    type: 'base64',
                    media_type: 'image/png',
                    data: base64Png,
                  },
                },
                { type: 'text', text: VISION_PROMPT },
              ],
            },
          ],
        });
        const elapsed = Date.now() - start;

        const text = this._extractText(response);
        const parsed = this._parseJson(text);
        const decision = this._normalize(parsed);
        decision._latencyMs = elapsed;

        logger.debug(
          `[vision] decision in ${elapsed}ms: ${JSON.stringify(decision)}`
        );
        return decision;
      } catch (err) {
        lastError = err;
        const delay = BASE_BACKOFF_MS * Math.pow(2, attempt - 1);
        logger.warn(
          `[vision] attempt ${attempt}/${MAX_RETRIES} failed: ${err.message}` +
            (attempt < MAX_RETRIES ? ` (retrying in ${delay}ms)` : '')
        );
        if (attempt < MAX_RETRIES) {
          await this._sleep(delay);
        }
      }
    }

    logger.error(
      `[vision] giving up after ${MAX_RETRIES} attempts: ${
        lastError ? lastError.message : 'unknown error'
      }`
    );
    return { ...SAFE_DEFAULT };
  }

  // ---- helpers ------------------------------------------------------------

  /** Extract the first text block from an Anthropic response. */
  _extractText(response) {
    if (!response || !Array.isArray(response.content)) return '';
    const block = response.content.find((b) => b && b.type === 'text');
    return block ? (block.text || '') : '';
  }

  /**
   * Best-effort JSON parser. Handles the common cases where the model
   * accidentally wraps the JSON in ```json fences or adds a stray sentence.
   */
  _parseJson(text) {
    if (!text) return null;
    let cleaned = text.trim();

    // Strip markdown code fences.
    if (cleaned.startsWith('```')) {
      cleaned = cleaned.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
    }

    // If there's surrounding prose, grab the first {...} block.
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
      cleaned = cleaned.slice(firstBrace, lastBrace + 1);
    }

    try {
      return JSON.parse(cleaned);
    } catch (err) {
      logger.warn(`[vision] JSON parse failed: ${err.message} :: ${text}`);
      return null;
    }
  }

  /**
   * Coerce the model's answer into the strict shape the engine expects.
   * Anything malformed falls back to safe defaults.
   */
  _normalize(raw) {
    if (!raw || typeof raw !== 'object') return { ...SAFE_DEFAULT };

    const toBool = (v) => {
      if (typeof v === 'boolean') return v;
      if (typeof v === 'string') return /^(true|yes|y|1)$/i.test(v.trim());
      return false;
    };

    const lanes = ['left', 'center', 'right'];
    const moves = ['left', 'right', 'jump', 'roll', 'none'];

    const lane = String(raw.playerLane || '').toLowerCase();
    const move = String(raw.bestMove || '').toLowerCase();

    return {
      obstacle: toBool(raw.obstacle),
      playerLane: lanes.includes(lane) ? lane : 'center',
      bestMove: moves.includes(move) ? move : 'none',
      gameOver: toBool(raw.gameOver),
      startScreen: toBool(raw.startScreen),
    };
  }

  _sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}

module.exports = VisionAnalyzer;
module.exports.SAFE_DEFAULT = SAFE_DEFAULT;
