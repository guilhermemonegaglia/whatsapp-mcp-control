import {z} from 'zod';
import {jidNormalizedUser} from 'baileys';
import {randomUUID} from 'node:crypto';
import type {Store} from './store.js';

const slot=z.strictObject({namespace:z.union([z.literal(''),z.string().uuid()]),browser:z.enum(['chrome','desktop']),account:z.string().min(1).optional()});
export const sessionSchema=z.strictObject({version:z.literal(1),active:slot,previous:slot.optional(),pending:z.strictObject({slot,expected:z.string().min(1),started:z.number().int().positive(),expires:z.number().int().positive(),backup:z.string().regex(/^before-history-[a-f0-9-]+\.db$/) }).optional()});
type SessionState=z.infer<typeof sessionSchema>;
export const authKey=(namespace:string,id:string)=>namespace?`bootstrap/${z.string().uuid().parse(namespace)}/${id}`:id;
const account=(id:string|undefined)=>id?jidNormalizedUser(id):undefined;

// Cada vínculo usa seu próprio conjunto de chaves. Nunca copia chaves de uma sessão
// para outra e nunca apaga o vínculo anterior para iniciar uma tentativa.
export class WhatsAppSession {
 constructor(private store:Store,private now=Date.now){}
 state():SessionState{const row=this.store.db.prepare("SELECT value FROM metadata WHERE id='wa_session'").get();return row?sessionSchema.parse(JSON.parse(String(row.value))):{version:1,active:{namespace:'',browser:'chrome'}};}
 private save(state:SessionState){this.store.db.prepare('INSERT INTO metadata VALUES(?,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value').run('wa_session',JSON.stringify(sessionSchema.parse(state)));}
 current(){const state=this.state();return state.pending?.slot??state.active;}
 private identity(namespace:string){const row=this.store.db.prepare('SELECT value FROM auth WHERE id=?').get(authKey(namespace,'creds'));return row?account(JSON.parse(String(row.value)).me?.id):undefined;}
 prepare(backup:string){
  const state=this.state();if(state.pending)throw Error('Já existe um pareamento de histórico pendente.');
  const expected=this.identity(state.active.namespace);if(!expected)throw Error('Vincule sua conta antes de solicitar uma nova sincronização.');
  state.pending={slot:{namespace:randomUUID(),browser:'desktop'},expected,started:this.now(),expires:this.now()+10*60000,backup};
  this.save(state);this.store.audit('panel','history_bootstrap_prepared');
 }
 firstPair(){const state=this.state();if(!state.pending&&!this.identity(state.active.namespace)){state.active.browser='desktop';this.save(state);}}
 allows(namespace:string,id:string|undefined){
  const state=this.state(),identity=account(id);if(!identity)return false;
  if(state.pending)return namespace===state.pending.slot.namespace&&identity===state.pending.expected;
  return namespace===state.active.namespace&&(!state.active.account||identity===state.active.account);
 }
 connected(namespace:string,id:string|undefined){
  if(!this.allows(namespace,id))throw Error('A conta do novo vínculo não corresponde à conta anterior.');
  const state=this.state();if(state.pending){state.previous={...state.active,account:state.pending.expected};state.active={...state.pending.slot,account:state.pending.expected};delete state.pending;this.store.audit('server','history_bootstrap_linked');}
  else state.active.account=account(id);
  this.save(state);
 }
 rollback(){
  const state=this.state();if(state.pending)delete state.pending;
  else if(state.previous){state.active=state.previous;delete state.previous;}
  else throw Error('Não existe sessão anterior para restaurar.');
  this.save(state);this.store.audit('panel','history_bootstrap_rollback');
 }
 expired(){const pending=this.state().pending;return !!pending&&pending.expires<=this.now();}
 status(){const state=this.state();return {target_per_chat:200,pending:!!state.pending,expires:state.pending?.expires??null,can_rollback:!!state.pending||!!state.previous,browser:this.current().browser,backup_created:!!state.pending||!!state.previous,requires_same_account:true};}
}
