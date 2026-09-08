import { spawn } from 'node:child_process'

import { isBlank, isEmpty, Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { TimerScope } from '@velaros-ai/core/utils/TimerScope'
import { currentSystemPlatform as platformCompatibility } from '@velaros-ai/system'
import {
  refreshWindowsEnvironment,
  resolveSystemShell,
  resolveSystemShellReady,
  type ResolvedSystemShell,
} from '@velaros-ai/system/execution'

import { userFacingError } from '@shared/errors/UserFacingError'

import { Singleton } from './Singleton'

const log = Log.tag('ShellEnvService')

/** 单个候选 shell 抓取环境变量的硬超时。 */
const SHELL_ENV_CAPTURE_TIMEOUT_MS = 10_000

/**
 * 登录 shell 环境服务。
 *
 * Electron 启动时的 process.env 经常缺少用户 shell 里的 PATH；
 * 这里通过登录交互 shell 执行 `env -0` 抓取真实环境，并做缓存。
 */
class ShellEnvService extends Singleton {
  // 缓存已加载的 shell env，返回时始终 clone，避免调用方修改全局缓存。
  private cachedEnv: Nullable<NodeJS.ProcessEnv> = null
  // 并发请求共用同一个加载 Promise，避免同时启动多个登录 shell。
  private inflight: Nullable<Promise<NodeJS.ProcessEnv>> = null
  private revision = 0
  private resolvedShell: Nullable<ResolvedSystemShell> = null
  private readonly listeners = new Set<() => void>()

  constructor() {
    super()
  }

  /** 获取登录 shell 环境。 */
  public async getShellEnv(): Promise<NodeJS.ProcessEnv> {
    if (this.cachedEnv) return { ...this.cachedEnv }

    if (!this.inflight) {
      const revision = this.revision
      this.inflight = this.loadShellEnv()
        .then((env) => {
          if (revision === this.revision) this.cachedEnv = env
          return env
        })
        .finally(() => {
          if (revision === this.revision) this.inflight = null
        })
    }

    const env = await this.inflight
    return { ...env }
  }

  /** 使用已完成检测的 Shell，确保提示和执行采用同一种语法。 */
  public getShellPath(env?: NodeJS.ProcessEnv): string {
    return resolveSystemShell({ env: env ?? this.cachedEnv ?? process.env }).shellPath
  }

  public async getResolvedShell(): Promise<ResolvedSystemShell> {
    const env = await this.getShellEnv()
    return this.resolvedShell ?? resolveSystemShellReady({ env })
  }

  public getRevision(): number {
    return this.revision
  }

  public subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /** 清空缓存并重新加载 shell 环境。 */
  public async refreshShellEnv(): Promise<NodeJS.ProcessEnv> {
    this.revision += 1
    const revision = this.revision
    this.cachedEnv = null
    this.inflight = null
    this.resolvedShell = null
    const env = await this.getShellEnv()
    if (revision === this.revision) {
      for (const listener of this.listeners) {
        try {
          listener()
        } catch (error) {
          log.warn('环境刷新订阅处理失败', { error })
        }
      }
    }
    return { ...env }
  }

  /** 依次尝试候选登录 shell，全部失败时回退 process.env。 */
  private async loadShellEnv(): Promise<NodeJS.ProcessEnv> {
    if (platformCompatibility.isWindows()) {
      const revision = this.revision
      const refreshed = await refreshWindowsEnvironment(process.env)
      const shell = await resolveSystemShellReady({ env: refreshed.env })
      if (revision === this.revision) this.resolvedShell = shell
      return shell.env
    }
    const shells = platformCompatibility.getLoginShellCandidates(process.env)
    if (isEmpty(shells)) return { ...process.env }

    for (const shell of shells) {
      try {
        const env = await this.captureShellEnv(shell)
        log.info('已加载登录 shell 环境', {
          shell,
          keys: Object.keys(env).length,
        })
        return env
      } catch (error) {
        log.warn('加载登录 shell 环境失败', {
          shell,
          error,
        })
      }
    }

    log.warn('回退为使用 process.env 作为 shell 环境')
    return { ...process.env }
  }

  /**
   * 用登录交互 shell 捕获环境变量。
   *
   * env -0 使用 NUL 分隔，可以安全处理值里包含换行的环境变量。
   */
  private captureShellEnv(shell: string): Promise<NodeJS.ProcessEnv> {
    const timers = new TimerScope({ name: 'ShellEnv.captureShellEnv' })
    return new Promise<NodeJS.ProcessEnv>((resolve, reject) => {
      const child = spawn(shell, ['-lic', 'env -0'], {
        env: process.env,
        stdio: ['ignore', 'pipe', 'pipe'],
      })

      const stdoutChunks: Buffer[] = []
      let stderr = ''
      let stdoutBytes = 0
      let settled = false

      /**
       * 防止用户启动脚本拖慢或卡死整条登录环境抓取流程；
       * 曾遇到版本管理器和终端插件在网络拉取与大量读写时长时间不返回。
       * 超时后杀掉子进程，并以上层可识别的超时错误拒绝，供调用方回退到当前进程环境。
       */
      const timeout = timers.after(
        SHELL_ENV_CAPTURE_TIMEOUT_MS,
        () => {
          if (settled) return
          settled = true
          try {
            child.kill('SIGKILL')
          } catch (error) {
            log.debug('超时后结束 shell 环境捕获进程失败', { error })
            // 子进程可能已退出；这里不需要再处理
          }
          timers.dispose()
          reject(
            userFacingError(
              'SHELL_ENV_TIMEOUT',
              `登录 shell 抓取环境变量超时（${shell}, ${SHELL_ENV_CAPTURE_TIMEOUT_MS}ms）`,
              { key: 'errors.command.shellEnvironmentTimeout' }
            )
          )
        },
        { unref: true }
      )

      child.stdout.on('data', (chunk: Buffer | string) => {
        if (settled) return
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
        stdoutBytes += buffer.length
        if (stdoutBytes > 2 * 1024 * 1024) {
          settled = true
          timers.dispose()
          child.kill('SIGKILL')
          child.stdout.destroy()
          child.stderr.destroy()
          reject(
            userFacingError('SHELL_ENV_LIMIT', '登录环境输出超过 2 MiB 限额', {
              key: 'errors.commandLifecycle.shellOutputLimit',
            })
          )
          return
        }
        stdoutChunks.push(buffer)
      })

      child.stderr.on('data', (chunk: Buffer | string) => {
        stderr = (stderr + chunk.toString()).slice(-16_384)
      })

      child.on('error', (error) => {
        if (settled) return
        settled = true
        timeout.cancel()
        timers.dispose()
        reject(error)
      })

      child.on('close', (code) => {
        if (settled) return
        settled = true
        timeout.cancel()
        timers.dispose()
        if (code && code !== 0) {
          reject(new AppError('PLATFORM', stderr.trim() || `shell exited with code ${code}`))
          return
        }

        const buffer = Buffer.concat(stdoutChunks)
        const parsed = this.parseNullSeparatedEnv(buffer)
        resolve({
          ...process.env,
          ...parsed,
        })
      })
    })
  }

  /** 解析 env -0 输出。 */
  private parseNullSeparatedEnv(buffer: Buffer): NodeJS.ProcessEnv {
    const parsed: NodeJS.ProcessEnv = {}
    const entries = buffer.toString('utf8').split('\0')

    for (const entry of entries) {
      if (isBlank(entry)) {
        continue
      }

      const separatorIndex = entry.indexOf('=')
      if (separatorIndex <= 0) {
        continue
      }

      const key = entry.slice(0, separatorIndex)
      const value = entry.slice(separatorIndex + 1)
      parsed[key] = value
    }

    return parsed
  }
}

export const shellEnvService = new ShellEnvService()
export type { ShellEnvService }
