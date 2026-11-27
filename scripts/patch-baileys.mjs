// Backport mínimo de https://github.com/WhiskeySockets/Baileys/pull/2741.
// Remover quando a versão fixada já incluir WIN_HYBRID. Não altera o modo Chrome.
import {readFileSync,writeFileSync} from 'node:fs';
const packageFile=new URL('../node_modules/baileys/package.json',import.meta.url);
const dependency=JSON.parse(readFileSync(packageFile,'utf8'));
if(dependency.name!=='baileys'||dependency.version!=='7.0.0-rc14')throw Error('Revisar compatibilidade Desktop ao alterar a versão do Baileys.');
const file=new URL('../node_modules/baileys/lib/Utils/validate-connection.js',import.meta.url);
const source=readFileSync(file,'utf8');
const before='Windows: proto.ClientPayload.WebInfo.WebSubPlatform.WIN32';
const after='Windows: proto.ClientPayload.WebInfo.WebSubPlatform.WIN_HYBRID';
if(source.includes(after)&&!source.includes(before))console.log('Baileys Desktop: WIN_HYBRID já aplicado.');
else{
 if(source.split(before).length!==2||source.includes(after))throw Error('Código Baileys inesperado; não aplicar alteração parcial.');
 writeFileSync(file,source.replace(before,after));
 console.log('Baileys Desktop: backport WIN_HYBRID aplicado (upstream #2741).');
}
