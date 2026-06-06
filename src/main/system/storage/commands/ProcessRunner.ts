import { spawn } from 'node:child_process'

import { TimerScope } from '@velaros/core/utils/TimerScope'

import { AppError } from '@shared/error'

import type { CommandHelper } from '../../../workspace/storage/commands/Helpers'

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
}

interface CommandForegroundRunOptions extends BaseCommandProcessOptions {
  timeoutMs: number
  outputLogPrefix: string
  outputLogDir?: string
  timerName: string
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
  truncated: boolean
  success: boolean
  spawnError: Nullable<Error>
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
    const shellSpec = this.commandHelper.getShellSpec(options.command, options.shellPath || undefined)
    const outputBuffers = this.createOutputBuffers(options.maxOutputChars)
    const outputLog = this.commandHelper.createOutputLog(
      options.outputLogPrefix,
      options.outputLogDir
    )
    const detached = this.commandHelper.shouldDetachForegroundProcess()
    const timers = new TimerScope({ name: options.timerName })

    return new Promise<CommandProcessRunResult>((resolve) => {
      let timedOut = false
      let settled = false

      const child = spawn(shellSpec.file, shellSpec.args, {
        cwd: options.cwd,
        detached,
        env: options.env,
        stdio: ['ignore', 'pipe', 'pipe'],
      })

      const timeoutHandle = timers.after(options.timeoutMs, () => {
        timedOut = true
        this.commandHelper.terminateForegroundProcess(child.pid, 'SIGTERM')

        timers.after(this.commandHelper.getForceKillDelayMs(), () => {
          if (!settled) {
            this.commandHelper.terminateForegroundProcess(child.pid, 'SIGKILL')
          }
        })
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
          truncated,
          success: false,
          spawnError: error,
        })
      })

      child.on('close', async (exitCode, signal) => {
        if (settled) return
        settled = true
        timeoutHandle.cancel()
        timers.dispose()

        const durationMs = Date.now() - startedAt
        const truncated = this.hasTruncatedOutput(outputBuffers)
        const logPath = await this.commandHelper.closeOutputLog(outputLog, truncated)
        const success = !timedOut && exitCode === 0

        resolve({
          exitCode,
          signal,
          stdout: outputBuffers.stdout.text,
          stderr: outputBuffers.stderr.text,
          logPath,
          durationMs,
          timedOut,
          truncated,
          success,
          spawnError: null,
        })
      })
    })
  }

  public launchBackground(
    options: CommandBackgroundLaunchOptions
  ): Promise<CommandBackgroundLaunchResult> {
    const launchCommand = this.commandHelper.createBackgroundLaunchCommand(
      options.command,
      options.shellPath,
      options.logPath
    )
    if (!launchCommand) {
      throw new AppError('PLATFORM', options.unsupportedMessage)
    }

    const startedAt = options.startedAt ?? Date.now()
    const shellSpec = this.commandHelper.getShellSpec(launchCommand, options.shellPath || undefined)
    const outputBuffers = this.createOutputBuffers(options.maxOutputChars)

    return new Promise<CommandBackgroundLaunchResult>((resolve) => {
      let settled = false
      const child = spawn(shellSpec.file, shellSpec.args, {
        cwd: options.cwd,
        env: options.env,
        stdio: ['ignore', 'pipe', 'pipe'],
      })

      child.stdout.on('data', (chunk: Buffer | string) => {
        this.appendOutput(outputBuffers.stdout, chunk)
      })

      child.stderr.on('data', (chunk: Buffer | string) => {
        this.appendOutput(outputBuffers.stderr, chunk)
      })

      child.on('error', (error) => {
        if (settled) return
        settled = true

        resolve({
          exitCode: null,
          signal: null,
          stdout: outputBuffers.stdout.text,
          stderr: outputBuffers.stderr.text,
          logPath: null,
          durationMs: Date.now() - startedAt,
          timedOut: false,
          truncated: this.hasTruncatedOutput(outputBuffers),
          success: false,
          spawnError: error,
          pid: null,
        })
      })

      child.on('close', (exitCode, signal) => {
        if (settled) return
        settled = true

        const pid = this.commandHelper.extractBackgroundPid(outputBuffers.stdout.text)
        const stdout = this.commandHelper.stripBackgroundPidMarker(outputBuffers.stdout.text)
        const success = exitCode === 0 && !!pid

        resolve({
          exitCode,
          signal,
          stdout,
          stderr: outputBuffers.stderr.text,
          logPath: options.logPath,
          durationMs: Date.now() - startedAt,
          timedOut: false,
          truncated: this.hasTruncatedOutput(outputBuffers),
          success,
          spawnError: null,
          pid,
        })
      })
    })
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
export type {
  CommandBackgroundLaunchOptions,
  CommandBackgroundLaunchResult,
  CommandForegroundRunOptions,
  CommandProcessRunResult,
}
