import { randomUUID } from 'node:crypto'

import { stringifyPretty } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import type { CloudFeedbackSubmission } from '@velaros/ipc'

import { createFeedbackEvidencePackage, sanitizeFeedbackSensitiveText } from '../../domain/rules/FeedbackEvidence'
import type {
  FeedbackEnvironment,
  FeedbackEvidenceTextEntry,
  PreparedFeedbackPackage,
} from '../../domain/types/FeedbackTypes'

interface CachedFeedbackPackage {
  readonly submission: CloudFeedbackSubmission
  readonly expiresAt: number
}

/** 环境与日志读取由宿主提供，提交端口只接收本机清洗后的证据。 */
export interface FeedbackServiceOptions {
  readonly environment: FeedbackEnvironment
  readonly readLogs: () => Promise<readonly FeedbackEvidenceTextEntry[]>
  readonly upload: (submission: CloudFeedbackSubmission) => Promise<{ readonly id: string }>
  readonly now?: () => number
}

/** 持有人工确认前的证据包及在途提交，同一份证据并发提交只上传一次。 */
export interface FeedbackServiceApi {
  prepare(message: string): Promise<PreparedFeedbackPackage>
  submit(preparedPackageId: string): Promise<{ readonly id: string }>
  discard(preparedPackageId: string): void
}

export class FeedbackService implements FeedbackServiceApi {
  private static readonly PackageLifetimeMs = 10 * 60_000
  private static readonly PackageCacheLimit = 4
  private readonly preparedPackages = new Map<string, CachedFeedbackPackage>()
  private readonly submissions = new Map<string, Promise<{ readonly id: string }>>()
  private readonly now: () => number

  constructor(private readonly options: FeedbackServiceOptions) {
    this.now = options.now ?? Date.now
  }

  public async prepare(message: string): Promise<PreparedFeedbackPackage> {
    const issue = message.trim()
    const sanitizedMessage = sanitizeFeedbackSensitiveText(issue).text
    if (!sanitizedMessage) throw new AppError('VALIDATION', '问题描述不能为空。')

    const logEntries = await this.options.readLogs()
    const environment = this.options.environment
    const diagnostics = {
      schemaVersion: 1,
      collectedAt: new Date(this.now()).toISOString(),
      product: 'VelarOS Desktop',
      ...environment,
      evidencePolicy: {
        includesChatHistory: false,
        includesProjectFiles: false,
        includesAccountCredentials: false,
        recentLogFiles: logEntries.length,
      },
    }
    const evidencePackage = await createFeedbackEvidencePackage([
      { path: 'issue.md', content: issue },
      {
        path: 'diagnostics/environment.json',
        content: `${stringifyPretty(diagnostics)}\n`,
      },
      ...logEntries,
    ])
    const id = randomUUID()
    const now = this.now()
    const expiresAt = now + FeedbackService.PackageLifetimeMs
    this.pruneExpired(now)
    while (this.preparedPackages.size >= FeedbackService.PackageCacheLimit) {
      const oldestId = this.preparedPackages.keys().next().value
      if (!oldestId) break
      this.preparedPackages.delete(oldestId)
    }
    this.preparedPackages.set(id, {
      submission: {
        message: sanitizedMessage,
        evidencePackage: {
          name: evidencePackage.name,
          mediaType: evidencePackage.mediaType,
          bytes: evidencePackage.bytes,
        },
        appVersion: environment.appVersion,
        platform: `${environment.platform}-${environment.architecture}`,
      },
      expiresAt,
    })
    return {
      id,
      messagePreview:
        sanitizedMessage.length > 500 ? `${sanitizedMessage.slice(0, 500)}…` : sanitizedMessage,
      fileNames: evidencePackage.report.files.map((file) => file.path),
      packageSizeBytes: evidencePackage.bytes.byteLength,
      redactionCount: evidencePackage.report.redactionCount,
      excludedFileCount: evidencePackage.report.excludedFileCount,
      expiresAt: new Date(expiresAt).toISOString(),
    }
  }

  public submit(preparedPackageId: string): Promise<{ readonly id: string }> {
    const pending = this.submissions.get(preparedPackageId)
    if (pending) return pending
    this.pruneExpired(this.now())
    const cached = this.preparedPackages.get(preparedPackageId)
    if (!cached)
      return Promise.reject(
        new AppError('NOT_FOUND', '已准备的反馈证据包不存在或已过期，请重新收集。')
      )
    const task = Promise.resolve()
      .then(() => this.options.upload(cached.submission))
      .then((result) => {
        this.preparedPackages.delete(preparedPackageId)
        return result
      })
      .finally(() => this.submissions.delete(preparedPackageId))
    this.submissions.set(preparedPackageId, task)
    return task
  }

  public discard(preparedPackageId: string): void {
    this.preparedPackages.delete(preparedPackageId)
  }

  private pruneExpired(now: number): void {
    for (const [id, item] of this.preparedPackages) {
      if (item.expiresAt <= now) this.preparedPackages.delete(id)
    }
  }
}
