import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {proto,type WAMessage} from 'baileys';
import {Store} from '../src/store.js';
import {Service} from '../src/service.js';
import {ingestMessage} from '../src/ingest.js';
import {receiveHistorySync} from '../src/history-sync.js';
const message=(chat:string,id:string,time=1000):WAMessage=>({key:{remoteJid:chat,id,fromMe:false},messageTimestamp:time,message:{conversation:'Texto fictício'}});
function setup(path=':memory:'){const store=new Store(path);store.chat('allowed');store.policy('allowed','read_only');return new Service(store,'real');}
function releaseCooldown(api:Service){api.store.db.prepare("UPDATE metadata SET value=json_set(value,'$.last',0) WHERE id='history_auto_window'").run();}
test('histórico inicial, recente e completo persistem somente textos autorizados e deduplicam',()=>{
 const api=setup();try{
  for(const syncType of [proto.HistorySync.HistorySyncType.INITIAL_BOOTSTRAP,proto.HistorySync.HistorySyncType.RECENT,proto.HistorySync.HistorySyncType.FULL])receiveHistorySync(api,{chats:[],contacts:[],messages:[message('allowed','old'),message('blocked','private')],syncType,isLatest:true,progress:100});
  assert.equal(api.store.db.prepare('SELECT count(*) n FROM messages').get()!.n,1);
  assert.equal(api.store.db.prepare("SELECT count(*) n FROM metadata WHERE id='history_anchor:blocked'").get()!.n,0);
  assert.equal(api.store.allowed('blocked'),false);
  receiveHistorySync(api,{chats:[],contacts:[],messages:[message('allowed','uncorrelated',500)],syncType:proto.HistorySync.HistorySyncType.ON_DEMAND,isLatest:true});
  assert.equal(api.store.db.prepare('SELECT count(*) n FROM messages').get()!.n,1);
 }finally{api.store.close();}
});
