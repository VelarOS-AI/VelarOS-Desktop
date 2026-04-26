import { spawn } from 'child_process'
import { Singleton } from './Singleton'

const log = Log.tag('ShellEnvironmentService')

class ShellEnvironmentService extends Singleton {
  private cachedEnv: NodeJS.ProcessEnv | null = null
  private inflight: Promise<NodeJS.ProcessEnv> | null = null

  constructor() {
    super()
  }

  async getShellEnv(): Promise<NodeJS.ProcessEnv> {
    if (this.cachedEnv) {
      return { ...this.cachedEnv }
    }

    if (!this.inflight) {
      this.inflight = this.loadShellEnv()
        .then((env) => {
          this.cachedEnv = env
          return env
        })
        .finally(() => {
          this.inflight = null
        })
    }

    const env = await this.inflight
    return { ...env }
  }

  getShellPath(env?: NodeJS.ProcessEnv): string {
    return env?.SHELL || process.env.SHELL || '/bin/zsh'
  }

  async refreshShellEnv(): Promise<NodeJS.ProcessEnv> {
    this.cachedEnv = null
    this.inflight = null
    const env = await this.getShellEnv()
    return { ...env }
  }

  private async loadShellEnv(): Promise<NodeJS.ProcessEnv> {
    if (process.platform === 'win32') {
      return { ...process.env }
    }

    const shells = [process.env.SHELL, '/bin/zsh', '/bin/bash'].filter(
      (value, index, values): value is string => !!value && values.indexOf(value) === index
    )

    for (const shell of shells) {
      try {
        const env = await this.captureShellEnv(shell)
        log.info('loaded login shell environment', {
          shell,
          keys: Object.keys(env).length,
        })
        return env
      } catch (error) {
        log.warn('failed to load login shell environment', {
          shell,
          error,
        })
      }
    }

    log.warn('falling back to process.env for shell environment')
    return { ...process.env }
  }

  private captureShellEnv(shell: string): Promise<NodeJS.ProcessEnv> {
    return new Promise<NodeJS.ProcessEnv>((resolve, reject) => {
      const child = spawn(shell, ['-lic', 'env -0'], {
        env: process.env,
        stdio: ['ignore', 'pipe', 'pipe'],
      })

      const stdoutChunks: Buffer[] = []
      let stderr = ''

      child.stdout.on('data', (chunk: Buffer | string) => {
        stdoutChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
      })

      child.stderr.on('data', (chunk: Buffer | string) => {
        stderr += chunk.toString()
      })

      child.on('error', (error) => {
        reject(error)
      })

      child.on('close', (code) => {
        if (code && code !== 0) {
          reject(new Error(stderr.trim() || `shell exited with code ${code}`))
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

  private parseNullSeparatedEnv(buffer: Buffer): NodeJS.ProcessEnv {
    const parsed: NodeJS.ProcessEnv = {}
    const entries = buffer.toString('utf8').split('\0')

    for (const entry of entries) {
      if (entry.isBlank) {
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

export const shellEnvironmentService = new ShellEnvironmentService()
export type { ShellEnvironmentService }
