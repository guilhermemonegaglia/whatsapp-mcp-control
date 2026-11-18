import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { settingsSchema,defaultSettings } from './panel-settings.js';
export class Store {
 db: DatabaseSync;
 constructor(path: string) {
  this.db = new DatabaseSync(path);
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
 }
 audit(source:string,event:string,outcome='ok'){
  this.db.prepare('INSERT INTO activity(time,source,event,outcome) VALUES(?,?,?,?)').run(Date.now(),source,event,outcome);
  // Metadados operacionais limitados, sem nomes, destinatários, mensagens ou segredos.
  this.db.prepare('DELETE FROM activity WHERE id <= (SELECT COALESCE(MAX(id),0)-10000 FROM activity)').run();
 }
 settings(){const row=this.db.prepare("SELECT value FROM metadata WHERE id='panel_settings'").get();return row?settingsSchema.parse(JSON.parse(String(row.value))):{...defaultSettings};}
 saveSettings(input:unknown){const value=settingsSchema.parse(input);this.db.prepare("INSERT INTO metadata VALUES('panel_settings',?) ON CONFLICT(id) DO UPDATE SET value=excluded.value").run(JSON.stringify(value));this.audit('panel','settings_saved');return value;}
 autoSend(id:string){return !!this.db.prepare("SELECT 1 FROM direct_send d JOIN chats c ON c.id=d.chat WHERE c.id=? AND c.policy='draft_and_send'").get(id);}
 chat(id: string, name?: string | null) { this.db.prepare(`INSERT INTO chats(id,name) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET name=CASE WHEN excluded.name='' THEN chats.name ELSE excluded.name END`).run(id,name || ''); }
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
  const id=createHash('sha256').update(JSON.stringify([chat,provider,sender])).digest('hex');
  this.db.prepare('INSERT INTO messages(id,chat,provider_id,sender,time,text) VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET text=excluded.text').run(id,chat,provider,sender,time,text.slice(0,65536));
 }
 remove(chat: string, provider?: string) { this.db.prepare('UPDATE messages SET text=\'\',deleted=1 WHERE chat=? AND (? IS NULL OR provider_id=?)').run(chat,provider??null,provider??null); }
 close(){this.db.close();}
}
