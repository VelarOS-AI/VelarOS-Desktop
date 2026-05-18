import type {
  WorkspaceRunVerificationOptions,
  WorkspaceVerificationPlan,
  WorkspaceVerificationRunResult,
  WorkspaceVerificationStatus,
  WorkspaceVerificationSuggestion,
} from '@shared/types'

import type { CommandRunner } from '../storage/commands/Runner'

/**
 * WorkspaceVerificationService
 *
 * Suggests verification commands based on project scripts detected from
 * package.json (read via the workspace kernel), then executes them.
 * No longer depends on WorkspaceProjectStore — project detection is
 * inlined here using a lightweight heuristic.
 */
class WorkspaceVerificationService {
  constructor(
    private readonly commandRunner: CommandRunner,
    private readonly getProjectScripts?: () => Promise<Record<string, string>>,
  ) {}

  /**
   * 执行验证计划。
   *
   * `abortSignal` 在每条命令之间被检查：父执行被取消后，剩余命令会被跳过，
   * `stoppedEarly` 设为 true。已经在跑的命令仍会跑完
   * （CommandRunner 暂未支持 mid-flight kill；这里只防止"取消后还在烧后续命令"）。
   */
  public async runVerificationPlan(
    options: WorkspaceRunVerificationOptions = {},
    abortSignal?: AbortSignal,
  ): Promise<WorkspaceVerificationRunResult> {
    const plan = await this.buildPlan(options)
    const maxCommands = this.normalizeMaxCommands(options.maxCommands, plan.goal)
    const steps = []
    let overallStatus: WorkspaceVerificationStatus = 'unknown'
    let stoppedEarly = false

    for (const suggestion of plan.suggestions.slice(0, maxCommands)) {
      if (abortSignal?.aborted ?? false) {
        stoppedEarly = true
        break
      }
      const result = await this.commandRunner.runCommand(suggestion.command)
      steps.push({ suggestion, result })
      overallStatus = this.mergeStatus(overallStatus, result.verification.status)
      if (
        (options.stopOnFailure ?? true) &&
        (result.verification.status === 'failed' || result.verification.status === 'timed-out')
      ) {
        stoppedEarly = true
        break
      }
    }

    return { plan, steps, overallStatus, stoppedEarly }
  }

  /** Returns the suggested verification plan without executing any commands. */
  public async suggestPlan(options: WorkspaceRunVerificationOptions = {}): Promise<WorkspaceVerificationPlan> {
    return this.buildPlan(options)
  }

  private async buildPlan(options: WorkspaceRunVerificationOptions): Promise<WorkspaceVerificationPlan> {
    const goal = options.goal ?? 'standard'
    const scripts = await this.getProjectScripts?.() ?? {}

    const suggestions: WorkspaceVerificationSuggestion[] = []

    // Prefer targeted scripts; fall back to standard names
    const typecheck = scripts['typecheck'] ? 'bun run typecheck'
      : scripts['tsc'] ? 'bun run tsc'
      : null

    const test = scripts['test'] ? 'bun run test'
      : scripts['test:unit'] ? 'bun run test:unit'
      : null

    const lint = scripts['lint'] ? 'bun run lint'
      : scripts['eslint'] ? 'bun run eslint'
      : null

    const build = scripts['build'] ? 'bun run build' : null

    if (typecheck) suggestions.push({ command: typecheck, priority: 1 })
    if (test) suggestions.push({ command: test, priority: 2 })
    if (lint) suggestions.push({ command: lint, priority: 3 })
    if (build && goal === 'thorough') suggestions.push({ command: build, priority: 4 })

    return { goal, suggestions, notes: [] }
  }

  private normalizeMaxCommands(maxCommands: number | undefined, goal: 'quick' | 'standard' | 'thorough'): number {
    if (maxCommands) return Math.min(Math.max(maxCommands, 1), 10)
    switch (goal) {
      case 'quick': return 1
      case 'thorough': return 4
      default: return 2
    }
  }

  private mergeStatus(current: WorkspaceVerificationStatus, next: WorkspaceVerificationStatus): WorkspaceVerificationStatus {
    if (current === 'timed-out' || next === 'timed-out') return 'timed-out'
    if (current === 'failed' || next === 'failed') return 'failed'
    if (current === 'unknown') return next
    if (next === 'unknown') return current
    return 'passed'
  }
}

export { WorkspaceVerificationService }
