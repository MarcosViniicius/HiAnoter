/* Notifications only: this worker does not intercept requests or cache application assets. */
let notificationQueue = Promise.resolve();
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

self.addEventListener('message', event => {
  const state = event.data;
  const en = state?.language === 'en';
  const localize = (pt, english) => en ? english : pt;
  if (state?.type === 'hianoter-transcription-result' && typeof state.recordingId === 'string'
      && typeof state.success === 'boolean' && event.source?.id) {
    event.waitUntil(self.registration.showNotification(state.success ? localize('Transcrição concluída', 'Transcription complete') : localize('Não foi possível transcrever', 'Transcription failed'), {
      tag: 'hianoter-transcription-' + state.recordingId,
      body: state.success ? localize('Toque para consultar o texto.', 'Tap to read the transcript.') : localize('Seu áudio está salvo. Toque para tentar novamente.', 'Your audio is saved. Tap to try again.'),
      data: { recordingId: state.recordingId },
    }));
    return;
  }
  if (state?.type !== 'hianoter-recording-state' || !state.sessionId || !event.source?.id) return;
  if (!['recording', 'paused', 'ready', 'idle', 'finishing'].includes(state.status)) return;
  const source = event.source;
  event.waitUntil(notificationQueue = notificationQueue.catch(() => {}).then(async () => {
    const tag = 'hianoter-recording-' + state.sessionId;
    if (state.status === 'idle') {
      for (const notification of await self.registration.getNotifications({ tag })) notification.close();
      return;
    }
    const paused = state.status === 'paused', ready = state.status === 'ready', finishing = state.status === 'finishing';
    await self.registration.showNotification(ready ? localize('HiAnoter · Áudio gravado', 'HiAnoter · Audio recorded')
      : finishing ? localize('HiAnoter · Finalizando gravação', 'HiAnoter · Finishing recording')
      : paused ? localize('HiAnoter · Gravação pausada', 'HiAnoter · Recording paused')
      : localize('HiAnoter · Gravação no navegador', 'HiAnoter · Browser recording'), {
      tag, silent: true, requireInteraction: !ready,
      body: ready ? localize('Toque para salvar ou transcrever o áudio.', 'Tap to save or transcribe your audio.')
        : finishing ? localize('Toque para voltar à aba e concluir a captura do áudio.', 'Tap to return to the tab and finish recording.')
        : paused ? localize('A captura está pausada. Retome quando desejar.', 'Recording is paused. Resume whenever you’re ready.')
        : localize('Microfone ativo nesta aba. O navegador controla a continuidade em segundo plano.', 'This tab is using the microphone. The browser controls recording in the background.'),
      data: { ownerClientId: source.id, sessionId: state.sessionId },
      actions: ready || finishing ? [] : [{ action: paused ? 'resume' : 'pause', title: paused ? localize('Retomar', 'Resume') : localize('Pausar', 'Pause') }, { action: 'stop', title: localize('Finalizar', 'Finish') }],
    });
  }));
});

self.addEventListener('notificationclick', event => {
  const { ownerClientId, sessionId, recordingId } = event.notification.data || {};
  if (recordingId) {
    event.notification.close();
    const path = '/#/recording/' + encodeURIComponent(recordingId);
    event.waitUntil(self.clients.matchAll({ type: 'window' }).then(async windows => {
      if (windows.length === 0) return self.clients.openWindow(path);
      const existing = await windows[0].navigate(path);
      return existing?.focus();
    }));
    return;
  }
  if (!sessionId || !ownerClientId) return;
  event.waitUntil((async () => {
    const client = await self.clients.get(ownerClientId);
    const action = ['pause', 'resume', 'stop'].includes(event.action) ? event.action : 'open';
    if (!client) {
      event.notification.close();
      await self.clients.openWindow('/?recoverRecording=' + encodeURIComponent(sessionId));
      return;
    }
    if (action === 'open') {
      await client.focus(); client.postMessage({ type: 'hianoter-recording-command', sessionId, action }); return;
    }
    const channel = new MessageChannel();
    const accepted = await new Promise(resolve => {
      const timeout = setTimeout(() => { channel.port1.close(); resolve(false); }, 1000);
      channel.port1.onmessage = message => { clearTimeout(timeout); channel.port1.close(); resolve(message.data?.accepted === true); };
      client.postMessage({ type: 'hianoter-recording-command', sessionId, action }, [channel.port2]);
    });
    // A suspended tab may need focus before its JavaScript can handle the command.
    if (!accepted) { await client.focus(); client.postMessage({ type: 'hianoter-recording-command', sessionId, action }); }
  })());
});
