import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync,mkdirSync,writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join,resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { Store } from '../src/store.js';
import { Service } from '../src/service.js';
import { acquireOwner } from '../src/owner.js';

test('queda forçada libera exclusividade e MCP reinicia sem apagar arquivos',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'wa-restart-'));mkdirSync(join(dir,'demo'));
 const store=new Store(join(dir,'demo','store.db'));store.chat('fixture','Fictício');store.policy('fixture','auto_send');store.message('fixture','m','sender',1,'Fictício');store.close();
 const env={...process.env,WA_MODE:'demo',WA_DATA_DIR:dir} as Record<string,string>;
 for(let i=0;i<3;i++){
  const client=new Client({name:'restart-test',version:'1'});
  const transport=new StdioClientTransport({command:process.execPath,args:[resolve('dist/cli.js'),'serve'],env,stderr:'pipe'});
  try{
   await client.connect(transport);
   const messages=await client.callTool({name:'read_messages',arguments:{chat_id:'fixture'}});assert.equal((messages.structuredContent?.items as unknown[]).length,1);
   const args={request_id:'11111111-1111-4111-8111-111111111111',chat_id:'fixture',text:'Envio fictício'};
   const sent=await client.callTool({name:'send_message',arguments:args});assert.equal(sent.structuredContent?.state,'submitted');assert.equal(sent.structuredContent?.replayed,i>0);
   const blocked=spawnSync(process.execPath,[resolve('dist/cli.js'),'chats'],{env,encoding:'utf8'});assert.equal(blocked.status,1);assert.ok(blocked.stderr.includes('OWNER_LOCKED'));
   if(i<2){const closed=new Promise<void>(r=>{client.onclose=r;});assert.ok(transport.pid);process.kill(transport.pid!,'SIGKILL');await closed;}
  }finally{await client.close();}
 }
 const check=new Store(join(dir,'demo','store.db'));assert.equal(check.db.prepare('SELECT count(*) n FROM drafts').get()!.n,1);check.close();
});

test('lock legado bloqueia sem apagar arquivos ou presumir processo morto',()=>{
 const dir=mkdtempSync(join(tmpdir(),'wa-legacy-'));writeFileSync(join(dir,'owner.lock'),'');
 assert.throws(()=>acquireOwner(dir),/owner.lock/);
});

test('mesma solicitação não duplica em concorrência, alteração, falha ou reinício',async()=>{
 const path=join(mkdtempSync(join(tmpdir(),'wa-idempotency-')),'fixture.db');let store=new Store(path);store.chat('fixture');store.chat('other');store.policy('fixture','auto_send');store.policy('other','auto_send');
 let api=new Service(store,'demo'),calls=0,release!:()=>void;
 api.drafts.sender={newId:randomUUID,send:async()=>{calls++;await new Promise<void>(r=>{release=r;});throw Error('Resposta perdida');}};
 const args={request_id:randomUUID(),chat_id:'fixture',text:'Fictício'};
 const pending=api.execute('send_message',args);
 const otherStore=new Store(path),otherApi=new Service(otherStore,'demo');
 otherApi.drafts.sender={newId:randomUUID,send:async()=>{calls++;}};
 const replay=await otherApi.execute('send_message',args);assert.equal(replay.state,'processing');assert.equal(replay.replayed,true);assert.equal(calls,1);otherStore.close();
 await assert.rejects(api.execute('send_message',{...args,text:'Alterado'}));await assert.rejects(api.execute('send_message',{...args,chat_id:'other'}));
 release();const unknown=await pending;assert.equal(unknown.state,'unknown');
 store.close();store=new Store(path);api=new Service(store,'demo');api.drafts.sender={newId:randomUUID,send:async()=>{calls++;}};
 const restored=await api.execute('send_message',args);assert.equal(restored.state,'unknown');assert.equal(restored.id,unknown.id);assert.equal(calls,1);
 store.policy('fixture','off');await assert.rejects(api.execute('send_message',args));store.policy('fixture','auto_send');assert.equal((await api.execute('send_message',args)).state,'unknown');
 const fresh=await api.execute('send_message',{...args,request_id:randomUUID()});assert.equal(fresh.state,'submitted');assert.equal(calls,2);
 await assert.rejects(api.execute('send_message',{chat_id:'fixture',text:'Sem chave'}));store.close();
});

test('repetição preserva rascunho único e não promove envio após mudar política',async()=>{
 const store=new Store(':memory:');store.chat('fixture');store.policy('fixture','draft_and_send');const api=new Service(store,'demo');
 const args={request_id:randomUUID(),chat_id:'fixture',text:'Fictício'};
 const first=await api.execute('send_message',args);assert.equal(first.approval_required,true);
 const replay=await api.execute('send_message',args);assert.equal(replay.id,first.id);
 store.policy('fixture','auto_send');const revoked=await api.execute('send_message',args);assert.equal(revoked.state,'revoked');store.close();
});
