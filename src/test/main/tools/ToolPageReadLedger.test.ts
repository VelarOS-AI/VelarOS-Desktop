/**
 * @test-meta
 * title: tool_map 重复深读账本
 * summary: 主进程 · 工具：op:read 深读记账,同会话第二次起拦下重复读并按 availability 指名下一步。
 * area: main
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  buildRepeatedReadDirective,
  recordToolPageDeepRead,
} from '../../../main/tools/collections/builtin/ToolPageReadLedger'

function uniqueSession(): string {
  return `sess-${Math.random().toString(36).slice(2)}`
}

test('recordToolPageDeepRead: 首次深读返回 0(放行),第二次起返回历史次数(拦截)', () => {
  const sessionId = uniqueSession()
  // 复现 smoke-emu-1:同一会话反复深读 tool:browser_act 的 full。
  assert.equal(recordToolPageDeepRead(sessionId, 'tool:browser_act', 'full'), 0)
  assert.equal(recordToolPageDeepRead(sessionId, 'tool:browser_act', 'full'), 1)
  assert.equal(recordToolPageDeepRead(sessionId, 'tool:browser_act', 'full'), 2)
})

test('recordToolPageDeepRead: 不同工具页各自计数,互不影响', () => {
  const sessionId = uniqueSession()
  assert.equal(recordToolPageDeepRead(sessionId, 'tool:browser_act', 'full'), 0)
  assert.equal(recordToolPageDeepRead(sessionId, 'tool:browser_evaluate_script', 'full'), 0)
  assert.equal(recordToolPageDeepRead(sessionId, 'tool:browser_act', 'full'), 1)
  assert.equal(recordToolPageDeepRead(sessionId, 'tool:browser_evaluate_script', 'full'), 1)
})

test('recordToolPageDeepRead: 同页的 schema_preview 与 full 分别记账,不互相拦截', () => {
  const sessionId = uniqueSession()
  // 先预览:preview 首读放行。
  assert.equal(recordToolPageDeepRead(sessionId, 'tool:browser_act', 'schema_preview'), 0)
  // 再看全:full 是独立级别、仍是首读放行(合理升级,不被 preview 拦)。
  assert.equal(recordToolPageDeepRead(sessionId, 'tool:browser_act', 'full'), 0)
  // 各自的重复才拦。
  assert.equal(recordToolPageDeepRead(sessionId, 'tool:browser_act', 'schema_preview'), 1)
  assert.equal(recordToolPageDeepRead(sessionId, 'tool:browser_act', 'full'), 1)
})

test('recordToolPageDeepRead: 会话之间隔离,一个会话的历史不影响另一个', () => {
  const a = uniqueSession()
  const b = uniqueSession()
  assert.equal(recordToolPageDeepRead(a, 'tool:browser_act', 'full'), 0)
  assert.equal(recordToolPageDeepRead(a, 'tool:browser_act', 'full'), 1)
  // b 是全新会话,同一工具页仍应是首次。
  assert.equal(recordToolPageDeepRead(b, 'tool:browser_act', 'full'), 0)
})

test('buildRepeatedReadDirective: loadable 指向 tool_replace pageIn、点名 id 与工具', () => {
  const directive = buildRepeatedReadDirective('loadable', 'tool:browser_act', 'browser_act', 1)
  assert.equal(directive.action, 'page_in')
  assert.equal(directive.priorReads, 1)
  assert.match(directive.directive, /tool_replace/)
  assert.match(directive.directive, /tool:browser_act/)
  assert.match(directive.directive, /browser_act/)
  // 明确告诉模型 page-in 不需要再读 schema,拆掉重复读的借口。
  assert.match(directive.directive, /不需要再读 schema/)
})

test('buildRepeatedReadDirective: visible 指向直接调用,不再让其 read', () => {
  const directive = buildRepeatedReadDirective('visible', 'tool:browser_act', 'browser_act', 2)
  assert.equal(directive.action, 'call_directly')
  assert.equal(directive.priorReads, 2)
  assert.match(directive.directive, /直接调用/)
  assert.match(directive.directive, /不要再 read/)
})

test('buildRepeatedReadDirective: 其它状态(如 requires_user_action)指向处理前置依赖', () => {
  const directive = buildRepeatedReadDirective('requires_user_action', 'tool:ws_read', 'ws_read', 1)
  assert.equal(directive.action, 'resolve_dependencies')
  assert.match(directive.directive, /activation\.dependencies/)
})
