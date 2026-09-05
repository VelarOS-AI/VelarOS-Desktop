import { isBlank, isPresent, Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { type AgentModelResolver, ModelRequestClient } from '@velaros-ai/model'
import { z } from 'zod'

import type { GeneratedScheduleRule } from '@velaros/ipc'
import { type GenerateScheduleRuleInput } from '@velaros/ipc'

import type { ConfigService } from '../../../../main/config/Service'

import { computeNextRunAt, normalizeRRuleBody } from './ScheduleComputation'

const log = Log.tag('ScheduleRuleGenerator')
const GenerateMaxRetries = 0

const GeneratedRuleSchema = z.object({
  status: z.enum(['ok', 'unknown']),
  rrule: z.string().nullable().optional(),
  description: z.string().optional(),
})

interface ScheduleRuleGeneratorDeps {
  modelResolver: AgentModelResolver
  modelRequestService?: ModelRequestClient
}

/** 解析宿主时区。 */
function hostTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  } catch {
    // arch-guard:silent-catch-ok 时区探测失败退回 UTC，是显式缺省
    return 'UTC'
  }
}

/**
 * 自然语言 → RRULE 生成器。
 *
 * 让模型产出 RRULE + 人类可读描述，并对结果做
 * **回环验证**——归一化 RRULE 后用真实调度计算确认能算出下一次触发，算不出就降级为 unknown，
 * 避免把无效规则交给用户。非时间类输入由模型返回 unknown 兜底。
 */
export class ScheduleRuleGenerator {
  private readonly modelResolver: AgentModelResolver
  private readonly modelRequestService: ModelRequestClient

  constructor(
    private readonly configService: ConfigService,
    deps: ScheduleRuleGeneratorDeps
  ) {
    this.modelResolver = deps.modelResolver
    this.modelRequestService = deps.modelRequestService ?? new ModelRequestClient()
  }

  public async generate(input: GenerateScheduleRuleInput): Promise<GeneratedScheduleRule> {
    const text = input.input.trim()
    if (isBlank(text)) {
      throw new AppError('VALIDATION', '请先描述触发时间或周期。')
    }
    const timezone = input.timezone?.trim() || hostTimezone()
    const startAt = isPresent(input.startAt) ? input.startAt : Date.now()

    try {
      const runtime = await this.modelResolver.resolve(
        this.configService.chatConfig,
        this.configService.systemConfig
      )
      const result = await this.modelRequestService.generateObject<{
        status: 'ok' | 'unknown'
        rrule?: Nullable<string>
        description?: string
      }>({
        endpoint: 'scheduler.rule-generate',
        system: [
          "You convert a user's natural-language schedule request into one RFC 5545 RRULE body.",
          'Return one RRULE body only (no "RRULE:" prefix, no DTSTART/RDATE/EXDATE/timezone — the app stores start time and timezone separately).',
          'Prefer constructs supported by rrule.js: FREQ, INTERVAL, BYDAY, BYMONTHDAY, BYHOUR, BYMINUTE, BYSECOND, COUNT.',
          '- "every N minutes" -> FREQ=MINUTELY;INTERVAL=N; "every N hours" -> FREQ=HOURLY;INTERVAL=N.',
          '- "every Wednesday" -> FREQ=WEEKLY;BYDAY=WE; "every weekday at 9am" -> FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=9;BYMINUTE=0.',
          '- "1st of each month at 10:00" -> FREQ=MONTHLY;BYMONTHDAY=1;BYHOUR=10;BYMINUTE=0.',
          '- Use BYHOUR/BYMINUTE only when the user states an explicit time. Do not use COUNT/UNTIL unless the user asks for a finite/ending schedule.',
          'If the input is NOT about a schedule, recurrence, time, date, or cadence, return status "unknown", rrule null, and a short description saying so.',
          'Otherwise return status "ok". The description must be a concise natural-language interpretation of the rule, in the same language as the user input.',
          'Return structured JSON only.',
        ].join('\n'),
        model: runtime.provider(runtime.model, runtime.modelRequestOptions),
        modelRequestOptions: runtime.modelRequestOptions,
        messages: [{ role: 'user', content: this.buildPrompt(text, timezone, startAt) }],
        schema: GeneratedRuleSchema,
        schemaName: 'generated_schedule_rule',
        schemaDescription:
          'An RFC 5545 RRULE body derived from a natural-language schedule request.',
        maxRetries: GenerateMaxRetries,
        mapOutput: (output) =>
          output as { status: 'ok' | 'unknown'; rrule?: Nullable<string>; description?: string },
      })

      if (result.status !== 'ok' || !result.rrule)
        return {
          status: 'unknown',
          rrule: null,
          description: result.description?.trim() || '这不是一个可识别的时间/周期描述。',
        }

      // 回环验证：归一化 + 真实算一次 next-run，确认规则可用。
      const rrule = normalizeRRuleBody(result.rrule)
      const nextRunAt = computeNextRunAt(
        { kind: 'rrule', rrule, timezone, startAt, endAt: null },
        startAt
      )
      if (!isPresent(nextRunAt))
        return {
          status: 'unknown',
          rrule: null,
          description: '生成的规则无法算出下一次触发，请换种说法再试。',
        }

      return {
        status: 'ok',
        rrule,
        description: result.description?.trim() || rrule,
      }
    } catch (error) {
      log.warn('自然语言生成调度规则失败', { error: AppError.getMessage(error) })
      return {
        status: 'unknown',
        rrule: null,
        description: `规则生成失败：${AppError.getMessage(error)}`,
      }
    }
  }

  private buildPrompt(text: string, timezone: string, startAt: number): string {
    const wallClock = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(new Date(startAt))
    return [
      'Schedule request:',
      text,
      '',
      'Context:',
      `- Timezone: ${timezone}`,
      `- Start wall-clock time: ${wallClock}`,
    ].join('\n')
  }
}
