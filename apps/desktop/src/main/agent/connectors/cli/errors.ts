import { isPresent,isString, Log } from '@velaros-ai/core'

import type { CliCommandResult } from './types'

const log = Log.tag('CliConnectorError')

/** CLI 执行错误详情。 */
export interface CliExecutionErrorDetails {
  connectorId?: string
  executable: string
  args?: readonly string[]
  cwd?: string
  exitCode?: LooseOptional<number>
  stdout?: string
  stderr?: string
  timedOut?: boolean
  aborted?: boolean
  cause?: unknown
}

/**
 * CLI 执行错误。
 *
 * 携带 executable / 退出码 / stdout / stderr，便于把失败原因原样透传给 agent。
 */
export class CliExecutionError extends Error {
  readonly connectorId?: string
  readonly executable: string
  readonly args: string[]
  readonly cwd?: string
  readonly exitCode?: LooseOptional<number>
  readonly stdout?: string
  readonly stderr?: string
  readonly timedOut: boolean
  readonly aborted: boolean
  readonly cause?: unknown

  constructor(message: string, details: CliExecutionErrorDetails) {
    super(message)
    this.name = 'CliExecutionError'
    this.connectorId = details.connectorId
    this.executable = details.executable
    this.args = [...(details.args ?? [])]
    this.cwd = details.cwd
    this.exitCode = details.exitCode
    this.stdout = details.stdout
    this.stderr = details.stderr
    this.timedOut = !!details.timedOut
    this.aborted = !!details.aborted
    this.cause = details.cause
  }

  public static fromResult(message: string, result: CliCommandResult): CliExecutionError {
    return new CliExecutionError(message, {
      connectorId: result.connectorId,
      executable: result.executable,
      args: result.args,
      cwd: result.cwd,
      exitCode: result.exitCode,
      stdout: result.stdout,
      stderr: result.stderr,
      timedOut: result.timedOut,
      aborted: result.aborted,
    })
  }
}

function formatErrorCode(error: Error): string {
  const code = (error as Error & { code?: unknown }).code
  return isString(code) && code.length > 0 ? `[${code}]` : ''
}

/** 把任意错误折叠成一行可读文本，尽量保留归因信息。 */
export function formatCliError(error: unknown): string {
  if (error instanceof CliExecutionError) {
    const parts = ['CliExecutionError']
    if (error.connectorId) parts.push(`[connector=${error.connectorId}]`)
    if (isPresent(error.exitCode)) parts.push(`[exit=${error.exitCode}]`)
    if (error.timedOut) parts.push('[timeout]')
    if (error.aborted) parts.push('[aborted]')
    return `${parts.join('')}: ${error.message}`
  }

  if (error instanceof Error) return `${error.name || 'Error'}${formatErrorCode(error)}: ${error.message}`

  try {
    const serialized = JSON.stringify(error)
    if (serialized) return serialized
  } catch (serializeError) {
    // 退回 String(error)，保留一点归因总比丢掉好。
    log.debug('序列化错误对象失败', { serializeError })
  }
  return String(error)
}
