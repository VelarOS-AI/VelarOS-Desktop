import { spawn } from 'child_process'
import type { ChildProcessWithoutNullStreams } from 'child_process'
import { stat } from 'fs/promises'
import { AppError } from '@shared/error'
import type {
  WorkbenchTerminalInputRequest,
  WorkbenchTerminalOutputEvent,
  WorkbenchTerminalStartRequest,
  WorkbenchTerminalStartResult,
  WorkbenchTerminalStopRequest,
} from '@shared/types'
import type { WorkspaceCommandHelper } from '../../storage/workspace/utils/WorkspaceCommandHelper'
import type { WorkbenchPathResolver } from './WorkbenchPathResolver'

interface WorkbenchTerminalSession {
  child: ChildProcessWithoutNullStreams
  onOutput: (event: WorkbenchTerminalOutputEvent) => void
}

class WorkbenchTerminalService {
  private readonly terminalSessions = new Map<string, WorkbenchTerminalSession>()

  constructor(
    private readonly pathResolver: WorkbenchPathResolver,
    private readonly commandHelper: WorkspaceCommandHelper
  ) {}

  async startTerminalSession(
    request: WorkbenchTerminalStartRequest,
    onOutput: (event: WorkbenchTerminalOutputEvent) => void
  ): Promise<WorkbenchTerminalStartResult> {
    const projectRoot = await this.pathResolver.resolveProjectRoot(request.projectRoot)
    const cwdPath = await this.pathResolver.resolveInsideProject(projectRoot, request.cwd ?? '.')
    const cwdStats = await stat(cwdPath.realPath)
    if (!cwdStats.isDirectory()) {
      throw new AppError('VALIDATION', '工作台终端启动目录必须是目录。')
    }

    const shell = process.env.SHELL || (process.platform === 'win32' ? 'cmd.exe' : '/bin/zsh')
    const shellArgs = process.platform === 'win32' ? [] : ['-l']
    const sessionId = `terminal-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    const child = spawn(shell, shellArgs, {
      cwd: cwdPath.realPath,
      detached: this.commandHelper.shouldDetachForegroundProcess(),
      env: {
        ...process.env,
        TERM: process.env.TERM || 'xterm-256color',
        VELAROS_WORKBENCH_TERMINAL: '1',
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    })

    const emit = (event: Omit<WorkbenchTerminalOutputEvent, 'sessionId'>): void => {
      onOutput({
        sessionId,
        ...event,
      })
    }

    child.stdout.on('data', (chunk: Buffer | string) => {
      emit({ stream: 'stdout', chunk: chunk.toString() })
    })
    child.stderr.on('data', (chunk: Buffer | string) => {
      emit({ stream: 'stderr', chunk: chunk.toString() })
    })
    child.on('error', (error) => {
      emit({
        stream: 'system',
        chunk: `终端启动失败：${error.message}\n`,
        closed: true,
      })
      this.terminalSessions.delete(sessionId)
    })
    child.on('close', (exitCode, signal) => {
      emit({
        stream: 'system',
        chunk: `\n进程已结束（exit=${exitCode ?? '-'} signal=${signal ?? '-'}）\n`,
        closed: true,
        exitCode,
        signal,
      })
      this.terminalSessions.delete(sessionId)
    })

    this.terminalSessions.set(sessionId, {
      child,
      onOutput,
    })

    return {
      sessionId,
      projectRoot,
      cwd: cwdPath.realPath,
      shell,
      startedAt: Date.now(),
    }
  }

  writeTerminalInput(request: WorkbenchTerminalInputRequest): void {
    const session = this.terminalSessions.get(request.sessionId)
    if (!session || session.child.killed || !session.child.stdin.writable) {
      throw new AppError('VALIDATION', '终端会话已结束。')
    }

    session.child.stdin.write(request.input)
  }

  stopTerminalSession(request: WorkbenchTerminalStopRequest): void {
    const session = this.terminalSessions.get(request.sessionId)
    if (!session) {
      return
    }

    this.commandHelper.terminateForegroundProcess(session.child.pid, 'SIGTERM')
    setTimeout(() => {
      if (this.terminalSessions.has(request.sessionId)) {
        this.commandHelper.terminateForegroundProcess(session.child.pid, 'SIGKILL')
      }
    }, this.commandHelper.getForceKillDelayMs())
  }
}

export { WorkbenchTerminalService }
