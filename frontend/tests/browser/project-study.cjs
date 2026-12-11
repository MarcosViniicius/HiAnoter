const assert = require('node:assert/strict');
const { runCase, detail, chooseOption } = require('./fixture.cjs');

function testAudio(seconds) {
  const frames = 8000 * seconds;
  const wav = Buffer.alloc(44 + frames * 2);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24);
  wav.writeUInt32LE(16000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(frames * 2, 40);
  return wav;
}

const saved = detail('study', 'Divisão celular');
Object.assign(saved, {
  status: 'COMPLETED', duration_seconds: 60, summary_markdown: '## Mitose\n\nAs cromátides são separadas.',
  raw_transcript: 'Texto inicial', mindmap_json: JSON.stringify({ name: 'Original', subbranches: [{ name: 'Mitose' }] }),
  transcript_segments: Array.from({ length: 60 }, (_, index) => ({
    start: index, end: index + 1, text: `Trecho da sessão ${index} para verificar a posição da leitura.`,
  })),
  transcription_versions: [{
    id: 'transcript-history', version_number: 1, engine: 'openai', model_name: 'gpt-transcribe',
    duration_seconds: 60, raw_transcript: 'Conteúdo completo da transcrição antiga.', created_at: saved.created_at,
  }, {
    id: 'sponsored-transcript-history', version_number: 2, engine: 'hianoter', model_name: 'internal-audio-model',
    duration_seconds: 60, raw_transcript: 'Transcrição patrocinada.', created_at: saved.created_at,
  }],
  summary_versions: [{
    id: 'summary-history', version_number: 1, provider: 'openrouter',
    model_name: 'vendor/modelo-com-identificador-extenso-sem-espacos-para-validar-quebra-de-linha-em-celular',
    style: 'PLAIN_LANGUAGE', summary_markdown: '## Conteúdo completo do resumo antigo\n\nTexto em **negrito**.',
    created_at: saved.created_at,
  }, {
    id: 'sponsored-summary-history', version_number: 2, provider: 'hianoter', model_name: 'internal-summary-model',
    style: 'ABSTRACT', summary_markdown: '## Resumo patrocinado', created_at: saved.created_at,
  }],
});
const sponsoredProgress = {
  ...detail('sponsored-progress', 'Transcrição do HiAnoter em andamento'),
  status: 'TRANSCRIBING', transcription_provider: 'hianoter', whisper_model: 'internal-progress-model',
};
const projects = [], groups = [], cards = [];
function library({ call, res, json }) {
  const data = JSON.parse(call.body || '{}');
  if (call.path.endsWith('/groups')) {
    if (call.method === 'POST') groups.push({ id: 'group', created_at: new Date().toISOString(), ...data });
    return json(res, call.method === 'POST' ? groups.at(-1) : groups);
  }
  if (call.path.endsWith('/projects')) {
    if (call.method === 'POST') projects.push({ id: 'project', created_at: new Date().toISOString(), ...data });
    return json(res, call.method === 'POST' ? projects.at(-1) : projects);
  }
  if (call.path.endsWith('/sessions/study')) {
    for (const [key, value] of Object.entries(data)) {
      if (key === 'mindmap' || key === 'chart') {
        saved.visual_overrides ??= {};
        if (value === null) delete saved.visual_overrides[key];
        else saved.visual_overrides[key] = value;
      } else saved[key] = value;
    }
    return json(res, saved);
  }
  if (call.path.endsWith('/cards')) {
    if (call.method === 'POST') cards.push({ id: 'card', due_at: new Date().toISOString(), interval_days: 0, ...data });
    return json(res, call.method === 'POST' ? cards.at(-1) : cards);
  }
  if (call.path.endsWith('/cards/generate')) {
    assert.equal(data.llm_provider, 'openrouter');
    cards.push({ id: 'ai-card', front: 'O que a IA gerou?', back: 'Um flashcard.', due_at: new Date().toISOString(), interval_days: 0 });
    return json(res, cards);
  }
  if (call.path.endsWith('/review')) {
    Object.assign(cards[0], { due_at: new Date(Date.now() + 86400000).toISOString(), interval_days: 1 });
    return json(res, cards[0]);
  }
  return json(res, { detail: 'Filiação de teste ausente' }, 404);
}

runCase({ mobile: true, cloud: true, allowReload: true, recordings: [saved, sponsoredProgress], library, audioData: testAudio(60) }, async ({ page, calls }) => {
  await page.getByRole('button', { name: 'Abrir biblioteca' }).click();
  await page.getByRole('button', { name: 'Projetos', exact: true }).click();
  await page.getByLabel('Nome do projeto').fill('Biologia');
  await page.getByLabel('Criar grupo para este projeto').fill('Faculdade');
  await page.getByLabel('Glossário do projeto').fill('citocinese\ncromátide');
  await page.getByRole('button', { name: 'Salvar projeto' }).click();
  await page.getByText('Projeto salvo.').waitFor();
  assert.deepEqual(projects[0].glossary, ['citocinese', 'cromátide']);
  assert.equal(projects[0].group_id, groups[0].id);
  await page.getByRole('button', { name: 'Filtros', exact: true }).click();
  const filtered = page.waitForResponse((response) => new URL(response.url()).searchParams.get('group_id') === 'group');
  await chooseOption(page.getByRole('combobox', { name: 'Filtrar por grupo' }), 'group');
  await filtered;
  await page.getByRole('button', { name: /Divisão celular/ }).click();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const tablist = page.getByRole('tablist', { name: 'Seções da gravação' });
  const scrollLeft = page.getByRole('button', { name: 'Rolar abas para a esquerda' });
  const scrollRight = page.getByRole('button', { name: 'Rolar abas para a direita' });
  await tablist.waitFor();
  assert.equal(await scrollLeft.getAttribute('aria-disabled'), 'true');
  const tabsFullyVisible = id => tablist.evaluate((list, tabId) => {
    const target = list.querySelector(`[id="recording-tab-${tabId}"]`).getBoundingClientRect();
    const viewport = list.getBoundingClientRect();
    return target.left >= viewport.left - 1 && target.right <= viewport.right + 1;
  }, id);
  assert.equal(await tabsFullyVisible('estudo'), false);
  for (let step = 0; step < 7 && await scrollRight.getAttribute('aria-disabled') === 'false'; step++) {
    await scrollRight.click();
  }
  assert.equal(await tabsFullyVisible('estudo'), true, 'the forward control reveals the last tab');
  assert.equal(await scrollRight.getAttribute('aria-disabled'), 'true');
  const scrollAtEnd = await tablist.evaluate(list => list.scrollLeft);
  await scrollLeft.click();
  assert.ok(await tablist.evaluate((list, end) => list.scrollLeft < end, scrollAtEnd));
  await tablist.getByRole('tab', { name: 'Resumo' }).focus();
  await page.keyboard.press('End');
  assert.equal(await tabsFullyVisible('estudo'), true);
  assert.equal(await tablist.getByRole('tab', { name: 'Flashcards' }).getAttribute('aria-selected'), 'true');
  await page.keyboard.press('Home');
  assert.equal(await tabsFullyVisible('resumo'), true);
  assert.equal(await tablist.getByRole('tab', { name: 'Resumo' }).getAttribute('aria-selected'), 'true');
  await page.setViewportSize({ width: 1280, height: 844 });
  await scrollRight.waitFor({ state: 'hidden' });
  await page.setViewportSize({ width: 390, height: 844 });
  await scrollRight.waitFor();
  await page.getByRole('tab', { name: 'Documentos', exact: true }).click();
  await page.getByRole('button', { name: 'Editar projeto e contexto' }).click();
  await chooseOption(page.getByLabel('Projeto', { exact: true }), 'project');
  await page.getByLabel('Descrição breve').fill('Mitose e citocinese');
  await page.getByLabel('Nomes e termos da sessão').fill('Ana, fuso mitótico');
  await page.getByRole('button', { name: 'Salvar', exact: true }).click();
  await page.getByRole('button', { name: 'Editar projeto e contexto' }).waitFor();
  assert.equal(saved.project_id, 'project');
  assert.equal(saved.transcription_terms, 'Ana, fuso mitótico');

  await page.getByRole('tab', { name: 'Flashcards', exact: true }).click();
  await page.getByRole('button', { name: 'Novo cartão' }).click();
  await page.getByLabel('Pergunta').fill('O que é mitose?');
  await page.getByLabel('Resposta').fill('Divisão celular.');
  await page.getByRole('button', { name: 'Salvar cartão' }).click();
  await page.getByRole('button', { name: 'Revisar', exact: true }).click();
  await page.getByRole('button', { name: 'Mostrar resposta' }).click();
  await page.getByText('Divisão celular.', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Lembrei' }).click();
  await page.getByText('Você revisou todos os cartões disponíveis.').waitFor();
  await page.getByRole('button', { name: 'Ver todos os cartões' }).click();
  await page.getByRole('button', { name: 'Gerar flashcards com IA' }).click();
  await page.getByText('O que a IA gerou?').waitFor();

  await page.getByRole('tab', { name: 'Histórico', exact: true }).click();
  await page.getByText('Linguagem Simples (PLS)', { exact: true }).waitFor();
  await page.getByText('gpt-transcribe', { exact: true }).waitFor();
  await page.getByText(/^OpenRouter/).waitFor();
  assert.equal(await page.getByText('API do HiAnoter', { exact: true }).count(), 2);
  assert.equal(await page.getByText(/internal-(audio|summary)-model/).count(), 0);
  await page.getByText('Prévia da transcrição', { exact: true }).first().click();
  await page.getByText('Conteúdo completo da transcrição antiga.').waitFor();
  await page.getByText('Prévia do resumo', { exact: true }).first().click();
  await page.getByRole('heading', { name: 'Conteúdo completo do resumo antigo' }).waitFor();
  const initialViewport = page.viewportSize();
  for (const width of [320, 800, 1280]) {
    await page.setViewportSize({ width, height: 720 });
    assert.ok(await page.locator('main').evaluate(node => node.scrollWidth <= node.clientWidth));
  }
  await page.setViewportSize(initialViewport);

  await page.getByRole('tab', { name: 'Mapa Mental', exact: true }).click();
  await page.getByRole('button', { name: 'Editar mapa mental', exact: true }).click();
  const map = page.getByRole('dialog', { name: 'Editar mapa mental' });
  await map.getByLabel('Tema principal').fill('Mapa revisado');
  await map.getByRole('button', { name: 'Adicionar subtópico' }).first().click();
  await map.getByLabel('Tópico', { exact: true }).last().fill('Citocinese');
  await map.getByRole('button', { name: 'Salvar', exact: true }).click();
  await map.waitFor({ state: 'hidden' });
  assert.equal(saved.visual_overrides.mindmap.subbranches.at(-1).name, 'Citocinese');
  await page.getByRole('button', { name: 'Gráfico', exact: true }).click();
  await page.getByRole('button', { name: 'Editar dados do gráfico' }).click();
  const graph = page.getByRole('dialog', { name: 'Editar dados do gráfico' });
  for (let index = 0; index < 10; index++) {
    await graph.getByRole('button', { name: 'Adicionar tópico', exact: true }).click();
    await graph.getByLabel('Tópico', { exact: true }).last().fill('Valor ' + index);
  }
  assert.ok(await graph.locator('[data-visual-editor-scroll]').evaluate(node => node.scrollTop > 0));
  await graph.getByLabel('Valor').last().fill('7');
  await graph.getByRole('button', { name: 'Salvar', exact: true }).click();
  await graph.waitFor({ state: 'hidden' });
  assert.equal(saved.visual_overrides.chart.at(-1).value, 7);
  assert.match(saved.mindmap_json, /Original/);

  await page.getByRole('tab', { name: 'Transcrição', exact: true }).click();
  await page.waitForFunction(() => {
    const audio = document.querySelector('audio');
    return audio?.seekable.length > 0 && audio.seekable.end(0) > 17;
  });
  await page.evaluate(() => { document.querySelector('audio').currentTime = 17; });
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('hianoter:position::study') || '{}').audio === 17);
  await page.getByText(/Trecho da sessão 21/).evaluate(node => node.scrollIntoView({ block: 'center' }));
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('hianoter:position::study:legacy') || '{}').reading?.segment > 3);
  await page.reload();
  await page.getByRole('button', { name: 'Retomar áudio em 00:17' }).waitFor();
  await page.evaluate(() => {
    window.hiddenPlayerShortcuts = 0;
    document.querySelector('audio').play = () => { window.hiddenPlayerShortcuts++; return Promise.resolve(); };
  });
  await page.getByRole('button', { name: 'Exportar sessão', exact: true }).click();
  const exportDialog = page.getByRole('dialog', { name: 'Exportar sessão', exact: true });
  await exportDialog.evaluate(dialog => { dialog.tabIndex = -1; dialog.focus(); });
  await page.keyboard.press('Space');
  assert.equal(await page.evaluate(() => window.hiddenPlayerShortcuts), 0, 'Space inside the dialog must not play background audio');
  await page.keyboard.press('Escape');
  await exportDialog.waitFor({ state: 'hidden' });
  await page.getByRole('tab', { name: 'Transcrição', exact: true }).click();
  await page.getByRole('button', { name: 'Retomar leitura' }).click();
  assert.ok(await page.evaluate(() => document.querySelector('main').scrollTop > 200));
  assert.ok(calls.some((call) => call.path.endsWith('/review') && call.query.rating === 'good'));
  await page.evaluate(() => { location.hash = '/recording/sponsored-progress'; });
  await page.getByText('API do HiAnoter', { exact: true }).waitFor();
  assert.equal(await page.getByText('internal-progress-model').count(), 0);
  console.log('PASS: project and group, Library filters, session context, study review, editable diagrams and audio/reading resume');
}).then(() => {
  const recent = Array.from({ length: 200 }, (_, index) => detail(`recent-${index}`, `Sessão ${index + 1}`));
  const oldest = { ...detail('oldest', 'Sessão antiga 100%'), status: 'FAILED' };
  return runCase({ recordings: [...recent, oldest] }, async ({ page }) => {
    await page.evaluate(() => { location.hash = '#/library'; });
    const filter = page.getByRole('combobox', { name: 'Filtrar gravações' });
    const result = page.getByRole('button', { name: /Sessão antiga 100%/ });
    await chooseOption(filter, 'FAILED');
    await result.waitFor();
    await chooseOption(filter, 'ALL');
    const search = page.getByRole('textbox', { name: 'Buscar gravações' });
    await search.fill('%');
    await result.waitFor();
    await page.getByRole('button', { name: /Sessão 1 Áudio/ }).waitFor({ state: 'hidden' });
    await search.fill('Sessão');
    await page.waitForResponse(response => new URL(response.url()).searchParams.get('q') === 'Sessão');
    await page.getByRole('button', { name: 'Carregar mais' }).click();
    await result.waitFor();
    console.log('PASS: filters reach older sessions, literal search works and search results are paginated');
  });
}).catch((error) => { console.error(error); process.exitCode = 1; });
