import { z } from 'zod';

export const chatPolicySchema=z.enum(['off','read_only','draft_and_send','auto_send']);
export type ChatPolicy=z.infer<typeof chatPolicySchema>;
export const newChatPolicySchema=z.strictObject({contacts:chatPolicySchema,groups:chatPolicySchema});
export const bulkPolicySchema=z.strictObject({policy:chatPolicySchema,include_groups:z.boolean(),include_future:z.boolean(),confirmation:z.literal('APLICAR_A_TODAS')});
