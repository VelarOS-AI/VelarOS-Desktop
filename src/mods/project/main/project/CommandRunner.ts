import { userFacingError } from '@shared/errors/UserFacingError'
import { randomUUID } from 'node:crypto'
import { stat } from 'node:fs/promises'

import type { CommandHelper } from '@main/host/commands/CommandHelper'
import type { CommandJournal } from '@main/host/commands/Journal'
import { CommandProcessRunner } from '@main/host/commands/ProcessRunner'
import { AppError } from '@velaros-ai/core/error'
import { Log } from '@velaros-ai/core'
import type { SystemShellDescriptor } from '@velaros-ai/system/contracts'

import type {
  WorkspaceProjectCancelCommandRequest,
  WorkspaceProjectCommandOutputEvent,
  WorkspaceProjectCommandRunRequest,
  WorkspaceProjectCommandRunSnapshot,
  WorkspaceProjectRunCommandRequest,
  WorkspaceProjectRunCommandResult,
} from '@velaros/ipc'

import type { PathResolver } from './PathResolver'

const OutputChars = 12_000
const MaximumStoredRuns = 32
const MaximumActiveRuns = 8
const OutputIntervalMs = 50

type OutputBuffer = ReturnType<CommandHelper['createOutputBuffer']>
type ResolvedRunRequest = Omit<WorkspaceProjectRunCommandRequest, 'projectRoot'> & {
  projectRoot: string
}
interface ConsoleRun {
  sessionId: string
  runId: string
  command: string
  cwd: string
  startedAt: number
  sequence: number
  acknowledgedSequence: number
  awaitingAcknowledgement: boolean
  controller: AbortController
  stdout: OutputBuffer
  stderr: OutputBuffer
  result: Nullable<WorkspaceProjectRunCommandResult>
  timer: Nullable<ReturnType<typeof setTimeout>>
  dirty: boolean
  shell?: SystemShellDescriptor
  emit?: (event: WorkspaceProjectCommandOutputEvent) => void
}

/** 人工命令使用共享进程执行器，并保留有限的会话快照用于恢复与取消。 */
class CommandRunner {
  private readonly runs = new Map<string, ConsoleRun>()
  private readonly processRunner: CommandProcessRunner

  constructor(
    private readonly pathResolver: PathResolver,
    private readonly commandHelper: CommandHelper,
    private readonly journal?: Pick<CommandJournal, 'recordCommandStart' | 'completeCommandRun'>
  ) {
    this.processRunner = new CommandProcessRunner(commandHelper)
  }

  public async runCommand(
    request: ResolvedRunRequest,
    onOutput?: (event: WorkspaceProjectCommandOutputEvent) => void
  ): Promise<WorkspaceProjectRunCommandResult> {
    const projectRoot = await this.pathResolver.resolveProjectRoot(request.projectRoot)
    const cwdPath = await this.pathResolver.resolveInsideProject(projectRoot, request.cwd ?? '.')
    if (!(await stat(cwdPath.realPath)).isDirectory()) {
      throw userFacingError('VALIDATION', '项目命令运行目录必须是目录。', {
        key: 'errors.commandLifecycle.directoryRequired',
      })
    }
    const command = this.commandHelper.validateCommand(request.command, false)
    const active = [...this.runs.values()].filter((run) => !run.result)
    if (
      active.some((run) => run.sessionId === request.sessionId) ||
      active.length >= MaximumActiveRuns
    ) {
      throw userFacingError('CONFLICT', '已有命令正在运行，请等待完成或停止该命令。', {
        key: 'errors.commandLifecycle.busy',
      })
    }
    const runId = request.runId ?? randomUUID()
    if (!runId.trim() || runId.length > 256)
      throw userFacingError('VALIDATION', '命令运行标识无效。', {
        key: 'errors.commandLifecycle.invalidRun',
      })
    if (this.runs.has(runId))
      throw userFacingError('CONFLICT', '命令运行标识已存在。', {
        key: 'errors.commandLifecycle.duplicateRun',
      })
    this.pruneRuns()
    const maximumChars = Math.min(request.maxOutputChars ?? OutputChars, OutputChars)
    const run: ConsoleRun = {
      sessionId: request.sessionId,
      runId,
      command,
      cwd: cwdPath.realPath,
      startedAt: Date.now(),
      sequence: 0,
      acknowledgedSequence: 0,
      awaitingAcknowledgement: false,
      controller: new AbortController(),
      stdout: this.commandHelper.createOutputBuffer(maximumChars),
      stderr: this.commandHelper.createOutputBuffer(maximumChars),
      result: null,
      timer: null,
      dirty: true,
      emit: onOutput,
    }
    this.runs.set(runId, run)
    this.recordStart(run)
    try {
      const result = await this.processRunner.runForeground({
        command,
        cwd: run.cwd,
        env: { ...process.env },
        timeoutMs: this.commandHelper.normalizeTimeoutMs(request.timeoutMs),
        maxOutputChars: maximumChars,
        startedAt: run.startedAt,
        abortSignal: run.controller.signal,
        outputLogPrefix: 'vela-console',
        timerName: 'ProjectConsole.runCommand',
        // 人工提交本身是本次执行授权；保留既有人工控制台的宿主访问语义。
        sandbox: { mode: 'off' },
        onShellReady: (shell) => {
          run.shell = shell
          run.dirty = true
          this.scheduleOutput(run)
        },
        onOutput: ({ stream, chunk }) => {
          this.commandHelper.appendOutput(run[stream], chunk)
          run.dirty = true
          this.scheduleOutput(run)
        },
      })
      run.result = {
        runId,
        projectRoot,
        command,
        cwd: run.cwd,
        exitCode: result.exitCode,
        signal: result.signal,
        stdout: result.stdout,
        stderr: result.stderr,
        durationMs: result.durationMs,
        timedOut: result.timedOut,
        aborted: result.aborted,
        truncated: result.truncated,
        success: result.success,
        startedAt: run.startedAt,
        finishedAt: Date.now(),
        ...(result.logPath ? { logPath: result.logPath } : {}),
        capture: result.capture,
        confinement: result.confinement,
        shell: result.shell,
        cleanupIncomplete: result.cleanupIncomplete,
        ...(result.spawnError ? { error: result.spawnError.message } : {}),
      }
    } catch (error) {
      const failure = AppError.from(error)
      run.result = {
        runId,
        projectRoot,
        command,
        cwd: run.cwd,
        exitCode: null,
        signal: null,
        stdout: run.stdout.text,
        stderr: run.stderr.text,
        durationMs: Date.now() - run.startedAt,
        timedOut: false,
        aborted: run.controller.signal.aborted,
        truncated: run.stdout.truncated || run.stderr.truncated,
        success: false,
        startedAt: run.startedAt,
        finishedAt: Date.now(),
        error: failure.message,
      }
    }
    this.recordComplete(run)
    run.dirty = true
    if (run.timer) clearTimeout(run.timer)
    run.timer = null
    this.flushOutput(run)
    return run.result
  }

  public cancelCommand(request: WorkspaceProjectCancelCommandRequest): boolean {
    const run = this.requireRun(request.sessionId, request.runId)
    if (run.result) return false
    run.controller.abort(
      userFacingError('ABORTED', '命令已被用户停止。', { key: 'errors.commandLifecycle.stopped' })
    )
    return true
  }

  public getCommandRun(
    request: WorkspaceProjectCommandRunRequest,
    emit?: (event: WorkspaceProjectCommandOutputEvent) => void
  ): Nullable<WorkspaceProjectCommandRunSnapshot> {
    const run = request.runId
      ? this.requireRun(request.sessionId, request.runId)
      : [...this.runs.values()].reverse().find((entry) => entry.sessionId === request.sessionId)
    if (!run) return null
    if (emit) {
      run.emit = emit
      // 新 renderer 用完整快照重新接入时，旧窗口的未确认通知已经失去接收者。
      if (request.afterSequence === undefined) {
        run.awaitingAcknowledgement = false
        run.acknowledgedSequence = run.sequence
      }
    }
    if (request.acknowledgeSequence !== undefined && request.acknowledgeSequence <= run.sequence) {
      run.acknowledgedSequence = Math.max(run.acknowledgedSequence, request.acknowledgeSequence)
      run.awaitingAcknowledgement = run.acknowledgedSequence < run.sequence
      this.scheduleOutput(run)
    }
    if (request.afterSequence === run.sequence && !run.dirty) return null
    return this.snapshot(run)
  }

  private requireRun(sessionId: string, runId: string): ConsoleRun {
    const run = this.runs.get(runId)
    if (!run || run.sessionId !== sessionId)
      throw userFacingError('PERMISSION', '当前会话无法访问该命令。', {
        key: 'errors.commandLifecycle.accessDenied',
      })
    return run
  }

  private snapshot(run: ConsoleRun): WorkspaceProjectCommandRunSnapshot {
    if (run.dirty) {
      run.sequence += 1
      run.dirty = false
    }
    return {
      sessionId: run.sessionId,
      runId: run.runId,
      sequence: run.sequence,
      command: run.command,
      cwd: run.cwd,
      startedAt: run.startedAt,
      stdout: run.stdout.text,
      stderr: run.stderr.text,
      stdoutOmittedChars: Math.max(0, run.stdout.totalChars - run.stdout.text.length),
      stderrOmittedChars: Math.max(0, run.stderr.totalChars - run.stderr.text.length),
      running: !run.result,
      result: run.result,
      shell: run.shell,
    }
  }

  private scheduleOutput(run: ConsoleRun): void {
    if (run.timer || run.awaitingAcknowledgement || !run.dirty) return
    run.timer = setTimeout(() => {
      run.timer = null
      this.flushOutput(run)
    }, OutputIntervalMs)
  }

  private flushOutput(run: ConsoleRun): void {
    if (run.awaitingAcknowledgement || !run.dirty) return
    const snapshot = this.snapshot(run)
    run.awaitingAcknowledgement = true
    try {
      run.emit?.({
        sessionId: run.sessionId,
        runId: run.runId,
        sequence: run.sequence,
        stream: 'system',
        chunk: '',
        snapshot,
        closed: !!run.result,
        ...(run.result ? { exitCode: run.result.exitCode, signal: run.result.signal } : {}),
      })
    } catch (error) {
      Log.tag('ProjectConsole').warn('命令输出通知失败，可通过运行快照恢复', error)
    }
  }

  private pruneRuns(): void {
    for (const [id, run] of this.runs) {
      if (this.runs.size < MaximumStoredRuns) break
      if (run.result) {
        if (run.timer) clearTimeout(run.timer)
        this.runs.delete(id)
      }
    }
  }

  private recordStart(run: ConsoleRun): void {
    try {
      this.journal?.recordCommandStart({
        id: run.runId,
        scope: 'project',
        sessionId: run.sessionId,
        command: run.command,
        cwd: run.cwd,
        startedAt: run.startedAt,
        background: false,
      })
    } catch (error) {
      Log.tag('ProjectConsole').warn('记录人工命令开始失败', error)
    }
  }

  private recordComplete(run: ConsoleRun): void {
    if (!run.result) return
    try {
      this.journal?.completeCommandRun(run.runId, {
        ...run.result,
        verification: {
          kind: 'unknown',
          status: run.result.aborted
            ? 'aborted'
            : run.result.timedOut
              ? 'timed-out'
              : run.result.success
                ? 'passed'
                : 'failed',
          issues: [],
        },
      })
    } catch (error) {
      Log.tag('ProjectConsole').warn('记录人工命令结果失败', error)
    }
  }
}

export { CommandRunner }
