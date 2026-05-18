import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

import { AppError } from '@shared/error'
import type {
  SystemOpenPortInfo,
  SystemOpenPortQueryOptions,
  SystemProcessInfo,
} from '@shared/types'
import { platformCompatibility } from '@shared/utils/PlatformCompatibilityHelper'

import { shellEnvService } from '../../../storage/core/ShellEnv'

import type { ProcessStore } from './Processes'

const execFileAsync = promisify(execFile)
const MAX_COMMAND_BUFFER = 8 * 1024 * 1024
const DEFAULT_LIST_LIMIT = 30
const MAX_LIST_LIMIT = 100

/** 端口检查命令解析出的原始监听项。 */
interface RawPortEntry {
  pid: Nullable<number>
  processName: Nullable<string>
  address: string
  port: number
  state: Nullable<string>
}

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
    const rawEntries = this.parsePortEntries(stdout)
    const processInfoByPid = await this.loadProcessInfo(rawEntries, options.includeCwd === true)
    const portSet = this.normalizePortSet(options)
    const rangeStart = (isPresent(options.rangeStart) ? options.rangeStart : null)
    const rangeEnd = (isPresent(options.rangeEnd) ? options.rangeEnd : null)
    const normalizedProcessName = (<T,>(value: T) => (isPresent(value) ? value : null))(options.processName?.trim().toLowerCase())
    const limit = this.normalizeLimit(options.limit)

    return rawEntries
      .map((entry) => this.toPortInfo(entry, processInfoByPid))
      .filter((entry) => {
        if (options.pid && entry.pid !== options.pid) {
          return false
        }

        if (options.port && entry.port !== options.port) {
          return false
        }

        if (portSet && !portSet.has(entry.port)) {
          return false
        }

        if (rangeStart != null && entry.port < rangeStart) {
          return false
        }

        if (rangeEnd != null && entry.port > rangeEnd) {
          return false
        }

        if (
          normalizedProcessName &&
          !(entry.processName ?? '').toLowerCase().includes(normalizedProcessName)
        ) {
          return false
        }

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
      throw new AppError('PLATFORM', '当前暂不支持在 Windows 上读取监听端口。')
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

      if (String(maybeError.code) === '1' && !maybeError.stderr?.trim()) {
        return { stdout: maybeError.stdout ?? '' }
      }

      throw new AppError('PLATFORM', '读取监听端口失败', error)
    }
  }

  /**
   * 解析 lsof 风格的 -F 输出。
   *
   * p 行提供 pid，c 行提供进程名，n 行提供地址端口，TST 行补充 TCP 状态。
   */
  private parsePortEntries(stdout: string): RawPortEntry[] {
    const entries: RawPortEntry[] = []
    let currentPid: Nullable<number> = null
    let currentProcessName: Nullable<string> = null
    let currentEntry: Nullable<RawPortEntry> = null

    for (const line of stdout.split(/\r?\n/)) {
      if (!line) {
        continue
      }

      if (line.startsWith('p')) {
        currentPid = this.parsePositiveInteger(line.slice(1))
        currentProcessName = null
        currentEntry = null
        continue
      }

      if (line.startsWith('c')) {
        currentProcessName = line.slice(1).trim() || null
        continue
      }

      if (line.startsWith('n')) {
        const parsed = this.parseAddressAndPort(line.slice(1))
        if (!parsed) {
          currentEntry = null
          continue
        }

        currentEntry = {
          pid: currentPid,
          processName: currentProcessName,
          address: parsed.address,
          port: parsed.port,
          state: null,
        }
        entries.push(currentEntry)
        continue
      }

      if (line.startsWith('TST=') && currentEntry) {
        currentEntry.state = line.slice(4).trim() || null
      }
    }

    return entries
  }

  /** 根据端口项里的 pid 批量加载进程信息。 */
  private async loadProcessInfo(
    entries: RawPortEntry[],
    includeCwd: boolean
  ): Promise<Map<number, SystemProcessInfo>> {
    const pids = [
      ...new Set(entries.map((entry) => entry.pid).filter((pid): pid is number => pid != null)),
    ]
    if (pids.isEmpty) {
      return new Map()
    }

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
    const processInfo = entry.pid ? ((<T,>(value: T) => (isPresent(value) ? value : null))(processInfoByPid.get(entry.pid))) : null

    return {
      port: entry.port,
      protocol: 'tcp',
      pid: entry.pid,
      processName: processInfo?.name ?? entry.processName,
      command: (isPresent(processInfo?.command) ? processInfo?.command : null),
      address: entry.address,
      state: entry.state,
      cwd: (isPresent(processInfo?.cwd) ? processInfo?.cwd : null),
    }
  }

  /** 解析 IPv4/IPv6 地址和端口。 */
  private parseAddressAndPort(rawName: string): Nullable<{ address: string; port: number }> {
    const trimmed = rawName.trim()
    if (!trimmed) {
      return null
    }

    if (trimmed.startsWith('[')) {
      const separatorIndex = trimmed.lastIndexOf(']:')
      if (separatorIndex < 0) {
        return null
      }

      const port = this.parsePositiveInteger(trimmed.slice(separatorIndex + 2))
      if (port == null) {
        return null
      }

      return {
        address: trimmed.slice(1, separatorIndex),
        port,
      }
    }

    const separatorIndex = trimmed.lastIndexOf(':')
    if (separatorIndex < 0) {
      return null
    }

    const port = this.parsePositiveInteger(trimmed.slice(separatorIndex + 1))
    if (port == null) {
      return null
    }

    return {
      address: trimmed.slice(0, separatorIndex),
      port,
    }
  }

  /** 解析正整数，失败返回 null。 */
  private parsePositiveInteger(value: string): Nullable<number> {
    const parsed = Number(value.trim())
    return Number.isInteger(parsed) && parsed > 0 ? parsed : null
  }

  /** 归一化 ports 过滤集合。 */
  private normalizePortSet(options: SystemOpenPortQueryOptions): Nullable<Set<number>> {
    const values = (options.ports ?? []).filter((port) => Number.isInteger(port) && port > 0)
    return !values.isEmpty ? new Set(values) : null
  }

  /** 限制端口列表长度。 */
  private normalizeLimit(limit?: number): number {
    return Math.max(1, Math.min(limit ?? DEFAULT_LIST_LIMIT, MAX_LIST_LIMIT))
  }
}

export { PortStore, PortStore as SystemPortStore }
