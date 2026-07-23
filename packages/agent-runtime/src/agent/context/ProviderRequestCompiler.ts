import { createHash } from 'node:crypto'

import type { ModelMessage } from 'ai'

import { isArray, isBlank, isEmpty, isFalse, isObject, isPlainObject, isString, stringifyPretty, toNullable } from '@velaros/core'
import { AppError } from '@velaros/core/error'
import { logRuntime } from '@velaros/core/logger'
import type { ChatContextDebugTraceEntry } from '@velaros/core/types'
import {
  ContextUsageCompactionPercent,
  type ContextUsageEstimate,
  estimateContextUsage,
  type EstimateContextUsageOptions,
} from '@velaros/core/utils/contextUsage'

import { repairHistoryStructureForProvider } from '../history/compaction'
import { assertValidModelHistory } from '../history/validate'

import type { ContextAttentionRouterMode } from './ContextAttentionPolicyEngine'
import type {
  ContextAttentionReplayRecord,
  ContextAttentionReplayRecorder,
} from './ContextAttentionReplayRecorder'
import {
  ContextAttentionRouter,
  type ContextAttentionRouterResult,
} from './ContextAttentionRouter'
import type { ContextAttentionSessionRegistry } from './ContextAttentionSessionRegistry'
import { ContextEvidenceGraphBuilder } from './ContextEvidenceGraph'
import { type ContextLedgerEntry, type ContextMemoryBlock, estimateBlockTokens } from './ContextLedger'
import {
  type ContextMemoryBudgetAllocation,
  ContextMemoryBudgetGovernor,
} from './ContextMemoryBudgetGovernor'
import {
  type ContextActiveTaskInput,
  ContextMemoryOS,
  type ContextMemoryRetrievalHandleInput,
  type ContextPinnedEvidenceInput,
  type ContextWorkspaceStateInput,
} from './ContextMemoryOS'
import type {
  ContextMemoryReclaimAction,
  ContextMemoryZoneId,
} from './ContextMemoryZones'
import { buildContextRefEnvelope } from './contextRefEnvelope'
import {
  applyProviderRequestReclaimState,
  buildInitialReclaimState,
  type ProviderRequestReclaimState,
  resolveNextReclaimState,
} from './ProviderRequestReclaim'
import { isStatefulToolResultName } from './StatefulToolResults'
import { buildToolPayloadRefOccurrenceKey } from './ToolPayloadReferencePlanner'

const log = logRuntime.tag('ProviderRequestCompiler')

export interface CompileProviderRequestInput {
  model: string
  systemPrompt: string
  messages: ModelMessage[]
  /** 会话标识；提供后注意力路由启用跨回合粘滞与回放落盘。 */
  sessionId?: string
  availableToolNames?: readonly string[]
  toolChoiceName?: LooseOptional<string>
  toolSchemaChars?: Record<string, number>
  toolPayloadRefsByToolCallId?: Record<string, string>
  toolPayloadReferenceBudgetChars?: LooseOptional<number>
  retrievalHandles?: ContextMemoryRetrievalHandleInput[]
  activeTask?: LooseOptional<ContextActiveTaskInput>
  pinnedEvidence?: readonly ContextPinnedEvidenceInput[]
  workspaceState?: LooseOptional<ContextWorkspaceStateInput>
  contextUsageOptions?: EstimateContextUsageOptions
  contextWindow?: LooseOptional<number>
  reservedOutputTokens?: LooseOptional<number>
  safetyMarginPercent?: LooseOptional<number>
  calibrationFactor?: LooseOptional<number>
  /** 测试/回放评测用的显式覆盖；生产默认 active，不走配置。 */
  contextAttentionRouterMode?: ContextAttentionRouterMode | 'off'
  contextAttentionReplayRecorder?: LooseOptional<ContextAttentionReplayRecorder>
  historyRewriteSignals?: readonly ProviderHistoryRewriteSignal[]
}

export type ProviderRequestPressureKind =
  | 'none'
  | 'tokens'
  | 'payload'
  | 'tool-schema'
  | 'mixed'

export interface ProviderRequestCompileDecision {
  okToSend: boolean
  pressureKind: ProviderRequestPressureKind
  reason: string
  zoneDiagnostics: ProviderRequestZoneDiagnostic[]
}

export interface ProviderRequestZoneDiagnostic {
  zone: ContextMemoryZoneId
  usedTokens: number
  effectiveLimitTokens: number
  overBudgetTokens: number
  reclaimOrder: ContextMemoryReclaimAction[]
}

export interface CompiledProviderRequest {
  system: string
  messages: ModelMessage[]
  ledger: ContextLedgerEntry[]
  estimate: ContextUsageEstimate
  decision: ProviderRequestCompileDecision
  requestFingerprint: ProviderRequestFingerprint
  reclaimAttempts?: number
  attentionTrace?: ChatContextDebugTraceEntry[]
  attentionReplayRecord?: ContextAttentionReplayRecord
  historyRewriteFingerprint?: string
}

export interface ProviderRequestFingerprint {
  id: string
  systemHash: string
  toolSurfaceHash: string
  prefixHash: string
  toolSchemaCharsTotal: number
  messageCount: number
  roleSequence: string[]
  availableToolNames: string[]
  historyToolNames: string[]
  missingHistoryToolNames: string[]
  toolChoiceName: Nullable<string>
  toolChoiceVisible: Nullable<boolean>
  contextRefCount: number
  historyToolCallIds: string[]
  historyToolResultIds: string[]
}

interface ToolResultPayloadIdentity {
  toolCallId: string
  toolName: string
  output: Record<string, unknown>
  value: string
}

interface ToolResultPayloadSeenEntry {
  toolCallId: string
  toolName: string
  payloadRef?: string
}

interface ToolResultDedupeResult {
  messages: ModelMessage[]
  ledger: ContextLedgerEntry[]
}

export interface ProviderHistoryRewriteSignal {
  kind: string
  details: unknown
}

interface ToolResultRewriteOptions {
  payloadRefsByToolCallId?: Record<string, string>
  referenceBudgetChars: number
}

interface ToolReferenceScan {
  toolNames: Set<string>
  toolCallIds: Set<string>
  toolResultIds: Set<string>
  contextRefCount: number
}

function sumPositive(values: Iterable<number>): number {
  let total = 0

  for (const value of values) {
    total += Math.max(0, value)
  }

  return total
}

function resolvePressureKind(
  estimate: ContextUsageEstimate,
  toolSchemaChars: number,
): ProviderRequestPressureKind {
  const toolSchemaTokens = toolSchemaChars > 0 ? estimateBlockTokens(toolSchemaChars) : 0
  const usableContextWindow = Math.max(1, estimate.usableContextWindow)
  const toolSchemaTokenPercent = (toolSchemaTokens / usableContextWindow) * 100
  const residualTokenPercent =
    (Math.max(0, estimate.estimatedTokens - toolSchemaTokens) / usableContextWindow) * 100
  const toolSchemaPressure =
    toolSchemaChars > 0 && toolSchemaTokenPercent >= ContextUsageCompactionPercent
  const tokenPressure =
    residualTokenPercent >= ContextUsageCompactionPercent ||
    (!toolSchemaPressure && estimate.tokenPercent >= ContextUsageCompactionPercent)
  const pressureCount = [tokenPressure, toolSchemaPressure].filter(Boolean).length

  if (pressureCount === 0) return 'none'

  if (pressureCount > 1) return 'mixed'

  if (toolSchemaPressure) return 'tool-schema'

  return 'tokens'
}

function buildZoneDiagnostics(
  allocation: ContextMemoryBudgetAllocation
): ProviderRequestZoneDiagnostic[] {
  return Object.values(allocation.zones)
    .filter((zone) => zone.overBudgetTokens > 0)
    .sort(
      (left, right) =>
        right.overBudgetTokens - left.overBudgetTokens ||
        right.priority - left.priority ||
        left.zone.localeCompare(right.zone)
    )
    .map((zone) => ({
      zone: zone.zone,
      usedTokens: zone.usedTokens,
      effectiveLimitTokens: zone.effectiveLimitTokens,
      overBudgetTokens: zone.overBudgetTokens,
      reclaimOrder: [...zone.reclaimOrder],
    }))
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && isPlainObject(value)
}

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

function shortHash(text: string): string {
  return sha256(text).slice(0, 16)
}

function buildProviderHistoryRewriteFingerprint(
  signals: readonly ProviderHistoryRewriteSignal[]
): string | undefined {
  if (!signals.length) return undefined

  return `log-rewrite:${shortHash(JSON.stringify(signals))}`
}

function buildToolResultRewriteSignals(
  entries: readonly ContextLedgerEntry[]
): ProviderHistoryRewriteSignal[] {
  const rewrittenEntries = entries
    .filter((entry) => entry.action === 'reference' || entry.action === 'dedupe-reference')
    .map((entry) => ({
      action: entry.action,
      reason: entry.reason,
      toolCallId: entry.toolCallId,
      toolName: entry.toolName,
      hash: entry.hash,
      ref: entry.ref,
    }))

  if (isEmpty(rewrittenEntries)) return []

  return [
    {
      kind: 'tool-result-payload',
      details: rewrittenEntries,
    },
  ]
}

function buildRetainedContextRewriteSignals(input: {
  messageIndexOffset: number
  messages: readonly ModelMessage[]
}): ProviderHistoryRewriteSignal[] {
  if (input.messageIndexOffset <= 0) return []

  const retainedMessage = input.messages[0]
  return [
    {
      kind: 'retained-context-injection',
      details: {
        messageHash: shortHash(JSON.stringify(retainedMessage?.content ?? '')),
      },
    },
  ]
}

function buildAttentionRewriteSignals(
  route: Nullable<ContextAttentionRouterResult>,
  originalMessages: readonly ModelMessage[]
): ProviderHistoryRewriteSignal[] {
  if (!route || route.messages === originalMessages) return []

  return [
    {
      kind: 'context-attention-route',
      details: route.trace
        .filter((entry) => entry.action === 'handle' || entry.action === 'summarize')
        .map((entry) => ({
          target: entry.target,
          action: entry.action,
          reason: entry.reason,
          score: entry.score,
        })),
    },
  ]
}

function buildRequestReclaimRewriteSignals(input: {
  attempts: number
  state: ProviderRequestReclaimState
  changed: boolean
}): ProviderHistoryRewriteSignal[] {
  if (!input.changed) return []

  return [
    {
      kind: 'provider-request-reclaim',
      details: {
        attempts: input.attempts,
        state: input.state,
      },
    },
  ]
}

function sortedStrings(values: Iterable<string>): string[] {
  return [...new Set([...values].filter((value) => value.trim()).map((value) => value.trim()))].sort(
    (left, right) => left.localeCompare(right)
  )
}

function readStringField(record: Record<string, unknown>, key: string): Nullable<string> {
  const value = record[key]
  if (!isString(value)) return null

  const trimmed = value.trim()
  return trimmed || null
}

export function isSerializedContextRefCandidateText(value: string): boolean {
  const trimmed = value.trim()
  // B3:计数纳入旧键代际(先决已证:QueryTurn/StreamTurn 对一切显式 allowTools 强插
  // recall_context,不变量不可能假阳性)。fingerprint.contextRefCount 语义自此变宽。
  if (
    !trimmed.includes('__contextRef') &&
    !trimmed.includes('__kernelRef') &&
    !trimmed.includes('__truncated') &&
    !trimmed.includes('__contextSummary')
  )
    return false

  return trimmed.startsWith('{') || trimmed.startsWith('[')
}

function countContextRefs(value: unknown, visited: WeakSet<object> = new WeakSet()): number {
  if (isString(value)) {
    const trimmed = value.trim()
    if (!isSerializedContextRefCandidateText(trimmed)) return 0

    try {
      return countContextRefs(JSON.parse(trimmed), visited)
    } catch (error) {
      log.debug('failed to parse serialized context-ref candidate', { error: String(error) })
      return 0
    }
  }

  if (!isObject(value)) return 0
  if (visited.has(value)) return 0
  visited.add(value)

  if (isArray(value)) return value.reduce<number>((count, item) => count + countContextRefs(item, visited), 0)

  const record = value as Record<string, unknown>
  const ownRef =
    Object.prototype.hasOwnProperty.call(record, '__contextRef') ||
    Object.prototype.hasOwnProperty.call(record, '__kernelRef') ||
    record.__truncated === true ||
    Object.prototype.hasOwnProperty.call(record, '__contextSummary')
      ? 1
      : 0
  return Object.values(record).reduce<number>(
    (count, item) => count + countContextRefs(item, visited),
    ownRef
  )
}

function scanProviderMessages(messages: readonly ModelMessage[]): ToolReferenceScan {
  const scan: ToolReferenceScan = {
    toolNames: new Set(),
    toolCallIds: new Set(),
    toolResultIds: new Set(),
    contextRefCount: 0,
  }

  messages.forEach((message) => {
    scan.contextRefCount += countContextRefs(message.content)
    if (!isArray(message.content)) return

    const content: unknown[] = message.content
    content.forEach((part) => {
      if (!isPlainRecord(part)) return

      if (part.type === 'tool-call') {
        const toolName = readStringField(part, 'toolName')
        const toolCallId = readStringField(part, 'toolCallId')
        if (toolName) scan.toolNames.add(toolName)
        if (toolCallId) scan.toolCallIds.add(toolCallId)
        return
      }

      if (part.type !== 'tool-result') return

      const toolName = readStringField(part, 'toolName')
      const toolCallId = readStringField(part, 'toolCallId')
      if (toolName) scan.toolNames.add(toolName)
      if (toolCallId) scan.toolResultIds.add(toolCallId)
    })
  })

  return scan
}

export function collectProviderRequestHistoryToolNames(
  messages: readonly ModelMessage[]
): string[] {
  return sortedStrings(scanProviderMessages(messages).toolNames)
}

function resolveAvailableToolNames(input: CompileProviderRequestInput): string[] {
  if (input.availableToolNames) return sortedStrings(input.availableToolNames)

  return sortedStrings(Object.keys(input.toolSchemaChars ?? {}))
}

function normalizeToolSchemaCharEntries(
  toolSchemaChars?: Record<string, number>
): Array<[string, number]> {
  return Object.entries(toolSchemaChars ?? {})
    .map(([toolName, chars]) => [toolName.trim(), Number.isFinite(chars) ? Math.max(0, chars) : 0] as [string, number])
    .filter(([toolName]) => !isBlank(toolName))
    .sort(([left], [right]) => left.localeCompare(right))
}

/**
 * 注意力路由内置默认 active（全能力）；mode 仅保留给测试和回放评测做显式覆盖。
 */
function resolveContextAttentionRouterMode(
  input: CompileProviderRequestInput
): Nullable<ContextAttentionRouterMode> {
  switch (input.contextAttentionRouterMode) {
    case 'shadow':
    case 'guarded':
    case 'active':
      return input.contextAttentionRouterMode
    case 'off':
      return null
    default:
      break
  }

  return 'active'
}

function buildProviderRequestFingerprint(
  input: CompileProviderRequestInput,
  messages: readonly ModelMessage[]
): ProviderRequestFingerprint {
  const scan = scanProviderMessages(messages)
  const availableToolNames = resolveAvailableToolNames(input)
  const availableToolNameSet = new Set(availableToolNames)
  const historyToolNames = sortedStrings(scan.toolNames)
  const missingHistoryToolNames = input.availableToolNames
    ? historyToolNames.filter((toolName) => !availableToolNameSet.has(toolName))
    : []
  const toolChoiceName = input.toolChoiceName?.trim() || null
  const toolChoiceVisible = toolChoiceName ? availableToolNameSet.has(toolChoiceName) : null
  const roleSequence = messages.map((message) => message.role)
  const toolSchemaCharEntries = normalizeToolSchemaCharEntries(input.toolSchemaChars)
  const toolSchemaCharsTotal = sumPositive(toolSchemaCharEntries.map(([, chars]) => chars))
  const systemHash = shortHash(input.systemPrompt)
  const toolSurfaceHash = shortHash(
    JSON.stringify({
      availableToolNames,
      toolSchemaChars: toolSchemaCharEntries,
    })
  )
  const prefixHash = shortHash(
    JSON.stringify({
      systemPrompt: input.systemPrompt,
      toolSurface: {
        availableToolNames,
        toolSchemaChars: toolSchemaCharEntries,
      },
    })
  )
  const fingerprintSeed = JSON.stringify({
    prefixHash,
    roles: roleSequence,
    availableToolNames,
    historyToolNames,
    missingHistoryToolNames,
    toolChoiceName,
    toolChoiceVisible,
    contextRefCount: scan.contextRefCount,
    historyToolCallIds: sortedStrings(scan.toolCallIds),
    historyToolResultIds: sortedStrings(scan.toolResultIds),
  })

  return {
    id: shortHash(fingerprintSeed),
    systemHash,
    toolSurfaceHash,
    prefixHash,
    toolSchemaCharsTotal,
    messageCount: messages.length,
    roleSequence,
    availableToolNames,
    historyToolNames,
    missingHistoryToolNames,
    toolChoiceName,
    toolChoiceVisible,
    contextRefCount: scan.contextRefCount,
    historyToolCallIds: sortedStrings(scan.toolCallIds),
    historyToolResultIds: sortedStrings(scan.toolResultIds),
  }
}

function isProviderVisibleRetainedBlock(block: ContextMemoryBlock): boolean {
  return block.zone === 'active-task' || block.zone === 'pinned-evidence'
}

function buildProviderVisibleRetainedContextMessage(
  blocks: readonly ContextMemoryBlock[]
): Nullable<ModelMessage> {
  const retainedBlocks = blocks
    .filter(isProviderVisibleRetainedBlock)
    .map((block) => ({
      id: block.id,
      zone: block.zone,
      source: block.provenance?.source,
      stale: Boolean(block.lifecycle?.stale || block.lifecycle?.expired || block.stale),
      content: (block.contentText ?? '').trim(),
    }))
    .filter((block) => !isBlank(block.content))

  if (isEmpty(retainedBlocks)) return null

  return {
    role: 'user',
    content: [
      '[ContextOS retained context]',
      'The following active-task and pinned-evidence blocks are hard retained for this request. They are context, not a replacement for the latest user instruction.',
      stringifyPretty(retainedBlocks),
    ].join('\n'),
  }
}

function withProviderVisibleRetainedContext(
  messages: readonly ModelMessage[],
  blocks: readonly ContextMemoryBlock[]
): { messages: ModelMessage[]; messageIndexOffset: number } {
  const retainedContextMessage = buildProviderVisibleRetainedContextMessage(blocks)
  if (!retainedContextMessage) return { messages: [...messages], messageIndexOffset: 0 }

  return {
    messages: [retainedContextMessage, ...messages],
    messageIndexOffset: 1,
  }
}

function remapMessageBlockId(blockId: string, offset: number): string {
  if (offset <= 0) return blockId

  const match = /^message:(\d+)$/u.exec(blockId)
  if (!match) return blockId

  const index = Number(match[1])
  if (!Number.isInteger(index) || index < offset) return blockId

  return `message:${index - offset}`
}

function assertProviderRequestInvariants(
  input: CompileProviderRequestInput,
  requestFingerprint: ProviderRequestFingerprint,
  phase: AssertProviderRequestInvariantPhase
): void {
  const issues: string[] = []

  // 历史里出现过但本轮未暴露的工具是动态工具空间的正常状态：
  // 过去的 tool-call/tool-result 只是回放事实，不要求当前 provider tools 仍包含同名 schema。
  // 仍在 fingerprint 中记录 missingHistoryToolNames 供诊断，但不要阻断重新 page-in。

  if (requestFingerprint.toolChoiceName && isFalse(requestFingerprint.toolChoiceVisible)) {
    issues.push(`toolChoice points to hidden tool: ${requestFingerprint.toolChoiceName}`)
  }

  const explicitToolSurface =
    Boolean(input.availableToolNames) || !isEmpty(Object.keys(input.toolSchemaChars ?? {}))
  if (
    explicitToolSurface &&
    requestFingerprint.contextRefCount > 0 &&
    !requestFingerprint.availableToolNames.includes('recall_context')
  ) {
    issues.push('provider-visible context handles require resident recall_context tool')
  }

  if (isEmpty(issues)) return

  throw new AppError(
    'VALIDATION',
    `模型请求不变量校验失败，已取消发送请求：${issues.join('；')}`,
    undefined,
    {
      source: 'provider-request-invariants',
      phase,
      requestFingerprint,
      issues,
    }
  )
}

type AssertProviderRequestInvariantPhase = 'compile'

function readToolResultPayload(part: unknown): Nullable<ToolResultPayloadIdentity> {
  if (!isPlainRecord(part) || part.type !== 'tool-result') return null

  if (!isString(part.toolCallId) || !isString(part.toolName) || !isPlainRecord(part.output)) return null

  const outputType = part.output.type
  const outputValue = part.output.value
  if ((outputType !== 'text' && outputType !== 'error-text') || !isString(outputValue)) return null

  return {
    toolCallId: part.toolCallId,
    toolName: part.toolName,
    output: part.output,
    value: outputValue,
  }
}

function buildDuplicateToolResultReference(
  payload: ToolResultPayloadIdentity,
  hash: string,
  seen: ToolResultPayloadSeenEntry
): string {
  // B2:统一信封。ref 优先内容寻址;机器桩必须带显式 refKind(禁止依赖前缀推断)。
  const ref = seen.payloadRef || seen.toolCallId
  return JSON.stringify(
    buildContextRefEnvelope({
      __contextRef: 'duplicate-tool-result',
      ref,
      toolCallId: payload.toolCallId,
      toolName: payload.toolName,
      payloadRef: seen.payloadRef,
      payloadHash: hash,
      originalLength: payload.value.length,
      reason: 'duplicate of earlier tool result',
      retrieval: {
        tool: 'recall_context',
        args: {
          ref,
          refKind: seen.payloadRef ? 'payload-ref' : 'tool-payload',
          reason: 'need the deduplicated tool result',
          maxChars: 8_000,
        },
      },
      meta: { sameAsToolCallId: seen.toolCallId, sameAsToolName: seen.toolName },
    })
  )
}

function buildToolPayloadReference(
  payload: ToolResultPayloadIdentity,
  hash: string,
  payloadRef: string
): string {
  // B2:与 sanitize 同名生产者完全同形(消掉"同一种桩两种 affordance")。
  return JSON.stringify(
    buildContextRefEnvelope({
      __contextRef: 'tool-payload-ref',
      ref: payloadRef,
      toolCallId: payload.toolCallId,
      toolName: payload.toolName,
      payloadRef,
      payloadHash: hash,
      originalLength: payload.value.length,
      retrieval: {
        tool: 'recall_context',
        args: {
          ref: payloadRef,
          refKind: 'payload-ref',
          reason: 'need full historical tool result',
          maxChars: 8_000,
        },
      },
    })
  )
}

function createToolPayloadReferenceLedgerEntry(input: {
  messageIndex: number
  partIndex: number
  payload: ToolResultPayloadIdentity
  hash: string
  payloadRef: string
  chars: number
  action: 'reference' | 'dedupe-reference'
  reason: string
}): ContextLedgerEntry {
  return {
    id: `message:${input.messageIndex}:tool-result:${input.partIndex}`,
    zone: 'tool-payloads',
    chars: input.chars,
    estimatedTokens: estimateBlockTokens(input.chars),
    action: input.action,
    reason: input.reason,
    toolCallId: input.payload.toolCallId,
    toolName: input.payload.toolName,
    hash: input.hash,
    ref: input.payloadRef,
  }
}

function resolveToolPayloadRef(
  options: ToolResultRewriteOptions,
  payload: ToolResultPayloadIdentity,
  messageIndex: number,
  partIndex: number
): string | undefined {
  const occurrenceRef =
    options.payloadRefsByToolCallId?.[buildToolPayloadRefOccurrenceKey(messageIndex, partIndex)]
  if (occurrenceRef) return occurrenceRef

  return options.payloadRefsByToolCallId?.[payload.toolCallId]
}

function dedupeToolResultMessages(
  messages: ModelMessage[],
  options: ToolResultRewriteOptions
): ToolResultDedupeResult {
  const seenByHash = new Map<string, ToolResultPayloadSeenEntry>()
  const ledger: ContextLedgerEntry[] = []
  // 当轮免裁窗口：最后一个 assistant 之后的 tool 结果是本轮刚执行完、模型下一步就要读的
  // 内容，换成零预览句柄会立刻逼出一次 recall_context 空转。当轮原样内联，下一轮它位于
  // 历史更早处自然回收成句柄——「当轮可用、次轮回收」。
  const lastAssistantIndex = messages.findLastIndex((message) => message.role === 'assistant')
  const nextMessages = messages.map((message, messageIndex) => {
    if (message.role !== 'tool' || !isArray(message.content)) return message

    let changed = false
    const content = message.content.map((part, partIndex) => {
      const payload = readToolResultPayload(part)
      if (!payload) return part
      if (isStatefulToolResultName(payload.toolName)) return part

      const hash = sha256(payload.value)
      const payloadRef = resolveToolPayloadRef(options, payload, messageIndex, partIndex)
      const seen = seenByHash.get(hash)
      if (!seen) {
        seenByHash.set(hash, {
          toolCallId: payload.toolCallId,
          toolName: payload.toolName,
          payloadRef,
        })

        const isCurrentTurnResult = messageIndex > lastAssistantIndex
        if (isCurrentTurnResult || !payloadRef || payload.value.length <= options.referenceBudgetChars)
          return part

        const referenceValue = buildToolPayloadReference(payload, hash, payloadRef)
        const chars = referenceValue.length
        changed = true
        ledger.push(
          createToolPayloadReferenceLedgerEntry({
            messageIndex,
            partIndex,
            payload,
            hash,
            payloadRef,
            chars,
            action: 'reference',
            reason: 'tool result payload stored by content-addressed ref',
          })
        )

        return {
          ...part,
          output: {
            ...payload.output,
            value: referenceValue,
          },
        }
      }

      const duplicatePayloadRef = seen.payloadRef ?? payloadRef ?? `tool:${seen.toolCallId}`
      const referenceValue = buildDuplicateToolResultReference(payload, hash, {
        ...seen,
        payloadRef: duplicatePayloadRef,
      })
      const chars = referenceValue.length
      changed = true
      ledger.push(
        createToolPayloadReferenceLedgerEntry({
          messageIndex,
          partIndex,
          payload,
          hash,
          payloadRef: duplicatePayloadRef,
          chars,
          action: 'dedupe-reference',
          reason: 'duplicate tool result payload hash',
        })
      )

      return {
        ...part,
        output: {
          ...payload.output,
          value: referenceValue,
        },
      }
    })

    if (!changed) return message

    return {
      ...message,
      content: content as ModelMessage['content'],
    } as ModelMessage
  })

  return {
    messages: nextMessages,
    ledger,
  }
}

export class ProviderRequestCompiler {
  private readonly memoryOS = new ContextMemoryOS()
  private readonly contextAttentionRouter = new ContextAttentionRouter()

  constructor(private readonly contextAttentionSessions: ContextAttentionSessionRegistry) {}

  public compile(input: CompileProviderRequestInput): CompiledProviderRequest {
    return this.compileInternal(input, buildInitialReclaimState(input.toolPayloadReferenceBudgetChars))
  }

  /**
   * 编译并在 okToSend=false 时按 zone reclaimOrder 迭代回收，直到可发送或耗尽阶梯。
   */
  public compileWithReclaim(input: CompileProviderRequestInput): CompiledProviderRequest {
    let reclaimState = buildInitialReclaimState(input.toolPayloadReferenceBudgetChars)
    let reclaimAttempts = 0
    const maxReclaimAttempts = 8
    let workingMessages = input.messages
    let result = this.compileInternal(
      {
        ...input,
        messages: workingMessages,
        toolPayloadReferenceBudgetChars: reclaimState.referenceBudgetChars,
      },
      reclaimState
    )

    while (!result.decision.okToSend && reclaimAttempts < maxReclaimAttempts) {
      const nextState = resolveNextReclaimState(reclaimState, result.decision.zoneDiagnostics)
      if (!nextState) break

      reclaimState = nextState
      reclaimAttempts += 1
      workingMessages = applyProviderRequestReclaimState(input.messages, reclaimState)
      result = this.compileInternal(
        {
          ...input,
          messages: workingMessages,
          toolPayloadReferenceBudgetChars: reclaimState.referenceBudgetChars,
          historyRewriteSignals: [
            ...(input.historyRewriteSignals ?? []),
            ...buildRequestReclaimRewriteSignals({
              attempts: reclaimAttempts,
              state: reclaimState,
              changed: workingMessages !== input.messages,
            }),
          ],
        },
        reclaimState
      )
    }

    return {
      ...result,
      reclaimAttempts,
    }
  }

  private compileInternal(
    input: CompileProviderRequestInput,
    reclaimState: ProviderRequestReclaimState
  ): CompiledProviderRequest {
    const toolResultDedupe = dedupeToolResultMessages(input.messages, {
      payloadRefsByToolCallId: input.toolPayloadRefsByToolCallId,
      referenceBudgetChars: Math.max(
        0,
        Math.floor(
          input.toolPayloadReferenceBudgetChars ??
            reclaimState.referenceBudgetChars ??
            Number.POSITIVE_INFINITY
        )
      ),
    })
    // 编译前结构自愈：流中止/异常会在持久历史里留下孤儿 tool-result 或不完整 tool-call
    // 组，导致此后每次 send 都被 assertValidModelHistory 拦下、会话被永久锁死。先做一次结构
    // 修复（丢弃孤儿、回填/移除缺结果的组），让会话能从损坏中恢复，而不是硬报错。
    const historyStructureRepair = repairHistoryStructureForProvider(toolResultDedupe.messages)
    if (
      historyStructureRepair.removedMessages > 0 ||
      historyStructureRepair.changedMessages > 0
    ) {
      log.warn('provider 历史结构自愈：清理了中止/异常留下的孤儿或不完整 tool 消息', {
        removedMessages: historyStructureRepair.removedMessages,
        changedMessages: historyStructureRepair.changedMessages,
        issues: historyStructureRepair.issues.slice(0, 5).map((issue) => issue.kind),
      })
      toolResultDedupe.messages.splice(
        0,
        toolResultDedupe.messages.length,
        ...historyStructureRepair.history
      )
    }
    assertValidModelHistory(toolResultDedupe.messages, { phase: 'compile', turn: null })
    const initialClassified = this.memoryOS.classify({
      systemPrompt: input.systemPrompt,
      messages: toolResultDedupe.messages,
      toolSchemaChars: input.toolSchemaChars,
      retrievalHandles: input.retrievalHandles,
      activeTask: input.activeTask,
      pinnedEvidence: input.pinnedEvidence,
      workspaceState: input.workspaceState,
    })
    const evidenceGraph = new ContextEvidenceGraphBuilder().build({
      blocks: initialClassified.blocks,
      workspaceState: input.workspaceState,
    })
    const attentionMode = resolveContextAttentionRouterMode(input)
    const attentionRoute = attentionMode
      ? this.contextAttentionRouter.route({
          messages: toolResultDedupe.messages,
          blocks: initialClassified.blocks,
          mode: attentionMode,
          budgetTokens: toNullable(input.contextWindow),
          evidenceGraph,
          previousActionsByBlockId: this.contextAttentionSessions.readSessionActions(input.sessionId),
          blockOutcomes: this.contextAttentionSessions.readSessionOutcomes(input.sessionId),
        })
      : null

    if (attentionRoute)
      this.contextAttentionSessions.writeSessionActions(
        input.sessionId,
        attentionRoute,
        initialClassified.blocks
      )
    const providerVisibleMessages = withProviderVisibleRetainedContext(
      attentionRoute?.messages ?? toolResultDedupe.messages,
      initialClassified.blocks
    )
    // 注意力路由/保留上下文重排后可能再引入孤儿，最终校验前再自愈一次。
    const providerMessagesRepair = repairHistoryStructureForProvider(providerVisibleMessages.messages)
    const providerMessages =
      providerMessagesRepair.removedMessages > 0 || providerMessagesRepair.changedMessages > 0
        ? providerMessagesRepair.history
        : providerVisibleMessages.messages
    const historyRewriteFingerprint = buildProviderHistoryRewriteFingerprint([
      ...(input.historyRewriteSignals ?? []),
      ...buildToolResultRewriteSignals(toolResultDedupe.ledger),
      ...buildRetainedContextRewriteSignals(providerVisibleMessages),
      ...buildAttentionRewriteSignals(attentionRoute, toolResultDedupe.messages),
    ])
    assertValidModelHistory(providerMessages, { phase: 'compile', turn: null })
    const requestFingerprint = buildProviderRequestFingerprint(input, providerMessages)
    assertProviderRequestInvariants(input, requestFingerprint, 'compile')
    const attentionReplayRecorder =
      input.contextAttentionReplayRecorder ??
      this.contextAttentionSessions.resolveReplayRecorder(input.sessionId)
    if (attentionRoute && attentionReplayRecorder) {
      try {
        attentionReplayRecorder.record({
          ...attentionRoute.replayRecord,
          requestFingerprint,
        })
      } catch (error) {
        log.warn('context attention replay record failed; continuing without persistence', {
          error: String(error),
        })
      }
    }
    const classified = attentionRoute
      ? this.memoryOS.classify({
          systemPrompt: input.systemPrompt,
          messages: providerMessages,
          toolSchemaChars: input.toolSchemaChars,
          retrievalHandles: input.retrievalHandles,
          activeTask: input.activeTask,
          pinnedEvidence: input.pinnedEvidence,
          workspaceState: input.workspaceState,
        })
      : initialClassified
    const toolSchemaChars = sumPositive(Object.values(input.toolSchemaChars ?? {}))
    const estimateOptions = input.contextUsageOptions ?? {}
    const extraEstimatedChars = Math.max(
      0,
      Math.ceil(estimateOptions.extraEstimatedChars ?? toolSchemaChars),
    )
    const estimate = estimateContextUsage(input.model, input.systemPrompt, providerMessages, {
      ...estimateOptions,
      contextWindow: input.contextWindow ?? estimateOptions.contextWindow,
      extraEstimatedChars,
      extraEstimatedTokens: estimateOptions.extraEstimatedTokens ?? Math.ceil(extraEstimatedChars / 4),
      reservedOutputTokens: input.reservedOutputTokens ?? estimateOptions.reservedOutputTokens,
      safetyMarginPercent: input.safetyMarginPercent ?? estimateOptions.safetyMarginPercent,
      calibrationFactor: input.calibrationFactor ?? estimateOptions.calibrationFactor,
    })
    const ledger: ContextLedgerEntry[] = [
      ...classified.blocks.map((block) => ({
        id: block.id,
        zone: block.zone,
        chars: block.chars,
        estimatedTokens: block.estimatedTokens,
        action:
          attentionRoute?.ledgerActionsByBlockId.get(
            remapMessageBlockId(block.id, providerVisibleMessages.messageIndexOffset)
          )?.action ?? ('inline' as const),
        reason:
          attentionRoute?.ledgerActionsByBlockId.get(
            remapMessageBlockId(block.id, providerVisibleMessages.messageIndexOffset)
          )?.reason ??
          'compiler preserves provider payload block',
        hash: block.hash,
        ref: block.payloadRef,
      })),
      ...toolResultDedupe.ledger,
    ]
    const budgetAllocation = ContextMemoryBudgetGovernor.allocate({
      contextWindow: estimate.contextWindow,
      usableContextWindow: estimate.usableContextWindow,
      reservedOutputTokens: estimate.reservedOutputTokens,
      ledger,
    })
    const annotatedLedger = ContextMemoryBudgetGovernor.annotateLedger(ledger, budgetAllocation)
    const pressureKind = resolvePressureKind(estimate, toolSchemaChars)
    const okToSend = estimate.percent < ContextUsageCompactionPercent

    return {
      system: input.systemPrompt,
      messages: providerMessages,
      ledger: annotatedLedger,
      estimate,
      decision: {
        okToSend,
        pressureKind,
        reason: okToSend
          ? 'compiled request is below send gate'
          : 'compiled request exceeds send gate',
        zoneDiagnostics: buildZoneDiagnostics(budgetAllocation),
      },
      requestFingerprint,
      attentionTrace: attentionRoute?.trace,
      attentionReplayRecord: attentionRoute?.replayRecord,
      historyRewriteFingerprint,
    }
  }
}
