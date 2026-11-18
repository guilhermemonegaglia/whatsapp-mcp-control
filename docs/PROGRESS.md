# Progresso

## Correção da espera/cancelamento de histórico e validação real

Relato de history exibindo requested e encerrando sem resultado final, seguido de HISTORY_PENDING em nova execução. Inspeção agregada mostrou pedido com session ID atribuído e received=0. A transcrição não permite determinar se houve interrupção manual; o código imprimia instrução genérica de Ctrl+C durante history, induzindo confusão, e não cancelava pedidos ao encerrar.

Corrigido: history explica espera de até 60s sem Ctrl+C, emite contagem a cada 10s e resultado final; SIGINT registra interrupção explícita. Encerramento e próxima inicialização exclusiva finalizam pedidos órfãos como interrupted/timeout. CLI history-status consulta estado persistido. Payload sem correlação/vínculo produz diagnóstico seguro, sem mensagens/IDs privados. Respostas antigas continuam rejeitadas para novos pedidos. Nenhum ajuste nas permissões.

Typecheck, build e 15 testes passaram, incluindo cancelamento, reemissão e descarte de resposta tardia. Repetida a consulta real do mesmo grupo escolhido pelo operador, sem imprimir conteúdos: recebeu lote ON_DEMAND correlacionado de 50 eventos, state=received_partial, processo encerrou com código 0. Isso valida recuperação real de um lote anterior nesta conta; não prova histórico completo nem envio real. Nenhuma mensagem de texto foi enviada. Histórico e política preservados. Próximo passo: consultar pelo MCP ou solicitar outro lote consciente do limite e da cobertura parcial.

## Versão 0.2 — histórico por conversa e envio aprovado

Implementado localmente a pedido do operador: migração transacional v2 preservando tabelas v1, chave do provedor para mensagens novas, solicitações de histórico e rascunhos persistentes. Histórico sob demanda apenas ON_DEMAND, limitado a 100 por solicitação, correlacionado por session ID, filtrado pelo ID exato da conversa autorizada. Sem importação global FULL/RECENT. Referência mais antiga conhecida com chave/timestamp; registros da versão anterior sem chave não são usados como âncora. Sem resposta em 60s: timeout, nunca sucesso fictício.

Rascunhos imutáveis por trigger SQL e hash de destinatário/texto/criação/validade. CLI allow-send concede draft_and_send ao ID explicitamente escolhido; approve-draft exige TTY, exibe conteúdo exato escapado como JSON e confirmação digitada. Nenhum endpoint MCP aprova. Aprovação não envia. Política revalidada no envio, reivindicação transacional CAS, ID de provedor persistido antes da chamada, estados draft/approved/processing/submitted/accepted/delivered/failed/unknown/revoked. submitted não implica ACK. ACK/recibo real atualiza aceitação/entrega; entrega em grupo pode confirmar apenas um participante. Exceção após início da chamada e recuperação de processing após queda: unknown, sem reenvio automático. Opções de retry da biblioteca desativadas para mensagens. Revogar/rebaixar política invalida rascunhos draft/approved e não restaura aprovação ao reautorizar.

MCP agora tem dez ferramentas: cinco consultas anteriores, request_history/get_history_status e draft_message/get_draft_status/send_approved_draft. CLI adiciona history, allow-send, draft-message (texto digitado em terminal, sem conteúdo nos argumentos do processo), show-draft, approve-draft, revoke-draft, send-draft. Aprovação requer parar o serviço por causa do lock exclusivo; após aprovar, reiniciar serviço ou invocar send-draft local. Demo usa o mesmo serviço e simula histórico/submissão, nunca entrega real. README reescrito para refletir comportamento atual e comandos.

Consultados documentos oficiais de histórico e fontes Socket/messages-recv.ts, messages-send.ts, Types/Message.ts/Events.ts, além dos .d.ts instalados. fetchMessageHistory recebe timestamp em ms e retorna ID, não conteúdo; sendMessage aceita messageId, mas seu retorno não é prova de entrega. Links no README. Nenhuma biblioteca nova instalada. package/lock atualizados para 0.2.0 sem tag Git.

Verificações: npm.cmd run typecheck, npm.cmd run build, npm.cmd test. Primeiras execuções detectaram inferência de Record do SQLite e expectativa antiga de cinco ferramentas; corrigidas. Execução completa: 14 testes passaram, incluindo aprovação adulterada/expirada/revogada, concorrência em duas conexões de banco, resultado unknown sem reenvio, confirmação antecipada, histórico de outro chat/sessão rejeitado e novas ferramentas pelo subprocesso stdio demo real. CLI de aprovação sem TTY rejeitada; aprovação positiva simulada pela classe do operador, não exercitada manualmente no terminal nesta etapa.

Não conectado ao WhatsApp real durante esta implementação, não aprovado rascunho real, não enviado texto real. Histórico real pode falhar por indisponibilidade do telefone, falta de resposta ou limitações do provedor, e não garante histórico completo. A versão de leitura já teve captura real confirmada pelo operador; isso não valida envio/histórico v0.2. Nenhum push desta etapa. Próximo passo: operador parar listen antigo, iniciar build atualizado, receber uma mensagem de referência na conversa autorizada e solicitar history com ID exato. Envio exige escolha de destinatário/conteúdo e aprovação local explícita; não há envio de demonstração automática.

## Preparação para GitHub

A pedido do operador, repositório Git local inicializado na branch main. Arquivos do projeto preparados explicitamente; data, bancos, credenciais, node_modules, dist e arquivos .env privados excluídos. .gitignore ampliado para variantes de .env (exceto exemplo), sessões e chaves. Varredura dos arquivos preparados não encontrou padrões de tokens, chaves privadas, JIDs numéricos reais ou URLs com credenciais. Build, typecheck e sete testes passaram novamente.

Após autenticação do operador, repositório privado whatsapp-personal-mcp criado no GitHub. Autoria configurada somente neste repositório com o login GitHub e endereço noreply; nenhuma configuração Git global alterada. Envio inicial pela branch main. Não adicionar bancos, QR ou credenciais em commits futuros. Código ainda é MVP: captura de texto confirmada pelo operador, envio não implementado.

## Diagnóstico de mensagem não armazenada — IDs alternativos

Após relato de envio manual enquanto conectado para contato autorizado, verificação agregada somente leitura confirmou uma conversa autorizada com vínculo conhecido e contraparte cadastrada em off; zero mensagens. É evidência de possível divergência PN/LID, não comprovação do ID usado por aquele evento (não havia telemetria). Identificadores e conteúdo não foram impressos. API de identificadores alternativos conferida nos tipos instalados e fontes oficiais Message.ts/Auth.ts.

Adicionados `aliases` exclusivamente na CLI local (vínculos das identidades já autorizadas) e resultado seguro da ingestão no terminal do operador. `blocked_linked_identity`, `blocked_policy`, `unsupported_content` e `text_stored` permitem separar ausência de evento de descarte por política. No transporte MCP esses avisos não são emitidos; não há ferramenta de diagnóstico de contatos bloqueados. Nenhuma alteração nas políticas reais, nenhum envio. A autorização do ID vinculado depende de comando local explícito do operador.

`npm.cmd run typecheck`, `npm.cmd run build`, `npm.cmd test` passaram: sete testes. Regressão com dados fictícios simula mensagem própria via LID bloqueado, descarte sem persistência, consulta MCP negada, autorização local explícita e persistência subsequente; revogação continua bloqueando mesmo com PN autorizado. O evento real anterior não é recuperável e o diagnóstico novo ainda depende de observar eventos reais após reiniciar listen. Próximo passo: parar listen, `node dist/cli.js aliases`, conferir vínculo e autorizar counterpart_id desejado com allow, reiniciar listen.

## Descoberta explícita de metadados — validada na sessão real

Lista continuava vazia após conexão. Contagens somente leitura confirmaram zero conversas e zero mensagens; não foi lido conteúdo de mensagens. A coleta passiva era insuficiente para cadastro inicial. Acrescentado comando local `sync-metadata`: resyncAppState para coleções de estado e groupFetchAllParticipating para metadados de grupos. Tipos instalados e código oficial conferidos. Eventos groups.upsert/update agora atualizam nome/ID de grupos. Histórico permanece desativado, metadados não concedem autorização, participantes/descrições da resposta não são persistidos. Prazo total de 90s, erro parcial explícito e encerramento com liberação do lock.

Verificações: `npm.cmd run typecheck`, `npm.cmd run build`, `npm.cmd test`: passaram, seis testes. Teste novo com fonte simulada verifica cadastro, política off, ausência de mensagens persistidas e falha parcial sem vazamento de erro privado.

Execução real autorizada pelo diagnóstico: `$env:WA_MODE = 'real'; node dist/cli.js sync-metadata`. Conectou, app_state_ok=true, groups_ok=true, chats_registered=188, código de saída 0. O resultado é contagem de registros (contatos/conversas/grupos disponíveis), não garantia de 188 conversas ativas nem cobertura completa. Nenhum nome ou ID foi impresso na ferramenta. Esta validação comprova retomada e consulta real de metadados; não comprova leitura de mensagens, reconexão sob falha ou envio. Não foi enviada mensagem. Próximo comando do operador: `node dist/cli.js chats` com WA_MODE=real, escolher ID e conceder leitura local explícita.

## Correção da retomada da sessão QR

Relato: `listen` retornava somente `startup_failed`. Verificação local não mostrou owner.lock no diretório padrão. Inspeção somente leitura da sessão produziu apenas três indicadores booleanos (presença de credenciais, presença de identidade, registered); nenhum identificador, chave ou mensagem foi impresso. Identidade presente com registered falso. Código instalado `Socket/socket.js` usa `creds.me`/`creds.me.id` no fluxo de login, enquanto o adaptador exigia `registered`, causando rejeição indevida antes de conectar.

Corrigida validação de sessão para identidade vinculada; não altera registered nem apaga dados. Diagnóstico com códigos seguros para sessão ausente, lock, modo, terminal, validação e permissões; erros inesperados nunca imprimem mensagem arbitrária ou stack. Teste de regressão verifica retomada elegível com registered falso, ausência de identidade, privacidade do diagnóstico e código de lock em subprocesso.

Comandos: inspeção Get-Content/Select-String, inventário somente de nomes/tamanhos do diretório e classificação booleana de processos Node; consulta SQLite somente leitura com saída booleana. `npm.cmd run typecheck`, `npm.cmd run build`, `npm.cmd test`: todos passaram, 5 testes. Não foi iniciada conexão real pelo agente. Próximo passo do operador: `node dist/cli.js listen` com WA_MODE=real, aguardando Conectado. A existência de identidade não garante validade da sessão no servidor.

## Correção após relato de lista vazia

O operador relatou pareamento e depois `chats` retornando `[]`. Não foi inspecionado o conteúdo do banco real nem reconectada a conta pelo agente. A lista vazia não diagnostica a conexão. Inspeção do adaptador confirmou histórico desativado e ausência de saída do estado de conexão. Também havia cadastro da conversa somente quando a mensagem continha texto.

Adicionado `listen` local para usar sessão persistida e exibir estado sem QR nem conteúdo privado; `pair` agora também exibe estado. Extraída ingestão testável: cadastro de ID mínimo antes de filtrar texto, inclusive eventos sem texto; conteúdo é acessado pela camada de ingestão somente após autorização. pushName não é usado como nome de grupo. Nenhum dado/sessão real foi alterado. Documentação explica que aguardar sem eventos não importa contatos antigos.

Comandos desta correção: leitura de fontes locais com Get-Content/Select-String (rg indisponível), conferência dos tipos oficiais [Socket](https://github.com/WhiskeySockets/Baileys/blob/master/src/Types/Socket.ts) e [Events](https://github.com/WhiskeySockets/Baileys/blob/master/src/Types/Events.ts). `npm.cmd run typecheck`, `npm.cmd run build` e `npm.cmd test` passaram: 4 testes, incluindo ingestão de evento sem texto com política off e descarte de conteúdo não autorizado. Correção validada com dados fictícios; conexão real continua pendente de observação pelo operador. Próximo comando: `$env:WA_MODE='real'`, depois `node dist/cli.js listen`; aguardar Conectado e novos eventos, encerrar e listar.

## 2026-11-15 — MVP local de leitura

Implementado: configuração validada, demo isolada, CLI de políticas, SQLite/WAL com schema v1 e upserts, autenticação Baileys em SQLite, lock exclusivo, adaptador real com QR somente em terminal, reconexão limitada, encerramento, cinco ferramentas MCP e stdio. Código separado em store/auth/whatsapp/service/mcp/cli. AGENTS.md preservado.

Decisões: npm.cmd por restrição de scripts PowerShell; Node 24 LTS já instalado; SQLite nativo para dispensar compilação externa; Baileys RC oficial fixado; SDK MCP v1 publicado e APIs confirmadas nos tipos instalados. Dependências exatas com lockfile. Sem dependência de IA ou rede em testes. Sem histórico automático: texto só é persistido se já autorizado. Aliases preservados sem herdar permissões.

## Comandos e resultados

- Inspeção: `Get-Content AGENTS.md`, `Get-ChildItem -Force`, `node --version`, `git --version`, `$PSVersionTable.PSVersion.ToString()`. Apenas AGENTS.md existia. Node 24.20.0, Git 2.56.1, Windows/PowerShell 5.1. `npm --version` foi bloqueado por ExecutionPolicy; `npm.cmd --version` funcionou (11.19.0).
- `npm.cmd view baileys version engines`, `npm.cmd view @modelcontextprotocol/sdk version engines`, `npm.cmd view zod version`: nomes, versões e requisitos confirmados.
- `npm.cmd install --save-exact baileys@7.0.0-rc14 @modelcontextprotocol/sdk@1.32.2 zod@4.6.7 pino qrcode-terminal` e instalação local das dependências de desenvolvimento: concluídos. npm avisou de scripts de instalação não aprovados automaticamente; nenhum bloqueou build/testes. Nenhuma configuração global alterada.
- Leitura de Events.d.ts/Auth.d.ts do Baileys instalado e documentação oficial (links no README). Dois URLs antigos da wiki responderam 404; fontes oficiais no GitHub utilizadas.
- Primeira checagem de tipos detectou tipos de retorno MCP e ID opcional de contato; corrigidos. Checagem final `npm.cmd run typecheck`: passou.
- `npm.cmd run build`: passou.
- `npm.cmd test`: 3 testes passaram, 0 falhas. Políticas, descarte pré-autorização, candidatos, paginação cronológica e por ID, cursor incompatível, deduplicação/edição, revogação/exclusão, credenciais/chaves binárias após reabertura, descoberta/chamadas MCP por subprocesso stdio real e exclusão de segundo processo.
- `npm.cmd audit --omit=dev`: 0 vulnerabilidades reportadas. Não é garantia de segurança ou compatibilidade futura.

## O que ainda não foi validado

Nenhuma conta real foi conectada. Adaptador compilado contra API instalada; QR, eventos reais, desconexões, reconexão, edição/exclusão remota e comportamento de LIDs dependem de validação real. Os testes de credenciais usam chaves geradas localmente, não uma sessão real. Não foi executado Inspector: o cliente oficial MCP realizou o teste de transporte equivalente.

Limitações: cache parcial sem importação de histórico; metadados dependem dos eventos recebidos; last_sync não persiste entre processos; aliases sem fusão automática; busca sem normalização Unicode completa; tombstones só para mensagens já conhecidas; sem envio ou testes de aprovação (fora do escopo desta etapa). Rascunhos ainda não têm tabela ou serviço: serão acrescentados por migração versionada na etapa seguinte. Identidade da conta é implicitamente o diretório exclusivo, não há suporte a trocar de conta no mesmo banco.

## Próximo passo concreto

Executar o roteiro demo do README e integrar a um cliente stdio local. Em seguida, no terminal do operador, `$env:WA_MODE='real'` e `node dist/cli.js pair`; escanear QR, encerrar, listar metadados e autorizar uma conversa. Validar leitura sem envio. Depois implementar rascunhos/aprovação humana persistida e estados de resultado desconhecido. Somente após validação local avaliar servidor Linux, backup e transporte remoto autenticado; não há endpoints publicados.

## Revisão do envio controlado — 2026-11-15

A pedido do operador para habilitar envio, revisados os caminhos existentes na CLI, serviço, MCP e adaptador Baileys. A versão 0.2 já contém envio de texto: allow-send por conversa, draft-message/draft_message, aprovação humana interativa e send-draft/send_approved_draft. Não foi necessário alterar código ou conceder políticas reais. A IA não executou aprovação nem enviou mensagens.

Comandos executados nesta revisão: npm.cmd run typecheck, npm.cmd run build e npm.cmd test. Todos passaram, com 15 testes, incluindo transporte MCP stdio em demo, aprovação inválida/expirada/revogada, concorrência e resultado desconhecido. Envio continua validado apenas com provedor simulado; nenhuma nova validação com WhatsApp real. Próximo passo: operador escolher ID exato em chats, executar allow-send, criar rascunho e conferir/aprovar no próprio terminal antes de send-draft. Serviço listen/MCP deve estar parado durante esses comandos por causa da exclusividade da sessão. Não interpretar submitted como entrega e não reenviar automaticamente unknown.

## Modos por conversa inspirados no ConnectChats — 2026-11-15

Pedido do operador: seguir os princípios do ConnectChats para reduzir permissões repetidas. Consultadas as descrições disponíveis das ferramentas do plugin, sem acessar conversas ou chamar envio: list_chats e send_message documentam off/read only/drafts/auto-send, configuração exclusiva do operador e fallback para rascunho. Pesquisa web realizada; site principal não acessível pela ferramenta. Não presumidos detalhes internos do produto.

Implementado auto_send por conversa, concedido somente na CLI allow-auto-send. Migração v3 aditiva (tabela direct_send), preservando políticas e dados existentes. send_message envia por autorização persistente em auto_send; em draft_and_send gera rascunho; off/read_only recusam. Aprovação individual anterior continua disponível, sem aprovação MCP. Revalidação transacional no envio, CAS e resultado unknown sem reenvio preservados. Nenhuma liberação global e nenhuma alteração em banco/sessão real nesta implementação.

Executados npm.cmd run typecheck, npm.cmd run build e npm.cmd test. Primeira rodada apontou aspas SQL na CLI e substituição incompleta da condição de autorização; corrigidas. Rodada final passou com 17 testes, incluindo persistência/revogação de auto_send, fallback, unknown e chamada send_message no transporte MCP stdio demo. Modo novo validado com provedor simulado; nenhum envio real. Operador relatou anteriormente sucesso no envio pelo fluxo aprovado, sem confirmação de entrega aqui.

Próximo passo: operador parar serviço, fazer backup privado e selecionar ID exato; allow-auto-send ID habilita uma vez e serve reinicia MCP. A IA não pode executar concessão em nome do operador. Nenhuma interface web adicionada. Autorização persistente não é verificação de intenção humana por chamada; esse é o tradeoff explícito do envio direto. Cada send_message cria registro novo: não repetir automaticamente após resultado desconhecido.

## Verificação antes da interface web — 2026-11-15

Operador perguntou quais testes fazer antes da interface. Executados npm.cmd run typecheck, npm.cmd run build e npm.cmd test: 17 testes existentes passaram. Adicionado test/preflight.test.ts: backup frio de banco fictício fechado, restauração, integrity_check/foreign_key_check, preservação de mensagens, permissão auto_send e registro de sessão fictícia; processing recuperado como unknown sem chamada ao provedor. Nova execução npm.cmd test: 18 testes passaram. Esse teste não é validação de backup online nem de restauração de credencial real.

Sondagem separada com subprocesso MCP stdio em demo: conectar cliente, encerrar somente o subprocesso criado com SIGKILL, tentar chats no mesmo diretório temporário. Resultado: exit_code=1, OWNER_LOCKED. Queda abrupta deixa owner.lock órfão, impedindo reinício automático. Não remover locks reais automaticamente; antes de Docker é necessário resolver exclusividade e recuperação de forma compatível com o volume/container, sem permitir duas sessões escritoras. Falha conhecida permanece aberta; a suíte verde não comprova reinício após queda.

Inspeção: transporte atual somente stdio, sem HTTP remoto/autenticação. Não encontrados arquivos Docker/Compose na raiz; docker não localizado no PATH desta sessão, portanto nenhum teste de container foi executado. Reconexão sustentada e envio direto novo ainda exigem validação real controlada pelo operador; nenhum envio, conexão ou acesso ao banco real feito nesta etapa. Para rede, validar autenticação e isolamento do painel/MCP antes de expor endpoints. send_message ainda cria registro novo por chamada: repetição após perda de resposta pode duplicar envio; definir proteção de repetição antes de uso remoto.

Próxima prioridade antes da interface: recuperação segura de queda e teste de reinício do processo; em seguida contrato remoto, idempotência de envio e execução em container com persistência. Interface não iniciada.

## Recuperação após queda e repetição de envio — 2026-11-15

Escopo solicitado e executado: tarefas 1 e 2; Docker e transporte remoto permanecem pendentes. Consultadas documentação oficial de locks SQLite (https://www.sqlite.org/lockingv3.html) e API local instalada node:sqlite. Página Node v24 não acessível pela ferramenta web. Sem novas dependências.

Substituído lock por existência de owner.lock por acquireOwner em src/owner.ts: banco owner.db separado com BEGIN EXCLUSIVE mantido durante toda a instância. Bloqueio liberado pelo sistema ao morrer o processo; arquivo nunca removido. Aquisição antes de abrir banco de negócio/conectar Baileys; limpeza libera no finally. Legacy owner.lock é recusado sem exclusão automática: pode pertencer a processo antigo ainda ativo. Atualização exige parar versões antigas e somente remover o marcador legado após confirmar ausência de processos antigos. Arquivo owner.db não contém mensagens/credenciais. Exclusividade depende de semântica de bloqueio do filesystem; validado no Windows local, não em Docker/NFS.

Migração v4 aditiva: send_requests vincula request_id único a draft_id único. send_message agora exige request_id UUID estável, persistido pelo cliente antes da primeira chamada; mudança intencional no contrato MCP. Criação do rascunho e associação da chave são atômicas. Repetição não invoca sender: retorna mesmo registro e estado atual, com replayed=true, após revalidar acesso. Alterar texto/destinatário com a chave gera REQUEST_CONFLICT sem exibir conteúdo. Unknown/processing/submitted não são reenviados. Nova chave significa nova solicitação; servidor não consegue associar chaves diferentes à mesma intenção. Registros não expiram automaticamente. draft_message não envia e mantém contrato anterior; send_approved_draft continua protegendo mesmo draft_id por CAS.

Janela conservadora: queda após registrar a chave mas antes de iniciar envio deixa draft; repetir não retoma envio, exige avaliação do operador. Não há exactly-once de ponta a ponta. Nenhuma aprovação, política ou sessão real alterada; nenhum envio real.

Verificações executadas: npm.cmd run typecheck, npm.cmd run build, npm.cmd test. Rodada final: 22 testes passaram. Novo test/reliability.test.ts conecta cliente MCP stdio demo real a subprocesso, força duas quedas SIGKILL e reinicia, verifica mensagens e política persistidas, mesma chave devolvendo mesmo envio, uma só linha de rascunho e recusa de segunda instância enquanto a primeira está ativa. Também testa lock legado, concorrência de mesma chave em duas conexões SQLite, conflito de conteúdo/destinatário, falha de provedor, reinício com unknown, revogação de acesso, nova chave e rascunho único. Nenhuma limpeza de lock real necessária/realizada.

Próximo comando do operador, após parar instância antiga e backup privado: node dist/cli.js serve (com WA_MODE e WA_DATA_DIR apropriados). Se LEGACY_OWNER_LOCK, seguir orientação acima e no README; não remover owner.db nem store.db. Clientes devem atualizar schema das ferramentas e manter request_id ao repetir uma chamada. Próximas etapas separadas: Docker/persistência em container e HTTP autenticado.

## Correção do diagnóstico de senha do painel — 2026-11-15

Operador relatou criação de senha recusada genericamente e panel retornando UNEXPECTED. Verificação apenas de existência/tamanho de secrets/panel-password.txt: arquivo padrão ausente; nenhum conteúdo de senha pessoal lido. Não é possível inferir se a entrada anterior era curta, divergente ou tinha espaços pelas saídas antigas.

Extraídas validação/persistência/leitura para src/panel-password.ts. Mensagens específicas para senha curta/longa, espaços/quebras de linha, confirmação divergente, arquivo existente e arquivo ausente. Setup valida tamanho antes de pedir confirmação, informa erro exato e continua preservando arquivo existente via criação exclusiva. CLI panel agora emite PANEL_PASSWORD_MISSING com próximo comando em vez de UNEXPECTED quando falta senha. Nenhuma senha real criada, substituída ou exibida.

Executados npm.cmd run typecheck, npm.cmd run build e npm.cmd test: 27 testes passaram. Novos testes cobrem validações, preservação do segredo fictício existente e subprocesso do painel sem senha em duas tentativas (limpeza do bloqueio confirmada). Também exercitado setup-panel.js em terminal PTY Windows: senha fictícia digitada duas vezes, entrada invisível, arquivo criado em caminho temporário e código 0. Fluxo positivo de terminal validado; causa exata da entrada do operador permanece desconhecida. Próximo passo: operador repetir npm.cmd run panel:password com sua senha de pelo menos 16 caracteres e depois npm.cmd run panel.

Registro da etapa anterior: painel HTTP local e assets web implementados; Dockerfile/Compose preparados mas não executados por ausência de Docker. QR, controles de autenticação/CSRF/Origin, políticas e ações de rascunhos exercitados em HTTP com fixtures. Revisão visual pelo navegador foi bloqueada pela ferramenta de computador por não conseguir verificar a URL. Não afirmar validação visual ou de container. Sem conexão/envio real. README atualizado com execução, limites e diagnóstico do painel.

## Interface escura, menu retrátil e visibilidade da senha — 2026-11-16

Pedido: simplificar painel, tema escuro e navegação lateral que recolhe para ícones, inspirado em referência Figma. URL consultada por web, mas não acessível; desenho próprio baseado na descrição, sem alegar inspeção do arquivo. Alterados somente assets web e documentação. Paleta escura com realce discreto violeta, títulos/textos mais diretos, ícones SVG locais, menu 244px/76px com transição e preferência localStorage (somente estado visual). Nomes acessíveis, títulos nos botões, aria-expanded/aria-current e respeito a prefers-reduced-motion. Em telas estreitas, menu expandido sobrepõe conteúdo e fecha pela área externa/Escape/seleção de aba. Permissões e backend não alterados.

Pedido adicional durante execução: olho para mostrar/ocultar senha. Implementado botão acessível no campo do login, type=button, aria-pressed/aria-controls, ícone alternado e senha oculta por padrão e ao enviar login. Não persiste a senha no navegador. Não alterado input do terminal.

Validação: node --check web/app.js; npm.cmd run typecheck; npm.cmd run build; npm.cmd test — 27 testes passaram. Nenhum teste novo para apresentação visual. Navegação real pelo Orca CLI com prévia fictícia em 127.0.0.1:8788 e banco em memória: login, conexão, conversas e rascunhos; menu expandido/recolhido, persistência após reload, largura 390x844 e 1280px. Capturas inspecionadas. Detectada área clicável do backdrop encoberta pelo próprio menu no mobile; corrigida para começar após largura do menu e clique externo confirmado. Olho exercitado com texto fictício: estado inicialmente mascarado e exibição do texto confirmados; ícones inspecionados. O segundo clique foi aceito pelo navegador, mas o relatório de diferenças retornou unchanged, portanto não foi usado como comprovação visual da ocultação após esse clique. Um eval de inspeção falhou e não foi usado como evidência. Sem acesso ao banco, sessão ou senha reais; sem envio. Prévia temporária encerrada ao final. Painel do operador em 8787 preservado.

Próximo passo do operador: atualizar a página do painel (Ctrl+F5 se necessário). Assets são servidos do disco; não exige reinstalar dependências nem recompilar para esta mudança. Docker continua sem validação de execução.

## Nome do painel e publicação — 2026-11-16

Nome visual atualizado para whatsapp mcp control no título do navegador, login e marca acessível do menu lateral. Marca dividida em duas linhas para caber no menu expandido. Nome interno do pacote e endereço do repositório preservados. Operador autorizou atualizar o GitHub com o trabalho local do painel e suas dependências. Verificações executadas: npm.cmd run typecheck, npm.cmd run build e npm.cmd test (27 testes passaram); git diff --check sem erros. Sem nova validação visual para esta troca de texto. Docker permanece sem execução validada. Atualizar o painel com Ctrl+F5.

## Controle do menu no rodapé — 2026-11-16

Feedback visual: movido Recolher menu para o final da barra lateral, abaixo de Sair da sessão, com separador discreto e espaçamento próprio. Ajustado espaço do grupo Gerenciar após retirada do botão superior. IDs, atributos acessíveis e comportamento de recolher/expandir preservados. Verificação estática da posição e unicidade do botão, node --check web/app.js e git diff --check passaram. Sem nova inspeção no navegador para este ajuste de HTML/CSS. Próximo comando do operador: Ctrl+F5 no painel.

## Marca uniforme e botão superior — 2026-11-16

Novo feedback substitui posição anterior: marca Whatsapp MCP Control, com Control em segunda linha herdando fonte, tamanho, peso e cor. Título e login seguem capitalização. Botão compacto apenas com ícone ao lado da marca, inspirado na imagem fornecida; tooltip e nome acessível mantidos. Recolhido, controle fica abaixo do símbolo para continuar acessível sem sobrepor a marca. Removido separador inferior do ajuste anterior. node --check web/app.js e git diff --check passaram. Inspecionadas capturas no navegador Orca em 127.0.0.1:8787 (modo demonstração), expandido e recolhido; ambos os cliques confirmados e estado expandido restaurado. Sem alterações de dados ou permissões.

## Paleta neutra — 2026-11-16

Aplicados tons pedidos pelo operador: fundo #141414, superfícies e barra lateral #2c2c2c, bordas e seleção/controles #3c3c3c. Hover principal #4c4c4c para distinguir interação. Preservadas cores de texto, ícones e indicadores; texto dos botões principais passou para o branco já usado no painel para manter legibilidade no fundo cinza. Foco usa tom claro existente. QR mantém fundo branco para leitura. git diff --check e node --check web/app.js passaram; captura do painel em demonstração inspecionada pelo Orca CLI. Sem alterações funcionais ou nos dados.

## Comparação de textos cinza — 2026-11-16

A pedido do operador, textos antes roxos da marca, item ativo e etiquetas passaram para #646464. Ícones e demais textos preservados. Ajuste de CSS para comparação visual do operador; git diff --check passou. Atualizar página com Ctrl+F5.

## Contraste dos textos de destaque — 2026-11-16

Substituído #646464 por #c4c4c4 nos três estilos de texto ajustados anteriormente (marca, navegação ativa e etiquetas), após feedback de pouca distinção sobre #3c3c3c. Cinza claro mantém paleta neutra. Verificada substituição dos três estilos e git diff --check sem erros. Sem nova inspeção no navegador neste ajuste de cor. Atualizar painel com Ctrl+F5.

## Ícone ativo neutro — 2026-11-16

Removido roxo fixo do ícone da aba selecionada. Stroke agora herda currentColor do botão (#c4c4c4), acompanhando o texto ativo e a paleta cinza. git diff --check sem erros. Atualizar painel com Ctrl+F5.

## Painel administrativo ampliado — 2026-11-16

Pedido do operador: incluir opções sugeridas mantendo visual harmônico, minimalista e compreensível. Implementadas páginas Visão geral, Clientes MCP, Atividade, Configurações e Manutenção, além das existentes Conexão/Conversas/Rascunhos. Mantida paleta neutra e botão de recolher no topo. Navegação ganha rolagem em alturas curtas e cartões empilham em telas pequenas.

Visão geral consulta contagens reais do banco local, tempo ligado do painel, último evento observado, consulta explícita de metadados e avisos de conexão/pendências/resultado desconhecido. Filtros de conversas por modo e grupo (@g.us) versus contatos/outros IDs aplicados no servidor antes da paginação. Não alteradas políticas reais para demonstração.

Migração v5 adiciona atividade operacional e triggers para criação/transição de rascunhos e mudanças de política/envio direto, com retenção de 10 mil eventos. MCP registra nome da ferramenta e resultado, sem entrada/saída, texto, nomes ou destinatários. Chamadas rejeitadas pelo SDK antes do handler não entram; registro não é auditoria inviolável. Painel registra login/saída, configurações, revogação de sessão, diagnósticos, backup, pareamento solicitado e metadados. Preferências validadas por schema estrito persistem em metadata: fuso, validade padrão de novos rascunhos (inclusive send_message) e teto das páginas MCP. ttl_seconds explícito continua prevalecendo; removido default fixo do schema para não sobrescrever a preferência durante validação do SDK.

Sessões do painel agora têm ID público separado de cookie/CSRF, início/validade e revogação individual. Não são dispositivos do WhatsApp nem sessões MCP. Manutenção mostra versão/Node/plataforma/migrações/tamanho lógico sem WAL/presença de credenciais e detecção indicativa de container (/.dockerenv). Verificar banco faz quick_check e foreign_key_check. Dockerfile inclui package.json para informar versão no runtime; container continua não executado/validado.

Backup via POST autenticado com CSRF e confirmação literal EXPORTAR usa node:sqlite backup, arquivo temporário, verificação de integridade e referências, streaming para download e limpeza do temporário. Uma exportação por vez. Arquivo contém banco e credenciais de sessão, não senha do painel/.env/aplicação/owner.db; não é criptografado pela aplicação. Interface avisa antes de exportar. Restauração manual guiada para pasta nova, serviço parado, sem substituir banco aberto. Sem execução de shell ou leitura de arquivos arbitrários. API de backup conferida nos tipos oficiais instalados do Node; tentativa de consultar página oficial via web retornou inacessível, sem depender de exemplos de terceiros.

Clientes MCP inclui modelo genérico de configuração stdio com caminhos absolutos e painel no mesmo processo, sem alegar compatibilidade específica não verificada. Acesso remoto consta explicitamente como não implementado. Nenhum Streamable HTTP/OAuth/HTTPS ou endpoint público criado. Docker, restauração em container e requisitos específicos atuais de ChatGPT/Hermes continuam pendentes de validação. Não apresentada interface de habilitação que simule funcionalidades ausentes.

Verificação final: npm.cmd run typecheck, npm.cmd run build, npm.cmd test (29 testes passaram), node --check web/app.js e git diff --check. Novos testes HTTP cobrem autenticação/CSRF dos endpoints, configurações adulteradas/limites, efeito de validade após parse do schema MCP, teto de paginação, filtros, privacidade/paginação da atividade, revogação de outra sessão, backup/restauração fictícia preservando sessão/mensagens/políticas/configurações e diagnóstico. Teste real de stdio verifica registro de consultas no banco após encerrar cliente. Sem envio real.

Orca CLI: prévia separada em 127.0.0.1:8788, banco em memória e senha fictícia; inspecionadas capturas desktop e 390x844, navegação pelos oito menus, salvamento de fuso UTC, atividade e diagnóstico. Console sem entradas. Corrigida referência dos filtros durante preparação antes da verificação de UI; nenhum efeito em dados reais. Uma primeira tentativa de snapshot retornou EOF; repetição somente leitura funcionou. Prévia (tab e terminal) encerrada ao final com ptyKilled confirmado; processo original 8787 preservado. Banco/sessão/senha reais não acessados.

Próximo passo do operador: Ctrl+C no processo antigo, npm.cmd run panel e Ctrl+F5 no navegador. Build já executado. Se painel está junto ao stdio, reiniciar pelo cliente MCP em vez de iniciar segunda instância. Alterações desta etapa permanecem locais, sem publicação automática no GitHub.
## Botão de importar backup — 2026-11-16

Pedido: importar pelo painel. Adicionado Importar backup ao lado de Exportar em Manutenção, com seletor .db, resumo de contagens/presença de credenciais, confirmação explícita de substituição integral e cancelamento de importação pendente. Arquivo de até 100 MiB, enviado como octet-stream em chunks, sem usar nome/caminho fornecido pelo cliente. Autenticação, Origin/Host e CSRF aplicados antes de ler o upload. ID temporário vinculado à sessão, validade de 15 minutos para confirmar e um upload simultâneo. Uploads não confirmados têm descarte/expiração; encerramento normal do painel tenta removê-los. Arquivos abandonados por queda podem permanecer na área privada para diagnóstico; não são aplicados sem manifesto de confirmação.

Módulo restore.ts compara todos os objetos sqlite_master com o schema atual de referência (inclusive objetos internos, sem filtro LIKE que possa ocultar um trigger), exige migrações 1–5, verifica configurações, integridade e chaves estrangeiras. Recusa SQL/objetos adicionais, schema antigo/desconhecido e arquivos corrompidos. Não executa código enviado pelo arquivo. Importação atual aceita backups compatíveis com esta estrutura, sem conversão genérica de bancos externos. Não identifica automaticamente a conta/modo original do backup; confirmação informa que substitui a conta e todas as permissões do modo em uso.

Confirmar prepara pending.db e manifesto com checksum e modo no diretório privado restore; não toca no banco ativo. No próximo início panel/serve, CLI adquire owner.db antes da importação, preserva uma cópia consistente do banco anterior (before-import-UUID.db), verifica a cópia, consolida WAL, fecha o banco e troca o arquivo. Não apaga sessão ou owner.db. Rascunhos pendentes/aprovados são revogados no arquivo preparado, processing vira unknown; nada é enviado. Tratada retomada se houver queda depois da troca e antes de remover manifesto, sem reaplicar o backup. Qualquer falha interrompe a inicialização antes da conexão com RESTORE_FAILED. Não há reinício automático nem troca com banco aberto. Cópia anterior e upload contêm dados privados, não são criptografados pela aplicação e ficam fora do Git pelos caminhos/arquivos ignorados. Sem importação real realizada nesta tarefa.

Testes: npm.cmd run typecheck, npm.cmd run build, npm.cmd test (33 passaram), node --check web/app.js, git diff --check. Cobertos upload inválido, sessão/Origin/CSRF, confirmação incorreta, vínculo a outro login, descarte, cancelamento, ausência de mutação no banco ativo, schema SQL extra (inclusive prefixo sqliteX), versão divergente, checksum alterado, aplicação preservando cópia anterior/credenciais fictícias, bloqueio de segunda instância e retomada de queda após a troca. Mocks/dados fictícios exclusivamente; sem teste de perda de energia, importação real ou Docker.

Orca CLI: prévia separada em 8788 com banco em memória e pasta temporária, senha e backup fictícios. Captura desktop inspecionada, botão Importar acionado via upload, resumo/confirmar verificados, estado pendente com botão desabilitado e cancelamento pela interface confirmado. Console sem entradas. Tab e terminal da prévia encerrados (ptyKilled confirmado); processo original 8787 preservado. Dados do operador não lidos/importados. README atualizado com fluxo, limites e reinício.

Próximo passo: reiniciar o painel atualizado com Ctrl+C e npm.cmd run panel, atualizar Ctrl+F5; abrir Manutenção → Importar backup, selecionar arquivo e confirmar. Depois reiniciar novamente para aplicar. Em stdio, reiniciar pelo cliente MCP. Mudanças locais, sem push nesta tarefa.
## Requisitos de senha atualizados — 2026-11-17

Pedido do operador: mínimo de 10 caracteres, letras minúsculas, pelo menos uma maiúscula e ao menos um caractere. Interpretado e comunicado como caractere especial. Regra implementada: 10–256 caracteres; pelo menos uma letra minúscula Unicode, uma maiúscula Unicode e um símbolo/pontuação (categorias Unicode P ou S). Números opcionais, espaços não contam como especiais; continuam proibidos espaços nas extremidades, quebras de linha e NUL. Validação central em panel-password.ts aplicada à criação, leitura do arquivo e início do servidor; removido mínimo separado de 16 no painel. Novos erros específicos, prompt da CLI e indicação no login atualizados. Arquivo de senha existente não lido, regravado ou substituído; se não atende à política, o próximo início exige sua atualização pelo operador. README explica preservação do arquivo antigo e criação sem sobrescrita.

Executados npm.cmd run typecheck, npm.cmd run build, npm.cmd test (35 testes passaram), git diff --check. Novos testes cobrem mínimo exato, máximo, falta de minúscula/maiúscula/especial, espaço/número não especiais, letras acentuadas e aplicação da regra no servidor. Fixtures ajustadas; sem senha real usada ou exibida. Não realizada nova inspeção visual para o texto de ajuda. Próximo passo: reiniciar o painel e atualizar a página; para criar senha, npm.cmd run panel:password (preserva arquivo existente). Mudanças locais, sem push.
## Padronização do nome e atualização do GitHub — 2026-11-17

Operador apontou nome antigo no repositório e outras partes do GitHub. Padronizados título do README e metadados do projeto como Whatsapp MCP Control; identificadores npm, lockfile e servidor MCP como whatsapp-mcp-control. Adicionados descrição/repository ao package.json e link canônico ao README. Sem renomear pasta local, variáveis WA_, volume Docker ou diretórios de dados, para preservar caminhos e persistência. Referências históricas deste diário mantidas como registro do que ocorreu.

Publicação autorizada pela solicitação de corrigir o GitHub, incluindo melhorias locais do painel documentadas nas etapas anteriores. Antes da publicação: npm.cmd run typecheck, npm.cmd run build e npm.cmd test, 35 testes passaram; git diff --check sem erros. Revisão dos arquivos candidatos limitada a código, testes fictícios e documentação; dados, senhas, sessão e artefatos ignorados permanecem fora do commit. Nenhuma mensagem real enviada. Repositório será renomeado para whatsapp-mcp-control e descrição atualizada com painel, leitura/envio e permissões por conversa; remote origin local acompanhará a URL nova. Sem alteração de visibilidade, permissões, releases ou histórico dos commits existentes.