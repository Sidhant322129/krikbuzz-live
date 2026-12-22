import { z } from 'zod';

export const CHAT_MAX_LENGTH = 500;
export const CHAT_RATE_LIMIT_MAX = 5;
export const CHAT_RATE_LIMIT_WINDOW_MS = 10_000;

export const postChatRequestSchema = z.strictObject({
  text: z
    .string()
    .transform((s) => s.trim())
    .refine((s) => s.length >= 1, 'Message cannot be empty')
    .refine(
      (s) => s.length <= CHAT_MAX_LENGTH,
      `Message cannot exceed ${CHAT_MAX_LENGTH} characters`,
    ),
});

export type PostChatRequest = z.infer<typeof postChatRequestSchema>;

export const moderationCategorySchema = z.enum([
  'approved',
  'abuse',
  'harassment',
  'hate',
  'threat',
  'spam',
  'other',
]);

export type ModerationCategory = z.infer<typeof moderationCategorySchema>;

export const moderationSourceSchema = z.enum(['ai', 'local_rule', 'provider_unavailable']);
export type ModerationSource = z.infer<typeof moderationSourceSchema>;

export const moderationDecisionSchema = z.strictObject({
  allowed: z.boolean(),
  category: moderationCategorySchema,
  reasonCode: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-z0-9_]+$/i, 'Invalid reason code'),
});

export type ModerationDecision = z.infer<typeof moderationDecisionSchema>;

export const publicChatMessageSchema = z.object({
  id: z.string().min(1),
  matchId: z.string().min(1).max(64),
  userId: z.string().min(1),
  displayName: z.string().min(1).max(120),
  text: z.string().min(1).max(CHAT_MAX_LENGTH),
  createdAt: z.string().min(1),
});

export type PublicChatMessage = z.infer<typeof publicChatMessageSchema>;

export interface PostChatResponse {
  readonly message: PublicChatMessage;
  readonly moderationSource: Exclude<ModerationSource, 'provider_unavailable'>;
}

export interface ChatHistoryResponse {
  readonly matchId: string;
  readonly messages: PublicChatMessage[];
  readonly nextCursor: string | null;
}

export const chatWsMessageSchema = z.object({
  type: z.literal('chat_message'),
  matchId: z.string().min(1).max(64),
  message: publicChatMessageSchema,
});

export type ChatWsMessage = z.infer<typeof chatWsMessageSchema>;
