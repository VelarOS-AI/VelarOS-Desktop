/**
 * @test-meta
 * title: System tool context workspace roots
 * summary: 主进程 · Agent：验证 workspace_add_root 只添加 root，不自动激活/切换工具模式。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { SystemToolContext } from '../../../main/agent/context/SystemTools'

test('SystemToolContext addWorkspaceRoot only adds the root without activating or switching tool mode', () => {
  const restoredReasons: string[] = []
  const addCalls: Array<{ path: string; options: unknown }> = []
  const system = new SystemToolContext().buildSystem({
    abortSignal: new AbortController().signal,
    sessionId: 'session-1',
    systemDomainService: {
      addWorkspaceRoot: (_sessionId: string, path: string, options: unknown) => {
        addCalls.push({ path, options })
        return []
      },
    } as any,
    codingSession: {
      enterProjectWorkspaceToolMode: (reason: string) => {
        restoredReasons.push(reason)
        return { enabledCategories: [], disabledCategories: [] }
      },
    } as any,
  })

  system.addWorkspaceRoot('/repo/project')

  // 只添加、不激活：activate:false，且不触发项目工具模式切换。
  assert.deepEqual(addCalls, [{ path: '/repo/project', options: { activate: false } }])
  assert.deepEqual(restoredReasons, [])
})
