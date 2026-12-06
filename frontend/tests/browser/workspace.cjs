const { openAppSettings, chooseOption } = require('./fixture.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { chromium, launchOptions, artifacts } = require('./runtime.cjs');
const root = path.resolve(__dirname, '../../dist');
const settings = [
  ['llm_provider','openrouter'],['llm_model','current-model'],['llm_base_url','https://openrouter.ai/api/v1'],
  ['default_transcription_provider',''],['default_llm_provider',''],['custom_llm_model',''],['custom_llm_base_url',''],
  ['transcription_provider','local'],['whisper_model','tiny'],['whisper_language','en'],['openrouter_whisper_model','configured-cloud'],['theme','light'],
].map(([key,value])=>({key,value,group:'Teste',label:key,type:'str',secret:false,set:true,requires_restart:false,help:''}));
const detail = (id,title,status='DRAFT') => ({id,title,status,original_filename:title+'.wav',duration_seconds:0,progress_pct:0,retry_count:0,created_at:'2026-11-17T12:00:00Z',execution_mode:'DEFERRED',summary_style:'ABSTRACT',documents:[],documents_count:0,transcription_versions:[],summary_versions:[],raw_transcript:null,transcript_segments:null,summary_markdown:null,error_message:null,summary_error_message:null,notion_export_status:'NOT_EXPORTED',transcription_provider:'local',whisper_model:'tiny'});
const records = [detail('draft','Aula de teste')];
const streams = new Set(); let connections=0, unavailable=false;
const calls=[];
const emit = (type,data) => {for(const res of streams) res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);};
const json = (res,value,status=200) => {res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(value));};
const start = rec => {
  rec.status='QUEUED';
  setTimeout(()=>{rec.status='TRANSCRIBING';rec.progress_pct=20;emit('progress',{id:rec.id,status:rec.status,progress_pct:20});},80);
  setTimeout(()=>{Object.assign(rec,{status:'COMPLETED',progress_pct:100,duration_seconds:5,raw_transcript:'Transcrição concluída sem recarregar a página.',transcript_segments:[{start:0,end:5,text:'Transcrição concluída sem recarregar a página.'}],execution_mode:'IMMEDIATE'});emit('done',{id:rec.id,title:rec.title,status:'COMPLETED'});},500);
};
const server=http.createServer(async(req,res)=>{
  const url=new URL(req.url,'http://localhost');
  const body=await new Promise(resolve=>{const pieces=[];req.on('data',part=>pieces.push(part));req.on('end',()=>resolve(Buffer.concat(pieces).toString()));});
  calls.push({method:req.method,path:url.pathname,query:Object.fromEntries(url.searchParams),body});
  if(url.pathname==='/api/recordings/events/stream'){
    if(unavailable){res.writeHead(503);res.end();return;}
    res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache'});res.write(': connected\n\n');streams.add(res);connections++;res.on('close',()=>streams.delete(res));return;
  }
  if(url.pathname==='/api/health')return json(res,{status:'ok',version:'test',device:{engine:'faster-whisper',device:'cpu',compute_type:'int8'},whisper_model:'tiny',max_upload_mb:300,ffmpeg_available:true});
  if(url.pathname==='/api/auth/status')return json(res,{enabled:false,password_set:false,static_token_set:false});
  if(url.pathname==='/api/settings'){
    if(req.method==='PATCH')for(const [key,value]of Object.entries(JSON.parse(body).values)){const item=settings.find(item=>item.key===key);if(item)item.value=value;else settings.push({key,value,type:'str',secret:false,set:true});}
    return json(res,req.method==='PATCH'?{ok:true,updated:[],requires_restart:[],notice:''}:{settings,configured_providers:{openrouter:true,custom:true},keys_status:{}});
  }
  if(url.pathname==='/api/settings/models'){
    const provider=url.searchParams.get('provider')||'openrouter';
    setTimeout(()=>json(res,{models:[{id:'model-'+provider,name:'Modelo '+provider+' atualizado',context:32000,pricing:{}}],source:'live',error:null,cached_at:Date.now()/1000}),provider==='openrouter'?700:50);return;
  }
  if(url.pathname==='/api/recordings/upload'){
    const rec=detail('uploaded',url.searchParams.get('title')||'arquivo');rec.language=url.searchParams.get('language');records.unshift(rec);if(url.searchParams.get('deferred')!=='true')start(rec);return json(res,rec,201);
  }
  if(url.pathname==='/api/recordings'){
    let list=records;if(url.searchParams.get('q'))list=list.filter(rec=>(rec.raw_transcript||'').includes(url.searchParams.get('q'))||rec.title.includes(url.searchParams.get('q')));
    return json(res,list.map(({raw_transcript,transcript_segments,summary_markdown,mindmap_json,documents,...meta})=>meta));
  }
  const match=url.pathname.match(/^\/api\/recordings\/([^/]+)(?:\/(.*))?$/);
  if(match){const rec=records.find(rec=>rec.id===match[1]);const action=match[2];if(!rec)return json(res,{detail:'Não encontrada'},404);
    if(action==='process'||action==='transcribe'){Object.assign(rec,JSON.parse(body));start(rec);return json(res,rec);}
    if(action==='history')return json(res,{transcriptions:[],summaries:[]});
    if(action==='documents')return json(res,[]);
    if(action==='audio'){res.writeHead(204);res.end();return;}
    if(!action)return json(res,rec);
  }
  if(url.pathname.startsWith('/api/'))return json(res,{});
  const file=path.resolve(root,'.'+url.pathname);const target=file.startsWith(root)&&fs.existsSync(file)&&fs.statSync(file).isFile()?file:path.join(root,'index.html');
  res.setHeader('Content-Type',({'.js':'text/javascript','.css':'text/css','.woff2':'font/woff2','.woff':'font/woff','.svg':'image/svg+xml','.html':'text/html'})[path.extname(target)]||'application/octet-stream');res.end(fs.readFileSync(target));
});
(async()=>{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const browser=await chromium.launch(launchOptions);
  try{
    const context=await browser.newContext({viewport:{width:1280,height:900}});
    await context.addInitScript(()=>{localStorage.setItem('hinoter_onboarding_completed','true');localStorage.setItem('hinoter_tour_done','true');window.documentIdentity=Math.random();});
    const page=await context.newPage();page.setDefaultTimeout(8000);const errors=[];page.on('pageerror',e=>errors.push(e.message));
    const base='http://127.0.0.1:'+server.address().port;
    await page.goto(base+'/#/recording/draft');
    await page.getByRole('button',{name:'Processar Agora',exact:true}).waitFor();
    const identity=await page.evaluate(()=>window.documentIdentity);
    await chooseOption(page.getByLabel('Idioma do áudio',{exact:true}), 'es');
    await page.getByRole('button',{name:'Processar Agora',exact:true}).click();
    await page.getByText('Transcrição concluída sem recarregar a página.',{exact:true}).waitFor({timeout:5000});
    assert.equal(JSON.parse(calls.find(call=>call.path==='/api/recordings/draft/process').body).language,'es');
    assert.equal(connections,1);
    assert.equal(calls.filter(call=>call.path.endsWith('/stream')).length,1);
    await page.getByRole('button',{name:'Copiar sem timestamps'}).waitFor();
    if(process.env.VERIFY_ROLLING_BUILD==='1'){
      const previousAssets=fs.readdirSync(path.join(root,'assets')).filter(file=>file.endsWith('.js'));
      await new Promise((resolve,reject)=>{
        const child=require('node:child_process').spawn(process.execPath,[path.resolve(root,'../node_modules/vite/bin/vite.js'),'build'],{cwd:path.resolve(root,'..'),windowsHide:true,stdio:['ignore','pipe','pipe']});
        let output='';child.stdout.on('data',data=>output+=data);child.stderr.on('data',data=>output+=data);
        child.on('error',reject);child.on('exit',code=>code===0?resolve():reject(new Error(output)));
      });
      for(const asset of previousAssets)assert.ok(fs.existsSync(path.join(root,'assets',asset)),`previous asset removed: ${asset}`);
      console.log('PASS: rebuilt production while this tab remained open; previous JS assets preserved');
    }
    await openAppSettings(page);
    const dialog=page.getByRole('region',{name:'Configurações',exact:true});await dialog.waitFor();
    await page.waitForTimeout(450);
    await chooseOption(dialog.getByLabel('Padrão de geração com IA', {exact:true}), 'custom');
    await page.getByText('Lista atualizada pela API',{exact:true}).waitFor();
    await dialog.getByRole('combobox',{name:/Modelo de Linguagem/}).click();
    await page.getByRole('option',{name:/Modelo custom atualizado/}).click();
    await dialog.getByRole('button',{name:'Salvar Configurações'}).click();
    await page.getByText('Configurações salvas com sucesso.',{exact:true}).waitFor();
    const saved=JSON.parse(calls.find(call=>call.method==='PATCH'&&call.path==='/api/settings').body).values;
    assert.equal(saved.default_llm_provider,'custom');assert.equal(saved.custom_llm_model,'model-custom');assert.ok(!('whisper_language' in saved));
    await page.getByRole('button',{name:'Voltar das configurações',exact:true}).click();
    records[0].summary_markdown='# Resumo recuperado após desconexão\n\nConteúdo sincronizado automaticamente.';
    unavailable=true;for(const res of streams)res.destroy();
    await page.getByText(/Reconectando ao servidor/).waitFor({timeout:5000});unavailable=false;
    await page.getByRole('tab',{name:'Resumo',exact:true}).click();
    await page.getByText('Conteúdo sincronizado automaticamente.',{exact:true}).waitFor({timeout:7000});
    const beforeError=connections;emit('error',{id:'draft',status:'COMPLETED',summary_error_message:'Falha simulada'});
    await page.waitForTimeout(250);assert.equal(connections,beforeError);
    records[0].mindmap_json=JSON.stringify({name:'Conhecimento',subbranches:[{name:'Principal',subbranches:[{name:'Detalhe',subbranches:[{name:'Nível profundo preservado'}]}]},{name:'Segundo tema',subbranches:null}]});
    emit('done',{id:'draft',mindmap_updated:true});
    await page.getByRole('tab',{name:'Mapa Mental',exact:true}).click();
    await page.getByLabel('Nível profundo preservado',{exact:true}).waitFor({state:'attached',timeout:5000});
    await page.getByRole('button',{name:'Árvore',exact:true}).click();
    assert.ok(await page.getByText('Nível profundo preservado',{exact:true}).count()>0);
    await page.getByRole('button',{name:'Tela Cheia',exact:true}).click();await page.keyboard.press('Escape');
    assert.equal(await page.getByRole('button',{name:'Sair da Tela Cheia',exact:true}).count(),0);
    await page.screenshot({path:path.join(artifacts,'workspace-map-desktop.png')});
    await page.setViewportSize({width:390,height:844});
    await page.screenshot({path:path.join(artifacts,'workspace-map-mobile.png')});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.setViewportSize({width:1280,height:900});
    await page.evaluate(()=>{window.location.hash='';});
    await page.locator('input[type="file"]').first().setInputFiles({name:'importacao-teste.wav',mimeType:'audio/wav',buffer:Buffer.from('test audio')});
    await page.getByRole('button',{name:'Iniciar Transcrição',exact:true}).waitFor();
    await chooseOption(page.getByLabel('Idioma do áudio',{exact:true}), 'fr');
    await page.getByRole('button',{name:'Iniciar Transcrição',exact:true}).click();
    await page.getByText('Transcrição concluída sem recarregar a página.',{exact:true}).waitFor({timeout:6000});
    const uploaded=calls.find(call=>call.path==='/api/recordings/upload');
    assert.equal(uploaded.query.deferred,'true');assert.equal(uploaded.query.language,'fr');
    assert.equal(JSON.parse(calls.find(call=>call.path==='/api/recordings/uploaded/process').body).language,'fr');
    assert.equal(await page.evaluate(()=>window.documentIdentity),identity);
    assert.deepEqual(errors,[]);
    const recovery=await context.newPage();
    await recovery.route('**/assets/SettingsPage-*.js',route=>route.fulfill({status:404,body:'not found'}));
    await recovery.goto(base);
    await openAppSettings(recovery);
    await recovery.getByRole('button',{name:'Carregar versão atual',exact:true}).waitFor();
    assert.equal(await recovery.getByText('Falha na interface',{exact:true}).count(),0);
    await recovery.getByRole('button',{name:'Fechar aviso',exact:true}).click();
    assert.ok(await recovery.getByRole('button', { name: /^Nova sessão/ }).isVisible());
    await recovery.close();
    console.log('PASS: unavailable Settings chunk stays inside its own boundary; app remains usable');
    console.log('PASS: actual file import and draft processing without reload, language payload, one SSE connection, API model switching and saving only touched fields, reconnect recovery, domain errors keep stream open, deep graph nodes, fullscreen Escape, desktop/mobile layout, no console errors');
    console.log('DETAIL_REQUESTS',calls.filter(call=>call.path==='/api/recordings/draft'&&call.method==='GET').length);
  }finally{await browser.close();for(const res of streams)res.end();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);process.exitCode=1;});
