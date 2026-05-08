import { spawn } from 'child_process'
import { randomUUID } from 'crypto'
import { tmpdir } from 'os'
import { join } from 'path'
import { AppError } from '@shared/error'
import type { SystemCommandResult, SystemRunCommandOptions } from '@shared/types'
import { shellEnvironmentService } from '../core/ShellEnvironmentService'
import { systemBackgroundTaskStore } from './SystemBackgroundTaskStore'
import { systemCommandJournalStore } from './SystemCommandJournalStore'
import { systemToolEnvironmentStore } from './SystemToolEnvironmentStore'
import type { WorkspaceCommandHelper } from '../workspace/utils/WorkspaceCommandHelper'
import type { WorkspaceVerificationHelper } from '../workspace/utils/WorkspaceVerificationHelper'
import type { SystemPathHelper } from './SystemPathHelper'

const log = Log.tag('SystemCommandRunner')

/**
 * 系统命令执行器。
 *
 * 与 WorkspaceCommandRunner 的区别是：这里允许 cwd 指向活动工作区或显式系统路径，
 * 命令记录的 scope 为 system，用于系统诊断、工具安装、全局搜索辅助等场景。
 */
class SystemCommandRunner {
  constructor(
    private readonly workspaceCommandHelper: WorkspaceCommandHelper,
    private readonly workspaceVerificationHelper: WorkspaceVerificationHelper,
    private readonly systemPathHelper: SystemPathHelper
  ) {}

  /**
   * 执行系统命令。
   *
   * 流程：校验危险命令、解析 cwd、准备 shell 环境、记录命令开始；
   * 如果是后台命令则启动后返回 pid，否则等待进程结束并生成验证摘要和工具安装建议。
   */
  async runCommand(
    command: string,
    options: SystemRunCommandOptions = {},
    allowDangerous: boolean = false
  ): Promise<SystemCommandResult> {
    const normalizedCommand = this.workspaceCommandHelper.validateCommand(command, allowDangerous)
    const cwdPath = this.systemPathHelper.resolveCommandCwd(options.cwd)
    const timeoutMs = this.workspaceCommandHelper.normalizeTimeoutMs(options.timeoutMs)
    const shellEnv = await shellEnvironmentService.getShellEnv()
    const shellPath = shellEnvironmentService.getShellPath(shellEnv)
    const startedAt = Date.now()
    const runId = randomUUID()

    // 命令流水是诊断辅助，写库失败不能阻断真实命令执行。
    this.safeRecordCommandStart(
      runId,
      normalizedCommand,
      cwdPath,
      startedAt,
      !!options.background
    )

    log.info('system command start', {
      command: normalizedCommand.truncate(120),
      cwd: cwdPath,
      timeoutMs,
      background: !!options.background,
    })

    // 后台命令只负责启动和登记，不在请求里等待业务进程退出。
    if (options.background) {
      return this.runBackgroundCommand(
        runId,
        normalizedCommand,
        cwdPath,
        shellEnv,
        shellPath,
        startedAt,
        options.maxOutputChars
      )
    }

    const shellSpec = this.workspaceCommandHelper.getShellSpec(normalizedCommand, shellPath)
    const stdoutBuffer = this.workspaceCommandHelper.createOutputBuffer(options.maxOutputChars)
    const stderrBuffer = this.workspaceCommandHelper.createOutputBuffer(options.maxOutputChars)
    const outputLog = this.workspaceCommandHelper.createOutputLog('vela-system-command')
    const detached = this.workspaceCommandHelper.shouldDetachForegroundProcess()

    return new Promise<SystemCommandResult>((resolve, reject) => {
      let timedOut = false
      let settled = false

      const child = spawn(shellSpec.file, shellSpec.args, {
        cwd: cwdPath,
        detached,
        env: shellEnv,
        stdio: ['ignore', 'pipe', 'pipe'],
      })

      // 前台命令超时后先温和终止，再按配置延迟强杀。
      const timeoutHandle = setTimeout(() => {
        timedOut = true
        this.workspaceCommandHelper.terminateForegroundProcess(child.pid, 'SIGTERM')

        setTimeout(() => {
          if (!settled) {
            this.workspaceCommandHelper.terminateForegroundProcess(child.pid, 'SIGKILL')
          }
        }, this.workspaceCommandHelper.getForceKillDelayMs())
      }, timeoutMs)

      // 短缓冲用于返回给模型，完整日志只在输出被截断时保留。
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

      // spawn 失败没有正常 exitCode，这里构造统一失败结果并补全命令流水。
      child.on('error', async (error) => {
        if (settled) return
        settled = true
        clearTimeout(timeoutHandle)
        const truncated = stdoutBuffer.truncated || stderrBuffer.truncated
        const logPath = await this.workspaceCommandHelper.closeOutputLog(outputLog, truncated)
        const result = this.buildSpawnFailureResult(
          normalizedCommand,
          cwdPath,
          startedAt,
          stdoutBuffer.text,
          stderrBuffer.text,
          error,
          truncated,
          false,
          logPath
        )
        this.safeCompleteCommandRun(runId, result)
        reject(new AppError('PLATFORM', `系统命令执行失败：${error.message}`, error))
      })

      // 正常收口点：关闭日志、计算耗时、生成结构化 SystemCommandResult。
      child.on('close', async (exitCode, signal) => {
        if (settled) return
        settled = true
        clearTimeout(timeoutHandle)

        const durationMs = Date.now() - startedAt
        const truncated = stdoutBuffer.truncated || stderrBuffer.truncated
        const logPath = await this.workspaceCommandHelper.closeOutputLog(outputLog, truncated)
        const result: SystemCommandResult = {
          command: normalizedCommand,
          cwd: cwdPath,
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
            scope: 'system',
            command: normalizedCommand,
            stderr: stderrBuffer.text,
            exitCode,
          }),
        }

        this.safeCompleteCommandRun(runId, result)
        resolve(result)
      })
    })
  }

  /**
   * 启动系统后台命令。
   *
   * 平台兼容层会构造一条包装命令，把原始命令放到后台并输出 pid 标记；
   * 这里解析 pid 后记录到后台任务表，供 UI 后续查看和终止。
   */
  private runBackgroundCommand(
    runId: string,
    command: string,
    cwdPath: string,
    shellEnv: NodeJS.ProcessEnv,
    shellPath: string,
    startedAt: number,
    maxOutputChars?: number
  ): Promise<SystemCommandResult> {
    const logPath = join(
      tmpdir(),
      `vela-system-bg-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.log`
    )
    const launchCommand = this.workspaceCommandHelper.createBackgroundLaunchCommand(
      command,
      shellPath,
      logPath
    )
    if (!launchCommand) {
      throw new AppError('PLATFORM', '当前暂不支持在 Windows 上以后台方式启动系统命令。')
    }
    const shellSpec = this.workspaceCommandHelper.getShellSpec(launchCommand, shellPath)
    const stdoutBuffer = this.workspaceCommandHelper.createOutputBuffer(maxOutputChars)
    const stderrBuffer = this.workspaceCommandHelper.createOutputBuffer(maxOutputChars)

    return new Promise<SystemCommandResult>((resolve, reject) => {
      let settled = false
      const child = spawn(shellSpec.file, shellSpec.args, {
        cwd: cwdPath,
        env: shellEnv,
        stdio: ['ignore', 'pipe', 'pipe'],
      })

      // stdout 主要用于拿 pid 标记，真正的业务输出写到后台日志文件。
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
          cwdPath,
          startedAt,
          stdoutBuffer.text,
          stderrBuffer.text,
          error,
          stdoutBuffer.truncated || stderrBuffer.truncated,
          true
        )
        this.safeCompleteCommandRun(runId, result)
        reject(new AppError('PLATFORM', `系统后台命令启动失败：${error.message}`, error))
      })

      // 启动包装命令退出后，如果拿到 pid，就说明后台进程已经交给系统运行。
      child.on('close', (exitCode, signal) => {
        if (settled) return
        settled = true

        const durationMs = Date.now() - startedAt
        const pid = this.workspaceCommandHelper.extractBackgroundPid(stdoutBuffer.text)
        const cleanedStdout = this.workspaceCommandHelper.stripBackgroundPidMarker(
          stdoutBuffer.text
        )
        const success = exitCode === 0 && !!pid
        const result: SystemCommandResult = {
          command,
          cwd: cwdPath,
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
            scope: 'system',
            command,
            stderr: stderrBuffer.text,
            exitCode,
          }),
        }

        this.safeCompleteCommandRun(runId, result)
        this.safeRecordBackgroundTask(runId, result, startedAt)

        log.info('system background command done', {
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

  /** 把 spawn 层失败转换成统一的命令结果结构。 */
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
  ): SystemCommandResult {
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
        scope: 'system',
        command,
        stderr: failureStderr,
        exitCode: null,
      }),
    }
  }

  /** 安全记录命令开始，失败只写日志。 */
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
        scope: 'system',
        command,
        cwd,
        startedAt,
        background,
      })
    } catch (error) {
      log.warn('failed to record system command start', error)
    }
  }

  /** 安全记录命令结束，失败只写日志。 */
  private safeCompleteCommandRun(runId: string, result: SystemCommandResult): void {
    try {
      systemCommandJournalStore.completeCommandRun(runId, result)
    } catch (error) {
      log.warn('failed to complete system command journal record', error)
    }
  }

  /** 后台命令额外写入后台任务表，便于后续列表和终止。 */
  private safeRecordBackgroundTask(
    runId: string,
    result: SystemCommandResult,
    startedAt: number
  ): void {
    if (!result.backgroundProcess?.pid) {
      return
    }

    try {
      systemBackgroundTaskStore.recordBackgroundTask({
        runId,
        scope: 'system',
        startedAt,
        result,
      })
    } catch (error) {
      log.warn('failed to record system background task', error)
    }
  }
}

export { SystemCommandRunner }
