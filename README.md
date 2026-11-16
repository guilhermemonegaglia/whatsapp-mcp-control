# WhatsApp pessoal via MCP — 0.2

Conector local em TypeScript estrito, Baileys e SQLite. A IA cliente usa ferramentas para consultar mensagens e preparar textos. Não é um chatbot dentro do WhatsApp; não responde automaticamente e não precisa de API de modelo. Baileys é uma integração não oficial, sujeita a mudanças, desconexões e restrições de conta.

## Instalar e verificar

Ambiente verificado: Windows, PowerShell 5.1, Node 24.20.0 LTS, npm 11.19.0, Git 2.56.1. Use Node 24 >=24.20 e npm.cmd no PowerShell (npm.ps1 pode ser bloqueado pela política do sistema). Não exige instalação global.

```powershell
npm.cmd ci
npm.cmd run typecheck
npm.cmd run build
npm.cmd test
```

`build` gera dist; `test` usa exclusivamente dados fictícios e simulação de provedor. `npm.cmd run dev -- chats` executa o código TypeScript. Após atualizar, encerre os processos antigos e reinicie. O schema v4 migra automaticamente preservando banco e sessão; pare o serviço e faça backup privado da pasta de dados antes de atualizar.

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

Histórico é solicitado **por conversa autorizada**, sem importação automática de todos os grupos. A biblioteca precisa de uma mensagem conhecida como referência. Nesta versão, a referência inclui chave original e timestamp; mensagens armazenadas pela versão 0.1 não tinham a chave completa.

1. Reinicie listen após atualizar e mantenha a conversa autorizada.
2. Aguarde uma mensagem normal nessa conversa para registrar a referência. O conector não envia testes automaticamente.
3. Encerre com Ctrl+C e solicite até 100 mensagens anteriores:

```powershell
node dist/cli.js history 'ID-EXATO-DA-CONVERSA' 50
```

O comando conecta pela sessão salva, solicita histórico anterior à mensagem de referência mais antiga e espera até 60 segundos pela resposta (prazo total do processo 90s). Repita conscientemente para outro lote, quando necessário. A resposta chega de forma assíncrona; só são aceitos eventos ON_DEMAND correlacionados à solicitação, do mesmo ID e com política ainda autorizada. Outras conversas do payload não são importadas. Não solicita histórico FULL/RECENT global. Não marca como lida.

Estados: requested (aguardando), received_partial (lote encerrado, sem garantia de completude), timeout, failed ou interrupted. Não pressione Ctrl+C durante a espera: o comando encerra sozinho e mostra o resultado final. Cancelar/fechar o processo interrompe a consulta, libera novos pedidos e não representa resposta vazia do WhatsApp. Na inicialização exclusiva, pedidos de um processo anterior são encerrados como interrupted (ou timeout se o prazo já passou); respostas antigas não são vinculadas a pedidos novos. `node dist/cli.js history-status 'ID-DA-SOLICITACAO'` consulta estado persistido sem conectar; substitua pelo ID retornado em history_result.

received conta eventos correspondentes, não mensagens únicas; deduplicação impede duplicatas no banco. Mesmo com timeout, fragmentos anteriores podem ter sido recebidos. O WhatsApp/celular pode não fornecer mensagens antigas; histórico completo nunca é garantido. O telefone pode precisar estar conectado. HISTORY_ANCHOR_REQUIRED indica falta da referência. Não apague/repareie a sessão para tentar forçar histórico.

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

Banco SQLite/WAL com migrações v1/v2/v3/v4, consultas parametrizadas e credenciais serializadas por BufferJSON em transações. Não usa useMultiFileAuthState. O diretório é dedicado a uma conta. Não permita duas cópias do projeto abrirem a mesma sessão. owner.db separado mantém uma transação SQLite exclusiva durante todo o processo, cobrindo serviço, pareamento e CLI; aprovação exige parar o processo antes. O sistema libera o bloqueio após encerramento ou queda, sem apagar arquivos. Nunca remova/substitua owner.db enquanto houver uma instância ativa. Use disco/volume local com bloqueios SQLite confiáveis; não foi validado em NFS, volumes de rede ou containers. Na atualização, pare todas as versões antigas. Se existir owner.lock legado, a inicialização recusa com LEGACY_OWNER_LOCK: só remova esse arquivo antigo após verificar que nenhuma instância antiga está ativa. Não misture executáveis de versões antigas e novas no mesmo diretório de dados. Nunca apague banco/sessão como diagnóstico.

Banco/sessão não são criptografados pela aplicação. Diretório 0700 e banco 0600 quando POSIX; no Windows dependem das ACLs da pasta. Use pasta privada/disco protegido. Backup: pare o serviço e copie a pasta inteira para armazenamento privado. Credenciais, bancos reais, logs, QR e .env ficam fora do Git. Não use WA_DATA_DIR dentro de uma pasta versionada desprotegida.

Deduplicação por conversa/ID do provedor/remetente no banco exclusivo de uma conta. Atualizações textuais e exclusões recebidas são aplicadas; não garante espelhamento de eventos ausentes. last_sync_utc refere-se ao último evento observado nesta execução, não histórico completo. Cache autorizado pode ser consultado offline. Reconexão exponencial limitada a cinco tentativas consecutivas, até 30 segundos; logout não apaga a sessão.

Erros seguros: SESSION_REQUIRED (parear), OWNER_LOCKED (outra instância), LEGACY_OWNER_LOCK (migração de lock antigo), REQUEST_CONFLICT (chave reutilizada com conteúdo diferente), MODE_REQUIRED (WA_MODE), TERMINAL_REQUIRED (terminal interativo), INVALID_INPUT, FILE_PERMISSION, HISTORY_ANCHOR_REQUIRED, HISTORY_PENDING, CONNECTION_REQUIRED ou UNEXPECTED. Erros inesperados não imprimem stack/conteúdo privado. Verifique a política/validade para falhas de rascunho. Não confunda sucesso da função com entrega.

## Verificação e fontes

Build/typecheck e 22 testes passaram: políticas, candidatos, aliases, paginação, duplicatas, migração, credenciais, histórico filtrado/correlacionado, autorização adulterada/expirada/revogada, concorrência em duas conexões SQLite, recuperação unknown e transporte MCP stdio real com novas ferramentas. O teste de aprovação simula operador confiável; também verifica rejeição da CLI sem TTY. Envio e histórico novo foram testados somente com dados fictícios/mocks. O operador confirmou pareamento, metadados e captura de textos reais na versão de leitura. Histórico real validado em um lote de 50 eventos; envio pelo fluxo aprovado confirmado pelo operador; entrega não confirmada aqui. O novo modo auto_send foi validado somente em demo. Sem endpoint remoto, túnel, painel, mídia ou automações.

APIs conferidas nos tipos das versões instaladas; versões exatas no lockfile. Referências oficiais consultadas:

- [Node LTS](https://nodejs.org/en/about/previous-releases) e [SQLite Node 24](https://nodejs.org/docs/latest-v24.x/api/sqlite.html).
- [Introdução Baileys](https://github.com/WhiskeySockets/baileys.wiki-site/blob/main/docs/intro.md) e [auth oficial](https://github.com/WhiskeySockets/Baileys/blob/master/src/Utils/use-multi-file-auth-state.ts): pacote baileys 7.0.0-rc14 fixado, Node >=20. A documentação pode conter nomes antigos de pacote; prevalecem pacote e tipos instalados conferidos.
- [Histórico sob demanda](https://github.com/WhiskeySockets/docs/blob/main/advanced/history-sync.mdx) e [fetchMessageHistory](https://github.com/WhiskeySockets/Baileys/blob/master/src/Socket/messages-recv.ts): retorna ID de solicitação, não mensagens. Respostas via messaging-history.set e peerDataRequestSessionId.
- [Envio Baileys](https://github.com/WhiskeySockets/Baileys/blob/master/src/Socket/messages-send.ts), [eventos](https://github.com/WhiskeySockets/Baileys/blob/master/src/Types/Events.ts) e [tipos de mensagem](https://github.com/WhiskeySockets/Baileys/blob/master/src/Types/Message.ts).
- [SDK MCP oficial v1](https://ts.sdk.modelcontextprotocol.io/server), pacote @modelcontextprotocol/sdk 1.32.2, Zod para schemas. A API publicada v1 foi conferida em vez de presumir exemplos v2 da branch main.

Decisões, comandos e limitações por etapa estão em docs/PROGRESS.md. O repositório remoto não é atualizado automaticamente após alterações locais.

## Painel local e Docker

A implementação inicial do painel está disponível em `npm.cmd run panel`. Antes de iniciar, execute `npm.cmd run build` e `npm.cmd run panel:password` em um terminal interativo. Escolha uma senha própria com 16 a 256 caracteres, sem espaços no início/fim; confirme com a mesma senha. A entrada fica invisível. O arquivo privado padrão é `secrets/panel-password.txt` (fora do Git e do contexto Docker), configurável por WA_PANEL_PASSWORD_FILE. Nunca envie a senha à IA.

Depois execute `npm.cmd run panel` e abra http://127.0.0.1:8787. O modo padrão é demo; conta real exige WA_MODE=real. O painel autentica o operador, mostra estado e QR temporário, permite atualizar metadados, escolher modo por conversa e conferir/aprovar/revogar/enviar rascunhos. Aprovação e envio são ações separadas. Ações administrativas não são ferramentas MCP. Para usar painel e MCP stdio na mesma instância, configure WA_PANEL_ENABLED=true e execute serve pelo cliente MCP; não inicie panel separadamente contra o mesmo diretório.

Diagnóstico: PASSWORD_TOO_SHORT indica menos de 16 caracteres; PASSWORD_MISMATCH indica entradas diferentes; PASSWORD_EXISTS preserva arquivo existente; PANEL_PASSWORD_MISSING orienta criar senha ou conferir o caminho. Permissões de arquivo continuam sob responsabilidade do sistema operacional. Não apague sessão ou banco para corrigir senha. O arquivo é um segredo em texto e deve ser protegido; o processo usa derivação scrypt e comparação de tempo constante, cookies HttpOnly/SameSite, sessão de 8h, CSRF, Host/Origin, CSP e limites de corpo/tentativas. Esta etapa permite somente origem HTTP local; não publique diretamente na internet.

`Dockerfile` e `compose.yaml` foram preparados com usuário sem root, volume whatsapp_data, senha via Compose secret e porta publicada somente em 127.0.0.1. Após criar o arquivo de senha, o comando previsto é `docker compose up --build -d`. O volume do Docker é separado de ./data local: não migra automaticamente sua sessão existente. Não use down -v para reiniciar, pois remove o volume. Docker não está disponível nesta máquina; build, execução, permissões do volume e restauração em container ainda NÃO foram validados. Não há MCP remoto autenticado nesta etapa.

O painel usa tema escuro e navegação lateral retrátil. O botão acima das abas alterna entre nomes com ícones e somente ícones; a preferência fica salva neste navegador. No celular, o menu expandido fecha ao tocar fora, escolher uma aba ou pressionar Escape. O olho ao lado da senha permite mostrar/ocultar a entrada do login; ela inicia oculta. Para visualizar mudanças nos arquivos web em execução local, atualize a página (Ctrl+F5).
