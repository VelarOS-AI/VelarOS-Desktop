import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  BrowserSpaceExcludedResidentToolNames,
  BrowserSpaceResidentToolNames,
  ProjectSpaceResidentToolNames,
} from '@velaros/core/constants/residentTools'
import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import type { ToolCategoryId, ToolDescriptor } from '@velaros/core/types'

import { CapabilityRunPlanner } from '../../../../packages/agent-runtime/src/agent/control-plane/CapabilityRunPlanner'
import {
  isKernelWriteLikeTool,
  KernelToolLoopGuard,
} from '../../../../packages/agent-runtime/src/kernel/tool-loop-guard'
import { decideToolCategoryAccess } from '../../../../packages/agent-runtime/src/tools/access-policy'

function descriptor(name: string, categoryId: ToolCategoryId): ToolDescriptor {
  return {
    name,
    description: name,
    permissions: [],
    categoryId,
    systemEnabled: true,
  }
}

function category(categoryId: ToolCategoryId, toolNames: readonly string[]) {
  return {
    category: { id: categoryId },
    tools: toolNames.map((toolName) => descriptor(toolName, categoryId)),
  }
}

function planWorkspace(input: {
  categories: Array<ReturnType<typeof category>>
  enabledCategoryIds: readonly ToolCategoryId[]
  hasWorkspaceRoot: boolean
}) {
  const planner = new CapabilityRunPlanner()
  const toolNames = input.categories.flatMap((entry) => entry.tools.map((tool) => tool.name))
  return planner.plan({
    messages: [],
    runProfile: 'compact',
    roleAllowedTools: toolNames,
    currentVisibleToolNames: toolNames,
    enabledToolCategoryIds: input.enabledCategoryIds,
    budgetOverrideToolCategoryIds: [],
    budgetOverrideToolNames: [],
    visibleEnabledToolCategories: input.categories,
    runtimeToolCategories: input.categories,
    allowedToolCategoryIds: input.enabledCategoryIds,
    hasWorkspaceRoot: input.hasWorkspaceRoot,
    turn: 1,
    toolSchemaCharBudget: 200_000,
  })
}

void describe('workspace tool-space safety', () => {
  void test('keeps browser bootstrap tools resident and removes project setup leakage', () => {
    const categories = [
      category('general', ['tool_map', ...BrowserSpaceExcludedResidentToolNames]),
      category('browser', BrowserSpaceResidentToolNames),
    ]
    const plan = planWorkspace({
      categories,
      enabledCategoryIds: ['general', 'browser'],
      hasWorkspaceRoot: false,
    })

    for (const toolName of BrowserSpaceResidentToolNames) {
      assert.equal(plan.baseAllowedToolNames.includes(toolName), true)
      assert.equal(plan.residentToolNames.includes(toolName), true)
    }
    for (const toolName of BrowserSpaceExcludedResidentToolNames) {
      assert.equal(plan.baseAllowedToolNames.includes(toolName), false)
      assert.equal(plan.residentToolNames.includes(toolName), false)
    }
  })

  void test('keeps the complete project core toolset resident even in compact mode', () => {
    const categories = [
      category('general', ['tool_map']),
      category('workspace-inspect', ['ws_read', 'ws_search', 'ws_list_files', 'ws_file_stat']),
      category('workspace-edit', ['ws_edit']),
      category('workspace-execute', ['ws_run_command']),
      category('code-intelligence', ['code_graph']),
    ]
    const plan = planWorkspace({
      categories,
      enabledCategoryIds: [
        'general',
        'workspace-inspect',
        'workspace-edit',
        'workspace-execute',
        'code-intelligence',
      ],
      hasWorkspaceRoot: true,
    })

    for (const toolName of ProjectSpaceResidentToolNames) {
      assert.equal(plan.baseAllowedToolNames.includes(toolName), true)
      assert.equal(plan.residentToolNames.includes(toolName), true)
    }
  })

  void test('uses declared workspace identity before transient runtime inference', () => {
    const baseState = {
      roleId: 'solo-agent' as const,
      browserModeActive: false,
      hasWorkspaceRoot: false,
    }

    assert.deepEqual(
      decideToolCategoryAccess('browser', {
        ...baseState,
        activeWorkspaceSpace: WorkspaceSpaceKind.Browser,
      }),
      { allowed: true, reason: null }
    )
    assert.deepEqual(
      decideToolCategoryAccess('workspace-inspect', {
        ...baseState,
        activeWorkspaceSpace: WorkspaceSpaceKind.Browser,
      }),
      { allowed: false, reason: 'browser-mode-isolation' }
    )
    assert.deepEqual(decideToolCategoryAccess('system-control', baseState), {
      allowed: true,
      reason: null,
    })
    assert.deepEqual(decideToolCategoryAccess('browser', baseState), {
      allowed: false,
      reason: 'workspace-space-isolation',
    })
    assert.deepEqual(
      decideToolCategoryAccess('workspace-inspect', {
        ...baseState,
        hasWorkspaceRoot: true,
        activeWorkspaceSpace: WorkspaceSpaceKind.Project,
      }),
      { allowed: true, reason: null }
    )
  })
})

void describe('model tool retry guards', () => {
  void test('blocks a third identical successful write-like call', () => {
    const guard = new KernelToolLoopGuard()
    const input = {
      toolName: 'ws_edit',
      args: { path: 'a.ts', change: 'same' },
      writeLike: true,
    }

    assert.equal(guard.checkRepeatedWriteLikeSuccess(input), null)
    guard.recordSuccess(input)
    assert.equal(guard.checkRepeatedWriteLikeSuccess(input), null)
    guard.recordSuccess({ ...input, args: { change: 'same', path: 'a.ts' } })
    assert.match(guard.checkRepeatedWriteLikeSuccess(input) ?? '', /already succeeded 2 times/)
  })

  void test('blocks the third identical failure batch and resets after progress', () => {
    const guard = new KernelToolLoopGuard()
    const failure = [{ toolName: 'browser_act', error: 'site is not active' }]

    assert.equal(guard.recordFailureBatch(failure), null)
    assert.equal(guard.recordFailureBatch(failure), null)
    assert.match(guard.recordFailureBatch(failure) ?? '', /failed 3 times in a row/)

    assert.equal(guard.recordFailureBatch([]), null)
    assert.equal(guard.recordFailureBatch(failure), null)
  })

  void test('classifies mutating shell commands but leaves inspection commands retryable', () => {
    assert.equal(
      isKernelWriteLikeTool({ toolName: 'ws_run_command', args: { command: 'rm -f a.txt' } }),
      true
    )
    assert.equal(
      isKernelWriteLikeTool({ toolName: 'ws_run_command', args: { command: 'git status' } }),
      false
    )
  })
})
