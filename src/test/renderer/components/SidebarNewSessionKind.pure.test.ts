/**
 * @test-meta
 * title: 侧边栏新建会话门禁
 * summary: 渲染层 · 侧边栏：验证非 debug 模式下加号只能创建普通会话，debug 模式才允许选择开发会话。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  resolveSidebarNewSessionKind,
  shouldShowSidebarDevSessionAction,
} from '../../../renderer/src/utils/app/sidebarNewSession.utils'

test('sidebar new session falls back to chat outside debug mode', () => {
  assert.equal(
    resolveSidebarNewSessionKind({
      debugFeaturesEnabled: false,
      requestedKind: 'dev',
    }),
    'chat'
  )
})

test('sidebar new session respects explicit dev choice in debug mode', () => {
  assert.equal(
    resolveSidebarNewSessionKind({
      debugFeaturesEnabled: true,
      requestedKind: 'dev',
    }),
    'dev'
  )
})

test('sidebar new session defaults to chat when no kind is requested', () => {
  assert.equal(
    resolveSidebarNewSessionKind({
      debugFeaturesEnabled: true,
      requestedKind: null,
    }),
    'chat'
  )
})

test('sidebar shows the dedicated dev session action only in debug mode', () => {
  assert.equal(shouldShowSidebarDevSessionAction(false), false)
  assert.equal(shouldShowSidebarDevSessionAction(true), true)
})
