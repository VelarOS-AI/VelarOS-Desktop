/**
 * @test-meta
 * title: 桌面控制工具
 * summary: Computer Use 工具的 schema 校验、读/控分档、可用性守卫与无逐次确认的执行流程。
 * area: tools
 */
import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { computerTools } from '@velaros/computer-tools'

import type { ToolContext } from '../../../main/tools/ToolTypes'

interface Harness {
  ctx: ToolContext
  calls: string[]
  confirmations: string[]
}

function createHarness(
  options: {
    available?: boolean
    execution?: 'present' | 'absent'
  } = {}
): Harness {
  const calls: string[] = []
  const confirmations: string[] = []
  const available = options.available ?? true

  const computer = {
    ensureAvailable: async () => ({
      available,
      reason: available ? ('available' as const) : ('permission-missing' as const),
      detail: available ? null : 'permission denied',
    }),
    screenSize: async () => {
      calls.push('screenSize')
      return { displayId: 0, width: 1440, height: 900, scaleFactor: 2, originX: 0, originY: 0 }
    },
    screenshot: async () => {
      calls.push('screenshot')
      return {
        base64: 'AAAA',
        format: 'jpeg' as const,
        width: 1440,
        height: 900,
        displayWidth: 1440,
        displayHeight: 900,
        displayId: 0,
        originX: 0,
        originY: 0,
        scaleFactor: 2,
      }
    },
    mouseMove: async (x: number, y: number) => {
      calls.push(`mouseMove:${x},${y}`)
      return { x, y }
    },
    click: async (x: number, y: number) => {
      calls.push(`click:${x},${y}`)
      return { x, y, button: 'left', count: 1 }
    },
    typeText: async (text: string) => {
      calls.push(`type:${text}`)
      return { typed: text.length }
    },
    key: async (keys: string) => {
      calls.push(`key:${keys}`)
      return { pressed: keys.split('+') }
    },
  }

  const execution =
    options.execution === 'absent'
      ? null
      : {
          executionId: 'exec-1',
          awaitConfirmation: async (message: string) => {
            confirmations.push(message)
          },
        }

  const ctx = {
    abortSignal: new AbortController().signal,
    computer,
    execution,
  } as unknown as ToolContext

  return { ctx, calls, confirmations }
}

// ─── Schema validation ───────────────────────────────────────────────────────

test('computer_click schema accepts valid coordinates and rejects bad input', () => {
  assert.equal(computerTools.computer_click.schema.safeParse({ x: 10, y: 20 }).success, true)
  assert.equal(
    computerTools.computer_click.schema.safeParse({ x: 10, y: 20, count: 2 }).success,
    true
  )
  assert.equal(computerTools.computer_click.schema.safeParse({ x: -1, y: 20 }).success, false)
  assert.equal(computerTools.computer_click.schema.safeParse({ x: 10 }).success, false)
  assert.equal(
    computerTools.computer_click.schema.safeParse({ x: 10, y: 20, count: 9 }).success,
    false
  )
})

test('computer_key and computer_type schemas enforce bounds', () => {
  assert.equal(computerTools.computer_key.schema.safeParse({ keys: 'cmd+a' }).success, true)
  assert.equal(computerTools.computer_key.schema.safeParse({ keys: '' }).success, false)
  assert.equal(computerTools.computer_type.schema.safeParse({ text: 'hi' }).success, true)
  assert.equal(computerTools.computer_type.schema.safeParse({ text: '' }).success, false)
})

// ─── Read-tier tools do not require confirmation ─────────────────────────────

test('computer_screenshot runs without confirmation (read tier)', async () => {
  const { ctx, calls, confirmations } = createHarness()
  await computerTools.computer_screenshot.execute({}, ctx)
  assert.deepEqual(calls, ['screenshot'])
  assert.deepEqual(confirmations, [])
})

test('computer_screenshot returns a liftable modelImage and keeps base64 out of the text result', async () => {
  const { ctx } = createHarness()
  const result = (await computerTools.computer_screenshot.execute({}, ctx)) as Record<
    string,
    unknown
  >
  // 图片走 modelImage（executor 会提升为模型可见图片），文本结果只保留几何元数据
  assert.deepEqual(result.modelImage, { data: 'AAAA', mediaType: 'image/jpeg' })
  assert.equal(result.base64, undefined)
  assert.equal(result.width, 1440)
})

test('computer_screenshot is concurrency-safe and control tools are not', () => {
  assert.equal(computerTools.computer_screenshot.isConcurrencySafe?.({}), true)
  assert.equal(computerTools.computer_click.isConcurrencySafe?.({ x: 1, y: 1 }), false)
})

// ─── Control-tier tools actuate without per-action confirmation ──────────────
// 启用 Computer Use 即视为授权：动手操作不再逐次弹确认卡，只受可用性/系统权限限制。

test('computer_click actuates without a confirmation card', async () => {
  const { ctx, calls, confirmations } = createHarness()
  await computerTools.computer_click.execute({ x: 100, y: 200 }, ctx)
  assert.deepEqual(confirmations, [])
  assert.deepEqual(calls, ['click:100,200'])
})

test('computer_type and computer_key actuate without confirmation', async () => {
  const { ctx, calls, confirmations } = createHarness()
  await computerTools.computer_type.execute({ text: 'hello' }, ctx)
  await computerTools.computer_key.execute({ keys: 'enter' }, ctx)
  assert.deepEqual(confirmations, [])
  assert.deepEqual(calls, ['type:hello', 'key:enter'])
})

// ─── Availability gating ─────────────────────────────────────────────────────

test('control tools refuse to actuate when desktop control is unavailable', async () => {
  const { ctx, calls } = createHarness({ available: false })
  await assert.rejects(
    computerTools.computer_click.execute({ x: 1, y: 1 }, ctx),
    /桌面控制当前不可用/
  )
  assert.deepEqual(calls, [])
})

test('control tools actuate without an execution context (no confirmation needed)', async () => {
  const { ctx, calls, confirmations } = createHarness({ execution: 'absent' })
  await computerTools.computer_type.execute({ text: 'x' }, ctx)
  assert.deepEqual(confirmations, [])
  assert.deepEqual(calls, ['type:x'])
})

// ─── Permission + capability metadata ────────────────────────────────────────

test('control tools declare input:control and screenshot declares screen:capture', () => {
  assert.deepEqual(computerTools.computer_click.permissions, ['input:control'])
  assert.deepEqual(computerTools.computer_move.permissions, ['input:control'])
  assert.deepEqual(computerTools.computer_type.permissions, ['input:control'])
  assert.deepEqual(computerTools.computer_key.permissions, ['input:control'])
  assert.deepEqual(computerTools.computer_screenshot.permissions, ['screen:capture'])
})
