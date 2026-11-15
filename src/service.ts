import { z } from 'zod';
import { Store } from './store.js';
export const page = {limit:z.number().int().min(1).max(100).default(30),cursor:z.string().max(512).optional()};
export const schemas={connection_status:z.object({}),list_chats:z.object(page),search_contacts:z.object({...page,query:z.string().min(1).max(200)}),read_messages:z.object({...page,chat_id:z.string().min(1).max(200)}),search_messages:z.object({...page,query:z.string().min(1).max(200),chat_id:z.string().min(1).max(200).optional()})};
export type Tool = keyof typeof schemas;
export class Service {
 state='offline'; lastSync: string|null=null;
 constructor(public store:Store,public mode:string){}
 call(tool:Tool, input:unknown):Record<string,unknown>{
  const a=schemas[tool].parse(input) as {limit:number,cursor?:string,query?:string,chat_id?:string};
  if(tool==='connection_status') return {mode:this.mode,state:this.state,last_sync_utc:this.lastSync,coverage:'Somente eventos recebidos enquanto autorizado; histórico parcial',timezone:'America/Sao_Paulo'};
  if(a.chat_id&&!this.store.allowed(a.chat_id)) throw Error('Conversa indisponível');
  const scope=JSON.stringify([tool,a.query,a.chat_id]);
  const messages=tool==='read_messages'||tool==='search_messages';
  let after=messages?'~':''; if(a.cursor){try {const c=JSON.parse(Buffer.from(a.cursor,'base64url').toString());if(c.scope!==scope||typeof c.id!=='string')throw Error();after=c.id;}catch{throw Error('Cursor inválido');}}
  let rows:Record<string,unknown>[];
  if(tool==='list_chats'||tool==='search_contacts') rows=this.store.db.prepare(`SELECT id,name FROM chats WHERE policy!='off' AND id>? AND instr(lower(name),lower(?))>0 ORDER BY id LIMIT ?`).all(after,a.query??'',a.limit+1);
  else rows=this.store.db.prepare(`SELECT m.id,m.chat AS chat_id,m.provider_id,m.sender,m.time AS timestamp_ms,m.text,printf('%016d',m.time)||m.id AS page_key FROM messages m JOIN chats c ON c.id=m.chat WHERE c.policy!='off' AND m.deleted=0 AND (printf('%016d',m.time)||m.id)<? AND (? IS NULL OR m.chat=?) AND instr(lower(m.text),lower(?))>0 ORDER BY m.time DESC,m.id DESC LIMIT ?`).all(after,a.chat_id??null,a.chat_id??null,a.query??'',a.limit+1);
  const more=rows.length>a.limit; rows=rows.slice(0,a.limit);
  const next=more?Buffer.from(JSON.stringify({scope,id:messages?rows.at(-1)!.page_key:rows.at(-1)!.id})).toString('base64url'):null;
  rows.forEach(r=>delete r.page_key);
  return {mode:this.mode,items:rows,next_cursor:next,order:messages?'timestamp desc, id desc':'id asc',untrusted_content:true};
 }
}
