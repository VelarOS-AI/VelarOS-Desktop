import type { ModelMessage } from 'ai'

import { createHash } from 'node:crypto'

import { OversizedUserTextSafetyValveChars } from '../history/microCompaction'
import {
  buildModelHistorySanitizeOptions,
  sanitizeHistoryForProvider,
  type AgentHistoryToolContext,
  type SanitizeModelHistoryOptions,
} from '../history'
import type { ContextPayloadStore } from './ContextPayloadStore'
import {
  ProviderRequestCompiler,
  type CompileProviderRequestInput,
  type CompiledProviderRequest,
} from './ProviderRequestCompiler'
import { UserTextPayloadPlanner, type UserTextPayloadReference } from './UserTextPayloadPlanner'

export interface CompileProviderSendRequestInput
  extends Omit<CompileProviderRequestInput, 'messages' | 'toolPayloadRefsByToolCallId'> {
  sessionId: string
  rawHistoryMessages: ModelMessage[]
  leadingMessages?: readonly ModelMessage[]
  phase: 'stream' | 'query'
  turn?: Nullable<number>
  payloadStore?: Nullable<ContextPayloadStore>
  toolContext?: AgentHistoryToolContext
  sanitizeOptions?: SanitizeModelHistoryOptions
  /** When true, skip async user-text persistence (e.g. tests). */
  skipUserTextPersistence?: boolean
  buildToolPayloadRefs?: (
    providerMessages: readonly ModelMessage[]
  ) => Promise<ReadonlyMap<string, string>>
}

export interface CompiledProviderSendRequest extends CompiledProviderRequest {
  sanitizedHistoryMessages: ModelMessage[]
  providerMessages: ModelMessage[]
  userTextPayloadRefs: number
}

const defaultCompiler = new ProviderRequestCompiler()

/**
 * Single send-path owner: persist oversized user text → sanitize → (optional tool refs) → compileWithReclaim.
 * Callers should not duplicate sanitize or user-text valve logic before this.
 */
export async function compileProviderSendRequest(
  input: CompileProviderSendRequestInput,
  compiler: ProviderRequestCompiler = defaultCompiler
): Promise<CompiledProviderSendRequest> {
  let userTextPayloadRefs: UserTextPayloadReference[] = []
  const mergedSanitizeOptions: SanitizeModelHistoryOptions = {
    ...(input.toolContext ? buildModelHistorySanitizeOptions(input.toolContext) : {}),
    ...(input.sanitizeOptions ?? {}),
  }

  if (input.payloadStore && !input.skipUserTextPersistence) {
    const planner = new UserTextPayloadPlanner(input.payloadStore)
    const persisted = await planner.persistOversizedUserTexts({
      sessionId: input.sessionId,
      messages: input.rawHistoryMessages,
      thresholdChars: OversizedUserTextSafetyValveChars,
    })
    userTextPayloadRefs = persisted.references
    mergedSanitizeOptions.userTextPayloadRefs = userTextPayloadRefs
  }

  const sanitizedHistoryMessages = sanitizeHistoryForProvider(
    input.rawHistoryMessages,
    input.phase,
    input.turn ?? null,
    mergedSanitizeOptions
  )
  const leadingMessages = input.leadingMessages ?? []
  const providerMessages = [...leadingMessages, ...sanitizedHistoryMessages]
  const toolPayloadRefsByToolCallId = input.buildToolPayloadRefs
    ? await input.buildToolPayloadRefs(providerMessages)
    : undefined

  const compiled = compiler.compileWithReclaim({
    ...input,
    messages: providerMessages,
    toolPayloadRefsByToolCallId,
  })

  return {
    ...compiled,
    sanitizedHistoryMessages,
    providerMessages,
    userTextPayloadRefs: userTextPayloadRefs.length,
  }
}

function buildHistoryFingerprint(messages: readonly ModelMessage[]): string {
  return createHash('sha256').update(JSON.stringify(messages)).digest('hex')
}

export { buildHistoryFingerprint }
