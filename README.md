<img src="web/icon.png" alt="Whatsapp MCP Control icon" width="96">

# Whatsapp MCP Control

[<kbd>Português (Brasil)</kbd>](README.pt-BR.md)

Connect your WhatsApp account to ChatGPT or another MCP client. Use the web dashboard to link your phone, choose which chats the AI can read, and control when it can send text messages.

The Docker container acts as a **linked device** and runs both the dashboard and the MCP server. The AI acts when the client calls a tool. You don't need an AI API key.

[Version 1.0.0 and changelog (Portuguese)](CHANGELOG.md)

## Install with Docker Compose

You need Git to download the project and Docker with Compose to run it. The image includes Node.js and the application dependencies. [Install Docker Compose](https://docs.docker.com/compose/install/).

### 1. Download the project and create a password

```sh
git clone https://github.com/guilhermemonegaglia/whatsapp-mcp-control.git
cd whatsapp-mcp-control
mkdir secrets
```

In a text editor, save **only the dashboard password** in `secrets/panel-password.txt`, using UTF-8 without a BOM. Use 10 to 256 characters, including a lowercase letter, an uppercase letter, and a special character such as `!`, `@`, or `#`. Keep spaces out of the beginning and end. Keep the password, your `.env` file, and backups out of Git.

On Linux, protect the directory with `chmod 700 secrets` and the file with `chmod 600 secrets/panel-password.txt`. If a standard Docker Engine installation cannot read the file inside the container, grant read access to the image's `node` group (GID 1000) with `sudo chgrp 1000 secrets/panel-password.txt` and `chmod 640 secrets/panel-password.txt`. [How Compose mounts secrets](https://docs.docker.com/reference/compose-file/container-spec/#secrets).

### 2. Start the dashboard

```sh
docker compose up -d --build
docker compose ps
```

On the machine running Docker, open [http://127.0.0.1:8787/](http://127.0.0.1:8787/) and sign in with your password. By default, the dashboard starts in **demo mode** with sample data. If it opens in Portuguese, select **English** under **Configurações → Preferências → Idioma**. If Docker runs on another machine, see the [homelab access guide (Portuguese)](docs/HOMELAB.md).

### 3. Link your WhatsApp account

Create a `.env` file in the project directory with the line `WA_MODE=real`. If the file already exists, change only that setting. Apply the change:

```sh
docker compose up -d
```

1. Open **Connection → Connect WhatsApp** in the dashboard.
2. On your phone, open **WhatsApp → Linked devices → Link a device** and scan the QR code.
3. If the chat you want is missing, choose **Connection → Refresh contacts**.
4. Under **Chats**, set one chat to **Read only** to try it out.

## Choose what the AI can access

| Permission | What the AI can do |
| --- | --- |
| **Disabled** | No access to the chat. This is the default. |
| **Read only** | Read and search messages. |
| **Drafts** | Prepare a message for you to review and approve under **Drafts**. Sending is a separate action. |
| **Direct sending** | Send messages in the chat using the permission you already granted in the dashboard. |

Use **Chats → Apply permission to all** to change permissions in bulk. Separate options let you include groups and apply the rule to new chats. The AI can use only the permissions you grant.

### How message history syncs

The daily sync runs at **3:00 a.m. Brasília time** by default. You can change it under **Settings → Preferences**. Outside the scheduled sync, listing chats uses the local database. The first page of a read or search for a specific chat can request more history for that chat, with at least 30 minutes between requests.

The connector aims to load **200 recent text messages per authorized chat**. The amount available depends on WhatsApp. To try loading messages from before you linked the account, choose **Connection → Sync latest 200**. This creates a backup and prompts you to scan a new QR code with the same account.

## Connect to ChatGPT

The same container serves remote MCP on a separate port. Keep the dashboard private and use an HTTPS proxy such as Cloudflare Tunnel to forward the MCP subdomain to `http://127.0.0.1:8791` on the Docker host. Preserve the public `Host` header and forward all paths on the subdomain so discovery and OAuth can work.

Add these settings to `.env` and replace the example domain with your own:

```dotenv
WA_MCP_HTTP_ENABLED=true
WA_MCP_PUBLIC_ORIGIN=https://whatsapp.example.com
WA_MCP_BEHIND_TLS_PROXY=true
```

1. With the proxy configured, run `docker compose up -d`.
2. Under **MCP clients**, check the server URL. In this example, it is `https://whatsapp.example.com/mcp`.
3. In ChatGPT on the web, add the URL as a custom MCP server with **OAuth**. Install the integration and complete authorization on the Whatsapp MCP Control page using your dashboard password. Availability depends on your ChatGPT account and settings. [Official setup guide](https://developers.openai.com/api/docs/guides/custom-mcp-server).
4. Select the integration in a ChatGPT conversation and ask “Check the status of my WhatsApp connection.” Then try “List the WhatsApp chats I can read.”

You can revoke access under **MCP clients → Authorized connections**. The default callback is `https://chatgpt.com/connector_platform_oauth_redirect`. If your client uses a different callback, set `WA_MCP_REDIRECT_URIS` to a JSON list of exact URLs in the service environment in `compose.yaml`. [MCP authentication in ChatGPT](https://developers.openai.com/plugins/build/auth).

## Back up and maintain your data

The `whatsapp_data` Docker volume stores the SQLite database, WhatsApp session, and chat permissions. It persists across container restarts and recreation. Use one instance per account and keep the volume. **Avoid `docker compose down -v`**, which deletes it.

- **Backup.** Open **Maintenance → Export backup**. Keep the `.db` file in a private location because it contains messages and account credentials.
- **Restore.** Open **Maintenance → Import backup**, review the details, and confirm. Run `docker compose restart whatsapp`. Importing replaces the database for the current mode, including the account and permissions. Authorize your MCP client again after restoring. WhatsApp may also ask you to link the account again.
- **Update.** Export a backup first. In the cloned project directory, run `git pull --ff-only` and `docker compose up -d --build`.

## Troubleshooting

- **Dashboard is unavailable.** Run `docker compose ps` and `docker compose logs --tail=50 whatsapp`. Check whether the password file exists and the container can read it. The default address is accessible on the Docker host or through an SSH tunnel. [LAN and SSH access (Portuguese)](docs/HOMELAB.md).
- **Chats or messages are missing.** Check that the dashboard is in real mode, WhatsApp is connected, and the chat has read access. Local history may be incomplete.
- **A send has an unknown outcome.** Check WhatsApp before trying again. If the response to `send_message` was lost, repeat the same request with the same `request_id` to retrieve the recorded result. A new key means a new send.

The project uses Baileys, an unofficial WhatsApp integration that may be affected by changes, disconnections, and account restrictions. The connector supports text messages. Reading history does not mark messages as read. A submitted message can still be awaiting delivery confirmation.

For a home server installation, see [Docker on a homelab (Portuguese)](docs/HOMELAB.md).
