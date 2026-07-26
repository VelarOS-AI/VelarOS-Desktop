import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { synchronizeActiveCapabilityToolMode } from '../../../../../apps/desktop/src/main/agent/CapabilityToolMode'
import type { ToolCategoryId } from '@velaros-ai/core/types'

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
      'general',
      'memory',
      'workspace-inspect',
      'workspace-edit',
      'system-control',
    ])

    const result = synchronizeActiveCapabilityToolMode(session, {
      hasProjectWorkspace: true,
      reason: 'test',
    })

    assert.equal(result.scope, 'browser')
    assert.deepEqual(session.enabled, new Set(['general', 'memory', 'browser']))
    assert.deepEqual(result.enabledCategories, ['browser'])
    assert.deepEqual(result.disabledCategories, [
      'workspace-inspect',
      'workspace-edit',
      'system-control',
    ])
  })

  void test('does not enable project categories until a project root is injected', () => {
    const session = createSession('project', ['general', 'system-control'])

    synchronizeActiveCapabilityToolMode(session, {
      hasProjectWorkspace: false,
      reason: 'test',
    })

    assert.deepEqual(session.enabled, new Set(['general']))
  })
})
