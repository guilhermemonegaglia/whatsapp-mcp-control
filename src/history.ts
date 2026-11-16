import { randomUUID } from 'node:crypto';
import type { WAMessage,WAMessageKey } from 'baileys';
import { Store } from './store.js';
import { StartupError } from './errors.js';
export class History {
 fetch?: (count:number,key:WAMessageKey,time:number)=>Promise<string>;
 onEvent?:(event:string)=>void;
 constructor(private store:Store,private ingest:(m:WAMessage)=>void){}
 interrupt(){
  this.store.db.prepare("UPDATE history_requests SET state='timeout' WHERE state='requested' AND expires<=?").run(Date.now());
  this.store.db.prepare("UPDATE history_requests SET state='interrupted' WHERE state='requested'").run();
 }
 async request(chat:string,count:number){
  if(!this.store.allowed(chat))throw Error('Conversa indisponível');
  if(!this.fetch)throw new StartupError('CONNECTION_REQUIRED');
  this.store.db.prepare("UPDATE history_requests SET state='timeout' WHERE state='requested' AND expires<=?").run(Date.now());
  if(this.store.db.prepare("SELECT 1 FROM history_requests WHERE chat=? AND state='requested'").get(chat))throw new StartupError('HISTORY_PENDING');
  const anchor=this.store.db.prepare('SELECT provider_key,time FROM messages WHERE chat=? AND provider_key IS NOT NULL AND deleted=0 ORDER BY time,id LIMIT 1').get(chat);
  if(!anchor)throw new StartupError('HISTORY_ANCHOR_REQUIRED');
  const id=randomUUID();this.store.db.prepare("INSERT INTO history_requests(id,chat,requested,expires,state) VALUES(?,?,?,?,'requested')").run(id,chat,Date.now(),Date.now()+60000);
  try{const session=await this.fetch(count,JSON.parse(String(anchor.provider_key)),Number(anchor.time));this.store.db.prepare('UPDATE history_requests SET session=? WHERE id=?').run(session,id);}catch{this.store.db.prepare("UPDATE history_requests SET state='failed' WHERE id=?").run(id);}
  return this.status(id);
 }
 pending(){return !!this.store.db.prepare("SELECT 1 FROM history_requests WHERE state='requested' AND expires>?").get(Date.now());}
 receive(session:string|undefined,messages:WAMessage[],complete:boolean){
  if(!session){this.onEvent?.('history_uncorrelated');return;}
  const r=this.store.db.prepare("SELECT id,chat FROM history_requests WHERE session=? AND state='requested' AND expires>?").get(session,Date.now());
  if(!r||!this.store.allowed(String(r.chat))){this.onEvent?.('history_unmatched');return;}
  let received=0;for(const m of messages)if(m.key.remoteJid===r.chat){this.ingest(m);received++;}
  this.store.db.prepare('UPDATE history_requests SET received=received+?,state=? WHERE id=?').run(received,complete?'received_partial':'requested',String(r.id));
  this.onEvent?.('history_fragment_received');
 }
 status(id:string):Record<string,unknown>{const r=this.store.db.prepare('SELECT * FROM history_requests WHERE id=?').get(id);if(!r||!this.store.allowed(String(r.chat)))throw Error('Consulta indisponível');if(r.state==='requested'&&Number(r.expires)<=Date.now()){this.store.db.prepare("UPDATE history_requests SET state='timeout' WHERE id=?").run(id);r.state='timeout';}return {...r,session:undefined,coverage:'Histórico parcial, sem garantia de completude; received conta eventos correspondentes, não mensagens únicas.'};}
}
