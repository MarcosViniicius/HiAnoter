const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const { runCase, detail } = require('./fixture.cjs');
const { artifacts } = require('./runtime.cjs');
const path = require('node:path');
const data = { name: 'Conhecimento', subbranches: [
  { name: 'Primeiro tema', subbranches: [{ name: 'Detalhe', subbranches: [{ name: 'Tópico profundo' }] }] },
  { name: 'Segundo tema', subbranches: [{ name: 'Exemplo' }] },
] };
const recording = () => ({ ...detail('map', 'Mapa de teste'), status: 'COMPLETED', mindmap_json: JSON.stringify(data) });
const transform = svg => svg.evaluate(node => { const matrix = new DOMMatrix(getComputedStyle(node).transform); return { zoom: matrix.a, x: matrix.e, y: matrix.f }; });
const paint = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
async function touch(cdp, type, points) {
  await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map((point, index) => ({ id: index + 1, radiusX: 5, radiusY: 5, ...point })) });
}
async function swipe(cdp, x, y, dy) {
  await touch(cdp, 'touchStart', [{ x, y }]);
  for (let step = 1; step <= 8; step++) await touch(cdp, 'touchMove', [{ x, y: y + dy * step / 8 }]);
  await touch(cdp, 'touchEnd', []);
}
async function pinch(cdp, x, y, scale = 1.65) {
  await touch(cdp, 'touchStart', [{ x: x - 50, y }]);
  await touch(cdp, 'touchStart', [{ x: x - 50, y }, { x: x + 50, y }]);
  for (let step = 1; step <= 8; step++) {
    const half = 50 * (1 + (scale - 1) * step / 8);
    await touch(cdp, 'touchMove', [{ x: x - half, y }, { x: x + half, y }]);
  }
  await touch(cdp, 'touchEnd', []);
}

(async () => {
  await runCase({ mobile: true, recordings: [recording()] }, async ({ page, context }) => {
    await page.evaluate(() => { location.hash = '/recording/map'; });
    await page.getByRole('tab', { name: 'Mapa Mental', exact: true }).click();
    const cdp = await context.newCDPSession(page);
    for (const mode of ['Radial 360°', 'Árvore']) {
      await page.getByRole('button', { name: mode, exact: true }).click();
      const svg = page.locator('svg').filter({ has: page.locator('text') });
      await svg.waitFor();
      const viewport = svg.locator('..');
      await viewport.scrollIntoViewIfNeeded();
      const box = await viewport.boundingBox(), center = { x: box.x + box.width / 2, y: Math.min(650, Math.max(200, box.y + box.height / 2)) };
      const before = await transform(svg);
      if (mode === 'Radial 360°' && process.env.PROBE_MAP_GESTURES !== '1') {
        const root = await viewport.locator('[data-node-id="root"] > rect').last().boundingBox();
        assert.ok(root.width >= 170 && root.x >= box.x && root.x + root.width <= box.x + box.width,
          'the radial map opens at a readable scale with its root inside the viewport');
      }
      await pinch(cdp, center.x, center.y);
      await paint(page);
      const after = await transform(svg);
      if (process.env.PROBE_MAP_GESTURES === '1') {
        const scrollBefore = await page.locator('main').evaluate(node => node.scrollTop);
        await swipe(cdp, center.x, center.y, -120);
        const scrollAfter = await page.locator('main').evaluate(node => node.scrollTop);
        console.log('PROBE', mode, { zoomBefore: before.zoom, zoomAfter: after.zoom, singleFingerScroll: scrollAfter - scrollBefore });
      } else {
        assert.ok(after.zoom > before.zoom * 1.4, mode + ': pinch must zoom the map');
        assert.equal(await page.evaluate(() => visualViewport.scale), 1, 'pinch must not zoom the entire page');
        const scrollBefore = await page.locator('main').evaluate(node => node.scrollTop);
        await swipe(cdp, center.x, center.y, 120);
        await page.waitForTimeout(150);
        assert.ok(await page.locator('main').evaluate((node, previous) => node.scrollTop < previous - 30, scrollBefore), mode + ': one finger must scroll the page');
        await viewport.scrollIntoViewIfNeeded();
        const nextBox = await viewport.boundingBox(), cx = nextBox.x + nextBox.width / 2, cy = Math.min(650, nextBox.y + nextBox.height / 2);
        await touch(cdp, 'touchStart', [{ x: cx - 40, y: cy }, { x: cx + 40, y: cy }]);
        await touch(cdp, 'touchMove', [{ x: cx - 60, y: cy - 20 }, { x: cx + 60, y: cy + 20 }]);
        await touch(cdp, 'touchCancel', []);
        await paint(page);
        const cancelled = await transform(svg);
        await swipe(cdp, cx, cy, 120);
        await paint(page);
        assert.deepEqual(await transform(svg), cancelled, 'cancelled touches must not leave a drag active');
        if (mode === 'Radial 360°') {
          await page.getByTitle('Ajustar mapa à tela', { exact: true }).click();
          await paint(page);
          assert.ok((await transform(svg)).zoom < before.zoom, 'fit to screen restores the wider overview');
        }
        await viewport.scrollIntoViewIfNeeded();
        await page.screenshot({ path: path.join(artifacts, mode === 'Árvore' ? 'tree-touch-mobile.png' : 'map-touch-mobile.png') });
        console.log('PASS:', mode, 'pinch zoom, page scroll and cancellation on mobile');
      }
    }
    await page.getByTitle('Tela Cheia', { exact: true }).click();
    const full = page.getByTitle('Sair da Tela Cheia', { exact: true });
    const fullBox = await full.boundingBox();
    if (process.env.PROBE_MAP_GESTURES === '1') console.log('PROBE fullscreen exit control', fullBox);
    else {
      assert.ok(fullBox.y >= 0 && fullBox.y + fullBox.height < 844, 'fullscreen exit must stay on screen');
      const dialog = page.getByRole('dialog', { name: 'Mapa mental em tela cheia' });
      const viewport = dialog.getByRole('region');
      const box = await viewport.boundingBox();
      assert.ok(box.y + box.height < 844, 'fullscreen canvas must fit the viewport');
      const svg = viewport.locator('svg'), before = await transform(svg);
      await swipe(cdp, box.x + box.width / 2, box.y + box.height / 2, 80);
      await paint(page);
      assert.ok((await transform(svg)).y > before.y + 60, 'fullscreen supports one-finger dragging');
      await page.setViewportSize({ width: 844, height: 390 });
      await paint(page);
      const landscape = await viewport.boundingBox();
      assert.ok(landscape.y + landscape.height <= 390, 'canvas fits landscape without clipping');
      await full.click();
      await dialog.waitFor({ state: 'hidden' });
      console.log('PASS: fullscreen drag, orientation change and exit stay usable on mobile');
      await page.setViewportSize({ width: 390, height: 844 });
      await page.getByRole('button', { name: 'Radial 360°', exact: true }).click();
      await page.getByTitle('Tela Cheia', { exact: true }).click();
      const radialDialog = page.getByRole('dialog', { name: 'Mapa mental em tela cheia' });
      const nodeCount = await radialDialog.locator('[data-node-id]').count();
      await radialDialog.locator('[data-collapse-btn]').first().tap();
      await page.waitForFunction(previous => document.querySelectorAll('[role="dialog"] [data-node-id]').length < previous, nodeCount, { timeout: 2000 });
      await radialDialog.getByTitle('Sair da Tela Cheia', { exact: true }).click();
      console.log('PASS: fullscreen branch collapse responds to a tap on mobile');
    }
  });

  if (process.env.PROBE_MAP_GESTURES === '1') return;
  await runCase({ recordings: [recording()] }, async ({ page }) => {
    await page.evaluate(() => { location.hash = '/recording/map'; });
    await page.getByRole('tab', { name: 'Mapa Mental', exact: true }).click();
    for (const mode of ['Radial 360°', 'Árvore']) {
      await page.getByRole('button', { name: mode, exact: true }).click();
      const viewport = page.getByRole('region', { name: mode === 'Árvore' ? 'Árvore interativa' : 'Mapa mental interativo' });
      await viewport.scrollIntoViewIfNeeded();
      const svg = viewport.locator('svg'), box = await viewport.boundingBox();
      const x = box.x + box.width * 0.65, y = Math.min(750, box.y + box.height / 2);
      const before = await transform(svg), anchor = { x: (x - box.x - before.x) / before.zoom, y: (y - box.y - before.y) / before.zoom };
      await page.mouse.move(x, y); await page.mouse.wheel(0, -160); await paint(page);
      const zoomed = await transform(svg);
      assert.ok(zoomed.zoom > before.zoom, 'mouse wheel zooms the canvas');
      assert.ok(Math.abs((x - box.x - zoomed.x) / zoomed.zoom - anchor.x) < 0.5, 'wheel keeps horizontal anchor under the mouse');
      assert.ok(Math.abs((y - box.y - zoomed.y) / zoomed.zoom - anchor.y) < 0.5, 'wheel keeps vertical anchor under the mouse');
      await page.mouse.down(); await page.mouse.move(x + 70, y + 30, { steps: 5 }); await page.mouse.up(); await paint(page);
      const dragged = await transform(svg);
      assert.ok(Math.abs(dragged.x - zoomed.x - 70) < 1);
      assert.ok(Math.abs(dragged.y - zoomed.y - 30) < 1);
      await page.mouse.move(x - 30, y - 40); await paint(page);
      assert.deepEqual(await transform(svg), dragged, 'mouse release must end dragging');
      await viewport.focus(); await page.keyboard.press('+'); await paint(page);
      assert.ok((await transform(svg)).zoom > dragged.zoom);
      await page.keyboard.press('0'); await paint(page);
      const fitted = await transform(svg);
      await page.getByTitle('Aumentar Zoom', { exact: true }).click(); await paint(page);
      assert.ok((await transform(svg)).zoom > fitted.zoom);
      await page.getByTitle('Ajustar mapa à tela', { exact: true }).click(); await paint(page);
      assert.deepEqual(await transform(svg), fitted);
      await page.mouse.move(x, y); await page.keyboard.down('Control');
      await page.mouse.wheel(0, -100); await page.keyboard.up('Control'); await paint(page);
      assert.ok((await transform(svg)).zoom > fitted.zoom, 'trackpad-style Ctrl+wheel zooms the map');
      assert.equal(await page.evaluate(() => visualViewport.scale), 1);
      await page.getByTitle('Ajustar mapa à tela', { exact: true }).click(); await paint(page);
      const downloadPromise = page.waitForEvent('download');
      await page.getByTitle('Exportar Imagem PNG em Alta Resolução', { exact: true }).click();
      const download = await downloadPromise; assert.ok(download.suggestedFilename().endsWith('.png')); assert.equal(await download.failure(), null);
      const svgDownload = page.waitForEvent('download');
      await page.getByTitle('Exportar Vetor SVG', { exact: true }).click();
      const exported = await readFile(await (await svgDownload).path(), 'utf8');
      const rootColor = await page.evaluate(() =>
        getComputedStyle(document.documentElement).getPropertyValue('--diagram-root-start').trim());
      assert.ok(rootColor && exported.includes(`stop-color="${rootColor}"`), 'SVG embeds the themed gradient');
      assert.doesNotMatch(exported, /var\(--diagram-/, 'SVG colors are independent of the app stylesheet');
      await page.getByTitle('Tela Cheia', { exact: true }).click(); await paint(page);
      await page.screenshot({ path: path.join(artifacts, mode === 'Árvore' ? 'tree-desktop-fullscreen.png' : 'map-desktop-fullscreen.png') });
      await page.keyboard.press('Escape');
      await page.getByRole('dialog', { name: 'Mapa mental em tela cheia' }).waitFor({ state: 'hidden' });
      await paint(page);
      assert.equal(await page.getByTitle('Tela Cheia', { exact: true }).evaluate(node => document.activeElement === node), true, 'fullscreen exit restores keyboard focus');
      if (mode === 'Radial 360°') {
        const count = await viewport.locator('[data-node-id]').count();
        await page.getByRole('button', { name: 'Recolher Primeiro tema', exact: true }).focus();
        await page.keyboard.press('Enter');
        assert.ok(await viewport.locator('[data-node-id]').count() < count);
        await page.getByRole('button', { name: 'Expandir Primeiro tema', exact: true }).click();
        assert.equal(await viewport.locator('[data-node-id]').count(), count);
      }
      console.log('PASS:', mode, 'mouse wheel anchor, drag, keyboard, buttons, PNG and fullscreen on desktop');
    }
  });
})().catch(error => { console.error(error); process.exitCode = 1; });
