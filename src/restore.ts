import { DatabaseSync,backup } from 'node:sqlite';
import { createHash,randomUUID } from 'node:crypto';
import { mkdirSync,readFileSync,statSync,existsSync,renameSync,unlinkSync,openSync,closeSync,writeFileSync,fsyncSync,chmodSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { Store } from './store.js';
import { settingsSchema } from './panel-settings.js';
import { newChatPolicySchema } from './chat-policy.js';
import {sessionSchema,authKey} from './wa-session.js';

export const MAX_BACKUP_BYTES=100*1024*1024;
const manifestSchema=z.strictObject({id:z.string().uuid(),sha:z.string().regex(/^[a-f0-9]{64}$/),mode:z.enum(['demo','real']),created:z.number().int()});
const digest=(file:string)=>createHash('sha256').update(readFileSync(file)).digest('hex');
const schema=(db:DatabaseSync)=>db.prepare('SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name').all();
let expected:{current:string;legacy:string}|undefined;
function expectedSchema(){if(!expected){const reference=new Store(':memory:');try{const rows=schema(reference.db);expected={current:JSON.stringify(rows),legacy:JSON.stringify(rows.filter(r=>r.tbl_name!=='message_deletions'))};}finally{reference.close();}}return expected;}
export function validateBackup(file:string){
 const size=statSync(file).size;if(size<100||size>MAX_BACKUP_BYTES)throw Error('Tamanho de backup inválido.');
 const db=new DatabaseSync(file,{readOnly:true});
 try{
  db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON;');
  // Só aceita o schema exato da aplicação. Não executa SQL/triggers enviados pelo arquivo.
  const actual=JSON.stringify(schema(db)),expected=expectedSchema();
  const version=actual===expected.current?6:actual===expected.legacy?5:0;
  if(!version)throw Error('Schema não suportado.');
  const versions=db.prepare('SELECT version FROM migrations ORDER BY version').all().map(r=>Number(r.version));
  if(JSON.stringify(versions)!==JSON.stringify(Array.from({length:version},(_,i)=>i+1)))throw Error('Versão de backup não suportada.');
  if(db.prepare('PRAGMA integrity_check').all().some(r=>r.integrity_check!=='ok')||db.prepare('PRAGMA foreign_key_check').all().length)throw Error('Backup inconsistente.');
  const settings=db.prepare("SELECT value FROM metadata WHERE id='panel_settings'").get();
  if(settings)settingsSchema.parse(JSON.parse(String(settings.value)));
  const futurePolicy=db.prepare("SELECT value FROM metadata WHERE id='new_chat_policy'").get();
  if(futurePolicy)newChatPolicySchema.parse(JSON.parse(String(futurePolicy.value)));
  const sessionRow=db.prepare("SELECT value FROM metadata WHERE id='wa_session'").get();const session=sessionRow?sessionSchema.parse(JSON.parse(String(sessionRow.value))):undefined;
  const count=(table:string)=>Number(db.prepare(`SELECT count(*) n FROM ${table}`).get()!.n);
  return {bytes:size,chats:count('chats'),messages:count('messages'),drafts:count('drafts'),session_saved:!!db.prepare('SELECT 1 FROM auth WHERE id=?').get(authKey(session?.active.namespace??'','creds')),version};
 }finally{db.close();}
}
export function restoreDirectory(dir:string){const target=join(dir,'restore');mkdirSync(target,{recursive:true,mode:0o700});return target;}
function manifest(dir:string){return join(restoreDirectory(dir),'pending.json');}
export function pendingRestore(dir:string){const path=manifest(dir);return existsSync(path)?manifestSchema.parse(JSON.parse(readFileSync(path,'utf8'))):null;}
export function queueRestore(dir:string,file:string,mode:'demo'|'real'){
 if(pendingRestore(dir))throw Error('Já existe uma importação confirmada.');
 validateBackup(file);
 const candidate=new DatabaseSync(file);try{
  candidate.exec("PRAGMA journal_mode=DELETE; UPDATE drafts SET state='revoked',approval=NULL WHERE state IN ('draft','approved'); UPDATE drafts SET state='unknown' WHERE state='processing';");
  // Travels with the imported account, even if startup stops before OAuth is opened.
  candidate.prepare("INSERT INTO metadata VALUES('oauth_account_generation',?) ON CONFLICT(id) DO UPDATE SET value=excluded.value").run(randomUUID());
 }finally{candidate.close();}
 const folder=restoreDirectory(dir),pending=join(folder,'pending.db');
 if(existsSync(pending))throw Error('Existe uma importação incompleta. Preserve a pasta restore para diagnóstico.');
 const value={id:randomUUID(),sha:digest(file),mode,created:Date.now()};
 renameSync(file,pending);
 const temporary=join(folder,`manifest-${value.id}.json`);
 try{const fd=openSync(temporary,'wx',0o600);try{writeFileSync(fd,JSON.stringify(value));fsyncSync(fd);}finally{closeSync(fd);}renameSync(temporary,manifest(dir));}
 catch(error){renameSync(pending,file);if(existsSync(temporary))unlinkSync(temporary);throw error;}
 return value;
}
export function cancelRestore(dir:string){const pending=pendingRestore(dir);if(!pending)return;const file=join(restoreDirectory(dir),'pending.db');if(existsSync(file))unlinkSync(file);unlinkSync(manifest(dir));}

// Chamar somente com owner.db bloqueado e antes de abrir Store ou conectar o WhatsApp.
export async function applyPendingRestore(dir:string,mode:'demo'|'real'){
 const pending=pendingRestore(dir);if(!pending)return false;
 if(pending.mode!==mode)throw Error('Modo da restauração divergente.');
 const folder=restoreDirectory(dir),file=join(folder,'pending.db'),current=join(dir,'store.db');
 if(!existsSync(file)){
  // Queda entre a troca atômica e a remoção do manifesto: não restaura uma segunda vez.
  if(existsSync(current)&&digest(current)===pending.sha){unlinkSync(manifest(dir));return true;}
  throw Error('Restauração incompleta. Preserve os arquivos para diagnóstico.');
 }
 if(digest(file)!==pending.sha)throw Error('Backup alterado após confirmação.');
 validateBackup(file);
 if(existsSync(current)){
  const previous=join(folder,`before-import-${pending.id}.db`),db=new DatabaseSync(current);
  try{
   if(!existsSync(previous)){await backup(db,previous);if(process.platform!=='win32')chmodSync(previous,0o600);}
   const check=new DatabaseSync(previous,{readOnly:true});try{if(check.prepare('PRAGMA integrity_check').all().some(r=>r.integrity_check!=='ok'))throw Error('Cópia anterior inválida.');}finally{check.close();}
   if(db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get()!.busy!==0)throw Error('Banco em uso.');
   db.exec('PRAGMA journal_mode=DELETE;');
  }finally{db.close();}
  if(existsSync(current+'-wal')||existsSync(current+'-shm'))throw Error('Arquivos WAL ainda ativos. Preserve os dados.');
 }
 renameSync(file,current);
 unlinkSync(manifest(dir));return true;
}
