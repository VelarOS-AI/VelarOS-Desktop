/**
 * @test-meta
 * title: 侧边栏新建会话类型
 * summary: 渲染层 · 侧边栏：验证默认创建普通会话，显式选择时允许创建开发会话。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

import { test } from 'bun:test'

import { resolveSidebarNewSessionKind } from '../../../renderer/src/utils/app/sidebarNewSession.utils'

const SidebarSessionHeaderSource = readFileSync(
  'src/renderer/src/components/shell/sidebar/SidebarSessionHeader.tsx',
  'utf8'
)

test('sidebar new session respects explicit dev choice', () => {
  assert.equal(
    resolveSidebarNewSessionKind({
      requestedKind: 'dev',
    }),
    'dev'
  )
})

test('sidebar new session respects explicit chat choice', () => {
  assert.equal(
    resolveSidebarNewSessionKind({
      requestedKind: 'chat',
    }),
    'chat'
  )
})

test('sidebar new session defaults to chat when no kind is requested', () => {
  assert.equal(
    resolveSidebarNewSessionKind({
      requestedKind: null,
    }),
    'chat'
  )
})

test('sidebar session header keeps one context-aware new session action', () => {
  assert.doesNotMatch(SidebarSessionHeaderSource, /sidebar\.newDevSession/)
  assert.doesNotMatch(SidebarSessionHeaderSource, /TerminalWindowIcon/)
  assert.match(SidebarSessionHeaderSource, /onClick=\{\(\) => startNewSession\(\)\}/)
})
