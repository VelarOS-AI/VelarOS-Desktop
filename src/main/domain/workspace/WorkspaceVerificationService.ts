import type {
  WorkspaceRunVerificationOptions,
  WorkspaceVerificationRunResult,
  WorkspaceVerificationStatus,
} from '@shared/types'
import type { WorkspaceCommandRunner } from '../../storage/workspace/WorkspaceCommandRunner'
import type { WorkspaceProjectStore } from '../../storage/workspace/WorkspaceProjectStore'

/**
 * 工作区验证执行服务。
 *
 * ProjectStore 负责推荐验证命令，CommandRunner 负责执行命令；
 * 这个服务把两者串起来，按目标强度执行前几条建议并汇总状态。
 */
class WorkspaceVerificationService {
  constructor(
    private readonly workspaceProjectStore: WorkspaceProjectStore,
    private readonly workspaceCommandRunner: WorkspaceCommandRunner
  ) {}

  /**
   * 生成并执行验证计划。
   *
   * 默认失败即停，避免后续命令在已知失败状态下浪费时间；
   * 调用方可以用 stopOnFailure=false 要求继续跑完。
   */
  async runVerificationPlan(
    options: WorkspaceRunVerificationOptions = {}
  ): Promise<WorkspaceVerificationRunResult> {
    const plan = await this.workspaceProjectStore.suggestVerification({
      changedPaths: options.changedPaths,
      goal: options.goal,
    })

    const maxCommands = this.normalizeMaxCommands(options.maxCommands, plan.goal)
    const steps = []
    let overallStatus: WorkspaceVerificationStatus = 'unknown'
    let stoppedEarly = false

    for (const suggestion of plan.suggestions.slice(0, maxCommands)) {
      const result = await this.workspaceCommandRunner.runCommand(suggestion.command)
      steps.push({ suggestion, result })
      overallStatus = this.mergeStatus(overallStatus, result.verification.status)

      // 默认遇到失败或超时就停止，保留最早的高价值错误信号。
      if (
        options.stopOnFailure !== false &&
        (result.verification.status === 'failed' || result.verification.status === 'timed-out')
      ) {
        stoppedEarly = true
        break
      }
    }

    return {
      plan,
      steps,
      overallStatus,
      stoppedEarly,
    }
  }

  /** 根据 quick/standard/thorough 默认决定执行多少条验证建议。 */
  private normalizeMaxCommands(
    maxCommands: number | undefined,
    goal: 'quick' | 'standard' | 'thorough'
  ): number {
    if (maxCommands) {
      return Math.min(Math.max(maxCommands, 1), 10)
    }

    switch (goal) {
      case 'quick':
        return 1
      case 'thorough':
        return 4
      case 'standard':
      default:
        return 2
    }
  }

  /**
   * 合并多步验证状态。
   *
   * timed-out 和 failed 优先级最高；unknown 不覆盖已有明确状态。
   */
  private mergeStatus(
    current: WorkspaceVerificationStatus,
    next: WorkspaceVerificationStatus
  ): WorkspaceVerificationStatus {
    if (current === 'timed-out' || next === 'timed-out') {
      return 'timed-out'
    }

    if (current === 'failed' || next === 'failed') {
      return 'failed'
    }

    if (current === 'unknown') {
      return next
    }

    if (next === 'unknown') {
      return current
    }

    return 'passed'
  }
}

export { WorkspaceVerificationService }
