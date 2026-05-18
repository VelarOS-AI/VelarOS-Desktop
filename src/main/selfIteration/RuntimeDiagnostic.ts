
import type {
  RuntimeTargetDiagnostic,
  RuntimeTargetHealth,
  RuntimeTargetProcessState,
  RuntimeTargetWatchdogReport,
} from '@shared/types'

/** starting/stopping 持续超过该时间后视为卡住。 */
const TARGET_TRANSITION_STALE_MS = 45_000
/** 运行超过该时间仍无输出时提示启动静默风险。 */
const TARGET_SILENT_STARTUP_WARNING_MS = 90_000

/**
 * 运行目标诊断辅助器。
 *
 * 把进程状态转换成健康度、watchdog 报告、风险列表和可恢复提示，
 * 供自迭代或其他隔离运行目标在中断后继续分析。
 */
class RuntimeDiagnosticHelper {
  /** 构建完整运行目标诊断。 */
  public buildTargetDiagnostic(target: RuntimeTargetProcessState): RuntimeTargetDiagnostic {
    const health = this.resolveTargetHealth(target)
    const watchdog = this.buildTargetWatchdogReport(target)
    const risks = this.resolveTargetRisks(target, health, watchdog)
    const suggestedNextStep = this.resolveTargetNextStep(target, health, risks)
    const headline = this.resolveTargetHeadline(target, health)

    return {
      generatedAt: Date.now(),
      health,
      watchdog,
      headline,
      target,
      risks,
      suggestedNextStep,
      resumePrompt: this.buildTargetResumePrompt(target, headline, risks, suggestedNextStep),
    }
  }

  /** 根据进程状态和退出码归类健康状态。 */
  private resolveTargetHealth(target: RuntimeTargetProcessState): RuntimeTargetHealth {
    switch (target.status) {
      case 'running':
        return target.error ? 'failed' : 'healthy'
      case 'starting':
        return 'starting'
      case 'stopping':
        return 'stopping'
      case 'failed':
        return 'failed'
      case 'exited':
        return target.exitCode === 0 ? 'exited' : 'failed'
      case 'idle':
        return 'idle'
    }
  }

  /** 生成一行适合展示在诊断顶部的摘要。 */
  private resolveTargetHeadline(
    target: RuntimeTargetProcessState,
    health: RuntimeTargetHealth
  ): string {
    if (health === 'healthy') {
      return `Runtime target is running${target.pid ? ` with pid ${target.pid}` : ''}.`
    }
    if (health === 'failed') {
      return `Runtime target failed${isNotNull(target.exitCode) ? ` with exit code ${target.exitCode}` : ''}.`
    }
    if (health === 'exited') {
      return 'Runtime target exited cleanly.'
    }
    if (health === 'starting') {
      return 'Runtime target is starting.'
    }
    if (health === 'stopping') {
      return 'Runtime target is stopping.'
    }

    return 'Runtime target has not been started.'
  }

  /** 汇总可能影响验证可信度的风险。 */
  private resolveTargetRisks(
    target: RuntimeTargetProcessState,
    health: RuntimeTargetHealth,
    watchdog: RuntimeTargetWatchdogReport
  ): string[] {
    const risks: string[] = []
    const output = target.recentOutput.toLowerCase()

    if (health === 'idle') {
      // 没有隔离运行目标时，后续 UI/运行时验证缺少干净环境。
      risks.push(
        'No isolated branch/worktree runtime target is available for fresh-start verification.'
      )
    }
    if (health === 'failed') {
      risks.push('The target did not stay healthy; inspect the log before making further changes.')
    }
    if (target.error) {
      risks.push(target.error)
    }
    if (output.includes('error') || output.includes('exception') || output.includes('failed')) {
      // 这里只做粗略文本风险提示，真正判断仍需要查看日志。
      risks.push('Recent target logs contain failure-looking output.')
    }
    if (target.status === 'running' && !target.recentOutput.trim()) {
      risks.push('The target is running but has not emitted diagnostic output yet.')
    }
    if (target.status === 'running' && !target.remoteDebuggingPort) {
      risks.push('The target is running without a remote debugging port for UI inspection.')
    }
    if (target.workspace?.mode === 'source') {
      // source 模式会直接运行当前工作区，不适合作为可推广的隔离验证环境。
      risks.push(
        'The runtime target is using the source workspace; create an isolated branch/worktree before making or promoting code changes.'
      )
    }
    if (target.workspace?.dirtySource) {
      risks.push(
        'The source workspace had uncommitted changes when the target branch was prepared.'
      )
    }
    risks.push(...watchdog.issues)

    // 去重，避免同一问题同时由 health 和 watchdog 报告重复出现。
    return [...new Set(risks)]
  }

  /** 构建 watchdog 报告，检查卡住、静默、缺 pid/调试端口等问题。 */
  private buildTargetWatchdogReport(
    target: RuntimeTargetProcessState
  ): RuntimeTargetWatchdogReport {
    const now = Date.now()
    const processAgeMs = target.startedAt ? now - target.startedAt : null
    const idleMs = target.updatedAt ? now - target.updatedAt : processAgeMs
    const issues: string[] = []

    if (target.status === 'idle') {
      // idle 是“没有运行目标”，watchdog 不做进程级判断。
      return {
        status: 'unavailable',
        headline: 'No runtime target is active.',
        issues: ['No runtime target process has been started for this run.'],
        processAgeMs,
        idleMs,
        canRestart: false,
        generatedAt: now,
      }
    }

    if (
      (target.status === 'starting' || target.status === 'stopping') &&
      isNotNull(processAgeMs) &&
      processAgeMs > TARGET_TRANSITION_STALE_MS
    ) {
      issues.push(
        `Runtime target has been ${target.status} for ${Math.round(
          processAgeMs / 1000
        )}s, which exceeds the watchdog threshold.`
      )
    }

    if (
      target.status === 'running' &&
      isNotNull(processAgeMs) &&
      processAgeMs > TARGET_SILENT_STARTUP_WARNING_MS &&
      !target.recentOutput.trim()
    ) {
      issues.push('Runtime target is running but has not emitted output for the startup window.')
    }

    if (target.status === 'running' && !target.pid) {
      issues.push('Runtime target is marked running without a process id.')
    }

    if (target.status === 'running' && !target.remoteDebuggingPort) {
      issues.push('Runtime target is running without a remote debugging port.')
    }

    if (target.status === 'failed') {
      issues.push('Runtime target is in a failed state.')
    }

    if (target.status === 'exited' && target.exitCode !== 0) {
      issues.push(
        `Runtime target exited with ${target.exitCode ?? target.signal ?? 'an unknown status'}.`
      )
    }

    const stale = issues.some((issue) => issue.includes('exceeds the watchdog threshold'))
    const hasHardFailure =
      target.status === 'failed' || (target.status === 'exited' && target.exitCode !== 0)
    // stale 优先级最高，其次是 warning，完全无 issue 才是 ok。
    const status: RuntimeTargetWatchdogReport['status'] = stale
      ? 'stale'
      : hasHardFailure || !issues.isEmpty
        ? 'warning'
        : 'ok'

    return {
      status,
      headline:
        status === 'ok'
          ? 'Runtime target watchdog reports no blocking issue.'
          : status === 'stale'
            ? 'Runtime target appears stale and should be restarted.'
            : 'Runtime target watchdog found issues to inspect.',
      issues,
      processAgeMs,
      idleMs,
      canRestart:
        target.status === 'running' ||
        target.status === 'starting' ||
        target.status === 'stopping' ||
        target.status === 'failed',
      generatedAt: now,
    }
  }

  /** 根据健康度和风险给出下一步建议。 */
  private resolveTargetNextStep(
    target: RuntimeTargetProcessState,
    health: RuntimeTargetHealth,
    risks: string[]
  ): string {
    if (health === 'idle') {
      return 'Start the runtime target, wait for it to settle, then inspect logs and UI behavior.'
    }
    if (health === 'failed') {
      return 'Read the recent target log, identify the first actionable error, patch it, and restart the target.'
    }
    if (health === 'healthy' && !risks.isEmpty) {
      return 'Inspect the warnings in the recent log, then decide whether a targeted fix or smoke test is needed.'
    }
    if (health === 'healthy') {
      return 'Run the intended smoke check against this fresh target and capture any UI/runtime evidence.'
    }
    if (health === 'starting') {
      return 'Wait for the target to finish startup, then refresh diagnostics.'
    }
    if (health === 'stopping') {
      return 'Wait for the process to exit before starting a new target.'
    }

    return 'Start a fresh target if another runtime verification pass is needed.'
  }

  /** 构造可直接塞回模型上下文的恢复提示。 */
  private buildTargetResumePrompt(
    target: RuntimeTargetProcessState,
    headline: string,
    risks: string[],
    suggestedNextStep: string
  ): string {
    // 最近输出截尾，避免一次诊断把上下文撑爆。
    const recentOutput = target.recentOutput.trim().slice(-4_000)

    return [
      '[Runtime Target Diagnostic]',
      headline,
      `Status: ${target.status}`,
      `Command: ${target.command ?? '-'}`,
      `Target workspace: ${target.workspace?.targetRoot ?? target.cwd ?? '-'}`,
      `Target branch: ${target.workspace?.branchName ?? '-'}`,
      `Base branch: ${target.workspace?.baseBranch ?? '-'}`,
      `Base commit: ${target.workspace?.baseCommit ?? '-'}`,
      `Source dirty at target creation: ${target.workspace?.dirtySource ? 'yes' : 'no'}`,
      `PID: ${target.pid ?? '-'}`,
      `Remote debugging port: ${target.remoteDebuggingPort ?? '-'}`,
      `Log path: ${target.logPath ?? '-'}`,
      `Exit: ${target.exitCode ?? target.signal ?? '-'}`,
      `Watchdog: ${this.buildTargetWatchdogReport(target).status}`,
      !risks.isEmpty ? `Risks:\n${risks.map((risk) => `- ${risk}`).join('\n')}` : 'Risks: none',
      `Suggested next step: ${suggestedNextStep}`,
      recentOutput ? `Recent output:\n${recentOutput}` : 'Recent output: none',
    ].join('\n')
  }
}

export { RuntimeDiagnosticHelper }
