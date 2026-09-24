import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { synchronizeActiveCapabilityToolMode } from '../../../../../src/mods/browser/main/context/CapabilityToolMode'
import type { ToolCategoryId } from '@velaros-ai/agent/protocol'

function createSession(scope: string, initialCategories: ToolCategoryId[]) {
  const enabled = new Set(initialCategories)
  return {
    enabled,
    getActiveCapabilityScope: () => scope,
    getEnabledToolCategories: () => [...enabled],
    enableToolCategories: (categories: ToolCategoryId[]) => {
      const added = categories.filter((category) => !enabled.has(category))
      categories.forEach((category) => enabled.add(category))
      return added
    },
    disableToolCategories: (categories: ToolCategoryId[]) => {
      const removed = categories.filter((category) => enabled.delete(category))
      return removed
    },
  }
}

void describe('Desktop capability tool mode adapter', () => {
  void test('interprets an opaque browser scope without Kernel Browser semantics', () => {
    const session = createSession('browser', [
      'agent-control',
      'memory',
      'project-files',
      'project-changes',
      'system',
    ])

    const result = synchronizeActiveCapabilityToolMode(session, {
      hasProjectWorkspace: true,
      reason: 'test',
    })

    assert.equal(result.scope, 'browser')
    // 分类拆分(2026-08-05)后 browser 是虚拟 bundle,启用时展开为七个职责页。
    const browserPages = [
      'browser-core',
      'browser-session',
      'browser-observe',
      'browser-network',
      'browser-events',
      'browser-files',
      'browser-advanced',
    ]
    assert.deepEqual(session.enabled, new Set(['agent-control', 'memory', ...browserPages]))
    assert.deepEqual(result.enabledCategories, browserPages)
    assert.deepEqual(result.disabledCategories, [
      'project-files',
      'project-changes',
      'system',
    ])
  })

  void test('does not enable project categories until a project root is injected', () => {
    const session = createSession('project', ['agent-control', 'system'])

    synchronizeActiveCapabilityToolMode(session, {
      hasProjectWorkspace: false,
      reason: 'test',
    })

    assert.deepEqual(session.enabled, new Set(['agent-control']))
  })
})
