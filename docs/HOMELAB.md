# Homelab Linux com Docker

Implantação de demonstração validada em ZimaOS v1.8.0, Linux x86_64, Docker Engine 27.5.1 e Compose 2.32.4. Não é necessário Docker Desktop ou WSL no computador Windows para usar esse servidor.

## Organização

- Projeto dedicado: `/DATA/AppData/whatsapp-mcp-control`.
- Projeto Compose: `whatsapp-mcp-control`.
- Volume de dados: `whatsapp-mcp-control_whatsapp_data`.
- Senha do painel: `secrets/panel-password.txt`, fora da imagem e do Git.
- Modo atual: `real`, aguardando pareamento pelo operador. O banco de demonstração foi preservado separadamente no volume.
- Porta escolhida nesta implantação: `8790`, agora publicada no IPv4 privado configurado para o servidor. O Compose continua com loopback como padrão para novas instalações.

O código foi transferido por arquivo gerado com `git archive`, contendo somente os arquivos versionados. Não foram copiados banco local, credenciais WhatsApp, arquivo de senha local ou tokens do GitHub. Nenhum serviço existente do homelab precisou ser parado.

## Configuração e operação

O `.env` do projeto remoto define:

```dotenv
WA_MODE=demo
WA_PANEL_BIND_PORT=8790
```

A senha inicial foi gerada aleatoriamente no servidor e salva no arquivo privado. Ela atende à política de 10–256 caracteres com minúscula, maiúscula e especial. Consulte-a diretamente no seu terminal SSH, sem colar o resultado no chat. O arquivo tem proprietário do operador e grupo compatível com o usuário do container, com leitura restrita. A pasta de segredos é privada. Não use a senha SSH como senha do painel.

No ZimaOS observado, a pasta de configuração padrão do Docker para root é somente leitura. Por isso os comandos deste projeto usam uma pasta `.docker` própria, sem modificar a configuração do sistema ou adicionar o operador ao grupo Docker:

```sh
cd /DATA/AppData/whatsapp-mcp-control
sudo env DOCKER_CONFIG=/DATA/AppData/whatsapp-mcp-control/.docker docker compose -p whatsapp-mcp-control ps
```

No mesmo comando, substitua `ps` por `up -d`, `stop` ou `restart whatsapp` conforme necessário. Para recriar preservando o volume, use `up -d --force-recreate`. Não use `down -v`: remove o volume de dados. A configuração usa `restart: unless-stopped`, usuário `node`, raiz somente leitura e capacidades removidas. O secret do Compose é um arquivo montado, sem criptografia pela aplicação.

## Acesso direto pela rede local

A implantação atual permite abrir diretamente `http://IP_PRIVADO_DO_SERVIDOR:8790/`. A senha do painel foi preservada. Exemplo de configuração para um servidor com IP privado fictício:

```dotenv
WA_MODE=demo
WA_PANEL_BIND_PORT=8790
WA_PANEL_BIND_IP=192.168.1.10
WA_PANEL_ORIGIN=http://192.168.1.10:8790
WA_PANEL_ALLOW_LAN=true
```

Use o IP privado real do servidor nos dois campos. O painel aceita um único Host e Origin exatos, sem wildcard e sem liberar outros sites. A opção LAN aceita somente IPv4 privado, com habilitação explícita. O healthcheck conecta pelo loopback interno e envia o Host configurado via node:http. HTTP deve ser usado somente em rede confiável: não oferece criptografia. Não foi configurado encaminhamento no roteador, HTTPS ou MCP remoto. O modo real está habilitado, aguardando pareamento pelo operador; o banco/sessão do Windows não foi importado.

Para voltar ao túnel, configure WA_PANEL_BIND_IP=127.0.0.1, WA_PANEL_ORIGIN=http://127.0.0.1:8790 e WA_PANEL_ALLOW_LAN=false, recrie o container e use ssh -N -L 127.0.0.1:8790:127.0.0.1:8790 USUARIO@SERVIDOR. O túnel anterior foi encerrado depois da validação do acesso direto.

## O que foi verificado

- Build real da imagem e início do painel, com estado `healthy`.
- Login com secret gerado no servidor, sem imprimir seu conteúdo.
- Configuração fictícia preservada depois de reiniciar e de recriar o container.
- Segunda instância usando o volume recusada com `OWNER_LOCKED`.
- Diagnóstico do SQLite, exportação, upload/validação, confirmação de importação e cancelamento em modo demo. A importação preparada foi cancelada antes de substituir o banco.
- Preferências padrão restauradas depois da verificação.
- HTTP 200 e título do painel pelo túnel no computador Windows.

Não verificados: sessão WhatsApp real em Docker, perda de energia, reinício físico do homelab, restauração efetiva do backup por reinício em container e transporte MCP HTTP. Nenhuma mensagem real foi enviada.

## Atalho no painel ZimaOS

Pelo botão + → Add external link, foi criado Whatsapp MCP Control, apontando para o IP privado do servidor na porta 8790. O ícone próprio é servido em /icon.svg. O atalho foi confirmado após recarregar o dashboard e seu clique abriu o login do app. É um link de acesso: não importa outro stack nem transfere o gerenciamento do container para a loja do ZimaOS. Isso mantém uma única instância usando o volume existente. Para recriar o atalho, informe o título, a URL do painel e essa mesma URL acrescida de /icon.svg como Icon URL.

Referência de publicação em interface específica: [Docker — Publishing ports](https://docs.docker.com/get-started/docker-concepts/running-containers/publishing-ports/).

## Atualização: MCP remoto com OAuth

O transporte Streamable HTTP foi implementado e validado posteriormente aos testes iniciais acima. O serviço existente oferece o painel na porta privada configurada e o MCP em outra porta, publicada somente em 127.0.0.1 do host. O cloudflared existente, em rede host, encaminha um novo subdomínio HTTPS para esse listener MCP. As rotas anteriores não foram modificadas. Não encaminhe o domínio público para a porta do painel.

Configure WA_MCP_HTTP_ENABLED=true, WA_MCP_BIND_PORT=8791, WA_MCP_PUBLIC_ORIGIN com a origem HTTPS exata e WA_MCP_BEHIND_TLS_PROXY=true. O endpoint é essa origem acrescida de /mcp. O registro no ChatGPT usa OAuth, com login do operador e consentimento na página própria. Confira a URL e revogue autorizações em Clientes MCP no painel privado. Veja o README para callbacks e opções detalhadas.

O volume existente também persiste remote/oauth.db, privado e separado do backup da conta. Reinício mantém autorizações; restauração da conta, mudança de modo/senha/origem as invalidam. Preservar backup da conta e imagem anterior antes de atualizar continua necessário. Não iniciar outra instância escritora para o transporte HTTP.

Validação observada: build/recriação, container healthy, nova porta somente em loopback, HTTPS público com discovery, OAuth com PKCE e consentimento, descoberta MCP pelo SDK e chamada connection_status no serviço real. Cliente temporário revogado ao terminar e token anterior recusado. Não foram lidas conversas nem enviadas mensagens na verificação externa. Uso efetivo dentro do ChatGPT depende da conexão na conta do operador; o teste externo não representa essa validação final.
