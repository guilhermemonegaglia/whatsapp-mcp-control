import makeWASocket,{DisconnectReason,generateMessageIDV2,proto,Browsers,type WAMessageKey,type Chat,type BaileysEventMap} from 'baileys';
import pino from 'pino';
import qr from 'qrcode-terminal';
import { auth,requireLinkedIdentity } from './auth.js';
import { Service } from './service.js';
import { ingestMessage } from './ingest.js';
import type { MetadataSource } from './metadata.js';
import {receiveHistorySync} from './history-sync.js';
import {WhatsAppSession} from './wa-session.js';
import {syncMetadata} from './metadata.js';
export function connect(service:Service,pair:boolean,onState?:(state:string)=>void,onReady?:(source:MetadataSource)=>Promise<void>,onQr?:(value:string)=>void,onSocket?:(source:MetadataSource)=>void,createSocket=makeWASocket){
 const store=service.store,sessions=new WhatsAppSession(store);
 if(sessions.expired())sessions.rollback();if(pair)sessions.firstPair();
 const selected=sessions.current(),session=auth(store,selected.namespace);
 service.history.onEvent=event=>onState?.(event);
 if(!pair)requireLinkedIdentity(session.state.creds);
 let stopped=false,attempts=0,timer:NodeJS.Timeout|undefined,socket:ReturnType<typeof makeWASocket>;
 let readyStarted=false;
 const setState=(state:string)=>{service.state=state;if(state!=='open'){service.drafts.sender=undefined;service.history.fetch=undefined;}onState?.(state);};
 const ingest=(m:Parameters<typeof ingestMessage>[1])=>{
  const result=ingestMessage(service,m);
  if(result)onState?.(result);
 };
 const remove=(k:WAMessageKey)=>{if(k.remoteJid&&k.id)store.remove(k.remoteJid,k.id);};
 const chatUpdate=(chat:Partial<Chat>)=>{if(!chat.id)return;store.chat(chat.id,chat.name);for(const item of chat.messages??[])if(item.message?.key)ingest({...item.message,key:{...item.message.key,remoteJid:item.message.key.remoteJid??chat.id}});};
 const autoHistory=setInterval(()=>{if(!stopped&&service.state==='open')void service.history.autoTick().catch(()=>{});},5000);autoHistory.unref();
 const shutdown=()=>{stopped=true;clearInterval(autoHistory);clearTimeout(timer);service.history.onDaily=undefined;socket?.end(undefined);setState('closed');};
 const identityOK=()=>{
  if(sessions.allows(selected.namespace,session.state.creds.me?.id))return true;
  if(session.state.creds.me?.id){shutdown();setState('account_mismatch');store.audit('server','history_bootstrap_account_mismatch');}
  return false;
 };
 const start=()=>{
  if(stopped)return;
  socket=createSocket({auth:session.state,logger:pino({level:'silent'}),markOnlineOnConnect:false,browser:selected.browser==='desktop'?Browsers.windows('Desktop'):Browsers.macOS('Chrome'),syncFullHistory:true,maxMsgRetryCount:0,enableAutoSessionRecreation:false,enableRecentMessageCache:false,shouldSyncHistoryMessage:m=>m.syncType===proto.HistorySync.HistorySyncType.ON_DEMAND?service.history.pending():!!store.db.prepare("SELECT 1 FROM chats WHERE policy!='off' LIMIT 1").get()});
  const read=<K extends keyof BaileysEventMap>(name:K,fn:(event:BaileysEventMap[K])=>void)=>socket.ev.on(name,event=>{if(!stopped&&sessions.allows(selected.namespace,session.state.creds.me?.id))fn(event);});
  socket.ev.on('creds.update',()=>{if(stopped)return;session.save();if(session.state.creds.me?.id)identityOK();});
  read('chats.upsert',xs=>xs.forEach(chatUpdate));
  read('chats.update',xs=>xs.forEach(chatUpdate));
  read('contacts.upsert',xs=>xs.forEach(c=>store.chat(c.id,c.name??c.notify)));
  read('contacts.update',xs=>xs.forEach(c=>{if(c.id)store.chat(c.id,c.name??c.notify);}));
  read('groups.upsert',xs=>xs.forEach(g=>store.chat(g.id,g.subject)));
  read('groups.update',xs=>xs.forEach(g=>{if(g.id)store.chat(g.id,g.subject);}));
  read('lid-mapping.update',m=>{store.db.prepare('INSERT INTO aliases VALUES(?,?) ON CONFLICT(alias) DO UPDATE SET canonical=excluded.canonical').run(m.lid,m.pn);});
  read('messages.upsert',e=>e.messages.forEach(ingest));
  read('messages.update',xs=>xs.forEach(({key,update})=>{if(update.message===null)remove(key);else if(update.message)ingest({...update,key});if(key.remoteJid&&key.id&&update.status!=null&&(update.status===proto.WebMessageInfo.Status.ERROR||update.status>=proto.WebMessageInfo.Status.SERVER_ACK))service.drafts.receipt(key.remoteJid,key.id,update.status>=proto.WebMessageInfo.Status.DELIVERY_ACK,update.status===proto.WebMessageInfo.Status.ERROR);}));
  read('message-receipt.update',xs=>xs.forEach(({key,receipt})=>{if(key.remoteJid&&key.id&&receipt.receiptTimestamp)service.drafts.receipt(key.remoteJid,key.id,true);}));
  read('messaging-history.set',e=>receiveHistorySync(service,e));
  read('messages.delete',e=>{'keys'in e?e.keys.forEach(remove):store.remove(e.jid);});
  read('chats.delete',ids=>ids.forEach(id=>{if(store.db.prepare('SELECT 1 FROM chats WHERE id=?').get(id))store.policy(id,'off');store.remove(id);}));
  socket.ev.on('connection.update',e=>{
   if(stopped)return;
   if(e.connection==='open'){if(!identityOK())return;sessions.connected(selected.namespace,session.state.creds.me?.id);}
   if(e.qr&&pair){if(onQr)onQr(e.qr);else qr.generate(e.qr,{small:true},s=>process.stderr.write(s+'\n'));}
   if(e.connection)setState(e.connection);
   if(e.qr&&!pair)setState('pairing_required');
   if(e.connection==='open'){
    attempts=0;const active=socket;
    service.drafts.sender={newId:()=>generateMessageIDV2(session.state.creds.me?.id),send:async(chat,text,id)=>{const result=await active.sendMessage(chat,{text},{messageId:id});if(!result?.key.id||result.key.id!==id)throw Error('Resultado desconhecido');}};
    service.history.fetch=(count,key,time)=>active.fetchMessageHistory(count,key,time);
    service.history.onDaily=()=>syncMetadata(store,active);
    onSocket?.(active);
   }
   if(e.connection==='open'&&onReady&&!readyStarted){readyStarted=true;void onReady(socket).catch(()=>setState('metadata_failed'));}
   if(e.connection==='close'&&!stopped){const code=(e.lastDisconnect?.error as {output?:{statusCode?:number}})?.output?.statusCode;store.audit('server','whatsapp_disconnected',typeof code==='number'?String(code):'unknown');if(code===DisconnectReason.loggedOut){setState('logged_out');return;}if(attempts>=5){setState('retries_exhausted');return;}timer=setTimeout(start,Math.min(1000*2**attempts++,30000));}
  });
 };start();
 return shutdown;
}

