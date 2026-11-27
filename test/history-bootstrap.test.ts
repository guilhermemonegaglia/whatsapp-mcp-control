import {test} from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {randomUUID} from 'node:crypto';
import {mkdtempSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {backup} from 'node:sqlite';
import type makeWASocket from 'baileys';
import {proto,type AuthenticationState} from 'baileys';
import {Store} from '../src/store.js';
import {Service} from '../src/service.js';
import {auth} from '../src/auth.js';
import {WhatsAppSession,authKey} from '../src/wa-session.js';
import {connect} from '../src/whatsapp.js';
import {validateBackup} from '../src/restore.js';
import {ingestMessage} from '../src/ingest.js';
import {panelConnection} from '../src/panel.js';
const identity='15550001111:1@s.whatsapp.net';
const filename=()=>`before-history-${randomUUID()}.db`;
function setup(){const store=new Store(':memory:');store.chat('fixture@g.us');store.policy('fixture@g.us','read_only');const credentials=auth(store);credentials.state.creds.me={id:identity,name:'Conta fictícia'};credentials.save();return new Service(store,'real');}
function transport(){const ev=new EventEmitter();let state!:AuthenticationState,ended=false;const factory:typeof makeWASocket=config=>{state=config.auth!;return {ev,end(){ended=true;},fetchMessageHistory:async()=> 'fake-session',sendMessage:async()=>undefined} as unknown as ReturnType<typeof makeWASocket>;};return {ev,factory,get state(){return state;},get ended(){return ended;}};}
test('vínculos mantêm chaves isoladas, validam conta e permitem retorno sem perder dados',async()=>{
 const api=setup(),manager=new WhatsAppSession(api.store);try{
  const previous=String(api.store.db.prepare("SELECT value FROM auth WHERE id='creds'").get()!.value);
  manager.prepare(filename());const candidate=manager.current();assert.equal(candidate.browser,'desktop');assert.notEqual(candidate.namespace,'');
  const fresh=auth(api.store,candidate.namespace);assert.equal(fresh.state.creds.me,undefined);
  assert.equal(manager.allows(candidate.namespace,'15559999999:3@s.whatsapp.net'),false);
  assert.equal(manager.allows('',identity),false);assert.throws(()=>manager.connected(candidate.namespace,'15559999999:3@s.whatsapp.net'));
  fresh.state.creds.me={id:'15550001111:9@s.whatsapp.net',name:'Conta fictícia'};fresh.save();
  await fresh.state.keys.set({'pre-key':{'fixture':{private:Buffer.alloc(32,1),public:Buffer.alloc(32,2)}}});
  assert.equal((await auth(api.store).state.keys.get('pre-key',['fixture'])).fixture,undefined);
  await auth(api.store).state.keys.set({'pre-key':{'fixture':{private:Buffer.alloc(32,3),public:Buffer.alloc(32,4)}}});
  await fresh.state.keys.set({'pre-key':{'fixture':null}});assert.ok((await auth(api.store).state.keys.get('pre-key',['fixture'])).fixture);
  manager.connected(candidate.namespace,fresh.state.creds.me.id);assert.equal(manager.status().can_rollback,true);assert.equal(manager.status().pending,false);
  assert.equal(String(api.store.db.prepare("SELECT value FROM auth WHERE id='creds'").get()!.value),previous);
  ingestMessage(api,{key:{remoteJid:'fixture@g.us',id:'retained'},messageTimestamp:1000,message:{conversation:'Mensagem fictícia preservada'}});
  const file=join(mkdtempSync(join(tmpdir(),'wa-bootstrap-')),'fixture.db');await backup(api.store.db,file);assert.equal(validateBackup(file).session_saved,true);
  manager.rollback();assert.equal(manager.current().namespace,'');assert.equal(api.store.db.prepare('SELECT count(*) n FROM messages').get()!.n,1);
  assert.ok(api.store.db.prepare('SELECT 1 FROM auth WHERE id=?').get(authKey(candidate.namespace,'creds')));
 }finally{api.store.close();}
});
test('pareamento interrompido expira de forma persistente, sem substituir a sessão anterior',()=>{
 const api=setup();let now=1000;const manager=new WhatsAppSession(api.store,()=>now);try{
  manager.prepare(filename());assert.throws(()=>manager.prepare(filename()));assert.equal(manager.expired(),false);
  now+=600001;assert.equal(new WhatsAppSession(api.store,()=>now).expired(),true);manager.rollback();assert.equal(manager.current().namespace,'');assert.equal(manager.status().pending,false);
  assert.equal(auth(api.store).state.creds.me!.id,identity);
  const fresh=new Store(':memory:');try{assert.throws(()=>new WhatsAppSession(fresh).prepare(filename()));}finally{fresh.close();}
 }finally{api.store.close();}
});
test('socket recusa dados de outra conta e ignora eventos tardios após parar',()=>{
 const api=setup(),manager=new WhatsAppSession(api.store),wire=transport();manager.prepare(filename());let stop=()=>{};
 try{
  stop=connect(api,true,undefined,undefined,undefined,undefined,wire.factory);
  const event={messages:[{key:{remoteJid:'fixture@g.us',id:'private'},messageTimestamp:1000,message:{conversation:'Outra conta fictícia'}}],type:'notify'};
  wire.ev.emit('messages.upsert',event);assert.equal(api.store.db.prepare('SELECT count(*) n FROM messages').get()!.n,0);
  wire.state.creds.me={id:'15559999999:9@s.whatsapp.net',name:'Outra fictícia'};wire.ev.emit('creds.update',{});wire.ev.emit('connection.update',{connection:'open'});
  assert.equal(api.state,'account_mismatch');assert.equal(wire.ended,true);wire.ev.emit('messages.upsert',event);
  assert.equal(api.store.db.prepare('SELECT count(*) n FROM messages').get()!.n,0);assert.equal(manager.status().pending,true);
 }finally{stop();api.store.close();}
});
test('carga inicial recupera 200 textos antigos de grupo autorizado sem evento novo e sem duplicar',async()=>{
 const api=setup(),manager=new WhatsAppSession(api.store),wire=transport();manager.prepare(filename());let stop=()=>{};
 try{
  stop=connect(api,true,undefined,undefined,undefined,undefined,wire.factory);
  wire.state.creds.me={id:'15550001111:9@s.whatsapp.net',name:'Conta fictícia'};wire.ev.emit('creds.update',{});wire.ev.emit('connection.update',{connection:'open'});
  const messages=Array.from({length:200},(_,n)=>({key:{remoteJid:'fixture@g.us',id:`old-${n}`,fromMe:false},messageTimestamp:1000+n,message:{conversation:`Texto fictício ${n}`}}));
  const event={syncType:proto.HistorySync.HistorySyncType.INITIAL_BOOTSTRAP,chats:[],contacts:[],messages:[...messages,{...messages[0],key:{remoteJid:'blocked@g.us',id:'private'}}],progress:100,isLatest:true};
  wire.ev.emit('messaging-history.set',event);wire.ev.emit('messaging-history.set',event);
  const coverage=api.history.coverage('fixture@g.us');assert.equal(coverage.available,200);assert.equal(coverage.target_reached,true);assert.equal(coverage.complete,false);assert.equal(coverage.state,'ready');
  assert.equal(api.store.db.prepare('SELECT count(*) n FROM messages').get()!.n,200);assert.equal(api.store.allowed('blocked@g.us'),false);
  let calls=0;api.history.fetch=async()=>{calls++;return 'unused';};await api.history.autoTick();assert.equal(calls,0);
  stop();wire.ev.emit('messaging-history.set',{...event,messages:[{...messages[0],key:{remoteJid:'fixture@g.us',id:'late'}}]});assert.equal(api.store.db.prepare('SELECT count(*) n FROM messages').get()!.n,200);
 }finally{stop();api.store.close();}
});
test('exclusão de conversa revoga rascunhos mesmo após liberar novamente',async()=>{
 const api=setup(),wire=transport();api.store.policy('fixture@g.us','draft_and_send');
 const draft=api.drafts.create('fixture@g.us','Não enviar: texto fictício',900);api.drafts.approve(draft.id);
 const stop=connect(api,false,undefined,undefined,undefined,undefined,wire.factory);
 try{
  wire.ev.emit('connection.update',{connection:'open'});
  wire.ev.emit('chats.delete',['fixture@g.us','not-registered@g.us']);
  assert.equal(api.store.allowed('fixture@g.us'),false);
  api.store.policy('fixture@g.us','draft_and_send');assert.equal(api.drafts.status(draft.id).state,'revoked');
  await assert.rejects(()=>api.drafts.send(draft.id));
 }finally{stop();api.store.close();}
});

test('controle do painel encerra o socket anterior antes do candidato e impede troca durante envio',()=>{
 const api=setup();let live=0,max=0;const order:string[]=[];
 const connector:typeof connect=(service,pair)=>{live++;max=Math.max(live,max);order.push(pair?'pair':'resume');service.state='open';return ()=>{live--;order.push('stop');service.state='closed';};};
 const controller=panelConnection(api,connector);try{
  controller.start(false);controller.bootstrap!(filename());assert.equal(max,1);assert.deepEqual(order,['resume','stop','pair']);
  controller.rollback!();assert.equal(max,1);assert.equal(new WhatsAppSession(api.store).current().namespace,'');
  api.store.policy('fixture@g.us','draft_and_send');const draft=api.drafts.create('fixture@g.us','Fictício',60);api.store.db.prepare("UPDATE drafts SET state='processing' WHERE id=?").run(draft.id);
  assert.throws(()=>controller.bootstrap!(filename()),/processamento/);assert.equal(live,1);assert.equal(new WhatsAppSession(api.store).status().pending,false);
 }finally{controller.stop();api.store.close();assert.equal(live,0);}
});

test('painel retoma sessão anterior ao expirar pareamento pendente após reinício',t=>{
 t.mock.timers.enable({apis:['setInterval','Date'],now:1000000});
 const api=setup(),manager=new WhatsAppSession(api.store),wire=transport();manager.prepare(filename());
 const connector:typeof connect=(service,pair,onState,onReady,onQr,onSocket)=>connect(service,pair,onState,onReady,onQr,onSocket,wire.factory);
 const controller=panelConnection(api,connector);try{
  assert.throws(()=>controller.start(false),/Sessão sem identidade/);assert.equal(manager.status().pending,true);
  t.mock.timers.tick(600001);assert.equal(manager.status().pending,false);assert.equal(manager.current().namespace,'');assert.equal(wire.state.creds.me!.id,identity);
 }finally{controller.stop();api.store.close();t.mock.timers.reset();}
});
