import { type ChildProcessByStdio,spawn } from 'node:child_process'
import { createWriteStream, type WriteStream } from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'
import type { Readable } from 'node:stream'

import { AppError } from '@shared/error'
import type { RuntimeTargetProcessState, RuntimeTargetWorkspace } from '@shared/types'
import { platformCompatibility } from '@shared/utils/PlatformCompatibilityHelper'

import { storagePathService } from '../storage/core/PathService'
import { shellEnvService } from '../storage/core/ShellEnv'

/** 进程状态中保留的最近输出长度，完整日志仍写入文件。 */
const MAX_RECENT_OUTPUT_CHARS = 16_000
const log = Log.tag('RuntimeProcessStore')

/** 构造运行目标环境变量时需要的上下文。 */
interface RuntimeProcessEnvInput {
  command: string
  cwd: string
  remoteDebuggingPort: number
  parentPid: number
  sharedConfigDir: string
  workspace: Nullable<RuntimeTargetWorkspace>
}

/** 运行目标进程存储配置。 */
interface RuntimeProcessStoreOptions {
  displayName: string
  logFilePrefix: string
  buildExtraEnv?: (input: RuntimeProcessEnvInput) => Record<string, string>
  onStateChange?: (state: RuntimeTargetProcessState) => void
}

/**
 * 运行目标进程存储。
 *
 * 负责启动/停止隔离运行目标、分配远程调试端口、写日志文件、维护最近输出和状态快照。
 * 子类通过 buildExtraEnv 注入特定业务的环境变量。
 */
class RuntimeProcessStore {
  /** 当前子进程句柄。 */
  private child: Nullable<ChildProcessByStdio<null, Readable, Readable>> = null
  /** 当前日志文件写入流。 */
  private logStream: Nullable<WriteStream> = null
  /** 最近一次记录的进程状态。 */
  private state: RuntimeTargetProcessState = this.createIdleState()

  constructor(private readonly options: RuntimeProcessStoreOptions) {}

  /** 获取状态快照，并用真实子进程状态修正 running/exited。 */
  public getState(): RuntimeTargetProcessState {
    return {
      ...this.state,
      status: this.resolveLiveStatus(),
    }
  }

  /**
   * 启动运行目标进程。
   *
   * 同一时刻只允许一个目标进程：若当前 state 仍处于 starting/running/stopping，会拒绝再次启动。
   * 启动失败（spawn 自身异常或子进程立刻 close）的状态机迁移：
   *   idle -> starting -> running -> (exited | failed)
   *   idle -> starting -> failed   （spawn 直接异常）
   * 端口分配走 findAvailablePort，TOCTOU 风险存在但属于可接受范围。
   */
  public async start(
    command: string,
    cwd: string,
    workspace: Nullable<RuntimeTargetWorkspace> = null
  ): Promise<RuntimeTargetProcessState> {
    if (
      this.child &&
      this.resolveLiveStatus() !== 'exited' &&
      this.resolveLiveStatus() !== 'failed'
    ) {
      throw new AppError('VALIDATION', `${this.options.displayName} is already running.`)
    }

    this.cleanupHandles()

    // 每次启动分配一个空闲调试端口，供 CDP 检查页面/控制目标。
    const remoteDebuggingPort = await this.findAvailablePort()
    const shellEnv = await shellEnvService.getShellEnv()
    const shellPath = shellEnvService.getShellPath(shellEnv)
    const sharedConfigDir = storagePathService.getConfigDir()
    const logPath = join(
      storagePathService.getLogsDir(),
      `${this.options.logFilePrefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.log`
    )
    const startedAt = Date.now()
    const shellSpec = platformCompatibility.getShellCommandSpec(command, {
      shellPath,
      env: shellEnv,
    })
    const envInput: RuntimeProcessEnvInput = {
      command,
      cwd,
      workspace,
      remoteDebuggingPort,
      parentPid: process.pid,
      sharedConfigDir,
    }

    this.logStream = createWriteStream(logPath, { flags: 'a' })
    // 先进入 starting，spawn 成功后切到 running。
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
    this.notifyStateChanged()

    try {
      const child = spawn(shellSpec.file, shellSpec.args, {
        cwd,
        env: {
          ...shellEnv,
          ELECTRON_RENDERER_URL: '',
          VELAROS_RUNTIME_TARGET: '1',
          VELAROS_RUNTIME_TARGET_LOCKDOWN: '1',
          VELAROS_RUNTIME_TARGET_REMOTE_DEBUGGING_PORT: String(remoteDebuggingPort),
          VELAROS_RUNTIME_TARGET_PARENT_PID: String(process.pid),
          VELAROS_RUNTIME_TARGET_SHARED_CONFIG_DIR: sharedConfigDir,
          VELAROS_RUNTIME_TARGET_CONFIG_READONLY: '1',
          // 子类环境变量放最后，允许业务侧补充自定义标记。
          ...this.options.buildExtraEnv?.(envInput),
        },
        detached: platformCompatibility.shouldUseDetachedProcessGroup(),
        stdio: ['ignore', 'pipe', 'pipe'],
      })
      this.child = child
    } catch (error) {
      // spawn 自身失败时没有 close 事件，直接落 failed。
      this.state = {
        ...this.state,
        status: 'failed',
        error: AppError.from(error).message,
        updatedAt: Date.now(),
        exitedAt: Date.now(),
      }
      this.notifyStateChanged()
      throw error
    }

    this.state = {
      ...this.state,
      status: 'running',
      pid: (toNullable(this.child.pid)),
      updatedAt: Date.now(),
    }
    this.notifyStateChanged()

    const child = this.child
    child.stdout.on('data', (chunk: Buffer | string) => {
      this.appendOutput('stdout', chunk.toString())
    })
    child.stderr.on('data', (chunk: Buffer | string) => {
      this.appendOutput('stderr', chunk.toString())
    })
    child.on('error', (error) => {
      // error 事件通常表示进程启动/通信异常，标记 failed 并关闭日志句柄。
      this.appendOutput('error', error.message)
      this.state = {
        ...this.state,
        status: 'failed',
        error: error.message,
        updatedAt: Date.now(),
        exitedAt: Date.now(),
      }
      this.notifyStateChanged()
      this.cleanupHandles(false)
    })
    child.on('close', (exitCode, signal) => {
      const exitedAt = Date.now()
      // 主动 stopping 后正常 close 视为 exited；其它非 0 退出视为 failed。
      this.state = {
        ...this.state,
        status: exitCode === 0 || this.state.status === 'stopping' ? 'exited' : 'failed',
        exitCode,
        signal,
        updatedAt: exitedAt,
        exitedAt,
      }
      this.notifyStateChanged()
      this.cleanupHandles(false)
    })

    this.appendOutput(
      'system',
      `Target started with pid ${this.state.pid ?? 'unknown'} and remote debugging port ${remoteDebuggingPort}.`
    )
    return this.getState()
  }

  /** 停止运行目标；force=true 时使用 SIGKILL。 */
  public stop(force = false): RuntimeTargetProcessState {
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
    this.notifyStateChanged()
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
      this.notifyStateChanged()
    }

    return this.getState()
  }

  /** 释放资源，通常在应用退出或服务销毁时调用。 */
  public dispose(): void {
    this.stop(true)
    this.cleanupHandles()
  }

  /** 终止子进程；支持平台相关的进程组 kill。 */
  private terminateChildProcess(pid: number | undefined, signal: NodeJS.Signals): void {
    if (!pid) {
      this.child?.kill(signal)
      return
    }

    const killPid = platformCompatibility.getProcessKillPid(pid)
    try {
      process.kill(killPid, signal)
      return
    } catch (error) {
      log.debug('终止运行进程组失败，回退到进程 pid', {
        pid,
        killPid,
        signal,
        error,
      })
      // Fall back to the shell process if the process group is already gone.
    }

    if (killPid !== pid) {
      process.kill(pid, signal)
      return
    }

    this.child?.kill(signal)
  }

  /** 向本地回环地址申请一个可用端口。 */
  private findAvailablePort(): Promise<number> {
    return new Promise((resolve, reject) => {
      const server = createServer()
      server.unref()
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => {
        const address = server.address()
        const port = isObject(address) ? address.port : null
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

  /** 追加运行目标输出，同时写入最近输出和完整日志。 */
  private appendOutput(source: 'stdout' | 'stderr' | 'system' | 'error', text: string): void {
    const timestamp = new Date().toISOString()
    const normalizedText = text.endsWith('\n') ? text : `${text}\n`
    const line = `[${timestamp}] [${source}] ${normalizedText}`
    this.state = {
      ...this.state,
      recentOutput: `${this.state.recentOutput}${line}`.slice(-MAX_RECENT_OUTPUT_CHARS),
      updatedAt: Date.now(),
    }
    this.notifyStateChanged()
    this.logStream?.write(line)
  }

  private notifyStateChanged(): void {
    this.options.onStateChange?.(this.getState())
  }

  /** 根据子进程句柄修正状态，避免 state 与真实进程脱节。 */
  private resolveLiveStatus(): RuntimeTargetProcessState['status'] {
    if (!this.child) {
      return this.state.status
    }

    return this.state.status === 'stopping'
      ? 'stopping'
      : !isPresent(this.child.exitCode) && !isPresent(this.child.signalCode)
        ? 'running'
        : this.state.status
  }

  /** 关闭子进程/日志句柄引用。 */
  private cleanupHandles(clearChild = true): void {
    if (clearChild) {
      this.child = null
    }
    if (this.logStream) {
      this.logStream.end()
      this.logStream = null
    }
  }

  /** 构造初始 idle 状态。 */
  private createIdleState(): RuntimeTargetProcessState {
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

export { RuntimeProcessStore }
export type { RuntimeProcessEnvInput, RuntimeProcessStoreOptions }
