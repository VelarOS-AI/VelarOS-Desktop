/**
 * @test-meta
 * title: 系统服务 Hooks 事件
 * summary: 主进程 · 服务：验证删除 session 会发布 Velar Hooks 生命周期事件。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { VelarHookRuntime } from '../../../../main/hooks/VelarHookRuntime'

test('SystemService.deleteSession publishes a Velar hook deleted event after the domain delete succeeds', async () => {
  const originalLog = globalThis.Log
  ;(globalThis as any).Log = {
    tag: () => ({
      debug: () => undefined,
      error: () => undefined,
      info: () => undefined,
      warn: () => undefined,
    }),
  }
  try {
    const { SystemService } = await import('../../../../main/system/service/SystemService')
    const hookRuntime = new VelarHookRuntime({ now: () => 700 })
    const deleted: string[] = []
    const service = new SystemService(
      {
        deleteSession: async (sessionId: string) => {
          deleted.push(sessionId)
        },
      } as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      undefined,
      hookRuntime
    )

    await service.deleteSession('session-delete-hooks')

    assert.deepEqual(deleted, ['session-delete-hooks'])
    assert.deepEqual(
      hookRuntime.listEvents().events.map((event) => [event.kind, event.sessionId]),
      [['session.deleted', 'session-delete-hooks']]
    )
  } finally {
    globalThis.Log = originalLog
  }
})
