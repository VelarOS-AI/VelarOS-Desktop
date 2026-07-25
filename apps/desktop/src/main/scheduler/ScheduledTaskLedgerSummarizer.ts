import { isBlank, Log, toOptional } from '@velaros-ai/core'
import { UtilityCallRequestPolicy } from '@velaros-ai/core/constants/runProfiles'
import { resolveThinkingDepth } from '@velaros-ai/core/constants/typedFieldAsserts'
import { AppError } from '@velaros-ai/core/error'
import { TimerScope } from '@velaros-ai/core/utils/TimerScope'
import {
  type AgentModelResolver,
  applyModelRequestPolicy,
  ModelRequestService,
} from '@velaros-ai/model-runtime'
import type { ModelMessage } from 'ai'

import type { ConfigService } from '../config/Service'
import type { ExecutionChatConfigResolver } from '../model/ExecutionChatConfig'

import {
  parseScheduledTaskLedgerModelOutput,
  type ScheduledTaskLedgerSummaryInput,
  type ScheduledTaskLedgerUpdate,
  summarizeScheduledTaskTranscriptForLedger,
} from './ScheduledTaskLedger'

const AiSdkMaxRetries = 0
const DefaultLedgerSummaryTimeoutMs = 20_000

export interface ScheduledTaskLedgerSummarizer {
  summarize(input: ScheduledTaskLedgerSummaryInput): Promise<ScheduledTaskLedgerUpdate>
}

interface ScheduledTaskModelLedgerSummarizerOptions {
  modelRequestService?: ModelRequestService
  modelResolver: AgentModelResolver
  resolveExecutionChatConfig: ExecutionChatConfigResolver
  timeoutMs?: number
}

export class ScheduledTaskModelLedgerSummarizer implements ScheduledTaskLedgerSummarizer {
  private readonly log = Log.tag('ScheduledTaskModelLedgerSummarizer')
  private readonly modelRequestService: ModelRequestService
  private readonly modelResolver: AgentModelResolver
  private readonly resolveExecutionChatConfig: ExecutionChatConfigResolver
  private readonly timeoutMs: number

  constructor(
    private readonly configService: ConfigService,
    options: ScheduledTaskModelLedgerSummarizerOptions
  ) {
    this.modelRequestService = options.modelRequestService ?? new ModelRequestService()
    this.modelResolver = options.modelResolver
    this.resolveExecutionChatConfig = options.resolveExecutionChatConfig
    this.timeoutMs = Math.max(1, options.timeoutMs ?? DefaultLedgerSummaryTimeoutMs)
  }

  public async summarize(
    input: ScheduledTaskLedgerSummaryInput
  ): Promise<ScheduledTaskLedgerUpdate> {
    const chatConfig = this.resolveExecutionChatConfig(
      this.configService.chatConfig,
      this.configService.systemConfig,
      {
        provider: toOptional(input.task.provider),
        model: input.task.model,
      }
    )
    if (isBlank(chatConfig.provider) || isBlank(chatConfig.model)) {
      throw new AppError('VALIDATION', '账本摘要需要可用的模型配置。')
    }

    const runtime = await this.modelResolver.resolve(
      {
        ...chatConfig,
        thinkingDepth: resolveThinkingDepth(
          'fast',
          this.configService.systemConfig.thinkingDepth,
          'scheduledTaskLedger.thinkingDepth'
        ),
        runProfile: 'compact',
      },
      this.configService.systemConfig
    )
    const requestOptions = {
      ...(runtime.modelRequestOptions ?? {}),
      requestPolicy: runtime.modelRequestOptions?.requestPolicy ?? UtilityCallRequestPolicy,
    }
    const messages: ModelMessage[] = [
      {
        role: 'user',
        content: buildLedgerSummaryUserPrompt(input),
      },
    ]
    const timers = new TimerScope({ name: 'ScheduledTaskModelLedgerSummarizer.summarize' })
    try {
      const rawText = await timers.withTimeout(
        this.timeoutMs,
        async (signal) => {
          const stream = this.modelRequestService.openPureChatStream(
            applyModelRequestPolicy(
              {
                model: runtime.provider(runtime.model, requestOptions),
                system: buildLedgerSummarySystemPrompt(),
                messages,
                abortSignal: signal,
                maxRetries: AiSdkMaxRetries,
                onError: () => undefined,
              },
              requestOptions
            )
          )
          const chunks: string[] = []
          for await (const chunk of stream.textStream) {
            if (signal.aborted) break
            if (chunk) chunks.push(chunk)
          }
          return chunks.join('')
        },
        {
          label: 'scheduledTask.ledgerSummary',
          timeoutMessage: '定时任务账本摘要生成超时。',
        }
      )
      return parseScheduledTaskLedgerModelOutput(rawText, input)
    } catch (error) {
      this.log.warn('定时任务账本摘要生成失败', {
        taskId: input.task.id,
        runId: input.runId,
        error: AppError.getMessage(error),
      })
      throw error
    } finally {
      timers.dispose()
    }
  }
}

function buildLedgerSummarySystemPrompt(): string {
  return [
    '你是 VelarOS 后台定时任务的执行账本整理器。',
    '你只负责把本次运行整理成短、结构化、可给下次运行注入的 markdown。',
    '不要编造证据；无法从 transcript 或状态确认的内容写“未确认”。',
    '只输出以下 markdown 片段，不要解释，不要代码块：',
    '',
    '## 当前状态',
    '- 上次已确认：',
    '- 仍需关注：',
    '- 已知限制：',
    '- 下次执行建议：',
    '',
    '### <YYYY-MM-DD HH:mm> | <runId> | <success|partial|blocked|refused|aborted|failed>',
    '目标：',
    '结果/停止原因：',
    '证据/已验证事实：',
    '变更：',
    '遗留问题/需要用户或环境提供：',
    '下次建议：',
  ].join('\n')
}

function buildLedgerSummaryUserPrompt(input: ScheduledTaskLedgerSummaryInput): string {
  return [
    `Task: ${input.task.name}`,
    `Task ID: ${input.task.id}`,
    `Run ID: ${input.runId}`,
    `Run status: ${input.runStatus}`,
    `Ledger status: ${input.ledgerStatus}`,
    `Detail: ${input.detail ?? '-'}`,
    '',
    'Task prompt:',
    input.task.prompt,
    '',
    'Previous ledger:',
    input.previousLedger?.trim() || '(none)',
    '',
    'This run transcript summary:',
    summarizeScheduledTaskTranscriptForLedger(input.transcript) || '(empty transcript)',
  ].join('\n')
}
