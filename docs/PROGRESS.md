# Progresso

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
