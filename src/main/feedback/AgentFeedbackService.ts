import { randomUUID } from 'node:crypto'
import os from 'node:os'

import type {
  ToolFeedbackApi,
  ToolFeedbackPreparedPackage,
} from '@mods/feedback/main/context/FeedbackContextTypes'
import { AppError } from '@velaros-ai/core/error'

import type { CloudFeedbackSubmission } from '@velaros/ipc'

import type { CloudAccountService } from '../account/CloudAccountService'
import { collectRecentFeedbackLogEntries } from '../storage/feedback/FeedbackLogEvidenceReader'

import {
  createFeedbackEvidencePackage,
  sanitizeFeedbackSensitiveText,
} from './FeedbackEvidencePackage'

const PreparedPackageLifetimeMs = 10 * 60_000
const PreparedPackageCacheLimit = 4

interface CachedPreparedPackage {
  readonly prepared: ToolFeedbackPreparedPackage
  readonly submission: CloudFeedbackSubmission
  readonly expiresAt: number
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
    if (!sanitizedMessage) throw new AppError('VALIDATION', '问题描述不能为空。')

    const logEntries = await collectRecentFeedbackLogEntries(this.options.logDirectory)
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
    if (!cached)
      throw new AppError('NOT_FOUND', '已准备的反馈证据包不存在或已过期，请重新收集。')
    const result = await this.cloudAccountService.submitFeedback(cached.submission)
    this.preparedPackages.delete(preparedPackageId)
    return result
  }

  public discard(preparedPackageId: string): void {
    this.preparedPackages.delete(preparedPackageId)
  }
}
