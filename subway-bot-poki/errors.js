/**
 * errors.js
 * --------------------------------------------------------------
 * Tiny utility that appends every caught error to `errors.log`
 * with a timestamp + scope tag. Used by every module so the main
 * loop can keep running even when individual operations fail.
 * --------------------------------------------------------------
 */

'use strict';

const fs = require('fs');
const path = require('path');

const LOG_PATH = path.join(__dirname, 'errors.log');

/**
 * Append an error to errors.log. Never throws.
 *
 * @param {string} scope  Short tag describing where the error came from.
 * @param {Error|string} err
 */
function logError(scope, err) {
  const ts = new Date().toISOString();
  const message =
    err && err.stack
      ? err.stack
      : err && err.message
      ? err.message
      : String(err);
  const line = `${ts} [${scope}] ${message}\n`;
  try {
    fs.appendFileSync(LOG_PATH, line);
  } catch {
    // If we can't write, at least mirror to stderr.
    process.stderr.write(line);
  }
}

module.exports = { logError, LOG_PATH };
