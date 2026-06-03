import type { ModelMessage } from 'ai'

import type { RunProfileId, RunProfileSelectionId } from '@velaros/core/types'

import { RunProfileDefinitions } from '../RunProfile'

import type {
  AgentRunPlan,
  AgentRuntimePlan,
  PromptRunPlan,
  RecoveryRunPlan,
  ToolPageFault,
  VerificationRunPlan,
} from './AgentRunPlan'
import { createAgentRunPlanLedgerEntry } from './AgentRunPlanLedger'
import { planCapabilityRun, type PlanCapabilityRunInput } from './CapabilityRunPlanner'
import { planContextRun } from './ContextRunPlanner'
import { buildIntentLedger, planAgentIntent } from './IntentPlanner'
import { planRecoveryRun, type WorkspaceEvidenceSnapshot } from './RecoveryRunPlanner'

export interface BuildAgentRunPlanInput
  extends Omit<PlanCapabilityRunInput, 'messages' | 'runProfile' | 'toolSchemaCharBudget'> {
  history: ModelMessage[]
  roleRuntime: AgentRuntimePlan
  requestedRunProfile: RunProfileSelectionId
  workspaceEvidenceSnapshot?: WorkspaceEvidenceSnapshot
}

function buildPromptRunPlan(input: {
  runProfile: RunProfileId
  bootstrapReminder?: string
  pageFaults?: readonly ToolPageFault[]
  recovery?: RecoveryRunPlan
}): PromptRunPlan {
  const runProfileDefinition = RunProfileDefinitions[input.runProfile]
  const maxSystemPromptChars = runProfileDefinition.budget.maxSystemPromptChars
  const internalReminders: PromptRunPlan['internalReminders'] = []
  if (input.bootstrapReminder) {
    internalReminders.push({
      id: 'tool-space-bootstrap-before-model',
      phase: 'before-model',
      reason: 'capability planner requires tool-space discovery',
      text: input.bootstrapReminder,
      dedupeKey: 'tool-space-bootstrap',
    })
  }

  const pageFaultReminder = buildCapabilityPageFaultReminder({
    pageFaults: input.pageFaults ?? [],
    recovery: input.recovery,
  })
  if (pageFaultReminder) {
    internalReminders.push({
      id: 'capability-page-fault-before-model',
      phase: 'before-model',
      reason: 'capability planner detected an unrecovered page fault',
      text: pageFaultReminder,
      dedupeKey: 'capability-page-fault',
    })
  }
  const staleEvidenceReminder = buildStaleEvidenceReminder(input.recovery)
  if (staleEvidenceReminder) {
    internalReminders.push({
      id: 'stale-workspace-evidence-before-model',
      phase: 'before-model',
      reason: 'recovery planner detected stale workspace evidence',
      text: staleEvidenceReminder,
      dedupeKey: 'stale-workspace-evidence',
    })
  }

  const prompt: PromptRunPlan = {
    runProfile: input.runProfile,
    internalReminders,
  }

  if (typeof maxSystemPromptChars === 'number' && Number.isFinite(maxSystemPromptChars)) {
    prompt.promptBudget = {
      profile: input.runProfile,
      maxChars: maxSystemPromptChars,
    }
  }

  return prompt
}

function buildStaleEvidenceReminder(recovery?: RecoveryRunPlan): Nullable<string> {
  if (recovery?.staleEvidence.action !== 'reread-workspace') {
    return null
  }

  return '[系统] Workspace evidence stale：已有工作区证据在后续变更后可能过期。本轮继续前必须重新读取相关文件、diff 或搜索结果；不要基于旧 evidence 下结论。'
}

function buildCapabilityPageFaultReminder(input: {
  pageFaults: readonly ToolPageFault[]
  recovery?: RecoveryRunPlan
}): Nullable<string> {
  if (input.pageFaults.length === 0 || !input.recovery) {
    return null
  }

  const faultText = input.pageFaults
    .map((fault) => {
      const categoryText = fault.categoryId ? `，category=${fault.categoryId}` : ''
      return `${fault.toolName}(${fault.reason}${categoryText}, recovery=${fault.recoveryHint})`
    })
    .join('；')
  const action = input.recovery.missingCapability.action
  const needsToolSpaceAdjustment = input.pageFaults.some(
    (fault) => fault.recoveryHint === 'page-out-other-tools'
  )
  const actionText =
    action === 'stop'
      ? '当前角色或工具边界无法恢复该缺页。不要用现有工具凑答案；直接说明无法继续，并指出需要调整角色允许工具或工具空间边界。'
      : action === 'request-user-action'
        ? '需要用户动作或授权后再继续。'
        : action === 'read-page'
          ? '先读取对应工具页确认依赖和 schema。'
          : needsToolSpaceAdjustment
            ? '先用 tool_replace page-out 暂时不需要的工具腾出工具空间，再重新 page-in 或发现目标能力。'
          : '先重新发现或调整工具空间后再继续。'

  return `[系统] Capability page fault：${faultText}。恢复策略：${action}。${actionText}`
}

function buildVerificationRunPlan(input: {
  requiresEvidence: boolean
  requiresWorkspaceRead: boolean
  requiresMutation: boolean
  requiresVerification: boolean
}): VerificationRunPlan {
  const minimumActions: VerificationRunPlan['minimumActions'] = []
  if (input.requiresWorkspaceRead) {
    minimumActions.push('read-workspace')
  }
  if (input.requiresMutation) {
    minimumActions.push('inspect-diff')
  }
  if (input.requiresVerification) {
    minimumActions.push('run-targeted-tests')
  }

  return {
    evidenceRequired: input.requiresEvidence,
    minimumActions,
    finishingGate: input.requiresVerification ? 'auto-verify' : 'none',
  }
}

function buildAgentRunPlan(input: BuildAgentRunPlanInput): AgentRunPlan {
  const intent = planAgentIntent({ messages: input.history })
  const context = planContextRun({
    model: input.roleRuntime.model,
    contextWindow: input.roleRuntime.contextWindow,
    toolSchemaChars: input.toolSchemaChars,
  })
  const capabilities = planCapabilityRun({
    ...input,
    messages: input.history,
    runProfile: input.roleRuntime.runProfile,
    toolSchemaCharBudget: context.toolSchemaCharBudget,
  })
  const recovery = planRecoveryRun({
    forcedToolChoice: capabilities.forcedToolChoice,
    pageFaults: capabilities.pageFaults,
    requiresWorkspaceEvidence: intent.requiresWorkspaceRead,
    workspaceEvidenceSnapshot: input.workspaceEvidenceSnapshot,
  })
  const prompt = buildPromptRunPlan({
    runProfile: input.roleRuntime.runProfile,
    bootstrapReminder: capabilities.bootstrapReminder,
    pageFaults: capabilities.pageFaults,
    recovery,
  })
  const verification = buildVerificationRunPlan(intent)
  const ledger = [
    ...buildIntentLedger(intent),
    createAgentRunPlanLedgerEntry({
      source: 'context',
      action: 'allocate-zones',
      reason: 'ContextOS zone allocation created for this turn',
      details: {
        contextWindow: context.contextWindow,
        usableContextWindow: context.usableContextWindow,
        toolSchemaCharBudget: context.toolSchemaCharBudget,
      },
    }),
    createAgentRunPlanLedgerEntry({
      source: 'capability',
      action: capabilities.forcedToolChoice ? 'force-discovery' : 'resolve-resident-tools',
      reason: capabilities.forcedToolChoice
        ? 'capability planner selected a discovery tool'
        : 'capability planner resolved resident tools without forced discovery',
      details: {
        forcedToolChoice: capabilities.forcedToolChoice,
        requestedCategories: capabilities.requestedCategories,
        residentToolCount: capabilities.residentToolNames.length,
        droppedToolCount: capabilities.droppedToolNames.length,
        pageFaultCount: capabilities.pageFaults.length,
        pageFaults: capabilities.pageFaults,
      },
    }),
    ...(capabilities.pageFaults.length > 0
      ? [
          createAgentRunPlanLedgerEntry({
            source: 'recovery',
            action: `missing-capability-${recovery.missingCapability.action}`,
            reason: 'recovery planner selected a missing capability action',
            details: {
              action: recovery.missingCapability.action,
              pageFaults: capabilities.pageFaults,
            },
          }),
        ]
      : []),
    ...(recovery.staleEvidence.action === 'reread-workspace'
      ? [
          createAgentRunPlanLedgerEntry({
            source: 'recovery',
            action: 'stale-evidence-reread-workspace',
            reason: 'workspace evidence is stale after later workspace changes',
            details: {
              action: recovery.staleEvidence.action,
              workspaceEvidenceSnapshot: input.workspaceEvidenceSnapshot,
            },
          }),
        ]
      : []),
  ]

  return {
    id: `agent-run-plan:${input.turn}`,
    turn: input.turn,
    intent,
    runtime: input.roleRuntime,
    capabilities,
    context,
    prompt,
    recovery,
    verification,
    ledger,
  }
}

export { buildAgentRunPlan }
