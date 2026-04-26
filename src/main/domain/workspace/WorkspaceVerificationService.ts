import type {
  WorkspaceRunVerificationOptions,
  WorkspaceVerificationRunResult,
  WorkspaceVerificationStatus,
} from '@shared/types'
import type { WorkspaceCommandRunner } from '../../storage/workspace/WorkspaceCommandRunner'
import type { WorkspaceProjectStore } from '../../storage/workspace/WorkspaceProjectStore'

class WorkspaceVerificationService {
  constructor(
    private readonly workspaceProjectStore: WorkspaceProjectStore,
    private readonly workspaceCommandRunner: WorkspaceCommandRunner,
  ) {}

  async runVerificationPlan(
    options: WorkspaceRunVerificationOptions = {},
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

      if (
        options.stopOnFailure !== false
        && (result.verification.status === 'failed' || result.verification.status === 'timed-out')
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

  private normalizeMaxCommands(
    maxCommands: number | undefined,
    goal: 'quick' | 'standard' | 'thorough',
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

  private mergeStatus(
    current: WorkspaceVerificationStatus,
    next: WorkspaceVerificationStatus,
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
