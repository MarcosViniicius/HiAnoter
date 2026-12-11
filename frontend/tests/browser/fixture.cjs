const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium, launchOptions } = require('./runtime.cjs');
const root = path.resolve(__dirname, '../../dist');
const detail = (id, title) => ({
  id, title, status: 'DRAFT', original_filename: title + '.wav', duration_seconds: 0, progress_pct: 0,
  retry_count: 0, created_at: '2026-11-17T12:00:00Z', execution_mode: 'DEFERRED', summary_style: 'ABSTRACT',
  documents: [], documents_count: 0, transcription_versions: [], summary_versions: [], raw_transcript: null,
  transcript_segments: null, summary_markdown: null, error_message: null, summary_error_message: null,
  notion_export_status: 'NOT_EXPORTED', transcription_provider: 'local', whisper_model: 'tiny',
});

async function runCase(options, test) {
  const calls = [], records = options.recordings || [], streams = new Set(), errors = [];
  const pendingProcessingSteps = [];
  const failures = new Map(Object.entries(options.failures || {}));
  const settings = [
    ['llm_provider', 'openrouter'], ['transcription_provider', options.cloud ? 'openrouter' : 'local'], ['whisper_model', 'tiny'], ['whisper_language', 'en'], ['theme', 'light'],
    ['default_transcription_provider', ''], ['default_llm_provider', ''],
    ['freellmapi_mode', 'embedded'], ['freellmapi_base_url', 'http://localhost:3001/v1'], ['freellmapi_model', 'auto'], ['freellmapi_api_key', ''],
    ['openai_llm_model', ''], ['gemini_llm_model', ''], ['custom_llm_model', ''],
    ['openai_llm_base_url', ''], ['gemini_llm_base_url', ''], ['custom_llm_base_url', ''],
    ['gemini_api_key', ''], ['custom_llm_api_key', ''],
    ['llm_model', 'saved-model'], ['llm_base_url', ''], ['llm_api_key', ''], ['openrouter_api_key', ''], ['openai_api_key', ''], ['groq_api_key', ''],
    ['openrouter_whisper_model', 'openai/whisper-large-v3-turbo'], ['openai_transcription_model', 'gpt-transcribe'], ['groq_transcription_model', 'whisper-large-v3-turbo'],
    ['custom_transcription_model', ''], ['custom_transcription_base_url', ''],
  ].map(([key, value]) => ({ key, value, group: 'Teste', label: key, type: key.endsWith('_api_key') ? 'secret' : 'str', secret: key.endsWith('_api_key'), set: !key.endsWith('_api_key') || Boolean(value), requires_restart: false, help: '' }));
  for (const [key, label, help] of options.fieldHelp ?? []) {
    settings.push({ key, label, help, value: '', group: 'Teste', type: 'str', secret: false, set: true, requires_restart: false });
  }
  if (options.cloud) settings.find(item => item.key === 'openrouter_api_key').set = true;
  const storedModels = [...(options.storage?.models ?? [])];
  if (options.storage) settings.push({ key: 'auto_compact_days', value: 0, group: 'Armazenamento', label: 'Compactação automática', type: 'int', set: true });
  const json = (res, data, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const body = await new Promise(resolve => { const pieces = []; req.on('data', part => pieces.push(part)); req.on('end', () => resolve(Buffer.concat(pieces).toString())); });
    const call = { method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), body, token: req.headers['x-auth-token'], modelKey: req.headers['x-llm-api-key'], modelBase: req.headers['x-llm-base-url'] };
    calls.push(call);
    if (options.library && url.pathname.startsWith('/api/library/')) {
      return options.library({ call, res, json, records });
    }
    if (url.pathname === '/api/auth/status') return json(res, { enabled: Boolean(options.expireUpload), password_set: false, static_token_set: Boolean(options.expireUpload) });
    if (url.pathname === '/api/health') return json(res, { status: 'ok', version: 'test', device: { engine: 'faster-whisper', device: 'cpu', compute_type: 'int8' }, whisper_model: 'tiny', max_upload_mb: 300, ffmpeg_available: true, audio_preprocessing_available: options.audioProcessingAvailable ?? true });
    if (url.pathname === '/api/settings/test' && options.diagnostics) return options.diagnostics({ call, res, json });
    if (options.storage && url.pathname === '/api/storage/audio-formats') return json(res, options.storage.formats);
    if (options.storage && url.pathname === '/api/storage/usage') {
      return json(res, { data_dir: 'test-data', audio_format: options.storage.formats.storage_formats[0], keep_original_upload: true,
        total_bytes: 1000, categories: [], ...options.storage.formats });
    }
    if (options.storage && url.pathname === '/api/storage/models') return json(res, { models: storedModels });
    if (options.storage && req.method === 'DELETE' && url.pathname.startsWith('/api/storage/models/')) {
      const key = decodeURIComponent(url.pathname.split('/').at(-1));
      const index = storedModels.findIndex(model => model.key === key && !model.in_use);
      if (index === -1) return json(res, { detail: 'Modelo indisponível' }, 409);
      const [model] = storedModels.splice(index, 1);
      return json(res, { key, freed_bytes: model.bytes });
    }
    if (url.pathname === '/api/settings') {
      if (req.method === 'PATCH') {
        for (const [key, value] of Object.entries(JSON.parse(body).values)) {
          const item = settings.find(item => item.key === key);
          const secret = key.endsWith('_key');
          if (item) {
            item.value = secret ? '' : value;
            item.set = !secret || Boolean(value);
          } else settings.push({ key, value: secret ? '' : value, type: 'str', secret, set: true });
        }
        return json(res, { ok: true, updated: [], requires_restart: [], notice: '' });
      }
      return json(res, { settings, configured_providers: { openrouter: true }, keys_status: Object.fromEntries(settings.filter(item => item.secret).map(item => [item.key, { configured: item.set }])), sponsored_available: Boolean(options.sponsoredAvailable) });
    }
    if (url.pathname === '/api/settings/models') {
      const provider = url.searchParams.get('provider') || 'openrouter';
      const models = url.searchParams.get('purpose') === 'transcription' ? (provider === 'openrouter'
        ? [{ id: 'openai/whisper-large-v3-turbo', name: 'Whisper Turbo' }, { id: 'vendor/stt-extra', name: 'Outro modelo de áudio' }]
        : provider === 'groq' ? [{ id: 'whisper-large-v3', name: 'Whisper v3 Groq' }, { id: 'whisper-large-v3-turbo', name: 'Whisper Turbo Groq' }]
        : provider === 'openai' ? [{ id: 'gpt-transcribe', name: 'OpenAI Transcribe' }]
        : [{ id: 'custom-asr', name: 'ASR personalizado' }]) : [];
      setTimeout(() => json(res, { models, source: 'live', error: null, cached_at: Date.now() / 1000 }), provider === 'openrouter' ? 800 : 30);
      return;
    }
    if (url.pathname === '/api/recordings/events/stream') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' }); res.write(': connected\n\n'); streams.add(res); res.on('close', () => streams.delete(res)); return;
    }
    if (url.pathname === '/api/recordings/upload') {
      if (options.expireUpload && call.token !== 'test-renewed-token') return json(res, { detail: 'Sessão expirada no envio' }, 401);
      const offlineId = url.searchParams.get('offline_id');
      const prior = offlineId && records.find(record => record.id === offlineId);
      if (prior) return json(res, prior, 201);
      const rec = detail(offlineId || 'saved-' + (records.length + 1), url.searchParams.get('title') || 'Áudio importado');
      rec.audio_preprocessing = url.searchParams.get('audio_preprocessing') === 'true';
      rec.language = url.searchParams.get('language');
      rec.transcription_provider = url.searchParams.get('transcription_provider') || rec.transcription_provider;
      rec.llm_provider = url.searchParams.get('llm_provider');
      records.unshift(rec); return json(res, rec, 201);
    }
    if (url.pathname === '/api/recordings') {
      const offset = Number(url.searchParams.get('offset')) || 0;
      const limit = Number(url.searchParams.get('limit')) || 200;
      const status = url.searchParams.get('status_filter');
      const active = url.searchParams.get('active_only') === 'true';
      const materials = url.searchParams.get('materials_only') === 'true';
      const q = url.searchParams.get('q')?.toLowerCase();
      const filtered = records.filter(record => (!status || record.status === status) &&
        (!active || ['QUEUED', 'TRANSCRIBING', 'SUMMARIZING'].includes(record.status)) &&
        (!materials || record.execution_mode === 'MATERIALS') &&
        (!q || [record.title, record.raw_transcript, record.summary_markdown, record.original_filename]
          .some(value => value?.toLowerCase().includes(q))));
      return json(res, filtered.slice(offset, offset + limit)
        .map(({ documents, raw_transcript, transcript_segments, ...metadata }) => metadata));
    }
    const match = url.pathname.match(/^\/api\/recordings\/([^/]+)(?:\/(.*))?$/);
    if (match) {
      const rec = records.find(record => record.id === match[1]), action = match[2];
      if (!rec) return json(res, { detail: 'Gravação inexistente' }, 404);
      const payload = req.headers['content-type']?.includes('application/json') && body ? JSON.parse(body) : {};
      const filename = body.match(/filename="([^"]+)"/)?.[1] || payload.filename;
      const failureKey = action === 'documents/upload' ? filename : action === 'documents/note' ? payload.doc_type : action;
      if ((failures.get(failureKey) || 0) > 0) {
        failures.set(failureKey, failures.get(failureKey) - 1);
        return json(res, { detail: 'Falha simulada: ' + failureKey }, 500);
      }
      if (action === 'documents/upload' || action === 'documents/note') {
        const doc = { id: 'doc-' + (rec.documents.length + 1), recording_id: rec.id, filename, doc_type: payload.doc_type || 'pdf', content_text: payload.content_text || 'Documento', token_count: 2, pages_count: 1, created_at: new Date().toISOString() };
        rec.documents.push(doc); rec.documents_count = rec.documents.length; return json(res, doc, 201);
      }
      if (action === 'process' || action === 'retry' || action === 'transcribe') {
        Object.assign(rec, payload, { status: 'QUEUED', error_message: null }); json(res, rec);
        const stages = options.audioProcessingStages && rec.audio_preprocessing ? ['analyzing', 'enhancing', 'validating'] : [];
        for (const [index, stage] of stages.entries()) {
          pendingProcessingSteps.push(() => {
            Object.assign(rec, { status: 'TRANSCRIBING', audio_preprocessing_stage: stage, progress_pct: 5 + index * 8 });
            for (const stream of streams) stream.write(`event: progress\ndata: ${JSON.stringify(rec)}\n\n`);
          });
        }
        const complete = () => {
          Object.assign(rec, { status: 'COMPLETED', audio_preprocessing_stage: null, progress_pct: 100, raw_transcript: 'Concluído sem recarregar.', transcript_segments: [{ start: 0, end: 2, text: 'Concluído sem recarregar.' }] });
          for (const stream of streams) stream.write(`event: done\ndata: ${JSON.stringify({ id: rec.id, status: rec.status })}\n\n`);
        };
        if (stages.length) pendingProcessingSteps.push(complete);
        else setTimeout(complete, 100);
        return;
      }
      if (action === 'summarize' || action === 'mindmap') return json(res, rec);
      if (action === 'export-notion') {
        Object.assign(rec, { notion_export_status: 'EXPORTED', notion_page_url: 'https://www.notion.so/test-page', notion_error_message: null });
        return json(res, rec);
      }
      if (action === 'documents') return json(res, rec.documents);
      if (action?.endsWith('/original') && options.exportImage) {
        res.writeHead(200, { 'Content-Type': 'image/png' }); res.end(options.exportImage); return;
      }
      if (action === 'history') return json(res, {
        transcriptions: rec.transcription_versions, summaries: rec.summary_versions,
        active_transcription_id: rec.active_transcription_id, active_summary_id: rec.active_summary_id,
      });
      if (action === 'audio/download' && options.storage) {
        const format = url.searchParams.get('format');
        const name = format === 'mp3' ? 'gravacao.mp3' : 'gravacao.wav';
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="${name}"` });
        res.end('mock audio');
        return;
      }
      if (action === 'audio') {
        if (options.audioData) {
          const total = options.audioData.length;
          const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
          const start = range ? Number(range[1]) : 0;
          const end = range && range[2] ? Math.min(Number(range[2]), total - 1) : total - 1;
          const headers = { 'Content-Type': 'audio/wav', 'Content-Length': end - start + 1, 'Accept-Ranges': 'bytes' };
          if (range) headers['Content-Range'] = `bytes ${start}-${end}/${total}`;
          res.writeHead(range ? 206 : 200, headers);
          res.end(options.audioData.subarray(start, end + 1));
        } else { res.writeHead(204); res.end(); }
        return;
      }
      if (!action) return json(res, rec);
    }
    if (url.pathname.startsWith('/api/')) return json(res, {});
    const file = path.resolve(root, '.' + url.pathname);
    const target = file.startsWith(root + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile() ? file : path.join(root, 'index.html');
    res.setHeader('Content-Type', ({ '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.woff2': 'font/woff2' })[path.extname(target)] || 'application/octet-stream');
    res.end(fs.readFileSync(target));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ ...launchOptions, args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
    const context = await browser.newContext({ viewport: options.mobile ? { width: 390, height: 844 } : { width: 1280, height: 900 }, isMobile: Boolean(options.mobile), hasTouch: Boolean(options.mobile), permissions: ['microphone', ...(options.notifications ? ['notifications'] : [])] });
    await context.addInitScript(showOnboarding => {
      if (!showOnboarding) localStorage.setItem('hinoter_onboarding_completed', 'true');
      localStorage.setItem('hinoter_tour_done', 'true');
      window.documentIdentity = Math.random();
    }, Boolean(options.showOnboarding));
    if (options.configure) await options.configure(context);
    const page = await context.newPage(); page.setDefaultTimeout(8000); page.on('pageerror', error => errors.push(error.message));
    await page.goto('http://127.0.0.1:' + server.address().port);
    const identity = await page.evaluate(() => window.documentIdentity);
    const advanceProcessing = () => {
      const step = pendingProcessingSteps.shift();
      if (!step) throw new Error('No simulated processing step queued');
      step();
    };
    await test({ page, calls, records, context, advanceProcessing });
    if (!options.allowReload) require('node:assert/strict').equal(await page.evaluate(() => window.documentIdentity), identity, 'flow must not reload the page');
    require('node:assert/strict').deepEqual(errors, [], 'unexpected browser errors');
  } finally {
    await browser?.close(); for (const res of streams) res.end(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
  }
}

async function openImport(page) {
  await page.locator('input[type="file"]').first().setInputFiles({ name: 'aula.wav', mimeType: 'audio/wav', buffer: Buffer.from('test audio') });
  const dialog = page.getByRole('dialog', { name: 'Importar e Configurar Transcrição', exact: true });
  await dialog.getByRole('button', { name: 'Iniciar Transcrição', exact: true }).waitFor();
  return dialog;
}
async function openMenu(page) {
  await page.getByRole('button', { name: 'Abrir menu', exact: true }).click();
  return page.getByRole('dialog', { name: 'Menu principal', exact: true });
}

async function openAppSettings(page) {
  const menu = await openMenu(page);
  await menu.getByRole('button', { name: 'Configurações', exact: true }).click();
}

async function openRecordingStudio(page) {
  const start = page.getByRole('button', { name: /^Nova sessão/ });
  if (!await start.isVisible()) {
    const menu = await openMenu(page);
    await menu.getByRole('button', { name: 'Início', exact: true }).click();
  }
  await start.click();
  await page.getByRole('dialog', { name: 'Nova sessão', exact: true })
    .getByRole('button', { name: /^Gravar Áudio ao Vivo/ }).click();
}

async function chooseOption(control, value) {
  await control.click();
  const listboxId = await control.getAttribute('aria-controls');
  const option = control.page().locator(`[id=${JSON.stringify(listboxId)}] [data-option-value=${JSON.stringify(value)}]`);
  await option.click();
}

module.exports = { runCase, openImport, openMenu, openAppSettings, openRecordingStudio, detail, chooseOption };
