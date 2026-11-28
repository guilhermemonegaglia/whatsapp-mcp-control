<img src="web/icon.png" alt="Ícone do Whatsapp MCP Control" width="96">

# Whatsapp MCP Control

[<kbd>English</kbd>](README.md)

Conecte seu WhatsApp ao ChatGPT ou a outro cliente MCP. Você usa o painel web para vincular o celular, escolher quais conversas a IA pode consultar e controlar o envio de mensagens de texto.

O container funciona como um **dispositivo vinculado** ao seu WhatsApp. Ele reúne o painel e o servidor MCP. A IA atua quando o cliente chama uma ferramenta. O serviço dispensa uma chave de API de IA.

[Versão 1.0.0 e histórico de mudanças](CHANGELOG.md)

## Instalação com Docker Compose

Você precisa de Git para baixar o projeto e Docker com Compose para executar o serviço. A imagem já inclui o Node.js e as dependências da aplicação. [Instalação do Docker Compose](https://docs.docker.com/compose/install/).

### 1. Baixe o projeto e crie a senha

```sh
git clone https://github.com/guilhermemonegaglia/whatsapp-mcp-control.git
cd whatsapp-mcp-control
mkdir secrets
```

Em um editor de texto, salve **somente a senha do painel** em `secrets/panel-password.txt`, em UTF-8 sem BOM. Use de 10 a 256 caracteres, com pelo menos uma letra minúscula, uma maiúscula e um caractere especial, como `!`, `@` ou `#`. Evite espaços no início ou no fim. Mantenha a senha, o arquivo `.env` e os backups fora do Git.

No Linux, proteja a pasta de senhas com `chmod 700 secrets` e o arquivo com `chmod 600 secrets/panel-password.txt`. Se o Docker Engine padrão não conseguir ler o arquivo dentro do container, dê acesso de leitura ao grupo do usuário `node` da imagem, de GID 1000, com `sudo chgrp 1000 secrets/panel-password.txt` e `chmod 640 secrets/panel-password.txt`. [Como o Compose monta arquivos de segredo](https://docs.docker.com/reference/compose-file/container-spec/#secrets).

### 2. Suba o painel

```sh
docker compose up -d --build
docker compose ps
```

Na máquina que roda o Docker, abra [http://127.0.0.1:8787/](http://127.0.0.1:8787/) e entre com a senha que você criou. A primeira execução abre o **modo demonstração**, com dados fictícios. Se o Docker estiver em outro computador, veja [como acessar o painel no homelab](docs/HOMELAB.md).

### 3. Vincule seu WhatsApp

Na pasta do projeto, crie um arquivo chamado `.env` com a linha `WA_MODE=real`. Se o arquivo já existir, altere apenas essa configuração. Aplique com:

```sh
docker compose up -d
```

1. Abra **Conexão → Conectar WhatsApp** no painel.
2. No celular, abra **WhatsApp → Dispositivos conectados → Conectar dispositivo** e escaneie o QR Code.
3. Se a conversa que você quer ainda não aparecer no painel, use **Conexão → Atualizar contatos**.
4. Na aba **Conversas**, escolha **Somente leitura** para testar com uma conversa.

## Escolha o acesso da IA

| Permissão | O que a IA pode fazer |
| --- | --- |
| **Desativada** | Nenhum acesso à conversa. É o padrão. |
| **Somente leitura** | Ler e pesquisar mensagens. |
| **Rascunhos** | Preparar um texto. Você confere o destinatário e aprova na aba **Rascunhos**. O envio é uma ação separada. |
| **Envio direto** | Enviar texto na conversa com a autorização que você já concedeu no painel. |

**Conversas → Aplicar permissão para todas** permite mudar o acesso em lote. O painel tem opções separadas para incluir grupos e estender a regra às novas conversas. A IA só usa as permissões que você configurar.

### Como o histórico chega

A sincronização diária ocorre às **03:00**, por padrão no horário de Brasília. Você pode ajustar o horário em **Configurações → Preferências**. Fora dessa rotina, listar conversas usa o banco local. A primeira leitura ou busca em uma conversa específica pode pedir mais histórico só daquela conversa, respeitando o intervalo de 30 minutos entre pedidos.

O conector tem como meta carregar **200 textos recentes por conversa autorizada**. A quantidade disponível depende do WhatsApp. Se precisar tentar carregar mensagens anteriores ao vínculo, use **Conexão → Sincronizar últimas 200**. Esse fluxo cria um backup e pede um novo QR Code da mesma conta.

## Use no ChatGPT

O mesmo container oferece o MCP remoto em uma porta separada. Mantenha o painel privado e use um proxy HTTPS, como um Cloudflare Tunnel, para encaminhar o subdomínio do MCP para `http://127.0.0.1:8791` no host Docker. Preserve o cabeçalho `Host` público e encaminhe todos os caminhos desse subdomínio para incluir a descoberta e a autorização OAuth.

Acrescente ao `.env` e troque o domínio pelo seu:

```dotenv
WA_MCP_HTTP_ENABLED=true
WA_MCP_PUBLIC_ORIGIN=https://whatsapp.example.com
WA_MCP_BEHIND_TLS_PROXY=true
```

1. Com o proxy configurado, aplique a mudança com `docker compose up -d`.
2. Em **Clientes MCP**, confira a URL do servidor. Neste exemplo, ela é `https://whatsapp.example.com/mcp`.
3. No ChatGPT pelo navegador, adicione a URL como servidor MCP personalizado com autenticação **OAuth**. Instale a integração criada e conclua a autorização na página do Whatsapp MCP Control usando a senha do painel. A disponibilidade depende da sua conta e das configurações do ChatGPT. [Guia oficial de configuração](https://developers.openai.com/api/docs/guides/custom-mcp-server).
4. Selecione a integração em uma conversa com o ChatGPT e peça “Consulte o estado da conexão do meu WhatsApp”. Depois, teste com “Liste as conversas que posso consultar”.

Você pode revogar o acesso em **Clientes MCP → Conexões autorizadas**. O callback padrão é `https://chatgpt.com/connector_platform_oauth_redirect`. Se o cliente indicar outro, passe a lista JSON com as URLs exatas em `WA_MCP_REDIRECT_URIS` no ambiente do serviço em `compose.yaml`. [Autenticação MCP no ChatGPT](https://developers.openai.com/plugins/build/auth).

## Mantenha seus dados

O volume Docker `whatsapp_data` guarda o banco SQLite, a sessão do WhatsApp e as permissões. Esses dados sobrevivem ao reinício e à recriação do container. Use uma instância por conta e preserve o volume. **Evite `docker compose down -v`**, que apaga o volume.

- **Backup:** abra **Manutenção → Exportar backup**. Guarde o arquivo `.db` em local privado, porque ele contém mensagens e credenciais da conta.
- **Importação:** abra **Manutenção → Importar backup**, revise e confirme. Reinicie com `docker compose restart whatsapp`. A importação substitui o banco do modo em uso, incluindo conta e permissões. Ao restaurar, autorize novamente o cliente MCP. O WhatsApp também pode pedir novo pareamento.
- **Atualização:** exporte um backup antes. Na pasta do projeto clonado, rode `git pull --ff-only` e `docker compose up -d --build`.

## Se algo não funcionar

- **Painel indisponível:** execute `docker compose ps` e `docker compose logs --tail=50 whatsapp`. Confira se o arquivo de senha existe e se o container tem permissão para lê-lo. O endereço padrão só abre na máquina que roda o Docker, salvo quando acessado por um túnel SSH. [Acesso pela rede local ou por túnel](docs/HOMELAB.md).
- **Conversas ou mensagens ausentes:** confira se o painel está no modo real, se o WhatsApp está conectado e se a conversa tem acesso de leitura. O histórico local pode estar incompleto.
- **Resultado do envio desconhecido:** confira no WhatsApp antes de tentar de novo. Se a ferramenta `send_message` perdeu a resposta, repetir a mesma solicitação com o mesmo `request_id` recupera o resultado registrado. Uma chave nova representa outro envio.

O projeto usa Baileys, uma integração não oficial que pode sofrer mudanças, desconexões e restrições de conta. O suporte é a mensagens de texto. Consultar o histórico não marca mensagens como lidas, e um envio submetido ainda pode estar sem confirmação de entrega.

Para instalar em um servidor doméstico, veja [Docker no homelab](docs/HOMELAB.md).
