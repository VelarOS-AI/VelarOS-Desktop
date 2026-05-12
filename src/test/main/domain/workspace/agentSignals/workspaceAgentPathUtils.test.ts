import assert from 'node:assert/strict'
import { test } from 'bun:test'
import {
  normalizeWorkspaceRelativePath,
  shouldIgnoreRelativeWorkspacePath,
} from '../../../../../main/domain/workspace/agentSignals'

test('normalizeWorkspaceRelativePath rejects traversal', () => {
  assert.equal(normalizeWorkspaceRelativePath('ok/path.ts'), 'ok/path.ts')
  assert.equal(normalizeWorkspaceRelativePath('../escape'), null)
  assert.equal(normalizeWorkspaceRelativePath(''), null)
})

test('shouldIgnoreRelativeWorkspacePath matches coarse deny rules', () => {
  assert.equal(shouldIgnoreRelativeWorkspacePath('node_modules/x'), true)
  assert.equal(shouldIgnoreRelativeWorkspacePath('src/a.ts'), false)
})
