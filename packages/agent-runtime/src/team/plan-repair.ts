import type {
  IntentEnvelope,
  PlanGraphPatch,
  PlanTaskNode,
  StructuredTaskResult,
  ThinkingDepth,
} from '@velaros/core/types'

import type { TeamPlanNodes } from './plan-node'

class TeamPlanRepair {
  constructor(private readonly nodeFactory: TeamPlanNodes) {}

  public buildRepairPatch(
    intent: IntentEnvelope,
    failedNode: PlanTaskNode,
    failedResult: StructuredTaskResult,
    budgetClass: ThinkingDepth
  ): PlanGraphPatch {
    const repairTarget = failedNode.repairWorkspaceTarget ?? failedNode.workspaceTarget
    const repairWorker = intent.workflowType === 'system-task' ? 'executor' : 'coder'
    const verifyWorker =
      failedNode.workerType === 'browser'
        ? 'browser'
        : intent.workflowType === 'system-task'
          ? 'executor'
          : 'verifier'
    const verifyWriteScope = failedNode.workerType === 'browser' ? failedNode.writeScope : null
    const repairNode = this.nodeFactory.createNode({
      id: `${failedNode.id}-repair`,
      title: '修复验证失败',
      objective: [
        `上一轮验证未通过，请先修复问题再继续。`,
        `失败摘要：${failedResult.summary}`,
        !failedResult.openIssues.isEmpty ? `已知问题：${failedResult.openIssues.join('；')}` : null,
      ]
        .filter(Boolean)
        .join('\n'),
      kind: 'mutate',
      workerType: repairWorker,
      allowedCapabilities:
        intent.workflowType === 'system-task'
          ? ['office', 'system-control', 'workspace-inspect', 'workspace-execute']
          : ['workspace-inspect', 'workspace-edit', 'workspace-execute'],
      writeScope: intent.workflowType === 'system-task' ? 'system' : 'workspace',
      workspaceTarget: repairTarget,
      retryMaxAttempts: 1,
      replanOnFailure: false,
    })
    const verifyNode = this.nodeFactory.createNode({
      id: `${failedNode.id}-reverify`,
      title: '重新验证',
      objective: '在修复后重新运行必要验证，并明确说明结果。',
      kind: 'verify',
      workerType: verifyWorker,
      dependsOn: [repairNode.id],
      allowedCapabilities:
        failedNode.workerType === 'browser'
          ? failedNode.allowedCapabilities
          : intent.workflowType === 'system-task'
            ? ['system-control', 'workspace-inspect', 'workspace-execute']
            : ['workspace-inspect', 'workspace-execute'],
      writeScope: verifyWriteScope,
      workspaceTarget: failedNode.workspaceTarget,
      repairWorkspaceTarget: repairTarget,
      retryMaxAttempts: 1,
      replanOnFailure: false,
    })

    return {
      taskNodes: [repairNode, verifyNode],
      dependencies: [{ from: repairNode.id, to: verifyNode.id }],
      readScopes: ['workspace', 'verification-history'],
      writeScope: repairNode.writeScope,
      successCriteria: ['验证重新通过，或明确说明剩余阻塞。'],
      approvalPoints: [],
      budgetClass,
    }
  }
}

export { TeamPlanRepair }
export { TeamPlanRepair as TeamPlanRepairHelper }
