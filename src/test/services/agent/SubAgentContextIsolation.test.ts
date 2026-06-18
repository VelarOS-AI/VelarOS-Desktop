/**
 * @test-meta
 * title: 子 Agent 上下文隔离
 * summary: 验证 CodingSessionTracker.forkForSubAgent 隔离易变运行态，仅快照继承配置/审批。
 * area: services
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { CodingSessionTracker } from '@velaros/agent-runtime'

function makeTracker(): CodingSessionTracker {
  return new CodingSessionTracker(
    ['workspace-edit', 'workspace-inspect'],
    [],
    [],
    [],
    {
      toolCategoryToolNames: {
        'workspace-edit': ['apply_edit'],
        'workspace-inspect': ['read_file'],
      },
    }
  )
}

const editResult = { changedFiles: ['src/a.ts'] }

test('forkForSubAgent starts the sub-agent from clean volatile edit state', () => {
  const parent = makeTracker()
  parent.recordToolResult('apply_edit', editResult)
  assert.equal(parent.getSnapshot().hasWorkspaceEdits, true)
  assert.deepEqual(parent.getSnapshot().modifiedPaths, ['src/a.ts'])

  const child = parent.forkForSubAgent()
  assert.equal(child.getSnapshot().hasWorkspaceEdits, false)
  assert.deepEqual(child.getSnapshot().modifiedPaths, [])
})

test('forkForSubAgent does not let sub-agent edits leak back to the parent', () => {
  const parent = makeTracker()
  const child = parent.forkForSubAgent()

  child.recordToolResult('apply_edit', { changedFiles: ['src/child.ts'] })
  assert.equal(child.getSnapshot().hasWorkspaceEdits, true)
  // 子的编辑不污染父的编辑批次状态。
  assert.equal(parent.getSnapshot().hasWorkspaceEdits, false)
  assert.deepEqual(parent.getSnapshot().modifiedPaths, [])
})

test('forkForSubAgent inherits approval snapshot but isolates later approvals both ways', () => {
  const parent = makeTracker()
  parent.grantSessionToolCategoryApproval('workspace-edit')

  const child = parent.forkForSubAgent()
  assert.ok(child.getSessionApprovedToolCategories().includes('workspace-edit'))

  // fork 之后父新增的审批不应出现在子里。
  parent.grantSessionToolCategoryApproval('workspace-inspect')
  assert.ok(!child.getSessionApprovedToolCategories().includes('workspace-inspect'))

  // 子的审批也不回灌父。
  child.grantSessionToolCategoryApproval('workspace-inspect')
  assert.ok(parent.hasSessionToolCategoryApproval('workspace-inspect'))
  const parentApproved = parent.getSessionApprovedToolCategories().sort()
  assert.deepEqual(parentApproved, ['workspace-edit', 'workspace-inspect'])
})

test('forkForSubAgent inherits parent denied tool categories', () => {
  const parent = new CodingSessionTracker(
    ['general'],
    [],
    [],
    [],
    {
      deniedToolCategories: ['memory'],
      toolCategoryToolNames: {
        general: ['tool_map'],
        memory: ['save_memory'],
      },
    }
  )

  assert.equal(parent.isToolCategoryAllowed('memory'), false)

  const child = parent.forkForSubAgent()
  assert.equal(child.isToolCategoryAllowed('memory'), false)
  assert.deepEqual(child.enableToolCategories(['memory'], 'child request'), ['general'])
  assert.equal(child.hasToolCategoryAccess('memory'), false)
})

test('concurrent forks keep independent edit batches', () => {
  const parent = makeTracker()
  const a = parent.forkForSubAgent()
  const b = parent.forkForSubAgent()

  a.recordToolResult('apply_edit', { changedFiles: ['src/a.ts'] })
  assert.equal(a.getSnapshot().hasWorkspaceEdits, true)
  // 兄弟子 Agent 互不串味。
  assert.equal(b.getSnapshot().hasWorkspaceEdits, false)
  assert.deepEqual(b.getSnapshot().modifiedPaths, [])
})
