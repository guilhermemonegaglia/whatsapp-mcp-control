import {proto,type BaileysEventMap} from 'baileys';
import type {Service} from './service.js';
import {ingestMessage} from './ingest.js';
const syncTypes=proto.HistorySync.HistorySyncType;
export function receiveHistorySync(service:Service,event:BaileysEventMap['messaging-history.set']){
 if(event.syncType===syncTypes.ON_DEMAND){service.history.receive(event.peerDataRequestSessionId??undefined,event.messages,event.isLatest===true||event.progress===100);return;}
 if(![syncTypes.INITIAL_BOOTSTRAP,syncTypes.RECENT,syncTypes.FULL,syncTypes.PUSH_NAME].includes(event.syncType!))return;
 for(const chat of event.chats)if(chat.id)service.store.chat(chat.id,chat.name);
 for(const contact of event.contacts)service.store.chat(contact.id,contact.name??contact.notify);
 let stored=0;for(const message of event.messages)if(ingestMessage(service,message)==='text_stored')stored++;
 service.store.db.prepare('INSERT INTO metadata VALUES(?,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value').run('history_sync',JSON.stringify({last_event:new Date().toISOString(),phase:event.progress===100?'received_partial':'receiving',complete:false}));
 service.store.audit('server','history_sync_received',stored?'authorized_text':'no_authorized_text');
}
