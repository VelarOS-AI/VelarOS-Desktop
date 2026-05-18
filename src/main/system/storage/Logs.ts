import { open, stat } from 'node:fs/promises'

import type {
  SystemCommandRunRecord,
  SystemRecentLogEntry,
  SystemRecentLogLevel,
  SystemRecentLogQueryOptions,
} from '@shared/types'

import { storagePathService } from '../../storage/core/PathService'

import { systemBackgroundTaskStore } from './commands/BackgroundTasks'
import { systemCommandJournalStore } from './commands/Journal'

const DEFAULT_LIMIT = 12
const MAX_LIMIT = 50
const MAX_LOG_BYTES = 24_000

/**
 * 系统最近日志存储。
 *
 * 聚合三类来源：后台任务输出、命令流水输出、主进程应用日志。
 * 主要给开发环境诊断提供“最近哪里失败了”的轻量线索。
 */
class LogStore {
  /** 读取最近日志条目，并按来源、runId/taskId、错误级别过滤。 */
  public async readRecentLogs(options: SystemRecentLogQueryOptions = {}): Promise<SystemRecentLogEntry[]> {
    const limit = this.normalizeLimit(options.limit)
    const sources = new Set(
      !options.sources || options.sources.isEmpty
        ? options.sources
        : (['background-task', 'command-run', 'application'] as const)
    )
    const entries: SystemRecentLogEntry[] = []

    // 后台任务日志来自后台命令的 logPath 或启动时保存的输出预览。
    if (sources.has('background-task')) {
      const tasks = await systemBackgroundTaskStore.listBackgroundTasks({
        limit: Math.min(limit * 4, 100),
      })

      for (const task of tasks) {
        if (options.taskId && task.id !== options.taskId) {
          continue
        }

        const excerpt = task.recentOutput?.trim()
        if (!excerpt) {
          continue
        }

        let level = this.classifyLevel(excerpt)
        if (task.status === 'exited' && level === 'info') {
          level = 'warn'
        }

        entries.push({
          id: `background-task:${task.id}`,
          source: 'background-task',
          level,
          occurredAt: task.updatedAt || task.startedAt,
          summary:
            task.status === 'running'
              ? `后台任务输出：${this.summarizeCommand(task.command)}`
              : `后台任务已退出：${this.summarizeCommand(task.command)}`,
          excerpt,
          cwd: task.cwd,
          projectPath: task.cwd,
          pid: task.pid,
          taskId: task.id,
          runId: task.runId,
          logPath: task.logPath,
        })
      }
    }

    // 命令流水默认只取失败命令；指定 runId 时允许查单条命令。
    if (sources.has('command-run')) {
      const commandRuns = systemCommandJournalStore.listCommandRuns({
        limit: Math.min(limit * 4, 100),
        onlyFailed: !options.runId,
      })

      for (const run of commandRuns) {
        if (options.runId && run.id !== options.runId) {
          continue
        }

        const entry = this.mapCommandRun(run)
        if (entry) {
          entries.push(entry)
        }
      }
    }

    // 应用日志从主进程日志尾部读取，只保留 warn/error 级别。
    if (sources.has('application')) {
      entries.push(...(await this.readApplicationLogEntries(Math.min(limit * 3, MAX_LIMIT * 2))))
    }

    return entries
      .filter((entry) => {
        if (options.taskId && entry.taskId !== options.taskId) {
          return false
        }

        if (options.runId && entry.runId !== options.runId) {
          return false
        }

        if (options.onlyErrors && entry.level !== 'error') {
          return false
        }

        return true
      })
      .sort((left, right) => right.occurredAt - left.occurredAt || left.id.localeCompare(right.id))
      .slice(0, limit)
  }

  /** 把命令流水记录转换成最近日志条目。 */
  private mapCommandRun(run: SystemCommandRunRecord): Nullable<SystemRecentLogEntry> {
    const excerpt = run.stderrPreview.trim() || run.stdoutPreview.trim()
    if (!excerpt) {
      return null
    }

    return {
      id: `command-run:${run.id}`,
      source: 'command-run',
      level: run.status === 'passed' ? this.classifyLevel(excerpt) : 'error',
      occurredAt: run.finishedAt ?? run.startedAt,
      summary:
        run.status === 'timed-out'
          ? `命令超时：${this.summarizeCommand(run.command)}`
          : run.status === 'failed'
            ? `命令失败：${this.summarizeCommand(run.command)}`
            : `命令输出：${this.summarizeCommand(run.command)}`,
      excerpt,
      cwd: run.cwd,
      projectPath: run.cwd,
      pid: run.pid,
      taskId: null,
      runId: run.id,
      logPath: run.logPath,
    }
  }

  /** 从主进程日志尾部提取 warn/error 条目。 */
  private async readApplicationLogEntries(limit: number): Promise<SystemRecentLogEntry[]> {
    const logPath = storagePathService.getMainLogPath()
    const content = await this.readTail(logPath)
    if (!content) {
      return []
    }

    const fallbackTime = (await stat(logPath).catch(() => null))?.mtimeMs ?? Date.now()
    const lines = content
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
    const entries: SystemRecentLogEntry[] = []

    for (const [index, line] of lines.entries()) {
      const level = this.classifyLevel(line)
      if (level === 'info') {
        continue
      }

      entries.push({
        id: `application:${fallbackTime}:${index}`,
        source: 'application',
        level,
        occurredAt: this.parseLogTimestamp(line) ?? fallbackTime - (lines.length - index),
        summary: '主进程日志',
        excerpt: line,
        cwd: null,
        projectPath: null,
        pid: process.pid,
        taskId: null,
        runId: null,
        logPath,
      })
    }

    return entries.slice(-limit)
  }

  /** 读取文件尾部最多 MAX_LOG_BYTES 字节。 */
  private async readTail(filePath: string): Promise<Nullable<string>> {
    const handle = await open(filePath, 'r').catch(() => null)
    if (!handle) {
      return null
    }

    try {
      const stats = await handle.stat()
      const bytesToRead = Math.min(stats.size, MAX_LOG_BYTES)
      if (bytesToRead <= 0) {
        return null
      }

      const buffer = Buffer.alloc(bytesToRead)
      await handle.read(buffer, 0, bytesToRead, Math.max(stats.size - bytesToRead, 0))
      return buffer.toString('utf8')
    } finally {
      await handle.close().catch(() => null)
    }
  }

  /** 用关键字粗略判断日志级别。 */
  private classifyLevel(value: string): SystemRecentLogLevel {
    const normalized = value.toLowerCase()
    if (
      normalized.includes(' error ') ||
      normalized.startsWith('error') ||
      normalized.includes(' failed') ||
      normalized.includes('exception') ||
      normalized.includes('traceback') ||
      normalized.includes('fatal')
    ) {
      return 'error'
    }

    if (
      normalized.includes(' warn ') ||
      normalized.startsWith('warn') ||
      normalized.includes('warning') ||
      normalized.includes('deprecated')
    ) {
      return 'warn'
    }

    return 'info'
  }

  /** 解析行首时间戳；解析失败时调用方会使用文件 mtime 兜底。 */
  private parseLogTimestamp(line: string): Nullable<number> {
    const match = /^\[?(\d{4}-\d{2}-\d{2}[T ][^\]\s]+)(?:\]|\s|$)/.exec(line)
    if (!match) {
      return null
    }

    const normalized = match[1].includes('T') ? match[1] : match[1].replace(' ', 'T')
    const parsed = Date.parse(normalized)
    return Number.isFinite(parsed) ? parsed : null
  }

  /** 压缩命令文本用于日志摘要。 */
  private summarizeCommand(command: string): string {
    const normalized = command.replace(/\s+/g, ' ').trim()
    return normalized.length <= 80 ? normalized : `${normalized.slice(0, 77)}...`
  }

  /** 限制最近日志数量。 */
  private normalizeLimit(limit?: number): number {
    return Math.max(1, Math.min(limit ?? DEFAULT_LIMIT, MAX_LIMIT))
  }
}

export { LogStore, LogStore as SystemLogStore }
