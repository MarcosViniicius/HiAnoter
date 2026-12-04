const assert = require('node:assert/strict');
const { runCase, openImport } = require('./fixture.cjs');

const checkbox = dialog => dialog.getByRole('checkbox', { name: /^Melhorar compreensão do áudio/ });

(async () => {
  await runCase({ mobile: true, audioProcessingStages: true }, async ({ page, calls, records, advanceProcessing }) => {
    const dialog = await openImport(page);
    assert.equal(await checkbox(dialog).isChecked(), false);
    await checkbox(dialog).check();
    await dialog.getByRole('button', { name: 'Iniciar Transcrição', exact: true }).click();
    await page.waitForURL('**/#/recording/**');
    for (const stage of ['Analisando áudio', 'Aplicando ajustes', 'Validando áudio']) {
      advanceProcessing();
      await page.getByText(stage, { exact: true }).waitFor();
    }
    advanceProcessing();
    await page.getByText('Concluído sem recarregar.', { exact: true }).waitFor();
    const uploads = calls.filter(call => call.path.endsWith('/upload') && call.path === '/api/recordings/upload');
    assert.equal(uploads.length, 1);
    assert.equal(uploads[0].query.audio_preprocessing, 'true');
    assert.equal(records[0].audio_preprocessing, true);
    assert.equal(records[0].audio_preprocessing_stage, null);
  });

  await runCase({ audioProcessingAvailable: false }, async ({ page, calls }) => {
    const dialog = await openImport(page);
    await dialog.getByText(/A análise não está disponível/).waitFor();
    assert.ok(await checkbox(dialog).isDisabled());
    await dialog.getByRole('button', { name: 'Iniciar Transcrição', exact: true }).click();
    await page.getByText('Concluído sem recarregar.', { exact: true }).waitFor();
    assert.equal(calls.find(call => call.path === '/api/recordings/upload').query.audio_preprocessing, undefined);
  });
  console.log('PASS: optional audio preparation, progressive stages, and unavailable-server fallback');

  await runCase({
    mobile: true,
    notifications: true,
    configure: context => context.addInitScript(() => Object.defineProperty(document, 'hidden', { get: () => true })),
  }, async ({ page, records }) => {
    const dialog = await openImport(page);
    await dialog.getByRole('button', { name: 'Iniciar Transcrição', exact: true }).click();
    await page.getByText('Concluído sem recarregar.', { exact: true }).waitFor();
    await page.waitForFunction(async recordingId => {
      const registration = await navigator.serviceWorker.getRegistration();
      const notes = await registration?.getNotifications({ tag: 'hianoter-transcription-' + recordingId });
      return notes?.some(note => note.title === 'Transcrição concluída');
    }, records[0].id);
    console.log('PASS: mobile browser receives a transcription result with its tab in the background');
  });
})().catch(error => { console.error(error); process.exitCode = 1; });
