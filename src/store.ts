import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { settingsSchema,defaultSettings } from './panel-settings.js';
import { chatPolicySchema,newChatPolicySchema,type ChatPolicy } from './chat-policy.js';

const eligibleChats="id NOT LIKE '%@broadcast' AND id NOT LIKE '%@newsletter'";
export class Store {
 db: DatabaseSync;
 constructor(path: string) {
  this.db = new DatabaseSync(path);
  this.db.function('unicode_lower',{deterministic:true},value=>String(value??'').toLocaleLowerCase('pt-BR'));
  this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=3000;
  CREATE TABLE IF NOT EXISTS migrations(version INTEGER PRIMARY KEY);
  CREATE TABLE IF NOT EXISTS chats(id TEXT PRIMARY KEY, name TEXT NOT NULL, policy TEXT NOT NULL DEFAULT 'off' CHECK(policy IN ('off','read_only','draft_and_send')));
  CREATE TABLE IF NOT EXISTS messages(id TEXT PRIMARY KEY, chat TEXT NOT NULL REFERENCES chats(id), provider_id TEXT NOT NULL, sender TEXT NOT NULL, time INTEGER NOT NULL, text TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0);
  CREATE INDEX IF NOT EXISTS message_chat ON messages(chat,id);
  CREATE TABLE IF NOT EXISTS auth(id TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS aliases(alias TEXT PRIMARY KEY, canonical TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS metadata(id TEXT PRIMARY KEY,value TEXT NOT NULL);
  INSERT OR IGNORE INTO migrations VALUES(1);`);
  if(!this.db.prepare('SELECT 1 FROM migrations WHERE version=2').get())this.db.exec(`BEGIN IMMEDIATE;
   ALTER TABLE messages ADD COLUMN provider_key TEXT;
   CREATE TABLE drafts(id TEXT PRIMARY KEY,chat TEXT NOT NULL REFERENCES chats(id),text TEXT NOT NULL,created INTEGER NOT NULL,expires INTEGER NOT NULL,state TEXT NOT NULL CHECK(state IN ('draft','approved','processing','submitted','accepted','delivered','failed','unknown','revoked')),fingerprint TEXT NOT NULL,approval TEXT,provider_id TEXT UNIQUE);
   CREATE TRIGGER immutable_draft BEFORE UPDATE OF chat,text,created,expires,fingerprint ON drafts BEGIN SELECT RAISE(ABORT,'immutable draft'); END;
   CREATE TABLE history_requests(id TEXT PRIMARY KEY,chat TEXT NOT NULL REFERENCES chats(id),requested INTEGER NOT NULL,expires INTEGER NOT NULL,state TEXT NOT NULL,session TEXT,received INTEGER NOT NULL DEFAULT 0);
   INSERT INTO migrations VALUES(2); COMMIT;`);
  if(!this.db.prepare('SELECT 1 FROM migrations WHERE version=3').get())this.db.exec(`BEGIN IMMEDIATE;
   CREATE TABLE direct_send(chat TEXT PRIMARY KEY REFERENCES chats(id));
   INSERT INTO migrations VALUES(3); COMMIT;`);
  if(!this.db.prepare('SELECT 1 FROM migrations WHERE version=4').get())this.db.exec(`BEGIN IMMEDIATE;
   CREATE TABLE send_requests(request_id TEXT PRIMARY KEY,draft_id TEXT NOT NULL UNIQUE REFERENCES drafts(id));
   INSERT INTO migrations VALUES(4); COMMIT;`);
  if(!this.db.prepare('SELECT 1 FROM migrations WHERE version=5').get())this.db.exec(`BEGIN IMMEDIATE;
   CREATE TABLE activity(id INTEGER PRIMARY KEY AUTOINCREMENT,time INTEGER NOT NULL,source TEXT NOT NULL,event TEXT NOT NULL,outcome TEXT NOT NULL);
   CREATE TRIGGER activity_retention AFTER INSERT ON activity BEGIN DELETE FROM activity WHERE id<=NEW.id-10000; END;
   CREATE TRIGGER draft_created_activity AFTER INSERT ON drafts BEGIN
    INSERT INTO activity(time,source,event,outcome) VALUES(CAST(unixepoch('subsec')*1000 AS INTEGER),'server','draft_created',NEW.state);
   END;
   CREATE TRIGGER draft_state_activity AFTER UPDATE OF state ON drafts WHEN OLD.state!=NEW.state BEGIN
    INSERT INTO activity(time,source,event,outcome) VALUES(CAST(unixepoch('subsec')*1000 AS INTEGER),'server','draft_state',NEW.state);
   END;
   CREATE TRIGGER policy_activity AFTER UPDATE OF policy ON chats WHEN OLD.policy!=NEW.policy BEGIN
    INSERT INTO activity(time,source,event,outcome) VALUES(CAST(unixepoch('subsec')*1000 AS INTEGER),'server','policy_changed',NEW.policy);
   END;
   CREATE TRIGGER direct_enabled_activity AFTER INSERT ON direct_send BEGIN
    INSERT INTO activity(time,source,event,outcome) VALUES(CAST(unixepoch('subsec')*1000 AS INTEGER),'server','direct_send_enabled','ok');
   END;
   CREATE TRIGGER direct_disabled_activity AFTER DELETE ON direct_send BEGIN
    INSERT INTO activity(time,source,event,outcome) VALUES(CAST(unixepoch('subsec')*1000 AS INTEGER),'server','direct_send_disabled','ok');
   END;
   INSERT INTO migrations VALUES(5); COMMIT;`);
  if(!this.db.prepare('SELECT 1 FROM migrations WHERE version=6').get())this.db.exec(`BEGIN IMMEDIATE;
   CREATE TABLE message_deletions(chat TEXT NOT NULL,provider_id TEXT NOT NULL,PRIMARY KEY(chat,provider_id));
   INSERT INTO message_deletions SELECT DISTINCT chat,provider_id FROM messages WHERE deleted=1;
   UPDATE messages SET text='' WHERE deleted=1;
   INSERT INTO migrations VALUES(6); COMMIT;`);
 }
 audit(source:string,event:string,outcome='ok'){
  this.db.prepare('INSERT INTO activity(time,source,event,outcome) VALUES(?,?,?,?)').run(Date.now(),source,event,outcome);
  // Metadados operacionais limitados, sem nomes, destinatários, mensagens ou segredos.
  this.db.prepare('DELETE FROM activity WHERE id <= (SELECT COALESCE(MAX(id),0)-10000 FROM activity)').run();
 }
 settings(){const row=this.db.prepare("SELECT value FROM metadata WHERE id='panel_settings'").get();return row?settingsSchema.parse(JSON.parse(String(row.value))):{...defaultSettings};}
 saveSettings(input:unknown){const value=settingsSchema.parse(input);for(const key of ['language','history_sync_time'] as const)if(!Object.prototype.hasOwnProperty.call(input,key))Object.assign(value,{[key]:this.settings()[key]});this.db.prepare("INSERT INTO metadata VALUES('panel_settings',?) ON CONFLICT(id) DO UPDATE SET value=excluded.value").run(JSON.stringify(value));this.audit('panel','settings_saved');return value;}
 autoSend(id:string){return !!this.db.prepare("SELECT 1 FROM direct_send d JOIN chats c ON c.id=d.chat WHERE c.id=? AND c.policy='draft_and_send'").get(id);}
 newChatPolicy(){const row=this.db.prepare("SELECT value FROM metadata WHERE id='new_chat_policy'").get();return row?newChatPolicySchema.parse(JSON.parse(String(row.value))):{contacts:'off' as const,groups:'off' as const};}
 bulkPolicyStatus(){const rows=this.db.prepare(`SELECT CASE WHEN id LIKE '%@g.us' THEN 'groups' ELSE 'contacts' END kind,count(*) total FROM chats WHERE ${eligibleChats} GROUP BY kind`).all();return {counts:{contacts:Number(rows.find(r=>r.kind==='contacts')?.total??0),groups:Number(rows.find(r=>r.kind==='groups')?.total??0)},future:this.newChatPolicy()};}
 bulkPolicy(policy:ChatPolicy,includeGroups:boolean,includeFuture:boolean){
  chatPolicySchema.parse(policy);const direct=policy==='auto_send';
  const scope=`${eligibleChats}${includeGroups?'':" AND id NOT LIKE '%@g.us'"}`;
  this.db.exec('BEGIN IMMEDIATE');try{
   const result=this.db.prepare(`UPDATE chats SET policy=? WHERE ${scope}`).run(direct?'draft_and_send':policy);
   this.db.prepare(`DELETE FROM direct_send WHERE chat IN (SELECT id FROM chats WHERE ${scope})`).run();
   if(direct)this.db.prepare(`INSERT INTO direct_send(chat) SELECT id FROM chats WHERE ${scope}`).run();
   if(policy!=='draft_and_send')this.db.prepare(`UPDATE drafts SET state='revoked',approval=NULL WHERE state IN ('draft','approved') AND chat IN (SELECT id FROM chats WHERE ${scope})`).run();
   if(includeFuture){const future=this.newChatPolicy();future.contacts=policy;if(includeGroups)future.groups=policy;
    this.db.prepare("INSERT INTO metadata VALUES('new_chat_policy',?) ON CONFLICT(id) DO UPDATE SET value=excluded.value").run(JSON.stringify(future));this.audit('panel','future_policy_changed',policy);
   }
   this.audit('panel','bulk_policy_changed',policy);const status=this.bulkPolicyStatus();this.db.exec('COMMIT');return {updated:Number(result.changes),...status};
  }catch(error){this.db.exec('ROLLBACK');throw error;}
 }
 chat(id: string, name?: string | null) {
  this.db.exec('SAVEPOINT register_chat');try{
   const created=this.db.prepare('INSERT INTO chats(id,name) VALUES(?,?) ON CONFLICT(id) DO NOTHING').run(id,name||'').changes;
   if(!created){if(name)this.db.prepare('UPDATE chats SET name=? WHERE id=?').run(name,id);}
   else if(!id.toLowerCase().endsWith('@broadcast')&&!id.toLowerCase().endsWith('@newsletter')){
    const defaults=this.newChatPolicy(),policy=id.toLowerCase().endsWith('@g.us')?defaults.groups:defaults.contacts;
    if(policy!=='off'){
     this.db.prepare('UPDATE chats SET policy=? WHERE id=?').run(policy==='auto_send'?'draft_and_send':policy,id);
     if(policy==='auto_send')this.db.prepare('INSERT INTO direct_send(chat) VALUES(?)').run(id);
     this.audit('server','policy_inherited',policy);
    }
   }
   this.db.exec('RELEASE register_chat');
  }catch(error){this.db.exec('ROLLBACK TO register_chat; RELEASE register_chat');throw error;}
 }
 allowed(id: string) { return !!this.db.prepare("SELECT 1 FROM chats WHERE id=? AND policy!='off'").get(id); }
 operatorAliases() {
  return this.db.prepare(`SELECT c.id AS authorized_id,c.name AS authorized_name,
   CASE WHEN c.id=a.alias THEN a.canonical ELSE a.alias END AS counterpart_id,
   COALESCE(other.policy,'off') AS counterpart_policy
   FROM chats c JOIN aliases a ON c.id=a.alias OR c.id=a.canonical
   LEFT JOIN chats other ON other.id=CASE WHEN c.id=a.alias THEN a.canonical ELSE a.alias END
   WHERE c.policy!='off' ORDER BY c.id,counterpart_id`).all();
 }
 hasAllowedCounterpart(id:string) {
  return !!this.db.prepare(`SELECT 1 FROM aliases a JOIN chats c ON c.id=CASE WHEN a.alias=? THEN a.canonical ELSE a.alias END WHERE (a.alias=? OR a.canonical=?) AND c.policy!='off'`).get(id,id,id);
 }
 policy(id: string, policy: string) {
  if(!['off','read_only','draft_and_send','auto_send'].includes(policy))throw Error('Política inválida');
  const direct=policy==='auto_send';
  this.db.exec('BEGIN IMMEDIATE');try{
   if (!this.db.prepare('UPDATE chats SET policy=? WHERE id=?').run(direct?'draft_and_send':policy,id).changes) throw Error('Conversa indisponível');
   this.db.prepare('DELETE FROM direct_send WHERE chat=?').run(id);
   if(direct)this.db.prepare('INSERT INTO direct_send(chat) VALUES(?)').run(id);
   if(policy!=='draft_and_send')this.db.prepare("UPDATE drafts SET state='revoked',approval=NULL WHERE chat=? AND state IN ('draft','approved')").run(id);
   this.db.exec('COMMIT');
  }catch(e){this.db.exec('ROLLBACK');throw e;}
 }
 message(chat: string, provider: string, sender: string, time: number, text: string) {
  this.chat(chat); if(!this.allowed(chat)) return;
  if(this.isDeleted(chat,provider))return;
  const id=createHash('sha256').update(JSON.stringify([chat,provider,sender])).digest('hex');
  this.db.prepare('INSERT INTO messages(id,chat,provider_id,sender,time,text) VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET text=excluded.text').run(id,chat,provider,sender,time,text.slice(0,65536));
 }
 isDeleted(chat:string,provider:string){return !!this.db.prepare('SELECT 1 FROM message_deletions WHERE chat=? AND provider_id=?').get(chat,provider);}
 remove(chat: string, provider?: string) {
  this.db.exec('SAVEPOINT delete_message');try{
   if(provider!==undefined)this.db.prepare('INSERT OR IGNORE INTO message_deletions VALUES(?,?)').run(chat,provider);
   else this.db.prepare('INSERT OR IGNORE INTO message_deletions SELECT chat,provider_id FROM messages WHERE chat=?').run(chat);
   this.db.prepare('UPDATE messages SET text=\'\',deleted=1 WHERE chat=? AND (? IS NULL OR provider_id=?)').run(chat,provider??null,provider??null);
   this.db.exec('RELEASE delete_message');
  }catch(error){this.db.exec('ROLLBACK TO delete_message; RELEASE delete_message');throw error;}
 }
 close(){this.db.close();}
}
