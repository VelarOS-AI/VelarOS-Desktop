import type { RunProfileId } from '@velaros/core/types'

import { RunProfileDefinitions } from '../RunProfile'

import type { PromptRunPlan, RecoveryRunPlan, ToolPageFault } from './AgentRunPlan'

export interface BuildPromptRunPlanInput {
  runProfile: RunProfileId
  bootstrapReminder?: string
  pageFaults?: readonly ToolPageFault[]
  recovery?: RecoveryRunPlan
}

class PromptRunPlanner {
  public build(input: BuildPromptRunPlanInput): PromptRunPlan {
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

    const pageFaultReminder = this.buildCapabilityPageFaultReminder({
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
    const staleEvidenceReminder = this.buildStaleEvidenceReminder(input.recovery)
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

  private buildStaleEvidenceReminder(recovery?: RecoveryRunPlan): Nullable<string> {
    if (recovery?.staleEvidence.action !== 'reread-workspace') {
      return null
    }

    return '[系统] Workspace evidence stale：已有工作区证据在后续变更后可能过期。本轮继续前必须重新读取相关文件、diff 或搜索结果；不要基于旧 evidence 下结论。'
  }

  private buildCapabilityPageFaultReminder(input: {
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
}

const promptRunPlanner = new PromptRunPlanner()

export { promptRunPlanner, PromptRunPlanner }
