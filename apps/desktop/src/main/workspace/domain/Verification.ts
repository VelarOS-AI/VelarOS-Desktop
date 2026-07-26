import type {
  WorkspaceRunVerificationOptions,
  WorkspaceVerificationPlan,
  WorkspaceVerificationRunResult,
  WorkspaceVerificationStatus,
  WorkspaceVerificationSuggestion,
} from '@velaros-ai/workspace'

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
    // 项目包管理器（按 lock 文件探测）。缺省回落 null → `npm run`，因为 npm 在装了 node 的
    // 机器上普遍可用；旧版硬编码 `bun run` 会在没装 bun / 非 bun 项目上直接失败。
    private readonly getPackageManager: () => Promise<Nullable<string>> = async () => null
  ) {}

  /** 按包管理器拼验证命令；未探测到包管理器时回落到 npm。 */
  private runCommandFor(scriptName: string, packageManager: Nullable<string>): string {
    switch (packageManager) {
      case 'bun':
        return `bun run ${scriptName}`
      case 'pnpm':
        return `pnpm ${scriptName}`
      case 'yarn':
        return `yarn ${scriptName}`
      default:
        return `npm run ${scriptName}`
    }
  }

  /**
   * 执行验证计划。
   *
   * `abortSignal` 会传入当前命令；父执行被取消后，正在运行的命令会被终止，
   * 剩余命令会被跳过，`stoppedEarly` 设为 true。
   */
  public async runVerificationPlan(
    options: WorkspaceRunVerificationOptions = {},
    abortSignal?: AbortSignal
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
        (result.verification.status === 'aborted' ||
          result.verification.status === 'failed' ||
          result.verification.status === 'timed-out')
      ) {
        stoppedEarly = true
        break
      }
    }

    return { plan, steps, overallStatus, stoppedEarly }
  }

  /** 返回建议的验证计划，但不执行任何命令。 */
  public async suggestPlan(
    options: WorkspaceRunVerificationOptions = {}
  ): Promise<WorkspaceVerificationPlan> {
    return this.buildPlan(options)
  }

  private async buildPlan(
    options: WorkspaceRunVerificationOptions
  ): Promise<WorkspaceVerificationPlan> {
    const goal = options.goal ?? 'standard'
    const scripts = await this.getProjectScripts()
    const packageManager = await this.getPackageManager()
    const run = (scriptName: string) => this.runCommandFor(scriptName, packageManager)

    const suggestions: WorkspaceVerificationSuggestion[] = []

    // 优先使用目标脚本，否则退回标准脚本名。
    const typecheck = scripts['typecheck'] ? run('typecheck') : scripts['tsc'] ? run('tsc') : null

    const test = scripts['test'] ? run('test') : scripts['test:unit'] ? run('test:unit') : null

    const lint = scripts['lint'] ? run('lint') : scripts['eslint'] ? run('eslint') : null

    const build = scripts['build'] ? run('build') : null

    if (typecheck) suggestions.push({ command: typecheck, priority: 1 })
    if (test) suggestions.push({ command: test, priority: 2 })
    if (lint) suggestions.push({ command: lint, priority: 3 })
    if (build && goal === 'thorough') suggestions.push({ command: build, priority: 4 })

    return { goal, suggestions, notes: [] }
  }

  private normalizeMaxCommands(
    maxCommands: number | undefined,
    goal: 'quick' | 'standard' | 'thorough'
  ): number {
    if (maxCommands) return Math.min(Math.max(maxCommands, 1), 10)
    switch (goal) {
      case 'quick':
        return 1
      case 'thorough':
        return 4
      default:
        return 2
    }
  }

  private mergeStatus(
    current: WorkspaceVerificationStatus,
    next: WorkspaceVerificationStatus
  ): WorkspaceVerificationStatus {
    if (current === 'aborted' || next === 'aborted') return 'aborted'
    if (current === 'timed-out' || next === 'timed-out') return 'timed-out'
    if (current === 'failed' || next === 'failed') return 'failed'
    if (current === 'unknown') return next
    if (next === 'unknown') return current
    return 'passed'
  }
}

export { WorkspaceVerificationService }
