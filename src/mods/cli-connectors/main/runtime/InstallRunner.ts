import { spawn } from 'node:child_process'

import { CliExecutionError, formatCliError } from '@main/ports/cli'
import {
  resolveCliShellCommandSpec,
  shouldDetachCliProcess,
  terminateCliProcessTree,
} from '@main/ports/cli/CliProcessLifecycle'
import { shellEnvService } from '@main/storage/core/ShellEnv'
import { AppError } from '@velaros-ai/core/error'
import { TimerScope } from '@velaros-ai/core/utils/TimerScope'

const DEFAULT_INSTALL_TIMEOUT_MS = 300_000
const INSTALL_FORCE_KILL_DELAY_MS = 1_000

interface ShellCommandResult {
  exitCode: Nullable<number>
  stdout: string
  stderr: string
  timedOut: boolean
}

/** 内建安装引导专用 shell runner；普通 CLI 执行继续走 Host 的 argv-only 公共端口。 */
export async function runInstallShellCommand(
  command: string,
  options: { timeoutMs?: number; signal?: AbortSignal } = {}
): Promise<ShellCommandResult> {
  if (options.signal?.aborted)
    throw new AppError('PERMISSION', '安装命令在启动前已被取消。')

  const env = await shellEnvService.getShellEnv()
  const shellSpec = resolveCliShellCommandSpec(command, env)
  const timeoutMs =
    options.timeoutMs && options.timeoutMs > 0 ? options.timeoutMs : DEFAULT_INSTALL_TIMEOUT_MS
  const timers = new TimerScope({ name: 'CliConnectorInstallRunner' })

  return new Promise<ShellCommandResult>((resolve, reject) => {
    let settled = false
    let timedOut = false
    const stdoutChunks: string[] = []
    const stderrChunks: string[] = []
    const child = spawn(shellSpec.file, shellSpec.args, {
      detached: shouldDetachCliProcess(),
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    })

    const terminate = (): void => {
      terminateCliProcessTree(child.pid, 'SIGTERM')
      timers.after(
        INSTALL_FORCE_KILL_DELAY_MS,
        () => {
          if (!settled) terminateCliProcessTree(child.pid, 'SIGKILL')
        },
        { label: 'install-command-force-kill', unref: true }
      )
    }
    const onAbort = (): void => {
      terminate()
    }
    const settle = (callback: () => void): void => {
      if (settled) return
      settled = true
      timers.dispose()
      options.signal?.removeEventListener('abort', onAbort)
      callback()
    }

    timers.after(timeoutMs, () => {
      timedOut = true
      terminate()
    })
    options.signal?.addEventListener('abort', onAbort, { once: true })

    child.stdout.on('data', (chunk: Buffer) => stdoutChunks.push(chunk.toString('utf-8')))
    child.stderr.on('data', (chunk: Buffer) => stderrChunks.push(chunk.toString('utf-8')))
    child.once('error', (error) => {
      settle(() => {
        reject(
          new CliExecutionError(`执行安装命令失败：${formatCliError(error)}`, {
            executable: shellSpec.file,
            args: shellSpec.args,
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
