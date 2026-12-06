const { spawnSync } = require('node:child_process');
const path = require('node:path');

for (const file of ['document-concurrency.cjs', 'upload-reliability.cjs', 'm4a-import.cjs', 'audio-preprocessing.cjs', 'live-recording.cjs', 'map-gestures.cjs', 'cloud-transcription.cjs', 'settings-diagnostics.cjs', 'workspace.cjs', 'usage-modes.cjs', 'session-export-offline.cjs', 'project-study.cjs', 'ads-retry.cjs', 'storage-download.cjs']) {
  const result = spawnSync(process.execPath, [path.join(__dirname, file)], { stdio: 'inherit', windowsHide: true });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status || 1);
}
