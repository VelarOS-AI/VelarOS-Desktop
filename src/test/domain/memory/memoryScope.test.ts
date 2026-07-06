/**
 * @test-meta
 * title: 记忆空间作用域
 * summary: 领域 · 记忆：验证空间实体 scopeId 派生与全局类型判定。
 * area: domain
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { MemoryKinds } from '@velaros/core/constants/storage'
import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import {
  buildProjectMemoryScope,
  buildSiteMemoryScope,
  isGlobalMemoryKind,
  resolveActiveMemoryScope,
} from '@velaros/core/memory/memoryScope'

test('resolveActiveMemoryScope maps each space to its entity scope', () => {
  assert.equal(
    resolveActiveMemoryScope({
      space: WorkspaceSpaceKind.Project,
      activeProjectRoot: '/repo/foo',
    }),
    'project:/repo/foo'
  )
  assert.equal(
    resolveActiveMemoryScope({
      space: WorkspaceSpaceKind.Browser,
      browserSiteUrl: 'https://example.com/some/path?q=1',
    }),
    'site:https://example.com'
  )
  assert.equal(resolveActiveMemoryScope({ space: WorkspaceSpaceKind.System }), 'system')
})

test('resolveActiveMemoryScope falls back to system when the entity key is missing', () => {
  assert.equal(resolveActiveMemoryScope({ space: WorkspaceSpaceKind.Project }), 'system')
  assert.equal(
    resolveActiveMemoryScope({ space: WorkspaceSpaceKind.Browser, browserSiteUrl: 'not-a-url' }),
    'system'
  )
})

test('resolveActiveMemoryScope infers space from runtime signals when undeclared', () => {
  assert.equal(
    resolveActiveMemoryScope({ browserModeActive: true, browserSiteUrl: 'https://a.test' }),
    'site:https://a.test'
  )
  assert.equal(resolveActiveMemoryScope({ activeProjectRoot: '/repo/bar' }), 'project:/repo/bar')
  assert.equal(resolveActiveMemoryScope({}), 'system')
})

test('scope builders normalize and fall back', () => {
  assert.equal(buildProjectMemoryScope('  /repo/foo '), 'project:/repo/foo')
  assert.equal(buildProjectMemoryScope(''), 'system')
  assert.equal(buildSiteMemoryScope('https://x.test'), 'site:https://x.test')
  assert.equal(buildSiteMemoryScope(undefined), 'system')
})

test('isGlobalMemoryKind marks only cross-space types', () => {
  assert.equal(isGlobalMemoryKind(MemoryKinds.PREFERENCE), true)
  assert.equal(isGlobalMemoryKind(MemoryKinds.FEEDBACK), true)
  assert.equal(isGlobalMemoryKind(MemoryKinds.REFERENCE), true)
  assert.equal(isGlobalMemoryKind(MemoryKinds.FACT), false)
  assert.equal(isGlobalMemoryKind(MemoryKinds.PROCEDURE), false)
})
