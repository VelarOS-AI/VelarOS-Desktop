import type {
  WorkspaceVerificationKind,
  WorkspaceVerificationStatus,
  WorkspaceVerificationSummary,
} from '@velaros/core/types'

// 验证输出里只摘取前几条疑似问题，避免把完整日志塞回模型上下文。
const MAX_VERIFICATION_ISSUES = 8

/**
 * 验证结果摘要辅助器。
 *
 * 命令执行器只知道 exitCode/stdout/stderr；这里把它们转成验证类型、状态和问题摘要。
 */
class CommandVerification {
  /** 汇总一次命令执行得到的验证信息。 */
  public summarize(
    command: string,
    stdout: string,
    stderr: string,
    timedOut: boolean,
    success: boolean,
    truncated = false,
    aborted = false
  ): WorkspaceVerificationSummary {
    return {
      kind: this.detectKind(command),
      status: this.detectStatus(timedOut, success, truncated, aborted),
      issues: aborted
        ? ['command aborted before completion']
        : this.extractIssues(stdout, stderr, truncated),
    }
  }

  /** 从命令文本里判断验证类型。 */
  private detectKind(command: string): WorkspaceVerificationKind {
    const normalized = command.toLowerCase()
    if (
      normalized.includes(' typecheck') ||
      normalized.includes('tsc') ||
      normalized.includes('vue-tsc')
    ) return 'typecheck'

    if (
      normalized.includes(' eslint') ||
      normalized.includes(' lint') ||
      normalized.includes('biome')
    ) return 'lint'

    if (
      normalized.includes(' test') ||
      normalized.includes('vitest') ||
      normalized.includes('jest') ||
      normalized.includes('mocha') ||
      normalized.includes('playwright') ||
      normalized.includes('cypress')
    ) return 'test'

    if (
      normalized.includes(' dev') ||
      normalized.includes('vite dev') ||
      normalized.includes('next dev') ||
      normalized.includes('tsup') ||
      normalized.includes('webpack') ||
      normalized.includes('rollup')
    ) return 'build'

    return 'unknown'
  }

  /** 超时优先级高于 exitCode 成功/失败。 */
  private detectStatus(
    timedOut: boolean,
    success: boolean,
    truncated: boolean,
    aborted: boolean
  ): WorkspaceVerificationStatus {
    if (aborted) return 'aborted'
    if (timedOut) return 'timed-out'

    if (success && truncated) return 'unknown'

    return success ? 'passed' : 'failed'
  }

  /** 从 stderr + stdout 中提取疑似错误行。 */
  private extractIssues(stdout: string, stderr: string, truncated: boolean): string[] {
    const combined = `${stderr}\n${stdout}`
    const lines = combined
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)

    const issueLines = lines.filter((line) => this.looksLikeIssue(line))
    if (truncated) {
      issueLines.unshift(
        'truncated output: command output was cut off and cannot be treated as complete evidence'
      )
    }

    return issueLines.slice(0, MAX_VERIFICATION_ISSUES)
  }

  /** 轻量判断某行是否像错误/警告/测试失败。 */
  private looksLikeIssue(line: string): boolean {
    const normalized = line.toLowerCase()
    return (
      normalized.includes('error') ||
      normalized.includes('failed') ||
      normalized.includes('failure') ||
      normalized.includes('exception') ||
      normalized.includes('cannot ') ||
      normalized.includes('not found') ||
      normalized.includes('warning:') ||
      /^\d+:\d+/.test(normalized)
    )
  }
}

export { CommandVerification, CommandVerification as WorkspaceVerificationHelper }
