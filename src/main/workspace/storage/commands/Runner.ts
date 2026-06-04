import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { TimerScope } from '@velaros/core/utils/TimerScope'

import { AppError } from '@shared/error'
import type {
  WorkspaceBackgroundProcessInfo,
  WorkspaceCommandResult,
  WorkspaceRunCommandOptions,
} from '@shared/types'

import { shellEnvService } from '../../../storage/core/ShellEnv'
import { systemBackgroundTaskStore } from '../../../system/storage/commands/BackgroundTasks'
import { systemCommandJournalStore } from '../../../system/storage/commands/Journal'
import { systemToolEnvironmentStore } from '../../../system/storage/commands/ToolEnv'
import type { WorkspacePaths } from '../../Paths'

import type { CommandHelper } from './Helpers'
import type { CommandVerification } from './Verification'

const log = Log.tag('CommandRunner')

type WorkspaceCommandOutputBuffer = ReturnType<CommandHelper['createOutputBuffer']>
type WorkspaceCommandOutputLog = ReturnType<CommandHelper['createOutputLog']>

interface WorkspaceCommandOutputBuffers {
  stdout: WorkspaceCommandOutputBuffer
  stderr: WorkspaceCommandOutputBuffer
}

interface BuildWorkspaceCommandResultOptions {
  command: string
  cwd: string
  exitCode: Nullable<number>
  signal: Nullable<string>
  stdout: string
  stderr: string
  logPath?: LooseOptional<string>
  durationMs: number
  timedOut: boolean
  truncated: boolean
  success: boolean
  backgroundProcess?: LooseOptional<WorkspaceBackgroundProcessInfo>
}

/**
 * 工作区命令执行器。
 *
 * 负责把模型请求的命令放进受控的工作区 cwd 中执行，并在执行前做危险命令、路径可见性、
 * 超时、输出截断和命令日志记录。前台命令会等待结果，后台命令只负责启动并记录 pid/log。
 */
class CommandRunner {
  constructor(
    private readonly commandHelper: CommandHelper,
    private readonly workspacePaths: WorkspacePaths,
    private readonly commandVerification: CommandVerification
  ) {}

  /**
   * 执行一条工作区命令。
   *
   * 执行流程：
   * 1. 校验命令文本和 cwd，确保都在模型允许看到的范围内。
   * 2. 准备 shell 环境、超时、输出缓冲和命令流水记录。
   * 3. 根据 background 选择前台等待或后台启动。
   * 4. 结束时统一生成 verification 和系统工具安装建议。
   */
  public async runCommand(
    command: string,
    options: WorkspaceRunCommandOptions = {},
    allowDangerous = false
  ): Promise<WorkspaceCommandResult> {
    const normalizedCommand = this.commandHelper.validateCommand(command, allowDangerous)
    this.workspacePaths.assertCommandIsModelVisible(normalizedCommand)
    const cwdPath = this.workspacePaths.resolveWithinRoot(options.cwd ?? '.')
    this.workspacePaths.assertPathIsModelVisible(cwdPath)
    const absoluteCwd = this.workspacePaths.toAbsolutePath(cwdPath)
    const timeoutMs = this.commandHelper.normalizeTimeoutMs(options.timeoutMs)
    const shellEnv = await shellEnvService.getShellEnv()
    const shellPath = shellEnvService.getShellPath(shellEnv)
    const startedAt = Date.now()
    const runId = randomUUID()
    const sessionId = toNullable(options.sessionId?.trim())

    // 命令流水是辅助功能，失败不能影响真实命令执行，所以用 safe 包裹。
    this.safeRecordCommandStart(
      runId,
      normalizedCommand,
      absoluteCwd,
      startedAt,
      !!options.background,
      sessionId
    )

    log.info('workspace command start', {
      command: normalizedCommand.truncate(120),
      cwd: absoluteCwd,
      timeoutMs,
      background: !!options.background,
    })

    // 后台命令走独立路径：返回 pid、日志路径和终止命令，而不是长时间占住请求。
    if (options.background) return this.runBackgroundCommand(
        runId,
        normalizedCommand,
        cwdPath,
        absoluteCwd,
        shellEnv,
        shellPath,
        startedAt,
        options.maxOutputChars,
        sessionId
      )

    const shellSpec = this.commandHelper.getShellSpec(normalizedCommand, shellPath || undefined)
    const outputBuffers = this.createOutputBuffers(options.maxOutputChars)
    const logBaseDir = await this.resolveCommandLogDir()
    const outputLog = this.commandHelper.createOutputLog('vela-command', logBaseDir || undefined)
    const detached = this.commandHelper.shouldDetachForegroundProcess()

    const timers = new TimerScope({ name: 'WorkspaceCommandRunner.runCommand' })
    return new Promise<WorkspaceCommandResult>((resolve, reject) => {
      let timedOut = false
      let settled = false

      const child = spawn(shellSpec.file, shellSpec.args, {
        cwd: cwdPath,
        detached,
        env: shellEnv,
        stdio: ['ignore', 'pipe', 'pipe'],
      })

      // 前台命令超时后先 SIGTERM，若进程仍未关闭再延迟 SIGKILL。
      const timeoutHandle = timers.after(timeoutMs, () => {
        timedOut = true
        this.commandHelper.terminateForegroundProcess(child.pid, 'SIGTERM')

        timers.after(this.commandHelper.getForceKillDelayMs(), () => {
          if (!settled) {
            this.commandHelper.terminateForegroundProcess(child.pid, 'SIGKILL')
          }
        })
      })

      // stdout/stderr 同时进入短缓冲和完整日志；短缓冲用于返回给模型。
      child.stdout.on('data', (chunk: Buffer | string) => {
        this.appendCommandOutput(outputBuffers.stdout, chunk, outputLog)
      })

      child.stderr.on('data', (chunk: Buffer | string) => {
        this.appendCommandOutput(outputBuffers.stderr, chunk, outputLog)
      })

      // spawn 本身失败时不会触发正常 close 结果，这里构造一个失败结果用于日志闭环。
      child.on('error', async (error) => {
        if (settled) return
        settled = true
        timeoutHandle.cancel()
        timers.dispose()
        const truncated = this.hasTruncatedOutput(outputBuffers)
        const logPath = await this.commandHelper.closeOutputLog(outputLog, truncated)
        const result = this.buildSpawnFailureResult(
          normalizedCommand,
          absoluteCwd,
          startedAt,
          outputBuffers.stdout.text,
          outputBuffers.stderr.text,
          error,
          truncated,
          false,
          logPath
        )
        this.safeCompleteCommandRun(runId, result)
        reject(new AppError('PLATFORM', `命令执行失败：${error.message}`, error))
      })

      // close 是前台命令的正常收口点：计算耗时、关闭输出日志、生成结构化结果。
      child.on('close', async (exitCode, signal) => {
        if (settled) return
        settled = true
        timeoutHandle.cancel()
        timers.dispose()

        const durationMs = Date.now() - startedAt
        const truncated = this.hasTruncatedOutput(outputBuffers)
        const logPath = await this.commandHelper.closeOutputLog(outputLog, truncated)
        const success = !timedOut && exitCode === 0
        const result = this.buildCommandResult({
          command: normalizedCommand,
          cwd: absoluteCwd,
          exitCode,
          signal,
          stdout: outputBuffers.stdout.text,
          stderr: outputBuffers.stderr.text,
          logPath,
          durationMs,
          timedOut,
          truncated,
          success,
        })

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

  /**
   * 启动后台命令。
   *
   * 实际执行的是一条包装后的 launchCommand：它把原始命令放到后台、输出写入临时日志，
   * 并把 pid 标记写到 stdout，便于这里解析后返回给 UI。
   */
  private runBackgroundCommand(
    runId: string,
    command: string,
    cwdPath: string,
    absoluteCwd: string,
    shellEnv: NodeJS.ProcessEnv,
    shellPath: string,
    startedAt: number,
    maxOutputChars?: number,
    sessionId: Nullable<string> = null
  ): Promise<WorkspaceCommandResult> {
    const logPath = join(
      tmpdir(),
      `vela-bg-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.log`
    )
    const launchCommand = this.commandHelper.createBackgroundLaunchCommand(
      command,
      shellPath,
      logPath
    )
    if (!launchCommand) {
      throw new AppError('PLATFORM', '当前暂不支持在 Windows 上以后台方式启动命令。')
    }
    const shellSpec = this.commandHelper.getShellSpec(launchCommand, shellPath || undefined)
    const outputBuffers = this.createOutputBuffers(maxOutputChars)

    return new Promise<WorkspaceCommandResult>((resolve, reject) => {
      let settled = false
      const child = spawn(shellSpec.file, shellSpec.args, {
        cwd: cwdPath,
        env: shellEnv,
        stdio: ['ignore', 'pipe', 'pipe'],
      })

      // 后台启动命令自身的 stdout 主要承载 pid 标记，不是业务命令的完整输出。
      child.stdout.on('data', (chunk: Buffer | string) => {
        this.appendCommandOutput(outputBuffers.stdout, chunk)
      })

      child.stderr.on('data', (chunk: Buffer | string) => {
        this.appendCommandOutput(outputBuffers.stderr, chunk)
      })

      child.on('error', (error) => {
        if (settled) return
        settled = true
        const result = this.buildSpawnFailureResult(
          command,
          absoluteCwd,
          startedAt,
          outputBuffers.stdout.text,
          outputBuffers.stderr.text,
          error,
          this.hasTruncatedOutput(outputBuffers),
          true
        )
        this.safeCompleteCommandRun(runId, result)
        reject(new AppError('PLATFORM', `后台命令启动失败：${error.message}`, error))
      })

      // 启动器退出后，如果拿到了 pid，就说明后台任务已经成功交给系统继续运行。
      child.on('close', (exitCode, signal) => {
        if (settled) return
        settled = true

        const durationMs = Date.now() - startedAt
        const pid = this.commandHelper.extractBackgroundPid(outputBuffers.stdout.text)
        const cleanedStdout = this.commandHelper.stripBackgroundPidMarker(
          outputBuffers.stdout.text
        )
        const success = exitCode === 0 && !!pid
        const result = this.buildCommandResult({
          command,
          cwd: absoluteCwd,
          exitCode,
          signal,
          stdout: cleanedStdout,
          stderr: outputBuffers.stderr.text,
          durationMs,
          timedOut: false,
          truncated: this.hasTruncatedOutput(outputBuffers),
          success,
          backgroundProcess: this.buildBackgroundProcessInfo(
            command,
            pid,
            logPath,
            runId,
            sessionId
          ),
        })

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

  private createOutputBuffers(maxOutputChars?: number): WorkspaceCommandOutputBuffers {
    return {
      stdout: this.commandHelper.createOutputBuffer(maxOutputChars),
      stderr: this.commandHelper.createOutputBuffer(maxOutputChars),
    }
  }

  private appendCommandOutput(
    buffer: WorkspaceCommandOutputBuffer,
    chunk: Buffer | string,
    outputLog?: WorkspaceCommandOutputLog
  ): void {
    const text = chunk.toString()
    this.commandHelper.appendOutput(buffer, text)
    if (outputLog) {
      this.commandHelper.appendOutputLog(outputLog, text)
    }
  }

  private hasTruncatedOutput(outputBuffers: WorkspaceCommandOutputBuffers): boolean {
    return outputBuffers.stdout.truncated || outputBuffers.stderr.truncated
  }

  private buildCommandResult({
    command,
    cwd,
    exitCode,
    signal,
    stdout,
    stderr,
    logPath,
    durationMs,
    timedOut,
    truncated,
    success,
    backgroundProcess,
  }: BuildWorkspaceCommandResultOptions): WorkspaceCommandResult {
    return {
      command,
      cwd,
      exitCode,
      signal,
      stdout,
      stderr,
      logPath: toOptional(logPath),
      durationMs,
      timedOut,
      truncated,
      success,
      backgroundProcess: toOptional(backgroundProcess),
      verification: this.commandVerification.summarize(
        command,
        stdout,
        stderr,
        timedOut,
        success,
        truncated
      ),
      systemToolSuggestion: systemToolEnvironmentStore.createSuggestionFromCommandResult({
        scope: 'workspace',
        command,
        stderr,
        exitCode,
      }),
    }
  }

  private buildBackgroundProcessInfo(
    command: string,
    pid: Nullable<number>,
    logPath: string,
    taskId: string,
    sessionId: Nullable<string>
  ): WorkspaceBackgroundProcessInfo {
    return {
      taskId,
      sessionId,
      pid,
      logPath,
      ports: [],
      reason: null,
      terminateCommand: pid ? this.commandHelper.buildTerminateCommand(pid) : null,
      forceTerminateCommand: pid
        ? this.commandHelper.buildTerminateCommand(pid, true)
        : null,
      fallbackTerminateCommand: this.commandHelper.buildFallbackTerminateCommand(command),
      requested: true,
      autoStarted: false,
    }
  }

  /** 把 spawn 失败统一转换成 WorkspaceCommandResult，便于命令日志和 UI 复用同一结构。 */
  private buildSpawnFailureResult(
    command: string,
    cwd: string,
    startedAt: number,
    stdout: string,
    stderr: string,
    error: Error,
    truncated: boolean,
    background = false,
    logPath: Nullable<string> = null
  ): WorkspaceCommandResult {
    const failureStderr = stderr.trim() ? `${stderr.trim()}\n${error.message}` : error.message

    return this.buildCommandResult({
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
      backgroundProcess: optionalWhenLazy(background, () => null),
    })
  }

  /** 记录命令开始；日志系统故障只告警，不阻断命令。 */
  private safeRecordCommandStart(
    runId: string,
    command: string,
    cwd: string,
    startedAt: number,
    background: boolean,
    sessionId: Nullable<string>
  ): void {
    try {
      systemCommandJournalStore.recordCommandStart({
        id: runId,
        scope: 'workspace',
        command,
        cwd,
        startedAt,
        background,
        sessionId: sessionId ?? undefined,
      })
    } catch (error) {
      log.warn('failed to record workspace command start', error)
    }
  }

  /** 记录命令结束；和开始记录一样，失败只写 warn。 */
  private safeCompleteCommandRun(runId: string, result: WorkspaceCommandResult): void {
    try {
      systemCommandJournalStore.completeCommandRun(runId, result)
    } catch (error) {
      log.warn('failed to complete workspace command journal record', error)
    }
  }

  /** 后台命令额外登记到后台任务表，后续可以展示、追踪或给出终止命令。 */
  private safeRecordBackgroundTask(
    runId: string,
    result: WorkspaceCommandResult,
    startedAt: number
  ): void {
    if (!result.backgroundProcess?.pid) return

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

  /**
   * 返回命令日志应写入的目录。
   *
   * 优先用 session 工区下的 logs/ 子目录，这样模型可以通过工作区 read_file 直接读到日志。
   * session root 不存在时回退到系统临时目录。
   */
  private async resolveCommandLogDir(): Promise<string | undefined> {
    const sessionRoot = this.workspacePaths.getSessionRootPath()
    if (!sessionRoot) return undefined

    const logsDir = join(sessionRoot, 'logs')
    try {
      await mkdir(logsDir, { recursive: true })
      return logsDir
    } catch (error) {
      log.warn('failed to create session logs directory, falling back to tmpdir', error)
      return undefined
    }
  }
}
export { CommandRunner, CommandRunner as WorkspaceCommandRunner }
