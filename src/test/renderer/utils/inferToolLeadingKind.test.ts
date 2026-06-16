/**
 * @test-meta
 * title: 工具前缀类型
 * summary: 渲染层 · 工具函数：验证工具前缀类型的核心行为与回归场景。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { inferToolLeadingKind } from '../../../renderer/src/utils/tool/inferToolLeadingKind'

test('inferToolLeadingKind maps exact tool names before broad prefixes', () => {
  assert.equal(inferToolLeadingKind(' search_memories '), 'memory')
  assert.equal(inferToolLeadingKind('search_knowledge'), 'search')
  assert.equal(inferToolLeadingKind('analyze_symbol_impact'), 'search')
  assert.equal(inferToolLeadingKind('ws_validate'), 'edit-validate')
})

test('inferToolLeadingKind maps prefix families after exact helpers', () => {
  assert.equal(inferToolLeadingKind('browser_click'), 'browser')
  assert.equal(inferToolLeadingKind('git_status'), 'git')
  assert.equal(inferToolLeadingKind('create_presentation_deck'), 'office-doc')
  assert.equal(inferToolLeadingKind('get_system_logs'), 'system-tools')
  assert.equal(inferToolLeadingKind('Web_Read'), 'browse-remote')
})

test('inferToolLeadingKind maps tool space kernel tools to distinct render kinds', () => {
  assert.equal(inferToolLeadingKind('tool_map'), 'tool-map')
  assert.equal(inferToolLeadingKind('tool_replace'), 'tool-replace')
  assert.equal(inferToolLeadingKind('tool_read'), 'tool-read')
})

test('inferToolLeadingKind maps session control tools to semantic render kinds', () => {
  assert.equal(inferToolLeadingKind('switch_run_profile'), 'run-profile')
  assert.equal(inferToolLeadingKind('list_active_directives'), 'active-directive')
  assert.equal(inferToolLeadingKind('upsert_active_directive'), 'active-directive')
  assert.equal(inferToolLeadingKind('archive_active_directive'), 'archive')
  assert.equal(inferToolLeadingKind('archive_memory'), 'archive')
})
