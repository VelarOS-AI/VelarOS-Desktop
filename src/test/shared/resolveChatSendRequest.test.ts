/**
 * @test-meta
 * title: Chat send request resolver
 * summary: 共享 · 聊天发送：验证发送请求可选运行态字段解析。
 * area: shared
 */
import '../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { resolveChatSendRequestOptions } from '@velaros/core/utils/resolveChatSendRequest'

test('resolveChatSendRequestOptions defaults goal mode off', () => {
  const resolved = resolveChatSendRequestOptions({
    sessionId: 'session-default-goal-mode',
    messages: [],
  })

  assert.equal(resolved.goalMode, false)
})

test('resolveChatSendRequestOptions preserves explicit goal mode', () => {
  const resolved = resolveChatSendRequestOptions({
    sessionId: 'session-goal-mode',
    messages: [],
    goalMode: true,
  })

  assert.equal(resolved.goalMode, true)
})

test('resolveChatSendRequestOptions preserves explicit run profile', () => {
  const resolved = resolveChatSendRequestOptions({
    sessionId: 'session-run-profile',
    messages: [],
    runProfile: 'expanded',
  })

  assert.equal(resolved.runProfile, 'expanded')
})

test('resolveChatSendRequestOptions 解析独立思考深度(与 runProfile 解耦)', () => {
  const resolved = resolveChatSendRequestOptions({
    sessionId: 'session-thinking-depth',
    messages: [],
    runProfile: 'balanced',
    thinkingDepth: 'fast',
  } as any)

  // 思考深度从运行模式抽离：显式选 fast 时独立生效,不被 runProfile 覆盖。
  assert.equal(resolved.thinkingDepth, 'fast')
  assert.equal(resolved.runProfile, 'balanced')
})

test('resolveChatSendRequestOptions 未指定思考深度时为 undefined(下游回落 profile 默认)', () => {
  const resolved = resolveChatSendRequestOptions({
    sessionId: 'session-no-thinking-depth',
    messages: [],
  })

  assert.equal(resolved.thinkingDepth, undefined)
})

test('resolveChatSendRequestOptions omits web search from control output', () => {
  const resolved = resolveChatSendRequestOptions({
    sessionId: 'session-default-web-search',
    messages: [],
  })

  assert.equal(Object.hasOwn(resolved, 'webSearchEnabled'), false)
})

test('resolveChatSendRequestOptions drops legacy web search disable requests', () => {
  const resolved = resolveChatSendRequestOptions({
    sessionId: 'session-web-search',
    messages: [],
    webSearchEnabled: false,
  } as any)

  assert.equal(Object.hasOwn(resolved, 'webSearchEnabled'), false)
})

test('resolveChatSendRequestOptions drops legacy permission approval mode', () => {
  const resolved = resolveChatSendRequestOptions({
    sessionId: 'session-permission-mode',
    messages: [],
    permissionApprovalMode: 'full-access',
  } as any)

  assert.equal(Object.hasOwn(resolved, 'permissionApprovalMode'), false)
  assert.doesNotThrow(() =>
    resolveChatSendRequestOptions({
      sessionId: 'session-invalid-permission-mode',
      messages: [],
      permissionApprovalMode: 'confirm-everything' as any,
    } as any)
  )
})

test('resolveChatSendRequestOptions 不再由 system space 推断纯聊天', () => {
  const resolved = resolveChatSendRequestOptions({
    sessionId: 'session-system-space',
    messages: [],
    space: 'system',
    goalMode: true,
  })

  // 解耦：System 工作区不再等同纯聊天；未显式传 pureChatMode 即为 false。
  assert.equal(resolved.space, 'system')
  assert.equal(resolved.pureChatMode, false)
  assert.equal(resolved.goalMode, true)
})

test('resolveChatSendRequestOptions 按显式 pureChatMode 进入纯聊天并清空 goalMode', () => {
  const resolved = resolveChatSendRequestOptions({
    sessionId: 'session-pure',
    messages: [],
    space: 'system',
    pureChatMode: true,
    goalMode: true,
  })

  assert.equal(resolved.pureChatMode, true)
  assert.equal(resolved.goalMode, false)
})
