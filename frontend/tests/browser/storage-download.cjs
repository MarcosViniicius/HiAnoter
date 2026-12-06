const assert = require('node:assert/strict');
const { runCase, detail, chooseOption, openAppSettings } = require('./fixture.cjs');

const recording = { ...detail('stored-audio', 'Aula com áudio'), status: 'COMPLETED', duration_seconds: 20 };
const storage = {
  formats: { download_formats: ['original', 'stored', 'wav', 'mp3', 'flac', 'opus', 'm4a'], storage_formats: ['flac', 'opus', 'wav'] },
  models: [
    { key: 'whisper-cpp:small', bytes: 1000, in_use: true },
    { key: 'whisper-cpp:base', bytes: 2000, in_use: false },
  ],
};

runCase({ mobile: true, showOnboarding: true, storage, recordings: [recording] }, async ({ page, calls }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.getByRole('button', { name: 'Continuar', exact: true }).click();
  const auto = page.getByRole('checkbox', { name: 'Ativar compactação automática' });
  assert.equal(await auto.isChecked(), false);
  await auto.check();
  await page.getByRole('spinbutton', { name: 'Compactar a cada (dias)' }).fill('3');
  const saved = page.waitForResponse(response => response.url().endsWith('/api/settings') && response.request().method() === 'PATCH');
  await page.getByRole('button', { name: 'Salvar e começar' }).click();
  await saved;
  const startup = calls.filter(call => call.path === '/api/settings' && call.method === 'PATCH').at(-1);
  assert.equal(JSON.parse(startup.body).values.auto_compact_days, 3);

  await openAppSettings(page);
  await page.getByRole('button', { name: 'Avançado', exact: true }).click();
  assert.equal(await page.getByRole('spinbutton', { name: 'Compactar a cada (dias)' }).inputValue(), '3');
  const label = page.getByText('whisper-cpp:small', { exact: true });
  await label.waitFor();
  await page.getByText('Em uso', { exact: true }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Remover modelo whisper-cpp:small' }).count(), 0);
  await page.getByRole('button', { name: 'Remover modelo whisper-cpp:base' }).click();
  const confirm = page.getByRole('alertdialog', { name: 'Remover modelo local?' });
  await confirm.getByRole('button', { name: 'Remover modelo', exact: true }).click();
  await page.getByText('whisper-cpp:base', { exact: true }).waitFor({ state: 'hidden' });
  assert.ok(calls.some(call => call.method === 'DELETE' && decodeURIComponent(call.path).endsWith('/whisper-cpp:base')));

  await page.evaluate(() => { location.hash = '/recording/stored-audio'; });
  await page.getByRole('button', { name: 'Baixar gravação', exact: true }).click();
  const chooser = page.getByRole('dialog', { name: 'Baixar gravação', exact: true });
  for (const width of [320, 800, 1280]) {
    await page.setViewportSize({ width, height: 640 });
    const bounds = await chooser.boundingBox();
    assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= width);
  }
  await page.setViewportSize({ width: 320, height: 640 });
  const format = chooser.getByRole('combobox', { name: 'Formato do download' });
  await chooseOption(format, 'mp3');
  const ready = page.waitForEvent('download');
  await chooser.getByRole('link', { name: 'Baixar', exact: true }).click();
  const download = await ready;
  assert.equal(download.suggestedFilename(), 'gravacao.mp3');
  assert.equal(calls.find(call => call.path.endsWith('/audio/download')).query.format, 'mp3');
  console.log('PASS: storage onboarding opt-in, saved schedule, protected/removed models and MP3 download selection');
}).catch(error => { console.error(error); process.exitCode = 1; });
