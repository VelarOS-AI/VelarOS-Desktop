import type {
  WorkspaceVerificationKind,
  WorkspaceVerificationStatus,
  WorkspaceVerificationSummary,
} from '@shared/types'

const MAX_VERIFICATION_ISSUES = 8

class WorkspaceVerificationHelper {
  summarize(command: string, stdout: string, stderr: string, timedOut: boolean, success: boolean): WorkspaceVerificationSummary {
    return {
      kind: this.detectKind(command),
      status: this.detectStatus(timedOut, success),
      issues: this.extractIssues(stdout, stderr),
    }
  }

  private detectKind(command: string): WorkspaceVerificationKind {
    const normalized = command.toLowerCase()
    if (
      normalized.includes(' typecheck')
      || normalized.includes('tsc')
      || normalized.includes('vue-tsc')
    ) {
      return 'typecheck'
    }

    if (
      normalized.includes(' eslint')
      || normalized.includes(' lint')
      || normalized.includes('biome')
    ) {
      return 'lint'
    }

    if (
      normalized.includes(' test')
      || normalized.includes('vitest')
      || normalized.includes('jest')
      || normalized.includes('mocha')
      || normalized.includes('playwright')
      || normalized.includes('cypress')
    ) {
      return 'test'
    }

    if (
      normalized.includes(' dev')
      || normalized.includes('vite dev')
      || normalized.includes('next dev')
      || normalized.includes('tsup')
      || normalized.includes('webpack')
      || normalized.includes('rollup')
    ) {
      return 'build'
    }

    return 'unknown'
  }

  private detectStatus(timedOut: boolean, success: boolean): WorkspaceVerificationStatus {
    if (timedOut) {
      return 'timed-out'
    }

    return success ? 'passed' : 'failed'
  }

  private extractIssues(stdout: string, stderr: string): string[] {
    const combined = `${stderr}\n${stdout}`
    const lines = combined
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)

    const issueLines = lines.filter((line) => this.looksLikeIssue(line))
    return issueLines.slice(0, MAX_VERIFICATION_ISSUES)
  }

  private looksLikeIssue(line: string): boolean {
    const normalized = line.toLowerCase()
    return (
      normalized.includes('error')
      || normalized.includes('failed')
      || normalized.includes('failure')
      || normalized.includes('exception')
      || normalized.includes('cannot ')
      || normalized.includes('not found')
      || normalized.includes('warning:')
      || /^\d+:\d+/.test(normalized)
    )
  }
}

export { WorkspaceVerificationHelper }
