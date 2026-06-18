/**
 * @test-meta
 * title: 自然语言调度规则生成
 * summary: 主进程 · scheduler：验证 NL→RRULE 生成的回环校验、unknown 兜底与失败降级。
 * area: main
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { ScheduleRuleGenerator } from '../../../main/scheduler/ScheduleRuleGenerator'

type GenResult = { status: 'ok' | 'unknown'; rrule?: Nullable<string>; description?: string }

function createGenerator(modelOutput: GenResult | Error): ScheduleRuleGenerator {
  const configService = {
    get chatConfig() {
      return { provider: 'openai', model: 'gpt-4o-mini', apiKey: '', baseURL: '' }
    },
    get systemConfig() {
      return { providerRuntimeConfigs: [], openRouter: { useFreeModelsForDebug: false, allowedModels: [] } }
    },
  } as unknown as ConstructorParameters<typeof ScheduleRuleGenerator>[0]

  const modelResolver = {
    resolve: async () => ({
      provider: () => ({}) as never,
      providerId: 'openai',
      model: 'mock',
      resolutionSource: 'chat-config',
      resolutionTrace: [],
    }),
  } as never

  const modelRequestService = {
    generateScheduleRule: async () => {
      if (modelOutput instanceof Error) throw modelOutput
      return modelOutput
    },
  } as never

  return new ScheduleRuleGenerator(configService, { modelResolver, modelRequestService })
}

test('generate returns ok with normalized rrule for a valid recurrence', async () => {
  const gen = createGenerator({
    status: 'ok',
    rrule: 'RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=9;BYMINUTE=0',
    description: '每个工作日 09:00',
  })
  const result = await gen.generate({ input: '每个工作日早上九点', timezone: 'Asia/Shanghai' })
  assert.equal(result.status, 'ok')
  assert.equal(result.rrule, 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=9;BYMINUTE=0')
  assert.equal(result.description, '每个工作日 09:00')
})

test('generate degrades to unknown when the model returns unknown', async () => {
  const gen = createGenerator({ status: 'unknown', rrule: null, description: '这不是时间描述' })
  const result = await gen.generate({ input: '帮我写首诗' })
  assert.equal(result.status, 'unknown')
  assert.equal(result.rrule, null)
})

test('generate degrades to unknown when the rrule fails round-trip validation', async () => {
  const gen = createGenerator({ status: 'ok', rrule: 'TOTALLY NOT A RULE', description: 'x' })
  const result = await gen.generate({ input: '每天', timezone: 'Asia/Shanghai' })
  assert.equal(result.status, 'unknown')
  assert.equal(result.rrule, null)
})

test('generate degrades to unknown when the model call throws', async () => {
  const gen = createGenerator(new Error('model down'))
  const result = await gen.generate({ input: '每周一' })
  assert.equal(result.status, 'unknown')
  assert.match(result.description, /失败/)
})

test('generate rejects blank input', async () => {
  const gen = createGenerator({ status: 'ok', rrule: 'FREQ=DAILY', description: 'd' })
  await assert.rejects(() => gen.generate({ input: '   ' }), /描述触发时间/)
})
