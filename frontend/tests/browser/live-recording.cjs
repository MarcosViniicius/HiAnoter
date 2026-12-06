const assert = require('node:assert/strict');
const path = require('node:path');
const { runCase: fixtureRunCase, openRecordingStudio, chooseOption } = require('./fixture.cjs');
const runCase = (options, test) => process.argv.includes('--recovery-only') && !options.allowReload ? Promise.resolve() : fixtureRunCase(options, test);
const { artifacts } = require('./runtime.cjs');

async function pollPage(page, predicate) {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    if (await page.evaluate(predicate)) return;
    await page.waitForTimeout(100);
  }
  throw new Error('Browser condition did not become true within 10 seconds');
}

const setup = (mode = 'normal') => async context => context.addInitScript(mode => {
  const Recorder = window.MediaRecorder, getUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  window.capturedChunks = []; window.capturedRecorders = []; window.microphoneRequests = 0;
  const append = FormData.prototype.append;
  FormData.prototype.append = function(...args) {
    if (args[1] instanceof File && args[1].type.startsWith('audio/')) window.uploadedAudio = args[1];
    return append.apply(this, args);
  };
  window.MediaRecorder = new Proxy(Recorder, { construct(Target, args) {
    const recorder = new Target(...args); window.capturedRecorders.push(recorder);
    recorder.addEventListener('dataavailable', event => { if (event.data.size) window.capturedChunks.push(event.data); });
    if (mode === 'empty-first' && window.capturedRecorders.length === 1) recorder.addEventListener('dataavailable', event => event.stopImmediatePropagation());
    return recorder;
  } });
  navigator.permissions.query = () => new Promise(() => {});
  navigator.mediaDevices.getUserMedia = async constraints => {
    window.microphoneRequests++;
    if (window.microphoneRequests === 1 && mode === 'denied') throw new DOMException('Denied', 'NotAllowedError');
    if (window.microphoneRequests === 1 && ['pending', 'timeout'].includes(mode)) return new Promise(resolve => { window.resolveOldMicrophone = async () => { const stream = await getUserMedia(constraints); window.oldStream = stream; resolve(stream); }; });
    return getUserMedia(constraints);
  };
  const setTimeout = window.setTimeout.bind(window);
  window.setTimeout = (callback, delay, ...args) => {
    if (delay === 30000) window.expireMicrophoneRequest = () => callback(...args);
    return setTimeout(callback, delay, ...args);
  };
}, mode);

async function openStudio(page) {
  await openRecordingStudio(page);
  return page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: 'Estúdio de Gravação ao Vivo', exact: true }) });
}
async function start(page, studio, mobile) {
  const button = studio.getByRole('button', { name: 'Iniciar Gravação Agora', exact: true });
  if (mobile) await button.tap(); else await button.click();
  await page.getByRole('heading', { name: 'Gravando Áudio ao Vivo', exact: true }).waitFor();
}
async function verifyAudio(page) {
  const duration = await page.evaluate(async () => {
    const blob = new Blob(window.capturedChunks, { type: window.capturedRecorders[0].mimeType });
    const context = new AudioContext();
    try { const decoded = await context.decodeAudioData(await blob.arrayBuffer()); return decoded.duration; }
    finally { await context.close(); }
  });
  assert.ok(duration > .1, 'captured audio must be decodable and contain recorded samples');
}

(async () => {
  for (const mobile of [false, true]) await runCase({ mobile, sponsoredAvailable: true, configure: setup() }, async ({ page, calls, records }) => {
    let studio = await openStudio(page);
    await chooseOption(studio.getByLabel('Motor de transcrição', { exact: true }), 'local');
    await chooseOption(studio.getByLabel('IA para resumos e mapas', { exact: true }), 'hianoter');
    await start(page, studio, mobile);
    await page.waitForFunction(() => window.capturedChunks.length > 0);
    await page.getByRole('button', { name: 'Pausar Gravação', exact: true }).click();
    await page.getByRole('heading', { name: 'Gravação Pausada', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Retomar Gravação', exact: true }).click();
    await page.getByRole('heading', { name: 'Gravando Áudio ao Vivo', exact: true }).waitFor();
    await page.getByTitle('Minimizar para barra flutuante (gravação continua)', { exact: true }).click();
    const controls = page.getByRole('complementary', { name: 'Controles de gravação contínua', exact: true });
    await controls.waitFor(); await controls.getByTitle('Pausar gravação', { exact: true }).click();
    await controls.getByTitle('Retomar gravação', { exact: true }).click();
    if (mobile) {
      await page.setViewportSize({ width: 320, height: 740 });
      assert.ok(await controls.evaluate(element => [...element.querySelectorAll('button')].every(button => { const box = button.getBoundingClientRect(); return box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight && box.width >= 44 && box.height >= 44; })), 'mobile controls must remain inside even a narrow viewport and offer 44px touch targets');
      await page.screenshot({ path: path.join(artifacts, 'recording-mobile-controls.png'), animations: 'disabled' });
      await page.setViewportSize({ width: 390, height: 844 });
    }
    await controls.getByTitle('Expandir Estúdio Completo', { exact: true }).click();
    await page.getByRole('button', { name: 'Salvar como Rascunho', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('[role="dialog"][aria-labelledby="studio-title"]') === null);
    assert.equal(records.length, 1); assert.equal(records[0].status, 'DRAFT');
    assert.equal(records[0].transcription_provider, 'local');
    assert.equal(records[0].llm_provider, 'hianoter'); assert.equal(calls.filter(call => call.path.endsWith('/process')).length, 0);
    assert.equal(await page.evaluate(() => window.microphoneRequests), 1); await verifyAudio(page);
    studio = await openStudio(page); await start(page, studio, mobile);
    await page.waitForFunction(() => window.capturedRecorders.length === 2);
    await page.screenshot({ path: path.join(artifacts, 'recording-' + (mobile ? 'mobile' : 'desktop') + '.png'), animations: 'disabled' });
    console.log('PASS: real microphone capture, pause/resume, minimize, draft upload and new session on ' + (mobile ? 'mobile' : 'desktop'));
  });

  for (const mode of ['denied', 'timeout', 'pending']) await runCase({ mobile: true, configure: setup(mode) }, async ({ page }) => {
    let studio = await openStudio(page);
    await studio.getByRole('button', { name: 'Iniciar Gravação Agora', exact: true }).tap();
    if (mode === 'pending') {
      await page.getByRole('heading', { name: 'Inicializando Microfone…', exact: true }).waitFor();
      await page.getByRole('button', { name: 'Cancelar', exact: true }).last().click();
      studio = await openStudio(page);
    } else {
      if (mode === 'timeout') await page.evaluate(() => window.expireMicrophoneRequest());
      await studio.getByRole('alert').filter({ hasText: mode === 'denied' ? 'Acesso ao microfone negado' : 'demorou demais' }).waitFor();
    }
    await start(page, studio, true);
    if (mode !== 'denied') {
      await page.evaluate(() => window.resolveOldMicrophone());
      await page.waitForFunction(() => window.oldStream.getTracks().every(track => track.readyState === 'ended'));
    }
    assert.equal(await page.evaluate(() => window.capturedRecorders.length), 1);
    console.log('PASS: microphone ' + mode + ' recovers on mobile without page reload or leaked late microphone');
  });

  await runCase({ mobile: true, configure: setup() }, async ({ page, calls }) => {
    const studio = await openStudio(page); await start(page, studio, true);
    await page.waitForFunction(() => window.capturedChunks.length > 0);
    await page.evaluate(() => window.capturedRecorders[0].stop());
    await page.getByText('Áudio gravado', { exact: true }).waitFor();
    assert.equal(calls.filter(call => call.path === '/api/recordings/upload').length, 0);
    await verifyAudio(page);
    const previousChunks = await page.evaluate(() => window.capturedChunks.length);
    await page.getByRole('button', { name: 'Retomar gravação', exact: true }).click();
    await page.waitForFunction(() => window.capturedRecorders.length === 2 && window.capturedRecorders[1].state === 'recording');
    await page.waitForFunction((count) => window.capturedChunks.length > count, previousChunks);
    await page.getByRole('button', { name: 'Finalizar e Processar', exact: true }).click();
    await page.getByText('Concluído sem recarregar.', { exact: true }).waitFor();
    assert.equal(calls.filter(call => call.path === '/api/recordings/upload').length, 1);
    assert.match(calls.find(call => call.path === '/api/recordings/upload').body, /name="audio_parts"/);
    console.log('PASS: unexpected capture stop can resume and sends both recorded parts in one session');
  });

  await runCase({ mobile: true, configure: setup(), notifications: true }, async ({ page, calls }) => {
    const studio = await openStudio(page); await start(page, studio, true);
    await pollPage(page, async () => {
      const registration = await navigator.serviceWorker.getRegistration();
      return registration && (await registration.getNotifications()).some(notification => notification.title.includes('Gravação no navegador'));
    });
    const command = action => page.evaluate(async action => {
      const registration = await navigator.serviceWorker.getRegistration();
      const notification = (await registration.getNotifications())[0];
      navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'hianoter-recording-command', sessionId: notification.data.sessionId, action } }));
    }, action);
    await command('pause'); await page.getByRole('heading', { name: 'Gravação Pausada', exact: true }).waitFor();
    await command('resume'); await page.getByRole('heading', { name: 'Gravando Áudio ao Vivo', exact: true }).waitFor();
    await page.waitForFunction(() => window.capturedChunks.length > 0);
    await command('stop'); await page.getByText('Áudio gravado', { exact: true }).waitFor();
    await pollPage(page, async () => (await (await navigator.serviceWorker.getRegistration()).getNotifications()).some(notification => notification.title.includes('Áudio gravado')));
    await verifyAudio(page); assert.equal(calls.filter(call => call.path === '/api/recordings/upload').length, 0);
    await page.getByRole('button', { name: 'Salvar como Rascunho', exact: true }).click();
    await pollPage(page, async () => (await (await navigator.serviceWorker.getRegistration()).getNotifications()).length === 0);
    console.log('PASS: real web worker registration and recording notifications follow pause/resume/stop and close after saving');
  });

  await runCase({ mobile: true, configure: setup(), allowReload: true }, async ({ page, calls }) => {
    page.on('console', message => { if (message.type() === 'warning' || message.type() === 'error') console.log('Recovery browser:', message.text()); });
    const studio = await openStudio(page); await start(page, studio, true);
    await pollPage(page, async () => {
      const db = await new Promise((resolve, reject) => { const request = indexedDB.open('hianoter-recording-backup', 1); request.onsuccess = () => resolve(request.result); request.onerror = reject; });
      try { return await new Promise(resolve => { const request = db.transaction('chunks').objectStore('chunks').count(); request.onsuccess = () => resolve(request.result >= 2); }); }
      finally { db.close(); }
    });
    await page.reload();
    try { await page.getByText('Áudio gravado', { exact: true }).waitFor(); }
    catch (error) {
      console.log('Recovery diagnostics:', await page.evaluate(async () => {
        const db = await new Promise(resolve => { const request = indexedDB.open('hianoter-recording-backup', 1); request.onsuccess = () => resolve(request.result); });
        const sessions = await new Promise(resolve => { const request = db.transaction('sessions').objectStore('sessions').getAll(); request.onsuccess = () => resolve(request.result); });
        const chunks = await new Promise(resolve => { const request = db.transaction('chunks').objectStore('chunks').getAll(); request.onsuccess = () => resolve(request.result.map(chunk => ({ sessionId: chunk.sessionId, index: chunk.index, size: chunk.blob?.size, type: chunk.blob?.type }))); });
        db.close(); return { owner: sessionStorage.getItem('hianoter_recording_tab'), sessions, chunks, locks: await navigator.locks.query(), text: document.body.innerText.slice(0, 700) };
      }));
      throw error;
    }
    await page.getByRole('alert').filter({ hasText: 'Recuperamos o áudio salvo neste navegador' }).waitFor();
    assert.equal(await page.evaluate(() => window.capturedRecorders.length), 0, 'recovery must not silently reopen the microphone');
    assert.equal(calls.filter(call => call.path === '/api/recordings/upload').length, 0);
    await page.getByRole('button', { name: 'Salvar como Rascunho', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('[aria-labelledby="studio-title"]') === null);
    assert.equal(calls.filter(call => call.path === '/api/recordings/upload').length, 1);
    assert.ok(await page.evaluate(async () => {
      const context = new AudioContext();
      try { return (await context.decodeAudioData(await window.uploadedAudio.arrayBuffer())).duration >= 1; }
      finally { await context.close(); }
    }), 'the recovered file actually submitted for upload must remain decodable');
    const remaining = await page.evaluate(async () => {
      const db = await new Promise(resolve => { const request = indexedDB.open('hianoter-recording-backup', 1); request.onsuccess = () => resolve(request.result); });
      try { return await new Promise(resolve => { const request = db.transaction('chunks').objectStore('chunks').count(); request.onsuccess = () => resolve(request.result); }); }
      finally { db.close(); }
    });
    assert.equal(remaining, 0, 'successful upload must remove local audio backup');
    console.log('PASS: real IndexedDB recovery preserves microphone chunks after reload and cleans them only after saving');
  });

  await runCase({ mobile: true, configure: setup(), allowReload: true }, async ({ page, calls, records }) => {
    const studio = await openStudio(page); await start(page, studio, true);
    const active = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: 'Gravando Áudio ao Vivo', exact: true }) });
    await active.getByPlaceholder('Pontos importantes ou decisões…').fill('Anotação que deve sobreviver');
    await active.getByRole('button', { name: 'Anotar', exact: true }).click();
    await active.getByRole('button', { name: 'Documentos (0)', exact: true }).click();
    await active.locator('input[type="file"]').setInputFiles({ name: 'slide.pdf', mimeType: 'application/pdf', buffer: Buffer.from('test slide') });
    await active.getByText('slide.pdf', { exact: false }).first().waitFor();
    await pollPage(page, async () => {
      const db = await new Promise((resolve, reject) => { const request = indexedDB.open('hianoter-live-session', 1); request.onsuccess = () => resolve(request.result); request.onerror = reject; });
      try {
        const draft = await new Promise(resolve => { const request = db.transaction('drafts').objectStore('drafts').get('active'); request.onsuccess = () => resolve(request.result); });
        return Boolean(draft) && draft.documents?.length === 1 && draft.notes?.length === 1;
      } finally { db.close(); }
    });
    await pollPage(page, async () => {
      const db = await new Promise((resolve, reject) => { const request = indexedDB.open('hianoter-recording-backup', 1); request.onsuccess = () => resolve(request.result); request.onerror = reject; });
      try { return await new Promise(resolve => { const request = db.transaction('chunks').objectStore('chunks').count(); request.onsuccess = () => resolve(request.result >= 2); }); }
      finally { db.close(); }
    });
    await page.reload();
    await page.getByText('Áudio gravado', { exact: true }).waitFor();
    await page.getByText('1 documento(s) · 1 anotação(ões)', { exact: true }).waitFor();
    assert.equal(calls.filter(call => call.path === '/api/recordings/upload').length, 0);
    await page.getByRole('button', { name: 'Documentos (1)', exact: true }).click();
    await page.getByText('slide.pdf', { exact: false }).first().waitFor();
    await page.getByRole('button', { name: 'Salvar como Rascunho', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('[aria-labelledby="studio-title"]') === null);
    assert.equal(calls.filter(call => call.path.endsWith('/documents/upload')).length, 1);
    assert.equal(calls.filter(call => call.path.endsWith('/documents/note')).length, 1);
    assert.equal(records[0].documents_count, 2);
    const leftover = await page.evaluate(async () => {
      const db = await new Promise(resolve => { const request = indexedDB.open('hianoter-live-session', 1); request.onsuccess = () => resolve(request.result); });
      try { return await new Promise(resolve => { const request = db.transaction('drafts').objectStore('drafts').count(); request.onsuccess = () => resolve(request.result); }); }
      finally { db.close(); }
    });
    assert.equal(leftover, 0, 'confirmed upload must clear the live session draft');
    console.log('PASS: attachments and timestamped notes survive a reload during recording and reach the saved draft');
  });

  await runCase({ mobile: true, configure: setup() }, async ({ page }) => {
    const studio = await openStudio(page); await start(page, studio, true);
    await page.evaluate(() => window.capturedRecorders[0].stream.getAudioTracks()[0].dispatchEvent(new Event('mute')));
    await page.getByRole('heading', { name: 'Gravação Pausada', exact: true }).waitFor();
    await page.getByRole('alert').filter({ hasText: 'O navegador suspendeu o microfone' }).waitFor();
    await page.getByRole('button', { name: 'Retomar Gravação', exact: true }).click();
    await page.getByRole('heading', { name: 'Gravando Áudio ao Vivo', exact: true }).waitFor();
    console.log('PASS: browser microphone suspension pauses safely and can resume without reload');
  });

  await runCase({ mobile: true, configure: async context => {
    await setup()(context);
    await context.addInitScript(() => { indexedDB.open = () => { throw new DOMException('Storage disabled', 'SecurityError'); }; });
  } }, async ({ page, calls }) => {
    const studio = await openStudio(page); await start(page, studio, true);
    await page.waitForFunction(() => window.capturedChunks.length > 0);
    await page.getByTitle('Minimizar para barra flutuante (gravação continua)', { exact: true }).click();
    await page.getByRole('complementary', { name: 'Controles de gravação contínua', exact: true }).getByRole('button', { name: 'Finalizar', exact: true }).click();
    await page.getByText('Áudio gravado', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.capturedRecorders[0].state), 'inactive', 'Finalize must actually stop the microphone');
    assert.equal(calls.filter(call => call.path === '/api/recordings/upload').length, 0);
    await page.getByRole('button', { name: 'Salvar como Rascunho', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('[aria-labelledby="studio-title"]') === null);
    assert.equal(calls.filter(call => call.path === '/api/recordings/upload').length, 1);
    console.log('PASS: storage-disabled browsers can record and save, and the floating Finalize button actually stops capture');
  });

  await runCase({ mobile: true, configure: setup('empty-first') }, async ({ page, calls }) => {
    let studio = await openStudio(page); await start(page, studio, true);
    await page.getByRole('button', { name: 'Salvar como Rascunho', exact: true }).click();
    const captureError = page.locator('[aria-labelledby="studio-title"]').getByRole('alert').filter({ hasText: 'Nenhum áudio foi capturado' });
    await captureError.waitFor(); assert.equal(calls.filter(call => call.path === '/api/recordings/upload').length, 0);
    studio = page.getByRole('dialog', { name: 'Estúdio de Gravação ao Vivo', exact: true });
    await start(page, studio, true); assert.equal(await captureError.count(), 0);
    await page.waitForFunction(() => window.capturedChunks.length > 1);
    await page.getByRole('button', { name: 'Salvar como Rascunho', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('[aria-labelledby="studio-title"]') === null);
    assert.equal(calls.filter(call => call.path === '/api/recordings/upload').length, 1);
    console.log('PASS: empty capture explains the failure and a new recording clears stale errors without reload');
  });
})().catch(error => { console.error(error); process.exitCode = 1; });
