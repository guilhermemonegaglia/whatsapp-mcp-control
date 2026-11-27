import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Store } from '../src/store.js';
import { Service } from '../src/service.js';
import { Drafts } from '../src/drafts.js';
import { ingestMessage } from '../src/ingest.js';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { DatabaseSync } from 'node:sqlite';
test('migração v1 para v2 preserva mensagens e não exige reconstruir sessão',()=>{
 const path=join(mkdtempSync(join(tmpdir(),'wa-migration-')),'fixture.db');const old=new DatabaseSync(path);
 old.exec(`CREATE TABLE migrations(version INTEGER PRIMARY KEY);INSERT INTO migrations VALUES(1);
 CREATE TABLE chats(id TEXT PRIMARY KEY,name TEXT NOT NULL,policy TEXT NOT NULL DEFAULT 'off');
 CREATE TABLE messages(id TEXT PRIMARY KEY,chat TEXT NOT NULL REFERENCES chats(id),provider_id TEXT NOT NULL,sender TEXT NOT NULL,time INTEGER NOT NULL,text TEXT NOT NULL,deleted INTEGER NOT NULL DEFAULT 0);
 INSERT INTO chats VALUES('fixture','Fictício','read_only');
 INSERT INTO messages VALUES('m','fixture','provider','false',1000,'Texto fictício',0);`);old.close();
 const upgraded=new Store(path);assert.equal(upgraded.db.prepare('SELECT count(*) n FROM messages').get()!.n,1);assert.equal(upgraded.db.prepare('SELECT provider_key FROM messages').get()!.provider_key,null);assert.ok(upgraded.db.prepare('SELECT 1 FROM migrations WHERE version=2').get());upgraded.close();
 const again=new Store(path);assert.equal(again.db.prepare('SELECT count(*) n FROM messages').get()!.n,1);again.close();
});
test('novas ferramentas por stdio: demo de histórico e envio, aprovação não exposta',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'wa-ops-'));mkdirSync(join(dir,'demo'));const path=join(dir,'demo','store.db');
 const setupStore=new Store(path);setupStore.chat('fixture','Fictício');setupStore.policy('fixture','draft_and_send');
 ingestMessage(new Service(setupStore,'demo'),{key:{remoteJid:'fixture',id:'ref',fromMe:false},messageTimestamp:1000,message:{conversation:'referência fictícia'}});setupStore.close();
 const env={...process.env,WA_MODE:'demo',WA_DATA_DIR:dir} as Record<string,string>;
 const make=()=>{const client=new Client({name:'operations-test',version:'1'});const transport=new StdioClientTransport({command:process.execPath,args:[resolve('dist/cli.js'),'serve'],env,stderr:'pipe'});return {client,transport};};
 let {client,transport}=make();let id='';
 try{await client.connect(transport);
  const d=await client.callTool({name:'draft_message',arguments:{chat_id:'fixture',text:'Texto fictício'}});id=String(d.structuredContent?.id);
  assert.equal((await client.callTool({name:'send_approved_draft',arguments:{draft_id:id}})).isError,true);
  const h=await client.callTool({name:'request_history',arguments:{chat_id:'fixture',count:10}});
  await new Promise(r=>setTimeout(r,100));const status=await client.callTool({name:'get_history_status',arguments:{request_id:h.structuredContent?.id}});assert.equal(status.structuredContent?.state,'received_partial');
 }finally{await client.close();}
 const forbidden=spawnSync(process.execPath,[resolve('dist/cli.js'),'approve-draft',id],{env,encoding:'utf8'});assert.equal(forbidden.status,1);assert.ok(forbidden.stderr.includes('TERMINAL_REQUIRED'));
 // Simula operador confiável; o caminho de aprovação não é acessível por MCP.
 const operator=new Store(path);new Drafts(operator).approve(id);operator.close();
 ({client,transport}=make());try{await client.connect(transport);const result=await client.callTool({name:'send_approved_draft',arguments:{draft_id:id}});assert.equal(result.structuredContent?.state,'submitted');assert.equal(result.structuredContent?.mode,'demo');assert.equal((await client.callTool({name:'send_approved_draft',arguments:{draft_id:id}})).isError,true);}finally{await client.close();}
});
function setup(){const s=new Store(':memory:');s.chat('chat','Fictício');s.policy('chat','draft_and_send');return s;}
test('encerramento libera pedido pendente e não aceita resposta tardia do processo anterior',async()=>{
 const s=setup();const api=new Service(s,'real');let sequence=0;api.history.fetch=async()=>`session-${++sequence}`;
 ingestMessage(api,{key:{remoteJid:'chat',id:'anchor',fromMe:false},messageTimestamp:1000,message:{conversation:'Referência fictícia'}});
 const first=await api.history.request('chat',50);api.history.interrupt();assert.equal(api.history.status(String(first.id)).state,'interrupted');
 assert.equal((await api.history.request('chat',50)).state,'cooldown');s.db.prepare('UPDATE history_requests SET requested=requested-1800001').run();const next=await api.history.request('chat',50);assert.equal(next.state,'requested');
 api.history.receive('session-1',[{key:{remoteJid:'chat',id:'late'},message:{conversation:'Tardia'}}],true);assert.equal(api.history.status(String(next.id)).received,0);
 s.db.prepare('UPDATE history_requests SET expires=0 WHERE id=?').run(String(next.id));api.history.interrupt();assert.equal(api.history.status(String(next.id)).state,'timeout');s.close();
});
test('rascunho exige envio autorizado, aprovação exata e conteúdo imutável',async()=>{
 const s=setup();const api=new Service(s,'demo');
 const d=await api.execute('draft_message',{chat_id:'chat',text:'Oi fictício'});const id=String(d.id);
 await assert.rejects(api.execute('send_approved_draft',{draft_id:id,approved:true}));
 await assert.rejects(api.execute('send_approved_draft',{draft_id:id}));
 assert.throws(()=>s.db.prepare('UPDATE drafts SET text=? WHERE id=?').run('adulterado',id),/immutable/);
 api.drafts.approve(id);assert.equal((await api.execute('send_approved_draft',{draft_id:id})).state,'submitted');
 await assert.rejects(api.execute('send_approved_draft',{draft_id:id}));
 const a=api.drafts.create('chat','Outro',60);api.drafts.approve(a.id);
 s.db.prepare('UPDATE drafts SET approval=? WHERE id=?').run('fraudado',a.id);
 await assert.rejects(api.drafts.send(a.id));
 s.policy('chat','read_only');assert.throws(()=>api.drafts.create('chat','não',60));
 s.policy('chat','off');assert.throws(()=>api.drafts.status(id));s.close();
});
test('aprovação expirada ou revogada e política alterada bloqueiam envio',async()=>{
 const s=setup();let now=100000;const d=new Drafts(s,()=>now);let calls=0;
 d.sender={newId:randomUUID,send:async()=>{calls++;}};
 const expired=d.create('chat','expira',60);d.approve(expired.id);now+=60001;await assert.rejects(d.send(expired.id));assert.throws(()=>d.approve(expired.id));
 const revoked=d.create('chat','revoga',60);d.approve(revoked.id);d.revoke(revoked.id);await assert.rejects(d.send(revoked.id));
 const policy=d.create('chat','política',60);d.approve(policy.id);s.policy('chat','read_only');s.policy('chat','draft_and_send');await assert.rejects(d.send(policy.id));assert.equal(calls,0);s.close();
});
test('concorrência usa CAS transacional e falha após submissão não reenvia',async()=>{
 const path=join(mkdtempSync(join(tmpdir(),'wa-send-')),'demo.db');const s=new Store(path);s.chat('chat');s.policy('chat','draft_and_send');const other=new Store(path);
 const first=new Drafts(s),second=new Drafts(other);let release!:()=>void,calls=0;
 const sender={newId:randomUUID,send:async()=>{calls++;await new Promise<void>(r=>{release=r;});throw Error('timeout privado');}};
 first.sender=sender;second.sender=sender;
 const a=first.create('chat','Fictício',60);first.approve(a.id);const pending=first.send(a.id);
 await assert.rejects(second.send(a.id));release();assert.equal((await pending).state,'unknown');await assert.rejects(second.send(a.id));assert.equal(calls,1);
 const crash=first.create('chat','queda',60);first.approve(crash.id);s.db.prepare("UPDATE drafts SET state='processing' WHERE id=?").run(crash.id);second.recover();assert.equal(second.status(crash.id).state,'unknown');
 s.close();other.close();
});
test('aceitação é distinta de entrega e confirmação antecipada não é sobrescrita',async()=>{
 const s=setup(),d=new Drafts(s);d.sender={newId:()=> 'provider',send:async chat=>{d.receipt(chat,'provider',true);}};const a=d.create('chat','Fictício',60);d.approve(a.id);assert.equal((await d.send(a.id)).state,'delivered');d.receipt('chat','provider',false);assert.equal(d.status(a.id).state,'delivered');s.close();
});
test('histórico é explícito, correlacionado, parcial, deduplicado e respeita revogação',async()=>{
 const s=setup(),api=new Service(s,'real');api.state='open';let session=0;
 api.history.fetch=async()=>`session-${++session}`;
 await assert.rejects(api.history.request('chat',10),/referência/);
 ingestMessage(api,{key:{remoteJid:'chat',id:'anchor',fromMe:true},messageTimestamp:1000,message:{conversation:'nova fictícia'}});
 const r=await api.history.request('chat',10);assert.equal((await api.history.request('chat',10)).id,r.id);assert.equal(session,1);
 const old={key:{remoteJid:'chat',id:'old',fromMe:false},messageTimestamp:500,message:{conversation:'antiga fictícia'}};
 api.history.receive('errada',[old],true);assert.equal(api.history.status(String(r.id)).received,0);
 api.history.receive('session-1',[old,old,{...old,key:{remoteJid:'bloqueada',id:'x'}}],true);
 assert.equal(api.history.status(String(r.id)).state,'received_partial');assert.equal(s.db.prepare('SELECT count(*) n FROM messages').get()!.n,2);
 s.db.prepare('UPDATE history_requests SET requested=requested-1800001').run();const another=await api.history.request('chat',10);s.policy('chat','off');api.history.receive('session-2',[old],true);assert.throws(()=>api.history.status(String(another.id)));
 s.policy('chat','read_only');s.db.prepare('UPDATE history_requests SET expires=0 WHERE id=?').run(String(another.id));assert.equal(api.history.status(String(another.id)).state,'timeout');s.close();
});

test('modos ConnectChats: bloqueio, rascunho, envio direto e revogação persistente',async()=>{
 const path=join(mkdtempSync(join(tmpdir(),'wa-direct-')),'fixture.db');
 let s=new Store(path);s.chat('fixture','Fictício');let api=new Service(s,'demo');
 await assert.rejects(api.execute('send_message',{request_id:randomUUID(),chat_id:'fixture',text:'Fictício'}));
 s.policy('fixture','read_only');await assert.rejects(api.execute('send_message',{request_id:randomUUID(),chat_id:'fixture',text:'Fictício'}));
 s.policy('fixture','draft_and_send');let calls=0;api.drafts.sender={newId:randomUUID,send:async()=>{calls++;}};
 const pending=await api.execute('send_message',{request_id:randomUUID(),chat_id:'fixture',text:'Fictício'});assert.equal(pending.approval_required,true);assert.equal(pending.state,'draft');assert.equal(calls,0);
 s.policy('fixture','auto_send');assert.equal(api.drafts.status(String(pending.id)).state,'revoked');s.close();
 s=new Store(path);api=new Service(s,'demo');assert.equal(s.autoSend('fixture'),true);
 api.drafts.sender={newId:randomUUID,send:async()=>{calls++;throw Error('falha fictícia');}};
 const unknown=await api.execute('send_message',{request_id:randomUUID(),chat_id:'fixture',text:'Fictício'});assert.equal(unknown.state,'unknown');assert.equal(calls,1);
 await assert.rejects(api.drafts.send(String(unknown.id),true));assert.equal(calls,1);
 const draft=api.drafts.create('fixture','Fictício',60);s.policy('fixture','read_only');await assert.rejects(api.drafts.send(draft.id,true));
 s.policy('fixture','draft_and_send');assert.equal(s.autoSend('fixture'),false);await assert.rejects(api.drafts.send(draft.id,true));
 const pendingAgain=await api.execute('send_message',{request_id:randomUUID(),chat_id:'fixture',text:'Fictício'});assert.equal(pendingAgain.approval_required,true);assert.equal(calls,1);
 assert.throws(()=>s.policy('fixture','invalid'));s.close();
});

test('send_message via MCP stdio respeita envio direto e não aceita autorização do modelo',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'wa-direct-mcp-'));mkdirSync(join(dir,'demo'));const store=new Store(join(dir,'demo','store.db'));store.chat('fixture','Fictício');store.policy('fixture','auto_send');store.close();
 const transport=new StdioClientTransport({command:process.execPath,args:[resolve('dist/cli.js'),'serve'],env:{...process.env,WA_MODE:'demo',WA_DATA_DIR:dir} as Record<string,string>,stderr:'pipe'});
 const client=new Client({name:'direct-test',version:'1'});
 try{await client.connect(transport);
  assert.equal((await client.callTool({name:'send_message',arguments:{request_id:randomUUID(),chat_id:'fixture',text:'Fictício',approved:true}})).isError,true);
  const result=await client.callTool({name:'send_message',arguments:{request_id:randomUUID(),chat_id:'fixture',text:'Fictício'}});assert.equal(result.structuredContent?.state,'submitted');assert.equal(result.structuredContent?.approval_required,false);
  assert.equal((await client.callTool({name:'send_message',arguments:{request_id:randomUUID(),chat_id:'blocked',text:'Fictício'}})).isError,true);
 }finally{await client.close();}
});
