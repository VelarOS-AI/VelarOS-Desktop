/**
 * @test-meta
 * title: 智能体路径工具
 * summary: 主进程 · 工作区信号：验证智能体路径工具的核心行为与回归场景。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  normalizeWorkspaceRelativePath,
  shouldIgnoreRelativeWorkspacePath,
} from '../../../../../main/workspace/domain/signals'

test('normalizeWorkspaceRelativePath rejects traversal', () => {
  assert.equal(normalizeWorkspaceRelativePath('ok/path.ts'), 'ok/path.ts')
  assert.equal(normalizeWorkspaceRelativePath('../escape'), null)
  assert.equal(normalizeWorkspaceRelativePath(''), null)
})

test('shouldIgnoreRelativeWorkspacePath matches coarse deny rules', () => {
  assert.equal(shouldIgnoreRelativeWorkspacePath('node_modules/x'), true)
  assert.equal(shouldIgnoreRelativeWorkspacePath('src/a.ts'), false)
})
