/**
 * @test-meta
 * title: 代码智能服务诊断
 * summary: 主进程 · 代码智能：验证可降级查询在回退为空结果时保留告警信号。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

test('CodeIntelligenceService warns when symbol lookup falls back to an empty result', async () => {
  const warnings: Array<{ message: string; data: unknown }> = []
  Reflect.set(globalThis, 'Log', {
    tag: () => ({
      debug: () => undefined,
      info: () => undefined,
      warn: (message: string, data: unknown) => warnings.push({ message, data }),
      error: () => undefined,
    }),
  })

  const { CodeIntelligenceService } = await import('../../../main/codeIntelligence/Service')
  const service = new CodeIntelligenceService(
    () =>
      ({
        listSymbols: async () => {
          throw new Error('symbol backend failed')
        },
      }) as any
  )

  const result = await service.listSymbols({
    projectRoot: '/repo',
    path: 'src/App.ts',
  })

  assert.deepEqual(result, [])
  assert.equal(warnings.length, 1)
  assert.equal(warnings[0]?.message, 'listSymbols fallback to empty result')
})
