import '../../setup/bunExtensions'

import { describe, expect, test } from 'bun:test'
import { z } from 'zod'

import {
  buildAppliedAdjustments,
  buildValidItemsHint,
  clampedInt,
  emptyIsNoop,
  inferActionFromFields,
  preferFirst,
  withDefaultNote,
} from '../../../packages/core/src/utils/ForgivingSchema'

// C4-6 kit 语义锁:八铁律原语的可执行契约(新工具按这套写,别手写硬拒)。

describe('ForgivingSchema 原语', () => {
  test('clampedInt:超界钳到边界,小数取整,永不抛', () => {
    const schema = clampedInt(1, 20)
    expect(schema.parse(999)).toBe(20)
    expect(schema.parse(-5)).toBe(1)
    expect(schema.parse(7.6)).toBe(8)
  })

  test('clampedInt 走 io:input 的 JSON schema 转换不炸(零参数退化事故回归锁)', () => {
    const obj = z.object({ limit: clampedInt(1, 50).optional() })
    const json = z.toJSONSchema(obj, { io: 'input' })
    expect(JSON.stringify(json)).toContain('limit')
  })

  test('withDefaultNote:缺省回填,显式值放行', () => {
    const schema = withDefaultNote(z.number(), 5000, '默认 5000ms')
    expect(schema.parse(undefined)).toBe(5000)
    expect(schema.parse(1200)).toBe(1200)
  })

  test('preferFirst:互斥参数都传时按优先序收,记账被忽略键', () => {
    const result = preferFirst<string>({ sourceId: 'src_1', url: 'https://x' }, ['sourceId', 'url'])
    expect(result.value).toBe('src_1')
    expect(result.usedKey).toBe('sourceId')
    expect(result.ignoredKeys).toEqual(['url'])
  })

  test('emptyIsNoop:空数组/空串/空对象/null 全判 no-op,有值不误伤', () => {
    expect(emptyIsNoop([])).toBe(true)
    expect(emptyIsNoop('  ')).toBe(true)
    expect(emptyIsNoop({})).toBe(true)
    expect(emptyIsNoop(null)).toBe(true)
    expect(emptyIsNoop([1])).toBe(false)
    expect(emptyIsNoop(0)).toBe(false)
  })

  test('inferActionFromFields:专属字段唯一命中即推断,歧义不猜', () => {
    const map = { navigate: ['url'], click: ['target'] }
    expect(inferActionFromFields({ url: 'https://x' }, map)).toBe('navigate')
    expect(inferActionFromFields({ url: 'https://x', target: {} }, map)).toBeUndefined()
    expect(inferActionFromFields({}, map)).toBeUndefined()
  })

  test('buildAppliedAdjustments:有调整才出字段,无调整零噪声', () => {
    expect(buildAppliedAdjustments([])).toEqual({})
    const echoed = buildAppliedAdjustments([
      { field: 'limit', action: 'clamped', detail: '999→20' },
    ])
    expect((echoed as { appliedAdjustments: unknown[] }).appliedAdjustments).toHaveLength(1)
  })

  test('buildValidItemsHint:1-based 句柄清单+溢出计数', () => {
    const hint = buildValidItemsHint('当前步骤', ['a', 'b', 'c'], 2)
    expect(hint).toContain('1. a')
    expect(hint).toContain('2. b')
    expect(hint).toContain('另有 1 项未列出')
  })
})
