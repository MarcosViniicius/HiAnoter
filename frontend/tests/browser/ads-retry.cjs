const assert = require('node:assert/strict');
const { detail, openMenu, runCase } = require('./fixture.cjs');

async function mockAdMob(context) {
  await context.addInitScript(() => {
    localStorage.setItem('hinoter_server_url', location.origin);
    localStorage.setItem('hinoter_user_name', 'Marcos');
    window.androidBridge = {};
    const listeners = new Map();
    let eligible = false;
    let loaded = false;
    const status = () => ({
      working: loaded,
      loaded,
      initialized: eligible,
      consentGranted: eligible,
      reason: loaded ? 'active' : eligible ? 'loading' : 'consent_required',
    });
    const emit = (name, payload) => {
      for (const listener of listeners.get(name)?.values() ?? []) listener(payload);
    };
    window.Capacitor = {
      PluginHeaders: [{
        name: 'HiAnoterAdMob',
        methods: [
          ...['prepare', 'getStatus', 'retry', 'position', 'detach'].map(name => ({ name, rtype: 'promise' })),
          { name: 'addListener', rtype: 'callback' },
          { name: 'removeListener', rtype: 'callback' },
        ],
      }],
      nativePromise: async (_, method, options) => {
        if (method === 'getStatus') return status();
        if (method === 'prepare') {
          return { home: eligible, library: eligible, privacyRequired: !eligible, ...status() };
        }
        if (method === 'retry') {
          eligible = true;
          emit('adStatus', status());
          return status();
        }
        if (method === 'position' && eligible && options.width > 0) {
          loaded = true;
          emit('adStatus', status());
          emit('bannerSize', { id: options.id, height: 50 });
        }
      },
      nativeCallback: async (_, method, { eventName, callbackId }, callback) => {
        const handlers = listeners.get(eventName) ?? new Map();
        listeners.set(eventName, handlers);
        if (method === 'removeListener') return handlers.delete(callbackId);
        const id = String(handlers.size + 1);
        handlers.set(id, callback);
        return id;
      },
    };
  });
}

const recordings = Array.from({ length: 12 }, (_, index) => detail('ads-' + index, 'Gravação ' + index));

runCase({ mobile: true, sponsoredAvailable: true, configure: mockAdMob, recordings }, async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 460 });
  const home = page.locator('[data-ad-placement="home"]');
  await home.getByRole('button', { name: 'Tentar novamente' }).click();
  await home.locator('div[style="height: 50px;"]').waitFor({ timeout: 4000 });
  assert.equal(await home.getByRole('button', { name: 'Tentar novamente' }).count(), 0);

  const menu = await openMenu(page);
  await menu.getByRole('button', { name: 'Biblioteca', exact: true }).click();
  const library = page.locator('[data-ad-placement="library"] div[style="height: 50px;"]');
  await library.waitFor();
  assert.ok(await library.evaluate(element => {
    const bounds = element.getBoundingClientRect();
    return bounds.top >= 0 && bounds.bottom <= innerHeight && document.querySelector('main').scrollTop === 0;
  }));
  console.log('PASS: Android banners recover without reload and appear above a full library on a short screen.');
}).then(() => runCase({ mobile: true, sponsoredAvailable: true }, async ({ page }) => {
  const home = page.locator('[data-ad-placement="home"][hidden]');
  await home.waitFor({ state: 'attached' });
  const menu = await openMenu(page);
  await menu.getByRole('button', { name: 'Biblioteca', exact: true }).click();
  await page.locator('[data-ad-placement="library"][hidden]').waitFor({ state: 'attached' });
  console.log('PASS: AdMob placements stay hidden in a mobile browser.');
})).catch(error => { console.error(error); process.exitCode = 1; });
