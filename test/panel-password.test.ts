import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync,readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join,resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { savePanelPassword,loadPanelPassword,validatePanelPassword } from '../src/panel-password.js';
import { startupDiagnostic } from '../src/errors.js';
const fixture='Senha-ficticia-para-testes!';
function errorCode(fn:()=>unknown,expected:string){assert.throws(fn,error=>startupDiagnostic(error).code===expected);}

test('senha: identifica tamanho, divergência e espaços sem revelar conteúdo',()=>{
 const path=join(mkdtempSync(join(tmpdir(),'wa-password-')),'secret.txt');
 errorCode(()=>savePanelPassword(path,'curta','curta'),'PASSWORD_TOO_SHORT');
 errorCode(()=>savePanelPassword(path,fixture,'diferente'),'PASSWORD_MISMATCH');
 errorCode(()=>savePanelPassword(path,' '+fixture,' '+fixture),'PASSWORD_WHITESPACE');
 errorCode(()=>savePanelPassword(path,'x'.repeat(257),'x'.repeat(257)),'PASSWORD_TOO_LONG');
 errorCode(()=>loadPanelPassword(path),'PANEL_PASSWORD_MISSING');
 savePanelPassword(path,fixture,fixture);assert.equal(loadPanelPassword(path),fixture);
 errorCode(()=>savePanelPassword(path,'Outra-senha-ficticia!','Outra-senha-ficticia!'),'PASSWORD_EXISTS');
 assert.equal(readFileSync(path,'utf8'),fixture);
});

test('senha: exige 10–256 caracteres, minúscula, maiúscula e símbolo, sem exigir número',()=>{
 validatePanelPassword('Abcdefghi!');
 validatePanelPassword('Ábcdefghi!');
 validatePanelPassword('A!'+'a'.repeat(254));
 errorCode(()=>validatePanelPassword('Abcdefgh!'),'PASSWORD_TOO_SHORT');
 errorCode(()=>validatePanelPassword('ABCDEFGHI!'),'PASSWORD_LOWERCASE');
 errorCode(()=>validatePanelPassword('abcdefghi!'),'PASSWORD_UPPERCASE');
 errorCode(()=>validatePanelPassword('Abcdefghi1'),'PASSWORD_SPECIAL');
 errorCode(()=>validatePanelPassword('Abcde fghi'),'PASSWORD_SPECIAL');
});

test('CLI painel sem arquivo de senha explica como configurar e pode tentar novamente',()=>{
 const dir=mkdtempSync(join(tmpdir(),'wa-panel-missing-'));
 const env={...process.env,WA_MODE:'demo',WA_DATA_DIR:dir,WA_PANEL_PASSWORD_FILE:join(dir,'missing.txt')};
 for(let i=0;i<2;i++){
  const child=spawnSync(process.execPath,[resolve('dist/cli.js'),'panel'],{env,encoding:'utf8'});
  assert.equal(child.status,1);assert.equal(child.stdout,'');assert.equal(JSON.parse(child.stderr.trim()).code,'PANEL_PASSWORD_MISSING');assert.ok(child.stderr.includes('panel:password'));
 }
});
