import { BufferJSON,initAuthCreds,proto,type AuthenticationState,type SignalDataTypeMap } from 'baileys';
import { Store } from './store.js';
import { StartupError } from './errors.js';
import {authKey} from './wa-session.js';
export function requireLinkedIdentity(creds:Pick<AuthenticationState['creds'],'me'>) {
 if(!creds.me?.id)throw new StartupError('SESSION_REQUIRED');
}
export function auth(store:Store,namespace=''):{state:AuthenticationState,save:()=>void}{
 const get=(id:string)=>{const r=store.db.prepare('SELECT value FROM auth WHERE id=?').get(authKey(namespace,id));return r?JSON.parse(String(r.value),BufferJSON.reviver):undefined;};
 const put=(id:string,value:unknown)=>store.db.prepare('INSERT INTO auth VALUES(?,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value').run(authKey(namespace,id),JSON.stringify(value,BufferJSON.replacer));
 const creds=get('creds')??initAuthCreds();
 const state:AuthenticationState={creds,keys:{get:(type,ids)=>{const result:Record<string,SignalDataTypeMap[typeof type]>={};for(const id of ids){let v=get(`${type}:${id}`);if(v&&type==='app-state-sync-key')v=proto.Message.AppStateSyncKeyData.fromObject(v);if(v)result[id]=v;}return result;},set:data=>{store.db.exec('BEGIN IMMEDIATE');try{for(const [type,values] of Object.entries(data))for(const [id,value] of Object.entries(values??{})){if(value)put(`${type}:${id}`,value);else store.db.prepare('DELETE FROM auth WHERE id=?').run(authKey(namespace,`${type}:${id}`));}store.db.exec('COMMIT');}catch(e){store.db.exec('ROLLBACK');throw e;}}}};
 return {state,save:()=>put('creds',creds)};
}
