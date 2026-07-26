import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Log, optionalWhenLazy, toNullable, toOptional, truncate } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import type {
  WorkspaceBackgroundProcessInfo,
  WorkspaceCommandResult,
  WorkspaceRunCommandOptions,
} from '@velaros-ai/workspace'

import { shellEnvService } from '../../../storage/core/ShellEnv'
import { systemBackgroundTaskStore } from '../../../system/storage/commands/BackgroundTasks'
import type { CommandSandboxSpec } from '../../../system/storage/commands/CommandSandbox'
import { systemCommandJournalStore } from '../../../system/storage/commands/Journal'
import { CommandProcessRunner } from '../../../system/storage/commands/ProcessRunner'
import { systemToolEnvironmentStore } from '../../../system/storage/commands/ToolEnv'
import {
  classifyShellCollaborationOperations,
  type WorkspaceCollaborationCoordinator,
} from '../../collaboration'
import type { WorkspacePaths } from '../../Paths'

import type { CommandHelper } from './Helpers'
import type { CommandVerification } from './Verification'

const log = Log.tag('CommandRunner')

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
  aborted: boolean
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
  private readonly processRunner: CommandProcessRunner

  constructor(
    private readonly commandHelper: CommandHelper,
    private readonly workspacePaths: WorkspacePaths,
    private readonly commandVerification: CommandVerification,
    private readonly workspaceCollaborationCoordinator?: WorkspaceCollaborationCoordinator
  ) {
    this.processRunner = new CommandProcessRunner(commandHelper)
  }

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
    allowDangerous = false,
    abortSignal?: AbortSignal
  ): Promise<WorkspaceCommandResult> {
    const normalizedCommand = this.commandHelper.validateCommand(command, allowDangerous)
    const cwdPath = this.workspacePaths.resolveWithinRoot(options.cwd ?? '.')
    this.workspacePaths.assertPathIsModelVisible(cwdPath)
    const absoluteCwd = this.workspacePaths.toAbsolutePath(cwdPath)
    const timeoutMs = this.commandHelper.normalizeTimeoutMs(options.timeoutMs)
    const sessionId = toNullable(options.sessionId?.trim())
    const releaseCollaboration = this.acquireCommandCollaborationLeases(
      normalizedCommand,
      absoluteCwd,
      sessionId
    )

    try {
      const shellEnv = await shellEnvService.getShellEnv()
      const shellPath = shellEnvService.getShellPath(shellEnv)
      const startedAt = Date.now()
      const runId = randomUUID()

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
        command: truncate(normalizedCommand, 120),
        cwd: absoluteCwd,
        timeoutMs,
        background: !!options.background,
      })

      // 后台命令走独立路径：返回 pid、日志路径和终止命令，而不是长时间占住请求。
      if (options.background)
        return await this.runBackgroundCommand(
          runId,
          normalizedCommand,
          cwdPath,
          absoluteCwd,
          shellEnv,
          shellPath,
          startedAt,
          options.maxOutputChars,
          absoluteCwd,
          sessionId
        )

      const logBaseDir = await this.resolveCommandLogDir()
      const processResult = await this.processRunner.runForeground({
        command: normalizedCommand,
        cwd: cwdPath,
        shellPath,
        env: shellEnv,
        sandbox: this.resolveWorkspaceCommandSandbox(absoluteCwd),
        timeoutMs,
        maxOutputChars: options.maxOutputChars,
        outputLogPrefix: 'vela-command',
        outputLogDir: logBaseDir,
        timerName: 'WorkspaceCommandRunner.runCommand',
        startedAt,
        abortSignal,
      })

      if (processResult.spawnError) {
        const result = this.buildSpawnFailureResult(
          normalizedCommand,
          absoluteCwd,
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
          `命令执行失败：${processResult.spawnError.message}`,
          processResult.spawnError
        )
      }

      const result = this.buildCommandResult({
        command: normalizedCommand,
        cwd: absoluteCwd,
        exitCode: processResult.exitCode,
        signal: processResult.signal,
        stdout: processResult.stdout,
        stderr: processResult.stderr,
        logPath: processResult.logPath,
        durationMs: processResult.durationMs,
        timedOut: processResult.timedOut,
        aborted: processResult.aborted,
        truncated: processResult.truncated,
        success: processResult.success,
      })

      this.safeCompleteCommandRun(runId, result)

      log.info('workspace command done', {
        command: truncate(normalizedCommand, 120),
        cwd: result.cwd,
        exitCode: result.exitCode,
        signal: result.signal,
        durationMs: result.durationMs,
        timedOut: result.timedOut,
        truncated: result.truncated,
      })

      return result
    } finally {
      releaseCollaboration()
    }
  }

  private acquireCommandCollaborationLeases(
    command: string,
    cwd: string,
    sessionId: Nullable<string>
  ): () => void {
    if (!this.workspaceCollaborationCoordinator) return () => undefined

    const rootPath = this.workspacePaths.getRootPath()
    const operations = classifyShellCollaborationOperations({
      command,
      cwd,
      rootPath,
    })
    if (!operations.length) return () => undefined

    const actor = this.workspaceCollaborationCoordinator.registerActor({
      actorId: `workspace-command:${sessionId ?? 'detached'}:${randomUUID()}`,
      kind: 'workspace-command',
      rootPath,
      sessionId,
      status: 'mutating',
      summary: command,
    })

    try {
      const acquired = this.workspaceCollaborationCoordinator.acquireLeaseBatch(
        operations.map((operation) => ({
          actorId: actor.actorId,
          ...operation,
        }))
      )

      if (!acquired.ok) throw new AppError('CONFLICT', acquired.reason)

      return () => {
        acquired.release()
        actor.complete()
      }
    } catch (error) {
      actor.complete()
      throw error
    }
  }

  /**
   * 启动后台命令。
   *
   * 进程核心会按当前平台策略启动后台命令，并把输出写入受管日志；
   * 这里返回 pid、logPath 和终止命令，便于 UI 后续查看和终止。
   */
  private async runBackgroundCommand(
    runId: string,
    command: string,
    cwdPath: string,
    absoluteCwd: string,
    shellEnv: NodeJS.ProcessEnv,
    shellPath: string,
    startedAt: number,
    maxOutputChars?: number,
    sandboxFallbackRoot?: string,
    sessionId: Nullable<string> = null
  ): Promise<WorkspaceCommandResult> {
    const logBaseDir = await this.resolveCommandLogDir()
    const logPath = join(
      logBaseDir ?? tmpdir(),
      `vela-bg-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.log`
    )
    const processResult = await this.processRunner.launchBackground({
      command,
      cwd: cwdPath,
      shellPath,
      env: shellEnv,
      sandbox: this.resolveWorkspaceCommandSandbox(sandboxFallbackRoot ?? absoluteCwd),
      maxOutputChars,
      logPath,
      startedAt,
      unsupportedMessage: '当前平台暂不支持以后台方式启动命令。',
    })

    if (processResult.spawnError) {
      const result = this.buildSpawnFailureResult(
        command,
        absoluteCwd,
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
        `后台命令启动失败：${processResult.spawnError.message}`,
        processResult.spawnError
      )
    }

    const result = this.buildCommandResult({
      command,
      cwd: absoluteCwd,
      exitCode: processResult.exitCode,
      signal: processResult.signal,
      stdout: processResult.stdout,
      stderr: processResult.stderr,
      durationMs: processResult.durationMs,
      timedOut: false,
      aborted: false,
      truncated: processResult.truncated,
      success: processResult.success,
      backgroundProcess: this.buildBackgroundProcessInfo(
        command,
        processResult.pid,
        logPath,
        runId,
        sessionId
      ),
    })

    this.safeCompleteCommandRun(runId, result)
    this.safeRecordBackgroundTask(runId, result, startedAt)

    log.info('workspace background command done', {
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
    aborted,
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
      aborted,
      truncated,
      success,
      backgroundProcess: toOptional(backgroundProcess),
      verification: this.commandVerification.summarize(
        command,
        stdout,
        stderr,
        timedOut,
        success,
        truncated,
        aborted
      ),
      systemToolSuggestion: systemToolEnvironmentStore.createSuggestionFromCommandResult({
        scope: 'workspace',
        command,
        stderr,
        exitCode,
      }),
    }
  }

  private resolveWorkspaceCommandSandbox(fallbackWriteRoot: string): CommandSandboxSpec {
    const workspacePaths = this.workspacePaths as { getRootPath?: () => string }
    const writeRoot = workspacePaths.getRootPath?.() ?? fallbackWriteRoot

    return {
      mode: 'workspace-write',
      writeRoots: [writeRoot],
      network: true,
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
      forceTerminateCommand: pid ? this.commandHelper.buildTerminateCommand(pid, true) : null,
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
      aborted: false,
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
        sessionId: toOptional(sessionId),
      })
    } catch (error) {
      log.warn('failed to record workspace command start', error)
    }
  }

  /** 记录命令结束；和开始记录一样，失败只写 warn。 */
  private safeCompleteCommandRun(runId: string, result: WorkspaceCommandResult): void {
    try {
      systemCommandJournalStore.completeCommandRun(runId, {
        ...result,
        logPath: toOptional(result.logPath),
        backgroundProcess: toOptional(result.backgroundProcess),
        systemToolSuggestion: toOptional(result.systemToolSuggestion),
      })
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
        result: {
          ...result,
          logPath: toOptional(result.logPath),
          backgroundProcess: toOptional(result.backgroundProcess),
          systemToolSuggestion: toOptional(result.systemToolSuggestion),
        },
      })
    } catch (error) {
      log.warn('failed to record workspace background task', error)
    }
  }

  /**
   * 返回命令日志应写入的目录。
   *
   * 优先用隐藏系统工作区下的 logs/ 子目录，这样系统工具可以继续读取后台日志。
   * session root 不存在时回退到系统临时目录。
   */
  private async resolveCommandLogDir(): Promise<string | undefined> {
    const systemWorkspaceRoot = this.workspacePaths.getSystemWorkspaceRootPath()
    if (!systemWorkspaceRoot) return undefined

    const logsDir = join(systemWorkspaceRoot, 'logs')
    try {
      await mkdir(logsDir, { recursive: true })
      return logsDir
    } catch (error) {
      log.warn('failed to create system workspace logs directory, falling back to tmpdir', error)
      return undefined
    }
  }
}
export { CommandRunner, CommandRunner as WorkspaceCommandRunner }
