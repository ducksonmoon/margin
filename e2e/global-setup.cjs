/**
 * Runs once before the browser tests: makes the fixture files and takes the
 * original build out of git.
 */

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('@playwright/test');
const { makeFixtures } = require('./fixtures.cjs');
const { DIST, FIXTURES, OLD_BUILD, OLD_BUILD_COMMIT, ROOT } = require('./helpers.cjs');

const git = (args, options = {}) => execFileSync('git', args, { cwd: ROOT, maxBuffer: 1 << 30, ...options });

function extractOldBuild() {
  if (fs.existsSync(path.join(OLD_BUILD, 'index.html'))) return;
  try {
    git(['cat-file', '-e', `${OLD_BUILD_COMMIT}^{commit}`], { stdio: 'ignore' });
  } catch {
    // A shallow clone, as in CI: fetch just that commit, or else the history.
    try {
      git(['fetch', '--quiet', '--depth=1', 'origin', OLD_BUILD_COMMIT]);
    } catch {
      git(['fetch', '--quiet', '--unshallow', 'origin']);
    }
  }
  const parent = path.dirname(OLD_BUILD);
  fs.rmSync(parent, { recursive: true, force: true });
  fs.mkdirSync(parent, { recursive: true });
  execFileSync('tar', ['-x', '-C', parent], { input: git(['archive', '--format=tar', OLD_BUILD_COMMIT, 'dist']) });
}

module.exports = async () => {
  if (!fs.existsSync(path.join(DIST, 'app.js'))) throw new Error('Build the app first: npm run build');
  extractOldBuild();
  const browser = await chromium.launch();
  try {
    await makeFixtures(browser, FIXTURES);
  } finally {
    await browser.close();
  }
};
