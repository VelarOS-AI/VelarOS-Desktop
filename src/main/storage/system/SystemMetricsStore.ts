import { cpus, freemem, loadavg, totalmem } from 'os'
import { execFile } from 'child_process'
import { promisify } from 'util'
import { platformCompatibility } from '@shared/utils/PlatformCompatibilityHelper'
import type { SystemMetricLevel, SystemMetricsSnapshot } from '@shared/types'
import { shellEnvironmentService } from '../core/ShellEnvironmentService'
import type { SystemProcessStore } from './SystemProcessStore'

const execFileAsync = promisify(execFile)
const MAX_COMMAND_BUFFER = 1024 * 1024

class SystemMetricsStore {
  constructor(private readonly systemProcessStore: SystemProcessStore) {}

  async getSystemMetrics(): Promise<SystemMetricsSnapshot> {
    const shellEnv = await shellEnvironmentService.getShellEnv()
    const [cpuUsagePercent, diskStats, swapStats, topProcesses] = await Promise.all([
      this.readCpuUsagePercent(shellEnv),
      this.readDiskStats(shellEnv),
      this.readSwapStats(shellEnv),
      this.systemProcessStore.listProcesses({ limit: 5 }),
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
    const normalizedLoad = oneMinute / cpuCoreCount

    return {
      sampledAt: Date.now(),
      cpuUsagePercent,
      cpuCoreCount,
      memoryUsedBytes,
      memoryTotalBytes,
      memoryUsagePercent,
      swapUsedBytes: swapStats?.usedBytes ?? null,
      swapTotalBytes: swapStats?.totalBytes ?? null,
      swapUsagePercent,
      diskUsedBytes: diskStats?.usedBytes ?? null,
      diskTotalBytes: diskStats?.totalBytes ?? null,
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

  private async readCpuUsagePercent(shellEnv: NodeJS.ProcessEnv): Promise<number | null> {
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
      } catch {
        return null
      }
    }

    return null
  }

  private async readDiskStats(
    shellEnv: NodeJS.ProcessEnv
  ): Promise<{ usedBytes: number; totalBytes: number } | null> {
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
    } catch {
      return null
    }
  }

  private async readSwapStats(
    shellEnv: NodeJS.ProcessEnv
  ): Promise<{ usedBytes: number; totalBytes: number } | null> {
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
    } catch {
      return null
    }
  }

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

  private classifyLevel(
    value: number | null,
    warnThreshold: number,
    highThreshold: number
  ): SystemMetricLevel {
    if (value === null || !Number.isFinite(value)) {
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

export { SystemMetricsStore }
