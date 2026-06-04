/**
 * @test-meta
 * title: 系统打开路径
 * summary: 主进程 · 服务：验证打开路径请求可以覆盖默认编辑器。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { SystemDefaultEditorLightId } from '../../../../shared/constants/defaultEditor'

test('SystemService.openPath forwards requested editor override inside session context', async () => {
  const originalLog = globalThis.Log
  ;(globalThis as any).Log = {
    tag: () => ({
      debug: () => undefined,
      error: () => undefined,
      info: () => undefined,
      warn: () => undefined,
    }),
  }
  const { SystemService } = await import('../../../../main/system/service/SystemService')
  const calls: Array<{ path: string; editor: string | undefined }> = []
  const contexts: string[] = []
  const service = new SystemService(
    {
      openPath: async (path: string, options?: { editor?: string }) => {
        calls.push({ path, editor: options?.editor })
        return {
          path,
          opened: true,
          editor: options?.editor,
        }
      },
    } as any,
    {
      runWithSessionContext: async (sessionId: string, action: () => Promise<unknown>) => {
        contexts.push(sessionId)
        return action()
      },
    } as any,
    {} as any,
    {} as any,
    {} as any
  )

  await service.openPath({
    sessionId: 'session-1',
    path: 'src/main/bootstrap/WindowManager.ts',
    editor: SystemDefaultEditorLightId,
  })

  assert.deepEqual(contexts, ['session-1'])
  assert.deepEqual(calls, [
    {
      path: 'src/main/bootstrap/WindowManager.ts',
      editor: SystemDefaultEditorLightId,
    },
  ])
  globalThis.Log = originalLog
})
