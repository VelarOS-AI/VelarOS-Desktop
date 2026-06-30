/**
 * @test-meta
 * title: stream pace budget
 * summary: 流式起搏预算应在空闲时匀速、积压时加速、超上限时整批排空（有界滞后）。
 * area: renderer
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  DefaultStreamPaceTuning,
  resolveStreamPaceBudget,
} from '../../../renderer/src/hooks/chat/runtime/models/streamPaceBudget'

const T = DefaultStreamPaceTuning

test('idle backlog emits at the steady base rate', () => {
  const budget = resolveStreamPaceBudget({ backlogChars: 0, backlogEvents: 0 })

  assert.equal(budget.forceDrain, false)
  assert.equal(budget.charBudget, T.baseChars)
  assert.equal(budget.eventBudget, T.baseEvents)
})

test('larger text backlog increases only the text budget', () => {
  const small = resolveStreamPaceBudget({ backlogChars: 200, backlogEvents: 2 })
  const large = resolveStreamPaceBudget({ backlogChars: 2000, backlogEvents: 6 })

  assert.ok(small.charBudget > T.baseChars)
  assert.ok(large.charBudget > small.charBudget)
  assert.equal(small.eventBudget, 1)
  assert.equal(large.eventBudget, 1)
  assert.equal(small.forceDrain, false)
})

test('text budget is clamped to the soft cap below the hard cap', () => {
  const budget = resolveStreamPaceBudget({
    backlogChars: T.hardCapChars - 1,
    backlogEvents: 200,
  })

  assert.equal(budget.forceDrain, false)
  assert.equal(budget.charBudget, T.maxChars)
  assert.equal(budget.eventBudget, 1)
})

test('text backlog at or beyond the hard cap force-drains text only', () => {
  const backlog = T.hardCapChars + 1000
  const budget = resolveStreamPaceBudget({ backlogChars: backlog, backlogEvents: 40 })

  assert.equal(budget.forceDrain, true)
  assert.equal(budget.charBudget, backlog)
  assert.equal(budget.eventBudget, 1)
})

test('normal-length fast bursts below the hard cap never force-drain (no sudden block)', () => {
  // 正常长度回答即使瞬间到达（积压远高于 maxChars 但低于 hardCap）也不整批排空，逐帧平滑吐。
  const budget = resolveStreamPaceBudget({ backlogChars: 30000, backlogEvents: 10 })

  assert.equal(budget.forceDrain, false)
  assert.equal(budget.charBudget, T.maxChars)
})

test('smooth mode never force-drains: caps a huge backlog to the soft cap for平滑收尾', () => {
  const budget = resolveStreamPaceBudget(
    { backlogChars: T.hardCapChars + 1000, backlogEvents: 40 },
    undefined,
    { smooth: true }
  )

  // 平滑收尾：禁用 hardCap 整批排空，按 maxChars 上限逐帧匀速吐，正文不一次性闪现。
  assert.equal(budget.forceDrain, false)
  assert.equal(budget.charBudget, T.maxChars)
  assert.equal(budget.eventBudget, 1)
})

test('event backlog alone never force-drains structural updates', () => {
  const byChars = resolveStreamPaceBudget({ backlogChars: T.hardCapChars, backlogEvents: 0 })
  const byEvents = resolveStreamPaceBudget({ backlogChars: 0, backlogEvents: 200 })

  assert.equal(byChars.forceDrain, true)
  assert.equal(byEvents.forceDrain, false)
  assert.equal(byEvents.eventBudget, 1)
})
