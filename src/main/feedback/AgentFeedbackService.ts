import { randomUUID } from 'node:crypto'
import { open, readdir, stat } from 'node:fs/promises'
import os from 'node:os'
import { join } from 'node:path'

import type {
  ToolFeedbackApi,
  ToolFeedbackPreparedPackage,
} from '@mods/feedback/main/context/FeedbackContextTypes'

import type { CloudFeedbackSubmission } from '@velaros/ipc'

import type { CloudAccountService } from '../account/CloudAccountService'

import {
  createFeedbackEvidencePackage,
  type FeedbackEvidenceTextEntry,
  sanitizeFeedbackSensitiveText,
} from './FeedbackEvidencePackage'

const RecentLogFileLimit = 3
const RecentLogTailBytes = 1 * 1_024 * 1_024
const PreparedPackageLifetimeMs = 10 * 60_000
const PreparedPackageCacheLimit = 4

interface CachedPreparedPackage {
  readonly prepared: ToolFeedbackPreparedPackage
  readonly submission: CloudFeedbackSubmission
  readonly expiresAt: number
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

async function collectRecentLogEntries(logDirectory: string): Promise<FeedbackEvidenceTextEntry[]> {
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

  const entries: FeedbackEvidenceTextEntry[] = []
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

export class AgentFeedbackService implements ToolFeedbackApi {
  private readonly preparedPackages = new Map<string, CachedPreparedPackage>()

  constructor(
    private readonly cloudAccountService: Pick<CloudAccountService, 'submitFeedback'>,
    private readonly options: {
      readonly appVersion: string
      readonly logDirectory: string
    }
  ) {}

  private prunePreparedPackages(): void {
    const now = Date.now()
    for (const [id, item] of this.preparedPackages) {
      if (item.expiresAt <= now) this.preparedPackages.delete(id)
    }
    while (this.preparedPackages.size >= PreparedPackageCacheLimit) {
      const oldestId = this.preparedPackages.keys().next().value as string | undefined
      if (!oldestId) break
      this.preparedPackages.delete(oldestId)
    }
  }

  public async prepare(message: string): Promise<ToolFeedbackPreparedPackage> {
    const sanitizedMessage = sanitizeFeedbackSensitiveText(message.trim()).text
    if (!sanitizedMessage) throw new Error('问题描述不能为空。')

    const logEntries = await collectRecentLogEntries(this.options.logDirectory)
    const diagnostics = {
      schemaVersion: 1,
      collectedAt: new Date().toISOString(),
      product: 'VelarOS Desktop',
      appVersion: this.options.appVersion,
      platform: process.platform,
      architecture: process.arch,
      osType: os.type(),
      osRelease: os.release(),
      runtime: {
        electron: process.versions.electron ?? null,
        chrome: process.versions.chrome ?? null,
        node: process.versions.node,
      },
      evidencePolicy: {
        includesChatHistory: false,
        includesProjectFiles: false,
        includesAccountCredentials: false,
        recentLogFiles: logEntries.length,
      },
    }
    const evidencePackage = await createFeedbackEvidencePackage([
      { path: 'issue.md', content: sanitizedMessage },
      {
        path: 'diagnostics/environment.json',
        content: `${JSON.stringify(diagnostics, null, 2)}\n`,
      },
      ...logEntries,
    ])
    const id = randomUUID()
    const prepared: ToolFeedbackPreparedPackage = {
      id,
      messagePreview:
        sanitizedMessage.length > 500 ? `${sanitizedMessage.slice(0, 500)}…` : sanitizedMessage,
      fileNames: evidencePackage.report.files.map((file) => file.path),
      packageSizeBytes: evidencePackage.bytes.byteLength,
      redactionCount: evidencePackage.report.redactionCount,
      excludedFileCount: evidencePackage.report.excludedFileCount,
      expiresAt: new Date(Date.now() + PreparedPackageLifetimeMs).toISOString(),
    }
    this.prunePreparedPackages()
    this.preparedPackages.set(id, {
      prepared,
      submission: {
        message: sanitizedMessage,
        evidencePackage: {
          name: evidencePackage.name,
          mediaType: evidencePackage.mediaType,
          bytes: evidencePackage.bytes,
        },
        appVersion: this.options.appVersion,
        platform: `${process.platform}-${process.arch}`,
      },
      expiresAt: Date.now() + PreparedPackageLifetimeMs,
    })
    return prepared
  }

  public async submit(preparedPackageId: string): Promise<{ readonly id: string }> {
    this.prunePreparedPackages()
    const cached = this.preparedPackages.get(preparedPackageId)
    if (!cached) throw new Error('已准备的反馈证据包不存在或已过期，请重新收集。')
    const result = await this.cloudAccountService.submitFeedback(cached.submission)
    this.preparedPackages.delete(preparedPackageId)
    return result
  }

  public discard(preparedPackageId: string): void {
    this.preparedPackages.delete(preparedPackageId)
  }
}
