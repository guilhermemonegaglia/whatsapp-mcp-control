import express from 'express';
import type { ErrorRequestHandler } from 'express';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { mcpAuthRouter,createOAuthMetadata,type AuthRouterOptions } from '@modelcontextprotocol/sdk/server/auth/router.js';
import { createMcpServer } from './mcp.js';
import { McpOAuth,oauthScope,ConsentError } from './mcp-oauth.js';
import type { Service } from './service.js';

export type RemoteConfig={host:'127.0.0.1'|'0.0.0.0';port:number;publicOrigin:string;authFile:string;password:string;redirectUris:string[];behindTlsProxy?:boolean};
export function remoteOrigin(value:string,behindTlsProxy=false){
 const url=new URL(value);
 if(url.origin!==value||url.username||url.password||(!['https:','http:'].includes(url.protocol)))throw Error('WA_MCP_PUBLIC_ORIGIN deve ser uma origem sem caminho.');
 if(url.protocol==='http:'&&!['127.0.0.1','localhost'].includes(url.hostname))throw Error('MCP remoto exige HTTPS.');
 if(url.protocol==='https:'&&!behindTlsProxy)throw Error('Configure o proxy HTTPS antes de habilitar o MCP remoto.');
 return url;
}
export async function startRemoteMcp(service:Service,config:RemoteConfig){
 const issuer=remoteOrigin(config.publicOrigin,config.behindTlsProxy),resource=new URL('/mcp',issuer);
 const generation=service.store.db.prepare("SELECT value FROM metadata WHERE id='oauth_account_generation'").get()?.value;
 const oauth=new McpOAuth(config.authFile,issuer,resource,config.password,config.redirectUris,generation?JSON.stringify([service.mode,generation]):service.mode);
 // Chromium aplica form-action também aos redirects após POST. Permite somente
 // as origens dos callbacks previamente autorizados; o backend valida a URI exata.
 const callbackOrigins=[...new Set(config.redirectUris.map(uri=>new URL(uri).origin))].join(' ');
 const app=express();app.disable('x-powered-by');
 let count=0,attempts=0,windowStart=Date.now(),active=0;
 const transports=new Set<StreamableHTTPServerTransport>();
 app.use((req,res,next)=>{
  delete req.headers['x-forwarded-for'];delete req.headers.forwarded;
  // Form POST em modo navigate recebe Origin:null com no-referrer. same-origin
  // preserva o Origin do consentimento sem enviar a URL de autorização a outros sites.
  res.set({'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'same-origin','Content-Security-Policy':`default-src 'none'; style-src 'self'; img-src 'self'; form-action 'self' ${callbackOrigins}; frame-ancestors 'none'; base-uri 'none'`});
  if(req.headers.host!==issuer.host){res.status(403).json({error:'invalid_host'});return;}
  const origin=req.headers.origin;
  if(origin&&![issuer.origin,'https://chatgpt.com'].includes(origin)){res.status(403).json({error:'invalid_origin'});return;}
  if(Date.now()-windowStart>=60000){windowStart=Date.now();count=0;attempts=0;}
  if(++count>600){res.set('Retry-After','60').status(429).json({error:'rate_limit'});return;}
  if(origin)res.set('Access-Control-Allow-Origin',origin);
  next();
 });
 app.get('/icon.png',(_req,res)=>res.type('png').send(readFileSync(new URL('../web/icon.png',import.meta.url))));
 app.get('/oauth.css',(_req,res)=>res.type('css').send('html{color-scheme:dark;font:15px system-ui;background:#141414;color:#eee}main{max-width:440px;margin:6vh auto;padding:28px;background:#2c2c2c;border:1px solid #3c3c3c;border-radius:14px}h1{font-size:24px}p{line-height:1.6;color:#c4c4c4;overflow-wrap:anywhere}label{display:block;margin:24px 0}input[type=password]{display:block;box-sizing:border-box;width:100%;padding:12px;margin-top:8px;background:#141414;border:1px solid #646464;border-radius:8px;color:#fff}.check{line-height:1.6}button{width:100%;padding:13px;background:#3c3c3c;color:#fff;border:1px solid #646464;border-radius:8px;cursor:pointer}@media(max-width:520px){main{margin:20px 8px;padding:22px}}'));
 app.get('/healthz',(_req,res)=>res.json({ok:true}));
 // O SDK publica discovery, registro, PKCE S256, token e revogação.
 const options:AuthRouterOptions={provider:oauth,issuerUrl:issuer,resourceServerUrl:resource,scopesSupported:[oauthScope],resourceName:'Whatsapp MCP Control',clientRegistrationOptions:{rateLimit:{skipFailedRequests:true}},tokenOptions:{rateLimit:{
  // Somente trocas bem-sucedidas consomem a cota do cliente; IP do túnel não é identidade.
  skipFailedRequests:true,
  keyGenerator:req=>{const id=req.body?.client_id;return typeof id==='string'&&oauth.clientsStore.getClient(id)?`client:${id}`:'invalid-client';}
 }}};
 app.get('/.well-known/oauth-authorization-server',(_req,res)=>res.json({...createOAuthMetadata(options),authorization_response_iss_parameter_supported:true,revocation_endpoint_auth_methods_supported:['none','client_secret_post']}));
 // Inclui issuer também nos redirects de erro produzidos pelo SDK (RFC 9207).
 app.use('/authorize',(_req,res,next)=>{
  const redirect=res.redirect.bind(res);
  res.redirect=((status:number|string,url?:string)=>{
   const target=new URL(typeof status==='string'?status:url!);
   if(config.redirectUris.includes(target.origin+target.pathname)||config.redirectUris.some(uri=>{const u=new URL(uri);return u.origin===target.origin&&u.pathname===target.pathname&&u.searchParams.size===0;}))target.searchParams.set('iss',issuer.href);
   return redirect(typeof status==='number'?status:302,target.href);
  }) as typeof res.redirect;next();
 });
 app.post('/consent',express.urlencoded({extended:false,limit:'8kb',parameterLimit:10}),(req,res)=>{
  if(req.headers.origin!==issuer.origin){res.status(403).send('Origem inválida.');return;}
  // Dentro da rota, todas as variantes aceitas pelo Express compartilham o limite.
  if(++attempts>5){res.set('Retry-After','60').status(429).send('Muitas tentativas. Aguarde um minuto.');return;}
  try{
   const value=z.strictObject({request:z.string().max(64),csrf:z.string().max(64),password:z.string().max(256),approve:z.literal('yes')}).parse(req.body);
   const cookie=req.headers.cookie?.match(/(?:^|;\s*)wa_oauth=([A-Za-z0-9_-]{43})(?:;|$)/)?.[1];
   const redirect=oauth.consent(value,cookie);service.store.audit('panel','remote_authorized');res.clearCookie('wa_oauth',{path:'/consent'});res.redirect(303,redirect);
  }catch(error){
   const code=error instanceof ConsentError?error.code:error instanceof z.ZodError?'INVALID_FORM':'CONSENT_ERROR';
   service.store.audit('panel','remote_authorization_failed',code);
   if(error instanceof ConsentError)res.status(400).type(error.page?'html':'text').send(error.page??error.message);
   else res.status(400).type('text').send('Não foi possível validar o formulário. Inicie uma nova conexão pelo ChatGPT.');
  }
 });
 app.use('/register',express.json({limit:'8kb'}));
 app.use(['/token','/revoke','/authorize'],express.urlencoded({extended:false,limit:'8kb',parameterLimit:20}));
 app.use(mcpAuthRouter(options));
 app.all('/mcp',async(req,res)=>{
  const token=req.headers.authorization?.match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1];
  try{if(!token)throw Error();await oauth.verifyAccessToken(token);}catch{
   res.set('WWW-Authenticate',`Bearer resource_metadata="${issuer.origin}/.well-known/oauth-protected-resource/mcp", scope="${oauthScope}"`).status(401).json({error:'invalid_token'});return;
  }
  if(req.method!=='POST'){res.set('Allow','POST').status(405).end();return;}
  if(active>=16){res.set('Retry-After','2').status(503).json({error:'busy'});return;}
  const length=Number(req.headers['content-length']);if(length>20000){res.status(413).json({error:'request_too_large'});return;}
  const type=req.headers['content-type']?.split(';')[0];if(type!=='application/json'){res.status(415).json({error:'use_json'});return;}
  // Parse limitado antes do transporte para não aceitar corpos ilimitados/chunked.
  active++;
  const server=createMcpServer(service,issuer.origin+'/icon.png'),transport=new StreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true});transports.add(transport);
  let ended=false;const finish=()=>{if(ended)return;ended=true;active--;transports.delete(transport);void server.close().catch(()=>{});};res.once('close',finish);
  try{
   await server.connect(transport);
   const body=await new Promise<unknown>((resolve,reject)=>express.json({limit:20000,strict:true})(req,res,error=>error?reject(error):resolve(req.body)));
   await transport.handleRequest(req,res,body);
  }catch(error){if(!res.headersSent)res.status((error as {status?:number}).status===413?413:400).json({error:'invalid_request'});else if(!res.writableEnded)res.end();}
 });
 app.use((_req,res)=>res.status(404).json({error:'not_found'}));
 app.use(((error,_req,res,_next)=>{if(!res.headersSent)res.status(error?.status===413?413:400).json({error:'invalid_request'});else res.end();}) as ErrorRequestHandler);
 const server=createServer({maxHeaderSize:8192,requestTimeout:15000,headersTimeout:10000},app);server.maxConnections=64;server.setTimeout(100000);
 try{await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(config.port,config.host,()=>{server.off('error',reject);resolve();});});}catch(error){oauth.close();throw error;}
 return {server,oauth,url:resource.href,close(){server.closeAllConnections();server.close();for(const t of transports)void t.close().catch(()=>{});oauth.close();}};
}
