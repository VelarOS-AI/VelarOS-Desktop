import { spawn } from 'child_process'
import { randomUUID } from 'crypto'
import { tmpdir } from 'os'
import { join } from 'path'
import { mkdir } from 'fs/promises'
import type {
  WorkspaceBackgroundProcessInfo,
  WorkspaceCommandResult,
  WorkspaceRunCommandOptions,
} from '@shared/types'
import { AppError } from '@shared/error'
import { shellEnvironmentService } from '../core/ShellEnvironmentService'
import { systemBackgroundTaskStore } from '../system/SystemBackgroundTaskStore'
import { systemCommandJournalStore } from '../system/SystemCommandJournalStore'
import { systemToolEnvironmentStore } from '../system/SystemToolEnvironmentStore'
import type { WorkspaceCommandHelper } from './utils/WorkspaceCommandHelper'
import type { WorkspacePathHelper } from './utils/WorkspacePathHelper'
import type { WorkspaceVerificationHelper } from './utils/WorkspaceVerificationHelper'

const log = Log.tag('WorkspaceCommandRunner')

type WorkspaceCommandOutputBuffer = ReturnType<WorkspaceCommandHelper['createOutputBuffer']>
type WorkspaceCommandOutputLog = ReturnType<WorkspaceCommandHelper['createOutputLog']>

interface WorkspaceCommandOutputBuffers {
  stdout: WorkspaceCommandOutputBuffer
  stderr: WorkspaceCommandOutputBuffer
}

interface BuildWorkspaceCommandResultOptions {
  command: string
  cwd: string
  exitCode: number | null
  signal: string | null
  stdout: string
  stderr: string
  logPath?: string | null
  durationMs: number
  timedOut: boolean
  truncated: boolean
  success: boolean
  backgroundProcess?: WorkspaceBackgroundProcessInfo | null
}

/**
 * 工作区命令执行器。
 *
 * 负责把模型请求的命令放进受控的工作区 cwd 中执行，并在执行前做危险命令、路径可见性、
 * 超时、输出截断和命令日志记录。前台命令会等待结果，后台命令只负责启动并记录 pid/log。
 */
class WorkspaceCommandRunner {
  constructor(
    private readonly workspaceCommandHelper: WorkspaceCommandHelper,
    private readonly workspacePathHelper: WorkspacePathHelper,
    private readonly workspaceVerificationHelper: WorkspaceVerificationHelper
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

    // 命令流水是辅助功能，失败不能影响真实命令执行，所以用 safe 包裹。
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

    // 后台命令走独立路径：返回 pid、日志路径和终止命令，而不是长时间占住请求。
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
    const outputBuffers = this.createOutputBuffers(options.maxOutputChars)
    const logBaseDir = await this.resolveCommandLogDir()
    const outputLog = this.workspaceCommandHelper.createOutputLog('vela-command', logBaseDir)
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

      // 前台命令超时后先 SIGTERM，若进程仍未关闭再延迟 SIGKILL。
      const timeoutHandle = setTimeout(() => {
        timedOut = true
        this.workspaceCommandHelper.terminateForegroundProcess(child.pid, 'SIGTERM')

        setTimeout(() => {
          if (!settled) {
            this.workspaceCommandHelper.terminateForegroundProcess(child.pid, 'SIGKILL')
          }
        }, this.workspaceCommandHelper.getForceKillDelayMs())
      }, timeoutMs)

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
        clearTimeout(timeoutHandle)
        const truncated = this.hasTruncatedOutput(outputBuffers)
        const logPath = await this.workspaceCommandHelper.closeOutputLog(outputLog, truncated)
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
        clearTimeout(timeoutHandle)

        const durationMs = Date.now() - startedAt
        const truncated = this.hasTruncatedOutput(outputBuffers)
        const logPath = await this.workspaceCommandHelper.closeOutputLog(outputLog, truncated)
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
    maxOutputChars?: number
  ): Promise<WorkspaceCommandResult> {
    const logPath = join(
      tmpdir(),
      `vela-bg-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.log`
    )
    const launchCommand = this.workspaceCommandHelper.createBackgroundLaunchCommand(
      command,
      shellPath,
      logPath
    )
    if (!launchCommand) {
      throw new AppError('PLATFORM', '当前暂不支持在 Windows 上以后台方式启动命令。')
    }
    const shellSpec = this.workspaceCommandHelper.getShellSpec(launchCommand, shellPath)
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
        const pid = this.workspaceCommandHelper.extractBackgroundPid(outputBuffers.stdout.text)
        const cleanedStdout = this.workspaceCommandHelper.stripBackgroundPidMarker(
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
          backgroundProcess: this.buildBackgroundProcessInfo(command, pid, logPath),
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
      stdout: this.workspaceCommandHelper.createOutputBuffer(maxOutputChars),
      stderr: this.workspaceCommandHelper.createOutputBuffer(maxOutputChars),
    }
  }

  private appendCommandOutput(
    buffer: WorkspaceCommandOutputBuffer,
    chunk: Buffer | string,
    outputLog?: WorkspaceCommandOutputLog
  ): void {
    const text = chunk.toString()
    this.workspaceCommandHelper.appendOutput(buffer, text)
    if (outputLog) {
      this.workspaceCommandHelper.appendOutputLog(outputLog, text)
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
      ...(logPath !== undefined ? { logPath } : {}),
      durationMs,
      timedOut,
      truncated,
      success,
      ...(backgroundProcess !== undefined ? { backgroundProcess } : {}),
      verification: this.workspaceVerificationHelper.summarize(
        command,
        stdout,
        stderr,
        timedOut,
        success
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
    pid: number | null,
    logPath: string
  ): WorkspaceBackgroundProcessInfo {
    return {
      pid,
      logPath,
      ports: [],
      reason: null,
      terminateCommand: pid ? this.workspaceCommandHelper.buildTerminateCommand(pid) : null,
      forceTerminateCommand: pid
        ? this.workspaceCommandHelper.buildTerminateCommand(pid, true)
        : null,
      fallbackTerminateCommand: this.workspaceCommandHelper.buildFallbackTerminateCommand(command),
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
    background: boolean = false,
    logPath: string | null = null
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
      backgroundProcess: background ? null : undefined,
    })
  }

  /** 记录命令开始；日志系统故障只告警，不阻断命令。 */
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

  /**
   * 返回命令日志应写入的目录。
   *
   * 优先用 session 工区下的 logs/ 子目录，这样模型可以通过工作区 read_file 直接读到日志。
   * session root 不存在时回退到系统临时目录。
   */
  private async resolveCommandLogDir(): Promise<string | undefined> {
    const sessionRoot = this.workspacePathHelper.getSessionRootPath()
    if (!sessionRoot) {
      return undefined
    }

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
export { WorkspaceCommandRunner }
