import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

import { isEmpty,isPresent, toNullable } from '@velaros/core'
import { AppError } from '@velaros/core/error'
import type {
  SystemOpenPortInfo,
  SystemOpenPortQueryOptions,
  SystemProcessInfo,
} from '@velaros/core/types'
import { platformCompatibility } from '@velaros/core/utils/PlatformCompatibilityHelper'
import { parseOpenPortEntries, type RawPortEntry } from '@velaros/core/utils/SystemProcessParsers'

import { shellEnvService } from '../../../storage/core/ShellEnv'

import type { ProcessStore } from './Processes'

const execFileAsync = promisify(execFile)
const MAX_COMMAND_BUFFER = 8 * 1024 * 1024
const DEFAULT_LIST_LIMIT = 30
const MAX_LIST_LIMIT = 100

/**
 * 系统监听端口存储。
 *
 * 使用平台兼容层的端口检查命令读取监听端口，再按 pid/端口/范围/进程名过滤；
 * 如果需要 cwd，会联动 ProcessStore 补齐进程信息。
 */
class PortStore {
  constructor(private readonly processes: ProcessStore) {}

  /** 列出系统监听端口。 */
  public async listOpenPorts(options: SystemOpenPortQueryOptions = {}): Promise<SystemOpenPortInfo[]> {
    const shellEnv = await shellEnvService.getShellEnv()
    const { stdout } = await this.runOpenPortInspection(shellEnv)
    const rawEntries = parseOpenPortEntries(stdout, platformCompatibility.getPlatform())
    const processInfoByPid = await this.loadProcessInfo(rawEntries, !!options.includeCwd)
    const portSet = this.normalizePortSet(options)
    const rangeStart = (toNullable(options.rangeStart))
    const rangeEnd = (toNullable(options.rangeEnd))
    const normalizedProcessName = toNullable(options.processName?.trim().toLowerCase())
    const limit = this.normalizeLimit(options.limit)

    return rawEntries
      .map((entry) => this.toPortInfo(entry, processInfoByPid))
      .filter((entry) => {
        if (options.pid && entry.pid !== options.pid) return false

        if (options.port && entry.port !== options.port) return false

        if (portSet && !portSet.has(entry.port)) return false

        if (isPresent(rangeStart) && entry.port < rangeStart) return false

        if (isPresent(rangeEnd) && entry.port > rangeEnd) return false

        if (
          normalizedProcessName &&
          !(entry.processName ?? '').toLowerCase().includes(normalizedProcessName)
        ) return false

        return true
      })
      .sort(
        (left, right) =>
          left.port - right.port ||
          (left.processName ?? '').localeCompare(right.processName ?? '', 'en') ||
          (left.pid ?? 0) - (right.pid ?? 0)
      )
      .slice(0, limit)
  }

  /**
   * 运行平台端口检查命令。
   *
   * lsof 在没有结果时可能以 exit code 1 返回但 stderr 为空，这种情况视为正常空结果。
   */
  private async runOpenPortInspection(shellEnv: NodeJS.ProcessEnv): Promise<{ stdout: string }> {
    const commandSpec = platformCompatibility.getOpenPortInspectionCommandSpec()
    if (!commandSpec) {
      throw new AppError('PLATFORM', '当前平台暂不支持读取监听端口。')
    }

    try {
      return await execFileAsync(commandSpec.file, commandSpec.args, {
        env: shellEnv,
        maxBuffer: MAX_COMMAND_BUFFER,
      })
    } catch (error) {
      const maybeError = error as NodeJS.ErrnoException & {
        stdout?: string
        stderr?: string
        code?: number | string
      }

      if (String(maybeError.code) === '1' && !maybeError.stderr?.trim()) return { stdout: maybeError.stdout ?? '' }

      throw new AppError('PLATFORM', '读取监听端口失败', error)
    }
  }

  /** 根据端口项里的 pid 批量加载进程信息。 */
  private async loadProcessInfo(
    entries: RawPortEntry[],
    includeCwd: boolean
  ): Promise<Map<number, SystemProcessInfo>> {
    const pids = [
      ...new Set(entries.map((entry) => entry.pid).filter((pid): pid is number => isPresent(pid))),
    ]
    if (isEmpty(pids)) return new Map()

    const processes = await this.processes.listProcesses({
      pids,
      includeCwd,
      limit: pids.length,
    })

    return new Map(processes.map((processInfo) => [processInfo.pid, processInfo]))
  }

  /** 把原始端口项和可选进程信息合并成领域对象。 */
  private toPortInfo(
    entry: RawPortEntry,
    processInfoByPid: Map<number, SystemProcessInfo>
  ): SystemOpenPortInfo {
    const processInfo = entry.pid ? (toNullable(processInfoByPid.get(entry.pid))) : null

    return {
      port: entry.port,
      protocol: 'tcp',
      pid: entry.pid,
      processName: processInfo?.name ?? entry.processName,
      command: (toNullable(processInfo?.command)),
      address: entry.address,
      state: entry.state,
      cwd: (toNullable(processInfo?.cwd)),
    }
  }

  /** 归一化 ports 过滤集合。 */
  private normalizePortSet(options: SystemOpenPortQueryOptions): Nullable<Set<number>> {
    const values = (options.ports ?? []).filter((port) => Number.isInteger(port) && port > 0)
    return !isEmpty(values) ? new Set(values) : null
  }

  /** 限制端口列表长度。 */
  private normalizeLimit(limit?: number): number {
    return Math.max(1, Math.min(limit ?? DEFAULT_LIST_LIMIT, MAX_LIST_LIMIT))
  }
}

export { PortStore, PortStore as SystemPortStore }
