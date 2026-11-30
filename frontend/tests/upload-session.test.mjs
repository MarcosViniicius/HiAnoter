import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
import { fileURLToPath } from "node:url";

const result = await build({ entryPoints:[fileURLToPath(new URL("../src/lib/upload-session.ts",import.meta.url))],bundle:true,write:false,format:"esm" });
const {createUploadSession,runUploadSession}=await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`);

test("retries only the unfinished step and never processes with missing attachments",async()=>{
  const session=createUploadSession();
  const a=new File(['a'],'a.pdf'),b=new File(['b'],'b.pdf');
  const calls=[];let failFile=true,failNote=true,failProcess=true;
  const options={
    uploadAudio:async()=>{calls.push('audio');return{id:'saved'};},files:[a,b],
    notes:[{key:'first',filename:'Nota 1'},{key:'second',filename:'Link 2'}],
    uploadFile:async(id,file)=>{assert.equal(id,'saved');calls.push(file.name);if(file===b&&failFile){failFile=false;throw new Error('Arquivo falhou');}},
    uploadNote:async(id,note)=>{assert.equal(id,'saved');calls.push(note.key);if(note.key==='second'&&failNote){failNote=false;throw new Error('Link falhou');}},
    process:async(id)=>{assert.equal(id,'saved');calls.push('process');if(failProcess){failProcess=false;throw new Error('Processamento falhou');}},
  };
  await assert.rejects(runUploadSession(session,options),/b.pdf/);
  assert.deepEqual(calls,['audio','a.pdf','b.pdf']);
  await assert.rejects(runUploadSession(session,options),/Link 2/);
  assert.deepEqual(calls,['audio','a.pdf','b.pdf','b.pdf','first','second']);
  await assert.rejects(runUploadSession(session,options),/Processamento falhou/);
  assert.equal(session.running,false);
  assert.equal(await runUploadSession(session,options),'saved');
  assert.deepEqual(calls,['audio','a.pdf','b.pdf','b.pdf','first','second','second','process','process']);
  await runUploadSession(session,options);
  assert.equal(calls.length,9,'a completed session must not submit again');
});

test("rejects overlapping submissions without creating a second audio",async()=>{
  let release;let calls=0;
  const session=createUploadSession();
  const options={uploadAudio:()=>{calls++;return new Promise(resolve=>release=resolve);},files:[],notes:[],uploadFile:async()=>{},uploadNote:async()=>{}};
  const pending=runUploadSession(session,options);
  await assert.rejects(runUploadSession(session,options),/já está em andamento/);
  release({id:'saved'});await pending;assert.equal(calls,1);
});

test("saving a draft does not trigger processing",async()=>{
  const session=createUploadSession();
  assert.equal(await runUploadSession(session,{uploadAudio:async()=>({id:'draft'}),files:[],notes:[],uploadFile:async()=>{},uploadNote:async()=>{}}),'draft');
  assert.equal(session.completed,true);
});
