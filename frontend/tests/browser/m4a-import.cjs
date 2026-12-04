const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { runCase, detail } = require('./fixture.cjs');
const { artifacts } = require('./runtime.cjs');
const audioPath = path.resolve(__dirname, '../fixtures/voice-note.m4a');

async function choose(page, name, file) {
  await page.getByRole('button', { name: /^Nova sessão/ }).click();
  const picker = page.getByRole('dialog', { name: 'Nova sessão', exact: true });
  await picker.waitFor();
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    picker.getByRole('button', { name, exact: typeof name === 'string' }).click(),
  ]);
  await chooser.setFiles(file);
  const dialog = page.getByRole('dialog', { name: 'Importar e Configurar Transcrição', exact: true });
  await dialog.waitFor();
  return { dialog, chooser };
}

(async () => {
  for (const mobile of [false, true]) await runCase({ mobile }, async ({ page }) => {
    let { dialog } = await choose(page, /^Importar Áudio \/ Vídeo/, audioPath);
    await dialog.getByRole('button', { name: 'Fechar', exact: true }).click();
    ({ dialog } = await choose(page, /^Importar Áudio \/ Vídeo/, audioPath));
    await dialog.getByRole('button', { name: 'Iniciar Transcrição', exact: true }).waitFor();
    console.log('PASS: the same M4A can be selected again after closing import on ' + (mobile ? 'mobile' : 'desktop'));
  });

  for (const mime of ['audio/mp4', 'audio/x-m4a', 'application/octet-stream', '']) await runCase({ mobile: true }, async ({ page, calls, records }) => {
    const filename = mime === '' ? 'Gravação do celular.M4A' : 'aula do celular.m4a';
    const { dialog, chooser } = await choose(page, 'Procurar em todos os arquivos', { name: filename, mimeType: mime, buffer: fs.readFileSync(audioPath) });
    assert.equal(await chooser.element().getAttribute('accept'), '*/*', 'fallback must allow files regardless of the Android provider MIME filter');
    await dialog.getByText(filename, { exact: true }).waitFor();
    await dialog.getByRole('button', { name: 'Iniciar Transcrição', exact: true }).click();
    await page.getByText('Concluído sem recarregar.', { exact: true }).waitFor();
    const uploads = calls.filter(call => call.path === '/api/recordings/upload');
    assert.equal(uploads.length, 1); assert.ok(uploads[0].body.includes('filename="' + filename + '"')); assert.equal(records.length, 1);
    console.log('PASS: mobile M4A fallback selection, import and processing for ' + (mime || 'missing MIME'));
  });

  await runCase({ mobile: true }, async ({ page }) => {
    const { dialog, chooser } = await choose(page, /^Importar Áudio \/ Vídeo/, audioPath);
    const accepted = (await chooser.element().getAttribute('accept')).split(',');
    assert.ok(accepted.includes('audio/*') && accepted.includes('audio/mp4') && accepted.includes('audio/x-m4a'), 'media picker must include MIME alternatives for Android file providers');
    await dialog.getByRole('button', { name: 'Fechar', exact: true }).click();
    await page.screenshot({ path: path.join(artifacts, 'm4a-import-mobile.png'), animations: 'disabled' });
    console.log('PASS: the mobile audio picker advertises audio MIME types and offers all-files selection');
  });

  const failed = { ...detail('cloud-retry', 'Áudio M4A salvo'), status: 'FAILED', original_filename: 'aula.m4a', transcription_provider: 'openrouter', whisper_model: 'openai/whisper-large-v3-turbo', error_message: 'Falha na transcricao (openrouter): peer closed connection without sending complete message body (incomplete chunked read)' };
  await runCase({ mobile: true, cloud: true, recordings: [failed] }, async ({ page, calls, records }) => {
    await page.evaluate(() => { window.location.hash = '/recording/cloud-retry'; });
    await page.getByText('A gravação não pôde ser processada', { exact: true }).waitFor();
    await page.getByRole('button', { name: 'Tentar novamente', exact: true }).click();
    await page.getByText('Concluído sem recarregar.', { exact: true }).waitFor();
    assert.equal(calls.filter(call => call.path === '/api/recordings/upload').length, 0);
    assert.equal(calls.filter(call => call.path === '/api/recordings/cloud-retry/retry').length, 1);
    assert.equal(records.length, 1); assert.equal(records[0].original_filename, 'aula.m4a');
    console.log('PASS: a failed OpenRouter M4A recording retries the saved audio without another import or page reload');
  });
})().catch(error => { console.error(error); process.exitCode = 1; });
