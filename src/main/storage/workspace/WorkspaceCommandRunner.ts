import { spawn } from 'child_process'
import { randomUUID } from 'crypto'
import { tmpdir } from 'os'
import { join } from 'path'
import type { WorkspaceCommandResult, WorkspaceRunCommandOptions } from '@shared/types'
import { AppError } from '@shared/error'
import { shellEnvironmentService } from '../core/ShellEnvironmentService'
import { systemBackgroundTaskStore } from '../system/SystemBackgroundTaskStore'
import { systemCommandJournalStore } from '../system/SystemCommandJournalStore'
import { systemToolEnvironmentStore } from '../system/SystemToolEnvironmentStore'
import type { WorkspaceCommandHelper } from './utils/WorkspaceCommandHelper'
import type { WorkspacePathHelper } from './utils/WorkspacePathHelper'
import type { WorkspaceVerificationHelper } from './utils/WorkspaceVerificationHelper'

const log = Log.tag('WorkspaceCommandRunner')

class WorkspaceCommandRunner {
  constructor(
    private readonly workspaceCommandHelper: WorkspaceCommandHelper,
    private readonly workspacePathHelper: WorkspacePathHelper,
    private readonly workspaceVerificationHelper: WorkspaceVerificationHelper
  ) {}

  async runCommand(
    command: string,
    options: WorkspaceRunCommandOptions = {},
    allowDangerous: boolean = false
  ): Promise<WorkspaceCommandResult> {
    const normalizedCommand = this.workspaceCommandHelper.validateCommand(command, allowDangerous)
    this.workspacePathHelper.assertCommandIsModelVisible(normalizedCommand)
    const cwdPath = this.workspacePathHelper.resolveWithinRoot(options.cwd ?? '.')
    this.workspacePathHelper.assertPathIsModelVisible(cwdPath)
    const absoluteCwd = this.workspacePathHelper.toAbsolutePath(cwdPath)
    const timeoutMs = this.workspaceCommandHelper.normalizeTimeoutMs(options.timeoutMs)
    const shellEnv = await shellEnvironmentService.getShellEnv()
    const shellPath = shellEnvironmentService.getShellPath(shellEnv)
    const startedAt = Date.now()
    const runId = randomUUID()

    this.safeRecordCommandStart(
      runId,
      normalizedCommand,
      absoluteCwd,
      startedAt,
      options.background === true
    )

    log.info('workspace command start', {
      command: normalizedCommand.truncate(120),
      cwd: absoluteCwd,
      timeoutMs,
      background: options.background === true,
    })

    if (options.background) {
      return this.runBackgroundCommand(
        runId,
        normalizedCommand,
        cwdPath,
        absoluteCwd,
        shellEnv,
        shellPath,
        startedAt,
        options.maxOutputChars
      )
    }

    const shellSpec = this.workspaceCommandHelper.getShellSpec(normalizedCommand, shellPath)
    const stdoutBuffer = this.workspaceCommandHelper.createOutputBuffer(options.maxOutputChars)
    const stderrBuffer = this.workspaceCommandHelper.createOutputBuffer(options.maxOutputChars)
    const outputLog = this.workspaceCommandHelper.createOutputLog('vela-command')
    const detached = this.workspaceCommandHelper.shouldDetachForegroundProcess()

    return new Promise<WorkspaceCommandResult>((resolve, reject) => {
      let timedOut = false
      let settled = false

      const child = spawn(shellSpec.file, shellSpec.args, {
        cwd: cwdPath,
        detached,
        env: shellEnv,
        stdio: ['ignore', 'pipe', 'pipe'],
      })

      const timeoutHandle = setTimeout(() => {
        timedOut = true
        this.workspaceCommandHelper.terminateForegroundProcess(child.pid, 'SIGTERM')

        setTimeout(() => {
          if (!settled) {
            this.workspaceCommandHelper.terminateForegroundProcess(child.pid, 'SIGKILL')
          }
        }, this.workspaceCommandHelper.getForceKillDelayMs())
      }, timeoutMs)

      child.stdout.on('data', (chunk: Buffer | string) => {
        const text = chunk.toString()
        this.workspaceCommandHelper.appendOutput(stdoutBuffer, text)
        this.workspaceCommandHelper.appendOutputLog(outputLog, text)
      })

      child.stderr.on('data', (chunk: Buffer | string) => {
        const text = chunk.toString()
        this.workspaceCommandHelper.appendOutput(stderrBuffer, text)
        this.workspaceCommandHelper.appendOutputLog(outputLog, text)
      })

      child.on('error', async (error) => {
        if (settled) return
        settled = true
        clearTimeout(timeoutHandle)
        const truncated = stdoutBuffer.truncated || stderrBuffer.truncated
        const logPath = await this.workspaceCommandHelper.closeOutputLog(outputLog, truncated)
        const result = this.buildSpawnFailureResult(
          normalizedCommand,
          absoluteCwd,
          startedAt,
          stdoutBuffer.text,
          stderrBuffer.text,
          error,
          truncated,
          false,
          logPath
        )
        this.safeCompleteCommandRun(runId, result)
        reject(new AppError('PLATFORM', `命令执行失败：${error.message}`, error))
      })

      child.on('close', async (exitCode, signal) => {
        if (settled) return
        settled = true
        clearTimeout(timeoutHandle)

        const durationMs = Date.now() - startedAt
        const truncated = stdoutBuffer.truncated || stderrBuffer.truncated
        const logPath = await this.workspaceCommandHelper.closeOutputLog(outputLog, truncated)
        const result: WorkspaceCommandResult = {
          command: normalizedCommand,
          cwd: absoluteCwd,
          exitCode,
          signal,
          stdout: stdoutBuffer.text,
          stderr: stderrBuffer.text,
          logPath,
          durationMs,
          timedOut,
          truncated,
          success: !timedOut && exitCode === 0,
          verification: this.workspaceVerificationHelper.summarize(
            normalizedCommand,
            stdoutBuffer.text,
            stderrBuffer.text,
            timedOut,
            !timedOut && exitCode === 0
          ),
          systemToolSuggestion: systemToolEnvironmentStore.createSuggestionFromCommandResult({
            scope: 'workspace',
            command: normalizedCommand,
            stderr: stderrBuffer.text,
            exitCode,
          }),
        }

        this.safeCompleteCommandRun(runId, result)

        log.info('workspace command done', {
          command: normalizedCommand.truncate(120),
          cwd: result.cwd,
          exitCode,
          signal,
          durationMs,
          timedOut,
          truncated: result.truncated,
        })

        resolve(result)
      })
    })
  }

  private runBackgroundCommand(
    runId: string,
    command: string,
    cwdPath: string,
    absoluteCwd: string,
    shellEnv: NodeJS.ProcessEnv,
    shellPath: string,
    startedAt: number,
    maxOutputChars?: number
  ): Promise<WorkspaceCommandResult> {
    if (process.platform === 'win32') {
      throw new AppError('PLATFORM', '当前暂不支持在 Windows 上以后台方式启动命令。')
    }

    const logPath = join(
      tmpdir(),
      `vela-bg-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.log`
    )
    const launchCommand = this.workspaceCommandHelper.createBackgroundLaunchCommand(
      command,
      shellPath,
      logPath
    )
    const shellSpec = this.workspaceCommandHelper.getShellSpec(launchCommand, shellPath)
    const stdoutBuffer = this.workspaceCommandHelper.createOutputBuffer(maxOutputChars)
    const stderrBuffer = this.workspaceCommandHelper.createOutputBuffer(maxOutputChars)

    return new Promise<WorkspaceCommandResult>((resolve, reject) => {
      let settled = false
      const child = spawn(shellSpec.file, shellSpec.args, {
        cwd: cwdPath,
        env: shellEnv,
        stdio: ['ignore', 'pipe', 'pipe'],
      })

      child.stdout.on('data', (chunk: Buffer | string) => {
        this.workspaceCommandHelper.appendOutput(stdoutBuffer, chunk.toString())
      })

      child.stderr.on('data', (chunk: Buffer | string) => {
        this.workspaceCommandHelper.appendOutput(stderrBuffer, chunk.toString())
      })

      child.on('error', (error) => {
        if (settled) return
        settled = true
        const result = this.buildSpawnFailureResult(
          command,
          absoluteCwd,
          startedAt,
          stdoutBuffer.text,
          stderrBuffer.text,
          error,
          stdoutBuffer.truncated || stderrBuffer.truncated,
          true
        )
        this.safeCompleteCommandRun(runId, result)
        reject(new AppError('PLATFORM', `后台命令启动失败：${error.message}`, error))
      })

      child.on('close', (exitCode, signal) => {
        if (settled) return
        settled = true

        const durationMs = Date.now() - startedAt
        const pid = this.workspaceCommandHelper.extractBackgroundPid(stdoutBuffer.text)
        const cleanedStdout = this.workspaceCommandHelper.stripBackgroundPidMarker(
          stdoutBuffer.text
        )
        const success = exitCode === 0 && !!pid
        const result: WorkspaceCommandResult = {
          command,
          cwd: absoluteCwd,
          exitCode,
          signal,
          stdout: cleanedStdout,
          stderr: stderrBuffer.text,
          durationMs,
          timedOut: false,
          truncated: stdoutBuffer.truncated || stderrBuffer.truncated,
          success,
          backgroundProcess: {
            pid,
            logPath,
            ports: [],
            reason: null,
            terminateCommand: pid ? this.workspaceCommandHelper.buildTerminateCommand(pid) : null,
            forceTerminateCommand: pid
              ? this.workspaceCommandHelper.buildTerminateCommand(pid, true)
              : null,
            fallbackTerminateCommand:
              this.workspaceCommandHelper.buildFallbackTerminateCommand(command),
            requested: true,
            autoStarted: false,
          },
          verification: this.workspaceVerificationHelper.summarize(
            command,
            cleanedStdout,
            stderrBuffer.text,
            false,
            success
          ),
          systemToolSuggestion: systemToolEnvironmentStore.createSuggestionFromCommandResult({
            scope: 'workspace',
            command,
            stderr: stderrBuffer.text,
            exitCode,
          }),
        }

        this.safeCompleteCommandRun(runId, result)
        this.safeRecordBackgroundTask(runId, result, startedAt)

        log.info('workspace background command done', {
          command: command.truncate(120),
          cwd: result.cwd,
          exitCode,
          signal,
          pid,
          durationMs,
          truncated: result.truncated,
          success,
        })

        resolve(result)
      })
    })
  }

  private buildSpawnFailureResult(
    command: string,
    cwd: string,
    startedAt: number,
    stdout: string,
    stderr: string,
    error: Error,
    truncated: boolean,
    background: boolean = false,
    logPath: string | null = null
  ): WorkspaceCommandResult {
    const failureStderr = stderr.trim() ? `${stderr.trim()}\n${error.message}` : error.message

    return {
      command,
      cwd,
      exitCode: null,
      signal: null,
      stdout,
      stderr: failureStderr,
      logPath,
      durationMs: Date.now() - startedAt,
      timedOut: false,
      truncated,
      success: false,
      backgroundProcess: background ? null : undefined,
      verification: this.workspaceVerificationHelper.summarize(
        command,
        stdout,
        failureStderr,
        false,
        false
      ),
      systemToolSuggestion: systemToolEnvironmentStore.createSuggestionFromCommandResult({
        scope: 'workspace',
        command,
        stderr: failureStderr,
        exitCode: null,
      }),
    }
  }

  private safeRecordCommandStart(
    runId: string,
    command: string,
    cwd: string,
    startedAt: number,
    background: boolean
  ): void {
    try {
      systemCommandJournalStore.recordCommandStart({
        id: runId,
        scope: 'workspace',
        command,
        cwd,
        startedAt,
        background,
      })
    } catch (error) {
      log.warn('failed to record workspace command start', error)
    }
  }

  private safeCompleteCommandRun(runId: string, result: WorkspaceCommandResult): void {
    try {
      systemCommandJournalStore.completeCommandRun(runId, result)
    } catch (error) {
      log.warn('failed to complete workspace command journal record', error)
    }
  }

  private safeRecordBackgroundTask(
    runId: string,
    result: WorkspaceCommandResult,
    startedAt: number
  ): void {
    if (!result.backgroundProcess?.pid) {
      return
    }

    try {
      systemBackgroundTaskStore.recordBackgroundTask({
        runId,
        scope: 'workspace',
        startedAt,
        result,
      })
    } catch (error) {
      log.warn('failed to record workspace background task', error)
    }
  }
}
export { WorkspaceCommandRunner }
