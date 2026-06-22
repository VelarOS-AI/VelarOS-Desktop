import { z } from 'zod'

import type {
  ModelRequestOptions,
  SystemSafetyActionCommand,
  SystemSafetyAlertActionId,
  SystemSafetyLevel,
  SystemSafetyReport,
  SystemSafetyReportOption,
  SystemSafetyReportSection,
} from '@velaros/core/types'
import { TimerScope } from '@velaros/core/utils/TimerScope'
import {
  AgentModelResolver,
  type ModelRequestLanguageModel,
  ModelRequestService,
} from '@velaros/model-runtime'

import type { ConfigService } from '../../config/Service'
import { resolveAuxiliaryModelRuntime } from '../../model/AuxiliaryModelRuntime'

import type {
  SystemSafetyChatReplyGenerationInput,
  SystemSafetyReportGenerationInput,
} from './SystemSafetyService'

const AiSdkMaxRetries = 0
const SystemSafetyReportTimeoutMs = 45_000
const MaxEvidenceItems = 6
const MaxReportSections = 4
const MaxTopProcesses = 6

const SystemSafetyActionIdSchema = z.enum([
  'stop-session',
  'stop-session-background-tasks',
  'keep-running',
  'custom-user-command',
])
const SystemSafetyActionCommandSchema = z.enum([
  'abort-session',
  'terminate-background-tasks',
  'continue-monitoring',
  'custom-user-command',
])
const SystemSafetyLevelSchema = z.enum(['normal', 'watch', 'critical'])
const SystemSafetyReportSectionSchema = z.object({
  title: z.string().optional(),
  body: z.string().optional(),
  tone: z.enum(['neutral', 'warning', 'danger']).optional(),
})
const SystemSafetyReportOptionSchema = z.object({
  actionId: SystemSafetyActionIdSchema.optional(),
  label: z.string().optional(),
  description: z.string().optional(),
  command: SystemSafetyActionCommandSchema.optional(),
})
const SystemSafetyChatReplyOutputSchema = z
  .object({
    reply: z.string(),
  })
  .passthrough()
const SystemSafetyReportOutputSchema = z
  .object({
    title: z.string().optional(),
    summary: z.string().optional(),
    severity: SystemSafetyLevelSchema.optional(),
    sections: z.array(SystemSafetyReportSectionSchema).optional(),
    evidence: z.array(z.string()).optional(),
    options: z.array(SystemSafetyReportOptionSchema).optional(),
  })
  .passthrough()

type SystemSafetyReportModelOutput = z.infer<typeof SystemSafetyReportOutputSchema>
type SystemSafetyChatReplyModelOutput = z.infer<typeof SystemSafetyChatReplyOutputSchema>

interface GenerateSystemSafetyReportArgs {
  model: ModelRequestLanguageModel
  modelRequestOptions?: ModelRequestOptions
  input: SystemSafetyReportGenerationInput
  abortSignal: AbortSignal
}

class SystemSafetyReportGenerator {
  private readonly modelResolver = new AgentModelResolver()

  constructor(
    private readonly configService: ConfigService,
    private readonly modelRequestService: ModelRequestService = new ModelRequestService()
  ) {}

  public async generate(input: SystemSafetyReportGenerationInput): Promise<SystemSafetyReport> {
    const timers = new TimerScope({ name: 'SystemSafetyReportGenerator.generate' })
    try {
      return await timers.withTimeout(
        SystemSafetyReportTimeoutMs,
        async (abortSignal) => this.generateWithModel(input, abortSignal),
        {
          label: 'system.safety-report',
          timeoutMessage: '安全防护诊断模型调用超时。',
        }
      )
    } finally {
      timers.dispose()
    }
  }

  public async generateChatReply(input: SystemSafetyChatReplyGenerationInput): Promise<string> {
    const timers = new TimerScope({ name: 'SystemSafetyReportGenerator.generateChatReply' })
    try {
      return await timers.withTimeout(
        SystemSafetyReportTimeoutMs,
        async (abortSignal) => {
          const chatConfig = this.configService.chatConfig
          const systemConfig = this.configService.systemConfig
          const runtime = await resolveAuxiliaryModelRuntime({
            taskId: 'systemSafetyDiagnosis',
            chatConfig,
            systemConfig,
            modelResolver: this.modelResolver,
            thinkingDepth: 'balanced',
          })
          const output =
            await this.modelRequestService.generateSystemSafetyChatReply<SystemSafetyChatReplyModelOutput>(
              {
                model: runtime.provider(runtime.model, runtime.modelRequestOptions),
                modelRequestOptions: runtime.modelRequestOptions,
                prompt: this.buildChatPrompt(input),
                schema: SystemSafetyChatReplyOutputSchema,
                schemaName: 'system_safety_chat_reply',
                schemaDescription:
                  'A concise user-visible reply for the VelarOS Protective safety chat card.',
                maxRetries: AiSdkMaxRetries,
                abortSignal,
              }
            )

          return this.stringOrFallback(output.reply, '安全 AI 暂时没有生成可用回复。')
        },
        {
          label: 'system.safety-chat',
          timeoutMessage: '安全防护对话模型调用超时。',
        }
      )
    } finally {
      timers.dispose()
    }
  }

  private async generateWithModel(
    input: SystemSafetyReportGenerationInput,
    abortSignal: AbortSignal
  ): Promise<SystemSafetyReport> {
    const chatConfig = this.configService.chatConfig
    const systemConfig = this.configService.systemConfig
    const runtime = await resolveAuxiliaryModelRuntime({
      taskId: 'systemSafetyDiagnosis',
      chatConfig,
      systemConfig,
      modelResolver: this.modelResolver,
      thinkingDepth: 'balanced',
    })

    const output = await this.generateObject({
      model: runtime.provider(runtime.model, runtime.modelRequestOptions),
      modelRequestOptions: runtime.modelRequestOptions,
      input,
      abortSignal,
    })

    return this.normalizeModelReport(output, input)
  }

  private async generateObject({
    model,
    modelRequestOptions,
    input,
    abortSignal,
  }: GenerateSystemSafetyReportArgs): Promise<SystemSafetyReportModelOutput> {
    return this.modelRequestService.generateSystemSafetyReport<SystemSafetyReportModelOutput>({
      model,
      modelRequestOptions,
      prompt: this.buildPrompt(input),
      schema: SystemSafetyReportOutputSchema,
      schemaName: 'system_safety_report',
      schemaDescription:
        'A short visual computer safety report and bounded action options for VelarOS Protective mode.',
      maxRetries: AiSdkMaxRetries,
      abortSignal,
    })
  }

  private buildPrompt(input: SystemSafetyReportGenerationInput): string {
    const metrics = input.telemetry.metrics
    const prompt = {
      language: 'zh-CN',
      task: '生成一份可直接展示给用户的 VelarOS 安全防护报告。',
      constraints: [
        '报告要短，直接指出电脑压力、VelarOS 占用、是否建议中断。',
        '不要输出 shell 命令，不要要求用户手动 kill 进程。',
        'options 只能使用给定 actionId 与 command，且 command 必须与 actionId 对应。',
        'custom-user-command 只表示记录用户输入，不执行任意 shell。',
      ],
      allowedOptions: this.createDefaultOptions(),
      trigger: input.request.trigger,
      sessionId: input.request.sessionId,
      analysis: input.analysis,
      telemetry: {
        sampledAt: metrics.sampledAt,
        cpuUsagePercent: metrics.cpuUsagePercent,
        cpuCoreCount: metrics.cpuCoreCount,
        memoryUsagePercent: metrics.memoryUsagePercent,
        memoryUsedBytes: metrics.memoryUsedBytes,
        memoryTotalBytes: metrics.memoryTotalBytes,
        swapUsagePercent: metrics.swapUsagePercent,
        swapUsedBytes: metrics.swapUsedBytes,
        swapTotalBytes: metrics.swapTotalBytes,
        loadAverage: metrics.loadAverage,
        velarosProcess: input.telemetry.velarosProcess,
        topProcesses: metrics.topProcesses.slice(0, MaxTopProcesses).map((process) => ({
          pid: process.pid,
          name: process.name,
          cpuPercent: process.cpuPercent,
          memoryBytes: process.memoryBytes,
          status: process.status,
          command: process.command,
        })),
      },
    }

    return JSON.stringifyPretty(prompt)
  }

  private buildChatPrompt(input: SystemSafetyChatReplyGenerationInput): string {
    const metrics = input.alert.telemetry.metrics
    return JSON.stringifyPretty({
      language: 'zh-CN',
      task: '在 VelarOS 安全防护界面中回复用户。隐藏内部执行细节，只输出用户可见建议。',
      constraints: [
        '不要输出 shell 命令。',
        '不要声称已经执行终止或清理动作。',
        '如果需要真实动作，引导用户点击受控按钮。',
        '回复保持简短，优先给出可执行判断。',
      ],
      userMessage: input.message,
      history: input.history.slice(-8),
      alert: {
        id: input.alert.id,
        level: input.alert.level,
        report: input.alert.report,
        analysis: input.alert.analysis,
        telemetry: {
          cpuUsagePercent: metrics.cpuUsagePercent,
          memoryUsagePercent: metrics.memoryUsagePercent,
          swapUsagePercent: metrics.swapUsagePercent,
          loadAverage: metrics.loadAverage,
          velarosProcess: input.alert.telemetry.velarosProcess,
        },
      },
      availableButtons: input.alert.actions.map((action) => ({
        id: action.id,
        label: action.label,
        command: action.command,
        description: action.description,
      })),
    })
  }

  private normalizeModelReport(
    output: SystemSafetyReportModelOutput,
    input: SystemSafetyReportGenerationInput
  ): SystemSafetyReport {
    const sections = this.normalizeSections(output.sections, input.analysis.level)
    const options = this.normalizeOptions(output.options)
    const evidence = (output.evidence ?? [])
      .map((item) => item.trim())
      .filter((item) => !item.isBlank)
      .slice(0, MaxEvidenceItems)

    return {
      title: this.stringOrFallback(output.title, '安全 AI 诊断报告'),
      summary: this.stringOrFallback(output.summary, input.analysis.summary),
      severity: output.severity ?? input.analysis.level,
      generatedBy: 'model',
      sections,
      evidence: evidence.isEmpty ? input.analysis.reasons.slice(0, MaxEvidenceItems) : evidence,
      options: options.isEmpty ? this.createDefaultOptions() : options,
    }
  }

  private normalizeSections(
    sections: SystemSafetyReportModelOutput['sections'],
    level: SystemSafetyLevel
  ): SystemSafetyReportSection[] {
    const normalized = (sections ?? [])
      .map((section) => ({
        title: section.title?.trim() ?? '',
        body: section.body?.trim() ?? '',
        tone: section.tone ?? (level === 'critical' ? 'danger' : 'warning'),
      }))
      .filter((section) => !!section.title && !!section.body)
      .slice(0, MaxReportSections)

    if (!normalized.isEmpty) return normalized

    return [
      {
        title: '主要风险',
        body: '安全模型没有返回可用段落，VelarOS 将使用本地阈值结论继续防护。',
        tone: level === 'critical' ? 'danger' : 'warning',
      },
    ]
  }

  private normalizeOptions(
    options: SystemSafetyReportModelOutput['options']
  ): SystemSafetyReportOption[] {
    const expectedCommands: Record<SystemSafetyAlertActionId, SystemSafetyActionCommand> = {
      'stop-session': 'abort-session',
      'stop-session-background-tasks': 'terminate-background-tasks',
      'keep-running': 'continue-monitoring',
      'custom-user-command': 'custom-user-command',
    }

    return (options ?? [])
      .filter(
        (option): option is SystemSafetyReportOption =>
          !!option.actionId &&
          !!option.command &&
          expectedCommands[option.actionId] === option.command
      )
      .map((option) => ({
        actionId: option.actionId,
        label: this.stringOrFallback(option.label, option.actionId),
        description: this.stringOrFallback(option.description, '记录这项安全处置决策。'),
        command: option.command,
      }))
      .slice(0, 4)
  }

  private createDefaultOptions(): SystemSafetyReportOption[] {
    return [
      {
        actionId: 'stop-session',
        label: '终止本次 session',
        description: '立即停止当前模型执行，优先恢复电脑响应。',
        command: 'abort-session',
      },
      {
        actionId: 'stop-session-background-tasks',
        label: '停止后台任务',
        description: '终止当前 session 名下后台任务，降低持续资源占用。',
        command: 'terminate-background-tasks',
      },
      {
        actionId: 'keep-running',
        label: '继续观察',
        description: '记录用户确认，保持当前执行并继续观察系统压力。',
        command: 'continue-monitoring',
      },
    ]
  }

  private stringOrFallback(value: LooseOptional<string>, fallback: string): string {
    const trimmed = value?.trim()
    return trimmed && !trimmed.isBlank ? trimmed : fallback
  }
}

export { SystemSafetyReportGenerator }
