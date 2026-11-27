import { DatabaseSync } from 'node:sqlite';
import { chmodSync } from 'node:fs';
import { randomBytes,randomUUID,createHash,scryptSync,timingSafeEqual } from 'node:crypto';
import type { Response } from 'express';
import type { OAuthServerProvider,AuthorizationParams } from '@modelcontextprotocol/sdk/server/auth/provider.js';
import type { OAuthClientInformationFull,OAuthTokenRevocationRequest } from '@modelcontextprotocol/sdk/shared/auth.js';
import { InvalidClientMetadataError,InvalidGrantError,InvalidTokenError,InvalidScopeError,InvalidTargetError } from '@modelcontextprotocol/sdk/server/auth/errors.js';
import { validatePanelPassword } from './panel-password.js';

const hash=(value:string)=>createHash('sha256').update(value).digest('hex');
const secret=()=>randomBytes(32).toString('base64url');
export const oauthScope='whatsapp';
type Pending={client:OAuthClientInformationFull;params:AuthorizationParams;csrf:string;expires:number};
type Grant={client_id:string;family:string;expires:number;resource:string;redirect_uri?:string;challenge?:string};
const escapeHtml=(s:string)=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
export class ConsentError extends Error {
 constructor(readonly code:'FLOW_EXPIRED'|'COOKIE_MISSING'|'CONFIRMATION_MISMATCH'|'PASSWORD_MISMATCH',message:string,readonly page?:string){super(message);}
}

/** Credenciais remotas ficam fora do banco da conta e de seus backups/importações. */
export class McpOAuth implements OAuthServerProvider {
 readonly db:DatabaseSync;
 readonly pending=new Map<string,Pending>();
 private salt=randomBytes(32);private passwordHash:Buffer;
 readonly clientsStore;
 constructor(file:string,readonly issuer:URL,readonly resource:URL,password:string,readonly redirectUris:string[],context=''){
  validatePanelPassword(password);this.passwordHash=scryptSync(password,this.salt,32);
  if(!redirectUris.length||redirectUris.some(uri=>{try{const u=new URL(uri);return u.hash||u.username||u.password||(u.protocol!=='https:'&&!(issuer.protocol==='http:'&&u.hostname==='127.0.0.1'&&u.protocol==='http:'));}catch{return true;}}))throw Error('OAuth callback inválido.');
  this.db=new DatabaseSync(file);if(file!==':memory:'&&process.platform!=='win32')chmodSync(file,0o600);
  const version=Number(this.db.prepare('PRAGMA user_version').get()!.user_version);if(version!==0&&version!==1){this.db.close();throw Error('Versão de OAuth incompatível.');}
  this.db.exec(`PRAGMA busy_timeout=5000;
   CREATE TABLE IF NOT EXISTS oauth_config(id TEXT PRIMARY KEY,value TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS oauth_clients(id TEXT PRIMARY KEY,value TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS oauth_grants(hash TEXT PRIMARY KEY,kind TEXT NOT NULL,value TEXT NOT NULL);
   CREATE TABLE IF NOT EXISTS oauth_families(id TEXT PRIMARY KEY,client TEXT NOT NULL,created INTEGER NOT NULL,expires INTEGER NOT NULL,revoked INTEGER NOT NULL DEFAULT 0);
   PRAGMA user_version=1;
  `);
  let passwordSalt=this.db.prepare('SELECT value FROM oauth_config WHERE id=?').get('password_salt')?.value;
  if(!passwordSalt){passwordSalt=secret();this.db.prepare('INSERT INTO oauth_config VALUES(?,?)').run('password_salt',passwordSalt);}
  const binding=JSON.stringify([issuer.href,resource.href,context,scryptSync(password,String(passwordSalt),32).toString('hex')]);
  const previous=this.db.prepare('SELECT value FROM oauth_config WHERE id=?').get('binding');
  if(previous&&previous.value!==binding)this.db.exec('DELETE FROM oauth_grants; DELETE FROM oauth_families; DELETE FROM oauth_clients;');
  this.db.prepare('INSERT INTO oauth_config VALUES(?,?) ON CONFLICT(id) DO UPDATE SET value=excluded.value').run('binding',binding);
  this.clientsStore={
   getClient:(id:string)=>{const row=this.db.prepare('SELECT value FROM oauth_clients WHERE id=?').get(id);return row?JSON.parse(String(row.value)) as OAuthClientInformationFull:undefined;},
   registerClient:(input:Omit<OAuthClientInformationFull,'client_id'|'client_id_issued_at'>)=>{
    if(input.redirect_uris.length<1||input.redirect_uris.length>5||input.redirect_uris.some(uri=>!redirectUris.includes(uri)))throw new InvalidClientMetadataError('Callback não autorizado pelo operador.');
    if(!['none','client_secret_post'].includes(input.token_endpoint_auth_method??'client_secret_post'))throw new InvalidClientMetadataError('Método não suportado.');
    if(input.scope&&input.scope!==oauthScope)throw new InvalidClientMetadataError('Escopo não suportado.');
    const now=Date.now();
    const stale=this.db.prepare(`SELECT id FROM oauth_clients c WHERE json_extract(c.value,'$.client_id_issued_at')<?
     AND NOT EXISTS(SELECT 1 FROM oauth_families f WHERE f.client=c.id AND f.revoked=0 AND f.expires>?)
     AND NOT EXISTS(SELECT 1 FROM oauth_grants g WHERE g.kind='code' AND json_extract(g.value,'$.client_id')=c.id AND json_extract(g.value,'$.expires')>?)`).all(Math.floor(now/1000)-3600,now,now);
    for(const row of stale)if(![...this.pending.values()].some(p=>p.client.client_id===row.id&&p.expires>now))this.db.prepare('DELETE FROM oauth_clients WHERE id=?').run(String(row.id));
    if(Number(this.db.prepare('SELECT count(*) n FROM oauth_clients').get()!.n)>=100)throw new InvalidClientMetadataError('Limite de clientes atingido.');
    const value={...input,client_id:randomUUID(),client_id_issued_at:Math.floor(Date.now()/1000)};
    this.db.prepare('INSERT INTO oauth_clients VALUES(?,?)').run(value.client_id,JSON.stringify(value));return value;
   }
  };
 }
 private target(resource?:URL){if(resource?.href!==this.resource.href)throw new InvalidTargetError('Resource inválido.');}
 private scopes(scopes?:string[]){if(scopes&&scopes.some(s=>s!==oauthScope))throw new InvalidScopeError('Escopo inválido.');}
 private grant(token:string,kind:string,clientId?:string):Grant{
  const row=this.db.prepare('SELECT value FROM oauth_grants WHERE hash=? AND kind=?').get(hash(token),kind);
  if(!row)throw new InvalidGrantError('Credencial inválida ou expirada.');
  const value=JSON.parse(String(row.value)) as Grant;
  if(value.expires<Date.now()||(clientId&&value.client_id!==clientId)||value.resource!==this.resource.href)throw new InvalidGrantError('Credencial inválida ou expirada.');
  if(kind!=='code'){
   const family=this.db.prepare('SELECT revoked,expires FROM oauth_families WHERE id=?').get(value.family);
   if(!family||family.revoked||Number(family.expires)<Date.now())throw new InvalidGrantError('Autorização revogada ou expirada.');
  }
  return value;
 }
 async authorize(client:OAuthClientInformationFull,params:AuthorizationParams,res:Response){
  this.target(params.resource);this.scopes(params.scopes);
  if(!this.redirectUris.includes(params.redirectUri)||!client.redirect_uris.includes(params.redirectUri)||!/^[A-Za-z0-9_-]{43}$/.test(params.codeChallenge))throw new InvalidGrantError('Solicitação inválida.');
  for(const [id,p]of this.pending)if(p.expires<Date.now())this.pending.delete(id);
  if(this.pending.size>=100)throw new InvalidGrantError('Aguarde antes de tentar novamente.');
  const id=secret(),csrf=secret();this.pending.set(hash(id),{client,params,csrf:hash(csrf),expires:Date.now()+600000});
  res.cookie('wa_oauth',csrf,{httpOnly:true,secure:this.issuer.protocol==='https:',sameSite:'lax',path:'/consent',maxAge:600000});
  res.type('html').send(this.consentPage({client,params,csrf:hash(csrf),expires:Date.now()+600000},id,csrf));
 }
 private consentPage(p:Pending,id:string,csrf:string,error=''){
  const {client,params}=p;return `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Autorizar · Whatsapp MCP Control</title><link rel="icon" href="/icon.png"><link rel="stylesheet" href="/oauth.css"><main><img src="/icon.png" width="56" height="56" alt="Whatsapp MCP Control"><h1>Conectar ao seu WhatsApp</h1>${error?`<p role="alert">${escapeHtml(error)}</p>`:''}<p>Cliente: <strong>${escapeHtml(client.client_name||'Cliente MCP')}</strong></p><p>Destino autorizado: ${escapeHtml(new URL(params.redirectUri).origin)}</p><p>O cliente poderá consultar e executar ferramentas nas conversas permitidas. Envio direto só funciona onde você já habilitou essa permissão. Esta conexão não libera novas conversas.</p><form method="post" action="/consent"><input type="hidden" name="request" value="${id}"><input type="hidden" name="csrf" value="${csrf}"><label>Senha do operador<input type="password" name="password" autocomplete="current-password" required maxlength="256"></label><label class="check"><input type="checkbox" name="approve" value="yes" required> Autorizo este cliente a usar minhas permissões atuais e futuras.</label><button type="submit">Autorizar conexão</button></form><p>A autorização pode ser revogada no painel. O nome do cliente é informado por ele; confira o destino antes de continuar.</p></main></html>`;
 }
 consent(input:{request:string;csrf:string;password:string;approve:string},cookie:string|undefined){
  const p=this.pending.get(hash(input.request));
  if(!p||p.expires<Date.now())throw new ConsentError('FLOW_EXPIRED','Esta autorização já foi utilizada, expirou ou o serviço reiniciou. Inicie uma nova conexão pelo ChatGPT.');
  if(!cookie)throw new ConsentError('COOKIE_MISSING','O navegador não enviou o cookie de autorização. Permita cookies para este site e inicie uma nova conexão pelo ChatGPT.');
  if(p.csrf!==hash(input.csrf)||hash(cookie)!==p.csrf||input.approve!=='yes')throw new ConsentError('CONFIRMATION_MISMATCH','O formulário não corresponde à autorização atual. Feche outras tentativas e inicie uma nova conexão pelo ChatGPT.');
  if(!timingSafeEqual(this.passwordHash,scryptSync(input.password,this.salt,32))){const message='A senha foi recusada pelo servidor. Use a senha do painel que está rodando no homelab.';throw new ConsentError('PASSWORD_MISMATCH',message,this.consentPage(p,input.request,input.csrf,message));}
  this.pending.delete(hash(input.request));const code=secret();
  this.db.prepare('INSERT INTO oauth_grants VALUES(?,?,?)').run(hash(code),'code',JSON.stringify({client_id:p.client.client_id,family:'',expires:Date.now()+60000,resource:this.resource.href,redirect_uri:p.params.redirectUri,challenge:p.params.codeChallenge}));
  const callback=new URL(p.params.redirectUri);callback.searchParams.set('code',code);if(p.params.state!==undefined)callback.searchParams.set('state',p.params.state);callback.searchParams.set('iss',this.issuer.href);return callback.href;
 }
 async challengeForAuthorizationCode(client:OAuthClientInformationFull,code:string){return this.grant(code,'code',client.client_id).challenge!;}
 private issue(client:string,family:string,refreshExpires:number){
  this.db.prepare("DELETE FROM oauth_grants WHERE json_extract(value,'$.expires')<?").run(Date.now());
  const access=secret(),refresh=secret();const value={client_id:client,family,resource:this.resource.href};
  this.db.prepare('INSERT INTO oauth_grants VALUES(?,?,?)').run(hash(access),'access',JSON.stringify({...value,expires:Date.now()+3600000}));
  this.db.prepare('INSERT INTO oauth_grants VALUES(?,?,?)').run(hash(refresh),'refresh',JSON.stringify({...value,expires:refreshExpires}));
  return {access_token:access,refresh_token:refresh,token_type:'Bearer',expires_in:3600,scope:oauthScope};
 }
 async exchangeAuthorizationCode(client:OAuthClientInformationFull,code:string,_verifier?:string,redirectUri?:string,resource?:URL){
  this.target(resource);const grant=this.grant(code,'code',client.client_id);if(redirectUri!==grant.redirect_uri)throw new InvalidGrantError('Callback inválido.');
  this.db.exec('BEGIN IMMEDIATE');try{
   this.db.prepare('DELETE FROM oauth_grants WHERE hash=?').run(hash(code));
   const family=randomUUID(),expires=Date.now()+30*86400000;this.db.prepare('INSERT INTO oauth_families VALUES(?,?,?,?,0)').run(family,client.client_id,Date.now(),expires);
   const result=this.issue(client.client_id,family,expires);this.db.exec('COMMIT');return result;
  }catch(error){this.db.exec('ROLLBACK');throw error;}
 }
 async exchangeRefreshToken(client:OAuthClientInformationFull,token:string,scopes?:string[],resource?:URL){
  this.target(resource);this.scopes(scopes);
  const used=this.db.prepare('SELECT value FROM oauth_grants WHERE hash=? AND kind=?').get(hash(token),'used_refresh');
  if(used){const previous=JSON.parse(String(used.value)) as Grant;if(previous.client_id===client.client_id)this.revoke(previous.family);throw new InvalidGrantError('Refresh token já utilizado; conecte novamente.');}
  const grant=this.grant(token,'refresh',client.client_id);
  this.db.exec('BEGIN IMMEDIATE');try{this.db.prepare('UPDATE oauth_grants SET kind=? WHERE hash=?').run('used_refresh',hash(token));const result=this.issue(client.client_id,grant.family,grant.expires);this.db.exec('COMMIT');return result;}catch(error){this.db.exec('ROLLBACK');throw error;}
 }
 async verifyAccessToken(token:string){try{const g=this.grant(token,'access');return {token,clientId:g.client_id,scopes:[oauthScope],expiresAt:Math.floor(g.expires/1000),resource:this.resource};}catch{throw new InvalidTokenError('Token inválido ou expirado.');}}
 async revokeToken(client:OAuthClientInformationFull,request:OAuthTokenRevocationRequest){const row=this.db.prepare('SELECT value FROM oauth_grants WHERE hash=?').get(hash(request.token));if(row){const g=JSON.parse(String(row.value)) as Grant;if(g.client_id===client.client_id&&g.family)this.revoke(g.family);}}
 revoke(id:string){this.db.prepare('UPDATE oauth_families SET revoked=1 WHERE id=?').run(id);}
 revokeAll(){this.db.exec('UPDATE oauth_families SET revoked=1; DELETE FROM oauth_grants;');this.pending.clear();}
 connections(){return this.db.prepare('SELECT f.id,f.created,f.expires,c.value FROM oauth_families f JOIN oauth_clients c ON c.id=f.client WHERE f.revoked=0 AND f.expires>? ORDER BY f.created DESC LIMIT 100').all(Date.now()).map(r=>({id:String(r.id),created:Number(r.created),expires:Number(r.expires),name:String(JSON.parse(String(r.value)).client_name||'Cliente MCP')}));}
 close(){this.pending.clear();this.db.close();}
}
