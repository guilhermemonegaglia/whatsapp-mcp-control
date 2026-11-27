import { createServer,type IncomingMessage,type ServerResponse } from 'node:http';
import { readFileSync,existsSync,createReadStream } from 'node:fs';
import { mkdtemp,unlink,rmdir,chmod,open } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { backup,DatabaseSync } from 'node:sqlite';
import { randomBytes,scryptSync,timingSafeEqual,createHash,randomUUID } from 'node:crypto';
import { z } from 'zod';
import QRCode from 'qrcode';
import { Service } from './service.js';
import { connect } from './whatsapp.js';
import { syncMetadata,type MetadataSource } from './metadata.js';
import { StartupError } from './errors.js';
import { validatePanelPassword } from './panel-password.js';
import { panelOrigin } from './panel-network.js';
import { bulkPolicySchema } from './chat-policy.js';
import type { startRemoteMcp } from './mcp-http.js';
import { MAX_BACKUP_BYTES,validateBackup,restoreDirectory,pendingRestore,queueRestore,cancelRestore } from './restore.js';
import {WhatsAppSession} from './wa-session.js';

export interface PanelConnection {
 start(pair:boolean):void; stop():void; qr():string|undefined;
 sync():Promise<unknown>;
 bootstrap?(backup:string):void;rollback?():void;
}
export function panelConnection(service:Service,connector=connect):PanelConnection {
 let stop:(()=>void)|undefined,source:MetadataSource|undefined,qrValue:string|undefined,qrTime=0,syncing=false,watch:NodeJS.Timeout|undefined;
 const sessions=new WhatsAppSession(service.store);
 const shutdown=()=>{clearInterval(watch);stop?.();stop=undefined;source=undefined;qrValue=undefined;};
 const start=(pair:boolean)=>{
   if(service.mode==='demo')return;
   if(['open','connecting'].includes(service.state))throw Error('Conexão já ativa');
   shutdown();
   try{stop=connector(service,pair,state=>{if(['open','close','closed','logged_out','retries_exhausted','account_mismatch'].includes(state)){qrValue=undefined;source=undefined;}},undefined,value=>{qrValue=value;qrTime=Date.now();},current=>{source=current;});}
   finally{if(sessions.state().pending){watch=setInterval(()=>{if(sessions.expired()){shutdown();sessions.rollback();service.history.interrupt();try{start(false);}catch{service.state='pairing_required';}}},5000);watch.unref();}}
 };
 const idle=()=>{if(service.store.db.prepare("SELECT 1 FROM drafts WHERE state='processing'").get())throw Error('Aguarde o envio em processamento antes de trocar o vínculo.');};
 return {
  start,stop:shutdown,
  bootstrap(backup){idle();if(sessions.state().pending)throw Error('Já existe um pareamento pendente.');sessions.prepare(backup);shutdown();service.history.interrupt();start(true);},
  rollback(){idle();if(!sessions.status().can_rollback)throw Error('Não existe sessão anterior para restaurar.');shutdown();service.history.interrupt();sessions.rollback();start(false);},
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
type Config={host:string;port:number;origin:string;password:string;mcpStdio?:boolean;dataDir?:string;allowLan?:boolean;remote?:Awaited<ReturnType<typeof startRemoteMcp>>};
type Session={id:string;csrf:string;created:number;expires:number};
class HttpError extends Error {constructor(public status:number,message:string){super(message);}}
// Mantém a URL antiga dos atalhos do ZimaOS, servindo o mesmo PNG atualizado.
const assetNames={'/':'index.html','/app.js':'app.js','/i18n.js':'i18n.js','/style.css':'style.css','/icon.png':'icon.png','/icon.svg':'icon.png'} as const;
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
 const origin=panelOrigin(config.origin,config.allowLan);
 if(!['127.0.0.1','::1','0.0.0.0'].includes(config.host))throw Error('Bind inválido.');
 validatePanelPassword(config.password);
 const salt=randomBytes(32),passwordHash=scryptSync(config.password,salt,32);
 const sessions=new Map<string,Session>();
 const started=Date.now();let exporting=false,bootstrapping=false;
 let uploading=false;
 const uploads=new Map<string,{file:string;session:string;expires:number}>();
 const discardUpload=async(id:string)=>{const item=uploads.get(id);if(item){uploads.delete(id);await unlink(item.file).catch(()=>{});}};
 const expiry=setInterval(()=>{for(const [id,item]of uploads)if(item.expires<Date.now())void discardUpload(id);},60000);expiry.unref();
 const version=String(JSON.parse(readFileSync(new URL('../package.json',import.meta.url),'utf8')).version);
 const counts=()=>service.store.db.prepare(`SELECT
  (SELECT count(*) FROM chats) chats,
  (SELECT count(*) FROM chats WHERE policy!='off') authorized,
  (SELECT count(*) FROM direct_send) direct_send,
  (SELECT count(*) FROM messages WHERE deleted=0) messages,
  (SELECT count(*) FROM drafts WHERE state IN ('draft','approved') AND expires>?) pending,
  (SELECT count(*) FROM drafts WHERE state='unknown') unknown`).get(Date.now());
 service.store.audit('panel','panel_started');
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
   res.writeHead(200,{'Content-Type':name.endsWith('.js')?'text/javascript; charset=utf-8':name.endsWith('.css')?'text/css; charset=utf-8':name.endsWith('.png')?'image/png':'text/html; charset=utf-8'});res.end(data);return;
  }
  if(req.method==='POST'&&req.headers.origin!==origin.origin)throw new HttpError(403,'Origem inválida.');
  if(req.method==='POST'&&path==='/api/login'){
   if(++attempts>5)throw new HttpError(429,'Muitas tentativas; aguarde um minuto.');
   const input=z.strictObject({password:z.string().max(256)}).parse(await body(req));
   if(!timingSafeEqual(passwordHash,scryptSync(input.password,salt,32))){service.store.audit('panel','login','error');throw new HttpError(401,'Senha incorreta.');}
   for(const [id,session] of sessions)if(session.expires<Date.now())sessions.delete(id);
   if(sessions.size>=10)sessions.delete(sessions.keys().next().value!);
   const token=randomBytes(32).toString('hex'),session={id:randomUUID(),csrf:randomBytes(32).toString('hex'),created:Date.now(),expires:Date.now()+8*3600000};sessions.set(key(token),session);
   service.store.audit('panel','login');
   res.setHeader('Set-Cookie',`wa_panel=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800`);json(res,200,{csrf:session.csrf});return;
  }
  const token=req.headers.cookie?.match(/(?:^|;\s*)wa_panel=([a-f0-9]{64})(?:;|$)/)?.[1];
  const session=token?sessions.get(key(token)):undefined;
  if(!session||session.expires<Date.now())throw new HttpError(401,'Entre no painel.');
  if(req.method==='POST'&&req.headers['x-csrf-token']!==session.csrf)throw new HttpError(403,'Confirmação de sessão inválida.');
  if(req.method==='GET'&&path==='/api/session'){json(res,200,{csrf:session.csrf});return;}
  if(req.method==='GET'&&path==='/api/backup/import-status'){const pending=config.dataDir?pendingRestore(config.dataDir):null;json(res,200,{available:!!config.dataDir,pending:pending?{created:pending.created}:null,max_bytes:MAX_BACKUP_BYTES});return;}
  if(req.method==='POST'&&path==='/api/logout'){sessions.delete(key(token!));service.store.audit('panel','logout');res.setHeader('Set-Cookie','wa_panel=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');json(res,200,{ok:true});return;}
  if(req.method==='GET'&&path==='/api/overview'){
   json(res,200,{...service.call('connection_status',{}),started,uptime_seconds:Math.floor((Date.now()-started)/1000),counts:counts(),last_metadata_sync:service.store.db.prepare("SELECT value FROM metadata WHERE id='last_metadata_sync'").get()?.value??null});return;
  }
  if(req.method==='GET'&&path==='/api/settings'){json(res,200,service.store.settings());return;}
  if(req.method==='GET'&&path==='/api/system'){
   const db=service.store.db;
   json(res,200,{version,node:process.version,platform:process.platform,in_container:existsSync('/.dockerenv'),started,
    database_bytes:Number(db.prepare('PRAGMA page_count').get()!.page_count)*Number(db.prepare('PRAGMA page_size').get()!.page_size),
    migrations:db.prepare('SELECT version FROM migrations ORDER BY version').all().map(r=>r.version),
    session_saved:!!db.prepare("SELECT 1 FROM auth WHERE id='creds'").get(),
    mcp_stdio:config.mcpStdio??false,mcp_remote:!!config.remote,panel_origin:config.origin,counts:counts()});return;
  }
  if(req.method==='GET'&&path==='/api/remote'){
   json(res,200,{enabled:!!config.remote,url:config.remote?.url??null,items:config.remote?.oauth.connections()??[]});return;
  }
  if(req.method==='GET'&&path==='/api/sessions'){
   json(res,200,{items:[...sessions.values()].filter(s=>s.expires>Date.now()).map(s=>({id:s.id,created:s.created,expires:s.expires,current:s.id===session.id}))});return;
  }
  if(req.method==='GET'&&path==='/api/activity'){
   const q=new URL(req.url!,config.origin).searchParams;
   const cursor=z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER).parse(q.get('cursor')??Number.MAX_SAFE_INTEGER);
   const source=z.enum(['all','panel','mcp','server']).parse(q.get('source')??'all');
   const rows=service.store.db.prepare("SELECT id,time,source,event,outcome FROM activity WHERE id<? AND (?='all' OR source=?) ORDER BY id DESC LIMIT 51").all(cursor,source,source);
   json(res,200,{items:rows.slice(0,50),next_cursor:rows.length>50?rows[49].id:null});return;
  }
  if(req.method==='GET'&&path==='/api/status'){json(res,200,{...service.call('connection_status',{}),qr_available:!!connection.qr()});return;}
  if(req.method==='GET'&&path==='/api/history/bootstrap'){
   const counts=service.store.db.prepare("SELECT count(*) authorized,COALESCE(sum(CASE WHEN (SELECT count(*) FROM messages m WHERE m.chat=c.id AND m.deleted=0)>=200 THEN 1 ELSE 0 END),0) ready FROM chats c WHERE policy!='off'").get();
   json(res,200,{...new WhatsAppSession(service.store).status(),available:service.mode==='real'&&!!config.dataDir&&!!connection.bootstrap,counts});return;
  }
  if(req.method==='GET'&&path==='/api/qr'){
   const qr=connection.qr();if(!qr)throw new HttpError(404,'Nenhum QR ativo.');
   const png=await QRCode.toBuffer(qr,{type:'png',width:320,margin:4});res.writeHead(200,{'Content-Type':'image/png'});res.end(png);return;
  }
  if(req.method==='GET'&&path==='/api/chats'){
   const query=new URL(req.url!,config.origin).searchParams;
   const cursor=z.string().max(200).parse(query.get('cursor')??''),search=z.string().max(200).parse(query.get('search')??'');
   const policy=z.enum(['all','off','read_only','draft_and_send','auto_send']).parse(query.get('policy')??'all');
   const kind=z.enum(['all','group','contact']).parse(query.get('kind')??'all');
   const rows=service.store.db.prepare(`SELECT * FROM (SELECT id,name,CASE WHEN id LIKE '%@g.us' THEN 'group' ELSE 'contact' END AS kind,CASE WHEN EXISTS(SELECT 1 FROM direct_send d WHERE d.chat=chats.id) THEN 'auto_send' ELSE policy END AS policy FROM chats)
    WHERE id>? AND (instr(unicode_lower(name),unicode_lower(?))>0 OR instr(id,?)>0) AND (?='all' OR policy=?) AND (?='all' OR kind=?) ORDER BY id LIMIT 51`).all(cursor,search,search,policy,policy,kind,kind);
   json(res,200,{items:rows.slice(0,50).map(row=>({...row,history:row.policy==='off'?null:service.history.coverage(String(row.id))})),next_cursor:rows.length>50?rows[49].id:null});return;
  }
  if(req.method==='GET'&&path==='/api/policy/bulk'){json(res,200,service.store.bulkPolicyStatus());return;}
  if(req.method==='GET'&&path==='/api/drafts'){
   const rows=service.store.db.prepare("SELECT d.id,d.chat,c.name,d.text,d.created,d.expires,d.state FROM drafts d JOIN chats c ON c.id=d.chat WHERE c.policy!='off' ORDER BY d.created DESC,d.id DESC LIMIT 100").all();json(res,200,{items:rows});return;
  }
  if(req.method==='POST'){
   if(bootstrapping&&['/api/connect','/api/sync','/api/backup','/api/backup/import','/api/backup/restore','/api/backup/cancel','/api/history/rollback'].includes(path))throw new HttpError(409,'Aguarde a preparação do pareamento terminar.');
   if(path==='/api/remote/revoke'){
    const input=z.strictObject({id:z.string().uuid()}).parse(await body(req));config.remote?.oauth.revoke(input.id);service.store.audit('panel','remote_revoked');json(res,200,{ok:true});return;
   }
   if(path==='/api/settings/language'){
    const a=z.strictObject({language:z.enum(['pt-BR','en'])}).parse(await body(req));
    json(res,200,service.store.saveSettings({...service.store.settings(),language:a.language}));return;
   }
   if(path==='/api/backup/import'){
    if(!config.dataDir)throw new HttpError(409,'Importação indisponível nesta instância.');
    if(pendingRestore(config.dataDir))throw new HttpError(409,'Há uma importação confirmada. Reinicie o serviço ou cancele-a.');
    if(uploading||exporting)throw new HttpError(409,'Aguarde a transferência em andamento.');
    if(req.headers['content-type']!=='application/octet-stream')throw new HttpError(415,'Selecione um arquivo de backup .db.');
    const length=Number(req.headers['content-length']);if(Number.isFinite(length)&&length>MAX_BACKUP_BYTES)throw new HttpError(413,'O limite é 100 MB.');
    uploading=true;const id=randomUUID(),file=join(restoreDirectory(config.dataDir),`upload-${id}.db`);
    try{
     for(const [previous,item]of uploads)if(item.session===session.id)await discardUpload(previous);
     const fd=await open(file,'wx',0o600);let size=0;
     try{for await(const chunk of req){const data=Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk);size+=data.length;if(size>MAX_BACKUP_BYTES)throw new HttpError(413,'O limite é 100 MB.');await fd.writeFile(data);}await fd.sync();}finally{await fd.close();}
     let summary:ReturnType<typeof validateBackup>;
     try{summary=validateBackup(file);}catch{throw new HttpError(400,'Backup inválido ou incompatível. Use um .db exportado por esta versão do painel, íntegro e sem alterações de estrutura.');}
     uploads.set(id,{file,session:session.id,expires:Date.now()+15*60000});
     service.store.audit('panel','backup_validated');json(res,200,{import_id:id,summary,mode:service.mode});return;
    }catch(error){await unlink(file).catch(()=>{});throw error;}finally{uploading=false;}
   }
   if(path==='/api/backup/discard'){
    const a=z.strictObject({import_id:z.string().uuid()}).parse(await body(req));
    if(uploads.get(a.import_id)?.session!==session.id)throw new HttpError(404,'Importação não encontrada.');
    await discardUpload(a.import_id);json(res,200,{ok:true});return;
   }
   if(path==='/api/backup/restore'){
    if(!config.dataDir)throw new HttpError(409,'Importação indisponível nesta instância.');
    const a=z.strictObject({import_id:z.string().uuid(),confirmation:z.literal('RESTAURAR')}).parse(await body(req));
    const item=uploads.get(a.import_id);
    if(!item||item.session!==session.id||item.expires<Date.now())throw new HttpError(409,'Importação expirada. Selecione o arquivo novamente.');
    if(pendingRestore(config.dataDir))throw new HttpError(409,'Já existe uma importação confirmada.');
    queueRestore(config.dataDir,item.file,service.mode==='real'?'real':'demo');uploads.delete(a.import_id);
    service.store.audit('panel','backup_import_scheduled');json(res,200,{ok:true,restart_required:true});return;
   }
   if(path==='/api/backup/cancel'){
    if(!config.dataDir)throw new HttpError(409,'Importação indisponível nesta instância.');
    z.strictObject({confirmation:z.literal('CANCELAR')}).parse(await body(req));cancelRestore(config.dataDir);service.store.audit('panel','backup_import_cancelled');json(res,200,{ok:true});return;
   }
   if(path==='/api/settings'){json(res,200,service.store.saveSettings(await body(req)));return;}
   if(path==='/api/sessions/revoke'){
    const a=z.strictObject({session_id:z.string().uuid()}).parse(await body(req));
    for(const [id,s] of sessions)if(s.id===a.session_id)sessions.delete(id);
    service.store.audit('panel','session_revoked');json(res,200,{ok:true});return;
   }
   if(path==='/api/diagnostics'){
    z.strictObject({}).parse(await body(req));const db=service.store.db;
    const integrity=db.prepare('PRAGMA quick_check').all().every(r=>r.quick_check==='ok');
    const foreign_keys=db.prepare('PRAGMA foreign_key_check').all().length===0;
    service.store.audit('panel','diagnostics',integrity&&foreign_keys?'ok':'error');json(res,200,{integrity,foreign_keys,checked_at:Date.now()});return;
   }
   if(path==='/api/backup'){
    const a=z.strictObject({confirmation:z.literal('EXPORTAR')}).parse(await body(req));void a;
    if(exporting)throw new HttpError(409,'Já existe uma exportação em andamento.');exporting=true;
    let directory:string|undefined;
    try{
     directory=await mkdtemp(join(config.dataDir?restoreDirectory(config.dataDir):tmpdir(),'wa-panel-backup-'));
     const file=join(directory,'backup.db');await backup(service.store.db,file);
     if(process.platform!=='win32')await chmod(file,0o600);
     const check=new DatabaseSync(file);let valid=false;
     try{check.exec('PRAGMA journal_mode=DELETE;');valid=check.prepare('PRAGMA integrity_check').all().every(r=>r.integrity_check==='ok')&&check.prepare('PRAGMA foreign_key_check').all().length===0;}finally{check.close();}
     if(!valid)throw new HttpError(409,'Não foi possível validar o backup.');
     service.store.audit('panel','backup_exported');
     res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Disposition':`attachment; filename="whatsapp-mcp-control-${new Date().toISOString().slice(0,10)}.db"`});
     await pipeline(createReadStream(file),res);return;
    }finally{exporting=false;if(directory){for(const suffix of ['','-wal','-shm','-journal'])await unlink(join(directory,'backup.db'+suffix)).catch(()=>{});await rmdir(directory).catch(()=>{});}}
   }
   if(path==='/api/policy'){
    const a=z.strictObject({chat_id:z.string().min(1).max(200),policy:z.enum(['off','read_only','draft_and_send','auto_send'])}).parse(await body(req));service.store.policy(a.chat_id,a.policy);json(res,200,{ok:true});return;
   }
   if(path==='/api/policy/bulk'){
    const a=bulkPolicySchema.parse(await body(req));json(res,200,service.store.bulkPolicy(a.policy,a.include_groups,a.include_future));return;
   }
   if(['/api/drafts/approve','/api/drafts/revoke','/api/drafts/send'].includes(path)){
    const a=z.strictObject({draft_id:z.string().uuid(),confirmation:z.string().uuid()}).parse(await body(req));if(a.draft_id!==a.confirmation)throw new HttpError(400,'Confirmação inválida.');
    service.drafts.status(a.draft_id);
    if(path.endsWith('/approve'))service.drafts.approve(a.draft_id);
    else if(path.endsWith('/revoke'))service.drafts.revoke(a.draft_id);
    else {json(res,200,await service.drafts.send(a.draft_id));return;}
    json(res,200,service.drafts.status(a.draft_id));return;
   }
    if(path==='/api/history/bootstrap'){
     z.strictObject({confirmation:z.literal('SINCRONIZAR 200')}).parse(await body(req));
     if(service.mode!=='real'||!config.dataDir||!connection.bootstrap)throw new HttpError(409,'Sincronização inicial indisponível nesta instância.');
     if(bootstrapping||exporting||uploading||pendingRestore(config.dataDir)||new WhatsAppSession(service.store).status().pending)throw new HttpError(409,'Aguarde ou encerre a operação pendente antes de iniciar outro pareamento.');
     bootstrapping=true;const filename=`before-history-${randomUUID()}.db`,file=join(restoreDirectory(config.dataDir),filename);
     try{const fd=await open(file,'wx',0o600);await fd.close();await backup(service.store.db,file);await chmod(file,0o600);validateBackup(file);connection.bootstrap(filename);json(res,200,{ok:true,...new WhatsAppSession(service.store).status()});}
     finally{bootstrapping=false;}
     return;
    }
    if(path==='/api/history/rollback'){
     z.strictObject({confirmation:z.literal('RESTAURAR SESSAO')}).parse(await body(req));
     if(bootstrapping||!connection.rollback)throw new HttpError(409,'Restauração de vínculo indisponível.');
     connection.rollback();json(res,200,{ok:true,...new WhatsAppSession(service.store).status()});return;
    }
    if(path==='/api/connect'){connection.start(true);service.store.audit('panel','connection_requested');json(res,200,{ok:true});return;}
   if(path==='/api/sync'){const result=await connection.sync();service.store.db.prepare("INSERT INTO metadata VALUES('last_metadata_sync',?) ON CONFLICT(id) DO UPDATE SET value=excluded.value").run(new Date().toISOString());service.store.audit('panel','metadata_sync');json(res,200,result);return;}
  }
  throw new HttpError(404,'Página não encontrada.');
 })().catch(error=>{
  if(res.headersSent){res.end();return;}
  json(res,error instanceof HttpError?error.status:error instanceof z.ZodError?400:409,{error:error instanceof HttpError?error.message:'Operação indisponível. Confira conexão, política, estado e validade do rascunho.'});
 });});
 server.maxConnections=50;server.setTimeout(100000);
 await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(config.port,config.host,()=>{server.off('error',reject);resolve();});});
 if(service.mode==='real')try{connection.start(false);}catch(error){if(error instanceof StartupError&&error.code==='SESSION_REQUIRED')service.state='pairing_required';else{server.close();throw error;}}
 return {server,close(){clearInterval(expiry);for(const id of uploads.keys())void discardUpload(id);connection.stop();sessions.clear();server.closeAllConnections();server.close();}};
}
