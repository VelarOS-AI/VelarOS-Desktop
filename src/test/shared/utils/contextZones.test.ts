/**
 * @test-meta
 * title: 上下文分区预算
 * summary: 共享 · 工具函数：验证可用窗口分区配额、动态伸缩与余量互借的核心行为。
 * area: shared
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  allocateContextZones,
  ContextZoneIds,
  DefaultContextZoneSpecs,
  resolveContextZoneAllocation,
  resolveToolSchemaCharBudget,
  resolveZoneEffectiveLimit,
} from '@velaros/core/utils/contextZones'

test('resolveContextZoneAllocation splits usable window into reserved/limit per zone', () => {
  const allocation = resolveContextZoneAllocation({
    contextWindow: 128_000,
    usableContextWindow: 100_000,
    reservedOutputTokens: 15_000,
    safetyMarginPercent: 4,
  })

  for (const zoneId of ContextZoneIds) {
    const zone = allocation.zones[zoneId]
    const spec = DefaultContextZoneSpecs[zoneId]
    // 保底与上限按比例推导，且上限不低于保底。
    assert.equal(zone.reservedTokens, Math.floor(100_000 * spec.reservedRatio))
    assert.ok(zone.limitTokens >= zone.reservedTokens)
  }
})

test('zone limits keep scaling under very large windows without absolute caps', () => {
  const allocation = resolveContextZoneAllocation({
    contextWindow: 4_000_000,
    usableContextWindow: 3_800_000,
    reservedOutputTokens: 32_000,
    safetyMarginPercent: 4,
  })

  assert.equal(
    allocation.zones.tools.limitTokens,
    Math.floor(3_800_000 * DefaultContextZoneSpecs.tools.limitRatio)
  )
  assert.ok(allocation.zones.tools.limitTokens > 80_000)
})

test('resolveZoneEffectiveLimit lets a zone borrow idle headroom from others', () => {
  const allocation = resolveContextZoneAllocation({
    contextWindow: 128_000,
    usableContextWindow: 100_000,
    reservedOutputTokens: 15_000,
    safetyMarginPercent: 4,
  })

  // 其它分区几乎不占用时，tools 的有效上限应高于其静态上限（借到了空闲额度）。
  const idleEffective = resolveZoneEffectiveLimit(allocation, 'tools', {})
  assert.ok(idleEffective > allocation.zones.tools.limitTokens)

  // 其它分区被占满到各自上限时，可借额度收缩，有效上限回落到接近静态上限。
  const busyEffective = resolveZoneEffectiveLimit(allocation, 'tools', {
    system: allocation.zones.system.limitTokens,
    recall: allocation.zones.recall.limitTokens,
    history: allocation.zones.history.limitTokens,
  })
  assert.ok(busyEffective <= idleEffective)
  assert.ok(busyEffective >= allocation.zones.tools.limitTokens)
})

test('resolveToolSchemaCharBudget converts tool zone tokens to a char budget', () => {
  const allocation = resolveContextZoneAllocation({
    contextWindow: 128_000,
    usableContextWindow: 100_000,
    reservedOutputTokens: 15_000,
    safetyMarginPercent: 4,
  })
  const budget = resolveToolSchemaCharBudget(allocation, {
    system: allocation.zones.system.limitTokens,
    recall: allocation.zones.recall.limitTokens,
    history: allocation.zones.history.limitTokens,
  })
  // 字符预算 = 有效 token 上限 × 4，且为正。
  assert.ok(budget > 0)
  assert.equal(budget % 4, 0)
})

test('allocateContextZones derives budget then zones in one call', () => {
  const allocation = allocateContextZones({ contextWindow: 200_000 })
  assert.ok(allocation.usableContextWindow > 0)
  assert.ok(allocation.usableContextWindow < allocation.contextWindow)
  assert.ok(allocation.reservedOutputTokens > 0)
  // 工具分区预算随窗口给出正的字符预算。
  assert.ok(resolveToolSchemaCharBudget(allocation) > 0)
})
