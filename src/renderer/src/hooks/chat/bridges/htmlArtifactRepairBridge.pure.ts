import { isFiniteNumber, isNonBlankString } from '@velaros/core'
import type { ChatMessage, HtmlArtifactBlock } from '@velaros/core/types'
import {
  buildHtmlArtifactRepairRequest,
  type HtmlArtifactRepairRequest,
  type HtmlArtifactRuntimeError,
} from '@velaros/html-artifacts'

import {
  isChatInteractionBusy,
  resolveChatInteractionState,
} from '../runtime/models/chatRuntimeLifecycle'
import type { ChatRuntimeState } from '../runtime/models/chatTypes'

export interface HtmlArtifactRepairErrorInput extends HtmlArtifactRuntimeError {
  artifactId?: LooseOptional<string>
  title?: LooseOptional<string>
  protocolText?: LooseOptional<string>
}

interface QueuedHtmlArtifactRepairError extends HtmlArtifactRuntimeError {
  artifactId: string
  key: string
  protocolText: string
  title: string
}

export interface HtmlArtifactRepairSchedulerState {
  dispatchedArtifactCounts: Record<string, number>
  dispatchedKeys: string[]
  pending: QueuedHtmlArtifactRepairError[]
}

export interface HtmlArtifactRepairSchedulerLimits {
  maxDispatchesPerArtifact?: number
  maxErrorMessageLength?: number
  maxMetadataLength?: number
  maxPendingErrors?: number
  maxProtocolTextLength?: number
  maxTitleLength?: number
}

export interface ResolveNextHtmlArtifactRepairInput {
  inFlightArtifactIds?: readonly string[]
  isStreaming: boolean
  messages: readonly ChatMessage[]
  runtimeStatus: ChatRuntimeState['status']
}

export interface ResolveNextHtmlArtifactRepairResult {
  dispatchedKeys: string[]
  request: Nullable<HtmlArtifactRepairRequest>
  state: HtmlArtifactRepairSchedulerState
}

const DefaultRepairLimits = {
  maxDispatchesPerArtifact: 2,
  maxErrorMessageLength: 2_000,
  maxMetadataLength: 160,
  maxPendingErrors: 16,
  maxProtocolTextLength: 64_000,
  maxTitleLength: 120,
} satisfies Required<HtmlArtifactRepairSchedulerLimits>

function normalizeNonBlank(value: LooseOptional<string>): Nullable<string> {
  return isNonBlankString(value) ? value.trim() : null
}

function normalizePositiveInteger(value: LooseOptional<number>, fallback: number): number {
  return isFiniteNumber(value) && value > 0 ? Math.round(value) : fallback
}

function resolveRepairLimits(
  limits: HtmlArtifactRepairSchedulerLimits = {}
): Required<HtmlArtifactRepairSchedulerLimits> {
  return {
    maxDispatchesPerArtifact: normalizePositiveInteger(
      limits.maxDispatchesPerArtifact,
      DefaultRepairLimits.maxDispatchesPerArtifact
    ),
    maxErrorMessageLength: normalizePositiveInteger(
      limits.maxErrorMessageLength,
      DefaultRepairLimits.maxErrorMessageLength
    ),
    maxMetadataLength: normalizePositiveInteger(
      limits.maxMetadataLength,
      DefaultRepairLimits.maxMetadataLength
    ),
    maxPendingErrors: normalizePositiveInteger(
      limits.maxPendingErrors,
      DefaultRepairLimits.maxPendingErrors
    ),
    maxProtocolTextLength: normalizePositiveInteger(
      limits.maxProtocolTextLength,
      DefaultRepairLimits.maxProtocolTextLength
    ),
    maxTitleLength: normalizePositiveInteger(
      limits.maxTitleLength,
      DefaultRepairLimits.maxTitleLength
    ),
  }
}

function clipProtocolText(protocolText: string, maxLength: number): string {
  return protocolText.length <= maxLength ? protocolText : protocolText.slice(0, maxLength)
}

function clipRepairText(value: string, maxLength: number): string {
  return value.length <= maxLength ? value : value.slice(0, maxLength)
}

function normalizeRepairPhase(
  phase: LooseOptional<HtmlArtifactRuntimeError['phase']>
): HtmlArtifactRuntimeError['phase'] | undefined {
  if (
    phase === 'protocol' ||
    phase === 'render' ||
    phase === 'patch' ||
    phase === 'script' ||
    phase === 'window'
  ) return phase

  return undefined
}

function normalizeRepairPatchType(
  patchType: LooseOptional<HtmlArtifactRuntimeError['patchType']>
): HtmlArtifactRuntimeError['patchType'] | undefined {
  if (patchType === 'replace' || patchType === 'append' || patchType === 'style' || patchType === 'script') return patchType

  return undefined
}

function createRepairKey(error: {
  artifactId: string
  message: string
  patchId?: LooseOptional<string>
  patchType?: LooseOptional<string>
  phase?: LooseOptional<string>
  protocolText: string
}): string {
  return [
    error.artifactId,
    error.protocolText,
    error.message,
    error.phase ?? '',
    error.patchType ?? '',
    error.patchId ?? '',
  ].join('\n')
}

function findArtifactBlock(
  messages: readonly ChatMessage[],
  artifactId: string
): Nullable<HtmlArtifactBlock> {
  for (let messageIndex = messages.length - 1; messageIndex >= 0; messageIndex -= 1) {
    const message = messages[messageIndex]

    for (let blockIndex = message.blocks.length - 1; blockIndex >= 0; blockIndex -= 1) {
      const block = message.blocks[blockIndex]
      if (block.type === 'html-artifact' && block.artifactId === artifactId) return block
    }
  }

  return null
}

function isRuntimeBusy(input: ResolveNextHtmlArtifactRepairInput): boolean {
  return isChatInteractionBusy(resolveChatInteractionState(input.isStreaming, input.runtimeStatus))
}

function hasRepairInFlight(input: ResolveNextHtmlArtifactRepairInput): boolean {
  return !!input.inFlightArtifactIds?.some(isNonBlankString)
}

function readArtifactDispatchCount(
  state: HtmlArtifactRepairSchedulerState,
  artifactId: string
): number {
  return state.dispatchedArtifactCounts?.[artifactId] ?? 0
}

function canDispatchArtifactRepair(
  state: HtmlArtifactRepairSchedulerState,
  artifactId: string,
  limits: Required<HtmlArtifactRepairSchedulerLimits>
): boolean {
  return readArtifactDispatchCount(state, artifactId) < limits.maxDispatchesPerArtifact
}

function commitDispatchForArtifact(
  state: HtmlArtifactRepairSchedulerState,
  artifactId: string,
  dispatchedKeys: readonly string[]
): HtmlArtifactRepairSchedulerState {
  if (dispatchedKeys.isEmpty) return state

  const dispatchedKeySet = new Set(dispatchedKeys)
  const existingDispatchedKeys = new Set(state.dispatchedKeys)

  dispatchedKeys.forEach((key) => existingDispatchedKeys.add(key))

  return {
    dispatchedArtifactCounts: {
      ...state.dispatchedArtifactCounts,
      [artifactId]: readArtifactDispatchCount(state, artifactId) + 1,
    },
    dispatchedKeys: [...existingDispatchedKeys],
    pending: state.pending.filter((entry) => !dispatchedKeySet.has(entry.key)),
  }
}

export function createHtmlArtifactRepairSchedulerState(): HtmlArtifactRepairSchedulerState {
  return {
    dispatchedArtifactCounts: {},
    dispatchedKeys: [],
    pending: [],
  }
}

export function enqueueHtmlArtifactRepairError(
  state: HtmlArtifactRepairSchedulerState,
  input: HtmlArtifactRepairErrorInput,
  limitsInput?: HtmlArtifactRepairSchedulerLimits
): HtmlArtifactRepairSchedulerState {
  const limits = resolveRepairLimits(limitsInput)
  const artifactId = normalizeNonBlank(input.artifactId)
  const message = normalizeNonBlank(input.message)
  const protocolText = normalizeNonBlank(input.protocolText)

  if (!artifactId || !message || !protocolText) return state
  if (!canDispatchArtifactRepair(state, artifactId, limits)) return state

  const clippedProtocolText = clipProtocolText(protocolText, limits.maxProtocolTextLength)
  const clippedMessage = clipRepairText(message, limits.maxErrorMessageLength)
  const patchId = normalizeNonBlank(input.patchId)
  const clippedPatchId = patchId ? clipRepairText(patchId, limits.maxMetadataLength) : undefined
  const patchType = normalizeRepairPatchType(input.patchType)
  const phase = normalizeRepairPhase(input.phase)

  const queued: QueuedHtmlArtifactRepairError = {
    artifactId,
    key: createRepairKey({
      artifactId,
      message: clippedMessage,
      patchId: clippedPatchId,
      patchType,
      phase,
      protocolText: clippedProtocolText,
    }),
    message: clippedMessage,
    patchId: clippedPatchId,
    patchType,
    phase,
    protocolText: clippedProtocolText,
    title: clipRepairText(normalizeNonBlank(input.title) ?? artifactId, limits.maxTitleLength),
  }

  if (
    state.dispatchedKeys.includes(queued.key) ||
    state.pending.some((entry) => entry.key === queued.key)
  ) return state

  return {
    ...state,
    pending: [...state.pending, queued].slice(-limits.maxPendingErrors),
  }
}

export function selectRecentHtmlArtifactDiagnosticMessages(
  messages: readonly ChatMessage[]
): readonly ChatMessage[] {
  const latestMessage = messages[messages.length - 1]
  return latestMessage?.role === 'assistant' ? [latestMessage] : []
}

export function enqueueHtmlArtifactProtocolDiagnostics(
  state: HtmlArtifactRepairSchedulerState,
  messages: readonly ChatMessage[],
  limitsInput?: HtmlArtifactRepairSchedulerLimits
): HtmlArtifactRepairSchedulerState {
  let nextState = state

  for (const message of messages) {
    for (const block of message.blocks) {
      if (block.type !== 'html-artifact') continue

      const diagnostics = block.protocolDiagnostics ?? []
      for (const diagnostic of diagnostics) {
        nextState = enqueueHtmlArtifactRepairError(
          nextState,
          {
            artifactId: block.artifactId,
            title: block.title,
            protocolText: block.protocolText,
            message: diagnostic.message,
            phase: diagnostic.phase,
            patchType: diagnostic.patchType,
            patchId: diagnostic.patchId ?? diagnostic.code,
          },
          limitsInput
        )
      }
    }
  }

  return nextState
}

export function resolveNextHtmlArtifactRepair(
  state: HtmlArtifactRepairSchedulerState,
  input: ResolveNextHtmlArtifactRepairInput,
  limitsInput?: HtmlArtifactRepairSchedulerLimits
): ResolveNextHtmlArtifactRepairResult {
  const limits = resolveRepairLimits(limitsInput)
  if (state.pending.isEmpty || isRuntimeBusy(input) || hasRepairInFlight(input)) return { dispatchedKeys: [], request: null, state }

  const candidate = state.pending.find((entry) => {
    if (!canDispatchArtifactRepair(state, entry.artifactId, limits)) return false

    const block = findArtifactBlock(input.messages, entry.artifactId)
    return block && !block.isStreaming
  })

  if (!candidate) return { dispatchedKeys: [], request: null, state }

  const block = findArtifactBlock(input.messages, candidate.artifactId)
  if (!block || block.isStreaming) return { dispatchedKeys: [], request: null, state }

  const protocolText = normalizeNonBlank(block.protocolText) ?? candidate.protocolText
  const title = normalizeNonBlank(block.title) ?? candidate.title
  const related = state.pending.filter((entry) => entry.artifactId === candidate.artifactId)
  const relatedKeys = related.map((entry) => entry.key)
  const request = buildHtmlArtifactRepairRequest({
    artifact: {
      id: candidate.artifactId,
      title,
    },
    errors: related,
    protocolText,
  })

  return {
    dispatchedKeys: relatedKeys,
    request,
    state: commitDispatchForArtifact(state, candidate.artifactId, relatedKeys),
  }
}

export function commitHtmlArtifactRepairDispatch(
  state: HtmlArtifactRepairSchedulerState,
  result: ResolveNextHtmlArtifactRepairResult
): HtmlArtifactRepairSchedulerState {
  const artifactId = result.request?.artifactId
  if (!artifactId) return state

  return commitDispatchForArtifact(state, artifactId, result.dispatchedKeys)
}
