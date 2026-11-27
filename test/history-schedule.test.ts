import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Store} from '../src/store.js';
import {Service} from '../src/service.js';
import {ingestMessage} from '../src/ingest.js';
const message=(chat:string,id:string,time=1000)=>({key:{remoteJid:chat,id,fromMe:false},messageTimestamp:time,message:{conversation:'Texto fictício'}});
function setup(path=':memory:'){
 const store=new Store(path);for(const chat of ['a@g.us','b@g.us','off@g.us']){store.chat(chat,'Escola fictícia');if(!chat.startsWith('off'))store.policy(chat,'read_only');}
 const api=new Service(store,'real');api.state='open';for(const chat of ['a@g.us','b@g.us']){ingestMessage(api,message(chat,'old',500));ingestMessage(api,message(chat,'new'));}
 return api;
}
test('agenda: padrão 03h Brasília, sem busca ao iniciar à tarde ou descobrir grupos',async(t)=>{
 t.mock.timers.enable({apis:['Date'],now:new Date('2026-11-23T18:00:00Z')});const api=setup();let calls=0;
 try{
  api.history.fetch=async()=>{calls++;return 'session';};await api.history.autoTick();
  for(const tool of ['connection_status','list_chats','search_contacts','search_messages'] as const)await api.execute(tool,tool==='search_contacts'||tool==='search_messages'?{query:'Escola'}:{});
  assert.equal(calls,0);assert.equal(api.history.schedule().time,'03:00');assert.equal(api.history.schedule().timezone,'America/Sao_Paulo');
 }finally{api.store.close();}
});
test('agenda: uma execução por dia, fila serial, referência recente, política revalidada',async(t)=>{
 t.mock.timers.enable({apis:['Date'],now:new Date('2026-11-23T06:00:00Z')});const api=setup();let calls=0,metadata=0;
 try{
  api.history.onDaily=async()=>{metadata++;};api.history.fetch=async(count,key)=>{assert.equal(count,100);assert.equal(key.id,'new');assert.equal(key.remoteJid,'a@g.us');calls++;return 'session';};
  await Promise.all([api.history.autoTick(),api.history.autoTick()]);assert.equal(calls,1);assert.equal(metadata,1);
  await api.history.autoTick();assert.equal(calls,1);api.history.receive('session',[],true);
  api.store.policy('b@g.us','off');await api.history.autoTick();assert.equal(api.history.schedule().last_run?.state,'finished');
  await api.history.autoTick();assert.equal(calls,1);assert.equal(metadata,1);
  api.store.saveSettings({...api.store.settings(),history_sync_time:'03:05'});t.mock.timers.tick(300000);await api.history.autoTick();assert.equal(metadata,1);
  t.mock.timers.tick(86400000);await api.history.autoTick();assert.equal(metadata,2);assert.equal(calls,2);
 }finally{api.store.close();}
});
test('agenda: horário editável, fuso, janela de uma hora e ausência de compensação fora do horário',async(t)=>{
 t.mock.timers.enable({apis:['Date'],now:new Date('2026-11-23T09:29:00Z')});const api=setup();let calls=0;
 try{
  api.store.saveSettings({...api.store.settings(),timezone:'UTC',history_sync_time:'09:30'});
  api.history.fetch=async()=>{calls++;return 'session';};await api.history.autoTick();assert.equal(calls,0);
  t.mock.timers.tick(60000);await api.history.autoTick();assert.equal(calls,1);
  t.mock.timers.tick(3600001);await api.history.autoTick();assert.equal(calls,1);assert.equal(api.history.schedule().last_run?.state,'expired');
  t.mock.timers.tick(86400000);await api.history.autoTick();assert.equal(calls,1);
  for(const invalid of ['24:00','03:60','3:00','03:00:00',''])assert.throws(()=>api.store.saveSettings({...api.store.settings(),history_sync_time:invalid}));
  api.store.saveSettings({timezone:'UTC',draft_ttl_seconds:900,page_limit:100});assert.equal(api.store.settings().history_sync_time,'09:30');
 }finally{api.store.close();}
});
test('MCP: lê ou pesquisa só o chat escolhido; repetições concorrentes e páginas não repetem pedidos',async()=>{
 const api=setup();let calls=0;try{
  for(let n=0;n<220;n++)ingestMessage(api,message('a@g.us',`msg-${n}`,2000+n));
  api.history.fetch=async(_count,key)=>{assert.equal(key.remoteJid,'a@g.us');assert.equal(key.id,'msg-219');calls++;return 'session';};
  await assert.rejects(api.execute('read_messages',{chat_id:'a@g.us',cursor:'invalid-cursor'}));
  await assert.rejects(api.execute('read_messages',{chat_id:''}));assert.equal(calls,0);
  const [first,second]=await Promise.all([api.execute('read_messages',{chat_id:'a@g.us',limit:2}),api.execute('search_messages',{chat_id:'a@g.us',query:'Texto'})]);
  assert.equal(calls,1);assert.equal((first.history as any).sync.id,(second.history as any).sync.id);
  await api.execute('read_messages',{chat_id:'a@g.us',limit:2,cursor:first.next_cursor});assert.equal(calls,1);
  api.history.receive('session',[message('a@g.us','received',1900),message('b@g.us','wrong-chat',1900)],true);
  assert.equal(api.store.db.prepare("SELECT count(*) n FROM messages WHERE provider_id='wrong-chat'").get()!.n,0);
  assert.equal(((await api.execute('read_messages',{chat_id:'a@g.us'})).history as any).sync.state,'cooldown');assert.equal(calls,1);
  await assert.rejects(api.execute('read_messages',{chat_id:'off@g.us'}));assert.equal(calls,1);
 }finally{api.store.close();}
});
test('falha e timeout mantêm proteção persistente; rotina e MCP compartilham cooldown após reinício',async(t)=>{
 t.mock.timers.enable({apis:['Date'],now:new Date('2026-11-23T06:00:00Z')});
 const path=join(mkdtempSync(join(tmpdir(),'wa-schedule-')),'fixture.db');let api=setup(path);let calls=0,metadata=0;
 api.history.fetch=async()=>{calls++;throw Error('Falha fictícia');};api.history.onDaily=async()=>{metadata++;};
 await api.history.autoTick();assert.equal(calls,1);api.store.close();api=new Service(new Store(path),'real');
 try{
  api.history.fetch=async()=>`session-${++calls}`;api.history.onDaily=async()=>{metadata++;};
  assert.equal((await api.history.refresh('a@g.us')).state,'cooldown');await api.history.autoTick();assert.equal(calls,2);assert.equal(metadata,1);
  t.mock.timers.tick(61000);assert.equal((await api.history.request('b@g.us',50)).state,'cooldown');assert.equal(calls,2);
  t.mock.timers.tick(1800000);assert.equal((await api.history.request('b@g.us',50)).state,'requested');assert.equal(calls,3);
 }finally{api.store.close();}
});
test('reinício durante metadados retoma a fila sem repetir a rotina diária',async(t)=>{
 t.mock.timers.enable({apis:['Date'],now:new Date('2026-11-23T06:00:00Z')});
 const path=join(mkdtempSync(join(tmpdir(),'wa-prepare-crash-')),'fixture.db');let api=setup(path),metadata=0,calls=0;
 let release!:()=>void;api.history.onDaily=()=>{metadata++;return new Promise<void>(resolve=>{release=resolve;});};
 api.history.fetch=async()=>{calls++;return 'not-used';};
 const interrupted=api.history.autoTick();api.store.close();release();await interrupted;
 api=new Service(new Store(path),'real');try{
  api.history.onDaily=async()=>{metadata++;};api.history.fetch=async(_count,key)=>{calls++;assert.equal(key.remoteJid,'a@g.us');return 'resumed';};
  await api.history.autoTick();assert.equal(calls,1);assert.equal(metadata,1);assert.equal(api.history.schedule().last_run?.state,'running');
  api.history.receive('resumed',[],true);api.store.policy('b@g.us','off');await api.history.autoTick();assert.equal(api.history.schedule().last_run?.state,'finished');
 }finally{api.store.close();}
});

test('sem referência não inventa dados; mídia autorizada fornece referência e resposta revogada é descartada',async()=>{
 const api=setup();try{
  api.store.chat('empty');api.store.policy('empty','read_only');let calls=0;api.history.fetch=async(count,key,time)=>{calls++;assert.equal(key.id,'media');assert.equal(time,1000000);return 'media-session';};
  assert.equal((await api.history.refresh('empty')).state,'waiting_initial_sync');assert.equal(calls,0);
  ingestMessage(api,{key:{remoteJid:'empty',id:'media'},messageTimestamp:1000,message:{imageMessage:{}}});
  assert.equal((await api.history.refresh('empty')).state,'requested');api.store.policy('empty','off');api.history.receive('media-session',[message('empty','private',500)],true);
  assert.equal(api.store.db.prepare("SELECT count(*) n FROM messages WHERE chat='empty'").get()!.n,0);
  api.history.fetch=undefined;assert.equal((await api.history.refresh('a@g.us')).state,'offline');
 }finally{api.store.close();}
});
