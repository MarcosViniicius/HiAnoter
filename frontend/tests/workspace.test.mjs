import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { QueryClient, QueryObserver } from "@tanstack/react-query";

const result = await build({
  stdin: { contents: 'export * from "./src/lib/recording-events"; export * from "./src/lib/reconnectingSse"; export * from "./src/lib/mindmap"; export * from "./src/lib/asset-errors";', resolveDir: fileURLToPath(new URL("..", import.meta.url)) },
  bundle: true, write: false, format: "esm",
});
const { applyRecordingEvent, resyncWorkspace, createReconnectingSse, normalizeMindmap, layoutMindmap, mindmapBounds, mindmapMermaid, isAssetLoadError } = await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`);

test("recognizes asset loading failures in supported browsers",()=>{
  for(const message of ['Failed to fetch dynamically imported module: /assets/SettingsPanel-old.js','Importing a module script failed.','error loading dynamically imported module','Unable to preload CSS for /assets/old.css'])assert.ok(isAssetLoadError(new Error(message)));
  assert.equal(isAssetLoadError(new Error('Falha ao gerar resumo')),false);
});

test("progress updates list, search and details without fetching or erasing text", () => {
  const client = new QueryClient();
  const item = {id:"one",title:"Primeira",status:"COMPLETED",progress_pct:100,raw_transcript:"Texto completo"};
  client.setQueryData(["recording","one"],item);
  client.setQueryData(["recordings"],[item]);
  client.setQueryData(["recordings_search","texto"],[item]);
  let refreshed = 0;
  applyRecordingEvent(client,"progress",JSON.stringify({id:"one",status:"SUMMARIZING",progress_pct:100}),()=>refreshed++);
  assert.equal(client.getQueryData(["recording","one"]).status,"SUMMARIZING");
  assert.equal(client.getQueryData(["recording","one"]).raw_transcript,"Texto completo");
  assert.equal(client.getQueryData(["recordings_search","texto"])[0].status,"SUMMARIZING");
  assert.equal(refreshed,0);
  client.clear();
});

test("done refetches active details and invalidates history without a reload", async () => {
  const client = new QueryClient({ defaultOptions:{queries:{retry:false}} });
  const key = ["recording","one"];
  client.setQueryData(key,{id:"one",status:"TRANSCRIBING"});
  client.setQueryData(["recording_history","one"],{});
  let requests=0;
  const observer = new QueryObserver(client,{queryKey:key,staleTime:Infinity,queryFn:async()=>{requests++;return {id:"one",status:"COMPLETED",raw_transcript:"Resultado novo"};}});
  const unsubscribe=observer.subscribe(()=>{});
  applyRecordingEvent(client,"done",JSON.stringify({id:"one",status:"COMPLETED"}),()=>{});
  await new Promise(resolve=>setTimeout(resolve,10));
  assert.equal(requests,1);
  assert.equal(client.getQueryData(key).raw_transcript,"Resultado novo");
  assert.equal(client.getQueryState(["recording_history","one"]).isInvalidated,true);
  resyncWorkspace(client);
  await new Promise(resolve=>setTimeout(resolve,10));
  assert.equal(requests,2);
  unsubscribe();client.clear();
});

test("invalid events are ignored, deletions remove cached items",()=>{
  const client=new QueryClient();
  client.setQueryData(["recordings"],[{id:"one"},{id:"two"}]);
  assert.equal(applyRecordingEvent(client,"progress","not JSON",()=>assert.fail()),null);
  assert.equal(applyRecordingEvent(client,"progress","[]",()=>assert.fail()),null);
  applyRecordingEvent(client,"deleted",'{"deleted":["one"]}',()=>{});
  assert.deepEqual(client.getQueryData(["recordings"]),[{id:"two"}]);client.clear();
});

test("SSE preserves argument order, distinguishes application errors, reconnects with a new token and disposes", (t)=>{
  const previous={window:globalThis.window,document:globalThis.document,EventSource:globalThis.EventSource};
  const win=new EventTarget();const doc=new EventTarget();doc.visibilityState="visible";
  const timers=new Map();let timer=0;
  win.setTimeout=(callback)=>{timers.set(++timer,callback);return timer;};win.clearTimeout=id=>timers.delete(id);
  class Source extends EventTarget {
    static instances=[];
    constructor(url){super();this.url=url;Source.instances.push(this);}
    close(){this.closed=true;}
  }
  Object.assign(globalThis,{window:win,document:doc,EventSource:Source});
  t.after(()=>Object.assign(globalThis,previous));
  let token="old";const events=[];const states=[];
  const dispose=createReconnectingSse({url:()=>`/events?token=${token}`,events:["progress","error"],onEvent:(type,data)=>events.push([type,data]),onStateChange:state=>states.push(state)});
  const first=Source.instances[0];first.onopen();
  first.dispatchEvent(new MessageEvent("progress",{data:'{"id":"one"}'}));
  const domainError=new MessageEvent("error",{data:'{"error_message":"Falha na IA"}'});
  first.dispatchEvent(domainError);first.onerror(domainError);
  assert.equal(first.closed,undefined);
  assert.deepEqual(events[0],["progress",'{"id":"one"}']);
  first.onerror(new Event("error"));assert.ok(first.closed);assert.equal(timers.size,1);
  token="new";win.dispatchEvent(new Event("online"));
  assert.equal(timers.size,0);assert.equal(Source.instances[1].url,"/events?token=new");
  Source.instances[1].onopen();assert.deepEqual(states,["connecting","open","closed","connecting","open"]);
  dispose();win.dispatchEvent(new Event("online"));assert.equal(Source.instances.length,2);assert.ok(Source.instances[1].closed);
});

test("mindmaps tolerate malformed children and preserve every level in both layouts and exports",()=>{
  const tree=normalizeMindmap({name:"Raiz",subbranches:[null,{name:"Principal",children:[{name:"Detalhe",children:[{name:"Quarto nível"}]}]},42,{name:"Outro",subbranches:"invalid"}]});
  assert.equal(tree.subbranches.length,2);
  for(const radial of [false,true]){
    const nodes=layoutMindmap(tree,radial);
    assert.equal(nodes.length,5);assert.ok(nodes.some(node=>node.node.name==="Quarto nível"));
    const bounds=mindmapBounds(nodes);
    assert.ok(nodes.every(node=>Number.isFinite(node.x)&&Number.isFinite(node.y)&&node.x>=bounds.x&&node.x<bounds.x+bounds.width));
  }
  assert.ok(mindmapMermaid(tree).includes("Quarto nível"));
  assert.equal(layoutMindmap(tree,true,{"branch-0":true}).length,3);
  assert.equal(normalizeMindmap('{bad'),null);
});
