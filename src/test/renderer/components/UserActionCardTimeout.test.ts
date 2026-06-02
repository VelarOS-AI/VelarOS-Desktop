/**
 * @test-meta
 * title: 操作卡片超时关闭
 * summary: 渲染层 · 组件组件：验证操作卡片超时后会上报 timeout 并触发可选关闭回调。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { resolveUserActionCardTimeout } from '../../../renderer/src/components/chat/conversation/tools/UserActionCard'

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
