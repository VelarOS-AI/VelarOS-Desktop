/**
 * 用户动作卡结算语义的回归锁。
 *
 * 锁的是三条曾经出过事的判决：
 *  1. 20s 只折叠不结算——非阻塞卡不再被兜底成"真超时"（离开工位 21 秒回来按钮不该永久灰）；
 *  2. 真超时必须调用方显式声明，且历史卡（到点早于本次挂载）一律不结算；
 *  3. 「已作答」只从 block 的 resolution 推，不再读 localStorage 完成键。
 */
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  DefaultNonBlockingCardAutoCollapseMs,
  getCompletedActionKey,
  resolveAutoCollapseMs,
  resolveEffectiveTimeoutMs,
  shouldSettleCardTimeout,
} from '../../../../../../apps/desktop/src/renderer/src/hooks/chat/messages/userActionCardViewModel.pure'

const blockingCard = { blocking: true, timeoutMs: undefined }
const nonBlockingCard = { blocking: false, timeoutMs: undefined }
const explicitTimeoutCard = { blocking: false, timeoutMs: 5_000 }

void describe('user action card settlement', () => {
  void test('non-blocking cards get an auto-collapse, never an implicit timeout', () => {
    assert.equal(resolveEffectiveTimeoutMs(nonBlockingCard), null)
    assert.equal(resolveAutoCollapseMs(nonBlockingCard), DefaultNonBlockingCardAutoCollapseMs)
  })

  void test('blocking cards neither collapse nor time out implicitly', () => {
    assert.equal(resolveEffectiveTimeoutMs(blockingCard), null)
    assert.equal(resolveAutoCollapseMs(blockingCard), null)
  })

  void test('an explicit timeoutMs wins and suppresses auto-collapse', () => {
    assert.equal(resolveEffectiveTimeoutMs(explicitTimeoutCard), 5_000)
    assert.equal(resolveAutoCollapseMs(explicitTimeoutCard), null)
  })

  void test('a card whose deadline passed before this mount is never settled', () => {
    const mountedAt = 10_000
    assert.equal(
      shouldSettleCardTimeout({ createdAt: 1_000, timeoutMs: 5_000, mountedAt }),
      false
    )
    assert.equal(
      shouldSettleCardTimeout({ createdAt: 9_000, timeoutMs: 5_000, mountedAt }),
      true
    )
    // createdAt 缺席（无法判定历史与否）时按可结算处理，倒计时仍从挂载起算。
    assert.equal(
      shouldSettleCardTimeout({ createdAt: null, timeoutMs: 5_000, mountedAt }),
      true
    )
  })

  void test('completed action key comes from the persisted resolution only', () => {
    const entries = [
      { action: { kind: 'acknowledge' as const, label: '好', icon: undefined }, key: 'ack-key' },
      { action: { kind: 'reject' as const, label: '不', icon: undefined }, key: 'reject-key' },
    ]

    assert.equal(getCompletedActionKey(null, entries), null)
    assert.equal(
      getCompletedActionKey(
        { actionKind: 'reject', approved: false, settledAt: 1 },
        entries
      ),
      'reject-key'
    )
    // 结算记的动作在这张卡上不存在（卡被改过）时不硬猜。
    assert.equal(
      getCompletedActionKey(
        { actionKind: 'submit_form', approved: true, settledAt: 1 },
        entries
      ),
      null
    )
  })
})
