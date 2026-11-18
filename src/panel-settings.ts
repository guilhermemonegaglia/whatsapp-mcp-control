import { z } from 'zod';

export const settingsSchema=z.strictObject({
 timezone:z.enum(['America/Sao_Paulo','America/Manaus','America/Rio_Branco','America/Noronha','UTC']),
 draft_ttl_seconds:z.number().int().min(60).max(86400),
 page_limit:z.number().int().min(1).max(100)
});
export const defaultSettings={timezone:'America/Sao_Paulo' as const,draft_ttl_seconds:900,page_limit:100};
