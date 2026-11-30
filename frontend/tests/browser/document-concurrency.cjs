const assert = require('node:assert/strict');
const path = require('node:path');
const http = require('node:http');
const { build } = require('esbuild');
const { chromium, launchOptions } = require('./runtime.cjs');

(async () => {
  const { outputFiles } = await build({
    stdin: { resolveDir: path.resolve(__dirname, '../..'), loader: 'tsx', contents: `
      import React from 'react';
      import { createRoot } from 'react-dom/client';
      import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
      import { api } from './src/lib/api';
      import { applyRecordingEvent } from './src/lib/recording-events';
      import { useRecording, useRecordingDocuments, useUploadDocument, useUploadDocumentsBatch, useCreateDocumentNote, useDeleteDocument } from './src/hooks/queries';
      const client = new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}});
      let serverDocs=[];
      const doc=id=>({id,recording_id:'one',filename:id,doc_type:'text'});
      const recording=()=>({id:'one',status:'DRAFT',documents:serverDocs.map(d=>({...d})),documents_count:serverDocs.length});
      window.client=client;window.pending=[];
      const deferred=(kind)=>new Promise((resolve,reject)=>window.pending.push({kind,resolve,reject}));
      api.uploadDocument=(_id,file)=>deferred(file.name);
      api.uploadDocumentsBatch=()=>deferred('batch');
      api.createDocumentNote=(_id,data)=>deferred(data.filename);
      api.deleteDocument=(_id,id)=>deferred('delete:'+id);
      api.documents=async()=>serverDocs.map(d=>({...d}));
      api.recording=async()=>recording();
      function Harness(){
        useRecording('one');useRecordingDocuments('one');
        const upload=useUploadDocument(), note=useCreateDocumentNote(), batch=useUploadDocumentsBatch(), remove=useDeleteDocument();
        window.reset=(ids=[])=>{
          serverDocs=ids.map(doc);window.pending=[];
          client.setQueryData(['recording','one'],recording());client.setQueryData(['recording_documents','one'],serverDocs);
        };
        window.begin=(operations)=>{window.results=Promise.allSettled(operations.map(operation=>{
          if(operation==='batch')return batch.mutateAsync({recordingId:'one',files:[new File(['1'],'batch-1'),new File(['2'],'batch-2')]});
          if(operation.startsWith('delete:'))return remove.mutateAsync({recordingId:'one',docId:operation.slice(7)});
          if(operation==='note')return note.mutateAsync({recordingId:'one',docType:'text',filename:'note',contentText:'Nota'});
          return upload.mutateAsync({recordingId:'one',file:new File(['a'],operation)});
        }));};
        window.finish=(kind,ids)=>{
          const operation=window.pending.find(item=>item.kind===kind);
          if(ids===null){operation.reject(new Error('Falha simulada'));return;}
          if(kind.startsWith('delete:'))serverDocs=serverDocs.filter(d=>d.id!==kind.slice(7));
          const added=ids.map(doc);serverDocs.push(...added);
          operation.resolve(kind==='batch'?added:added[0]);
        };
        window.refetch=()=>Promise.all([client.invalidateQueries({queryKey:['recording','one']}),client.invalidateQueries({queryKey:['recording_documents','one']})]);
        window.progress=()=>applyRecordingEvent(client,'progress',JSON.stringify({id:'one',status:'TRANSCRIBING',progress_pct:35,documents_count:99}),()=>{});
        return <p>Teste de documentos</p>;
      }
      createRoot(document.getElementById('root')).render(<QueryClientProvider client={client}><Harness/></QueryClientProvider>);
    ` }, bundle: true, format: 'iife', write: false, jsx: 'automatic',
    define: { 'import.meta.env.VITE_API_BASE': '""', 'process.env.NODE_ENV': '"production"' },
  });
  const server = http.createServer((req, res) => {
    if (req.url === '/app.js') { res.setHeader('Content-Type', 'text/javascript'); res.end(outputFiles[0].text); }
    else res.end('<!doctype html><div id="root"></div><script src="/app.js"></script>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch(launchOptions);
    const page = await browser.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('http://127.0.0.1:' + server.address().port);
    await page.waitForFunction(() => typeof window.begin === 'function');
    const snapshot = () => page.evaluate(() => ({ docs: window.client.getQueryData(['recording_documents', 'one']), recording: window.client.getQueryData(['recording', 'one']) }));
    const begin = async (operations, existing = []) => {
      await page.evaluate(({ operations, existing }) => { window.reset(existing); window.begin(operations); }, { operations, existing });
      await page.waitForFunction(count => window.pending.length === count, operations.length);
    };
    for (const first of ['file', 'note']) {
      for (const failSecond of [false, true]) {
        await begin(['file', 'note']);
        await page.evaluate(() => window.refetch());
        assert.equal((await snapshot()).docs.filter(doc => doc.is_optimistic).length, 2, 'background refetch must keep both pending operations');
        await page.evaluate(() => window.progress());
        assert.equal((await snapshot()).recording.documents_count, 2, 'SSE metadata must preserve pending document count');
        await page.evaluate(kind => window.finish(kind, ['confirmed-' + kind]), first);
        await page.waitForFunction(() => window.client.getQueryData(['recording_documents', 'one']).filter(doc => doc.is_optimistic).length === 1);
        assert.equal((await snapshot()).docs.length, 2, 'first success must preserve the other optimistic document');
        const second = first === 'file' ? 'note' : 'file';
        await page.evaluate(async ({ second, failSecond }) => { window.finish(second, failSecond ? null : ['confirmed-' + second]); await window.results; }, { second, failSecond });
        const state = await snapshot(), expected = failSecond ? ['confirmed-' + first] : ['confirmed-file', 'confirmed-note'];
        assert.deepEqual(state.docs.map(doc => doc.id).sort(), expected.sort());
        assert.equal(state.recording.documents_count, expected.length);
        assert.equal(state.recording.status, 'DRAFT', 'refetch reconciles final server metadata');
      }
    }
    console.log('PASS: both completion orders, success and rollback preserve independent documents and counts across refetch/SSE');

    await begin(['delete:existing', 'file'], ['existing']);
    await page.evaluate(() => window.refetch());
    assert.ok(!(await snapshot()).docs.some(doc => doc.id === 'existing'), 'refetch must preserve optimistic deletion');
    await page.evaluate(() => window.finish('file', ['confirmed-file']));
    await page.waitForFunction(() => window.client.getQueryData(['recording_documents', 'one']).some(doc => doc.id === 'confirmed-file'));
    await page.evaluate(async () => { window.finish('delete:existing', null); await window.results; });
    assert.deepEqual((await snapshot()).docs.map(doc => doc.id).sort(), ['confirmed-file', 'existing']);
    assert.equal((await snapshot()).recording.documents_count, 2);

    await begin(['delete:existing', 'file'], ['existing']);
    await page.evaluate(() => window.finish('delete:existing', []));
    await page.waitForFunction(() => window.client.getMutationCache().getAll().some(m => m.state.status === 'success' && m.state.variables?.docId === 'existing'));
    await page.evaluate(async () => { window.finish('file', null); await window.results; });
    assert.deepEqual((await snapshot()).docs, []);
    console.log('PASS: delete success/rollback preserve concurrent uploads without restoring an old cache snapshot');

    await begin(['batch', 'note']);
    await page.evaluate(() => window.finish('batch', ['batch-1', 'batch-2']));
    await page.waitForFunction(() => window.client.getQueryData(['recording_documents', 'one']).filter(doc => doc.is_optimistic).length === 1);
    assert.equal((await snapshot()).docs.length, 3);
    await page.evaluate(async () => { window.finish('note', ['confirmed-note']); await window.results; });
    assert.deepEqual((await snapshot()).docs.map(doc => doc.id).sort(), ['batch-1', 'batch-2', 'confirmed-note']);
    assert.equal((await snapshot()).recording.documents_count, 3);
    assert.deepEqual(errors, []);
    console.log('PASS: batch completion replaces only its own optimistic documents');
  } finally { await browser?.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
})().catch(error => { console.error(error); process.exitCode = 1; });
