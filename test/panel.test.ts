import { test } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import { Store } from '../src/store.js';
import { Service } from '../src/service.js';
import { startPanel,type PanelConnection } from '../src/panel.js';

const password='fixture-password-at-least-sixteen';
async function fixture(){
 const store=new Store(':memory:');store.chat('fixture','<script>nome não confiável</script>');store.chat('blocked','Bloqueado');store.policy('fixture','draft_and_send');
 const api=new Service(store,'demo');let starts=0;
 const connection:PanelConnection={start(){starts++;},stop(){},qr:()=> 'QR-FICTICIO-SEM-CONTA',sync:async()=>({mode:'demo'})};
 const panel=await startPanel(api,{host:'127.0.0.1',port:0,origin:'http://127.0.0.1:8787',password},connection);
 const port=(panel.server.address() as AddressInfo).port;
 const http=(path:string,options:{method?:string;data?:unknown;cookie?:string;csrf?:string;origin?:string;host?:string}={})=>new Promise<{status:number;headers:import('node:http').IncomingHttpHeaders;text:string;json:any}>((resolve,reject)=>{
  const data=options.data===undefined?undefined:JSON.stringify(options.data);
  const req=request({host:'127.0.0.1',port,path,method:options.method??(data===undefined?'GET':'POST'),headers:{Host:options.host??'127.0.0.1:8787',Origin:options.origin??'http://127.0.0.1:8787',...(data===undefined?{}:{'Content-Type':'application/json'}),...(options.cookie?{Cookie:options.cookie}:{}),...(options.csrf?{'X-CSRF-Token':options.csrf}:{})}},res=>{
   const chunks:Buffer[]=[];res.on('data',c=>chunks.push(c));res.on('end',()=>{const text=Buffer.concat(chunks).toString();let json;try{json=JSON.parse(text);}catch{}resolve({status:res.statusCode!,headers:res.headers,text,json});});
  });req.on('error',reject);req.end(data);
 });
 const login=async()=>{const result=await http('/api/login',{data:{password}});assert.equal(result.status,200);return {cookie:result.headers['set-cookie']![0].split(';')[0],csrf:result.json.csrf};};
 return {store,api,panel,http,login,starts:()=>starts,close(){panel.close();store.close();}};
}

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
