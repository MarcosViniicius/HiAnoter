/* Notifications only: this worker does not intercept requests or cache application assets. */
let notificationQueue = Promise.resolve();
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

self.addEventListener('message', event => {
  const state = event.data;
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
    await self.registration.showNotification(ready ? 'HiAnoter · Áudio gravado' : finishing ? 'HiAnoter · Finalizando gravação' : paused ? 'HiAnoter · Gravação pausada' : 'HiAnoter · Gravação no navegador', {
      tag, silent: true, requireInteraction: !ready,
      body: ready ? 'Toque para salvar ou transcrever o áudio.' : finishing ? 'Toque para voltar à aba e concluir a captura do áudio.' : paused ? 'A captura está pausada. Retome quando desejar.' : 'Microfone ativo nesta aba. O navegador controla a continuidade em segundo plano.',
      data: { ownerClientId: source.id, sessionId: state.sessionId },
      actions: ready || finishing ? [] : [{ action: paused ? 'resume' : 'pause', title: paused ? 'Retomar' : 'Pausar' }, { action: 'stop', title: 'Finalizar' }],
    });
  }));
});

self.addEventListener('notificationclick', event => {
  const { ownerClientId, sessionId } = event.notification.data || {};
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
