import type { ModelMessage } from 'ai'

import {
  CompactionSummaryMarker,
  DynamicHandlesInstruction,
  DynamicHandlesMarker,
  isContextOSGeneratedAssistantMessage,
} from '../history/contextOSMessage'
import {
  enforceConversationScopedToolResultBudget,
  enforceOversizedUserTextSafetyValve,
  MinRecentToolResultsPerConversation,
} from '../history/microCompaction'

import type { ProviderRequestZoneDiagnostic } from './ProviderRequestCompiler'

export interface ProviderRequestReclaimState {
  referenceBudgetChars: number
  recentToolResultsPerConversation: number
  maxUserMessageInlineChars: number
  stripRetrievalIndex: boolean
  stripSemanticSummary: boolean
}

export const DefaultProviderRequestReclaimState: ProviderRequestReclaimState = {
  referenceBudgetChars: 8_000,
  recentToolResultsPerConversation: MinRecentToolResultsPerConversation,
  maxUserMessageInlineChars: 48_000,
  stripRetrievalIndex: false,
  stripSemanticSummary: false,
}

const ReclaimLadder: Array<Partial<ProviderRequestReclaimState>> = [
  { referenceBudgetChars: 4_000 },
  { referenceBudgetChars: 2_000, recentToolResultsPerConversation: 4 },
  { referenceBudgetChars: 1_000, recentToolResultsPerConversation: 3 },
  { referenceBudgetChars: 500, maxUserMessageInlineChars: 24_000 },
  {
    referenceBudgetChars: 0,
    recentToolResultsPerConversation: 2,
    maxUserMessageInlineChars: 12_000,
    stripRetrievalIndex: true,
  },
  {
    referenceBudgetChars: 0,
    recentToolResultsPerConversation: 1,
    maxUserMessageInlineChars: 8_000,
    stripRetrievalIndex: true,
    stripSemanticSummary: true,
  },
]

function mergeReclaimState(
  base: ProviderRequestReclaimState,
  patch: Partial<ProviderRequestReclaimState>
): ProviderRequestReclaimState {
  return {
    referenceBudgetChars: patch.referenceBudgetChars ?? base.referenceBudgetChars,
    recentToolResultsPerConversation:
      patch.recentToolResultsPerConversation ?? base.recentToolResultsPerConversation,
    maxUserMessageInlineChars: patch.maxUserMessageInlineChars ?? base.maxUserMessageInlineChars,
    stripRetrievalIndex: patch.stripRetrievalIndex ?? base.stripRetrievalIndex,
    stripSemanticSummary: patch.stripSemanticSummary ?? base.stripSemanticSummary,
  }
}

function stripContextOSBlocks(
  history: ModelMessage[],
  options: { stripRetrievalIndex: boolean; stripSemanticSummary: boolean }
): ModelMessage[] {
  if (!options.stripRetrievalIndex && !options.stripSemanticSummary) return history

  const filtered = history.filter((message) => {
    if (message.role !== 'assistant' || !isString(message.content)) return true

    if (!isContextOSGeneratedAssistantMessage(message)) return true

    const content = message.content
    if (options.stripRetrievalIndex && content.includes(DynamicHandlesMarker)) return false

    if (options.stripSemanticSummary && content.includes(CompactionSummaryMarker)) return false

    return true
  })

  return filtered.length === history.length ? history : filtered
}

function trimEmbeddedRetrievalIndex(content: string): string {
  const markerIndex = content.indexOf(DynamicHandlesMarker)
  if (markerIndex < 0) return content

  const before = content.slice(0, markerIndex).trimEnd()
  const afterMarker = content.slice(markerIndex)
  const instructionEnd = afterMarker.indexOf(DynamicHandlesInstruction)
  if (instructionEnd < 0) return before

  const remainder = afterMarker.slice(instructionEnd + DynamicHandlesInstruction.length).trimStart()
  const nextSection = remainder.indexOf('\n\n[')
  const tail = nextSection >= 0 ? remainder.slice(nextSection).trimStart() : ''

  return [before, tail].filter(Boolean).join('\n\n')
}

function applyContextOSBlockReclaim(
  history: ModelMessage[],
  state: ProviderRequestReclaimState
): ModelMessage[] {
  let nextHistory = stripContextOSBlocks(history, state)
  if (!state.stripRetrievalIndex || nextHistory === history) return nextHistory

  nextHistory = nextHistory.map((message) => {
    if (message.role !== 'assistant' || !isString(message.content)) return message

    if (!message.content.includes(DynamicHandlesMarker)) return message

    const trimmed = trimEmbeddedRetrievalIndex(message.content)
    if (trimmed === message.content) return message

    if (!trimmed) return message

    return {
      ...message,
      content: trimmed,
    } as ModelMessage
  })

  return nextHistory
}

export function applyProviderRequestReclaimState(
  messages: ModelMessage[],
  state: ProviderRequestReclaimState
): ModelMessage[] {
  let working = applyContextOSBlockReclaim(messages, state)
  const userText = enforceOversizedUserTextSafetyValve(working, state.maxUserMessageInlineChars)
  if (userText.changedMessages > 0) {
    working = userText.history
  }

  const microCompact = enforceConversationScopedToolResultBudget(
    working,
    state.recentToolResultsPerConversation
  )
  if (microCompact.changedMessages > 0) {
    working = microCompact.history
  }

  return working
}

export function resolveNextReclaimState(
  current: ProviderRequestReclaimState,
  zoneDiagnostics: readonly ProviderRequestZoneDiagnostic[]
): Nullable<ProviderRequestReclaimState> {
  if (!zoneDiagnostics.length) {
    const ladderIndex = ReclaimLadder.findIndex(
      (step) =>
        step.referenceBudgetChars === current.referenceBudgetChars &&
        step.recentToolResultsPerConversation === current.recentToolResultsPerConversation &&
        step.maxUserMessageInlineChars === current.maxUserMessageInlineChars &&
        !!step.stripRetrievalIndex === current.stripRetrievalIndex &&
        !!step.stripSemanticSummary === current.stripSemanticSummary
    )
    const nextIndex = ladderIndex >= 0 ? ladderIndex + 1 : 0
    return nextIndex < ReclaimLadder.length
      ? mergeReclaimState(current, ReclaimLadder[nextIndex]!)
      : null
  }

  for (const diagnostic of zoneDiagnostics) {
    for (const action of diagnostic.reclaimOrder) {
      if (action === 'keep') continue

      if (action === 'reference') {
        if (current.referenceBudgetChars > 0) {
          return mergeReclaimState(current, {
            referenceBudgetChars: Math.max(0, Math.floor(current.referenceBudgetChars / 2)),
            recentToolResultsPerConversation: Math.max(
              1,
              current.recentToolResultsPerConversation - 1
            ),
          })
        }
      }

      if (action === 'summarize') {
        if (current.maxUserMessageInlineChars > 8_000) {
          return mergeReclaimState(current, {
            maxUserMessageInlineChars: Math.max(8_000, Math.floor(current.maxUserMessageInlineChars / 2)),
            recentToolResultsPerConversation: Math.max(
              1,
              current.recentToolResultsPerConversation - 1
            ),
          })
        }
      }

      if (action === 'evict') {
        if (!current.stripRetrievalIndex) {
          return mergeReclaimState(current, { stripRetrievalIndex: true })
        }

        if (!current.stripSemanticSummary) {
          return mergeReclaimState(current, { stripSemanticSummary: true })
        }
      }

      if (action === 'page-out') {
        if (current.referenceBudgetChars > 0) {
          return mergeReclaimState(current, { referenceBudgetChars: 0 })
        }
      }
    }
  }

  const ladderIndex = ReclaimLadder.findIndex(
    (step) => step.referenceBudgetChars === current.referenceBudgetChars
  )
  const nextIndex = ladderIndex >= 0 ? ladderIndex + 1 : 0
  return nextIndex < ReclaimLadder.length ? mergeReclaimState(current, ReclaimLadder[nextIndex]!) : null
}

export function buildInitialReclaimState(
  referenceBudgetChars?: LooseOptional<number>
): ProviderRequestReclaimState {
  return {
    ...DefaultProviderRequestReclaimState,
    referenceBudgetChars: Math.max(
      0,
      Math.floor(referenceBudgetChars ?? DefaultProviderRequestReclaimState.referenceBudgetChars)
    ),
  }
}
