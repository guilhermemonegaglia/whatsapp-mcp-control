import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Browsers,DEFAULT_CONNECTION_CONFIG,generateLoginNode,generateRegistrationNode,initAuthCreds,proto} from 'baileys';
import {spawnSync} from 'node:child_process';
test('Desktop usa WIN_HYBRID no login e no pareamento; Chrome permanece WEB_BROWSER',()=>{
 const config={...DEFAULT_CONNECTION_CONFIG,browser:Browsers.windows('Desktop'),syncFullHistory:true};
 const login=generateLoginNode('15550001111:1@s.whatsapp.net',config),registration=generateRegistrationNode(initAuthCreds(),config);
 for(const payload of [login,registration]){assert.equal(payload.webInfo?.webSubPlatform,proto.ClientPayload.WebInfo.WebSubPlatform.WIN_HYBRID);assert.equal(payload.userAgent?.platform,proto.ClientPayload.UserAgent.Platform.WEB);}
 assert.equal(generateLoginNode('15550001111:1@s.whatsapp.net',{...config,browser:Browsers.macOS('Chrome')}).webInfo?.webSubPlatform,proto.ClientPayload.WebInfo.WebSubPlatform.WEB_BROWSER);
 assert.equal(generateLoginNode('15550001111:1@s.whatsapp.net',{...config,syncFullHistory:false}).webInfo?.webSubPlatform,proto.ClientPayload.WebInfo.WebSubPlatform.WEB_BROWSER);
 const repeated=spawnSync(process.execPath,['scripts/patch-baileys.mjs'],{encoding:'utf8'});assert.equal(repeated.status,0);assert.match(repeated.stdout,/já aplicado/);
});
