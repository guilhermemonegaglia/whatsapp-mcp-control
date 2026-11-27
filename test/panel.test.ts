import { test } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import { mkdtempSync,writeFileSync,unlinkSync,rmdirSync,readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/store.js';
import { Service,schemas } from '../src/service.js';
import { startPanel,type PanelConnection } from '../src/panel.js';
import { panelOrigin } from '../src/panel-network.js';
import {WhatsAppSession} from '../src/wa-session.js';
import {auth as waAuth} from '../src/auth.js';
import {validateBackup} from '../src/restore.js';

const password='Fixture-password-at-least-ten!';
async function fixture(dataDir?:string,network?:{origin:string;allowLan:boolean},bootstrap=false,storePath=':memory:'){
 const origin=network?.origin??'http://127.0.0.1:8787',host=new URL(origin).host;
 const store=new Store(storePath);store.chat('fixture','<script>nome não confiável</script>');store.chat('blocked','Bloqueado');store.policy('fixture','draft_and_send');
 const api=new Service(store,bootstrap?'real':'demo');let starts=0;
 if(bootstrap){const credentials=waAuth(store);credentials.state.creds.me={id:'15550001111:1@s.whatsapp.net',name:'Conta fictícia'};credentials.save();}
 const connection:PanelConnection={start(){starts++;},stop(){},qr:()=> 'QR-FICTICIO-SEM-CONTA',sync:async()=>({mode:'demo'}),...(bootstrap?{bootstrap(backup:string){new WhatsAppSession(store).prepare(backup);},rollback(){new WhatsAppSession(store).rollback();}}:{})};
 const panel=await startPanel(api,{host:'127.0.0.1',port:0,origin,password,dataDir,allowLan:network?.allowLan},connection);
 const port=(panel.server.address() as AddressInfo).port;
 const http=(path:string,options:{method?:string;data?:unknown;raw?:Buffer;cookie?:string;csrf?:string;origin?:string;host?:string}={})=>new Promise<{status:number;headers:import('node:http').IncomingHttpHeaders;text:string;buffer:Buffer;json:any}>((resolve,reject)=>{
  const data=options.raw??(options.data===undefined?undefined:JSON.stringify(options.data));
  const req=request({host:'127.0.0.1',port,path,method:options.method??(data===undefined?'GET':'POST'),headers:{Host:options.host??host,Origin:options.origin??origin,...(data===undefined?{}:{'Content-Type':options.raw?'application/octet-stream':'application/json'}),...(options.cookie?{Cookie:options.cookie}:{}),...(options.csrf?{'X-CSRF-Token':options.csrf}:{})}},res=>{
   const chunks:Buffer[]=[];res.on('data',c=>chunks.push(c));res.on('end',()=>{const buffer=Buffer.concat(chunks),text=buffer.toString();let json;try{json=JSON.parse(text);}catch{}resolve({status:res.statusCode!,headers:res.headers,text,buffer,json});});
  });req.on('error',reject);req.end(data);
 });
 const login=async()=>{const result=await http('/api/login',{data:{password}});assert.equal(result.status,200);return {cookie:result.headers['set-cookie']![0].split(';')[0],csrf:result.json.csrf};};
 return {store,api,panel,http,login,starts:()=>starts,close(){panel.close();store.close();}};
}

test('painel: carga inicial exige operador, backup consistente e confirmação; retorno preserva dados',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'wa-bootstrap-panel-')),f=await fixture(dir,undefined,true);try{
  const previous=String(f.store.db.prepare("SELECT value FROM auth WHERE id='creds'").get()!.value);
  assert.equal((await f.http('/api/history/bootstrap')).status,401);
  assert.equal((await f.http('/api/history/bootstrap',{data:{confirmation:'SINCRONIZAR 200'}})).status,401);
  const auth=await f.login();assert.equal((await f.http('/api/history/bootstrap',auth)).json.available,true);
  assert.equal((await f.http('/api/history/bootstrap',{cookie:auth.cookie,data:{confirmation:'SINCRONIZAR 200'}})).status,403);
  assert.equal((await f.http('/api/history/bootstrap',{...auth,origin:'http://evil.test',data:{confirmation:'SINCRONIZAR 200'}})).status,403);
  assert.equal((await f.http('/api/history/bootstrap',{...auth,data:{confirmation:'x'}})).status,400);
  const prepared=await f.http('/api/history/bootstrap',{...auth,data:{confirmation:'SINCRONIZAR 200'}});assert.equal(prepared.status,200);assert.equal(prepared.json.pending,true);
  const backups=readdirSync(join(dir,'restore')).filter(name=>name.startsWith('before-history-'));assert.equal(backups.length,1);assert.equal(validateBackup(join(dir,'restore',backups[0])).session_saved,true);
  assert.equal((await f.http('/api/history/bootstrap',{...auth,data:{confirmation:'SINCRONIZAR 200'}})).status,409);
  assert.equal((await f.http('/api/history/rollback',{cookie:auth.cookie,data:{confirmation:'RESTAURAR SESSAO'}})).status,403);
  assert.equal((await f.http('/api/history/rollback',{...auth,data:{confirmation:'RESTAURAR SESSAO'}})).status,200);
  assert.equal(new WhatsAppSession(f.store).current().namespace,'');assert.equal(String(f.store.db.prepare("SELECT value FROM auth WHERE id='creds'").get()!.value),previous);assert.equal(f.store.allowed('fixture'),true);assert.equal(f.store.allowed('blocked'),false);
  assert.equal(Object.keys(schemas).some(name=>/bootstrap|rollback|pair/.test(name)),false);
  const chats=await f.http('/api/chats',auth);assert.equal(chats.json.items.find((row:any)=>row.id==='fixture').history.target,200);assert.equal(chats.json.items.find((row:any)=>row.id==='blocked').history,null);
 }finally{f.close();}
});

test('painel: autenticação, origem, CSRF, QR protegido, logout e limites',async()=>{
 const f=await fixture();try{
  assert.equal((await f.http('/')).status,200);
  assert.equal((await f.http('/api/chats')).status,401);assert.equal((await f.http('/api/qr')).status,401);
  assert.equal((await f.http('/api/login',{data:{password},host:'evil.test'})).status,403);
  assert.equal((await f.http('/api/login',{data:{password},origin:'http://evil.test'})).status,403);
  const auth=await f.login();const result=await f.http('/api/chats',auth);assert.equal(result.status,200);assert.equal(result.json.items.length,2);
  assert.ok(result.headers['content-security-policy']);assert.equal(result.headers['cache-control'],'no-store');
  assert.equal((await f.http('/api/policy',{cookie:auth.cookie,data:{chat_id:'blocked',policy:'auto_send'}})).status,403);
  assert.equal((await f.http('/api/policy',{...auth,origin:'http://evil.test',data:{chat_id:'blocked',policy:'auto_send'}})).status,403);
  assert.equal(f.store.allowed('blocked'),false);
  const qr=await f.http('/api/qr',auth);assert.equal(qr.status,200);assert.equal(qr.headers['content-type'],'image/png');
  assert.equal((await f.http('/api/connect',{...auth,data:{}})).status,200);assert.equal(f.starts(),1);
  assert.equal((await f.http('/api/login',{data:{password:'x'.repeat(21000)}})).status,413);
  assert.equal((await f.http('/api/logout',{...auth,data:{}})).status,200);
  assert.equal((await f.http('/api/chats',auth)).status,401);
 }finally{f.close();}
});

test('painel: política e aprovação do operador sem expor aprovação ao MCP',async()=>{
 const f=await fixture();try{
  const auth=await f.login();let calls=0;f.api.drafts.sender={newId:randomUUID,send:async()=>{calls++;}};
  const draft=await f.api.execute('draft_message',{chat_id:'fixture',text:'Texto exato fictício'});const id=String(draft.id);
  assert.equal((await f.http('/api/drafts',auth)).json.items[0].text,'Texto exato fictício');
  assert.equal((await f.http('/api/drafts/approve',{...auth,data:{draft_id:id,confirmation:randomUUID()}})).status,400);
  assert.equal((await f.http('/api/drafts/approve',{...auth,data:{draft_id:id,confirmation:id}})).status,200);assert.equal(calls,0);
  const sent=await f.http('/api/drafts/send',{...auth,data:{draft_id:id,confirmation:id}});assert.equal(sent.json.state,'submitted');assert.equal(calls,1);
  assert.equal((await f.http('/api/drafts/send',{...auth,data:{draft_id:id,confirmation:id}})).status,409);assert.equal(calls,1);
  assert.equal((await f.http('/api/policy',{...auth,data:{chat_id:'fixture',policy:'off'}})).status,200);
  assert.equal((await f.http('/api/drafts',auth)).json.items.length,0);
  assert.equal((await f.http('/api/drafts/approve',{...auth,data:{draft_id:id,confirmation:id}})).status,409);
  assert.equal((await f.http('/api/policy',{...auth,data:{chat_id:'fixture',policy:'auto_send'}})).status,200);
  assert.equal(f.store.autoSend('fixture'),true);
 }finally{f.close();}
});

test('painel: bloqueia excesso de tentativas e configuração pública HTTP',async()=>{
 const f=await fixture();try{
  for(let i=0;i<5;i++)assert.equal((await f.http('/api/login',{data:{password:'incorreta'}})).status,401);
  assert.equal((await f.http('/api/login',{data:{password}})).status,429);
  await assert.rejects(startPanel(f.api,{host:'0.0.0.0',port:0,origin:'http://public.example',password}));
 }finally{f.close();}
});

test('painel: aplica os mesmos requisitos da senha ao iniciar',async()=>{
 const store=new Store(':memory:'),service=new Service(store,'demo');
 try{
  for(const weak of ['abcdefghi!','ABCDEFGHI!','Abcdefghi1'])await assert.rejects(startPanel(service,{host:'127.0.0.1',port:0,origin:'http://127.0.0.1:8787',password:weak}));
  const panel=await startPanel(service,{host:'127.0.0.1',port:0,origin:'http://127.0.0.1:8787',password:'Abcdefghi!'});panel.close();
 }finally{store.close();}
});

test('rede local: exige habilitação explícita e aceita apenas IPv4 privado ou loopback',()=>{
 for(const origin of ['http://10.0.0.1:8790','http://172.16.0.1:8790','http://172.31.255.254:8790','http://192.168.1.10:8790']){
  assert.throws(()=>panelOrigin(origin));assert.equal(panelOrigin(origin,true).origin,origin);
 }
 for(const origin of ['http://8.8.8.8:8790','http://0.0.0.0:8790','http://172.15.0.1:8790','http://172.32.0.1:8790','http://169.254.1.2:8790','http://example.com:8790','http://192.168.1.10.evil.test:8790','http://user:secret@192.168.1.10:8790','http://192.168.1.10:8790/','http://192.168.1.10:8790?x=1'])assert.throws(()=>panelOrigin(origin,true));
 assert.equal(panelOrigin('http://127.0.0.1:8790').hostname,'127.0.0.1');
});

test('rede local: login no Origin configurado, sem relaxar Host, Origin, sessão ou CSRF',async()=>{
 const f=await fixture(undefined,{origin:'http://192.168.1.10:8790',allowLan:true});
 try{
  assert.equal((await f.http('/')).status,200);assert.equal((await f.http('/api/status')).status,401);
  assert.equal((await f.http('/',{host:'192.168.1.11:8790'})).status,403);
  assert.equal((await f.http('/api/login',{origin:'http://192.168.1.11:8790',data:{password}})).status,403);
  assert.equal((await f.http('/api/login',{origin:'http://evil.test',data:{password}})).status,403);
  const auth=await f.login();assert.equal((await f.http('/api/status',auth)).status,200);
  assert.equal((await f.http('/api/settings',{cookie:auth.cookie,data:{timezone:'UTC',draft_ttl_seconds:900,page_limit:50}})).status,403);
  assert.equal((await f.http('/api/logout',{...auth,data:{}})).status,200);
 }finally{f.close();}
});

test('painel avançado: preferências validadas, filtros, atividade privada e revogação de sessão',async()=>{
 const f=await fixture();try{
  for(const path of ['/api/overview','/api/settings','/api/system','/api/sessions','/api/activity'])assert.equal((await f.http(path)).status,401);
  const auth=await f.login(),other=await f.login();
  const prefs={language:'pt-BR',timezone:'UTC',history_sync_time:'04:15',draft_ttl_seconds:120,page_limit:1};
  assert.equal((await f.http('/api/settings',{cookie:auth.cookie,data:prefs})).status,403);
  assert.equal((await f.http('/api/settings',{...auth,data:{...prefs,page_limit:101}})).status,400);
  assert.equal((await f.http('/api/settings',{...auth,data:{...prefs,history_sync_time:'24:00'}})).status,400);
  assert.equal((await f.http('/api/settings',{...auth,data:{...prefs,unexpected:true}})).status,400);
  assert.deepEqual((await f.http('/api/settings',{...auth,data:prefs})).json,prefs);
  assert.deepEqual(f.store.settings(),prefs);
  const draft=await f.api.execute('draft_message',schemas.draft_message.parse({chat_id:'fixture',text:'TEXTO-PRIVADO-FICTICIO'}));
  assert.equal(Number(draft.expires)-Number(draft.created),120000);
  const explicit=await f.api.execute('draft_message',{chat_id:'fixture',text:'Outro fictício',ttl_seconds:300});
  assert.equal(Number(explicit.expires)-Number(explicit.created),300000);
  f.store.chat('fixture@g.us','GRUPO-PRIVADO-FICTICIO');f.store.policy('fixture@g.us','auto_send');
  assert.equal((f.api.call('list_chats',{limit:100}).items as unknown[]).length,1);
  assert.equal((await f.http('/api/chats?kind=group&policy=auto_send',auth)).json.items[0].id,'fixture@g.us');
  assert.equal((await f.http('/api/chats?kind=group&policy=off',auth)).json.items.length,0);
  assert.equal((await f.http('/api/chats?kind=invalid',auth)).status,400);
  const activity=await f.http('/api/activity',auth);
  assert.ok(activity.json.items.some((r:any)=>r.event==='draft_created'));
  assert.ok(!activity.text.includes('TEXTO-PRIVADO-FICTICIO'));assert.ok(!activity.text.includes('GRUPO-PRIVADO-FICTICIO'));assert.ok(!activity.text.includes(password));
  for(let i=0;i<60;i++)f.store.audit('mcp','read_messages');
  const first=(await f.http('/api/activity?source=mcp',auth)).json;
  const next=(await f.http('/api/activity?source=mcp&cursor='+first.next_cursor,auth)).json;
  assert.equal(first.items.length,50);assert.equal(next.items.length,10);assert.ok(first.items.at(-1).id>next.items[0].id);
  const system=(await f.http('/api/system',auth)).json;assert.equal(system.mcp_remote,false);assert.equal(system.mcp_stdio,false);assert.ok(system.migrations.includes(5));
  assert.equal((await f.http('/api/overview',auth)).json.counts.chats,3);
  const list=(await f.http('/api/sessions',auth)).json.items;assert.equal(list.length,2);assert.ok(!JSON.stringify(list).includes(auth.csrf));
  const otherId=list.find((s:any)=>!s.current).id;
  assert.equal((await f.http('/api/sessions/revoke',{...auth,data:{session_id:otherId}})).status,200);
  assert.equal((await f.http('/api/settings',other)).status,401);assert.equal((await f.http('/api/settings',auth)).status,200);
 }finally{f.close();}
});

test('painel: backup maior que 16 MB usa o volume privado e remove a cópia temporária',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'wa-large-backup-')),f=await fixture(dir,undefined,false,join(dir,'source.db'));
 try{
  f.store.db.prepare('INSERT INTO metadata VALUES(?,?)').run('large-fixture','x'.repeat(17*1024*1024));
  f.store.chat('fixture','SÉRIE QUÍMICA');const auth=await f.login();
  assert.equal((await f.http('/api/chats?search='+encodeURIComponent('série química'),auth)).json.items.length,1);
  const result=await f.http('/api/backup',{...auth,data:{confirmation:'EXPORTAR'}});assert.equal(result.status,200);assert.ok(result.buffer.length>16*1024*1024);
  assert.equal(result.buffer[18],1);assert.equal(result.buffer[19],1); // Standalone SQLite file; no WAL is required.
  const file=join(dir,'exported.db');writeFileSync(file,result.buffer);assert.equal(validateBackup(file).version,5);
  // Cleanup may finish on the next event-loop turn after the response ends.
  for(let attempt=0;attempt<20&&readdirSync(join(dir,'restore')).length;attempt++)await new Promise(resolve=>setTimeout(resolve,10));
  assert.deepEqual(readdirSync(join(dir,'restore')),[]);
 }finally{f.close();}
});

test('painel avançado: backup autenticado restaura banco, sessão fictícia e configurações',async()=>{
 const f=await fixture(),dir=mkdtempSync(join(tmpdir(),'wa-panel-test-')),file=join(dir,'restore.db');
 try{
  const auth=await f.login();
  f.store.db.prepare('INSERT INTO auth VALUES(?,?)').run('creds','fake-session-only');
  f.store.message('fixture','fake-provider','fake-sender',1234,'Mensagem fictícia no backup');
  f.store.saveSettings({timezone:'UTC',draft_ttl_seconds:180,page_limit:20});
  assert.equal((await f.http('/api/backup',{data:{confirmation:'EXPORTAR'}})).status,401);
  assert.equal((await f.http('/api/backup',{cookie:auth.cookie,data:{confirmation:'EXPORTAR'}})).status,403);
  assert.equal((await f.http('/api/backup',{...auth,data:{confirmation:'outro'}})).status,400);
  const result=await f.http('/api/backup',{...auth,data:{confirmation:'EXPORTAR'}});
  assert.equal(result.status,200);assert.equal(result.headers['content-type'],'application/octet-stream');
  assert.ok(result.headers['content-disposition']?.includes('attachment'));assert.equal(result.headers['cache-control'],'no-store');
  writeFileSync(file,result.buffer);const restored=new Store(file);
  try{
   assert.equal(restored.db.prepare('PRAGMA integrity_check').get()!.integrity_check,'ok');
   assert.equal(restored.db.prepare('SELECT value FROM auth').get()!.value,'fake-session-only');
   assert.equal(restored.db.prepare('SELECT text FROM messages').get()!.text,'Mensagem fictícia no backup');
   assert.equal(restored.settings().page_limit,20);assert.equal(restored.allowed('fixture'),true);
  }finally{restored.close();}
  const diagnostic=await f.http('/api/diagnostics',{...auth,data:{}});assert.equal(diagnostic.json.integrity,true);assert.equal(diagnostic.json.foreign_keys,true);
 }finally{f.close();try{unlinkSync(file);}catch{}try{rmdirSync(dir);}catch{}}
});

test('importação HTTP: autenticação, vínculo à sessão, confirmação, cancelamento e banco ativo preservado',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'wa-import-http-')),f=await fixture(dir);
 try{
  const auth=await f.login(),other=await f.login();
  const exported=await f.http('/api/backup',{...auth,data:{confirmation:'EXPORTAR'}});
  assert.equal((await f.http('/api/backup/import',{raw:exported.buffer})).status,401);
  assert.equal((await f.http('/api/backup/import',{cookie:auth.cookie,raw:exported.buffer})).status,403);
  assert.equal((await f.http('/api/backup/import',{...auth,origin:'http://evil.test',raw:exported.buffer})).status,403);
  assert.equal((await f.http('/api/backup/import',{...auth,raw:Buffer.from('not a database')})).status,400);
  const staged=await f.http('/api/backup/import',{...auth,raw:exported.buffer});assert.equal(staged.status,200);assert.equal(staged.json.summary.chats,2);
  const input={import_id:staged.json.import_id,confirmation:'RESTAURAR'};
  assert.equal((await f.http('/api/backup/restore',{...other,data:input})).status,409);
  assert.equal((await f.http('/api/backup/restore',{...auth,data:{...input,confirmation:'errado'}})).status,400);
  assert.equal((await f.http('/api/backup/import-status',auth)).json.pending,null);
  assert.equal((await f.http('/api/backup/restore',{...auth,data:input})).status,200);
  assert.ok((await f.http('/api/backup/import-status',auth)).json.pending);
  assert.equal(f.store.db.prepare('SELECT count(*) n FROM chats').get()!.n,2);
  assert.equal((await f.http('/api/backup/import',{...auth,raw:exported.buffer})).status,409);
  assert.equal((await f.http('/api/backup/cancel',{...auth,data:{confirmation:'CANCELAR'}})).status,200);
  assert.equal((await f.http('/api/backup/import-status',auth)).json.pending,null);
  const again=await f.http('/api/backup/import',{...auth,raw:exported.buffer});
  assert.equal((await f.http('/api/backup/discard',{...other,data:{import_id:again.json.import_id}})).status,404);
  assert.equal((await f.http('/api/backup/discard',{...auth,data:{import_id:again.json.import_id}})).status,200);
 }finally{f.close();}
});

test('painel: aplicação em lote exige operador, CSRF, Origin, schema e confirmação',async()=>{
 const f=await fixture();try{
  for(let i=0;i<60;i++)f.store.chat('bulk-'+i,'Fictício');f.store.chat('fixture@g.us','Grupo fictício');
  const input={policy:'auto_send',include_groups:false,include_future:true,confirmation:'APLICAR_A_TODAS'};
  assert.equal((await f.http('/api/policy/bulk')).status,401);
  assert.equal((await f.http('/api/policy/bulk',{data:input})).status,401);
  const auth=await f.login();assert.equal((await f.http('/api/policy/bulk',auth)).json.counts.contacts,62);
  assert.equal((await f.http('/api/policy/bulk',{cookie:auth.cookie,data:input})).status,403);
  assert.equal((await f.http('/api/policy/bulk',{...auth,origin:'http://evil.test',data:input})).status,403);
  assert.equal((await f.http('/api/policy/bulk',{...auth,data:{...input,confirmation:'outro'}})).status,400);
  assert.equal((await f.http('/api/policy/bulk',{...auth,data:{...input,search:'alguma'}})).status,400);
  assert.equal(f.store.allowed('blocked'),false);
  const result=await f.http('/api/policy/bulk',{...auth,data:input});assert.equal(result.status,200);assert.equal(result.json.updated,62);assert.equal(f.store.autoSend('bulk-59'),true);assert.equal(f.store.autoSend('fixture@g.us'),false);
  f.store.chat('novo');assert.equal(f.store.autoSend('novo'),true);f.store.policy('novo','off');f.store.chat('novo','Atualizado');assert.equal(f.store.allowed('novo'),false);
  assert.ok(!Object.keys(schemas).some(name=>name.includes('policy')));
 }finally{f.close();}
});

test('painel: idioma exige login/Origin/CSRF, aceita português e inglês e preserva outras preferências',async()=>{
 const f=await fixture();try{
  assert.equal((await f.http('/api/settings/language',{data:{language:'en'}})).status,401);
  const auth=await f.login();f.store.saveSettings({timezone:'UTC',draft_ttl_seconds:300,page_limit:17});
  assert.equal((await f.http('/api/settings/language',{cookie:auth.cookie,data:{language:'en'}})).status,403);
  assert.equal((await f.http('/api/settings/language',{...auth,origin:'http://evil.test',data:{language:'en'}})).status,403);
  assert.equal((await f.http('/api/settings/language',{...auth,data:{language:'fr'}})).status,400);
  assert.equal((await f.http('/api/settings/language',{...auth,data:{language:'en',page_limit:100}})).status,400);
  const english=await f.http('/api/settings/language',{...auth,data:{language:'en'}});assert.deepEqual(english.json,{language:'en',timezone:'UTC',history_sync_time:'03:00',draft_ttl_seconds:300,page_limit:17});
  assert.equal((await f.http('/api/settings',auth)).json.language,'en');
  assert.equal((await f.http('/api/settings/language',{...auth,data:{language:'pt-BR'}})).json.language,'pt-BR');
  assert.equal((await f.http('/i18n.js')).headers['content-type'],'text/javascript; charset=utf-8');
 }finally{f.close();}
});
