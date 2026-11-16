import { createServer,type IncomingMessage,type ServerResponse } from 'node:http';
import { readFileSync } from 'node:fs';
import { randomBytes,scryptSync,timingSafeEqual,createHash } from 'node:crypto';
import { z } from 'zod';
import QRCode from 'qrcode';
import { Service } from './service.js';
import { connect } from './whatsapp.js';
import { syncMetadata,type MetadataSource } from './metadata.js';
import { StartupError } from './errors.js';

export interface PanelConnection {
 start(pair:boolean):void; stop():void; qr():string|undefined;
 sync():Promise<unknown>;
}
export function panelConnection(service:Service):PanelConnection {
 let stop:(()=>void)|undefined,source:MetadataSource|undefined,qrValue:string|undefined,qrTime=0,syncing=false;
 return {
  start(pair){
   if(service.mode==='demo')return;
   if(['open','connecting'].includes(service.state))throw Error('Conexão já ativa');
   stop?.();source=undefined;qrValue=undefined;
   stop=connect(service,pair,state=>{if(['open','close','closed','logged_out','retries_exhausted'].includes(state)){qrValue=undefined;source=undefined;}},undefined,value=>{qrValue=value;qrTime=Date.now();},current=>{source=current;});
  },
  stop(){stop?.();stop=undefined;source=undefined;qrValue=undefined;},
  qr(){return Date.now()-qrTime<45000?qrValue:undefined;},
  async sync(){
   if(service.mode==='demo')return {mode:'demo',coverage:'Somente contatos fictícios.'};
   if(!source||service.state!=='open'||syncing)throw Error('Conexão indisponível ou consulta em andamento');
   syncing=true;
   const task=syncMetadata(service.store,source).finally(()=>{syncing=false;});
   let timer:NodeJS.Timeout|undefined;
   try{return await Promise.race([task,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Prazo excedido')),90000);timer.unref();})]);}
   finally{clearTimeout(timer);}
  }
 };
}
type Config={host:string;port:number;origin:string;password:string};
type Session={csrf:string;expires:number};
class HttpError extends Error {constructor(public status:number,message:string){super(message);}}
const assetNames={'/':'index.html','/app.js':'app.js','/style.css':'style.css'} as const;
const key=(s:string)=>createHash('sha256').update(s).digest('hex');
async function body(req:IncomingMessage):Promise<unknown>{
 if(req.headers['content-type']?.split(';')[0]!=='application/json')throw new HttpError(415,'Use JSON.');
 return new Promise((resolve,reject)=>{
  const chunks:Buffer[]=[];let size=0,exceeded=false;
  req.on('data',(chunk:Buffer)=>{size+=chunk.length;if(size>20000){if(!exceeded)reject(new HttpError(413,'Solicitação muito grande.'));exceeded=true;chunks.length=0;}else if(!exceeded)chunks.push(chunk);});
  req.on('end',()=>{if(exceeded)return;try{resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));}catch{reject(new HttpError(400,'JSON inválido.'));}});
  req.on('error',()=>reject(new HttpError(400,'Solicitação interrompida.')));
 });
}
export async function startPanel(service:Service,config:Config,connection=panelConnection(service)){
 const origin=new URL(config.origin);
 if(origin.origin!==config.origin||origin.protocol!=='http:'||!['127.0.0.1','localhost','[::1]'].includes(origin.hostname))throw Error('Painel desta etapa exige Origin HTTP local.');
 if(!['127.0.0.1','::1','0.0.0.0'].includes(config.host))throw Error('Bind inválido.');
 z.string().min(16).max(256).parse(config.password);
 const salt=randomBytes(32),passwordHash=scryptSync(config.password,salt,32);
 const sessions=new Map<string,Session>();
 let windowStart=Date.now(),attempts=0,requests=0;
 const json=(res:ServerResponse,status:number,value:unknown)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(value));};
 const server=createServer({maxHeaderSize:8192,requestTimeout:15000,headersTimeout:10000},(req,res)=>{void (async()=>{
  res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('X-Frame-Options','DENY');res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  if(req.headers.host!==origin.host)throw new HttpError(403,'Host inválido.');
  if(Date.now()-windowStart>60000){windowStart=Date.now();attempts=0;requests=0;}
  if(++requests>1000)throw new HttpError(429,'Limite de solicitações; aguarde um minuto.');
  const path=(req.url??'').split('?')[0];
  if(req.method==='GET'&&path in assetNames){
   const name=assetNames[path as keyof typeof assetNames];const data=readFileSync(new URL(`../web/${name}`,import.meta.url));
   res.writeHead(200,{'Content-Type':name.endsWith('.js')?'text/javascript; charset=utf-8':name.endsWith('.css')?'text/css; charset=utf-8':'text/html; charset=utf-8'});res.end(data);return;
  }
  if(req.method==='POST'&&req.headers.origin!==origin.origin)throw new HttpError(403,'Origem inválida.');
  if(req.method==='POST'&&path==='/api/login'){
   if(++attempts>5)throw new HttpError(429,'Muitas tentativas; aguarde um minuto.');
   const input=z.strictObject({password:z.string().max(256)}).parse(await body(req));
   if(!timingSafeEqual(passwordHash,scryptSync(input.password,salt,32)))throw new HttpError(401,'Senha incorreta.');
   for(const [id,session] of sessions)if(session.expires<Date.now())sessions.delete(id);
   if(sessions.size>=10)sessions.delete(sessions.keys().next().value!);
   const token=randomBytes(32).toString('hex'),session={csrf:randomBytes(32).toString('hex'),expires:Date.now()+8*3600000};sessions.set(key(token),session);
   res.setHeader('Set-Cookie',`wa_panel=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800`);json(res,200,{csrf:session.csrf});return;
  }
  const token=req.headers.cookie?.match(/(?:^|;\s*)wa_panel=([a-f0-9]{64})(?:;|$)/)?.[1];
  const session=token?sessions.get(key(token)):undefined;
  if(!session||session.expires<Date.now())throw new HttpError(401,'Entre no painel.');
  if(req.method==='POST'&&req.headers['x-csrf-token']!==session.csrf)throw new HttpError(403,'Confirmação de sessão inválida.');
  if(req.method==='GET'&&path==='/api/session'){json(res,200,{csrf:session.csrf});return;}
  if(req.method==='POST'&&path==='/api/logout'){sessions.delete(key(token!));res.setHeader('Set-Cookie','wa_panel=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');json(res,200,{ok:true});return;}
  if(req.method==='GET'&&path==='/api/status'){json(res,200,{...service.call('connection_status',{}),qr_available:!!connection.qr()});return;}
  if(req.method==='GET'&&path==='/api/qr'){
   const qr=connection.qr();if(!qr)throw new HttpError(404,'Nenhum QR ativo.');
   const png=await QRCode.toBuffer(qr,{type:'png',width:320,margin:4});res.writeHead(200,{'Content-Type':'image/png'});res.end(png);return;
  }
  if(req.method==='GET'&&path==='/api/chats'){
   const query=new URL(req.url!,config.origin).searchParams;
   const cursor=z.string().max(200).parse(query.get('cursor')??''),search=z.string().max(200).parse(query.get('search')??'');
   const rows=service.store.db.prepare("SELECT id,name,CASE WHEN EXISTS(SELECT 1 FROM direct_send d WHERE d.chat=chats.id) THEN 'auto_send' ELSE policy END AS policy FROM chats WHERE id>? AND (instr(lower(name),lower(?))>0 OR instr(id,?)>0) ORDER BY id LIMIT 51").all(cursor,search,search);
   json(res,200,{items:rows.slice(0,50),next_cursor:rows.length>50?rows[49].id:null});return;
  }
  if(req.method==='GET'&&path==='/api/drafts'){
   const rows=service.store.db.prepare("SELECT d.id,d.chat,c.name,d.text,d.created,d.expires,d.state FROM drafts d JOIN chats c ON c.id=d.chat WHERE c.policy!='off' ORDER BY d.created DESC,d.id DESC LIMIT 100").all();json(res,200,{items:rows});return;
  }
  if(req.method==='POST'){
   if(path==='/api/policy'){
    const a=z.strictObject({chat_id:z.string().min(1).max(200),policy:z.enum(['off','read_only','draft_and_send','auto_send'])}).parse(await body(req));service.store.policy(a.chat_id,a.policy);json(res,200,{ok:true});return;
   }
   if(['/api/drafts/approve','/api/drafts/revoke','/api/drafts/send'].includes(path)){
    const a=z.strictObject({draft_id:z.string().uuid(),confirmation:z.string().uuid()}).parse(await body(req));if(a.draft_id!==a.confirmation)throw new HttpError(400,'Confirmação inválida.');
    service.drafts.status(a.draft_id);
    if(path.endsWith('/approve'))service.drafts.approve(a.draft_id);
    else if(path.endsWith('/revoke'))service.drafts.revoke(a.draft_id);
    else {json(res,200,await service.drafts.send(a.draft_id));return;}
    json(res,200,service.drafts.status(a.draft_id));return;
   }
   if(path==='/api/connect'){connection.start(true);json(res,200,{ok:true});return;}
   if(path==='/api/sync'){json(res,200,await connection.sync());return;}
  }
  throw new HttpError(404,'Página não encontrada.');
 })().catch(error=>{
  if(res.headersSent){res.end();return;}
  json(res,error instanceof HttpError?error.status:error instanceof z.ZodError?400:409,{error:error instanceof HttpError?error.message:'Operação indisponível. Confira conexão, política, estado e validade do rascunho.'});
 });});
 server.maxConnections=50;server.setTimeout(100000);
 await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(config.port,config.host,()=>{server.off('error',reject);resolve();});});
 if(service.mode==='real')try{connection.start(false);}catch(error){if(error instanceof StartupError&&error.code==='SESSION_REQUIRED')service.state='pairing_required';else{server.close();throw error;}}
 return {server,close(){connection.stop();sessions.clear();server.closeAllConnections();server.close();}};
}
