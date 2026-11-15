import { mkdirSync,openSync,closeSync,unlinkSync,chmodSync,existsSync } from 'node:fs';
import { resolve,join } from 'node:path';
import { z } from 'zod';
import { Store } from './store.js';
import { Service } from './service.js';
import { serve } from './mcp.js';
import { connect } from './whatsapp.js';
import { StartupError,startupDiagnostic } from './errors.js';
import { syncMetadata } from './metadata.js';
async function main(){
 if(existsSync('.env'))process.loadEnvFile('.env');
 const config=z.object({WA_MODE:z.enum(['demo','real']).default('demo'),WA_DATA_DIR:z.string().min(1).default('./data')}).parse(process.env);
 const command=z.enum(['serve','pair','listen','sync-metadata','chats','aliases','allow','revoke']).parse(process.argv[2]??'serve');
 if((command==='listen'||command==='pair'||command==='sync-metadata')&&config.WA_MODE!=='real')throw new StartupError('MODE_REQUIRED');
 if(command==='pair'&&!process.stderr.isTTY)throw new StartupError('TERMINAL_REQUIRED');
 const dir=resolve(config.WA_DATA_DIR,config.WA_MODE);mkdirSync(dir,{recursive:true,mode:0o700});
 const lock=join(dir,'owner.lock');let fd:number;try{fd=openSync(lock,'wx',0o600);}catch(e){if((e as NodeJS.ErrnoException).code==='EEXIST')throw new StartupError('OWNER_LOCKED');throw e;}
 let store:Store|undefined,stop:(()=>void)|undefined,closed=false,deadline:NodeJS.Timeout|undefined;
 const cleanup=()=>{if(closed)return;closed=true;clearTimeout(deadline);stop?.();store?.close();closeSync(fd);unlinkSync(lock);};
 process.once('exit',cleanup);process.once('SIGINT',()=>process.exit(0));process.once('SIGTERM',()=>process.exit(0));
 try{
 store=new Store(join(dir,'store.db'));if(process.platform!=='win32')chmodSync(join(dir,'store.db'),0o600);
 const service=new Service(store,config.WA_MODE);
 if(config.WA_MODE==='demo'){
  store.chat('demo-joao-1','João Fictício');store.chat('demo-joao-2','João Exemplo');store.chat('demo-off','Privado Fictício');
  // Demo também exige concessão explícita pelo operador.
  store.message('demo-joao-1','m1','demo',Date.UTC(2026,0,1,12),'Reunião fictícia às 15h.');service.state='demo';
 }
 if(command==='chats'){console.log(JSON.stringify(store.db.prepare('SELECT id,name,policy FROM chats ORDER BY id').all(),null,2));cleanup();return;}
 if(command==='aliases'){console.log(JSON.stringify(store.operatorAliases(),null,2));cleanup();return;}
 if(command==='allow'||command==='revoke'){store.policy(z.string().min(1).max(200).parse(process.argv[3]),command==='allow'?'read_only':'off');console.log('Política atualizada.');cleanup();return;}
 if(config.WA_MODE==='real')stop=connect(service,command==='pair',command==='serve'?undefined:state=>{
  const events:Record<string,string>={text_stored:'Evento de texto armazenado (sem exibir conteúdo).',blocked_linked_identity:'Evento descartado: outro ID vinculado está autorizado. Pare e execute aliases para conferir.',blocked_policy:'Evento descartado: conversa sem autorização.',unsupported_content:'Evento autorizado sem texto compatível com o MVP.'};
  if(events[state]){process.stderr.write(JSON.stringify({event:state,help:events[state]})+'\n');return;}
  const labels:Record<string,string>={connecting:'Conectando...',open:command==='sync-metadata'?'Conectado. Consultando metadados...':'Conectado. Aguardando novos eventos; Ctrl+C para encerrar.',close:'Conexão fechada.',logged_out:'Sessão desconectada pelo WhatsApp. Execute pair novamente.',retries_exhausted:'Tentativas esgotadas. Encerre e tente novamente.',pairing_required:'Pareamento necessário. Encerre e execute pair.'};
  process.stderr.write((labels[state]??state)+'\n');
 },command==='sync-metadata'?async source=>{
  const result=await syncMetadata(service.store,source);
  process.stderr.write(JSON.stringify({event:'metadata_sync',...result})+'\n');
  process.exit(result.app_state_ok&&result.groups_ok?0:1);
 }:undefined);
 if(command==='sync-metadata')deadline=setTimeout(()=>{
  process.stderr.write('{"event":"metadata_timeout","help":"Consulta não terminou em 90 segundos. Sessão preservada; tente novamente depois."}\n');
  process.exit(1);
 },90000);
 if(command==='serve'){const server=await serve(service);server.server.onclose=()=>process.exit(0);}
 else process.stderr.write(command==='pair'?'Pareamento ativo. Se houver QR, escaneie em WhatsApp > Dispositivos conectados. Aguarde Conectado.\n':command==='sync-metadata'?'Sincronização local explícita de metadados. Sem importar histórico de mensagens.\n':'Usando sessão salva. Sem importar histórico; aguardando eventos novos.\n');
 }catch(e){cleanup();throw e;}
}
main().catch(error=>{process.stderr.write(JSON.stringify(startupDiagnostic(error))+'\n');process.exitCode=1;});
