import { spawn } from 'node:child_process'
import { closeSync, openSync } from 'node:fs'

import type { CommandHelper } from '@main/host/commands/CommandHelper'
import {
  buildCommandSandboxSpawnSpec,
  type CommandSandboxSpawnSpecResult,
  type CommandSandboxSpec,
  FailClosedCommandSandboxSpec,
} from '@main/host/commands/CommandSandbox'
import { isPresent, Log, toNullable, truncate } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { TimerScope } from '@velaros-ai/core/utils/TimerScope'
import type { CommandSpec, SystemProcessConfinementEvidence } from '@velaros-ai/system'

type CommandOutputBuffer = ReturnType<CommandHelper['createOutputBuffer']>
type CommandOutputLog = ReturnType<CommandHelper['createOutputLog']>

interface CommandOutputBuffers {
  stdout: CommandOutputBuffer
  stderr: CommandOutputBuffer
}

interface BaseCommandProcessOptions {
  command: string
  cwd: string
  env: NodeJS.ProcessEnv
  shellPath: string
  maxOutputChars?: number
  startedAt?: number
  /**
   * 必填：本次执行的沙箱档位由调用方显式声明。
   *
   * 这里不给默认值，是为了让「忘记声明」在编译期就炸，而不是悄悄退化成裸进程；
   * 真要放宽（system 空间那种全放开）也必须写在调用点上，连同理由一起可审计。
   */
  sandbox: CommandSandboxSpec
}

interface CommandForegroundRunOptions extends BaseCommandProcessOptions {
  timeoutMs: number
  outputLogPrefix: string
  outputLogDir?: string
  timerName: string
  abortSignal?: AbortSignal
}

interface CommandBackgroundLaunchOptions extends BaseCommandProcessOptions {
  logPath: string
  unsupportedMessage: string
}

interface CommandProcessRunResult {
  exitCode: Nullable<number>
  signal: Nullable<string>
  stdout: string
  stderr: string
  logPath: Nullable<string>
  durationMs: number
  timedOut: boolean
  aborted: boolean
  truncated: boolean
  success: boolean
  spawnError: Nullable<Error>
  confinement: SystemProcessConfinementEvidence
}

interface CommandBackgroundLaunchResult extends CommandProcessRunResult {
  pid: Nullable<number>
}

/**
 * 命令进程执行核心。
 *
 * workspace/system 命令执行器共享这里的进程启动、输出缓冲、完整日志、超时和后台 pid 解析。
 * 调用方仍保留各自的路径策略、journal scope、验证摘要和返回类型组装。
 */
class CommandProcessRunner {
  constructor(private readonly commandHelper: CommandHelper) {}

  public runForeground(options: CommandForegroundRunOptions): Promise<CommandProcessRunResult> {
    const startedAt = options.startedAt ?? Date.now()
    const shellSpec = this.commandHelper.getShellSpec(
      options.command,
      options.shellPath || undefined
    )
    const spawnSpec = this.resolveSpawnSpec(shellSpec, options)
    const outputBuffers = this.createOutputBuffers(options.maxOutputChars)
    const outputLog = this.commandHelper.createOutputLog(
      options.outputLogPrefix,
      options.outputLogDir
    )
    const detached = this.commandHelper.shouldDetachForegroundProcess()
    const timers = new TimerScope({ name: options.timerName })

    return new Promise<CommandProcessRunResult>((resolve) => {
      let timedOut = false
      let aborted = false
      let settled = false

      const child = spawn(spawnSpec.spec.file, spawnSpec.spec.args, {
        cwd: options.cwd,
        detached,
        env: options.env,
        stdio: ['ignore', 'pipe', 'pipe'],
      })

      const terminateChild = (signal: NodeJS.Signals): void => {
        this.commandHelper.terminateForegroundProcess(child.pid, signal)
        timers.after(
          this.commandHelper.getForceKillDelayMs(),
          () => {
            if (!settled) {
              this.commandHelper.terminateForegroundProcess(child.pid, 'SIGKILL')
            }
          },
          { label: `${options.timerName}.force-kill`, unref: true }
        )
      }

      const onAbort = (): void => {
        if (settled) return
        aborted = true
        terminateChild('SIGTERM')
      }

      if (options.abortSignal?.aborted) {
        onAbort()
      } else {
        options.abortSignal?.addEventListener('abort', onAbort, { once: true })
      }

      const timeoutHandle = timers.after(options.timeoutMs, () => {
        timedOut = true
        terminateChild('SIGTERM')
      })

      child.stdout.on('data', (chunk: Buffer | string) => {
        this.appendOutput(outputBuffers.stdout, chunk, outputLog)
      })

      child.stderr.on('data', (chunk: Buffer | string) => {
        this.appendOutput(outputBuffers.stderr, chunk, outputLog)
      })

      child.on('error', async (error) => {
        if (settled) return
        settled = true
        options.abortSignal?.removeEventListener('abort', onAbort)
        timeoutHandle.cancel()
        timers.dispose()

        const truncated = this.hasTruncatedOutput(outputBuffers)
        const logPath = await this.commandHelper.closeOutputLog(outputLog, truncated)
        resolve({
          exitCode: null,
          signal: null,
          stdout: outputBuffers.stdout.text,
          stderr: outputBuffers.stderr.text,
          logPath,
          durationMs: Date.now() - startedAt,
          timedOut: false,
          aborted,
          truncated,
          success: false,
          spawnError: error,
          confinement: spawnSpec.evidence,
        })
      })

      child.on('close', async (exitCode, signal) => {
        if (settled) return
        settled = true
        options.abortSignal?.removeEventListener('abort', onAbort)
        timeoutHandle.cancel()
        this.commandHelper.reapForegroundProcessGroupAfterExit(child.pid, options.command)
        timers.dispose()

        const durationMs = Date.now() - startedAt
        const truncated = this.hasTruncatedOutput(outputBuffers)
        const logPath = await this.commandHelper.closeOutputLog(outputLog, truncated)
        const success = !timedOut && !aborted && exitCode === 0

        resolve({
          exitCode,
          signal,
          stdout: outputBuffers.stdout.text,
          stderr: outputBuffers.stderr.text,
          logPath,
          durationMs,
          timedOut,
          aborted,
          truncated,
          success,
          spawnError: null,
          confinement: spawnSpec.evidence,
        })
      })
    })
  }

  public launchBackground(
    options: CommandBackgroundLaunchOptions
  ): Promise<CommandBackgroundLaunchResult> {
    const supportedLaunch = this.commandHelper.createBackgroundLaunchCommand(
      options.command,
      options.shellPath,
      options.logPath
    )
    if (!supportedLaunch) {
      throw new AppError('PLATFORM', options.unsupportedMessage)
    }

    const startedAt = options.startedAt ?? Date.now()
    const shellSpec = this.commandHelper.getShellSpec(
      options.command,
      options.shellPath || undefined
    )
    const spawnSpec = this.resolveSpawnSpec(shellSpec, options)
    const outputBuffers = this.createOutputBuffers(options.maxOutputChars)

    return new Promise<CommandBackgroundLaunchResult>((resolve) => {
      let settled = false
      let launched = false
      let logFd: Nullable<number> = null
      const closeLogFd = (): void => {
        if (!isPresent(logFd)) return
        closeSync(logFd)
        logFd = null
      }

      logFd = openSync(options.logPath, 'a')
      const child = spawn(spawnSpec.spec.file, spawnSpec.spec.args, {
        cwd: options.cwd,
        env: options.env,
        detached: this.commandHelper.shouldDetachForegroundProcess(),
        stdio: ['ignore', logFd, logFd],
      })
      child.unref()

      child.on('error', (error) => {
        if (launched) {
          Log.tag('CommandProcessRunner').warn('background command process failed after launch', {
            command: options.command,
            cwd: options.cwd,
            error,
          })
          return
        }
        if (settled) return
        settled = true
        closeLogFd()

        resolve({
          exitCode: null,
          signal: null,
          stdout: outputBuffers.stdout.text,
          stderr: outputBuffers.stderr.text,
          logPath: null,
          durationMs: Date.now() - startedAt,
          timedOut: false,
          aborted: false,
          truncated: this.hasTruncatedOutput(outputBuffers),
          success: false,
          spawnError: error,
          pid: null,
          confinement: spawnSpec.evidence,
        })
      })

      setImmediate(() => {
        if (settled) return
        settled = true
        launched = true
        closeLogFd()

        const pid = toNullable(child.pid)
        const success = !!pid

        resolve({
          exitCode: success ? 0 : null,
          signal: null,
          stdout: outputBuffers.stdout.text,
          stderr: outputBuffers.stderr.text,
          logPath: options.logPath,
          durationMs: Date.now() - startedAt,
          timedOut: false,
          aborted: false,
          truncated: this.hasTruncatedOutput(outputBuffers),
          success,
          spawnError: null,
          pid,
          confinement: spawnSpec.evidence,
        })
      })
    })
  }

  /**
   * 解析本次执行的沙箱档位。
   *
   * 两层 fail-closed：类型层要求调用方显式声明；万一从非 TypeScript 路径进来缺了声明，
   * 运行期兜底成最严档而不是裸进程。裸进程只可能来自调用方显式的 mode: 'off'，
   * 这种情况必须留下一条可审计的告警——没有沙箱可以是产品选择，但不能是无声的。
   */
  private resolveSpawnSpec(
    shellSpec: CommandSpec,
    options: BaseCommandProcessOptions
  ): CommandSandboxSpawnSpecResult {
    const spawnSpec = buildCommandSandboxSpawnSpec(
      shellSpec,
      options.sandbox ?? FailClosedCommandSandboxSpec
    )
    if (spawnSpec.evidence.enforcement === 'none') {
      Log.tag('CommandProcessRunner').warn('command runs without process confinement', {
        command: truncate(options.command, 120),
        cwd: options.cwd,
        mode: spawnSpec.evidence.mode,
        reason: spawnSpec.evidence.reason,
      })
    }
    return spawnSpec
  }

  private createOutputBuffers(maxOutputChars?: number): CommandOutputBuffers {
    return {
      stdout: this.commandHelper.createOutputBuffer(maxOutputChars),
      stderr: this.commandHelper.createOutputBuffer(maxOutputChars),
    }
  }

  private appendOutput(
    buffer: CommandOutputBuffer,
    chunk: Buffer | string,
    outputLog?: CommandOutputLog
  ): void {
    const text = chunk.toString()
    this.commandHelper.appendOutput(buffer, text)
    if (outputLog) {
      this.commandHelper.appendOutputLog(outputLog, text)
    }
  }

  private hasTruncatedOutput(outputBuffers: CommandOutputBuffers): boolean {
    return outputBuffers.stdout.truncated || outputBuffers.stderr.truncated
  }
}

export { CommandProcessRunner }
