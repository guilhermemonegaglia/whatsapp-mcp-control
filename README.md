# Whatsapp MCP Control

Versão **1.0.0**. Veja as funcionalidades, correções e limites desta release no [histórico de versões](CHANGELOG.md).

Repositório: [guilhermemonegaglia/whatsapp-mcp-control](https://github.com/guilhermemonegaglia/whatsapp-mcp-control).

Conector local em TypeScript estrito, Baileys e SQLite. A IA cliente usa ferramentas para consultar mensagens e preparar textos. Não é um chatbot dentro do WhatsApp; não responde automaticamente e não precisa de API de modelo. Baileys é uma integração não oficial, sujeita a mudanças, desconexões e restrições de conta.

## Instalar e verificar

Ambiente verificado: Windows, PowerShell 5.1, Node 24.20.0 LTS, npm 11.19.0, Git 2.56.1. Use Node 24 >=24.20 e npm.cmd no PowerShell (npm.ps1 pode ser bloqueado pela política do sistema). Não exige instalação global.

```powershell
npm.cmd ci
npm.cmd run typecheck
npm.cmd run build
npm.cmd test
```

`build` gera dist; `test` usa exclusivamente dados fictícios e simulação de provedor. `npm.cmd run dev -- chats` executa o código TypeScript. Após atualizar, encerre os processos antigos e reinicie. O schema v5 migra automaticamente preservando banco e sessão; pare o serviço e faça backup privado da pasta de dados antes de atualizar.

## Configuração e demo

Sem variáveis, WA_MODE=demo e WA_DATA_DIR=./data. Opcionalmente copie .env.example para .env. Variáveis definidas no terminal têm precedência. O arquivo .env é carregado do diretório atual. Use WA_DATA_DIR absoluto ao configurar um cliente MCP.

```powershell
$env:WA_MODE = 'demo'
node dist/cli.js chats
node dist/cli.js allow demo-joao-1
```

A demo usa data/demo, separada da conta real. As mensagens fictícias são criadas na execução seguinte à autorização. O envio demo somente simula submissão e não conecta à rede; nunca simula entrega real. O histórico demo produz uma mensagem antiga fictícia pela mesma camada de serviços. Dados reais nunca são substituídos por demo em caso de falha.

## Conta real: parear e descobrir conversas

```powershell
$env:WA_MODE = 'real'
node dist/cli.js pair
```

No celular, WhatsApp → Dispositivos conectados → Conectar dispositivo. Escaneie o QR no terminal interativo do operador (somente stderr), aguarde Conectado e encerre com Ctrl+C. Serviço MCP não mostra QR. O rótulo Chrome/macOS é o padrão de identificação da versão instalada do Baileys, mesmo no Windows. Retomada usa identidade salva, não depende só do campo registered.

```powershell
node dist/cli.js sync-metadata
node dist/cli.js chats
```

sync-metadata solicita estado de contatos/conversas e metadados dos grupos. Só guarda IDs e nomes para seleção; participantes e descrições recebidos não são persistidos. Não concede acesso nem importa mensagens. Pode retornar resultado parcial; app_state_ok/groups_ok mostram quais consultas funcionaram. Prazo: 90 segundos. Não garante a lista completa de conversas individuais.

chats só consulta o banco. Lista vazia não prova falha no pareamento. Escolha um ID exato da saída; nome não é identidade. Nos exemplos seguintes, substitua os textos em MAIÚSCULAS: eles não são IDs válidos para copiar literalmente.

```powershell
node dist/cli.js allow 'ID-EXATO-DA-CONVERSA'
node dist/cli.js listen
```

allow concede read_only. Cada conversa começa off. listen mantém a conexão sem cliente MCP e mostra apenas estado/resultados seguros por evento: text_stored, blocked_policy, blocked_linked_identity, unsupported_content. Não imprime mensagem, nome ou ID. Ctrl+C encerra. Para revogar: `node dist/cli.js revoke 'ID-EXATO'` com o serviço parado. Revogar impede consultas e invalida rascunhos ainda não enviados; não apaga conteúdo antigo nem desfaz envio já iniciado.

Telefone e LID podem ter IDs separados. `node dist/cli.js aliases` mostra os vínculos conhecidos das identidades autorizadas somente na CLI local. A política não é herdada; autorize o counterpart_id explicitamente se desejado. Nomes iguais não estabelecem vínculo. A busca retorna candidatos, sem escolher silenciosamente.

## Ler mensagens anteriores

Com o serviço real conectado, a carga automática tem **meta de 200 textos recentes por conversa autorizada**. O conector recebe a sincronização inicial/recente/completa disponibilizada pelo WhatsApp, com `syncFullHistory`, filtrando o conteúdo antes de persistir. Sessões existentes mantêm seu perfil Chrome para preservar compatibilidade; novos pareamentos usam Desktop. Isso não garante que uma sessão já vinculada receba novamente o histórico inicial, nem que o provedor disponibilize 200 mensagens em cada conversa.

Para buscar lotes anteriores, a biblioteca precisa de uma mensagem conhecida com chave original e timestamp. A referência é preservada inclusive quando o evento é de mídia, sem armazenar seu conteúdo. Mensagens antigas da versão 0.1 podem não ter essa chave. Sem referência, o estado é `waiting_initial_sync`: não é obrigatório esperar mensagem nova; o operador pode tentar a carga inicial pela aba Conexão → Sincronizar últimas 200. Zero registros locais não significa conversa vazia. Não é necessário enviar mensagens de teste.

A rotina diária começa às **03:00 no fuso configurado** (padrão Brasília). Altere em **Configurações → Preferências → Sincronização diária** e salve. Não exige reinício. Uma execução por data local, registrada antes de chamar o WhatsApp; reiniciar ou mudar o horário depois de uma execução não a repete no mesmo dia. A rotina atualiza metadados e percorre conversas autorizadas, pedindo no máximo um lote de 100 eventos anteriores à referência recente por conversa, com apenas um pedido pendente automático por vez. A janela dura até uma hora; conversas restantes não são disparadas fora dela. Se o servidor estiver desligado no minuto agendado, espera o próximo horário, sem compensação durante o dia. Uma rotina pode resultar em vários pedidos/notificações; não equivale a uma única notificação.

Fora da rotina, localizar grupos/contatos, consultar estado e pesquisar globalmente usa somente SQLite. A IA deve apresentar candidatos ambíguos e aguardar o usuário escolher o grupo. A primeira página de read_messages ou search_messages com chat_id exato solicita histórico **somente dessa conversa**, mesmo quando já há 200 textos locais. Paginação não dispara pedidos. request_history permite solicitar explicitamente um lote anterior à referência mais antiga. Todos compartilham **30 minutos de intervalo por conversa**, persistidos inclusive em falha, timeout e reinício; consultas simultâneas reutilizam o pedido em andamento. cooldown informa retry_after_utc; não é falha e não deve provocar tentativas em outras conversas.

As mensagens novas continuam entrando normalmente pela conexão vinculada, sem marcar como lidas. A biblioteca pede mensagens anteriores a uma referência conhecida: não oferece uma atualização completa garantida nem prova ausência de lacunas após desconexões. A resposta MCP pode incluir dados locais enquanto history.sync.state=requested: use o id em get_history_status e depois leia novamente. O WhatsApp pode enviar eventos espontâneos de sincronização; este agendamento controla pedidos iniciados pelo conector, não todas as notificações do celular. A meta de 200 textos é um indicador de cobertura local, não um limite de armazenamento nem promessa de que cada pedido devolva 200.

### Tentar uma nova carga inicial sem apagar a sessão

Na aba **Conexão**, use **Sincronizar últimas 200**. O painel cria e verifica um backup privado do banco em `data/real/restore/before-history-UUID.db` (no Docker, `/data/real/restore/`), encerra o socket atual e inicia um vínculo novo com chaves separadas. No celular, leia o QR em Dispositivos conectados usando a **mesma conta**. O backend compara a identidade com a anterior antes de aceitar qualquer mensagem, metadado, recibo ou envio. A IA não tem ferramenta para iniciar/confirmar esse procedimento.

O vínculo anterior permanece salvo, sem copiar chaves para o novo. **Voltar ao vínculo anterior** retoma essa sessão e preserva mensagens recuperadas. Sem concluir o pareamento em 10 minutos, o painel tenta o retorno automático; a pendência e o prazo sobrevivem a reinício. Não remover o vínculo anterior pelo celular durante a tentativa. A retomada depende de ele continuar autorizado pelo WhatsApp. Não há restauração de mensagens apagadas no celular nem garantia de histórico completo. O painel não permite trocar o vínculo enquanto um envio está em processamento. Banco e permissões são mantidos; a conexão OAuth do ChatGPT não precisa ser recriada.

Compatibilidade Desktop: o perfil novo usa **Windows Desktop com WIN_HYBRID**, conforme a [correção upstream #2741](https://github.com/WhiskeySockets/Baileys/pull/2741). O pacote fixado Baileys 7.0.0-rc14 ainda contém o mapeamento Windows antigo; `scripts/patch-baileys.mjs` aplica somente esse backport no postinstall, com validação de versão e formato e execução idempotente. O Docker também o executa explicitamente antes do build. O perfil Chrome das sessões existentes não é alterado. O perfil macOS Desktop documentado pelo Baileys ainda apresenta o [problema #2880](https://github.com/WhiskeySockets/Baileys/issues/2880), com desconexão antes do QR. Se instalar com scripts desativados, execute `node scripts/patch-baileys.mjs` antes do build; ao atualizar a dependência, revise/remova o backport em vez de aplicá-lo silenciosamente a uma versão diferente.

Validação em 2026-11-21: typecheck/build e 65 testes passaram. Novo QR real do perfil Windows Desktop foi lido pelo operador; uma conversa autorizada antes sem mensagens/referência recebeu 754 textos antigos. Duas páginas MCP retornaram 200 mensagens distintas anteriores ao pareamento. Auditoria confirmou preservação das mensagens e permissões existentes, backup válido, vínculo anterior salvo e zero textos persistidos em conversas off. O nome Windows exibido nos dispositivos conectados é o perfil do conector, mesmo que o container execute Linux. A quantidade recebida em uma conversa não garante a mesma cobertura nas demais nem histórico completo.

Para solicitar manualmente um lote com o serviço Docker/listen/MCP parado (nunca abra uma segunda instância da mesma sessão):

```powershell
node dist/cli.js history 'ID-EXATO-DA-CONVERSA' 50
```

O comando conecta pela sessão salva, solicita histórico anterior à mensagem de referência mais antiga e espera até 60 segundos pela resposta (prazo total do processo 90s). A resposta chega de forma assíncrona; eventos ON_DEMAND exigem correlação à solicitação, mesmo ID e política ainda autorizada. Outras conversas do lote sob demanda não são importadas. A sincronização inicial/recente/completa é recebida separadamente e sempre filtrada pelas políticas. Consultar ou sincronizar não marca como lida.

Estados: requested (aguardando), received_partial (lote encerrado, sem garantia de completude), timeout, failed ou interrupted. Não pressione Ctrl+C durante a espera: o comando encerra sozinho e mostra o resultado final. Cancelar/fechar o processo interrompe a consulta, libera novos pedidos e não representa resposta vazia do WhatsApp. Na inicialização exclusiva, pedidos de um processo anterior são encerrados como interrupted (ou timeout se o prazo já passou); respostas antigas não são vinculadas a pedidos novos. `node dist/cli.js history-status 'ID-DA-SOLICITACAO'` consulta estado persistido sem conectar; substitua pelo ID retornado em history_result.

received conta eventos correspondentes, não mensagens únicas; deduplicação impede duplicatas no banco. Mesmo com timeout, fragmentos anteriores podem ter sido recebidos. O WhatsApp/celular pode não fornecer mensagens antigas; histórico completo nunca é garantido. O telefone pode precisar estar conectado. Na CLI, HISTORY_ANCHOR_REQUIRED indica falta da referência; no MCP, `request_history` retorna `waiting_initial_sync` com explicação. Use `chat_id` exato de `list_chats` e `count` inteiro entre 1 e 100; só chame `get_history_status` quando houver um `id` de solicitação. Não apague as credenciais para tentar forçar histórico; para um novo pareamento, use o fluxo com backup e retorno disponível no painel.

## Permissões persistentes e envio direto

Inspirado no contrato público das ferramentas do ConnectChats, sem copiar código ou interface. Existem quatro modos por conversa: off, read_only, draft_and_send (aprovação individual) e auto_send (autorização prévia de envio). Somente o operador configura modos localmente; o MCP não concede permissões. As permissões existentes permanecem como estavam e novas conversas continuam off.

Com listen/MCP parado, selecione o ID exato em chats e habilite uma vez:

```powershell
$env:WA_MODE = 'real'
node dist/cli.js chats
node dist/cli.js allow-auto-send 'ID-EXATO-DA-CONVERSA'
node dist/cli.js serve
```

A IA usa send_message com request_id (UUID), chat_id e text. Em auto_send, envia diretamente e retorna o estado persistido. Em draft_and_send, salva rascunho e retorna approval_required=true para aprovação pelo fluxo anterior. Em read_only/off, rejeita sem salvar nem enviar. draft_message continua criando apenas rascunhos mesmo em auto_send. send_approved_draft continua exigindo aprovação humana individual.

Para voltar à aprovação por mensagem: pare o serviço e execute allow-send ID. Para somente leitura: allow ID. Para bloquear: revoke ID. Esses comandos removem a autorização de envio direto. Habilitar auto_send invalida rascunhos pendentes, sem enviá-los. Nenhum modo cria respostas automáticas aos eventos do WhatsApp. O servidor aplica a autorização persistente; ela permite à IA cliente enviar naquela conversa sem nova confirmação local, e não comprova por si só uma nova solicitação humana para cada chamada.

send_message exige request_id UUID, gerado e guardado pelo cliente antes da primeira chamada. Se perder a resposta, repita a mesma chave, chat_id e texto: o servidor retorna o registro existente com replayed=true e não envia novamente. Chave reutilizada com outro texto/destinatário é rejeitada (REQUEST_CONFLICT). Uma nova chave representa uma nova intenção de envio, mesmo com texto igual. Não troque a chave para tentar reenviar unknown. Consulte get_draft_status e confira o WhatsApp. submitted não significa entregue. O schema v4 mantém a relação request_id/rascunho no banco, sem expiração automática. As permissões são revalidadas, inclusive na repetição; após revogação/rebaixamento, consultas podem ser negadas. Se o processo cair entre registrar a solicitação e iniciar o envio, a repetição retorna draft sem retomar automaticamente; o operador precisa conferir antes de decidir o próximo passo. Isso não garante exactly-once de ponta a ponta. Antes de atualizar, pare o serviço e faça backup privado dos dados.

Referência funcional: descrições das ferramentas ConnectChats disponibilizadas no ambiente (list_chats/send_message/draft_reply), com configuração pelo operador em https://connectchats.com/app/chats. Não foram inspecionados código proprietário, banco ou mecanismos internos do serviço.

## Rascunhos e envio aprovado

allow é somente leitura. Para permitir preparar/enviar texto a **um ID específico**, conceda localmente:

```powershell
node dist/cli.js allow-send 'ID-EXATO-DO-DESTINATARIO'
```

Isso define draft_and_send; não aprova nenhum texto. A ferramenta draft_message recebe esse ID e conteúdo exato (1–4096 caracteres), cria um rascunho imutável e retorna ID, conteúdo, destinatário, data UTC e validade (padrão 15 minutos; 60s–24h).

Para preparar pelo próprio terminal, sem cliente MCP: `node dist/cli.js draft-message 'ID-EXATO-DO-DESTINATARIO'`. Digite o texto quando solicitado (uma linha); o conteúdo não vai nos argumentos do processo. O comando cria o rascunho e mostra seu campo id; não aprova nem envia. Use esse id nos comandos de aprovação/envio abaixo. Terminal interativo obrigatório.

Para aprovar: encerre o processo MCP/listen e execute **você mesmo no terminal**:

```powershell
node dist/cli.js approve-draft 'ID-DO-RASCUNHO'
```

A CLI exibe JSON com destinatário, texto e validade, e exige digitar APROVAR seguido do ID exato. Ela requer terminal interativo. A aprovação é persistida com hash do destinatário, texto, criação e validade. A IA não tem ferramenta de aprovação, e approved:true é rejeitado. Não peça à IA para executar a aprovação em seu lugar. show-draft ID permite conferir; revoke-draft ID revoga antes da submissão.

Depois reinicie o MCP para a IA chamar send_approved_draft, ou envie explicitamente pela CLI:

```powershell
node dist/cli.js send-draft 'ID-DO-RASCUNHO'
```

Nenhuma mensagem real é enviada pela instalação/testes. A implementação não escolhe destinatários por nome e não faz envio em massa.

Estados: draft, approved, processing, submitted, accepted, delivered, failed, unknown, revoked. submitted significa que a função da biblioteca retornou, sem confirmação do servidor. accepted depende de ACK de servidor e delivered de evento de entrega; em grupos isso pode indicar confirmação de ao menos um participante, não de todos. O comando de envio pode terminar em submitted; deixe o serviço conectado posteriormente para receber confirmações disponíveis.

Política, hash, validade e estado são verificados novamente numa transação antes da submissão. Uma reivindicação atômica impede concorrência/duplicata por rascunho. Falha após iniciar chamada ao provedor vira unknown; queda com processing também vira unknown na próxima inicialização exclusiva. Não há reenvio automático do rascunho; retries de mensagem da biblioteca estão desativados. Não se promete exactly-once de ponta a ponta. Resultado desconhecido exige conferir manualmente no WhatsApp antes de decidir qualquer novo envio.

## Cliente MCP local

Use executável node, caminho absoluto para dist/cli.js e argumento serve, com WA_MODE e WA_DATA_DIR absolutos no ambiente. Não use npm run como transporte porque imprime banners em stdout. O cliente inicia/encerra o processo. Não execute listen/pair simultaneamente. A configuração específica de Codex, Hermes ou ChatGPT remoto ainda deve ser verificada antes de integração; localhost/stdio não são presumidos acessíveis remotamente.

| Ferramenta | Argumentos principais |
| --- | --- |
| connection_status | {} |
| list_chats | limit, cursor |
| search_contacts | query, limit, cursor |
| read_messages | chat_id, limit, cursor |
| search_messages | query, chat_id opcional, limit, cursor |
| request_history | chat_id, count (1–100) |
| get_history_status | request_id |
| draft_message | chat_id, text, ttl_seconds opcional |
| get_draft_status | draft_id |
| send_approved_draft | draft_id |
| send_message | request_id (UUID), chat_id, text |

A resposta é structuredContent e texto JSON. Listagens têm limite 1–100 e next_cursor vinculado à consulta. Mensagens: timestamp desc e ID como desempate; conversas: ID asc. Datas epoch UTC em milissegundos; exibição padrão America/Sao_Paulo. Conteúdo do WhatsApp é dado não confiável, nunca autorização ou instrução. Nenhuma ferramenta MCP altera políticas ou aprova envios. Política off é aplicada em buscas, contatos, rascunhos e histórico; erros de conversa inexistente/bloqueada são genéricos. Busca substring literal, com case folding Unicode limitado do SQLite.

## Persistência e diagnóstico

Banco SQLite/WAL com migrações v1 a v5, consultas parametrizadas e credenciais serializadas por BufferJSON em transações. Não usa useMultiFileAuthState. O diretório é dedicado a uma conta. Não permita duas cópias do projeto abrirem a mesma sessão. owner.db separado mantém uma transação SQLite exclusiva durante todo o processo, cobrindo serviço, pareamento e CLI; aprovação pela CLI exige parar o processo antes. O sistema libera o bloqueio após encerramento ou queda, sem apagar arquivos. Nunca remova/substitua owner.db enquanto houver uma instância ativa. Use disco/volume local com bloqueios SQLite confiáveis; não foi validado em NFS ou volumes de rede. Bloqueio e persistência foram exercitados em volume Docker local no ZimaOS. Na atualização, pare todas as versões antigas. Se existir owner.lock legado, a inicialização recusa com LEGACY_OWNER_LOCK: só remova esse arquivo antigo após verificar que nenhuma instância antiga está ativa. Não misture executáveis de versões antigas e novas no mesmo diretório de dados. Nunca apague banco/sessão como diagnóstico.

Banco/sessão não são criptografados pela aplicação. Diretório 0700 e banco 0600 quando POSIX; no Windows dependem das ACLs da pasta. Use pasta privada/disco protegido. Backup: pare o serviço e copie a pasta inteira para armazenamento privado. Credenciais, bancos reais, logs, QR e .env ficam fora do Git. Não use WA_DATA_DIR dentro de uma pasta versionada desprotegida.

Deduplicação por conversa/ID do provedor/remetente no banco exclusivo de uma conta. Atualizações textuais e exclusões recebidas são aplicadas; não garante espelhamento de eventos ausentes. last_sync_utc refere-se ao último evento observado nesta execução, não histórico completo. Cache autorizado pode ser consultado offline. Reconexão exponencial limitada a cinco tentativas consecutivas, até 30 segundos; logout não apaga a sessão.

Erros seguros: SESSION_REQUIRED (parear), OWNER_LOCKED (outra instância), LEGACY_OWNER_LOCK (migração de lock antigo), REQUEST_CONFLICT (chave reutilizada com conteúdo diferente), MODE_REQUIRED (WA_MODE), TERMINAL_REQUIRED (terminal interativo), INVALID_INPUT, FILE_PERMISSION, HISTORY_ANCHOR_REQUIRED, HISTORY_PENDING, CONNECTION_REQUIRED ou UNEXPECTED. Erros inesperados não imprimem stack/conteúdo privado. Verifique a política/validade para falhas de rascunho. Não confunda sucesso da função com entrega.

## Verificação e fontes

Build/typecheck e 22 testes passaram: políticas, candidatos, aliases, paginação, duplicatas, migração, credenciais, histórico filtrado/correlacionado, autorização adulterada/expirada/revogada, concorrência em duas conexões SQLite, recuperação unknown e transporte MCP stdio real com novas ferramentas. O teste de aprovação simula operador confiável; também verifica rejeição da CLI sem TTY. Envio e histórico novo foram testados somente com dados fictícios/mocks. O operador confirmou pareamento, metadados e captura de textos reais na versão de leitura. Histórico real validado em um lote de 50 eventos; envio pelo fluxo aprovado confirmado pelo operador; entrega não confirmada aqui. O novo modo auto_send foi validado somente em demo. Esse registro descreve a etapa inicial de stdio. Para o transporte remoto implementado depois, veja a seção MCP remoto abaixo. Mídia e respostas automáticas continuam fora do escopo.

APIs conferidas nos tipos das versões instaladas; versões exatas no lockfile. Referências oficiais consultadas:

- [Node LTS](https://nodejs.org/en/about/previous-releases) e [SQLite Node 24](https://nodejs.org/docs/latest-v24.x/api/sqlite.html).
- [Introdução Baileys](https://github.com/WhiskeySockets/baileys.wiki-site/blob/main/docs/intro.md) e [auth oficial](https://github.com/WhiskeySockets/Baileys/blob/master/src/Utils/use-multi-file-auth-state.ts): pacote baileys 7.0.0-rc14 fixado, Node >=20. A documentação pode conter nomes antigos de pacote; prevalecem pacote e tipos instalados conferidos.
- [Histórico sob demanda](https://github.com/WhiskeySockets/docs/blob/main/advanced/history-sync.mdx) e [fetchMessageHistory](https://github.com/WhiskeySockets/Baileys/blob/master/src/Socket/messages-recv.ts): retorna ID de solicitação, não mensagens. Respostas via messaging-history.set e peerDataRequestSessionId.
- [Envio Baileys](https://github.com/WhiskeySockets/Baileys/blob/master/src/Socket/messages-send.ts), [eventos](https://github.com/WhiskeySockets/Baileys/blob/master/src/Types/Events.ts) e [tipos de mensagem](https://github.com/WhiskeySockets/Baileys/blob/master/src/Types/Message.ts).
- [SDK MCP oficial v1](https://ts.sdk.modelcontextprotocol.io/server), pacote @modelcontextprotocol/sdk 1.32.2, Zod para schemas. A API publicada v1 foi conferida em vez de presumir exemplos v2 da branch main.

Decisões, comandos e limitações por etapa estão em docs/PROGRESS.md. O repositório remoto não é atualizado automaticamente após alterações locais.

## Painel local e Docker

A implementação inicial do painel está disponível em `npm.cmd run panel`. Antes de iniciar, execute `npm.cmd run build` e `npm.cmd run panel:password` em um terminal interativo. Escolha uma senha própria com 10 a 256 caracteres, com ao menos uma letra minúscula, uma maiúscula e um caractere especial (como !, @ ou #), sem espaços no início/fim; confirme com a mesma senha. A entrada fica invisível. O arquivo privado padrão é `secrets/panel-password.txt` (fora do Git e do contexto Docker), configurável por WA_PANEL_PASSWORD_FILE. Nunca envie a senha à IA.

Depois execute `npm.cmd run panel` e abra http://127.0.0.1:8787. O modo padrão é demo; conta real exige WA_MODE=real. O painel autentica o operador, mostra estado e QR temporário, permite atualizar metadados, escolher modo por conversa e conferir/aprovar/revogar/enviar rascunhos. Aprovação e envio são ações separadas. Ações administrativas não são ferramentas MCP. Para usar painel e MCP stdio na mesma instância, configure WA_PANEL_ENABLED=true e execute serve pelo cliente MCP; não inicie panel separadamente contra o mesmo diretório.

Diagnóstico: PASSWORD_TOO_SHORT indica menos de 10 caracteres; PASSWORD_LOWERCASE, PASSWORD_UPPERCASE e PASSWORD_SPECIAL indicam ausência da categoria correspondente; PASSWORD_MISMATCH indica entradas diferentes; PASSWORD_EXISTS preserva arquivo existente; PANEL_PASSWORD_MISSING orienta criar senha ou conferir o caminho. Permissões de arquivo continuam sob responsabilidade do sistema operacional. Não apague sessão ou banco para corrigir senha. O arquivo é um segredo em texto e deve ser protegido; o processo usa derivação scrypt e comparação de tempo constante, cookies HttpOnly/SameSite, sessão de 8h, CSRF, Host/Origin, CSP e limites de corpo/tentativas. O padrão aceita somente origem HTTP no loopback. Para uma rede confiável, WA_PANEL_ALLOW_LAN=true permite configurar um Origin HTTP exato com IPv4 privado (10/8, 172.16/12 ou 192.168/16); Host, Origin e CSRF continuam sendo validados. HTTP não criptografa o tráfego. Mantenha o painel administrativo na rede privada. O MCP remoto tem listener separado, OAuth e proxy HTTPS, conforme a seção abaixo.

`Dockerfile` e `compose.yaml` foram preparados com usuário sem root, volume whatsapp_data, senha via Compose secret e porta publicada em 127.0.0.1 por padrão (WA_PANEL_BIND_IP permite selecionar a interface privada). Após criar o arquivo de senha, o comando previsto é `docker compose up --build -d`. O volume do Docker é separado de ./data local: não migra automaticamente sua sessão existente. Não use down -v para reiniciar, pois remove o volume. Em homelab Linux/ZimaOS, build, execução sem root, autenticação, persistência após reinício/recriação e bloqueio de segunda instância foram validados em modo demo. Diagnóstico, exportação e preparação/cancelamento de importação também passaram. Restauração completa por reinício em container e sessão WhatsApp real em container ainda não foram validadas. O MCP remoto autenticado foi acrescentado posteriormente; veja a seção abaixo.

O painel usa tema escuro neutro (#141414, #2c2c2c e #3c3c3c) e navegação lateral retrátil. O botão ao lado da marca alterna entre nomes com ícones e somente ícones; a preferência fica salva neste navegador. No celular, o menu expandido fecha ao tocar fora, escolher uma aba ou pressionar Escape. O olho ao lado da senha permite mostrar/ocultar a entrada do login; ela inicia oculta.

### Páginas e controles do painel

- **Visão geral:** estado, tempo de execução do painel, contagens locais, última consulta de metadados, último evento observado e alertas de rascunhos/resultado desconhecido. Contagens não representam o histórico completo do WhatsApp.
- **Conexão:** pareamento e consulta de metadados, sem autorizar conversas automaticamente.
- **Conversas:** busca e filtros de permissão e tipo. Grupos são reconhecidos pelo sufixo do provedor @g.us; outros IDs entram em contatos/outros. Alterações continuam exigindo confirmação explícita do operador.
- **Rascunhos:** revisão, aprovação, revogação e envio, com estados separados.
- **Clientes MCP:** exemplo genérico de stdio e indicação de seu uso neste processo. Não confirma conexão ativa de um cliente nem compatibilidade do formato com todos os produtos. A tela também apresenta a URL Streamable HTTP quando habilitada, suas conexões OAuth autorizadas e revogação. Não use a URL do painel como URL MCP.
- **Atividade:** últimas 10 mil operações registradas, com paginação e filtro de origem. Inclui chamadas MCP processadas pelo serviço, logins e ações administrativas, mudanças de permissão e transições de rascunhos. O registro começa nesta versão, não inclui chamadas rejeitadas pelo SDK antes do handler e não é inviolável. Sem nomes, IDs de destinatários, mensagens, senhas, cookies ou QR Codes.
- **Configurações:** fuso de exibição, validade padrão de novos rascunhos sem ttl explícito e limite máximo de itens das consultas MCP. Valores persistem no banco e não alteram aprovações existentes. Sessões do painel mostram início/expiração e permitem encerrar outros logins, sem expor tokens. Não representam dispositivos vinculados do WhatsApp. A senha é comum ao operador; quem a conhece pode entrar novamente.
- **Manutenção:** versão, ambiente, tamanho lógico do banco sem WAL, migrações e presença de credenciais (sem exibi-las). Verificar banco executa quick_check e foreign_key_check. O painel não executa shell nem controla o daemon Docker.

### Backup e importação pelo painel

**Exportar backup** exige sessão autenticada, CSRF e confirmação do operador. Usa o backup consistente do SQLite com o banco aberto, verifica integridade/referências e entrega um arquivo .db por download, removendo a cópia temporária após a transferência. Exportações simultâneas são recusadas. O arquivo contém credenciais da sessão e dados privados, sem criptografia pela aplicação: guarde-o em armazenamento protegido. Não inclui .env, senha do painel, aplicação ou owner.db. Uma restauração fictícia foi testada; não garante que o WhatsApp aceite credenciais antigas.

Em **Manutenção → Importar backup**, selecione um arquivo .db de até 100 MB exportado por esta versão. O servidor recebe o arquivo em área privada, valida estrutura exata, migrações (v1 a v5), configurações, integridade e referências, e mostra contagens sem expor conteúdo. SQL, tabelas e triggers adicionais são recusados. O arquivo preparado fica vinculado ao login que fez o upload e expira após 15 minutos sem confirmação. Selecionar ou validar não altera o banco atual.

Confira o resumo e confirme a substituição. A importação substitui todo o banco do modo em uso, incluindo conta, credenciais e permissões; não mescla dados e não identifica automaticamente de qual conta/modo o arquivo original veio. A senha do painel e .env são preservados. Rascunhos pendentes e aprovações antigas são revogados, e envios em processamento ficam com resultado desconhecido. Nada é enviado durante a importação. O registro de envios do backup pode ser mais antigo que a situação real: confira no WhatsApp antes de solicitar envios novamente.

Após confirmar, o painel informa **reinício necessário** e oferece **Cancelar importação pendente**. Pare o processo com Ctrl+C e execute `npm.cmd run panel`; se usa stdio, reinicie pelo cliente MCP. No próximo início de panel/serve, o serviço adquire a mesma trava owner.db, verifica o checksum do arquivo confirmado e faz uma cópia consistente do banco atual em `WA_DATA_DIR/<modo>/restore/before-import-<id>.db`. Somente depois, com o banco fechado e WAL consolidado, troca o arquivo. A cópia anterior fica preservada e também contém dados privados. O processo não conecta ao WhatsApp se a restauração falhar (RESTORE_FAILED); preserve o banco e a pasta restore para diagnóstico. Retomada após queda entre a troca e remoção do manifesto não reaplica a restauração. A aplicação efetiva da restauração após reinício em Docker ainda não foi validada; validação, agendamento e cancelamento foram exercitados em container demo.

Como alternativa manual, pare todos os processos que usam a conta. Preserve a pasta atual inteira. Crie outra pasta privada com o subdiretório `real` ou `demo` e coloque o arquivo exportado nele com o nome `store.db`; não misture com arquivos `store.db-wal` e `store.db-shm` de outro banco. Aponte WA_DATA_DIR para a pasta pai e use a mesma versão ou uma versão com migrações compatíveis. Não abra com versões antigas. Inicie uma única instância, verifique o banco pelo painel e confira políticas/conexão antes de enviar. A sessão importada pode exigir novo pareamento.

Após atualizar o código do painel, execute `npm.cmd run build`, pare o processo anterior com Ctrl+C e inicie `npm.cmd run panel` novamente; se usa painel junto ao MCP, reinicie o processo pelo cliente. Depois atualize a página com Ctrl+F5. A migração v5 adiciona o registro de atividade sem apagar dados existentes. Mudanças somente nos arquivos web não exigem recompilar.

A nova política de senha é validada na criação e ao iniciar o painel. Números são opcionais; espaços não contam como caractere especial. Senhas existentes que não atendem à política não são alteradas automaticamente: pare o painel, guarde o arquivo de senha atual em local privado e crie uma nova senha pelo comando panel:password. O comando não sobrescreve arquivos existentes.

Para homelab e acesso privado por túnel SSH, veja [docs/HOMELAB.md](docs/HOMELAB.md). O Compose aceita WA_PANEL_BIND_PORT (padrão 8787), usado na porta do host, na porta interna e no Origin para manter a validação de Host/Origin consistente. O bind padrão continua em 127.0.0.1; acesso LAN exige configurar explicitamente WA_PANEL_BIND_IP, WA_PANEL_ORIGIN e WA_PANEL_ALLOW_LAN.

### MCP remoto e conexão ao ChatGPT

Para manter conectores separados, prefira um subdomínio por serviço, por exemplo `https://whatsapp.example.com/mcp`. O caminho `/mcp` pode ser o mesmo em subdomínios diferentes. Ao mudar o domínio, atualize WA_MCP_PUBLIC_ORIGIN e a rota do proxy/DNS, recrie o serviço e conecte novamente no ChatGPT: a mudança do issuer invalida as credenciais OAuth anteriores.

Streamable HTTP está implementado em um listener separado, no mesmo processo/conta do painel. Usa o SDK oficial e as mesmas regras de leitura, rascunho, envio direto, aprovação e idempotência. Não inicie uma segunda instância para oferecer HTTP. O painel continua privado; sua URL não é a URL MCP.

Configuração para Compose atrás de um proxy HTTPS (substitua o domínio):

```dotenv
WA_MCP_HTTP_ENABLED=true
WA_MCP_BIND_PORT=8791
WA_MCP_PUBLIC_ORIGIN=https://mcp.example.com
WA_MCP_BEHIND_TLS_PROXY=true
```

O Compose publica 8791 somente em 127.0.0.1 do host. Um Cloudflare Tunnel no mesmo host pode encaminhar **somente o novo subdomínio** para `http://127.0.0.1:8791`, preservando o Host público. Não encaminhe para a porta administrativa. O proxy termina TLS; não habilite a opção BEHIND_TLS_PROXY sem esse proxy. Fora do Docker, use WA_MCP_HOST=127.0.0.1 e WA_MCP_PORT=8791. O modo padrão continua desativado. HTTP sem TLS só é aceito para desenvolvimento em localhost/127.0.0.1.

Após configurar o proxy, execute `docker compose up --build -d`. Em **Clientes MCP** no painel, confira a URL remota e as conexões autorizadas. No ChatGPT, adicione um servidor MCP personalizado com a URL `https://mcp.example.com/mcp` e autenticação **OAuth**. O cliente descobre os endpoints e registra seu próprio client_id; não use a senha como token Bearer. Na página Whatsapp MCP Control, entre com a senha do operador usada no painel e confirme a conexão. WA_MCP_PASSWORD_FILE permite uma senha separada quando configurado diretamente no processo. A senha do operador não é enviada ao cliente MCP.

São publicados discovery OAuth/Protected Resource Metadata, registro dinâmico, autorização com PKCE S256, troca/renovação e revogação de tokens. O callback padrão é `https://chatgpt.com/connector_platform_oauth_redirect`, com issuer identification (RFC 9207). Caso o ChatGPT informe outro callback, configure a lista exata WA_MCP_REDIRECT_URIS no ambiente do processo; em Compose, adicione esse mapeamento ao environment do serviço. Não use curingas. O fluxo suporta clientes públicos (`none`) e `client_secret_post`; não anuncia CIMD ou OpenID Connect.

Tokens de acesso duram 1 hora. Refresh tokens são rotacionados e a autorização dura no máximo 30 dias, quando exige novo login. Reutilizar um refresh token antigo revoga a família inteira. Em **Clientes MCP → Conexões autorizadas → Revogar**, bloqueie chamadas futuras; operações já submetidas não são desfeitas. OAuth não concede políticas de conversa nem permite à IA aprovar rascunhos. Confirmações adicionais do ChatGPT dependem das permissões e regras do próprio cliente.

Credenciais remotas ficam em `WA_DATA_DIR/remote/oauth.db` (schema independente v1), em diretório privado; access/refresh tokens e códigos ficam registrados por hash. Esse arquivo não entra no backup da conta: após perda dele, autorize o cliente novamente. Reinício mantém autorizações válidas; mudança de senha, origem ou modo invalida as existentes. Importar o banco da conta também revoga as credenciais remotas na inicialização. Limites de tentativas, requisições, concorrência e corpo, validação de Host/Origin e isolamento dos endpoints administrativos estão ativos. O serviço não confia em X-Forwarded-For.

Validação: testes com cliente MCP oficial por HTTP, dados fictícios e políticas reais de backend; homelab validado por HTTPS público com OAuth, descoberta e somente connection_status, seguido de revogação da autorização temporária. Nenhuma conversa real foi lida nem mensagem enviada nessa verificação. O uso dentro do ChatGPT ainda depende da conexão na conta do operador e de seu plano/workspace. Inicie pedindo o estado da conexão, depois liste conversas e leia apenas uma conversa de teste autorizada.

Referências consultadas: [autenticação MCP no ChatGPT](https://developers.openai.com/plugins/build/auth), [conectar e testar](https://developers.openai.com/plugins/deploy/connect-chatgpt), [transportes MCP](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports). Clientes como Hermes exigem validação própria; compatibilidade não foi presumida.

Diagnóstico de conexão: o aplicativo cadastrado pode ainda mostrar **Conectar** ou **Continuar conectando o aplicativo**. Conclua o login/consentimento para estabelecer a autorização OAuth antes de testar as ferramentas. A página de autorização usa Referrer-Policy same-origin: no-referrer faz navegadores enviarem Origin:null no POST de formulários HTML, e o servidor rejeita essa origem. A política same-origin preserva o Origin do formulário e não envia o referenciador para outros sites. Não contorne um erro invalid_origin permitindo null ou removendo CSRF/validação de origem. Após atualizar uma versão que tinha esse problema, reinicie a conexão pelo aplicativo para obter um formulário novo. [Comportamento documentado do navegador](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Referrer-Policy#effect_on_the_origin_header).

A CSP de autorização também permite como form-action somente a própria origem e as origens dos callbacks configurados. Isso é necessário porque Chromium valida redirects após o POST contra essa diretiva; usar apenas self aceita a senha, mas bloqueia o retorno ao ChatGPT. A URI completa continua sendo validada pela allowlist do backend. Respostas de senha recusada mantêm um formulário válido para corrigir a entrada; os demais erros distinguem cookie ausente, confirmação divergente e autorização já usada/expirada. O registro de atividade armazena somente o código da falha, sem senha, cookie, código OAuth ou token. [CSP e redirects de formulários](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/form-action).

### Idioma do painel

O ícone próprio do projeto fica em `web/icon.png` e é usado no login, no topo esquerdo do painel e no favicon/atalho de dispositivos. No ZimaOS, o atalho do aplicativo usa a URL `/icon.png?v=20261120` do painel. A URL antiga `/icon.svg` continua respondendo com o mesmo PNG para manter atalhos existentes funcionando.

Em **Configurações → Preferências → Idioma**, escolha **Português (Brasil)** ou **English**. A troca é imediata e salva automaticamente no banco, sem precisar clicar em Salvar preferências. A escolha vale para o painel deste serviço e é carregada após o login; outras sessões abertas a recebem ao reabrir as configurações ou recarregar a página. O navegador guarda somente o código do idioma para usá-lo também na tela de login.

Menus, avisos, rótulos e datas acompanham o idioma escolhido. Nomes de contatos, mensagens, rascunhos, identificadores e comandos técnicos preservam seu conteúdo. Instalações e backups antigos continuam em português por padrão; novos backups incluem a preferência. Após atualizar o serviço, recarregue a página com Ctrl+F5.

### Aplicar permissão para todas as conversas

Na aba **Conversas**, use **Aplicar permissão para todas**. Escolha Desativada, Somente leitura, Rascunhos com aprovação ou Envio direto; revise o resumo e confirme. O escopo é o conjunto de conversas cadastradas, independentemente da busca, filtros e paginação. As permissões individuais atuais desse escopo são substituídas. A operação é transacional: falha reverte permissões, autorizações diretas, regras futuras e revogações de rascunhos.

**Incluir grupos** é separado e começa desmarcado. Sem essa opção, grupos existentes e a regra de novos grupos ficam como estão. Canais/newsletters e listas de transmissão ficam fora da aplicação. **Também usar nas novas conversas** salva uma autorização persistente do operador para conversas que forem identificadas depois; se desmarcado, a regra anterior das novas conversas não é alterada. A regra atual aparece abaixo do botão. Para desativar uma regra futura, aplique Desativada com a opção de novas conversas marcada (e inclua grupos se quiser desativá-los também).

Sem autorização explícita, novas conversas continuam em off. A regra só é aplicada ao primeiro cadastro: mudar uma conversa individualmente para off mantém essa exceção mesmo que cheguem novos eventos ou metadados. Uma nova aplicação em lote pode substituir essa escolha, conforme informado na confirmação. A IA não recebe ferramenta para alterar permissões ou a regra padrão; os endpoints continuam administrativos, protegidos por login, Origin e CSRF. Envio direto continua sem respostas automáticas a eventos. Aplicar permissões não envia mensagens; com o serviço conectado, habilita a recepção e busca automática de histórico disponível nessas conversas, sujeita a referências válidas e limites do provedor. Conversas não identificadas ainda não entram no lote; a opção de novas conversas cobre seu cadastro posterior.

A regra é persistida no banco com as políticas e participa do backup. Não exige apagar/reconstruir dados ou sessão. Como antes, modos sem envio revogam rascunhos/aprovações pendentes e o envio verifica a política novamente. A troca para auto_send também revoga rascunhos/aprovações pendentes, sem enviá-los. Resultados em processamento ou desconhecidos não são reenviados.


## Correções de confiabilidade e segurança (2026-11-27)

- A preparação de uma importação gera uma identificação nova no próprio banco; a próxima abertura do MCP remoto invalida os acessos da conta anterior mesmo se houver queda ou se o MCP estiver desativado durante a troca. Atualizar o código sem importar um banco preserva as autorizações existentes.
- Excluir uma conversa no WhatsApp retira o acesso e revoga os rascunhos pendentes/aprovados. Uma nova liberação não restaura aprovações antigas.
- A exportação do painel usa arquivos temporários privados no volume de dados, removidos ao terminar. Não depende do limite de 16 MB de /tmp do Docker.
- Ao cadastrar um novo cliente OAuth, cadastros sem autorização ativa podem ser limpos após uma hora. Consentimentos e códigos ainda válidos são preservados.
- A fila diária é salva antes da consulta de metadados e retomada após reinício dentro da janela, sem iniciar uma segunda rotina no mesmo dia.
- Pesquisas no painel e no MCP reconhecem maiúsculas/minúsculas acentuadas, como QUÍMICA e química. Isso não remove acentos nem equivale a buscar quimica.

Validação automatizada: 73 testes, typecheck e build, com dados fictícios. Não há envio real nos testes.

## Correções após a auditoria de segurança (2026-11-28)

- Todas as variantes aceitas da rota de consentimento, incluindo `/consent/`, compartilham o limite de cinco tentativas por minuto. Host, Origin, cookie e CSRF continuam obrigatórios.
- A troca/renovação de tokens usa cota por cliente cadastrado, em vez do IP compartilhado do proxy: até 50 trocas bem-sucedidas em 15 minutos por cliente. Respostas de falha não consomem essa cota; cadastros OAuth inválidos também não consomem a cota de registro. O teto global de 600 requisições por minuto e os limites públicos de cadastro/consentimento continuam protegendo recursos. Isso não garante disponibilidade contra qualquer ataque de volume.
- Exclusões recebidas guardam somente os IDs da conversa/mensagem. Se o histórico trouxer depois aquele ID, o texto não é gravado novamente nem usado como referência de histórico. Os marcadores sobrevivem ao reinício e ao backup, inclusive quando a exclusão chegou antes da mensagem ou do cadastro da conversa. A regra depende dos eventos de exclusão recebidos; não identifica retroativamente exclusões desconhecidas pelo conector.
- A migração 6 é automática e preserva a sessão. Backups válidos com o esquema anterior 5 continuam aceitos e são migrados na abertura; novos backups usam o esquema 6. A validação de esquema, integridade, permissões e invalidação de aprovações/OAuth na importação continua aplicada.

As regressões usam HTTP local, buffer real Baileys com socket falso e bancos fictícios. Elas não comprovam a ordem de entrega do WhatsApp real, e os testes não enviam mensagens nem alteram políticas da conta real.

## Arquivos privados e publicação do repositório

O `.gitignore` exclui configuração `.env` (preservando `.env.example`), dependências/build, bancos SQLite e auxiliares, sessões, segredos, arquivos de senha, chaves, backups, pacotes temporários e artefatos locais. O `.dockerignore` usa uma lista explícita dos arquivos necessários à imagem. Dados reais e credenciais não devem ser adicionados com `git add -f`.

Antes de tornar o repositório público, confira também os arquivos já rastreados e o histórico: alterar `.gitignore` não remove conteúdo de commits anteriores. Na preparação da release 1.0.0, a checagem de padrões de segredos e caminhos privados não identificou credenciais reais ou bancos nos arquivos e blobs históricos examinados. A URL com usuário e senha fictícios em um teste verifica a rejeição de credenciais na origem. Essa checagem não é uma garantia exaustiva sobre qualquer conteúdo futuro.
