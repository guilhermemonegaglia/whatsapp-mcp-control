import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync,writeFileSync,readFileSync,existsSync,unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { backup,DatabaseSync } from 'node:sqlite';
import { Store } from '../src/store.js';
import { Drafts } from '../src/drafts.js';
import { acquireOwner } from '../src/owner.js';
import { validateBackup,queueRestore,pendingRestore,applyPendingRestore,cancelRestore,restoreDirectory } from '../src/restore.js';

test('importação: valida, agenda sem mudar o banco, preserva anterior e restaura sem reenvio',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'wa-restore-button-')),live=join(dir,'store.db'),incoming=join(dir,'incoming.db');
 const current=new Store(live);current.chat('atual','Fictício atual');current.db.prepare('INSERT INTO auth VALUES(?,?)').run('creds','fake-current');
 const source=new Store(':memory:');source.chat('importado','Fictício importado');source.policy('importado','auto_send');source.message('importado','id','sender',1000,'Texto fictício importado');source.db.prepare('INSERT INTO auth VALUES(?,?)').run('creds','fake-imported');
 const drafts=new Drafts(source),approved=drafts.create('importado','Texto fictício aprovado',900),processing=drafts.create('importado','Processando fictício',900);
 drafts.approve(approved.id);source.db.prepare("UPDATE drafts SET state='processing' WHERE id=?").run(processing.id);
 await backup(source.db,incoming);source.close();
 assert.equal(validateBackup(incoming).chats,1);assert.equal(validateBackup(incoming).session_saved,true);
 const scheduled=queueRestore(dir,incoming,'demo');assert.ok(pendingRestore(dir));
 assert.equal(current.db.prepare('SELECT id FROM chats').get()!.id,'atual');
 assert.throws(()=>queueRestore(dir,incoming,'demo'));current.close();
 const release=acquireOwner(dir);
 try{
  assert.throws(()=>acquireOwner(dir));await applyPendingRestore(dir,'demo');
  assert.equal(pendingRestore(dir),null);assert.equal(await applyPendingRestore(dir,'demo'),false);
  const restored=new Store(live);try{
   assert.equal(restored.db.prepare('SELECT id FROM chats').get()!.id,'importado');assert.equal(restored.autoSend('importado'),true);
   assert.equal(restored.db.prepare('SELECT value FROM auth').get()!.value,'fake-imported');
   const recovered=new Drafts(restored);assert.equal(recovered.status(approved.id).state,'revoked');assert.equal(recovered.status(processing.id).state,'unknown');
  }finally{restored.close();}
  const previous=new DatabaseSync(join(restoreDirectory(dir),`before-import-${scheduled.id}.db`),{readOnly:true});try{assert.equal(previous.prepare('SELECT id FROM chats').get()!.id,'atual');assert.equal(previous.prepare('SELECT value FROM auth').get()!.value,'fake-current');}finally{previous.close();}
 }finally{release();}
});

test('importação: rejeita arquivo inválido, SQL extra, versão divergente e checksum alterado',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'wa-restore-reject-')),file=join(dir,'input.db');
 writeFileSync(file,'arquivo fictício inválido');assert.throws(()=>validateBackup(file));unlinkSync(file);
 const source=new Store(file);source.db.exec('CREATE TRIGGER sqliteXunexpected AFTER INSERT ON metadata BEGIN DELETE FROM chats; END;');source.close();
 assert.throws(()=>validateBackup(file));
 const edit=new DatabaseSync(file);edit.exec('DROP TRIGGER sqliteXunexpected; DELETE FROM migrations WHERE version=5;');edit.close();assert.throws(()=>validateBackup(file));
 const fix=new DatabaseSync(file);fix.exec('INSERT INTO migrations VALUES(5)');fix.close();
 queueRestore(dir,file,'demo');
 const pending=join(restoreDirectory(dir),'pending.db');writeFileSync(pending,Buffer.concat([readFileSync(pending),Buffer.from('alterado')]));
 await assert.rejects(applyPendingRestore(dir,'demo'));assert.equal(existsSync(join(dir,'store.db')),false);
 cancelRestore(dir);assert.equal(pendingRestore(dir),null);assert.equal(existsSync(pending),false);
});

test('importação: retoma queda após troca sem repetir substituição',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'wa-restore-crash-')),incoming=join(dir,'input.db');
 const source=new Store(incoming);source.chat('fixture','Fictício');source.close();queueRestore(dir,incoming,'demo');
 const marker=readFileSync(join(restoreDirectory(dir),'pending.json'));
 await applyPendingRestore(dir,'demo');
 writeFileSync(join(restoreDirectory(dir),'pending.json'),marker);
 assert.equal(await applyPendingRestore(dir,'demo'),true);assert.equal(pendingRestore(dir),null);
});
