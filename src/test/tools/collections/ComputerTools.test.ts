/**
 * @test-meta
 * title: 桌面控制工具
 * summary: Computer Use 工具的 schema 校验、读/控分档、可用性守卫与高风险确认流程。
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

test('computer_screenshot is concurrency-safe and control tools are not', () => {
  assert.equal(computerTools.computer_screenshot.isConcurrencySafe?.({}), true)
  assert.equal(computerTools.computer_click.isConcurrencySafe?.({ x: 1, y: 1 }), false)
})

// ─── Control-tier tools route through confirmation ───────────────────────────

test('computer_click requires confirmation before actuating', async () => {
  const { ctx, calls, confirmations } = createHarness()
  await computerTools.computer_click.execute({ x: 100, y: 200 }, ctx)
  assert.equal(confirmations.length, 1)
  assert.match(confirmations[0], /100, 200/)
  assert.deepEqual(calls, ['click:100,200'])
})

test('computer_type and computer_key both confirm before running', async () => {
  const { ctx, calls, confirmations } = createHarness()
  await computerTools.computer_type.execute({ text: 'hello' }, ctx)
  await computerTools.computer_key.execute({ keys: 'enter' }, ctx)
  assert.equal(confirmations.length, 2)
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

test('control tools fail when no execution context is available for confirmation', async () => {
  const { ctx, calls } = createHarness({ execution: 'absent' })
  await assert.rejects(
    computerTools.computer_type.execute({ text: 'x' }, ctx),
    /不支持桌面控制确认流程/
  )
  assert.deepEqual(calls, [])
})

// ─── Permission + capability metadata ────────────────────────────────────────

test('control tools declare input:control and screenshot declares screen:capture', () => {
  assert.deepEqual(computerTools.computer_click.permissions, ['input:control'])
  assert.deepEqual(computerTools.computer_move.permissions, ['input:control'])
  assert.deepEqual(computerTools.computer_type.permissions, ['input:control'])
  assert.deepEqual(computerTools.computer_key.permissions, ['input:control'])
  assert.deepEqual(computerTools.computer_screenshot.permissions, ['screen:capture'])
})
