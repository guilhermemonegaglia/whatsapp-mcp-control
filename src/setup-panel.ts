import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { StartupError,startupDiagnostic } from './errors.js';
import { savePanelPassword,validatePanelPassword } from './panel-password.js';

async function main(){
 if(!process.stdin.isTTY||!process.stderr.isTTY)throw new StartupError('PASSWORD_TERMINAL_REQUIRED');
 if(existsSync('.env'))process.loadEnvFile('.env');
 const path=resolve(process.env.WA_PANEL_PASSWORD_FILE??'./secrets/panel-password.txt');
 if(existsSync(path))throw new StartupError('PASSWORD_EXISTS');
 const muted=new Writable({write(_chunk,_encoding,done){done();}});
 const terminal=createInterface({input:process.stdin,output:muted,terminal:true});
 try{
  process.stderr.write('Escolha uma senha de 10 a 256 caracteres, com ao menos uma letra minúscula, uma maiúscula e um caractere especial, como !, @ ou # (não será exibida): ');
  const password=await terminal.question('');process.stderr.write('\n');validatePanelPassword(password);process.stderr.write('Repita a senha: ');
  const confirm=await terminal.question('');process.stderr.write('\n');
  savePanelPassword(path,password,confirm);
  process.stderr.write('Senha criada no arquivo privado. Agora execute npm.cmd run panel.\n');
 }finally{terminal.close();muted.end();}
}
main().catch(error=>{process.stderr.write(startupDiagnostic(error).help+'\n');process.exitCode=1;});
