import type {
  WorkspaceRunVerificationOptions,
  WorkspaceVerificationPlan,
  WorkspaceVerificationRunResult,
  WorkspaceVerificationStatus,
  WorkspaceVerificationSuggestion,
} from '@velaros/core/types'

import type { CommandRunner } from '../storage/commands/Runner'

/**
 * 工作区验证服务。
 *
 * 根据项目脚本建议验证命令，然后执行这些命令。
 * 项目脚本通过工作区内核读取配置文件得到。
 * 这里不再依赖项目存储，而是内联使用轻量启发式检测。
 */
class WorkspaceVerificationService {
  constructor(
    private readonly commandRunner: CommandRunner,
    private readonly getProjectScripts: () => Promise<Record<string, string>>,
  ) {}

  /**
   * 执行验证计划。
   *
   * `abortSignal` 会传入当前命令；父执行被取消后，正在运行的命令会被终止，
   * 剩余命令会被跳过，`stoppedEarly` 设为 true。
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
      if (abortSignal?.aborted) {
        stoppedEarly = true
        break
      }
      const result = await this.commandRunner.runCommand(suggestion.command, {}, false, abortSignal)
      steps.push({ suggestion, result })
      overallStatus = this.mergeStatus(overallStatus, result.verification.status)
      if (
        (options.stopOnFailure ?? true) &&
        (
          result.verification.status === 'aborted' ||
          result.verification.status === 'failed' ||
          result.verification.status === 'timed-out'
        )
      ) {
        stoppedEarly = true
        break
      }
    }

    return { plan, steps, overallStatus, stoppedEarly }
  }

  /** 返回建议的验证计划，但不执行任何命令。 */
  public async suggestPlan(options: WorkspaceRunVerificationOptions = {}): Promise<WorkspaceVerificationPlan> {
    return this.buildPlan(options)
  }

  private async buildPlan(options: WorkspaceRunVerificationOptions): Promise<WorkspaceVerificationPlan> {
    const goal = options.goal ?? 'standard'
    const scripts = await this.getProjectScripts()

    const suggestions: WorkspaceVerificationSuggestion[] = []

    // 优先使用目标脚本，否则退回标准脚本名。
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
    if (current === 'aborted' || next === 'aborted') return 'aborted'
    if (current === 'timed-out' || next === 'timed-out') return 'timed-out'
    if (current === 'failed' || next === 'failed') return 'failed'
    if (current === 'unknown') return next
    if (next === 'unknown') return current
    return 'passed'
  }
}

export { WorkspaceVerificationService }
