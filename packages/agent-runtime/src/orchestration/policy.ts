import { logRuntime } from '@velaros/core/logger'
import type { ToolCategoryId } from '@velaros/core/types'

import {
  allowToolInPhase,
  isOrchestratorPolicyActive,
  type PhaseToolDecision,
  resolveToolEffect,
} from './tool-effects'
import type {
  OrchestratorPolicyTool,
  OrchestratorPolicyToolContext,
  OrchestratorRuntimeSnapshot,
  ToolEffectDescriptor,
} from './types'

export interface OrchestratorToolPolicyInput {
  toolCallId: string
  toolName: string
  tool: OrchestratorPolicyTool
  args: Record<string, unknown>
  toolContext: OrchestratorPolicyToolContext
  categoryId?: LooseOptional<ToolCategoryId>
  snapshot?: LooseOptional<OrchestratorRuntimeSnapshot>
}

export interface OrchestratorToolPolicyEvaluation {
  snapshot: Nullable<OrchestratorRuntimeSnapshot>
  effect: ToolEffectDescriptor
  decision: PhaseToolDecision
}

export function evaluateOrchestratorToolPolicy(
  input: OrchestratorToolPolicyInput
): OrchestratorToolPolicyEvaluation {
  const effect = resolveToolEffect({
    toolName: input.toolName,
    tool: input.tool,
    args: input.args,
    ctx: input.toolContext,
    categoryId: input.categoryId,
    snapshot: input.snapshot,
  })
  const decision = allowToolInPhase({
    toolName: input.toolName,
    effect,
    snapshot: input.snapshot,
  })
  return {
    snapshot: (isPresent(input.snapshot) ? input.snapshot : null),
    effect,
    decision,
  }
}

export function evaluateAndRecordOrchestratorToolPolicy(
  input: OrchestratorToolPolicyInput
): OrchestratorToolPolicyEvaluation {
  const evaluation = evaluateOrchestratorToolPolicy(input)
  recordOrchestratorToolTrace({
    toolCallId: input.toolCallId,
    toolName: input.toolName,
    toolContext: input.toolContext,
    snapshot: evaluation.snapshot,
    effect: evaluation.effect,
    allowed: evaluation.decision.allowed,
    reason: evaluation.decision.reason,
  })
  return evaluation
}

export function recordOrchestratorToolTrace(input: {
  toolCallId: string
  toolName: string
  toolContext: OrchestratorPolicyToolContext
  snapshot: Nullable<OrchestratorRuntimeSnapshot>
  effect: ToolEffectDescriptor
  allowed: boolean
  reason: string
}): void {
  const snapshot = input.snapshot
  if (!snapshot || !isOrchestratorPolicyActive(snapshot)) {
    return
  }

  try {
    input.toolContext.orchestrator?.recordTrace?.({
      toolCallId: input.toolCallId,
      toolName: input.toolName,
      phase: snapshot.phase,
      phaseRunId: snapshot.phaseRunId,
      workUnitId: snapshot.workUnitId,
      effect: input.effect,
      allowed: input.allowed,
      reason: input.reason,
      redacted: true,
      truncated: false,
      recordedAt: new Date().toISOString(),
    })
  } catch (err) {
    logRuntime.tag('OrchestratorPolicyCore').warn('failed to record orchestrator trace', {
      toolName: input.toolName,
      error: err,
    })
  }
}
