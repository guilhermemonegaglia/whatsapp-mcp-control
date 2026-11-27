import { randomUUID } from 'node:crypto';
import type { WAMessage,WAMessageKey } from 'baileys';
import { Store } from './store.js';
import { StartupError } from './errors.js';
import {historyAnchor} from './history-anchor.js';
import {z} from 'zod';
const dailySchema=z.object({day:z.string(),settings:z.string(),until:z.number(),queue:z.array(z.string()),state:z.enum(['running','finished','expired']),requests:z.number()});
export class History {
 static readonly target=200;
 fetch?: (count:number,key:WAMessageKey,time:number)=>Promise<string>;
 onEvent?:(event:string)=>void;
 onDaily?:()=>Promise<unknown>;
 constructor(private store:Store,private ingest:(m:WAMessage)=>void){}
 private autoRunning=false;
 private anchor(chat:string,recent=false){
  const row=this.store.db.prepare(`SELECT provider_key,time FROM messages WHERE chat=? AND provider_key IS NOT NULL AND deleted=0 ORDER BY time ${recent?'DESC':'ASC'},id ${recent?'DESC':'ASC'} LIMIT 1`).get(chat);
  const saved=historyAnchor(this.store,chat);
  if(saved&&(!row||(!recent&&saved.time<Number(row.time))))return saved;
  if(!row)return saved;
  try{const key=JSON.parse(String(row.provider_key)) as WAMessageKey;const time=Number(row.time);if(key.remoteJid===chat&&key.id&&Number.isSafeInteger(time)&&time>0)return {key,time};}catch{}
 }
 private meta<T extends object>(id:string,fallback:T):T{try{const row=this.store.db.prepare('SELECT value FROM metadata WHERE id=?').get(id);const value=row?JSON.parse(String(row.value)):fallback;return value&&typeof value==='object'&&!Array.isArray(value)?value:fallback;}catch{return fallback;}}
 private saveMeta(id:string,value:unknown){this.store.db.prepare('INSERT INTO metadata VALUES(?,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value').run(id,JSON.stringify(value));}
 private stored(chat:string){return Number(this.store.db.prepare('SELECT count(*) n FROM messages WHERE chat=? AND deleted=0').get(chat)!.n);}
 private authorizedChats(){return this.store.db.prepare("SELECT id FROM chats WHERE policy!='off' AND id NOT LIKE '%@broadcast' AND id NOT LIKE '%@newsletter' ORDER BY id").all().map(r=>String(r.id));}
 async autoTick(){
  if(this.autoRunning||!this.fetch)return;
  const now=Date.now(),settings=this.store.settings();
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone:settings.timezone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(now);
  const part=(name:string)=>parts.find(p=>p.type===name)!.value;
  const day=`${part('year')}-${part('month')}-${part('day')}`,time=`${part('hour')}:${part('minute')}`,signature=JSON.stringify([settings.timezone,settings.history_sync_time]);
  const parsed=dailySchema.safeParse(this.meta('history_daily',{}));let job=parsed.success?parsed.data:undefined;
  this.autoRunning=true;
  try{
   if(job?.state==='running'&&(now>=job.until||job.settings!==signature)){job.state='expired';job.queue=[];this.saveMeta('history_daily',job);}
   if(time===settings.history_sync_time&&job?.day!==day){
    job={day,settings:signature,until:now+3600000,queue:this.authorizedChats(),state:'running',requests:0};
    // Persist before contacting WhatsApp: a restart must not start another daily run.
    this.saveMeta('history_daily',job);this.store.audit('server','history_daily_started');
    try{await this.onDaily?.();}catch{if(this.store.db.isOpen)this.store.audit('server','history_daily_metadata_failed');}
    if(!this.store.db.isOpen)return;
    job.queue=[...new Set([...job.queue,...this.authorizedChats()])];this.saveMeta('history_daily',job);
   }
   if(!job||job.state!=='running'||!this.store.db.isOpen||!this.fetch||Date.now()>=job.until||this.pending())return;
   while(job.queue.length){
    const chat=job.queue.shift()!;this.saveMeta('history_daily',job);
    if(!this.store.allowed(chat)||!this.anchor(chat,true))continue;
    const result=await this.request(chat,100,'daily');
    if(result.state==='cooldown')continue;
    job.requests++;this.saveMeta('history_daily',job);return;
   }
   job.state='finished';this.saveMeta('history_daily',job);this.store.audit('server','history_daily_finished');
  }finally{this.autoRunning=false;}
 }
 schedule(){const settings=this.store.settings(),job=dailySchema.safeParse(this.meta('history_daily',{}));return {time:settings.history_sync_time,timezone:settings.timezone,window_minutes:60,last_run:job.success?{day:job.data.day,state:job.data.state==='running'&&Date.now()>=job.data.until?'expired':job.data.state,requests:job.data.requests}:null};}
 async refresh(chat:string){
  if(!this.store.allowed(chat))throw Error('Conversa indisponível');
  if(!this.fetch)return {state:'offline',note:'Dados locais; conexão indisponível para buscar histórico.'};
  try{return await this.request(chat,100,'read');}catch(error){if(error instanceof StartupError&&error.code==='HISTORY_ANCHOR_REQUIRED')return {state:'waiting_initial_sync'};throw error;}
 }
 coverage(chat:string){
  if(!this.store.allowed(chat))throw Error('Conversa indisponível');
  this.store.db.prepare("UPDATE history_requests SET state='timeout' WHERE chat=? AND state='requested' AND expires<=?").run(chat,Date.now());
  const latest=this.store.db.prepare('SELECT id,state,expires FROM history_requests WHERE chat=? ORDER BY requested DESC,id DESC LIMIT 1').get(chat);
  const pending=latest?.state==='requested'&&Number(latest.expires)>Date.now();
  const stored=this.stored(chat),anchor=this.anchor(chat);
  return {automatic:true,schedule:this.schedule(),complete:false,target:History.target,available:stored,target_reached:stored>=History.target,state:pending?'requested':stored>=History.target?'ready':anchor?'partial':'waiting_initial_sync',last_request_id:latest?.id??null,last_request_state:latest?.state??null,note:stored>=History.target?'Meta de 200 textos locais atingida; isso não comprova histórico completo nem ausência de lacunas.':anchor?'Rotina diária e busca somente da conversa consultada, com intervalo mínimo de 30 minutos. Se houver pedido pendente, acompanhe o estado e leia novamente.':'Carga inicial ainda sem referência nesta conversa. O operador pode iniciar um novo pareamento com backup no painel para tentar importar o histórico recente, sem esperar mensagem nova. Zero registros locais não significa conversa vazia.'};
 }
 interrupt(){
  this.store.db.prepare("UPDATE history_requests SET state='timeout' WHERE state='requested' AND expires<=?").run(Date.now());
  this.store.db.prepare("UPDATE history_requests SET state='interrupted' WHERE state='requested'").run();
 }
 async request(chat:string,count:number,source:'explicit'|'read'|'daily'='explicit'){
  if(!this.store.allowed(chat))throw Error('Conversa indisponível');
  if(!this.fetch)throw new StartupError('CONNECTION_REQUIRED');
  this.store.db.prepare("UPDATE history_requests SET state='timeout' WHERE state='requested' AND expires<=?").run(Date.now());
  const latest=this.store.db.prepare('SELECT id,requested,state FROM history_requests WHERE chat=? ORDER BY requested DESC,id DESC LIMIT 1').get(chat);
  if(latest?.state==='requested')return this.status(String(latest.id));
  // One shared, persistent cooldown includes failures and timeouts, regardless of caller.
  if(latest&&Date.now()-Number(latest.requested)<1800000)return {state:'cooldown',request_id:String(latest.id),retry_after_utc:new Date(Number(latest.requested)+1800000).toISOString(),note:'Consulta recente reutilizada; leia os dados locais. Nenhum novo pedido enviado ao celular.'};
  const anchor=this.anchor(chat,source!=='explicit');
  if(!anchor)throw new StartupError('HISTORY_ANCHOR_REQUIRED');
  const id=randomUUID();this.store.db.prepare("INSERT INTO history_requests(id,chat,requested,expires,state) VALUES(?,?,?,?,'requested')").run(id,chat,Date.now(),Date.now()+60000);
  try{const session=await this.fetch(count,anchor.key,anchor.time);if(this.store.db.isOpen)this.store.db.prepare('UPDATE history_requests SET session=? WHERE id=?').run(session,id);}catch{if(this.store.db.isOpen)this.store.db.prepare("UPDATE history_requests SET state='failed' WHERE id=?").run(id);}
  if(!this.store.db.isOpen)throw new StartupError('CONNECTION_REQUIRED');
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
