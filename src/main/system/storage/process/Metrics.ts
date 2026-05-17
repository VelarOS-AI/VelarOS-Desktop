import { execFile } from 'node:child_process'
import { cpus, freemem, loadavg, totalmem } from 'node:os'
import { promisify } from 'node:util'

import type { SystemMetricLevel, SystemMetricsSnapshot } from '@shared/types'
import { platformCompatibility } from '@shared/utils/PlatformCompatibilityHelper'

import { shellEnvService } from '../../../storage/core/ShellEnv'

import type { ProcessStore } from './Processes'

const execFileAsync = promisify(execFile)
const MAX_COMMAND_BUFFER = 1024 * 1024

/**
 * 系统资源指标存储。
 *
 * 采样 CPU、内存、swap、磁盘、负载和 top processes，并把百分比归类成 normal/warn/high。
 */
class ProcessMetrics {
  private readonly log = Log.tag('ProcessMetrics')

  constructor(private readonly processes: ProcessStore) {}

  /** 获取一次系统资源快照。 */
  public async getSystemMetrics(): Promise<SystemMetricsSnapshot> {
    const shellEnv = await shellEnvService.getShellEnv()
    // CPU、磁盘、swap 和 top processes 可以并行采样，减少系统面板刷新延迟。
    const [cpuUsagePercent, diskStats, swapStats, topProcesses] = await Promise.all([
      this.readCpuUsagePercent(shellEnv),
      this.readDiskStats(shellEnv),
      this.readSwapStats(shellEnv),
      this.processes.listProcesses({ limit: 5 }),
    ])

    const memoryTotalBytes = totalmem()
    const memoryUsedBytes = Math.max(memoryTotalBytes - freemem(), 0)
    const memoryUsagePercent = memoryTotalBytes > 0 ? (memoryUsedBytes / memoryTotalBytes) * 100 : 0
    const cpuCoreCount = Math.max(cpus().length, 1)
    const [oneMinute, fiveMinutes, fifteenMinutes] = loadavg()
    const swapUsagePercent =
      swapStats && swapStats.totalBytes > 0
        ? (swapStats.usedBytes / swapStats.totalBytes) * 100
        : null
    // load average 按 CPU 核数归一化后再分级。
    const normalizedLoad = oneMinute / cpuCoreCount

    return {
      sampledAt: Date.now(),
      cpuUsagePercent,
      cpuCoreCount,
      memoryUsedBytes,
      memoryTotalBytes,
      memoryUsagePercent,
      swapUsedBytes: (isPresent(swapStats?.usedBytes) ? swapStats?.usedBytes : null),
      swapTotalBytes: (isPresent(swapStats?.totalBytes) ? swapStats?.totalBytes : null),
      swapUsagePercent,
      diskUsedBytes: (isPresent(diskStats?.usedBytes) ? diskStats?.usedBytes : null),
      diskTotalBytes: (isPresent(diskStats?.totalBytes) ? diskStats?.totalBytes : null),
      diskUsagePercent:
        diskStats && diskStats.totalBytes > 0
          ? (diskStats.usedBytes / diskStats.totalBytes) * 100
          : null,
      loadAverage: {
        oneMinute,
        fiveMinutes,
        fifteenMinutes,
      },
      levels: {
        cpu: this.classifyLevel(cpuUsagePercent, 60, 85),
        memory: this.classifyLevel(memoryUsagePercent, 75, 90),
        swap: this.classifyLevel(swapUsagePercent, 35, 60),
        disk: this.classifyLevel(
          diskStats && diskStats.totalBytes > 0
            ? (diskStats.usedBytes / diskStats.totalBytes) * 100
            : null,
          80,
          90
        ),
        load: this.classifyLevel(normalizedLoad * 100, 80, 120),
      },
      topProcesses,
    }
  }

  /** 读取 CPU 使用率；当前平台不支持或解析失败时返回 null。 */
  private async readCpuUsagePercent(shellEnv: NodeJS.ProcessEnv): Promise<Nullable<number>> {
    const commandSpec = platformCompatibility.getDarwinCpuUsageCommandSpec()
    if (commandSpec) {
      try {
        const { stdout } = await execFileAsync(commandSpec.file, commandSpec.args, {
          env: shellEnv,
          maxBuffer: MAX_COMMAND_BUFFER,
        })
        const match = stdout.match(
          /CPU usage:\s*([\d.]+)% user,\s*([\d.]+)% sys,\s*([\d.]+)% idle/i
        )
        if (!match) {
          return null
        }

        return Number(match[1]) + Number(match[2])
      } catch (error) {
        this.log.debug('读取 CPU 使用率失败', { error })
        return null
      }
    }

    return null
  }

  /** 读取根分区磁盘使用情况。 */
  private async readDiskStats(
    shellEnv: NodeJS.ProcessEnv
  ): Promise<Nullable<{ usedBytes: number; totalBytes: number }>> {
    try {
      const { stdout } = await execFileAsync('df', ['-kP', '/'], {
        env: shellEnv,
        maxBuffer: MAX_COMMAND_BUFFER,
      })
      const lines = stdout.split(/\r?\n/).map((line) => line.trim())
      const row = lines.find((line, index) => index > 0 && line)
      if (!row) {
        return null
      }

      const parts = row.split(/\s+/)
      if (parts.length < 5) {
        return null
      }

      const totalBlocks = Number(parts[1])
      const usedBlocks = Number(parts[2])
      if (!Number.isFinite(totalBlocks) || !Number.isFinite(usedBlocks)) {
        return null
      }

      return {
        usedBytes: usedBlocks * 1024,
        totalBytes: totalBlocks * 1024,
      }
    } catch (error) {
      this.log.debug('读取磁盘统计失败', { error })
      return null
    }
  }

  /** 读取 swap 使用情况；平台不支持时返回 null。 */
  private async readSwapStats(
    shellEnv: NodeJS.ProcessEnv
  ): Promise<Nullable<{ usedBytes: number; totalBytes: number }>> {
    const commandSpec = platformCompatibility.getSwapStatsCommandSpec()
    if (!commandSpec) {
      return null
    }

    try {
      const { stdout } = await execFileAsync(commandSpec.file, commandSpec.args, {
        env: shellEnv,
        maxBuffer: MAX_COMMAND_BUFFER,
      })
      const totalMatch = stdout.match(/total = ([\d.]+)([KMGTP])/)
      const usedMatch = stdout.match(/used = ([\d.]+)([KMGTP])/)
      if (!totalMatch || !usedMatch) {
        return null
      }

      return {
        usedBytes: this.convertSizedValueToBytes(Number(usedMatch[1]), usedMatch[2]),
        totalBytes: this.convertSizedValueToBytes(Number(totalMatch[1]), totalMatch[2]),
      }
    } catch (error) {
      this.log.debug('读取交换区统计失败', { error })
      return null
    }
  }

  /** 把系统命令中的 K/M/G/T/P 单位转换成字节。 */
  private convertSizedValueToBytes(value: number, unit: string): number {
    const multiplierByUnit: Record<string, number> = {
      K: 1024,
      M: 1024 ** 2,
      G: 1024 ** 3,
      T: 1024 ** 4,
      P: 1024 ** 5,
    }

    return Math.round(value * (multiplierByUnit[unit] ?? 1))
  }

  /** 根据阈值把指标值归类成 unknown/normal/warn/high。 */
  private classifyLevel(
    value: Nullable<number>,
    warnThreshold: number,
    highThreshold: number
  ): SystemMetricLevel {
    if (value == null || !Number.isFinite(value)) {
      return 'unknown'
    }

    if (value >= highThreshold) {
      return 'high'
    }

    if (value >= warnThreshold) {
      return 'warn'
    }

    return 'normal'
  }
}

export { ProcessMetrics, ProcessMetrics as SystemMetricsStore }
