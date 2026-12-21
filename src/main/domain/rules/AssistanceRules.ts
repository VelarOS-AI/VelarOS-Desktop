import type { ChatGenerateSuggestionsRequest, ChatGenerateSuggestionsResponse } from '@velaros/ipc'
import { IpcChannel, type IpcRequestChannel } from '@velaros/ipc'
import { z } from 'zod'

import { RequiredStringSchema, single, withSession } from '../../adapters/ipc/schemaPrimitives'
import type { IpcRequestArgsSchema } from '../../adapters/ipc/types'

/** Memory 模块向辅助任务交付的只读摘要。 */
export interface SuggestionMemoryContext {
  count: number
  content: string
}

export const MinimumNewSessionSuggestionMemoryCount = 5

export const ChatSuggestionDraftSetSchema = z.object({
  suggestions: z
    .array(
      z.object({
        title: z.string().min(1).max(80),
        prompt: z.string().min(1).max(1_200),
        reason: z.string().min(1).max(240),
        confidence: z.number().min(0).max(1),
      })
    )
    .max(8),
})

export type ChatSuggestionDraftSet = z.infer<typeof ChatSuggestionDraftSetSchema>

const ChatSuggestionLimits = {
  'new-session': 4,
  'next-turn': 3,
} satisfies Record<ChatGenerateSuggestionsRequest['phase'], number>

/** 按置信度生成去重后的建议卡。 */
export function normalizeChatSuggestionDrafts(
  phase: ChatGenerateSuggestionsRequest['phase'],
  draftSet: ChatSuggestionDraftSet
): ChatGenerateSuggestionsResponse['suggestions'] {
  const seenPrompts = new Set<string>()

  return [...draftSet.suggestions]
    .sort((left, right) => right.confidence - left.confidence)
    .flatMap((draft) => {
      const title = draft.title.trim()
      const prompt = draft.prompt.trim()
      const reason = draft.reason.trim()
      const promptKey = prompt.toLocaleLowerCase()
      if (!title || !prompt || !reason || seenPrompts.has(promptKey)) return []

      seenPrompts.add(promptKey)
      return [
        {
          id: `${phase}:${seenPrompts.size}`,
          title,
          prompt,
          reason,
          confidence: draft.confidence,
        },
      ]
    })
    .slice(0, ChatSuggestionLimits[phase])
}

/** 按界面语言生成新会话起始建议指令。 */
export function buildChatSuggestionsSystemPrompt(
  locale: ChatGenerateSuggestionsRequest['locale']
): string {
  const language = locale === 'zh-CN' ? 'Simplified Chinese' : 'English'
  return [
    'You generate short, optional suggestion cards for a desktop chat composer.',
    `Write in ${language}.`,
    'Suggest useful starting tasks supported by the selected person profile or supplied long-term memories.',
    'A person profile describes expertise and preferences, not an assigned task. Without a selected person, only use intentions supported by multiple memories.',
    'Do not expose private memory details or pretend certainty.',
    `Return up to ${ChatSuggestionLimits['new-session']} suggestions ordered by estimated likelihood, highest first.`,
    'Return an empty list when the supplied material supports no useful suggestion.',
    'Each prompt must be a complete first-person user message that can be sent as-is.',
    'Keep titles short, reasons to one short sentence, and confidence between 0 and 1.',
    'Return structured JSON only. Never include markdown fences.',
  ].join('\n')
}

const suggestionScope = {
  sessionId: RequiredStringSchema,
  locale: z.enum(['zh-CN', 'en-US']),
}
const ChatGenerateSuggestionsRequestSchema = z.discriminatedUnion('phase', [
  z.strictObject({
    ...suggestionScope,
    phase: z.literal('new-session'),
    personId: z.uuid().nullable(),
    provider: z.string().max(120).optional(),
    model: z.string().max(300).optional(),
  }),
  z.strictObject({
    ...suggestionScope,
    phase: z.literal('next-turn'),
    inputId: RequiredStringSchema,
  }),
])

export const AssistanceIpcRequestArgSchemas = {
  [IpcChannel.Chat_TranslateThinking]: single(
    withSession({
      messageId: RequiredStringSchema,
      blockIndex: z.number().int().nonnegative(),
      text: z.string(),
      locale: z.enum(['zh-CN', 'en-US']),
    })
  ),
  [IpcChannel.Chat_GenerateSuggestions]: single(ChatGenerateSuggestionsRequestSchema),
} satisfies Partial<Record<IpcRequestChannel, IpcRequestArgsSchema>>
