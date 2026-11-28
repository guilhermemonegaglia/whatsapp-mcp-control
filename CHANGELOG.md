# Histórico de versões

## 1.0.0 — 2026-11-28

Primeira release do **Whatsapp MCP Control**, conector pessoal de WhatsApp para clientes MCP.

### Funcionalidades

- Pareamento por QR Code e sessão persistente, com proteção contra duas instâncias escritoras.
- MCP local por stdio e remoto por Streamable HTTP com OAuth, PKCE, proxy HTTPS e revogação de acessos.
- Painel escuro em português brasileiro ou inglês, permissões por conversa, aprovação de rascunhos e gestão de conexões.
- Consulta e pesquisa de conversas autorizadas, paginação e histórico parcial com meta de 200 textos por conversa.
- Rotina diária configurável, padrão 03:00 America/Sao_Paulo; consultas podem atualizar somente a conversa escolhida, com intervalo compartilhado de 30 minutos.
- Envio com aprovação individual ou autorização persistente explícita por conversa, com idempotência e tratamento conservador de resultado desconhecido.
- Backup e importação SQLite, migrações versionadas e implantação Docker com dados persistentes.

### Correções de segurança incluídas

- Limite de senha aplicado a todas as variantes aceitas da rota de consentimento.
- Cotas de troca/renovação de tokens por cliente cadastrado; chamadas inválidas não consomem a cota de sucesso nem a de registro.
- Marcadores persistentes impedem que IDs de mensagens cuja exclusão foi recebida sejam reinseridos por histórico posterior.
- Migração 6 preserva sessão e exclusões conhecidas; backups com esquema 5 continuam aceitos.
- Proteções adicionais para publicação do código no `.gitignore`.

### Validação e compatibilidade

- Base funcional validada em ambiente Docker isolado: **79 testes**, checagem de tipos e build passaram, com dados fictícios e sem envio real. O ajuste posterior da versão e da documentação foi conferido separadamente.
- Node.js `>=24.20 <25`; dependências fixadas no lockfile. Instruções de instalação, pareamento, permissões e Docker no [README](README.md).
- Baileys é uma integração não oficial. A cobertura de histórico é parcial e depende do WhatsApp; aceitação de envio não equivale a confirmação de entrega. Esta release não representa certificação de segurança nem garantia de ausência de falhas.
