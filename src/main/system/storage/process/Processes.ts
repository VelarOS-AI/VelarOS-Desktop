import { execFile } from 'node:child_process'
import { userInfo } from 'node:os'
import { promisify } from 'node:util'

import { AppError } from '@shared/error'
import type { SystemProcessInfo, SystemProcessQueryOptions } from '@shared/types'
import { platformCompatibility } from '@shared/utils/PlatformCompatibilityHelper'

import { shellEnvService } from '../../../storage/core/ShellEnv'

const execFileAsync = promisify(execFile)
const MAX_COMMAND_BUFFER = 8 * 1024 * 1024
const DEFAULT_LIST_LIMIT = 30
const MAX_LIST_LIMIT = 100

/** 从平台进程列表命令解析出来的原始进程行。 */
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

/**
 * 系统进程存储。
 *
 * 通过平台兼容层选择进程列表命令，解析后按 pid/user/name/command/CPU/内存过滤，
 * 可选再用 lsof 查询每个进程的 cwd。
 */
class ProcessStore {
  private readonly log = Log.tag('ProcessStore')

  /** 查询进程列表。 */
  public async listProcesses(options: SystemProcessQueryOptions = {}): Promise<SystemProcessInfo[]> {
    const commandSpec = platformCompatibility.getProcessListCommandSpec()
    if (!commandSpec) {
      throw new AppError('PLATFORM', '当前暂不支持在 Windows 上列出系统进程。')
    }

    const shellEnv = await shellEnvService.getShellEnv()
    const { stdout } = await execFileAsync(commandSpec.file, commandSpec.args, {
      env: shellEnv,
      maxBuffer: MAX_COMMAND_BUFFER,
    })

    const pidSet = this.normalizePidSet(options)
    const expectedUser = this.resolveExpectedUser(options)
    const normalizedName = (<T,>(value: T) => (isPresent(value) ? value : null))(options.name?.trim().toLowerCase())
    const normalizedCommand = (<T,>(value: T) => (isPresent(value) ? value : null))(options.commandContains?.trim().toLowerCase())
    const minCpuPercent = options.minCpuPercent ?? 0
    const minMemoryBytes = options.minMemoryBytes ?? 0
    const limit = this.normalizeLimit(options.limit, pidSet?.size)

    const rows = stdout
      .split(/\r?\n/)
      .map((line) => this.parseProcessLine(line))
      .filter((row): row is ParsedProcessRow => row != null)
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

    // cwd 查询成本较高，只有调用方明确需要时才额外执行。
    const cwdByPid = options.includeCwd
      ? await this.lookupCwds(rows.map((row) => row.pid))
      : new Map<number, Nullable<string>>()

    return rows.map((row) => ({
      ...row,
      cwd: options.includeCwd ? ((<T,>(value: T) => (isPresent(value) ? value : null))(cwdByPid.get(row.pid))) : null,
    }))
  }

  /** 批量查询 cwd，并对 pid 去重。 */
  private async lookupCwds(pids: number[]): Promise<Map<number, Nullable<string>>> {
    const uniquePids = [...new Set(pids)].filter((pid) => Number.isInteger(pid) && pid > 0)
    const entries = await Promise.all(
      uniquePids.map(async (pid) => [pid, await this.lookupCwd(pid)] as const)
    )

    return new Map(entries)
  }

  /** 用 lsof 查询单个进程当前工作目录；失败时返回 null。 */
  private async lookupCwd(pid: number): Promise<Nullable<string>> {
    const shellEnv = await shellEnvService.getShellEnv()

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
    } catch (error) {
      this.log.debug('读取进程工作目录失败', { pid, error })
      return null
    }
  }

  /** 解析平台进程命令的一行输出，不符合预期的行直接忽略。 */
  private parseProcessLine(line: string): Nullable<ParsedProcessRow> {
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

  /** 把 pid 和 pids 两种筛选入参合并成去重集合。 */
  private normalizePidSet(options: SystemProcessQueryOptions): Nullable<Set<number>> {
    const values = [...(options.pid ? [options.pid] : []), ...(options.pids ?? [])].filter(
      (pid) => Number.isInteger(pid) && pid > 0
    )

    return !values.isEmpty ? new Set(values) : null
  }

  /** 解析用户过滤条件；onlyCurrentUser 会回退到当前系统用户。 */
  private resolveExpectedUser(options: SystemProcessQueryOptions): Nullable<string> {
    if (options.user?.trim()) {
      return options.user.trim()
    }

    if (!options.onlyCurrentUser) {
      return null
    }

    try {
      return userInfo().username
    } catch (error) {
      this.log.debug('解析当前系统用户失败', { error })
      return (<T,>(value: T) => (isPresent(value) ? value : null))(process.env.USER ?? process.env.LOGNAME)
    }
  }

  /** 查询指定 pid 时默认返回 pid 数量，否则返回常规列表长度。 */
  private normalizeLimit(limit?: number, fallback?: number): number {
    const normalizedFallback = fallback && fallback > 0 ? fallback : DEFAULT_LIST_LIMIT
    return Math.max(1, Math.min(limit ?? normalizedFallback, MAX_LIST_LIMIT))
  }
}

export { ProcessStore, ProcessStore as SystemProcessStore }
