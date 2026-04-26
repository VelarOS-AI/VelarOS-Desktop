import { execFile } from 'child_process'
import { userInfo } from 'os'
import { promisify } from 'util'
import { AppError } from '@shared/error'
import type { SystemProcessInfo, SystemProcessQueryOptions } from '@shared/types'
import { shellEnvironmentService } from '../core/ShellEnvironmentService'

const execFileAsync = promisify(execFile)
const MAX_COMMAND_BUFFER = 8 * 1024 * 1024
const DEFAULT_LIST_LIMIT = 30
const MAX_LIST_LIMIT = 100

interface ParsedProcessRow {
  pid: number
  ppid: number
  user: string
  startTime: string
  status: string
  cpuPercent: number
  memoryBytes: number
  name: string
  command: string
}

class SystemProcessStore {
  async listProcesses(options: SystemProcessQueryOptions = {}): Promise<SystemProcessInfo[]> {
    this.assertSupportedPlatform()

    const shellEnv = await shellEnvironmentService.getShellEnv()
    const { stdout } = await execFileAsync(
      'ps',
      ['-axo', 'pid=,ppid=,user=,lstart=,stat=,%cpu=,rss=,ucomm=,command='],
      {
        env: shellEnv,
        maxBuffer: MAX_COMMAND_BUFFER,
      }
    )

    const pidSet = this.normalizePidSet(options)
    const expectedUser = this.resolveExpectedUser(options)
    const normalizedName = options.name?.trim().toLowerCase() ?? null
    const normalizedCommand = options.commandContains?.trim().toLowerCase() ?? null
    const minCpuPercent = options.minCpuPercent ?? 0
    const minMemoryBytes = options.minMemoryBytes ?? 0
    const limit = this.normalizeLimit(options.limit, pidSet?.size)

    const rows = stdout
      .split(/\r?\n/)
      .map((line) => this.parseProcessLine(line))
      .filter((row): row is ParsedProcessRow => row !== null)
      .filter((row) => {
        if (pidSet && !pidSet.has(row.pid)) {
          return false
        }

        if (expectedUser && row.user !== expectedUser) {
          return false
        }

        if (normalizedName && !row.name.toLowerCase().includes(normalizedName)) {
          return false
        }

        if (normalizedCommand && !row.command.toLowerCase().includes(normalizedCommand)) {
          return false
        }

        if (row.cpuPercent < minCpuPercent) {
          return false
        }

        if (row.memoryBytes < minMemoryBytes) {
          return false
        }

        return true
      })
      .sort(
        (left, right) =>
          right.cpuPercent - left.cpuPercent ||
          right.memoryBytes - left.memoryBytes ||
          left.pid - right.pid
      )
      .slice(0, limit)

    const cwdByPid = options.includeCwd
      ? await this.lookupCwds(rows.map((row) => row.pid))
      : new Map<number, string | null>()

    return rows.map((row) => ({
      pid: row.pid,
      ppid: row.ppid,
      name: row.name,
      command: row.command,
      cwd: options.includeCwd ? (cwdByPid.get(row.pid) ?? null) : null,
      startTime: row.startTime,
      user: row.user,
      cpuPercent: row.cpuPercent,
      memoryBytes: row.memoryBytes,
      status: row.status,
    }))
  }

  private async lookupCwds(pids: number[]): Promise<Map<number, string | null>> {
    const uniquePids = [...new Set(pids)].filter((pid) => Number.isInteger(pid) && pid > 0)
    const entries = await Promise.all(
      uniquePids.map(async (pid) => [pid, await this.lookupCwd(pid)] as const)
    )

    return new Map(entries)
  }

  private async lookupCwd(pid: number): Promise<string | null> {
    const shellEnv = await shellEnvironmentService.getShellEnv()

    try {
      const { stdout } = await execFileAsync(
        'lsof',
        ['-a', '-p', String(pid), '-d', 'cwd', '-Fn'],
        {
          env: shellEnv,
          maxBuffer: MAX_COMMAND_BUFFER,
        }
      )

      for (const line of stdout.split(/\r?\n/)) {
        if (line.startsWith('n')) {
          return line.slice(1).trim() || null
        }
      }

      return null
    } catch {
      return null
    }
  }

  private parseProcessLine(line: string): ParsedProcessRow | null {
    const trimmedLine = line.trimEnd()
    if (!trimmedLine) {
      return null
    }

    const match =
      /^\s*(\d+)\s+(\d+)\s+(\S+)\s+([A-Za-z]{3}\s+[A-Za-z]{3}\s+\d+\s+\d{2}:\d{2}:\d{2}\s+\d{4})\s+(\S+)\s+([0-9.]+)\s+(\d+)\s+(\S+)\s+(.+?)\s*$/.exec(
        trimmedLine
      )

    if (!match) {
      return null
    }

    return {
      pid: Number(match[1]),
      ppid: Number(match[2]),
      user: match[3],
      startTime: match[4],
      status: match[5],
      cpuPercent: Number(match[6]),
      memoryBytes: Number(match[7]) * 1024,
      name: match[8],
      command: match[9],
    }
  }

  private normalizePidSet(options: SystemProcessQueryOptions): Set<number> | null {
    const values = [...(options.pid ? [options.pid] : []), ...(options.pids ?? [])].filter(
      (pid) => Number.isInteger(pid) && pid > 0
    )

    return values.length ? new Set(values) : null
  }

  private resolveExpectedUser(options: SystemProcessQueryOptions): string | null {
    if (options.user?.trim()) {
      return options.user.trim()
    }

    if (!options.onlyCurrentUser) {
      return null
    }

    try {
      return userInfo().username
    } catch {
      return process.env.USER ?? process.env.LOGNAME ?? null
    }
  }

  private normalizeLimit(limit?: number, fallback?: number): number {
    const normalizedFallback = fallback && fallback > 0 ? fallback : DEFAULT_LIST_LIMIT
    return Math.max(1, Math.min(limit ?? normalizedFallback, MAX_LIST_LIMIT))
  }

  private assertSupportedPlatform(): void {
    if (process.platform === 'win32') {
      throw new AppError('PLATFORM', '当前暂不支持在 Windows 上列出系统进程。')
    }
  }
}

export { SystemProcessStore }
