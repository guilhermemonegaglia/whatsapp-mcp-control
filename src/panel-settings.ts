import { z } from 'zod';

export const settingsSchema=z.strictObject({
 language:z.enum(['pt-BR','en']).default('pt-BR'),
 timezone:z.enum(['America/Sao_Paulo','America/Manaus','America/Rio_Branco','America/Noronha','UTC']),
 history_sync_time:z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).default('03:00'),
 draft_ttl_seconds:z.number().int().min(60).max(86400),
 page_limit:z.number().int().min(1).max(100)
});
export const defaultSettings={language:'pt-BR' as const,timezone:'America/Sao_Paulo' as const,history_sync_time:'03:00',draft_ttl_seconds:900,page_limit:100};
