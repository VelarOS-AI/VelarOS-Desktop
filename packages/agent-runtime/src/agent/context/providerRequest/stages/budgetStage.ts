/**
 * Ring 1 stage ⑥——budget 钳制。
 *
 * 估算上下文用量 → 用注意力账目 + 去重账目拼 zone 账本 → ContextMemoryBudgetGovernor 分配 zone
 * 预算并标注 → 解析压力类型与 okToSend 门。okToSend=false 时由 compileWithReclaim 驱动回收阶梯
 * （stage ④）再压。压缩水位数学（`ContextUsageCompactionPercent` 等）住在 core/contextUsage，
 * 本 stage 一克不动。
 */
import type { ModelMessage } from 'ai'

import {
  ContextUsageCompactionPercent,
  type ContextUsageEstimate,
  estimateContextUsage,
} from '@velaros/core/utils/contextUsage'

import type { ContextAttentionRouterResult } from '../../ContextAttentionRouter'
import {
  type ContextLedgerEntry,
  type ContextMemoryBlock,
  estimateBlockTokens,
} from '../../ContextLedger'
import {
  type ContextMemoryBudgetAllocation,
  ContextMemoryBudgetGovernor,
} from '../../ContextMemoryBudgetGovernor'
import type {
  CompileProviderRequestInput,
  ProviderRequestCompileDecision,
  ProviderRequestPressureKind,
  ProviderRequestZoneDiagnostic,
} from '../../ProviderRequestCompiler'
import { sumPositive } from '../messageScan'

import { remapMessageBlockId } from './retainedContextStage'

/** 区分令牌压力与工具 schema 压力，混合两者为 mixed。 */
export function resolvePressureKind(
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

/** 只报超预算 zone，按超额/优先级/名称稳定排序，供诊断与回收阶梯决策。 */
export function buildZoneDiagnostics(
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

/** 估算 + 拼账本 + 分配预算 + 解析压力与 okToSend 门，产出请求的估算 / 账本 / 决策。 */
export function runBudgetStage(params: {
  input: CompileProviderRequestInput
  providerMessages: ModelMessage[]
  classifiedBlocks: readonly ContextMemoryBlock[]
  attentionRoute: Nullable<ContextAttentionRouterResult>
  messageIndexOffset: number
  dedupeLedger: readonly ContextLedgerEntry[]
}): {
  estimate: ContextUsageEstimate
  ledger: ContextLedgerEntry[]
  decision: ProviderRequestCompileDecision
} {
  const toolSchemaChars = sumPositive(Object.values(params.input.toolSchemaChars ?? {}))
  const estimateOptions = params.input.contextUsageOptions ?? {}
  const extraEstimatedChars = Math.max(
    0,
    Math.ceil(estimateOptions.extraEstimatedChars ?? toolSchemaChars),
  )
  const estimate = estimateContextUsage(
    params.input.model,
    params.input.systemPrompt,
    params.providerMessages,
    {
      ...estimateOptions,
      contextWindow: params.input.contextWindow ?? estimateOptions.contextWindow,
      extraEstimatedChars,
      extraEstimatedTokens: estimateOptions.extraEstimatedTokens ?? Math.ceil(extraEstimatedChars / 4),
      reservedOutputTokens: params.input.reservedOutputTokens ?? estimateOptions.reservedOutputTokens,
      safetyMarginPercent: params.input.safetyMarginPercent ?? estimateOptions.safetyMarginPercent,
      calibrationFactor: params.input.calibrationFactor ?? estimateOptions.calibrationFactor,
    }
  )
  const ledger: ContextLedgerEntry[] = [
    ...params.classifiedBlocks.map((block) => ({
      id: block.id,
      zone: block.zone,
      chars: block.chars,
      estimatedTokens: block.estimatedTokens,
      action:
        params.attentionRoute?.ledgerActionsByBlockId.get(
          remapMessageBlockId(block.id, params.messageIndexOffset)
        )?.action ?? ('inline' as const),
      reason:
        params.attentionRoute?.ledgerActionsByBlockId.get(
          remapMessageBlockId(block.id, params.messageIndexOffset)
        )?.reason ??
        'compiler preserves provider payload block',
      hash: block.hash,
      ref: block.payloadRef,
    })),
    ...params.dedupeLedger,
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
    estimate,
    ledger: annotatedLedger,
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
