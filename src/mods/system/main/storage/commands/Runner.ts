import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { systemBackgroundTaskStore } from '@main/host/commands/BackgroundTasks'
import type { CommandHelper } from '@main/host/commands/CommandHelper'
import type { CommandSandboxSpec } from '@main/host/commands/CommandSandbox'
import type { CommandVerification } from '@main/host/commands/CommandVerification'
import { systemCommandJournalStore } from '@main/host/commands/Journal'
import { CommandProcessRunner } from '@main/host/commands/ProcessRunner'
import { systemToolEnvironmentStore } from '@main/host/commands/ToolEnv'
import { Log, optionalWhenLazy, toNullable, toOptional, truncate } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import type { SystemCommandResult, SystemRunCommandOptions } from '@velaros-ai/system'
import { describeSystemNativeCommand } from '@velaros-ai/system/execution'

import { storagePathService } from '../../../../../main/storage/core/PathService'
import { shellEnvService } from '../../../../../main/storage/core/ShellEnv'
import type { SystemPaths } from '../Path'

const log = Log.tag('SystemCommands')

/**
 * 系统命令执行器。
 *
 * 与 CommandRunner 的区别是：这里允许 cwd 指向活动工作区或显式系统路径，
 * 命令记录的 scope 为 system，用于系统诊断、工具安装、全局搜索辅助等场景。
 */
class SystemCommands {
  private readonly processRunner: CommandProcessRunner

  constructor(
    private readonly commandHelper: CommandHelper,
    private readonly commandVerification: CommandVerification,
    private readonly systemPaths: SystemPaths
  ) {
    this.processRunner = new CommandProcessRunner(commandHelper)
  }

  /**
   * 执行系统命令。
   *
   * 流程：校验危险命令、解析 cwd、准备 shell 环境、记录命令开始；
   * 如果是后台命令则启动后返回 pid，否则等待进程结束并生成验证摘要和工具安装建议。
   */
  public async runCommand(
    command: string,
    options: SystemRunCommandOptions = {},
    allowDangerous = false,
    abortSignal?: AbortSignal
  ): Promise<SystemCommandResult> {
    const normalizedCommand = this.commandHelper.validateCommand(
      options.nativeCommand ? describeSystemNativeCommand(options.nativeCommand) : command,
      allowDangerous
    )
    const cwdPath = this.systemPaths.resolveCommandCwd(options.cwd)
    const timeoutMs = this.commandHelper.normalizeTimeoutMs(options.timeoutMs)
    const shellEnv = await shellEnvService.getShellEnv()
    const shellPath = shellEnvService.getShellPath(shellEnv)
    const startedAt = Date.now()
    const runId = randomUUID()
    const sessionId = toNullable(options.sessionId?.trim())

    // 命令流水是诊断辅助，写库失败不能阻断真实命令执行。
    this.safeRecordCommandStart(
      runId,
      normalizedCommand,
      cwdPath,
      startedAt,
      !!options.background,
      sessionId
    )

    log.info('system command start', {
      command: truncate(normalizedCommand, 120),
      cwd: cwdPath,
      timeoutMs,
      background: !!options.background,
    })

    // 后台命令只负责启动和登记，不在请求里等待业务进程退出。
    if (options.background)
      return this.runBackgroundCommand(
        runId,
        normalizedCommand,
        cwdPath,
        shellEnv,
        shellPath,
        startedAt,
        options.maxOutputChars,
        sessionId,
        options.nativeCommand,
        abortSignal
      )

    const processResult = await this.processRunner.runForeground({
      command: normalizedCommand,
      nativeCommand: options.nativeCommand,
      cwd: cwdPath,
      shellPath,
      env: shellEnv,
      timeoutMs,
      maxOutputChars: options.maxOutputChars,
      outputLogPrefix: 'vela-system-command',
      outputLogDir: await this.resolveCommandLogDir(),
      timerName: 'SystemCommands.runCommand',
      startedAt,
      abortSignal,
      sandbox: this.resolveSystemCommandSandbox(),
    })

    if (processResult.spawnError) {
      const result = this.buildSpawnFailureResult(
        normalizedCommand,
        cwdPath,
        startedAt,
        processResult.stdout,
        processResult.stderr,
        processResult.spawnError,
        processResult.truncated,
        false,
        processResult.logPath
      )
      this.safeCompleteCommandRun(runId, result)
      throw new AppError(
        'PLATFORM',
        `系统命令执行失败：${processResult.spawnError.message}`,
        processResult.spawnError
      )
    }

    const result: SystemCommandResult = {
      command: normalizedCommand,
      cwd: cwdPath,
      exitCode: processResult.exitCode,
      signal: processResult.signal,
      stdout: processResult.stdout,
      stderr: processResult.stderr,
      logPath: toOptional(processResult.logPath),
      durationMs: processResult.durationMs,
      timedOut: processResult.timedOut,
      aborted: processResult.aborted,
      truncated: processResult.truncated,
      success: processResult.success,
      confinement: processResult.confinement,
      capture: processResult.capture,
      cleanupIncomplete: processResult.cleanupIncomplete,
      ownership: processResult.ownership,
      shell: processResult.shell,
      verification: this.commandVerification.summarize(
        normalizedCommand,
        processResult.stdout,
        processResult.stderr,
        processResult.timedOut,
        processResult.success,
        processResult.truncated,
        processResult.aborted
      ),
      systemToolSuggestion: systemToolEnvironmentStore.createSuggestionFromCommandResult({
        scope: 'system',
        command: normalizedCommand,
        stderr: processResult.stderr,
        exitCode: processResult.exitCode,
      }),
    }

    this.safeCompleteCommandRun(runId, result)
    return result
  }

  /**
   * 启动系统后台命令。
   *
   * 进程核心会按当前平台策略启动后台命令，并把 stdout/stderr 写入受管日志；
   * 返回 pid 后记录到后台任务表，供 UI 后续查看和终止。
   */
  private async runBackgroundCommand(
    runId: string,
    command: string,
    cwdPath: string,
    shellEnv: NodeJS.ProcessEnv,
    shellPath: string,
    startedAt: number,
    maxOutputChars?: number,
    sessionId: Nullable<string> = null,
    nativeCommand?: SystemRunCommandOptions['nativeCommand'],
    abortSignal?: AbortSignal
  ): Promise<SystemCommandResult> {
    const logBaseDir = await this.resolveCommandLogDir()
    const logPath = join(
      logBaseDir ?? tmpdir(),
      `vela-system-bg-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.log`
    )
    const processResult = await this.processRunner.launchBackground({
      command,
      nativeCommand,
      abortSignal,
      cwd: cwdPath,
      shellPath,
      env: shellEnv,
      maxOutputChars,
      logPath,
      startedAt,
      unsupportedMessage: '当前平台暂不支持以后台方式启动系统命令。',
      onCompletion: (completion) => {
        this.safeCompleteCommandRun(runId, {
          ...completion,
          command,
          cwd: cwdPath,
          logPath: toOptional(completion.logPath),
          verification: this.commandVerification.summarize(
            command,
            completion.stdout,
            completion.stderr,
            completion.timedOut,
            completion.success,
            completion.truncated,
            completion.aborted
          ),
        })
      },
      sandbox: this.resolveSystemCommandSandbox(),
    })

    if (processResult.spawnError) {
      const result = this.buildSpawnFailureResult(
        command,
        cwdPath,
        startedAt,
        processResult.stdout,
        processResult.stderr,
        processResult.spawnError,
        processResult.truncated,
        true
      )
      this.safeCompleteCommandRun(runId, result)
      throw new AppError(
        'PLATFORM',
        `系统后台命令启动失败：${processResult.spawnError.message}`,
        processResult.spawnError
      )
    }

    const result: SystemCommandResult = {
      command,
      cwd: cwdPath,
      exitCode: processResult.exitCode,
      signal: processResult.signal,
      stdout: processResult.stdout,
      stderr: processResult.stderr,
      durationMs: processResult.durationMs,
      timedOut: processResult.timedOut,
      aborted: processResult.aborted,
      truncated: processResult.truncated,
      success: processResult.success,
      confinement: processResult.confinement,
      capture: processResult.capture,
      cleanupIncomplete: processResult.cleanupIncomplete,
      ownership: processResult.ownership,
      shell: processResult.shell,
      backgroundProcess: {
        taskId: runId,
        sessionId,
        pid: processResult.pid,
        logPath,
        ports: [],
        reason: null,
        terminateCommand: processResult.pid
          ? this.commandHelper.buildTerminateCommand(processResult.pid)
          : null,
        forceTerminateCommand: processResult.pid
          ? this.commandHelper.buildTerminateCommand(processResult.pid, true)
          : null,
        fallbackTerminateCommand: this.commandHelper.buildFallbackTerminateCommand(command),
        requested: true,
        autoStarted: false,
      },
      verification: this.commandVerification.summarize(
        command,
        processResult.stdout,
        processResult.stderr,
        false,
        processResult.success,
        processResult.truncated,
        false
      ),
      systemToolSuggestion: systemToolEnvironmentStore.createSuggestionFromCommandResult({
        scope: 'system',
        command,
        stderr: processResult.stderr,
        exitCode: processResult.exitCode,
      }),
    }

    this.safeCompleteCommandRun(runId, result)
    this.safeRecordBackgroundTask(runId, result, startedAt)

    log.info('system background command done', {
      command: truncate(command, 120),
      cwd: result.cwd,
      exitCode: result.exitCode,
      signal: result.signal,
      pid: processResult.pid,
      durationMs: result.durationMs,
      truncated: result.truncated,
      success: result.success,
    })

    return result
  }

  /**
   * 系统空间的沙箱档位：显式声明为全放开，而不是靠执行器默认值兜底。
   *
   * 系统空间的产品定位就是桌面助理——装工具、改全局配置、拉起应用天然要写工作区之外的
   * 路径，也没有一个可界定的 writeRoot，受约束档在语义上不成立（Windows 更是还没有沙箱
   * 后端，收紧会让该平台整条系统命令能力直接不可用）。所以放宽写在这里、连同理由一起
   * 可审计；每次裸进程执行都会由 CommandProcessRunner 记一条约束告警。
   *
   * 后续要收窄，正确方向是给系统空间定一份真实可写根集合（userData、临时目录、用户一次性
   * 授权过的路径），把越界写入变成一次可见、可撤销的授权决策，而不是把默认值改回最宽档。
   */
  private resolveSystemCommandSandbox(): CommandSandboxSpec {
    return { mode: 'off' }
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
    background = false,
    logPath: Nullable<string> = null
  ): SystemCommandResult {
    const failureStderr = stderr.trim() ? `${stderr.trim()}\n${error.message}` : error.message

    return {
      command,
      cwd,
      exitCode: null,
      signal: null,
      stdout,
      stderr: failureStderr,
      logPath: toOptional(logPath),
      durationMs: Date.now() - startedAt,
      timedOut: false,
      aborted: false,
      truncated,
      success: false,
      backgroundProcess: optionalWhenLazy(background, () => undefined),
      verification: this.commandVerification.summarize(
        command,
        stdout,
        failureStderr,
        false,
        false,
        truncated,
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
    background: boolean,
    sessionId: Nullable<string>
  ): void {
    try {
      systemCommandJournalStore.recordCommandStart({
        id: runId,
        scope: 'system',
        command,
        cwd,
        startedAt,
        background,
        sessionId: toOptional(sessionId),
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
    if (!result.backgroundProcess?.pid) return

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

  private async resolveCommandLogDir(): Promise<string | undefined> {
    const logsDir = join(storagePathService.getLogsDir(), 'commands')
    try {
      await mkdir(logsDir, { recursive: true })
      return logsDir
    } catch (error) {
      log.warn('failed to create system command logs directory, falling back to tmpdir', error)
      return undefined
    }
  }
}

export { SystemCommands }
