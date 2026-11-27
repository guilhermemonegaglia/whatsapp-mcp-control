import { z } from 'zod';
import { Store } from './store.js';
import { Drafts } from './drafts.js';
import { History } from './history.js';
import { ingestMessage } from './ingest.js';
import { randomUUID } from 'node:crypto';
import {StartupError} from './errors.js';
export const page = {limit:z.number().int().min(1).max(100).default(30),cursor:z.string().max(512).optional()};
const chatId=z.string().min(1).max(200),draftId=z.string().uuid();
export const schemas={connection_status:z.object({}),list_chats:z.object(page),search_contacts:z.object({...page,query:z.string().min(1).max(200)}),read_messages:z.object({...page,chat_id:chatId}),search_messages:z.object({...page,query:z.string().min(1).max(200),chat_id:chatId.optional()}),draft_message:z.strictObject({chat_id:chatId,text:z.string().min(1).max(4096),ttl_seconds:z.number().int().min(60).max(86400).optional()}),send_message:z.strictObject({request_id:z.string().uuid(),chat_id:chatId,text:z.string().min(1).max(4096)}),get_draft_status:z.strictObject({draft_id:draftId}),send_approved_draft:z.strictObject({draft_id:draftId}),request_history:z.strictObject({chat_id:chatId,count:z.number().int().min(1).max(100).default(50)}),get_history_status:z.strictObject({request_id:draftId})};
export type Tool = keyof typeof schemas;
export class Service {
 state='offline'; lastSync: string|null=null;
 drafts:Drafts;history:History;
 constructor(public store:Store,public mode:string){
  this.drafts=new Drafts(store);this.history=new History(store,m=>{ingestMessage(this,m);});
  if(mode==='demo'){
   this.drafts.sender={newId:()=>`demo-${randomUUID()}`,send:async()=>{}};
   this.history.fetch=async(_count,key,time)=>{const id=randomUUID();setTimeout(()=>this.history.receive(id,[{key:{remoteJid:key.remoteJid,id:'demo-older',fromMe:false},messageTimestamp:Math.floor(time/1000)-60,message:{conversation:'Mensagem antiga fictícia (demo).'}}],true),20);return id;};
  }
 }
 async execute(tool:Tool,input:unknown):Promise<Record<string,unknown>> {
  if(tool==='send_message'){
   const a=schemas.send_message.parse(input);
   const {draft,created}=this.drafts.request(a.request_id,a.chat_id,a.text);
   if(!created)return {mode:this.mode,...draft,request_id:a.request_id,replayed:true,approval_required:draft.state==='draft'&&!this.store.autoSend(a.chat_id)};
   if(!this.store.autoSend(a.chat_id))return {mode:this.mode,...draft,request_id:a.request_id,replayed:false,approval_required:true};
   return {mode:this.mode,...await this.drafts.send(draft.id,true),request_id:a.request_id,replayed:false,approval_required:false};
  }
  if(tool==='draft_message'){const a=schemas.draft_message.parse(input);const ttl=a.ttl_seconds??this.store.settings().draft_ttl_seconds;return {mode:this.mode,...this.drafts.create(a.chat_id,a.text,ttl)};}
  if(tool==='get_draft_status')return {mode:this.mode,...this.drafts.status(schemas.get_draft_status.parse(input).draft_id)};
  if(tool==='send_approved_draft')return {mode:this.mode,...await this.drafts.send(schemas.send_approved_draft.parse(input).draft_id)};
  if(tool==='request_history'){const a=schemas.request_history.parse(input);try{return {mode:this.mode,...await this.history.request(a.chat_id,a.count)};}catch(error){if(error instanceof StartupError&&error.code==='HISTORY_ANCHOR_REQUIRED')return {mode:this.mode,chat_id:a.chat_id,...this.history.coverage(a.chat_id)};throw error;}}
  if(tool==='get_history_status')return {mode:this.mode,...this.history.status(schemas.get_history_status.parse(input).request_id)};
  if(tool==='read_messages'||tool==='search_messages'){
   const a=schemas[tool].parse(input);
   this.call(tool,input); // Validate scope/cursor before any network side effect.
   // Resolve the exact chat first. Discovery, global searches and pagination stay local.
   if(a.chat_id&&!a.cursor){const sync=await this.history.refresh(a.chat_id);const result=this.call(tool,input);return {...result,history:{...this.history.coverage(a.chat_id),sync}};}
  }
  return this.call(tool,input);
 }
 call(tool:Tool, input:unknown):Record<string,unknown>{
  const a=schemas[tool].parse(input) as {limit:number,cursor?:string,query?:string,chat_id?:string};
  a.limit=Math.min(a.limit??30,this.store.settings().page_limit);
  if(['send_message','draft_message','get_draft_status','send_approved_draft','request_history','get_history_status'].includes(tool))throw Error('Operação requer execute');
  if(tool==='connection_status') return {mode:this.mode,state:this.state,last_sync_utc:this.lastSync,coverage:'Histórico automático disponível somente em conversas autorizadas; cobertura parcial, sem garantia de completude',history_auto_sync:true,history_schedule:this.history.schedule(),history_target_per_chat:200,timezone:this.store.settings().timezone};
  if(a.chat_id&&!this.store.allowed(a.chat_id)) throw Error('Conversa indisponível');
  const scope=JSON.stringify([tool,a.query,a.chat_id]);
  const messages=tool==='read_messages'||tool==='search_messages';
  let after=messages?'~':''; if(a.cursor){try {const c=JSON.parse(Buffer.from(a.cursor,'base64url').toString());if(c.scope!==scope||typeof c.id!=='string')throw Error();after=c.id;}catch{throw Error('Cursor inválido');}}
  let rows:Record<string,unknown>[];
  if(tool==='list_chats'||tool==='search_contacts') rows=this.store.db.prepare(`SELECT id,name,policy,EXISTS(SELECT 1 FROM direct_send d WHERE d.chat=chats.id) AS auto_send FROM chats WHERE policy!='off' AND id>? AND instr(lower(name),lower(?))>0 ORDER BY id LIMIT ?`).all(after,a.query??'',a.limit+1);
  else rows=this.store.db.prepare(`SELECT m.id,m.chat AS chat_id,m.provider_id,m.sender,m.time AS timestamp_ms,m.text,printf('%016d',m.time)||m.id AS page_key FROM messages m JOIN chats c ON c.id=m.chat WHERE c.policy!='off' AND m.deleted=0 AND (printf('%016d',m.time)||m.id)<? AND (? IS NULL OR m.chat=?) AND instr(lower(m.text),lower(?))>0 ORDER BY m.time DESC,m.id DESC LIMIT ?`).all(after,a.chat_id??null,a.chat_id??null,a.query??'',a.limit+1);
  const more=rows.length>a.limit; rows=rows.slice(0,a.limit);
  const next=more?Buffer.from(JSON.stringify({scope,id:messages?rows.at(-1)!.page_key:rows.at(-1)!.id})).toString('base64url'):null;
  rows.forEach(r=>delete r.page_key);
  if(tool==='read_messages'&&a.chat_id){return {mode:this.mode,items:rows,next_cursor:next,order:'timestamp desc, id desc',untrusted_content:true,history:this.history.coverage(a.chat_id)};}
  return {mode:this.mode,items:rows,next_cursor:next,order:messages?'timestamp desc, id desc':'id asc',untrusted_content:true};
 }
}
