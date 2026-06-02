/**
 * @test-meta
 * title: 侧边栏会话区隔离
 * summary: 渲染层 · 侧边栏：验证不同导航页只暴露对应会话类型，非会话页隐藏会话区。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { resolveSidebarSessionPane } from '../../../renderer/src/components/shell/sidebar/sidebarSessionPane.pure'

const sessions = [
  { id: 'chat-1', kind: 'chat' as const },
  { id: 'dev-1', kind: 'dev' as const },
  { id: 'chat-2', kind: 'chat' as const },
  { id: 'dev-2', kind: 'dev' as const },
]

test('sidebar session pane shows only chat sessions on a chat page', () => {
  const pane = resolveSidebarSessionPane({
    activePageDefinition: { sessionKind: 'chat' },
    pageGateContext: { debugFeaturesEnabled: true },
    sessions,
  })

  assert.equal(pane.visible, true)
  assert.equal(pane.mode, 'chat')
  assert.deepEqual(
    pane.sessions.map((session) => session.id),
    ['chat-1', 'chat-2']
  )
})

test('sidebar session pane shows only dev sessions on a dev page', () => {
  const pane = resolveSidebarSessionPane({
    activePageDefinition: { sessionKind: 'dev' },
    pageGateContext: { debugFeaturesEnabled: true },
    sessions,
  })

  assert.equal(pane.visible, true)
  assert.equal(pane.mode, 'dev')
  assert.deepEqual(
    pane.sessions.map((session) => session.id),
    ['dev-1', 'dev-2']
  )
})

test('sidebar session pane is hidden on a non-session page', () => {
  const pane = resolveSidebarSessionPane({
    activePageDefinition: {},
    pageGateContext: { debugFeaturesEnabled: true },
    sessions,
  })

  assert.equal(pane.visible, false)
  assert.equal(pane.mode, null)
  assert.deepEqual(pane.sessions, [])
})
