import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync,readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/store.js';
import { validateBackup } from '../src/restore.js';
// @ts-expect-error Arquivo do navegador é JavaScript sem declaração de tipos.
import { t,setLanguage,getLanguage,locale,english } from '../web/i18n.js';

test('idioma: configurações antigas usam português, preferência persiste e edição antiga não a redefine',()=>{
 const file=join(mkdtempSync(join(tmpdir(),'wa-language-')),'fixture.db');let store=new Store(file);
 try{
  store.db.prepare('INSERT INTO metadata VALUES(?,?)').run('panel_settings',JSON.stringify({timezone:'UTC',draft_ttl_seconds:300,page_limit:25}));
  assert.equal(store.settings().language,'pt-BR');store.saveSettings({...store.settings(),language:'en'});store.close();store=new Store(file);assert.equal(store.settings().language,'en');
  store.saveSettings({timezone:'UTC',draft_ttl_seconds:600,page_limit:20});assert.equal(store.settings().language,'en');assert.equal(store.settings().draft_ttl_seconds,600);
  assert.throws(()=>store.saveSettings({...store.settings(),language:'fr'}));assert.equal(store.settings().language,'en');
 }finally{store.close();}
 assert.equal(validateBackup(file).version,5);
});

test('traduções: troca de idioma e interpolação preservam dados literais e marcadores de código',()=>{
 try{
  setLanguage('en');assert.equal(getLanguage(),'en');assert.equal(locale(),'en-US');assert.equal(t('Configurações'),'Settings');
  assert.equal(t('Acesso de {name}',{name:'Conversas <script>fixture</script>'}),'Access for Conversas <script>fixture</script>');
  assert.equal(t('toString'),'toString');assert.equal(t('Whatsapp MCP Control'),'Whatsapp MCP Control');assert.equal(t('WA_MODE=real'),'WA_MODE=real');
  assert.equal(t('Permissão aplicada a {count} conversas. Nenhuma mensagem foi enviada.',{count:80}),'Permission applied to 80 chats. No messages were sent.');
  setLanguage('pt-BR');assert.equal(t('Configurações'),'Configurações');assert.equal(locale(),'pt-BR');setLanguage('unsupported');assert.equal(getLanguage(),'pt-BR');
 }finally{setLanguage('pt-BR');}
});

test('catálogo: textos estáticos e atributos do painel têm tradução em inglês',()=>{
 const html=readFileSync(new URL('../web/index.html',import.meta.url),'utf8').replace(/<(pre|code)\b[^>]*>[\s\S]*?<\/\1>/g,'<code></code>');
 const fixed=new Set(['Whatsapp MCP Control','Whatsapp MCP','Control','w.','OP','Workspace','Brasília · São Paulo','Manaus','Rio Branco','Fernando de Noronha','UTC','Português (Brasil)','English']);
 const texts=[...html.matchAll(/>([^<>]+)</g)].map(m=>m[1].trim()).filter(s=>s&&/[A-Za-zÀ-ÿ]/.test(s));
 const attributes=[...html.matchAll(/(?:aria-label|title|placeholder|alt)="([^"]+)"/g)].map(m=>m[1]);
 const missing=[...new Set([...texts,...attributes])].filter(s=>!fixed.has(s)&&!Object.prototype.hasOwnProperty.call(english,s));
 assert.deepEqual(missing,[]);
});
