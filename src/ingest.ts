import { normalizeMessageContent, type WAMessage } from 'baileys';
import { Service } from './service.js';
import {rememberHistoryAnchor} from './history-anchor.js';

// pushName identifica o participante em grupos, não a conversa.
export function ingestMessage(service: Service, message: WAMessage) {
 const key = message.key;
 if (!key.remoteJid || !key.id || key.remoteJid === 'status@broadcast' || key.remoteJid.endsWith('@newsletter')) return;
 service.store.chat(key.remoteJid);
 service.lastSync = new Date().toISOString();
 if (!service.store.allowed(key.remoteJid)) return service.store.hasAllowedCounterpart(key.remoteJid)?'blocked_linked_identity':'blocked_policy';
 if (service.store.isDeleted(key.remoteJid,key.id)) return 'deleted_message';
 rememberHistoryAnchor(service.store,message);
 const content = normalizeMessageContent(message.message);
 const text = content?.conversation ?? content?.extendedTextMessage?.text;
 if (text) {
  service.store.message(key.remoteJid, key.id, key.participant ?? String(!!key.fromMe), Number(message.messageTimestamp ?? 0) * 1000, text);
  service.store.db.prepare('UPDATE messages SET provider_key=? WHERE chat=? AND provider_id=? AND sender=?').run(JSON.stringify({remoteJid:key.remoteJid,id:key.id,fromMe:!!key.fromMe,participant:key.participant}),key.remoteJid,key.id,key.participant??String(!!key.fromMe));
  return 'text_stored';
 }
 return 'unsupported_content';
}
