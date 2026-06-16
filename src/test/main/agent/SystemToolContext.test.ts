/**
 * @test-meta
 * title: System tool context workspace roots
 * summary: 主进程 · Agent：验证系统工具上下文在 root 变更后同步项目工具模式。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { SystemToolContext } from '../../../main/agent/context/SystemTools'

test('SystemToolContext restores project tool mode after adding a workspace root', () => {
  const restoredReasons: string[] = []
  const system = new SystemToolContext().buildSystem({
    abortSignal: new AbortController().signal,
    sessionId: 'session-1',
    systemDomainService: {
      addWorkspaceRoot: () => [],
    } as any,
    codingSession: {
      enterProjectWorkspaceToolMode: (reason: string) => {
        restoredReasons.push(reason)
        return { enabledCategories: [], disabledCategories: [] }
      },
    } as any,
  })

  system.addWorkspaceRoot('/repo/project')

  assert.deepEqual(restoredReasons, ['已加入项目工作区，自动恢复项目工具模式'])
})
