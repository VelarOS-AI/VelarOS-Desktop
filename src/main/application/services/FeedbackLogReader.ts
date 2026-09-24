import { constants } from 'node:fs'
import { lstat, open, readdir } from 'node:fs/promises'
import { join } from 'node:path'

import { AppError } from '@velaros-ai/core/error'

import type { FeedbackEvidenceTextEntry } from '../../domain/types/FeedbackTypes'

/** 只读取指定日志目录中最近的三个普通日志文件，每份最多取末尾 1 MB。 */
export interface FeedbackLogReaderApi {
  readRecent(): Promise<FeedbackEvidenceTextEntry[]>
}

export class FeedbackLogReader implements FeedbackLogReaderApi {
  private static readonly FileLimit = 3
  private static readonly TailBytes = 1 * 1_024 * 1_024

  constructor(private readonly directory: string) {}

  public async readRecent(): Promise<FeedbackEvidenceTextEntry[]> {
    let names: string[]
    try {
      names = (await readdir(this.directory, { withFileTypes: true }))
        .filter((entry) => entry.isFile() && /\.log(?:\.|$)/iu.test(entry.name))
        .map((entry) => entry.name)
    } catch {
      // arch-guard:silent-catch-ok 日志证据是可选项；诊断清单记录未收集到日志。
      return []
    }
    const candidates = (
      await Promise.all(
        names.map(async (name) => {
          const path = join(this.directory, name)
          try {
            const metadata = await lstat(path)
            return metadata.isFile() ? { path, mtimeMs: metadata.mtimeMs } : null
          } catch {
            // arch-guard:silent-catch-ok 轮转可移走文件，跳过已经不存在的日志。
            return null
          }
        })
      )
    )
      .filter((entry): entry is NonNullable<typeof entry> => !!entry)
      .sort((left, right) => right.mtimeMs - left.mtimeMs || left.path.localeCompare(right.path))
      .slice(0, FeedbackLogReader.FileLimit)

    const entries: FeedbackEvidenceTextEntry[] = []
    for (const candidate of candidates) {
      try {
        entries.push({
          path: `logs/recent-${entries.length + 1}.log`,
          content: await this.readTail(candidate.path),
        })
      } catch {
        // arch-guard:silent-catch-ok 单个日志读失败不阻断反馈，文件清单如实记录实际收集项。
      }
    }
    return entries
  }

  private async readTail(path: string): Promise<string> {
    const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
    try {
      const metadata = await handle.stat()
      if (!metadata.isFile()) throw new AppError('VALIDATION', 'feedback-log-not-a-file')
      const length = Math.min(metadata.size, FeedbackLogReader.TailBytes)
      const buffer = Buffer.alloc(length)
      const { bytesRead } = await handle.read(
        buffer,
        0,
        length,
        Math.max(0, metadata.size - length)
      )
      return buffer.subarray(0, bytesRead).toString('utf8')
    } finally {
      await handle.close()
    }
  }
}
