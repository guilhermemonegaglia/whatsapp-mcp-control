import { mkdirSync,chmodSync,existsSync } from 'node:fs';
import { loadPanelPassword } from './panel-password.js';
import { startPanel } from './panel.js';
import { acquireOwner } from './owner.js';
import { applyPendingRestore } from './restore.js';
import { resolve,join } from 'node:path';
import { z } from 'zod';
import { Store } from './store.js';
import { Service } from './service.js';
import { serve } from './mcp.js';
import { startRemoteMcp } from './mcp-http.js';
import { connect } from './whatsapp.js';
import { StartupError,startupDiagnostic } from './errors.js';
import { syncMetadata } from './metadata.js';
import { createInterface } from 'node:readline/promises';
import { randomUUID } from 'node:crypto';
import { ingestMessage } from './ingest.js';
async function main(){
 if(existsSync('.env'))process.loadEnvFile('.env');
 const config=z.object({WA_MODE:z.enum(['demo','real']).default('demo'),WA_DATA_DIR:z.string().min(1).default('./data')}).parse(process.env);
 const command=z.enum(['panel','serve','pair','listen','sync-metadata','chats','aliases','allow','allow-send','allow-auto-send','revoke','draft-message','show-draft','approve-draft','revoke-draft','send-draft','history','history-status']).parse(process.argv[2]??'serve');
 if((command==='approve-draft'||command==='draft-message')&&(!process.stdin.isTTY||!process.stderr.isTTY))throw new StartupError('TERMINAL_REQUIRED');
 if((command==='listen'||command==='pair'||command==='sync-metadata')&&config.WA_MODE!=='real')throw new StartupError('MODE_REQUIRED');
 if(command==='pair'&&!process.stderr.isTTY)throw new StartupError('TERMINAL_REQUIRED');
 const dir=resolve(config.WA_DATA_DIR,config.WA_MODE);mkdirSync(dir,{recursive:true,mode:0o700});
 const releaseOwner=acquireOwner(dir);
 let store:Store|undefined,stop:(()=>void)|undefined,closed=false,deadline:NodeJS.Timeout|undefined,interruptHistory:(()=>void)|undefined;
 const cleanup=()=>{if(closed)return;closed=true;clearTimeout(deadline);try{interruptHistory?.();stop?.();store?.close();}finally{releaseOwner();}};
 process.once('exit',cleanup);
 process.once('SIGINT',()=>{if(command==='history')process.stderr.write('{"event":"history_interrupted","help":"Consulta interrompida pelo terminal antes de terminar. Não representa resposta vazia do WhatsApp."}\n');process.exit(130);});
 process.once('SIGTERM',()=>process.exit(143));
 try{
 let restored=false;
 try{if(command==='panel'||command==='serve')restored=await applyPendingRestore(dir,config.WA_MODE);}catch{throw new StartupError('RESTORE_FAILED');}
 store=new Store(join(dir,'store.db'));if(process.platform!=='win32')chmodSync(join(dir,'store.db'),0o600);
 if(restored)store.audit('panel','backup_imported');
 const service=new Service(store,config.WA_MODE);
 service.drafts.recover();
 service.history.interrupt();interruptHistory=()=>service.history.interrupt();
 if(config.WA_MODE==='demo'){
  store.chat('demo-joao-1','João Fictício');store.chat('demo-joao-2','João Exemplo');store.chat('demo-off','Privado Fictício');
  // Demo também exige concessão explícita pelo operador.
  ingestMessage(service,{key:{remoteJid:'demo-joao-1',id:'m1',fromMe:false},messageTimestamp:Date.UTC(2026,0,1,12)/1000,message:{conversation:'Reunião fictícia às 15h.'}});service.state='demo';
  service.drafts.sender={newId:()=>`demo-${randomUUID()}`,send:async()=>{}};
 }
 if(command==='chats'){console.log(JSON.stringify(store.db.prepare("SELECT id,name,CASE WHEN EXISTS(SELECT 1 FROM direct_send d WHERE d.chat=chats.id) THEN 'auto_send' ELSE policy END AS policy FROM chats ORDER BY id").all(),null,2));cleanup();return;}
 if(command==='aliases'){console.log(JSON.stringify(store.operatorAliases(),null,2));cleanup();return;}
 if(command==='history-status'){console.log(JSON.stringify(service.history.status(z.string().uuid().parse(process.argv[3])),null,2));cleanup();return;}
 if(command==='allow'||command==='allow-send'||command==='allow-auto-send'||command==='revoke'){store.policy(z.string().min(1).max(200).parse(process.argv[3]),command==='allow'?'read_only':command==='allow-send'?'draft_and_send':command==='allow-auto-send'?'auto_send':'off');console.log('Política atualizada.');cleanup();return;}
 if(command==='draft-message'){
  const terminal=createInterface({input:process.stdin,output:process.stderr});
  try {const text=await terminal.question('Digite o texto exato (uma linha, até 4096 caracteres; ainda não será enviado): ');const result=await service.execute('draft_message',{chat_id:process.argv[3],text});process.stderr.write(JSON.stringify(result,null,2)+'\n');}finally{terminal.close();}
  cleanup();return;
 }
 if(['show-draft','approve-draft','revoke-draft'].includes(command)){
  const id=z.string().uuid().parse(process.argv[3]);
  if(command==='revoke-draft')service.drafts.revoke(id);
  else {
   process.stderr.write(JSON.stringify(service.drafts.status(id),null,2)+'\n');
   if(command==='approve-draft'){
    const terminal=createInterface({input:process.stdin,output:process.stderr});
    try {const answer=await terminal.question(`Confira destinatário, texto exato e validade acima. Digite APROVAR ${id}: `);if(answer!==`APROVAR ${id}`)throw new StartupError('INVALID_INPUT');service.drafts.approve(id);process.stderr.write('Aprovação persistida. Nenhuma mensagem enviada.\n');}finally{terminal.close();}
   }
  }
  cleanup();return;
 }
 if(command==='panel'||(command==='serve'&&process.env.WA_PANEL_ENABLED==='true')){
  const remoteEnabled=z.enum(['true','false']).default('false').parse(process.env.WA_MCP_HTTP_ENABLED)==='true';
  let remote:Awaited<ReturnType<typeof startRemoteMcp>>|undefined;
  if(remoteEnabled){
   const remoteDir=resolve(config.WA_DATA_DIR,'remote');mkdirSync(remoteDir,{recursive:true,mode:0o700});
   remote=await startRemoteMcp(service,{
    host:z.enum(['127.0.0.1','0.0.0.0']).default('127.0.0.1').parse(process.env.WA_MCP_HOST),
    port:z.coerce.number().int().min(1).max(65535).default(8791).parse(process.env.WA_MCP_PORT),
    publicOrigin:z.string().url().parse(process.env.WA_MCP_PUBLIC_ORIGIN),
    behindTlsProxy:z.enum(['true','false']).default('false').parse(process.env.WA_MCP_BEHIND_TLS_PROXY)==='true',
    password:loadPanelPassword(resolve(process.env.WA_MCP_PASSWORD_FILE??process.env.WA_PANEL_PASSWORD_FILE??'./secrets/panel-password.txt')),
    authFile:join(remoteDir,'oauth.db'),
    redirectUris:process.env.WA_MCP_REDIRECT_URIS?z.array(z.string().url()).min(1).max(10).parse(JSON.parse(process.env.WA_MCP_REDIRECT_URIS)):['https://chatgpt.com/connector_platform_oauth_redirect']
   });
   if(restored)remote.oauth.revokeAll();
   stop=()=>remote?.close();
  }
  const host=z.enum(['127.0.0.1','::1','0.0.0.0']).parse(process.env.WA_PANEL_HOST??'127.0.0.1');
  const port=z.coerce.number().int().min(1).max(65535).parse(process.env.WA_PANEL_PORT??'8787');
  const allowLan=z.enum(['true','false']).default('false').parse(process.env.WA_PANEL_ALLOW_LAN)==='true';
  const panel=await startPanel(service,{host,port,origin:process.env.WA_PANEL_ORIGIN??`http://127.0.0.1:${port}`,password:loadPanelPassword(resolve(process.env.WA_PANEL_PASSWORD_FILE??'./secrets/panel-password.txt')),mcpStdio:command==='serve',dataDir:dir,allowLan,remote});
  stop=()=>{remote?.close();panel.close();};process.stderr.write(JSON.stringify({event:'panel_ready',mode:config.WA_MODE,mcp_remote:!!remote})+'\n');
  if(command==='serve'){const server=await serve(service);server.server.onclose=()=>process.exit(0);}
  return;
 }
 const networkAction=async()=>{
  if(command==='send-draft'){
   const result=await service.drafts.send(z.string().uuid().parse(process.argv[3]));
   process.stderr.write(JSON.stringify({event:'draft_result',id:result.id,state:result.state,mode:config.WA_MODE})+'\n');process.exit(result.state==='submitted'||result.state==='accepted'||result.state==='delivered'?0:1);
  }
  if(command==='history'){
   const chat=z.string().min(1).max(200).parse(process.argv[3]);const count=z.coerce.number().int().min(1).max(100).parse(process.argv[4]??'50');
   const result=await service.history.request(chat,count);
   if(result.state==='cooldown'){process.stderr.write(JSON.stringify({event:'history_cooldown',...result})+'\n');process.exit(0);}
   const id=String(result.id);
   const print=()=>{const status=service.history.status(id);process.stderr.write(JSON.stringify({event:'history_result',id,state:status.state,received:status.received,coverage:status.coverage})+'\n');return status;};
   print();
   process.stderr.write('Pedido enviado. Aguarde até 60 segundos SEM pressionar Ctrl+C. O comando encerra sozinho e mostra o resultado final.\n');
   let ticks=0;
   const poll=setInterval(()=>{try{const status=service.history.status(id);if(status.state!=='requested'){clearInterval(poll);print();process.exit(status.state==='received_partial'?0:1);}if(++ticks%10===0)process.stderr.write(JSON.stringify({event:'history_waiting',seconds_remaining:Math.max(0,Math.ceil((Number(status.expires)-Date.now())/1000)),received:status.received})+'\n');}catch{clearInterval(poll);process.exit(1);}},1000);
  }
 };
 if(config.WA_MODE==='real')stop=connect(service,command==='pair',command==='serve'?undefined:state=>{
  if(state==='closed'){process.stderr.write('Encerrado.\n');return;}
  const events:Record<string,string>={text_stored:'Evento de texto armazenado (sem exibir conteúdo).',blocked_linked_identity:'Evento descartado: outro ID vinculado está autorizado. Pare e execute aliases para conferir.',blocked_policy:'Evento descartado: conversa sem autorização.',unsupported_content:'Evento autorizado sem texto compatível com o MVP.'};
  if(events[state]){process.stderr.write(JSON.stringify({event:state,help:events[state]})+'\n');return;}
  const labels:Record<string,string>={connecting:'Conectando...',open:command==='history'?'Conectado. Solicitando histórico; aguarde o resultado final sem interromper.':command==='sync-metadata'?'Conectado. Consultando metadados...':'Conectado. Aguardando novos eventos; Ctrl+C para encerrar.',close:'Conexão fechada.',logged_out:'Sessão desconectada pelo WhatsApp. Execute pair novamente.',retries_exhausted:'Tentativas esgotadas. Encerre e tente novamente.',pairing_required:'Pareamento necessário. Encerre e execute pair.'};
  process.stderr.write((labels[state]??state)+'\n');
 },command==='send-draft'||command==='history'?async()=>{try{await networkAction();}catch(error){if(error instanceof StartupError)process.stderr.write(JSON.stringify({event:'operation_failed',code:error.code,help:error.message})+'\n');else process.stderr.write('{"event":"operation_failed","help":"Confira política de envio, aprovação/validade, ou referência de histórico. Nenhum reenvio automático."}\n');process.exit(1);}}:command==='sync-metadata'?async source=>{
  const result=await syncMetadata(service.store,source);
  process.stderr.write(JSON.stringify({event:'metadata_sync',...result})+'\n');
  process.exit(result.app_state_ok&&result.groups_ok?0:1);
 }:undefined);
 if(['sync-metadata','send-draft','history'].includes(command))deadline=setTimeout(()=>{
  process.stderr.write('{"event":"operation_timeout","help":"Prazo de 90 segundos excedido. Sessão preservada. Se era envio, não repita: confira o rascunho e o WhatsApp; processamento interrompido será unknown ao reiniciar."}\n');
  process.exit(1);
 },90000);
 if(config.WA_MODE==='demo'&&(command==='send-draft'||command==='history'))await networkAction();
 if(command==='serve'){const server=await serve(service);server.server.onclose=()=>process.exit(0);}
 else process.stderr.write(command==='history'?'Consulta explícita de histórico pela sessão salva; aguarde o resultado final.\n':command==='pair'?'Pareamento ativo. Se houver QR, escaneie em WhatsApp > Dispositivos conectados. Aguarde Conectado.\n':command==='sync-metadata'?'Sincronização local explícita de metadados. Sem importar histórico de mensagens.\n':'Usando sessão salva. Sem importar histórico; aguardando eventos novos.\n');
 }catch(e){cleanup();throw e;}
}
main().catch(error=>{process.stderr.write(JSON.stringify(startupDiagnostic(error))+'\n');process.exitCode=1;});
