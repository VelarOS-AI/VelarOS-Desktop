import { currentPlatform as platformCompatibility } from '@velaros-ai/core/platform'
import { execFile } from 'node:child_process'
import { userInfo } from 'node:os'
import { promisify } from 'node:util'

import { isEmpty, Log, toNullable } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import {
  type ParsedProcessRow,
  type SystemProcessInfo,
  type SystemProcessQueryOptions,
} from '@velaros-ai/system'
import { parseProcessRows } from '@velaros-ai/system'

import { shellEnvironment } from '../../../../../main/platform/bootstrap/assembly/SharedResources'

const execFileAsync = promisify(execFile)
const MAX_COMMAND_BUFFER = 8 * 1024 * 1024
const DEFAULT_LIST_LIMIT = 50
const MAX_LIST_LIMIT = 100

type ProcessQueryOptions = SystemProcessQueryOptions & { filter?: string }

/** 在结果截断前应用进程查询的全部过滤与稳定排序。 */
function applyProcessQuery(
  rows: ParsedProcessRow[],
  options: ProcessQueryOptions,
  expectedUser: Nullable<string>
): ParsedProcessRow[] {
  const pidValues = [...(options.pid ? [options.pid] : []), ...(options.pids ?? [])].filter(
    (pid) => Number.isInteger(pid) && pid > 0
  )
  const pidSet = !isEmpty(pidValues) ? new Set(pidValues) : null
  const normalizedFilter = toNullable(options.filter?.trim().toLowerCase())
  const normalizedName = toNullable(options.name?.trim().toLowerCase())
  const normalizedCommand = toNullable(options.commandContains?.trim().toLowerCase())
  const minCpuPercent = options.minCpuPercent ?? 0
  const minMemoryBytes = options.minMemoryBytes ?? 0
  const defaultLimit = pidSet?.size || DEFAULT_LIST_LIMIT
  const limit = Math.max(1, Math.min(options.limit ?? defaultLimit, MAX_LIST_LIMIT))

  return rows
    .filter((row) => {
      if (
        normalizedFilter &&
        !`${row.name}\0${row.command}`.toLowerCase().includes(normalizedFilter)
      )
        return false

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
}

/**
 * 系统进程存储。
 *
 * 通过平台兼容层选择进程列表命令，解析后按 pid/user/name/command/CPU/内存过滤，
 * 可选再按当前平台能力补齐每个进程的 cwd。
 */
class ProcessStore {
  private readonly log = Log.tag('ProcessStore')

  /** 查询进程列表。 */
  public async listProcesses(options: ProcessQueryOptions = {}): Promise<SystemProcessInfo[]> {
    const commandSpec = platformCompatibility.getProcessListCommandSpec()
    if (!commandSpec) {
      throw new AppError('PLATFORM', '当前平台暂不支持列出系统进程。')
    }

    const shellEnv = await shellEnvironment.getEnvironment()
    const { stdout } = await execFileAsync(commandSpec.file, commandSpec.args, {
      env: shellEnv,
      maxBuffer: MAX_COMMAND_BUFFER,
    })

    const expectedUser = this.resolveExpectedUser(options)

    const rows = applyProcessQuery(
      parseProcessRows(stdout, platformCompatibility.getPlatform()),
      options,
      expectedUser
    )

    // cwd 查询成本较高，只有调用方明确需要时才额外执行。
    const cwdByPid = options.includeCwd
      ? await this.lookupCwds(rows.map((row) => row.pid))
      : new Map<number, Nullable<string>>()

    return rows.map((row) => ({
      ...row,
      cwd: options.includeCwd ? toNullable(cwdByPid.get(row.pid)) : null,
    }))
  }

  /** 批量查询 cwd，并对 pid 去重。 */
  private async lookupCwds(pids: number[]): Promise<Map<number, Nullable<string>>> {
    const uniquePids = [...new Set(pids)].filter((pid) => Number.isInteger(pid) && pid > 0)
    if (platformCompatibility.getPlatform() === 'win32')
      return new Map(uniquePids.map((pid) => [pid, null]))

    const entries = await Promise.all(
      uniquePids.map(async (pid) => [pid, await this.lookupCwd(pid)] as const)
    )

    return new Map(entries)
  }

  /** 用 lsof 查询单个进程当前工作目录。 */
  private async lookupCwd(pid: number): Promise<Nullable<string>> {
    const shellEnv = await shellEnvironment.getEnvironment()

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
}

export { applyProcessQuery, ProcessStore }
