import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync,readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join,resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { savePanelPassword,loadPanelPassword } from '../src/panel-password.js';
import { startupDiagnostic } from '../src/errors.js';
const fixture='senha-ficticia-para-testes';
function errorCode(fn:()=>unknown,expected:string){assert.throws(fn,error=>startupDiagnostic(error).code===expected);}

test('senha: identifica tamanho, divergência e espaços sem revelar conteúdo',()=>{
 const path=join(mkdtempSync(join(tmpdir(),'wa-password-')),'secret.txt');
 errorCode(()=>savePanelPassword(path,'curta','curta'),'PASSWORD_TOO_SHORT');
 errorCode(()=>savePanelPassword(path,fixture,'diferente'),'PASSWORD_MISMATCH');
 errorCode(()=>savePanelPassword(path,' '+fixture,' '+fixture),'PASSWORD_WHITESPACE');
 errorCode(()=>savePanelPassword(path,'x'.repeat(257),'x'.repeat(257)),'PASSWORD_TOO_LONG');
 errorCode(()=>loadPanelPassword(path),'PANEL_PASSWORD_MISSING');
 savePanelPassword(path,fixture,fixture);assert.equal(loadPanelPassword(path),fixture);
 errorCode(()=>savePanelPassword(path,'outra-senha-ficticia','outra-senha-ficticia'),'PASSWORD_EXISTS');
 assert.equal(readFileSync(path,'utf8'),fixture);
});

test('CLI painel sem arquivo de senha explica como configurar e pode tentar novamente',()=>{
 const dir=mkdtempSync(join(tmpdir(),'wa-panel-missing-'));
 const env={...process.env,WA_MODE:'demo',WA_DATA_DIR:dir,WA_PANEL_PASSWORD_FILE:join(dir,'missing.txt')};
 for(let i=0;i<2;i++){
  const child=spawnSync(process.execPath,[resolve('dist/cli.js'),'panel'],{env,encoding:'utf8'});
  assert.equal(child.status,1);assert.equal(child.stdout,'');assert.equal(JSON.parse(child.stderr.trim()).code,'PANEL_PASSWORD_MISSING');assert.ok(child.stderr.includes('panel:password'));
 }
});
