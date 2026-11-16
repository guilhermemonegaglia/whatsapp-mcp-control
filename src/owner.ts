import { DatabaseSync } from 'node:sqlite';
import { existsSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { StartupError } from './errors.js';

// Keep an OS-backed SQLite lock for the entire lifetime of the session.
// Never unlink this file: another process may still have it open.
export function acquireOwner(dir:string):()=>void {
 if(existsSync(join(dir,'owner.lock')))throw new StartupError('LEGACY_OWNER_LOCK');
 const path=join(dir,'owner.db');
 const db=new DatabaseSync(path);
 try{
  db.exec('PRAGMA busy_timeout=0; PRAGMA journal_mode=DELETE; BEGIN EXCLUSIVE;');
  if(process.platform!=='win32')chmodSync(path,0o600);
 }catch(error){
  db.close();
  const code=(error as {errcode?:number}).errcode;
  if(code===5||code===6)throw new StartupError('OWNER_LOCKED');
  throw error;
 }
 let released=false;
 return ()=>{if(!released){released=true;db.close();}};
}
