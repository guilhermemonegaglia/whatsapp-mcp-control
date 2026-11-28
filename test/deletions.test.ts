import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,copyFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {makeEventBuffer,proto,type AuthenticationState} from 'baileys';
import type makeWASocket from 'baileys';
import pino from 'pino';
import {Store} from '../src/store.js';
import {Service} from '../src/service.js';
import {connect} from '../src/whatsapp.js';
import {historyAnchor} from '../src/history-anchor.js';
import {validateBackup,queueRestore,applyPendingRestore} from '../src/restore.js';

test('exclusão persiste sem mensagem/conversa prévia, sem vazar texto ou afetar outro chat',()=>{
 const file=join(mkdtempSync(join(tmpdir(),'wa-deletions-')),'store.db');let store=new Store(file);
 try{
  store.remove('fixture','missing');assert.equal(store.db.prepare('SELECT count(*) n FROM chats').get()!.n,0);
  store.chat('fixture');store.policy('fixture','read_only');store.message('fixture','missing','sender',1,'Não guardar');
  store.chat('other');store.policy('other','read_only');store.message('other','missing','sender',1,'Outro texto fictício');
  assert.equal(store.db.prepare("SELECT count(*) n FROM messages WHERE chat='fixture'").get()!.n,0);
  assert.equal(store.db.prepare("SELECT count(*) n FROM messages WHERE chat='other'").get()!.n,1);
  store.close();store=new Store(file);assert.equal(store.isDeleted('fixture','missing'),true);
  store.message('fixture','known','sender',1,'Texto fictício');store.remove('fixture','known');store.message('fixture','known','different-sender',1,'Não restaurar');
  const row=store.db.prepare("SELECT text,deleted FROM messages WHERE chat='fixture'").get()!;assert.equal(row.text,'');assert.equal(row.deleted,1);
  store.message('fixture','whole-chat','sender',1,'Fictício');store.remove('fixture');store.message('fixture','whole-chat','sender',1,'Não restaurar');
  assert.equal((new Service(store,'demo').call('read_messages',{chat_id:'fixture'}).items as unknown[]).length,0);
 }finally{store.close();}
});

test('migração e importação v5 preservam exclusões e sessão; backup v6 preserva marcadores',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'wa-deletions-import-')),file=join(dir,'legacy.db');
 const old=new Store(file);old.chat('fixture');old.policy('fixture','read_only');old.message('fixture','old','sender',1,'Fictício');old.db.prepare("UPDATE messages SET deleted=1 WHERE provider_id='old'").run();old.db.prepare("INSERT INTO auth VALUES('creds','dummy-session')").run();
 old.db.exec('DROP TABLE message_deletions; DELETE FROM migrations WHERE version=6');old.close();
 assert.equal(validateBackup(file).version,5);queueRestore(dir,file,'demo');await applyPendingRestore(dir,'demo');
 const current=join(dir,'store.db'),upgraded=new Store(current);try{
  assert.equal(upgraded.isDeleted('fixture','old'),true);assert.equal(upgraded.db.prepare('SELECT text FROM messages').get()!.text,'');
  assert.equal(upgraded.db.prepare("SELECT value FROM auth WHERE id='creds'").get()!.value,'dummy-session');
  upgraded.remove('fixture','absent');upgraded.message('fixture','absent','sender',1,'Não restaurar');
 }finally{upgraded.close();}
 assert.equal(validateBackup(current).version,6);const incoming=join(dir,'incoming.db');copyFileSync(current,incoming);queueRestore(dir,incoming,'demo');await applyPendingRestore(dir,'demo');
 const restored=new Store(current);try{assert.equal(restored.isDeleted('fixture','absent'),true);}finally{restored.close();}
});

test('buffer Baileys não reinsere exclusão tardia, conhecida ou em lote separado',()=>{
 for(const kind of ['delete','revoke'])for(const known of [false,true])for(const sameFlush of [false,true]){
  const store=new Store(':memory:'),api=new Service(store,'demo'),chat='fixture@g.us';store.chat(chat);store.policy(chat,'read_only');
  const ev=makeEventBuffer(pino({level:'silent'}));let state!:AuthenticationState;
  const factory:typeof makeWASocket=config=>{state=config.auth!;return {ev,end(){}} as unknown as ReturnType<typeof makeWASocket>;};
  const stop=connect(api,true,undefined,undefined,()=>{},undefined,factory);
  try{
   state.creds.me={id:'15550001111:9@s.whatsapp.net',name:'Conta fictícia'};
   const message={key:{remoteJid:chat,id:'deleted',fromMe:false,participant:'15550002222@s.whatsapp.net'},messageTimestamp:1000,message:{conversation:'Texto fictício'}};
   if(known)ev.emit('messages.upsert',{type:'notify',messages:[message]});
   store.db.prepare("INSERT INTO history_requests(id,chat,requested,expires,state,session) VALUES(?,?,?,?,'requested',?)").run('fixture-request',chat,Date.now(),Date.now()+60000,'fixture-session');
   ev.buffer();if(kind==='delete')ev.emit('messages.delete',{keys:[message.key]});else ev.emit('messages.update',[{key:message.key,update:{message:null}}]);
   if(!sameFlush){ev.flush();ev.buffer();}
   ev.emit('messaging-history.set',{chats:[],contacts:[],messages:[message],syncType:proto.HistorySync.HistorySyncType.ON_DEMAND,peerDataRequestSessionId:'fixture-session',isLatest:true,progress:100});ev.flush();
   assert.equal((api.call('read_messages',{chat_id:chat}).items as unknown[]).length,0);
   assert.equal(historyAnchor(store,chat),undefined);assert.equal(store.db.prepare("SELECT count(*) n FROM messages WHERE text!=''").get()!.n,0);
   ev.emit('messages.upsert',{type:'notify',messages:[{...message,key:{...message.key,id:'new'}}]});
   assert.equal((api.call('read_messages',{chat_id:chat}).items as unknown[]).length,1);
  }finally{stop();store.close();}
 }
});
