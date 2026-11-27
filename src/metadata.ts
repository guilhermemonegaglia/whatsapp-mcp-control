import { Store } from './store.js';

// Subconjunto somente de consulta da API Baileys. Não inclui envio ou histórico.
export interface MetadataSource {
 resyncAppState(collections: readonly ('critical_unblock_low'|'regular_high'|'regular_low'|'critical_block'|'regular')[], initial: boolean): Promise<void>;
 groupFetchAllParticipating(): Promise<Record<string,{id:string;subject:string}>>;
}
export async function syncMetadata(store:Store,source:MetadataSource) {
 let app_state_ok=false,groups_ok=false;
 try {
  await source.resyncAppState(['critical_block','critical_unblock_low','regular_high','regular_low','regular'],true);
  app_state_ok=true;
 } catch { /* resultado parcial explícito, sem logs de dados privados */ }
 try {
  const groups=await source.groupFetchAllParticipating();
  for(const group of Object.values(groups))store.chat(group.id,group.subject);
  groups_ok=true;
 } catch { /* não confundir indisponibilidade com lista vazia */ }
 return {app_state_ok,groups_ok,chats_registered:Number(store.db.prepare('SELECT count(*) n FROM chats').get()!.n),coverage:'Metadados disponíveis; não garante lista completa de conversas individuais. Histórico automático separado, somente em conversas autorizadas e com cobertura parcial.'};
}
