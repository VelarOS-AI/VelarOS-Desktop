import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  stalledMessage,
  terminalStatusMessage,
  throttledMessage,
} from '@main/domain/rules/ConversationRules'

void test('ended runs without a failure explain the last failed completion check by its reason code', () => {
  assert.match(
    terminalStatusMessage('failed', 'zh-CN', 'GOAL_ACTIVE: 目标仍在推进，请继续执行'),
    /目标还没有记成完成/
  )
  assert.match(terminalStatusMessage('failed', 'en-US', 'STALE_VIEW'), /changed before/)
  assert.match(terminalStatusMessage('needs_reconcile'), /下一条消息开始前会先核对/)
  // 认不出的原因码按终态说，写给模型的说明不外露
  const unknown = terminalStatusMessage('failed', 'zh-CN', 'SOMETHING_NEW: 请重试')
  assert.equal(unknown, terminalStatusMessage('failed'))
  assert.doesNotMatch(unknown, /SOMETHING_NEW|请重试/)
})

void test('rate waits round up to whole minutes and stalls say how to continue, in the run locale', () => {
  assert.equal(throttledMessage(20), '已到每小时的模型用量上限，约 1 分钟后自动继续。')
  assert.match(throttledMessage(125_000, 'en-US'), /about 3 min/)
  assert.match(stalledMessage(9), /连续 9 步没有进展/)
  assert.match(stalledMessage(9, 'en-US'), /Reply with anything/)
})
