import { currentPlatform as platformCompatibility } from '@velaros-ai/core/platform'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

import { isEmpty, isPresent, toNullable } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import {
  type SystemOpenPortInfo,
  type SystemOpenPortQueryOptions,
  type SystemProcessInfo,
} from '@velaros-ai/system'
import { parseOpenPortEntries, type RawPortEntry } from '@velaros-ai/system'

import { shellEnvironment } from '../../../../../main/platform/bootstrap/assembly/SharedResources'

import type { ProcessStore } from './Processes'

const execFileAsync = promisify(execFile)
const MAX_COMMAND_BUFFER = 8 * 1024 * 1024
const DEFAULT_LIST_LIMIT = 50
const MAX_LIST_LIMIT = 100

type OpenPortQueryOptions = SystemOpenPortQueryOptions & { filter?: string }

/** 在结果截断前应用端口查询的全部过滤与稳定排序。 */
function applyOpenPortQuery(
  entries: SystemOpenPortInfo[],
  options: OpenPortQueryOptions
): SystemOpenPortInfo[] {
  const portValues = (options.ports ?? []).filter((port) => Number.isInteger(port) && port > 0)
  const portSet = !isEmpty(portValues) ? new Set(portValues) : null
  const rangeStart = toNullable(options.rangeStart)
  const rangeEnd = toNullable(options.rangeEnd)
  const normalizedFilter = toNullable(options.filter?.trim().toLowerCase())
  const normalizedProcessName = toNullable(options.processName?.trim().toLowerCase())
  const limit = Math.max(1, Math.min(options.limit ?? DEFAULT_LIST_LIMIT, MAX_LIST_LIMIT))

  return entries
    .filter((entry) => {
      if (
        normalizedFilter &&
        !`${entry.processName ?? ''}\0${entry.command ?? ''}`
          .toLowerCase()
          .includes(normalizedFilter)
      )
        return false

      if (options.pid && entry.pid !== options.pid) return false

      if (options.port && entry.port !== options.port) return false

      if (portSet && !portSet.has(entry.port)) return false

      if (isPresent(rangeStart) && entry.port < rangeStart) return false

      if (isPresent(rangeEnd) && entry.port > rangeEnd) return false

      if (
        normalizedProcessName &&
        !(entry.processName ?? '').toLowerCase().includes(normalizedProcessName)
      )
        return false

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
 * 系统监听端口存储。
 *
 * 使用平台兼容层的端口检查命令读取监听端口，再按 pid/端口/范围/进程名过滤；
 * 如果需要 cwd，会联动 ProcessStore 补齐进程信息。
 */
class PortStore {
  constructor(private readonly processes: ProcessStore) {}

  /** 列出系统监听端口。 */
  public async listOpenPorts(options: OpenPortQueryOptions = {}): Promise<SystemOpenPortInfo[]> {
    const shellEnv = await shellEnvironment.getEnvironment()
    const { stdout } = await this.runOpenPortInspection(shellEnv)
    const rawEntries = parseOpenPortEntries(stdout, platformCompatibility.getPlatform())
    const processInfoByPid = await this.loadProcessInfo(rawEntries, !!options.includeCwd)

    return applyOpenPortQuery(
      rawEntries.map((entry) => this.toPortInfo(entry, processInfoByPid)),
      options
    )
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

      if (String(maybeError.code) === '1' && !maybeError.stderr?.trim())
        return { stdout: maybeError.stdout ?? '' }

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

    const processes: SystemProcessInfo[] = []
    for (let offset = 0; offset < pids.length; offset += MAX_LIST_LIMIT) {
      const batch = pids.slice(offset, offset + MAX_LIST_LIMIT)
      processes.push(
        ...(await this.processes.listProcesses({
          pids: batch,
          includeCwd,
          limit: batch.length,
        }))
      )
    }

    return new Map(processes.map((processInfo) => [processInfo.pid, processInfo]))
  }

  /** 把原始端口项和可选进程信息合并成领域对象。 */
  private toPortInfo(
    entry: RawPortEntry,
    processInfoByPid: Map<number, SystemProcessInfo>
  ): SystemOpenPortInfo {
    const processInfo = entry.pid ? toNullable(processInfoByPid.get(entry.pid)) : null

    return {
      port: entry.port,
      protocol: 'tcp',
      pid: entry.pid,
      processName: processInfo?.name ?? entry.processName,
      command: toNullable(processInfo?.command),
      address: entry.address,
      state: entry.state,
      cwd: toNullable(processInfo?.cwd),
    }
  }
}

export { applyOpenPortQuery, PortStore }
