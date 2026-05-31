/**
 * @test-meta
 * title: 子 Agent 派发进展账本
 * summary: 无进展熔断（硬拦截/软提醒）与跨派发发现复用的判定逻辑。
 * area: services
 */
import '@velaros/core/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { SubAgentProgressLedger } from '../../../main/agent/SubAgentProgressLedger'

test('hard-stops the third identical dispatch (pure redundant repeat)', () => {
  const ledger = new SubAgentProgressLedger()
  const sig = ledger.buildSignature('explore', '  Find the AUTH   flow ', undefined)

  // 前两次相同派发放行（并登记）。
  assert.equal(ledger.evaluate('exec', sig).kind, 'run')
  ledger.recordDispatch('exec', sig)
  assert.equal(ledger.evaluate('exec', sig).kind, 'run')
  ledger.recordDispatch('exec', sig)

  // 第三次相同 → 硬拦截，不再放行。
  const third = ledger.evaluate('exec', sig)
  assert.equal(third.kind, 'hard-stop')
  assert.ok(third.note.length > 0)
})

test('normalizes whitespace/case so cosmetically different prompts share a fingerprint', () => {
  const ledger = new SubAgentProgressLedger()
  const a = ledger.buildSignature('explore', 'Find auth flow', undefined)
  const b = ledger.buildSignature('explore', '  find   AUTH\tflow  ', undefined)
  assert.equal(a.promptFingerprint, b.promptFingerprint)
})

test('soft-nudges when the same target ping-pongs across explore/edit', () => {
  const ledger = new SubAgentProgressLedger()
  // 同一 description → 同一 targetKey（与类型无关）。
  const explore = ledger.buildSignature('explore', 'inspect auth module', 'auth module')
  const edit = ledger.buildSignature('edit', 'patch auth module', 'auth module')

  assert.equal(ledger.evaluate('exec', explore).kind, 'run')
  ledger.recordDispatch('exec', explore)
  assert.equal(ledger.evaluate('exec', edit).kind, 'run')
  ledger.recordDispatch('exec', edit)
  assert.equal(ledger.evaluate('exec', explore).kind, 'run')
  ledger.recordDispatch('exec', explore)

  // 第 4 次往返同一目标且已出现 explore+edit 两种类型 → 软提醒（仍放行）。
  const fourth = ledger.evaluate('exec', edit)
  assert.equal(fourth.kind, 'soft-nudge')
  assert.ok(fourth.note.includes('往返'))
})

test('does not soft-nudge repeated same-type edits on a target (treated as progress)', () => {
  const ledger = new SubAgentProgressLedger()
  // 同目标但每次 prompt 不同、且全是 edit（无横跳）：不应触发软提醒。
  for (let round = 0; round < 5; round += 1) {
    const sig = ledger.buildSignature('edit', `edit step ${round}`, 'refactor module')
    assert.equal(ledger.evaluate('exec', sig).kind, 'run')
    ledger.recordDispatch('exec', sig)
  }
})

test('carries prior findings into a briefing and clears per execution', () => {
  const ledger = new SubAgentProgressLedger()
  assert.equal(ledger.buildPriorFindingsBriefing('exec'), null)

  ledger.recordFinding('exec', {
    type: 'explore',
    title: 'Scan auth',
    summary: 'login flow uses JWT issued in middleware authGuard',
  })
  const briefing = ledger.buildPriorFindingsBriefing('exec')
  assert.ok(isPresent(briefing))
  assert.ok(briefing.includes('已知上下文'))
  assert.ok(briefing.includes('Scan auth'))
  assert.ok(briefing.includes('JWT'))

  // 空白摘要不留存。
  ledger.recordFinding('exec', { type: 'edit', title: 'noop', summary: '   ' })

  // clear 后账本归零：发现清空 + 相同派发重新从 run 开始。
  ledger.clear('exec')
  assert.equal(ledger.buildPriorFindingsBriefing('exec'), null)
})

test('keeps separate executions isolated', () => {
  const ledger = new SubAgentProgressLedger()
  const sig = ledger.buildSignature('explore', 'same prompt', undefined)
  ledger.recordDispatch('exec-a', sig)
  ledger.recordDispatch('exec-a', sig)
  // exec-a 已两条 → 第三次硬拦截；exec-b 全新 → 放行。
  assert.equal(ledger.evaluate('exec-a', sig).kind, 'hard-stop')
  assert.equal(ledger.evaluate('exec-b', sig).kind, 'run')
})
