import { spawn } from 'child_process'
import { stat } from 'fs/promises'
import { AppError } from '@shared/error'
import type {
  WorkbenchRunCommandOutputEvent,
  WorkbenchRunCommandRequest,
  WorkbenchRunCommandResult,
} from '@shared/types'
import type { WorkspaceCommandHelper } from '../../storage/workspace/utils/WorkspaceCommandHelper'
import type { WorkbenchPathResolver } from './WorkbenchPathResolver'

const DEFAULT_COMMAND_OUTPUT_CHARS = 8_000

class WorkbenchCommandService {
  constructor(
    private readonly pathResolver: WorkbenchPathResolver,
    private readonly commandHelper: WorkspaceCommandHelper
  ) {}

  async runCommand(
    request: WorkbenchRunCommandRequest,
    onOutput?: (event: WorkbenchRunCommandOutputEvent) => void
  ): Promise<WorkbenchRunCommandResult> {
    const projectRoot = await this.pathResolver.resolveProjectRoot(request.projectRoot)
    const cwdPath = await this.pathResolver.resolveInsideProject(projectRoot, request.cwd ?? '.')
    const cwdStats = await stat(cwdPath.realPath)
    if (!cwdStats.isDirectory()) {
      throw new AppError('VALIDATION', '工作台命令运行目录必须是目录。')
    }

    const command = this.commandHelper.validateCommand(request.command, false)
    const timeoutMs = this.commandHelper.normalizeTimeoutMs(request.timeoutMs)
    const shellEnv = { ...process.env }
    const shellSpec = this.commandHelper.getShellSpec(command)
    const stdoutBuffer = this.commandHelper.createOutputBuffer(
      request.maxOutputChars ?? DEFAULT_COMMAND_OUTPUT_CHARS
    )
    const stderrBuffer = this.commandHelper.createOutputBuffer(
      request.maxOutputChars ?? DEFAULT_COMMAND_OUTPUT_CHARS
    )
    const startedAt = Date.now()
    const detached = this.commandHelper.shouldDetachForegroundProcess()
    const runId = request.runId ?? `run-${startedAt}-${Math.random().toString(36).slice(2, 8)}`
    const emit = (event: Omit<WorkbenchRunCommandOutputEvent, 'runId'>): void => {
      onOutput?.({
        runId,
        ...event,
      })
    }

    return new Promise<WorkbenchRunCommandResult>((resolve, reject) => {
      let timedOut = false
      let settled = false

      const child = spawn(shellSpec.file, shellSpec.args, {
        cwd: cwdPath.realPath,
        detached,
        env: shellEnv,
        stdio: ['ignore', 'pipe', 'pipe'],
      })

      const timeoutHandle = setTimeout(() => {
        timedOut = true
        this.commandHelper.terminateForegroundProcess(child.pid, 'SIGTERM')

        setTimeout(() => {
          if (!settled) {
            this.commandHelper.terminateForegroundProcess(child.pid, 'SIGKILL')
          }
        }, this.commandHelper.getForceKillDelayMs())
      }, timeoutMs)

      child.stdout.on('data', (chunk: Buffer | string) => {
        const text = chunk.toString()
        this.commandHelper.appendOutput(stdoutBuffer, text)
        emit({ stream: 'stdout', chunk: text })
      })

      child.stderr.on('data', (chunk: Buffer | string) => {
        const text = chunk.toString()
        this.commandHelper.appendOutput(stderrBuffer, text)
        emit({ stream: 'stderr', chunk: text })
      })

      child.on('error', (error) => {
        if (settled) return
        settled = true
        clearTimeout(timeoutHandle)
        reject(new AppError('PLATFORM', `工作台命令启动失败：${error.message}`, error))
      })

      child.on('close', (exitCode, signal) => {
        if (settled) return
        settled = true
        clearTimeout(timeoutHandle)

        const finishedAt = Date.now()
        const truncated = stdoutBuffer.truncated || stderrBuffer.truncated
        emit({ stream: 'system', chunk: '', closed: true, exitCode, signal })
        resolve({
          projectRoot,
          command,
          cwd: cwdPath.realPath,
          exitCode,
          signal,
          stdout: stdoutBuffer.text,
          stderr: stderrBuffer.text,
          durationMs: finishedAt - startedAt,
          timedOut,
          truncated,
          success: !timedOut && exitCode === 0,
          startedAt,
          finishedAt,
        })
      })
    })
  }
}

export { WorkbenchCommandService }
