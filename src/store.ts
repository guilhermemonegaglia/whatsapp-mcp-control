import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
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
 }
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
 policy(id: string, policy: string) { if (!this.db.prepare('UPDATE chats SET policy=? WHERE id=?').run(policy,id).changes) throw Error('Conversa indisponível'); }
 message(chat: string, provider: string, sender: string, time: number, text: string) {
  this.chat(chat); if(!this.allowed(chat)) return;
  const id=createHash('sha256').update(JSON.stringify([chat,provider,sender])).digest('hex');
  this.db.prepare('INSERT INTO messages(id,chat,provider_id,sender,time,text) VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET text=excluded.text').run(id,chat,provider,sender,time,text.slice(0,65536));
 }
 remove(chat: string, provider?: string) { this.db.prepare('UPDATE messages SET text=\'\',deleted=1 WHERE chat=? AND (? IS NULL OR provider_id=?)').run(chat,provider??null,provider??null); }
 close(){this.db.close();}
}
