import { isFiniteNumber } from '@velaros-ai/core'
import { userFacingError } from '@shared/errors/UserFacingError'
import { shellCommandPolicy, type ShellVerificationSummary } from '@velaros-ai/velaros/shell'

/** 返回给调用方的滚动输出，长度按 UTF-16 计量且不拆代理对。 */
export interface CommandOutputBuffer {
  text: string
  truncated: boolean
  maxChars: number
  totalChars: number
}

/** Desktop 命令日志的位置和单文件预算；保留策略由存储实例管理。 */
export interface CommandOutputLogOptions {
  prefix: string
  directory?: string
  path?: string
  maxBytes?: number
}

const DEFAULT_COMMAND_TIMEOUT_MS = 60_000
const DEFAULT_COMMAND_OUTPUT_CHARS = 20_000
const MAX_COMMAND_OUTPUT_CHARS = 50_000
const MAX_VERIFICATION_ISSUES = 8

/** 创建供界面和日志摘要使用的有界输出缓冲。 */
export function createOutputBuffer(maxOutputChars?: number): CommandOutputBuffer {
  return {
    text: '',
    truncated: false,
    maxChars: normalizeMaxOutputChars(maxOutputChars),
    totalChars: 0,
  }
}

/** 按当前 Platform 分类校验命令，危险操作需由调用方显式授权。 */
export function validateCommand(command: string, allowDangerous = false): string {
  const trimmed = command.trim()
  if (!trimmed) {
    throw userFacingError('VALIDATION', '命令不能为空', { key: 'errors.command.empty' })
  }

  if (!allowDangerous && shellCommandPolicy.analyze(trimmed).isDangerous) {
    throw userFacingError('PERMISSION', `命令被安全策略拒绝：${trimmed}`, {
      key: 'errors.command.denied',
      params: { command: trimmed },
    })
  }

  return trimmed
}

/** 把超时时间限制在 1 秒到 10 分钟之间。 */
export function normalizeTimeoutMs(timeoutMs?: number): number {
  if (!isFiniteNumber(timeoutMs) || !timeoutMs) return DEFAULT_COMMAND_TIMEOUT_MS
  return Math.max(1_000, Math.min(Math.floor(timeoutMs), 10 * 60 * 1_000))
}

/** 把返回输出大小限制在可控范围内。 */
export function normalizeMaxOutputChars(maxOutputChars?: number): number {
  if (!isFiniteNumber(maxOutputChars) || !maxOutputChars) return DEFAULT_COMMAND_OUTPUT_CHARS
  return Math.max(1, Math.min(Math.floor(maxOutputChars), MAX_COMMAND_OUTPUT_CHARS))
}

/**
 * 追加输出到滚动缓冲。
 *
 * 超过 maxChars 时保留末尾内容，因为错误信息通常出现在输出末尾。
 */
export function appendOutput(buffer: CommandOutputBuffer, chunk: string): void {
  buffer.totalChars += chunk.length
  const nextText = `${buffer.text}${chunk}`
  if (nextText.length > buffer.maxChars) {
    let start = nextText.length - buffer.maxChars
    const firstCodeUnit = nextText.charCodeAt(start)
    const previousCodeUnit = nextText.charCodeAt(start - 1)
    // 截断点落在代理对中间时跳过整个字符，同时保持输出长度上界。
    if (
      firstCodeUnit >= 0xdc00 &&
      firstCodeUnit <= 0xdfff &&
      previousCodeUnit >= 0xd800 &&
      previousCodeUnit <= 0xdbff
    ) {
      start += 1
    }
    buffer.text = nextText.slice(start)
    buffer.truncated = true
    return
  }

  buffer.text = nextText
}

/** 按 Desktop 的命令类别和输出展示验证摘要。 */
export function summarizeCommandVerification(
  command: string,
  stdout: string,
  stderr: string,
  timedOut: boolean,
  success: boolean,
  truncated = false,
  aborted = false
): ShellVerificationSummary {
  return {
    kind: detectKind(command),
    status: detectStatus(timedOut, success, truncated, aborted),
    issues: aborted
      ? ['command aborted before completion']
      : extractIssues(stdout, stderr, truncated),
  }
}

/** 从命令文本里判断验证类型。 */
function detectKind(command: string): ShellVerificationSummary['kind'] {
  const normalized = command.toLowerCase()
  if (
    normalized.includes(' typecheck') ||
    normalized.includes('tsc') ||
    normalized.includes('vue-tsc')
  )
    return 'typecheck'

  if (
    normalized.includes(' eslint') ||
    normalized.includes(' lint') ||
    normalized.includes('biome')
  )
    return 'lint'

  if (
    normalized.includes(' test') ||
    normalized.includes('vitest') ||
    normalized.includes('jest') ||
    normalized.includes('mocha') ||
    normalized.includes('playwright') ||
    normalized.includes('cypress')
  )
    return 'test'

  if (
    normalized.includes(' dev') ||
    normalized.includes('vite dev') ||
    normalized.includes('next dev') ||
    normalized.includes('tsup') ||
    normalized.includes('webpack') ||
    normalized.includes('rollup')
  )
    return 'build'

  return 'unknown'
}

/** 超时优先级高于 exitCode 成功/失败。 */
function detectStatus(
  timedOut: boolean,
  success: boolean,
  truncated: boolean,
  aborted: boolean
): ShellVerificationSummary['status'] {
  if (aborted) return 'aborted'
  if (timedOut) return 'timed-out'

  if (success && truncated) return 'unknown'

  return success ? 'passed' : 'failed'
}

/** 从 stderr + stdout 中提取疑似错误行。 */
function extractIssues(stdout: string, stderr: string, truncated: boolean): string[] {
  const combined = `${stderr}\n${stdout}`
  const lines = combined
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)

  const issueLines = lines.filter((line) => looksLikeIssue(line))
  if (truncated) {
    issueLines.unshift(
      'truncated output: the whole output is incomplete, but the returned tail and its ending are authoritative'
    )
  }

  return issueLines.slice(0, MAX_VERIFICATION_ISSUES)
}

/** 轻量判断某行是否像错误/警告/测试失败。 */
function looksLikeIssue(line: string): boolean {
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
