/**
 * @test-meta
 * title: 工具结果副作用
 * summary: 主进程 · 智能体：验证工具结果元数据只依据当前工具协议推导副作用。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { WorkspaceKernelToolNames } from '@velaros/core/constants/workspaceToolNames'
import {
  isWorkspaceFileMutationTool,
  resolveToolResultMeta,
} from '@velaros/agent-runtime'

test('tool result effects treat current workspace kernel mutation tools as file changes', () => {
  assert.equal(isWorkspaceFileMutationTool(WorkspaceKernelToolNames.applyEdit), true)

  const meta = resolveToolResultMeta(WorkspaceKernelToolNames.applyEdit, {
    changed: true,
    changedFiles: ['src/main/example.ts'],
  })

  assert.equal(meta.effects.workspaceRefresh, true)
  assert.equal(meta.effects.fileChanged, true)
})

test('tool result effects ignore retired workspace file mutation tool names', () => {
  assert.equal(isWorkspaceFileMutationTool('write_file'), false)

  const meta = resolveToolResultMeta('write_file', {
    changed: true,
    changedFiles: ['src/main/example.ts'],
  })

  assert.deepEqual(meta.effects, {})
})
