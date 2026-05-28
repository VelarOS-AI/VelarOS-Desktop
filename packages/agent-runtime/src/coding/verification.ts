import type {
  WorkspaceCommandResult,
  WorkspaceVerificationRunResult,
  WorkspaceVerificationStatus,
} from '@velaros/core/types'
import { platformCompatibility } from '@velaros/core/utils/PlatformCompatibilityHelper'

interface CodingVerificationFailure {
  command: string
  status: 'failed' | 'timed-out'
  issues: string[]
}

interface CodingVerificationCollectionResult {
  latestVerificationStatus: WorkspaceVerificationStatus
  activeVerificationFailure: Nullable<CodingVerificationFailure>
  notes: string[]
}

/**
 * Verification — 验证结果收集与指纹化。
 *
 * 1) `collectVerificationToolResult`：从命令工具 / run_verification_plan 的工具结果中
 *    抽取最新验证状态、首个失败信息和便于复述的 notes，喂给 CodingSessionTracker。
 * 2) `buildVerificationToolFingerprint`：把命令文本规范化（去除 `2>&1`/`| head -n N` 之类的尾巴）
 *    后产出稳定 fingerprint，让 tracker 避免对相同命令重复计入 verification 通过状态。
 * 3) `isVerificationCommand`：用启发式正则识别“看起来像验证”的命令（lint/typecheck/test/build…），
 *    非验证类的命令结果不会推进 verification 版本。
 */
const VerificationCommandToolNames = new Set(['run_command', 'velaros_workspace_run_command'])

class Verification {
  public collectVerificationToolResult(
    toolName: string,
    result: unknown
  ): Nullable<CodingVerificationCollectionResult> {
    if (VerificationCommandToolNames.has(toolName)) {
      return this.collectRunCommandVerification(result)
    }

    if (toolName === 'run_verification_plan') {
      return this.collectVerificationPlanResult(result)
    }

    return null
  }

  public collectVerificationPlanResult(
    result: unknown
  ): Nullable<CodingVerificationCollectionResult> {
    const verificationRunResult = this.asWorkspaceVerificationRunResult(result)
    if (!verificationRunResult) {
      return null
    }

    return {
      latestVerificationStatus: verificationRunResult.overallStatus,
      activeVerificationFailure: this.getPlanFailure(verificationRunResult),
      notes: verificationRunResult.steps.map(
        (step) =>
          `${step.suggestion.label ?? step.suggestion.priority ?? 'cmd'}:${step.result.verification.status} ${step.suggestion.command}`
      ),
    }
  }

  public buildVerificationToolFingerprint(
    toolName: string,
    args: Record<string, unknown>
  ): Nullable<string> {
    if (VerificationCommandToolNames.has(toolName)) {
      const command = args.command
      if (!isString(command) || !this.isVerificationCommand(command)) {
        return null
      }

      return `${toolName}:${this.normalizeVerificationCommand(command)}`
    }

    if (toolName === 'run_verification_plan') {
      return `run_verification_plan:${this.stringifyStable({
        changedPaths: this.normalizeChangedPathArgs(args.changedPaths),
        goal: isString(args.goal) ? args.goal : 'standard',
        maxCommands: numberOrNull(args.maxCommands),
        stopOnFailure: !isFalse(args.stopOnFailure),
      })}`
    }

    return null
  }

  public isPassedVerificationResult(toolName: string, result: unknown): boolean {
    if (VerificationCommandToolNames.has(toolName)) {
      const commandResult = this.asWorkspaceCommandResult(result)
      return !!commandResult && commandResult.verification.status === 'passed'
    }

    if (toolName === 'run_verification_plan') {
      const verificationRun = this.asWorkspaceVerificationRunResult(result)
      return !!verificationRun && verificationRun.overallStatus === 'passed'
    }

    return false
  }

  public formatVerificationStatus(status: WorkspaceVerificationStatus): string {
    switch (status) {
      case 'passed':
        return '通过'
      case 'failed':
        return '失败'
      case 'timed-out':
        return '超时'
      case 'unknown':
        return '未知'
      default:
        return status
    }
  }

  private collectRunCommandVerification(
    result: unknown
  ): Nullable<CodingVerificationCollectionResult> {
    const commandResult = this.asWorkspaceCommandResult(result)
    if (!commandResult) {
      return null
    }

    return {
      latestVerificationStatus: commandResult.verification.status,
      activeVerificationFailure: this.toActiveVerificationFailure(
        commandResult.command,
        commandResult.verification.status,
        commandResult.verification.issues
      ),
      notes: [
        `${commandResult.verification.kind}:${commandResult.verification.status} ${commandResult.command}`,
      ],
    }
  }

  private asWorkspaceCommandResult(result: unknown): Nullable<WorkspaceCommandResult> {
    if (!result || !isObject(result)) {
      return null
    }

    const record = result as { command?: unknown; verification?: unknown }
    if (!record.command || !record.verification) {
      return null
    }

    return result as WorkspaceCommandResult
  }

  private asWorkspaceVerificationRunResult(
    result: unknown
  ): Nullable<WorkspaceVerificationRunResult> {
    if (!result || !isObject(result)) {
      return null
    }

    const record = result as { overallStatus?: unknown; steps?: unknown }
    if (!record.overallStatus || !record.steps) {
      return null
    }

    return result as WorkspaceVerificationRunResult
  }

  private toActiveVerificationFailure(
    command: string,
    status: WorkspaceVerificationStatus,
    issues: string[]
  ): Nullable<CodingVerificationFailure> {
    if (status !== 'failed' && status !== 'timed-out') {
      return null
    }

    return {
      command,
      status,
      issues: issues.slice(0, 5),
    }
  }

  private getPlanFailure(
    result: WorkspaceVerificationRunResult
  ): Nullable<CodingVerificationFailure> {
    for (const step of result.steps) {
      const failure = this.toActiveVerificationFailure(
        step.suggestion.command,
        step.result.verification.status,
        step.result.verification.issues
      )
      if (failure) {
        return failure
      }
    }

    return null
  }

  private isVerificationCommand(command: string): boolean {
    const normalized = command.toLowerCase()
    return /\b(typecheck|tsc|vue-tsc|lint|eslint|biome|test|vitest|jest|mocha|playwright|cypress|build|check)\b/.test(
      normalized
    )
  }

  private normalizeVerificationCommand(command: string): string {
    return command
      .trim()
      .replace(/\s+/g, ' ')
      .replace(/\s*2>\s*&1\s*/g, ' ')
      .replace(/\s*\|\s*head(?:\s+-n)?\s+-?\d+\s*$/i, '')
      .replace(/\s*\|\s*tail(?:\s+-n)?\s+-?\d+\s*$/i, '')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase()
  }

  private normalizeChangedPathArgs(value: unknown): string[] {
    if (!isArray(value)) {
      return []
    }

    return value
      .filter((path): path is string => isNonBlankString(path))
      .map((path) => platformCompatibility.toPortablePathText(path).trim())
      .sort((left, right) => left.localeCompare(right, 'en'))
  }

  private stringifyStable(value: Record<string, unknown>): string {
    return JSON.stringify(
      Object.keys(value)
        .sort((left, right) => left.localeCompare(right, 'en'))
        .reduce<Record<string, unknown>>((accumulator, key) => {
          accumulator[key] = value[key]
          return accumulator
        }, {})
    )
  }
}

export type { CodingVerificationCollectionResult, CodingVerificationFailure }
export { Verification }
export { Verification as CodingSessionVerificationHelper }
