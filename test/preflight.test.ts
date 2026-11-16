import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/store.js';
import { Drafts } from '../src/drafts.js';

test('backup frio restaura dados fictícios, permissões, sessão e envio interrompido sem reenviar',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'wa-restore-'));
 const path=join(dir,'original.db'),backup=join(dir,'backup.db');
 const original=new Store(path);original.chat('fixture','Fictício');original.policy('fixture','auto_send');
 original.message('fixture','message','sender',1000,'Texto fictício');
 original.db.prepare('INSERT INTO auth VALUES(?,?)').run('fixture-session','fake-not-a-real-credential');
 const drafts=new Drafts(original);const draft=drafts.create('fixture','Envio fictício',900);
 original.db.prepare("UPDATE drafts SET state='processing',provider_id=? WHERE id=?").run('fixture-provider',draft.id);
 original.close(); // Cópia apenas com banco fechado e WAL consolidado.
 copyFileSync(path,backup);
 const restored=new Store(backup);
 try{
  assert.equal(restored.db.prepare('PRAGMA integrity_check').get()!.integrity_check,'ok');
  assert.equal(restored.db.prepare('PRAGMA foreign_key_check').all().length,0);
  assert.equal(restored.autoSend('fixture'),true);
  assert.equal(restored.db.prepare('SELECT text FROM messages').get()!.text,'Texto fictício');
  assert.equal(restored.db.prepare('SELECT value FROM auth').get()!.value,'fake-not-a-real-credential');
  const recovered=new Drafts(restored);let calls=0;recovered.sender={newId:()=> 'another-id',send:async()=>{calls++;}};
  recovered.recover();assert.equal(recovered.status(draft.id).state,'unknown');
  await assert.rejects(recovered.send(draft.id,true));assert.equal(calls,0);
 }finally{restored.close();}
});
