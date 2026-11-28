import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer,request} from 'node:http';
import {randomBytes,createHash} from 'node:crypto';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {startRemoteMcp,remoteOrigin} from '../src/mcp-http.js';
import {Store} from '../src/store.js';
import {Service} from '../src/service.js';
import {startPanel} from '../src/panel.js';
import {queueRestore,applyPendingRestore} from '../src/restore.js';

const password='Fixture-Remote-Password!',callback='https://chatgpt.com/connector_platform_oauth_redirect';
async function fixture(authFile=':memory:',accountFile=':memory:'){
 const reservation=createServer();await new Promise<void>(resolve=>reservation.listen(0,'127.0.0.1',resolve));const port=(reservation.address() as {port:number}).port;await new Promise<void>(resolve=>reservation.close(()=>resolve()));
 const origin='http://127.0.0.1:'+port,store=new Store(accountFile),service=new Service(store,'demo');service.state='demo';
 store.chat('fixture-allowed','Contato fictício');store.policy('fixture-allowed','read_only');store.chat('fixture-blocked','Privado fictício');
 const config={host:'127.0.0.1' as const,port,publicOrigin:origin,authFile,password,redirectUris:[callback]};
 const remote=await startRemoteMcp(service,config);
 const call=async(path:string,data?:unknown,headers:Record<string,string>={})=>{
  const form=data instanceof URLSearchParams;return fetch(origin+path,{method:data===undefined?'GET':'POST',redirect:'manual',headers:{...(data===undefined?{}:{'Content-Type':form?'application/x-www-form-urlencoded':'application/json'}),...headers},body:data===undefined?undefined:form?data:JSON.stringify(data)});
 };
 const register=async()=>{const res=await call('/register',{client_name:'Fixture <script>name</script>',redirect_uris:[callback],token_endpoint_auth_method:'none',grant_types:['authorization_code','refresh_token'],response_types:['code'],scope:'whatsapp'});assert.equal(res.status,201);return await res.json();};
 const begin=async(clientId:string)=>{
  const verifier=randomBytes(32).toString('base64url'),challenge=createHash('sha256').update(verifier).digest('base64url');
  const response=await call('/authorize?'+new URLSearchParams({client_id:clientId,redirect_uri:callback,response_type:'code',code_challenge:challenge,code_challenge_method:'S256',state:'fixture-state',scope:'whatsapp',resource:remote.url}));
  assert.equal(response.status,200);assert.equal(response.headers.get('referrer-policy'),'same-origin');
  const formAction=response.headers.get('content-security-policy')!.split(';').map(s=>s.trim()).find(s=>s.startsWith('form-action'));
  assert.equal(formAction,"form-action 'self' https://chatgpt.com");
  const html=await response.text();assert.ok(html.includes('&lt;script&gt;name&lt;/script&gt;'));assert.ok(!html.includes('<script>name'));
  const body={request:html.match(/name="request" value="([^"]+)"/)![1],csrf:html.match(/name="csrf" value="([^"]+)"/)![1],password,approve:'yes'};
  const cookie=response.headers.get('set-cookie')!.split(';')[0];return {body,cookie,verifier};
 };
 const authorize=async(clientId:string)=>{const flow=await begin(clientId),res=await call('/consent',new URLSearchParams(flow.body),{Origin:origin,Cookie:flow.cookie});assert.equal(res.status,303);const url=new URL(res.headers.get('location')!);assert.equal(url.searchParams.get('state'),'fixture-state');assert.equal(url.searchParams.get('iss'),origin+'/');return {...flow,code:url.searchParams.get('code')!};};
 const exchange=(clientId:string,code:string,verifier:string,resource=remote.url)=>call('/token',new URLSearchParams({grant_type:'authorization_code',client_id:clientId,code,code_verifier:verifier,redirect_uri:callback,resource}));
 return {store,service,remote,origin,config,call,register,begin,authorize,exchange,close(){remote.close();store.close();}};
}

test('MCP HTTP: valida HTTPS, Host/Origin, discovery, limites e isolamento administrativo',async()=>{
 assert.throws(()=>remoteOrigin('http://example.com'));assert.throws(()=>remoteOrigin('https://example.com'));assert.throws(()=>remoteOrigin('https://example.com/path',true));assert.equal(remoteOrigin('https://example.com',true).protocol,'https:');
 const f=await fixture();try{
  const unauthorized=await f.call('/mcp',{});assert.equal(unauthorized.status,401);assert.match(unauthorized.headers.get('www-authenticate')!,/oauth-protected-resource\/mcp/);
  const metadata=await (await f.call('/.well-known/oauth-authorization-server')).json();assert.equal(metadata.authorization_response_iss_parameter_supported,true);assert.deepEqual(metadata.code_challenge_methods_supported,['S256']);
  const resource=await (await f.call('/.well-known/oauth-protected-resource/mcp')).json();assert.equal(resource.resource,f.remote.url);
  assert.equal((await f.call('/api/backup')).status,404);assert.equal((await f.call('/api/policy/bulk',{})).status,404);
  assert.equal((await f.call('/mcp',{}, {Origin:'https://evil.example'})).status,403);
  const badHost=await new Promise<number>(resolve=>{const req=request(f.origin+'/healthz',{headers:{Host:'evil.example'}},res=>{res.resume();resolve(res.statusCode!);});req.end();});assert.equal(badHost,403);
  assert.equal((await f.call('/register',{redirect_uris:['https://evil.example/cb'],token_endpoint_auth_method:'none'})).status,400);
  assert.equal((await f.call('/register',{redirect_uris:[callback],token_endpoint_auth_method:'none',client_name:'x'.repeat(20000)})).status,413);
 }finally{f.close();}
});

test('OAuth + MCP real HTTP: consentimento, PKCE, audience, políticas, rotação e revogação',async()=>{
 const f=await fixture();try{
  const client=await f.register(),flow=await f.begin(client.client_id);
  assert.equal((await f.call('/consent',new URLSearchParams(flow.body),{Cookie:flow.cookie,Origin:'https://evil.example'})).status,403);
  assert.equal((await f.call('/consent',new URLSearchParams(flow.body),{Cookie:flow.cookie,Origin:'null'})).status,403);
  assert.equal((await f.call('/consent',new URLSearchParams({...flow.body,csrf:'invalid'}),{Cookie:flow.cookie,Origin:f.origin})).status,400);
  assert.equal((await f.call('/consent',new URLSearchParams({...flow.body,password:'wrong'}),{Cookie:flow.cookie,Origin:f.origin})).status,400);
  const approved=await f.call('/consent',new URLSearchParams(flow.body),{Cookie:flow.cookie,Origin:f.origin});assert.equal(approved.status,303);
  assert.equal((await f.call('/consent',new URLSearchParams(flow.body),{Cookie:flow.cookie,Origin:f.origin})).status,400);
  const code=new URL(approved.headers.get('location')!).searchParams.get('code')!;
  assert.equal((await f.exchange(client.client_id,code,randomBytes(32).toString('base64url'))).status,400);
  assert.equal((await f.exchange(client.client_id,code,flow.verifier,'https://evil.example/mcp')).status,400);
  const exchanged=await f.exchange(client.client_id,code,flow.verifier);assert.equal(exchanged.status,200);const tokens=await exchanged.json();
  assert.equal((await f.exchange(client.client_id,code,flow.verifier)).status,400);
  const sdk=new Client({name:'fixture-http-client',version:'1'}),transport=new StreamableHTTPClientTransport(new URL(f.remote.url),{requestInit:{headers:{Authorization:'Bearer '+tokens.access_token}}});
  try{
   await sdk.connect(transport);const tools=await sdk.listTools();assert.ok(tools.tools.some(t=>t.name==='send_message'));assert.ok(!tools.tools.some(t=>/allow|approve|revoke|policy/.test(t.name)&&t.name!=='send_approved_draft'));
   const status=await sdk.callTool({name:'connection_status',arguments:{}});assert.equal((status.structuredContent as {mode:string}).mode,'demo');
   const chats=await sdk.callTool({name:'list_chats',arguments:{}});assert.ok(JSON.stringify(chats).includes('Contato fictício'));assert.ok(!JSON.stringify(chats).includes('Privado fictício'));
   const blocked=await sdk.callTool({name:'read_messages',arguments:{chat_id:'fixture-blocked'}});assert.equal(blocked.isError,true);
   assert.equal((await f.call('/mcp',{},{Authorization:'Bearer '+tokens.access_token,Accept:'application/json, text/event-stream'})).status,400);
   assert.equal((await f.call('/mcp',{a:'x'.repeat(25000)},{Authorization:'Bearer '+tokens.access_token})).status,413);
  }finally{await sdk.close();}
  const other=await f.register();const refresh=(token:string,id=client.client_id)=>f.call('/token',new URLSearchParams({grant_type:'refresh_token',client_id:id,refresh_token:token,resource:f.remote.url}));
  assert.equal((await refresh(tokens.refresh_token,other.client_id)).status,400);
  const refreshed=await refresh(tokens.refresh_token);assert.equal(refreshed.status,200);const next=await refreshed.json();assert.notEqual(next.access_token,tokens.access_token);
  assert.equal((await refresh(tokens.refresh_token)).status,400);await assert.rejects(()=>f.remote.oauth.verifyAccessToken(next.access_token));
  const again=await f.authorize(client.client_id),newTokens=await (await f.exchange(client.client_id,again.code,again.verifier)).json();
  const family=f.remote.oauth.connections()[0];f.remote.oauth.revoke(family.id);await assert.rejects(()=>f.remote.oauth.verifyAccessToken(newTokens.access_token));
 }finally{f.close();}
});

test('OAuth: persistência, expiração e revogação ao trocar senha/origem/modo',async()=>{
 const file=join(mkdtempSync(join(tmpdir(),'fixture-oauth-')),'oauth.db');const f=await fixture(file);
 try{
  const client=await f.register(),flow=await f.authorize(client.client_id);const tokens=await (await f.exchange(client.client_id,flow.code,flow.verifier)).json();
  const {McpOAuth}=await import('../src/mcp-oauth.js');f.remote.close();
  let auth=new McpOAuth(file,new URL(f.origin),new URL(f.origin+'/mcp'),password,[callback],'demo');await auth.verifyAccessToken(tokens.access_token);
  auth.db.prepare("UPDATE oauth_grants SET value=json_set(value,'$.expires',1) WHERE kind='access'").run();await assert.rejects(()=>auth.verifyAccessToken(tokens.access_token));auth.close();
  auth=new McpOAuth(file,new URL(f.origin),new URL(f.origin+'/mcp'),password,[callback],'real');await assert.rejects(()=>auth.verifyAccessToken(tokens.access_token));assert.equal(auth.connections().length,0);auth.close();
 }finally{f.store.close();}
});

test('painel: conexões OAuth exigem sessão; revogação exige Origin/CSRF e bloqueia MCP',async()=>{
 const f=await fixture(),panelOrigin='http://127.0.0.1:8787';
 const panel=await startPanel(f.service,{host:'127.0.0.1',port:0,origin:panelOrigin,password,remote:f.remote});
 const panelPort=(panel.server.address() as {port:number}).port;
 const call=(path:string,data?:unknown,headers:Record<string,string>={})=>new Promise<{status:number;headers:Record<string,any>;json:any}>((resolve,reject)=>{const req=request({host:'127.0.0.1',port:panelPort,path,method:data===undefined?'GET':'POST',headers:{Host:'127.0.0.1:8787',Origin:panelOrigin,'Content-Type':'application/json',...headers}},res=>{let body='';res.on('data',c=>body+=c);res.on('end',()=>resolve({status:res.statusCode!,headers:res.headers,json:JSON.parse(body)}));});req.on('error',reject);req.end(data===undefined?undefined:JSON.stringify(data));});
 try{
  const client=await f.register(),flow=await f.authorize(client.client_id),tokens=await (await f.exchange(client.client_id,flow.code,flow.verifier)).json();
  assert.equal((await call('/api/remote')).status,401);
  const login=await call('/api/login',{password});assert.equal(login.status,200);const auth={Cookie:login.headers['set-cookie'][0].split(';')[0],'X-CSRF-Token':login.json.csrf};
  const list=await call('/api/remote',undefined,auth);assert.equal(list.status,200);assert.equal(list.json.enabled,true);assert.equal(list.json.url,f.remote.url);assert.equal(list.json.items.length,1);assert.ok(!JSON.stringify(list.json).includes(tokens.access_token));
  const id=list.json.items[0].id;
  assert.equal((await call('/api/remote/revoke',{id},{...auth,'X-CSRF-Token':''})).status,403);
  assert.equal((await call('/api/remote/revoke',{id},{...auth,Origin:'https://evil.example'})).status,403);
  assert.equal((await call('/api/remote/revoke',{id},auth)).status,200);await assert.rejects(()=>f.remote.oauth.verifyAccessToken(tokens.access_token));
  assert.equal((await call('/api/remote',undefined,auth)).json.items.length,0);
 }finally{panel.close();f.close();}
});

test('OAuth: importação invalida acessos mesmo sem abrir OAuth no primeiro reinício',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'fixture-restore-oauth-')),file=join(dir,'store.db'),authFile=join(dir,'oauth.db');
 const f=await fixture(authFile,file);let closed=false;
 try{
  const client=await f.register(),flow=await f.authorize(client.client_id),tokens=await (await f.exchange(client.client_id,flow.code,flow.verifier)).json();
  f.close();closed=true;
  const incoming=join(dir,'incoming.db'),source=new Store(incoming);source.chat('new-account','Outra conta fictícia');source.close();
  queueRestore(dir,incoming,'demo');assert.equal(await applyPendingRestore(dir,'demo'),true);
  // Simulate stopping here, or restoring while remote MCP is disabled.
  assert.equal(await applyPendingRestore(dir,'demo'),false);
  const store=new Store(file),service=new Service(store,'demo');
  const remote=await startRemoteMcp(service,f.config);
  try{
   await assert.rejects(()=>remote.oauth.verifyAccessToken(tokens.access_token));
   await assert.rejects(()=>remote.oauth.exchangeRefreshToken(client,tokens.refresh_token,undefined,new URL(remote.url)));
   assert.equal(remote.oauth.connections().length,0);
   assert.ok(store.db.prepare("SELECT value FROM metadata WHERE id='oauth_account_generation'").get());
  }finally{remote.close();store.close();}
 }finally{if(!closed)f.close();}
});

test('OAuth: limpa cadastros vencidos sem perder acessos, consentimentos ou códigos em andamento',async()=>{
 const f=await fixture();try{
  const register=()=>f.remote.oauth.clientsStore.registerClient({client_name:'Fixture <script>name</script>',redirect_uris:[callback],token_endpoint_auth_method:'none',scope:'whatsapp'});
  const active=register(),flow=await f.authorize(active.client_id),tokens=await (await f.exchange(active.client_id,flow.code,flow.verifier)).json();
  const pending=register();await f.begin(pending.client_id);
  const codeClient=register(),codeFlow=await f.authorize(codeClient.client_id);
  for(let n=3;n<100;n++)register();assert.throws(register,/Limite/);
  f.remote.oauth.db.prepare("UPDATE oauth_clients SET value=json_set(value,'$.client_id_issued_at',?)").run(Math.floor(Date.now()/1000)-3601);
  const fresh=register();assert.equal(f.remote.oauth.db.prepare('SELECT count(*) n FROM oauth_clients').get()!.n,4);
  assert.ok(f.remote.oauth.clientsStore.getClient(fresh.client_id));assert.ok(f.remote.oauth.clientsStore.getClient(pending.client_id));
  await f.remote.oauth.verifyAccessToken(tokens.access_token);
  assert.equal((await f.exchange(codeClient.client_id,codeFlow.code,codeFlow.verifier)).status,200);
 }finally{f.close();}
});

test('consentimento: diferencia cookie, confirmação, senha e expiração sem vazar segredos',async()=>{
 const f=await fixture();try{
  const client=await f.register(),flow=await f.begin(client.client_id);
  const missing=await f.call('/consent',new URLSearchParams(flow.body),{Origin:f.origin});assert.equal(missing.status,400);assert.match(await missing.text(),/cookie/);
  const mismatch=await f.call('/consent',new URLSearchParams({...flow.body,csrf:'invalid'}),{Origin:f.origin,Cookie:flow.cookie});assert.equal(mismatch.status,400);assert.match(await mismatch.text(),/formulário/);
  const wrongPassword='Never-Display-This-Fixture!',wrong=await f.call('/consent',new URLSearchParams({...flow.body,password:wrongPassword}),{Origin:f.origin,Cookie:flow.cookie});assert.equal(wrong.status,400);const html=await wrong.text();assert.match(html,/senha foi recusada/);assert.match(html,/type="password"/);assert.ok(!html.includes(wrongPassword));assert.ok(!html.includes('value="'+password+'"'));
  const approved=await f.call('/consent',new URLSearchParams(flow.body),{Origin:f.origin,Cookie:flow.cookie});assert.equal(approved.status,303);
  const expired=await f.call('/consent',new URLSearchParams(flow.body),{Origin:f.origin,Cookie:flow.cookie});assert.equal(expired.status,400);assert.match(await expired.text(),/expirou/);
  const outcomes=f.store.db.prepare("SELECT outcome FROM activity WHERE event='remote_authorization_failed'").all().map(r=>r.outcome);assert.deepEqual(outcomes,['COOKIE_MISSING','CONFIRMATION_MISMATCH','PASSWORD_MISMATCH','FLOW_EXPIRED']);assert.ok(!JSON.stringify(outcomes).includes(wrongPassword));
 }finally{f.close();}
});

test('consentimento: variantes da rota não contornam as cinco tentativas',async t=>{
 t.mock.timers.enable({apis:['Date'],now:1800000000000});
 const f=await fixture();try{
  const client=await f.register(),flow=await f.begin(client.client_id);
  const wrong=new URLSearchParams({...flow.body,password:'Wrong-Fixture-Only!'}),headers={Cookie:flow.cookie,Origin:f.origin};
  for(let n=0;n<5;n++){const r=await f.call('/consent',wrong,headers);assert.equal(r.status,400);await r.text();}
  for(const route of ['/consent','/consent/','/CONSENT']){const r=await f.call(route,wrong,headers);assert.equal(r.status,429);await r.text();}
 }finally{f.close();t.mock.timers.reset();}
});

test('OAuth: falhas não gastam cota e clientes no mesmo proxy têm cotas de tokens separadas',async()=>{
 const f=await fixture();try{
  const first=await f.register(),firstFlow=await f.authorize(first.client_id);
  let tokens=await (await f.exchange(first.client_id,firstFlow.code,firstFlow.verifier)).json();
  const second=await f.register(),secondFlow=await f.authorize(second.client_id);
  const other=await (await f.exchange(second.client_id,secondFlow.code,secondFlow.verifier)).json();
  const refresh=(id:string,token:string)=>f.call('/token',new URLSearchParams({grant_type:'refresh_token',client_id:id,refresh_token:token,resource:f.remote.url}));
  for(let n=0;n<60;n++){
   const r=await refresh(n%2?first.client_id:`unknown-client-${n}`,'invalid-fixture-token');assert.equal(r.status,400);await r.text();
  }
  for(let n=0;n<49;n++){const r=await refresh(first.client_id,tokens.refresh_token);assert.equal(r.status,200);tokens=await r.json();}
  const limited=await refresh(first.client_id,tokens.refresh_token);assert.equal(limited.status,429);await limited.text();
  const independent=await refresh(second.client_id,other.refresh_token);assert.equal(independent.status,200);await independent.json();
  await f.remote.oauth.verifyAccessToken(tokens.access_token);
 }finally{f.close();}
});

test('OAuth: cadastro inválido não bloqueia registro legítimo atrás do mesmo proxy',async()=>{
 const f=await fixture();try{
  for(let n=0;n<25;n++){const r=await f.call('/register',{redirect_uris:['https://invalid.example/callback'],token_endpoint_auth_method:'none'});assert.equal(r.status,400);await r.text();}
  assert.ok((await f.register()).client_id);
 }finally{f.close();}
});
