import makeWASocket,{DisconnectReason,type WAMessageKey} from 'baileys';
import pino from 'pino';
import qr from 'qrcode-terminal';
import { auth,requireLinkedIdentity } from './auth.js';
import { Service } from './service.js';
import { ingestMessage } from './ingest.js';
import type { MetadataSource } from './metadata.js';
export function connect(service:Service,pair:boolean,onState?:(state:string)=>void,onReady?:(source:MetadataSource)=>Promise<void>){
 const store=service.store; const session=auth(store);
 if(!pair)requireLinkedIdentity(session.state.creds);
 let stopped=false,attempts=0,timer:NodeJS.Timeout|undefined,socket:ReturnType<typeof makeWASocket>;
 let readyStarted=false;
 const setState=(state:string)=>{service.state=state;onState?.(state);};
 const ingest=(m:Parameters<typeof ingestMessage>[1])=>{
  const result=ingestMessage(service,m);
  if(result)onState?.(result);
 };
 const remove=(k:WAMessageKey)=>{if(k.remoteJid&&k.id)store.remove(k.remoteJid,k.id);};
 const start=()=>{
  if(stopped)return;
  socket=makeWASocket({auth:session.state,logger:pino({level:'silent'}),markOnlineOnConnect:false,syncFullHistory:false,shouldSyncHistoryMessage:()=>false});
  socket.ev.on('creds.update',session.save);
  socket.ev.on('chats.upsert',xs=>xs.forEach(c=>{if(c.id)store.chat(c.id,c.name);}));
  socket.ev.on('chats.update',xs=>xs.forEach(c=>{if(c.id)store.chat(c.id,c.name);}));
  socket.ev.on('contacts.upsert',xs=>xs.forEach(c=>store.chat(c.id,c.name??c.notify)));
  socket.ev.on('contacts.update',xs=>xs.forEach(c=>{if(c.id)store.chat(c.id,c.name??c.notify);}));
  socket.ev.on('groups.upsert',xs=>xs.forEach(g=>store.chat(g.id,g.subject)));
  socket.ev.on('groups.update',xs=>xs.forEach(g=>{if(g.id)store.chat(g.id,g.subject);}));
  socket.ev.on('lid-mapping.update',m=>{store.db.prepare('INSERT INTO aliases VALUES(?,?) ON CONFLICT(alias) DO UPDATE SET canonical=excluded.canonical').run(m.lid,m.pn);});
  socket.ev.on('messages.upsert',e=>e.messages.forEach(ingest));
  socket.ev.on('messages.update',xs=>xs.forEach(({key,update})=>{if(update.message===null)remove(key);else if(update.message)ingest({...update,key});}));
  socket.ev.on('messages.delete',e=>{'keys'in e?e.keys.forEach(remove):store.remove(e.jid);});
  socket.ev.on('chats.delete',ids=>ids.forEach(id=>{store.remove(id);store.db.prepare("UPDATE chats SET policy='off' WHERE id=?").run(id);}));
  socket.ev.on('connection.update',e=>{
   if(e.qr&&pair)qr.generate(e.qr,{small:true},s=>process.stderr.write(s+'\n'));
   if(e.connection)setState(e.connection);
   if(e.qr&&!pair)setState('pairing_required');
   if(e.connection==='open')attempts=0;
   if(e.connection==='open'&&onReady&&!readyStarted){readyStarted=true;void onReady(socket).catch(()=>setState('metadata_failed'));}
   if(e.connection==='close'&&!stopped){const code=(e.lastDisconnect?.error as {output?:{statusCode?:number}})?.output?.statusCode;if(code===DisconnectReason.loggedOut){setState('logged_out');return;}if(attempts>=5){setState('retries_exhausted');return;}timer=setTimeout(start,Math.min(1000*2**attempts++,30000));}
  });
 };start();
 return ()=>{stopped=true;clearTimeout(timer);socket?.end(undefined);service.state='closed';};
}

