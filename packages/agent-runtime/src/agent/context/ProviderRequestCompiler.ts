import { createHash } from 'node:crypto'

import type { ModelMessage } from 'ai'

import {
  ContextUsageCompactionPercent,
  type ContextUsageEstimate,
  estimateContextUsage,
  type EstimateContextUsageOptions,
} from '@velaros/core/utils/contextUsage'

import { assertValidModelHistory } from '../history/validate'

import { type ContextLedgerEntry,estimateBlockTokens } from './ContextLedger'
import {
  type ContextMemoryBudgetAllocation,
  ContextMemoryBudgetGovernor,
} from './ContextMemoryBudgetGovernor'
import { ContextMemoryOS, type ContextMemoryRetrievalHandleInput } from './ContextMemoryOS'
import type {
  ContextMemoryReclaimAction,
  ContextMemoryZoneId,
} from './ContextMemoryZones'
import {
  applyProviderRequestReclaimState,
  buildInitialReclaimState,
  type ProviderRequestReclaimState,
  resolveNextReclaimState,
} from './ProviderRequestReclaim'

export interface CompileProviderRequestInput {
  model: string
  systemPrompt: string
  messages: ModelMessage[]
  toolSchemaChars?: Record<string, number>
  toolPayloadRefsByToolCallId?: Record<string, string>
  toolPayloadReferenceBudgetChars?: LooseOptional<number>
  retrievalHandles?: ContextMemoryRetrievalHandleInput[]
  contextUsageOptions?: EstimateContextUsageOptions
  contextWindow?: LooseOptional<number>
  reservedOutputTokens?: LooseOptional<number>
  safetyMarginPercent?: LooseOptional<number>
  calibrationFactor?: LooseOptional<number>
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
  reclaimAttempts?: number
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

interface ToolResultRewriteOptions {
  payloadRefsByToolCallId?: Record<string, string>
  referenceBudgetChars: number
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
  return JSON.stringify({
    __contextRef: 'duplicate-tool-result',
    sameAsToolCallId: seen.toolCallId,
    sameAsToolName: seen.toolName,
    payloadRef: seen.payloadRef,
    payloadHash: hash,
    originalToolCallId: payload.toolCallId,
    originalLength: payload.value.length,
  })
}

function buildToolPayloadReference(
  payload: ToolResultPayloadIdentity,
  hash: string,
  payloadRef: string
): string {
  return JSON.stringify({
    __contextRef: 'tool-payload-ref',
    toolCallId: payload.toolCallId,
    toolName: payload.toolName,
    payloadRef,
    payloadHash: hash,
    originalLength: payload.value.length,
  })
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

function dedupeToolResultMessages(
  messages: ModelMessage[],
  options: ToolResultRewriteOptions
): ToolResultDedupeResult {
  const seenByHash = new Map<string, ToolResultPayloadSeenEntry>()
  const ledger: ContextLedgerEntry[] = []
  const nextMessages = messages.map((message, messageIndex) => {
    if (message.role !== 'tool' || !isArray(message.content)) return message

    let changed = false
    const content = message.content.map((part, partIndex) => {
      const payload = readToolResultPayload(part)
      if (!payload) return part

      const hash = sha256(payload.value)
      const payloadRef = options.payloadRefsByToolCallId?.[payload.toolCallId]
      const seen = seenByHash.get(hash)
      if (!seen) {
        seenByHash.set(hash, {
          toolCallId: payload.toolCallId,
          toolName: payload.toolName,
          payloadRef,
        })

        if (!payloadRef || payload.value.length <= options.referenceBudgetChars) return part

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
    assertValidModelHistory(toolResultDedupe.messages, { phase: 'compile', turn: null })
    const classified = this.memoryOS.classify({
      systemPrompt: input.systemPrompt,
      messages: toolResultDedupe.messages,
      toolSchemaChars: input.toolSchemaChars,
      retrievalHandles: input.retrievalHandles,
    })
    const toolSchemaChars = sumPositive(Object.values(input.toolSchemaChars ?? {}))
    const estimateOptions = input.contextUsageOptions ?? {}
    const extraEstimatedChars = Math.max(
      0,
      Math.ceil(estimateOptions.extraEstimatedChars ?? toolSchemaChars),
    )
    const estimate = estimateContextUsage(input.model, input.systemPrompt, toolResultDedupe.messages, {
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
        action: 'inline' as const,
        reason: 'compiler preserves provider payload block',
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
      messages: toolResultDedupe.messages,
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
    }
  }
}
