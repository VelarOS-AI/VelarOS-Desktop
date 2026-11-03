import { release } from 'node:os'

import { stringifyPretty } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import {
  createFeedbackEvidencePackage,
  sanitizeFeedbackSensitiveText,
} from '../../domain/rules/FeedbackEvidence'
import type {
  AgentFeedbackApi,
  AgentFeedbackContext,
  FeedbackEvidenceTextEntry,
} from '../../domain/types/FeedbackTypes'

import type { CloudAccountServiceApi } from './CloudAccountService'

/** 问题反馈的收集、预览与提交复用账户上传和本机脱敏规则。 */
export class AgentFeedbackService implements AgentFeedbackApi {
  public constructor(
    private readonly account: Pick<CloudAccountServiceApi, 'submitFeedback'>,
    private readonly options: {
      appVersion: string
      logs: { read(): Promise<FeedbackEvidenceTextEntry[]> }
    }
  ) {}

  public async submit(
    input: { message: string },
    context: AgentFeedbackContext
  ): Promise<{ submitted: true; id: string }> {
    context.recordEffect('none')
    context.signal.throwIfAborted()
    const message = sanitizeFeedbackSensitiveText(input.message).text.trim()
    if (!message || message.length > 10_000)
      throw new AppError('VALIDATION', 'Feedback requires a description of 1–10000 characters.')
    const logs = await this.options.logs.read()
    context.signal.throwIfAborted()
    const evidencePackage = await createFeedbackEvidencePackage([
      { path: 'issue.md', content: input.message },
      {
        path: 'diagnostics/environment.json',
        content: stringifyPretty({
          product: 'VelarOS Desktop',
          appVersion: this.options.appVersion,
          platform: process.platform,
          architecture: process.arch,
          osRelease: release(),
          collectedAt: new Date().toISOString(),
          recentLogFiles: logs.length,
        }),
      },
      ...logs,
    ])
    context.signal.throwIfAborted()
    await context.confirm(
      [
        'VelarOS Desktop feedback',
        message,
        evidencePackage.report.files.map((file) => file.path).join('\n'),
        `ZIP: ${evidencePackage.bytes.byteLength} bytes; redactions: ${evidencePackage.report.redactionCount}`,
      ].join('\n\n'),
      context.signal
    )
    context.signal.throwIfAborted()
    context.recordEffect('unknown')
    const result = await this.account.submitFeedback({
      message,
      evidencePackage,
      appVersion: this.options.appVersion,
      platform: `${process.platform}-${process.arch}`,
    })
    context.recordEffect('committed')
    return { submitted: true, id: result.id }
  }
}
