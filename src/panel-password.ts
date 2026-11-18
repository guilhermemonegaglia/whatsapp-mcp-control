import { mkdirSync,readFileSync,writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { StartupError } from './errors.js';

export function validatePanelPassword(password:string){
 if(password.length<10)throw new StartupError('PASSWORD_TOO_SHORT');
 if(password.length>256)throw new StartupError('PASSWORD_TOO_LONG');
 if(password!==password.trim()||/[\r\n\0]/.test(password))throw new StartupError('PASSWORD_WHITESPACE');
 if(!/\p{Ll}/u.test(password))throw new StartupError('PASSWORD_LOWERCASE');
 if(!/\p{Lu}/u.test(password))throw new StartupError('PASSWORD_UPPERCASE');
 if(!/[\p{P}\p{S}]/u.test(password))throw new StartupError('PASSWORD_SPECIAL');
}
export function savePanelPassword(path:string,password:string,confirmation:string){
 validatePanelPassword(password);
 if(password!==confirmation)throw new StartupError('PASSWORD_MISMATCH');
 mkdirSync(dirname(path),{recursive:true,mode:0o700});
 try{writeFileSync(path,password,{flag:'wx',mode:0o600});}
 catch(error){if((error as NodeJS.ErrnoException).code==='EEXIST')throw new StartupError('PASSWORD_EXISTS');throw error;}
}
export function loadPanelPassword(path:string){
 let password:string;
 try{password=readFileSync(path,'utf8').replace(/\r?\n$/,'');}
 catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')throw new StartupError('PANEL_PASSWORD_MISSING');throw error;}
 validatePanelPassword(password);return password;
}
