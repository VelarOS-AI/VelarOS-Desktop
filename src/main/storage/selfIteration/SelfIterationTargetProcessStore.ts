import { spawn, type ChildProcessByStdio } from 'child_process'
import { cpSync, createWriteStream, existsSync, mkdirSync, type WriteStream } from 'fs'
import { createServer } from 'net'
import { join } from 'path'
import type { Readable } from 'stream'
import { AppError } from '@shared/error'
import type { SelfIterationTargetProcessState, SelfIterationTargetWorkspace } from '@shared/types'
import { platformCompatibility } from '@shared/utils/PlatformCompatibilityHelper'
import { shellEnvironmentService } from '../core/ShellEnvironmentService'
import { storagePathService } from '../core/PathService'

const MAX_RECENT_OUTPUT_CHARS = 16_000

class SelfIterationTargetProcessStore {
  private child: ChildProcessByStdio<null, Readable, Readable> | null = null
  private logStream: WriteStream | null = null
  private state: SelfIterationTargetProcessState = this.createIdleState()

  getState(): SelfIterationTargetProcessState {
    return {
      ...this.state,
      status: this.resolveLiveStatus(),
    }
  }

  async start(
    command: string,
    cwd: string,
    workspace: SelfIterationTargetWorkspace | null = null
  ): Promise<SelfIterationTargetProcessState> {
    if (
      this.child &&
      this.resolveLiveStatus() !== 'exited' &&
      this.resolveLiveStatus() !== 'failed'
    ) {
      throw new AppError('VALIDATION', 'Self-iteration target is already running.')
    }

    this.cleanupHandles()

    const remoteDebuggingPort = await this.findAvailablePort()
    const shellEnv = await shellEnvironmentService.getShellEnv()
    const shellPath = shellEnvironmentService.getShellPath(shellEnv)
    const logPath = join(
      storagePathService.getLogsDir(),
      `self-iteration-target-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.log`
    )
    const startedAt = Date.now()
    const shellSpec = platformCompatibility.getShellCommandSpec(command, { shellPath, env: shellEnv })

    this.logStream = createWriteStream(logPath, { flags: 'a' })
    this.state = {
      status: 'starting',
      command,
      cwd,
      workspace,
      pid: null,
      remoteDebuggingPort,
      startedAt,
      updatedAt: startedAt,
      exitedAt: null,
      exitCode: null,
      signal: null,
      logPath,
      recentOutput: '',
      error: null,
    }
    this.prepareConfigSnapshot(cwd)

    try {
      const child = spawn(shellSpec.file, shellSpec.args, {
        cwd,
        env: {
          ...shellEnv,
          NODE_ENV: 'production',
          ELECTRON_RENDERER_URL: '',
          VELAROS_SELF_ITERATION_TARGET: '1',
          VELAROS_SELF_ITERATION_TARGET_LOCKDOWN: '1',
          VELAROS_SELF_ITERATION_REMOTE_DEBUGGING_PORT: String(remoteDebuggingPort),
          VELAROS_SELF_ITERATION_PARENT_PID: String(process.pid),
        },
        detached: platformCompatibility.shouldUseDetachedProcessGroup(),
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      this.child = child
    } catch (error) {
      this.state = {
        ...this.state,
        status: 'failed',
        error: AppError.from(error).message,
        updatedAt: Date.now(),
        exitedAt: Date.now(),
      }
      throw error
    }

    this.state = {
      ...this.state,
      status: 'running',
      pid: this.child.pid ?? null,
      updatedAt: Date.now(),
    }

    const child = this.child
    child.stdout.on('data', (chunk: Buffer | string) => {
      this.appendOutput('stdout', chunk.toString())
    })
    child.stderr.on('data', (chunk: Buffer | string) => {
      this.appendOutput('stderr', chunk.toString())
    })
    child.on('error', (error) => {
      this.appendOutput('error', error.message)
      this.state = {
        ...this.state,
        status: 'failed',
        error: error.message,
        updatedAt: Date.now(),
        exitedAt: Date.now(),
      }
      this.cleanupHandles(false)
    })
    child.on('close', (exitCode, signal) => {
      const exitedAt = Date.now()
      this.state = {
        ...this.state,
        status: exitCode === 0 || this.state.status === 'stopping' ? 'exited' : 'failed',
        exitCode,
        signal,
        updatedAt: exitedAt,
        exitedAt,
      }
      this.cleanupHandles(false)
    })

    this.appendOutput(
      'system',
      `Target started with pid ${this.state.pid ?? 'unknown'} and remote debugging port ${remoteDebuggingPort}.`
    )
    return this.getState()
  }

  private prepareConfigSnapshot(targetRoot: string): void {
    const sourceConfigDir = storagePathService.getConfigDir()
    const targetConfigDir = join(
      targetRoot,
      '.data',
      'self-iteration-target',
      'config'
    )

    try {
      mkdirSync(targetConfigDir, { recursive: true })
      if (existsSync(sourceConfigDir)) {
        cpSync(sourceConfigDir, targetConfigDir, {
          recursive: true,
          force: true,
        })
      }
    } catch (error) {
      this.appendOutput(
        'system',
        `Failed to prepare target config snapshot: ${AppError.from(error).message}`
      )
    }
  }

  stop(force = false): SelfIterationTargetProcessState {
    if (
      !this.child ||
      this.resolveLiveStatus() === 'exited' ||
      this.resolveLiveStatus() === 'failed'
    ) {
      return this.getState()
    }

    const signal: NodeJS.Signals = force ? 'SIGKILL' : 'SIGTERM'
    this.state = {
      ...this.state,
      status: 'stopping',
      updatedAt: Date.now(),
    }
    this.appendOutput('system', `Stopping target with ${signal}.`)

    try {
      this.terminateChildProcess(this.child.pid, signal)
    } catch (error) {
      this.state = {
        ...this.state,
        status: 'failed',
        error: AppError.from(error).message,
        updatedAt: Date.now(),
      }
    }

    return this.getState()
  }

  dispose(): void {
    this.stop(true)
    this.cleanupHandles()
  }

  private terminateChildProcess(pid: number | undefined, signal: NodeJS.Signals): void {
    if (!pid) {
      this.child?.kill(signal)
      return
    }

    const killPid = platformCompatibility.getProcessKillPid(pid)
    try {
      process.kill(killPid, signal)
      return
    } catch {
      // Fall back to the shell process if the process group is already gone.
    }

    if (killPid !== pid) {
      process.kill(pid, signal)
      return
    }

    this.child?.kill(signal)
  }

  private findAvailablePort(): Promise<number> {
    return new Promise((resolve, reject) => {
      const server = createServer()
      server.unref()
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => {
        const address = server.address()
        const port = typeof address === 'object' && address ? address.port : null
        server.close((error) => {
          if (error) {
            reject(error)
            return
          }
          if (!port) {
            reject(new AppError('NETWORK', 'Failed to reserve a runtime target debug port.'))
            return
          }
          resolve(port)
        })
      })
    })
  }

  private appendOutput(source: 'stdout' | 'stderr' | 'system' | 'error', text: string): void {
    const timestamp = new Date().toISOString()
    const normalizedText = text.endsWith('\n') ? text : `${text}\n`
    const line = `[${timestamp}] [${source}] ${normalizedText}`
    this.state = {
      ...this.state,
      recentOutput: `${this.state.recentOutput}${line}`.slice(-MAX_RECENT_OUTPUT_CHARS),
      updatedAt: Date.now(),
    }
    this.logStream?.write(line)
  }

  private resolveLiveStatus(): SelfIterationTargetProcessState['status'] {
    if (!this.child) {
      return this.state.status
    }

    if (this.state.status === 'stopping') {
      return 'stopping'
    }

    return this.child.exitCode === null && this.child.signalCode === null
      ? 'running'
      : this.state.status
  }

  private cleanupHandles(clearChild = true): void {
    if (clearChild) {
      this.child = null
    }
    if (this.logStream) {
      this.logStream.end()
      this.logStream = null
    }
  }

  private createIdleState(): SelfIterationTargetProcessState {
    return {
      status: 'idle',
      command: null,
      cwd: null,
      workspace: null,
      pid: null,
      remoteDebuggingPort: null,
      startedAt: null,
      updatedAt: null,
      exitedAt: null,
      exitCode: null,
      signal: null,
      logPath: null,
      recentOutput: '',
      error: null,
    }
  }
}

export { SelfIterationTargetProcessStore }
