/**
 * @test-meta
 * title: worker thread display labels
 * summary: 渲染层 · 工具函数：子 Agent 线程卡片名称与角色显示。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { formatWorkerThreadDisplayName } from '../../../renderer/src/utils/chat/workerThreadDisplay.utils'

const dictionary: Record<string, string> = {
  'chat.workerThreadDisplayName': '{name}（{role}）',
}

function t(key: string, params?: Record<string, string | number>): string {
  const template = dictionary[key] ?? key
  return template.replace(/\{(\w+)\}/g, (_match, token: string) => String(params?.[token] ?? ''))
}

test('formatWorkerThreadDisplayName shows dispatch-provided codename and English role', () => {
  assert.equal(
    formatWorkerThreadDisplayName({ agentName: 'Forge', roleId: 'coder' }, 0, t),
    'Forge（Coder）'
  )
})

test('formatWorkerThreadDisplayName keeps roles in English regardless of locale', () => {
  assert.equal(
    formatWorkerThreadDisplayName({ agentName: 'Scout', roleId: 'operator' }, 0, t),
    'Scout（Operator）'
  )
  assert.equal(
    formatWorkerThreadDisplayName({ agentName: 'Orbit', roleId: 'browser' }, 1, t),
    'Orbit（Browser）'
  )
})

test('formatWorkerThreadDisplayName falls back to a non-numeric codename', () => {
  const displayName = formatWorkerThreadDisplayName({ roleId: null, threadId: 'thread-1' }, 2, t)

  assert.match(displayName, /^[A-Za-z]+（Unknown Role）$/)
  assert.equal(/\d/.test(displayName), false)
})
