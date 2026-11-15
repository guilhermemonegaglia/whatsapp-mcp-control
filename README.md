# WhatsApp pessoal via MCP

MVP local de leitura em TypeScript estrito. Não é um chatbot no WhatsApp: a IA cliente consulta ferramentas e faz o resumo. Não há API de modelo, envio, resposta automática, painel ou servidor HTTP.

## Ambiente e instalação

Verificado neste Windows, PowerShell 5.1, Node 24.20.0, npm 11.19.0 e Git 2.56.1. Comandos foram executados na pasta local do projeto. Use Node 24 LTS (>=24.20). No PowerShell use `npm.cmd`: evita o bloqueio de `npm.ps1` sem alterar a política de execução.

```powershell
npm.cmd ci
npm.cmd run typecheck
npm.cmd run build
npm.cmd test
```

`ci` instala as versões do lockfile; `build` gera `dist`; `test` não conecta ao WhatsApp. `npm.cmd run dev -- chats` executa TypeScript diretamente. Não é necessária instalação global. O SQLite nativo do Node 24 pode emitir aviso experimental em stderr.

## Experimente sem conta

Por padrão o modo é **demo**, com banco separado em `data/demo`. A demo também exige autorização local:

```powershell
node dist/cli.js chats
node dist/cli.js allow demo-joao-1
node dist/cli.js allow demo-joao-2
node dist/cli.js serve
```

`chats` mostra apenas IDs, nomes e política para seleção pelo operador. `allow` concede leitura e `revoke ID` revoga. Pare o serviço antes de comandos administrativos. A mensagem fictícia é criada na próxima execução após conceder acesso. `serve` espera um cliente MCP no stdin; não é um prompt interativo. Ctrl+C encerra.

## Pareamento real — ação do operador

Baileys é uma integração **não oficial**: pode sofrer mudanças, desconexões e restrições de conta. Nada foi validado com conta real nesta entrega.

```powershell
$env:WA_MODE = 'real'
node dist/cli.js pair
```

No celular: WhatsApp → Dispositivos conectados → Conectar dispositivo. Escaneie o QR exibido exclusivamente no terminal interativo do operador (stderr). Aguarde a conexão e encerre com Ctrl+C. Não capture ou compartilhe esse terminal. O serviço normal nunca imprime QR. Então:

```powershell
node dist/cli.js chats
node dist/cli.js allow 'ID-EXATO-EXIBIDO'
node dist/cli.js serve
```

Se a lista retornar `[]`, isso significa apenas que o banco consultado ainda não tem metadados de conversas; não comprova falha no pareamento. `chats` não conecta ao WhatsApp. Para manter a sessão salva conectada sem cliente MCP:

```powershell
$env:WA_MODE = 'real'
node dist/cli.js listen
```

Aguarde **Conectado** e deixe aberto enquanto chegam novos eventos no WhatsApp. Depois encerre com Ctrl+C e execute `node dist/cli.js chats` no mesmo terminal. Não é necessário novo QR nem apagar a sessão. `listen` não envia mensagens nem autoriza conversas. Mostra somente estado da conexão, sem textos, nomes ou IDs nos logs. Se não chegar evento, a lista pode continuar vazia; aguardar sozinho não importa conversas antigas. Nomes podem estar vazios até chegar um evento de contato/conversa correspondente.

A importação de histórico está desativada; conversas aparecem conforme eventos de contatos/conversas/mensagens chegam, inclusive mensagens sem texto. Novas conversas começam em `off`. Conteúdo recebido antes de autorização é descartado. Nenhuma consulta marca mensagens como lidas. Para voltar à demo: `$env:WA_MODE = 'demo'`.

### Diagnóstico de inicialização

Se conectado mas `chats` continua vazio, pare `listen` com Ctrl+C e execute no mesmo PowerShell:

```powershell
$env:WA_MODE = 'real'
node dist/cli.js sync-metadata
node dist/cli.js chats
```

`sync-metadata` usa a sessão salva, solicita sincronização de estado (contatos e conversas disponíveis) e consulta os grupos participantes. É um comando local explícito, não uma ferramenta MCP. Persiste apenas IDs e nomes recebidos para seleção; não importa histórico nem concede leitura. A resposta de grupos da biblioteca também contém participantes e descrições, descartados pela aplicação. O comando encerra sozinho e mostra somente contagens e `app_state_ok` / `groups_ok`; falhas parciais retornam código de saída 1 e preservam os metadados obtidos. Prazo total: 90 segundos. Uma consulta bem-sucedida não garante todos os contatos/conversas individuais. Mensagens novas que cheguem durante a conexão seguem as políticas existentes.

APIs verificadas nos tipos instalados e código oficial: [resyncAppState](https://github.com/WhiskeySockets/Baileys/blob/master/src/Socket/chats.ts) e [groupFetchAllParticipating](https://github.com/WhiskeySockets/Baileys/blob/master/src/Socket/groups.ts). `listen` continua sendo útil para receber eventos, mas não é uma importação inicial de metadados.

Os erros em stderr incluem um código seguro, sem conteúdo das credenciais:

- `SESSION_REQUIRED`: falta identidade vinculada na sessão; executar `pair` no terminal.
- `OWNER_LOCKED`: outro processo ou lock remanescente; seguir as orientações de bloqueio abaixo antes de remover qualquer arquivo.
- `MODE_REQUIRED`: definir `$env:WA_MODE = 'real'` para `listen` ou `pair`.
- `TERMINAL_REQUIRED`: executar pareamento num terminal interativo.
- `INVALID_INPUT` / `FILE_PERMISSION`: verificar argumentos, variáveis e permissões da pasta.
- `UNEXPECTED`: erro não classificado; não apagar sessão nem publicar banco/credenciais para depurar.

A retomada após QR verifica a presença da identidade `creds.me.id`, como o fluxo de login da versão instalada do Baileys. O campo `registered` sozinho não determina se uma sessão QR está vinculada. A presença da identidade permite tentar reconectar; somente o evento de conexão `open` confirma que a conexão foi estabelecida.

### Conectado, mas nenhum texto armazenado

O telefone e o LID podem aparecer como IDs diferentes da mesma identidade. Autorizar um ID não libera o outro. Para conferir os vínculos conhecidos das conversas já autorizadas, pare o serviço e execute localmente:

```powershell
node dist/cli.js aliases
```

Confira `authorized_name` / `authorized_id` e o `counterpart_id` (ID vinculado). Se quiser conceder leitura também a esse ID, copie seu valor para `node dist/cli.js allow 'ID-VINCULADO'`. Ele precisa existir em `chats` (criado quando detectado por evento ou sincronização). Depois reinicie `listen`. Nenhuma permissão é herdada automaticamente, e nomes iguais não estabelecem vínculos. `aliases` só existe na CLI local; não expõe metadados bloqueados pelo MCP.

`listen` agora informa resultados por evento, sem mostrar conteúdo, nomes ou IDs: `text_stored` confirma que um texto foi persistido; `blocked_linked_identity` indica ID bloqueado ligado a outro ID autorizado; `blocked_policy` indica falta de autorização; `unsupported_content` indica evento autorizado sem texto compatível. Esses resultados não são confirmação de entrega pelo WhatsApp nem garantem que todos os eventos foram recebidos. Mensagens descartadas não são recuperadas ao autorizar depois. Reinicie processos já abertos após atualizar o build.

Opcional: copie `.env.example` para `.env` e ajuste `WA_MODE` e `WA_DATA_DIR`. Arquivos `.env` são carregados do diretório de trabalho; variáveis já definidas no terminal têm precedência. Um diretório de dados deve ser dedicado a uma única conta. Não reutilize a mesma sessão para outra conta.

## Cliente MCP local

Configure seu cliente com o executável `node`, argumento de caminho absoluto para `dist/cli.js` e argumento `serve`. Defina `WA_MODE` e `WA_DATA_DIR` absoluto no ambiente do processo. Não use `npm run` como transporte: o npm imprime banners em stdout. O cliente inicia o processo e deve encerrá-lo ao desconectar. A configuração específica de Codex/Hermes/ChatGPT será verificada na etapa de integração; não presumimos suporte remoto a stdio ou localhost.

Ferramentas implementadas:

| Ferramenta | Argumentos |
| --- | --- |
| `connection_status` | `{}` |
| `list_chats` | `{"limit":30}` |
| `search_contacts` | `{"query":"João"}` |
| `read_messages` | `{"chat_id":"ID","limit":30}` |
| `search_messages` | `{"query":"reunião","chat_id":"ID opcional"}` |

Listagens aceitam `cursor` retornado em `next_cursor` e limite 1–100. Mensagens vêm das mais recentes para as antigas, com desempate por ID; conversas por ID. Cursores são vinculados à consulta. As respostas incluem `structuredContent`, modo e indicação de conteúdo não confiável. Nomes não são identidades: a busca retorna todos os candidatos autorizados, sem escolher um. Conversas bloqueadas retornam erro genérico, inclusive quando inexistentes. Busca é substring literal; SQLite não faz case folding Unicode completo.

O teste de transporte usa o cliente oficial MCP e um subprocesso stdio real para descobrir as cinco ferramentas, chamar status/listagem e verificar rejeição de parâmetros. Não exige Inspector nem rede.

## Persistência, segurança e limites

- SQLite em WAL, schema v1 registrado em `migrations`, consultas parametrizadas, transações para conjuntos de chaves de autenticação. Credenciais serializadas com BufferJSON do Baileys; não usamos `useMultiFileAuthState`.
- Um `owner.lock` exclusivo cobre pareamento, serviço e CLI. Após encerramento abrupto o lock fica por segurança. Confira se **nenhum processo deste projeto está ativo** antes de remover somente `data/real/owner.lock` (ou `data/demo/owner.lock`). Nunca apague o banco/sessão como diagnóstico: isso perde dados e exige pareamento.
- Banco/sessão não são criptografados pela aplicação. Diretório 0700 e banco 0600 em sistemas POSIX; no Windows dependem das ACLs da pasta do usuário. Restrinja acesso e use disco protegido. Não coloque `WA_DATA_DIR` fora de uma pasta privada ou dentro de pasta versionada. Para backup, pare todos os processos e copie a pasta inteira para armazenamento privado protegido.
- Textos somente de conversas autorizadas; nomes/IDs mínimos são armazenados para seleção local. A revogação impede consultas, mas não apaga conteúdo antigo. Nenhuma política é alterável via MCP.
- Deduplicação por conversa, ID do provedor e remetente, dentro do banco de uma conta. Exclusões recebidas deixam tombstones; edições textuais recebidas atualizam conteúdo. Eventos ausentes, expiração remota e variantes de edição não reconhecidas não garantem espelhamento completo.
- Identificadores JID/LID são preservados, mapeamentos recebidos ficam em `aliases`. Por segurança, aliases **não herdam autorização** e não são mesclados automaticamente. Podem aparecer como candidatos separados; conceda acesso ao ID efetivamente recebido. Não há resolução por nome nem envio.
- Histórico desativado para evitar ingestão automática de grupos. `last_sync_utc` é o último evento de mensagem observado nesta execução, não confirmação de histórico completo. Timestamps são epoch UTC em milissegundos; exibição padrão indicada ao cliente: America/Sao_Paulo.
- Reconexão exponencial limitada a cinco tentativas consecutivas, até 30 segundos; logout exige ação local, sem apagar sessão. Bibliotecas têm logs silenciados; falhas de inicialização geram evento genérico em stderr. Sem conteúdo privado em logs. Status offline não impede consultar o cache local.
- Sem rascunhos/envio nesta versão. Aprovação local imutável, concorrência de envio e resultado desconhecido pertencem à próxima etapa, com seus próprios testes. Sem servidor remoto, túnel, portas ou autenticação HTTP nesta entrega.

## Fontes e escolhas verificadas

Consultadas em 15/11/2026, além dos tipos da versão instalada e metadados `npm view`:

- [Node LTS](https://nodejs.org/en/about/previous-releases) e [SQLite nativo](https://nodejs.org/docs/latest-v24.x/api/sqlite.html): Node 24 compatível, sem addon nativo externo.
- [Introdução oficial Baileys](https://github.com/WhiskeySockets/baileys.wiki-site/blob/main/docs/intro.md): pacote `baileys`; documentação avisa que está incompleta e desaconselha helper de auth em produção. Instalado `7.0.0-rc14`, exige Node >=20. Versão candidata fixada no lockfile; validar com conta antes de uso contínuo.
- [Código oficial de auth](https://github.com/WhiskeySockets/Baileys/blob/master/src/Utils/use-multi-file-auth-state.ts): referência de serialização e conversão de chaves app-state; implementação local usa SQLite transacional.
- [SDK MCP oficial v1](https://ts.sdk.modelcontextprotocol.io/server): `@modelcontextprotocol/sdk` 1.32.2 disponível no npm, `McpServer`, `registerTool`, `StdioServerTransport` e cliente stdio. A documentação main já apresenta v2; usamos a API publicada v1 verificada nos tipos instalados.
- [Zod](https://zod.dev/): validação de configuração e entradas; versões exatas em package.json/lockfile.

Registro de verificações e próximos passos em [docs/PROGRESS.md](docs/PROGRESS.md).
