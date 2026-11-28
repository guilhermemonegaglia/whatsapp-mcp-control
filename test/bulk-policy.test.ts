import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/store.js';
import { Drafts } from '../src/drafts.js';
import { validateBackup } from '../src/restore.js';
import { Service } from '../src/service.js';
import { ingestMessage } from '../src/ingest.js';

test('permissão em lote: todas as páginas, grupos opcionais e revogação de aprovações',()=>{
 const store=new Store(':memory:');try{
  for(let i=0;i<80;i++)store.chat('fixture-'+i,'Fictício');
  store.chat('fixture@g.us','Grupo fictício');store.chat('status@broadcast');store.chat('fixture@newsletter');
  store.policy('fixture-0','draft_and_send');const drafts=new Drafts(store),draft=drafts.create('fixture-0','Texto fictício',900);drafts.approve(draft.id);
  const result=store.bulkPolicy('read_only',false,false);assert.equal(result.updated,80);
  assert.equal(store.db.prepare("SELECT count(*) n FROM chats WHERE policy='read_only'").get()!.n,80);
  assert.equal(store.allowed('fixture@g.us'),false);assert.equal(store.allowed('status@broadcast'),false);assert.equal(store.allowed('fixture@newsletter'),false);
  assert.equal(drafts.status(draft.id).state,'revoked');
  assert.deepEqual(store.newChatPolicy(),{contacts:'off',groups:'off'});
  store.bulkPolicy('auto_send',true,false);assert.equal(store.autoSend('fixture@g.us'),true);assert.equal(store.autoSend('fixture-79'),true);
  store.chat('posterior');assert.equal(store.allowed('posterior'),false);
 }finally{store.close();}
});

test('novas conversas: padrão persistente, exceções individuais e grupos separados',()=>{
 const file=join(mkdtempSync(join(tmpdir(),'wa-bulk-policy-')),'fixture.db');let store=new Store(file);
 try{
  store.bulkPolicy('read_only',false,true);store.chat('nova');assert.equal(store.allowed('nova'),true);assert.equal(store.autoSend('nova'),false);
  store.policy('nova','off');store.chat('nova','Nome atualizado fictício');store.message('nova','m','s',1000,'Texto não autorizado');assert.equal(store.allowed('nova'),false);assert.equal(store.db.prepare('SELECT count(*) n FROM messages').get()!.n,0);
  store.chat('novo-grupo@g.us');store.chat('outro-grupo@G.US');assert.equal(store.allowed('novo-grupo@g.us'),false);assert.equal(store.allowed('outro-grupo@G.US'),false);
  store.bulkPolicy('auto_send',true,true);store.policy('nova','off');store.close();store=new Store(file);
  store.chat('nova','Novo evento');assert.equal(store.allowed('nova'),false);
  store.chat('novo-contato@lid');store.chat('outro-grupo@g.us');assert.equal(store.autoSend('novo-contato@lid'),true);assert.equal(store.autoSend('outro-grupo@g.us'),true);
  store.chat('status@broadcast');store.chat('outro@newsletter');assert.equal(store.allowed('status@broadcast'),false);assert.equal(store.allowed('outro@newsletter'),false);
  store.bulkPolicy('read_only',false,false);assert.deepEqual(store.newChatPolicy(),{contacts:'auto_send',groups:'auto_send'});
  store.bulkPolicy('off',true,true);store.chat('apos-desativar');assert.equal(store.allowed('apos-desativar'),false);assert.equal(store.autoSend('outro-grupo@g.us'),false);
 }finally{store.close();}
});

test('permissão em lote: falha reverte permissões, autorizações e rascunhos na mesma transação',()=>{
 const store=new Store(':memory:');try{
  store.chat('fixture');store.policy('fixture','draft_and_send');const drafts=new Drafts(store),draft=drafts.create('fixture','Fictício',900);drafts.approve(draft.id);
  store.db.exec("CREATE TRIGGER fixture_failure BEFORE INSERT ON metadata WHEN NEW.id='new_chat_policy' BEGIN SELECT RAISE(ABORT,'fixture'); END;");
  assert.throws(()=>store.bulkPolicy('auto_send',true,true));
  assert.equal(store.autoSend('fixture'),false);assert.equal(drafts.status(draft.id).state,'approved');assert.deepEqual(store.newChatPolicy(),{contacts:'off',groups:'off'});
 }finally{store.close();}
});

test('backup: regra de novas conversas incluída e valores inválidos recusados',()=>{
 const file=join(mkdtempSync(join(tmpdir(),'wa-bulk-backup-')),'fixture.db');const store=new Store(file);store.bulkPolicy('read_only',false,true);store.close();assert.equal(validateBackup(file).version,6);
 const changed=new Store(file);changed.db.prepare("UPDATE metadata SET value=? WHERE id='new_chat_policy'").run(JSON.stringify({contacts:'invalid',groups:'off'}));changed.close();assert.throws(()=>validateBackup(file));
});

test('nova conversa: primeiro evento já respeita a regra e grupos continuam bloqueados',()=>{
 const store=new Store(':memory:'),service=new Service(store,'demo');try{
  store.bulkPolicy('read_only',false,true);
  const event=(chat:string)=>({key:{remoteJid:chat,id:'fixture-event',fromMe:false},messageTimestamp:1000,message:{conversation:'Texto fictício do primeiro evento'}});
  assert.equal(ingestMessage(service,event('fixture@s.whatsapp.net')),'text_stored');
  assert.equal(ingestMessage(service,event('fixture@g.us')),'blocked_policy');
  assert.equal(store.db.prepare('SELECT count(*) n FROM messages').get()!.n,1);
  store.policy('fixture@s.whatsapp.net','off');assert.equal(ingestMessage(service,event('fixture@s.whatsapp.net')),'blocked_policy');
  assert.equal((service.call('list_chats',{}).items as unknown[]).length,0);
  assert.ok(!JSON.stringify(store.db.prepare('SELECT * FROM activity').all()).includes('Texto fictício do primeiro evento'));
 }finally{store.close();}
});
