import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join,resolve } from 'node:path';
import { Store } from '../src/store.js';
import { Service } from '../src/service.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { spawnSync } from 'node:child_process';
import { auth,requireLinkedIdentity } from '../src/auth.js';
import { StartupError,startupDiagnostic } from '../src/errors.js';
test('sessão QR com identidade pode retomar mesmo sem registered; erros não vazam conteúdo',()=>{
 const creds=auth(new Store(':memory:')).state.creds;
 assert.throws(()=>requireLinkedIdentity(creds),{code:'SESSION_REQUIRED'});
 creds.me={id:'ficticio@s.whatsapp.net',name:'Fictício'};
 creds.registered=false;
 assert.doesNotThrow(()=>requireLinkedIdentity(creds));
 assert.equal(startupDiagnostic(new StartupError('OWNER_LOCKED')).code,'OWNER_LOCKED');
 assert.equal(startupDiagnostic(new Error('CONTEÚDO PRIVADO')).code,'UNEXPECTED');
 assert.ok(!JSON.stringify(startupDiagnostic(new Error('CONTEÚDO PRIVADO'))).includes('CONTEÚDO PRIVADO'));
});
import { ingestMessage } from '../src/ingest.js';
import { syncMetadata,type MetadataSource } from '../src/metadata.js';
test('LID bloqueado é diagnosticado sem herdar autorização do telefone',()=>{
 const s=new Store(':memory:');const api=new Service(s,'demo');
 s.chat('phone@s.whatsapp.net','Contato fictício');s.policy('phone@s.whatsapp.net','read_only');
 s.db.prepare('INSERT INTO aliases VALUES(?,?)').run('fake@lid','phone@s.whatsapp.net');
 const message={key:{remoteJid:'fake@lid',id:'x',fromMe:true},message:{conversation:'oi fictício'}};
 assert.equal(ingestMessage(api,message),'blocked_linked_identity');
 assert.equal(s.allowed('fake@lid'),false);
 assert.equal(s.db.prepare('SELECT count(*) n FROM messages').get()!.n,0);
 assert.equal(s.operatorAliases()[0].counterpart_id,'fake@lid');
 assert.throws(()=>api.call('read_messages',{chat_id:'fake@lid'}));
 s.policy('fake@lid','read_only');
 assert.equal(ingestMessage(api,message),'text_stored');
 assert.equal((api.call('read_messages',{chat_id:'fake@lid'}).items as unknown[]).length,1);
 s.policy('fake@lid','off');assert.equal(ingestMessage(api,message),'blocked_linked_identity');s.close();
});
test('sincronização explícita cadastra grupos sem autorizar ou persistir participantes e mensagens',async()=>{
 const store=new Store(':memory:');const calls:string[]=[];
 const source:MetadataSource={resyncAppState:async()=>{calls.push('app');store.chat('contato-ficticio','Contato');},groupFetchAllParticipating:async()=>{calls.push('groups');return {group:{id:'grupo@g.us',subject:'Grupo fictício',participants:['não persistir']}};}};
 const result=await syncMetadata(store,source);assert.equal(result.app_state_ok,true);assert.equal(result.groups_ok,true);assert.equal(result.chats_registered,2);assert.deepEqual(calls,['app','groups']);
 assert.equal(store.allowed('grupo@g.us'),false);assert.deepEqual(new Service(store,'demo').call('list_chats',{}).items,[]);
 assert.equal(store.db.prepare('SELECT count(*) n FROM messages').get()!.n,0);
 source.resyncAppState=async()=>{throw Error('dado privado');};
 const partial=await syncMetadata(store,source);assert.equal(partial.app_state_ok,false);assert.equal(partial.groups_ok,true);assert.ok(!JSON.stringify(partial).includes('dado privado'));store.close();
});
test('eventos cadastram metadados sem texto e respeitam autorização',()=>{
 const store=new Store(':memory:');const api=new Service(store,'demo');
 ingestMessage(api,{key:{remoteJid:'grupo@g.us',id:'media'},pushName:'Participante fictício',message:{imageMessage:{}}});
 assert.deepEqual({...store.db.prepare('SELECT * FROM chats').get()},{id:'grupo@g.us',name:'',policy:'off'});
 ingestMessage(api,{key:{remoteJid:'grupo@g.us',id:'texto'},message:{conversation:'não autorizado'}});
 assert.equal(store.db.prepare('SELECT count(*) n FROM messages').get()!.n,0);
 assert.deepEqual(api.call('list_chats',{}).items,[]);
 store.policy('grupo@g.us','read_only');
 ingestMessage(api,{key:{remoteJid:'grupo@g.us',id:'autorizado'},messageTimestamp:10,message:{conversation:'texto fictício'}});
 assert.equal((api.call('read_messages',{chat_id:'grupo@g.us'}).items as unknown[]).length,1);
 store.close();
});
test('políticas, candidatos, paginação, deduplicação e exclusão',()=>{
 const s=new Store(':memory:');const api=new Service(s,'demo');
 for(const id of ['a','b','c'])s.chat(id,'João');
 s.message('c','secret','x',1,'segredo');assert.equal(s.db.prepare('SELECT count(*) n FROM messages').get()!.n,0);
 s.policy('a','read_only');s.policy('b','read_only');
 s.message('a','old','x',10,'antiga');s.message('a','new','x',20,'nova');
 const latest=api.call('read_messages',{chat_id:'a',limit:1});
 assert.equal((latest.items as {text:string}[])[0].text,'nova');
 assert.equal((api.call('read_messages',{chat_id:'a',limit:1,cursor:latest.next_cursor}).items as {text:string}[])[0].text,'antiga');
 s.remove('a');
 assert.equal((api.call('search_contacts',{query:'João'}).items as unknown[]).length,2);
 assert.throws(()=>api.call('read_messages',{chat_id:'c'}),/indisponível/);
 s.message('a','1','x',1,'reunião');s.message('a','1','x',1,'reunião editada');
 assert.equal((api.call('search_messages',{query:'reunião'}).items as unknown[]).length,1);
 const p=api.call('list_chats',{limit:1});assert.ok(p.next_cursor);
 assert.equal((api.call('list_chats',{limit:1,cursor:p.next_cursor}).items as {id:string}[])[0].id,'b');
 assert.throws(()=>api.call('search_contacts',{query:'x',cursor:p.next_cursor}));
 s.policy('a','off');assert.equal((api.call('search_messages',{query:'reunião'}).items as unknown[]).length,0);
 s.policy('a','read_only');s.remove('a','1');assert.equal((api.call('read_messages',{chat_id:'a'}).items as unknown[]).length,0);s.close();
});
test('pesquisas encontram maiúsculas acentuadas sem incluir conversas bloqueadas',()=>{
 const store=new Store(':memory:');try{
  store.chat('allowed','SÉRIE QUÍMICA');store.policy('allowed','read_only');store.message('allowed','m','sender',1,'AVALIAÇÃO DE QUÍMICA');
  store.chat('blocked','SÉRIE QUÍMICA');const api=new Service(store,'real');
  assert.equal((api.call('search_contacts',{query:'série química'}).items as unknown[]).length,1);
  assert.equal((api.call('search_messages',{query:'avaliação de química'}).items as unknown[]).length,1);
 }finally{store.close();}
});

test('credenciais e chaves persistem com serialização binária',async()=>{
 const path=join(mkdtempSync(join(tmpdir(),'wa-auth-')),'test.db');let s=new Store(path);let a=auth(s);
 a.save();await a.state.keys.set({'pre-key':{'1':{public:Buffer.from([1,2]),private:Buffer.from([3,4])}}});
 const key=Buffer.from(a.state.creds.noiseKey.public);s.close();s=new Store(path);a=auth(s);
 assert.deepEqual(Buffer.from(a.state.creds.noiseKey.public),key);
 assert.deepEqual(Buffer.from((await a.state.keys.get('pre-key',['1']))['1'].public),Buffer.from([1,2]));s.close();
});
test('MCP real por stdio: descoberta, schemas e chamada demo',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'wa-mcp-'));
 const transport=new StdioClientTransport({command:process.execPath,args:[resolve('dist/cli.js'),'serve'],env:{...process.env,WA_MODE:'demo',WA_DATA_DIR:dir} as Record<string,string>,stderr:'pipe'});
 const client=new Client({name:'test',version:'1'});
 try{await client.connect(transport);const list=(await client.listTools()).tools;assert.equal(list.length,11);assert.ok(!list.some(t=>t.name.includes('approve')&&t.name!=='send_approved_draft'));
 const second=spawnSync(process.execPath,[resolve('dist/cli.js'),'chats'],{env:{...process.env,WA_MODE:'demo',WA_DATA_DIR:dir},encoding:'utf8'});assert.equal(second.status,1);assert.equal(second.stdout,'');assert.equal(JSON.parse(second.stderr.trim()).code,'OWNER_LOCKED');
 const r=await client.callTool({name:'connection_status',arguments:{}});assert.equal(r.structuredContent?.mode,'demo');
 const chats=await client.callTool({name:'list_chats',arguments:{}});assert.deepEqual(chats.structuredContent?.items,[]);
 const bad=await client.callTool({name:'list_chats',arguments:{limit:101}});assert.equal(bad.isError,true);
 }finally{await client.close();}
 const recorded=new Store(join(dir,'demo','store.db'));
 try{const events=recorded.db.prepare("SELECT event FROM activity WHERE source='mcp'").all();assert.ok(events.some(e=>e.event==='connection_status'));assert.ok(events.some(e=>e.event==='list_chats'));}finally{recorded.close();}
});
