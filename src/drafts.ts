import { createHash,randomUUID } from 'node:crypto';
import { Store } from './store.js';
import { StartupError } from './errors.js';
export interface Sender { newId():string; send(chat:string,text:string,id:string):Promise<void> }
type Draft={id:string;chat:string;text:string;created:number;expires:number;state:string;fingerprint:string;approval:string|null;provider_id:string|null};
const fingerprint=(d:Pick<Draft,'chat'|'text'|'created'|'expires'>)=>createHash('sha256').update(JSON.stringify([d.chat,d.text,d.created,d.expires])).digest('hex');
export class Drafts {
 sender?:Sender;
 constructor(private store:Store,private now=()=>Date.now()){}
 private writable(chat:string){if(!this.store.db.prepare("SELECT 1 FROM chats WHERE id=? AND policy='draft_and_send'").get(chat))throw Error('Conversa indisponível para envio');}
 private row(id:string){const d=this.store.db.prepare('SELECT * FROM drafts WHERE id=?').get(id) as Draft|undefined;if(!d)throw Error('Rascunho indisponível');return d;}
 create(chat:string,text:string,ttl:number){this.writable(chat);const d={id:randomUUID(),chat,text,created:this.now(),expires:this.now()+ttl*1000};this.store.db.prepare("INSERT INTO drafts(id,chat,text,created,expires,state,fingerprint) VALUES(?,?,?,?,?,'draft',?)").run(d.id,chat,text,d.created,d.expires,fingerprint(d));return this.status(d.id);}
 status(id:string){const d=this.row(id);if(!this.store.allowed(d.chat))throw Error('Rascunho indisponível');return {...d,expired:d.expires<=this.now(),approval:undefined,fingerprint:undefined};}
 request(requestId:string,chat:string,text:string){
  this.store.db.exec('BEGIN IMMEDIATE');
  try{
   this.writable(chat);
   const previous=this.store.db.prepare('SELECT draft_id FROM send_requests WHERE request_id=?').get(requestId);
   if(previous){
    const draft=this.status(String(previous.draft_id));
    if(draft.chat!==chat||draft.text!==text)throw new StartupError('REQUEST_CONFLICT');
    this.store.db.exec('COMMIT');return {draft,created:false};
   }
   const draft=this.create(chat,text,this.store.settings().draft_ttl_seconds);
   this.store.db.prepare('INSERT INTO send_requests VALUES(?,?)').run(requestId,draft.id);
   this.store.db.exec('COMMIT');return {draft,created:true};
  }catch(error){this.store.db.exec('ROLLBACK');throw error;}
 }
 approve(id:string){const d=this.row(id);this.writable(d.chat);if(d.expires<=this.now()||d.fingerprint!==fingerprint(d))throw Error('Rascunho expirado ou alterado');if(!this.store.db.prepare("UPDATE drafts SET state='approved',approval=fingerprint WHERE id=? AND state='draft'").run(id).changes)throw Error('Rascunho não aprovável');}
 revoke(id:string){this.store.db.prepare("UPDATE drafts SET state='revoked',approval=NULL WHERE id=? AND state IN ('draft','approved')").run(id);}
 recover(){this.store.db.prepare("UPDATE drafts SET state='unknown' WHERE state='processing'").run();}
 receipt(chat:string,provider:string,delivered:boolean,failed=false){if(!this.store.allowed(chat))return;this.store.db.prepare(`UPDATE drafts SET state=? WHERE chat=? AND provider_id=? AND state IN ('processing','submitted','accepted','unknown')`).run(delivered?'delivered':failed?'failed':'accepted',chat,provider);}
 async send(id:string,automatic=false){
  const sender=this.sender;if(!sender)throw Error('Conexão indisponível; nenhum envio iniciado');
  this.store.db.exec('BEGIN IMMEDIATE');let d:Draft;let provider:string;
  try{
   d=this.row(id);this.writable(d.chat);
   const requiredState=automatic?'draft':'approved';
   if(automatic&&!this.store.autoSend(d.chat))throw Error('Direct send not authorized');
   if(d.state!==requiredState||d.expires<=this.now()||(!automatic&&d.approval!==fingerprint(d))||d.fingerprint!==fingerprint(d))throw Error('Invalid draft authorization');
   provider=sender.newId();
   if(!this.store.db.prepare("UPDATE drafts SET state='processing',provider_id=? WHERE id=? AND state=?").run(provider,id,requiredState).changes)throw Error('Rascunho já processado');
   this.store.db.exec('COMMIT');
  }catch(e){this.store.db.exec('ROLLBACK');throw e;}
  // Depois de começar a chamada ao provedor, qualquer exceção é conservadoramente desconhecida.
  try{await sender.send(d.chat,d.text,provider);this.store.db.prepare("UPDATE drafts SET state='submitted' WHERE id=? AND state='processing'").run(id);}catch{this.store.db.prepare("UPDATE drafts SET state='unknown' WHERE id=? AND state='processing'").run(id);}
  return this.status(id);
 }
}
