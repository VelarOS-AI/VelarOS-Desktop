import { spawn } from 'node:child_process'

import { isPresent } from '@velaros-ai/core'
import { TimerScope } from '@velaros-ai/core/utils/TimerScope'

import { shellEnvService } from '../../../storage/core/ShellEnv'

import { CliExecutionError, formatCliError } from './errors'
import type { CliCommandRequest, CliCommandResult, CliRunner } from './types'

/** 单个 CLI 命令的默认硬超时。 */
const DEFAULT_CLI_TIMEOUT_MS = 60_000

/**
 * 合并 spawn 环境变量。
 *
 * 基座用登录 shell 抓到的真实环境（含用户 PATH），再叠加 connector 声明的 env。
 * value 显式缺省时删除该键。
 */
async function buildSpawnEnv(
  extra?: Record<string, string | undefined>
): Promise<NodeJS.ProcessEnv> {
  const merged: NodeJS.ProcessEnv = await shellEnvService.getShellEnv()
  if (!extra) return merged

  for (const [key, value] of Object.entries(extra)) {
    if (isPresent(value)) merged[key] = value
    else delete merged[key]
  }
  return merged
}

function buildNonZeroMessage(result: CliCommandResult): string {
  if (result.timedOut) return `CLI 命令超时：${result.executable}`
  if (result.aborted) return `CLI 命令被取消：${result.executable}`
  return `CLI 命令退出码非零（${result.exitCode}）：${result.executable}`
}

/**
 * 以 argv 方式执行一个 CLI 命令。
 *
 * 刻意不经过 shell 字符串拼接：参数以数组直传，避免命令注入。
 * 环境来自登录 shell（复用 ShellEnv 缓存），因此 Electron 缺失 PATH 时也能找到 CLI。
 */
export const runCliCommand: CliRunner = async (
  request: CliCommandRequest
): Promise<CliCommandResult> => {
  const args = [...(request.args ?? [])]
  const timeoutMs = request.timeoutMs && request.timeoutMs > 0 ? request.timeoutMs : DEFAULT_CLI_TIMEOUT_MS
  const startedAt = Date.now()

  if (request.signal?.aborted) {
    throw new CliExecutionError('CLI 命令在启动前已被取消。', {
      connectorId: request.connectorId,
      executable: request.executable,
      args,
      cwd: request.cwd,
      aborted: true,
    })
  }

  const env = await buildSpawnEnv(request.env)
  const timers = new TimerScope({ name: 'CliRunner.runCliCommand' })

  return new Promise<CliCommandResult>((resolve, reject) => {
    let settled = false
    let timedOut = false
    let aborted = false
    const stdoutChunks: string[] = []
    const stderrChunks: string[] = []

    const child = spawn(request.executable, args, {
      cwd: request.cwd,
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
    })

    const killChild = () => {
      if (!child.killed) child.kill()
    }

    const onAbort = () => {
      aborted = true
      killChild()
    }

    const settle = (callback: () => void) => {
      if (settled) return
      settled = true
      timers.dispose()
      request.signal?.removeEventListener('abort', onAbort)
      callback()
    }

    timers.after(timeoutMs, () => {
      timedOut = true
      killChild()
    })

    if (request.signal) request.signal.addEventListener('abort', onAbort, { once: true })

    child.stdout.on('data', (chunk: Buffer) => {
      stdoutChunks.push(chunk.toString('utf-8'))
    })
    child.stderr.on('data', (chunk: Buffer) => {
      stderrChunks.push(chunk.toString('utf-8'))
    })

    child.once('error', (error) => {
      settle(() => {
        reject(
          new CliExecutionError(`启动 CLI 命令失败：${formatCliError(error)}`, {
            connectorId: request.connectorId,
            executable: request.executable,
            args,
            cwd: request.cwd,
            stdout: stdoutChunks.join(''),
            stderr: stderrChunks.join(''),
            cause: error,
          })
        )
      })
    })

    child.once('close', (exitCode) => {
      const result: CliCommandResult = {
        connectorId: request.connectorId,
        executable: request.executable,
        args,
        cwd: request.cwd,
        exitCode,
        stdout: stdoutChunks.join(''),
        stderr: stderrChunks.join(''),
        durationMs: Date.now() - startedAt,
        timedOut,
        aborted,
      }
      settle(() => resolve(result))
    })

    if (isPresent(request.input)) child.stdin.end(request.input)
    else child.stdin.end()
  })
}

/** 引导安装命令的默认硬超时（包管理器安装可能较慢）。 */
const DEFAULT_INSTALL_TIMEOUT_MS = 300_000

export interface ShellCommandResult {
  exitCode: Nullable<number>
  stdout: string
  stderr: string
  timedOut: boolean
}

/**
 * 通过登录 shell 执行一条安装命令字符串。
 *
 * 引导安装的命令来自内建定义（brew/winget/npx 等），需要 shell 解释（含管道/npx）。
 * 用非交互登录 shell（-lc）+ ShellEnv 真实环境执行；刻意不用 -i 交互模式，避免安装器
 * 卡在交互提示。超时后杀进程并标记 timedOut，由上层落到 failed 状态。
 */
export async function runInstallShellCommand(
  command: string,
  options: { timeoutMs?: number; signal?: AbortSignal } = {}
): Promise<ShellCommandResult> {
  const env = await shellEnvService.getShellEnv()
  const shell = shellEnvService.getShellPath(env)
  const timeoutMs = options.timeoutMs && options.timeoutMs > 0 ? options.timeoutMs : DEFAULT_INSTALL_TIMEOUT_MS
  const timers = new TimerScope({ name: 'CliRunner.runInstallShellCommand' })

  return new Promise<ShellCommandResult>((resolve, reject) => {
    let settled = false
    let timedOut = false
    const stdoutChunks: string[] = []
    const stderrChunks: string[] = []

    const child = spawn(shell, ['-lc', command], {
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    })

    const onAbort = () => {
      if (!child.killed) child.kill()
    }
    const settle = (callback: () => void) => {
      if (settled) return
      settled = true
      timers.dispose()
      options.signal?.removeEventListener('abort', onAbort)
      callback()
    }

    timers.after(timeoutMs, () => {
      timedOut = true
      if (!child.killed) child.kill()
    })
    if (options.signal) options.signal.addEventListener('abort', onAbort, { once: true })

    child.stdout.on('data', (chunk: Buffer) => stdoutChunks.push(chunk.toString('utf-8')))
    child.stderr.on('data', (chunk: Buffer) => stderrChunks.push(chunk.toString('utf-8')))

    child.once('error', (error) => {
      settle(() => {
        reject(
          new CliExecutionError(`执行安装命令失败：${formatCliError(error)}`, {
            executable: shell,
            args: ['-lc', command],
            cause: error,
          })
        )
      })
    })
    child.once('close', (exitCode) => {
      settle(() =>
        resolve({
          exitCode,
          stdout: stdoutChunks.join(''),
          stderr: stderrChunks.join(''),
          timedOut,
        })
      )
    })
  })
}

export { buildNonZeroMessage }
