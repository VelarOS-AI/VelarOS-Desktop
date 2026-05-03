import { execFile } from 'child_process'
import { promisify } from 'util'
import { AppError } from '@shared/error'
import { platformCompatibility } from '@shared/utils/PlatformCompatibilityHelper'
import type {
  SystemOpenPortInfo,
  SystemOpenPortQueryOptions,
  SystemProcessInfo,
} from '@shared/types'
import { shellEnvironmentService } from '../core/ShellEnvironmentService'
import type { SystemProcessStore } from './SystemProcessStore'

const execFileAsync = promisify(execFile)
const MAX_COMMAND_BUFFER = 8 * 1024 * 1024
const DEFAULT_LIST_LIMIT = 30
const MAX_LIST_LIMIT = 100

interface RawPortEntry {
  pid: number | null
  processName: string | null
  address: string
  port: number
  state: string | null
}

class SystemPortStore {
  constructor(private readonly systemProcessStore: SystemProcessStore) {}

  async listOpenPorts(options: SystemOpenPortQueryOptions = {}): Promise<SystemOpenPortInfo[]> {
    const shellEnv = await shellEnvironmentService.getShellEnv()
    const { stdout } = await this.runOpenPortInspection(shellEnv)
    const rawEntries = this.parsePortEntries(stdout)
    const processInfoByPid = await this.loadProcessInfo(rawEntries, options.includeCwd === true)
    const portSet = this.normalizePortSet(options)
    const rangeStart = options.rangeStart ?? null
    const rangeEnd = options.rangeEnd ?? null
    const normalizedProcessName = options.processName?.trim().toLowerCase() ?? null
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

        if (rangeStart !== null && entry.port < rangeStart) {
          return false
        }

        if (rangeEnd !== null && entry.port > rangeEnd) {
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

  private parsePortEntries(stdout: string): RawPortEntry[] {
    const entries: RawPortEntry[] = []
    let currentPid: number | null = null
    let currentProcessName: string | null = null
    let currentEntry: RawPortEntry | null = null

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

  private async loadProcessInfo(
    entries: RawPortEntry[],
    includeCwd: boolean
  ): Promise<Map<number, SystemProcessInfo>> {
    const pids = [
      ...new Set(entries.map((entry) => entry.pid).filter((pid): pid is number => pid !== null)),
    ]
    if (!pids.length) {
      return new Map()
    }

    const processes = await this.systemProcessStore.listProcesses({
      pids,
      includeCwd,
      limit: pids.length,
    })

    return new Map(processes.map((processInfo) => [processInfo.pid, processInfo]))
  }

  private toPortInfo(
    entry: RawPortEntry,
    processInfoByPid: Map<number, SystemProcessInfo>
  ): SystemOpenPortInfo {
    const processInfo = entry.pid ? (processInfoByPid.get(entry.pid) ?? null) : null

    return {
      port: entry.port,
      protocol: 'tcp',
      pid: entry.pid,
      processName: processInfo?.name ?? entry.processName,
      command: processInfo?.command ?? null,
      address: entry.address,
      state: entry.state,
      cwd: processInfo?.cwd ?? null,
    }
  }

  private parseAddressAndPort(rawName: string): { address: string; port: number } | null {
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
      if (port === null) {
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
    if (port === null) {
      return null
    }

    return {
      address: trimmed.slice(0, separatorIndex),
      port,
    }
  }

  private parsePositiveInteger(value: string): number | null {
    const parsed = Number(value.trim())
    return Number.isInteger(parsed) && parsed > 0 ? parsed : null
  }

  private normalizePortSet(options: SystemOpenPortQueryOptions): Set<number> | null {
    const values = (options.ports ?? []).filter((port) => Number.isInteger(port) && port > 0)
    return values.length ? new Set(values) : null
  }

  private normalizeLimit(limit?: number): number {
    return Math.max(1, Math.min(limit ?? DEFAULT_LIST_LIMIT, MAX_LIST_LIMIT))
  }
}

export { SystemPortStore }
