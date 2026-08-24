import { spawn } from 'node:child_process'

import { shellEnvService } from '@main/storage/core/ShellEnv'
import { isPresent } from '@velaros-ai/core'
import { TimerScope } from '@velaros-ai/core/utils/TimerScope'

import { shouldDetachCliProcess, terminateCliProcessTree } from './CliProcessLifecycle'
import { CliExecutionError, formatCliError } from './errors'
import type { CliCommandRequest, CliCommandResult, CliRunner } from './types'

/** 单个 CLI 命令的默认硬超时。 */
const DEFAULT_CLI_TIMEOUT_MS = 60_000
const CLI_FORCE_KILL_DELAY_MS = 1_000

/**
 * 合并 spawn 环境变量。
 *
 * 基座用登录 shell 抓到的真实环境（含用户 PATH），再叠加 connector 声明的 env。
 * value 显式缺省时删除该键。
 */
export async function getCliSpawnEnv(
  extra?: Record<string, string | undefined>
): Promise<NodeJS.ProcessEnv> {
  // ShellEnv 返回缓存快照；调用方叠加/删除键时必须改副本，不能污染后续 CLI 的进程环境。
  const merged: NodeJS.ProcessEnv = { ...(await shellEnvService.getShellEnv()) }
  if (!extra) return merged

  for (const [key, value] of Object.entries(extra)) {
    if (isPresent(value)) merged[key] = value
    else delete merged[key]
  }
  return merged
}

/**
 * 多个官方 Mod 共用的 argv CLI 执行端口。
 *
 * 刻意不经过 shell 字符串拼接：参数以数组直传，避免命令注入。
 * 环境来自登录 shell（复用 ShellEnv 缓存），因此 Electron 缺失 PATH 时也能找到 CLI。
 */
export const runCliCommand: CliRunner = async (
  request: CliCommandRequest
): Promise<CliCommandResult> => {
  const args = [...(request.args ?? [])]
  const timeoutMs =
    request.timeoutMs && request.timeoutMs > 0 ? request.timeoutMs : DEFAULT_CLI_TIMEOUT_MS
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

  const env = await getCliSpawnEnv(request.env)
  const timers = new TimerScope({ name: 'CliRunner.runCliCommand' })

  return new Promise<CliCommandResult>((resolve, reject) => {
    let settled = false
    let timedOut = false
    let aborted = false
    const stdoutChunks: string[] = []
    const stderrChunks: string[] = []

    const child = spawn(request.executable, args, {
      cwd: request.cwd,
      detached: shouldDetachCliProcess(),
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
    })

    const killChild = () => {
      terminateCliProcessTree(child.pid, 'SIGTERM')
      timers.after(
        CLI_FORCE_KILL_DELAY_MS,
        () => {
          if (!settled) terminateCliProcessTree(child.pid, 'SIGKILL')
        },
        { label: 'cli-force-kill', unref: true }
      )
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
