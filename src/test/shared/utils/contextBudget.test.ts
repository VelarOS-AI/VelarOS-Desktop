/**
 * @test-meta
 * title: 上下文窗口预算
 * summary: 共享 · 工具函数：验证输出预留、安全余量与可用窗口推导的核心行为。
 * area: shared
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  DefaultContextSafetyMarginPercent,
  MaxOutputReserveTokens,
  MinOutputReserveTokens,
  resolveContextWindowBudget,
  resolveReservedOutputTokens,
  resolveUsableContextWindow,
} from '@velaros/core/utils/contextBudget'

test('resolveReservedOutputTokens clamps ratio-based reserve between bounds', () => {
  // 小窗口：比例预留低于下限，取下限。
  assert.equal(resolveReservedOutputTokens(4_000), MinOutputReserveTokens)
  // 超大窗口：比例预留高于上限，取上限。
  assert.equal(resolveReservedOutputTokens(10_000_000), MaxOutputReserveTokens)
  // 中等窗口：取窗口比例（128k * 0.12 ≈ 15360）。
  assert.equal(resolveReservedOutputTokens(128_000), Math.round(128_000 * 0.12))
})

test('resolveReservedOutputTokens honors explicit override', () => {
  assert.equal(resolveReservedOutputTokens(128_000, 5_000), 5_000)
  assert.equal(resolveReservedOutputTokens(128_000, 0), 0)
})

test('resolveUsableContextWindow subtracts margin then reserve', () => {
  const usable = resolveUsableContextWindow({
    contextWindow: 100_000,
    reservedOutputTokens: 20_000,
    safetyMarginPercent: 10,
  })
  // floor(100000 * 0.9) - 20000 = 70000
  assert.equal(usable, 70_000)
})

test('resolveUsableContextWindow never drops below 1', () => {
  const usable = resolveUsableContextWindow({
    contextWindow: 1_000,
    reservedOutputTokens: 5_000,
    safetyMarginPercent: 50,
  })
  assert.equal(usable, 1)
})

test('resolveContextWindowBudget composes a full budget view with defaults', () => {
  const budget = resolveContextWindowBudget({ contextWindow: 200_000 })
  assert.equal(budget.contextWindow, 200_000)
  assert.equal(budget.safetyMarginPercent, DefaultContextSafetyMarginPercent)
  assert.equal(budget.reservedOutputTokens, Math.min(MaxOutputReserveTokens, Math.round(200_000 * 0.12)))
  assert.ok(budget.usableContextWindow < budget.contextWindow)
  assert.ok(budget.usableContextWindow > 0)
})
