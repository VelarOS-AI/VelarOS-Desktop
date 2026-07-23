import { execFile } from 'node:child_process'
import { userInfo } from 'node:os'
import { promisify } from 'node:util'

import { isEmpty,Log, toNullable } from '@velaros/core'
import { AppError } from '@velaros/core/error'
import type { SystemProcessInfo, SystemProcessQueryOptions } from '@velaros/core/types'
import { platformCompatibility } from '@velaros/core/utils/PlatformCompatibilityHelper'
import {parseProcessRows } from '@velaros/core/utils/SystemProcessParsers'

import { shellEnvService } from '../../../storage/core/ShellEnv'

const execFileAsync = promisify(execFile)
const MAX_COMMAND_BUFFER = 8 * 1024 * 1024
const DEFAULT_LIST_LIMIT = 30
const MAX_LIST_LIMIT = 100

/**
 * 系统进程存储。
 *
 * 通过平台兼容层选择进程列表命令，解析后按 pid/user/name/command/CPU/内存过滤，
 * 可选再按当前平台能力补齐每个进程的 cwd。
 */
class ProcessStore {
  private readonly log = Log.tag('ProcessStore')

  /** 查询进程列表。 */
  public async listProcesses(options: SystemProcessQueryOptions = {}): Promise<SystemProcessInfo[]> {
    const commandSpec = platformCompatibility.getProcessListCommandSpec()
    if (!commandSpec) {
      throw new AppError('PLATFORM', '当前平台暂不支持列出系统进程。')
    }

    const shellEnv = await shellEnvService.getShellEnv()
    const { stdout } = await execFileAsync(commandSpec.file, commandSpec.args, {
      env: shellEnv,
      maxBuffer: MAX_COMMAND_BUFFER,
    })

    const pidSet = this.normalizePidSet(options)
    const expectedUser = this.resolveExpectedUser(options)
    const normalizedName = toNullable(options.name?.trim().toLowerCase())
    const normalizedCommand = toNullable(options.commandContains?.trim().toLowerCase())
    const minCpuPercent = options.minCpuPercent ?? 0
    const minMemoryBytes = options.minMemoryBytes ?? 0
    const limit = this.normalizeLimit(options.limit, pidSet?.size)

    const rows = parseProcessRows(stdout, platformCompatibility.getPlatform())
      .filter((row) => {
        if (pidSet && !pidSet.has(row.pid)) return false

        if (expectedUser && row.user !== expectedUser) return false

        if (normalizedName && !row.name.toLowerCase().includes(normalizedName)) return false

        if (normalizedCommand && !row.command.toLowerCase().includes(normalizedCommand)) return false

        if (row.cpuPercent < minCpuPercent) return false

        if (row.memoryBytes < minMemoryBytes) return false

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
      cwd: options.includeCwd ? (toNullable(cwdByPid.get(row.pid))) : null,
    }))
  }

  /** 批量查询 cwd，并对 pid 去重。 */
  private async lookupCwds(pids: number[]): Promise<Map<number, Nullable<string>>> {
    const uniquePids = [...new Set(pids)].filter((pid) => Number.isInteger(pid) && pid > 0)
    if (platformCompatibility.getPlatform() === 'win32') return new Map(uniquePids.map((pid) => [pid, null]))

    const entries = await Promise.all(
      uniquePids.map(async (pid) => [pid, await this.lookupCwd(pid)] as const)
    )

    return new Map(entries)
  }

  /** 用 lsof 查询单个进程当前工作目录。 */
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
        if (line.startsWith('n')) return line.slice(1).trim() || null
      }

      return null
    } catch (error) {
      this.log.debug('读取进程工作目录失败', { pid, error })
      return null
    }
  }

  /** 把 pid 和 pids 两种筛选入参合并成去重集合。 */
  private normalizePidSet(options: SystemProcessQueryOptions): Nullable<Set<number>> {
    const values = [...(options.pid ? [options.pid] : []), ...(options.pids ?? [])].filter(
      (pid) => Number.isInteger(pid) && pid > 0
    )

    return !isEmpty(values) ? new Set(values) : null
  }

  /** 解析用户过滤条件；onlyCurrentUser 会回退到当前系统用户。 */
  private resolveExpectedUser(options: SystemProcessQueryOptions): Nullable<string> {
    if (options.user?.trim()) return options.user.trim()

    if (!options.onlyCurrentUser) return null

    try {
      return userInfo().username
    } catch (error) {
      this.log.debug('解析当前系统用户失败', { error })
      return toNullable(process.env.USER ?? process.env.LOGNAME ?? process.env.USERNAME)
    }
  }

  /** 查询指定 pid 时默认返回 pid 数量，否则返回常规列表长度。 */
  private normalizeLimit(limit?: number, fallback?: number): number {
    const normalizedFallback = fallback && fallback > 0 ? fallback : DEFAULT_LIST_LIMIT
    return Math.max(1, Math.min(limit ?? normalizedFallback, MAX_LIST_LIMIT))
  }
}

export { ProcessStore, ProcessStore as SystemProcessStore }
