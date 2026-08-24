import { open, readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'

const RecentLogFileLimit = 3
const RecentLogTailBytes = 1 * 1_024 * 1_024

interface FeedbackLogEvidenceEntry {
  readonly path: string
  readonly content: string
}

async function readFileTail(path: string, size: number): Promise<string> {
  const handle = await open(path, 'r')
  try {
    const length = Math.min(size, RecentLogTailBytes)
    const buffer = Buffer.alloc(length)
    const { bytesRead } = await handle.read(buffer, 0, length, Math.max(0, size - length))
    return buffer.subarray(0, bytesRead).toString('utf8')
  } finally {
    await handle.close()
  }
}

async function collectRecentFeedbackLogEntries(
  logDirectory: string
): Promise<FeedbackLogEvidenceEntry[]> {
  let names: string[]
  try {
    names = (await readdir(logDirectory, { withFileTypes: true }))
      .filter((entry) => entry.isFile() && /\.log(?:\.|$)/iu.test(entry.name))
      .map((entry) => entry.name)
  } catch {
    // arch-guard:silent-catch-ok 日志证据是可选项；诊断清单仍会明确记录未收集到日志。
    return []
  }

  const candidates = (
    await Promise.all(
      names.map(async (name) => {
        const path = join(logDirectory, name)
        try {
          const metadata = await stat(path)
          return metadata.isFile() ? { path, size: metadata.size, mtimeMs: metadata.mtimeMs } : null
        } catch {
          // arch-guard:silent-catch-ok 日志轮转可能在目录读取后移走文件，跳过该条即可。
          return null
        }
      })
    )
  )
    .filter((entry): entry is NonNullable<typeof entry> => !!entry)
    .sort((left, right) => right.mtimeMs - left.mtimeMs)
    .slice(0, RecentLogFileLimit)

  const entries: FeedbackLogEvidenceEntry[] = []
  for (const [index, candidate] of candidates.entries()) {
    try {
      entries.push({
        path: `logs/recent-${index + 1}.log`,
        content: await readFileTail(candidate.path, candidate.size),
      })
    } catch {
      // arch-guard:silent-catch-ok 单个日志读失败不阻断反馈；文件清单不会宣称它已被纳入。
    }
  }
  return entries
}

export { collectRecentFeedbackLogEntries }
