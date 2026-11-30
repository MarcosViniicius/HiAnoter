const path = require('node:path');
const fs = require('node:fs');

let playwright;
for (const modulePath of [process.env.PLAYWRIGHT_MODULE, 'playwright', path.join(process.env.USERPROFILE || '', '.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright')].filter(Boolean)) {
  try { playwright = require(modulePath); break; } catch (error) { if (error.code !== 'MODULE_NOT_FOUND') throw error; }
}
if (!playwright) throw new Error('Playwright indisponível. Defina PLAYWRIGHT_MODULE com o caminho de uma instalação existente.');
const systemChrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const executablePath = process.env.CHROME_EXECUTABLE || (fs.existsSync(systemChrome) ? systemChrome : undefined);
const artifacts = path.resolve(__dirname, '../../../.tmp/browser');
fs.mkdirSync(artifacts, { recursive: true });
module.exports = { chromium: playwright.chromium, launchOptions: { headless: true, executablePath }, artifacts };
