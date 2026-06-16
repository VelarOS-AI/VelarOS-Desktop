/**
 * @test-meta
 * title: 操作卡片超时关闭
 * summary: 渲染层 · 组件组件：验证操作卡片超时后会上报 timeout 并触发可选关闭回调。
 * area: renderer
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

import { resolveUserActionCardTimeout } from '../../../renderer/src/hooks/chat/messages/userActionCardViewModel.pure'

const TestDir = dirname(fileURLToPath(import.meta.url))
const RendererRoot = resolve(TestDir, '../../../renderer/src')

test('resolveUserActionCardTimeout reports timeout and dismisses dock cards', async () => {
  const resolutions: unknown[] = []
  let dismissed = 0

  await resolveUserActionCardTimeout({
    onActionComplete: (resolution) => {
      resolutions.push(resolution)
    },
    onDismiss: () => {
      dismissed += 1
    },
  })

  assert.deepEqual(resolutions, [
    {
      actionKind: 'timeout',
      approved: false,
      message: '用户动作卡片超时未处理。',
      timedOut: true,
    },
  ])
  assert.equal(dismissed, 1)
})

test('timeout callback marks the card timed out before consuming it', () => {
  const source = readFileSync(
    resolve(RendererRoot, 'hooks/chat/messages/useUserActionCardViewModel.ts'),
    'utf8'
  )
  const timeoutBody = source.match(
    /const timer = timers\.after\(remainingMs, \(\) => \{(?<body>[\s\S]*?)\n {4}\}\)/u
  )

  assert.ok(timeoutBody?.groups?.body, 'expected timeout callback body to exist')
  assert.match(timeoutBody.groups.body, /markUserActionCardTimedOut\(sessionId,\s*card\.id\)/u)
  assert.match(
    timeoutBody.groups.body,
    /markUserActionCardTimedOut\(sessionId,\s*card\.id\)[\s\S]*markUserActionCardConsumed\(sessionId,\s*card\.id\)/u
  )
})
