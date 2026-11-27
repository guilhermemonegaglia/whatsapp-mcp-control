import {z} from 'zod';
import type {WAMessage} from 'baileys';
import type {Store} from './store.js';
const schema=z.object({time:z.number().int().positive(),key:z.object({remoteJid:z.string().min(1),id:z.string().min(1),fromMe:z.boolean(),participant:z.string().optional()})});
export function rememberHistoryAnchor(store:Store,message:WAMessage){
 const key=message.key,seconds=Number(message.messageTimestamp??0);
 if(!key.remoteJid||!key.id||!store.allowed(key.remoteJid)||!Number.isSafeInteger(seconds)||seconds<=0)return;
 const value={time:seconds*1000,key:{remoteJid:key.remoteJid,id:key.id,fromMe:!!key.fromMe,...(key.participant?{participant:key.participant}:{})}};
 if(!schema.safeParse(value).success)return;
 const previous=historyAnchor(store,key.remoteJid);
 if(previous&&(previous.time<value.time||(previous.time===value.time&&previous.key.id<=key.id)))return;
 store.db.prepare('INSERT INTO metadata VALUES(?,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value').run('history_anchor:'+key.remoteJid,JSON.stringify(value));
}
export function historyAnchor(store:Store,chat:string){
 const row=store.db.prepare('SELECT value FROM metadata WHERE id=?').get('history_anchor:'+chat);
 if(!row)return;try{const result=schema.parse(JSON.parse(String(row.value)));if(store.db.prepare('SELECT 1 FROM messages WHERE chat=? AND provider_id=? AND deleted=1').get(chat,result.key.id))return;return result.key.remoteJid===chat?result:undefined;}catch{return;}
}
