import {t,setLanguage,getLanguage,locale,createStaticTranslator} from './i18n.js';

const $=id=>document.getElementById(id);
const translateStatic=createStaticTranslator(document);
let preferences={language:'pt-BR',timezone:'America/Sao_Paulo',draft_ttl_seconds:900,page_limit:100};
let csrf='',nextCursor=null,activityCursor=null,searchTimer,view='overview',refreshing=false,lastDiagnostics;
const modes={off:'Desativada',read_only:'Somente leitura',draft_and_send:'Rascunhos',auto_send:'Envio direto'};
const states={draft:'Rascunho',approved:'Aprovada',processing:'Em processamento',submitted:'Submetida',accepted:'Aceita pelo provedor',delivered:'Entrega confirmada',failed:'Falhou',unknown:'Resultado desconhecido',revoked:'Revogada'};
const connectionLabels={demo:'Demonstração',offline:'Desconectado',connecting:'Conectando',open:'Conectado',close:'Reconectando',closed:'Desconectado',pairing_required:'Vincule sua conta',logged_out:'Sessão encerrada',retries_exhausted:'Reconexão pausada',account_mismatch:'Conta diferente: restaure o vínculo anterior'};
const eventLabels={panel_started:'Painel iniciado',login:'Login no painel',logout:'Saída do painel',session_revoked:'Sessão encerrada pelo operador',settings_saved:'Preferências salvas',diagnostics:'Verificação do banco',backup_exported:'Backup exportado',connection_requested:'Pareamento solicitado',metadata_sync:'Sincronização de metadados',policy_changed:'Permissão de conversa alterada',direct_send_enabled:'Envio direto habilitado',direct_send_disabled:'Envio direto desabilitado',draft_created:'Rascunho criado',draft_state:'Estado do envio atualizado',connection_status:'Consulta de conexão',list_chats:'Consulta de conversas',search_contacts:'Pesquisa de contatos',read_messages:'Consulta de mensagens',search_messages:'Pesquisa de mensagens',draft_message:'Preparação de rascunho',send_message:'Solicitação de envio',get_draft_status:'Consulta de rascunho',send_approved_draft:'Envio de rascunho aprovado',request_history:'Solicitação de histórico',get_history_status:'Consulta de histórico',backup_validated:'Backup validado',backup_import_scheduled:'Importação programada',backup_imported:'Backup importado',backup_import_cancelled:'Importação cancelada',bulk_policy_changed:'Permissão aplicada em lote',future_policy_changed:'Regra de novas conversas alterada',policy_inherited:'Nova conversa recebeu a permissão padrão'};
const sources={panel:'Painel',mcp:'Cliente MCP',server:'Servidor'};

function setPasswordVisibility(visible){
 $('password').type=visible?'text':'password';const label=t(visible?'Ocultar senha':'Mostrar senha');
 $('password-toggle').setAttribute('aria-label',label);$('password-toggle').title=label;$('password-toggle').setAttribute('aria-pressed',String(visible));
 $('eye-open').toggleAttribute('hidden',visible);$('eye-closed').toggleAttribute('hidden',!visible);
}
function setSidebar(collapsed,persist=true){
 $('app').classList.toggle('sidebar-collapsed',collapsed);const label=t(collapsed?'Expandir menu':'Recolher menu');
 $('sidebar-toggle').setAttribute('aria-expanded',String(!collapsed));$('sidebar-toggle').setAttribute('aria-label',label);$('sidebar-toggle').title=label;$('sidebar-toggle').querySelector('.nav-label').textContent=label;
 if(persist)try{localStorage.setItem('wa-sidebar-collapsed',String(collapsed));}catch{}
}
function applyLanguage(language){
 setLanguage(language);translateStatic();$('setting-language').value=getLanguage();
 setSidebar($('app').classList.contains('sidebar-collapsed'),false);setPasswordVisibility($('password').type==='text');
 $('page-title').textContent=document.querySelector('[data-view="'+view+'"]').getAttribute('aria-label');
 $('notice').hidden=true;$('settings-saved').textContent='';$('language-saved').textContent='';
 try{localStorage.setItem('wa-panel-language',getLanguage());}catch{}
}
function notice(text,error=false){$('notice').textContent=t(text);$('notice').classList.toggle('error',error);$('notice').hidden=false;}
async function api(path,data){
 const response=await fetch(path,{method:data===undefined?'GET':'POST',credentials:'same-origin',headers:data===undefined?{}:{'Content-Type':'application/json','X-CSRF-Token':csrf},body:data===undefined?undefined:JSON.stringify(data)});
 const result=await response.json();if(!response.ok){if(response.status===401){$('login').hidden=false;$('app').hidden=true;csrf='';}throw Error(t(result.error||'Não foi possível concluir.'));}return result;
}
// node recebe também conteúdo não confiável. Tradução ocorre apenas nas chamadas de UI.
function node(tag,text,className){const n=document.createElement(tag);if(text!==undefined)n.textContent=text;if(className)n.className=className;return n;}
function ui(tag,text,className){return node(tag,t(text),className);}
function date(value){return value?new Date(value).toLocaleString(locale(),{timeZone:preferences.timezone}):t('Ainda não registrado');}
function details(target,entries){$(target).replaceChildren();for(const [label,value]of entries)$(target).append(ui('dt',label),node('dd',String(value)));}
async function confirmAction(title,detail,text=''){
 const dialog=$('confirm');$('confirm-title').textContent=t(title);$('confirm-detail').textContent=detail;$('confirm-text').textContent=text;$('confirm-text').hidden=!text;
 dialog.returnValue='cancel';dialog.showModal();return new Promise(resolve=>dialog.addEventListener('close',()=>resolve(dialog.returnValue==='confirm'),{once:true}));
}
async function action(button,fn){button.disabled=true;try{await fn();}catch(error){notice(error.message,true);}finally{if(['history-bootstrap','history-rollback'].includes(button.id))await status().catch(()=>{button.disabled=false;});else button.disabled=button.id==='import-backup'&&button.dataset.pending==='true';}}
async function status(){
 const data=await api('/api/status');$('mode').textContent=t(data.mode==='demo'?'DEMONSTRAÇÃO · DADOS FICTÍCIOS':'CONTA REAL');$('state').textContent=t(connectionLabels[data.state]||data.state);
 $('connection-help').textContent=t(data.mode==='demo'?'Ambiente de teste. Nenhuma mensagem real será enviada.':data.state==='open'?'Sessão ativa. As permissões das conversas continuam sob seu controle.':data.qr_available?'Abra Dispositivos conectados no celular e escaneie o QR abaixo.':'Use Conectar WhatsApp para iniciar o pareamento. A sessão já salva é retomada ao iniciar o serviço.');
 $('connect').disabled=data.mode==='demo'||['open','connecting','close'].includes(data.state);$('sync').disabled=data.mode!=='demo'&&data.state!=='open';$('qr').hidden=!data.qr_available;
 if(data.qr_available)$('qr').src='/api/qr?t='+Date.now();else $('qr').removeAttribute('src');
 const history=await api('/api/history/bootstrap');
 $('history-bootstrap').disabled=!history.available||history.pending;
 $('history-rollback').hidden=!history.can_rollback;$('history-rollback').disabled=!history.available;
 $('history-progress').textContent=history.pending?t('Leia o QR com a mesma conta até {expires}.',{expires:date(history.expires)}):t('{ready} de {total} conversas autorizadas têm pelo menos 200 textos locais. Cobertura parcial.',{ready:history.counts.ready,total:history.counts.authorized});
}
async function chats(append=false){
 const data=await api('/api/chats?policy='+encodeURIComponent($('chat-policy').value)+'&kind='+encodeURIComponent($('chat-kind').value)+'&search='+encodeURIComponent($('search').value)+'&cursor='+encodeURIComponent(append?nextCursor||'':''));
 if(!append)$('chat-rows').replaceChildren();
 for(const chat of data.items){
  const row=node('tr'),identity=node('td'),name=node('strong',chat.name||t('Sem nome')),id=node('small',chat.id);identity.append(name,id);
  if(chat.history)identity.append(node('small',t('{count} textos locais · meta: 200',{count:chat.history.available})+' · '+t(chat.history.target_reached?'Meta atingida':'Cobertura parcial')));
  const cell=node('td'),select=node('select');select.setAttribute('aria-label',t('Acesso de {name}',{name:chat.name||chat.id}));
  for(const [value,label]of Object.entries(modes)){const option=ui('option',label);option.value=value;select.append(option);}select.value=chat.policy;
  select.addEventListener('change',()=>action(select,async()=>{
   const policy=select.value;select.value=chat.policy;
   const detail=t(policy==='auto_send'?'A IA poderá ler e enviar nesta conversa sem aprovação por mensagem.':policy==='off'?'A IA perderá o acesso. Rascunhos pendentes serão revogados.':'As novas permissões serão aplicadas imediatamente.');
   if(!await confirmAction(modes[policy],(chat.name||t('Sem nome'))+' · '+chat.id+'\n'+detail))return;
   await api('/api/policy',{chat_id:chat.id,policy});chat.policy=policy;select.value=policy;notice('Permissão salva.');
  }));cell.append(select);row.append(identity,cell);$('chat-rows').append(row);
 }
 nextCursor=data.next_cursor;$('more-chats').hidden=!nextCursor;$('chat-empty').hidden=$('chat-rows').children.length>0;
}
async function drafts(){
 const data=await api('/api/drafts');$('draft-list').replaceChildren();$('draft-empty').hidden=data.items.length>0;
 for(const draft of data.items){
  const card=node('article',undefined,'card draft'),head=node('div',undefined,'card-heading');head.append(node('h2',draft.name||t('Sem nome')),ui('span',states[draft.state]||draft.state,'pill'));
  card.append(head,node('p',draft.chat,'identity'),node('pre',draft.text),node('small',t('Criado em {created} · Validade {expires}',{created:date(draft.created),expires:date(draft.expires)})));
  const actions=node('div',undefined,'actions');
  const add=(label,path)=>{const button=ui('button',label,path==='send'?'':'secondary');button.addEventListener('click',()=>action(button,async()=>{
   if(!await confirmAction(label,draft.chat+'\n'+t('Rascunho {id}',{id:draft.id}),draft.text))return;
   const result=await api('/api/drafts/'+path,{draft_id:draft.id,confirmation:draft.id});
   notice(path==='approve'?'Aprovação salva. Nenhuma mensagem enviada.':path==='revoke'?'Rascunho revogado.':t('Resultado: {state}. Submetida não comprova entrega.',{state:t(states[result.state]||result.state)}));await drafts();
  }));actions.append(button);};
  const valid=draft.expires>Date.now();if(draft.state==='draft'&&valid)add('Aprovar','approve');if(draft.state==='approved'&&valid)add('Enviar agora','send');if(['draft','approved'].includes(draft.state))add('Revogar','revoke');if(!valid&&['draft','approved'].includes(draft.state))actions.append(ui('small','Validade encerrada.'));
  card.append(actions);$('draft-list').append(card);
 }
}
async function overview(){
 const data=await api('/api/overview'),c=data.counts;$('overview-metrics').replaceChildren();
 for(const [label,value,hint]of [['Conversas autorizadas',c.authorized,t('{count} cadastradas',{count:c.chats})],['Envio direto',c.direct_send,t('Conversas com autorização persistente')],['Rascunhos pendentes',c.pending,t('Dentro da validade')],['Mensagens locais',c.messages,t('Histórico parcial')]]){const card=node('article',undefined,'card metric');card.append(ui('span',label),node('strong',String(value)),node('small',hint));$('overview-metrics').append(card);}
 details('overview-status',[['WhatsApp',t(connectionLabels[data.state]||data.state)],['Em execução',t('{hours}h {minutes}min',{hours:Math.floor(data.uptime_seconds/3600),minutes:Math.floor(data.uptime_seconds%3600/60)})],['Iniciado em',date(data.started)],['Último evento observado',date(data.last_sync_utc)],['Metadados consultados',date(data.last_metadata_sync)]]);
 $('overview-alerts').replaceChildren();const alerts=[];
 if(data.mode==='demo')alerts.push(t('Ambiente de demonstração: os dados são fictícios e nenhum envio real é feito.'));
 if(data.mode!=='demo'&&data.state!=='open')alerts.push(t('O WhatsApp está indisponível. Confira a aba Conexão antes de enviar.'));
 if(c.unknown>0)alerts.push(t('{count} envio(s) com resultado desconhecido. Confira no WhatsApp; não repita automaticamente.',{count:c.unknown}));
 if(c.pending>0)alerts.push(t('{count} rascunho(s) aguardando revisão ou envio. Consulte Rascunhos.',{count:c.pending}));
 if(!alerts.length)alerts.push(t('Nenhum aviso operacional no momento.'));for(const text of alerts)$('overview-alerts').append(node('p',text));
}
async function activity(append=false){
 const data=await api('/api/activity?source='+encodeURIComponent($('activity-source').value)+(append&&activityCursor?'&cursor='+activityCursor:''));if(!append)$('activity-rows').replaceChildren();
 for(const item of data.items){const row=node('tr'),result=item.outcome==='ok'?'Concluído':item.outcome==='error'?'Falha ou operação recusada':states[item.outcome]||modes[item.outcome]||item.outcome;row.append(node('td',date(item.time)),ui('td',eventLabels[item.event]||item.event),ui('td',sources[item.source]||item.source),ui('td',result));$('activity-rows').append(row);}
 activityCursor=data.next_cursor;$('more-activity').hidden=!activityCursor;$('activity-empty').hidden=$('activity-rows').children.length>0;
}
async function sessions(){
 const data=await api('/api/sessions');$('session-list').replaceChildren();
 for(const item of data.items){const row=node('div',undefined,'session-row'),text=node('div');text.append(ui('strong',item.current?'Este navegador':'Outra sessão'),node('small',t('Início: {date}',{date:date(item.created)})),node('small',t('Expira: {date}',{date:date(item.expires)})));row.append(text);
  if(item.current)row.append(ui('span','Atual','pill'));else{const button=ui('button','Encerrar','secondary');button.addEventListener('click',()=>action(button,async()=>{if(!await confirmAction('Encerrar sessão?',t('Esse navegador precisará entrar novamente com a senha do painel.')))return;await api('/api/sessions/revoke',{session_id:item.id});await sessions();notice('Sessão encerrada.');}));row.append(button);}$('session-list').append(row);
 }
}
async function settings(){preferences=await api('/api/settings');if(getLanguage()!==preferences.language)applyLanguage(preferences.language);$('setting-language').value=preferences.language;$('setting-timezone').value=preferences.timezone;$('setting-history-time').value=preferences.history_sync_time;$('setting-ttl').value=preferences.draft_ttl_seconds/60;$('setting-limit').value=preferences.page_limit;await sessions();}
function renderDiagnostics(){if(lastDiagnostics)$('diagnostics-result').textContent=lastDiagnostics.integrity&&lastDiagnostics.foreign_keys?t('Verificado em {date}. Estrutura e referências do banco sem erros.',{date:date(lastDiagnostics.checked_at)}):t('A verificação encontrou problemas. Preserve os dados e consulte o diagnóstico antes de continuar.');}
async function system(){
 await remoteConnections();
 const data=await api('/api/system');$('stdio-state').textContent=t(data.mcp_stdio?'Ativo neste processo':'Disponível · processo separado');$('container-state').textContent=t(data.in_container?'Container detectado':'Execução local');
 details('system-details',[['Aplicação','Whatsapp MCP Control '+data.version],['Node.js',data.node],['Sistema',data.platform],['Banco local',t('{size} MB (sem WAL)',{size:(data.database_bytes/1048576).toLocaleString(locale(),{maximumFractionDigits:2})})],['Migrações',data.migrations.join(', ')],['Credenciais salvas',t(data.session_saved?'Sim':'Não')],['Origem do painel',data.panel_origin],['MCP remoto',t(data.mcp_remote?'OAuth habilitado':'Desativado')]]);renderDiagnostics();
}
async function remoteConnections(){
 const data=await api('/api/remote');$('remote-state').textContent=t(data.enabled?'OAuth habilitado':'Desativado');
 $('remote-url').hidden=!data.enabled;$('remote-url').textContent=data.url||'';
 $('remote-help').textContent=t(data.enabled?'Use esta URL MCP no ChatGPT, selecione OAuth e autorize com a senha do operador. A disponibilidade depende da sua conta e do acesso HTTPS.':'MCP remoto desativado. Configure HTTPS e OAuth no servidor antes de conectar o ChatGPT.');
 $('remote-connections').replaceChildren();if(!data.items.length)$('remote-connections').append(ui('p','Nenhuma conexão remota autorizada.'));
 for(const item of data.items){const row=node('div',undefined,'session-row'),info=node('div');info.append(node('strong',item.name),node('small',t('Criado em {created} · Validade {expires}',{created:date(item.created),expires:date(item.expires)})));const button=ui('button','Revogar','secondary');button.addEventListener('click',()=>action(button,async()=>{if(!await confirmAction('Revogar conexão remota?',item.name+'\n'+t('Novas chamadas deste cliente serão recusadas. Operações já submetidas não são desfeitas.')))return;await api('/api/remote/revoke',{id:item.id});await remoteConnections();notice('Conexão remota revogada.');}));row.append(info,button);$('remote-connections').append(row);}
}
function futurePolicyText(info){return t('Novas conversas: {contacts}. Novos grupos: {groups}. Alterações individuais são preservadas.',{contacts:t(modes[info.future.contacts]),groups:t(modes[info.future.groups])});}
async function refreshBulkPolicy(){const info=await api('/api/policy/bulk');$('bulk-policy-note').textContent=futurePolicyText(info);return info;}
async function importStatus(){
 const data=await api('/api/backup/import-status');$('import-backup').dataset.pending=String(!!data.pending);$('import-backup').disabled=!data.available||!!data.pending;$('cancel-import').hidden=!data.pending;
 $('import-result').textContent=t(data.pending?'Importação confirmada. Pare o processo com Ctrl+C e inicie novamente para aplicar. O banco atual será preservado antes da troca.':data.available?'Selecione um .db exportado por esta versão do painel, de até 100 MB. A validação não altera o banco atual.':'Importação indisponível: esta instância não informou o diretório de dados.');
}
async function loadView(){if(view==='overview')await overview();if(view==='chats'){await chats();await refreshBulkPolicy();}if(view==='drafts')await drafts();if(view==='activity')await activity();if(view==='settings')await settings();if(view==='clients'||view==='maintenance')await system();if(view==='maintenance')await importStatus();}
async function enter(){preferences=await api('/api/settings');applyLanguage(preferences.language);$('login').hidden=true;$('app').hidden=false;await status();await loadView();}

$('password-toggle').addEventListener('click',()=>setPasswordVisibility($('password').type==='password'));
$('sidebar-toggle').addEventListener('click',()=>setSidebar(!$('app').classList.contains('sidebar-collapsed')));
$('sidebar-backdrop').addEventListener('click',()=>setSidebar(true));
document.addEventListener('keydown',event=>{if(event.key==='Escape'&&!$('confirm').open&&matchMedia('(max-width: 680px)').matches)setSidebar(true);});
$('login-form').addEventListener('submit',async event=>{event.preventDefault();setPasswordVisibility(false);const button=event.submitter;button.disabled=true;try{const data=await api('/api/login',{password:$('password').value});$('password').value='';csrf=data.csrf;$('login-error').textContent='';await enter();}catch(error){$('login-error').textContent=t(error.message);}finally{button.disabled=false;}});
for(const button of document.querySelectorAll('[data-view]'))button.addEventListener('click',()=>action(button,async()=>{view=button.dataset.view;$('page-title').textContent=button.getAttribute('aria-label');for(const section of document.querySelectorAll('.view'))section.hidden=section.id!==view;for(const nav of document.querySelectorAll('[data-view]')){nav.classList.toggle('active',nav===button);if(nav===button)nav.setAttribute('aria-current','page');else nav.removeAttribute('aria-current');}if(matchMedia('(max-width: 680px)').matches)setSidebar(true);await loadView();}));
$('logout').addEventListener('click',()=>action($('logout'),async()=>{await api('/api/logout',{});csrf='';$('app').hidden=true;$('login').hidden=false;$('qr').removeAttribute('src');$('chat-rows').replaceChildren();$('draft-list').replaceChildren();}));
$('connect').addEventListener('click',()=>action($('connect'),async()=>{await api('/api/connect',{});notice('Pareamento iniciado. Aguarde o QR Code.');await status();}));
$('history-bootstrap').addEventListener('click',()=>action($('history-bootstrap'),async()=>{
 if(!await confirmAction('Sincronizar últimas 200',t('Será criado um backup privado. A conexão atual será pausada para um novo pareamento. Leia o QR com a mesma conta; mensagens e permissões serão preservadas. O WhatsApp pode enviar menos de 200 mensagens.')) )return;
 await api('/api/history/bootstrap',{confirmation:'SINCRONIZAR 200'});notice('Backup criado. Aguarde o QR e vincule a mesma conta.');await status();
}));
$('history-rollback').addEventListener('click',()=>action($('history-rollback'),async()=>{
 if(!await confirmAction('Voltar ao vínculo anterior',t('A tentativa atual será encerrada e a sessão anterior será retomada. As mensagens já recuperadas permanecerão no banco.')) )return;
 await api('/api/history/rollback',{confirmation:'RESTAURAR SESSAO'});notice('Vínculo anterior retomado.');await status();
}));
$('sync').addEventListener('click',()=>action($('sync'),async()=>{const result=await api('/api/sync',{});notice(result.mode==='demo'?'Contatos fictícios disponíveis.':result.app_state_ok&&result.groups_ok?'Metadados atualizados. Nenhuma conversa foi liberada.':'Atualização parcial. Nem todos os metadados foram obtidos.');}));
$('refresh-chats').addEventListener('click',()=>action($('refresh-chats'),()=>chats()));$('more-chats').addEventListener('click',()=>action($('more-chats'),()=>chats(true)));$('refresh-drafts').addEventListener('click',()=>action($('refresh-drafts'),drafts));
$('search').addEventListener('input',()=>{clearTimeout(searchTimer);searchTimer=setTimeout(()=>chats().catch(error=>notice(error.message,true)),250);});
$('refresh-overview').addEventListener('click',()=>action($('refresh-overview'),overview));$('refresh-activity').addEventListener('click',()=>action($('refresh-activity'),()=>activity()));$('more-activity').addEventListener('click',()=>action($('more-activity'),()=>activity(true)));
$('activity-source').addEventListener('change',()=>activity().catch(error=>notice(error.message,true)));for(const id of ['chat-policy','chat-kind'])$(id).addEventListener('change',()=>chats().catch(error=>notice(error.message,true)));
$('refresh-sessions').addEventListener('click',()=>action($('refresh-sessions'),sessions));
$('setting-language').addEventListener('change',()=>action($('setting-language'),async()=>{try{preferences=await api('/api/settings/language',{language:$('setting-language').value});applyLanguage(preferences.language);await status();await sessions();$('language-saved').textContent=t('Idioma salvo.');}finally{$('setting-language').value=preferences.language;}}));
$('settings-form').addEventListener('submit',event=>{event.preventDefault();void action(event.submitter,async()=>{preferences=await api('/api/settings',{language:preferences.language,timezone:$('setting-timezone').value,history_sync_time:$('setting-history-time').value,draft_ttl_seconds:Number($('setting-ttl').value)*60,page_limit:Number($('setting-limit').value)});$('settings-saved').textContent=t('Preferências salvas. Novas consultas e rascunhos usam estes valores.');});});
$('run-diagnostics').addEventListener('click',()=>action($('run-diagnostics'),async()=>{lastDiagnostics=await api('/api/diagnostics',{});renderDiagnostics();}));
$('export-backup').addEventListener('click',()=>action($('export-backup'),async()=>{
 if(!await confirmAction('Exportar backup privado?',t('O arquivo contém mensagens, permissões e credenciais da sessão do WhatsApp. Guarde-o em local protegido. A senha do painel e o .env não estão incluídos.')))return;
 const response=await fetch('/api/backup',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf},body:JSON.stringify({confirmation:'EXPORTAR'})});
 if(!response.ok){const result=await response.json();throw Error(t(result.error||'Não foi possível exportar.'));}
 const blob=await response.blob(),url=URL.createObjectURL(blob),link=node('a');link.href=url;link.download='whatsapp-mcp-control-'+new Date().toISOString().slice(0,10)+'.db';document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);notice('Download iniciado. O banco exportado passou pela verificação de integridade. Guarde o arquivo em local protegido.');
}));
$('import-backup').addEventListener('click',()=>{$('backup-file').value='';$('backup-file').click();});
$('backup-file').addEventListener('change',()=>action($('import-backup'),async()=>{
 const file=$('backup-file').files[0];if(!file)return;if(file.size>100*1024*1024)throw Error(t('O limite do backup é 100 MB.'));
 $('import-result').textContent=t('Enviando e verificando o backup…');let importId;
 try{
  const response=await fetch('/api/backup/import',{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/octet-stream','X-CSRF-Token':csrf},body:file});
  const result=await response.json();if(!response.ok)throw Error(t(result.error||'Não foi possível validar o arquivo.'));importId=result.import_id;const s=result.summary;
  if(!await confirmAction('Importar este backup?',t('{chats} conversas · {messages} mensagens · {drafts} rascunhos\nCredenciais de sessão: {credentials}\n\nSubstitui todo o banco do modo {mode}, incluindo conta e permissões. Não mescla dados. Rascunhos pendentes e aprovações antigas serão revogados.\n\nA troca acontece ao reiniciar o processo. Antes dela, o banco atual será copiado para a pasta restore. A senha do painel será mantida.',{chats:s.chats,messages:s.messages,drafts:s.drafts,credentials:t(s.session_saved?'incluídas':'ausentes'),mode:t(result.mode==='real'?'real':'demonstração')}))){await api('/api/backup/discard',{import_id:importId});importId=undefined;await importStatus();return;}
  await api('/api/backup/restore',{import_id:importId,confirmation:'RESTAURAR'});importId=undefined;notice('Importação programada. Pare o processo com Ctrl+C e inicie novamente. Não repita envios antigos sem conferir no WhatsApp.');
 }catch(error){$('import-result').textContent=t(error.message);throw error;}finally{if(importId)await api('/api/backup/discard',{import_id:importId}).catch(()=>{});$('backup-file').value='';}await importStatus();
}));
$('cancel-import').addEventListener('click',()=>action($('cancel-import'),async()=>{if(!await confirmAction('Cancelar importação?',t('O banco atual será mantido e o arquivo preparado será descartado.')))return;await api('/api/backup/cancel',{confirmation:'CANCELAR'});await importStatus();notice('Importação cancelada. O banco atual foi mantido.');}));
$('bulk-policy-open').addEventListener('click',()=>action($('bulk-policy-open'),async()=>{
 const info=await refreshBulkPolicy();$('bulk-policy-mode').value='';$('bulk-policy-groups').checked=false;$('bulk-policy-future').checked=true;
 $('bulk-policy-count').textContent=t('{contacts} conversas individuais e {groups} grupos cadastrados. Grupos só entram se você marcar a opção abaixo.',{contacts:info.counts.contacts,groups:info.counts.groups});
 $('bulk-policy-current').textContent=t('Regra atual — {rule}',{rule:futurePolicyText(info)});$('bulk-policy-dialog').showModal();
}));
$('bulk-policy-cancel').addEventListener('click',()=>$('bulk-policy-dialog').close());
$('bulk-policy-form').addEventListener('submit',event=>{event.preventDefault();void action(event.submitter,async()=>{
 const policy=$('bulk-policy-mode').value,include_groups=$('bulk-policy-groups').checked,include_future=$('bulk-policy-future').checked,info=await api('/api/policy/bulk');
 const scope=t(include_groups?'conversas individuais e grupos':'conversas individuais; grupos mantêm suas permissões e regras atuais');
 const future=include_future?t(include_groups?'Novas conversas e novos grupos identificados também receberão esta permissão.':'Novas conversas individuais identificadas também receberão esta permissão.'):t('A regra de novas conversas não será alterada. {rule}',{rule:futurePolicyText(info)});
 const effect=t(policy==='auto_send'?'A IA poderá ler e enviar sem aprovação por mensagem.':policy==='draft_and_send'?'A IA poderá ler e preparar rascunhos. Cada envio continuará exigindo aprovação.':policy==='read_only'?'A IA poderá ler e pesquisar; os rascunhos pendentes desse escopo serão revogados.':'A IA perderá acesso; os rascunhos pendentes desse escopo serão revogados.');
 if(!await confirmAction(t('Aplicar {permission} para todas?',{permission:t(modes[policy])}),t('{count} conversas cadastradas no escopo: {scope}.\n\n{future}\n\n{effect}\n\nAs permissões atuais dessas conversas serão substituídas. Esta ação não envia mensagens nem importa o histórico antigo.',{count:info.counts.contacts+(include_groups?info.counts.groups:0),scope,future,effect})))return;
 const result=await api('/api/policy/bulk',{policy,include_groups,include_future,confirmation:'APLICAR_A_TODAS'});$('bulk-policy-dialog').close();notice(t('Permissão aplicada a {count} conversas. Nenhuma mensagem foi enviada.',{count:result.updated}));await chats();await refreshBulkPolicy();
});});

let sidebarPreference,cachedLanguage='pt-BR';try{sidebarPreference=localStorage.getItem('wa-sidebar-collapsed');cachedLanguage=localStorage.getItem('wa-panel-language')||'pt-BR';}catch{}
setSidebar(sidebarPreference===null||sidebarPreference===undefined?matchMedia('(max-width: 680px)').matches:sidebarPreference==='true',false);applyLanguage(cachedLanguage);
setInterval(async()=>{if(!csrf||document.hidden||refreshing)return;refreshing=true;try{await status();if(view==='overview')await overview();}catch(error){notice(error.message,true);}finally{refreshing=false;}},5000);
api('/api/session').then(async data=>{csrf=data.csrf;await enter();}).catch(()=>{});
